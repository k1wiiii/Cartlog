// Phase 3: private 'receipts' bucket and its storage RLS policies.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const CAROL = "00000000-0000-0000-0000-0000000000a2"; // same household as Alice
const BOB = "00000000-0000-0000-0000-0000000000b1"; // another household
let db, H, HB;

const upload = (user, name) =>
  as(db, user, () => errorOf(db, "insert into storage.objects (bucket_id, name) values ('receipts', $1)", [name]));
const visible = (user, name) =>
  as(db, user, async () => (await rows(db, "select 1 from storage.objects where bucket_id='receipts' and name=$1", [name])).length === 1);

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, CAROL, "carol@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query("insert into storage.buckets (id, name) values ('other', 'other')");
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [H, CAROL]);
});

test("the receipts bucket is private with a 5 MB limit and image types only", async () => {
  const [b] = await rows(db, "select public, file_size_limit, allowed_mime_types from storage.buckets where id='receipts'");
  assert.equal(b.public, false);
  assert.equal(Number(b.file_size_limit), 5 * 1024 * 1024);
  assert.deepEqual(b.allowed_mime_types, ["image/jpeg", "image/png", "image/webp"]);
});

test("members can upload to and read from their household's folder", async () => {
  const path = `${H}/2026/receipt-1.jpg`;
  assert.equal(await upload(ALICE, path), null);
  assert.equal(await visible(ALICE, path), true);
  assert.equal(await visible(CAROL, path), true); // same household
});

test("other households can't read or upload into your folder", async () => {
  const path = `${H}/2026/receipt-2.jpg`;
  await upload(ALICE, path);
  assert.equal(await visible(BOB, path), false);
  assert.match(await upload(BOB, `${H}/2026/sneaky.jpg`), /row-level security/i);
  assert.equal(await upload(BOB, `${HB}/2026/mine.jpg`), null);
  assert.equal(await visible(ALICE, `${HB}/2026/mine.jpg`), false);
});

test("paths without a valid household folder are rejected (no errors, just denied)", async () => {
  for (const bad of ["loose.jpg", "not-a-uuid/x.jpg", `../${H}/x.jpg`, `${H.toUpperCase()}x/x.jpg`, `/${H}/x.jpg`]) {
    assert.match(await upload(ALICE, bad), /row-level security/i, bad);
  }
});

test("overwriting or deleting receipts isn't allowed", async () => {
  const path = `${H}/2026/receipt-3.jpg`;
  await upload(ALICE, path);
  await as(db, ALICE, async () => {
    assert.equal((await db.query("update storage.objects set name=$1 where name=$2", [`${H}/2026/renamed.jpg`, path])).affectedRows, 0);
    assert.equal((await db.query("delete from storage.objects where name=$1", [path])).affectedRows, 0);
  });
});

test("the policies only cover the receipts bucket, and not signed-out visitors", async () => {
  assert.match(
    await as(db, ALICE, () => errorOf(db, "insert into storage.objects (bucket_id, name) values ('other', $1)", [`${H}/x.jpg`])),
    /row-level security/i,
  );
  assert.match(await upload("anon", `${H}/2026/anon.jpg`), /row-level security|permission/i);
  assert.equal(await visible("anon", `${H}/2026/receipt-1.jpg`), false);
});

test("a member who leaves loses access to the household's receipts", async () => {
  const path = `${H}/2026/receipt-4.jpg`;
  await upload(ALICE, path);
  await as(db, CAROL, () => db.query("delete from public.household_members where household_id=$1 and user_id=$2", [H, CAROL]));
  assert.equal(await visible(CAROL, path), false);
});
