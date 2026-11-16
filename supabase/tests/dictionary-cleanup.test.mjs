// 20261205000000 removes dictionary entries whose "preferred" name is just
// the printed text (they put raw receipt text back on every scan), and keeps
// real ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, readMigration, signUp, as, rows } from "./helpers.mjs";

const ALICE = "00000000-0000-0000-0000-0000000000a1";

test("raw-copy entries are deleted, learned ones kept", async () => {
  const db = await createTestDb({ only: (f) => f < "20261205" });
  await signUp(db, ALICE, "alice@x.test");
  const H = await as(db, ALICE, async () => (await rows(db, "select public.create_household('Home') as id"))[0].id);
  // As the live data had them (saved before the "nothing learned" rule).
  await db.query(
    `insert into public.household_dictionary (household_id, original_receipt_text, preferred_name) values
       ($1, 'A BUTTER UNSALTD227G', 'A BUTTER UNSALTD227G'),
       ($1, 'SSR TOOR DAL 1KG', 'SSR Toor Dal 1kg'),
       ($1, 'PSR FSH EGGS M 30S', 'PSR FSH EGGS (M) 30S'),
       ($1, 'N.V ATCHAYA PONNI FICE 1KG', 'Atchaya Ponni Rice 1kg')`,
    [H],
  );
  await db.exec(readMigration("20261205000000_dictionary_cleanup.sql"));
  const left = await rows(db, "select original_receipt_text, preferred_name from public.household_dictionary where household_id = $1", [H]);
  assert.deepEqual(left, [{ original_receipt_text: "N.V ATCHAYA PONNI FICE 1KG", preferred_name: "Atchaya Ponni Rice 1kg" }]);
});
