import assert from "node:assert/strict";
import { test } from "node:test";

import { KEY_MEMORY_MS, MAX_ATTEMPTS, STALE_QUEUED_MS, classifyEmailFailure, providerKey, retryDecision, reusePlan } from "@/lib/messaging/retry";

const now = Date.parse("2027-01-15T12:00:00Z");
const ago = (ms) => new Date(now - ms).toISOString();

test("a temporary failure is retried a few times, waiting longer each time", () => {
  const next = (attempts) => retryDecision({ channel: "sms", error: "HTTP 429 rate limit", attempts, now });
  assert.equal(next(1).retry, true);
  assert.ok(next(2).delayMs > next(1).delayMs);
  assert.equal(next(MAX_ATTEMPTS).retry, false);
});

test("a permanent failure is retried only when a person asks", () => {
  const failure = { channel: "email", error: "Invalid `to` field.", attempts: 1, now };
  assert.equal(retryDecision(failure).retry, false);
  assert.deepEqual(retryDecision({ ...failure, attempts: 9, manual: true }), { retry: true, delayMs: 0, sameKey: false });
});

test("an unknown outcome is resent only by email, with the same key, while the provider remembers it", () => {
  const unknown = { uncertain: true, attempts: 1, firstAttemptAt: ago(60_000), now };
  assert.deepEqual(retryDecision({ ...unknown, channel: "email" }), { retry: true, delayMs: 60_000, sameKey: true });
  assert.equal(retryDecision({ ...unknown, channel: "sms" }).retry, false);
  assert.equal(retryDecision({ ...unknown, channel: "sms", manual: true }).retry, false);
  assert.equal(retryDecision({ ...unknown, channel: "email", firstAttemptAt: ago(KEY_MEMORY_MS + 1), manual: true }).retry, false);
});

test("email answers are read as temporary, unknown or final", () => {
  assert.deepEqual(classifyEmailFailure({ status: 429, error: "Too many requests" }), { uncertain: false, temporary: true });
  assert.deepEqual(classifyEmailFailure({ status: 502, error: "HTTP 502" }), { uncertain: true, temporary: false });
  assert.deepEqual(classifyEmailFailure({ status: 422, error: "Invalid `to` field." }), { uncertain: false, temporary: false });
});

test("a delivery that went out is never sent again", () => {
  for (const status of ["sent", "delivered", "opened", "clicked", "bounced"]) {
    assert.equal(reusePlan({ status, metadata: {} }, { channel: "email", mode: "manual", now }), null);
  }
  const queued = { status: "queued", metadata: {}, created_at: ago(1000), updated_at: ago(1000) };
  assert.equal(reusePlan(queued, { channel: "email", mode: "manual", now }), null);
  const stale = { ...queued, created_at: ago(STALE_QUEUED_MS + 1), updated_at: ago(STALE_QUEUED_MS + 1) };
  assert.equal(reusePlan(stale, { channel: "email", mode: "auto", now }).keyVersion, 0);
  assert.equal(reusePlan(stale, { channel: "sms", mode: "auto", now }), null);
});

test("a definite failure is retried under a new provider key", () => {
  const failed = { status: "failed", error: "Invalid `to` field.", metadata: { attempts: 1 }, created_at: ago(60_000), updated_at: ago(60_000) };
  assert.equal(reusePlan(failed, { channel: "email", mode: null, now }), null);
  const plan = reusePlan(failed, { channel: "email", mode: "manual", now });
  assert.equal(plan.keyVersion, 1);
  assert.equal(providerKey("campaign:1:2", plan.keyVersion), "campaign:1:2:r1");
  assert.equal(providerKey("campaign:1:2", 0), "campaign:1:2");
});
