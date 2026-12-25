import assert from "node:assert/strict";
import { test } from "node:test";

import { HOUR, PROJECT, iso, memoryDb, people, stamp } from "../../campaigns/__tests__/harness.mjs";

const { projectsToScore, run } = await import("@/lib/audience/worker");

const DAY = 24 * HOUR;
const rule = (extra = {}) => stamp({ id: "s1", trigger: "event", event_name: "purchase", condition: {}, points: 20, frequency: "every", decay_days: 30, active: true, ...extra });
const purchase = (ago) => stamp({ id: "e1", contact_id: "c0", name: "purchase", occurred_at: iso(Date.now() - ago) });
const setup = (rules, events = [purchase(HOUR)]) => memoryDb({ scoring_rules: rules, contacts: people(2), tracked_events: events });

test("the scheduler scores new activity, and old points run out", async () => {
  const s = setup([rule()]);
  await run({ db: s.db });
  const fresh = s.table("contacts")[0].lead_score;
  assert.ok(fresh > 0 && fresh <= 20, `score ${fresh}`);
  assert.equal(s.table("contacts")[1].lead_score, 0);
  await run({ db: s.db, now: new Date(Date.now() + 60 * DAY) });
  assert.equal(s.table("contacts")[0].lead_score, 0);
});

test("turning the last rule off clears the scores", async () => {
  const s = setup([rule({ active: false, updated_at: iso(Date.now() - HOUR) })]);
  s.table("contacts")[0].lead_score = 55;
  await run({ db: s.db });
  assert.equal(s.table("contacts")[0].lead_score, 0);
});

test("projects without live rules are left alone, and the starting project changes every hour", () => {
  const now = Date.parse("2027-01-15T12:00:00Z");
  const old = rule({ active: false, updated_at: "2027-01-01T00:00:00Z" });
  assert.deepEqual(projectsToScore([old], now), []);
  assert.deepEqual(projectsToScore([old, rule()], now), [PROJECT]);
  const two = [rule({ project_id: "a" }), rule({ project_id: "b" })];
  assert.notEqual(projectsToScore(two, now)[0], projectsToScore(two, now + HOUR)[0]);
});
