-- =============================================================================
-- Phase 3: link a purchase to its receipt photo, and catch duplicate receipts.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
-- (The Phase 2 files were already run, so this file changes the table with
-- ALTER TABLE instead of editing them.)
--
-- 1. purchases.image_url: which receipt photo this purchase came from.
--    The 'receipts' bucket is PRIVATE, so there is no permanent public URL to
--    store. The column holds the photo's path inside the bucket, e.g.
--      <household_id>/2026/<uuid>.jpg
--    and the app creates a short-lived signed URL when it needs to show it.
--    A CHECK constraint makes sure the path is inside the purchase's own
--    household folder, and each photo can belong to at most one purchase.
--
-- 2. save_purchase() gains two parameters:
--      p_image_url          the photo path (optional; only used when creating)
--      p_confirm_duplicate  false = refuse to save if a purchase from the same
--                           store, on the same date, with the same total
--                           already exists; return it as duplicate_of instead.
--                           true  = the person has confirmed it's a separate
--                           purchase, save it anyway.
--    It is still ONE transaction: purchase + items are saved together or not
--    at all, and it is still SECURITY INVOKER, so RLS applies to every step.
--
-- Destructive-operation warning in the SQL Editor: this file DROPS the old
-- save_purchase() signature and recreates it with the new parameters. No
-- data is deleted.
-- =============================================================================

begin;

-- 1. The column --------------------------------------------------------------

alter table public.purchases
  add column if not exists image_url text;

comment on column public.purchases.image_url is
  'Path of the receipt photo in the private "receipts" storage bucket (not a public URL).';

alter table public.purchases
  drop constraint if exists purchases_image_url_check;
alter table public.purchases
  add constraint purchases_image_url_check check (
    image_url is null
    or (
      length(image_url) <= 200
      and image_url ~ '^[0-9a-f-]{36}/[0-9]{4}/[0-9a-f-]{36}\.(jpg|png|webp)$'
      and split_part(image_url, '/', 1) = household_id::text
    )
  );

-- One purchase per photo.
create unique index if not exists purchases_household_image_url_key
  on public.purchases (household_id, image_url)
  where image_url is not null;

-- Makes the duplicate lookup fast.
create index if not exists purchases_duplicate_lookup_idx
  on public.purchases (household_id, purchase_date, total_amount_cents);

-- The photo is set when the purchase is created and never changed afterwards:
-- INSERT is already granted on the whole table, UPDATE is only granted on
-- specific columns (image_url is not one of them).

-- 2. save_purchase() v2 --------------------------------------------------------

drop function if exists public.save_purchase(uuid, uuid, uuid, text, date, bigint, jsonb);

create or replace function public.save_purchase(
  p_household_id        uuid,
  p_purchase_id         uuid,     -- null = create a new purchase
  p_client_request_id   uuid,     -- required when creating (makes retries safe)
  p_store_name          text,
  p_purchase_date       date,
  p_total_amount_cents  bigint,
  p_items               jsonb,    -- [{id?, item_name, quantity, unit_price_cents?, line_total_cents}]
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

  return query select v_purchase_id, false, null::uuid;
end;
$$;

revoke all on function public.save_purchase(uuid, uuid, uuid, text, date, bigint, jsonb, text, boolean) from public, anon;
grant execute on function public.save_purchase(uuid, uuid, uuid, text, date, bigint, jsonb, text, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;
