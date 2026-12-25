import { pagedSelect } from "@/lib/crm/paging";
import { fromTagId, ruleIdPrefix, setPath } from "@/lib/data/merge_fields";
import { MessageValueError } from "@/lib/data/message_error";
import { remember } from "@/lib/data/remember";
import { markupValue } from "@/lib/email/merge_tags";
import { workspaceFormatters } from "@/lib/settings/locale";
import { couponDisplayStatus } from "./coupons";
import { productListText, renderProductGridHtml } from "./email";
import { recommendForRule } from "./recommendations_server";

// Contract 8, store side (server-only): what coupon and product tags become for one recipient.
//   commerceMessageValues({ db, projectId, contact, tags, mode, cache, general, accent }) -> { coupon, products }
// `tags` come from featureTags() in lib/data/merge_fields.js. mode: "send" hands out single-use codes for good,
// "test" shows a sample code, "view" only shows a code the contact already has, an unused one first. `db` is the service role.

const COLUMNS = "id, code, status, starts_at, expires_at, usage_limit, used_count, unique_codes, store_id, metadata";
const WHY = { paused: "is paused", expired: "has expired", used_up: "has reached its usage limit" };

const loadCoupons = (db, projectId, cache) =>
  remember(cache, `coupons:${projectId}`, async () => {
    const { data, error } = await pagedSelect(() => db.from("coupons").select(COLUMNS).eq("project_id", projectId).is("deleted_at", null).order("id"), 20_000);
    if (error) throw new Error(error.message);
    return new Map(data.map((c) => [String(c.code).toUpperCase(), c]));
  });

const loadRules = (db, projectId, cache) =>
  remember(cache, `rules:${projectId}`, async () => {
    const { data, error } = await pagedSelect(() => db.from("recommendation_rules").select("id, name, strategy, filters, item_limit, store_id, status").eq("project_id", projectId).is("deleted_at", null).order("id"), 20_000);
    if (error) throw new Error(error.message);
    return data;
  });

const displayStatus = (row, now) =>
  couponDisplayStatus({ status: row.status, startsAt: row.starts_at, expiresAt: row.expires_at, usageLimit: row.usage_limit, usedCount: Number(row.used_count) || 0 }, now);

// The code one contact gets. Returns { code } or { problem } with the reason in words.
export async function couponCodeFor({ db, projectId, contact, coupon, mode = "send", now = new Date() }) {
  if (!coupon) return { problem: "no longer exists" };
  if (coupon.unique_codes && mode === "test") return { code: `${coupon.code}-EXAMPLE` };
  if (coupon.unique_codes && mode === "view") {
    if (!contact?.id) return { problem: "is only for contacts" };
    const { data, error } = await db.from("coupon_codes").select("code").eq("coupon_id", coupon.id).eq("contact_id", contact.id).is("deleted_at", null).order("redeemed_at", { ascending: false }).order("claimed_at", { ascending: true }).limit(1);
    if (error) throw new Error(error.message);
    return data?.[0] ? { code: data[0].code } : { problem: "wasn't given to this contact" };
  }
  const status = displayStatus(coupon, now);
  if (WHY[status] && mode === "send") return { problem: WHY[status] };
  if (!coupon.unique_codes) return { code: coupon.code };
  if (!contact?.id) return { problem: "is only for contacts" };
  const { data, error } = await db.rpc("commerce_claim_coupon_code", { p_project: projectId, p_coupon: coupon.id, p_contact: contact.id });
  if (error) throw new Error(error.message);
  return data ? { code: String(data) } : { problem: "has no unused codes left" };
}

// One rule's products for one contact: { items, html, text }. Empty when nothing can be recommended.
export async function productBlockFor({ db, projectId, contact, rule, cache = null, general = null, accent = "", productIds = [] }) {
  const { items } = await recommendForRule(
    db,
    projectId,
    { id: rule.id, strategy: rule.strategy, filters: rule.filters || {}, limit: rule.item_limit ?? rule.limit, storeId: rule.store_id ?? rule.storeId ?? null },
    { contactId: contact?.id || null, productIds, cache },
  );
  const format = workspaceFormatters(general);
  const columns = Number(rule.filters?.columns) || (items.length === 3 ? 3 : 2);
  return {
    items,
    html: renderProductGridHtml(items, { columns, format, accent: /^#[0-9a-f]{3,8}$/i.test(accent) ? accent : "#18181b" }),
    text: productListText(items, { format }),
  };
}

export async function commerceMessageValues({ db, projectId, contact, tags = [], mode = "send", cache = null, general = null, accent = "", now = new Date() }) {
  const values = {};
  for (const { key, fallback } of tags) {
    if (key.startsWith("coupon.")) {
      const name = fromTagId(key.slice("coupon.".length)).toUpperCase();
      const coupon = (await loadCoupons(db, projectId, cache)).get(name);
      const { code, problem } = await couponCodeFor({ db, projectId, contact, coupon, mode, now });
      // A message that promises a code never goes out without one, unless it says what to show instead.
      if (problem && mode === "send" && !fallback) throw new MessageValueError(`The coupon ${name} ${problem}.`);
      setPath(values, key, code || "");
    } else if (key.startsWith("products.")) {
      const prefix = ruleIdPrefix(key);
      const rule = prefix && (await loadRules(db, projectId, cache)).find((r) => String(r.id).replace(/-/g, "").startsWith(prefix));
      if (!rule || rule.status === "paused") continue;
      const { items, html, text } = await productBlockFor({ db, projectId, contact, rule, cache, general, accent });
      if (items.length) setPath(values, key, markupValue(html, text));
    }
  }
  return values;
}

// The same as sentences for a review screen; [] when the message names no coupon or all is well.
export async function couponWarnings({ db, projectId, tags, recipients = 0 }) {
  const list = await couponReadiness({ db, projectId, tags });
  return list.flatMap(({ code, fallback, left, problem }) => {
    const instead = fallback ? "They get your fallback text instead." : "They won't get this message.";
    if (problem) return [`The coupon ${code} ${problem}. ${fallback ? "Everyone gets your fallback text instead." : "Nobody gets this message until that's fixed."}`];
    if (left != null && left < recipients) return [`The coupon ${code} has ${left} unused codes for ${recipients} people, so some may go without one. ${instead}`];
    return [];
  });
}

// How many single-use codes are still free, and what is wrong with a coupon before anything is sent:
// [{ code, unique, left, problem }] for every coupon the message parts name.
export async function couponReadiness({ db, projectId, tags = [], now = new Date() }) {
  const names = tags.filter((t) => t.key.startsWith("coupon.")).map((t) => ({ name: fromTagId(t.key.slice(7)).toUpperCase(), fallback: t.fallback }));
  if (!names.length) return [];
  const coupons = await loadCoupons(db, projectId, null);
  return Promise.all(
    names.map(async ({ name, fallback }) => {
      const coupon = coupons.get(name);
      const status = coupon ? displayStatus(coupon, now) : null;
      const result = { code: name, fallback, unique: Boolean(coupon?.unique_codes), left: null, problem: coupon ? WHY[status] || null : "no longer exists" };
      if (!coupon?.unique_codes) return result;
      let query = db.from("coupon_codes").select("id", { count: "exact", head: true }).eq("coupon_id", coupon.id).is("contact_id", null).is("claimed_at", null).is("redeemed_at", null).is("deleted_at", null);
      if (coupon.metadata?.storeSync?.status === "live") query = query.not("pushed_at", "is", null);
      const { count, error } = await query;
      if (error) throw new Error(error.message);
      return { ...result, left: count ?? 0 };
    }),
  );
}
