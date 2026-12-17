# CredVault — Pending Issues and Blockers

| # | Item | Type | Status | Owner / needs |
|---|---|---|---|---|
| P1 | Migration `database/migrations/credvault/2026_12_12_000003_add_credvault_code_and_health_indexes.php` is **applied on the local DB but untracked in git**. It creates `cv_cred_code_seq` and `cv_cred_list_cover2` and **drops `cv_cred_search_cover`**. Its comment says `credentialCodeQuery()` adds a matching `split_part()` condition, but the current code has no `split_part`, so `cv_cred_code_seq` is unused today. | Schema | **APPROVAL REQUIRED** | Tech Lead: commit it together with the matching code change, or roll it back locally. Do not deploy it by accident. |
| P2 | Plaintext secrets in `GET /credentials/{id}` (S1), held in SPA memory for 30 s (S2), response `Cache-Control: no-cache, private` instead of `no-store` (S3) | Security | **APPROVAL REQUIRED** | Security / product decision (CREDENTIAL_SECURITY_REPORT.md) |
| P3 | `/health/attention` returns uncapped "same password as" lists: 5.2 MB for a 60k vault. Capping at 50 like the Health page changes the API response. | API contract | **APPROVAL REQUIRED** | API owner. The SPA does not call it. |
| P4 | Dashboard at 60k credentials: 1.6 s p50, 32 queries. Next step: SQL aggregation or a 120 s change-stamp cache (unlock state kept live). | Performance | PARTIALLY OPTIMIZED (was 60 s) | Approval for the caching behaviour |
| P5 | Text search over 60k rows (My Vault 290–330 ms, Audit 480 ms p50 at 60k) | Schema (trigram) | **APPROVAL REQUIRED** | DATABASE_INDEX_RECOMMENDATIONS.md R1 / R2 |
| P6 | Password Health first request after a change: ~1.5 s at 60k (index rebuild) | Performance | Accepted design; PARTIALLY OPTIMIZED | — |
| P7 | Policies GET 539 ms p50 for user 267 (was 42 s): health index plus 13 queries | Performance | PARTIALLY OPTIMIZED | API-only screen; acceptable unless used by the SPA |
| P8 | `visibleQuery()` cost for small users (36–40 ms) | Schema / design | APPROVAL REQUIRED | R3 |
| P9 | Load test | Test | **BLOCKED** (no staging access) | Run `k6_credvault_read.js` on staging with dedicated test users |
| P10 | Browser screen timing, render time, bundle size | Test | **NOT TESTED** | staging build + browser |
| P11 | Write paths (save, share, approve, OTP, import, restore) | Test / perf | **NOT TESTED** | import batching (B15) is the known write hotspot |
| P12 | Cross-tenant test with two real tenants on staging | Test | NOT TESTED (local synthetic test passed) | staging |
| P13 | Infrastructure: app and DB in the same region, OPcache, keep-alive / HTTP/2, PHP memory | Infra | **APPROVAL REQUIRED** | NETWORK_AND_INFRASTRUCTURE_REPORT.md |
| P14 | `origin/kryptone-dev` has moved (remote `c3477d834`, local HEAD `d83ba82d1`) | Git | Pull / merge before any push | when the user asks to commit |
| P15 | Leftover Sanctum tokens on the **local** DB that this pass did not create: one named `perf` (user 2, 2026-12-02) and 37 named `bench` (one per user, 2026-12-10/11). The repo's scripts use `perf-credvault` / `perf-baseline` and delete their token at the end. | Security hygiene | Flagged, not deleted | Owner should confirm and revoke. Check that the dev / prod DBs have none. |

## Blockers

- **No staging environment** for load, browser and two-tenant tests (P9, P10, P12).
- **Approvals** for schema (P1, P5, P8), security behaviour (P2), API contract (P3) and infrastructure (P13).
