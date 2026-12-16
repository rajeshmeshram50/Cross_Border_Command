# Mission 500 — Backend Audit Report

Scope: controllers, services and query builders behind the Product, Customer, Consignee, Service and Supplier APIs.

## Findings and actions

| # | Module | Finding | Action | Status |
|---|---|---|---|---|
| B1 | Supplier | Compliance status was recomputed for every vendor on every list and filter request. This was the main cause of 9.4 s list and 22.7 s filter times at 20k rows. | Stored compliance: new `vendor_compliance` table per (client, vendor), filled on demand by `SupplierCompliance::cachedStatuses` and invalidated by database triggers on every source table (see DATABASE_AUDIT_REPORT.md), with an advisory lock so concurrent requests don't rebuild together. Schema change approved by the Tech Lead. | DONE |
| B2 | Supplier | The list "flags" query ran one `vendors.id in (subquery)` per status variant. | `VendorController::flagsOf` reuses the base WHERE and adds only the extra conditions of each variant (`coalesce((extra), false)`). Falls back to the old form when the variant differs structurally. Flags query 218 → 88 ms. | DONE |
| B3 | Supplier | Facet counts (segments, regulatory, countries, states) used `count(distinct)` over joins. | Plain counts where a unique key makes them equal, distinct-then-group elsewhere. Regulatory CASE fenced with `OFFSET 0` so it runs once per segment, not per joined row. | DONE |
| B4 | Supplier | filter-options is still 270 ms p50 / 292 ms p95 at 20k (target 250). | The remaining time is the compliance facet over all vendors. Next step needs a materialized facet table or caching, which needs approval. | PARTIALLY OPTIMIZED |
| B5 | Customer, Consignee | List search ran the search predicates twice (page query + counts query). | `PartyListQuery::pageAndCounts` builds one statement: a materialized search CTE shared by the page rows and the tab counts. Search is now 2 queries. | DONE |
| B6 | Customer, Consignee | Domestic/international tab counts used a correlated EXISTS per row. | One hashed left join on distinct primary-address party ids (`__dom`). | DONE |
| B7 | Customer, Consignee | filter-options used a per-row lateral lookup for the primary address. | `DISTINCT ON` over the primary addresses of the matched ids only, inside a materialized CTE. Filter 4.2 s / 6.1 s → 193 / 204 ms. | DONE |
| B8 | Product, Service | Search across related masters used `orWhereHas` (correlated EXISTS per row, per relation). | New `App\Support\RelatedIn`: builds `key IN (select …)` from the relation definition, evaluated once and hashed by Postgres. Global scopes on the related model still apply. Product search 339 → 61 ms, Service search 574 → 160 ms. | DONE |
| B9 | Service | List loaded full models before paging. | Page ids first, then load only that page. 297 → 48 ms. | DONE |
| B10 | Product | vendor-options ran 8 queries, and the domestic/international split used NOT IN. | Single query with a join on international vendor ids (anti-join for domestic), and the vendor-type check through `RelatedIn`. 8 → 2 queries, 244/296 → 94/101 ms. | DONE |
| B11 | Product | master-bundle shipped every vendor (9.5 MB). | Vendors removed from the bundle; the picker uses vendor-options with search and ids. 9.5 MB → 2.9 KB. | DONE |
| B12 | Product | stats ran several count queries. | One aggregate query. 294 → 20 ms. | DONE |
| B13 | All | Auth is 1 query per request (Sanctum token + user + client). | No change needed. | PASS |
| B14 | All | `AttachUnreadCount` middleware adds a notification count to every response. | Already cached. No change. | PASS |
| B15 | Customer | Legacy unbounded `/customers?tab=all` (no `per_page`) runs out of memory at 20k rows. | The Consignee modal no longer calls it. Two Sales screens still do (out of scope, see PENDING_ISSUES). | PARTIALLY OPTIMIZED |

## Queries per request (warm, 20k rows)

| Endpoint | Warm queries | Target | Status |
|---|---|---|---|
| Customer list | 2 | ≤5 | PASS |
| Consignee list | 3 | ≤5 | PASS |
| Supplier list | 5 (11 on the first request after compliance invalidation) | ≤5 | PASS warm, FAIL cold |
| Service list | 4 | ≤5 | PASS |
| Product list | 4 | ≤5 | PASS |
| Customer / Consignee detail | 5 | ≤10 | PASS |
| Supplier detail | 7 | ≤10 | PASS |
| Product / Service detail | 5 / 2 | ≤10 | PASS |

No duplicate queries were found except the master-bundle pair (cache version key + bundle key). That pair is by design, not a duplicate.
