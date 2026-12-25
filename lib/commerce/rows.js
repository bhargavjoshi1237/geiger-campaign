// Normalized store records (lib/commerce/adapters.js) -> table rows (isomorphic, pure). Live webhooks and the
// history import write through these, so both store the same shapes.

export const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const fullName = (c) => [c?.firstName, c?.lastName].filter(Boolean).join(" ");

// Orders in these states count as revenue and as an order_completed event.
export const REVENUE_STATUSES = new Set(["pending", "paid", "fulfilled", "partially_refunded"]);

export function productRow(store, d) {
  return {
    project_id: store.project_id,
    store_id: store.id,
    external_id: d.externalId,
    title: d.title,
    handle: d.handle || "",
    sku: (d.sku || "").toUpperCase(),
    price: money(d.price),
    compare_at_price: d.compareAtPrice == null ? null : money(d.compareAtPrice),
    currency: d.currency || store.currency,
    image_url: d.imageUrl,
    url: d.url,
    inventory: d.inventory,
    categories: d.categories || [],
    status: d.status || "active",
    published_at: d.publishedAt,
    deleted_at: null,
  };
}

// products: Map of the store's product id -> { id, image_url, url }.
export function itemRows(items, products) {
  return (Array.isArray(items) ? items : []).map((i) => {
    const p = i.externalId ? products.get(i.externalId) : null;
    return {
      product_id: p?.id ?? null,
      external_id: i.externalId,
      title: i.title,
      sku: i.sku || "",
      quantity: i.quantity,
      price: money(i.price),
      image_url: i.imageUrl || p?.image_url || null,
      url: i.url || p?.url || null,
    };
  });
}

// Money given back on an order so far: never less than before, never more than the order.
export function refundedSoFar(existing, d) {
  const total = Number(existing.total) || 0;
  const told = d.status === "refunded" ? total : money(d.refundedAmount);
  return Math.max(Number(existing.refunded_amount) || 0, Math.min(told, total));
}

export function orderRow(store, d, { contactId = null, cartId = null, items = [], attribution = {}, metadata = {} } = {}) {
  return {
    project_id: store.project_id,
    store_id: store.id,
    contact_id: contactId,
    cart_id: cartId,
    external_id: d.externalId,
    number: d.number || `#${d.externalId}`,
    customer_email: d.customer?.email || null,
    customer_name: fullName(d.customer),
    subtotal: money(d.subtotal),
    discount: money(d.discount),
    shipping: money(d.shipping),
    tax: money(d.tax),
    total: money(d.total),
    refunded_amount: refundedSoFar({ total: money(d.total) }, d),
    currency: d.currency || store.currency,
    items,
    status: d.status,
    coupon_code: d.couponCodes?.[0] || null,
    placed_at: d.placedAt,
    attributed_campaign_id: attribution.matched ? attribution.campaign_id : null,
    attribution,
    metadata: { coupon_codes: d.couponCodes || [], refund_ids: d.refundIds || [], accepts_marketing: d.customer?.acceptsMarketing ?? null, ...metadata },
  };
}

// The order_completed event for a stored order row.
export function orderEventProperties(row, orderId, d, extra = {}) {
  return {
    store_id: row.store_id,
    order_id: orderId,
    external_id: row.external_id,
    number: d.number,
    items_count: row.items.reduce((sum, i) => sum + i.quantity, 0),
    product_ids: row.items.map((i) => i.product_id).filter(Boolean),
    coupon_code: row.coupon_code,
    coupon_codes: row.metadata?.coupon_codes || [],
    ...(d.creatorRef ? { gc_ref: d.creatorRef.ref, gc_click: d.creatorRef.click, gc_landed_at: d.creatorRef.landedAt } : {}),
    cart_id: row.cart_id,
    attribution_model: row.attribution?.model ?? null,
    ...extra,
  };
}

// What an order already on record needs changed, or null. Money refunded never goes down.
export function orderPatch(existing, d) {
  const meta = existing.metadata && typeof existing.metadata === "object" ? existing.metadata : {};
  const known = meta.refund_ids || [];
  const refundIds = [...new Set([...known, ...(d.refundIds || [])])];
  const patch = {};
  if (d.status && d.status !== existing.status) patch.status = d.status;
  const refunded = refundedSoFar(existing, d);
  if (refunded > Number(existing.refunded_amount || 0)) patch.refunded_amount = refunded;
  if (refundIds.length !== known.length) patch.metadata = { ...meta, refund_ids: refundIds };
  return Object.keys(patch).length ? patch : null;
}
