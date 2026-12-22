# Runbook — `add_clm_doc_master_unique_indexes` fails on duplicates

Use this when `php artisan migrate` stops on
`2026_12_21_120000_add_clm_doc_master_unique_indexes`.

---

## 1. What you will see

```
2026_12_21_120000_add_clm_doc_master_unique_indexes .......... 22.11ms FAIL

   RuntimeException

  These rows are duplicates and must be renamed or removed first:
  clm_trade_doc_library [title + name] client 2, branch 7, "PO Acknowledgement" x26 -> ids 27, 28, 29, ...
  clm_agreement_library [title + agreement_type] client 2, branch 7, "export invoice" x32 -> ids 54, 55, ...
  clm_trade_doc_library [title + name]: 25 group(s), 50 row(s), 25 to remove (5 group(s) not listed above)
  Then run the migration again.
```

**Nothing was changed.** The migration checks the data before it builds any index, so
the database is exactly as it was. No index is half-created and the migration is not
recorded as run — your next attempt starts clean.

The error lists at most 20 groups per table. The `N group(s), N row(s)` line at the end
of each block is the real total. If it says `group(s) not listed above`, the visible list
is only part of the problem.

---

## 2. Why it fails

The migration adds unique indexes that the application already enforces in PHP:

| Index | Rule |
|---|---|
| `*_code_nobranch_uq` | code unique per client, for rows with `branch_id IS NULL` |
| `*_name_branch_uq` | title/name unique per client + branch, case- and space-insensitive |
| `*_name_nobranch_uq` | same, for client-level rows |

Two holes existed before it:

- The old `(client_id, branch_id, code)` index never policed rows where `branch_id IS NULL`,
  because in PostgreSQL `NULL` never equals `NULL`.
- Titles and names had no unique index at all, so two parallel creates could both pass the
  PHP check and both write.

Rows created before those checks existed still violate the rules. PostgreSQL will not build
a unique index over data that breaks it, so the duplicates have to be resolved first.

The current code **cannot** create new duplicates — verified: an exact repeat, and the same
title in a different case with padding, are both refused with
`A trade document titled "..." already exists for this type.`

---

## 3. Production fix — rename, do not delete

Renaming keeps every row and every `clm_signature_requests` link. The lowest id in each
group keeps its original title; the copies get a numbered suffix.

### Step 1 — look first (read-only, safe on live)

```sql
SELECT client_id, branch_id, MIN(title) AS sample, COUNT(*) AS n,
       STRING_AGG(id::text, ', ' ORDER BY id) AS ids
FROM clm_trade_doc_library
GROUP BY client_id, COALESCE(branch_id,0), LOWER(TRIM(title)), LOWER(TRIM(name))
HAVING COUNT(*) > 1
ORDER BY n DESC;

SELECT client_id, branch_id, MIN(title) AS sample, COUNT(*) AS n,
       STRING_AGG(id::text, ', ' ORDER BY id) AS ids
FROM clm_agreement_library
GROUP BY client_id, COALESCE(branch_id,0), LOWER(TRIM(title)), LOWER(TRIM(agreement_type))
HAVING COUNT(*) > 1
ORDER BY n DESC;
```

### Step 2 — rename the duplicates

```sql
BEGIN;

WITH d AS (
  SELECT id, ROW_NUMBER() OVER (
           PARTITION BY client_id, COALESCE(branch_id,0), LOWER(TRIM(title)), LOWER(TRIM(name))
           ORDER BY id) AS rn
  FROM clm_trade_doc_library)
UPDATE clm_trade_doc_library t
SET title = LEFT(t.title, 240) || ' (' || d.rn || ')'
FROM d WHERE d.id = t.id AND d.rn > 1;

WITH d AS (
  SELECT id, ROW_NUMBER() OVER (
           PARTITION BY client_id, COALESCE(branch_id,0), LOWER(TRIM(title)), LOWER(TRIM(agreement_type))
           ORDER BY id) AS rn
  FROM clm_agreement_library)
UPDATE clm_agreement_library t
SET title = LEFT(t.title, 240) || ' (' || d.rn || ')'
FROM d WHERE d.id = t.id AND d.rn > 1;

COMMIT;
```

`LEFT(t.title, 240)` keeps the result inside the 255-character column.

Safe to run more than once. If a renamed title collides with one that already ends in
`(2)`, the precheck names it on the next attempt and you simply run this again.

### Step 3 — migrate

```bash
php artisan migrate
```

### Step 4 — verify

```sql
SELECT indexname FROM pg_indexes
WHERE indexname LIKE 'cl_td%_uq' OR indexname LIKE 'cl_ag%_uq'
ORDER BY indexname;
```

Expect 12 rows: `cl_tdn_*`, `cl_tdl_*`, `cl_agt_*`, `cl_agl_*`, three each.

---

## 4. If the type masters also clash

The same migration covers `clm_trade_doc_names` and `clm_agreement_types`. Those use
`name` instead of `title` and have no type column:

```sql
WITH d AS (
  SELECT id, ROW_NUMBER() OVER (
           PARTITION BY client_id, COALESCE(branch_id,0), LOWER(TRIM(name))
           ORDER BY id) AS rn
  FROM clm_trade_doc_names)
UPDATE clm_trade_doc_names t
SET name = LEFT(t.name, 240) || ' (' || d.rn || ')'
FROM d WHERE d.id = t.id AND d.rn > 1;
```

Swap the table name for `clm_agreement_types` to do the other one.

**Careful:** a library row points at its type by name, not by id. Renaming a type that is in
use orphans its documents — the list shows "0 records of this type". Check first:

```sql
SELECT n.id, n.name, COUNT(l.id) AS in_use
FROM clm_trade_doc_names n
LEFT JOIN clm_trade_doc_library l
  ON LOWER(TRIM(l.name)) = LOWER(TRIM(n.name)) AND l.client_id = n.client_id
WHERE n.id IN (/* the ids from the error */)
GROUP BY n.id, n.name;
```

If a duplicate type is in use, merge instead: repoint the library rows to the surviving
type name, then delete the spare type.

---

## 5. Non-production only — truncate

Only on a scratch or local database. This deletes every draft for **every** client, not
just the duplicates.

```sql
TRUNCATE TABLE clm_trade_doc_library, clm_agreement_library RESTART IDENTITY;
```

No foreign key points at these tables, so PostgreSQL accepts it silently and leaves
two things dangling:

- `clm_signature_requests` rows of type `trade_doc` and `agreement`
- `clm_segment_rules.doc_selections`, which references documents by code

Clear the first with
`DELETE FROM clm_signature_requests WHERE document_type IN ('trade_doc','agreement');`.
Leave `doc_selections` alone unless the DCP rules are being rebuilt too — blanking it
wipes the document configuration on every rule.

---

## 6. Deleting instead of renaming

If the duplicates are genuinely junk and you would rather drop them, this keeps the lowest
id in each group:

```sql
DELETE FROM clm_trade_doc_library a USING clm_trade_doc_library b
WHERE a.id > b.id
  AND a.client_id = b.client_id
  AND COALESCE(a.branch_id,0) = COALESCE(b.branch_id,0)
  AND LOWER(TRIM(a.title)) = LOWER(TRIM(b.title))
  AND LOWER(TRIM(a.name))  = LOWER(TRIM(b.name));

DELETE FROM clm_agreement_library a USING clm_agreement_library b
WHERE a.id > b.id
  AND a.client_id = b.client_id
  AND COALESCE(a.branch_id,0) = COALESCE(b.branch_id,0)
  AND LOWER(TRIM(a.title)) = LOWER(TRIM(b.title))
  AND LOWER(TRIM(a.agreement_type)) = LOWER(TRIM(b.agreement_type));
```

Before committing, check that nothing signed is about to disappear — the lowest id is not
necessarily the signed one:

```sql
SELECT s.document_type, COUNT(*) AS signed_rows_that_would_go
FROM clm_signature_requests s
WHERE (s.document_type = 'trade_doc' AND s.document_id IN (
        SELECT a.id FROM clm_trade_doc_library a JOIN clm_trade_doc_library b
          ON a.id > b.id AND a.client_id = b.client_id
         AND COALESCE(a.branch_id,0) = COALESCE(b.branch_id,0)
         AND LOWER(TRIM(a.title)) = LOWER(TRIM(b.title))
         AND LOWER(TRIM(a.name))  = LOWER(TRIM(b.name))))
   OR (s.document_type = 'agreement' AND s.document_id IN (
        SELECT a.id FROM clm_agreement_library a JOIN clm_agreement_library b
          ON a.id > b.id AND a.client_id = b.client_id
         AND COALESCE(a.branch_id,0) = COALESCE(b.branch_id,0)
         AND LOWER(TRIM(a.title)) = LOWER(TRIM(b.title))
         AND LOWER(TRIM(a.agreement_type)) = LOWER(TRIM(b.agreement_type))))
GROUP BY s.document_type;
```

If it returns rows, keep the signed row instead and rename the others.

---

## 7. Cost — no maintenance window needed

Measured locally, PostgreSQL 16:

| Table | Rows | Size |
|---|---|---|
| `clm_trade_doc_library` | 102 | 1528 kB |
| `clm_agreement_library` | 102 | 1328 kB |
| `clm_trade_doc_names` | 45 | 1368 kB |
| `clm_agreement_types` | 45 | 936 kB |

All 12 unique indexes built in **52 ms**. Production is the same order of magnitude
(a few hundred rows per table), so there is no need for `CREATE INDEX CONCURRENTLY`,
no lock tuning and no downtime. The duplicates are the only obstacle.

If these tables ever grow past a few hundred thousand rows, revisit this: a plain
`CREATE UNIQUE INDEX` takes a lock that blocks writes for the duration of the build.

---

## 8. Related migrations

Run in this order; they are independent of each other:

| Migration | Purpose | Blocked by duplicates? |
|---|---|---|
| `2026_12_21_120000_add_clm_doc_master_unique_indexes` | the unique indexes above | **yes** |
| `2026_12_21_120000_clm_kyc_dd_tl_tnc_unique_scope` | same idea for KYC, DD, Trade Licence, T&C | yes, its own precheck reports them |
| `2026_12_21_170000_add_document_scope_to_clm_trade_doc_library` | `document_scope` + makes `doc_type` nullable | no |
| `2026_12_21_170100_add_document_scope_to_clm_agreement_library` | `document_scope` | no |

The two `170000`/`170100` migrations are **required for saving to work at all** — without
`document_scope` the API fails with `column "document_scope" does not exist` on create,
update and list. If the `120000` migration is stuck on duplicates, these two still need to
run; `php artisan migrate` stops at the first failure, so clear the duplicates or run the
later two explicitly.

After `170000`, every existing row is `domestic` and the International sub-tab reads 0 until
documents are created or edited into it. That is the intended default, not a fault.
