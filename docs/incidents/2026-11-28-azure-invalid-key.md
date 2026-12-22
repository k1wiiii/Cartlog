# Fault injection test: Invalid Azure & SoCLaaS Keys

* **Date:** 2026-11-28
* **Environment:** Local dev (`localhost:3000`, WSL2 Ubuntu)
* **Route tested:** `POST /purchases/new` (`extractReceipt` in `extract-receipt.ts`)

## Run 1: Only `AZURE_DOCINT_KEY` invalid
* **Observed Logs:**
  * `[receipts] azure: analyze returned 401`
  * `[receipts] azure failed, trying the AI model instead`
  * `POST /purchases/new 200 in 7.2s`
* **Findings:** Confirmed silent fallback flaw. Invalid Azure credentials (`401`) route vision extraction to SoCLaaS and return `200 OK`, masking broken Azure auth and shifting load onto the `$80/day` SoCLaaS cap.

## Run 2: Both `AZURE_DOCINT_KEY` and `RECEIPT_AI_API_KEY` invalid
* **Observed Logs:**
  * `[receipts] azure: analyze returned 401`
  * `[receipts] azure failed, trying the AI model instead`
  * `[receipts] extraction provider returned 401`
* **Findings:** Both upstream calls failed cleanly without leaking secrets or stack traces, and the UI returned the safe manual-entry fallback message. 

## Action item
* Tracked under `RISK-004` in [the risk register](../risk-register.md): update `extract-azure.ts` and `extract-receipt.ts` to separate `auth_error` (`401` / non-quota `403`) from `rate_limit` / `quota_exceeded` so auth failures fail fast without triggering SoCLaaS.

