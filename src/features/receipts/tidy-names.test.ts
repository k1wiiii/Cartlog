import { test } from "node:test";
import assert from "node:assert/strict";
import { applyTidyNames, flagUntidiedNames, linesToTidy, parseTidyReply, TIDY_PROMPT } from "./tidy-names";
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
  const two = ["A BUTTER UNSALTD227G", "MAGNOLIA FR MLK 1L"];
  assert.deepEqual(parseTidyReply('{"names": ["Unsalted Butter", "Milk"]}', two), ["Unsalted Butter", "Milk"]);
  assert.deepEqual(parseTidyReply('<think>hmm</think>\n```json\n["A", "B"]\n```', two), ["A", "B"]);
  assert.deepEqual(parseTidyReply('{"names": ["  Un\\nsalted   Butter ", 7]}', two), ["Un salted Butter", ""]);
  assert.equal(parseTidyReply('{"names": ["only one"]}', two), null); // lines would shift
  assert.equal(parseTidyReply("Sure! Here are the names", two), null);
  assert.equal(parseTidyReply('{"names": "nope"}', ["X"]), null);
});

test("the new reply pairs each original_text with its normalized_name, checked line by line", () => {
  const lines = ["ORG CHRRY TOM 250G", "PSR FSH EGGS (M) 30S"];
  const reply = JSON.stringify({
    items: [
      { original_text: "ORG CHRRY TOM 250G", normalized_name: "Cherry Tomatoes" },
      { original_text: "psr fsh eggs m 30s", normalized_name: "Eggs" }, // case/punctuation differ: still the same line
    ],
  });
  assert.deepEqual(parseTidyReply(reply, lines), ["Cherry Tomatoes", "Eggs"]);
  // A shifted or invented line keeps Azure's name for that line only.
  const shifted = JSON.stringify({
    items: [
      { original_text: "ORG CHRRY TOM 250G", normalized_name: "Cherry Tomatoes" },
      { original_text: "SOMETHING ELSE", normalized_name: "Bread" },
    ],
  });
  assert.deepEqual(parseTidyReply(shifted, lines), ["Cherry Tomatoes", ""]);
  assert.deepEqual(parseTidyReply('{"items": [{"original_text": "ORG CHRRY TOM 250G"}, null]}', lines), ["", ""]);
});

test("names that are still the printed text are flagged for checking", () => {
  const tidied = applyTidyNames(scan, linesToTidy(scan), ["Unsalted Butter", ""]); // milk wasn't tidied
  assert.deepEqual(flagUntidiedNames(tidied).uncertain, ["items.2.name"]);
  assert.deepEqual(flagUntidiedNames(scan).uncertain, ["items.0.name", "items.2.name"]); // tidy-up failed or off
});

test("both prompts carry the grocery-expert naming rules", () => {
  assert.match(TIDY_PROMPT, /You are a grocery data expert/);
  assert.match(TIDY_PROMPT, /'ORG CHRRY TOM 250G' to 'Cherry Tomatoes'/);
  assert.match(TIDY_PROMPT, /"original_text": string, "normalized_name": string/);
});
