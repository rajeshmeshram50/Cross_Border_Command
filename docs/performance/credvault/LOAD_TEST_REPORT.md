# CredVault — Load Test Report

## Status: NOT TESTED

No load test was run in this pass:
- the SOP forbids load tests on production;
- no staging environment was available to this work;
- the local machine (Windows / XAMPP, PHP CLI without OPcache) would measure the laptop, not the system.

## Ready to run

**Script:** `scripts/perf/credvault/k6_credvault_read.js`.

- Read-only: GET requests only. No reveal, copy, export download, save, share or approve.
- Refuses to start unless `BASE_URL`, `CV_TOKEN` and `CONFIRM_NON_PROD=yes` are set. The token comes from the environment only; nothing is stored in the script.
- Use a **dedicated test user**: an API login signs a real user out elsewhere (single-session login).
- Stages: 5 → 25 → 50 → 100 virtual users (1–2 minutes each), then ramp down.
- Thresholds: errors < 1 %, list p95 < 250 ms, dashboard p95 < 500 ms.
- Flow per iteration: meta, dashboard, My Vault list, My Vault search, Password Health, Access Requests, Audit Logs, then 1 s think time.

```bash
k6 run -e BASE_URL=https://<staging-host> -e CV_TOKEN=<test user token> -e BRANCH_ID=<id> \
       -e CONFIRM_NON_PROD=yes scripts/perf/credvault/k6_credvault_read.js
```

## What to record when it runs

| Stage (VUs) | Requests/s | p50 | p95 | p99 | Error % | App CPU | DB CPU | DB connections | Status |
|---|---|---|---|---|---|---|---|---|---|
| 5 | | | | | | | | | NOT TESTED |
| 25 | | | | | | | | | NOT TESTED |
| 50 | | | | | | | | | NOT TESTED |
| 100 | | | | | | | | | NOT TESTED |

## Expected limits (estimates, not measurements)

- `throttle:credvault` allows 240 requests/min per user. A k6 run with one token for many VUs hits that limiter, not the server. Use several test users, or a raised limit on staging only.
- With the test user at 60k credentials, each dashboard call costs ~1.6 s of PHP (single-request measurement). At 100 VUs the dashboard alone needs many PHP workers; plan item 14 (SQL counts or cache) addresses it.
