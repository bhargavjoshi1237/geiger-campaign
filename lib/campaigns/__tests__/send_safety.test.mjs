// One odd campaign never holds up the others, the A/B winner reaches everyone who waited, and people who left stay out.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { HOUR, LIST, PROJECT, brandKit, iso, mail, memoryDb, people, resetMail, stamp } from "./harness.mjs";

const { launchDueCampaigns, startCampaignSend } = await import("@/lib/campaigns/sender");
const { processSendJob, savedTiming } = await import("@/lib/campaigns/send_job");
const { saveFields } = await import("@/components/internal/screens/campaigns/editor/save_fields");

beforeEach(resetMail);

const OTHER_LIST = "33333333-3333-4333-8333-333333333333";
const SEGMENT = "44444444-4444-4444-8444-444444444444";
const soon = () => Date.now() + 60_000;
const member = (listId, contactId, extra = {}) => stamp({ id: `${listId}-${contactId}`, list_id: listId, contact_id: contactId, status: "subscribed", ...extra });
const campaign = (id, extra = {}) => ({
  ...stamp({ id, name: id, channel: "email", type: "regular", status: "draft" }),
  subject: "Hello",
  preheader: "",
  from_name: "Halcyon",
  from_email: null,
  reply_to: "hello@halcyon.example",
  content: { blocks: [{ id: "b1", type: "text", props: { html: "<p>Hello</p>" } }] },
  audience: { listIds: [LIST] },
  send_strategy: {},
  ab: {},
  metrics: {},
  scheduled_at: null,
  sent_at: null,
  ...extra,
});

function setup(campaigns, { contacts = people(4), ...tables } = {}) {
  const memory = memoryDb({
    campaigns,
    contacts,
    lists: [stamp({ id: LIST, name: "Everyone" }), stamp({ id: OTHER_LIST, name: "News" })],
    list_members: contacts.map((c) => member(LIST, c.id)),
    brand_kits: [brandKit()],
    ...tables,
  });
  return { ...memory, job: () => memory.table("campaign_sends")[0], reasons: () => Object.fromEntries(memory.table("campaign_send_recipients").map((r) => [r.contact_id, r.status === "sent" ? "sent" : r.error])) };
}

test("odd timing on one campaign doesn't keep the others from going out", async () => {
  const due = { status: "scheduled", scheduled_at: iso(Date.now() - 60_000) };
  const odd = { mode: { toString: null, valueOf: null }, windowHours: { toString: null, valueOf: null } };
  const s = setup([campaign("k0", { ...due, send_strategy: odd }), campaign("k1", due)]);
  await launchDueCampaigns(s.db);
  assert.equal(s.table("campaigns")[1].status, "sending");
});

test("numbers in the saved timing stay in range", () => {
  assert.deepEqual(savedTiming({ send_strategy: { mode: "optimized", windowHours: 1e9, fallbackHour: 99, minOpens: {} } }), { mode: "optimized", windowHours: 72, fallbackHour: 23 });
  assert.deepEqual(savedTiming({ send_strategy: { mode: "timezone", localTime: "09:00" } }), { mode: "timezone", localTime: "09:00" });
});

// 40% of the people get a variant first; the rest wait for the winner.
const variants = [{ key: "A" }, { key: "B", subject: "Hello again" }];
const testing = { type: "ab_test", ab: { enabled: true, testOn: "subject", variants, testPercent: 40, winnerMetric: "open_rate", durationHours: 1 } };
async function finishedTest(contacts) {
  const s = setup([campaign("k1", testing)], { contacts });
  await startCampaignSend(s.db, { projectId: PROJECT, campaignId: "k1" });
  await processSendJob(s.db, s.job().id, { deadline: soon() });
  s.job().ab = { ...s.job().ab, decideAt: iso(Date.now() - 1000) };
  s.held = () => s.table("campaign_send_recipients").filter((r) => r.status === "held").length;
  assert.ok(s.held() > 0);
  return s;
}

test("when releasing the people who wait for the winner breaks off, the next run finishes it for the same winner", async () => {
  const s = await finishedTest(people(40));
  let failures = 1;
  const db = new Proxy(s.db, {
    get: (target, key) => {
      if (key !== "from") return typeof target[key] === "function" ? target[key].bind(target) : target[key];
      return (table) => {
        const query = target.from(table);
        if (table !== "campaign_send_recipients") return query;
        const upsert = query.upsert.bind(query);
        query.upsert = (...args) => (failures-- > 0 ? Promise.resolve({ error: { message: "timeout" } }) : upsert(...args));
        return query;
      };
    },
  });
  await processSendJob(db, s.job().id, { deadline: soon() });
  assert.equal(s.job().ab.phase, "testing");
  assert.ok(s.held() > 0);
  const winner = s.job().ab.chosen.winner;
  await processSendJob(db, s.job().id, { deadline: soon() });
  assert.deepEqual([s.held(), s.job().ab.phase, s.job().ab.winner, s.table("campaigns")[0].ab.winner], [0, "decided", winner, winner]);
  assert.equal(new Set(mail.sent.map((m) => m.to)).size, 40);
});

test("someone who left the list after the send was prepared doesn't get it", async () => {
  const s = setup([campaign("k1")]);
  const { run } = await startCampaignSend(s.db, { projectId: PROJECT, campaignId: "k1" });
  s.table("list_members")[1].status = "unsubscribed";
  Object.assign(s.table("list_members")[2], { status: "removed", deleted_at: iso(Date.now()) });
  await run(soon());
  const left = "The contact left the list before their message went out.";
  assert.deepEqual(s.reasons(), { c0: "sent", c1: left, c2: left, c3: "sent" });
});

test("someone who still belongs through another list or a segment of the campaign gets it", async () => {
  const contacts = people(4).map((c, i) => ({ ...c, tags: i === 2 ? ["vip"] : [] }));
  const segment = stamp({ id: SEGMENT, name: "VIP", match: "all", conditions: [{ field: "tags", operator: "has", value: "vip" }] });
  const s = setup([campaign("k1", { audience: { listIds: [LIST, OTHER_LIST], segmentIds: [SEGMENT] } })], {
    contacts,
    segments: [segment],
    list_members: [...contacts.map((c) => member(LIST, c.id)), member(OTHER_LIST, "c1")],
  });
  const { run } = await startCampaignSend(s.db, { projectId: PROJECT, campaignId: "k1" });
  for (const i of [1, 2, 3]) s.table("list_members")[i].status = "unsubscribed";
  await run(soon());
  assert.deepEqual(Object.values(s.reasons()).filter((r) => r === "sent").length, 3);
  assert.match(s.reasons().c3, /left the list/);
});

test("saving a scheduled campaign writes only its name, so the date stays", () => {
  const draft = { name: " Spring ", subject: "New", replyTo: "", content: {}, audience: {}, sendStrategy: { mode: "timezone" }, scheduledAt: null, ab: {} };
  for (const status of ["scheduled", "sending", "paused", "sent"]) assert.deepEqual(saveFields({ saved: { status, type: "regular" }, draft, baseline: draft }), { name: "Spring" }, status);
  assert.equal(saveFields({ saved: { status: "draft", type: "regular" }, draft, baseline: draft }).subject, "New");
});
