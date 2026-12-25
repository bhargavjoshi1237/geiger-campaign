// Replies: an email answer goes to the person it is meant for, comments stay inside their thread, lost files show.
import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, test } from "node:test";

import { otherAuthor, replyRecipients } from "@/lib/inbox/senders";
import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

// Plain Node can't find next/server without its extension; the route gets the test database as its admin client.
const ADMIN = "data:text/javascript,export const adminClient = () => globalThis.testDb; export const adminPublicClient = () => null; export const isAdminConfigured = () => true;";
register(
  `data:text/javascript,${encodeURIComponent(
    `export const resolve = (s, c, next) => s === "@/lib/supabase/admin" ? { url: ${JSON.stringify(ADMIN)}, shortCircuit: true } : next(s === "next/server" ? "next/server.js" : s, c);`,
  )}`,
);
process.env.GEIGER_EMAIL_API_KEY = "test";
const { commentAction, routeConversations, sendReply } = await import("@/lib/inbox/server");

const PROJECT = "11111111-1111-4111-8111-111111111111";
const THREAD = "22222222-2222-4222-8222-222222222222";
const AVA = { id: "ava", project_id: PROJECT, email: "Ava@customer.test", first_name: "Ava", last_name: "Lin", metadata: {}, deleted_at: null };
const BEN = { id: "ben", project_id: PROJECT, email: "ben@partner.test", first_name: "Ben", last_name: "", metadata: {}, deleted_at: null };
const user = { id: "u1", email: "agent@halcyon.test" };

const minute = (n) => new Date(Date.now() - (60 - n) * 60_000).toISOString();
const inbound = (n, metadata, extra = {}) => ({ id: `m${n}`, project_id: PROJECT, conversation_id: THREAD, direction: "inbound", sender_type: "contact", body: "Hi", attachments: [], external_id: null, status: "received", sent_at: minute(n), created_at: minute(n), metadata, deleted_at: null, ...extra });
const thread = (extra = {}) => ({ id: THREAD, project_id: PROJECT, channel: "email", kind: "email", status: "open", contact_id: "ava", connection_id: null, external_thread_id: "t", title: "Late order", last_inbound_at: minute(50), created_at: minute(0), metadata: { sender: { externalId: "ava@customer.test", name: "Ava Lin" } }, deleted_at: null, ...extra });
const EMAILS = [inbound(1, { senderExternalId: "ava@customer.test", senderName: "Ava Lin" }), inbound(2, { senderExternalId: "ben@partner.test", senderName: "Ben Ode" })];

let requests;
let respond;
beforeEach(() => {
  requests = [];
  respond = () => Response.json({ id: "ok", message_id: "mid" });
  globalThis.fetch = async (url, init = {}) => {
    const request = { url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null };
    requests.push(request);
    return respond(request);
  };
});

function setup({ conversation = thread(), messages = EMAILS, ...rest } = {}) {
  const tables = { conversations: [conversation], conversation_messages: structuredClone(messages), contacts: [AVA, BEN], channel_connections: [], channel_secrets: [], suppressions: [], deliveries: [], ...rest };
  const defaults = { conversation_messages: { metadata: {}, attachments: [], deleted_at: null }, deliveries: { metadata: {} } };
  const db = createMemoryClient({ getDb: createMemoryDb(() => tables), user, defaults: (table, row) => ({ ...defaults[table], ...row }) });
  globalThis.testDb = db;
  const reply = (input) => sendReply({ db, projectId: PROJECT, conversationId: THREAD, user, input: { body: "On its way", ...input } });
  return { db, tables, reply };
}

test("an answer goes to the person who wrote last", async () => {
  const { tables, reply } = setup();
  const { message } = await reply({});
  assert.equal(requests[0].body.to, "ben@partner.test");
  assert.equal(message.metadata.sentTo, "ben@partner.test");
  assert.equal(tables.deliveries[0].contact_id, "ben");
});

test("the agent can pick an earlier sender, but no address from outside the thread", async () => {
  const { reply } = setup();
  await reply({ to: "Ava@customer.test" });
  assert.equal(requests[0].body.to, "ava@customer.test");
  await assert.rejects(reply({ to: "stranger@else.test" }), { status: 400 });
  assert.equal(requests.length, 1);
});

test("the address in use is checked against the suppression list", async () => {
  const listed = (value, extra) => ({ id: value, project_id: PROJECT, kind: "email", value, reason: "hard_bounce", expires_at: null, deleted_at: null, ...extra });
  const { reply } = setup({ suppressions: [listed("ben@partner.test"), listed("ava@customer.test", { reason: "unsubscribed" })] });
  await assert.rejects(reply({}), { code: "suppressed" });
  assert.equal(requests.length, 0);
  // Unsubscribing stops marketing, not the answer to a question.
  await reply({ to: "ava@customer.test" });
  assert.equal(requests.length, 1);
  const domain = setup({ suppressions: [listed("partner.test", { kind: "domain", reason: "manual" })] });
  await assert.rejects(domain.reply({}), { code: "suppressed" });
});

test("recipients are the same for database rows and for the reply box", () => {
  const contact = { email: "ava@customer.test" };
  const wanted = ["ben@partner.test", "ava@customer.test"];
  const rows = replyRecipients({ messages: EMAILS, conversation: thread(), contact });
  assert.deepEqual(rows.map((r) => r.address), wanted);
  assert.deepEqual(rows.map((r) => r.main), [false, true]);
  const screen = EMAILS.map((m) => ({ ...m.metadata, direction: m.direction, sentAt: m.sent_at }));
  assert.deepEqual(replyRecipients({ messages: screen, conversation: { channel: "email", sender: { externalId: "ava@customer.test" } }, contact }).map((r) => r.address), wanted);
  // Messages without a sender came from the contact.
  assert.deepEqual(replyRecipients({ messages: [inbound(3, {})], conversation: {}, contact }).map((r) => r.address), ["ava@customer.test"]);
});

test("only messages from someone else name their author", () => {
  const about = { conversation: thread(), contact: { email: "ava@customer.test" } };
  assert.equal(otherAuthor(EMAILS[0], about), null);
  assert.deepEqual(otherAuthor(EMAILS[1], about), { name: "Ben Ode", address: "ben@partner.test" });
  assert.equal(otherAuthor(inbound(3, {}), about), null);
  const comments = { conversation: { channel: "instagram", kind: "comment", sender: { externalId: "1" } }, contact: null };
  assert.deepEqual(otherAuthor({ direction: "inbound", senderExternalId: "2", senderHandle: "@ben" }, comments), { name: "@ben", address: "" });
});

const PAGE = { id: "page", project_id: PROJECT, channel: "messenger", status: "connected", external_id: "900", config: { pageId: "900" }, metadata: {}, deleted_at: null, created_at: minute(0) };
const PAGE_SECRET = { connection_id: "page", secrets: { pageAccessToken: "t" } };

test("a file Meta refuses is shown on the message, and the text stays sent", async () => {
  const { reply } = setup({ conversation: thread({ channel: "messenger", kind: "dm", connection_id: "page", external_thread_id: "psid" }), messages: [], channel_connections: [PAGE], channel_secrets: [PAGE_SECRET] });
  respond = ({ body }) => (body.message.attachment ? Response.json({ error: { message: "File type not supported" } }, { status: 400 }) : Response.json({ message_id: "mid" }));
  const { message } = await reply({ attachments: [{ url: "https://files.test/a.zip", name: "a.zip", type: "application/zip" }] });
  assert.equal(message.status, "sent");
  assert.equal(message.metadata.fileError, "The file didn't arrive. File type not supported");
});

test("comment actions reach only comments of their own thread", async () => {
  const conversation = thread({ channel: "messenger", kind: "comment", connection_id: "page", external_thread_id: "c_555_1", metadata: { rootCommentId: "555_1" } });
  const messages = [inbound(1, {}, { external_id: "555_1" }), inbound(2, {}, { external_id: "555_2" }), inbound(3, {}, { external_id: "900_555" })];
  const { db } = setup({ conversation, messages, channel_connections: [PAGE], channel_secrets: [PAGE_SECRET] });
  const act = (commentId, action = "delete") => commentAction({ db, projectId: PROJECT, conversationId: THREAD, user, input: { action, commentId } });
  // Another thread's comment, one of the Page's posts, and a path.
  for (const id of ["555_9", "900_555", "555_1/likes"]) await assert.rejects(act(id), { status: 400 }, id);
  assert.equal(requests.length, 0);
  await act("555_2");
  await act(undefined, "hide");
  assert.deepEqual(requests.map((r) => new URL(r.url).pathname.split("/").pop()), ["555_2", "555_1"]);
});

// Cuts every select at 1,000 rows, as the real API does.
function capped(db) {
  return {
    ...db,
    from: (table) => {
      const query = db.from(table);
      const then = query.then.bind(query);
      query.then = (resolve, reject) => then((result) => resolve(Array.isArray(result?.data) ? { ...result, data: result.data.slice(0, 1000) } : result), reject);
      return query;
    },
  };
}

test("open threads past the first thousand count for least-busy routing", async () => {
  const members = ["busy", "free"];
  const open = (assignee, count) => Array.from({ length: count }, (_, i) => thread({ id: `${assignee}-${String(i).padStart(4, "0")}`, assignee_id: assignee, sla_policy_id: "x" }));
  const conversations = [...open("free", 1100), ...open("busy", 1200), thread({ id: "zz-new", assignee_id: null, status: "open", first_response_at: null })];
  const { db } = setup({
    conversation: conversations[0],
    messages: [],
    role_grants: members.map((id) => ({ user_id: id, project_id: PROJECT, status: "active", deleted_at: null })),
    assignment_rules: [{ id: "rule", project_id: PROJECT, name: "Rule", active: true, strategy: "least_busy", members, conditions: {}, channels: [], priority: 1, deleted_at: null }],
    sla_policies: [],
    conversations,
  });
  const { assigned } = await routeConversations(capped(db), PROJECT, ["zz-new"]);
  assert.equal(assigned[0].assigneeId, "free");
});
