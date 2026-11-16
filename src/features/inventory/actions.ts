"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { logSupabaseError } from "@/lib/supabase/log-error";
import { requireHousehold } from "@/features/auth/session";
import { deleteInventoryItemSchema, reorderInventorySchema, updateItemStatusSchema, type InventoryStatus } from "./schema";

export type UpdateItemStatusResult =
  // addedToList: only for "finished": whether it's now on the shopping list.
  | { ok: true; itemId: string; status: InventoryStatus; addedToList?: boolean }
  | { ok: false; error: string };

/**
 * Change an inventory item's status (available / running low / finished).
 *
 * The browser only says WHICH item and WHAT status. It is never trusted to
 * say whose item it is:
 * 1. Zod checks itemId is a uuid and newStatus is exactly one of the three
 *    states, before anything touches the database.
 * 2. The household comes from the verified session (requireHousehold).
 * 3. The update only matches a row with that id AND that household_id, so an
 *    id from another household matches nothing (no IDOR) and the reply is
 *    the same "not found" as for an id that doesn't exist, so nothing is
 *    revealed about other households. RLS enforces the same rule again in the
 *    database.
 */
export async function updateItemStatus(itemId: unknown, newStatus: unknown): Promise<UpdateItemStatusResult> {
  // 1. Validate.
  const parsed = updateItemStatusSchema.safeParse({ itemId, newStatus });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request" };
  }
  const input = parsed.data;

  // 2. Whose inventory: from the session only.
  const { household } = await requireHousehold();

  // 3. Update only if the item belongs to that household.
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_items")
    .update({ status: input.newStatus })
    .eq("id", input.itemId)
    .eq("household_id", household.id)
    .is("deleted_at", null)
    .select("id, status")
    .maybeSingle();

  if (error) {
    logSupabaseError("[inventory] status update failed", error);
    return { ok: false, error: "We couldn't update this item. Please try again." };
  }
  if (!data) {
    return { ok: false, error: "This item wasn't found. It may have been removed. Reload and try again." };
  }

  // 4. Finished: put it on the shopping list too (same household, by id; the
  // database copies the name and skips it if it's already on the list). The
  // status is saved either way: if this part fails, the reply says so and
  // the person can still tap "Add to the shopping list".
  let addedToList: boolean | undefined;
  if (data.status === "finished") {
    const { error: listError } = await supabase.rpc("add_inventory_item_to_list", {
      p_household_id: household.id,
      p_inventory_item_id: data.id,
    });
    if (listError) logSupabaseError("[inventory] auto-adding a finished item to the shopping list failed", listError);
    addedToList = !listError;
  }

  refresh(); // show the new status in lists (and the shopping list)
  return { ok: true, itemId: data.id, status: data.status as InventoryStatus, addedToList };
}

export type InventoryActionResult = { ok: true } | { ok: false; error: string };

/**
 * Removes an item from the inventory: a SOFT delete. The row stays in the
 * table with deleted_at set, and every list skips it (buying it again starts
 * a fresh item). Same rules as above: the browser only sends the item's id,
 * the household comes from the session, and the update only matches a
 * not-yet-deleted item in that household (RLS checks it again; the database
 * no longer allows hard deletes). Purchases and the shopping list aren't
 * linked to inventory items, so they're unaffected.
 */
export async function deleteInventoryItem(input: unknown): Promise<InventoryActionResult> {
  const parsed = deleteInventoryItemSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "This item wasn't found." };

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_items")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", parsed.data.itemId)
    .eq("household_id", household.id)
    .is("deleted_at", null)
    .select("id");

  if (error) {
    logSupabaseError("[inventory] delete failed", error);
    return { ok: false, error: "Please try again." };
  }
  refresh(); // the list, without it (or as it is now, if someone else got there first)
  if (!data || data.length === 0) {
    return { ok: false, error: "This item was already removed." };
  }
  return { ok: true };
}

/**
 * Saves a new order after an item is dragged. The browser sends the item ids
 * top to bottom; reorder_inventory_items() numbers them 1..n in one
 * statement, only for items of the session's household (another household's
 * ids are ignored), with RLS applied.
 */
export async function reorderInventoryItems(input: unknown): Promise<InventoryActionResult> {
  const parsed = reorderInventorySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That order couldn't be saved." };

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { error } = await supabase.rpc("reorder_inventory_items", {
    p_household_id: household.id,
    p_item_ids: parsed.data.itemIds,
  });
  if (error) {
    logSupabaseError("[inventory] reorder failed", error);
    refresh(); // show the order that's actually saved
    return { ok: false, error: "Please try again." };
  }
  refresh();
  return { ok: true };
}
