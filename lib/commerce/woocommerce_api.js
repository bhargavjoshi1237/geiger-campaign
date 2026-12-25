import { requestUrlError, safeRequest } from "@/lib/data/net";
import { fromWooCommerce } from "./adapters";
import { WOOCOMMERCE_TOPICS } from "./platforms";
import { PlatformError, networkError, retryAfter } from "./platform_error";

// WooCommerce REST client (server-only, wc/v3 over HTTPS with the store's own consumer key and secret).
// Pages come back as the same normalized records webhooks produce.

const LABEL = "your store";
const PER_PAGE = { products: 50, customers: 100, orders: 50 };

// "shop.example.com/store/" -> "https://shop.example.com/store". Throws nothing: { base, error }.
export function storeBase(value) {
  const raw = String(value || "").trim();
  if (!raw) return { base: null, error: "Enter your store's address." };
  if (/^http:\/\//i.test(raw)) return { base: null, error: "The store address must start with https://. WooCommerce keys aren't safe over http." };
  let url;
  try {
    url = new URL(/^https:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { base: null, error: "That doesn't look like a store address." };
  }
  const error = requestUrlError(url);
  if (error) return { base: null, error };
  const path = url.pathname.replace(/\/+$/, "").replace(/\/(wp-admin|wp-json)(\/.*)?$/, "");
  return { base: `${url.origin}${path}`, error: null };
}

export function wooClient({ base, consumerKey, consumerSecret }, { request = safeRequest } = {}) {
  const authorization = `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`).toString("base64")}`;

  async function call(path, { method = "GET", query = {}, body = null, timeoutMs = 25_000 } = {}) {
    const url = new URL(`${base}/wp-json/wc/v3/${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    let res;
    try {
      res = await request(url, {
        method,
        headers: { Authorization: authorization, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : null,
        timeoutMs,
      });
    } catch (error) {
      throw networkError(error, LABEL);
    }
    const data = res.json();
    if (res.ok && data != null) return { data, headers: res.headers };
    if (res.status >= 300 && res.status < 400) {
      const to = hostOf(res.headers.location);
      throw new PlatformError(to ? `The store sends visitors on to ${to}. Use that address instead.` : "The store address redirects somewhere else. Use the final address.", { code: "redirect" });
    }
    if (res.status === 401 || res.status === 403) {
      throw new PlatformError(
        method === "GET"
          ? "WooCommerce didn't accept the keys. Check both, and that the key has Read/Write permission. Some hosts block the Authorization header; ask yours if the keys are right."
          : "The key can't make changes. In WooCommerce, give it Read/Write permission.",
        { code: "access" },
      );
    }
    if (res.status === 404) {
      if (data?.code === "rest_no_route" || data == null) {
        throw new PlatformError("There's no WooCommerce API at that address. Check the address, that WooCommerce is active, and that Settings → Permalinks isn't set to Plain.", { code: "not_found" });
      }
      throw new PlatformError(data?.message || "Not found in WooCommerce.", { code: "missing" });
    }
    if (res.status === 429 || res.status >= 500) throw new PlatformError("Your store is busy or had an error.", { retryable: true, retryAfterMs: retryAfter(res.headers) });
    if (res.ok) throw new PlatformError("The store's answer wasn't WooCommerce data. Check the address.", { code: "not_woocommerce" });
    throw new PlatformError(data?.message || `WooCommerce answered with an error (${res.status}).`, { code: data?.code || "rejected" });
  }

  async function verify() {
    // Listing orders needs a working key; the currency lives in the store's settings.
    await call("orders", { query: { per_page: 1 } });
    let currency = null;
    try {
      const { data } = await call("settings/general/woocommerce_currency");
      currency = /^[A-Z]{3}$/.test(data?.value || "") ? data.value : null;
    } catch (error) {
      if (error.retryable) throw error;
    }
    return { name: new URL(base).host, currency, address: base.replace(/^https:\/\//, ""), scopes: [], missing: [], canCreateCoupons: await canWrite(), allOrders: true };
  }

  // An empty batch changes nothing, but WooCommerce refuses it when the key can only read.
  async function canWrite() {
    try {
      await call("coupons/batch", { method: "POST", body: {} });
      return true;
    } catch (error) {
      if (error.retryable) throw error;
      return false;
    }
  }

  async function counts() {
    const total = async (kind) => {
      const { headers } = await call(kind, { query: { per_page: 1, ...(kind === "orders" ? { status: "any" } : {}) } });
      const n = Number(headers["x-wp-total"]);
      return Number.isFinite(n) ? n : null;
    };
    return { products: await total("products"), customers: await total("customers"), orders: await total("orders") };
  }

  // cursor: null or the page number as text. Sorted by id, so records added meanwhile land on later pages.
  async function fetchPage(kind, cursor, store, { timeoutMs = 25_000 } = {}) {
    const page = Math.max(1, Math.trunc(Number(cursor) || 1));
    const { data } = await call(kind, {
      query: { per_page: PER_PAGE[kind], page, orderby: "id", order: "asc", ...(kind === "orders" ? { status: "any" } : {}) },
      timeoutMs,
    });
    const rows = Array.isArray(data) ? data : [];
    return { records: rows.map((row) => toRecord(kind, row, store)).filter(Boolean), cursor: rows.length === PER_PAGE[kind] ? String(page + 1) : null, limited: false };
  }

  async function listHooks() {
    const hooks = [];
    for (let page = 1; page <= 10; page += 1) {
      const { data } = await call("webhooks", { query: { per_page: 100, page } });
      hooks.push(...data);
      if (data.length < 100) break;
    }
    return hooks;
  }

  // Creates the missing webhooks and gives the ones already there the current secret.
  async function registerWebhooks(url, secret) {
    const existing = new Map((await listHooks()).filter((h) => h.delivery_url === url).map((h) => [h.topic, h]));
    const result = { topics: [], failed: [] };
    for (const topic of WOOCOMMERCE_TOPICS) {
      const found = existing.get(topic);
      try {
        if (found) await call(`webhooks/${found.id}`, { method: "PUT", body: { secret, status: "active" } });
        else await call("webhooks", { method: "POST", body: { name: `Geiger Campaign: ${topic}`, topic, delivery_url: url, secret, status: "active" } });
        result.topics.push(topic);
      } catch (error) {
        if (error.retryable) throw error;
        result.failed.push({ topic, message: error.message });
      }
    }
    return result;
  }

  async function removeWebhooks(url) {
    const mine = (await listHooks()).filter((h) => h.delivery_url === url);
    for (const hook of mine) await call(`webhooks/${hook.id}`, { method: "DELETE", query: { force: true } });
    return mine.length;
  }

  return { platform: "woocommerce", call, verify, counts, fetchPage, registerWebhooks, removeWebhooks };
}

function hostOf(location) {
  try {
    return new URL(location).host;
  } catch {
    return null;
  }
}

export function wooCustomerRecord(row) {
  const b = row.billing || {};
  return {
    externalId: String(row.id),
    email: String(row.email || b.email || "").trim().toLowerCase() || null,
    firstName: row.first_name || b.first_name || "",
    lastName: row.last_name || b.last_name || "",
    phone: b.phone || null,
    // WooCommerce doesn't record marketing consent, so nobody is subscribed on its word.
    status: "pending",
  };
}

function toRecord(kind, row, store) {
  if (kind === "customers") return wooCustomerRecord(row);
  const [event] = fromWooCommerce(kind === "products" ? "product.updated" : "order.updated", row, store);
  return event.type === "ignored" ? null : event.data;
}
