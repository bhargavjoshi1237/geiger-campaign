"use client";

import { isSupabaseConfigured, schemaClient } from "@/supabase/components/campaign-client";
import { pagedSelect } from "@/lib/crm/paging";

// Read-only data layer for campaign.tracked_events — behaviour ingested on the server (JS snippet,
// API, forms, commerce, channels). Screens read it for activity, attribution and trigger previews;
// writes happen only in server routes. Pure: null / [] on failure, never throws or toasts.

const TABLE = "tracked_events";

export function normalizeTrackedEvent(row) {
  if (!row) return null;
  const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  return {
    ...meta,
    id: row.id,
    projectId: row.project_id ?? null,
    contactId: row.contact_id ?? null,
    anonymousId: row.anonymous_id ?? null,
    name: row.name ?? "",
    properties: row.properties && typeof row.properties === "object" ? row.properties : {},
    source: row.source ?? "web",
    deliveryId: row.delivery_id ?? null,
    campaignId: row.campaign_id ?? null,
    revenue: row.revenue == null ? null : Number(row.revenue),
    currency: row.currency ?? null,
    url: row.url ?? "",
    referrer: row.referrer ?? "",
    utm: row.utm && typeof row.utm === "object" ? row.utm : {},
    occurredAt: row.occurred_at ?? row.created_at ?? null,
  };
}

// Filters: { name, names, contactId, campaignId, source, since, limit }.
export async function listTrackedEvents(projectId, filters = {}) {
  if (!projectId || !isSupabaseConfigured()) return null;
  const { name, names, contactId, campaignId, source, since, limit = 1000 } = filters;
  try {
    const { data, error } = await pagedSelect(() => {
      let query = schemaClient()
        .from(TABLE)
        .select("*")
        .eq("project_id", projectId)
        .is("deleted_at", null)
        .order("occurred_at", { ascending: false })
        .order("id");
      if (name) query = query.eq("name", name);
      if (Array.isArray(names) && names.length) query = query.in("name", names);
      if (contactId) query = query.eq("contact_id", contactId);
      if (campaignId) query = query.eq("campaign_id", campaignId);
      if (source) query = query.eq("source", source);
      if (since) query = query.gte("occurred_at", since);
      return query;
    }, limit);
    if (error) {
      console.error("[tracked_events.list]", error.message);
      return null;
    }
    return (data || []).map(normalizeTrackedEvent);
  } catch (e) {
    console.error("[tracked_events.list]", e);
    return null;
  }
}

// Row count only (no rows transferred); null on failure. storeId reads the event's own store_id property.
export async function countTrackedEvents(projectId, { name, source, since, storeId } = {}) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    let query = schemaClient().from(TABLE).select("id", { count: "exact", head: true }).eq("project_id", projectId).is("deleted_at", null);
    if (name) query = query.eq("name", name);
    if (source) query = query.eq("source", source);
    if (since) query = query.gte("occurred_at", since);
    if (storeId) query = query.eq("properties->>store_id", storeId);
    const { count, error } = await query;
    if (error) {
      console.error("[tracked_events.count]", error.message);
      return null;
    }
    return count ?? 0;
  } catch (e) {
    console.error("[tracked_events.count]", e);
    return null;
  }
}
