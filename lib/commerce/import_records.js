import { pagedSelect } from "@/lib/crm/paging";
import { applyRefunds } from "@/lib/creators/attribution";
import { ATTRIBUTION_MODEL, ATTRIBUTION_WINDOW_DAYS, pickLastClick } from "./attribution";
import { quietRecordedAt, uniqueBy } from "./import_plan";
import { orderChangeEvents, orderEventId, recordOrderEvents } from "./order_events";
import { REVENUE_STATUSES, itemRows, money, orderEventProperties, orderPatch, orderRow, productRow } from "./rows";

// Applies a page of store history (server-only, service role). Every step can run twice on the same page:
// rows are keyed by the store's own ids and events by an id made from the order. Nothing here starts an
// automation, calls a webhook or touches a live cart; events are recorded as old (see quietRecordedAt).
// ctx: { db, store, projectId, settings, now? }

const DAY = 86_400_000;
const CART_CLOSE_DAYS = 7;
const CHUNK = 200;

const fail = (error, label) => {
  throw new Error(`${label}: ${error?.message || error}`);
};

async function inChunks(values, run) {
  const rows = [];
  for (let i = 0; i < values.length; i += CHUNK) {
    const { data, error } = await run(values.slice(i, i + CHUNK));
    if (error) return { data: null, error };
    rows.push(...(data || []));
  }
  return { data: rows, error: null };
}

// Contacts for a page of shoppers: Map email -> { id, created }. New ones are only added when customer sync is on.
export async function importContacts(ctx, people) {
  const rows = uniqueBy(
    people.filter((p) => p?.email).map((p) => ({ email: p.email, first_name: p.firstName || "", last_name: p.lastName || "", phone: p.phone || null, status: p.status || (p.acceptsMarketing === true ? "subscribed" : "pending") })),
    (r) => r.email,
  );
  const found = new Map();
  if (!rows.length) return found;
  if (ctx.settings.syncCustomers === false) {
    const { data, error } = await inChunks(rows.map((r) => r.email), (emails) => ctx.db.from("contacts").select("id, email").eq("project_id", ctx.projectId).in("email", emails).is("deleted_at", null));
    if (error) fail(error, "contact lookup");
    for (const c of data) found.set(c.email, { id: c.id, created: false });
    return found;
  }
  const { data, error } = await ctx.db.rpc("commerce_import_contacts", { p_project: ctx.projectId, p_store: ctx.store.id, p_rows: rows });
  if (error) fail(error, "contact import");
  for (const c of data || []) found.set(c.email, { id: c.contact_id, created: Boolean(c.created) });
  return found;
}

export async function applyCustomers(ctx, records) {
  const contacts = await importContacts(ctx, records);
  const added = [...contacts.values()].filter((c) => c.created).length;
  return { seen: records.length, added, updated: contacts.size - added, skipped: records.length - contacts.size };
}

export async function applyProducts(ctx, records) {
  const list = uniqueBy(records, (d) => d.externalId);
  if (!list.length) return { seen: records.length, skipped: records.length };
  const { data: existing, error } = await inChunks(list.map((d) => d.externalId), (ids) => ctx.db.from("products").select("external_id").eq("store_id", ctx.store.id).in("external_id", ids));
  if (error) fail(error, "product lookup");
  const { error: saveError } = await ctx.db.from("products").upsert(list.map((d) => productRow(ctx.store, d)), { onConflict: "store_id,external_id" });
  if (saveError) fail(saveError, "product import");
  return { seen: records.length, added: list.length - existing.length, updated: existing.length, skipped: records.length - list.length };
}

async function productMap(ctx, orders) {
  const ids = [...new Set(orders.flatMap((d) => (d.items || []).map((i) => i.externalId)).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await inChunks(ids, (chunk) => ctx.db.from("products").select("id, external_id, image_url, url").eq("store_id", ctx.store.id).in("external_id", chunk));
  if (error) fail(error, "product lookup");
  return new Map(data.map((p) => [p.external_id, p]));
}

// The last campaign click before each order. Contacts this import just added can't have one.
async function clicksFor(ctx, contactIds, orders) {
  const clicks = new Map();
  if (!contactIds.length) return clicks;
  const times = orders.map((d) => Date.parse(d.placedAt)).filter(Number.isFinite);
  if (!times.length) return clicks;
  const from = new Date(Math.min(...times) - ATTRIBUTION_WINDOW_DAYS * DAY).toISOString();
  const to = new Date(Math.max(...times)).toISOString();
  const { data, error } = await pagedSelect(
    () =>
      ctx.db
        .from("deliveries")
        .select("id, contact_id, channel, campaign_id, source_type, source_id, clicked_at")
        .eq("project_id", ctx.projectId)
        .eq("channel", "email")
        .in("contact_id", contactIds)
        .gte("clicked_at", from)
        .lte("clicked_at", to)
        .order("clicked_at", { ascending: false })
        .order("id"),
    5000,
  );
  if (error) fail(error, "click lookup");
  for (const row of data) clicks.set(row.contact_id, [...(clicks.get(row.contact_id) || []), row]);
  return clicks;
}

// An imported order also answers a cart still open from just before it, so the shopper isn't reminded of it.
async function closeCarts(ctx, orders, now) {
  const recent = orders.filter((o) => o.contact_id && now - Date.parse(o.placed_at) < 2 * CART_CLOSE_DAYS * DAY);
  if (!recent.length) return;
  const { data: carts, error } = await ctx.db
    .from("carts")
    .select("id, contact_id, abandoned_at, last_activity_at")
    .eq("store_id", ctx.store.id)
    .in("contact_id", [...new Set(recent.map((o) => o.contact_id))])
    .in("status", ["active", "abandoned"])
    .is("deleted_at", null)
    .limit(1000);
  if (error) fail(error, "cart lookup");
  for (const cart of carts || []) {
    const at = Date.parse(cart.last_activity_at);
    const order = recent.find((o) => {
      const placed = Date.parse(o.placed_at);
      return o.contact_id === cart.contact_id && at <= placed + 3_600_000 && at >= placed - CART_CLOSE_DAYS * DAY;
    });
    if (!order) continue;
    const recovered = Boolean(cart.abandoned_at) && Date.parse(cart.abandoned_at) < Date.parse(order.placed_at);
    await ctx.db
      .from("carts")
      .update({ status: recovered ? "recovered" : "converted", order_id: order.id, ...(recovered ? { recovered_at: order.placed_at, recovered_value: order.total } : {}) })
      .eq("id", cart.id)
      .in("status", ["active", "abandoned"]);
  }
}

// `inserted` lists the orders that weren't on record: [{ id, record }].
export async function applyOrders(ctx, records) {
  const now = ctx.now ?? Date.now();
  const list = uniqueBy(records, (d) => d.externalId);
  const result = { seen: records.length, added: 0, updated: 0, skipped: records.length - list.length, inserted: [] };
  if (!list.length) return result;

  const { data: known, error } = await inChunks(list.map((d) => d.externalId), (ids) =>
    ctx.db.from("orders").select("*").eq("store_id", ctx.store.id).in("external_id", ids),
  );
  if (error) fail(error, "order lookup");
  const existing = new Map(known.map((o) => [o.external_id, o]));

  for (const d of list) {
    const order = existing.get(d.externalId);
    const patch = order ? orderPatch(order, d) : null;
    if (!patch) continue;
    // Recorded as old so no automation starts, which also hides it from the creators' sweep: tell that directly.
    const changes = orderChangeEvents(order, patch, { recordedAt: quietRecordedAt(order.placed_at, now) });
    await recordOrderEvents(ctx.db, changes);
    if (changes.length) await applyRefunds(ctx.db, changes);
    const { error: patchError } = await ctx.db.from("orders").update(patch).eq("id", order.id);
    if (patchError) fail(patchError, "order update");
    result.updated += 1;
  }

  const fresh = list.filter((d) => !existing.has(d.externalId));
  let stored = [];
  if (fresh.length) {
    const contacts = await importContacts(ctx, fresh.map((d) => d.customer));
    const products = await productMap(ctx, fresh);
    const returning = [...contacts.values()].filter((c) => !c.created).map((c) => c.id);
    const clicks = await clicksFor(ctx, returning, fresh);
    const rows = fresh.map((d) => {
      const contact = d.customer?.email ? contacts.get(d.customer.email) : null;
      const attribution = contact ? pickLastClick(clicks.get(contact.id), d.placedAt) : { model: ATTRIBUTION_MODEL, window_days: ATTRIBUTION_WINDOW_DAYS, matched: false };
      return orderRow(ctx.store, d, { contactId: contact?.id ?? null, items: itemRows(d.items, products), attribution, metadata: { imported: true } });
    });
    // A webhook may have stored one of these a moment ago; that copy stays.
    const { data, error: insertError } = await ctx.db.from("orders").upsert(rows, { onConflict: "store_id,external_id", ignoreDuplicates: true }).select("*");
    if (insertError) fail(insertError, "order import");
    stored = data || [];
    result.added = stored.length;
    const byId = new Map(fresh.map((d) => [d.externalId, d]));
    result.inserted = stored.map((row) => ({ id: row.id, record: byId.get(row.external_id) }));
  }

  // Orders from an earlier try of this page are included, in case it stopped before writing their events.
  const imported = [...stored, ...known.filter((o) => o.metadata?.imported)].filter((o) => REVENUE_STATUSES.has(o.status) && !o.deleted_at);
  if (imported.length) {
    const events = imported.map((o) => ({
      id: orderEventId(o.id),
      project_id: ctx.projectId,
      contact_id: o.contact_id,
      name: "order_completed",
      source: "commerce",
      campaign_id: o.attributed_campaign_id,
      delivery_id: o.attribution?.matched ? o.attribution.delivery_id : null,
      revenue: money(o.total),
      currency: o.currency,
      occurred_at: o.placed_at,
      created_at: quietRecordedAt(o.placed_at, now),
      properties: orderEventProperties(o, o.id, { number: o.number }, { imported: true }),
    }));
    const { error: eventError } = await ctx.db.from("tracked_events").upsert(events, { onConflict: "id", ignoreDuplicates: true });
    if (eventError) fail(eventError, "order events");
    const refunds = imported.flatMap((o) => orderChangeEvents({ ...o, refunded_amount: 0 }, { refunded_amount: o.refunded_amount }, { occurredAt: o.placed_at, recordedAt: quietRecordedAt(o.placed_at, now) }));
    await recordOrderEvents(ctx.db, refunds);
  }
  if (stored.length) await closeCarts(ctx, stored, now);
  return result;
}

export const APPLY = { products: applyProducts, customers: applyCustomers, orders: applyOrders };
