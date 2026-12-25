import { toCsv } from "../audience/csv.js";

// Commission and payout maths (isomorphic, pure): used by the attribution sweep, the payout generator
// route, the Payouts preview in the browser and the playground. Amounts are rounded to cents.

export const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

// { kind: "percent" | "flat", value } applied to one order's revenue.
export function commissionFor(commission, revenue) {
  const value = Math.max(0, Number(commission?.value) || 0);
  if (commission?.kind === "flat") return round2(value);
  return round2((Math.max(0, Number(revenue) || 0) * value) / 100);
}

// What an order is worth to its creator after refunds. A percentage shrinks with the order, a flat amount stays until
// all of it is given back; `full` means nothing was kept, and the amounts are then those of the whole order.
export function conversionAmounts({ terms, orderTotal, refundedTotal = 0 }) {
  const total = Math.max(0, Number(orderTotal) || 0);
  const refunded = Math.max(0, Number(refundedTotal) || 0);
  const full = refunded > 0 && refunded >= total - 0.005;
  const kept = full ? total : total - refunded;
  return { full, revenue: round2(kept), commission: commissionFor(terms, kept) };
}

// The currency an order was paid in; a flat commission can be in another one.
export const orderCurrencyOf = (c) => c.orderCurrency || c.metadata?.orderCurrency || c.currency || "USD";

// Order value and commission per currency, never added together -> [{ currency, revenue, commission }], `first` leading.
export function moneyTotals(conversions, first = "USD") {
  const totals = new Map();
  const add = (currency, key, amount) => {
    const entry = totals.get(currency) || { currency, revenue: 0, commission: 0 };
    totals.set(currency, { ...entry, [key]: round2(entry[key] + Number(amount || 0)) });
  };
  for (const c of conversions) {
    if (c.status === "rejected") continue;
    add(orderCurrencyOf(c), "revenue", c.revenue);
    add(c.currency || "USD", "commission", c.commission);
  }
  return [...totals.values()].sort((a, b) => (b.currency === first) - (a.currency === first) || b.commission - a.commission || a.currency.localeCompare(b.currency));
}

export function describeCommission(commission, currency = "USD") {
  const value = Number(commission?.value) || 0;
  if (commission?.kind === "flat") {
    return `${new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value)} per order`;
  }
  return `${value}% of revenue`;
}

// "2026-10" for a date (UTC calendar month).
export function periodOf(date = new Date()) {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function isPeriod(value) {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

// Exclusive end of a period: the first instant of the following month.
export function periodEnd(period) {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString();
}

export function periodLabel(period) {
  if (!isPeriod(period)) return period || "";
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

// The last `count` periods ending with the current month, newest first.
export function recentPeriods(count = 12, now = new Date()) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(periodOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  }
  return out;
}

const pick = (row, camel, snake) => row[camel] ?? row[snake] ?? null;

// Groups what's owed up to the end of `period` into one draft per creator and currency:
// approved conversions and completed collaboration fees not yet on a payout.
// Rows are camelCase or snake_case ({ creatorId | creator_id, ... }).
export function buildPayoutDrafts({ conversions = [], collaborations = [], period }) {
  const end = Date.parse(periodEnd(period));
  const drafts = new Map();
  const draftFor = (creatorId, currency) => {
    const key = `${creatorId}|${currency}`;
    if (!drafts.has(key)) drafts.set(key, { creatorId, currency, conversions: [], collaborations: [] });
    return drafts.get(key);
  };
  const free = (c) => !pick(c, "payoutId", "payout_id") && !pick(c, "deletedAt", "deleted_at");

  for (const c of conversions) {
    if (c.status !== "approved" || !free(c)) continue;
    const creatorId = pick(c, "creatorId", "creator_id");
    const at = Date.parse(pick(c, "occurredAt", "occurred_at"));
    if (creatorId && at < end) draftFor(creatorId, c.currency || "USD").conversions.push(c);
  }
  for (const c of collaborations) {
    if (c.status !== "completed" || !(Number(c.fee) > 0) || !free(c)) continue;
    const creatorId = pick(c, "creatorId", "creator_id");
    const at = Date.parse(pick(c, "completedAt", "completed_at") || pick(c, "updatedAt", "updated_at"));
    if (creatorId && at < end) draftFor(creatorId, c.currency || "USD").collaborations.push(c);
  }

  return [...drafts.values()]
    .map((d) => ({
      creatorId: d.creatorId,
      currency: d.currency,
      ...payoutTotals(d),
      conversionIds: d.conversions.map((c) => c.id),
      collaborationIds: d.collaborations.map((c) => c.id),
    }))
    .filter((d) => d.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

// The amount and line summary for the conversions and fees on one payout. `revenue` leaves out orders in a currency
// other than the payout's.
export function payoutTotals({ conversions = [], collaborations = [] }) {
  const sum = (rows, key) => round2(rows.reduce((s, r) => s + Number(r[key] || 0), 0));
  const same = conversions.filter((c) => orderCurrencyOf(c) === (c.currency || "USD"));
  const commission = sum(conversions, "commission");
  return {
    amount: round2(commission + sum(collaborations, "fee")),
    lines: {
      conversions: { count: conversions.length, commission, revenue: sum(same, "revenue") },
      collaborations: collaborations.map((c) => ({ id: c.id, campaignName: pick(c, "campaignName", "campaign_name") || "", fee: round2(c.fee) })),
    },
  };
}

// CSV for a payout export. `payouts` are snake_case rows; `creators` maps id -> { name, email }.
export function payoutsCsv(payouts = [], creators = new Map()) {
  const header = [
    "payout_id", "creator", "email", "period", "currency", "amount", "status", "conversions",
    "conversion_commission", "collaboration_fees", "method", "reference", "approved_at", "paid_at",
  ];
  const lines = payouts.map((p) => {
    const creator = creators.get(p.creator_id) || {};
    const l = p.lines || {};
    const fees = round2((l.collaborations || []).reduce((s, c) => s + Number(c.fee || 0), 0));
    return [
      p.id, creator.name || "", creator.email || "", p.period, p.currency, round2(p.amount).toFixed(2), p.status,
      l.conversions?.count || 0, round2(l.conversions?.commission || 0).toFixed(2), fees.toFixed(2),
      p.method || "", p.reference || "", p.approved_at || "", p.paid_at || "",
    ];
  });
  return toCsv([header, ...lines]);
}
