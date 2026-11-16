import type { Extraction } from "./extraction-schema";
import { sameLetters } from "./name-memory";

// Azure reads the receipt (amounts, dates, lines); a text AI model then turns
// the printed item names into ones people use, e.g.
//   "ORG CHRRY TOM 250G" -> "Cherry Tomatoes".
// Only the names are sent (no photo, no prices), plus the household's own
// dictionary of preferred names (name-memory.ts), and the reply is
// untrusted: anything odd keeps Azure's name, flagged for checking.
// The pure parts are here so they can be tested; the call is in
// extract-receipt.ts.

// How to name an item: shared by this prompt and the full receipt reader's
// prompt (extract-receipt.ts), so both readers name things the same way.
export const NAME_RULES = `You are a grocery data expert. You must extract the exact receipt text as "original_text". You must
also generate a "normalized_name" by converting POS abbreviations, removing weights, and removing brand
codes to create a clean, generic grocery item name (e.g., convert 'ORG CHRRY TOM 250G' to 'Cherry Tomatoes').
- "original_text" is copied character for character from the receipt, abbreviations and all.
- "normalized_name" is what a family would write on a shopping list: expand abbreviations, use normal
  capitals, and drop weights and pack sizes (250G, 1KG, 1L, 30S), product and brand codes, promo text and
  stray symbols. Examples: "A BUTTER UNSALTD227G" -> "Unsalted Butter", "MAGNOLIA FR MLK 1L" -> "Fresh Milk",
  "PSR FSH EGGS (M) 30S" -> "Eggs", "SSR TOOR DAL 1KG" -> "Toor Dal", "CC CHKN BRST 500G" -> "Chicken Breast".
- "normalized_name" must never just repeat "original_text". If you really can't tell what the product is,
  give your best plain-English reading of the words (e.g. "GDN SPRM WHT BRD" -> "White Bread").`;

export const TIDY_PROMPT = `${NAME_RULES}

You get a JSON array of receipt item lines. Reply with ONLY a JSON object, no other text:
{"items": [{"original_text": string, "normalized_name": string}, ...]}
with exactly one entry per line, in the same order. Never merge, split, skip or reorder lines, and never
add prices or quantities.`;

// The lines to tidy: item lines only (not discounts or tax), by index.
export function linesToTidy(x: Extraction): { index: number; text: string }[] {
  return x.items.flatMap((item, index) => {
    const text = item.rawText ?? item.name;
    return item.kind === "item" && text ? [{ index, text }] : [];
  });
}

const cleanName = (n: unknown) =>
  typeof n === "string" ? n.replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200) : "";

/**
 * Checks the model's reply against the lines that were sent. Returns one
 * name per line ("" = no usable name for that line), or null if the reply
 * can't be used at all (keep Azure's names). Each entry's original_text must
 * match its line, so a skipped or shifted line can't put a name on the
 * wrong item. Thinking models may wrap the reply in <think> or ``` fences.
 * The older {"names": [...]} reply is still accepted.
 */
export function parseTidyReply(reply: string, lines: string[]): string[] | null {
  const json = reply
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const obj = raw as { items?: unknown; names?: unknown } | null;
  const entries = Array.isArray(raw) ? raw : Array.isArray(obj?.items) ? obj.items : obj?.names;
  if (!Array.isArray(entries) || entries.length !== lines.length) return null;
  return entries.map((entry, i) => {
    if (typeof entry === "string") return cleanName(entry); // {"names": [...]}
    const e = entry as { original_text?: unknown; normalized_name?: unknown } | null;
    if (typeof e?.original_text !== "string" || !sameLetters(e.original_text, lines[i])) return "";
    return cleanName(e.normalized_name);
  });
}

// Puts the tidied names on the items. rawText (as printed) is kept, so the
// household's dictionary (name-memory.ts) still matches. A blank name keeps
// Azure's.
export function applyTidyNames(x: Extraction, lines: { index: number }[], names: string[]): Extraction {
  const items = x.items.map((item) => ({ ...item }));
  lines.forEach(({ index }, i) => {
    if (names[i]) items[index].name = names[i];
  });
  return { ...x, items };
}

// Flags every item whose name is still just the printed text (the tidy-up
// failed, wasn't set up, or skipped it), so the review form asks the person
// to check it instead of quietly saving "A BUTTER UNSALTD227G".
export function flagUntidiedNames(x: Extraction): Extraction {
  const add = x.items.flatMap((item, i) =>
    item.kind === "item" && item.name && item.rawText && sameLetters(item.name, item.rawText) ? [`items.${i}.name`] : [],
  );
  if (add.length === 0) return x;
  return { ...x, uncertain: [...new Set([...x.uncertain, ...add])] };
}
