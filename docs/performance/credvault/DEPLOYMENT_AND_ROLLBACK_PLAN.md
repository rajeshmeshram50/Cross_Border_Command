# CredVault — Deployment and Rollback Plan

Scope: the Phase 1 code changes (CHANGED_FILES_REPORT.md). **No migration, no config and no infrastructure change** is needed for them.

## Before deploying

1. Commit only the two controller files, `scripts/perf/credvault/` and `docs/performance/credvault/`. Do not commit the unrelated untracked files listed in CHANGED_FILES_REPORT.md.
2. Decide on the `2026_12_12_000003` index migration separately (PENDING P1). The Phase 1 code does not need it.
3. Deploy to dev / staging first.

## Deploy steps

```bash
git pull
composer install --no-dev --optimize-autoloader     # only if composer.lock changed
php artisan optimize:clear && php artisan optimize
# reload PHP-FPM / Apache so OPcache picks up the new controller code
```

The Password Health cache does **not** need a flush. Entries written by the old code lack the new `crank` key, so they are rebuilt automatically on first use. Each cache entry lives at most 120 s anyway.

## Verify after deploy (dev / staging)

| Check | How | Expected |
|---|---|---|
| Dashboard, Password Health, Access Requests, Audit Logs, Import & Recovery open without errors | open each screen | no 500s; numbers as before |
| Benchmark | `php -d memory_limit=1G scripts/perf/credvault/bench_credvault.php <test user id> 5` | all 200; numbers in line with BEFORE_AFTER_PERFORMANCE_REPORT.md (higher on dev: DB in another region) |
| Tenant check | `php -d memory_limit=2G scripts/perf/credvault/tenant_isolation_check.php <owner id> <other client id> <user ids>` | `0 failures` (dev / staging only; it rolls back) |
| Logs | `storage/logs/laravel.log` | no new CredVault errors |

## Rollback

The change is code only, so rollback is a code revert:

```bash
git revert <commit>          # or redeploy the previous release
php artisan optimize:clear && php artisan optimize
# reload PHP-FPM / Apache
```

- No data migration to undo.
- The old code ignores the extra `crank` key in cached health entries, so cached data stays compatible in both directions.
- Expected time: the length of one deploy.

## Do not

- Run the benchmark, tenant check or k6 against production.
- Apply the index recommendations (DATABASE_INDEX_RECOMMENDATIONS.md) as part of this deploy.
