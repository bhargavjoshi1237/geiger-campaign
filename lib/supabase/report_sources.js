"use client";

import { isSupabaseConfigured, schemaClient } from "@/supabase/components/campaign-client";
import { pagedSelect } from "@/lib/crm/paging";
import { netOfRefunds } from "@/lib/campaigns/metrics";
import { CHANGED_ORDERS, CHANGED_ORDER_COLUMNS, DELIVERY_COLUMNS, EVENT_COLUMNS, listFromRow, memberFromRow, segmentFromRow } from "@/lib/reporting/rows";
import { normalizeContact } from "./contacts";
import { normalizeDelivery } from "./deliveries";
import { countEventsSince } from "./event_definitions";
import { normalizeTrackedEvent } from "./tracked_events";

// Read-only loaders for reporting. Reports scan whole windows of the core send log and event stream, so these
// read page by page (normalizing with the core normalizers) and say when the cap was hit. Lists, memberships and
// segments are read here directly for the same reason. Pure: null on failure, never throws or toasts.

const MAX_ROWS = 30_000;

// Resolves { rows, truncated }, newest first when the query says so; null when a page failed.
async function loadRows(label, build, normalize, maxRows = MAX_ROWS) {
  if (!isSupabaseConfigured()) return null;
  try {
    const { data, error } = await pagedSelect(build, maxRows);
    if (error) {
      console.error(`[report_sources.${label}]`, error.message);
      return null;
    }
    return { rows: data.map(normalize), truncated: data.length >= maxRows };
  } catch (e) {
    console.error(`[report_sources.${label}]`, e);
    return null;
  }
}

const live = (table, columns, projectId) => schemaClient().from(table).select(columns).eq("project_id", projectId).is("deleted_at", null);

// Deliveries logged since `since` (ISO), newest first; optional campaign narrowing.
export async function loadDeliveries(projectId, { since, campaignIds, maxRows } = {}) {
  if (!projectId) return null;
  return loadRows(
    "deliveries",
    () => {
      let q = live("deliveries", DELIVERY_COLUMNS, projectId).order("created_at", { ascending: false }).order("id");
      if (since) q = q.gte("created_at", since);
      if (campaignIds?.length) q = q.in("campaign_id", campaignIds);
      return q;
    },
    normalizeDelivery,
    maxRows,
  );
}

// Events that matter to reporting: revenue-bearing, tied to a message, or one of the named conversion events. Sales come
// back after refunds, like on the Orders screen.
export async function loadReportEvents(projectId, { since, names = [] } = {}) {
  if (!projectId) return null;
  const safe = names.filter((n) => /^[\w.:-]+$/.test(n));
  const clauses = ["revenue.not.is.null", "delivery_id.not.is.null", "campaign_id.not.is.null"];
  if (safe.length) clauses.push(`name.in.(${safe.join(",")})`);
  const [events, changed] = await Promise.all([
    loadRows(
      "events",
      () => {
        const q = live("tracked_events", EVENT_COLUMNS, projectId).or(clauses.join(",")).order("occurred_at", { ascending: false }).order("id");
        return since ? q.gte("occurred_at", since) : q;
      },
      normalizeTrackedEvent,
    ),
    loadRows(
      "refunds",
      () => {
        const q = schemaClient().from("orders").select(CHANGED_ORDER_COLUMNS).eq("project_id", projectId).or(CHANGED_ORDERS).order("placed_at", { ascending: false }).order("id");
        return since ? q.gte("placed_at", since) : q;
      },
      (row) => row,
    ),
  ]);
  return events && changed ? { rows: netOfRefunds(events.rows, changed.rows), truncated: events.truncated || changed.truncated } : null;
}

// Event names seen since `since` with how often, for the conversion-event picker.
export async function listEventNames(projectId, { since } = {}) {
  const counts = await countEventsSince(projectId, since);
  if (!counts) return null;
  return Object.entries(counts)
    .map(([name, { events }]) => ({ name, count: events }))
    .sort((a, b) => b.count - a.count);
}

export async function loadContacts(projectId) {
  if (!projectId) return null;
  return loadRows("contacts", () => live("contacts", "*", projectId).order("created_at", { ascending: false }).order("id"), normalizeContact);
}

// Lists plus every membership row (removed ones too, so growth can count removals).
export async function loadListsWithMembers(projectId) {
  if (!projectId) return null;
  const [lists, members] = await Promise.all([
    loadRows("lists", () => live("lists", "id, name, created_at", projectId).order("created_at").order("id"), listFromRow),
    loadRows(
      "list_members",
      () =>
        schemaClient()
          .from("list_members")
          .select("id, list_id, contact_id, status, created_at, updated_at, deleted_at")
          .eq("project_id", projectId)
          .order("created_at", { ascending: false })
          .order("id"),
      memberFromRow,
    ),
  ]);
  return lists && members ? { lists: lists.rows, members: members.rows, truncated: members.truncated } : null;
}

export async function loadSegments(projectId) {
  if (!projectId) return null;
  const segments = await loadRows("segments", () => live("segments", "id, name, match, conditions, contact_count", projectId).order("created_at").order("id"), segmentFromRow);
  return segments && segments.rows;
}
