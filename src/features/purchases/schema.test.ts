import { test } from "node:test";
import assert from "node:assert/strict";
import { createPurchaseSchema, todayIn } from "./schema";
import { parseMoneyToCents, centsToInput } from "../../lib/money";

const schema = createPurchaseSchema({ today: "2026-11-18" });
const KEY = "33333333-3333-4333-8333-333333333333";

const valid = () => ({
  clientRequestId: KEY,
  store: "  FairPrice   Xtra ",
  date: "2026-11-17",
  total: "12.35",
  items: [
    { name: "Milk", quantity: "2", unitPrice: "3.45", lineTotal: "6.90" },
    { name: "Bread", lineTotal: 5.45 },
  ],
});

const errorsOf = (data: unknown) => {
  const r = schema.safeParse(data);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

test("money converts to exact integer cents without floating point", () => {
  assert.equal(parseMoneyToCents("12.35"), 1235);
  assert.equal(parseMoneyToCents("0.1"), 10);
  assert.equal(parseMoneyToCents("$1,234.5"), 123450);
  assert.equal(parseMoneyToCents(0.3), 30);
  assert.equal(parseMoneyToCents("0.30000000000000004"), null);
  assert.equal(parseMoneyToCents("-1"), null);
  assert.equal(parseMoneyToCents("1.234"), null);
  assert.equal(parseMoneyToCents("abc"), null);
  assert.equal(centsToInput(1235), "12.35");
  assert.equal(centsToInput(5), "0.05");
});

test("a valid purchase is cleaned up and converted to cents", () => {
  const r = schema.parse(valid());
  assert.equal(r.store, "FairPrice Xtra");
  assert.equal(r.total, 1235);
  assert.deepEqual(r.items[0], { name: "Milk", quantity: "2", unitPrice: 345, lineTotal: 690, discount: null });
  assert.deepEqual(r.items[1], { name: "Bread", quantity: "1", unitPrice: null, lineTotal: 545, discount: null });
});

test("unknown fields such as household_id are rejected", () => {
  assert.ok(errorsOf({ ...valid(), household_id: "00000000-0000-0000-0000-000000000000" }).length > 0);
  assert.ok(errorsOf({ ...valid(), items: [{ ...valid().items[0], household_id: "x" }] }).length > 0);
});

test("dates must be real, not in the future and not before 2000", () => {
  assert.ok(errorsOf({ ...valid(), date: "2026-02-30" }).length > 0);
  assert.ok(errorsOf({ ...valid(), date: "17/11/2026" }).length > 0);
  assert.ok(errorsOf({ ...valid(), date: "2026-11-19" }).some((e) => e.includes("future")));
  assert.ok(errorsOf({ ...valid(), date: "1999-12-31" }).length > 0);
  assert.deepEqual(errorsOf({ ...valid(), date: "2026-11-18" }), []);
});

test("quantities must be above 0 and amounts can't be negative", () => {
  const withItem = (item: object) => ({ ...valid(), items: [{ name: "X", lineTotal: "1", ...item }] });
  assert.ok(errorsOf(withItem({ quantity: "0" })).length > 0);
  assert.ok(errorsOf(withItem({ quantity: "-2" })).length > 0);
  assert.ok(errorsOf(withItem({ quantity: "1.2345" })).length > 0);
  assert.deepEqual(errorsOf(withItem({ quantity: "0.5" })), []);
  assert.ok(errorsOf(withItem({ lineTotal: "-1" })).length > 0);
  assert.ok(errorsOf({ ...valid(), total: "0" }).some((e) => e.includes("more than 0")));
});

test("text lengths are limited and blank names rejected", () => {
  assert.ok(errorsOf({ ...valid(), store: "x".repeat(121) }).length > 0);
  assert.ok(errorsOf({ ...valid(), store: "   " }).length > 0);
  assert.ok(errorsOf({ ...valid(), items: [{ name: "x".repeat(201), lineTotal: "1" }] }).length > 0);
  assert.ok(errorsOf({ ...valid(), items: [{ name: "a\u0000b", lineTotal: "1" }] }).length > 0);
});

test("needs 1 to 200 items, a request id when creating, and no repeated item ids", () => {
  assert.ok(errorsOf({ ...valid(), items: [] }).length > 0);
  assert.ok(errorsOf({ ...valid(), items: Array.from({ length: 201 }, () => ({ name: "x", lineTotal: "1" })) }).length > 0);
  const { clientRequestId: _omit, ...noKey } = valid();
  assert.ok(errorsOf(noKey).length > 0);
  assert.deepEqual(errorsOf({ ...noKey, purchaseId: KEY }), []);
  const id = "44444444-4444-4444-8444-444444444444";
  assert.ok(errorsOf({ ...valid(), items: [{ id, name: "a", lineTotal: "1" }, { id, name: "b", lineTotal: "1" }] }).length > 0);
});

test("today is computed in the household timezone", () => {
  // 2026-11-17 20:00 UTC is already 18 Nov in Singapore.
  assert.equal(todayIn("Asia/Singapore", new Date("2026-11-17T20:00:00Z")), "2026-11-18");
  assert.equal(todayIn("UTC", new Date("2026-11-17T20:00:00Z")), "2026-11-17");
});

test("an item's discount is optional, in cents, and no more than its price", () => {
  const withItem = (item: object) => ({ ...valid(), items: [{ name: "Milk", lineTotal: "6.90", ...item }] });
  const parse = (input: object) => createPurchaseSchema({ today: "2026-11-18" }).safeParse(input);
  const ok = parse(withItem({ discount: "1.00" }));
  assert.equal(ok.success && ok.data.items[0].discount, 100);
  const blank = parse(withItem({ discount: "" }));
  assert.equal(blank.success && blank.data.items[0].discount, null);
  assert.deepEqual(errorsOf(withItem({ discount: "6.90" })), []); // free
  assert.ok(errorsOf(withItem({ discount: "6.91" })).some((e) => e.includes("more than the item")));
  assert.ok(errorsOf(withItem({ discount: "-1" })).length > 0);
});

test("the line total must equal quantity x price; the browser's sum isn't trusted", () => {
  const withItem = (item: object) => ({ ...valid(), items: [{ name: "Milk", ...item }] });
  assert.deepEqual(errorsOf(withItem({ quantity: "2", unitPrice: "3.45", lineTotal: "6.90" })), []);
  assert.ok(errorsOf(withItem({ quantity: "2", unitPrice: "3.45", lineTotal: "999" })).some((e) => e.includes("quantity × price")));
  // Rounded half up, like the form: 0.456 kg x 12.90 = 5.8824 -> 5.88; 1.5 x 0.03 = 0.045 -> 0.05.
  assert.deepEqual(errorsOf(withItem({ quantity: "0.456", unitPrice: "12.90", lineTotal: "5.88" })), []);
  assert.deepEqual(errorsOf(withItem({ quantity: "1.5", unitPrice: "0.03", lineTotal: "0.05" })), []);
  assert.ok(errorsOf(withItem({ quantity: "1.5", unitPrice: "0.03", lineTotal: "0.04" })).length > 0);
  // Without a unit price, the line total is the amount.
  assert.deepEqual(errorsOf(withItem({ quantity: "3", lineTotal: "5.00" })), []);
});

test("deleting takes only an id: never a household, an amount or anything else", async () => {
  const { deleteLineItemSchema, deletePurchaseSchema } = await import("./schema");
  const id = "3f1c2a9e-8b7d-4c6e-9a1b-2c3d4e5f6a7b";
  assert.equal(deleteLineItemSchema.safeParse({ lineItemId: id }).success, true);
  assert.equal(deletePurchaseSchema.safeParse({ purchaseId: id }).success, true);
  assert.equal(deleteLineItemSchema.safeParse({ lineItemId: "1; drop table" }).success, false);
  assert.equal(deleteLineItemSchema.safeParse({ lineItemId: id, householdId: id }).success, false);
  assert.equal(deletePurchaseSchema.safeParse({ purchaseId: id, total: 0 }).success, false);
  assert.equal(deletePurchaseSchema.safeParse(null).success, false);
});
