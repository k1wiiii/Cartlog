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
3. Copy `.env.example` to `.env.local` and fill in your Supabase project URL and public anon/publishable key. Never use the service_role/secret key.
4. In the Supabase SQL Editor, run `supabase/migrations/20261115000000_app_foundation.sql` once.
5. In Supabase → Authentication → URL Configuration, set Site URL to `http://localhost:3000` and add `http://localhost:3000/auth/callback` to Redirect URLs.
6. Start the app:
   ```bash
   npm run dev
   ```
   Then open http://localhost:3000.

Problems we've hit and how we fixed them: [docs/issues-log.md](docs/issues-log.md).
