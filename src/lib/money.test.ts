import { test } from "node:test";
import assert from "node:assert/strict";
import { centsToDecimalString, formatCents, parseMoneyToCents, splitCentsProportionally, toCentsBigInt } from "./money";

test("cents become an exact decimal string", () => {
  assert.equal(centsToDecimalString(1235), "12.35");
  assert.equal(centsToDecimalString(5), "0.05");
  assert.equal(centsToDecimalString(-5), "-0.05");
  assert.equal(centsToDecimalString(-1250), "-12.50");
  assert.equal(centsToDecimalString(0), "0.00");
  assert.equal(centsToDecimalString("299999999997"), "2999999999.97");
  assert.equal(centsToDecimalString(BigInt("299999999999999997")), "2999999999999999.97");
});

test("formatting never goes through floating point", () => {
  assert.equal(formatCents(1235), "$12.35");
  assert.equal(formatCents("30"), "$0.30"); // 0.1 + 0.1 + 0.1, summed as cents
  assert.equal(formatCents(-50), "-$0.50");
  // As a float this would print $3,000,000,000,000,000.00.
  assert.equal(formatCents("299999999999999997"), "$2,999,999,999,999,999.97");
});

test("only whole cents are accepted", () => {
  assert.throws(() => toCentsBigInt(12.5));
  assert.throws(() => toCentsBigInt("12.50"));
  assert.throws(() => toCentsBigInt("1e5"));
  assert.throws(() => toCentsBigInt(Number.MAX_SAFE_INTEGER + 1));
  assert.equal(toCentsBigInt("-42"), BigInt(-42));
});

test("parsing typed amounts is unchanged", () => {
  assert.equal(parseMoneyToCents("12.35"), 1235);
  assert.equal(parseMoneyToCents("0.1"), 10);
  assert.equal(parseMoneyToCents("1.234"), null);
});

test("a discount is split by weight in whole cents that add up exactly", () => {
  // $5 off a $10 / $20 / $30 bill: 0.8333... per $1, rounded by largest remainder.
  const shares = splitCentsProportionally(500, [1000, 2000, 3000]);
  assert.deepEqual(shares, [83, 167, 250]);
  assert.equal(shares.reduce((s, c) => s + c, 0), 500);
  // Leftover cents: equal remainders go to the earlier item.
  assert.deepEqual(splitCentsProportionally(100, [1, 1, 1]), [34, 33, 33]);
  // A zero-weight item (price unknown) gets nothing.
  assert.deepEqual(splitCentsProportionally(10, [0, 500]), [0, 10]);
  // The whole amount: each share equals its weight.
  assert.deepEqual(splitCentsProportionally(675, [500, 175]), [500, 175]);
  // Nothing to split, or nothing to split by.
  assert.deepEqual(splitCentsProportionally(0, [100, 200]), [0, 0]);
  assert.deepEqual(splitCentsProportionally(100, [0, 0]), [0, 0]);
});
