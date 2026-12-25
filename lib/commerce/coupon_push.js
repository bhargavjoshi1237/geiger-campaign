import { ApiError, badRequest, notConfigured, notFound } from "@/lib/server/http";
import { adminClient } from "@/lib/supabase/admin";
import { shopifyDiscount, wooCoupon, wooExpiry } from "./coupon_terms";
import { storeClient } from "./platform_client";
import { PlatformError } from "./platform_error";

// Creates a coupon in the connected store and keeps it the same (server-only, service role). Unique codes go
// over in batches; every call works for a limited time and says whether more is left, so the browser repeats it.
// What the store has is kept in coupons.metadata.storeSync:
//   { storeId, storeName, platform, mode: shared|unique, group, externalId, status: live|error, error, notes, sent, paused, bulkId, syncedAt }

const SHOPIFY_BATCH = 250;
const WOO_BATCH = 50;
const COLUMNS = "id, project_id, store_id, code, kind, value, min_subtotal, usage_limit, per_customer_limit, starts_at, expires_at, unique_codes, status, metadata, created_at";

const ERRORS = "userErrors { field code message }";
const NODE = "codeDiscountNode { id }";
const Q = {
  basicCreate: `mutation($input: DiscountCodeBasicInput!) { result: discountCodeBasicCreate(basicCodeDiscount: $input) { ${NODE} ${ERRORS} } }`,
  basicUpdate: `mutation($id: ID!, $input: DiscountCodeBasicInput!) { result: discountCodeBasicUpdate(id: $id, basicCodeDiscount: $input) { ${NODE} ${ERRORS} } }`,
  shippingCreate: `mutation($input: DiscountCodeFreeShippingInput!) { result: discountCodeFreeShippingCreate(freeShippingCodeDiscount: $input) { ${NODE} ${ERRORS} } }`,
  shippingUpdate: `mutation($id: ID!, $input: DiscountCodeFreeShippingInput!) { result: discountCodeFreeShippingUpdate(id: $id, freeShippingCodeDiscount: $input) { ${NODE} ${ERRORS} } }`,
  activate: `mutation($id: ID!) { result: discountCodeActivate(id: $id) { ${NODE} ${ERRORS} } }`,
  deactivate: `mutation($id: ID!) { result: discountCodeDeactivate(id: $id) { ${NODE} ${ERRORS} } }`,
  remove: `mutation($id: ID!) { result: discountCodeDelete(id: $id) { deletedCodeDiscountId ${ERRORS} } }`,
  find: `query($code: String!) { codeDiscountNodeByCode(code: $code) { id codeDiscount { ... on DiscountCodeBasic { title } ... on DiscountCodeFreeShipping { title } } } }`,
  addCodes: `mutation($id: ID!, $codes: [DiscountRedeemCodeInput!]!) { result: discountRedeemCodeBulkAdd(discountId: $id, codes: $codes) { bulkCreation { id } ${ERRORS} } }`,
  addedCodes: `query($id: ID!) { discountRedeemCodeBulkCreation(id: $id) { done codes(first: ${SHOPIFY_BATCH}) { nodes { code errors { code message } } } } }`,
};

// The coupon row can be edited by members, so an id that could address anything but a discount is dropped.
const STORE_ID = { shopify: /^gid:\/\/shopify\/DiscountCodeNode\/\d+$/, woocommerce: /^\d+$/ };
const BULK_ID = /^gid:\/\/shopify\/DiscountRedeemCodeBulkCreation\/\d+$/;

function savedSync(earlier, platform) {
  const sync = { ...(earlier || {}) };
  if (!STORE_ID[platform]?.test(String(sync.externalId ?? ""))) sync.externalId = null;
  if (!BULK_ID.test(String(sync.bulkId ?? ""))) sync.bulkId = null;
  return sync;
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function mutate(client, query, variables) {
  const { data } = await client.graphql(query, variables);
  const [problem] = data.result?.userErrors || [];
  if (problem) throw new PlatformError(`Shopify answered: ${problem.message}`, { code: problem.code || "rejected" });
  return data.result;
}

// Shopify ------------------------------------------------------------------------------------------------

async function pushShopify(ctx, firstCode) {
  const { client, coupon, sync } = ctx;
  const { group, input, marker, notes } = shopifyDiscount(coupon, { currency: ctx.store.currency });
  if (sync.externalId && sync.group !== group) throw new PlatformError("Shopify can't switch a discount between free shipping and money off. Remove it from the store, then create it again.", { code: "kind" });
  const paused = coupon.status === "paused";
  if (sync.externalId) {
    if (sync.paused && !paused) await mutate(client, Q.activate, { id: sync.externalId });
    // The first code was set when the discount was made; the rest are only added, never renamed.
    const { code, ...rest } = input;
    if (!paused) await mutate(client, Q[`${group}Update`], { id: sync.externalId, input: coupon.unique_codes ? rest : { ...rest, code } });
  } else {
    if (paused) throw new PlatformError("Turn the coupon on before creating it in the store.", { code: "paused" });
    const wanted = coupon.unique_codes ? firstCode : input.code;
    if (!wanted) throw new PlatformError("Generate codes first, then create them in the store.", { code: "no_codes" });
    try {
      sync.externalId = (await mutate(client, Q[`${group}Create`], { input: { ...input, code: wanted } })).codeDiscountNode.id;
    } catch (error) {
      if (error.code !== "TAKEN") throw error;
      // Ours when an earlier answer got lost on the way; otherwise the merchant made it and it stays theirs.
      const { data } = await client.graphql(Q.find, { code: wanted });
      const found = data.codeDiscountNodeByCode;
      if (!found?.codeDiscount?.title?.includes(marker)) throw new PlatformError(`Shopify already has a discount with the code ${wanted}. Geiger left it alone.`, { code: "TAKEN" });
      sync.externalId = found.id;
    }
    if (coupon.unique_codes) await markPushed(ctx, [wanted]);
  }
  if (paused && !sync.paused) await mutate(client, Q.deactivate, { id: sync.externalId });
  Object.assign(sync, { group, paused, notes });
}

// One batch of codes. Shopify adds them in the background, so the id is kept until it says it's done.
async function addShopifyCodes(ctx) {
  const { client, sync, deadline } = ctx;
  if (!sync.bulkId) {
    const codes = await unpushed(ctx, SHOPIFY_BATCH);
    if (!codes.length) return false;
    const result = await mutate(client, Q.addCodes, { id: sync.externalId, codes: codes.map((code) => ({ code })) });
    sync.bulkId = result.bulkCreation.id;
    await saveSync(ctx);
  }
  while (Date.now() < deadline) {
    const { data } = await client.graphql(Q.addedCodes, { id: sync.bulkId });
    const bulk = data.discountRedeemCodeBulkCreation;
    if (bulk && !bulk.done) {
      await pause(ctx.pollMs);
      continue;
    }
    sync.bulkId = null;
    const nodes = bulk?.codes?.nodes || [];
    // "Taken" is a code from a batch whose answer got lost: it is in the store.
    const failed = nodes.filter((n) => n.errors?.length && !n.errors.every((e) => e.code === "TAKEN"));
    await markPushed(ctx, nodes.filter((n) => !failed.includes(n)).map((n) => n.code));
    await saveSync(ctx);
    if (failed.length) throw new PlatformError(`Shopify refused ${failed.length} codes: ${failed[0].errors[0].message}`, { code: "codes" });
    return true;
  }
  return true;
}

// WooCommerce --------------------------------------------------------------------------------------------

async function pushWoo(ctx) {
  const { client, coupon, sync } = ctx;
  const { body, marker, notes } = wooCoupon(coupon);
  const paused = coupon.status === "paused";
  if (!sync.externalId && !sync.sent && paused) throw new PlatformError("Turn the coupon on before creating it in the store.", { code: "paused" });
  if (coupon.unique_codes) {
    if (paused) notes.push("Codes already in WooCommerce still work at checkout. Geiger just stops giving them out.");
    if (sync.sent && sync.sent !== termsOf(coupon)) notes.push("Codes already in WooCommerce keep the old discount. New ones get the new one.");
    Object.assign(sync, { group: "coupon", paused, notes });
    return;
  }
  // WooCommerce has no pause, so a paused coupon is one that ran out long ago.
  const full = { ...body, code: coupon.code, date_expires: paused ? "2000-01-01T00:00:00Z" : wooExpiry(coupon) };
  if (sync.externalId) {
    try {
      await client.call(`coupons/${sync.externalId}`, { method: "PUT", body: full });
    } catch (error) {
      if (error.code !== "missing") throw error;
      throw new PlatformError("This coupon is no longer in WooCommerce. Remove the link, then create it again.", { code: "missing" });
    }
  } else {
    const { data: same } = await client.call("coupons", { query: { code: coupon.code } });
    const found = (same || []).find((c) => String(c.code).toLowerCase() === coupon.code.toLowerCase());
    if (found && !String(found.description || "").includes(marker)) throw new PlatformError(`WooCommerce already has a coupon with the code ${coupon.code}. Geiger left it alone.`, { code: "TAKEN" });
    const { data } = await client.call(found ? `coupons/${found.id}` : "coupons", { method: found ? "PUT" : "POST", body: full });
    sync.externalId = String(data.id);
  }
  Object.assign(sync, { group: "coupon", paused, notes });
}

async function addWooCodes(ctx) {
  const codes = await unpushed(ctx, WOO_BATCH);
  if (!codes.length || ctx.coupon.status === "paused") return false;
  const { body } = wooCoupon(ctx.coupon);
  const { data } = await ctx.client.call("coupons/batch", { method: "POST", body: { create: codes.map((code) => ({ ...body, code, date_expires: wooExpiry(ctx.coupon) })) }, timeoutMs: 45_000 });
  const answers = data.create || [];
  const failed = answers.filter((a) => a.error && a.error.code !== "woocommerce_rest_coupon_code_already_exists");
  const refused = new Set(answers.flatMap((a, i) => (failed.includes(a) ? [codes[i]] : [])));
  await markPushed(ctx, codes.slice(0, answers.length).filter((c) => !refused.has(c)));
  if (failed.length || !answers.length) throw new PlatformError(`WooCommerce refused ${failed.length || codes.length} codes: ${failed[0]?.error?.message || "it gave no reason"}`, { code: "codes" });
  return true;
}

// Shared pieces --------------------------------------------------------------------------------------------

const termsOf = (coupon) => JSON.stringify([coupon.code, coupon.kind, coupon.value, coupon.min_subtotal, coupon.usage_limit, coupon.per_customer_limit, coupon.starts_at, coupon.expires_at, coupon.status, coupon.unique_codes].map((v) => v ?? null));

const codeRows = (ctx) => ctx.admin.from("coupon_codes");

async function unpushed(ctx, limit) {
  const { data, error } = await codeRows(ctx).select("code").eq("coupon_id", ctx.coupon.id).is("pushed_at", null).is("redeemed_at", null).is("deleted_at", null).order("created_at").order("id").limit(limit);
  if (error) throw new Error(error.message);
  return (data || []).map((c) => c.code);
}

async function markPushed(ctx, codes) {
  for (let i = 0; i < codes.length; i += 100) {
    const { error } = await codeRows(ctx).update({ pushed_at: new Date().toISOString() }).eq("coupon_id", ctx.coupon.id).in("code", codes.slice(i, i + 100));
    if (error) throw new Error(error.message);
  }
}

async function saveSync(ctx, patch = {}) {
  const { error } = await ctx.admin
    .from("coupons")
    .update({ ...patch, metadata: { ...(ctx.coupon.metadata || {}), storeSync: ctx.sync } })
    .eq("id", ctx.coupon.id);
  if (error) throw new Error(error.message);
}

async function countCodes(ctx, refine) {
  const { count, error } = await refine(codeRows(ctx).select("id", { count: "exact", head: true }).eq("coupon_id", ctx.coupon.id).is("deleted_at", null));
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function load(db, projectId, couponId, admin, { storeId = null, clientOptions, budgetMs = 20_000, pollMs = 1_000 } = {}) {
  if (!admin) throw notConfigured("SUPABASE_SERVICE_ROLE_KEY isn't configured, so stores can't be reached.");
  // Read as the user first, so row access decides which coupon this may be.
  const { data: coupon, error } = await db.from("coupons").select(COLUMNS).eq("project_id", projectId).eq("id", couponId).is("deleted_at", null).maybeSingle();
  if (error) throw new ApiError(500, "Couldn't load the coupon.", "coupon_load_failed");
  if (!coupon) throw notFound("Coupon not found.");
  const earlier = coupon.metadata?.storeSync || null;
  const wanted = earlier?.storeId || coupon.store_id || storeId;
  if (!wanted) throw badRequest("Pick the store this coupon is for.");
  const { data: store } = await db.from("stores").select("id, name, platform, currency, metadata").eq("project_id", projectId).eq("id", wanted).is("deleted_at", null).maybeSingle();
  return { admin, coupon, store, earlier, sync: savedSync(earlier, store?.platform), clientOptions, deadline: Date.now() + budgetMs, pollMs };
}

const view = (sync) => ({ storeId: sync.storeId, storeName: sync.storeName, platform: sync.platform, status: sync.status, error: sync.error || null, notes: sync.notes || [], syncedAt: sync.syncedAt || null });

// Creates or updates the coupon in its store and sends codes for a while.
// -> { storeSync, total, pushed, more }. Call again while `more` is true.
export async function pushCoupon(db, projectId, couponId, { admin = adminClient(), ...options } = {}) {
  const ctx = await load(db, projectId, couponId, admin, options);
  const { coupon, store, sync } = ctx;
  if (!store) throw notFound("That store is no longer connected.");
  if (store.platform === "custom") throw badRequest("A custom store has no API, so create the code there yourself.");
  if (!store.metadata?.connection?.connectedAt) throw badRequest("Connect the store with its API keys first.");
  if (!store.metadata.connection.canCreateCoupons) throw badRequest(store.platform === "woocommerce" ? "The store's key can only read. Give it Read/Write permission in WooCommerce, then connect again." : "The store's app may not create discounts. Add the write_discounts scope, then connect again.");
  const mode = coupon.unique_codes ? "unique" : "shared";
  if (sync.mode && sync.mode !== mode) throw badRequest("The store has this coupon in its earlier form. Remove it from the store, then create it again.");

  Object.assign(sync, { storeId: store.id, storeName: store.name, platform: store.platform, mode });
  const terms = termsOf(coupon);
  const shopify = store.platform === "shopify";
  try {
    ctx.client = await storeClient(admin, store, ctx.clientOptions);
    if (sync.sent !== terms || sync.status !== "live") {
      if (shopify) await pushShopify(ctx, mode === "unique" ? (await unpushed(ctx, 1))[0] : null);
      else await pushWoo(ctx);
      Object.assign(sync, { sent: terms, status: "live", error: null, syncedAt: new Date().toISOString() });
      await saveSync(ctx, { store_id: store.id });
    }
    let more = mode === "unique";
    while (more && Date.now() < ctx.deadline) more = shopify ? await addShopifyCodes(ctx) : await addWooCodes(ctx);
    if (sync.error) {
      sync.error = null;
      await saveSync(ctx);
    }
    const [total, pushed] = mode === "unique" ? await Promise.all([countCodes(ctx, (q) => q), countCodes(ctx, (q) => q.not("pushed_at", "is", null))]) : [0, 0];
    return { storeSync: view(sync), total, pushed, more };
  } catch (error) {
    if (!(error instanceof PlatformError)) throw error;
    if (error.retryable) throw new ApiError(503, `${error.message} Try again in a minute.`, "store_busy");
    // What already works in the store stays usable; the problem is shown beside it.
    Object.assign(sync, { error: error.message, status: sync.sent ? "live" : "error", syncedAt: new Date().toISOString() });
    await saveSync(ctx);
    throw new ApiError(409, error.message, error.code || "store_refused");
  }
}

// Takes the discount out of the store and forgets the link. -> { removed, stays } where `stays` counts single-use
// codes WooCommerce keeps because they can only be deleted there one by one.
export async function unpushCoupon(db, projectId, couponId, { admin = adminClient(), ...options } = {}) {
  const ctx = await load(db, projectId, couponId, admin, options);
  const { coupon, store, sync } = ctx;
  let removed = false;
  let stays = 0;
  if (store && sync.externalId) {
    try {
      const client = await storeClient(admin, store, ctx.clientOptions);
      if (store.platform === "shopify") await mutate(client, Q.remove, { id: sync.externalId });
      else await client.call(`coupons/${sync.externalId}`, { method: "DELETE", query: { force: true } });
      removed = true;
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;
      if (error.retryable) throw new ApiError(503, `${error.message} Try again in a minute.`, "store_busy");
      removed = error.code === "missing";
    }
  }
  if (sync.mode === "unique" && !removed) stays = await countCodes(ctx, (q) => q.not("pushed_at", "is", null).is("redeemed_at", null));
  if (removed && sync.mode === "unique") {
    const { error } = await codeRows(ctx).update({ pushed_at: null }).eq("coupon_id", coupon.id).is("redeemed_at", null);
    if (error) throw new Error(error.message);
  }
  const metadata = { ...(coupon.metadata || {}) };
  delete metadata.storeSync;
  const { error } = await admin.from("coupons").update({ metadata }).eq("id", coupon.id);
  if (error) throw new Error(error.message);
  return { removed, stays };
}
