# SOP – Load Optimization Checklist (Mission 500)

**Document ID:** SOP-PERF-001
**Applies to:** Backend, Frontend, QA, DevOps – every change in Kryptone
**Linked CAPA:** KRY-PERF-001
**Version:** 1.0

---

## 1. Purpose

Every screen in Kryptone must become usable fast, with proof, without breaking data accuracy, security or tenant isolation.

| Target | Limit (p95) |
|---|---|
| Click feedback (button / loader reacts) | ≤ 100 ms |
| Standard screen usable | ≤ 500 ms |
| Standard read API | ≤ 250 ms |
| Queries per list API | ≤ 5 |
| Queries per form / detail API | ≤ 10 |
| API calls per screen open | ≤ 2 |
| Response size | ≤ 100 KB |
| Data mismatch / cross-tenant data leak | 0 |

**Usable** means: on a list, the user can open a record; on a form, the correct data is loaded and the user can start editing. A skeleton loader alone does not count as usable.

**500 ms budget per click:**

| Click | Network | Auth & Routing | Business Logic | DB / Cache | Response | React Render | Buffer | Total |
|---|---|---|---|---|---|---|---|---|
| 30 ms | 80 ms | 30 ms | 40 ms | 70 ms | 50 ms | 100 ms | 100 ms | **500 ms** |

---

## 2. Golden Rules (must follow)

1. **Measure first.** No change without a "before" number.
2. **No proof, no merge.** Every PR shows before and after numbers. Estimates are not results.
3. **Never test on production.** Load tests and EXPLAIN ANALYZE run on Dev / Staging only.
4. **One concern per PR.** Never mix feature changes and performance changes.
5. **Security and accuracy first.** Never remove a permission, ownership or tenant check to save time.
6. **Nothing slow inside the user's wait.** Email, PDF, export and Zoho always go to the queue.
7. **Index only with a query plan.** No index without an EXPLAIN result.
8. **Every change can be rolled back.**
9. **Done = verified.** A task closes only after QA verification and monitoring.

---

## 3. Step-by-Step Procedure

1. Pick the screen and list its APIs.
2. Measure the **before** numbers on Dev / Staging: screen time, API time, query count, payload size.
3. Find the root cause with X-Profile and Telescope.
4. Plan the smallest fix for that cause. Index or schema changes need Tech Lead approval.
5. Create a separate branch and a Jira ticket.
6. Develop using the checklists below.
7. Self-test: data is the same, permissions still work, no other tenant's data appears.
8. Measure the **after** numbers with the same data and the same cache state.
9. Raise the PR with the evidence table.
10. QA verifies on staging.
11. Release step by step: Staging → internal tenant → small group → all.
12. Monitor for 7 days. Close the task only if the target holds.

---

## 4. Developer Checklist – Backend

### Queries
- [ ] No query inside a loop (`foreach`, `map`, `each`).
- [ ] Related data loaded with `with()` / `withCount()`.
- [ ] Only needed columns selected: `with(['vendorType:id,name'])`, `get(['id','name'])`.
- [ ] The same data is not fetched twice in one request.
- [ ] Totals and counts done in SQL (`count`, `sum`, `GROUP BY`), not in PHP loops.
- [ ] Query count within the limit (list ≤ 5, form ≤ 10).
- [ ] `Model::preventLazyLoading()` passes in local / staging.

### API
- [ ] Lists use server-side pagination (20 rows); large lists use `cursorPaginate()`.
- [ ] The response returns only the fields the screen shows.
- [ ] Dropdowns needed together come from one bundle API.
- [ ] Main data first; summary cards, history and documents load separately.
- [ ] Response size ≤ 100 KB.

### Security and Tenant
- [ ] User, company, branch and permissions loaded once per request.
- [ ] Every query filtered by client / branch.
- [ ] Ownership check kept on show / update / delete.
- [ ] Cached permissions cleared immediately when a role or status changes.

### Background Work
- [ ] Email uses `Mail::queue()`, not `Mail::send()`.
- [ ] PDF, export and Zoho sync run as queued jobs.
- [ ] Jobs are dispatched after the DB commit (`afterCommit()`), never inside `DB::transaction`.
- [ ] Every external API call has a timeout and retry.
- [ ] The UI shows "Queued / Pending", never "Sent" before sending.

### Heavy Calculations
- [ ] Payroll, attendance and dashboard totals are pre-calculated when data changes, not on every click.
- [ ] Salary release or payment approval re-checks the live data first.

### Cache
- [ ] Only stable data is cached (masters, dropdowns).
- [ ] Cache keys include the tenant: `t:{client_id}:...`.
- [ ] Cache is cleared on create / update / delete.
- [ ] The screen still works if the cache is empty.

---

## 5. Developer Checklist – Database

- [ ] The slow query is found with its real SQL (Telescope).
- [ ] `EXPLAIN (ANALYZE, BUFFERS)` run on **staging**, before and after.
- [ ] No full table scan left on large tables.
- [ ] The index matches the real filter, join and sort columns (composite if needed).
- [ ] Tech Lead approved the index or schema change.
- [ ] Insert / update speed checked after adding the index.
- [ ] Large live tables use `CREATE INDEX CONCURRENTLY`.
- [ ] The migration is backward-compatible and has a working `down()`.
- [ ] Rollback tested on staging.

---

## 6. Developer Checklist – Frontend

- [ ] The button shows loading or disabled within 100 ms of the click.
- [ ] The main API call starts immediately on click.
- [ ] Records show as soon as they arrive; other sections load separately.
- [ ] No duplicate API calls (check the Network tab).
- [ ] Independent calls run in parallel (`Promise.all`).
- [ ] At most 2 API calls on screen open.
- [ ] Pages and heavy components are lazy-loaded.
- [ ] Large tables are paginated or virtualized.
- [ ] Search input is debounced (about 300 ms).
- [ ] No unnecessary re-render of big lists.

---

## 7. Pull Request Checklist

- [ ] Jira ID and screen name in the PR title.
- [ ] Only one concern in this PR.
- [ ] Root cause written in one line, with a number.
- [ ] Before / After table filled.
- [ ] EXPLAIN plan attached for any query or index change.
- [ ] Self-test done (data, permission, tenant).
- [ ] Rollback tested (if there is a migration).
- [ ] Git commit hash and environment noted.

**Evidence table (paste in every PR):**

| Metric | Before | After | Target |
|---|---|---|---|
| Screen usable time (p95) | | | ≤ 500 ms |
| API time (p95) | | | ≤ 250 ms |
| Query count | | | ≤ 5 list / ≤ 10 form |
| DB time | | | ≤ 70 ms |
| Payload size | | | ≤ 100 KB |
| API calls on screen open | | | ≤ 2 |
| Environment / data size / commit | | | |

**Reviewer rejects the PR if:**
- a query runs inside a loop,
- the numbers are estimates,
- a permission or tenant check was removed,
- email / PDF / Zoho still runs inside the request, or
- an index was added without an EXPLAIN plan.

---

## 8. QA Checklist

- [ ] Before and after numbers reproduced independently on staging.
- [ ] Regression: previous and next business steps still work (e.g. Quotation → PI → Invoice, PO → GRN → SPI).
- [ ] Data accuracy: totals, GST, payroll and counts match the source records exactly.
- [ ] Tenant test: client A never sees client B's data.
- [ ] Permission test: a user without access gets 403.
- [ ] Failure test: the screen still works when email, Zoho or the cache is slow or down.
- [ ] Load test (k6) at the stages below; cold and warm cache reported separately.
- [ ] Deep page tested (e.g. page 10,000).
- [ ] QA sign-off recorded.

| Stage | Records | Users | API p95 | Screen p95 | Error rate |
|---|---|---|---|---|---|
| 1 | 1,000 | 10 | ≤ 250 ms | ≤ 500 ms | ≤ 0.1% |
| 2 | 100,000 | 100 | ≤ 250 ms | ≤ 500 ms | ≤ 0.1% |
| 3 | 1,000,000 | 500 | ≤ 250 ms | ≤ 500 ms | ≤ 0.1% |
| 4 | 10,000,000 | 1,000 | ≤ 250 ms | ≤ 500 ms | ≤ 0.1% |
| 5 (peak) | 10,000,000 | 2,000 | ≤ 350 ms | ≤ 750 ms | ≤ 0.2% |

---

## 9. Release Checklist (Production Gate)

Nothing goes to production until all 9 items are ticked:

- [ ] 1. Root cause traces for the affected flows
- [ ] 2. Before / after benchmark report
- [ ] 3. EXPLAIN ANALYZE for the slow queries (staging)
- [ ] 4. Developer self-test sign-off
- [ ] 5. Regression testing done
- [ ] 6. Each module tested separately
- [ ] 7. Load test report
- [ ] 8. QA sign-off
- [ ] 9. Rollback plan tested on staging

**During release:**
- [ ] `APP_DEBUG=false`, `php artisan optimize`, OPcache on, queue workers running.
- [ ] New behaviour behind a feature flag (kill switch ready).
- [ ] Rollout: Staging → internal tenant → small group → all.
- [ ] Production timings compared with staging; roll back if they get worse.

**After release:**
- [ ] Monitor for 7 days including peak hours.
- [ ] Payroll changes checked over one full salary cycle.
- [ ] Re-open the task if the problem comes back.

---

## 10. Tools

| Tool | Use |
|---|---|
| `X-Profile: 1` header | Time, DB time, query count of one API |
| Laravel Telescope | All queries, duplicates, slow ones (pause it before timing) |
| Browser DevTools | Screen time, API waterfall, payload size |
| React Profiler | Slow components and re-renders |
| `EXPLAIN (ANALYZE, BUFFERS)` | Query plan and index use (staging only) |
| `preventLazyLoading()` / `DB::listen` | Catch N+1 during development |
| k6 | Load test: p95, p99, error rate |

---

## 11. Not Allowed

- Query inside a loop / relation without `with()`
- Returning all rows without pagination
- Email, PDF, export or Zoho inside the request
- Mail or file work inside `DB::transaction`
- Calculating payroll or dashboard totals on every click
- Bulk indexes without EXPLAIN, or EXPLAIN / load tests on production
- Removing permission, ownership or tenant checks for speed
- Cache without the tenant in the key
- Feature and performance changes in one PR
- Writing estimated savings as results
- Adding servers instead of fixing slow queries
