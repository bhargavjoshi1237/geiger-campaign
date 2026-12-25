import test from "node:test"; import assert from "node:assert/strict";
import { bestTimes, nextOccurrence } from "@/lib/social/best_time";
import { fromLocalInput, monthOf, monthWeeks, toLocalInput } from "@/lib/workspace/zoned_days";
test("the next slot is in the zone", () => {
  const now = Date.parse("2026-12-24T10:00:00Z"); // Thursday 15:30 in Kolkata
  assert.equal(nextOccurrence(4, 15, now, "Asia/Kolkata").toISOString(), "2026-12-31T09:30:00.000Z");
  assert.equal(nextOccurrence(4, 16, now, "Asia/Kolkata").toISOString(), "2026-12-24T10:30:00.000Z");
  assert.equal(nextOccurrence(0, 9, now, "America/New_York").toISOString(), "2026-12-27T14:00:00.000Z");
});
test("posts are counted on the zone's day", () => {
  const t = Array.from({ length: 5 }, () => ({ publishedAt: "2026-12-05T20:00:00Z", metrics: { likes: 3 } })); // Saturday UTC, Sunday 01:30 in Kolkata
  assert.equal(bestTimes(t, { timeZone: "Asia/Kolkata" }).slots[0].label, "Sunday 1am");
});
test("form values survive the summer-time change", () => {
  for (const v of ["2027-03-28T09:00", "2027-07-01T00:15", "2026-10-25T23:59"]) assert.equal(toLocalInput(fromLocalInput(v, "Europe/Lisbon"), "Europe/Lisbon"), v);
  assert.deepEqual(monthOf("2026-12-01", 1), { year: 2027, index: 0 }); assert.deepEqual(monthOf("2027-01-01", -1), { year: 2026, index: 11 });
  assert.equal(monthWeeks(2027, 1).flat().filter(Boolean).length, 28);
});
