# ADR-001: Run Production and Staging on Free Tiers with Provider Hard Spending Stops

* **Status:** Accepted (Phase 0 Baseline)
* **Date:** 2026-11-28

## Context
Cartlog is a student-built household grocery PWA in early validation. Zero-budget operation with strict protection against runaway cloud bills is mandatory, while high availability (SLA) is secondary to cost protection. All external infrastructure and AI dependencies currently run on free or student tiers.

## Decision
Run all infrastructure and AI dependencies on free or student tiers with provider-enforced hard spending stops (`$0` overage), accepting service degradation or outage as the failure mode when quotas are exhausted. To prevent a single actor or multi-account abuse from exhausting shared monthly quotas early, we will pair provider hard stops with a **global daily application-level circuit breaker** (derived from monthly provider caps), per-household sub-limits, and off-site encrypted database backups *(all mitigations currently Planned — not yet implemented)*.

## Alternatives Considered
1. **Paid Cloud Tiers (Vercel Pro, Supabase Pro, Azure S0):** Rejected for Phase 0 due to recurring fixed baseline costs ($45+/mo) and uncapped pay-as-you-go OCR billing exposure.
2. **Self-Hosted Database & OCR on VPS:** Rejected for Phase 0; increases operational surface area and stateful data-loss risk before baseline observability and backup drills exist.

## Consequences & Mitigations

### 1. Shared Quota Exhaustion & Multi-Account Abuse (Denial-of-Wallet -> Denial-of-Service)
* **Risk:** Provider hard stops protect billing, not availability. Azure Document Intelligence F0 allows **500 pages/month** globally (`500 ÷ 30 ≈ 16.6 pages/day` across all users). An attacker creating multiple accounts/households, or uploading multi-page PDFs (up to 2,000 pages per document on Azure), can exhaust the entire month's OCR quota in a single batch—and shift 100% of fallback load onto the shared NUS SoCLaaS key (`$80/day`, `90 req/min`).
* **Planned Mitigation (Not Yet Implemented):**
  1. Enforce a **global daily circuit breaker** in the application (e.g., hard stop at **15 OCR pages/day** and a strict daily SoCLaaS request cap) before invoking external APIs.
  2. Derive a tight **per-household daily sub-limit** (e.g., **3 scans/day per household**) underneath that global ceiling.
  3. Restrict uploads to **single-page images only** (reject multi-page PDFs and enforce strict file size limits) prior to calling Azure or SoCLaaS.

### 2. Supabase Production Data Loss & Auto-Pause Risk
* **Risk:** Production runs on Supabase Free tier, which provides **zero automatic backups** and **auto-pauses after 7 days of database inactivity**. A quiet week causes an immediate cold-start outage; a bad migration or RLS misconfiguration causes unrecoverable loss of real household data.
* **Planned Mitigation (Not Yet Implemented):**
  1. Schedule automated `pg_dump` exports encrypted with `age` or `gpg` to private off-site storage, validated via periodic restore drills onto Staging.
  2. Document manual dashboard unpause steps in `docs/deployment-runbook.md`.

### 3. NUS SoCLaaS Key Lifecycle, Terms & Data Exposure
* **Risk:** SoCLaaS access is tied to active NUS student enrollment and shared between primary receipt normalization and the Qwen vision fallback.
* **Open Verification Items (Required Before Phase 1):**
  1. Inspect live HTTP `429` response headers/bodies to separate per-minute rate limits (`90 req/min` — retry with backoff) from daily/monthly cap exhaustion (`$80/day` or `$800/month` — fail fast, do not retry).
  2. Record exact upstream model IDs receiving receipt data (e.g., Qwen/Llama models) and document data privacy boundaries in `SECURITY.md`.
  3. Keep the LLM client OpenAI-SDK compatible so the base URL and key can be swapped to a personal paid provider upon graduation.

### 4. Commercial Hosting Constraint (Vercel Hobby)
* **Risk:** Vercel Hobby is strictly restricted to non-commercial use.
* **Mitigation:** Accepted for Phase 0 validation; migrate hosting to self-hosted Docker + VPS (`staging.<domain>` in Phase 1) or a paid commercial plan before any monetization.

## What ADR-001 Does NOT Protect Against
* **Extended Unavailability & Prolonged Inactivity Deletion:** `ADR-001` prioritizes cost protection over uptime and accepts outages as a valid failure mode. It does **not** protect users against multi-day or multi-week downtime—for example, if Supabase Production auto-pauses during university exam weeks and goes unnoticed for two weeks, or if the global daily/monthly OCR quota is exhausted mid-month. Furthermore, while Supabase initially pauses Free projects after 7 days of inactivity, **prolonged inactivity without restoration can result in permanent project archival/deletion** if off-site backups are not yet implemented, leaving users without access to their historical grocery records or receipts during critical periods.

## Appendix A: External Dependency Inventory & Failure Modes
* **External Dependency Quotas & Failure Codes:** [docs/architecture.md — External Dependencies & Failure Modes](../architecture.md#1-external-dependencies--failure-modes)
* **Route Error-Path Matrix:** [docs/architecture.md — Route Error-Path Matrix](../architecture.md#2-route-error-path-matrix)
* **Local Fault Injection Evidence:** [docs/incidents/2026-11-28-azure-invalid-key.md](../incidents/2026-11-28-azure-invalid-key.md)


