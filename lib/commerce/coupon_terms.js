// A coupon row in the words of each platform's API (pure). `marker` goes into the discount's name or description,
// so Geiger recognises its own later; `notes` say what the platform can't do.

const markerOf = (coupon) => `Geiger ${String(coupon.id).slice(0, 8)}`;
const iso = (value) => (value ? new Date(value).toISOString() : null);
const decimals = (currency) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).resolvedOptions().maximumFractionDigits;
  } catch {
    return 2;
  }
};

// -> { group: "basic" | "shipping", input, marker, notes }
export function shopifyDiscount(coupon, { currency = "USD" } = {}) {
  const marker = markerOf(coupon);
  const notes = [];
  const amount = (n) => Number(n || 0).toFixed(decimals(currency));
  const perPerson = coupon.per_customer_limit == null ? null : Number(coupon.per_customer_limit);
  if (!coupon.unique_codes && perPerson > 1) notes.push(`Shopify can only limit a code to once per shopper, so your limit of ${perPerson} isn't enforced there.`);
  if (coupon.unique_codes && coupon.usage_limit != null) notes.push("Each code works once. Shopify doesn't enforce the total limit across all codes.");
  const input = {
    title: `${coupon.code}${coupon.unique_codes ? " codes" : ""} (${marker})`,
    code: coupon.code,
    startsAt: iso(coupon.starts_at) || iso(coupon.created_at),
    endsAt: iso(coupon.expires_at),
    context: { all: "ALL" },
    // For a list of codes this limit counts per code.
    usageLimit: coupon.unique_codes ? 1 : coupon.usage_limit == null ? null : Math.max(1, Number(coupon.usage_limit)),
    appliesOncePerCustomer: coupon.unique_codes || perPerson === 1,
    minimumRequirement: Number(coupon.min_subtotal) > 0 ? { subtotal: { greaterThanOrEqualToSubtotal: amount(coupon.min_subtotal) } } : null,
  };
  if (coupon.kind === "free_shipping") return { group: "shipping", input: { ...input, destination: { all: true } }, marker, notes };
  const value =
    coupon.kind === "fixed"
      ? { discountAmount: { amount: amount(coupon.value), appliesOnEachItem: false } }
      : { percentage: Math.min(100, Math.max(0, Number(coupon.value) || 0)) / 100 };
  return { group: "basic", input: { ...input, customerGets: { value, items: { all: true } } }, marker, notes };
}

// WooCommerce ignores date_expires_gmt when saving, so this goes into date_expires with its zone. "" clears the date.
export const wooExpiry = (coupon) => (coupon.expires_at ? `${iso(coupon.expires_at).slice(0, 19)}Z` : "");

// -> { body, marker, notes }; the caller adds the code and the expiry date.
export function wooCoupon(coupon) {
  const marker = markerOf(coupon);
  const notes = [];
  if (coupon.starts_at && new Date(coupon.starts_at).getTime() > Date.now()) notes.push("WooCommerce has no start date for coupons, so the code already works there.");
  if (coupon.unique_codes && coupon.usage_limit != null) notes.push("Each code works once. WooCommerce doesn't enforce the total limit across all codes.");
  if (coupon.kind === "free_shipping") notes.push("Free shipping needs a shipping method in WooCommerce that asks for a coupon.");
  return {
    body: {
      description: `Made by Geiger Campaign (${marker})`,
      discount_type: coupon.kind === "percent" ? "percent" : "fixed_cart",
      amount: coupon.kind === "free_shipping" ? "0" : String(Number(coupon.value) || 0),
      free_shipping: coupon.kind === "free_shipping",
      minimum_amount: Number(coupon.min_subtotal) > 0 ? String(Number(coupon.min_subtotal)) : "0",
      // 0 is "no limit"; null would leave an old limit in place.
      usage_limit: coupon.unique_codes ? 1 : Number(coupon.usage_limit) || 0,
      usage_limit_per_user: coupon.unique_codes ? 1 : Number(coupon.per_customer_limit) || 0,
    },
    marker,
    notes,
  };
}
