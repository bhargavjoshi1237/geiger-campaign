// When an approval counts. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/campaigns/__tests__/approval_rules.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { canDecide, evaluateApproval, matchesReview } from "@/lib/campaigns/approval_rules";
import { campaignFingerprint } from "@/lib/campaigns/fingerprint";

const policy = { required: true, minApprovals: 1 };
const campaign = { channel: "email", subject: "Sale", content: { html: "<p>Hi</p>" }, audience: { listIds: ["l1"] }, status: "approved" };
const request = (extra) => ({ status: "approved", fingerprint: campaignFingerprint(campaign), requested_by: "u1", decisions: [], ...extra });
const state = (extra, changes = {}) => evaluateApproval({ policy, campaign: { ...campaign, ...changes }, request: request(extra) });

test("an approval holds only for the campaign that was submitted", () => {
  assert.deepEqual([state({}).state, state({}).approved], ["approved", true]);
  assert.deepEqual([state({}, { subject: "Sale!" }).state, state({}, { subject: "Sale!" }).approved], ["stale", false]);
});

test("a request that doesn't say what it covers approves nothing", () => {
  for (const fingerprint of ["", null, undefined, "deadbeef"]) {
    for (const status of ["approved", "pending"]) assert.deepEqual([state({ fingerprint, status }).state, state({ fingerprint, status }).approved], ["stale", false]);
    assert.equal(matchesReview(request({ fingerprint }), campaign), false);
  }
  assert.equal(matchesReview(request(), campaign), true);
});

test("when a policy names people and roles, either is enough", () => {
  const both = { ...policy, approverIds: ["u2"], approverRoles: ["editor"] };
  const pending = request({ status: "pending" });
  assert.equal(canDecide({ policy: both, request: pending, userId: "u2" }).allowed, true);
  assert.equal(canDecide({ policy: both, request: pending, userId: "u3", roleKeys: ["editor"] }).allowed, true);
  assert.equal(canDecide({ policy: both, request: pending, userId: "u3", roleKeys: ["viewer"] }).allowed, false);
});
