import { adminClient } from "@/lib/supabase/admin";
import { authorizeWorker } from "@/lib/server/auth";
import { handle, notConfigured } from "@/lib/server/http";
import { REPEATING, jobsAt } from "@/lib/server/jobs";

// The scheduler tick: Vercel Cron (GET, CRON_SECRET) once an hour, or an external scheduler (POST,
// CAMPAIGN_WORKER_SECRET) as often as it likes. Every area's job gets a turn within one bounded invocation,
// then sending gets the time that is left. A failing job is logged and skipped so it never starves the rest,
// and two overlapping ticks are safe: jobs claim their work before doing it.
export const runtime = "nodejs";
export const maxDuration = 300;

const BUDGET_MS = 270_000;
// Less than this isn't worth another turn.
const MIN_TURN_MS = 15_000;

async function turn(job, db, deadline) {
  try {
    return (await job.run({ db, now: new Date(), deadline })) || {};
  } catch (error) {
    console.error(`[worker.${job.name}]`, error);
    return { error: "failed" };
  }
}

// Adds a later turn's counts to the first one's.
function merge(total, next) {
  const out = { ...total, ...next };
  for (const [key, value] of Object.entries(next)) if (typeof value === "number" && typeof total?.[key] === "number") out[key] = total[key] + value;
  return out;
}

async function tick(request) {
  return handle("worker", async () => {
    authorizeWorker(request);
    const db = adminClient();
    if (!db) throw notConfigured("SUPABASE_SERVICE_ROLE_KEY isn't configured.");

    const startedAt = Date.now();
    const deadline = startedAt + BUDGET_MS;
    const results = {};
    for (const { job, share } of jobsAt(startedAt)) {
      results[job.name] = Date.now() > deadline ? { skipped: "time budget" } : await turn(job, db, Math.min(deadline, Date.now() + share));
    }

    let turns = 1;
    let waiting = REPEATING.filter((job) => results[job.name]?.more);
    while (waiting.length && deadline - Date.now() > MIN_TURN_MS) {
      const next = [];
      for (const [index, job] of waiting.entries()) {
        const left = deadline - Date.now();
        if (left < MIN_TURN_MS) break;
        const result = await turn(job, db, Date.now() + left / (waiting.length - index));
        results[job.name] = merge(results[job.name], result);
        if (result.more) next.push(job);
      }
      waiting = next;
      turns += 1;
    }
    return { ok: true, durationMs: Date.now() - startedAt, turns, results };
  });
}

export const GET = tick;
export const POST = tick;
