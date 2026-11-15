// The household's memory of item names: "text as printed" -> "name we use".
// This file is the pure part (no database), so it can be tested and shared.

/**
 * Turns an item's text as printed into the key the memory is stored under,
 * so the same product matches even if the reader picked up slightly
 * different surrounding text:
 *   "Magnolia Fr Mlk 1L   2 @ 3.45   6.90"  ->  "MAGNOLIA FR MLK 1L"
 * Returns null when there's nothing useful left (too short or no letters).
 */
export function receiptTextKey(printed: string | null | undefined): string | null {
  if (!printed) return null;
  const key = printed
    .toUpperCase()
    .replace(/\b\d+\s*[@X]\s*/g, " ") // quantities: "2 @", "3X"
    .replace(/@\s*\$?[\d.]+(\s*\/\s*\p{L}+)?/gu, " ") // unit prices: "@ 12.90/KG"
    .replace(/[-$]*\d+\.\d{2}(?!\d)/g, " ") // amounts: "6.90", "-1.00", "$3.45"
    .replace(/[^\p{L}\p{N}%&+./' -]/gu, " ") // odd symbols
    .replace(/\s+/g, " ")
    .replace(/^[\s.\-/]+|[\s.\-/]+$/g, "")
    .slice(0, 200)
    .trim();
  return key.length >= 2 && /\p{L}/u.test(key) ? key : null;
}
