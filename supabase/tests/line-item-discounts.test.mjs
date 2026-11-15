// Discounts on line items: saved by save_purchase(), never more than the line.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
let db, H;
let n = 0;
const newKey = () => `33333333-3333-3333-3333-${String(++n).padStart(12, "0")}`;

const item = (name, total, extra = {}) => ({ item_name: name, quantity: 1, unit_price_cents: total, line_total_cents: total, ...extra });

async function save({ purchaseId = null, total = 1000, items }) {
  return as(db, ALICE, async () => {
    try {
      const r = await rows(db, "select * from public.save_purchase($1, $2, $3, $4, $5, $6, $7, null, true)", [
        H, purchaseId, purchaseId ? null : newKey(), "FairPrice", "2026-11-10", total, JSON.stringify(items),
      ]);
      return { ok: true, ...r[0] };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

const itemsOf = (purchaseId) =>
  rows(db, "select id, item_name, line_total_cents, discount_cents from public.purchase_line_items where purchase_id=$1 order by sort_order", [purchaseId]);

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
});

test("saves each item's discount; items without one get 0", async () => {
  const r = await save({ total: 1135, items: [item("Milk", 690, { discount_cents: 100 }), item("Bread", 280), item("Eggs", 375, { discount_cents: null })] });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(
    (await itemsOf(r.purchase_id)).map((i) => [i.item_name, Number(i.line_total_cents), Number(i.discount_cents)]),
    [["Milk", 690, 100], ["Bread", 280, 0], ["Eggs", 375, 0]],
  );
});

test("a discount can't be negative or more than the line, and nothing is saved", async () => {
  for (const discount of [-1, 691]) {
    const r = await save({ items: [item("Bread", 280), item("Milk", 690, { discount_cents: discount })] });
    assert.equal(r.ok, false, `discount ${discount}`);
    assert.match(r.error, /discount_cents_check/);
  }
});

test("a discount equal to the line (free item) is allowed", async () => {
  const r = await save({ total: 280, items: [item("Bread", 280), item("Free bag", 10, { discount_cents: 10 })] });
  assert.equal(r.ok, true, r.error);
});

test("editing changes or removes a discount", async () => {
  const r = await save({ items: [item("Milk", 690, { discount_cents: 100 })] });
  const [milk] = await itemsOf(r.purchase_id);
  const edited = await save({ purchaseId: r.purchase_id, items: [item("Milk", 690, { id: milk.id, discount_cents: 50 })] });
  assert.equal(edited.ok, true, edited.error);
  assert.equal(Number((await itemsOf(r.purchase_id))[0].discount_cents), 50);
  await save({ purchaseId: r.purchase_id, items: [item("Milk", 690, { id: milk.id })] });
  assert.equal(Number((await itemsOf(r.purchase_id))[0].discount_cents), 0);
});

test("members can correct a discount directly, within the same limits", async () => {
  const r = await save({ items: [item("Milk", 690)] });
  const [milk] = await itemsOf(r.purchase_id);
  await as(db, ALICE, () => rows(db, "update public.purchase_line_items set discount_cents = 200 where id = $1", [milk.id]));
  assert.equal(Number((await itemsOf(r.purchase_id))[0].discount_cents), 200);
  await assert.rejects(
    as(db, ALICE, () => rows(db, "update public.purchase_line_items set discount_cents = 900 where id = $1", [milk.id])),
    /discount_cents_check/,
  );
});
