# CLM List View Standard

One contract for **every** list view in the CLM masters. It applies to each tab of a page, not
only the first one — a page with three tabs owes three lists that all behave the same way.

Covers: Segment, Authority, QC, KYC, DD, Trade Licence, Segment Rules, Trade Documents,
Agreements, Clause Types, Clause Library, Document Categories, T&C Segment Wise, T&C Global.

---

## 1. The rule

A list view is not finished until it has, **server-side**:

| | Requirement |
|---|---|
| 1 | **Search** — one box, matching every column shown in the table |
| 2 | **Sorting** — every column the table shows, ascending and descending |
| 3 | **Pagination** — `page` + `per_page`, with the true `total` returned |
| 4 | **Status filter** — Active / Inactive / All, where the table has a status |
| 5 | **Tab counts** — the number on each tab pill reflects the filters in force |

"Server-side" is the whole point. Downloading every row and filtering in the browser passes a
demo and fails at volume. These masters now hold 200K+ rows each in testing.

---

## 2. Request parameters

Use these names. They are what the existing controllers already accept; a new spelling means
the shared frontend table has to special-case the page.

```
q           string   search text. `search` is accepted as an alias.
page        int      1-based. Default 1.
per_page    int      page size, capped at 200. ABSENT = return everything (see §6).
status      string   active | inactive. Anything else = no status filter.
sort_by     string   column key. Must be allow-listed, never interpolated.
sort_dir    string   asc | desc. Default desc.
branch_id   int      injected by the Axios interceptor; feeds MasterVisibility.
created_by  int      filter by creator id, where the list shows Created By.
date_from   date     inclusive, on created_at.
date_to     date     inclusive, on created_at.
```

## 3. Response shape

```json
{
  "status": true,
  "data":   [ ...rows for this page... ],
  "count":  10,
  "total":  201028,
  "counts": { "all": 201028, "highly": 80514, "less": 120514 }
}
```

- `count` — rows in **this** response.
- `total` — rows matching the filters across all pages. The pager needs this; without it the
  frontend cannot render "Showing 1–10 of 201028" or know when to disable Next.
- `counts` — per-tab totals for the pills. Present only where the page has tabs.

---

## 4. Search: every column, including the ones that aren't stored

Search must match **what the user can see**, not what the column happens to hold.

**Stored values vs printed labels.** `clm_segments.regulatory_status` holds `highly` / `less`
but the table prints *High Regulatory* / *Low Regulatory*. Typing "low regulatory" must find
the `less` rows. Map the labels and fold them into the same `where` group:

```php
$regHits = array_keys(array_filter(
    ClmSegment::REG_LABELS,
    fn ($label) => stripos($label, $search) !== false,
));
$q->where(function ($w) use ($like, $regHits) {
    $w->where('name', 'ilike', $like)->orWhere('code', 'ilike', $like)
      ->orWhereHas('creator', fn ($c) => $c->where('name', 'ilike', $like));
    if ($regHits) $w->orWhereIn('regulatory_status', $regHits);
});
```

**Created By is a column, so it is searchable.** It lives on `users.name` through the
`creator` relation, not on the master table. `orWhereHas('creator', ...)` or a join — either,
but it must be in there.

**Escape the wildcards.** A user typing `50%` or `a_b` must not turn it into a pattern:

```php
$like = '%' . addcslashes($search, '%_\\') . '%';
```

**Postgres: `ilike`, never `LIKE`.** `LIKE` is case-sensitive here and the search will look
broken for anyone who types lowercase.

**Trim and treat blank as absent.** `?q=` and `?q=%20` are not searches.

### Checklist
Walk the rendered table left to right. Every header is either searchable or has a written
reason not to be. A column the user can read and cannot search is a bug report waiting.

---

## 5. Sorting

- Allow-list the sortable keys and map them to real columns. Never put a request string into
  the SQL — `orderBy($request->input('sort_by'))` is an injection.
- **Always add a stable tiebreak**, normally `->orderBy('id', 'desc')`. Without it Postgres may
  return the same row on two consecutive pages and drop another entirely, because rows with an
  equal sort value have no defined order between queries.
- Default sort is `id desc` — newest first.
- Right-aligned numeric headers sort too; see the `[data-align="right"].dt-sortable` rule in
  `DataTable.css` so the arrow does not push the label off the cell.

---

## 6. Pagination

```php
$perPage = $request->filled('per_page') ? min(200, max(1, (int) $request->input('per_page'))) : null;
$total   = $perPage ? (clone $q)->reorder()->toBase()->count() : null;
$rows    = $perPage ? $q->forPage(max(1, (int) $request->input('page', 1)), $perPage)->get() : $q->get();
```

- **Default page size is 10, decided by the backend.** The frontend may offer 10 / 25 / 50 / 100.
- **`per_page` absent returns everything.** This is deliberate: existing callers and export
  paths were written against the unpaginated response. Keep it until every caller passes
  `per_page`, then make paging the default.
- **Count before you page**, on a clone, with `reorder()` so the ORDER BY does not ride along
  into the aggregate.
- **Never `->get()` then slice in PHP.** That loads 200K rows to show 10.
- Cap `per_page`. Without a cap `?per_page=999999` is a free denial of service.

---

## 7. Per-row work belongs after the page, not before

Usage labels ("in use", "used in Segment Rules"), creator names and other per-row extras run
on the **page**, never on the full set:

```php
$rows  = $q->forPage($page, $perPage)->get();   // 10 rows
$usage = $this->usageLabels($rows);              // work on 10, not 201028
```

Eager-load the relations the table prints — `->with('creator:id,name')` — or the page costs
one query per row.

---

## 8. Tab counts are the expensive part

A `COUNT(*) FILTER (...)` across the whole scope cost **181 ms of a 311 ms request** on
`clm_segments`, and no index helps: the tenancy predicate matches ~100% of rows, so Postgres
is right to seq-scan. Cache it instead.

```php
$countKey = MasterBundleCache::scopeKey('clm:segments:counts', $user, $branchId)
    . ':' . md5($cq->toSql() . '|' . json_encode($cq->getBindings()));
$counts = MasterBundleCache::remember($countKey, now()->addMinutes(5), fn () => [...]);
```

Keying on the count query's own SQL means a changed filter, search or tab misses the cache by
itself — no key list to maintain. Every master write already calls `MasterBundleCache::bump()`,
so the counts are correct the moment a row is added, edited or deleted.

**Counts must respect the filters in force.** If a search is active, the pills show how many
match the search, not how many exist.

---

## 9. Do not ship heavy columns in a list

TipTap/HTML `content`, long `description`, base64 — none of it belongs in a list response. The
table does not print it and the payload pays for it on every page turn.

```php
$row->makeHidden('content')          // single row
$q->select(['id', 'code', 'name'])   // list
```

Send a `has_content` boolean when the table needs to show written vs pending.

---

## 10. Multi-tenancy is not optional

```php
MasterVisibility::applyReadScope($query, $user, $request->integer('branch_id') ?: null);
```

- Every list query, every tab, no exceptions.
- `client_id` comes from `auth()->user()`. Never from the request body.
- Sub-queries that feed a list — usage lookups, duplicate checks, option lists — are scoped
  too. An unscoped usage query marked a global row "in use" because of **another tenant's**
  customer; that is a leak, not just slow.

---

## 11. Schema introspection: cache it

`information_schema.columns` cost **31 ms on every request** on one list. The shape only
changes on migrate:

```php
$map = Cache::remember('clm:segments:usage-columns', now()->addHours(6), fn () => [...]);
```

Run `php artisan cache:clear` after a migration that touches those tables.

---

## 12. Definition of done

Before a list view ticket is moved to Developer Testing:

- [ ] Search box present, and **every visible column** matches — labels and Created By included
- [ ] Wildcard characters in the search term are escaped
- [ ] Every visible column sorts both ways, with a stable tiebreak
- [ ] Pagination works; `total` is right; last page is not short or duplicated
- [ ] Page 1 + page 2 + … equals the unpaginated list, each row exactly once, none missing
- [ ] Status filter returns Active, Inactive and All correctly
- [ ] Tab counts respond to search and filters
- [ ] **Every tab on the page** does all of the above, not just the one that opens first
- [ ] Branch switcher changes the rows
- [ ] A second tenant's rows never appear
- [ ] Verified at volume, not on 20 rows — 200K is the bar
- [ ] No N+1: query count is flat as `per_page` grows
- [ ] No heavy content column in the list payload

---

## 13. Reference implementations

| Concern | Where to copy from |
|---|---|
| Search with label mapping + escaping | `ClmSegmentController::index` |
| Cached tab counts | `ClmSegmentController::index` |
| Status-only update, skipping the duplicate check | `ClmClauseController::typesUpdate` |
| Paging that stays backward-compatible | `ClmTncController::libraryIndex` |
| Shared status / created-by / date filters | `Concerns\FiltersClmMasterList` |
| Tenancy scope | `Support\MasterVisibility::applyReadScope` |
| Creator relation | `Models\Concerns\HasClmCreator` |

---

## 14. Known gaps

Open at the time of writing, each with a story under CS-3380:

- Created By not searchable: Authority (CS-3398), KYC (CS-3412), DD (CS-3419),
  Trade Licence (CS-3426), Clauses (CS-3499)
- QC parameters not searchable (CS-3405)
- `tab=high` on Segment returns `less: 0` in `counts` — the tab filter is applied before the
  count aggregate, so the other pill reads zero while that tab is open
- T&C Segment Wise accepts any free-text category; 31 categories in `clm_tnc_library` are not
  in the Document Categories master, so a master check cannot be enforced until they are
  reconciled
- `libraryUpdate` / `libraryDestroy` do not filter by `scope`, so a Global row can be edited
  or deleted through the Segment Wise endpoint
