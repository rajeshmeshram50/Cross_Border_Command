# Mission 500 — Before / After Performance Report

All numbers are **API in-process** (full middleware stack, no web-server boot), 21 runs per endpoint, local machine.
"20k" = 20,000 seeded rows per party table (rolled back after the run). "Real" = current local data.
Target for read APIs: p95 ≤250 ms.

## Lists, search and filters at 20k rows

| Module | Endpoint | Original | Start of final pass | After p50 | After p95 | Queries (warm) | Status |
|---|---|---|---|---|---|---|---|
| Customer | list | — | — | 56 ms | 69 ms | 2 | PASS |
| Customer | search | — | 318 ms | 158 ms | 199 ms | 2 | PASS |
| Customer | filter-options | 4,168 ms | 252 ms | 193 ms | 208 ms | 2 | PASS |
| Customer | picker, empty | — | 291 ms | 120 ms | 138 ms | 2 | PASS |
| Customer | picker, search matching all 20k | — | 467 ms | 243 ms | 280 ms | 3 | **FAIL** (p95) |
| Consignee | list | — | — | 47 ms | 49 ms | 3 | PASS |
| Consignee | search | — | 342 ms | 146 ms | 174 ms | 2 | PASS |
| Consignee | filter-options | 6,053 ms | 255 ms | 204 ms | 223 ms | 2 | PASS |
| Consignee | linked-customer count | — | 226 ms | 104 ms | 126 ms | 2 | PASS |
| Supplier | list (warm) | 9,419 ms | 247–316 ms | 170 ms | 185 ms | 5 | PASS |
| Supplier | list (first request after a change) | — | — | 643 ms (cold) | — | 11 | **FAIL** (cold) |
| Supplier | search | — | — | 147 ms | 169 ms | 2 | PASS |
| Supplier | filter-options | 22,678 ms | 320 ms | 270 ms | 292 ms | 4 | **FAIL** — PARTIALLY OPTIMIZED |
| Service | list | 297 ms | — | 48 ms | 53 ms | 4 | PASS |
| Service | search | — | 574 ms | 160 ms | 179 ms | 3 | PASS |
| Service | filter-options | — | — | 103 ms | 112 ms | 2 | PASS |
| Product | list | 202 ms | — | 32 ms | 39 ms | 4 | PASS |
| Product | search | — | 339 ms | 61 ms | 74 ms | 2 | PASS |
| Product | filter-options | — | — | 83 ms | 93 ms | 2 | PASS |
| Product | stats | 294 ms | — | 20 ms | 22 ms | 2 | PASS |
| Product | vendor-options (empty / search) | 8 queries | 244 / 296 ms | 94 / 101 ms | 114 / 113 ms | 2 | PASS |
| Product | master-bundle payload | 9.5 MB | — | 2.9 KB | — | 3 | PASS |

Customer / Consignee search: page rows and tab counts come from one SQL statement (shared search CTE); 2 queries including auth. Re-measured at 20k after the final change: Customer 177 ms p50 / 186 ms p95, Consignee 173 / 204 ms, warm queries 2 (`storage/logs/mission500/perf_20261216_120757.json`).

## Detail and child endpoints at 20k rows

All detail and child endpoints (customer, consignee, supplier, product, service: detail, bank accounts, documents, GST scrutiny, mappings, purchase orders, usage, suppliers) are **11–37 ms p50, ≤55 ms p95, ≤7 queries**. PASS.

## Real data

Every endpoint above is **≤91 ms p95** on the current local data (Supplier search 91 ms is the highest). PASS.

## Real HTTP (local Apache, no OPcache)

| Endpoint | Total per request | of which boot |
|---|---|---|
| Supplier list | 962–2,538 ms | 796–2,276 ms |
| Customer list | 1,037–1,339 ms | 897–1,161 ms |
| Product list | 990–1,126 ms | 873–977 ms |

**FAIL locally because of boot**, not because of the code. With OPcache and Laravel caches, boot measured 62 ms (`/up`) and the supplier list 132 ms p50. That configuration must be applied and re-measured on dev/staging. NOT TESTED there.

## Not measured

| Item | Status |
|---|---|
| Screen usable time (browser) | NOT TESTED |
| React render time | NOT TESTED |
| Write / CRUD API timing | NOT TESTED (needs payload fixtures; side effects) |
| Dev / staging timings | NOT TESTED |

Raw outputs: `evidence/bench_inprocess_20k.txt`, `evidence/bench_inprocess_realdata.txt`.
