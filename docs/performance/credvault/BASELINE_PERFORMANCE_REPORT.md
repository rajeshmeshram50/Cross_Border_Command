# CredVault — Baseline Performance Report

Measured 2026-12-16, before this pass's changes, on branch `kryptone-dev` (it already contained the earlier CredVault work in `docs/CREDVAULT_LOAD_OPTIMIZATION.md`).

## How it was measured

- **Tool:** `scripts/perf/credvault/bench_credvault.php <user_id> [runs] [filter]`. It sends real HTTP requests through the Laravel kernel in-process, with the full middleware stack: Sanctum token, `throttle:credvault` (the limiter key is cleared between runs), tenant / branch context and gzip. `branch_id` is added to every request, as the SPA's Axios interceptor does.
- **Token:** a temporary token is created for the user and deleted at the end. No password login (a login would sign the real user out elsewhere).
- **Runs:** run 1 is reported as *cold*; p50 / p95 / p99 come from the warm runs. Baseline: 5 runs for user 267, 3 for user 4. With so few warm runs, p95 is close to the maximum.
- **Output:** no response bodies and no SQL bindings are printed or stored. The evidence copies in `evidence/` have the SQL text removed as well.
- **Environment:** local Windows / XAMPP, PHP 8.2 CLI (no OPcache in CLI), local PostgreSQL 18. The deployed dev server keeps its database in another Azure region (~29 ms per query, see NETWORK_AND_INFRASTRUCTURE_REPORT.md), so its numbers are higher than these.
- **Users:**
  - user **267** (branch user) owns 60,159 credentials: 15k critical, 30k personal, 15k team, 15k in the bin. This is the large-vault worst case.
  - user **4** (branch user, other branch) owns 24 credentials. This is the typical case.
  - Client admins 2 and 269 see all ~60k team credentials; they were covered by the equivalence checks (REGRESSION_TEST_REPORT.md).

Raw data: `evidence/baseline_user267.json`, `evidence/baseline_user4.json`.

## Worst problems found (user 267)

| Endpoint | p50 | Cause |
|---|---:|---|
| Dashboard | **60,212 ms** | 60k credentials loaded as Eloquent models; `$all->where(...)` filtered 40 times over the whole collection; 416 MB PHP memory |
| Policies GET | **42,287 ms** | `policyInsights()` loaded every credential as a model, built every health issue, then filtered collections |
| Export preview | **12,415 ms** | the export set loaded as models and counted in PHP; 16 queries, 7 duplicates |
| Health attention | **7,516 ms** | every issue of the vault built as a full array; 5.2 MB response |
| Access Requests search | **2,775 ms** | the search page ran again as a sub-query of each related read, with a nested-loop plan |
| Audit search | 852 ms | the page sub-query re-run per row (bad row estimate on `users`) |


### User 267

| Screen | Call | cold ms | p50 ms | p95 ms | DB p50 ms | queries cold / warm | dup | KB (gzip) | PHP MB |
|---|---|---:|---:|---:|---:|---|---:|---:|---:|
| Shell | meta | 179.5 | 21.7 | 22.6 | 3.2 | 4 / 1 | 0 | 34.5 (5.5) | 9.1 |
| Dashboard | open | 64567.5 | 60212.1 | 63010.7 | 1055.8 | 42 / 31 | 1 | 14.1 (3.1) | 416.5 |
| MyVault | list | 209.5 | 150.3 | 238.7 | 115.8 | 6 / 3 | 0 | 9.1 (0.9) | 391.4 |
| MyVault | page2 | 201.7 | 212 | 289.8 | 161.7 | 3 / 3 | 0 | 9.1 (0.8) | 391.2 |
| MyVault | deep | 164 | 155.9 | 207.6 | 110.6 | 3 / 3 | 0 | 9.1 (0.9) | 391.1 |
| MyVault | search | 566.4 | 545.3 | 574.6 | 475.4 | 3 / 3 | 0 | 9.1 (0.8) | 391 |
| MyVault | nomatch | 518.4 | 488.7 | 524 | 451.6 | 2 / 2 | 0 | 0.2 (0.1) | 391 |
| MyVault | shared | 183.1 | 147.8 | 163.8 | 120.4 | 4 / 3 | 0 | 9.3 (1.1) | 390.9 |
| MyVault | next-code | 40.7 | 18.2 | 20 | 3.6 | 2 / 2 | 0 | 0.1 (0.1) | 390.8 |
| MyVault | recips | 28 | 29.4 | 38.9 | 9.1 | 2 / 2 | 0 | 0.5 (0.3) | 390.7 |
| MyVault | genopts | 21.9 | 14.5 | 15.9 | 2.4 | 2 / 1 | 0 | 0.7 (0.4) | 390.6 |
| Detail | normal | 45.1 | 32.9 | 41.4 | 9.2 | 3 / 3 | 0 | 2 (0.8) | 390.1 |
| Detail | activity | 44.2 | 49 | 60.4 | 16.8 | 3 / 3 | 0 | 0.1 (0.1) | 389.9 |
| Detail | critical | 77 | 47.1 | 51.7 | 14.8 | 3 / 3 | 0 | 2.3 (0.9) | 389.8 |
| TeamVault | depts | 96.5 | 112.7 | 114.9 | 75.3 | 2 / 2 | 0 | 0.7 (0.3) | 389.6 |
| TeamVault | org | 111.4 | 98.5 | 104.7 | 68 | 2 / 2 | 0 | 2.2 (0.5) | 389.5 |
| TeamVault | dept | 62.3 | 45.2 | 164.6 | 21.9 | 2 / 2 | 0 | 2.2 (0.5) | 389.4 |
| TeamVault | list | 197.2 | 179.6 | 303.2 | 144.4 | 3 / 3 | 0 | 3.6 (0.7) | 389.2 |
| Critical | list | 274.7 | 75.6 | 77.9 | 34.8 | 5 / 3 | 0 | 9.5 (0.9) | 389.1 |
| Critical | approvers | 42.1 | 23.2 | 23.9 | 3.6 | 5 / 2 | 0 | 0.4 (0.2) | 388.9 |
| Requests | list | 129.5 | 141.9 | 170.4 | 87.1 | 3 / 3 | 0 | 12 (1.4) | 388.9 |
| Requests | search | 2775.1 | 2775.5 | 3452.7 | 2732.7 | 3 / 3 | 0 | 0.2 (0.1) | 388.6 |
| Health | list | 3385.8 | 124.2 | 2120.6 | 6.4 | 10 / 3 | 0 | 7 (1.1) | 388.5 |
| Health | weak | 146.1 | 131 | 157.8 | 7.9 | 3 / 3 | 0 | 7.6 (1.3) | 388.4 |
| Health | summary | 224.2 | 98.8 | 166 | 4 | 2 / 3 | 0 | 1.5 (0.6) | 388.3 |
| Health | attention | 7553.5 | 7516.4 | 7552.5 | 715.2 | 13 / 4 | 0 | 5219.4 (607.4) | 388.2 |
| Audit | list | 227.8 | 236.2 | 255.6 | 197.1 | 3 / 2 | 0 | 8.2 (1.5) | 334 |
| Audit | search | 1011.9 | 852.4 | 1042.1 | 819.6 | 2 / 2 | 0 | 0.4 (0.2) | 334 |
| Import | imports | 103.4 | 56.4 | 73.2 | 32.6 | 3 / 2 | 0 | 6.7 (0.8) | 334 |
| Import | backups | 228.8 | 188.9 | 268 | 148.2 | 9 / 6 | 0 | 0.7 (0.4) | 333.8 |
| Import | exports | 34 | 35.5 | 41.2 | 10.6 | 3 / 2 | 0 | 0.1 (0.1) | 333.7 |
| Import | types | 43.3 | 18.6 | 24.6 | 2.8 | 2 / 1 | 0 | 38.5 (3.4) | 333.7 |
| Import | exp-prev | 15009.1 | 12415.1 | 13207.3 | 1211.3 | 27 / 16 | 7 | 0.7 (0.4) | 510.3 |
| Bin | list | 95.4 | 72.4 | 84.4 | 40.2 | 4 / 4 | 0 | 6.7 (1) | 509.2 |
| Bin | critical | 107.1 | 73.9 | 91.6 | 47.3 | 4 / 4 | 0 | 2 (0.7) | 509 |
| Bin | retention | 38.4 | 18.9 | 25.6 | 2.8 | 3 / 2 | 0 | 0.5 (0.3) | 508.9 |
| Policies | get | 24309.8 | 42287.3 | 46144.6 | 710 | 24 / 15 | 0 | 8.4 (2.5) | 508.8 |
| Policies | history | 44.2 | 28.8 | 28.9 | 5.5 | 7 / 6 | 1 | 0.1 (0.1) | 454.9 |

### User 4

| Screen | Call | cold ms | p50 ms | p95 ms | DB p50 ms | queries cold / warm | dup | KB (gzip) | PHP MB |
|---|---|---:|---:|---:|---:|---|---:|---:|---:|
| Shell | meta | 313.7 | 15.6 | 16.6 | 2.6 | 4 / 1 | 0 | 34.5 (5.5) | 9.1 |
| Dashboard | open | 561.4 | 158 | 160.5 | 104.5 | 39 / 28 | 1 | 13.4 (2.6) | 3.1 |
| MyVault | list | 1083.5 | 163.8 | 249.4 | 104.7 | 4 / 3 | 0 | 8.5 (1.1) | 1.1 |
| MyVault | page2 | 327.1 | 233.5 | 433.4 | 181.2 | 3 / 3 | 0 | 8.5 (1.2) | 1 |
| MyVault | deep | 195.2 | 158.7 | 286.3 | 116.3 | 2 / 2 | 0 | 0.2 (0.1) | 0.9 |
| MyVault | search | 667.2 | 594.2 | 684.6 | 540.6 | 3 / 3 | 0 | 1 (0.6) | 0.9 |
| MyVault | nomatch | 656.4 | 509.7 | 520.1 | 473.6 | 2 / 2 | 0 | 0.2 (0.1) | 0.8 |
| MyVault | shared | 314.1 | 91.7 | 97.5 | 58.8 | 4 / 3 | 0 | 0.2 (0.1) | 0.7 |
| MyVault | next-code | 37.8 | 34.2 | 34.6 | 7.4 | 2 / 2 | 0 | 0.1 (0.1) | 0.6 |
| MyVault | recips | 46 | 45.3 | 46.1 | 12.6 | 2 / 2 | 0 | 2.5 (0.6) | 0.5 |
| MyVault | genopts | 52.3 | 33.5 | 40 | 4.4 | 2 / 1 | 0 | 0.7 (0.4) | 0.9 |
| Detail | normal | 98.5 | 52.2 | 54.6 | 12.2 | 3 / 3 | 0 | 2.1 (0.9) | 0.6 |
| Detail | activity | 55.6 | 46.4 | 54.3 | 11.9 | 3 / 3 | 0 | 0.8 (0.4) | 0.5 |
| Detail | critical | 73.2 | 44.9 | 63.2 | 11.3 | 3 / 3 | 0 | 2.7 (1.1) | 0.5 |
| TeamVault | depts | 47.9 | 43.2 | 44.3 | 9.4 | 2 / 2 | 0 | 0.3 (0.2) | 0.5 |
| TeamVault | org | 63.5 | 32.4 | 34.5 | 9.2 | 2 / 2 | 0 | 0.4 (0.3) | 0.4 |
| TeamVault | list | 115.4 | 129.8 | 140.6 | 107 | 2 / 2 | 0 | 0.2 (0.1) | 0.4 |
| Critical | list | 527.5 | 66.9 | 145.3 | 28.6 | 4 / 3 | 0 | 1.2 (0.6) | 0.8 |
| Critical | approvers | 29.5 | 19.9 | 21.1 | 3.2 | 6 / 3 | 0 | 0.3 (0.2) | 0.6 |
| Requests | list | 342.5 | 548.3 | 696 | 493.2 | 3 / 3 | 0 | 0.2 (0.1) | 0.5 |
| Requests | search | 575.7 | 565.8 | 602.8 | 507.5 | 3 / 3 | 0 | 0.2 (0.1) | 0.4 |
| Health | list | 283.1 | 45.7 | 179.4 | 7 | 6 / 2 | 0 | 1.4 (0.5) | 2.9 |
| Health | weak | 46.4 | 43.9 | 44.8 | 6.8 | 2 / 2 | 0 | 1.4 (0.5) | 2.8 |
| Health | summary | 59.1 | 33.5 | 34.5 | 5.7 | 2 / 2 | 0 | 1.3 (0.4) | 2.7 |
| Health | attention | 165.7 | 77.8 | 78.4 | 37.7 | 9 / 3 | 0 | 0.2 (0.1) | 2.6 |
| Audit | list | 1173.4 | 1002.6 | 1147.5 | 944.8 | 3 / 2 | 0 | 0.4 (0.2) | 2.5 |
| Audit | search | 1541.4 | 1508 | 1546.8 | 1439.3 | 2 / 2 | 0 | 0.4 (0.2) | 2.4 |
| Import | imports | 64.3 | 51.7 | 71.1 | 12.2 | 3 / 2 | 0 | 0.1 (0.1) | 2.3 |
| Import | backups | 88.3 | 95.9 | 109 | 52.3 | 5 / 4 | 0 | 0.7 (0.3) | 2.2 |
| Import | exports | 54.7 | 48.1 | 59.5 | 12.5 | 3 / 2 | 0 | 0.1 (0.1) | 2.1 |
| Import | types | 60.1 | 24.9 | 28.3 | 3.6 | 2 / 1 | 0 | 38.5 (3.4) | 2 |
| Import | exp-prev | 281.6 | 113.8 | 116.4 | 46.4 | 14 / 8 | 3 | 0.7 (0.4) | 2 |
| Bin | list | 60.7 | 69.3 | 71 | 26.6 | 3 / 3 | 0 | 0.7 (0.4) | 1.7 |
| Bin | critical | 73.6 | 56.9 | 69.1 | 17.9 | 3 / 3 | 0 | 0.7 (0.4) | 1.6 |
| Bin | retention | 20.8 | 34.6 | 37.8 | 3.7 | 3 / 2 | 0 | 0.5 (0.3) | 1.6 |
| Policies | get | 269.1 | 128.5 | 130.8 | 46.7 | 19 / 12 | 0 | 7.7 (2.2) | 2 |
| Policies | history | 40.7 | 43.2 | 46.9 | 8.5 | 7 / 6 | 1 | 0.1 (0.1) | 1.9 |
