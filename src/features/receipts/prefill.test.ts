import { test } from "node:test";
import assert from "node:assert/strict";
import { KNOWN_NAME_NOTE, prefillFromExtraction } from "./prefill";
import type { Extraction, ExtractedItem } from "./extraction-schema";

const item = (p: Partial<ExtractedItem>): ExtractedItem => ({
  rawText: null, name: null, quantity: null, unitPriceCents: null, lineTotalCents: null, kind: "item", ...p,
});
const extraction = (p: Partial<Extraction>): Extraction => ({
  storeName: "FairPrice", purchaseDate: "2026-11-12", currency: "SGD", totalCents: 2435, items: [], warnings: [], uncertain: [], ...p,
});

test("fills store, date, total and items from the sample receipt", () => {
  const r = prefillFromExtraction(
    extraction({
      items: [
        item({ name: "Magnolia Fresh Milk 1L", quantity: "2", unitPriceCents: 345, lineTotalCents: 690 }),
        item({ name: "Songhe Rice 5kg", lineTotalCents: 1150 }),
        item({ name: "Banana", quantity: "1.2", unitPriceCents: 250, lineTotalCents: 300 }),
        item({ name: "Member Discount", lineTotalCents: 100, kind: "discount" }),
      ],
    }),
    "2026-11-15",
  );
  assert.equal(r.store, "FairPrice");
  assert.equal(r.date, "2026-11-12");
  assert.equal(r.total, "24.35");
  assert.deepEqual(r.rows, [
    { name: "Magnolia Fresh Milk 1L", quantity: "2", price: "3.45", discount: "", receiptText: "Magnolia Fresh Milk 1L" },
    { name: "Songhe Rice 5kg", quantity: "1", price: "11.50", discount: "", receiptText: "Songhe Rice 5kg" },
    // The discount printed under the bananas goes on the bananas.
    { name: "Banana", quantity: "1.2", price: "2.50", discount: "1.00", receiptText: "Banana" },
  ]);
  assert.deepEqual(r.notes, []);
  // Gentle notes only, nothing that blocks saving.
  assert.deepEqual(r.flags, {
    "r1.quantity": { message: "Not on receipt; assumed 1", required: false },
    "r2.discount": { message: "From “Member Discount” on the receipt", required: false },
  });
});

test("when quantity x price doesn't match the printed line, the printed amount wins", () => {
  const r = prefillFromExtraction(
    extraction({ items: [item({ name: "Grapes", quantity: "0.456", unitPriceCents: 1290, lineTotalCents: 590 })] }),
    "2026-11-15",
  );
  assert.deepEqual(r.rows, [{ name: "Grapes (0.456)", quantity: "1", price: "5.90", discount: "" }]);
  assert.equal(r.flags["r0.price"]?.required, true);
});

test("future or missing dates fall back to today; missing values stay blank", () => {
  const future = prefillFromExtraction(extraction({ purchaseDate: "2027-01-01" }), "2026-11-15");
  assert.equal(future.date, "2026-11-15");
  assert.match(future.flags.date?.message ?? "", /2027-01-01/);

  const blank = prefillFromExtraction(
    extraction({ storeName: null, purchaseDate: null, totalCents: null, items: [item({ rawText: "BREAD" })] }),
    "2026-11-15",
  );
  assert.equal(blank.store, "");
  assert.equal(blank.date, "2026-11-15");
  assert.equal(blank.total, "");
  assert.deepEqual(blank.rows, [{ name: "BREAD", quantity: "1", price: "", discount: "", receiptText: "BREAD" }]);
  assert.deepEqual(blank.notes, []);
  // Everything unread must be checked before saving.
  for (const key of ["store", "date", "total", "r0.price"]) assert.equal(blank.flags[key]?.required, true, key);
  assert.equal(blank.flags["r0.name"]?.required, false); // copied from the raw text
  assert.equal(future.flags.date?.required, true);
});

test("always leaves at least one row to fill in, flagged", () => {
  const r = prefillFromExtraction(extraction({ items: [] }), "2026-11-15");
  assert.equal(r.rows.length, 1);
  assert.equal(r.flags["r0.name"]?.required, true);
});

test("row flags follow the form's row keys, skipping discount lines", () => {
  const r = prefillFromExtraction(
    extraction({ items: [item({ name: "Disc", lineTotalCents: 50, kind: "discount" }), item({ name: "Eggs" })] }),
    "2026-11-15",
  );
  assert.equal(r.rows[0].name, "Eggs");
  assert.equal(r.flags["r0.price"]?.required, true);
});

test("values the reader wasn't confident about must be checked", () => {
  const r = prefillFromExtraction(
    extraction({
      uncertain: ["store", "total", "items.1.name", "items.1.price"],
      items: [
        item({ name: "Disc", lineTotalCents: 50, kind: "discount" }),
        item({ name: "Eggs", quantity: "1", lineTotalCents: 395 }),
      ],
    }),
    "2026-11-15",
  );
  for (const key of ["store", "total", "r0.name", "r0.price"]) assert.equal(r.flags[key]?.required, true, key);
  assert.equal(r.flags.date, undefined);
});

test("discounts go on the item printed above them; several add up", () => {
  const r = prefillFromExtraction(
    extraction({
      uncertain: ["items.3.price"],
      items: [
        item({ name: "Milk", quantity: "2", unitPriceCents: 345, lineTotalCents: 690 }),
        item({ name: "Promo", lineTotalCents: 100, kind: "discount" }),
        item({ name: "Member Disc", lineTotalCents: 50, kind: "discount" }),
        item({ name: "Promo", lineTotalCents: 20, kind: "discount" }),
        item({ name: "Bread", lineTotalCents: 280 }),
      ],
    }),
    "2026-11-15",
  );
  assert.deepEqual(r.rows.map((row) => row.discount), ["1.70", ""]);
  // One of them wasn't read confidently, so the discount must be checked.
  assert.equal(r.flags["r0.discount"]?.required, true);
});

test("whole-bill discounts, ones bigger than the item, or before any item stay as a note", () => {
  const r = prefillFromExtraction(
    extraction({
      items: [
        item({ name: "Opening promo", lineTotalCents: 30, kind: "discount" }),
        item({ name: "Bread", lineTotalCents: 280 }),
        item({ name: "$5 Voucher", lineTotalCents: 500, kind: "discount" }),
        item({ name: "Eggs", lineTotalCents: 395 }),
        item({ name: "Promo", lineTotalCents: 400, kind: "discount" }),
        item({ name: "Rounding", lineTotalCents: 2, kind: "discount" }),
      ],
    }),
    "2026-11-15",
  );
  assert.deepEqual(r.rows.map((row) => row.discount), ["", ""]);
  assert.ok(r.notes.some((n) => n.includes("Discounts of $9.32")), r.notes.join());
});

test("names the household saved before replace the reader's names", () => {
  const r = prefillFromExtraction(
    extraction({
      uncertain: ["items.0.name"],
      items: [
        item({ rawText: "MAGNOLIA FR MLK 1L", name: "Magnolia Fr Milk", lineTotalCents: 345 }),
        item({ rawText: "PASAR EGGS 10S", name: "Pasar Eggs", lineTotalCents: 395 }),
      ],
    }),
    "2026-11-15",
    { 0: "Fresh milk" },
  );
  assert.deepEqual(
    r.rows.map((row) => [row.name, row.receiptText]),
    [["Fresh milk", "MAGNOLIA FR MLK 1L"], ["Pasar Eggs", "PASAR EGGS 10S"]],
  );
  // A gentle note, and no "not sure" check: the household chose this name.
  assert.deepEqual(r.flags["r0.name"], { message: KNOWN_NAME_NOTE, required: false });
  assert.equal(r.flags["r1.name"], undefined);
});

test("rows with the quantity added to the name aren't remembered", () => {
  const r = prefillFromExtraction(
    extraction({ items: [item({ rawText: "GRAPES", name: "Grapes", quantity: "0.456", unitPriceCents: 1290, lineTotalCents: 590 })] }),
    "2026-11-15",
  );
  assert.equal(r.rows[0].receiptText, undefined);
});

test("a receipt-wide discount is shared across items by price, so they add up to the total", () => {
  const r = prefillFromExtraction(
    extraction({
      totalCents: 5500,
      receiptDiscountCents: 500, // "$5 OFF TOTAL"
      items: [
        item({ name: "Rice", quantity: "1", unitPriceCents: 1000, lineTotalCents: 1000 }),
        item({ name: "Oil", quantity: "1", unitPriceCents: 2000, lineTotalCents: 2000 }),
        item({ name: "Chicken", quantity: "1", unitPriceCents: 3000, lineTotalCents: 3000 }),
      ],
    }),
    "2026-11-15",
  );
  assert.deepEqual(r.rows.map((row) => row.discount), ["0.83", "1.67", "2.50"]);
  // Paid per item adds up exactly to the receipt total.
  const paid = r.rows.reduce((s, row) => s + Math.round(Number(row.price) * 100) - Math.round(Number(row.discount) * 100), 0);
  assert.equal(paid, 5500);
  assert.equal(r.flags["r0.discount"].message, "Includes $0.83 of the receipt-wide discount");
  assert.match(r.notes[0], /\$5\.00 was shared across the items in proportion to their prices/);
});

test("the receipt-wide share comes on top of an item's own discount", () => {
  const r = prefillFromExtraction(
    extraction({
      totalCents: 300,
      items: [
        item({ name: "Milk", quantity: "1", unitPriceCents: 300, lineTotalCents: 300 }),
        item({ name: "Promo", lineTotalCents: 100, kind: "discount" }),
        item({ name: "Bread", quantity: "1", unitPriceCents: 200, lineTotalCents: 200 }),
        item({ name: "Voucher", lineTotalCents: 100, kind: "discount" }), // bill-wide by name
      ],
    }),
    "2026-11-15",
  );
  // Milk still costs 2.00 after its promo, bread 2.00: the $1 voucher splits 50/50.
  assert.deepEqual(r.rows.map((row) => row.discount), ["1.50", "0.50"]);
  assert.equal(r.flags["r0.discount"].message, "From “Promo” on the receipt, plus $0.50 of the receipt-wide discount");
  assert.equal(r.flags["r1.discount"].message, "Includes $0.50 of the receipt-wide discount");
});
