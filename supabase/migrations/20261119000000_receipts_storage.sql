-- =============================================================================
-- Phase 3: Private storage for receipt photos
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
--
-- Files are stored at:   <household_id>/<yyyy>/<random-uuid>.<jpg|png|webp>
-- The first folder is the household id. The policies below only let a
-- signed-in user upload to, or read from, a path whose first folder is a
-- household they belong to.
--
-- The bucket is PRIVATE: there are no public URLs. The app shows a photo
-- by asking for a short-lived signed URL, which also goes through these
-- policies.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. The bucket. Supabase also enforces the size and type limits here, as a
--    second line of defence behind the app's own checks.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- -----------------------------------------------------------------------------
-- 2. Helper: may the caller use this object path?
--    True only when the first folder is a valid UUID of a household the
--    caller belongs to. Anything else (no folder, not a UUID, someone else's
--    household) is false. The CASE makes sure we never try to cast a
--    non-UUID to uuid (which would raise an error instead of returning false).
-- -----------------------------------------------------------------------------
create or replace function private.can_access_receipt_path(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_household_member(((storage.foldername(p_name))[1])::uuid)
    else false
  end;
$$;

revoke all on function private.can_access_receipt_path(text) from public, anon;
grant execute on function private.can_access_receipt_path(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Storage RLS policies (storage.objects already has RLS enabled by
--    Supabase). Only for the 'receipts' bucket and only for signed-in users.
-- -----------------------------------------------------------------------------
drop policy if exists "receipts: members can upload to their household folder" on storage.objects;
create policy "receipts: members can upload to their household folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'receipts'
    and private.can_access_receipt_path(name)
  );

drop policy if exists "receipts: members can read their household folder" on storage.objects;
create policy "receipts: members can read their household folder"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'receipts'
    and private.can_access_receipt_path(name)
  );

-- No UPDATE policy: an uploaded receipt can't be overwritten (uploads use
-- upsert = false), so the original photo stays as evidence of the expense.
-- No DELETE policy for now: removing receipts comes with purchase deletion
-- in a later phase.

commit;
