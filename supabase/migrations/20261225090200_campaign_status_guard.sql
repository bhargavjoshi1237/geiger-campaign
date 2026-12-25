-- Campaign status guard
--
-- campaign.campaigns accepts any update from a campaign.campaign.edit holder, so a session without the send permission
-- could set status = 'scheduled' and let the worker send the campaign, move the date of a scheduled one, or change what a
-- running send mails to the people still waiting. The rules of the screens now hold for every browser session:
-- * sending, paused, sent, failed and cancelled are set by the send routes and the worker only, and a campaign that is
--   sending, paused or sent is moved on by them only.
-- * Putting a campaign on the schedule, taking it off, or changing when a scheduled one goes out needs
--   campaign.campaign.send. The worker still checks approval, sender and audience before it sends.
-- * Marking a campaign approved needs campaign.approval.decide.
-- * Content, sender, audience, A/B test and type are fixed while a campaign is scheduled, sending, paused or sent; the
--   timing too, once it is sending. Name, tags and the internal note can always change.
-- * Deleting (or bringing back) a campaign needs campaign.campaign.delete, and not while it is sending.
-- * Results (metrics, sent_at, html and sendError in the metadata) keep their stored values.
-- Sessionless writes (service role, migrations) have no auth.uid() and pass.
--
-- Owns (new): campaign.guard_campaign() and its trigger campaigns_guard on campaign.campaigns; the index
--   contacts_any_phone_idx on campaign.contacts, for the check whether a number opted out (deleted contacts count too).
-- Depends on: campaign.campaigns, campaign.contacts (20261027114315_core_platform), campaign.rbac_allows()
--   (20261010172149_rbac_team_access).

-- @up

create or replace function campaign.guard_campaign()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from text := 'draft';
begin
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.metrics := '{}'::jsonb;
    new.sent_at := null;
    new.html := null;
    new.metadata := coalesce(new.metadata, '{}'::jsonb) - 'sendError';
  else
    v_from := old.status;
    new.metrics := old.metrics;
    new.sent_at := old.sent_at;
    new.html := old.html;
    new.metadata := coalesce(new.metadata, '{}'::jsonb) - 'sendError';
    if old.metadata ? 'sendError' then
      new.metadata := new.metadata || jsonb_build_object('sendError', old.metadata -> 'sendError');
    end if;

    if new.project_id is distinct from old.project_id then
      raise exception 'A campaign can''t be moved to another project.' using errcode = '42501';
    end if;

    if new.deleted_at is distinct from old.deleted_at then
      if old.status = 'sending' then
        raise exception 'This campaign is sending. Cancel the send before you delete it.' using errcode = '42501';
      end if;
      if not coalesce(campaign.rbac_allows('campaign.campaign.delete', new.project_id), false) then
        raise exception 'Deleting a campaign needs the delete permission.' using errcode = '42501';
      end if;
    end if;

    if old.status in ('scheduled', 'sending', 'paused', 'sent')
       and row(new.channel, new.type, new.subject, new.preheader, new.from_name, new.from_email, new.reply_to,
               new.content, new.template_id, new.audience, new.ab)
           is distinct from
           row(old.channel, old.type, old.subject, old.preheader, old.from_name, old.from_email, old.reply_to,
               old.content, old.template_id, old.audience, old.ab) then
      raise exception 'This campaign is scheduled or already going out, so its content and audience can''t be changed.' using errcode = '42501';
    end if;

    if row(new.scheduled_at, new.send_strategy) is distinct from row(old.scheduled_at, old.send_strategy) then
      if old.status in ('sending', 'paused', 'sent') then
        raise exception 'This campaign is already going out, so its timing can''t be changed.' using errcode = '42501';
      end if;
      if old.status = 'scheduled' and not coalesce(campaign.rbac_allows('campaign.campaign.send', new.project_id), false) then
        raise exception 'Changing when a scheduled campaign goes out needs the send permission.' using errcode = '42501';
      end if;
    end if;
  end if;

  if new.status is distinct from v_from then
    if new.status in ('sending', 'paused', 'sent', 'failed', 'cancelled') or v_from in ('sending', 'paused', 'sent') then
      raise exception 'Use Send, Pause, Resume or Cancel to change this campaign''s status.' using errcode = '42501';
    end if;
    if (new.status = 'scheduled' or v_from = 'scheduled')
       and not coalesce(campaign.rbac_allows('campaign.campaign.send', new.project_id), false) then
      raise exception 'Scheduling a campaign, or taking it off the schedule, needs the send permission.' using errcode = '42501';
    end if;
    if new.status = 'approved' and not coalesce(campaign.rbac_allows('campaign.approval.decide', new.project_id), false) then
      raise exception 'Approving a campaign needs the approval permission.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function campaign.guard_campaign() from public, anon, authenticated;

drop trigger if exists campaigns_guard on campaign.campaigns;
create trigger campaigns_guard
before insert or update on campaign.campaigns
for each row execute function campaign.guard_campaign();

create index if not exists contacts_any_phone_idx
  on campaign.contacts (project_id, phone)
  where phone is not null;

-- @down
drop index if exists campaign.contacts_any_phone_idx;
drop trigger if exists campaigns_guard on campaign.campaigns;
drop function if exists campaign.guard_campaign();
