// Publishing: only approved versions go out, a run that stopped early is finished, and nothing goes out twice.
import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, test } from "node:test";

import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

// Plain Node can't find next/server without its extension; routes get the test database as their admin client.
const ADMIN = "data:text/javascript,export const adminClient = () => globalThis.testDb; export const adminPublicClient = () => null; export const isAdminConfigured = () => true;";
register(
  `data:text/javascript,${encodeURIComponent(
    `export const resolve = (s, c, next) => s === "@/lib/supabase/admin" ? { url: ${JSON.stringify(ADMIN)}, shortCircuit: true } : next(s === "next/server" ? "next/server.js" : s, c);`,
  )}`,
);
const { publishPostTargets, rollupStatus } = await import("@/lib/social/publishing");
const { requestPublish } = await import("@/lib/social/publish_request");
const { run } = await import("@/lib/social/worker");

const PROJECT = "11111111-1111-4111-8111-111111111111";
const POST = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2027-01-10T12:00:00Z");
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const post = (extra) => ({ id: POST, project_id: PROJECT, title: "", body: "Hello", media: [], first_comment: "", hashtag_set_id: null, status: "publishing", scheduled_at: null, published_at: null, approval: {}, metadata: {}, deleted_at: null, created_at: ago(60), updated_at: ago(5), ...extra });
const target = (id, extra) => ({ id, project_id: PROJECT, post_id: POST, connection_id: `c-${id}`, network: "telegram", format: "feed", variant_text: null, status: "pending", external_id: null, permalink: null, error: null, attempts: 0, published_at: null, metrics: {}, metadata: { chatId: `@${id}` }, deleted_at: null, created_at: ago(60), updated_at: ago(5), ...extra });

let sent;
beforeEach(() => {
  sent = [];
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /^https:\/\/api\.telegram\.org\//);
    sent.push(JSON.parse(init.body).chat_id);
    return Response.json({ ok: true, result: { message_id: sent.length, chat: { id: 1 } } });
  };
});

function setup(posts, targets, rpc = {}) {
  const tables = {
    social_posts: posts,
    social_post_targets: targets,
    channel_connections: targets.map((t) => ({ id: t.connection_id, project_id: PROJECT, channel: "telegram", status: "connected", config: {}, deleted_at: null, created_at: ago(90) })),
    channel_secrets: targets.map((t) => ({ connection_id: t.connection_id, secrets: { botToken: "t" } })),
  };
  const db = createMemoryClient({ getDb: createMemoryDb(() => tables), user: { id: "u1" }, rpc });
  globalThis.testDb = db;
  return { db, tables, byId: (id) => tables.social_post_targets.find((t) => t.id === id) };
}
// Enough time for publishing, too little for the insights step after it.
const tick = (db) => run({ db, now: NOW, deadline: Date.now() + 31_000 });

test("a due retry isn't sent once the post is back in draft", async () => {
  const { db, byId } = setup([post({ status: "draft" })], [target("a", { status: "failed", error: "Busy", metadata: { chatId: "@a", nextRetryAt: ago(1) } })]);
  await tick(db);
  assert.deepEqual(sent, []);
  assert.equal(byId("a").status, "failed");
  assert.equal(byId("a").metadata.nextRetryAt, null);
});

test("a due retry of a failed post is sent", async () => {
  const { db, tables } = setup([post({ status: "failed" })], [target("a", { status: "failed", metadata: { chatId: "@a", nextRetryAt: ago(1) } })]);
  await tick(db);
  assert.deepEqual(sent, ["@a"]);
  assert.equal(tables.social_posts[0].status, "published");
});

test("a due retry is found behind many final failures", async () => {
  const old = Array.from({ length: 120 }, (_, i) => target(`old${i}`, { post_id: "other", status: "failed", updated_at: ago(9000) }));
  const { db } = setup([post({ status: "failed" })], [...old, target("a", { status: "failed", metadata: { chatId: "@a", nextRetryAt: ago(1) } })]);
  await tick(db);
  assert.deepEqual(sent, ["@a"]);
});

test("publishing refuses a post that was edited meanwhile", async () => {
  const { db } = setup([post({ status: "draft" })], [target("a")]);
  const result = await publishPostTargets(db, { projectId: PROJECT, postId: POST });
  assert.equal(result.changed, true);
  assert.deepEqual(sent, []);
});

test("a run that stops early keeps the post publishing, and the worker finishes it once", async () => {
  const { db, tables, byId } = setup([post()], [target("a", { status: "published", published_at: ago(5) }), target("b"), target("c", { status: "failed", error: "Refused" })]);
  const stopped = await publishPostTargets(db, { projectId: PROJECT, postId: POST, deadline: Date.now() - 1 });
  assert.equal(stopped.status, "publishing");
  tables.social_posts[0].updated_at = ago(5);
  await tick(db);
  await tick(db);
  assert.deepEqual(sent, ["@b"]);
  assert.equal(byId("b").status, "published");
  assert.equal(tables.social_posts[0].status, "failed");
});

test("a post that only just started is left to the run that owns it", async () => {
  const { db } = setup([post({ updated_at: ago(1) })], [target("a")]);
  await tick(db);
  assert.deepEqual(sent, []);
});

test("an interrupted account is never repeated by itself", async () => {
  const { db, tables, byId } = setup([post({ updated_at: ago(30) })], [target("a", { status: "publishing", updated_at: ago(30), metadata: { chatId: "@a", claimedAt: ago(30) } })]);
  await tick(db);
  tables.social_posts[0].updated_at = ago(30);
  await tick(db);
  assert.deepEqual(sent, []);
  assert.match(byId("a").error, /interrupted/);
  assert.equal(tables.social_posts[0].status, "failed");
});

test("an account left over for more than a day waits for a person", async () => {
  const { db, tables, byId } = setup([post({ updated_at: ago(3000) })], [target("a")]);
  await tick(db);
  assert.deepEqual(sent, []);
  assert.equal(byId("a").status, "failed");
  assert.equal(tables.social_posts[0].status, "failed");
});

test("the post status follows its accounts", () => {
  const of = (...statuses) => statuses.map((status) => ({ status }));
  assert.equal(rollupStatus(of("published", "pending"), "publishing"), "publishing");
  assert.equal(rollupStatus(of("failed", "pending"), "publishing"), "publishing");
  assert.equal(rollupStatus(of("failed", "pending"), "failed"), "failed");
  assert.equal(rollupStatus(of("published", "cancelled"), "publishing"), "published");
});

test("a new account on a published post needs approval before it is published", async () => {
  const published = target("a", { status: "published", published_at: ago(50) });
  const ask = { user: { id: "u1" }, projectId: PROJECT, postId: POST, targetIds: ["b"] };
  const denied = setup([post({ status: "published" })], [published, target("b")], { rbac_allows: () => false });
  await assert.rejects(requestPublish({ db: denied.db, ...ask }), { code: "approval_required" });
  assert.deepEqual(sent, []);
  const allowed = setup([post({ status: "published" })], [published, target("b")], { rbac_allows: () => true });
  await requestPublish({ db: allowed.db, ...ask });
  assert.deepEqual(sent, ["@b"]);
});

test("a post edited between the check and the send isn't published", async () => {
  const { db, tables } = setup([post({ status: "approved" })], [target("a")]);
  const read = db.from.bind(db);
  db.from = (table) => {
    if (table === "social_post_targets") Object.assign(tables.social_posts[0], { status: "draft", updated_at: ago(0) });
    return read(table);
  };
  await assert.rejects(requestPublish({ db, user: { id: "u1" }, projectId: PROJECT, postId: POST }), { code: "post_changed" });
  assert.deepEqual(sent, []);
  assert.equal(tables.social_posts[0].status, "draft");
});
