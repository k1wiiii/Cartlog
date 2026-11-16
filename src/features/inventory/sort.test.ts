import { test } from "node:test";
import assert from "node:assert/strict";
import { sortInventory } from "./sort";
import type { InventoryItem } from "./queries";

const item = (name: string, lastPurchasedDate: string | null, createdAt: string): InventoryItem => ({
  id: name, name, status: "available", lastPurchasedDate, quantity: 1, createdAt,
});
const list = [
  item("milk", "2026-11-10", "2026-11-01T09:00:00Z"),
  item("Apples", null, "2026-11-03T09:00:00Z"),
  item("bread", "2026-11-12", "2026-10-20T09:00:00Z"),
  item("Item 10", "2026-11-12", "2026-11-02T09:00:00Z"),
  item("Item 9", null, "2026-11-02T09:00:00Z"),
];
const names = (l: InventoryItem[]) => l.map((i) => i.name);

test("'Your order' keeps the household's order, as the same array", () => {
  assert.equal(sortInventory(list, "custom"), list);
});

test("A to Z ignores case and orders numbers naturally", () => {
  assert.deepEqual(names(sortInventory(list, "name")), ["Apples", "bread", "Item 9", "Item 10", "milk"]);
});

test("last bought: newest first, never-bought last, ties A to Z", () => {
  assert.deepEqual(names(sortInventory(list, "bought")), ["bread", "Item 10", "milk", "Apples", "Item 9"]);
});

test("date added: newest first, ties A to Z; the input isn't changed", () => {
  assert.deepEqual(names(sortInventory(list, "added")), ["Apples", "Item 9", "Item 10", "milk", "bread"]);
  assert.equal(list[0].name, "milk");
});
