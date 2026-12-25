// Stand-ins for the database functions the data layer calls, mirroring supabase/migrations over the seeded tables.
// profiles stands in for auth.users identity.

import { computeAutomationStats } from "../automations/stats.js";

const live = (row) => row.deleted_at == null;

function isActiveMember(db, projectId, userId) {
  return db.table("role_grants").some((g) => g.project_id === projectId && g.user_id === userId && g.status === "active" && live(g));
}

function identity(db, userId) {
  const profile = db.table("profiles").find((p) => p.id === userId);
  const email = profile?.email ?? "";
  return { email, name: profile?.full_name || email.split("@")[0], avatar_url: profile?.avatar_url || null };
}

// Drops empty tags and case-insensitive repeats, keeping the first spelling.
function uniqueTags(tags) {
  const seen = new Set();
  return tags.filter((tag) => {
    const key = String(tag || "").toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function retag(db, projectId, wanted, rewrite) {
  let touched = 0;
  for (const contact of db.table("contacts")) {
    if (contact.project_id !== projectId || !live(contact) || !wanted(contact)) continue;
    Object.assign(contact, { tags: uniqueTags(rewrite(contact.tags || [])), updated_at: new Date().toISOString() });
    touched += 1;
  }
  return touched;
}

export const playgroundRpc = {
  rbac_list_members({ db, args, user }) {
    const projectId = args.p_project_id;
    if (!projectId || !isActiveMember(db, projectId, user.id)) return [];
    const roles = new Map(db.table("roles").map((r) => [r.id, r]));
    return db
      .table("role_grants")
      .filter((g) => g.project_id === projectId && live(g) && roles.has(g.role_id))
      .map((g) => {
        const role = roles.get(g.role_id);
        return { user_id: g.user_id, ...identity(db, g.user_id), role_id: g.role_id, role_key: role.key, role_name: role.name, status: g.status, granted_at: g.created_at };
      })
      .sort((a, b) => roles.get(a.role_id).sort - roles.get(b.role_id).sort || a.email.localeCompare(b.email));
  },

  rbac_org_candidates({ db, args, user }) {
    const projectId = args.p_project_id;
    if (!projectId || !isActiveMember(db, projectId, user.id)) return [];
    const project = db.table("projects").find((p) => p.id === projectId);
    const granted = new Set(db.table("role_grants").filter((g) => g.project_id === projectId && live(g)).map((g) => g.user_id));
    return db
      .table("organization_users")
      .filter((ou) => ou.organization === project?.organization_id && !granted.has(ou.user))
      .map((ou) => ({ user_id: ou.user, ...identity(db, ou.user), org_role: ou.role }))
      .sort((a, b) => a.email.localeCompare(b.email));
  },

  // The visitor owns the project and its roles are seeded complete.
  rbac_allows: () => true,
  rbac_is_member: () => true,
  rbac_seed_system_roles: () => true,
  can_administer_project_roles: () => true,

  // The visitor already holds the owner grant; return it like the SQL does.
  rbac_ensure_membership({ db, args, user }) {
    const grant = db.table("role_grants").find((g) => g.project_id === args.p_project_id && g.user_id === user.id && g.status === "active" && live(g));
    return { data: grant?.role_id ?? null };
  },

  flow_ensure_user_organization: ({ db }) => ({ data: db.table("organizations")[0]?.id ?? null }),

  // Shallow-merges a patch into one row's metadata.
  merge_meta({ db, args }) {
    const row = db.table(args.p_table).find((r) => r.id === args.p_id && live(r));
    if (!row) return null;
    Object.assign(row, { metadata: { ...(row.metadata || {}), ...(args.p_patch || {}) }, updated_at: new Date().toISOString() });
    return { data: structuredClone(row.metadata) };
  },

  contacts_retag({ db, args }) {
    const ids = new Set(args.p_ids || []);
    const gone = new Set((args.p_remove || []).map((t) => String(t).toLowerCase()));
    return retag(db, args.p_project, (c) => ids.has(c.id), (tags) => [...tags, ...(args.p_add || [])].filter((t) => !gone.has(String(t).toLowerCase())));
  },

  contacts_rename_tag({ db, args }) {
    const same = (tag) => String(tag).toLowerCase() === String(args.p_from).toLowerCase();
    return retag(db, args.p_project, (c) => (c.tags || []).some(same), (tags) => tags.map((tag) => (same(tag) ? args.p_to : tag)));
  },

  event_counts({ db, args }) {
    const since = Date.parse(args.p_since);
    const counts = new Map();
    for (const e of db.table("tracked_events")) {
      if (e.project_id !== args.p_project || !live(e) || Date.parse(e.occurred_at) < since) continue;
      if (!counts.has(e.name)) counts.set(e.name, { events: 0, contacts: new Set() });
      const count = counts.get(e.name);
      count.events += 1;
      if (e.contact_id) count.contacts.add(e.contact_id);
    }
    return [...counts].map(([name, count]) => ({ name, events: count.events, contacts: count.contacts.size }));
  },

  automation_stats({ db, args }) {
    const mine = (row) => row.automation_id === args.p_automation;
    return { data: computeAutomationStats(db.table("automation_enrollments").filter(mine), db.table("automation_step_logs").filter(mine)) };
  },
};
