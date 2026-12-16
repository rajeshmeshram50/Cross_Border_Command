# Mission 500 — Changed Files Report

Branch: `kryptone-dev`. All files below are **uncommitted** (final pass). Earlier Mission 500 work is in commits `b64f92c10`, `bd8c1a591`, `79ed9b204`.

## Backend

| File | Change | Why |
|---|---|---|
| `app/Support/SupplierCompliance.php` | `cachedStatuses()`: read stored statuses from `vendor_compliance`, compute and store only the missing or expired ones under an advisory lock | Compliance was recomputed per vendor on every request |
| `database/migrations/2026_12_16_120000_create_vendor_compliance_table.php` (new) | `vendor_compliance` table + invalidation triggers and functions; `down()` removes all of them | Approved schema change |
| `app/Http/Controllers/Api/VendorController.php` | `flagsOf()` / `extraWheres()`: status flags reuse the base WHERE plus each variant's extra conditions | Flags query 218 → 88 ms |
| `app/Services/P2p/Supplier/SupplierListQuery.php` | Facets: plain counts where unique, distinct-then-group elsewhere, `OFFSET 0` fence on the regulatory CASE, stable order (name, id) | Supplier filter-options |
| `app/Services/Sales/PartyListQuery.php` | `pageAndCounts()` (one statement with shared search CTE), `sharedSearch()`, `__dom` hashed join for domestic/international counts, facets with `DISTINCT ON` instead of `LATERAL`; `customers()` / `consignees()` take `$shareSearch` (default `false`, so other callers are unchanged) | Customer / Consignee list, search, filter |
| `app/Http/Controllers/Api/CustomerController.php` | `index` uses `pageAndCounts()` with the shared search | 1 statement for page + counts |
| `app/Http/Controllers/Api/ConsigneeController.php` | same as Customer | same |
| `app/Support/RelatedIn.php` (new) | `whereHas` / `orWhereHas` as `key IN (select …)` built from the relation (BelongsTo, HasOne/HasMany, nested paths) | Hashed subplan instead of EXISTS per row |
| `app/Http/Controllers/Api/P2p/ServiceController.php` | Search on category, segment, HSN, UOM, condition, active suppliers via `RelatedIn` | Service search 574 → 160 ms |
| `app/Http/Controllers/Api/ProductController.php` | Search via `RelatedIn`; `vendorOptions` international/domestic as join / anti-join, vendor type via `RelatedIn` | Product search, vendor-options |

## Frontend

| File | Change | Why |
|---|---|---|
| `resources/js/pages/sales/core-masters/consignee/ConsigneeCustomersModal.tsx` | Linked customers loaded by ids (chunks of 200); picker searches on the server (300 ms debounce, 50 per page); available count from the server; stale-response guard | Removed unbounded `/customers?tab=all` (out of memory at 20k) |
| `resources/js/pages/sales/core-masters/customer/customerBundleCache.ts` | In-flight de-duplication of `/customers/master-bundle`; cleared on bust | Duplicate bundle calls |

## Tooling and docs (new)

| Path | Purpose |
|---|---|
| `scripts/perf/mission500/bench_api.php` | In-process API benchmark (optional 20k seed, rolled back). Refuses to run in production. |
| `scripts/perf/mission500/explain_api.php` | EXPLAIN ANALYZE of the SQL an endpoint issues (local / staging only) |
| `scripts/perf/mission500/http_ttfb.sh` | Real HTTP timing with `X-Phase-*` breakdown |
| `scripts/perf/mission500/k6_masters.js` | k6 read-only load script (not run) |
| `docs/performance/mission-500/*.md`, `evidence/` | Mission 500 reports and raw benchmark output |

## Untracked files that are NOT part of this work

Left untouched: `app/Http/notes.php`, `database/migrations/2026_12_05_100000_add_missing_fk_and_tenant_indexes.php`, `database/migrations/credvault/2026_12_12_000003_add_credvault_code_and_health_indexes.php`, `docs/qa/`, `vendor_broken_backup/`. Do not include them in the Mission 500 commit unless their owners say so.

Diff size (tracked files): 10 files, +502 / −158 lines.
