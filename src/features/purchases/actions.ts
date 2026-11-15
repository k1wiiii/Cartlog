"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireHousehold } from "@/features/auth/session";
import { createPurchaseSchema } from "./schema";
import { receiptTextKey } from "@/features/receipts/name-memory";
import { inventoryItemsSchema } from "@/features/inventory/schema";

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
 * 3. Save the purchase and all its items with ONE database call,
 *    save_purchase() (or save_receipt_purchase() for a scanned receipt, which
 *    also stores the remembered names and the inventory update), which runs
 *    as a single transaction: either everything
 *    is saved or nothing is. The same call refuses likely duplicates unless
 *    the person has confirmed.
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
  const { data: result, error } = input.imageUrl
    ? // A scanned receipt: the purchase, the names the household chose, and
      // the inventory update are saved in ONE transaction, all or nothing.
      await supabase.rpc("save_receipt_purchase", {
        p_household_id: household.id,
        p_client_request_id: input.clientRequestId,
        p_store_name: input.store,
        p_purchase_date: input.date,
        p_total_amount_cents: input.total,
        p_items: items,
        p_image_url: input.imageUrl,
        p_confirm_duplicate: input.confirmDuplicate ?? false,
        p_names: namesToRemember(input.items),
        p_inventory: inventoryItemsSchema.safeParse(input.items.map((item) => ({ name: item.name }))).data ?? [],
      })
    : await supabase.rpc("save_purchase", {
        p_household_id: household.id,
        p_purchase_id: input.purchaseId ?? null,
        p_client_request_id: input.purchaseId ? null : input.clientRequestId,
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
    if (error) console.error("[purchases] save failed:", error.message);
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

// For a scanned receipt: "text as printed" -> "name saved", so the household's
// later scans use the same names (see receipts/name-memory.ts).
function namesToRemember(items: Array<{ name: string; receiptText?: string }>) {
  return items.flatMap((item) => {
    const key = receiptTextKey(item.receiptText);
    return key ? [{ receipt_text: key, item_name: item.name }] : [];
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
