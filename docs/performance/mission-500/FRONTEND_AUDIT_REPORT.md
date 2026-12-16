# Mission 500 — Frontend Audit Report

Scope: React/TypeScript screens for Product, Customer, Consignee, Service and Supplier (`resources/js/pages/...`).
Method: static code review of the effects, fetch calls and caches. **No browser timing was measured** (see "Not tested").

## General observations

| Check | Result |
|---|---|
| React StrictMode (double effects in dev) | Not used. Effects fire once. |
| List search debounce | 300 ms on all five lists. |
| Stale responses | Customer, Consignee, Supplier lists drop stale responses but don't abort them. Product and Service lists use `AbortController`. |
| API calls when a list screen opens | ≤2 for each list (list + bundle/filter only when the drawer or form opens). |
| Payload | All list pages are ≤40 KB raw, ≤3 KB gzip. Customer master-bundle is 84.6 KB raw / 34 KB gzip (under 100 KB). |

## Findings

| # | File | Finding | Impact | Status |
|---|---|---|---|---|
| F1 | `consignee/ConsigneeCustomersModal.tsx` | Loaded every customer (`/customers?tab=all`, no paging) to show the linked list and the picker. It runs out of memory at 20k customers. | Modal unusable at scale | **FIXED**: linked customers fetched by ids (chunks of 200); picker searches on the server (300 ms debounce, 50 per page); the count comes from the server. |
| F2 | `customer/customerBundleCache.ts` | The idle warm-up, the filter drawer and AddCustomerModal could request `/customers/master-bundle` at the same time. | Up to 3 identical calls | **FIXED**: in-flight de-duplication per cache key. |
| F3 | `usePartyList.ts:83` | When a client-only filter is set (State, Compliant, Links, split Since) the list fetches `/customers` or `/consignees` without `per_page`: twice in parallel, again per drawer draft count, and on every page change. | Unbounded payload at scale | PENDING: needs those filters moved to the server. |
| F4 | `ServiceManagement.tsx:200-208` | Multi-subtype filter loops `per_page=200` pages, up to 50 pages, one after another. | Up to 50 sequential calls | PENDING: send all subtypes in one request. |
| F5 | `serviceApi.ts:264-270` | Supplier pool for Service loads up to 50 sequential pages. | Same as F4 | PENDING |
| F6 | `Vendors.tsx:795`, `AddVendorModal.tsx:633` | Both can load the vendor master-bundle. | Possible duplicate call | PENDING: same in-flight de-dup as F2. |
| F7 | `Products.tsx:358` | Product bundle loaded on mount instead of on first form open. | Screen still ≤2 calls; minor | PENDING (low) |
| F8 | `usePartyList.ts:134-149`, `Vendors.tsx:334-342` | Filter options refetched on every drawer open. | 1 extra call per open | PENDING: cache per session with a short TTL. |
| F9 | `useRuledSegments.ts:16` | `/clm/segment-rules` uncached; fetched on every Add/Edit open. | 1 extra call per open | PENDING |
| F10 | Edit flows | Waterfalls: product detail → vendor-options; consignee detail → customers-by-ids; supplier detail → service-mappings / segment docs / states. | 2–3 sequential calls on edit | PENDING: start these in parallel or embed in detail. |
| F11 | Party and supplier lists | No `AbortController`. | Wasted requests while typing | PENDING |
| F12 | `Vendors.tsx:696,767` vs `:858` | `/vendors` list loads before the permission check. | One wasted call (server still returns 403) | PENDING |
| F13 | `productBundleCache.ts:1`, `vendorBundleCache.ts:6` | Bundle caches are not keyed per user/branch. A user switching branch in the same tab could see the previous branch's masters until reload. | Correctness risk, not a leak across users (cache is in memory per tab) | PENDING: key the cache like `customerBundleCache.ts` does. |
| F14 | `AddNewLeadModal.tsx:136`, `SalesMatrixDetail.tsx:217` | Still call unbounded `/customers?tab=all`. | Out of memory at 20k customers | OUT OF SCOPE (Sales). Listed in PENDING_ISSUES. |

## Not tested

| Item | Reason |
|---|---|
| Screen usable time (click → usable) | `public/build` is stale and the SPA expects the web root; local Apache has no OPcache, so any browser number would be dominated by ~0.8–2 s boot. NOT TESTED. |
| React render time | Needs the React Profiler in a running build. NOT TESTED. |

Type check after the changes: `npx tsc --noEmit` shows no errors in `core-masters`.
