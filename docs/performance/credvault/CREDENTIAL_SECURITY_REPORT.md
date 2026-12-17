# CredVault — Credential Security Report

What this pass changed, what it checked, and what it found in existing code.

## This pass: no change to how secrets are stored, read or protected

| Check | Result | How verified |
|---|---|---|
| Encryption (Laravel `encrypted` cast on the secret, HMAC `secret_hash`) | **Unchanged** | `git diff`: no change to models or encryption code |
| New queries read the `secret` column | **No** | every new select lists its columns: counts, ids, code, name, risk, type, twofa, strength, has_password, dates. `LIGHT_COLUMNS` / `HEALTH_SLIM_COLUMNS` have no `secret`. |
| Anything decrypted, then cached or logged | **No** | no `decrypt`, `Log::`, `logger()` or cache write of secret data added (`git diff` grep) |
| New cache value types | **One**: `crank` (integers, the code-order rank) in the existing health index | CACHE_AND_QUEUE_STRATEGY.md |
| Audit logging | **Unchanged**: no audit write removed or skipped | `git diff`; reveal / copy / view audit paths untouched |
| Permission and access checks | **Unchanged**: the new paths reuse `visibleQuery()`, `accessMapRows()`, `healthScope()` rules and `binQuery()`, or ids those returned | equivalence checks (REGRESSION_TEST_REPORT.md) + tenant test |
| Benchmark / test scripts print secrets | **No**: the bench prints timings and sizes only (no bodies, no bindings); the tenant check prints pass / fail lines; k6 logs status only | script review |
| Credentials in scripts or docs | **None**: tokens are created at run time and deleted (bench) or read from the environment (k6) | script review |

## Findings in existing code (not introduced by this pass)

| # | Finding | Risk | Status |
|---|---|---|---|
| S1 | `GET /credentials/{id}` (`show()` → `detail(..., plain: true)`) returns **every stored value decrypted** (`fields[].value`, `all_values`) to any user with view rights. A deliberate change, commit e0b9a6dfd (2026-11-03, "single GET returns every stored value in plain text"). Opening a detail is no longer logged as a reveal (a6bf88453); the SPA logs "Opened credential details" through the separate audit action. | A plain detail GET discloses the secrets. HTTP caches, proxies or browser devtools see them without a reveal / copy action. | **APPROVAL REQUIRED** — product / security decision. Option: return secrets masked and fetch them through `/reveal` (audited), at the cost of one call per reveal. |
| S2 | The SPA keeps the last loaded detail in memory for up to 30 s (`recentDetails`, `unlockedHandoff` in `cvApi.ts`, commit 36d9923c9) so Edit opens without a second call. Because of S1, that object holds decrypted values. | In-memory only (not localStorage), cleared on logout / branch switch / writes. Still, it conflicts with the SOP rule "never cache decrypted credentials". | **APPROVAL REQUIRED**. If S1 stays, option: strip `fields[].value` / `all_values` of secret fields before keeping the object, and re-fetch for Edit. |
| S3 | Measured (local, user 4, one detail GET): `Cache-Control: no-cache, private` (Laravel's default), no `Pragma` / `Expires`. `private` keeps shared proxies from storing it, but `no-cache` still lets the **browser store the response** (it must only revalidate before reuse). With S1 that response holds plaintext secrets. | Plaintext may sit in the browser's HTTP cache on disk | **APPROVAL REQUIRED** (small change): send `Cache-Control: no-store` on the CredVault route group, at least on `/credentials/{id}` and `/reveal` |
| S4 | The Password Health file cache holds the `secret_hash` (HMAC-SHA256 keyed with APP_KEY) of reused passwords, used to group "same password" | Not reversible without APP_KEY, which lives on the same server; low risk. Moving to a shared Redis (N5) would widen exposure. | Recommendation: replace hashes with a group number when the index is built (code change, approval) |
| S5 | `throttle:credvault` 240/min per user and a separate OTP limiter are in place | — | OK (unchanged) |

## Rules for future CredVault performance work

1. Never select `secret` in a list / count / insight query.
2. Never put a decrypted value in a cache, a log, an exception message, Telescope / X-Profile output or a benchmark artifact.
3. Reveal / copy stay separate, audited, throttled endpoints.
4. Every new read path starts from the tenant-scoped query or from ids it returned, and is compared old-vs-new before shipping.
