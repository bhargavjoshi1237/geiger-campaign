-- Store connections
--
-- Lets a store be connected with API credentials and its history imported, and lets single-use coupon codes
-- be handed out one per contact. Owns:
--   tables     campaign.store_imports
--   columns    store_secrets.credentials, coupon_codes.claimed_at, coupon_codes.pushed_at
--   functions  campaign.commerce_import_contacts(), commerce_claim_coupon_code(), commerce_recount_coupons()
--   indexes    orders by the store's id and by number, for matching orders reported by a site to the store's own
-- Members read imports; only the service role writes them. Every function is service-role only.

-- @up
create extension if not exists pgcrypto;
create schema if not exists campaign;

-- Encrypted API credentials for the store (never readable by clients: the table has no client policy).
alter table campaign.store_secrets add column if not exists credentials text;

-- Store imports -----------------------------------------------------------------

create table if not exists campaign.store_imports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  store_id uuid not null references campaign.stores(id) on delete cascade,
  -- running | completed | failed | cancelled
  status text not null default 'running',
  -- products | customers | orders | finish
  stage text not null default 'products',
  -- Next page inside the stage, in the platform's own form. Null is the first page.
  cursor text,
  -- What the store says it has: { products, customers, orders }
  totals jsonb not null default '{}'::jsonb,
  -- { products: { seen, added, updated, skipped }, customers: {...}, orders: {...} }
  counts jsonb not null default '{}'::jsonb,
  -- Failed tries in a row; reset by every page that lands.
  attempts integer not null default 0,
  error text,
  -- Only the holder of an unexpired lease works on the import.
  lease_token uuid,
  lease_until timestamptz,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint store_imports_status_check check (status in ('running', 'completed', 'failed', 'cancelled')),
  constraint store_imports_stage_check check (stage in ('products', 'customers', 'orders', 'finish'))
);

create index if not exists store_imports_store_idx
  on campaign.store_imports (store_id, created_at desc)
  where deleted_at is null;
create unique index if not exists store_imports_running_key
  on campaign.store_imports (store_id)
  where status = 'running' and deleted_at is null;

select campaign.apply_standard_access('store_imports');

-- Coupon codes handed to one contact ----------------------------------------------

alter table campaign.coupon_codes add column if not exists claimed_at timestamptz;
-- When the code was created in the connected store.
alter table campaign.coupon_codes add column if not exists pushed_at timestamptz;

create index if not exists coupon_codes_free_idx
  on campaign.coupon_codes (coupon_id, created_at, id)
  where contact_id is null and claimed_at is null and redeemed_at is null and deleted_at is null;
create index if not exists coupon_codes_contact_idx
  on campaign.coupon_codes (coupon_id, contact_id)
  where contact_id is not null and deleted_at is null;

-- One single-use code per contact and coupon. Asking again returns the same code, two sends running at once
-- never hand one code to two people, and null means no code is left.
create or replace function campaign.commerce_claim_coupon_code(p_project uuid, p_coupon uuid, p_contact uuid)
returns text
language plpgsql
security definer
set search_path = campaign
as $$
declare
  v_code text;
  v_pushed_only boolean;
begin
  if p_project is null or p_coupon is null or p_contact is null then
    return null;
  end if;

  select coalesce(metadata -> 'storeSync' ->> 'status', '') = 'live'
    into v_pushed_only
    from campaign.coupons
   where id = p_coupon
     and project_id = p_project
     and deleted_at is null
     and unique_codes
     and status = 'active'
     and (expires_at is null or expires_at > now());
  if not found then
    return null;
  end if;
  if not exists (select 1 from campaign.contacts where id = p_contact and project_id = p_project) then
    return null;
  end if;

  -- Two sends reaching the same contact wait for each other here.
  perform pg_advisory_xact_lock(hashtextextended(p_coupon::text || ':' || p_contact::text, 0));

  select code into v_code
    from campaign.coupon_codes
   where coupon_id = p_coupon and contact_id = p_contact and redeemed_at is null and deleted_at is null
   order by claimed_at nulls last, created_at, id
   limit 1;
  if found then
    return v_code;
  end if;

  update campaign.coupon_codes
     set contact_id = p_contact, claimed_at = now()
   where id = (
     select id
       from campaign.coupon_codes
      where coupon_id = p_coupon
        and project_id = p_project
        and contact_id is null
        and claimed_at is null
        and redeemed_at is null
        and deleted_at is null
        and (not v_pushed_only or pushed_at is not null)
      order by created_at, id
      limit 1
      for update skip locked
   )
  returning code into v_code;

  return v_code;
end;
$$;

revoke all on function campaign.commerce_claim_coupon_code(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function campaign.commerce_claim_coupon_code(uuid, uuid, uuid) to service_role;

-- Counts redemptions again from the orders on record. Run after an import, where orders arrive in bulk.
create or replace function campaign.commerce_recount_coupons(p_project uuid)
returns integer
language plpgsql
security definer
set search_path = campaign
as $$
declare
  v_changed integer;
begin
  create temporary table if not exists commerce_used_codes (
    code text not null, order_id uuid not null, contact_id uuid, placed_at timestamptz
  ) on commit drop;
  truncate commerce_used_codes;

  insert into commerce_used_codes (code, order_id, contact_id, placed_at)
  select distinct on (upper(btrim(c.code)), o.id) upper(btrim(c.code)), o.id, o.contact_id, o.placed_at
    from campaign.orders o
    cross join lateral (
      select o.coupon_code as code
      union
      select jsonb_array_elements_text(
        case when jsonb_typeof(o.metadata -> 'coupon_codes') = 'array' then o.metadata -> 'coupon_codes' else '[]'::jsonb end
      )
    ) c
   where o.project_id = p_project
     and o.deleted_at is null
     and btrim(coalesce(c.code, '')) <> '';

  -- The earliest order wins when a store let one single-use code through twice.
  update campaign.coupon_codes cc
     set redeemed_at = u.placed_at, order_id = u.order_id, contact_id = coalesce(u.contact_id, cc.contact_id)
    from (
      select distinct on (code) code, order_id, contact_id, placed_at
        from commerce_used_codes
       order by code, placed_at, order_id
    ) u
   where cc.project_id = p_project
     and upper(cc.code) = u.code
     and cc.redeemed_at is null
     and cc.deleted_at is null;

  with counted as (
    select c.id,
           (select count(*) from commerce_used_codes u where u.code = upper(c.code))
           + (select count(*) from campaign.coupon_codes cc where cc.coupon_id = c.id and cc.redeemed_at is not null) as used
      from campaign.coupons c
     where c.project_id = p_project and c.deleted_at is null
  )
  update campaign.coupons c
     set used_count = counted.used
    from counted
   where c.id = counted.id and c.used_count <> counted.used;
  get diagnostics v_changed = row_count;
  return v_changed;
end;
$$;

revoke all on function campaign.commerce_recount_coupons(uuid) from public, anon, authenticated;
grant execute on function campaign.commerce_recount_coupons(uuid) to service_role;

-- Contacts from a store's history ---------------------------------------------------

-- Adds the shoppers that aren't contacts yet and fills blanks on the ones that are. People deleted in Geiger
-- stay deleted. The events the insert trigger records are dated in the past, so automations that start on a
-- new contact don't greet years of old customers. p_rows: [{ email, first_name, last_name, phone, status }]
create or replace function campaign.commerce_import_contacts(p_project uuid, p_store uuid, p_rows jsonb)
returns table (email text, contact_id uuid, created boolean)
language plpgsql
security definer
set search_path = campaign
as $$
#variable_conflict use_column
declare
  v_new uuid[];
begin
  if not exists (select 1 from campaign.stores s where s.id = p_store and s.project_id = p_project) then
    raise exception 'store does not belong to the project';
  end if;

  with incoming as (
    select distinct on (lower(btrim(r.email)))
           lower(btrim(r.email)) as mail,
           coalesce(btrim(r.first_name), '') as first_name,
           coalesce(btrim(r.last_name), '') as last_name,
           nullif(btrim(coalesce(r.phone, '')), '') as phone,
           case when r.status in ('subscribed', 'unsubscribed') then r.status else 'pending' end as status
      from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
           as r(email text, first_name text, last_name text, phone text, status text)
     where btrim(coalesce(r.email, '')) <> ''
     order by lower(btrim(r.email)), (r.status = 'subscribed') desc nulls last
  ), added as (
    insert into campaign.contacts (project_id, email, first_name, last_name, phone, source, status, unsubscribed_at, metadata)
    select p_project, i.mail, i.first_name, i.last_name, i.phone, 'commerce', i.status,
           case when i.status = 'unsubscribed' then now() end,
           jsonb_build_object('store_id', p_store, 'imported', true)
      from incoming i
     where not exists (
       select 1 from campaign.contacts c where c.project_id = p_project and lower(c.email) = i.mail
     )
    on conflict (project_id, lower(email)) where deleted_at is null and email is not null do nothing
    returning id
  )
  select coalesce(array_agg(added.id), '{}'::uuid[]) into v_new from added;

  -- now() is fixed inside a transaction, so this only touches events written by the insert above.
  update campaign.tracked_events e
     set created_at = now() - interval '7 days'
   where e.contact_id = any(v_new) and e.created_at >= now();

  update campaign.contacts c
     set first_name = case when c.first_name = '' then coalesce(btrim(r.first_name), '') else c.first_name end,
         last_name = case when c.last_name = '' then coalesce(btrim(r.last_name), '') else c.last_name end,
         phone = coalesce(c.phone, nullif(btrim(coalesce(r.phone, '')), '')),
         status = case when c.status = 'pending' and r.status = 'subscribed' then 'subscribed' else c.status end
    from (
      select distinct on (lower(btrim(x.email))) x.*
        from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
             as x(email text, first_name text, last_name text, phone text, status text)
       where btrim(coalesce(x.email, '')) <> ''
       order by lower(btrim(x.email)), (x.status = 'subscribed') desc nulls last
    ) r
   where c.project_id = p_project
     and lower(c.email) = lower(btrim(r.email))
     and c.deleted_at is null
     and not (c.id = any(v_new))
     and (
       (c.first_name = '' and btrim(coalesce(r.first_name, '')) <> '')
       or (c.last_name = '' and btrim(coalesce(r.last_name, '')) <> '')
       or (c.phone is null and btrim(coalesce(r.phone, '')) <> '')
       or (c.status = 'pending' and r.status = 'subscribed')
     );

  return query
  select lower(c.email), c.id, c.id = any(v_new)
    from campaign.contacts c
   where c.project_id = p_project
     and c.deleted_at is null
     and lower(c.email) in (
       select lower(btrim(x.email)) from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as x(email text)
     );
end;
$$;

revoke all on function campaign.commerce_import_contacts(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function campaign.commerce_import_contacts(uuid, uuid, jsonb) to service_role;

-- Orders by the names a site reports them under --------------------------------

create index if not exists orders_external_id_idx on campaign.orders (project_id, external_id) where deleted_at is null;
create index if not exists orders_number_idx on campaign.orders (project_id, number) where deleted_at is null;

-- @down
drop index if exists campaign.orders_number_idx;
drop index if exists campaign.orders_external_id_idx;
drop function if exists campaign.commerce_import_contacts(uuid, uuid, jsonb);
drop function if exists campaign.commerce_recount_coupons(uuid);
drop function if exists campaign.commerce_claim_coupon_code(uuid, uuid, uuid);
drop index if exists campaign.coupon_codes_contact_idx;
drop index if exists campaign.coupon_codes_free_idx;
alter table if exists campaign.coupon_codes drop column if exists pushed_at;
alter table if exists campaign.coupon_codes drop column if exists claimed_at;
drop table if exists campaign.store_imports cascade;
alter table if exists campaign.store_secrets drop column if exists credentials;
