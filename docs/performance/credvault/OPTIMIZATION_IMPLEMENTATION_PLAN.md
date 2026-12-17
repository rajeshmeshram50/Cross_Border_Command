# CredVault — Optimization Implementation Plan

Each item is either **DONE** (in the working tree, verified, not committed) or planned with its approval need.

## Phase 1 — safe code changes, no schema / contract change (DONE)

| # | Change | Finding | Verified |
|---|---|---|---|
| 1 | Dashboard on plain rows, one chunked pass (`dashboardVault()`, `dashboardBin()`), share counts only for own ids | B1 | 0 diffs, 143 cases |
| 2 | Share-count queries extracted (`healthShareQueries()`, `healthShareCounts()`, `healthSharedKind()`), shared by Health and Dashboard | B1 | via 1 and Health checks |
| 3 | Export preview: grouped counts in one round trip (`exportQuery()`) | B3 | 0 diffs, 327 cases |
| 4 | `whereInOnce()` for page sub-queries (Audit, transfers, Access Requests) | B8 | 0 diffs |
| 5 | Policies GET: insights from the health index + grouped DB counts; context round trip carries the health change stamp | B2 | 0 diffs, 109 cases incl. 2 non-default policies |
| 6 | Health attention (no search) from the health index; `healthPageIssues(..., capReuse: false)` keeps the uncapped lists; index keeps the code order (`crank`) | B4 | 0 diffs, 260 cases incl. a non-default policy |
| 7 | Access Requests search: page first, related rows by id | B6 | 0 diffs, 280 cases |
| 8 | Audit search: page first, related rows by id | B7 | 0 diffs, 245 cases |
| 9 | Policy history: paginator total reused, `max()` once | B9 | 0 diffs, 105 cases |
| 10 | Benchmark, tenant-isolation and k6 scripts | — | run locally (k6 not run) |

## Phase 2 — needs Technical Lead approval (schema)

| # | Change | Expected | Doc |
|---|---|---|---|
| 11 | `pg_trgm` + GIN trigram indexes on credential name / code / category and audit text | searches 230–460 ms DB → tens of ms | DATABASE_INDEX_RECOMMENDATIONS.md R1, R2 |
| 12 | Commit (or drop) the already-applied `2026_12_12_000003` index migration | dev and prod schema match the code's assumptions | PENDING P1 |
| 13 | `visibleQuery()` rewrite / partial index | small-user lists −30 ms | R3 |

## Phase 3 — needs approval (behaviour / architecture)

| # | Change | Expected | Why approval |
|---|---|---|---|
| 14 | Dashboard counted in SQL, or cached like Password Health (120 s, change-stamp key; unlock state kept outside the cache) | 60k vault 1.6 s → <300 ms | larger refactor; a cached dashboard can show counts up to 120 s old |
| 15 | Cap "same password as" in `/health/attention` at 50, as the Health page does | 5.2 MB → ~10 KB | API response change |
| 16 | Infra N1–N5 | all screens | infrastructure |
| 17 | Import: batch inserts | import of thousands of rows | write path; needs its own tests |

## Rollout order

Phase 1 can ship as one commit (see DEPLOYMENT_AND_ROLLBACK_PLAN.md). Phase 2 needs a staging run with production-sized data and index build timings first. Phase 3 items are independent of each other.
