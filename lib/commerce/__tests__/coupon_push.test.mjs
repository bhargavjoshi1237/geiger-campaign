// Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/commerce/__tests__/coupon_push.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { PROJECT, ago, memoryDb, storeRow } from "./harness.mjs";

process.env.CAMPAIGN_SIGNING_SECRET ||= "test-secret-that-is-long-enough-for-hkdf";

const { pushCoupon, unpushCoupon } = await import("@/lib/commerce/coupon_push");
const { shopifyDiscount, wooCoupon } = await import("@/lib/commerce/coupon_terms");
const { seal } = await import("@/lib/data/vault");

const coupon = (extra = {}) => ({
  id: "c0ffee00-0000-4000-8000-000000000001", project_id: PROJECT, code: "SUMMER20", kind: "percent", value: 20, status: "active", unique_codes: false, min_subtotal: 50,
  usage_limit: 100, per_customer_limit: 1, starts_at: null, expires_at: "2027-01-31T22:59:59.000Z", store_id: null, metadata: {}, deleted_at: null, created_at: ago(3), ...extra,
});
const codes = (n) => Array.from({ length: n }, (_, i) => ({ id: `code-${String(i).padStart(4, "0")}`, project_id: PROJECT, coupon_id: coupon().id, code: `VIP-${i}`, contact_id: null, claimed_at: null, redeemed_at: null, pushed_at: null, deleted_at: null, created_at: ago(1) }));

function setup(platform, { coupons = [coupon()], coupon_codes = [] } = {}) {
  const credentials = platform === "shopify" ? { shop: "demo.myshopify.com", accessToken: "t" } : { base: "https://shop.example.com", consumerKey: "ck_1", consumerSecret: "cs_1" };
  const store = storeRow({ platform, currency: "EUR", metadata: { connection: { connectedAt: ago(1), canCreateCoupons: true } } });
  const memory = memoryDb({ stores: [store], coupons, coupon_codes, store_secrets: [{ store_id: store.id, project_id: PROJECT, credentials: seal(credentials, `store:${store.id}`) }] });
  return { ...memory, store };
}

// A WooCommerce coupon API in memory.
function wooShop(existing = []) {
  const list = [...existing];
  const calls = [];
  const answer = (status, data) => ({ status, ok: status < 300, headers: {}, text: JSON.stringify(data), json: () => data });
  const add = (body) => {
    if (list.some((c) => c.code.toLowerCase() === body.code.toLowerCase())) return { id: 0, error: { code: "woocommerce_rest_coupon_code_already_exists", message: "exists" } };
    list.push({ id: list.length + 1, ...body });
    return list.at(-1);
  };
  const request = async (url, { method = "GET", body = null } = {}) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace(/^.*\/wp-json\/wc\/v3\//, "");
    const data = body ? JSON.parse(body) : null;
    calls.push({ method, path, data });
    if (path === "coupons/batch") return answer(200, { create: data.create.map(add) });
    if (path === "coupons" && method === "POST") return answer(201, add(data));
    if (path === "coupons") return answer(200, list.filter((c) => c.code.toLowerCase() === searchParams.get("code")?.toLowerCase()));
    const row = list.find((c) => String(c.id) === path.split("/")[1]);
    if (!row) return answer(404, { code: "woocommerce_rest_shop_coupon_invalid_id", message: "Invalid ID." });
    if (method === "DELETE") list.splice(list.indexOf(row), 1);
    else Object.assign(row, data);
    return answer(200, row);
  };
  return { request, calls, list };
}

test("Shopify terms: percentage as a fraction, money in the store's decimals, one use per single code", () => {
  const percent = shopifyDiscount(coupon(), { currency: "EUR" });
  assert.equal(percent.group, "basic");
  assert.equal(percent.input.customerGets.value.percentage, 0.2);
  assert.equal(percent.input.minimumRequirement.subtotal.greaterThanOrEqualToSubtotal, "50.00");
  assert.equal(percent.input.usageLimit, 100);
  assert.equal(percent.input.appliesOncePerCustomer, true);
  const yen = shopifyDiscount(coupon({ kind: "fixed", value: 500, min_subtotal: null, unique_codes: true }), { currency: "JPY" });
  assert.equal(yen.input.customerGets.value.discountAmount.amount, "500");
  assert.equal(yen.input.usageLimit, 1);
  assert.equal(yen.input.minimumRequirement, null);
  assert.equal(shopifyDiscount(coupon({ kind: "free_shipping" })).group, "shipping");
  assert.match(shopifyDiscount(coupon({ per_customer_limit: 3 })).notes[0], /limit of 3 isn't enforced/);
});

test("WooCommerce terms say what it can't do", () => {
  const { body, notes } = wooCoupon(coupon({ kind: "fixed", value: 5.5, starts_at: new Date(Date.now() + 86_400_000).toISOString() }));
  assert.equal(body.discount_type, "fixed_cart");
  assert.equal(body.amount, "5.5");
  assert.equal(body.minimum_amount, "50");
  assert.match(notes[0], /no start date/);
});

test("a shared code is created once, then updated, paused and removed", async () => {
  const { db, table, store } = setup("woocommerce");
  const shop = wooShop();
  const options = { admin: db, storeId: store.id, clientOptions: { request: shop.request } };
  const first = await pushCoupon(db, PROJECT, coupon().id, options);
  assert.equal(first.storeSync.status, "live");
  assert.equal(first.more, false);
  assert.equal(shop.list.length, 1);
  assert.equal(shop.list[0].date_expires, "2027-01-31T22:59:59Z", "date_expires_gmt can't be written, and null doesn't clear a date");
  assert.equal(shop.list[0].date_expires_gmt, undefined);
  assert.equal(table("coupons")[0].store_id, store.id);

  const writes = () => shop.calls.filter((c) => c.method !== "GET").length;
  const before = writes();
  await pushCoupon(db, PROJECT, coupon().id, options);
  assert.equal(writes(), before, "nothing changed, so nothing is sent");

  Object.assign(table("coupons")[0], { status: "paused", value: 25 });
  await pushCoupon(db, PROJECT, coupon().id, options);
  assert.equal(shop.list.length, 1);
  assert.equal(shop.list[0].amount, "25");
  assert.equal(shop.list[0].date_expires, "2000-01-01T00:00:00Z");

  Object.assign(table("coupons")[0], { status: "active", expires_at: null, usage_limit: null });
  await pushCoupon(db, PROJECT, coupon().id, options);
  assert.equal(shop.list[0].date_expires, "");
  assert.equal(shop.list[0].usage_limit, 0);

  assert.deepEqual(await unpushCoupon(db, PROJECT, coupon().id, options), { removed: true, stays: 0 });
  assert.equal(shop.list.length, 0);
  assert.equal(table("coupons")[0].metadata.storeSync, undefined);
});

test("a code the merchant made themselves is left alone", async () => {
  const { db, table, store } = setup("woocommerce");
  const shop = wooShop([{ id: 9, code: "summer20", description: "Mine", amount: "5" }]);
  await assert.rejects(pushCoupon(db, PROJECT, coupon().id, { admin: db, storeId: store.id, clientOptions: { request: shop.request } }), /already has a coupon with the code SUMMER20/);
  assert.equal(shop.list[0].amount, "5");
  assert.equal(table("coupons")[0].metadata.storeSync.status, "error");
});

test("single-use codes go over in batches, and a repeat sends only the new ones", async () => {
  const { db, table, store } = setup("woocommerce", { coupons: [coupon({ unique_codes: true })], coupon_codes: codes(120) });
  const shop = wooShop();
  const options = { admin: db, storeId: store.id, clientOptions: { request: shop.request } };
  const result = await pushCoupon(db, PROJECT, coupon().id, options);
  assert.deepEqual([result.total, result.pushed, result.more], [120, 120, false]);
  assert.equal(shop.list.length, 120);
  assert.equal(shop.list[0].usage_limit, 1);
  assert.equal(shop.calls.filter((c) => c.path === "coupons/batch").length, 3);
  table("coupon_codes")[0].pushed_at = null;
  assert.equal((await pushCoupon(db, PROJECT, coupon().id, options)).pushed, 120, "a code that is already there counts as sent");
  assert.equal(shop.list.length, 120);
});

test("Shopify: the discount starts with the first code and the rest are added in the background", async () => {
  const { db, table, store } = setup("shopify", { coupons: [coupon({ unique_codes: true })], coupon_codes: codes(4) });
  const seen = [];
  let polls = 0;
  const request = async (_url, { body }) => {
    const { query, variables } = JSON.parse(body);
    seen.push({ query, variables });
    const reply = (data) => ({ status: 200, ok: true, headers: {}, text: JSON.stringify({ data }), json: () => ({ data }) });
    if (query.includes("discountCodeBasicCreate")) return reply({ result: { codeDiscountNode: { id: "gid://shopify/DiscountCodeNode/1" }, userErrors: [] } });
    if (query.includes("discountRedeemCodeBulkAdd")) return reply({ result: { bulkCreation: { id: "gid://shopify/DiscountRedeemCodeBulkCreation/1" }, userErrors: [] } });
    polls += 1;
    const nodes = ["VIP-1", "VIP-2", "VIP-3"].map((code) => ({ code, errors: code === "VIP-2" ? [{ code: "TAKEN", message: "taken" }] : [] }));
    return reply({ discountRedeemCodeBulkCreation: { done: polls > 1, codes: { nodes } } });
  };
  const result = await pushCoupon(db, PROJECT, coupon().id, { admin: db, storeId: store.id, clientOptions: { request }, pollMs: 1 });
  assert.deepEqual([result.total, result.pushed, result.more], [4, 4, false]);
  assert.equal(seen[0].variables.input.code, "VIP-0");
  assert.deepEqual(seen[1].variables.codes.map((c) => c.code), ["VIP-1", "VIP-2", "VIP-3"]);
  assert.equal(table("coupons")[0].metadata.storeSync.externalId, "gid://shopify/DiscountCodeNode/1");
});

test("a busy store is worth another try and leaves the coupon as it was", async () => {
  const { db, table, store } = setup("woocommerce");
  const request = async () => ({ status: 503, ok: false, headers: {}, text: "busy", json: () => null });
  await assert.rejects(pushCoupon(db, PROJECT, coupon().id, { admin: db, storeId: store.id, clientOptions: { request } }), (e) => e.status === 503);
  assert.equal(table("coupons")[0].metadata.storeSync, undefined);
});
