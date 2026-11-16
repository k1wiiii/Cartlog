// Phase 4: inventory_items: allowed values, household-only access, and no
// link to purchases.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, affected, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const ALICE_PARTNER = "00000000-0000-0000-0000-0000000000a2";
const BOB = "00000000-0000-0000-0000-0000000000b1"; // another household
let db, H, HB;

const add = (user, household, values = {}) =>
  as(db, user, async () => {
    const v = { name: "Rice", ...values };
    const cols = Object.keys(v);
    const r = await rows(
      db,
      `insert into public.inventory_items (household_id, ${cols.join(", ")})
       values ($1, ${cols.map((_, i) => `$${i + 2}`).join(", ")}) returning *`,
      [household, ...Object.values(v)],
    );
    return r[0];
  });
const tryAdd = (user, household, values) => add(user, household, values).then(() => null, (e) => e.message);

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, ALICE_PARTNER, "partner@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [H, ALICE_PARTNER]);
});

test("new items default to 'available'; there are no categories any more", async () => {
  const item = await add(ALICE, H, { name: "Jasmine rice" });
  assert.equal(item.status, "available");
  assert.equal(item.last_purchased_date, null);
  assert.equal("category" in item, false); // dropped by 20261127000000_drop_inventory_category
  assert.match(await tryAdd(ALICE, H, { name: "Old style", category: "pantry" }), /column "category" .*does not exist/);
});

test("status only accepts the allowed values", async () => {
  for (const status of ["available", "running_low", "finished"]) {
    assert.equal(await tryAdd(ALICE, H, { name: `S ${status}`, status }), null, status);
  }
  assert.match(await tryAdd(ALICE, H, { name: "Bad status", status: "low" }), /status_check/);
  assert.match(await tryAdd(ALICE, H, { name: "Null status", status: null }), /null value/);
});

test("names are required, and the same name can't be added twice in a household", async () => {
  assert.match(await tryAdd(ALICE, H, { name: "   " }), /check/);
  await add(ALICE, H, { name: "Milk" });
  assert.match(await tryAdd(ALICE_PARTNER, H, { name: "  milk " }), /duplicate key/);
  // Another household can have its own "Milk".
  assert.equal(await tryAdd(BOB, HB, { name: "Milk" }), null);
});

test("the whole household can read and update; updated_at moves", async () => {
  const item = await add(ALICE, H, { name: "Eggs" });
  const seen = await as(db, ALICE_PARTNER, () => rows(db, "select id from public.inventory_items where id=$1", [item.id]));
  assert.equal(seen.length, 1);
  const [updated] = await as(db, ALICE_PARTNER, () =>
    rows(db, "update public.inventory_items set status='running_low', last_purchased_date='2026-11-12' where id=$1 returning *", [item.id]),
  );
  assert.equal(updated.status, "running_low");
  assert.ok(updated.updated_at >= item.updated_at);
});

test("other households can't read, add to, change or delete your inventory", async () => {
  const item = await add(ALICE, H, { name: "Bread" });
  assert.deepEqual(await as(db, BOB, () => rows(db, "select * from public.inventory_items where household_id=$1", [H])), []);
  assert.match(await tryAdd(BOB, H, { name: "Sneaky" }), /row-level security/);
  assert.equal(await as(db, BOB, () => affected(db, "update public.inventory_items set status='finished' where id=$1", [item.id])), 0);
  assert.equal(await as(db, BOB, () => affected(db, "update public.inventory_items set deleted_at=now() where id=$1", [item.id])), 0);
  assert.ok(await as(db, BOB, () => errorOf(db, "delete from public.inventory_items where id=$1", [item.id]))); // no hard deletes at all
  const [still] = await rows(db, "select status from public.inventory_items where id=$1", [item.id]);
  assert.equal(still.status, "available");
});

test("an item can't be moved to another household", async () => {
  const item = await add(ALICE, H, { name: "Oats" });
  assert.match(
    await as(db, ALICE, () => errorOf(db, "update public.inventory_items set household_id=$2 where id=$1", [item.id, HB])),
    /permission denied/,
  );
});

test("signed-out users get nothing", async () => {
  assert.ok(await as(db, "anon", () => errorOf(db, "select * from public.inventory_items")));
  assert.ok(await as(db, "anon", () => errorOf(db, "insert into public.inventory_items (household_id, name) values ($1, 'x')", [H])));
});

test("inventory and purchases are independent: no foreign key, deleting one leaves the other", async () => {
  const fks = await rows(
    db,
    `select ccu.table_name as refers_to
       from information_schema.table_constraints tc
       join information_schema.constraint_column_usage ccu using (constraint_schema, constraint_name)
      where tc.table_schema = 'public' and tc.table_name = 'inventory_items' and tc.constraint_type = 'FOREIGN KEY'`,
  );
  assert.deepEqual(fks.map((f) => f.refers_to), ["households"]);

  // A purchase of rice, and rice in the inventory.
  const [purchase] = await as(db, ALICE, () =>
    rows(db, "select * from public.save_purchase($1, null, gen_random_uuid(), 'FairPrice', '2026-11-12', 1150, $2, null, true)", [
      H,
      JSON.stringify([{ item_name: "Songhe Rice 5kg", quantity: 1, unit_price_cents: 1150, line_total_cents: 1150 }]),
    ]),
  );
  const item = await add(ALICE, H, { name: "Songhe rice", last_purchased_date: "2026-11-12" });

  // Finishing, then deleting, the inventory item leaves the purchase alone.
  await as(db, ALICE, () => rows(db, "update public.inventory_items set status='finished' where id=$1", [item.id]));
  await as(db, ALICE, () => rows(db, "update public.inventory_items set deleted_at=now() where id=$1", [item.id]));
  const [{ c: lines }] = await rows(db, "select count(*)::int as c from public.purchase_line_items where purchase_id=$1", [purchase.purchase_id]);
  assert.equal(lines, 1);

  // Deleting a purchase leaves the inventory alone.
  const other = await add(ALICE, H, { name: "Soy sauce" });
  await as(db, ALICE, () => rows(db, "select * from public.delete_purchase($1, $2)", [H, purchase.purchase_id]));
  assert.equal((await rows(db, "select 1 from public.inventory_items where id=$1", [other.id])).length, 1);
});

// --- add_items_to_inventory() ------------------------------------------------

const addBought = (user, household, date, items) =>
  as(db, user, async () => (await rows(db, "select * from public.add_items_to_inventory($1, $2, $3)", [household, date, JSON.stringify(items)]))[0]);
const findItem = async (household, name) =>
  (await rows(db, "select * from public.inventory_items where household_id=$1 and lower(name)=lower($2)", [household, name]))[0];

test("bought items are added, and a finished item becomes available again", async () => {
  await add(ALICE, H, { name: "Fresh Milk", status: "finished", last_purchased_date: "2026-11-01" });
  const r = await addBought(ALICE, H, "2026-11-12", [{ name: "  fresh   milk " }, { name: "Kaya" }, { name: "Kaya" }]);
  assert.deepEqual(r, { added: 1, restocked: 1 });
  const milk = await findItem(H, "Fresh Milk");
  assert.equal(milk.status, "available");
  assert.equal(milk.name, "Fresh Milk"); // kept
  assert.equal(milk.last_purchased_date.toISOString?.().slice(0, 10) ?? milk.last_purchased_date, "2026-11-12");
  const kaya = await findItem(H, "Kaya");
  assert.equal(kaya.status, "available");
});

test("an older receipt scanned late doesn't undo a newer change", async () => {
  await add(ALICE, H, { name: "Butter", status: "finished", last_purchased_date: "2026-11-10" });
  const r = await addBought(ALICE, H, "2026-11-02", [{ name: "Butter" }]);
  assert.deepEqual(r, { added: 0, restocked: 1 }); // matched, but...
  const butter = await findItem(H, "Butter");
  assert.equal(butter.status, "finished"); // ...the newer "finished" stays
  assert.equal(Number(butter.quantity), 1);
  assert.equal(butter.last_purchased_date.toISOString?.().slice(0, 10) ?? butter.last_purchased_date, "2026-11-10");
});

test("only into your own household, with valid input", async () => {
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.add_items_to_inventory($1, '2026-11-12', $2)", [H, '[{"name":"Sneaky"}]'])), /row-level security/);
  assert.equal(await findItem(H, "Sneaky"), undefined);
  // An old client still sending a category: the extra key is simply ignored.
  assert.deepEqual(await addBought(ALICE, H, "2026-11-12", [{ name: "Old client item", category: "fridge" }]), { added: 1, restocked: 0 });
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.add_items_to_inventory($1, null, '[]')", [H])), /missing_purchase_date/);
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.add_items_to_inventory($1, '2026-11-12', '{}')", [H])), /invalid_items/);
  assert.ok(await as(db, "anon", () => errorOf(db, "select * from public.add_items_to_inventory($1, '2026-11-12', '[]')", [H])));
});
