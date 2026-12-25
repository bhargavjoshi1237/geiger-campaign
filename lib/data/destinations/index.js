import { describeNetworkError, safeRequest } from "../net";
import { unseal } from "../vault";
import { bigquery } from "./bigquery";
import { s3 } from "./s3";
import { DestinationError } from "./shared";
import { snowflake } from "./snowflake";
import { webhook } from "./webhook";

// Every destination that rows are pushed to (server-only):
//   config(input, source)  -> the cleaned settings, or a DestinationError in words for the customer
//   credentials(input)     -> { value, hint }: what gets encrypted, and what may be shown of it
//   open({ config, credentials, source, request }) -> { prepare?(), send(batch) }
export const DESTINATIONS = { webhook, bigquery, snowflake, s3 };

// Warehouses take keys, which are stored encrypted; a webhook only has its signing secret.
export const isWarehouse = (destination) => ["bigquery", "snowflake", "s3"].includes(destination);

export const credentialContext = (syncId) => `warehouse_sync:${syncId}`;

// Settings can be changed from the browser, so they're checked again before every connection.
export function openDestination(sync, secret, { request = safeRequest, now } = {}) {
  const destination = DESTINATIONS[sync.destination];
  if (!destination) throw new DestinationError("This destination isn't available.");
  const config = destination.config(sync.config, sync.source);
  const credentials = isWarehouse(sync.destination) ? unseal(secret, credentialContext(sync.id)) : secret;
  if (!credentials) throw new DestinationError(isWarehouse(sync.destination) ? "The saved key can't be read any more. Enter it again under Destination." : "This sync has no signing secret. Make a new one under Destination.");
  return { batchRows: destination.batchRows || config.batchSize, ...destination.open({ config, credentials, source: sync.source, request, ...(now ? { now } : {}) }) };
}

// A failure in words the customer can act on; anything unexpected is logged and kept vague.
export function describeFailure(error) {
  if (error instanceof DestinationError) return error.message;
  if (error?.code || error?.name === "HostError") return describeNetworkError(error);
  console.error("[data.destination]", error);
  return error?.message || "The request failed.";
}
