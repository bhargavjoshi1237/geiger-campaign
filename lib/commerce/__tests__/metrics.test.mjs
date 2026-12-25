// Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/commerce/__tests__/metrics.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

const { netRevenue, totalInPrimaryCurrency, totalsByCurrency } = await import("@/lib/commerce/metrics");
const { couponCodesToCsv, formatCouponValue } = await import("@/lib/commerce/coupons");
const { loadCampaignRows, netOfRefunds, rollupCampaignMetrics } = await import("@/lib/campaigns/metrics");
const { memoryDb, PROJECT, ago } = await import("./harness.mjs");
const { workspaceFormatters } = await import("@/lib/settings/locale");

const orders = [
  { total: 100, refundedAmount: 0, status: "paid", currency: "EUR" },
  { total: 50, refundedAmount: 20, status: "partially_refunded", currency: "eur" },
  { total: 10, refundedAmount: 0, status: "paid", currency: "USD" },
  { total: 999, refundedAmount: 0, status: "cancelled", currency: "GBP" },
];

test("each currency keeps its own total", () => {
  assert.deepEqual(
    totalsByCurrency(orders, netRevenue).map((t) => [t.currency, t.total, t.count]),
    [["USD", 10, 1], ["EUR", 130, 2], ["GBP", 0, 1]],
  );
});

test("the workspace's currency leads when it has orders, otherwise the most used one", () => {
  const own = totalInPrimaryCurrency(orders, netRevenue, { currency: "USD" });
  assert.deepEqual([own.currency, own.total, own.others.map((o) => o.currency)], ["USD", 10, ["EUR"]]);
  const other = totalInPrimaryCurrency(orders, netRevenue, { currency: "JPY" });
  assert.deepEqual([other.currency, other.total], ["EUR", 130]);
  assert.deepEqual(totalInPrimaryCurrency([], netRevenue, { currency: "JPY" }), { currency: "JPY", total: 0, count: 0, others: [] });
});

test("coupon values follow the workspace's locale", () => {
  const german = workspaceFormatters({ locale: "de-DE", currency: "EUR", timezone: "Europe/Berlin" });
  assert.equal(formatCouponValue({ kind: "fixed", value: 5.5 }, "EUR", german).replace(/\s/g, " "), "5,50 €");
  assert.equal(formatCouponValue({ kind: "percent", value: 12.5 }, "EUR", german).replace(/\s/g, " "), "12,5 %");
  assert.equal(formatCouponValue({ kind: "free_shipping", value: 0 }, "EUR", german), "Free shipping");
});

test("a campaign's revenue is what its orders kept, with each currency apart", async () => {
  const order = (id, total, refunded, status, currency = "USD") => ({ id, project_id: PROJECT, attributed_campaign_id: "c1", total, refunded_amount: refunded, status, currency, deleted_at: null });
  const rows = [order("o1", 100, 0, "paid"), order("o2", 100, 40, "partially_refunded"), order("o3", 100, 100, "refunded"), order("o4", 80, 0, "cancelled"), order("o5", 70, 10, "partially_refunded", "EUR")];
  const event = (id, revenue, currency, extra = {}) => ({ id: `e-${id}`, project_id: PROJECT, campaign_id: "c1", name: "order_completed", revenue, currency, properties: { order_id: id }, occurred_at: ago(1), deleted_at: null, ...extra });
  const events = [...rows.map((o) => event(o.id, o.total, o.currency)), event("deal", 500, "USD", { name: "deal_won", properties: {} })];
  const { db } = memoryDb({ orders: rows, tracked_events: events, deliveries: [] });

  const loaded = await loadCampaignRows(db, PROJECT, "c1");
  const { revenue, currency, otherRevenue, conversions } = rollupCampaignMetrics(loaded.deliveries, loaded.events);
  assert.deepEqual({ revenue, currency, otherRevenue, conversions }, { revenue: 660, currency: "USD", otherRevenue: [{ currency: "EUR", total: 60 }], conversions: 6 });

  const kept = rows.map((o) => netRevenue({ status: o.status, total: o.total, refundedAmount: o.refunded_amount }));
  assert.deepEqual(netOfRefunds(events, rows).slice(0, 5).map((e) => e.revenue), kept, "the same rule as the Orders screen");
});

test("exported coupon codes can't run as a spreadsheet formula", () => {
  assert.match(couponCodesToCsv([{ code: "=1+1", batch: "@x" }]), /^code,.*\r\n'=1\+1,available,'@x,/);
});
