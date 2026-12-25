// Stand-ins for the API key, webhook and app routes. Keys and endpoints can be made, rolled and revoked in memory with
// values that say they are demo ones; nothing is ever called.

import { PLAYGROUND_USER } from "../db.js";
import { json } from "../intercept_fetch.js";
import { change, find, invalid, listOf, missing, now, off, PROJECT, table, uuid } from "./demo.js";
import { API_SCOPE_KEYS, EXPIRY_OPTIONS, KEY_KINDS, PUBLIC_KEY_SCOPES } from "../../integrations/scopes.js";
import { ALL_EVENTS, WEBHOOK_EVENT_KEYS } from "../../webhooks/catalog.js";
import { destinationUrlError } from "../../webhooks/urls.js";

const DAY = 86_400_000;
const WEBHOOKS_OFF = "Webhooks aren't sent in the demo.";
const APPS_OFF = "Connecting apps is switched off in the demo.";

const KEY_MISSING = "That API key doesn't exist.";
const ENDPOINT_MISSING = "That webhook endpoint doesn't exist.";

const demoSecret = (prefix) => `${prefix}demo_only_${uuid().replaceAll("-", "").slice(0, 16)}`;
const keyFields = (kind, key) => ({ prefix: key.slice(0, 12), display_key: kind === "public" ? key : null });

function addRow(name, projectId, fields) {
  const at = now();
  const row = { id: uuid(), project_id: projectId, created_by: PLAYGROUND_USER.id, metadata: {}, created_at: at, updated_at: at, deleted_at: null, ...fields };
  table(name).unshift(row);
  return row;
}

function createKey({ params, body }) {
  const name = String(body?.name || "").trim().slice(0, 120);
  if (!name) return invalid("Give the key a name.");
  const kind = body.kind === "public" ? "public" : "secret";
  const scopes = kind === "public" ? PUBLIC_KEY_SCOPES : API_SCOPE_KEYS.filter((s) => body.scopes?.includes(s));
  if (!scopes.length) return invalid("Choose at least one scope.");
  const days = EXPIRY_OPTIONS.find((o) => o.value === String(body.expiry ?? "never"))?.days;
  const key = demoSecret(KEY_KINDS[kind].prefix);
  const apiKey = addRow("api_keys", params.projectId, {
    name,
    kind,
    scopes,
    ...keyFields(kind, key),
    expires_at: days ? new Date(Date.now() + days * DAY).toISOString() : null,
    last_used_at: null,
    revoked_at: null,
  });
  return json({ apiKey, key }, 201);
}

function rollKey({ params }) {
  const row = find("api_keys", params.projectId, params.keyId);
  if (!row) return missing(KEY_MISSING);
  if (row.revoked_at) return invalid("Revoked keys can't be rolled. Create a new key instead.");
  const key = demoSecret(KEY_KINDS[row.kind].prefix);
  return { apiKey: change(row, { ...keyFields(row.kind, key), last_used_at: null }), key };
}

function revokeKey({ params }) {
  const row = find("api_keys", params.projectId, params.keyId);
  return row ? { apiKey: change(row, { revoked_at: row.revoked_at || now() }) } : missing(KEY_MISSING);
}

function createEndpoint({ params, body }) {
  const url = String(body?.url || "").trim();
  const problem = destinationUrlError(url);
  if (problem) return invalid(problem);
  const wanted = Array.isArray(body.events) ? body.events : [];
  const events = wanted.includes(ALL_EVENTS) ? [ALL_EVENTS] : WEBHOOK_EVENT_KEYS.filter((k) => wanted.includes(k));
  if (!events.length) return invalid("Subscribe to at least one event.");
  const secret = demoSecret("whsec_");
  const endpoint = addRow("webhook_endpoints", params.projectId, {
    url,
    description: String(body.description || "").trim().slice(0, 300),
    events,
    status: "active",
    disabled_reason: null,
    failure_count: 0,
    secret_hint: secret.slice(-4),
    last_success_at: null,
    last_failure_at: null,
    last_error: null,
  });
  return json({ endpoint, secret }, 201);
}

function rotateSecret({ params, body }) {
  const row = find("webhook_endpoints", params.projectId, params.endpointId);
  if (!row) return missing(ENDPOINT_MISSING);
  const secret = demoSecret("whsec_");
  return { endpoint: change(row, { secret_hint: secret.slice(-4) }), secret, previousExpiresAt: body?.expireNow ? null : new Date(Date.now() + DAY).toISOString() };
}

function disconnectApp({ params }) {
  const row = listOf("integrations", params.projectId).find((i) => i.provider === params.provider);
  return { integration: row ? change(row, { status: "disconnected", failure_count: 0, last_error: null }) : null };
}

const BASE = `${PROJECT}/integrations`;

export const integrationsRoutes = [
  ["POST", `${BASE}/api-keys`, createKey],
  ["POST", `${BASE}/api-keys/:keyId/roll`, rollKey],
  ["POST", `${BASE}/api-keys/:keyId/revoke`, revokeKey],
  ["POST", `${BASE}/webhooks`, createEndpoint],
  ["POST", `${BASE}/webhooks/deliveries/:deliveryId/retry`, off(WEBHOOKS_OFF)],
  ["POST", `${BASE}/webhooks/deliveries/:deliveryId/replay`, off(WEBHOOKS_OFF)],
  ["POST", `${BASE}/webhooks/:endpointId/rotate`, rotateSecret],
  ["POST", `${BASE}/webhooks/:endpointId/test`, off(WEBHOOKS_OFF)],
  ["POST", `${BASE}/apps/:provider/connect`, off(APPS_OFF)],
  ["POST", `${BASE}/apps/:provider/test`, off("Test messages aren't sent in the demo.")],
  ["POST", `${BASE}/apps/:provider/disconnect`, disconnectApp],
];
