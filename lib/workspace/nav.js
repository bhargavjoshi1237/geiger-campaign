import {
  laterNav,
  projectNav,
  settingsNav,
} from "@/components/internal/sidebar/projects/sidebar_data";
import { permissionsForTab } from "@/lib/rbac";

// What of the menu one person may open, shared by the sidebar, the search palette and the page gate.

export function canOpenTab(title, can) {
  return permissionsForTab(title).every((key) => can(key));
}

// The menu cut down to the tabs `can` allows; Settings gets its sub-tabs filled in.
export function visibleNav(can) {
  const nav = [];
  for (const item of projectNav) {
    const subs = item.hasSubmenu ? settingsNav : item.subItems;
    if (!subs) {
      if (canOpenTab(item.title, can)) nav.push(item);
      continue;
    }
    const subItems = subs.filter((sub) => canOpenTab(sub.title, can));
    if (subItems.length) nav.push({ ...item, subItems });
  }
  return nav;
}

// Later tabs grouped under the section each came from, in menu order: [{ section, items }].
export function visibleLater(can) {
  const groups = new Map();
  for (const item of laterNav) {
    if (!canOpenTab(item.title, can)) continue;
    if (!groups.has(item.section)) groups.set(item.section, []);
    groups.get(item.section).push(item);
  }
  return [...groups].map(([section, items]) => ({ section, items }));
}
