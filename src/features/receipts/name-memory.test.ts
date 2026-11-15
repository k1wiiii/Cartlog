import { test } from "node:test";
import assert from "node:assert/strict";
import { receiptTextKey } from "./name-memory";

test("the key ignores case, spacing, quantities and amounts", () => {
  const key = "MAGNOLIA FR MLK 1L";
  for (const printed of [
    "MAGNOLIA FR MLK 1L",
    "Magnolia  Fr Mlk 1L",
    "MAGNOLIA FR MLK 1L   2 @ 3.45   6.90",
    "MAGNOLIA FR MLK 1L 2X 6.90",
    "MAGNOLIA FR MLK 1L $6.90",
    " MAGNOLIA FR MLK 1L * ",
  ]) {
    assert.equal(receiptTextKey(printed), key, printed);
  }
});

test("keeps sizes and weights that are part of the name", () => {
  assert.equal(receiptTextKey("SONGHE RICE 5KG"), "SONGHE RICE 5KG");
  assert.equal(receiptTextKey("GRAPES 0.456KG @ 12.90/KG 5.88"), "GRAPES 0.456KG");
  assert.equal(receiptTextKey("COKE ZERO 1.5L"), "COKE ZERO 1.5L");
});

test("nothing useful left gives null", () => {
  for (const printed of [null, undefined, "", "  ", "6.90", "-1.00", "2 @ 3.45", "X", "123"]) {
    assert.equal(receiptTextKey(printed), null, String(printed));
  }
});
