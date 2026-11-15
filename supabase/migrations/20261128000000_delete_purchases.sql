-- =============================================================================
-- Correcting the ledger: delete an item from a purchase, or a whole purchase.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations. It only
-- ADDS two functions; no table or row is changed by running it.
--
-- delete_purchase_line_item(household, item)
--   Deletes one item and takes what was paid for it
--   (line_total_cents - discount_cents) off the purchase's total, in integer
--   cents (bigint), in ONE transaction. The spending report adds up
--   purchases.total_amount_cents, so it shows the corrected total at once.
--   Subtracting (rather than re-adding the remaining items) keeps anything
--   in the receipt total that isn't an item, such as tax or rounding.
--   If it was the purchase's last item, the whole purchase is deleted
--   (a purchase always has at least one item).
--
-- delete_purchase(household, purchase)
--   Deletes a purchase and, through the existing ON DELETE CASCADE, its items.
--
-- Both are SECURITY INVOKER: they run as the signed-in person, so the RLS
-- policies (members of the household only) apply to every row they touch.
-- On top of that, each checks membership itself and only touches rows whose
-- household_id is the one passed in, which the app takes from the session.
-- Another household's ids therefore find nothing ("not found"), never a row.
--
-- Nothing else changes: inventory and the shopping list are not linked to
-- purchases (Phase 5: no cascades between the list and the ledger), and the
-- receipt photo is removed by the app afterwards (Storage).
-- =============================================================================

begin;

create or replace function public.delete_purchase_line_item(
  p_household_id  uuid,
  p_line_item_id  uuid
)
returns table (purchase_id uuid, purchase_deleted boolean, total_amount_cents bigint, image_url text)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_purchase_id uuid;
  v_total       bigint;
  v_image       text;
  v_paid        bigint;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;

  select li.purchase_id into v_purchase_id
    from public.purchase_line_items li
   where li.id = p_line_item_id
     and li.household_id = p_household_id;
  if v_purchase_id is null then
    raise exception 'line_item_not_found' using errcode = 'P0002';
  end if;

  -- Lock the purchase, so two corrections at the same moment (two phones)
  -- can't both subtract from the same old total.
  select p.total_amount_cents, p.image_url into v_total, v_image
    from public.purchases p
   where p.id = v_purchase_id
     and p.household_id = p_household_id
     for update;
  if v_total is null then
    raise exception 'line_item_not_found' using errcode = 'P0002';
  end if;

  -- Delete the item now that the purchase is locked (it may have just been
  -- deleted by someone else: then nothing is changed).
  delete from public.purchase_line_items li
   where li.id = p_line_item_id
     and li.household_id = p_household_id
     and li.purchase_id = v_purchase_id
  returning li.line_total_cents - li.discount_cents into v_paid;
  if v_paid is null then
    raise exception 'line_item_not_found' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.purchase_line_items li
     where li.purchase_id = v_purchase_id and li.household_id = p_household_id
  ) then
    -- That was the last item: remove the purchase too.
    delete from public.purchases p
     where p.id = v_purchase_id and p.household_id = p_household_id;
    return query select v_purchase_id, true, 0::bigint, v_image;
    return;
  end if;

  -- Integer cents only. Never below zero (the table's check would refuse it).
  v_total := greatest(v_total - v_paid, 0);
  update public.purchases p
     set total_amount_cents = v_total
   where p.id = v_purchase_id and p.household_id = p_household_id;

  return query select v_purchase_id, false, v_total, null::text;
end;
$$;

revoke all on function public.delete_purchase_line_item(uuid, uuid) from public, anon;
grant execute on function public.delete_purchase_line_item(uuid, uuid) to authenticated;

create or replace function public.delete_purchase(
  p_household_id  uuid,
  p_purchase_id   uuid
)
returns table (image_url text)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_image text;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;

  delete from public.purchases p
   where p.id = p_purchase_id
     and p.household_id = p_household_id
  returning p.image_url into v_image;
  if not found then
    raise exception 'purchase_not_found' using errcode = 'P0002';
  end if;

  return query select v_image;
end;
$$;

revoke all on function public.delete_purchase(uuid, uuid) from public, anon;
grant execute on function public.delete_purchase(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
