-- =============================================================================
-- "Recently deleted": restoring soft-deleted inventory items and purchases.
--
-- Run once in the Supabase SQL Editor, after 20261202000000. Adds two
-- functions and relaxes one trigger; no tables or data change.
--
-- 1. The guard on deleted rows now allows exactly one change: a restore
--    (deleted_at back to null, nothing else changed except the item's place
--    in the list). Any other change to a deleted row is still refused.
-- 2. restore_inventory_item(household, item): puts a deleted item back, at the
--    end of the list. Refused if an item with the same name (ignoring case
--    and spacing) is already in the inventory: there can only be one.
-- 3. restore_purchase(household, purchase): puts a deleted purchase back in
--    the ledger and the spending report.
-- Both are SECURITY INVOKER (RLS applies) and check membership, so only the
-- household's own members can restore its rows.
-- =============================================================================

begin;

create or replace function private.refuse_changes_to_deleted()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.deleted_at is null then
    return new;
  end if;
  -- A restore: deleted_at cleared, everything else as it was (updated_at is
  -- set by its own trigger; an inventory item may move to the end of the
  -- list; normalized_name is generated from name, which can't change here).
  if new.deleted_at is null
     and (to_jsonb(new) - '{deleted_at,updated_at,sort_order,normalized_name}'::text[])
       = (to_jsonb(old) - '{deleted_at,updated_at,sort_order,normalized_name}'::text[]) then
    return new;
  end if;
  raise exception '%_not_found', tg_argv[0] using errcode = 'P0002';
end;
$$;
revoke all on function private.refuse_changes_to_deleted() from public, anon, authenticated;

create or replace function public.restore_inventory_item(
  p_household_id  uuid,
  p_item_id       uuid
)
returns table (name text)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_name       text;
  v_normalized text;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;

  -- Same lock as reorder_inventory_items(): the item's new place at the end
  -- can't clash with a reorder saved at the same moment.
  perform pg_advisory_xact_lock(hashtextextended('inventory_order:' || p_household_id::text, 0));

  select i.name, i.normalized_name into v_name, v_normalized
    from public.inventory_items i
   where i.id = p_item_id
     and i.household_id = p_household_id
     and i.deleted_at is not null;
  if not found then
    raise exception 'inventory_item_not_found' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.inventory_items i
     where i.household_id = p_household_id
       and i.normalized_name = v_normalized
       and i.deleted_at is null
  ) then
    raise exception 'inventory_item_name_in_use' using errcode = '23505';
  end if;

  update public.inventory_items i
     set deleted_at = null,
         sort_order = coalesce((
           select max(x.sort_order) from public.inventory_items x
            where x.household_id = p_household_id and x.deleted_at is null), 0) + 1
   where i.id = p_item_id
     and i.household_id = p_household_id
     and i.deleted_at is not null;

  return query select v_name;
end;
$$;

revoke all on function public.restore_inventory_item(uuid, uuid) from public, anon;
grant execute on function public.restore_inventory_item(uuid, uuid) to authenticated;

create or replace function public.restore_purchase(
  p_household_id  uuid,
  p_purchase_id   uuid
)
returns table (store_name text)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_store text;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;

  update public.purchases p
     set deleted_at = null
   where p.id = p_purchase_id
     and p.household_id = p_household_id
     and p.deleted_at is not null
  returning p.store_name into v_store;
  if not found then
    raise exception 'purchase_not_found' using errcode = 'P0002';
  end if;

  return query select v_store;
end;
$$;

revoke all on function public.restore_purchase(uuid, uuid) from public, anon;
grant execute on function public.restore_purchase(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
