import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutDeleted } from "./ledger-optimistic";
import type { LedgerPurchase } from "./queries";

const purchase = (id: string, totalCents: number, items: Array<[string, number]>): LedgerPurchase => ({
  id, date: "2026-11-15", store: "Shop", currency: "SGD", totalCents, createdAt: "2026-11-15T10:00:00Z",
  items: items.map(([itemId, paidCents]) => ({ id: itemId, name: itemId, quantity: "1", paidCents })),
});
const list = [purchase("p1", 932, [["gum", 10], ["mint", 20], ["cheese", 899]]), purchase("p2", 450, [["only", 450]])];

test("deleting an item shows the new total at once, in exact cents", () => {
  const after = withoutDeleted(list, { kind: "item", id: "cheese" });
  assert.equal(after[0].totalCents, 33); // 932 - 899, as the database does
  assert.deepEqual(after[0].items.map((i) => i.id), ["gum", "mint"]);
  assert.equal(after[1], list[1]); // other purchases untouched
  assert.equal(list[0].items.length, 3); // the original isn't changed
});

test("the last item takes the purchase with it; totals never go below zero", () => {
  assert.deepEqual(withoutDeleted(list, { kind: "item", id: "only" }).map((p) => p.id), ["p1"]);
  const low = [purchase("p3", 100, [["a", 500], ["b", 500]])];
  assert.equal(withoutDeleted(low, { kind: "item", id: "a" })[0].totalCents, 0);
});

test("deleting a purchase removes it; an unknown id changes nothing", () => {
  assert.deepEqual(withoutDeleted(list, { kind: "purchase", id: "p1" }).map((p) => p.id), ["p2"]);
  assert.deepEqual(withoutDeleted(list, { kind: "item", id: "nope" }), list);
});
