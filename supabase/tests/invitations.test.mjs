// Phase 2: invitations table, RLS and the create/get/accept functions.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, signUp, as, rows, affected, errorOf } from "./helpers.mjs";

const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const MEMBER = "00000000-0000-0000-0000-0000000000a2";
const NEWBIE = "00000000-0000-0000-0000-0000000000b1";
const OTHER = "00000000-0000-0000-0000-0000000000c1"; // admin of another household
const LATE = "00000000-0000-0000-0000-0000000000d1";
let db, H, HO;

const createInvite = (user, household, extra = "") =>
  as(db, user, async () => (await rows(db, `select * from public.create_invitation($1${extra})`, [household]))[0]);
const accept = (user, token) => as(db, user, () => errorOf(db, "select public.accept_invitation($1)", [token]));
const preview = (user, token) => as(db, user, async () => (await rows(db, "select * from public.get_invitation($1)", [token]))[0]);
const isMember = async (user, household) =>
  (await rows(db, "select 1 from public.household_members where user_id=$1 and household_id=$2", [user, household])).length === 1;

before(async () => {
  db = await createTestDb();
  for (const [id, email] of [[ADMIN, "admin@x.test"], [MEMBER, "member@x.test"], [NEWBIE, "new@x.test"], [OTHER, "other@x.test"], [LATE, "late@x.test"]]) {
    await signUp(db, id, email, { display_name: email.split("@")[0] });
  }
  H = await as(db, ADMIN, async () => (await rows(db, `select public.create_household('Tan family') as id`))[0].id);
  HO = await as(db, OTHER, async () => (await rows(db, `select public.create_household('Other family') as id`))[0].id);
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [H, MEMBER]);
});

test("an admin gets a 64-char random token; only its hash is stored", async () => {
  const inv = await createInvite(ADMIN, H);
  assert.match(inv.token, /^[0-9a-f]{64}$/);
  const [stored] = await rows(db, "select token_hash from public.invitations where id=$1", [inv.invitation_id]);
  assert.notEqual(stored.token_hash, inv.token);
  const second = await createInvite(ADMIN, H);
  assert.notEqual(second.token, inv.token);
});

test("non-admins and outsiders cannot create invites", async () => {
  assert.match(await as(db, MEMBER, () => errorOf(db, "select * from public.create_invitation($1)", [H])), /not_household_admin/);
  assert.match(await as(db, OTHER, () => errorOf(db, "select * from public.create_invitation($1)", [H])), /not_household_admin/);
  assert.ok(await as(db, "anon", () => errorOf(db, "select * from public.create_invitation($1)", [H])));
});

test("nobody can insert invitations directly or read token hashes", async () => {
  await as(db, ADMIN, async () => {
    assert.ok(await errorOf(db, "insert into public.invitations (household_id, token_hash, expires_at) values ($1, repeat('a',64), now() + interval '1 day')", [H]));
    assert.ok(await errorOf(db, "select token_hash from public.invitations"));
    assert.ok((await rows(db, "select id from public.invitations")).length >= 2);
  });
});

test("only the household's admins can list invites", async () => {
  assert.equal((await as(db, MEMBER, () => rows(db, "select id from public.invitations"))).length, 0);
  assert.equal((await as(db, OTHER, () => rows(db, "select id from public.invitations where household_id=$1", [H]))).length, 0);
});

test("preview shows the household name without exposing ids", async () => {
  const inv = await createInvite(ADMIN, H);
  const p = await preview(NEWBIE, inv.token);
  assert.equal(p.household_name, "Tan family");
  assert.equal(p.invited_by, "admin");
  assert.equal(p.status, "valid");
  assert.equal(p.household_id, undefined);
  assert.equal(await preview(NEWBIE, "f".repeat(64)), undefined);
  assert.equal(await preview(NEWBIE, "not-a-token"), undefined);
  assert.ok(await as(db, "anon", () => errorOf(db, "select * from public.get_invitation($1)", [inv.token])));
});

test("a valid invite adds the user as member and is single-use", async () => {
  const inv = await createInvite(ADMIN, H);
  assert.equal(await accept(NEWBIE, inv.token), null);
  assert.ok(await isMember(NEWBIE, H));
  const [m] = await rows(db, "select role from public.household_members where user_id=$1 and household_id=$2", [NEWBIE, H]);
  assert.equal(m.role, "member");
  const [used] = await rows(db, "select used_by from public.invitations where id=$1", [inv.invitation_id]);
  assert.equal(used.used_by, NEWBIE);
  // Same link used by someone else: rejected.
  assert.match(await accept(LATE, inv.token), /invite_used/);
  assert.equal(await isMember(LATE, H), false);
  // The person who joined pressing the link again is harmless.
  assert.equal(await accept(NEWBIE, inv.token), null);
});

test("expired, revoked and unknown tokens are rejected", async () => {
  const expired = await createInvite(ADMIN, H);
  await db.query("update public.invitations set created_at = now() - interval '9 days', expires_at = now() - interval '1 day' where id=$1", [expired.invitation_id]);
  assert.match(await accept(LATE, expired.token), /invite_expired/);
  assert.equal((await preview(LATE, expired.token)).status, "expired");

  const revoked = await createInvite(ADMIN, H);
  await as(db, ADMIN, async () => {
    assert.equal(await affected(db, "update public.invitations set revoked_at = now() where id=$1", [revoked.invitation_id]), 1);
  });
  assert.match(await accept(LATE, revoked.token), /invite_revoked/);

  assert.match(await accept(LATE, "0".repeat(64)), /invite_invalid/);
  assert.match(await accept(LATE, "x"), /invite_invalid/);
  assert.equal(await isMember(LATE, H), false);
});

test("only the household's admins can revoke, and only revoke", async () => {
  const inv = await createInvite(ADMIN, H);
  await as(db, MEMBER, async () => {
    assert.equal(await affected(db, "update public.invitations set revoked_at = now() where id=$1", [inv.invitation_id]), 0);
  });
  await as(db, OTHER, async () => {
    assert.equal(await affected(db, "update public.invitations set revoked_at = now() where id=$1", [inv.invitation_id]), 0);
  });
  await as(db, ADMIN, async () => {
    assert.ok(await errorOf(db, "update public.invitations set expires_at = now() + interval '1 year' where id=$1", [inv.invitation_id]));
    assert.ok(await errorOf(db, "update public.invitations set used_at = now() where id=$1", [inv.invitation_id]));
  });
  assert.equal(await accept(LATE, inv.token), null);
});

test("an invite for one household never grants access to another", async () => {
  const newcomer = "00000000-0000-0000-0000-0000000000f1";
  await signUp(db, newcomer, "newcomer@x.test");
  const inv = await createInvite(OTHER, HO);
  assert.equal(await accept(newcomer, inv.token), null);
  assert.ok(await isMember(newcomer, HO));
  assert.equal(await isMember(newcomer, H), false);
  assert.equal(await isMember(OTHER, H), false);
});

test("someone already in a household can join another (and keeps the first)", async () => {
  const both = "00000000-0000-0000-0000-0000000000f4";
  await signUp(db, both, "both@x.test");
  await db.query("insert into public.household_members (household_id, user_id) values ($1, $2)", [H, both]);
  const inv = await createInvite(OTHER, HO);
  assert.equal((await preview(both, inv.token)).status, "valid");
  assert.equal(await accept(both, inv.token), null);
  assert.ok(await isMember(both, H));
  assert.ok(await isMember(both, HO));
});

test("an invite stops working once its creator is no longer an admin", async () => {
  const second = "00000000-0000-0000-0000-0000000000f2";
  const joiner = "00000000-0000-0000-0000-0000000000f3";
  await signUp(db, second, "second@x.test");
  await signUp(db, joiner, "joiner@x.test");
  // Make MEMBER an admin, let them invite, then demote them again.
  await db.query("update public.household_members set role='admin' where household_id=$1 and user_id=$2", [H, MEMBER]);
  const inv = await createInvite(MEMBER, H);
  await db.query("update public.household_members set role='member' where household_id=$1 and user_id=$2", [H, MEMBER]);
  assert.equal((await preview(joiner, inv.token)).status, "revoked");
  assert.match(await accept(joiner, inv.token), /invite_revoked/);
  assert.equal(await isMember(joiner, H), false);
});

// PGlite runs one query at a time, so this checks back-to-back use. True
// simultaneous clicks are handled by the FOR UPDATE row lock in Postgres.
test("two people using one link: only the first gets in", async () => {
  const inv = await createInvite(ADMIN, H);
  const [x, y] = ["00000000-0000-0000-0000-0000000000e1", "00000000-0000-0000-0000-0000000000e2"];
  await signUp(db, x, "x@x.test");
  await signUp(db, y, "y@x.test");
  const results = [await accept(x, inv.token), await accept(y, inv.token)];
  assert.equal(results.filter((r) => r === null).length, 1);
  assert.equal([await isMember(x, H), await isMember(y, H)].filter(Boolean).length, 1);
});

test("a household cannot have more than 20 active invites", async () => {
  const [{ n }] = await rows(db, "select count(*)::int as n from public.invitations where household_id=$1 and used_at is null and revoked_at is null and expires_at > now()", [HO]);
  for (let i = n; i < 20; i++) await createInvite(OTHER, HO);
  assert.match(await as(db, OTHER, () => errorOf(db, "select * from public.create_invitation($1)", [HO])), /too_many_active_invites/);
});
