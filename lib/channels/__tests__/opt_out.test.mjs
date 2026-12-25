// STOP and START count for the phone number, whichever contacts have it and however it is written.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { beforeEach, test } from "node:test";

import { PROJECT, memoryDb, stamp } from "../../campaigns/__tests__/harness.mjs";

const { findContact, latestConsent, numberOptedOut, recordConsent } = await import("@/lib/channels/records");
const { dispatch } = await import("@/lib/messaging/dispatch");
const { handleInboundSms } = await import("@/lib/channels/sms_inbound");
const { ingestInboundMessage } = await import("@/lib/inbox/ingest");
const { handleConsentKeyword } = await import("@/lib/social/accounts/inbound/common");

let sent = [];
beforeEach(() => {
  sent = [];
});
// Stands in for Meta's API; nothing leaves the machine.
globalThis.fetch = async (url, options) => {
  assert.match(String(url), /^https:\/\/graph\.facebook\.com\//);
  sent.push(JSON.parse(options.body));
  return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { status: 200 });
};

const PHONE = "+15550102000";
const contact = (id, phone, extra = {}) => stamp({ id, email: null, phone, first_name: id, last_name: "", status: "subscribed", tags: [], attributes: {}, ...extra });
const whatsapp = (extra = {}) => stamp({ id: "wa", channel: "whatsapp", provider: "meta_cloud", status: "connected", external_id: "100", name: "Halcyon", config: {}, ...extra });

function setup(contacts, { connection = whatsapp(), ...tables } = {}) {
  const memory = memoryDb({
    contacts,
    contact_consents: [],
    channel_connections: [connection],
    channel_secrets: [{ connection_id: "wa", secrets: { accessToken: "token" } }],
    conversations: contacts.map((c) => stamp({ id: `t-${c.id}`, channel: "whatsapp", contact_id: c.id, connection_id: "wa", external_thread_id: "15550102000", window_expires_at: new Date(Date.now() + 3_600_000).toISOString() })),
    conversation_messages: [],
    webhook_endpoints: [],
    ...tables,
  });
  const say = (text, contactId = contacts[0].id) => handleConsentKeyword(memory.db, { projectId: PROJECT, connection, channel: "whatsapp", contactId, to: PHONE, text, messageId: `m-${text}` });
  const market = (contactId, to) => dispatch({ db: memory.db, projectId: PROJECT, channel: "whatsapp", to, contactId, source: { type: "campaign", id: null }, message: { text: "Sale" } });
  const statusOf = async (id) => (await latestConsent(memory.db, PROJECT, id, "whatsapp"))?.status ?? null;
  return { ...memory, say, market, statusOf };
}

test("STOP is recorded for every contact with the number, deleted ones too", async () => {
  const s = setup([contact("a", PHONE), contact("b", "15550102000"), contact("c", "+1 (555) 010-2000"), contact("d", "0015550102000", { deleted_at: "2027-01-01T00:00:00Z" }), contact("e", "+15550102001")]);
  assert.equal(await s.say("Stop"), "opted_out");
  assert.deepEqual(await Promise.all(["a", "b", "c", "d", "e"].map(s.statusOf)), ["opted_out", "opted_out", "opted_out", "opted_out", null]);
  assert.equal(await s.say("Start"), "opted_in");
  assert.deepEqual(await Promise.all(["a", "b", "c", "d"].map(s.statusOf)), ["opted_in", "opted_in", "opted_in", "opted_in"]);
});

test("a contact added later with the same number gets no marketing until START", async () => {
  const s = setup([contact("a", PHONE)]);
  await s.say("STOP");
  sent = [];
  s.table("contacts").push(contact("later", "1 555 010 2000"));
  s.table("contact_consents").push(stamp({ id: "import", contact_id: "later", channel: "whatsapp", status: "opted_in", source: "import", captured_at: new Date(Date.now() + 1000).toISOString() }));
  const refused = await s.market("later", "15550102000");
  assert.deepEqual([refused.status, refused.optedOut, sent.length], ["not_sent", true, 0]);
  await s.say("START");
  sent = [];
  s.table("conversations").push(stamp({ id: "t-later", channel: "whatsapp", contact_id: "later", connection_id: "wa", external_thread_id: "15550102000", window_expires_at: new Date(Date.now() + 3_600_000).toISOString() }));
  assert.equal((await s.market("later", "15550102000")).status, "sent");
});

test("when opt-outs can't be read, nothing is sent and it is tried again", async () => {
  const s = setup([contact("a", PHONE)]);
  const db = new Proxy(s.db, {
    get: (target, key) => {
      if (key !== "from") return typeof target[key] === "function" ? target[key].bind(target) : target[key];
      return (table) => {
        if (table !== "contact_consents") return target.from(table);
        const chain = new Proxy(() => chain, { get: (_t, k) => (k === "then" ? (done) => done({ data: null, error: { message: "timeout" } }) : chain), apply: () => chain });
        return chain;
      };
    },
  });
  assert.equal(await numberOptedOut(db, PROJECT, "whatsapp", PHONE), null);
  for (const source of ["campaign", "transactional"]) {
    const result = await dispatch({ db, projectId: PROJECT, channel: "whatsapp", to: PHONE, contactId: "a", source: { type: source, id: null }, message: { text: "Hi" } });
    assert.deepEqual([result.status, result.temporary, sent.length], ["failed", true, 0], source);
  }
});

test("the answer to a WhatsApp STOP goes out", async () => {
  const s = setup([contact("a", PHONE)]);
  await s.say("STOP");
  assert.equal(sent.length, 1);
  assert.match(sent[0].text.body, /unsubscribed.*from Halcyon/);
});

test("a company's own words count, in any alphabet", async () => {
  const connection = whatsapp({ metadata: { settings: { optOutKeywords: ["СТОП", "arrêt"] } } });
  for (const word of ["стоп!", "Arrêt"]) {
    const s = setup([contact("a", PHONE)], { connection });
    assert.equal(await s.say(word), "opted_out", word);
  }
  assert.equal(await setup([contact("a", PHONE)], { connection }).say("да"), null);
});

test("a texted STOP counts for every contact with the number", async () => {
  const connection = stamp({ id: "wa", channel: "sms", provider: "twilio", status: "connected", external_id: "AC1", name: "Texts", config: {} });
  const s = setup([contact("a", "15550102000"), contact("b", PHONE)], { connection, channel_secrets: [{ connection_id: "wa", secrets: { authToken: "secret" } }] });
  const url = "http://campaign.test/sms";
  const params = { AccountSid: "AC1", Body: "STOP", From: PHONE, MessageSid: "SM1", To: "+15550109999" };
  const signature = createHmac("sha1", "secret").update(url + Object.entries(params).flat().join("")).digest("base64");
  const response = await handleInboundSms(s.db, new Request(url, { method: "POST", headers: { "x-twilio-signature": signature }, body: new URLSearchParams(params) }));
  assert.equal(response.status, 200);
  assert.deepEqual(s.table("contact_consents").map((r) => [r.contact_id, r.channel, r.status]).sort(), [["a", "sms", "opted_out"], ["b", "sms", "opted_out"]]);
  assert.equal(s.table("contacts").length, 2);
});

test("on other channels only the contact who wrote is recorded", async () => {
  const s = setup([contact("a", null), contact("b", PHONE)]);
  await recordConsent(s.db, { projectId: PROJECT, contactId: "a", channel: "messenger", status: "opted_out", source: "keyword", phone: "15550102000" });
  assert.deepEqual(s.table("contact_consents").map((r) => r.contact_id), ["a"]);
});

test("a text from a number stored without the plus finds that contact", async () => {
  for (const stored of ["15550102000", "+1 (555) 010-2000", "001 555 010 2000"]) {
    const s = setup([contact("a", stored)]);
    const result = await ingestInboundMessage(s.db, { projectId: PROJECT, connection: null, channel: "sms", kind: "sms", externalThreadId: PHONE, externalMessageId: "sms-1", sender: { externalId: PHONE, phone: PHONE }, body: "Hi" });
    assert.deepEqual([result.contactId, s.table("contacts").length], ["a", 1], stored);
    assert.equal((await findContact(s.db, PROJECT, { phone: PHONE }))?.id, "a");
  }
});
