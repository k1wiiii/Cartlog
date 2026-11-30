## Runtime & Framework Baseline (Verified 2026-11-28)
* **Next.js:** `16.4.6`
* **React / React DOM:** `19.3.1` (`deduped` single tree verified via `npm ls next react`)

# Cartlog Architecture
1) External Dependencies & Failure Modes

### 1. Azure Document Intelligence (OCR)
* **Subscription & Plan:** Azure for Students ($100 credit / 12 months) — [Azure for Students FAQ](https://azure.microsoft.com/en-us/free/free-account-students-faq/)
* **Hard Spending Stop:** Yes — Spending limit enabled (suspends subscription at $0 credit; no credit card overage) — [Azure Spending Limit](https://learn.microsoft.com/en-us/azure/cost-management-billing/manage/spending-limit) (Section: *How the spending limit works*)
* **Tier & Quotas:** F0 (Free) — 500 pages/month; rate-limited to 1 transaction per second (TPS) — [Service Limits](https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/service-limits?view=doc-intel-4.0.0) (Section: *Service limits — Free tier F0*)
* **Monthly Quota Exceeded:** Returns HTTP `403` (`Out of call volume quota` — **Unverified in official reference docs**; official error table documents `403` for auth/policy failures like `AuthorizationFailed` and `OutboundAccessForbidden`, so fallback must inspect `error.code` / `innererror.code` rather than status alone) — [Resolve Errors](https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/how-to-guides/resolve-errors?view=doc-intel-4.0.0) (Section: *Error codes — Forbidden*)
* **Rate Limit Exceeded:** Returns HTTP `429` (`Too Many Requests`) — [Resolve Errors](https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/how-to-guides/resolve-errors?view=doc-intel-4.0.0) (Section: *Error codes*)
* **Fallback / Mitigation:** Unverified — need to test whether `403` cleanly triggers the Qwen model fallback or returns an error to the UI.

### 2. NUS SoCLaaS (LLM API)
* **Provider:** NUS SoCLaaS (Free $800 / month credit allocation) — [NUS SoCLaaS Portal](https://soclaas.comp.nus.edu.sg) (requires NUS network/VPN; Section: *API Documentation / Limits*)
* **Hard Spending Stop:** Yes — requests are rejected when daily or monthly limits are hit — [NUS SoCLaaS Portal](https://soclaas.comp.nus.edu.sg) (Section: *Rate Limits & Quotas*)
* **Limits:** 90 req/min, $80/day, and $800/month per API key — [NUS SoCLaaS Portal](https://soclaas.comp.nus.edu.sg) (Section: *Rate Limits & Quotas*)
* **Errors:** `401` (Invalid/missing/revoked API key) | `403` (Forbidden key for that model) | `429` (Hit rate limit or quota limit) | `400` (Request body is invalid, missing fields) | `5xx` (SoCLaaS or upstream model temporary issue, retry safely with backoff) — [NUS SoCLaaS Portal](https://soclaas.comp.nus.edu.sg) (Section: *Error Codes*)

### 3. Supabase (Database & Auth)
* **Subscription Plan:** Free tier (1 project for Production, 1 separate project for Staging — 2 active Free projects max) — [Billing on Supabase](https://supabase.com/docs/guides/platform/billing-on-supabase) (Section: *Free Plan quotas*)
* **Hard Spending Stop:** Yes — Free plan has $0 overage billing (no charges incurred; Spend Cap toggle applies only to Pro) — [Cost Control](https://supabase.com/docs/guides/platform/cost-control) (Section: *Spend Cap*)
* **MAU Quota:** 50,000 Monthly Active Users (MAU) — [Manage Monthly Active Users](https://supabase.com/docs/guides/platform/manage-your-usage/monthly-active-users) & [Billing on Supabase](https://supabase.com/docs/guides/platform/billing-on-supabase) (Section: *Free Plan quotas*)
* **Resource Quotas:** 500 MB database, 1 GB file storage, 5 GB uncached egress (+ 5 GB cached egress) — [Billing on Supabase](https://supabase.com/docs/guides/platform/billing-on-supabase) (Section: *Free Plan quotas*)
* **Limit Exceeded Behavior:** Sends email notification and enters a grace period; if usage remains over quota, Fair Use Policy restrictions apply (project paused, database switched to read-only mode, or API requests return HTTP `402`) — [Billing FAQ](https://supabase.com/docs/guides/platform/billing-faq) (Section: *What happens when I exceed my quota?*)
* **Operational Notes:** Free projects automatically pause after 7 days of inactivity (applies to both production and staging); no automatic backups on Free tier — [Project Pausing](https://supabase.com/docs/guides/platform/project-pausing) & [Database Backups](https://supabase.com/docs/guides/platform/backups)

### 4. Vercel (Current Production Host)
* **Plan:** Hobby (Free — non-commercial use only) — [Vercel Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines) (Section: *Commercial usage*)
* **Hard Spending Stop:** Yes — Hobby has no credit card overage billing; deployments are disabled or paused when usage caps are exceeded — [Vercel Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines) (Section: *Hobby*)
* **HTTP `402` (`DEPLOYMENT_DISABLED`):** Deployment disabled after exceeding Hobby plan usage limits (e.g., bandwidth or function invocation caps) or account/billing standing issues; requires usage check and manual redeploy/upgrade to restore — [Vercel Errors: `DEPLOYMENT_DISABLED`](https://vercel.com/docs/errors/DEPLOYMENT_DISABLED)
* **HTTP `503` (`DEPLOYMENT_PAUSED`):** Deployment paused due to sustained plan quota overages, Fair Use Guidelines enforcement, or manual/budget pause; does not auto-resume — [Vercel Errors: `DEPLOYMENT_PAUSED`](https://vercel.com/docs/errors/DEPLOYMENT_PAUSED)
* **HTTP `503` (`FUNCTION_THROTTLED`):** Serverless Functions exceeded concurrent execution limits during a traffic spike or slow upstream API responses — [Vercel Errors: `FUNCTION_THROTTLED`](https://vercel.com/docs/errors/FUNCTION_THROTTLED)


## 2) Route Error-Path Matrix

| Route / Function | Dependency Failure | Upstream Signal | Current Cartlog Behavior (Verified 2026-11-28) | Target Behavior (Planned) |
| :--- | :--- | :--- | :--- | :--- |
| `POST /purchases/new` (`extractReceipt` in `extract-receipt.ts`) | Azure invalid/revoked key or auth failure | HTTP `401` or auth `403` | Maps to `provider_error`; **silently falls back to SoCLaaS vision model** and returns `200 OK` (tracked in `RISK-004`) | Fail fast on `401` and non-quota `403`; alert operator; do **not** burn SoCLaaS quota |
| `POST /purchases/new` (`extractReceipt` in `extract-receipt.ts`) | Azure rate limit or monthly quota exhausted | HTTP `429` or verified quota `403` | Maps to `provider_error`; falls back to SoCLaaS vision model | Branch on `error.code` / `Retry-After`; fallback to SoCLaaS only if global daily cap allows |
| `POST /purchases/new` (`extractReceipt` in `extract-receipt.ts`) | Azure + SoCLaaS both fail | HTTP `401` / `429` / `5xx` on both | Logs status code server-side only; returns safe generic string (`"The receipt reader had a problem..."`); user falls back to manual entry | Keep safe UI message; separate `429` burst rate limits from daily/monthly cap exhaustion |
| `POST /purchases/new` (`tidyNames` in `extract-receipt.ts`) | SoCLaaS text normalization fails or times out | Non-`200` or `45s` timeout | Logs status/error name server-side; **gracefully keeps raw Azure item names** without failing the scan | Keep current graceful degradation |
| All authenticated routes | Supabase Free tier paused or read-only | Connection error / `402` / read-only SQL error | Unverified — not yet tested against a paused project | Display maintenance notice; never leak raw Postgres/Supabase error strings |

## 3) Related Architectural Documents
* **Decision Record:** [ADR-001: Run Production and Staging on Free Tiers with Provider Hard Spending Stops](adr/001-free-tier-hard-stops.md)
* **Active Risk Register:** [docs/risk-register.md](risk-register.md) (`RISK-001` through `RISK-004`)
* **Fault Injection Log:** [docs/incidents/2026-11-28-azure-invalid-key.md](incidents/2026-11-28-azure-invalid-key.md)






| Variable Name | Public or Secret | Build-time or Runtime | Vercel Scope | Notes / Trap Check |
| :--- | :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Build-time (and client runtime) | Production, Preview, Development | Safe to expose;Preview uses staging project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | Build-time (inlined into client bundle) | Production, Preview, Development | Must be anon/publishable key only, never `service_role` |
| `NEXT_PUBLIC_SITE_URL` | Public | Build-time (inlined into client bundle) | Production, Preview, Development | Match each environment's app URL |
| `RECEIPT_AI_BASE_URL` | Server config (non-secret URL) | Runtime | Production, Preview, Development | Server-only; no `NEXT_PUBLIC_` prefix |
| `RECEIPT_AI_API_KEY` | Secret | Runtime | Production, Preview (staging value only), Development | Never `NEXT_PUBLIC_`, Docker `ARG`/`ENV`, or Prod value in Preview |
| `RECEIPT_AI_MODEL` | Server config (non-secret model ID) | Runtime | Production, Preview, Development | Server-only; no `NEXT_PUBLIC_` prefix |
| `AZURE_DOCINT_ENDPOINT` | Server config (non-secret endpoint) | Runtime | Production, Preview, Development | Server-only|
| `AZURE_DOCINT_KEY` | Secret | Runtime | Production, Preview (staging value only), Development | Never `NEXT_PUBLIC_`, Docker `ARG`/`ENV`, or Prod value in Preview |
| `RECEIPT_READER` | Server config (non-secret mode) | Runtime | Production (unset per fix), Preview, Development | Read in `src/features/receipts/extract-receipt.ts`; keep unset in prod unless forcing mode |
| `RECEIPT_TIDY_NAMES` | Server config (non-secret flag) | Runtime | Production, Preview, Development | Read in `src/features/receipts/extract-receipt.ts` (`"0"` disables name tidying) |

### `service_role` & Server-Only Audit

- **`service_role` usage:** No file in the repository creates or uses a `service_role` client.
- **Server-only verification:** Audited Supabase client and server modules across the codebase (including with Claude Code) to confirm server-only boundaries and ensure no client components import server-only modules.

