import rbacConfig, {
  CATALOG_ADDITIONS,
  CATALOG_VERSION,
  navPermissionKey,
  navSlug,
} from "@/geiger-rbac.config";
import { laterNav, projectNav, settingsNav } from "@/components/internal/sidebar/projects/sidebar_data";

// The permission catalog as the screens consume it; decisions come from context/rbac-context.js.

export { navPermissionKey, navSlug };

export const PRODUCT = rbacConfig.product;

export const WORKSPACE_PERMISSIONS = rbacConfig.permissions.map((p) => ({
  key: p.key,
  label: p.label,
  group: p.group,
  scopeBy: p.scopeBy,
  conditionText: p.conditionText,
}));

export const ALL_PERMISSION_KEYS = WORKSPACE_PERMISSIONS.map((p) => p.key);

export const SYSTEM_ROLE_SEED = rbacConfig.systemRoles;

// Keys this product owns inside a shared public.roles row (other products' keys must be preserved on write).
export function isProductKey(key) {
  return typeof key === "string" && key.startsWith(`${PRODUCT}.`);
}

export function normalizeRoleId(value) {
  return navSlug(value);
}

export function tabPermissionKey(title) {
  return navPermissionKey(title);
}

export function getRoleById(roles, roleId) {
  return roles?.find((role) => role.id === roleId) || null;
}

// Settings sub-tabs that need an operation key on top of the Settings section view.
const SETTINGS_TAB_PERMISSIONS = {
  Billing: "campaign.billing.manage",
};

// The sidebar section whose view key opens a tab: its own `section`, else the section it sits under. Covers Later tabs.
export function sectionForTab(title) {
  for (const item of projectNav) {
    if (item.title === title) return item.title;
    const sub = item.subItems?.find((s) => s.title === title);
    if (sub) return sub.section || item.title;
  }
  return laterNav.find((item) => item.title === title)?.section || title;
}

// Every permission key a workspace tab requires, for any title: sections, sub-tabs, settings pages and Later tabs.
export function permissionsForTab(title) {
  if (settingsNav.some((s) => s.title === title)) {
    const extra = SETTINGS_TAB_PERMISSIONS[title];
    return [tabPermissionKey("Settings"), ...(extra ? [extra] : [])];
  }
  return [tabPermissionKey(sectionForTab(title))];
}

// --- Who may give out which role --------------------------------------------

const OWNER_GRADE = ["*", `${PRODUCT}.*`];

export function isOwnerGrade(role) {
  return role?.key === "owner" || (role?.permissions || []).some((p) => OWNER_GRADE.includes(p));
}

// Mirrors campaign.role_grant_allowed() (the database rule): owner-grade roles need a project administrator; other roles
// need one too, or a role manager, or someone who already holds everything the role carries.
export function canGrantRole(role, { can, isProjectAdmin = false }) {
  if (!role) return false;
  if (isProjectAdmin) return true;
  if (isOwnerGrade(role)) return false;
  if (can("campaign.role.manage")) return true;
  return role.key !== "admin" && (role.permissions || []).filter(isProductKey).every((key) => can(key));
}

// --- Keeping older system roles current ---------------------------------------

// The catalog version a role was last brought up to: its marker, else 1 with Campaign keys, else 0 (another product's).
export function catalogVersionOf(role) {
  const marked = Number(role?.metadata?.campaignCatalogVersion);
  if (Number.isInteger(marked) && marked > 0) return marked;
  return (role?.permissions || []).some(isProductKey) ? 1 : 0;
}

// The keys a stored system role still has to gain; null when it is up to date. Each version is merged once, so a key
// someone removed on purpose stays removed.
export function missingCatalogKeys(role, seed) {
  if (!role?.isSystem || role.permissions.includes("*")) return null;
  const version = catalogVersionOf(role);
  if (version >= CATALOG_VERSION) return null;
  if (version === 0) return seed.permissions;
  return Object.entries(CATALOG_ADDITIONS)
    .filter(([v]) => Number(v) > version)
    .flatMap(([, keys]) => keys)
    .filter((key) => seed.permissions.includes(key));
}

export function systemRolesComplete(roles) {
  return SYSTEM_ROLE_SEED.every((seed) => {
    const role = roles.find((r) => r.key === seed.key);
    return role && missingCatalogKeys(role, seed) === null;
  });
}
