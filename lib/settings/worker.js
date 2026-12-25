import { pagedSelect } from "@/lib/crm/paging";
import { normalizeAdvanced } from "./defaults";

// settings worker job (server-only, service-role db): applies each workspace's activity retention. It only touches
// projects that turned retention on in Settings -> Advanced, never anything younger than MIN_DAYS, never a message still
// waiting to go out, and it hides rows (deleted_at) rather than erasing them. Idempotent, in small bounded batches.
export const name = "settings";

export const MIN_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
// Ids travel in the request URL, so batches stay small.
const BATCH = 200;
const MAX_BATCHES = 10;
const MAX_PROJECTS = 20_000;
const TABLES = [
  { table: "deliveries", column: "created_at", only: (query) => query.neq("status", "queued") },
  { table: "tracked_events", column: "occurred_at", only: (query) => query },
];

// The instant before which activity is retired, or null when retention is off or the setting makes no sense.
export function cutoffFor(now, months) {
  if (!Number.isInteger(months) || months < 1) return null;
  const date = new Date(now);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  // 31 March minus one month is the end of February, not 3 March.
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return new Date(Math.min(date.getTime(), new Date(now).getTime() - MIN_DAYS * DAY)).toISOString();
}

export async function run({ db, now = new Date(), deadline = Date.now() + 60_000 } = {}) {
  const { data, error } = await pagedSelect(
    () =>
      db
        .from("workspace_settings")
        .select("project_id, advanced")
        .is("deleted_at", null)
        .not("advanced->>retentionMonths", "is", null)
        .order("project_id"),
    MAX_PROJECTS,
  );
  if (error) {
    console.error("[settings.worker]", error.message);
    return { error: "settings unreadable" };
  }

  // One project's unreadable setting never stops the others.
  const cutoffOf = (row) => {
    try {
      return cutoffFor(now, normalizeAdvanced(row.advanced).retentionMonths);
    } catch (e) {
      console.error("[settings.worker.retention]", row.project_id, e?.message);
      return null;
    }
  };
  const due = data
    .map((row) => ({ projectId: row.project_id, cutoff: cutoffOf(row) }))
    .filter((row) => row.projectId && row.cutoff);
  const retired = { deliveries: 0, tracked_events: 0 };
  const retiredAt = new Date(now).toISOString();

  for (const { projectId, cutoff } of due) {
    for (const { table, column, only } of TABLES) {
      for (let i = 0; i < MAX_BATCHES; i += 1) {
        if (Date.now() > deadline) return { projects: due.length, retired, stopped: "time budget" };
        const { data: old, error: readError } = await only(
          db.from(table).select("id").eq("project_id", projectId).is("deleted_at", null).lt(column, cutoff),
        ).limit(BATCH);
        if (readError) {
          console.error(`[settings.worker.${table}]`, readError.message);
          break;
        }
        if (!old?.length) break;
        const { error: writeError } = await db
          .from(table)
          .update({ deleted_at: retiredAt })
          .eq("project_id", projectId)
          .in("id", old.map((r) => r.id));
        if (writeError) {
          console.error(`[settings.worker.${table}]`, writeError.message);
          break;
        }
        retired[table] += old.length;
        if (old.length < BATCH) break;
      }
    }
  }

  return { projects: due.length, retired };
}
