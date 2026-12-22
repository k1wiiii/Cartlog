# Issues log

Newest first. One or two lines each: the issue, then the fix.

49. **2026-11-16 · Audit: the daily receipt-scan limit (paid AI readings) could be bypassed.** It was per household only, and a person can create households freely (up to 10 at once), leave or delete them, and start again: one account claimed 180+ scans in a row in a test.
   **Fix:** `20261207000000` adds a per-person limit (60/day across all households) and keeps the scan log when a household is deleted; regression test `scan-limit-per-person`.

48. **2026-11-16 · Scanned items showed raw receipt text ("A BUTTER UNSALTD227G") instead of clean names.** Earlier untidied scans had saved raw text as the household's "preferred" name, which then beat the AI's name on every scan (and was fed to the AI as a MUST-use name); a failed tidy-up also kept raw names silently.
   **Fix:** `20261205000000` deletes raw-copy entries and refuses new ones (letters/digits compare); grocery-expert naming prompt in both readers; tidy reply pairs `original_text` with `normalized_name`, checked per line; both names required per item, and any name still raw is flagged for checking.

47. **2026-11-16 · Deleting purchases ("permission denied for table purchases", 42501) and adding stock (ON CONFLICT error) failed on the live database.** Only the ALTER TABLE/grant part of `20261202000000` had been run, so the old functions (hard DELETE, upsert on the dropped index) were still in place.
   **Fix:** Run `20261202000000` in full, then `20261203000000` again; regression test `soft-delete-partial-repair`. Write actions now log the full Supabase error (code, details, hint) on the server.

46. **2026-11-16 · Audit: two feedback messages sent at the same moment could both pass the 20-per-day limit (each counted 19).**
   **Fix:** The rate-limit trigger takes a per-person advisory lock before counting (`20261130000000`).

45. **2026-11-16 · Audit: two reorders saved at once could mix their orders, and a stale screen (missing an item) could give two items the same position.**
   **Fix:** `reorder_inventory_items()` takes a per-household advisory lock and renumbers every item 1..n in one statement (unlisted items after, in their current order); covered by a DB test.

44. **2026-11-16 · A failed drag or delete showed the message twice ("Couldn't save the new order. We couldn't save the new order…").**
   **Fix:** The inventory actions now return just "Please try again."; the list adds which item or action failed.

43. **2026-11-16 · New inventory items got `max(sort_order) + 1` in a trigger, so items saved together (one receipt) all got the same number and tied.**
   **Fix:** New items take the next value from a private sequence instead, so each gets its own place at the end; covered by a DB test.

42. **2026-11-16 · Spending loaded the report, then the purchases, one after the other; List did the same with the list and its suggestions.**
   **Fix:** Spending checks the date range without the database and streams the report and the purchases in parallel `<Suspense>` sections; List runs both queries at once.

41. **2026-11-16 · Tapping a tab did nothing for up to a second: every page is dynamic and none had a `loading.tsx`, so Next.js skipped prefetching and waited for the whole page.**
   **Fix:** Added a `loading.tsx` with a page-shaped skeleton to each route, so the shell is prefetched. In a production build, pages now show in about 40–110 ms.

40. **2026-11-16 · `delete ... returning ... into v_found` left `v_found` NULL (not false) when no row matched, so `if not v_found` would never raise "not found".**
   **Fix:** Used PL/pgSQL's `FOUND` after the delete instead; covered by a DB test.

39. **2026-11-15 · The Spending date pills clipped the right edge of the last pill: Tailwind `ring-1` is drawn outside the element, and the `overflow-x-auto` scroller cut it off.**
   **Fix:** Gave the scroller `p-1` (pulled back with `-m-1`), extra right padding (`pe-4`) and `whitespace-nowrap`.

38. **2026-11-15 · Setting `RECEIPT_READER=ai` on Vercel made the live app read receipts with the AI only, but the goal was Azure for reading plus the AI for names.**
   **Fix:** Removed `RECEIPT_READER` and redeployed; added `tidy-names.ts`, which sends only Azure's item lines to the AI model to tidy them, keeping Azure's names if it fails.

37. **2026-11-15 · The merged purchase form called `setErrors` while merging a scan before that state was declared (temporal dead zone crash).**
   **Fix:** Moved the merge-during-render block below every `useState` in `purchase-form.tsx`.

36. **2026-11-15 · Merging Scan into `/purchases/new` would have hit the 1 MB request limit: receipt uploads now post to that page, but only `/purchases/scan` was allowed 5 MB.**
   **Fix:** Added `/purchases/new` to `UPLOAD_PATHS` in `request-limits.ts`, with a test.

35. **2026-11-15 · After switching the font in `globals.css`, the dev server kept serving the old CSS, even after a restart.**
   **Fix:** Stopped the dev server, deleted the `.next` folder, started it again.

34. **2026-11-15 · `vercel link` appended `.env*` to `.gitignore` after our `!.env.example` line, which would re-ignore the example file.**
   **Fix:** Kept only its `.vercel` line; added `.vercelignore` so CLI deploys never upload `.env*` or `backups/`.

33. **2026-11-15 · The Vercel Supabase integration copied admin secrets into the project (service_role, secret key, JWT secret, `POSTGRES_*` password and URLs).** The app never uses them.
   **Fix:** Removed all 10 from Vercel (the CLI needs `--confirm-name` for each). Only the URL and anon/publishable keys remain.

32. **2026-11-15 · `vercel` wasn't found in a terminal opened before the CLI was installed (it reads PATH only when it opens).**
   **Fix:** Reload PATH in that window or open a new terminal; `npx vercel@latest` also works.

31. **2026-11-15 · The Supabase CLI's `--db-url` flag is deprecated (removed in v4).**
   **Fix:** The backup script uses `--remote=<url>`, checked against the CLI reference.

30. **2026-11-15 · Running `npx supabase --help` to check the backup flags was blocked by the safety check.**
   **Fix:** Checked the flags in Supabase's online CLI docs instead.

29. **2026-11-15 · A strict CSP (`script-src 'self'` + SRI hashes) blocked Next.js's 63 inline scripts, so the app didn't load.**
   **Fix:** The proxy now gives each request its own CSP nonce; Partial Prerendering is off so every page can carry it.

28. **2026-11-15 · Streamed (Suspense) content never appears in the browser pane while it's hidden.** The page stays on its heading, so tests looked stuck.
   **Fix:** Show the pane while testing, or read the server's HTML with `fetch()` instead.

27. **2026-11-15 · A perl edit used `|` as a literal, but perl read it as "or", and it broke a line in `inventory-list.tsx`.** Typecheck caught it.
   **Fix:** Fixed the line by hand; make edits that contain `|` with the Edit tool, not perl or sed.

26. **2026-11-15 · `formatCents()` divided cents by 100 as a float before formatting.** Fine for small amounts, but `299999999999999997` showed as $3,000,000,000,000,000.00.
   **Fix:** It now formats an exact decimal string built with BigInt (`centsToDecimalString`), so no float is ever involved.

25. **2026-11-15 · Audit L8: the inventory toast said "still <old status>", which could be wrong if someone else changed the item.**
   **Fix:** The toast no longer names a status; the list shows the server's status.

24. **2026-11-15 · Audit L7: without `NEXT_PUBLIC_SITE_URL`, emailed links were built from the request's Host header (forgeable).**
   **Fix:** `getSiteUrl()` throws in production when it isn't set.

23. **2026-11-15 · Audit L6: the auth callback also accepted the unused `token_hash` flow, and set a `next` with `?query` as a pathname.**
   **Fix:** Only the PKCE `?code=` flow; redirect via `new URL(next, origin)`.

22. **2026-11-15 · Audit L5: a retried save showed "Purchase saved" with no hint it had been saved before.**
   **Fix:** The saved screen says it was already saved and not added twice.

21. **2026-11-15 · Audit L4: photos from scans never saved stayed in storage forever.**
   **Fix:** Storage policy allows deleting unused photos over an hour old; each scan tidies up older ones in `after()`.

20. **2026-11-15 · Audit L3: no clickjacking, sniffing or referrer headers.**
   **Fix:** `headers()` in `next.config.ts`: CSP `frame-ancestors 'none'`, X-Frame-Options, nosniff, `Referrer-Policy: same-origin`.

19. **2026-11-15 · Audit L2 + L9: the last admin could leave or step down, and invites outlived their creator's admin role.**
   **Fix:** Trigger `keep_an_admin` refuses it (`last_admin`); invites from a non-admin count as revoked.

18. **2026-11-15 · Audit L1: a person could join or create several households, but the app only shows one.**
   **Fix:** `create_household` / `accept_invitation` raise `already_in_household`; invite preview says `in_other_household`.

17. **2026-11-15 · Audit M3: a receipt save stored the purchase, then names and inventory in separate calls, so a failure left them out of step.**
   **Fix:** `save_receipt_purchase()` does all three in one transaction.

16. **2026-11-15 · Audit M1 + M2: line totals weren't checked against quantity × price, and scans had no limit (unbounded AI cost and storage).**
   **Fix:** Zod check plus a DB constraint; `claim_receipt_scan()` allows 60 scans per household per day.

15. **2026-11-15 · Audit H1: open redirect. `safeNextPath("/\t/evil.example")` passed and the browser went to evil.example.**
   **Fix:** Reject control characters and backslashes, parse with `URL` and require the same origin.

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
