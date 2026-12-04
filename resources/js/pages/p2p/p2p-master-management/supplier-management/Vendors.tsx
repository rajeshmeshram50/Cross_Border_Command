import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import SegmentBadge, { segmentLabel } from '../../../../components/ui/SegmentBadge';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardBody, Col, Row } from 'reactstrap';
import { useIsClipped } from '../../../../components/ui/DataTable';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import api from '../../../../api';
import type { SupplierScope } from './SupplierScopeGate';
import type { SupplierVaultTarget } from './SupplierEvidenceVaultModal';

import { ShimmerTable, ShimmerClmMaster } from '../../../../components/ui/Shimmer';
import Tooltip from '../../../../components/ui/Tooltip';
import WorklistPager from '../../../../components/ui/WorklistPager';
import {
  readVendorMasterBundle,
  writeVendorMasterBundle,
} from './vendorBundleCache';
import './supplier-management.css';
import './supplier-scope-gate-teal.css';
import '../../../sales/core-masters/customer/SalesCustomers.css';   // .smc-* - the Customer list's classes
import '../product-management/product-list.css';   // .prd-toolbar / .prd-scope-tab / .prd-filter-btn / .prd-search - the Product list's toolbar
import './supplier-list.css';   // only what the Supplier list does differently from the Product list
import './supplier-tabs.css';   // the supplier type tab strip (shared with the Supplier wizard)
import { lazyPage } from '../../../../utils/lazyPage';
import { serviceBucketOf } from './serviceMapping';
import { supplierCategory, CategoryChip } from './supplierCategory';
import { fxSvg, FxApplied, FxGroupHead, FxQuick, FxMulti, type FxOpt } from '../product-management/filterDrawer';

const AddVendorModal = lazyPage(() => import('./AddVendorModal'));
const SupplierViewModal = lazyPage(() => import('./SupplierViewModal'));
const MappedProductsViewPopup = lazyPage(() =>
  import('./AddVendorModal').then(m => ({ default: m.MappedProductsViewPopup })));
/* Mapped Services (a service-provider supplier's Map Product / Service), loaded with the modal's
   chunk; the bucket is resolved from the type name there (serviceBucketOf). */
const MappedServicesViewPopup = lazyPage(() =>
  import('./AddVendorModal').then(m => ({
    default: (p: { vendorId: number; typeName: string; international: boolean; code?: string; name?: string; onClose: () => void; onChanged?: () => void }) => {
      const bucket = serviceBucketOf(p.typeName);
      // From the list: "Map New Service" in the header, like the list's Mapped Products popup.
      return bucket ? <m.MappedServicesPopup {...p} bucket={bucket} /> : null;
    },
  })));
/** Supplier Types mapped to SERVICES, not products (./serviceMapping, shared with the form). */
const isServiceType = (t: string) => serviceBucketOf(t) !== null;
const SupplierScopeGate = lazyPage(() => import('./SupplierScopeGate'));
const SupplierEvidenceVaultModal = lazyPage(() => import('./SupplierEvidenceVaultModal'));
const ImportBulkSuppliers = lazyPage(() => import('./ImportBulkSuppliers'));

const warmVendorWizard = () => { void import('./AddVendorModal'); };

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

export type SupplierContact = {
  name: string;
  role: string;   // "Primary" for the primary address, else the designation
  phone: string;
  email: string;
  isPrimary: boolean;
};


type SupplierTab = 'all' | 'fresh' | 'recurring';

type ApiVendor = {
  id: number;
  vendor_code: string | null;
  company_name: string;
  legal_name: string | null;
  status: string;
  created_at?: string | null;
  primary_email: string | null;
  vendor_type?: { id: number; name: string | null } | null;
  segment?: { id: number; name: string | null; code?: string | null; regulatory_status?: string | null } | null;
  /* `code` (SEG-xxx) is shown under the name once the list API sends it; it does not yet
     (VendorController::index loads segments:id,name,regulatory_status). */
  segments?: { id: number; name: string | null; code?: string | null; regulatory_status?: string | null }[] | null;
  risk_level?: { id: number; name: string | null } | null;
  compliance_behaviour?: { id: number; name: string | null } | null;
  compliance_status?: string | null;
  supplier_category?: string | null;
  product_mappings_count?: number | string | null;
  /* Correlated-subquery count from VendorController::index — drives the
     Fresh / Recurring split. May arrive as a number or a numeric string
     depending on the driver, so it's coerced on map. */
  opportunity_count?: number | string | null;
  primary_address?: {
    city: string | null;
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

/* A text cell that shows its full value on hover only when it is really cut -
   the Customer list's TruncatedCell, measured from the DOM. */
function ClipCell({ value, className }: { value?: string | null; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const v = (value ?? '').trim();
  const clipped = useIsClipped(ref, v);
  if (!v || v === '—') return <span className="text-muted">—</span>;
  const inner = <span ref={ref} className={className} style={{ maxWidth: '100%', display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>{v}</span>;
  return clipped ? <Tooltip label={v}>{inner}</Tooltip> : inner;
}

function typeKind(type: string): 'material' | 'logistics' | 'services' {
  const t = (type || '').toLowerCase();
  /* Movement-of-goods types all take the teal pill Figma gives Logistics.
     Matching 'logist' alone meant "FFD / Transporter" — a type tenants create
     themselves — matched nothing and fell through to the material default, so
     it rendered violet and was indistinguishable from Material / Goods.
     'ffd' = Freight Forwarding Division. */
  if (t.includes('logist') || t.includes('transport') || t.includes('ffd') || t.includes('freight')) return 'logistics';
  if (t.includes('service')) return 'services';
  return 'material';
}

/* Supplier Type badge colour (Figma SL_SVC_GROUP): material teal, FFD violet, and the service
   types green (soft), rose (trackable / consumable) or amber (every other service). */
type TypeTone = 'mat' | 'ffd' | 'soft' | 'self' | 'other';
const SERVICE_TONE: Record<string, TypeTone> = {
  'soft service provider': 'soft',
  'trackable services': 'self',
  'consumable services': 'self',
};
function typeTone(type: string): TypeTone {
  const kind = typeKind(type);
  if (kind === 'logistics') return 'ffd';
  if (kind === 'services') return SERVICE_TONE[type.trim().toLowerCase()] ?? 'other';
  return 'mat';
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
function complianceTone(status?: string): { label: string; cls: string } | null {
  const s = (status || '').trim();
  if (!s) return null;
  /* Two values now, and they arrive already decided: the server derives
     Compliant / Non Compliant from the supplier's mandatory document set (see
     App\Support\SupplierCompliance) instead of the ten-state Compliance
     Behaviour master this used to bucket by keyword. Nothing is guessed from
     the wording here any more — the label IS the answer. */
  const no = s.toLowerCase().startsWith('non');
  return { label: s, cls: no ? 'sup-status--no' : 'sup-status--on' };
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

/* Filters drawn from the Figma that the supplier API does not take yet (VendorController::index
   filters by category and compliance only). They can be picked and show as chips; they reach the
   list when the API supports them. */
type ExtraKey = 'type' | 'segment' | 'reg' | 'country' | 'state' | 'mapped' | 'since';
type ExtraFilters = Record<ExtraKey, string[]>;
const NO_EXTRAS: ExtraFilters = { type: [], segment: [], reg: [], country: [], state: [], mapped: [], since: [] };
const EXTRA_LABEL: Record<ExtraKey, string> = {
  type: 'Supplier Type', segment: 'Supplier Segment', reg: 'Regulatory Level', country: 'Country',
  state: 'State / Region', mapped: 'Mapped Products / Services', since: 'Supplier Since',
};
const REG_OPTS = [
  { value: 'high', label: 'High Regulatory', dot: '#ef4444' },
  { value: 'low', label: 'Low Regulatory', dot: '#10b981' },
];
const MAPPED_OPTS = [
  { value: 'mapped', label: 'Has mapped products / services' },
  { value: 'none', label: 'Nothing mapped yet' },
];
const SINCE_OPTS = [
  { value: 'last_7', label: 'Last 7 days' },
  { value: 'last_30', label: 'Last 30 days' },
  { value: 'last_90', label: 'Last 90 days' },
  { value: 'this_year', label: 'This year' },
  { value: 'older', label: 'More than a year ago' },
];
/* The supplier masters the options come from (GET /vendors/master-bundle, cached by vendorBundleCache). */
type SupplierMasters = {
  vendor_types?: { id: number; name: string }[];
  segments?: { id: number; name?: string | null; title?: string | null; code?: string | null; regulatory_status?: string | null }[];
  countries?: { id: number; name: string }[];
  states?: { id: number; name: string; country_id?: number | null }[];
};

function RefineSuppliers(props: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  facets: SupplierFacets | null;
  /** Rows the current filters return: the N of "N of M suppliers match". */
  shown: number;
  active: number;
  scopeLabel: string;
  /** The filters the LIST uses now (applied). */
  applied: { cat: string[]; comp: string[] };
  /** Apply Filters: hand the draft to the list. Resolves once the filtered list has loaded. */
  onApply: (cat: string[], comp: string[]) => Promise<void> | void;
  /** How many suppliers a draft would return (count only; the list is not touched). */
  countFor: (cat: string[], comp: string[]) => Promise<number>;
  /** The type tab: Supplier Type shows only where a tab holds more than one type (All, Service). */
  kindTab: SupplierKind;
}) {
  const { open, onOpenChange, facets, applied, onApply, countFor } = props;
  const dialogRef = useRef<HTMLDivElement>(null);

  /* Options for the Figma fields the API does not filter by yet, from the cached supplier masters. */
  const [masters, setMasters] = useState<SupplierMasters | null>(() => readVendorMasterBundle<SupplierMasters>());
  useEffect(() => {
    if (!open || masters) return;
    let live = true;
    api.get<SupplierMasters>('/vendors/master-bundle')
      .then(r => { if (!live) return; writeVendorMasterBundle(r.data); setMasters(r.data); })
      .catch(() => { if (live) setMasters({}); });
    return () => { live = false; };
  }, [open, masters]);
  const [extras, setExtras] = useState<ExtraFilters>(NO_EXTRAS);
  const toggleExtra = (k: ExtraKey, v: string) =>
    setExtras(e => ({ ...e, [k]: e[k].includes(v) ? e[k].filter(x => x !== v) : [...e[k], v] }));
  const setExtra = (k: ExtraKey, v: string[]) => setExtras(e => ({ ...e, [k]: v }));
  const showType = props.kindTab === 'all' || props.kindTab === 'services';

  // The draft starts from what is applied each time the modal opens.
  const [catSel, setCatSel] = useState<string[]>(applied.cat);
  const [compSel, setCompSel] = useState<string[]>(applied.comp);
  useEffect(() => {
    if (open) { setCatSel(applied.cat); setCompSel(applied.comp); dialogRef.current?.focus(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const toggle = (list: string[], set: (v: string[]) => void, k: string) =>
    set(list.includes(k) ? list.filter(x => x !== k) : [...list, k]);
  const extraCount = Object.values(extras).reduce((n, v) => n + v.length, 0);
  const draftCount = catSel.length + compSel.length + extraCount;

  // "N of M suppliers match" for the draft: the list's own total while the draft equals what is
  // applied, otherwise a count-only request (debounced; a newer one wins).
  const same = catSel.join() === applied.cat.join() && compSel.join() === applied.comp.join();
  const [matchN, setMatchN] = useState<number | null>(null);
  useEffect(() => {
    if (!open || same) { setMatchN(null); return; }
    let live = true;
    setMatchN(null);
    const t = window.setTimeout(() => {
      countFor(catSel, compSel).then(n => { if (live) setMatchN(n); }).catch(() => {});
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, same, catSel.join(), compSel.join()]);
  const shownN = same ? props.shown : matchN;

  // Cancel / × / Esc / backdrop: close and drop the draft (the list never changed).
  /* Apply Filters shows a loader until the filtered list has loaded, then closes (it used to close
     at once while the list reloaded unseen behind it). Cancel / × / Esc wait while it applies. */
  const [applying, setApplying] = useState(false);
  const cancel = useCallback(() => { if (!applying) onOpenChange(false); }, [onOpenChange, applying]);
  const apply = async () => {
    if (applying) return;
    setApplying(true);
    try { await onApply(catSel, compSel); }
    finally { setApplying(false); onOpenChange(false); }
  };

  // The page behind stays still while the drawer is open (html too: a body-only lock still lets it scroll).
  useEffect(() => {
    if (!open) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = b;
      document.documentElement.style.overflow = h;
    };
  }, [open]);

  const grand = facets?.grand_total ?? 0;
  /* One open dropdown at a time; a click anywhere else in the drawer closes it. */
  type Panel = 'cat' | 'comp' | ExtraKey;
  const [panel, setPanel] = useState<Panel | null>(null);
  useEffect(() => { if (!open) setPanel(null); }, [open]);
  const togglePanel = (k: Panel) => setPanel(p => (p === k ? null : k));
  const catCount = (k: string) => facets?.category[k as keyof SupplierFacets['category']];
  const compCount = (k: string) => facets?.compliance[k as keyof SupplierFacets['compliance']];

  /* Options of the not-yet-filtered fields. State follows the picked countries. */
  const mastersLoading = open && !masters;
  const extraOpts: Record<ExtraKey, FxOpt[]> = useMemo(() => {
    const m = masters ?? {};
    const types = (m.vendor_types ?? []).filter(t => props.kindTab !== 'services' || isServiceType(t.name));
    const states = (m.states ?? []).filter(s => !extras.country.length || extras.country.includes(String(s.country_id ?? '')));
    return {
      type: types.map(t => ({ value: String(t.id), label: t.name })),
      segment: (m.segments ?? []).map(g => ({
        value: String(g.id), label: String(g.title ?? g.name ?? ''),
        seg: { code: g.code ?? undefined, reg: g.regulatory_status ? (isHighReg(g.regulatory_status) ? 'hi' as const : 'lo' as const) : undefined },
      })).filter(o => o.label),
      reg: REG_OPTS,
      country: (m.countries ?? []).map(c => ({ value: String(c.id), label: c.name })),
      state: states.map(s => ({ value: String(s.id), label: s.name })),
      mapped: MAPPED_OPTS,
      since: SINCE_OPTS,
    };
  }, [masters, props.kindTab, extras.country]);
  const extraField = (k: ExtraKey, path: ReactNode, opts?: { wide?: boolean; noSearch?: boolean; menuMinWidth?: number }) => (
    <FxMulti
      label={EXTRA_LABEL[k]} placeholder={`Select ${EXTRA_LABEL[k].toLowerCase()}`}
      open={panel === k} onToggle={() => togglePanel(k)} onClose={() => setPanel(null)}
      loading={mastersLoading && !['reg', 'mapped', 'since'].includes(k)}
      options={extraOpts[k]} selected={extras[k]} onToggleOpt={v => toggleExtra(k, v)} onSet={v => setExtra(k, v)}
      path={path} wide={opts?.wide} noSearch={opts?.noSearch} menuMinWidth={opts?.menuMinWidth}
    />
  );

  const chips = [
    ...catSel.map(k => ({ id: `cat:${k}`, group: 'Category', label: CAT_OPTS.find(o => o.key === k)?.label ?? k, onRemove: () => toggle(catSel, setCatSel, k) })),
    ...compSel.map(k => ({ id: `comp:${k}`, group: 'Compliant Status', label: COMP_OPTS.find(o => o.key === k)?.label ?? k, onRemove: () => toggle(compSel, setCompSel, k) })),
    ...(Object.keys(extras) as ExtraKey[]).flatMap(k => extras[k].map(v => ({
      id: `${k}:${v}`, group: EXTRA_LABEL[k], label: extraOpts[k].find(o => o.value === v)?.label ?? v, onRemove: () => toggleExtra(k, v),
    }))),
  ];
  const clearDraft = () => { setCatSel([]); setCompSel([]); setExtras(NO_EXTRAS); };
  // Show Results: apply the draft, or just close when it is what the list already shows (CS-2324).
  const showResults = () => { if (same) onOpenChange(false); else void apply(); };

  return (
    <div className="prd-filter-wrap">
      {/* The Product list's Filters button (Figma pl-fbtn): sliders tile, label, applied-count badge. */}
      <button
        type="button"
        className={`prd-filter-btn${open || props.active ? ' is-active' : ''}`}
        onClick={() => onOpenChange(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span className="prd-filter-btn__ico">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></svg>
        </span>
        <span>Filters</span>
        {props.active > 0 && <span className="prd-filter-badge">{props.active}</span>}
      </button>

      {/* Filter Suppliers (Figma sfdRender): the Product list's filter drawer and its pieces. It closes only
          from x and Show Results. */}
      {createPortal((
        <>
          <div className={`prd-filter-overlay${open ? ' open' : ''}`} onClick={() => setPanel(null)} aria-hidden={!open} />
          <aside className={`prd-filter-drawer${open ? ' open' : ''}`} role="dialog" aria-modal="true" aria-label="Filter Suppliers"
            aria-hidden={!open} ref={dialogRef} tabIndex={-1} onClick={() => setPanel(null)}>
            <div className="prd-filter-head">
              <span className="prd-filter-head-icon" aria-hidden>{fxSvg(<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />, 18)}</span>
              <div className="prd-filter-head-titles">
                <div className="prd-filter-head-title">Filter Suppliers</div>
                <div className="prd-filter-head-sub">
                  {draftCount ? `${draftCount} filter${draftCount === 1 ? '' : 's'} applied` : 'No filters applied'}
                  {' · '}{shownN ?? '…'} of {grand} {props.scopeLabel.toLowerCase()}
                </div>
              </div>
              <button type="button" className="prd-filter-clear-all" onClick={clearDraft} disabled={!draftCount}>Clear All</button>
              <button type="button" className="prd-filter-icon-btn close" onClick={cancel} aria-label="Close filters" disabled={applying}>
                {fxSvg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 16)}
              </button>
            </div>

            <FxApplied
              chips={chips}
              drawerOpen={open}
              emptyText="Pick options below, then click Show Results to apply them."
              popupSub={props.scopeLabel}
              onClearAll={clearDraft}
            />

            <div className="prd-filter-body">
              <section className={`prd-fx-grp${catSel.includes('star') || catSel.includes('high_risk') || compSel.includes('non_compliant') || extras.reg.includes('high') ? ' is-act' : ''}`}>
                <FxGroupHead title="Quick Filters" sub="One-tap presets for the most common views" path={<polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />} />
                <div className="prd-fx-qgrid">
                  <FxQuick title="Star suppliers" sub="Top-rated, high-volume" count={catCount('star') ?? null}
                    on={catSel.includes('star')} onClick={() => toggle(catSel, setCatSel, 'star')}
                    path={<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />} />
                  <FxQuick title="High risk only" sub="Flagged for closer review" count={catCount('high_risk') ?? null}
                    on={catSel.includes('high_risk')} onClick={() => toggle(catSel, setCatSel, 'high_risk')}
                    path={<><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>} />
                  <FxQuick title="Non compliant" sub="KYC pending or failed" count={compCount('non_compliant') ?? null}
                    on={compSel.includes('non_compliant')} onClick={() => toggle(compSel, setCompSel, 'non_compliant')}
                    path={<><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></>} />
                  <FxQuick title="High regulatory" sub="Deals in high-regulatory segments"
                    on={extras.reg.includes('high')} onClick={() => toggleExtra('reg', 'high')}
                    path={<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></>} />
                </div>
              </section>

              {(() => {
                const classN = catSel.length + extras.type.length + extras.segment.length + extras.reg.length;
                return (
                  <section className={`prd-fx-grp${classN ? ' is-act' : ''}`}>
                    <FxGroupHead title="Classification" sub="Type, segment, regulation and category" count={classN}
                      path={<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>} />
                    <div className="prd-fx-grid">
                      {showType && extraField('type', <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />)}
                      {extraField('segment', <><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></>, { menuMinWidth: 380 })}
                      {extraField('reg', <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />, { noSearch: true })}
                      {/* The last field of an odd row spans it (Figma). */}
                      <FxMulti
                        label="Supplier Category" placeholder="Select supplier category" noSearch wide={!showType}
                        open={panel === 'cat'} onToggle={() => togglePanel('cat')} onClose={() => setPanel(null)}
                        loading={!facets}
                        options={CAT_OPTS.map(o => ({ value: o.key, label: o.label, count: catCount(o.key) }))}
                        selected={catSel} onToggleOpt={v => toggle(catSel, setCatSel, v)} onSet={setCatSel}
                        path={<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />}
                      />
                    </div>
                  </section>
                );
              })()}

              <section className={`prd-fx-grp${extras.country.length + extras.state.length ? ' is-act' : ''}`}>
                <FxGroupHead title="Location" sub="Where the supplier is registered" count={extras.country.length + extras.state.length}
                  path={<><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>} />
                <div className="prd-fx-grid">
                  {extraField('country', <><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /></>)}
                  {extraField('state', <><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>)}
                </div>
              </section>

              <section className={`prd-fx-grp${compSel.length + extras.mapped.length + extras.since.length ? ' is-act' : ''}`}>
                <FxGroupHead title="Compliance & Readiness" sub="Documents, mapping and onboarding" count={compSel.length + extras.mapped.length + extras.since.length}
                  path={<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M9 12l2 2 4-4" /></>} />
                <div className="prd-fx-grid">
                  <FxMulti
                    label="Compliant Status" placeholder="Select compliant status" noSearch
                    open={panel === 'comp'} onToggle={() => togglePanel('comp')} onClose={() => setPanel(null)}
                    loading={!facets}
                    options={COMP_OPTS.map(o => ({ value: o.key, label: o.label, count: compCount(o.key), dot: o.dot }))}
                    selected={compSel} onToggleOpt={v => toggle(compSel, setCompSel, v)} onSet={setCompSel}
                    path={<><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>}
                  />
                  {extraField('mapped', <><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>, { noSearch: true })}
                  {extraField('since', <><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>, { wide: true, noSearch: true })}
                </div>
              </section>
            </div>

            <div className="prd-filter-footer">
              <button type="button" className="prd-fbtn ghost" onClick={clearDraft} disabled={!draftCount || applying}>
                {fxSvg(<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>, 14)}
                Reset
              </button>
              <button type="button" className="prd-fbtn primary" onClick={showResults} disabled={applying} aria-busy={applying || undefined}>
                {fxSvg(<polyline points="20 6 9 17 4 12" />, 14)}
                {applying ? 'Applying…' : <>Show Results <span className="prd-fbtn-cnt">({shownN ?? '…'})</span></>}
              </button>
            </div>
          </aside>
        </>
      ), document.body)}
    </div>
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

/** List columns, in the Figma's order (supplierListView), with the Figma's column widths
    (measured from the design at full width). The supplier type sits under the name. */
const SUPPLIER_COLUMNS = [
  { label: 'Sr. No',                     width: '3.6%' },
  { label: 'Supplier Code',              width: '5.6%' },
  { label: 'Supplier',                   width: '16.3%' },
  { label: 'Supplier Segment',           width: '11.8%' },
  { label: 'Supplier Category',          width: '11.7%' },
  { label: 'Compliant Status',           width: '7%' },
  { label: 'Location',                   width: '8%' },
  { label: 'Contact Person',             width: '10.9%' },
  { label: 'Mapped Products / Services', width: '5.8%' },
  { label: 'Action',                     width: '19.3%' },
] as const;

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
  const [catSel,  setCatSel]  = useState<string[]>([]);
  const [compSel, setCompSel] = useState<string[]>([]);
  const [facets,  setFacets]  = useState<SupplierFacets | null>(null);
  const catParam  = catSel.join(',');
  const compParam = compSel.join(',');
  const activeFilters = catSel.length + compSel.length;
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
    api.get(`/vendors/${id}`)
      .then(() => {
        if (cancelled) return;
        returnToRef.current = returnPath;
        setEditingId(id);
        setEditingStep(null);
        setAddOpen(true);
      })
      .catch((e: any) => {
        if (cancelled) return;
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
  /* The mapped count and the Map action open the same popup (Figma slMapOpen):
     services for a service-provider supplier, products for every other type. */
  const openMapped = (v: Vendor) => (isServiceType(v.type) ? setServicesTarget(v) : setMappedTarget(v));
  const [serviceCounts, setServiceCounts] = useState<Map<string, number>>(new Map());
  const loadServiceCounts = useCallback(() => {
    api.get<{ data?: { supplier_names?: string[] }[] }>('/p2p/services', { params: { per_page: 200 } })
      .then(r => {
        const m = new Map<string, number>();
        for (const s of r.data?.data ?? []) {
          for (const n of s.supplier_names ?? []) { const k = n.trim().toLowerCase(); m.set(k, (m.get(k) ?? 0) + 1); }
        }
        setServiceCounts(m);
      })
      .catch(() => {});
  }, []);
  // Only while service mapping is switched on: off, the list makes no extra call.
  /* Only when a service-provider supplier is on screen (the Material tab never needs the catalog). */
  const hasServiceRows = vendors.some(v => isServiceType(v.type));
  useEffect(() => { if (hasServiceRows) loadServiceCounts(); }, [hasServiceRows, loadServiceCounts]);
  const [segPop, setSegPop] = useState<{ segments: { name: string; reg?: string | null }[]; x: number; y: number; top: number } | null>(null);
  const segPopRef = useRef<HTMLDivElement>(null);
  const [segPopPos, setSegPopPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!segPop) { setSegPopPos(null); return; }
    const el = segPopRef.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, gap = 6, pad = 8;
    const left = Math.max(pad, Math.min(segPop.x, window.innerWidth - w - pad));
    let top = segPop.y;
    if (top + h > window.innerHeight - pad) {
      const above = segPop.top - gap - h;
      top = above >= pad ? above : Math.max(pad, window.innerHeight - h - pad);
    }
    setSegPopPos({ left, top });
  }, [segPop]);

  useEffect(() => {
    const anyOpen = contactsTarget !== null;
    if (!anyOpen) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [segPop, contactsTarget]);

  useEffect(() => {
    if (!segPop) return;
    const close = () => setSegPop(null);
    const onScroll = (e: Event) => {
      const el = e.target as HTMLElement | null;
      if (el && typeof el.closest === 'function' && el.closest('.sl-seg-pop')) return;
      setSegPop(null);
    };
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    return () => { window.removeEventListener('resize', close); window.removeEventListener('scroll', onScroll, true); };
  }, [segPop]);

  const [loading, setLoading] = useState(true);
  const [refetching, setRefetching] = useState(false);
  /** Apply Filters waits on this: resolved when the list request for the new filters finishes. */
  const applyWaitRef = useRef<{ resolve: () => void; token: number | null } | null>(null);
  const [swapping, setSwapping] = useState(false);
  const bootedRef = useRef(false);
  /** "What We Are Doing Here": closed by default (the table gets the room); a click opens it. */
  const [brefOpen, setBrefOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const reqRef = useRef(0);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  /* Rows per page, as on the Product list: 10 by default and the panel is as tall as its rows
     (pager right under the last row, the page scrolls) - no fitting to the screen height. */
  const [rpp, setRpp] = useState(10);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /* While the page (or the table) scrolls, rows sliding under a still mouse must not fire their
     hovers (button lift / scale, row tint, tooltips): each one restyles the page, which is what
     made scrolling stutter. The table ignores the mouse until 150ms after the last scroll, as on
     the Sourcing Tracker. A class on one element and refs, no re-render. */
  useEffect(() => {
    let timer: number | undefined;
    const onScroll = () => {
      const wrap = scrollRef.current?.parentElement;
      if (!wrap) return;
      if (!wrap.classList.contains('is-scrolling')) wrap.classList.add('is-scrolling');
      window.clearTimeout(timer);
      timer = window.setTimeout(() => wrap.classList.remove('is-scrolling'), 150);
    };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => { window.removeEventListener('scroll', onScroll, { capture: true }); window.clearTimeout(timer); };
  }, []);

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
      type:        row.vendor_type?.name ?? 'Pending',
      state:       row.primary_address?.state?.name
                     || row.primary_address?.state_code
                     || '—',
      stateCode:   row.primary_address?.state_code || null,
      city:        row.primary_address?.city ?? '—',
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
      contacts,
    };
  };


  useEffect(() => {
    const next = search.trim();
    if (!next) { setDebouncedSearch(''); return; }
    const t = window.setTimeout(() => setDebouncedSearch(next), 500);
    return () => window.clearTimeout(t);
  }, [search]);

  /* Filter Suppliers works on a draft: these are the filters the list uses (applied), and the
     count a draft would return — same search / scope / tab as the list, one row, total only. */
  const appliedFilters = useMemo(() => ({ cat: catSel, comp: compSel }), [catSel, compSel]);
  const countSuppliersFor = useCallback(async (cat: string[], comp: string[]) => {
    const r = await api.get<any>('/vendors', { params: {
      ...(debouncedSearch ? { q: debouncedSearch } : {}),
      ...(cat.length ? { categories: cat.join(',') } : {}),
      ...(comp.length ? { compliance: comp.join(',') } : {}),
      scope: scopeTab, tab, page: 1, per_page: 1,
    } });
    const b: any = r.data ?? {};
    return Number(b.total ?? b.meta?.total ?? (Array.isArray(b) ? b.length : 0)) || 0;
  }, [debouncedSearch, scopeTab, tab]);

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
    const base = {
      ...(debouncedSearch ? { q: debouncedSearch } : {}),
      ...(catParam  ? { categories: catParam }  : {}),
      ...(compParam ? { compliance: compParam } : {}),
      scope: scopeTab,
      tab,
      ...(kindTab !== 'all' ? { kind: kindTab } : {}),
    };
    try {
      const res = await api.get<any>('/vendors', { params: { ...base, page, per_page: rpp } });
      if (token !== reqRef.current) return;
      const body: any = res.data ?? {};
      const rows: Vendor[] = (Array.isArray(body) ? body : (body.data ?? [])).map(apiToVendor);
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
  }, [page, rpp, debouncedSearch, scopeTab, kindTab, tab, catParam, compParam]);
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
  useEffect(() => { setPage(1); }, [tab, debouncedSearch, scopeTab, kindTab, catParam, compParam]);

  /* The table area's real height (rows + pager) from the last rendered list, read when a swap
     starts, so the swap shimmer holds the same height and the page does not jump. */
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const wrapHRef = useRef<number | null>(null);
  useEffect(() => {
    if (!bootedRef.current) return;
    if (wrapRef.current && wrapRef.current.querySelector('.wl-pager')) wrapHRef.current = wrapRef.current.offsetHeight;
    setSwapping(true);
  }, [scopeTab, kindTab, catParam, compParam, debouncedSearch, page, tab, rpp]);

useEffect(() => {
  if (!allowed) return;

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
}, [allowed]);

  /* QA #49: the Add / Edit form's code (~370 KB JS + CSS) used to download only on the first open
     (Add warmed it on hover, row Edit never did), so that open waited for it. Once the list has
     shown, fetch it - and the Add scope gate - while the browser is idle; opening is then instant.
     Hashed build files, so the browser keeps them for later visits. */
  useEffect(() => {
    if (!allowed || loading) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const warm = () => { warmVendorWizard(); void import('./SupplierScopeGate'); };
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

  return (
    <>
      <Row>
        <Col xs={12}>
         {/* The Customer list's layout (.smc-root): header block in .sup-fig,
             then the .smc-table-card list - same classes, same overrides. */}
         <div className="smc-root sup-list" ref={rootRef}>
          {loading ? <div className="sup-fig"><ShimmerClmMaster cols={11} rows={8} twoTab /></div> : (<>

          <div className="sup-fig">
          <div className="cstrip">
            <span className="cstrip__accent" />
            <span className="cstrip__glow" />
            <span className="cstrip__sheen" />
            <div className="cstrip__left">
              <div className="cstrip__avatar-wrap">
                <div className="cstrip__avatar">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></svg>
                </div>
                <span className="cstrip__online-dot" />
              </div>
              <div>
                <div className="cstrip__title">Supplier Management</div>
                <div className="cstrip__sub">Manage supplier onboarding, compliance verification, and product mapping for procurement readiness.</div>
              </div>
            </div>
            <div className="cstrip__right">
              <button type="button" className="cstrip__action-btn" onClick={() => setImportOpen(true)}>
                <span className="cstrip__action-btn-sheen" />
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
                Import Bulk Suppliers
              </button>
              <button type="button" className="cstrip__action-btn" onPointerEnter={warmVendorWizard} onFocus={warmVendorWizard} onClick={() => { setEditingId(null); setEditingStep(null); setAddScope(null); setScopeGateOpen(true); }}>
                <span className="cstrip__action-btn-sheen" />
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                Add Supplier
              </button>
            </div>
          </div>

          <div className={`bref-box smc-bref ${brefOpen ? '' : 'is-collapsed'}`}>
            <div className="bref-box__header" onClick={() => setBrefOpen(o => !o)}>
              <div className="bref-box__header-ico">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></svg>
              </div>
              <div className="bref-box__header-mid">
                <div className="bref-box__header-row">
                  <div className="bref-box__header-label">Supplier Management</div>
                  <div className="bref-box__header-sep" />
                  <div className="bref-box__header-title">What We Are Doing Here</div>
                </div>
                <div className="bref-box__header-sub">Creating suppliers, verifying compliance, and mapping products for procurement.</div>
              </div>
              <div className="bref-box__header-right">
                <div className="bref-box__toggle">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
                </div>
              </div>
            </div>
            <div className="bref-box__body">
              <div className="bref-item">
                <div className="bref-item__top">
                  <div className="bref-item__ico"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg></div>
                  <span className="bref-item__num">Step 01</span>
                </div>
                <div className="bref-item__title">Create Supplier</div>
                <div className="bref-item__desc">Create supplier profiles and business details.</div>
              </div>
              <div className="bref-item">
                <div className="bref-item__top">
                  <div className="bref-item__ico"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></svg></div>
                  <span className="bref-item__num">Step 02</span>
                </div>
                <div className="bref-item__title">KYC / Due Diligence</div>
                <div className="bref-item__desc">Verify supplier compliance and authenticity.</div>
              </div>
              <div className="bref-item">
                <div className="bref-item__top">
                  <div className="bref-item__ico"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></svg></div>
                  <span className="bref-item__num">Step 03</span>
                </div>
                <div className="bref-item__title">Trade &amp; Compliance Documentation</div>
                <div className="bref-item__desc">Manage licenses, certifications, and procurement documents.</div>
              </div>
              <div className="bref-item">
                <div className="bref-item__top">
                  <div className="bref-item__ico"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg></div>
                  <span className="bref-item__num">Step 04</span>
                </div>
                <div className="bref-item__title">Product Mapping</div>
                <div className="bref-item__desc">Link suppliers with products, pricing, and procurement terms.</div>
              </div>
            </div>
          </div>

          </div>

          {/* .sup-fig stays the ancestor: the category / compliance pills and
              the Refine panel are styled under it. */}
          <div className="sup-fig">
          {/* Panel, toolbar, table and pager = the Product list's (product-list.css). */}
          <div className="prd-panel">
            {/* Toolbar: scope tabs | Filters | search. */}
            <div className="prd-toolbar">
              <div className="prd-scope-tabs" role="tablist">
                {SCOPE_TABS.map(t => (
                  <button key={t.key} type="button" role="tab" aria-selected={scopeTab === t.key} className={`prd-scope-tab${scopeTab === t.key ? ' is-on' : ''}`} onClick={() => switchScope(t.key)}>
                    <span className="prd-scope-tab__ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">{t.icon}</svg></span>
                    <span className="prd-scope-tab__lbl">{t.label}</span>
                    <span className="prd-scope-cnt">{facets?.scope?.[t.key] ?? 0}</span>
                  </button>
                ))}
              </div>
              <div className="prd-toolbar-find">
              <RefineSuppliers
                open={filterOpen}
                onOpenChange={setFilterOpen}
                facets={facets}
                kindTab={kindTab}
                shown={total}
                active={activeFilters}
                applied={appliedFilters}
                onApply={(cat, comp) => new Promise<void>(resolve => {
                  // Nothing changed: nothing to load.
                  if (cat.join() === catSel.join() && comp.join() === compSel.join()) { resolve(); return; }
                  applyWaitRef.current = { resolve, token: null };
                  setCatSel(cat); setCompSel(comp);
                  // Never leave the modal stuck if the request does not come back.
                  window.setTimeout(() => { if (applyWaitRef.current?.resolve === resolve) { applyWaitRef.current = null; resolve(); } }, 15000);
                })}
                countFor={countSuppliersFor}
                scopeLabel={isIntlScope ? 'International Suppliers' : 'Domestic Suppliers'}
              />
              <div className="prd-search">
                <svg className="prd-search-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
                <input
                  type="text"
                  name="supplier-list-search"
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  placeholder="Search by supplier code, name, type, state, country, contact, phone or email…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <Tooltip label="Clear search">
                    <button type="button" className="prd-search-clear" aria-label="Clear search" onClick={() => setSearch('')}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                    </button>
                  </Tooltip>
                )}
              </div>
              </div>
            </div>
            <div className="sup-kinds" role="tablist" aria-label="Supplier type">
              {SUPPLIER_KINDS.map(k => {
                const on = kindTab === k.key;
                const count = kindCounts?.[k.key] ?? (k.key === 'all' && kindTab === 'all' ? total : null);
                return (
                  <button key={k.key} type="button" role="tab" aria-selected={on} className={`sup-kind${on ? ' is-on' : ''}`} onClick={() => { setKindTab(k.key); setPage(1); }}>
                    <span className="sup-kind__ico" aria-hidden><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{KIND_ICON[k.key]}</svg></span>{k.label}
                    {/* 0 until the counts arrive (never a dash), like the Domestic / International tabs. */}
                    <span className="sup-kind__c">{count ?? 0}</span>
                  </button>
                );
              })}
            </div>
            <div className="sup-table-wrap" ref={wrapRef}>
            {loading || swapping ? (
              /* Held to the list's own height while a tab / filter / page swaps.
                 Unbounded, the shimmer grew ~400px past the window, the page
                 scrollbar flashed in, and the Filter button and search box
                 jumped 10px sideways on every tab switch. */
              <div key="swap-shimmer" style={wrapHRef.current ? { height: wrapHRef.current, overflow: 'hidden' } : undefined}>
                <ShimmerTable rows={Math.min(rpp, 12)} cols={11} />
              </div>
            ) : (
              <>
                <div className={`prd-tbl-wrap${refetching ? ' is-refetching' : ''}`} ref={scrollRef}>
                  <table className="prd-tbl sup-tbl">
                    <colgroup>{SUPPLIER_COLUMNS.map(c => <col key={c.label} style={{ width: c.width }} />)}</colgroup>
                    <thead>
                      <tr>{SUPPLIER_COLUMNS.map(c => <th key={c.label}>{c.label}</th>)}</tr>
                    </thead>
                    <tbody>
                      {pageRows.map((v, i) => {
                        const tone = typeTone(v.type);
                        const flag = supplierCategory(v.category);
                        const compliance = complianceTone(v.compliance);
                        const seg = v.segmentItems?.[0];
                        const moreSegs = (v.segmentItems?.length ?? 0) - 1;
                        const hasState = real(v.state) !== '';
                        return (
                          <tr key={v.id} className="prd-tr">
                            <td><span className="prd-sr">{start + i + 1}</span></td>
                            <td>
                              <span className="sup-id">
                                <span className="sup-id__pill">{v.code}</span>
                                {v.createdOn && <span className="sup-id__date">{v.createdOn}</span>}
                              </span>
                            </td>
                            <td>
                              {/* Figma name cell: icon tile, then name / supplier type / location. */}
                              <div className="sup-name">
                                <span className="sup-name__ico">{IcoBuilding}</span>
                                <div className="sup-name__t">
                                  <ClipCell value={v.companyName} className="sup-name__b" />
                                  {v.type && v.type !== 'Pending' && <span className={`sup-type sup-type--${tone}`}><i />{v.type}</span>}
                                  {place(v) && <span className="sup-name__loc">{IcoPin}{place(v)}</span>}
                                </div>
                              </div>
                            </td>
                            <td>
                              {/* The Product list's segment cell: name chip, code, regulatory badge. */}
                              {seg ? (
                                <div className="prd-lseg">
                                  <span className="prd-lseg-b" title={seg.name}>{seg.name}</span>
                                  {seg.code && <b className="prd-lseg-id">{seg.code}</b>}
                                  {seg.reg && <span className={`prd-lreg ${isHighReg(seg.reg) ? 'is-hi' : 'is-lo'}`}><i />{isHighReg(seg.reg) ? 'High' : 'Low'} Regulatory</span>}
                                  {moreSegs > 0 && (
                                    <Tooltip label={`View all ${moreSegs + 1} supplier segments`}>
                                      <button
                                        type="button"
                                        className="sup-more"
                                        onClick={(e) => {
                                          const r = e.currentTarget.getBoundingClientRect();
                                          setSegPop({ segments: v.segmentItems ?? [], x: r.left, y: r.bottom + 6, top: r.top });
                                        }}
                                      >+{moreSegs} more</button>
                                    </Tooltip>
                                  )}
                                </div>
                              ) : <span className="sup-dash">—</span>}
                            </td>
                            <td>
                              {flag
                                ? <CategoryChip category={v.category} />
                                : <Tooltip label="No category set on this supplier yet"><span className="sup-dash">—</span></Tooltip>}
                            </td>
                            <td>
                              {compliance
                                ? <span className={`sup-status ${compliance.cls}`}><i />{compliance.label}</span>
                                : <Tooltip label="No compliance behaviour set on this supplier yet"><span className="sup-dash">—</span></Tooltip>}
                            </td>
                            <td>
                              <div className="sup-loc">
                                <span className="sup-loc__city">
                                  <b>{hasState ? v.state : (v.country || '—')}</b>{hasState && v.country && <>, {v.country}</>}
                                </span>
                                {v.stateCode && !isIntlScope
                                  ? <span className="sup-loc__gst">GST {v.stateCode}</span>
                                  : <span className="sup-nomap">{isIntlScope ? 'GST not applicable' : 'No GST state code'}</span>}
                              </div>
                            </td>
                            <td>
                              {real(v.contactName) ? (
                                <div className="sup-contact">
                                  <b>
                                    <ClipCell value={v.contactName} />
                                    {v.contacts.length > 1 && (
                                      <Tooltip label={`View all ${v.contacts.length} contacts`}>
                                        <button type="button" className="sup-contact__more" onClick={() => setContactsTarget(v)}>+{v.contacts.length - 1}</button>
                                      </Tooltip>
                                    )}
                                  </b>
                                  {real(v.phone) && <span>{IcoPhone}{v.phone}</span>}
                                  {real(v.email) && <span>{IcoMail}<a href={`mailto:${v.email}`} title={v.email}>{v.email}</a></span>}
                                </div>
                              ) : <span className="sup-dash">—</span>}
                            </td>
                            <td>
                              {/* A service-provider supplier counts and opens its SERVICES; every
                                  other type keeps its products. */}
                              {(() => {
                                const svc = isServiceType(v.type);
                                const n = svc ? (serviceCounts.get(v.companyName.trim().toLowerCase()) ?? 0) : v.mappedProducts;
                                const what = svc ? 'services' : 'products';
                                /* Zero opens the same popup too: its empty state offers Map Product / Map Service. */
                                return (
                                  <Tooltip label={n > 0 ? `View mapped ${what}` : `No ${what} mapped yet — click to map`}>
                                    <button type="button" className={`prd-lcnt${n > 0 ? '' : ' is-zero'}`} onClick={() => openMapped(v)}>{n}</button>
                                  </Tooltip>
                                );
                              })()}
                            </td>
                            <td>
                              {/* Figma action set: Edit | Map | View (the Product list's .prd-lact) + Evidence Vault. */}
                              <div className="prd-lacts">
                                <Tooltip label="Edit Supplier">
                                  <button type="button" className="prd-lact prd-lact--edit" aria-label={`Edit ${v.code}`} onClick={() => { setEditingId(v.id); setEditingStep(null); setAddOpen(true); }}>{IcoEdit}</button>
                                </Tooltip>
                                <Tooltip label="Map Product / Service">
                                  <button type="button" className="prd-lact" aria-label={`Map products or services to ${v.code}`} onClick={() => openMapped(v)}>{IcoTag}</button>
                                </Tooltip>
                                <Tooltip label="View Supplier Details">
                                  <button type="button" className="prd-lact" aria-label={`View ${v.code}`} onClick={() => setViewTarget(v)}>{IcoEye}</button>
                                </Tooltip>
                                <button type="button" className="sup-vault" onClick={() => setVaultTarget(vaultTargetOf(v))}>{IcoShield}Evidence Vault</button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {pageRows.length === 0 && <div className="smc-empty py-4">No suppliers found</div>}
                </div>
                <WorklistPager className={`tc-wl-pag prd-wl-pag${refetching ? ' is-refetching' : ''}`} total={total} page={curPage} pageSize={rpp} onPage={setPage} onPageSize={(n) => { setRpp(n); setPage(1); }} pageSizeOptions={[10, 25, 50]} />
              </>
            )}
            </div>
          </div>
          </div>
          </>)}
         </div>
        </Col>
      </Row>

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
          <ImportBulkSuppliers initialScope={scopeTab} onClose={closeImport} />
        </Suspense>
      )}

      {addOpen && (
        <Suspense fallback={null}>
        <AddVendorModal
          vendorId={editingId}
          vendorCodeHint={editingId ? (vendors.find(x => x.id === editingId)?.code ?? null) : null}
          initialStep={editingStep ?? undefined}
          scope={addScope ?? undefined}
          onClose={() => { setAddOpen(false); setEditingId(null); setEditingStep(null); setAddScope(null); returnToRef.current = null; void refresh({ silent: true }); }}
          onSubmit={handleSave}
        />
        </Suspense>
      )}

      {segPop && createPortal(
        <div className="sup-fig sup-list">
          <div className="sl-seg-pop-backdrop" onClick={() => setSegPop(null)} />
          <div
            ref={segPopRef}
            className="sl-seg-pop"
            style={segPopPos ? { left: segPopPos.left, top: segPopPos.top, width: 260 } : { left: -9999, top: 0, width: 260, visibility: 'hidden' }}
          >
            <div className="sl-seg-pop-title">Segments ({segPop.segments.length})</div>
            <div className="sl-seg-pop-list" style={{ maxHeight: 148 }}>
              {segPop.segments.map((s, idx) => (
                <div key={`${s.name}-${idx}`} className={`sl-seg-pop-row ${idx % 2 ? 'alt' : ''}`}>
                  <Tooltip label={s.name}>
                    <span className="sl-seg sl-seg-pop-name">{s.name}</span>
                  </Tooltip>
                  <SegmentBadge status={s.reg} style={{ marginLeft: 'auto', flexShrink: 0 }} />
                </div>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {contactsTarget && (
        <div className="sup-fig sup-list">
          <div className="sc-ov" onClick={(e) => { if (e.target === e.currentTarget) setContactsTarget(null); }}>
            <div className="sc-pop" role="dialog" aria-modal="true">
              <div className="sc-head">
                <div className="sc-head-ico">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
                </div>
                <div className="min-w-0">
                  <div className="sc-title">Contact Persons</div>
                  <div className="sc-sub">{contactsTarget.companyName} — {contactsTarget.contacts.length} contact{contactsTarget.contacts.length !== 1 ? 's' : ''}</div>
                </div>
                <button type="button" className="sc-close" onClick={() => setContactsTarget(null)} aria-label="Close">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                </button>
              </div>
              <div className="sc-body" style={{ maxHeight: 'min(60vh, 392px)' }}>
                {contactsTarget.contacts.map((c, i) => (
                  <div className="sc-row" key={i}>
                    <div className="sc-avatar">{(c.name || '?').trim().charAt(0).toUpperCase()}</div>
                    <div className="min-w-0" style={{ flex: 1 }}>
                      <div className="sc-name">
                        <Tooltip label={c.name} disabled={!c.name || c.name.length <= 30} position="bottom" zIndex={2999999}>
                          <span>{c.name ? (c.name.length > 30 ? `${c.name.slice(0, 30)}…` : c.name) : '—'}</span>
                        </Tooltip>
                        <Tooltip label={c.role} disabled={!c.role || c.role.length <= 18} position="bottom" zIndex={2999999}>
                          <span className={`sc-role ${c.isPrimary ? 'is-primary' : 'is-other'}`}>{c.role && c.role.length > 18 ? `${c.role.slice(0, 18)}…` : c.role}</span>
                        </Tooltip>
                      </div>
                      <div className="sc-meta">
                        {c.phone && <span><i className="ri-phone-line" />{c.phone}</span>}
                        {c.email && <span><i className="ri-mail-line" />{c.email}</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {mappedTarget && (
        <Suspense fallback={null}>
        <MappedProductsViewPopup
          vendorId={mappedTarget.id}
          code={mappedTarget.code}
          name={mappedTarget.companyName}
          segments={mappedTarget.segments}
          segmentIds={(mappedTarget.segmentItems ?? []).map(s => s.id).filter((id): id is number => typeof id === 'number')}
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
            typeName={servicesTarget.type}
            international={!!servicesTarget.country && servicesTarget.country.trim().toLowerCase() !== 'india'}
            onClose={() => setServicesTarget(null)}
            onChanged={loadServiceCounts}
          />
        </Suspense>
      )}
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
            onChanged={() => { void refresh({ silent: true }); loadServiceCounts(); }} />
        </Suspense>
      )}
    </>
  );
}
