import { PHONE_CHANNELS } from "@/lib/audience/contact_model";
import { POLICY_SOURCES } from "@/lib/channels/policy";
import { CONSENT_UNKNOWN, numberOptedOut } from "@/lib/channels/records";
import { adminClient } from "@/lib/supabase/admin";
import { loadConnection } from "./connections";
import { PROVIDERS } from "./providers";
import { STALE_QUEUED_MS, isTemporaryError, providerKey, reusePlan } from "./retry";

// The single outbound path for every channel (server-only): log -> provider -> update log.
// Every send is recorded in campaign.deliveries first ("queued"), so a failed or uncertain delivery is
// still auditable, then handed to the channel's provider (email goes through geiger-dash). Callers
// authorize first; this runs on the service role because deliveries are server-written.
//
//   dispatch({
//     projectId, channel: "email", to: "a@b.co", contactId,
//     source: { type: "campaign", id: campaignId }, campaignId, variant: "B",
//     idempotencyKey: `campaign:${campaignId}:${contactId}`,
//     message: { subject, html, from } | async ({ deliveryId }) => ({ subject, html, from }),
//   })
//
// `message` may be a function so the body can embed the delivery id (tracking pixel, signed links).
// A key that was already used returns its earlier result (`duplicate`). Pass retry: "auto" to send a failed
// delivery again when the rules in ./retry.js allow it, or "manual" when a person asked for it.
// Returns { status, deliveryId, providerId, error, uncertain, temporary, optedOut, attempts, firstAttemptAt, duplicate? } and never throws.

export const DELIVERY_STATUS = Object.freeze({
  queued: "queued",
  sent: "sent",
  delivered: "delivered",
  failed: "failed",
  notSent: "not_sent",
});

const EXISTING_COLUMNS = "id, status, provider_id, error, metadata, created_at, updated_at";

// The earlier result of an already used key. A delivery interrupted mid-send has an unknown outcome.
function earlierResult(row) {
  const meta = row.metadata || {};
  const interrupted = row.status === DELIVERY_STATUS.queued && Date.now() - Date.parse(row.updated_at || row.created_at || 0) > STALE_QUEUED_MS;
  return {
    status: row.status,
    deliveryId: row.id,
    providerId: row.provider_id,
    error: row.error || (interrupted ? "The provider outcome is unknown." : null),
    uncertain: row.status === DELIVERY_STATUS.queued || meta.uncertain === true,
    temporary: meta.temporary === true,
    attempts: Number(meta.attempts) || 1,
    firstAttemptAt: meta.keyAt || row.created_at || null,
    duplicate: true,
  };
}

// Marketing never goes to a number that said STOP, whichever contact it is sent to. -> the refusal, or null to go on.
async function stoppedNumber(db, { projectId, channel, to, source }) {
  if (!PHONE_CHANNELS.includes(channel) || !POLICY_SOURCES.includes(source?.type)) return null;
  const stopped = await numberOptedOut(db, projectId, channel, to);
  if (stopped === null) return { status: DELIVERY_STATUS.failed, error: CONSENT_UNKNOWN, temporary: true };
  return stopped ? { status: DELIVERY_STATUS.notSent, error: "This number opted out of messages on this channel.", optedOut: true } : null;
}

const findByKey = (db, key) => db.from("deliveries").select(EXISTING_COLUMNS).eq("idempotency_key", key).maybeSingle();

export async function dispatch({
  db = adminClient(),
  projectId,
  channel,
  to,
  contactId = null,
  connectionId = null,
  source = { type: "campaign", id: null },
  campaignId = null,
  variant = null,
  idempotencyKey = null,
  message,
  metadata = {},
  retry = null,
}) {
  if (!db) return { status: DELIVERY_STATUS.notSent, deliveryId: null, error: "Server database access isn't configured." };
  if (!projectId || !channel || !to) {
    return { status: DELIVERY_STATUS.failed, deliveryId: null, error: "projectId, channel and to are required." };
  }
  const provider = PROVIDERS[channel];
  if (!provider) return { status: DELIVERY_STATUS.failed, deliveryId: null, error: `Unknown channel "${channel}".` };

  let attempt = { attempts: 1, keyVersion: 0, keyAt: new Date().toISOString() };
  let deliveryId = null;
  let meta = metadata;

  if (idempotencyKey) {
    const { data: existing, error: lookupError } = await findByKey(db, idempotencyKey);
    if (lookupError) {
      console.error("[messaging.dispatch] key lookup failed", lookupError.message);
      return { status: DELIVERY_STATUS.failed, deliveryId: null, error: "Couldn't check whether this was already sent. Try again.", temporary: true, attempts: 0 };
    }
    if (existing) {
      const plan = reusePlan(existing, { channel, mode: retry });
      if (!plan) return earlierResult(existing);
      // Compare-and-set on updated_at, so two retries can't both take the row.
      meta = { ...(existing.metadata || {}), ...metadata, ...plan };
      const { data: taken } = await db
        .from("deliveries")
        .update({ status: DELIVERY_STATUS.queued, error: null, metadata: meta })
        .eq("id", existing.id)
        .eq("status", existing.status)
        .eq("updated_at", existing.updated_at)
        .select("id")
        .maybeSingle();
      if (!taken) return { ...earlierResult(existing), status: DELIVERY_STATUS.queued, uncertain: true };
      attempt = plan;
      deliveryId = existing.id;
    }
  }

  if (!deliveryId) {
    const { data: row, error: logError } = await db
      .from("deliveries")
      .insert({
        project_id: projectId,
        channel,
        status: DELIVERY_STATUS.queued,
        contact_id: contactId,
        to_address: String(to),
        source_type: source?.type || "campaign",
        source_id: source?.id || null,
        campaign_id: campaignId,
        variant,
        connection_id: connectionId,
        idempotency_key: idempotencyKey,
        metadata,
      })
      .select("id")
      .single();
    if (logError?.code === "23505" && idempotencyKey) {
      const { data: winner } = await findByKey(db, idempotencyKey);
      if (winner) return earlierResult(winner);
    }
    if (logError || !row) {
      console.error("[messaging.dispatch] log insert failed", logError?.message);
      return { status: DELIVERY_STATUS.failed, deliveryId: null, error: "Couldn't record the delivery." };
    }
    deliveryId = row.id;
  }

  let result;
  let handedOver = false;
  try {
    const built = typeof message === "function" ? await message({ deliveryId }) : message;
    const { connection, secrets } =
      channel === "email" ? { connection: null, secrets: null } : await loadConnection(db, projectId, channel, connectionId);
    result = await stoppedNumber(db, { projectId, channel, to, source });
    handedOver = !result;
    result ??= await provider.send({ db, projectId, deliveryId, to, message: built || {}, connection, secrets, idempotencyKey: providerKey(idempotencyKey, attempt.keyVersion) });
  } catch (error) {
    console.error(`[messaging.dispatch.${channel}]`, error);
    result = handedOver
      ? { status: DELIVERY_STATUS.failed, error: "The provider outcome is unknown.", uncertain: true }
      : { status: DELIVERY_STATUS.failed, error: error?.reason || "The message couldn't be prepared.", temporary: error?.temporary === true };
  }

  const now = new Date().toISOString();
  const status = result?.status || DELIVERY_STATUS.failed;
  const failed = status === DELIVERY_STATUS.failed;
  const uncertain = failed && result?.uncertain === true;
  const temporary = failed && !uncertain && (result?.temporary === true || isTemporaryError(result?.error));
  const { error: saveError } = await db
    .from("deliveries")
    .update({
      status,
      provider: result?.provider || provider.name,
      provider_id: result?.providerId || null,
      connection_id: result?.connectionId || connectionId,
      subject: result?.subject ?? null,
      error: result?.error ? String(result.error).slice(0, 500) : null,
      cost: Number(result?.cost) || 0,
      // Kept only when a later retry needs it, or to clear an earlier attempt's marks.
      ...(failed || attempt.attempts > 1 || attempt.keyVersion ? { metadata: { ...meta, ...attempt, uncertain, temporary } } : {}),
      ...(status === DELIVERY_STATUS.sent || status === DELIVERY_STATUS.delivered ? { sent_at: now } : {}),
    })
    .eq("id", deliveryId);
  if (saveError) console.error("[messaging.dispatch] log update failed", saveError.message);

  return {
    status,
    deliveryId,
    providerId: result?.providerId || null,
    error: result?.error || null,
    uncertain,
    temporary,
    optedOut: result?.optedOut === true,
    attempts: attempt.attempts,
    firstAttemptAt: attempt.keyAt,
  };
}
