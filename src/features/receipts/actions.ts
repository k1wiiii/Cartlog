"use server";

import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { randomId } from "@/lib/random-id";
import { requireHousehold } from "@/features/auth/session";
import { checkReceiptImage } from "./validate-image";
import { extractReceipt } from "./extract-receipt";
import type { Extraction } from "./extraction-schema";
import { isLearnedName, receiptTextKey } from "./name-memory";
import { loadDictionary } from "./dictionary";
import { savePurchase, type SavePurchaseResult } from "@/features/purchases/actions";
import { logSupabaseError } from "@/lib/supabase/log-error";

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
      stage: "validation" | "limit" | "upload" | "extraction";
      error: string;
      receiptPath?: string; // set when the photo was stored but couldn't be read
      canEnterManually: true;
    };

/**
 * Upload a receipt photo and try to read it.
 *
 * 1. Validate the file on the server (JPEG/PNG/WEBP by its bytes, max 4 MB).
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

  // 2. A daily allowance per household AND per person (across all their
  //    households), claimed BEFORE storing the photo or
  //    paying for a reading, so a loop of requests can't use up the reader's
  //    quota or fill the storage.
  const supabase = await createClient();
  // The recall loop: start reading the household dictionary now, so it's
  // ready by the time the AI is called (it runs while the photo uploads).
  // Never rejects; an empty list if anything goes wrong.
  const dictionary = loadDictionary(supabase, household.id);
  const { error: limitError } = await supabase.rpc("claim_receipt_scan", { p_household_id: household.id });
  if (limitError) {
    const limited = limitError.message.includes("scan_limit_reached");
    if (!limited) logSupabaseError("[receipts] scan limit check failed", limitError);
    return {
      ok: false,
      stage: "limit",
      error: limited
        ? "That's the most receipt scans for today. Please try again tomorrow, or enter this purchase manually."
        : "Something went wrong. Please try again, or enter the purchase manually.",
      canEnterManually: true,
    };
  }

  // Tidy up photos from earlier scans that were never saved (after this
  // response is sent, so the person doesn't wait for it).
  after(() => removeAbandonedPhotos(supabase, household.id));

  // 3. Store the original photo privately.
  const path = `${household.id}/${new Date().getUTCFullYear()}/${randomId()}.${check.type.ext}`;
  const { error: uploadError } = await supabase.storage.from("receipts").upload(path, check.bytes, {
    contentType: check.type.mime,
    upsert: false, // never overwrite an existing receipt
    cacheControl: "private, max-age=0",
  });

  if (uploadError) {
    logSupabaseError("[receipts] upload failed", uploadError);
    return {
      ok: false,
      stage: "upload",
      error: "We couldn't save the photo. Check your connection and try again, or enter the purchase manually.",
      canEnterManually: true,
    };
  }

  // 4. Read it.
  const result = await extractReceipt(check.bytes, check.type.mime, { dictionary: await dictionary });
  if (!result.ok) {
    return { ok: false, stage: "extraction", error: result.message, receiptPath: path, canEnterManually: true };
  }

  // 5. Exact matches in the dictionary still win over the AI's names.
  const knownNames = await lookUpItemNames(supabase, household.id, result.extraction);

  return { ok: true, receiptPath: path, extraction: result.extraction, knownNames };
}

// Deletes this household's receipt photos that were scanned but never saved
// as a purchase. Storage RLS only allows deleting photos that are over an
// hour old (so a scan someone is still reviewing is safe) and not used by a
// purchase; the filtering here just avoids asking for ones it would refuse.
// Best effort: failures are logged and retried on the next scan.
async function removeAbandonedPhotos(supabase: Awaited<ReturnType<typeof createClient>>, householdId: string) {
  try {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000; // two hours, safely past the one-hour rule
    const year = new Date().getUTCFullYear();
    const old: string[] = [];
    for (const folder of [`${householdId}/${year}`, `${householdId}/${year - 1}`]) {
      const { data } = await supabase.storage.from("receipts").list(folder, {
        limit: 100,
        sortBy: { column: "created_at", order: "asc" },
      });
      for (const file of data ?? []) {
        if (file.created_at && Date.parse(file.created_at) < cutoff) old.push(`${folder}/${file.name}`);
      }
    }
    if (old.length === 0) return;

    const { data: used } = await supabase
      .from("purchases")
      .select("image_url")
      .eq("household_id", householdId)
      .in("image_url", old);
    const keep = new Set((used ?? []).map((p) => p.image_url as string));
    const abandoned = old.filter((path) => !keep.has(path));
    if (abandoned.length === 0) return;

    const { error } = await supabase.storage.from("receipts").remove(abandoned);
    if (error) logSupabaseError("[receipts] removing abandoned photos failed", error);
  } catch (e) {
    console.error("[receipts] removing abandoned photos failed:", e instanceof Error ? e.message : e);
  }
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
    .from("household_dictionary")
    .select("original_receipt_text, preferred_name")
    .eq("household_id", householdId)
    .in("original_receipt_text", wanted);
  if (error) {
    logSupabaseError("[receipts] looking up item names failed", error);
    return {}; // scanning still works, just without remembered names
  }

  // An entry whose "preferred" name is just the printed text teaches nothing
  // and would replace the AI's clean name with the raw one, so it's skipped.
  const byKey = new Map(
    data
      .filter((r) => isLearnedName(r.original_receipt_text as string, r.preferred_name as string))
      .map((r) => [r.original_receipt_text as string, r.preferred_name as string]),
  );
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
