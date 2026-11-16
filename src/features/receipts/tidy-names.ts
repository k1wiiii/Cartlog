import type { Extraction } from "./extraction-schema";

// Azure reads the receipt (amounts, dates, lines); a text AI model then turns
// the printed item names into ones people use, e.g.
//   "A BUTTER UNSALTD227G" -> "Unsalted Butter".
// Only the names are sent (no photo, no prices), plus the household's own
// dictionary of preferred names (name-memory.ts), and the reply is
// untrusted: anything odd keeps Azure's name.
// The pure parts are here so they can be tested; the call is in
// extract-receipt.ts.

export const TIDY_PROMPT = `You turn grocery receipt item lines into clean product names that a shopper would use.
You get a JSON array of receipt lines. Reply with ONLY a JSON object: {"names": [...]} with exactly one
entry per line, in the same order.
Rules:
- Expand abbreviations and fix capitals: "A BUTTER UNSALTD227G" -> "Unsalted Butter",
  "MAGNOLIA FR MLK 1L" -> "Magnolia Fresh Milk 1L", "PSR FSH EGGS (M) 30S" -> "Fresh Eggs (M) 30 pack".
- Keep the brand if it's clear, and the size when it tells products apart (1L, 5kg, 30 pack).
- Drop product codes, promo text and stray symbols.
- If you can't tell what a line is, return it unchanged.
- Never add prices or quantities, and never merge, split, skip or reorder lines.`;

// The lines to tidy: item lines only (not discounts or tax), by index.
export function linesToTidy(x: Extraction): { index: number; text: string }[] {
  return x.items.flatMap((item, index) => {
    const text = item.rawText ?? item.name;
    return item.kind === "item" && text ? [{ index, text }] : [];
  });
}

// Checks the model's reply: one sensible name per line, or null (keep
// Azure's names). Thinking models may wrap the reply in <think> or ``` fences.
export function parseTidyReply(reply: string, count: number): string[] | null {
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
  const names = Array.isArray(raw) ? raw : (raw as { names?: unknown } | null)?.names;
  if (!Array.isArray(names) || names.length !== count) return null;
  return names.map((n) => {
    if (typeof n !== "string") return "";
    return n.replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  });
}

// Puts the tidied names on the items. rawText (as printed) is kept, so the
// household's remembered names (name-memory.ts) still match, and they still
// win over these. A blank name keeps Azure's.
export function applyTidyNames(x: Extraction, lines: { index: number }[], names: string[]): Extraction {
  const items = x.items.map((item) => ({ ...item }));
  lines.forEach(({ index }, i) => {
    if (names[i]) items[index].name = names[i];
  });
  return { ...x, items };
}
