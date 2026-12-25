import assert from "node:assert/strict";
import { test } from "node:test";

import { checkSubject } from "@/lib/ai/checks";
import { addUpOthers, attributeSources, linkPerformance, orderCurrency } from "@/lib/acquisition/attribution";
import { catalogTag, couponTag, featureTagGroups, isFeatureKey, objectTag, productsTag } from "@/lib/data/merge_fields";

const RULE = { id: "1a2b3c4d-0000-4000-8000-000000000000", name: "Best sellers" };

test("every tag the picker offers is recognised as filled in at send", () => {
  const keys = [couponTag({ code: "spring/20-a" }), productsTag(RULE), objectTag({ key: "booking", relationship: "many" }, "seat"), objectTag({ key: "plan", relationship: "one" }, "name"), catalogTag({ key: "menu" }, "SKU 12.b", "price")];
  assert.deepEqual(keys.filter((k) => !isFeatureKey(k)), []);
});

test("values a developer sends along under the same names are not", () => {
  for (const key of ["coupon", "coupon.code", "products.0.name", "objects.total", "catalogs.menu.price", "first_name"]) assert.equal(isFeatureKey(key), false, key);
});

test("codes and product lists can't be picked for a display rule", () => {
  const groups = featureTagGroups({ coupons: [{ code: "A" }], rules: [RULE], objectTypes: [{ key: "plan", name: "Plan", relationship: "one", fields: [{ key: "name" }] }] });
  assert.deepEqual(groups.map((g) => [g.group, Boolean(g.noRule)]), [["Coupons", true], ["Product blocks", true], ["Custom objects", false]]);
});

test("the copy checks accept a coupon tag with a dash and still flag unknown ones", () => {
  const status = (subject) => checkSubject(subject).checks.find((c) => c.key === "tokens")?.status;
  assert.equal(status("Your code: {{coupon.SPRING-20}}"), "pass");
  assert.equal(status("Hello {{ first_name | there }}, welcome"), "pass");
  assert.equal(status("Hello {{shoe-size}}, welcome back"), "fail");
});

const at = (day) => `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`;
const click = { id: "c", name: "link_clicked", contactId: "p", occurredAt: at(1), utm: { source: "news" }, properties: { linkId: "l" } };
const order = (id, revenue, currency) => ({ id, name: "order_completed", contactId: "p", occurredAt: at(2), revenue, currency, properties: { orderId: id }, utm: {} });
const EVENTS = [click, order("1", 10, "EUR"), order("2", 20.5, null), order("3", 99, "USD"), order("4", 1, "USD")];

test("source tracking keeps each currency apart", () => {
  assert.equal(orderCurrency(EVENTS, "EUR"), "EUR");
  const [row] = attributeSources(EVENTS, { home: "EUR", groupBy: "source" });
  assert.deepEqual([row.source, row.orders, row.revenue, row.others], ["news", 4, 30.5, [{ currency: "USD", total: 100 }]]);
  const perf = linkPerformance({ id: "l", slug: "x" }, EVENTS, { home: "EUR" });
  assert.deepEqual([perf.orders, perf.revenue, perf.others], [4, 30.5, [{ currency: "USD", total: 100 }]]);
  assert.deepEqual(addUpOthers([row, row]), [{ currency: "USD", total: 200 }]);
});

test("without a sale in the workspace's own currency, the most used one leads", () => {
  assert.equal(orderCurrency([order("1", 5, "SEK"), order("2", 5, "SEK"), order("3", 5, "USD")], "EUR"), "SEK");
});
