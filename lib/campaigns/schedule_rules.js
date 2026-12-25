import {
  DEFAULT_SEND_TIME,
  localTimeDueAt,
  optimizedDueAt,
  safeTimeZone,
  zoneOffsetHours,
  zonedParts,
} from "./send_time";

// When a campaign and each of its recipients go out (isomorphic, pure): the send strategy, the moment a
// scheduled campaign is prepared, each recipient's due time, and the rule for campaigns that are too late.

const HOUR_MS = 3_600_000;
export const LATE_LIMIT_MS = 24 * HOUR_MS;
const MODES = ["now", "scheduled", "timezone", "optimized"];
// The first and last zones on Earth, in hours from UTC.
const FIRST_ZONE = 14;
const LAST_ZONE = -12;

// "2026-12-24" -> { year, month, day }, or null when it isn't a real date.
export function parseDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? { year, month, day } : null;
}

// The saved strategy (plus a request override); the workspace send-time default applies when none is chosen.
export function resolveStrategy(saved, override, sto = DEFAULT_SEND_TIME) {
  const merged = { ...(saved || {}), ...(override || {}) };
  const mode = MODES.includes(merged.mode) ? merged.mode : sto.enabled ? sto.strategy : "now";
  const fallbackHour = merged.fallbackHour == null ? NaN : Number(merged.fallbackHour);
  return {
    mode,
    date: mode === "timezone" && parseDay(merged.date) ? String(merged.date).trim() : null,
    localTime: merged.localTime || sto.localTime,
    fallbackTimezone: safeTimeZone(merged.fallbackTimezone, null),
    windowHours: Number(merged.windowHours) || sto.windowHours,
    fallbackHour: Number.isFinite(fallbackHour) ? fallbackHour : sto.fallbackHour,
    minOpens: Number(merged.minOpens) || sto.minOpens,
    explicitLocalTime: Boolean(merged.localTime),
  };
}

// The strategy a new campaign starts with when "Optimize by default" is on; {} means "send when launched".
export function defaultStrategy(sto) {
  if (!sto?.enabled) return {};
  if (sto.strategy === "timezone") return { mode: "timezone", date: null, localTime: sto.localTime || DEFAULT_SEND_TIME.localTime, fallbackTimezone: null };
  return { mode: "optimized", windowStart: null, windowHours: Number(sto.windowHours) || DEFAULT_SEND_TIME.windowHours };
}

const localInstant = (plan, offsetHours) => {
  const day = parseDay(plan.date);
  if (!day) return null;
  const [hour, minute] = String(plan.localTime || "09:00").split(":").map(Number);
  return Date.UTC(day.year, day.month - 1, day.day, hour || 0, minute || 0) - offsetHours * HOUR_MS;
};

// A dated time-zone send: when the first and the last zone on Earth reach it (ms), or null.
export function timezoneSpan(plan) {
  if (plan?.mode !== "timezone") return null;
  const first = localInstant(plan, FIRST_ZONE);
  return first == null ? null : { first, last: localInstant(plan, LAST_ZONE) };
}

// When a scheduled campaign must be prepared (ms). Time-zone sends start with the first zone to get there.
export function preparesAt(plan, scheduledAt, workspaceZone = "UTC") {
  const at = new Date(scheduledAt).getTime();
  if (plan.mode !== "timezone") return at;
  const span = timezoneSpan(plan);
  if (span) return span.first;
  return at - (FIRST_ZONE - zoneOffsetHours(workspaceZone, at)) * HOUR_MS;
}

// A scheduled campaign more than a day late is reported as missed instead of going out by surprise.
export function isMissed(dueMs, now = Date.now()) {
  return Number.isFinite(dueMs) && now - dueMs > LATE_LIMIT_MS;
}

export function missedReason(dueMs, timeZone = "UTC") {
  const zone = safeTimeZone(timeZone);
  const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(new Date(dueMs));
  return `Missed: it was due ${when} (${zone}) and couldn't start within 24 hours, so nothing was sent. You can still send it now or pick a new time.`;
}

// A send nobody has worked on for over a day (the scheduler was off) waits for a person instead of resuming.
export function isStalled({ lastWorkedAt, throttledUntil = null }, now = Date.now()) {
  const last = Math.max(Date.parse(lastWorkedAt || "") || 0, Date.parse(throttledUntil || "") || 0);
  return last > 0 && now - last > LATE_LIMIT_MS;
}

// The instant one recipient is due under the send's strategy, before quiet hours.
export function recipientDueAt(contact, { plan, start, profiles = null, workspaceZone = "UTC", scheduledFor = null }) {
  const zone = safeTimeZone(contact?.timezone, safeTimeZone(plan.fallbackTimezone, workspaceZone));
  if (plan.mode === "timezone") {
    let date = parseDay(plan.date);
    let localTime = plan.localTime;
    if (!date && scheduledFor) {
      const p = zonedParts(scheduledFor, workspaceZone);
      date = { year: p.year, month: p.month, day: p.day };
      if (!plan.explicitLocalTime) localTime = `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
    }
    return localTimeDueAt({ start, localTime, date, timeZone: zone });
  }
  if (plan.mode === "optimized") return optimizedDueAt({ contactId: contact.id, start, profiles, settings: plan, timeZone: zone }).at;
  return new Date(start);
}
