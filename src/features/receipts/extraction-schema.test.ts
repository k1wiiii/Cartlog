import { test } from "node:test";
import assert from "node:assert/strict";
import { parseExtraction } from "./extraction-schema";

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
