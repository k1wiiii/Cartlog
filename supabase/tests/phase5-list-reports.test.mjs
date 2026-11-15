// Phase 5: shopping list (RLS, who/when stamps, no duplicates, one-tap from
// the inventory, no links to the ledger) and spending_report() (exact sums).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, affected, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const ALICE_PARTNER = "00000000-0000-0000-0000-0000000000a2";
const BOB = "00000000-0000-0000-0000-0000000000b1"; // another household
let db, H, HB;
let n = 0;
const newKey = () => `66666666-6666-6666-6666-${String(++n).padStart(12, "0")}`;

const addItem = (user, household, name, note = null) =>
  as(db, user, async () => (await rows(db, "select * from public.add_shopping_list_item($1, $2, $3)", [household, name, note]))[0]);

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, ALICE_PARTNER, "partner@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query("insert into public.users (id, email) values ($1, 'partner@x.test') on conflict do nothing", [ALICE_PARTNER]);
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [H, ALICE_PARTNER]);
});

// Shopping list: table and RLS ------------------------------------------------------

test("RLS is on, and the list has no foreign key to purchases, line items or the inventory", async () => {
  const [{ relrowsecurity }] = await rows(db, "select relrowsecurity from pg_class where oid = 'public.shopping_list_items'::regclass");
  assert.equal(relrowsecurity, true);
  const refs = (
    await rows(
      db,
      "select confrelid::regclass::text as ref, confdeltype from pg_constraint where conrelid = 'public.shopping_list_items'::regclass and contype = 'f'",
    )
  ).map((r) => r.ref).sort();
  assert.deepEqual(refs, ["households", "users", "users"]);
  // And nothing references the list.
  assert.equal((await rows(db, "select 1 from pg_constraint where confrelid = 'public.shopping_list_items'::regclass")).length, 0);
});

test("members add items; who added it comes from the session", async () => {
  const r = await addItem(ALICE, H, "  Fresh   milk ", " 2 bottles ");
  assert.equal(r.already_on_list, false);
  const [item] = await rows(db, "select * from public.shopping_list_items where id = $1", [r.item_id]);
  assert.equal(item.name, "Fresh milk");
  assert.equal(item.note, "2 bottles");
  assert.equal(item.added_by, ALICE);
  assert.equal(item.checked, false);
  // The partner sees it too; Bob and anon don't.
  assert.equal((await as(db, ALICE_PARTNER, () => rows(db, "select id from public.shopping_list_items where id = $1", [r.item_id]))).length, 1);
  assert.equal((await as(db, BOB, () => rows(db, "select id from public.shopping_list_items"))).length, 0);
  assert.ok(await as(db, "anon", () => errorOf(db, "select id from public.shopping_list_items")));
});

test("another household's list can't be read, added to, changed or deleted", async () => {
  const { item_id } = await addItem(ALICE, H, "Eggs");
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.add_shopping_list_item($1, 'Chips')", [H])), /not_household_member/);
  assert.ok(await as(db, BOB, () => errorOf(db, "insert into public.shopping_list_items (household_id, name) values ($1, 'Chips')", [H])));
  assert.equal(await as(db, BOB, () => affected(db, "update public.shopping_list_items set checked = true where id = $1", [item_id])), 0);
  assert.equal(await as(db, BOB, () => affected(db, "delete from public.shopping_list_items where id = $1", [item_id])), 0);
  assert.equal((await rows(db, "select checked from public.shopping_list_items where id = $1", [item_id]))[0].checked, false);
  assert.ok(await as(db, "anon", () => errorOf(db, "select * from public.add_shopping_list_item($1, 'Chips')", [H])));
});

test("items can't be moved to another household or have their stamps forged", async () => {
  const { item_id } = await addItem(ALICE, H, "Butter");
  assert.ok(await as(db, ALICE, () => errorOf(db, "update public.shopping_list_items set household_id = $1 where id = $2", [HB, item_id])));
  assert.ok(await as(db, ALICE, () => errorOf(db, "update public.shopping_list_items set checked_by = $1 where id = $2", [BOB, item_id])));
  assert.ok(await as(db, ALICE, () => errorOf(db, "update public.shopping_list_items set added_by = $1 where id = $2", [BOB, item_id])));
  assert.ok(
    await as(db, ALICE, () =>
      errorOf(db, "insert into public.shopping_list_items (household_id, name, added_by) values ($1, 'x', $2)", [H, BOB]),
    ),
  );
});

test("ticking records when and by whom; unticking clears it", async () => {
  const { item_id } = await addItem(ALICE, H, "Bread");
  assert.equal(await as(db, ALICE_PARTNER, () => affected(db, "update public.shopping_list_items set checked = true where id = $1", [item_id])), 1);
  let [item] = await rows(db, "select * from public.shopping_list_items where id = $1", [item_id]);
  assert.equal(item.checked, true);
  assert.ok(item.checked_at);
  assert.equal(item.checked_by, ALICE_PARTNER);
  // Ticking again (another phone, same tap) keeps the first stamp.
  const firstAt = item.checked_at.getTime();
  await as(db, ALICE, () => rows(db, "update public.shopping_list_items set checked = true where id = $1", [item_id]));
  [item] = await rows(db, "select * from public.shopping_list_items where id = $1", [item_id]);
  assert.equal(item.checked_at.getTime(), firstAt);
  assert.equal(item.checked_by, ALICE_PARTNER);
  await as(db, ALICE, () => rows(db, "update public.shopping_list_items set checked = false where id = $1", [item_id]));
  [item] = await rows(db, "select * from public.shopping_list_items where id = $1", [item_id]);
  assert.equal(item.checked_at, null);
  assert.equal(item.checked_by, null);
});

test("no duplicates: the same name returns the open item, and a ticked one is unticked", async () => {
  const first = await addItem(ALICE, H, "Kaya");
  const again = await addItem(ALICE_PARTNER, H, " KAYA ");
  assert.equal(again.item_id, first.item_id);
  assert.equal(again.already_on_list, true);

  await as(db, ALICE, () => rows(db, "update public.shopping_list_items set checked = true where id = $1", [first.item_id]));
  const needed = await addItem(ALICE, H, "kaya");
  assert.equal(needed.item_id, first.item_id);
  assert.equal(needed.already_on_list, false);
  const [item] = await rows(db, "select checked, name from public.shopping_list_items where id = $1", [first.item_id]);
  assert.equal(item.checked, false);
  assert.equal(item.name, "kaya");

  // A direct second open "Kaya" is refused by the unique index.
  assert.match(
    await as(db, ALICE, () => errorOf(db, "insert into public.shopping_list_items (household_id, name) values ($1, 'Kaya')", [H])),
    /shopping_list_items_open_name_key|duplicate key/,
  );
  // The same name in another household is fine.
  assert.equal((await addItem(BOB, HB, "Kaya")).already_on_list, false);
});

test("names and notes are checked", async () => {
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.add_shopping_list_item($1, '   ')", [H])), /invalid_name/);
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.add_shopping_list_item($1, $2)", [H, "x".repeat(121)])), /invalid_name/);
  assert.ok(await as(db, ALICE, () => errorOf(db, "select * from public.add_shopping_list_item($1, $2)", [H, "bad\u0007name"])));
  assert.ok(await as(db, ALICE, () => errorOf(db, "select * from public.add_shopping_list_item($1, 'Tea', $2)", [H, "n".repeat(61)])));
});

test("a household's list is capped at 500 items", async () => {
  const [{ c }] = await rows(db, "select count(*)::int as c from public.shopping_list_items where household_id = $1", [HB]);
  await db.query(
    "insert into public.shopping_list_items (household_id, name) select $1, 'filler ' || g from generate_series(1, $2::int) g",
    [HB, 500 - c],
  );
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.add_shopping_list_item($1, 'One more')", [HB])), /list_full/);
  await db.query("delete from public.shopping_list_items where household_id = $1 and name like 'filler %'", [HB]);
});

// One tap from the inventory ---------------------------------------------------------

test("one tap adds an inventory item's name; other households' items are 'not found'", async () => {
  const [inv] = await as(db, ALICE, () =>
    rows(db, "insert into public.inventory_items (household_id, name, status) values ($1, 'Jasmine rice', 'finished') returning id", [H]),
  );
  const r = await as(db, ALICE_PARTNER, async () => (await rows(db, "select * from public.add_inventory_item_to_list($1, $2)", [H, inv.id]))[0]);
  assert.equal(r.name, "Jasmine rice");
  assert.equal(r.already_on_list, false);
  const again = await as(db, ALICE, async () => (await rows(db, "select * from public.add_inventory_item_to_list($1, $2)", [H, inv.id]))[0]);
  assert.equal(again.already_on_list, true);
  assert.equal(again.item_id, r.item_id);

  // Bob, with his own household and Alice's inventory id: not found.
  assert.match(
    await as(db, BOB, () => errorOf(db, "select * from public.add_inventory_item_to_list($1, $2)", [HB, inv.id])),
    /inventory_item_not_found/,
  );
  // Bob naming Alice's household: refused.
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.add_inventory_item_to_list($1, $2)", [H, inv.id])), /not_household_member/);

  // Deleting the inventory item leaves the list item alone (no link).
  await as(db, ALICE, () => rows(db, "delete from public.inventory_items where id = $1", [inv.id]));
  assert.equal((await rows(db, "select 1 from public.shopping_list_items where id = $1", [r.item_id])).length, 1);
});

// Spending report ----------------------------------------------------------------------

const line = (name, total, extra = {}) => ({ item_name: name, quantity: 1, unit_price_cents: null, line_total_cents: total, ...extra });

async function savePurchase(user, household, { store, date, total, items }) {
  return as(db, user, async () => {
    const r = await rows(db, "select * from public.save_purchase($1, null, $2, $3, $4, $5, $6, null, true)", [
      household, newKey(), store, date, total, JSON.stringify(items),
    ]);
    return r[0].purchase_id;
  });
}
const report = (user, household, from, to) =>
  as(db, user, async () => (await rows(db, "select public.spending_report($1, $2, $3) as r", [household, from, to]))[0].r);

test("the report adds up exactly, by store, category and month", async () => {
  // Milk is in the fridge; rice in the pantry; bananas aren't in the inventory.
  await as(db, ALICE, () =>
    rows(db, "insert into public.inventory_items (household_id, name, category) values ($1, 'Fresh milk', 'fridge'), ($1, 'Rice', 'pantry')", [H]),
  );
  // FairPrice: milk 3.45 + rice 12.90 - 1.00 line discount = 15.35 paid.
  await savePurchase(ALICE, H, {
    store: "FairPrice", date: "2026-10-03", total: 1535,
    items: [line("fresh  MILK", 345), line("Rice", 1290, { discount_cents: 100 })],
  });
  // " fairprice " is the same store. 10 cents, three times: 0.1+0.1+0.1 must be exactly 0.30.
  for (const d of ["2026-10-10", "2026-10-11", "2026-10-12"]) {
    await savePurchase(ALICE_PARTNER, H, { store: " fairprice ", date: d, total: 10, items: [line("Bananas", 10)] });
  }
  // Sheng Siong with a bill-wide 0.50 off: lines 5.00, paid 4.50.
  await savePurchase(ALICE, H, { store: "Sheng Siong", date: "2026-10-20", total: 450, items: [line("Rice", 500)] });
  // No store and no items (e.g. typed in before items were required).
  await db.query(
    "insert into public.purchases (household_id, store_name, purchase_date, total_amount_cents, created_by_user_id) values ($1, null, '2026-10-31', 777, null)",
    [H],
  );
  // Outside the range, and another currency: not counted.
  await savePurchase(ALICE, H, { store: "FairPrice", date: "2026-11-01", total: 99999, items: [line("Rice", 99999)] });
  await db.query(
    "insert into public.purchases (household_id, store_name, purchase_date, currency, total_amount_cents, created_by_user_id) values ($1, 'KL shop', '2026-10-05', 'MYR', 5000, null)",
    [H],
  );
  // Another household's spending: never counted.
  await savePurchase(BOB, HB, { store: "FairPrice", date: "2026-10-03", total: 123456, items: [line("Rice", 123456)] });

  const r = await report(ALICE, H, "2026-10-01", "2026-10-31");
  assert.equal(r.total_cents, "2792"); // 1535 + 30 + 450 + 777
  assert.equal(r.purchase_count, 6);
  assert.equal(typeof r.total_cents, "string"); // never a JSON number

  const store = Object.fromEntries(r.by_store.map((s) => [s.store ?? "(none)", s.amount_cents]));
  assert.deepEqual(store, { FairPrice: "1565", "Sheng Siong": "450", "(none)": "777" });

  const cat = Object.fromEntries(r.by_category.map((c) => [c.category, c.amount_cents]));
  // fridge: milk 345. pantry: rice 1190 + 500. unsorted: bananas 30.
  // adjustments: -50 (bill-wide) + 777 (no items) = 727.
  assert.deepEqual(cat, { fridge: "345", pantry: "1690", unsorted: "30", adjustments: "727" });
  const sum = r.by_category.reduce((acc, c) => acc + BigInt(c.amount_cents), 0n);
  assert.equal(sum, BigInt(r.total_cents)); // categories add up to the total exactly

  assert.deepEqual(r.by_month, [{ month: "2026-10", amount_cents: "2792", purchase_count: 6 }]);
  assert.equal(r.by_store[0].store, "FairPrice");
  assert.equal(r.by_store[0].share_bp, "5605"); // 1565 / 2792 = 56.05%
});

test("re-sorting an inventory item re-sorts its past spending, without touching purchases", async () => {
  await as(db, ALICE, () => rows(db, "update public.inventory_items set category = 'freezer' where household_id = $1 and name = 'Fresh milk'", [H]));
  const r = await report(ALICE, H, "2026-10-01", "2026-10-31");
  const cat = Object.fromEntries(r.by_category.map((c) => [c.category, c.amount_cents]));
  assert.equal(cat.freezer, "345");
  assert.equal(cat.fridge, undefined);
  assert.equal(r.total_cents, "2792");
});

test("very large totals stay exact (beyond what a float can hold to the cent)", async () => {
  const BIG = 99_999_999_999; // the largest purchase allowed, in cents
  for (let i = 0; i < 3; i++) {
    await savePurchase(BOB, HB, { store: "Big", date: "2025-01-0" + (i + 1), total: BIG, items: [line("Gold", BIG)] });
  }
  const r = await report(BOB, HB, "2025-01-01", "2025-01-31");
  assert.equal(r.total_cents, String(BigInt(BIG) * 3n)); // "299999999997"
});

test("the report is only for your own household, with a sensible date range", async () => {
  assert.match(await as(db, BOB, () => errorOf(db, "select public.spending_report($1, '2026-10-01', '2026-10-31')", [H])), /not_household_member/);
  assert.ok(await as(db, "anon", () => errorOf(db, "select public.spending_report($1, '2026-10-01', '2026-10-31')", [H])));
  assert.match(await as(db, ALICE, () => errorOf(db, "select public.spending_report($1, '2026-10-31', '2026-10-01')", [H])), /invalid_date_range/);
  assert.match(await as(db, ALICE, () => errorOf(db, "select public.spending_report($1, '1990-01-01', '2026-10-01')", [H])), /invalid_date_range/);
  assert.match(await as(db, ALICE, () => errorOf(db, "select public.spending_report($1, '2026-10-01', '2026-10-31', 'sgd')", [H])), /invalid_currency/);
  // An empty month is all zeros, not an error.
  const empty = await report(ALICE, H, "2020-01-01", "2020-01-31");
  assert.equal(empty.total_cents, "0");
  assert.deepEqual(empty.by_store, []);
  assert.deepEqual(empty.by_category, []);
});

test("deleting a purchase never touches the shopping list, and the reverse", async () => {
  const { item_id } = await addItem(ALICE, H, "Cheese");
  const pid = await savePurchase(ALICE, H, { store: "Cold Storage", date: "2026-09-01", total: 900, items: [line("Cheese", 900)] });
  await as(db, ALICE, () => rows(db, "delete from public.purchases where id = $1", [pid]));
  assert.equal((await rows(db, "select 1 from public.shopping_list_items where id = $1", [item_id])).length, 1);

  const pid2 = await savePurchase(ALICE, H, { store: "Cold Storage", date: "2026-09-02", total: 900, items: [line("Cheese", 900)] });
  await as(db, ALICE, () => rows(db, "delete from public.shopping_list_items where id = $1", [item_id]));
  assert.equal((await rows(db, "select 1 from public.purchases where id = $1", [pid2])).length, 1);
});
