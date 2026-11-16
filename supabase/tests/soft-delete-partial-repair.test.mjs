// Regression: the live database once got only the table changes of
// 20261202000000 (columns, index, grants), not its function rewrites, and
// then 20261203000000. The old functions still hard-deleted purchases
// (DELETE is revoked: "permission denied for table purchases") and upserted
// inventory on the dropped unique index. Running 20261202 in full and then
// 20261203 again must repair that, keep the data, and leave restore working.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createTestDb, readMigration, signUp, as, rows, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
let db, H, P;

// Exactly what was run by hand from 20261202000000.
const PARTIAL = `
alter table public.inventory_items
  add column if not exists deleted_at timestamptz,
  add column if not exists quantity numeric(10, 3) not null default 1 check (quantity > 0),
  add column if not exists normalized_name text
    generated always as (lower(regexp_replace(btrim(name), '\\s+', ' ', 'g'))) stored;
alter table public.purchases add column if not exists deleted_at timestamptz;
drop index if exists public.inventory_items_household_name_key;
create unique index if not exists inventory_items_household_normalized_name_key
  on public.inventory_items (household_id, normalized_name) where deleted_at is null;
revoke delete on public.inventory_items from authenticated;
revoke delete on public.purchases from authenticated;
grant update (deleted_at, quantity) on public.inventory_items to authenticated;
grant update (deleted_at) on public.purchases to authenticated;
`;

const buy = (names) =>
  as(db, ALICE, () => errorOf(db, "select * from public.add_items_to_inventory($1, '2026-11-16', $2)", [H, JSON.stringify(names.map((name) => ({ name })))]));
const deletePurchase = (id) => as(db, ALICE, () => errorOf(db, "select * from public.delete_purchase($1, $2)", [H, id]));

before(async () => {
  db = await createTestDb({ only: (f) => f < "20261202" });
  await signUp(db, ALICE, "alice@x.test");
  H = await as(db, ALICE, async () => (await rows(db, "select public.create_household('Home') as id"))[0].id);
  await as(db, ALICE, () => rows(db, "select * from public.add_items_to_inventory($1, '2026-11-15', $2)", [H, JSON.stringify([{ name: "Rice" }])]));
  P = await as(db, ALICE, async () =>
    (
      await rows(db, "select * from public.save_purchase($1, null, $2, 'Shop', '2026-11-15', 500, $3, null, false)", [
        H,
        randomUUID(),
        JSON.stringify([{ item_name: "Rice", quantity: 1, unit_price_cents: null, line_total_cents: 500 }]),
      ])
    )[0].purchase_id,
  );
  await db.exec(PARTIAL);
  await db.exec(readMigration("20261203000000_restore_deleted.sql"));
});

test("half-migrated: deleting a purchase and adding stock fail, as on the live site", async () => {
  assert.match(await deletePurchase(P), /permission denied for table purchases/);
  assert.match(await buy(["Milk"]), /ON CONFLICT|constraint/i);
});

test("running 20261202 in full, then 20261203, fixes both and keeps the data", async () => {
  await db.exec(readMigration("20261202000000_soft_delete_and_item_merge.sql"));
  await db.exec(readMigration("20261203000000_restore_deleted.sql"));

  assert.equal(await buy(["Milk", "rice"]), null);
  const items = await rows(db, "select name, quantity from public.inventory_items where household_id = $1 and deleted_at is null order by name", [H]);
  assert.deepEqual(items.map((i) => [i.name, Number(i.quantity)]), [["Milk", 1], ["Rice", 2]]);

  assert.equal(await deletePurchase(P), null);
  assert.ok((await rows(db, "select deleted_at from public.purchases where id = $1", [P]))[0].deleted_at); // soft: still there

  // Restore still works (20261203's relaxed guard is back in place).
  assert.equal(await as(db, ALICE, () => errorOf(db, "select * from public.restore_purchase($1, $2)", [H, P])), null);
  assert.equal((await rows(db, "select deleted_at from public.purchases where id = $1", [P]))[0].deleted_at, null);
});
