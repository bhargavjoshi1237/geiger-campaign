"use client";

import { isSupabaseConfigured, schemaClient } from "@/supabase/components/campaign-client";
import { pagedSelect } from "@/lib/crm/paging";
import { KEY_PATTERN, sanitizeFields } from "@/lib/data/fields";
import { chunks, LOOKUP_CHUNK, runImport } from "@/lib/data/record_import";

// Data layer for campaign.custom_object_types (schemas) and campaign.custom_object_records (rows, optionally
// linked to a contact). record_count is kept by a DB trigger. Pure: null / false / [] on failure.

const TYPES = "custom_object_types";
const RECORDS = "custom_object_records";
const RECORD_SELECT = "*, contact:contact_id(id, email, first_name, last_name)";
const DUPLICATE_KEY = "23505";

export function normalizeObjectType(row) {
  if (!row) return null;
  const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  const name = row.name ?? "Untitled object";
  return {
    ...meta,
    id: row.id,
    projectId: row.project_id ?? null,
    key: row.key ?? "",
    name,
    pluralName: row.plural_name || `${name}s`,
    description: row.description ?? "",
    primaryField: row.primary_field ?? "",
    fields: Array.isArray(row.fields) ? row.fields : [],
    relationship: row.relationship === "one" ? "one" : "many",
    recordCount: Number(row.record_count ?? 0),
    createdBy: row.created_by ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function objectTypeToRow(input) {
  const row = {};
  const map = { key: "key", primaryField: "primary_field", relationship: "relationship", createdBy: "created_by" };
  for (const [key, col] of Object.entries(map)) if (key in input) row[col] = input[key] ?? null;
  if ("name" in input) row.name = String(input.name || "").trim() || "Untitled object";
  if ("pluralName" in input) row.plural_name = String(input.pluralName || "").trim();
  if ("description" in input) row.description = String(input.description || "").trim();
  if ("fields" in input) row.fields = sanitizeFields(input.fields);
  if ("metadata" in input) row.metadata = input.metadata && typeof input.metadata === "object" ? input.metadata : {};
  return row;
}

export function normalizeObjectRecord(row) {
  if (!row) return null;
  const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  const contact = row.contact && typeof row.contact === "object" ? row.contact : null;
  return {
    ...meta,
    id: row.id,
    projectId: row.project_id ?? null,
    typeId: row.type_id ?? null,
    contactId: row.contact_id ?? null,
    contact: contact
      ? { id: contact.id, email: contact.email ?? "", name: [contact.first_name, contact.last_name].filter(Boolean).join(" ") || contact.email || "Contact" }
      : null,
    externalId: row.external_id ?? "",
    data: row.data && typeof row.data === "object" ? row.data : {},
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

function recordToRow(input) {
  const row = {};
  if ("typeId" in input) row.type_id = input.typeId;
  if ("contactId" in input) row.contact_id = input.contactId || null;
  if ("externalId" in input) row.external_id = String(input.externalId || "").trim() || null;
  if ("data" in input) row.data = input.data && typeof input.data === "object" ? input.data : {};
  if ("createdBy" in input) row.created_by = input.createdBy ?? null;
  return row;
}

export async function listObjectTypes(projectId) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await pagedSelect(
      () => schemaClient().from(TYPES).select("*").eq("project_id", projectId).is("deleted_at", null).order("created_at", { ascending: false }).order("id"),
      10_000,
    );
    if (error) {
      console.error("[custom_objects.listTypes]", error.message);
      return null;
    }
    return data.map(normalizeObjectType);
  } catch (e) {
    console.error("[custom_objects.listTypes]", e);
    return null;
  }
}

export async function getObjectType(id) {
  if (!id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient().from(TYPES).select("*").eq("id", id).is("deleted_at", null).maybeSingle();
    if (error) {
      console.error("[custom_objects.getType]", error.message);
      return null;
    }
    return normalizeObjectType(data);
  } catch (e) {
    console.error("[custom_objects.getType]", e);
    return null;
  }
}

export async function createObjectType(projectId, input) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const payload = { ...objectTypeToRow(input), project_id: projectId };
    if (input.id) payload.id = input.id;
    const { data, error } = await schemaClient().from(TYPES).insert(payload).select("*").single();
    if (error) {
      console.error("[custom_objects.createType]", error.message);
      return null;
    }
    return normalizeObjectType(data);
  } catch (e) {
    console.error("[custom_objects.createType]", e);
    return null;
  }
}

export async function updateObjectType(id, patch) {
  if (!id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient().from(TYPES).update(objectTypeToRow(patch)).eq("id", id).is("deleted_at", null).select("*").single();
    if (error) {
      console.error("[custom_objects.updateType]", error.message);
      return null;
    }
    return normalizeObjectType(data);
  } catch (e) {
    console.error("[custom_objects.updateType]", e);
    return null;
  }
}

export async function softDeleteObjectType(id) {
  if (!id || !isSupabaseConfigured()) return false;
  try {
    const { error } = await schemaClient().from(TYPES).update({ deleted_at: new Date().toISOString() }).eq("id", id);
    if (error) {
      console.error("[custom_objects.deleteType]", error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[custom_objects.deleteType]", e);
    return false;
  }
}

// Newest first. `search` matches the external id, or `searchField` (a schema field) when one is given.
export async function listObjectRecords(projectId, typeId, { limit = 1000, search = "", searchField = "" } = {}) {
  if (!projectId || !typeId || !isSupabaseConfigured()) return null;
  try {
    const term = String(search).trim().replace(/[%,()*"\\]/g, "");
    const { data, error } = await pagedSelect(() => {
      const query = schemaClient()
        .from(RECORDS)
        .select(RECORD_SELECT)
        .eq("project_id", projectId)
        .eq("type_id", typeId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .order("id");
      if (!term) return query;
      return KEY_PATTERN.test(searchField) ? query.or(`external_id.ilike.%${term}%,data->>${searchField}.ilike.%${term}%`) : query.ilike("external_id", `%${term}%`);
    }, limit);
    if (error) {
      console.error("[custom_objects.listRecords]", error.message);
      return null;
    }
    return data.map(normalizeObjectRecord);
  } catch (e) {
    console.error("[custom_objects.listRecords]", e);
    return null;
  }
}

// Whether a contact already has a live record of this type, other than `exceptId`; null on failure.
export async function contactHasRecord(typeId, contactId, { exceptId = null } = {}) {
  if (!typeId || !contactId || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient().from(RECORDS).select("id").eq("type_id", typeId).eq("contact_id", contactId).is("deleted_at", null).limit(2);
    if (error) {
      console.error("[custom_objects.contactHasRecord]", error.message);
      return null;
    }
    return (data || []).some((r) => r.id !== exceptId);
  } catch (e) {
    console.error("[custom_objects.contactHasRecord]", e);
    return null;
  }
}

export async function createObjectRecord(projectId, input) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const payload = { ...recordToRow(input), project_id: projectId };
    if (input.id) payload.id = input.id;
    let { data, error } = await schemaClient().from(RECORDS).insert(payload).select(RECORD_SELECT).single();
    // The external id belongs to a deleted record: bring that one back with the new values.
    if (error?.code === DUPLICATE_KEY && payload.external_id) {
      ({ data, error } = await schemaClient()
        .from(RECORDS)
        .update({ data: payload.data ?? {}, contact_id: payload.contact_id ?? null, deleted_at: null })
        .eq("project_id", projectId)
        .eq("type_id", payload.type_id)
        .eq("external_id", payload.external_id)
        .not("deleted_at", "is", null)
        .select(RECORD_SELECT)
        .single());
    }
    if (error) {
      console.error("[custom_objects.createRecord]", error.message);
      return null;
    }
    return normalizeObjectRecord(data);
  } catch (e) {
    console.error("[custom_objects.createRecord]", e);
    return null;
  }
}

export async function updateObjectRecord(id, patch) {
  if (!id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient().from(RECORDS).update(recordToRow(patch)).eq("id", id).is("deleted_at", null).select(RECORD_SELECT).single();
    if (error) {
      console.error("[custom_objects.updateRecord]", error.message);
      return null;
    }
    return normalizeObjectRecord(data);
  } catch (e) {
    console.error("[custom_objects.updateRecord]", e);
    return null;
  }
}

export async function softDeleteObjectRecord(id) {
  if (!id || !isSupabaseConfigured()) return false;
  try {
    const { error } = await schemaClient().from(RECORDS).update({ deleted_at: new Date().toISOString() }).eq("id", id);
    if (error) {
      console.error("[custom_objects.deleteRecord]", error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[custom_objects.deleteRecord]", e);
    return false;
  }
}

// Email -> contact id for linking imported records (a lookup only; contacts are owned by lib/supabase/contacts).
export async function contactIdsByEmail(projectId, emails) {
  if (!projectId || !isSupabaseConfigured()) return null;
  const list = [...new Set((emails || []).map((e) => String(e || "").trim().toLowerCase()).filter(Boolean))];
  const out = {};
  try {
    for (const group of chunks(chunks(list, LOOKUP_CHUNK), 5)) {
      const results = await Promise.all(
        group.map((emailsPart) => schemaClient().from("contacts").select("id, email").eq("project_id", projectId).in("email", emailsPart).is("deleted_at", null)),
      );
      const failure = results.find((r) => r.error);
      if (failure) {
        console.error("[custom_objects.contactIds]", failure.error.message);
        return null;
      }
      for (const c of results.flatMap((r) => r.data || [])) out[String(c.email).toLowerCase()] = c.id;
    }
    return out;
  } catch (e) {
    console.error("[custom_objects.contactIds]", e);
    return null;
  }
}

// CSV import: upserts on (type_id, external_id) in chunks; rows without an external id are always added.
// rows = [{ externalId, contactId, data }], contactId undefined keeps the link a record already has; `columns`
// are the fields the file holds, the others keep their value. Resolves { imported, failed, duplicates }.
export async function importObjectRecords(projectId, typeId, rows, { createdBy = null, columns = null, onProgress } = {}) {
  if (!projectId || !typeId || !isSupabaseConfigured()) return null;
  const sb = schemaClient();
  const save = async (part, request) => {
    if (!part.length) return 0;
    const { error } = await request(part);
    if (error) console.error("[custom_objects.import]", error.message);
    return error ? 0 : part.length;
  };
  try {
    return await runImport({
      rows,
      columns,
      onProgress,
      readExisting: async (ids) => {
        const { data, error } = await sb.from(RECORDS).select("external_id, contact_id, data, deleted_at").eq("type_id", typeId).in("external_id", ids);
        if (error) console.error("[custom_objects.import]", error.message);
        return error ? null : data || [];
      },
      write: async (chunk) => {
        const prepared = chunk.map((r) => ({
          project_id: projectId,
          type_id: typeId,
          external_id: r.externalId || null,
          contact_id: r.contactId || null,
          data: r.data,
          created_by: createdBy,
          deleted_at: null,
        }));
        const saved = await Promise.all([
          save(prepared.filter((r) => r.external_id), (part) => sb.from(RECORDS).upsert(part, { onConflict: "type_id,external_id" })),
          save(prepared.filter((r) => !r.external_id), (part) => sb.from(RECORDS).insert(part)),
        ]);
        return saved[0] + saved[1];
      },
    });
  } catch (e) {
    console.error("[custom_objects.import]", e);
    return null;
  }
}
