import assert from "node:assert/strict";
import { test } from "node:test";

import { applyQuietHours } from "@/lib/campaigns/send_time";
import { defaultStrategy, isMissed, isStalled, missedReason, preparesAt, recipientDueAt, resolveStrategy, timezoneSpan } from "@/lib/campaigns/schedule_rules";

const HOUR = 3_600_000;
const at = (value) => Date.parse(value);
const dated = resolveStrategy({ mode: "timezone", date: "2027-01-15", localTime: "09:00" });
const due = (timezone, options = {}) => recipientDueAt({ id: "c1", timezone }, { plan: dated, start: new Date("2027-01-14T19:00:00Z"), ...options }).toISOString();

test("a dated time-zone send reaches everyone on that date, at that local time", () => {
  assert.equal(due("Pacific/Kiritimati"), "2027-01-14T19:00:00.000Z");
  assert.equal(due("Asia/Tokyo"), "2027-01-15T00:00:00.000Z");
  assert.equal(due("Europe/London"), "2027-01-15T09:00:00.000Z");
  assert.equal(due("America/Los_Angeles"), "2027-01-15T17:00:00.000Z");
});

test("a contact without a time zone uses the fallback, then the workspace zone", () => {
  assert.equal(due(null, { workspaceZone: "America/New_York" }), "2027-01-15T14:00:00.000Z");
  const plan = resolveStrategy({ mode: "timezone", date: "2027-01-15", localTime: "09:00", fallbackTimezone: "Europe/Paris" });
  const start = new Date("2027-01-14T19:00:00Z");
  assert.equal(recipientDueAt({ id: "c1", timezone: "Nowhere/Bad" }, { plan, start, workspaceZone: "America/New_York" }).toISOString(), "2027-01-15T08:00:00.000Z");
});

test("a time-zone send without a date goes out at the next local time", () => {
  const plan = resolveStrategy({ mode: "timezone", localTime: "09:00" });
  const next = recipientDueAt({ id: "c1", timezone: "Europe/London" }, { plan, start: new Date("2027-01-15T10:00:00Z") });
  assert.equal(next.toISOString(), "2027-01-16T09:00:00.000Z");
});

test("the send is prepared when the first zone on Earth gets there", () => {
  const span = timezoneSpan(dated);
  assert.equal(new Date(span.first).toISOString(), "2027-01-14T19:00:00.000Z");
  assert.equal(new Date(span.last).toISOString(), "2027-01-15T21:00:00.000Z");
  assert.equal(preparesAt(dated, "2030-01-01T00:00:00Z", "UTC"), span.first);
  assert.equal(preparesAt(resolveStrategy({ mode: "scheduled" }), "2027-01-15T09:30:00Z", "UTC"), at("2027-01-15T09:30:00Z"));
});

test("a date that doesn't exist counts as no date", () => {
  assert.equal(resolveStrategy({ mode: "timezone", date: "2027-02-30" }).date, null);
  assert.equal(timezoneSpan({ mode: "timezone", date: "tomorrow" }), null);
});

test("'Optimize by default' applies only until someone picks a timing", () => {
  const on = { enabled: true, strategy: "optimized", windowHours: 12, localTime: "09:00", fallbackHour: 10, minOpens: 2 };
  assert.equal(resolveStrategy({}, null, on).mode, "optimized");
  assert.equal(resolveStrategy({ mode: "now" }, null, on).mode, "now");
  assert.equal(resolveStrategy({}, null, { ...on, enabled: false }).mode, "now");
  assert.deepEqual(defaultStrategy(on), { mode: "optimized", windowStart: null, windowHours: 12 });
  assert.equal(defaultStrategy({ ...on, strategy: "timezone" }).mode, "timezone");
  assert.deepEqual(defaultStrategy({ ...on, enabled: false }), {});
  assert.deepEqual(defaultStrategy(null), {});
});

test("a campaign more than 24 hours late is missed, not sent", () => {
  const dueAt = at("2027-01-15T09:00:00Z");
  assert.equal(isMissed(dueAt, dueAt - HOUR), false);
  assert.equal(isMissed(dueAt, dueAt + 24 * HOUR), false);
  assert.equal(isMissed(dueAt, dueAt + 24 * HOUR + 1), true);
  assert.equal(isMissed(NaN), false);
  assert.match(missedReason(dueAt, "Europe/Paris"), /10:00/);
});

test("a send nobody worked on for a day waits for a person", () => {
  const now = at("2027-01-15T12:00:00Z");
  assert.equal(isStalled({ lastWorkedAt: "2027-01-15T10:00:00Z" }, now), false);
  assert.equal(isStalled({ lastWorkedAt: "2027-01-14T11:00:00Z" }, now), true);
  // Held back by the warm-up limit until a few hours ago.
  assert.equal(isStalled({ lastWorkedAt: "2027-01-13T11:00:00Z", throttledUntil: "2027-01-15T00:00:00Z" }, now), false);
  assert.equal(isStalled({ lastWorkedAt: null }, now), false);
});

test("quiet hours move a message to their end, over midnight too", () => {
  const quiet = { start: "21:00", end: "08:00" };
  assert.equal(applyQuietHours("2027-01-15T22:30:00Z", quiet, "UTC").toISOString(), "2027-01-16T08:00:00.000Z");
  assert.equal(applyQuietHours("2027-01-15T12:00:00Z", quiet, "UTC").toISOString(), "2027-01-15T12:00:00.000Z");
  assert.equal(applyQuietHours("2027-01-15T12:00:00Z", { start: "09:00", end: "09:00" }, "UTC").toISOString(), "2027-01-15T12:00:00.000Z");
});
