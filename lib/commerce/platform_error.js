import { describeNetworkError } from "@/lib/data/net";

// One failed call to a store's API. `retryable` means the same call may work later (busy, down, timed out);
// anything else needs the customer to change something, and `message` says what.
export class PlatformError extends Error {
  constructor(message, { retryable = false, code = null, retryAfterMs = null } = {}) {
    super(message);
    this.name = "PlatformError";
    this.retryable = retryable;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export function networkError(error, label) {
  if (error instanceof PlatformError) return error;
  const permanent = error?.code === "HOST_NOT_ALLOWED" || error?.code === "ENOTFOUND";
  return new PlatformError(`Couldn't reach ${label}: ${describeNetworkError(error)}`, { retryable: !permanent, code: error?.code || "network" });
}

export function retryAfter(headers) {
  const seconds = Number(headers?.["retry-after"]);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 120) * 1000 : null;
}
