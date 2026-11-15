-- =============================================================================
-- Phase 5: shared shopping list, and spending reports (the ledger).
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
--
-- SHOPPING LIST
--   shopping_list_items is what the household still needs to buy. It is NOT
--   linked to purchases, purchase_line_items or inventory_items by any
--   foreign key: deleting or ticking off a list item never touches the
--   ledger or the inventory, and deleting a purchase or an inventory item
--   never touches the list. Adding "from the inventory" copies the name.
--
-- REPORTS
--   spending_report() reads purchases + purchase_line_items and adds money up
--   in Postgres with integer cents (bigint) and exact NUMERIC sums. Amounts
--   leave the database as TEXT ("123456"), so no floating point is involved
--   anywhere: not in SQL, not in JSON, not in JavaScript.
--
--   Categories come from the household's inventory (pantry / fridge /
--   freezer), matched by item name at report time, because line items have
--   no category of their own. Re-sorting an inventory item re-sorts its past
--   spending too, and no foreign key is needed.
--
-- Security: every function is SECURITY INVOKER (RLS applies to every row it
-- touches) AND checks household membership itself first. RLS is on for the
-- new table, with policies for members only.
--
-- Destructive-operation note for the SQL Editor: this file only creates new
-- objects (CREATE TABLE / FUNCTION / POLICY / TRIGGER / INDEX). It does not
-- drop or change any existing data.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. The shopping list table
-- -----------------------------------------------------------------------------

create table public.shopping_list_items (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households (id) on delete cascade,
  name          text not null
                  check (char_length(btrim(name)) between 1 and 120 and name !~ '[[:cntrl:]]'),
  note          text
                  check (note is null or (char_length(btrim(note)) between 1 and 60 and note !~ '[[:cntrl:]]')),
  checked       boolean not null default false,
  checked_at    timestamptz,
  checked_by    uuid references public.users (id) on delete set null,
  added_by      uuid references public.users (id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- A ticked item always records when; an unticked one never does.
  constraint shopping_list_items_checked_consistent
    check ((checked and checked_at is not null) or (not checked and checked_at is null and checked_by is null))
);
alter table public.shopping_list_items enable row level security;

comment on table public.shopping_list_items is
  'What a household still needs to buy. Not linked to purchases or the inventory.';

-- Only one UNticked "Milk" per household ("Milk" and " milk " are the same);
-- ticked ones can repeat (bought last week, needed again).
create unique index shopping_list_items_open_name_key
  on public.shopping_list_items (household_id, lower(btrim(name)))
  where not checked;

create index shopping_list_items_household_idx
  on public.shopping_list_items (household_id, checked, created_at);

-- -----------------------------------------------------------------------------
-- 2. Privileges (defence in depth, on top of RLS)
--    Members may add (name, note), rename, re-note and tick items. They can
--    never move an item to another household or write who/when fields: the
--    trigger below sets those from the session.
-- -----------------------------------------------------------------------------

revoke all on public.shopping_list_items from anon, authenticated;
grant select, delete on public.shopping_list_items to authenticated;
grant insert (household_id, name, note) on public.shopping_list_items to authenticated;
grant update (name, note, checked) on public.shopping_list_items to authenticated;

-- -----------------------------------------------------------------------------
-- 3. RLS: only members of the item's household, for every operation.
-- -----------------------------------------------------------------------------

create policy "shopping list: members can read"
  on public.shopping_list_items for select to authenticated
  using (private.is_household_member(household_id));

create policy "shopping list: members can add"
  on public.shopping_list_items for insert to authenticated
  with check (private.is_household_member(household_id));

create policy "shopping list: members can update"
  on public.shopping_list_items for update to authenticated
  using (private.is_household_member(household_id))
  with check (private.is_household_member(household_id));

create policy "shopping list: members can delete"
  on public.shopping_list_items for delete to authenticated
  using (private.is_household_member(household_id));

-- -----------------------------------------------------------------------------
-- 4. Trigger: tidy the text, and stamp who/when from the session (never from
--    the request). Also caps a household's list at 500 items, so a script
--    can't fill the table.
-- -----------------------------------------------------------------------------

create or replace function private.shopping_list_items_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.note := nullif(btrim(regexp_replace(coalesce(new.note, ''), '\s+', ' ', 'g')), '');

  if tg_op = 'INSERT' then
    -- One insert at a time per household, so parallel adds can't pass the cap.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('list|' || new.household_id::text, 0));
    if (select count(*) from public.shopping_list_items s where s.household_id = new.household_id) >= 500 then
      raise exception 'list_full' using errcode = '54000',
        hint = 'Clear ticked items to make room.';
    end if;
    new.added_by   := (select auth.uid());
    new.checked    := false;
    new.checked_at := null;
    new.checked_by := null;
    new.created_at := now();
  else
    new.household_id := old.household_id;  -- never moves (also not granted)
    new.added_by     := old.added_by;
    new.created_at   := old.created_at;
    if new.checked is distinct from old.checked then
      new.checked_at := case when new.checked then now() end;
      new.checked_by := case when new.checked then (select auth.uid()) end;
    else
      new.checked_at := old.checked_at;
      new.checked_by := old.checked_by;
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.shopping_list_items_stamp() from public, anon, authenticated;

create trigger shopping_list_items_stamp
  before insert or update on public.shopping_list_items
  for each row execute function private.shopping_list_items_stamp();

-- -----------------------------------------------------------------------------
-- 5. add_shopping_list_item(): add a name to the list, without duplicates.
--      - already on the list (unticked): returns it, already_on_list = true;
--      - on the list but ticked: unticks it (needed again);
--      - otherwise: adds it.
--    SECURITY INVOKER: RLS applies. Membership is also checked first.
-- -----------------------------------------------------------------------------

create or replace function public.add_shopping_list_item(
  p_household_id  uuid,
  p_name          text,
  p_note          text default null
)
returns table (item_id uuid, already_on_list boolean)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_note text := nullif(btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), '');
  v_key  text;
  v_id   uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_household_member(p_household_id) then
    raise exception 'not_household_member' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 120 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  v_key := lower(v_name);

  -- Already there and not ticked.
  select s.id into v_id
    from public.shopping_list_items s
   where s.household_id = p_household_id and lower(btrim(s.name)) = v_key and not s.checked;
  if found then
    if v_note is not null then
      update public.shopping_list_items s set note = v_note where s.id = v_id;
    end if;
    return query select v_id, true;
    return;
  end if;

  -- There but ticked: needed again, so untick the latest one.
  select s.id into v_id
    from public.shopping_list_items s
   where s.household_id = p_household_id and lower(btrim(s.name)) = v_key and s.checked
   order by s.checked_at desc
   limit 1
   for update;
  if found then
    update public.shopping_list_items s
       set checked = false, name = v_name, note = coalesce(v_note, s.note)
     where s.id = v_id;
    return query select v_id, false;
    return;
  end if;

  insert into public.shopping_list_items (household_id, name, note)
  values (p_household_id, v_name, v_note)
  on conflict (household_id, lower(btrim(name))) where not checked do nothing
  returning id into v_id;

  if v_id is null then
    -- Someone else added it a moment ago.
    select s.id into v_id
      from public.shopping_list_items s
     where s.household_id = p_household_id and lower(btrim(s.name)) = v_key and not s.checked;
    return query select v_id, true;
    return;
  end if;

  return query select v_id, false;
end;
$$;

revoke all on function public.add_shopping_list_item(uuid, text, text) from public, anon;
grant execute on function public.add_shopping_list_item(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. add_inventory_item_to_list(): the one-tap "add to list" from the
--    inventory. The inventory item must belong to the same household (an id
--    from another household is "not found"); only its NAME is copied.
-- -----------------------------------------------------------------------------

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
   where i.id = p_inventory_item_id and i.household_id = p_household_id;
  if not found then
    raise exception 'inventory_item_not_found' using errcode = 'P0002';
  end if;

  return query
  select a.item_id, a.already_on_list, v_name
    from public.add_shopping_list_item(p_household_id, v_name, null) a;
end;
$$;

revoke all on function public.add_inventory_item_to_list(uuid, uuid) from public, anon;
grant execute on function public.add_inventory_item_to_list(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. spending_report(): total spending between two dates (inclusive), by
--    store, by category and by month.
--
--    Money maths:
--      * every amount is integer cents (bigint) in the tables;
--      * sum(bigint) in Postgres is NUMERIC, which is exact;
--      * every amount is returned as TEXT, so JSON never turns it into a
--        floating-point number;
--      * shares are whole basis points (1/100 of a percent), from integer
--        division, for drawing bars only.
--
--    What counts:
--      * the TOTAL is the sum of each purchase's total_amount_cents (what
--        was actually paid, as on the receipt);
--      * by STORE: the same purchase totals, grouped by store name
--        (ignoring case and spaces); blank store = "unknown";
--      * by CATEGORY: each line's amount after its own discount
--        (line_total_cents - discount_cents), with the category of the
--        inventory item that has the same name ('unsorted' if none or not
--        sorted yet). The difference between a purchase's total and its lines
--        (bill-wide discounts, rounding, a purchase typed in without items)
--        is shown as 'adjustments', so the categories always add up to
--        exactly the total.
--
--    STABLE + SECURITY INVOKER: read-only, and RLS limits every row to the
--    caller's households. Membership is also checked first, so another
--    household's id is refused rather than silently returning zeros.
-- -----------------------------------------------------------------------------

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
  lines as (
    select li.purchase_id,
           (li.line_total_cents - li.discount_cents) as amount_cents,
           coalesce(inv.category, 'unsorted') as category
      from public.purchase_line_items li
      join p on p.id = li.purchase_id
      left join public.inventory_items inv
        on inv.household_id = p_household_id
       and lower(btrim(inv.name)) = lower(btrim(regexp_replace(li.item_name, '\s+', ' ', 'g')))
     where li.household_id = p_household_id
  ),
  adjustments as (
    select p.id as purchase_id,
           p.total_amount_cents - coalesce(sum(l.amount_cents), 0) as amount_cents
      from p
      left join lines l on l.purchase_id = p.id
     group by p.id, p.total_amount_cents
  ),
  totals as (
    select coalesce(sum(p.total_amount_cents), 0)::numeric as total_cents,
           count(*)::integer as purchase_count
      from p
  ),
  by_category as (
    select c.category, sum(c.amount_cents)::numeric as amount_cents, count(*)::integer as line_count
      from (
        select l.category, l.amount_cents from lines l
        union all
        select 'adjustments', a.amount_cents from adjustments a where a.amount_cents <> 0
      ) c
     group by c.category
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
    'line_count', (select count(*) from lines),
    'by_category', coalesce((
      select jsonb_agg(jsonb_build_object(
               'category', c.category,
               'amount_cents', c.amount_cents::text,
               'line_count', c.line_count,
               'share_bp', case when t.total_cents > 0 then div(c.amount_cents * 10000, t.total_cents)::text else '0' end
             ) order by c.amount_cents desc, c.category)
        from by_category c), '[]'::jsonb),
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

notify pgrst, 'reload schema';

commit;
