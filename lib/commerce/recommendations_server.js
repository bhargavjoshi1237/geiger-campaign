import { pagedSelect } from "@/lib/crm/paging";
import { remember } from "@/lib/data/remember";
import { STRATEGY_INFO, recommendProducts } from "./recommendations";

// Server-side recommendations: load just the rows a rule needs (paged past PostgREST's row cap), then
// rank them with the pure lib/commerce/recommendations.js. Used by the preview route and by product blocks
// in messages (db may be user-scoped or the service role).

const DAY = 86_400_000;
const MAX_PRODUCTS = 20_000;
const MAX_ORDERS = 10_000;
const ORDER_COLUMNS = "id, store_id, contact_id, items, status, placed_at, created_at";

const strategyOf = (rule) => (STRATEGY_INFO[rule?.strategy] ? rule.strategy : "bestsellers");
const daysOf = (rule) => Math.min(365, Math.max(1, Math.trunc(Number(rule?.filters?.days) || STRATEGY_INFO[strategyOf(rule)].defaultDays)));

async function rowsOf(build, max) {
  const { data, error } = await pagedSelect(build, max);
  if (error) throw new Error(error.message);
  return data;
}

// What every shopper's answer is ranked from: { products, orders }.
async function loadStoreData(db, projectId, rule, now) {
  const since = new Date(now.getTime() - (strategyOf(rule) === "trending" ? 2 : 1) * daysOf(rule) * DAY).toISOString();
  const [products, orders] = await Promise.all([
    rowsOf(() => {
      let q = db
        .from("products")
        .select("id, store_id, external_id, title, price, compare_at_price, currency, image_url, url, inventory, categories, status, published_at, created_at")
        .eq("project_id", projectId)
        .eq("status", "active")
        .is("deleted_at", null)
        .order("id");
      if (rule?.storeId) q = q.eq("store_id", rule.storeId);
      return q;
    }, MAX_PRODUCTS),
    rowsOf(
      () => db.from("orders").select(ORDER_COLUMNS).eq("project_id", projectId).is("deleted_at", null).gte("placed_at", since).order("placed_at", { ascending: false }).order("id"),
      MAX_ORDERS,
    ),
  ]);
  return { products, orders };
}

// One shopper's own orders (any age) and product views: they drive exclusions and "also bought".
async function loadShopper(db, projectId, contactId) {
  const [orders, views] = await Promise.all([
    db.from("orders").select(ORDER_COLUMNS).eq("project_id", projectId).eq("contact_id", contactId).is("deleted_at", null).order("placed_at", { ascending: false }).limit(200),
    db
      .from("tracked_events")
      .select("id, name, contact_id, properties, occurred_at")
      .eq("project_id", projectId)
      .eq("contact_id", contactId)
      .eq("name", "product_viewed")
      .order("occurred_at", { ascending: false })
      .limit(200),
  ]);
  if (orders.error || views.error) throw new Error((orders.error || views.error).message);
  return { orders: orders.data || [], views: views.data || [] };
}

// Whether two shoppers can get different products from the rule.
export const isPersonal = (rule) => ["also_bought", "recently_viewed"].includes(strategyOf(rule)) || Boolean(rule?.filters?.excludePurchased);

// rule: { id, strategy, filters, limit, storeId }; context: { contactId, productIds, now, cache }. With a cache
// (a Map kept for one send) the store's products and orders are read once, not once per recipient.
export async function recommendForRule(db, projectId, rule, { contactId = null, productIds = [], now = null, cache = null } = {}) {
  const at = now ? new Date(now) : new Date();
  const key = `recommend:${projectId}:${rule?.storeId || ""}:${strategyOf(rule) === "trending" ? 2 : 1}:${daysOf(rule)}`;
  const shared = await remember(cache, key, () => loadStoreData(db, projectId, rule, at));
  const answer = (shopper) => {
    const known = shopper ? new Set(shared.orders.map((o) => o.id)) : null;
    const orders = shopper ? [...shared.orders, ...shopper.orders.filter((o) => !known.has(o.id))] : shared.orders;
    return recommendProducts(rule, { products: shared.products, orders, events: shopper?.views || [] }, { contactId, productIds, now: at.toISOString() });
  };
  if (contactId && isPersonal(rule)) return answer(await loadShopper(db, projectId, contactId));
  if (!rule?.id || productIds.length) return answer(null);
  return remember(cache, `recommended:${rule.id}`, async () => answer(null));
}
