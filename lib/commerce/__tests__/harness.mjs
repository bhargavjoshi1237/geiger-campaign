// In-memory database for the store tests, with stand-ins for the SQL functions the import calls. The stand-ins
// follow supabase/migrations/20261223180000_store_connections.sql but don't prove the SQL itself.
import { register } from "node:module";

import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

// Plain Node can't find next/server or next/headers without their extension.
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, next) => next(/^next\\/(server|headers)$/.test(s) ? `${s}.js` : s, c);')}`);
Object.assign(process.env, { CAMPAIGN_SIGNING_SECRET: "test-secret", CAMPAIGN_PUBLIC_URL: "https://campaign.example.com/campaign" });
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

export const PROJECT = "11111111-1111-4111-8111-111111111111";
export const STORE = "33333333-3333-4333-8333-333333333333";
export const DAY = 86_400_000;
export const ago = (days) => new Date(Date.now() - days * DAY).toISOString();

export const storeRow = (extra = {}) => ({
  id: STORE, project_id: PROJECT, name: "Shop", platform: "woocommerce", domain: "shop.example.com", currency: "EUR", status: "pending",
  settings: {}, metadata: {}, secret_hint: "", deleted_at: null, last_error: null, last_error_at: null, created_at: ago(1), updated_at: ago(1), ...extra,
});

const rpc = {
  commerce_import_contacts({ db, args }) {
    const contacts = db.table("contacts");
    return args.p_rows.map((r) => {
      let row = contacts.find((c) => c.email === r.email && !c.deleted_at);
      const created = !row;
      if (!row) {
        row = { id: crypto.randomUUID(), project_id: args.p_project, email: r.email, first_name: r.first_name, last_name: r.last_name, status: r.status, source: "commerce", deleted_at: null };
        contacts.push(row);
      } else if (row.status === "pending" && r.status === "subscribed") row.status = "subscribed";
      return { email: r.email, contact_id: row.id, created };
    });
  },
  commerce_claim_coupon_code({ db, args }) {
    const coupon = db.table("coupons").find((c) => c.id === args.p_coupon && c.unique_codes && c.status === "active" && !c.deleted_at);
    if (!coupon) return null;
    const codes = db.table("coupon_codes").filter((c) => c.coupon_id === coupon.id && !c.deleted_at);
    const own = codes.find((c) => c.contact_id === args.p_contact && !c.redeemed_at);
    if (own) return own.code;
    const free = codes.find((c) => !c.contact_id && !c.claimed_at && !c.redeemed_at && (coupon.metadata?.storeSync?.status !== "live" || c.pushed_at));
    if (!free) return null;
    Object.assign(free, { contact_id: args.p_contact, claimed_at: new Date().toISOString() });
    return free.code;
  },
  commerce_recount_coupons: () => 0,
  commerce_redeem_coupon: () => ({ redeemed: false }),
};

// -> { db, table(name) }
export function memoryDb(tables = {}) {
  const getDb = createMemoryDb(() => ({ stores: [storeRow()], store_secrets: [], store_imports: [], ...tables }));
  const defaults = (table, row) => ({ metadata: {}, deleted_at: null, ...(table === "store_imports" ? { status: "running", stage: "products", counts: {}, totals: {}, cursor: null, attempts: 0, lease_token: null, lease_until: null } : {}), ...row });
  const db = createMemoryClient({ getDb, user: { id: "u1" }, defaults, rpc });
  return { db, table: (name) => getDb().table(name) };
}

// A WooCommerce shop that answers from arrays. `calls` lists every request made.
export function fakeWoo({ products = [], customers = [], orders = [], fail = null } = {}) {
  const calls = [];
  const hooks = [];
  const answer = (status, data, headers = {}) => ({ status, ok: status < 300, headers, text: JSON.stringify(data), json: () => data });
  const request = async (url, { method = "GET", body = null, headers = {} } = {}) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace(/^.*\/wp-json\/wc\/v3\//, "");
    calls.push({ method, path, query: Object.fromEntries(searchParams), body: body ? JSON.parse(body) : null, headers });
    const broken = fail?.(calls.at(-1), calls.length);
    if (broken) return broken instanceof Error ? Promise.reject(broken) : answer(broken.status, broken.data ?? {});
    if (path === "settings/general/woocommerce_currency") return answer(200, { value: "EUR" });
    if (path.startsWith("webhooks")) {
      if (method === "POST") {
        hooks.push({ id: hooks.length + 1, ...JSON.parse(body) });
        return answer(201, hooks.at(-1));
      }
      return answer(200, method === "GET" ? hooks : {});
    }
    const rows = { products, customers, orders }[path];
    if (!rows) return answer(404, { code: "rest_no_route" });
    const per = Number(searchParams.get("per_page"));
    const page = Number(searchParams.get("page") || 1);
    return answer(200, rows.slice((page - 1) * per, page * per), { "x-wp-total": String(rows.length) });
  };
  return { request, calls, hooks };
}

export const wooOrder = (id, extra = {}) => ({
  id, number: String(id), status: "completed", currency: "EUR", total: "50.00", discount_total: "0", shipping_total: "0", total_tax: "0",
  date_created_gmt: ago(100).slice(0, 19), date_modified_gmt: ago(90).slice(0, 19),
  billing: { email: `buyer${id % 40}@example.com`, first_name: "B", last_name: String(id) },
  line_items: [{ product_id: 1, name: "Cup", sku: "CUP", quantity: 1, price: 50 }], coupon_lines: [], refunds: [], ...extra,
});
