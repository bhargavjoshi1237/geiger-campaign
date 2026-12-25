import { csvLine } from "./csv";
import { describeFailure, openDestination } from "./destinations";
import { DEFAULT_BATCH_SIZE, scheduleMs } from "./sync_catalog";
import { SOURCE_TABLES, sourceColumns } from "./source_tables";

// Warehouse sync runner (server-only, admin db). A sync pages through its table in (updated_at, id) order after
// the stored cursor and hands each batch to its destination (webhook, BigQuery, Snowflake, S3). The cursor moves
// only after a batch arrived, so a failed or cut-short run goes on where it stopped. Downloads stream a full export.

const PAGE = 1000;
const MAX_BATCHES_PER_RUN = 20;
const EXPORT_ROW_LIMIT = 500_000;
const BATCH_TIMEOUT_MS = 30_000;
// Less time than this isn't enough to read a batch and hear back about it.
const MIN_BATCH_MS = 8_000;
// Rows written a moment ago may still have older ones being saved behind them; the next run takes them.
const SETTLE_MS = 5_000;
const STALE_RUN_MS = 15 * 60_000;

const iso = (ms = Date.now()) => new Date(ms).toISOString();

export function parseCursor(value) {
  if (!value || !String(value).includes("|")) return null;
  const [ts, id] = String(value).split("|");
  // Both end up in a filter, so nothing but a timestamp and an id may pass.
  return /^[\d:.TZ+\- ]+$/.test(ts) && /^[0-9a-f-]{36}$/i.test(id) ? { ts, id } : null;
}

const cursorOf = (row) => `${row.updated_at}|${row.id}`;

// One page of rows after `after` ({ ts, id }), oldest change first; `until` leaves out anything newer.
export async function fetchSourcePage(db, projectId, source, { after = null, limit = DEFAULT_BATCH_SIZE, includeDeleted = false, until = null } = {}) {
  const def = SOURCE_TABLES[source];
  if (!def) return { rows: [], error: "Unknown source." };
  let query = db
    .from(def.table)
    .select(sourceColumns(source).join(", "))
    .eq("project_id", projectId)
    .order("updated_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(Math.min(PAGE, limit));
  if (!includeDeleted) query = query.is("deleted_at", null);
  if (until) query = query.lte("updated_at", until);
  if (after) query = query.or(`updated_at.gt."${after.ts}",and(updated_at.eq."${after.ts}",id.gt.${after.id})`);
  const { data, error } = await query;
  return error ? { rows: [], error: error.message } : { rows: data || [], error: null };
}

// Up to `size` changed rows from as many pages as it takes: { rows, cursor, read, end, error }. A row that
// changed between two pages comes back twice; only its newest version is kept.
export async function fetchBatch(db, projectId, source, { cursor, size, until }) {
  const byId = new Map();
  let at = cursor;
  let read = 0;
  while (read < size) {
    const limit = Math.min(PAGE, size - read);
    const page = await fetchSourcePage(db, projectId, source, { after: parseCursor(at), limit, includeDeleted: true, until });
    if (page.error) return { rows: [], error: page.error };
    for (const row of page.rows) {
      byId.delete(row.id);
      byId.set(row.id, row);
    }
    read += page.rows.length;
    if (page.rows.length) at = cursorOf(page.rows.at(-1));
    if (page.rows.length < limit) return { rows: [...byId.values()], cursor: at, end: true, error: null };
  }
  return { rows: [...byId.values()], cursor: at, end: false, error: null };
}

async function finishRun(db, sync, run, { status, rows, batches, cursor, error, more }) {
  const now = iso();
  const { data: finished } = await db
    .from("warehouse_sync_runs")
    .update({ status, row_count: rows, batch_count: batches, cursor_to: cursor ?? null, error: error ?? null, finished_at: now })
    .eq("id", run.id)
    .select("*")
    .single();
  const every = scheduleMs(sync.schedule);
  // Rows are waiting: due again at once. A failure is tried again within the hour, however rare the schedule.
  const next = more ? 0 : status === "failed" ? Math.min(every, 3_600_000) : every;
  const patch = { last_run_at: now, last_status: status, last_error: error ?? null, next_run_at: every && sync.status === "active" ? iso(Date.now() + next) : null };
  const { data: updated } = await db.from("warehouse_syncs").update(patch).eq("id", sync.id).select("*").single();
  return { run: finished || { ...run, status }, sync: updated || { ...sync, ...patch }, more: Boolean(more) };
}

// Pushes new and changed rows for one sync. Resolves { run, sync, more }: `more` when rows are still waiting.
export async function runSync(db, sync, { trigger = "manual", deadline = null, createdBy = null, request } = {}) {
  // A run whose server stopped halfway never finished its row.
  await db
    .from("warehouse_sync_runs")
    .update({ status: "failed", error: "The run stopped before it finished. The next one goes on from there.", finished_at: iso() })
    .eq("sync_id", sync.id)
    .eq("status", "running")
    .lt("started_at", iso(Date.now() - STALE_RUN_MS));

  const startedAt = iso();
  const { data: run, error: runError } = await db
    .from("warehouse_sync_runs")
    .insert({ project_id: sync.project_id, sync_id: sync.id, trigger, status: "running", cursor_from: sync.sync_cursor, started_at: startedAt, created_by: createdBy })
    .select("*")
    .single();
  if (runError) throw new Error(runError.message);

  const until = iso(Date.now() - SETTLE_MS);
  let cursor = sync.sync_cursor;
  let rows = 0;
  let batches = 0;
  let synced = Number(sync.rows_synced || 0);
  let more = false;
  const finish = (status, error = null) => finishRun(db, sync, run, { status, rows, batches, cursor, error, more: status === "succeeded" && more });

  try {
    const { data: stored } = await db.from("warehouse_sync_secrets").select("secret").eq("sync_id", sync.id).maybeSingle();
    const destination = openDestination(sync, stored?.secret || null, request ? { request } : {});
    for (;;) {
      const left = deadline ? deadline - Date.now() : Infinity;
      if (batches >= MAX_BATCHES_PER_RUN || left < MIN_BATCH_MS) {
        more = true;
        break;
      }
      const batch = await fetchBatch(db, sync.project_id, sync.source, { cursor, size: destination.batchRows, until });
      if (batch.error) return await finish("failed", batch.error);
      if (!batch.rows.length) break;

      const timeoutMs = Math.min(BATCH_TIMEOUT_MS, (deadline ? deadline - Date.now() : Infinity) - 2_000);
      await destination.send({ rows: batch.rows, syncId: sync.id, runId: run.id, batch: batches + 1, startedAt, cursorFrom: cursor, cursorTo: batch.cursor, timeoutMs });

      cursor = batch.cursor;
      rows += batch.rows.length;
      batches += 1;
      synced += batch.rows.length;
      const { error } = await db.from("warehouse_syncs").update({ sync_cursor: cursor, rows_synced: synced }).eq("id", sync.id);
      if (error) return await finish("failed", error.message);
      if (batch.end) break;
    }
    return await finish("succeeded");
  } catch (error) {
    return finish("failed", batches || rows ? `Batch ${batches + 1}: ${describeFailure(error)}` : describeFailure(error));
  }
}

// Worker pass: scheduled syncs whose time has come, each claimed by moving next_run_at forward.
export async function runDueSyncs(db, { now = new Date(), deadline = null, limit = 5, request } = {}) {
  const { data, error } = await db
    .from("warehouse_syncs")
    .select("*")
    .eq("status", "active")
    .neq("destination", "download")
    .neq("schedule", "manual")
    .is("deleted_at", null)
    .or(`next_run_at.is.null,next_run_at.lte."${now.toISOString()}"`)
    .order("next_run_at", { ascending: true, nullsFirst: true })
    .limit(limit);
  if (error) return { ran: 0, error: error.message };

  const summary = { ran: 0, succeeded: 0, failed: 0, rows: 0, more: (data || []).length === limit };
  for (const sync of data || []) {
    if (deadline && deadline - Date.now() < MIN_BATCH_MS) {
      summary.more = true;
      break;
    }
    const every = scheduleMs(sync.schedule) || 3_600_000;
    let claim = db.from("warehouse_syncs").update({ next_run_at: iso(Date.now() + every) }).eq("id", sync.id);
    claim = sync.next_run_at ? claim.eq("next_run_at", sync.next_run_at) : claim.is("next_run_at", null);
    const { data: claimed } = await claim.select("*").maybeSingle();
    if (!claimed) continue;
    try {
      const { run, more } = await runSync(db, claimed, { trigger: "schedule", deadline, request });
      summary.ran += 1;
      summary.rows += run.row_count || 0;
      summary.more ||= more;
      if (run.status === "succeeded") summary.succeeded += 1;
      else summary.failed += 1;
    } catch (e) {
      console.error("[warehouse.due]", e);
      summary.failed += 1;
    }
  }
  return summary;
}

function csvValue(value) {
  if (Array.isArray(value)) return value.every((v) => typeof v !== "object") ? value.join(";") : JSON.stringify(value);
  return value;
}

// Streams the live rows of a source as CSV or JSONL; onDone({ rows, error, cutOff }) records the run. `cutOff` means
// the file stopped at its limit with rows left over.
export function exportStream(db, projectId, source, format, { onDone, maxRows = EXPORT_ROW_LIMIT } = {}) {
  const encoder = new TextEncoder();
  const columns = sourceColumns(source).filter((c) => c !== "deleted_at");
  let after = null;
  let total = 0;
  let finished = false;

  const done = async (error = null, cutOff = false) => {
    if (finished) return;
    finished = true;
    try {
      await onDone?.({ rows: total, error, cutOff });
    } catch (e) {
      console.error("[warehouse.export.done]", e);
    }
  };

  return new ReadableStream({
    start(controller) {
      if (format === "csv") controller.enqueue(encoder.encode(csvLine(columns)));
    },
    async pull(controller) {
      try {
        const page = await fetchSourcePage(db, projectId, source, { after, limit: PAGE });
        // An error ends the download as failed: a file cut short must not look complete.
        if (page.error) throw new Error(page.error);
        const rows = page.rows.slice(0, Math.max(0, maxRows - total));
        const chunk = rows
          .map((row) => (format === "csv" ? csvLine(columns.map((c) => csvValue(row[c]))) : `${JSON.stringify(Object.fromEntries(columns.map((c) => [c, row[c] ?? null])))}\n`))
          .join("");
        if (chunk) controller.enqueue(encoder.encode(chunk));
        total += rows.length;
        if (page.rows.length < PAGE || total >= maxRows) {
          let cutOff = page.rows.length > rows.length;
          if (!cutOff && page.rows.length === PAGE) {
            const next = await fetchSourcePage(db, projectId, source, { after: { ts: rows.at(-1).updated_at, id: rows.at(-1).id }, limit: 1 });
            if (next.error) throw new Error(next.error);
            cutOff = next.rows.length > 0;
          }
          await done(null, cutOff);
          controller.close();
          return;
        }
        after = { ts: page.rows.at(-1).updated_at, id: page.rows.at(-1).id };
      } catch (e) {
        console.error("[warehouse.export]", e);
        await done(e?.message || "Export failed");
        controller.error(e);
      }
    },
    async cancel() {
      await done("Download cancelled");
    },
  });
}
