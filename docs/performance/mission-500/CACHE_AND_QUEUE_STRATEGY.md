# Mission 500 — Cache and Queue Strategy

## Current caches

| Cache | Where | Key | Invalidation | Notes |
|---|---|---|---|---|
| Master bundles (Customer, Consignee, Product, Service, Supplier) | `MasterBundleCache`, store from `config('cache.master_bundle')` (default store = database) | `<base>:user:<id>:v<version>` or `<base>:scope:<client, user type, branch>:v<version>` | Global version bump (`MasterBundleCache::bump()`) when a master changes | 2 cache reads per request (version + bundle). By design. Setting `cache.master_bundle` to a Redis or file store moves these reads off PostgreSQL without touching the rest of the cache. |
| Supplier compliance | `vendor_compliance` table | (client_id, vendor_id) | Deferred database triggers on every source table; `valid_until` for expiring documents | New in this pass. Never served stale, even for writes outside Eloquent. |
| Unread notification count | `AttachUnreadCount` middleware | per user | TTL | Unchanged. |
| Customer master-bundle (browser) | `customerBundleCache.ts` | per user/branch | `bustCustomerMasterBundle()` | Now also de-duplicates in-flight requests. |
| Product / Supplier master-bundle (browser) | `productBundleCache.ts`, `vendorBundleCache.ts` | **not** keyed per user/branch | manual bust | PENDING (frontend finding F13). |

## What is deliberately not cached

| Data | Reason |
|---|---|
| List pages and search results | Change on every write; tenant- and permission-specific; already 30–170 ms at 20k rows. Caching would add invalidation risk for little gain. |
| filter-options counts | Same reason. The Supplier filter (270 ms at 20k) is the one candidate; see below. |
| Detail pages | 11–40 ms already. |

## Proposed (APPROVAL REQUIRED)

1. **Move the cache store to Redis.** Today every cache read is a PostgreSQL query. On dev, with ~100 ms per round trip, a master-bundle costs ~200 ms of network time just for its two cache reads. With Redis on the app host this becomes ~1 ms.
2. **Supplier filter-options**: cache the facet counts per (client, branch, filter set) for 60 s, invalidated by the same events that drop `vendor_compliance` rows. Would bring the Supplier filter under 250 ms. Needs approval because counts could lag up to the TTL after a write.
3. **Frontend**: key the product and vendor bundle caches per user/branch (F13), and cache filter options and segment rules for the session (F8, F9).

## Queues

No queued work is on the read paths of these five modules. The queue driver is `database`. Import and export already run as separate endpoints. No change proposed for Mission 500.

If Redis is adopted for the cache, moving the queue to Redis too would remove queue polling load from PostgreSQL.
