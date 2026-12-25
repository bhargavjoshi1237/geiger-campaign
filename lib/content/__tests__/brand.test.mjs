import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeSocialUrl, prepareBrandPatch } from "@/lib/content/brand";
import { loadBrandKit } from "@/lib/content/brand_server";

test("social links become full web addresses, and anything else is refused", () => {
  assert.equal(normalizeSocialUrl("instagram.com/acme"), "https://instagram.com/acme");
  assert.equal(normalizeSocialUrl(" https://acme.com/ "), "https://acme.com");
  assert.equal(normalizeSocialUrl(""), "");
  for (const bad of ["javascript:alert(1)", "acme", "mailto:a@b.co", "https://"]) assert.equal(normalizeSocialUrl(bad), null);
});

test("a brand patch is tidied, or explains what is wrong", () => {
  const { patch } = prepareBrandPatch({
    primaryColor: "1f2937",
    accentColor: "",
    palette: [{ name: " Highlight ", hex: "#abc" }, { name: "", hex: "" }],
    socialLinks: { x: "x.com/acme", facebook: "" },
    companyAddress: " 1 Main St ",
  });
  assert.deepEqual(patch, {
    primaryColor: "#1F2937",
    accentColor: "",
    palette: [{ name: "Highlight", hex: "#AABBCC" }],
    socialLinks: { x: "https://x.com/acme" },
    companyAddress: "1 Main St",
  });
  assert.match(prepareBrandPatch({ textColor: "red" }).problem, /text color/);
  assert.match(prepareBrandPatch({ palette: [{ name: "Sky", hex: "zz" }] }).problem, /Sky/);
  assert.match(prepareBrandPatch({ socialLinks: { x: "not a link" } }).problem, /X link/);
});

test("hosted pages and email get the workspace name, or the project's until one is set", async () => {
  const client = (rows) => {
    const db = {
      schema: () => db,
      from: (table) => {
        const q = { select: () => q, eq: () => q, is: () => q, maybeSingle: async () => ({ data: rows[table] ?? null, error: null }) };
        return q;
      },
    };
    return db;
  };
  const brand = await loadBrandKit(client({ workspace_settings: { general: { name: "Acme" } }, projects: { name: "Project 1" }, brand_kits: { id: 1, logo_url: "l.png" } }), "p");
  assert.equal(brand.displayName, "Acme");
  assert.equal(brand.logoUrl, "l.png");
  assert.equal((await loadBrandKit(client({ projects: { name: "Project 1" } }), "p")).displayName, "Project 1");
  assert.equal((await loadBrandKit(null, "p")).displayName, "");
});
