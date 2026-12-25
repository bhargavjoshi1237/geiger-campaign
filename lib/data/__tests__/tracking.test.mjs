// Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/data/__tests__/tracking.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

import { PROJECT, ago, memoryDb } from "../../commerce/__tests__/harness.mjs";

const { ingestBatch } = await import("../tracking.js");

const CLICK = "77777777-7777-4777-8777-777777777777";
const person = (email, status) => ({ id: `id-${email}`, project_id: PROJECT, email, phone: null, first_name: "", last_name: "", status, tags: [], attributes: {}, created_at: ago(9), updated_at: ago(9), deleted_at: null });
const tables = (extra = {}) => ({ contacts: [], tracked_events: [], tracking_identities: [], event_definitions: [], contact_consents: [], webhook_endpoints: [], ...extra });

test("the public key can't subscribe or unsubscribe anyone; a server's secret key can", async () => {
  for (const [source, joined, left] of [["web", "pending", "subscribed"], ["api", "subscribed", "unsubscribed"]]) {
    const { db, table } = memoryDb(tables({ contacts: [person("new@x.com", "pending"), person("victim@x.com", "subscribed")] }));
    const events = [["new@x.com", true], ["victim@x.com", false], ["first@x.com", true]].map(([email, subscribed]) => ({ type: "identify", traits: { email, subscribed } }));
    await ingestBatch(db, { projectId: PROJECT, source, events, newContactStatus: "pending" });
    const status = (email) => table("contacts").find((c) => c.email === email).status;
    assert.deepEqual([status("new@x.com"), status("victim@x.com"), status("first@x.com")], [joined, left, joined], source);
  }
});

test("the creator link the script kept is put on the order and ties the click to the contact", async () => {
  const click = { id: "click", project_id: PROJECT, name: "affiliate_click", source: "web", contact_id: null, anonymous_id: CLICK, properties: {}, occurred_at: ago(1), created_at: ago(1), deleted_at: null };
  const { db, table } = memoryDb(tables({ contacts: [person("a@b.co", "subscribed")], tracked_events: [click] }));
  const affiliate = { ref: "LENA", click: CLICK };
  await ingestBatch(db, {
    projectId: PROJECT,
    events: [
      { type: "page", anonymousId: "v", affiliate },
      { type: "identify", anonymousId: "v", traits: { email: "a@b.co" }, affiliate },
      { type: "track", event: "order_completed", anonymousId: "v", properties: { order_id: "1" }, affiliate },
      { type: "track", event: "order_completed", anonymousId: "v", properties: { order_id: "2" }, affiliate: { ref: "x'; drop", click: "no" } },
    ],
  });
  const order = (id) => table("tracked_events").find((e) => e.properties?.order_id === id).properties;
  assert.deepEqual(order("1"), { gc_ref: "LENA", gc_click: CLICK, order_id: "1" });
  assert.deepEqual(order("2"), { order_id: "2" });
  assert.ok(!("gc_ref" in table("tracked_events").find((e) => e.name === "page_viewed").properties));
  assert.equal(table("tracked_events").find((e) => e.id === "click").contact_id, "id-a@b.co");
});

// --- public/sdk/v1.js ------------------------------------------------------------------------------

const SDK = readFileSync(new URL("../../../public/sdk/v1.js", import.meta.url), "utf8");

// One page load of a customer's site with the script on it; `storage` is what the browser keeps between loads.
function visit(url, storage, { now = Date.now() } = {}) {
  const sent = [];
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }
  const document = { cookie: "", referrer: "", title: "Shop", visibilityState: "visible", currentScript: { src: "https://app.test/campaign/sdk/v1.js" }, addEventListener() {} };
  const window = {
    document, location: new URL(url), addEventListener() {}, navigator: {}, crypto: globalThis.crypto,
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) },
    fetch: async (_url, { body }) => sent.push(...JSON.parse(body).batch),
  };
  window.window = window;
  vm.runInNewContext(SDK, { window, document, URLSearchParams, Date: Clock, setTimeout: () => 1, clearTimeout() {}, Uint8Array });
  return { geiger: window.geiger, sent: () => (window.geiger.flush(), sent) };
}

test("the site script keeps the creator link for its window, and nothing before init", () => {
  const DAY = 86_400_000;
  const storage = new Map();
  const landing = `https://shop.example/p?gc_ref=LENA&gc_click=${CLICK}&gc_days=10`;
  const now = Date.now();

  visit(landing, storage, { now });
  assert.equal(storage.size, 0, "a site that waits for consent before init keeps nothing");

  visit(landing, storage, { now }).geiger.init("gcp_key", { autoPage: false });
  assert.ok(storage.has("geiger_ref"), "kept even when the first page isn't tracked");

  const later = visit("https://shop.example/thanks", storage, { now: now + 9 * DAY });
  later.geiger.init("gcp_key");
  later.geiger.track("order_completed", { order_id: "1" });
  assert.deepEqual(later.sent().map((e) => ({ ...e.affiliate })), [{ ref: "LENA", click: CLICK }, { ref: "LENA", click: CLICK }]);

  // Opening the same address again isn't a new click.
  visit(landing, storage, { now: now + 9 * DAY }).geiger.init("gcp_key");
  const tooLate = visit("https://shop.example/thanks", storage, { now: now + 11 * DAY });
  tooLate.geiger.init("gcp_key");
  assert.deepEqual(tooLate.sent().map((e) => e.affiliate), [undefined]);
  assert.ok(!storage.has("geiger_ref"));

  const again = visit(landing.replace("LENA", "SAM"), storage, { now });
  again.geiger.init("gcp_key");
  again.geiger.reset();
  assert.ok(!storage.has("geiger_ref"), "logging out forgets it");
});
