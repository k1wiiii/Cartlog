# Cartlog Known Risks & Engineering Issues Log

## Active Architectural Risks (Pre-Mitigation)
### Template
* **Severity:** 
* **Discovered:** 
* **Description:** 
* **Status:** * **Planned Mitigation:** 


### RISK-001: Supabase Production Free-Tier Auto-Pause & Zero Automated Backups
* **Severity:** High (Data Loss + Availability Outage)
* **Discovered:** 2026-11-28 (Phase 0 Dependency Audit)
* **Description:** Production runs on Supabase Free tier, which auto-pauses after 7 days of database inactivity and provides zero automated point-in-time or daily backups. A quiet week causes an immediate cold-start outage; a bad migration or RLS misconfiguration causes permanent household data loss.
* **Status:** Open (Accepted temporarily under ADR-001)
* **Planned Mitigation:** Implement scheduled encrypted `pg_dump` backups to private off-site storage and verify restoration onto Staging (`RISK-001-fix`).

### RISK-002: Denial-of-Wallet -> Denial-of-Service on Azure F0 OCR Quota
* **Severity:** High (Service Exhaustion)
* **Discovered:** 2026-11-28 (Phase 0 Dependency Audit)
* **Description:** Azure Document Intelligence F0 is capped at 500 pages/month at 1 TPS. A single authenticated user uploading 500 pages (~8.3 minutes at max rate) exhausts OCR for all tenants for the rest of the month and shifts 100% of load onto the shared NUS SoCLaaS key.
* **Status:** Open — No app-level rate limiting exists yet
* **Planned Mitigation:** Enforce per-household daily scan caps (e.g., 10 scans/day) and per-user burst limits before invoking external AI APIs.

### RISK-003: Azure HTTP 403 Ambiguity (Quota vs. Auth/Policy Failure)
* **Severity:** Medium (Silent Fallback Misrouting)
* **Discovered:** 2026-11-28 (Phase 0 Dependency Audit)
* **Description:** Official Azure error documentation lists HTTP `403` for auth/policy failures (`AuthorizationFailed`), while quota exhaustion (`Out of call volume quota`) is unverified in official docs. Triggering the SoCLaaS Qwen fallback blindly on any `403` risks masking broken credentials and silently burning the SoCLaaS `$80/day` cap.
* **Status:** Open — Pending local invalid-key fault injection test
* **Planned Mitigation:** Branch fallback logic strictly on verified `error.code` / `innererror.code` values, failing fast on auth errors.

### RISK-004: Silent Fallback to SoCLaaS on Azure Auth & Client Errors (`401`/`403`/`400`)
* **Severity:** Medium (Silent Quota Drain + Masked Credential Outage)
* **Discovered:** 2026-11-28 (Phase 0 Code Audit & Local Fault Injection Test)
* **Description:** `extractWithAzure` (`extract-azure.ts`) maps every non-`202` HTTP status (`400`, `401`, `403`, `429`, `5xx`) to a single `reason: "provider_error"`, causing `extractReceipt` (`extract-receipt.ts`) to trigger the NUS SoCLaaS vision fallback unconditionally. Verified locally via `POST /purchases/new`: injecting an invalid `AZURE_DOCINT_KEY` returned `401`, silently fell back to SoCLaaS, and returned `HTTP 200` to the user—masking broken Azure credentials while silently draining the shared `$80/day` SoCLaaS quota.
* **Status:** Open (Verified in `docs/incidents/2026-11-28-azure-invalid-key.md`)
* **Planned Mitigation:** Separate `auth_error` (`401` and non-quota `403` based on `error.code`) and `client_error` (`400`) from transient `rate_limit` / `quota_exceeded` states in `extract-azure.ts` so `extractReceipt` fails fast and alerts on broken credentials instead of falling back to SoCLaaS.
