import { normalizeHex } from "@/lib/content/brand";

// Link-in-bio rules shared by the editor, its preview, the data layer and the public page (isomorphic,
// pure), so what the editor saves is what visitors see.

const bag = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const EMAIL = /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/;

// { useBrandKit, buttonStyle: solid | outline, primaryColor, textColor, backgroundColor }
export function normalizeBioTheme(value) {
  const theme = bag(value);
  return {
    useBrandKit: theme.useBrandKit !== false,
    buttonStyle: theme.buttonStyle === "outline" ? "outline" : "solid",
    primaryColor: normalizeHex(theme.primaryColor),
    textColor: normalizeHex(theme.textColor),
    backgroundColor: normalizeHex(theme.backgroundColor),
  };
}

// The brand the page is drawn with: the project's kit, or only the page's own colours.
export function bioBrand(theme, brand) {
  if (theme.useBrandKit) return brand || {};
  return { primaryColor: theme.primaryColor, textColor: theme.textColor, backgroundColor: theme.backgroundColor };
}

// Where a link may send people: web, email and phone addresses only.
export function safeDestination(url) {
  const value = String(url || "").trim();
  return /^(https?:\/\/|mailto:|tel:)/i.test(value) ? value : null;
}

// What someone typed -> a full address ("shop.com" -> "https://shop.com/"), or "" when it isn't one.
export function normalizeBioUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^mailto:/i.test(raw)) return EMAIL.test(raw.slice(7).split("?")[0]) ? raw : "";
  if (/^tel:/i.test(raw)) return /^tel:\+?[\d\s().-]{3,}$/i.test(raw) ? raw : "";
  if (EMAIL.test(raw)) return `mailto:${raw}`;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    return /^https?:$/.test(url.protocol) && url.hostname.includes(".") ? url.toString() : "";
  } catch {
    return "";
  }
}

// The links a visitor sees, in order.
export function visibleBioLinks(links) {
  return (links || [])
    .filter((l) => l.active !== false && safeDestination(l.url))
    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
}

export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

// The first reason a page can't be saved (or published), or null.
export function bioIssue({ slug, links = [] }, { publishing = false } = {}) {
  if (String(slug || "").length < 2) return "The page address needs at least 2 letters or numbers.";
  for (const link of links) {
    if (!String(link.label || "").trim()) return "Give every link a label.";
    if (!normalizeBioUrl(link.url)) return `"${link.label.trim()}" needs a full web address, email or phone link.`;
  }
  if (publishing && !links.some((l) => l.active !== false)) return "Turn on at least one link before you publish.";
  return null;
}
