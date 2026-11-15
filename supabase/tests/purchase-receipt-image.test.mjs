// Phase 3: purchases.image_url and the duplicate-receipt check in save_purchase().
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const ALICE2 = "00000000-0000-0000-0000-0000000000a2"; // same household as Alice
const BOB = "00000000-0000-0000-0000-0000000000b1";
let db, H, HB;
let n = 0;
const uuid = (prefix) => `${prefix}-3333-3333-3333-${String(++n).padStart(12, "0")}`;
const newKey = () => uuid("33333333");
const photoPath = (household) => `${household}/2026/${uuid("44444444")}.jpg`;
const items = [{ item_name: "Milk", quantity: 1, line_total_cents: 2435 }];

async function save(user, { household = H, key = newKey(), store = "FairPrice", date = "2026-11-12", total = 2435, image = null, confirm = false } = {}) {
  return as(db, user, async () => {
    try {
      const [r] = await rows(db, "select * from public.save_purchase($1, null, $2, $3, $4, $5, $6, $7, $8)", [
        household, key, store, date, total, JSON.stringify(items), image, confirm,
      ]);
      return { ok: true, ...r };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

// Puts a photo in the bucket the way the app does (as a household member).
const upload = (user, path) =>
  as(db, user, () => db.query("insert into storage.objects (bucket_id, name) values ('receipts', $1)", [path]));
const count = async (household) =>
  (await rows(db, "select count(*)::int as c from public.purchases where household_id=$1", [household]))[0].c;

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, ALICE2, "alice2@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id, role) values ($1, $2, 'member')", [H, ALICE2]);
});

test("saves a receipt purchase with its photo path", async () => {
  const path = photoPath(H);
  await upload(ALICE, path);
  const r = await save(ALICE, { image: path, store: "Photo Mart" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.duplicate_of, null);
  const [p] = await rows(db, "select image_url from public.purchases where id=$1", [r.purchase_id]);
  assert.equal(p.image_url, path);
});

test("same store + date + total is flagged, nothing is saved until confirmed", async () => {
  const first = await save(ALICE, { store: "Sheng Siong", total: 5000 });
  assert.equal(first.ok, true, first.error);
  const before = await count(H);

  // Another member, different spacing/case: still the same receipt.
  const dup = await save(ALICE2, { store: "  sheng   SIONG ", total: 5000 });
  assert.equal(dup.ok, true, dup.error);
  assert.equal(dup.purchase_id, null);
  assert.equal(dup.duplicate_of, first.purchase_id);
  assert.equal(await count(H), before, "nothing saved");

  // The person confirms: saved as a separate purchase.
  const confirmed = await save(ALICE2, { store: "  sheng   SIONG ", total: 5000, confirm: true });
  assert.ok(confirmed.purchase_id);
  assert.equal(confirmed.duplicate_of, null);
  assert.equal(await count(H), before + 1);
});

test("a different store, date or total is not a duplicate", async () => {
  await save(ALICE, { store: "Giant", total: 700 });
  for (const change of [{ store: "Giant Express" }, { date: "2026-11-11" }, { total: 701 }]) {
    const r = await save(ALICE, { store: "Giant", total: 700, ...change });
    assert.equal(r.duplicate_of, null, JSON.stringify(change));
    assert.ok(r.purchase_id);
  }
});

test("other households' purchases never count as duplicates (and aren't revealed)", async () => {
  await save(ALICE, { store: "Cold Storage", total: 1234 });
  const bobs = await save(BOB, { household: HB, store: "Cold Storage", total: 1234 });
  assert.equal(bobs.duplicate_of, null);
  assert.ok(bobs.purchase_id);
});

test("retrying the same request returns the saved purchase, not a duplicate warning", async () => {
  const key = newKey();
  const first = await save(ALICE, { key, store: "Retry Mart", total: 999 });
  const again = await save(ALICE, { key, store: "Retry Mart", total: 999 });
  assert.equal(again.purchase_id, first.purchase_id);
  assert.equal(again.already_saved, true);
  assert.equal(again.duplicate_of, null);
});

test("the same photo can only be saved once, even when confirmed", async () => {
  const path = photoPath(H);
  await upload(ALICE, path);
  assert.equal((await save(ALICE, { image: path, store: "Once", total: 100 })).ok, true);
  const again = await save(ALICE, { image: path, store: "Once", total: 100, confirm: true });
  assert.match(again.error, /receipt_already_saved/);
});

test("a photo that wasn't uploaded, or belongs to another household, is rejected", async () => {
  const missing = await save(ALICE, { image: photoPath(H), store: "Ghost", confirm: true });
  assert.match(missing.error, /receipt_image_not_found/);

  // Bob's photo, in Bob's folder: Alice can't see it, and can't attach it.
  const bobsPhoto = photoPath(HB);
  await upload(BOB, bobsPhoto);
  const stolen = await save(ALICE, { image: bobsPhoto, store: "Stolen", confirm: true });
  assert.equal(stolen.ok, false);
});

test("image_url must be a path inside the purchase's own household folder", async () => {
  for (const bad of ["https://evil.example/x.jpg", `${HB}/2026/${uuid("55555555")}.jpg`, `${H}/2026/../x.jpg`, `${H}/x.jpg`]) {
    const err = await errorOf(
      db,
      "insert into public.purchases (household_id, store_name, purchase_date, total_amount_cents, client_request_id, image_url) values ($1, 'x', '2026-11-12', 1, $2, $3)",
      [H, newKey(), bad],
    );
    assert.match(err ?? "", /purchases_image_url_check/, bad);
  }
});

test("members can't change a purchase's photo afterwards", async () => {
  const r = await save(ALICE, { store: "Locked", total: 4242 });
  const err = await as(db, ALICE, () =>
    errorOf(db, "update public.purchases set image_url=$1 where id=$2", [photoPath(H), r.purchase_id]),
  );
  assert.match(err ?? "", /permission denied/);
});

test("signed-out visitors can't call it", async () => {
  const err = await as(db, "anon", () =>
    errorOf(db, "select * from public.save_purchase($1, null, $2, 'x', '2026-11-12', 1, $3, null, true)", [H, newKey(), JSON.stringify(items)]),
  );
  assert.match(err ?? "", /permission denied|not_signed_in/);
});
