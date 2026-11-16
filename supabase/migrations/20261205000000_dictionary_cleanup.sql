-- =============================================================================
-- Household dictionary: remove "preferred names" that are just the printed text.
--
-- Run once in the Supabase SQL Editor, after 20261204000000. Run this WHOLE
-- file.
--
-- Scans whose names were never tidied saved pairs like
--     "A BUTTER UNSALTD227G" -> "A BUTTER UNSALTD227G"
--     "PSR FSH EGGS M 30S"   -> "PSR FSH EGGS (M) 30S"
-- They teach nothing, and because a remembered name wins over the AI's, they
-- put the raw receipt text back on every later scan. This deletes them and
-- stops new ones: a name only counts as learned if its letters and digits
-- differ from the printed text (case, spaces and punctuation ignored), the
-- same rule as isLearnedName() in the app.
-- =============================================================================

begin;

-- Letters and digits only, lower case: "PSR FSH EGGS (M) 30S" -> "psrfsheggsm30s".
create or replace function private.name_core(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(coalesce(p_text, ''), '[^[:alnum:]]', '', 'g'))
$$;
revoke all on function private.name_core(text) from public, anon;
grant execute on function private.name_core(text) to authenticated;

-- 1. Remove the entries that are just the printed text -----------------------------

delete from public.household_dictionary d
 where private.name_core(d.preferred_name) = private.name_core(d.original_receipt_text);

-- 2. remember_item_names(): same rule for new entries ------------------------------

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
    -- Nothing learned when the name has the same letters as the printed text.
    and private.name_core(x.item_name) <> private.name_core(x.receipt_text)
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

notify pgrst, 'reload schema';

commit;
