import { saveXlsx } from '../../../utils/xlsxBoldHeader';
import { Fragment, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import api, { activeBranchParam } from '../../../api';
import { useAuth } from '../../../contexts/AuthContext';
import { useToast } from '../../../contexts/ToastContext';
import { VaultCheck } from '../../../components/evidence-vault/VaultDealDocs';
import Tooltip from '../../../components/ui/Tooltip';
import { formatDmy } from '../../../utils/formatDmy';
import { lazyPage } from '../../../utils/lazyPage';
import { mailComposeLink } from '../core-masters/partyOrigin';
import { encodeOppId, encodeStage } from '../../../utils/oppCrypto';
import {
  MasterCheck, MasterDateField, MasterField, MasterFieldNote, MasterFilterButton, MasterFilterChip, MasterFilterChips, MasterFilterDrawer,
  MasterHeader, MasterHeaderButton, MasterIcon, MasterIconButton, MasterListEmpty, MasterPage, MasterPanel, MasterPopup,
  MasterPopupButton, MasterPopupCard, MasterPopupHeadButton, MasterPopupNote, MasterScrollArea, MasterSearch,
  MasterSubTabs, MasterTable, MasterTabs, MasterToolbar, MkAction, MkActions, MkBadge, MkClip, MkCode, MkCodeChip, MkDash, MkEntity, MkLine, MkLineSep, MkPill, MkPlace,
  MkSpin, MkStack, MkSubLine, MkSubLines, MkTwoLine, TableFooter,
  type MasterColumn, type MasterFilterGroup, type MasterFilterValue, type MasterQuickFilter,
} from '../../../components/master-kit';
import '../../clm/shared/clm-masters.css';
import type { LeadFormValues } from './AddNewLeadModal';
import type { AssignMode } from './AssignLeadsModal';
import { BUBBLE, LeadTableSkeleton, LEAD_SOURCE_ICON, LEAD_TYPE_ICON, LINE, PULSE, SEARCH_ICON, initialsOf, leadTypeLabel, toLead, whatsAppIcon } from './leadMeta';
import './salesOpportunities.css';

const AddNewLeadModal = lazyPage(() => import('./AddNewLeadModal'));
const AssignLeadsModal = lazyPage(() => import('./AssignLeadsModal'));
const LeadDetailsModal = lazyPage(() => import('./LeadDetailsModal'));
const LeadActivityModal = lazyPage(() => import('./LeadActivityModal'));
const WhatsAppStatusModal = lazyPage(() => import('./matrix/WhatsAppStatusModal'));

export type Lead = {
  id: number;
  oppId: string;
  date: string;
  type: string;
  source: string;
  ownerId: number | null;
  owner: string;
  ownerLine: string;
  existing: boolean;
  mapped: boolean;
  customerCode: string;
  customer: string;
  place: string;
  phone: string;
  email: string;
  company: string;
  product: string;
  iso: string;
  country: string;
  status: 'qualified' | 'disqualified' | 'new';
  whatsapp: string | null;
  waReason: string | null;
  waProof: string | null;
  stageId: number;
  keyOpportunity: boolean;
  readOnly: boolean;
};
export type Salesperson = { id: number; name: string; code: string; role: string; subtitle: string; department?: string; designation?: string; primary_role?: string };

export type ServerLead = {
  id: number;
  opp_code: string;
  platform: string | null;
  query_type: string | null;
  query_time: string | null;
  created_at: string;
  sender_name: string | null;
  sender_mobile: string | null;
  sender_email: string | null;
  sender_company: string | null;
  sender_city?: string | null;
  sender_country_iso: string | null;
  sender_country_name?: string | null;
  effective_country_iso?: string | null;
  query_product_name: string | null;
  qualified: boolean;
  disqualified: boolean;
  whatsapp_status: string | null;
  whatsapp_reason?: string | null;
  whatsapp_screenshot?: string | null;
  lead_stage_id?: number | null;
  key_opportunity?: boolean;
  read_only?: boolean;
  customer_removed?: boolean;
  salesperson?: { id: number; name: string } | null;
  salesperson_designation?: string | null;
  salesperson_primary_role?: string | null;
  customer?: {
    company_name: string | null; legal_name: string | null; customer_code?: string | null; primary_email?: string | null;
    primary_address?: { city?: string | null; country?: string | null } | null;
  } | null;
};
type ListResponse = {
  data?: ServerLead[];
  pagination?: { last_page: number; total: number };
  counts?: Partial<Record<CountKey, number>>;
  can_distribute?: boolean;
};
type CountKey = TabKey | 'key_in_progress' | 'key_won';
type TabKey = 'all' | 'qualified' | 'disqualified' | 'key_opportunity';
type DealState = 'in_progress' | 'won';
type Option = { value: string; label: string; code?: string | null; legal_name?: string | null; city?: string | null; country?: string | null };
type FilterOptions = { stages: Option[]; platforms: string[]; query_types: string[]; countries: Option[]; customers: Option[] };

type Popup =
  | { kind: 'add' }
  | { kind: 'assign'; mode: AssignMode; leads: Lead[] }
  | { kind: 'convert'; leads: Lead[] }
  | { kind: 'details' | 'activity' | 'whatsapp'; lead: Lead };


const TAB_LABEL: Record<TabKey, string> = {
  all: 'All Leads', qualified: 'Qualified Leads', disqualified: 'Disqualified Leads', key_opportunity: 'Key Opportunity Leads',
};
const WA_LABEL: Record<string, string> = { connected: 'Connected', not_connected: 'Not Connected' };
const VIEW_ONLY = 'Transferred to another user — view only. You can still track its history & progress.';

const plural = (n: number, word = 'lead') => `${n} ${word}${n === 1 ? '' : 's'}`;

const isoDay = (daysAgo = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toLocaleDateString('en-CA');
};

const NO_FILTERS: MasterFilterValue = {};
const RANGE_KEYS = ['from', 'to'];
const DATE_OPTIONS = [
  { value: 'd7', label: 'Last 7 days' }, { value: 'd30', label: 'Last 30 days' }, { value: 'd90', label: 'Last 90 days' },
  { value: 'older', label: 'Older than 90 days' }, { value: 'custom', label: 'Custom range' },
];
const FIRST_DAY = '2000-01-01';

const tidyFilters = (f: MasterFilterValue): MasterFilterValue => {
  const date = (f.date ?? []).slice(-1);
  const custom = date[0] === 'custom';
  const next: MasterFilterValue = { ...f, date, from: custom ? f.from ?? [] : [], to: custom ? f.to ?? [] : [] };
  if (custom && !next.from.length && !next.to.length) next.date = [];
  return Object.fromEntries(Object.entries(next).filter(([, v]) => v.length));
};

const dateParams = (f: MasterFilterValue) => {
  const range = (start_date: string, end_date: string) => ({ start_date, end_date });
  switch (f.date?.[0]) {
    case 'd7': return range(isoDay(6), isoDay());
    case 'd30': return range(isoDay(29), isoDay());
    case 'd90': return range(isoDay(89), isoDay());
    case 'older': return range(FIRST_DAY, isoDay(90));
    case 'custom': return range(f.from?.[0] ?? FIRST_DAY, f.to?.[0] ?? isoDay());
    default: return {};
  }
};
const onlyIn = (allowed: string[], picked?: string[]) => {
  const list = picked?.length ? picked.filter(v => allowed.includes(v)) : allowed;
  return list.length ? list : ['0'];
};
const filterParams = (f: MasterFilterValue, o: FilterOptions | null): Record<string, unknown> => ({
  lead_stage_id: f.stage,
  platform: f.platform,
  query_type: f.type,
  sender_country_iso: f.market?.length ? onlyIn(abroadOf(o), f.country) : f.country,
  customer_id: f.mapped?.length ? onlyIn(customersOf(o), f.customer) : f.customer,
  assigned: f.owner?.length === 1 ? (f.owner[0] === 'assigned' ? 1 : 0) : undefined,
  ...dateParams(f),
});

type SetFilter = (key: string, values: string[]) => void;
const dateNote = (draft: MasterFilterValue) => (
  (draft.date?.length ?? 0) > 1 ? <MasterFieldNote>One period at a time: the one picked last is used.</MasterFieldNote> : null
);
const dateRange = (draft: MasterFilterValue, set: SetFilter) => {
  const from = draft.from?.[0] ?? '', to = draft.to?.[0] ?? '';
  if (draft.date?.[draft.date.length - 1] !== 'custom') return null;
  return (
    <div className="so-slw-range-row">
      <div className="so-slw-range-field"><MasterField label="From"><MasterDateField popupClassName="mk-fx-cal" value={from} maxDate={to || isoDay()} placeholder="From date" onChange={v => set('from', v ? [v] : [])} /></MasterField></div>
      <span className="so-slw-range-arrow" aria-hidden="true">→</span>
      <div className="so-slw-range-field"><MasterField label="To"><MasterDateField popupClassName="mk-fx-cal" value={to} minDate={from || undefined} maxDate={isoDay()} placeholder="To date" onChange={v => set('to', v ? [v] : [])} /></MasterField></div>
    </div>
  );
};
const dateLabel = (value: string, d: MasterFilterValue) => {
  const from = d.from?.[0], to = d.to?.[0];
  if (value !== 'custom' || (!from && !to)) return undefined;
  return from && to ? `${formatDmy(from)} to ${formatDmy(to)}` : from ? `From ${formatDmy(from)}` : `Up to ${formatDmy(to)}`;
};


const I = MasterIcon;
const icon = (shape: ReactNode, size = 15) => <svg {...LINE} width={size} height={size}>{shape}</svg>;
const ASSIGN_ICON = icon(<><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></>);
const HISTORY_ICON = icon(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><polyline points="12 7 12 12 15 14" /></>);
const SHARE_ICON = icon(<><circle cx="12" cy="5" r="3" /><circle cx="5" cy="19" r="3" /><circle cx="19" cy="19" r="3" /><line x1="12" y1="8" x2="6.5" y2="16.5" /><line x1="12" y1="8" x2="17.5" y2="16.5" /></>, 14);
const REFRESH_ICON = icon(<><polyline points="23 4 23 10 17 10" /><polyline points="1 20 1 14 7 14" /><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" /></>, 14);
const LIST_ICON = icon(<><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></>);
const TROPHY_ICON = icon(<><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" /><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" /><path d="M4 22h16" /><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" /><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" /><path d="M18 2H6v7a6 6 0 0 0 12 0V2z" /></>, 13);
const MAIL_ICON = icon(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>, 12);
const convertIcon = (size: number) => icon(<><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><path d="M17 8.5a4 4 0 1 1 1.2 5.2" /><polyline points="21 6 21 9.5 17.5 9.5" /></>, size);
const EXPORTS: { tab: TabKey; note: string; icon: ReactNode }[] = [
  { tab: 'qualified', note: 'Leads marked as qualified', icon: I.checkCircle(15) },
  { tab: 'disqualified', note: 'Leads ruled out after review', icon: I.xCircle(15) },
  { tab: 'all', note: 'Every lead across all sources', icon: LIST_ICON },
  { tab: 'key_opportunity', note: 'High-value leads to prioritise', icon: I.star(15, 2.2) },
];
const ARROW_ICON = icon(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>, 13);
const UNASSIGNED = <><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 9-5.2" /><line x1="17" y1="15" x2="22" y2="20" /><line x1="22" y1="15" x2="17" y2="20" /></>;
const UNASSIGNED_ICON = icon(UNASSIGNED);
const SQUARES = <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>;
const WEEK = <><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="3" y1="10" x2="21" y2="10" /></>;
const EXISTING = <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /><polyline points="16 11 18 13 22 9" /></>;
const ABROAD = <><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /></>;
const STAGE_LABEL: Record<string, string> = {
  5: 'Quotation to PI Conversion', 6: 'Victory Stage',
};
const TICKED = <><rect x="3" y="3" width="18" height="18" rx="3" /><polyline points="9 12 11 14 15 10" /></>;
const PHONE = <><rect x="5" y="2" width="14" height="20" rx="2" /><line x1="12" y1="18" x2="12.01" y2="18" /></>;
const OFFICE_ICON = icon(<><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M9 22v-4h6v4" /></>, 11);
const placeOf = (c: Option) => [c.city, c.country].filter(Boolean).join(', ');
const customerCard = (c: Option) => (
  <MkEntity icon={initialsOf(c.label)} title={c.label} maxChars={60} extra={c.code ? <span className="so-slw-customer-code">{c.code}</span> : undefined}>
    {(c.legal_name || placeOf(c)) && (
      <MkLine>
        {c.legal_name && <span className="so-slw-customer-part"><span className="so-slw-cyan">{OFFICE_ICON}</span><span className="so-slw-cut">{c.legal_name}</span></span>}
        {c.legal_name && placeOf(c) && <MkLineSep />}
        {placeOf(c) && <span className="so-slw-customer-part"><span className="so-slw-cyan">{I.mapPin(11)}</span><span className="so-slw-cut">{placeOf(c)}</span></span>}
      </MkLine>
    )}
  </MkEntity>
);
const filterGroups = (o: FilterOptions | null, loading: boolean): MasterFilterGroup[] => [
  {
    key: 'pipeline', title: 'Lead Pipeline', sub: 'Stage the lead has reached in the sales journey', icon: PULSE,
    fields: [{ key: 'stage', label: 'Stage Wise Lead', icon: TICKED, loading, wide: true, steady: true, skeleton: 'text', options: (o?.stages ?? []).map(s => ({ ...s, label: STAGE_LABEL[s.value] ?? s.label })) }],
  },
  {
    key: 'origin', title: 'Lead Origin', sub: 'Platform the lead came from and its lead type', icon: SQUARES,
    fields: [
      { key: 'platform', label: 'Platform', icon: SQUARES, loading, options: (o?.platforms ?? []).map(v => ({ value: v, label: v })) },
      { key: 'type', label: 'Lead Type', icon: PHONE, loading, options: (o?.query_types ?? []).map(t => ({ value: t, label: leadTypeLabel(t) })) },
    ],
  },
  {
    key: 'country', title: 'Country', sub: 'Country of the customer', icon: ABROAD,
    fields: [{
      key: 'country', label: 'Country', icon: I.globe.paths, loading, wide: true, steady: true, skeleton: 'code',
      options: (o?.countries ?? []).map(c => ({ value: c.value, label: c.label, node: <><MkCodeChip>{c.value}</MkCodeChip>{c.label}</> })),
    }],
  },
  {
    key: 'customer', title: 'Customer', sub: 'Customers from the Customer Master', icon: I.user.paths,
    fields: [{
      key: 'customer', label: 'Customer', icon: I.user.paths, loading, wide: true, steady: true, skeleton: 'card',
      options: (o?.customers ?? []).map(c => ({
        value: String(c.value), label: c.code ? `${c.label} (${c.code})` : c.label, card: true,
        find: [c.legal_name, placeOf(c)].filter(Boolean).join(' '),
        node: customerCard(c),
      })),
    }],
  },
  {
    key: 'date', title: 'Date', sub: 'When the opportunity was received', icon: I.calendar.paths,
    fields: [{ key: 'date', label: 'Date', icon: I.calendar.paths, noSearch: true, wide: true, options: DATE_OPTIONS, labelFor: dateLabel, extra: dateNote, below: dateRange }],
  },
];

const QUICK_CUSTOMER_LIMIT = 200;
const abroadOf = (o: FilterOptions | null) => (o?.countries ?? []).map(c => c.value).filter(v => v !== 'IN');
const customersOf = (o: FilterOptions | null) => (o?.customers ?? []).map(c => String(c.value));
const quickFilters = (o: FilterOptions | null, loading: boolean): MasterQuickFilter[] => {
  const mapped = customersOf(o).length;
  return [
    { key: 'unassigned', title: 'Unassigned leads', sub: 'Waiting for a salesperson', icon: UNASSIGNED, field: 'owner', value: 'unassigned', chip: { group: 'Assigned To', label: 'Unassigned' } },
    { key: 'week', title: 'New this week', sub: 'Received in last 7 days', icon: WEEK, field: 'date', value: 'd7' },
    { key: 'existing', title: 'Existing customers', sub: 'From the Customer Master', icon: EXISTING, field: 'mapped', value: 'yes', loading, frozen: !mapped || mapped > QUICK_CUSTOMER_LIMIT, chip: { group: 'Customer Type', label: 'Existing Customer' } },
    { key: 'intl', title: 'International leads', sub: 'Export enquiries', icon: ABROAD, field: 'market', value: 'intl', loading, frozen: !abroadOf(o).length, chip: { group: 'Market', label: 'International' } },
  ];
};

type OwnerRow = { salesperson_id: number; salesperson_name: string; primary_role: string | null; designation: string | null };
type ListView = {
  person: { id: string; name: string } | null; tab: TabKey; deal: DealState; search: string; filters: MasterFilterValue; page: number; pageSize: number;
  rows: Lead[]; total: number; counts: Partial<Record<CountKey, number>>; loadedKey: string; options: FilterOptions | null; owners: OwnerRow[]; platforms: string[]; totalLeads: number;
};
let keptView: { key: string; view: ListView } | null = null;
let keptAccess: { key: string; canDistribute: boolean } | null = null;

export default function SalesLeadWorksheet() {
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const isSuperAdmin = user?.user_type === 'super_admin';
  const perm = user?.permissions?.['sales.workplace'];
  const canView = isSuperAdmin || !!perm?.can_view;
  const canEdit = isSuperAdmin || !!perm?.can_edit;
  const keepKey = `${user?.id ?? ''}|${activeBranchParam().branch_id ?? ''}`;
  const navType = useNavigationType();
  const [kept] = useState(() => {
    const cameBack = navType === 'POP' || !!(location.state as { back?: boolean } | null)?.back;
    return cameBack && !location.search && keptView?.key === keepKey ? keptView.view : null;
  });

  const [person, setPerson] = useState<{ id: string; name: string } | null>(() => {
    const q = new URLSearchParams(location.search), id = q.get('sp');
    return id ? { id, name: q.get('sp_name') || `#${id}` } : kept?.person ?? null;
  });
  useEffect(() => {
    if (location.search) navigate(location.pathname, { replace: true });
  }, []);

  const [tab, setTab] = useState<TabKey>(kept?.tab ?? 'all');
  const [deal, setDeal] = useState<DealState>(kept?.deal ?? 'in_progress');
  const [search, setSearch] = useState(kept?.search ?? '');
  const [filters, setFilters] = useState<MasterFilterValue>(kept?.filters ?? NO_FILTERS);
  const [page, setPage] = useState(kept?.page ?? 1);
  const [pageSize, setPageSize] = useState(kept?.pageSize ?? 10);
  const [reload, setReload] = useState(0);

  const [rows, setRows] = useState<Lead[]>(kept?.rows ?? []);
  const [total, setTotal] = useState(kept?.total ?? 0);
  const [counts, setCounts] = useState<Partial<Record<CountKey, number>>>(kept?.counts ?? {});
  const [canDistribute, setCanDistribute] = useState(() => keptAccess?.key === keepKey && keptAccess.canDistribute);
  const [loadedKey, setLoadedKey] = useState(kept?.loadedKey ?? '');
  const [failed, setFailed] = useState(false);

  const [selected, setSelected] = useState<Map<number, Lead>>(new Map());
  const [popup, setPopup] = useState<Popup | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [options, setOptions] = useState<FilterOptions | null>(kept?.options ?? null);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [people, setPeople] = useState<Salesperson[] | null>(null);
  const [syncAccounts, setSyncAccounts] = useState<string[]>([]);
  const accountsAsked = useRef(false);
  const [platforms, setPlatforms] = useState<string[]>(kept?.platforms ?? []);
  const [totalLeads, setTotalLeads] = useState(kept?.totalLeads ?? 0);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportAt, setExportAt] = useState<{ top: number; right: number } | null>(null);
  const exportBtn = useRef<HTMLSpanElement>(null);
  const exportMenu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!exportAt) return;
    const close = () => setExportAt(null);
    const onDown = (e: MouseEvent) => {
      const el = e.target as Node;
      if (!exportMenu.current?.contains(el) && !exportBtn.current?.contains(el)) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [exportAt]);
  const toggleExport = () => {
    const box = exportBtn.current?.getBoundingClientRect();
    setExportAt(at => (at || !box ? null : { top: box.bottom + 8, right: Math.max(12, document.documentElement.clientWidth - box.right) }));
  };
  const [agreed, setAgreed] = useState(false);
  const [converting, setConverting] = useState(false);

  const base = useMemo(() => ({ search: search || undefined, salesperson_id: person?.id }), [search, person]);
  const scope = useMemo(() => ({ ...base, ...filterParams(filters, options) }), [base, filters, options]);
  const countKey = `${JSON.stringify(scope)}|${reload}`;
  const viewKey = JSON.stringify([scope, tab, deal, page, pageSize]);
  const countedRef = useRef('');

  useEffect(() => {
    if (!canView) return;
    let live = true;
    setFailed(false);
    const withCounts = countedRef.current !== countKey;
    api.get<ListResponse>('/sales/leads', {
      params: {
        ...scope, status: tab, deal_state: tab === 'key_opportunity' ? deal : undefined,
        page, per_page: pageSize, with_counts: withCounts ? 1 : 0,
      },
    })
      .then(({ data }) => {
        if (!live) return;
        const last = Math.max(1, data.pagination?.last_page ?? 1);
        if (data.counts) { setCounts(data.counts); countedRef.current = countKey; }
        if (page > last) { setPage(last); return; }
        setRows((data.data ?? []).map(toLead));
        setTotal(data.pagination?.total ?? 0);
        const canShare = data.can_distribute !== false;
        keptAccess = { key: keepKey, canDistribute: canShare };
        setCanDistribute(canShare);
        setLoadedKey(viewKey);
      })
      .catch((e: any) => {
        if (!live) return;
        toast.error('Load failed', e?.response?.data?.message ?? 'Could not load leads');
        setRows([]); setTotal(0); setFailed(true); setLoadedKey(viewKey);
      });
    return () => { live = false; };
  }, [viewKey, reload, canView]);
  const loading = loadedKey !== viewKey;

  const [owners, setOwners] = useState<OwnerRow[]>(kept?.owners ?? []);
  useEffect(() => {
    if (!canView) return;
    let live = true;
    api.get<{ data?: typeof owners; platforms?: string[]; summary?: { total_leads: number } }>('/sales/leads/salesperson-summary')
      .then(({ data }) => { 
        if (!live) return;
        setOwners(data.data ?? []);
        setPlatforms(data.platforms ?? []);
        setTotalLeads(data.summary?.total_leads ?? 0);
      })
      .catch(() => { });
    return () => { live = false; };
  }, [canView, reload]);

  const roles = useMemo(() => new Map(owners.map(p => [p.salesperson_id, p.primary_role ?? ''])), [owners]);
  const staff = useMemo(() => new Map(owners.map(p => [p.salesperson_id, { name: p.salesperson_name, role: p.primary_role || p.designation || '' }])), [owners]);

  const loadPeople = () => api.get<{ data?: Salesperson[] }>('/sales/leads/salespeople')
    .then(({ data }) => setPeople(data.data ?? []))
    .catch(() => setPeople([]));

  const loadOptions = () => {
    if (options || optionsLoading) return;
    setOptionsLoading(true);
    api.get<FilterOptions>('/sales/leads/filter-options')
      .then(({ data }) => setOptions(data))
      .catch(() => toast.error('Load failed', 'Could not load the filter options'))
      .finally(() => setOptionsLoading(false));
  };
  const groups = useMemo(() => filterGroups(options, optionsLoading), [options, optionsLoading]);
  const countLeads = (f: MasterFilterValue) => api.get<ListResponse>('/sales/leads', {
    params: { ...base, ...filterParams(tidyFilters(f), options), status: tab, deal_state: tab === 'key_opportunity' ? deal : undefined, page: 1, per_page: 1, with_counts: 0 },
  }).then(({ data }) => data.pagination?.total ?? 0);
  const quick = useMemo(() => quickFilters(options, optionsLoading), [options, optionsLoading]);
  const tabCount = counts[tab === 'key_opportunity' ? (deal === 'won' ? 'key_won' : 'key_in_progress') : tab] ?? total;
  const allInTab = useRef(0);
  if (!loading && !Object.keys(filters).length) allInTab.current = tabCount;
  const filterCount = Object.entries(filters).reduce((n, [k, v]) => n + (RANGE_KEYS.includes(k) ? 0 : v.length), 0);
  const narrowed = !!search || filterCount > 0 || !!person;

  const show = (change: () => void) => { change(); setPage(1); setSelected(new Map()); };
  const refreshList = () => { setPopup(null); setSelected(new Map()); setReload(n => n + 1); };

  const canAssign = canEdit && canDistribute;
  const canSelect = canAssign || tab === 'disqualified';
  const tickable = rows.filter(l => !l.readOnly);
  const ticked = tickable.filter(l => selected.has(l.id)).length;
  const tick = (leads: Lead[], on: boolean) => setSelected(prev => {
    const next = new Map(prev);
    leads.forEach(l => (on ? next.set(l.id, l) : next.delete(l.id)));
    return next;
  });
  const picked = [...selected.values()];
  const dropFromPopup = (l: Lead) => {
    tick([l], false);
    setPopup(p => {
      if (p?.kind !== 'assign' && p?.kind !== 'convert') return p;
      const leads = p.leads.filter(x => x.id !== l.id);
      return leads.length ? { ...p, leads } : null;
    });
  };

  const accounts = [...platforms, ...syncAccounts.filter(s => !platforms.some(p => p.toLowerCase() === s.toLowerCase()))];
  const loadAccounts = () => {
    if (accountsAsked.current) return;
    accountsAsked.current = true;
    api.get<{ labels?: string[] }>('/sales/leads/sync/config').then(({ data }) => setSyncAccounts(data.labels ?? [])).catch(() => { accountsAsked.current = false; });
  };

  const openAssign = (mode: AssignMode, leads: Lead[] = []) => {
    if (!people?.length) { setPeople(null); void loadPeople(); }
    setPopup({ kind: 'assign', mode, leads });
  };

  const openConvert = (leads: Lead[]) => { setAgreed(false); setPopup({ kind: 'convert', leads }); };
  const convert = async (leads: Lead[]) => {
    if (converting) return;
    setConverting(true);
    try {
      const { data } = await api.post<{ converted: number }>('/sales/leads/convert-to-qualified', { lead_ids: leads.map(l => l.id) });
      if (data.converted > 0) toast.success('Converted', `${leads.length === 1 ? leads[0].oppId : plural(data.converted)} moved to Qualified Leads`);
      else toast.warning('Nothing converted', 'These leads are view-only for you or no longer exist.');
      refreshList();
    } catch (e: any) {
      toast.error('Convert failed', e?.response?.data?.message ?? 'Could not convert to Qualified');
    } finally {
      setConverting(false);
    }
  };

  const openJourney = (l: Lead) => {
    keptView = loading || failed ? null : { key: keepKey, view: { person, tab, deal, search, filters, page, pageSize, rows, total, counts, loadedKey, options, owners, platforms, totalLeads } };
    navigate(`/sales/matrix/${encodeOppId(l.oppId)}/stage/${encodeStage(l.stageId)}`, {
      state: { row: { id: l.id, oppId: l.oppId, customer: l.customer || '—', customerCode: `C-${l.oppId.replace(/^OPP-/, '')}`, date: l.date, country: l.iso || '—', ownerRole: l.ownerId ? roles.get(l.ownerId) : '' } },
    });
  };

  const saveNewLead = async (v: LeadFormValues, customerId: number | null) => {
    try {
      await api.post('/sales/leads', {
        sender_name: v.customerName,
        sender_mobile: v.mobileNumber || null,
        sender_email: v.customerEmail || null,
        sender_company: v.companyName || null,
        sender_address: v.customerAddress || null,
        sender_city: v.customerCity || null,
        sender_state: v.state || null,
        sender_country_name: v.country || null,
        sender_pincode: v.pincode || null,
        customer_id: customerId,
      });
    } catch (e: any) {
      const first = (Object.values(e?.response?.data?.errors ?? {}) as string[][])[0]?.[0];
      toast.error('Save failed', first ?? e?.response?.data?.message ?? 'Could not save lead');
      return;
    }
    toast.success('Lead created', `${v.customerName} was added to your leads`);
    setTab('all');
    setPage(1);
    refreshList();
  };

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const enabled = canDistribute && (await api.get<{ enabled: boolean }>('/sales/leads/sync/config')).data.enabled;
      if (enabled) {
        const { data } = await api.post<{ created: number; updated: number; disqualified: number; errors?: string[] }>('/sales/leads/sync');
        const summary = `${data.created} new · ${data.updated} updated · ${data.disqualified} disqualified`;
        if (data.errors?.length) toast.warning('Leads refreshed with warnings', `${summary} · ${plural(data.errors.length, 'error')}`);
        else toast.success('Leads refreshed', summary);
      } else {
        toast.success('Leads refreshed', 'The list is up to date');
      }
    } catch (e: any) {
      toast.error('Refresh failed', e?.response?.data?.message ?? 'Could not refresh leads');
    } finally {
      setRefreshing(false);
      setReload(n => n + 1);
    }
  };

  const exportLeads = async (which: TabKey) => {
    if (exporting) return;
    setExportAt(null);
    setExporting(true);
    try {
      const leads: Lead[] = [];
      for (let p = 1, last = 1; p <= last; p++) {
        const { data } = await api.get<ListResponse>('/sales/leads', { params: { ...scope, status: which, page: p, per_page: 200, with_counts: 0 } });
        leads.push(...(data.data ?? []).map(toLead));
        last = data.pagination?.last_page ?? 1;
      }
      if (!leads.length) { toast.warning('Nothing to export', `No ${TAB_LABEL[which]} to export`); return; }
      const XLSX = await import('xlsx');
      const sheet = XLSX.utils.json_to_sheet(leads.map(l => ({
        'Opportunity ID': l.oppId,
        'Date': l.date,
        'Lead Type': l.type,
        'Lead Source': l.source,
        'Assigned To': l.owner || 'Unassigned',
        'Customer': l.customer,
        'Phone': l.phone,
        'Email': l.email,
        'Company': l.company,
        'Product': l.product,
        'Country': l.country,
        'Status': { qualified: 'Qualified', disqualified: 'Disqualified', new: 'New' }[l.status],
        'WhatsApp Status': WA_LABEL[l.whatsapp ?? ''] ?? 'Pending',
        'Key Opportunity': l.keyOpportunity ? 'Yes' : 'No',
      })));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, TAB_LABEL[which]);
      void saveXlsx(XLSX, book, `Leads_${which}_${isoDay()}.xlsx`);
      toast.success('Exported', `${plural(leads.length)} exported from ${TAB_LABEL[which]}`);
    } catch (e: any) {
      toast.error('Export failed', e?.response?.data?.message ?? 'Could not export leads');
    } finally {
      setExporting(false);
    }
  };

  if (!canView) {
    return (
      <MasterPage className="so-page">
        <MasterHeader icon={I.target(17)} title="No access"
          subtitle="You don't have permission to view My Sales Opportunities. Ask your branch admin to grant View on Sales Matrix → My Workplace." />
      </MasterPage>
    );
  }

  const allTicked = tickable.length > 0 && ticked === tickable.length;
  const selectColumn: MasterColumn<Lead> = {
    key: 'tick', width: 40,
    label: <VaultCheck checked={allTicked} indeterminate={ticked > 0} disabled={!tickable.length} label="Select all leads on this page" onChange={() => tick(tickable, !allTicked)} />,
    render: l => <VaultCheck checked={selected.has(l.id)} disabled={l.readOnly} label={l.readOnly ? VIEW_ONLY : `Select ${l.oppId}`} onChange={on => tick([l], on)} />,
  };
  const text = (v: string) => (v ? <MkTwoLine title={<MkClip text={v} max={17} />} /> : <MkDash />);
  const line = (v: string) => (v ? <span className="tnc-kit"><Tooltip label={v}><span className="tnc-txt">{v}</span></Tooltip></span> : <MkDash />);
  const columns: MasterColumn<Lead>[] = [
    ...(canSelect ? [selectColumn] : []),
    {
      key: 'id', label: 'Opportunity ID', width: 108,
      render: l => (
        <MkStack>
          <MkCode code={l.oppId} date={l.date} />
          {l.readOnly && <MkPill tone="amber" title={VIEW_ONLY}>View only</MkPill>}
        </MkStack>
      ),
    },
    {
      key: 'type', label: 'Lead Type & Source', width: 152,
      render: l => (
        <MkStack>
          <MkPill tone="cyan" icon={LEAD_TYPE_ICON[l.type] ?? I.tag(11)} title={l.type}><span>{l.type}</span></MkPill>
          {l.source && <MkLine strong icon={LEAD_SOURCE_ICON[l.source.trim().toLowerCase()] ?? I.globe(12)}><MkClip text={l.source} max={16} /></MkLine>}
        </MkStack>
      ),
    },
    { key: 'owner', label: 'Assigned To', width: 152, align: 'left', render: l => (!l.owner ? <MkPill tone="grey" icon={UNASSIGNED_ICON}>Unassigned</MkPill> : (
      <MkEntity icon={initialsOf(l.owner)} title={l.owner} fit>{!!l.ownerLine && <MkSubLine grey title={l.ownerLine}>{l.ownerLine}</MkSubLine>}</MkEntity>
    )) },
    {
      key: 'customer', label: 'Customer', width: 176, align: 'left',
      render: l => (!l.existing ? text(l.customer) : (
        <MkEntity icon={I.building(15, 2.2)} title={l.customer} fit>
          {(l.customerCode || l.place) && (
            <MkSubLines>
              {[
                <Fragment key="meta">
                  {l.customerCode && <MkLine><MkCodeChip>{l.customerCode}</MkCodeChip></MkLine>}
                  {l.place && <MkSubLine icon={I.mapPin(11)} title={l.place}>{l.place}</MkSubLine>}
                </Fragment>,
              ]}
            </MkSubLines>
          )}
        </MkEntity>
      )),
    },
    {
      key: 'contact', label: 'Contact Details', width: 184, align: 'left',
      render: l => (!l.phone && !l.email ? <MkDash /> : (
        <div className="so-slw-contact">
          {l.phone && <MkLine icon={<span className="so-slw-cyan">{I.phone(12)}</span>} title={l.phone}><span className="tnc-kit"><a className="tnc-txt" href={`tel:${l.phone}`} onClick={e => e.stopPropagation()}>{l.phone}</a></span></MkLine>}
          {l.email && <MkLine icon={<span className="so-slw-cyan">{MAIL_ICON}</span>}><span className="tnc-kit so-slw-one-line-box"><Tooltip label={l.email}><a className="tnc-txt so-slw-one-line-text" {...mailComposeLink(l.email)} onClick={e => e.stopPropagation()}>{l.email}</a></Tooltip></span></MkLine>}
        </div>
      )),
    },
    { key: 'company', label: 'Company', width: 152, align: 'left', render: l => line(l.company) },
    { key: 'product', label: 'Product', width: 154, align: 'left', render: l => line(l.product) },
    {
      key: 'country', label: 'Country', width: 192, align: 'left',
      render: l => (l.country ? (
        <MkPlace icon={I.globe(15, 2.2)} title={l.country} maxChars={40} extra={l.iso && l.iso !== l.country ? <MkBadge title={l.country}>{l.iso}</MkBadge> : undefined} />
      ) : <MkDash />),
    },
    {
      key: 'act', label: 'Action', width: tab === 'disqualified' ? 246 : 200,
      render: l => (
        <MkActions>
          {tab === 'disqualified' && !l.readOnly && <Tooltip label="Convert to Qualified"><span className="so-slw-ctq"><MkAction soft showLabel icon={null} label="CTQ" onClick={() => openConvert([l])} /></span></Tooltip>}
          {canAssign && !l.readOnly && <MkAction icon={ASSIGN_ICON} label={l.ownerId ? 'Reassign Lead' : 'Assign Lead'} onClick={() => openAssign('single', [l])} />}
          <MkAction soft icon={I.eyeWide(15)} label="View Lead Details" onClick={() => setPopup({ kind: 'details', lead: l })} />
          <span className={l.whatsapp === 'connected' ? 'so-slw-wa-done' : 'so-slw-ctq'}>
            <MkAction soft={l.whatsapp !== 'connected'} disabled={l.readOnly} icon={whatsAppIcon()}
              label={`WhatsApp: ${WA_LABEL[l.whatsapp ?? ''] ?? 'Pending'}`} onClick={() => setPopup({ kind: 'whatsapp', lead: l })} />
          </span>
          <MkAction soft icon={HISTORY_ICON} label="Lead Activity Logs" onClick={() => setPopup({ kind: 'activity', lead: l })} />
        </MkActions>
      ),
    },
  ];

  const tabs = ([['all', LIST_ICON], ['qualified', I.checkCircle(15)], ['disqualified', I.xCircle(15)], ['key_opportunity', I.star(15, 2.1)]] as [TabKey, ReactNode][])
    .map(([key, icon]) => ({ key, icon, label: TAB_LABEL[key], count: counts[key] }));

  return (
    <MasterPage className="so-page">
      <MasterHeader
        icon={I.target(17)} title="My Sales Opportunities" subtitle="Track and manage your sales leads from enquiry to closure."
        actions={(
          <>
            <MasterHeaderButton onClick={() => setPopup({ kind: 'add' })}>{I.plus(13, 2.8)}Add New Lead</MasterHeaderButton>
            {canAssign && <MasterHeaderButton onClick={() => openAssign('filters')}>{ASSIGN_ICON}Assign Lead</MasterHeaderButton>}
            {canDistribute && <MasterHeaderButton onClick={() => navigate('/sales/lead-distribution')}>{SHARE_ICON}Lead Distribution</MasterHeaderButton>}
            <MasterHeaderButton busy={refreshing} onClick={() => void refresh()}>{refreshing ? <MkSpin /> : REFRESH_ICON}{refreshing ? 'Refreshing…' : 'Refresh Leads'}</MasterHeaderButton>
            <span ref={exportBtn} className="so-slw-export-anchor">
              <MasterHeaderButton busy={exporting} aria-haspopup="menu" aria-expanded={!!exportAt} onClick={toggleExport}>
                {exporting ? <MkSpin /> : I.download(14, 2.4)}{exporting ? 'Exporting…' : 'Export Leads'}
                <span className={`so-slw-export-chevron${exportAt ? ' is-open' : ''}`}>{I.chevronDown(12, 2.4)}</span>
              </MasterHeaderButton>
            </span>
          </>
        )}
      />

      <MasterPanel>
        <MasterToolbar className="is-fit" tabs={<MasterTabs<TabKey> ariaLabel="Lead status" value={tab} onChange={t => show(() => { setTab(t); setDeal('in_progress'); })} tabs={tabs} />}>
          <MasterFilterButton count={filterCount} title="Filter leads" onClick={() => { loadOptions(); setFilterOpen(true); }} />
          <MasterSearch name="lead-list-search" value={search} onSearch={v => show(() => setSearch(v))} placeholder="Search leads by lead ID, customer, product or owner..." />
        </MasterToolbar>
        {person && (
          <MasterFilterChips>
            <MasterFilterChip icon={I.user(12)} label={`Salesperson: ${person.name}`} clearLabel="Clear salesperson filter" onClear={() => show(() => setPerson(null))} />
          </MasterFilterChips>
        )}
        {tab === 'key_opportunity' && (
          <MasterSubTabs<DealState> list ariaLabel="Deal state" value={deal} onChange={d => show(() => setDeal(d))}
            tabs={[
              { key: 'in_progress', label: 'In Progress Leads', icon: I.clock(13), count: counts.key_in_progress },
              { key: 'won', label: 'Deal Won Leads (Closed)', icon: TROPHY_ICON, count: counts.key_won },
            ]} />
        )}

        <MasterScrollArea followHeader>
          {loading ? (
            <LeadTableSkeleton rows={rows.length || pageSize} columns={!canSelect && canEdit && !loadedKey ? [selectColumn, ...columns] : columns} />
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={failed ? I.warning(30) : narrowed ? SEARCH_ICON : I.target(30)} title={failed ? 'Leads could not be loaded' : narrowed ? 'No leads match' : `No ${tab === 'all' ? 'leads' : TAB_LABEL[tab].toLowerCase()} yet`}>
              {failed ? <>Use <b>Refresh Leads</b> to try again.</>
                : narrowed ? 'Try another lead ID, customer, product or owner, or clear the search and filters.'
                  : <>New enquiries will appear here. Use <b>Add New Lead</b> to enter one yourself.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={rows} rowKey={l => l.id} empty="No leads" onRowClick={openJourney} />
          )}
        </MasterScrollArea>
        <TableFooter unit={total === 1 ? 'lead' : 'leads'} total={total} page={page} pageSize={pageSize} pageSizeOptions={[10, 25, 50]}
          onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} loading={loading && rows.length === 0} />
      </MasterPanel>

      <MasterFilterDrawer hideClosed
        open={filterOpen} onClose={() => setFilterOpen(false)} title="Filter Leads" scopeLabel="Leads" resultsCount dotRing
        total={allInTab.current || tabCount} resultCount={total} countFor={countLeads} applied={filters} groups={groups} quick={quick}
        onApply={draft => { show(() => setFilters(tidyFilters(draft))); setFilterOpen(false); }}
      />

      {selected.size > 0 && createPortal(
        <div role="region" aria-label="Selected leads" className="so-slw-bar-box">
          <span className="so-slw-bar-count">{selected.size}</span>
          <div>
            <b className="so-slw-bar-title">Lead{selected.size === 1 ? '' : 's'} selected</b>
            <div className="so-slw-bar-ids">
              {picked.slice(0, 3).map(l => <span key={l.id} className="so-slw-bar-id">{l.oppId}</span>)}
              {picked.length > 3 && <span className="so-slw-bar-more">+{picked.length - 3} more</span>}
            </div>
          </div>
          <span className="so-slw-bar-line" />
          <MasterPopupHeadButton onClick={() => setSelected(new Map())}>{I.x(13)}Clear</MasterPopupHeadButton>
          {tab === 'disqualified' && <MasterPopupHeadButton on className="so-slw-bar-main" onClick={() => openConvert(picked)}>{convertIcon(14)}Convert to Qualified</MasterPopupHeadButton>}
          {canAssign && <MasterPopupHeadButton on className="so-slw-bar-main" onClick={() => openAssign('selection', picked)}>{ASSIGN_ICON}Assign Sales Person</MasterPopupHeadButton>}
        </div>, document.body)}

      {exportAt && createPortal(
        <div ref={exportMenu} role="menu" aria-label="Export leads" className="mk-pick__menu is-flat so-slw-export-menu" style={exportAt}>
          <div className="so-slw-export-head">
            {I.download(15, 2.2)}
            <div>
              <div className="so-slw-export-title">Export Leads</div>
              <div className="so-slw-export-note">{narrowed ? 'Download as Excel · current search and filters only' : 'Download as Excel'}</div>
            </div>
          </div>
          {EXPORTS.map(x => {
            const n = counts[x.tab] ?? 0;
            return (
              <button key={x.tab} type="button" role="menuitem" disabled={!n} className={`${n ? 'mk-pick__opt' : 'mk-pick__opt is-off'} so-slw-export-item`} onClick={() => void exportLeads(x.tab)}>
                <span className={`so-slw-export-tile is-${x.tab}`}>{x.icon}</span>
                <span className="so-slw-export-text"><b className="so-slw-export-name">Export {TAB_LABEL[x.tab]}</b><small className="so-slw-export-note">{x.note}</small></span>
                <MkPill tone="cyan">{n}</MkPill>
              </button>
            );
          })}
        </div>, document.body)}

      {popup?.kind === 'convert' && (
        <MasterPopup size="form" width={760} busy={converting} onClose={() => setPopup(null)} icon={convertIcon(22)} title={`Convert to Qualified${popup.leads.length > 1 ? '' : ` · ${popup.leads[0].oppId}`}`}
          sub={`Move ${popup.leads.length > 1 ? `${popup.leads.length} disqualified leads` : 'this disqualified lead'} back to the Qualified Leads list`}
          footerStart={<MasterPopupNote icon={I.info(13)}>Tick the consent box to continue</MasterPopupNote>}
          footer={(
            <>
              <MasterPopupButton onClick={() => setPopup(null)}>Cancel</MasterPopupButton>
              <MasterPopupButton primary disabled={!agreed} busy={converting} onClick={() => void convert(popup.leads)}>
                {!converting && convertIcon(14)}{converting ? 'Converting…' : `Convert${popup.leads.length > 1 ? ` ${popup.leads.length} Leads` : ''} to Qualified`}
              </MasterPopupButton>
            </>
          )}>
          <MasterPopupCard icon={convertIcon(13)} title={popup.leads.length > 1 ? 'Selected Leads' : 'Lead to Convert'} count={popup.leads.length > 1 ? popup.leads.length : undefined}
            sub={`Status changes from Disqualified to Qualified${popup.leads.length > 1 ? ' · remove any lead you want to keep disqualified' : ''}`}>
            <div className="mk-scrollbar so-asg-list">
              {popup.leads.map(l => (
                <div key={l.id} className="so-asg-row">
                  <MkPill tone="cyan">{l.oppId}</MkPill>
                  <div className="so-asg-who">
                    <MkTwoLine title={<MkClip text={l.customer || '—'} max={40} />} sub={<MkClip text={[l.company, l.product].filter(Boolean).join(' · ') || l.country || '—'} max={56} />} />
                  </div>
                  <MkPill tone="red">Disqualified</MkPill>
                  <span className="so-slw-convert-arrow">{ARROW_ICON}</span>
                  <MkPill tone="green">Qualified</MkPill>
                  {popup.leads.length > 1 && <MasterIconButton danger className="so-asg-remove" icon={I.x(11)} label={`Remove ${l.oppId} from selection`} onClick={() => dropFromPopup(l)} />}
                </div>
              ))}
            </div>
          </MasterPopupCard>
          <MasterPopupCard icon={icon(BUBBLE, 14)} title="Consent" sub="Confirm to move the lead back to Qualified">
            <div className="so-slw-convert-consent">
              <MasterCheck checked={agreed} onChange={setAgreed}>
                <MkTwoLine title={`Yes, convert ${popup.leads.length > 1 ? `these ${popup.leads.length} leads` : popup.leads[0].oppId} to Qualified`}
                  sub={`${popup.leads.length > 1 ? 'They' : 'It'} will leave the Disqualified list and appear under Qualified Leads. The change is recorded in the lead activity.`} />
              </MasterCheck>
            </div>
          </MasterPopupCard>
        </MasterPopup>
      )}

      <Suspense fallback={null}>
        {popup?.kind === 'add' && <AddNewLeadModal onClose={() => setPopup(null)} onSave={saveNewLead} />}
        {popup?.kind === 'assign' && (
          <AssignLeadsModal mode={popup.mode} leads={popup.leads} accountLabels={accounts} totalLeads={totalLeads} onAccountsOpen={loadAccounts} salespeople={people ?? []} loadingPeople={!people}
            onRemove={dropFromPopup} onClose={() => setPopup(null)} onAssigned={refreshList} />
        )}
        {popup?.kind === 'details' && (
          <LeadDetailsModal lead={popup.lead} ownerRole={popup.lead.ownerId ? roles.get(popup.lead.ownerId) : undefined}
            onAssign={canAssign && !popup.lead.readOnly ? () => openAssign('single', [popup.lead]) : undefined} onClose={() => setPopup(null)} />
        )}
        {popup?.kind === 'activity' && <LeadActivityModal lead={popup.lead} people={staff} onClose={() => setPopup(null)} />}
        {popup?.kind === 'whatsapp' && (
          <WhatsAppStatusModal open leadId={popup.lead.id} oppId={popup.lead.oppId} company={popup.lead.company || popup.lead.customer} currentStatus={popup.lead.whatsapp as 'connected' | 'not_connected' | null}
            currentReason={popup.lead.waReason} currentScreenshot={popup.lead.waProof} onClose={() => setPopup(null)} onSaved={refreshList} />
        )}
      </Suspense>
    </MasterPage>
  );
}
