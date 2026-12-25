"use client";

import { isSupabaseConfigured, schemaClient } from "@/supabase/components/campaign-client";

// Record lookups behind the Ctrl+K search: campaigns, contacts and email templates by name. Pure: a failed
// lookup logs and returns [], so one broken table never empties the rest of the results.

const LIMIT = 8;
export const MIN_SEARCH_LENGTH = 2;

// Characters that carry meaning in a PostgREST or() filter or a LIKE pattern are dropped, not escaped.
export function cleanSearchTerm(value) {
  return String(value || "").replace(/[%_,()*\\"]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

async function lookup(table, columns, filter, projectId, limit = LIMIT) {
  try {
    const { data, error } = await schemaClient()
      .from(table)
      .select(columns)
      .eq("project_id", projectId)
      .is("deleted_at", null)
      .or(filter)
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) {
      console.error(`[search.${table}]`, error.message);
      return [];
    }
    return data || [];
  } catch (e) {
    console.error(`[search.${table}]`, e);
    return [];
  }
}

const matchAny = (columns, term) => columns.map((column) => `${column}.ilike.%${term}%`).join(",");

// { campaigns, contacts, templates } rows for a term; each kind is read only when the caller's role may see it.
export async function searchRecords(projectId, value, { campaigns = true, contacts = true } = {}) {
  const term = cleanSearchTerm(value);
  const empty = { campaigns: [], contacts: [], templates: [] };
  if (!projectId || term.length < MIN_SEARCH_LENGTH || !isSupabaseConfigured()) return empty;

  // "Ada Lovelace" is two columns, so a two-word search looks for the first word and narrows below.
  const words = term.toLowerCase().split(" ");
  const contactColumns = "id, email, phone, first_name, last_name";

  const [campaignRows, contactRows, templateRows] = await Promise.all([
    campaigns ? lookup("campaigns", "id, name, subject", matchAny(["name", "subject"], term), projectId) : [],
    contacts
      ? lookup(
          "contacts",
          contactColumns,
          matchAny(["email", "first_name", "last_name", "phone"], words[0]),
          projectId,
          words.length > 1 ? 200 : LIMIT,
        )
      : [],
    campaigns ? lookup("email_templates", "id, name, subject", matchAny(["name", "subject"], term), projectId) : [],
  ]);

  return {
    campaigns: campaignRows,
    contacts: contactRows
      .filter((row) => {
        const text = [row.first_name, row.last_name, row.email, row.phone].filter(Boolean).join(" ").toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .slice(0, LIMIT),
    templates: templateRows,
  };
}
