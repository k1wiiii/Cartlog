-- =============================================================================
-- Phase 1: App foundation — users, households, household_members
--
-- Run once in the Supabase SQL Editor (or with `supabase db push`).
-- The whole script runs in one transaction: it either fully applies or not at all.
--
-- Security model (summary):
--   * RLS is enabled on every table in the same transaction that creates it,
--     so there is never a moment where a table is exposed without policies.
--   * Household-scoped rows are visible/changeable only when the caller's
--     auth.uid() is in household_members for that household_id.
--   * Membership checks live in SECURITY DEFINER helpers in a `private` schema.
--     This avoids infinite RLS recursion (a household_members policy that
--     queries household_members) and the `private` schema is NOT exposed
--     through the Supabase Data API, so the helpers cannot be called directly.
--   * Nobody can INSERT into households / household_members directly. New
--     households are created through public.create_household(), which also
--     makes the creator the admin. (Joining by invitation comes in a later
--     phase, also through a controlled function.)
--   * The `anon` role (signed-out visitors) gets no access at all.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Private schema for helper functions (not exposed via the Data API)
-- -----------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------

-- 1a. users: one public profile row per Supabase Auth user.
create table public.users (
  id            uuid primary key references auth.users (id) on delete cascade,
  email         text,
  display_name  text check (display_name is null or char_length(display_name) between 1 and 80),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table public.users enable row level security;

-- 1b. households
create table public.households (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  created_at  timestamptz not null default now()
);
alter table public.households enable row level security;

-- 1c. household_members: who belongs to which household, and with what role.
create table public.household_members (
  household_id  uuid not null references public.households (id) on delete cascade,
  user_id       uuid not null references public.users (id) on delete cascade,
  role          text not null default 'member' check (role in ('admin', 'member')),
  joined_at     timestamptz not null default now(),
  primary key (household_id, user_id)
);
alter table public.household_members enable row level security;

-- The primary key already indexes (household_id, user_id). This second index
-- makes "which households am I in?" fast, which every RLS check relies on.
create index household_members_user_id_idx on public.household_members (user_id);

-- -----------------------------------------------------------------------------
-- 2. Table privileges (defence in depth, on top of RLS)
--    Supabase grants broad table privileges to anon/authenticated by default;
--    narrow them so even a policy mistake cannot widen access.
-- -----------------------------------------------------------------------------
revoke all on public.users, public.households, public.household_members from anon, authenticated;

-- users: read; update only your display name (id/email are managed by Auth).
grant select on public.users to authenticated;
grant update (display_name) on public.users to authenticated;

-- households: read, rename, delete. Insert only via create_household().
grant select, delete on public.households to authenticated;
grant update (name) on public.households to authenticated;

-- household_members: read, change role, remove. Insert only via functions.
grant select, delete on public.household_members to authenticated;
grant update (role) on public.household_members to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Membership helper functions (SECURITY DEFINER, private schema)
--    They run with the owner's rights, so they can read household_members
--    without triggering its RLS policies again (no recursion). They only ever
--    answer questions about the *calling* user, so they leak nothing.
-- -----------------------------------------------------------------------------
create or replace function private.is_household_member(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.household_members m
    where m.household_id = p_household_id
      and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_household_admin(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.household_members m
    where m.household_id = p_household_id
      and m.user_id = (select auth.uid())
      and m.role = 'admin'
  );
$$;

-- True when the calling user and p_user_id share at least one household.
create or replace function private.shares_household_with(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.household_members mine
    join public.household_members theirs
      on theirs.household_id = mine.household_id
    where mine.user_id = (select auth.uid())
      and theirs.user_id = p_user_id
  );
$$;

revoke all on function private.is_household_member(uuid)   from public, anon;
revoke all on function private.is_household_admin(uuid)    from public, anon;
revoke all on function private.shares_household_with(uuid) from public, anon;
grant execute on function private.is_household_member(uuid)   to authenticated;
grant execute on function private.is_household_admin(uuid)    to authenticated;
grant execute on function private.shares_household_with(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. RLS policies
--    `(select auth.uid())` is wrapped in a sub-select so Postgres evaluates it
--    once per query instead of once per row (Supabase performance guidance).
--    Every policy is limited `to authenticated`, so anon matches none of them.
-- -----------------------------------------------------------------------------

-- 4a. users ------------------------------------------------------------------
-- Read: yourself, plus people who share a household with you. Nobody else.
create policy "users: read self and household co-members"
  on public.users
  for select
  to authenticated
  using (
    id = (select auth.uid())
    or private.shares_household_with(id)
  );

-- Update: only your own profile row (column grant limits it to display_name).
create policy "users: update own profile"
  on public.users
  for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- No INSERT policy: rows are created by the signup trigger (section 5).
-- No DELETE policy: rows are removed automatically when the auth user is deleted.

-- 4b. households -------------------------------------------------------------
-- Read: only households you are a member of.
create policy "households: members can read"
  on public.households
  for select
  to authenticated
  using (private.is_household_member(id));

-- Update (rename): admins of that household only.
create policy "households: admins can update"
  on public.households
  for update
  to authenticated
  using (private.is_household_admin(id))
  with check (private.is_household_admin(id));

-- Delete: admins of that household only (cascades to its memberships).
create policy "households: admins can delete"
  on public.households
  for delete
  to authenticated
  using (private.is_household_admin(id));

-- No INSERT policy: use public.create_household() instead (section 6).

-- 4c. household_members ------------------------------------------------------
-- Read: membership rows of households you belong to (your co-members).
create policy "household_members: members can read their household"
  on public.household_members
  for select
  to authenticated
  using (private.is_household_member(household_id));

-- Update (change someone's role): admins of that household only.
create policy "household_members: admins can change roles"
  on public.household_members
  for update
  to authenticated
  using (private.is_household_admin(household_id))
  with check (private.is_household_admin(household_id));

-- Delete: an admin can remove anyone from their household;
-- any member can remove themselves (leave the household).
create policy "household_members: admins remove, members leave"
  on public.household_members
  for delete
  to authenticated
  using (
    private.is_household_admin(household_id)
    or user_id = (select auth.uid())
  );

-- No INSERT policy: otherwise anyone could add themselves to any household.

-- -----------------------------------------------------------------------------
-- 5. Signup trigger: create a public.users row for every new auth user,
--    and keep the email in sync if it changes in Auth.
-- -----------------------------------------------------------------------------
create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.users (id, email, display_name)
  values (
    new.id,
    new.email,
    nullif(
      left(
        btrim(coalesce(
          new.raw_user_meta_data ->> 'display_name',
          new.raw_user_meta_data ->> 'full_name',
          split_part(coalesce(new.email, ''), '@', 1)
        )),
        80
      ),
      ''
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

create or replace function private.handle_auth_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.users
     set email = new.email,
         updated_at = now()
   where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function private.handle_auth_user_email_change();

-- Backfill profiles for anyone who signed up before this migration ran.
insert into public.users (id, email)
select u.id, u.email from auth.users u
on conflict (id) do nothing;

-- Keep users.updated_at current on profile edits.
create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger users_touch_updated_at
  before update on public.users
  for each row execute function private.touch_updated_at();

-- Trigger functions are invoked by the triggers, never called directly.
revoke all on function private.handle_new_auth_user()          from public, anon, authenticated;
revoke all on function private.handle_auth_user_email_change() from public, anon, authenticated;
revoke all on function private.touch_updated_at()              from public, anon;

-- -----------------------------------------------------------------------------
-- 6. create_household(): the only way to create a household.
--    Atomically creates the household and makes the caller its admin, so a
--    household can never exist without an admin and a caller can never
--    attach themselves to someone else's household.
--    Call from the app with: supabase.rpc('create_household', { p_name: '...' })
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

  if p_name is null or char_length(btrim(p_name)) not between 1 and 80 then
    raise exception 'Household name must be 1 to 80 characters' using errcode = '22023';
  end if;

  -- Safety net in case the signup trigger did not run (e.g. users created
  -- before this migration).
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

revoke all on function public.create_household(text) from public, anon;
grant execute on function public.create_household(text) to authenticated;

commit;
