# Security policy

Cartlog is a personal project, run for my own household and a few family members.
It stores shopping data and receipt photos, so security reports are welcome.

## Reporting a vulnerability

Please report it privately through GitHub: the **Security** tab of this repository →
**Report a vulnerability**. Do not open a public issue.

Include what you found, how to reproduce it and what it could affect. I aim to reply
within a week. Please test only against your own local copy, not the live app.

## How the app is protected

| Area | Protection |
|---|---|
| One household's data | Postgres Row Level Security on every table, covered by database tests in `supabase/tests/` |
| Secrets | API keys for receipt reading are server-only (no `NEXT_PUBLIC_` prefix); the database password and service-role key are never used by the app |
| Cross-site scripting | Content-Security-Policy with a fresh nonce per request |
| Error pages | Show only a reference code; details stay in the server logs |
| Large uploads | Request limits of 5 MB for uploads, 1 MB elsewhere, 4 MB per receipt photo |
| Paid API use | Receipt scans limited to 60 a day per household and 60 a day per person |
| Container | Multi-stage Docker image running as a non-root user, with no `.env` files in any layer |

Details are in [docs/deployment.md](docs/deployment.md).

## Where receipt data goes

A scanned receipt photo is stored in Supabase Storage and sent to Azure AI Document
Intelligence and/or an OpenAI-compatible model API (configured in `.env.example`) to
read the items. Nothing else leaves the app.

## Known risks

Open risks and their planned fixes are tracked in [docs/risk-register.md](docs/risk-register.md).
