// Ads jobs: an interrupted audience sync runs again, and chats per ad count past the first thousand events.
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";

import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

// Plain Node can't find next/server without its extension.
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, next) => next(s === "next/server" ? "next/server.js" : s, c);')}`);
const { runDueAudienceSyncs } = await import("@/lib/ads/audiences");
const { AD_REFERRAL_EVENTS } = await import("@/lib/ads/catalog");
const { refreshCtwaStats } = await import("@/lib/ads/ctwa");

const PROJECT = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2027-01-10T12:00:00Z");
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

// Every select stops at 1,000 rows, as in the real API.
function client(tables) {
  const db = createMemoryClient({ getDb: createMemoryDb(() => tables), user: { id: "u1" } });
  return {
    ...db,
    from: (table) => {
      const query = db.from(table);
      const then = query.then.bind(query);
      query.then = (resolve, reject) => then((result) => resolve(Array.isArray(result?.data) ? { ...result, data: result.data.slice(0, 1000) } : result), reject);
      return query;
    },
  };
}

test("a sync left running for over an hour is picked up again", async () => {
  // Without a segment the run ends at its first check, which is enough to see which ones were picked up.
  const sync = (id, status, minutes) => ({ id, project_id: PROJECT, status, schedule: "daily", segment_id: null, next_sync_at: ago(90), updated_at: ago(minutes), deleted_at: null });
  const audience_syncs = [sync("stuck", "syncing", 61), sync("running", "syncing", 10), sync("due", "synced", 1500), sync("paused", "paused", 1500)];
  const summary = await runDueAudienceSyncs(client({ audience_syncs }), { now: NOW, limit: 10 });
  assert.equal(summary.due, 2);
  assert.deepEqual(audience_syncs.filter((s) => s.status === "failed").map((s) => s.id).sort(), ["due", "stuck"]);
});

test("chats per ad count every referral, not the first thousand", async () => {
  const ad = { id: "ad", project_id: PROJECT, external_ad_id: "120", ref: "ad-ref", flow_id: null, stats: {}, deleted_at: null };
  const tracked_events = Array.from({ length: 2300 }, (_, i) => ({ id: `e${i}`, project_id: PROJECT, name: AD_REFERRAL_EVENTS[0], occurred_at: ago(i), properties: { adId: "120" } }));
  const entry_points = [{ ref: "ad-ref", project_id: PROJECT, kind: "ctwa", flow_id: null, config: { adIds: ["120"] }, deleted_at: null }];
  await refreshCtwaStats(client({ ctwa_ads: [ad], tracked_events, entry_points }), { now: NOW.getTime() });
  assert.equal(ad.stats.threads, 2300);
});
