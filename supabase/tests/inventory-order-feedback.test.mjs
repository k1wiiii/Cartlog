// Inventory order (sort_order, reorder_inventory_items), deleting items, and
// user_feedback (write-only, own rows, rate-limited).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, affected, errorOf } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";
const ALICE_PARTNER = "00000000-0000-0000-0000-0000000000a2";
const BOB = "00000000-0000-0000-0000-0000000000b1"; // another household
let db, H, HB;

const addItems = (user, household, names) =>
  as(db, user, () =>
    rows(db, "select public.add_items_to_inventory($1, '2026-11-15', $2)", [household, JSON.stringify(names.map((name) => ({ name })))]),
  );
const order = (household) =>
  rows(db, "select id, name, sort_order from public.inventory_items where household_id = $1 order by sort_order, name", [household]);
const activeOrder = (household) =>
  rows(db, "select id, name, sort_order from public.inventory_items where household_id = $1 and deleted_at is null order by sort_order, name", [household]);
const reorder = (user, household, ids) =>
  as(db, user, async () => (await rows(db, "select public.reorder_inventory_items($1, $2::uuid[]) as n", [household, ids]))[0].n);

before(async () => {
  db = await createTestDb();
  await signUp(db, ALICE, "alice@x.test");
  await signUp(db, ALICE_PARTNER, "partner@x.test");
  await signUp(db, BOB, "bob@x.test");
  H = await as(db, ALICE, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, BOB, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id, role) values ($1, $2, 'member')", [H, ALICE_PARTNER]);
});

test("new items go to the end, each with its own place; re-buying keeps an item's place", async () => {
  await addItems(ALICE, H, ["Milk", "Bread", "Eggs"]); // one receipt
  await addItems(ALICE, H, ["Apples"]); // a later one
  const list = await order(H);
  assert.equal(list.length, 4);
  assert.equal(list[3].name, "Apples"); // added last, so at the end
  assert.equal(new Set(list.map((i) => i.sort_order)).size, 4); // no ties, even within one receipt

  await addItems(ALICE, H, ["bread"]); // same item (case-insensitive): an update
  assert.deepEqual(await order(H), list);
});

test("a member saves a new order; the page reads it back in that order", async () => {
  const before = await order(H);
  const ids = before.map((i) => i.id);
  const moved = [ids[3], ids[0], ids[1], ids[2]]; // Apples to the top
  assert.ok((await reorder(ALICE_PARTNER, H, moved)) >= 1);
  assert.deepEqual((await order(H)).map((i) => i.id), moved);
  assert.deepEqual((await order(H)).map((i) => i.sort_order), [1, 2, 3, 4]);
  // Saving the same order again changes nothing.
  assert.equal(await reorder(ALICE, H, moved), 0);
});

test("another household can't reorder; foreign ids are ignored, never moved (IDOR)", async () => {
  const mine = (await order(H)).map((i) => i.id);
  await addItems(BOB, HB, ["Chips", "Soda"]);
  const bobs = (await order(HB)).map((i) => i.id);

  assert.match(await as(db, BOB, () => errorOf(db, "select public.reorder_inventory_items($1, $2::uuid[])", [H, mine])), /not_household_member/);
  // Bob passes his own household with Alice's ids mixed in: only his move.
  assert.equal(await reorder(BOB, HB, [bobs[1], ...mine, bobs[0]]), 2);
  assert.deepEqual((await order(HB)).map((i) => i.name), ["Soda", "Chips"]);
  assert.deepEqual((await order(H)).map((i) => i.id), mine);
  assert.ok(await as(db, "anon", () => errorOf(db, "select public.reorder_inventory_items($1, $2::uuid[])", [H, mine])));
});

test("an item added after a drag lands at the end, not in the middle", async () => {
  await addItems(ALICE, H, ["Zucchini"]);
  const list = await order(H);
  assert.equal(list.at(-1).name, "Zucchini");
});

test("a stale screen (missing some items) can't create duplicate positions", async () => {
  const ids = (await order(H)).map((i) => i.id);
  // The phone only knows about the last two items and moves them to the top.
  const partial = [ids.at(-1), ids.at(-2)];
  await reorder(ALICE, H, partial);
  const after = await order(H);
  assert.deepEqual(after.slice(0, 2).map((i) => i.id), partial);
  // Everything else follows in its previous order, and positions are 1..n.
  assert.deepEqual(after.slice(2).map((i) => i.id), ids.slice(0, -2));
  assert.deepEqual(after.map((i) => i.sort_order), after.map((_, n) => n + 1));
  await reorder(ALICE, H, ids); // put it back
});

test("bad orders are refused: empty, repeated or missing ids", async () => {
  const [a] = (await order(H)).map((i) => i.id);
  for (const bad of [[], [a, a], [a, null]]) {
    assert.match(await as(db, ALICE, () => errorOf(db, "select public.reorder_inventory_items($1, $2::uuid[])", [H, bad])), /invalid_order/, JSON.stringify(bad));
  }
});

test("members can (soft-)delete their own items; other households can't", async () => {
  await addItems(ALICE, H, ["Old jam"]);
  const jam = (await order(H)).find((i) => i.name === "Old jam");
  assert.equal(await as(db, BOB, () => affected(db, "update public.inventory_items set deleted_at = now() where id = $1", [jam.id])), 0);
  assert.equal(await as(db, ALICE_PARTNER, () => affected(db, "update public.inventory_items set deleted_at = now() where id = $1 and household_id = $2", [jam.id, H])), 1);
  assert.equal((await activeOrder(H)).some((i) => i.name === "Old jam"), false);
  // Reordering skips it (no place for a deleted item, and no error).
  const ids = (await activeOrder(H)).map((i) => i.id);
  await reorder(ALICE, H, [...ids].reverse());
  assert.deepEqual((await activeOrder(H)).map((i) => i.sort_order), ids.map((_, n) => n + 1));
});

test("sort_order can't be used to move an item to another household", async () => {
  const [first] = await order(H);
  assert.ok(await as(db, ALICE, () => errorOf(db, "update public.inventory_items set household_id = $1 where id = $2", [HB, first.id])));
});

// Feedback ---------------------------------------------------------------------------

test("feedback is saved as the signed-in person, and can't be read back or changed", async () => {
  await as(db, ALICE, () => db.query("insert into public.user_feedback (message) values ('Love the list!')"));
  const [saved] = await rows(db, "select user_id, message from public.user_feedback");
  assert.equal(saved.user_id, ALICE);
  assert.equal(saved.message, "Love the list!");

  // Write-only through the API: no reading, changing or deleting.
  assert.ok(await as(db, ALICE, () => errorOf(db, "select * from public.user_feedback")));
  assert.ok(await as(db, ALICE, () => errorOf(db, "update public.user_feedback set message = 'x'")));
  assert.ok(await as(db, ALICE, () => errorOf(db, "delete from public.user_feedback")));
  // Can't send it as someone else, or when signed out.
  assert.ok(await as(db, ALICE, () => errorOf(db, "insert into public.user_feedback (user_id, message) values ($1, 'fake')", [BOB])));
  assert.ok(await as(db, "anon", () => errorOf(db, "insert into public.user_feedback (message) values ('hi')")));
});

test("empty or very long feedback is refused", async () => {
  assert.ok(await as(db, BOB, () => errorOf(db, "insert into public.user_feedback (message) values ('   ')")));
  assert.ok(await as(db, BOB, () => errorOf(db, "insert into public.user_feedback (message) values ($1)", ["x".repeat(2001)])));
});

test("at most 20 messages per person per day", async () => {
  for (let i = 0; i < 20; i++) {
    await as(db, BOB, () => db.query("insert into public.user_feedback (message) values ($1)", [`note ${i}`]));
  }
  assert.match(await as(db, BOB, () => errorOf(db, "insert into public.user_feedback (message) values ('one more')")), /feedback_rate_limited/);
  // Someone else isn't affected.
  await as(db, ALICE_PARTNER, () => db.query("insert into public.user_feedback (message) values ('hello')"));
});
