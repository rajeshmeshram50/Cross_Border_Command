# Load Optimization — Status Tracker

**Updated:** 10 Dec 2026 · **Branch:** product-service

Four of the twelve points are done or partly done. The other eight are pending and need a decision or setup (Redis, queue worker, index review) before work can start. All timings are from the local machine; full per-API timings are in [API_TIMING_LOCAL.md](API_TIMING_LOCAL.md).

| # | Point | Status | Done so far (measured locally) | Next step |
|---|---|---|---|---|
| 1 | Fetch company, branch and user details once per request; reuse for all permission checks; cache 60 sec | Pending | — | Needs Redis first: with `CACHE_STORE=database` a cache read is itself a DB query, so caching saves nothing |
| 2 | Run independent API calls in parallel; combine calls that fetch the same data | Partly done | Form bundles already combine dropdown calls; supplier form bundle preloads while the list is idle | Review the remaining screens that make 2–5 calls on open |
| 3 | Show the main list first; load dashboard cards and optional tabs separately | Pending | — | Review dashboard and list screens |
| 4 | Load one page at a time; return only the fields shown | Partly done | DCP bootstrap: 3.7 MB → 1.1 MB (3.9 s → 0.3 s). Supplier form bundle: 273 KB → 19 KB (states load per country) | Same states fix for customer, branch and P2P bundles (270–365 KB each); Batch Payment employee list (607 KB) |
| 5 | Fetch related records together (no query per row) | Partly done | My Team: 411 → 12 queries (1.1 s → 0.3 s). Supplier filter drawer: 9 repeated queries removed | Check other list APIs with high query counts |
| 6 | Move common filters and calculations into reusable model methods | Partly done | Supplier filter helper; supplier/service segment and type rules in one place | Apply while fixing each module |
| 7 | Review slow PostgreSQL queries; add indexes for frequent filters and sorting | Pending | — | Review the uncommitted migration `2026_12_05_100000_add_missing_fk_and_tenant_indexes.php`, then run it on a copy of live data |
| 8 | Cache master data in Redis; refresh on change | Pending | Bundles now cache plain data: supplier 209 → 14 ms, customer 417 → 17 ms, branch 213 → 22 ms (cache hit) | Set up Redis on Azure (approval needed) |
| 9 | Prepare dashboard totals and attendance summaries in the background | Pending | — | Dashboard runs 93 queries (about 1 s) on each refresh after its 60 sec cache; precompute or merge the counts |
| 10 | Queue email delivery after the transaction is saved | Pending | — | 21 of 23 email types send while the user waits. Confirm the queue worker runs on live, then queue them |
| 11 | Generate large reports and PDFs in the background | Pending | — | List the heavy exports and PDFs, then move them to queued jobs |
| 12 | Production server settings; measure the five slowest screens before and after | Partly done | 244 GET APIs measured locally; top slow screens fixed | Confirm debug off, config/route cache and OPcache on live; repeat the measurement on live |

## Supplier module

| Item | Before | After |
|---|---|---|
| Supplier form bundle | 209 ms, 273 KB | 14 ms, 19 KB |
| Supplier filter drawer | 33 queries (9 repeated) | 24 queries (0 repeated) |
| Supplier list | 31 queries | 29 queries |
| Supplier lists over 65,535 records | Would fail (PostgreSQL limit) | Works |

## Decisions needed

- **Redis on Azure:** needed for points 1 and 8.
- **Queue worker on live:** needed for points 10 and 11.
- **Index migration:** review and test on a copy of live data before running (point 7).
- **Supplier compliance:** a stored compliance status column, so the supplier list stays fast past 10,000 suppliers.

## HR Core › Employee › Disabled Employees tab (QA sheet row 48, Anushka)

Reported 2.6 s, then 2.5 s after an earlier fix. Measured 25 Dec 2026 on the local machine,
501 employees / 3 disabled rows, client 1, user 2.

| Metric | Measured | Target | Status |
|---|---|---|---|
| Controller time (Telescope off, p50 / max) | 8.6 / 11.2 ms | < 50 ms | Pass |
| Controller queries | 4 | ≤ 5 | Pass |
| Response payload | 5.2 KB (5.3 KB with `with_stats=1`) | ≤ 100 KB | Pass |
| Full HTTP p50 (Telescope off, warm) | 77 ms | ≤ 250 ms | Pass |
| Full HTTP p50 (Telescope on) | 114 ms (max 311) | ≤ 250 ms | Pass |
| API calls per tab switch | 1 (`GET /employees?enabled=0`) | ≤ 2 | Pass |

**The endpoint is not the bottleneck.** `/api/me`, the cheapest authenticated route on the API,
costs 71 ms warm; the Disabled tab costs 77 ms. The tab adds about 6 ms over the floor, so roughly
70 ms of every request is fixed framework + Sanctum overhead shared by all endpoints. The reported
2.5 s could not be reproduced against this code on this dataset.

Environment findings, in order of size:

1. **`telescope_entries` is 220,460 rows / 753 MB, plus 123 MB of tags — 876 MB, nine days, never
   pruned.** Every authenticated request with `TELESCOPE_ENABLED=true` writes into it. Telescope on
   versus off measured 114 ms versus 77 ms p50 here, and that gap grows with table size.
   `telescope:prune` is not scheduled.
2. **`APP_DEBUG=true` and `LOG_LEVEL=debug`** in `.env`. An unauthenticated API request renders the
   HTML debug page and took 8.6 s; with `Accept: application/json` the same path is immediate.
3. **No route or config cache.** 1,115 routes are registered per request. Building both cut
   `/api/me` from 71 to 62 ms and the Disabled tab from 77 to 73 ms — real but small (5–13%).
   Caches were cleared again after measuring; `config:cache` in local hides later `.env` edits.
4. `php artisan serve` is single-threaded, so concurrent requests queue. The six timings on the QA
   row (679, 624, 981, 506, 996, 981 ms) are consistent with queued requests rather than with one
   slow endpoint.

Not changed, needs lead approval (SOP 3.3): the `enabled` filter compares
`COALESCE(LOWER(status), 'active')`, which no index can serve, so `employees_tenant_status_idx`
on `(client_id, branch_id, status)` is unused here. Irrelevant at 501 rows; worth a functional
index once the roster is large.
