import { refreshCampaignMetrics } from "./metrics";
import { processSendJob } from "./send_job";
import { decideFinishedTests, launchDueCampaigns, listRunnableJobs } from "./sender";

// campaigns worker job, run by app/api/internal/worker on every scheduler tick (server-only): launches
// scheduled campaigns that are due, works every live send until nothing is due or time is nearly up,
// decides finished A/B tests and refreshes the cached metrics of recently sent campaigns.
export const name = "campaigns";

const METRICS_STALE_MS = 10 * 60_000;

async function refreshRecentMetrics(db, { deadline, limit = 10 }) {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data } = await db
    .from("campaigns")
    .select("id, project_id, metrics")
    .in("status", ["sent", "cancelled"])
    .gte("sent_at", since)
    .is("deleted_at", null)
    .order("sent_at", { ascending: false })
    .limit(50);
  let refreshed = 0;
  for (const c of data || []) {
    if (refreshed >= limit || Date.now() > deadline) break;
    const updatedAt = Date.parse(c.metrics?.updatedAt || "");
    if (!Number.isNaN(updatedAt) && Date.now() - updatedAt < METRICS_STALE_MS) continue;
    if (await refreshCampaignMetrics(db, c.project_id, c.id)) refreshed += 1;
  }
  return refreshed;
}

// `more` is true while messages that are due now are still waiting, so the tick gives this job another turn.
export async function run({ db, deadline = Date.now() + 60_000 } = {}) {
  const summary = { launched: 0, missed: 0, jobs: 0, sent: 0, failed: 0, skipped: 0, uncertain: 0, completed: 0, decided: 0, refreshed: 0, errors: 0, more: false };
  if (!db) return summary;

  Object.assign(summary, await launchDueCampaigns(db));

  const jobIds = await listRunnableJobs(db);
  for (const [index, jobId] of jobIds.entries()) {
    const left = deadline - Date.now();
    if (left < 10_000) {
      summary.more = true;
      break;
    }
    // Share the time left between the waiting jobs, so one large campaign can't hold up the others.
    const share = Math.max(20_000, left / (jobIds.length - index));
    try {
      const result = await processSendJob(db, jobId, { deadline: Math.min(deadline, Date.now() + share) });
      if (result.leased) continue;
      summary.jobs += 1;
      for (const key of ["sent", "failed", "skipped", "uncertain"]) summary[key] += result[key] || 0;
      if (result.completed) summary.completed += 1;
      if (result.due) summary.more = true;
    } catch (error) {
      console.error("[campaigns.worker]", error);
      summary.errors += 1;
    }
  }

  if (Date.now() < deadline) summary.decided = await decideFinishedTests(db);
  if (Date.now() < deadline) summary.refreshed = await refreshRecentMetrics(db, { deadline });
  return summary;
}
