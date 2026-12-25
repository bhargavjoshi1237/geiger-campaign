import { emitWebhook } from "@/lib/webhooks/emit";

// Delivery events for sent email (server-only, service-role db): what the receiving mail server said, as
// Dash forwards it from the provider. Updates the delivery, puts dead addresses and complaints on the
// suppression list so nothing is sent to them again, and records the event for reports, automations and
// webhooks. The same event may arrive twice, so every step checks whether it was done already.

const TYPES = new Set(["delivered", "bounced", "complained", "delayed"]);
const COLUMNS = "id, project_id, contact_id, campaign_id, source_type, source_id, variant, to_address, status, delivered_at, bounced_at, metadata, created_at";
// An event can overtake the reply to our own send request, before the provider's id is saved.
const OVERTAKE_WAIT_MS = 2_500;

const text = (value, max = 500) => (typeof value === "string" ? value.trim().slice(0, max) : "");

// The posted JSON as a clean event, or null when it isn't one.
export function parseEmailEvent(body) {
  if (!body || typeof body !== "object" || !TYPES.has(body.type)) return null;
  const ids = [...new Set([text(body.providerId, 200), text(body.messageId, 200)].filter(Boolean))];
  if (!ids.length) return null;
  const at = Date.parse(body.at || "");
  return {
    type: body.type,
    ids,
    at: new Date(Number.isNaN(at) ? Date.now() : Math.min(at, Date.now())).toISOString(),
    hard: body.type === "bounced" && body.bounceType === "hard",
    reason: text(body.reason),
  };
}

async function findDelivery(db, ids) {
  const { data, error } = await db.from("deliveries").select(COLUMNS).in("provider_id", ids).eq("channel", "email").limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function suppress(db, delivery, { reason, event }) {
  const value = String(delivery.to_address || "").trim().toLowerCase();
  if (!value) return;
  const { error } = await db.from("suppressions").insert({
    project_id: delivery.project_id,
    kind: "email",
    value,
    reason,
    source: "Email delivery",
    metadata: { deliveryId: delivery.id, campaignId: delivery.campaign_id, note: event.reason || null, at: event.at },
  });
  // Already on the list.
  if (error && error.code !== "23505") throw new Error(error.message);
}

// Written directly rather than with recordEvent(): a bounce isn't activity by the contact.
async function track(db, delivery, name, event) {
  if (delivery.source_type === "test") return;
  const { error } = await db.from("tracked_events").insert({
    project_id: delivery.project_id,
    contact_id: delivery.contact_id,
    name,
    source: "email",
    delivery_id: delivery.id,
    campaign_id: delivery.campaign_id,
    occurred_at: event.at,
    properties: {
      campaign_id: delivery.campaign_id,
      delivery_id: delivery.id,
      source_type: delivery.source_type,
      source_id: delivery.source_id,
      variant: delivery.variant,
      ...(name === "email_bounced" ? { bounce_type: event.hard ? "hard" : "soft" } : {}),
      reason: event.reason || null,
    },
  });
  if (error) console.error("[email.events.track]", error.message);
}

const notify = (db, delivery, name, event) =>
  delivery.source_type === "test"
    ? null
    : emitWebhook(db, delivery.project_id, name, {
        deliveryId: delivery.id,
        campaignId: delivery.campaign_id,
        contactId: delivery.contact_id,
        email: delivery.to_address,
        ...(name === "email.bounced" ? { bounceType: event.hard ? "hard" : "soft" } : {}),
        ...(event.reason ? { reason: event.reason } : {}),
        at: event.at,
      });

async function update(db, delivery, patch, refine) {
  const { data, error } = await refine(db.from("deliveries").update(patch).eq("id", delivery.id)).select("id").maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

async function onDelivered(db, delivery, event) {
  const first = await update(db, delivery, { delivered_at: event.at }, (q) => q.is("delivered_at", null));
  // Opens, clicks and bounces say more than "delivered", so they keep their status.
  await update(db, delivery, { status: "delivered" }, (q) => q.in("status", ["queued", "sent"]));
  if (first) await notify(db, delivery, "email.delivered", event);
}

async function onBounced(db, delivery, event) {
  if (event.hard) {
    await suppress(db, delivery, { reason: "hard_bounce", event });
    if (delivery.contact_id) await db.from("contacts").update({ status: "bounced" }).eq("id", delivery.contact_id).eq("project_id", delivery.project_id).in("status", ["subscribed", "pending"]);
  }
  const patch = { status: "bounced", bounced_at: event.at, error: event.reason || (event.hard ? "The address doesn't accept mail." : "The mail server refused the message.") };
  if (!(await update(db, delivery, patch, (q) => q.is("bounced_at", null)))) return;
  await track(db, delivery, "email_bounced", event);
  await notify(db, delivery, "email.bounced", event);
}

async function onComplained(db, delivery, event) {
  await suppress(db, delivery, { reason: "complaint", event });
  if (delivery.contact_id) await db.from("contacts").update({ status: "complained" }).eq("id", delivery.contact_id).eq("project_id", delivery.project_id).neq("status", "complained");
  if (!(await update(db, delivery, { status: "complained" }, (q) => q.neq("status", "complained")))) return;
  await track(db, delivery, "email_complained", event);
  await notify(db, delivery, "email.complained", event);
}

const onDelayed = (db, delivery, event) =>
  update(db, delivery, { metadata: { ...(delivery.metadata || {}), delayedAt: event.at, delayReason: event.reason || null } }, (q) => q.in("status", ["queued", "sent"]));

const HANDLERS = { delivered: onDelivered, bounced: onBounced, complained: onComplained, delayed: onDelayed };

// -> true when the event belonged to a delivery of ours. Throws on a database error, so the sender tries again.
export async function applyEmailEvent(db, event, { waitMs = OVERTAKE_WAIT_MS } = {}) {
  let delivery = await findDelivery(db, event.ids);
  if (!delivery && waitMs && Date.now() - Date.parse(event.at) < 60_000) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    delivery = await findDelivery(db, event.ids);
  }
  if (!delivery) return false;
  await HANDLERS[event.type](db, delivery, event);
  return true;
}
