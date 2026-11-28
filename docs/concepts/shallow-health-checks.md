# Concept: Shallow Health Checks & Auth Middleware Bypass

**Date:** 2026-11-28 | **Phase:** Phase 0 (Baseline)

## 1. What Happened / The Problem
Running `curl -i http://localhost:3000/api/health` initially returned `HTTP/1.1 307 Temporary Redirect` to `/login?next=%2Fapi%2Fhealth` instead of `200 OK`.

## 2. Root Cause & Mechanism
Next.js auth middleware (`middleware.ts` / `proxy.ts`) wraps all incoming routes by default. Without an explicit exclusion, unauthenticated probes hit the Supabase session check and redirect to `/login`.

## 3. The Fix & Verification
- Added `src/app/api/health/route.ts` returning `{ status: "ok" }` with zero external imports or calls.
- Excluded `/api/health` from the auth middleware matcher before any Supabase session check runs, while preserving global security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`).
- Verified via `curl -i http://localhost:3000/api/health` returning `HTTP/1.1 200 OK` and `{"status":"ok"}` with zero Supabase calls in server logs.

## 4. Why It Matters in Production
- **No false-positive container restarts:** Docker `HEALTHCHECK` and Nginx probes run without user cookies; a `307` redirect causes endless container restart loops.
- **Fault isolation:** Decoupling `/api/health` from Supabase, Azure, and NUS SoCLaaS prevents a downstream outage or database auto-pause from cascading into a web container crash loop or burning API quotas.
