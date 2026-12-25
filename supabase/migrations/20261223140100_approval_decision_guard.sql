-- Approval decision guard
--
-- approval_requests accepts any update from a campaign.approval.decide holder, so a session could mark its own request
-- approved, add decisions in other people's names, or skip the number of approvals the policy asks for. The send gate
-- trusts status = 'approved', so these rules are checked here as well as on the Approvals screen:
-- * A new request always starts pending, undecided, and in the name of the person submitting it. It must say which content
--   it is about: without a fingerprint an approval would cover any later edit.
-- * What was submitted (campaign, requester, fingerprint) never changes afterwards, and requests can't be deleted: hiding
--   a rejection would bring an older approval back.
-- * Each update to a pending request adds exactly one decision, made by the caller. Two approvers deciding at the same
--   moment can't overwrite each other: the second one is refused and has to reload.
-- * The policy's approvers, its self-approval setting and its number of approvals apply. With both roles and people named,
--   either is enough. The resulting status is worked out here and must match the one sent.
-- * A requester may withdraw their own pending request, also without campaign.approval.decide (new policy below).
-- Sessionless writes (service role, migrations) have no auth.uid() and pass.
--
-- Owns (new): campaign.guard_approval_request() and its trigger, and the policy approval_requests_withdraw, both on
--   campaign.approval_requests.
-- Depends on: campaign.approval_requests, campaign.approval_policies (20261027121017_campaigns_content_approvals),
--   campaign.role_grants, public.roles. Mirrors lib/campaigns/approval_rules.js.

-- @up

create or replace function campaign.guard_approval_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_old jsonb;
  v_count integer;
  v_entry jsonb;
  v_decision text;
  v_status text;
  v_min integer := 1;
  v_self boolean := false;
  v_roles text[] := '{}';
  v_people uuid[] := '{}';
begin
  if v_uid is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if btrim(coalesce(new.fingerprint, '')) = '' then
      raise exception 'A review request has to name the content it is about. Submit the campaign again.' using errcode = '42501';
    end if;
    new.status := 'pending';
    new.requested_by := v_uid;
    new.decisions := '[]'::jsonb;
    new.decided_by := null;
    new.decided_at := null;
    new.decision_note := '';
    return new;
  end if;

  if new.project_id is distinct from old.project_id
     or new.campaign_id is distinct from old.campaign_id
     or new.requested_by is distinct from old.requested_by
     or new.fingerprint is distinct from old.fingerprint
     or new.deleted_at is distinct from old.deleted_at then
    raise exception 'A review request can''t be changed or deleted after it was submitted.' using errcode = '42501';
  end if;

  v_old := coalesce(old.decisions, '[]'::jsonb);

  if new.status is not distinct from old.status and coalesce(new.decisions, '[]'::jsonb) = v_old then
    new.decided_by := old.decided_by;
    new.decided_at := old.decided_at;
    new.decision_note := old.decision_note;
    return new;
  end if;

  if old.status <> 'pending' then
    raise exception 'This request has already been decided.' using errcode = '42501';
  end if;

  if new.status = 'withdrawn' then
    if old.requested_by is distinct from v_uid or coalesce(new.decisions, '[]'::jsonb) <> v_old then
      raise exception 'Only the person who submitted a request can withdraw it.' using errcode = '42501';
    end if;
    new.decided_by := v_uid;
    new.decided_at := now();
    return new;
  end if;

  v_count := jsonb_array_length(v_old);
  if jsonb_typeof(new.decisions) is distinct from 'array'
     or jsonb_array_length(new.decisions) <> v_count + 1
     or exists (
       select 1 from generate_series(0, v_count - 1) as i
        where (new.decisions -> i) is distinct from (v_old -> i)
     ) then
    raise exception 'Someone else decided on this request in the meantime. Reload it and try again.' using errcode = '42501';
  end if;

  v_entry := new.decisions -> v_count;
  v_decision := v_entry ->> 'decision';
  if v_entry ->> 'userId' is distinct from v_uid::text
     or v_decision is null
     or v_decision not in ('approved', 'rejected', 'changes_requested') then
    raise exception 'A decision has to be your own.' using errcode = '42501';
  end if;

  select p.min_approvals, p.allow_self_approval, p.approver_roles, p.approver_ids
    into v_min, v_self, v_roles, v_people
    from campaign.approval_policies p
   where p.project_id = new.project_id and p.deleted_at is null
   limit 1;
  v_min := greatest(coalesce(v_min, 1), 1);
  v_roles := coalesce(v_roles, '{}'::text[]);
  v_people := coalesce(v_people, '{}'::uuid[]);

  if old.requested_by = v_uid and not coalesce(v_self, false) then
    raise exception 'You can''t decide on a campaign you submitted.' using errcode = '42501';
  end if;

  if (cardinality(v_roles) > 0 or cardinality(v_people) > 0)
     and not (v_uid = any (v_people))
     and not exists (
       select 1
         from campaign.role_grants g
         join public.roles r on r.id = g.role_id
        where g.project_id = new.project_id
          and g.user_id = v_uid
          and g.status = 'active'
          and g.deleted_at is null
          and r.deleted_at is null
          and r.key = any (v_roles)
     ) then
    raise exception 'The approval policy names other approvers.' using errcode = '42501';
  end if;

  if v_decision = 'approved' and exists (
    select 1 from jsonb_array_elements(v_old) as d(entry)
     where d.entry ->> 'userId' = v_uid::text and d.entry ->> 'decision' = 'approved'
  ) then
    raise exception 'You''ve already approved this request.' using errcode = '42501';
  end if;

  if v_decision <> 'approved' then
    v_status := v_decision;
  else
    select case when count(distinct d.entry ->> 'userId') >= v_min then 'approved' else 'pending' end
      into v_status
      from jsonb_array_elements(new.decisions) as d(entry)
     where d.entry ->> 'decision' = 'approved';
  end if;
  if new.status is distinct from v_status then
    raise exception 'This decision doesn''t match the approval policy. Reload it and try again.' using errcode = '42501';
  end if;

  new.decisions := jsonb_set(new.decisions, array[v_count::text, 'at'], to_jsonb(now()));
  if v_status = 'pending' then
    new.decided_by := old.decided_by;
    new.decided_at := old.decided_at;
  else
    new.decided_by := v_uid;
    new.decided_at := now();
  end if;
  return new;
end;
$$;
revoke all on function campaign.guard_approval_request() from public, anon, authenticated;

drop trigger if exists approval_requests_guard on campaign.approval_requests;
create trigger approval_requests_guard
before insert or update on campaign.approval_requests
for each row execute function campaign.guard_approval_request();

drop policy if exists approval_requests_withdraw on campaign.approval_requests;
create policy approval_requests_withdraw on campaign.approval_requests
  for update to authenticated
  using (requested_by = auth.uid() and status = 'pending' and campaign.rbac_is_member(project_id))
  with check (requested_by = auth.uid() and status = 'withdrawn' and campaign.rbac_is_member(project_id));

-- @down
drop policy if exists approval_requests_withdraw on campaign.approval_requests;
drop trigger if exists approval_requests_guard on campaign.approval_requests;
drop function if exists campaign.guard_approval_request();
