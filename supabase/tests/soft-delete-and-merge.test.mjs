// Soft delete (inventory_items, purchases) and merging bought items by
// normalized name, adding up quantities.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createTestDb, signUp, as, rows, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const BOB = "00000000-0000-0000-0000-0000000000b1";
let db, H, HB;

const buy = (user, household, date, items) =>
  as(db, user, async () => (await rows(db, "select * from public.add_items_to_inventory($1, $2, $3)", [household, date, JSON.stringify(items)]))[0]);
const active = async (household) =>
  (await rows(db, "select * from public.inventory_items where household_id = $1 and deleted_at is null order by name", [household])).map((i) => ({
    name: i.name,
    quantity: Number(i.quantity),
    status: i.status,
  }));
const item = async (household, normalized) =>
  (await rows(db, "select * from public.inventory_items where household_id = $1 and normalized_name = $2 and deleted_at is null", [household, normalized]))[0];
const softDelete = (user, id) => as(db, user, () => rows(db, "update public.inventory_items set deleted_at = now() where id = $1", [id]));

const line = (name, total, qty = 1) => ({ item_name: name, quantity: qty, unit_price_cents: null, line_total_cents: total });
const saveManual = (user, household, { store = "Shop", date = "2026-11-16", total, items, inventory = [] }) =>
  as(db, user, async () =>
    (
      await rows(db, "select * from public.save_receipt_purchase($1, $2, $3, $4, $5, $6, null, false, '[]', $7)", [
        household,
        randomUUID(),
        store,
        date,
        total,
        JSON.stringify(items),
        JSON.stringify(inventory),
      ])
    )[0],
  );
const report = (user, household) =>
  as(db, user, async () => (await rows(db, "select public.spending_report($1, '2026-01-01', '2026-12-31') as r", [household]))[0].r);

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, "select public.create_household('Alice home') as id"))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, "select public.create_household('Bob home') as id"))[0].id);
});

// Merging ---------------------------------------------------------------------------

test("normalized_name is lower case with spaces tidied, kept up to date by the database", async () => {
  await buy(ALICE, H, "2026-11-10", [{ name: "  Fresh   MILK  1L " }]);
  const milk = await item(H, "fresh milk 1l");
  assert.equal(milk.name, "Fresh MILK 1L");
  assert.equal(Number(milk.quantity), 1);
});

test("buying the same item again adds to its quantity, matching any case or spacing", async () => {
  const r = await buy(ALICE, H, "2026-11-11", [{ name: "fresh milk 1l", quantity: 2 }, { name: "FRESH  Milk 1L", quantity: 0.5 }]);
  assert.deepEqual(r, { added: 0, restocked: 1 }); // one item, both lines merged
  const milk = await item(H, "fresh milk 1l");
  assert.equal(Number(milk.quantity), 3.5); // 1 + 2 + 0.5
  assert.equal(milk.name, "Fresh MILK 1L"); // the first spelling is kept
  assert.equal((await active(H)).filter((i) => i.name.toLowerCase().startsWith("fresh")).length, 1);
});

test("a new name is a new item; quantity defaults to 1", async () => {
  const r = await buy(ALICE, H, "2026-11-11", [{ name: "Eggs", quantity: 10 }, { name: "Bread" }]);
  assert.deepEqual(r, { added: 2, restocked: 0 });
  assert.equal(Number((await item(H, "eggs")).quantity), 10);
  assert.equal(Number((await item(H, "bread")).quantity), 1);
});

test("a finished item starts again from the new quantity", async () => {
  await as(db, ALICE, () => rows(db, "update public.inventory_items set status = 'finished' where household_id = $1 and normalized_name = 'eggs'", [H]));
  await buy(ALICE, H, "2026-11-12", [{ name: "eggs", quantity: 6 }]);
  const eggs = await item(H, "eggs");
  assert.equal(Number(eggs.quantity), 6); // not 10 + 6: there were none left
  assert.equal(eggs.status, "available");
});

test("bad quantities are refused, and nothing is saved", async () => {
  for (const quantity of [0, -1, "2", 100001, null]) {
    assert.match(
      await as(db, ALICE, () => errorOf(db, "select * from public.add_items_to_inventory($1, '2026-11-12', $2)", [H, JSON.stringify([{ name: "Rice", quantity }])])),
      /invalid_items/,
      JSON.stringify(quantity),
    );
  }
  assert.equal(await item(H, "rice"), undefined);
});

test("another household's item with the same name is never merged into", async () => {
  await buy(BOB, HB, "2026-11-12", [{ name: "Eggs", quantity: 12 }]);
  assert.equal(Number((await item(H, "eggs")).quantity), 6);
  assert.equal(Number((await item(HB, "eggs")).quantity), 12);
});

// Soft delete: inventory -------------------------------------------------------------

test("a deleted item is kept but hidden, and buying it again starts a fresh item", async () => {
  const bread = await item(H, "bread");
  await softDelete(ALICE, bread.id);
  assert.equal(await item(H, "bread"), undefined);
  assert.equal((await rows(db, "select 1 from public.inventory_items where id = $1", [bread.id])).length, 1);

  const r = await buy(ALICE, H, "2026-11-13", [{ name: "Bread", quantity: 2 }]);
  assert.deepEqual(r, { added: 1, restocked: 0 }); // not merged into the deleted one
  const fresh = await item(H, "bread");
  assert.notEqual(fresh.id, bread.id);
  assert.equal(Number(fresh.quantity), 2);
});

test("a deleted item can't be changed or added to the shopping list (restoring is checked in restore-deleted)", async () => {
  const [old] = await rows(db, "select id from public.inventory_items where household_id = $1 and deleted_at is not null", [H]);
  assert.match(await as(db, ALICE, () => errorOf(db, "update public.inventory_items set status = 'finished' where id = $1", [old.id])), /inventory_item_not_found/);
  // Its name is in use again (bought since), so it can't come back as a second "Bread".
  assert.match(await as(db, ALICE, () => errorOf(db, "update public.inventory_items set deleted_at = null where id = $1", [old.id])), /unique/);
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.add_inventory_item_to_list($1, $2)", [H, old.id])), /inventory_item_not_found/);
});

// Soft delete: purchases -------------------------------------------------------------

test("a hand-typed purchase updates the inventory too (no photo needed)", async () => {
  const r = await saveManual(ALICE, H, { total: 500, items: [line("Butter", 500, 2)], inventory: [{ name: "Butter", quantity: 2 }] });
  assert.ok(r.purchase_id);
  assert.equal(Number((await item(H, "butter")).quantity), 2);
});

test("a deleted purchase leaves spending, can't be edited, and isn't a 'duplicate'", async () => {
  const before = await report(ALICE, H);
  const { purchase_id: id } = await saveManual(ALICE, H, { store: "FairPrice", total: 1234, items: [line("Rice", 1234)] });
  assert.equal(BigInt((await report(ALICE, H)).total_cents) - BigInt(before.total_cents), 1234n);

  await as(db, ALICE, () => rows(db, "select * from public.delete_purchase($1, $2)", [H, id]));
  assert.equal((await report(ALICE, H)).total_cents, before.total_cents);

  // Editing it: not found.
  assert.match(
    await as(db, ALICE, () =>
      errorOf(db, "select * from public.save_purchase($1, $2, null, 'FairPrice', '2026-11-16', 1234, $3, null, false)", [H, id, JSON.stringify([line("Rice", 1234)])]),
    ),
    /purchase_not_found/,
  );
  // Saving the same receipt again isn't flagged as a duplicate of the deleted one.
  const again = await saveManual(ALICE, H, { store: "FairPrice", total: 1234, items: [line("Rice", 1234)] });
  assert.ok(again.purchase_id);
  assert.equal(again.duplicate_of, null);
});

test("other households can't soft-delete your purchases or items", async () => {
  const { purchase_id: id } = await saveManual(ALICE, H, { total: 300, items: [line("Tea", 300)] });
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.delete_purchase($1, $2)", [H, id])), /not_household_member/);
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.delete_purchase($1, $2)", [HB, id])), /purchase_not_found/);
  assert.equal((await rows(db, "select deleted_at from public.purchases where id = $1", [id]))[0].deleted_at, null);
});
