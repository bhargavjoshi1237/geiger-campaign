// Retry rules for outbound messages (isomorphic, pure): which failures are worth another try, when, and
// whether the provider must see the same idempotency key again. A message whose outcome is unknown is only
// ever resent by email, where the provider drops a repeat of the same key, and only while it remembers keys.

export const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [60_000, 10 * 60_000, 60 * 60_000];
// Resend remembers idempotency keys for 24 hours; stay clear of the edge.
export const KEY_MEMORY_MS = 23 * 3_600_000;
// A delivery still "queued" after this long was interrupted, so its outcome is unknown.
export const STALE_QUEUED_MS = 10 * 60_000;

// Only answers that mean "not accepted, come back later"; a plain 5xx says nothing about whether it was sent.
const TEMPORARY = /\b(425|429|503)\b|rate.?limit|too many requests|temporar|try again|overloaded|service unavailable/i;
const UNKNOWN = /request_failed|outcome is unknown|time(d)?.?out|aborted|unable to fetch|could not be resolved|internal.?server.?error|application_error|concurrent.?idempotent|network/i;
// The provider already accepted this key with other content: the first attempt went out.
const ALREADY_ACCEPTED = /invalid.?idempotent|idempotency key.*(used|different)/i;

export const isTemporaryError = (error) => TEMPORARY.test(String(error || ""));

// What a failed email request means: { uncertain, temporary }.
export function classifyEmailFailure({ status = 0, error = "" } = {}) {
  const text = String(error || "");
  if (ALREADY_ACCEPTED.test(text)) return { uncertain: true, temporary: false };
  const uncertain = UNKNOWN.test(text) || (status >= 500 && /^HTTP \d+$/.test(text));
  return { uncertain, temporary: !uncertain && (status === 429 || isTemporaryError(text)) };
}

// Whether to try again. `manual` is a person asking, which skips the attempt limit and the "temporary" test.
// -> { retry: true, delayMs, sameKey } | { retry: false }
export function retryDecision({ channel, uncertain = false, temporary = false, error = "", attempts = 1, firstAttemptAt = null, manual = false, now = Date.now() }) {
  const delayMs = manual ? 0 : BACKOFF_MS[Math.min(Math.max(1, attempts), BACKOFF_MS.length) - 1];
  if (!manual && attempts >= MAX_ATTEMPTS) return { retry: false };
  if (uncertain) {
    if (channel !== "email" || ALREADY_ACCEPTED.test(String(error || ""))) return { retry: false };
    const first = Date.parse(firstAttemptAt || "");
    if (!Number.isFinite(first) || now + delayMs - first > KEY_MEMORY_MS) return { retry: false };
    return { retry: true, delayMs, sameKey: true };
  }
  if (!manual && !temporary && !isTemporaryError(error)) return { retry: false };
  return { retry: true, delayMs, sameKey: false };
}

// The provider's idempotency key for one attempt; a definite failure gets a fresh one so it isn't answered from memory.
export const providerKey = (base, version = 0) => (base ? (version ? `${base}:r${version}` : base) : null);

// Whether an existing delivery with this key may be sent again, and as what. -> { attempts, keyVersion, keyAt } | null
export function reusePlan(delivery, { channel, mode = null, now = Date.now() }) {
  if (!mode || !delivery) return null;
  const meta = delivery.metadata || {};
  const attempts = Number(meta.attempts) || 1;
  const keyVersion = Number(meta.keyVersion) || 0;
  const keyAt = meta.keyAt || delivery.created_at || null;
  const interrupted = delivery.status === "queued" && now - (Date.parse(delivery.updated_at || delivery.created_at || "") || now) > STALE_QUEUED_MS;
  if (!interrupted && delivery.status !== "failed" && delivery.status !== "not_sent") return null;
  const uncertain = interrupted || (delivery.status === "failed" && meta.uncertain === true);
  const decision = retryDecision({
    channel,
    uncertain,
    temporary: meta.temporary === true,
    error: delivery.error,
    attempts,
    firstAttemptAt: keyAt,
    manual: mode === "manual",
    now,
  });
  if (!decision.retry) return null;
  return decision.sameKey
    ? { attempts: attempts + 1, keyVersion, keyAt }
    : { attempts: mode === "manual" ? 1 : attempts + 1, keyVersion: keyVersion + 1, keyAt: new Date(now).toISOString() };
}
