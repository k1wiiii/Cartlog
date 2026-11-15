// Phase 1: users, households, household_members and their RLS policies.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, affected, errorOf } from "./helpers.mjs";

const A = "00000000-0000-0000-0000-00000000000a"; // admin of HA
const B = "00000000-0000-0000-0000-00000000000b"; // admin of HB (outsider to HA)
const C = "00000000-0000-0000-0000-00000000000c"; // member of HA
let db, HA, HB;

before(async () => {
  db = await createTestDb();
  await signUp(db, A, "alice@example.test", { display_name: "Alice" });
  await signUp(db, B, "bob@example.test");
  await signUp(db, C, "carol@example.test", { full_name: "Carol" });
  HA = await as(db, A, async () => (await rows(db, `select public.create_household('Alice home') as id`))[0].id);
  HB = await as(db, B, async () => (await rows(db, `select public.create_household('Bob home') as id`))[0].id);
  await db.query(`insert into public.household_members (household_id, user_id) values ($1, $2)`, [HA, C]);
});

test("signup trigger creates a profile with a display name", async () => {
  const names = (await rows(db, "select display_name from public.users order by email")).map((r) => r.display_name);
  assert.deepEqual(names, ["Alice", "bob", "Carol"]);
});

test("create_household makes the caller admin and validates the name", async () => {
  const [m] = await rows(db, "select role from public.household_members where household_id=$1 and user_id=$2", [HA, A]);
  assert.equal(m.role, "admin");
  assert.ok(await as(db, A, () => errorOf(db, `select public.create_household('   ')`)));
});

test("members see only their own household, members and co-member profiles", async () => {
  await as(db, A, async () => {
    assert.deepEqual((await rows(db, "select id from public.households")).map((r) => r.id), [HA]);
    assert.deepEqual((await rows(db, "select user_id from public.household_members order by user_id")).map((r) => r.user_id), [A, C]);
    assert.deepEqual((await rows(db, "select id from public.users order by id")).map((r) => r.id), [A, C]);
  });
});

test("an outsider cannot read, join, change or delete another household", async () => {
  await as(db, B, async () => {
    assert.equal((await rows(db, "select 1 from public.households where id=$1", [HA])).length, 0);
    assert.equal((await rows(db, "select 1 from public.household_members where household_id=$1", [HA])).length, 0);
    assert.equal((await rows(db, "select 1 from public.users where id in ($1,$2)", [A, C])).length, 0);
    assert.ok(await errorOf(db, "insert into public.household_members (household_id, user_id) values ($1,$2)", [HA, B]));
    assert.ok(await errorOf(db, "insert into public.households (name) values ('x')"));
    assert.equal(await affected(db, "update public.households set name='hacked' where id=$1", [HA]), 0);
    assert.equal(await affected(db, "delete from public.households where id=$1", [HA]), 0);
    assert.equal(await affected(db, "delete from public.household_members where household_id=$1", [HA]), 0);
    assert.equal(await affected(db, "update public.household_members set role='admin' where household_id=$1", [HA]), 0);
    assert.equal(await affected(db, "update public.users set display_name='x' where id=$1", [A]), 0);
  });
});

test("users can edit only their display name", async () => {
  await as(db, B, async () => {
    assert.equal(await affected(db, "update public.users set display_name='Bobby' where id=$1", [B]), 1);
    assert.ok(await errorOf(db, "update public.users set email='x@y.z' where id=$1", [B]));
  });
});

test("plain members cannot rename, promote themselves or remove others", async () => {
  await as(db, C, async () => {
    assert.equal(await affected(db, "update public.households set name='x' where id=$1", [HA]), 0);
    assert.equal(await affected(db, "update public.household_members set role='admin' where user_id=$1", [C]), 0);
    assert.equal(await affected(db, "delete from public.household_members where household_id=$1 and user_id=$2", [HA, A]), 0);
  });
});

test("signed-out visitors get no access at all", async () => {
  await as(db, "anon", async () => {
    assert.ok(await errorOf(db, "select * from public.households"));
    assert.ok(await errorOf(db, "select * from public.users"));
    assert.ok(await errorOf(db, `select public.create_household('x')`));
  });
});

test("auth email changes sync to the profile", async () => {
  await db.query("update auth.users set email='alice@new.test' where id=$1", [A]);
  assert.equal((await rows(db, "select email from public.users where id=$1", [A]))[0].email, "alice@new.test");
});

test("a member who leaves loses access immediately", async () => {
  await as(db, C, async () => {
    assert.equal(await affected(db, "delete from public.household_members where household_id=$1 and user_id=$2", [HA, C]), 1);
    assert.equal((await rows(db, "select 1 from public.households")).length, 0);
    assert.equal((await rows(db, "select 1 from public.users where id=$1", [A])).length, 0);
  });
  assert.ok(HB);
});
