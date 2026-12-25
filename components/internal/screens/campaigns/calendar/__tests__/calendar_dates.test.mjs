import test from "node:test";
import assert from "node:assert/strict";
import { campaignSlot, campaignsByDay, monthWeeks, movedSchedule, startValue, toInput } from "@/components/internal/screens/campaigns/calendar/calendar_dates";

const ZONE = "Asia/Kolkata"; // 5:30 ahead of UTC, so a mix-up of zones moves the day or the minutes.
const local = (value) => new Date(`${value}:00+05:30`).toISOString();

test("a campaign sits on its sent date, else on its planned date", () => {
  assert.equal(toInput(campaignSlot({ sentAt: local("2026-12-03T10:00"), scheduledAt: local("2026-12-02T09:00") }, ZONE), ZONE), "2026-12-03T10:00");
  assert.equal(toInput(campaignSlot({ sendStrategy: { mode: "scheduled" }, scheduledAt: local("2026-12-02T09:00") }, ZONE), ZONE), "2026-12-02T09:00");
  assert.equal(toInput(campaignSlot({ sendStrategy: { mode: "timezone", date: "2026-12-05", localTime: "08:30" }, scheduledAt: local("2026-12-04T12:00") }, ZONE), ZONE), "2026-12-05T08:30");
  assert.equal(campaignSlot({ sendStrategy: { mode: "now" }, scheduledAt: null }, ZONE), null);
});

test("a month is padded to whole weeks", () => {
  const weeks = monthWeeks(2026, 11);
  assert.equal(weeks.flat().filter(Boolean).length, 31);
  assert.equal(weeks[0].indexOf("2026-12-01"), new Date(2026, 11, 1).getDay());
  assert.ok(weeks.every((w) => w.length === 7));
});

test("moving keeps the way the campaign sends", () => {
  assert.deepEqual(movedSchedule({ sendStrategy: { mode: "now" } }, "2026-12-09T09:30", ZONE), { sendStrategy: { mode: "scheduled" }, scheduledAt: local("2026-12-09T09:30") });
  assert.deepEqual(movedSchedule({ sendStrategy: { mode: "timezone", fallbackTimezone: "UTC" } }, "2026-12-09T09:30", ZONE), { sendStrategy: { mode: "timezone", fallbackTimezone: "UTC", date: "2026-12-09", localTime: "09:30" }, scheduledAt: null });
  assert.equal(movedSchedule({ sendStrategy: { mode: "optimized", windowHours: 12 } }, "2026-12-09T09:30", ZONE).sendStrategy.windowStart, local("2026-12-09T09:30"));
});

test("campaigns are grouped by day and sorted by time", () => {
  const at = (v) => ({ id: v, scheduledAt: local(v) });
  const map = campaignsByDay([at("2026-12-09T12:00"), at("2026-12-09T08:00"), { id: "none" }], ZONE);
  assert.deepEqual(map.get("2026-12-09").map((e) => e.campaign.id), ["2026-12-09T08:00", "2026-12-09T12:00"]);
  assert.equal(map.size, 1);
});

test("dropping on a day keeps the campaign's time", () => {
  assert.equal(startValue({ scheduledAt: local("2026-12-02T14:15") }, "2026-12-10", ZONE), "2026-12-10T14:15");
  assert.equal(startValue({}, "2026-12-10", ZONE), "2026-12-10T09:00");
  assert.equal(startValue({}, null, ZONE), "");
});

test("a late evening send sits on the workspace's day, not the UTC one", () => {
  const map = campaignsByDay([{ id: "late", scheduledAt: "2026-12-09T20:00:00.000Z" }], ZONE);
  assert.deepEqual([...map.keys()], ["2026-12-10"]);
});
