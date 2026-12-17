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

## Round 2 — write and unlock paths (17 Dec 2026)

Driven by the QA timing sheet: the Critical Vault unlock flow and the details drawer were the slowest flows left. On the dev server every DB round trip costs about 55–100 ms, so this round removes round trips. The SQL itself is unchanged.

| File | Change | Effect |
|---|---|---|
| `CredVaultController.php` | new `writtenRequest()` | Raise-to-manager, cancel, verify-otp and lock answer with the request they already loaded and wrote. Before, `freshRequest()` read the row and its relations again: 2 round trips per action. |
| `CriticalVault/AccessRequestController.php` | the 4 actions above use `writtenRequest()` | `decide()` (approve / reject) still uses `freshRequest()`, because it changes the decider relation. |
| `CredVaultController.php` | `show()` accepts `?with_activity=1`; new `activityAlong()` | When the credential is not locked, page 1 of its activity comes back with the detail. It is built by `activity()` itself on a new controller instance, so it runs the same access check. |
| `resources/js/pages/credvault/cvApi.ts` | new `showWithActivity()` | Uses the same detail caches as `show()`. |
| `resources/js/pages/credvault/my-vault/ViewDrawer.tsx` | protected / unknown credentials use `showWithActivity()` | The activity no longer waits for the detail and then makes a second request. |

**Query counts, local, per request:**

| Action | Before | After |
|---|---|---|
| verify-otp + detail | 13 | 11 |
| raise-manager + detail | 11 | 9 |
| lock | 8 | 6 |
| critical drawer | 2 serial HTTP requests | 1 request (+2 queries) |

**Equivalence checks (old vs new, rolled-back transactions):**
- *Unlock actions:* 10 cases (5 actions, with and without detail), all identical to `requestRow(freshRequest())`.
- *Drawer:* 20 credentials, all identical. The cases were owner, other owner, locked, unlocked for the requester, and credentials with busy activity. `data` matched plain `show()`, `activity` matched `GET …/activity?page=1`, and locked credentials returned no `activity`.
- *Tenant isolation:* 84 calls, 0 failures.

**Not done — needs approval:** the My Vault search still scans with `ILIKE '%term%'` over 5 columns. That takes about 130 ms on the 45k-row seeded data. Fixing it needs a `pg_trgm` index, which is a schema change.
