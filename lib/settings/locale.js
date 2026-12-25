import { GENERAL_DEFAULTS, normalizeGeneral } from "./defaults";

// Money, numbers and dates the way Settings -> General asks for (isomorphic, pure). Screens get these through
// useWorkspaceLocale(); server code can call workspaceFormatters(settings.general) directly.

const DASH = "—";

function usable(make, fallback) {
  try {
    make();
    return true;
  } catch {
    return fallback;
  }
}

function toDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// general: workspace_settings.general, in any state of completeness. An unknown zone, locale or currency falls back to the default.
export function workspaceFormatters(general) {
  const g = normalizeGeneral(general);
  const locale = usable(() => new Intl.NumberFormat(g.locale), false) ? g.locale : GENERAL_DEFAULTS.locale;
  const timezone = usable(() => new Intl.DateTimeFormat(locale, { timeZone: g.timezone }), false) ? g.timezone : GENERAL_DEFAULTS.timezone;
  const currency = usable(() => new Intl.NumberFormat(locale, { style: "currency", currency: g.currency }), false) ? g.currency : GENERAL_DEFAULTS.currency;

  const amount = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  const dated = (value, options) => {
    const date = toDate(value);
    return date ? new Intl.DateTimeFormat(locale, { timeZone: timezone, ...options }).format(date) : DASH;
  };

  return {
    timezone,
    locale,
    currency,
    // Pass { currency } for an amount recorded in another currency: it is labelled as such, never converted.
    // cents: false drops them; "auto" keeps them only on small, uneven amounts, for totals and charts.
    money(value, { currency: other, compact = false, cents: wanted } = {}) {
      const n = amount(value);
      const cents = wanted === "auto" ? Math.abs(n) < 100 && n % 1 !== 0 : wanted;
      const code = other && usable(() => new Intl.NumberFormat(locale, { style: "currency", currency: other }), false) ? other : currency;
      const digits = compact ? { notation: "compact", maximumFractionDigits: 1 } : cents === false ? { maximumFractionDigits: 0 } : {};
      return new Intl.NumberFormat(locale, { style: "currency", currency: code, ...digits }).format(n);
    },
    number(value, options) {
      return new Intl.NumberFormat(locale, options).format(amount(value));
    },
    compact(value) {
      return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(amount(value));
    },
    // value is already a percentage: 41.2 -> "41.2%".
    percent(value, digits = 1) {
      return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: digits }).format(amount(value) / 100);
    },
    date(value, options = { day: "numeric", month: "short", year: "numeric" }) {
      return dated(value, options);
    },
    time(value) {
      return dated(value, { hour: "numeric", minute: "2-digit" });
    },
    dateTime(value) {
      return dated(value, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
    },
    // The calendar day an instant falls on in the workspace's zone, as "YYYY-MM-DD".
    dayKey(value) {
      const date = toDate(value);
      return date ? new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date) : "";
    },
  };
}
