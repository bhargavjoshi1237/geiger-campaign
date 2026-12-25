// Stand-ins for the warehouse sync and workspace export routes. Syncs can be set up in memory; nothing is pushed out.

import { campaignDb } from "../client.js";
import { PLAYGROUND_USER } from "../db.js";
import { json } from "../intercept_fetch.js";
import { change, find, invalid, missing, now, off, PROJECT, refuse, table, uuid } from "./demo.js";
import { DEFAULT_BATCH_SIZE, EXPORT_FORMATS, MAX_BATCH_SIZE, SYNC_SCHEDULES, SYNC_SOURCES, syncDestination } from "../../data/sync_catalog.js";
import { exportWorkspace } from "../../settings/export.js";
import { destinationUrlError } from "../../webhooks/urls.js";

const NO_WAREHOUSE = "The demo doesn't connect to a warehouse.";

const known = (options, value, fallback) => (options.some((o) => o.value === value) ? value : fallback);
const demoSecret = () => `whsec_demo_only_${uuid().slice(0, 8)}`;

function createSync({ params, body }) {
  const name = String(body?.name || "").trim().slice(0, 120);
  if (!name) return invalid("Give the sync a name.");
  const source = known(SYNC_SOURCES, body.source, null);
  if (!source) return invalid("Pick what to sync.");
  const destination = syncDestination(body.destination);
  if (destination.value !== body.destination || !destination.supported) return invalid(`${destination.label} isn't available yet. Use a webhook or a file download.`);
  const webhook = destination.value === "webhook";
  if (!webhook && destination.value !== "download") return refuse(`${NO_WAREHOUSE} Pick a webhook or a file download to try a sync.`);
  const at = now();
  const url = String(body.config?.url || "").trim();
  const problem = webhook && destinationUrlError(url);
  if (problem) return invalid(problem);
  const secret = webhook ? demoSecret() : null;
  const sync = {
    id: uuid(),
    project_id: params.projectId,
    name,
    source,
    destination: destination.value,
    config: webhook
      ? { url, batchSize: Math.min(MAX_BATCH_SIZE, Math.max(1, Number(body.config?.batchSize) || DEFAULT_BATCH_SIZE)) }
      : { format: known(EXPORT_FORMATS, body.config?.format, "csv") },
    status: "active",
    schedule: webhook ? known(SYNC_SCHEDULES, body.schedule, "manual") : "manual",
    sync_cursor: null,
    rows_synced: 0,
    last_run_at: null,
    last_status: null,
    last_error: null,
    next_run_at: null,
    secret_hint: secret?.slice(-4) || "",
    metadata: {},
    created_by: PLAYGROUND_USER.id,
    created_at: at,
    updated_at: at,
    deleted_at: null,
  };
  table("warehouse_syncs").unshift(sync);
  return json({ sync, secret }, 201);
}

function rotateSecret({ params }) {
  const sync = find("warehouse_syncs", params.projectId, params.syncId);
  if (!sync) return missing("That sync doesn't exist.");
  if (sync.destination !== "webhook") return invalid("Only webhook syncs are signed.");
  const secret = demoSecret();
  return { sync: change(sync, { secret_hint: secret.slice(-4) }), secret };
}

const SYNCS = `${PROJECT}/data/syncs`;

export const dataRoutes = [
  ["POST", SYNCS, createSync],
  ["POST", `${SYNCS}/:syncId/rotate`, rotateSecret],
  ["PUT", `${SYNCS}/:syncId/connection`, off(NO_WAREHOUSE)],
  ["POST", `${SYNCS}/:syncId/run`,off("Syncs don't send anything in the demo.")],
  ["GET", `${SYNCS}/:syncId/export`, off("Downloads from this tab are switched off in the demo.")],
  ["GET", `${PROJECT}/settings/export`, ({ params }) => exportWorkspace(campaignDb(), params.projectId)],
];
