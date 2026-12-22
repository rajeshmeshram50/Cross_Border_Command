# API conventions: CLM masters

Rules for every list, create, update, import and export API in the CLM masters. Follow them for each new or changed API, and run the checklist at the end before reporting it done.

Applies to: Segment, Authority, QC & Compliance Docs (`clm_qc_documents`), KYC, Due Diligence, Trade Licences.

## 1. List API

Route: `GET /api/clm/{master}`, with `{master}` as `segments`, `authorities`, `qc-documents`, `kyc-documents`, `dd-documents` or `trade-licenses`.

One list request per master. Every search, filter, sort and page option goes in the same request. Do not add separate search, filter or sort endpoints.

| Param | Values | Notes |
|---|---|---|
| `tab` (Segment only) | `all` \| `high` \| `low` | Page tabs. The response `counts` holds `all`, `highly` and `less`. |
| `q` | free text | Searches the fields listed for that master. `search` is still accepted as an alias. |
| `status` | `active` \| `inactive` | Disabled rows are `inactive`. |
| `sort` | `newest` \| `oldest` \| `name_asc` \| `name_desc` \| `code_asc` \| `code_desc` | Default `newest`. Unknown values fall back to `newest`. |
| `created_from` | `Y-m-d` | Inclusive, from 00:00:00. |
| `created_to` | `Y-m-d` | Inclusive, to 23:59:59. |
| `created_by` | user id | Rows one user created. |
| `per_page` | number, max 200 | Omit with `page` to get every row (used by export). |
| `page` | number | Page number, 1-based. |
| `branch_id` | branch id | Client admins only. |

Master-specific filters:

| Master | Extra params |
|---|---|
| Segment | `regulatory_status`: `highly` \| `less`; `buyer_consignee`: `allowed` \| `not_allowed` |
| Authority | `view=options` returns plain rows for dropdowns |
| QC Docs | `doc_type`: `cert` \| `comp`; `authority`: authority id |
| KYC, Due Diligence, Trade Licences | `authority`: authority id |

Search fields:

| Master | `q` matches |
|---|---|
| Segment | name, code |
| Authority | name, code, description |
| QC Docs | name, code, purpose, issuing authority name |
| KYC, Due Diligence | document name, code, issuing authority name |
| Trade Licences | licence name, code, issuing authority name |

Response (JSON): `{ "status": true, "data": [...], "count": n, "total": n }`. Every row includes `creator` (`id`, `name`) where the model has one.

Filter options: `GET /api/clm/{master}/filter-options` returns every filter with its values and counts, for the popup. It takes `branch_id` only.

## 2. Scope

- The client always comes from the logged-in user, never from the request.
- Branch rule: rows with the user's branch, plus, for Authority, rows with no branch (client-level). A user with no branch sees client-level rows only.
- Authority dropdowns and sample sheets use the same rule.

## 3. Create, update, disable

- Create returns `201` with `{ status, data }`.
- Validation failures return `422` with an `errors` object keyed by field.
- Duplicate names return `422`:
  - Segment: name must be unique per branch, whatever its regulatory status. Create, rename and import all check this. A record does not conflict with itself.
  - Other masters: name must be unique per branch.
- Disable and enable are `PUT` with `status` only (`inactive` or `active`). Do not add a delete endpoint.
- Used records (Segment only, for now): while a segment is used by another record, its name, regulatory status and customer ≠ consignee setting cannot change. These return `422` with the reason.

## 4. Import

- Route: `POST /api/clm/{master}/import`, multipart form.
- Fields:
  - `file`: `.xlsx` or `.csv`, max 2 MB.
  - `dry_run=1`: check only, nothing saved. Returns `summary`, `failed` and `preview`.
  - `skip_invalid=1`: save the valid rows and report the rest.
  - Without `skip_invalid`: if any row fails, nothing is saved and the reply is `422`.
- Limit: 1,000 data rows per file (`422` above that).
- Headers: the sample sheet headers. Both readable names ("Segment Name") and API keys (`name`) are accepted. Unknown headers are ignored.
- Status cell: blank means `active`; otherwise `Active` or `Inactive`, any case.
- Authority cells accept comma-separated names or ids. Unknown names fail the row.
- JSON `rows` is still accepted for the existing screens.

Template: `GET /api/clm/{master}/import/template` returns the `.xlsx` sample. It has:
- the import sheet, with the headers, one example row and dropdowns;
- an **Existing Records** tab with the branch's current rows, for reference (not imported);
- an **Authorities** tab for authority dropdowns, where the master has one.

Dropdowns: fixed lists come from `App\Support\ClmImportTemplate`. Authority lists come from the branch and client rule above. Authority dropdowns allow typed values (warning, not error).

## 5. Export

- Route: `GET /api/clm/{master}/export?format=xlsx|csv`, default `xlsx`.
- Takes the same parameters as the list. It returns every matching row, with no paging.
- Columns match the import sheet, so an export can be uploaded again.

## 6. Checklist for each new or changed API

1. Route in `routes/api.php`, placed with the other routes for that master.
2. Parameters follow section 1. Search fields are listed in the list response docs and in the collection.
3. Scope follows section 2. The client comes from the user.
4. Validation returns `422`. Duplicate and in-use rules follow section 3.
5. Import and export follow sections 4 and 5, including the 1,000-row and 2 MB limits.
6. `php -l` on each changed PHP file, and `php artisan route:cache` after route changes.
7. Test with curl or the Postman collection:
   - a valid request;
   - an invalid value, which must return `422`;
   - a duplicate name;
   - a list with each parameter, checked against a count from the database.
8. Update `CLM_Compliance_Masters.postman_collection.json` (one List request per master, parameters with descriptions, export and import requests).
9. Report what was tested, and what was not.

## 7. Files

| Purpose | File |
|---|---|
| Controllers | `app/Http/Controllers/Api/Clm*Controller.php` |
| Shared list filters, sort and dates | `app/Http/Controllers/Concerns/FiltersClmMasterList.php` |
| Shared import mapping, limits, template response | `app/Http/Controllers/Concerns/ClmImportSheet.php` |
| Shared document import (KYC, DD, Trade Licence) | `app/Http/Controllers/Concerns/ImportsClmDocMaster.php` |
| Sample sheet builder and dropdowns | `app/Support/ClmImportTemplate.php` |
| Excel and CSV reader | `app/Support/ClmSheetReader.php` |
| Creator relation | `app/Models/Concerns/HasClmCreator.php` |
| Authority matching | `app/Models/ClmAuthority.php` |
| Postman collection | `Downloads\CLM_Compliance_Masters.postman_collection.json` |
