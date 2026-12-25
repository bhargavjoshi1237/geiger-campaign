import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { accept, mail, memoryDb, refuse, resetMail, stamp } from "../../campaigns/__tests__/harness.mjs";

const { dueKey, run } = await import("@/lib/reporting/worker");
const { loadServerSources } = await import("@/lib/reporting/server_sources");

beforeEach(resetMail);

const daily = (extra = {}) => ({ frequency: "daily", hour: 9, weekday: 0, day: 1, timezone: "UTC", recipients: ["a@example.com", "b@example.com"], ...extra });
const at = (value) => new Date(value);

function setup(schedule = daily()) {
  const memory = memoryDb({ reports: [stamp({ id: "r1", name: "Opens", description: "", definition: {}, schedule, last_run_at: null })] });
  return { report: () => memory.table("reports")[0], tick: (now) => run({ db: memory.db, now: at(now), deadline: Date.now() + 30_000 }) };
}

test("a due report reaches each recipient once per period", async () => {
  const s = setup();
  assert.equal((await s.tick("2027-01-15T08:30:00Z")).due, 0);
  assert.equal((await s.tick("2027-01-15T09:40:00Z")).delivered, 2);
  assert.deepEqual(mail.sent.map((m) => m.to).sort(), ["a@example.com", "b@example.com"]);
  assert.equal((await s.tick("2027-01-15T10:20:00Z")).due, 0);
  assert.equal((await s.tick("2027-01-16T09:20:00Z")).delivered, 2);
});

test("after a temporary failure only the people still missing it get it", async () => {
  const s = setup();
  mail.respond = (body) => ([body.to].flat()[0] === "b@example.com" ? refuse(429, "Too many requests")() : accept());
  assert.deepEqual([(await s.tick("2027-01-15T09:40:00Z")).failed, mail.sent.length], [1, 1]);
  mail.respond = accept;
  assert.equal((await s.tick("2027-01-15T10:40:00Z")).delivered, 1);
  assert.deepEqual(mail.sent.map((m) => m.to), ["a@example.com", "b@example.com"]);
});

test("a report whose schedule can't be read doesn't keep the others back", async () => {
  const odd = stamp({ id: "r0", name: "Odd", description: "", definition: {}, schedule: daily({ hour: { toString: null, valueOf: null } }), last_run_at: null });
  const good = stamp({ id: "r1", name: "Opens", description: "", definition: {}, schedule: daily(), last_run_at: null });
  const { db } = memoryDb({ reports: [odd, good] });
  assert.equal((await run({ db, now: at("2027-01-15T09:40:00Z"), deadline: Date.now() + 30_000 })).delivered, 2);
});

test("an emailed report says when it couldn't load everything", async () => {
  const contact = (i) => stamp({ id: `c${String(i).padStart(6, "0")}`, email: `p${i}@example.com`, status: "subscribed", tags: [], attributes: {} });
  for (const [count, expected] of [[10, false], [30_000, true]]) {
    resetMail();
    const report = stamp({ id: "r1", name: "Contacts", description: "", definition: { source: "contacts", metrics: ["contacts"], range: "30d" }, schedule: daily(), last_run_at: null });
    const { db } = memoryDb({ reports: [report], contacts: Array.from({ length: count }, (_, i) => contact(i)) });
    await run({ db, now: at("2027-01-15T09:40:00Z"), deadline: Date.now() + 30_000 });
    assert.equal(mail.sent.length, 2);
    assert.equal(/most recent 30,000 records/.test(mail.sent[0].html), expected);
  }
});

test("a late-evening report still goes out when no tick came before midnight", () => {
  const schedule = daily({ hour: 23, timezone: "Asia/Kolkata" });
  // 17:05 UTC is 22:35 in Kolkata, and the next tick at 18:50 UTC is already 00:20.
  assert.equal(dueKey(schedule, "D:2027-01-14", at("2027-01-15T17:05:00Z")), null);
  assert.equal(dueKey(schedule, "D:2027-01-14", at("2027-01-15T18:50:00Z")), "D:2027-01-15");
  assert.equal(dueKey(schedule, "D:2027-01-14", at("2027-01-15T20:10:00Z")), "D:2027-01-15");
  assert.equal(dueKey(schedule, "D:2027-01-15", at("2027-01-15T20:10:00Z")), null);
  // Only just saved: nothing to catch up on.
  assert.equal(dueKey(schedule, null, at("2027-01-15T20:10:00Z")), null);
});

test("a weekly report more than a day late waits for next week", () => {
  const monday = daily({ frequency: "weekly", weekday: 0 });
  assert.equal(dueKey(monday, null, at("2027-01-18T10:00:00Z")), "W:2027-01-18");
  assert.equal(dueKey(monday, null, at("2027-01-21T10:00:00Z")), null);
});

test("reports count sales after refunds, and nothing for cancelled orders", async () => {
  const placed_at = "2027-01-10T10:00:00Z";
  const order = (id, status, refunded_amount = 0) => stamp({ id, project_id: "p1", status, total: 100, refunded_amount, placed_at });
  const sale = (id) => stamp({ id: `e-${id}`, project_id: "p1", name: "order_completed", revenue: 100, currency: "USD", properties: { order_id: id }, occurred_at: placed_at });
  const { db } = memoryDb({
    orders: [order("o1", "paid"), order("o2", "partially_refunded", 40), order("o3", "cancelled"), order("o4", "refunded", 100)].map((o) => ({ ...o, project_id: "p1" })),
    tracked_events: ["o1", "o2", "o3", "o4"].map(sale).map((e) => ({ ...e, project_id: "p1" })),
  });
  const { events } = await loadServerSources(db, "p1", { since: "2027-01-01T00:00:00Z", needsContacts: false });
  assert.deepEqual(events.map((e) => e.revenue).sort((a, b) => a - b), [0, 0, 60, 100]);
});
