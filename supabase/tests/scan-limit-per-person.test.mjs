// 20261207000000: receipt scans (paid AI readings) are limited per person as
// well as per household, so making, leaving or deleting households can't be
// used to get more of them.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, errorOf } from "./helpers.mjs";

const EVE = "00000000-0000-0000-0000-0000000000e1";
const ALICE = "00000000-0000-0000-0000-0000000000a1";
let db;

const newHousehold = (user, name) => as(db, user, async () => (await rows(db, "select public.create_household($1) as id", [name]))[0].id);
const claim = (user, household) => as(db, user, async () => (await rows(db, "select public.claim_receipt_scan($1) as left", [household]))[0].left);
const refused = (user, household) => as(db, user, () => errorOf(db, "select public.claim_receipt_scan($1)", [household]));
const claimAll = async (user, household) => {
  let n = 0;
  while (!(await refused(user, household))) n++;
  return n;
};

before(async () => {
  db = await createTestDb();
  await signUp(db, EVE, "eve@x.test");
  await signUp(db, ALICE, "alice@x.test");
});

test("leaving a household and making a new one gives no more scans", async () => {
  const H1 = await newHousehold(EVE, "One");
  assert.equal(await claimAll(EVE, H1), 60);
  await as(db, EVE, () => rows(db, "delete from public.household_members where household_id = $1 and user_id = $2", [H1, EVE]));

  const H2 = await newHousehold(EVE, "Two");
  assert.match(await refused(EVE, H2), /scan_limit_reached/);
});

test("deleting the household doesn't wipe the person's count", async () => {
  const H3 = await newHousehold(EVE, "Three");
  await as(db, EVE, () => rows(db, "delete from public.households where id = $1", [H3]));
  const H4 = await newHousehold(EVE, "Four");
  assert.match(await refused(EVE, H4), /scan_limit_reached/);
  const [{ c }] = await rows(db, "select count(*)::int as c from private.receipt_scans where user_id = $1", [EVE]);
  assert.equal(c, 60);
});

test("a new day starts fresh, and other people aren't affected", async () => {
  const H = await newHousehold(ALICE, "Alice");
  assert.equal(await claim(ALICE, H), 59);
  await db.query("update private.receipt_scans set created_at = now() - interval '25 hours' where user_id = $1", [EVE]);
  const H5 = await newHousehold(EVE, "Five");
  assert.equal(await claim(EVE, H5), 59);
});

test("the reply is the smaller of the two allowances", async () => {
  // Eve has used 1 today (above); a household with 50 scans by others today has 10 left.
  const H = await newHousehold(EVE, "Shared");
  await db.query(
    "insert into private.receipt_scans (household_id, user_id) select $1, null from generate_series(1, 50)",
    [H],
  );
  assert.equal(await claim(EVE, H), 9);
});
