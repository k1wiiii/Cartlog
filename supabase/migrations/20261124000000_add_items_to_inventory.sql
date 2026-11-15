-- =============================================================================
-- Phase 4: add_items_to_inventory(): put newly bought items into the inventory.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
--
-- Called by the app after a scanned receipt is saved. For each item name:
--   * not in the inventory yet  -> add it ('available', category 'unassigned'
--                                  unless one is given, last bought = that date)
--   * already in the inventory  -> mark it 'available' again and update the
--                                  last-bought date. Its name and category are
--                                  kept (the household may have tidied them).
--     If the receipt is OLDER than the item's last-bought date (e.g. an old
--     receipt scanned late), nothing changes: a newer purchase already
--     updated it, and the person may have marked it finished since.
-- Names match ignoring case and surrounding spaces ("Milk" = " milk "), using
-- the unique index from the inventory_items migration.
--
-- One statement, so the whole batch is applied or none of it. SECURITY
-- INVOKER: RLS on inventory_items decides what the caller may add or change,
-- so a household_id the caller isn't a member of is refused.
-- Inventory stays independent of purchases: only names and a date are copied.
-- =============================================================================

begin;

create or replace function public.add_items_to_inventory(
  p_household_id    uuid,
  p_purchase_date   date,
  p_items           jsonb   -- [{name, category?}], at most 200
)
returns table (added integer, restocked integer)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_purchase_date is null then
    raise exception 'missing_purchase_date' using errcode = '22023';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) > 200 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  return query
  with incoming as (
    -- One row per name (a receipt can list the same product twice).
    select distinct on (lower(x.clean_name))
           x.clean_name as name,
           coalesce(x.category, 'unassigned') as category
    from (
      select left(regexp_replace(btrim(t.elem ->> 'name'), '\s+', ' ', 'g'), 120) as clean_name,
             t.elem ->> 'category' as category,
             t.ord
      from jsonb_array_elements(p_items) with ordinality as t(elem, ord)
    ) x
    where x.clean_name <> ''
    order by lower(x.clean_name), x.ord
  ),
  upserted as (
    insert into public.inventory_items as i
      (household_id, name, category, status, last_purchased_date)
    select p_household_id, n.name, n.category, 'available', p_purchase_date
    from incoming n
    on conflict (household_id, lower(btrim(name))) do update
      set status = 'available',
          last_purchased_date = excluded.last_purchased_date
      where i.last_purchased_date is null
         or i.last_purchased_date <= excluded.last_purchased_date
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted)::int,
         count(*) filter (where not inserted)::int
  from upserted;
end;
$$;

revoke all on function public.add_items_to_inventory(uuid, date, jsonb) from public, anon;
grant execute on function public.add_items_to_inventory(uuid, date, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
