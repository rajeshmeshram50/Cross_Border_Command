# Mission 500 — Deployment and Rollback Plan

Nothing has been committed, pushed or deployed. These steps are for whoever releases the change.

## Order matters

`SupplierCompliance::cachedStatuses()` reads `vendor_compliance` with no fallback. **The migration must run before the new code serves requests**, and on rollback **the code must be reverted before the table is dropped**. Otherwise the Supplier list and filter return 500.

## Deploy (dev → staging → production)

1. Commit the files listed in CHANGED_FILES_REPORT.md (not the unrelated untracked files).
2. Deploy code with the site in maintenance mode, or migrate first in the same release step:
   ```bash
   php artisan down --retry=15
   git pull
   composer install --no-dev --optimize-autoloader
   php artisan migrate --force        # creates vendor_compliance + triggers
   php artisan optimize               # config / route / event / view caches
   npm ci && npm run build            # frontend changes
   php artisan up
   ```
3. If OPcache is enabled with `validate_timestamps=0`, reload PHP-FPM / Apache after the deploy.
4. The table starts empty. The first Supplier list request per client fills it (measured ~640 ms once at 20k suppliers, then ~170 ms). Optionally warm it by opening the Supplier list once per client.

## Checks after deploy

| Check | Expected |
|---|---|
| `select count(*) from pg_trigger where tgname like 'vc\_%'` | 10 |
| Open Supplier list, filter drawer, search | loads; statuses match before deploy |
| Edit a supplier's segment or upload a document, reload list | status updates (trigger dropped the stored row) |
| Customer and Consignee list: each tab, search, filter drawer | same counts as before |
| Consignee → Customers modal: open, search, link, unlink | works; no `/customers?tab=all` without `per_page` in the network tab |
| Product and Service search by HSN / segment / UOM name | same results as before |
| Product form → supplier picker, domestic and international | same suppliers as before |
| `X-Phase-Boot-Ms` header on any API call | < ~100 ms once OPcache + optimize are on |

## Rollback

Each file is independent except the compliance pair. To roll back everything:

```bash
php artisan down
git revert <mission-500 commit>          # or check out the previous release
php artisan optimize:clear && php artisan optimize
php artisan migrate:rollback --path=database/migrations/2026_12_16_120000_create_vendor_compliance_table.php --force
php artisan up
```

`down()` drops the triggers, the three trigger functions and the table. No existing data is changed by the migration, so rollback loses nothing except the stored statuses (which are recomputed on demand anyway).

Partial rollback (one module) = revert only that module's files from CHANGED_FILES_REPORT.md. `RelatedIn.php` must stay while Product or Service still use it.

## Risk notes

| Risk | Mitigation |
|---|---|
| Trigger overhead on writes to vendors, addresses, uploads, POs, segment rules | One indexed `DELETE` per write; deferred to commit. Measure write p95 on staging. |
| Bulk imports of suppliers fire the triggers per row | Same cost per row; acceptable for master-data volumes. Verify on staging with a large import. |
| Advisory lock contention | Held only while missing statuses are computed and stored. |
