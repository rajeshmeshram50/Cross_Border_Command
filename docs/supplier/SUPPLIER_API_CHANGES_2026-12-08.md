# Supplier API changes – 8 Dec 2026

All changes add fields or optional parameters. Nothing was renamed, and existing callers get the same fields with the same values. The only exceptions are the five fixes marked **Fix** below.

## What the frontend can drop

| Screen | Call that can go | Use instead |
|---|---|---|
| Map Product form | `GET /products?per_page=500&lite=1` (141 KB) | the new fields on `GET /vendors/{id}/mappable-products` |
| View / Map Service popups | `GET /p2p/services?per_page=200` | the new fields on `GET /vendors/{id}/service-mappings` |
| Edit Supplier: segment documents | one `for-segment/{id}` call per segment | one `GET /clm/segment-rules/for-segments` call |
| View Supplier | `GET /segment-uploads/supplier/{id}/vault` and `GET /p2p/orders?per_page=1` | `GET /vendors/{id}?lite=1&include=po_count,vault_summary` |
| Segment code lookup in master-bundle | the master-bundle lookup | `code` on each segment in `GET /vendors/{id}` and `?lite=1` (the list already had it) |

## Endpoint changes

### `GET /vendors/{id}/mappable-products`
New fields on each row:
- `generic_name`
- `primary_image`
- `primary_image_url`
- `segment_regulatory_status`
- `base_price`: `null` for users in the Purchase department, the same rule as `/products`.
- `can_map`: `false` for a domestic supplier when the product has no GST rate.
- `cannot_map_reason`: says why, when `can_map` is `false`.

International suppliers do not need a GST rate, so `can_map` is always `true` for them. Products without a GST rate stay in the list (the picker already shows them greyed out), flagged by `can_map`.

### `GET /vendors/{id}/product-mappings` (also `/mapped-items`)
New fields on each row:
- `generic_name`
- `primary_image_url`
- `segment_code`
- `haz_type`
- `hazardous_class`
- `uom`

The mapped-products table already reads these fields when they are present.

### `GET /vendors/{id}/service-mappings`
- **New fields on each row:**
  - `hsn_code` (SAC)
  - `segment`
  - `segment_code`
  - `segment_regulatory_status`
  - `uom`
  - `tds_percentage`: always `null`, because services have no TDS column yet. The services catalogue has no TDS either.
- **New optional `?status=active`:** returns only live mappings. The `summary` still counts every row. Without the parameter, every row is returned as before.
- **`category`:** this is `null` only for service types that have no category (self-consumable services). The catalogue returns the same.

### `GET /vendors/{id}/mappable-services`
- **New fields on each row:**
  - `segment`
  - `segment_code`
  - `segment_regulatory_status`
  - `uom`
  - `tds_percentage`: always `null` until services get a TDS column.
- **Same names and values as `service-mappings`,** for every service type the supplier serves. A supplier with several service types (for example S-033) gets the segment on all of them, so the Map Service dropdown needs no catalogue call (`catalogOf`).
- **TDS:** adding it needs a new column on `p2p_services` and a field in the Service form. That is a schema change, so it needs Technical Lead approval first.

### `GET /clm/segment-rules/for-segments?segment_ids=2,20,47&document_type=domestic` (new)
- Returns `data` keyed by segment id. Each value is exactly what `/for-segment/{id}` returns for that segment: `rule`, `kyc`, `dd`, `tl`, `qc`.
- At most 50 ids per call. Ids that are not numbers are ignored. An unknown id returns `rule: null` and empty lists.
- `/for-segment/{id}` is unchanged.

### `GET /vendors/{id}` and `GET /vendors/{id}?lite=1`
- **Segment code:** each item in `segments` now has `code` (for example `SG-001`).
- **New optional `include` on `?lite=1`:**
  - `include=po_count` adds `po_count`, the same number `/p2p/orders?vendor_id={id}` totals on its "All" tab.
  - `include=vault_summary` adds `vault_summary`:
    ```json
    { "standard": { "done": 1, "total": 3 }, "case_to_case": { "done": 0, "total": 2 } }
    ```
    It is counted exactly like the View's `vaultLegalCounts`.
- **Supplier Invoice is unaffected:** its screens call `?lite=1` without `include`, so they get the same quick response as before.

### `GET /vendors` (list)
- **Fix:** each row no longer carries `vendor_types` (a copy of `vendor_types_list`), the pivot data on segments and types, or `client_id`, `branch_id`, `created_by`, `zoho_contact_id`, `risk_level_id` and `vendor_behaviour_id`. The list did not use any of these. The payload is 19% smaller.
- **Kept:** `addresses[]`, because the contacts popup uses it.
- **Fewer queries:** the tab counts and the page total now take 30 queries instead of 35. The numbers are unchanged.

## Data fixes
- **Fix – D6, `gst_applicable` for international suppliers:**
  - Add / Edit and Bulk Import now save `"No"` instead of `null`.
  - Migration `2026_12_08_120000_set_gst_applicable_no_for_international_suppliers` sets existing international suppliers that hold `null` to `"No"`.
  - The migration's rollback leaves the data as it is. `"No"` is correct, and the earlier code only ever checks for `"Yes"`.
- **Fix – D7, deleted suppliers in the Services list:**
  - `supplier_names` and `suppliers_count` on `GET /p2p/services` now leave out soft-deleted suppliers.
  - The mapping rows themselves are kept.
- **Fix – D9, International Import template:**
  - The Lists sheet's State column now lists the states of every country except India, country by country.
  - The Domestic template is unchanged.

## Open questions
- **D8 – old supplier types:** on dev, the NovaTech account sees only the 10 current types, both in the master and in the Import template. Old types must still be marked Active for some other company. Which company, and which type names? They can then be set to Inactive in Masters.
- **D10 – missing mandatory documents on Submit:** the supplier is saved as inactive today. Should it stay that way (saved as a draft), or should Submit be refused with a 422?
