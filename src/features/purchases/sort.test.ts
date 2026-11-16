import { test } from "node:test";
import assert from "node:assert/strict";
import { sortLedger } from "./sort";
import type { LedgerPurchase } from "./queries";

const p = (id: string, date: string, store: string | null, totalCents: number, createdAt: string): LedgerPurchase => ({
  id, date, store, currency: "SGD", totalCents, createdAt, items: [],
});
// As loaded: newest purchase date first.
const list = [
  p("a", "2026-11-15", "fairprice", 1250, "2026-11-15T09:00:00Z"),
  p("b", "2026-11-15", null, 300, "2026-11-15T08:00:00Z"),
  p("c", "2026-11-10", "Cold Storage", 9999, "2026-11-16T07:00:00Z"), // typed in late
  p("d", "2026-11-01", "FairPrice", 300, "2026-11-01T12:00:00Z"),
];
const ids = (l: LedgerPurchase[]) => l.map((x) => x.id).join("");

test("newest is the order it was loaded in", () => {
  assert.equal(sortLedger(list, "date"), list);
});

test("oldest first is the exact reverse", () => {
  assert.equal(ids(sortLedger(list, "date-asc")), "dcba");
});

test("cost both ways, in exact cents; equal totals newest first", () => {
  assert.equal(ids(sortLedger(list, "cost-desc")), "cabd");
  assert.equal(ids(sortLedger(list, "cost-asc")), "bdac");
});

test("store A to Z ignoring case; no store last", () => {
  assert.equal(ids(sortLedger(list, "store")), "cadb");
});

test("date added: most recently saved first; the input isn't changed", () => {
  assert.equal(ids(sortLedger(list, "added")), "cabd");
  assert.equal(ids(list), "abcd");
});
