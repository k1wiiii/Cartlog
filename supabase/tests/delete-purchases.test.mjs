// Correcting the ledger: delete_purchase_line_item() and delete_purchase().
// Exact integer totals, the report follows, and no household can touch
// another's purchases (IDOR).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const ALICE_PARTNER = "00000000-0000-0000-0000-0000000000a2";
const BOB = "00000000-0000-0000-0000-0000000000b1"; // another household
let db, H, HB;
let n = 0;
const newKey = () => `77777777-7777-7777-7777-${String(++n).padStart(12, "0")}`;

const line = (name, total, extra = {}) => ({ item_name: name, quantity: 1, unit_price_cents: null, line_total_cents: total, ...extra });

async function savePurchase(user, household, { store = "Shop", date = "2026-11-10", total, items, image = null }) {
  return as(db, user, async () => {
    const r = await rows(db, "select * from public.save_purchase($1, null, $2, $3, $4, $5, $6, $7, true)", [
      household, newKey(), store, date, total, JSON.stringify(items), image,
    ]);
    return r[0].purchase_id;
  });
}
const itemsOf = (purchaseId) =>
  rows(db, "select id, item_name, line_total_cents, discount_cents from public.purchase_line_items where purchase_id = $1 order by sort_order", [purchaseId]);
const deletedAt = async (purchaseId) =>
  (await rows(db, "select deleted_at from public.purchases where id = $1", [purchaseId]))[0]?.deleted_at;
const totalOf = async (purchaseId) =>
  (await rows(db, "select total_amount_cents from public.purchases where id = $1", [purchaseId]))[0]?.total_amount_cents;
const deleteItem = (user, household, itemId) =>
  as(db, user, async () => (await rows(db, "select * from public.delete_purchase_line_item($1, $2)", [household, itemId]))[0]);
const report = (user, household) =>
  as(db, user, async () => (await rows(db, "select public.spending_report($1, '2026-11-01', '2026-11-30') as r", [household]))[0].r);

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, ALICE_PARTNER, "partner@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id, role) values ($1, $2, 'member')", [H, ALICE_PARTNER]);
});

test("deleting an item takes what was paid for it off the total, in exact cents", async () => {
  // 0.10 + 0.20 + 9.99 (with a 1.00 discount) + 0.03 tax/rounding not on any item = 9.32
  const id = await savePurchase(ALICE, H, {
    total: 932,
    items: [line("Gum", 10), line("Mint", 20), line("Cheese", 999, { discount_cents: 100 })],
  });
  const [gum, , cheese] = await itemsOf(id);

  const r = await deleteItem(ALICE_PARTNER, H, cheese.id); // any member may correct it
  assert.equal(r.purchase_deleted, false);
  assert.equal(Number(r.total_amount_cents), 33); // 932 - (999 - 100): the 0.03 extra stays
  assert.equal(Number(await totalOf(id)), 33);

  await deleteItem(ALICE, H, gum.id);
  assert.equal(Number(await totalOf(id)), 23);
  assert.deepEqual((await itemsOf(id)).map((i) => i.item_name), ["Mint"]);
});

test("the spending report shows the corrected total straight away", async () => {
  const before = await report(ALICE, H);
  const id = await savePurchase(ALICE, H, { store: "Report Mart", total: 1500, items: [line("Rice", 1200), line("Oops", 300)] });
  const added = await report(ALICE, H);
  assert.equal(BigInt(added.total_cents) - BigInt(before.total_cents), 1500n);

  const oops = (await itemsOf(id)).find((i) => i.item_name === "Oops");
  await deleteItem(ALICE, H, oops.id);
  const after = await report(ALICE, H);
  assert.equal(BigInt(after.total_cents) - BigInt(before.total_cents), 1200n);
  assert.equal(after.purchase_count, added.purchase_count);
});

test("deleting the last item soft-deletes the purchase", async () => {
  const id = await savePurchase(ALICE, H, { total: 450, items: [line("Only thing", 450)] });
  const [only] = await itemsOf(id);
  const r = await deleteItem(ALICE, H, only.id);
  assert.equal(r.purchase_deleted, true);
  assert.equal(r.purchase_id, id);
  assert.ok(await deletedAt(id)); // kept, marked deleted
});

test("the total never goes below zero", async () => {
  // A total typed lower than the items (e.g. a big voucher on the bill).
  const id = await savePurchase(ALICE, H, { total: 100, items: [line("A", 500), line("B", 500)] });
  const [a] = await itemsOf(id);
  await deleteItem(ALICE, H, a.id);
  assert.equal(Number(await totalOf(id)), 0);
});

test("deleting a whole purchase soft-deletes it (items kept), and returns its photo path", async () => {
  const photo = `${H}/2026/${"0".repeat(8)}-0000-4000-8000-${"1".repeat(12)}.jpg`;
  await as(db, ALICE, () => db.query("insert into storage.objects (bucket_id, name) values ('receipts', $1)", [photo]));
  const id = await savePurchase(ALICE, H, { total: 700, items: [line("X", 300), line("Y", 400)], image: photo });

  const r = await as(db, ALICE, async () => (await rows(db, "select * from public.delete_purchase($1, $2)", [H, id]))[0]);
  assert.equal(r.image_url, photo);
  assert.ok(await deletedAt(id));
  assert.equal((await itemsOf(id)).length, 2); // kept with it
  // A deleted purchase can't be changed, or its items deleted.
  assert.match(await as(db, ALICE, () => errorOf(db, "update public.purchases set store_name = 'x' where id = $1", [id])), /purchase_not_found/);
  const [x] = await itemsOf(id);
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.delete_purchase_line_item($1, $2)", [H, x.id])), /not_found/);
  // Deleting it again: not found.
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.delete_purchase($1, $2)", [H, id])), /purchase_not_found/);
});

test("another household can't delete or change anything (IDOR)", async () => {
  const id = await savePurchase(ALICE, H, { total: 800, items: [line("Milk", 300), line("Bread", 500)] });
  const [milk] = await itemsOf(id);

  // Bob, with Alice's household id: not a member.
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.delete_purchase_line_item($1, $2)", [H, milk.id])), /not_household_member/);
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.delete_purchase($1, $2)", [H, id])), /not_household_member/);
  // Bob, with his own household id and Alice's item / purchase ids: not found.
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.delete_purchase_line_item($1, $2)", [HB, milk.id])), /line_item_not_found/);
  assert.match(await as(db, BOB, () => errorOf(db, "select * from public.delete_purchase($1, $2)", [HB, id])), /purchase_not_found/);
  // Not signed in.
  assert.ok(await as(db, "anon", () => errorOf(db, "select * from public.delete_purchase($1, $2)", [H, id])));

  // Nothing changed.
  assert.equal(Number(await totalOf(id)), 800);
  assert.equal((await itemsOf(id)).length, 2);
});

test("an id that doesn't exist is 'not found', and nothing is changed", async () => {
  const missing = "00000000-0000-4000-8000-000000000000";
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.delete_purchase_line_item($1, $2)", [H, missing])), /line_item_not_found/);
  assert.match(await as(db, ALICE, () => errorOf(db, "select * from public.delete_purchase($1, $2)", [H, missing])), /purchase_not_found/);
});

test("both functions run as the caller (SECURITY INVOKER), not as the owner", async () => {
  const fns = await rows(db, "select proname, prosecdef from pg_proc where proname in ('delete_purchase_line_item', 'delete_purchase')");
  assert.equal(fns.length, 2);
  for (const f of fns) assert.equal(f.prosecdef, false, f.proname);
});
