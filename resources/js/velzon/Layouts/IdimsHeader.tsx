import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { changeLayoutMode } from '../slices/thunks';
import type { AppDispatch } from '../store';
import { useAuth } from '../../contexts/AuthContext';
import { moduleVisible } from '../../utils/menuAccess';
import { useTheme } from '../../contexts/ThemeContext';
import { useBranchSwitcher } from '../../contexts/BranchSwitcherContext';
import { SALES_GROUPS, CLM_GROUPS, HR_GROUPS, P2P_GROUPS, INVENTORY_GROUPS, CREDVAULT_GROUPS } from '../../constants';
import { resolveFileUrl } from '../../utils/resolveFileUrl';
import { onNetworkChange, stopAll, resumeAll, pendingRequests } from '../../api';
import { useToast } from '../../contexts/ToastContext';
import logoFallback from '../assets/images/igc-logo.png';
import NotificationsDrawer, { useUnreadNotifications, prefetchNotifications } from '../../components/NotificationsDrawer';
import { getMenuIcon as getLucide } from '../../layouts/menuIcons';
import IDIMS_CSS from './IdimsHeader.css?inline';
import {
  ChartLine, SearchCheck, Target, Users, Truck, CalendarCheck, Repeat, CircleCheckBig, History,
  UserPlus, MapPin, FilePlus, Receipt, type LucideIcon,
} from 'lucide-react';
import { prefetchRoute, startIdlePrefetch } from '../../utils/routePrefetch';

type Leaf = { id: string; label: string; icon?: string };

const PERM_ALIAS: Record<string, string> = {
  'sales.sign_tracker': 'sales.quotation_vs_pi',
  'hr.devices': 'hr.attendance',
  'p2p.advance_refund': 'p2p.order',
  'p2p.invoice': 'p2p.order',
  'p2p.rfq': 'p2p.sourcing_tracker',
  'master.product_flags': 'master.warehouse_master',
  ...Object.fromEntries(CREDVAULT_GROUPS.flatMap(g => g.children.map(l => [l.id, 'credentials-vault']))),
};

const permSlugFor = (leafId: string): string => PERM_ALIAS[leafId] ?? leafId;
type Group = { id: string; label: string; children: Leaf[] };

const ROLE_LABEL: Record<string, string> = {
  super_admin: 'Super Admin',
  client_admin: 'Client Admin',
  client_user: 'Client User',
  branch_user: 'Branch User',
  employee: 'Employee',
};

/** Small red tag after a menu item's name. */
const LEAF_TAG: Record<string, string> = { 'cv.critical_vault': 'Restricted' };

const LEAF_DESC: Record<string, string> = {
  'sales.analytics': 'Sales dashboard, Diagnosis View & Resolution Center.',
  'sales.productivity_tracker': 'Manage reminders, meetings & to-do activities.',
  'sales.customers': 'Manage customer master records.',
  'sales.consignee': 'Manage consignee master records.',
  'sales.lead_ack_master': 'Manage Lead Acknowledgement reasons.',
  'sales.workplace': 'Manage active sales opportunities.',
  'sales.quotation_vs_pi': 'Track quotation & PI conversion history.',
  'sales.sign_tracker': 'Track all documents sent for e-signature.',
  'clm.analytics': 'Contract KPIs & legal performance',
  'clm.diagnosis_resolution': 'Diagnose contract risks & drive resolution actions.',
  'clm.regulatory_defense': 'Audit-ready compliance evidence',
  'clm.buyer_profile': 'Customer & consignee legal status',
  'clm.supplier_profile': 'Supplier legal status & documents',
  'clm.case_to_case': 'One-time contracts, draft to sign',
  'clm.agreements_sent': 'Track agreements you sent',
  'clm.agreements_to_approve': 'Review & approve agreements',
  'clm.segment': 'Product segments & regulation',
  'clm.authority': 'Certifying & issuing authorities',
  'clm.quality_docs': 'QC & compliance documents',
  'clm.kyc': 'Owner KYC document masters',
  'clm.due_diligence': 'Company due diligence masters',
  'clm.trade_licenses': 'Statutory trade licence masters',
  'clm.document_panel': 'Link masters to CLM execution',
  'clm.trade_documents': 'Trade document templates',
  'clm.agreements': 'Agreement templates',
  'clm.terms_conditions': 'Reusable T&C sets',
  'clm.clause_library': 'Reusable legal clauses',
  'hr.overview': 'Headcount, joinings, exits & headline KPIs.',
  'hr.pip': 'Performance improvement plans.',
  'hr.reports': 'HR reports & analytics.',
  'hr.recruitment': 'Campaigns & candidate sourcing.',
  'hr.employee': 'Employee master, documents & permissions.',
  'hr.onboarding': 'Onboarding invites & profile capture.',
  'hr.exit': 'Exit & full-and-final processing.',
  'hr.payroll': 'Salary structures & payroll runs.',
  'hr.attendance': 'Face attendance & punch records.',
  'hr.devices': 'Biometric device terminals (eSSL).',
  'hr.leave': 'Leave requests & balances.',
  'hr.leave_approvals': 'Approve or reject leave requests.',
  'hr.holiday': 'Company holiday calendar.',
  'hr.expense': 'Expense claims & advances.',
  'hr.broadcast': 'Company-wide announcements.',
  'hr.doc_templates': 'Role-based document templates.',
  'hr.custom_fields': 'Tenant-defined custom fields.',
  'master.trigger_point': 'Lifecycle trigger modules.',
  'master.leave_type': 'Leave categories master.',
  'master.leave_plan': 'Leave plans & assignments.',
  'p2p.analytics': 'Procurement KPIs & insights.',
  'p2p.diagnosis': 'Identify and resolve procurement issues.',
  'p2p.sales_summary': 'Track sourcing performance.',
  'p2p.product': 'Manage products & sourcing readiness.',
  'p2p.supplier': 'Manage supplier onboarding & compliance.',
  'p2p.service': 'Manage services & service catalogue.',
  'p2p.sourcing_tracker': 'Assign sourcing targets and track product-wise sourcing progress.',
  'p2p.rfq': 'Create RFQs, map suppliers and compare quotations.',
  'p2p.case_to_case': 'Manage request-based sourcing.',
  'p2p.order': 'Create & track purchase orders.',
  'p2p.invoice': 'Capture supplier invoices, match against POs, and track payment.',

  'p2p.payment_request': 'Review and action every pending PO payment request.',
  'p2p.advance_refund': 'Adjust refunds against advances already released.',

  'master.warehouse_master': 'Set up and manage warehouses.',
  'master.zone_master': 'Define storage zones within each warehouse.',
  'master.racks': 'Configure racks and bin locations in each zone.',
  'master.product_flags': 'Manage handling and storage flags for products.',

  'cv.dashboard': 'Overview of every vault, credential count & health.',
  'cv.password_health': 'Spot weak, reused & expiring passwords.',
  'cv.my_vault': 'Your personal logins, notes & secrets.',
  'cv.team_vault': 'Credentials shared within your team.',
  'cv.critical_vault': 'High-risk credentials behind extra approval.',
  'cv.access_requests': 'Approve or reject requests for critical credentials.',
  'cv.import_recovery': 'Import from other managers and recover vault data.',
  'cv.audit_logs': 'Every view, copy, share & change, time-stamped.',
  'cv.recycle_bin': 'Restore or permanently purge deleted items.',
};

function topPath(id: string): string {
  switch (id) {
    case 'dashboard':          return '/dashboard';
    case 'credentials-vault':  return '/credentials-vault';
    case 'dev-tools':          return '/dev-tools';
    case 'project-navigator':  return '/project-navigator';
    case 'p2p':                return '/p2p';
    case 'gts':                return '/gts';
    case 'inventory':          return '/inventory';
    case 'developers':         return '/developers/shipment';
    case 'hr':                 return '/hr';
    case 'master':             return '/master';
    default:                   return `/${id}`;
  }
}

function warmTop(id: string): void {
  prefetchRoute(topPath(id));
  if (id === 'permissions') {
    import('../../pages/permission/Permissions').then(m => m.prefetchPermissionsPage()).catch(() => {});
  } else if (id === 'my-plan') {
    import('../../pages/plan/PlanSelection').then(m => m.prefetchPlans()).catch(() => {});
  } else if (id === 'branches') {
    import('../../pages/branch/Branches').then(m => m.prefetchBranchesList()).catch(() => {});
  } else if (id === 'master') {
    import('../../pages/MasterDashboard').then(m => m.prefetchMasterCounts()).catch(() => {});
  }
}

function salesLeafPath(id: string): string {
  switch (id) {
    case 'sales.customers':            return '/sales/customers';
    case 'sales.consignee':            return '/sales/consignee';
    case 'sales.lead_ack_master':      return '/sales/lead-ack-master';
    case 'sales.workplace':            return '/sales/lead-worksheet';
    case 'sales.analytics':            return '/sales/analytics';
    case 'sales.productivity_tracker': return '/sales/meeting-planner';
    case 'sales.quotation_vs_pi':      return '/sales/qpi';
    case 'sales.sign_tracker':         return '/sales/sign-tracker';
    default:                           return '/sales';
  }
}

function clmLeafPath(id: string): string {
  return `/clm/${id.replace(/^clm\./, '').replace(/_/g, '-')}`;
}

function invLeafPath(id: string): string {
  const slug = id.replace(/^master\./, '').replace(/_/g, '-');
  return `/inventory-management/${slug === 'racks' ? 'rack-master' : slug}`;
}

const CV_LEAF_PATH: Record<string, string> = {
  'cv.dashboard': '/credentials-vault/dashboard',
  'cv.password_health': '/credentials-vault/password-health',
  'cv.my_vault': '/credentials-vault/my-vault',
  'cv.team_vault': '/credentials-vault/team-vault',
  'cv.critical_vault': '/credentials-vault/critical-vault',
  'cv.access_requests': '/credentials-vault/access-requests',
  'cv.import_recovery': '/credentials-vault/import-recovery',
  'cv.audit_logs': '/credentials-vault/audit-logs',
  'cv.recycle_bin': '/credentials-vault/recycle-bin',
};
const cvLeafPath = (id: string): string => CV_LEAF_PATH[id] ?? '/credentials-vault/dashboard';

function hrLeafPath(id: string): string {
  switch (id) {
    case 'hr.overview':        return '/hr/overview';
    case 'hr.employee':        return '/hr/employees';
    case 'hr.recruitment':     return '/hr/recruitment';
    case 'hr.exit':            return '/hr/exit-management';
    case 'hr.onboarding':      return '/hr/employee-onboarding';
    case 'hr.attendance':      return '/hr/attendance';
    case 'hr.devices':         return '/hr/devices';
    case 'hr.broadcast':       return '/hr/broadcast';
    case 'hr.doc_templates':   return '/hr/doc-templates';
    case 'hr.custom_fields':   return '/hr/custom-fields';
    case 'hr.leave':           return '/hr/leave';
    case 'hr.leave_approvals': return '/hr/leave-approvals';
    case 'hr.holiday':         return '/hr/holiday';
    case 'hr.expense':         return '/hr/expense';
    case 'hr.payroll':         return '/hr/payroll';
    case 'hr.pip':             return '/hr/pip';
    case 'master.leave_type':  return '/master/leave_type';
    case 'master.leave_plan':  return '/master/leave_plan';
    case 'master.trigger_point': return '/master/trigger_point';
    default:                   return '/hr';
  }
}

function p2pLeafPath(id: string): string {
  switch (id) {
    case 'p2p.product':       return '/products';
    case 'p2p.supplier':      return '/suppliers';
    case 'p2p.service':       return '/p2p/service-management';
    case 'p2p.sales_summary': return '/sales/p2p-summary';
    case 'p2p.analytics':     return '/p2p/analytics';
    case 'p2p.diagnosis':     return '/p2p/diagnosis';
    case 'p2p.sourcing_tracker': return '/p2p/sourcing-tracker';
    case 'p2p.rfq':           return '/p2p/rfq';
    case 'p2p.case_to_case':  return '/p2p/case-to-case';
    case 'p2p.invoice':       return '/p2p/supplier-purchase-invoice';
    case 'p2p.order':         return '/p2p/order';
    case 'p2p.payment_request': return '/p2p/payment-request';
    case 'p2p.advance_refund':  return '/p2p/advance-refund-adjustment';
    default:                  return '/p2p';
  }
}

type DD = 'sales' | 'clm' | 'hr' | 'p2p' | 'inv' | 'cv';

export default function IdimsHeader() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const toast = useToast();
  const { user, logout, tenantThemeEnabled } = useAuth();
  const { theme, toggle: toggleTheme } = useTheme();
  const { selectedBranch } = useBranchSwitcher();
  const dispatch = useDispatch<AppDispatch>();

  const toggleThemeSynced = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    dispatch(changeLayoutMode(next));
    toggleTheme();
  };

  const [openDD, setOpenDD] = useState<DD | null>(null);
  const [ddAnchor, setDdAnchor] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => { if (openDD === 'cv') startIdlePrefetch(Object.values(CV_LEAF_PATH)); }, [openDD]);

  const anchorDd = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const w = el.getBoundingClientRect().width;
    const max = window.innerWidth - w - 12;
    const left = parseFloat(el.style.left || '0');
    if (left > max) el.style.left = `${Math.max(12, max)}px`;
  }, []);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [branchOpen, setBranchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifCount = useUnreadNotifications();

  const [net, setNet] = useState({ pending: 0, paused: 0 });
  useEffect(() => onNetworkChange(setNet), []);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileExpand, setMobileExpand] = useState<DD | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreExpand, setMoreExpand] = useState<DD | null>(null);
  const [visibleCount, setVisibleCount] = useState(99);
  const navItemsRef = useRef<HTMLDivElement | null>(null);
  const navGhostRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const isSuperAdmin = user?.user_type === 'super_admin';
  const perms = user?.permissions || {};
  const planExpired = !!(user?.plan && (!user.plan.has_plan || user.plan.expired)) &&
    user?.user_type !== 'super_admin';
  const isEmployee = user?.user_type === 'employee' && !!user?.employee_id;
  const can = (slug: string) => isSuperAdmin || (!planExpired && !!perms[slug]?.can_view);
  const hasGroupView = (prefix: string) =>
    isSuperAdmin || (!planExpired && Object.keys(perms).some(s => s.startsWith(prefix) && perms[s]?.can_view));

  const rawLogo = user?.branch_logo || user?.client_logo || null;
  const logoSrc = rawLogo ? resolveFileUrl(rawLogo) : logoFallback;
  const darkRaw = rawLogo && /\.(png|jpe?g|webp)$/i.test(rawLogo)
    ? rawLogo.replace(/\.(png|jpe?g|webp)$/i, '-dark.png')
    : null;
  const darkLogoSrc = darkRaw ? resolveFileUrl(darkRaw) : null;
  const [logoDarkMissing, setLogoDarkMissing] = useState(false);
  useEffect(() => { setLogoDarkMissing(false); }, [rawLogo]);
  const showDarkLogo = theme === 'dark' && !!darkLogoSrc && !logoDarkMissing;

  const rawLogoWeb = (user?.branch_logo ? user?.branch_logo_web : user?.client_logo_web) || null;

  const darkWebRaw = rawLogoWeb && /-w\.(png|jpe?g|webp)$/i.test(rawLogoWeb)
    ? rawLogoWeb.replace(/-w\.(png|jpe?g|webp)$/i, '-dark-w.png')
    : null;

  const [logoWebMissing, setLogoWebMissing] = useState(false);
  useEffect(() => { setLogoWebMissing(false); }, [rawLogoWeb, showDarkLogo]);

  const fullSrc = showDarkLogo ? darkLogoSrc! : logoSrc;
  const webSrc = showDarkLogo ? darkWebRaw : rawLogoWeb;
  const shownLogoSrc = (webSrc && !logoWebMissing) ? resolveFileUrl(webSrc) : fullSrc;

  const rawPhoto = user?.user_profile_photo || user?.employee_profile_photo
    || user?.branch_profile_photo || user?.client_profile_photo || null;
  const photoSrc = rawPhoto ? resolveFileUrl(rawPhoto) : null;

  const branchName = selectedBranch?.name || user?.branch_name || user?.client_name || 'All Branches';

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenDD(null); setBranchOpen(false); setProfileOpen(false); setSearchOpen(false); setMoreOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpenDD(null); setBranchOpen(false); setProfileOpen(false); setLogoutOpen(false); setSearchOpen(false); setMoreOpen(false); }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, []);

  useEffect(() => {
    const onFs = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const ddLocked = !!openDD;
  useEffect(() => {
    if (!ddLocked) return;

    const targets = [
      document.querySelector('.main-content') as HTMLElement | null,
      document.getElementById('layout-wrapper'),
      document.body,
      document.documentElement,
    ].filter((el): el is HTMLElement => !!el);

    const restore = targets.map(el => {
      const gutter = el.offsetWidth - el.clientWidth;
      const basePad = parseFloat(getComputedStyle(el).paddingRight) || 0;
      const prev = {
        el,
        overflowY: el.style.overflowY,
        paddingRight: el.style.paddingRight,
        transition: el.style.transition,
      };
      el.style.transition = 'none';
      el.style.overflowY = 'hidden';
      if (gutter > 0) el.style.paddingRight = `${basePad + gutter}px`;
      return prev;
    });

    const block = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('.idims-dropdown, .idims-mobile-panel')) return;
      e.preventDefault();
    };
    const opts: AddEventListenerOptions = { passive: false, capture: true };
    document.addEventListener('wheel', block, opts);
    document.addEventListener('touchmove', block, opts);

    return () => {
      document.removeEventListener('wheel', block, opts);
      document.removeEventListener('touchmove', block, opts);
      restore.forEach(({ el, overflowY, paddingRight, transition }) => {
        el.style.overflowY = overflowY;
        el.style.paddingRight = paddingRight;
        void el.offsetHeight;
        el.style.transition = transition;
      });
    };
  }, [ddLocked]);

  const closeMenus = () => {
    setOpenDD(null); setBranchOpen(false); setProfileOpen(false);
    setSearchOpen(false); setMoreOpen(false); setMoreExpand(null);
  };
  const go = (path: string) => { closeMenus(); setMobileOpen(false); navigate(path); };

  useEffect(() => {
    let lastW = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth === lastW) return;
      lastW = window.innerWidth;
      closeMenus();
      setMobileOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const toggleNetwork = () => {
    if (net.paused) {
      const n = resumeAll();
      if (n) toast.info(n === 1 ? 'Resumed 1 request' : `Resumed ${n} requests`);
      return;
    }
    const inFlight = pendingRequests();
    const n = stopAll();
    if (!n) return;
    toast.info(
      n === 1 ? 'Stopped 1 request' : `Stopped ${n} requests`,
      'Click again to resume — '
        + inFlight.slice(0, 2).map(r => r.url.split('?')[0]).join(', ')
        + (inFlight.length > 2 ? ` +${inFlight.length - 2} more` : ''),
    );
  };

  const toggleFs = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else document.exitFullscreen?.();
  };

  const navItems = useMemo(() => {
    const items: { id: string; label: string; icon: JSX.Element; dd?: DD }[] = [];
    const role = user?.user_type;
    items.push({ id: 'dashboard', label: 'Dashboard', icon: IC.grid });

    if (role === 'super_admin') {
      items.push({ id: 'clients', label: 'Clients', icon: IC.building });
      items.push({ id: 'plans', label: 'Plans', icon: IC.card });
      items.push({ id: 'payments', label: 'Payments', icon: IC.rupee });
      items.push({ id: 'master', label: 'Master', icon: IC.db });
      items.push({ id: 'permissions', label: 'Permissions', icon: IC.shield });
      return items;
    }

    if (role === 'client_admin') {
      items.push({ id: 'branches', label: 'Branches', icon: IC.branch });
      items.push({ id: 'master', label: 'Master', icon: IC.db });
      items.push({ id: 'permissions', label: 'Permissions', icon: IC.shield });
      items.push({ id: 'my-plan', label: 'My Plan', icon: IC.card });
      return items;
    }
    if (can('credentials-vault')) items.push({ id: 'credentials-vault', label: 'CredVault', icon: IC.lock, dd: 'cv' });
    if (can('project-navigator')) items.push({ id: 'project-navigator', label: 'Project Navigator', icon: IC.compass });
    if (hasGroupView('hr.')) items.push({ id: 'hr', label: 'HRMS', icon: IC.users, dd: 'hr' });
    if (hasGroupView('sales.')) items.push({ id: 'sales', label: 'Sales Matrix', icon: IC.trend, dd: 'sales' });
    if (hasGroupView('clm.')) items.push({ id: 'clm', label: 'CLM', icon: IC.file, dd: 'clm' });
    if (moduleVisible(perms, 'p2p', isSuperAdmin, planExpired)) items.push({ id: 'p2p', label: 'Procure to Pay (P2P)', icon: IC.cart, dd: 'p2p' });
    if (can('developers.shipment')) items.push({ id: 'developers', label: 'Shipment 360', icon: IC.truck });
    if (INVENTORY_GROUPS.some(g => g.children.some(l => isSuperAdmin
      || (!planExpired && perms[permSlugFor(l.id)]?.can_view)))) {
      items.push({ id: 'inventory-management', label: 'Inventory Management', icon: IC.warehouse, dd: 'inv' });
    }
    if (can('gts')) items.push({ id: 'gts', label: 'GTS (E-Docs)', icon: IC.globe });
    if (hasGroupView('master.')) items.push({ id: 'master', label: 'Master', icon: IC.db });
    if (role === 'branch_user' || role === 'employee') {
      items.push({ id: 'permissions', label: 'Permissions', icon: IC.shield });
    }
    return items;
  }, [user]);

  const cvItem = navItems.find(i => i.id === 'credentials-vault');
  const barItems = useMemo(() => navItems.filter(i => i.id !== 'credentials-vault'), [navItems]);

  useLayoutEffect(() => {
    const compute = () => {
      const box = navItemsRef.current;
      const ghost = navGhostRef.current;
      if (!box || !ghost) return;
      const avail = box.clientWidth;
      const widths = (Array.from(ghost.children) as HTMLElement[]).map(c => c.offsetWidth + 4);
      const total = widths.reduce((a, b) => a + b, 0);
      if (total <= avail) { setVisibleCount(widths.length); return; }
      const MORE_W = 104;
      let used = 0, count = 0;
      for (const w of widths) {
        if (used + w <= avail - MORE_W) { used += w; count++; } else break;
      }
      setVisibleCount(Math.max(1, count));
    };
    compute();
    const ro = new ResizeObserver(compute);
    if (navItemsRef.current) ro.observe(navItemsRef.current);
    window.addEventListener('resize', compute);
    return () => { ro.disconnect(); window.removeEventListener('resize', compute); };
  }, [barItems]);

  const visibleNav = barItems.slice(0, visibleCount);
  const overflowNav = barItems.slice(visibleCount);

  const salesCols: Group[][] = useMemo(
    () => (SALES_GROUPS as Group[]).map(g => [g]),
    [],
  );
  const clmGroups = CLM_GROUPS as Group[];
  const clmCols: Group[][] = useMemo(() => {
    const byId = (id: string) => clmGroups.find(g => g.id === id);
    return [
      [byId('clm.command')].filter(Boolean) as Group[],
      [byId('clm.ops_with'), byId('clm.ops_without')].filter(Boolean) as Group[],
      [byId('clm.compliance')].filter(Boolean) as Group[],
      [byId('clm.documents')].filter(Boolean) as Group[],
    ];
  }, [clmGroups]);
  const hrGroups = HR_GROUPS as unknown as Group[];
  const hrCols: Group[][] = useMemo(() => {
    const order = ['hr.command', 'hr.core', 'hr.time_pay', 'hr.documents', 'master.attendance'];
    return order.map(id => hrGroups.filter(g => g.id === id)).filter(c => c.length);
  }, [hrGroups]);

  const p2pCols: Group[][] = useMemo(() => P2P_GROUPS.map(g => [g as unknown as Group]), []);

  const invCols: Group[][] = useMemo(
    () => INVENTORY_GROUPS.map(g => [g as unknown as Group]), [],
  );

  const cvCols: Group[][] = useMemo(() => CREDVAULT_GROUPS.map(g => [g as unknown as Group]), []);

  const colsFor = (dd: DD): Group[][] =>
    dd === 'cv' ? cvCols
      : dd === 'sales' ? salesCols
      : dd === 'hr' ? hrCols
        : dd === 'p2p' ? p2pCols
          : dd === 'inv' ? invCols
            : clmCols;

  const leafPath = (id: string, kind: DD) =>
    kind === 'cv' ? cvLeafPath(id)
      : kind === 'sales' ? salesLeafPath(id)
      : kind === 'hr' ? hrLeafPath(id)
        : kind === 'p2p' ? p2pLeafPath(id)
          : kind === 'inv' ? invLeafPath(id)
            : clmLeafPath(id);

  const currentTopId = useMemo(() => {
    let bestId: string | null = null;
    let bestLen = 0;
    const consider = (id: string, path: string) => {
      if (!path || path === '/') return;
      if (pathname !== path && !pathname.startsWith(`${path}/`)) return;
      if (path.length <= bestLen) return;
      bestId = id;
      bestLen = path.length;
    };
    navItems.forEach(item => {
      consider(item.id, topPath(item.id));
      if (!item.dd) return;
      colsFor(item.dd).flat().forEach(g =>
        g.children.forEach(leaf => consider(item.id, leafPath(leaf.id, item.dd!))));
    });
    return bestId;
  }, [pathname, navItems]);

  type SearchEntry = { id: string; label: string; parent?: string; path: string; icon: JSX.Element };
  const searchIndex = useMemo(() => {
    const out: SearchEntry[] = [];
    navItems.forEach(item => {
      out.push({ id: item.id, label: item.label, path: topPath(item.id), icon: item.icon });
      if (item.dd) {
        colsFor(item.dd).flat().forEach(g => {
          g.children.forEach(leaf => {
            const visible = isSuperAdmin || !!perms[permSlugFor(leaf.id)]?.can_view;
            if (!visible) return;
            out.push({ id: leaf.id, label: leaf.label, parent: item.label, path: leafPath(leaf.id, item.dd!), icon: item.icon });
          });
        });
      }
    });
    return out;
  }, [navItems]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return searchIndex
      .filter(e => e.label.toLowerCase().includes(q) || (e.parent?.toLowerCase().includes(q)))
      .slice(0, 12);
  }, [searchQuery, searchIndex]);

  const runSearchNav = (path: string) => {
    setSearchQuery('');
    setSearchOpen(false);
    go(path);
  };

  const leafCanView = (leaf: Leaf): boolean => {
    if (isSuperAdmin) return true;
    if (leaf.id.startsWith('cv.') && user?.user_type === 'client_admin') return true;
    return !!perms[permSlugFor(leaf.id)]?.can_view;
  };

  const renderMegaItem = (p: {
    id: string; label: string; tag?: string; desc?: string; Icon: LucideIcon; accent: string; bg: string; enabled: boolean;
    onOpen: () => void; onPrefetch?: () => void; variant?: string; hover?: string;
  }) => (
    <button key={p.id} type="button" className={`idims-dd-item ${p.variant ?? ''}${p.enabled ? '' : ' is-locked'}`}
      style={{ '--ac': p.hover ?? p.accent, '--hb': p.bg } as React.CSSProperties}
      aria-disabled={!p.enabled}
      title={p.enabled ? undefined : NO_PERMISSION}
      onClick={() => { if (p.enabled) p.onOpen(); }}
      onMouseEnter={p.enabled ? p.onPrefetch : undefined}
      onFocus={p.enabled ? p.onPrefetch : undefined}>
      <span className="idims-dd-item-ico" style={{ background: p.bg, color: p.accent }}>
        <p.Icon size={16} strokeWidth={2} />
      </span>
      <span className="idims-dd-item-text">
        <span className="idims-mm-title idims-dd-item-label">{p.label}{p.tag && <em className="idims-dd-tag">{p.tag}</em>}</span>
        {p.desc && <span className="idims-mm-desc idims-dd-item-desc">{p.desc}</span>}
      </span>
      {!p.enabled && <span className="idims-dd-lock">{IC.lockSm}</span>}
    </button>
  );

  const renderQuickBtn = (p: {
    label: string; Icon: LucideIcon; enabled: boolean; onOpen: () => void; onPrefetch?: () => void;
  }) => (
    <button key={p.label} type="button" className="c2c-paybtn idims-qbtn" disabled={!p.enabled}
      title={p.enabled ? undefined : NO_PERMISSION}
      onClick={() => { if (p.enabled) p.onOpen(); }}
      onMouseEnter={p.enabled ? p.onPrefetch : undefined}
      onFocus={p.enabled ? p.onPrefetch : undefined}>
      <span className="c2c-paybtn-ico"><p.Icon size={12} strokeWidth={2.3} color="#fff" /></span>
      <span className="c2c-paybtn-label">{p.label}</span>
    </button>
  );

  const renderLeaf = (leaf: Leaf, kind: DD, accent: string, bg: string, variant = '') => {
    const path = leafPath(leaf.id, kind);
    const warm = kind === 'cv' ? () => { void prefetchRoute(path); }
      : path === '/hr/attendance'
        ? () => { void prefetchRoute(path); import('../../pages/hrms/HrAttendance').then(m => m.prefetchAttendance()).catch(() => {}); }
        : undefined;
    return renderMegaItem({
      id: leaf.id, label: leaf.label, tag: LEAF_TAG[leaf.id], desc: LEAF_DESC[leaf.id], Icon: getLucide(leaf.icon), accent, bg, variant,
      enabled: leafCanView(leaf),
      onOpen: () => go(path),
      onPrefetch: warm,
    });
  };

  const renderCol = (groups: Group[], kind: DD, accent: string, bg: string, key?: number) => {
    const variant = key === 0 ? 'idims-dd-item-lg' : 'idims-dd-item-sm';
    return (
      <div key={key} className="idims-dd-col" style={{ borderTop: `3px solid ${accent}` }}>
        {groups.map(g => (
          <div key={g.id} className="idims-dd-group">
            <div className="idims-mm-head idims-dd-section-label" style={{ color: accent }}>
              <span className="dd-sl-dot" style={{ background: accent }} />{g.label}
            </div>
            {g.children.map(leaf => renderLeaf(leaf, kind, accent, bg, variant))}
          </div>
        ))}
      </div>
    );
  };

  const CV_QUICK: { label: string; path: string; icon: string }[] = [
    { label: 'Add Credential', path: '/credentials-vault/my-vault?action=add', icon: 'Plus' },
    { label: 'Add Critical Credential', path: '/credentials-vault/critical-vault?action=add', icon: 'ShieldAlert' },
    { label: 'Generate Password', path: '/credentials-vault/my-vault?action=generate', icon: 'KeyRound' },
    { label: 'Recycle Bin', path: '/credentials-vault/recycle-bin', icon: 'Trash2' },
    { label: 'Import Bulk Credentials', path: '/credentials-vault/import-recovery?tab=import', icon: 'Upload' },
    { label: 'Download Backup', path: '/credentials-vault/import-recovery?tab=backup', icon: 'Download' },
  ];
  const renderCvMega = () => {
    const enabled = isSuperAdmin || user?.user_type === 'client_admin' || !!perms['credentials-vault']?.can_view;
    return (
      <>
        <div className="p2pj-qa-wrap">
          <div className="idims-mm-head idims-dd-section-label p2pj-qa-label" style={{ color: '#0E7490' }}>
            <span className="dd-sl-dot" style={{ background: '#0E7490' }} />QUICK LINKS
          </div>
          <div className="p2pj-qa-row">
            {CV_QUICK.map(q => renderQuickBtn({
              label: q.label, Icon: getLucide(q.icon), enabled,
              onOpen: () => go(q.path), onPrefetch: () => prefetchRoute(q.path),
            }))}
          </div>
        </div>
        <div className="idims-dd-grid" style={{ gridTemplateColumns: `repeat(${cvCols.length}, 1fr)` }}>
          {cvCols.map((groups, i) => renderCol(groups, 'cv', COL_ACCENT[i], COL_BG[i], i))}
        </div>
      </>
    );
  };

  const p2pQaRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (openDD !== 'p2p') return;
    const fit = () => {
      const row = p2pQaRef.current;
      const inner = row?.closest('.idims-dd-inner') as HTMLElement | null;
      if (!row || !inner) return;
      inner.style.zoom = '1';
      const btns = Array.from(row.children) as HTMLElement[];
      const gap = parseFloat(getComputedStyle(row).columnGap || '0') || 0;
      const natural = btns.reduce((t, b) => {
        const lbl = b.querySelector<HTMLElement>('.c2c-paybtn-label');
        const cut = lbl ? Math.max(0, lbl.scrollWidth - lbl.clientWidth) : 0;
        return t + b.offsetWidth + cut;
      }, 0) + gap * Math.max(0, btns.length - 1);
      const avail = row.clientWidth;
      const z = natural > avail ? Math.max(0.6, Math.floor((avail / natural) * 100) / 100) : 1;
      inner.style.zoom = String(z);
    };
    fit();
    const raf = requestAnimationFrame(fit);
    window.addEventListener('resize', fit);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', fit); };
  }, [openDD]);
  const soon = (label: string) => { closeMenus(); toast.info(label, 'Coming soon.'); };

  const runP2p = (e: P2pEntry) => {
    if (e.leaf) { if (leafCanView({ id: e.leaf, label: e.label })) go(e.path ?? p2pLeafPath(e.leaf)); return; }
    if (e.path) { go(e.path); return; }
    soon(e.label);
  };
  const p2pEnabled = (e: P2pEntry) => !e.leaf || leafCanView({ id: e.leaf, label: e.label });

  const renderP2pItem = (e: P2pEntry, c: string, bg: string) => {
    const enabled = p2pEnabled(e);
    return (
      <button key={e.label} type="button" className={`idims-dd-item p2pj-item${enabled ? '' : ' is-locked'}`}
        style={{ '--ac': c, '--hv': bg } as React.CSSProperties}
        aria-disabled={!enabled}
        title={enabled ? undefined : 'You don’t have permission for this module'}
        onClick={() => runP2p(e)}>
        <span className="idims-dd-item-ico" style={{ background: bg }}>{p2pSvg(e.d, c, 16, 2)}</span>
        <span className="idims-dd-item-text">
          <span className="idims-mm-title idims-dd-item-label">{e.label}</span>
          <span className="idims-mm-desc idims-dd-item-desc">{e.desc}</span>
        </span>
        {!enabled && <span className="idims-dd-lock">{IC.lockSm}</span>}
      </button>
    );
  };

  const renderP2pMega = () => (
    <>
      <div className="p2pj-qa-wrap">
        <div className="idims-mm-head idims-dd-section-label p2pj-qa-label" style={{ color: P2P_C.qa }}>
          <span className="dd-sl-dot" style={{ background: P2P_C.qa }} />Quick Action Links
        </div>
        <div className="p2pj-qa-row" ref={p2pQaRef}>
          {P2P_QUICK.map(q => {
            const enabled = p2pEnabled(q);
            return (
              <button key={q.label} type="button" className="c2c-paybtn idims-qbtn" disabled={!enabled}
                title={enabled ? undefined : `${q.label} — you don’t have permission for this module`}
                onMouseEnter={ev => {
                  if (!enabled) return;
                  const s = ev.currentTarget.querySelector<HTMLElement>('.c2c-paybtn-label');
                  ev.currentTarget.title = s && s.scrollWidth > s.clientWidth ? q.label : (q.desc ?? '');
                }}
                onClick={() => runP2p(q)}>
                <span className="c2c-paybtn-ico">{p2pSvg(q.d, '#fff', 12, q.sw ?? 2.3)}</span>
                <span className="c2c-paybtn-label">{q.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="idims-dd-grid p2p-grid">
        <div className="idims-dd-col" style={{ borderTop: `3px solid ${P2P_C.purple}` }}>
          <div className="idims-mm-head idims-dd-section-label" style={{ color: P2P_C.purple }}>
            <span className="dd-sl-dot" style={{ background: P2P_C.purple }} />P2P Master Management
          </div>
          {P2P_MASTER.map(e => renderP2pItem(e, P2P_C.purple, P2P_C.purpleBg))}
        </div>

        <div className="idims-dd-col p2pj-col" style={{ borderTop: `3px solid ${P2P_C.sky}` }}>
          <div className="idims-mm-head idims-dd-section-label" style={{ color: P2P_C.sky }}>
            <span className="dd-sl-dot" style={{ background: P2P_C.sky }} />Procure to Pay (P2P) Lifecycle (P2P Journey)
          </div>
          <div className="p2pj-split">
            {P2P_STAGES.map((s, i) => (
              <div key={s.key} className={`p2pj-sub${i ? ' p2pj-sub--divider' : ''}`}>
                {i > 0 && (
                  <span className="p2pj-flow-arrow">
                    <span className="p2pj-flow-chip" style={{ background: `linear-gradient(135deg,${P2P_STAGES[i - 1].bg},${s.bg})` }}>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={s.c} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 5 16 12 9 19" /></svg>
                    </span>
                  </span>
                )}
                <div className={`p2pj-steplabel p2pj-steplabel--${s.key}`}>
                  <span className="p2pj-dot" />{s.label}
                </div>
                {s.items.map(e => renderP2pItem(e, s.c, s.bg))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );

  const openSalesEntry = (e: SalesEntry) => {
    if (e.leaf) go((e.path ?? salesLeafPath(e.leaf)) + (e.query ?? ''));
    else toast.info('Coming soon', `${e.label} is on its way.`);
  };
  const salesEntryAllowed = (e: SalesEntry) => !e.leaf || leafCanView({ id: e.leaf, label: e.label });
  const renderSalesMega = () => (
    <>
      <div className="p2pj-qa-wrap">
        <div className="idims-mm-head idims-dd-section-label p2pj-qa-label" style={{ color: QUICK_ACCENT }}>
          <span className="dd-sl-dot" style={{ background: QUICK_ACCENT }} />QUICK LINKS
        </div>
        <div className="p2pj-qa-row">
          {SALES_MENU.quick.map(q => renderQuickBtn({
            label: q.label, Icon: q.Icon,
            enabled: salesEntryAllowed(q), onOpen: () => openSalesEntry(q),
          }))}
        </div>
      </div>
      <div className="idims-dd-grid">
        {SALES_MENU.columns.map(col => (
          <div key={col.title} className="idims-dd-col" style={{ borderTop: `3px solid ${col.accent}` }}>
            <div className="idims-dd-group">
              <div className="idims-mm-head idims-dd-section-label" style={{ color: col.accent }}>
                <span className="dd-sl-dot" style={{ background: col.accent }} />{col.title}
              </div>
              {col.items.map(it => renderMegaItem({
                id: it.label, label: it.label, desc: it.desc, Icon: it.Icon,
                accent: col.accent, bg: col.bg, hover: col.hover,
                enabled: salesEntryAllowed(it), onOpen: () => openSalesEntry(it),
              }))}
            </div>
          </div>
        ))}
      </div>
    </>
  );

  const clmCanView = (id: string) => isSuperAdmin || !!perms[id]?.can_view;
  const clmQaRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (openDD !== 'clm') return;
    let busyUntil = 0;
    const fit = () => {
      const wrap = clmQaRef.current;
      const inner = wrap?.closest('.idims-dd-inner') as HTMLElement | null;
      const panel = inner?.parentElement as HTMLElement | null;
      const grid = inner?.querySelector<HTMLElement>('.idims-clm-grid');
      const row = wrap?.querySelector<HTMLElement>('.p2pj-qa-row');
      if (!wrap || !inner || !panel || !grid || !row) return;
      busyUntil = performance.now() + 120;
      inner.style.zoom = '1';
      const cs = getComputedStyle(inner);
      const innerPad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const ws = getComputedStyle(wrap);
      const wrapPad = parseFloat(ws.paddingLeft) + parseFloat(ws.paddingRight);
      const rs = getComputedStyle(row);
      const rowPad = parseFloat(rs.paddingLeft) + parseFloat(rs.paddingRight);
      const gap = parseFloat(rs.columnGap || '0') || 0;
      const btns = Array.from(row.children) as HTMLElement[];
      const qaW = btns.reduce((t, el) => {
        const lbl = el.querySelector<HTMLElement>('.c2c-paybtn-label');
        return t + el.offsetWidth + (lbl ? Math.max(0, lbl.scrollWidth - lbl.clientWidth) : 0);
      }, 0) + gap * Math.max(0, btns.length - 1) + rowPad + wrapPad;
      const gridW = Array.from(grid.children).reduce((t, c) => t + (c as HTMLElement).scrollWidth, 0);
      const natural = Math.max(qaW, gridW) + innerPad;
      const border = panel.offsetWidth - panel.clientWidth;
      const avail = window.innerWidth - 24 - border;
      const z = natural > avail ? Math.max(0.5, Math.floor((avail / natural) * 100) / 100) : 1;
      inner.style.zoom = String(z);
    };
    fit();
    const raf = requestAnimationFrame(fit);
    const t = window.setTimeout(fit, 250);
    let ro: ResizeObserver | undefined;
    const grid = clmQaRef.current?.closest('.idims-dd-inner')?.querySelector('.idims-clm-grid');
    if (grid && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => { if (performance.now() > busyUntil) requestAnimationFrame(fit); });
      Array.from(grid.children).forEach(c => ro!.observe(c));
    }
    window.addEventListener('resize', fit);
    document.fonts?.ready.then(fit).catch(() => {});
    return () => { cancelAnimationFrame(raf); window.clearTimeout(t); ro?.disconnect(); window.removeEventListener('resize', fit); };
  }, [openDD]);

  const renderClmMega = () => {
    const g = (id: string) => clmGroups.find(x => x.id === id);
    const P = '#7C3AED', PB = '#F5F3FF';
    const S = '#0EA5E9', SB = '#F0F9FF';
    const T = '#0D9488', TB = '#F0FDFA';

    const hub = (g('clm.command')?.children || []).filter(l => l.id === 'clm.analytics' || l.id === 'clm.regulatory_defense');
    const ow = g('clm.ops_with');
    const won = g('clm.ops_without');
    const comp = g('clm.compliance');
    const doc = g('clm.documents');
    const wonParent = won?.children.find(l => l.id === 'clm.case_to_case');
    const wonKids = (won?.children || []).filter(l => l.id === 'clm.agreements_sent' || l.id === 'clm.agreements_to_approve');

    const subHead = (label: string, color: string) =>
      <div className="idims-clm-subhead" style={{ color }}><span style={{ background: color }} />{label}</div>;

    return (
      <>
        <div className="p2pj-qa-wrap idims-clm-qa" ref={clmQaRef}>
          <div className="idims-mm-head idims-dd-section-label p2pj-qa-label" style={{ color: QUICK_ACCENT }}>
            <span className="dd-sl-dot" style={{ background: QUICK_ACCENT }} />QUICK LINKS
          </div>
          <div className="p2pj-qa-row">
            {CLM_QUICK.map(q => renderQuickBtn({
              label: q.label, Icon: getLucide(q.icon),
              enabled: clmCanView(q.leaf),
              onOpen: () => go(clmLeafPath(q.leaf) + (q.query ?? '')),
              onPrefetch: () => { void prefetchRoute(clmLeafPath(q.leaf)); },
            }))}
          </div>
        </div>
        <div className="idims-clm-grid">
          <div className="idims-dd-col idims-clm-col-p" style={{ borderTop: `3px solid ${P}` }}>
            <div className="idims-mm-head idims-dd-section-label" style={{ color: P }}><span className="dd-sl-dot" style={{ background: P }} />CLM Intelligence Hub</div>
            {hub.map(l => renderLeaf(l, 'clm', P, PB))}
          </div>
          <div className="idims-dd-col idims-clm-col-s" style={{ borderTop: `3px solid ${S}` }}>
            <div className="idims-mm-head idims-dd-section-label" style={{ color: S }}><span className="dd-sl-dot" style={{ background: S }} />CLM Operations</div>
            <div className="idims-clm-sub">
              <div className="idims-clm-subcol">
                {subHead('With Shipment ID', S)}
                {ow?.children.map(l => renderLeaf(l, 'clm', S, SB))}
              </div>
              <div className="idims-clm-subcol">
                {subHead('Without Shipment ID', S)}
                {wonParent && renderLeaf(wonParent, 'clm', S, SB)}
                {wonKids.length > 0 && (
                  <div className="idims-clm-nest">{wonKids.map(l => renderLeaf(l, 'clm', S, SB))}</div>
                )}
              </div>
            </div>
          </div>
          <div className="idims-dd-col idims-clm-col-t" style={{ borderTop: `3px solid ${T}` }}>
            <div className="idims-mm-head idims-dd-section-label" style={{ color: T }}><span className="dd-sl-dot" style={{ background: T }} />CLM Master Management</div>
            <div className="idims-clm-sub">
              <div className="idims-clm-subcol">
                {subHead('Compliance & Regulatory', T)}
                {comp?.children.map(l => renderLeaf(l, 'clm', T, TB))}
              </div>
              <div className="idims-clm-subcol">
                {subHead('Contract & Document Masters', T)}
                {doc?.children.map(l => renderLeaf(l, 'clm', T, TB))}
              </div>
            </div>
          </div>
        </div>
      </>
    );
  };

  const brandVars = tenantThemeEnabled
    ? ({ '--bp': user?.primary_color || '#6D28D9' } as React.CSSProperties)
    : undefined;

  return (
    <div ref={rootRef} style={brandVars}
      className={`idims-shell ${theme === 'dark' ? 'idims-dark' : ''} ${tenantThemeEnabled ? 'idims-brand' : ''}`}>
      <style>{IDIMS_CSS}</style>
      {openDD && <div className="idims-dd-backdrop" onClick={() => setOpenDD(null)} />}
      <nav className="idims-nav">
        <div className="idims-logo" onClick={() => go('/dashboard')}>
          <img className="idims-logo-full" src={shownLogoSrc} alt="logo"
            fetchPriority="high" decoding="async"
            onError={() => {
              if (!logoWebMissing) setLogoWebMissing(true);
              else if (showDarkLogo) setLogoDarkMissing(true);
            }} />
        </div>
        <div className="idims-divider" />
        <div className="idims-nav-stack">

          <div className="idims-nav-row idims-row-top">
            <button type="button" className="idims-hamburger" aria-label="Menu"
              onClick={() => { setProfileOpen(false); setSearchOpen(false); setMobileOpen(o => !o); }}>
              {mobileOpen ? IC.close : IC.menu}
            </button>
            <div className="idims-search">
              <span className="idims-search-ico">{IC.search}</span>
              <input className="idims-search-input" type="text"
                placeholder="Search modules & sub-modules..."
                value={searchQuery}
                onChange={e => { setSearchQuery(e.target.value); setSearchOpen(true); }}
                onFocus={() => { setOpenDD(null); setBranchOpen(false); setProfileOpen(false); setMoreOpen(false); setSearchOpen(true); }}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); if (searchResults[0]) runSearchNav(searchResults[0].path); }
                }} />
              {searchQuery
                ? <button type="button" className="idims-search-clear" aria-label="Clear search"
                    onClick={() => { setSearchQuery(''); setSearchOpen(false); }}>{IC.close}</button>
                : <span className="idims-search-kbd" aria-hidden="true"><span className="kbd-cmd">⌘</span><span>K</span></span>}
              {searchOpen && searchQuery.trim() && (
                <div className="idims-search-results">
                  {searchResults.length === 0 ? (
                    <div className="idims-search-empty">No modules match “{searchQuery.trim()}”</div>
                  ) : searchResults.map(r => (
                    <button type="button" key={`${r.parent || ''}:${r.id}`} className="idims-search-result"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => runSearchNav(r.path)}>
                      <span className="idims-search-result-ico">{r.icon}</span>
                      <span className="idims-search-result-text">
                        <span className="idims-search-result-label">{r.label}</span>
                        <span className="idims-search-result-sub">{r.parent ? `${r.parent} · Sub-module` : 'Module'}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="idims-nav-right">
              {cvItem && (
                <div className="idims-dd-wrap">
                  <button type="button"
                    className={`idims-cv-btn ${openDD === 'cv' ? 'dd-open' : ''} ${currentTopId === cvItem.id ? 'is-current' : ''}`}
                    aria-current={currentTopId === cvItem.id ? 'page' : undefined}
                    onClick={() => { setBranchOpen(false); setProfileOpen(false); setMoreOpen(false); setSearchOpen(false); setOpenDD(o => o === 'cv' ? null : 'cv'); }}>
                    <span className="idims-cv-ico">{cvItem.icon}</span>
                    <span className="idims-cv-label">{cvItem.label}</span>
                    <span className="dd-chev">{IC.chevSm}</span>
                  </button>
                  {openDD === 'cv' && (
                    <div className="idims-dropdown idims-dd-cv">
                      <div className="idims-dd-topbar" />
                      <div className="idims-dd-inner">{renderCvMega()}</div>
                    </div>
                  )}
                </div>
              )}

              <div className="idims-actions">
                <button type="button" className="idims-action-btn" title="Toggle theme" onClick={() => { closeMenus(); toggleThemeSynced(); }}>
                  {theme === 'dark' ? IC.sun : IC.moon}
                </button>
                <button type="button" className="idims-action-btn idims-fs-btn" title="Fullscreen" onClick={() => { closeMenus(); toggleFs(); }}>
                  {isFs ? IC.minimize : IC.maximize}
                </button>
                {isEmployee && (
                  <button type="button" className="idims-action-btn idims-clock-btn" title="Clock In / Out" onClick={() => go('/clock-in')}>
                    {IC.clock}
                  </button>
                )}
                {!isEmployee && (
                  <button type="button" className="idims-action-btn idims-mail-btn" title="Gmail" onClick={() => go('/gmail')}>
                    {IC.mail}
                  </button>
                )}
                <button type="button" className="idims-action-btn" title="Notifications"
                  onClick={() => { closeMenus(); setNotifOpen(true); }}
                  onMouseEnter={prefetchNotifications}
                  onFocus={prefetchNotifications}>
                  {IC.bell}
                  {notifCount.count > 0 && (
                    <span className="idims-action-count"
                          title={`${notifCount.count} unread notification${notifCount.count === 1 ? '' : 's'}`}>
                      {notifCount.count > 99 ? '99+' : notifCount.count}
                    </span>
                  )}
                </button>
                <button type="button" className="idims-action-btn idims-logout-btn" title="Logout" onClick={() => { closeMenus(); setLogoutOpen(true); }}>
                  {IC.logout}
                </button>
              </div>
              <span className="idims-action-sep" />

              <div className="idims-profile-wrap">
                <button type="button" className="idims-profile-icon" title="Profile" onClick={() => { setOpenDD(null); setBranchOpen(false); setMoreOpen(false); setProfileOpen(o => !o); }}>
                  {photoSrc
                    ? <img src={photoSrc} alt="profile" />
                    : <span className="idims-profile-initials">{user?.initials || (user?.name || '?').slice(0, 2).toUpperCase()}</span>}
                  <span className="idims-online-dot" />
                </button>
                <div className={`idims-profile-panel ${profileOpen ? 'open' : ''}`}>
                  <div className="idims-profile-head">
                    <div className="idims-profile-head-avatar">
                      {photoSrc
                        ? <img src={photoSrc} alt="" />
                        : <span className="idims-profile-initials lg">{user?.initials || (user?.name || '?').slice(0, 2).toUpperCase()}</span>}
                      <span className="idims-profile-head-dot" />
                    </div>
                    <div className="idims-profile-head-info">
                      <div className="idims-profile-head-name">{user?.name || 'User'}</div>
                      <span className="idims-profile-head-badge">{IC.shield}{user?.employee_designation || ROLE_LABEL[user?.user_type || ''] || 'User'}</span>
                      {user?.user_type === 'branch_user' && (
                        <span className="idims-profile-head-badge ceo">Director / CEO</span>
                      )}
                      <div className="idims-profile-head-branch">{IC.building}<span>{branchName}</span></div>
                    </div>
                  </div>
                  <div className="idims-profile-menu">
                    <button type="button" className="idims-profile-item" onClick={() => { setProfileOpen(false); go('/profile'); }}>
                      <span className="idims-profile-item-ico" style={{ background: 'linear-gradient(135deg,#A78BFA,#7C3AED)' }}>{IC.user}</span>
                      <span className="idims-profile-item-label">Profile</span>{IC.chevR}
                    </button>
                    <button type="button" className="idims-profile-item" onClick={() => { setProfileOpen(false); go('/my-team'); }}
                      onMouseEnter={() => { prefetchRoute('/my-team'); import('../../pages/MyTeam').then(m => m.prefetchMyTeam()).catch(() => {}); }}>
                      <span className="idims-profile-item-ico" style={{ background: 'linear-gradient(135deg,#34D399,#059669)' }}>{IC.users}</span>
                      <span className="idims-profile-item-label">My Team</span>{IC.chevR}
                    </button>
                    <button type="button" className="idims-profile-item" onClick={() => { setProfileOpen(false); go('/settings'); }}>
                      <span className="idims-profile-item-ico" style={{ background: 'linear-gradient(135deg,#94A3B8,#64748B)' }}>{IC.gear}</span>
                      <span className="idims-profile-item-label">Settings</span>{IC.chevR}
                    </button>
                    <button type="button" className="idims-profile-item" onClick={() => { setProfileOpen(false); go('/documentation'); }}>
                      <span className="idims-profile-item-ico" style={{ background: 'linear-gradient(135deg,#38BDF8,#0284C7)' }}>{IC.book}</span>
                      <span className="idims-profile-item-label">Documentation Guide</span>{IC.chevR}
                    </button>
                    <button type="button" className="idims-profile-item" onClick={() => { setProfileOpen(false); window.dispatchEvent(new Event('idims:open-theme-customizer')); }}>
                      <span className="idims-profile-item-ico" style={{ background: 'linear-gradient(135deg,#F0ABFC,#C026D3)' }}>{IC.palette}</span>
                      <span className="idims-profile-item-label">Theme Customizer</span>{IC.chevR}
                    </button>
                    <div className="idims-profile-divider" />
                    <button type="button" className="idims-profile-item idims-profile-logout" onClick={() => { setProfileOpen(false); setLogoutOpen(true); }}>
                      <span className="idims-profile-item-ico" style={{ background: 'linear-gradient(135deg,#FB7185,#E11D48)' }}>{IC.logout}</span>
                      <span className="idims-profile-item-label">Logout</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="idims-nav-row idims-row-bottom">
            <div className="idims-nav-ghost" ref={navGhostRef} aria-hidden="true">
              {barItems.map(item => (
                <span className="idims-nav-btn" key={item.id}>
                  <span className="idims-ico">{item.icon}</span>{item.label}
                  {item.dd && <span className="dd-chev">{IC.chevSm}</span>}
                </span>
              ))}
            </div>
            <div className="idims-nav-items" ref={navItemsRef}>
              {visibleNav.map(item => (
                item.dd ? (
                  <div className="idims-dd-wrap" key={item.id}>
                    <button type="button"
                      className={`idims-nav-btn ${openDD === item.dd ? 'dd-open' : ''} ${currentTopId === item.id ? 'is-current' : ''}`}
                      aria-current={currentTopId === item.id ? 'page' : undefined}
                      onClick={(e) => {
                        setBranchOpen(false); setProfileOpen(false); setMoreOpen(false);
                        const r = e.currentTarget.getBoundingClientRect();
                        setDdAnchor({ left: Math.round(r.left), top: Math.round(r.bottom + 8) });
                        setOpenDD(o => o === item.dd ? null : item.dd!);
                      }}>
                      <span className="idims-ico">{item.icon}</span>{item.label}
                      <span className="dd-chev">{IC.chevSm}</span>
                    </button>
                    {openDD === item.dd && (
                      <div
                        className={`idims-dropdown ${item.dd === 'hr' ? 'idims-dd-wide' : ''}${item.dd === 'clm' ? 'idims-dd-clm' : ''}${item.dd === 'p2p' ? 'idims-dd-p2p' : ''}${item.dd === 'inv' ? ' idims-dd-inv' : ''}${item.dd === 'sales' ? ' idims-dd-sm' : ''}`}
                        ref={item.dd === 'inv' ? anchorDd : undefined}
                        style={item.dd === 'inv' && ddAnchor
                          ? { left: ddAnchor.left, top: ddAnchor.top, transform: 'none' }
                          : undefined}
                      >
                        <div className="idims-dd-topbar" />
                        <div className="idims-dd-inner">
                          {item.dd === 'clm' ? renderClmMega() : item.dd === 'cv' ? renderCvMega() : item.dd === 'p2p' ? renderP2pMega() : item.dd === 'sales' ? renderSalesMega() : (
                            (() => {
                              const allCols = colsFor(item.dd!);
                              return (
                                <div className="idims-dd-grid" style={{ gridTemplateColumns: `repeat(${allCols.length || 1}, 1fr)` }}>
                                  {allCols.map((groups, i) => renderCol(groups, item.dd!, COL_ACCENT[i], COL_BG[i], i))}
                                </div>
                              );
                            })()
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <button type="button" key={item.id}
                    className={`idims-nav-btn ${currentTopId === item.id ? 'is-current' : ''}`}
                    aria-current={currentTopId === item.id ? 'page' : undefined}
                    onClick={() => go(topPath(item.id))}
                    onMouseEnter={() => warmTop(item.id)}
                    onFocus={() => warmTop(item.id)}>
                    <span className="idims-ico">{item.icon}</span>{item.label}
                  </button>
                )
              ))}

              {overflowNav.length > 0 && (
                <div className="idims-dd-wrap idims-more-wrap">
                  <button type="button"
                    className={`idims-nav-btn ${moreOpen ? 'dd-open' : ''} ${overflowNav.some(i => i.id === currentTopId) ? 'is-current' : ''}`}
                    onClick={() => { setBranchOpen(false); setProfileOpen(false); setOpenDD(null); setMoreOpen(o => !o); }}>
                    <span className="idims-ico">{IC.more}</span>More
                    <span className="dd-chev">{IC.chevSm}</span>
                  </button>
                  {moreOpen && (
                    <div className="idims-more-panel">
                      {overflowNav.map(item => (
                        item.dd ? (
                          <div key={item.id} className="idims-more-group">
                            <button type="button" className={`idims-more-item ${moreExpand === item.dd ? 'open' : ''}`}
                              onClick={() => setMoreExpand(e => e === item.dd ? null : item.dd!)}>
                              <span className="idims-ico">{item.icon}</span><span className="idims-more-label">{item.label}</span>
                              <span className="idims-more-chev">{IC.chevSm}</span>
                            </button>
                            {moreExpand === item.dd && (
                              <div className="idims-more-sub">
                                {colsFor(item.dd).flat().map(g => (
                                  <div key={g.id} className="idims-more-subgroup">
                                    <div className="idims-more-sub-label">{g.label}</div>
                                    {g.children.map(l => {
                                      const enabled = leafCanView(l);
                                      return (
                                        <button type="button" key={l.id}
                                          className={`idims-more-sub-item${enabled ? '' : ' is-locked'}`}
                                          aria-disabled={!enabled}
                                          title={enabled ? undefined : 'You don’t have permission for this module'}
                                          onClick={() => { if (enabled) go(leafPath(l.id, item.dd!)); }}>{l.label}</button>
                                      );
                                    })}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          <button type="button" key={item.id} className="idims-more-item"
                            onClick={() => go(topPath(item.id))}
                            onMouseEnter={() => warmTop(item.id)}
                            onFocus={() => warmTop(item.id)}>
                            <span className="idims-ico">{item.icon}</span><span className="idims-more-label">{item.label}</span>
                          </button>
                        )
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </nav>

      {mobileOpen && (
        <>
          <div className="idims-mob-backdrop" onClick={() => setMobileOpen(false)} />
          <div className="idims-mobile-panel">
            {isEmployee && (
              <button type="button" className="idims-mob-item"
                onClick={() => go('/clock-in')}>
                <span className="idims-ico">{IC.clock}</span><span className="idims-mob-label">Clock In / Out</span>
              </button>
            )}
            {navItems.map(item => (
              item.dd ? (
                <div key={item.id} className="idims-mob-group">
                  <button type="button" className={`idims-mob-item ${mobileExpand === item.dd ? 'open' : ''}`}
                    onClick={() => setMobileExpand(e => e === item.dd ? null : item.dd!)}>
                    <span className="idims-ico">{item.icon}</span><span className="idims-mob-label">{item.label}</span>
                    <span className="idims-mob-chev">{IC.chevSm}</span>
                  </button>
                  {mobileExpand === item.dd && (
                    <div className="idims-mob-sub">
                      {colsFor(item.dd).flat().map(g => (
                        <div key={g.id} className="idims-mob-subgroup">
                          <div className="idims-mob-sub-label">{g.label}</div>
                          {g.children.map(l => {
                            const enabled = leafCanView(l);
                            return (
                              <button type="button" key={l.id}
                                className={`idims-mob-sub-item${enabled ? '' : ' is-locked'}`}
                                aria-disabled={!enabled}
                                title={enabled ? undefined : 'You don’t have permission for this module'}
                                onClick={() => { if (enabled) go(leafPath(l.id, item.dd!)); }}>{l.label}</button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <button type="button" key={item.id} className="idims-mob-item"
                  onClick={() => go(topPath(item.id))}
                  onTouchStart={() => warmTop(item.id)}>
                  <span className="idims-ico">{item.icon}</span><span className="idims-mob-label">{item.label}</span>
                </button>
              )
            ))}
          </div>
        </>
      )}

      <NotificationsDrawer open={notifOpen} onClose={() => setNotifOpen(false)} onCountChange={notifCount.refresh} />

      {logoutOpen && (
        <div className="idims-logout-overlay" onMouseDown={e => { if (e.target === e.currentTarget) setLogoutOpen(false); }}>
          <div className="idims-logout-modal" role="dialog" aria-modal="true">
            <div className="idims-logout-icon">{IC.logoutBig}</div>
            <div className="idims-logout-title">Log out?</div>
            <div className="idims-logout-text">Are you sure you want to log out? You'll need to sign in again to continue.</div>
            <div className="idims-logout-actions">
              <button type="button" className="idims-btn-cancel" onClick={() => setLogoutOpen(false)}>Cancel</button>
              <button type="button" className="idims-btn-confirm" onClick={() => { setLogoutOpen(false); logout(); }}>Log Out</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const NO_PERMISSION = 'You don’t have permission for this module';
const QUICK_ACCENT = '#0E7490';

type SalesEntry = { label: string; Icon: LucideIcon; leaf?: string; /** Its own page, opened with the leaf's permission. */ path?: string; query?: string; desc?: string };
type SalesColumn = { title: string; accent: string; bg: string; hover: string; items: SalesEntry[] };

const SALES_MENU: { quick: SalesEntry[]; columns: SalesColumn[] } = {
  quick: [
    { label: 'Add Customer', Icon: UserPlus, leaf: 'sales.customers', query: '?add=1' },
    { label: 'Add Consignee', Icon: MapPin, leaf: 'sales.consignee', query: '?add=1' },
    { label: 'Create Quotation', Icon: FilePlus, leaf: 'sales.quotation_vs_pi', query: '?tab=quotation' },
    { label: 'Create PI', Icon: Receipt, leaf: 'sales.quotation_vs_pi', query: '?tab=pi' },
    { label: 'Add Meeting', Icon: CalendarCheck, leaf: 'sales.productivity_tracker', query: '?tab=meeting&add=1' },
  ],
  columns: [
    {
      title: 'SALES ANALYTICS & TRACKING', accent: '#7C3AED', bg: '#F5F3FF', hover: '#7C3AED',
      items: [
        { label: 'Sales Analytics', desc: 'Review sales trends and performance.', Icon: ChartLine, leaf: 'sales.analytics' },
        { label: 'Sourcing Summary Tracker', desc: 'Track product sourcing by opportunity.', Icon: SearchCheck },
      ],
    },
    {
      title: 'CORE SALES OPERATIONS', accent: '#0EA5E9', bg: '#F0F9FF', hover: '#0284C7',
      items: [
        { label: 'My Sales Opportunities', desc: 'Manage your active sales opportunities.', Icon: Target, leaf: 'sales.workplace' },
        { label: 'Customers', desc: 'Manage customer records.', Icon: Users, leaf: 'sales.customers' },
        { label: 'Consignees', desc: 'Manage consignee records.', Icon: Truck, leaf: 'sales.consignee' },
      ],
    },
    {
      title: 'SALES HISTORY & ADMINISTRATION', accent: '#0D9488', bg: '#F0FDFA', hover: '#0D9488',
      items: [
        { label: 'Sales Meeting Planner', desc: 'Schedule and track virtual and in-person meetings.', Icon: CalendarCheck, leaf: 'sales.productivity_tracker' },
        { label: 'Quotation to PI Conversion History', desc: 'View converted quotations and their PIs.', Icon: Repeat, leaf: 'sales.quotation_vs_pi' },
        { label: 'Closed Leads', desc: 'Review previously closed leads.', Icon: CircleCheckBig },
        { label: 'Activity Logs', desc: 'See who did what and when.', Icon: History, leaf: 'sales.workplace', path: '/sales/activity-logs' },
      ],
    },
  ],
};

const CLM_QUICK: { label: string; icon: string; leaf: string; query?: string }[] = [
  { label: 'Add Segment', icon: 'ClmGridPlus', leaf: 'clm.segment', query: '?add=1' },
  { label: 'Add Segment Rule', icon: 'ClmGrid', leaf: 'clm.document_panel' },
  { label: 'Add Authority', icon: 'Award', leaf: 'clm.authority', query: '?add=1' },
  { label: 'Add Clause', icon: 'ClmBook', leaf: 'clm.clause_library' },
  { label: 'Add Segment wise T&C', icon: 'ClmLines', leaf: 'clm.terms_conditions' },
  { label: 'Draft New Trade Document', icon: 'Hexagon', leaf: 'clm.trade_documents' },
  { label: 'Draft New Agreement', icon: 'Users', leaf: 'clm.agreements' },
  { label: 'Create CTC Contract', icon: 'FileText', leaf: 'clm.case_to_case' },
];

const COL_ACCENT = ['#7C3AED', '#0EA5E9', '#0D9488', '#7C3AED', '#0EA5E9', '#0D9488'];
const COL_BG = ['#F5F3FF', '#F0F9FF', '#F0FDFA', '#F5F3FF', '#F0F9FF', '#F0FDFA'];
type P2pEntry = { label: string; desc?: string; d: string; sw?: number; leaf?: string; path?: string };

const P2P_C = {
  purple: '#7C3AED', purpleBg: '#F5F3FF',
  sky: '#0EA5E9', skyBg: '#F0F9FF',
  teal: '#0D9488', tealBg: '#F0FDFA',
  amber: '#F59E0B', amberBg: '#FFFBEB',
  green: '#10B981', greenBg: '#ECFDF5',
  qa: '#0E7490',
};

const p2pSvg = (d: string, color: string, size: number, sw: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw}
    strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: d }} />
);

const P2P_D = {
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  pay: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  pkg: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
};

const P2P_QUICK: P2pEntry[] = [
  { label: 'P2P Command Center', sw: 2.2, d: '<rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/>' },
  { label: 'Product Vs Supplier Tracker', desc: 'Product Vs Supplier Tracker — opens Product Management', leaf: 'p2p.product', d: '<polyline points="17 3 21 7 17 11"/><line x1="21" y1="7" x2="9" y2="7"/><polyline points="7 13 3 17 7 21"/><line x1="3" y1="17" x2="15" y2="17"/>' },
  { label: 'Procurement to Inventory Tracker', desc: 'Manage and track all inventory records through a single tracker.', sw: 2.2, d: P2P_D.pkg },
  { label: 'Create New Procurement', sw: 2.6, d: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>' },
  { label: 'Create RFQ', desc: 'Create a Request for Quotation (RFQ)', leaf: 'p2p.rfq', path: '/p2p/rfq?create=1', sw: 2.2, d: P2P_D.doc + '<line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/>' },
  { label: 'Create PO', leaf: 'p2p.order', sw: 2.1, d: P2P_D.doc + '<line x1="12" y1="13" x2="12" y2="17"/><line x1="10" y1="15" x2="14" y2="15"/>' },
  { label: 'Physical Inspection', d: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>' },
  { label: 'Create SPI', leaf: 'p2p.invoice', d: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>' },
  { label: 'Procurement Payment', d: P2P_D.pay },
];

const P2P_MASTER: P2pEntry[] = [
  { label: 'Product Master', desc: 'Add and manage product records', leaf: 'p2p.product', d: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>' },
  { label: 'Supplier Master', desc: 'Add and manage supplier records', leaf: 'p2p.supplier', d: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>' },
  { label: 'Service Master', desc: 'Add and manage service records', leaf: 'p2p.service', d: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>' },
];

const P2P_STAGES: { key: string; label: string; c: string; bg: string; items: P2pEntry[] }[] = [
  { key: 'amber', label: 'Procurement Management', c: P2P_C.amber, bg: P2P_C.amberBg, items: [
    { label: 'Unified Procurements Tracker', desc: 'All procurements in one place', d: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>' },
    { label: 'Sourcing Target Management', desc: 'Assign and track sourcing targets', leaf: 'p2p.sourcing_tracker', d: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><polyline points="8 11 10 13 14 9"/>' },
    { label: 'Request for Quotations (RFQ)', desc: 'Create RFQs and compare quotations', leaf: 'p2p.rfq', d: P2P_D.doc + '<line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>' },
    { label: 'Journey: Procure to Pay (P2P)', desc: 'Follow each procurement to payment', leaf: 'p2p.case_to_case', d: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>' },
  ] },
  { key: 'teal', label: 'Purchase Management', c: P2P_C.teal, bg: P2P_C.tealBg, items: [
    { label: 'Purchase Order (PO)', desc: 'Raise and track purchase orders', leaf: 'p2p.order', d: P2P_D.doc + '<line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>' },
    { label: 'Advance Refund Management', desc: 'Recover advance when no invoice', leaf: 'p2p.advance_refund', d: P2P_D.doc + '<polyline points="12 18 9 15 12 12"/><path d="M9 15h5a2 2 0 0 0 2-2v-1"/>' },
    { label: 'Supplier Debit Note', desc: 'Recover excess paid on invoices', d: P2P_D.doc + '<line x1="8" y1="15" x2="16" y2="15"/>' },
  ] },
  { key: 'sky', label: 'Inventory Management', c: P2P_C.sky, bg: P2P_C.skyBg, items: [
    { label: 'SPI (Temporary Putaway)', desc: 'Log supplier invoice before GRN', leaf: 'p2p.invoice', d: '<rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/>' },
    { label: 'GRN (Inward)', desc: 'Confirm goods received into stock', d: '<rect x="4" y="4" width="16" height="18" rx="2"/><polyline points="9 11 12 14 17 9"/>' },
    { label: 'QA (Stock Inspection)', desc: 'Inspect stock before it is used', d: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>' },
  ] },
  { key: 'green', label: 'Payment Management', c: P2P_C.green, bg: P2P_C.greenBg, items: [
    { label: 'Procurement Payment Management', desc: 'Pay suppliers for each procurement', d: P2P_D.pay },
    { label: 'Payment Request Management', desc: 'Approve or reject payment requests', leaf: 'p2p.payment_request', d: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>' },
  ] },
];

const IC = {
  grid: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zm0 10h8v8h-8v-8zM3 13h8v8H3v-8z" /></svg>,
  wrench: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2-2 2.6-2.6z" /></svg>,
  menu: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" /></svg>,
  close: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>,
  lock: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zm-9-2a3 3 0 0 1 6 0v2H9V6zm4 9.73V18h-2v-2.27a2 2 0 1 1 2 0z" /></svg>,
  lockSm: <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zm-9-2a3 3 0 0 1 6 0v2H9V6zm4 9.73V18h-2v-2.27a2 2 0 1 1 2 0z" /></svg>,
  compass: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path fillRule="evenodd" clipRule="evenodd" d="M12 22c5.52 0 10-4.48 10-10S17.52 2 12 2 2 6.48 2 12s4.48 10 10 10zm4.24-14.24l-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12z" /></svg>,
  users: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" /></svg>,
  trend: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M16 6l2.29 2.29-4.88 4.88-4-4L2 16.59 3.41 18l6-6 4 4 6.3-6.29L22 12V6h-6z" /></svg>,
  file: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z" /></svg>,
  book: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>,
  cart: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M7 18c-1.1 0-1.99.9-1.99 2S5.9 22 7 22s2-.9 2-2-.9-2-2-2zM1 2v2h2l3.6 7.59-1.35 2.45c-.16.28-.25.61-.25.96 0 1.1.9 2 2 2h12v-2H7.42c-.14 0-.25-.11-.25-.25l.03-.12.9-1.63h7.45c.75 0 1.41-.41 1.75-1.03l3.58-6.49A1 1 0 0 0 20 4H5.21l-.94-2H1zm16 16c-1.1 0-1.99.9-1.99 2s.89 2 1.99 2 2-.9 2-2-.9-2-2-2z" /></svg>,
  card: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></svg>,
  rupee: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h12M6 8h12M9 3c3.5 0 5.5 2 5.5 5S12.5 13 9 13H6l7 8" /></svg>,
  branch: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="6" y1="3" x2="6" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" /></svg>,
  more: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>,
  globe: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z" /></svg>,
  warehouse: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21V9l9-6 9 6v12" /><path d="M9 21v-7h6v7" /><line x1="3" y1="21" x2="21" y2="21" /></svg>,
  box: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path fillRule="evenodd" clipRule="evenodd" d="M12 1.95l9.05 4.52v11.06L12 22.05l-9.05-4.52V6.47L12 1.95zm0 2.24L5.66 7.36 12 10.53l6.34-3.17L12 4.19zM4.95 9.03v7.25L11 19.3v-7.25L4.95 9.03zm14.1 0L13 12.05v7.25l6.05-3.02V9.03z" /></svg>,
  db: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C7.58 2 4 3.57 4 5.5S7.58 9 12 9s8-1.57 8-3.5S16.42 2 12 2zM4 7.97v4.53C4 14.43 7.58 16 12 16s8-1.57 8-3.5V7.97c-1.72 1.4-4.66 2.13-8 2.13s-6.28-.73-8-2.13zm0 7v3.53C4 20.43 7.58 22 12 22s8-1.57 8-3.5V14.97c-1.72 1.4-4.66 2.13-8 2.13s-6.28-.73-8-2.13z" /></svg>,
  search: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>,
  building: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-4" /><path d="M9 9v.01M9 12v.01M9 15v.01M9 18v.01" /></svg>,
  chev: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>,
  chevSm: <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>,
  chevR: <svg className="idims-profile-item-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6" /></svg>,
  layers: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2 2 7l10 5 10-5-10-5z" /><path d="M2 17l10 5 10-5M2 12l10 5 10-5" /></svg>,
  truck: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 17h4V5H2v12h3" /><path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h1" /><circle cx="7.5" cy="17.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></svg>,
  check: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>,
  moon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>,
  sun: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></svg>,
  maximize: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3" /></svg>,
  minimize: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3m8 0v-3a2 2 0 0 1 2-2h3" /></svg>,
  resume: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M10.5 9.2v5.6l4.3-2.8z" fill="currentColor" stroke="none" /></svg>,
  stop: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><rect x="9" y="9" width="6" height="6" rx="1" /></svg>,
  clock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15.5 14" /></svg>,
  mail: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></svg>,
  bell: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>,
  logout: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>,
  logoutBig: <svg viewBox="0 0 24 24" fill="none" stroke="#E11D48" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 32, height: 32 }}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>,
  shield: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2 4 5v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V5l-8-3z" /></svg>,
  user: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" /></svg>,
  gear: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>,
  dot: <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="6" /></svg>,
  palette: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3a9 9 0 1 0 0 18c.83 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1-.24-.27-.39-.62-.39-1 0-.83.67-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.42-4.03-8-9-8z" /><circle cx="7.5" cy="11.5" r="1.2" fill="currentColor" /><circle cx="11" cy="7.5" r="1.2" fill="currentColor" /><circle cx="15.5" cy="9" r="1.2" fill="currentColor" /></svg>,
};
