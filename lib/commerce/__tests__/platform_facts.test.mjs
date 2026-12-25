// What Shopify's and WooCommerce's own documentation says about answers that are easy to get wrong. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/commerce/__tests__/platform_facts.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { PROJECT, memoryDb, storeRow } from "./harness.mjs";

const { shopifyClient } = await import("@/lib/commerce/shopify_api");
const { fromShopify, fromWooCommerce } = await import("@/lib/commerce/adapters");
const { processCommerceEvent } = await import("@/lib/commerce/ingest");

const answer = (status, data) => ({ status, ok: status < 300, headers: {}, text: JSON.stringify(data), json: () => data });
const store = storeRow({ platform: "shopify", currency: "EUR", domain: "demo.myshopify.com" });

// Answers each GraphQL call with the next reply; `calls` keeps the variables.
function shop(...replies) {
  const calls = [];
  const request = async (_url, { body }) => {
    calls.push(JSON.parse(body));
    return answer(200, replies[Math.min(calls.length, replies.length) - 1]);
  };
  return { calls, client: shopifyClient({ shop: "demo.myshopify.com", accessToken: "t" }, { request }) };
}
const customers = (ids, more) => ({ data: { customers: { nodes: ids.map((id) => ({ legacyResourceId: String(id), firstName: "A", defaultEmailAddress: { emailAddress: `c${id}@example.com`, marketingState: "SUBSCRIBED" } })), pageInfo: { hasNextPage: more, endCursor: "x" } } } });

test("pages continue after the last id, because Shopify stops a cursor at 25,000 records", async () => {
  const { client, calls } = shop(customers([5, 9], true), customers([12], false));
  const first = await client.fetchPage("customers", null, store);
  assert.deepEqual(JSON.parse(first.cursor), { since: "9", size: 80 });
  assert.equal(calls[0].variables.query, null);
  const second = await client.fetchPage("customers", first.cursor, store);
  assert.equal(calls[1].variables.query, "id:>9");
  assert.equal(calls[1].variables.after, null);
  assert.equal(second.cursor, null);
});

test("a page Shopify fails on is asked for again at half the size", async () => {
  const { client, calls } = shop({ errors: [{ message: "Internal error.", extensions: { code: "INTERNAL_SERVER_ERROR" } }] }, customers([1], true));
  const page = await client.fetchPage("customers", null, store);
  assert.deepEqual(calls.map((c) => c.variables.first), [80, 40]);
  assert.equal(JSON.parse(page.cursor).size, 40);
});

test("customer data the app isn't approved for: a hidden field lets the page through, a hidden list says what to do", async () => {
  const field = { message: "This app is not approved to use the phoneNumber field. See https://shopify.dev/docs/apps/launch/protected-customer-data for more details." };
  const partial = await shop({ ...customers([1], false), errors: [field] }).client.fetchPage("customers", null, store);
  assert.equal(partial.records.length, 1);
  assert.equal(partial.limited, true);

  const hidden = shop({ data: { customers: null }, errors: [{ message: "This app is not approved to access the Customer object." }] });
  await assert.rejects(hidden.client.fetchPage("customers", null, store), /Protected customer data access/);
});

test("an error that is an object keeps its text", async () => {
  await assert.rejects(shop({ errors: { query: "Required parameter missing or invalid" } }).client.graphql("query { shop { name } }"), /Required parameter missing/);
});

test("a count Shopify cut off isn't shown as the total", async () => {
  const { client } = shop({ data: { productsCount: { count: 40, precision: "EXACT" }, customersCount: { count: 10000, precision: "AT_LEAST" }, ordersCount: { count: 7, precision: "EXACT" } } });
  assert.deepEqual(await client.counts(), { products: 40, customers: null, orders: 7 });
});

test("a cart and its order meet on the checkout token", () => {
  const [cart] = fromShopify("checkouts/create", { token: "abc", id: 77, line_items: [], email: "a@example.com" }, store);
  const [order] = fromShopify("orders/create", { id: 1, checkout_token: "abc", checkout_id: 77, line_items: [] }, store);
  assert.equal(cart.data.externalId, "abc");
  assert.equal(order.data.cartExternalId, "abc");
});

test("unlisted products aren't promoted", () => {
  assert.equal(fromShopify("products/update", { id: 1, status: "unlisted", variants: [] }, store)[0].data.status, "draft");
});

test("a product webhook without the tracking field keeps what is known about stock", async () => {
  const { db, table } = memoryDb({ stores: [store], products: [] });
  const send = (payload) => processCommerceEvent({ db, store, projectId: PROJECT, settings: {} }, fromShopify("products/update", { title: "Cup", status: "active", ...payload }, store)[0]);
  const stock = (id) => table("products").find((p) => p.external_id === String(id)).inventory;

  await send({ id: 1, variants: [{ price: "5", inventory_management: "shopify", inventory_quantity: 4 }] });
  await send({ id: 2, variants: [{ price: "5", inventory_management: null, inventory_quantity: 0 }] });
  assert.deepEqual([stock(1), stock(2)], [4, null]);

  await send({ id: 1, variants: [{ price: "5", inventory_quantity: 0 }] });
  await send({ id: 2, variants: [{ price: "5", inventory_quantity: 0 }] });
  assert.deepEqual([stock(1), stock(2)], [0, null], "tracked stock is now zero; untracked stays untracked");
});

test("an unpaid WooCommerce order isn't a sale until it's paid", () => {
  const wooStore = storeRow();
  const order = { id: 5, total: "10.00", currency: "EUR", date_created_gmt: "2026-12-20T10:00:00", line_items: [] };
  assert.equal(fromWooCommerce("order.created", { ...order, status: "pending" }, wooStore)[0].type, "ignored");
  assert.equal(fromWooCommerce("order.updated", { ...order, status: "processing" }, wooStore)[0].type, "order_updated");
  assert.equal(fromWooCommerce("order.updated", { ...order, status: "on-hold" }, wooStore)[0].data.status, "pending");
});
