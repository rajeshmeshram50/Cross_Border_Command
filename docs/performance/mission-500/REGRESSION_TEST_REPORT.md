# Mission 500 — Regression Test Report

There is no feature test suite in the project (only the Laravel example tests, on SQLite). Regression was therefore checked by **side-by-side comparison**: for each change, the previous version of the class was kept as a copy, both versions were run on the same requests as the same user, and the JSON outputs were compared field by field.

## Comparison results

| Area | What was compared | Cases (real data + 20k) | Differences |
|---|---|---|---|
| Supplier facets | segments, regulatory, countries, states, for many filter combinations | 280 + 8 | **0** |
| Party tab counts | Customer and Consignee counts, incl. parties with no address, several primary addresses, foreign/domestic edge cases, search variants | 770 + 770 | **0** |
| Product / Service search | `orWhereHas` vs `RelatedIn`, many search terms incl. related-master names and codes | 1,530 | **0** |
| vendor-options | origin, search, ids, segment combinations | 105 + 105 | **0** |
| Supplier list API | full JSON of the old controller vs the new one, all tabs, filters, sorts, pages | 630 + 18 | **0** |
| Customer / Consignee list API | committed HEAD vs shared-CTE version, every sort, page, tab and search | 1,470 + 42 | **0** |
| Party facets | LATERAL vs DISTINCT ON | 210 + 6 | **0** (after normalizing tie order — see below) |
| Supplier compliance | live computation (old class) vs stored `vendor_compliance` | 15 + 2,015 suppliers (re-run 2026-12-16) | **0** |

Total ≈ 5,900 compared responses, 0 differences.

**Tie order:** when two facet values have the same name, the old query returned them in an arbitrary order (it depended on the plan). The new queries sort by name and then id, so the order is now stable. With ties normalized, 0 differences. This is a deliberate small behaviour change, not a regression.

## Static checks

| Check | Result |
|---|---|
| `php -l` on all changed PHP files | no errors |
| `npx tsc --noEmit` | no errors in `core-masters` |

## Not tested

| Item | Status |
|---|---|
| Write paths (create / edit / delete / import / export) | NOT TESTED. No write code was changed except that saves now fire the `vendor_compliance` triggers. |
| UI click-through of the five screens | NOT TESTED (no current build). Recommended on dev after deploy: open each list, search, filter, open an edit form, open the Consignee → Customers modal and link/unlink a customer. |
| Export (`SalesPartyBulkController`) | Unchanged path: it calls `PartyListQuery::customers()` / `consignees()` with the default `shareSearch = false`, so the search stays inline as before. Not re-run. |
