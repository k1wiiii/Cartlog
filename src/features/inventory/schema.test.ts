import { test } from "node:test";
import assert from "node:assert/strict";
import { inventoryItemsSchema, updateItemStatusSchema } from "./schema";

const ID = "44444444-4444-4444-8444-444444444444";

test("newStatus must be exactly one of the three states", () => {
  for (const newStatus of ["available", "running_low", "finished"]) {
    assert.equal(updateItemStatusSchema.safeParse({ itemId: ID, newStatus }).success, true, newStatus);
  }
  for (const newStatus of ["Available", "low", "running low", "", null, 1, "finished "]) {
    assert.equal(updateItemStatusSchema.safeParse({ itemId: ID, newStatus }).success, false, String(newStatus));
  }
});

test("itemId must be a uuid, and nothing else may be sent", () => {
  assert.equal(updateItemStatusSchema.safeParse({ itemId: "1", newStatus: "finished" }).success, false);
  assert.equal(updateItemStatusSchema.safeParse({ itemId: `${ID}' or 1=1`, newStatus: "finished" }).success, false);
  assert.equal(
    updateItemStatusSchema.safeParse({ itemId: ID, newStatus: "finished", householdId: ID }).success,
    false,
  );
});

test("inventory names are tidied and limited; nothing but a name is accepted", () => {
  const r = inventoryItemsSchema.parse([{ name: "  Fresh   Milk " }, { name: "x".repeat(130) }]);
  assert.deepEqual(r[0], { name: "Fresh Milk" });
  assert.equal(r[1].name.length, 120);
  assert.equal(inventoryItemsSchema.safeParse([{ name: "   " }]).success, false);
  // Categories (pantry, fridge...) were removed: sending one is refused.
  assert.equal(inventoryItemsSchema.safeParse([{ name: "Rice", category: "pantry" }]).success, false);
  assert.equal(inventoryItemsSchema.safeParse(Array.from({ length: 201 }, () => ({ name: "x" }))).success, false);
});
