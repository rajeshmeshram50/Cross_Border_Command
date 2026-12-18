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
  'p2p.bulk_sourcing': 'Manage bulk sourcing requests.',
  'p2p.sourcing_tracker': 'Assign sourcing targets and manage Requests for Quotation (RFQs).',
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
    case 'sales.productivity_tracker': return '/sales/todo';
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
    case 'p2p.bulk_sourcing': return '/p2p/bulk-sourcing';
    case 'p2p.sourcing_tracker': return '/p2p/sourcing-tracker';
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
  // CredVault menu opened: fetch its pages in idle time (one by one, skipped on slow/save-data networks).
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
      // Temporarily hidden from the header (route still works) — uncomment to show again.
      // if (can('dev-tools')) items.push({ id: 'dev-tools', label: 'Dev Tools', icon: IC.wrench });
      return items;
    }

    if (role === 'client_admin') {
      items.push({ id: 'branches', label: 'Branches', icon: IC.branch });
      items.push({ id: 'master', label: 'Master', icon: IC.db });
      items.push({ id: 'permissions', label: 'Permissions', icon: IC.shield });
      // CredVault is a branch-level vault, so the client tier does not carry it
      // in the header. The route still resolves for anyone who has the module.
      items.push({ id: 'my-plan', label: 'My Plan', icon: IC.card });
      // Temporarily hidden from the header (route still works) — uncomment to show again.
      // if (can('dev-tools')) items.push({ id: 'dev-tools', label: 'Dev Tools', icon: IC.wrench });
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
    // Temporarily hidden from the header (route still works) — uncomment to show again.
    // if (can('inventory')) items.push({ id: 'inventory', label: 'Inventory Management System', icon: IC.box });
    if (hasGroupView('master.')) items.push({ id: 'master', label: 'Master', icon: IC.db });
    if (role === 'branch_user' || role === 'employee') {
      items.push({ id: 'permissions', label: 'Permissions', icon: IC.shield });
    }
    // Temporarily hidden from the header (route still works) — uncomment to show again.
    // if (can('dev-tools')) items.push({ id: 'dev-tools', label: 'Dev Tools', icon: IC.wrench });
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

  /** One mega-menu entry (icon tile, title, description, lock). Shared by every menu. */
  const renderMegaItem = (p: {
    id: string; label: string; desc?: string; Icon: LucideIcon; accent: string; bg: string; enabled: boolean;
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
        <span className="idims-dd-item-label">{p.label}</span>
        {p.desc && <span className="idims-dd-item-desc">{p.desc}</span>}
      </span>
      {!p.enabled && <span className="idims-dd-lock">{IC.lockSm}</span>}
    </button>
  );

  /** One Quick Links / Quick Actions button. Shared by the CredVault and Sales menus. */
  const renderQuickBtn = (p: {
    label: string; Icon: LucideIcon; enabled: boolean; onOpen: () => void; onPrefetch?: () => void; className?: string;
  }) => (
    <button key={p.label} type="button" className={`c2c-paybtn ${p.className ?? 'p2pj-actbtn'}`} disabled={!p.enabled}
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
    /* What hovering the item starts. CredVault: the page's code. Attendance:
       the page's code and its opening request, which is two heavy reads in
       one trip, so it is back (or nearly) by the time the click lands. */
    const warm = kind === 'cv' ? () => { void prefetchRoute(path); }
      : path === '/hr/attendance'
        ? () => { void prefetchRoute(path); import('../../pages/hrms/HrAttendance').then(m => m.prefetchAttendance()).catch(() => {}); }
        : undefined;
    return renderMegaItem({
      id: leaf.id, label: leaf.label, desc: LEAF_DESC[leaf.id], Icon: getLucide(leaf.icon), accent, bg, variant,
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
            <div className="idims-dd-section-label" style={{ color: accent }}>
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
          <div className="idims-dd-section-label p2pj-qa-label" style={{ color: '#0E7490' }}>
            <span className="dd-sl-dot" style={{ background: '#0E7490' }} />QUICK ACTIONS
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

  // ── P2P mega menu (port of the Kryptone_V2 prototype) ──────────────────
  // Row 1: Quick Action Links. Row 2: Analytics & Insights (collapsible) |
  // Master Management | P2P Lifecycle split into 4 stages. Entries with a
  // `leaf` use that menu leaf's permission + route; entries without a route
  // are pages not built yet and show a "Coming soon" toast.
  /* P2P mega menu: shrink its content just enough that every Quick Action label fits in full
     (no "…") at any screen size / browser zoom. Measures the buttons' natural width against the
     row and sets CSS zoom on the panel's inner wrapper (the panel box itself keeps its size and
     position). 1 on wide screens; never below .6. */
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
  const [p2pAnaOpen, setP2pAnaOpen] = useState<Record<string, boolean>>({});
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
          <span className="idims-dd-item-label">{e.label}</span>
          <span className="idims-dd-item-desc">{e.desc}</span>
        </span>
        {!enabled && <span className="idims-dd-lock">{IC.lockSm}</span>}
      </button>
    );
  };

  const renderP2pMega = () => (
    <>
      <div className="p2pj-qa-wrap">
        <div className="idims-dd-section-label p2pj-qa-label" style={{ color: P2P_C.qa }}>
          <span className="dd-sl-dot" style={{ background: P2P_C.qa }} />Quick Action Links
        </div>
        <div className="p2pj-qa-row" ref={p2pQaRef}>
          {P2P_QUICK.map(q => {
            const enabled = p2pEnabled(q);
            return (
              <button key={q.label} type="button" className="c2c-paybtn p2pj-actbtn" disabled={!enabled}
                title={enabled ? undefined : `${q.label} — you don’t have permission for this module`}
                // Label cut off with "…" → tooltip shows the full label; otherwise the description (if any).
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
          <div className="idims-dd-section-label" style={{ color: P2P_C.purple }}>
            <span className="dd-sl-dot" style={{ background: P2P_C.purple }} />P2P Analytics &amp; Insights
          </div>
          <div className="p2pj-ana-tree">
            {P2P_ANALYTICS.map(g => {
              const open = !!p2pAnaOpen[g.key];
              return (
                <div key={g.key} className="p2pj-ana-group">
                  <button type="button" className="p2pj-ana-grouphead" style={{ color: g.text }} aria-expanded={open}
                    onClick={() => setP2pAnaOpen(s => ({ ...s, [g.key]: !s[g.key] }))}>
                    <span className="p2pj-ana-grouphead-main"><span className="p2pj-dot" style={{ background: g.c }} />{g.label}</span>
                    <svg className="p2pj-ana-chev" style={{ transform: open ? 'rotate(90deg)' : 'none' }} width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 6 15 12 9 18" /></svg>
                  </button>
                  {open && <div className="p2pj-ana-groupbody">{g.items.map(e => renderP2pItem(e, g.c, g.bg))}</div>}
                </div>
              );
            })}
          </div>
        </div>

        <div className="idims-dd-col" style={{ borderTop: `3px solid ${P2P_C.purple}` }}>
          <div className="idims-dd-section-label" style={{ color: P2P_C.purple }}>
            <span className="dd-sl-dot" style={{ background: P2P_C.purple }} />P2P Master Management
          </div>
          {P2P_MASTER.map(e => renderP2pItem(e, P2P_C.purple, P2P_C.purpleBg))}
        </div>

        <div className="idims-dd-col p2pj-col" style={{ borderTop: `3px solid ${P2P_C.sky}` }}>
          <div className="idims-dd-section-label" style={{ color: P2P_C.sky }}>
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

  // Sales Matrix mega menu (config: SALES_MENU at the bottom of this file).
  // An entry with a `leaf` opens that page under its permission; one without is not built yet.
  const openSalesEntry = (e: SalesEntry) => {
    if (e.leaf) go(salesLeafPath(e.leaf) + (e.query ?? ''));
    else toast.info('Coming soon', `${e.label} is on its way.`);
  };
  const salesEntryAllowed = (e: SalesEntry) => !e.leaf || leafCanView({ id: e.leaf, label: e.label });
  const renderSalesMega = () => (
    <>
      <div className="p2pj-qa-wrap">
        <div className="idims-dd-section-label p2pj-qa-label" style={{ color: QUICK_ACCENT }}>
          <span className="dd-sl-dot" style={{ background: QUICK_ACCENT }} />QUICK LINKS
        </div>
        <div className="p2pj-qa-row is-compact">
          {SALES_MENU.quick.map(q => renderQuickBtn({
            label: q.label, Icon: q.Icon, className: 'idims-sm-qbtn',
            enabled: salesEntryAllowed(q), onOpen: () => openSalesEntry(q),
          }))}
        </div>
      </div>
      <div className="idims-dd-grid">
        {SALES_MENU.columns.map(col => (
          <div key={col.title} className="idims-dd-col" style={{ borderTop: `3px solid ${col.accent}` }}>
            <div className="idims-dd-group">
              <div className="idims-dd-section-label" style={{ color: col.accent }}>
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
          <div className="idims-dd-section-label p2pj-qa-label" style={{ color: QUICK_ACCENT }}>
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
            <div className="idims-dd-section-label" style={{ color: P }}><span className="dd-sl-dot" style={{ background: P }} />CLM Intelligence Hub</div>
            {hub.map(l => renderLeaf(l, 'clm', P, PB))}
          </div>
          <div className="idims-dd-col idims-clm-col-s" style={{ borderTop: `3px solid ${S}` }}>
            <div className="idims-dd-section-label" style={{ color: S }}><span className="dd-sl-dot" style={{ background: S }} />CLM Operations</div>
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
            <div className="idims-dd-section-label" style={{ color: T }}><span className="dd-sl-dot" style={{ background: T }} />CLM Master Management</div>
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
                : <span className="idims-search-kbd">⌘K</span>}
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
                    <div className="idims-dropdown">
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

/** A Sales Matrix menu entry: `leaf` = permission / route id; no leaf = page not built yet ("Coming soon").
 *  `query` is appended to the leaf's route (e.g. which tab the page opens on). */
type SalesEntry = { label: string; Icon: LucideIcon; leaf?: string; query?: string; desc?: string };
type SalesColumn = { title: string; accent: string; bg: string; hover: string; items: SalesEntry[] };

/** Sales Matrix mega menu, as in the Figma (buildSalesMatrix): Quick Links, then 3 columns. */
const SALES_MENU: { quick: SalesEntry[]; columns: SalesColumn[] } = {
  quick: [
    { label: 'Add Customer', Icon: UserPlus, leaf: 'sales.customers', query: '?add=1' },
    { label: 'Add Consignee', Icon: MapPin, leaf: 'sales.consignee', query: '?add=1' },
    { label: 'Create Quotation', Icon: FilePlus, leaf: 'sales.quotation_vs_pi', query: '?tab=quotation' },
    { label: 'Create PI', Icon: Receipt, leaf: 'sales.quotation_vs_pi', query: '?tab=pi' },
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
        { label: 'Activity Logs', desc: 'See who did what and when.', Icon: History },
      ],
    },
  ],
};

const CLM_QUICK: { label: string; icon: string; leaf: string; query?: string }[] = [
  { label: 'Add Segment', icon: 'LayoutGrid', leaf: 'clm.segment', query: '?add=1' },
  { label: 'Add Segment Rule', icon: 'PenSquare', leaf: 'clm.document_panel' },
  { label: 'Add Authority', icon: 'Award', leaf: 'clm.authority', query: '?add=1' },
  { label: 'Add Clause', icon: 'BookOpen', leaf: 'clm.clause_library' },
  { label: 'Add Segment wise T&C', icon: 'List', leaf: 'clm.terms_conditions' },
  { label: 'Draft New Trade Document', icon: 'Hexagon', leaf: 'clm.trade_documents' },
  { label: 'Draft New Agreement', icon: 'Users', leaf: 'clm.agreements' },
  { label: 'Create CTC Contract', icon: 'FileText', leaf: 'clm.case_to_case' },
];

const COL_ACCENT = ['#7C3AED', '#0EA5E9', '#0D9488', '#7C3AED', '#0EA5E9', '#0D9488'];
const COL_BG = ['#F5F3FF', '#F0F9FF', '#F0FDFA', '#F5F3FF', '#F0F9FF', '#F0FDFA'];
// P2P mega menu data. `d` is the inner markup of a 24x24 stroke icon (static
// strings, copied from the prototype). `leaf` = existing P2P menu leaf: its
// permission gates the entry and its route is opened. No leaf and no path =
// page not built yet ("Coming soon").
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
  { label: 'Create RFQ', desc: 'Create a Request for Quotation (RFQ)', leaf: 'p2p.sourcing_tracker', sw: 2.2, d: P2P_D.doc + '<line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/>' },
  { label: 'Create PO', leaf: 'p2p.order', sw: 2.1, d: P2P_D.doc + '<line x1="12" y1="13" x2="12" y2="17"/><line x1="10" y1="15" x2="14" y2="15"/>' },
  { label: 'Physical Inspection', d: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>' },
  { label: 'Create SPI', leaf: 'p2p.invoice', d: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>' },
  { label: 'Procurement Payment', d: P2P_D.pay },
];

const P2P_ANALYTICS: { key: string; label: string; c: string; bg: string; text: string; items: P2pEntry[] }[] = [
  { key: 'src', label: 'Procurement Management Analytics', c: P2P_C.amber, bg: P2P_C.amberBg, text: '#B45309', items: [
    { label: 'Procurements Tracker', desc: 'Track every procurement at a glance.', d: '<line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/>' },
  ] },
  { key: 'pur', label: 'Purchase Management Analytics', c: P2P_C.teal, bg: P2P_C.tealBg, text: '#0F766E', items: [
    { label: 'PO Vs SPI Vs Debit Note Tracker', desc: 'Match PO, SPI & debit notes.', d: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>' },
  ] },
  { key: 'inv', label: 'Inventory Management Analytics', c: P2P_C.sky, bg: P2P_C.skyBg, text: '#0369A1', items: [
    { label: 'Temporary Putaway Vs GRN Vs QA Tracker', desc: 'Putaway, GRN & QA in one view.', d: P2P_D.pkg },
  ] },
  { key: 'pay', label: 'Payment Management Analytics', c: P2P_C.green, bg: P2P_C.greenBg, text: '#047857', items: [
    { label: 'Procurement Payment Tracker', desc: 'Payment status by procurement.', d: P2P_D.pay },
    { label: 'Revenue Vs Spend Tracker', desc: 'Compare revenue vs. spend.', d: '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/>' },
  ] },
];

const P2P_MASTER: P2pEntry[] = [
  { label: 'Product Management', desc: 'Manage products & procurement readiness.', leaf: 'p2p.product', d: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>' },
  { label: 'Supplier Management', desc: 'Manage supplier onboarding & compliance.', leaf: 'p2p.supplier', d: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>' },
  { label: 'Service Management', desc: 'Manage services & service catalogue.', leaf: 'p2p.service', d: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>' },
];

const P2P_STAGES: { key: string; label: string; c: string; bg: string; items: P2pEntry[] }[] = [
  { key: 'amber', label: 'Procurement Management', c: P2P_C.amber, bg: P2P_C.amberBg, items: [
    { label: 'Unified Procurement Management Tracker', desc: 'Track every procurement record, from all sources, in one place.', d: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>' },
    { label: 'Sourcing Management Tracker', desc: 'Assign sourcing targets and manage Requests for Quotation (RFQs).', leaf: 'p2p.sourcing_tracker', d: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><polyline points="8 11 10 13 14 9"/>' },
    { label: 'Journey: Procure to Pay (P2P)', desc: 'Follow each procurement end to end, from request to payment.', leaf: 'p2p.case_to_case', d: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>' },
  ] },
  { key: 'teal', label: 'Purchase Management', c: P2P_C.teal, bg: P2P_C.tealBg, items: [
    { label: 'Purchase Order (PO)', desc: 'Create & track purchase orders.', leaf: 'p2p.order', d: P2P_D.doc + '<line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>' },
    { label: 'Advance Refund Management', desc: 'Recover advances where Supplier Tax Invoice is not generated', leaf: 'p2p.advance_refund', d: P2P_D.doc + '<polyline points="12 18 9 15 12 12"/><path d="M9 15h5a2 2 0 0 0 2-2v-1"/>' },
    { label: 'Supplier Debit Note Management', desc: 'Recover payments where Supplier Tax Invoice is generated', d: P2P_D.doc + '<line x1="8" y1="15" x2="16" y2="15"/>' },
  ] },
  { key: 'sky', label: 'Inventory Management', c: P2P_C.sky, bg: P2P_C.skyBg, items: [
    { label: 'Supplier Purchase Invoice (Temporary Putaway)', desc: 'Receive goods and do temporary putaway.', leaf: 'p2p.invoice', d: '<rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/>' },
    { label: 'GRN (Inward)', desc: 'Receive stock and create inventory entry.', d: '<rect x="4" y="4" width="16" height="18" rx="2"/><polyline points="9 11 12 14 17 9"/>' },
    { label: 'Stock Inspection (QA)', desc: 'Check received stock quality before using it.', d: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>' },
  ] },
  { key: 'green', label: 'Payment Management', c: P2P_C.green, bg: P2P_C.greenBg, items: [
    { label: 'Procurement Payments', desc: 'Payment status across every procurement.', d: P2P_D.pay },
    { label: 'Payment Request Management', desc: 'Review and action every pending PO payment request.', leaf: 'p2p.payment_request', d: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>' },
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

const IDIMS_CSS = `
.idims-shell { font-family: var(--font-sans); position: sticky; top: 0; z-index: 1030; }
.idims-nav {
  height: 110px; background: #fff; border-bottom: 1px solid #E4E7EF;
  box-shadow: 0 1px 3px rgba(15,23,42,.06); padding: 0 14px 0 10px;
  display: flex; align-items: center; gap: 0;
  position: relative; z-index: 2; overflow-x: clip; overflow-y: visible;
}
.idims-dd-backdrop { position: fixed; inset: 0; z-index: 1; background: rgba(15,23,42,.10); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); animation: idimsFade .18s ease; }
.idims-dark .idims-dd-backdrop { background: rgba(0,0,0,.35); }
.idims-logo { display: flex; align-items: center; flex-shrink: 0; cursor: pointer; border-radius: 12px; transition: background .2s ease, box-shadow .2s ease, padding .2s ease; }
.idims-logo-full { height: 52px; width: auto; display: block; object-fit: contain; filter: drop-shadow(0 2px 5px rgba(120,53,15,.18)); transition: transform .18s ease; }
.idims-logo:hover .idims-logo-full { transform: scale(1.03); }
.idims-dark .idims-logo-full { filter: none; }
.idims-divider { width: 1px; height: 56px; background: #E4E7EF; flex-shrink: 0; margin: 0 12px 0 10px; }
.idims-nav-stack { flex: 1; min-width: 0; align-self: stretch; display: flex; flex-direction: column; }
.idims-nav-row { display: flex; align-items: center; min-width: 0; }
.idims-row-top { flex: 1.08; gap: 12px; padding: 8px 0 4px 0; border-bottom: 1px solid #EEF1F7; }
.idims-row-bottom { position: relative; flex: 1; padding: 6px 0 10px 0; min-width: 0; }
.idims-row-bottom .idims-nav-items { gap: 2px; overflow: visible; flex-wrap: nowrap; }
.idims-nav-ghost { position: absolute; top: 0; left: 0; display: flex; gap: 2px; flex-wrap: nowrap;
  white-space: nowrap; visibility: hidden; pointer-events: none; height: 0; overflow: hidden; }

.idims-more-wrap { position: relative; flex-shrink: 0; }
.idims-more-panel { position: absolute; top: calc(100% + 8px); right: 0; z-index: 1200; min-width: 240px; max-width: 320px;
  max-height: 70vh; overflow-y: auto; background: #fff; border: 1px solid #E7EAF3; border-radius: 12px;
  box-shadow: 0 12px 34px rgba(15,23,42,.16); padding: 6px; }
.idims-more-item { display: flex; align-items: center; gap: 10px; width: 100%; border: none; background: transparent;
  padding: 9px 11px; border-radius: 12px; cursor: pointer; text-align: left; font-size: 13px; font-weight: 400; color: #0F172A; transition: background .14s; }
.idims-more-item:hover { background: #F5F3FF; }
.idims-more-item.open { background: #F5F3FF; }
.idims-more-label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.idims-more-chev { display: flex; align-items: center; color: #9AA2B8; transition: transform .18s; }
.idims-more-item.open .idims-more-chev { transform: rotate(180deg); }
.idims-more-sub { padding: 2px 0 6px 12px; margin-left: 10px; border-left: 2px solid #EEF1F8; }
.idims-more-subgroup { margin-top: 4px; }
.idims-more-sub-label { font-size: 10.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: #94A0B8; padding: 5px 10px 2px; }
.idims-more-sub-item { display: block; width: 100%; border: none; background: transparent; text-align: left;
  padding: 6px 10px; border-radius: 7px; cursor: pointer; font-size: 12.5px; color: #475569; transition: background .14s, color .14s; }
.idims-more-sub-item:hover { background: #F5F3FF; color: #7C3AED; }

.idims-search { position: relative; width: 440px; flex-shrink: 0; height: 40px; display: flex; align-items: center; gap: 10px;
  background: linear-gradient(180deg,#FFF,#F7F8FC); border: 1.5px solid #E7EAF3; border-radius: 12px; padding: 0 6px 0 13px;
  box-shadow: inset 0 1px 2px rgba(15,23,42,.04); transition: border-color .18s, box-shadow .18s, background .18s; }
.idims-search-clear { flex-shrink: 0; display: flex; align-items: center; justify-content: center; width: 22px; height: 22px;
  border: none; background: transparent; color: #9AA2B8; border-radius: 6px; cursor: pointer; padding: 0; transition: background .15s, color .15s; }
.idims-search-clear svg { width: 13px; height: 13px; }
.idims-search-clear:hover { background: #EEF1F8; color: #475569; }
.idims-search-results { position: absolute; top: calc(100% + 8px); left: 0; right: 0; z-index: 1200;
  background: #fff; border: 1px solid #E7EAF3; border-radius: 12px; box-shadow: 0 12px 34px rgba(15,23,42,.16);
  padding: 6px; max-height: 380px; overflow-y: auto; }
.idims-search-empty { padding: 14px 12px; font-size: 12.5px; color: #9AA2B8; text-align: center; }
.idims-search-result { display: flex; align-items: center; gap: 11px; width: 100%; border: none; background: transparent;
  padding: 8px 10px; border-radius: 9px; cursor: pointer; text-align: left; transition: background .14s; }
.idims-search-result:hover { background: #F5F3FF; }
.idims-search-result-ico { flex-shrink: 0; display: flex; align-items: center; justify-content: center; width: 30px; height: 30px;
  border-radius: 8px; background: #F1F0FB; color: #7C3AED; }
.idims-search-result-ico svg { width: 15px; height: 15px; }
.idims-search-result-text { display: flex; flex-direction: column; min-width: 0; line-height: 1.25; }
.idims-search-result-label { font-size: 13px; font-weight: 400; color: #0F172A; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.idims-search-result-sub { font-size: 11px; color: #94A0B8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.idims-search:hover { border-color: #D6DBEC; }
.idims-search:focus-within { background: #fff; border-color: #C4B5FD; box-shadow: 0 0 0 4px rgba(139,92,246,.15); }
.idims-search-ico { display: flex; align-items: center; color: #A0A8BD; flex-shrink: 0; transition: color .18s; }
.idims-search:focus-within .idims-search-ico { color: #7C3AED; }
.idims-search-input { flex: 1; min-width: 0; border: none; outline: none; background: transparent; font-family: var(--font-sans); font-size: 13px; color: #0F172A; }
.idims-search-input::placeholder { color: #9AA2B8; }
.idims-search-kbd { flex-shrink: 0; font-size: 10.5px; font-weight: 400; color: #6B7280; background: linear-gradient(180deg,#FFF,#F1F3F9); border: 1px solid #E2E6F0; border-bottom-width: 2px; border-radius: 7px; padding: 3px 8px; line-height: 1; }

.idims-branch-wrap { position: relative; flex-shrink: 0; margin-left: auto; }
.idims-branch-btn { display: flex; align-items: center; gap: 9px; height: 40px; padding: 0 11px 0 12px; border-radius: 12px;
  background: linear-gradient(180deg,#FFF,#F7F8FC); border: 1.5px solid #E7EAF3; font-family: var(--font-sans);
  box-shadow: inset 0 1px 2px rgba(15,23,42,.03); transition: border-color .18s, box-shadow .18s; width: 300px; }
.idims-branch-btn:hover { border-color: #DDD6FE; }
.idims-branch-btn.dd-open { border-color: #C4B5FD; box-shadow: 0 0 0 4px rgba(139,92,246,.13); background: #fff; }
.idims-branch-ico { width: 26px; height: 26px; border-radius: 8px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(135deg,#A78BFA,#7C3AED); box-shadow: 0 2px 5px rgba(124,58,237,.3); }
.idims-branch-ico svg { width: 14px; height: 14px; }
.idims-branch-meta { display: flex; flex-direction: column; min-width: 0; line-height: 1.15; gap: 2px; text-align: left; }
.idims-branch-name { font-size: 12.5px; font-weight: 700; color: #1E293B; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 210px; }
.idims-branch-tag { align-self: flex-start; margin-top: 2px; font-size: 8px; font-weight: 800; letter-spacing: .4px; text-transform: uppercase; color: #6D28D9; background: linear-gradient(135deg,#EDE9FE,#DDD6FE); border: 1px solid #DDD6FE; border-radius: 5px; padding: 1.5px 6px; line-height: 1; }
.idims-branch-chev { color: #94A3B8; flex-shrink: 0; margin-left: auto; transition: transform .2s; }
.idims-branch-btn.dd-open .idims-branch-chev { transform: rotate(180deg); color: #7C3AED; }
.idims-branch-panel { position: absolute; top: calc(100% + 10px); left: 0; right: 0; z-index: 1040; border-radius: 16px; overflow: hidden; background: #fff; border: 1px solid #EAECF3; box-shadow: 0 18px 48px rgba(15,23,42,.16); opacity: 0; transform: translateY(-8px) scale(.98); pointer-events: none; transform-origin: top left; transition: opacity .18s ease, transform .2s cubic-bezier(.22,1,.36,1); }
.idims-branch-panel.open { opacity: 1; transform: translateY(0) scale(1); pointer-events: auto; }
.idims-branch-panel-bar { height: 4px; background: linear-gradient(90deg,#94A3B8,#8B5CF6 55%,#7C3AED); }
.idims-branch-head { padding: 12px 16px 10px; font-size: 10.5px; font-weight: 700; letter-spacing: .8px; color: #94A3B8; border-bottom: 1px solid #F1F3F9; }
.idims-branch-list { padding: 8px; max-height: 320px; overflow-y: auto; }
.idims-branch-item { display: flex; align-items: center; gap: 11px; padding: 9px 10px; border-radius: 11px; cursor: pointer; transition: background .14s, transform .14s; }
.idims-branch-item:hover { background: #F5F3FF; transform: translateX(2px); }
.idims-branch-item.active { background: #F5F3FF; }
.idims-branch-avatar { width: 34px; height: 34px; border-radius: 9px; flex-shrink: 0; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 800; box-shadow: 0 2px 6px rgba(15,23,42,.18); }
.idims-branch-item-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; text-align: left; }
.idims-branch-item-name { font-size: 12.5px; font-weight: 700; color: #6D28D9; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.idims-branch-item-sub { font-size: 10px; font-weight: 400; color: #94A3B8; }
.idims-branch-name-row { display: flex; align-items: center; gap: 7px; min-width: 0; }
.idims-branch-main-badge { flex-shrink: 0; font-size: 8.5px; font-weight: 800; letter-spacing: .4px; color: #6D28D9; background: linear-gradient(135deg,#EDE9FE,#DDD6FE); border: 1px solid #DDD6FE; border-radius: 5px; padding: 2px 6px; line-height: 1; text-transform: uppercase; }
.idims-branch-check { color: #7C3AED; flex-shrink: 0; opacity: 0; transition: opacity .14s; }
.idims-branch-item.active .idims-branch-check { opacity: 1; }
.idims-branch-all { border-bottom: 1px solid #F1F3F9; border-radius: 0; margin-bottom: 4px; }
.idims-branch-all .idims-branch-avatar { background: linear-gradient(135deg,#EDE9FE,#DDD6FE); color: #7C3AED; box-shadow: none; border: 1px solid #DDD6FE; }
.idims-branch-all .idims-branch-item-name { color: #4338CA; }

.idims-nav-right { display: flex; align-items: center; gap: 12px; flex-shrink: 0; margin-left: auto; }
.idims-cv-btn { display: flex; align-items: center; gap: 9px; height: 40px; padding: 0 12px 0 6px; border: 0; border-radius: 12px; flex-shrink: 0; cursor: pointer; font-family: inherit; font-size: 13px; font-weight: 700; color: #fff; background: linear-gradient(135deg,#A78BFA 0%,#8B5CF6 45%,#7C3AED 100%); box-shadow: 0 4px 14px rgba(124,58,237,.35), inset 0 1px 0 rgba(255,255,255,.25); transition: transform .16s, box-shadow .16s; }
.idims-cv-btn:hover, .idims-cv-btn.dd-open { transform: translateY(-1px); box-shadow: 0 8px 20px rgba(124,58,237,.45), inset 0 1px 0 rgba(255,255,255,.25); }
.idims-cv-btn.dd-open .dd-chev { transform: rotate(180deg); }
.idims-cv-ico { width: 28px; height: 28px; border-radius: 9px; display: flex; align-items: center; justify-content: center; background: rgba(255,255,255,.22); box-shadow: inset 0 0 0 1px rgba(255,255,255,.3); }
.idims-cv-ico svg { width: 14px; height: 14px; }
.idims-cv-btn .dd-chev { display: flex; opacity: .85; transition: transform .2s; }
.idims-theme-switch { display: flex; align-items: center; gap: 9px; flex-shrink: 0; padding: 4px 10px 4px 11px; border-radius: 999px; background: linear-gradient(180deg,#FFF,#F7F8FC); border: 1.5px solid #E7EAF3; }
.idims-theme-switch-label { font-size: 11.5px; font-weight: 400; color: #6B7280; user-select: none; white-space: nowrap; }
.idims-brand .idims-theme-switch-label { color: var(--bp, #7C3AED); }
.idims-theme-toggle { position: relative; width: 42px; height: 22px; border-radius: 999px; border: none; cursor: pointer; flex-shrink: 0; padding: 0; background: linear-gradient(135deg,#CBD5E1,#94A3B8); box-shadow: inset 0 1px 3px rgba(15,23,42,.18); transition: background .25s ease; }
.idims-theme-toggle::after { content: ''; position: absolute; top: 2.5px; left: 2.5px; width: 17px; height: 17px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(15,23,42,.3); transition: transform .28s cubic-bezier(.34,1.56,.64,1); }
.idims-brand .idims-theme-toggle { background: var(--bp, #7C3AED); }
.idims-brand .idims-theme-toggle::after { transform: translateX(20px); }

.idims-brand .idims-nav-btn.dd-open, .idims-brand .idims-nav-btn.is-current { color: var(--bp) !important; }
.idims-brand .idims-nav-btn.dd-open .idims-ico, .idims-brand .idims-nav-btn.is-current .idims-ico { color: var(--bp) !important; }
.idims-brand .idims-nav-btn::after { background: var(--bp); }
.idims-brand .idims-action-btn:hover { color: var(--bp); background: color-mix(in srgb, var(--bp) 10%, transparent); }
.idims-brand .idims-mob-item:hover, .idims-brand .idims-mob-item.open { color: var(--bp); background: color-mix(in srgb, var(--bp) 10%, transparent); }
.idims-brand .idims-mob-item:hover .idims-ico, .idims-brand .idims-mob-item.open .idims-ico { color: var(--bp); }
.idims-brand .idims-branch-ico { background: var(--bp); box-shadow: 0 2px 5px color-mix(in srgb, var(--bp) 40%, transparent); }
.idims-brand .idims-branch-btn.dd-open { border-color: var(--bp); box-shadow: 0 0 0 4px color-mix(in srgb, var(--bp) 16%, transparent); }
.idims-brand .idims-branch-btn.dd-open .idims-branch-chev { color: var(--bp); }
.idims-brand .idims-branch-tag, .idims-brand .idims-branch-main-badge { color: var(--bp); background: color-mix(in srgb, var(--bp) 14%, transparent); border-color: color-mix(in srgb, var(--bp) 32%, transparent); }
.idims-brand .idims-branch-panel-bar { background: var(--bp); }
.idims-brand .idims-branch-item:hover, .idims-brand .idims-branch-item.active { background: color-mix(in srgb, var(--bp) 8%, transparent); }
.idims-brand .idims-branch-item-name { color: var(--bp); }
.idims-brand .idims-branch-check { color: var(--bp); }
.idims-brand .idims-branch-list .idims-branch-item:not(.idims-branch-all) .idims-branch-avatar { background: var(--bp) !important; }
.idims-brand .idims-profile-icon::before { background: var(--bp); }
.idims-brand .idims-search:focus-within { border-color: var(--bp); box-shadow: 0 0 0 4px color-mix(in srgb, var(--bp) 15%, transparent); }
.idims-brand .idims-search:focus-within .idims-search-ico { color: var(--bp); }
.idims-actions { display: flex; align-items: center; gap: 2px; }
.idims-action-btn { position: relative; width: 36px; height: 36px; border-radius: 10px; display: flex; align-items: center; justify-content: center; background: transparent; border: none; cursor: pointer; color: #64748B; flex-shrink: 0; transition: color .18s, background .18s; }
.idims-action-btn:hover { color: #7C3AED; background: #F5F3FF; }
.idims-logout-btn { color: #E11D48; }
.idims-logout-btn:hover { background: #FFF1F2; color: #E11D48; }
.idims-action-btn svg { width: 18px; height: 18px; display: block; }
.idims-action-badge { position: absolute; top: 5px; right: 5px; width: 7px; height: 7px; border-radius: 50%; background: #7C3AED; border: 2px solid #fff; }
.idims-action-count { position: absolute; top: 1px; right: 0; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px; background: #E11D48; color: #fff; font-size: 9.5px; font-weight: 800; line-height: 1; display: flex; align-items: center; justify-content: center; border: 2px solid #fff; box-shadow: 0 1px 3px rgba(225,29,72,.45); }
[data-bs-theme="dark"] .idims-action-count { border-color: #1b2733; }
.idims-action-sep { width: 1px; height: 20px; flex-shrink: 0; background: #E7EAF3; }

.idims-profile-wrap { position: relative; flex-shrink: 0; }
.idims-profile-icon { position: relative; width: 42px; height: 42px; border-radius: 50%; flex-shrink: 0; cursor: pointer; padding: 0; background: none; border: none; transition: transform .2s; }
.idims-profile-icon::before { content: ''; position: absolute; inset: 0; border-radius: 50%; background: linear-gradient(135deg,#94A3B8,#8B5CF6 55%,#7C3AED); padding: 2px; -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0); -webkit-mask-composite: xor; mask-composite: exclude; }
.idims-profile-icon:hover { transform: scale(1.06); }
.idims-profile-icon img { position: relative; z-index: 1; width: 100%; height: 100%; border-radius: 50%; object-fit: cover; display: block; padding: 3px; box-sizing: border-box; }
.idims-profile-initials { position: relative; z-index: 1; display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; border-radius: 50%; background: linear-gradient(135deg,#8B5CF6,#6D28D9); color: #fff; font-size: 14px; font-weight: 800; }
.idims-profile-initials.lg { font-size: 18px; }
.idims-online-dot { position: absolute; bottom: 2px; right: 2px; z-index: 2; width: 10px; height: 10px; border-radius: 50%; background: radial-gradient(circle at 35% 30%,#4ADE80,#16A34A); border: 2.5px solid #fff; }
.idims-profile-panel { position: absolute; top: calc(100% + 12px); right: 0; z-index: 1040; width: 290px; border-radius: 18px; overflow: hidden; background: #fff; border: 1px solid #ECECF6; box-shadow: 0 24px 60px rgba(76,29,149,.2); opacity: 0; transform: translateY(-10px) scale(.96); pointer-events: none; transform-origin: top right; transition: opacity .2s ease, transform .24s cubic-bezier(.22,1,.36,1); }
.idims-profile-panel.open { opacity: 1; transform: translateY(0) scale(1); pointer-events: auto; }
.idims-profile-head { display: flex; align-items: center; gap: 13px; padding: 18px 18px 16px; background: linear-gradient(135deg,#1E1B4B 0%,#4338CA 55%,#6D28D9 100%); position: relative; overflow: hidden; }
.idims-profile-head-avatar { position: relative; width: 48px; height: 48px; flex-shrink: 0; z-index: 1; }
.idims-profile-head-avatar img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; border: 2.5px solid rgba(255,255,255,.7); }
.idims-profile-head-avatar .idims-profile-initials { border: 2.5px solid rgba(255,255,255,.7); }
.idims-profile-head-dot { position: absolute; bottom: 1px; right: 1px; width: 11px; height: 11px; border-radius: 50%; background: radial-gradient(circle at 35% 30%,#4ADE80,#16A34A); border: 2.5px solid #312E81; }
.idims-profile-head-info { min-width: 0; z-index: 1; }
.idims-profile-head-name { font-size: 15px; font-weight: 800; color: #fff; line-height: 1.2; margin-bottom: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.idims-profile-head-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 700; color: #E9D5FF; background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.25); border-radius: 999px; padding: 3px 9px 3px 7px; }
.idims-profile-head-badge svg { width: 11px; height: 11px; }
.idims-profile-head-badge.ceo { color: #FDE68A; background: rgba(253,230,138,.16); border-color: rgba(253,230,138,.30); margin-left: 6px; }
.idims-profile-head-branch { display: flex; align-items: center; gap: 5px; margin-top: 8px; font-size: 11px; font-weight: 400; color: rgba(255,255,255,.85); max-width: 165px; }
.idims-profile-head-branch svg { width: 12px; height: 12px; flex-shrink: 0; opacity: .85; }
.idims-profile-head-branch span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.idims-profile-menu { padding: 8px; }
.idims-profile-item { display: flex; align-items: center; gap: 12px; padding: 9px 10px; border-radius: 12px; cursor: pointer; width: 100%; background: none; border: none; font-family: var(--font-sans); transition: background .14s, transform .14s; }
.idims-profile-item:hover { background: #F5F3FF; transform: translateX(2px); }
.idims-profile-item-ico { width: 34px; height: 34px; border-radius: 10px; flex-shrink: 0; color: #fff; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 6px rgba(15,23,42,.18); }
.idims-profile-item-ico svg { width: 16px; height: 16px; }
.idims-profile-item-label { flex: 1; font-size: 13.5px; font-weight: 500; color: #1E293B; text-align: left; }
.idims-profile-item-arrow { width: 14px; height: 14px; color: #C4C9D6; flex-shrink: 0; transition: transform .15s, color .15s; }
.idims-profile-item:hover .idims-profile-item-arrow { transform: translateX(2px); color: #7C3AED; }
.idims-profile-item:hover .idims-profile-item-label { color: #6D28D9; }
.idims-profile-divider { height: 1px; background: #F1F3F9; margin: 6px 8px; }
.idims-profile-logout:hover { background: #FFF1F2; }
.idims-profile-logout:hover .idims-profile-item-label { color: #E11D48; }

.idims-nav-items { display: flex; align-items: center; flex: 1; min-width: 0; gap: 2px; }
.idims-dd-wrap { position: relative; flex-shrink: 0; }
.idims-nav-btn { position: relative; height: 36px; padding: 0 9px; border-radius: 9px; display: flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 500; color: #5B6478; background: transparent; border: none; cursor: pointer; font-family: var(--font-sans); transition: color .2s ease; white-space: nowrap; flex-shrink: 0; }
.idims-nav-btn .idims-ico { display: flex; align-items: center; flex-shrink: 0; color: #A2ABBD; transition: color .2s ease, transform .25s cubic-bezier(.34,1.56,.64,1); }
.idims-nav-btn::after { content: ''; position: absolute; left: 50%; bottom: 2px; width: 0; height: 2.5px; border-radius: 99px; transform: translateX(-50%); background: linear-gradient(90deg,#94A3B8 0%,#8B5CF6 55%,#7C3AED 100%); opacity: 0; transition: width .26s cubic-bezier(.22,1,.36,1), opacity .2s ease; }
/* Hover is "under the pointer", not "selected": darker ink only - no fill,
   no accent colour and no underline. Hover used to paint the
   accent and the full underline, so moving the mouse across the bar left a
   second item looking selected next to the current page. The accent and the
   underline now belong only to the current page and an open menu. */
.idims-nav-btn:not(.is-current):not(.dd-open):hover { color: #1F2937; }
.idims-nav-btn:not(.is-current):not(.dd-open):hover .idims-ico { color: #5B6478; }
.idims-nav-btn:hover .idims-ico { transform: scale(1.12); }
.idims-nav-btn.dd-open { font-weight: 500; color: #6D28D9; }
.idims-nav-btn.dd-open .idims-ico { color: #8B5CF6; }
.idims-nav-btn.dd-open::after { width: 100%; opacity: 1; }
.idims-nav-btn.is-current { font-weight: 650; color: #6D28D9; }
.idims-nav-btn.is-current .idims-ico { color: #8B5CF6; }
.idims-nav-btn.is-current::after { width: 100%; opacity: 1; }
.dd-chev { display: flex; align-items: center; opacity: .45; transition: transform .18s, opacity .13s; margin-left: 2px; }
.idims-nav-btn.dd-open .dd-chev { transform: rotate(180deg); opacity: .9; }
/* One selected item at a time. While a menu is open, the open item is the
   selection; the current page's item drops back to rest until it closes,
   instead of both carrying the colour and the underline. !important to beat
   the Brand rules (.idims-brand ... color: var(--bp) !important). */
.idims-nav-items:has(.idims-nav-btn.dd-open) .idims-nav-btn.is-current:not(.dd-open) { font-weight: 500; color: #5B6478 !important; }
.idims-nav-items:has(.idims-nav-btn.dd-open) .idims-nav-btn.is-current:not(.dd-open) .idims-ico { color: #A2ABBD !important; }
.idims-nav-items:has(.idims-nav-btn.dd-open) .idims-nav-btn.is-current:not(.dd-open)::after { width: 0; opacity: 0; }
.idims-dark .idims-nav-items:has(.idims-nav-btn.dd-open) .idims-nav-btn.is-current:not(.dd-open) { color: #9CA3AF !important; }

.idims-dropdown { position: fixed; top: 116px; left: 50%; transform: translateX(-50%); width: min(1060px, calc(100vw - 48px)); max-height: calc(100vh - 128px); display: flex; flex-direction: column; background: #fff; border: 1.5px solid #E8ECF5; border-radius: 18px; box-shadow: 0 24px 70px rgba(15,23,42,.28); z-index: 1050; overflow: hidden; animation: idimsDD .18s cubic-bezier(.22,1,.36,1) both; }
.idims-dd-wide { width: min(1480px, calc(100vw - 28px)); }
.idims-dd-p2p { width: min(97vw, 1720px); max-width: calc(100vw - 24px); }
.idims-dd-p2p .idims-dd-inner { padding: 8px; overflow-x: auto; }
.idims-dd-p2p .idims-dd-grid.p2p-grid { grid-template-columns: max-content fit-content(228px) minmax(0,1fr); align-items: start; }
.idims-dd-p2p .idims-dd-col { padding: 14px 18px; }
.idims-dd-p2p .p2pj-col { padding-bottom: 10px; }
.idims-dd-p2p .p2pj-item { width: 100%; min-width: 0; padding: 10px; gap: 10px; margin-bottom: 5px; }
.idims-dd-p2p .p2pj-item:hover { background: var(--hv, #F5F3FF); }
.idims-dd-p2p .p2pj-item .idims-dd-item-ico { width: 36px; height: 36px; border-radius: 10px; }
.idims-dd-p2p .p2pj-item .idims-dd-item-text { gap: 0; }
.idims-dd-p2p .p2pj-item .idims-dd-item-label { font-size: 12.5px; font-weight: 700; color: #1E293B; line-height: 1.3; white-space: normal; }
.idims-dd-p2p .p2pj-item .idims-dd-item-desc { font-size: 11px; font-weight: 600; color: #64748B; line-height: 1.4; margin-top: 2px; }
.idims-dark .idims-dd-p2p .p2pj-item .idims-dd-item-label { color: #F1F5F9; }
.idims-dark .idims-dd-p2p .p2pj-item .idims-dd-item-desc { color: #8596A8; font-weight: 500; }
.p2pj-ana-tree { display: flex; flex-direction: column; gap: 7px; }
.p2pj-ana-group { display: flex; flex-direction: column; gap: 7px; }
.p2pj-ana-grouphead { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; padding: 5px 2px 8px 1px; background: none; border: none; border-bottom: 1px solid #F1F4FB; cursor: pointer; user-select: none; font-family: var(--font-sans); transition: opacity .15s; }
.p2pj-ana-grouphead:hover { opacity: .7; }
.p2pj-ana-grouphead-main { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 9.5px; font-weight: 800; letter-spacing: .3px; text-transform: uppercase; white-space: nowrap; }
.p2pj-ana-chev { flex-shrink: 0; transition: transform .16s; }
.p2pj-ana-groupbody { display: flex; flex-direction: column; gap: 7px; }
.p2pj-ana-groupbody .p2pj-item { margin-bottom: 0 !important; }
.p2pj-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
.p2pj-split { display: flex; gap: 14px; align-items: flex-start; }
.p2pj-sub { flex: 1 1 0; min-width: 0; position: relative; }
.p2pj-sub--divider { border-left: 1px solid #F1F4FB; padding-left: 14px; }
.p2pj-sub--divider::before { content: ''; position: absolute; top: 16px; left: -70px; width: 90px; border-top: 1.5px dotted #C7CFDB; z-index: 0; }
.p2pj-steplabel { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 7px; max-width: 100%; border-radius: 999px; padding: 7px 16px; margin-bottom: 11px; font-size: 9.5px; font-weight: 800; letter-spacing: .9px; text-transform: uppercase; white-space: normal; }
.p2pj-steplabel--amber { color: #B45309; background: linear-gradient(135deg,#fff 0%,#FFFBEB 140%); border: 1px solid rgba(217,119,6,.32); box-shadow: 0 1px 2px rgba(15,23,42,.05),0 6px 16px -5px rgba(245,158,11,.55),inset 0 1px 0 rgba(255,255,255,.75); }
.p2pj-steplabel--amber .p2pj-dot { background: #F59E0B; box-shadow: 0 0 0 3px rgba(245,158,11,.18); }
.p2pj-steplabel--teal { color: #0F766E; background: linear-gradient(135deg,#fff 0%,#F0FDFA 140%); border: 1px solid rgba(13,148,136,.32); box-shadow: 0 1px 2px rgba(15,23,42,.05),0 6px 16px -5px rgba(13,148,136,.5),inset 0 1px 0 rgba(255,255,255,.75); }
.p2pj-steplabel--teal .p2pj-dot { background: #0D9488; box-shadow: 0 0 0 3px rgba(13,148,136,.16); }
.p2pj-steplabel--sky { color: #0369A1; background: linear-gradient(135deg,#fff 0%,#F0F9FF 140%); border: 1px solid rgba(3,105,161,.32); box-shadow: 0 1px 2px rgba(15,23,42,.05),0 6px 16px -5px rgba(14,165,233,.5),inset 0 1px 0 rgba(255,255,255,.75); }
.p2pj-steplabel--sky .p2pj-dot { background: #0EA5E9; box-shadow: 0 0 0 3px rgba(14,165,233,.18); }
.p2pj-steplabel--green { color: #047857; background: linear-gradient(135deg,#fff 0%,#ECFDF5 140%); border: 1px solid rgba(5,150,105,.32); box-shadow: 0 1px 2px rgba(15,23,42,.05),0 6px 16px -5px rgba(16,185,129,.5),inset 0 1px 0 rgba(255,255,255,.75); }
.p2pj-steplabel--green .p2pj-dot { background: #10B981; box-shadow: 0 0 0 3px rgba(16,185,129,.16); }
.p2pj-flow-arrow { position: absolute; top: 3px; left: -13px; width: 26px; height: 26px; display: flex; align-items: center; justify-content: center; z-index: 2; }
.p2pj-flow-chip { display: flex; align-items: center; justify-content: center; width: 21px; height: 21px; border-radius: 7px; box-shadow: 0 3px 8px -2px rgba(15,23,42,.28), inset 0 1px 0 rgba(255,255,255,.65); }
.idims-dd-p2p .p2pj-qa-wrap { margin-bottom: 8px; }
.idims-dd-p2p .p2pj-qa-row { overflow-x: auto; scrollbar-width: none; padding-bottom: 8px; }
.idims-dd-p2p .p2pj-qa-row::-webkit-scrollbar { display: none; }
.idims-dark .p2pj-ana-grouphead { border-bottom-color: #262B38; }
.idims-dark .p2pj-sub--divider { border-left-color: #262B38; }
.idims-dark .p2pj-sub--divider::before { border-top-color: #3A4150; }
.idims-dark .p2pj-steplabel { background: #1E2230 !important; box-shadow: none !important; }
.idims-dark .p2pj-steplabel--amber { color: #FBBF24; }
.idims-dark .p2pj-steplabel--teal { color: #2DD4BF; }
.idims-dark .p2pj-steplabel--sky { color: #38BDF8; }
.idims-dark .p2pj-steplabel--green { color: #34D399; }
.idims-dark .idims-dd-p2p .p2pj-item:hover { background: rgba(167,139,250,.12); }
.idims-dark .idims-dd-p2p .p2pj-item:hover .idims-dd-item-label { color: var(--ac); }
.idims-dd-inv { width: max-content; min-width: 320px; max-width: calc(100vw - 40px); }
.idims-dd-inv .idims-dd-grid { grid-template-columns: minmax(300px, max-content); }
.idims-dd-med { width: min(620px, calc(100vw - 28px)); }

.p2pj-qa-wrap { margin: 0 0 14px 0; padding: 0 18px; }
.p2pj-qa-wrap .p2pj-qa-label { padding-bottom: 8px; margin-bottom: 10px; }
.p2pj-qa-row { display: flex; flex-wrap: nowrap; align-items: center; gap: 8px; padding: 2px 4px 14px; margin: 0; border-bottom: 1px solid #F1F4FB; }
.p2pj-qa-row .c2c-paybtn { flex: 1 1 auto; min-width: 0; justify-content: center; }
.p2pj-qa-row .c2c-paybtn-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
/* Sales Matrix panel = the Figma's #idims-dd-sm: sized to its content (3 max-content columns), with the
   Figma's spacing and type sizes. Its quick buttons use their own class (idims-sm-qbtn), so no !important is needed. */
.p2pj-qa-row.is-compact { justify-content: flex-start; gap: 10px; }
.p2pj-qa-row.is-compact .c2c-paybtn { flex: 0 0 auto; }
.idims-dropdown.idims-dd-sm { width: max-content; max-width: calc(100vw - 24px); overflow: auto; }
.idims-dd-sm .idims-dd-topbar { background: linear-gradient(90deg,#0E7490 0%,#7C3AED 22%,#A78BFA 35%,#0EA5E9 52%,#38BDF8 62%,#0D9488 85%,#2DD4BF 100%); }
.idims-dd-sm .idims-dd-inner { padding: 10px; }
.idims-dd-sm .idims-dd-grid { grid-template-columns: repeat(3, max-content); }
.idims-dd-sm .idims-dd-section-label { font-size: 10px; letter-spacing: 1px; }
.idims-dd-sm .idims-dd-col { padding: 14px 18px; border-right-color: #F1F4FB; }
.idims-dd-sm .idims-dd-section-label::before { width: 2.5px; bottom: 10px; border-radius: 99px; opacity: .5; }
.idims-dd-sm .idims-dd-item { padding: 10px; gap: 10px; margin-bottom: 5px; }
.idims-dd-sm .idims-dd-item:hover { background: var(--hb); }
.idims-dd-sm .idims-dd-item-ico { width: 36px; height: 36px; border-radius: 10px; }
.idims-dd-sm .idims-dd-item-label { font-size: 12.5px; font-weight: 700; line-height: 1.25; }
.idims-dd-sm .idims-dd-item-desc { font-size: 11px; font-weight: 600; color: #64748B; line-height: 1.4; margin-top: 1px; white-space: nowrap; }
.idims-dark .idims-dropdown.idims-dd-sm { background: #0b1419; border-color: rgba(255,255,255,.07); box-shadow: 0 30px 70px rgba(0,0,0,.65); }
.idims-dark .idims-dd-sm .idims-dd-item-label { color: #F1F5F9; }
.idims-dark .idims-dd-sm .idims-dd-item-desc { color: #8596A8; font-weight: 500; }
.idims-dark .idims-dd-sm .idims-dd-col { border-right-color: rgba(255,255,255,.06); }
.idims-dark .idims-dd-sm :is(.idims-dd-section-label, .p2pj-qa-row) { border-bottom-color: rgba(255,255,255,.07); }
.idims-dark .idims-dd-sm .c2c-paybtn { background: linear-gradient(135deg,#0b4f63,#0e7490 55%,#0891b2); box-shadow: 0 8px 20px -12px rgba(8,145,178,.6), inset 0 1px 0 rgba(255,255,255,.14); }
.idims-dark .idims-dd-sm .c2c-paybtn:hover { box-shadow: 0 10px 22px -10px rgba(8,145,178,.7), inset 0 1px 0 rgba(255,255,255,.18); }
.idims-dark .idims-dd-sm .c2c-paybtn::before { opacity: .35; }
.idims-dark .idims-dd-sm .idims-dd-item-ico { background: color-mix(in srgb, var(--ac) 16%, transparent) !important; color: color-mix(in srgb, var(--ac) 60%, #fff) !important; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ac) 32%, transparent); }
.c2c-paybtn.idims-sm-qbtn { gap: 9px; padding: 0 16px 0 6px; font-size: 10.5px; }
.idims-sm-qbtn .c2c-paybtn-ico { width: 20px; height: 20px; }
@media (max-width: 1680px) { .c2c-paybtn.idims-sm-qbtn { gap: 6px; font-size: 10px; } .idims-sm-qbtn .c2c-paybtn-ico { width: 18px; height: 18px; } }
@media (max-width: 1440px) { .c2c-paybtn.idims-sm-qbtn { font-size: 9.5px; letter-spacing: -.1px; } }
@media (max-width: 1100px) { .idims-dd-sm .idims-dd-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.c2c-paybtn { display: inline-flex; align-items: center; gap: 9px; height: 40px; box-sizing: border-box; font-family: inherit; font-size: 11px; font-weight: 800; letter-spacing: -.1px; color: #fff; background: linear-gradient(135deg,#22d3ee,#0891b2 60%,#0e7490); border: none; border-radius: 10px; padding: 0 16px 0 8px; cursor: pointer; white-space: nowrap; position: relative; overflow: hidden; flex-shrink: 0; box-shadow: 0 6px 16px -4px rgba(8,145,178,.55),0 1px 0 rgba(255,255,255,.3) inset; transition: transform .18s cubic-bezier(.22,1,.36,1),box-shadow .18s; }
.c2c-paybtn::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%; pointer-events: none; background: linear-gradient(180deg,rgba(255,255,255,.28),transparent); border-radius: 10px 10px 0 0; }
.c2c-paybtn-ico { display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 7px; flex-shrink: 0; position: relative; z-index: 1; background: linear-gradient(145deg,rgba(255,255,255,.3),rgba(255,255,255,.1)); box-shadow: 0 0 0 1px rgba(255,255,255,.32) inset,0 2px 5px rgba(4,55,68,.22); }
.c2c-paybtn-ico svg { display: block; position: relative; z-index: 1; }
.c2c-paybtn-label { position: relative; z-index: 1; }
.c2c-paybtn:hover { transform: translateY(-1.5px); box-shadow: 0 9px 20px -4px rgba(8,145,178,.65),0 1px 0 rgba(255,255,255,.3) inset; }
.c2c-paybtn:active { transform: translateY(0) scale(.97); }
.c2c-paybtn:disabled { opacity: .45; cursor: not-allowed; transform: none; }
.p2pj-actbtn { height: 40px !important; gap: 7px !important; padding: 0 12px 0 8px !important; font-size: 11.5px !important; letter-spacing: 0 !important; }
.p2pj-actbtn .c2c-paybtn-ico { width: 22px !important; height: 22px !important; }
@media (max-width: 1280px) {
  .p2pj-qa-row { gap: 6px; }
  .p2pj-actbtn { gap: 6px !important; padding: 0 10px 0 7px !important; font-size: 11px !important; }
}
.idims-dropdown.idims-dd-clm { width: max-content; max-width: calc(100vw - 24px); overflow: auto; }
.idims-dd-clm .idims-dd-topbar { background: linear-gradient(90deg,#7C3AED 0%,#A78BFA 22%,#0EA5E9 40%,#38BDF8 55%,#0D9488 80%,#2DD4BF 100%); }
.idims-dd-clm .idims-dd-inner { padding: 10px; overflow-x: hidden; }
.idims-dropdown.idims-dd-clm { overflow: hidden; }
.idims-dd-clm .p2pj-qa-wrap { margin: 0; }
.idims-dd-clm .p2pj-qa-row { justify-content: flex-start; gap: 10px; overflow: hidden; }
.idims-dd-clm .p2pj-qa-row .c2c-paybtn { flex: 0 1 auto; min-width: 0; justify-content: flex-start; padding: 8px 16px 8px 6px !important; }
.idims-clm-grid { display: grid; grid-template-columns: max-content max-content max-content; }
.idims-dd-clm .idims-dd-col { padding: 14px 18px; border-right-color: #F1F4FB; align-self: start; }
.idims-dd-clm .idims-dd-section-label { font-size: 10px; letter-spacing: .1em; }
.idims-dd-clm .idims-dd-section-label::before { width: 2.5px; bottom: 10px; border-radius: 99px; opacity: .5; }
.idims-clm-sub { display: grid; grid-template-columns: max-content max-content; gap: 0; }
.idims-clm-subcol { display: flex; flex-direction: column; min-width: 0; padding-right: 16px; }
.idims-clm-subcol + .idims-clm-subcol { padding-left: 16px; padding-right: 0; border-left: 1px solid #E6EEF2; }
.idims-clm-subhead { display: flex; align-items: center; gap: 6px; margin: 2px 0 10px; padding-bottom: 8px; border-bottom: 1px solid #E6EEF2; font: 800 9.5px/1 var(--font-sans); letter-spacing: .08em; text-transform: uppercase; white-space: nowrap; }
.idims-clm-subhead span { width: 4px; height: 4px; border-radius: 50%; flex-shrink: 0; }
.idims-clm-nest { margin-left: 18px; padding-left: 10px; border-left: 2px solid #BAE6FD; }
.idims-dd-clm .idims-dd-item { align-items: flex-start; padding: 10px; gap: 10px; margin-bottom: 5px; border-radius: 10px; }
.idims-dd-clm .idims-dd-item:hover { background: var(--hb); box-shadow: 0 2px 8px rgba(15,23,42,.06); }
.idims-dd-clm .idims-dd-item-ico { width: 36px; height: 36px; border-radius: 10px; }
.idims-dd-clm .idims-dd-item-ico svg { width: 16px; height: 16px; }
.idims-dd-clm .idims-clm-nest .idims-dd-item-ico { width: 30px; height: 30px; border-radius: 9px; }
.idims-dd-clm .idims-dd-item-text { gap: 0; }
.idims-dd-clm .idims-dd-item-label { font-size: 12.5px; font-weight: 700; color: #1E293B; line-height: 1.3; white-space: nowrap; }
.idims-dd-clm .idims-dd-item-desc { font-size: 11px; font-weight: 600; color: #64748B; line-height: 1.4; margin-top: 2px; max-width: 190px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.idims-clm-col-p .idims-dd-item:hover .idims-dd-item-label { color: #7C3AED; }
.idims-clm-col-s .idims-dd-item:hover .idims-dd-item-label { color: #0284C7; }
.idims-clm-col-t .idims-dd-item:hover .idims-dd-item-label { color: #0D9488; }
.idims-dd-clm .idims-dd-item.is-locked:hover .idims-dd-item-label { color: #1E293B; }
.idims-dd-clm .idims-dd-item.is-locked:hover { background: none; box-shadow: none; }
.idims-dark .idims-dropdown.idims-dd-clm { background: #0b1419; border-color: rgba(255,255,255,.07); box-shadow: 0 30px 70px rgba(0,0,0,.65); }
.idims-dark .idims-dd-clm .idims-dd-col { border-right-color: rgba(255,255,255,.06); }
.idims-dark .idims-dd-clm :is(.idims-dd-section-label, .p2pj-qa-row, .idims-clm-subhead) { border-bottom-color: rgba(255,255,255,.07); }
.idims-dark .idims-clm-subcol + .idims-clm-subcol { border-left-color: rgba(255,255,255,.07); }
.idims-dark .idims-clm-nest { border-left-color: rgba(56,189,248,.45); }
.idims-dark .idims-dd-clm .idims-dd-item-label { color: #F1F5F9; }
.idims-dark .idims-dd-clm .idims-dd-item-desc { color: #8596A8; font-weight: 500; }
.idims-dark .idims-dd-clm .idims-dd-item:hover { background: rgba(255,255,255,.05); }
.idims-clm-children { margin: 0 0 6px 12px; padding-left: 10px; border-left: 2px solid #BAE6FD; }
.idims-clm-child { display: flex; align-items: flex-start; gap: 9px; width: 100%; padding: 6px 8px; background: none; border: none; font-family: var(--font-sans); cursor: pointer; border-radius: 8px; text-align: left; transition: background .13s, transform .13s; }
.idims-clm-child:hover { background: #F5F3FF; transform: translateX(2px); }
.idims-clm-child-ico { width: 26px; height: 26px; border-radius: 7px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 1px; }
.idims-clm-child-label { font-size: 11.5px; font-weight: 600; color: #314058; white-space: normal; line-height: 1.3; transition: color .13s; overflow-wrap: anywhere; }
.idims-clm-child-desc { font-size: 9px; color: #94A3B8; white-space: normal; line-height: 1.3; overflow-wrap: anywhere; }
.idims-clm-child:hover .idims-clm-child-label { color: #0EA5E9; }
.idims-dark .idims-clm-subcol + .idims-clm-subcol { border-left-color: #262B38; }
.idims-dark .idims-clm-children { border-left-color: rgba(56,189,248,.45); }
.idims-dark .idims-clm-child:hover { background: rgba(167,139,250,.12); }
.idims-dark .idims-clm-child-label { color: #E5E7EB; }
.idims-dark .idims-clm-child-ico { background: rgba(148,163,184,.14) !important; }
@media (max-width: 760px) {
  .idims-clm-grid { grid-template-columns: repeat(2, max-content); }
}
@keyframes idimsDD { from { opacity: 0; transform: translate(-50%, -10px); } to { opacity: 1; transform: translate(-50%, 0); } }
@keyframes idimsDDanchor { from { opacity: 0; transform: translateY(-10px); } to { opacity: 1; transform: translateY(0); } }
.idims-dropdown.idims-dd-inv { animation-name: idimsDDanchor; }
.idims-stop-btn { position: relative; }
.idims-stop-btn:disabled { opacity: .32; cursor: default; }
.idims-stop-btn.is-busy { color: #DC2626; }
.idims-stop-btn.is-busy svg { animation: idims-stop-pulse 1.4s ease-in-out infinite; }
.idims-stop-btn.is-busy:hover:not(:disabled) { background: rgba(220,38,38,.10); color: #B91C1C; }
.idims-stop-btn.is-paused { color: #D97706; }
.idims-stop-btn.is-paused:hover:not(:disabled) { background: rgba(217,119,6,.10); color: #B45309; }
.idims-stop-btn.is-paused .idims-stop-count { background: #D97706; }
.idims-stop-count {
  position: absolute; top: 1px; right: 1px;
  min-width: 14px; height: 14px; padding: 0 3px;
  border-radius: 7px; background: #DC2626; color: #fff;
  font-size: 9px; font-weight: 700; line-height: 14px; text-align: center;
  pointer-events: none;
}
@keyframes idims-stop-pulse { 0%,100% { opacity: 1; } 50% { opacity: .45; } }
@media (prefers-reduced-motion: reduce) { .idims-stop-btn.is-busy svg { animation: none; } }

.idims-dd-topbar { height: 4px; flex-shrink: 0; background: linear-gradient(90deg,#7C3AED 0%,#A78BFA 28%,#0EA5E9 52%,#38BDF8 68%,#0D9488 84%,#2DD4BF 100%); }
.idims-dd-inner { padding: 8px 12px 14px; flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #D7DBEA transparent; }
.idims-dark .idims-dd-inner { scrollbar-color: #3A4150 transparent; }
.idims-dd-inner::-webkit-scrollbar { width: 9px; }
.idims-dd-inner::-webkit-scrollbar-track { background: transparent; }
.idims-dd-inner::-webkit-scrollbar-thumb { background: #D7DBEA; border-radius: 8px; border: 2px solid #fff; background-clip: padding-box; }
.idims-dd-inner::-webkit-scrollbar-thumb:hover { background: #C0C6DC; background-clip: padding-box; }
.idims-dark .idims-dd-inner::-webkit-scrollbar-thumb { background: #3A4150; border-color: #171A23; }
.idims-dd-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; align-items: stretch; gap: 0; }
.idims-dd-col { padding: 18px 24px 22px 20px; border-right: 1px solid #E6EAF3; }
.idims-dd-col:last-child { border-right: none; }
.idims-dd-group + .idims-dd-group { margin-top: 14px; }
.idims-dd-section-label { font-size: 8px; font-weight: 800; letter-spacing: 1.1px; text-transform: uppercase; padding: 0 0 10px 12px; margin-bottom: 12px; border-bottom: 1px solid #F1F4FB; display: flex; align-items: center; gap: 7px; white-space: nowrap; position: relative; }
.idims-dd-section-label::before { content: ''; position: absolute; left: 0; top: 0; bottom: 11px; width: 3px; border-radius: 2px; background: currentColor; }
.dd-sl-dot { width: 5px; height: 5px; border-radius: 50%; flex-shrink: 0; }
.idims-dd-item { display: flex; align-items: flex-start; gap: 13px; padding: 9px 11px; cursor: pointer; border-radius: 11px; width: 100%; background: none; border: none; font-family: var(--font-sans); transition: background .13s, transform .13s; margin-bottom: 4px; text-align: left; }
.idims-dd-item:hover { transform: translateX(2px); background: #F5F3FF; }
.idims-dd-item:hover .idims-dd-item-label { color: var(--ac, #4F46E5); }
.idims-dd-item-ico { width: 38px; height: 38px; border-radius: 11px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 1px; transition: transform .13s; }
.idims-dd-item-ico svg { width: 16px; height: 16px; }
.idims-dd-item:hover .idims-dd-item-ico { transform: scale(1.08); }
.idims-dd-item-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.idims-dd-item-label { font-size: 13px; font-weight: 600; color: #1E293B; white-space: nowrap; line-height: 1.2; transition: color .13s; }
.idims-dd-item-desc { font-size: 10px; color: #94A3B8; line-height: 1.4; white-space: normal; }
.idims-dd-item-lg { padding: 10px 12px; gap: 13px; margin-bottom: 6px; }
.idims-dd-item-lg .idims-dd-item-ico { width: 38px; height: 38px; border-radius: 11px; }
.idims-dd-item-lg .idims-dd-item-label { font-size: 13.5px; }
.idims-dd-item-lg .idims-dd-item-desc { font-size: 10.5px; }
.idims-dd-item-sm .idims-dd-item-ico { width: 30px; height: 30px; border-radius: 8px; }
.idims-dd-item-sm .idims-dd-item-label { font-size: 12.5px; }
.idims-dd-item-sm .idims-dd-item-desc { font-size: 9.5px; }

.idims-dd-item.is-locked, .idims-clm-child.is-locked,
.idims-more-sub-item.is-locked, .idims-mob-sub-item.is-locked { opacity: .48; cursor: not-allowed; filter: grayscale(1); }
.idims-dd-item.is-locked:hover, .idims-clm-child.is-locked:hover { transform: none; background: none; }
.idims-dd-item.is-locked:hover .idims-dd-item-label { color: #1E293B; }
.idims-dd-item.is-locked:hover .idims-dd-item-ico { transform: none; }
.idims-more-sub-item.is-locked:hover, .idims-mob-sub-item.is-locked:hover { background: none; color: #475569; }
.idims-dd-lock { margin-left: auto; align-self: center; color: #94A3B8; display: flex; flex-shrink: 0; padding-left: 6px; }
.idims-dd-lock svg { display: block; }
.idims-dark .idims-dd-item.is-locked:hover .idims-dd-item-label { color: #E5E7EB; }

.idims-logout-overlay { position: fixed; inset: 0; z-index: 1060; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(15,23,42,.42); backdrop-filter: blur(5px); animation: idimsFade .2s ease; }
@keyframes idimsFade { from { opacity: 0; } to { opacity: 1; } }
.idims-logout-modal { width: 100%; max-width: 380px; border-radius: 22px; overflow: hidden; background: #fff; text-align: center; padding: 30px 28px 24px; box-shadow: 0 30px 80px rgba(15,23,42,.32); position: relative; animation: idimsPop .32s cubic-bezier(.34,1.56,.64,1); }
@keyframes idimsPop { from { opacity: 0; transform: translateY(14px) scale(.94); } to { opacity: 1; transform: translateY(0) scale(1); } }
.idims-logout-modal::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 5px; background: linear-gradient(90deg,#FB7185,#F43F5E 55%,#E11D48); }
.idims-logout-icon { width: 70px; height: 70px; border-radius: 20px; margin: 4px auto 18px; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg,#FFE4E6,#FECDD3); box-shadow: 0 8px 22px rgba(244,63,94,.22); }
.idims-logout-title { font-size: 18px; font-weight: 800; color: #0F172A; margin-bottom: 7px; }
.idims-logout-text { font-size: 13px; color: #64748B; line-height: 1.5; margin-bottom: 24px; }
.idims-logout-actions { display: flex; gap: 12px; }
.idims-logout-actions button { flex: 1; height: 46px; border-radius: 13px; font-family: var(--font-sans); font-size: 13.5px; font-weight: 700; cursor: pointer; border: none; transition: transform .14s, box-shadow .18s, background .18s; }
.idims-logout-actions button:active { transform: scale(.97); }
.idims-btn-cancel { background: #F1F3F9; color: #475569; border: 1.5px solid #E7EAF3 !important; }
.idims-btn-cancel:hover { background: #E9ECF3; color: #1E293B; }
.idims-btn-confirm { color: #fff; background: linear-gradient(135deg,#F43F5E,#E11D48); box-shadow: 0 6px 16px rgba(225,29,72,.35); }
.idims-btn-confirm:hover { box-shadow: 0 8px 22px rgba(225,29,72,.45); transform: translateY(-1px); }

.idims-dark .idims-nav { background: #171A23; border-bottom-color: #262B38; }
.idims-dark .idims-row-top { border-bottom-color: #262B38; }
.idims-dark .idims-divider { background: #262B38; }
.idims-dark .idims-search { background: linear-gradient(180deg,#1E2230,#1A1D29); border-color: #2C3242; }
.idims-dark .idims-search-input { color: #E5E7EB; }
.idims-dark .idims-search-kbd { background: #1E2230; border-color: #2C3242; color: #9CA3AF; }
.idims-dark .idims-search-clear:hover { background: #2C3242; color: #CBD5E1; }
.idims-dark .idims-search-results { background: #1A1D29; border-color: #2C3242; box-shadow: 0 12px 34px rgba(0,0,0,.5); }
.idims-dark .idims-search-result:hover { background: #252A3A; }
.idims-dark .idims-search-result-ico { background: #252A3A; color: #A78BFA; }
.idims-dark .idims-search-result-label { color: #E5E7EB; }
.idims-dark .idims-search-result-sub { color: #7E8AA3; }
.idims-dark .idims-search-empty { color: #7E8AA3; }
.idims-dark .idims-more-panel { background: #1A1D29; border-color: #2C3242; box-shadow: 0 12px 34px rgba(0,0,0,.5); }
.idims-dark .idims-more-item { color: #E5E7EB; }
.idims-dark .idims-more-item:hover, .idims-dark .idims-more-item.open { background: #252A3A; }
.idims-dark .idims-more-sub { border-left-color: #2C3242; }
.idims-dark .idims-more-sub-label { color: #7E8AA3; }
.idims-dark .idims-more-sub-item { color: #AEB7CC; }
.idims-dark .idims-more-sub-item:hover { background: #252A3A; color: #A78BFA; }
.idims-dark .idims-nav-btn { color: #9CA3AF; }
.idims-dark .idims-nav-btn.dd-open, .idims-dark .idims-nav-btn.is-current { color: #C4B5FD; }
.idims-dark .idims-nav-btn:not(.is-current):not(.dd-open):hover { color: #E5E7EB; }
.idims-dark .idims-nav-btn:not(.is-current):not(.dd-open):hover .idims-ico { color: #CBD5E1; }
.idims-dark .idims-nav-btn.is-current .idims-ico { color: #A78BFA; }
.idims-dark .idims-action-btn { color: #9CA3AF; }
.idims-dark .idims-action-btn:hover { color: #C4B5FD; background: #221E36; }
.idims-dark .idims-logout-btn { color: #FB7185; }
.idims-dark .idims-logout-btn:hover { color: #FDA4AF; background: rgba(244,63,94,.16); }
.idims-dark .idims-action-sep { background: #2C3242; }
.idims-dark .idims-theme-switch, .idims-dark .idims-branch-btn { background: linear-gradient(180deg,#1E2230,#1A1D29); border-color: #2C3242; }
.idims-dark .idims-branch-name { color: #E5E7EB; }
.idims-dark .idims-branch-panel, .idims-dark .idims-profile-panel, .idims-dark .idims-dropdown, .idims-dark .idims-logout-modal { background: #171A23; border-color: #262B38; }
.idims-dark .idims-branch-head, .idims-dark .idims-branch-all { border-color: #262B38; }
.idims-dark .idims-branch-item:hover, .idims-dark .idims-branch-item.active, .idims-dark .idims-profile-item:hover { background: #221E36; }
.idims-dark .idims-dd-item-label, .idims-dark .idims-profile-item-label { color: #E5E7EB; }
/* Dark hover in the item's own column colour (--ac), as in light mode; a locked item keeps no hover. */
.idims-dark .idims-dd-item:not(.is-locked):hover { background: color-mix(in srgb, var(--ac, #A78BFA) 14%, transparent); }
.idims-dark .idims-dd-item:not(.is-locked):hover .idims-dd-item-label { color: color-mix(in srgb, var(--ac, #A78BFA) 55%, #fff); }
.idims-dark .idims-dd-item:not(.is-locked):hover .idims-dd-item-ico { background: color-mix(in srgb, var(--ac, #A78BFA) 22%, transparent) !important; }
.idims-dark .idims-dd-item-ico { background: rgba(148,163,184,.14) !important; }
.idims-dark .idims-dd-col { border-right-color: #262B38; }
.idims-dark .idims-dd-section-label,
.idims-dark .p2pj-qa-row { border-bottom-color: #262B38; }
.idims-dark .idims-logout-title { color: #F1F5F9; }
.idims-dark .idims-logout-text { color: #9CA3AF; }
.idims-dark .idims-btn-cancel { background: #232838; color: #CBD5E1; border-color: #2C3242 !important; }

.idims-hamburger { display: none; width: 38px; height: 38px; flex-shrink: 0; border: 1.5px solid #E7EAF3; background: linear-gradient(180deg,#FFF,#F7F8FC); border-radius: 10px; color: #5B6478; align-items: center; justify-content: center; cursor: pointer; }
.idims-hamburger svg { width: 20px; height: 20px; }
.idims-dark .idims-hamburger { background: #1E2230; border-color: #2C3242; color: #C4B5FD; }
.idims-mob-backdrop { position: fixed; inset: 0; top: 0; z-index: 1041; background: rgba(15,23,42,.35); animation: idimsFade .18s ease; }
.idims-mobile-panel { position: absolute; left: 0; right: 0; top: 100%; z-index: 1042; background: #fff; border-bottom: 1px solid #E4E7EF; box-shadow: 0 20px 50px rgba(15,23,42,.22); padding: 10px; max-height: calc(100vh - 120px); overflow-y: auto; animation: idimsDDdown .2s cubic-bezier(.22,1,.36,1) both; }
@keyframes idimsDDdown { from { opacity: 0; transform: translateY(-12px); } to { opacity: 1; transform: translateY(0); } }
.idims-mob-item { display: flex; align-items: center; gap: 11px; width: 100%; padding: 12px 12px; border: none; background: none; font-family: var(--font-sans); font-size: 14px; font-weight: 600; color: #1E293B; cursor: pointer; border-radius: 11px; text-align: left; }
.idims-mob-item:hover, .idims-mob-item.open { background: #F5F3FF; color: #6D28D9; }
.idims-mob-item .idims-ico { display: flex; color: #8B5CF6; }
.idims-mob-label { flex: 1; }
.idims-mob-chev { display: flex; transition: transform .18s; opacity: .5; }
.idims-mob-item.open .idims-mob-chev { transform: rotate(180deg); }

.idims-mob-sub { display: flex; flex-direction: column; margin: 2px 0 6px 22px; padding-left: 12px; border-left: 2px solid #EDE9FE; }
.idims-mob-subgroup { display: flex; flex-direction: column; }
.idims-mob-subgroup + .idims-mob-subgroup { margin-top: 4px; }
.idims-mob-sub-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; color: #8B5CF6; padding: 8px 10px 4px; }
.idims-mob-sub-item { display: block; width: 100%; text-align: left; padding: 9px 12px; border: none; background: none; font-family: var(--font-sans); font-size: 13px; font-weight: 500; color: #475569; cursor: pointer; border-radius: 9px; }
.idims-mob-sub-item:hover { background: #F5F3FF; color: #6D28D9; }

.idims-dark .idims-mobile-panel { background: #171A23; border-bottom-color: #262B38; }
.idims-dark .idims-mob-item { color: #E5E7EB; }
.idims-dark .idims-mob-item:hover, .idims-dark .idims-mob-item.open, .idims-dark .idims-mob-sub-item:hover { background: #221E36; color: #C4B5FD; }
.idims-dark .idims-mob-sub { border-left-color: #2C3242; }
.idims-dark .idims-mob-sub-item { color: #9CA3AF; }

@media (min-width: 1025px) and (max-width: 1280px) {
  .idims-search { width: 300px; }
  .idims-branch-btn { width: auto; min-width: 0; max-width: 230px; }
  .idims-nav-right { gap: 9px; }
}

@media (max-width: 1024px) {
  .idims-nav { height: auto; padding: 9px 12px; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
  .idims-divider { display: none; }
  .idims-logo { order: 0; }
  .idims-logo-full { height: 38px; }
  .idims-nav-stack { gap: 8px; }
  .idims-row-top { border-bottom: none; padding: 0; gap: 8px 10px; flex-wrap: wrap; align-items: center; }
  .idims-row-bottom { display: none; }
  .idims-hamburger { display: flex; order: 0; }
  .idims-nav-right { order: 1; margin-left: auto; gap: 8px; }
  .idims-cv-btn { padding: 0 6px; }
  .idims-cv-label, .idims-cv-btn .dd-chev { display: none; }
  .idims-search { order: 5; flex: 1 1 60%; min-width: 170px; width: auto; }
  .idims-branch-wrap { order: 6; margin-left: 0; flex: 0 0 auto; }
  .idims-branch-btn { width: auto; min-width: 0; max-width: 210px; }
  .idims-branch-name { max-width: 140px; }
  .idims-theme-switch-label { display: inline; }
  .idims-theme-switch { padding: 4px 10px 4px 11px; }
}

@media (max-width: 640px) {
  .idims-nav { padding: 8px 10px; gap: 6px; align-items: center; flex-wrap: nowrap; }
  .idims-logo-full { height: 30px; }
  .idims-search { display: none; }
  .idims-branch-wrap { display: none; }
  .idims-theme-switch { display: none; }
  .idims-fs-btn { display: none; }
  .idims-row-top { gap: 6px; flex-wrap: nowrap; }
  .idims-hamburger { margin-left: auto; flex-shrink: 0; width: 32px; height: 32px; }
  .idims-hamburger svg { width: 18px; height: 18px; }
  .idims-nav-right { margin-left: 4px; gap: 4px; flex-shrink: 0; }
  .idims-actions { gap: 1px; }
  .idims-action-btn { width: 30px; height: 30px; }
  .idims-action-btn svg { width: 16px; height: 16px; }
  .idims-action-sep { display: none; }
  .idims-profile-icon { width: 32px; height: 32px; }
  .idims-online-dot { width: 8px; height: 8px; border-width: 2px; }
  .idims-profile-panel { width: min(290px, calc(100vw - 24px)); }
}
@media (max-width: 380px) {
  .idims-logo-full { height: 28px; }
  .idims-action-btn { width: 28px; height: 28px; }
  .idims-action-btn svg { width: 15px; height: 15px; }
  .idims-profile-icon { width: 30px; height: 30px; }
}
`;
