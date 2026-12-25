"use client";

import { isSupabaseConfigured, schemaClient } from "@/supabase/components/campaign-client";
import { pagedSelect } from "@/lib/crm/paging";

// Read-only data layer for campaign.deliveries — the append-only send log every channel writes through
// lib/messaging/dispatch.js on the server. Screens read it for message logs, reports and timelines;
// clients never write it (no client write policy). Pure: null / [] on failure, never throws or toasts.

const TABLE = "deliveries";

export function normalizeDelivery(row) {
  if (!row) return null;
  const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  return {
    ...meta,
    id: row.id,
    projectId: row.project_id ?? null,
    channel: row.channel ?? "email",
    status: row.status ?? "queued",
    contactId: row.contact_id ?? null,
    to: row.to_address ?? "",
    sourceType: row.source_type ?? "campaign",
    sourceId: row.source_id ?? null,
    campaignId: row.campaign_id ?? null,
    variant: row.variant ?? null,
    subject: row.subject ?? "",
    provider: row.provider ?? "",
    providerId: row.provider_id ?? null,
    connectionId: row.connection_id ?? null,
    error: row.error ?? "",
    cost: Number(row.cost ?? 0),
    currency: row.currency ?? "USD",
    openCount: Number(row.open_count ?? 0),
    clickCount: Number(row.click_count ?? 0),
    sentAt: row.sent_at ?? null,
    deliveredAt: row.delivered_at ?? null,
    openedAt: row.opened_at ?? null,
    clickedAt: row.clicked_at ?? null,
    bouncedAt: row.bounced_at ?? null,
    unsubscribedAt: row.unsubscribed_at ?? null,
    createdAt: row.created_at ?? null,
  };
}

function withFilters(query, projectId, { campaignId, contactId, channel, sourceType, sourceId, since } = {}) {
  let q = query.eq("project_id", projectId).is("deleted_at", null);
  if (campaignId) q = q.eq("campaign_id", campaignId);
  if (contactId) q = q.eq("contact_id", contactId);
  if (channel) q = q.eq("channel", channel);
  if (sourceType) q = q.eq("source_type", sourceType);
  if (sourceId) q = q.eq("source_id", sourceId);
  if (since) q = q.gte("created_at", since);
  return q;
}

// How many deliveries are in any of `statuses` (all when empty), counted in the database; null on failure.
export async function countDeliveries(projectId, { statuses = [], ...filters } = {}) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const query = withFilters(schemaClient().from(TABLE).select("id", { count: "exact", head: true }), projectId, filters);
    const { count, error } = await (statuses.length ? query.in("status", statuses) : query);
    if (error) {
      console.error("[deliveries.count]", error.message);
      return null;
    }
    return count ?? 0;
  } catch (e) {
    console.error("[deliveries.count]", e);
    return null;
  }
}

// Filters: { campaignId, contactId, channel, sourceType, sourceId, since, limit }.
export async function listDeliveries(projectId, filters = {}) {
  if (!projectId || !isSupabaseConfigured()) return null;
  const { campaignId, contactId, channel, sourceType, sourceId, since, limit = 1000 } = filters;
  try {
    const { data, error } = await pagedSelect(
      () =>
        withFilters(schemaClient().from(TABLE).select("*"), projectId, { campaignId, contactId, channel, sourceType, sourceId, since })
          .order("created_at", { ascending: false })
          .order("id"),
      limit,
    );
    if (error) {
      console.error("[deliveries.list]", error.message);
      return null;
    }
    return (data || []).map(normalizeDelivery);
  } catch (e) {
    console.error("[deliveries.list]", e);
    return null;
  }
}
