import { recordConsent as saveConsent } from "@/lib/channels/records";
import { dispatch } from "@/lib/messaging/dispatch";
import { recordEvent } from "@/lib/events/record";
import { emitWebhook } from "@/lib/webhooks/emit";
import { DEFAULT_OPT_IN_KEYWORDS, DEFAULT_OPT_OUT_KEYWORDS } from "../catalog";

// Shared pieces of the inbound webhook processors (server-only, service-role db): connection lookup by provider
// account, the consent ledger (STOP/START keywords, blocked bots, Messenger marketing opt-ins) and read receipts.

// The provider our own connect flow writes for each channel that shares one webhook address.
const PROVIDERS = { messenger: "meta_graph", instagram: "meta_graph", whatsapp: "meta_cloud", tiktok: "tiktok" };

// Live connections where `column` holds this account, oldest first. A shared webhook names only the account, so a row
// counts only when it was made by the connect flow and its credentials are stored.
export async function connectionsWhere(db, channel, column, value) {
  if (!value || !PROVIDERS[channel]) return [];
  const { data: rows, error } = await db
    .from("channel_connections")
    .select("*")
    .eq("channel", channel)
    .eq("provider", PROVIDERS[channel])
    .eq(column, String(value))
    .is("deleted_at", null)
    .order("created_at")
    .order("id")
    .limit(100);
  if (error) console.error("[social.connections.lookup]", error.message);
  if (!rows?.length) return [];
  const { data: stored, error: secretError } = await db.from("channel_secrets").select("connection_id, secrets").in("connection_id", rows.map((r) => r.id));
  if (secretError) console.error("[social.connections.secrets]", secretError.message);
  const ready = new Set((stored || []).filter((s) => Object.values(s.secrets || {}).some(Boolean)).map((s) => s.connection_id));
  return rows.filter((r) => ready.has(r.id));
}

export const connectionFor = async (db, channel, externalId) => (await connectionsWhere(db, channel, "external_id", externalId))[0] || null;

export async function secretsFor(db, connectionId) {
  const { data } = await db.from("channel_secrets").select("secrets").eq("connection_id", connectionId).maybeSingle();
  return data?.secrets || {};
}

export async function threadExists(db, connectionId, threadId) {
  const { data } = await db
    .from("conversations")
    .select("id")
    .eq("connection_id", connectionId)
    .eq("external_thread_id", String(threadId))
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  return Boolean(data);
}

export async function contactForIdentity(db, projectId, channel, externalId) {
  if (!externalId) return null;
  const { data } = await db
    .from("contacts")
    .select("id")
    .eq("project_id", projectId)
    .eq(`metadata->identities->>${channel}`, String(externalId))
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  return data?.id || null;
}

// Appends to the consent ledger (latest row per contact + channel wins); with `phone`, for everyone with that number.
export async function recordConsent(db, { projectId, contactId, channel, status, source, proof = {}, phone = null }) {
  if (!contactId) return false;
  if (!(await saveConsent(db, { projectId, contactId, channel, status, source, proof, phone }))) return false;
  await recordEvent(db, { projectId, contactId, name: status === "opted_out" ? "consent.opted_out" : "consent.opted_in", properties: { channel, source }, source: "system" });
  if (status === "opted_out") await emitWebhook(db, projectId, "contact.unsubscribed", { contactId, channel, source });
  return true;
}

// Letters of any alphabet: a customer's own words can be "ARRÊT" or "СТОП".
const normalizeKeyword = (text) => String(text || "").trim().toUpperCase().replace(/[^\p{L}\p{N} ]/gu, "").trim();
const bag = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

// STOP / START style keywords on messaging channels: logs consent, confirms in-thread, and reports what happened
// ("opted_out" | "opted_in" | null) so the caller can skip chat automation for the keyword itself.
export async function handleConsentKeyword(db, { projectId, connection, channel, contactId, to, text, messageId }) {
  // Social and RCS connections keep their settings in config, SMS and WhatsApp in metadata.
  const settings = { ...bag(connection?.config?.settings), ...bag(connection?.metadata?.settings) };
  const word = normalizeKeyword(text);
  if (!word || word.length > 20) return null;
  const optOut = (settings.optOutKeywords?.length ? settings.optOutKeywords : DEFAULT_OPT_OUT_KEYWORDS).map(normalizeKeyword);
  const optIn = (settings.optInKeywords?.length ? settings.optInKeywords : DEFAULT_OPT_IN_KEYWORDS).map(normalizeKeyword);
  const status = optOut.includes(word) ? "opted_out" : optIn.includes(word) ? "opted_in" : null;
  if (!status) return null;

  const saved = await recordConsent(db, { projectId, contactId, phone: to, channel, status, source: "keyword", proof: { keyword: word, messageId, text: String(text).slice(0, 160) } });
  // Never confirms a STOP that couldn't be saved.
  if (!saved) return status;
  const brand = connection?.config?.brand || connection?.name || "us";
  await dispatch({
    db,
    projectId,
    channel,
    to,
    contactId,
    connectionId: connection?.id || null,
    source: { type: "transactional", id: null },
    idempotencyKey: `consent:${channel}:${messageId}`,
    message: {
      text:
        status === "opted_out"
          ? `You're unsubscribed and won't get more messages from ${brand}. Reply START to resubscribe.`
          : `You're subscribed to messages from ${brand} again. Reply STOP to unsubscribe.`,
    },
    metadata: { consentConfirmation: status },
  });
  return status;
}

// Marks outbound messages in a thread delivered/read from a platform receipt (watermark or message ids).
export async function markOutbound(db, { connectionId, threadId, status, watermark = null, mids = null }) {
  const { data: thread } = await db
    .from("conversations")
    .select("id")
    .eq("connection_id", connectionId)
    .eq("external_thread_id", String(threadId))
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  if (!thread) return;
  let query = db
    .from("conversation_messages")
    .update({ status })
    .eq("conversation_id", thread.id)
    .eq("direction", "outbound")
    .in("status", status === "read" ? ["sent", "delivered"] : ["sent"]);
  if (mids?.length) query = query.in("external_id", mids.map(String));
  else if (watermark) query = query.lte("sent_at", new Date(Number(watermark)).toISOString());
  const { error } = await query;
  if (error) console.error("[social.receipts]", error.message);
}

// Throttled "last webhook event" stamp on the connection health, shown on the channel screen.
export async function stampWebhookEvent(db, connection) {
  const last = connection.health?.webhook?.lastEventAt;
  if (last && Date.now() - new Date(last).getTime() < 5 * 60_000) return;
  const health = { ...(connection.health || {}), webhook: { ...(connection.health?.webhook || {}), lastEventAt: new Date().toISOString() } };
  const { error } = await db.from("channel_connections").update({ health }).eq("id", connection.id);
  if (error) console.error("[social.webhook.stamp]", error.message);
}
