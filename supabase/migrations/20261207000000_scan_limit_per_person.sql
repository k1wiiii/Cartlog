-- =============================================================================
-- Receipt scans: a daily limit per PERSON as well as per household.
--
-- Run once in the Supabase SQL Editor, after 20261206000000. Run this WHOLE
-- file.
--
-- The limit was 60 scans a day per household only. Since people can belong to
-- up to 10 households, create new ones freely and leave them, one account
-- could get 60 more scans (paid AI readings) per new household, without end.
-- claim_receipt_scan() now also counts the caller's own scans across ALL
-- households (60 a day), so creating, leaving, switching or deleting
-- households gains nothing: the scan log now outlives a deleted household.
-- Same function signature and reply (scans left today: the smaller of the two
-- allowances). No app data changes.
-- =============================================================================

begin;

-- Deleting a household used to delete its scan log too (on delete cascade),
-- which would reset the person's count. Now the log rows stay (household
-- set to null) until they're 2 days old.
alter table private.receipt_scans alter column household_id drop not null;
alter table private.receipt_scans drop constraint if exists receipt_scans_household_id_fkey;
alter table private.receipt_scans
  add constraint receipt_scans_household_id_fkey
  foreign key (household_id) references public.households (id) on delete set null;

create index if not exists receipt_scans_user_time_idx
  on private.receipt_scans (user_id, created_at desc);

create or replace function public.claim_receipt_scan(p_household_id uuid)
returns integer  -- scans left today, after this one
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_household_limit constant integer := 60;  -- per household, per day
  c_person_limit    constant integer := 60;  -- per person, across all their households, per day
  v_user            uuid := (select auth.uid());
  v_household_used  integer;
  v_person_used     integer;
begin
  if v_user is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;

  -- One claim at a time per person and per household (always in this
  -- order, so two claims can't deadlock), so parallel requests can't all
  -- squeeze under either limit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scan-user|' || v_user::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scan|' || p_household_id::text, 0));

  -- Old entries: this household's, and this person's (including ones whose
  -- household was deleted).
  delete from private.receipt_scans
   where (household_id = p_household_id or user_id = v_user)
     and created_at < now() - interval '2 days';

  select count(*) into v_household_used
    from private.receipt_scans
   where household_id = p_household_id and created_at > now() - interval '1 day';

  -- Every household, including ones the person has since left or deleted.
  select count(*) into v_person_used
    from private.receipt_scans
   where user_id = v_user and created_at > now() - interval '1 day';

  if v_household_used >= c_household_limit or v_person_used >= c_person_limit then
    raise exception 'scan_limit_reached' using errcode = '54000';
  end if;

  insert into private.receipt_scans (household_id, user_id) values (p_household_id, v_user);
  return least(c_household_limit - v_household_used, c_person_limit - v_person_used) - 1;
end;
$$;

revoke all on function public.claim_receipt_scan(uuid) from public, anon;
grant execute on function public.claim_receipt_scan(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
