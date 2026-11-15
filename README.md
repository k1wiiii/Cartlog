# Grocery-app
A small project to help my household keep track of our grocery

Family Groceries: a mobile-friendly app for one household to see what groceries we have, what we need to buy, and how much we spend.

**Stack:** Next.js (App Router) + Tailwind CSS, Supabase (Postgres, Auth, Row Level Security).

## Run it locally

1. Install Node.js LTS.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env.local` and fill in your Supabase project URL and public anon/publishable key. Never use the service_role/secret key. For receipt scanning, also set `RECEIPT_AI_BASE_URL`, `RECEIPT_AI_API_KEY` and `RECEIPT_AI_MODEL` and/or `AZURE_DOCINT_ENDPOINT` and `AZURE_DOCINT_KEY` for Azure Document Intelligence (server only, no `NEXT_PUBLIC_`; see `.env.example`).
4. In the Supabase SQL Editor, run each file in `supabase/migrations/` once, oldest first.
5. In Supabase → Authentication → URL Configuration, set Site URL to `http://localhost:3000` and add `http://localhost:3000/auth/callback` to Redirect URLs.
6. Start the app:
   ```bash
   npm run dev
   ```
   Then open http://localhost:3000.

Run the tests (no Supabase needed): validation rules and the database security rules.

```bash
npm test
```

Problems we've hit and how we fixed them: [docs/issues-log.md](docs/issues-log.md).

Putting it online (Vercel + Supabase), environment variables, security headers and
database backups: [docs/deployment.md](docs/deployment.md).

## Project structure

```
src/
  app/                    Pages and routes only (what URL shows what)
    (auth)/               Screens before you're inside the app
      login/              /login: sign in and create account
      auth/callback/      /auth/callback: links from Supabase emails
      setup/              /setup: create your household
      join/[token]/       /join/...: accept a household invite
    (app)/                Screens inside the app (sign-in + household required)
      layout.tsx          Checks the session, shows the header
      page.tsx            / : home: the inventory (what's at home)
      household/          /household: members and invites
      purchases/new/      /purchases/new: add a purchase (scan a receipt, type it, or both)
      purchases/scan/     old address; redirects to /purchases/new?mode=scan
      list/               /list: the shared shopping list
      inventory/          old address; redirects to /
      reports/            /reports: spending by store and month, and the purchases (delete an item or a purchase)
      error.tsx           "Something went wrong" inside the app (keeps the header)
    layout.tsx            Root HTML layout, fonts, page title
    error.tsx             "Something went wrong" for pages outside the app
    global-error.tsx      Last-resort error screen if the root layout itself fails
    not-found.tsx         Friendly "page not found"
    globals.css           Global styles (Tailwind)
  features/               The logic behind each feature
    auth/                 Sign in/up/out actions, login form, session checks
    household/            Create-household action and form, member queries
    inventory/            What's at home: status action, adding bought items (server only)
    invitations/          Invite links: create, cancel, accept
    purchases/            Purchase form, validation (Zod) and save action
    receipts/             Receipt upload, photo checks, reading (Azure or AI), scan screen,
                          household memory of item names (name-memory.ts)
      scanner/            In-browser "document scanner": find edges, straighten, clean up
    reports/              Spending report: date ranges (Zod), the report action
    shopping-list/        Shopping list: actions, queries, the list screen
  components/ui/          Shared building blocks: Button, Card, Field, Alert, Toast
  components/route-error.tsx  The "something went wrong" screen (shows only a reference code)
  lib/money.ts            Money as integer cents; exact formatting (no floating point)
  lib/security-headers.ts Content-Security-Policy (per-request nonce) and other security headers
  lib/request-limits.ts   Upload size limits (5 MB uploads, 1 MB elsewhere, 4 MB photos)
  lib/supabase/           Supabase clients for browser, server and proxy
  proxy.ts                Runs before every request: refuses oversized requests, sets the CSP,
                          refreshes the session, sends signed-out visitors to /login
supabase/migrations/      Database tables and security rules (SQL)
supabase/tests/           Database tests (npm run test:db)
docs/deployment.md        Going live: env vars, Vercel + Supabase setup, backups
docs/issues-log.md        Problems we've hit and how we fixed them
receipt-eval/             Receipt test kit: score the AI on real receipts (see its README)
scripts/                  Developer scripts (npm run eval:receipts, npm run backup:db)
```

Folders in brackets, like `(auth)`, group pages without changing their URLs.
