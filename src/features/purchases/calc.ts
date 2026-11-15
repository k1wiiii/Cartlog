import { parseMoneyToCents } from "../../lib/money";

// Quantities: up to 99999.999 with at most 3 decimals, and more than 0.
const QUANTITY_RE = /^\d{1,5}(\.\d{1,3})?$/;

// "0.5" -> 500 (thousandths). Blank means 1. Returns null if invalid.
export function parseQuantityMilli(input: string): number | null {
  const text = input.trim() === "" ? "1" : input.trim();
  if (!QUANTITY_RE.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, "0"));
  return milli > 0 ? milli : null;
}

// Quantity x unit price, in cents, rounded half up to the nearest cent.
// Uses BigInt so large values never lose precision.
export function lineTotalCents(quantity: string, price: string): number | null {
  const milli = parseQuantityMilli(quantity);
  const cents = price.trim() === "" ? null : parseMoneyToCents(price);
  if (milli === null || cents === null) return null;
  return Number((BigInt(milli) * BigInt(cents) + BigInt(500)) / BigInt(1000));
}

export function sumCents(values: Array<number | null>) {
  return values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
}
