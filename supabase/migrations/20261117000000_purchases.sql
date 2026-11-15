-- =============================================================================
-- Phase 2: Manual purchase tracking — purchases and purchase_line_items
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
--
-- MONEY IS STORED AS INTEGER CENTS (bigint), e.g. $12.35 is stored as 1235.
--   * Whole numbers are exact: no rounding errors when adding up a month of
--     receipts, in the database or in JavaScript. (NUMERIC is also exact in
--     Postgres, but the app reads values as JavaScript numbers, which are
--     floating point, so $0.10 + $0.20 would become 0.30000000000000004.)
--   * Column names end in _cents so nobody mistakes 1235 for $1235.
--   * Each purchase records its currency. For currencies without cents
--     (e.g. JPY) the value is simply whole yen.
--
-- Quantities use NUMERIC(10,3), not FLOAT, so 0.5 kg or 1.25 L stay exact.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. purchases: one row per shopping trip / receipt
-- -----------------------------------------------------------------------------
create table public.purchases (
  id                  uuid primary key default gen_random_uuid(),
  household_id        uuid not null references public.households (id) on delete cascade,
  -- Who entered it. If that person's account is deleted the expense stays.
  created_by_user_id  uuid references public.users (id) on delete set null
                        default auth.uid(),
  store_name          text check (store_name is null or char_length(btrim(store_name)) between 1 and 120),
  purchase_date       date not null,
  currency            char(3) not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  total_amount_cents  bigint not null
                        check (total_amount_cents >= 0 and total_amount_cents < 100000000000),
  -- Optional key sent by the app so a retried "Save" can't create a duplicate.
  client_request_id   uuid,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (household_id, client_request_id),
  -- Lets line items reference (id, household_id) together (see below).
  unique (id, household_id)
);
alter table public.purchases enable row level security;

create index purchases_household_date_idx on public.purchases (household_id, purchase_date desc);

-- -----------------------------------------------------------------------------
-- 2. purchase_line_items: the items on a purchase
--    household_id is repeated here so RLS can check membership directly,
--    and the composite foreign key guarantees it always matches the
--    purchase's household (an item can't be attached to another
--    household's purchase).
-- -----------------------------------------------------------------------------
create table public.purchase_line_items (
  id                uuid primary key default gen_random_uuid(),
  purchase_id       uuid not null,
  household_id      uuid not null references public.households (id) on delete cascade,
  item_name         text not null check (char_length(btrim(item_name)) between 1 and 200),
  quantity          numeric(10, 3) not null default 1 check (quantity > 0),
  unit_price_cents  bigint check (unit_price_cents is null or (unit_price_cents >= 0 and unit_price_cents < 100000000000)),
  line_total_cents  bigint not null check (line_total_cents >= 0 and line_total_cents < 100000000000),
  sort_order        integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  foreign key (purchase_id, household_id)
    references public.purchases (id, household_id) on delete cascade
);
alter table public.purchase_line_items enable row level security;

create index purchase_line_items_purchase_idx on public.purchase_line_items (purchase_id, sort_order);
create index purchase_line_items_household_idx on public.purchase_line_items (household_id);

-- -----------------------------------------------------------------------------
-- 3. Privileges (defence in depth, on top of RLS)
--    Members can change the details of a purchase or item, but not move it
--    to another household or change who created it.
-- -----------------------------------------------------------------------------
revoke all on public.purchases, public.purchase_line_items from anon, authenticated;

grant select, insert, delete on public.purchases to authenticated;
grant update (store_name, purchase_date, currency, total_amount_cents) on public.purchases to authenticated;

grant select, insert, delete on public.purchase_line_items to authenticated;
grant update (item_name, quantity, unit_price_cents, line_total_cents, sort_order)
  on public.purchase_line_items to authenticated;

-- -----------------------------------------------------------------------------
-- 4. RLS policies: members of the household only, for every operation.
--    private.is_household_member() is defined in the Phase 1 migration.
-- -----------------------------------------------------------------------------

-- purchases ------------------------------------------------------------------
create policy "purchases: members can read"
  on public.purchases for select to authenticated
  using (private.is_household_member(household_id));

create policy "purchases: members can add, as themselves"
  on public.purchases for insert to authenticated
  with check (
    private.is_household_member(household_id)
    and created_by_user_id = (select auth.uid())
  );

create policy "purchases: members can update"
  on public.purchases for update to authenticated
  using (private.is_household_member(household_id))
  with check (private.is_household_member(household_id));

create policy "purchases: members can delete"
  on public.purchases for delete to authenticated
  using (private.is_household_member(household_id));

-- purchase_line_items ---------------------------------------------------------
create policy "line items: members can read"
  on public.purchase_line_items for select to authenticated
  using (private.is_household_member(household_id));

create policy "line items: members can add"
  on public.purchase_line_items for insert to authenticated
  with check (private.is_household_member(household_id));

create policy "line items: members can update"
  on public.purchase_line_items for update to authenticated
  using (private.is_household_member(household_id))
  with check (private.is_household_member(household_id));

create policy "line items: members can delete"
  on public.purchase_line_items for delete to authenticated
  using (private.is_household_member(household_id));

-- -----------------------------------------------------------------------------
-- 5. Keep updated_at current (helper from the Phase 1 migration)
-- -----------------------------------------------------------------------------
create trigger purchases_touch_updated_at
  before update on public.purchases
  for each row execute function private.touch_updated_at();

create trigger purchase_line_items_touch_updated_at
  before update on public.purchase_line_items
  for each row execute function private.touch_updated_at();

commit;
