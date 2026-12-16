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
