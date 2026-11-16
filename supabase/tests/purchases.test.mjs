// Phase 2: purchases and purchase_line_items — RLS, constraints, cascades.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, affected, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1"; // household H
const CAROL = "00000000-0000-0000-0000-0000000000a2"; // member of H
const BOB = "00000000-0000-0000-0000-0000000000b1"; // household HB (outsider to H)
let db, H, HB;

const insertPurchase = (user, household, extra = {}) =>
  as(db, user, async () =>
    (
      await rows(
        db,
        `insert into public.purchases (household_id, store_name, purchase_date, total_amount_cents, created_by_user_id)
         values ($1, $2, $3, $4, coalesce($5::uuid, auth.uid())) returning id`,
        [household, extra.store ?? "FairPrice", extra.date ?? "2026-11-10", extra.total ?? 1235, extra.createdBy ?? null],
      )
    )[0].id,
  );

const insertItem = (user, purchaseId, household, extra = {}) =>
  as(db, user, () =>
    errorOf(
      db,
      `insert into public.purchase_line_items (purchase_id, household_id, item_name, quantity, unit_price_cents, line_total_cents)
       values ($1, $2, $3, $4, $5, $6)`,
      [purchaseId, household, extra.name ?? "Milk", extra.qty ?? 1, extra.unit ?? 345, extra.total ?? 345],
    ),
  );

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, CAROL, "carol@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [H, CAROL]);
});

test("members can add a purchase with items, and every member can read it", async () => {
  const p = await insertPurchase(ALICE, H);
  assert.equal(await insertItem(ALICE, p, H), null);
  assert.equal(await insertItem(ALICE, p, H, { name: "Rice 5kg", qty: "0.5", unit: 1780, total: 890 }), null);

  const seen = await as(db, CAROL, () =>
    rows(db, "select item_name, quantity::text as qty, line_total_cents from public.purchase_line_items where purchase_id=$1 order by item_name", [p]),
  );
  assert.deepEqual(seen, [
    { item_name: "Milk", qty: "1.000", line_total_cents: 345 },
    { item_name: "Rice 5kg", qty: "0.500", line_total_cents: 890 },
  ]);
  const [row] = await as(db, CAROL, () => rows(db, "select created_by_user_id, total_amount_cents from public.purchases where id=$1", [p]));
  assert.equal(row.created_by_user_id, ALICE);
  assert.equal(row.total_amount_cents, 1235);
});

test("outsiders cannot read, add to, change or delete another household's purchases", async () => {
  const p = await insertPurchase(ALICE, H);
  await insertItem(ALICE, p, H);
  await as(db, BOB, async () => {
    assert.equal((await rows(db, "select 1 from public.purchases where household_id=$1", [H])).length, 0);
    assert.equal((await rows(db, "select 1 from public.purchase_line_items where household_id=$1", [H])).length, 0);
    assert.ok(await errorOf(db, "insert into public.purchases (household_id, purchase_date, total_amount_cents) values ($1, '2026-11-10', 100)", [H]));
    assert.equal(await affected(db, "update public.purchases set total_amount_cents=1 where id=$1", [p]), 0);
    assert.equal(await affected(db, "update public.purchases set deleted_at=now() where id=$1", [p]), 0);
    assert.equal(await affected(db, "update public.purchase_line_items set line_total_cents=1 where purchase_id=$1", [p]), 0);
    assert.equal(await affected(db, "delete from public.purchase_line_items where purchase_id=$1", [p]), 0);
  });
});

test("an item cannot be attached to another household's purchase", async () => {
  const p = await insertPurchase(ALICE, H);
  // Bob labels the item with his own household: the composite FK rejects it.
  assert.ok(await insertItem(BOB, p, HB));
  // Bob labels it with Alice's household: RLS rejects it.
  assert.ok(await insertItem(BOB, p, H));
  assert.equal((await rows(db, "select 1 from public.purchase_line_items where purchase_id=$1", [p])).length, 0);
});

test("purchases can't be created as someone else or moved to another household", async () => {
  assert.ok(await as(db, CAROL, () => errorOf(db, "insert into public.purchases (household_id, purchase_date, total_amount_cents, created_by_user_id) values ($1, '2026-11-10', 100, $2)", [H, ALICE])));
  const p = await insertPurchase(ALICE, H);
  await as(db, ALICE, async () => {
    assert.ok(await errorOf(db, "update public.purchases set household_id=$1 where id=$2", [HB, p]));
    assert.ok(await errorOf(db, "update public.purchases set created_by_user_id=$1 where id=$2", [CAROL, p]));
    assert.ok(await errorOf(db, "update public.purchase_line_items set household_id=$1 where purchase_id=$2", [HB, p]));
  });
});

test("members can correct and delete purchases", async () => {
  const p = await insertPurchase(ALICE, H);
  await as(db, CAROL, async () => {
    assert.equal(await affected(db, "update public.purchases set store_name='Sheng Siong', total_amount_cents=2000 where id=$1", [p]), 1);
    assert.equal(await affected(db, "update public.purchases set deleted_at=now() where id=$1", [p]), 1); // soft delete
    assert.ok(await errorOf(db, "delete from public.purchases where id=$1", [p])); // no hard deletes
  });
});

test("quantity must be above 0 and money cannot be negative", async () => {
  const p = await insertPurchase(ALICE, H);
  assert.match(await insertItem(ALICE, p, H, { qty: 0 }), /check/i);
  assert.match(await insertItem(ALICE, p, H, { qty: -1 }), /check/i);
  assert.match(await insertItem(ALICE, p, H, { total: -5 }), /check/i);
  assert.match(await insertItem(ALICE, p, H, { unit: -5 }), /check/i);
  assert.match(await as(db, ALICE, () => errorOf(db, "insert into public.purchases (household_id, purchase_date, total_amount_cents) values ($1, '2026-11-10', -1)", [H])), /check/i);
  // Fractions of a cent are not accepted for integer columns.
  assert.ok(await insertItem(ALICE, p, H, { total: 1.5 }));
});

test("cents add up exactly", async () => {
  const p = await insertPurchase(ALICE, H, { total: 30 });
  await insertItem(ALICE, p, H, { name: "A", unit: 10, total: 10 });
  await insertItem(ALICE, p, H, { name: "B", unit: 20, total: 20 });
  const [{ sum }] = await as(db, ALICE, () => rows(db, "select sum(line_total_cents)::int as sum from public.purchase_line_items where purchase_id=$1", [p]));
  assert.equal(sum, 30);
});

test("a retried save with the same request id is rejected as a duplicate", async () => {
  const key = "11111111-1111-1111-1111-111111111111";
  const sql = "insert into public.purchases (household_id, purchase_date, total_amount_cents, client_request_id) values ($1, '2026-11-10', 100, $2)";
  assert.equal(await as(db, ALICE, () => errorOf(db, sql, [H, key])), null);
  assert.match(await as(db, ALICE, () => errorOf(db, sql, [H, key])), /duplicate|unique/i);
});

test("deleting a purchase keeps it and its items (soft); deleting a household removes everything", async () => {
  const p = await insertPurchase(ALICE, H);
  await insertItem(ALICE, p, H);
  await as(db, ALICE, () => db.query("select * from public.delete_purchase($1, $2)", [H, p]));
  assert.equal((await rows(db, "select 1 from public.purchase_line_items where purchase_id=$1", [p])).length, 1);

  const pb = await insertPurchase(BOB, HB);
  await insertItem(BOB, pb, HB);
  await as(db, BOB, () => db.query("delete from public.households where id=$1", [HB]));
  assert.equal((await rows(db, "select 1 from public.purchases where household_id=$1", [HB])).length, 0);
  assert.equal((await rows(db, "select 1 from public.purchase_line_items where household_id=$1", [HB])).length, 0);
});

test("signed-out visitors get no access", async () => {
  await as(db, "anon", async () => {
    assert.ok(await errorOf(db, "select * from public.purchases"));
    assert.ok(await errorOf(db, "select * from public.purchase_line_items"));
  });
});
