import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { isSubscribed, webhookEnvelope } from "./catalog";
import { deliverByIds } from "./deliver";
import { eventContactId, needsContactRecord, shapeEventData } from "./payload";

// Outgoing webhooks (server-only): queue an event for every active endpoint subscribed to it (and every
// connected Slack app that chose it); the webhooks worker delivers with an HMAC-SHA256 signature and
// retries. Inside a request the first attempt runs right after the response. Never throws.

const EVENT_NAME = /^[a-z][a-z_]*\.[a-z][a-z_]*$/;
const INSERT_CHUNK = 500;
// First attempts run after the response for at most this long; the worker delivers the rest.
const SOON_MS = 45_000;

// One webhook_deliveries row per target for one event.
function deliveryRows({ projectId, event, eventId, data, endpointIds = [], integrationIds = [], isTest = false, createdBy = null }) {
  const payload = webhookEnvelope({ id: eventId, event, projectId, data });
  const base = { project_id: projectId, event, event_id: eventId, payload, status: "queued", attempts: 0, next_attempt_at: new Date().toISOString(), is_test: isTest, created_by: createdBy };
  return [
    ...endpointIds.map((endpointId) => ({ ...base, endpoint_id: endpointId, integration_id: null })),
    ...integrationIds.map((integrationId) => ({ ...base, endpoint_id: null, integration_id: integrationId })),
  ];
}

// Queues one delivery per target and returns the inserted rows (also used by test sends).
export async function queueDeliveries(db, input) {
  const rows = deliveryRows({ ...input, eventId: randomUUID() });
  if (!rows.length) return [];
  const { data: inserted, error } = await db.from("webhook_deliveries").insert(rows).select("*");
  if (error) {
    console.error("[webhooks.queue]", error.message);
    return [];
  }
  return inserted || [];
}

// Runs the first attempt after the current response; outside a request scope the worker picks it up.
export function deliverSoon(db, ids) {
  if (!ids.length) return;
  try {
    after(() => deliverByIds(db, ids, { deadline: Date.now() + SOON_MS }).catch((e) => console.error("[webhooks.soon]", e)));
  } catch {
    // Not inside a request — the next worker tick delivers.
  }
}

// The contact row behind an event that carried only its id, or only the conversation it happened in.
async function loadContact(db, projectId, data) {
  let id = eventContactId(data);
  const conversationId = data?.conversationId ?? data?.conversation_id;
  if (!id && conversationId) {
    const { data: conversation } = await db.from("conversations").select("contact_id").eq("project_id", projectId).eq("id", conversationId).maybeSingle();
    id = conversation?.contact_id;
  } else if (!needsContactRecord(data)) {
    return null;
  }
  if (!id) return null;
  const { data: contact, error } = await db.from("contacts").select("id, email, phone, first_name, last_name, status, source").eq("project_id", projectId).eq("id", id).maybeSingle();
  if (error) console.error("[webhooks.contact]", error.message);
  return contact || null;
}

// The active endpoints and connected Slack apps that chose this event, or null when nobody did.
async function subscribersOf(sb, projectId, event) {
  const [endpointsRes, appsRes] = await Promise.all([
    sb.from("webhook_endpoints").select("id, events").eq("project_id", projectId).eq("status", "active").is("deleted_at", null),
    sb.from("integrations").select("id, config").eq("project_id", projectId).eq("provider", "slack").eq("status", "connected").is("deleted_at", null),
  ]);
  if (endpointsRes.error) console.error("[webhooks.emit]", endpointsRes.error.message);
  if (appsRes.error) console.error("[webhooks.emit]", appsRes.error.message);
  const endpointIds = (endpointsRes.data || []).filter((e) => isSubscribed(e.events, event)).map((e) => e.id);
  const integrationIds = (appsRes.data || []).filter((a) => isSubscribed(a.config?.events, event)).map((a) => a.id);
  return endpointIds.length || integrationIds.length ? { endpointIds, integrationIds } : null;
}

// One event for many records at once (an import): every record keeps its own event id. Never throws.
export async function emitWebhookBatch(db, projectId, event, payloads = []) {
  try {
    const sb = adminClient() || db;
    if (!sb || !projectId || !payloads.length || !EVENT_NAME.test(String(event || ""))) return 0;
    const targets = await subscribersOf(sb, projectId, event);
    if (!targets) return 0;
    const rows = [];
    for (const payload of payloads) {
      const eventId = randomUUID();
      const data = shapeEventData(event, payload, { contact: await loadContact(sb, projectId, payload) });
      rows.push(...deliveryRows({ projectId, event, eventId, data, ...targets }));
    }
    const ids = [];
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      const { data, error } = await sb.from("webhook_deliveries").insert(rows.slice(i, i + INSERT_CHUNK)).select("id");
      if (error) console.error("[webhooks.batch]", error.message);
      ids.push(...(data || []).map((r) => r.id));
    }
    deliverSoon(sb, ids);
    return ids.length;
  } catch (e) {
    console.error("[webhooks.batch]", e);
    return 0;
  }
}

export async function emitWebhook(db, projectId, event, payload = {}) {
  try {
    const sb = adminClient() || db;
    if (!sb || !projectId || !EVENT_NAME.test(String(event || ""))) return 0;
    const targets = await subscribersOf(sb, projectId, event);
    if (!targets) return 0;
    const { endpointIds, integrationIds } = targets;
    const data = shapeEventData(event, payload, { contact: await loadContact(sb, projectId, payload) });
    const rows = await queueDeliveries(sb, { projectId, event, data, endpointIds, integrationIds });
    deliverSoon(sb, rows.map((r) => r.id));
    return rows.length;
  } catch (e) {
    console.error("[webhooks.emit]", e);
    return 0;
  }
}
