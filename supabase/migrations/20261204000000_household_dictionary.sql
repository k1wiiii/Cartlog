-- =============================================================================
-- The household dictionary: item names the receipt reader learns per household.
--
-- Run once in the Supabase SQL Editor, after 20261203000000. Run this WHOLE
-- file. Nothing is lost: the names learned so far are kept.
--
-- 1. item_name_memory becomes household_dictionary, with the columns
--    id, household_id, original_receipt_text, preferred_name, updated_at
--    (and created_at), unique on (household_id, original_receipt_text) for
--    upserts, plus an index for "the household's most recent entries" (read
--    before every scan, so it must be fast).
-- 2. remember_item_names() writes the new columns and skips pairs where the
--    name is just the printed text again (nothing was learned).
-- 3. save_receipt_purchase() saves the dictionary in a guarded block: if
--    that part fails, only it is undone and the purchase is still saved.
-- =============================================================================

begin;

-- 1. The table -------------------------------------------------------------------

alter table public.item_name_memory rename to household_dictionary;
alter table public.household_dictionary rename column receipt_text to original_receipt_text;
alter table public.household_dictionary rename column item_name to preferred_name;
alter table public.household_dictionary add column id uuid not null default gen_random_uuid();

-- id is the primary key; (household_id, original_receipt_text) stays unique,
-- so the learning loop can upsert on it.
alter table public.household_dictionary
  add constraint household_dictionary_household_text_key unique (household_id, original_receipt_text);
alter table public.household_dictionary drop constraint item_name_memory_pkey;
alter table public.household_dictionary add constraint household_dictionary_pkey primary key (id);

-- The extraction reads "this household's 100 most recent entries" before
-- calling the AI: an index scan, a few milliseconds.
create index if not exists household_dictionary_recent_idx
  on public.household_dictionary (household_id, updated_at desc);

alter trigger item_name_memory_touch_updated_at on public.household_dictionary
  rename to household_dictionary_touch_updated_at;

alter policy "item names: members can read" on public.household_dictionary rename to "dictionary: members can read";
alter policy "item names: members can add" on public.household_dictionary rename to "dictionary: members can add";
alter policy "item names: members can update" on public.household_dictionary rename to "dictionary: members can update";
alter policy "item names: members can delete" on public.household_dictionary rename to "dictionary: members can delete";

comment on table public.household_dictionary is
  'Per household: the preferred name for an item, keyed by its (normalised) text as printed on receipts. Shown to the receipt reader as examples.';
comment on column public.household_dictionary.original_receipt_text is
  'The item text as printed, normalised by the app (upper case, amounts and quantities removed).';
comment on column public.household_dictionary.preferred_name is
  'The name the household saved for it.';

-- Privileges are unchanged (they follow the renamed table and columns):
-- members may read, add, rename (preferred_name only) and delete entries of
-- their own households; RLS checks membership.

-- 2. remember_item_names(): the learning loop -------------------------------------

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

  insert into public.household_dictionary as d (household_id, original_receipt_text, preferred_name)
  -- If the same text appears twice in one receipt, the last name wins.
  select distinct on (x.receipt_text) p_household_id, x.receipt_text, btrim(x.item_name)
  from rows from (jsonb_to_recordset(p_names) as (receipt_text text, item_name text))
       with ordinality as x(receipt_text, item_name, ord)
  where x.receipt_text is not null and x.item_name is not null
    -- Nothing learned when the name is just the printed text again.
    and lower(regexp_replace(btrim(x.item_name), '\s+', ' ', 'g')) <> lower(x.receipt_text)
  order by x.receipt_text, x.ord desc
  on conflict (household_id, original_receipt_text) do update
    set preferred_name = excluded.preferred_name
    where d.preferred_name is distinct from excluded.preferred_name;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.remember_item_names(uuid, jsonb) from public, anon;
grant execute on function public.remember_item_names(uuid, jsonb) to authenticated;

-- 3. save_receipt_purchase(): the dictionary can't break a save --------------------
-- Same as in 20261202000000, except that remember_item_names() runs in its
-- own block: an error there (a bad name, a lock timeout, anything) undoes
-- only the dictionary update, and the purchase and inventory are saved.

create or replace function public.save_receipt_purchase(
  p_household_id        uuid,
  p_client_request_id   uuid,
  p_store_name          text,
  p_purchase_date       date,
  p_total_amount_cents  bigint,
  p_items               jsonb,
  p_image_url           text,    -- null for a purchase typed in by hand
  p_confirm_duplicate   boolean,
  p_names               jsonb,   -- [{receipt_text, item_name}] for the household dictionary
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
    begin
      perform public.remember_item_names(p_household_id, coalesce(p_names, '[]'::jsonb));
    exception when others then
      -- Logged in Postgres; the purchase carries on without it.
      raise warning 'household dictionary not updated: % (%)', sqlerrm, sqlstate;
    end;
    perform public.add_items_to_inventory(p_household_id, p_purchase_date, coalesce(p_inventory, '[]'::jsonb));
  end if;

  return query select r.purchase_id, r.already_saved, r.duplicate_of;
end;
$$;

notify pgrst, 'reload schema';

commit;
