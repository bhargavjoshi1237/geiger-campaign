import { adminClient } from "@/lib/supabase/admin";
import { publicUrl } from "@/lib/server/urls";
import { ApiError, badRequest, notConfigured, notFound } from "@/lib/server/http";
import { requestUrlError } from "@/lib/data/net";
import { canSeal, seal } from "@/lib/data/vault";
import { generateStoreSecret, secretHint } from "./signature";
import { platformInfo } from "./platforms";
import { clientFor, credentialContext, storeClient } from "./platform_client";
import { PlatformError } from "./platform_error";
import { SHOPIFY_REQUIRED_SCOPES, shopDomain } from "./shopify_api";
import { storeBase } from "./woocommerce_api";

// Store connection details (server-only): the public ingest URL, the webhook signing secret, and the API
// credentials that let Geiger create the store's webhooks and read its history. Secrets and credentials live
// in campaign.store_secrets, readable by the service role only; credentials are encrypted as well.

export function ingestUrlFor(storeId) {
  return publicUrl(`/api/public/commerce/${storeId}/events`);
}

const bag = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

async function loadStore(db, projectId, storeId) {
  const { data, error } = await db.from("stores").select("*").eq("project_id", projectId).eq("id", storeId).is("deleted_at", null).maybeSingle();
  if (error) throw new ApiError(500, "Couldn't load the store.", "store_load_failed");
  if (!data) throw notFound("Store not found.");
  return data;
}

// What the browser may know about a connection. Never the keys, only the last characters of the public one.
function describe(store, overrides = {}) {
  const info = platformInfo(store.platform);
  const hint = overrides.hint ?? store.secret_hint ?? "";
  const api = bag(overrides.api ?? bag(store.metadata).connection);
  const ingestUrl = ingestUrlFor(store.id);
  return {
    storeId: store.id,
    platform: info.key,
    ingestUrl,
    // Stores can only reach a public https address, not a local one.
    reachable: !requestUrlError(ingestUrl),
    configured: Boolean(hint),
    hint,
    rotatedAt: overrides.rotatedAt ?? store.secret_rotated_at ?? null,
    secretSource: info.secretSource,
    signatureHeader: info.signatureHeader,
    topics: info.topics,
    apiSupported: info.key !== "custom",
    api: api.connectedAt
      ? {
          connectedAt: api.connectedAt,
          address: api.address || "",
          keyHint: api.keyHint || "",
          canCreateCoupons: Boolean(api.canCreateCoupons),
          allOrders: api.allOrders !== false,
          customerDetails: api.customerDetails !== false,
          webhooks: { topics: api.webhooks?.topics || [], failed: api.webhooks?.failed || [], checkedAt: api.webhooks?.checkedAt || null },
        }
      : null,
  };
}

export async function getStoreConnection(db, projectId, storeId) {
  return describe(await loadStore(db, projectId, storeId));
}

function requireAdmin() {
  const admin = adminClient();
  if (!admin) throw notConfigured("SUPABASE_SERVICE_ROLE_KEY isn't configured, so store keys can't be saved.");
  return admin;
}

// Generates (or, for Shopify, saves the pasted) signing secret. The generated secret is returned once.
export async function setStoreSecret(db, projectId, storeId, { secret: provided } = {}) {
  const store = await loadStore(db, projectId, storeId);
  const admin = requireAdmin();
  const info = platformInfo(store.platform);
  const connected = Boolean(bag(bag(store.metadata).connection).connectedAt);

  let secret;
  if (info.secretSource === "store") {
    if (connected) throw badRequest("Geiger created this store's webhooks with your app, so there's no secret to paste. Disconnect the app to set webhooks up by hand.");
    secret = String(provided || "").trim();
    if (secret.length < 16 || /\s/.test(secret)) {
      throw badRequest("Paste the webhook signing secret Shopify shows under Settings → Notifications → Webhooks.");
    }
  } else {
    secret = generateStoreSecret();
  }

  const { error } = await admin
    .from("store_secrets")
    .upsert({ project_id: projectId, store_id: store.id, secret }, { onConflict: "store_id" });
  if (error) throw new ApiError(500, "Couldn't save the signing secret.", "secret_save_failed");

  const rotatedAt = new Date().toISOString();
  const hint = secretHint(secret);
  const { error: updateError } = await db
    .from("stores")
    .update({ secret_hint: hint, secret_rotated_at: rotatedAt })
    .eq("id", store.id);
  if (updateError) throw new ApiError(500, "The secret was saved but the store couldn't be updated.", "store_update_failed");

  // Webhooks Geiger created keep signing with the old secret until they're given the new one.
  const synced = connected ? await refreshWebhooks(db, projectId, storeId).catch(() => null) : null;
  return { ...(synced || describe(store, { hint, rotatedAt })), secret: info.secretSource === "geiger" ? secret : null };
}

const clean = (v, max = 400) => String(v ?? "").trim().slice(0, max);

// The typed fields as client credentials, or a 400 naming what's wrong. Exported for tests.
export function readCredentials(platform, input = {}) {
  if (platform === "shopify") {
    const shop = shopDomain(input.address);
    if (!shop) throw badRequest("Enter the store's myshopify.com address, like acme.myshopify.com.");
    if (input.method === "token") {
      const accessToken = clean(input.accessToken);
      const apiSecret = clean(input.apiSecret);
      if (!/^shp[a-z]{2}_[A-Za-z0-9]+$/.test(accessToken)) throw badRequest("Paste the Admin API access token. It starts with shpat_.");
      if (apiSecret.length < 16 || /\s/.test(apiSecret)) throw badRequest("Paste the app's API secret key. Shopify signs its webhooks with it.");
      return { credentials: { shop, accessToken }, webhookSecret: apiSecret, keyHint: accessToken.slice(-4) };
    }
    const clientId = clean(input.clientId);
    const clientSecret = clean(input.clientSecret);
    if (clientId.length < 16 || /\s/.test(clientId)) throw badRequest("Paste the app's client ID.");
    if (clientSecret.length < 16 || /\s/.test(clientSecret)) throw badRequest("Paste the app's client secret.");
    return { credentials: { shop, clientId, clientSecret }, webhookSecret: clientSecret, keyHint: clientId.slice(-4) };
  }
  if (platform === "woocommerce") {
    const { base, error } = storeBase(input.address);
    if (error) throw badRequest(error);
    const consumerKey = clean(input.consumerKey);
    const consumerSecret = clean(input.consumerSecret);
    if (!/^ck_[A-Za-z0-9]+$/.test(consumerKey)) throw badRequest("Paste the consumer key. It starts with ck_.");
    if (!/^cs_[A-Za-z0-9]+$/.test(consumerSecret)) throw badRequest("Paste the consumer secret. It starts with cs_.");
    return { credentials: { base, consumerKey, consumerSecret }, webhookSecret: null, keyHint: consumerKey.slice(-4) };
  }
  throw badRequest("Custom stores send events with the signing secret. There's nothing to sign in to.");
}

// Platform problems are the customer's to fix (their keys, their address), so they aren't a 500.
async function asApiError(run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof PlatformError) throw new ApiError(error.retryable ? 502 : 400, error.message, error.code || "store_api");
    throw error;
  }
}

async function saveConnection(db, store, api, extra = {}) {
  const { error } = await db
    .from("stores")
    .update({ ...extra, metadata: { ...bag(store.metadata), connection: api } })
    .eq("id", store.id);
  if (error) throw new ApiError(500, "Couldn't save the connection.", "store_update_failed");
}

async function createWebhooks(client, storeId, secret) {
  const url = ingestUrlFor(storeId);
  const checkedAt = new Date().toISOString();
  if (requestUrlError(url)) return { topics: [], failed: [{ topic: "all", message: "This Geiger address isn't public, so the store can't reach it." }], checkedAt };
  return { ...(await client.registerWebhooks(url, secret)), checkedAt };
}

// The same shop connected twice would store every order twice and double the revenue.
async function assertNotConnectedYet(db, projectId, storeId, address) {
  const { data, error } = await db.from("stores").select("name").eq("project_id", projectId).neq("id", storeId).is("deleted_at", null).eq("metadata->connection->>address", address).limit(1);
  if (error) throw new ApiError(500, "Couldn't check your other stores.", "store_check_failed");
  if (data?.length) throw new PlatformError(`This shop is already connected as "${data[0].name}". Connecting it twice would count every order twice.`, { code: "already_connected" });
}

// Checks the keys against the store, saves them encrypted and creates the webhooks.
export async function connectStore(db, projectId, storeId, input, { clientOptions, admin = requireAdmin() } = {}) {
  const store = await loadStore(db, projectId, storeId);
  if (!canSeal()) throw notConfigured("CAMPAIGN_SIGNING_SECRET isn't configured, so store keys can't be encrypted.");
  const { credentials, webhookSecret, keyHint } = readCredentials(store.platform, input);

  return asApiError(async () => {
    const client = clientFor(store.platform, credentials, clientOptions);
    const found = await client.verify();
    if (found.missing.length) {
      throw new PlatformError(`The app is missing ${found.missing.join(", ")}. It needs ${SHOPIFY_REQUIRED_SCOPES.join(", ")}. Add them in the app's settings, release the change, and accept it on the store.`, { code: "missing_scopes" });
    }
    await assertNotConnectedYet(db, projectId, store.id, found.address);

    const { data: current } = await admin.from("store_secrets").select("secret").eq("store_id", store.id).maybeSingle();
    const secret = webhookSecret || current?.secret || generateStoreSecret();
    const { error } = await admin
      .from("store_secrets")
      .upsert({ project_id: projectId, store_id: store.id, secret, credentials: seal(credentials, credentialContext(store.id)) }, { onConflict: "store_id" });
    if (error) throw new ApiError(500, "Couldn't save the store's keys.", "credentials_save_failed");

    const now = new Date().toISOString();
    const api = { connectedAt: now, address: found.address, keyHint, canCreateCoupons: found.canCreateCoupons, allOrders: found.allOrders, customerDetails: found.customerDetails !== false, webhooks: { topics: [], failed: [], checkedAt: null } };
    const columns = {
      secret_hint: secretHint(secret),
      ...(secret === current?.secret ? {} : { secret_rotated_at: now }),
      ...(found.currency ? { currency: found.currency } : {}),
      ...(store.domain ? {} : { domain: found.address }),
      status: "connected",
      last_error: null,
    };
    await saveConnection(db, store, api, columns);
    try {
      api.webhooks = await createWebhooks(client, store.id, secret);
    } catch (e) {
      if (!(e instanceof PlatformError)) throw e;
      api.webhooks = { topics: [], failed: [{ topic: "all", message: e.message }], checkedAt: new Date().toISOString() };
    }
    await saveConnection(db, store, api);
    return describe({ ...store, ...columns, metadata: { ...bag(store.metadata), connection: api } });
  });
}

// Creates any webhooks that are missing, with the saved keys.
export async function refreshWebhooks(db, projectId, storeId, { clientOptions, admin = requireAdmin() } = {}) {
  const store = await loadStore(db, projectId, storeId);
  return asApiError(async () => {
    const client = await storeClient(admin, store, clientOptions);
    const { data } = await admin.from("store_secrets").select("secret").eq("store_id", store.id).maybeSingle();
    const api = { ...bag(bag(store.metadata).connection), webhooks: await createWebhooks(client, store.id, data?.secret) };
    await saveConnection(db, store, api);
    return describe(store, { api });
  });
}

// Forgets the keys. The webhooks are removed from the store when it still answers.
export async function disconnectStore(db, projectId, storeId, { clientOptions, admin = requireAdmin() } = {}) {
  const store = await loadStore(db, projectId, storeId);
  let webhooksRemoved = false;
  try {
    const client = await storeClient(admin, store, clientOptions);
    await client.removeWebhooks(ingestUrlFor(store.id));
    webhooksRemoved = true;
  } catch (error) {
    if (!(error instanceof PlatformError)) console.error("[commerce.disconnect]", error);
  }
  await admin.from("store_secrets").update({ credentials: null }).eq("store_id", store.id);
  await admin.from("store_imports").update({ status: "cancelled", finished_at: new Date().toISOString(), lease_token: null, lease_until: null }).eq("store_id", store.id).eq("status", "running");
  const metadata = { ...bag(store.metadata) };
  delete metadata.connection;
  const { error } = await db.from("stores").update({ metadata }).eq("id", store.id);
  if (error) throw new ApiError(500, "The keys were removed but the store couldn't be updated.", "store_update_failed");
  return { ...describe({ ...store, metadata }), webhooksRemoved };
}
