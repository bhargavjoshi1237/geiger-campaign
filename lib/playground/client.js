// The one Supabase stand-in of the demo, shared by the data layer (handlers.js) and the route stand-ins (routes/):
// column defaults, unique keys and the few database triggers whose effect shows on screen.

import { createMemoryClient } from "./memory_client.js";
import { getPlaygroundDb, PLAYGROUND_USER } from "./db.js";
import { withDefaults } from "./defaults.js";
import { playgroundRpc } from "./rpc.js";
import { crmWriteHooks } from "./routes/crm.js";
import { emailDomain } from "../crm/domains.js";

const live = (row) => row.deleted_at == null;
const lower = (value) => String(value ?? "").trim().toLowerCase();

// The value that must be unique among a table's live rows; an empty value is never a duplicate.
const UNIQUE = {
  contacts: (r) => lower(r.email),
  tags: (r) => lower(r.name),
  custom_fields: (r) => r.key,
  landing_pages: (r) => lower(r.slug),
  tracking_links: (r) => r.slug,
  bio_pages: (r) => lower(r.slug),
  affiliate_links: (r) => lower(r.code),
  coupons: (r) => lower(r.code),
  companies: (r) => lower(r.domain),
  transactional_templates: (r) => r.key,
  message_templates: (r) => r.name && [r.channel, r.name, r.language || "en_US"].join("|"),
  custom_object_types: (r) => r.key,
  catalogs: (r) => r.key,
  event_definitions: (r) => r.name,
  saved_replies: (r) => lower(r.shortcut),
};

function duplicate(op, table, { input = [], rows = [], patch, db }) {
  const keyOf = UNIQUE[table];
  if (!keyOf || op === "delete" || op === "upsert") return null;
  const next = op === "update" ? rows.map((row) => ({ ...row, ...patch })) : input;
  const own = new Set(rows.map((r) => r.id));
  const taken = new Set(db.table(table).filter((r) => live(r) && !own.has(r.id)).map(keyOf));
  for (const row of next) {
    if (row.deleted_at) continue;
    const key = keyOf(row);
    if (!key) continue;
    if (taken.has(key)) return { error: { message: "duplicate key value violates unique constraint", code: "23505", status: 409 } };
    taken.add(key);
  }
  return null;
}

// { child table: [parent table, foreign key, counter] }
const COUNTERS = { catalog_items: ["catalogs", "catalog_id", "item_count"], custom_object_records: ["custom_object_types", "type_id", "record_count"] };

function recount(db, table) {
  const [parents, foreignKey, counter] = COUNTERS[table];
  const counts = new Map();
  for (const row of db.table(table)) if (live(row)) counts.set(row[foreignKey], (counts.get(row[foreignKey]) || 0) + 1);
  for (const parent of db.table(parents)) parent[counter] = counts.get(parent.id) || 0;
}

const hooks = {
  beforeWrite(write) {
    const { op, table, input, rows, patch, db } = write;
    const blocked = duplicate(op, table, write);
    if (blocked) return blocked;
    if (table === "crm_tasks") {
      const changes = op === "update" ? [patch] : input || [];
      for (const next of changes) if (next && "status" in next) next.completed_at = next.status === "done" ? next.completed_at || new Date().toISOString() : null;
    }
    if (table === "contacts" && input) {
      for (const next of input) {
        if (next.company_id || !next.email) continue;
        next.company_id = db.table("companies").find((c) => live(c) && c.auto_associate && lower(c.domain) === emailDomain(next.email))?.id ?? null;
      }
    }
    return crmWriteHooks.beforeWrite({ op, table, input, rows, patch, db });
  },
  afterWrite(write) {
    if (COUNTERS[write.table]) recount(write.db, write.table);
    crmWriteHooks.afterWrite(write);
  },
};

let client = null;

export function playgroundClient() {
  client ??= createMemoryClient({ getDb: getPlaygroundDb, user: PLAYGROUND_USER, rpc: playgroundRpc, defaults: withDefaults, hooks });
  return client;
}

export const campaignDb = () => playgroundClient().schema("campaign");
