/* P2P Supplier Management list page: toolbar, filters, table and the popups it opens
   (Add / Edit form, View drawer, Map popups, Import, Evidence Vault), each loaded on demand. */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { segmentLabel } from '../../../../components/ui/SegmentBadge';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardBody, Col, Row } from 'reactstrap';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import api from '../../../../api';
import { useWritesWhileOpen } from '../../../../hooks/useWritesWhileOpen';
import type { SupplierScope } from './SupplierScopeGate';
import type { SupplierVaultTarget } from './SupplierEvidenceVaultModal';

import { ShimmerTable } from '../../../../components/ui/Shimmer';
import Tooltip from '../../../../components/ui/Tooltip';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterScrollArea, MasterToolbar, MasterTabs, MasterSubTabs, MasterSearch,
  MasterFilterButton, MasterFilterDrawer, type MasterFilterGroup, type MasterFilterOption, type MasterFilterValue, type MasterQuickFilter,
  MasterTable, MasterListEmpty, TableFooter,
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupTable, MkTwoLine,
  MkSr, MkCode, MkEntity, MkStack, MkTag, MkId, MkPill, MkDash, MkPerson, MkCount, MkSpin, MkActions, MkAction,
  MkClip, MkPlace, MkLoc, MkLine, MkLineSep, MkBadge, type MasterColumn,
} from '../../../../components/master-kit';
import {
  readVendorMasterBundle,
  writeVendorMasterBundle,
  prefetchVendorDetail,
} from './vendorBundleCache';
import './supplier-management.css';
import './supplier-scope-gate-teal.css';
import '../../../sales/core-masters/customer/SalesCustomers.css';
import '../product-management/product-list.css';
import './supplier-list.css';
import { lazyPage } from '../../../../utils/lazyPage';
import { saveBlob } from '../../../../utils/downloadFile';
import { useBodyClass } from '../../../../utils/useBodyClass';
import { serviceBucketOf, mapBooksOf, supplierTypesOf } from './serviceMapping';
import { supplierCategory, CategoryChip } from './supplierCategory';
import { typeTone, supplierTypeRows, supplierSegmentRows } from './supplierTypes';

/* Preloadable lazy popup: once loaded it renders directly, skipping React.lazy's ~300 ms suspend hold. */
// ComponentType<any> mirrors React.lazy's own declaration (see utils/lazyPage).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function preloadable<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let loaded: T | null = null;
  const Lazy = lazyPage(load);
  const preload = () => { if (!loaded) void load().then(m => { loaded = m.default; }).catch(() => {}); };
  function Popup(props: ComponentProps<T>) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [Comp] = useState<ComponentType<any>>(() => loaded ?? Lazy);
    return <Comp {...props} />;
  }
  return Object.assign(Popup, { preload });
}

const AddVendorModal = preloadable(() => import('./AddVendorModal'));
const SupplierViewModal = preloadable(() => import('./SupplierViewModal'));
const MappedProductsViewPopup = preloadable(() =>
  import('./AddVendorModal').then(m => ({ default: m.MappedProductsViewPopup })));
/* Loaded with the modal's chunk; the service bucket is resolved there from the type name. */
const MappedServicesViewPopup = preloadable(() =>
  import('./AddVendorModal').then(m => ({
    default: (p: { vendorId: number; typeName: string; international: boolean; code?: string; name?: string; onClose: () => void; onChanged?: () => void }) => {
      const bucket = serviceBucketOf(p.typeName);
      return bucket ? <m.MappedServicesPopup {...p} bucket={bucket} /> : null;
    },
  })));
const SupplierInfoPopup = lazyPage(() =>
  import('./AddVendorModal').then(m => ({ default: m.SupplierInfoPopup })));
const MappedProductsServicesPopup = preloadable(() =>
  import('./AddVendorModal').then(m => ({ default: m.MappedProductsServicesPopup })));
/** Supplier Types mapped to SERVICES, not products (./serviceMapping, shared with the form). */
const SupplierScopeGate = preloadable(() => import('./SupplierScopeGate'));
const SupplierEvidenceVaultModal = lazyPage(() => import('./SupplierEvidenceVaultModal'));
const ImportBulkSuppliers = preloadable(() => import('./ImportBulkSuppliers'));

const warmVendorWizard = () => { SupplierScopeGate.preload(); AddVendorModal.preload(); };
const warmImport = () => ImportBulkSuppliers.preload();

export type Vendor = {
  id: number;
  code: string;
  companyName: string;
  legalName: string;
  type: string;
  state: string;
  stateCode?: string | null;
  city: string;
  contactName: string;
  designation: string;
  phone: string;
  email: string;
  status: 'Active' | 'Inactive';
  opportunityCount: number;
  segment?: string;
  segments?: string[];
  segmentItems?: { id?: number; name: string; code?: string | null; reg?: string | null }[];
  risk?: string;
  compliance?: string;
  category?: string;
  mappedProducts: number;
  mappedServices: number;
  website?: string;
  address?: string;
  country?: string;
  pincode?: string;
  contacts: SupplierContact[];
  /** dd/mm/yyyy the supplier was created, under its code in the list. */
  createdOn?: string;
};

export type SupplierFacets = {
  grand_total: number;
  /** Rows each Domestic / International tab would list (before the scope). */
  scope?: { domestic: number; international: number };
  category: { star: number; general: number; high_risk: number; blacklisted: number };
  compliance: { compliant: number; non_compliant: number };
  /** Rows per supplier-type tab (backend pending: the tabs show 0 until counts arrive). */
  kind?: { all: number; material: number; logistics: number; services: number };
};

/** GET /vendors: one page of rows with its total and the tab / filter counts. An older API sent a bare array. */
type VendorListPage = { data?: ApiVendor[]; total?: number; meta?: { total?: number }; facets?: SupplierFacets };
type VendorListBody = VendorListPage | ApiVendor[];

export type SupplierContact = {
  name: string;
  role: string;   // "Primary" for the primary address, else the designation
  phone: string;
  email: string;
  isPrimary: boolean;
};


type SupplierTab = 'all' | 'fresh' | 'recurring';

export type ApiVendor = {
  id: number;
  vendor_code: string | null;
  company_name: string;
  legal_name: string | null;
  status: string;
  created_at?: string | null;
  primary_email: string | null;
  vendor_type?: { id: number; name: string | null } | null;
  /* Every saved Supplier Type (multi-select); vendor_type is only the main one. */
  vendor_types_list?: { id: number; name: string | null; kind?: string | null }[] | null;
  segment?: { id: number; name: string | null; code?: string | null; regulatory_status?: string | null } | null;
  /* code (SEG-xxx) shows under the name once the list API sends it. */
  segments?: { id: number; name: string | null; code?: string | null; regulatory_status?: string | null }[] | null;
  risk_level?: { id: number; name: string | null } | null;
  compliance_behaviour?: { id: number; name: string | null } | null;
  compliance_status?: string | null;
  supplier_category?: string | null;
  product_mappings_count?: number | string | null;
  /* Active service mappings (VendorController::index withCount). */
  service_mappings_count?: number | string | null;
  /* May arrive as a number or a numeric string depending on the DB driver; coerced on map. */
  opportunity_count?: number | string | null;
  primary_address?: {
    city: string | null;
    /** Not in the list query yet (VendorController index); the Location ZIP shows "—" until it is. */
    pincode?: string | null;
    country_id: number | null;
    state_id: number | null;
    state_code: string | null;
    /* State name from primaryAddress.state; falls back to the code. */
    state?: { id: number; name: string | null } | null;
    country?: { id: number; name: string | null } | null;
    contact_name: string | null;
    email: string | null;
    contact_no: string | null;
  } | null;
  /* All address-contacts (primary + extras) for the "+N" badge / popup. */
  addresses?: Array<{
    is_primary?: boolean | number | null;
    contact_name: string | null;
    designation: string | null;
    contact_no: string | null;
    email: string | null;
  }> | null;
};

const GLOBE_ICO = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5" /><line x1="2.5" y1="12" x2="21.5" y2="12" /><path d="M12 2.5c2.6 2.6 4 6 4 9.5s-1.4 6.9-4 9.5c-2.6-2.6-4-6-4-9.5s1.4-6.9 4-9.5z" /></svg>;
const PIN_ICO = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>;

/* Country name -> ISO code from the countries master, loaded once: the list API sends names only. */
let countryIsoCache: Record<string, string> | null = null;
let countryIsoLoad: Promise<Record<string, string>> | null = null;
function loadCountryIso(): Promise<Record<string, string>> {
  if (countryIsoCache) return Promise.resolve(countryIsoCache);
  countryIsoLoad ??= api.get<unknown>('/master/countries', { params: { fields: 'id,name,iso_code' } })
    .then(r => {
      const body = r.data as { data?: unknown } | unknown[];
      const rows = (Array.isArray(body) ? body : Array.isArray((body as { data?: unknown }).data) ? (body as { data: unknown[] }).data : []) as { name?: string; iso_code?: string }[];
      countryIsoCache = Object.fromEntries(rows.filter(c => c.name && c.iso_code).map(c => [c.name!.trim().toLowerCase(), c.iso_code!.trim().toUpperCase()]));
      return countryIsoCache;
    })
    .catch(() => { countryIsoLoad = null; return {}; });
  return countryIsoLoad;
}



const svgProps = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
const IcoBuilding = <svg {...svgProps}><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="6" x2="9.01" y2="6" /><line x1="15" y1="6" x2="15.01" y2="6" /><line x1="9" y1="10" x2="9.01" y2="10" /><line x1="15" y1="10" x2="15.01" y2="10" /><line x1="9" y1="14" x2="9.01" y2="14" /><line x1="15" y1="14" x2="15.01" y2="14" /><path d="M10 22v-4h4v4" /></svg>;
const IcoPin = <svg {...svgProps}><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>;
const IcoPhone = <svg {...svgProps}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" /></svg>;
const IcoMail = <svg {...svgProps}><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22,6 12,13 2,6" /></svg>;

const IcoEdit = <svg {...svgProps}><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>;
const IcoTag = <svg {...svgProps}><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></svg>;
const IcoEye = <svg {...svgProps}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>;
const IcoShield = <svg {...svgProps}><path d="M12 2l8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z" /></svg>;

/** A real value, or nothing ('—' is the mapper's placeholder). */
const real = (v?: string | null) => (v && v !== '—' ? v : '');
/* mailto: on phones; Gmail compose on desktop, where mailto: usually has no handler. */
const IS_TOUCH_DEVICE = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
function MailLink({ email, max }: { email: string; max: number }) {
  const href = IS_TOUCH_DEVICE
    ? `mailto:${email}`
    : `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}`;
  return (
    <a href={href} target={IS_TOUCH_DEVICE ? undefined : '_blank'} rel="noopener noreferrer">
      <MkClip text={email} max={max} />
    </a>
  );
}
const isHighReg = (reg?: string | null) => (reg ?? '').trim().toLowerCase().startsWith('high');

/* The server derives Compliant / Non Compliant from the mandatory document set (SupplierCompliance). */
function complianceTone(status?: string): { label: string; tone: 'green' | 'red' } | null {
  const s = (status || '').trim();
  if (!s) return null;
  const no = s.toLowerCase().startsWith('non');
  return { label: s, tone: no ? 'red' : 'green' };
}

/* Filter picks are a draft: the list changes only on Show Results. */
const CAT_OPTS: Array<{ key: string; label: string }> = [
  { key: 'star',        label: 'Star Supplier' },
  { key: 'general',     label: 'General Supplier' },
  { key: 'high_risk',   label: 'High Risk Supplier' },
  { key: 'blacklisted', label: 'Blacklisted Supplier' },
];

const COMP_OPTS: Array<{ key: string; label: string; dot: string }> = [
  { key: 'compliant',     label: 'Compliant',     dot: '#10b981' },
  { key: 'non_compliant', label: 'Non Compliant', dot: '#ef4444' },
];

/* Filter fields and their /vendors params: OR within a field, AND across fields (server side). */
type FilterKey = 'cat' | 'comp' | 'type' | 'segment' | 'reg' | 'country' | 'state' | 'mapped' | 'since';
type SupplierFilters = Record<FilterKey, string[]>;
const FILTER_KEYS: FilterKey[] = ['cat', 'comp', 'type', 'segment', 'reg', 'country', 'state', 'mapped', 'since'];
const NO_FILTERS: SupplierFilters = { cat: [], comp: [], type: [], segment: [], reg: [], country: [], state: [], mapped: [], since: [] };
const FILTER_PARAM: Record<FilterKey, string> = {
  cat: 'categories', comp: 'compliance', type: 'type_ids', segment: 'segment_ids', reg: 'regulatory',
  country: 'country_ids', state: 'state_ids', mapped: 'mapped', since: 'since',
};
const filterParams = (f: SupplierFilters): Record<string, string> =>
  Object.fromEntries(FILTER_KEYS.filter(k => f[k].length).map(k => [FILTER_PARAM[k], f[k].join(',')]));
const countFilters = (f: SupplierFilters) => FILTER_KEYS.reduce((n, k) => n + f[k].length, 0);

const FILTER_LABEL: Record<Exclude<FilterKey, 'cat' | 'comp'>, string> = {
  type: 'Supplier Type', segment: 'Supplier Segment', reg: 'Regulatory Level', country: 'Country',
  state: 'State / Region', mapped: 'Mapped Products / Services', since: 'Supplier Since',
};
const REG_DOT: Record<string, string> = { high: '#ef4444', low: '#10b981' };
/* Fixed buckets, shown until GET /vendors/filter-options answers. */
const REG_OPTS = [{ key: 'high', label: 'High Regulatory' }, { key: 'low', label: 'Low Regulatory' }];
const MAPPED_OPTS = [
  { key: 'none', label: 'Not mapped' }, { key: '1-3', label: '1 – 3 mapped' },
  { key: '4-6', label: '4 – 6 mapped' }, { key: '7+', label: '7+ mapped' },
];
const SINCE_OPTS = [
  { key: '0-3', label: 'Last 3 months' }, { key: '3-6', label: '3 – 6 months' },
  { key: '6-12', label: '6 – 12 months' }, { key: '12+', label: 'Over 12 months' },
];

type FacetOpt = { key: string; label: string };
type SupplierFilterOptions = {
  total?: number;
  types?: { id: number; name: string; kind?: string | null }[];
  segments?: { id: number; code?: string | null; name: string; regulatory?: string | null }[];
  regulatory?: FacetOpt[]; categories?: FacetOpt[]; compliance?: FacetOpt[]; mapped?: FacetOpt[]; since?: FacetOpt[];
  countries?: { id: number; name: string }[];
  states?: { id: number; name: string; country_id?: number | null }[];
};

/* Supplier's fields for the kit's MasterFilterDrawer; options come from GET /vendors/filter-options. */
const FX = {
  star: <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />,
  alert: <><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>,
  xCircle: <><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></>,
  shieldAlert: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></>,
  grid: <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>,
  tag: <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />,
  layers: <><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></>,
  shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
  pin: <><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>,
  globe: <><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /></>,
  shieldCheck: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M9 12l2 2 4-4" /></>,
  checkCircle: <><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>,
  tagDot: <><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>,
  cal: <><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>,
};

function RefineSuppliers(props: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** The list's own params (search, scope, tab, type tab): the options are read inside them. */
  baseParams: Record<string, string>;
  /** Rows the current filters return: the N of "N of M suppliers match". */
  shown: number;
  /** Every supplier in the scope: the M. */
  total: number;
  /** The filters the LIST uses now (applied). */
  applied: SupplierFilters;
  scopeLabel: string;
  /** Show Results: hand the draft to the list. Resolves once the filtered list has loaded. */
  onApply: (f: SupplierFilters) => Promise<void> | void;
  /** How many suppliers a draft would return (count only; the list is not touched). */
  countFor: (f: SupplierFilters) => Promise<number>;
  /** The type tab: Supplier Type shows only where a tab holds more than one type (All, Service). */
  kindTab: SupplierKind;
}) {
  const { open, onOpenChange, applied, onApply, countFor, baseParams } = props;

  /* Options for the applied filters, read when the drawer opens (and again after Show Results). */
  const [opts, setOpts] = useState<SupplierFilterOptions | null>(null);
  const optsKey = JSON.stringify({ ...baseParams, ...filterParams(applied) });
  useEffect(() => {
    if (!open) return;
    let live = true;
    setOpts(null);
    api.get<{ data?: SupplierFilterOptions }>('/vendors/filter-options', { params: JSON.parse(optsKey) })
      .then(r => { if (live) setOpts(r.data?.data ?? {}); })
      .catch(() => { if (live) setOpts({}); });
    return () => { live = false; };
  }, [open, optsKey]);

  const showType = props.kindTab === 'all' || props.kindTab === 'services';
  const loading = open && !opts;
  /* The API's options when it has them, else the fixed buckets (labels stay ours). */
  const facetOptions = (list: FacetOpt[] | undefined, fixed: { key: string; label: string }[], dot?: Record<string, string>): MasterFilterOption[] =>
    fixed.map(o => ({ value: o.key, label: list?.find(x => x.key === o.key)?.label ?? o.label, dot: dot?.[o.key] }));

  const groups = useMemo<MasterFilterGroup[]>(() => {
    const o = opts ?? {};
    const field = (k: Exclude<FilterKey, 'cat' | 'comp'>, icon: ReactNode, options: MasterFilterOption[], x?: { wide?: boolean; noSearch?: boolean; menuMinWidth?: number }) => ({
      key: k, label: FILTER_LABEL[k], icon, options, wide: x?.wide, noSearch: x?.noSearch, menuMinWidth: x?.menuMinWidth, loading,
    });
    const types = (o.types ?? []).filter(t => props.kindTab !== 'services' || t.kind === 'services');
    const classification = [
      ...(showType ? [field('type', FX.tag, types.map(t => ({ value: String(t.id), label: t.name })))] : []),
      field('segment', FX.layers, (o.segments ?? []).map(g => ({
        value: String(g.id), label: g.name,
        seg: { code: g.code ?? undefined, reg: g.regulatory ? (isHighReg(g.regulatory) ? 'hi' as const : 'lo' as const) : undefined },
      })), { menuMinWidth: 380 }),
      field('reg', FX.shield, facetOptions(o.regulatory, REG_OPTS, REG_DOT), { noSearch: true }),
      /* The last field of an odd row spans the row. */
      { key: 'cat', label: 'Supplier Category', icon: FX.star, noSearch: true, wide: !showType, loading,
        options: CAT_OPTS.map(c => ({ value: c.key, label: c.label })) },
    ];
    return [
      { key: 'cls', title: 'Classification', sub: 'Type, segment, regulation and category', icon: FX.grid, fields: classification },
      { key: 'loc', title: 'Location', sub: 'Where the supplier is registered', icon: FX.pin, fields: [
        field('country', FX.globe, (o.countries ?? []).map(c => ({ value: String(c.id), label: c.name }))),
        field('state', FX.pin, (o.states ?? []).map(st => ({ value: String(st.id), label: st.name }))),
      ] },
      { key: 'ready', title: 'Compliance & Readiness', sub: 'Documents, mapping and onboarding', icon: FX.shieldCheck, fields: [
        { key: 'comp', label: 'Compliant Status', icon: FX.checkCircle, noSearch: true, loading,
          options: COMP_OPTS.map(c => ({ value: c.key, label: c.label, dot: c.dot })) },
        field('mapped', FX.tagDot, facetOptions(o.mapped, MAPPED_OPTS), { noSearch: true }),
        field('since', FX.cal, facetOptions(o.since, SINCE_OPTS), { wide: true, noSearch: true }),
      ] },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts, loading, props.kindTab, showType]);

  const quick: MasterQuickFilter[] = [
    { key: 'q-star', title: 'Star suppliers', sub: 'Top-rated, high-volume', icon: FX.star, field: 'cat', value: 'star' },
    { key: 'q-risk', title: 'High risk only', sub: 'Flagged for closer review', icon: FX.alert, field: 'cat', value: 'high_risk' },
    { key: 'q-nc', title: 'Non compliant', sub: 'KYC pending or failed', icon: FX.xCircle, field: 'comp', value: 'non_compliant' },
    { key: 'q-reg', title: 'High regulatory', sub: 'Deals in high-regulatory segments', icon: FX.shieldAlert, field: 'reg', value: 'high' },
  ];

  const toFilters = (draft: MasterFilterValue): SupplierFilters =>
    Object.fromEntries(FILTER_KEYS.map(k => [k, draft[k] ?? []])) as SupplierFilters;

  return (
    <>
      <MasterFilterButton count={countFilters(applied)} onClick={() => onOpenChange(true)} title="Filter suppliers" />
      <MasterFilterDrawer
        open={open}
        onClose={() => onOpenChange(false)}
        title="Filter Suppliers"
        scopeLabel={props.scopeLabel}
        total={props.total}
        applied={applied}
        resultCount={props.shown}
        onApply={draft => onApply(toFilters(draft))}
        countFor={draft => countFor(toFilters(draft))}
        quick={quick}
        groups={groups}
        emptyText="Pick options below, then click Show Results to apply them."
      />
    </>
  );
}

/** Supplier-type tabs: send kind to /vendors and read facets.kind counts. */
type SupplierKind = 'all' | 'material' | 'logistics' | 'services';
const KIND_ICON: Record<SupplierKind, ReactNode> = {
  all: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  material: <><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></>,
  logistics: <><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>,
  services: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />,
};
const EMPTY_COPY: Record<SupplierKind, { title: string; lead: string; tail: ReactNode }> = {
  all: { title: 'No suppliers set up yet', lead: 'Suppliers will appear here once they are onboarded.', tail: <> to create the first one.</> },
  material: { title: 'No Material/ Goods suppliers set up yet', lead: 'Goods suppliers will appear here once they are onboarded.', tail: <> and choose the <b>Material/ Goods</b> supplier type.</> },
  logistics: { title: 'No FFD/ Transporter suppliers set up yet', lead: 'Freight forwarders and transporters will appear here once they are onboarded.', tail: <> and choose the <b>FFD/ Transporter</b> supplier type.</> },
  services: { title: 'No Service suppliers set up yet', lead: 'Service providers will appear here once they are onboarded.', tail: <> and choose a <b>service</b> supplier type.</> },
};

const SUP_SVG = (size: number, w: number, children: ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
const USERS_PATH = <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></>;
const SUP_ICO = {
  users: SUP_SVG(17, 2.2, USERS_PATH),
  usersSm: SUP_SVG(13, 2.4, USERS_PATH),
  upload: SUP_SVG(14, 2.4, <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></>),
  download: SUP_SVG(14, 2.4, <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>),
  plus: SUP_SVG(13, 2.8, <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>),
  contacts: SUP_SVG(20, 2.2, <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  contactsSm: SUP_SVG(14, 2.2, <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
};
const SUP_STEPS = [
  { icon: SUP_SVG(11, 2.4, <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>), title: 'Create Supplier', desc: 'Create supplier profiles and business details.' },
  { icon: SUP_SVG(11, 2.4, <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>), title: 'KYC / Due Diligence', desc: 'Verify supplier compliance and authenticity.' },
  { icon: SUP_SVG(11, 2.4, <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></>), title: 'Trade & Compliance Documentation', desc: 'Manage licenses, certifications, and procurement documents.' },
  { icon: SUP_SVG(11, 2.4, <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>), title: 'Product Mapping', desc: 'Link suppliers with products, pricing, and procurement terms.' },
];

const SUPPLIER_KINDS: { key: SupplierKind; label: string }[] = [
  { key: 'all', label: 'All Suppliers' },
  { key: 'material', label: 'Material/ Goods Suppliers' },
  { key: 'logistics', label: 'FFD/ Transporter Suppliers' },
  { key: 'services', label: 'Service Suppliers' },
] as const;

type ScopeTab = 'domestic' | 'international';
const SCOPE_TABS: { key: ScopeTab; label: string; icon: ReactNode }[] = [
  { key: 'domestic', label: 'Domestic Supplier', icon: <><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></> },
  { key: 'international', label: 'International Supplier', icon: <><circle cx="12" cy="12" r="9.5" /><line x1="2.5" y1="12" x2="21.5" y2="12" /><path d="M12 2.5a14.5 14.5 0 0 1 0 19M12 2.5a14.5 14.5 0 0 0 0 19" /></> },
];
const OTHER_SCOPE: Record<ScopeTab, ScopeTab> = { domestic: 'international', international: 'domestic' };


/** "State, Country" for the supplier cell (either may be missing). */
const place = (v: Vendor) => [v.state !== '—' ? v.state : '', v.country ?? ''].filter(Boolean).join(', ');

/** What the Evidence Vault modal needs to know about a list row. */
const vaultTargetOf = (v: Vendor): SupplierVaultTarget => ({
  id: v.code,
  db_id: v.id,
  company: v.companyName,
  risk: v.risk,
  segment: v.segment,
  segments: v.segments,
  segmentItems: v.segmentItems,
  country: v.country,
  type: v.type,
  contact: v.contactName,
  contactCity: v.city,
  email: real(v.email) || undefined,
});

export default function Vendors() {
  useBodyClass('sup-list-on');
  const { user } = useAuth();
  const toast = useToast();

  const [vendors, setVendors] = useState<Vendor[]>([]);
  const tab: SupplierTab = 'all';

  /* Facet counts come from the server: the list is one page, so counting its rows would undercount. */
  const [filterOpen, setFilterOpen] = useState(false);
  const [filters, setFilters] = useState<SupplierFilters>(NO_FILTERS);
  const [facets,  setFacets]  = useState<SupplierFacets | null>(null);
  const filterQuery = useMemo(() => filterParams(filters), [filters]);
  const filterKey = JSON.stringify(filterQuery);
  const activeFilters = countFilters(filters);
  /* Domestic = country India, else international (same rule the form derives GST from). */
  const [scopeTab, setScopeTab] = useState<ScopeTab>('domestic');
  /* The filters cover both tabs: with filters on, each tab's badge is its filtered count. */
  const [filteredScope, setFilteredScope] = useState<Record<ScopeTab, number> | null>(null);
  /* Set by Show Results: if the open tab comes back empty and the other has matches, go there. */
  const jumpToMatchesRef = useRef(false);
  const needsIso = scopeTab === 'international';
  const [isoMap, setIsoMap] = useState<Record<string, string>>(() => countryIsoCache ?? {});
  useEffect(() => {
    if (!needsIso) return;
    let live = true;
    loadCountryIso().then(m => { if (live) setIsoMap(m); });
    return () => { live = false; };
  }, [needsIso]);
  const isoOf = (name?: string) => (name ? isoMap[name.trim().toLowerCase()] : undefined);
  const [kindTab, setKindTab] = useState<SupplierKind>('all');
  const [kindCounts, setKindCounts] = useState<Record<SupplierKind, number> | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const closeImport = useCallback(() => setImportOpen(false), []);
  /* Scope is asked before the Add form opens: it limits Country and the GST block. Edits skip it. */
  const [scopeGateOpen, setScopeGateOpen] = useState(false);
  const [addScope, setAddScope] = useState<SupplierScope | null>(null);
  /* Edit vs Add share the modal; null opens a blank Add form. */
  const [editingId, setEditingId] = useState<number | null>(null);
  /* Opens the wizard directly on this step (e.g. Map Products). */
  const [editingStep, setEditingStep] = useState<1 | 2 | 3 | null>(null);
  /* Deep-link: /suppliers?edit=<id> opens that supplier's edit wizard once (used by Bulk Sourcing). */
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  /* From ?return=<path>; used only after a real save, cleared on cancel. */
  const returnToRef = useRef<string | null>(null);
  useEffect(() => {
    const editParam = searchParams.get('edit');
    if (!editParam) return;
    const id = Number(editParam);
    const ret = searchParams.get('return');
    const returnPath = ret && ret.startsWith('/') ? ret : null;
    // Strip the params up-front so a refresh / back never reopens this.
    const next = new URLSearchParams(searchParams);
    next.delete('edit');
    next.delete('return');
    setSearchParams(next, { replace: true });

    if (!Number.isFinite(id) || id <= 0) return;
    // Check the supplier is visible in this branch first: a sibling-branch or deleted vendor 404s.
    let cancelled = false;
    prefetchVendorDetail(id)
      .then(() => {
        if (cancelled) return;
        returnToRef.current = returnPath;
        setEditingId(id);
        setEditingStep(null);
        setAddOpen(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const e = err as { response?: { status?: number; data?: { message?: string } } };
        const msg = e?.response?.status === 404
          ? 'This supplier isn’t available to edit from here — it may belong to another branch or has been removed from the Supplier master.'
          : (e?.response?.data?.message || 'Could not open this supplier for editing.');
        toast.error('Supplier not available', msg);
        if (returnPath) navigate(returnPath);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [vaultTarget, setVaultTarget] = useState<SupplierVaultTarget | null>(null);
  const [contactsTarget, setContactsTarget] = useState<Vendor | null>(null);
  /* The supplier open in the Supplier View drawer (eye icon). */
  const [viewTarget, setViewTarget] = useState<Vendor | null>(null);
  /* When set, the Mapped Products popup lists (and maps) this supplier's products. */
  const [mappedTarget, setMappedTarget] = useState<Vendor | null>(null);
  /* Service counts per supplier come from one call (services with their suppliers): the vendor list has none. */
  const [servicesTarget, setServicesTarget] = useState<Vendor | null>(null);
  /* A goods + service supplier's popup: both cards in one Map popup. */
  const [bothTarget, setBothTarget] = useState<Vendor | null>(null);
  /* Count and Map open the same popup: services, products, or both, by supplier type. */
  const openMapped = (v: Vendor) => {
    const books = mapBooksOf(v.type);
    if (books.goods && books.bucket) setBothTarget(v);
    else if (books.bucket) setServicesTarget(v);
    else setMappedTarget(v);
  };
  /* The Supplier Types / Segments popup a "+N" opens. */
  const [infoPop, setInfoPop] = useState<{ kind: 'type' | 'seg'; v: Vendor } | null>(null);

  useEffect(() => {
    const anyOpen = contactsTarget !== null;
    if (!anyOpen) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [contactsTarget]);

  const [loading, setLoading] = useState(true);
  const [refetching, setRefetching] = useState(false);
  /** Apply Filters waits on this: resolved when the list request for the new filters finishes. */
  const applyWaitRef = useRef<{ resolve: () => void; token: number | null } | null>(null);
  const [swapping, setSwapping] = useState(false);
  const bootedRef = useRef(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const reqRef = useRef(0);
  /* The search box hands over the trimmed search once typing pauses (at once when cleared). */
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [rpp, setRpp] = useState(10);

  const apiToVendor = (row: ApiVendor): Vendor => {
    const addrs = Array.isArray(row.addresses) ? row.addresses : [];
    const contacts: SupplierContact[] = addrs
      .filter(a => (a.contact_name ?? '').trim())
      .map(a => {
        const isPrimary = a.is_primary === true || a.is_primary === 1;
        return {
          name:  (a.contact_name ?? '').trim(),
          role:  isPrimary ? 'Primary' : ((a.designation ?? '').trim() || 'Contact'),
          phone: (a.contact_no ?? '').trim(),
          email: (a.email ?? '').trim(),
          isPrimary,
        };
      })
      .sort((x, y) => Number(y.isPrimary) - Number(x.isPrimary));
    return {
      id:          row.id,
      code:        row.vendor_code ?? `S-${String(row.id).padStart(3, '0')}`,
      companyName: row.company_name ?? 'Untitled Supplier',
      legalName:   row.legal_name ?? row.company_name ?? '—',
      type:        (row.vendor_types_list ?? []).map(t => t.name).filter(Boolean).join(', ') || row.vendor_type?.name || 'Pending',
      state:       row.primary_address?.state?.name
                     || row.primary_address?.state_code
                     || '—',
      stateCode:   row.primary_address?.state_code || null,
      city:        row.primary_address?.city ?? '—',
      pincode:     row.primary_address?.pincode ?? undefined,
      country:     row.primary_address?.country?.name ?? undefined,
      contactName: contacts[0]?.name || row.primary_address?.contact_name || '—',
      designation: '—',
      phone:       row.primary_address?.contact_no ?? '—',
      email:       row.primary_address?.email ?? row.primary_email ?? '—',
      status:      row.status === 'active' ? 'Active' : 'Inactive',
      createdOn:   row.created_at ? row.created_at.slice(0, 10).split('-').reverse().join('/') : undefined,
      opportunityCount: Number(row.opportunity_count ?? 0) || 0,
      segment:     row.segment?.name ? segmentLabel(row.segment.name, row.segment.regulatory_status) : undefined,
      segmentItems: (() => {
        const arr = (row.segments ?? []).filter(s => s.name).map(s => ({ id: s.id, name: String(s.name), code: s.code, reg: s.regulatory_status }));
        return arr.length ? arr : (row.segment?.name ? [{ id: row.segment.id, name: row.segment.name, code: row.segment.code, reg: row.segment.regulatory_status }] : []);
      })(),
      segments:    (() => {
        const arr = (row.segments ?? []).filter(s => s.name).map(s => segmentLabel(s.name, s.regulatory_status));
        return arr.length ? arr : (row.segment?.name ? [segmentLabel(row.segment.name, row.segment.regulatory_status)] : []);
      })(),
      risk:        row.risk_level?.name ?? undefined,
      compliance:  row.compliance_status ?? undefined,
      category:    row.supplier_category ?? undefined,
      mappedProducts: Number(row.product_mappings_count ?? 0) || 0,
      mappedServices: Number(row.service_mappings_count ?? 0) || 0,
      contacts,
    };
  };

  /* List params without filters: the drawer counts its options inside them. */
  const listParams = useMemo<Record<string, string>>(() => ({
    ...(debouncedSearch ? { q: debouncedSearch } : {}),
    scope: scopeTab,
    tab,
    ...(kindTab !== 'all' ? { kind: kindTab } : {}),
  }), [debouncedSearch, scopeTab, tab, kindTab]);
  /* The drawer works on both tabs: no scope, so its options and counts cover India and abroad. */
  const drawerParams = useMemo(() => {
    const { scope: _scope, ...rest } = listParams;
    return rest;
  }, [listParams]);
  /* Export: the server builds the Excel of every matching supplier, not just this page. */
  const [exporting, setExporting] = useState(false);
  const exportList = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await api.get<Blob>('/vendors/export', { responseType: 'blob', params: { ...listParams, ...filterQuery, format: 'xlsx' } });
      const cd = String(res.headers?.['content-disposition'] ?? '');
      const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
      const name = m ? decodeURIComponent(m[1]) : `Suppliers_${new Date().toISOString().slice(0, 10)}.xlsx`;
      saveBlob(res.data, name);
      toast.success('Export ready', `${name} has been downloaded.`);
    } catch {
      toast.error('Export failed', 'Could not export the suppliers. Please try again.');
    } finally {
      setExporting(false);
    }
  };
  const countSuppliersFor = useCallback(async (f: SupplierFilters) => {
    const params = { ...drawerParams, ...filterParams(f), page: 1, per_page: 1 };
    const raw = (await api.get<VendorListBody>('/vendors', { params })).data ?? {};
    const b: VendorListPage = Array.isArray(raw) ? { total: raw.length } : raw;
    return Number(b.total ?? b.meta?.total ?? 0) || 0;
  }, [drawerParams]);

  /* One request per view: the page of rows plus every count (facets.kind for the type tabs). */
  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) {
      if (bootedRef.current) setRefetching(true);
      else                   setLoading(true);
    }
    const token = ++reqRef.current;
    // An Apply Filters waiting for its list follows the newest request (a page reset can start a second).
    if (applyWaitRef.current) applyWaitRef.current.token = token;
    const base = { ...listParams, ...filterQuery };
    const other = OTHER_SCOPE[scopeTab];
    const filtered = Object.keys(filterQuery).length > 0;
    let jumped = false;
    try {
      const params = { ...base, page, per_page: rpp };
      /* With filters on, the other tab's matches are counted alongside (one row, count only). */
      const [raw, otherRaw] = await Promise.all([
        api.get<VendorListBody>('/vendors', { params }).then(r => r.data ?? {}),
        filtered ? api.get<VendorListBody>('/vendors', { params: { ...base, scope: other, page: 1, per_page: 1 } }).then(r => r.data ?? {}) : null,
      ]);
      if (token !== reqRef.current) return;
      const body: VendorListPage = Array.isArray(raw) ? { data: raw } : raw;
      const rows: Vendor[] = (body.data ?? []).map(apiToVendor);
      const here = Number(body.total ?? rows.length) || 0;
      let there = 0;
      if (otherRaw) {
        const ob: VendorListPage = Array.isArray(otherRaw) ? { total: otherRaw.length } : otherRaw;
        there = Number(ob.total ?? ob.meta?.total ?? 0) || 0;
      }
      setFilteredScope(otherRaw ? { [scopeTab]: here, [other]: there } as Record<ScopeTab, number> : null);
      const jump = jumpToMatchesRef.current;
      jumpToMatchesRef.current = false;
      if (jump && here === 0 && there > 0) {
        // Show Results found matches only on the other tab: open it (its own request follows,
        // and the waiting Show Results resolves with that one).
        if (applyWaitRef.current) applyWaitRef.current.token = null;
        setKindCounts(null);
        setScopeTab(other);
        setPage(1);
        jumped = true;
        return;
      }
      setVendors(rows);
      setTotal(here);
      setFacets(body.facets ?? null);
      if (body.facets?.kind) setKindCounts(body.facets.kind);
    } catch {
      if (token !== reqRef.current) return;
      toast.error('Load failed', 'Could not load suppliers');
    } finally {
      // After a jump the loader stays up for the other tab's request.
      if (token === reqRef.current && !jumped) {
        bootedRef.current = true;
        setLoading(false);
        setRefetching(false);
        setSwapping(false);
      }
      if (applyWaitRef.current?.token === token) { const done = applyWaitRef.current.resolve; applyWaitRef.current = null; done(); }
    }
  }, [page, rpp, listParams, filterQuery, scopeTab]);
  /* Every supplier on both tabs (before filters): the drawer's "of M". */
  const bothSides = facets?.scope ? facets.scope.domestic + facets.scope.international : 0;
  const allowed = user?.user_type === 'branch_user' || user?.user_type === 'employee';

  /* Type-tab counts belong to their scope: show 0 until the new scope's counts arrive. */
  const switchScope = (next: ScopeTab) => {
    if (next === scopeTab) return;
    setKindCounts(null);
    setTotal(0);
    setScopeTab(next);
    setPage(1);   // same render as the scope: one request for page 1, not a stale page first
  };
  useEffect(() => { void refresh(); }, [refresh]);
  /* A changed tab, search, scope, type or filter starts at page 1 in the same render,
     so one list request goes out instead of the old page's first. */
  const pageResetKey = JSON.stringify([tab, debouncedSearch, scopeTab, kindTab, filterKey]);
  const [lastResetKey, setLastResetKey] = useState(pageResetKey);
  if (lastResetKey !== pageResetKey) { setLastResetKey(pageResetKey); setPage(1); }

  /* Any write the Add / Edit wizard sends (a step, a contact, a bank row, an upload, a quick-add):
     closing it reloads the list only then. */
  const wizardWroteRef = useWritesWhileOpen(addOpen);

  /* Last rendered table height, so the swap shimmer keeps it and the page does not jump. */
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const wrapHRef = useRef<number | null>(null);
  useEffect(() => {
    if (!bootedRef.current) return;
    if (wrapRef.current && wrapRef.current.querySelector('.wl-pg')) wrapHRef.current = wrapRef.current.offsetHeight;
    setSwapping(true);
  }, [scopeTab, kindTab, filterKey, debouncedSearch, page, tab, rpp]);

  useEffect(() => {
    /* After the list has shown, so the preload never competes with the list request. */
    if (!allowed || loading) return;

    const preloadVendorBundle = async () => {
      if (readVendorMasterBundle()) return;

      try {
        const res = await api.get('/vendors/master-bundle');
        writeVendorMasterBundle(res.data);
      } catch {
        // Silent preload failure — AddVendorModal will fetch normally if needed.
      }
    };

    const w = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    let idleId: number | null = null;
    let timerId: number | null = null;

    if (typeof w.requestIdleCallback === 'function') {
      idleId = w.requestIdleCallback(() => void preloadVendorBundle());
    } else {
      timerId = window.setTimeout(() => void preloadVendorBundle(), 500);
    }

    return () => {
      if (idleId !== null && typeof w.cancelIdleCallback === 'function') {
        w.cancelIdleCallback(idleId);
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [allowed, loading]);

  /* Prefetch the Add / Edit form and scope gate when idle so the first open is instant. */
  useEffect(() => {
    if (!allowed || loading) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const warm = () => {
      [SupplierScopeGate, AddVendorModal, SupplierViewModal, MappedProductsViewPopup, MappedServicesViewPopup,
        MappedProductsServicesPopup, ImportBulkSuppliers].forEach(p => p.preload());
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warm, { timeout: 2000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(warm, 600);
    return () => window.clearTimeout(t);
  }, [allowed, loading]);


  const pages = Math.max(1, Math.ceil(total / rpp));
  const curPage = Math.min(page, pages);
  const start = (curPage - 1) * rpp;   // Sr No offset for the rows on this page
  const pageRows = vendors;

  const handleSave = () => {
    setAddOpen(false);
    setEditingId(null);
    setEditingStep(null);
    void refresh({ silent: true });
    const ret = returnToRef.current;
    returnToRef.current = null;
    if (ret) navigate(ret);
  };

  if (!allowed) {
    return (
      <Row>
        <Col xs={12}>
          <Card>
            <CardBody className="text-center py-5">
              <i className="ri-shield-keyhole-line text-danger" style={{ fontSize: 42 }} />
              <h5 className="mt-3 mb-1">Branch / Employee only</h5>
              <p className="text-muted mb-0">The Suppliers module is available only to branch users and employees.</p>
            </CardBody>
          </Card>
        </Col>
      </Row>
    );
  }

  const openAdd = () => { setEditingId(null); setEditingStep(null); setAddScope(null); setScopeGateOpen(true); };

  /* Master Kit cells, except the type pill and category chip, which keep the Supplier's own colours. */
  /* International: Location carries state + ZIP, so it takes width from Segment / Category (short centred chips). */
  const intl = scopeTab === 'international';
  const columns: MasterColumn<Vendor>[] = [
    { key: 'sr', label: 'Sr. No', width: 58, render: (_v, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Supplier Code', width: 100, render: v => <MkCode code={v.code} date={v.createdOn} dateTitle="Supplier created on" /> },
    {
      key: 'name', label: 'Supplier', width: 225, align: 'left', indent: true,
      render: v => {
        const types = supplierTypesOf(v.type);
        return (
          <MkEntity icon={IcoBuilding} title={v.companyName} maxChars={22}>
            {types[0] && types[0] !== 'Pending' && (
              <span className="sup-types">
                <span className={`sup-type sup-type--${typeTone(types[0])}`}><i />{types[0]}</span>
                {types.length > 1 && (
                  <MkBadge title={`View all ${types.length} supplier types`} onClick={() => setInfoPop({ kind: 'type', v })}>+{types.length - 1}</MkBadge>
                )}
              </span>
            )}
            {place(v) && <MkLine teal icon={IcoPin}><MkClip text={place(v)} max={22} /></MkLine>}
          </MkEntity>
        );
      },
    },
    {
      key: 'seg', label: 'Supplier Segment', width: intl ? 140 : 170,
      render: v => {
        const seg = v.segmentItems?.[0];
        if (!seg) return <MkDash />;
        const more = (v.segmentItems?.length ?? 0) - 1;
        return (
          <MkStack>
            <MkTag title={seg.name}>{seg.name}</MkTag>
            {seg.code && <MkId>{seg.code}</MkId>}
            {seg.reg && <MkBadge tone={isHighReg(seg.reg) ? 'crimson' : 'green'} dot>{isHighReg(seg.reg) ? 'High' : 'Low'} Regulatory</MkBadge>}
            {more > 0 && <MkBadge title={`View all ${more + 1} supplier segments`} onClick={() => setInfoPop({ kind: 'seg', v })}>+{more} more</MkBadge>}
          </MkStack>
        );
      },
    },
    {
      key: 'cat', label: 'Supplier Category', width: intl ? 150 : 185,
      render: v => (supplierCategory(v.category)
        ? <CategoryChip category={v.category} />
        : <Tooltip label="No category set on this supplier yet"><span><MkDash /></span></Tooltip>),
    },
    {
      key: 'comp', label: 'Compliant Status', width: 130,
      render: v => {
        const c = complianceTone(v.compliance);
        return c
          ? <MkPill tone={c.tone} dot>{c.label}</MkPill>
          : <Tooltip label="No compliance behaviour set on this supplier yet"><span><MkDash /></span></Tooltip>;
      },
    },
    {
      key: 'loc', label: 'Location', width: intl ? 225 : 160, align: 'left',
      render: v => {
        const hasState = real(v.state) !== '';
        /* International: globe, country + ISO badge, state / ZIP. Domestic: state, India + GST state code. */
        return intl ? (
          <MkPlace icon={GLOBE_ICO} title={v.country || '—'} maxChars={12}
            extra={isoOf(v.country) ? <MkBadge title="Country code">{isoOf(v.country)}</MkBadge> : undefined}>
            <MkLine icon={PIN_ICO}>
              {hasState ? <MkClip text={v.state} max={18} /> : real(v.city) ? <MkClip text={v.city} max={18} /> : '—'}
              <MkLineSep /><em>ZIP</em>{real(v.pincode) ? <MkClip text={v.pincode as string} max={12} /> : '—'}
            </MkLine>
          </MkPlace>
        ) : (
          <MkLoc place={hasState ? v.state : '—'} region={v.country || 'India'} maxChars={12}
            sub={v.stateCode ? `GST ${v.stateCode}` : undefined} none="No GST state code" />
        );
      },
    },
    {
      key: 'contact', label: 'Contact Person', width: 165, align: 'left',
      render: v => (real(v.contactName) ? (
        <MkPerson title={v.contactName} maxChars={20}
          extra={v.contacts.length > 1 ? <MkBadge tone="teal" title={`View all ${v.contacts.length} contacts`} onClick={() => setContactsTarget(v)}>+{v.contacts.length - 1}</MkBadge> : undefined}>
          {real(v.phone) && <MkLine icon={IcoPhone}>{v.phone}</MkLine>}
          {real(v.email) && <MkLine icon={IcoMail}><MailLink email={v.email} max={20} /></MkLine>}
        </MkPerson>
      ) : <MkDash />),
    },
    {
      key: 'mapped', label: 'Mapped Products / Services', width: 185,
      render: v => {
        /* A service-provider supplier counts and opens its SERVICES; every other type keeps its products. */
        const books = mapBooksOf(v.type);
        const n = (books.goods ? v.mappedProducts : 0) + (books.bucket ? v.mappedServices : 0);
        const what = books.goods && books.bucket ? 'products and services' : books.bucket ? 'services' : 'products';
        /* Zero opens the same popup too: its empty state offers Map Product / Map Service. */
        return <MkCount value={n} label={n > 0 ? `View mapped ${what}` : `No ${what} mapped yet — click to map`} onClick={() => openMapped(v)} />;
      },
    },
    {
      key: 'act', label: 'Action', width: 290,
      render: v => (
        <MkActions>
          <MkAction icon={IcoEdit} label="Edit Supplier" onClick={() => { void prefetchVendorDetail(v.id); setEditingId(v.id); setEditingStep(null); setAddOpen(true); }} />
          <MkAction soft icon={IcoTag} label="Map Product / Service" onClick={() => openMapped(v)} />
          <MkAction soft icon={IcoEye} label="View Supplier Details" onClick={() => setViewTarget(v)} />
          <MkAction showLabel icon={IcoShield} label="Evidence Vault" onClick={() => setVaultTarget(vaultTargetOf(v))} />
        </MkActions>
      ),
    },
  ];

  return (
    <>
      <MasterPage className="smc-root sup-list sup-fig" busy={exporting}>
        <MasterHeader
          icon={SUP_ICO.users}
          title="Supplier Management"
          subtitle="Manage supplier onboarding, compliance verification, and product mapping for procurement readiness."
          actions={<>
            <MasterHeaderButton ghost onPointerEnter={warmImport} onFocus={warmImport} onClick={() => setImportOpen(true)}>{SUP_ICO.upload}Import Bulk Suppliers</MasterHeaderButton>
            <Tooltip label={total ? `Download the ${total} supplier${total === 1 ? '' : 's'} in this list as Excel` : 'No suppliers to export'}>
              <MasterHeaderButton onClick={exportList} disabled={exporting || !total} aria-busy={exporting || undefined}>
                {exporting ? <MkSpin /> : SUP_ICO.download}
                {exporting ? 'Exporting…' : 'Export All Suppliers'}
              </MasterHeaderButton>
            </Tooltip>
            <MasterHeaderButton onPointerEnter={warmVendorWizard} onFocus={warmVendorWizard} onClick={openAdd}>{SUP_ICO.plus}Add Supplier</MasterHeaderButton>
          </>}
          brief={{
            label: 'Supplier Management',
            subtitle: 'Creating suppliers, verifying compliance, and mapping products for procurement.',
            icon: SUP_ICO.usersSm,
            steps: SUP_STEPS,
          }}
        />

        <MasterPanel>
          <MasterToolbar
            tabs={(
              <MasterTabs<ScopeTab>
                ariaLabel="Supplier scope"
                value={scopeTab}
                onChange={switchScope}
                tabs={SCOPE_TABS.map(t => ({ key: t.key, label: t.label, icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">{t.icon}</svg>,
                  count: filteredScope?.[t.key] ?? facets?.scope?.[t.key] ?? 0 }))}
              />
            )}
          >
            <RefineSuppliers
              open={filterOpen}
              onOpenChange={setFilterOpen}
              baseParams={drawerParams}
              kindTab={kindTab}
              shown={filteredScope ? filteredScope.domestic + filteredScope.international : bothSides}
              total={bothSides}
              applied={filters}
              onApply={f => new Promise<void>(resolve => {
                // Nothing changed: nothing to load.
                if (JSON.stringify(filterParams(f)) === filterKey) { resolve(); return; }
                applyWaitRef.current = { resolve, token: null };
                jumpToMatchesRef.current = true;
                setFilters(f);
                // Never leave the modal stuck if the request does not come back.
                window.setTimeout(() => { if (applyWaitRef.current?.resolve === resolve) { applyWaitRef.current = null; resolve(); } }, 15000);
              })}
              countFor={countSuppliersFor}
              scopeLabel="Domestic + International Suppliers"
            />
            <MasterSearch
              name="supplier-list-search"
              value={debouncedSearch}
              onSearch={setDebouncedSearch}
              placeholder="Search by supplier code, name, type, state, country, contact, phone or email…"
            />
          </MasterToolbar>

          <MasterSubTabs<SupplierKind>
            list
            ariaLabel="Supplier type"
            value={kindTab}
            onChange={k => { setKindTab(k); setPage(1); }}
            tabs={SUPPLIER_KINDS.map(k => ({
              key: k.key, label: k.label,
              icon: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{KIND_ICON[k.key]}</svg>,
              /* 0 until the counts arrive (never a dash). */
              count: kindCounts?.[k.key] ?? (k.key === 'all' && kindTab === 'all' ? total : 0),
            }))}
          />

          <MasterScrollArea scrollRef={wrapRef}>
            {loading || swapping ? (
              /* Held to the list's own height while a tab / filter / page swaps, so the page does not jump. */
              <div key="swap-shimmer" style={wrapHRef.current ? { height: wrapHRef.current, overflow: 'hidden' } : undefined}>
                <ShimmerTable rows={Math.min(rpp, 12)} cols={11} />
              </div>
            ) : (
              pageRows.length === 0 ? (
                <MasterListEmpty icon={<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{KIND_ICON[kindTab]}</svg>}
                  title={debouncedSearch || activeFilters ? 'No suppliers match' : EMPTY_COPY[kindTab].title}>
                  {debouncedSearch || activeFilters
                    ? <>Try another name, code, contact or place, or clear the search and filters.</>
                    : <>{EMPTY_COPY[kindTab].lead} Use <b>Add Supplier</b>{EMPTY_COPY[kindTab].tail}</>}
                </MasterListEmpty>
              ) : (
                <div>
                  <MasterTable columns={columns} rows={pageRows} rowKey={v => v.id} refetching={refetching} empty="" />
                </div>
              )
            )}
          </MasterScrollArea>
          {/* Pinned under the rows: only the rows scroll, the pager stays at the bottom of the screen. */}
          <TableFooter unit={total === 1 ? 'supplier' : 'suppliers'} total={total} page={curPage} pageSize={rpp} onPage={setPage} onPageSize={n => { setRpp(n); setPage(1); }}
            refetching={refetching} loading={loading && total === 0} />
        </MasterPanel>
      </MasterPage>

      {scopeGateOpen && (
        <Suspense fallback={null}>
        <SupplierScopeGate
          detailed
          noOutsideClose
          onClose={() => setScopeGateOpen(false)}
          onChoose={scope => { setAddScope(scope); setScopeGateOpen(false); setAddOpen(true); }}
        />
        </Suspense>
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ImportBulkSuppliers initialScope={scopeTab} onClose={closeImport} onImported={() => { void refresh(); }} />
        </Suspense>
      )}

      {addOpen && (
        <Suspense fallback={null}>
        <AddVendorModal
          vendorId={editingId}
          vendorCodeHint={editingId ? (vendors.find(x => x.id === editingId)?.code ?? null) : null}
          mappedServicesHint={editingId ? vendors.find(x => x.id === editingId)?.mappedServices : undefined}
          initialStep={editingStep ?? undefined}
          scope={addScope ?? undefined}
          onClose={() => { setAddOpen(false); setEditingId(null); setEditingStep(null); setAddScope(null); returnToRef.current = null; if (wizardWroteRef.current) void refresh({ silent: true }); }}
          onSubmit={handleSave}
        />
        </Suspense>
      )}

      {infoPop && (() => {
        const { kind, v } = infoPop;

        const rows = kind === 'type'
          ? supplierTypeRows(supplierTypesOf(v.type))
          : supplierSegmentRows(v.segmentItems ?? []);
        const what = kind === 'type' ? 'type' : 'segment';
        return (
          <Suspense fallback={null}>
            <SupplierInfoPopup
              title={`Supplier ${kind === 'type' ? 'Types' : 'Segments'} · ${v.code}`}
              sub={`${v.companyName} — ${rows.length} ${what}${rows.length === 1 ? '' : 's'} mapped`}
              icon={kind === 'type' ? 'tag' : 'layers'}
              cardTitle={kind === 'type' ? 'Mapped Supplier Types' : 'Mapped Segments'}
              head={kind === 'type' ? ['Sr. No', 'Supplier Type', 'Type Group'] : ['Sr. No', 'Segment ID', 'Segment Name', 'Regulatory Type']}
              alignLeft
              rows={rows}
              onClose={() => setInfoPop(null)}
            />
          </Suspense>
        );
      })()}

      {contactsTarget && (
        <MasterPopup size="narrow" width={820} icon={SUP_ICO.contacts} title={`Contact Persons · ${contactsTarget.code}`}
          sub={`${contactsTarget.companyName} — ${contactsTarget.contacts.length} contact${contactsTarget.contacts.length === 1 ? '' : 's'}`}
          onClose={() => setContactsTarget(null)}
          footerStart={<MasterPopupNote>Read-only · edit from Edit Supplier</MasterPopupNote>}
          footer={<MasterPopupButton primary onClick={() => setContactsTarget(null)}>Close</MasterPopupButton>}>
          <MasterPopupCard icon={SUP_ICO.contactsSm} title="Contact Persons" count={contactsTarget.contacts.length}>
            <MasterPopupTable alignLeft maxRows={5}
              head={['Sr. No', 'Contact Person', 'Role', 'Contact Details']}
              rows={contactsTarget.contacts.map((c, i) => [
                <MkSr key="sr" n={i + 1} />,
                <MkTwoLine key="n" title={c.name ? <MkClip text={c.name} max={20} /> : '—'} />,
                c.role ? <MkPill key="r" tone={c.isPrimary ? 'teal' : 'grey'} dot={c.isPrimary}><MkClip text={c.role} max={18} /></MkPill> : <MkDash key="r" />,
                <MkStack key="cd">
                  {c.phone ? <MkLine strong icon={IcoPhone}>{c.phone}</MkLine> : null}
                  {c.email ? <MkLine strong icon={IcoMail}><MailLink email={c.email} max={20} /></MkLine> : null}
                  {!c.phone && !c.email && <MkDash />}
                </MkStack>,
              ])} />
          </MasterPopupCard>
        </MasterPopup>
      )}

      {mappedTarget && (
        <Suspense fallback={null}>
        <MappedProductsViewPopup
          vendorId={mappedTarget.id}
          code={mappedTarget.code}
          name={mappedTarget.companyName}
          segments={mappedTarget.segments}
          onClose={() => setMappedTarget(null)}
          onChanged={() => void refresh({ silent: true })}
        />
        </Suspense>
      )}
      {servicesTarget && (
        <Suspense fallback={null}>
          <MappedServicesViewPopup
            vendorId={servicesTarget.id}
            code={servicesTarget.code}
            name={servicesTarget.companyName}
            typeName={mapBooksOf(servicesTarget.type).serviceType ?? servicesTarget.type}
            international={!!servicesTarget.country && servicesTarget.country.trim().toLowerCase() !== 'india'}
            onClose={() => setServicesTarget(null)}
            onChanged={() => { void refresh({ silent: true }); }}
          />
        </Suspense>
      )}
      {bothTarget && (() => {
        const bucket = mapBooksOf(bothTarget.type).bucket;
        return bucket && (
          <Suspense fallback={null}>
            <MappedProductsServicesPopup
              vendorId={bothTarget.id}
              code={bothTarget.code}
              name={bothTarget.companyName}
              segments={bothTarget.segments}
              bucket={bucket}
              international={!!bothTarget.country && bothTarget.country.trim().toLowerCase() !== 'india'}
              onClose={() => setBothTarget(null)}
              onChanged={() => { void refresh({ silent: true }); }}
            />
          </Suspense>
        );
      })()}
      {vaultTarget && (
        <Suspense fallback={null}>
          <SupplierEvidenceVaultModal
            open
            supplier={vaultTarget}
            /* Re-read the list on close: vault uploads change the supplier's Compliant status. */
            onClose={() => { setVaultTarget(null); void refresh({ silent: true }); }}
          />
        </Suspense>
      )}
      {viewTarget && (
        <Suspense fallback={null}>
          <SupplierViewModal supplier={viewTarget} onClose={() => setViewTarget(null)} onOpenVault={() => setVaultTarget(vaultTargetOf(viewTarget))}
            onChanged={() => { void refresh({ silent: true }); }} />
        </Suspense>
      )}
    </>
  );
}
