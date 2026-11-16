import "server-only";

import type { createClient } from "@/lib/supabase/server";
import { logSupabaseError } from "@/lib/supabase/log-error";
import { DICTIONARY_PROMPT_ENTRIES, type DictionaryEntry } from "./name-memory";

/**
 * The household's most recently updated dictionary entries, for the AI's
 * instructions. One indexed read (household_dictionary_recent_idx), started
 * while the photo uploads, so it adds no waiting of its own.
 *
 * Never throws: without the dictionary the scan still works, the names just
 * aren't personalised. householdId must come from the session; RLS applies.
 */
export async function loadDictionary(
  supabase: Awaited<ReturnType<typeof createClient>>,
  householdId: string,
): Promise<DictionaryEntry[]> {
  try {
    const { data, error } = await supabase
      .from("household_dictionary")
      .select("original_receipt_text, preferred_name")
      .eq("household_id", householdId)
      .order("updated_at", { ascending: false })
      .limit(DICTIONARY_PROMPT_ENTRIES);
    if (error) {
      logSupabaseError("[receipts] loading the dictionary failed", error);
      return [];
    }
    return (data ?? []).map((r) => ({ originalText: r.original_receipt_text as string, preferredName: r.preferred_name as string }));
  } catch (e) {
    console.error("[receipts] loading the dictionary failed:", e instanceof Error ? e.message : e);
    return [];
  }
}
