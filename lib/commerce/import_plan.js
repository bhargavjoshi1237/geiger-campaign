// How a store import moves along (isomorphic, pure): which stages run, what a page adds to the counts, and the
// progress the Stores screen shows. The server side is import_server.js.

export const IMPORT_STAGES = ["products", "customers", "orders", "finish"];
const STAGE_SETTING = { products: "syncProducts", customers: "syncCustomers", orders: "syncOrders" };
const STAGE_LABEL = { products: "Products", customers: "Customers", orders: "Orders", finish: "Finishing" };

const DAY = 86_400_000;
// An order this old arriving for the first time is history, not a sale that just happened.
export const HISTORY_AFTER_MS = 3 * DAY;

// Orders that arrive long after they were placed are stored without starting anything.
export function isHistory(placedAt, now = Date.now()) {
  const t = Date.parse(placedAt);
  return Number.isFinite(t) && now - t > HISTORY_AFTER_MS;
}

// Automations read events by the time they were recorded and skip any over a day old, so an imported event is
// recorded as at least a week old.
export function quietRecordedAt(placedAt, now = Date.now()) {
  const t = Date.parse(placedAt);
  const latest = now - 7 * DAY;
  return new Date(Number.isFinite(t) ? Math.min(t, latest) : latest).toISOString();
}

export function stageEnabled(stage, settings = {}) {
  const key = STAGE_SETTING[stage];
  return !key || settings[key] !== false;
}

// The first enabled stage after `stage` (or the very first one when null). Always ends at "finish".
export function nextStage(stage, settings = {}) {
  const from = stage ? IMPORT_STAGES.indexOf(stage) + 1 : 0;
  return IMPORT_STAGES.slice(from).find((s) => stageEnabled(s, settings)) || "finish";
}

// The same record twice on one page (or across a repeated page) counts once; the later copy wins.
export function uniqueBy(records, keyOf) {
  const seen = new Map();
  for (const record of records || []) {
    const key = keyOf(record);
    if (key) seen.set(key, record);
  }
  return [...seen.values()];
}

export function addCounts(counts, stage, delta) {
  const current = counts?.[stage] || {};
  const next = { seen: 0, added: 0, updated: 0, skipped: 0, ...current };
  for (const key of ["seen", "added", "updated", "skipped"]) next[key] += Number(delta?.[key]) || 0;
  return { ...counts, [stage]: next };
}

// { stages: [{ key, label, state, seen, added, updated, skipped, total }], percent } for one import.
export function importProgress(record, settings = {}) {
  if (!record) return { stages: [], percent: 0 };
  const at = IMPORT_STAGES.indexOf(record.stage);
  const done = record.status === "completed";
  const stages = IMPORT_STAGES.filter((s) => s !== "finish" && stageEnabled(s, settings)).map((key) => {
    const c = record.counts?.[key] || {};
    const total = Number.isFinite(record.totals?.[key]) ? record.totals[key] : null;
    const index = IMPORT_STAGES.indexOf(key);
    return {
      key,
      label: STAGE_LABEL[key],
      state: done || index < at ? "done" : index === at ? "active" : "waiting",
      seen: c.seen || 0,
      added: c.added || 0,
      updated: c.updated || 0,
      skipped: c.skipped || 0,
      total,
    };
  });
  if (done) return { stages, percent: 100 };
  const known = stages.filter((s) => s.total != null);
  const total = known.reduce((sum, s) => sum + Math.max(s.total, s.seen), 0);
  if (!total) return { stages, percent: stages.length ? Math.round((stages.filter((s) => s.state === "done").length / stages.length) * 100) : 0 };
  const seen = known.reduce((sum, s) => sum + (s.state === "done" ? Math.max(s.total, s.seen) : Math.min(s.seen, s.total)), 0);
  return { stages, percent: Math.min(99, Math.floor((seen / total) * 100)) };
}

export function normalizeImport(row) {
  if (!row) return null;
  return {
    id: row.id,
    storeId: row.store_id,
    status: row.status,
    stage: row.stage,
    totals: row.totals || {},
    counts: row.counts || {},
    error: row.error || "",
    startedAt: row.started_at ?? null,
    finishedAt: row.finished_at ?? null,
    updatedAt: row.updated_at ?? null,
    // Customer details Shopify held back, noted by the server.
    limited: Boolean(row.metadata?.limited),
  };
}
