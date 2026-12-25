// Stand-ins for the commerce routes. Recommendations and coupon codes come from the app's own code; there is no real
// store behind the demo, so connecting, importing and reminding shoppers are switched off.

import { campaignDb } from "../client.js";
import { PLAYGROUND_USER } from "../db.js";
import { change, find, invalid, missing, now, off, PROJECT, table, uuid } from "./demo.js";
import { generateCouponCodes, MAX_CODES_PER_RUN } from "../../commerce/coupons.js";
import { normalizeImport } from "../../commerce/import_plan.js";
import { platformInfo } from "../../commerce/platforms.js";
import { refundedSoFar } from "../../commerce/rows.js";
import { recommendForRule } from "../../commerce/recommendations_server.js";

const NO_STORE = "The demo isn't connected to a real store.";

function describe(store, extra = {}) {
  const info = platformInfo(store.platform);
  return {
    storeId: store.id,
    platform: info.key,
    ingestUrl: `https://campaign.example.com/api/public/commerce/${store.id}/events`,
    reachable: true,
    configured: Boolean(store.secret_hint),
    hint: store.secret_hint || "",
    rotatedAt: store.secret_rotated_at || null,
    secretSource: info.secretSource,
    signatureHeader: info.signatureHeader,
    topics: info.topics,
    apiSupported: info.key !== "custom",
    api: store.metadata?.connection || null,
    ...extra,
  };
}

const storeOf = ({ params }) => find("stores", params.projectId, params.storeId);

const connection = (call) => {
  const store = storeOf(call);
  return store ? describe(store) : missing("Store not found.");
};

function setSecret(call) {
  const store = storeOf(call);
  if (!store) return missing("Store not found.");
  const pasted = platformInfo(store.platform).secretSource === "store";
  const secret = pasted ? String(call.body?.secret || "").trim() : `demo_only_${uuid().slice(0, 8)}`;
  if (pasted && secret.length < 16) return invalid("Paste the webhook signing secret from your store.");
  change(store, { secret_hint: secret.slice(-4), secret_rotated_at: now() });
  return describe(store, { secret: pasted ? null : secret });
}

function disconnect(call) {
  const store = storeOf(call);
  if (!store) return missing("Store not found.");
  const { connection: _forgotten, ...metadata } = store.metadata || {};
  return describe(change(store, { metadata }), { webhooksRemoved: false });
}

function latestImport({ params }) {
  const rows = table("store_imports").filter((r) => r.store_id === params.storeId && r.project_id === params.projectId);
  return { import: normalizeImport(rows.sort((a, b) => b.created_at.localeCompare(a.created_at))[0]) };
}

// Marking an order refunded or cancelled also lowers what its campaign earned.
function setOrderStatus({ params, body }) {
  const order = find("orders", params.projectId, params.orderId);
  if (!order) return missing("Order not found.");
  const before = { ...order };
  const patch = { status: body?.status, refunded_amount: refundedSoFar(order, { status: body?.status }) };
  const name = patch.refunded_amount > Number(before.refunded_amount || 0) ? "order_refunded" : patch.status === "cancelled" && before.status !== "cancelled" ? "order_cancelled" : null;
  change(order, patch);
  if (name) {
    const at = now();
    table("tracked_events").unshift({ id: uuid(), project_id: params.projectId, contact_id: order.contact_id, anonymous_id: null, name, source: "commerce", campaign_id: order.attributed_campaign_id, delivery_id: null, revenue: null, currency: order.currency, url: null, referrer: null, utm: {}, metadata: {}, occurred_at: at, created_at: at, updated_at: at, deleted_at: null, properties: { store_id: order.store_id, order_id: order.id, external_id: order.external_id, number: order.number, order_total: order.total, refunded_total: patch.refunded_amount } });
  }
  const contact = table("contacts").find((c) => c.id === order.contact_id) || null;
  return { order: { ...order, contact } };
}

function forgetStoreCoupon({ params }) {
  const coupon = find("coupons", params.projectId, params.couponId);
  if (!coupon) return missing("Coupon not found.");
  const { storeSync: _forgotten, ...metadata } = coupon.metadata || {};
  change(coupon, { metadata });
  return { removed: false, stays: 0 };
}

function createCodes({ params, body }) {
  const coupon = find("coupons", params.projectId, params.couponId);
  if (!coupon) return missing("Coupon not found.");
  const count = Math.trunc(Number(body?.count));
  if (!(count >= 1 && count <= MAX_CODES_PER_RUN)) return invalid(`Generate between 1 and ${MAX_CODES_PER_RUN} codes at a time.`);
  const batch = now();
  const rows = table("coupon_codes");
  const codes = generateCouponCodes(count, { prefix: body.prefix ?? coupon.code, length: body.length, exclude: new Set(rows.map((r) => r.code)) });
  for (const code of codes) {
    rows.push({ id: uuid(), project_id: params.projectId, coupon_id: coupon.id, code, batch, redeemed_at: null, order_id: null, contact_id: null, claimed_at: null, pushed_at: null, metadata: {}, created_by: PLAYGROUND_USER.id, created_at: batch, updated_at: batch, deleted_at: null });
  }
  change(coupon, { unique_codes: true });
  return { created: codes.length, batch, codes };
}

function previewRule({ params, body }) {
  if (!body?.rule || typeof body.rule !== "object") return invalid("A rule is required.");
  return recommendForRule(campaignDb(), params.projectId, body.rule, { contactId: body.contactId || null, productIds: body.productId ? [body.productId] : [] });
}

const STORE = `${PROJECT}/commerce/stores/:storeId`;

export const commerceRoutes = [
  ["GET", `${STORE}/connection`, connection],
  ["POST", `${STORE}/connection`, setSecret],
  ["PUT", `${STORE}/connection`, off(NO_STORE)],
  ["DELETE", `${STORE}/connection`, disconnect],
  ["GET", `${STORE}/import`, latestImport],
  ["POST", `${STORE}/import`, off(NO_STORE)],
  ["DELETE", `${STORE}/import`, latestImport],
  ["POST", `${PROJECT}/commerce/carts/:cartId/remind`, off()],
  ["POST", `${PROJECT}/commerce/orders/:orderId/status`, setOrderStatus],
  ["POST", `${PROJECT}/commerce/coupons/:couponId/codes`, createCodes],
  ["POST", `${PROJECT}/commerce/coupons/:couponId/store`, off(NO_STORE)],
  ["DELETE", `${PROJECT}/commerce/coupons/:couponId/store`, forgetStoreCoupon],
  ["POST", `${PROJECT}/commerce/recommendations/preview`, previewRule],
];
