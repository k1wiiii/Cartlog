"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireHousehold } from "@/features/auth/session";
import { getShoppingList } from "./queries";
import {
  addItemSchema,
  inventoryItemIdSchema,
  itemIdSchema,
  setCheckedSchema,
  type ShoppingListItem,
} from "./schema";
import { logSupabaseError } from "@/lib/supabase/log-error";

/**
 * Server Actions for the shared shopping list.
 *
 * The same three steps in every action:
 * 1. Zod validates the input BEFORE anything touches the database. No action
 *    accepts a household id: unknown keys are rejected (strictObject).
 * 2. The household comes from the verified session: requireHousehold() asks
 *    the Supabase Auth server to validate the token (auth.uid()) and reads
 *    the caller's row in household_members through RLS.
 * 3. Every query is limited to that household (.eq("household_id", ...) or
 *    the RPC's p_household_id), so an item id from another household simply
 *    matches nothing, with the same "not found" answer as an id that doesn't
 *    exist. RLS and the SQL functions' own membership checks enforce the
 *    same rule again inside the database.
 */

export type ListActionResult = { ok: true } | { ok: false; error: string };
export type AddItemResult =
  | { ok: true; itemId: string; alreadyOnList: boolean; name: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

const NOT_FOUND = "This item isn't on the list any more. It may have been removed on another phone.";

// Getting: the household's list (for refreshing from the browser). Pages
// read it on the server with getShoppingList() directly.
export async function fetchShoppingList(): Promise<
  { ok: true; items: ShoppingListItem[] } | { ok: false; error: string }
> {
  const { household } = await requireHousehold();
  try {
    return { ok: true, items: await getShoppingList(household.id) };
  } catch (e) {
    console.error("[shopping-list] fetch failed:", e instanceof Error ? e.message : e);
    return { ok: false, error: "We couldn't load the list. Please try again." };
  }
}

// Adding by name (typed in). Adding a name that's already on the list
// returns that item instead of a duplicate; a ticked one is unticked.
export async function addShoppingListItem(input: unknown): Promise<AddItemResult> {
  const parsed = addItemSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) (fieldErrors[issue.path.join(".") || "form"] ??= []).push(issue.message);
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid item", fieldErrors };
  }
  const { name, note } = parsed.data;

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_shopping_list_item", {
    p_household_id: household.id,
    p_name: name,
    p_note: note,
  });
  const row = (Array.isArray(data) ? data[0] : data) as { item_id: string; already_on_list: boolean } | null;

  if (error || !row) {
    if (error) logSupabaseError("[shopping-list] add failed", error);
    return { ok: false, error: listErrorMessage(error?.message) };
  }

  refresh();
  return { ok: true, itemId: row.item_id, alreadyOnList: row.already_on_list, name };
}

// One tap from the inventory: "Milk is finished -> add it to the list". Only
// the inventory item's id is sent; the database checks it belongs to the
// caller's household and copies its name.
export async function addInventoryItemToList(input: unknown): Promise<AddItemResult> {
  const parsed = inventoryItemIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid item" };

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_inventory_item_to_list", {
    p_household_id: household.id,
    p_inventory_item_id: parsed.data.inventoryItemId,
  });
  const row = (Array.isArray(data) ? data[0] : data) as
    | { item_id: string; already_on_list: boolean; name: string }
    | null;

  if (error || !row) {
    if (error) logSupabaseError("[shopping-list] add from inventory failed", error);
    return { ok: false, error: listErrorMessage(error?.message) };
  }

  refresh();
  return { ok: true, itemId: row.item_id, alreadyOnList: row.already_on_list, name: row.name };
}

// Ticking off (or unticking). Sets the state asked for rather than flipping
// it, so a repeated tap or a retry can't undo itself.
export async function setShoppingListItemChecked(input: unknown): Promise<ListActionResult> {
  const parsed = setCheckedSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request" };
  const { itemId, checked } = parsed.data;

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("shopping_list_items")
    .update({ checked })
    .eq("id", itemId)
    .eq("household_id", household.id)
    .select("id")
    .maybeSingle();

  if (error) {
    logSupabaseError("[shopping-list] tick failed", error);
    // Unticking "Milk" while another "Milk" is already back on the list.
    if (error.code === "23505") return { ok: false, error: "That item is already on the list." };
    return { ok: false, error: "We couldn't update the list. Please try again." };
  }
  if (!data) return { ok: false, error: NOT_FOUND };

  refresh();
  return { ok: true };
}

export async function removeShoppingListItem(input: unknown): Promise<ListActionResult> {
  const parsed = itemIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid item" };

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("shopping_list_items")
    .delete()
    .eq("id", parsed.data.itemId)
    .eq("household_id", household.id)
    .select("id");

  if (error) {
    logSupabaseError("[shopping-list] remove failed", error);
    return { ok: false, error: "We couldn't remove that item. Please try again." };
  }
  if (!data || data.length === 0) return { ok: false, error: NOT_FOUND };

  refresh();
  return { ok: true };
}

// Removes every ticked item (what's already in the trolley). Only list rows
// are deleted: purchases and the inventory are never touched.
export async function clearCheckedItems(): Promise<ListActionResult & { removed?: number }> {
  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("shopping_list_items")
    .delete()
    .eq("household_id", household.id)
    .eq("checked", true)
    .select("id");

  if (error) {
    logSupabaseError("[shopping-list] clear failed", error);
    return { ok: false, error: "We couldn't clear the ticked items. Please try again." };
  }

  refresh();
  return { ok: true, removed: data?.length ?? 0 };
}

function listErrorMessage(code: string | undefined) {
  switch (true) {
    case code?.includes("list_full"):
      return "The list is full (500 items). Clear the ticked items to make room.";
    case code?.includes("inventory_item_not_found"):
      return "That item isn't in your inventory any more. Reload and try again.";
    case code?.includes("invalid_name"):
      return "Enter an item name of up to 120 characters.";
    case code?.includes("not_signed_in"):
      return "Your session has expired. Please sign in again.";
    default:
      return "We couldn't add that item. Please try again.";
  }
}
