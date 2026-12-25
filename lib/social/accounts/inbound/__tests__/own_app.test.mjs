// WhatsApp webhooks from a customer's own Meta app.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { register } from "node:module";
import { test } from "node:test";

import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

// Plain Node can't find next/server without its extension.
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, next) => next(s === "next/server" ? "next/server.js" : s, c);')}`);
const { acceptVerifyToken, connectionsForChange, signedConnections } = await import("@/lib/social/accounts/inbound/own_app");

const MINE = "11111111-1111-4111-8111-111111111111";
const THEIRS = "22222222-2222-4222-8222-222222222222";
const SECRET = "a".repeat(32);

const connection = (id, extra = {}) => ({ id, project_id: `project-${id}`, channel: "whatsapp", status: "connected", external_id: "100", display_handle: "+1 555 0100", config: { wabaId: "900", webhookVerifyToken: "token-1" }, health: { quality: "GREEN" }, deleted_at: null, ...extra });
function database(connections, secrets) {
  const tables = { channel_connections: connections, channel_secrets: Object.entries(secrets).map(([connection_id, appSecret]) => ({ connection_id, secrets: { appSecret } })) };
  return { tables, db: createMemoryClient({ getDb: createMemoryDb(() => tables), user: { id: "u1" } }) };
}

const change = { field: "messages", value: { metadata: { phone_number_id: "100" }, messages: [] } };
const payload = { object: "whatsapp_business_account", entry: [{ id: "900", changes: [change] }] };
const raw = JSON.stringify(payload);
const sign = (secret) => `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

test("only the connection whose own secret signed the message accepts it", async () => {
  // Two projects claim the same number; the signature decides whose it is.
  const { db } = database([connection(MINE), connection(THEIRS)], { [MINE]: SECRET, [THEIRS]: "b".repeat(32) });
  assert.deepEqual((await signedConnections(db, { raw, payload, signature: sign(SECRET) })).map((c) => c.id), [MINE]);
  assert.deepEqual(await signedConnections(db, { raw, payload, signature: sign("c".repeat(32)) }), []);
  assert.deepEqual(await signedConnections(db, { raw, payload, signature: null }), []);
});

test("a connection without a stored app secret never accepts anything", async () => {
  const { db } = database([connection(MINE)], { [MINE]: "" });
  assert.deepEqual(await signedConnections(db, { raw, payload, signature: sign("") }), []);
});

test("a message goes only to the number it was sent to", () => {
  const first = connection(MINE);
  const second = connection(THEIRS, { external_id: "101", display_handle: "+1 555 0101" });
  assert.deepEqual(connectionsForChange([first, second], { id: "900" }, change), [first]);
  assert.deepEqual(connectionsForChange([first, second], { id: "900" }, { field: "message_template_status_update", value: {} }), [first, second]);
  assert.deepEqual(connectionsForChange([first, second], { id: "900" }, { field: "phone_number_quality_update", value: { display_phone_number: "15550101" } }), [second]);
});

test("Meta's address check passes only with the token shown on the screen", async () => {
  const { db, tables } = database([connection(MINE)], {});
  assert.equal(await acceptVerifyToken(db, MINE, "wrong-1"), false);
  assert.equal(await acceptVerifyToken(db, "not-an-id", "token-1"), false);
  assert.equal(await acceptVerifyToken(db, MINE, "token-1"), true);
  const { health } = tables.channel_connections[0];
  assert.ok(health.webhook.verifiedAt);
  assert.equal(health.quality, "GREEN");
});
