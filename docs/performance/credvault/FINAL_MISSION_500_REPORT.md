# CredVault — Final Mission 500 Report

Branch `kryptone-dev`, 2026-12-16/17. Working tree only: **not committed, not pushed, not deployed.** Measured locally with real HTTP requests through the Laravel kernel. The data is a 60,187-credential vault for client 1; production was not touched.

## Result in one paragraph

The five catastrophic endpoints for a large vault are fixed:

| Endpoint | Before | After |
|---|---:|---:|
| Dashboard | 60.2 s | 1.6 s |
| Policies | 42.3 s | 0.54 s |
| Export preview | 12.4 s | 0.14 s |
| Health attention | 7.5 s | 0.77 s |
| Access Requests search | 2.8 s | 0.18 s |

All of these were checked response-by-response against the original code: **2,995 cases, 0 differences**. Tenant isolation: 84 calls, 0 leaks. Nothing about encryption, permissions or audit logging changed.

For a typical user (24 credentials) every measured read API is ≤ 105 ms p95, except the My Vault text search (~370 ms). At 60k credentials, 11 of 38 endpoints are still above 250 ms p95. Most of the rest needs approval: trigram indexes, the dashboard cache, infrastructure.

The review also found that the credential detail GET returns **decrypted secrets** (an earlier deliberate change). The SPA keeps that response for 30 s, and it is sent with `no-cache` rather than `no-store`. That needs a security decision (P2).

## SOP targets

| Target | Status |
|---|---|
| Read API p95 ≤ 250 ms | PASS for typical users except My Vault search / no-match (FAIL, ~370 ms). FAIL for 11 endpoints at 60k (table below). |
| DB time ≤ 70 ms | PASS for most typical-user endpoints; FAIL for text searches (230–460 ms) |
| ≤ 5 queries per list API | PASS (2–4) |
| ≤ 10 queries per detail API | PASS (3) |
| Dashboard queries | FAIL: 26 (typical) / 32 (60k) |
| Payload ≤ 100 KB | PASS except Health attention at 60k (5.2 MB; P3, API-only) |
| Screen usable ≤ 500 ms, render, bundle | NOT TESTED |
| Write APIs | NOT TESTED |
| Load test | NOT TESTED (BLOCKED: no staging) |
| Data mismatch | PASS: 2,995 comparisons, 0 differences |
| Tenant leak | PASS (local synthetic two-tenant test); real two-tenant staging test NOT TESTED |
| Secrets cached / logged by this work | PASS (none). Existing S1–S3: APPROVAL REQUIRED |

## Screen / API summary (after, p95, read target 250 ms)

| Screen | Call | User 4 p95 ms (24 creds) | Status | User 267 p95 ms (60k creds) | Status | 267 DB p50 ms | 267 warm queries | 267 KB (gzip) |
|---|---|---:|---|---:|---|---:|---:|---:|
| Shell | meta | 14.8 | PASS | 14.8 | PASS | 2.1 | 1 | 34.5 (5.5) |
| Dashboard | open | 125.6 | PASS | 1608 | FAIL | 312.8 | 32 | 14.1 (3.1) |
| MyVault | list | 93.1 | PASS | 245.9 | PASS | 77.2 | 3 | 9.1 (0.9) |
| MyVault | page2 | 235.2 | PASS | 109.6 | PASS | 75.5 | 3 | 9.1 (0.8) |
| MyVault | deep | 208.4 | PASS | 230 | PASS | 95.4 | 3 | 9.1 (0.9) |
| MyVault | search | 373.6 | FAIL | 326.6 | FAIL | 288 | 3 | 9.1 (0.8) |
| MyVault | nomatch | 360.7 | FAIL | 366.3 | FAIL | 261.7 | 2 | 0.2 (0.1) |
| MyVault | shared | 59.9 | PASS | 101.4 | PASS | 70.3 | 3 | 9.3 (1.1) |
| MyVault | next-code | 16.4 | PASS | 14.9 | PASS | 3.1 | 2 | 0.1 (0.1) |
| MyVault | recips | 19.7 | PASS | 21.3 | PASS | 5.6 | 2 | 0.5 (0.3) |
| MyVault | genopts | 22.3 | PASS | 13.9 | PASS | 2 | 1 | 0.7 (0.4) |
| Detail | normal | 25.4 | PASS | 24.2 | PASS | 6 | 3 | 2 (0.8) |
| Detail | activity | 31.2 | PASS | 25.5 | PASS | 7.6 | 3 | 0.1 (0.1) |
| Detail | critical | 23.5 | PASS | 25.6 | PASS | 7.1 | 3 | 2.3 (0.9) |
| TeamVault | depts | 19.7 | PASS | 70.3 | PASS | 45.5 | 2 | 0.7 (0.3) |
| TeamVault | org | 19.6 | PASS | 77.6 | PASS | 43.9 | 2 | 2.2 (0.5) |
| TeamVault | dept | - | NOT TESTED | 46.6 | PASS | 18.2 | 2 | 2.2 (0.5) |
| TeamVault | list | 197.3 | PASS | 285.9 | FAIL | 87.2 | 3 | 3.6 (0.7) |
| Critical | list | 56.5 | PASS | 63 | PASS | 33 | 3 | 9.5 (0.9) |
| Critical | approvers | 17.6 | PASS | 17.9 | PASS | 2.7 | 2 | 0.4 (0.2) |
| Requests | list | 72.5 | PASS | 70.8 | PASS | 40.1 | 3 | 12 (1.4) |
| Requests | search | 36.4 | PASS | 196.7 | PASS | 155.5 | 3 | 0.2 (0.1) |
| Health | list | 94.6 | PASS | 1512 | FAIL | 5.3 | 3 | 7 (1.1) |
| Health | weak | 18.4 | PASS | 105.5 | PASS | 5.8 | 3 | 7.6 (1.3) |
| Health | summary | 15.3 | PASS | 84.6 | PASS | 2.8 | 2 | 1.5 (0.6) |
| Health | attention | 16.7 | PASS | 814.7 | FAIL | 38.4 | 3 | 5219.4 (607.8) |
| Audit | list | 105.4 | PASS | 326.4 | FAIL | 283.8 | 2 | 8.2 (1.5) |
| Audit | search | 51.8 | PASS | 519.7 | FAIL | 460.4 | 2 | 0.4 (0.2) |
| Import | imports | 18.4 | PASS | 46.8 | PASS | 20.3 | 2 | 6.7 (0.8) |
| Import | backups | 48 | PASS | 262.1 | FAIL | 99 | 6 | 0.7 (0.4) |
| Import | exports | 20.4 | PASS | 18.7 | PASS | 4 | 2 | 0.1 (0.1) |
| Import | types | 14.9 | PASS | 14.2 | PASS | 1.5 | 1 | 38.5 (3.4) |
| Import | exp-prev | 40.5 | PASS | 289.8 | FAIL | 117.9 | 2 | 0.7 (0.4) |
| Bin | list | 32.4 | PASS | 49.7 | PASS | 21.7 | 4 | 6.7 (1) |
| Bin | critical | 28.1 | PASS | 51.3 | PASS | 27.2 | 4 | 2 (0.7) |
| Bin | retention | 15.3 | PASS | 16.2 | PASS | 2.3 | 2 | 0.5 (0.3) |
| Policies | get | 39 | PASS | 550.3 | FAIL | 243.5 | 13 | 8.4 (2.5) |
| Policies | history | 18.9 | PASS | 19.9 | PASS | 4 | 6 | 0.1 (0.1) |

p95 comes from 4 warm runs. "Health list 1,512 ms" for user 267 is the run where the 120 s cache expired and the index was rebuilt.

## Overall status per screen

| Screen | Status |
|---|---|
| Vault Dashboard | PARTIALLY OPTIMIZED (60 s → 1.6 s at 60k; typical 113 ms) |
| My Vault / Team Vault | PARTIALLY OPTIMIZED (search needs trigram index) |
| Critical Vault | PASS (API, measured) |
| Access Requests | PASS (API, measured) |
| Password Health | PARTIALLY OPTIMIZED (cold rebuild at 60k) |
| Import & Recovery | PARTIALLY OPTIMIZED (backups / preview ~260–290 ms p95 at 60k) |
| Audit Logs | PARTIALLY OPTIMIZED (60k: 310–480 ms p50) |
| Recycle Bin | PASS (API, measured) |
| Policies (API only) | PARTIALLY OPTIMIZED (42 s → 0.54 s) |

No screen is marked PASS for screen time: browser timing was not measured.

## Decisions needed

1. **Security (P2):** stop returning plaintext in the detail GET, or at least send `no-store` and strip secrets from the SPA's 30 s detail cache.
2. **Schema (P1):** the uncommitted, locally applied index migration — commit with matching code or roll back.
3. **Schema (P5):** trigram indexes for text search.
4. **Behaviour (P3, P4):** cap Health attention reuse lists; cache or SQL-count the dashboard.
5. **Infra (P13):** app and DB co-location, OPcache.
6. **Staging:** k6 load test, browser timing, two-tenant test.

## Report index

MODULE_INVENTORY · BASELINE_PERFORMANCE_REPORT · BACKEND_AUDIT_REPORT · DATABASE_AUDIT_REPORT · FRONTEND_AUDIT_REPORT · NETWORK_AND_INFRASTRUCTURE_REPORT · OPTIMIZATION_IMPLEMENTATION_PLAN · DATABASE_INDEX_RECOMMENDATIONS · CACHE_AND_QUEUE_STRATEGY · CREDENTIAL_SECURITY_REPORT · SECURITY_AND_TENANT_TEST_REPORT · BEFORE_AFTER_PERFORMANCE_REPORT · LOAD_TEST_REPORT · REGRESSION_TEST_REPORT · CHANGED_FILES_REPORT · DEPLOYMENT_AND_ROLLBACK_PLAN · PENDING_ISSUES_AND_BLOCKERS · evidence/
