import { overLimit } from "@/lib/acquisition/server/throttle";
import { clientIp } from "@/lib/acquisition/server/request";
import { ApiError } from "@/lib/server/http";

// Rate limits for the public (unauthenticated) channel routes: hits per caller IP in a sliding window on
// this instance. Routes that write rows also count recent rows in the database. Server-only.

export const tooManyRequests = (message = "Too many requests. Wait a moment and try again.") => new ApiError(429, message, "rate_limited");

export function limitByIp(request, name, { limit, windowMs = 60_000 }) {
  if (overLimit(`${name}:${clientIp(request) || "unknown"}`, { limit, windowMs })) throw tooManyRequests();
}

// The same window keyed by something other than an IP (a chat session, a webhook secret).
export function limitByKey(name, key, { limit, windowMs = 60_000 }) {
  if (overLimit(`${name}:${key}`, { limit, windowMs })) throw tooManyRequests();
}
