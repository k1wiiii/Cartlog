import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyRow, keyAfter, mergeScan, type Row } from "./merge-scan";

const row = (key: string, name: string, price: string, extra: Partial<Row> = {}): Row => ({
  ...emptyRow(key),
  name,
  price,
  ...extra,
});

const scan = {
  store: "FairPrice",
  date: "2026-11-14",
  total: "7.50",
  rows: [
    { name: "Unsalted Butter", quantity: "1", price: "5.20", discount: "", receiptText: "A BUTTER UNSALTD227G" },
    { name: "Eggs", quantity: "1", price: "2.30", discount: "" },
  ],
  flags: { "r1.price": { message: "Not sure", required: true }, store: { message: "Check store", required: false } },
};

test("typed items are kept and the scanned items are added after them", () => {
  const typed = [row("r0", "Milk", "3.00"), row("r1", "Bread", "2.50"), emptyRow("r2")];
  const m = mergeScan({ rows: typed, store: "", date: "2026-11-15", total: "", flags: {} }, scan);
  assert.deepEqual(m.rows.map((r) => r.name), ["Milk", "Bread", "Unsalted Butter", "Eggs"]); // blank row dropped
  assert.deepEqual(m.rows.map((r) => r.key), ["r0", "r1", "r2", "r3"]); // new keys continue after the kept ones
  assert.equal(m.rows[2].receiptText, "A BUTTER UNSALTD227G"); // kept for name memory
  // The scan's flag for its 2nd row moves to that row's new key.
  assert.deepEqual(m.flags["r3.price"], { message: "Not sure", required: true });
  assert.equal(m.flags["r1.price"], undefined);
  assert.ok(m.freshKeys.includes("r3.price"));
});

test("a scan into an empty form fills everything, like a plain scan", () => {
  const m = mergeScan({ rows: [emptyRow("r0")], store: "", date: "2026-11-15", total: "", flags: {} }, scan);
  assert.equal(m.store, "FairPrice");
  assert.equal(m.date, "2026-11-14");
  assert.equal(m.total, "7.50");
  assert.deepEqual(m.rows.map((r) => r.key), ["r0", "r1"]);
  assert.deepEqual(m.flags.store, { message: "Check store", required: false });
});

test("store and date already entered are kept; totals are added together exactly", () => {
  const m = mergeScan(
    { rows: [row("r0", "Milk", "3.00")], store: "Sheng Siong", date: "2026-11-10", total: "0.10", flags: {} },
    { ...scan, total: "0.20" },
  );
  assert.equal(m.store, "Sheng Siong");
  assert.equal(m.date, "2026-11-10");
  assert.equal(m.total, "0.30"); // integer cents: never 0.30000000000000004
  assert.equal(m.flags.store, undefined);
  assert.match(m.flags.total.message, /Added this receipt's 0\.20 to the 0\.10/);
});

test("a second scan adds to the first; an unreadable total asks to be checked", () => {
  const first = mergeScan({ rows: [emptyRow("r0")], store: "", date: "2026-11-15", total: "", flags: {} }, scan);
  const second = mergeScan(first, { ...scan, store: "Other", total: "" });
  assert.equal(second.rows.length, 4);
  assert.deepEqual(second.rows.map((r) => r.key), ["r0", "r1", "r2", "r3"]);
  assert.equal(second.store, "FairPrice");
  assert.equal(second.total, "7.50");
  assert.equal(second.flags.total.required, true);
  // The first scan's row flag is still on its row.
  assert.deepEqual(second.flags["r1.price"], { message: "Not sure", required: true });
  assert.deepEqual(second.flags["r3.price"], { message: "Not sure", required: true });
});

test("row keys continue after the highest one, even with gaps", () => {
  assert.equal(keyAfter([]), "r0");
  assert.equal(keyAfter([emptyRow("r0"), emptyRow("r7"), emptyRow("r3")]), "r8");
});
