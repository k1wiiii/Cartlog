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

// Whole cents as a BigInt, from a number, a BigInt or a string of digits
// (e.g. "299999999997" from a report). Throws on anything else, including
// a non-integer number: money must already be whole cents.
export function toCentsBigInt(cents: number | bigint | string): bigint {
  if (typeof cents === "bigint") return cents;
  if (typeof cents === "number") {
    if (!Number.isSafeInteger(cents)) throw new RangeError(`Not a whole number of cents: ${cents}`);
    return BigInt(cents);
  }
  if (!/^-?\d{1,30}$/.test(cents)) throw new RangeError(`Not a whole number of cents: ${cents}`);
  return BigInt(cents);
}

// 1235 -> "12.35", -5 -> "-0.05": exact, by integer division (no floats).
export function centsToDecimalString(cents: number | bigint | string): string {
  const value = toCentsBigInt(cents);
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const whole = abs / BigInt(100);
  const fraction = String(abs % BigInt(100)).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

// 1235 -> "$12.35" (or another currency's symbol). Intl formats the exact
// decimal STRING, so amounts are never divided as floating point numbers and
// stay exact even beyond Number's safe range.
export function formatCents(cents: number | bigint | string, currency = "SGD", locale = "en-SG") {
  const exact = centsToDecimalString(cents);
  // Intl.NumberFormat accepts decimal strings and formats them exactly.
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    exact as unknown as number,
  );
}

// 1235 -> "12.35", for pre-filling input fields.
export function centsToInput(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const ZERO = BigInt(0);
const ONE = BigInt(1);

/**
 * Splits `amount` cents across items in proportion to `weights` (cents),
 * exactly: the shares are whole cents and always add up to `amount`
 * (largest-remainder method, BigInt maths, no floating point). Leftover
 * cents go to the largest remainders, ties to the earlier item.
 * Each share is at most its weight when amount <= sum of weights.
 * Returns all zeros if there's nothing to split by.
 */
export function splitCentsProportionally(amount: number, weights: number[]): number[] {
  const total = weights.reduce((s, w) => s + BigInt(Math.max(0, w)), ZERO);
  if (amount <= 0 || total === ZERO) return weights.map(() => 0);
  const a = BigInt(amount);
  const parts = weights.map((w, index) => {
    const weighted = a * BigInt(Math.max(0, w));
    return { index, share: weighted / total, remainder: weighted % total };
  });
  let left = a - parts.reduce((s, p) => s + p.share, ZERO);
  for (const p of [...parts].sort((x, y) => (y.remainder > x.remainder ? 1 : y.remainder < x.remainder ? -1 : x.index - y.index))) {
    if (left === ZERO) break;
    if (p.remainder === ZERO) continue;
    p.share += ONE;
    left -= ONE;
  }
  return parts.map((p) => Number(p.share));
}
