import { createHash } from "node:crypto";
import { ApiError, badRequest, notFound } from "@/lib/server/http";
import { money, refundedSoFar } from "./rows";

// What happens to an order after it was placed, as tracked events (server-only, service role). Each event's id is
// made from the order, so recording the same refund or cancellation again adds nothing. They are written before the
// order itself is changed: a failed write leaves the order as it was, and the next try records it.

const ORDER_STATUSES = new Set(["pending", "paid", "fulfilled", "partially_refunded", "refunded", "cancelled"]);
const ORDER_SELECT = "*, contact:contact_id(id, email, first_name, last_name)";

export function orderEventId(orderId, name = "order_completed") {
  const hex = createHash("sha256").update(`${name}:${orderId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const eventRow = (order, name, properties, { id, occurredAt = null, recordedAt = null }) => ({
  id,
  project_id: order.project_id,
  contact_id: order.contact_id,
  name,
  source: "commerce",
  campaign_id: order.attributed_campaign_id,
  currency: order.currency,
  occurred_at: occurredAt || new Date().toISOString(),
  ...(recordedAt ? { created_at: recordedAt } : {}),
  properties: { store_id: order.store_id, order_id: order.id, external_id: order.external_id, number: order.number, order_total: Number(order.total), ...properties },
});

// The refund and cancellation events that `patch` brings to a stored order. `order` is the row before the change.
export function orderChangeEvents(order, patch, times = {}) {
  const events = [];
  const before = Number(order.refunded_amount) || 0;
  const refunded = Number(patch.refunded_amount) || 0;
  if (refunded > before) {
    const id = orderEventId(`${order.id}:${refunded.toFixed(2)}`, "order_refunded");
    events.push(eventRow(order, "order_refunded", { amount: money(refunded - before), refunded_total: refunded }, { id, ...times }));
  }
  if (patch.status === "cancelled" && order.status !== "cancelled") {
    events.push(eventRow(order, "order_cancelled", { total: Number(order.total) }, { id: orderEventId(order.id, "order_cancelled"), ...times }));
  }
  return events;
}

export async function recordOrderEvents(db, events) {
  if (!events.length) return;
  const { error } = await db.from("tracked_events").upsert(events, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw new Error(`order events: ${error.message}`);
}

// Corrects an order's status by hand, as the Orders screen does -> the saved row. `db` is the person's own
// connection, so their permissions apply; events need the service role.
export async function correctOrderStatus(db, admin, { projectId, orderId, status }) {
  if (!ORDER_STATUSES.has(status)) throw badRequest("Choose one of the listed statuses.");
  const { data: order, error } = await db.from("orders").select("*").eq("project_id", projectId).eq("id", orderId).is("deleted_at", null).maybeSingle();
  if (error) throw new ApiError(500, "Couldn't load this order.");
  if (!order) throw notFound("Order not found.");
  const patch = { status, refunded_amount: refundedSoFar(order, { status }) };
  await recordOrderEvents(admin, orderChangeEvents(order, patch));
  const { data: saved, error: saveError } = await db.from("orders").update(patch).eq("project_id", projectId).eq("id", orderId).select(ORDER_SELECT).single();
  if (saveError) throw new ApiError(500, "Couldn't update this order.");
  return saved;
}
