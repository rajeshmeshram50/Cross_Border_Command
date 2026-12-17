# CredVault — Before / After Performance Report

Same tool, machine, data and users as BASELINE_PERFORMANCE_REPORT.md. Before = baseline at the start of the pass; after = 5 runs per endpoint at the end of the pass, 2026-12-16. Raw data: `evidence/baseline_*.json`, `evidence/after_*.json`. Tables generated from those files.

## Read this first

- **Only some endpoints were changed** (BACKEND_AUDIT_REPORT.md B1–B9): Dashboard, Policies GET / history, Export preview, Health attention, Access Requests, Audit Logs, plus whatever shares their helpers (Password Health's share counts).
- Endpoints that were **not changed** also show −10 to −60 %. That is **run-to-run variance** of the local machine and database (the user-4 baseline had only 3 runs). It is not an optimization and is not claimed as one. In this session, unchanged endpoints varied by ±30 % between runs (for example Audit list for user 267: 198, 261 and 310 ms).
- p95 comes from 4 warm runs, so it is close to the maximum. Health list p95 for user 267 (1,512 ms) is the one run where the 120 s health cache had expired and the index was rebuilt.

## Changed endpoints — the results that count

| Endpoint | User 267 (60k) before → after p50 | User 4 (24) before → after p50 | What changed |
|---|---|---|---|
| Dashboard | **60,212 → 1,578 ms** (−97 %), PHP memory 416 → 46 MB | 158 → 113 ms | B1 |
| Policies GET | **42,287 → 539 ms** (−99 %) | 129 → 33 ms | B2, B9 |
| Export preview | **12,415 → 137 ms** (−99 %), 16 → 2 queries | 114 → 38 ms | B3 |
| Health attention | **7,516 → 771 ms** (−90 %), payload unchanged (5.2 MB, see P3) | 78 → 16 ms | B4 |
| Access Requests search | **2,775 → 178 ms** (−94 %) | 566 → 32 ms | B6 |
| Access Requests list | 142 → 67 ms | 548 → 68 ms | B8 (`whereInOnce`) |
| Audit search | 852 → 478 ms (−44 %) | 1,508 → 51 ms | B7, B8 |
| Audit list | 236 → 310 ms (variance, see above) | 1,003 → 88 ms | B8 |
| Policies history | 29 → 19 ms, 1 duplicate query removed | 43 → 18 ms | B9 |

Old-vs-new measured on the same request inside one process (equivalence runs, REGRESSION_TEST_REPORT.md), totals over all cases:

| Endpoint | Cases | Old total | New total |
|---|---:|---:|---:|
| dashboard (35 users) | 35 | 78.2 s | 6.9 s |
| policies (35 users, default policy) | 35 | 38.9 s | 1.9 s |
| healthAttention (35 users × 7 variants) | 245 | 91.4 s | 34.1 s |
| accessRequests (35 users × 8 variants) | 280 | 30.0 s | 7.2 s |
| auditLogs (35 users × 7 variants) | 245 | 18.6 s | 5.2 s |

## Full tables (p50)


### User 267

| Screen | Call | Before p50 ms | After p50 ms | Change | Before queries (warm) | After queries (warm) | Before KB | After KB |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Shell | meta | 21.7 | 14.5 | -33% | 1 | 1 | 34.5 | 34.5 |
| Dashboard | open | 60212.1 | 1578.1 | -97% | 31 | 32 | 14.1 | 14.1 |
| MyVault | list | 150.3 | 101.8 | -32% | 3 | 3 | 9.1 | 9.1 |
| MyVault | page2 | 212 | 101.7 | -52% | 3 | 3 | 9.1 | 9.1 |
| MyVault | deep | 155.9 | 132.3 | -15% | 3 | 3 | 9.1 | 9.1 |
| MyVault | search | 545.3 | 316.5 | -42% | 3 | 3 | 9.1 | 9.1 |
| MyVault | nomatch | 488.7 | 291.3 | -40% | 2 | 2 | 0.2 | 0.2 |
| MyVault | shared | 147.8 | 95 | -36% | 3 | 3 | 9.3 | 9.3 |
| MyVault | next-code | 18.2 | 14.6 | -20% | 2 | 2 | 0.1 | 0.1 |
| MyVault | recips | 29.4 | 19.3 | -34% | 2 | 2 | 0.5 | 0.5 |
| MyVault | genopts | 14.5 | 13 | -10% | 1 | 1 | 0.7 | 0.7 |
| Detail | normal | 32.9 | 22.8 | -31% | 3 | 3 | 2 | 2 |
| Detail | activity | 49 | 23.8 | -51% | 3 | 3 | 0.1 | 0.1 |
| Detail | critical | 47.1 | 24.7 | -48% | 3 | 3 | 2.3 | 2.3 |
| TeamVault | depts | 112.7 | 63.1 | -44% | 2 | 2 | 0.7 | 0.7 |
| TeamVault | org | 98.5 | 63.7 | -35% | 2 | 2 | 2.2 | 2.2 |
| TeamVault | dept | 45.2 | 36.7 | -19% | 2 | 2 | 2.2 | 2.2 |
| TeamVault | list | 179.6 | 110 | -39% | 3 | 3 | 3.6 | 3.6 |
| Critical | list | 75.6 | 60.1 | -21% | 3 | 3 | 9.5 | 9.5 |
| Critical | approvers | 23.2 | 15.9 | -31% | 2 | 2 | 0.4 | 0.4 |
| Requests | list | 141.9 | 66.5 | -53% | 3 | 3 | 12 | 12 |
| Requests | search | 2775.5 | 177.8 | -94% | 3 | 3 | 0.2 | 0.2 |
| Health | list | 124.2 | 102.1 | -18% | 3 | 3 | 7 | 7 |
| Health | weak | 131 | 101.8 | -22% | 3 | 3 | 7.6 | 7.6 |
| Health | summary | 98.8 | 82 | -17% | 3 | 2 | 1.5 | 1.5 |
| Health | attention | 7516.4 | 771.4 | -90% | 4 | 3 | 5219.4 | 5219.4 |
| Audit | list | 236.2 | 310.3 | +31% | 2 | 2 | 8.2 | 8.2 |
| Audit | search | 852.4 | 477.6 | -44% | 2 | 2 | 0.4 | 0.4 |
| Import | imports | 56.4 | 38.9 | -31% | 2 | 2 | 6.7 | 6.7 |
| Import | backups | 188.9 | 124.2 | -34% | 6 | 6 | 0.7 | 0.7 |
| Import | exports | 35.5 | 18.3 | -48% | 2 | 2 | 0.1 | 0.1 |
| Import | types | 18.6 | 13.4 | -28% | 1 | 1 | 38.5 | 38.5 |
| Import | exp-prev | 12415.1 | 136.9 | -99% | 16 | 2 | 0.7 | 0.7 |
| Bin | list | 72.4 | 45 | -38% | 4 | 4 | 6.7 | 6.7 |
| Bin | critical | 73.9 | 48.1 | -35% | 4 | 4 | 2 | 2 |
| Bin | retention | 18.9 | 14.7 | -22% | 2 | 2 | 0.5 | 0.5 |
| Policies | get | 42287.3 | 539.2 | -99% | 15 | 13 | 8.4 | 8.4 |
| Policies | history | 28.8 | 19.4 | -33% | 6 | 6 | 0.1 | 0.1 |

### User 4

| Screen | Call | Before p50 ms | After p50 ms | Change | Before queries (warm) | After queries (warm) | Before KB | After KB |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Shell | meta | 15.6 | 13.7 | -12% | 1 | 1 | 34.5 | 34.5 |
| Dashboard | open | 158 | 112.7 | -29% | 28 | 26 | 13.4 | 13.4 |
| MyVault | list | 163.8 | 91.7 | -44% | 3 | 3 | 8.5 | 8.5 |
| MyVault | page2 | 233.5 | 77.1 | -67% | 3 | 3 | 8.5 | 8.5 |
| MyVault | deep | 158.7 | 80.6 | -49% | 2 | 2 | 0.2 | 0.2 |
| MyVault | search | 594.2 | 285 | -52% | 3 | 3 | 1 | 1 |
| MyVault | nomatch | 509.7 | 281.7 | -45% | 2 | 2 | 0.2 | 0.2 |
| MyVault | shared | 91.7 | 55.4 | -40% | 3 | 3 | 0.2 | 0.2 |
| MyVault | next-code | 34.2 | 16 | -53% | 2 | 2 | 0.1 | 0.1 |
| MyVault | recips | 45.3 | 19.4 | -57% | 2 | 2 | 2.5 | 2.5 |
| MyVault | genopts | 33.5 | 13.3 | -60% | 1 | 1 | 0.7 | 0.7 |
| Detail | normal | 52.2 | 23.4 | -55% | 3 | 3 | 2.1 | 2.1 |
| Detail | activity | 46.4 | 29.6 | -36% | 3 | 3 | 0.8 | 0.8 |
| Detail | critical | 44.9 | 22.9 | -49% | 3 | 3 | 2.7 | 2.7 |
| TeamVault | depts | 43.2 | 18.4 | -57% | 2 | 2 | 0.3 | 0.3 |
| TeamVault | org | 32.4 | 18.2 | -44% | 2 | 2 | 0.4 | 0.4 |
| TeamVault | list | 129.8 | 95.8 | -26% | 2 | 2 | 0.2 | 0.2 |
| Critical | list | 66.9 | 44.6 | -33% | 3 | 3 | 1.2 | 1.2 |
| Critical | approvers | 19.9 | 15.7 | -21% | 3 | 3 | 0.3 | 0.3 |
| Requests | list | 548.3 | 67.8 | -88% | 3 | 3 | 0.2 | 0.2 |
| Requests | search | 565.8 | 31.9 | -94% | 3 | 3 | 0.2 | 0.2 |
| Health | list | 45.7 | 17.4 | -62% | 2 | 2 | 1.4 | 1.4 |
| Health | weak | 43.9 | 18 | -59% | 2 | 2 | 1.4 | 1.4 |
| Health | summary | 33.5 | 15 | -55% | 2 | 2 | 1.3 | 1.3 |
| Health | attention | 77.8 | 15.6 | -80% | 3 | 2 | 0.2 | 0.2 |
| Audit | list | 1002.6 | 87.8 | -91% | 2 | 2 | 0.4 | 0.4 |
| Audit | search | 1508 | 51.4 | -97% | 2 | 2 | 0.4 | 0.4 |
| Import | imports | 51.7 | 17.9 | -65% | 2 | 2 | 0.1 | 0.1 |
| Import | backups | 95.9 | 42.1 | -56% | 4 | 4 | 0.7 | 0.7 |
| Import | exports | 48.1 | 19.9 | -59% | 2 | 2 | 0.1 | 0.1 |
| Import | types | 24.9 | 14 | -44% | 1 | 1 | 38.5 | 38.5 |
| Import | exp-prev | 113.8 | 37.6 | -67% | 8 | 2 | 0.7 | 0.7 |
| Bin | list | 69.3 | 31.1 | -55% | 3 | 3 | 0.7 | 0.7 |
| Bin | critical | 56.9 | 27.4 | -52% | 3 | 3 | 0.7 | 0.7 |
| Bin | retention | 34.6 | 14.7 | -58% | 2 | 2 | 0.5 | 0.5 |
| Policies | get | 128.5 | 32.9 | -74% | 12 | 12 | 7.7 | 7.7 |
| Policies | history | 43.2 | 18.2 | -58% | 6 | 6 | 0.1 | 0.1 |
