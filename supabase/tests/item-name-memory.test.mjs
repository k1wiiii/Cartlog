// The household dictionary: per-household "printed text -> preferred name".
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, affected, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const ALICE_PARTNER = "00000000-0000-0000-0000-0000000000a2";
const BOB = "00000000-0000-0000-0000-0000000000b1"; // another household
let db, H, HB;

const remember = (user, household, names) =>
  as(db, user, async () => (await rows(db, "select public.remember_item_names($1, $2) as n", [household, JSON.stringify(names)]))[0].n);
const namesOf = (user, household) =>
  as(db, user, () =>
    rows(db, "select original_receipt_text as receipt_text, preferred_name as item_name from public.household_dictionary where household_id=$1 order by original_receipt_text", [household]),
  );

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, ALICE_PARTNER, "partner@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [H, ALICE_PARTNER]);
});

test("remembers names, and the whole household shares them", async () => {
  const n = await remember(ALICE, H, [
    { receipt_text: "MAGNOLIA FR MLK 1L", item_name: "Magnolia Fresh Milk 1L" },
    { receipt_text: "PASAR EGGS 10S", item_name: "  Eggs  " },
  ]);
  assert.equal(n, 2);
  assert.deepEqual(await namesOf(ALICE_PARTNER, H), [
    { receipt_text: "MAGNOLIA FR MLK 1L", item_name: "Magnolia Fresh Milk 1L" },
    { receipt_text: "PASAR EGGS 10S", item_name: "Eggs" },
  ]);
});

test("a later correction replaces the name; an unchanged name isn't rewritten", async () => {
  assert.equal(await remember(ALICE_PARTNER, H, [{ receipt_text: "MAGNOLIA FR MLK 1L", item_name: "Fresh milk" }]), 1);
  assert.equal(await remember(ALICE, H, [{ receipt_text: "MAGNOLIA FR MLK 1L", item_name: "Fresh milk" }]), 0);
  const milk = (await namesOf(ALICE, H)).find((r) => r.receipt_text === "MAGNOLIA FR MLK 1L");
  assert.equal(milk.item_name, "Fresh milk");
});

test("the same text twice in one receipt: the last name wins, no error", async () => {
  await remember(ALICE, H, [
    { receipt_text: "BANANA", item_name: "Banana (bunch)" },
    { receipt_text: "BANANA", item_name: "Bananas" },
  ]);
  assert.equal((await namesOf(ALICE, H)).find((r) => r.receipt_text === "BANANA").item_name, "Bananas");
});

test("other households can't read, add to, change or delete your names", async () => {
  assert.deepEqual(await namesOf(BOB, H), []);
  assert.match(await as(db, BOB, () => errorOf(db, "select public.remember_item_names($1, $2)", [H, JSON.stringify([{ receipt_text: "BANANA", item_name: "Hacked" }])])), /row-level security/);
  assert.equal(await as(db, BOB, () => affected(db, "update public.household_dictionary set preferred_name='Hacked' where household_id=$1", [H])), 0);
  assert.equal(await as(db, BOB, () => affected(db, "delete from public.household_dictionary where household_id=$1", [H])), 0);
  assert.equal((await namesOf(ALICE, H)).find((r) => r.receipt_text === "BANANA").item_name, "Bananas");
  // Bob's own household is separate.
  await remember(BOB, HB, [{ receipt_text: "BANANA", item_name: "Pisang" }]);
  assert.equal((await namesOf(ALICE, H)).find((r) => r.receipt_text === "BANANA").item_name, "Bananas");
});

test("members can rename or forget an entry, but not change its key or household", async () => {
  assert.equal(await as(db, ALICE, () => affected(db, "update public.household_dictionary set preferred_name='Free-range eggs' where household_id=$1 and original_receipt_text='PASAR EGGS 10S'", [H])), 1);
  assert.match(await as(db, ALICE, () => errorOf(db, "update public.household_dictionary set original_receipt_text='X1' where household_id=$1", [H])), /permission denied/);
  assert.match(await as(db, ALICE, () => errorOf(db, "update public.household_dictionary set household_id=$2 where household_id=$1", [H, HB])), /permission denied/);
  assert.equal(await as(db, ALICE, () => affected(db, "delete from public.household_dictionary where household_id=$1 and original_receipt_text='PASAR EGGS 10S'", [H])), 1);
});

test("rejects bad input and signed-out callers", async () => {
  assert.match(await as(db, ALICE, () => errorOf(db, "select public.remember_item_names($1, $2)", [H, JSON.stringify({})])), /invalid_names/);
  const tooMany = Array.from({ length: 201 }, (_, i) => ({ receipt_text: `ITEM ${i}`, item_name: "x" }));
  assert.match(await as(db, ALICE, () => errorOf(db, "select public.remember_item_names($1, $2)", [H, JSON.stringify(tooMany)])), /invalid_names/);
  assert.match(await as(db, ALICE, () => errorOf(db, "select public.remember_item_names($1, $2)", [H, JSON.stringify([{ receipt_text: "X", item_name: "y" }])])), /check/);
  assert.match(await as(db, ALICE, () => errorOf(db, "select public.remember_item_names($1, $2)", [H, JSON.stringify([{ receipt_text: "OK TEXT", item_name: "   " }])])), /check/);
  assert.ok(await as(db, "anon", () => errorOf(db, "select public.remember_item_names($1, $2)", [H, "[]"])));
  assert.ok(await as(db, "anon", () => errorOf(db, "select * from public.household_dictionary")));
});

test("a name that is just the printed text again isn't saved (nothing learned)", async () => {
  assert.equal(await remember(ALICE, H, [{ receipt_text: "KAYA TOAST", item_name: " Kaya  toast " }]), 0);
  assert.equal((await namesOf(ALICE, H)).find((r) => r.receipt_text === "KAYA TOAST"), undefined);
  assert.equal(await remember(ALICE, H, [{ receipt_text: "KAYA TOAST", item_name: "Kaya Toast Bread" }]), 1);
});

test("each entry has an id and an updated_at, and an index for the most recent", async () => {
  const [row] = await as(db, ALICE, () =>
    rows(db, "select id, updated_at from public.household_dictionary where household_id=$1 order by updated_at desc limit 1", [H]),
  );
  assert.match(row.id, /^[0-9a-f-]{36}$/);
  assert.ok(row.updated_at);
  const idx = await rows(db, "select 1 from pg_indexes where indexname = 'household_dictionary_recent_idx'");
  assert.equal(idx.length, 1);
});

test("a name that differs only in punctuation isn't learned either", async () => {
  assert.equal(await remember(ALICE, H, [{ receipt_text: "PSR FSH EGGS M 30S", item_name: "PSR FSH EGGS (M) 30S" }]), 0);
});
