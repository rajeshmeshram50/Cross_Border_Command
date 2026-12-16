# Mission 500 — Optimization Implementation Plan

Order: biggest measured cost first, lowest risk first. Every code change was checked for identical output against the previous code before it was kept (see REGRESSION_TEST_REPORT.md).

## Phase 1 — Done (committed earlier: `b64f92c10`, `bd8c1a591`, `79ed9b204`)

| Item | Module |
|---|---|
| Party list / filter rewrite, GROUPING SETS facets | Customer, Consignee |
| Supplier list, filter drawer and form bundle | Supplier |
| Product master-bundle without vendors; supplier search on the server | Product |
| Stats in one query; page ids before loading models | Product, Service |

## Phase 2 — Done in this pass (uncommitted)

| # | Item | Module | Evidence |
|---|---|---|---|
| 1 | Stored compliance (`vendor_compliance` + triggers) — approved schema change | Supplier | list 9.4 s → 170 ms (20k) |
| 2 | Flags query reuses the base WHERE | Supplier | 218 → 88 ms |
| 3 | Facets without per-row count(distinct); OFFSET 0 fence | Supplier | filter 320 → 270 ms |
| 4 | One-statement page + counts with a shared search CTE | Customer, Consignee | search 318/342 → ~160 ms, 4 → 2 queries |
| 5 | Domestic split as hashed join | Customer, Consignee | lc-count 226 → 104 ms |
| 6 | Facets: DISTINCT ON instead of LATERAL | Customer, Consignee | filter 252/255 → 193/204 ms |
| 7 | `RelatedIn` for related-master search | Product, Service | 339 → 61 ms, 574 → 160 ms |
| 8 | vendor-options: anti-join, single query | Product | 244/296 → 94/101 ms |
| 9 | Consignee → customers modal: ids + server search | Consignee | no more unbounded fetch |
| 10 | Customer bundle in-flight de-dup | Customer | duplicate calls removed |

## Phase 3 — Next (needs approval or infra)

| # | Item | Owner | Approval | Expected effect |
|---|---|---|---|---|
| 11 | OPcache + `php artisan optimize` on every server | Infra | APPROVAL REQUIRED | boot ~500 → ~60 ms per request (measured locally) |
| 12 | App and DB in the same region/VNet | Infra | APPROVAL REQUIRED | ~100 → ~2 ms per query on dev |
| 13 | Redis for cache (at least `cache.master_bundle`) | Infra | APPROVAL REQUIRED | removes 2 DB round trips per bundle |
| 14 | Search: `search_text` + trigram index | Backend + DBA | APPROVAL REQUIRED (schema) | search DB time at 20k: not measured (pg_trgm blocked locally) |
| 15 | Supplier filter-options: short-TTL facet cache | Backend | APPROVAL REQUIRED (counts may lag) | 270 → <250 ms |
| 16 | Supplier search via `RelatedIn` (needs many-to-many support for `vendorTypes`, `segments`) | Backend | no | search 147 ms → lower; not measured |

## Phase 4 — Frontend follow-ups (no approval needed)

| # | Item | Finding |
|---|---|---|
| 17 | Move client-only filters (State, Compliant, Links, Since) to the server; remove the unbounded fetch | F3 |
| 18 | Service multi-subtype and supplier pool: one request instead of a page loop | F4, F5 |
| 19 | Product / vendor bundle caches keyed per user/branch, with in-flight de-dup | F6, F13 |
| 20 | Cache filter options and segment rules for the session | F8, F9 |
| 21 | Parallelize edit waterfalls | F10 |
| 22 | AbortController on party and supplier lists | F11 |
| 23 | Permission check before the `/vendors` call | F12 |

After each step: run `bench_api.php` with and without `seedN=20000`, and the matching comparison script, before keeping the change.
