"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireHousehold } from "@/features/auth/session";
import { createPurchaseSchema } from "./schema";

export type SavePurchaseResult =
  | { ok: true; purchaseId: string; alreadySaved: boolean }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/**
 * Create (no purchaseId) or edit (with purchaseId) a manual purchase.
 *
 * 1. Validate the whole payload with Zod before touching the database.
 * 2. Look up the household from the verified session. Anything the browser
 *    says about households is ignored (and unknown keys are rejected).
 * 3. Save the purchase and all its items with ONE database call,
 *    save_purchase(), which runs as a single transaction: either everything
 *    is saved or nothing is, so a failure can never leave an empty receipt.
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

  // 3. One atomic call. RLS still applies inside the function.
  const supabase = await createClient();
  const { data: result, error } = await supabase.rpc("save_purchase", {
    p_household_id: household.id,
    p_purchase_id: input.purchaseId ?? null,
    p_client_request_id: input.purchaseId ? null : input.clientRequestId,
    p_store_name: input.store,
    p_purchase_date: input.date,
    p_total_amount_cents: input.total,
    p_items: input.items.map((item) => ({
      id: item.id ?? null,
      item_name: item.name,
      quantity: item.quantity,
      unit_price_cents: item.unitPrice,
      line_total_cents: item.lineTotal,
    })),
  });

  const row = (Array.isArray(result) ? result[0] : result) as
    | { purchase_id: string; already_saved: boolean }
    | null;

  if (error || !row) {
    return { ok: false, error: saveErrorMessage(error?.message) };
  }

  refresh(); // show the saved purchase in lists and totals
  return { ok: true, purchaseId: row.purchase_id, alreadySaved: row.already_saved };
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
    case code?.includes("not_signed_in"):
      return "Your session has expired. Please sign in again.";
    default:
      return "We couldn't save this purchase. Nothing was saved. Please try again.";
  }
}
