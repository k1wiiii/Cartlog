# Fault injection test: Invaid Azure & SoCLaas Keys

* **Date:** 2026-11-28
* **Environment:** Local dev ('localhost:3000', WSL2 ubuntu)
* **Route tested:** 'POST /purchases/new' ('extractReciept' in extract-reciept.ts')

## Run 1: Only 'AZURE_DOCINT_KEY' Invalid
* **Observed Logs:**
  * `[receipts] azure: analyze returned 401`
  * `[receipts] azure failed, trying the AI model instead`
  * `POST /purchases/new 200 in 7.2s`
* **Findings:** Confirmed silent fallback flaw. Invalid Azure credentials ('401') routes vision extraction to SoCLaas and return '200 OK' masking broken Azure auth and shifting load onto '$80/day' SoCLaas cap.

## Run 2: Both 'AZURE_DOCINT_KEY' & 'RECIEPT_AI_API_KEY' invalid 
* **Observed Logs:**
  * `[receipts] azure: analyze returned 401`
  * `[receipts] azure failed, trying the AI model instead`
  * `[receipts] extraction provider returned 401`
* **Findings:** Both upstream calls failed cleanly without leaking secrets or stack traces, UI returned the safe manual-entry fallback message. 

## Action Item 
* Tracked under 'RISK-004' in docs/risk-register.md`: update `extract-azure.ts` and `extract-receipt.ts` to separate `auth_error` (`401` / non-quota `403`) from `rate_limit` / `quota_exceeded` so auth failures fail fast without triggering SoCLaaS.

