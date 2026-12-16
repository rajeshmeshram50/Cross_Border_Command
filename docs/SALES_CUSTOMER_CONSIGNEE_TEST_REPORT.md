# Sales › Customer & Consignee: Review and Test Report

**Branch:** `product-service`. The base work is commit `ee5c03ea9`; the review fixes in this report come after it.
**Date:** 2026-12-04
**API docs:** `postman/Sales-Customer-Consignee.postman_collection.json` (52 requests) and `postman/Sales-Customer-Consignee-API-Sheet.xlsx`.

## 1. Verdict

The backend is ready to hand over to the frontend.

| Suite | Result |
|---|---|
| Positive (happy path, every endpoint) | **51 / 51 pass** |
| Negative and edge cases | **84 / 86 pass**. The 2 failures are existing records with bad data (section 5), not code bugs. |
| Review fixes (contact ids, cards, filters, mirror and branch rules) | **32 / 32 pass** |
| System checks | Migration has run; all changed PHP files pass `php -l`; 72 Customer/Consignee routes are registered with no clashes; later supplier commits don't touch these files. |
| Evidence Vault | **Not changed.** The documents / owners / segment_uploads code and responses are the same. |

How the tests ran:

- Real HTTP requests through the Laravel kernel against the local PostgreSQL DB.
- Branch user #4 (client 1, branch 3) with a temporary Sanctum token.
- Everything ran inside a transaction that was rolled back, and uploaded files were deleted afterwards.

## 2. What was built (requirements → status)

| # | Requirement | Status |
|---|---|---|
| 1 | Contact persons in ascending creation order | Done. `contacts[]` comes back oldest first with `sr_no`. |
| 2 | Compliant status | Frontend only, as agreed. No backend change. |
| 3 | Segments selected directly (no Product/Service split) | Done. Send `segment_ids[]`. |
| 4 | GST: no state-code check, duplicate check per branch only | Done |
| 5 | Multiple Registered Offices | Done |
| 6 | GST Scrutiny status Active / Inactive | Done. Consignee GST scrutiny is for domestic consignees only. |
| 7 | List API with filters | Done. Search, filters, sort, pagination, `origin_counts` and `/filter-options`. |
| 8 | Bulk import / export / sample template (like Product) | Done. Import supports `dry_run` and `skip_invalid`. |
| 9 | Classification & Flags in lists | Done |
| 10 | Country name plus ISO code | Done (`country_iso`) |
| 11 | Unmap consignee / unmap customer | Done, from both sides, with guards. |
| 12 | Consignee contact persons | Done (the same `contacts[]` as customers) |
| 13 | Consignee flags and compliant status | Done |
| 14 | Remove primary / secondary contact logic | Done. One flat list; the oldest row is the main contact internally. |
| 15 | Bank details form and list (customer and consignee) | Done. IFSC for India, SWIFT otherwise, proof file required. |
| 16 | GST scrutiny form and list | Done (domestic only) |
| – | TIN | Skipped for now, as agreed. |

## 3. Independent review: what was found and fixed (2026-12-04)

Two separate reviewers read the code: one for correctness and security, one for impact on other modules. I checked every finding against the code before fixing it.

| # | Finding | Fix | Test |
|---|---|---|---|
| 1 | The current React screens send contacts **without ids**. Every save deleted and recreated all contact rows, so business cards were lost and contact ids changed. | A row without an id now reuses the existing contact with the same email, or failing that the same phone (`PartyContacts::sync`). | ids kept, card kept, edited field saved, removed row and its card deleted |
| 2 | A Same-as-Customer consignee copy kept a broken link after the customer's card was replaced or removed. | A customer card upload or removal now re-syncs the copy. Card upload on a Same-as consignee returns 422: manage the card on the customer. | pass |
| 3 | Consignee import could map to **another branch's** customer: codes like C-001 exist in every branch, and client admins see every branch. The order of the typed codes was also lost. | Customer codes are looked up in the importing branch only, and the order typed in the sheet is kept. | Covered by the import smoke tests |
| 4 | `PUT /consignees/{id}` could drop or switch a Same-as-Customer consignee's source customer. | Returns 422 if the source customer is left out. Reordering no longer changes it. | pass |
| 5 | The consignee GST duplicate check counted Same-as copies, but `gst-available` did not, so the two disagreed. | Same-as copies are excluded on save as well. | pass |
| 6 | Bad dates (`created_from=abc`) or array values (`q[]`, `origin[]`, `sort[]`, bank fields) caused a **500**. | Bad dates are ignored, arrays are treated as empty, and bank fields return 422. | 10 checks pass |
| 7 | Customers and consignees from different branches could be mapped (client admin). | `map` refuses a pair that isn't in the same client and branch. | pass |
| 8 | Bank account: the row was saved even if storing the proof failed, and `remove_proof` could clear a required proof. | Row and proof are saved in one transaction. `remove_proof` without a new file now returns 422. | pass |
| 9 | Code sort cast to `int`, which overflows on very long codes. | Cast to `numeric`. | pass |
| 10 | The first contact's phone and email format wasn't checked: explicit rule keys replaced the wildcard rules. Found in the earlier round. | Format rules repeated on the explicit keys. | pass |

Checked with no problem found:

- **Access between parties:** a nested id belonging to another customer or another branch returns 404.
- **Mass assignment and SQL injection:** none; values are bound and the sort column comes from a fixed list.
- **File uploads:** type and size are checked, names are hashed, and files are only deleted under the party's own folder.
- **Routes:** static routes are registered before `{id}` routes.
- **Other modules:** Leads, Quotation / PI / Tax Invoice PDFs, CLM, CTC and PO still read `primaryAddress`, which stays on the oldest contact. `QuotationController` still calls the index methods with the same response.

## 4. Negative cases covered (summary)

- **Authentication and access:** no token or a bad token returns 401. Another branch's records, unknown ids, and another party's contact or bank row return 404.
- **Customer validation:**
  - every required field and every contact field is checked
  - GSTIN format, 6-digit PIN for India, ZIP format
  - duplicates in the branch: legal name, email, phone, GST
  - no repeated phone or email inside one record
  - addresses must be all in India or all outside India
  - a GST number from another branch is allowed
  - the country is locked once a lead uses the customer
- **Consignee validation:**
  - Domestic / International must match the mapped customers
  - one Same-as-Customer consignee per customer
  - a consignee that isn't Same-as can't reuse a customer's email
  - a Same-as consignee takes the customer's GST
- **GST scrutiny:** status must be Active or Inactive; no future filing date; international consignees are refused.
- **Bank:** India needs IFSC and international needs SWIFT; no letters in an India account number; no duplicate account; no `.exe` or file over 2 MB; proof can't be removed.
- **Map / unmap:** refused when not mapped, already mapped, it's the last customer, it's the Same-as source, the pair is used on a Lead / Quotation / PI, or the records are in another branch.
- **Lists:** an unknown sort or origin is ignored; `per_page` is capped at 200; a page past the end returns empty; an SQL-like search is handled safely; bad dates and array input don't crash.
- **Import:** reports a missing file, wrong type, header only, missing columns, unknown customer code, a GST repeated in the file, and a blank legal name. Export with `ids[]` returns only those records.

## 5. Existing data that won't save until it's corrected (branch 3)

These are the 2 negative failures: existing records re-saved with the current screen's payload.

| Records | Problem | What to do |
|---|---|---|
| C-001, C-002, C-003, C-005, C-006, C-007, C-009 | India customer without a GST number. This rule existed before. | Add the GST number |
| C-011 | India customer with addresses in Bahrain and Brunei. The all-in-India-or-all-outside rule is new in the API. | Fix or remove the foreign addresses |
| CN-004, CN-005, CN-007 | Same contact email on three consignees. The old branch-duplicate check didn't work. | Give each its own email |
| CN-004, CN-005 | India consignee without a GST number. Consignee GST is new and the current screen has no field for it. | Frontend adds the GST field (section 6) |

**Open decision:** keep consignee GST required, as in the Figma, or make it optional until the frontend field ships.

## 6. Frontend handover checklist

The React screens are in `resources/js/pages/sales/...`. The API still accepts the old payload, so nothing breaks immediately, but the following must change:

1. **Consignee form: add a `gst_number` field** for India consignees. The error key is `gst_number`. Use `GET /consignees/gst-available?gst_number=` for an inline check. Without this field, India consignees can't be saved.
2. **Send `contacts[]` instead of `primary_address` + `locations[]`.**
   - Include each row's `id` (from the response `contacts[].id`) when editing.
   - A row left out is deleted.
   - Error keys become `contacts.N.field`.
   - Drop primary / secondary from the UI.
3. **Business card:** `POST` / `DELETE /{customers|consignees}/{id}/contacts/{contact}/business-card` (multipart `file`). Upload it after the customer or consignee is saved, because you need the contact id. On a Same-as consignee, show the card read-only.
4. **Bank details:**
   - `/{customers|consignees}/{id}/bank-accounts` (CRUD; send multipart with `proof`)
   - India: `ifsc_code`; international: `swift_code`
   - The proof can be replaced but not removed.
5. **GST scrutiny:** `status` (Active / Inactive) is required. `/consignees/{id}/gst-scrutiny` works for domestic consignees only.
6. **Lists:**
   - Query parameters: `q`, `origin`, `classification[]`, `risk_level[]`, `status`, `segment_ids[]`, `country[]`, `whatsapp`, `created_from` / `created_to`, `sort`, `page` / `per_page`
   - Customer only: `type[]`, `has_consignees`
   - Consignee only: `same_as_customer`, `customer_ids[]`
   - Use `/filter-options` for the filter drawer counts, and `origin_counts` for the Domestic / International tabs.
7. **Map / unmap:**
   - `POST /customers/{id}/map-consignees`, `DELETE /customers/{id}/consignees/{consignee}`
   - `POST /consignees/{id}/map-customer` (`customer_ids[]`), `DELETE /consignees/{id}/customers/{customer}`
   - Show the 422 `message` as it is.
8. **Bulk:**
   - `GET /{customers|consignees}/import/template`
   - `POST .../import` (`file`, `dry_run`, `skip_invalid`)
   - `GET .../export` (same filters, `ids[]`, `format=csv|xlsx`)
9. **Testing note:** logging in through the API ends that user's other session, so use a separate test user in Postman.

## 7. Files

- **New:**
  - `app/Services/Sales/*`
  - `PartyBankAccountController`, `ConsigneeGstScrutinyController`, `PartyContactCardController`, `SalesPartyBulkController`
  - models `CustomerBankAccount`, `ConsigneeBankAccount`, `ConsigneeGstScrutiny`
  - migration `2026_12_03_000001_sales_customer_consignee_bank_gst_contacts.php`
- **Changed:** `CustomerController`, `ConsigneeController`, the `Customer` / `Consignee` / address models, `routes/api.php`
- **Database (additions only):**
  - `consignees.gst_applicable` and `gst_number`
  - `consignee_addresses.state_code`
  - business card columns on both address tables
  - tables `customer_bank_accounts`, `consignee_bank_accounts`, `consignee_gst_scrutiny`
