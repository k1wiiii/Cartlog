-- =============================================================================
-- Discounts on line items.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
--
-- Receipts print discounts and promotions under the item they apply to, e.g.
--     MAGNOLIA FR MILK 1L   2 @ 3.45      6.90
--       PROMO                             -1.00
-- Each line item now records that discount:
--   line_total_cents  the price as printed (quantity x unit price), before discount
--   discount_cents    the discount on that line (0 if none), never more than
--                     line_total_cents
--   paid for the line = line_total_cents - discount_cents
-- Existing rows get 0, so their amounts don't change.
--
-- save_purchase() reads the new optional "discount_cents" key from each item.
-- Its parameters are unchanged, so it is replaced in place (no DROP). It is
-- still ONE transaction and SECURITY INVOKER, so RLS applies to every step.
-- =============================================================================

begin;

-- 1. The column ----------------------------------------------------------------

alter table public.purchase_line_items
  add column if not exists discount_cents bigint not null default 0;

alter table public.purchase_line_items
  drop constraint if exists purchase_line_items_discount_cents_check;
alter table public.purchase_line_items
  add constraint purchase_line_items_discount_cents_check
  check (discount_cents >= 0 and discount_cents <= line_total_cents);

comment on column public.purchase_line_items.line_total_cents is
  'Price of the line as printed (quantity x unit price), before discount_cents.';
comment on column public.purchase_line_items.discount_cents is
  'Discount on this line. Amount paid for the line = line_total_cents - discount_cents.';

-- Members may correct the discount, like the other item fields.
grant update (discount_cents) on public.purchase_line_items to authenticated;

-- 2. save_purchase() v3: also saves discount_cents ---------------------------------

create or replace function public.save_purchase(
  p_household_id        uuid,
  p_purchase_id         uuid,     -- null = create a new purchase
  p_client_request_id   uuid,     -- required when creating (makes retries safe)
  p_store_name          text,
  p_purchase_date       date,
  p_total_amount_cents  bigint,
  p_items               jsonb,    -- [{id?, item_name, quantity, unit_price_cents?, line_total_cents, discount_cents?}]
  p_image_url           text    default null,
  p_confirm_duplicate   boolean default false
)
returns table (purchase_id uuid, already_saved boolean, duplicate_of uuid)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_purchase_id  uuid;
  v_duplicate_id uuid;
  v_item         record;
  v_keep_ids     uuid[];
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

    -- Serialise saves of "the same receipt" in this household, so two people
    -- (or two taps) saving it at the same moment can't both pass the
    -- duplicate check. The lock is released when the transaction ends.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        p_household_id::text || '|' || p_purchase_date::text || '|' || p_total_amount_cents::text, 0));

    -- Retry of a request that was already saved (double tap / lost
    -- response): return the saved purchase, never flag it as a duplicate.
    select p.id into v_purchase_id
    from public.purchases p
    where p.household_id = p_household_id
      and p.client_request_id = p_client_request_id;

    if v_purchase_id is not null then
      return query select v_purchase_id, true, null::uuid;
      return;
    end if;

    if p_image_url is not null then
      -- The photo must exist in the receipts bucket and be readable by the
      -- caller (Storage RLS: only members of the household in its path).
      if not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'receipts' and o.name = p_image_url
      ) then
        raise exception 'receipt_image_not_found' using errcode = 'P0002';
      end if;

      -- The same photo can only be saved once, confirmed or not.
      select p.id into v_duplicate_id
      from public.purchases p
      where p.household_id = p_household_id
        and p.image_url = p_image_url;

      if v_duplicate_id is not null then
        raise exception 'receipt_already_saved' using errcode = '23505';
      end if;
    end if;

    if not coalesce(p_confirm_duplicate, false) then
      -- Same store (ignoring case and spacing), same date, same total.
      select p.id into v_duplicate_id
      from public.purchases p
      where p.household_id = p_household_id
        and p.purchase_date = p_purchase_date
        and p.total_amount_cents = p_total_amount_cents
        and lower(regexp_replace(btrim(p.store_name), '\s+', ' ', 'g'))
          = lower(regexp_replace(btrim(p_store_name), '\s+', ' ', 'g'))
      order by p.created_at
      limit 1;

      if v_duplicate_id is not null then
        -- Nothing is saved; the app asks the person to confirm.
        return query select null::uuid, false, v_duplicate_id;
        return;
      end if;
    end if;

    insert into public.purchases
      (household_id, store_name, purchase_date, total_amount_cents,
       client_request_id, created_by_user_id, image_url)
    values
      (p_household_id, p_store_name, p_purchase_date, p_total_amount_cents,
       p_client_request_id, (select auth.uid()), p_image_url)
    returning id into v_purchase_id;
  else
    -- EDIT ----------------------------------------------------------------
    -- p_image_url and p_confirm_duplicate are ignored: the photo can't be
    -- changed, and the person is correcting an existing purchase.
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
      line_total_cents bigint,
      discount_cents bigint
    )
  loop
    if v_item.id is null then
      insert into public.purchase_line_items
        (purchase_id, household_id, item_name, quantity, unit_price_cents, line_total_cents,
         discount_cents, sort_order)
      values
        (v_purchase_id, p_household_id, v_item.item_name, v_item.quantity,
         v_item.unit_price_cents, v_item.line_total_cents,
         coalesce(v_item.discount_cents, 0), v_item.sort_order);
    else
      update public.purchase_line_items
         set item_name = v_item.item_name,
             quantity = v_item.quantity,
             unit_price_cents = v_item.unit_price_cents,
             line_total_cents = v_item.line_total_cents,
             discount_cents = coalesce(v_item.discount_cents, 0),
             sort_order = v_item.sort_order
       where id = v_item.id
         and purchase_id = v_purchase_id;
      if not found then
        raise exception 'line_item_not_found' using errcode = 'P0002';
      end if;
    end if;
  end loop;

  return query select v_purchase_id, false, null::uuid;
end;
$$;

-- Same signature as before, so the existing grants still apply.

notify pgrst, 'reload schema';

commit;
