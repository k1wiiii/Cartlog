-- =============================================================================
-- Deleting a purchase can also remove the inventory items it added.
--
-- Run once in the Supabase SQL Editor, after 20261205000000. Run this WHOLE
-- file.
--
-- 1. inventory_items.source_purchase_id: the purchase that first ADDED the
--    item to the inventory. Set only when a purchase creates the item; cleared
--    as soon as anything buys it again (another receipt), because then it
--    isn't just that purchase's item any more. Items added before this
--    migration have no link. Not a foreign key: no cascades either way.
-- 2. add_items_to_inventory(household, date, items, purchase_id default null):
--    sets / clears that link. The old 3-argument version is replaced.
-- 3. save_receipt_purchase(): passes the new purchase's id.
-- 4. delete_purchase(household, purchase, also_inventory default false):
--    when also_inventory is true, the items this purchase added (and nothing
--    bought again since) are soft-deleted too (deleted_at = now()), in the
--    same transaction. They show in "Recently deleted" and can be restored.
--    Returns how many were removed.
-- Everything stays SECURITY INVOKER (RLS applies) with membership checks.
-- No hard deletes, and deleting a purchase never cascades by itself.
-- =============================================================================

begin;

-- 1. The link ------------------------------------------------------------------------

-- Deliberately NOT a foreign key: the inventory and the ledger stay
-- independent (no cascades either way; see inventory-items.test.mjs). It's a
-- note that only delete_purchase() reads, and only within the caller's own
-- household, so a wrong or foreign id can't reach anyone else's items.
alter table public.inventory_items
  add column if not exists source_purchase_id uuid;

create index if not exists inventory_items_source_purchase_idx
  on public.inventory_items (source_purchase_id)
  where source_purchase_id is not null;

-- Cleared by add_items_to_inventory() when the item is bought again.
grant update (source_purchase_id) on public.inventory_items to authenticated;

-- 2. add_items_to_inventory(): records which purchase added each new item ----------
-- Same as in 20261202000000, plus p_purchase_id.

drop function if exists public.add_items_to_inventory(uuid, date, jsonb);

create or replace function public.add_items_to_inventory(
  p_household_id    uuid,
  p_purchase_date   date,
  p_items           jsonb,              -- [{name, quantity?}], at most 200
  p_purchase_id     uuid default null   -- the purchase these items come from, if any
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

  -- Quantities: a number above 0 and at most 100000, if given.
  if exists (
    select 1 from jsonb_array_elements(p_items) e
     where e ? 'quantity'
       and (jsonb_typeof(e -> 'quantity') <> 'number'
            or (e ->> 'quantity')::numeric <= 0
            or (e ->> 'quantity')::numeric > 100000)
  ) then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  return query
  with raw as (
    select btrim(left(regexp_replace(btrim(t.elem ->> 'name'), '\s+', ' ', 'g'), 120)) as clean_name,
           round(coalesce((t.elem ->> 'quantity')::numeric, 1), 3) as qty,
           t.ord
      from jsonb_array_elements(p_items) with ordinality as t(elem, ord)
  ),
  incoming as (
    -- One row per normalized name, first spelling wins, quantities added.
    select distinct on (lower(r.clean_name))
           r.clean_name as name,
           sum(r.qty) over (partition by lower(r.clean_name)) as qty
      from raw r
     where r.clean_name <> ''
     order by lower(r.clean_name), r.ord
  ),
  upserted as (
    insert into public.inventory_items as i
      (household_id, name, status, last_purchased_date, quantity, source_purchase_id)
    select p_household_id, n.name, 'available', p_purchase_date, least(n.qty, 9999999), p_purchase_id
      from incoming n
    on conflict (household_id, normalized_name) where deleted_at is null do update
      set quantity = least(
            case
              when i.status <> 'finished' then i.quantity + excluded.quantity
              when i.last_purchased_date is null
                or i.last_purchased_date <= excluded.last_purchased_date then excluded.quantity
              else i.quantity
            end, 9999999),
          status = case
                     when i.last_purchased_date is null
                       or i.last_purchased_date <= excluded.last_purchased_date then 'available'
                     else i.status
                   end,
          last_purchased_date = greatest(i.last_purchased_date, excluded.last_purchased_date),
          -- Bought again: no longer only the first purchase's item.
          source_purchase_id = null
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted)::int,
         count(*) filter (where not inserted)::int
    from upserted;
end;
$$;

revoke all on function public.add_items_to_inventory(uuid, date, jsonb, uuid) from public, anon;
grant execute on function public.add_items_to_inventory(uuid, date, jsonb, uuid) to authenticated;

-- 3. save_receipt_purchase(): passes the new purchase's id ---------------------------
-- Same as in 20261204000000, except for the purchase id given to
-- add_items_to_inventory().

create or replace function public.save_receipt_purchase(
  p_household_id        uuid,
  p_client_request_id   uuid,
  p_store_name          text,
  p_purchase_date       date,
  p_total_amount_cents  bigint,
  p_items               jsonb,
  p_image_url           text,    -- null for a purchase typed in by hand
  p_confirm_duplicate   boolean,
  p_names               jsonb,   -- [{receipt_text, item_name}] for the household dictionary
  p_inventory           jsonb    -- [{name, quantity}] for add_items_to_inventory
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
  select s.purchase_id, s.already_saved, s.duplicate_of into r
  from public.save_purchase(
    p_household_id, null, p_client_request_id, p_store_name, p_purchase_date,
    p_total_amount_cents, p_items, p_image_url, p_confirm_duplicate
  ) as s;

  -- Only a NEW purchase updates names and inventory. A retry of one that was
  -- already saved returns early: its names and inventory were saved with it.
  if r.purchase_id is not null and not r.already_saved then
    begin
      perform public.remember_item_names(p_household_id, coalesce(p_names, '[]'::jsonb));
    exception when others then
      -- Logged in Postgres; the purchase carries on without it.
      raise warning 'household dictionary not updated: % (%)', sqlerrm, sqlstate;
    end;
    perform public.add_items_to_inventory(
      p_household_id, p_purchase_date, coalesce(p_inventory, '[]'::jsonb), r.purchase_id
    );
  end if;

  return query select r.purchase_id, r.already_saved, r.duplicate_of;
end;
$$;

revoke all on function public.save_receipt_purchase(uuid, uuid, text, date, bigint, jsonb, text, boolean, jsonb, jsonb) from public, anon;
grant execute on function public.save_receipt_purchase(uuid, uuid, text, date, bigint, jsonb, text, boolean, jsonb, jsonb) to authenticated;

-- 4. delete_purchase(): optionally removes the items it added ----------------------
-- Same as in 20261202000000, plus p_also_inventory. The return type changes
-- (inventory_removed), so the old function is dropped first.

drop function if exists public.delete_purchase(uuid, uuid);

create or replace function public.delete_purchase(
  p_household_id      uuid,
  p_purchase_id       uuid,
  p_also_inventory    boolean default false
)
returns table (image_url text, inventory_removed integer)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_image   text;
  v_removed integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;

  update public.purchases p
     set deleted_at = now()
   where p.id = p_purchase_id
     and p.household_id = p_household_id
     and p.deleted_at is null
  returning p.image_url into v_image;
  if not found then
    raise exception 'purchase_not_found' using errcode = 'P0002';
  end if;

  if coalesce(p_also_inventory, false) then
    -- Soft: same deleted_at as the purchase (one transaction, so now() matches).
    update public.inventory_items i
       set deleted_at = now()
     where i.household_id = p_household_id
       and i.source_purchase_id = p_purchase_id
       and i.deleted_at is null;
    get diagnostics v_removed = row_count;
  end if;

  return query select v_image, v_removed;
end;
$$;

revoke all on function public.delete_purchase(uuid, uuid, boolean) from public, anon;
grant execute on function public.delete_purchase(uuid, uuid, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;
