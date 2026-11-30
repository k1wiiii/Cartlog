// Race test for the daily receipt-scan limit (claim_receipt_scan).
//
// Fires N claims for one household AT THE SAME TIME and checks that exactly
// as many succeed as there are slots left: the advisory locks must make
// parallel requests queue instead of all squeezing under the limit.
//
// Calls the database function only: no photo is uploaded and Azure/Qwen are
// never called, so it costs nothing. Each claim that succeeds DOES use one of
// the test account's and household's scans for the day.
//
// Run it against a STAGING Supabase project only. It refuses the live
// project. Settings come from the environment (never commit them):
//
//   STAGING_SUPABASE_URL       https://<staging-ref>.supabase.co
//   STAGING_SUPABASE_ANON_KEY  the staging project's anon / publishable key
//   QUOTA_TEST_EMAIL           a test account on staging (confirmed)
//   QUOTA_TEST_PASSWORD        its password
//   QUOTA_TEST_REQUESTS        optional, default 10
//   QUOTA_TEST_EXPECT          optional: how many should succeed (e.g. 5)
//
//   node scripts/quota-race-test.mjs
import { createClient } from "@supabase/supabase-js";

const LIVE_PROJECT_REF = "aairjmcupneespnvcmqb"; // the live site's database: never test here

const url = process.env.STAGING_SUPABASE_URL?.trim();
const anonKey = process.env.STAGING_SUPABASE_ANON_KEY?.trim();
const email = process.env.QUOTA_TEST_EMAIL?.trim();
const password = process.env.QUOTA_TEST_PASSWORD;
const requests = Number(process.env.QUOTA_TEST_REQUESTS ?? 10);
const expected = process.env.QUOTA_TEST_EXPECT ? Number(process.env.QUOTA_TEST_EXPECT) : null;

function stop(message) {
  console.error(`✖ ${message}`);
  process.exit(2);
}

if (!url || !anonKey || !email || !password) {
  stop("Set STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY, QUOTA_TEST_EMAIL and QUOTA_TEST_PASSWORD.");
}
if (url.includes(LIVE_PROJECT_REF)) stop("That's the LIVE project. This test only runs against staging.");
if (!Number.isInteger(requests) || requests < 1 || requests > 100) stop("QUOTA_TEST_REQUESTS must be 1 to 100.");

const supabase = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

const { data: auth, error: signInError } = await supabase.auth.signInWithPassword({ email, password });
if (signInError || !auth.user) stop(`Couldn't sign in the test account (${signInError?.code ?? "no user"}).`);

// The test account's first household (read through RLS, like the app does).
const { data: memberships, error: membershipError } = await supabase
  .from("household_members")
  .select("household_id")
  .eq("user_id", auth.user.id)
  .order("joined_at", { ascending: true })
  .limit(1);
if (membershipError || !memberships?.length) stop("The test account isn't in a household. Create one in the app first.");
const householdId = memberships[0].household_id;

console.log(`Firing ${requests} claims at once for household ${householdId}…`);
const started = performance.now();
// All requests start in the same tick: separate HTTP requests, so separate
// database transactions, racing for the same locks.
const results = await Promise.all(
  Array.from({ length: requests }, (_, i) =>
    supabase.rpc("claim_receipt_scan", { p_household_id: householdId }).then(({ data, error }) => ({ i, data, error })),
  ),
);
const ms = Math.round(performance.now() - started);

const ok = results.filter((r) => !r.error);
const limited = results.filter((r) => r.error?.message?.includes("scan_limit_reached"));
const other = results.filter((r) => r.error && !r.error.message?.includes("scan_limit_reached"));

console.log(`\nDone in ${ms} ms`);
console.log(`  succeeded:           ${ok.length}   (scans left after each: ${ok.map((r) => r.data).sort((a, b) => b - a).join(", ") || "-"})`);
console.log(`  scan_limit_reached:  ${limited.length}`);
console.log(`  other errors:        ${other.length}`);
for (const r of other) console.log(`    #${r.i}: ${r.error.code ?? ""} ${r.error.message}`);

// The "scans left" replies must all be different (each claim saw the one
// before it), counting down to 0 with no gaps.
const left = ok.map((r) => r.data).sort((a, b) => a - b);
const countsDown = left.every((n, i) => n === i);
console.log(`  replies count down without repeats: ${countsDown ? "yes" : "NO (two claims saw the same count)"}`);

await supabase.auth.signOut();

const passed = other.length === 0 && countsDown && (expected === null || ok.length === expected);
console.log(passed ? "\n✔ PASS" : `\n✖ FAIL${expected !== null ? ` (expected ${expected} to succeed)` : ""}`);
process.exit(passed ? 0 : 1);
