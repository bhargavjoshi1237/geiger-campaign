"use client";

import { isSupabaseConfigured, schemaClient } from "@/supabase/components/campaign-client";
import { pagedSelect } from "@/lib/crm/paging";
import { KEY_PATTERN, sanitizeFields } from "@/lib/data/fields";
import { runImport } from "@/lib/data/record_import";

// Data layer for campaign.catalogs and campaign.catalog_items (products, content, events… keyed by an
// external id such as a SKU). item_count is kept by a DB trigger. Pure: null / false / [] on failure.

const CATALOGS = "catalogs";
const ITEMS = "catalog_items";
const DUPLICATE_KEY = "23505";

export function normalizeCatalog(row) {
  if (!row) return null;
  const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  return {
    ...meta,
    id: row.id,
    projectId: row.project_id ?? null,
    key: row.key ?? "",
    name: row.name ?? "Untitled catalog",
    description: row.description ?? "",
    kind: row.kind ?? "products",
    fields: Array.isArray(row.fields) ? row.fields : [],
    source: row.source ?? "manual",
    itemCount: Number(row.item_count ?? 0),
    lastImportedAt: row.last_imported_at ?? null,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function catalogToRow(input) {
  const row = {};
  const map = { key: "key", kind: "kind", source: "source", createdBy: "created_by", lastImportedAt: "last_imported_at" };
  for (const [key, col] of Object.entries(map)) if (key in input) row[col] = input[key] ?? null;
  if ("name" in input) row.name = String(input.name || "").trim() || "Untitled catalog";
  if ("description" in input) row.description = String(input.description || "").trim();
  if ("fields" in input) row.fields = sanitizeFields(input.fields);
  if ("metadata" in input) row.metadata = input.metadata && typeof input.metadata === "object" ? input.metadata : {};
  return row;
}

export function normalizeCatalogItem(row) {
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id ?? null,
    catalogId: row.catalog_id ?? null,
    externalId: row.external_id ?? "",
    data: row.data && typeof row.data === "object" ? row.data : {},
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export async function listCatalogs(projectId) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await pagedSelect(
      () => schemaClient().from(CATALOGS).select("*").eq("project_id", projectId).is("deleted_at", null).order("created_at", { ascending: false }).order("id"),
      10_000,
    );
    if (error) {
      console.error("[catalogs.list]", error.message);
      return null;
    }
    return data.map(normalizeCatalog);
  } catch (e) {
    console.error("[catalogs.list]", e);
    return null;
  }
}

export async function getCatalog(id) {
  if (!id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient().from(CATALOGS).select("*").eq("id", id).is("deleted_at", null).maybeSingle();
    if (error) {
      console.error("[catalogs.get]", error.message);
      return null;
    }
    return normalizeCatalog(data);
  } catch (e) {
    console.error("[catalogs.get]", e);
    return null;
  }
}

export async function createCatalog(projectId, input) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const payload = { ...catalogToRow(input), project_id: projectId };
    if (input.id) payload.id = input.id;
    const { data, error } = await schemaClient().from(CATALOGS).insert(payload).select("*").single();
    if (error) {
      console.error("[catalogs.create]", error.message);
      return null;
    }
    return normalizeCatalog(data);
  } catch (e) {
    console.error("[catalogs.create]", e);
    return null;
  }
}

export async function updateCatalog(id, patch) {
  if (!id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient().from(CATALOGS).update(catalogToRow(patch)).eq("id", id).is("deleted_at", null).select("*").single();
    if (error) {
      console.error("[catalogs.update]", error.message);
      return null;
    }
    return normalizeCatalog(data);
  } catch (e) {
    console.error("[catalogs.update]", e);
    return null;
  }
}

export async function softDeleteCatalog(id) {
  if (!id || !isSupabaseConfigured()) return false;
  try {
    const { error } = await schemaClient().from(CATALOGS).update({ deleted_at: new Date().toISOString() }).eq("id", id);
    if (error) {
      console.error("[catalogs.delete]", error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[catalogs.delete]", e);
    return false;
  }
}

// Newest first. `search` matches the item id, or `searchField` (a schema field) when one is given.
export async function listCatalogItems(projectId, catalogId, { limit = 1000, search = "", searchField = "" } = {}) {
  if (!projectId || !catalogId || !isSupabaseConfigured()) return null;
  try {
    const term = String(search).trim().replace(/[%,()*"\\]/g, "");
    const { data, error } = await pagedSelect(() => {
      const query = schemaClient()
        .from(ITEMS)
        .select("*")
        .eq("project_id", projectId)
        .eq("catalog_id", catalogId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .order("id");
      if (!term) return query;
      return KEY_PATTERN.test(searchField) ? query.or(`external_id.ilike.%${term}%,data->>${searchField}.ilike.%${term}%`) : query.ilike("external_id", `%${term}%`);
    }, limit);
    if (error) {
      console.error("[catalogs.listItems]", error.message);
      return null;
    }
    return data.map(normalizeCatalogItem);
  } catch (e) {
    console.error("[catalogs.listItems]", e);
    return null;
  }
}

// Updates an item by id, or adds one. Adding never overwrites a live item with the same external id; a deleted
// one comes back with the new values.
export async function saveCatalogItem(projectId, catalogId, { id, externalId, data }) {
  if (!projectId || !catalogId || !isSupabaseConfigured()) return null;
  try {
    const sb = schemaClient();
    const row = { external_id: String(externalId || "").trim(), data: data || {} };
    const query = id
      ? sb.from(ITEMS).update(row).eq("id", id).is("deleted_at", null)
      : sb.from(ITEMS).insert({ ...row, project_id: projectId, catalog_id: catalogId });
    let { data: saved, error } = await query.select("*").single();
    if (!id && error?.code === DUPLICATE_KEY) {
      ({ data: saved, error } = await sb
        .from(ITEMS)
        .update({ data: row.data, deleted_at: null })
        .eq("project_id", projectId)
        .eq("catalog_id", catalogId)
        .eq("external_id", row.external_id)
        .not("deleted_at", "is", null)
        .select("*")
        .single());
    }
    if (error) {
      console.error("[catalogs.saveItem]", error.message);
      return null;
    }
    return normalizeCatalogItem(saved);
  } catch (e) {
    console.error("[catalogs.saveItem]", e);
    return null;
  }
}

export async function softDeleteCatalogItem(id) {
  if (!id || !isSupabaseConfigured()) return false;
  try {
    const { error } = await schemaClient().from(ITEMS).update({ deleted_at: new Date().toISOString() }).eq("id", id);
    if (error) {
      console.error("[catalogs.deleteItem]", error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[catalogs.deleteItem]", e);
    return false;
  }
}

// CSV import: upserts on (catalog_id, external_id) in chunks. rows = [{ externalId, data }]; `columns` are the
// fields the file holds, the others keep their value. Resolves { imported, failed, duplicates }.
export async function importCatalogItems(projectId, catalogId, rows, { createdBy = null, columns = null, onProgress } = {}) {
  if (!projectId || !catalogId || !isSupabaseConfigured()) return null;
  const sb = schemaClient();
  try {
    const out = await runImport({
      rows,
      columns,
      onProgress,
      readExisting: async (ids) => {
        const { data, error } = await sb.from(ITEMS).select("external_id, data, deleted_at").eq("catalog_id", catalogId).in("external_id", ids);
        if (error) console.error("[catalogs.import]", error.message);
        return error ? null : data || [];
      },
      write: async (chunk) => {
        const { error } = await sb.from(ITEMS).upsert(
          chunk.map((r) => ({ project_id: projectId, catalog_id: catalogId, external_id: r.externalId, data: r.data, created_by: createdBy, deleted_at: null })),
          { onConflict: "catalog_id,external_id" },
        );
        if (error) console.error("[catalogs.import]", error.message);
        return error ? 0 : chunk.length;
      },
    });
    if (out.imported) await sb.from(CATALOGS).update({ source: "csv", last_imported_at: new Date().toISOString() }).eq("id", catalogId);
    return out;
  } catch (e) {
    console.error("[catalogs.import]", e);
    return null;
  }
}
