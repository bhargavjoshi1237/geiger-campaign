import assert from "node:assert/strict";
import { test } from "node:test";

import { DAY, PROJECT, STORE, ago, fakeWoo, memoryDb, storeRow, wooOrder } from "./harness.mjs";

const { connectStore, readCredentials } = await import("@/lib/commerce/connection");
const { runImportSlice, startImport, continueImports } = await import("@/lib/commerce/import_server");
const { nextStage, importProgress, isHistory, uniqueBy } = await import("@/lib/commerce/import_plan");
const { processCommerceEvent } = await import("@/lib/commerce/ingest");
const { fromWooCommerce } = await import("@/lib/commerce/adapters");
const { unseal } = await import("@/lib/data/vault");
const { run: runWorker } = await import("@/lib/commerce/worker");

const KEYS = { address: "shop.example.com", consumerKey: "ck_abc123", consumerSecret: "cs_def456" };
const product = (id) => ({ id, name: `Product ${id}`, slug: `p-${id}`, sku: `s${id}`, price: "50", regular_price: "60", status: "publish", images: [], categories: [], stock_status: "instock" });
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));

async function connected(shop, tables) {
  const memory = memoryDb(tables);
  await connectStore(memory.db, PROJECT, STORE, KEYS, { admin: memory.db, clientOptions: { request: shop.request } });
  return memory;
}

async function runToEnd(db, shop, importId, options = {}) {
  let slice;
  for (let i = 0; i < 50; i += 1) {
    slice = await runImportSlice(db, importId, { clientOptions: { request: shop.request }, pause: async () => {}, ...options });
    if (slice.record.status !== "running") break;
  }
  return slice.record;
}

test("connecting checks the keys, seals them and creates the webhooks once", async () => {
  const shop = fakeWoo();
  const { db, table } = await connected(shop);
  const [secret] = table("store_secrets");
  assert.ok(!JSON.stringify(secret).includes("cs_def456"));
  assert.equal(unseal(secret.credentials, `store:${STORE}`).consumerSecret, "cs_def456");
  assert.equal(unseal(secret.credentials, "store:other"), null);
  assert.equal(shop.hooks.length, 5);
  assert.ok(shop.hooks.every((h) => h.delivery_url === `https://campaign.example.com/campaign/api/public/commerce/${STORE}/events` && h.secret === secret.secret));

  const again = await connectStore(db, PROJECT, STORE, KEYS, { admin: db, clientOptions: { request: shop.request } });
  assert.equal(shop.hooks.length, 5);
  assert.equal(again.api.webhooks.topics.length, 5);
  assert.ok(!JSON.stringify(again).includes("cs_"));
  assert.equal(table("stores")[0].status, "connected");
});

test("wrong keys save nothing", async () => {
  const shop = fakeWoo({ fail: () => ({ status: 401, data: { code: "woocommerce_rest_cannot_view" } }) });
  const { db, table } = memoryDb();
  await assert.rejects(connectStore(db, PROJECT, STORE, KEYS, { admin: db, clientOptions: { request: shop.request } }), /didn't accept the keys/);
  assert.equal(table("store_secrets").length, 0);
  assert.throws(() => readCredentials("woocommerce", { ...KEYS, address: "http://shop.example.com" }), /https/);
  assert.throws(() => readCredentials("woocommerce", { ...KEYS, address: "https://192.168.1.5" }), /Private/);
});

test("an import walks every page, and importing again adds nothing", async () => {
  const shop = fakeWoo({ products: many(120, product), customers: many(130, (id) => ({ id, email: `buyer${id}@example.com`, first_name: "B" })), orders: many(110, (id) => wooOrder(id)) });
  const { db, table } = await connected(shop);
  const first = await runToEnd(db, shop, (await startImport(db, table("stores")[0])).id);
  assert.equal(first.status, "completed");
  assert.deepEqual(first.totals, { products: 120, customers: 130, orders: 110 });
  assert.equal(first.counts.products.added, 120);
  assert.equal(first.counts.orders.added, 110);
  const contacts = table("contacts").length;

  const again = await startImport(db, table("stores")[0]);
  assert.notEqual(again.id, first.id);
  const second = await runToEnd(db, shop, again.id);
  assert.equal(second.counts.products.added, 0);
  assert.equal(second.counts.products.updated, 120);
  assert.equal(second.counts.orders.added, 0);
  assert.equal(table("products").length, 120);
  assert.equal(table("orders").length, 110);
  assert.equal(table("contacts").length, contacts);
  assert.equal(table("tracked_events").length, 110);
});

test("imported orders look a week old to automations and call no webhook", async () => {
  const shop = fakeWoo({ orders: [wooOrder(1), wooOrder(2, { date_created_gmt: ago(0).slice(0, 19) }), wooOrder(3, { status: "cancelled" }), wooOrder(4, { status: "checkout-draft" })] });
  const { db, table } = await connected(shop, { webhook_endpoints: [{ id: "w", project_id: PROJECT, status: "active", events: ["*"], deleted_at: null }] });
  await runToEnd(db, shop, (await startImport(db, table("stores")[0])).id);
  assert.equal(table("orders").length, 3);
  const events = table("tracked_events");
  assert.equal(events.length, 2);
  for (const event of events) {
    assert.ok(Date.now() - Date.parse(event.created_at) >= 7 * DAY - 1000);
    assert.equal(event.properties.imported, true);
  }
  assert.equal(table("webhook_deliveries").length, 0);
});

test("a page applied twice after a crash adds no second order or event", async () => {
  const shop = fakeWoo({ orders: many(60, (id) => wooOrder(id)) });
  const { db, table } = await connected(shop);
  const started = await startImport(db, table("stores")[0]);
  await runToEnd(db, shop, started.id);
  // The orders landed but the cursor and the events of the last page were lost.
  table("tracked_events").splice(0, 10);
  Object.assign(table("store_imports").find((r) => r.id === started.id), { status: "running", stage: "orders", cursor: null, lease_until: null });
  await runToEnd(db, shop, started.id);
  assert.equal(table("orders").length, 60);
  assert.equal(table("tracked_events").length, 60);
});

test("a slice stops at its deadline and the next one carries on", async () => {
  const shop = fakeWoo({ products: many(120, product) });
  const { db, table } = await connected(shop);
  const { id } = await startImport(db, table("stores")[0]);
  const idle = await runImportSlice(db, id, { deadline: Date.now() + 100, clientOptions: { request: shop.request } });
  assert.equal(idle.record.status, "running");
  assert.equal(idle.record.lease_until, null);
  const busy = table("store_imports")[0];
  busy.lease_until = new Date(Date.now() + 60_000).toISOString();
  assert.equal((await runImportSlice(db, id, { clientOptions: { request: shop.request } })).busy, true);
  busy.lease_until = null;
  assert.equal((await runToEnd(db, shop, id)).status, "completed");
});

test("a busy store is tried again, a refused key fails with the reason, and starting again resumes", async () => {
  let broken = { status: 503 };
  const shop = fakeWoo({ products: many(120, product), fail: (call) => (call.path === "products" && call.query.page === "2" ? broken : null) });
  const { db, table } = await connected(shop);
  const { id } = await startImport(db, table("stores")[0]);
  const waiting = await runImportSlice(db, id, { clientOptions: { request: shop.request } });
  assert.equal(waiting.record.status, "running");
  assert.equal(waiting.record.attempts, 1);
  assert.ok(waiting.waitMs > 0);
  broken = { status: 401 };
  const failed = await runToEnd(db, shop, id);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /didn't accept the keys/);
  broken = null;
  const resumed = await startImport(db, table("stores")[0]);
  assert.equal(resumed.id, id);
  assert.equal(resumed.cursor, "2");
  assert.equal((await runToEnd(db, shop, id)).counts.products.added, 120);
});

test("an import turned off mid-way stops, and off stages are skipped", async () => {
  assert.equal(nextStage(null, { syncProducts: false }), "customers");
  assert.equal(nextStage("customers", { syncOrders: false }), "finish");
  const shop = fakeWoo({ products: many(10, product), orders: [wooOrder(1)] });
  const { db, table } = await connected(shop, { stores: [storeRow({ settings: { syncProducts: false, syncCustomers: false } })] });
  const record = await runToEnd(db, shop, (await startImport(db, table("stores")[0])).id);
  assert.equal(table("products").length, 0);
  assert.equal(table("contacts").length, 0);
  assert.equal(record.counts.orders.added, 1);
});

test("the worker carries on an open import and says when pages are left", async () => {
  const { db, table } = memoryDb({ store_imports: [{ id: "i1", store_id: STORE, project_id: PROJECT, status: "running", stage: "products", lease_until: null, lease_token: null, deleted_at: null, metadata: {}, updated_at: ago(1) }] });
  assert.deepEqual(await continueImports(db, { deadline: Date.now() + 1000 }), { imports: 0, completed: 0, more: true });
  // Not connected any more: the import fails with the reason instead of running forever.
  const summary = await runWorker({ db, deadline: Date.now() + 20_000 });
  assert.equal(summary.imports, 1);
  assert.match(table("store_imports")[0].error, /Connect this store/);
});

test("an old order arriving by webhook is stored quietly; a new one is a sale", async () => {
  const { db, table } = memoryDb();
  const store = table("stores")[0];
  const ctx = { db, store, projectId: PROJECT, settings: {} };
  const [old] = fromWooCommerce("order.updated", wooOrder(7), store);
  assert.equal((await processCommerceEvent(ctx, old)).historic, true);
  assert.ok(Date.now() - Date.parse(table("tracked_events")[0].created_at) > DAY);
  const [fresh] = fromWooCommerce("order.created", wooOrder(8, { date_created_gmt: ago(0).slice(0, 19) }), store);
  assert.equal((await processCommerceEvent(ctx, fresh)).historic, undefined);
  assert.ok(Date.now() - Date.parse(table("tracked_events")[0].created_at) < DAY);
  assert.equal(isHistory(ago(4)), true);
  assert.equal(isHistory(ago(2)), false);
});

test("an imported order closes the cart left open before it", async () => {
  const cart = (id, days) => ({ id, project_id: PROJECT, store_id: STORE, contact_id: "c1", status: "active", value: 10, last_activity_at: ago(days), abandoned_at: null, deleted_at: null });
  const shop = fakeWoo({ orders: [wooOrder(5, { date_created_gmt: ago(2).slice(0, 19), billing: { email: "buyer5@example.com" } })] });
  const { db, table } = await connected(shop, { contacts: [{ id: "c1", project_id: PROJECT, email: "buyer5@example.com", status: "subscribed", deleted_at: null }], carts: [cart("before", 2.5), cart("after", 0.5)] });
  await runToEnd(db, shop, (await startImport(db, table("stores")[0])).id);
  const status = Object.fromEntries(table("carts").map((c) => [c.id, c.status]));
  assert.deepEqual(status, { before: "converted", after: "active" });
});

test("progress adds up and never shows 100% early", () => {
  const record = { status: "running", stage: "orders", totals: { products: 100, customers: null, orders: 100 }, counts: { products: { seen: 100 }, orders: { seen: 100 } } };
  assert.equal(importProgress(record).percent, 99);
  assert.equal(importProgress({ ...record, status: "completed" }).percent, 100);
  assert.deepEqual(uniqueBy([{ id: 1, v: 1 }, { id: 1, v: 2 }, { id: null }], (r) => r.id), [{ id: 1, v: 2 }]);
});
