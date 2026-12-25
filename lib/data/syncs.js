import { randomUUID } from "node:crypto";
import { badRequest, notConfigured, notFound } from "@/lib/server/http";
import { lastFour, newSigningSecret } from "@/lib/integrations/secrets";
import { credentialContext, describeFailure, DESTINATIONS, isWarehouse } from "./destinations";
import { safeRequest } from "./net";
import { EXPORT_FORMATS, SYNC_SCHEDULES, SYNC_SOURCES, syncDestination } from "./sync_catalog";
import { canSeal, seal, unseal } from "./vault";
import { exportStream, runSync } from "./warehouse";

// Warehouse sync operations behind the workspace routes (server-only, admin db): create (a webhook's signing
// secret is returned once), change a warehouse's connection, rotate the secret, run now, and stream an export.
// Warehouse keys are stored encrypted and never leave the server again.

// How long one "Run now" works before it answers; the screen asks again while rows are waiting.
const RUN_BUDGET_MS = 50_000;

// Runs a step whose errors are meant for the customer.
async function checked(step) {
  try {
    return await step();
  } catch (error) {
    throw badRequest(describeFailure(error));
  }
}

// Cleans the settings, signs in and makes the tables: { config, value, hint, target }.
async function connectWarehouse(destination, { source, config, credentials, stored = null }, request) {
  if (!canSeal()) throw notConfigured("CAMPAIGN_SIGNING_SECRET isn't configured, so warehouse keys can't be encrypted.");
  const def = DESTINATIONS[destination];
  return checked(async () => {
    const cleaned = def.config(config, source);
    const { value, hint } = credentials ? def.credentials(credentials) : stored;
    const ready = await def.open({ config: cleaned, credentials: value, source, request }).prepare();
    return { config: ready, value, hint, target: def.target(ready) };
  });
}

export async function loadSync(db, projectId, syncId) {
  const { data } = await db.from("warehouse_syncs").select("*").eq("id", syncId).eq("project_id", projectId).is("deleted_at", null).maybeSingle();
  if (!data) throw notFound("That sync doesn't exist.");
  return data;
}

export async function createSync(db, projectId, input, userId, { request = safeRequest } = {}) {
  const name = String(input?.name || "").trim().slice(0, 120);
  if (!name) throw badRequest("Give the sync a name.");
  const source = SYNC_SOURCES.some((s) => s.value === input?.source) ? input.source : null;
  if (!source) throw badRequest("Pick what to sync.");
  const destination = syncDestination(input?.destination);
  if (destination.value !== input?.destination) throw badRequest("Pick where the data goes.");

  const id = randomUUID();
  const row = { id, project_id: projectId, name, source, destination: destination.value, created_by: userId, status: "active" };
  const schedule = SYNC_SCHEDULES.some((s) => s.value === input?.schedule) ? input.schedule : "manual";
  const timing = { schedule, next_run_at: schedule === "manual" ? null : new Date().toISOString() };
  // What goes in the secrets table, and the signing secret to show once.
  let stored = null;
  let secret = null;
  if (destination.value === "webhook") {
    const config = await checked(() => DESTINATIONS.webhook.config(input?.config));
    secret = stored = newSigningSecret();
    Object.assign(row, timing, { config, secret_hint: lastFour(secret) });
  } else if (isWarehouse(destination.value)) {
    const connected = await connectWarehouse(destination.value, { source, config: input?.config, credentials: input?.credentials || {} }, request);
    stored = seal(connected.value, credentialContext(id));
    Object.assign(row, timing, { config: connected.config, secret_hint: connected.hint });
  } else {
    const format = EXPORT_FORMATS.some((f) => f.value === input?.config?.format) ? input.config.format : "csv";
    Object.assign(row, { config: { format }, schedule: "manual" });
  }

  const { data: sync, error } = await db.from("warehouse_syncs").insert(row).select("*").single();
  if (error) throw new Error(error.message);
  if (stored) {
    const { error: secretError } = await db.from("warehouse_sync_secrets").insert({ project_id: projectId, sync_id: id, secret: stored });
    if (secretError) {
      await db.from("warehouse_syncs").delete().eq("id", id);
      throw new Error(secretError.message);
    }
  }
  return { sync, secret };
}

// New settings or keys for a warehouse sync, tried out before anything is saved. Pointing it at another table
// or bucket starts it over there: { sync, restarted }.
export async function updateSyncConnection(db, projectId, syncId, input, { request = safeRequest } = {}) {
  const sync = await loadSync(db, projectId, syncId);
  if (!isWarehouse(sync.destination)) throw badRequest("This sync has no warehouse connection.");
  let stored = null;
  if (!input?.credentials) {
    const { data } = await db.from("warehouse_sync_secrets").select("secret").eq("sync_id", syncId).maybeSingle();
    const value = unseal(data?.secret, credentialContext(syncId));
    if (!value) throw badRequest("The saved key can't be read any more. Enter it again.");
    stored = { value, hint: sync.secret_hint };
  }
  const connected = await connectWarehouse(sync.destination, { source: sync.source, config: input?.config, credentials: input?.credentials, stored }, request);
  if (input?.credentials) {
    const { error } = await db
      .from("warehouse_sync_secrets")
      .upsert({ project_id: projectId, sync_id: syncId, secret: seal(connected.value, credentialContext(syncId)) }, { onConflict: "sync_id" });
    if (error) throw new Error(error.message);
  }
  const restarted = DESTINATIONS[sync.destination].target(sync.config || {}) !== connected.target;
  const { data, error } = await db
    .from("warehouse_syncs")
    .update({ config: connected.config, secret_hint: connected.hint, last_error: null, ...(restarted ? { sync_cursor: null } : {}) })
    .eq("id", syncId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return { sync: data, restarted };
}

export async function rotateSyncSecret(db, projectId, syncId) {
  const sync = await loadSync(db, projectId, syncId);
  if (sync.destination !== "webhook") throw badRequest("Only webhook syncs are signed.");
  const secret = newSigningSecret();
  const { error } = await db.from("warehouse_sync_secrets").upsert({ project_id: projectId, sync_id: syncId, secret }, { onConflict: "sync_id" });
  if (error) throw new Error(error.message);
  const { data } = await db.from("warehouse_syncs").update({ secret_hint: lastFour(secret) }).eq("id", syncId).select("*").single();
  return { sync: data || sync, secret };
}

export async function runSyncNow(db, projectId, syncId, userId) {
  const sync = await loadSync(db, projectId, syncId);
  if (sync.destination === "download") throw badRequest("Download syncs run when you download them.");
  if (sync.status !== "active") throw badRequest("Resume the sync before running it.");
  return runSync(db, sync, { trigger: "manual", createdBy: userId, deadline: Date.now() + RUN_BUDGET_MS });
}

// A streamed file Response for one sync's source; the run row is finished when the stream ends.
export async function exportSync(db, projectId, syncId, { format: requested, userId } = {}) {
  const sync = await loadSync(db, projectId, syncId);
  const format = EXPORT_FORMATS.some((f) => f.value === requested) ? requested : sync.config?.format === "jsonl" ? "jsonl" : "csv";
  const { data: run, error } = await db
    .from("warehouse_sync_runs")
    .insert({ project_id: projectId, sync_id: sync.id, trigger: "download", status: "running", created_by: userId })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  const stream = exportStream(db, projectId, sync.source, format, {
    onDone: async ({ rows, error: exportError, cutOff }) => {
      const now = new Date().toISOString();
      const status = exportError ? "failed" : "succeeded";
      await db.from("warehouse_sync_runs").update({ status, row_count: rows, error: exportError, finished_at: now, ...(cutOff ? { metadata: { cutOff } } : {}) }).eq("id", run.id);
      await db
        .from("warehouse_syncs")
        .update({ last_run_at: now, last_status: status, last_error: exportError, ...(exportError ? {} : { rows_synced: Number(sync.rows_synced || 0) + rows }) })
        .eq("id", sync.id);
    },
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `${sync.source}-${stamp}.${format === "jsonl" ? "jsonl" : "csv"}`;
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": format === "jsonl" ? "application/x-ndjson; charset=utf-8" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
