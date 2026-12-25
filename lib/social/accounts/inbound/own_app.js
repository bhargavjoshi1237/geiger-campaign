import { timingSafeEqual } from "node:crypto";
import { verifyMetaSignature } from "@/lib/social/meta_graph";
import { stampWebhookEvent } from "./common";
import { processWhatsAppChange } from "./whatsapp";

// WhatsApp webhooks from a customer's own Meta app (server-only, service-role db). The payload is checked with
// the app secret stored on the connection it names, and may only touch that connection's project. The shared
// Geiger app (META_APP_SECRET) keeps using processMetaWebhook.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 20;
const digitsOf = (value) => String(value || "").replace(/\D/g, "");
const numericIds = (values) => [...new Set(values.map(String))].filter((id) => /^\d+$/.test(id)).slice(0, MAX_IDS);

const liveWhatsApp = (db) => db.from("channel_connections").select("*").eq("channel", "whatsapp").is("deleted_at", null);

async function namedConnections(db, payload, connectionId) {
  const entries = payload.entry || [];
  const phoneIds = numericIds(entries.flatMap((e) => (e.changes || []).map((c) => c.value?.metadata?.phone_number_id).filter(Boolean)));
  const accountIds = numericIds(entries.map((e) => e.id).filter(Boolean));
  const lookups = [
    phoneIds.length ? liveWhatsApp(db).in("external_id", phoneIds) : null,
    accountIds.length ? liveWhatsApp(db).in("config->>wabaId", accountIds).limit(MAX_IDS) : null,
    UUID.test(connectionId || "") ? liveWhatsApp(db).eq("id", connectionId) : null,
  ].filter(Boolean);
  const found = new Map();
  for (const { data, error } of await Promise.all(lookups)) {
    if (error) console.error("[webhooks.whatsapp.own_app]", error.message);
    for (const row of data || []) found.set(row.id, row);
  }
  return [...found.values()];
}

// The connections this payload really speaks for: those whose stored app secret signed it.
export async function signedConnections(db, { raw, signature, payload, connectionId = null }) {
  if (!signature || payload?.object !== "whatsapp_business_account") return [];
  const named = await namedConnections(db, payload, connectionId);
  if (!named.length) return [];
  const { data } = await db.from("channel_secrets").select("connection_id, secrets").in("connection_id", named.map((c) => c.id));
  const secretOf = new Map((data || []).map((row) => [row.connection_id, row.secrets?.appSecret]));
  return named.filter((c) => secretOf.get(c.id) && verifyMetaSignature(raw, signature, secretOf.get(c.id)));
}

// Which of the signed connections one change is about.
export function connectionsForChange(connections, entry, change) {
  const phoneId = change?.value?.metadata?.phone_number_id;
  if (phoneId) return connections.filter((c) => String(c.external_id) === String(phoneId));
  const account = connections.filter((c) => String(c.config?.wabaId || "") === String(entry?.id || ""));
  const phone = digitsOf(change?.value?.display_phone_number);
  if (change?.field !== "phone_number_quality_update" || !phone) return account;
  return account.filter((c) => digitsOf(c.display_handle || c.config?.displayPhoneNumber) === phone);
}

export async function processOwnAppWebhook(db, connections, payload) {
  for (const connection of connections) await stampWebhookEvent(db, connection);
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      for (const connection of connectionsForChange(connections, entry, change)) {
        try {
          await processWhatsAppChange(db, entry, change, connection);
        } catch (error) {
          console.error("[webhooks.whatsapp.own_app]", connection.id, error);
        }
      }
    }
  }
}

// Meta's one-time address check: true when the token is the one shown on the WhatsApp screen for this connection.
export async function acceptVerifyToken(db, connectionId, token) {
  if (!UUID.test(connectionId || "") || !token) return false;
  const { data: connection } = await liveWhatsApp(db).eq("id", connectionId).maybeSingle();
  const expected = Buffer.from(String(connection?.config?.webhookVerifyToken || ""));
  const actual = Buffer.from(String(token));
  if (!expected.length || expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
  const health = { ...(connection.health || {}), webhook: { ...(connection.health?.webhook || {}), verifiedAt: new Date().toISOString() } };
  const { error } = await db.from("channel_connections").update({ health }).eq("id", connection.id);
  if (error) console.error("[webhooks.whatsapp.verify]", error.message);
  return true;
}
