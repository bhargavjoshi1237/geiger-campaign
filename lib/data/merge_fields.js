// The merge tags that store and data features add to messages (isomorphic, pure):
//   {{coupon.SPRING20}}                      a shared code, or the contact's own single-use code
//   {{products.best_sellers_1a2b3c4d}}       a product block from a recommendation rule
//   {{objects.subscription.plan}}            the contact's related record ({{objects.booking.0.seat}} when there can be many)
//   {{catalogs.menu.SKU-12.price}}           one catalog item by its id
// The server functions in lib/commerce/message_values.js and ./message_values.js fill them.

const TAG = /\{\{\s*((?:coupon|products|objects|catalogs)\.[\w.-]+)\s*(?:\|\s*([^}]*?))?\s*\}\}/g;

export const COMMERCE_ROOTS = ["coupon", "products"];
export const DATA_ROOTS = ["objects", "catalogs"];

// Every string inside a value, however deep (email documents, templates).
function strings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
  return out;
}

// Display rules name a field without braces: { visibleIf: { field: "objects.subscription.plan" } }.
function ruleFields(value, out = []) {
  if (Array.isArray(value)) for (const v of value) ruleFields(v, out);
  else if (value && typeof value === "object") {
    const field = value.visibleIf?.field;
    if (typeof field === "string" && DATA_ROOTS.includes(field.split(".")[0])) out.push(field);
    for (const v of Object.values(value)) ruleFields(v, out);
  }
  return out;
}

// The feature tags some message parts use: [{ key, fallback }]. `fallback` is true only when every use has one.
export function featureTags(...sources) {
  const found = new Map();
  for (const text of strings(sources)) {
    for (const [, key, fallback] of text.matchAll(TAG)) {
      const has = Boolean(String(fallback || "").replace(/^["']|["']$/g, "").trim());
      found.set(key, (found.get(key) ?? true) && has);
    }
  }
  for (const key of ruleFields(sources)) if (!found.has(key)) found.set(key, true);
  return [...found].map(([key, fallback]) => ({ key, fallback }));
}

// Sets a dotted key in a nested object. The nested ones have no prototype, so a tag can't reach Object's own.
export function setPath(target, key, value) {
  const parts = key.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) {
    if (!node[part] || typeof node[part] !== "object") node[part] = Object.create(null);
    node = node[part];
  }
  node[parts.at(-1)] = value;
  return target;
}

// Item ids may hold characters a tag can't: "A/1 b" -> "A_x2f_1_x20_b" and back.
export const tagId = (id) => String(id).replace(/[^\w.-]|_(?=x[0-9a-f]+_)/gu, (c) => `_x${c.codePointAt(0).toString(16)}_`);
export const fromTagId = (text) =>
  String(text).replace(/_x([0-9a-f]{1,6})_/g, (whole, hex) => {
    const code = parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

export const couponTag = (coupon) => `coupon.${tagId(String(coupon?.code || "").toUpperCase())}`;

// Readable, and still right after the rule is renamed: only the last eight characters are looked up.
export function productsTag(rule) {
  const name = String(rule?.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  return `products.${name ? `${name}_` : ""}${String(rule?.id || "").replace(/-/g, "").slice(0, 8)}`;
}
export const ruleIdPrefix = (key) => /^products\.(?:.*_)?([0-9a-f]{8})$/i.exec(key)?.[1]?.toLowerCase() || null;

export const objectTag = (type, fieldKey) => `objects.${type.key}.${type.relationship === "one" ? "" : "0."}${fieldKey}`;
export const catalogTag = (catalog, itemId, fieldKey) => `catalogs.${catalog.key}.${tagId(itemId)}.${fieldKey}`;

// { catalogKey, itemId, field } from "catalogs.menu.SKU-12.v2.price": ids may hold dots, keys and fields can't.
export function parseCatalogKey(key) {
  const parts = String(key).split(".");
  if (parts.length < 4 || parts[0] !== "catalogs") return null;
  return { catalogKey: parts[1], itemId: fromTagId(parts.slice(2, -1).join(".")), field: parts.at(-1) };
}

// Whether a tag is one of these, and not a value someone sends along themselves ({{coupon.code}}, {{products.0.name}}).
export function isFeatureKey(key) {
  const [root, ...rest] = String(key).split(".");
  if (root === "coupon") return rest.length > 0 && !/[a-z]/.test(fromTagId(rest.join(".")));
  if (root === "products") return ruleIdPrefix(key) !== null;
  if (root === "objects") return rest.length > 1;
  return parseCatalogKey(key) !== null;
}

// The readable field list a picker shows, in the shape of mergeTagGroups():
// [{ group, fields: [{ key, label, type }] }]. Pass sampleItems ({ [catalogId]: itemId }) to list catalog fields.
// noRule: a display rule can't check these, since a code or product list only exists once the message is made.
export function featureTagGroups({ coupons = [], rules = [], objectTypes = [], catalogs = [], sampleItems = {} } = {}) {
  return [
    {
      group: "Coupons",
      noRule: true,
      fields: coupons.filter((c) => c.code).map((c) => ({ key: couponTag(c), label: c.uniqueCodes ? `${c.code} (own code per contact)` : c.code, type: "text" })),
    },
    { group: "Product blocks", noRule: true, fields: rules.map((r) => ({ key: productsTag(r), label: r.name || "Recommendations", type: "block" })) },
    {
      group: "Custom objects",
      fields: objectTypes.flatMap((t) => (t.fields || []).map((f) => ({ key: objectTag(t, f.key), label: `${t.name}: ${f.label || f.key}`, type: f.type || "text" }))),
    },
    {
      group: "Catalogs",
      fields: catalogs.flatMap((c) =>
        sampleItems[c.id] == null ? [] : (c.fields || []).map((f) => ({ key: catalogTag(c, sampleItems[c.id], f.key), label: `${c.name}, ${sampleItems[c.id]}: ${f.label || f.key}`, type: f.type || "text" })),
      ),
    },
  ].filter((g) => g.fields.length);
}
