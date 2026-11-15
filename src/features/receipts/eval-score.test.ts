import { test } from "node:test";
import assert from "node:assert/strict";
import { nameSimilarity, scoreReceipt, type ExpectedReceipt } from "./eval-score";
import type { Extraction, ExtractedItem } from "./extraction-schema";

const expected: ExpectedReceipt = {
  store: "FairPrice Finest",
  date: "2026-11-12",
  total: "24.35",
  items: [
    { name: "Magnolia Fresh Milk 1L", total: "6.90" },
    { name: "Songhe Rice 5kg", total: "11.50" },
    { name: "Pasar Eggs 10s", total: "3.95" },
    { name: "Banana Cavendish", total: "3.00" },
    { name: "Member discount", total: "1.00", discount: true },
  ],
};

const item = (name: string, cents: number | null, kind: ExtractedItem["kind"] = "item"): ExtractedItem => ({
  rawText: null, name, quantity: null, unitPriceCents: null, lineTotalCents: cents, kind,
});
const reading = (p: Partial<Extraction>): Extraction => ({
  storeName: "FAIRPRICE FINEST", purchaseDate: "2026-11-12", currency: "SGD", totalCents: 2435, warnings: [], uncertain: [],
  items: [
    item("Magnolia Fresh Milk 1L", 690), item("Songhe Rice 5KG", 1150), item("Pasar Eggs 10S", 395),
    item("Banana Cavendish", 300), item("Member Disc", 100, "discount"),
  ],
  ...p,
});

test("name similarity tolerates case, abbreviations and punctuation", () => {
  assert.equal(nameSimilarity("Songhe Rice 5kg", "SONGHE RICE 5KG"), 1);
  assert.ok(nameSimilarity("Magnolia Fresh Milk 1L", "MAGNOLIA FR MILK 1L") > 0.7);
  assert.ok(nameSimilarity("Pasar Eggs", "Banana Cavendish") < 0.3);
});

test("a perfect reading scores 100", () => {
  const s = scoreReceipt(expected, reading({}));
  assert.equal(s.score, 100);
  assert.equal(s.itemsCorrect, 5);
  assert.deepEqual(s.extraItems, []);
});

test("wrong prices, missing items and invented items lose points", () => {
  const s = scoreReceipt(expected, reading({
    totalCents: 2400,
    items: [item("Magnolia Fresh Milk 1L", 690), item("Songhe Rice 5kg", 1500), item("Banana Cavendish", 300), item("Free gift", 0)],
  }));
  assert.equal(s.totalOk, false);
  assert.equal(s.items[1].priceOk, false);
  assert.equal(s.items[1].nameOk, true);
  assert.equal(s.items[2].got, null); // eggs missing
  assert.equal(s.items[4].got, null); // discount missing
  assert.deepEqual(s.extraItems, ["Free gift"]);
  assert.ok(s.score < 70);
});

test("a store name with the branch added still counts", () => {
  assert.equal(scoreReceipt(expected, reading({ storeName: "FAIRPRICE FINEST Bukit Timah Plaza" })).storeOk, true);
  assert.equal(scoreReceipt(expected, reading({ storeName: "Cold Storage" })).storeOk, false);
});

test("a failed reading scores 0", () => {
  const s = scoreReceipt(expected, null);
  assert.equal(s.score, 0);
  assert.equal(s.itemsFound, 0);
});
