-- =============================================================================
-- Phase 2: save_purchase() — create or edit a purchase and its line items
-- in ONE transaction.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
--
-- Why a database function:
--   The Supabase client sends each insert/update as a separate HTTP request,
--   so a failure halfway (e.g. the 3rd item is invalid, or the network drops)
--   would leave a purchase with missing items. A Postgres function body runs
--   inside a single transaction: if ANY statement fails, every change it made
--   is rolled back automatically. The app makes one call and gets either the
--   whole purchase saved or nothing saved.
--
-- Security:
--   SECURITY INVOKER (the default): the function runs with the caller's own
--   permissions, so every insert/update/delete inside it is still checked by
--   the RLS policies and column grants on purchases / purchase_line_items.
--   The function adds no new powers; it only groups the steps atomically.
-- =============================================================================

begin;

create or replace function public.save_purchase(
  p_household_id        uuid,
  p_purchase_id         uuid,     -- null = create a new purchase
  p_client_request_id   uuid,     -- required when creating (makes retries safe)
  p_store_name          text,
  p_purchase_date       date,
  p_total_amount_cents  bigint,
  p_items               jsonb     -- [{id?, item_name, quantity, unit_price_cents?, line_total_cents}]
)
returns table (purchase_id uuid, already_saved boolean)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_purchase_id uuid;
  v_item        record;
  v_keep_ids    uuid[];
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  if p_purchase_id is null then
    -- CREATE --------------------------------------------------------------
    if p_client_request_id is null then
      raise exception 'missing_client_request_id' using errcode = '22023';
    end if;

    insert into public.purchases
      (household_id, store_name, purchase_date, total_amount_cents, client_request_id, created_by_user_id)
    values
      (p_household_id, p_store_name, p_purchase_date, p_total_amount_cents, p_client_request_id, (select auth.uid()))
    on conflict (household_id, client_request_id) do nothing
    returning id into v_purchase_id;

    if v_purchase_id is null then
      -- Same request was already saved (double tap / retry): return it,
      -- don't create a duplicate or add the items again.
      select p.id into v_purchase_id
      from public.purchases p
      where p.household_id = p_household_id
        and p.client_request_id = p_client_request_id;

      if v_purchase_id is null then
        raise exception 'purchase_not_found' using errcode = 'P0002';
      end if;
      return query select v_purchase_id, true;
      return;
    end if;
  else
    -- EDIT ----------------------------------------------------------------
    -- Lock the purchase so two people editing at once are applied one
    -- after the other. RLS hides purchases from other households, so a
    -- foreign id is simply "not found".
    select p.id into v_purchase_id
    from public.purchases p
    where p.id = p_purchase_id
      and p.household_id = p_household_id
    for update;

    if v_purchase_id is null then
      raise exception 'purchase_not_found' using errcode = 'P0002';
    end if;

    update public.purchases
       set store_name = p_store_name,
           purchase_date = p_purchase_date,
           total_amount_cents = p_total_amount_cents
     where id = v_purchase_id;

    -- Remove items that are no longer in the list.
    select coalesce(array_agg((e ->> 'id')::uuid), '{}')
      into v_keep_ids
      from jsonb_array_elements(p_items) e
     where e ? 'id' and e ->> 'id' is not null;

    delete from public.purchase_line_items li
     where li.purchase_id = v_purchase_id
       and not (li.id = any (v_keep_ids));
  end if;

  -- Insert new items / update kept items, preserving the given order.
  for v_item in
    select x.*, (t.ord - 1)::int as sort_order
    from jsonb_array_elements(p_items) with ordinality as t(elem, ord)
    cross join lateral jsonb_to_record(t.elem) as x(
      id uuid,
      item_name text,
      quantity numeric,
      unit_price_cents bigint,
      line_total_cents bigint
    )
  loop
    if v_item.id is null then
      insert into public.purchase_line_items
        (purchase_id, household_id, item_name, quantity, unit_price_cents, line_total_cents, sort_order)
      values
        (v_purchase_id, p_household_id, v_item.item_name, v_item.quantity,
         v_item.unit_price_cents, v_item.line_total_cents, v_item.sort_order);
    else
      update public.purchase_line_items
         set item_name = v_item.item_name,
             quantity = v_item.quantity,
             unit_price_cents = v_item.unit_price_cents,
             line_total_cents = v_item.line_total_cents,
             sort_order = v_item.sort_order
       where id = v_item.id
         and purchase_id = v_purchase_id;
      if not found then
        raise exception 'line_item_not_found' using errcode = 'P0002';
      end if;
    end if;
  end loop;

  return query select v_purchase_id, false;
end;
$$;

revoke all on function public.save_purchase(uuid, uuid, uuid, text, date, bigint, jsonb) from public, anon;
grant execute on function public.save_purchase(uuid, uuid, uuid, text, date, bigint, jsonb) to authenticated;

commit;
