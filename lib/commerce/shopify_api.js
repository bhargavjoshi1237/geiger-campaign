import { safeRequest } from "@/lib/data/net";
import { fromShopify } from "./adapters";
import { SHOPIFY_TOPICS } from "./platforms";
import { PlatformError, networkError, retryAfter } from "./platform_error";

// Shopify Admin API client (server-only, GraphQL). Two ways in: an app from the Dev Dashboard (client id and
// secret, swapped for a day-long token on every connect) or an older custom app made in the Shopify admin
// (a fixed Admin API token). Pages come back as the same normalized records webhooks produce.

export const SHOPIFY_API_VERSION = "2026-10";
export const SHOPIFY_REQUIRED_SCOPES = ["read_products", "read_orders", "read_customers"];
const LABEL = "Shopify";
const PAGE_SIZES = { products: 40, customers: 80, orders: 12 };
const LINE_ITEMS = 10;
// Shopify answers a page that is too heavy for it with one of these; a smaller page gets through.
const TOO_HEAVY = ["MAX_COST_EXCEEDED", "INTERNAL_SERVER_ERROR"];
const LOCKED = "Shopify has locked or frozen this store.";
const CUSTOMER_DATA = "Shopify isn't sharing this store's customers and orders with the app yet. In the Dev Dashboard open the app, go to Settings → Access requests → Protected customer data access, choose customer data with name, email, phone and address, request access, then connect again.";

// "https://Acme.myshopify.com/admin" -> "acme.myshopify.com"; null when it isn't a myshopify address.
export function shopDomain(value) {
  const raw = String(value || "").trim().toLowerCase();
  const admin = /admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]*)/.exec(raw);
  if (admin) return `${admin[1]}.myshopify.com`;
  const host = raw.replace(/^https?:\/\//, "").split(/[/?#]/)[0];
  if (/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host)) return host;
  return /^[a-z0-9][a-z0-9-]*$/.test(host) ? `${host}.myshopify.com` : null;
}

const amount = (bag) => bag?.shopMoney?.amount ?? null;
const lower = (v) => (v ? String(v).toLowerCase() : null);

// GraphQL nodes -> the REST shape webhooks use, so one mapper covers both ----------------------------------

export function productPayload(node) {
  const variant = node.variants?.nodes?.[0] || {};
  return {
    id: node.legacyResourceId,
    title: node.title,
    handle: node.handle,
    product_type: node.productType,
    tags: node.tags || [],
    status: lower(node.status),
    published_at: node.publishedAt,
    created_at: node.createdAt,
    updated_at: node.updatedAt,
    image: node.featuredMedia?.preview?.image?.url ? { src: node.featuredMedia.preview.image.url } : null,
    variants: [
      {
        sku: variant.sku,
        price: node.priceRangeV2?.minVariantPrice?.amount ?? 0,
        compare_at_price: compareAt(node),
        inventory_management: node.tracksInventory ? "shopify" : null,
        inventory_quantity: node.totalInventory ?? 0,
      },
    ],
  };
}

function compareAt(node) {
  const price = Number(node.priceRangeV2?.minVariantPrice?.amount || 0);
  const before = Number(node.compareAtPriceRange?.minVariantCompareAtPrice?.amount || 0);
  return before > price ? before : null;
}

const CONSENT = { SUBSCRIBED: "subscribed", UNSUBSCRIBED: "unsubscribed", REDACTED: "unsubscribed" };

export function customerRecord(node) {
  return {
    externalId: String(node.legacyResourceId),
    email: lower(node.defaultEmailAddress?.emailAddress),
    firstName: node.firstName || "",
    lastName: node.lastName || "",
    phone: node.defaultPhoneNumber?.phoneNumber || null,
    status: CONSENT[node.defaultEmailAddress?.marketingState] || "pending",
  };
}

export function orderPayload(node) {
  const customer = node.customer;
  return {
    id: node.legacyResourceId,
    name: node.name,
    created_at: node.createdAt,
    processed_at: node.processedAt,
    updated_at: node.updatedAt,
    cancelled_at: node.cancelledAt,
    financial_status: lower(node.displayFinancialStatus),
    fulfillment_status: lower(node.displayFulfillmentStatus),
    currency: node.currencyCode,
    subtotal_price: amount(node.subtotalPriceSet),
    total_discounts: amount(node.totalDiscountsSet),
    total_shipping_price_set: { shop_money: { amount: amount(node.totalShippingPriceSet) } },
    total_tax: amount(node.totalTaxSet),
    total_price: amount(node.totalPriceSet),
    discount_codes: (node.discountCodes || []).map((code) => ({ code })),
    email: node.email,
    phone: node.phone,
    customer: customer
      ? {
          email: customer.defaultEmailAddress?.emailAddress,
          first_name: customer.firstName,
          last_name: customer.lastName,
          phone: customer.defaultPhoneNumber?.phoneNumber,
          email_marketing_consent: customer.defaultEmailAddress ? { state: lower(customer.defaultEmailAddress.marketingState) } : null,
        }
      : null,
    line_items: (node.lineItems?.nodes || []).map((l) => ({
      product_id: l.product?.legacyResourceId ?? null,
      title: l.title,
      sku: l.sku,
      quantity: l.quantity,
      price: amount(l.originalUnitPriceSet),
    })),
    // Only the ids: the refunded total comes from the order itself.
    refunds: (node.refunds || []).map((r) => ({ id: r.legacyResourceId })),
  };
}

// Queries --------------------------------------------------------------------------------------------------

const LINE_FIELDS = "nodes { title sku quantity product { legacyResourceId } originalUnitPriceSet { shopMoney { amount } } } pageInfo { hasNextPage endCursor }";

const QUERIES = {
  products: `query($first: Int!, $after: String, $query: String) { products(first: $first, after: $after, query: $query, sortKey: ID) {
    nodes { legacyResourceId title handle productType tags status publishedAt createdAt updatedAt onlineStoreUrl totalInventory tracksInventory
      featuredMedia { preview { image { url } } } priceRangeV2 { minVariantPrice { amount } }
      compareAtPriceRange { minVariantCompareAtPrice { amount } } variants(first: 1) { nodes { sku } } }
    pageInfo { hasNextPage endCursor } } }`,
  customers: `query($first: Int!, $after: String, $query: String) { customers(first: $first, after: $after, query: $query, sortKey: ID) {
    nodes { legacyResourceId firstName lastName defaultEmailAddress { emailAddress marketingState } defaultPhoneNumber { phoneNumber } }
    pageInfo { hasNextPage endCursor } } }`,
  orders: `query($first: Int!, $after: String, $query: String) { orders(first: $first, after: $after, query: $query, sortKey: ID) {
    nodes { id legacyResourceId name email phone createdAt processedAt updatedAt cancelledAt displayFinancialStatus displayFulfillmentStatus
      currencyCode discountCodes subtotalPriceSet { shopMoney { amount } } totalDiscountsSet { shopMoney { amount } }
      totalShippingPriceSet { shopMoney { amount } } totalTaxSet { shopMoney { amount } } totalPriceSet { shopMoney { amount } }
      totalRefundedSet { shopMoney { amount } } refunds(first: 5) { legacyResourceId }
      customer { firstName lastName defaultEmailAddress { emailAddress marketingState } defaultPhoneNumber { phoneNumber } }
      lineItems(first: ${LINE_ITEMS}) { ${LINE_FIELDS} } }
    pageInfo { hasNextPage endCursor } } }`,
};

const MORE_LINES = `query($id: ID!, $after: String) { order(id: $id) { lineItems(first: 50, after: $after) { ${LINE_FIELDS} } } }`;
const SHOP = `query { shop { name currencyCode myshopifyDomain } currentAppInstallation { accessScopes { handle } } }`;
// Asks for every kind of customer detail once, because Shopify allows each one separately.
const PROBE = `query { orders(first: 1) { nodes { id } } customers(first: 1) { nodes { id firstName defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } defaultAddress { address1 } } } }`;
const COUNTS = `query { productsCount { count precision } customersCount { count precision } ordersCount { count precision } }`;
const LIST_HOOKS = `query($after: String) { webhookSubscriptions(first: 50, after: $after) { nodes { id topic uri } pageInfo { hasNextPage endCursor } } }`;
const ADD_HOOK = `mutation($topic: WebhookSubscriptionTopic!, $hook: WebhookSubscriptionInput!) {
  webhookSubscriptionCreate(topic: $topic, webhookSubscription: $hook) { webhookSubscription { id } userErrors { field message } } }`;
const DROP_HOOK = `mutation($id: ID!) { webhookSubscriptionDelete(id: $id) { deletedWebhookSubscriptionId userErrors { field message } } }`;

export const topicEnum = (topic) => topic.toUpperCase().replace(/\W/g, "_");

const TOKEN_ERRORS = {
  shop_not_permitted: "Shopify says the app and the store aren't in the same Shopify organization. Create the app from the organization that owns the store.",
  app_not_installed: "The app isn't installed on this store yet. Install it from the Dev Dashboard, then connect again.",
  application_cannot_be_found: "Shopify doesn't know this client ID. Copy it again from the app's settings.",
  invalid_client: "Shopify didn't accept the client ID and secret. Copy both again from the app's settings.",
};

export function shopifyClient({ shop, clientId = null, clientSecret = null, accessToken = null }, { request = safeRequest } = {}) {
  let token = accessToken;

  async function signIn(timeoutMs) {
    let res;
    try {
      res = await request(`https://${shop}/admin/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }).toString(),
        timeoutMs,
      });
    } catch (error) {
      throw networkError(error, LABEL);
    }
    const body = res.json();
    if (!res.ok || !body?.access_token) {
      if (res.status === 429 || res.status >= 500) throw new PlatformError("Shopify is busy.", { retryable: true, retryAfterMs: retryAfter(res.headers) });
      const known = Object.keys(TOKEN_ERRORS).find((key) => body?.error === key || res.text.includes(key));
      if (known) throw new PlatformError(TOKEN_ERRORS[known], { code: known });
      if (res.status === 402 || res.status === 423) throw new PlatformError(LOCKED, { code: "store_locked" });
      if (res.status === 404) throw new PlatformError(`There's no Shopify store at ${shop}.`, { code: "not_found" });
      throw new PlatformError("Shopify didn't accept the client ID and secret. Check both, and that the app is installed on this store.", { code: "sign_in" });
    }
    token = body.access_token;
  }

  // `partial` lets a page through when Shopify hides only some fields (customer data needs its own approval).
  async function graphql(query, variables = {}, { timeoutMs = 20_000, partial = false } = {}) {
    for (let attempt = 0; ; attempt += 1) {
      if (!token) await signIn(timeoutMs);
      let res;
      try {
        res = await request(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
          body: JSON.stringify({ query, variables }),
          timeoutMs,
        });
      } catch (error) {
        throw networkError(error, LABEL);
      }
      if (res.status === 401 || res.status === 403) {
        if (clientId && attempt === 0) {
          token = null;
          continue;
        }
        throw new PlatformError("Shopify no longer accepts this app's access. Connect the store again.", { code: "access" });
      }
      if (res.status === 404) throw new PlatformError(`There's no Shopify store at ${shop}.`, { code: "not_found" });
      if (res.status === 402 || res.status === 423) throw new PlatformError(LOCKED, { code: "store_locked" });
      const body = res.json();
      if (res.status === 429 || res.status >= 500 || !body) throw new PlatformError("Shopify is busy.", { retryable: true, retryAfterMs: retryAfter(res.headers) });

      const errors = Array.isArray(body.errors) ? body.errors : body.errors ? [{ message: typeof body.errors === "string" ? body.errors : JSON.stringify(body.errors) }] : [];
      // Customer data the app isn't approved for comes back as an error without a code.
      const held = errors.some((e) => /not approved to (access|use)/i.test(e.message));
      if (errors.length) {
        const codes = errors.map((e) => (/not approved to (access|use)/i.test(e.message) ? "ACCESS_DENIED" : e.extensions?.code));
        if (codes.includes("THROTTLED")) throw new PlatformError("Shopify asked us to slow down.", { retryable: true, code: "THROTTLED", retryAfterMs: throttleWait(body.extensions?.cost) });
        if (codes.includes("MAX_COST_EXCEEDED")) throw new PlatformError("The page was too large for Shopify.", { retryable: true, code: "MAX_COST_EXCEEDED" });
        const denied = codes.every((c) => c === "ACCESS_DENIED");
        if (!(partial && denied && body.data)) {
          if (denied) throw new PlatformError(held ? CUSTOMER_DATA : `The app is missing a permission: ${errors[0].message}`, { code: "ACCESS_DENIED" });
          throw new PlatformError(`Shopify answered: ${errors[0].message}`, { retryable: codes.includes("INTERNAL_SERVER_ERROR"), code: codes[0] || "graphql" });
        }
      }
      return { data: body.data || {}, limited: errors.length > 0, held };
    }
  }

  async function verify() {
    const { data } = await graphql(SHOP);
    const scopes = (data.currentAppInstallation?.accessScopes || []).map((s) => s.handle);
    const has = (scope) => scopes.includes(scope) || scopes.includes(scope.replace(/^read_/, "write_"));
    const missing = SHOPIFY_REQUIRED_SCOPES.filter((s) => !has(s));
    const probe = missing.length ? null : await graphql(PROBE, {}, { partial: true });
    if (probe?.held && (!probe.data.orders || !probe.data.customers)) throw new PlatformError(CUSTOMER_DATA, { code: "customer_data" });
    return {
      name: data.shop?.name || shop,
      currency: data.shop?.currencyCode || null,
      address: data.shop?.myshopifyDomain || shop,
      scopes,
      missing,
      customerDetails: !probe?.held,
      canCreateCoupons: scopes.includes("write_discounts"),
      // Without this scope Shopify only shares the last 60 days of orders.
      allOrders: scopes.includes("read_all_orders"),
    };
  }

  async function counts() {
    const { data } = await graphql(COUNTS, {}, { partial: true });
    const exact = (c) => (c && (c.precision ?? "EXACT") === "EXACT" ? c.count : null);
    return { products: exact(data.productsCount), customers: exact(data.customersCount), orders: exact(data.ordersCount) };
  }

  async function restOfLines(node, timeoutMs) {
    let info = node.lineItems?.pageInfo;
    while (info?.hasNextPage) {
      const { data } = await graphql(MORE_LINES, { id: node.id, after: info.endCursor }, { timeoutMs });
      const page = data.order?.lineItems;
      if (!page) break;
      node.lineItems.nodes.push(...page.nodes);
      info = page.pageInfo;
    }
  }

  // cursor: null or JSON { since, size }. Shopify pages through 25,000 records at most, so each page asks for the
  // ids after the last one instead. Returns { records, cursor, limited } with cursor null at the end.
  async function fetchPage(kind, cursor, store, { timeoutMs = 20_000 } = {}) {
    const state = parseCursor(cursor);
    let size = Math.min(PAGE_SIZES[kind], state.size || PAGE_SIZES[kind]);
    for (;;) {
      let answer;
      try {
        answer = await graphql(QUERIES[kind], { first: size, after: state.after || null, query: state.since ? `id:>${state.since}` : null }, { timeoutMs, partial: true });
      } catch (error) {
        if (!TOO_HEAVY.includes(error.code) || size <= 1) throw error;
        size = Math.max(1, Math.floor(size / 2));
        continue;
      }
      const page = answer.data[kind];
      if (!page) throw new PlatformError(answer.held ? CUSTOMER_DATA : `The app isn't allowed to read ${kind}. Add read_${kind} to the app's permissions and install it again.`, { code: "ACCESS_DENIED" });
      const nodes = (page.nodes || []).filter(Boolean);
      if (kind === "orders") for (const node of nodes) await restOfLines(node, timeoutMs);
      const since = nodes.at(-1)?.legacyResourceId;
      const next = page.pageInfo?.hasNextPage ? JSON.stringify({ ...(since ? { since: String(since) } : { since: state.since, after: page.pageInfo.endCursor }), size }) : null;
      return { records: nodes.map((n) => toRecord(kind, n, store)), cursor: next, limited: answer.limited };
    }
  }

  async function listHooks() {
    const hooks = [];
    let after = null;
    do {
      const { data } = await graphql(LIST_HOOKS, { after });
      hooks.push(...(data.webhookSubscriptions?.nodes || []));
      after = data.webhookSubscriptions?.pageInfo?.hasNextPage ? data.webhookSubscriptions.pageInfo.endCursor : null;
    } while (after && hooks.length < 500);
    return hooks;
  }

  // Creates the missing webhooks. Returns { topics, failed: [{ topic, message }] }.
  async function registerWebhooks(url) {
    const existing = new Set((await listHooks()).filter((h) => h.uri === url).map((h) => h.topic));
    const result = { topics: [], failed: [] };
    for (const topic of SHOPIFY_TOPICS) {
      if (existing.has(topicEnum(topic))) {
        result.topics.push(topic);
        continue;
      }
      try {
        const { data } = await graphql(ADD_HOOK, { topic: topicEnum(topic), hook: { uri: url, format: "JSON" } });
        const problem = data.webhookSubscriptionCreate?.userErrors?.[0];
        if (problem) result.failed.push({ topic, message: problem.message });
        else result.topics.push(topic);
      } catch (error) {
        if (error.retryable) throw error;
        result.failed.push({ topic, message: error.message });
      }
    }
    return result;
  }

  async function removeWebhooks(url) {
    const mine = (await listHooks()).filter((h) => h.uri === url);
    for (const hook of mine) await graphql(DROP_HOOK, { id: hook.id });
    return mine.length;
  }

  return { platform: "shopify", graphql, verify, counts, fetchPage, registerWebhooks, removeWebhooks };
}

function throttleWait(cost) {
  const need = Number(cost?.requestedQueryCost) || 500;
  const have = Number(cost?.throttleStatus?.currentlyAvailable) || 0;
  const rate = Number(cost?.throttleStatus?.restoreRate) || 100;
  return Math.min(30_000, Math.max(1_000, Math.ceil(((need - have) / rate) * 1000)));
}

export function parseCursor(cursor) {
  if (!cursor) return {};
  try {
    const value = JSON.parse(cursor);
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function toRecord(kind, node, store) {
  if (kind === "customers") return customerRecord(node);
  if (kind === "products") {
    const [event] = fromShopify("products/update", productPayload(node), store);
    return { ...event.data, url: node.onlineStoreUrl || event.data.url };
  }
  const [event] = fromShopify("orders/updated", orderPayload(node), store);
  return { ...event.data, refundedAmount: Number(amount(node.totalRefundedSet) || 0) };
}
