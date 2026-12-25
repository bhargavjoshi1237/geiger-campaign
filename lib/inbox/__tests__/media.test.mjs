// Files behind a channel's credentials. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/inbox/__tests__/media.test.mjs
import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, test } from "node:test";

import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

// Plain Node can't find next/server without its extension.
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, next) => next(s === "next/server" ? "next/server.js" : s, c);')}`);
const { mediaAddress, openAttachment } = await import("@/lib/inbox/media");

const PROJECT = "11111111-1111-4111-8111-111111111111";
const SID = "AC11111111111111111111111111111111";
const FILE = `https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages/MM1/Media/ME1`;

let fetched;
beforeEach(() => {
  fetched = [];
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return new Response("file", { headers: { "content-type": "image/png" } });
  };
});

function smsDb() {
  const tables = {
    channel_connections: [{ id: "k1", project_id: PROJECT, channel: "sms", provider: "twilio", status: "connected", external_id: SID, config: {}, metadata: {}, health: {}, deleted_at: null }],
    channel_secrets: [{ connection_id: "k1", project_id: PROJECT, secrets: { accountSid: SID, authToken: "token" } }],
  };
  const getDb = createMemoryDb(() => tables);
  return createMemoryClient({ getDb, user: { id: "u1" } });
}
const open = (attachment) => openAttachment(smsDb(), { projectId: PROJECT, conversation: { channel: "sms", connection_id: "k1" }, attachment });

test("a texted picture is fetched from the connected Twilio account", async () => {
  assert.equal((await open({ type: "image/png", url: FILE })).status, 200);
  assert.deepEqual(fetched, [FILE]);
});

test("the account's login is never sent to another address", async () => {
  const other = "AC99999999999999999999999999999999";
  for (const url of [
    "https://evil.example/steal",
    "https://api.twilio.com.evil.example/2010-04-01/Accounts/x/Messages/MM1/Media/ME1",
    `https://api.twilio.com@evil.example/2010-04-01/Accounts/${SID}/Messages/MM1/Media/ME1`,
    `https://api.twilio.com:8443/2010-04-01/Accounts/${SID}/Messages/MM1/Media/ME1`,
    FILE.replace("https:", "http:"),
    FILE.replace(SID, other),
    `https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`,
    `${FILE}/../../../../../${other}/Messages/MM1/Media/ME1`,
  ]) {
    await assert.rejects(open({ fileId: "x", type: "image/png", url }), /can't be opened/, url);
  }
  assert.deepEqual(fetched, []);
});

test("each channel has its own file host", () => {
  const meta = "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&hash=a";
  assert.equal(mediaAddress("whatsapp", meta), meta);
  assert.equal(mediaAddress("whatsapp", "https://notfbsbx.com/x"), null);
  assert.equal(mediaAddress("whatsapp", FILE), null);
  assert.equal(mediaAddress("telegram", "https://api.telegram.org/file/bot1:a/photos/1.jpg"), "https://api.telegram.org/file/bot1:a/photos/1.jpg");
  assert.equal(mediaAddress("telegram", meta), null);
  assert.equal(mediaAddress("messenger", meta), null);
  assert.equal(mediaAddress("sms", FILE), null);
});
