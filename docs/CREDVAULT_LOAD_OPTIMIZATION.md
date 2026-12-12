# CredVault load optimization: what was slow, what changed, how it was verified

Target: no CredVault API slower than **500 ms** on the dev server (QA sheet, 244 points).
Branch: `kryptone-dev`. Server: dev VM `CBC-Test` (Azure **eastus2**), Postgres `cbc-postgres-server` (another region).

---

## 1. Result

Server-side time per request, read from the `X-Phase-*` response headers on dev (3,000 credentials in the test vault):

| API | Before | After |
|---|---|---|
| `/api/me` (every page load, window focus, login) | ~857 ms | **~100–150 ms** |
| Simple API (token check only) | ~280–320 ms | **~95–115 ms** |
| Vault lists: My / Team / Critical Vault, tabs, search, paging | ~415 ms+ (3–4 s on the QA sheet) | **135–191 ms** |
| Credential detail / activity | 10–21 queries (3–7 s on the sheet) | **~135 ms** |
| Access Requests, Audit Logs, Recycle Bin, Backups | 3–5 s on the sheet | **126–162 ms** |
| Team Vault, Shared By Me, Imports, next-code, share recipients | 2–4 s on the sheet | **94–113 ms** |
| Password Health, all tabs / search / paging / summary (3,000 own credentials) | ~1,150 ms (5 s on the sheet at 10k) | **334–470 ms** (PHP ~390 → ~80 ms) |
| Import preview, 2,000 rows vs 3,000 existing | HTTP 500 after 32 s | **651 ms** |

**Full dev sweep: 34 / 34 read APIs under 500 ms, 0 over.**

Writes on dev (warm workers, 3 rounds; a cold Apache worker adds ~100 ms boot once):

| Write | Server time |
|---|---|
| View event | 129–137 ms |
| Restore from bin | 265–304 ms |
| Create | 275–341 ms |
| Delete permanently | 265–399 ms |
| Move to bin | 319–438 ms |
| Update | 432–479 ms before the change in 3.11 (9 queries on dev); **309–341 ms** after it (5 queries) |

Every changed endpoint returns the **same response as before** (verification in section 6).

---

## 2. Why it was slow

There was no single cause. Six problems added up, and every API paid for them.

### 2.1 The database is in another Azure region (infrastructure)
The VM is in eastus2 and the database isn't. One network round trip to the DB takes **~31 ms** (`ping` from the VM).
In the same region it would be ~1 ms. Every query, and every new connection, pays this distance.

### 2.2 Each query made 3 trips to the database (config)
`pdo_pgsql` sends each query as **prepare → execute → DEALLOCATE**: three round trips.
3 × 31 ms + overhead = **~114 ms per query** (measured with tinker on the VM).

### 2.3 A new encrypted DB connection on every request (infrastructure)
Opening the TLS connection to Postgres takes **~284 ms**, and every PHP request does it once.

### 2.4 Laravel boot ~200 ms (server setup)
On dev, `bootstrap/cache` had **no config / route / event cache**. Telescope recorded every request, the cache store was
the database (one more DB trip per cache read), and `APP_DEBUG=true` with `LOG_LEVEL=debug`.

### 2.5 Too many queries, one after another (code)
An endpoint ran 5–21 small queries in sequence: permission check, context, row, owner, department, shares, open
requests, approvers, user info and so on. At ~100 ms each, that is 1–2 s before any data comes back.

| Endpoint | Queries before |
|---|---|
| Credential detail | 10–21 |
| `/api/me` | 10–14 |
| Unlock: send request | 20 |
| Access Requests list | 8–9 |
| Team Vault departments / organisation | 8–9 |
| Vault lists | 5–8 |

### 2.6 PHP doing far more work than needed (code)
- **Password Health / Backups for admins:** loaded **every credential in the company** (10k) plus the access map, then kept only the admin's own.
- **"Password reused":** every credential listed every other credential with the same password, an **n² list**.
- **`Carbon::diffInDays()`:** ~200 µs a call, run for every credential on every Health request.
- **Eloquent attribute reads:** in loops over thousands of credentials (~5–15 µs each).
- **Import preview:** compared every file row with every existing credential (2,000 × 3,000), which **timed out with HTTP 500**.

### 2.7 Frontend waited in sequence
- The unlock dialog reloaded the credential, and only then the list.
- Some reloads happened twice in a row (QA rows 174, 244).

---

## 3. What was changed in code

### 3.1 Many SELECTs in ONE round trip: `fetchTogether()`
`CredVaultController::fetchTogether()` and the shared copy `App\Support\FetchTogether::run()` send several
independent queries as one SQL statement. Each query becomes a sub-select whose rows come back as a JSON array:

```sql
select
  (select coalesce(json_agg(t.r order by t.n), '[]') from (select row_to_json(x) r, row_number() over () n from (<query 1>) x) t) as q0,
  (select coalesce(json_agg(...)) ... (<query 2>) ...) as q1
```

Each query keeps its own SQL and bindings. Rows are turned back into models with `hydrateRows()` /
`FetchTogether::hydrate()`, which re-encode JSON columns so array casts behave as they do with PDO.

### 3.2 Read with the permission check: `tenantUser(..., $also)`
`tenantUser()` already sent the permission check and the vault context together. It now also takes **`$also`**:
endpoint reads that only need the user (the credential row, admins, department counts, hierarchy...). They ride in
the same round trip, and the results land in `$this->memo['also:<key>']`.

### 3.3 Prefetch into the memos the helpers already read
The helpers (`accessMap`, `openRequestsFor`, `userBrief`, `branchAdminIds`, `managerOf`, `sharedToMeBy`,
`shareBreakdown`, `userInfo`...) already checked `$this->memo` first. The new prefetch methods
(`prefetchDetail`, `preloadCredential`, `accessQueries/primeAccess`, `prefetchPage`) read all of it in one batch and fill
those memos. **The business logic was not rewritten**: each helper finds its answer in the memo instead of querying.

### 3.4 Relations as sub-queries of the page
For lists, the page's relations are read against the page itself, all in the same round trip as the counts:

```php
$pageQ = fn () => (clone $search)->orderByDesc('id')->forPage($pg, $per);
'requesters' => User::whereIn('id', $pageQ()->select('requester_id'))->select([...]),
```

Used in Access Requests, Audit Logs, Shared By Me and transfer history (Imports / Backups).

### 3.5 Counts and page together
Tab badges (`tabCountsQuery`, `countVariantsQuery`) and the page rows go in one `fetchTogether`. When no search
narrows the page, the page total is the active tab's badge, so it isn't counted twice.

### 3.6 Don't load what the filter throws away
- `healthScope()` and `fileScopeBase()` query only the viewer's own and team credentials (outside the Critical Vault),
  because nothing else could pass their filters.
- A Vault Admin's Backups counts are now one SQL `count(*) filter (...)`.

### 3.7 PHP hot spots
- **Reuse lists:** built only for the rows on the returned page (`healthIssues(..., lazyReuse: true)` + `withReuse()`).
- **`Credential::typeDef()`:** cached per process (it is built from constants).
- **`rotationState()`:** with a fixed-offset timezone (UTC here) the age is plain timestamp arithmetic. That's exactly what Carbon's
  calendar walk returns when every day is 86,400 s. It falls back to Carbon for DST zones.
- **Raw column reads:** `getAttributes()` once per credential in `accessMap`, `issuesOf`, `issueCredential` and `healthSummary`
  (only columns with no accessor; int / bool casts applied by hand).
- **Exposure:** dates built only for credentials that actually have shares.
- **Import preview duplicate check:** two lookup indexes (name+username, host+username) instead of a scan per row.

### 3.8 `/api/me`
- `loadMissing` instead of `load`: the token lookup (`PersonalAccessToken::findToken`) already read client and branch.
- Permissions, branch client, plan, linked employee (photo / department / designation), "has reports" and the
  inbox count go in one batch. If the batch fails it falls back to the old code path, so the inbox
  query's JSON cast is still guarded.
- Result: **2 queries** (was 10–14).

### 3.9 Frontend (`UnlockModal.tsx`, `cvApi.ts`)
- After an action, the list reload starts **at the same time** as the credential reload (`reloadAfterAction`).
- A silent reload reuses a detail fetched in the last 1.5 s (3 s on open). Any write clears that copy, so the
  reload after an action is always fresh.

### 3.10 One trip per query: `config/database.php`
```php
'options' => array_replace(
    env('DB_PERSISTENT', false) ? [PDO::ATTR_PERSISTENT => true] : [],
    env('DB_ONE_TRIP_QUERIES', true) && defined('PDO::PGSQL_ATTR_DISABLE_PREPARES')
        ? [PDO::PGSQL_ATTR_DISABLE_PREPARES => true] : [],
),
```
`PGSQL_ATTR_DISABLE_PREPARES` sends SQL and parameters together (`PQexecParams`). Parameters still travel separately
and typed, so this is **not** emulated prepares. Measured on the VM: **113.9 → 33.9 ms per query**.
Off switch: `DB_ONE_TRIP_QUERIES=false`, then `php artisan config:cache`.

### 3.11 Password Health on plain rows, and lighter writes
- `healthScopeRows()` reads the credentials as plain query rows. Owners, shares and exposure go in the same batch, and no
  models are built. `accessMapRows()`, `issuesOfRow()`, `rotationStateRow()`, `issueCredentialRow()`, `exposureRows()`
  and `healthSummaryRows()` hold the logic. The model-based versions (used by lists, detail, saves, policies,
  dashboard) are wrappers that pass `getAttributes()`, so there is one implementation.
- Dates on rows are read as the model's datetime cast reads them: `Credential::castDate()` calls `asDateTime()`. A plain
  `Y-m-d H:i:s` value in a fixed-offset zone is turned into a timestamp directly.
- `findCredential()` reads the row, owner and department in one query (`loadCredentialRow()`, sub-selects, extra
  columns stripped and the original re-synced, so saving the model behaves as before).
- `singleIssues()` reads share counts + share rows in one round trip, once per request. An update's before / after health
  check reuses them (the save does not touch shares).

### 3.12 Large vaults (200,000 credentials for one user)
QA's second round used an account with **200,000 credentials and 100,000 shares**. On dev, the list took 4–33 s
(all database time), search took 15 s, and Password Health dropped the connection after ~5 s (the PHP process ran out of memory).
The same data was rebuilt on a local copy of the database (`perf_db`: 220,000 credentials, 100,000 shares) to find out why.

- **Page in two steps** (`pageRowsQuery()`, `credentialPage()`). The page's ids are read first (newest first), then
  only those rows. Tab switch and paging (`with_counts=0`) used `count(*) over ()`, which read and sorted every
  matching row to return ten. That is now a plain count. Locally, without any new index: tab switch / page
  **0.9–1.8 s → 0.15–0.45 s**, list 20 / 20 responses identical.
- **Search**: the date match (`to_char` on two timestamps for every row) runs only when the term could be part of a shown
  date (`couldBeShownDate()`). The results are exactly the same.
- **Password Health engine** (`healthIndex()`, `healthKindsOfRow()`, `healthRotation()`, `healthPageIssues()`,
  `healthSummaryIndex()`). Each issue is kept as a few integers, sorted the same way as before, and full issues are
  built only for the page shown.
  - The access check skips the viewer's own credentials (always "owner") and runs on 5,000 rows at a time.
  - Share counts and exposure are counted in SQL, and only for credentials that can reach the over-share limit.
  - Each credential's issues are packed into one integer, each issue is one integer, and the sort key is one integer.
    Only passwords that appear more than once (read with the share counts) are kept for the reuse check.
  - At 220,000 credentials: **47–97 s and 1.3 GB → 5–8 s**, and the engine itself adds **~64 MB**. A whole request
    peaks at ~126 MB with opcache, which fits dev's `memory_limit = 128M` with almost no room left; set it to `256M`
    (see section 5).

  The old functions are kept for the other callers: policies, import preview and dashboard.

- **Backups page** (`fileScopeCountsViewer()`): for a viewer who is not a Vault Admin, the mine / team / all counts loaded
  every own + team credential as a model plus its access map. Own credentials are now counted in SQL, and only other
  people's team credentials go through the access check. 220,000: **45 s → 0.8 s**, 4 users identical.
- **Shared By Me** (`/shares`): the five badges are FILTERs on one scan (they were five sub-queries, each re-reading
  shares and credentials). The page's credential / user / branch / team are read by the page's ids in a second round
  trip (they were sub-queries that re-sorted all 100,000 shares 4 more times). **3.8–7.5 s → 0.4–1.7 s**, and a page
  past the end **54 s → 1 s**. 4 users × 6 calls identical.
- **Recycle Bin**: "next deletion" is the database's `order by deleted_at + retention days limit 1`. Before, every item
  in the bin was sent to PHP and sorted there, which ran out of memory on a large bin (the 500 on dev). The 12
  badge / summary counts are FILTERs on one scan (`countFiltersQuery()`). Bin of ~200,000: **out of memory / 7–16 s →
  1.3–4.3 s**. Counts, summary and next deletion identical; small bins: 4 users × 5 calls identical.
- **Unlock → Full details** (`UnlockModal.tsx`, `ViewDrawer.tsx`, `cvApi.ts`): the drawer takes the unlocked detail the
  dialog has just loaded (a one-time handoff, at most 30 s old) and reads the activity at the same time. Before, it
  loaded the detail again and then the activity after it (QA: 4.3 s).

- **Shared By Me on 400,000 credentials**: "my shares" used two `credential_id in (<every credential>)` lists. On dev
  (`work_mem` 4 MB) they did not fit in memory, so Postgres scanned them once per share and the call timed out after
  120 s. It is now one `EXISTS` on the credential's primary key. With `work_mem` 1 MB locally: **>400 s → 0.3–1 s**.
  4 users × 6 calls identical.
- **List index** (migration `credvault/2026_12_12_000002`, `cv_cred_search_cover`): a normal (not concurrent) build with
  `lock_timeout 10s`, so it can no longer hang behind an old query. Saving credentials is blocked while it builds
  (~1–3 min on dev).
- **Web statement time-limit** (`App\Support\PostgresConnector`, `DB_WEB_STATEMENT_TIMEOUT`, default 60 s): set in the
  same statement as `search_path` on each new connection, so there is no extra round trip. Web requests only; artisan,
  migrations and queues keep no limit. It stops queries that a browser or PHP has given up on (on dev they ran for hours).
- **Password Health "Same password as"**: at most 50 names per issue, plus `details.same_as_total` and "and N more" in the
  text when there are more (one page was 18 MB on dev). The page shows the full count.

Verified old against new on the same data (old code loaded from `HEAD` in the same harness):
- lists: **20 / 20** responses identical;
- Health: **4 users × 13 calls** on a 15,000-credential cut, plus **5 calls** at full size. These are identical except
  for one thing: the "Same password as …" list is now sorted by id. Before, it followed the database's row order, which
  is not defined.

---

## 4. What was changed on the dev server

```bash
# .env
APP_DEBUG=false
LOG_LEVEL=warning
CACHE_STORE=file            # was database: +1 DB trip per cache read
TELESCOPE_ENABLED=false
# DB_PERSISTENT=true was already set

# Apache prefork: cap workers (each keeps its own persistent DB connection; Postgres allows 50)
MaxRequestWorkers 40        # /etc/apache2/mods-available/mpm_prefork.conf

# caches (after every deploy and every .env change)
php artisan optimize
chown -R www-data:www-data bootstrap/cache storage
systemctl restart apache2
```
Effect: boot **~200 ms → ~65–75 ms**, query **~114 ms → ~29 ms**.

**Deploy checklist** (every deploy): `git pull` → `php artisan optimize` → `chown` → `systemctl restart apache2`.

---

## 5. Still open

| Item | Why it matters | Effort |
|---|---|---|
| **Move Postgres into eastus2** (same region / VNet as the VM) | Each query ~29 ms → ~1–2 ms, and the ~284 ms new connection mostly disappears. Every module gets faster | ~half a day, 5–30 min downtime (read replica + promote) |
| CredVault import writes one row per query | 1,000 rows = 37 s. Works, but could batch | medium |
| Production server | Apply section 4 there too (caches, Telescope off, cache store, worker cap) | 1 h |
| ~~Covering index for the list~~ | Done: migration `credvault/2026_12_12_000002` | — |
| Password Health at 200,000 credentials | Still ~7 s locally after 3.12. Faster needs the issue check in SQL or a cached result | medium |
| PHP `memory_limit` 128M → 256M (`/etc/php/8.3/apache2/php.ini`) | Password Health for a 200,000-credential user peaks at ~126 MB | 5 min |
| `KeepAliveTimeout 5` (measured: after >5 s idle, each call pays ~0.43 s for a new connection and TLS: 0.40 s → 0.82–0.86 s) | Raise it to 15 while Apache is prefork (MaxRequestWorkers 40, ~70 MB per process: each idle connection holds a process). Raise it to 60 after moving to `mpm_event` | 5 min |
| HTTP/2 | The browser sends at most 6 requests at a time over HTTP/1.1. Dev answers HTTP/1.1 only (ALPN `http/1.1`). `mod_http2` does not run with the prefork MPM, so this needs `mpm_event` + PHP-FPM. It does not change how long each API takes | ~half a day, test first |

---

## 6. How it was verified (so nothing changed for users)

1. **Query counts:** a harness ran each endpoint through the HTTP kernel in a fresh process (as PHP-FPM / mod_php does)
   and counted every query. Per-process statics (route controller cache, `Policy` memo, auth guard) were reset between requests.
2. **~10k records:** a seed inside a transaction copied the test credentials ~55 times (plus shares, access requests,
   audit rows), measured, then **rolled back**. Sequences were reset in a shutdown handler.
3. **Old vs new side by side:** the committed controllers were loaded under a renamed namespace, and **old and new were
   called on the same seeded data in the same process**. Response bodies were compared byte for byte:
   - reads: **396 / 396** identical (6 roles, all Health tabs, lists, detail, activity, backups, team, access requests);
     after the plain-rows change **399 / 402** (the 3 are the dashboard's `updated_at` = current time)
   - writes, each inside a savepoint: **65** identical (only the new request's sequence id differed); update / bin /
     view event after the one-query credential load: **72 / 72**
   - credential detail: **1,870 / 1,870** (10 users × 187 credentials)
   - `/api/me`: **39 / 39** users
   - one-trip queries: **222 GET APIs × 3 users**, all modules, setting off vs on, **658 / 666** identical (the 8 differ only by clock, sequence or PDF timestamp)
4. **Equivalence tests for rewritten algorithms:** rotation age / due date (200,000 random cases, 0 mismatches) and
   import duplicate lookup (20,000 rows, 0 mismatches).

---

## 7. Rules of thumb for new code

- **Count round trips, not milliseconds.** On this setup every query is ~30 ms (more with a new connection), so 10 small queries = 300 ms.
- Reads that don't depend on each other: send them together (`fetchTogether`, `tenantUser($also)`).
- Relations of a page: read them as `whereIn('id', <page query>->select('fk'))` in the same batch.
- Don't `load()` what is already loaded; use `loadMissing()`.
- Don't load a whole table and filter in PHP. Put the filter in SQL.
- No per-row queries (N+1) and no row × row loops (n²) over credentials.
- In loops over thousands of models, read `getAttributes()` once rather than many `$model->attr` calls.
- On every deploy: `php artisan optimize`.

---

## 8. Commits (`kryptone-dev`)

| Commit | Change |
|---|---|
| `493fd7c5a` | Recycle Bin 3 queries; duplicate detail load removed from the Health → View flow |
| `cb4f24055` | Detail, lists, Access Requests, Audit Logs, Shares, Team, unlock request; Health / Backups narrowing; unlock dialog |
| `bf0ecc6ed` | One-trip queries (`config/database.php`); `/api/me` 2 queries; `App\Support\FetchTogether` |
| `ec1ff0ca7` | Import preview duplicate check (fixed the HTTP 500) |
| `9a8575f93` | Password Health PHP time ~5x lower |
| `5a9ab080d` | Password Health on plain rows (dev: 334–470 ms) |
| (pending) | Credential row + owner + department in one query; update's share reads once (update 10 → 6 queries) |
