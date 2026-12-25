// Server-side report sources (service-role db, worker only): the same windows the screens load through
// lib/supabase/report_sources.js, paged past PostgREST's row cap and mapped with lib/reporting/rows.js.

import { pagedSelect } from "@/lib/crm/paging";
import { netOfRefunds } from "@/lib/campaigns/metrics";
import { workspaceFormatters } from "@/lib/settings/locale";
import { DEFAULT_CONVERSION_EVENTS } from "./attribution";
import {
  CHANGED_ORDERS,
  CHANGED_ORDER_COLUMNS,
  DELIVERY_COLUMNS,
  EVENT_COLUMNS,
  campaignFromRow,
  contactFromRow,
  deliveryFromRow,
  eventFromRow,
  listFromRow,
  memberFromRow,
  segmentFromRow,
} from "./rows";

export const MAX_ROWS = 30_000;

// Settings -> General decides the days, hours and home currency of an emailed report too.
async function loadGeneral(db, projectId) {
  const { data, error } = await db.from("workspace_settings").select("general").eq("project_id", projectId).maybeSingle();
  if (error) throw new Error(error.message);
  const { timezone, locale, currency } = workspaceFormatters(data?.general);
  return { timezone, locale, currency };
}

// Everything a report definition can read for one project since `since` (ISO). `truncated` is true when a source has more
// rows than are read, so its totals are too low.
export async function loadServerSources(db, projectId, { since, needsContacts = true, needsSegments = false } = {}) {
  let truncated = false;
  const loadRows = async (build, map) => {
    const { data, error } = await pagedSelect(build, MAX_ROWS);
    if (error) throw new Error(error.message);
    if (data.length >= MAX_ROWS) truncated = true;
    return data.map(map);
  };
  const scoped = (table, columns, order) =>
    db.from(table).select(columns).eq("project_id", projectId).is("deleted_at", null).order(order, { ascending: false }).order("id");

  const [general, campaigns, deliveries, sales, changedOrders, contacts, lists, listMembers, segments] = await Promise.all([
    loadGeneral(db, projectId),
    loadRows(() => scoped("campaigns", "id, name, channel, type, status, subject, metrics, scheduled_at, sent_at, created_at", "created_at"), campaignFromRow),
    loadRows(() => scoped("deliveries", DELIVERY_COLUMNS, "created_at").gte("created_at", since), deliveryFromRow),
    loadRows(
      () =>
        scoped("tracked_events", EVENT_COLUMNS, "occurred_at")
          .gte("occurred_at", since)
          .or(`revenue.not.is.null,delivery_id.not.is.null,campaign_id.not.is.null,name.in.(${DEFAULT_CONVERSION_EVENTS.join(",")})`),
      eventFromRow,
    ),
    loadRows(
      () => db.from("orders").select(CHANGED_ORDER_COLUMNS).eq("project_id", projectId).gte("placed_at", since).or(CHANGED_ORDERS).order("placed_at", { ascending: false }).order("id"),
      (row) => row,
    ),
    needsContacts ? loadRows(() => scoped("contacts", "id, email, status, source, tags, attributes, created_at, unsubscribed_at", "created_at"), contactFromRow) : [],
    loadRows(() => scoped("lists", "id, name, created_at", "created_at"), listFromRow),
    loadRows(
      () =>
        db
          .from("list_members")
          .select("id, list_id, contact_id, status, created_at, updated_at, deleted_at")
          .eq("project_id", projectId)
          .order("created_at", { ascending: false })
          .order("id"),
      memberFromRow,
    ),
    needsSegments ? loadRows(() => scoped("segments", "id, name, match, conditions, contact_count", "created_at"), segmentFromRow) : [],
  ]);

  return { general, campaigns, deliveries, events: netOfRefunds(sales, changedOrders), contacts, lists, listMembers, segments, truncated };
}
