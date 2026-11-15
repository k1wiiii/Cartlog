import { centsToInput, formatCents, splitCentsProportionally } from "../../lib/money";
import { lineTotalCents } from "../purchases/calc";
import type { Extraction } from "./extraction-schema";

// Turns what the AI read into starting values for the purchase form, which
// the person then checks and corrects before saving.

// receiptText: the item as printed, sent back on save so the household
// remembers the name chosen for it (see name-memory.ts).
export type PrefillRow = { name: string; quantity: string; price: string; discount: string; receiptText?: string };

// Fields the scan wasn't sure about, keyed like the form's fields:
// "store", "date", "total", "r<index>.name|quantity|price|discount".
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

// Discount lines that are for the whole bill, not the item printed above them.
const BILL_WIDE = /voucher|v\/chr|coupon|link ?points?|rounding|\bbill\b|sub-?total|\btotal\b|cdc|cash/i;

export const KNOWN_NAME_NOTE = "Name from your earlier scans";

// knownNames: names the household saved before for the same printed text,
// by item index (from the scan action).
export function prefillFromExtraction(
  x: Extraction,
  today: string,
  knownNames: Record<number, string> = {},
): PurchasePrefill {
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
  const rowDiscounts: number[] = []; // cents, per row
  const discountSources: string[][] = []; // the receipt lines each row's discount came from
  let billDiscountCents = 0; // discounts not on any item (vouchers, rounding...)

  for (const [index, item] of x.items.entries()) {
    if (item.kind === "discount") {
      // Receipts print an item's discount on the line(s) right under it.
      const cents = item.lineTotalCents ?? 0;
      const label = item.name ?? item.rawText ?? "Discount";
      const last = rows.length - 1;
      const lastLine = last >= 0 ? lineTotalCents(rows[last].quantity, rows[last].price) : null;
      if (
        cents > 0 &&
        lastLine !== null &&
        !BILL_WIDE.test(label) &&
        rowDiscounts[last] + cents <= lastLine
      ) {
        rowDiscounts[last] += cents;
        discountSources[last].push(label);
        if (unsure.has(`items.${index}.price`)) must(`r${last}.discount`, NOT_SURE);
      } else {
        billDiscountCents += cents;
      }
      continue;
    }
    rowDiscounts.push(0);
    discountSources.push([]);

    const key = `r${rows.length}`;
    const known = knownNames[index];
    const name = known ?? item.name ?? item.rawText ?? "";
    const printed = item.rawText ?? item.name ?? undefined;
    const qty = item.quantity;
    const unit = item.unitPriceCents === null ? null : centsToInput(item.unitPriceCents);
    const line = item.lineTotalCents;

    let addedQuantity = false; // the quantity was added to the name (see below)
    if (known) note(`${key}.name`, KNOWN_NAME_NOTE);
    else if (!name) must(`${key}.name`, "Couldn't read the item name");
    else if (!item.name) note(`${key}.name`, "Copied as printed");

    if (qty && unit !== null && (line === null || lineTotalCents(qty, unit) === line)) {
      // Quantity x price matches the printed line: keep both.
      rows.push({ name, quantity: qty, price: unit, discount: "" });
      if (line === null) note(`${key}.price`, "Line total not read; check quantity × price");
    } else if (line !== null) {
      // Use the printed line total as the price for 1, so the amount is exact.
      const keepQty = qty && qty !== "1" ? ` (${qty})` : "";
      addedQuantity = keepQty !== "";
      rows.push({ name: `${name}${keepQty}`.slice(0, 200), quantity: "1", price: centsToInput(line), discount: "" });
      if (keepQty) must(`${key}.price`, `Quantity × price didn't match; using the printed ${centsToInput(line)}`);
      else if (!qty) note(`${key}.quantity`, "Not on receipt; assumed 1");
    } else {
      rows.push({ name, quantity: qty ?? "1", price: unit ?? "", discount: "" });
      if (unit === null) must(`${key}.price`, "Couldn't read the price");
      else note(`${key}.price`, "Line total not read; check the price");
      if (!qty) note(`${key}.quantity`, "Not on receipt; assumed 1");
    }

    // Values that were read but not confidently. Never weaken a stronger flag.
    const row = rows[rows.length - 1];
    // Remember names only for rows named after the receipt line itself (not
    // ones with the quantity added to the name).
    if (printed && !addedQuantity) row.receiptText = printed;
    const flagUnsure = (field: "name" | "quantity" | "price") => {
      if (unsure.has(`items.${index}.${field}`) && !flags[`${key}.${field}`]?.required) must(`${key}.${field}`, NOT_SURE);
    };
    if (row.name && !known) flagUnsure("name");
    if (row.price) flagUnsure("price");
    if (row.quantity !== "1" || qty === "1") flagUnsure("quantity");
  }

  if (rows.length === 0) {
    rows.push({ name: "", quantity: "1", price: "", discount: "" });
    must("r0.name", "No items could be read; add them here");
  }

  // Discounts for the whole bill ("$5 off total", vouchers, rounding): share
  // them across the items in proportion to what each still costs, in exact
  // cents, so the items add up to the receipt total. Only when they fit; a
  // discount bigger than the items means something was misread, so it stays
  // a note for the person to sort out.
  const currency = x.currency ?? "SGD";
  const wholeBill = billDiscountCents + (x.receiptDiscountCents ?? 0);
  const billShares = rows.map(() => 0);
  if (wholeBill > 0) {
    const room = rows.map((row, i) => {
      const line = lineTotalCents(row.quantity, row.price);
      return line === null ? 0 : Math.max(0, line - (rowDiscounts[i] ?? 0));
    });
    if (wholeBill <= room.reduce((s, c) => s + c, 0)) {
      splitCentsProportionally(wholeBill, room).forEach((share, i) => {
        billShares[i] = share;
        rowDiscounts[i] = (rowDiscounts[i] ?? 0) + share;
      });
      notes.push(
        `The receipt-wide discount of ${formatCents(wholeBill, currency)} was shared across the items in proportion to their ` +
          "prices, so the items add up to the receipt total.",
      );
    } else {
      notes.push(
        `Discounts of ${formatCents(wholeBill, currency)} aren't on any item (e.g. vouchers). ` +
          "The receipt total already includes them. You can add them to an item's discount.",
      );
    }
  }

  rows.forEach((row, i) => {
    const cents = rowDiscounts[i] ?? 0;
    if (cents === 0) return;
    row.discount = centsToInput(cents);
    if (flags[`r${i}.discount`]) return;
    const from = discountSources[i];
    const parts: string[] = [];
    if (from.length === 1) parts.push(`From “${from[0]}” on the receipt`);
    else if (from.length > 1) parts.push(`From ${from.length} discount lines on the receipt`);
    if (billShares[i] > 0) parts.push(`${parts.length ? "plus" : "Includes"} ${formatCents(billShares[i], currency)} of the receipt-wide discount`);
    note(`r${i}.discount`, parts.join(", "));
  });

  return {
    store: x.storeName ?? "",
    date,
    total: x.totalCents === null ? "" : centsToInput(x.totalCents),
    rows,
    flags,
    notes,
  };
}
