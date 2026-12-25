import { randomUUID } from "node:crypto";

// Just enough of supabase-js over plain arrays for the acquisition and cart tests. Test-only.

const get = (row, path) => path.split("->>").reduce((v, key) => v?.[key.split("->")[0]], row);
const like = (pattern) =>
  new RegExp(`^${pattern.replace(/\\([\\%_])|([.*+?^${}()|[\]\\])|(%)|(_)/g, (_, esc, special, any, one) => (esc ? `\\${esc}` : special ? `\\${special}` : any ? ".*" : one ? "." : ""))}$`, "i");

class Query {
  constructor(db, table) {
    Object.assign(this, { db, table, filters: [], action: "select", options: {}, orders: [], window: null, one: null });
    db.tables[table] ??= [];
  }
  select(_columns, options = {}) {
    this.options = { ...this.options, ...options };
    return this;
  }
  insert(rows) {
    return Object.assign(this, { action: "insert", rows });
  }
  update(patch) {
    return Object.assign(this, { action: "update", patch });
  }
  upsert(rows, { onConflict }) {
    return Object.assign(this, { action: "upsert", rows, keys: onConflict.split(",") });
  }
  where(test) {
    this.filters.push(test);
    return this;
  }
  eq = (key, value) => this.where((r) => get(r, key) === value);
  neq = (key, value) => this.where((r) => get(r, key) !== value);
  is = (key, value) => this.where((r) => (get(r, key) ?? null) === value);
  in = (key, values) => this.where((r) => values.includes(get(r, key)));
  gte = (key, value) => this.where((r) => get(r, key) != null && get(r, key) >= value);
  gt = (key, value) => this.where((r) => get(r, key) != null && get(r, key) > value);
  lt = (key, value) => this.where((r) => get(r, key) != null && get(r, key) < value);
  contains = (key, part) => this.where((r) => Object.entries(part).every(([k, v]) => r[key]?.[k] === v));
  // Only .filter(column, "in", '("a","b")')
  filter = (key, _op, list) => this.in(key, JSON.parse(`[${list.slice(1, -1)}]`));
  lte = (key, value) => this.where((r) => get(r, key) != null && get(r, key) <= value);
  // Only the form the contact lookup uses: email.ilike."a@b.co",email.ilike."c@d.co"
  or(filters) {
    const patterns = [...filters.matchAll(/email\.ilike\."([^"]+)"/g)].map((m) => like(m[1]));
    return this.where((r) => patterns.some((p) => p.test(r.email ?? "")));
  }
  ilike = (key, pattern) => this.where((r) => like(pattern).test(get(r, key) ?? ""));
  order() {
    return this;
  }
  limit(n) {
    this.window = [0, n - 1];
    return this;
  }
  range(from, to) {
    this.window = [from, to];
    return this;
  }
  maybeSingle() {
    this.one = "maybe";
    return this;
  }
  single() {
    this.one = "single";
    return this;
  }
  run() {
    const rows = this.db.tables[this.table];
    const now = new Date().toISOString();
    const add = (row) => {
      const next = { id: randomUUID(), created_at: now, updated_at: now, deleted_at: null, ...row };
      rows.push(next);
      return next;
    };
    let out;
    const unique = this.db.unique?.[this.table];
    const taken = (row) => unique?.every((k) => row[k] != null) && rows.some((r) => unique.every((k) => r[k] === row[k]));
    if (this.action === "insert" && [].concat(this.rows).some(taken)) return { data: null, error: { code: "23505", message: "duplicate key" } };
    if (this.action === "insert") out = [].concat(this.rows).map(add);
    else if (this.action === "upsert") {
      out = [].concat(this.rows).map((row) => {
        const current = rows.find((r) => this.keys.every((k) => r[k] === row[k]));
        return current ? Object.assign(current, row) : add(row);
      });
    } else {
      out = rows.filter((r) => this.filters.every((f) => f(r)));
      if (this.action === "update") for (const row of out) Object.assign(row, this.patch, { updated_at: new Date().toISOString() });
    }
    const count = out.length;
    if (this.window) out = out.slice(this.window[0], this.window[1] + 1);
    if (this.options.head) return { data: null, count, error: null };
    const copy = structuredClone(out);
    if (this.one) return this.one === "single" && copy.length !== 1 ? { data: null, error: { message: "not one row" } } : { data: copy[0] ?? null, error: null };
    return { data: copy, count, error: null };
  }
  then(resolve, reject) {
    return Promise.resolve()
      .then(() => this.run())
      .then(resolve, reject);
  }
}

export class FakeDb {
  constructor(tables = {}) {
    this.tables = tables;
    this.bumps = [];
  }
  from(table) {
    return new Query(this, table);
  }
  schema() {
    return this;
  }
  async rpc(name, args) {
    this.bumps.push({ name, args });
    return { data: null, error: null };
  }
}

let current = null;
export const useDb = (db) => (current = db);
export const adminClient = () => current;
export const adminPublicClient = () => current;
export const isAdminConfigured = () => Boolean(current);
export const schemaClient = () => current;
export const publicClient = () => current;
export const isSupabaseConfigured = () => Boolean(current);
