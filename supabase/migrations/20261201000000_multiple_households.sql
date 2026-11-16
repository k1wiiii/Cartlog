-- =============================================================================
-- Several households per person.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations. Replaces
-- three functions; no tables or data change.
--
-- The schema is already many-to-many: public.household_members (household_id,
-- user_id, role 'admin' | 'member', primary key on both ids) links people to
-- households, and public.users has no household_id column. Every table's RLS
-- checks private.is_household_member(<row's household_id>), so a person only
-- ever reads or writes rows of households they belong to, however many.
--
-- Until now create_household() and accept_invitation() refused anyone who was
-- already in a household (and get_invitation() said 'in_other_household').
-- This lifts that rule, with a cap of 10 households per person. Membership
-- still only comes from these two functions (there's no insert policy on
-- household_members): creating a household, or a valid single-use invite.
-- =============================================================================

begin;

-- At most 10 households per person. Serialised per person, so two joins at
-- the same moment can't both pass the count.
create or replace function private.check_household_limit(p_user_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('memberships|' || p_user_id::text, 0));
  if (select count(*) from public.household_members m where m.user_id = p_user_id) >= 10 then
    raise exception 'too_many_households' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function private.check_household_limit(uuid) from public, anon, authenticated;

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

  perform private.check_household_limit(v_user_id);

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

  perform private.check_household_limit(v_user_id);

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

revoke all on function public.create_household(text) from public, anon;
grant execute on function public.create_household(text) to authenticated;
revoke all on function public.get_invitation(text) from public, anon;
grant execute on function public.get_invitation(text) to authenticated;
revoke all on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;

notify pgrst, 'reload schema';

commit;
