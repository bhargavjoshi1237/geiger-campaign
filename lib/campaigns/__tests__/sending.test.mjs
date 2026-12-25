// The send engine end to end, on the in-memory database.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { HOUR, LIST, PROJECT, accept, brandKit, iso, mail, memoryDb, people, refuse, resetMail, slowly, stamp } from "./harness.mjs";

const { launchDueCampaigns, pauseCampaignSend, resumeCampaignSend, continueCampaignSend, retryCampaignSend, startCampaignSend, estimateCampaign } = await import("@/lib/campaigns/sender");
const { processSendJob } = await import("@/lib/campaigns/send_job");
const { sendProgress } = await import("@/lib/campaigns/send_progress");

beforeEach(resetMail);

function setup({ contacts = 5, campaign = {}, tables = {} } = {}) {
  const everyone = people(contacts);
  const row = {
    ...stamp({ id: "k1", name: "Launch", channel: "email", type: "regular", status: "draft" }),
    subject: "Hi {{first_name}}",
    preheader: "",
    from_name: "Halcyon <Studio>",
    from_email: null,
    reply_to: "hello@halcyon.example",
    content: { blocks: [{ id: "b1", type: "text", props: { html: "<p>Hello</p>" } }] },
    audience: { listIds: [LIST] },
    send_strategy: {},
    ab: {},
    metrics: {},
    scheduled_at: null,
    sent_at: null,
    ...campaign,
  };
  const memory = memoryDb({
    campaigns: [row],
    contacts: everyone,
    lists: [stamp({ id: LIST, name: "Everyone" })],
    list_members: everyone.map((c, i) => stamp({ id: `m${i}`, list_id: LIST, contact_id: c.id, status: "subscribed" })),
    brand_kits: [brandKit()],
    ...tables,
  });
  return { ...memory, campaign: () => memory.table("campaigns")[0], job: () => memory.table("campaign_sends")[0] };
}

const start = async (db, options = {}) => startCampaignSend(db, { projectId: PROJECT, campaignId: "k1", ...options });
const soon = (ms = 60_000) => Date.now() + ms;
const addresses = () => mail.sent.map((m) => m.to).sort();

test("everyone gets one email from the shared address, with reply-to and one-click unsubscribe", async () => {
  const s = setup();
  const { response, run } = await start(s.db);
  assert.equal(response.recipients, 5);
  await run(soon());
  assert.deepEqual(addresses(), [0, 1, 2, 3, 4].map((i) => `person${i}@example.com`));
  const [first] = mail.sent;
  assert.equal(first.from, "Halcyon Studio <campaigns@geiger.studio>");
  assert.equal(first.replyTo, "hello@halcyon.example");
  assert.match(first.headers["List-Unsubscribe"], /^<http:\/\/campaign\.test\/api\/public\/unsubscribe\?/);
  assert.equal(first.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(first.html, /1 Main St, London/);
  assert.equal(s.campaign().status, "sent");
  assert.equal(s.job().status, "completed");
  assert.equal(s.job().sent, 5);
});

test("without a postal address nothing is sent", async () => {
  const s = setup({ tables: { brand_kits: [] } });
  await assert.rejects(start(s.db), /postal address/);
  assert.equal((await estimateCampaign(s.db, PROJECT, "k1")).missingAddress, true);
  assert.equal(s.campaign().status, "draft");
});

test("two overlapping runs never send anyone two", async () => {
  const s = setup({ contacts: 30 });
  mail.respond = slowly(5);
  await start(s.db);
  const [a, b] = await Promise.all([processSendJob(s.db, s.job().id, { deadline: soon() }), processSendJob(s.db, s.job().id, { deadline: soon() })]);
  assert.deepEqual([a.leased, b.leased].filter(Boolean), [true]);
  assert.equal(new Set(addresses()).size, 30);
  assert.equal(mail.sent.length, 30);
});

test("a run that is out of time leaves the rest, and Continue sends exactly those", async () => {
  const s = setup({ contacts: 20 });
  const { run } = await start(s.db);
  mail.respond = slowly(40);
  await run(Date.now() + 100);
  const first = mail.sent.length;
  assert.ok(first > 0 && first < 20, `sent ${first}`);
  assert.equal(s.campaign().status, "sending");
  const progress = await sendProgress(s.db, s.job());
  assert.equal(progress.open, 20 - first);
  assert.equal(progress.working, false);
  const next = await continueCampaignSend(s.db, PROJECT, "k1");
  assert.equal(next.response.remaining, 20 - first);
  await next.run(soon());
  assert.equal(mail.sent.length, 20);
  assert.equal(new Set(addresses()).size, 20);
  assert.equal(s.campaign().status, "sent");
});

test("Pause stops a running send, and Resume sends only to the remaining people", async () => {
  const s = setup({ contacts: 60 });
  const { run } = await start(s.db);
  mail.respond = slowly(450);
  const running = run(soon());
  await new Promise((r) => setTimeout(r, 600));
  await pauseCampaignSend(s.db, PROJECT, "k1");
  await running;
  const before = mail.sent.length;
  assert.ok(before < 60, `sent ${before}`);
  assert.equal(s.campaign().status, "paused");
  assert.equal(s.job().status, "paused");
  assert.equal((await processSendJob(s.db, s.job().id, { deadline: soon() })).leased, true);
  assert.equal(mail.sent.length, before);

  mail.respond = accept;
  const resumed = await resumeCampaignSend(s.db, PROJECT, "k1");
  await resumed.run(soon());
  assert.equal(mail.sent.length, 60);
  assert.equal(new Set(addresses()).size, 60);
  assert.equal(s.campaign().status, "sent");
});

test("Retry sends again only to the people whose message failed", async () => {
  const s = setup({ contacts: 4 });
  mail.respond = (body) => ([body.to].flat()[0].startsWith("person2") ? refuse(422, "Invalid `to` field.")() : accept());
  const { run } = await start(s.db);
  await run(soon());
  assert.equal(mail.sent.length, 3);
  assert.equal(s.campaign().status, "sent");
  assert.deepEqual((await sendProgress(s.db, s.job())).reasons, [{ status: "failed", reason: "Invalid `to` field.", count: 1 }]);

  mail.respond = accept;
  const retry = await retryCampaignSend(s.db, PROJECT, "k1");
  assert.equal(retry.response.retrying, 1);
  await retry.run(soon());
  assert.equal(mail.sent.length, 4);
  assert.equal(mail.sent[3].key, "campaign:k1:c2:r1");
  assert.equal(s.campaign().status, "sent");
  assert.equal(s.table("deliveries").length, 4);
  await assert.rejects(retryCampaignSend(s.db, PROJECT, "k1"), /No failed messages/);
});

test("when nobody got it the campaign fails with the reason, and sending again tries everyone again", async () => {
  const s = setup({ contacts: 3 });
  mail.respond = refuse(403, "The API key is not valid.");
  const { run } = await start(s.db);
  await run(soon());
  assert.equal(s.campaign().status, "failed");
  assert.match(s.campaign().metadata.sendError, /API key is not valid/);
  mail.respond = accept;
  await (await start(s.db)).run(soon());
  assert.equal(mail.sent.length, 3);
  assert.equal(s.campaign().status, "sent");
  assert.equal(s.campaign().metadata.sendError, null);
});

test("a temporary failure waits and is tried again", async () => {
  const s = setup({ contacts: 1 });
  mail.respond = refuse(429, "Too many requests");
  const { run } = await start(s.db);
  await run(soon());
  const recipient = s.table("campaign_send_recipients")[0];
  assert.equal(recipient.status, "pending");
  assert.ok(Date.parse(recipient.due_at) > Date.now());
  assert.equal(s.campaign().status, "sending");
  mail.respond = accept;
  recipient.due_at = iso(Date.now() - 1000);
  await processSendJob(s.db, s.job().id, { deadline: soon() });
  assert.equal(mail.sent.length, 1);
  assert.equal(s.campaign().status, "sent");
});

test("a scheduled campaign goes out when due, and is marked missed when more than a day late", async () => {
  const onTime = setup({ campaign: { status: "scheduled", scheduled_at: iso(Date.now() - HOUR), send_strategy: { mode: "scheduled" } } });
  assert.deepEqual(await launchDueCampaigns(onTime.db), { launched: 1, missed: 0 });
  await processSendJob(onTime.db, onTime.job().id, { deadline: soon() });
  assert.equal(mail.sent.length, 5);

  const late = setup({ campaign: { status: "scheduled", scheduled_at: iso(Date.now() - 25 * HOUR), send_strategy: { mode: "scheduled" } } });
  assert.deepEqual(await launchDueCampaigns(late.db), { launched: 0, missed: 1 });
  assert.equal(mail.sent.length, 5);
  assert.equal(late.campaign().status, "failed");
  assert.match(late.campaign().metadata.sendError, /^Missed: it was due/);
  await (await start(late.db, { strategy: { mode: "now" } })).run(soon());
  assert.equal(mail.sent.length, 10);
});

test("a warm-up plan sends its full daily amount, once", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const s = setup({
    contacts: 10,
    tables: { warmup_plans: [{ id: "w1", project_id: PROJECT, channel: "email", status: "active", paused_at: null, start_date: today, schedule: [{ day: 1, cap: 6 }], connection_id: null, deleted_at: null }] },
  });
  const { run, response } = await start(s.db);
  assert.match(response.warnings.join(" "), /6 more Email/);
  await run(soon());
  assert.equal(mail.sent.length, 6);
  assert.equal(s.job().status, "waiting");
  assert.ok(Date.parse(s.job().throttled_until) > Date.now());
  await assert.rejects(continueCampaignSend(s.db, PROJECT, "k1"), /warm-up limit/);
});

// Quiet hours around the current moment, whatever the time is when the test runs.
const clock = (offset) => iso(Date.now() + offset * HOUR).slice(11, 16);
const workspace = (sending) => ({ workspace_settings: [stamp({ id: "ws", general: { timezone: "UTC" }, sending })] });

test("during the workspace's quiet hours nothing goes out, and it goes out when they end", async () => {
  const s = setup({ contacts: 3, tables: workspace({ quietHours: { start: clock(-2), end: clock(2) } }) });
  const { response, run } = await start(s.db);
  assert.match(response.warnings.join(" "), /Quiet hours/);
  await run(soon());
  assert.equal(mail.sent.length, 0);
  const waiting = s.table("campaign_send_recipients");
  assert.ok(waiting.every((r) => r.status === "pending" && Date.parse(r.due_at) > Date.now() + HOUR), JSON.stringify(waiting[0]));
  s.table("workspace_settings")[0].sending = {};
  for (const r of waiting) r.due_at = iso(Date.now() - 1000);
  await processSendJob(s.db, s.job().id, { deadline: soon() });
  assert.equal(mail.sent.length, 3);
});

test("the weekly cap skips someone who already had enough messages, on any channel", async () => {
  const got = (id, channel) => stamp({ id, contact_id: "c1", channel, source_type: "automation", status: "sent", to_address: "x" });
  const s = setup({ contacts: 3, tables: { ...workspace({ weeklyFrequencyCap: 2 }), deliveries: [got("d1", "sms"), got("d2", "email")] } });
  const { run } = await start(s.db);
  await run(soon());
  assert.deepEqual(addresses(), ["person0@example.com", "person2@example.com"]);
  const skipped = s.table("campaign_send_recipients").find((r) => r.contact_id === "c1");
  assert.equal(skipped.status, "skipped");
  assert.equal(s.campaign().status, "sent");
});
