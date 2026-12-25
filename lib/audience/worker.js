import { pagedSelect } from "@/lib/crm/paging";
import { recomputeLeadScores } from "./scoring";

// audience worker job, run by app/api/internal/worker on every scheduler tick (server-only): recomputes the
// lead scores of every project with scoring rules, so new activity counts and old points fade by themselves.
export const name = "audience";

const HOUR_MS = 3_600_000;
// Long enough after the last rule was turned off that every hourly tick has had its chance to clear the scores.
const CLEAR_WINDOW_MS = 26 * HOUR_MS;

// Projects to score this tick: those with an active rule, and those whose last rule went away recently.
export function projectsToScore(rules, now) {
  const projects = new Map();
  for (const rule of rules) {
    const on = Boolean(rule.active) && !rule.deleted_at;
    const recent = new Date(now).getTime() - Date.parse(rule.updated_at || "") < CLEAR_WINDOW_MS;
    projects.set(rule.project_id, projects.get(rule.project_id) || on || recent);
  }
  const ids = [...projects].filter(([, due]) => due).map(([id]) => id).sort();
  // Start somewhere else every hour, so a tick that runs out of time doesn't always leave out the same projects.
  const start = ids.length ? Math.floor(new Date(now).getTime() / HOUR_MS) % ids.length : 0;
  return [...ids.slice(start), ...ids.slice(0, start)];
}

export async function run({ db, now = new Date(), deadline = Date.now() + 60_000 } = {}) {
  const { data, error } = await pagedSelect(() => db.from("scoring_rules").select("project_id, active, deleted_at, updated_at").order("id"), 100_000);
  if (error) throw new Error(error.message);
  const projects = projectsToScore(data, now);
  const summary = { projects: projects.length, scored: 0, updated: 0, failed: 0 };
  for (const projectId of projects) {
    if (Date.now() > deadline - 5_000) break;
    try {
      const result = await recomputeLeadScores(db, projectId, { now: new Date(now).getTime() });
      summary.scored += 1;
      summary.updated += result.updated;
    } catch (e) {
      console.error("[audience.worker.scoring]", e);
      summary.failed += 1;
    }
  }
  return summary;
}
