-- Social post guard
--
-- An approval covers what was reviewed, but the first guard only looked at a post's status: a campaign.social.edit holder
-- could change the text of a scheduled post, or mark an account of a draft as failed with a retry due, and the worker
-- published it. For browser sessions (authenticated, anon):
-- * publishing, published and failed are set by the publishing service only. An unchanged status is always allowed.
-- * When someone without campaign.approval.decide changes what an approved, scheduled, publishing or failed post would
--   publish, or brings a deleted one back, the post returns to draft. Published posts keep their status.
-- * Scheduling without campaign.approval.decide works only from approved, scheduled or failed, never from published.
-- * Taking a post off the schedule (scheduled -> approved) needs campaign.social.publish or campaign.approval.decide.
-- * Accounts (social_post_targets): a session may set only pending or cancelled, and only chatId in the metadata. The
--   publishing results keep their stored values. An added, changed, revived, retried or removed account counts as a change
--   to the post. An account belongs to its post's project and never moves.
-- * A hashtag set used by such a post can't be changed or deleted without campaign.approval.decide, because its tags are
--   read when the post goes out.
-- The service role (routes, worker) passes.
--
-- Owns (new): campaign.social_post_targets_guard() and campaign.hashtag_sets_guard() with their triggers. Replaces the body
--   of campaign.social_posts_guard_status(); its trigger stays.
-- Depends on: campaign.social_posts, campaign.social_post_targets, campaign.hashtag_sets
--   (20261027121155_social_publishing), campaign.rbac_allows().

-- @up
create or replace function campaign.social_posts_guard_status()
returns trigger
language plpgsql
security invoker
set search_path = public, campaign
as $$
declare
  v_approver boolean;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  v_approver := coalesce(campaign.rbac_allows('campaign.approval.decide', new.project_id), false);

  if tg_op = 'UPDATE' then
    if new.project_id is distinct from old.project_id then
      raise exception 'A post can''t be moved to another project.' using errcode = '42501';
    end if;
    if not v_approver
       and old.status in ('approved', 'scheduled', 'publishing', 'failed')
       and (new.body is distinct from old.body
            or new.media is distinct from old.media
            or new.first_comment is distinct from old.first_comment
            or new.hashtag_set_id is distinct from old.hashtag_set_id
            or coalesce(new.metadata ->> 'hashtagPlacement', 'caption') is distinct from coalesce(old.metadata ->> 'hashtagPlacement', 'caption')
            or (old.deleted_at is not null and new.deleted_at is null)) then
      new.status := 'draft';
      return new;
    end if;
    if new.status is not distinct from old.status
       and not (new.status = 'scheduled' and new.scheduled_at is distinct from old.scheduled_at) then
      return new;
    end if;
  end if;

  if new.status in ('publishing', 'published', 'failed') then
    raise exception 'Only the publishing service can set this status.' using errcode = '42501';
  end if;

  if new.status = 'approved' and not v_approver then
    if tg_op = 'INSERT' or old.status <> 'scheduled' then
      raise exception 'Approving a post needs the approval permission.' using errcode = '42501';
    end if;
    if not campaign.rbac_allows('campaign.social.publish', new.project_id) then
      raise exception 'Taking a post off the schedule needs the publish permission.' using errcode = '42501';
    end if;
  end if;

  if new.status = 'scheduled' then
    if not campaign.rbac_allows('campaign.social.publish', new.project_id) then
      raise exception 'Scheduling a post needs the publish permission.' using errcode = '42501';
    end if;
    if not v_approver and (tg_op = 'INSERT' or old.status not in ('approved', 'scheduled', 'failed')) then
      raise exception 'This post needs approval before it can be scheduled.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create or replace function campaign.social_post_targets_guard()
returns trigger
language plpgsql
security invoker
set search_path = public, campaign
as $$
declare
  v_project uuid;
  v_was_live boolean := false;
  v_is_live boolean := new.deleted_at is null and new.status <> 'cancelled';
  v_kept jsonb := '{}'::jsonb;
  v_changed boolean;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  select p.project_id into v_project from campaign.social_posts p where p.id = new.post_id;
  if v_project is distinct from new.project_id then
    raise exception 'That post isn''t in this project.' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.status not in ('pending', 'cancelled') then
      raise exception 'Only the publishing service can set this status.' using errcode = '42501';
    end if;
    new.external_id := null;
    new.permalink := null;
    new.attempts := 0;
    new.published_at := null;
    new.metrics := '{}'::jsonb;
    v_changed := v_is_live;
  else
    if new.post_id is distinct from old.post_id then
      raise exception 'An account can''t be moved to another post.' using errcode = '42501';
    end if;
    if new.status is distinct from old.status and new.status not in ('pending', 'cancelled') then
      raise exception 'Only the publishing service can set this status.' using errcode = '42501';
    end if;
    new.external_id := old.external_id;
    new.permalink := old.permalink;
    new.attempts := old.attempts;
    new.published_at := old.published_at;
    new.metrics := old.metrics;
    v_kept := coalesce(old.metadata, '{}'::jsonb) - 'chatId';
    v_was_live := old.deleted_at is null and old.status <> 'cancelled';
    v_changed := v_is_live is distinct from v_was_live
      or (v_is_live
          and (new.status is distinct from old.status
               or new.network is distinct from old.network
               or new.format is distinct from old.format
               or new.variant_text is distinct from old.variant_text
               or new.connection_id is distinct from old.connection_id
               or nullif(new.metadata ->> 'chatId', '') is distinct from nullif(old.metadata ->> 'chatId', '')));
  end if;

  new.metadata := v_kept
    || case when new.metadata ->> 'chatId' is null then '{}'::jsonb else jsonb_build_object('chatId', new.metadata ->> 'chatId') end;

  if v_changed and not coalesce(campaign.rbac_allows('campaign.approval.decide', new.project_id), false) then
    update campaign.social_posts
       set status = 'draft'
     where id = new.post_id
       and deleted_at is null
       and status in ('approved', 'scheduled', 'publishing', 'failed');
  end if;
  return new;
end;
$$;

drop trigger if exists social_post_targets_guard on campaign.social_post_targets;
create trigger social_post_targets_guard
before insert or update on campaign.social_post_targets
for each row execute function campaign.social_post_targets_guard();

create or replace function campaign.hashtag_sets_guard()
returns trigger
language plpgsql
security invoker
set search_path = public, campaign
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if (new.tags is distinct from old.tags
      or new.deleted_at is distinct from old.deleted_at
      or new.project_id is distinct from old.project_id)
     and not coalesce(campaign.rbac_allows('campaign.approval.decide', old.project_id), false)
     and exists (
       select 1
         from campaign.social_posts p
        where p.hashtag_set_id = old.id
          and p.deleted_at is null
          and p.status in ('approved', 'scheduled', 'publishing', 'failed')
     ) then
    raise exception 'An approved post uses this hashtag set, so changing it needs the approval permission.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists hashtag_sets_guard on campaign.hashtag_sets;
create trigger hashtag_sets_guard
before update on campaign.hashtag_sets
for each row execute function campaign.hashtag_sets_guard();

revoke all on function campaign.social_post_targets_guard() from public, anon, authenticated;
revoke all on function campaign.hashtag_sets_guard() from public, anon, authenticated;

-- @down
drop trigger if exists hashtag_sets_guard on campaign.hashtag_sets;
drop function if exists campaign.hashtag_sets_guard();
drop trigger if exists social_post_targets_guard on campaign.social_post_targets;
drop function if exists campaign.social_post_targets_guard();

create or replace function campaign.social_posts_guard_status()
returns trigger
language plpgsql
security invoker
set search_path = public, campaign
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if new.status in ('publishing', 'published')
     and (tg_op = 'INSERT' or new.status is distinct from old.status) then
    raise exception 'Only the publishing service can mark a post as published.' using errcode = '42501';
  end if;
  if new.status = 'approved'
     and (tg_op = 'INSERT' or old.status is distinct from 'approved')
     and not campaign.rbac_allows('campaign.approval.decide', new.project_id) then
    raise exception 'Approving a post needs the approval permission.' using errcode = '42501';
  end if;
  if new.status = 'scheduled'
     and (tg_op = 'INSERT' or old.status is distinct from 'scheduled' or new.scheduled_at is distinct from old.scheduled_at) then
    if not campaign.rbac_allows('campaign.social.publish', new.project_id) then
      raise exception 'Scheduling a post needs the publish permission.' using errcode = '42501';
    end if;
    if (tg_op = 'INSERT' or old.status in ('draft', 'in_review'))
       and not campaign.rbac_allows('campaign.approval.decide', new.project_id) then
      raise exception 'This post needs approval before it can be scheduled.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
