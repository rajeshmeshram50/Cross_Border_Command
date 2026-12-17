# CredVault — Changed Files Report

Working tree on `kryptone-dev`. **Not committed, not pushed.**

## Application code

| File | Change | Lines |
|---|---|---|
| `app/Http/Controllers/Api/CredVault/CredVaultController.php` | see below | +~440 / −~120 |
| `app/Http/Controllers/Api/CredVault/CriticalVault/AccessRequestController.php` | `accessRequests()`: `whereInOnce()` for related reads; with a search, page first and related rows by id | +~35 / −~10 |

### CredVaultController — by method

| Method | New / changed | Purpose |
|---|---|---|
| `dashboard()` | changed | plain-row aggregation; my-shares as one aggregate query; departments and top owners from counters |
| `dashboardVault()` | new | one chunked cursor pass (20,000 rows) over the visible vault with `accessMapRows()`; all dashboard counters; share-issue counts only for own ids |
| `dashboardBin()` | new | bin counts as plain rows; `$detail` mode for Policy insights (critical count, next three purges) |
| `healthShareQueries()`, `healthShareCounts()`, `healthSharedKind()` | new (extracted) | "Shared too widely" counts for Health and Dashboard, optionally for given ids only |
| `healthIndex()` | changed | uses the extracted share helpers; keeps `crank` (code-order rank) |
| `healthIndexCached()` | changed | cache validity also requires `crank` |
| `healthPageIssues()` | changed | `$capReuse` (default `true`, Health page unchanged; `false` for Health attention) |
| `healthAttention()` | changed | without a search: `healthAttentionIndexed()`; context carries the health change stamp |
| `healthAttentionIndexed()` | new | groups, sorts, counts and pages from the health index; full issues only for the page |
| `policies()` | changed | context carries the health change stamp |
| `policyInsights()` | rewritten | health index + one round trip of grouped counts; bin via `dashboardBin(…, true)` |
| `policyHistory()` / `policyHistoryStats()` | changed | paginator total reused; `max()` once |
| `exportSet()` / `exportQuery()` / `exportPreview()` | changed / new | shared query builder; preview counted in one round trip |
| `auditLogs()` | changed | `whereInOnce()` for page reads; with a search, page first and related rows by id |
| Transfers page (imports / backups / exports) | changed | `whereInOnce()` for users |
| `userInfoQueries()` | changed | `$page` flag → `whereInOnce()` |
| `whereInOnce()` | new | `col = any(array(<page sub-query>))` so a page sub-query runs once |

## New scripts (no application impact)

| File | Purpose | Safety |
|---|---|---|
| `scripts/perf/credvault/bench_credvault.php` | in-process HTTP benchmark of 38 GET endpoints | refuses production; temporary token deleted; prints no bodies / bindings |
| `scripts/perf/credvault/tenant_isolation_check.php` | tenant isolation check inside a rolled-back transaction | refuses production; prints pass / fail only |
| `scripts/perf/credvault/k6_credvault_read.js` | read-only load test | needs `CONFIRM_NON_PROD=yes`; token from the environment |

## Documentation

`docs/performance/credvault/` — the 18 reports plus `evidence/` (four benchmark JSON files with the SQL text removed).

## Not changed

- No migration, model, route, middleware, config, `.env`, frontend file or encryption code.
- Untracked files that are **not part of this work** and should not be committed with it:
  - `app/Http/notes.php`
  - `docs/qa/`
  - `vendor_broken_backup/`
  - `database/migrations/2026_12_05_100000_add_missing_fk_and_tenant_indexes.php`
  - `database/migrations/credvault/2026_12_12_000003_add_credvault_code_and_health_indexes.php` — needs its own decision, see PENDING P1.
