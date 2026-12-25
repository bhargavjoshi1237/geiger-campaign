// Number, rate, money and date formatting for reporting surfaces and report emails (pure, isomorphic), built on
// Settings -> General. Screens get a set through useReportFormat(); server code calls reportFormatters() itself.

import { workspaceFormatters } from "@/lib/settings/locale";

const DASH = "—";
const RELATIVE_UNITS = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

const known = (n) => n != null && Number.isFinite(n);
const fixed = (digits) => ({ minimumFractionDigits: digits, maximumFractionDigits: digits });

// general: { timezone, locale, currency }, in any state of completeness.
export function reportFormatters(general) {
  const f = workspaceFormatters(general);
  const ago = new Intl.RelativeTimeFormat("en", { numeric: "always" });

  const number = (n) => f.number(Math.round(Number(n) || 0));
  const compact = (n) => (Math.abs(Number(n) || 0) >= 10_000 ? f.compact(n) : number(n));

  // A 0..1 rate as a percentage; null renders as a dash (no denominator).
  const percent = (rate, digits) => {
    if (!known(rate)) return DASH;
    return f.number(rate, { style: "percent", ...fixed(digits ?? (rate !== 0 && Math.abs(rate) < 0.01 ? 2 : 1)) });
  };

  // Totals drop the cents on larger amounts; cents: true keeps them. Another currency is labelled, never converted.
  const money = (value, currency, { cents = "auto" } = {}) => f.money(value, { currency, cents });

  // Percentage-point difference between two 0..1 rates ("+1.4 pts").
  const pts = (delta, digits = 1) => {
    if (!known(delta)) return null;
    const points = delta * 100;
    return `${f.number(points, { signDisplay: "always", ...fixed(points !== 0 && Math.abs(points) < 0.1 ? 2 : digits) })} pts`;
  };

  // Relative change between two counts ("+12.5%"); null when there is no baseline.
  const change = (current, previous) => {
    if (!previous) return null;
    const share = (current - previous) / Math.abs(previous);
    return f.number(share, { style: "percent", signDisplay: "always", ...fixed(Math.abs(share) < 0.1 ? 1 : 0) });
  };

  return {
    timezone: f.timezone,
    locale: f.locale,
    currency: f.currency,
    number,
    // Keeps a fraction when there is one ("1.5" shared conversions), up to `digits`.
    decimal: (n, digits = 1) => f.number(n, { maximumFractionDigits: digits }),
    compact,
    percent,
    money,
    pts,
    change,
    // A metric value by its catalog format key.
    metric(value, format, currency) {
      if (value == null) return DASH;
      if (format === "percent") return percent(value);
      if (format === "currency") return money(value, currency);
      if (format === "decimal") return f.number(value, fixed(2));
      return number(value);
    },
    // Chart axes: short enough for a narrow gutter.
    axis(value, format, currency) {
      if (format === "percent") return f.number(value, { style: "percent", maximumFractionDigits: 1 });
      if (format === "currency") return f.money(value, { currency, compact: true });
      return compact(value);
    },
    // What a headline amount leaves out, or "" when every amount was in one currency. others: [{ currency, total }].
    otherCurrencies(others) {
      const rest = (others || []).filter((o) => o.total).map((o) => money(o.total, o.currency));
      return rest.length ? `Not included: ${new Intl.ListFormat("en", { type: "conjunction" }).format(rest)} recorded in other currencies.` : "";
    },
    date: (value) => f.date(value),
    dateTime: (value) => f.dateTime(value),
    // "in 3 days", "2 hours ago", "just now".
    relative(value, now = Date.now()) {
      const t = value ? new Date(value).getTime() : NaN;
      if (Number.isNaN(t)) return DASH;
      const unit = RELATIVE_UNITS.find(([, ms]) => Math.abs(t - now) >= ms);
      return unit ? ago.format(Math.round((t - now) / unit[1]), unit[0]) : "just now";
    },
  };
}

// The same formatters on the defaults, for callers that don't know the workspace.
export const { metric: formatMetric, percent: formatPercent, pts: formatPts, change: formatChange } = reportFormatters();

export function hourLabel(h) {
  const hour = ((Number(h) % 24) + 24) % 24;
  return `${String(hour).padStart(2, "0")}:00`;
}
