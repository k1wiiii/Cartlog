-- =============================================================================
-- Learning item names from corrections, per household.
--
-- Run once in the Supabase SQL Editor, after the earlier migrations.
--
-- When a scanned receipt is saved, the app remembers, for each item, the text
-- as printed on the receipt and the name the person saved for it:
--     "MAGNOLIA FR MLK 1L"  ->  "Magnolia Fresh Milk 1L"
-- The next scan in the same household that reads the same printed text uses
-- that name. Everyone in the household shares the list (it is the family's
-- shopping); other households never see it.
--
-- receipt_text is a normalised key made by the app (upper case, amounts and
-- "2 @" quantities removed, spaces collapsed), so small layout differences on
-- the receipt still match.
--
-- remember_item_names() saves a batch of pairs in one statement. It is
-- SECURITY INVOKER, so RLS decides what the caller may write.
-- =============================================================================

begin;

-- 1. The table -------------------------------------------------------------------

create table public.item_name_memory (
  household_id  uuid not null references public.households (id) on delete cascade,
  receipt_text  text not null check (char_length(receipt_text) between 2 and 200),
  item_name     text not null check (char_length(btrim(item_name)) between 1 and 200),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (household_id, receipt_text)
);
alter table public.item_name_memory enable row level security;

comment on table public.item_name_memory is
  'Per household: the name to use for an item, keyed by its (normalised) text as printed on receipts.';

-- 2. Privileges (on top of RLS): members can read, add, rename and forget
--    entries, but not move them to another household or change the key.

revoke all on public.item_name_memory from anon, authenticated;
grant select, insert, delete on public.item_name_memory to authenticated;
grant update (item_name) on public.item_name_memory to authenticated;

-- 3. RLS: members of the household only (helper from the Phase 1 migration).

create policy "item names: members can read"
  on public.item_name_memory for select to authenticated
  using (private.is_household_member(household_id));

create policy "item names: members can add"
  on public.item_name_memory for insert to authenticated
  with check (private.is_household_member(household_id));

create policy "item names: members can update"
  on public.item_name_memory for update to authenticated
  using (private.is_household_member(household_id))
  with check (private.is_household_member(household_id));

create policy "item names: members can delete"
  on public.item_name_memory for delete to authenticated
  using (private.is_household_member(household_id));

create trigger item_name_memory_touch_updated_at
  before update on public.item_name_memory
  for each row execute function private.touch_updated_at();

-- 4. remember_item_names(): add or update many pairs at once ---------------------

create or replace function public.remember_item_names(
  p_household_id  uuid,
  p_names         jsonb   -- [{receipt_text, item_name}], at most 200
)
returns integer           -- how many entries were added or changed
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

  if p_names is null or jsonb_typeof(p_names) <> 'array'
     or jsonb_array_length(p_names) > 200 then
    raise exception 'invalid_names' using errcode = '22023';
  end if;

  insert into public.item_name_memory as m (household_id, receipt_text, item_name)
  -- If the same text appears twice in one receipt, the last name wins.
  select distinct on (x.receipt_text) p_household_id, x.receipt_text, btrim(x.item_name)
  from rows from (jsonb_to_recordset(p_names) as (receipt_text text, item_name text))
       with ordinality as x(receipt_text, item_name, ord)
  where x.receipt_text is not null and x.item_name is not null
  order by x.receipt_text, x.ord desc
  on conflict (household_id, receipt_text) do update
    set item_name = excluded.item_name
    where m.item_name is distinct from excluded.item_name;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.remember_item_names(uuid, jsonb) from public, anon;
grant execute on function public.remember_item_names(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
