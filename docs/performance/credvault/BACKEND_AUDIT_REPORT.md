# CredVault — Backend Audit Report

Scope: the CredVault controllers listed in MODULE_INVENTORY.md, read paths first. Findings are numbered B1… and referenced from the other reports.

## Patterns that were already good (earlier work, kept)

- **`fetchTogether()`** returns many SELECTs in one round trip (`row_to_json` / `json_agg`). Important while the database is in another region.
- **`tenantUser(..., $also)`** reads the permission / context data and endpoint extras in one round trip.
- **`healthIndexCached()`** keeps Password Health as compact integers in the file cache for 120 s. Its key is a change stamp (newest `updated_at` + count for credentials and shares), the context and the policy.
- **`accessMapRows()`** checks access on plain rows, 5,000 at a time.
- **`whereIds()`** writes long id lists as `= any(?::bigint[])` instead of thousands of placeholders.
- The list endpoints use one counts query with `count(*) filter (...)` for all tab badges.

## Findings

| # | Where | Finding | Impact (user 267) | Action |
|---|---|---|---|---|
| B1 | `dashboard()` | Loaded the whole visible vault as Eloquent models; ~40 `Collection::where()` passes; the bin also loaded as models | 60.2 s, 416 MB | **Fixed**: one chunked cursor pass over plain rows (`dashboardVault()`), bin as plain rows (`dashboardBin()`), share counts only for own ids |
| B2 | `policyInsights()` (Policies GET) | Loaded every credential as a model, built every health issue (`healthIssues()`), then filtered collections | 42.3 s | **Fixed**: issue counts from the cached health index; per-credential counts grouped by the database; bin as plain rows |
| B3 | `exportPreview()` | Built the export set as models to count groups / protected items; 16 queries with 7 duplicates | 12.4 s | **Fixed**: one round trip of grouped counts (`exportQuery()` shared with `exportSet()`) |
| B4 | `healthAttention()` | Built every issue of the vault as an array, grouped with collections | 7.5 s | **Fixed** (no search): grouped from the health index; full issues built for the page's credentials only. Search keeps the full path (it matches issue text). |
| B5 | `healthAttention()` | "Same password as" lists every other credential with that password, uncapped | 5.2 MB response | **Not changed** (it would change the response). The Health page caps this at 50 (`REUSE_LISTED`). Needs approval: PENDING_ISSUES_AND_BLOCKERS.md P3 |
| B6 | `accessRequests()` (search) | The search page was embedded as a sub-query in 8 reads (credentials, requester, people, user info). Each re-ran the LIKE search, at first as a nested-loop semi-join per row | 2.8 s | **Fixed**: `whereInOnce()` (page as an InitPlan) when not searching; when searching, page first, then related rows by id (one extra round trip, search runs once) |
| B7 | `auditLogs()` (search) | Same as B6: the page in 7 sub-queries | 852 ms | **Fixed**, same approach |
| B8 | `auditLogs()` / transfers page | `IN (page sub-query)` became a semi-join re-running the page per row of `users` (estimate 1 row, actual 39) | 141 ms on an empty page | **Fixed**: `whereInOnce()` = `col = any(array(sub))` |
| B9 | `policyHistory()` | The paginator count and the stats' `total` were the same query; `latest` ran `max()` twice | +2 queries | **Fixed** |
| B10 | `dashboard()` | 32 warm queries for a large vault: per-chunk access reads (3 chunks × users / shares). Not duplicates (different ids) | ~310 ms DB | Open: SQL aggregation or a health-style cache (OPTIMIZATION_IMPLEMENTATION_PLAN.md, phase 3) |
| B11 | `dashboard()` | ~1.1 s PHP for the per-row loop at 60k rows | 1.6 s total | Open, as B10 |
| B12 | My Vault / Audit / Requests search | `lower(col) like '%term%'` over 60k rows cannot use a b-tree | 230–460 ms DB | Needs a trigram index: approval (DATABASE_INDEX_RECOMMENDATIONS.md) |
| B13 | Password Health | First request after a change rebuilds the index (~1.5 s at 60k); later requests use the cache | Health list p95 1.5 s | Accepted design; cache TTL 120 s |
| B14 | `visibleQuery()` | For a small user it still scans the client's credentials with an OR across owner / scope / department / share | 36–40 ms | Index / rewrite: approval |
| B15 | Import | Writes one row per query | not measured | Open (write path, not in this pass) |

## Rules followed in every change

- No auth, tenant, permission or audit check was removed or bypassed. Each new query starts from the same tenant-scoped query, or from ids that query returned.
- No query reads the `secret` column. Nothing is decrypted, cached in plain text or logged.
- Every change was compared against a copy of the original controller, response by response (REGRESSION_TEST_REPORT.md).
