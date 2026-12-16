# Mission 500 — Database Index Recommendations

**Status: APPROVAL REQUIRED. None of these indexes has been created.**
`pg_trgm` could not be loaded locally (Windows Application Control blocks `pg_trgm.dll`), so the gains below are **not measured**. Test on staging first.

## Why

At 20,000 rows, searches still spend 125–150 ms in the database (Customer, Consignee, Supplier, Service). All of it is `ILIKE '%term%'`, which a normal B-tree index cannot use. A trigram GIN index can.

## Proposed indexes

Create with `CONCURRENTLY` (no table lock), outside a transaction, in a migration that sets `public $withinTransaction = false;`.

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Customer search (PartyListQuery::customers)
CREATE INDEX CONCURRENTLY IF NOT EXISTS customers_company_name_trgm ON customers USING gin (company_name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS customers_legal_name_trgm   ON customers USING gin (legal_name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS customers_code_trgm         ON customers USING gin (customer_code gin_trgm_ops);

-- Consignee search (PartyListQuery::consignees)
CREATE INDEX CONCURRENTLY IF NOT EXISTS consignees_company_name_trgm ON consignees USING gin (company_name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS consignees_legal_name_trgm   ON consignees USING gin (legal_name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS consignees_code_trgm         ON consignees USING gin (consignee_code gin_trgm_ops);

-- Supplier search (SupplierListQuery)
CREATE INDEX CONCURRENTLY IF NOT EXISTS vendors_company_name_trgm ON vendors USING gin (company_name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS vendors_legal_name_trgm   ON vendors USING gin (legal_name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS vendors_code_trgm         ON vendors USING gin (vendor_code gin_trgm_ops);

-- Product search (ProductController::applyListFilters)
CREATE INDEX CONCURRENTLY IF NOT EXISTS products_name_trgm ON products USING gin (name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS products_code_trgm ON products USING gin (product_code gin_trgm_ops);
```

## Important limitation

The searches combine 10–15 `OR` conditions across the table and its address/related tables. Postgres can only use the indexes if **every** OR branch is indexable (BitmapOr). Branches on low-value columns (`segment`, `type`, `classification`, `tin`, address `city`, `cp_contact`) would force a sequential scan anyway.

So the indexes help only together with one of these:
1. Add trigram indexes on every searched column, including the address tables (more write cost, more storage), or
2. A single generated `search_text` column per table (concatenation of the searched columns) with one trigram index, and search on that column. This needs a schema change and a backfill.

Option 2 is recommended. Both need Tech Lead approval and a staging test with `EXPLAIN (ANALYZE, BUFFERS)` before and after.

## Existing indexes

The untracked migration `2026_12_05_100000_add_missing_fk_and_tenant_indexes.php` (not part of this work, already run locally) adds foreign-key and tenant indexes. It was left untouched.

## Write cost

GIN trigram indexes slow inserts and updates on these tables. Master data is written rarely compared with how often it is read, so the trade-off is expected to be fine. Measure write p95 on staging before production.
