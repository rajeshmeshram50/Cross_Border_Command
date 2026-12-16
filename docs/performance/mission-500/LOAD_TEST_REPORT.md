# Mission 500 — Load Test Report

**Status: NOT TESTED.**

k6 is not installed on the workstation, and load tests must not be run against production. No load test was executed in this pass. Nothing in this repository should be read as a load-test result.

## Script ready to run

`scripts/perf/mission500/k6_masters.js`: read-only GET mix over the five modules (lists, search, filter-options, master-bundles, detail). Thresholds come from environment variables.

```bash
# staging only — never production
k6 run \
  -e BASE_URL=https://<staging-host> \
  -e TOKEN=<sanctum token of a dedicated test user> \
  -e P95=250 -e ERR=0.01 \
  scripts/perf/mission500/k6_masters.js
```

Use a dedicated test user: the application allows one session per user, so a token for a real user will log that user out.

## Suggested plan

| Stage | Virtual users | Duration | Pass criteria |
|---|---|---|---|
| Smoke | 1 | 1 min | 0 errors |
| Normal | 20 | 5 min | read p95 ≤250 ms, errors <1% |
| Peak | 50 | 5 min | read p95 ≤500 ms, errors <1% |
| Soak | 20 | 30 min | no p95 drift; DB connections stable |

Watch during the run: PostgreSQL active connections, CPU, `pg_stat_statements` top queries, PHP-FPM busy workers.

## Prerequisites before the run is meaningful

1. OPcache and `php artisan optimize` on the staging server (otherwise boot dominates).
2. Staging data at production-like volume (or the 20k seed).
3. App and DB co-located (otherwise ~100 ms per query adds up).
