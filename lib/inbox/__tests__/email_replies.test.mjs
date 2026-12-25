// A customer's email answer finds its conversation: ids, provider formats, and the inbound route end to end.
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";

import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";
import { conversationIdsIn, parseMessageIds, replyHeaders, threadMarker } from "@/lib/inbox/email_thread";

// Plain Node can't find next/server without its extension.
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, next) => next(s === "next/server" ? "next/server.js" : s, c);')}`);
const { parseHeaders, readInboundEmail, runInboundRoute } = await import("@/lib/channels/inbound_email");

const HOST = "mail.test";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const THREAD = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const MESSAGE = "44444444-4444-4444-8444-444444444444";

test("a reply names its conversation even when the mail service replaces our Message-ID", () => {
  const headers = replyHeaders({ messageId: MESSAGE, conversationId: THREAD, parents: ["<first@customer.test>"], host: HOST });
  assert.equal(headers["In-Reply-To"], "<first@customer.test>");
  assert.deepEqual(conversationIdsIn(parseMessageIds("<replaced@provider.test>", headers.References)), [THREAD]);
  assert.deepEqual(conversationIdsIn([headers["Message-ID"]]), [THREAD]);
});

test("a long thread keeps the marker and the newest ids within the header limit", () => {
  const parents = Array.from({ length: 200 }, (_, i) => `<message-${i}@customer.test>`);
  const { References } = replyHeaders({ messageId: MESSAGE, conversationId: THREAD, parents, host: HOST });
  assert.ok(References.length < 2000);
  assert.ok(References.startsWith(threadMarker(THREAD, HOST)));
  assert.ok(References.endsWith("<message-199@customer.test>"));
});

test("ids that only look like ours are ignored", () => {
  assert.deepEqual(conversationIdsIn(["<thread.nope@mail.test>", `<x.${THREAD}@mail.test>`]), []);
});

test("headers are read from Postmark, Mailgun and SendGrid", () => {
  const wanted = "<a@customer.test>";
  assert.equal(parseHeaders({ Headers: [{ Name: "Message-ID", Value: wanted }] })["message-id"], wanted);
  assert.equal(parseHeaders({ "message-headers": JSON.stringify([["Message-Id", wanted]]) })["message-id"], wanted);
  const folded = parseHeaders({ headers: `Message-ID: ${wanted}\r\nReferences: <b@x.test>\r\n <c@x.test>\r\n` });
  assert.equal(folded["message-id"], wanted);
  assert.equal(folded.references, "<b@x.test> <c@x.test>");
});

test("Postmark's own MessageID isn't mistaken for the email's", async () => {
  const body = { From: "Ava <ava@customer.test>", To: "help@halcyon.test", MessageID: "postmark-internal", Headers: [{ Name: "Message-ID", Value: "<real@customer.test>" }], Attachments: [{ Name: "a.txt", ContentType: "text/plain", ContentLength: 2, Content: "aGk=" }] };
  const email = await readInboundEmail(new Request("http://campaign.test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  assert.equal(email.messageId, "<real@customer.test>");
  assert.deepEqual(email.attachments, [{ filename: "a.txt", contentType: "text/plain", size: 2, content: "aGk=" }]);
});

const row = (extra) => ({ project_id: PROJECT, metadata: {}, deleted_at: null, created_at: "2027-01-01T00:00:00Z", ...extra });
const thread = (id, extra = {}) => row({ id, channel: "email", kind: "email", status: "resolved", external_thread_id: `t-${id}`, title: "Late order", contact_id: null, connection_id: null, unread_count: 0, ...extra });

function inbox(conversations) {
  const tables = { conversations, conversation_messages: [], contacts: [], channel_connections: [], channel_secrets: [], inbound_routes: [], assignment_rules: [], sla_policies: [], webhook_endpoints: [], tracked_events: [], event_definitions: [], suppressions: [], consents: [], workspace_settings: [] };
  const getDb = createMemoryDb(() => tables);
  const defaults = { conversations: { unread_count: 0, metadata: {}, deleted_at: null }, contacts: { metadata: {}, tags: [], deleted_at: null }, conversation_messages: { metadata: {}, attachments: [], deleted_at: null } };
  return { tables, db: createMemoryClient({ getDb, user: { id: "u1" }, defaults: (table, r) => ({ ...defaults[table], ...r }) }) };
}

const ROUTE = row({ id: "route", action: "create_conversation", status: "active", match_recipient: "help@halcyon.test", match_subject: "", config: {}, secret_key: "secret" });
const answer = (extra = {}) => ({
  from: { email: "ava@customer.test", name: "Ava Lin" },
  to: [{ email: "help@halcyon.test", name: "" }],
  cc: [],
  subject: "Re: Late order",
  text: "Thanks, it came!\n\n> On Monday you wrote",
  replyText: "Thanks, it came!",
  html: "",
  messageId: "<answer@customer.test>",
  inReplyTo: "<replaced@provider.test>",
  references: threadMarker(THREAD, HOST),
  attachments: [],
  ...extra,
});

test("the customer's answer lands in the conversation it answers and reopens it", async () => {
  const { db, tables } = inbox([thread(THREAD), thread(OTHER)]);
  await runInboundRoute(db, ROUTE, answer());
  assert.equal(tables.conversations.length, 2);
  const [message] = tables.conversation_messages;
  assert.equal(message.conversation_id, THREAD);
  assert.equal(message.body, "Thanks, it came!");
  assert.equal(message.metadata.routeAddress, "help@halcyon.test");
  assert.equal(tables.conversations.find((c) => c.id === THREAD).status, "open");
});

test("the same email delivered twice is stored once", async () => {
  const { db, tables } = inbox([thread(THREAD)]);
  await runInboundRoute(db, ROUTE, answer());
  await runInboundRoute(db, ROUTE, answer());
  assert.equal(tables.conversation_messages.length, 1);
});

test("a marker from another project opens a new conversation instead", async () => {
  const { db, tables } = inbox([thread(THREAD, { project_id: OTHER })]);
  await runInboundRoute(db, ROUTE, answer());
  assert.equal(tables.conversations.length, 2);
  assert.equal(tables.conversation_messages[0].project_id, PROJECT);
  assert.notEqual(tables.conversation_messages[0].conversation_id, THREAD);
});
