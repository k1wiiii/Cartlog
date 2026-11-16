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

// What the items add up to, as the person would type it in the Total box:
// each line's quantity x price minus its own discount, summed in integer
// cents (so 0.10 + 0.20 is exactly "0.30", never 0.30000000000000004).
// Null when no line has a price yet. Lines with an unreadable amount are
// left out, like the form's "Expected total".
export function itemsTotalCents(rows: Array<{ quantity: string; price: string; discount?: string }>): number | null {
  let priced = false;
  let total = 0;
  for (const r of rows) {
    const line = lineTotalCents(r.quantity, r.price);
    if (line === null) continue;
    priced = true;
    const discount = !r.discount || r.discount.trim() === "" ? 0 : (parseMoneyToCents(r.discount) ?? 0);
    total += line - Math.min(line, discount);
  }
  return priced ? total : null;
}

// The form's fields top to bottom, as keys ("store", "r0.price", ...), so
// "the first field with a problem" means the first one on screen.
export function fieldsInScreenOrder(rowKeys: string[]): string[] {
  return ["store", "date", "total", "items", ...rowKeys.flatMap((k) => ["name", "quantity", "price", "discount"].map((f) => `${k}.${f}`))];
}
