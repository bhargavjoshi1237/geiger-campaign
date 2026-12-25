import assert from "node:assert/strict";
import { test } from "node:test";

import { getDailySendCap, plansCapToday, remainingToday } from "@/lib/deliverability/warmup";
import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

const now = new Date("2027-01-15T12:00:00Z");
const schedule = [{ day: 1, cap: 100 }, { day: 2, cap: 200 }];
const plan = (extra = {}) => ({ project_id: "p1", channel: "email", status: "active", paused_at: null, start_date: "2027-01-15", schedule, connection_id: null, deleted_at: null, ...extra });

test("today's sends are taken off the limit once", () => {
  assert.equal(remainingToday(100, 30), 70);
  assert.equal(remainingToday(100, 140), 0);
  assert.equal(remainingToday(null, 30), null);
});

test("active plans add up, and a number's own limit wins when lower", () => {
  assert.equal(plansCapToday([], { now }), null);
  assert.equal(plansCapToday([plan()], { now }), 100);
  assert.equal(plansCapToday([plan({ start_date: "2027-01-14" }), plan()], { now }), 300);
  assert.equal(plansCapToday([plan({ connection_id: "n1" }), plan({ connection_id: "n2" })], { now, limits: new Map([["n1", 40]]) }), 140);
  assert.equal(plansCapToday([plan({ status: "paused" })], { now }), null);
});

test("the daily limit counts what already went out today, and nothing else", async () => {
  const delivery = (id, extra = {}) => ({ id, project_id: "p1", channel: "email", status: "sent", created_at: "2027-01-15T08:00:00.000Z", ...extra });
  const getDb = createMemoryDb(() => ({
    warmup_plans: [{ id: "w1", ...plan() }],
    deliveries: [delivery("1"), delivery("2"), delivery("3", { status: "failed" }), delivery("4", { created_at: "2027-01-14T23:00:00.000Z" }), delivery("5", { channel: "sms" })],
  }));
  const db = createMemoryClient({ getDb, user: { id: "u1" } });
  assert.equal(await getDailySendCap(db, "p1", { now }), 98);
  assert.equal(await getDailySendCap(db, "p2", { now }), null);
});
