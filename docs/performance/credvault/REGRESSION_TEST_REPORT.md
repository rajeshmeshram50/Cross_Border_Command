# CredVault — Regression Test Report

## Method: old-vs-new equivalence

For every changed endpoint, the **original controller** (a copy of the code before this pass, in its own namespace) and the **new controller** answer the same request:
- same user, same query string (including `branch_id`, as the SPA sends it);
- same frozen time (`Carbon::setTestNow`);
- one transaction rolled back at the end, with a savepoint per call. Dashboard and the request lists run their housekeeping writes (`purgeExpired`, `sweepUnlocks`), so each call starts from the same data.

The two JSON responses are compared recursively, value by value, including key order. Only `updated_at` is skipped. Validation errors and HTTP exceptions are compared too.

"Users all" = the 35 active client-1 users (client admins, branch users and users without CredVault permission, who get the same 403 from both).

## Results — 2,995 cases, 0 differences

| Endpoint | Variants | Cases | Differences |
|---|---|---:|---:|
| dashboard | 3 ranges / time zones × all users; then all users again at the end | 105 + 38 | 0 |
| exportPreview | mine / team / filters / search × users; plus 12 with real group names | 315 + 12 | 0 |
| auditLogs | tabs, ranges, pages × users (first pass); search / tab / range / page × users (second pass) | 280 + 245 | 0 |
| index (My Vault list) | tabs, search, pages | 315 + 9 | 0 |
| imports / backups / exports | pages × users | 420 | 0 |
| policies | all users; plus 2 non-default policies (strict and all-off) × all users | 4 + 35 + 70 | 0 |
| policyHistory | pages × users | 70 + 105 | 0 |
| healthAttention | 7 variants (tabs, page, per_page, search, page 999) × users; plus a non-default policy | 245 + 15 | 0 |
| health (Password Health list) | tabs, page, search | 12 + 105 | 0 |
| healthSummaryView | all users | 35 | 0 |
| accessRequests | tabs, to_me, mine, searches (none / some / many matches, duration term), pages × users; run twice (after each change) | 280 + 280 | 0 |

**Correction made during the pass:** an earlier run labelled "Access Requests index, 315 cases" actually exercised the inherited `index()` (the My Vault list), not the `accessRequests()` route. It is counted above as `index`. The real `accessRequests()` endpoint was then verified separately (the 280 + 280 cases).

## Other checks

| Check | Result |
|---|---|
| `php -l` on both changed controllers and the new PHP scripts | no syntax errors |
| TypeScript / build | not needed: no frontend file changed |
| Tenant isolation | 84 calls, 0 leaks (SECURITY_AND_TENANT_TEST_REPORT.md) |
| Policy variants | the policy is injected before each run; the cache key includes the policy, so cached indexes do not cross policies |

## Not covered

| Area | Status |
|---|---|
| Write endpoints (save, share, revoke, approve, OTP, import, restore, purge) | NOT TESTED (no write code changed in this pass) |
| UI click-through of every screen | NOT TESTED |
| PHPUnit / feature test suite | NOT RUN (no CredVault feature tests were found to run; equivalence runs used instead) |
| Other clients' data shapes | only client 1 has data locally |
