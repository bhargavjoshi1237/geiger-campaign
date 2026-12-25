// Seed integrity: the demo only convinces if its data matches the real tables and hangs together.
// Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/playground/__tests__/seed.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { AREA_TABLES, createAreas, getPlaygroundDb } from "../db.js";
import { COLUMN_DEFAULTS } from "../defaults.js";
import { PLAYGROUND_PROJECT } from "../mode.js";
import { readSchema, rowProblems } from "./schema.mjs";

// Shared by the whole suite, so their tables are created outside this app's migrations.
const SUITE_TABLES = new Set(["projects", "organizations", "organization_users", "profiles", "flow_notifications"]);

// All email leaves from the shared Geiger address, so the studio has no sending domains or addresses of its own.
const EMPTY_ON_PURPOSE = new Set(["sending_domains", "dedicated_ips"]);

// Columns that name a person; the migrations point them at auth.users or at nothing.
const PEOPLE_COLUMNS = new Set(["created_by", "user_id", "owner_id", "assignee_id", "requested_by", "decided_by", "author_id"]);

// Ids that group rows and have no table of their own.
const GROUP_IDS = /^ca0e02(c2|b5)-/;

const SEED_ID = /ca(?:0e|57)[0-9a-f]{4}-0000-4000-8000-[0-9a-f]{12}/g;

const db = getPlaygroundDb();
const tableNames = db.tableNames();
const schema = readSchema();
const columnsOf = (name) => schema[`campaign.${name}`] || schema[`public.${name}`];
const own = tableNames.filter((name) => !SUITE_TABLES.has(name));

// Collects problems as "table.column: what" so one run names every kind of mistake once.
function report(problems) {
  const kinds = [...new Set(problems)];
  assert.deepEqual(kinds.slice(0, 20), [], `${kinds.length} kinds of problem`);
}

test("every table has rows, and each area fills the tables it promises", () => {
  const areas = createAreas();
  for (const [area, names] of Object.entries(AREA_TABLES)) {
    const built = areas[area]();
    for (const name of names) {
      assert.ok(Array.isArray(built[name]), `${area} doesn't build ${name}`);
      if (!EMPTY_ON_PURPOSE.has(name)) assert.ok(built[name].length > 0, `${name} has no rows`);
    }
  }
  assert.deepEqual([...tableNames].sort(), Object.values(AREA_TABLES).flat().sort());
});

test("rows hold only real columns, with every required one filled and allowed values", () => {
  report(own.flatMap((name) => rowProblems(name, db.table(name), columnsOf(name))));
});

test("column defaults match the migrations", () => {
  for (const [name, defaults] of Object.entries(COLUMN_DEFAULTS)) {
    const columns = columnsOf(name)?.columns;
    assert.ok(columns, `${name} isn't in the migrations`);
    const real = Object.fromEntries(Object.entries(columns).filter(([c, d]) => c !== "metadata" && d.defaultValue !== undefined).map(([c, d]) => [c, d.defaultValue]));
    assert.deepEqual(defaults, real, name);
  }
});

test("ids are unique per table", () => {
  for (const name of tableNames) {
    const ids = db.table(name).map((r) => r.id).filter((id) => id != null);
    assert.equal(new Set(ids).size, ids.length, `duplicate ids in ${name}`);
  }
});

test("unique columns hold no duplicates among live rows", () => {
  const problems = [];
  for (const name of own) {
    for (const columns of columnsOf(name).uniques) {
      const seen = new Set();
      for (const row of db.table(name)) {
        if (row.deleted_at || columns.some((c) => row[c] == null)) continue;
        const key = columns.map((c) => row[c]).join("|");
        if (seen.has(key)) problems.push(`${name}(${columns.join(", ")}): duplicate`);
        seen.add(key);
      }
    }
  }
  report(problems);
});

test("every reference points at a seeded row", () => {
  const ids = new Map(tableNames.map((name) => [name, new Set(db.table(name).map((r) => r.id))]));
  const problems = [];
  for (const name of own) {
    const { columns } = columnsOf(name);
    for (const row of db.table(name)) {
      for (const [column, value] of Object.entries(row)) {
        if (value == null) continue;
        const target = PEOPLE_COLUMNS.has(column) ? "profiles" : columns[column].references?.table;
        if (target && ids.has(target) && !ids.get(target).has(value)) problems.push(`${name}.${column}: not in ${target}`);
      }
    }
  }
  report(problems);
});

test("ids inside settings, filters and payloads exist too", () => {
  const known = new Set(tableNames.flatMap((name) => db.table(name).map((r) => r.id)));
  const problems = [];
  for (const name of tableNames) {
    for (const row of db.table(name)) {
      for (const [column, value] of Object.entries(row)) {
        const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
        for (const id of text.match(SEED_ID) || []) if (!known.has(id) && !GROUP_IDS.test(id)) problems.push(`${name}.${column}: ${id}`);
      }
    }
  }
  report(problems);
});

test("project-owned rows belong to the demo project", () => {
  for (const name of tableNames) {
    for (const row of db.table(name)) {
      if (!("project_id" in row) || (row.project_id == null && SUITE_TABLES.has(name))) continue;
      assert.equal(row.project_id, PLAYGROUND_PROJECT.id, `${name} row ${row.id} has project_id ${row.project_id}`);
    }
  }
});

test("dates parse, and nothing has happened in the future", () => {
  const now = Date.now() + 60_000;
  const past = new Set(["created_at", "updated_at", "sent_at", "delivered_at", "opened_at", "clicked_at", "bounced_at", "occurred_at", "placed_at", "read_at", "decided_at", "last_used_at"]);
  const problems = [];
  for (const name of tableNames) {
    for (const row of db.table(name)) {
      for (const [column, value] of Object.entries(row)) {
        if (!column.endsWith("_at") || value == null) continue;
        const time = Date.parse(value);
        if (Number.isNaN(time)) problems.push(`${name}.${column}: not a date`);
        else if (past.has(column) && time > now) problems.push(`${name}.${column}: in the future`);
      }
    }
  }
  report(problems);
});

test("addresses and links are samples, and pictures come with the page", () => {
  const text = JSON.stringify(tableNames.map((name) => db.table(name)));
  const mails = text.match(/[\w.+-]+@[\w.-]+\.\w+/g).filter((m) => !/[@.]example\.com$/.test(m) && !/@example\.con$/.test(m));
  assert.deepEqual([...new Set(mails)], [], "real mail domains");
  const hosts = (text.match(/https?:\/\/[^/"\\ )<'?]+/g) || []).filter((h) => !/[/.]example\.com$/.test(h));
  assert.deepEqual([...new Set(hosts)], [], "real sites");
  const pictures = tableNames.flatMap((name) => db.table(name)).flatMap((r) => [r.logo_url, r.image_url, r.thumbnail_url, r.avatar_url, name(r)]).filter((u) => /^https?:/.test(u || ""));
  assert.deepEqual(pictures, [], "pictures loaded from a server");
});

// The file address of an asset row.
function name(row) {
  return row.mime ? row.url : null;
}

test("inbox attachments open without the server", () => {
  const files = db.table("conversation_messages").flatMap((m) => m.attachments || []);
  assert.deepEqual(files.filter((f) => f.private || f.mediaId || f.fileId || f.path), []);
});

test("money is in the workspace's currency, so totals add up", () => {
  const { currency } = db.table("workspace_settings")[0].general;
  for (const name of ["orders", "products", "carts", "deals", "payouts"]) {
    assert.deepEqual([...new Set(db.table(name).map((r) => r.currency))], [currency], name);
  }
});

test("segments hold people, and lead scores are spread out", () => {
  assert.deepEqual(db.table("segments").filter((s) => !s.contact_count).map((s) => s.name), []);
  const scores = db.table("contacts").map((c) => c.lead_score);
  for (const [min, max] of [[75, 100], [40, 74], [0, 39]]) {
    const share = scores.filter((s) => s >= min && s <= max).length / scores.length;
    assert.ok(share > 0.05 && share < 0.6, `${Math.round(share * 100)}% of contacts score ${min} to ${max}`);
  }
});

test("each completed purchase is an order in a store", () => {
  const orders = new Set(db.table("orders").map((o) => o.id));
  const purchases = db.table("tracked_events").filter((e) => e.name === "order_completed");
  assert.ok(purchases.length > 0);
  assert.deepEqual(purchases.filter((e) => !orders.has(e.properties.order_id)).map((e) => e.id), []);
});

test("team & roles hang together", () => {
  const roles = db.table("roles");
  const grants = db.table("role_grants");
  const people = new Set(db.table("profiles").map((p) => p.id));
  for (const key of ["owner", "admin", "manager", "member", "viewer"]) {
    assert.ok(roles.some((r) => r.key === key && r.is_system), `system role ${key} missing`);
  }
  for (const grant of grants) assert.ok(people.has(grant.user_id), `grant ${grant.id} has no profile`);
  const owner = roles.find((r) => r.key === "owner");
  assert.ok(
    grants.some((g) => g.user_id === db.table("profiles")[0].id && g.role_id === owner.id && g.status === "active"),
    "the visitor holds the owner role",
  );
  const granted = new Set(grants.map((g) => g.user_id));
  assert.ok(db.table("organization_users").some((m) => !granted.has(m.user)), "no org candidates for Add member");
});
