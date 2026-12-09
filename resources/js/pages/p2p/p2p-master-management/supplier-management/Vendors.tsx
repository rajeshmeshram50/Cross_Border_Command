import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import ScrollShield from '../../../../components/ScrollShield';
import { segmentLabel } from '../../../../components/ui/SegmentBadge';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardBody, Col, Row } from 'reactstrap';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import api from '../../../../api';
import type { SupplierScope } from './SupplierScopeGate';
import type { SupplierVaultTarget } from './SupplierEvidenceVaultModal';

import { ShimmerTable } from '../../../../components/ui/Shimmer';
import Tooltip from '../../../../components/ui/Tooltip';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterSubTabs, MasterSearch,
  MasterFilterButton, MasterFilterDrawer, type MasterFilterGroup, type MasterFilterOption, type MasterFilterValue, type MasterQuickFilter,
  MasterTable, MasterListEmpty, MasterPager,
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupTable, MkTwoLine,
  MkSr, MkCode, MkEntity, MkStack, MkTag, MkId, MkPill, MkDash, MkPerson, MkCount, MkActions, MkAction,
  MkClip, MkPlace, MkLoc, MkLine, MkLineSep, MkBadge, type MasterColumn,
} from '../../../../components/master-kit';
import {
  readVendorMasterBundle,
  writeVendorMasterBundle,
  prefetchVendorDetail,
} from './vendorBundleCache';
import './supplier-management.css';
import './supplier-scope-gate-teal.css';
import '../../../sales/core-masters/customer/SalesCustomers.css';   // .smc-* - the Customer list's classes
import '../product-management/product-list.css';   // .prd-toolbar / .prd-scope-tab / .prd-filter-btn / .prd-search - the Product list's toolbar
import './supplier-list.css';   // only what the Supplier list does differently from the Product list
import './supplier-tabs.css';   // the supplier type tab strip (shared with the Supplier wizard)
import { lazyPage } from '../../../../utils/lazyPage';
import { saveBlob } from '../../../../utils/downloadFile';
import { useBodyClass } from '../../../../utils/useBodyClass';
import { serviceBucketOf, mapBooksOf, supplierTypesOf } from './serviceMapping';
import { supplierCategory, CategoryChip } from './supplierCategory';
import { typeTone, supplierTypeRows, supplierSegmentRows } from './supplierTypes';

/* A lazy popup that can be preloaded. React.lazy suspends on its first render even when the chunk is
   already downloaded, and React holds a newly suspended popup back ~300 ms - so the first Edit / View
   waited that long before even asking for its data. Once preloaded, the loaded component is rendered
   directly; it is picked once per mount, so a popup opened before the preload finished stays on the lazy. */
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
/* Mapped Services (a service-provider supplier's Map Product / Service), loaded with the modal's
   chunk; the bucket is resolved from the type name there (serviceBucketOf). */
const MappedServicesViewPopup = preloadable(() =>
  import('./AddVendorModal').then(m => ({
    default: (p: { vendorId: number; typeName: string; international: boolean; code?: string; name?: string; onClose: () => void; onChanged?: () => void }) => {
      const bucket = serviceBucketOf(p.typeName);
      // From the list: "Map New Service" in the header, like the list's Mapped Products popup.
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
  /* `code` (SEG-xxx) is shown under the name once the list API sends it; it does not yet
     (VendorController::index loads segments:id,name,regulatory_status). */
  segments?: { id: number; name: string | null; code?: string | null; regulatory_status?: string | null }[] | null;
  risk_level?: { id: number; name: string | null } | null;
  compliance_behaviour?: { id: number; name: string | null } | null;
  compliance_status?: string | null;
  supplier_category?: string | null;
  product_mappings_count?: number | string | null;
  /* Active service mappings (VendorController::index withCount). */
  service_mappings_count?: number | string | null;
  /* Correlated-subquery count from VendorController::index — drives the
     Fresh / Recurring split. May arrive as a number or a numeric string
     depending on the driver, so it's coerced on map. */
  opportunity_count?: number | string | null;
  primary_address?: {
    city: string | null;
    /** Not in the list query yet (VendorController index); the Location ZIP shows "—" until it is. */
    pincode?: string | null;
    country_id: number | null;
    state_id: number | null;
    state_code: string | null;
    /* Resolved state name from the master_states relation (VendorController
       index eager-loads primaryAddress.state:id,name). Falls back to code. */
    state?: { id: number; name: string | null } | null;
    /* Resolved country name (primaryAddress.country:id,name). */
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

/* Location cell icons (kit MkPlace / MkLine). */
const GLOBE_ICO = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5" /><line x1="2.5" y1="12" x2="21.5" y2="12" /><path d="M12 2.5c2.6 2.6 4 6 4 9.5s-1.4 6.9-4 9.5c-2.6-2.6-4-6-4-9.5s1.4-6.9 4-9.5z" /></svg>;
const PIN_ICO = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>;

/* Country name -> ISO code ("United Arab Emirates" -> "AE") from the countries master, loaded once per
   session: the supplier list API sends the country name only. */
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



/* Line icons used in the row cells (Figma SL_I), sized by CSS. */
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
/* Clicking a contact's email starts a new message to it, with no setup on the user's side:
   - phone / tablet: mailto: opens the device's mail app (the Gmail app), as WhatsApp does;
   - desktop: Gmail's compose page in a new tab. Most desktops have no mail app set for mailto:
     links (Windows then only says "You'll need a new app"), so mailto: is not used there. */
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

/* ── Supplier Flag ────────────────────────────────────────────────────────
 * The Figma column reads "Genuine" / "High Risk". There is no dedicated flag
 * column on `vendors`; the field that actually carries this judgement is the
 * Risk Level master (Low / High) set on the supplier's Identity step. So the
 * pill is derived from it rather than from a new column nobody fills in.
 *
 * An unassessed supplier (risk_level_id null) renders a dash, NOT "Genuine" —
 * the prototype defaults to Genuine, but calling a supplier nobody has vetted
 * "Genuine" is exactly the claim this column exists to make carefully.
 * (Vendor Behaviour was the other candidate; its master holds performance
 * ratings — Excellent / Good / Delayed — not a trust flag.) */
/* Supplier Category — the supplier's COMMERCIAL STANDING, read from the
   stored vendors.supplier_category.
   This column used to be "Supplier Flag", derived by sniffing the RISK LEVEL
   string for "high"/"medium" — so it never showed anything the Risk Level
   column did not already say, and it could not show Star or Blacklisted at
   all because risk has no such value. It is a real field now. */
/* ── Compliant Status ─────────────────────────────────────────────────────
 * The prototype renders a boolean (Compliant / Non Compliant). The real
 * Compliance Behaviour master is not boolean — it holds ten states (Compliant,
 * Cleared, Approved, Exempt, Conditionally Compliant, Under Review, Pending,
 * Flagged, Watchlist, Non-Compliant). Collapsing those to a yes/no pill would
 * report "Non Compliant" for a supplier who is merely still Under Review, so
 * the real value is shown and only the TONE is bucketed: green for settled-OK,
 * red for settled-bad, amber for still-in-flight. */
function complianceTone(status?: string): { label: string; tone: 'green' | 'red' } | null {
  const s = (status || '').trim();
  if (!s) return null;
  /* Two values now, and they arrive already decided: the server derives
     Compliant / Non Compliant from the supplier's mandatory document set (see
     App\Support\SupplierCompliance) instead of the ten-state Compliance
     Behaviour master this used to bucket by keyword. Nothing is guessed from
     the wording here any more — the label IS the answer. */
  const no = s.toLowerCase().startsWith('non');
  return { label: s, tone: no ? 'red' : 'green' };
}

/* ── Filter Suppliers (Figma right-side drawer) ─────────────────────────────
 * Picks are a DRAFT inside the drawer: the list changes only on Show Results.
 * x drops the draft. "N of M" is still the real answer from the server - a
 * count-only request for the draft. */
const CAT_OPTS: Array<{ key: string; label: string }> = [
  { key: 'star',        label: 'Star Supplier' },
  { key: 'general',     label: 'General Supplier' },
  { key: 'high_risk',   label: 'High Risk Supplier' },
  { key: 'blacklisted', label: 'Blacklisted Supplier' },
];

/* Compliant Status options, with the status dot the list's pill uses. */
const COMP_OPTS: Array<{ key: string; label: string; dot: string }> = [
  { key: 'compliant',     label: 'Compliant',     dot: '#10b981' },
  { key: 'non_compliant', label: 'Non Compliant', dot: '#ef4444' },
];

/* Every Filter Suppliers field and the /vendors param it sends (the list, the count and filter-options take
   the same params). Values inside one field are OR, across fields AND (server side). */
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
/* The API's fixed buckets, shown until GET /vendors/filter-options answers (it sends the same keys + counts). */
const REG_OPTS = [{ key: 'high', label: 'High Regulatory' }, { key: 'low', label: 'Low Regulatory' }];
const MAPPED_OPTS = [
  { key: 'none', label: 'Not mapped' }, { key: '1-3', label: '1 – 3 mapped' },
  { key: '4-6', label: '4 – 6 mapped' }, { key: '7+', label: '7+ mapped' },
];
const SINCE_OPTS = [
  { key: '0-3', label: 'Last 3 months' }, { key: '3-6', label: '3 – 6 months' },
  { key: '6-12', label: '6 – 12 months' }, { key: '12+', label: 'Over 12 months' },
];

/* GET /vendors/filter-options: the drawer's options, each counted with every OTHER picked filter applied. */
type FacetOpt = { key: string; label: string; count: number };
type SupplierFilterOptions = {
  total?: number;
  types?: { id: number; name: string; kind?: string | null; count: number }[];
  segments?: { id: number; code?: string | null; name: string; regulatory?: string | null; count: number }[];
  regulatory?: FacetOpt[]; categories?: FacetOpt[]; compliance?: FacetOpt[]; mapped?: FacetOpt[]; since?: FacetOpt[];
  countries?: { id: number; name: string; count: number }[];
  states?: { id: number; name: string; country_id?: number | null; count: number }[];
};

/* Filter Suppliers = the kit's MasterFilterDrawer (same drawer as Customer / Service). This wrapper only
   says which fields Supplier has; options and counts come from GET /vendors/filter-options, and every field
   reaches the list. */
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
  /** The list's own params (search, scope, tab, type tab): the options are counted inside them. */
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

  /* Options + counts for the applied filters, read when the drawer opens (and again after Show Results). */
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
  /* A facet's count for one key (undefined while loading). */
  const countOf = (list: FacetOpt[] | undefined, k: string) => list?.find(o => o.key === k)?.count ?? (opts ? 0 : undefined);
  /* The API's own list when it has one, else the fixed buckets (labels stay ours). The dropdown fields show no
     counts; only Supplier Category, Compliant Status and the quick tiles do. */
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
      /* The last field of an odd row spans it (Figma). Category keeps our labels (Figma "General Supplier"). */
      { key: 'cat', label: 'Supplier Category', icon: FX.star, noSearch: true, wide: !showType, loading,
        options: CAT_OPTS.map(c => ({ value: c.key, label: c.label, count: countOf(o.categories, c.key) })) },
    ];
    return [
      { key: 'cls', title: 'Classification', sub: 'Type, segment, regulation and category', icon: FX.grid, fields: classification },
      { key: 'loc', title: 'Location', sub: 'Where the supplier is registered', icon: FX.pin, fields: [
        field('country', FX.globe, (o.countries ?? []).map(c => ({ value: String(c.id), label: c.name }))),
        field('state', FX.pin, (o.states ?? []).map(st => ({ value: String(st.id), label: st.name }))),
      ] },
      { key: 'ready', title: 'Compliance & Readiness', sub: 'Documents, mapping and onboarding', icon: FX.shieldCheck, fields: [
        { key: 'comp', label: 'Compliant Status', icon: FX.checkCircle, noSearch: true, loading,
          options: COMP_OPTS.map(c => ({ value: c.key, label: c.label, count: countOf(o.compliance, c.key), dot: c.dot })) },
        field('mapped', FX.tagDot, facetOptions(o.mapped, MAPPED_OPTS), { noSearch: true }),
        field('since', FX.cal, facetOptions(o.since, SINCE_OPTS), { wide: true, noSearch: true }),
      ] },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts, loading, props.kindTab, showType]);

  const quick: MasterQuickFilter[] = [
    { key: 'q-star', title: 'Star suppliers', sub: 'Top-rated, high-volume', icon: FX.star, field: 'cat', value: 'star', count: countOf(opts?.categories, 'star') ?? null },
    { key: 'q-risk', title: 'High risk only', sub: 'Flagged for closer review', icon: FX.alert, field: 'cat', value: 'high_risk', count: countOf(opts?.categories, 'high_risk') ?? null },
    { key: 'q-nc', title: 'Non compliant', sub: 'KYC pending or failed', icon: FX.xCircle, field: 'comp', value: 'non_compliant', count: countOf(opts?.compliance, 'non_compliant') ?? null },
    { key: 'q-reg', title: 'High regulatory', sub: 'Deals in high-regulatory segments', icon: FX.shieldAlert, field: 'reg', value: 'high', count: countOf(opts?.regulatory, 'high') ?? null },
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

/** The design's supplier-type tabs. They send `kind` to /vendors and read `facets.kind` counts
    (VendorController::supplierKind uses the same rule as typeKind). */
type SupplierKind = 'all' | 'material' | 'logistics' | 'services';
/* Tab glyphs as the Figma draws them: 12px line icons, stroke 2.2 (users / box / truck / wrench). */
const KIND_ICON: Record<SupplierKind, ReactNode> = {
  all: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  material: <><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></>,
  logistics: <><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>,
  services: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />,
};
/* The list's empty state (kit MasterListEmpty): what each type tab holds and how to add one. */
const EMPTY_COPY: Record<SupplierKind, { title: string; lead: string; tail: ReactNode }> = {
  all: { title: 'No suppliers set up yet', lead: 'Suppliers will appear here once they are onboarded.', tail: <> to create the first one.</> },
  material: { title: 'No Material/ Goods suppliers set up yet', lead: 'Goods suppliers will appear here once they are onboarded.', tail: <> and choose the <b>Material/ Goods</b> supplier type.</> },
  logistics: { title: 'No FFD/ Transporter suppliers set up yet', lead: 'Freight forwarders and transporters will appear here once they are onboarded.', tail: <> and choose the <b>FFD/ Transporter</b> supplier type.</> },
  services: { title: 'No Service suppliers set up yet', lead: 'Service providers will appear here once they are onboarded.', tail: <> and choose a <b>service</b> supplier type.</> },
};

/* Header icons and the "What We Are Doing Here" steps (Figma). */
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

/** The Domestic / International scope tabs (Figma slTabsHtml: home / globe glyphs). */
const SCOPE_TABS: { key: 'domestic' | 'international'; label: string; icon: ReactNode }[] = [
  { key: 'domestic', label: 'Domestic Supplier', icon: <><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></> },
  { key: 'international', label: 'International Supplier', icon: <><circle cx="12" cy="12" r="9.5" /><line x1="2.5" y1="12" x2="21.5" y2="12" /><path d="M12 2.5a14.5 14.5 0 0 1 0 19M12 2.5a14.5 14.5 0 0 0 0 19" /></> },
];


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
  useBodyClass('sup-list-on');   // page scope for this page's CSS (see utils/useBodyClass)
  const { user } = useAuth();
  const toast = useToast();

  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [search, setSearch] = useState('');
  /* The facet Filter (the two-pane PartyFilterModal the Customer list uses)
     was removed from this page. Search plus the Fresh/Recurring and
     Domestic/International tabs are the whole narrowing story here now. */
  // The list has no status tab any more: always the whole list.
  const tab: SupplierTab = 'all';

  /* Refine Suppliers — two facet groups, both server-applied. The counts come
     back with the list (VendorController::index) rather than being tallied from
     the rows on screen: the list is ONE PAGE, so counting it would report "3
     General" when the branch has thirty. */
  const [filterOpen, setFilterOpen] = useState(false);
  /* The applied Filter Suppliers picks (every field reaches /vendors). */
  const [filters, setFilters] = useState<SupplierFilters>(NO_FILTERS);
  const [facets,  setFacets]  = useState<SupplierFacets | null>(null);
  const filterQuery = useMemo(() => filterParams(filters), [filters]);
  const filterKey = JSON.stringify(filterQuery);
  const activeFilters = countFilters(filters);
  /* Scope tabs on the "What We Are Doing Here" strip. Same split the Add
     Supplier gate asks about, applied to the list: a supplier is domestic
     when its country is India and international otherwise — the same rule the
     form derives GST and State Code from.
     Two tabs, no "All": the list is always looking at one side or the other,
     and Domestic is the landing state because it is the larger book. */
  const [scopeTab, setScopeTab] = useState<'domestic' | 'international'>('domestic');
  /* International rows have no GST State Code: the Location cell leaves its
     "GST nn" line out. */
  const isIntlScope = scopeTab === 'international';
  /* ISO badge in the international Location cell. */
  const [isoMap, setIsoMap] = useState<Record<string, string>>(() => countryIsoCache ?? {});
  useEffect(() => {
    if (!isIntlScope) return;
    let live = true;
    loadCountryIso().then(m => { if (live) setIsoMap(m); });
    return () => { live = false; };
  }, [isIntlScope]);
  const isoOf = (name?: string) => (name ? isoMap[name.trim().toLowerCase()] : undefined);
  const [kindTab, setKindTab] = useState<SupplierKind>('all');
  const [kindCounts, setKindCounts] = useState<Record<SupplierKind, number> | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const closeImport = useCallback(() => setImportOpen(false), []);
  /* Domestic / International is asked BEFORE the form opens, because the
     answer changes what the form may OFFER — Country, and the GST block that
     hangs off it — rather than being one more field inside it. Null while the
     gate is up, set the moment a scope is chosen.
     Only the Add path goes through the gate: an existing supplier's scope is
     already settled by the country on record, and the deep-link path above
     (opening a row by id) is an edit too. */
  const [scopeGateOpen, setScopeGateOpen] = useState(false);
  const [addScope, setAddScope] = useState<SupplierScope | null>(null);
  /* Edit vs Add — same modal, just seeded with an existing vendor id.
     Reset to null on close so the next "+ Add Vendor" click opens a
     blank form. */
  const [editingId, setEditingId] = useState<number | null>(null);
  /* When set, the wizard opens directly on that step — used by
     "Map Products" so the user doesn't have to re-walk Steps 1-3
     just to add a product mapping. */
  // Supplier wizard is 3 steps now (Trade Document Management / Evidence
  // Vault step removed): Identity → KYC → Map Products.
  const [editingStep, setEditingStep] = useState<1 | 2 | 3 | null>(null);
  /* Deep-link: /suppliers?edit=<vendorId> opens that supplier's edit wizard
     straight away. Used by the "Edit" action on a Master supplier in the Bulk
     Sourcing → Mapped Suppliers popup, which redirects here. The param is
     consumed once and stripped so a refresh/back doesn't reopen it. */
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  /* Where to send the user once the deep-linked edit is completed. Set from
     the ?return=<path> param (e.g. Bulk Sourcing sends its own URL). Held in a
     ref so it survives the wizard's step changes; consumed only on a real save
     (handleSave), cleared on cancel so it can't leak into a later manual edit. */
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
    // Validate the supplier is visible/editable in THIS branch catalog before
    // opening the wizard. A mapped supplier from a sibling branch (or a deleted
    // vendor) 404s on GET /vendors/{id} — without this guard the user lands on
    // the supplier list with a raw "No query results for model Vendor" error
    // instead of the edit form (Bulk Sourcing → Mapped Suppliers → Edit bug).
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
  /* A service-provider supplier's Mapped Services popup, and how many services each supplier
     is mapped to. The vendor list has no service count, so it comes from ONE call: every
     service with its active suppliers' names, counted per supplier name. */
  const [servicesTarget, setServicesTarget] = useState<Vendor | null>(null);
  /* A goods + service supplier's popup: both cards in one Map popup. */
  const [bothTarget, setBothTarget] = useState<Vendor | null>(null);
  /* The mapped count and the Map action open the same popup (Figma slMapOpen): services for a
     service-provider supplier, products for every other type, both when it has both kinds. */
  const openMapped = (v: Vendor) => {
    const books = mapBooksOf(v.type);
    if (books.goods && books.bucket) setBothTarget(v);
    else if (books.bucket) setServicesTarget(v);
    else setMappedTarget(v);
  };
  /* The Supplier Types / Supplier Segments popup a "+N" opens (Figma slListModal). */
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
  const [debouncedSearch, setDebouncedSearch] = useState('');
  /* Rows per page, as on the Product list: 10 by default and the panel is as tall as its rows
     (pager right under the last row, the page scrolls) - no fitting to the screen height. */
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


  useEffect(() => {
    const next = search.trim();
    if (!next) { setDebouncedSearch(''); return; }
    const t = window.setTimeout(() => setDebouncedSearch(next), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  /* Filter Suppliers works on a draft: these are the filters the list uses (applied), and the
     count a draft would return — same search / scope / tab as the list, one row, total only. */
  /* The list's own params without the filters: the drawer counts its options inside them. */
  const listParams = useMemo<Record<string, string>>(() => ({
    ...(debouncedSearch ? { q: debouncedSearch } : {}),
    scope: scopeTab,
    tab,
    ...(kindTab !== 'all' ? { kind: kindTab } : {}),
  }), [debouncedSearch, scopeTab, tab, kindTab]);
  /* Export: GET /vendors/export with the list's own params and filters (scope, type tab, search) - the
     server builds the Excel file of every matching supplier, not just the page on screen. */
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
    const params = { ...listParams, ...filterParams(f), page: 1, per_page: 1 };
    const raw = (await api.get<VendorListBody>('/vendors', { params })).data ?? {};
    const b: VendorListPage = Array.isArray(raw) ? { total: raw.length } : raw;
    return Number(b.total ?? b.meta?.total ?? 0) || 0;
  }, [listParams]);

  /* One request per view: the page of rows plus every count (scope, category, compliance and the
     type tabs in facets.kind). A type tab sends `kind` and is paged by the API like All. */
  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) {
      if (bootedRef.current) setRefetching(true);
      else                   setLoading(true);
    }
    const token = ++reqRef.current;
    // An Apply Filters waiting for its list follows the newest request (a page reset can start a second).
    if (applyWaitRef.current) applyWaitRef.current.token = token;
    const base = { ...listParams, ...filterQuery };
    try {
      const params = { ...base, page, per_page: rpp };
      const raw = (await api.get<VendorListBody>('/vendors', { params })).data ?? {};
      if (token !== reqRef.current) return;
      const body: VendorListPage = Array.isArray(raw) ? { data: raw } : raw;
      const rows: Vendor[] = (body.data ?? []).map(apiToVendor);
      setVendors(rows);
      setTotal(Number(body.total ?? rows.length) || 0);
      setFacets(body.facets ?? null);
      if (body.facets?.kind) setKindCounts(body.facets.kind);
    } catch {
      if (token !== reqRef.current) return;
      toast.error('Load failed', 'Could not load suppliers');
    } finally {
      if (token === reqRef.current) {
        bootedRef.current = true;
        setLoading(false);
        setRefetching(false);
        setSwapping(false);
      }
      if (applyWaitRef.current?.token === token) { const done = applyWaitRef.current.resolve; applyWaitRef.current = null; done(); }
    }
  }, [page, rpp, listParams, filterQuery]);
  const allowed = user?.user_type === 'branch_user' || user?.user_type === 'employee';

  /* Domestic <-> International (CS-2321): the type-tab counts belong to the scope they were
     taken in, so they read 0 until the new scope's counts arrive, never the old scope's numbers. */
  const switchScope = (next: 'domestic' | 'international') => {
    if (next === scopeTab) return;
    setKindCounts(null);
    setTotal(0);
    setScopeTab(next);
    setPage(1);   // same render as the scope: one request for page 1, not a stale page first
  };
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { setPage(1); }, [tab, debouncedSearch, scopeTab, kindTab, filterKey]);

  /* The table area's real height (rows + pager) from the last rendered list, read when a swap
     starts, so the swap shimmer holds the same height and the page does not jump. */
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const wrapHRef = useRef<number | null>(null);
  useEffect(() => {
    if (!bootedRef.current) return;
    if (wrapRef.current && wrapRef.current.querySelector('.wl-pager')) wrapHRef.current = wrapRef.current.offsetHeight;
    setSwapping(true);
  }, [scopeTab, kindTab, filterKey, debouncedSearch, page, tab, rpp]);

  /* The page never scrolls: the table area is capped at the height left on screen (below it sit only
     the card's and page's bottom padding), and its rows - pager after the last one - scroll inside it.
     Few rows: the area is only as tall as its rows. Re-fitted when the screen or anything above
     changes size (e.g. the "What We Are Doing Here" steps open or close). The cap never depends on
     the area's own height, so re-fitting after the rows change settles at once. */
  useEffect(() => {
    const wrap = wrapRef.current;
    const main = wrap?.closest<HTMLElement>('.main-content');
    const page = wrap?.closest<HTMLElement>('.mk-page');
    if (!wrap || !main || !page) return;
    const content = main.lastElementChild as HTMLElement | null;   // .page-content
    const fit = () => {
      const w = wrap.getBoundingClientRect();
      const top = w.top - main.getBoundingClientRect().top + main.scrollTop;
      // What sits under the table area: card + page padding down to the end of the page content.
      // (Not main.scrollHeight: that never drops below the visible height, so it hides a shrink.)
      const below = content
        ? content.getBoundingClientRect().bottom + parseFloat(getComputedStyle(content).marginBottom) + parseFloat(getComputedStyle(main).paddingBottom) - w.bottom
        : 0;
      wrap.style.maxHeight = `${Math.max(240, Math.floor(main.clientHeight - top - below))}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(main);
    // The page's blocks (header, steps, list card): the page box itself may keep its size.
    for (const el of Array.from(page.children)) ro.observe(el);
    return () => { ro.disconnect(); wrap.style.maxHeight = ''; };
  }, []);
  /* The scrollbar starts under the column header: its height as --sup-hd once the table shows. */
  useEffect(() => {
    const wrap = wrapRef.current, head = wrap?.querySelector('thead');
    if (wrap && head) wrap.style.setProperty('--sup-hd', `${head.offsetHeight}px`);
  }, [loading, swapping]);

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

  /* QA #49: the Add / Edit form's code (~370 KB JS + CSS) used to download only on the first open
     (Add warmed it on hover, row Edit never did), so that open waited for it. Once the list has
     shown, fetch it - and the Add scope gate - while the browser is idle; opening is then instant.
     Hashed build files, so the browser keeps them for later visits. */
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

  /* List columns (Figma supplierListView), px widths from the design at full width. Cells = the Master Kit's,
     except the supplier type pill and the category chip, which keep the Supplier's own colours. */
  const columns: MasterColumn<Vendor>[] = [
    { key: 'sr', label: 'Sr. No', width: 58, render: (_v, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Supplier Code', width: 100, render: v => <MkCode code={v.code} date={v.createdOn} dateTitle="Supplier created on" /> },
    {
      key: 'name', label: 'Supplier', width: 240, align: 'left', indent: true,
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
      key: 'seg', label: 'Supplier Segment', width: 170,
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
      key: 'cat', label: 'Supplier Category', width: 185,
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
      key: 'loc', label: 'Location', width: 160, align: 'left',
      render: v => {
        const hasState = real(v.state) !== '';
        /* The Customer list's Location cell: international = globe tile, country + ISO badge, pin + state / ZIP;
           domestic = "State, India" with the GST state code under it. */
        return isIntlScope ? (
          <MkPlace icon={GLOBE_ICO} title={v.country || '—'} maxChars={12}
            extra={isoOf(v.country) ? <MkBadge title="Country code">{isoOf(v.country)}</MkBadge> : undefined}>
            <MkLine icon={PIN_ICO}>
              {hasState ? <MkClip text={v.state} max={14} /> : real(v.city) ? <MkClip text={v.city} max={14} /> : '—'}
              <MkLineSep /><em>ZIP</em>{real(v.pincode) ? <MkClip text={v.pincode as string} max={10} /> : '—'}
            </MkLine>
          </MkPlace>
        ) : (
          <MkLoc place={hasState ? v.state : '—'} region={v.country || 'India'} maxChars={12}
            sub={v.stateCode ? `GST ${v.stateCode}` : undefined} none="No GST state code" />
        );
      },
    },
    {
      key: 'contact', label: 'Contact Person', width: 175, align: 'left',
      render: v => (real(v.contactName) ? (
        <MkPerson title={v.contactName} maxChars={20}
          extra={v.contacts.length > 1 ? <MkBadge tone="teal" title={`View all ${v.contacts.length} contacts`} onClick={() => setContactsTarget(v)}>+{v.contacts.length - 1}</MkBadge> : undefined}>
          {real(v.phone) && <MkLine icon={IcoPhone}>{v.phone}</MkLine>}
          {real(v.email) && <MkLine icon={IcoMail}><MailLink email={v.email} max={20} /></MkLine>}
        </MkPerson>
      ) : <MkDash />),
    },
    {
      key: 'mapped', label: 'Mapped Products / Services', width: 160,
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
        /* Figma action set: Edit | Map | View + Evidence Vault. */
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
      {/* Master Kit page. The root keeps smc-root / sup-list / sup-fig: the Supplier wizard and popups are
          styled from body.sup-list-on (set by useBodyClass above), and the filter drawer and chips under .sup-fig. */}
      <MasterPage className="smc-root sup-list sup-fig">
        <MasterHeader
          icon={SUP_ICO.users}
          title="Supplier Management"
          subtitle="Manage supplier onboarding, compliance verification, and product mapping for procurement readiness."
          actions={<>
            <MasterHeaderButton ghost onPointerEnter={warmImport} onFocus={warmImport} onClick={() => setImportOpen(true)}>{SUP_ICO.upload}Import Bulk Suppliers</MasterHeaderButton>
            <Tooltip label={total ? `Download the ${total} supplier${total === 1 ? '' : 's'} in this list as Excel` : 'No suppliers to export'}>
              <MasterHeaderButton onClick={exportList} disabled={exporting || !total} aria-busy={exporting || undefined}>
                {exporting ? <span className="prd-btn-spinner" /> : SUP_ICO.download}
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
            defaultOpen: false,
          }}
        />

        <MasterPanel>
          <MasterToolbar
            tabs={(
              <MasterTabs<'domestic' | 'international'>
                ariaLabel="Supplier scope"
                value={scopeTab}
                onChange={switchScope}
                tabs={SCOPE_TABS.map(t => ({ key: t.key, label: t.label, icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">{t.icon}</svg>, count: facets?.scope?.[t.key] ?? 0 }))}
              />
            )}
          >
            <RefineSuppliers
              open={filterOpen}
              onOpenChange={setFilterOpen}
              baseParams={listParams}
              kindTab={kindTab}
              shown={total}
              total={facets?.grand_total ?? 0}
              applied={filters}
              onApply={f => new Promise<void>(resolve => {
                // Nothing changed: nothing to load.
                if (JSON.stringify(filterParams(f)) === filterKey) { resolve(); return; }
                applyWaitRef.current = { resolve, token: null };
                setFilters(f);
                // Never leave the modal stuck if the request does not come back.
                window.setTimeout(() => { if (applyWaitRef.current?.resolve === resolve) { applyWaitRef.current = null; resolve(); } }, 15000);
              })}
              countFor={countSuppliersFor}
              scopeLabel={isIntlScope ? 'International Suppliers' : 'Domestic Suppliers'}
            />
            <MasterSearch
              name="supplier-list-search"
              value={search}
              onChange={setSearch}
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
              /* 0 until the counts arrive (never a dash), like the Domestic / International tabs. */
              count: kindCounts?.[k.key] ?? (k.key === 'all' && kindTab === 'all' ? total : 0),
            }))}
          />

          <div className="sup-table-wrap" ref={wrapRef}>
            <ScrollShield scrollerRef={wrapRef} />
            {loading || swapping ? (
              /* Held to the list's own height while a tab / filter / page swaps, so the page does not jump. */
              <div key="swap-shimmer" style={wrapHRef.current ? { height: wrapHRef.current, overflow: 'hidden' } : undefined}>
                <ShimmerTable rows={Math.min(rpp, 12)} cols={11} />
              </div>
            ) : (
              <>
                {pageRows.length === 0 ? (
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
                )}
                <MasterPager total={total} page={curPage} pageSize={rpp} onPage={setPage} onPageSize={n => { setRpp(n); setPage(1); }} refetching={refetching} />
              </>
            )}
          </div>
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
          onClose={() => { setAddOpen(false); setEditingId(null); setEditingStep(null); setAddScope(null); returnToRef.current = null; void refresh({ silent: true }); }}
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

      {/* "+N" contacts: the Master Kit popup and table (as the Customer list's contact popup). */}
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
                <MkTwoLine key="n" title={c.name ? <MkClip text={c.name} max={30} /> : '—'} />,
                c.role ? <MkPill key="r" tone={c.isPrimary ? 'teal' : 'grey'} dot={c.isPrimary}><MkClip text={c.role} max={18} /></MkPill> : <MkDash key="r" />,
                <MkStack key="cd">
                  {c.phone ? <MkLine strong icon={IcoPhone}>{c.phone}</MkLine> : null}
                  {c.email ? <MkLine strong icon={IcoMail}><MailLink email={c.email} max={28} /></MkLine> : null}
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
            /* Re-read the list on close: uploads in the vault change the supplier's Compliant
               status, which otherwise showed only after a page refresh (CS-2326). */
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
