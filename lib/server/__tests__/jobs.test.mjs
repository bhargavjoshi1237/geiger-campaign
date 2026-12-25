// The scheduler's run order. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/server/__tests__/jobs.test.mjs
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";

// Plain Node can't find next/server without its extension.
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, next) => next(s === "next/server" ? "next/server.js" : s, c);')}`);
const { REPEATING, jobsAt } = await import("@/lib/server/jobs");

const HOUR = 3_600_000;
const START = Date.parse("2026-12-25T00:10:00Z");
const BUDGET = 270_000;

test("every run holds every job once, sending first", () => {
  const all = jobsAt(START).map((j) => j.job.name).sort();
  for (let h = 0; h < 48; h++) {
    const jobs = jobsAt(START + h * HOUR);
    assert.deepEqual(jobs.map((j) => j.job.name).sort(), all);
    assert.deepEqual(jobs.slice(0, REPEATING.length).map((j) => j.job.name), ["commerce", "campaigns", "automations", "webhooks"]);
  }
});

test("every job gets its full time at least every third hour, however busy the others are", () => {
  const last = new Map();
  for (let h = 0; h < 48; h++) {
    let used = 0;
    // The worst case: every job uses all the time it may take.
    for (const { job, share } of jobsAt(START + h * HOUR)) {
      if (used + share <= BUDGET) last.set(job.name, h);
      used += share;
      assert.ok(h - (last.get(job.name) ?? -1) <= 3, `${job.name} waited since hour ${last.get(job.name)} at hour ${h}`);
    }
  }
});
