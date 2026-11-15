import { test } from "node:test";
import assert from "node:assert/strict";
import { centsToDecimalString, formatCents, parseMoneyToCents, toCentsBigInt } from "./money";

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
