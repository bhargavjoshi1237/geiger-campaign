import assert from "node:assert/strict";
import { test } from "node:test";

import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";
import { channelSettings, decideSend, matchSmsKeyword, quietEndsAt, sendDecision } from "@/lib/channels/policy";
import { marketingDecision, nextAllowedTime } from "@/lib/messaging/marketing_policy";

const NIGHT = { quietHours: { enabled: true, start: "21:00", end: "08:00", timezone: "UTC" } };
const DAY = { quietHours: { enabled: true, start: "12:00", end: "13:30", timezone: "UTC" } };
const CAP = { frequencyCap: { enabled: true, max: 2, days: 7 } };
const at = (value) => new Date(value);

const connection = (settings) => ({ id: "conn", project_id: "p1", channel: "sms", status: "connected", deleted_at: null, created_at: "2027-01-01T00:00:00Z", metadata: { settings } });
const delivery = (extra = {}) => ({ id: crypto.randomUUID(), project_id: "p1", channel: "sms", contact_id: "c1", source_type: "campaign", status: "sent", deleted_at: null, created_at: "2027-01-14T10:00:00Z", ...extra });

function database({ settings, deliveries = [], timezone = null }) {
  const tables = {
    channel_connections: settings ? [connection(settings)] : [],
    contacts: [{ id: "c1", project_id: "p1", timezone, deleted_at: null }],
    deliveries,
  };
  return createMemoryClient({ getDb: createMemoryDb(() => tables), user: { id: "u1" } });
}

const decide = (db, extra = {}) => sendDecision(db, { projectId: "p1", channel: "sms", contactId: "c1", at: "2027-01-15T12:00:00Z", ...extra });

test("a quiet window that crosses midnight ends in the morning", () => {
  assert.equal(quietEndsAt(NIGHT, at("2027-01-15T22:30:00Z")).toISOString(), "2027-01-16T08:00:00.000Z");
  assert.equal(quietEndsAt(NIGHT, at("2027-01-16T07:59:20Z")).toISOString(), "2027-01-16T08:00:00.000Z");
  assert.equal(quietEndsAt(NIGHT, at("2027-01-16T08:00:00Z")), null);
  assert.equal(quietEndsAt(DAY, at("2027-01-15T12:00:00Z")).toISOString(), "2027-01-15T13:30:00.000Z");
});

test("quiet hours follow the contact's clock, and an unknown zone falls back to the channel's", () => {
  assert.equal(quietEndsAt(NIGHT, at("2027-01-15T12:00:00Z"), "Asia/Tokyo").toISOString(), "2027-01-15T23:00:00.000Z");
  assert.equal(quietEndsAt(NIGHT, at("2027-01-15T12:00:00Z"), "Not/AZone"), null);
});

test("quiet hours hold a message before the cap can drop it", () => {
  const settings = { ...NIGHT, ...CAP };
  assert.equal(decideSend({ settings, sentCount: 5, at: at("2027-01-15T23:00:00Z") }).action, "later");
  assert.equal(decideSend({ settings, sentCount: 5, at: at("2027-01-15T12:00:00Z") }).action, "skip");
  assert.equal(decideSend({ settings, sentCount: 1, at: at("2027-01-15T12:00:00Z") }).action, "send");
});

test("without rules or without a connected channel everything goes out", async () => {
  assert.deepEqual(await decide(database({ settings: {} })), { action: "send" });
  assert.deepEqual(await decide(database({})), { action: "send" });
});

test("the cap counts marketing messages that went out, inside the window", async () => {
  const ignored = [
    delivery({ status: "failed" }),
    delivery({ status: "not_sent" }),
    delivery({ source_type: "transactional" }),
    delivery({ channel: "email" }),
    delivery({ contact_id: "someone else" }),
    delivery({ created_at: "2027-01-01T10:00:00Z" }),
  ];
  assert.equal((await decide(database({ settings: CAP, deliveries: [delivery(), ...ignored] }))).action, "send");
  const full = await decide(database({ settings: CAP, deliveries: [delivery(), delivery({ source_type: "automation" })] }));
  assert.deepEqual(full, { action: "skip", reason: "Channel cap reached: 2 messages in 7 days." });
});

test("the contact's own time zone is looked up", async () => {
  const held = await decide(database({ settings: NIGHT, timezone: "Asia/Tokyo" }));
  assert.equal(held.action, "later");
  assert.equal(held.at, "2027-01-15T23:00:00.000Z");
});

test("inbox replies, tests and transactional messages ignore the rules", async () => {
  const db = database({ settings: { ...NIGHT, ...CAP }, deliveries: [delivery(), delivery()] });
  for (const source of ["inbox", "test", "transactional"]) assert.deepEqual(await decide(db, { source, at: "2027-01-15T23:00:00Z" }), { action: "send" });
});

test("only a message that is exactly the keyword counts as one", () => {
  const settings = channelSettings(null, "sms");
  assert.equal(matchSmsKeyword(" Stop. ", settings), "opt_out");
  assert.equal(matchSmsKeyword("yes", settings), "opt_in");
  assert.equal(matchSmsKeyword("please stop by tomorrow", settings), null);
});

test("a channel's quiet hours use the workspace's zone when the contact's isn't known", async () => {
  const rules = { channel: channelSettings({ metadata: { settings: { ...NIGHT, ...CAP } } }, "email"), quietHours: null, weeklyCap: 0, zone: "America/New_York" };
  // 01:48 UTC is 20:48 in New York, before the window; 03:00 UTC is 22:00 there.
  assert.equal(nextAllowedTime(at("2027-01-15T01:48:00Z"), rules).toISOString(), "2027-01-15T01:48:00.000Z");
  assert.equal(nextAllowedTime(at("2027-01-15T03:00:00Z"), rules).toISOString(), "2027-01-15T13:00:00.000Z");
  assert.equal(nextAllowedTime(at("2027-01-15T03:00:00Z"), rules, "Asia/Tokyo").toISOString(), "2027-01-15T03:00:00.000Z");
  assert.equal(nextAllowedTime(at("2027-01-15T03:00:00Z"), rules, "Not/AZone").toISOString(), "2027-01-15T13:00:00.000Z");
  const send = (when, contact = { id: "c1", timezone: null }) => marketingDecision(database({}), { rules, projectId: "p1", channel: "email", contact, at: when });
  assert.equal((await send("2027-01-15T01:48:00Z")).action, "send");
  assert.equal((await send("2027-01-15T03:00:00Z")).action, "later");
});
