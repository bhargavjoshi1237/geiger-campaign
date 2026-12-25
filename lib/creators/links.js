// Affiliate link form rules (isomorphic, pure): shared by the create dialog and the link editor.

export const CODE_PATTERN = /^[A-Za-z0-9_-]{2,40}$/;

// "example.com/shop" -> "https://example.com/shop"; "" when it isn't a web address.
export function normalizeDestination(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^/]+:\d+(\/|$)/.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) return "";
    return url.toString();
  } catch {
    return "";
  }
}

// "Lena Ortiz" + 15 -> "LENA15": a starting point the user can change.
export function suggestCode(name, value) {
  const first = String(name || "").trim().split(/\s+/)[0]?.normalize("NFKD").replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "";
  const n = Math.round(Number(value) || 0);
  return first.length < 2 ? "" : `${first.slice(0, 20)}${n > 0 ? n : ""}`;
}

// The first thing wrong with a link draft, or null.
export function linkIssue(draft) {
  if (!draft.creatorId) return "Choose a creator.";
  if (!CODE_PATTERN.test(String(draft.code || "").trim())) return "The code needs 2 to 40 letters, numbers, dashes or underscores.";
  if (!normalizeDestination(draft.destinationUrl)) return "Enter the full web address the link should open.";
  const value = Number(draft.commission?.value);
  if (!Number.isFinite(value) || value < 0) return "Enter a commission of 0 or more.";
  if (draft.commission.kind === "percent" && value > 100) return "A commission can't be more than 100%.";
  const days = Number(draft.attributionWindowDays);
  if (!Number.isFinite(days) || days < 1 || days > 365) return "The attribution window is 1 to 365 days.";
  return null;
}

// "Off a coupon": 15% off | $10 off | free shipping.
export function couponLabel(coupon) {
  if (coupon.kind === "free_shipping") return "free shipping";
  return coupon.kind === "percent" ? `${coupon.value}% off` : `${coupon.value} off`;
}
