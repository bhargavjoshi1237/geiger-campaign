// What a store order, its refunds and a site's own events do to the money a creator is owed. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/commerce/__tests__/creator_orders.test.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { PROJECT, ago, memoryDb, storeRow } from "./harness.mjs";

const { fromCustom, fromShopify, fromWooCommerce } = await import("@/lib/commerce/adapters");
const { processCommerceEvent } = await import("@/lib/commerce/ingest");
const { applyOrders } = await import("@/lib/commerce/import_records");
const { correctOrderStatus } = await import("@/lib/commerce/order_events");
const { sweepAffiliateAttribution } = await import("@/lib/creators/attribution");
const { generatePayouts } = await import("@/lib/creators/payouts");
const { periodOf } = await import("@/lib/creators/ledger");

const CLICK = "77777777-7777-4777-8777-777777777777";
const percent = { kind: "percent", value: 10, holdDays: 0 };
const flat = { kind: "flat", value: 10, holdDays: 0 };
const makeLink = (extra = {}) => ({
  id: randomUUID(), project_id: PROJECT, creator_id: "c1", code: "LENA", discount_code: "LENA15", status: "active", currency: "USD", commission: percent,
  attribution_window_days: 30, clicks: 0, conversions: 0, revenue: 0, commission_earned: 0, metadata: {}, deleted_at: null, ...extra,
});

function shop(platform = "shopify", { link = {}, tables = {} } = {}) {
  const store = storeRow({ platform, currency: "USD", domain: "x.myshopify.com" });
  const { db, table } = memoryDb({
    stores: [store], affiliate_links: [makeLink(link)], affiliate_conversions: [], tracked_events: [], orders: [], contacts: [], payouts: [], collaborations: [],
    creator_worker_cursors: [{ job: "affiliate_attribution", cursor_at: ago(20), cursor_id: null }], ...tables,
  });
  const ctx = { db, store, projectId: PROJECT, settings: {} };
  const read = { shopify: fromShopify, woocommerce: fromWooCommerce, custom: fromCustom }[platform];
  let n = 0;
  return {
    db, table, ctx,
    send: async (topic, payload) => {
      for (const event of read(topic, payload, store, `hook-${(n += 1)}`)) await processCommerceEvent(ctx, event);
    },
    site: (properties, extra = {}) => {
      const at = new Date().toISOString();
      table("tracked_events").push({ id: randomUUID(), project_id: PROJECT, contact_id: null, anonymous_id: "visitor", name: "order_completed", source: "web", properties, revenue: 100, currency: "USD", utm: {}, occurred_at: at, created_at: at, deleted_at: null, ...extra });
    },
    // Rows here are stamped to the millisecond, so what comes after a sweep needs a later one.
    sweep: async () => {
      await sweepAffiliateAttribution(db);
      await new Promise((resolve) => setTimeout(resolve, 3));
    },
    conversion: () => table("affiliate_conversions")[0],
    events: (name) => table("tracked_events").filter((e) => e.name === name),
  };
}

const shopifyOrder = (extra = {}) => ({
  id: 5001, name: "#1001", created_at: ago(2), updated_at: ago(2), financial_status: "paid", currency: "USD", total_price: "100.00", subtotal_price: "100.00",
  discount_codes: [{ code: "LENA15" }], customer: { email: "a@b.co" }, line_items: [], refunds: [], ...extra,
});
const shopifyRefund = (id, amount) => ({ id, order_id: 5001, created_at: ago(1), transactions: [{ kind: "refund", status: "success", amount }] });
const wooOrder = (extra = {}) => ({
  id: 77, number: "77", status: "processing", currency: "USD", total: "100.00", date_created_gmt: ago(2).slice(0, 19), date_modified_gmt: ago(2).slice(0, 19),
  billing: { email: "a@b.co" }, coupon_lines: [{ code: "lena15" }], line_items: [], refunds: [], ...extra,
});

// --- Refunds ---------------------------------------------------------------------------------------

test("a WooCommerce refund is recorded and takes the commission back", async () => {
  const s = shop("woocommerce");
  await s.send("order.created", wooOrder());
  await s.sweep();
  assert.equal(s.conversion().commission, 10);

  const refunded = wooOrder({ status: "refunded", refunds: [{ id: 1, total: "-100.00" }] });
  await s.send("order.updated", refunded);
  await s.send("order.updated", refunded);
  assert.equal(s.events("order_refunded").length, 1, "the same refund counts once");
  const { refunded_total: total, order_total: orderTotal } = s.events("order_refunded")[0].properties;
  assert.deepEqual([total, orderTotal], [100, 100]);
  await s.sweep();
  assert.equal(s.conversion().status, "rejected");
  assert.equal(s.table("affiliate_links")[0].commission_earned, 0);
});

test("a Shopify refund counts once, whichever message brings it first", async () => {
  for (const order of [["update", "refund"], ["refund", "update"]]) {
    const s = shop();
    await s.send("orders/create", shopifyOrder());
    const refund = shopifyRefund(9, "30.00");
    for (const which of order) {
      if (which === "refund") await s.send("refunds/create", refund);
      else await s.send("orders/updated", shopifyOrder({ financial_status: "partially_refunded", refunds: [refund], updated_at: ago(0) }));
    }
    assert.equal(s.events("order_refunded").length, 1, order.join(" then "));
    assert.equal(s.table("orders")[0].refunded_amount, 30);
    await s.sweep();
    assert.equal(s.conversion().commission, 7);
  }
});

test("a small refund shrinks a percentage and leaves a flat amount; only a full one rejects", async () => {
  const cases = [[percent, 9.5, 2.5], [flat, 10, 10]];
  for (const [commission, afterFive, afterMore] of cases) {
    const s = shop("shopify", { link: { commission } });
    await s.send("orders/create", shopifyOrder());
    await s.sweep();
    await s.send("refunds/create", shopifyRefund(9, "5.00"));
    await s.sweep();
    assert.deepEqual([s.conversion().status, s.conversion().commission, s.conversion().revenue], ["pending", afterFive, 95]);
    await s.send("refunds/create", shopifyRefund(10, "70.00"));
    await s.sweep();
    assert.equal(s.conversion().commission, afterMore);
    await s.send("refunds/create", shopifyRefund(11, "500.00"));
    await s.sweep();
    assert.equal(s.conversion().status, "rejected");
    assert.ok(s.conversion().commission >= 0);
  }
});

test("a cancelled order rejects the commission", async () => {
  const s = shop("shopify", { link: { commission: flat } });
  await s.send("orders/create", shopifyOrder());
  await s.sweep();
  await s.send("orders/cancelled", shopifyOrder({ cancelled_at: ago(0), updated_at: ago(0) }));
  await s.sweep();
  assert.equal(s.conversion().status, "rejected");
  assert.equal(s.conversion().metadata.rejectedReason, "order_cancelled");
});

test("marking an order refunded on the Orders screen records the refund", async () => {
  const s = shop();
  await s.send("orders/create", shopifyOrder());
  await s.sweep();
  const [order] = s.table("orders");
  const saved = await correctOrderStatus(s.db, s.db, { projectId: PROJECT, orderId: order.id, status: "refunded" });
  assert.equal(Number(saved.refunded_amount), 100);
  await correctOrderStatus(s.db, s.db, { projectId: PROJECT, orderId: order.id, status: "refunded" });
  await s.send("refunds/create", shopifyRefund(9, "100.00"));
  assert.equal(s.events("order_refunded").length, 1);
  await s.sweep();
  assert.equal(s.conversion().status, "rejected");
  await assert.rejects(correctOrderStatus(s.db, s.db, { projectId: PROJECT, orderId: order.id, status: "lost" }), /listed/);
});

test("a refund found while importing the store's history reaches the creator", async () => {
  const s = shop("woocommerce");
  await s.send("order.created", wooOrder());
  await s.sweep();
  const page = fromWooCommerce("order.updated", wooOrder({ status: "refunded", refunds: [{ id: 1, total: "-100.00" }] }), s.ctx.store, "x").map((e) => e.data);
  await applyOrders({ ...s.ctx, now: Date.now() }, page);
  assert.equal(s.table("orders")[0].status, "refunded");
  assert.equal(s.conversion().status, "rejected");
});

test("a site's own server can report refunds one by one", async () => {
  const s = shop();
  s.site({ order_id: "A1", affiliate_code: "LENA" }, { source: "api" });
  await s.sweep();
  s.site({ order_id: "A1", amount: 20 }, { source: "api", name: "order_refunded", revenue: null });
  s.site({ order_id: "A1", amount: 30 }, { source: "api", name: "order_refunded", revenue: null });
  s.site({ order_id: "A1" }, { source: "web", name: "order_refunded", revenue: null });
  await s.sweep();
  assert.deepEqual([s.conversion().commission, s.conversion().status], [5, "pending"], "a refund only a browser reports changes nothing");
});

// --- One order, one conversion ---------------------------------------------------------------------

test("one order is one conversion, whoever reports it first, and the store's copy wins", async () => {
  const store = (s) => s.send("orders/create", shopifyOrder());
  const copies = {
    "the script with the store's id": (s) => s.site({ order_id: "5001", affiliate_code: "LENA" }, { revenue: 999 }),
    "the script with the order number": (s) => s.site({ order_id: "1001", affiliate_code: "LENA" }, { revenue: 999 }),
    "the script with #number": (s) => s.site({ order_number: "#1001", coupon: "LENA15" }, { revenue: 999 }),
    "the site's server": (s) => s.site({ order_id: "5001", affiliate_code: "LENA" }, { source: "api", revenue: 999 }),
  };
  for (const [label, copy] of Object.entries(copies)) {
    for (const steps of [[copy, store], [store, copy], [copy, "sweep", store], [store, "sweep", copy]]) {
      const s = shop();
      for (const step of steps) await (step === "sweep" ? s.sweep() : step(s));
      await s.sweep();
      assert.equal(s.table("affiliate_conversions").length, 1, label);
      const c = s.conversion();
      assert.deepEqual([Number(c.revenue), c.commission, c.order_external_id, c.metadata.source], [100, 10, "5001", "commerce"], label);
      assert.ok(!c.metadata.browser && !c.metadata.browserMatch, label);
      assert.equal(s.table("affiliate_links")[0].conversions, 1);
    }
  }
});

test("two stores can both have an order 5001", async () => {
  const s = shop();
  await s.send("orders/create", shopifyOrder());
  const other = { ...s.ctx.store, id: "44444444-4444-4444-8444-444444444444" };
  s.table("stores").push(other);
  for (const event of fromShopify("orders/create", shopifyOrder(), other, "other")) await processCommerceEvent({ ...s.ctx, store: other }, event);
  await s.sweep();
  assert.equal(s.table("affiliate_conversions").length, 2);
  assert.equal(new Set(s.table("affiliate_conversions").map((c) => c.order_external_id)).size, 2);
});

test("a person's decision on an order stands when the store confirms it", async () => {
  const s = shop();
  s.site({ order_id: "5001", affiliate_code: "LENA" });
  await s.sweep();
  s.conversion().status = "rejected";
  await s.send("orders/create", shopifyOrder());
  await s.sweep();
  assert.equal(s.conversion().status, "rejected");
});

test("an order value the database refuses doesn't hold up the orders after it", async () => {
  const s = shop();
  s.site({ order_id: "bad", affiliate_code: "LENA" }, { revenue: 1e20 });
  s.site({ order_id: "good", affiliate_code: "LENA" });
  const from = s.db.from.bind(s.db);
  s.db.from = (name) => {
    const query = from(name);
    if (name !== "affiliate_conversions") return query;
    const insert = query.insert.bind(query);
    query.insert = (row) => (row.revenue > 1e12 ? { select: () => ({ single: async () => ({ data: null, error: { code: "22003", message: "numeric field overflow" } }) }) } : insert(row));
    return query;
  };
  await s.sweep();
  assert.deepEqual(s.table("affiliate_conversions").map((c) => c.order_external_id), ["good"]);
});

// --- A link without a code -------------------------------------------------------------------------

test("a click through a link without a code is found in what the store keeps", async () => {
  const link = { discount_code: "", commission: { ...percent, holdDays: 1 } };
  const landing = `/products/cup?utm_medium=affiliate&utm_content=LENA&gc_ref=LENA&gc_click=${CLICK}`;
  const plain = { discount_codes: [] };
  const wooMeta = [{ key: "_wc_order_attribution_session_entry", value: `https://shop.example.com${landing}` }, { key: "_wc_order_attribution_session_start_time", value: ago(2).slice(0, 19).replace("T", " ") }];
  const cases = {
    "Shopify landing page": ["shopify", "orders/create", shopifyOrder({ ...plain, landing_site: landing })],
    "Shopify order note": ["shopify", "orders/create", shopifyOrder({ ...plain, note_attributes: [{ name: "gc_ref", value: "LENA" }] })],
    WooCommerce: ["woocommerce", "order.created", wooOrder({ coupon_lines: [], meta_data: wooMeta })],
  };
  for (const [label, [platform, topic, payload]] of Object.entries(cases)) {
    const s = shop(platform, { link });
    await s.send(topic, payload);
    await s.sweep();
    assert.equal(s.table("affiliate_conversions").length, 1, label);
    assert.equal(s.conversion().status, "approved", `${label}: the store said so, so it may approve itself after the hold`);
  }
});

test("a click older than the link's window doesn't count", async () => {
  for (const [days, conversions] of [[20, 1], [60, 0]]) {
    const click = { id: randomUUID(), project_id: PROJECT, name: "affiliate_click", source: "web", contact_id: null, anonymous_id: CLICK, properties: {}, occurred_at: ago(days), created_at: ago(days), deleted_at: null };
    const s = shop("shopify", { link: { discount_code: "" }, tables: { tracked_events: [click] } });
    await s.send("orders/create", shopifyOrder({ discount_codes: [], landing_site: `/?gc_ref=LENA&gc_click=${CLICK}` }));
    await s.sweep();
    assert.equal(s.table("affiliate_conversions").length, conversions, `${days} days`);
  }
});

test("a match that only a browser vouches for waits for a person", async () => {
  const link = { discount_code: "", commission: { ...percent, holdDays: 1 } };

  // Anyone can tie their own click to someone else's email with the public key.
  const contact = { id: randomUUID(), project_id: PROJECT, email: "a@b.co", status: "subscribed", deleted_at: null };
  const linkId = randomUUID();
  const click = { id: randomUUID(), project_id: PROJECT, name: "affiliate_click", source: "web", contact_id: contact.id, anonymous_id: CLICK, properties: { linkId }, occurred_at: ago(9), created_at: ago(9), deleted_at: null };
  const claimed = shop("shopify", { link: { ...link, id: linkId }, tables: { contacts: [contact], tracked_events: [click] } });
  await claimed.send("orders/create", shopifyOrder({ discount_codes: [] }));
  await claimed.sweep();
  assert.deepEqual([claimed.conversion().attributed_via, claimed.conversion().status], ["click", "pending"]);
  assert.equal(claimed.conversion().metadata.browserMatch, true);

  // gc_ref from the site script, on an order the store confirms without naming a creator.
  for (const order of ["script first", "store first"]) {
    const s = shop("shopify", { link });
    const script = () => s.site({ order_id: "5001", gc_ref: "LENA" }, { occurred_at: ago(2), revenue: 999 });
    const store = () => s.send("orders/create", shopifyOrder({ discount_codes: [] }));
    for (const step of order === "script first" ? [script, store] : [store, script]) {
      await step();
      await s.sweep();
    }
    assert.equal(s.table("affiliate_conversions").length, 1, order);
    assert.deepEqual([Number(s.conversion().revenue), s.conversion().status, s.conversion().metadata.browserMatch], [100, "pending", true], order);
  }
});

test("a false claim gives way to the creator the store names", async () => {
  const s = shop("shopify", { link: { commission: { ...percent, holdDays: 1 } } });
  s.table("affiliate_links").push(makeLink({ code: "THIEF", discount_code: "", creator_id: "c2" }));
  s.site({ order_id: "5001", gc_ref: "THIEF" });
  await s.sweep();
  assert.equal(s.conversion().creator_id, "c2");
  await s.send("orders/create", shopifyOrder());
  await s.sweep();
  assert.deepEqual([s.table("affiliate_conversions").length, s.conversion().creator_id, s.conversion().status], [1, "c1", "approved"]);
  assert.equal(s.table("affiliate_links").find((l) => l.code === "THIEF").conversions, 0);
});

test("every coupon code on an order is checked for a creator", async () => {
  const s = shop();
  await s.send("orders/create", shopifyOrder({ discount_codes: [{ code: "WELCOME" }, { code: "FREESHIP" }, { code: "LENA15" }] }));
  await s.sweep();
  assert.equal(s.conversion()?.creator_id, "c1");
});

// --- Currencies --------------------------------------------------------------------------------------

test("a flat commission is in the link's currency, and currencies are never added together", async () => {
  const s = shop("shopify", { link: { commission: flat } });
  await s.send("orders/create", shopifyOrder({ currency: "JPY", total_price: "3000" }));
  await s.send("orders/create", shopifyOrder({ id: 5002, name: "#1002" }));
  await s.sweep();
  const yen = s.table("affiliate_conversions").find((c) => c.order_external_id === "5001");
  assert.deepEqual([yen.commission, yen.currency, yen.metadata.orderCurrency], [10, "USD", "JPY"]);
  const [link] = s.table("affiliate_links");
  assert.deepEqual([link.conversions, link.revenue, link.commission_earned], [2, 100, 20]);
  assert.deepEqual(link.metadata.totals, [{ currency: "USD", revenue: 100, commission: 20 }, { currency: "JPY", revenue: 3000, commission: 0 }]);
});

test("a percentage is paid in the order's own currency", async () => {
  const s = shop();
  await s.send("orders/create", shopifyOrder({ currency: "EUR" }));
  await s.sweep();
  assert.deepEqual([s.conversion().commission, s.conversion().currency], [10, "EUR"]);
  assert.equal(s.table("affiliate_links")[0].commission_earned, 0);
  assert.deepEqual(s.table("affiliate_links")[0].metadata.totals, [{ currency: "EUR", revenue: 100, commission: 10 }]);
});

// --- Payouts -----------------------------------------------------------------------------------------

async function onPayout(status, commission = percent) {
  const s = shop("shopify", { link: { commission } });
  await s.send("orders/create", shopifyOrder());
  await s.send("orders/create", shopifyOrder({ id: 5002, name: "#1002" }));
  await s.sweep();
  for (const c of s.table("affiliate_conversions")) c.status = "approved";
  await generatePayouts(s.db, { projectId: PROJECT, period: periodOf(new Date()) });
  const [payout] = s.table("payouts");
  assert.equal(payout.amount, 20);
  payout.status = status;
  if (status === "paid") for (const c of s.table("affiliate_conversions")) c.status = "paid";
  const first = () => s.table("affiliate_conversions").find((c) => c.order_external_id === "5001");
  return { ...s, payout: () => s.table("payouts")[0], first };
}

test("an unpaid payout is added up again after a refund, and says why", async () => {
  for (const status of ["pending", "approved"]) {
    const s = await onPayout(status);
    await s.send("refunds/create", shopifyRefund(9, "40.00"));
    await s.sweep();
    assert.equal(s.payout().amount, 16, status);
    assert.deepEqual(s.payout().metadata.changes.map(({ order, reason, before, after }) => ({ order, reason, before, after })), [{ order: "#1001", reason: "refunded", before: 10, after: 6 }]);
    await s.send("refunds/create", shopifyRefund(10, "60.00"));
    await s.sweep();
    assert.deepEqual([s.payout().amount, s.payout().status, s.payout().lines.conversions.count], [10, status, 1]);
    assert.deepEqual([s.first().status, s.first().payout_id], ["rejected", null]);
    assert.equal(s.payout().metadata.changes.length, 2);
  }
});

test("a payout that is left empty stays, at zero, with the reason", async () => {
  const s = await onPayout("pending");
  for (const c of s.table("orders")) await correctOrderStatus(s.db, s.db, { projectId: PROJECT, orderId: c.id, status: "refunded" });
  await s.sweep();
  assert.deepEqual([s.payout().amount, s.payout().deleted_at ?? null, s.payout().metadata.changes.length], [0, null, 2]);
});

test("a paid payout is never touched, and the refund shows on the conversion", async () => {
  const s = await onPayout("paid");
  await s.send("refunds/create", shopifyRefund(9, "100.00"));
  await s.sweep();
  assert.deepEqual([s.payout().amount, s.payout().metadata?.changes], [20, undefined]);
  const c = s.first();
  assert.deepEqual([c.status, c.commission, c.payout_id, c.metadata.refundedAfterPayment.refundedTotal], ["paid", 10, s.payout().id, 100]);
});

test("a payout marked paid while the refund was coming in keeps its order", async () => {
  const s = await onPayout("approved");
  const from = s.db.from.bind(s.db);
  let reads = 0;
  // The payout is paid between looking at it and adding it up again.
  s.db.from = (name) => {
    if (name === "payouts" && (reads += 1) === 2) s.payout().status = "paid";
    return from(name);
  };
  await s.send("refunds/create", shopifyRefund(9, "100.00"));
  await s.sweep();
  assert.equal(s.payout().amount, 20);
  assert.deepEqual([s.first().status, s.first().commission, s.first().payout_id], ["paid", 10, s.payout().id]);
  assert.equal(s.first().metadata.refundedAfterPayment.refundedTotal, 100);
});

test("conversions from before refunds were followed still shrink the right way", async () => {
  const s = shop();
  await s.send("orders/create", shopifyOrder());
  const [order] = s.table("orders");
  const legacy = { id: randomUUID(), project_id: PROJECT, affiliate_link_id: s.table("affiliate_links")[0].id, creator_id: "c1", order_external_id: order.id, revenue: 100, commission: 12, currency: "USD", attributed_via: "code", status: "approved", payout_id: null, occurred_at: ago(2), metadata: { code: "LENA" }, deleted_at: null };
  s.table("affiliate_conversions").push(legacy);
  await s.send("refunds/create", shopifyRefund(9, "50.00"));
  await s.sweep();
  assert.equal(s.table("affiliate_conversions").length, 1, "the order isn't counted again");
  assert.deepEqual([s.conversion().commission, s.conversion().status], [6, "approved"]);
});

test("the hold still approves what the store vouched for", async () => {
  const s = shop("shopify", { link: { commission: { ...percent, holdDays: 1 } } });
  await s.send("orders/create", shopifyOrder());
  await s.send("orders/create", shopifyOrder({ id: 5002, name: "#1002", created_at: ago(0.5) }));
  await s.sweep();
  assert.deepEqual(s.table("affiliate_conversions").map((c) => [c.order_external_id, c.status]).sort(), [["5001", "approved"], ["5002", "pending"]]);
});
