// Revenue arithmetic shared by the commerce screens and server code (isomorphic, pure). Orders are the
// normalized camelCase view models from lib/supabase/orders.js.

// Cancelled and fully refunded orders don't count; partial refunds count net of the refund.
export const REVENUE_STATUSES = new Set(["pending", "paid", "fulfilled", "partially_refunded"]);

export function countsAsRevenue(order) {
  return REVENUE_STATUSES.has(order?.status);
}

export function netRevenue(order) {
  if (!countsAsRevenue(order)) return 0;
  return Math.max(0, Number(order.total || 0) - Number(order.refundedAmount || 0));
}

const codeOf = (value, fallback) => String(value || fallback || "USD").toUpperCase();

// One total per currency, never added together: the workspace's own currency first when it has any rows, then
// the one with the most rows. -> [{ currency, total, count }]
export function totalsByCurrency(rows, valueOf, { currency = "USD", currencyOf = (r) => r.currency } = {}) {
  const totals = new Map();
  for (const row of rows) {
    const code = codeOf(currencyOf(row), currency);
    const entry = totals.get(code) || { currency: code, total: 0, count: 0 };
    entry.total += Number(valueOf(row)) || 0;
    entry.count += 1;
    totals.set(code, entry);
  }
  const own = codeOf(currency);
  return [...totals.values()].sort((a, b) => (b.currency === own) - (a.currency === own) || b.count - a.count || a.currency.localeCompare(b.currency));
}

// The first of those as the headline number, with the rest beside it. -> { currency, total, count, others }
export function totalInPrimaryCurrency(rows, valueOf, options = {}) {
  const [first, ...others] = totalsByCurrency(rows, valueOf, options);
  if (!first) return { currency: codeOf(options.currency), total: 0, count: 0, others: [] };
  return { ...first, others: others.filter((o) => o.total !== 0) };
}
