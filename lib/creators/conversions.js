import { conversionAmounts } from "./ledger";
import { payoutStatus, recalculatePayout } from "./payouts";

// Changes to a conversion after it was made (server-only, service-role db): the store confirming an order, refunds
// and cancellations. Nothing already paid is touched, and an unpaid payout is added up again.

const num = (value) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const bare = (value) => String(value ?? "").trim().replace(/^#/, "");
const LOOKUP_ID = /^[\w#.:@/-]{1,80}$/;

export const propsOf = (event) => (event.properties && typeof event.properties === "object" ? event.properties : {});

// The names an order goes by. `ids` are the store's own id and Geiger's; `numbers` is what people and site scripts use.
export function orderNames(event, order = null) {
  const p = propsOf(event);
  const store = event.source === "commerce";
  const said = [p.external_id, p.order_id, p.orderId, p.order_number, p.orderNumber, p.number].filter((v) => v != null && v !== "").map(bare);
  const externalId = order?.external_id ?? (store ? p.external_id : null) ?? said[0] ?? null;
  const storeId = order?.store_id ?? (store ? p.store_id : null) ?? null;
  const known = [externalId, order?.id, ...(store ? [p.external_id, p.order_id] : [])].filter(Boolean).map(bare);
  return {
    externalId: externalId == null ? null : bare(externalId),
    number: order?.number || p.number || p.order_number || p.orderNumber || null,
    storeId,
    ids: new Set([...known, ...(storeId ? known.map((id) => keyInStore(id, storeId)) : [])]),
    numbers: new Set([...said, ...(order?.number ? [bare(order.number)] : [])]),
  };
}

// Two stores in one project can both have an order 1001; the second one is kept under this key.
export const keyInStore = (externalId, storeId) => `${externalId}@${String(storeId).slice(0, 8)}`;

export function isSameOrder(row, names) {
  const theirs = row.metadata?.storeId || null;
  if (theirs && names.storeId && theirs !== names.storeId) return false;
  const id = bare(row.order_external_id);
  // Within one store only its own id counts: order 1043 can carry the number 1050.
  return Boolean(id) && (names.ids.has(id) || (!(theirs && names.storeId) && names.numbers.has(id)));
}

// Conversions of these orders, whatever name they were saved under. Throws when they can't be read.
export async function findConversions(db, projectId, namesList) {
  const keys = new Set();
  for (const names of namesList) for (const id of [...names.ids, ...names.numbers]) for (const key of [id, `#${id}`]) if (LOOKUP_ID.test(key)) keys.add(key);
  const list = [...keys];
  const rows = [];
  for (let i = 0; i < list.length; i += 100) {
    const { data, error } = await db.from("affiliate_conversions").select("*").eq("project_id", projectId).in("order_external_id", list.slice(i, i + 100)).is("deleted_at", null);
    if (error) throw failure(error);
    rows.push(...(data || []));
  }
  return rows;
}

// What a conversion was made from: the whole order's value and the commission agreed at that moment.
export function basisOf(row, link) {
  const meta = row.metadata || {};
  const revenue = Number(row.revenue) || 0;
  const commission = Number(row.commission) || 0;
  const flat = link?.commission?.kind === "flat";
  return {
    terms: meta.terms || (flat ? { kind: "flat", value: commission } : { kind: "percent", value: revenue ? (commission / revenue) * 100 : 0 }),
    orderTotal: num(meta.orderTotal) ?? revenue,
    refundedTotal: num(meta.refundedTotal) ?? 0,
  };
}

const failure = (error) => Object.assign(new Error(error.message), { code: error.code });

// Saves a change to a conversion that isn't paid -> the saved row, or false when it is paid (then nothing changed).
// `make(row)` gives the change for the row as it is now, and runs again when someone else changed it meanwhile.
export async function changeUnpaid(db, id, make, reason) {
  for (let tries = 0; tries < 3; tries += 1) {
    const { data: current, error: readError } = await db.from("affiliate_conversions").select("*").eq("id", id).is("deleted_at", null).maybeSingle();
    if (readError) throw failure(readError);
    if (!current) return null;
    if (current.status === "paid" || (current.payout_id && (await payoutStatus(db, current.payout_id)) === "paid")) return false;
    const made = make(current);
    const patch = made.status === "rejected" ? { ...made, payout_id: null } : made;
    let query = db.from("affiliate_conversions").update(patch).eq("id", current.id).eq("status", current.status);
    query = current.payout_id ? query.eq("payout_id", current.payout_id) : query.is("payout_id", null);
    const { data: saved, error } = await query.select("id");
    if (error) throw failure(error);
    if (saved?.length) {
      const after = patch.status === "rejected" ? 0 : Number(patch.commission ?? current.commission);
      if (!current.payout_id || after === Number(current.commission)) return { ...current, ...patch };
      const undo = (extra = {}) => db.from("affiliate_conversions").update({ ...Object.fromEntries(Object.keys(patch).map((key) => [key, current[key]])), ...extra }).eq("id", current.id);
      const change = { conversionId: current.id, order: current.metadata?.orderNumber || current.order_external_id, reason, before: Number(current.commission), after };
      try {
        if (await recalculatePayout(db, current.payout_id, change)) return { ...current, ...patch };
      } catch (error) {
        await undo();
        throw error;
      }
      // Someone marked the payout paid in between, with this order still on it.
      await undo({ status: "paid", payout_id: current.payout_id });
      return false;
    }
  }
  throw new Error("This conversion keeps changing.");
}

// The refunded total one event reports for a conversion. The store sends the total so far; an event from a site's
// own server may only say how much this refund was, so those are kept by event and added up.
function refundOf(event, meta) {
  const p = propsOf(event);
  if (event.name === "order_cancelled") return { total: Infinity };
  const soFar = num(p.refunded_total ?? p.refundedTotal);
  if (soFar != null) return { total: soFar };
  const amount = num(p.amount ?? p.refund_amount ?? p.refundAmount);
  if (amount == null) return { total: Infinity };
  const refunds = { ...(meta.refunds || {}), [event.id]: Math.max(0, amount) };
  return { total: Object.values(refunds).reduce((sum, n) => sum + n, 0), refunds };
}

// Applies a refunded or cancelled order to its conversions -> the ids of the links whose totals changed. Safe to run
// twice: amounts are always worked out from the whole order. Throws when something couldn't be saved.
export async function applyRefund(db, event, { order = null, now = new Date() } = {}) {
  const names = orderNames(event, order);
  const found = (await findConversions(db, event.project_id, [names])).filter((row) => isSameOrder(row, names));
  const links = [];
  for (const row of found) {
    const { data: link, error: linkError } = row.metadata?.terms ? {} : await db.from("affiliate_links").select("id, commission").eq("id", row.affiliate_link_id).maybeSingle();
    if (linkError) throw failure(linkError);
    const cancelled = event.name === "order_cancelled";
    const make = (current) => {
      const meta = current.metadata || {};
      const basis = basisOf(current, link);
      const told = refundOf(event, meta);
      const refundedTotal = Math.max(basis.refundedTotal, Math.min(told.total, basis.orderTotal));
      const amounts = conversionAmounts({ ...basis, refundedTotal });
      const metadata = { ...meta, terms: basis.terms, orderTotal: basis.orderTotal, refundedTotal, ...(told.refunds ? { refunds: told.refunds } : {}) };
      if (!cancelled && !amounts.full && told.total !== Infinity) return { revenue: amounts.revenue, commission: amounts.commission, metadata };
      return { status: "rejected", metadata: { ...metadata, rejectedReason: event.name, rejectedAt: meta.rejectedAt || now.toISOString() } };
    };
    if ((await changeUnpaid(db, row.id, make, cancelled ? "cancelled" : "refunded")) !== false) {
      links.push(row.affiliate_link_id);
      continue;
    }
    // Already paid: the amounts stay, and the conversion says what happened.
    const { refunds, refundedTotal } = make(row).metadata;
    if (refundedTotal <= Math.max(basisOf(row, link).refundedTotal, row.metadata?.refundedAfterPayment?.refundedTotal || 0)) continue;
    const metadata = { ...(row.metadata || {}), ...(refunds ? { refunds } : {}), refundedAfterPayment: { at: now.toISOString(), refundedTotal, cancelled } };
    const { error } = await db.from("affiliate_conversions").update({ metadata }).eq("id", row.id);
    if (error) throw failure(error);
  }
  return links;
}
