import { centsToInput, formatCents } from "../../lib/money";
import { lineTotalCents } from "../purchases/calc";
import type { Extraction } from "./extraction-schema";

// Turns what the AI read into starting values for the purchase form, which
// the person then checks and corrects before saving.

export type PrefillRow = { name: string; quantity: string; price: string };

// Fields the scan wasn't sure about, keyed like the form's fields:
// "store", "date", "total", "r<index>.name", "r<index>.quantity", "r<index>.price".
//   required: true  -> highlighted, must be edited or confirmed before saving
//   required: false -> highlighted as a gentle note only
export type FieldFlag = { message: string; required: boolean };
export type FieldFlags = Record<string, FieldFlag>;

export type PurchasePrefill = {
  store: string;
  date: string;
  total: string;
  rows: PrefillRow[];
  flags: FieldFlags;
  notes: string[]; // general notes shown above the form
};

export function prefillFromExtraction(x: Extraction, today: string): PurchasePrefill {
  const notes: string[] = [];
  const flags: FieldFlags = {};
  const must = (key: string, message: string) => (flags[key] = { message, required: true });
  const note = (key: string, message: string) => (flags[key] = { message, required: false });

  // Read, but the reader wasn't confident (Azure confidence scores).
  const unsure = new Set(x.uncertain);
  const NOT_SURE = "Not sure this was read right; please check";

  if (!x.storeName) must("store", "Couldn't read the store name");
  else if (unsure.has("store")) must("store", NOT_SURE);

  let date = today;
  if (x.purchaseDate && x.purchaseDate >= "2000-01-01" && x.purchaseDate <= today) {
    date = x.purchaseDate;
    if (unsure.has("date")) must("date", NOT_SURE);
  } else if (x.purchaseDate) {
    must("date", `Receipt date (${x.purchaseDate}) looks wrong; set to today`);
  } else {
    must("date", "Couldn't read the date; set to today");
  }

  if (x.totalCents === null) must("total", "Couldn't read the total");
  else if (unsure.has("total")) must("total", NOT_SURE);

  const rows: PrefillRow[] = [];
  let discountCents = 0;

  for (const [index, item] of x.items.entries()) {
    if (item.kind === "discount") {
      // The form has no negative lines. The receipt total already includes
      // discounts, so the difference shows up in the total check instead.
      discountCents += item.lineTotalCents ?? 0;
      continue;
    }

    const key = `r${rows.length}`;
    const name = item.name ?? item.rawText ?? "";
    const qty = item.quantity;
    const unit = item.unitPriceCents === null ? null : centsToInput(item.unitPriceCents);
    const line = item.lineTotalCents;

    if (!name) must(`${key}.name`, "Couldn't read the item name");
    else if (!item.name) note(`${key}.name`, "Copied as printed");

    if (qty && unit !== null && (line === null || lineTotalCents(qty, unit) === line)) {
      // Quantity x price matches the printed line: keep both.
      rows.push({ name, quantity: qty, price: unit });
      if (line === null) note(`${key}.price`, "Line total not read; check quantity × price");
    } else if (line !== null) {
      // Use the printed line total as the price for 1, so the amount is exact.
      const keepQty = qty && qty !== "1" ? ` (${qty})` : "";
      rows.push({ name: `${name}${keepQty}`.slice(0, 200), quantity: "1", price: centsToInput(line) });
      if (keepQty) must(`${key}.price`, `Quantity × price didn't match; using the printed ${centsToInput(line)}`);
      else if (!qty) note(`${key}.quantity`, "Not on receipt; assumed 1");
    } else {
      rows.push({ name, quantity: qty ?? "1", price: unit ?? "" });
      if (unit === null) must(`${key}.price`, "Couldn't read the price");
      else note(`${key}.price`, "Line total not read; check the price");
      if (!qty) note(`${key}.quantity`, "Not on receipt; assumed 1");
    }

    // Values that were read but not confidently. Never weaken a stronger flag.
    const row = rows[rows.length - 1];
    const flagUnsure = (field: "name" | "quantity" | "price") => {
      if (unsure.has(`items.${index}.${field}`) && !flags[`${key}.${field}`]?.required) must(`${key}.${field}`, NOT_SURE);
    };
    if (row.name) flagUnsure("name");
    if (row.price) flagUnsure("price");
    if (row.quantity !== "1" || qty === "1") flagUnsure("quantity");
  }

  if (rows.length === 0) {
    rows.push({ name: "", quantity: "1", price: "" });
    must("r0.name", "No items could be read; add them here");
  }

  if (discountCents > 0) {
    notes.push(
      `Discounts of ${formatCents(discountCents, x.currency ?? "SGD")} aren't listed as items. ` +
        "The receipt total already includes them.",
    );
  }

  return {
    store: x.storeName ?? "",
    date,
    total: x.totalCents === null ? "" : centsToInput(x.totalCents),
    rows,
    flags,
    notes,
  };
}
