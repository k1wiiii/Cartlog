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

test("deleting and reordering take only item ids: never a household", async () => {
  const { deleteInventoryItemSchema, reorderInventorySchema } = await import("./schema");
  const a = "3f1c2a9e-8b7d-4c6e-9a1b-2c3d4e5f6a7b";
  const b = "4a2d3b0f-9c8e-4d7f-8b2c-3d4e5f6a7b8c";
  assert.equal(deleteInventoryItemSchema.safeParse({ itemId: a }).success, true);
  assert.equal(deleteInventoryItemSchema.safeParse({ itemId: a, householdId: b }).success, false);
  assert.equal(deleteInventoryItemSchema.safeParse({ itemId: "nope" }).success, false);
  assert.equal(reorderInventorySchema.safeParse({ itemIds: [b, a] }).success, true);
  assert.equal(reorderInventorySchema.safeParse({ itemIds: [a, a] }).success, false); // repeated
  assert.equal(reorderInventorySchema.safeParse({ itemIds: [] }).success, false);
  assert.equal(reorderInventorySchema.safeParse({ itemIds: [a], householdId: b }).success, false);
  assert.equal(reorderInventorySchema.safeParse({ itemIds: Array(2001).fill(a) }).success, false);
});

test("bought items may carry a quantity (above 0, at most 100000); it's optional", () => {
  assert.deepEqual(inventoryItemsSchema.parse([{ name: " Milk ", quantity: 2 }, { name: "Bread" }]), [
    { name: "Milk", quantity: 2 },
    { name: "Bread" },
  ]);
  for (const quantity of [0, -1, 100_001, "2", Number.NaN]) {
    assert.equal(inventoryItemsSchema.safeParse([{ name: "Milk", quantity }]).success, false, String(quantity));
  }
});
