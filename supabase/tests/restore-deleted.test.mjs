// "Recently deleted": restoring soft-deleted inventory items and purchases.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createTestDb, signUp, as, rows, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const BOB = "00000000-0000-0000-0000-0000000000b1";
let db, H, HB;

const buy = (household, names, user = ALICE) =>
  as(db, user, () => rows(db, "select * from public.add_items_to_inventory($1, '2026-11-16', $2)", [household, JSON.stringify(names.map((name) => ({ name })))]));
const itemByName = async (household, name, deleted = false) =>
  (await rows(db, `select * from public.inventory_items where household_id = $1 and name = $2 and deleted_at is ${deleted ? "not " : ""}null`, [household, name]))[0];
const softDelete = (id) => as(db, ALICE, () => rows(db, "update public.inventory_items set deleted_at = now() where id = $1", [id]));
const restoreItem = (user, household, id) => as(db, user, () => errorOf(db, "select * from public.restore_inventory_item($1, $2)", [household, id]));
const savePurchase = (household, store) =>
  as(db, ALICE, async () =>
    (
      await rows(db, "select * from public.save_purchase($1, null, $2, $3, '2026-11-16', 500, $4, null, true)", [
        household,
        randomUUID(),
        store,
        JSON.stringify([{ item_name: "Tea", quantity: 1, unit_price_cents: null, line_total_cents: 500 }]),
      ])
    )[0].purchase_id,
  );
const report = async () =>
  as(db, ALICE, async () => (await rows(db, "select public.spending_report($1, '2026-11-01', '2026-11-30') as r", [H]))[0].r);

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, "select public.create_household('Alice home') as id"))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, "select public.create_household('Bob home') as id"))[0].id);
});

test("a deleted item is restored, at the end of the list", async () => {
  await buy(H, ["Apples", "Bread", "Cheese"]);
  const apples = await itemByName(H, "Apples");
  await softDelete(apples.id);
  assert.equal(await restoreItem(ALICE, H, apples.id), null);
  const back = await itemByName(H, "Apples");
  assert.equal(back.id, apples.id);
  const max = (await rows(db, "select max(sort_order) as m from public.inventory_items where household_id = $1 and deleted_at is null", [H]))[0].m;
  assert.equal(back.sort_order, max);
});

test("restoring is refused when an item with the same name is back in the inventory", async () => {
  const bread = await itemByName(H, "Bread");
  await softDelete(bread.id);
  await buy(H, ["  BREAD "]); // bought again: a fresh item
  assert.match(await restoreItem(ALICE, H, bread.id), /inventory_item_name_in_use/);
  assert.ok(await itemByName(H, "Bread", true)); // still deleted
});

test("only deleted items of your own household can be restored", async () => {
  const cheese = await itemByName(H, "Cheese");
  assert.match(await restoreItem(ALICE, H, cheese.id), /inventory_item_not_found/); // not deleted
  await softDelete(cheese.id);
  assert.match(await restoreItem(BOB, H, cheese.id), /not_household_member/);
  assert.match(await restoreItem(BOB, HB, cheese.id), /inventory_item_not_found/);
  assert.ok(await itemByName(H, "Cheese", true));
});

test("a deleted row still can't be edited; only a plain restore gets through", async () => {
  const cheese = await itemByName(H, "Cheese", true);
  assert.match(
    await as(db, ALICE, () => errorOf(db, "update public.inventory_items set deleted_at = null, status = 'finished' where id = $1", [cheese.id])),
    /inventory_item_not_found/,
  );
  assert.match(await as(db, ALICE, () => errorOf(db, "update public.inventory_items set status = 'finished' where id = $1", [cheese.id])), /inventory_item_not_found/);
});

test("a deleted purchase is restored into the ledger and the spending report", async () => {
  const before = await report();
  const id = await savePurchase(H, "FairPrice");
  await as(db, ALICE, () => rows(db, "select * from public.delete_purchase($1, $2)", [H, id]));
  assert.equal((await report()).total_cents, before.total_cents);

  const [r] = await as(db, ALICE, () => rows(db, "select * from public.restore_purchase($1, $2)", [H, id]));
  assert.equal(r.store_name, "FairPrice");
  assert.equal(BigInt((await report()).total_cents) - BigInt(before.total_cents), 500n);
  // Restoring again: not found (it isn't deleted).
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.restore_purchase($1, $2)", [H, id])), /purchase_not_found/);
});

test("another household can't restore your purchases", async () => {
  const id = await savePurchase(H, "Sheng Siong");
  await as(db, ALICE, () => rows(db, "select * from public.delete_purchase($1, $2)", [H, id]));
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.restore_purchase($1, $2)", [H, id])), /not_household_member/);
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.restore_purchase($1, $2)", [HB, id])), /purchase_not_found/);
  assert.ok((await rows(db, "select deleted_at from public.purchases where id = $1", [id]))[0].deleted_at);
});
