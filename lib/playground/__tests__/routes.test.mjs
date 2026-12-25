// The demo's stand-ins for the app's own API: nothing reaches a server, nothing is sent, and what is refused says why.
//   node --import ./lib/playground/__tests__/register.mjs --test lib/playground/__tests__/routes.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { laterNav } from "../../../components/internal/sidebar/projects/sidebar_data.js";
import { AREA_TABLES, getPlaygroundDb } from "../db.js";
import { playgroundHandlers, playgroundRoutes } from "../handlers.js";
import { interceptFetch } from "../intercept_fetch.js";
import { NOT_PUBLISHED, SAMPLE_LINK, STAY_IN_DEMO, blockedLink } from "../links.js";
import { enterPlayground, PLAYGROUND_PROJECT } from "../mode.js";
import { NOT_IN_DEMO } from "../routes/index.js";
import { readSchema, rowProblems } from "./schema.mjs";

const PAGE = "https://campaign.example.com/campaign/playground";

// A stand-in for the browser: any call that gets past the demo's routes lands here.
const escaped = [];
globalThis.window = globalThis;
globalThis.location = new URL(PAGE);
globalThis.fetch = async (input) => {
  escaped.push(String(input?.url || input));
  return new Response("{}");
};

enterPlayground(playgroundHandlers);
interceptFetch(playgroundRoutes, { basePath: "/campaign", latency: 0 });

const db = getPlaygroundDb();
const rows = (name) => db.table(name).filter((r) => r.deleted_at == null);
const first = (name, test = () => true) => rows(name).find(test);

async function call(method, route, body) {
  const url = new URL(`/campaign/api/projects/${PLAYGROUND_PROJECT.id}${route}`, PAGE);
  const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, data: text && res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
}

async function refused(method, route, body, pattern) {
  const { status, data } = await call(method, route, body);
  assert.ok(status >= 400 && status < 500, `${method} ${route} answered ${status}`);
  assert.match(data.error, pattern, route);
}

test("everything that would send says it's switched off", async () => {
  const OFF = /switched off in the demo/;
  const campaign = first("campaigns", (c) => c.status === "draft" && c.channel === "sms");
  await refused("POST", `/campaigns/${campaign.id}/send`, { mode: "now" }, OFF);
  await refused("POST", `/campaigns/${campaign.id}/test`, { to: ["someone@example.com"] }, OFF);
  await refused("POST", `/campaigns/${first("campaigns", (c) => c.status === "paused").id}/resume`, {}, OFF);
  const sent = first("campaigns", (c) => c.status === "sent");
  for (const action of ["continue", "retry"]) await refused("POST", `/campaigns/${sent.id}/${action}`, {}, OFF);
  await refused("POST", `/channels/${first("channel_connections", (c) => c.channel === "sms").id}/test`, { to: "+351900000000" }, OFF);
  await refused("POST", "/channels/in-app/messages", { title: "Hi" }, OFF);
  await refused("POST", `/creators/outreach/${first("creator_outreach").id}/start`, {}, OFF);
  await refused("POST", `/creators/ugc/${first("ugc_items").id}/request-rights`, {}, OFF);
  await refused("POST", `/deliverability/placement/${first("placement_tests").id}/send`, {}, OFF);
  await refused("POST", `/transactional/templates/${first("transactional_templates").id}/test`, {}, OFF);
  await refused("POST", `/commerce/carts/${first("carts", (c) => c.status === "abandoned").id}/remind`, {}, OFF);
  await refused("POST", `/inbox/conversations/${first("conversations").id}/reply`, { body: "Hello" }, OFF);
  assert.deepEqual(escaped, []);
});

test("nothing is delivered by those attempts", () => {
  const before = Date.now() - 60_000;
  assert.deepEqual(rows("deliveries").filter((d) => Date.parse(d.created_at) > before).map((d) => d.id), []);
});

test("calls to outside services say why they do nothing", async () => {
  const store = first("stores", (s) => s.platform === "shopify");
  await refused("POST", "/channels/connect", { channel: "sms" }, /demo/);
  await refused("PUT", `/commerce/stores/${store.id}/connection`, { action: "connect" }, /demo/);
  await refused("POST", `/commerce/stores/${store.id}/import`, {}, /demo/);
  await refused("POST", "/creators/lookup", { handle: "someone" }, /demo/);
  await refused("POST", "/deliverability/blocklists/check", { target: "unknown.example.com" }, /demo/);
  await refused("POST", `/data/syncs/${first("warehouse_syncs").id}/run`, {}, /demo/);
  await refused("PUT", `/data/syncs/${first("warehouse_syncs").id}/connection`, { config: {} }, /demo/);
  await refused("POST", "/data/syncs", { name: "To BigQuery", source: "contacts", destination: "bigquery", config: {} }, /demo/);
  await refused("POST", `/integrations/webhooks/${first("webhook_endpoints").id}/test`, {}, /demo/);
  await refused("POST", "/integrations/apps/slack/connect", {}, /demo/);
  assert.deepEqual(escaped, []);
});

test("an estimate counts the seeded contacts and shows the sender and address", async () => {
  const campaign = first("campaigns", (c) => c.status === "draft" && c.channel === "email");
  const { status, data } = await call("GET", `/campaigns/${campaign.id}/estimate`);
  assert.equal(status, 200);
  assert.ok(data.recipients > 0 && data.recipients <= rows("contacts").length);
  assert.equal(data.missingAddress, false);
  assert.ok(data.sender.name && data.sender.replyTo);
});

test("scheduling, cancelling and automations work in memory", async () => {
  const text = first("campaigns", (c) => c.status === "draft" && c.channel === "sms");
  const scheduled = await call("POST", `/campaigns/${text.id}/send`, { mode: "schedule", scheduledAt: new Date(Date.now() + 86_400_000).toISOString() });
  assert.equal(scheduled.status, 200, JSON.stringify(scheduled.data));
  assert.equal(text.status, "scheduled");
  assert.equal((await call("POST", `/campaigns/${text.id}/cancel`, {})).status, 200);
  assert.equal(text.status, "draft");

  const automation = first("automations", (a) => a.status === "active");
  assert.equal((await call("POST", `/automations/${automation.id}/pause`, {})).data.status, "paused");
  assert.equal((await call("POST", `/automations/${automation.id}/publish`, {})).data.status, "active");
  const people = rows("contacts").slice(0, 6).map((c) => c.id);
  const { data } = await call("POST", `/automations/${automation.id}/enroll`, { contactIds: people });
  assert.equal(data.added + data.skipped.length, people.length);
  const tried = await call("POST", `/automations/${automation.id}/test-enroll`, { contactId: rows("contacts")[9].id, skipWaits: true });
  assert.ok(tried.data.steps.length > 0);
  assert.deepEqual(tried.data.steps.filter((s) => /\.(sent|queued)$/.test(s.action)), []);
});

test("keys, codes, payouts and checks work in memory", async () => {
  const month = rows("payouts")[0].period;
  const answers = [
    await call("POST", "/integrations/api-keys", { name: "Test key", scopes: ["events:write"] }),
    await call("POST", "/integrations/webhooks", { url: "https://hooks.example.com/in", events: ["contact.created"] }),
    await call("POST", "/data/syncs", { name: "People", source: "contacts", destination: "webhook", config: { url: "https://hooks.example.com/people" }, schedule: "daily" }),
    await call("POST", `/commerce/coupons/${first("coupons", (c) => c.unique_codes).id}/codes`, { count: 3 }),
    await call("POST", "/creators/payouts/generate", { period: month }),
    await call("GET", `/creators/payouts/export?period=${month}`),
    await call("POST", "/deliverability/validations", { emails: ["new.person@example.com", "not an address"] }),
    await call("POST", "/deliverability/blocklists/check", { target: rows("blocklist_checks")[0].target }),
    await call("POST", "/audience/import", { rows: [{ email: "imported@example.com", firstName: "Ima" }], options: {} }),
    await call("POST", "/ai/brief", { goal: "Fill the workshops", audience: { kind: "all" }, channel: "email" }),
    await call("GET", "/settings/export"),
  ];
  for (const { status, data } of answers) assert.ok(status === 200 || status === 201, JSON.stringify(data));
  assert.match(answers[0].data.key, /demo/);
  assert.deepEqual(escaped, []);
});

test("marking an order refunded takes it off its campaign's revenue", async () => {
  const order = first("orders", (o) => o.status === "paid" && o.attributed_campaign_id && rows("tracked_events").some((e) => e.name === "order_completed" && e.properties.order_id === o.id));
  const revenue = async () => (await call("GET", `/campaigns/${order.attributed_campaign_id}/report`)).data.metrics.revenue;
  const before = await revenue();
  const { status, data } = await call("POST", `/commerce/orders/${order.id}/status`, { status: "refunded" });
  assert.equal(status, 200, JSON.stringify(data));
  assert.deepEqual([data.order.status, data.order.refunded_amount], ["refunded", order.total]);
  assert.equal(rows("tracked_events").filter((e) => e.name === "order_refunded" && e.properties.order_id === order.id).length, 1);
  assert.equal(Math.round((before - (await revenue())) * 100), Math.round(order.total * 100));
});

test("rows added through the demo's routes still match the tables", () => {
  const schema = readSchema();
  const problems = Object.values(AREA_TABLES).flat().flatMap((name) => {
    const table = schema[`campaign.${name}`];
    // A column nobody set reads as empty either way.
    return table ? rowProblems(name, db.table(name), table).filter((p) => !p.endsWith("left out")) : [];
  });
  assert.deepEqual([...new Set(problems)], []);
});

test("a route without a stand-in fails gently", async () => {
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
    const { status, data } = await call(method, "/not/a/route", method === "GET" || method === "DELETE" ? undefined : {});
    assert.equal(status, 409);
    assert.equal(data.error, NOT_IN_DEMO);
  }
  assert.deepEqual(escaped, []);
});

// Folders behind Later tabs, whose screens the demo never opens.
const LATER_ONLY = /[\\/](ads|social|chat|chat_automation|communities)[\\/]|(sending_domains|dedicated_ips|deliverability_kit|authentication|assignments|smtp_relay)\w*\.jsx?$/;

test("every API path a visible screen calls has a stand-in", () => {
  assert.ok(laterNav.length > 0);
  const root = process.cwd();
  const files = ["components/internal", "lib/automations", "lib/campaigns", "lib/crm", "lib/supabase", "lib/creators"].flatMap((dir) =>
    readdirSync(path.join(root, dir), { recursive: true })
      .filter((f) => /\.jsx?$/.test(f) && !/__tests__|[\\/]server[\\/]/.test(f))
      .map((f) => path.join(root, dir, f)),
  );
  const known = playgroundRoutes.map(([, pattern]) => pattern).filter((p) => p !== "/api/*").map((p) => p.split("/"));
  // Links in emails to creators, and private inbox files, of which the demo has none (seed.test.mjs).
  const notCalled = /opt-out|\/rights$|\/attachments\//;
  const missing = [];
  for (const file of files) {
    if (LATER_ONLY.test(file)) continue;
    for (const [, raw] of readFileSync(file, "utf8").matchAll(/(\/api\/projects\/\$\{[^`"'\n]*)[`"']/g)) {
      const parts = raw.replace(/\$\{[^}]*\}/g, ":x").split("?")[0].replace(/([^/]):x$/, "$1").split("/");
      const fits = known.some((k) => k.length === parts.length && k.every((part, i) => part.startsWith(":") || parts[i].startsWith(":") || part === parts[i]));
      // A path that is only the start of others ("/automations/:id") is built up elsewhere in the same file.
      const starts = known.some((k) => k.length > parts.length && parts.every((part, i) => k[i].startsWith(":") || part.startsWith(":") || part === k[i]));
      if (!fits && !starts && !notCalled.test(raw)) missing.push(`${path.relative(root, file)}: ${raw}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("links to samples, unpublished pages and away from the demo stay put", () => {
  const open = (href, extra = {}) => blockedLink({ href, location: PAGE, basePath: "/campaign", target: "_blank", ...extra });
  assert.equal(open("https://shop.atlascoffee.example.com/products/x"), SAMPLE_LINK);
  const here = { location: "https://geiger.studio/campaign/playground" };
  assert.equal(open("/campaign/p/creative-summit", here), NOT_PUBLISHED);
  assert.equal(open("https://geiger.studio/campaign/bio/halcyon", here), NOT_PUBLISHED);
  assert.equal(open("https://geiger.studio/pricing", here), null);
  assert.equal(open("/campaign", { ...here, target: "", embedded: true }), STAY_IN_DEMO);
  assert.equal(open("/campaign", { ...here, target: "" }), null);
  for (const href of ["#top", "mailto:help@geiger.studio", "blob:https://geiger.studio/1", "data:image/png;base64,AA", "https://www.spamhaus.org/lookup/"]) assert.equal(open(href, here), null, href);
});
