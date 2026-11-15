-- =============================================================================
-- Remove inventory categories (pantry / fridge / freezer / not sorted).
--
-- Run once in the Supabase SQL Editor, after the earlier migrations, and
-- AFTER the app version without categories is live (it neither reads nor
-- writes the column, and copes with reports with or without by_category).
--
-- 1. add_items_to_inventory(): no longer sets a category. It still accepts
--    the same arguments, so nothing calling it has to change.
-- 2. spending_report(): no "by category" breakdown (it was built from the
--    inventory category). Total, by store and by month are unchanged.
-- 3. inventory_items.category is dropped, with the index that used it, and
--    the status index is recreated without it.
--
-- One transaction: if any step fails, nothing changes.
-- NOT reversible without data: once dropped, the old categories are gone.
-- (Take a backup first if you might want them: npm run backup:db.)
-- =============================================================================

begin;

-- 1. add_items_to_inventory ----------------------------------------------------

create or replace function public.add_items_to_inventory(
  p_household_id    uuid,
  p_purchase_date   date,
  p_items           jsonb   -- [{name}], at most 200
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
           x.clean_name as name
    from (
      select left(regexp_replace(btrim(t.elem ->> 'name'), '\s+', ' ', 'g'), 120) as clean_name,
             t.ord
      from jsonb_array_elements(p_items) with ordinality as t(elem, ord)
    ) x
    where x.clean_name <> ''
    order by lower(x.clean_name), x.ord
  ),
  upserted as (
    insert into public.inventory_items as i
      (household_id, name, status, last_purchased_date)
    select p_household_id, n.name, 'available', p_purchase_date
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

-- 2. spending_report -----------------------------------------------------------
--    Same money rules as before: integer cents, exact NUMERIC sums, amounts
--    returned as TEXT, shares as whole basis points.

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

revoke all on function public.spending_report(uuid, date, date, text) from public, anon;
grant execute on function public.spending_report(uuid, date, date, text) to authenticated;

-- 3. The column ---------------------------------------------------------------
--    Dropping the column also drops the index that used it and its column
--    privilege (grant update (..., category, ...)).

drop index if exists public.inventory_items_household_status_idx;
alter table public.inventory_items drop column if exists category;
create index if not exists inventory_items_household_status_idx
  on public.inventory_items (household_id, status);

notify pgrst, 'reload schema';

commit;
