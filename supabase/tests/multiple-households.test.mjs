// Several households per person: joining, the 10-household cap, and RLS
// keeping each household's data separate even for someone in both.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, errorOf } from "./helpers.mjs";

const ANNA = "00000000-0000-0000-0000-0000000000a1"; // in Home and Office
const BEN = "00000000-0000-0000-0000-0000000000b1"; // Office admin
const CARL = "00000000-0000-0000-0000-0000000000c1"; // only in Cabin
let db, HOME, OFFICE, CABIN;

const invite = (user, household) =>
  as(db, user, async () => (await rows(db, "select * from public.create_invitation($1)", [household]))[0].token);
const accept = (user, token) => as(db, user, () => errorOf(db, "select public.accept_invitation($1)", [token]));
const addItem = (user, household, name) =>
  as(db, user, () => rows(db, "select public.add_items_to_inventory($1, '2026-11-16', $2)", [household, JSON.stringify([{ name }])]));
const itemsSeenBy = (user) =>
  as(db, user, async () => (await rows(db, "select name from public.inventory_items order by name")).map((r) => r.name));

before(async () => {
  db = await createTestDb();
  await signUp(db, ANNA, "anna@x.test");
  await signUp(db, BEN, "ben@x.test");
  await signUp(db, CARL, "carl@x.test");
  HOME = await as(db, ANNA, async () => (await rows(db, "select public.create_household('Home') as id"))[0].id);
  OFFICE = await as(db, BEN, async () => (await rows(db, "select public.create_household('Office') as id"))[0].id);
  CABIN = await as(db, CARL, async () => (await rows(db, "select public.create_household('Cabin') as id"))[0].id);
});

test("a member of one household joins a second with an invite code", async () => {
  assert.equal(await accept(ANNA, await invite(BEN, OFFICE)), null);
  const mine = await as(db, ANNA, () =>
    rows(db, "select household_id, role from public.household_members where user_id = $1 order by joined_at", [ANNA]),
  );
  assert.deepEqual(mine.map((m) => m.household_id), [HOME, OFFICE]);
  assert.deepEqual(mine.map((m) => m.role), ["admin", "member"]);
});

test("someone in both sees both households' items; nobody sees a household they're not in", async () => {
  await addItem(ANNA, HOME, "Milk");
  await addItem(BEN, OFFICE, "Coffee");
  await addItem(CARL, CABIN, "Firewood");
  assert.deepEqual(await itemsSeenBy(ANNA), ["Coffee", "Milk"]);
  assert.deepEqual(await itemsSeenBy(BEN), ["Coffee"]);
  assert.deepEqual(await itemsSeenBy(CARL), ["Firewood"]);
});

test("being in two households doesn't let you write to a third", async () => {
  assert.ok(await as(db, ANNA, () => errorOf(db, "select public.add_items_to_inventory($1, '2026-11-16', '[{\"name\":\"x\"}]')", [CABIN])));
  assert.ok(await as(db, ANNA, () => errorOf(db, "insert into public.inventory_items (household_id, name) values ($1, 'x')", [CABIN])));
  assert.equal((await rows(db, "select count(*)::int as n from public.inventory_items where household_id = $1", [CABIN]))[0].n, 1);
});

test("nobody can add themselves to a household directly (only invites or creating one)", async () => {
  assert.ok(await as(db, CARL, () => errorOf(db, "insert into public.household_members (household_id, user_id) values ($1, $2)", [HOME, CARL])));
});

test("at most 10 households per person", async () => {
  // Anna is in 2; create 8 more, then the 11th is refused.
  for (let i = 0; i < 8; i++) {
    await as(db, ANNA, () => rows(db, "select public.create_household($1)", [`Extra ${i}`]));
  }
  assert.match(await as(db, ANNA, () => errorOf(db, "select public.create_household('One too many')")), /too_many_households/);
  assert.match(await accept(ANNA, await invite(CARL, CABIN)), /too_many_households/);
});
