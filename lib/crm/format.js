// Formatting helpers for CRM screens. Pure; money, dates and numbers come from useCrmFormat().
import { localDate } from "../automations/schedule.js";
import { totalsByCurrency as currencyTotals } from "../commerce/metrics.js";

const DAY = 24 * 60 * 60 * 1000;

// Totals per currency, never added together: the workspace's own currency first, then the most used.
export const totalsByCurrency = (items, valueOf = (d) => d.value, home = "USD") => currencyTotals(items, valueOf, { currency: home });

// Where a due date falls relative to today, in the workspace's time zone: overdue | today | upcoming | none.
export function dueState(dueAt, now, timeZone) {
  if (!dueAt) return "none";
  const key = localDate(dueAt, timeZone);
  const today = localDate(now, timeZone);
  if (key === today) return "today";
  return key < today ? "overdue" : "upcoming";
}

export function daysBetween(from, to) {
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return (b - a) / DAY;
}

export function formatDays(days) {
  if (days == null || Number.isNaN(days)) return "—";
  if (days < 1) return `${Math.max(1, Math.round(days * 24))} h`;
  const rounded = days < 10 ? Math.round(days * 10) / 10 : Math.round(days);
  return `${rounded} ${rounded === 1 ? "day" : "days"}`;
}

export function percent(part, whole) {
  if (!whole) return null;
  return Math.round((part / whole) * 100);
}

export { fromLocalInput, toLocalInput } from "../workspace/zoned_days.js";

export function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts.slice(0, 2).map((p) => p[0]).join("").toUpperCase();
}

// "deal_won" / "form.submitted" -> "Deal won" / "Form submitted".
export function humanizeEvent(name) {
  const text = String(name || "").replace(/[._]+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : "Event";
}
