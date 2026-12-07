# API Performance Report — Cross Border Command (Kryptone)

**Date:** 02-Dec-2026  **Branch scanned:** `kryptone-dev`  **Prepared by:** Durgesh Urkude

---

## 1. Summary

Every `GET /api/*` endpoint in the system was called and measured: response time, SQL query count and response size.

| Metric | Value |
|---|---|
| GET endpoints in the system | 451 |
| Endpoints measured | 353 (the other 98 are external integrations or need records that don't exist locally — see §8) |
| Median response time | **34 ms** |
| 90th percentile | 203 ms |
| Endpoints slower than 300 ms | **22** |
| Endpoints slower than 1 second | **7** |
| Endpoints returning HTTP 500 (bugs) | 2 |

**Conclusion.** Most of the system is fast. The slow endpoints come from **three root causes** (§3). All three are fixable in code without any infrastructure change. Fixing them should bring the 7 endpoints that take over 1 second down to roughly 150–300 ms (an estimate, to be confirmed by re-measuring after each fix).

> **Note on data volume.** The local database is small (432 employees, 1,105 candidates, ~10,000 CLM authorities, 46 products). In production, two of the causes grow with the data: N+1 queries (one extra query per row) and lists without pagination (the whole table on every call). **Production response times for these endpoints will be worse than the figures below.**

---

## 2. The slowest APIs (over 1 second)

| # | Module | API | Time | Queries | Response | Root cause |
|---|---|---|---:|---:|---:|---|
| 1 | CLM | `GET /api/clm/clause-library` | **4.9 s** | 17 | 893 KB | Whole list returned, no pagination |
| 2 | CLM | `GET /api/clm/segment-rules/bootstrap` | **4.0 s** | 10 | **3.7 MB** | All data in one call |
| 3 | CLM | `GET /api/clm/authorities` | **2.5 s** | 16 | **3.7 MB** | 10,000 rows, no pagination |
| 4 | HRMS | `GET /api/employees` | **2.2 s** | 39 | 2.0 MB | All employees, each with heavy computed fields |
| 5 | Billing | `GET /api/payments/{payment}/invoice/download` | 1.8 s | 4 | PDF | PDF generated on every download |
| 6 | HRMS | `GET /api/my-team/employees` | **1.7 s** | **407** | 600 KB | N+1 — photo looked up per employee |
| 7 | Payroll | `GET /api/salary-structures` | **1.4 s** | **457** | 237 KB | N+1 — employee loaded per row |

In items 1–4, **less than 6 % of the time is spent in the database** (for example, clause-library spends 107 ms in the DB out of 4,932 ms). The remaining time goes on building PHP models and the JSON response for thousands of rows, and on transferring megabytes to the browser.

---

## 3. Root causes and solutions

### 3.1 N+1 queries — highest priority, smallest change

**What happens.** In [`app/Models/Employee.php`](../app/Models/Employee.php), `$appends` contains three computed fields, and each one runs **its own database query for every employee**:

| Appended field | Query it runs per employee |
|---|---|
| `photo_url` | `photoDocument()->first()` → `employee_documents` |
| `other_assets_resolved` | `Assets::whereIn('id', …)` |
| `ancillary_roles_resolved` | `Roles::whereIn('id', …)` |

`encrypted_id` is also appended. It runs `Crypt::encryptString` for every row, which costs CPU.

Every API that returns a list of employees therefore runs one extra query per employee. Separately, `SalaryStructureController::serialize()` reads `$s->employee->pf_type` for every row without eager loading.

**Evidence (from the scan):**

| API | Queries | Same query repeated | Repeated query |
|---|---:|---:|---|
| `GET /api/my-team/employees` | 407 | 397 | `select * from employee_documents where employee_documents.employee_id = ? and employee_doc…` |
| `GET /api/salary-structures` | 457 | 453 | `select * from employees where employees.id = ? and employees.deleted_at is null limit N` |
| `GET /api/recruitments` | 109 | 96 | `select * from employee_documents where employee_documents.employee_id = ? and employee_doc…` |
| `GET /api/clm/tnc-library` | 144 | 84 | `select id from products where client_id = ? and segment_id in (…) and products.deleted_at …` |
| `GET /api/attendance` | 109 | 50 | `select * from employee_documents where employee_documents.employee_id = ? and employee_doc…` |
| `GET /api/recruitments/overview` | 45 | 20 | `select * from employee_documents where employee_documents.employee_id = ? and employee_doc…` |
| `GET /api/hr-document-signatures` | 44 | 30 | `select * from employee_documents where employee_documents.employee_id = ? and employee_doc…` |

**Fix.**
1. In the list endpoints, eager-load the photo with `->with('photoDocument')`. Resolve assets and roles for the whole page with one query each, instead of one query per employee.
2. In `SalaryStructureController@index`, load the employees up front with `->with('employee:id,pf_type')`.
3. Leave `encrypted_id` out of list responses that don't use it.
4. In `ClmTncController`, look up the products for all T&C rows in one query instead of one query per row.

**Expected result:** `my-team/employees` drops from 407 to about 10 queries, and `salary-structures` from 457 to about 3. Response time should fall from 1.4–1.7 s to about 200 ms (estimate).

### 3.2 Lists without pagination — biggest time saving

**What happens.** Most of these endpoints already accept `per_page`, but the frontend never sends it, so the whole table is returned on every call:

| API | Rows / size returned | Frontend sends `per_page`? |
|---|---|---|
| `/api/clm/authorities` | ~10,000 rows, 3.7 MB | No (14 call sites) |
| `/api/clm/segment-rules/bootstrap` | 3.7 MB | No |
| `/api/clm/clause-library` | 893 KB | Only 1 of 15 call sites |
| `/api/clm/clause-types` | 455 KB | No |
| `/api/clm/tnc-library` | 430 KB | No |
| `/api/candidates` | 1,105 rows, 936 KB | No |
| `/api/employees` | 432 employees, 2 MB | 2 of 16 call sites |

**Fix.**
1. Frontend: send `page` and `per_page` (25 or 50) from the list pages.
2. Backend: use a default page size when `per_page` is missing, so that no request returns the whole table.
3. Dropdowns and pickers need far less data: use a light endpoint or `?fields=id,name`, with search as the user types.
4. `segment-rules/bootstrap`: split it into smaller calls, or `select` only the columns the screen uses.

**Expected result:** 2.5–4.9 s comes down to under 300 ms (estimate).

### 3.3 Repeated lookups and no caching

| Issue | Where | Fix |
|---|---|---|
| `Module::where('slug', …)` runs a query on every request | **31 places in 24 files** | Move it into one helper with a static (per-request) cache |
| Dashboard stats run 91 separate `count(*)` queries | `DashboardController@clientStats` | Combine them into a few queries (`count(*) FILTER (WHERE …)`) and cache for 1–5 minutes |
| Master counts run 71 separate queries | `MasterController@counts` | Cache for a few minutes; clear the cache when a master changes |
| Invoice / signed-document PDFs are generated on every download | `PaymentController@downloadInvoice`, `HrDocumentSignatureController@downloadSignedPdf`, `HrDocumentTemplateController@downloadPdf` | Generate once, store the file, serve the stored file |
| Cache is stored in the database | CredVault endpoints (each cache read is an SQL query) | Move the cache to Redis or `file` (§4) |

---

## 4. Server and configuration

| Item | Current | Recommendation |
|---|---|---|
| `CACHE_STORE` | `database` | Redis (or `file`) — every cache read is currently an SQL query |
| `SESSION_DRIVER` | `database` | Redis — one less DB round-trip per request |
| `QUEUE_CONNECTION` | `database` | Fine. Move mail and PDF generation to queued jobs |
| Deploy steps | — | `php artisan config:cache`, `route:cache`, `event:cache`; OPcache enabled; `APP_ENV=production`, `APP_DEBUG=false` |
| Missing index | `attendances` (~17,000 rows) has no index on `client_id` / `branch_id` | Add an index on `(client_id, branch_id, attendance_date)` |
| Laravel Telescope | Loaded only when `APP_ENV=local`; the local `telescope_entries` table is **1.3 GB** | Production is not affected. Locally, run `php artisan telescope:prune` |

---

## 5. Bugs found during the scan

| API | Result |
|---|---|
| `GET /api/clients/form-bundle` | HTTP 500 |
| `GET /api/hr-document-signatures/{id}/download` | HTTP 500 |

---

## 6. Recommended order of work

| Step | Work | Effort | APIs improved |
|---|---|---|---|
| 1 | Employee N+1 + salary-structures eager loading | Small (model + 6 controllers) | my-team, salary-structures, recruitments, attendance, hr-document-signatures, employees |
| 2 | Pagination: frontend `per_page` + backend default page size | Medium (CLM, Candidates and Employees pages) | clause-library, authorities, segment-rules, clause-types, tnc-library, candidates, employees |
| 3 | Module-slug helper, dashboard and master counts caching, T&C products batch | Small | dashboard, master-counts, qpi master-bundle, onboarding bootstrap, tnc-library |
| 4 | Cache and session to Redis, `attendances` index, stored PDFs | Small (ops) | All APIs, CredVault, downloads |
| 5 | Fix the two HTTP 500 endpoints | Small | form-bundle, signed download |

After each step, re-run the same scan and record the before/after timings.

---

## 7. Full list — every API slower than 150 ms or running 40+ queries

*Total ms* = full request time. *DB ms* = time spent in SQL. *Used in* = frontend files that call the API (`resources/js/…`).

| # | Module | API | Controller@method | Used in (frontend) | Total ms | DB ms | Queries | KB | Cause |
|---|---|---|---|---|---:|---:|---:|---:|---|
| 1 | CLM | `GET /api/clm/clause-library` | `ClmClauseController@libraryIndex` | `components/App.tsx`<br>`pages/MasterDashboard.tsx`<br>`pages/clm/document-masters/ClmClauseInsertPanel.tsx`<br>`pages/clm/document-masters/ClmClauseLibraryPage.tsx`<br>`utils/routeAccess.ts`<br>`utils/routePrefetch.ts`<br>+1 more | 4932 | 107 | 17 | 893 | large response (893 KB), no pagination |
| 2 | CLM | `GET /api/clm/segment-rules/bootstrap` | `ClmSegmentRuleController@bootstrap` | `pages/clm/compliance/ClmDcpPage.tsx` | 3995 | 72 | 10 | 3692 | large response (3692 KB), no pagination |
| 3 | CLM | `GET /api/clm/authorities` | `ClmAuthorityController@index` | `pages/clm/compliance/ClmAuthorityPage.tsx`<br>`pages/clm/compliance/ClmDdModal.tsx`<br>`pages/clm/compliance/ClmDdPage.tsx`<br>`pages/clm/compliance/ClmKycModal.tsx`<br>`pages/clm/compliance/ClmKycPage.tsx`<br>`pages/clm/compliance/ClmQcModal.tsx`<br>+3 more | 2524 | 131 | 16 | 3772 | large response (3772 KB), no pagination |
| 4 | HRMS | `GET /api/employees` | `EmployeeController@index` | `components/App.tsx`<br>`components/BatchPaymentModal.tsx`<br>`components/PaymentDisbursementModal.tsx`<br>`components/ui/EmployeePicker.tsx`<br>`pages/MyTeam.tsx`<br>`pages/employee-onboarding/HrEmployeeOnboarding.tsx`<br>+16 more | 2218 | 84 | 39 | 2080 | large response (2080 KB), no pagination |
| 5 | Billing | `GET /api/payments/{payment}/invoice/download` | `PaymentController@downloadInvoice` | not found in frontend | 1766 | 4 | 4 | 0 | file / PDF generated on every request |
| 6 | HRMS | `GET /api/my-team/employees` | `MyTeamController@employees` | `pages/MyTeam.tsx`<br>`pages/employee/EmployeeProfile.tsx` | 1688 | 527 | 407 | 600 | N+1 — one query repeated 397×; large response (600 KB), no pagination |
| 7 | Payroll | `GET /api/salary-structures` | `SalaryStructureController@index` | `components/SalaryHistoryModal.tsx`<br>`components/SalaryStructureModal.tsx`<br>`pages/employee-onboarding/HrEmployeeOnboarding.tsx`<br>`pages/employee/EmployeeProfile.tsx`<br>`pages/hrms/HrEmployees.tsx` | 1385 | 807 | 457 | 237 | N+1 — one query repeated 453× |
| 8 | Dashboard | `GET /api/dashboard/client-stats` | `DashboardController@clientStats` | `pages/dashboard/BranchDashboard.tsx`<br>`pages/dashboard/ClientDashboard.tsx` | 893 | 99 | 91 | 16 | 91 separate queries |
| 9 | P2P | `GET /api/p2p/spi/sticker-preview` | `SpiBoxController@stickerPreview` | not found in frontend | 854 | 0 | 0 | 22 | file / PDF generated on every request |
| 10 | HRMS | `GET /api/hr-document-signatures/{id}/download-pdf` | `HrDocumentSignatureController@downloadSignedPdf` | `components/EvidenceVaultModal.tsx`<br>`pages/Inbox.tsx`<br>`pages/employee-onboarding/HrEmployeeOnboarding.tsx`<br>`pages/employee/EmployeeProfile.tsx`<br>`pages/hrms/HrExitManagement.tsx` | 728 | 12 | 12 | 0 | file / PDF generated on every request |
| 11 | CLM | `GET /api/clm/diagnosis-resolution` | `ClmDiagnosisResolutionController@index` | `components/App.tsx`<br>`pages/clm/command-center/ClmDiagnosisResolutionPage.tsx`<br>`utils/routeAccess.ts`<br>`utils/routePrefetch.ts`<br>`velzon/Layouts/LayoutMenuData.tsx` | 580 | 52 | 35 | 18 | heavy processing in PHP |
| 12 | CLM | `GET /api/clm/regulatory-defense` | `ClmRegulatoryDefenseFileController@index` | `components/App.tsx`<br>`pages/clm/command-center/ClmRegulatoryDefenseFilePage.tsx`<br>`utils/routeAccess.ts`<br>`utils/routePrefetch.ts`<br>`velzon/Layouts/LayoutMenuData.tsx` | 554 | 44 | 42 | 3 | 42 separate queries |
| 13 | CLM | `GET /api/clm/clause-types` | `ClmClauseController@typesIndex` | `pages/clm/document-masters/ClmClauseInsertPanel.tsx`<br>`pages/clm/document-masters/ClmClauseLibraryPage.tsx` | 505 | 24 | 5 | 456 | large response (456 KB), no pagination |
| 14 | HRMS | `GET /api/candidates` | `CandidateController@index` | `components/App.tsx`<br>`pages/recruitment/HrCandidates.tsx`<br>`pages/recruitment/HrRecruitment.tsx`<br>`velzon/helpers/url_helper.ts` | 474 | 18 | 7 | 936 | large response (936 KB), no pagination |
| 15 | CLM | `GET /api/clm/buyer-profile` | `ClmBuyerProfileController@index` | `components/App.tsx`<br>`pages/clm/command-center/useClmAnalyticsData.ts`<br>`pages/clm/operations/ClmBuyerProfilePage.tsx`<br>`utils/routeAccess.ts`<br>`utils/routePrefetch.ts`<br>`velzon/Layouts/LayoutMenuData.tsx` | 434 | 64 | 29 | 13 | heavy processing in PHP |
| 16 | HRMS | `GET /api/recruitments` | `RecruitmentController@index` | `pages/employee/EmployeeProfile.tsx`<br>`pages/recruitment/HrRecruitment.tsx` | 422 | 152 | 109 | 115 | N+1 — one query repeated 96× |
| 17 | Masters | `GET /api/master-counts` | `MasterController@counts` | `pages/MasterDashboard.tsx` | 388 | 242 | 71 | 4 | 71 separate queries |
| 18 | CLM | `GET /api/clm/tnc-library` | `ClmTncController@libraryIndex` | `pages/clm/document-masters/ClmTncPage.tsx`<br>`pages/clm/document-masters/ClmTncWizardModal.tsx` | 336 | 151 | 144 | 431 | N+1 — one query repeated 84×; large response (431 KB), no pagination |
| 19 | HRMS | `GET /api/hr-document-templates/{id}/download-pdf` | `HrDocumentTemplateController@downloadPdf` | `pages/hrms/HrDocumentTemplates.tsx` | 334 | 9 | 13 | 15 | file / PDF generated on every request; cache stored in DB (each read = 1 query) |
| 20 | CredVault | `GET /api/credvault/dashboard` | `CredVaultController@dashboard` | pages/credvault/cvApi.ts (base `/credvault`) | 318 | 70 | 48 | 13 | 48 separate queries; cache stored in DB (each read = 1 query) |
| 21 | HRMS | `GET /api/attendance` | `AttendanceController@index` | `components/App.tsx`<br>`pages/hrms/HrDashboard.tsx`<br>`pages/hrms/HrPayroll.tsx`<br>`pages/hrms/HrRegularizationRequests.tsx`<br>`utils/routeAccess.ts`<br>`utils/routePrefetch.ts`<br>+3 more | 312 | 126 | 109 | 72 | N+1 — one query repeated 50× |
| 22 | Billing | `GET /api/plans` | `PlanController@index` | `components/App.tsx`<br>`pages/Payments.tsx`<br>`pages/branch/BranchForm.tsx`<br>`pages/plan/AddPlan.tsx`<br>`pages/plan/PlanSelection.tsx`<br>`pages/plan/Plans.tsx`<br>+3 more | 300 | 11 | 5 | 86 | heavy processing in PHP |
| 23 | Sales | `GET /api/customers/master-bundle` | `CustomerController@masterBundle` | `pages/sales/core-masters/consignee/AddConsigneeModal.tsx`<br>`pages/sales/core-masters/consignee/SalesConsignee.tsx`<br>`pages/sales/core-masters/customer/AddCustomerModal.tsx`<br>`pages/sales/core-masters/customer/SalesCustomers.tsx`<br>`pages/sales/opportunity-pipeline/AddNewLeadModal.tsx` | 299 | 130 | 18 | 102 | cache stored in DB (each read = 1 query) |
| 24 | HRMS | `GET /api/employees/onboarding-form-bootstrap` | `EmployeeController@onboardingFormBootstrap` | `pages/employee-onboarding/HrEmployeeOnboarding.tsx` | 278 | 112 | 47 | 46 | 47 separate queries |
| 25 | HRMS | `GET /api/attendance/daily-view` | `AttendanceController@dailyView` | `pages/hrms/HrAttendance.tsx` | 276 | 47 | 16 | 184 | heavy processing in PHP |
| 26 | P2P | `GET /api/vendors/master-bundle` | `VendorController@masterBundle` | `pages/p2p/p2p-master-management/supplier-management/AddVendorModal.tsx`<br>`pages/p2p/p2p-master-management/supplier-management/Vendors.tsx`<br>`pages/vendors/Vendors.tsx` | 267 | 121 | 19 | 106 | cache stored in DB (each read = 1 query) |
| 27 | Sales | `GET /api/sales/qpi/master-bundle` | `QuotationController@qpiMasterBundle` | `pages/sales/opportunity-pipeline/SalesQPI.tsx` | 254 | 69 | 53 | 203 | 53 separate queries |
| 28 | CredVault | `GET /api/credvault/exports/preview` | `CredVaultController@exportPreview` | pages/credvault/cvApi.ts (base `/credvault`) | 231 | 42 | 24 | 1 | cache stored in DB (each read = 1 query) |
| 29 | CredVault | `GET /api/credvault/normal-vault/credentials` | `NormalVaultController@index` | pages/credvault/cvApi.ts (base `/credvault`) | 229 | 47 | 27 | 9 | cache stored in DB (each read = 1 query) |
| 30 | Admin | `GET /api/branches/form-bundle` | `BranchController@formBundle` | `pages/branch/BranchForm.tsx`<br>`pages/branch/Branches.tsx` | 222 | 101 | 10 | 134 | cache stored in DB (each read = 1 query) |
| 31 | CredVault | `GET /api/credvault/policies` | `CredVaultController@policies` | pages/credvault/cvApi.ts (base `/credvault`) | 202 | 44 | 30 | 8 | cache stored in DB (each read = 1 query) |
| 32 | Billing | `GET /api/subscription/plans` | `SubscriptionController@plans` | `pages/plan/PlanSelection.tsx` | 191 | 5 | 5 | 86 | heavy processing in PHP |
| 33 | CredVault | `GET /api/credvault/credentials/{id}` | `CredVaultController@show` | pages/credvault/cvApi.ts (base `/credvault`) | 188 | 29 | 24 | 2 | cache stored in DB (each read = 1 query) |
| 34 | CredVault | `GET /api/credvault/critical-vault/credentials` | `CriticalVaultController@index` | pages/credvault/cvApi.ts (base `/credvault`) | 179 | 34 | 27 | 1 | cache stored in DB (each read = 1 query) |
| 35 | CredVault | `GET /api/credvault/credentials/{id}/activity` | `CredVaultController@activity` | pages/credvault/cvApi.ts (base `/credvault`) | 172 | 38 | 27 | 1 | cache stored in DB (each read = 1 query) |
| 36 | Payroll | `GET /api/salary-structures/employees` | `SalaryStructureController@employees` | `pages/hrms/HrPayroll.tsx` | 170 | 41 | 13 | 85 | heavy processing in PHP |
| 37 | P2P | `GET /api/vendors` | `VendorController@index` | `components/App.tsx`<br>`pages/clm/operations/ClmCtcForm.tsx`<br>`pages/p2p/p2p-master-management/product-management/AddProductModal.tsx`<br>`pages/p2p/p2p-master-management/supplier-management/Vendors.tsx`<br>`pages/p2p/payment-management/payment-request/PaymentRequestDetail.tsx`<br>`pages/vendors/Vendors.tsx`<br>+1 more | 166 | 51 | 31 | 24 | heavy processing in PHP |
| 38 | CredVault | `GET /api/credvault/credentials` | `CredVaultController@index` | `pages/credvault/critical/cvData.ts` | 164 | 40 | 29 | 9 | cache stored in DB (each read = 1 query) |
| 39 | P2P | `GET /api/p2p/form-masters` | `SourcingController@formMasters` | `pages/p2p/procurement-management/bulk-sourcing/EditSupplierPriceModal.tsx`<br>`pages/p2p/procurement-management/bulk-sourcing/MapSupplierModal.tsx`<br>`pages/p2p/procurement-management/sourcing-tracker/formMasters.ts` | 163 | 37 | 10 | 100 | heavy processing in PHP |
| 40 | CLM | `GET /api/clm/supplier-profile` | `ClmSupplierProfileController@index` | `components/App.tsx`<br>`pages/clm/command-center/useClmAnalyticsData.ts`<br>`pages/clm/operations/ClmSupplierProfilePage.tsx`<br>`utils/routeAccess.ts`<br>`utils/routePrefetch.ts`<br>`velzon/Layouts/LayoutMenuData.tsx` | 161 | 18 | 16 | 4 | heavy processing in PHP |
| 41 | HRMS | `GET /api/employees/{employee}/exit/direct-reports` | `ExitController@directReports` | `pages/hrms/HrExitManagement.tsx`<br>`pages/hrms/exit/ReportingManagerDependencyModal.tsx` | 160 | 38 | 13 | 68 | heavy processing in PHP |
| 42 | HRMS | `GET /api/employees/{employee}/exit/document-bundle` | `ExitDocumentBundleController@show` | `pages/hrms/HrExitManagement.tsx` | 159 | 61 | 30 | 10 | heavy processing in PHP |
| 43 | HRMS | `GET /api/employees/onboarding-stats` | `EmployeeController@onboardingStats` | `pages/employee-onboarding/HrEmployeeOnboarding.tsx` | 157 | 14 | 7 | 0 | heavy processing in PHP |
| 44 | HRMS | `GET /api/employees/{employee}/exit/overview` | `ExitDocumentBundleController@overview` | `pages/hrms/HrExitManagement.tsx` | 142 | 78 | 52 | 4 | 52 separate queries |
| 45 | HRMS | `GET /api/recruitments/overview` | `RecruitmentBundleController@overview` | `pages/recruitment/HrRecruitment.tsx` | 128 | 56 | 45 | 28 | N+1 — one query repeated 20× |
| 46 | HRMS | `GET /api/hr-document-signatures` | `HrDocumentSignatureController@index` | `components/EvidenceVaultModal.tsx`<br>`pages/employee-onboarding/HrEmployeeOnboarding.tsx`<br>`pages/employee/EmployeeProfile.tsx`<br>`pages/hrms/HrExitManagement.tsx`<br>`pages/hrms/doc-templates/DocGenerateModal.tsx`<br>`pages/hrms/doc-templates/GenerateDocument.tsx` | 127 | 37 | 44 | 108 | N+1 — one query repeated 30× |
| 47 | Dashboard | `GET /api/dashboard/admin-stats` | `DashboardController@adminStats` | `pages/dashboard/AdminDashboard.tsx` | 87 | 44 | 49 | 3 | 49 separate queries |

---

## 8. Method

- **What was called:** every `GET /api/*` route, through the Laravel HTTP kernel, authenticated as a client admin (organisation 1).
- **Route parameters:** filled with a real record id from the local database.
- **Safety:** each call ran inside a database transaction that was rolled back afterwards. Outbound HTTP, mail and queue were faked.
- **Skipped (98 endpoints):**
  - routes that call external services: Zoho, Google, Razorpay, IndiaMART, eSSL, sync, backup, OAuth and webhooks
  - routes whose parameter had no matching record locally
- **What was recorded for each call:** total time, DB time, number of SQL queries, the most repeated query (which reveals N+1), and the response size.
- **Environment:** local machine (PHP / PostgreSQL), Telescope active. Compare the figures with each other; absolute production times will differ.
