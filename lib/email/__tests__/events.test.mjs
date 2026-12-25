import assert from "node:assert/strict";
import { test } from "node:test";

import { LIST, PROJECT, memoryDb, people, stamp } from "../../campaigns/__tests__/harness.mjs";

const { applyEmailEvent, parseEmailEvent } = await import("@/lib/email/events");
const { inheritedSender, pickSenderName } = await import("@/lib/email/sender");
const { applyPreferenceChange } = await import("@/lib/campaigns/unsubscribe");
const { signToken } = await import("@/lib/server/tokens");

const delivery = (extra = {}) => stamp({ id: "d0", contact_id: "c0", campaign_id: null, channel: "email", source_type: "campaign", source_id: "k1", to_address: "Person0@example.com", status: "sent", provider_id: "re_1", delivered_at: null, bounced_at: null, opened_at: null, ...extra });
const setup = (row) => memoryDb({ deliveries: [delivery(row)], contacts: people(1), suppressions: [], tracked_events: [], lists: [stamp({ id: LIST, name: "News" })], list_members: [stamp({ id: "m0", list_id: LIST, contact_id: "c0", status: "subscribed" })] });
const event = (type, extra = {}) => parseEmailEvent({ type, providerId: "re_1", messageId: null, at: new Date().toISOString(), bounceType: null, reason: "", ...extra });

test("only known events with an id are accepted", () => {
  assert.equal(parseEmailEvent({ type: "opened", providerId: "re_1" }), null);
  assert.equal(parseEmailEvent({ type: "delivered" }), null);
  assert.equal(parseEmailEvent(null), null);
  assert.ok(Date.parse(event("delivered", { at: "2999-01-01T00:00:00Z" }).at) <= Date.now());
});

test("delivered is saved, but doesn't replace an open", async () => {
  const s = setup();
  assert.equal(await applyEmailEvent(s.db, event("delivered")), true);
  assert.equal(s.table("deliveries")[0].status, "delivered");
  const opened = setup({ status: "opened" });
  await applyEmailEvent(opened.db, event("delivered"));
  assert.equal(opened.table("deliveries")[0].status, "opened");
  assert.ok(opened.table("deliveries")[0].delivered_at);
});

test("a hard bounce blocks the address, once even when it arrives twice", async () => {
  const s = setup();
  await applyEmailEvent(s.db, event("bounced", { bounceType: "hard", reason: "No such user" }));
  await applyEmailEvent(s.db, event("bounced", { bounceType: "hard", reason: "No such user" }));
  assert.equal(s.table("deliveries")[0].status, "bounced");
  assert.equal(s.table("contacts")[0].status, "bounced");
  assert.deepEqual([s.table("suppressions")[0].value, s.table("suppressions")[0].reason], ["person0@example.com", "hard_bounce"]);
  assert.equal(s.table("tracked_events").filter((e) => e.name === "email_bounced").length, 1);
});

test("a soft bounce is recorded without blocking the address", async () => {
  const s = setup();
  await applyEmailEvent(s.db, event("bounced", { bounceType: "soft", reason: "Mailbox full" }));
  assert.equal(s.table("deliveries")[0].status, "bounced");
  assert.equal(s.table("contacts")[0].status, "subscribed");
  assert.equal(s.table("suppressions").length, 0);
});

test("a complaint blocks the address", async () => {
  const s = setup();
  await applyEmailEvent(s.db, event("complained"));
  assert.equal(s.table("deliveries")[0].status, "complained");
  assert.equal(s.table("contacts")[0].status, "complained");
  assert.equal(s.table("suppressions")[0].reason, "complaint");
});

test("an event for mail that isn't ours is left alone", async () => {
  const s = setup();
  assert.equal(await applyEmailEvent(s.db, event("delivered", { providerId: "re_other" }), { waitMs: 0 }), false);
});

test("the signed link alone unsubscribes, and a changed one doesn't", async () => {
  const s = setup();
  const token = signToken({ k: "unsub", p: PROJECT, c: "c0", d: "d0" });
  assert.equal((await applyPreferenceChange(s.db, `${token}x`, { method: "one_click" })).status, "invalid");
  assert.equal(s.table("contacts")[0].status, "subscribed");
  assert.equal((await applyPreferenceChange(s.db, token, { method: "one_click" })).status, "unsubscribed");
  assert.equal(s.table("contacts")[0].status, "unsubscribed");
  assert.equal(s.table("list_members")[0].status, "unsubscribed");
  assert.equal(s.table("contact_consents")[0].status, "opted_out");
});

test("sender name: campaign, then email channel default, then branding, then the workspace", () => {
  const settings = { sending: { fromName: "Brand" } };
  const brand = { companyName: "Workspace" };
  assert.equal(inheritedSender({ settings, sender: { fromName: "Channel" }, brand }).name, "Channel");
  assert.equal(inheritedSender({ settings, sender: { fromName: "" }, brand }).name, "Brand");
  assert.equal(inheritedSender({ settings: {}, brand }).name, "Workspace");
  assert.equal(pickSenderName("Campaign", "Channel"), "Campaign");
});
