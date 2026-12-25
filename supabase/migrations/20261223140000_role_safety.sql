-- Role safety
--
-- Closes two role problems in this product's half of the shared role model. public.roles keeps its policies and triggers.
--
-- 1. role_grants_write let any holder of campaign.team.assign or campaign.team.invite (a Manager) grant or revoke any role,
--    Owner included, or pair a grant with another project's role, which rbac_allows() honours. Now:
--    * The role must belong to the grant's project, on both the existing and the new row.
--    * Owner-grade ('owner' key, "*" or "campaign.*") moves only through public.can_administer_project_roles().
--    * Any other role moves through a project administrator, a campaign.role.manage holder, or someone who already holds
--      every Campaign permission the role carries. The Admin system role always needs one of the first two.
-- 2. Roles were seeded and upgraded by the browser, which only project administrators and role managers may do. A member
--    who opened a project first got no role at all, and roles seeded by an older release never gained the newer Campaign
--    keys. rbac_seed_system_roles() does both for any member of the project, from a fixed catalog.
-- 3. Anyone, signed in or not, could ask rbac_role_for_member() for another person's role. Only rbac_ensure_membership() uses it.
--
-- Becomes the owner of: role_grants_write on campaign.role_grants (from 20261010172149_rbac_team_access).
-- Owns (new): campaign.role_grant_allowed(uuid, uuid), campaign.rbac_system_role_catalog(),
--   campaign.rbac_seed_system_roles(uuid).
-- Depends on (owned by geiger-dash): public.can_administer_project_roles(uuid) and public.is_project_member(uuid), both from
--   20261024195500_harden_org_and_roles_rls; public.roles and its index roles_project_key_uniq.
--
-- rbac_system_role_catalog() mirrors geiger-rbac.config.js; lib/integrations/__tests__/role_catalog.test.mjs fails when the
-- two differ. A new catalog version ships as a migration that replaces that one function.

-- @up

-- Definer so it reads public.roles past the shared read policy, soft-deleted roles included (their grants stay revocable).
create or replace function campaign.role_grant_allowed(p_project uuid, p_role uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.roles r
     where r.id = p_role
       and r.project_id = p_project
       and (
         public.can_administer_project_roles(p_project)
         or (
           r.key is distinct from 'owner'
           and not (coalesce(r.permissions, '{}'::text[]) && array['*', 'campaign.*'])
           and (
             campaign.rbac_allows('campaign.role.manage', p_project)
             or (
               r.key is distinct from 'admin'
               and not exists (
                 select 1
                   from unnest(r.permissions) as held(key)
                  where held.key like 'campaign.%'
                    and not campaign.rbac_allows(held.key, p_project)
               )
             )
           )
         )
       )
  );
$$;
revoke all on function campaign.role_grant_allowed(uuid, uuid) from public, anon;
grant execute on function campaign.role_grant_allowed(uuid, uuid) to authenticated, service_role;

drop policy if exists role_grants_write on campaign.role_grants;
create policy role_grants_write on campaign.role_grants
  for all to authenticated
  using (
    (
      campaign.rbac_allows('campaign.team.assign', project_id)
      or campaign.rbac_allows('campaign.team.invite', project_id)
    )
    and campaign.role_grant_allowed(project_id, role_id)
  )
  with check (
    (
      campaign.rbac_allows('campaign.team.assign', project_id)
      or campaign.rbac_allows('campaign.team.invite', project_id)
    )
    and campaign.role_grant_allowed(project_id, role_id)
  );

-- The system roles and the keys each catalog version added, exactly as geiger-rbac.config.js declares them.
create or replace function campaign.rbac_system_role_catalog()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select $catalog${
    "version": 2,
    "additions": {
      "2": [
        "campaign.content.edit", "campaign.channel.manage", "campaign.deliverability.manage",
        "campaign.transactional.manage", "campaign.inbox.reply", "campaign.acquisition.edit", "campaign.commerce.edit",
        "campaign.crm.edit", "campaign.report.edit", "campaign.data.manage", "campaign.approval.decide",
        "campaign.ai.use", "campaign.chat.edit", "campaign.broadcast.edit", "campaign.broadcast.send",
        "campaign.social.edit", "campaign.social.publish", "campaign.community.edit", "campaign.ads.manage",
        "campaign.creator.manage", "campaign.crm.view", "campaign.acquisition.view", "campaign.chat_automation.view",
        "campaign.broadcasts.view", "campaign.social.view"
      ]
    },
    "roles": [
      {
        "key": "owner", "name": "Owner", "color": "violet", "sort": 0,
        "description": "Full access to everything, including billing.",
        "permissions": [
          "*"
        ]
      },
      {
        "key": "admin", "name": "Admin", "color": "blue", "sort": 1,
        "description": "Manage the workspace, team and roles — no billing control.",
        "permissions": [
          "campaign.overview.view", "campaign.audience.view", "campaign.campaigns.view", "campaign.automations.view",
          "campaign.channels.view", "campaign.chat_automation.view", "campaign.broadcasts.view", "campaign.social.view",
          "campaign.communities.view", "campaign.ads.view", "campaign.creators.view", "campaign.transactional.view",
          "campaign.deliverability.view", "campaign.crm.view", "campaign.inbox.view", "campaign.acquisition.view",
          "campaign.commerce.view", "campaign.content.view", "campaign.reporting.view", "campaign.ai_assistant.view",
          "campaign.data.view", "campaign.integrations.view", "campaign.settings.view", "campaign.campaign.edit",
          "campaign.contact.edit", "campaign.automation.edit", "campaign.content.edit", "campaign.inbox.reply",
          "campaign.acquisition.edit", "campaign.crm.edit", "campaign.ai.use", "campaign.chat.edit",
          "campaign.broadcast.edit", "campaign.social.edit", "campaign.campaign.send", "campaign.campaign.delete",
          "campaign.contact.import", "campaign.contact.export", "campaign.automation.publish", "campaign.commerce.edit",
          "campaign.report.edit", "campaign.approval.decide", "campaign.broadcast.send", "campaign.social.publish",
          "campaign.community.edit", "campaign.ads.manage", "campaign.creator.manage", "campaign.team.invite",
          "campaign.team.assign", "campaign.contact.delete", "campaign.integration.manage", "campaign.channel.manage",
          "campaign.deliverability.manage", "campaign.transactional.manage", "campaign.data.manage",
          "campaign.role.manage", "campaign.settings.manage"
        ]
      },
      {
        "key": "manager", "name": "Manager", "color": "emerald", "sort": 2,
        "description": "Run campaigns and add teammates; can't edit roles or billing.",
        "permissions": [
          "campaign.overview.view", "campaign.audience.view", "campaign.campaigns.view", "campaign.automations.view",
          "campaign.channels.view", "campaign.chat_automation.view", "campaign.broadcasts.view", "campaign.social.view",
          "campaign.communities.view", "campaign.ads.view", "campaign.creators.view", "campaign.transactional.view",
          "campaign.deliverability.view", "campaign.crm.view", "campaign.inbox.view", "campaign.acquisition.view",
          "campaign.commerce.view", "campaign.content.view", "campaign.reporting.view", "campaign.ai_assistant.view",
          "campaign.data.view", "campaign.integrations.view", "campaign.settings.view", "campaign.campaign.edit",
          "campaign.contact.edit", "campaign.automation.edit", "campaign.content.edit", "campaign.inbox.reply",
          "campaign.acquisition.edit", "campaign.crm.edit", "campaign.ai.use", "campaign.chat.edit",
          "campaign.broadcast.edit", "campaign.social.edit", "campaign.campaign.send", "campaign.campaign.delete",
          "campaign.contact.import", "campaign.contact.export", "campaign.automation.publish", "campaign.commerce.edit",
          "campaign.report.edit", "campaign.approval.decide", "campaign.broadcast.send", "campaign.social.publish",
          "campaign.community.edit", "campaign.ads.manage", "campaign.creator.manage", "campaign.team.invite",
          "campaign.team.assign"
        ]
      },
      {
        "key": "member", "name": "Member", "color": "amber", "sort": 3,
        "description": "Day-to-day operational access to the workspace.",
        "permissions": [
          "campaign.overview.view", "campaign.audience.view", "campaign.campaigns.view", "campaign.automations.view",
          "campaign.channels.view", "campaign.inbox.view", "campaign.content.view", "campaign.reporting.view",
          "campaign.ai_assistant.view", "campaign.crm.view", "campaign.acquisition.view",
          "campaign.chat_automation.view", "campaign.broadcasts.view", "campaign.social.view", "campaign.campaign.edit",
          "campaign.contact.edit", "campaign.automation.edit", "campaign.content.edit", "campaign.inbox.reply",
          "campaign.acquisition.edit", "campaign.crm.edit", "campaign.ai.use", "campaign.chat.edit",
          "campaign.broadcast.edit", "campaign.social.edit"
        ]
      },
      {
        "key": "viewer", "name": "Viewer", "color": "slate", "sort": 4,
        "description": "Read-only access to the overview and reports.",
        "permissions": [
          "campaign.overview.view", "campaign.reporting.view"
        ]
      }
    ]
  }$catalog$::jsonb;
$$;
revoke all on function campaign.rbac_system_role_catalog() from public, anon;
grant execute on function campaign.rbac_system_role_catalog() to authenticated, service_role;

-- Creates the missing system roles and merges newer Campaign keys into older ones; true once the project is up to date.
-- Definer because plain members may not write public.roles. The caller chooses only the project: every key comes from the
-- catalog, roles with "*" and custom roles are left alone, and each version is merged once so a removed key stays removed.
create or replace function campaign.rbac_seed_system_roles(p_project uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_catalog jsonb := campaign.rbac_system_role_catalog();
  v_version integer := (v_catalog ->> 'version')::integer;
  v_seed jsonb;
  v_role record;
  v_from integer;
  v_add text[];
begin
  if p_project is null or auth.uid() is null then
    return false;
  end if;
  if not (public.is_project_member(p_project) or campaign.rbac_is_member(p_project)) then
    return false;
  end if;

  for v_seed in select value from jsonb_array_elements(v_catalog -> 'roles') loop
    select r.id, r.is_system, coalesce(r.permissions, '{}'::text[]) as permissions, coalesce(r.metadata, '{}'::jsonb) as metadata
      into v_role
      from public.roles r
     where r.project_id = p_project and r.key = v_seed ->> 'key' and r.deleted_at is null
     limit 1
       for update;

    if not found then
      insert into public.roles (project_id, key, name, description, color, permissions, is_system, sort, created_by, metadata)
      values (
        p_project,
        v_seed ->> 'key',
        v_seed ->> 'name',
        v_seed ->> 'description',
        v_seed ->> 'color',
        array(select jsonb_array_elements_text(v_seed -> 'permissions')),
        true,
        (v_seed ->> 'sort')::integer,
        auth.uid(),
        jsonb_build_object('key', v_seed ->> 'key', 'campaignCatalogVersion', v_version)
      )
      on conflict (project_id, key) where key is not null and deleted_at is null do nothing;
      continue;
    end if;

    if not v_role.is_system or '*' = any (v_role.permissions) then
      continue;
    end if;

    -- No marker: a role with Campaign keys was seeded by version 1, one without was seeded by another product.
    v_from := case
      when v_role.metadata ->> 'campaignCatalogVersion' ~ '^[0-9]{1,6}$' then (v_role.metadata ->> 'campaignCatalogVersion')::integer
      when exists (select 1 from unnest(v_role.permissions) as held(key) where held.key like 'campaign.%') then 1
      else 0
    end;
    if v_from >= v_version then
      continue;
    end if;

    if v_from = 0 then
      v_add := array(select jsonb_array_elements_text(v_seed -> 'permissions'));
    else
      v_add := array(
        select added.key
          from jsonb_each(v_catalog -> 'additions') as release(version, keys)
         cross join lateral jsonb_array_elements_text(release.keys) as added(key)
         where release.version::integer > v_from
           and jsonb_exists(v_seed -> 'permissions', added.key)
      );
    end if;

    update public.roles r
       set permissions = v_role.permissions || array(
             select distinct k.key from unnest(v_add) as k(key) where not (k.key = any (v_role.permissions))
           ),
           metadata = v_role.metadata || jsonb_build_object('campaignCatalogVersion', v_version)
     where r.id = v_role.id;
  end loop;

  return true;
end;
$$;
revoke all on function campaign.rbac_seed_system_roles(uuid) from public, anon;
grant execute on function campaign.rbac_seed_system_roles(uuid) to authenticated, service_role;

-- Called only inside rbac_ensure_membership(), which runs as the owner.
revoke all on function campaign.rbac_role_for_member(uuid, uuid) from public, anon, authenticated;

-- @down

do $$
begin
  if coalesce(current_setting('campaign.allow_destructive_down', true), '') <> 'on' then
    raise exception 'role_safety @down lets a Manager grant the Owner role again on the shared database; set campaign.allow_destructive_down=on on a disposable database';
  end if;
end;
$$;

grant execute on function campaign.rbac_role_for_member(uuid, uuid) to public, authenticated;

-- The previous policy, verbatim from 20261010172149_rbac_team_access.
drop policy if exists role_grants_write on campaign.role_grants;
create policy role_grants_write on campaign.role_grants
  for all to authenticated
  using (
    campaign.rbac_allows('campaign.team.assign', project_id)
    or campaign.rbac_allows('campaign.team.invite', project_id)
  )
  with check (
    campaign.rbac_allows('campaign.team.assign', project_id)
    or campaign.rbac_allows('campaign.team.invite', project_id)
  );

drop function if exists campaign.rbac_seed_system_roles(uuid);
drop function if exists campaign.rbac_system_role_catalog();
drop function if exists campaign.role_grant_allowed(uuid, uuid);
