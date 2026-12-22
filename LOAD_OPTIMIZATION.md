# Load optimization: CLM masters

Procedure: SOP-PERF-001 (Mission 500), "Backend Performance Optimization Checklist".
Scope: CLM masters, as the initial baseline. Do not change business behaviour, security or tenant
isolation to reach a timing target.

**Status of this file:** developer-measured on a local machine. Nothing here has been independently
verified, and no Staging, k6, or QA run has been done yet. Controller timing is not HTTP latency; both
are recorded separately below.

| Field | Value |
|---|---|
| Module | CLM masters: Segment, Authority, QC, KYC, DD, Trade Licence, DCP, Trade Documents, Agreements, T&C, Clause Library |
| Jira | TBD |
| Commit (last pushed) | `aaf614ca6` on `clm` |
| Uncommitted | Clause-type dropdown cache in `ClmClauseController.php`; this file |
| Environment | Windows, `php artisan serve` (single process), local PostgreSQL 127.0.0.1:5432, database `cross_border_command` |
| Dataset | About 1,500 rows in clause types and clause library; 113 segments; 125 authorities; 95 KYC; 95 DD; 95 TL; 174 DCP rules; 29 categories; 116 T&C library; QC table empty |
| Tenant / branch | Client 1, branch 3, user 4 (branch user) |
| Cache state | Warm, except where noted. The cold-cache run hasn't been done separately. |
| Concurrency | None. Every measurement is a single request at a time. |
| Sample count | 5 timed runs per endpoint, after 1 warm-up run |

## 1. Acceptance criteria (SOP section 1)

| Metric | Target | Status |
|---|---|---|
| CLM list and save controller time | < 50 ms, about 1,000 rows | Passes at p50 everywhere. **Fails at p95 and max for Trade Document library** (see section 3). |
| Standard read HTTP p95 | ≤ 250 ms | **Not measured.** Telescope single samples only. |
| List API DB queries (full HTTP) | ≤ 5 | **Not measured.** Controller-only counts are above 5 for Authority, QC, KYC, DD, TL (section 4). |
| Form/detail API DB queries | ≤ 10 | Not measured. |
| Database execution time | ≤ 70 ms | DCP save: about 44 ms of query time in one Telescope batch. Other endpoints not measured. |
| Standard response payload | ≤ 100 KB | **Fails:** Trade Document library 7,100 KB; clause library list 299 KB; T&C global 148 KB; clause-type dropdown 192 KB. |
| Default list page size | 10 | Most lists pass. The clause-type dropdown returns all 1,503 rows when no page is sent. |
| Screen opening API calls | ≤ 2 | **Fails:** the DCP page makes about 15 requests (shared with frontend). |
| Screen usable time p95 | ≤ 500 ms | Not measured (frontend/QA). |
| Click feedback | ≤ 100 ms | Not measured (frontend/QA). |
| Load-test error rate | ≤ 0.1% | Not measured. |
| Data mismatch / cross-tenant leakage | Zero | Scenario scripts pass (section 2). Cross-tenant test not run. |

## 2. Scenario results before and after the change (SOP 2, step 4)

| Script | Result |
|---|---|
| `dcp_clause_scen.php` (DCP and Clause Library) | 30 pass, 15 refused as expected, 0 fail. Re-run after the cache change. |
| `tnc_scen.php` (T&C) | 26 pass, 11 refused, 0 fail (last run, before the latest T&C commits). |
| `tnc_filters.php` | 9 of 9 pass. |
| `functional_test.php` (six masters) | 92 of 92 pass (last run before the DCP and clause fixes). |

## 3. Controller timings (SOP 2, step 5; Telescope off; p50 / p95 / max in ms)

Source: `scratchpad/load_report5.txt` (full CLM run, rolled-back fixtures) and `scratchpad/r_bench_clause_now.txt`.

| Endpoint | p50 | p95 | max | Controller queries | Payload KB |
|---|---|---|---|---|---|
| Segment list (per_page 10) | 21.3 | 21.3 | 21.7 | 3 | 3.6 |
| Segment search (q=Tobacco) | 14.8 | 18.0 | 18.9 | 3 | 1.4 |
| Segment filter-options | 1.1 | 1.3 | 1.4 | 3 | 1.0 |
| Authority list | 14.3 | 14.5 | 15.4 | **12** | 3.7 |
| Authority filter-options | 1.2 | 1.3 | 1.6 | 3 | 0.3 |
| QC list | 7.8 | 9.0 | 9.3 | **9** | 3.3 |
| QC search (q=LoadTest) | 13.9 | 14.1 | 15.1 | **9** | 3.3 |
| QC filter-options | 3.1 | 3.2 | 3.4 | 4 | 0.3 |
| QC export csv | 8.0 | 8.8 | 8.9 | 3 | 54.7 |
| KYC list | 10.6 | 11.5 | 12.4 | **6** | 3.9 |
| KYC filter-options | 4.6 | 4.7 | 6.2 | 5 | 0.8 |
| DD list | 10.2 | 10.8 | 10.8 | **6** | 3.9 |
| DD filter-options | 3.8 | 3.9 | 4.4 | 5 | 0.8 |
| Trade Licence list | 8.0 | 8.2 | 10.5 | **6** | 3.7 |
| Trade Licence filter-options | 3.0 | 3.4 | 4.2 | 5 | 1.0 |
| DCP list | 5.1 | 5.4 | 6.9 | 1 | 5.0 |
| Trade Document names list | 5.0 | 5.2 | 6.7 | 3 | 2.3 |
| **Trade Document library list** | **49.6** | **57.2** | **79.6** | 3 | **7,100** |
| Agreement types list | 5.3 | 5.6 | 6.8 | 3 | 3.1 |
| Agreement library list | 4.0 | 4.1 | 6.3 | 4 | 13.6 |
| T&C categories | 4.5 | 4.6 | 5.0 | 2 | 2.6 |
| T&C global list | 18.7 | 19.0 | 23.3 | 2 | **147.7** |
| T&C library list | 6.1 | 6.2 | 6.4 | 2 | 10.9 |
| Clause types list (per_page 10) | 8.4 | 8.5 | 9.4 | 4 | 3.8 |
| Clause library list (per_page 10) | 10.5 | 10.9 | 11.8 | 1 | **299.2** |
| Clause library search (q=Audit) | 8.5 | 8.5 | 8.7 | 1 | 6.5 |
| Clause-type dropdown, unpaged (cached) | 4.9 | not recorded | 9.2 | 1 | **192.4** |
| Clause create (POST) | 9.3 | not recorded | 9.9 | 7 | 0.3 |
| Clause-type create (POST) | 7.7 | not recorded | 9.3 | 6 | 0.3 |
| DCP save, create rule | 47 | not recorded | 47 | single run | — |

The clause rows come from `bench_clause.php` (5 runs, p95 not computed). The DCP save is one run.
**Before the cache change**, the clause-type dropdown was 83.3 ms p50 and 192 KB. That measurement is
developer-reported in the earlier run and should be repeated.

## 4. Query counts (SOP 3.1)

Counts above are controller-only (`DB::listen`), and they **exclude authentication and middleware**.
The SOP requires full HTTP counts. In Telescope batches, each authenticated request also ran about
4 middleware queries: user load, permissions, token `last_used_at` update, and notifications count.
So the full-HTTP count is the controller count plus about 4. That addition is an estimate until
measured with Telescope on a real HTTP request.

Endpoints already above 5 at controller level: **Authority list (12)**, **QC list (9)**, **QC search (9)**,
KYC, DD and Trade Licence lists (6 each).

## 5. Database time (SOP 3.1 and 3.3)

- DCP save (`PUT segment-rules/360`, one Telescope batch, 13 queries): query time about 44 ms in total.
  The largest single item is the rule `UPDATE` at 21.7 ms, which is the write cost of the two GIN trigram
  indexes on `doc_selections` and `auths_json`. Authority lookups for the derivation add about 15 ms.
- EXPLAIN (ANALYZE, BUFFERS) has not been run. SOP 3.3 asks for it on Staging.

## 6. Open items, in SOP priority order

1. **DCP save.** Re-measure the PUT with Telescope off. Do not drop either trigram index until read and
   write benchmarks, EXPLAIN evidence, and functional search tests exist, and the lead has approved it.
2. **Trade Document library.** p95 57 ms and max 80 ms, and a 7.1 MB payload. The payload is the
   priority: an unbounded result set. Profile before changing anything.
3. **Clause-type dropdown.** Unpaged, 192 KB. Under SOP policy it needs a bounded projection (id, name
   and in-use only) and search, not the full row.
4. **Clause library list.** 299 KB for 10 rows. Likely the content column; check whether the UI sends
   `lite=1`.
5. **Authority, QC, KYC, DD, TL lists.** Controller query counts of 6–12 exceed the list limit of 5 before
   middleware is counted. Reduce with bulk preloads.
6. **Cache key.** The dropdown key has no `client_id`. The SOP wants `t:{client}:b:{branch}:u:{user}:…:v:{version}`.
   User IDs are unique, so this isn't a leak today, but the key should match the SOP.
7. **Full HTTP measurements.** Not done: read p95, query counts, payload, and the 2-call screen limit.
8. **Concurrency and k6.** Not done. Stage 1 (1,000 records, 10 users) is the first step.
9. **Cold versus warm cache.** Only warm runs were recorded.
10. **Browser waterfall.** The screenshot showed 2.06 s total, with 1.96 s stalled/proxy and 95 ms
    TTFB. The SOP says to treat proxy time separately and not attribute it to Laravel. My earlier
    explanation (a single-threaded dev server queueing requests) is a hypothesis that hasn't been
    confirmed.
11. **Correction.** Earlier I suggested `PHP_CLI_SERVER_WORKERS` to fix the queueing. The SOP says
    PHP CLI server workers are not supported on Windows, so that suggestion doesn't apply here. Use a
    concurrent local or Staging server for load tests instead.

## 7. Change log

| Change | Files | Effect | Rollback |
|---|---|---|---|
| Clause-type dropdown cached by user, branch, filters and clause version. Skipped inside a transaction. | `app/Http/Controllers/Api/ClmClauseController.php` (`typesIndex`) | Dropdown 83.3 → 4.9 ms p50 (controller) | Revert that block. The paged path is unchanged. |
| DCP segment rules: `auths_json` derived from the selected documents' authorities, not from the client | `ClmSegmentRuleController.php` (commit `aaf614ca6`) | Correctness fix, not a timing change. Costs about 15 ms of extra lookups per save. | Reverting restores the client-sent list. That reintroduces the wrong authority data. |
| Clause and DCP validation (HTML names, bad filters, unknown clause types) | `ClmClauseController.php`, `ClmSegmentRuleController.php` (commit `dd7227fbc`) | Correctness. Not a timing change. | Revert the commit. |

Verification after the cache change: a committed clause create changed the type's `in_use` count from 1 to
2 on the next dropdown read. The cache invalidated. The test clause was deleted afterwards.

## 8. Evidence paths

- Full CLM run: `scratchpad/load_report5.txt` (earlier runs: `load_report4.txt`, `load_report2.txt`)
- Clause benchmark: `scratchpad/r_bench_clause_now.txt`
- DCP save timing: `scratchpad/r_dcp_store_now.txt`
- Scenario results: `scratchpad/r_dcp_clause_final.txt`
- Cache check: `scratchpad/cache_invalidate_check.php` (output in this conversation)
- Benchmark scripts: `scratchpad/bench_clause.php`, `scratchpad/load_test.php`, `scratchpad/dcp_store_time.php`

## 9. Rollback

- Dropdown cache: revert the `typesIndex` block in `ClmClauseController.php`. Stale cache entries expire
  after one day.
- Derivation change: revert `aaf614ca6`. Note that the old behaviour was wrong.
- Index changes: none made. Any future index change needs lead approval and a tested rollback migration.

## 10. SOP checklist status

Legend: `[x]` done and recorded above, `[~]` partly done, `[ ]` not done.

### 10.1 Mandatory execution procedure (SOP 2)

- [x] Identify module, screen, endpoint, method, controller, middleware, models (section header above).
- [~] Read controller validation, authorization, tenant scope, queries and cache logic. Done for the clause, DCP, and Segment/Authority/QC/KYC/DD/TL controllers; not done for Trade Document, Agreement and T&C controllers in this pass.
- [x] Record environment, commit, dataset, tenant, cache state, sample count (table at top).
- [~] Run `*_scen.php` and `*_filters.php` before and after. Before/after recorded for clause and DCP; the others were last run before the latest fixes.
- [x] Benchmark controller with Telescope off (`bench_clause.php`, `load_test.php`). Telescope-off status verified by the `TELESCOPE_ENABLED=false` line in each script.
- [~] Diagnostic HTTP requests with Telescope. Done for the DCP save and clause create (batch-level). Not done for a full list screen.
- [ ] Browser Network Timing review with frontend/QA. Only one screenshot reviewed; QA not involved.
- [x] Largest bottleneck identified: Trade Document payload (7.1 MB) and DCP save write cost (21.7 ms UPDATE).
- [ ] Technical Lead approval before index or schema changes. Not requested yet; none made.
- [~] One performance concern per PR. Cache change and DCP derivation are separate commits; the cache change is not committed yet.
- [ ] Repeat scenarios and benchmark under identical conditions, cold and warm. Warm only.
- [ ] Full HTTP and k6 acceptance tests. Not done.
- [x] Update this file with results, evidence, changes, open issues and rollback (this file).
- [ ] Independent QA approval, staged deploy, monitoring. Not done.

### 10.2 Backend implementation checklist (SOP 3)

- [~] 3.1 No queries inside loops: the DCP and clause controllers preload; Trade Document library and Authority list still need review.
- [ ] 3.1 N+1 eliminated across all modules: not audited.
- [~] 3.1 Columns selected: dropdown still selects full rows (open item 3).
- [ ] 3.1 Duplicate queries: not profiled across endpoints.
- [ ] 3.1 `Model::preventLazyLoading()` enabled in Local/Staging: not checked.
- [ ] 3.1 Full HTTP query counts within limits: controller counts measured; full HTTP not.
- [~] 3.1 Total DB time and slowest query recorded for DCP save only.
- [~] 3.2 Pagination default 10: lists yes; clause-type dropdown unpaged (open item 3).
- [ ] 3.2 Cursor pagination for large datasets: not applied.
- [~] 3.2 Payload ≤100 KB: fails for four endpoints (section 1).
- [ ] 3.2 Two-call screen initialization: not measured; DCP page makes about 15 calls.
- [ ] 3.3 EXPLAIN (ANALYZE, BUFFERS) before and after on Staging: not run.
- [ ] 3.3 Missing FK indexes reviewed: not done.
- [ ] 3.3 CREATE INDEX CONCURRENTLY: no index created.
- [~] 3.4 Cache keys include tenant, branch, user, version: user and branch yes, client missing (open item 6).
- [x] 3.4 Cache bypassed inside transactions: yes.
- [x] 3.4 Mutations bump the version: verified with a committed create (cache check).
- [ ] 3.4 Permission cache invalidation: not reviewed.
- [ ] 3.4 Cold/warm and failure tests: warm only.
- [ ] 3.4 Redis evaluation: not done.
- [ ] 3.5 Cross-client and branch isolation tests: not run.
- [x] 3.5 Before/after response content compared for the clause dropdown: count and names matched.
- [ ] 3.6 Background processing: not in scope of these endpoints.
- [ ] 3.7 Heavy calculations (payroll, attendance, dashboards): not in scope.

### 10.3 Evidence template (SOP 7), current module

| Metric | Before | After | Target | Status |
|---|---|---|---|---|
| Controller p50 / p95 / max (clause dropdown) | 83.3 / n.r. / n.r. | 4.9 / n.r. / 9.2 | < 50 ms | Pass at p50; p95 not recorded |
| Controller p50 / p95 / max (Trade Document library) | 41.2 / n.r. / 46.6 | 49.6 / 57.2 / 79.6 | < 50 ms | Fail at p95 and max |
| HTTP read p95 | n.m. | n.m. | ≤ 250 ms | Pending |
| HTTP save p95 | n.m. | n.m. | Record | Pending |
| Full HTTP query count (list) | n.m. | n.m. | ≤ 5 | Pending |
| Database execution time (DCP save) | n.m. | ~44 ms | ≤ 70 ms | Pass (single batch) |
| Response payload (Trade Document library) | n.m. | 7,100 KB | ≤ 100 KB | Fail |
| API calls per screen (DCP) | n.m. | ~15 | ≤ 2 | Fail (shared) |
| Screen usable p95 | n.m. | n.m. | ≤ 500 ms | Pending QA |
| Click feedback | n.m. | n.m. | ≤ 100 ms | Pending frontend/QA |
| Error rate | n.m. | n.m. | ≤ 0.1% | Pending |
| Data mismatch / leakage | n.m. | Scenario scripts pass; no cross-tenant test | Zero | Pending |

n.m. = not measured. n.r. = not recorded.

## 11. Sign-off

Developer sign-off: pending. QA approval: pending. Lead approval (schema or index changes): pending.
Deployment and monitoring: pending. Staging run: pending.
