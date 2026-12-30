import type { MenuItem, MenuGroup, UserRole } from './types';

export const FEATURE_FLAGS = {
  hrAttendance: true,
  // CLM Case to Case, Agreements We Sent and Agreements To Approve: off for now. Their links show the CLM stub
  // page instead (the /clm/:slug route). Set back to true to turn the three screens on again.
  clmCaseToCase: true,
};

export const PF_WAGE_CEILING = 25000;
export const PF_RATE = 0.12;
export const PF_WAGE_CEILING_LABEL = `₹${PF_WAGE_CEILING.toLocaleString('en-IN')}`;
export const PF_MAX_LABEL = `₹${Math.round(PF_WAGE_CEILING * PF_RATE).toLocaleString('en-IN')}`;

export const PF_TYPE_OPTIONS = [
  { value: 'Statutory', label: `Statutory (₹${Math.round(PF_WAGE_CEILING / 1000)}k cap)` },
  { value: 'Standard',  label: 'Standard (full basic)' },
];

export const SESSION_TIMEOUT_HOURS = 2;
export const SESSION_TIMEOUT_MS    = SESSION_TIMEOUT_HOURS * 60 * 60 * 1000;
export const SESSION_TIMEOUT_LABEL = `${SESSION_TIMEOUT_HOURS} hours`;

export const SUPER_ADMIN_MASTERS: ReadonlySet<string> = new Set([
  'master.organization_types',
  'master.countries',
  'master.states',
  'master.state_codes',
  'master.address_types',
]);

/* Masters each branch keeps for itself — the client tier does not carry them,
   so the sidebar, the top nav and the Master dashboard all hide these from a
   client admin / client user. */
export const BRANCH_ONLY_MASTERS = new Set<string>([
  'master.departments',
  'master.roles',
]);

/* The only masters a client admin / client user is shown (Master Control Center,
   the sidebar / top nav Master menu and /master/* URLs): the admin geography
   masters, which the Branch form also reads (country, state, GST state code).
   Every other master is a branch-level master and is hidden from the client tier.
   Display only: grants, the Permissions pages and the APIs are unchanged, and a
   listed master still needs can_view. */
export const CLIENT_TIER_MASTERS: ReadonlySet<string> = new Set([
  'master.countries',
  'master.states',
  'master.state_codes',
  'master.address_types',
]);

export const isClientTierUser = (userType?: string | null): boolean =>
  userType === 'client_admin' || userType === 'client_user';

/* Masters that have no card on the Master Control Center, so the permission pages
   do not list them either. The module rows stay, and a grant a user already holds
   is carried through every save unchanged (document_type, license_name and
   vendor_directory are still read by other screens through that grant). */
export const RETIRED_MASTER_PERM_SLUGS: ReadonlySet<string> = new Set([
  'master.kpis',
  'master.applicable_types',
  'master.license_name',
  'master.document_type',
  'master.payment_terms',
  'master.approval_authority',
  'master.procurement_category',
  'master.sourcing_type',
  'master.deviation_reason',
  'master.match_exception',
  'master.advance_payment_rules',
  'master.exchange_rate_log',
  'master.goods_service_flag',
  'master.vendor_directory',
  'master.supplier_category',
  'master.rack_type_master',
  'master.temp_class_master',
  'master.shelf_master',
  'master.digital_twin',
  'master.freezers',
]);

/* A category whose rows were all hidden would be drawn as an empty row with its
   own checkboxes: drop it from the shown list as well. */
export function dropEmptiedParents<T extends { id: number; parent_id: number | null }>(all: T[], shown: T[]): T[] {
  const hadKids = new Set(all.map(m => m.parent_id).filter(p => p != null));
  const hasKids = new Set(shown.map(m => m.parent_id).filter(p => p != null));
  return shown.filter(m => !hadKids.has(m.id) || hasKids.has(m.id));
}

/* The module rows still say "Vendor" where the app says "Supplier": the permission
   pages show them reworded. Display only - the rows and their slugs are untouched.
   Dev Tools is left as is; its text names Zoho Books' own vendor data. */
export function withSupplierWording<T extends { slug: string; name: string; description?: string }>(mods: T[]): T[] {
  const reword = (s: string) => s.replace(/\bVendor(s?)\b/g, 'Supplier$1').replace(/\bvendor(s?)\b/g, 'supplier$1');
  return mods.map(m => (m.slug === 'dev-tools' ? m : {
    ...m,
    name: reword(m.name),
    ...(m.description ? { description: reword(m.description) } : {}),
  }));
}

/* Masters grouped by the module that uses them. A master used across three or
   more modules sits in a Common group instead of being owned by one of them. */
export const MASTER_GROUPS: MenuGroup[] = [
  {
    id: 'master.organisation',
    label: 'Organization Master',
    icon: 'Building2',
    children: [
      { id: 'master.organization_types', icon: 'Building', label: 'Organization Types' },
      { id: 'master.company', icon: 'Building', label: 'Company Details' },
      { id: 'master.bank_accounts', icon: 'Landmark', label: 'Bank Accounts' },
      { id: 'master.departments', icon: 'Building2', label: 'Departments' },
      { id: 'master.roles', icon: 'UserCog', label: 'Roles' },
      { id: 'master.designations', icon: 'BadgeCheck', label: 'Designations' },
    ],
  },
  {
    id: 'master.geography',
    label: 'Geography & Locations',
    icon: 'Globe',
    children: [
      { id: 'master.countries', icon: 'Globe2', label: 'Countries' },
      { id: 'master.states', icon: 'Map', label: 'States' },
      { id: 'master.state_codes', icon: 'Hash', label: 'State Codes' },
      { id: 'master.address_types', icon: 'Home', label: 'Address Types' },
    ],
  },
  {
    id: 'master.hrms',
    label: 'HRMS Masters',
    icon: 'Users',
    children: [
      { id: 'master.leave_type', icon: 'CalendarOff', label: 'Leave Type Master' },
      { id: 'master.leave_plan', icon: 'CalendarRange', label: 'Leave Plan Master' },
      { id: 'master.overtime_rates', icon: 'Timer', label: 'Overtime (OT) Master' },
      { id: 'hr.holiday', icon: 'CalendarDays', label: 'Holiday Group Master' },
      { id: 'master.trigger_point', icon: 'Zap', label: 'Trigger Point Master' },
      { id: 'master.expense_category', icon: 'IndianRupee', label: 'Expense Categories' },
      { id: 'master.assets', icon: 'Briefcase', label: 'Assets' },
      { id: 'master.asset_categories', icon: 'Tags', label: 'Asset Categories' },
    ],
  },
  {
    id: 'master.sales',
    label: 'Sales Masters',
    icon: 'TrendingUp',
    children: [
      { id: 'master.customer_types', icon: 'UserSquare', label: 'Customer Category' },
      { id: 'master.customer_classifications', icon: 'Award', label: 'Customer Classifications' },
      { id: 'sales.lead_ack_master', icon: 'BadgeCheck', label: 'Lead Acknowledgement Master' },
    ],
  },
  {
    id: 'master.p2p',
    label: 'P2P Masters',
    icon: 'Handshake',
    children: [
      { id: 'master.vendor_types', icon: 'Store', label: 'Supplier Types' },
      { id: 'master.vendor_behaviour', icon: 'Activity', label: 'Supplier Behaviour' },
      { id: 'master.compliance_behaviours', icon: 'Scale', label: 'Compliance Behaviours' },
      { id: 'master.risk_levels', icon: 'Zap', label: 'Risk Levels' },
      { id: 'master.service_categories', icon: 'Tags', label: 'Service Category' },
    ],
  },
  {
    id: 'master.product',
    label: 'Product & Tax Masters',
    icon: 'Package',
    children: [
      { id: 'master.segments', icon: 'Target', label: 'Segments' },
      { id: 'master.hsn_codes', icon: 'Binary', label: 'HSN Codes' },
      { id: 'master.gst_percentage', icon: 'Percent', label: 'GST Percentages' },
      { id: 'master.currencies', icon: 'DollarSign', label: 'Currencies' },
      { id: 'master.uom', icon: 'Ruler', label: 'Units of Measurement' },
      { id: 'master.packaging_material', icon: 'Package', label: 'Packaging Materials' },
      { id: 'master.conditions', icon: 'Leaf', label: 'Product Conditions' },
      { id: 'master.haz_class', icon: 'AlertTriangle', label: 'Hazard Classifications' },
    ],
  },
  {
    id: 'master.shipment',
    label: 'Shipment & Export Masters',
    icon: 'Ship',
    children: [
      { id: 'master.incoterms', icon: 'Handshake', label: 'Incoterms' },
      { id: 'master.port_of_loading', icon: 'Anchor', label: 'Ports of Loading' },
      { id: 'master.port_of_discharge', icon: 'Ship', label: 'Ports of Discharge' },
    ],
  },
  {
    id: 'master.warehouse',
    label: 'Inventory Masters',
    icon: 'Warehouse',
    children: [
      /* The Inventory Management masters: each card opens its Inventory page. */
      { id: 'master.warehouse_master', icon: 'Warehouse', label: 'Warehouse Master' },
      { id: 'master.zone_master', icon: 'Grid3x3', label: 'Zone Master' },
      { id: 'master.racks', icon: 'Rows3', label: 'Rack Master' },
      { id: 'master.product_flags', icon: 'Flag', label: 'Product Flags Master' },
    ],
  },
  {
    /* The CLM masters: each card opens its CLM page and follows that page's own
       permission (clm.*). The Customer / Consignee KYC step reads these. */
    id: 'master.clm',
    label: 'CLM Masters',
    icon: 'ShieldCheck',
    children: [
      { id: 'clm.authority', icon: 'Award', label: 'Authority' },
      { id: 'clm.kyc', icon: 'UserCheck', label: 'KYC' },
      { id: 'clm.due_diligence', icon: 'SearchCheck', label: 'Due Diligence (DD)' },
      { id: 'clm.trade_licenses', icon: 'FileBadge', label: 'Trade Licenses' },
      { id: 'clm.quality_docs', icon: 'CheckSquare', label: 'Quality & Compliance Docs' },
      { id: 'clm.trade_documents', icon: 'Hexagon', label: 'Trade Documents' },
      { id: 'clm.agreements', icon: 'Users', label: 'Agreements' },
      { id: 'clm.terms_conditions', icon: 'List', label: 'Terms & Conditions' },
      { id: 'clm.clause_library', icon: 'BookOpen', label: 'Clause Library' },
    ],
  },
];

export const INVENTORY_GROUPS: MenuGroup[] = [
  {
    id: 'inv.master',
    label: 'Inventory Master',
    icon: 'Warehouse',
    children: [
      { id: 'master.warehouse_master', icon: 'Warehouse', label: 'Warehouse Master' },
      { id: 'master.zone_master', icon: 'Grid3x3', label: 'Zone Master' },
      { id: 'master.racks', icon: 'Rows3', label: 'Rack Master' },
      { id: 'master.product_flags', icon: 'Flag', label: 'Product Flags Master' },
    ],
  },
];

export const CREDVAULT_GROUPS: MenuGroup[] = [
  {
    id: 'cv.analytics',
    label: 'Vault Analytics',
    icon: 'LayoutDashboard',
    children: [
      { id: 'cv.dashboard', icon: 'LayoutDashboard', label: 'Vault Dashboard' },
      { id: 'cv.password_health', icon: 'HeartPulse', label: 'Password Health' },
    ],
  },
  {
    id: 'cv.management',
    label: 'Vault Management',
    icon: 'Lock',
    children: [
      { id: 'cv.my_vault', icon: 'Lock', label: 'My Vault' },
      { id: 'cv.team_vault', icon: 'Users', label: 'Team Vault' },
      { id: 'cv.critical_vault', icon: 'ShieldAlert', label: 'Critical Vault' },
    ],
  },
  {
    id: 'cv.admin',
    label: 'Vault Administration & Security',
    icon: 'ShieldCheck',
    children: [
      { id: 'cv.access_requests', icon: 'UserCheck', label: 'Access Request Management' },
      { id: 'cv.import_recovery', icon: 'DatabaseBackup', label: 'Import & Recovery' },
      { id: 'cv.audit_logs', icon: 'FileText', label: 'Audit Logs' },
      { id: 'cv.recycle_bin', icon: 'Trash2', label: 'Recycle Bin' },
    ],
  },
];

export const HR_GROUPS: MenuGroup[] = [
  {
    id: 'hr.command',
    label: 'HRMS Command Center',
    icon: 'LayoutDashboard',
    children: [
      { id: 'hr.overview', icon: 'LayoutGrid', label: 'HRMS Overview' },
    ],
  },
  {
    id: 'hr.core',
    label: 'HR Core',
    icon: 'Users',
    children: [
      { id: 'hr.recruitment', icon: 'UserPlus', label: 'Recruitment' },
      { id: 'hr.employee', icon: 'User', label: 'Employee' },
      { id: 'hr.onboarding', icon: 'UserCheck', label: 'Employee Onboarding' },
      { id: 'hr.exit', icon: 'LogOut', label: 'Exit Management' },
    ],
  },
  {
    id: 'hr.time_pay',
    label: 'Time & Pay Inputs',
    icon: 'IndianRupee',
    children: [
      { id: 'hr.payroll', icon: 'IndianRupee', label: 'Payroll' },
      ...(FEATURE_FLAGS.hrAttendance
        ? [
            { id: 'hr.attendance', icon: 'CalendarCheck', label: 'Attendance' } as MenuItem,
            { id: 'hr.devices', icon: 'Fingerprint', label: 'Biometric Devices' } as MenuItem,
          ]
        : []),
      { id: 'hr.leave', icon: 'CalendarOff', label: 'Leave' },
      { id: 'hr.holiday', icon: 'CalendarDays', label: 'Holiday' },
      { id: 'hr.expense', icon: 'Receipt', label: 'Expense Management' },
    ],
  },
  {
    id: 'hr.documents',
    label: 'Document & Evidence',
    icon: 'FileText',
    children: [
      { id: 'hr.broadcast', icon: 'Megaphone', label: 'Broadcast Centre' },
      { id: 'hr.doc_templates', icon: 'FileText', label: 'Document Templates' },
      { id: 'hr.custom_fields', icon: 'Star', label: 'Custom Fields' },
    ],
  },
];

export const SALES_GROUPS: MenuGroup[] = [
  {
    id: 'sales.insights',
    label: 'Sales Insights & Productivity',
    icon: 'BarChart3',
    children: [
      { id: 'sales.analytics', icon: 'BarChart3', label: 'Sales Analytics' },
      { id: 'sales.productivity_tracker', icon: 'ClipboardCheck', label: 'Productivity Tracker' },
    ],
  },
  {
    id: 'sales.core',
    label: 'Sales Core (Masters)',
    icon: 'Database',
    children: [
      { id: 'sales.customers', icon: 'UserSquare', label: 'Customers' },
      { id: 'sales.consignee', icon: 'Truck', label: 'Consignee' },
      { id: 'sales.lead_ack_master', icon: 'BadgeCheck', label: 'Lead Acknowledgement Master' },
    ],
  },
  {
    id: 'sales.operations',
    label: 'Sales Matrix Operations',
    icon: 'Activity',
    children: [
      { id: 'sales.workplace', icon: 'Activity', label: 'My Workplace' },
      { id: 'sales.quotation_vs_pi', icon: 'FileText', label: 'Quotation Vs PI History' },
    ],
  },
];

export const P2P_GROUPS: MenuGroup[] = [
  {
    id: 'p2p.intelligence',
    label: 'P2P Intelligence Hub',
    icon: 'LayoutGrid',
    children: [
      { id: 'p2p.analytics', icon: 'LayoutGrid', label: 'P2P Analytics' },
      { id: 'p2p.diagnosis', icon: 'ShieldCheck', label: 'P2P Diagnosis & Resolution Summary' },
      { id: 'p2p.sales_summary', icon: 'BarChart4', label: 'Sales Summary' },
    ],
  },
  {
    id: 'p2p.master',
    label: 'P2P Master Management',
    icon: 'Database',
    children: [
      { id: 'p2p.product', icon: 'Tag', label: 'Product Management' },
      { id: 'p2p.supplier', icon: 'UserPlus', label: 'Supplier Management' },
      { id: 'p2p.service', icon: 'Wrench', label: 'Service Management' },
    ],
  },
  {
    id: 'p2p.procurement',
    label: 'Procurement Management',
    icon: 'Activity',
    children: [
      // { id: 'p2p.bulk_sourcing', icon: 'Activity', label: 'Bulk Sourcing Management' },
      // Sourcing Target Management: its own permission module (p2p.sourcing_tracker).
      { id: 'p2p.sourcing_tracker', icon: 'Search', label: 'Sourcing Target Management' },
      // Uses the p2p.sourcing_tracker permission until it has a module of its own.
      { id: 'p2p.rfq', icon: 'FileText', label: 'Request for Quotations (RFQ)' },
      { id: 'p2p.case_to_case', icon: 'Activity', label: 'Case to Case Procurement Management' },
    ],
  },
  {
    id: 'p2p.purchase',
    label: 'Purchase Management',
    icon: 'FileText',
    children: [
      { id: 'p2p.order', icon: 'FileText', label: 'Purchase Order' },
      { id: 'p2p.invoice', icon: 'Receipt', label: 'Supplier Purchase Invoice (Temporary Putaway)' },
      { id: 'p2p.payment_request', icon: 'IndianRupee', label: 'Payment Request Management' },
      { id: 'p2p.advance_refund', icon: 'FileInput', label: 'Advance Receipt Refund Adjustment' },
    ],
  },
];

export const CLM_GROUPS: MenuGroup[] = [
  {
    id: 'clm.command',
    label: 'CLM Command Center',
    icon: 'LayoutDashboard',
    children: [
      { id: 'clm.analytics', icon: 'ClmChart', label: 'CLM Analytics' },
      { id: 'clm.diagnosis_resolution', icon: 'Stethoscope', label: 'Diagnosis & Resolution Center' },
      { id: 'clm.regulatory_defense', icon: 'ClmShield', label: 'Regulatory Defense File' },
    ],
  },
  {
    id: 'clm.ops_with',
    label: 'CLM Operations — With Shipment ID',
    icon: 'Truck',
    children: [
      { id: 'clm.buyer_profile', icon: 'User', label: 'Customer Profile' },
      { id: 'clm.supplier_profile', icon: 'Truck', label: 'Supplier Profile' },
    ],
  },
  {
    id: 'clm.ops_without',
    label: 'CLM Operations — Without Shipment ID',
    icon: 'FileText',
    children: [
      { id: 'clm.case_to_case', icon: 'FileText', label: 'Case to Case Contracts' },
      { id: 'clm.agreements_sent', icon: 'Send', label: 'Agreements We Sent' },
      { id: 'clm.agreements_to_approve', icon: 'ClmApprove', label: 'Agreements To Approve' },
    ],
  },
  {
    id: 'clm.compliance',
    label: 'Compliance & Regulatory',
    icon: 'ShieldCheck',
    children: [
      { id: 'clm.segment', icon: 'ClmGrid', label: 'Segment' },
      { id: 'clm.authority', icon: 'Award', label: 'Authority' },
      { id: 'clm.quality_docs', icon: 'ClmQuality', label: 'Quality & Compliance Docs' },
      { id: 'clm.kyc', icon: 'ClmKyc', label: 'KYC' },
      { id: 'clm.due_diligence', icon: 'Search', label: 'Due Diligence (DD)' },
      { id: 'clm.trade_licenses', icon: 'ClmLicense', label: 'Trade Licenses' },
    ],
  },
  {
    id: 'clm.documents',
    label: 'Contract & Document Masters',
    icon: 'BookOpen',
    children: [
      { id: 'clm.document_panel', icon: 'ClmPen', label: 'Document Control Panel' },
      { id: 'clm.trade_documents', icon: 'Hexagon', label: 'Trade Documents' },
      { id: 'clm.agreements', icon: 'Users', label: 'Agreements' },
      { id: 'clm.terms_conditions', icon: 'ClmLines', label: 'Terms & Conditions' },
      { id: 'clm.clause_library', icon: 'ClmBook', label: 'Clause Library' },
    ],
  },
];

const ALL_TENANT_ROLES: UserRole[] = ['super_admin', 'client_admin', 'client_user', 'branch_user', 'employee'];

export const DEVELOPERS_GROUPS: MenuGroup[] = [
  {
    id: 'developers.ops',
    label: 'Operations',
    icon: 'Truck',
    children: [
      { id: 'developers.shipment', icon: 'Truck', label: 'Shipment' },
    ],
  },
];

export const MENU_ITEMS: MenuItem[] = [
  { id: 'dashboard', icon: 'LayoutGrid', label: 'Dashboard', roles: ALL_TENANT_ROLES },

  { id: '', section: 'MANAGEMENT', label: '', icon: '', roles: ['super_admin'] },
  { id: 'clients', icon: 'Building2', label: 'Clients', roles: ['super_admin'] },

  { id: '', section: 'BILLING', label: '', icon: '', roles: ['super_admin'] },
  { id: 'plans', icon: 'CreditCard', label: 'Plans', roles: ['super_admin'] },
  { id: 'payments', icon: 'IndianRupee', label: 'Payments', roles: ['super_admin'] },

  { id: '', section: 'OPERATIONS', label: '', icon: '', roles: ['client_admin'] },
  { id: 'branches', icon: 'GitBranch', label: 'Branches', roles: ['client_admin'] },

  { id: '', section: 'BILLING', label: '', icon: '', roles: ['client_admin'] },
  { id: 'my-plan', icon: 'CreditCard', label: 'My Plan', roles: ['client_admin'] },

  { id: 'credentials-vault', icon: 'KeyRound', label: 'Credentials Vault', roles: ALL_TENANT_ROLES },
  { id: 'project-navigator', icon: 'Compass', label: 'Project Navigator', roles: ALL_TENANT_ROLES },
  {
    id: 'hr',
    icon: 'Users',
    label: 'HRMS',
    roles: ['branch_user', 'employee'],
    groups: HR_GROUPS,
  },
  {
    id: 'sales',
    icon: 'TrendingUp',
    label: 'Sales Matrix',
    roles: ['branch_user', 'employee'],
    groups: SALES_GROUPS,
  },
  {
    id: 'clm',
    icon: 'FileText',
    label: 'CLM',
    roles: ['branch_user', 'employee'],
    groups: CLM_GROUPS,
  },
  { id: 'p2p', icon: 'ShoppingBag', label: 'Procure to Pay (P2P)', roles: ALL_TENANT_ROLES },
  {
    id: 'developers',
    icon: 'Truck',
    label: 'Shipment 360',
    roles: ALL_TENANT_ROLES,
    groups: DEVELOPERS_GROUPS,
  },
  { id: 'gts', icon: 'Globe', label: 'GTS (E-Docs)', roles: ALL_TENANT_ROLES },
  // Temporarily hidden from the menus (route still works) — uncomment to show again.
  // { id: 'inventory', icon: 'Boxes', label: 'Inventory Management System', roles: ALL_TENANT_ROLES },
  {
    id: 'master',
    icon: 'Database',
    label: 'Master',
    roles: ALL_TENANT_ROLES,
    groups: MASTER_GROUPS,
  },

  { id: 'clock-in', icon: 'CalendarCheck', label: 'Clock-In', roles: ['employee'] },

  { id: 'permissions', icon: 'ShieldCheck', label: 'Permissions', roles: ['super_admin', 'client_admin', 'branch_user', 'employee'] },

  { id: 'settings', icon: 'Settings', label: 'Settings', roles: ['super_admin'] },
  { id: 'profile', icon: 'UserCircle', label: 'Profile', roles: ALL_TENANT_ROLES },
];
