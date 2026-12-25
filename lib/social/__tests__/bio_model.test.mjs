// Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/social/__tests__/bio_model.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { bioBrand, bioIssue, moveItem, normalizeBioTheme, normalizeBioUrl, safeDestination, visibleBioLinks } from "../bio_model.js";

test("addresses are completed, and anything but web, email and phone links is refused", () => {
  assert.equal(normalizeBioUrl("shop.com"), "https://shop.com/");
  assert.equal(normalizeBioUrl("hi@shop.com"), "mailto:hi@shop.com");
  assert.equal(normalizeBioUrl("tel:+44 20 7946 0000"), "tel:+44 20 7946 0000");
  assert.equal(normalizeBioUrl("javascript:alert(1)"), "");
  assert.equal(safeDestination("javascript:alert(1)"), null);
});

test("visitors see the links that are on, in the editor's order", () => {
  const links = [
    { id: "b", url: "https://b.co", position: 2 },
    { id: "a", url: "https://a.co", position: 1 },
    { id: "off", url: "https://c.co", position: 0, active: false },
    { id: "bad", url: "ftp://d.co", position: 3 },
  ];
  assert.deepEqual(visibleBioLinks(links).map((l) => l.id), ["a", "b"]);
});

test("reordering moves one link and keeps the rest", () => {
  assert.deepEqual(moveItem(["a", "b", "c"], 0, 2), ["b", "c", "a"]);
  assert.deepEqual(moveItem(["a", "b"], 1, 5), ["a", "b"]);
});

test("a page can't go live without an address or a link that's on", () => {
  const link = { label: "Shop", url: "shop.com" };
  assert.equal(bioIssue({ slug: "shop", links: [link] }, { publishing: true }), null);
  assert.match(bioIssue({ slug: "s", links: [link] }), /address/);
  assert.match(bioIssue({ slug: "shop", links: [{ ...link, url: "nope" }] }), /Shop/);
  assert.match(bioIssue({ slug: "shop", links: [{ ...link, active: false }] }, { publishing: true }), /at least one/);
});

test("own colours replace the brand kit only when it's switched off", () => {
  const kit = { primaryColor: "#111111", displayName: "Shop" };
  assert.equal(bioBrand(normalizeBioTheme({}), kit), kit);
  const own = bioBrand(normalizeBioTheme({ useBrandKit: false, primaryColor: "#ff0000", textColor: "red;}" }), kit);
  assert.equal(own.primaryColor.toLowerCase(), "#ff0000");
  assert.ok(!own.textColor);
});
