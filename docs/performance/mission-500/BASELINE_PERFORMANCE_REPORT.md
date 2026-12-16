# Mission 500 — Baseline Performance Report

Environment: local workstation, branch `kryptone-dev`, Laravel 12.62, PHP 8.2.12 (XAMPP), PostgreSQL 18.3 (local), APP_ENV=local.
Production was not touched. No EXPLAIN ANALYZE or load test was run against production or dev.

## How it was measured

| Layer | Tool | Notes |
|---|---|---|
| API (in-process) | `scripts/perf/mission500/bench_api.php` | Boots the kernel once, then dispatches each request 21 times through the full middleware stack (auth, tenant scope, JSON, compression). Reports cold, p50, p95, max, DB time, queries (cold and warm), duplicate queries and payload. |
| API at scale | same script, `seedN=20000` | Seeds 20,000 rows per party table inside a transaction, runs `ANALYZE`, measures, then rolls back. No data is left behind. |
| SQL plans | `scripts/perf/mission500/explain_api.php` | EXPLAIN (ANALYZE, BUFFERS) on the SQL an endpoint actually issues. Local database only. |
| Real HTTP | `scripts/perf/mission500/http_ttfb.sh` + `X-Phase-*` response headers | Through local Apache. Splits boot, app, DB and PHP time per request. |
| Load | `scripts/perf/mission500/k6_masters.js` | Written; **not run** (k6 is not installed locally). |

The machine varies by ±30–50% between runs. Compare numbers from the same run, and treat single-digit differences as noise.

## Original baseline (before Mission 500 work, 20k rows, in-process p50)

These are the numbers measured at the start of the optimization work. The first rounds are already committed on `kryptone-dev` (`b64f92c10`, `bd8c1a591`, `79ed9b204`). The final pass (stored compliance, shared search CTE, RelatedIn, facet rewrites, frontend fixes) is uncommitted. See CHANGED_FILES_REPORT.md.

| Module | Endpoint | Baseline p50 | Notes |
|---|---|---|---|
| Customer | filter-options | 4,168 ms | per-row lateral lookups |
| Consignee | filter-options | 6,053 ms | per-row lateral lookups |
| Supplier | list | 9,419 ms | compliance computed per row on every request |
| Supplier | filter-options | 22,678 ms | compliance + facets per row |
| Service | list | 297 ms | |
| Product | list | 202 ms | |
| Product | stats | 294 ms | |
| Product | master-bundle | 9.5 MB payload | full vendor list inside the bundle |
| Product | vendor-options | 8 queries | |

## Baseline at the start of the final pass (20k rows, in-process p50)

| Module | Endpoint | p50 |
|---|---|---|
| Supplier | list | 247–316 ms |
| Supplier | filter-options | 320 ms |
| Customer | search (no match) | 318 ms |
| Consignee | search (no match) | 342 ms |
| Product | search (no match) | 339 ms |
| Service | search (no match) | 574 ms |
| Customer | picker, empty search | 291 ms |
| Customer | picker, all 20k match | 467 ms |
| Consignee | linked-customer count | 226 ms |
| Product | vendor-options (empty / search) | 244 / 296 ms |
| Customer | filter-options | 252 ms |
| Consignee | filter-options | 255 ms |

## Real HTTP baseline (local Apache, real data)

| Configuration | `/up` p50 | `/api/vendors` list p50 |
|---|---|---|
| Apache as installed (no OPcache) | 486 ms | 575 ms |
| + OPcache | 101 ms | 158 ms |
| + OPcache + config/route/event caches | 62 ms | 132 ms |

Final phase split through local Apache, measured with the `X-Phase-*` headers (3 runs each, real data):

| Endpoint | Boot | App | DB | Queries |
|---|---|---|---|---|
| `/api/vendors` | 796–2,276 ms | 166–262 ms | 34–60 ms | 4–5 |
| `/api/customers` | 897–1,161 ms | 140–179 ms | 21–30 ms | 3 |
| `/api/products` | 873–977 ms | 106–149 ms | 13–19 ms | 3 |

Conclusion: locally, framework boot without OPcache dominates every request. The application and database work is a small fraction. See NETWORK_AND_INFRASTRUCTURE_REPORT.md.

Raw outputs: `evidence/bench_inprocess_20k.txt`, `evidence/bench_inprocess_realdata.txt`.
