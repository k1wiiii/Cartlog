import "server-only"; // build fails if this is ever imported into browser code

import type { SupabaseClient } from "@supabase/supabase-js";
import { inventoryItemsSchema } from "./schema";
import { logSupabaseError } from "@/lib/supabase/log-error";

export type AddItemsResult = { ok: true; added: number; restocked: number } | { ok: false; error: string };

/**
 * Put newly bought items into the household's inventory, after a receipt has
 * been confirmed and saved:
 *   - a new name is added as 'available';
 *   - an existing one (matched ignoring case and spaces, e.g. 'Milk' that is
 *     'finished') becomes 'available' again, with the new last-bought date.
 * Purchases are not linked: only names and the date are copied.
 *
 * This is deliberately NOT a Server Action ("use server"): browsers can't
 * call it, so they can't choose householdId. Callers must pass the household
 * from the verified session (requireHousehold), never from a request. RLS
 * also refuses a household the signed-in user doesn't belong to.
 *
 * One database call (add_items_to_inventory), so the batch is applied
 * entirely or not at all.
 */
export async function addItemsToInventory(
  supabase: SupabaseClient,
  householdId: string,
  items: Array<{ name: string; quantity?: number }>,
  purchaseDate: string, // YYYY-MM-DD, the receipt's date
): Promise<AddItemsResult> {
  const parsed = inventoryItemsSchema.safeParse(items);
  if (!parsed.success) return { ok: false, error: "Invalid items" };
  if (parsed.data.length === 0) return { ok: true, added: 0, restocked: 0 };

  const { data, error } = await supabase.rpc("add_items_to_inventory", {
    p_household_id: householdId,
    p_purchase_date: purchaseDate,
    p_items: parsed.data,
  });
  if (error) {
    logSupabaseError("[inventory] adding bought items failed", error);
    return { ok: false, error: "We couldn't update the inventory." };
  }
  const row = (Array.isArray(data) ? data[0] : data) as { added: number; restocked: number } | null;
  return { ok: true, added: row?.added ?? 0, restocked: row?.restocked ?? 0 };
}
