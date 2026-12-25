// Which project a webhook on the shared address belongs to. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/social/accounts/inbound/__tests__/connection_lookup.test.mjs
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";

import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

// Plain Node can't find next/server without its extension.
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, next) => next(s === "next/server" ? "next/server.js" : s, c);')}`);
const { connectionFor, connectionsWhere } = await import("@/lib/social/accounts/inbound/common");

const row = (id, provider, extra = {}) => ({ id, project_id: `project-${id}`, channel: "messenger", provider, external_id: "page-1", config: {}, created_at: "2026-12-02T00:00:00Z", deleted_at: null, ...extra });
const database = (connections, secrets) =>
  createMemoryClient({ getDb: createMemoryDb(() => ({ channel_connections: connections, channel_secrets: Object.entries(secrets).map(([connection_id, s]) => ({ connection_id, secrets: s })) })), user: { id: "u1" } });

const REAL = row("real", "meta_graph");
const TOKEN = { real: { pageAccessToken: "t" } };

test("a made-up connection never receives another company's messages", async () => {
  const older = { created_at: "2026-12-01T00:00:00Z" };
  for (const fake of [row("fake", "meta_graph", older), row("fake", "manual", older), row("fake", "", older)]) {
    for (const secrets of [TOKEN, { ...TOKEN, fake: {} }]) {
      assert.equal((await connectionFor(database([fake, REAL], secrets), "messenger", "page-1"))?.id, "real");
      assert.equal(await connectionFor(database([fake], secrets), "messenger", "page-1"), null);
    }
  }
  assert.equal(await connectionFor(database([row("fake", "manual")], { fake: { pageAccessToken: "x" } }), "messenger", "page-1"), null);
});

test("the lookup by another field of the account follows the same rule, oldest first", async () => {
  const instagram = (id, day) => row(id, "meta_graph", { channel: "instagram", external_id: `ig-${id}`, config: { pageId: "page-1" }, created_at: `2026-12-0${day}T00:00:00Z` });
  const db = database([instagram("c", 3), instagram("b", 2), instagram("a", 1)], { b: { pageAccessToken: "t" }, c: { pageAccessToken: "t" } });
  assert.deepEqual((await connectionsWhere(db, "instagram", "config->>pageId", "page-1")).map((c) => c.id), ["b", "c"]);
  assert.deepEqual(await connectionsWhere(db, "instagram", "config->>pageId", null), []);
});

test("a disconnected account receives nothing", async () => {
  assert.equal(await connectionFor(database([{ ...REAL, deleted_at: "2026-12-03T00:00:00Z" }], TOKEN), "messenger", "page-1"), null);
});
