// Shared by the route stand-ins: finding rows, and the honest answers for what the demo doesn't do.

import { getPlaygroundDb } from "../db.js";
import { json } from "../intercept_fetch.js";

export const PROJECT = "/api/projects/:projectId";
export const SENDING_OFF = "Sending is switched off in the demo.";

export const now = () => new Date().toISOString();
export const uuid = () => globalThis.crypto.randomUUID();
export const live = (row) => Boolean(row) && row.deleted_at == null;
export const table = (name) => getPlaygroundDb().table(name);

export function find(name, projectId, id) {
  return table(name).find((r) => r.id === id && r.project_id === projectId && live(r)) || null;
}

export const listOf = (name, projectId) => table(name).filter((r) => r.project_id === projectId && live(r));

export const refuse = (error, status = 409, code = "demo") => json({ error, code }, status);
export const invalid = (error) => refuse(error, 400, "invalid_input");
export const missing = (error) => refuse(error, 404, "not_found");

// A route that only says why nothing happens.
export const off = (message = SENDING_OFF) => () => refuse(message);

// Changes a row the way an update through the data layer would.
export const change = (row, patch) => Object.assign(row, patch, { updated_at: now() });
