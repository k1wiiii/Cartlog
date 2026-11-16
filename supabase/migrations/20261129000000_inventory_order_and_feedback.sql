-- =============================================================================
-- Inventory order (drag and drop) and user feedback.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations. It only
-- adds things: a column, a trigger, a function and a table. No data is
-- deleted; existing inventory items are numbered A to Z, the order the app
-- showed until now.
--
-- 1. inventory_items.sort_order: the household's own order of its items.
--    New items (from saved receipts) go to the end of the list.
--    Positions only need to be in the right ORDER, not 1, 2, 3...: after a
--    drag the household's items are renumbered 1..n, and new items take the
--    next number from a sequence (always higher).
-- 2. reorder_inventory_items(household, ids in order): saves a new order in
--    one statement. SECURITY INVOKER (RLS applies), checks membership, and
--    only touches items of that household: another household's ids are
--    ignored, never moved.
-- 3. user_feedback: messages sent from "Give feedback". Signed-in people can
--    only ADD their own feedback (no reading, changing or deleting through
--    the API). Read it in the Supabase dashboard (Table Editor).
-- =============================================================================

begin;

-- 1. sort_order ------------------------------------------------------------------

alter table public.inventory_items
  add column if not exists sort_order integer not null default 0;

comment on column public.inventory_items.sort_order is
  'Position in the household''s list (1 = top), set by drag and drop. Ties are shown A to Z.';

-- Number existing items A to Z, per household (the order shown until now).
update public.inventory_items i
   set sort_order = o.pos
  from (
    select id, row_number() over (partition by household_id order by name) as pos
      from public.inventory_items
  ) o
 where o.id = i.id;

create index if not exists inventory_items_household_sort_idx
  on public.inventory_items (household_id, sort_order, name);

-- New items go to the end of their household's list, whatever the client
-- sends: each gets the next number from a sequence, so items saved together
-- (one receipt) or at the same moment (two phones) still get their own
-- places, after everything already listed. (When a saved receipt re-buys an
-- existing item, that's an UPDATE, so the item keeps its place.)
create sequence if not exists private.inventory_sort_seq as integer;
select setval('private.inventory_sort_seq',
              greatest((select max(sort_order) from public.inventory_items), 1));

-- SECURITY DEFINER only so it can take the next number from the private
-- sequence; it reads and changes nothing else.
create or replace function private.inventory_items_append()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  new.sort_order := nextval('private.inventory_sort_seq');
  return new;
end;
$$;
revoke all on function private.inventory_items_append() from public, anon, authenticated;

drop trigger if exists inventory_items_append on public.inventory_items;
create trigger inventory_items_append
  before insert on public.inventory_items
  for each row execute function private.inventory_items_append();

-- Members may change the order (RLS: their own household's items only).
grant update (sort_order) on public.inventory_items to authenticated;

-- 2. reorder_inventory_items() ---------------------------------------------------

create or replace function public.reorder_inventory_items(
  p_household_id  uuid,
  p_item_ids      uuid[]   -- the household's items, top to bottom
)
returns integer            -- how many items were updated
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;
  if p_item_ids is null
     or cardinality(p_item_ids) not between 1 and 2000
     or array_position(p_item_ids, null) is not null
     or cardinality(p_item_ids) <> (select count(distinct x) from unnest(p_item_ids) x) then
    raise exception 'invalid_order' using errcode = '22023';
  end if;

  update public.inventory_items i
     set sort_order = t.pos
    from unnest(p_item_ids) with ordinality as t(id, pos)
   where i.id = t.id
     and i.household_id = p_household_id
     and i.sort_order is distinct from t.pos::integer;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.reorder_inventory_items(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_inventory_items(uuid, uuid[]) to authenticated;

-- 3. user_feedback ---------------------------------------------------------------

create table if not exists public.user_feedback (
  id          uuid primary key default gen_random_uuid(),
  -- Always the signed-in person: it's the default, it can't be supplied
  -- (only "message" is granted), and the policy checks it.
  user_id     uuid not null default auth.uid() references public.users (id) on delete cascade,
  message     text not null check (char_length(btrim(message)) between 1 and 2000),
  created_at  timestamptz not null default now()
);
alter table public.user_feedback enable row level security;

comment on table public.user_feedback is
  'Feedback sent from the app ("Give feedback"). Write-only for users; read it in the dashboard.';

create index if not exists user_feedback_user_created_idx on public.user_feedback (user_id, created_at desc);

revoke all on public.user_feedback from anon, authenticated;
grant insert (message) on public.user_feedback to authenticated;

drop policy if exists "feedback: people add their own" on public.user_feedback;
create policy "feedback: people add their own"
  on public.user_feedback for insert to authenticated
  with check (user_id = (select auth.uid()));
-- No select, update or delete policies: nobody can read or change feedback
-- through the API (the dashboard and service role still can).

-- At most 20 messages per person per day, so a stuck button or a script
-- can't flood the table. SECURITY DEFINER only to count the person's own
-- recent rows (they can't read the table themselves); it reads nothing else.
create or replace function private.user_feedback_rate_limit()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.user_feedback f
       where f.user_id = new.user_id and f.created_at > now() - interval '1 day') >= 20 then
    raise exception 'feedback_rate_limited' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.user_feedback_rate_limit() from public, anon, authenticated;

drop trigger if exists user_feedback_rate_limit on public.user_feedback;
create trigger user_feedback_rate_limit
  before insert on public.user_feedback
  for each row execute function private.user_feedback_rate_limit();

notify pgrst, 'reload schema';

commit;
