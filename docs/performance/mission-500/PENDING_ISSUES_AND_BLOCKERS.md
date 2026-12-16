# Mission 500 — Pending Issues and Blockers

## Blockers

| # | Item | Blocked by | Status |
|---|---|---|---|
| P1 | Screen usable time (browser) for all five modules | No current build served locally; local Apache has no OPcache, so boot alone is 0.8–2.3 s | NOT TESTED |
| P2 | Trigram search indexes | `pg_trgm.dll` blocked by Windows Application Control locally; schema change | BLOCKED locally, APPROVAL REQUIRED |
| P3 | Load test | k6 not installed; must run on staging only | NOT TESTED |
| P4 | Dev / staging re-measurement | Needs a dedicated test user (API login logs real users out) | NOT TESTED |

## Needs approval (infra / schema)

| # | Item | Expected effect | Evidence |
|---|---|---|---|
| A1 | OPcache + `php artisan optimize` on every server | Boot ~500 ms → ~60 ms per request | Measured locally |
| A2 | App server and PostgreSQL in the same region/VNet | ~100 ms → ~2 ms per query on dev | Dev latency measured earlier |
| A3 | Redis for `cache.master_bundle` (or the whole cache) | −2 DB round trips per bundle | Estimate |
| A4 | `search_text` column + trigram index per party/product table | Search at 20k well under 150 ms | Estimate, not measured |
| A5 | 60 s facet cache for Supplier filter-options | 270 → <250 ms | Estimate |

## Still failing a target (measured)

| # | Endpoint (20k rows) | Measured | Target | Next step |
|---|---|---|---|---|
| T1 | Supplier filter-options | 270 ms p50 / 292 ms p95 | ≤250 ms | A5 |
| T2 | Customer picker search matching all 20k rows | 243 ms p50 / 280 ms p95 | ≤250 ms | A4; the cost is the ILIKE over every row |
| T3 | Supplier list, first request after a change (store refill) | ~640 ms once, 11 queries | ≤250 ms, ≤5 queries | Warm after deploy; refill only touches changed vendors afterwards |
| T4 | DB time on 20k searches and filters | 125–215 ms | ≤70 ms | A4, A5 |

All of these pass on current real data (≤91 ms p95).

## Frontend follow-ups (no approval needed)

See FRONTEND_AUDIT_REPORT.md, findings F3–F13. The two with the biggest impact:
- **F3** `usePartyList.ts:83`: unbounded list fetch when a client-only filter is set.
- **F4/F5** Service screens: up to 50 sequential page requests.

## Out of scope but found

| Item | Where | Risk |
|---|---|---|
| Unbounded `/customers?tab=all` | `AddNewLeadModal.tsx:136`, `SalesMatrixDetail.tsx:217` (Sales) | Out of memory once customers reach ~20k |
| Supplier search still uses `orWhereHas` | `SupplierListQuery.php:80-89` | 147 ms at 20k; `RelatedIn` would need many-to-many support |
| No feature test suite | whole project | Regression checks had to be done by side-by-side comparison scripts |

## Housekeeping

- A personal access token named `perf` (created 2026-12-02, never used, user id 2) exists in the local database. It was not created in this pass; remove it if nobody needs it.
