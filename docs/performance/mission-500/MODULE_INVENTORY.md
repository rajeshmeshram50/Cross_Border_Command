# Mission 500 — Module Inventory

Scope: Product, Customer, Consignee, Service, Supplier. Laravel 12.62 / PHP 8.2.12 / PostgreSQL 18.3 / React + TypeScript (Vite) / Node 22.18.
Authentication: Sanctum bearer token (`auth:sanctum`), one query per request (token + user + client joined).
Tenant isolation: `forUser($user, $branchId)` scope on every master (`client_id is null or (client_id = ? and (branch_id is null or branch_id = ?))`), plus model global scopes (e.g. `clm_segments`).
API middleware group: `auth:sanctum` → `PhaseTimings` (X-Phase-* headers) → `ProfileRequest` (X-Profile) → `CompressJsonResponse` → `AttachUnreadCount`. Telescope is registered only when `APP_ENV=local`.

## Product

| Screen | User action | API | Controller@method | Main tables |
|---|---|---|---|---|
| Product list | open, page, sort | `GET /api/products?page&per_page` | ProductController@index | products (+ JSON relations: hsn, segment, uom, condition, packaging) |
| Product list | KPI cards | `GET /api/products/stats` | @stats | products |
| Product list | search | `GET /api/products?q=` | @index → applyListFilters | products, master_hsn_codes, clm_segments, master_uom, master_conditions, packaging |
| Product list | filter drawer | `GET /api/products/filter-options` | @filterOptions | products + masters |
| Add / Edit Product | open form | `GET /api/products/master-bundle` | @masterBundle (MasterBundleCache) | masters |
| Add / Edit Product | supplier picker | `GET /api/products/vendor-options?origin&q&ids&segment_id` | @vendorOptions | vendors, vendor_addresses, master_countries, master_vendor_types, vendor_segments |
| Add / Edit Product | save steps | `POST /products/step/core`, `PUT /products/{id}/step/{sales,quality,vendors}` | @storeCore / @storeSales / @storeQuality / @storeVendors | products, product_vendor_maps |
| Product view | detail, tabs | `GET /api/products/{id}`, `/{id}/vendor-maps`, `/{id}/usage` | @show / @vendorMaps / @usage | products, product_vendor_maps |
| Product list | delete | `DELETE /api/products/{id}` | @destroy | products |
| Product list | import / export | `POST /products/import`, `GET /products/export`, `GET /products/import/template` | @import / @export / @importTemplate | products |

## Customer

| Screen | User action | API | Controller@method | Main tables |
|---|---|---|---|---|
| Customer list | open, tabs, page, sort, search | `GET /api/customers?tab&origin&q&page&per_page` | CustomerController@index (PartyListQuery) | customers, customer_addresses, leads, consignees, consignee_customer |
| Customer list | filter drawer | `GET /api/customers/filter-options` | @filterOptions (PartyListQuery::facetCounts) | customers, customer_addresses |
| Add / Edit Customer | open form | `GET /api/customers/master-bundle?packed=1` | @masterBundle | masters |
| Add / Edit Customer | GST check | `GET /api/customers/gst-available` | @gstAvailable | customers |
| Customer view | detail and tabs | `GET /api/customers/{id}`, `/{id}/bank-accounts`, `/{id}/documents`, `/{id}/gst-scrutiny`, `/{id}/owners` | @show, PartyBankAccountController, CustomerDocumentController, @indexGstScrutiny, CustomerOwnerController | customers + children |
| Customer → Map Consignee | link / unlink | `POST /customers/{id}/map-consignees`, `DELETE /customers/{id}/consignees/{c}` | @mapConsignees / @unmapConsignee | consignee_customer |
| Customer list | import / export | `/customers/import`, `/customers/export`, `/customers/import/template` | SalesPartyBulkController | customers |

## Consignee

| Screen | User action | API | Controller@method | Main tables |
|---|---|---|---|---|
| Consignee list | open, origin tab, page, sort, search | `GET /api/consignees?origin&q&page&per_page` | ConsigneeController@index (PartyListQuery) | consignees, consignee_addresses, consignee_customer, customers |
| Consignee list | filter drawer | `GET /api/consignees/filter-options` | @filterOptions | consignees, consignee_addresses, consignee_customer |
| Add Consignee | customer picker (server search) | `GET /api/customers?tab=all&origin&q&sort=name_asc&per_page=50` | CustomerController@index | customers |
| Consignee → Linked Customers | open | `GET /api/customers?tab=all&origin&ids=…&per_page=200` + `GET /api/customers?tab=all&origin&per_page=1` (count) | CustomerController@index | customers |
| Consignee → Linked Customers | link / unlink | `POST /consignees/{id}/map-customer`, `DELETE /consignees/{id}/customers/{c}` | ConsigneeController | consignee_customer |
| Consignee view | detail and tabs | `GET /api/consignees/{id}`, bank-accounts, documents, gst-scrutiny, owners | ConsigneeController@show and child controllers | consignees + children |
| Consignee list | import / export | `/consignees/import`, `/consignees/export` | SalesPartyBulkController | consignees |

## Service

| Screen | User action | API | Controller@method | Main tables |
|---|---|---|---|---|
| Service list | open, page, search, filters | `GET /api/p2p/services?page&per_page&q…` | P2p\ServiceController@index | p2p_services (+ category, segment, hsn, uom, condition, p2p_service_suppliers, vendors) |
| Service list | KPI cards | `GET /api/p2p/services/stats` | @stats | p2p_services |
| Service list | filter drawer | `GET /api/p2p/services/filter-options` | @filterOptions | p2p_services + masters |
| Add / Edit Service | open form | `GET /api/p2p/services/master-bundle`, `/next-code`, `/supplier-pool` | @masterBundle / @nextCodePreview / @supplierPool | masters, vendors |
| Add / Edit Service | save | `POST /step/core`, `PUT /{id}/step/suppliers` | @storeCore / @storeSuppliers | p2p_services, p2p_service_suppliers |
| Service view | detail, suppliers tab | `GET /api/p2p/services/{id}`, `/{id}/suppliers` | @show / @suppliers | p2p_services, p2p_service_suppliers |
| Service list | status change | `PATCH /{id}/status`, `/{id}/suppliers/{map}/status` | @updateStatus / @updateSupplierStatus | p2p_services |

## Supplier

| Screen | User action | API | Controller@method | Main tables |
|---|---|---|---|---|
| Supplier list | open, scope / kind tabs, page, search | `GET /api/vendors?scope&kind&q&page&per_page` | VendorController@index (SupplierListQuery) | vendors, vendor_addresses, master_countries, vendor_vendor_types, master_vendor_types, vendor_segments, clm_segments, vendor_compliance |
| Supplier list | filter drawer | `GET /api/vendors/filter-options` | SupplierManagementController@filterOptions (SupplierListQuery::facets) | as above + vendor_product_mappings, p2p_service_suppliers |
| Add / Edit Supplier | open form | `GET /api/vendors/master-bundle`, `/master-bundle/states` | VendorController@masterBundle | masters |
| Add / Edit Supplier | save steps | `POST /vendors/step/identity`, `PUT /{id}/step/contacts`, `/step/kyc`, `/step/products`, `/step/services` | VendorController | vendors + children |
| Supplier view | detail and tabs | `GET /api/vendors/{id}`, bank-accounts, gst-scrutiny, product-mappings, service-mappings, mapped-items, purchase-orders | VendorController / SupplierManagementController | vendors + children, p2p_purchase_orders |
| Supplier list | compliance status | (inside list / filters) | SupplierCompliance::cachedStatuses | vendor_compliance (stored, trigger-invalidated), segment_doc_uploads, clm_signature_requests, clm_segment_rules |
| Supplier list | import / export | `/vendors/import`, `/vendors/export`, `/vendors/{id}/export` | SupplierManagementController | vendors |

## Shared components used by the five modules

- Backend: `App\Support\JsonEagerLoad`, `EmbeddedRelations`, `JsonRelations`, `JsonBatch` (several reads in one round trip), `MasterBundleCache`, `SegmentGuard`, `RelatedIn` (new, see CHANGED_FILES_REPORT.md), `PartyListQuery`, `SupplierListQuery`, `SupplierCompliance`.
- Frontend: master-kit (`MasterPicker`, `MasterPopup`, `MasterTable`, `TableFooter`), `usePartyList`, `PartyListKit`, `AddCustomerModal` (Customer and Consignee form), `PartyLinkedCustomers`, `api.ts` (axios, bearer token, branch_id injection).
