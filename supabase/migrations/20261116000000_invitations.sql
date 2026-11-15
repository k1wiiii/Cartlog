-- =============================================================================
-- Phase 2: Household invitations
--
-- Run once in the Supabase SQL Editor, after 20261115000000_app_foundation.sql.
--
-- How an invite works:
--   1. An admin calls create_invitation(). The database generates a random
--      token, stores only its SHA-256 hash, and returns the raw token ONCE.
--      The app turns it into a link: /join/<token>.
--   2. The invited person signs in and opens the link. get_invitation()
--      shows them which household it is for.
--   3. They press "Join". accept_invitation() checks the token is valid,
--      unexpired, unused and not revoked, adds them to household_members,
--      and marks the invite used, all in one transaction.
--
-- Why this is safe:
--   * The URL contains no household_id, only an unguessable token
--     (two v4 UUIDs = 244 random bits from Postgres' strong random source).
--   * Only the hash is stored, so even someone who could read the table
--     could not rebuild a working link.
--   * Each token works once, expires (7 days by default) and can be revoked.
--   * There is still NO insert policy on household_members. The only ways
--     in are create_household() (you become admin of a new household) and
--     accept_invitation() (you hold a valid token).
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Table
-- -----------------------------------------------------------------------------
create table public.invitations (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households (id) on delete cascade,
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  role          text not null default 'member' check (role in ('admin', 'member')),
  created_by    uuid references public.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  used_at       timestamptz,
  used_by       uuid references public.users (id) on delete set null,
  revoked_at    timestamptz,
  check (expires_at > created_at),
  check (used_by is null or used_at is not null)
);
alter table public.invitations enable row level security;

create index invitations_household_id_idx on public.invitations (household_id);

-- -----------------------------------------------------------------------------
-- 2. Privileges: admins may list and revoke invites, but can never read
--    token_hash (column-level grant), and nobody inserts directly.
-- -----------------------------------------------------------------------------
revoke all on public.invitations from anon, authenticated;
grant select (id, household_id, role, created_by, created_at, expires_at, used_at, used_by, revoked_at)
  on public.invitations to authenticated;
grant update (revoked_at) on public.invitations to authenticated;

-- -----------------------------------------------------------------------------
-- 3. RLS policies
-- -----------------------------------------------------------------------------
-- Read: only admins of the invite's household (to see pending invites).
create policy "invitations: admins can read"
  on public.invitations
  for select
  to authenticated
  using (private.is_household_admin(household_id));

-- Update: only admins of that household, and only to revoke (revoked_at must
-- end up set; the column grant stops any other column from changing).
create policy "invitations: admins can revoke"
  on public.invitations
  for update
  to authenticated
  using (private.is_household_admin(household_id))
  with check (private.is_household_admin(household_id) and revoked_at is not null);

-- No INSERT policy: use create_invitation().
-- No DELETE policy: invites are kept as an audit trail (revoke instead).

-- -----------------------------------------------------------------------------
-- 4. Helper: hash a raw token the same way everywhere.
-- -----------------------------------------------------------------------------
create or replace function private.invitation_token_hash(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
$$;

revoke all on function private.invitation_token_hash(text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. create_invitation(): admins only. Returns the raw token exactly once.
-- -----------------------------------------------------------------------------
create or replace function public.create_invitation(
  p_household_id uuid,
  p_role         text default 'member',
  p_valid_hours  integer default 168
)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_token   text;
  v_active  integer;
begin
  if v_user_id is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if not private.is_household_admin(p_household_id) then
    raise exception 'not_household_admin' using errcode = '42501';
  end if;

  if p_role not in ('admin', 'member') then
    raise exception 'invalid_role' using errcode = '22023';
  end if;

  if p_valid_hours is null or p_valid_hours not between 1 and 720 then
    raise exception 'invalid_expiry' using errcode = '22023';
  end if;

  -- Limit outstanding invites so a household cannot accumulate thousands.
  select count(*) into v_active
  from public.invitations i
  where i.household_id = p_household_id
    and i.used_at is null
    and i.revoked_at is null
    and i.expires_at > now();
  if v_active >= 20 then
    raise exception 'too_many_active_invites' using errcode = '54000';
  end if;

  -- 64 hex characters, 244 bits of randomness from a cryptographically
  -- secure source (gen_random_uuid uses pg_strong_random).
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  return query
  insert into public.invitations (household_id, token_hash, role, created_by, expires_at)
  values (
    p_household_id,
    private.invitation_token_hash(v_token),
    p_role,
    v_user_id,
    now() + make_interval(hours => p_valid_hours)
  )
  returning invitations.id, v_token, invitations.expires_at;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. get_invitation(): lets a signed-in person holding a token see what they
--    are being invited to. Returns no row for an unknown token. Exposes only
--    the household name and inviter's display name, never ids.
-- -----------------------------------------------------------------------------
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
      when i.used_at is not null then 'used'
      when i.expires_at <= now() then 'expired'
      else 'valid'
    end
  from public.invitations i
  join public.households h on h.id = i.household_id
  left join public.users u on u.id = i.created_by
  where i.token_hash = private.invitation_token_hash(p_token);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. accept_invitation(): validates and consumes the token atomically.
--    FOR UPDATE locks the invite row, so two people pressing "Join" with the
--    same link at the same moment cannot both get in.
-- -----------------------------------------------------------------------------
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

  if v_invite.revoked_at is not null then
    raise exception 'invite_revoked' using errcode = 'P0001';
  end if;
  if v_invite.used_at is not null then
    raise exception 'invite_used' using errcode = 'P0001';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'invite_expired' using errcode = 'P0001';
  end if;

  -- Safety net in case the signup trigger did not create a profile.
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

revoke all on function public.create_invitation(uuid, text, integer) from public, anon;
revoke all on function public.get_invitation(text)                   from public, anon;
revoke all on function public.accept_invitation(text)                from public, anon;
grant execute on function public.create_invitation(uuid, text, integer) to authenticated;
grant execute on function public.get_invitation(text)                   to authenticated;
grant execute on function public.accept_invitation(text)                to authenticated;

commit;
