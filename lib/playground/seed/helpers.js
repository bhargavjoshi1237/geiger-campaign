// Shared helpers for the playground seed. Seed rows are raw DB rows (snake_case),
// exactly what Supabase would return, so every normalize*() in lib/supabase/*
// runs over them unchanged. Keep seed files free of "use client" and of React
// imports so the integrity test can load them in plain Node.

import { PLAYGROUND_PROJECT } from "../mode.js";

export const PROJECT_ID = PLAYGROUND_PROJECT.id;

// Stable, valid UUIDs per entity kind so cross-table references line up.
// EDIT PER APP: an 8-hex-digit app prefix and the kinds the seed uses.
// sid("form", 3) -> "f0e70003-0000-4000-8000-000000000003".
const APP_PREFIX = 0xca0e0000;
const KIND_CODES = {
  // kind: code (1..4095), unique within the app
  project: 1,
  organization: 2,
  role: 3,
  grant: 4,
  notification: 5,
  member: 6,
  // Core platform tables (core_platform migration); any area seed may reference these ids.
  contact: 101,
  list: 102,
  list_member: 103,
  segment: 104,
  campaign: 105,
  delivery: 106,
  tracked_event: 107,
  connection: 108,
  conversation: 109,
  conversation_message: 110,
};

function idFor(code, n) {
  const prefix = (APP_PREFIX + code).toString(16).padStart(8, "0");
  return `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export function sid(kind, n) {
  const code = KIND_CODES[kind];
  if (!code) throw new Error(`Unknown seed kind: ${kind}`);
  return idFor(code, n);
}

// An area's own id factory, so area seeds never edit KIND_CODES. Each area owns a block of 100 codes:
//   const aid = seedIds({ tag: 201, field: 202 }); aid("tag", 3)
export function seedIds(codes) {
  return (kind, n) => {
    const code = codes[kind] ?? KIND_CODES[kind];
    if (!code) throw new Error(`Unknown seed kind: ${kind}`);
    return idFor(code, n);
  };
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// Everything is relative to page load so the demo never looks stale.
export function daysAgo(days, hours = 0) {
  return new Date(Date.now() - days * DAY - hours * HOUR).toISOString();
}

export function hoursAgo(hours) {
  return new Date(Date.now() - hours * HOUR).toISOString();
}

export function minutesAgo(minutes) {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

export function daysFromNow(days, hours = 0) {
  return new Date(Date.now() + days * DAY + hours * HOUR).toISOString();
}

export function dateOnly(iso) {
  return iso.slice(0, 10);
}

// Deterministic 0..1 pseudo-random from a number, so seeded data looks organic
// but is identical on every load.
export function noise(n) {
  const x = Math.sin(n * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

// Deterministic integer in [min, max].
export function between(n, min, max) {
  return Math.round(min + noise(n) * (max - min));
}

// Deterministic element of an array.
export function pick(arr, n) {
  return arr[Math.floor(noise(n) * arr.length) % arr.length];
}

// Deterministic weighted choice: weighted(7, [["paid", 8], ["refunded", 1]]).
export function weighted(n, pairs) {
  const total = pairs.reduce((sum, [, w]) => sum + w, 0);
  let roll = noise(n) * total;
  for (const [value, w] of pairs) {
    roll -= w;
    if (roll < 0) return value;
  }
  return pairs[pairs.length - 1][0];
}

// range(3, (i) => i * 2) -> [2, 4, 6]; i is 1-based so it doubles as sid n.
export function range(count, fn = (i) => i) {
  return Array.from({ length: count }, (_, i) => fn(i + 1));
}

// A row with the columns every project table shares; `created` is an ISO time.
export function record(id, created, fields = {}) {
  return {
    id,
    project_id: PROJECT_ID,
    metadata: {},
    created_by: null,
    created_at: created,
    updated_at: created,
    deleted_at: null,
    ...fields,
  };
}

// One line of the send log, with every column filled in.
export function deliveryRow(n, created, fields = {}) {
  return record(sid("delivery", n), created, {
    channel: "email",
    status: "sent",
    contact_id: null,
    to_address: "",
    source_type: "campaign",
    source_id: null,
    campaign_id: null,
    variant: null,
    subject: null,
    provider: "geiger_email",
    provider_id: null,
    connection_id: null,
    error: null,
    cost: 0,
    currency: "USD",
    open_count: 0,
    click_count: 0,
    idempotency_key: null,
    sent_at: created,
    delivered_at: null,
    opened_at: null,
    clicked_at: null,
    bounced_at: null,
    unsubscribed_at: null,
    ...fields,
  });
}

// One thing somebody did, with every column filled in.
export function eventRow(n, occurred, fields = {}) {
  return record(sid("tracked_event", n), occurred, {
    contact_id: null,
    anonymous_id: null,
    name: "",
    properties: {},
    source: "web",
    delivery_id: null,
    campaign_id: null,
    revenue: null,
    currency: null,
    url: null,
    referrer: null,
    utm: {},
    occurred_at: occurred,
    ...fields,
  });
}

// Base columns most project-owned rows carry. Drop or override what a table
// doesn't have.
export function base(kind, n, { created = 30, updated, ...rest } = {}) {
  return {
    id: sid(kind, n),
    project_id: PROJECT_ID,
    created_at: daysAgo(created),
    updated_at: daysAgo(updated ?? Math.max(0, created - 1)),
    ...rest,
  };
}
