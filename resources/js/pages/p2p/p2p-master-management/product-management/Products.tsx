import { Suspense, lazy, useEffect, useMemo, useState, useCallback, useRef, type ReactNode, type CSSProperties } from 'react';
import './product-list.css';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterScrollArea, MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch,
  MasterTable, MasterListEmpty, MasterListEmptyAction, TableFooter, MasterFilterDrawer,
  MkSr, MkStack, MkTag, MkId, MkBadge, MkPill, MkLine, MkLineSep, MkEntity, MkCodeChip, MkClip, MkDash, MkCount, MkSpin, MkActions, MkAction,
  type MasterStep, type MasterTab, type MasterColumn, type MasterFilterValue, type MasterFilterGroup, type MasterQuickFilter,
} from '../../../../components/master-kit';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { readProductMasterBundle, writeProductMasterBundle, isProductMasterBundleJustFetched } from './productBundleCache';
import { coldChainPreset } from './coldChain';
import { saveBlob } from './importTemplate';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import api, { isCanceled } from '../../../../api';
// Popups load on demand (Add Product is large) and are prefetched when idle so opening stays instant.
const loadAddProduct = () => import('./AddProductModal');
const loadProductView = () => import('./ProductView');
const AddProductModal = lazy(loadAddProduct);
const ProductView = lazy(loadProductView);
const ImportBulkProducts = lazy(() => import('./ImportBulkProducts'));
import Tooltip from '../../../../components/ui/Tooltip';
import { formatProductCode } from '../../../../utils/formatProductCode';
import { useBodyClass } from '../../../../utils/useBodyClass';


/* Header icons; header-button icons carry their own size since the kit doesn't size them. */
const svgIco = (children: ReactNode, sw = 2.4, size?: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const PRD_ICO = {
  tag: svgIco(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>, 2.2),
  upload: svgIco(<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></>, 2.4, 14),
  download: svgIco(<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>, 2.4, 14),
  plus: svgIco(<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>, 2.8, 13),
};
/* "What We Are Doing Here" steps. */
const PRD_STEPS: MasterStep[] = [
  { icon: PRD_ICO.plus, title: 'Product Registration', desc: 'Create and manage product master records.' },
  { icon: svgIco(<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>), title: 'Pricing & Sales Configuration', desc: 'Configure pricing, GST, and sales details.' },
  { icon: svgIco(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>), title: 'Quality & Compliance Management', desc: 'Manage quality and regulatory requirements.' },
  { icon: svgIco(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></>), title: 'Supplier Mapping & Sourcing', desc: 'Link products with approved suppliers.' },
  { icon: svgIco(<><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>), title: 'Product Readiness & Activation', desc: 'Approve products for operational use.' },
];
/* Scope tabs; the counts are added at render. */
type ProductScope = 'active' | 'inactive';
const BOX_PATHS = <><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></>;
const PRD_SCOPES: MasterTab<ProductScope>[] = [
  { key: 'active', label: 'Supplier Mapped Products', sub: '(Active Products)', icon: svgIco(BOX_PATHS, 2.1) },
  { key: 'inactive', label: 'Zero Supplier Products', sub: '(Inactive Products)', icon: svgIco(<>{BOX_PATHS}<line x1="2" y1="2" x2="22" y2="22" strokeWidth="2.4" /></>, 2.1) },
];
/* Card / list switch. */
const VIEW_ICO = {
  grid: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>,
  list: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="9" y1="6" x2="21" y2="6" /><line x1="9" y1="12" x2="21" y2="12" /><line x1="9" y1="18" x2="21" y2="18" /><circle cx="4.5" cy="6" r="1.2" /><circle cx="4.5" cy="12" r="1.2" /><circle cx="4.5" cy="18" r="1.2" /></svg>,
};

type Product = {
  apiId: number;
  id: string;
  name: string;
  genericName: string;
  brand: string;
  segment: string;
  segmentReg?: string;
  price: number;
  currency: string;
  hsn: string;
  hazClass: 'HAZ' | 'NON HAZ';
  hazClassName: string;
  gstRate: number;
  vendorCount: number;
  thumb: string;
  images: string[];
  // List view columns
  segCode: string;
  uom: string;
  condition: string;
  packaging: string;
  coldChain: boolean;
  coldMin: number | null;
  coldMax: number | null;
  createdBy: number | null;
  creatorName: string;
  createdAt: string;
};

const THUMB_GRADIENTS = [
  'linear-gradient(135deg,#fef3c7,#fbbf24)',
  'linear-gradient(135deg,#dcfce7,#22c55e)',
  'linear-gradient(135deg,#fef9c3,#eab308)',
  'linear-gradient(135deg,#e0f2fe,#0ea5e9)',
  'linear-gradient(135deg,#fce7f3,#a16207)',
  'linear-gradient(135deg,#fef3c7,#f97316)',
  'linear-gradient(135deg,#fee2e2,#dc2626)',
  'linear-gradient(135deg,#ccfbf1,#0d9488)',
  'linear-gradient(135deg,#fed7aa,#f97316)',
  'linear-gradient(135deg,#1f2937,#374151)',
];

// Each segment gets a colour picked from its name, so all products of a segment match.
const PRODUCT_ACCENTS = ['#16a34a', '#ca8a04', '#eab308', '#f59e0b', '#65a30d', '#d97706', '#84cc16', '#dc2626', '#22c55e', '#a16207', '#0891b2', '#2563eb'];

function segmentAccent(segment: string): string {
  let h = 0;
  for (const ch of segment.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PRODUCT_ACCENTS[h % PRODUCT_ACCENTS.length];
}

function apiToCard(row: Record<string, unknown>): Product {
  const get = <T,>(k: string, fallback: T): T => (row[k] as T) ?? fallback;
  const segObj = row.segment as { title?: string; code?: string; regulatory_status?: string } | null;
  const titleOf = (k: string) => ((row[k] as { title?: string } | null)?.title ?? '');
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
  const hsnObj = row.hsn as { hsn_code?: string } | null;
  const gstObj = row.gst_percentage as { percentage?: number | string } | null;
  const hazClassObj = row.haz_class as { name?: string } | null;
  const vendorMaps = Array.isArray(row.vendor_maps) ? row.vendor_maps : [];
  const idNum = Number(row.id) || 0;
  const primaryUrl = (row.primary_image_url as string | null) || (row.primary_image as string | null) || '';
  const secondaryUrls = Array.isArray(row.secondary_images_url)
    ? (row.secondary_images_url as string[])
    : (Array.isArray(row.secondary_images) ? (row.secondary_images as string[]) : []);
  const images = [primaryUrl, ...secondaryUrls].filter(Boolean);
  return {
    apiId: idNum,
    id: formatProductCode(String(row.product_code ?? `P-${idNum}`)),
    name: get('name', ''),
    genericName: get('generic_name', '') as string,
    brand: get('brand', '—') as string,
    segment: segObj?.title ?? '—',
    segmentReg: segObj?.regulatory_status,
    price: Number(row.total_price ?? row.base_price ?? 0),
    currency: '₹',
    hsn: hsnObj?.hsn_code ?? '—',
    hazClass: String(row.haz_type ?? '').toLowerCase().startsWith('haz') && !String(row.haz_type ?? '').toLowerCase().includes('non') ? 'HAZ' : 'NON HAZ',
    hazClassName: hazClassObj?.name ?? '',
    gstRate: Number(gstObj?.percentage ?? 0),
    vendorCount: row.vendor_count != null ? Number(row.vendor_count) : vendorMaps.length,
    thumb: THUMB_GRADIENTS[idNum % THUMB_GRADIENTS.length],
    images,
    segCode: segObj?.code ?? '',
    uom: titleOf('uom'),
    condition: titleOf('condition'),
    packaging: titleOf('packaging_material'),
    coldChain: !!row.cold_chain,
    coldMin: num(row.cold_chain_temp_min),
    coldMax: num(row.cold_chain_temp_max),
    createdBy: num(row.created_by),
    creatorName: ((row.creator as { name?: string } | null)?.name ?? '') as string,
    createdAt: String(row.created_at ?? ''),
  };
}


const HSN_DESC_MAX = 25;


const CREATED_BUCKETS: Array<{ key: string; label: string }> = [
  { key: 'last_7',  label: 'Last 7 days' },
  { key: 'last_30', label: 'Last 30 days' },
  { key: 'last_90', label: 'Last 90 days' },
  { key: 'older',   label: 'Older' },
  { key: 'custom',  label: 'Custom' },
];

type FilterState = {
  segment: string[];
  hsn: string[];
  hazClass: string[];
  hazType: string[];
  condition: string[];
  /** Product Owner: user ids from GET /products/owners (sent as owner[]). */
  owner: string[];
  createdBucket: string[];
  createdCustomDays: string;
};

const EMPTY_FILTERS: FilterState = {
  segment: [], hsn: [], hazClass: [], hazType: [], condition: [], owner: [], createdBucket: [], createdCustomDays: '',
};

/* The Custom day count rides along as "createdDays" so the kit doesn't count it as a filter. */
const toDraft = (f: FilterState): MasterFilterValue => ({
  segment: f.segment, hsn: f.hsn, hazClass: f.hazClass, hazType: f.hazType, condition: f.condition,
  owner: f.owner, createdBucket: f.createdBucket, createdDays: f.createdCustomDays ? [f.createdCustomDays] : [],
});
const fromDraft = (d: MasterFilterValue): FilterState => {
  const buckets = d.createdBucket ?? [];
  return {
    segment: d.segment ?? [], hsn: d.hsn ?? [], hazClass: d.hazClass ?? [], hazType: d.hazType ?? [],
    condition: d.condition ?? [], owner: d.owner ?? [], createdBucket: buckets,
    // Leaving Custom drops the day count with it.
    createdCustomDays: buckets.includes('custom') ? (d.createdDays?.[0] ?? '') : '',
  };
};

/* Drawer icons: svg children, sized by the kit. */
const FX_ICO = {
  bolt: <polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />,
  alert: <><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>,
  star: <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />,
  cal: <><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>,
  ban: <><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></>,
  grid: <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>,
  tag: <><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>,
  hash: <><line x1="4" y1="9" x2="20" y2="9" /><line x1="4" y1="15" x2="20" y2="15" /><line x1="10" y1="3" x2="8" y2="21" /><line x1="16" y1="3" x2="14" y2="21" /></>,
  shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
  check: <><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>,
  clock: <><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>,
  user: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
  pulse: <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />,
  inbox: <><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>,
  doc: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>,
};
const PRD_QUICK: MasterQuickFilter[] = [
  { key: 'q-haz', title: 'Hazardous only', sub: 'Products with a haz class', icon: FX_ICO.alert, field: 'hazType', value: 'HAZ' },
  { key: 'q-top', title: 'Top scored', sub: 'Score 80 – 100', icon: FX_ICO.star, field: 'score', frozen: true },
  { key: 'q-month', title: 'Added this month', sub: 'Created in last 30 days', icon: FX_ICO.cal, field: 'createdBucket', value: 'last_30' },
  { key: 'q-inward', title: 'No inward yet', sub: 'Zero inward receipts', icon: FX_ICO.ban, field: 'inward', frozen: true },
];
/* Not available yet: shown locked. */
const PRD_PERF_GROUP: MasterFilterGroup = {
  key: 'perf', title: 'Performance & Activity', sub: 'Quality score, inward and invoice volume', icon: FX_ICO.pulse, fields: [
    { key: 'score', label: 'Product Score Range', icon: FX_ICO.star, options: [], frozen: true },
    { key: 'inward', label: 'Inward Count Per Product', icon: FX_ICO.inbox, options: [], frozen: true },
    { key: 'invoice', label: 'Invoice Count Per Product', icon: FX_ICO.doc, options: [], frozen: true, wide: true },
  ],
};
/* Creation date: "Custom" opens a "Last [N] days" box under the options. */
const customDays = (d: MasterFilterValue) => d.createdDays?.[0] ?? '';
const CREATED_EXTRA = (d: MasterFilterValue, set: (key: string, values: string[]) => void) => (d.createdBucket ?? []).includes('custom') ? (
  <div className="prd-filter-days">
    <span>Last</span>
    <input
      type="text" inputMode="numeric" value={customDays(d)} placeholder="e.g. 10" aria-label="Number of days" autoFocus
      onChange={e => { const digits = e.target.value.replace(/\D/g, '').slice(0, 4); set('createdDays', digits ? [digits] : []); }}
    />
    <span>days</span>
  </div>
) : null;

export default function Products() {
  const { user } = useAuth();
  const allowed = user?.user_type === 'branch_user' || user?.user_type === 'employee';
  const isSalesDept = (user?.department || '').trim().toLowerCase() === 'sales';
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const vendorFilterId   = searchParams.get('vendor_id');
  const vendorFilterCode = searchParams.get('vendor_code') ?? '';
  const vendorFilterName = searchParams.get('vendor_name') ?? '';

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusTab, setStatusTab] = useState<ProductScope>('active');
  const [segment] = useState('All Segments');
  const [statusFilter] = useState('All Status');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [sort] = useState<'recent' | 'price-asc' | 'price-desc' | 'rating'>('recent');
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const closeImport = useCallback(() => setImportOpen(false), []);

  useBodyClass('prd-list-on');   // page scope for this page's CSS

  // Warm the popup chunks once the browser is idle, so the first open does not wait on a download.
  useEffect(() => {
    const warm = () => { void loadAddProduct(); void loadProductView(); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) { const id = w.requestIdleCallback(warm); return () => w.cancelIdleCallback?.(id); }
    const t = window.setTimeout(warm, 1500);
    return () => window.clearTimeout(t);
  }, []);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [supplierOnly, setSupplierOnly] = useState(false);
  const [booting, setBooting] = useState<{ id: number; act: 'Edit' | 'Suppliers' } | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  /** Set when the Edit form was opened from the View, so closing the View reloads the list. */
  const viewChangedRef = useRef(false);

  const [filterOpen, setFilterOpen] = useState(false);
  // The drawer keeps its own draft and hands it over on Show Results.
  const [appliedFilters, setAppliedFilters] = useState<FilterState>(EMPTY_FILTERS);

  const [segmentOpts, setSegmentOpts]   = useState<string[]>([]);
  /* Segment name -> regulatory status (bundle) and -> code (/clm/segments; the bundle has no code). */
  const [segmentReg, setSegmentReg]     = useState<Record<string, string>>({});
  const [segmentCodes, setSegmentCodes] = useState<Record<string, string>>({});
  // True until the master bundle first arrives; filter dropdowns show a shimmer meanwhile.
  const [mastersLoading, setMastersLoading] = useState(() => !readProductMasterBundle());
  const [hsnOpts,     setHsnOpts]       = useState<string[]>([]);
  const [conditionOpts, setConditionOpts] = useState<string[]>([]);
  const [hazClassOpts, setHazClassOpts] = useState<string[]>([]);
  // Product Owner options, re-fetched whenever the drawer opens so they stay current.
  const [ownerOpts, setOwnerOpts] = useState<Array<{ id: string; name: string }>>([]);
  const [ownersLoading, setOwnersLoading] = useState(true);
  const [hsnDescs, setHsnDescs] = useState<Record<string, string>>({});

  const hsnLabel = useCallback((code: string) => {
    const desc = hsnDescs[code];
    if (!desc) return code;
    const short = desc.length > HSN_DESC_MAX
      ? `${desc.slice(0, HSN_DESC_MAX).trimEnd()}…`
      : desc;
    return `${code} - ${short}`;
  }, [hsnDescs]);

  useEffect(() => {
    type IdRow = { id: number | string; status?: string | null };
    type Bundle = {
      segments: Array<IdRow & { title?: string | null; name?: string | null; regulatory_status?: string | null }>;
      hsn_codes: Array<IdRow & { hsn_code?: string | null; description?: string | null }>;
      conditions: Array<IdRow & { title?: string | null }>;
      haz_class: Array<IdRow & { name?: string | null }>;
    };

    const dedupe = (arr: string[]): string[] => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const v of arr) {
        if (!seen.has(v)) { seen.add(v); out.push(v); }
      }
      return out;
    };

    const applyBundle = (b: Bundle) => {
      const seg  = (b.segments  ?? []).map(r => r.title ?? r.name ?? '').filter(Boolean);
      const hsn  = (b.hsn_codes ?? []).map(r => r.hsn_code ?? '').filter(Boolean);
      const hsnDesc: Record<string, string> = {};
      (b.hsn_codes ?? []).forEach(r => {
        const code = (r.hsn_code ?? '').trim();
        const desc = (r.description ?? '').trim();
        if (code && desc && !hsnDesc[code]) hsnDesc[code] = desc;
      });
      const cond = (b.conditions ?? []).map(r => r.title ?? '').filter(Boolean);
      const haz  = (b.haz_class ?? []).map(r => r.name ?? '').filter(Boolean);
      if (seg.length)  setSegmentOpts(dedupe(seg));
      const reg: Record<string, string> = {};
      (b.segments ?? []).forEach(r => { const n = r.title ?? r.name; if (n && r.regulatory_status) reg[n] = r.regulatory_status; });
      setSegmentReg(reg);
      if (hsn.length)  setHsnOpts(dedupe(hsn));
      if (Object.keys(hsnDesc).length) setHsnDescs(hsnDesc);
      if (cond.length) setConditionOpts(dedupe(cond));
      if (haz.length)  setHazClassOpts(dedupe(haz));
    };

    // Users without access see the "not allowed" screen: no masters download for them.
    if (!allowed) return;
    (async () => {
      const cached = readProductMasterBundle<Bundle>();
      if (cached) { applyBundle(cached); setMastersLoading(false); }
      // Fetched a moment ago (this page or the form): no second download.
      if (cached && isProductMasterBundleJustFetched()) return;
      try {
        const res = await api.get<Bundle>('/products/master-bundle');
        applyBundle(res.data);
        writeProductMasterBundle(res.data);
      } catch {  } finally {
        setMastersLoading(false);
      }
    })();
  }, [allowed]);

  // Product owners: fetched once, the first time the drawer opens (retried on the next open if it failed).
  const ownersAsked = useRef(false);
  useEffect(() => {
    if (!filterOpen || ownersAsked.current) return;
    ownersAsked.current = true;
    let alive = true;
    let done = false;
    api.get<{ data?: Array<{ id: number; name: string }> }>('/products/owners')
      .then(res => { if (alive) setOwnerOpts((res.data.data ?? []).map(o => ({ id: String(o.id), name: o.name }))); })
      .catch(() => { ownersAsked.current = false; /* the owner list just stays empty */ })
      .finally(() => { done = true; if (alive) setOwnersLoading(false); });
    // Drawer closed before the answer came: ask again next time.
    return () => { alive = false; if (!done) ownersAsked.current = false; };
  }, [filterOpen]);

  // Segment codes: fetched once, the first time the drawer opens.
  const segCodesAsked = useRef(false);
  useEffect(() => {
    if (!filterOpen || segCodesAsked.current) return;
    segCodesAsked.current = true;
    api.get<{ data?: Array<{ name?: string; code?: string }> }>('/clm/segments', { params: { lite: 1 } })
      .then(res => {
        const m: Record<string, string> = {};
        (res.data.data ?? []).forEach(s => { if (s.name && s.code) m[s.name] = s.code; });
        setSegmentCodes(m);
      })
      .catch(() => { segCodesAsked.current = false; /* menu still works without codes */ });
  }, [filterOpen]);

  const countFilters = (f: FilterState) => {
    let n = 0;
    Object.entries(f).forEach(([key, v]) => {
      if (key === 'createdCustomDays') return;
      if (Array.isArray(v)) n += v.length;
      else if (typeof v === 'string' && v.trim()) n += 1;
    });
    return n;
  };
  const appliedFilterCount = useMemo(() => countFilters(appliedFilters), [appliedFilters]);


  useEffect(() => {
    const id = 'sm-products-fonts';
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id; link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700;800&family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
  }, []);

  /* The search box hands over the trimmed search once typing pauses. */
  const [debouncedQ, setDebouncedQ] = useState('');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  // As many placeholders as rows on screen, so a refresh doesn't make the page jump while typing.
  const shimmerRows = products.length ? products.length : Math.min(pageSize, 10);

  const [total, setTotal] = useState(0);

  const [stats, setStats] = useState({ active: 0, inactive: 0 });

  // search / status / supplier / segment from the toolbar (always live)
  const baseParams = useMemo(() => {
    const p: Record<string, string | string[]> = {};
    if (debouncedQ) p.q = debouncedQ;
    if (statusFilter !== 'All Status') p.status = statusFilter.toLowerCase();
    if (vendorFilterId) p.vendor_id = vendorFilterId;
    if (segment !== 'All Segments') p.segment_eq = segment;
    return p;
  }, [debouncedQ, segment, statusFilter, vendorFilterId]);

  // drawer filters -> API params (used for the applied set and for the Show Results preview)
  const filterParams = (f: FilterState) => {
    const p: Record<string, string | string[]> = {};
    if (f.segment.length)   p.segment   = f.segment;
    if (f.hsn.length)       p.hsn       = f.hsn;
    if (f.condition.length) p.condition = f.condition;
    if (f.hazClass.length)  p.haz_class = f.hazClass;
    if (f.hazType.length)   p.haz_type  = f.hazType;
    if (f.owner.length)     p.owner     = f.owner;
    const buckets = f.createdBucket.flatMap(key => {
      if (key !== 'custom') return [key];
      const days = parseInt(f.createdCustomDays.trim(), 10);
      return days > 0 ? [`last:${days}`] : [];
    });
    if (buckets.length) p.created_bucket = buckets;
    return p;
  };

  const listParams = useMemo(() => ({ ...baseParams, ...filterParams(appliedFilters) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseParams, appliedFilters]);

  // Show Results (N) for a draft: a count-only request with the same scope.
  const countProducts = (draft: MasterFilterValue) =>
    api.get<{ total?: number }>('/products', {
      params: { ...baseParams, ...filterParams(fromDraft(draft)), supplier: statusTab === 'active' ? 'mapped' : 'zero', page: 1, per_page: 1 },
    }).then(res => Number(res.data?.total ?? 0) || 0);

  // Search is already debounced above; toolbar and drawer changes are single clicks, so they apply at once.
  const appliedParams = listParams;

  /* A new search, filter, tab or sort goes back to page 1 in the same render (not in a later effect),
     so the list is fetched once with the new filters instead of once for the old page and again for page 1. */
  const pageResetKey = JSON.stringify([listParams, statusTab, sort]);
  const [lastResetKey, setLastResetKey] = useState(pageResetKey);
  if (lastResetKey !== pageResetKey) {
    setLastResetKey(pageResetKey);
    setPage(1);
  }

  // Export uses the same filters, tab and sort as the list on screen.
  const [exporting, setExporting] = useState(false);
  const exportList = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await api.get<Blob>('/products/export', {
        responseType: 'blob',
        params: { ...appliedParams, supplier: statusTab === 'active' ? 'mapped' : 'zero', sort, format: 'xlsx' },
      });
      const cd = String(res.headers?.['content-disposition'] ?? '');
      const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
      const name = m ? decodeURIComponent(m[1]) : `Products_${new Date().toISOString().slice(0, 10)}.xlsx`;
      saveBlob(res.data, name);
      toast.success('Export ready', `${name} has been downloaded.`);
    } catch {
      toast.error('Export failed', 'Could not export the products. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const listReqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!allowed) return;
    const token = ++listReqRef.current;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    setLoading(true);
    try {
      const res = await api.get<{
        data?: Record<string, unknown>[];
        total?: number;
        counts?: { active?: number; inactive?: number };
      }>('/products', {
        signal: controller.signal,
        params: {
          ...appliedParams,
          supplier: statusTab === 'active' ? 'mapped' : 'zero',
          sort,
          page,
          per_page: pageSize,
        },
      });
      if (token !== listReqRef.current) return;
      const body = res.data ?? {};
      setProducts((Array.isArray(body.data) ? body.data : []).map(apiToCard));
      setTotal(Number(body.total ?? 0) || 0);
      setStats({
        active:   Number(body.counts?.active) || 0,
        inactive: Number(body.counts?.inactive) || 0,
      });
    } catch (err) {
      if (token !== listReqRef.current || isCanceled(err)) return;
      setProducts([]);
      setTotal(0);
    } finally {
      if (token === listReqRef.current) setLoading(false);
    }
  }, [allowed, appliedParams, statusTab, sort, page, pageSize]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => () => listAbortRef.current?.abort(), []);

  useEffect(() => {
    if (detailId == null) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [detailId]);


  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  if (!allowed) {
    return (
      <div className="prd-root">
        <div className="prd-noaccess">
          <div className="prd-noaccess-icon">
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2"><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></svg>
          </div>
          <div className="prd-noaccess-title">Branch / Employee only</div>
          <div className="prd-noaccess-desc">The Products module is available only to branch users and employees. Ask your branch admin for access.</div>
        </div>
      </div>
    );
  }

  const handleEdit = (p: Product) => {
    setSupplierOnly(false);
    setBooting({ id: p.apiId, act: 'Edit' });
    setEditingId(p.apiId);
    setAddOpen(true);
  };

  const handleSuppliers = (p: Product) => {
    setSupplierOnly(true);
    setBooting({ id: p.apiId, act: 'Suppliers' });
    setEditingId(p.apiId);
    setAddOpen(true);
  };

  const onProductAction = (p: Product, act: string) => {
    if (act === 'View')            setDetailId(p.apiId);
    else if (act === 'Edit')       handleEdit(p);
    else if (act === 'Suppliers')  handleSuppliers(p);
    else                           toast.info(act, `${act}: ${p.name}`);
  };
  const columns = productColumns({
    start: (page - 1) * pageSize,
    me: user ? { id: user.id, name: user.name } : null,
    canViewSuppliers: !isSalesDept,
    booting,
    onAction: onProductAction,
  });

  return (
    <MasterPage className="prd-root" busy={exporting}>
      <MasterHeader
        icon={PRD_ICO.tag}
        title="Product Management"
        subtitle="Create and manage products with pricing, compliance, quality controls, and supplier mapping for procurement and sales readiness."
        actions={<>
          <MasterHeaderButton ghost onClick={() => setImportOpen(true)}>{PRD_ICO.upload}Import Bulk Products</MasterHeaderButton>
          <Tooltip label={total ? `Download the ${total} product${total === 1 ? '' : 's'} in this list as Excel` : 'No products to export'}>
            <MasterHeaderButton onClick={exportList} disabled={exporting || !total} aria-busy={exporting || undefined}>
              {exporting ? <MkSpin /> : PRD_ICO.download}
              {exporting ? 'Exporting…' : 'Export All Products'}
            </MasterHeaderButton>
          </Tooltip>
          <MasterHeaderButton onClick={() => { setEditingId(null); setAddOpen(true); }}>{PRD_ICO.plus}Add Product</MasterHeaderButton>
        </>}
        brief={{
          label: 'Product Management',
          subtitle: 'Manage product master records, pricing, compliance requirements, quality standards, and supplier mapping to ensure procurement, sales, and operational readiness.',
          steps: PRD_STEPS,
        }}
      />

      <MasterPanel className="prd-panel">
      <MasterToolbar
        className="prd-toolbar-kit"
        tabs={
          <MasterTabs<ProductScope>
            ariaLabel="Product scope"
            value={statusTab}
            onChange={setStatusTab}
            tabs={PRD_SCOPES.map(t => ({ ...t, count: stats[t.key] }))}
          />
        }
      >
        <MasterFilterButton count={appliedFilterCount} onClick={() => setFilterOpen(true)} title="Filter products" aria-label="Open filters" />
        <MasterSearch
          name="product-list-search"
          value={debouncedQ}
          onSearch={setDebouncedQ}
          placeholder="Search products by code, name, HSN or segment…"
        />
        <div className="prd-viewsw" role="tablist" aria-label="Product view">
          {(['grid', 'list'] as const).map(v => (
            <Tooltip key={v} label={v === 'grid' ? 'Card view' : 'List view'}>
              <button type="button" role="tab" aria-selected={view === v} aria-label={v === 'grid' ? 'Card view' : 'List view'} className={`prd-viewsw__b${view === v ? ' is-on' : ''}`} onClick={() => setView(v)}>
                {VIEW_ICO[v]}
              </button>
            </Tooltip>
          ))}
        </div>
      </MasterToolbar>

      {vendorFilterId && (
        <div className="prd-vendor-banner">
          <i className="ri-links-line" />
          <span className="prd-vendor-banner-text">
            Showing products mapped to supplier
            {' '}<strong>{vendorFilterCode || `#${vendorFilterId}`}</strong>
            {vendorFilterName && <> — <strong>{vendorFilterName}</strong></>}
          </span>
          <button
            type="button"
            className="prd-vendor-banner-clear"
            onClick={() => setSearchParams({})}
          >
            <i className="ri-close-line" />
            Clear filter
          </button>
        </div>
      )}

      <MasterScrollArea>
        {loading ? (
          view === 'grid' ? (
            <div className="prd-grid">
              {Array.from({ length: shimmerRows }).map((_, i) => <ProductCardShimmer key={i} />)}
            </div>
          ) : (
            <MasterTable columns={SHIM_COLUMNS} rows={Array.from({ length: shimmerRows }, (_, i) => i)} rowKey={i => i} className="prd-mtbl is-shim" empty="" />
          )
        ) : products.length === 0 ? (
          <MasterListEmpty icon={IcoBox} title={vendorFilterId ? 'No products mapped to this supplier yet' : 'No products found'}>
            {vendorFilterId
              ? <>Open any product and map {vendorFilterCode || 'this supplier'} on Step 2 — or <MasterListEmptyAction onClick={() => setSearchParams({})}>clear the filter</MasterListEmptyAction> to browse all products.</>
              : <>Try clearing filters, or use <MasterListEmptyAction onClick={() => { setEditingId(null); setAddOpen(true); }}>Add Product</MasterListEmptyAction> to create a new one.</>}
          </MasterListEmpty>
        ) : view === 'grid' ? (
          <div className="prd-grid">
            {products.map(p => (
              <ProductCard
                key={p.apiId}
                product={p}
                canViewSuppliers={!isSalesDept}
                busyAction={booting?.id === p.apiId ? booting.act : null}
                onAction={act => onProductAction(p, act)}
              />
            ))}
          </div>
        ) : (
          <MasterTable columns={columns} rows={products} rowKey={p => p.apiId} className="prd-mtbl" empty="" />
        )}
      </MasterScrollArea>
      {/* Pinned under the rows: only the rows scroll, the pager stays at the bottom of the screen. */}
      <TableFooter unit={total === 1 ? 'product' : 'products'}
        total={total}
        page={page}
        pageSize={pageSize}
        onPage={setPage}
        onPageSize={n => { setPageSize(n); setPage(1); }}
        pageSizeOptions={PAGE_SIZE_OPTIONS}
        loading={loading && products.length === 0}
      />
      </MasterPanel>

      {addOpen && (
        <Suspense fallback={null}>
          <AddProductModal
            productId={editingId}
            supplierOnly={supplierOnly}
            onReady={() => setBooting(null)}
            onClose={() => { setAddOpen(false); setEditingId(null); setSupplierOnly(false); setBooting(null); }}
            onSaved={(id, finalised) => {
              refresh();
              if (finalised) { setAddOpen(false); setEditingId(null); setSupplierOnly(false); setBooting(null); }
              else           { setEditingId(id); }
            }}
          />
        </Suspense>
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ImportBulkProducts onClose={closeImport} onImported={refresh} />
        </Suspense>
      )}

      {/* Styles ship with the ProductView chunk, so it renders only once loaded (no unstyled frame). */}
      {detailId != null && createPortal((
        <Suspense fallback={null}>
          <div className="prd-detail-overlay">
            <div className="prd-detail-modal">
              <ProductView
                productId={detailId}
                onChanged={() => { viewChangedRef.current = true; }}
                onClose={() => {
                  setDetailId(null);
                  // Reload only if the Edit form was opened from the View; a look-only visit changes nothing.
                  if (viewChangedRef.current) { viewChangedRef.current = false; refresh(); }
                }}
              />
            </div>
          </div>
        </Suspense>
      ), document.body)}

      <MasterFilterDrawer
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filter Products"
        scopeLabel={statusTab === 'active' ? 'Supplier Mapped Products' : 'Zero Supplier Products'}
        total={stats[statusTab]}
        applied={toDraft(appliedFilters)}
        resultCount={total}
        onApply={d => setAppliedFilters(fromDraft(d))}
        countFor={countProducts}
        quick={PRD_QUICK}
        groups={[
          {
            key: 'cls', title: 'Classification', sub: 'Segment, tariff code and hazard', icon: FX_ICO.grid, fields: [
              {
                key: 'segment', label: 'Product Segment', placeholder: 'Select segment', icon: FX_ICO.tag, loading: mastersLoading, menuMinWidth: 380,
                options: segmentOpts.filter(o => o !== 'All Segments').map(o => ({
                  value: o, label: o,
                  seg: { code: segmentCodes[o], reg: segmentReg[o] ? (isHighReg(segmentReg[o]) ? 'hi' as const : 'lo' as const) : undefined },
                })),
              },
              {
                key: 'hsn', label: 'HSN / SAC Code', placeholder: 'Select hsn / sac code', icon: FX_ICO.hash, loading: mastersLoading,
                options: hsnOpts.map(o => ({ value: o, label: hsnLabel(o), tip: hsnDescs[o] ? `${o} - ${hsnDescs[o]}` : undefined, mono: true })),
              },
              {
                key: 'hazClass', label: 'Haz Classification', placeholder: 'Select haz classification', icon: FX_ICO.shield, loading: mastersLoading,
                empty: 'No haz classifications available',
                options: hazClassOpts.map(o => ({ value: o, label: o, dot: HAZ_DOT })),
              },
              {
                key: 'condition', label: 'Product Condition', placeholder: 'Select condition', icon: FX_ICO.check, loading: mastersLoading,
                options: conditionOpts.map(o => ({ value: o, label: o, dot: conditionDot(o) })),
              },
            ],
          },
          {
            key: 'own', title: 'Ownership & Timeline', sub: 'Who owns it and when it was added', icon: FX_ICO.clock, fields: [
              {
                key: 'owner', label: 'Product Owner', placeholder: 'Select product owner', icon: FX_ICO.user, loading: ownersLoading,
                empty: 'No product owners yet',
                options: ownerOpts.map(o => ({ value: o.id, label: o.name })),
              },
              {
                key: 'createdBucket', label: 'Product Creation Date', placeholder: 'Select creation date', icon: FX_ICO.cal, noSearch: true,
                options: CREATED_BUCKETS.map(b => ({ value: b.key, label: b.label })),
                labelFor: (v, d) => (v === 'custom' && customDays(d) ? `Last ${customDays(d)} days` : undefined),
                extra: CREATED_EXTRA,
              },
            ],
          },
          PRD_PERF_GROUP,
        ]}
      />
    </MasterPage>
  );
}

/* Segment regulatory status is stored as "highly" / "less". */
const isHighReg = (s?: string | null) => String(s ?? '').toLowerCase().startsWith('high');

/* Option status dots: every haz class is red; unknown conditions fall back to slate. */
const HAZ_DOT = '#dc2626';
const CONDITION_DOT: Record<string, string> = { new: '#0891b2', refurbished: '#d97706', used: '#64748b' };
const conditionDot = (o: string) => CONDITION_DOT[o.trim().toLowerCase()] ?? '#94a3b8';

// 10 cards a page (two rows of five).
const PAGE_SIZE = 10;
const PAGE_SIZE_OPTIONS = [10, 25, 50];

function ProductCard(props: {
  product: Product;
  canViewSuppliers?: boolean;
  busyAction?: 'Edit' | 'Suppliers' | null;
  onAction: (label: string) => void;
}) {
  const { product, onAction, canViewSuppliers = true, busyAction = null } = props;
  const editBusy = busyAction === 'Edit';
  const supBusy  = busyAction === 'Suppliers';
  const [imgOk, setImgOk] = useState(true);
  const accent = segmentAccent(product.segment ?? '');
  const img = product.images[0] || '';
  const isActive = product.vendorCount > 0;
  const suppliers = product.vendorCount;
  const showImg = !!img && imgOk;

  return (
    <div className="prd-pcard" style={{ '--acc': accent } as CSSProperties}>
      <div className="prd-pcard-thumb" onClick={() => onAction('View')} style={{ cursor: 'pointer' }}>
        {showImg ? (
          <img className="prd-pcard-img" src={img} alt={product.name} loading="lazy" decoding="async" onError={() => setImgOk(false)} />
        ) : (
          <span className="prd-pcard-thumb-ico">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg>
          </span>
        )}
        <span className="prd-pcard-thumb-grad" />
        {(() => {
          const seg = product.segment ?? '';
          const SEG_MAX = 15;
          const short = seg.length > SEG_MAX ? `${seg.slice(0, SEG_MAX).trimEnd()}…` : seg;
          const badge = (
            <span className="prd-pcard-thumb-seg">{short}</span>
          );
          return seg.length > SEG_MAX ? <Tooltip label={seg}>{badge}</Tooltip> : badge;
        })()}
        <span className={`prd-pcard-status prd-pcard-status--${isActive ? 'active' : 'inactive'}`}>
          <span className="prd-pcard-status-dot" />{isActive ? 'Active' : 'Inactive'}
        </span>
        <Tooltip label={editBusy ? 'Opening edit form...' : 'Edit product'}>
          <button
            type="button"
            className={`prd-pcard-edit${editBusy ? ' is-busy' : ''}`}
            aria-label="Edit product"
            aria-busy={editBusy}
            disabled={busyAction != null}
            onClick={(e) => { e.stopPropagation(); onAction('Edit'); }}
          >
            {editBusy
              ? <MkSpin />
              : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>}
          </button>
        </Tooltip>
      </div>

      <div className="prd-pcard-body">
        <Tooltip label={`${product.id} | ${product.name}`}>
          <div className="prd-pcard-title" onClick={() => onAction('View')} style={{ cursor: 'pointer' }}>
            <span className="prd-pcard-code">{product.id}</span>
            <span className="prd-pcard-sep">|</span>
            <span className="prd-pcard-nm">{product.name}</span>
          </div>
        </Tooltip>

        <div className="prd-pcard-info">
          <span className="prd-pcard-info-item"><span className="prd-pcard-info-k">HSN</span><span className="prd-pcard-info-v">{product.hsn}</span></span>
          <span className="prd-pcard-info-div" />
          <span className="prd-pcard-info-item"><span className="prd-pcard-info-k">GST</span><span className="prd-pcard-info-v">{product.gstRate}%</span></span>
          <span className="prd-pcard-info-div" />
          {canViewSuppliers ? (
            <Tooltip label={supBusy ? 'Opening mapped suppliers...' : suppliers > 0 ? 'View mapped suppliers' : 'Map a supplier to this product'}>
              <button
                type="button"
                className={`prd-pcard-info-item prd-pcard-info-item--supplier prd-pcard-info-item--link${supBusy ? ' is-busy' : ''}`}
                aria-busy={supBusy}
                disabled={busyAction != null}
                onClick={(e) => { e.stopPropagation(); onAction('Suppliers'); }}
              >
                {supBusy
                  ? <MkSpin />
                  : <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></svg>}
                {suppliers} Supplier{suppliers !== 1 ? 's' : ''}
              </button>
            </Tooltip>
          ) : (
            <span className="prd-pcard-info-item prd-pcard-info-item--supplier">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></svg>
              {suppliers} Supplier{suppliers !== 1 ? 's' : ''}
            </span>
          )}
        </div>

        <div className="prd-pcard-line3">
          {product.hazClass === 'HAZ' ? (
            <Tooltip label={product.hazClassName ? `Hazardous: ${product.hazClassName}` : 'Hazardous'}>
            <span className="prd-pcard-haz prd-pcard-haz--yes">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
              <span className="prd-pcard-haz-txt">{product.hazClassName ? `Hazardous: ${product.hazClassName}` : 'Hazardous'}</span>
            </span>
            </Tooltip>
          ) : (
            <Tooltip label="Non-Hazardous">
            <span className="prd-pcard-haz prd-pcard-haz--no">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
              <span className="prd-pcard-haz-txt">Non-Hazardous</span>
            </span>
            </Tooltip>
          )}
        </div>
      </div>

      <div className="prd-pcard-foot">
        <button type="button" className="prd-pcard-cta prd-pcard-cta--wish" onClick={() => onAction('Wishlist')}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" /></svg>
          Add to Wishlist
        </button>
        <button type="button" className="prd-pcard-cta prd-pcard-cta--cart" onClick={() => onAction('Cart')}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="21" r="1.4" /><circle cx="19" cy="21" r="1.4" /><path d="M2.5 3h2.2l2.6 12.6a1.6 1.6 0 0 0 1.6 1.3h8.7a1.6 1.6 0 0 0 1.6-1.25l1.6-7.55H6" /></svg>
          Add to Cart
        </button>
      </div>
    </div>
  );
}

// ── List view ──
const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};
const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const fmtTemp = (v: number | null) => (v == null ? '' : `${Number.isInteger(v) ? v : v.toFixed(1)}°C`);

const IcoTag = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></svg>;
const IcoBox = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg>;
const IcoUser = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>;

const ACT_ICO = {
  edit: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>,
  view: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>,
  cart: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="21" r="1.4" /><circle cx="19" cy="21" r="1.4" /><path d="M2.5 3h2.2l2.6 12.6a1.6 1.6 0 0 0 1.6 1.3h8.7a1.6 1.6 0 0 0 1.6-1.25l1.6-7.55H6" /></svg>,
  wish: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" /></svg>,
  haz: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>,
  safe: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>,
};

/** Photo + name, generic name and code · HSN · GST. */
function ProductCell({ p }: { p: Product }) {
  const [imgOk, setImgOk] = useState(true);
  return (
    <MkEntity title={p.name} maxChars={34}
      icon={p.images[0] && imgOk
        ? <img src={p.images[0]} alt="" loading="lazy" decoding="async" onError={() => setImgOk(false)} />
        : IcoBox}>
      {p.genericName && <MkLine teal icon={IcoTag}><MkClip text={p.genericName} max={34} /></MkLine>}
      <MkLine kv><MkCodeChip>{p.id}</MkCodeChip><em>HSN</em>{p.hsn}<MkLineSep /><em>GST</em>{p.gstRate}%</MkLine>
    </MkEntity>
  );
}

const textCell = (v?: string | null) => (v ? <span className="prd-ltxt">{v}</span> : <MkDash />);

type ListCtx = {
  /** Sr. No of the first row on this page, minus one. */
  start: number;
  me: { id: number; name: string } | null;
  canViewSuppliers: boolean;
  booting: { id: number; act: 'Edit' | 'Suppliers' } | null;
  onAction: (p: Product, act: string) => void;
};

/* List view columns: ~1480px total so the list fits a 1536px screen without side scroll. */
function productColumns({ start, me, canViewSuppliers, booting, onAction }: ListCtx): MasterColumn<Product>[] {
  const busyOf = (p: Product) => (booting?.id === p.apiId ? booting.act : null);
  return [
    { key: 'sr', label: 'Sr. No', width: 50, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'product', label: 'Product', width: 286, align: 'left', render: p => <ProductCell p={p} /> },
    {
      key: 'segment', label: 'Segment', width: 130, render: p => (p.segment ? (
        <MkStack>
          <MkTag title={p.segment}>{p.segment}</MkTag>
          {p.segCode && <MkId>{p.segCode}</MkId>}
          {p.segmentReg && (isHighReg(p.segmentReg)
            ? <MkBadge tone="crimson" dot>High Regulatory</MkBadge>
            : <MkBadge tone="green" dot>Low Regulatory</MkBadge>)}
        </MkStack>
      ) : <MkDash />),
    },
    {
      key: 'haz', label: 'Hazardous Status', width: 140, render: p => {
        const haz = p.hazClass === 'HAZ';
        const label = haz ? (p.hazClassName ? `Hazardous: ${p.hazClassName}` : 'Hazardous') : 'Non Hazardous';
        return <MkPill tone={haz ? 'amber' : 'green'} icon={haz ? ACT_ICO.haz : ACT_ICO.safe} title={label}><span>{label}</span></MkPill>;
      },
    },
    { key: 'uom', label: 'UOM', width: 60, render: p => textCell(p.uom) },
    { key: 'condition', label: 'Condition', width: 96, render: p => (p.condition ? <MkPill tone="teal" dot>{p.condition}</MkPill> : <MkDash />) },
    { key: 'packaging', label: 'Packaging Material', width: 146, render: p => textCell(p.packaging) },
    {
      key: 'cold', label: 'Cold Chain', width: 104, render: p => (p.coldChain ? (
        <MkStack>
          {/* the matching preset, or "Custom" for a hand-typed range */}
          <MkPill tone="cyan" dot>{coldChainPreset(p.coldMin, p.coldMax)?.label ?? (p.coldMin != null && p.coldMax != null ? 'Custom' : 'Required')}</MkPill>
          {(p.coldMin != null || p.coldMax != null) && <MkLine>{[fmtTemp(p.coldMin), fmtTemp(p.coldMax)].filter(Boolean).join(' – ')}</MkLine>}
        </MkStack>
      ) : <MkPill tone="grey" dot>Not Required</MkPill>),
    },
    {
      key: 'mapped', label: 'Mapped Suppliers', width: 132, render: p => {
        const n = p.vendorCount;
        if (!canViewSuppliers) return <MkCount value={n} label={`${n} supplier${n !== 1 ? 's' : ''} mapped`} />;
        const busy = busyOf(p) === 'Suppliers';
        return (
          <MkCount value={n} busy={busy} disabled={booting != null} onClick={() => onAction(p, 'Suppliers')}
            label={busy ? 'Opening mapped suppliers...' : n > 0 ? `${n} supplier${n !== 1 ? 's' : ''} mapped — click to view` : 'Map a supplier to this product'} />
        );
      },
    },
    {
      key: 'createdBy', label: 'Created By', width: 140, align: 'left', render: p => {
        // The list API sends only created_by; the name is known when it is the signed-in user.
        const creator = p.creatorName || (me && p.createdBy === me.id ? me.name : '');
        return (
          <MkEntity icon={creator ? initialsOf(creator) : IcoUser} title={creator || '—'} maxChars={14}>
            <MkLine>{fmtDate(p.createdAt)}</MkLine>
          </MkEntity>
        );
      },
    },
    {
      key: 'action', label: 'Action', width: 196, render: p => {
        const editBusy = busyOf(p) === 'Edit';
        return (
          <MkActions>
            <MkAction icon={editBusy ? <MkSpin /> : ACT_ICO.edit} label={editBusy ? 'Opening edit form...' : 'Edit Product'}
              busy={editBusy} disabled={booting != null} onClick={() => onAction(p, 'Edit')} />
            <MkAction soft icon={ACT_ICO.view} label="View Product Details" onClick={() => onAction(p, 'View')} />
            <MkAction soft icon={ACT_ICO.cart} label="Add to Cart" onClick={() => onAction(p, 'Cart')} />
            <MkAction soft icon={ACT_ICO.wish} label="Add to Wishlist" onClick={() => onAction(p, 'Wishlist')} />
          </MkActions>
        );
      },
    },
  ];
}

/* Loading placeholders in the real card / row shapes, so the page keeps its shape. Card view: */
const SHIM_CENTER: CSSProperties = { margin: '0 auto' };
const SHIM_GROW: CSSProperties = { flex: 1 };
function ProductCardShimmer() {
  return (
    <div className="prd-pcard prd-pcard--shim" aria-hidden>
      {/* The image area as on a card without a photo: the frame, and the icon tile shimmering. */}
      <div className="prd-pcard-thumb"><Shimmer width={66} height={66} radius={18} /></div>
      <div className="prd-pcard-body">
        <Shimmer width="78%" height={14} style={SHIM_CENTER} />
        <Shimmer height={36} radius={10} />
        <Shimmer width={118} height={24} radius={999} />
      </div>
      <div className="prd-pcard-foot">
        <Shimmer height={40} radius={999} style={SHIM_GROW} />
        <Shimmer height={40} radius={999} style={SHIM_GROW} />
      </div>
    </div>
  );
}

/* List view: each cell a shimmer in the shape of its content. */
const shim = (width: number | string, height: number, radius = 8) => <Shimmer width={width} height={height} radius={radius} style={SHIM_CENTER} />;
const SHIM_STACK: CSSProperties = { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 };
const SHIM_CELLS: Record<string, ReactNode> = {
  sr: shim(26, 26),
  product: (
    <div className="mk-entity">
      <Shimmer width={32} height={32} radius={10} style={{ flexShrink: 0 }} />
      <div style={{ ...SHIM_STACK, alignItems: 'flex-start', flex: 1 }}>
        <Shimmer width="72%" height={12} /><Shimmer width="48%" height={10} /><Shimmer width="60%" height={10} />
      </div>
    </div>
  ),
  segment: <div style={SHIM_STACK}>{shim(90, 19)}{shim(40, 9)}</div>,
  haz: shim(120, 24, 999),
  uom: shim(40, 11),
  condition: shim(70, 24, 999),
  packaging: shim(70, 11),
  cold: shim(84, 24, 999),
  mapped: shim(40, 40, 11),
  createdBy: (
    <div className="mk-entity">
      <Shimmer width={32} height={32} radius={10} style={{ flexShrink: 0 }} />
      <div style={{ ...SHIM_STACK, alignItems: 'flex-start' }}><Shimmer width={80} height={11} /><Shimmer width={60} height={9} /></div>
    </div>
  ),
  action: <MkActions>{[0, 1, 2, 3].map(i => <Shimmer key={i} width={40} height={40} radius={10} />)}</MkActions>,
};
const SHIM_COLUMNS: MasterColumn<number>[] = productColumns({ start: 0, me: null, canViewSuppliers: true, booting: null, onAction: () => {} })
  .map(c => ({ ...c, render: () => SHIM_CELLS[c.key] }));
