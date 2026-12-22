# CLM Compliance Masters: technical review status

Scope: Segment, Authority, QC & Compliance Docs (and the other CLM masters where the fix is shared).
Branch: `clm`. Status values: **Done** (fixed and tested locally), **Migration written** (fixed in code or migration, not applied), **Decision needed**, **Open**.

Database migrations have not been run. They need review before they are applied.

## High priority, fix before merge

| ID | Issue | Status | What changed / what remains |
|---|---|---|---|
| CLM-01 | Permission checks for Create, Import and List | Done | View, add, import and export are checked. Admins pass. Tested: an employee with no Segment grant gets 403 on list and export. Admin gets 200. 
| CLM-02 | Duplicate Authority and QC names under concurrency | Migration written | `2026_12_18_130000` adds unique indexes on (client, branch or 0, lower(trim(name))). No duplicates exist locally. Apply after review. |
| CLM-03 | Duplicate Segment returns 500 | Done | Create returns 422 on a unique violation, and the existing name check still runs first. Tested: duplicate name returns 422. |
| CLM-04 | Null `status` and `doc_type` | Done | Status and document type are `sometimes`, not nullable, on the six masters. Tested: null authority status returns 422. |
| CLM-05 | Route IDs cause 500 and SQL errors | Done | Edit and delete routes for the six masters accept numbers only. Non-numeric IDs return 405 and never reach SQL. |

## Medium priority

| ID | Issue | Status | What changed / what remains |
|---|---|---|---|
| CLM-06 | Postman parameters | Done | Collection keys match the API (`q`, `status`, `sort`, `created_from`, `created_to`, `created_by`, `tab`, master filters, `per_page`, `page`, `branch_id`). |
| CLM-07 | `buyer_consignee` filter values | Done | Accepts `allowed` and `not_allowed` only. The old `not` value is removed. |
| CLM-08 | Inactive Authority usage rules | Done | Inactive authorities are hidden from new dropdowns, stay on existing records, and the import still accepts them by name with a warning in the reply (`warnings`). Tested: KYC import with an inactive authority imported and returned the warning. |
| CLM-09 | QC Authority selection by branch | Done | Branch and client-level authorities only, on the dropdown, the import, and save (KYC, DD, TL and QC). Tested: a QC save with an authority that exists only in another branch returns 422. |
| CLM-10 | 25 invalid Authority references in QC records | Open (Dev check) | Local data has no invalid references (no missing, cross-client or inactive ones). Run the Dev check before fixing: count QC rows whose `issued_by` IDs are not active authorities of the same client. |
| CLM-11 | Segment unique index and duplicates | Kept as is | Old data is not changed and no migration is written. The one-name rule for segments applies in the app (create, rename, import). The 3 repeated names stay until you decide. |
| CLM-12 | pg_trgm and search indexes on Dev and Production | Done locally | Checked here: pg_trgm is installed, and all 14 trigram indexes exist on the six masters. Dev and Production still need the same check (`select extname from pg_extension`, and the trigram index list). 
| CLM-13 | Authority export and QC dropdown performance | Done | Export uses one lean query with the same scope and filters, not the full list. QC authority names come from one lookup. Tested: exports return 200 in xlsx and csv. 
| CLM-14 | Client-level filtering on Segment usage queries | Done | Usage queries filter by client as well as segment ID. Tested: a used segment still reports in use. |
| CLM-15 | DELETE routes and documented requirement | Done for new work | Existing delete routes are unchanged for old records. New records and new screens use Disable, not delete. Postman has no delete requests. |

## Low priority

| ID | Issue | Status | What changed / what remains |
|---|---|---|---|
| CLM-16 | Response codes and transactions for Segment updates | Done | Changes blocked by use return 409. Validation and duplicate errors stay 422. The segment save runs in a transaction. Tested: changing the consignee of an in-use segment returns 409 and the value is unchanged. 
| CLM-17 | Search wildcard handling | Done | `%` and `_` in search are escaped in every CLM list search and lookup. Tested: a `%` search returns 0 rows. |
| CLM-18 | Pagination and export parameter validation | Done | Export accepts only xlsx or csv (422 otherwise). `per_page` is capped at 200 and `page` starts at 1. Tested: format=pdf returns 422. |
| CLM-19 | Authority code generation | Done | One SQL query gets the highest code number. Tested: the next code is AUTH-011 when the highest is AUTH-010. 
| CLM-20 | Database CHECK constraints | Migration written | `2026_12_19_100000` validates the constraints (not applied). 
| CLM-21 | Redundant indexes | Migration written | `2026_12_19_110000` drops the single-column branch indexes on the six masters (not applied). 
| CLM-22 | Code uniqueness for records with a NULL branch | Migration written | `2026_12_19_120000` adds a unique index that treats NULL as branch 0. It stops if duplicate client-level codes exist (not applied). 
| CLM-23 | Unused variables and duplicate queries | Partly done | Removed the duplicate eager-load in the segment list. A full sweep of unused variables is not done. 

## Postman collection

| Item | Status |
|---|---|
| Remove plaintext credentials | Done. The login email and password are blank in the collection. Enter them in Postman. |
| Configure missing collection variables | Done. Variables hold current IDs and the token is saved at login. |
| Unsupported or inconsistent API parameters | Done (see CLM-06). |

## Action required

1. Review and apply, in order: `2026_12_18_100000`, `110000`, `120000`, `130000`. `130000` needs CLM-11 cleaned first.
2. Decide CLM-08, CLM-09, CLM-11 and CLM-15.
3. Run the CLM-10 check on Dev, and the CLM-12 check on Dev and Production.
4. Re-test the High priority items and CLM-06, CLM-07 and CLM-10 on Dev. Share the updated code for re-testing.
