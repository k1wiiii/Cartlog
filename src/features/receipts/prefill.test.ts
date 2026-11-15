import { test } from "node:test";
import assert from "node:assert/strict";
import { prefillFromExtraction } from "./prefill";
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
    { name: "Magnolia Fresh Milk 1L", quantity: "2", price: "3.45" },
    { name: "Songhe Rice 5kg", quantity: "1", price: "11.50" },
    { name: "Banana", quantity: "1.2", price: "2.50" },
  ]);
  assert.ok(r.notes.some((n) => n.includes("Discounts of $1.00")));
  // Only the rice's quantity wasn't printed: a gentle note, not a blocker.
  assert.deepEqual(r.flags, { "r1.quantity": { message: "Not on receipt; assumed 1", required: false } });
});

test("when quantity x price doesn't match the printed line, the printed amount wins", () => {
  const r = prefillFromExtraction(
    extraction({ items: [item({ name: "Grapes", quantity: "0.456", unitPriceCents: 1290, lineTotalCents: 590 })] }),
    "2026-11-15",
  );
  assert.deepEqual(r.rows, [{ name: "Grapes (0.456)", quantity: "1", price: "5.90" }]);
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
  assert.deepEqual(blank.rows, [{ name: "BREAD", quantity: "1", price: "" }]);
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
