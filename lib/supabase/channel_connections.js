"use client";

import { isSupabaseConfigured, schemaClient } from "@/supabase/components/campaign-client";

// Data layer for campaign.channel_connections — connected sending/receiving accounts per channel.
// The browser reads rows and changes only their metadata; the connect routes write everything else, and credentials
// stay in campaign.channel_secrets, which the browser can never read. Pure: null on failure.

const TABLE = "channel_connections";
const bag = (v) => (v && typeof v === "object" ? v : {});

export function normalizeConnection(row) {
  if (!row) return null;
  return {
    ...bag(row.metadata),
    id: row.id,
    projectId: row.project_id ?? null,
    channel: row.channel ?? "email",
    provider: row.provider ?? "",
    name: row.name ?? "",
    externalId: row.external_id ?? null,
    handle: row.display_handle ?? "",
    status: row.status ?? "pending",
    config: bag(row.config),
    health: bag(row.health),
    connectedAt: row.connected_at ?? null,
    lastCheckedAt: row.last_checked_at ?? null,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at ?? null,
  };
}

export async function listConnections(projectId, { channel } = {}) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    let query = schemaClient()
      .from(TABLE)
      .select("*")
      .eq("project_id", projectId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true });
    if (channel) query = Array.isArray(channel) ? query.in("channel", channel) : query.eq("channel", channel);
    const { data, error } = await query;
    if (error) {
      console.error("[channel_connections.list]", error.message);
      return null;
    }
    return (data || []).map(normalizeConnection);
  } catch (e) {
    console.error("[channel_connections.list]", e);
    return null;
  }
}

// The project's connection for one channel (the oldest live row), or null when there is none.
export async function getChannelConnection(projectId, channel) {
  if (!projectId || !channel || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient()
      .from(TABLE)
      .select("*")
      .eq("project_id", projectId)
      .eq("channel", channel)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error("[channel_connections.getChannel]", error.message);
      return null;
    }
    return normalizeConnection(data);
  } catch (e) {
    console.error("[channel_connections.getChannel]", e);
    return null;
  }
}

// Shallow-merges client-owned keys (settings, senders) into metadata so server-written config/health
// are never clobbered. Returns the merged metadata, or null on failure.
export async function mergeConnectionMeta(id, patch) {
  if (!id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient().rpc("merge_meta", { p_table: TABLE, p_id: id, p_patch: bag(patch) });
    if (error) {
      console.error("[channel_connections.mergeMeta]", error.message);
      return null;
    }
    return bag(data);
  } catch (e) {
    console.error("[channel_connections.mergeMeta]", e);
    return null;
  }
}
