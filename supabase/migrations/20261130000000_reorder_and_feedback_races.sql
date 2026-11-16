-- =============================================================================
-- Security audit fixes (2026-11-16): reorder and feedback under concurrency.
--
-- Run once in the Supabase SQL Editor, after 20261129000000. Replaces two
-- functions; no tables or data change.
--
-- 1. reorder_inventory_items(): two saves for the same household at the same
--    moment (two phones) could interleave. The UPDATE skips rows whose value
--    already matches, and a skipped row isn't locked, so the second save could
--    keep some of its own numbers and some of the first's: a mixed order with
--    duplicate positions. A stale screen (missing an item someone else just
--    added or moved) could also give two items the same number.
--    Now: saves for one household run one at a time (a transaction-scoped
--    advisory lock, taken before the UPDATE's snapshot), and EVERY item of the
--    household is renumbered 1..n in one statement: the listed items first in
--    the given order, then any the client didn't list, in their current order.
--    So positions are always unique, with no gaps.
-- 2. user_feedback rate limit: two inserts at the same moment could both see
--    19 earlier messages and both pass. Now one person's inserts are counted
--    one at a time (same kind of lock, per user).
-- =============================================================================

begin;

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

  -- One save per household at a time; released at commit. Taken in its own
  -- statement, so the UPDATE below sees the previous save's result.
  perform pg_advisory_xact_lock(hashtextextended('inventory_order:' || p_household_id::text, 0));

  with given as (
    select t.id, t.pos
      from unnest(p_item_ids) with ordinality as t(id, pos)
  ), ranked as (
    select i.id,
           row_number() over (order by g.pos nulls last, i.sort_order, i.name, i.id)::integer as pos
      from public.inventory_items i
      left join given g on g.id = i.id
     where i.household_id = p_household_id   -- ids from other households never join
  )
  update public.inventory_items i
     set sort_order = r.pos
    from ranked r
   where i.id = r.id
     and i.household_id = p_household_id
     and i.sort_order is distinct from r.pos;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.reorder_inventory_items(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_inventory_items(uuid, uuid[]) to authenticated;

create or replace function private.user_feedback_rate_limit()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('user_feedback:' || new.user_id::text, 0));
  if (select count(*) from public.user_feedback f
       where f.user_id = new.user_id and f.created_at > now() - interval '1 day') >= 20 then
    raise exception 'feedback_rate_limited' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.user_feedback_rate_limit() from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;
