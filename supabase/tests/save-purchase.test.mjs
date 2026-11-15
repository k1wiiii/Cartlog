// Phase 2: save_purchase() — atomic create/edit, retries, and access control.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const BOB = "00000000-0000-0000-0000-0000000000b1";
let db, H, HB;
let n = 0;
const newKey = () => `22222222-2222-2222-2222-${String(++n).padStart(12, "0")}`;

const item = (name, total, extra = {}) => ({ item_name: name, quantity: 1, unit_price_cents: total, line_total_cents: total, ...extra });

// These tests reuse the same store/date/total, so they confirm duplicates
// (the duplicate check has its own tests in purchase-receipt-image.test.mjs).
async function save(user, { household = H, purchaseId = null, key = newKey(), store = "FairPrice", date = "2026-11-10", total = 1000, items }) {
  return as(db, user, async () => {
    try {
      const r = await rows(db, "select * from public.save_purchase($1, $2, $3, $4, $5, $6, $7, null, true)", [
        household, purchaseId, purchaseId ? null : key, store, date, total, JSON.stringify(items),
      ]);
      return { ok: true, ...r[0] };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

const itemsOf = (purchaseId) =>
  rows(db, "select id, item_name, line_total_cents, sort_order from public.purchase_line_items where purchase_id=$1 order by sort_order", [purchaseId]);
const purchaseCount = async (household) =>
  (await rows(db, "select count(*)::int as c from public.purchases where household_id=$1", [household]))[0].c;

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
});

test("creates a purchase and all its items in one call, in order", async () => {
  const r = await save(ALICE, { items: [item("Milk", 345), item("Bread", 280), item("Eggs", 375)] });
  assert.equal(r.ok, true);
  assert.equal(r.already_saved, false);
  assert.deepEqual((await itemsOf(r.purchase_id)).map((i) => [i.item_name, i.sort_order]), [["Milk", 0], ["Bread", 1], ["Eggs", 2]]);
});

test("if any item is invalid, nothing is saved (no empty receipt)", async () => {
  const before = await purchaseCount(H);
  const r = await save(ALICE, { items: [item("Milk", 345), item("Bad", 100, { quantity: 0 })] });
  assert.equal(r.ok, false);
  assert.match(r.error, /check/i);
  assert.equal(await purchaseCount(H), before);
});

test("a retried save with the same request id returns the first purchase", async () => {
  const key = newKey();
  const first = await save(ALICE, { key, items: [item("Milk", 345)] });
  const before = await purchaseCount(H);
  const again = await save(ALICE, { key, items: [item("Milk", 345)] });
  assert.equal(again.ok, true);
  assert.equal(again.already_saved, true);
  assert.equal(again.purchase_id, first.purchase_id);
  assert.equal(await purchaseCount(H), before);
  assert.equal((await itemsOf(first.purchase_id)).length, 1);
});

test("editing updates kept items, adds new ones and removes missing ones", async () => {
  const created = await save(ALICE, { items: [item("Milk", 345), item("Bread", 280), item("Eggs", 375)] });
  const [milk, , eggs] = await itemsOf(created.purchase_id);
  const r = await save(ALICE, {
    purchaseId: created.purchase_id,
    store: "Sheng Siong",
    total: 1500,
    items: [
      { id: eggs.id, ...item("Eggs (12)", 450) },
      { id: milk.id, ...item("Milk", 345) },
      item("Apples", 500),
    ],
  });
  assert.equal(r.ok, true);
  const after = await itemsOf(created.purchase_id);
  assert.deepEqual(after.map((i) => i.item_name), ["Eggs (12)", "Milk", "Apples"]);
  assert.equal(after[0].id, eggs.id); // same row kept
  const [p] = await rows(db, "select store_name, total_amount_cents from public.purchases where id=$1", [created.purchase_id]);
  assert.deepEqual(p, { store_name: "Sheng Siong", total_amount_cents: 1500 });
});

test("a failed edit leaves the original purchase untouched", async () => {
  const created = await save(ALICE, { items: [item("Milk", 345), item("Bread", 280)] });
  const r = await save(ALICE, {
    purchaseId: created.purchase_id,
    store: "Changed",
    items: [item("Milk", 345), item("Broken", -1)],
  });
  assert.equal(r.ok, false);
  assert.deepEqual((await itemsOf(created.purchase_id)).map((i) => i.item_name), ["Milk", "Bread"]);
  const [p] = await rows(db, "select store_name from public.purchases where id=$1", [created.purchase_id]);
  assert.equal(p.store_name, "FairPrice");
});

test("another household can't save into, or edit, your purchases", async () => {
  // Bob passes Alice's household id: RLS rejects the insert.
  const intoAlice = await save(BOB, { household: H, items: [item("x", 1)] });
  assert.equal(intoAlice.ok, false);

  const alices = await save(ALICE, { items: [item("Milk", 345)] });
  // Bob tries to edit Alice's purchase via his own household id or hers.
  assert.match((await save(BOB, { household: HB, purchaseId: alices.purchase_id, items: [item("x", 1)] })).error, /purchase_not_found/);
  assert.match((await save(BOB, { household: H, purchaseId: alices.purchase_id, items: [item("x", 1)] })).error, /purchase_not_found/);
  // Bob tries to hijack one of Alice's line items into his own purchase.
  const [milk] = await itemsOf(alices.purchase_id);
  const bobs = await save(BOB, { household: HB, items: [item("Tea", 200)] });
  const hijack = await save(BOB, { household: HB, purchaseId: bobs.purchase_id, items: [{ id: milk.id, ...item("mine", 1) }] });
  assert.match(hijack.error, /line_item_not_found/);
  assert.deepEqual((await itemsOf(alices.purchase_id)).map((i) => i.item_name), ["Milk"]);
});

test("rejects empty or oversized item lists and signed-out callers", async () => {
  assert.match((await save(ALICE, { items: [] })).error, /invalid_items/);
  assert.match((await save(ALICE, { items: Array.from({ length: 201 }, (_, i) => item(`i${i}`, 1)) })).error, /invalid_items/);
  assert.ok(
    await as(db, "anon", () =>
      errorOf(db, "select * from public.save_purchase($1, null, $2, 'x', '2026-11-10', 1, '[]')", [H, newKey()]),
    ),
  );
});
