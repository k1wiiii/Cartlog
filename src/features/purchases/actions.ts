"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireHousehold } from "@/features/auth/session";
import { createPurchaseSchema, deleteLineItemSchema, deletePurchaseSchema } from "./schema";
import { isLearnedName, receiptTextKey } from "@/features/receipts/name-memory";
import { inventoryItemsSchema } from "@/features/inventory/schema";
import { logSupabaseError } from "@/lib/supabase/log-error";

export type DuplicatePurchase = {
  id: string;
  store: string | null;
  date: string;
  totalCents: number;
  createdAt: string;
};

export type SavePurchaseResult =
  | { ok: true; purchaseId: string; alreadySaved: boolean }
  | {
      ok: false;
      error: string;
      fieldErrors?: Record<string, string[]>;
      // Set when a purchase with the same store, date and total already
      // exists. Nothing was saved: the UI asks the person to confirm, then
      // calls again with confirmDuplicate: true.
      duplicateWarning?: true;
      duplicate?: DuplicatePurchase;
    };

/**
 * Create (no purchaseId) or edit (with purchaseId) a purchase, typed in by
 * hand or reviewed from a scanned receipt (imageUrl).
 *
 * 1. Validate the whole payload with Zod before touching the database.
 * 2. Look up the household from the verified session. Anything the browser
 *    says about households is ignored (and unknown keys are rejected). A
 *    receipt photo must be inside this household's folder.
 * 3. Save the purchase and all its items with ONE database call, which runs
 *    as a single transaction: either everything is saved or nothing is.
 *    A NEW purchase (scanned or typed in) goes through save_receipt_purchase(),
 *    which also puts the items into the inventory (merged by name, quantities
 *    added) and, for a scan, remembers the names chosen. An EDIT goes through
 *    save_purchase() and leaves the inventory alone. Both refuse likely
 *    duplicates unless the person has confirmed.
 */
export async function savePurchase(data: unknown): Promise<SavePurchaseResult> {
  // 1. Validate.
  const parsed = createPurchaseSchema().safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check the highlighted fields.",
      fieldErrors: flattenIssues(parsed.error),
    };
  }
  const input = parsed.data;

  // 2. Who is saving, and for which household: from the session only.
  const { household } = await requireHousehold();
  if (input.imageUrl && !input.imageUrl.startsWith(`${household.id}/`)) {
    // Not this household's photo. The database would refuse it too.
    return { ok: false, error: "This receipt photo can't be used. Please scan it again." };
  }

  // 3. One atomic call. RLS still applies inside the function.
  const supabase = await createClient();
  const items = input.items.map((item) => ({
    id: item.id ?? null,
    item_name: item.name,
    quantity: item.quantity,
    unit_price_cents: item.unitPrice,
    line_total_cents: item.lineTotal,
    discount_cents: item.discount ?? 0,
  }));
  const { data: result, error } = !input.purchaseId
    ? // A new purchase: the purchase, the names the household chose (scans
      // only), and the inventory update are saved in ONE transaction.
      await supabase.rpc("save_receipt_purchase", {
        p_household_id: household.id,
        p_client_request_id: input.clientRequestId,
        p_store_name: input.store,
        p_purchase_date: input.date,
        p_total_amount_cents: input.total,
        p_items: items,
        p_image_url: input.imageUrl ?? null, // none when typed in by hand
        p_confirm_duplicate: input.confirmDuplicate ?? false,
        p_names: input.imageUrl ? namesToRemember(input.items) : [],
        p_inventory: inventoryFrom(input.items),
      })
    : await supabase.rpc("save_purchase", {
        p_household_id: household.id,
        p_purchase_id: input.purchaseId,
        p_client_request_id: null,
        p_store_name: input.store,
        p_purchase_date: input.date,
        p_total_amount_cents: input.total,
        p_items: items,
        p_image_url: null,
        p_confirm_duplicate: input.confirmDuplicate ?? false,
      });

  const row = (Array.isArray(result) ? result[0] : result) as
    | { purchase_id: string | null; already_saved: boolean; duplicate_of: string | null }
    | null;

  if (error || !row) {
    if (error) logSupabaseError("[purchases] save failed", error);
    return { ok: false, error: saveErrorMessage(error?.message) };
  }

  if (row.duplicate_of) {
    // Read the existing purchase (RLS: only this household's) to show it.
    const { data: existing } = await supabase
      .from("purchases")
      .select("id, store_name, purchase_date, total_amount_cents, created_at")
      .eq("id", row.duplicate_of)
      .eq("household_id", household.id)
      .maybeSingle();

    return {
      ok: false,
      duplicateWarning: true,
      error: "This looks like a receipt that's already been saved.",
      duplicate: existing
        ? {
            id: existing.id,
            store: existing.store_name,
            date: existing.purchase_date,
            totalCents: Number(existing.total_amount_cents),
            createdAt: existing.created_at,
          }
        : undefined,
    };
  }

  if (!row.purchase_id) {
    return { ok: false, error: saveErrorMessage(undefined) };
  }

  refresh(); // show the saved purchase in lists and totals
  return { ok: true, purchaseId: row.purchase_id, alreadySaved: row.already_saved };
}

export type DeleteResult =
  | { ok: true; purchaseDeleted: boolean; totalCents: number | null; inventoryRemoved?: number }
  | { ok: false; error: string };

/**
 * Deletes one item from a purchase (an item added by mistake). The database
 * takes what was paid for it off the purchase's total, in integer cents, in
 * the same transaction, so the spending report is corrected at once. If it
 * was the purchase's last item, the purchase is deleted too.
 *
 * IDOR: the browser only sends the item's id. The household comes from the
 * verified session, and delete_purchase_line_item() only deletes an item in
 * that household (and RLS applies), so another household's id finds nothing.
 */
export async function deletePurchaseLineItem(input: unknown): Promise<DeleteResult> {
  const parsed = deleteLineItemSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That item couldn't be found." };

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_purchase_line_item", {
    p_household_id: household.id,
    p_line_item_id: parsed.data.lineItemId,
  });
  const row = (Array.isArray(data) ? data[0] : data) as
    | { purchase_id: string; purchase_deleted: boolean; total_amount_cents: number | string; image_url: string | null }
    | null;
  if (error || !row) {
    if (error) logSupabaseError("[purchases] delete item failed", error);
    if (error?.message.includes("not_found")) refresh(); // show the current state
    return { ok: false, error: deleteErrorMessage(error?.message) };
  }

  refresh(); // the ledger and the report totals
  return {
    ok: true,
    purchaseDeleted: row.purchase_deleted,
    // bigint cents from Postgres; well inside Number's exact integer range
    // (totals are capped below 10^11 by the table).
    totalCents: row.purchase_deleted ? null : Number(row.total_amount_cents),
  };
}

/**
 * Deletes a whole purchase (e.g. saved twice by mistake): a SOFT delete. The
 * purchase, its items and its receipt photo stay in the database with
 * deleted_at set; the ledger and the spending report skip it. With
 * alsoDeleteInventory, the inventory items this purchase added are
 * soft-deleted too, in the same transaction. Same rules as above: ids only,
 * household from the session.
 */
export async function deletePurchase(input: unknown): Promise<DeleteResult> {
  const parsed = deletePurchaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That purchase couldn't be found." };

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_purchase", {
    p_household_id: household.id,
    p_purchase_id: parsed.data.purchaseId,
    // Only sent when asked for, so a plain delete works the same as before.
    ...(parsed.data.alsoDeleteInventory ? { p_also_inventory: true } : {}),
  });
  if (error) {
    logSupabaseError("[purchases] delete purchase failed", error);
    if (error.message.includes("not_found")) refresh(); // show the current state
    return { ok: false, error: deleteErrorMessage(error.message) };
  }
  const row = (Array.isArray(data) ? data[0] : data) as { inventory_removed?: number } | null;
  if (!row) return { ok: false, error: deleteErrorMessage(undefined) };
  refresh(); // the ledger, the report, and the inventory if items went too
  return { ok: true, purchaseDeleted: true, totalCents: null, inventoryRemoved: row.inventory_removed ?? 0 };
}

// Items for the inventory: the names as saved, with their quantities (the
// database merges lines with the same name and adds up the quantities).
function inventoryFrom(items: Array<{ name: string; quantity: string }>) {
  return (
    // Quantities are exact decimal text (up to 3 places), e.g. "2" or "0.57".
    inventoryItemsSchema.safeParse(items.map((item) => ({ name: item.name, quantity: Number(item.quantity) }))).data ??
    // A quantity out of range shouldn't stop the purchase saving: count 1 each.
    inventoryItemsSchema.safeParse(items.map((item) => ({ name: item.name }))).data ??
    []
  );
}

function deleteErrorMessage(code: string | undefined) {
  switch (true) {
    case code?.includes("not_found"):
      return "This was already deleted or changed. The list has been refreshed.";
    case code?.includes("not_signed_in"):
      return "Your session has expired. Please sign in again.";
    default:
      return "We couldn't delete it. Nothing was changed. Please try again.";
  }
}

// For a scanned receipt: "text as printed" -> "name saved", so the household's
// later scans use the same names (see receipts/name-memory.ts).
// The learning loop: for each scanned item whose saved name differs from
// the text printed on the receipt, the pair goes to the household dictionary
// (upserted on household + printed text, in the same call as the purchase).
// The database saves it in a guarded block, so a problem with the
// dictionary never stops the purchase from saving.
function namesToRemember(items: Array<{ name: string; receiptText?: string }>) {
  return items.flatMap((item) => {
    const key = receiptTextKey(item.receiptText);
    return key && isLearnedName(key, item.name) ? [{ receipt_text: key, item_name: item.name.trim() }] : [];
  });
}

// Turns Zod issues into { "items.0.name": ["Item name is required"], ... }
// so the form can show each message next to its field.
function flattenIssues(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

function saveErrorMessage(code: string | undefined) {
  switch (true) {
    case code?.includes("purchase_not_found"):
    case code?.includes("line_item_not_found"):
      return "This purchase was changed or deleted by someone else. Reload and try again.";
    case code?.includes("receipt_already_saved"):
      return "This receipt photo has already been saved as a purchase.";
    case code?.includes("receipt_image_not_found"):
      return "We couldn't find the receipt photo. Please scan it again, or enter the purchase manually.";
    case code?.includes("missing_receipt_image"):
      return "The receipt photo is missing. Please scan it again.";
    case code?.includes("not_signed_in"):
      return "Your session has expired. Please sign in again.";
    default:
      return "We couldn't save this purchase. Nothing was saved. Please try again.";
  }
}
