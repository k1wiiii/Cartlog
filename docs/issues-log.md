# Issues log

Newest first. One or two lines each: the issue, then the fix.

14. **2026-11-15 · Dev server kept serving the old purchase form after edits (hydration mismatch, "+ Add discount" missing in server HTML).** Turbopack's server-side cache went stale; touching the file didn't help.
   **Fix:** Restart `npm run dev`.

13. **2026-11-15 · Regex `\b` and `\/` stripped again (`BILL_WIDE` in `prefill.ts`) when edited by a script.** Same cause as entry 10.
   **Fix:** Rewrote the line from a file; edit regexes only with the Edit tool.

12. **2026-11-15 · Scanner showed "Opening photo…" while cleaning up.** In React 19, state set inside `startTransition` only shows when the transition ends.
   **Fix:** Set the stage just before `startTransition` in `scan-form.tsx`.

11. **2026-11-15 · Azure "RequestDisallowedByAzure" when creating Document Intelligence in Southeast Asia.** Azure for Students only allows a fixed set of regions.
   **Fix:** Check Policy → Assignments → "Allowed resource deployment regions" and create the resource in one of the listed regions.

10. **2026-11-15 · Scan review: Save didn't jump to item fields that needed checking.** The field-ID pattern lost its backslashes (`/^(rd+).(w+)$/`) when edited by a script.
   **Fix:** Restored `/^(r\d+)\.(\w+)$/` in `purchase-form.tsx` and checked it in the browser.

9. **2026-11-18 · Optional "unit price" was rejected as missing ("expected nonoptional").** In Zod 4, a field built with `.transform()` is required unless `.optional()` comes before the transform.
   **Fix:** `z.union([...]).optional().transform(...)` in `src/features/purchases/schema.ts`.

8. **2026-11-17 · New `purchases` tables "not found in the schema cache" after running the SQL.** Supabase's API couldn't see the tables yet (the script hadn't applied, or the API hadn't refreshed).
   **Fix:** Checked with `select to_regclass('public.purchases');`, then re-ran the file or ran `notify pgrst, 'reload schema';`.

7. **2026-11-16 · Invitations feature missing in Supabase; SQL Editor said `relation "users" already exists`.** The Phase 1 SQL file was run again instead of the new invitations file, so nothing new was created.
   **Fix:** Run `supabase/migrations/20261116000000_invitations.sql` (each migration file once, oldest first).

6. **2026-11-15 · `git push` failed: "failed to push some refs".** The GitHub repo was created with its own README commit that the local history didn't have.
   **Fix:** `git merge origin/main --allow-unrelated-histories`, combined the two READMEs, then pushed.

5. **2026-11-15 · "Uncached data during a navigation" warning on the home page.** The page awaited household data with no loading state of its own, so navigating to it couldn't be instant (dev-only warning).
   **Fix:** Wrapped the data part of `src/app/(app)/page.tsx` in `<Suspense>` with a skeleton; every new page will follow this pattern.

4. **2026-11-15 · `Date.now()` blocked during prerender on `/setup`.** Supabase reads the clock to check token expiry, which Next.js 16 doesn't allow while pre-rendering.
   **Fix:** `await connection()` at the start of `createClient()` in `src/lib/supabase/server.ts`.

3. **2026-11-15 · App crashed with "Invalid supabaseUrl".** The URL line in `.env.local` was doubled (`NAME=NAME=https://…`).
   **Fix:** Corrected the line and restarted `npm run dev`.

2. **2026-11-15 · `.env.local` still had placeholder values.** The keys hadn't been saved to the right file.
   **Fix:** Filled in the URL and the public `sb_publishable_…` key in `.env.local` (not `.env.example`).

1. **2026-11-15 · `npm run build` failed with "Supabase is not configured".** The settings were checked before the page was known to depend on a request.
   **Fix:** Read the request before checking the settings in `src/lib/supabase/server.ts` (later replaced by fix 4).
