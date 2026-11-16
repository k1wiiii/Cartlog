import { z } from "zod";
import { parseMoneyToCents } from "../../lib/money";
import { sameLetters } from "./name-memory";

// What we accept back from the AI. AI output is untrusted input: every field
// is checked, and anything unreadable becomes null (shown as "please check"
// in the review screen) instead of being guessed.

const looseMoney = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => {
    if (v === null || v === undefined) return null;
    const text = String(v).trim().replace(/^-/, ""); // sign is given by `kind`
    return parseMoneyToCents(text);
  });

const looseQuantity = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => {
    if (v === null || v === undefined) return null;
    const text = String(v).trim();
    return /^\d{1,5}(\.\d{1,3})?$/.test(text) && Number(text) > 0 ? text : null;
  });

const looseText = (max: number) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => {
      const t = (v ?? "").replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim();
      return t === "" ? null : t.slice(0, max);
    });

const looseDate = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v) => {
    if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) ? v : null;
  });

export const extractionSchema = z.object({
  store_name: looseText(120),
  purchase_date: looseDate,
  currency: z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => (v && /^[A-Za-z]{3}$/.test(v.trim()) ? v.trim().toUpperCase() : null)),
  total: looseMoney,
  // A discount for the whole bill ("$5 off total", a voucher), as a positive
  // amount. Shared across the items in prefill.ts, in exact cents.
  receipt_discount: looseMoney,
  items: z
    .array(
      z.object({
        // The line exactly as printed, e.g. "A BUTTER UNSALTD227G".
        original_text: looseText(200),
        // A clean, human-readable name, e.g. "Unsalted Butter".
        normalized_name: looseText(200),
        // Older field names, still accepted.
        raw_text: looseText(200),
        name: looseText(200),
        quantity: looseQuantity,
        unit_price: looseMoney,
        line_total: looseMoney, // before this item's own discount
        discount: looseMoney, // this item's own discount(s), positive
        kind: z.enum(["item", "discount", "tax", "other"]).catch("item"),
      }),
    )
    .max(200)
    .catch([]),
});

// The two names every item must have: the text exactly as printed, and a
// clean, generic name ("ORG CHRRY TOM 250G" -> "Cherry Tomatoes"). Checked
// per item: an item that breaks this keeps its amounts (so the receipt still
// adds up) but its name is flagged for the person to check, never silently
// saved as the printed text.
export const itemNamesSchema = z.object({
  original_text: z.string().trim().min(1).max(200),
  normalized_name: z.string().trim().min(1).max(200),
});

export type ExtractedItem = {
  rawText: string | null;
  name: string | null;
  quantity: string | null;
  unitPriceCents: number | null;
  lineTotalCents: number | null;
  kind: "item" | "discount" | "tax" | "other";
};

export type Extraction = {
  storeName: string | null;
  purchaseDate: string | null;
  currency: string | null;
  totalCents: number | null;
  // A discount on the whole bill, not on any one item (positive cents).
  // Readers that list such discounts as "discount" lines leave this unset.
  receiptDiscountCents?: number | null;
  items: ExtractedItem[];
  warnings: string[];
  // Values the reader read but isn't confident about, to highlight for
  // checking: "store", "date", "total", "items.<i>.name|quantity|price"
  // (i = index in items). Readers without confidence scores leave it empty.
  uncertain: string[];
};

// Parses the AI's reply (JSON, possibly wrapped in ``` fences) into a safe,
// normalised Extraction, plus warnings for anything that needs checking.
export function parseExtraction(reply: string): Extraction | null {
  const json = reply.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = extractionSchema.safeParse(raw);
  if (!parsed.success) return null;
  const r = parsed.data;

  const items: ExtractedItem[] = [];
  const uncertain: string[] = [];
  for (const i of r.items) {
    const rawText = i.original_text ?? i.raw_text;
    const normalized = i.normalized_name ?? i.name;
    if (i.kind === "item") {
      const names = itemNamesSchema.safeParse({ original_text: rawText, normalized_name: normalized });
      // Missing either name, or the "clean" name is just the printed text:
      // show what we have, flagged for checking.
      if (!names.success || sameLetters(names.data.normalized_name, names.data.original_text)) {
        uncertain.push(`items.${items.length}.name`);
      }
    }
    items.push({
      rawText,
      name: normalized ?? rawText,
      quantity: i.quantity,
      unitPriceCents: i.unit_price,
      lineTotalCents: i.line_total,
      kind: i.kind,
    });
    // An item's own discount becomes a "discount" line right after it, which
    // prefill.ts takes off that item's line (Paid = line total - discount).
    if (i.kind === "item" && i.discount) {
      items.push({
        rawText: null,
        name: "Item discount",
        quantity: null,
        unitPriceCents: null,
        lineTotalCents: i.discount,
        kind: "discount",
      });
    }
  }

  return finishExtraction({
    storeName: r.store_name,
    purchaseDate: r.purchase_date,
    currency: r.currency,
    totalCents: r.total,
    receiptDiscountCents: r.receipt_discount,
    items,
    uncertain,
  });
}

// Shared by every reader: drops empty lines and adds warnings for anything
// that needs checking.
export function finishExtraction(x: Omit<Extraction, "warnings">): Extraction {
  // Also fills in quantities the reader missed (see inferQuantity below).
  // Keep "items.<i>" keys pointing at the right line after dropping empties.
  const kept: ExtractedItem[] = [];
  const newIndex = new Map<number, number>();
  x.items.forEach((item, i) => {
    if (item.name === null && item.lineTotalCents === null) return;
    newIndex.set(i, kept.length);
    kept.push(inferQuantity(item));
  });
  const uncertain = x.uncertain.flatMap((key) => {
    const m = key.match(/^items\.(\d+)\.(\w+)$/);
    if (!m) return [key];
    const j = newIndex.get(Number(m[1]));
    return j === undefined ? [] : [`items.${j}.${m[2]}`];
  });
  const items = kept;
  const r = { store_name: x.storeName, purchase_date: x.purchaseDate, total: x.totalCents };

  const warnings: string[] = [];
  if (!r.store_name) warnings.push("Store name couldn't be read.");
  if (!r.purchase_date) warnings.push("Date couldn't be read.");
  if (r.total === null) warnings.push("Total couldn't be read.");
  if (items.length === 0) warnings.push("No items could be read.");
  const unreadable = items.filter((i) => i.lineTotalCents === null).length;
  if (unreadable > 0) warnings.push(`${unreadable} item price${unreadable === 1 ? "" : "s"} couldn't be read.`);

  // Discounts reduce the total; tax is only added if listed as its own line.
  const receiptDiscount = x.receiptDiscountCents ?? 0;
  if (r.total !== null && items.length > 0 && unreadable === 0) {
    const sum = items.reduce((s, i) => s + (i.kind === "discount" ? -1 : 1) * (i.lineTotalCents ?? 0), 0) - receiptDiscount;
    if (sum !== r.total) {
      const diff = Math.abs(r.total - sum);
      warnings.push(
        `Items add up to ${(sum / 100).toFixed(2)} but the receipt total is ${(r.total / 100).toFixed(2)} ` +
          `(difference ${(diff / 100).toFixed(2)}).`,
      );
    }
  }

  return {
    storeName: x.storeName,
    purchaseDate: x.purchaseDate,
    currency: x.currency,
    totalCents: x.totalCents,
    receiptDiscountCents: x.receiptDiscountCents ?? null,
    items,
    warnings,
    uncertain,
  };
}

// Don't just assume a quantity of 1: work it out from the amounts when the
// reader missed it, in whole cents (no floating point).
//   no quantity, but price each and line total: quantity = line / price
//     (only when it divides exactly, e.g. 6.00 / 2.00 = 3; never for
//     weighed items like 0.456 kg, which don't);
//   a whole quantity and line total, but no price each: price = line / qty.
export function inferQuantity(item: ExtractedItem): ExtractedItem {
  if (item.kind !== "item") return item;
  const { quantity, unitPriceCents: unit, lineTotalCents: line } = item;
  if (quantity === null && unit !== null && line !== null && unit > 0 && line > 0 && line % unit === 0 && line / unit <= 999) {
    return { ...item, quantity: String(line / unit) };
  }
  if (quantity !== null && /^\d{1,3}$/.test(quantity) && Number(quantity) > 1 && unit === null && line !== null && line % Number(quantity) === 0) {
    return { ...item, unitPriceCents: line / Number(quantity) };
  }
  return item;
}
