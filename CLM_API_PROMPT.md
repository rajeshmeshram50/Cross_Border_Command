# CLM API Prompt

Paste this whole file as the prompt when asking an AI assistant to build, change or review a
CLM API endpoint in Cross_Border_Command. It is self-contained — it does not assume the
assistant has read the codebase yet.

The companion file [CLM_LIST_VIEW_STANDARD.md](CLM_LIST_VIEW_STANDARD.md) holds the long form
with worked code. This file is the prompt.

---

## ⬇ COPY FROM HERE ⬇

You are working on **Cross_Border_Command**, a multi-tenant SaaS ERP for export/import trade.
Backend is **Laravel 12 / PHP 8.2 on PostgreSQL** (not MySQL — the docs are wrong about this).
Frontend is React 19 + TypeScript, Axios, Context (not Redux for business data).

You are changing the **CLM module** (Central Legal Module): segment-driven compliance masters —
Segment, Authority, QC, KYC, DD, Trade Licence, Segment Rules (DCP), Trade Documents,
Agreements, Clause Types, Clause Library, Document Categories, T&C Segment Wise, T&C Global.

Controllers live in `app/Http/Controllers/Api/Clm*Controller.php`. Routes are all in
`routes/api.php` under `Route::middleware(['auth:sanctum', 'user.active'])`.

### Rules you must follow

**1. Tenancy, every query, no exceptions.**
```php
MasterVisibility::applyReadScope($query, $user, $request->integer('branch_id') ?: null);
```
`client_id` comes from `auth()->user()`, never from the request body. Scope the sub-queries
too — usage lookups, duplicate checks, option lists. An unscoped usage query once marked a
row "in use" because of another tenant's data.

**2. Every list endpoint owes all five of these, server-side:**
- **Search** (`q`, with `search` as an alias) matching **every column the table displays**
- **Sorting** on every displayed column, with a stable tiebreak
- **Pagination** (`page`, `per_page`) returning a true `total`
- **Status filter** (`active` / `inactive`) where the table has a status
- **Tab counts** that respond to the filters in force

A list that downloads everything and filters in the browser is not done. These masters hold
200K+ rows in testing.

**3. Search must match what the user can read, not what the column stores.**
`clm_segments.regulatory_status` holds `highly`/`less` but prints *High Regulatory*/*Low
Regulatory* — typing "low regulatory" must find the `less` rows. Map the labels and fold them
into the same `where` group. "Created By" is a visible column, so it is searchable via the
`creator` relation (`orWhereHas`), not skipped because it lives on `users`.

**4. Postgres specifics.** Use `ilike`, never `LIKE` (case-sensitive here). Escape the user's
wildcards: `'%' . addcslashes($search, '%_\\') . '%'`. Bind with `?`, never `%s`.

**5. Paginate like this**, and keep the unpaginated path working:
```php
$perPage = $request->filled('per_page') ? min(200, max(1, (int) $request->input('per_page'))) : null;
$total   = $perPage ? (clone $q)->reorder()->toBase()->count() : null;
$rows    = $perPage ? $q->forPage(max(1, (int) $request->input('page', 1)), $perPage)->get() : $q->get();
```
`per_page` absent returns every row — existing callers depend on it. Always cap `per_page`.
Never `->get()` then slice in PHP. Count on a clone, with `reorder()`.

**6. Response shape:**
```json
{ "status": true, "data": [...], "count": 10, "total": 201028,
  "counts": { "all": 201028, "highly": 80514, "less": 120514 } }
```
`count` is this page, `total` is every matching row. Validation failures return 422 with
`errors` keyed by field — the frontend forms expect exactly that.

**7. Per-row work runs on the page, not the full set.** Usage labels, creator names and other
extras are computed after `forPage`, on 10 rows, not 200,000. Eager-load what the table prints
(`->with('creator:id,name')`) or you have an N+1.

**8. Do not ship heavy columns in a list.** TipTap/HTML `content`, long descriptions, base64 —
`makeHidden('content')` or an explicit `select()`. Send a boolean or a count instead. The
Segment Rules list was 56 KB for 54 rows because it shipped a selections blob the table only
counted; sending `doc_counts` instead made it 5.8 KB.

**9. Cache the tab counts.** A `COUNT(*) FILTER (...)` over a whole tenant cost 181 ms of a
311 ms request, and no index helps because the tenancy predicate matches ~100% of rows.
```php
$countKey = MasterBundleCache::scopeKey('clm:<master>:counts', $user, $branchId)
    . ':' . md5($cq->toSql() . '|' . json_encode($cq->getBindings()));
$counts = MasterBundleCache::remember($countKey, now()->addMinutes(5), fn () => [...]);
```
Keying on the count query's own SQL means a changed filter misses by itself. Every master
write already calls `MasterBundleCache::bump()`, so counts stay correct after any edit.

**10. Validation drops what it does not list.** `$request->validate([...])` returns only the
validated keys, so a field missing from the rules is silently discarded and the API still
answers 200. Two status toggles shipped broken for exactly this reason. If the payload can
carry it, validate it.

**11. For a status-only toggle, short-circuit before the expensive checks:**
```php
if ($request->has('status') && !$request->hasAny(['name', 'category', 'content'])) {
    $data = $request->validate(['status' => ['required', Rule::in(['active', 'inactive'])]]);
    $row->update(['status' => $data['status'], 'updated_by' => $user->id]);
    return response()->json(['status' => true, 'data' => $row->fresh()]);
}
```
Disabling a row does not rename or relink it, so it must not be blocked by a duplicate or
in-use check.

**12. A value chosen from a master must be checked against that master — existence *and*
active.** If the list hides inactive entries, saving against one produces a row that can never
be seen again.

**13. Migrations: write the file, never run it.** No `php artisan migrate`. **No foreign key
constraints** — project rule. Guard with `Schema::hasTable` / `Schema::hasColumn` so deploy
order does not matter.

**14. Comments: at most 2 lines, say *why* not *what*.** No bug-history essays in code.

**15. Never `git commit` or `git push` unless explicitly asked.** Leave the work in the tree.

### How to answer

- Read the actual controller before proposing a change. Do not guess at what the code does.
- Verify your change by running it — a script that calls the controller and prints real
  numbers beats a claim. There is no test suite, so "tested" means you exercised it.
- Report what you did not verify.
- State the blast radius before editing a shared file: which modules and pages it touches.
- If you find a second problem while fixing the first, say so plainly and ask before widening
  the scope. Do not silently fix extra things.

### Before you call a list endpoint done

- [ ] Search box matches **every visible column**, labels and Created By included
- [ ] Wildcards in the search term escaped; `ilike` not `LIKE`
- [ ] Every visible column sorts both ways, with a stable tiebreak
- [ ] `total` is right; last page is neither short nor duplicated
- [ ] Page 1 + 2 + … equals the unpaginated list, each row once, none missing
- [ ] Status filter returns Active, Inactive and All correctly
- [ ] Tab counts respond to search and filters
- [ ] **Every tab on the page**, not only the one that opens first
- [ ] Branch switcher changes the rows; a second tenant's rows never appear
- [ ] Exercised at ~200K rows, not 20
- [ ] Query count stays flat as `per_page` grows
- [ ] No heavy content column in the list payload

## ⬆ COPY TO HERE ⬆

---

## Notes for whoever maintains this file

- Keep it in step with `CLM_LIST_VIEW_STANDARD.md`; that file carries the worked examples and
  the running list of known gaps.
- The numbers quoted (181 ms counts, 56 KB → 5.8 KB, 311 ms request) are real measurements
  taken on 2026-12-19 against ~200K rows per master. Replace them if the code moves on; do not
  invent new ones.
- Reference implementations worth pointing an assistant at:
  `ClmSegmentController::index` (search with label mapping, cached counts),
  `ClmTncController::libraryIndex` (paging that stays backward-compatible),
  `ClmSegmentRuleController::index` (counts instead of a payload blob),
  `ClmClauseController::typesUpdate` (status-only update),
  `Support\MasterVisibility` (tenancy), `Concerns\FiltersClmMasterList` (shared filters).
