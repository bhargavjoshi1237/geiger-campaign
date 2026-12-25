// Role rules that live twice, in SQL and in the app. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/integrations/__tests__/role_catalog.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import rbacConfig, { CATALOG_ADDITIONS, CATALOG_VERSION } from "../../../geiger-rbac.config.js";
import { canGrantRole, catalogVersionOf, missingCatalogKeys, permissionsForTab, systemRolesComplete } from "../../rbac.js";

const migrations = new URL("../../../supabase/migrations/", import.meta.url);

// The newest migration that defines the function wins, as it does in the database.
function sqlCatalog() {
  const bodies = readdirSync(migrations)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(new URL(f, migrations), "utf8").match(/rbac_system_role_catalog\(\)[\s\S]*?\$catalog\$([\s\S]*?)\$catalog\$/)?.[1])
    .filter(Boolean);
  return JSON.parse(bodies.at(-1));
}

const role = (key, permissions, extra = {}) => ({ key, permissions, isSystem: true, metadata: {}, ...extra });
const seedOf = (key) => rbacConfig.systemRoles.find((r) => r.key === key);
const holding = (key) => (permission) => seedOf(key).permissions.includes("*") || seedOf(key).permissions.includes(permission);

test("the SQL role catalog matches geiger-rbac.config.js", () => {
  const catalog = sqlCatalog();
  assert.equal(catalog.version, CATALOG_VERSION);
  assert.deepEqual(catalog.additions, JSON.parse(JSON.stringify(CATALOG_ADDITIONS)));
  assert.deepEqual(
    catalog.roles,
    rbacConfig.systemRoles.map(({ key, name, description, color, sort, permissions }) => ({ key, name, color, sort, description, permissions: [...permissions] })),
  );
});

test("a manager can't give out Owner or Admin, an admin can't give out Owner", () => {
  const roles = Object.fromEntries(rbacConfig.systemRoles.map((r) => [r.key, r]));
  const manager = { can: holding("manager") };
  assert.equal(canGrantRole(roles.owner, manager), false);
  assert.equal(canGrantRole(roles.admin, manager), false);
  for (const key of ["manager", "member", "viewer"]) assert.equal(canGrantRole(roles[key], manager), true, key);
  assert.equal(canGrantRole(role(null, ["campaign.billing.manage"]), manager), false);
  assert.equal(canGrantRole(role(null, ["campaign.*"]), manager), false);
  assert.equal(canGrantRole(role(null, ["events.ticket.edit", "campaign.contact.edit"]), manager), true);

  const admin = { can: holding("admin") };
  assert.equal(canGrantRole(roles.admin, admin), true);
  assert.equal(canGrantRole(roles.owner, admin), false);
  assert.equal(canGrantRole(roles.owner, { ...admin, isProjectAdmin: true }), true);
  assert.equal(canGrantRole(undefined, { ...admin, isProjectAdmin: true }), false);
});

test("older system roles gain only what later versions added", () => {
  const seed = seedOf("manager");
  const old = role("manager", ["campaign.campaign.edit"]);
  const added = missingCatalogKeys(old, seed);
  assert.equal(catalogVersionOf(old), 1);
  assert.ok(added.includes("campaign.approval.decide"));
  assert.ok(!added.includes("campaign.campaign.send"), "a removed version 1 key stays removed");
  assert.ok(!added.includes("campaign.data.manage"), "admin-only keys never reach a manager");

  assert.deepEqual(missingCatalogKeys(role("member", ["events.ticket.view"]), seedOf("member")), seedOf("member").permissions);
  assert.equal(missingCatalogKeys(role("member", [], { metadata: { campaignCatalogVersion: CATALOG_VERSION } }), seedOf("member")), null);
  assert.equal(missingCatalogKeys(role("owner", ["*"]), seedOf("owner")), null);

  const current = rbacConfig.systemRoles.map((r) => role(r.key, r.permissions, { metadata: { campaignCatalogVersion: CATALOG_VERSION } }));
  assert.equal(systemRolesComplete(current), true);
  assert.equal(systemRolesComplete(current.slice(1)), false);
});

test("every tab resolves to its own section's permission", () => {
  assert.deepEqual(permissionsForTab("Webhooks"), ["campaign.integrations.view"]);
  assert.deepEqual(permissionsForTab("Billing"), ["campaign.settings.view", "campaign.billing.manage"]);
  assert.deepEqual(permissionsForTab("Approvals"), ["campaign.settings.view"]);
  assert.deepEqual(permissionsForTab("Sending Domains"), ["campaign.deliverability.view"]);
  assert.deepEqual(permissionsForTab("Link in Bio"), ["campaign.social.view"]);
  assert.deepEqual(permissionsForTab("Overview"), ["campaign.overview.view"]);
});
