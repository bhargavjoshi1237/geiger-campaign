import assert from "node:assert/strict";
import { test } from "node:test";

import { workspaceFormatters } from "@/lib/settings/locale";
import { MIN_DAYS, cutoffFor, run } from "@/lib/settings/worker";

const NOW = new Date("2026-03-31T10:00:00Z");

test("retention cutoffs follow the calendar and never reach the last 30 days", () => {
  assert.equal(cutoffFor(NOW, 6), "2025-09-30T10:00:00.000Z");
  assert.equal(cutoffFor(NOW, 12), "2025-03-31T10:00:00.000Z");
  // One month back is 28 February, 31 days ago: older than the floor, so it stands.
  assert.equal(cutoffFor(NOW, 1), "2026-02-28T10:00:00.000Z");
  // One month back from 1 March is 28 days, so the 30-day floor wins.
  const march = new Date("2026-03-01T00:00:00Z");
  assert.equal((march - new Date(cutoffFor(march, 1))) / 86_400_000, MIN_DAYS);
  for (const off of [null, undefined, 0, -3, 1.5, NaN]) assert.equal(cutoffFor(NOW, off), null);
});

// A tiny stand-in for the query builder: enough of it to run the worker against rows in memory.
function fakeDb(tables) {
  const updates = [];
  const from = (table) => {
    const tests = [];
    let patch = null;
    let window = [0, Infinity];
    const q = {
      select: () => q,
      order: () => q,
      update: (value) => ((patch = value), q),
      eq: (c, v) => (tests.push((r) => r[c] === v), q),
      neq: (c, v) => (tests.push((r) => r[c] !== v), q),
      is: (c, v) => (tests.push((r) => (r[c] ?? null) === v), q),
      not: () => (tests.push((r) => r.advanced?.retentionMonths != null), q),
      lt: (c, v) => (tests.push((r) => r[c] < v), q),
      in: (c, list) => (tests.push((r) => list.includes(r[c])), q),
      limit: (n) => ((window = [0, n]), q),
      range: (a, b) => ((window = [a, b + 1]), q),
      then: (resolve) => {
        const rows = tables[table].filter((r) => tests.every((t) => t(r))).slice(...window);
        if (patch) {
          for (const row of rows) Object.assign(row, patch);
          updates.push({ table, ids: rows.map((r) => r.id) });
        }
        resolve({ data: rows, error: null });
      },
    };
    return q;
  };
  return { db: { from }, updates };
}

test("the worker retires only old, finished activity in projects that turned retention on", async () => {
  const old = "2024-01-01T00:00:00.000Z";
  const recent = "2026-03-20T00:00:00.000Z";
  const { db, updates } = fakeDb({
    workspace_settings: [
      { project_id: "on", advanced: { retentionMonths: 6 } },
      { project_id: "off", advanced: { retentionMonths: null } },
    ],
    deliveries: [
      ...Array.from({ length: 450 }, (_, i) => ({ id: `d${i}`, project_id: "on", status: "sent", created_at: old })),
      { id: "queued", project_id: "on", status: "queued", created_at: old },
      { id: "recent", project_id: "on", status: "sent", created_at: recent },
      { id: "other", project_id: "off", status: "sent", created_at: old },
    ],
    tracked_events: [{ id: "e1", project_id: "on", occurred_at: old }, { id: "e2", project_id: "off", occurred_at: old }],
  });
  const result = await run({ db, now: NOW });
  assert.deepEqual(result, { projects: 1, retired: { deliveries: 450, tracked_events: 1 } });
  const touched = updates.flatMap((u) => u.ids);
  for (const id of ["queued", "recent", "other", "e2"]) assert.ok(!touched.includes(id));
  assert.ok(updates.every((u) => u.ids.length <= 200));
  // A second run finds nothing left to do.
  assert.deepEqual((await run({ db, now: NOW })).retired, { deliveries: 0, tracked_events: 0 });
});

test("formatters use the workspace's zone, locale and currency", () => {
  const f = workspaceFormatters({ timezone: "Asia/Tokyo", locale: "en-GB", currency: "EUR" });
  assert.equal(f.money(1234.5), "€1,234.50");
  assert.equal(f.money(10, { currency: "USD" }), "US$10.00");
  assert.equal(f.dayKey("2026-01-01T20:00:00Z"), "2026-01-02");
  assert.equal(f.date("2026-01-01T20:00:00Z"), "2 Jan 2026");
  assert.equal(f.percent(41.23), "41.2%");
  assert.equal(f.date(null), "—");
  assert.equal(f.date("nonsense"), "—");
});

test("a broken setting falls back instead of throwing", () => {
  const f = workspaceFormatters({ timezone: "Mars/Olympus", locale: "not a locale", currency: "??" });
  assert.deepEqual([f.timezone, f.locale, f.currency], ["UTC", "en-US", "USD"]);
  assert.equal(workspaceFormatters(null).money(5), "$5.00");
});
