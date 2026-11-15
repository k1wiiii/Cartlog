import { test } from "node:test";
import assert from "node:assert/strict";
import { addItemSchema, inventoryItemIdSchema, nameKey, setCheckedSchema } from "./schema";

const ID = "3f8a1c2e-1b2c-4d5e-8f90-1234567890ab";

test("names are tidied and checked", () => {
  assert.deepEqual(addItemSchema.parse({ name: "  Fresh   milk " }), { name: "Fresh milk", note: null });
  assert.equal(addItemSchema.safeParse({ name: "   " }).success, false);
  assert.equal(addItemSchema.safeParse({ name: "x".repeat(121) }).success, false);
  assert.equal(addItemSchema.safeParse({ name: "bad\u0007name" }).success, false);
  assert.equal(addItemSchema.safeParse({}).success, false);
});

test("notes are optional, tidied, and limited", () => {
  assert.equal(addItemSchema.parse({ name: "Eggs", note: "" }).note, null);
  assert.equal(addItemSchema.parse({ name: "Eggs", note: null }).note, null);
  assert.equal(addItemSchema.parse({ name: "Eggs", note: "  2   trays " }).note, "2 trays");
  assert.equal(addItemSchema.safeParse({ name: "Eggs", note: "n".repeat(61) }).success, false);
});

test("no input accepts a household id (or any other extra key)", () => {
  assert.equal(addItemSchema.safeParse({ name: "Eggs", householdId: ID }).success, false);
  assert.equal(setCheckedSchema.safeParse({ itemId: ID, checked: true, household_id: ID }).success, false);
  assert.equal(inventoryItemIdSchema.safeParse({ inventoryItemId: ID, householdId: ID }).success, false);
});

test("ticking needs a real id and a real boolean", () => {
  assert.equal(setCheckedSchema.safeParse({ itemId: ID, checked: true }).success, true);
  assert.equal(setCheckedSchema.safeParse({ itemId: ID, checked: "true" }).success, false);
  assert.equal(setCheckedSchema.safeParse({ itemId: "1 or 1=1", checked: true }).success, false);
});

test("the same item ignores case and spaces", () => {
  assert.equal(nameKey("  Fresh  MILK "), nameKey("fresh milk"));
});
