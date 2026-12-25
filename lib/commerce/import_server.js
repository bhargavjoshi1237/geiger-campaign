import { randomUUID } from "node:crypto";
import { ApiError, notFound } from "@/lib/server/http";
import { APPLY } from "./import_records";
import { addCounts, nextStage, normalizeImport } from "./import_plan";
import { storeClient } from "./platform_client";
import { PlatformError } from "./platform_error";

// Runs store imports in slices (server-only, service role). A slice holds a lease, applies pages until its
// time is up and saves the cursor with the counts after each one, so it can stop anywhere: the Stores screen
// asks for slices while it's open and the hourly worker carries on when it isn't.

const DEFAULT_SETTINGS = { syncProducts: true, syncOrders: true, syncCustomers: true };
const LEASE_MS = 75_000;
const PAGE_TIMEOUT_MS = 20_000;
const MIN_PAGE_MS = 4_000;
const MAX_ATTEMPTS = 12;
const WAIT_MS = 5_000;

const iso = (ms) => new Date(ms).toISOString();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function latestImport(db, storeId) {
  const { data, error } = await db.from("store_imports").select("*").eq("store_id", storeId).is("deleted_at", null).order("created_at", { ascending: false }).limit(1);
  if (error) throw new ApiError(500, "Couldn't load the import.", "import_load_failed");
  return data?.[0] ?? null;
}

// Starts an import, carries on a failed one from where it stopped, or returns the one already running.
export async function startImport(admin, store, { userId = null } = {}) {
  await storeClient(admin, store);
  const last = await latestImport(admin, store.id);
  if (last?.status === "running") return last;
  if (last?.status === "failed") {
    const { data, error } = await admin
      .from("store_imports")
      .update({ status: "running", attempts: 0, error: null, finished_at: null, lease_token: null, lease_until: null })
      .eq("id", last.id)
      .eq("status", "failed")
      .select("*")
      .maybeSingle();
    if (data) return data;
    if (error?.code !== "23505" && error) throw new ApiError(500, "Couldn't start the import.", "import_start_failed");
    return latestImport(admin, store.id);
  }
  const settings = { ...DEFAULT_SETTINGS, ...(store.settings || {}) };
  const { data, error } = await admin
    .from("store_imports")
    .insert({ project_id: store.project_id, store_id: store.id, status: "running", stage: nextStage(null, settings), created_by: userId })
    .select("*")
    .single();
  if (!error) return data;
  if (error.code === "23505") return latestImport(admin, store.id);
  throw new ApiError(500, "Couldn't start the import.", "import_start_failed");
}

export async function cancelImport(admin, storeId) {
  const { data } = await admin
    .from("store_imports")
    .update({ status: "cancelled", finished_at: iso(Date.now()), lease_token: null, lease_until: null })
    .eq("store_id", storeId)
    .eq("status", "running")
    .select("*");
  return data?.[0] ?? latestImport(admin, storeId);
}

// Takes the import when nobody else holds it. The database re-checks the condition, so only one caller wins.
async function claim(admin, importId, token) {
  const now = Date.now();
  const { data, error } = await admin
    .from("store_imports")
    .update({ lease_token: token, lease_until: iso(now + LEASE_MS) })
    .eq("id", importId)
    .eq("status", "running")
    .or(`lease_until.is.null,lease_until.lt."${iso(now)}"`)
    .select("*");
  if (error) throw new Error(error.message);
  return data?.[0] ?? null;
}

// Saves progress while the lease is still ours; null means the import was cancelled or taken over.
async function save(admin, record, token, patch) {
  const { data, error } = await admin.from("store_imports").update(patch).eq("id", record.id).eq("lease_token", token).eq("status", "running").select("*");
  if (error) throw new Error(error.message);
  return data?.[0] ?? null;
}

const release = { lease_token: null, lease_until: null };

async function finish(admin, store, record, token) {
  const { error } = await admin.rpc("commerce_recount_coupons", { p_project: store.project_id });
  if (error) throw new Error(error.message);
  const now = iso(Date.now());
  const saved = await save(admin, record, token, { status: "completed", finished_at: now, attempts: 0, error: null, ...release });
  if (saved) await admin.from("stores").update({ status: "connected", last_error: null }).eq("id", store.id);
  return saved;
}

// Works on one import until `deadline`. Returns { record, busy, waitMs }: busy when someone else has it,
// waitMs when the store asked for a pause.
export async function runImportSlice(admin, importId, { deadline = Date.now() + 20_000, clientOptions, pause = sleep } = {}) {
  const token = randomUUID();
  let record = await claim(admin, importId, token);
  if (!record) {
    const { data } = await admin.from("store_imports").select("*").eq("id", importId).maybeSingle();
    if (!data) throw notFound("That import doesn't exist.");
    return { record: data, busy: data.status === "running", waitMs: data.status === "running" ? WAIT_MS : 0 };
  }

  const { data: store, error: storeError } = await admin.from("stores").select("*").eq("id", record.store_id).is("deleted_at", null).maybeSingle();
  if (storeError) throw new Error(storeError.message);
  if (!store) return { record: await save(admin, record, token, { status: "cancelled", finished_at: iso(Date.now()), ...release }), busy: false, waitMs: 0 };
  const settings = { ...DEFAULT_SETTINGS, ...(store.settings || {}) };
  const ctx = { db: admin, store, projectId: store.project_id, settings };

  let waitMs = 0;
  let client = null;
  while (record?.status === "running") {
    const left = deadline - Date.now();
    if (left < MIN_PAGE_MS) break;
    try {
      if (record.stage === "finish") {
        record = await finish(admin, store, record, token);
        break;
      }
      client ??= await storeClient(admin, store, clientOptions);
      if (!record.metadata?.counted) {
        const totals = await client.counts().catch((error) => {
          if (error.retryable) throw error;
          return {};
        });
        record = await save(admin, record, token, { totals, metadata: { ...record.metadata, counted: true }, lease_until: iso(Date.now() + LEASE_MS) });
        continue;
      }
      const page = await client.fetchPage(record.stage, record.cursor, store, { timeoutMs: Math.min(PAGE_TIMEOUT_MS, Math.max(MIN_PAGE_MS, left)) });
      const delta = await APPLY[record.stage](ctx, page.records);
      record = await save(admin, record, token, {
        counts: addCounts(record.counts, record.stage, delta),
        cursor: page.cursor,
        stage: page.cursor ? record.stage : nextStage(record.stage, settings),
        attempts: 0,
        error: null,
        lease_until: iso(Date.now() + LEASE_MS),
        ...(page.limited ? { metadata: { ...record.metadata, limited: true } } : {}),
      });
    } catch (error) {
      const known = error instanceof PlatformError;
      if (!known) console.error("[commerce.import]", error);
      if (known && !error.retryable) {
        record = await save(admin, record, token, { status: "failed", error: error.message, finished_at: iso(Date.now()), ...release });
        break;
      }
      const wait = Math.max(1_000, (known && error.retryAfterMs) || WAIT_MS * 2 ** Math.min(4, Number(record.attempts || 0)));
      if (known && error.code === "THROTTLED" && Date.now() + wait + MIN_PAGE_MS < deadline) {
        await pause(wait);
        continue;
      }
      const attempts = Number(record.attempts || 0) + (error.code === "THROTTLED" ? 0 : 1);
      const message = known ? error.message : "Couldn't save part of the store's data.";
      record = await save(admin, record, token, {
        attempts,
        error: message,
        ...(attempts >= MAX_ATTEMPTS ? { status: "failed", finished_at: iso(Date.now()) } : {}),
        ...release,
      });
      waitMs = record?.status === "running" ? wait : 0;
      break;
    }
  }
  if (record?.status === "running" && record.lease_token === token) record = (await save(admin, record, token, release)) ?? record;
  if (!record) {
    const { data } = await admin.from("store_imports").select("*").eq("id", importId).maybeSingle();
    record = data;
  }
  return { record, busy: false, waitMs };
}

// Worker pass: carries on imports nobody has open. `more` when some still have pages left.
export async function continueImports(admin, { deadline }) {
  const summary = { imports: 0, completed: 0, more: false };
  const { data, error } = await admin
    .from("store_imports")
    .select("id")
    .eq("status", "running")
    .is("deleted_at", null)
    .or(`lease_until.is.null,lease_until.lt."${iso(Date.now())}"`)
    .order("updated_at", { ascending: true })
    .limit(20);
  if (error) throw new Error(error.message);
  for (const { id } of data || []) {
    if (deadline - Date.now() < MIN_PAGE_MS + 1_000) {
      summary.more = true;
      break;
    }
    try {
      const { record, waitMs } = await runImportSlice(admin, id, { deadline });
      summary.imports += 1;
      if (record?.status === "completed") summary.completed += 1;
      if (record?.status === "running" && !waitMs) summary.more = true;
    } catch (e) {
      console.error("[worker.commerce] import", e);
    }
  }
  return summary;
}

export const importView = (slice) => ({ import: normalizeImport(slice.record), busy: Boolean(slice.busy), waitMs: slice.waitMs || 0 });
