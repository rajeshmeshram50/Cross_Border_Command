# Kryptone API Performance – Report and Implementation Plan (Mission 500)

**Linked CAPA:** KRY-PERF-001
**Linked SOP:** SOP-PERF-001 (Load Optimization Checklist)
**Prepared by:** Backend Team
**Status:** Plan – awaiting baseline measurement

---

## 1. Summary

Target: every standard Kryptone screen usable within **500 ms (p95)** and every standard read API within **250 ms (p95)**, scaling from 1,000 to 10 million records with zero data mismatch.

A code and database review shows that the main cause is too much work done while the user waits:
- repeated database queries (N+1),
- missing indexes on tenant and foreign-key columns,
- emails sent synchronously,
- cache and queue stored in PostgreSQL,
- few paginated list APIs.

These are **findings from a code scan, not yet measured timings.** The first step of the plan is to measure the 5 slowest workflows on Dev_kryptone / staging. Every later change will be judged against that baseline.

---

## 2. Targets

| Measure | Target (p95) |
|---|---|
| Click feedback | ≤ 100 ms |
| Screen usable | ≤ 500 ms |
| Read API | ≤ 250 ms |
| Queries per list / form API | ≤ 5 / ≤ 10 |
| API calls per screen | ≤ 2 |
| Payload | ≤ 100 KB |
| Error rate under load | ≤ 0.1% |
| Data mismatch / tenant leak | 0 |

**Time budget per click:** Click 30 · Network 80 · Auth 30 · Logic 40 · DB / Cache 70 · Response 50 · Render 100 · Buffer 100 = **500 ms**

---

## 3. What Is Already Done

| Item | Result | Evidence type |
|---|---|---|
| Profiling tools | `X-Profile` header and Telescope report time, DB time, query count and memory per API | In codebase |
| Bundle APIs | Product, Supplier and Customer forms load all dropdowns in 1 call instead of 4 | Developer report |
| Supplier module | N+1 fixed; bundle size 428 KB → 70 KB | Developer report |
| Employee Profile | 52 → 26 queries | Developer report |
| Frontend | 108 routes lazy-loaded | In codebase |

These are component-level improvements. **Their effect on end-to-end screen time is not yet measured.**

---

## 4. Findings (Code and Database Review)

| # | Finding | Detail | Type |
|---|---|---|---|
| 1 | Missing indexes | 165 of 291 foreign keys have no index. PostgreSQL does not index foreign keys by itself. 115 FK and tenant columns (`client_id`, `branch_id`, `vendor_id`, `product_id`...) were shortlisted | Verified (local DB) |
| 2 | Possible N+1 queries | About 221 places in 67 files where a query may run inside a loop. Confirmed examples: Dashboard revenue trend (12 queries), Payroll (one `Employee::find` per slip), CredVault (`User::find` in a loop) | Heuristic scan – some false positives |
| 3 | Employee List | 297 queries and 533 KB payload | Developer report |
| 4 | Synchronous email | About 34 `Mail::send()` calls run inside the request. 8 controllers send mail inside a DB transaction | Verified (code) |
| 5 | Cache and queue on DB | `CACHE_STORE=database`, `QUEUE_CONNECTION=database` | Verified (config) |
| 6 | Pagination | Only 37 endpoints use server-side pagination, out of about 908 routes | Verified (code) |
| 7 | Repeated auth checks | 5–7 preliminary DB queries per request (auth, company, branch, status); permission checks in 42 places | Developer report |
| 8 | Click-time calculations | Payroll / attendance summaries calculated on click (15–16 APIs, 1–3 s) | Developer report |
| 9 | Production settings | `php artisan optimize` and OPcache not found in deploy scripts | To verify on server |
| 10 | Frontend bundle | About 941 KB of CSS inside JavaScript components; large chunks not split | In codebase (PERFORMANCE.md) |

**Note:** Items marked "Heuristic" or "Developer report" must be confirmed by measurement (Phase 1) before they are used as results.

---

## 5. Root Cause (Hypothesis to Verify)

The application does too much work synchronously on each click:
1. The same context (user, company, branch, permissions) is read several times per request.
2. Related records are loaded one by one in loops (N+1).
3. Filters and joins on large tables have no matching index.
4. Email, PDF and Zoho calls block the response.
5. Payroll and dashboard numbers are calculated from raw rows on every click.
6. Cache and session traffic adds load to the main database.

---

## 6. Implementation Plan

### Phase overview

| Phase | Days | Work | Owner | Exit criteria |
|---|---|---|---|---|
| 1. Baseline | 1–3 | Measure the 5 slowest workflows: Employee List, Employee Profile, Payroll Summary, Supplier Management, Email action | Tech Lead + QA | Baseline sheet: screen time, API time, queries, payload, render per flow |
| 2. Quick safe wins | 4–7 | Queue all emails (after commit), move mail out of transactions, request-level context reuse | Backend | User action responds in < 200 ms even with a slow mail provider |
| 3. Queries and indexes | 8–15 | Fix N+1 in the 5 flows, EXPLAIN top 20 slow queries on staging, add only the indexes the plans need | Backend + DBA | Known N+1 = 0 on the 5 flows; top 20 queries ≤ 50 ms |
| 4. Pagination and payload | 8–15 | Server pagination on list APIs, cursor pagination for big lists, return only needed fields | Backend + Frontend | List APIs ≤ 5 queries, ≤ 100 KB |
| 5. Heavy calculations | 16–30 | Pre-calculated payroll / dashboard summaries; re-check before approval | Payroll lead + Backend | Payroll summary API ≤ 250 ms; 0 mismatch |
| 6. Infra | 16–30 | Verify `APP_DEBUG=false`, `artisan optimize`, OPcache, queue workers, app–DB latency; Redis pilot only if measurements show DB load from cache | DevOps | Config verified; Redis decision with numbers |
| 7. All modules | 31–60 | Apply the SOP to HRMS, CRM / Sales, Supplier, Product, CLM screens | Module owners | Screen p95 ≤ 500 ms per module |
| 8. Scale testing | 61–90 | k6 load tests 1K → 100K → 1M → 10M records, up to 1,000 users; rollback drill | QA + DevOps | Read API ≤ 250 ms, screen ≤ 500 ms, error ≤ 0.1% |

### Detailed tasks

**Phase 1 – Baseline (Days 1–3)**
- [ ] Prepare Dev_kryptone / staging with realistic data.
- [ ] For each of the 5 flows record: click-to-usable time, each API time, query count, DB time, payload, external calls, render time.
- [ ] Record cold-cache and warm-cache runs separately.
- [ ] Save the results with the environment, data size and Git commit.

**Phase 2 – Quick safe wins (Days 4–7)**
- [ ] Change `Mail::send()` to queued mail in all request paths.
- [ ] Move mail / storage / dispatch out of `DB::transaction` (use `afterCommit()`).
- [ ] Load user, company, branch and permissions once per request and reuse them.
- [ ] Throttle the token `last_used_at` update.
- [ ] Measure again and compare with the baseline.

**Phase 3 – Queries and indexes (Days 8–15)**
- [ ] Fix N+1 in the 5 flows with `with()` / `withCount()`.
- [ ] Fix the confirmed spots: Dashboard revenue trend, Payroll employee lookup, CredVault user lookup.
- [ ] Enable `preventLazyLoading()` in local / staging.
- [ ] Run EXPLAIN on the top 20 slow queries (staging).
- [ ] Add indexes only where the plans show a need (from the 115-column shortlist; composite where needed).
- [ ] Check write impact and test rollback.

**Phase 4 – Pagination and payload (Days 8–15)**
- [ ] Add server-side pagination to every list API.
- [ ] Use `cursorPaginate()` for large lists with Next / Previous.
- [ ] Remove unused fields from responses.
- [ ] Merge lookups used together; run independent calls in parallel on the frontend.

**Phase 5 – Heavy calculations (Days 16–30)**
- [ ] Payroll / attendance / dashboard summary tables updated when source data changes.
- [ ] Store `computed_at` and show a stale warning when out of date.
- [ ] Re-check live data before salary release or payment approval.
- [ ] Nightly reconciliation job: summary totals = source totals.

**Phase 6 – Infra (Days 16–30)**
- [ ] Verify production: `APP_DEBUG=false`, config / route / view cache, OPcache.
- [ ] Verify queue workers and their capacity.
- [ ] Measure app-to-DB latency (same Azure region / zone).
- [ ] Redis pilot for cache and session only if Phase 1–3 numbers show DB load from them.

**Phase 7 – All modules (Days 31–60)**
- [ ] Apply the SOP checklist screen by screen across modules.
- [ ] One PR per concern, with evidence.

**Phase 8 – Scale testing (Days 61–90)**
- [ ] k6 scenarios at 1K, 100K, 1M and 10M records.
- [ ] Deep page tests (page 10,000).
- [ ] Failure tests: mail, Zoho or cache down.
- [ ] Rollback drill on staging.

---

## 7. Release Rules

- No performance change goes to Purvi production until the 9-point gate is complete:
  1. RCA traces
  2. Before / after benchmark
  3. EXPLAIN plans
  4. Self-test
  5. Regression
  6. Module tests
  7. Load test
  8. QA sign-off
  9. Tested rollback
- Feature changes and performance changes are released separately.
- New behaviour goes behind a feature flag.
- Rollout order: staging → internal tenant → small group → all, with a 7-day monitoring window.

---

## 8. Risks and Controls

| Risk | Control |
|---|---|
| Faster screen but wrong numbers (payroll, GST) | Re-check live data before approval; nightly reconciliation; 0 mismatch rule |
| Permission or tenant check removed for speed | SOP rule + reviewer rejection + tenant tests by QA |
| Too many indexes slow down writes | Index only from EXPLAIN plans; write-impact check |
| Queued email lost | Retry, failure log, "pending" status shown in UI |
| Cache shows another tenant's or old data | Tenant in every key; clear on change; tested by QA |
| Big release hard to roll back | One concern per PR; feature flags; tested rollback |
| Redis cost / outage | Pilot only with numbers; fallback to DB tested |

---

## 9. Reporting

| What | When | To |
|---|---|---|
| Baseline report (5 flows) | End of Phase 1 | CEO / Tech Lead |
| Before / after per phase | End of each phase | CEO / Tech Lead |
| PR evidence tables | Every PR | Reviewer |
| QA performance and correctness report | Before each release | Tech Lead |
| 7-day production monitoring summary | After each release | CEO |

---

## 10. Next Step

Start **Phase 1**: measure the 5 slowest workflows on Dev_kryptone / staging and share the baseline sheet. No code change is deployed before the baseline is recorded.
