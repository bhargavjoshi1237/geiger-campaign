import assert from "node:assert/strict";
import test from "node:test";
import { dueState, fromLocalInput, toLocalInput, totalsByCurrency } from "../format.js";

test("deal values in different currencies stay apart, the workspace's own first", () => {
  const deals = [{ value: 100, currency: "USD" }, { value: 50, currency: "USD" }, { value: 20, currency: "EUR" }, { value: 5 }];
  assert.deepEqual(totalsByCurrency(deals, (d) => d.value, "EUR"), [
    { currency: "EUR", total: 25, count: 2 },
    { currency: "USD", total: 150, count: 2 },
  ]);
});

test("a due date is overdue by the workspace's calendar, not the browser's", () => {
  const due = "2026-03-10T23:30:00Z";
  const now = Date.parse("2026-03-11T01:00:00Z");
  assert.equal(dueState(due, now, "UTC"), "overdue");
  assert.equal(dueState(due, now, "Asia/Kolkata"), "today");
  assert.equal(dueState(due, now, "America/New_York"), "today");
  assert.equal(dueState(null, now, "UTC"), "none");
});

test("a typed time means that time in the workspace, across a clock change", () => {
  assert.equal(fromLocalInput("2026-07-01T09:00", "Europe/Berlin"), "2026-07-01T07:00:00.000Z");
  assert.equal(fromLocalInput("2026-12-01T09:00", "Europe/Berlin"), "2026-12-01T08:00:00.000Z");
  for (const zone of ["UTC", "Asia/Kolkata", "America/Los_Angeles"]) assert.equal(toLocalInput(fromLocalInput("2026-10-25T14:05", zone), zone), "2026-10-25T14:05");
  assert.equal(fromLocalInput("", "UTC"), null);
});
