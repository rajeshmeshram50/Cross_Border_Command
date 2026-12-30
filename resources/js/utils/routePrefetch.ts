import { pendingCount } from '../api';
import { FEATURE_FLAGS } from '../constants';

const ROUTES: Record<string, () => Promise<unknown>> = {
  '/branches/users':                        () => import('../pages/UsersPage'),
  '/clients/users':                         () => import('../pages/UsersPage'),
  '/clm':                                   () => import('../pages/clm/shared/ClmStubPage'),
  '/clm/agreements':                        () => import('../pages/clm/document-masters/ClmAgreementsPage'),
  '/clm/agreements-sent':                   () => import('../pages/clm/operations/ClmAgreementsSentPage'),
  '/clm/agreements-to-approve':             () => import('../pages/clm/operations/ClmAgreementsToApprovePage'),
  '/clm/analytics':                         () => import('../pages/clm/command-center/ClmAnalyticsPage'),
  '/clm/authority':                         () => import('../pages/clm/compliance/ClmAuthorityPage'),
  '/clm/buyer-profile':                     () => import('../pages/clm/operations/ClmBuyerProfilePage'),
  '/clm/case-to-case':                      () => import('../pages/clm/operations/ClmCaseToCasePage'),
  '/clm/clause-library':                    () => import('../pages/clm/document-masters/ClmClauseLibraryPage'),
  '/clm/diagnosis-resolution':              () => import('../pages/clm/command-center/ClmDiagnosisResolutionPage'),
  '/clm/document-panel':                    () => import('../pages/clm/compliance/ClmDcpPage'),
  '/clm/due-diligence':                     () => import('../pages/clm/compliance/ClmDdPage'),
  '/clm/kyc':                               () => import('../pages/clm/compliance/ClmKycPage'),
  '/clm/quality-docs':                      () => import('../pages/clm/compliance/ClmQcPage'),
  '/clm/regulatory-defense':                () => import('../pages/clm/command-center/ClmRegulatoryDefenseFilePage'),
  '/clm/segment':                           () => import('../pages/clm/compliance/ClmSegmentPage'),
  '/clm/supplier-profile':                  () => import('../pages/clm/operations/ClmSupplierProfilePage'),
  '/clm/terms-conditions':                  () => import('../pages/clm/document-masters/ClmTncPage'),
  '/clm/trade-documents':                   () => import('../pages/clm/document-masters/ClmTradeDocumentsPage'),
  '/clm/trade-licenses':                    () => import('../pages/clm/compliance/ClmTradeLicensesPage'),
  '/clock-in':                              () => import('../pages/ClockIn'),
  '/credentials-vault':                     () => import('../pages/credvault/dashboard/VaultDashboard'),
  '/credentials-vault/dashboard':           () => import('../pages/credvault/dashboard/VaultDashboard'),
  '/credentials-vault/password-health':     () => import('../pages/credvault/health/PasswordHealth'),
  '/credentials-vault/my-vault':            () => import('../pages/credvault/my-vault/MyVault'),
  '/credentials-vault/team-vault':          () => import('../pages/credvault/team-vault/TeamVault'),
  '/credentials-vault/critical-vault':      () => import('../pages/credvault/critical/CriticalVault'),
  '/credentials-vault/access-requests':     () => import('../pages/credvault/requests/AccessRequests'),
  '/credentials-vault/import-recovery':     () => import('../pages/credvault/import-recovery/ImportRecovery'),
  '/credentials-vault/audit-logs':          () => import('../pages/credvault/audit/AuditLogs'),
  '/credentials-vault/recycle-bin':         () => import('../pages/credvault/bin/RecycleBin'),
  '/dev-tools':                             () => import('../pages/dev-tools/DevTools'),
  '/developers/shipment':                   () => import('../pages/developers/DeveloperShipments'),
  '/documentation':                         () => import('../pages/Documentation'),
  '/gmail':                                 () => import('../pages/Gmail'),
  '/gts':                                   () => import('../pages/ModuleStubPage'),
  '/hr':                                    () => import('../pages/hrms/HrDashboard'),
  '/hr/attendance':                         () => import('../pages/hrms/HrAttendance'),
  '/hr/broadcast':                          () => import('../pages/hrms/HrBroadcastCentre'),
  '/hr/custom-fields':                      () => import('../pages/hrms/HrCustomFields'),
  '/hr/devices':                            () => import('../pages/hrms/HrBiometricDevices'),
  '/hr/doc-templates':                      () => import('../pages/hrms/HrDocumentTemplates'),
  '/hr/doc-templates/new':                  () => import('../pages/hrms/doc-templates/TemplateForm'),
  '/hr/employee-onboarding':                () => import('../pages/employee-onboarding/HrEmployeeOnboarding'),
  '/hr/employees':                          () => import('../pages/hrms/HrEmployees'),
  '/hr/exit-management':                    () => import('../pages/hrms/HrExitManagement'),
  '/hr/expense':                            () => import('../pages/hrms/HrExpenseManagement'),
  '/hr/holiday':                            () => import('../pages/hrms/HrHoliday'),
  '/hr/leave':                              () => import('../pages/hrms/HrLeave'),
  '/hr/leave-approvals':                    () => import('../pages/hrms/HrLeaveApprovals'),
  '/hr/leave-plans':                        () => import('../pages/hrms/HrLeavePlans'),
  '/hr/overview':                           () => import('../pages/hrms/HrOverview'),
  '/hr/payroll':                            () => import('../pages/hrms/HrPayroll'),
  '/hr/pip':                                () => import('../pages/hrms/HrPIP'),
  '/hr/recruitment':                        () => import('../pages/recruitment/HrRecruitment'),
  '/inbox':                                 () => import('../pages/Inbox'),
  '/inventory':                             () => import('../pages/inventory/InventoryPutAway'),
  '/master/inventory/product-flags':     () => import('../pages/inventory-management/product-flag/ProductFlagMaster'),
  '/inventory-management/product-flags':    () => import('../pages/inventory-management/product-flag/ProductFlagMaster'),
  '/master/inventory/rack-master':     () => import('../pages/inventory-management/rack/RackMaster'),
  '/inventory-management/rack-master':      () => import('../pages/inventory-management/rack/RackMaster'),
  '/master/inventory/warehouse-master':     () => import('../pages/inventory-management/warehouse/WarehouseMaster'),
  '/inventory-management/warehouse-master': () => import('../pages/inventory-management/warehouse/WarehouseMaster'),
  '/master/inventory/zone-master':     () => import('../pages/inventory-management/zone/ZoneMaster'),
  '/inventory-management/zone-master':      () => import('../pages/inventory-management/zone/ZoneMaster'),
  '/inventory/devices':                     () => import('../pages/inventory/InventoryScanDevices'),
  '/inventory/scan-log':                    () => import('../pages/inventory/InventoryScanLog'),
  '/inventory/stickers':                    () => import('../pages/inventory/InventoryStickers'),
  '/master':                                () => import('../pages/MasterDashboard'),
  '/master/lead-ack':                       () => import('../pages/master/LeadAckMaster'),
  '/master/clm/authority':                 () => import('../pages/clm/compliance/ClmAuthorityPage'),
  '/master/clm/kyc':                       () => import('../pages/clm/compliance/ClmKycPage'),
  '/master/clm/due-diligence':             () => import('../pages/clm/compliance/ClmDdPage'),
  '/master/clm/trade-licenses':            () => import('../pages/clm/compliance/ClmTradeLicensesPage'),
  '/master/clm/quality-docs':              () => import('../pages/clm/compliance/ClmQcPage'),
  '/master/clm/trade-documents':           () => import('../pages/clm/document-masters/ClmTradeDocumentsPage'),
  '/master/clm/agreements':                () => import('../pages/clm/document-masters/ClmAgreementsPage'),
  '/master/clm/terms-conditions':          () => import('../pages/clm/document-masters/ClmTncPage'),
  '/master/clm/clause-library':            () => import('../pages/clm/document-masters/ClmClauseLibraryPage'),
  '/master/segments':                       () => import('../pages/clm/compliance/ClmSegmentPage'),
  '/my-team':                               () => import('../pages/MyTeam'),
  '/p2p':                                   () => import('../pages/sales/opportunity-pipeline/SalesP2PSummary'),
  '/p2p/advance-refund-adjustment':         () => import('../pages/p2p/payment-management/advance-refund/AdvanceRefundAdjustment'),
  '/p2p/analytics':                         () => import('../pages/ModuleStubPage'),
  '/p2p/bulk-sourcing':                     () => import('../pages/p2p/procurement-management/bulk-sourcing/P2pBulkSourcing'),
  '/p2p/service-management':                () => import('../pages/p2p/p2p-master-management/service-management/ServiceManagement'),
  '/p2p/case-to-case':                      () => import('../pages/ModuleStubPage'),
  '/p2p/sourcing-tracker':                  () => import('../pages/p2p/procurement-management/sourcing-tracker/SourcingTracker'),
  '/p2p/rfq':                               () => import('../pages/p2p/procurement-management/rfq/Rfq'),
  '/p2p/diagnosis':                         () => import('../pages/ModuleStubPage'),
  '/p2p/order':                             () => import('../pages/p2p/purchase-management/order/po-list/Order'),
  '/p2p/payment-request':                   () => import('../pages/p2p/payment-management/payment-request/PaymentRequestManagement'),
  '/p2p/supplier-purchase-invoice':         () => import('../pages/p2p/purchase-management/invoice/InvoiceList'),
  '/permissions':                           () => import('../pages/permission/Permissions'),
  '/my-plan':                               () => import('../pages/plan/PlanSelection'),
  '/products':                              () => import('../pages/p2p/p2p-master-management/product-management/Products'),
  '/project-navigator':                     () => import('../pages/ModuleStubPage'),
  '/putaway-scan':                          () => import('../pages/p2p/putaway/PutawayScan'),
  '/putaway-scan/enroll':                   () => import('../pages/p2p/putaway/PutawayScan'),
  '/sales/analytics':                       () => import('../pages/sales/insights-productivity/SalesAnalytics'),
  '/sales/consignee':                       () => import('../pages/sales/core-masters/consignee/SalesConsignee'),
  '/sales/customers':                       () => import('../pages/sales/core-masters/customer/SalesCustomers'),
  '/sales/diagnosis':                       () => import('../pages/sales/insights-productivity/SalesDiagnosis'),
  '/sales/lead-ack-master':                 () => import('../pages/sales/core-masters/lead-ack/SalesLeadAckMaster'),
  '/sales/lead-distribution':               () => import('../pages/sales/opportunity-pipeline/AssignedLeadsModal'),
  '/sales/lead-worksheet':                  () => import('../pages/sales/opportunity-pipeline/SalesLeadWorksheet'),
  '/sales/leads-details':                   () => import('../pages/sales/opportunity-pipeline/SalesLeadsDetails'),
  '/sales/p2p-summary':                     () => import('../pages/sales/opportunity-pipeline/SalesP2PSummary'),
  '/sales/performance':                     () => import('../pages/sales/insights-productivity/SalesPerformance'),
  '/sales/qpi':                             () => import('../pages/sales/opportunity-pipeline/SalesQPI'),
  '/sales/resolution-center':               () => import('../pages/sales/insights-productivity/SalesResolutionCenter'),
  '/sales/sign-tracker':                    () => import('../pages/sales/opportunity-pipeline/SalesSignTracker'),
  '/sales/meeting-planner':                 () => import('../pages/sales/insights-productivity/SalesTodo'),
  '/settings':                              () => import('../pages/Settings'),
  '/suppliers':                             () => import('../pages/p2p/p2p-master-management/supplier-management/Vendors'),
};
// Case to Case and its two lists are switched off: their links fall through to the CLM stub (pattern below).
if (!FEATURE_FLAGS.clmCaseToCase) ['/clm/case-to-case', '/clm/agreements-sent', '/clm/agreements-to-approve'].forEach(p => { delete ROUTES[p]; });

const PATTERNS: [RegExp, string, () => Promise<unknown>][] = [
  [/^\/master\/[^/]+$/,                      'master',        () => import('../pages/master/MasterPage')],
  [/^\/clm\/[^/]+$/,                         'clm',           () => import('../pages/clm/shared/ClmStubPage')],
  [/^\/clients\/\d+$/,                       'clientView',    () => import('../pages/client/ClientView')],
  [/^\/branches\/\d+$/,                      'branchView',    () => import('../pages/branch/BranchView')],
  [/^\/products\/[^/]+$/,                    'productView',   () => import('../pages/p2p/p2p-master-management/product-management/ProductView')],
  [/^\/hr\/recruitment\/[^/]+\/candidates$/, 'candidates',    () => import('../pages/recruitment/HrCandidates')],
  [/^\/hr\/doc-templates\/[^/]+\/edit$/,     'tplEdit',       () => import('../pages/hrms/doc-templates/TemplateForm')],
  [/^\/hr\/doc-templates\/[^/]+\/generate$/, 'tplGenerate',   () => import('../pages/hrms/doc-templates/GenerateDocument')],
  [/^\/inbox\/po-approval\/[^/]+$/,          'poApproval',    () => import('../pages/p2p/purchase-management/order/gst-approval/PoGstApprovalReview')],
  [/^\/sales\/matrix\/[^/]+\/stage\/[^/]+$/, 'salesMatrix',   () => import('../pages/sales/opportunity-pipeline/matrix/SalesMatrixDetail')],
];

const done = new Set<string>();

function networkIsCheap(): boolean {
  try {
    const c = (navigator as any)?.connection;
    if (!c) return true;
    if (c.saveData) return false;
    return !/(^|-)2g$/.test(String(c.effectiveType || ''));
  } catch {
    return true;
  }
}

/** Starts loading a page's code; resolves when it has loaded (or failed), at once when there is nothing to do. */
export function prefetchRoute(path?: string | null): Promise<void> {
  if (!path) return Promise.resolve();
  const clean = path.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';

  let key = clean;
  let load = ROUTES[clean];
  if (!load) {
    const hit = PATTERNS.find(([re]) => re.test(clean));
    if (!hit) return Promise.resolve();
    key = 'pattern:' + hit[1];
    load = hit[2];
  }
  if (done.has(key)) return Promise.resolve();
  done.add(key);
  try {
    return load().then(() => undefined, () => { done.delete(key); });
  } catch {
    done.delete(key);
    return Promise.resolve();
  }
}

/* Idle prefetch must never get in the way of the screen that is open.
   The server speaks HTTP/1.1, so the browser has six connections to it in all;
   a page chunk and the chunks it pulls in can take every one of them, and the
   open screen's own data call then waits for a free connection (a master list
   took twice as long as the calls beside it after a hard refresh). So a chunk
   is fetched only while no API read is outstanding. The cap is there so a
   long-running request cannot hold the queue for ever. */
const API_QUIET_POLL_MS = 250;
const API_QUIET_MAX_WAIT_MS = 10000;
function whenApiQuiet(fn: () => void, waited = 0): void {
  if (pendingCount() === 0 || waited >= API_QUIET_MAX_WAIT_MS) { fn(); return; }
  window.setTimeout(() => whenApiQuiet(fn, waited + API_QUIET_POLL_MS), API_QUIET_POLL_MS);
}

const whenIdle: (fn: () => void) => void =
  typeof window !== 'undefined' && 'requestIdleCallback' in window
    ? (fn) => (window as any).requestIdleCallback(fn, { timeout: 4000 })
    : (fn) => window.setTimeout(fn, 1200);

/* Background prefetch must never compete with the page the user opened: it starts once that page has
   loaded and had a moment to fetch its own data, and fetches ONE page at a time - the next starts only
   when the previous has finished. (Waiting for idle alone fired every page at once: the browser is idle
   again within milliseconds, and on a real server the flood queued the open page's API calls by seconds.) */
const PREFETCH_START_DELAY_MS = 3000;

export function startIdlePrefetch(paths?: string[]): void {
  if (typeof window === 'undefined' || !networkIsCheap()) return;
  const queue = (paths?.length ? paths : Object.keys(ROUTES))
    .map((p) => p.split('?')[0].replace(/\/+$/, '') || '/')
    .filter((p) => ROUTES[p] && !done.has(p));
  if (!queue.length) return;

  // One chunk at a time: the next starts only after this one has landed, and
  // only once the open screen has no data call outstanding.
  const step = () => {
    const next = queue.shift();
    if (!next) return;
    void prefetchRoute(next).finally(() => { if (queue.length) whenIdle(() => whenApiQuiet(step)); });
  };
  const begin = () => window.setTimeout(() => whenIdle(() => whenApiQuiet(step)), PREFETCH_START_DELAY_MS);
  if (document.readyState === 'complete') begin();
  else window.addEventListener('load', begin, { once: true });
}

export function prefetchGroup(items?: { link?: string | null }[] | null): void {
  if (!items?.length) return;
  startIdlePrefetch(
    items.map((i) => i?.link || '').filter((l) => l && l !== '/#'),
  );
}
export const isPrefetchable = (path?: string | null): boolean => {
  if (!path) return false;
  const clean = path.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  return !!ROUTES[clean] || PATTERNS.some(([re]) => re.test(clean));
};
