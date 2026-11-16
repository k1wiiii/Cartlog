import "server-only";

import { createClient } from "@/lib/supabase/server";
import { nameKey, type ListSuggestion, type ShoppingListItem } from "./schema";

// Reads for the shopping list page. householdId MUST come from the verified
// session (requireHousehold), never from a request. Each query also filters
// by it explicitly, and RLS refuses any household the user isn't in.

export async function getShoppingList(householdId: string): Promise<ShoppingListItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("shopping_list_items")
    .select("id, name, note, checked, checked_at, created_at")
    .eq("household_id", householdId)
    .order("checked", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(500);

  if (error) throw new Error(`Could not load the shopping list: ${error.message}`);

  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    note: row.note,
    checked: row.checked,
    checkedAt: row.checked_at,
    createdAt: row.created_at,
  }));
}

// Inventory items that are running low or finished and not already on the
// list (unticked), for one-tap adding. Finished first.
// `list` may be the list itself or the promise of it, so both queries can run
// at the same time (the page starts them together).
export async function getListSuggestions(
  householdId: string,
  listOrPromise: ShoppingListItem[] | Promise<ShoppingListItem[]>,
): Promise<ListSuggestion[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_items")
    .select("id, name, status")
    .eq("household_id", householdId)
    .is("deleted_at", null)
    .in("status", ["finished", "running_low"])
    .order("name", { ascending: true })
    .limit(200);

  if (error) {
    // Suggestions are a convenience: the list still works without them.
    console.error("[shopping-list] loading suggestions failed:", error.message);
    return [];
  }

  const list = await listOrPromise;
  const onList = new Set(list.filter((i) => !i.checked).map((i) => nameKey(i.name)));
  return (data ?? [])
    .filter((row) => !onList.has(nameKey(row.name)))
    .map((row) => ({ inventoryItemId: row.id, name: row.name, status: row.status as ListSuggestion["status"] }))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "finished" ? -1 : 1));
}
