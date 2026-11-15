// Money is stored as integer cents (see supabase/migrations/*_purchases.sql).
// These helpers convert between what people type ("12.35") and cents (1235)
// using string arithmetic only, never floating point.

const MONEY_RE = /^\d{1,9}(\.\d{1,2})?$/;

// "12.35" -> 1235, "12" -> 1200, "0.5" -> 50. Returns null if not a valid
// non-negative amount with at most 2 decimal places.
export function parseMoneyToCents(input: string | number): number | null {
  const text = String(input).trim().replace(/^\$/, "").replace(/,/g, "");
  if (!MONEY_RE.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

// 1235 -> "$12.35" (or another currency's symbol).
export function formatCents(cents: number, currency = "SGD", locale = "en-SG") {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
}

// 1235 -> "12.35", for pre-filling input fields.
export function centsToInput(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
