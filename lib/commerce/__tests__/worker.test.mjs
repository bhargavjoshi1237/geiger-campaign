import assert from "node:assert/strict";
import { test } from "node:test";

import { DAY, PROJECT, STORE, ago, memoryDb, storeRow } from "./harness.mjs";

const { run } = await import("@/lib/commerce/worker");

// The in-memory client has no row cap, so this gives .limit() the 1,000 the real API answers with at most.
function withRowCap(db) {
  const proto = Object.getPrototypeOf(db.from("orders").select("id"));
  const limit = proto.limit;
  proto.limit = function capped(count, options) {
    return limit.call(this, Math.min(count, 1000), options);
  };
  return () => {
    proto.limit = limit;
  };
}

const cart = (id, contactId, extra = {}) => ({
  id, project_id: PROJECT, store_id: STORE, contact_id: contactId, status: "abandoned", abandoned_at: ago(3), last_activity_at: ago(3),
  items: [], value: 20, currency: "EUR", deleted_at: null, ...extra,
});
const order = (id, contactId, placedAt, extra = {}) => ({
  id, project_id: PROJECT, store_id: STORE, contact_id: contactId, cart_id: null, status: "paid", placed_at: placedAt, total: 20, currency: "EUR", metadata: {}, deleted_at: null, ...extra,
});

test("a cart is closed by its order even when more than 1,000 other orders came first", async () => {
  // The same shopper's orders at another store come first and don't count.
  const orders = Array.from({ length: 1200 }, (_, i) => order(`other${i}`, "c1", new Date(Date.now() - 2 * DAY + i * 1000).toISOString(), { store_id: "elsewhere" }));
  orders.push(order("match", "c1", ago(1)));
  const { db, table } = memoryDb({ carts: [cart("k1", "c1")], orders, tracked_events: [], contacts: [] });
  const undo = withRowCap(db);
  try {
    assert.equal((await run({ db })).recovered, 1);
  } finally {
    undo();
  }
  assert.equal(table("carts")[0].status, "recovered");
  assert.equal(table("carts")[0].order_id, "match");
});

test("every waiting cart is looked at, and one order closes only one cart", async () => {
  const carts = Array.from({ length: 650 }, (_, i) => cart(`k${String(i).padStart(3, "0")}`, `c${i}`));
  carts.push(cart("twin", "c0"));
  const orders = Array.from({ length: 650 }, (_, i) => order(`o${i}`, `c${i}`, ago(1)));
  const { db, table } = memoryDb({ carts, orders, tracked_events: [], contacts: [] });
  assert.equal((await run({ db })).recovered, 650);
  assert.equal(table("carts").filter((c) => c.status === "abandoned").length, 1);
  assert.equal(new Set(table("carts").map((c) => c.order_id).filter(Boolean)).size, 650);
  assert.equal(table("tracked_events").filter((e) => e.name === "cart_recovered").length, 650);
});

test("an imported order closes the cart without starting anything", async () => {
  const { db, table } = memoryDb({ carts: [cart("k1", "c1")], orders: [order("o1", "c1", ago(1), { metadata: { imported: true } })], tracked_events: [], contacts: [] });
  assert.equal((await run({ db })).recovered, 1);
  assert.equal(table("tracked_events").length, 0);
});

test("an idle cart is marked abandoned once", async () => {
  const { db, table } = memoryDb({
    stores: [storeRow({ abandon_after_minutes: 60, status: "connected" })],
    carts: [cart("k1", "c1", { status: "active", abandoned_at: null, last_activity_at: ago(0.5) }), cart("k2", "c2", { status: "active", abandoned_at: null, last_activity_at: ago(0) }), cart("k3", "c3", { status: "active", abandoned_at: null, value: 0 })],
    orders: [],
    tracked_events: [],
    contacts: [],
    webhook_endpoints: [],
  });
  assert.equal((await run({ db })).abandoned, 1);
  assert.equal((await run({ db })).abandoned, 0);
  assert.deepEqual(table("tracked_events").map((e) => [e.name, e.contact_id]), [["cart_abandoned", "c1"]]);
});
