"use server";

import { createClient } from "@/lib/supabase/server";
import { randomId } from "@/lib/random-id";
import { requireHousehold } from "@/features/auth/session";
import { checkReceiptImage } from "./validate-image";
import { extractReceipt } from "./extract-receipt";
import type { Extraction } from "./extraction-schema";
import { receiptTextKey } from "./name-memory";
import { savePurchase, type SavePurchaseResult } from "@/features/purchases/actions";

export type ScanResult =
  | {
      ok: true;
      receiptPath: string;
      extraction: Extraction;
      // Names this household saved before for the same printed text, by item index.
      knownNames: Record<number, string>;
    }
  | {
      ok: false;
      stage: "validation" | "upload" | "extraction";
      error: string;
      receiptPath?: string; // set when the photo was stored but couldn't be read
      canEnterManually: true;
    };

/**
 * Upload a receipt photo and try to read it.
 *
 * 1. Validate the file on the server (JPEG/PNG/WEBP by its bytes, max 5 MB).
 * 2. Store it in the private 'receipts' bucket under the caller's household
 *    folder: <household_id>/<yyyy>/<random>.<ext>. The household comes from
 *    the session, and Storage RLS re-checks membership on upload.
 * 3. Send it to the AI on the server. Any failure returns a friendly error
 *    so the person can enter the purchase manually instead.
 */
export async function scanReceipt(formData: FormData): Promise<ScanResult> {
  const { household } = await requireHousehold();

  // 1. Validate before doing anything with the file.
  const check = await checkReceiptImage(formData.get("receipt"));
  if (!check.ok) {
    return { ok: false, stage: "validation", error: check.error, canEnterManually: true };
  }

  // 2. Store the original photo privately.
  const path = `${household.id}/${new Date().getUTCFullYear()}/${randomId()}.${check.type.ext}`;
  const supabase = await createClient();
  const { error: uploadError } = await supabase.storage.from("receipts").upload(path, check.bytes, {
    contentType: check.type.mime,
    upsert: false, // never overwrite an existing receipt
    cacheControl: "private, max-age=0",
  });

  if (uploadError) {
    console.error("[receipts] upload failed:", uploadError.message);
    return {
      ok: false,
      stage: "upload",
      error: "We couldn't save the photo. Check your connection and try again, or enter the purchase manually.",
      canEnterManually: true,
    };
  }

  // 3. Read it.
  const result = await extractReceipt(check.bytes, check.type.mime);
  if (!result.ok) {
    return { ok: false, stage: "extraction", error: result.message, receiptPath: path, canEnterManually: true };
  }

  // 4. Names the household chose before for the same printed text.
  const knownNames = await lookUpItemNames(supabase, household.id, result.extraction);

  return { ok: true, receiptPath: path, extraction: result.extraction, knownNames };
}

async function lookUpItemNames(
  supabase: Awaited<ReturnType<typeof createClient>>,
  householdId: string,
  extraction: Extraction,
): Promise<Record<number, string>> {
  const keys = extraction.items.map((item) => (item.kind === "item" ? receiptTextKey(item.rawText ?? item.name) : null));
  const wanted = [...new Set(keys.filter((k): k is string => k !== null))];
  if (wanted.length === 0) return {};

  // RLS limits this to the caller's households; the filter picks this one.
  const { data, error } = await supabase
    .from("item_name_memory")
    .select("receipt_text, item_name")
    .eq("household_id", householdId)
    .in("receipt_text", wanted);
  if (error) {
    console.error("[receipts] looking up item names failed:", error.message);
    return {}; // scanning still works, just without remembered names
  }

  const byKey = new Map(data.map((r) => [r.receipt_text as string, r.item_name as string]));
  const known: Record<number, string> = {};
  keys.forEach((key, index) => {
    const name = key ? byKey.get(key) : undefined;
    if (name) known[index] = name;
  });
  return known;
}

/**
 * Save a scanned receipt after the person has reviewed and corrected it.
 *
 * Expects: imageUrl (the photo's path in the private bucket, from
 * scanReceipt), store, date, total, items, clientRequestId, and optionally
 * confirmDuplicate. It uses the same validation and the same atomic
 * save_purchase() call as manual entry, so:
 *   - the household comes from the session, never from this payload;
 *   - the photo must be in that household's folder and actually uploaded;
 *   - the purchase and all its items are saved together, or not at all;
 *   - a receipt with the same store, date and total as an existing one is
 *     NOT saved; the result has duplicateWarning: true so the UI can ask,
 *     and a second call with confirmDuplicate: true saves it.
 */
export async function saveReceiptPurchase(data: unknown): Promise<SavePurchaseResult> {
  const imageUrl = (data as { imageUrl?: unknown } | null)?.imageUrl;
  if (typeof imageUrl !== "string" || imageUrl === "") {
    return { ok: false, error: "The receipt photo is missing. Please scan it again." };
  }
  return savePurchase(data);
}
