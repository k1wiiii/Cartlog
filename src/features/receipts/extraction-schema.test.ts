import { test } from "node:test";
import assert from "node:assert/strict";
import { inferQuantity, itemNamesSchema, parseExtraction, type ExtractedItem } from "./extraction-schema";

const reply = (obj: unknown, fenced = false) => (fenced ? "```json\n" + JSON.stringify(obj) + "\n```" : JSON.stringify(obj));

test("parses a clean reply into cents and readable names", () => {
  const r = parseExtraction(
    reply({
      store_name: "FairPrice Xtra",
      purchase_date: "2026-11-14",
      currency: "sgd",
      total: 15.8,
      items: [
        { raw_text: "MAGNOLIA FR MILK 1L", name: "Magnolia Fresh Milk 1L", quantity: 2, unit_price: "3.45", line_total: "6.90" },
        { raw_text: "SONGHE RICE 5KG", name: "Songhe Rice 5kg", quantity: null, unit_price: null, line_total: 8.9 },
      ],
    }, true),
  );
  assert.ok(r);
  assert.equal(r.storeName, "FairPrice Xtra");
  assert.equal(r.currency, "SGD");
  assert.equal(r.totalCents, 1580);
  assert.deepEqual(r.items[0], {
    rawText: "MAGNOLIA FR MILK 1L", name: "Magnolia Fresh Milk 1L", quantity: "2",
    unitPriceCents: 345, lineTotalCents: 690, kind: "item",
  });
  assert.deepEqual(r.warnings, []);
});

test("unreadable values stay empty and are flagged, never guessed", () => {
  const r = parseExtraction(reply({ store_name: "", purchase_date: "14/11/2026", total: "abc", items: [{ raw_text: "BREAD", line_total: null }] }));
  assert.ok(r);
  assert.equal(r.storeName, null);
  assert.equal(r.purchaseDate, null);
  assert.equal(r.totalCents, null);
  assert.equal(r.items[0].name, "BREAD");
  assert.ok(r.warnings.some((w) => w.includes("Store")));
  assert.ok(r.warnings.some((w) => w.includes("Date")));
  assert.ok(r.warnings.some((w) => w.includes("Total")));
  assert.ok(r.warnings.some((w) => w.includes("price")));
});

test("discounts are subtracted once and mismatches are flagged", () => {
  const ok = parseExtraction(reply({
    store_name: "A", purchase_date: "2026-11-14", total: "9.00",
    items: [{ name: "Eggs", line_total: "10.00" }, { name: "Member discount", line_total: "-1.00", kind: "discount" }],
  }));
  assert.deepEqual(ok?.warnings, []);
  assert.equal(ok?.items[1].lineTotalCents, 100); // stored positive, kind says discount

  const off = parseExtraction(reply({ store_name: "A", purchase_date: "2026-11-14", total: "12.00", items: [{ name: "Eggs", line_total: "10.00" }] }));
  assert.ok(off?.warnings.some((w) => w.includes("difference 2.00")));
});

test("impossible dates, bad quantities and odd kinds are cleaned up", () => {
  const r = parseExtraction(reply({
    store_name: "A", purchase_date: "2026-02-30", total: 1,
    items: [{ name: "X", quantity: -3, line_total: 1, kind: "mystery" }],
  }));
  assert.equal(r?.purchaseDate, null);
  assert.equal(r?.items[0].quantity, null);
  assert.equal(r?.items[0].kind, "item");
});

test("non-JSON or malformed replies return null", () => {
  assert.equal(parseExtraction("Sorry, I can't read this image."), null);
  assert.equal(parseExtraction(reply(["not", "an", "object"])), null);
});

test("reads original_text / normalized_name, item discounts and a receipt-wide discount", () => {
  const r = parseExtraction(
    reply({
      store_name: "FairPrice",
      purchase_date: "2026-11-14",
      currency: "SGD",
      total: 9.4,
      receipt_discount: "-1.00",
      items: [
        { original_text: "A BUTTER UNSALTD227G", normalized_name: "Unsalted Butter", quantity: 1, unit_price: 5.2, line_total: 5.2, discount: 0.8, kind: "item" },
        { original_text: "PASAR EGGS 10S", normalized_name: null, unit_price: 2.0, line_total: 6.0, kind: "item" },
      ],
    }),
  );
  assert.ok(r);
  assert.equal(r.receiptDiscountCents, 100);
  assert.deepEqual(r.items, [
    { rawText: "A BUTTER UNSALTD227G", name: "Unsalted Butter", quantity: "1", unitPriceCents: 520, lineTotalCents: 520, kind: "item" },
    // The item's own discount becomes the discount line right under it.
    { rawText: null, name: "Item discount", quantity: null, unitPriceCents: null, lineTotalCents: 80, kind: "discount" },
    // No count printed: 6.00 / 2.00 = 3, not an assumed 1. No clean name: the printed text.
    { rawText: "PASAR EGGS 10S", name: "PASAR EGGS 10S", quantity: "3", unitPriceCents: 200, lineTotalCents: 600, kind: "item" },
  ]);
  // 5.20 - 0.80 + 6.00 - 1.00 = 9.40: adds up, so no warning.
  assert.deepEqual(r.warnings, []);
});

test("quantities are worked out from the amounts only when they divide exactly", () => {
  const base: ExtractedItem = { rawText: null, name: "x", quantity: null, unitPriceCents: null, lineTotalCents: null, kind: "item" };
  assert.equal(inferQuantity({ ...base, unitPriceCents: 200, lineTotalCents: 600 }).quantity, "3");
  // Weighed: 5.88 / 12.90 isn't whole, so leave it for the person to check.
  assert.equal(inferQuantity({ ...base, unitPriceCents: 1290, lineTotalCents: 588 }).quantity, null);
  // "3 @" with only the line total: price each = 6.00 / 3.
  assert.equal(inferQuantity({ ...base, quantity: "3", lineTotalCents: 600 }).unitPriceCents, 200);
  assert.equal(inferQuantity({ ...base, quantity: "3", lineTotalCents: 500 }).unitPriceCents, null);
  // Discount lines are never touched.
  const d = { ...base, kind: "discount" as const, unitPriceCents: 100, lineTotalCents: 300 };
  assert.deepEqual(inferQuantity(d), d);
});

test("each item needs both names; a missing or raw-copy name is flagged, never silently kept", () => {
  const r = parseExtraction(
    reply({
      store_name: "FairPrice",
      purchase_date: "2026-11-14",
      total: 12,
      items: [
        { original_text: "ORG CHRRY TOM 250G", normalized_name: "Cherry Tomatoes", line_total: 4, kind: "item" },
        { original_text: "PASAR EGGS 10S", normalized_name: null, line_total: 3, discount: 1, kind: "item" },
        { original_text: "A BUTTER UNSALTD227G", normalized_name: "A Butter Unsaltd227g", line_total: 5, kind: "item" },
        { normalized_name: "Bread", line_total: 1, kind: "item" },
      ],
    }),
  );
  assert.ok(r);
  assert.deepEqual(r.items.map((i) => i.name), ["Cherry Tomatoes", "PASAR EGGS 10S", "Item discount", "A Butter Unsaltd227g", "Bread"]);
  // Index 2 is the eggs' discount line, so the butter is item 3 and the bread item 4.
  assert.deepEqual(r.uncertain, ["items.1.name", "items.3.name", "items.4.name"]);
  assert.equal(itemNamesSchema.safeParse({ original_text: "X", normalized_name: "" }).success, false);
});
