// Fixes from the Phase 1-4 audit: line totals, scan limit, atomic receipt
// save, keeping an admin, and cleaning up abandoned receipt photos.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, affected, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1"; // admin of H
const ALICE_PARTNER = "00000000-0000-0000-0000-0000000000a2"; // member of H
const BOB = "00000000-0000-0000-0000-0000000000b1"; // admin of HB
let db, H, HB;
let n = 0;
const newKey = () => `55555555-5555-5555-5555-${String(++n).padStart(12, "0")}`;
const photo = (household = H) => `${household}/2026/${newKey()}.jpg`;
const line = (name, total, extra = {}) => ({ item_name: name, quantity: 1, unit_price_cents: total, line_total_cents: total, ...extra });

async function upload(user, path, ageHours = 0) {
  await as(db, user, () => db.query("insert into storage.objects (bucket_id, name) values ('receipts', $1)", [path]));
  if (ageHours) await db.query(`update storage.objects set created_at = now() - interval '${ageHours} hours' where name = $1`, [path]);
}

function saveReceipt(user, { household = H, key = newKey(), total = 1000, date = "2026-11-10", items, image, names = [], inventory = [] }) {
  return as(db, user, async () => {
    try {
      const r = await rows(db, "select * from public.save_receipt_purchase($1, $2, $3, $4, $5, $6, $7, true, $8, $9)", [
        household, key, `Shop ${n}`, date, total, JSON.stringify(items), image, JSON.stringify(names), JSON.stringify(inventory),
      ]);
      return { ok: true, ...r[0] };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, ALICE_PARTNER, "partner@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [H, ALICE_PARTNER]);
});

// M1 -------------------------------------------------------------------------------

test("a line's total must equal quantity x unit price", async () => {
  const save = (items) =>
    as(db, ALICE, () => errorOf(db, "select * from public.save_purchase($1, null, $2, 'FairPrice', '2026-11-10', 690, $3, null, true)", [H, newKey(), JSON.stringify(items)]));
  assert.equal(await save([line("Milk", 345, { quantity: 2, line_total_cents: 690 })]), null);
  assert.match(await save([line("Milk", 345, { quantity: 2, line_total_cents: 99900 })]), /line_total_matches/);
  // Rounded half up: 1.5 x 3 cents = 4.5 -> 5.
  assert.equal(await save([line("Chilli", 3, { quantity: 1.5, line_total_cents: 5 })]), null);
  // No unit price: the line total is the amount.
  assert.equal(await save([line("Bag", null, { quantity: 3, line_total_cents: 20 })]), null);
});

// M2 -------------------------------------------------------------------------------

test("scans are limited per household per day, and only for members", async () => {
  const claim = (user, household) => as(db, user, () => rows(db, "select public.claim_receipt_scan($1) as left", [household]));
  assert.equal((await claim(ALICE, H))[0].left, 59);
  assert.equal((await claim(ALICE_PARTNER, H))[0].left, 58); // shared by the household
  await db.query(
    "insert into private.receipt_scans (household_id, created_at) select $1, now() - interval '1 minute' from generate_series(1, 58)",
    [H],
  );
  assert.match(await as(db, ALICE, () => errorOf(db, "select public.claim_receipt_scan($1)", [H])), /scan_limit_reached/);
  // Yesterday's scans no longer count.
  await db.query("update private.receipt_scans set created_at = now() - interval '25 hours' where household_id = $1", [H]);
  assert.equal((await claim(ALICE, H))[0].left, 59);
  // Not your household, not signed in, and no direct access to the log.
  assert.match(await as(db, BOB, () => errorOf(db, "select public.claim_receipt_scan($1)", [H])), /not_household_member/);
  assert.ok(await as(db, "anon", () => errorOf(db, "select public.claim_receipt_scan($1)", [H])));
  assert.ok(await as(db, ALICE, () => errorOf(db, "select * from private.receipt_scans")));
});

// M3 -------------------------------------------------------------------------------

test("a receipt save stores the purchase, names and inventory together", async () => {
  const image = photo();
  await upload(ALICE, image);
  const r = await saveReceipt(ALICE, {
    image,
    total: 345,
    items: [line("Fresh milk", 345)],
    names: [{ receipt_text: "MAGNOLIA FR MLK", item_name: "Fresh milk" }],
    inventory: [{ name: "Fresh milk" }],
  });
  assert.equal(r.ok, true, r.error);
  assert.equal((await rows(db, "select preferred_name from public.household_dictionary where household_id=$1 and original_receipt_text='MAGNOLIA FR MLK'", [H]))[0].preferred_name, "Fresh milk");
  assert.equal((await rows(db, "select status from public.inventory_items where household_id=$1 and name='Fresh milk'", [H]))[0].status, "available");
});

test("if the names or inventory part fails, the purchase isn't saved either", async () => {
  const image = photo();
  await upload(ALICE, image);
  const before = (await rows(db, "select count(*)::int as c from public.purchases where household_id=$1", [H]))[0].c;
  const r = await saveReceipt(ALICE, {
    image,
    items: [line("Bread", 1000)],
    // Over the 200-item limit: the inventory step fails (invalid_items).
    inventory: Array.from({ length: 201 }, (_, i) => ({ name: `Bread ${i}` })),
  });
  assert.equal(r.ok, false);
  assert.equal((await rows(db, "select count(*)::int as c from public.purchases where household_id=$1", [H]))[0].c, before);
  assert.equal((await rows(db, "select 1 from public.purchases where image_url=$1", [image])).length, 0);
});

test("if only the dictionary part fails, the purchase and inventory are still saved", async () => {
  const image = photo();
  await upload(ALICE, image);
  const r = await saveReceipt(ALICE, {
    image,
    total: 420,
    items: [line("Oat milk", 420)],
    // Over the 200-name limit: the dictionary step fails (invalid_names).
    names: Array.from({ length: 201 }, (_, i) => ({ receipt_text: `OAT MLK ${i}`, item_name: "Oat milk" })),
    inventory: [{ name: "Oat milk" }],
  });
  assert.equal(r.ok, true, r.error);
  assert.equal((await rows(db, "select 1 from public.purchases where image_url=$1", [image])).length, 1);
  assert.equal((await rows(db, "select 1 from public.inventory_items where household_id=$1 and name='Oat milk'", [H])).length, 1);
  assert.equal((await rows(db, "select 1 from public.household_dictionary where original_receipt_text like 'OAT MLK%'")).length, 0);
});

test("a retried receipt save returns the first purchase and changes nothing", async () => {
  const image = photo();
  await upload(ALICE, image);
  const key = newKey();
  const args = { key, image, total: 280, items: [line("Kaya", 280)], inventory: [{ name: "Kaya" }] };
  const first = await saveReceipt(ALICE, args);
  await as(db, ALICE, () => rows(db, "update public.inventory_items set status='finished' where household_id=$1 and name='Kaya'", [H]));
  const retry = await saveReceipt(ALICE, args);
  assert.equal(retry.purchase_id, first.purchase_id);
  assert.equal(retry.already_saved, true);
  // The retry didn't flip the item back to available.
  assert.equal((await rows(db, "select status from public.inventory_items where household_id=$1 and name='Kaya'", [H]))[0].status, "finished");
});

test("receipt saves stay inside your household", async () => {
  const bobPhoto = photo(HB);
  await upload(BOB, bobPhoto);
  const r = await saveReceipt(ALICE, { household: HB, image: bobPhoto, items: [line("x", 1000)] });
  assert.equal(r.ok, false);
});

// L2 -------------------------------------------------------------------------------

test("the last admin can't leave or step down while others remain", async () => {
  assert.match(
    await as(db, ALICE, () => errorOf(db, "delete from public.household_members where household_id=$1 and user_id=$2", [H, ALICE])),
    /last_admin/,
  );
  assert.match(
    await as(db, ALICE, () => errorOf(db, "update public.household_members set role='member' where household_id=$1 and user_id=$2", [H, ALICE])),
    /last_admin/,
  );
  // With a second admin, the first may step down.
  await as(db, ALICE, () => rows(db, "update public.household_members set role='admin' where household_id=$1 and user_id=$2", [H, ALICE_PARTNER]));
  assert.equal(await as(db, ALICE, () => affected(db, "update public.household_members set role='member' where household_id=$1 and user_id=$2", [H, ALICE])), 1);
  // Members can still leave freely; restore roles for later tests.
  await as(db, ALICE_PARTNER, () => rows(db, "update public.household_members set role='admin' where household_id=$1 and user_id=$2", [H, ALICE]));
});

test("an admin alone in a household can leave, and households and accounts can still be deleted", async () => {
  const solo = "00000000-0000-0000-0000-0000000000c1";
  await signUp(db, solo, "solo@x.test");
  const HS = await as(db, solo, async () => (await rows(db, `select public.create_household('Solo') as id`))[0].id);
  assert.equal(await as(db, solo, () => affected(db, "delete from public.household_members where household_id=$1 and user_id=$2", [HS, solo])), 1);

  const owner = "00000000-0000-0000-0000-0000000000c2";
  const member = "00000000-0000-0000-0000-0000000000c3";
  await signUp(db, owner, "owner@x.test");
  await signUp(db, member, "member@x.test");
  const HD = await as(db, owner, async () => (await rows(db, `select public.create_household('To delete') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [HD, member]);
  assert.equal(await as(db, owner, () => affected(db, "delete from public.households where id=$1", [HD])), 1);

  const leaver = "00000000-0000-0000-0000-0000000000c4";
  const stays = "00000000-0000-0000-0000-0000000000c5";
  await signUp(db, leaver, "leaver@x.test");
  await signUp(db, stays, "stays@x.test");
  const HL = await as(db, leaver, async () => (await rows(db, `select public.create_household('Account deleted') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [HL, stays]);
  await db.query("delete from auth.users where id=$1", [leaver]); // account deletion cascades
  assert.equal((await rows(db, "select 1 from public.household_members where user_id=$1", [leaver])).length, 0);
});

// L4 -------------------------------------------------------------------------------

test("abandoned photos over an hour old can be deleted; recent or saved ones can't", async () => {
  const del = (user, path) => as(db, user, () => affected(db, "delete from storage.objects where bucket_id='receipts' and name=$1", [path]));

  const abandoned = photo();
  await upload(ALICE, abandoned, 3);
  assert.equal(await del(BOB, abandoned), 0); // not Bob's household
  assert.equal(await del(ALICE_PARTNER, abandoned), 1);

  const recent = photo(); // someone may still be reviewing it
  await upload(ALICE, recent);
  assert.equal(await del(ALICE, recent), 0);

  const saved = photo();
  await upload(ALICE, saved, 3);
  const r = await saveReceipt(ALICE, { image: saved, total: 500, items: [line("Eggs", 500)] });
  assert.equal(r.ok, true, r.error);
  assert.equal(await del(ALICE, saved), 0); // kept as evidence of the expense
});
