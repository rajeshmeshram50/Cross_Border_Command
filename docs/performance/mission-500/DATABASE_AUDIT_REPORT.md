# Mission 500 — Database Audit Report

Database: PostgreSQL 18.3 (local). `work_mem` 4 MB, `shared_buffers` 128 MB, JIT on (did not trigger on these queries).
All EXPLAIN ANALYZE runs were on the local database, with 20,000 seeded rows per party table, inside a rolled-back transaction.

## Plan problems found

| # | Where | Problem in the plan | Fix | Result (20k) |
|---|---|---|---|---|
| D1 | Supplier list / filter | Compliance computed per row with several sub-plans per vendor | Stored in `vendor_compliance` | list 9.4 s → 170 ms |
| D2 | Product/Service search | `EXISTS` per relation per row (SubPlan, not hashed) | `IN (select …)`: hashed SubPlan, run once | 339 → 61 ms, 574 → 160 ms |
| D3 | Party tab counts | Correlated EXISTS on addresses per row | Hash left join on distinct ids | part of search 318 → 160 ms |
| D4 | Party facets | `LATERAL (… limit 1)` per party row | `DISTINCT ON (party_id)` limited to matched ids | 4.2 s → 193 ms |
| D5 | Supplier regulatory facet | CASE expression pulled up into the join and evaluated per joined row | `OFFSET 0` fence so it is evaluated once per segment | |
| D6 | Supplier facets | `count(distinct)` sorts | Plain `count(*)` where a unique key guarantees equality; otherwise distinct then group (hash) | |
| D7 | vendor-options domestic | `NOT IN (subquery)`: risks a non-hashed plan at scale and has NULL semantics | `LEFT JOIN … IS NULL` anti-join | 244 → 94 ms |
| D8 | Party search | The search predicate was scanned twice (page + counts) | One materialized CTE shared by both | 2 queries |

## DB time per request (warm p50, 20k rows)

| Endpoint | DB p50 | Target ≤70 ms |
|---|---|---|
| Customer list | 40 ms | PASS |
| Consignee list | 25 ms | PASS |
| Supplier list | 98 ms | FAIL |
| Service list | 25 ms | PASS |
| Product list | 11 ms | PASS |
| Customer / Consignee search (no match) | 144 / 132 ms | FAIL |
| Supplier search | 125 ms | FAIL |
| Service search | 146 ms | FAIL |
| Product search | 50 ms | PASS |
| Customer / Consignee / Supplier filter-options | 184 / 195 / 215 ms | FAIL |
| Service / Product filter-options | 84 / 65 ms | FAIL / PASS |
| All detail and child endpoints | 2–10 ms | PASS |

On real data (current local dataset), every endpoint's DB time is ≤46 ms.

The remaining search time at 20k is the `ILIKE '%term%'` scan over name, code and related fields. A B-tree index cannot serve a leading wildcard. The fix is `pg_trgm` GIN indexes (see DATABASE_INDEX_RECOMMENDATIONS.md). They could not be tested locally: `pg_trgm.dll` is blocked by Windows Application Control. **BLOCKED locally; APPROVAL REQUIRED.**

## Schema change made

| Object | Change | Approval |
|---|---|---|
| `vendor_compliance` | New table keyed by (client_id, vendor_id): `status`, `valid_until` (earliest upcoming document/agreement expiry), `computed_at`. Deferred triggers on vendors, vendor_segments, vendor_addresses, segment_doc_uploads, clm_signature_requests, p2p_purchase_orders, clm_segment_rules, clm_segments, clm_agreement_library and master_countries delete affected rows on change, so a stale status is never served, even for writes outside Eloquent. Triggers and the PHP code share an advisory lock. Migration `2026_12_16_120000_create_vendor_compliance_table.php` with a working `down()` (drops triggers, functions and table). | Approved by the Tech Lead ("work on it then now"). Migrated locally only. |

No other schema or index change was made.
