# Dev Server — Master List & Super Admin Entries

| Field | Value |
|---|---|
| Server | dev.kryptone.ai |
| Date | 24 Nov 2026 |
| Logged in as | admin@saas.com (super_admin) |
| Masters found in code | 69 |
| Masters reachable via API | 57 |
| Masters that have super-admin entries | 43 |
| Total super-admin entries | 674 |

> **What counts as a "super-admin entry" here:** a row actually created by a super_admin login (`creator_user_type = super_admin`, almost always global / client_id NULL). Most business masters carry exactly **10** such demo-seed rows.
>
> **Note — a different kind of global row:** some masters also have migration-seeded *system* rows that show **"Created by —"** (no creator, `is_system = true`), e.g. `customer_types` Wholesaler & Retailer. These are NOT counted below (no super_admin creator) and the app blocks deleting/editing them. That is why `customer_types` shows 0 here even though Wholesaler/Retailer are global.

## 1. All Masters (dev)

| # | Master slug | Total entries | Super-admin entries |
|---|---|---|---|
| 1 | `address_types` | 3 | 0 |
| 2 | `advance_payment_rules` | 13 | 10 |
| 3 | `applicable_types` | 14 | 10 |
| 4 | `approval_authority` | 14 | 10 |
| 5 | `asset_categories` | 17 | 10 |
| 6 | `assets` | 67 | 10 |
| 7 | `bank_accounts` | 17 | 10 |
| 8 | `company` | 18 | 10 |
| 9 | `compliance_behaviours` | 18 | 10 |
| 10 | `conditions` | 24 | 10 |
| 11 | `countries` | 258 | 250 |
| 12 | `currencies` | 18 | 10 |
| 13 | `customer_classifications` | 14 | 0 |
| 14 | `customer_types` | 13 | 0 |
| 15 | `departments` | 43 | 10 |
| 16 | `designations` | 7 | 5 |
| 17 | `deviation_reason` | 12 | 10 |
| 18 | `digital_twin` | 11 | 10 |
| 19 | `document_type` | 15 | 10 |
| 20 | `exchange_rate_log` | 18 | 9 |
| 21 | `expense_category` | 86 | 0 |
| 22 | `freezers` | 10 | 10 |
| 23 | `goods_service_flag` | 14 | 10 |
| 24 | `gst_percentage` | 30 | 10 |
| 25 | `haz_class` | 20 | 10 |
| 26 | `hsn_codes` | 68 | 0 |
| 27 | `incoterms` | 13 | 10 |
| 28 | `kpis` | 12 | 0 |
| 29 | `leave_plan` | 196 | 0 |
| 30 | `leave_type` | 120 | 0 |
| 31 | `license_name` | 13 | 10 |
| 32 | `match_exception` | 16 | 10 |
| 33 | `overtime_rates` | 5 | 5 |
| 34 | `packaging_material` | 26 | 10 |
| 35 | `payment_terms` | 13 | 10 |
| 36 | `port_of_discharge` | 15 | 10 |
| 37 | `port_of_loading` | 13 | 10 |
| 38 | `procurement_category` | 13 | 10 |
| 39 | `pt_slabs` | 108 | 0 |
| 40 | `rack_type_master` | 11 | 10 |
| 41 | `racks` | 2 | 2 |
| 42 | `risk_levels` | 71 | 0 |
| 43 | `roles` | 53 | 13 |
| 44 | `segments` | 318 | 0 |
| 45 | `service_categories` | 59 | 0 |
| 46 | `shelf_master` | 2 | 2 |
| 47 | `sourcing_type` | 13 | 10 |
| 48 | `state_codes` | 46 | 38 |
| 49 | `supplier_category` | 0 | 0 |
| 50 | `temp_class_master` | 10 | 10 |
| 51 | `trigger_point` | 10 | 0 |
| 52 | `uom` | 29 | 10 |
| 53 | `vendor_behaviour` | 28 | 10 |
| 54 | `vendor_directory` | 10 | 10 |
| 55 | `vendor_types` | 55 | 10 |
| 56 | `warehouse_master` | 18 | 10 |
| 57 | `zone_master` | 11 | 10 |

### Masters not available via the generic master API

| Master slug | Reason |
|---|---|
| `clm.agreements` | Served by the dedicated CLM module endpoint, not `/master/{slug}` |
| `clm.authority` | Served by the dedicated CLM module endpoint, not `/master/{slug}` |
| `clm.clause_library` | Served by the dedicated CLM module endpoint, not `/master/{slug}` |
| `clm.due_diligence` | Served by the dedicated CLM module endpoint, not `/master/{slug}` |
| `clm.kyc` | Served by the dedicated CLM module endpoint, not `/master/{slug}` |
| `clm.quality_docs` | Served by the dedicated CLM module endpoint, not `/master/{slug}` |
| `clm.terms_conditions` | Served by the dedicated CLM module endpoint, not `/master/{slug}` |
| `clm.trade_documents` | Served by the dedicated CLM module endpoint, not `/master/{slug}` |
| `clm.trade_licenses` | Served by the dedicated CLM module endpoint, not `/master/{slug}` |
| `organization_types` | Endpoint errors (500 — missing `client` relationship in code) |
| `product_flags` | Served by the Inventory module endpoint, not `/master/{slug}` |
| `states` | Large geographic reference master (thousands of seeded rows) — run did not page through it fully; treat like `countries`/`state_codes` (super-admin seed data) |

## 2. Entries created by Super Admin

### `advance_payment_rules` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Job Worker | Active | Global (all clients) |
| 19 | Distributor | Active | Global (all clients) |
| 18 | Cooperative | Active | Global (all clients) |
| 17 | Broker | Active | Global (all clients) |
| 16 | Agent | Active | Global (all clients) |
| 15 | Importer | Active | Global (all clients) |
| 14 | Supplier | Active | Global (all clients) |
| 13 | Manufacturer | Active | Global (all clients) |
| 12 | Trader | Active | Global (all clients) |
| 11 | Farmer | Active | Global (all clients) |

### `applicable_types` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | CHA | Active | Global (all clients) |
| 19 | Insurance | Active | Global (all clients) |
| 18 | Carrier | Active | Global (all clients) |
| 17 | Agent | Active | Global (all clients) |
| 16 | Importer | Active | Global (all clients) |
| 15 | Exporter | Active | Global (all clients) |
| 14 | Shipper | Active | Global (all clients) |
| 13 | Notify Party | Active | Global (all clients) |
| 12 | Consignee | Active | Global (all clients) |
| 11 | Buyer | Active | Global (all clients) |

### `approval_authority` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | CEO | Active | Global (all clients) |
| 19 | CFO | Active | Global (all clients) |
| 18 | Sales Manager | Active | Global (all clients) |
| 17 | Compliance Head | Active | Global (all clients) |
| 16 | Warehouse Manager | Active | Global (all clients) |
| 15 | Finance Manager | Active | Global (all clients) |
| 14 | Finance Executive | Active | Global (all clients) |
| 13 | Director | Active | Global (all clients) |
| 12 | Purchase Manager | Active | Global (all clients) |
| 11 | Purchase Executive | Active | Global (all clients) |

### `asset_categories` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 22 | Handheld Tools | Active | Global (all clients) |
| 21 | Building | Active | Global (all clients) |
| 20 | Electronics | Active | Global (all clients) |
| 19 | Cold Storage Unit | Active | Global (all clients) |
| 18 | Machinery | Active | Global (all clients) |
| 17 | Vehicle | Active | Global (all clients) |
| 16 | Printer | Active | Global (all clients) |
| 15 | Office Furniture | Active | Global (all clients) |
| 14 | Desktop Computer | Active | Global (all clients) |
| 13 | Laptop | Active | Global (all clients) |

### `assets` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Honeywell Scanner CT40 | Active | Global (all clients) |
| 19 | Zebra ZT411 Barcode Printer | Active | Global (all clients) |
| 18 | Bluestar Cold Room 50CMT | Active | Global (all clients) |
| 17 | Toyota Forklift 8FBN25 | Active | Global (all clients) |
| 16 | Tata Ace Delivery Van | Active | Global (all clients) |
| 15 | HP LaserJet Pro M404dn | Active | Global (all clients) |
| 14 | Godrej Executive Chair | Active | Global (all clients) |
| 13 | Dell OptiPlex 7090 | Active | Global (all clients) |
| 12 | Dell Latitude 5530 | Active | Global (all clients) |
| 11 | HP EliteBook 840 G9 | Active | Global (all clients) |

### `bank_accounts` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Union Bank of India | Active | Global (all clients) |
| 19 | Kotak Mahindra Bank | Active | Global (all clients) |
| 18 | Bank of Baroda | Active | Global (all clients) |
| 17 | Federal Bank | Active | Global (all clients) |
| 16 | Canara Bank | Active | Global (all clients) |
| 15 | Punjab National Bank | Active | Global (all clients) |
| 14 | Axis Bank | Active | Global (all clients) |
| 13 | ICICI Bank | Active | Global (all clients) |
| 12 | HDFC Bank | Active | Global (all clients) |
| 11 | State Bank of India | Active | Global (all clients) |

### `company` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Bengal Pulses & Grains Ltd | Active | Global (all clients) |
| 19 | Rajasthan Handicraft Exports | Active | Global (all clients) |
| 18 | Delhi Dry Fruits Co. | Active | Global (all clients) |
| 17 | Kerala Tea Merchants Ltd | Active | Global (all clients) |
| 16 | Karnataka Coffee Exports Pvt Ltd | Active | Global (all clients) |
| 15 | Punjab Rice Millers Pvt Ltd | Active | Global (all clients) |
| 14 | Mumbai International Traders Ltd | Active | Global (all clients) |
| 13 | Chennai Spice Traders LLP | Active | Global (all clients) |
| 12 | Bharat Agro Exports Pvt Ltd | Active | Global (all clients) |
| 11 | Inorbvict Healthcare India Pvt Ltd | Active | Global (all clients) |

### `compliance_behaviours` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Watchlist | Active | Global (all clients) |
| 19 | Approved | Active | Global (all clients) |
| 18 | Cleared | Active | Global (all clients) |
| 17 | Flagged | Active | Global (all clients) |
| 16 | Conditionally Compliant | Active | Global (all clients) |
| 15 | Pending | Active | Global (all clients) |
| 14 | Exempt | Active | Global (all clients) |
| 13 | Under Review | Active | Global (all clients) |
| 12 | Non-Compliant | Active | Global (all clients) |
| 11 | Compliant | Active | Global (all clients) |

### `conditions` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Pasteurized | Active | Global (all clients) |
| 19 | Refrigerated | Active | Global (all clients) |
| 18 | Dry | Active | Global (all clients) |
| 17 | Frozen | Active | Global (all clients) |
| 16 | Cold Chain | Active | Global (all clients) |
| 15 | Ambient | Active | Global (all clients) |
| 14 | Raw | Active | Global (all clients) |
| 13 | Processed | Active | Global (all clients) |
| 12 | Fresh | Active | Global (all clients) |
| 11 | Organic | Active | Global (all clients) |

### `countries` (250)

_Large reference master — showing first 40 of 250._

| ID | Entry | Status | Scope |
|---|---|---|---|
| 3008 | New | Active | Global (all clients) |
| 2994 | Zimbabwe | Active | Global (all clients) |
| 2993 | Zambia | Active | Global (all clients) |
| 2992 | Yemen | Active | Global (all clients) |
| 2991 | Western Sahara | Active | Global (all clients) |
| 2990 | Wallis and Futuna | Active | Global (all clients) |
| 2989 | Virgin Islands (U.S.) | Active | Global (all clients) |
| 2988 | Virgin Islands (British) | Active | Global (all clients) |
| 2987 | Viet Nam | Active | Global (all clients) |
| 2986 | Venezuela | Active | Global (all clients) |
| 2985 | Vanuatu | Active | Global (all clients) |
| 2984 | Uzbekistan | Active | Global (all clients) |
| 2983 | Uruguay | Active | Global (all clients) |
| 2982 | United States Minor Outlying Islands | Active | Global (all clients) |
| 2981 | United States | Active | Global (all clients) |
| 2980 | United Kingdom | Active | Global (all clients) |
| 2979 | United Arab Emirates | Active | Global (all clients) |
| 2978 | Ukraine | Active | Global (all clients) |
| 2977 | Uganda | Active | Global (all clients) |
| 2976 | Tuvalu | Active | Global (all clients) |
| 2975 | Turks and Caicos Islands | Active | Global (all clients) |
| 2974 | Turkmenistan | Active | Global (all clients) |
| 2973 | Turkey | Active | Global (all clients) |
| 2972 | Tunisia | Active | Global (all clients) |
| 2971 | Trinidad and Tobago | Active | Global (all clients) |
| 2970 | Tonga | Active | Global (all clients) |
| 2969 | Tokelau | Active | Global (all clients) |
| 2968 | Togo | Active | Global (all clients) |
| 2967 | Timor-Leste | Active | Global (all clients) |
| 2966 | Thailand | Active | Global (all clients) |
| 2965 | Tanzania | Active | Global (all clients) |
| 2964 | Tajikistan | Active | Global (all clients) |
| 2963 | Taiwan | Active | Global (all clients) |
| 2962 | Syrian Arab Republic | Active | Global (all clients) |
| 2961 | Switzerland | Active | Global (all clients) |
| 2960 | Sweden | Active | Global (all clients) |
| 2959 | Svalbard and Jan Mayen | Active | Global (all clients) |
| 2958 | Suriname | Active | Global (all clients) |
| 2957 | Sudan | Active | Global (all clients) |
| 2956 | Sri Lanka | Active | Global (all clients) |
| … | _+210 more_ | | |

### `currencies` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Chinese Yuan | Active | Global (all clients) |
| 19 | Singapore Dollar | Active | Global (all clients) |
| 18 | Canadian Dollar | Active | Global (all clients) |
| 17 | Australian Dollar | Active | Global (all clients) |
| 16 | Japanese Yen | Active | Global (all clients) |
| 15 | UAE Dirham | Active | Global (all clients) |
| 14 | British Pound | Active | Global (all clients) |
| 13 | Euro | Active | Global (all clients) |
| 12 | US Dollar | Active | Global (all clients) |
| 11 | Indian Rupee | Active | Global (all clients) |

### `departments` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 46 | Export-Import | Active | Global (all clients) |
| 45 | Quality Control | Active | Global (all clients) |
| 44 | Warehouse | Active | Global (all clients) |
| 43 | Legal | Active | Global (all clients) |
| 42 | IT | Active | Global (all clients) |
| 41 | Purchase | Active | Global (all clients) |
| 40 | Logistics | Active | Global (all clients) |
| 39 | Accounts | Active | Global (all clients) |
| 38 | Human Resources | Active | Global (all clients) |
| 37 | Sales | Active | Global (all clients) |

### `designations` (5)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 55 | Intern / Trainee | Active | Global (all clients) |
| 54 | Employee | Active | Global (all clients) |
| 53 | Executive | Active | Global (all clients) |
| 52 | Team Leader | Active | Global (all clients) |
| 51 | Head of Department (HOD) | Active | Global (all clients) |

### `deviation_reason` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | TOL-BRCH | Active | Global (all clients) |
| 19 | PACK-CHG | Active | Global (all clients) |
| 18 | SPEC-CHG | Active | Global (all clients) |
| 17 | TAX-CORR | Active | Global (all clients) |
| 16 | DATE-EXT | Active | Global (all clients) |
| 15 | GRN-REJ | Active | Global (all clients) |
| 14 | QTY-EXCESS | Active | Global (all clients) |
| 13 | QTY-SHORT | Active | Global (all clients) |
| 12 | VND-CHG | Active | Global (all clients) |
| 11 | RATE-REV | Active | Global (all clients) |

### `digital_twin` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Hyderabad Central — Twin | Active | Global (all clients) |
| 19 | Ahmedabad West — 3D View | Active | Global (all clients) |
| 18 | Kolkata East — Overview | Active | Global (all clients) |
| 17 | Chennai Port — Live View | Active | Global (all clients) |
| 16 | Bangalore South — Heatmap | Active | Global (all clients) |
| 15 | Delhi NCR — Digital Twin | Active | Global (all clients) |
| 14 | Nagpur — Layout | Active | Global (all clients) |
| 13 | Nashik — Floor Map | Active | Global (all clients) |
| 12 | Mumbai Hub — 3D View | Active | Global (all clients) |
| 11 | Pune Main — 3D View | Active | Global (all clients) |

### `document_type` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Insurance Certificate | Active | Global (all clients) |
| 19 | Shipping Bill | Active | Global (all clients) |
| 18 | Bill of Lading | Active | Global (all clients) |
| 17 | Packing List | Active | Global (all clients) |
| 16 | Commercial Invoice | Active | Global (all clients) |
| 15 | Certificate of Analysis | Active | Global (all clients) |
| 14 | Trade License | Active | Global (all clients) |
| 13 | Aadhaar Card | Active | Global (all clients) |
| 12 | PAN Card | Active | Global (all clients) |
| 11 | GST Registration Certificate | Active | Global (all clients) |

### `exchange_rate_log` (9)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 18 | CNY | Active | Global (all clients) |
| 17 | SGD | Active | Global (all clients) |
| 16 | CAD | Active | Global (all clients) |
| 15 | AUD | Active | Global (all clients) |
| 14 | JPY | Active | Global (all clients) |
| 13 | AED | Active | Global (all clients) |
| 12 | GBP | Active | Global (all clients) |
| 11 | EUR | Active | Global (all clients) |
| 10 | USD | Superseded | Global (all clients) |

### `freezers` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Freezer Zeta | Active | Global (all clients) |
| 19 | Cold Zone D | Active | Global (all clients) |
| 18 | Cold Zone C | Active | Global (all clients) |
| 17 | Freezer Epsilon | Active | Global (all clients) |
| 16 | Freezer Delta | Active | Global (all clients) |
| 15 | Freezer Gamma | Active | Global (all clients) |
| 14 | Cold Zone B | Active | Global (all clients) |
| 13 | Cold Zone A | Active | Global (all clients) |
| 12 | Freezer Beta | Active | Global (all clients) |
| 11 | Freezer Alpha | Active | Global (all clients) |

### `goods_service_flag` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | HYB | Active | Global (all clients) |
| 19 | DIG | Active | Global (all clients) |
| 18 | CAP | Active | Global (all clients) |
| 17 | SVC-JOB | Active | Global (all clients) |
| 16 | SVC-AMC | Active | Global (all clients) |
| 15 | GDS-EXP | Active | Global (all clients) |
| 14 | GDS-IMP | Active | Global (all clients) |
| 13 | MIX | Active | Global (all clients) |
| 12 | SVC | Active | Global (all clients) |
| 11 | GDS | Active | Global (all clients) |

### `gst_percentage` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | 40.0000 | Active | Global (all clients) |
| 19 | 28.0000 | Active | Global (all clients) |
| 18 | 18.0000 | Active | Global (all clients) |
| 17 | 12.0000 | Active | Global (all clients) |
| 16 | 6.0000 | Active | Global (all clients) |
| 15 | 5.0000 | Active | Global (all clients) |
| 14 | 3.0000 | Active | Global (all clients) |
| 13 | 0.2500 | Active | Global (all clients) |
| 12 | 0.1000 | Active | Global (all clients) |
| 11 | 0.0000 | Active | Global (all clients) |

### `haz_class` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 27 | Non-Hazardous | Active | Global (all clients) |
| 26 | Corrosive | Active | Global (all clients) |
| 25 | Radioactive | Active | Global (all clients) |
| 24 | Infectious | Active | Global (all clients) |
| 23 | Toxic Substance | Active | Global (all clients) |
| 22 | Oxidizer | Active | Global (all clients) |
| 21 | Flammable Solid | Active | Global (all clients) |
| 20 | Flammable Liquid | Active | Global (all clients) |
| 19 | Flammable Gas | Active | Global (all clients) |
| 18 | Explosives | Active | Global (all clients) |

### `incoterms` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Delivered Duty Paid | Active | Global (all clients) |
| 19 | Delivered At Place | Active | Global (all clients) |
| 18 | Carriage and Insurance Paid | Active | Global (all clients) |
| 17 | Carriage Paid To | Active | Global (all clients) |
| 16 | Cost, Insurance and Freight | Active | Global (all clients) |
| 15 | Cost and Freight | Active | Global (all clients) |
| 14 | Free On Board | Active | Global (all clients) |
| 13 | Free Alongside Ship | Active | Global (all clients) |
| 12 | Free Carrier | Active | Global (all clients) |
| 11 | Ex Works | Active | Global (all clients) |

### `license_name` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | GST Registration | Active | Global (all clients) |
| 19 | Coffee Board Certificate | Active | Global (all clients) |
| 18 | Tea Board Certificate | Active | Global (all clients) |
| 17 | Plant Quarantine | Active | Global (all clients) |
| 16 | Drug Wholesale License | Active | Global (all clients) |
| 15 | MPEDA Registration | Active | Global (all clients) |
| 14 | Spices Board Certificate | Active | Global (all clients) |
| 13 | APEDA Registration | Active | Global (all clients) |
| 12 | FSSAI License | Active | Global (all clients) |
| 11 | IEC Code | Active | Global (all clients) |

### `match_exception` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | QUAL-REJ | Active | Global (all clients) |
| 19 | DOC-MIS | Active | Global (all clients) |
| 18 | CURR-MIS | Active | Global (all clients) |
| 17 | PAY-DEL | Active | Global (all clients) |
| 16 | PO-EXP | Active | Global (all clients) |
| 15 | DUP-INV | Active | Global (all clients) |
| 14 | GRN-MISS | Active | Global (all clients) |
| 13 | TAX-MIS | Active | Global (all clients) |
| 12 | RATE-VAR | Active | Global (all clients) |
| 11 | QTY-TOL | Active | Global (all clients) |

### `overtime_rates` (5)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 5 | Triple Time | Active | Global (all clients) |
| 4 | Double Time and a Half | Active | Global (all clients) |
| 3 | Double Time | Active | Global (all clients) |
| 2 | Time and a Half | Active | Global (all clients) |
| 1 | Regular Time | Active | Global (all clients) |

### `packaging_material` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Stretch Wrap | Active | Global (all clients) |
| 19 | Steel Drum | Active | Global (all clients) |
| 18 | Pallet | Active | Global (all clients) |
| 17 | Master Carton | Active | Global (all clients) |
| 16 | Corrugated Box | Active | Global (all clients) |
| 15 | Wooden Crate | Active | Global (all clients) |
| 14 | Plastic Crate | Active | Global (all clients) |
| 13 | Jute Bag | Active | Global (all clients) |
| 12 | Gunny Bag | Active | Global (all clients) |
| 11 | PP Bag | Active | Global (all clients) |

### `payment_terms` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | DP | Active | Global (all clients) |
| 19 | LC | Active | Global (all clients) |
| 18 | ADV50 | Active | Global (all clients) |
| 17 | ADV30 | Active | Global (all clients) |
| 16 | NET60 | Active | Global (all clients) |
| 15 | NET45 | Active | Global (all clients) |
| 14 | NET30 | Active | Global (all clients) |
| 13 | NET15 | Active | Global (all clients) |
| 12 | COD | Active | Global (all clients) |
| 11 | ADV100 | Active | Global (all clients) |

### `port_of_discharge` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Port of Vancouver | Active | Global (all clients) |
| 19 | Port of Sydney | Active | Global (all clients) |
| 18 | Port of Yokohama | Active | Global (all clients) |
| 17 | Port of Felixstowe | Active | Global (all clients) |
| 16 | Port of Rotterdam | Active | Global (all clients) |
| 15 | Port of Shanghai | Active | Global (all clients) |
| 14 | Port of Singapore | Active | Global (all clients) |
| 13 | Port of Los Angeles | Active | Global (all clients) |
| 12 | Port of Hamburg | Active | Global (all clients) |
| 11 | Port Jebel Ali | Active | Global (all clients) |

### `port_of_loading` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Bangalore Air Cargo | Active | Global (all clients) |
| 19 | Mumbai Air Cargo | Active | Global (all clients) |
| 18 | Delhi Air Cargo | Active | Global (all clients) |
| 17 | Tuticorin Port | Active | Global (all clients) |
| 16 | Visakhapatnam Port | Active | Global (all clients) |
| 15 | Cochin Port | Active | Global (all clients) |
| 14 | Kandla Port | Active | Global (all clients) |
| 13 | Mundra Port | Active | Global (all clients) |
| 12 | Chennai Port | Active | Global (all clients) |
| 11 | Jawaharlal Nehru Port | Active | Global (all clients) |

### `procurement_category` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | LIC | Active | Global (all clients) |
| 19 | PAC | Active | Global (all clients) |
| 18 | RAW | Active | Global (all clients) |
| 17 | CON | Active | Global (all clients) |
| 16 | CAP | Active | Global (all clients) |
| 15 | IMP | Active | Global (all clients) |
| 14 | JOB | Active | Global (all clients) |
| 13 | AMC | Active | Global (all clients) |
| 12 | SVC | Active | Global (all clients) |
| 11 | GDS | Active | Global (all clients) |

### `rack_type_master` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | PHR | Active | Global (all clients) |
| 19 | FLW | Active | Global (all clients) |
| 18 | MZN | Active | Global (all clients) |
| 17 | DRV | Active | Global (all clients) |
| 16 | SLV | Active | Global (all clients) |
| 15 | CNT | Active | Global (all clients) |
| 14 | HAZ | Active | Global (all clients) |
| 13 | CLD | Active | Global (all clients) |
| 12 | FLR | Active | Global (all clients) |
| 11 | PLT | Active | Global (all clients) |

### `racks` (2)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 4 | Third Party Warehouse | — | Global (all clients) |
| 3 | Own Warehouse | — | Global (all clients) |

### `roles` (13)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 25 | Sales Intern | Active | Global (all clients) |
| 24 | Sales Employee | Active | Global (all clients) |
| 23 | Sales Manager | Active | Global (all clients) |
| 21 | Approver | Active | Global (all clients) |
| 20 | Accountant | Active | Global (all clients) |
| 19 | Auditor | Active | Global (all clients) |
| 18 | Operator | Active | Global (all clients) |
| 17 | Director | Active | Global (all clients) |
| 16 | Viewer | Active | Global (all clients) |
| 15 | Staff | Active | Global (all clients) |
| 14 | Executive | Active | Global (all clients) |
| 13 | Manager | Active | Global (all clients) |
| 12 | Admin | Active | Global (all clients) |

### `shelf_master` (2)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 4 | 4 | Partially Used | Global (all clients) |
| 3 | H1-L1 | Under Maintenance | Global (all clients) |

### `sourcing_type` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | AUC | Active | Global (all clients) |
| 19 | BID | Active | Global (all clients) |
| 18 | CNT | Active | Global (all clients) |
| 17 | NEG | Active | Global (all clients) |
| 16 | TND | Active | Global (all clients) |
| 15 | EMG | Active | Global (all clients) |
| 14 | RC | Active | Global (all clients) |
| 13 | SPOT | Active | Global (all clients) |
| 12 | OMK | Active | Global (all clients) |
| 11 | DIR | Active | Global (all clients) |

### `state_codes` (38)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 167 | 19791 | Active | Global (all clients) |
| 165 | 19785 | Active | Global (all clients) |
| 164 | 19805 | Active | Global (all clients) |
| 163 | 19772 | Active | Global (all clients) |
| 162 | 19795 | Active | Global (all clients) |
| 161 | 19800 | Active | Global (all clients) |
| 160 | 19807 | Active | Global (all clients) |
| 159 | 19806 | Active | Global (all clients) |
| 158 | 19777 | Active | Global (all clients) |
| 157 | 19802 | Active | Global (all clients) |
| 156 | 19784 | Active | Global (all clients) |
| 155 | 19776 | Active | Global (all clients) |
| 154 | 19790 | Active | Global (all clients) |
| 153 | 19781 | Active | Global (all clients) |
| 152 | 19774 | Active | Global (all clients) |
| 151 | 19787 | Active | Global (all clients) |
| 150 | 19796 | Active | Global (all clients) |
| 149 | 19788 | Active | Global (all clients) |
| 148 | 19786 | Active | Global (all clients) |
| 147 | 19789 | Active | Global (all clients) |
| 146 | 19773 | Active | Global (all clients) |
| 145 | 19793 | Active | Global (all clients) |
| 144 | 19775 | Active | Global (all clients) |
| 142 | 19779 | Active | Global (all clients) |
| 141 | 19798 | Active | Global (all clients) |
| 140 | 19801 | Active | Global (all clients) |
| 139 | 19808 | Active | Global (all clients) |
| 138 | 19780 | Active | Global (all clients) |
| 137 | 19804 | Active | Global (all clients) |
| 121 | 19792 | Active | Global (all clients) |
| 120 | 19797 | Active | Global (all clients) |
| 119 | 19799 | Active | Global (all clients) |
| 117 | 19783 | Active | Global (all clients) |
| 116 | 19794 | Active | Global (all clients) |
| 115 | 19782 | Active | Global (all clients) |
| 114 | 19803 | Active | Global (all clients) |
| 113 | 19778 | Active | Global (all clients) |
| 74 | 12580 | Active | Global (all clients) |

### `temp_class_master` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | VAR | Active | Global (all clients) |
| 19 | INC | Active | Global (all clients) |
| 18 | HOT | Active | Global (all clients) |
| 17 | CTR | Active | Global (all clients) |
| 16 | CRY | Active | Global (all clients) |
| 15 | HAZ | Active | Global (all clients) |
| 14 | FRZ | Active | Global (all clients) |
| 13 | CLD | Active | Global (all clients) |
| 12 | RMT | Active | Global (all clients) |
| 11 | AMB | Active | Global (all clients) |

### `uom` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 26 | Dozen | Active | Global (all clients) |
| 25 | Bag | Active | Global (all clients) |
| 24 | Carton | Active | Global (all clients) |
| 23 | Box | Active | Global (all clients) |
| 22 | Piece | Active | Global (all clients) |
| 21 | Cubic Meter | Active | Global (all clients) |
| 20 | Liter | Active | Global (all clients) |
| 19 | Gram | Active | Global (all clients) |
| 18 | Metric Ton | Active | Global (all clients) |
| 17 | Kilogram | Active | Global (all clients) |

### `vendor_behaviour` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Improving | Active | Global (all clients) |
| 19 | Consistent | Active | Global (all clients) |
| 18 | Unreliable | Active | Global (all clients) |
| 17 | Reliable | Active | Global (all clients) |
| 16 | Delayed | Active | Global (all clients) |
| 15 | On-Time | Active | Global (all clients) |
| 14 | Poor | Active | Global (all clients) |
| 13 | Average | Active | Global (all clients) |
| 12 | Good | Active | Global (all clients) |
| 11 | Excellent | Active | Global (all clients) |

### `vendor_directory` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Bengal Jute Industries | Active | Global (all clients) |
| 19 | Kerala Tea Exports | Active | Global (all clients) |
| 18 | MH Packaging Solutions | Active | Global (all clients) |
| 17 | UP Pharma Suppliers | Active | Global (all clients) |
| 16 | Punjab Rice Mills | Active | Global (all clients) |
| 15 | Karnataka Coffee Exports | Active | Global (all clients) |
| 14 | Gujarat Pulses Pvt Ltd | Active | Global (all clients) |
| 13 | Spice Traders Ltd | Active | Global (all clients) |
| 12 | Agro Supplies Co. | Active | Global (all clients) |
| 11 | TechParts India Pvt Ltd | Active | Global (all clients) |

### `vendor_types` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | Service Provider | Active | Global (all clients) |
| 19 | Cooperative | Active | Global (all clients) |
| 18 | Broker | Active | Global (all clients) |
| 17 | Agent | Active | Global (all clients) |
| 16 | Importer | Active | Global (all clients) |
| 15 | Distributor | Active | Global (all clients) |
| 14 | Supplier | Active | Global (all clients) |
| 13 | Manufacturer | Active | Global (all clients) |
| 12 | Trader | Active | Global (all clients) |
| 11 | Farmer | Active | Global (all clients) |

### `warehouse_master` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | WH-010 | Active | Global (all clients) |
| 19 | WH-009 | Active | Global (all clients) |
| 18 | WH-008 | Active | Global (all clients) |
| 17 | WH-007 | Active | Global (all clients) |
| 16 | WH-006 | Active | Global (all clients) |
| 15 | WH-005 | Active | Global (all clients) |
| 14 | WH-004 | Active | Global (all clients) |
| 13 | WH-003 | Active | Global (all clients) |
| 12 | WH-002 | Active | Global (all clients) |
| 11 | WH-001 | Active | Global (all clients) |

### `zone_master` (10)

| ID | Entry | Status | Scope |
|---|---|---|---|
| 20 | ZN-010 | Active | Global (all clients) |
| 19 | ZN-009 | Active | Global (all clients) |
| 18 | ZN-008 | Active | Global (all clients) |
| 17 | ZN-007 | Active | Global (all clients) |
| 16 | ZN-006 | Active | Global (all clients) |
| 15 | ZN-005 | Active | Global (all clients) |
| 14 | ZN-004 | Active | Global (all clients) |
| 13 | ZN-003 | Active | Global (all clients) |
| 12 | ZN-002 | Active | Global (all clients) |
| 11 | ZN-001 | Active | Global (all clients) |

