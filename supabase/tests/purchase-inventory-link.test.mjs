// 20261206000000: inventory items remember the purchase that first added
// them, and delete_purchase(..., true) also soft-deletes those items.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createTestDb, signUp, as, rows, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const BOB = "00000000-0000-0000-0000-0000000000b1";
let db, H, HB;

const line = (name, total) => ({ item_name: name, quantity: 1, unit_price_cents: null, line_total_cents: total });
const save = (user, household, names, date = "2026-11-16") =>
  as(db, user, async () =>
    (
      await rows(db, "select * from public.save_receipt_purchase($1, $2, 'Shop', $3, $4, $5, null, true, '[]', $6)", [
        household,
        randomUUID(),
        date,
        names.length * 100,
        JSON.stringify(names.map((n) => line(n, 100))),
        JSON.stringify(names.map((name) => ({ name }))),
      ])
    )[0].purchase_id,
  );
const del = (user, household, id, also) =>
  as(db, user, async () => (await rows(db, "select * from public.delete_purchase($1, $2, $3)", [household, id, also]))[0]);
const active = async (household) =>
  (await rows(db, "select name from public.inventory_items where household_id = $1 and deleted_at is null order by name", [household])).map((r) => r.name);
const linkOf = async (household, name) =>
  (await rows(db, "select source_purchase_id from public.inventory_items where household_id = $1 and name = $2 and deleted_at is null", [household, name]))[0]
    ?.source_purchase_id;

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, "select public.create_household('Home') as id"))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, "select public.create_household('Bob') as id"))[0].id);
});

test("a new item is linked to its purchase; buying it again clears the link", async () => {
  const p1 = await save(ALICE, H, ["Bread", "Milk"]);
  assert.equal(await linkOf(H, "Bread"), p1);
  assert.equal(await linkOf(H, "Milk"), p1);

  const p2 = await save(ALICE, H, ["Milk", "Eggs"], "2026-11-17");
  assert.equal(await linkOf(H, "Milk"), null); // bought again
  assert.equal(await linkOf(H, "Eggs"), p2);

  // Added by hand (no purchase): not linked, and it clears an existing link.
  await as(db, ALICE, () => rows(db, "select * from public.add_items_to_inventory($1, '2026-11-17', $2)", [H, '[{"name":"Bread"},{"name":"Jam"}]']));
  assert.equal(await linkOf(H, "Bread"), null);
  assert.equal(await linkOf(H, "Jam"), null);
});

test("deleting with the box ticked soft-deletes only the items that purchase added", async () => {
  const p = await save(ALICE, H, ["Apples", "Pears", "Jam"]); // Jam was already there
  const before = await active(H);
  assert.ok(before.includes("Apples") && before.includes("Pears"));

  const result = await del(ALICE, H, p, true);
  assert.equal(result.inventory_removed, 2);
  const after = await active(H);
  assert.ok(!after.includes("Apples") && !after.includes("Pears"));
  assert.ok(after.includes("Jam")); // it was in the inventory before this purchase

  // Soft, with the purchase's timestamp: rows are still there, restorable.
  const gone = await rows(
    db,
    `select i.deleted_at = p.deleted_at as same_time from public.inventory_items i
       join public.purchases p on p.id = i.source_purchase_id where p.id = $1`,
    [p],
  );
  assert.deepEqual(gone.map((g) => g.same_time), [true, true]);
});

test("without the box (the default), the inventory is untouched", async () => {
  const p = await save(ALICE, H, ["Kiwis"]);
  const result = await as(db, ALICE, async () => (await rows(db, "select * from public.delete_purchase($1, $2)", [H, p]))[0]);
  assert.equal(result.inventory_removed, 0);
  assert.ok((await active(H)).includes("Kiwis"));
});

test("another household can't delete the purchase or its items", async () => {
  const p = await save(ALICE, H, ["Plums"]);
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.delete_purchase($1, $2, true)", [H, p])), /not_household_member/);
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.delete_purchase($1, $2, true)", [HB, p])), /purchase_not_found/);
  assert.ok((await active(H)).includes("Plums"));
});

test("an item pointing at another household's purchase is never removed with it", async () => {
  const p = await save(ALICE, H, ["Figs"]);
  // Bob tags one of his own items with Alice's purchase id (it's only a note, not a key).
  await as(db, BOB, () => rows(db, "select * from public.add_items_to_inventory($1, '2026-11-16', '[{\"name\":\"Figs\"}]', $2)", [HB, p]));
  const result = await del(ALICE, H, p, true);
  assert.equal(result.inventory_removed, 1); // Alice's figs only
  assert.ok(!(await active(H)).includes("Figs"));
  assert.ok((await active(HB)).includes("Figs")); // Bob's are untouched
});
