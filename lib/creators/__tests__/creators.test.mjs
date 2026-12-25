// Run from the app root:
//   node --import ./lib/acquisition/__tests__/register.mjs --test lib/creators/__tests__/creators.test.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";

process.env.CAMPAIGN_SIGNING_SECRET = "test-secret";
process.env.CAMPAIGN_PUBLIC_URL = "https://app.test/campaign";
process.env.GEIGER_EMAIL_API_KEY = "test-key";

const { FakeDb, useDb } = await import("../../acquisition/__tests__/fake_db.mjs");
const { processOutreach, startOutreach } = await import("../outreach.js");
const { requestUgcRights } = await import("../rights.js");
const { generatePayouts } = await import("../payouts.js");
const { payoutsCsv } = await import("../ledger.js");
const { sendDeliverableReminders } = await import("../reminders.js");
const { affiliateDestination, linkTotals, newClickId, recomputeLinkRollups, recordAffiliateClick, sweepAffiliateAttribution } = await import("../attribution.js");
const { couponLabel, linkIssue, normalizeDestination, suggestCode } = await import("../links.js");
const { approvePayout, cancelPayout, markPayoutPaid } = await import("../../supabase/payouts.js");
const { ugcItemToRow, updateUgcItem } = await import("../../supabase/ugc_items.js");
const { updateOutreachRecipient } = await import("../../supabase/creator_outreach.js");
const { TRY_AGAIN } = await import("../labels.js");
const { setConversionsStatus } = await import("../../supabase/affiliate_links.js");

const PROJECT = randomUUID();
const DAY = 86_400_000;
let db;
let sent;
let answer;

globalThis.fetch = async (_url, init) => {
  sent.push({ key: init.headers["Idempotency-Key"], body: JSON.parse(init.body) });
  const { status = 200, body = { id: "log", providerId: "re_1" } } = answer();
  return { ok: status < 400, status, json: async () => body };
};

const row = (patch) => ({ id: randomUUID(), project_id: PROJECT, deleted_at: null, metadata: {}, ...patch });
const creator = (patch = {}) => row({ name: "Lena Ortiz", email: "Lena@example.com", handles: {}, status: "prospect", contact_id: null, ...patch });

beforeEach(() => {
  db = useDb(new FakeDb({ workspace_settings: [{ project_id: PROJECT, general: { name: "Shop" } }] }));
  sent = [];
  answer = () => ({});
});

function sequence(creators) {
  const contact = row({ email: "lena@example.com", status: "subscribed" });
  const seq = row({
    name: "Hello",
    status: "draft",
    creator_ids: creators.map((c) => c.id),
    stop_on_reply: true,
    sender: { replyTo: "hello@example.com" },
    steps: [
      { subject: "Hi {{first_name}}", body: "One", delayDays: 0 },
      { subject: "Again", body: "Two", delayDays: 3 },
    ],
  });
  Object.assign(db.tables, { creators, contacts: [contact], creator_outreach: [seq], creator_outreach_recipients: [] });
  return { contact, seq };
}

test("outreach stops when a creator replies", async () => {
  const lena = creator();
  const { contact, seq } = sequence([lena]);
  await startOutreach(db, { projectId: PROJECT, outreachId: seq.id });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.subject, "Hi Lena");
  assert.equal(db.tables.creators[0].contact_id, contact.id, "the creator is tied to the contact who will reply");

  const conversation = row({ contact_id: contact.id });
  db.tables.conversations = [conversation];
  db.tables.conversation_messages = [row({ conversation_id: conversation.id, direction: "inbound", sent_at: new Date(Date.now() + 1000).toISOString() })];
  await processOutreach(db, { now: new Date(Date.now() + 4 * DAY) });
  assert.equal(sent.length, 1, "no second email");
  assert.equal(db.tables.creator_outreach_recipients[0].status, "replied");
});

test("a sequence needs an address for the answers", async () => {
  const { seq } = sequence([creator()]);
  seq.sender = {};
  await assert.rejects(() => startOutreach(db, { projectId: PROJECT, outreachId: seq.id }), /Reply-to address/);
  assert.equal(seq.status, "draft");
});

test("without a reply the next step goes out", async () => {
  const { seq } = sequence([creator()]);
  await startOutreach(db, { projectId: PROJECT, outreachId: seq.id });
  await processOutreach(db, { now: new Date(Date.now() + 4 * DAY) });
  assert.equal(sent.length, 2);
  assert.equal(db.tables.creator_outreach_recipients[0].status, "completed");
});

test("a temporary failure keeps the creator in the sequence; a lasting one can be tried again by hand", async () => {
  const { seq } = sequence([creator()]);
  answer = () => ({ status: 429, body: { error: "Too many requests" } });
  await startOutreach(db, { projectId: PROJECT, outreachId: seq.id });
  const recipient = db.tables.creator_outreach_recipients[0];
  assert.equal(recipient.status, "active");
  assert.equal(recipient.next_step, 0);

  answer = () => ({ status: 403, body: { error: "The domain is not verified." } });
  await processOutreach(db, { now: new Date(Date.now() + DAY) });
  assert.equal(recipient.status, "failed");
  assert.equal(db.tables.creator_outreach[0].status, "completed", "nobody is left to email");

  answer = () => ({});
  await updateOutreachRecipient(PROJECT, { id: recipient.id, outreachId: seq.id }, { status: "active", reason: TRY_AGAIN });
  await startOutreach(db, { projectId: PROJECT, outreachId: seq.id });
  assert.equal(recipient.next_step, 1);
  assert.equal(recipient.stopped_reason, null);
  assert.equal(new Set(sent.map((s) => s.key)).size, 3);
});

test("whoever has waited longest is emailed first, across every sequence, until the time is up", async () => {
  const seqs = [];
  const creators = [];
  const recipients = [];
  // 60 sequences with 5 people each; the newest sequence holds the oldest due step.
  for (let s = 0; s < 60; s += 1) {
    const seq = row({ name: `S${s}`, status: "active", started_at: new Date(Date.now() - (60 - s) * DAY).toISOString(), stop_on_reply: true, sender: { replyTo: "hello@example.com" }, steps: [{ subject: `S${s}`, body: "One", delayDays: 0 }] });
    seqs.push(seq);
    for (let i = 0; i < 5; i += 1) {
      const person = creator({ email: `p${s}-${i}@example.com` });
      creators.push(person);
      recipients.push(row({ outreach_id: seq.id, creator_id: person.id, status: "active", next_step: 0, next_due_at: new Date(Date.now() - (s * 5 + i + 1) * 60_000).toISOString() }));
    }
  }
  const idle = row({ name: "Done", status: "active", steps: [] });
  Object.assign(db.tables, { creators, contacts: [], creator_outreach: [...seqs, idle], creator_outreach_recipients: [...recipients, row({ outreach_id: idle.id, status: "replied" })] });

  // The clock runs out after the first page of 100.
  const realNow = Date.now;
  const deadline = realNow() + 60_000;
  answer = () => {
    if (sent.length >= 100) Date.now = () => deadline + 1;
    return {};
  };
  try {
    await processOutreach(db, { deadline });
  } finally {
    Date.now = realNow;
  }
  assert.equal(sent.length, 100);
  const waiting = db.tables.creator_outreach_recipients.filter((r) => r.status === "active").map((r) => r.next_due_at).sort();
  const reached = new Set(sent.map((e) => e.body.subject));
  assert.ok(reached.has("S59") && reached.has("S40") && !reached.has("S39"), "the longest waiting went first");
  assert.equal(waiting.length, 200);

  answer = () => ({});
  const rest = await processOutreach(db);
  assert.deepEqual([sent.length, rest.sent], [300, 200]);
  assert.ok(db.tables.creator_outreach.every((s) => s.status === "completed"), "a sequence with nobody left is finished");
});

test("reminders reach every open collaboration, the earliest due date first", async () => {
  const lena = creator({ email: "lena@example.com" });
  const on = (days) => new Date(Date.now() + days * DAY).toISOString();
  const collab = (due, name) => row({ creator_id: lena.id, campaign_name: name, status: "active", send_reminders: true, deliverables: [{ id: "d", kind: "reel", status: "pending", due_at: due }] });
  const later = Array.from({ length: 1_200 }, (_, i) => collab(on(30), `Later ${i}`));
  Object.assign(db.tables, { creators: [lena], collaborations: [...later, collab(on(1.5), "Soon"), collab(on(-3), "Late")] });
  const result = await sendDeliverableReminders(db);
  assert.equal(result.sent, 2);
  assert.match(sent[0].body.subject, /Late is overdue/);
  assert.match(sent[1].body.subject, /Soon is due/);
  assert.equal((await sendDeliverableReminders(db)).sent, 0);
});

test("saving a UGC item after asking for rights keeps the request", async () => {
  const lena = creator();
  const item = row({ creator_id: lena.id, title: "Reel", kind: "reel", rights_status: "not_requested", usage_channels: [] });
  Object.assign(db.tables, { creators: [lena], ugc_items: [item] });
  await requestUgcRights(db, { projectId: PROJECT, ugcId: item.id, channels: ["organic"] });
  assert.equal(db.tables.ugc_items[0].rights_status, "requested");
  assert.ok(!("rights_status" in ugcItemToRow({ title: "New title" })));
  await updateUgcItem(item.id, { title: "New title" });
  assert.equal(db.tables.ugc_items[0].rights_status, "requested");
  assert.equal(db.tables.ugc_items[0].metadata.rightsRequest.count, 1);
});

function owed() {
  const lena = creator();
  const link = row({ creator_id: lena.id, code: "LENA" });
  const sale = (patch) => row({ creator_id: lena.id, affiliate_link_id: link.id, status: "approved", payout_id: null, revenue: 100, commission: 10.1, currency: "USD", occurred_at: "2026-11-10T00:00:00Z", ...patch });
  Object.assign(db.tables, {
    creators: [lena],
    affiliate_links: [link],
    affiliate_conversions: [sale(), sale({ commission: 5.2 }), sale({ status: "pending" }), sale({ occurred_at: "2026-12-02T00:00:00Z" })],
    collaborations: [row({ creator_id: lena.id, status: "completed", fee: 200, currency: "USD", payout_id: null, completed_at: "2026-11-20T00:00:00Z" })],
    payouts: [],
  });
  return link;
}

test("a payout counts each line once, however often it's generated", async () => {
  owed();
  const first = await generatePayouts(db, { projectId: PROJECT, period: "2026-11" });
  assert.equal(first.created, 1);
  assert.equal(db.tables.payouts[0].amount, 215.3);
  const second = await generatePayouts(db, { projectId: PROJECT, period: "2026-11" });
  assert.equal(second.created + second.updated, 0);
  assert.equal(db.tables.payouts.length, 1);
});

test("a paid payout can't be cancelled and never gives its lines back", async () => {
  owed();
  await generatePayouts(db, { projectId: PROJECT, period: "2026-11" });
  const { id } = db.tables.payouts[0];
  assert.ok(!(await markPayoutPaid(id, {})), "only an approved payout can be marked paid");
  assert.ok(await approvePayout(id));
  assert.ok(await markPayoutPaid(id, { method: "paypal" }));
  const onPayout = () => db.tables.affiliate_conversions.filter((c) => c.payout_id === id).length;
  assert.equal(onPayout(), 2);
  assert.equal(await cancelPayout(id), false);
  assert.equal(onPayout(), 2);
  assert.equal(db.tables.payouts[0].deleted_at, null);
});

test("cancelling an unpaid payout frees its lines for the next one", async () => {
  owed();
  await generatePayouts(db, { projectId: PROJECT, period: "2026-11" });
  assert.equal(await cancelPayout(db.tables.payouts[0].id), true);
  assert.ok(db.tables.affiliate_conversions.every((c) => c.payout_id === null));
  const again = await generatePayouts(db, { projectId: PROJECT, period: "2026-11" });
  assert.equal(again.total, 215.3);
});

test("rejecting a conversion lowers the link's totals", async () => {
  const link = owed();
  await recomputeLinkRollups(db, [link.id]);
  assert.equal(db.tables.affiliate_links[0].conversions, 4);
  const changed = await setConversionsStatus([db.tables.affiliate_conversions[0].id], "rejected");
  assert.equal(changed.length, 1);
  await recomputeLinkRollups(db, [link.id]);
  assert.equal(db.tables.affiliate_links[0].conversions, 3);
  assert.equal(db.tables.affiliate_links[0].commission_earned, 25.4);
});

test("link totals leave out rejected conversions and links that weren't asked for", () => {
  const totals = linkTotals([{ id: "a", currency: "USD" }, { id: "b", currency: "USD" }], [
    { affiliate_link_id: "a", status: "paid", revenue: "0.1", commission: "0.2" },
    { affiliate_link_id: "a", status: "pending", revenue: 0.2, commission: 0.1 },
    { affiliate_link_id: "a", status: "rejected", revenue: 50, commission: 5 },
    { affiliate_link_id: "z", status: "paid", revenue: 50, commission: 5 },
  ]);
  assert.deepEqual(totals.get("a"), { conversions: 2, revenue: 0.3, commission_earned: 0.3, totals: [{ currency: "USD", revenue: 0.3, commission: 0.3 }] });
  assert.deepEqual(totals.get("b"), { conversions: 0, revenue: 0, commission_earned: 0, totals: [] });
});

test("an order only a browser reported waits for a person and gives way to the store's own record", async () => {
  const link = (code) => row({ code, creator_id: randomUUID(), status: "active", currency: "USD", commission: { kind: "percent", value: 10, holdDays: 7 } });
  const [lena, sam] = [link("LENA"), link("SAM")];
  const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
  const event = (patch) => row({ name: "order_completed", contact_id: null, anonymous_id: null, currency: "USD", occurred_at: ago(20), created_at: ago(20), ...patch });
  db.unique = { affiliate_conversions: ["project_id", "order_external_id"] };
  db.tables.affiliate_links = [lena, sam];
  db.tables.tracked_events = [
    event({ source: "web", revenue: 500, properties: { affiliateCode: "SAM", order_id: "1001" } }),
    event({ source: "web", revenue: 90, properties: { affiliateCode: "SAM", order_id: "1002" } }),
    event({ source: "commerce", revenue: 50, properties: { affiliateCode: "LENA", order_id: "1003" }, created_at: ago(19) }),
    event({ source: "web", name: "order_refunded", properties: { order_id: "1003" }, created_at: ago(18) }),
  ];
  const find = (order) => db.tables.affiliate_conversions.find((c) => c.order_external_id === order);

  await sweepAffiliateAttribution(db);
  assert.equal(find("1001").status, "pending"); // Past the hold period, but nobody confirmed the order.
  assert.equal(find("1003").status, "approved"); // The refund sent from a browser changed nothing.

  db.tables.tracked_events.push(event({ source: "commerce", revenue: 80, properties: { affiliateCode: "LENA", order_id: "1001" }, created_at: ago(1) }));
  await sweepAffiliateAttribution(db);
  assert.equal(find("1001").affiliate_link_id, lena.id);
  assert.equal(find("1001").commission, 8);
  assert.equal(find("1001").status, "approved");
  assert.equal(find("1002").status, "pending");
  assert.equal(db.tables.affiliate_links.find((l) => l.id === sam.id).revenue, 90);
  assert.equal(db.tables.affiliate_links.find((l) => l.id === lena.id).revenue, 130);
});

test("an order is matched to the visitor's last click", async () => {
  const link = row({ code: "LENA", creator_id: randomUUID(), status: "active", currency: "USD", attribution_window_days: 30, commission: { kind: "percent", value: 10 } });
  const at = (days) => new Date(Date.now() - days * DAY).toISOString();
  const visitor = 'v"1\\x';
  db.tables.affiliate_links = [link];
  db.tables.tracked_events = [
    row({ name: "affiliate_click", source: "web", anonymous_id: visitor, contact_id: null, properties: { linkId: link.id }, occurred_at: at(3), created_at: at(3) }),
    row({ name: "order_completed", source: "commerce", anonymous_id: visitor, contact_id: null, revenue: 40, properties: { order_id: "7" }, occurred_at: at(1), created_at: at(1) }),
    row({ name: "order_completed", source: "commerce", anonymous_id: "someone-else", contact_id: null, revenue: 40, properties: { order_id: "8" }, occurred_at: at(1), created_at: at(1) }),
  ];
  assert.equal((await sweepAffiliateAttribution(db)).attributed, 1);
  assert.equal(db.tables.affiliate_conversions[0].attributed_via, "click");
});

test("the page a link opens carries the click that was counted", async () => {
  const link = row({ code: "LENA", name: "Spring", destination_url: "https://shop.example/new?utm_source=own", attribution_window_days: 14, creator_id: randomUUID() });
  const clickId = newClickId();
  const destination = affiliateDestination(link, clickId);
  const params = Object.fromEntries(new URL(destination).searchParams);
  assert.deepEqual(params, { utm_source: "own", utm_medium: "affiliate", utm_campaign: "spring", utm_content: "LENA", gc_ref: "LENA", gc_click: clickId, gc_days: "14" });
  await recordAffiliateClick(db, { link, request: new Request("https://app.test/a/LENA", { headers: { "user-agent": "Mozilla/5.0" } }), destination, clickId });
  assert.equal(db.tables.tracked_events[0].anonymous_id, clickId);
});

test("affiliate link rules", () => {
  assert.equal(normalizeDestination("shop.com/new"), "https://shop.com/new");
  assert.equal(normalizeDestination("javascript:alert(1)"), "");
  assert.equal(normalizeDestination("nope"), "");
  assert.equal(suggestCode("Lena Ortiz", 15), "LENA15");
  assert.equal(couponLabel({ kind: "percent", value: 15 }), "15% off");
  const draft = { creatorId: "c", code: "LENA15", destinationUrl: "shop.com", commission: { kind: "percent", value: 10 }, attributionWindowDays: 30 };
  assert.equal(linkIssue(draft), null);
  assert.match(linkIssue({ ...draft, commission: { kind: "percent", value: 120 } }), /100%/);
  assert.match(linkIssue({ ...draft, code: "a b" }), /code/);
});

test("a payout export can't run as a spreadsheet formula", () => {
  const csv = payoutsCsv([{ id: "p", creator_id: "c", period: "2026-11", currency: "USD", amount: 5, status: "paid", reference: "=HYPERLINK(1)" }], new Map([["c", { name: "@Lena" }]]));
  assert.match(csv, /'@Lena/);
  assert.match(csv, /'=HYPERLINK/);
});
