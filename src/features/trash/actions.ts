"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireHousehold } from "@/features/auth/session";
import { logSupabaseError } from "@/lib/supabase/log-error";

export type RestoreResult = { ok: true } | { ok: false; error: string };

const restoreItemSchema = z.strictObject({ itemId: z.uuid() });
const restorePurchaseSchema = z.strictObject({ purchaseId: z.uuid() });

/**
 * Brings a deleted inventory item back (deleted_at = NULL), at the end of the
 * household's order. The browser only sends the item's id; the household
 * comes from the verified session, and restore_inventory_item() checks
 * membership again and only touches a deleted item of that household.
 * Refused if an item with the same name is in the inventory again.
 */
export async function restoreInventoryItem(input: unknown): Promise<RestoreResult> {
  const parsed = restoreItemSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "This item wasn't found." };

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { error } = await supabase.rpc("restore_inventory_item", {
    p_household_id: household.id,
    p_item_id: parsed.data.itemId,
  });
  refresh(); // this page and Home show the saved state, without a reload
  if (error) {
    if (error.message.includes("inventory_item_name_in_use")) {
      return { ok: false, error: "An item with this name is already in your inventory." };
    }
    if (error.message.includes("inventory_item_not_found")) {
      return { ok: false, error: "It was already restored or isn't here any more." };
    }
    logSupabaseError("[trash] restoring an item failed", error);
    return { ok: false, error: "Please try again." };
  }
  return { ok: true };
}

/**
 * Brings a deleted purchase back into the ledger and the spending report.
 * Same rules: only the id comes from the browser, the household from the
 * session, and restore_purchase() checks both again.
 */
export async function restorePurchase(input: unknown): Promise<RestoreResult> {
  const parsed = restorePurchaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "This purchase wasn't found." };

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { error } = await supabase.rpc("restore_purchase", {
    p_household_id: household.id,
    p_purchase_id: parsed.data.purchaseId,
  });
  refresh();
  if (error) {
    if (error.message.includes("purchase_not_found")) {
      return { ok: false, error: "It was already restored or isn't here any more." };
    }
    logSupabaseError("[trash] restoring a purchase failed", error);
    return { ok: false, error: "Please try again." };
  }
  return { ok: true };
}
