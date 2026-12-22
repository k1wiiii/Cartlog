# Deploying Cartlog (Phase 6: family trial)

How to put the app on the internet safely, what protects it, and how to back it up.
Hosting: **Vercel** (the Next.js app) + **Supabase** (database, sign-in, receipt photos).

---

## 1. What protects the app in production

| Risk | Protection | Where |
|---|---|---|
| Error pages leaking stack traces, table names or keys | Every error screen shows a friendly message and only Next.js's opaque **reference code** (digest). The full error stays in the server logs under the same code. Tested with a page that threw a fake secret: none of it reached the browser. | `src/app/error.tsx`, `src/app/(app)/error.tsx`, `src/app/global-error.tsx`, `src/components/route-error.tsx` |
| Cross-site scripting (an injected `<script>` or `onerror=`) | **Content-Security-Policy with a fresh nonce per request**: only scripts carrying that request's nonce run. No `unsafe-inline` or `unsafe-eval` for scripts in production. Tested: an injected inline script and an inline event handler were both blocked. | `src/proxy.ts`, `src/lib/security-headers.ts` |
| Clickjacking (the app shown inside another site's frame) | `frame-ancestors 'none'` + `X-Frame-Options: DENY` | same |
| MIME sniffing, leaking URLs, unused browser features | `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy` (camera, microphone, location, payment off) | `next.config.ts` |
| Downgrade to plain HTTP | `Strict-Transport-Security` (2 years) + `upgrade-insecure-requests` | same |
| Denial of service with huge uploads | 4 layers of size limits (section 4) | `src/lib/request-limits.ts`, `src/proxy.ts`, `next.config.ts` |
| Fingerprinting | No `X-Powered-By` header, no browser source maps | `next.config.ts` |
| Data loss | Daily database backups (section 6) | `scripts/backup-db.ps1` |

### Why every page is rendered per request
A CSP nonce must be different for every response. A page shell built ahead of time
(Partial Prerendering / `cacheComponents`) can't contain one, and the Next.js docs say
nonces and PPR don't mix. Without a nonce the only option is `script-src 'unsafe-inline'`,
which lets injected scripts run. We tried the other route, a hash-only CSP with Subresource
Integrity: Next.js's inline page-data scripts were blocked and the app didn't work. So PPR
is off and the root layout calls `connection()`. Every page here is per-user behind a
sign-in anyway, so the only cost is the instant static heading before data loads.

### What the CSP allows
```
default-src 'self'
script-src 'self' 'nonce-<random per request>' 'strict-dynamic'     (+ 'unsafe-eval' in dev only)
style-src 'self' 'unsafe-inline'       styles can't run code; needed for style="" attributes
img-src 'self' blob: data: https://<project>.supabase.co     receipt previews + Supabase images
connect-src 'self' https://<project>.supabase.co
font-src 'self'   worker-src 'self' blob:   media-src 'self' blob:   manifest-src 'self'
object-src 'none'   frame-src 'none'   frame-ancestors 'none'   base-uri 'self'   form-action 'self'
upgrade-insecure-requests
```
The Supabase origin is taken from `NEXT_PUBLIC_SUPABASE_URL`. If that isn't a valid https URL,
it's left out rather than loosening the policy.

---

## 2. Environment variables

| Variable | Local dev (`.env.local`) | Vercel (Project → Settings → Environment Variables) | Browser can see it? |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ required | ✅ Production (+ Preview) | Yes, by design |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✅ required: the **anon / publishable** key | ✅ Production (+ Preview) | Yes, by design (RLS protects data) |
| `NEXT_PUBLIC_SITE_URL` | ✅ `http://localhost:3000` | ✅ **Required in production**: `https://<your domain>` with no trailing slash. The app refuses to build email links without it. | Yes |
| `AZURE_DOCINT_ENDPOINT` | optional (receipt scanning) | ✅ if scanning with Azure; mark **Sensitive** | **No**, server only |
| `AZURE_DOCINT_KEY` | optional | ✅ if scanning with Azure; mark **Sensitive** | **No** |
| `RECEIPT_AI_BASE_URL` | optional: AI model that tidies Azure's item names (and backup reader) | ✅ if used; **Sensitive** | **No** |
| `RECEIPT_AI_API_KEY` | optional | ✅ if used; **Sensitive** | **No** |
| `RECEIPT_AI_MODEL` | optional | ✅ if used | **No** |
| `RECEIPT_READER` | optional: `azure` or `ai` to force one. Leave unset to read with Azure and tidy names with the AI | ❌ leave unset | No |
| `RECEIPT_TIDY_NAMES` | optional: `0` turns the AI name tidy-up off | optional | No |
| `RECEIPT_NO_FALLBACK` | test kit only | ❌ don't set | No |

**Never set these anywhere in the app, locally or on Vercel:**
- the Supabase **service_role / secret** key: it bypasses Row Level Security. The app refuses to start if it sees one in the anon key slot.
- the **database password / connection string**: it's only for backups, in `.env.backup` on your own PC (section 6).

Notes:
- `NEXT_PUBLIC_*` values are **baked into the browser code at build time**. After changing one on Vercel, **redeploy**.
- Server-only keys have no `NEXT_PUBLIC_` prefix, so they can never reach the browser bundle.
- All `.env*` files except `.env.example` are git-ignored. Never commit real values.
- Preview deployments get their own URLs. Sign-up email links point at `NEXT_PUBLIC_SITE_URL`, so for the trial, test sign-up on Production only.

---

## 3. Going live, step by step

### Supabase (production project)
1. **Run every migration in `supabase/migrations/`, oldest first**, in the SQL Editor (23 files, `20261115…` to `20261207…`). Each one is a single transaction: it either fully applies or changes nothing. `20261127000000_drop_inventory_category.sql` deletes the inventory `category` column and the "By category" report: run it only after the code that no longer uses categories is deployed, and take a backup first. `20261128000000_delete_purchases.sql` only adds the two delete functions used by Spending → Purchases; run it before (or right after) deploying that code, or the bin buttons show an error. `20261129000000_inventory_order_and_feedback.sql` adds the inventory `sort_order` column, `reorder_inventory_items()` and the write-only `user_feedback` table; run it before deploying the drag-and-drop/feedback code, or saving an order and sending feedback show an error (the Home list still loads, A to Z). `20261130000000_reorder_and_feedback_races.sql` only replaces two functions so that simultaneous reorders and feedback can't race. `20261201000000_multiple_households.sql` lets people join more than one household (up to 10); run it before deploying the household switcher, or "Join another household" says they're already in a household. `20261202000000_soft_delete_and_item_merge.sql` adds `deleted_at` (soft delete) to inventory items and purchases, and `quantity`/`normalized_name` to inventory items; run it BEFORE deploying the code that uses them, or Home and Spending fail to load. `20261203000000_restore_deleted.sql` adds `restore_inventory_item()`/`restore_purchase()` for the "Recently deleted" page; without it the page lists deleted things but Restore shows an error. `20261204000000_household_dictionary.sql` renames `item_name_memory` to `household_dictionary` (keeping the learned names) and makes a dictionary failure unable to stop a receipt save; run it before deploying the code that reads `household_dictionary` (until then scans work, just without learned names). `20261205000000_dictionary_cleanup.sql` deletes dictionary entries whose preferred name is just the printed receipt text and stops new ones. `20261206000000_purchase_inventory_link.sql` records which purchase first added each inventory item (`source_purchase_id`, not a foreign key) and lets `delete_purchase()` also soft-delete those items; run it BEFORE deploying the delete dialog code, or the "Also remove these items" option shows an error (plain deletes keep working). `20261207000000_scan_limit_per_person.sql` adds a per-person daily receipt-scan limit (60) on top of the per-household one, and keeps the scan log when a household is deleted, so new or deleted households can't be used to get more paid AI readings.
2. **Authentication → URL Configuration**
   - Site URL: `https://<your domain>`
   - Redirect URLs: `https://<your domain>/auth/callback` (keep `http://localhost:3000/auth/callback` only while you still develop against this project)
3. **Authentication → Sign In / Providers → Email**: keep **Confirm email** on. Use the default email templates (they use the `?code=` link this app accepts).
4. **Authentication → Rate Limits**: keep the defaults (they limit sign-up and sign-in attempts).
5. **Project Settings → API Keys**: copy the **anon/publishable** key only.
6. Storage: the `receipts` bucket is created by the migrations: private, JPEG/PNG/WebP only, 5 MB per file.

### Vercel
1. Import the GitHub repo `k1wiiii/Grocery-app` → Framework: Next.js (auto-detected).
2. Add the environment variables from section 2 **before** the first deploy.
3. Deploy. Add your domain under Project → Settings → Domains (HTTPS is automatic).
4. Check the headers:
   ```bash
   curl -sI https://<your domain>/login
   ```
   You should see `content-security-policy` with a `nonce-…`, `strict-transport-security`, `x-frame-options: DENY`, `x-content-type-options: nosniff`, `referrer-policy: same-origin`, and **no** `x-powered-by`.
5. Sign up with a real email, create the household, invite the family from **Household**.

### Before inviting the family (checklist)
- [ ] All 23 migrations run on the production Supabase project
- [ ] Supabase Site URL + Redirect URL set to the production domain
- [ ] Vercel env vars set; `NEXT_PUBLIC_SITE_URL` is the https domain
- [ ] No service_role key or DB password anywhere in Vercel
- [ ] Headers checked with `curl -sI` (step 4)
- [ ] A test purchase, scan, list item and report work on a phone
- [ ] First backup taken and a restore tested (section 6)

---

## 4. Upload size limits (denial of service)

| Layer | Limit | What it stops |
|---|---|---|
| **Proxy**, before any session or database work (`src/proxy.ts`) | Requests with a body must declare their size (`Content-Length`). Over **5 MB** on the scan page, or over **1 MB** anywhere else: **413**. No size declared (chunked): **411**. | Big requests are dropped before the app reads them. |
| **Server Actions** (`serverActions.bodySizeLimit: "5mb"`) | 5 MB, counted on the bytes actually received | A client that lies in `Content-Length`. Tested: refused. |
| **Proxy buffering** (`proxyClientMaxBodySize: "5mb"`) | Never buffers more than 5 MB in memory | Memory exhaustion |
| **The photo itself** (`validate-image.ts`, the scan screen) | **4 MB**, and the real file type checked from its bytes | Room for upload overhead, and under **Vercel's 4.5 MB request limit**. The in-browser scanner already shrinks photos to 3.8 MB or less. |
| **Supabase Storage bucket** | 5 MB per file, images only | Direct uploads that skip the app |

All limits live in `src/lib/request-limits.ts` and are unit tested.

---

## 5. When something goes wrong

- People see "Something went wrong" with a **Reference: 1234567890** code. Ask them for it.
- Vercel → Project → **Logs**, search for that number: the full error is logged with `digest: '1234567890'`.
- Errors inside the app keep the header and navigation (`src/app/(app)/error.tsx`); errors anywhere else get `src/app/error.tsx`; a broken root layout gets `src/app/global-error.tsx` (its own `<html>`, with a full-reload link).
- Unknown addresses show a friendly **Page not found** (`src/app/not-found.tsx`).

---

## 6. Backups

### What Supabase does for you
- **Free plan: no backups you can restore.** Supabase recommends Free projects export their own data regularly with `supabase db dump` and keep off-site copies.
- **Pro plan ($25/month):** automatic daily backups, kept 7 days, restorable from Dashboard → Database → Backups. **Point-in-Time Recovery** is a paid add-on (Pro or higher) that restores to any moment, losing at most about 2 minutes.
- **Receipt photos are not in any database backup.** Storage files aren't part of the database. See "Receipt photos" below.

**Recommendation for the trial:** run the backup script daily, keep copies off your PC,
and move to Pro (daily backups) if the family keeps using it.

### Daily backup (your PC)
1. Install **Docker Desktop** and start it. The Supabase CLI runs `pg_dump` in a container that matches Supabase's Postgres version.
2. Get the connection string: Supabase → **Connect** → **Session pooler** (or Direct, if your network has IPv6). Put it in a new file `.env.backup` in the project folder:
   ```
   SUPABASE_DB_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
   ```
   This file is git-ignored. It's the master key to the database: keep it only on your PC.
3. Run:
   ```bash
   npm run backup:db
   ```
   This writes `backups/<date>_<time>/roles.sql`, `schema.sql`, `data.sql` (Supabase's recommended three-file dump) and keeps the newest 30. `backups/` is git-ignored.
4. Copy each backup somewhere off the PC, for example an encrypted cloud folder.

The exact commands the script runs:
```bash
npx supabase db dump --remote="$SUPABASE_DB_URL" -f roles.sql --role-only
npx supabase db dump --remote="$SUPABASE_DB_URL" -f schema.sql
npx supabase db dump --remote="$SUPABASE_DB_URL" -f data.sql --use-copy --data-only -x "storage.buckets_vectors" -x "storage.vector_indexes"
```

To run it every day at 9 pm with Windows Task Scheduler (PC must be on, Docker running):
```bash
schtasks /Create /SC DAILY /ST 21:00 /TN "Grocery DB backup" /TR "powershell -NoProfile -ExecutionPolicy Bypass -File C:\dev\grocery-app\scripts\backup-db.ps1"
```

**Without Docker:** plain `pg_dump` (version 17 or newer) backs up the app's own tables:
```bash
pg_dump "$SUPABASE_DB_URL" --format=custom --no-owner --no-privileges --schema=public --schema=private --file=grocery-app.dump
```
This doesn't include sign-in accounts (`auth` schema). Prefer the script.

### Restoring (into a new Supabase project)
Test this once before the trial, so you know it works.
```bash
psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql --file schema.sql --command "SET session_replication_role = replica" --file data.sql --dbname "<new project's connection string>"
```
`session_replication_role = replica` switches triggers off while the data loads, so it isn't
re-processed. Afterwards, point the app's env vars at the new project and redeploy. If you see
errors about `supabase_admin` ownership, Supabase's guide says to comment out those
`ALTER ... OWNER TO "supabase_admin"` lines in `schema.sql`.

### Receipt photos
The database keeps each photo's path; the photo itself is in Supabase Storage (bucket `receipts`).
- Losing photos loses the **evidence**, not the **numbers**: every purchase and amount is in the database backup.
- To keep copies: Supabase → Storage → `receipts` → download folders, now and then.
- An automatic copy would need the service_role key, which this project never uses. If photos become important, move to Pro and add a separate, admin-only backup job outside this repo.
