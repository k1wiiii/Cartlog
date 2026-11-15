-- =============================================================================
-- Security and reliability fixes from the Phase 1-4 audit.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
--
--   M1  Line totals must equal quantity x unit price (database check).
--   M2  A daily limit on receipt scans per household (claim_receipt_scan).
--   M3  save_receipt_purchase(): purchase + remembered names + inventory in
--       ONE transaction, so they can't get out of step.
--   L1  One household per person, enforced in the database, not just the app.
--   L2  A household can't be left without an admin while it has members.
--   L4  Members can delete their household's abandoned receipt photos (older
--       than an hour and not used by any purchase), so they don't pile up.
--   L9  An invite stops working if the admin who made it is no longer an
--       admin of that household.
--
-- Destructive-operation note for the SQL Editor: this file replaces
-- (CREATE OR REPLACE) create_household, get_invitation and accept_invitation
-- with stricter versions. No data is deleted.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- M1. Line total = quantity x unit price (rounded half up), when a unit price
--     is given. Added NOT VALID so existing rows are kept even if one
--     doesn't match; every new or edited line is checked. Then we try to
--     validate the existing rows too, and only print a notice if that fails.
-- -----------------------------------------------------------------------------
alter table public.purchase_line_items
  drop constraint if exists purchase_line_items_line_total_matches;
alter table public.purchase_line_items
  add constraint purchase_line_items_line_total_matches
  check (unit_price_cents is null or line_total_cents = round(quantity * unit_price_cents))
  not valid;

do $$
begin
  alter table public.purchase_line_items validate constraint purchase_line_items_line_total_matches;
exception when check_violation then
  raise notice 'Some existing line items do not equal quantity x price. They are kept; new and edited ones are checked.';
end
$$;

-- -----------------------------------------------------------------------------
-- M2. Daily scan limit. Each scan claims a slot BEFORE the photo is stored or
--     sent to the reader. The log lives in the private schema (not reachable
--     through the API); only claim_receipt_scan() writes to it. The limit is
--     fixed here, so a caller can't choose it.
-- -----------------------------------------------------------------------------
create table if not exists private.receipt_scans (
  household_id  uuid not null references public.households (id) on delete cascade,
  user_id       uuid,
  created_at    timestamptz not null default now()
);
create index if not exists receipt_scans_household_time_idx
  on private.receipt_scans (household_id, created_at desc);
revoke all on private.receipt_scans from public, anon, authenticated;
-- RLS on, with no policies: nobody can read or write it through any role.
-- claim_receipt_scan() runs as the table's owner, which RLS doesn't apply to.
alter table private.receipt_scans enable row level security;

create or replace function public.claim_receipt_scan(p_household_id uuid)
returns integer  -- scans left today, after this one
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_daily_limit constant integer := 60;
  v_used integer;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;

  -- One claim at a time per household, so parallel requests can't all
  -- squeeze under the limit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scan|' || p_household_id::text, 0));

  delete from private.receipt_scans
   where household_id = p_household_id and created_at < now() - interval '2 days';

  select count(*) into v_used
    from private.receipt_scans
   where household_id = p_household_id and created_at > now() - interval '1 day';

  if v_used >= c_daily_limit then
    raise exception 'scan_limit_reached' using errcode = '54000';
  end if;

  insert into private.receipt_scans (household_id, user_id) values (p_household_id, (select auth.uid()));
  return c_daily_limit - v_used - 1;
end;
$$;

revoke all on function public.claim_receipt_scan(uuid) from public, anon;
grant execute on function public.claim_receipt_scan(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- M3. Save a reviewed receipt atomically: the purchase and its items, the
--     names the household chose, and the inventory update. A function call is
--     one transaction, so if any part fails, nothing is saved, and a retry
--     (same client_request_id) never skips the names or inventory.
--     SECURITY INVOKER: RLS applies to every step, as before.
-- -----------------------------------------------------------------------------
create or replace function public.save_receipt_purchase(
  p_household_id        uuid,
  p_client_request_id   uuid,
  p_store_name          text,
  p_purchase_date       date,
  p_total_amount_cents  bigint,
  p_items               jsonb,
  p_image_url           text,
  p_confirm_duplicate   boolean,
  p_names               jsonb,   -- [{receipt_text, item_name}] for remember_item_names
  p_inventory           jsonb    -- [{name}] for add_items_to_inventory
)
returns table (purchase_id uuid, already_saved boolean, duplicate_of uuid)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  r record;
begin
  if p_image_url is null then
    raise exception 'missing_receipt_image' using errcode = '22023';
  end if;

  select s.purchase_id, s.already_saved, s.duplicate_of into r
  from public.save_purchase(
    p_household_id, null, p_client_request_id, p_store_name, p_purchase_date,
    p_total_amount_cents, p_items, p_image_url, p_confirm_duplicate
  ) as s;

  -- Only a NEW purchase updates names and inventory. A retry of one that was
  -- already saved returns early: its names and inventory were saved with it.
  if r.purchase_id is not null and not r.already_saved then
    perform public.remember_item_names(p_household_id, coalesce(p_names, '[]'::jsonb));
    perform public.add_items_to_inventory(p_household_id, p_purchase_date, coalesce(p_inventory, '[]'::jsonb));
  end if;

  return query select r.purchase_id, r.already_saved, r.duplicate_of;
end;
$$;

revoke all on function public.save_receipt_purchase(uuid, uuid, text, date, bigint, jsonb, text, boolean, jsonb, jsonb) from public, anon;
grant execute on function public.save_receipt_purchase(uuid, uuid, text, date, bigint, jsonb, text, boolean, jsonb, jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- L1. One household per person: the only two ways into household_members
--     (create_household and accept_invitation) now refuse someone who is
--     already in a household.
-- L9. Invites made by someone who is no longer an admin stop working.
-- -----------------------------------------------------------------------------
create or replace function public.create_household(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id      uuid := (select auth.uid());
  v_household_id uuid;
begin
  if v_user_id is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  if exists (select 1 from public.household_members m where m.user_id = v_user_id) then
    raise exception 'already_in_household' using errcode = 'P0001';
  end if;

  if p_name is null or char_length(btrim(p_name)) not between 1 and 80 then
    raise exception 'Household name must be 1 to 80 characters' using errcode = '22023';
  end if;

  insert into public.users (id, email)
  select u.id, u.email from auth.users u where u.id = v_user_id
  on conflict (id) do nothing;

  insert into public.households (name)
  values (btrim(p_name))
  returning id into v_household_id;

  insert into public.household_members (household_id, user_id, role)
  values (v_household_id, v_user_id, 'admin');

  return v_household_id;
end;
$$;

-- Is the invite's creator still an admin of the invite's household?
create or replace function private.invite_creator_is_admin(p_household_id uuid, p_created_by uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_created_by is not null and exists (
    select 1 from public.household_members m
    where m.household_id = p_household_id and m.user_id = p_created_by and m.role = 'admin'
  );
$$;
revoke all on function private.invite_creator_is_admin(uuid, uuid) from public, anon, authenticated;

create or replace function public.get_invitation(p_token text)
returns table (
  household_name  text,
  invited_by      text,
  role            text,
  expires_at      timestamptz,
  status          text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return;
  end if;

  return query
  select
    h.name,
    u.display_name,
    i.role,
    i.expires_at,
    case
      when exists (
        select 1 from public.household_members m
        where m.household_id = i.household_id and m.user_id = v_user_id
      ) then 'already_member'
      when i.revoked_at is not null then 'revoked'
      when not private.invite_creator_is_admin(i.household_id, i.created_by) then 'revoked'
      when i.used_at is not null then 'used'
      when i.expires_at <= now() then 'expired'
      when exists (select 1 from public.household_members m where m.user_id = v_user_id) then 'in_other_household'
      else 'valid'
    end
  from public.invitations i
  join public.households h on h.id = i.household_id
  left join public.users u on u.id = i.created_by
  where i.token_hash = private.invitation_token_hash(p_token);
end;
$$;

create or replace function public.accept_invitation(p_token text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_invite  public.invitations%rowtype;
begin
  if v_user_id is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;

  select * into v_invite
  from public.invitations i
  where i.token_hash = private.invitation_token_hash(p_token)
  for update;

  if not found then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;

  -- Already in this household: succeed without using up the invite.
  if exists (
    select 1 from public.household_members m
    where m.household_id = v_invite.household_id and m.user_id = v_user_id
  ) then
    return v_invite.household_id;
  end if;

  if v_invite.revoked_at is not null
     or not private.invite_creator_is_admin(v_invite.household_id, v_invite.created_by) then
    raise exception 'invite_revoked' using errcode = 'P0001';
  end if;
  if v_invite.used_at is not null then
    raise exception 'invite_used' using errcode = 'P0001';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'invite_expired' using errcode = 'P0001';
  end if;

  -- One household per person.
  if exists (select 1 from public.household_members m where m.user_id = v_user_id) then
    raise exception 'already_in_household' using errcode = 'P0001';
  end if;

  insert into public.users (id, email)
  select u.id, u.email from auth.users u where u.id = v_user_id
  on conflict (id) do nothing;

  insert into public.household_members (household_id, user_id, role)
  values (v_invite.household_id, v_user_id, v_invite.role);

  update public.invitations
     set used_at = now(),
         used_by = v_user_id
   where id = v_invite.id;

  return v_invite.household_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- L2. Keep at least one admin. Removing or demoting the last admin is refused
--     while other members remain. Allowed: when someone else is still an
--     admin, when nobody else is left, and when the household or the account
--     itself is being deleted (cascades).
-- -----------------------------------------------------------------------------
create or replace function private.keep_an_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role <> 'admin' or (tg_op = 'UPDATE' and new.role = 'admin') then
    return coalesce(new, old);
  end if;

  -- Serialise changes in this household (two admins demoting each other at
  -- the same moment would otherwise both succeed).
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admins|' || old.household_id::text, 0));

  if not exists (select 1 from public.households h where h.id = old.household_id)
     or not exists (select 1 from public.users u where u.id = old.user_id)
     or exists (
       select 1 from public.household_members m
       where m.household_id = old.household_id and m.user_id <> old.user_id and m.role = 'admin'
     )
     or not exists (
       select 1 from public.household_members m
       where m.household_id = old.household_id and m.user_id <> old.user_id
     ) then
    return coalesce(new, old);
  end if;

  raise exception 'last_admin' using errcode = 'P0001',
    hint = 'Make another member an admin first.';
end;
$$;
revoke all on function private.keep_an_admin() from public, anon, authenticated;

drop trigger if exists household_members_keep_an_admin on public.household_members;
create trigger household_members_keep_an_admin
  before delete or update of role on public.household_members
  for each row execute function private.keep_an_admin();

-- -----------------------------------------------------------------------------
-- L4. Abandoned receipt photos (scanned but never saved). Members may delete
--     a photo in their household's folder once it is over an hour old (so a
--     scan someone is still reviewing is never removed) and no purchase uses
--     it (a saved receipt is kept as evidence of the expense).
-- -----------------------------------------------------------------------------
drop policy if exists "receipts: members can delete unused photos" on storage.objects;
create policy "receipts: members can delete unused photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'receipts'
    and private.can_access_receipt_path(objects.name)
    and objects.created_at < now() - interval '1 hour'
    and not exists (select 1 from public.purchases p where p.image_url = objects.name)
  );

notify pgrst, 'reload schema';

commit;
