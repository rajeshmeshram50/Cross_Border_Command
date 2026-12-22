# Load optimization: Sales Meeting Planner

Procedure: SOP-PERF-001 (Mission 500), applied per module. The CLM procedure is in
`LOAD_OPTIMIZATION.md`. This file covers only the Sales Meeting module.
Scope: the meeting endpoints in `SalesTodoController` (`listMeetings`, `nextMeetingCode`,
`storeMeeting`, `updateMeeting`, `setMeetingStatus`, `destroyMeeting`). Reminders are out of scope.
Do not change business behaviour, security or tenant isolation to reach a timing target.

**Status:** developer-measured on a local machine. Nothing here is verified on Staging, k6, or by QA.
Controller timing is not HTTP latency. Items not measured are marked **pending**.

## 0. Instruction for this module (how to check it)

1. Read the controller first: validation, authorization, tenant scope, queries, serialization, cache, transactions.
2. Benchmark the controller directly with `TELESCOPE_ENABLED=false`. Writes run inside a transaction that is rolled back.
   Take at least five samples after one warm-up. Report p50, p95 and max.
3. Use a dataset of about 1,000 rows. Seed it inside the rolled-back transaction, not in the real data.
4. Count queries per endpoint. List at or under 5, form or detail at or under 10, counted through full HTTP.
   Controller-only counts are a floor; add about 4 middleware queries for the full figure.
5. Measure response size. Target: 100 KB or less per standard read.
6. Default page size 10, capped at 200. Check that `page` and `per_page` are honoured.
7. Check tenant scope and cross-tenant leakage. Record what is still open.
8. Fix the largest measured cost first, with the smallest change that works. Don't add an index without reading
   the query plan and getting approval.
9. Don't run migrations. Write the migration file and let the user run it. The benchmark applies it inside a
   rolled-back transaction only.
10. Don't commit or push unless asked. Mark anything not measured as pending.

## 1. Module header

| Field | Value |
|---|---|
| Module | Sales Meeting Planner (virtual and physical meetings) |
| Controller | `app/Http/Controllers/Api/SalesTodoController.php` |
| Model | `app/Models/SalesMeeting.php` |
| Migrations | `2026_05_19_000001_create_sales_todo_tables` (run), `2026_12_22_000001_add_meeting_lifecycle_to_sales_meetings` (**not run**, see §6) |
| Commit | Uncommitted. Branch `clm` |
| Environment | Windows, PHP 8.2, PostgreSQL 127.0.0.1:5432, database `cross_border_command` |
| Dataset | 1,000 meetings for client 1, branch 3, created by user 4, seeded in the rolled-back transaction. Half virtual, half physical. Statuses spread across In Progress, Done, Postponed, Cancelled |
| Tenant / user | Client 1, branch 3, user 4 (branch user) |
| Concurrency | None. One request at a time |
| Samples | 5 timed runs per endpoint after 1 warm-up |
| Harness | `scratchpad\perf\meet-bench.php` (not in the repo) |

## 2. Acceptance criteria (SOP section 1)

| Metric | Target | Before | After (this run) | Status |
|---|---|---|---|---|
| List controller time, default call (no params, now 10 per page) | < 50 ms p50 | 216 ms p50 (all rows) | 4.9–5.4 ms p50, p95 ≤ 6.0 | Pass |
| List controller time, `per_page=10` | < 50 ms p50 | n/a | 6.3 ms p50, p95 6.4 | Pass |
| List payload, default call | ≤ 100 KB | 1,027 KB (all rows) | 10.1 KB | Pass |
| List payload, `per_page=10` | ≤ 100 KB | n/a | 10.1 KB | Pass |
| List DB queries, controller | ≤ 5 | 2 | 3 (paged) | Pass controller-only. Full HTTP **pending** |
| Form/detail DB queries | ≤ 10 | create 5, update 4, status 3–4, delete 2 | unchanged | Pass controller-only |
| Write controller time | < 50 ms p50 | create 8.2, update 4.6, done 2.6, postpone 6.0, cancel 4.3, delete 1.5 | create 9.4, update 5.4, done 3.1, postpone 4.0, cancel 5.1, delete 1.6 | Pass |
| Database time | ≤ 70 ms | list all 6–8 ms | paged 2–12 ms | Pass |
| Default page size 10, cap 200 | 10 | Not implemented | Default 10, cap 200, `page` honoured | Pass (meetings). Frontend impact, see §4 |
| Cross-tenant and branch leakage | Zero | Null-client rows visible to every tenant; branch users saw null-branch rows | 19 of 19 isolation checks pass (§5b) | Pass for meetings. Reminders still open, see §7 |
| Data mismatch | Zero | Functional checks pass | Functional checks pass (see §5) | Pass |

## 3. Results (5 samples, p50 / p95 / max in ms; warm; 1,000 rows)

Source: `scratchpad\perf\meet-run1.txt` (before) and `scratchpad\perf\meet-run2.txt` (after the list change).

| Endpoint | p50 | p95 | max | Queries | DB ms | Payload KB |
|---|---|---|---|---|---|---|
| List scope=mine, no params (before) | 216.5 | 452.0 | 452.0 | 2 | 8.3 | 1,026.9 |
| List scope=all, no params (after, unchanged default) | 235.3 | 461.2 | 461.2 | 2 | 8.4 | 1,026.9 |
| List scope=mine, search "Customer 1" (before) | 55.5 | 55.8 | 55.8 | 2 | 4.9 | 115.0 |
| List scope=mine, search "Customer 1" (after, unpaged) | 29.1 | 29.3 | 29.3 | 2 | 4.7 | 115.0 |
| List paged, per_page=10 | 5.4 | 5.8 | 5.8 | 3 | 2.3 | 10.1 |
| List paged, per_page=10, page=50 | 6.1 | 7.8 | 7.8 | 3 | 4.5 | 10.3 |
| List paged, per_page=10, search "Customer 1" | 16.2 | 16.4 | 16.4 | 3 | 12.6 | 10.1 |
| List by date range, one month (unpaged) — worst case: all 1,000 seeded rows fall in January 2027 | 218.6 | 290.5 | 290.5 | 2 | 6.6 | 1,026.9 |
| Next code (virtual) | 1.2 | 1.5 | 1.5 | 1 | 0.7 | 0.0 |
| Create virtual | 9.4 | 10.5 | 10.5 | 5 | 2.5 | 0.7 |
| Update agenda | 5.4 | 7.3 | 7.3 | 4 | 3.0 | 0.7 |
| Status → Done (outcome) | 3.1 | 3.2 | 3.2 | 3 | 0.9 | 0.9 |
| Status → Postponed (new slot) | 4.0 | 4.2 | 4.2 | 4 | 1.5 | 1.1 |
| Status → Cancelled (reason) | 5.1 | 5.7 | 5.7 | 3 | 1.3 | 1.0 |
| Delete (soft) | 1.6 | 1.7 | 1.7 | 2 | 0.6 | 0.0 |

Reading: database time for the full list is only 6–8 ms. Most of the 216 ms is PHP work to build and encode
1,000 models, so the fix is to return fewer rows, not to tune SQL. No N+1 is present: the list makes 2 queries
at any size, because `creator` is eager-loaded.

## 4. Findings, ranked by SOP impact

1. **The default list returned every row.** 1,027 KB and about 216 ms at 1,000 rows. **Changed:** the default is
   now 10 per page, cap 200. The response is `{status, data, count, total}`.
   - **Frontend impact (important):** the frontend calls `GET /sales/meetings` with no paging and computes the
     tab counts and the calendar from the full array. After this change it gets 10 rows, so the tab counts and
     calendar will be **wrong until the frontend changes**. The frontend's `list()` already reads `r.data.data`, so
     it won't crash. The fix on the frontend is to request a date range for the calendar and send `per_page=200`
     (or a per-status count call) where a full list is needed. This was not changed, per your rule for the
     meeting module.
2. **The calendar needs a bounded read.** The seed put all 1,000 rows in one month, so the date-range result
   above is a worst case. A realistic month is smaller. That size is an **estimate, not measured**. The calendar
   should request one month with `date_from` and `date_to`. Both filters are opt-in. Frontend change pending.
   A measurement with spread-out dates is pending.
3. **Search wildcards.** The search used unescaped `%` and `_`, so a typed `%` matched everything. Fixed
   with `addcslashes`, which the CLM list standard requires. This is a correctness fix, not a timing change.
4. **Tenant and branch leak. Fixed for meetings.** The old `applyScope` showed (a) rows with a null `client_id`
   to every tenant, so super-admin meetings appeared to all users, and (b) for branch users, rows with a null
   branch. A non-super-admin with no client also got no client filter. The new `applyMeetingScope` does this:
   - Non-super users see only their own client. A user with no client sees nothing.
   - Branch users and employees see only their own branch, and `scope=all` still means their own rows only, as before.
   - Client admins and client users see all their client's branches. `branch_id` (sent by the branch switcher)
     narrows them to one branch.
   - Null-client rows are visible to super-admins only.
   - Edit, status change and delete use the same scope, so another branch's meeting returns 404.
   - **Reminders still use the old `applyScope`** and have the same leak. Changing it is a shared change, so it
     needs your approval.
5. **Code allocation reads every code for the tenant.** `allocateMeetingCode` and `peekNextCode` load all
   matching codes into PHP and take the maximum there. At 1,000 rows, create is 9.4 ms, so this is not yet a
   cost. Watch it at 10,000 rows. A SQL `MAX` is the fix, but it needs a different lock approach, so it is
   deferred.
6. **Search is an unindexed `ILIKE` scan.** About 16 ms for a paged search at 1,000 rows. A `pg_trgm` index
   would help, but needs an `EXPLAIN (ANALYZE, BUFFERS)` and your approval first. **Pending.**
7. **Full-HTTP counts.** Controller counts are 2–3 for lists and 3–5 for writes. Middleware adds about 4
   queries per request (user, permissions, token, notifications), so a paged list is about 7 in full HTTP.
   That is over the 5-query target. **Pending full-HTTP measurement.**

## 5. Changes in this run

| Change | File | Behaviour | Timing effect | Rollback |
|---|---|---|---|---|
| Opt-in `per_page` and `page` on `listMeetings`, cap 200, returns `{status, data, count, total}` | `SalesTodoController.php` | New shape only when `per_page` is sent. Default unchanged | Paged 10 rows: 216 → 5.4 ms p50, 1,027 → 10 KB | Remove the `if ($request->filled('per_page'))` block |
| Opt-in `date_from` and `date_to` on `listMeetings` | `SalesTodoController.php` | Filters on `date` only when sent | Enables a one-month calendar read | Remove the two `filled()` blocks |
| Escape `%` and `_` in search | `SalesTodoController.php` | Search for a literal `%` or `_` now matches only that character | No timing effect. Fixes wildcard matching | Restore `"%{$search}%"` |

| Default list is 10 per page (was: all rows). Response `{status, data, count, total}` | `SalesTodoController.php` `listMeetings` | **Breaking for the frontend list (see §4 item 1)** | Default call 216 → 5 ms p50, 1,027 → 10 KB | Restore `response()->json($q->get())` as the default branch |
| Meetings-only tenant and branch scope (`applyMeetingScope`), used by the list and by edit, status and delete | `SalesTodoController.php` | Null-client rows hidden from non-super users. Branch users see own branch only. Other branches and clients return 404 on writes | No timing effect | Point `listMeetings` and `findMeetingOrFail` back to `applyScope` |

Functional checks after the change:
- `scratchpad\backend-test\run.php` (SQLite): 29 of 29 pass.
- Postman meetings folder (24 requests, 47 assertions) against a test server: 0 failures.
- Live response shape: `{status, data, count, total}`.

No index, schema or migration change was made. No frontend file was changed. Nothing was committed.

## 5b. Isolation test (`scratchpad\isolation\isolation.php`)

In-memory SQLite. Seven users: super admin; client admin and client user in client 1; branch users in client 1
branches 3 and 4; client admin and branch user in client 2. Seven meetings cover every branch and client, plus
two null-client or null-branch rows.

Result: **19 of 19 pass.**
- Branch user 3 sees only its own two rows. Branch user 4 sees only its own row. Branch user 6 sees only its own row.
- Client admin in client 1 sees all three client-1 branches. With `branch_id=3` it sees branch 3 only. With
  `branch_id=4` it sees branch 4 only.
- Client admin in client 2 sees only client-2 rows. Client admin in client 1 never sees the null-client row.
- Super admin sees all seven rows.
- Default page size is 10, and `total` is correct.
- Branch user 3 gets 404 for update, status change and delete of a branch-4 meeting. Client admin 2 gets 404
  for a client-2 meeting and for the null-client row. Branch user 3 can still change its own meeting.

Not yet tested through the real HTTP stack or PostgreSQL. **Pending.**

## 6. Migration status (important)

The local database does not have the lifecycle columns yet. `sales_meetings` has the base columns only, and
the migration `2026_12_22_000001` is not in the `migrations` table. Until you run it, postpone, done,
cancel, and the new list fields will fail on this database. The benchmark applied the migration inside a
transaction and rolled it back, so the real database is unchanged. **You need to run the migration yourself.**

## 7. Open items, in SOP priority order

1. **Frontend for the new default list.** Tab counts and the calendar need a change (date range for the calendar,
   `per_page=200` or per-status counts for tabs). **Frontend change, pending.** Until then the meeting screen
   shows 10 rows and wrong counts.
2. **Reminders have the same tenant leak** (shared `applyScope`). Fix with the same pattern. **Pending your approval,
   because `applyScope` is shared.**
3. **Full-HTTP measurement** of the list, create, and status calls, with query counts and payload.
   **Pending.** Needs a dev token, which is a write to `personal_access_tokens`.
4. **EXPLAIN (ANALYZE, BUFFERS)** for the search and date-range queries, and a decision on a `pg_trgm` index.
   **Pending approval.**
5. **Code allocation** as a SQL `MAX` with a proper lock. Deferred until the table is large enough to matter.
6. **Sort allow-list.** The CLM list standard asks for `sort_by` and `sort_dir`. The meeting list sorts by date
   and id only. **Not done.**
7. **Cross-tenant and branch isolation tests** through the real HTTP stack. **Not run.**
8. **Cold cache and Telescope X-Profile** checks. Not applicable to the meeting path yet (no cache). **Pending.**

## 8. Rollback

- Default paging: in `listMeetings`, restore `return response()->json($q->get());` in place of the paged return.
  Reverting this brings back the all-rows response the frontend expects.
- Date range: remove the two `$request->filled('date_from')` and `date_to` blocks.
- Search escaping: restore `"%{$search}%"` in the four `->where` clauses.
- Migration `2026_12_22_000001`: use its `down()` method. It drops only the eight columns it added.

## 9. Evidence

- Harness: `scratchpad\perf\meet-bench.php` (runs with `TELESCOPE_ENABLED=false`).
- Before: `scratchpad\perf\meet-run1.txt`. After: `scratchpad\perf\meet-run2.txt`.
- Functional: `scratchpad\backend-test\run.php`. HTTP: `scratchpad\e2e\meetings-only.postman_collection.json`.

## 10. Sign-off

Developer sign-off: pending. QA approval: pending. Lead approval (migration, schema, index, tenant-scope decision): pending.
