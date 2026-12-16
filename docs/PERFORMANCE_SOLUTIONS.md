# Krypton Performance: 5 Solutions

**Goal:** standard screens open in under 500 ms; heavy screens (reports, PDFs) never keep the user waiting.

| # | Solution | Problem it solves | What we will do | Expected result | Effort |
|---|---|---|---|---|---|
| 1 | **Move slow work to the background** | 21 of 23 email types, PDF generation and bulk work run while the user waits (0.5 sec to over 1 minute) | Send emails, generate PDFs and run bulk jobs through the existing job queue. The screen replies at once; the work completes a few seconds later and the user is notified. | Email/PDF actions reply in about 200 ms instead of seconds or minutes | 2–3 days |
| 2 | **Remove repeated work on every API call** | Every call re-checks login token, account status and permissions (5–7 database queries) before doing real work; permissions checked in 42 places, sometimes twice | Check permissions once per call and store the result for 60 seconds (cleared instantly when permissions change). Store account/company/branch status the same way. Update the token's "last used" time at most once a minute. | 50–150 ms saved on every call, on every screen | 3 days |
| 3 | **Keep data ready instead of calculating at click time** | Dashboards, attendance and payroll totals are calculated live from raw records; cache is stored in the main database | Move cache and sessions to Redis (in-memory). Pre-calculate dashboard and summary figures with background jobs, refreshed automatically whenever the source data changes. | Dashboards and summaries served in milliseconds; stays accurate because refresh happens on every change | 1 week |
| 4 | **Make the database ready for 10 million records** | Many filter columns have no index (PostgreSQL does not add them automatically); some lists still load too much data | Audit and add missing indexes (company, branch, date, status columns). Check query plans of the 20 slowest queries. Server-side pagination on every list. Load test at 100k, 1M and 10M records. | Same response time at 1,000 or 10 million records, proven by load-test results | 1 week |
| 5 | **Optimize server setup and measure every screen** | Production speed settings not confirmed; no per-screen time report yet | Confirm on live server: debug off, config/route/event cache, OPcache, optimized loader, app and database in the same Azure region. Use the built-in profiler to record time and query count for every screen before and after each fix, and fix the 5 slowest screens. | 100–300 ms saved per call per missing setting; a before/after report proving the 500 ms target | 3–4 days |

**Total timeline:** about 3–4 weeks, released one solution at a time so each can be measured and rolled back independently.

**Safety:** permission checks stay in place (only their results are stored briefly), stored data refreshes whenever the source changes, and every change is tested before release.
