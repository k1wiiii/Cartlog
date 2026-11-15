import { test } from "node:test";
import assert from "node:assert/strict";
import { applyTidyNames, linesToTidy, parseTidyReply } from "./tidy-names";
import type { Extraction, ExtractedItem } from "./extraction-schema";

const item = (p: Partial<ExtractedItem>): ExtractedItem => ({
  rawText: null, name: null, quantity: null, unitPriceCents: null, lineTotalCents: null, kind: "item", ...p,
});
const scan: Extraction = {
  storeName: "FairPrice", purchaseDate: "2026-11-14", currency: "SGD", totalCents: 640, warnings: [], uncertain: [],
  items: [
    item({ rawText: "A BUTTER UNSALTD227G", name: "A BUTTER UNSALTD227G", lineTotalCents: 520 }),
    item({ rawText: "PROMO", name: "PROMO", lineTotalCents: 100, kind: "discount" }),
    item({ rawText: "MAGNOLIA FR MLK 1L", name: "MAGNOLIA FR MLK 1L", lineTotalCents: 220 }),
  ],
};

test("only item lines are sent, by their printed text", () => {
  assert.deepEqual(linesToTidy(scan), [
    { index: 0, text: "A BUTTER UNSALTD227G" },
    { index: 2, text: "MAGNOLIA FR MLK 1L" },
  ]);
});

test("tidied names replace the names but keep the printed text and amounts", () => {
  const lines = linesToTidy(scan);
  const x = applyTidyNames(scan, lines, ["Unsalted Butter", "Magnolia Fresh Milk 1L"]);
  assert.deepEqual(x.items.map((i) => i.name), ["Unsalted Butter", "PROMO", "Magnolia Fresh Milk 1L"]);
  assert.equal(x.items[0].rawText, "A BUTTER UNSALTD227G"); // name memory still matches
  assert.equal(x.items[0].lineTotalCents, 520);
  assert.equal(scan.items[0].name, "A BUTTER UNSALTD227G"); // the original isn't changed
  // A blank answer keeps Azure's name.
  assert.equal(applyTidyNames(scan, lines, ["", "Milk"]).items[0].name, "A BUTTER UNSALTD227G");
});

test("the reply must have one name per line, or it's ignored", () => {
  assert.deepEqual(parseTidyReply('{"names": ["Unsalted Butter", "Milk"]}', 2), ["Unsalted Butter", "Milk"]);
  assert.deepEqual(parseTidyReply('<think>hmm</think>\n```json\n["A", "B"]\n```', 2), ["A", "B"]);
  assert.deepEqual(parseTidyReply('{"names": ["  Un\\nsalted   Butter ", 7]}', 2), ["Un salted Butter", ""]);
  assert.equal(parseTidyReply('{"names": ["only one"]}', 2), null); // lines would shift
  assert.equal(parseTidyReply("Sure! Here are the names", 2), null);
  assert.equal(parseTidyReply('{"names": "nope"}', 1), null);
});
