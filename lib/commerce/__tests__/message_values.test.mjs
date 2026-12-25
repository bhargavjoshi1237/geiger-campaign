// Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/commerce/__tests__/message_values.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { PROJECT, ago, memoryDb, storeRow } from "./harness.mjs";

const { catalogTag, couponTag, featureTags, fromTagId, objectTag, parseCatalogKey, productsTag, tagId } = await import("@/lib/data/merge_fields");
const { featureMergeData } = await import("@/lib/data/message_values");
const { couponWarnings } = await import("@/lib/commerce/message_values");
const { applyMergeTags } = await import("@/lib/email/merge_tags");
const { renderEmailDocument } = await import("@/lib/email/blocks");
const { messageContext, recipientMessage, testMessage } = await import("@/lib/campaigns/messages");

const RULE = "1a2b3c4d-0000-4000-8000-000000000001";
const row = (extra) => ({ project_id: PROJECT, metadata: {}, deleted_at: null, created_at: ago(5), updated_at: ago(5), ...extra });
const ana = { id: "ana", email: "ana@example.com", first_name: "Ana", status: "subscribed", attributes: {}, tags: [] };
const ben = { id: "ben", email: "ben@example.com", first_name: "Ben", status: "subscribed", attributes: {}, tags: [] };

const coupon = (code, extra = {}) => row({ id: `cp-${code}`, code, kind: "percent", value: 10, status: "active", unique_codes: false, used_count: 0, usage_limit: null, starts_at: null, expires_at: null, store_id: null, ...extra });
const code = (couponCode, n, extra = {}) => row({ id: `${couponCode}-${n}`, coupon_id: `cp-${couponCode}`, code: `${couponCode}-${n}`, contact_id: null, claimed_at: null, redeemed_at: null, pushed_at: null, ...extra });
const product = (id, extra = {}) => row({ id, store_id: "s1", external_id: id, title: `Product ${id}`, price: 10, compare_at_price: null, currency: "EUR", image_url: `https://img.example.com/${id}.jpg`, url: `https://shop.example.com/${id}`, inventory: 5, categories: [], status: "active", published_at: ago(100), ...extra });
const order = (id, contactId, items, days = 2) => row({ id, store_id: "s1", contact_id: contactId, status: "paid", placed_at: ago(days), items: items.map((p) => ({ product_id: p, quantity: 1, price: 10 })) });

const tables = (extra = {}) => ({
  stores: [storeRow()], contacts: [ana, ben].map((c) => row(c)), coupons: [], coupon_codes: [], recommendation_rules: [], products: [], orders: [], tracked_events: [],
  custom_object_types: [], custom_object_records: [], catalogs: [], catalog_items: [], ...extra,
});
const values = (db, contact, sources, extra = {}) => featureMergeData({ db, projectId: PROJECT, contact, sources: [].concat(sources), cache: new Map(), ...extra });

test("a message without these tags reads nothing", async () => {
  assert.deepEqual(await values(null, ana, "Hi {{first_name|there}}"), {});
});

test("tags are found in documents, with whether they have something to fall back on", () => {
  const doc = { blocks: [{ props: { text: "Use {{coupon.VIP-20}} or {{ coupon.LATE | none }}" }, visibleIf: { field: "objects.plan.tier", operator: "is_set" } }] };
  assert.deepEqual(featureTags(doc, "{{coupon.LATE}}"), [
    { key: "coupon.VIP-20", fallback: false },
    { key: "coupon.LATE", fallback: false },
    { key: "objects.plan.tier", fallback: true },
  ]);
});

test("ids with characters a tag can't hold survive the round trip", () => {
  for (const id of ["SKU-1", "a/b c", "v1.2", "_x20_", "Ünï 9", "a__b"]) assert.equal(fromTagId(tagId(id)), id);
  assert.deepEqual(parseCatalogKey(catalogTag({ key: "menu" }, "A 1.2", "price")), { catalogKey: "menu", itemId: "A 1.2", field: "price" });
});

test("a shared code goes out as it is; a paused one stops the message unless there is a fallback", async () => {
  const { db } = memoryDb(tables({ coupons: [coupon("SUMMER"), coupon("OLD", { status: "paused" }), coupon("GONE", { expires_at: ago(1) })] }));
  assert.equal(applyMergeTags("{{coupon.SUMMER}}", await values(db, ana, "{{coupon.SUMMER}}")), "SUMMER");
  await assert.rejects(values(db, ana, "{{coupon.OLD}}"), /OLD is paused/);
  await assert.rejects(values(db, ana, "{{coupon.GONE}}"), /GONE has expired/);
  await assert.rejects(values(db, ana, "{{coupon.NOPE}}"), /NOPE no longer exists/);
  assert.equal(applyMergeTags("{{coupon.OLD|no code}}", await values(db, ana, "{{coupon.OLD|no code}}")), "no code");
});

test("each contact gets one code of their own, the same one every time, until they run out", async () => {
  const { db, table } = memoryDb(tables({ coupons: [coupon("VIP", { unique_codes: true })], coupon_codes: [code("VIP", 1), code("VIP", 2)] }));
  const claim = async (contact) => (await values(db, contact, "{{coupon.VIP}}")).coupon.VIP;
  const [a, b] = await Promise.all([claim(ana), claim(ben)]);
  assert.notEqual(a, b);
  assert.equal(await claim(ana), a);
  await assert.rejects(claim({ ...ana, id: "cara" }), /VIP has no unused codes left/);
  assert.equal(table("coupon_codes").filter((c) => c.contact_id).length, 2);
});

test("a test send shows a sample and uses no code; the web page shows the code already given", async () => {
  const { db, table } = memoryDb(tables({ coupons: [coupon("VIP", { unique_codes: true })], coupon_codes: [code("VIP", 1)] }));
  assert.equal((await values(db, ana, "{{coupon.VIP}}", { mode: "test" })).coupon.VIP, "VIP-EXAMPLE");
  assert.equal((await values(db, ana, "{{coupon.VIP}}", { mode: "view" })).coupon.VIP, "");
  assert.equal(table("coupon_codes")[0].contact_id, null);
  await values(db, ana, "{{coupon.VIP}}");
  assert.equal((await values(db, ana, "{{coupon.VIP}}", { mode: "view" })).coupon.VIP, "VIP-1");
});

test("a code that was used isn't offered again", async () => {
  const used = code("ONE", 1, { contact_id: "ana", claimed_at: ago(9), redeemed_at: ago(8) });
  const { db } = memoryDb(tables({ coupons: [coupon("ONE", { unique_codes: true })], coupon_codes: [used, code("ONE", 2)] }));
  const shown = async (extra) => (await values(db, ana, "{{coupon.ONE}}", extra)).coupon.ONE;
  assert.equal(await shown({ mode: "view" }), "ONE-1", "the web page of an old message still shows what it said");
  assert.equal(await shown(), "ONE-2");
  assert.equal(await shown({ mode: "view" }), "ONE-2");
});

test("the review says when codes run short or a coupon can't be used", async () => {
  const { db } = memoryDb(tables({ coupons: [coupon("VIP", { unique_codes: true }), coupon("OLD", { status: "paused" })], coupon_codes: [code("VIP", 1)] }));
  const warnings = await couponWarnings({ db, projectId: PROJECT, tags: featureTags("{{coupon.VIP}} {{coupon.OLD}}"), recipients: 3 });
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /VIP has 1 unused codes for 3 people/);
  assert.match(warnings[1], /OLD is paused/);
});

const rule = (extra = {}) => row({ id: RULE, name: "You may like", strategy: "also_bought", filters: { days: 30, inStockOnly: true, excludePurchased: true }, item_limit: 2, store_id: null, status: "active", ...extra });

test("a product block shows image, title, price and link, and is safe HTML in a text block", async () => {
  const { db } = memoryDb(
    tables({ recommendation_rules: [rule({ strategy: "bestsellers" })], products: [product("cup", { title: `Cup <script>"x"</script>` }), product("pot")], orders: [order("o1", "x", ["cup"]), order("o2", "y", ["cup", "pot"])] }),
  );
  const text = `{{${productsTag(rule())}}}`;
  const mergeData = await values(db, ana, text, { general: { locale: "de-DE", currency: "EUR" } });
  const { html, text: plain } = renderEmailDocument({ blocks: [{ id: "b", type: "text", props: { text: `Hello\n\n${text}` } }] }, { mergeData });
  assert.match(html, /src="https:\/\/img\.example\.com\/cup\.jpg"/);
  assert.match(html, /href="https:\/\/shop\.example\.com\/cup"/);
  assert.match(html, /10,00\s€/);
  assert.match(html, /Cup &lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<div style="margin:0 0 0px 0;"><table/);
  assert.match(plain, /Product pot - 10,00\s€ - https:\/\/shop\.example\.com\/pot/);
});

test("stored data that looks like markup is still escaped", async () => {
  const html = applyMergeTags("{{objects.note.body}}", { objects: { note: { body: { html: "<b>x</b>", text: "<b>x</b>" } } } }, { escape: (s) => s.replace(/</g, "&lt;") });
  assert.equal(html, "");
});

test("a contact without history gets best sellers, and a store without sales its newest products", async () => {
  const base = { recommendation_rules: [rule()], products: [product("cup"), product("pot"), product("new", { published_at: ago(1) })] };
  const key = productsTag(rule());
  const pick = async (db, contact) => (await values(db, contact, `{{${key}}}`)).products?.[key.split(".")[1]]?.text || "";
  const sold = memoryDb(tables({ ...base, orders: [order("o1", "x", ["cup", "pot"]), order("o2", "y", ["cup"]), order("o3", "ben", ["cup"])] }));
  assert.match(await pick(sold.db, ana), /^Product cup.*\nProduct pot/);
  // Ben bought the cup, so they see what goes with it and never the cup itself.
  assert.match(await pick(sold.db, ben), /^Product pot.*\nProduct new/);
  assert.match(await pick(memoryDb(tables(base)).db, ana), /^Product new/);
});

test("a paused or deleted rule leaves the fallback text", async () => {
  const key = productsTag(rule());
  const { db } = memoryDb(tables({ recommendation_rules: [rule({ status: "paused" })], products: [product("cup")] }));
  assert.equal(applyMergeTags(`{{${key}|See the shop}}`, await values(db, ana, `{{${key}|See the shop}}`)), "See the shop");
});

test("custom objects and catalog items come from the right contact and item", async () => {
  const one = { key: "plan", name: "Plan", relationship: "one" };
  const many = { key: "booking", name: "Booking", relationship: "many" };
  const { db } = memoryDb(
    tables({
      custom_object_types: [row({ id: "t1", ...one }), row({ id: "t2", ...many })],
      custom_object_records: [
        row({ id: "r1", type_id: "t1", contact_id: "ana", data: { tier: "Gold" } }),
        row({ id: "r2", type_id: "t1", contact_id: "ben", data: { tier: "Basic" } }),
        row({ id: "r3", type_id: "t2", contact_id: "ana", data: { seat: "4A" }, created_at: ago(9) }),
        row({ id: "r4", type_id: "t2", contact_id: "ana", data: { seat: "7C" }, created_at: ago(1) }),
      ],
      catalogs: [row({ id: "c1", key: "menu" })],
      catalog_items: [row({ id: "i1", catalog_id: "c1", external_id: "SKU 1/2", data: { price: 12 } })],
    }),
  );
  const text = `{{${objectTag(one, "tier")}}} {{${objectTag(many, "seat")}}} {{${catalogTag({ key: "menu" }, "SKU 1/2", "price")}}} {{objects.plan.nope|-}}`;
  assert.equal(applyMergeTags(text, await values(db, ana, text)), "Gold 7C 12 -");
  assert.equal(applyMergeTags(text, await values(db, ben, text)), "Basic  12 -");
});

const campaign = (text) => ({ id: "camp", project_id: PROJECT, name: "Launch", channel: "email", subject: "Your code {{coupon.VIP}}", preheader: "", ab: {}, metadata: {}, content: { blocks: [{ id: "b", type: "text", props: { text } }] } });

test("a campaign puts each person's own code in the subject and body; a test uses none", async () => {
  const { db, table } = memoryDb(tables({ coupons: [coupon("VIP", { unique_codes: true })], coupon_codes: [code("VIP", 1), code("VIP", 2)] }));
  const ctx = messageContext(campaign(`Use ${"{{"}${couponTag({ code: "vip" })}}}`), {}, { db });
  const first = await recipientMessage(ctx, ana)({ deliveryId: "d1" });
  const second = await recipientMessage(ctx, ben)({ deliveryId: "d2" });
  assert.equal(first.subject, "Your code VIP-1");
  assert.match(first.html, /Use VIP-1/);
  assert.equal(second.subject, "Your code VIP-2");
  assert.equal((await testMessage(ctx, ana)()).subject, "[Test] Your code VIP-EXAMPLE");
  assert.equal(table("coupon_codes").filter((c) => c.contact_id).length, 2);
});
