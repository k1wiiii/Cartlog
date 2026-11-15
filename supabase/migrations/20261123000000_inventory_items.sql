-- =============================================================================
-- Phase 4: Shared grocery inventory: what the household has at home right now.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
--
-- inventory_items is the CURRENT physical state ("we have rice, milk is
-- running low"). purchases / purchase_line_items are the HISTORICAL money
-- record. They are deliberately NOT linked by a foreign key:
--   * deleting an inventory item, or marking it 'finished', never touches a
--     purchase, and
--   * deleting or editing a purchase never touches the inventory.
-- last_purchased_date is a plain date copied in when something is bought,
-- not a reference to a purchase.
--
-- category and status use CHECK constraints rather than ENUM types: the
-- allowed values are just as strict, and a CHECK is easy to change later
-- (adding a value to an ENUM can't be undone and can't run inside a
-- transaction on older Postgres versions).
-- =============================================================================

begin;

-- 1. The table -------------------------------------------------------------------

create table public.inventory_items (
  id                   uuid primary key default gen_random_uuid(),
  household_id         uuid not null references public.households (id) on delete cascade,
  name                 text not null check (char_length(btrim(name)) between 1 and 120),
  category             text not null default 'unassigned'
                         check (category in ('pantry', 'fridge', 'freezer', 'unassigned')),
  status               text not null default 'available'
                         check (status in ('available', 'running_low', 'finished')),
  last_purchased_date  date check (last_purchased_date is null or last_purchased_date >= date '2000-01-01'),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
alter table public.inventory_items enable row level security;

comment on table public.inventory_items is
  'What a household has at home now. Not linked to purchases (those are the historical record).';
comment on column public.inventory_items.last_purchased_date is
  'Date this was last bought (copied in, not a reference to a purchase).';

-- One row per item per household: "Milk" and " milk " are the same item.
create unique index inventory_items_household_name_key
  on public.inventory_items (household_id, lower(btrim(name)));

-- Lists by status/category (e.g. "running low", "in the fridge").
create index inventory_items_household_status_idx
  on public.inventory_items (household_id, status, category);

-- 2. Privileges (defence in depth, on top of RLS) ------------------------------------
--    Members can change an item's details, but never move it to another
--    household (household_id is not updatable).

revoke all on public.inventory_items from anon, authenticated;
grant select, insert, delete on public.inventory_items to authenticated;
grant update (name, category, status, last_purchased_date) on public.inventory_items to authenticated;

-- 3. RLS: only members of the item's household, for every operation.
--    private.is_household_member() (Phase 1 migration) checks
--    household_members for the signed-in user (auth.uid()).

create policy "inventory: members can read"
  on public.inventory_items for select to authenticated
  using (private.is_household_member(household_id));

create policy "inventory: members can add"
  on public.inventory_items for insert to authenticated
  with check (private.is_household_member(household_id));

create policy "inventory: members can update"
  on public.inventory_items for update to authenticated
  using (private.is_household_member(household_id))
  with check (private.is_household_member(household_id));

create policy "inventory: members can delete"
  on public.inventory_items for delete to authenticated
  using (private.is_household_member(household_id));

-- 4. Keep updated_at current (helper from the Phase 1 migration) ------------------

create trigger inventory_items_touch_updated_at
  before update on public.inventory_items
  for each row execute function private.touch_updated_at();

notify pgrst, 'reload schema';

commit;
