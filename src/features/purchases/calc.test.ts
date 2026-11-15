import { test } from "node:test";
import assert from "node:assert/strict";
import { lineTotalCents, parseQuantityMilli, sumCents } from "./calc";

test("quantities parse to thousandths; blank means 1", () => {
  assert.equal(parseQuantityMilli("2"), 2000);
  assert.equal(parseQuantityMilli("0.5"), 500);
  assert.equal(parseQuantityMilli(""), 1000);
  assert.equal(parseQuantityMilli("0"), null);
  assert.equal(parseQuantityMilli("-1"), null);
  assert.equal(parseQuantityMilli("1.2345"), null);
});

test("line totals are exact and rounded to the cent", () => {
  assert.equal(lineTotalCents("2", "3.45"), 690);
  assert.equal(lineTotalCents("0.5", "17.80"), 890);
  assert.equal(lineTotalCents("3", "0.10"), 30); // no 0.30000000000000004
  assert.equal(lineTotalCents("0.333", "1.00"), 33);
  assert.equal(lineTotalCents("1.5", "0.99"), 149); // 148.5 rounds up
  assert.equal(lineTotalCents("99999.999", "999999999.99") !== null, true);
  assert.equal(lineTotalCents("2", ""), null);
  assert.equal(lineTotalCents("x", "1"), null);
});

test("sums ignore rows that aren't valid yet", () => {
  assert.equal(sumCents([690, null, 890]), 1580);
  assert.equal(sumCents([]), 0);
});
