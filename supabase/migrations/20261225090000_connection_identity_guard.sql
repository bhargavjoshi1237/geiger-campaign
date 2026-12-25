-- Connection identity guard
--
-- Closes two ways one company's project could reach another's.
--
-- 1. Holders of campaign.channel.manage could insert or change channel_connections rows from the browser. A webhook shared
--    by every customer finds the project by the account id on that row, so a made-up row naming someone else's Page or phone
--    number could receive that company's messages, or stop them from connecting it. Now the connect routes (service role)
--    write these rows and a signed-in session changes only metadata, where the screens keep their settings (merge_meta).
-- 2. Row level security checks a row's own project_id, not the project of the rows it points at. Webhooks, public pages and
--    the worker load many rows by their parent alone, so a row in one project could attach itself to another project's
--    conversation, bio page, store or Telegram group. guard_same_project() refuses such a reference.
-- Sessionless writes (service role, migrations) have no auth.uid() and pass.
--
-- Becomes the owner of: the authenticated grants on campaign.channel_connections (from 20261027114315_core_platform).
-- Owns (new): campaign.guard_same_project(), and a trigger <table>_same_project on every campaign table a signed-in session
--   may write that references another campaign table.
-- Depends on: every campaign table migration up to 20261223180000_store_connections. A later table that references another
--   one adds its own trigger, in the form the block below creates.

-- @up

revoke insert, update on campaign.channel_connections from anon, authenticated;
grant update (metadata) on campaign.channel_connections to authenticated;

-- Trigger arguments: pairs of a column and the campaign table it references. Definer, so it sees the row in any project.
create or replace function campaign.guard_same_project()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  v_id uuid;
  v_same boolean;
begin
  if auth.uid() is null then
    return new;
  end if;

  for i in 0 .. tg_nargs - 1 by 2 loop
    v_id := (v_new ->> tg_argv[i])::uuid;
    continue when v_id is null;
    continue when tg_op = 'UPDATE'
      and v_old ->> tg_argv[i] = v_id::text
      and v_old ->> 'project_id' = v_new ->> 'project_id';

    execute format('select exists (select 1 from campaign.%I t where t.id = $1 and t.project_id = $2)', tg_argv[i + 1])
      into v_same
      using v_id, new.project_id;
    if not v_same then
      raise exception 'That item belongs to another project.' using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function campaign.guard_same_project() from public, anon, authenticated;

do $$
declare
  r record;
begin
  for r in
    select links.child,
           string_agg(quote_ident(links.col), ', ' order by links.col) as cols,
           string_agg(quote_literal(links.col) || ', ' || quote_literal(links.parent), ', ' order by links.col) as args
      from (
        select distinct child.relname::text as child, col.attname::text as col, parent.relname::text as parent
          from pg_catalog.pg_constraint fk
          join pg_catalog.pg_class child on child.oid = fk.conrelid
          join pg_catalog.pg_class parent on parent.oid = fk.confrelid
          join pg_catalog.pg_attribute col on col.attrelid = fk.conrelid and col.attnum = fk.conkey[1]
          join pg_catalog.pg_attribute target on target.attrelid = fk.confrelid and target.attnum = fk.confkey[1]
         where fk.contype = 'f'
           and cardinality(fk.conkey) = 1
           and target.attname = 'id'
           and child.relnamespace = 'campaign'::regnamespace
           and parent.relnamespace = 'campaign'::regnamespace
           and exists (select 1 from pg_catalog.pg_attribute p where p.attrelid = child.oid and p.attname = 'project_id' and not p.attisdropped)
           and exists (select 1 from pg_catalog.pg_attribute p where p.attrelid = parent.oid and p.attname = 'project_id' and not p.attisdropped)
           and (
             has_any_column_privilege('authenticated', child.oid, 'INSERT')
             or has_any_column_privilege('authenticated', child.oid, 'UPDATE')
           )
      ) links
     group by links.child
  loop
    execute format('drop trigger if exists %I on campaign.%I', r.child || '_same_project', r.child);
    execute format(
      'create trigger %I before insert or update of project_id, %s on campaign.%I for each row execute function campaign.guard_same_project(%s)',
      r.child || '_same_project', r.cols, r.child, r.args
    );
  end loop;
end;
$$;

-- @down
do $$
declare
  r record;
begin
  for r in
    select t.tgname, c.relname
      from pg_catalog.pg_trigger t
      join pg_catalog.pg_class c on c.oid = t.tgrelid
     where c.relnamespace = 'campaign'::regnamespace and not t.tgisinternal and t.tgname = c.relname || '_same_project'
  loop
    execute format('drop trigger if exists %I on campaign.%I', r.tgname, r.relname);
  end loop;
end;
$$;
drop function if exists campaign.guard_same_project();
revoke update (metadata) on campaign.channel_connections from authenticated;
grant insert, update on campaign.channel_connections to authenticated;
