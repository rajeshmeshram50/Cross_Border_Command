# Performance Report — Sales › Quotation & PI screen (sample module)

**Screen analysed:** Sales › Opportunity Pipeline › Quotation / PI list (`resources/js/pages/sales/opportunity-pipeline/SalesQPI.tsx`)
**Backend:** `ProformaInvoiceController@index`, `QuotationController@index`, `ClmSignatureController@index`
**Date:** 2026-12-05

> **Evidence status.** This report comes from reading the code. The local environment could not run the app because `vendor/` is missing (only `vendor_broken_backup/` exists), so **no millisecond figure below has been measured yet**. Every timing is an **estimate**, labelled as one. Section 6 explains how to replace each estimate with a measured number using tools the app already has.

---

## 1. Where the loading time goes (one click → screen ready)

What happens on open: the page fires **4 API calls in parallel**. When the two signature calls finish, it fires **2 more calls with `sync=1`**, and each of those calls **Zoho Sign** (a third-party service) before it replies.

| Layer | What happens | Estimated time (prod) | Basis |
|---|---|---|---|
| Network (browser → server) | 6 HTTPS requests, TLS reused | 30–80 ms per round trip | Typical India → Azure |
| Framework boot | Laravel boots once per request | 20–40 ms with OPcache and config/route cache; **100–300 ms without** | `perfcheck.php` checks this; prod status not confirmed |
| Middleware (`auth:sanctum`, `user.active`, `tenant`, profiler, gzip) | Token lookup, user, client, branch, tenant; token `last_used_at` **write** on every call | 4–6 queries ≈ 15–40 ms | `EnsureUserActive.php`, Sanctum |
| Controller DB work — PI list | `COUNT(*)` + main select + 9 eager loads + 4 employee/manager loads ≈ **15 queries** | 40–120 ms | `ProformaInvoiceController.php:28-90` |
| Controller DB work — Quotation list | Same pattern ≈ 15 queries | 40–120 ms | |
| Serialising JSON | **200 rows × all columns (`*`)** + nested relations, for both lists | 30–100 ms per list | `per_page: 200` in `SalesQPI.tsx:484, 522` |
| Download | Estimated 200–600 KB per list before gzip | 20–150 ms | |
| **Third party — Zoho Sign sync** | `sync=1` → `getRequestsBatch()` to Zoho on **every screen open**, ×2 | **400–1,500 ms** | `ClmSignatureController.php` (index, `sync` branch) |
| Frontend render | Map and render about 400 rows across 2 tables; status chips re-render after the signature map arrives | 50–150 ms | |

**Estimated time until the lists show:** about **300–700 ms**.
**Estimated time until signature statuses are correct:** about **1.0–2.5 s**. Zoho Sign is the largest single cost.

---

## 2. Calls and queries for one click

| # | Call | Order | Est. queries | Problem |
|---|---|---|---|---|
| 1 | `GET /sales/quotations?per_page=200` | parallel | ~20 | 200 rows loaded and paged in the browser |
| 2 | `GET /sales/proforma-invoices?per_page=200` | parallel | ~20 | same |
| 3 | `GET /clm/signature-requests?document_type=quotation&sync=0` | parallel | ~6 | — |
| 4 | `GET /clm/signature-requests?document_type=proforma_invoice&sync=0` | parallel | ~6 | — |
| 5 | **same as #3 with `sync=1`** | **waits for 3–4** | ~6 + Zoho call | **Repeats #3** and calls a third-party API in the user's request |
| 6 | **same as #4 with `sync=1`** | **waits for 3–4** | ~6 + Zoho call | **Repeats #4** |

**Total:** 6 API calls, about **65–75 database queries**, and 2 third-party calls. Four modules are involved: Sales, CLM/Signature, HR (Employee → reporting manager), and Shipment.

**What is good already:** relations are eager-loaded, so the screen has **no N+1 query problem**. The reporting-manager lookup is batched into one query (`whereIn`), not run once per row.

**Repeated or unnecessary work:**
- The **auth, client and branch checks run 6 times**, once per call. The token `last_used_at` is **written** to the DB 6 times.
- The signature list is **fetched twice** (once with `sync=0`, once with `sync=1`).
- `paginate()` runs an **exact `COUNT(*)`** on every load.
- 200 rows per list are sent although the user sees about 25.
- Values derived from other modules (reporting manager name, `victory_reached`, shipment code and date, `can_modify`) are **recalculated on every request**.

---

## 3. Why the data is calculated at click time instead of kept ready

| Calculated at click | Why it is not stored today (technical constraint) |
|---|---|
| Zoho Sign status | Zoho Sign is **polled** when the screen opens. No webhook updates our table when a document is signed. |
| Sales manager's reporting manager | It lives in HR (`employees`) and can change at any time. Nothing pushes that change to sales documents. |
| `victory_reached` and shipment code/date | They come from `leads` and `shipment_orders`. No event updates the PI row when those change. |
| `can_modify` | It depends on the viewing user's branch. It is per user, so it cannot be stored per row. It is a cheap in-memory check, so this one is acceptable. |
| Totals and counts | `COUNT(*)` runs each time. Nothing keeps a running count. |

**Platform constraints:** cache, sessions and queue all use the **database** (`CACHE_STORE=database`, `SESSION_DRIVER=database`, `QUEUE_CONNECTION=database`). No Redis is configured, so "precomputed and ready" data would still mean a DB round trip. There is **no event or read-model layer**: modules read each other's tables directly when a request comes in.

Customer and consignee names *are* already copied onto the PI row (`customer_name`, `consignee_name`). The same pattern can extend to the fields above.

---

## 4. Growth from 1,000 to 10 million rows

**Indexes on `proforma_invoices` today:** `(client_id, code)` unique, `(client_id, status)`, `(client_id, pi_type)`, `(client_id, customer_id)`, `(client_id, opp_id)`, `(client_id, source_quotation_id)`, `branch_id`, and `bank_account_id`.

| Query pattern | At 10M rows today | Fix |
|---|---|---|
| Default list: `client_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT n` | A `<>` condition cannot use `(client_id, status)` to narrow results. Postgres scans every client row, then sorts. **Slows as data grows.** | Partial index `(client_id, id DESC) WHERE status <> 'cancelled'` |
| Branch-pinned users: add `branch_id = ?` | Only a single-column index exists | `(client_id, branch_id, id DESC)` |
| Date range on `created_at` | **No index** | `(client_id, created_at)` |
| Search: `ilike '%x%'` on 6 columns | **Full table scan** at any size | `pg_trgm` GIN indexes on `code`, `customer_name`, `consignee_name`, `opp_code`, `bt_id` |
| `paginate()` → `COUNT(*)` | Counts every matching row on every load | Use `simplePaginate` or keyset paging, and show "about N" from cached counts |
| `per_page=200` with paging in the browser | Payload grows with the data | Page on the server (25 rows) with a keyset cursor (`id < last_id`) |
| Very large tenants | — | Archive cancelled and old rows. Consider partitioning by `client_id` or by year above about 50M rows. |

**Query plans and load tests: there are none yet.** No `EXPLAIN ANALYZE` output or load-test results exist for this screen at 10M rows. Section 6 lists the steps to produce them.

---

## 5. Changes needed to reach 500 ms on every standard screen

| Priority | Change | Expected effect (estimate) | Risk to accuracy, security or stability |
|---|---|---|---|
| P0 | Confirm on prod: `APP_DEBUG=false`, OPcache on, `config:cache`, `route:cache`, `event:cache` (check with `perfcheck.php`) | −100 to −300 ms per call if any is missing | None |
| P0 | **Remove `sync=1` from screen open.** Use the Zoho Sign **webhook**, plus a scheduled sync job as a fallback. The screen reads only our table. | −400 to −1,500 ms | Status could lag by seconds; the webhook keeps it close to real time |
| P0 | Lists page on the server (25 rows) and select only the columns the grid shows | −50 to −200 ms; payload about 8× smaller | None |
| P1 | Move cache, sessions and queue to **Redis** | −5 to −20 ms per cache read; frees the DB | Needs a Redis service on Azure |
| P1 | Cache the active/permission check in `EnsureUserActive` for 60 s. Throttle token `last_used_at` writes to once a minute. | −10 to −30 ms per call; 6× fewer writes | A deactivated user keeps access for up to 60 s. Clear the cache on deactivation to close that gap. |
| P1 | Add the indexes from Section 4 (partial, composite, trigram) | Keeps list and search time flat as data grows | Writes slightly slower; build indexes `CONCURRENTLY` |
| P2 | Store derived fields on the document row (reporting manager name, shipment code/date, victory flag). Update them through model events or queued listeners when the source changes. | Fewer joins; simpler queries | Must be kept in sync. Add a nightly reconcile job. |
| P2 | One **screen-bundle endpoint** for Quotation + PI + signature map | 6 calls → 1; one auth pass | None |
| P2 | Replace exact `COUNT(*)` with keyset paging and an approximate total | Flat time at 10M rows | Total shown as approximate |

**Target budget per standard list screen:** network 60 + boot 30 + middleware 15 + queries 60 + JSON 20 + transfer 30 + render 80 ≈ **300 ms**, which leaves margin under 500 ms.

### Proof required before calling this done (acceptance criteria)
1. **Measured before and after**, using the `X-Profile: 1` header (`ProfileRequest` middleware). Record total ms, DB ms, query count and peak memory for each endpoint, on prod-like infrastructure.
2. **`EXPLAIN (ANALYZE, BUFFERS)`** for each list query on a dataset seeded to **10M rows**. Every plan must show an Index Scan or Index Only Scan. No Seq Scan, no Sort on the big table.
3. **Load test** (k6, or Dev Tools › Load Testing) at 50 and 200 concurrent users. Pass at **p95 < 500 ms** and error rate < 0.1%.
4. **Accuracy:** for a sample of 1,000 documents, the API output before and after must match field by field. For stored derived fields, the nightly reconcile job must report 0 differences.
5. **Security:** the tenant and branch scope tests (`applyScope` / `assertScope`) still pass. Cached permission checks are cleared when a user is deactivated.

---

## 6. How to replace the estimates with measured numbers (about 1 hour)

1. Restore `vendor/` (`composer install`) and pause Telescope (`php artisan telescope:pause`).
2. Run `php artisan tinker --execute="require base_path('perfcheck.php');"` on **prod** to get the environment, OPcache status and DB round-trip time.
3. Open the screen with the browser DevTools Network tab. Send `X-Profile: 1` to get the server and DB time for each call. Measure the Zoho Sign time from the `sync=1` calls.
4. Seed 10M rows into a copy of `proforma_invoices` with `generate_series`, run `EXPLAIN ANALYZE` on the queries in Section 4, then add the indexes and run it again.
5. Run k6 against staging and record p50, p95 and p99.
