import assert from "node:assert/strict";
import { test } from "node:test";

import { laterNav, projectNav, settingsNav } from "@/components/internal/sidebar/projects/sidebar_data";
import { getTab, slugToTab, tabToSlug } from "@/lib/workspace/tabs";
import { permissionsForTab } from "@/lib/rbac";
import { canOpenTab, visibleLater, visibleNav } from "@/lib/workspace/nav";

const visibleTitles = projectNav.flatMap((item) => (item.subItems ? item.subItems.map((s) => s.title) : item.hasSubmenu ? [] : [item.title]));
const everyTitle = [...visibleTitles, ...settingsNav.map((s) => s.title), ...laterNav.map((s) => s.title)];

test("every tab has its own title and slug, and the slug leads back to it", () => {
  assert.equal(new Set(everyTitle).size, everyTitle.length);
  assert.equal(new Set(everyTitle.map(tabToSlug)).size, everyTitle.length);
  for (const title of everyTitle) assert.equal(slugToTab(tabToSlug(title)), title);
});

test("a section's own slug opens its first tab; an unknown one opens nothing", () => {
  assert.equal(slugToTab("settings"), "General");
  assert.equal(slugToTab("audience"), "Contacts");
  assert.equal(slugToTab("social"), "Social Accounts");
  assert.equal(slugToTab("nosuchtab"), null);
  assert.equal(slugToTab(""), null);
});

test("Later tabs remember the section they came from", () => {
  assert.equal(laterNav.length, 48);
  assert.ok(laterNav.every((tab) => tab.section && tab.icon));
  assert.equal(getTab("Instagram DM").section, "Inbox");
  assert.equal(getTab("Instagram DM").later, true);
  assert.equal(getTab("Contacts").later, false);
});

test("permissions follow the original section", () => {
  assert.deepEqual(permissionsForTab("Link in Bio"), ["campaign.social.view"]);
  assert.deepEqual(permissionsForTab("Ad Campaigns"), ["campaign.ads.view"]);
  assert.deepEqual(permissionsForTab("SMTP Relay"), ["campaign.transactional.view"]);
  assert.deepEqual(permissionsForTab("Contacts"), ["campaign.audience.view"]);
  assert.ok(permissionsForTab("Billing").includes("campaign.settings.view"));
});

test("the menu shows only what a role may open", () => {
  const social = (key) => key === "campaign.social.view";
  assert.deepEqual(visibleNav(social).map((i) => [i.title, i.subItems.map((s) => s.title)]), [["Acquisition", ["Link in Bio"]]]);
  assert.deepEqual(visibleLater(social).map((g) => g.section), ["Social"]);
  assert.equal(canOpenTab("Contacts", social), false);

  const all = visibleNav(() => true);
  assert.equal(all.length, projectNav.length);
  assert.equal(all.at(-1).subItems.length, settingsNav.length);
  assert.deepEqual(visibleNav(() => false), []);
});
