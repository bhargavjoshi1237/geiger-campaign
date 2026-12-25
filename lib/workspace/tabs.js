import {
  laterNav,
  projectNav,
  settingsNav,
} from "@/components/internal/sidebar/projects/sidebar_data";

// Workspace tab <-> URL slug mapping. The active tab lives in the path
// (/project/<id>/<slug>), so it must be a small, lowercase, no-caps token with
// no spaces or punctuation. e.g. "All Campaigns" -> "allcampaigns",
// "Tags & Fields" -> "tagsfields". Reverse lookup resolves a path slug back to
// its exact sidebar title (the registry keys on titles).

export function tabToSlug(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

// title -> { title, icon, section, later, settings }; `section` decides which view permission opens the tab.
const TABS = (() => {
  const map = new Map();
  const add = (item, section, extra) => {
    if (map.has(item.title)) return;
    map.set(item.title, { title: item.title, icon: item.icon, section, later: false, settings: false, ...extra });
  };
  for (const item of projectNav) {
    if (item.hasSubmenu) continue;
    if (!item.subItems) add(item, item.title);
    for (const sub of item.subItems || []) add(sub, sub.section || item.title);
  }
  for (const item of settingsNav) add(item, "Settings", { settings: true });
  for (const item of laterNav) add(item, item.section, { later: true });
  return map;
})();

// slug -> exact title. A section's own slug ("audience", "settings") opens its first tab.
const SLUG_TO_TAB = (() => {
  const map = new Map();
  const add = (slugOf, title) => {
    const slug = tabToSlug(slugOf);
    if (slug && title && !map.has(slug)) map.set(slug, title);
  };
  for (const title of TABS.keys()) add(title, title);
  for (const item of projectNav) add(item.title, item.hasSubmenu ? settingsNav[0].title : item.subItems?.[0]?.title);
  for (const item of laterNav) add(item.section, item.title);
  return map;
})();

export function slugToTab(slug) {
  if (!slug) return null;
  return SLUG_TO_TAB.get(String(slug).toLowerCase()) || null;
}

// The tab behind a title, or null when no menu entry (visible or Later) has it.
export function getTab(title) {
  return TABS.get(title) || null;
}
