"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireHousehold } from "@/features/auth/session";
import { updateItemStatusSchema, type InventoryStatus } from "./schema";

export type UpdateItemStatusResult =
  | { ok: true; itemId: string; status: InventoryStatus }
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
    .select("id, status")
    .maybeSingle();

  if (error) {
    console.error("[inventory] status update failed:", error.message);
    return { ok: false, error: "We couldn't update this item. Please try again." };
  }
  if (!data) {
    return { ok: false, error: "This item wasn't found. It may have been removed. Reload and try again." };
  }

  refresh(); // show the new status in lists
  return { ok: true, itemId: data.id, status: data.status as InventoryStatus };
}
