-- =============================================================================
-- Soft delete (inventory items and purchases) and merging bought items by
-- name, adding up quantities.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations. Nothing
-- is removed: deleted rows now stay in the table with deleted_at set.
--
-- 1. deleted_at on inventory_items and purchases. "Delete" in the app sets it
--    instead of removing the row, and every query and function that lists,
--    totals or changes these rows skips deleted ones. Members can no longer
--    hard-delete either table through the API (DELETE is revoked), and a
--    deleted row can't be changed or "undeleted" (guard triggers).
-- 2. inventory_items.normalized_name: the name in lower case with spaces
--    tidied ("  Fresh   MILK " -> "fresh milk"), kept in step by Postgres
--    (a generated column). One ACTIVE item per normalized name per household
--    (a deleted item doesn't block buying it again).
-- 3. inventory_items.quantity: how many are at home (default 1). Saving a
--    purchase adds each item's quantity to the matching item, or adds a new
--    item. See add_items_to_inventory() for the exact rules.
-- 4. Purchases typed in by hand now update the inventory too, like scanned
--    receipts (save_receipt_purchase() accepts no photo).
-- =============================================================================

begin;

-- 1. Columns -------------------------------------------------------------------

alter table public.inventory_items
  add column if not exists deleted_at timestamptz,
  add column if not exists quantity numeric(10, 3) not null default 1 check (quantity > 0),
  add column if not exists normalized_name text
    generated always as (lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))) stored;

alter table public.purchases
  add column if not exists deleted_at timestamptz;

comment on column public.inventory_items.deleted_at is 'Set when the item is deleted (soft delete); null = in the inventory.';
comment on column public.inventory_items.quantity is 'How many are at home. Buying more adds to it.';
comment on column public.inventory_items.normalized_name is 'lower(name) with spaces tidied; items are matched on this.';
comment on column public.purchases.deleted_at is 'Set when the purchase is deleted (soft delete); null = counted in spending.';

-- 2. One active item per normalized name -----------------------------------------
-- The old rule ignored case and outer spaces only; the new one also treats
-- "Fresh  Milk" and "Fresh Milk" as the same item. If a household already has
-- such near-duplicates, keep the one highest in their list and soft-delete
-- the others (nothing is lost; they can be seen in the table editor).
update public.inventory_items i
   set deleted_at = now()
  from (
    select id,
           row_number() over (partition by household_id, normalized_name
                              order by sort_order, created_at, id) as n
      from public.inventory_items
     where deleted_at is null
  ) d
 where d.id = i.id and d.n > 1;

drop index if exists public.inventory_items_household_name_key;
create unique index if not exists inventory_items_household_normalized_name_key
  on public.inventory_items (household_id, normalized_name)
  where deleted_at is null;

-- The ledger lists a household's purchases newest first, skipping deleted ones.
create index if not exists purchases_household_active_date_idx
  on public.purchases (household_id, purchase_date desc, created_at desc)
  where deleted_at is null;

-- 3. Privileges: soft delete only ------------------------------------------------
-- No hard deletes through the API. Members may set deleted_at (RLS: their
-- own household's rows only); the guards below stop anything else.
revoke delete on public.inventory_items from authenticated;
revoke delete on public.purchases from authenticated;
grant update (deleted_at, quantity) on public.inventory_items to authenticated;  -- quantity: add_items_to_inventory adds to it
grant update (deleted_at) on public.purchases to authenticated;

-- A deleted row can't be changed, and deleted_at can't be cleared ("undelete")
-- or moved. The app treats it as not found.
create or replace function private.refuse_changes_to_deleted()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.deleted_at is not null then
    raise exception '%_not_found', tg_argv[0] using errcode = 'P0002';
  end if;
  return new;
end;
$$;
revoke all on function private.refuse_changes_to_deleted() from public, anon, authenticated;

drop trigger if exists inventory_items_deleted_guard on public.inventory_items;
create trigger inventory_items_deleted_guard
  before update on public.inventory_items
  for each row execute function private.refuse_changes_to_deleted('inventory_item');

drop trigger if exists purchases_deleted_guard on public.purchases;
create trigger purchases_deleted_guard
  before update on public.purchases
  for each row execute function private.refuse_changes_to_deleted('purchase');

-- 4. add_items_to_inventory(): merge by normalized name, add quantities ------------
-- For each bought item (name, optional quantity, default 1):
--   * same normalized name as an item in the inventory (not deleted):
--       - quantity: added to what's there; if the item was 'finished' (none
--         left), the new quantity replaces it instead;
--       - status 'available' and the newer last-bought date, unless this
--         receipt is OLDER than the last one recorded (entered late): then
--         status and date stay, and a finished item stays at its quantity;
--   * otherwise: a new item, 'available', at the end of the list.
-- The same name twice in one purchase counts once, with the quantities added.
-- One statement (INSERT ... ON CONFLICT), so two saves at the same moment
-- can't both add the same new item.
create or replace function public.add_items_to_inventory(
  p_household_id    uuid,
  p_purchase_date   date,
  p_items           jsonb   -- [{name, quantity?}], at most 200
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
      (household_id, name, status, last_purchased_date, quantity)
    select p_household_id, n.name, 'available', p_purchase_date, least(n.qty, 9999999)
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
          last_purchased_date = greatest(i.last_purchased_date, excluded.last_purchased_date)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted)::int,
         count(*) filter (where not inserted)::int
    from upserted;
end;
$$;

revoke all on function public.add_items_to_inventory(uuid, date, jsonb) from public, anon;
grant execute on function public.add_items_to_inventory(uuid, date, jsonb) to authenticated;

-- 5. Deleting purchases: soft --------------------------------------------------------

-- Deletes one item from a purchase (still a real delete: line items are part
-- of the purchase record and the total is corrected). If it was the last
-- item, the purchase itself is soft-deleted. Deleted purchases are skipped.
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
     and p.deleted_at is null
     for update;
  if v_total is null then
    raise exception 'line_item_not_found' using errcode = 'P0002';
  end if;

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
    -- That was the last item: the purchase is deleted too (softly).
    update public.purchases p
       set deleted_at = now()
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

-- Deletes a whole purchase (softly): it disappears from the ledger and the
-- spending report; its items and receipt photo are kept.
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

  update public.purchases p
     set deleted_at = now()
   where p.id = p_purchase_id
     and p.household_id = p_household_id
     and p.deleted_at is null
  returning p.image_url into v_image;
  if not found then
    raise exception 'purchase_not_found' using errcode = 'P0002';
  end if;

  return query select v_image;
end;
$$;

revoke all on function public.delete_purchase(uuid, uuid) from public, anon;
grant execute on function public.delete_purchase(uuid, uuid) to authenticated;

-- 6. Other functions: skip deleted rows -------------------------------------------
-- (Same as before, with "deleted_at is null" added where they read
-- inventory_items or purchases.)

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
        and p.deleted_at is null   -- a deleted purchase isn't a duplicate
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
      and p.deleted_at is null     -- a deleted purchase can't be edited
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

create or replace function public.spending_report(
  p_household_id  uuid,
  p_from          date,
  p_to            date,
  p_currency      text default 'SGD'
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to
     or p_from < date '2000-01-01' or p_to - p_from > 3660 then
    raise exception 'invalid_date_range' using errcode = '22023';
  end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' then
    raise exception 'invalid_currency' using errcode = '22023';
  end if;

  with p as (
    select pu.id, pu.purchase_date, pu.total_amount_cents,
           nullif(btrim(regexp_replace(coalesce(pu.store_name, ''), '\s+', ' ', 'g')), '') as store
      from public.purchases pu
     where pu.household_id = p_household_id
       and pu.currency = p_currency
       and pu.purchase_date between p_from and p_to
       and pu.deleted_at is null
  ),
  totals as (
    select coalesce(sum(p.total_amount_cents), 0)::numeric as total_cents,
           count(*)::integer as purchase_count
      from p
  ),
  by_store as (
    select min(p.store) as store,
           sum(p.total_amount_cents)::numeric as amount_cents,
           count(*)::integer as purchase_count
      from p
     group by lower(p.store)
  ),
  by_month as (
    select to_char(p.purchase_date, 'YYYY-MM') as month,
           sum(p.total_amount_cents)::numeric as amount_cents,
           count(*)::integer as purchase_count
      from p
     group by 1
  )
  select jsonb_build_object(
    'currency', p_currency,
    'from', p_from,
    'to', p_to,
    'total_cents', t.total_cents::text,
    'purchase_count', t.purchase_count,
    'line_count', (
      select count(*)::integer
        from public.purchase_line_items li
        join p on p.id = li.purchase_id
       where li.household_id = p_household_id
    ),
    'by_store', coalesce((
      select jsonb_agg(jsonb_build_object(
               'store', s.store,
               'amount_cents', s.amount_cents::text,
               'purchase_count', s.purchase_count,
               'share_bp', case when t.total_cents > 0 then div(s.amount_cents * 10000, t.total_cents)::text else '0' end
             ) order by s.amount_cents desc, s.store nulls last)
        from by_store s), '[]'::jsonb),
    'by_month', coalesce((
      select jsonb_agg(jsonb_build_object(
               'month', m.month,
               'amount_cents', m.amount_cents::text,
               'purchase_count', m.purchase_count
             ) order by m.month)
        from by_month m), '[]'::jsonb)
  )
  into v_result
  from totals t;

  return v_result;
end;
$$;

create or replace function public.add_inventory_item_to_list(
  p_household_id       uuid,
  p_inventory_item_id  uuid
)
returns table (item_id uuid, already_on_list boolean, name text)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_name text;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;

  select i.name into v_name
    from public.inventory_items i
   where i.id = p_inventory_item_id and i.household_id = p_household_id
     and i.deleted_at is null;
  if not found then
    raise exception 'inventory_item_not_found' using errcode = 'P0002';
  end if;

  return query
  select a.item_id, a.already_on_list, v_name
    from public.add_shopping_list_item(p_household_id, v_name, null) a;
end;
$$;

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
       and i.deleted_at is null                -- deleted items have no place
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

create or replace function public.save_receipt_purchase(
  p_household_id        uuid,
  p_client_request_id   uuid,
  p_store_name          text,
  p_purchase_date       date,
  p_total_amount_cents  bigint,
  p_items               jsonb,
  p_image_url           text,    -- null for a purchase typed in by hand
  p_confirm_duplicate   boolean,
  p_names               jsonb,   -- [{receipt_text, item_name}] for remember_item_names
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
    perform public.remember_item_names(p_household_id, coalesce(p_names, '[]'::jsonb));
    perform public.add_items_to_inventory(p_household_id, p_purchase_date, coalesce(p_inventory, '[]'::jsonb));
  end if;

  return query select r.purchase_id, r.already_saved, r.duplicate_of;
end;
$$;

notify pgrst, 'reload schema';

commit;
