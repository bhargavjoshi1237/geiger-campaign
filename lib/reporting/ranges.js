// Date ranges and time buckets shared by every reporting surface. Pure and isomorphic (screens, routes, the
// worker). Days, weeks and hours are the workspace's: callers pass Settings -> General's time zone, and the
// runtime's own zone is only the fallback.

import { safeTimeZone, zonedParts, zonedTimeToUtc } from "@/lib/automations/schedule";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const RANGE_OPTIONS = [
  { value: "7d", label: "Last 7 days", days: 7 },
  { value: "14d", label: "Last 14 days", days: 14 },
  { value: "30d", label: "Last 30 days", days: 30 },
  { value: "90d", label: "Last 90 days", days: 90 },
  { value: "180d", label: "Last 6 months", days: 180 },
  { value: "365d", label: "Last 12 months", days: 365 },
];

export const DEFAULT_RANGE = "30d";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function isRangeKey(value) {
  return RANGE_OPTIONS.some((o) => o.value === value);
}

export function rangeOption(key) {
  return RANGE_OPTIONS.find((o) => o.value === key) ?? RANGE_OPTIONS.find((o) => o.value === DEFAULT_RANGE);
}

export const rangeDays = (key) => rangeOption(key).days;
export const rangeLabel = (key) => rangeOption(key).label;

// Lower-cased period phrase for footers ("vs previous 30 days").
export const previousLabel = (key) => `vs previous ${rangeOption(key).label.replace(/^Last /, "").toLowerCase()}`;

export function toTime(value) {
  if (!value) return NaN;
  const t = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(t) ? t : NaN;
}

// --- Wall clock in a time zone -------------------------------------------------------------------

const zones = new Map();
let ownZone = null;

function resolveZone(timezone) {
  if (!timezone) return (ownZone ??= safeTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone));
  if (!zones.has(timezone)) zones.set(timezone, safeTimeZone(timezone));
  return zones.get(timezone);
}

function exactOffset(t, zone) {
  const p = zonedParts(t, zone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}

const offsets = new Map();

function offsetOnDay(day, zone) {
  const key = `${zone}|${day}`;
  if (!offsets.has(key)) offsets.set(key, exactOffset(day * DAY, zone));
  return offsets.get(key);
}

// Reports place tens of thousands of rows, so a zone's offset is looked up once per day; only days on which the
// clocks change are worked out row by row.
function offsetAt(t, zone) {
  const day = Math.floor(t / DAY);
  const before = offsetOnDay(day, zone);
  return before === offsetOnDay(day + 1, zone) ? before : exactOffset(t, zone);
}

// The local wall clock as a Date whose getUTC* fields hold the local values.
function wallClock(value, timezone) {
  const t = typeof value === "number" ? value : toTime(value);
  return new Date(Number.isFinite(t) ? t + offsetAt(t, resolveZone(timezone)) : NaN);
}

// The instant a wall-clock day begins.
const dayStart = (wall, timezone) =>
  zonedTimeToUtc({ year: wall.getUTCFullYear(), month: wall.getUTCMonth() + 1, day: wall.getUTCDate() }, resolveZone(timezone));

const mondayIndex = (wall) => (wall.getUTCDay() + 6) % 7;

// Monday-first weekday index (0 = Mon … 6 = Sun).
export const weekdayIndex = (date, timezone) => mondayIndex(wallClock(date, timezone));

export const hourOfDay = (date, timezone) => wallClock(date, timezone).getUTCHours();

// The wall-clock midnight `shift` calendar days away.
const wallDay = (wall, shift = 0) => new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() + shift));

function wallBucketStart(wall, bucket) {
  if (bucket === "month") return new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), 1));
  return wallDay(wall, bucket === "week" ? -mondayIndex(wall) : 0);
}

// --- Ranges ----------------------------------------------------------------------------------------

const BUCKETS_FOR_DAYS = (days) => (days <= 31 ? "day" : days <= 120 ? "week" : "month");

// The current window (today inclusive) plus the equally long window right before it, for deltas. The zone and
// locale travel with the range, so the buckets and labels made from it agree.
export function resolveRange(key = DEFAULT_RANGE, now = new Date(), { timezone, locale } = {}) {
  const option = rangeOption(key);
  const end = new Date(now);
  const today = wallDay(wallClock(end, timezone));
  const start = dayStart(wallDay(today, 1 - option.days), timezone);
  return {
    key: option.value,
    label: option.label,
    days: option.days,
    start,
    end,
    prevStart: dayStart(wallDay(today, 1 - 2 * option.days), timezone),
    prevEnd: new Date(start.getTime() - 1),
    bucket: BUCKETS_FOR_DAYS(option.days),
    timezone,
    locale,
  };
}

// The widest of several range keys, so one load covers every widget on a dashboard.
export function widestRange(keys) {
  return (keys || []).filter(isRangeKey).reduce((best, k) => (rangeDays(k) > rangeDays(best) ? k : best), DEFAULT_RANGE);
}

// ISO timestamp to load from so the previous period (for deltas) is covered, plus optional lookback days. A day is
// added because the period can start earlier in the workspace's zone than in this one.
export function loadSince(key, { lookbackDays = 0, now = new Date() } = {}) {
  return new Date(resolveRange(key, now, { timezone: "UTC" }).prevStart.getTime() - (lookbackDays + 1) * DAY).toISOString();
}

export function inWindow(value, start, end) {
  const t = toTime(value);
  return Number.isFinite(t) && t >= start.getTime() && t <= end.getTime();
}

const pad = (n) => String(n).padStart(2, "0");
const wallKey = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

function keyOfWall(wall, bucket) {
  if (bucket === "month") return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}`;
  if (bucket === "hour") return `${wallKey(wall)}T${pad(wall.getUTCHours())}`;
  return wallKey(wallBucketStart(wall, bucket));
}

// Pass range.timezone whenever the key is matched against buildBuckets(range).
export function bucketKey(value, bucket, timezone) {
  const t = toTime(value);
  return Number.isFinite(t) ? keyOfWall(wallClock(t, timezone), bucket) : null;
}

const labelFormats = new Map();

// Labels name a wall-clock day, so they are written from the UTC fields of that wall clock.
function bucketLabel(wall, bucket, locale = "en-US") {
  const key = `${locale}|${bucket === "month"}`;
  if (!labelFormats.has(key)) {
    labelFormats.set(key, new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "short", ...(bucket === "month" ? {} : { day: "numeric" }) }));
  }
  return labelFormats.get(key).format(wall);
}

// Ordered, gap-free buckets covering [range.start, range.end].
export function buildBuckets(range, bucket = range.bucket) {
  const out = [];
  let cursor = wallBucketStart(wallClock(range.start, range.timezone), bucket);
  let from = dayStart(cursor, range.timezone);
  while (from.getTime() <= range.end.getTime() && out.length < 800) {
    const next =
      bucket === "month" ? new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1)) : wallDay(cursor, bucket === "week" ? 7 : 1);
    const until = dayStart(next, range.timezone);
    out.push({
      key: keyOfWall(cursor, bucket),
      label: bucketLabel(cursor, bucket, range.locale),
      start: new Date(Math.max(from.getTime(), range.start.getTime())),
      end: new Date(Math.min(until.getTime() - 1, range.end.getTime())),
    });
    cursor = next;
    from = until;
  }
  return out;
}

export const hoursBetween = (from, to) => (toTime(to) - toTime(from)) / HOUR;
export const daysBetween = (from, to) => (toTime(to) - toTime(from)) / DAY;
export { HOUR, DAY };
