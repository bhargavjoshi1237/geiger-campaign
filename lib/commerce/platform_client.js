import { unseal } from "@/lib/data/vault";
import { shopifyClient } from "./shopify_api";
import { wooClient } from "./woocommerce_api";
import { PlatformError } from "./platform_error";

// The API client for a connected store (server-only, service role): the only place stored credentials are opened.

export const credentialContext = (storeId) => `store:${storeId}`;

export function clientFor(platform, credentials, options) {
  if (platform === "shopify") return shopifyClient(credentials, options);
  if (platform === "woocommerce") return wooClient(credentials, options);
  throw new PlatformError("Custom stores have no API to call. Send their data as events instead.", { code: "unsupported" });
}

// Throws PlatformError when the store isn't connected with API credentials or they can't be read any more.
export async function storeClient(admin, store, options) {
  const { data, error } = await admin.from("store_secrets").select("credentials").eq("store_id", store.id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.credentials) throw new PlatformError("Connect this store with its API keys first.", { code: "not_connected" });
  const credentials = unseal(data.credentials, credentialContext(store.id));
  if (!credentials) throw new PlatformError("The saved keys can't be read any more. Enter them again.", { code: "credentials_unreadable" });
  return clientFor(store.platform, credentials, options);
}
