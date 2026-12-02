import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useState, useCallback, useRef, type ReactNode, type CSSProperties } from 'react';
import { fillHeight } from '../../../../utils/fillHeight';
import WorklistPager from '../../../../components/ui/WorklistPager';
import './product-list.css';
import '../supplier-management/supplier-management.css';   // .sup-fig .cstrip / .bref-box — the shared list header
import '../../../sales/core-masters/customer/SalesCustomers.css';   // .smc-root header overrides
import { readProductMasterBundle, writeProductMasterBundle } from './productBundleCache';
import { coldChainPreset } from './coldChain';
import { saveBlob } from './importTemplate';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import api, { isCanceled } from '../../../../api';
// The popups load on demand, not with the list: Add Product alone is ~150 KB of code plus its
// ~105 KB stylesheet. They are fetched in the background once the list is up (see the idle
// prefetch below), so opening one is still instant.
const loadAddProduct = () => import('./AddProductModal');
const loadProductView = () => import('./ProductView');
const AddProductModal = lazy(loadAddProduct);
const ProductView = lazy(loadProductView);
const ImportBulkProducts = lazy(() => import('./ImportBulkProducts'));
import Tooltip from '../../../../components/ui/Tooltip';
import { formatProductCode } from '../../../../utils/formatProductCode';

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
  // List view (reference table) columns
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
  'linear-gradient(135deg,#ede9fe,#7c3aed)',
  'linear-gradient(135deg,#fed7aa,#f97316)',
  'linear-gradient(135deg,#1f2937,#374151)',
];

// Reference: each segment has its own colour (pill + thumbnail tint). Picked from the
// segment name, so every product of one segment matches and no image work is needed.
const PRODUCT_ACCENTS = ['#16a34a', '#ca8a04', '#eab308', '#f59e0b', '#65a30d', '#d97706', '#84cc16', '#dc2626', '#22c55e', '#a16207', '#0891b2', '#7c3aed'];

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

export default function Products() {
  const { user } = useAuth();
  const isSalesDept = (user?.department || '').trim().toLowerCase() === 'sales';
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const vendorFilterId   = searchParams.get('vendor_id');
  const vendorFilterCode = searchParams.get('vendor_code') ?? '';
  const vendorFilterName = searchParams.get('vendor_name') ?? '';

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    // Card and list view alike: at least the space left on screen (min height only), never a fixed
    // height — the rows of the page (10, 25…) show in full and the pager follows the last row,
    // instead of being pinned under a table that scrolls on its own.
    const fit = () => {
      const h = fillHeight(el, 320);
      el.style.height = '';
      el.style.minHeight = `${h}px`;
      // A short page must not scroll by the few px the page's negative margins add. Trimming the
      // MIN height is a no-op once the rows are taller than the screen (they then scroll the page).
      const sc = el.closest('.main-content') as HTMLElement | null;
      const extra = sc ? sc.scrollHeight - sc.clientHeight : 0;
      if (extra > 0) el.style.minHeight = `${Math.max(320, h - extra)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    // Re-fit when anything above the panel changes height (the "What We Are Doing Here"
    // strip opening/closing, fonts loading…) so no empty band is left under the panel.
    const ro = new ResizeObserver(() => fit());
    Array.from(el.parentElement?.children ?? []).forEach(c => { if (c !== el) ro.observe(c); });
    return () => { window.removeEventListener('resize', fit); ro.disconnect(); };
  });
  const [statusTab, setStatusTab] = useState<'active' | 'inactive'>('active');
  const [q, setQ] = useState('');
  const [segment, setSegment] = useState('All Segments');
  const [statusFilter, setStatusFilter] = useState('All Status');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [sort] = useState<'recent' | 'price-asc' | 'price-desc' | 'rating'>('recent');
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const closeImport = useCallback(() => setImportOpen(false), []);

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
  // The 5-step "What We Are Doing Here" strip starts collapsed; the header toggles it.
  const [brefOpen, setBrefOpen] = useState(false);

  const [filterOpen, setFilterOpen] = useState(false);
  // "Applied Filters" popup (opened from the "+N more" pill in the filter drawer); shuts with the drawer
  const [appliedPopOpen, setAppliedPopOpen] = useState(false);
  useEffect(() => { if (!filterOpen) setAppliedPopOpen(false); }, [filterOpen]);
  // `filters` is the drawer's working copy; the list only follows `appliedFilters`, which changes
  // when Show Results is clicked (the drawer re-opens on the applied set, unsaved picks are dropped).
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<FilterState>(EMPTY_FILTERS);
  // One dropdown open at a time in the filter drawer.
  const [openPanel, setOpenPanel] = useState<string | null>(null);

  // Filter options are the real masters only (master bundle) — no sample lists that flash first.
  const [segmentOpts, setSegmentOpts]   = useState<string[]>([]);
  /* Segment name -> regulatory status (master bundle) and -> code (GET /clm/segments, the bundle has no code). */
  const [segmentReg, setSegmentReg]     = useState<Record<string, string>>({});
  const [segmentCodes, setSegmentCodes] = useState<Record<string, string>>({});
  // True until the master bundle (segments, HSN, haz class, condition) has arrived the first time —
  // the filter dropdowns show a shimmer instead of an empty list while the server is slow.
  const [mastersLoading, setMastersLoading] = useState(() => !readProductMasterBundle());
  const [hsnOpts,     setHsnOpts]       = useState<string[]>([]);
  const [conditionOpts, setConditionOpts] = useState<string[]>([]);
  const [hazClassOpts, setHazClassOpts] = useState<string[]>([]);
  // Product Owner options (GET /products/owners) and per-option product counts
  // (GET /products/filter-options) — fetched whenever the drawer opens, so they stay current.
  const [ownerOpts, setOwnerOpts] = useState<Array<{ id: string; name: string; count: number }>>([]);
  const [ownersLoading, setOwnersLoading] = useState(true);
  const [facetCounts, setFacetCounts] = useState<Record<string, Record<string, number>>>({});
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

    (async () => {
      const cached = readProductMasterBundle<Bundle>();
      if (cached) { applyBundle(cached); setMastersLoading(false); }
      try {
        const res = await api.get<Bundle>('/products/master-bundle');
        applyBundle(res.data);
        writeProductMasterBundle(res.data);
      } catch {  } finally {
        setMastersLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!filterOpen) return;
    let alive = true;
    api.get<{ data?: Array<{ id: number; name: string; product_count?: number }> }>('/products/owners')
      .then(res => { if (alive) setOwnerOpts((res.data.data ?? []).map(o => ({ id: String(o.id), name: o.name, count: Number(o.product_count ?? 0) }))); })
      .catch(() => { /* the owner list just stays empty */ })
      .finally(() => { if (alive) setOwnersLoading(false); });
    api.get<{ data?: Record<string, unknown> }>('/products/filter-options')
      .then(res => {
        if (!alive) return;
        const counts: Record<string, Record<string, number>> = {};
        Object.entries(res.data.data ?? {}).forEach(([facet, list]) => {
          if (!Array.isArray(list)) return;
          counts[facet] = {};
          (list as Array<{ value?: unknown; count?: unknown }>).forEach(o => {
            if (o?.value != null) counts[facet][String(o.value)] = Number(o.count) || 0;
          });
        });
        setFacetCounts(counts);
      })
      .catch(() => { /* options still work, just without counts */ });
    return () => { alive = false; };
  }, [filterOpen]);

  // Segment codes for the filter's Segment menu: fetched once, the first time the drawer opens.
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

  useEffect(() => {
    // However the drawer closes (outside click, Esc, ✕, Show Results), its dropdown closes too,
    // so it is not found still open the next time the drawer opens.
    if (!filterOpen) { setOpenPanel(null); return; }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [filterOpen]);

  const toggleMulti = (key: keyof FilterState, value: string) => {
    setFilters(prev => {
      const arr = prev[key] as string[];
      const next = arr.includes(value) ? arr.filter(v => v !== value) : [...arr, value];
      return { ...prev, [key]: next };
    });
  };

  const togglePanel = (key: string) =>
    setOpenPanel(prev => (prev === key ? null : key));

  const setMulti = (key: keyof FilterState, values: string[]) =>
    setFilters(prev => ({ ...prev, [key]: values }));

  const resetFilters = () => setFilters(EMPTY_FILTERS);

  const countFilters = (f: FilterState) => {
    let n = 0;
    Object.entries(f).forEach(([key, v]) => {
      if (key === 'createdCustomDays') return;
      if (Array.isArray(v)) n += v.length;
      else if (typeof v === 'string' && v.trim()) n += 1;
    });
    return n;
  };
  // picks in the drawer (draft) vs filters actually on the list (Filters button badge)
  const activeFilterCount = useMemo(() => countFilters(filters), [filters]);
  const appliedFilterCount = useMemo(() => countFilters(appliedFilters), [appliedFilters]);

  type FilterChip = { id: string; group: string; label: string; onRemove: () => void };

  const appliedChips = useMemo<FilterChip[]>(() => {
    const out: FilterChip[] = [];

    const multi: Array<[keyof FilterState, string]> = [
      ['segment', 'Segment'], ['hsn', 'HSN/SAC'],
      ['hazClass', 'Haz Class'], ['condition', 'Condition'],
    ];
    if (filters.hazType.includes('HAZ')) {
      out.push({ id: 'hazType:HAZ', group: 'Haz / Non Haz', label: 'Hazardous only', onRemove: () => toggleMulti('hazType', 'HAZ') });
    }
    multi.forEach(([key, group]) => {
      (filters[key] as string[]).forEach(v => {
        out.push({
          id: `${key}:${v}`,
          group,
          label: key === 'hsn' ? hsnLabel(v) : v,
          onRemove: () => toggleMulti(key, v),
        });
      });
    });

    filters.owner.forEach(id => {
      out.push({
        id: `owner:${id}`,
        group: 'Owner',
        label: ownerOpts.find(o => o.id === id)?.name ?? `User ${id}`,
        onRemove: () => toggleMulti('owner', id),
      });
    });

    filters.createdBucket.forEach(key => {
      const bucket = CREATED_BUCKETS.find(b => b.key === key);
      const days = filters.createdCustomDays.trim();
      out.push({
        id: `createdBucket:${key}`,
        group: 'Created',
        label: key === 'custom'
          ? (days ? `Last ${days} days` : 'Custom')
          : (bucket?.label ?? key),
        onRemove: () => toggleMulti('createdBucket', key),
      });
    });
    return out;
  }, [filters, hsnLabel, ownerOpts]);
  // nothing left to show: the Applied Filters popup closes for good (no surprise reopen later)
  useEffect(() => { if (appliedChips.length === 0) setAppliedPopOpen(false); }, [appliedChips.length]);

  const allowed = user?.user_type === 'branch_user' || user?.user_type === 'employee';

  useEffect(() => {
    const id = 'sm-products-fonts';
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id; link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700;800&family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
  }, []);

  const [debouncedQ, setDebouncedQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);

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

  // Opening the drawer starts from what is applied (picks that were never applied are dropped).
  useEffect(() => {
    if (filterOpen) setFilters(appliedFilters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterOpen]);

  // Show Results (N): live count for the drawer's picks before they are applied.
  const [previewTotal, setPreviewTotal] = useState<number | null>(null);
  useEffect(() => {
    if (!filterOpen) { setPreviewTotal(null); return; }
    let alive = true;
    const t = setTimeout(() => {
      api.get<{ total?: number }>('/products', {
        params: { ...baseParams, ...filterParams(filters), supplier: statusTab === 'active' ? 'mapped' : 'zero', page: 1, per_page: 1 },
      })
        .then(res => { if (alive) setPreviewTotal(Number(res.data?.total ?? 0) || 0); })
        .catch(() => { if (alive) setPreviewTotal(null); });
    }, 300);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterOpen, filters, baseParams, statusTab]);

  const applyFilters = () => { setAppliedFilters(filters); setFilterOpen(false); };

  const [appliedParams, setAppliedParams] = useState(listParams);
  useEffect(() => {
    const t = setTimeout(() => setAppliedParams(listParams), 220);
    return () => clearTimeout(t);
  }, [listParams]);

  // Export: GET /products/export with the same filters, tab and sort as the list on screen (xlsx).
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

  useEffect(() => {
    setPage(1);
  }, [debouncedQ, segment, statusFilter, statusTab, sort, appliedFilters, vendorFilterId]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  // Footer — the app's standard pager (same as the Suppliers list), in both views and on the
  // empty state, so it never disappears.
  const pager = (
    <WorklistPager
      className="tc-wl-pag prd-wl-pag"
      total={total}
      page={page}
      pageSize={pageSize}
      onPage={setPage}
      onPageSize={(n) => { setPageSize(n); setPage(1); }}
      pageSizeOptions={[10, 25, 50]}
    />
  );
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

  return (
    <div className="prd-root">
      <div className="smc-root">
      <div className="sup-fig">
        <div className="cstrip">
          <span className="cstrip__accent" />
          <span className="cstrip__glow" />
          <span className="cstrip__sheen" />
          <div className="cstrip__left">
            <div className="cstrip__avatar-wrap">
              <div className="cstrip__avatar">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></svg>
              </div>
              <span className="cstrip__online-dot" />
            </div>
            <div className="min-w-0">
              <div className="cstrip__title">Product Management</div>
              <div className="cstrip__sub">Create and manage products with pricing, compliance, quality controls, and supplier mapping for procurement and sales readiness.</div>
            </div>
          </div>
          <div className="cstrip__right">
            <button type="button" className="cstrip__action-btn cstrip__action-btn--ghost" onClick={() => setImportOpen(true)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
              Import Bulk Products
            </button>
            <Tooltip label={total ? `Download the ${total} product${total === 1 ? '' : 's'} in this list as Excel` : 'No products to export'}>
              <button type="button" className="cstrip__action-btn" onClick={exportList}
                disabled={exporting || !total} aria-busy={exporting || undefined}>
                <span className="cstrip__action-btn-sheen" />
                {exporting
                  ? <span className="prd-btn-spinner" />
                  : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>}
                {exporting ? 'Exporting…' : 'Export All'}
              </button>
            </Tooltip>
            <button type="button" className="cstrip__action-btn" onClick={() => { setEditingId(null); setAddOpen(true); }}>
              <span className="cstrip__action-btn-sheen" />
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
              Add Product
            </button>
          </div>
        </div>

        <div className={`bref-box smc-bref ${brefOpen ? '' : 'is-collapsed'}`}>
          <div className="bref-box__header" onClick={() => setBrefOpen(o => !o)} role="button">
            <div className="bref-box__header-ico">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></svg>
            </div>
            <div className="bref-box__header-mid">
              <div className="bref-box__header-row">
                <div className="bref-box__header-label">Product Management</div>
                <div className="bref-box__header-sep" />
                <div className="bref-box__header-title">What We Are Doing Here</div>
              </div>
              <div className="bref-box__header-sub">Manage product master records, pricing, compliance requirements, quality standards, and supplier mapping to ensure procurement, sales, and operational readiness.</div>
            </div>
            <div className="bref-box__header-right">
              <div className="bref-box__toggle">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
              </div>
            </div>
          </div>
          <div className="bref-box__body">
          {[
            { svg: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>, num: 'Step 01', title: 'Product Registration',          desc: 'Create and manage product master records.' },
            { svg: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg>, num: 'Step 02', title: 'Pricing & Sales Configuration',  desc: 'Configure pricing, GST, and sales details.' },
            { svg: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></svg>, num: 'Step 03', title: 'Quality & Compliance Management', desc: 'Manage quality and regulatory requirements.' },
            { svg: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></svg>, num: 'Step 04', title: 'Supplier Mapping & Sourcing',     desc: 'Link products with approved suppliers.' },
            { svg: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>, num: 'Step 05', title: 'Product Readiness & Activation',  desc: 'Approve products for operational use.' },
          ].map((s) => (
              <div className="bref-item" key={s.num}>
                <div className="bref-item__top">
                  <div className="bref-item__ico">{s.svg}</div>
                  <span className="bref-item__num">{s.num}</span>
                </div>
                <div className="bref-item__title">{s.title}</div>
                <div className="bref-item__desc">{s.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      </div>

      <div className="prd-panel" ref={panelRef}>
      <div className="prd-toolbar">
        {/* Reference (Kryptone_V1 "pl-toolbar"): scope tabs | Filters | search | card/list switch. */}
        <div className="prd-scope-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={statusTab === 'active'} className={`prd-scope-tab${statusTab === 'active' ? ' is-on' : ''}`} onClick={() => setStatusTab('active')}>
            <span className="prd-scope-tab__ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg></span>
            <span className="prd-scope-tab__lbl">Supplier Mapped Products <span className="prd-scope-sub">(Active Products)</span></span>
            <span className="prd-scope-cnt">{stats.active}</span>
          </button>
          <button type="button" role="tab" aria-selected={statusTab === 'inactive'} className={`prd-scope-tab${statusTab === 'inactive' ? ' is-on' : ''}`} onClick={() => setStatusTab('inactive')}>
            <span className="prd-scope-tab__ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /><line x1="2" y1="2" x2="22" y2="22" strokeWidth="2.4" /></svg></span>
            <span className="prd-scope-tab__lbl">Zero Supplier Products <span className="prd-scope-sub">(Inactive Products)</span></span>
            <span className="prd-scope-cnt">{stats.inactive}</span>
          </button>
        </div>
        <div className="prd-toolbar-find">
        <div className="prd-filter-wrap">
          <Tooltip label="Open filters">
            <button
              type="button"
              className={`prd-filter-btn ${filterOpen ? 'is-active' : ''}`}
              onClick={() => setFilterOpen(o => !o)}
              aria-label="Open filters"
            >
              <span className="prd-filter-btn__ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></svg></span>
              <span>Filters</span>
              {appliedFilterCount > 0 && <span className="prd-filter-badge">{appliedFilterCount}</span>}
            </button>
          </Tooltip>
        </div>
        <div className="prd-search">
          <svg className="prd-search-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
          <input
            type="text"
            name="product-list-search"
            autoComplete="new-password"
            data-lpignore="true"
            data-form-type="other"
            placeholder="Search products by code, name, HSN or segment…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {q && (
            <Tooltip label="Clear search">
              <button type="button" className="prd-search-clear" onClick={() => setQ('')}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </Tooltip>
          )}
        </div>
        <div className="prd-viewsw" role="tablist" aria-label="Product view">
          <Tooltip label="Card view">
            <button type="button" role="tab" aria-selected={view === 'grid'} aria-label="Card view" className={`prd-viewsw__b${view === 'grid' ? ' is-on' : ''}`} onClick={() => setView('grid')}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>
            </button>
          </Tooltip>
          <Tooltip label="List view">
            <button type="button" role="tab" aria-selected={view === 'list'} aria-label="List view" className={`prd-viewsw__b${view === 'list' ? ' is-on' : ''}`} onClick={() => setView('list')}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="9" y1="6" x2="21" y2="6" /><line x1="9" y1="12" x2="21" y2="12" /><line x1="9" y1="18" x2="21" y2="18" /><circle cx="4.5" cy="6" r="1.2" /><circle cx="4.5" cy="12" r="1.2" /><circle cx="4.5" cy="18" r="1.2" /></svg>
            </button>
          </Tooltip>
        </div>
        </div>
      </div>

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

      {loading ? (
        <>
          {view === 'grid' ? (
            <div className="prd-grid">
              {Array.from({ length: 10 }).map((_, i) => <ProductCardShimmer key={i} />)}
            </div>
          ) : (
            <ProductTable>
              {Array.from({ length: 10 }).map((_, i) => <ProductRowShimmer key={i} />)}
            </ProductTable>
          )}
          {pager}
        </>
      ) : products.length === 0 ? (
        <>
        <div className="prd-empty">
          <div className="prd-empty-icon">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /></svg>
          </div>
          <div className="prd-empty-title">
            {vendorFilterId ? 'No products mapped to this supplier yet' : 'No products found'}
          </div>
          <div className="prd-empty-desc">
            {vendorFilterId
              ? `Open any product and map ${vendorFilterCode || 'this supplier'} on Step 2 — or clear the filter to browse all products.`
              : 'Try clearing filters, or click "Add Product" to create a new one.'}
          </div>
          {vendorFilterId && (
            <button
              type="button"
              className="prd-empty-cta"
              onClick={() => setSearchParams({})}
            >
              <i className="ri-close-line" /> Clear filter
            </button>
          )}
        </div>
        {pager}
        </>
      ) : view === 'grid' ? (
        <>
          <div className="prd-grid">
            {products.map(p => (
              <ProductCard
                key={p.apiId}
                product={p}
                canViewSuppliers={!isSalesDept}
                busyAction={booting?.id === p.apiId ? booting.act : null}
                onAction={(act) => {
                  if (act === 'View')            setDetailId(p.apiId);
                  else if (act === 'Edit')       handleEdit(p);
                  else if (act === 'Suppliers')  handleSuppliers(p);
                  else                           toast.info(act, `${act}: ${p.name}`);
                }}
              />
            ))}
          </div>
          {pager}
        </>
      ) : (
        <>
          <ProductTable>
            {products.map((p, i) => (
              <ProductRow
                key={p.apiId}
                sr={(page - 1) * pageSize + i + 1}
                me={user ? { id: user.id, name: user.name } : null}
                product={p}
                canViewSuppliers={!isSalesDept}
                busyAction={booting?.id === p.apiId ? booting.act : null}
                onAction={(act) => {
                  if (act === 'View')            setDetailId(p.apiId);
                  else if (act === 'Edit')       handleEdit(p);
                  else if (act === 'Suppliers')  handleSuppliers(p);
                  else                           toast.info(act, `${act}: ${p.name}`);
                }}
              />
            ))}
          </ProductTable>
          {pager}
        </>
      )}
      </div>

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

      {/* The overlay's own styles ship with ProductView (product-view.css), so it renders only
          once that chunk is in — no unstyled frame. */}
      {detailId != null && createPortal((
        <Suspense fallback={null}>
          <div className="prd-detail-overlay">
            <div className="prd-detail-modal">
              <ProductView
                productId={detailId}
                onClose={() => { setDetailId(null); refresh(); }}
              />
            </div>
          </div>
        </Suspense>
      ), document.body)}

      {createPortal((
        <>
      <div
        className={`prd-filter-overlay ${filterOpen ? 'open' : ''}`}
        // An outside click no longer closes the drawer (only ✕ / Show Results do); it only
        // closes an open dropdown.
        onClick={() => setOpenPanel(null)}
        aria-hidden={!filterOpen}
      />
      <aside className={`prd-filter-drawer ${filterOpen ? 'open' : ''}`} aria-hidden={!filterOpen} onClick={() => setOpenPanel(null)}>
        <div className="prd-filter-head">
          <span className="prd-filter-head-icon" aria-hidden>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
          </span>
          <div className="prd-filter-head-titles">
            <div className="prd-filter-head-title">Filter Products</div>
            <div className="prd-filter-head-sub">
              {activeFilterCount === 0 ? 'No filters selected' : `${activeFilterCount} filter${activeFilterCount === 1 ? '' : 's'} selected`}
              {previewTotal != null && ` · ${previewTotal} product${previewTotal === 1 ? '' : 's'}`}
            </div>
          </div>
          <button type="button" className="prd-filter-clear-all" onClick={resetFilters} disabled={activeFilterCount === 0}>Clear All</button>
          <Tooltip label="Close" zIndex={2000010}>
            <button type="button" className="prd-filter-icon-btn close" onClick={() => setFilterOpen(false)} aria-label="Close filters">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
          </Tooltip>
        </div>

        <div className="prd-fx-applied">
          {appliedChips.length === 0 ? (
            <div className="prd-fx-applied__empty">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>
              Pick options below, then click Show Results to apply them.
            </div>
          ) : (
            <>
              <div className="prd-fx-applied__hd"><b>Applied Filters</b></div>
              <div className="prd-fx-applied__list">
                {/* First 2 chips; the rest sit behind "+N more", which opens the Applied Filters popup. */}
                {appliedChips.slice(0, 2).map(t => (
                  <Tooltip key={t.id} label={`${t.group}: ${t.label}`} zIndex={2000010}>
                    <span className="prd-fx-tag">
                      <i>{t.group}:</i>
                      <span className="prd-fx-tag__v">{t.label}</span>
                      <button type="button" onClick={t.onRemove} aria-label={`Remove ${t.group} ${t.label}`}>
                        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                      </button>
                    </span>
                  </Tooltip>
                ))}
                {appliedChips.length > 2 && (
                  <button type="button" className="prd-fx-applied__more" onClick={() => setAppliedPopOpen(true)}>
                    +{appliedChips.length - 2} more
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        <div className="prd-filter-body">
          <section className={`prd-fx-grp${filters.hazType.length || filters.createdBucket.includes('last_30') ? ' is-act' : ''}`}>
            <FxGroupHead title="Quick Filters" sub="One-tap presets for the most common views" path={<polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />} />
            <div className="prd-fx-qgrid">
              <FxQuick
                title="Hazardous only" sub="Products with a haz class" on={filters.hazType.includes('HAZ')}
                onClick={() => toggleMulti('hazType', 'HAZ')}
                path={<><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>}
              />
              <FxQuick title="Top scored" sub="Score 80 – 100" frozen path={<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />} />
              <FxQuick
                title="Added this month" sub="Created in last 30 days" on={filters.createdBucket.includes('last_30')}
                onClick={() => toggleMulti('createdBucket', 'last_30')}
                path={<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>}
              />
              <FxQuick title="No inward yet" sub="Zero inward receipts" frozen path={<><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></>} />
            </div>
          </section>

          <section className={`prd-fx-grp${filters.segment.length + filters.hsn.length + filters.hazClass.length + filters.condition.length ? ' is-act' : ''}`}>
            <FxGroupHead
              title="Classification" sub="Segment, tariff code and hazard"
              count={filters.segment.length + filters.hsn.length + filters.hazClass.length + filters.condition.length}
              path={<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>}
            />
            <div className="prd-fx-grid">
              <FxMulti
                loading={mastersLoading}
                label="Product Segment" placeholder="Select segment" open={openPanel === 'segment'} onToggle={() => togglePanel('segment')} onClose={() => setOpenPanel(null)}
                options={segmentOpts.filter(o => o !== 'All Segments').map(o => ({
                  value: o, label: o, count: facetCounts.segment?.[o] ?? 0,
                  seg: { code: segmentCodes[o], reg: segmentReg[o] ? (isHighReg(segmentReg[o]) ? 'hi' : 'lo') : undefined },
                }))}
                menuMinWidth={380}
                selected={filters.segment} onToggleOpt={v => toggleMulti('segment', v)} onSet={v => setMulti('segment', v)}
                path={<><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>}
              />
              <FxMulti
                loading={mastersLoading}
                label="HSN / SAC Code" placeholder="Select hsn / sac code" open={openPanel === 'hsn'} onToggle={() => togglePanel('hsn')} onClose={() => setOpenPanel(null)}
                options={hsnOpts.map(o => ({ value: o, label: hsnLabel(o), tip: hsnDescs[o] ? `${o} - ${hsnDescs[o]}` : undefined, count: facetCounts.hsn?.[o] ?? 0, mono: true }))}
                selected={filters.hsn} onToggleOpt={v => toggleMulti('hsn', v)} onSet={v => setMulti('hsn', v)}
                path={<><line x1="4" y1="9" x2="20" y2="9" /><line x1="4" y1="15" x2="20" y2="15" /><line x1="10" y1="3" x2="8" y2="21" /><line x1="16" y1="3" x2="14" y2="21" /></>}
              />
              <FxMulti
                loading={mastersLoading}
                label="Haz Classification" placeholder="Select haz classification" open={openPanel === 'hazClass'} onToggle={() => togglePanel('hazClass')} onClose={() => setOpenPanel(null)}
                options={hazClassOpts.map(o => ({ value: o, label: o, count: facetCounts.haz_class?.[o] ?? 0, dot: HAZ_DOT }))} empty="No haz classifications available"
                selected={filters.hazClass} onToggleOpt={v => toggleMulti('hazClass', v)} onSet={v => setMulti('hazClass', v)}
                path={<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />}
              />
              <FxMulti
                loading={mastersLoading}
                label="Product Condition" placeholder="Select condition" open={openPanel === 'condition'} onToggle={() => togglePanel('condition')} onClose={() => setOpenPanel(null)}
                options={conditionOpts.map(o => ({ value: o, label: o, count: facetCounts.condition?.[o] ?? 0, dot: conditionDot(o) }))}
                selected={filters.condition} onToggleOpt={v => toggleMulti('condition', v)} onSet={v => setMulti('condition', v)}
                path={<><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>}
              />
            </div>
          </section>

          <section className={`prd-fx-grp${filters.createdBucket.length + filters.owner.length ? ' is-act' : ''}`}>
            <FxGroupHead
              title="Ownership & Timeline" sub="Who owns it and when it was added" count={filters.createdBucket.length + filters.owner.length}
              path={<><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>}
            />
            <div className="prd-fx-grid">
              <FxMulti
                loading={ownersLoading}
                label="Product Owner" placeholder="Select product owner" open={openPanel === 'owner'} onToggle={() => togglePanel('owner')} onClose={() => setOpenPanel(null)}
                options={ownerOpts.map(o => ({ value: o.id, label: o.name, count: o.count }))} empty="No product owners yet"
                selected={filters.owner} onToggleOpt={v => toggleMulti('owner', v)} onSet={v => setMulti('owner', v)}
                path={<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>}
              />
              <FxMulti
                label="Product Creation Date" placeholder="Select creation date" open={openPanel === 'created'} onToggle={() => togglePanel('created')} onClose={() => setOpenPanel(null)}
                options={CREATED_BUCKETS.map(b => ({ value: b.key, label: b.key === 'custom' && filters.createdCustomDays.trim() ? `Last ${filters.createdCustomDays.trim()} days` : b.label, count: b.key === 'custom' ? undefined : (facetCounts.created_bucket?.[b.key] ?? 0) }))}
                noSearch
                selected={filters.createdBucket}
                onToggleOpt={v => {
                  toggleMulti('createdBucket', v);
                  // Leaving Custom drops the day count with it.
                  if (v === 'custom' && filters.createdBucket.includes('custom')) setFilters(prev => ({ ...prev, createdCustomDays: '' }));
                }}
                onSet={v => setFilters(prev => ({ ...prev, createdBucket: v, createdCustomDays: v.includes('custom') ? prev.createdCustomDays : '' }))}
                extra={filters.createdBucket.includes('custom') ? (
                  <div className="prd-filter-days">
                    <span>Last</span>
                    <input
                      type="text" inputMode="numeric" value={filters.createdCustomDays} placeholder="e.g. 10" aria-label="Number of days" autoFocus
                      onChange={e => {
                        const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                        setFilters(prev => ({ ...prev, createdCustomDays: digits }));
                      }}
                    />
                    <span>days</span>
                  </div>
                ) : null}
                path={<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>}
              />
            </div>
          </section>

          <section className="prd-fx-grp">
            <FxGroupHead title="Performance & Activity" sub="Quality score, inward and invoice volume" path={<><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></>} />
            <div className="prd-fx-grid">
              <FxFrozen label="Product Score Range" path={<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />} />
              <FxFrozen label="Inward Count Per Product" path={<><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>} />
              <FxFrozen label="Invoice Count Per Product" wide path={<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>} />
            </div>
          </section>
        </div>

        <div className="prd-filter-footer">
          {/* Frozen with nothing to reset (QA #86), as the header's clear is. */}
          <button className="prd-fbtn ghost" onClick={resetFilters} disabled={activeFilterCount === 0}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
            Reset
          </button>
          <button className="prd-fbtn primary" onClick={applyFilters}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
            Show Results <span className="prd-fbtn-cnt">({previewTotal ?? '…'})</span>
          </button>
        </div>
      </aside>
        </>
      ), document.body)}

      {/* Applied Filters popup: every applied filter in a table, each with its own delete.
          Closes only from x / Close (no outside click); closes itself when nothing is left. */}
      {appliedPopOpen && appliedChips.length > 0 && createPortal((
        <div className="prd-afp-ov">
          <div className="prd-afp" role="dialog" aria-modal="true" aria-label="Applied Filters">
            <div className="prd-afp-hd">
              <span className="prd-afp-hd-ico">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
              </span>
              <div className="prd-afp-hd-mid">
                <div className="prd-afp-title">Applied Filters</div>
                <div className="prd-afp-sub">{statusTab === 'active' ? 'Supplier Mapped Products' : 'Zero Supplier Products'} — {appliedChips.length} filter{appliedChips.length === 1 ? '' : 's'} applied</div>
              </div>
              <button type="button" className="prd-afp-x" onClick={() => setAppliedPopOpen(false)} aria-label="Close">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            <div className="prd-afp-bd">
              <div className="prd-afp-card">
                <div className="prd-afp-sec">
                  <span className="prd-afp-sec-ico">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
                  </span>
                  <b>Applied Filters</b>
                  <span className="prd-afp-cnt">{appliedChips.length}</span>
                </div>
                <div className="prd-afp-tw">
                  <table className="prd-afp-tbl">
                    <thead><tr><th>Sr. No</th><th>Filter Fields</th><th>Value</th><th>Action</th></tr></thead>
                    <tbody>
                      {appliedChips.map((t, i) => (
                        <tr key={t.id}>
                          <td><span className="prd-afp-sr">{i + 1}</span></td>
                          <td className="prd-afp-f">{t.group}</td>
                          <td><Tooltip label={t.label} zIndex={2000030}><span className="prd-afp-v">{t.label}</span></Tooltip></td>
                          <td>
                            <Tooltip label={`Remove ${t.group}: ${t.label}`} zIndex={2000030}>
                              <button type="button" className="prd-afp-del" onClick={t.onRemove} aria-label={`Remove ${t.group} ${t.label}`}>
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
                              </button>
                            </Tooltip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            <div className="prd-afp-ft">
              <button type="button" className="prd-afp-btn prd-afp-btn--clear" onClick={() => { resetFilters(); setAppliedPopOpen(false); }}>Clear all</button>
              <button type="button" className="prd-afp-btn prd-afp-btn--close" onClick={() => setAppliedPopOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  );
}

// ── Filter drawer pieces (reference pfm-*) ──
const fxSvg = (path: ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{path}</svg>
);
const FX_LOCK = <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>;

function FxGroupHead(props: { title: string; sub: string; path: ReactNode; count?: number }) {
  return (
    <div className="prd-fx-grp__hd">
      <span className="prd-fx-grp__ico">{fxSvg(props.path)}</span>
      <div>
        <b>{props.title}{props.count ? <span className="prd-fx-grp__n">{props.count}</span> : null}</b>
        <small>{props.sub}</small>
      </div>
    </div>
  );
}

function FxQuick(props: { title: string; sub: string; path: ReactNode; on?: boolean; frozen?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      className={`prd-fx-qt${props.on ? ' is-on' : ''}${props.frozen ? ' is-frozen' : ''}`}
      disabled={props.frozen}
      title={props.frozen ? 'This quick filter is not available yet' : undefined}
      aria-pressed={props.frozen ? undefined : !!props.on}
      onClick={e => { e.stopPropagation(); props.onClick?.(); }}
    >
      <span className="prd-fx-qt__ico">{fxSvg(props.path, 15)}</span>
      <span className="prd-fx-qt__t"><b>{props.title}</b><small>{props.sub}</small></span>
      {props.frozen
        ? <span className="prd-fx-qt__lock">{fxSvg(FX_LOCK, 11)}</span>
        : <span className="prd-fx-qt__ck">{fxSvg(<polyline points="20 6 9 17 4 12" />, 10)}</span>}
    </button>
  );
}

function FxFrozen(props: { label: string; path: ReactNode; wide?: boolean }) {
  return (
    <div className={`prd-fx-dd is-frozen${props.wide ? ' is-wide' : ''}`}>
      <span className="prd-fx-l">
        <span className="prd-fx-l__ico">{fxSvg(props.path, 10)}</span>{props.label}
        <span className="prd-fx-soon">{fxSvg(FX_LOCK, 8)}Disabled</span>
      </span>
      <span className="prd-fx-trig" aria-disabled="true">
        <span className="prd-fx-ph">Not available</span>
        <span className="prd-fx-chev">{fxSvg(FX_LOCK, 12)}</span>
      </span>
    </div>
  );
}

/* Segment regulatory status is stored as "highly" / "less". */
const isHighReg = (s?: string | null) => String(s ?? '').toLowerCase().startsWith('high');

/* seg: segment row (Figma segOptCss) - code chip, name, High / Low Regulatory badge, count; with no
   products its chip and badge fade. */
type FxOpt = { value: string; label: string; tip?: string; count?: number; seg?: { code?: string; reg?: 'hi' | 'lo' }; dot?: string; mono?: boolean };

/* Status dot before an option (Figma PFX_DOT). Every haz class is a hazard (red); conditions use the Figma
   colours for New / Refurbished / Used and slate for any other condition in the master. */
const HAZ_DOT = '#dc2626';
const CONDITION_DOT: Record<string, string> = { new: '#0891b2', refurbished: '#d97706', used: '#64748b' };
const conditionDot = (o: string) => CONDITION_DOT[o.trim().toLowerCase()] ?? '#94a3b8';

/* One option in an FxMulti menu. Long names are cut with "…"; the full name
   (or the option's own tip, e.g. HSN description) shows on hover. */
function FxOptRow(props: { opt: FxOpt; on: boolean; onToggle: () => void }) {
  const { opt } = props;
  const seg = opt.seg;
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setCut(el.scrollWidth > el.clientWidth + 1);
  }, [props.opt.label]);
  const tip = props.opt.tip ?? props.opt.label;
  return (
    <Tooltip label={tip} disabled={!props.opt.tip && !cut} zIndex={2000010}>
      <button type="button" className={`prd-fx-opt${props.on ? ' is-on' : ''}${seg ? ' prd-fx-sg' : ''}${opt.count === 0 ? ' is-zero' : ''}`} onClick={props.onToggle}>
        <span className="prd-fx-box">{props.on && fxSvg(<polyline points="20 6 9 17 4 12" />, 10)}</span>
        {seg && <span className="prd-fx-sg__id">{seg.code ?? ''}</span>}
        {opt.dot && <i className="prd-fx-dot" style={{ background: opt.dot }} />}
        <span ref={ref} className={`prd-fx-opt__t${opt.mono ? ' is-mono' : ''}`}>{opt.label}</span>
        {seg && (seg.reg
          ? <span className={`prd-fx-sg__reg is-${seg.reg}`}><i />{seg.reg === 'hi' ? 'High' : 'Low'} Regulatory</span>
          : <span />)}
        {opt.count != null && <span className="prd-fx-opt__n">{opt.count}</span>}
      </button>
    </Tooltip>
  );
}

/* Searchable multi-select (reference pfm-dd): tags in the trigger, a menu with
   search, Select All / Clear / Done. Changes apply as they are ticked. */
function FxMulti(props: {
  label: string; placeholder: string; path: ReactNode; options: FxOpt[]; selected: string[];
  open: boolean; onToggle: () => void; onClose: () => void;
  onToggleOpt: (v: string) => void; onSet: (v: string[]) => void;
  noSearch?: boolean; empty?: string; extra?: ReactNode;
  /** Options still coming from the server: shimmer rows instead of an empty list. */
  loading?: boolean;
  /** The menu may grow wider than the field (rich rows: code chip + badge); it stays inside the window. */
  menuMinWidth?: number;
}) {
  const [q, setQ] = useState('');
  useEffect(() => { if (!props.open) setQ(''); }, [props.open]);

  // The menu is part of the drawer's content (Figma .pfm-menu): absolutely placed under its field
  // inside the scroll area, so it scrolls with the cards and the scroll area cuts it at its edges -
  // no JavaScript following it around. It opens downward; the drawer scrolls just enough to show
  // all of it. A menu wider than its field (Segment) lines up with the field's right edge when it
  // would run past the drawer (Figma .sgo-right).
  // Scrolling the drawer while a menu is open closes the menu. Scrolling inside the menu's own
  // list does not (that scroll stays in the list), and neither does the drawer's own nudge that
  // brings the whole menu into view when it opens.
  const menuRef = useRef<HTMLDivElement>(null);
  const [alignRight, setAlignRight] = useState(false);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  useLayoutEffect(() => {
    if (!props.open) { setAlignRight(false); return; }
    const m = menuRef.current;
    if (!m) return;
    const body = m.closest('.prd-filter-body');
    const box = body?.getBoundingClientRect();
    if (box && m.getBoundingClientRect().right > box.right - 8) setAlignRight(true);
    m.scrollIntoView({ block: 'nearest' });
    if (!body) return;
    const settled = body.scrollTop;
    const onScroll = () => { if (Math.abs(body.scrollTop - settled) > 2) onCloseRef.current(); };
    body.addEventListener('scroll', onScroll, { passive: true });
    return () => body.removeEventListener('scroll', onScroll);
  }, [props.open]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? props.options.filter(o => o.label.toLowerCase().includes(needle) || o.value.toLowerCase().includes(needle) || !!o.seg?.code?.toLowerCase().includes(needle)) : props.options;
  const labelOf = (v: string) => props.options.find(o => o.value === v)?.label ?? v;
  const n = props.selected.length;
  return (
    <div className={`prd-fx-dd${props.open ? ' is-open' : ''}${n ? ' has-sel' : ''}`} onClick={e => e.stopPropagation()}>
      <span className="prd-fx-l">
        <span className="prd-fx-l__ico">{fxSvg(props.path, 10)}</span>{props.label}
        {n > 0 && <span className="prd-fx-l__n">{n}</span>}
      </span>
      <button type="button" className="prd-fx-trig" onClick={props.onToggle} aria-expanded={props.open}>
        {n === 0
          ? <span className="prd-fx-ph">{props.placeholder}</span>
          : (
            <span className="prd-fx-tags">
              <Tooltip label={props.selected.map(labelOf).join(', ')} zIndex={2000010}><span className="prd-fx-tagv">{labelOf(props.selected[0])}</span></Tooltip>
              {n > 1 && <span className="prd-fx-more">+{n - 1}</span>}
            </span>
          )}
        <span className="prd-fx-chev">{fxSvg(<polyline points="6 9 12 15 18 9" />, 12)}</span>
      </button>
      {props.open && (
        <div
          ref={menuRef} className={`prd-fx-menu${alignRight ? ' is-right' : ''}`} onClick={e => e.stopPropagation()}
          style={props.menuMinWidth ? { width: `max(100%, ${props.menuMinWidth}px)` } : undefined}
        >
          {/* Figma: a search box only when there are more than 5 options to look through. */}
          {!props.noSearch && props.options.length > 5 && (
            <div className="prd-fx-menu__search">
              {fxSvg(<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>, 13)}
              <input type="text" placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} autoFocus />
            </div>
          )}
          <div className="prd-fx-menu__list" aria-busy={props.loading || undefined}>
            {props.loading && props.options.length === 0
              ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="prd-fx-opt prd-fx-opt--shim" aria-hidden>
                  <span className="prd-shim prd-fx-shim-box" />
                  <span className="prd-shim prd-fx-shim-line" style={{ width: `${[72, 54, 64, 46, 68, 58][i]}%` }} />
                </div>
              ))
              : shown.length === 0
              ? <div className="prd-fx-menu__empty">{props.options.length === 0 ? (props.empty ?? 'No options available') : 'No matches'}</div>
              : shown.map(o => (
                <FxOptRow key={o.value} opt={o} on={props.selected.includes(o.value)} onToggle={() => props.onToggleOpt(o.value)} />
              ))}
            {props.extra}
          </div>
          <div className="prd-fx-menu__ft">
            <button type="button" className="prd-fx-fb is-soft" disabled={props.loading && props.options.length === 0} onClick={() => props.onSet(Array.from(new Set([...props.selected, ...shown.map(o => o.value)])))}>
              {fxSvg(<><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>, 12)}Select All
            </button>
            <button type="button" className="prd-fx-fb is-ghost" onClick={() => props.onSet([])}>
              {fxSvg(<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>, 12)}Clear
            </button>
            <button type="button" className="prd-fx-fb is-pri" onClick={props.onClose}>
              {fxSvg(<polyline points="20 6 9 17 4 12" />, 12)}Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Reference: 10 cards a page (two rows of five).
const PAGE_SIZE = 10;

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
              ? <span className="prd-btn-spinner" />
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
                  ? <span className="prd-btn-spinner" />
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

// ── List view: the reference product table ──────────────────────────────────
const LIST_COLS = ['Sr. No', 'Product', 'Segment', 'Hazardous Status', 'UOM', 'Condition', 'Packaging Material', 'Cold Chain', 'Mapped Suppliers', 'Created By', 'Action'];

function ProductTable({ children }: { children: ReactNode }) {
  return (
    <div className="prd-tbl-wrap">
      <table className="prd-tbl">
        <thead><tr>{LIST_COLS.map(c => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};
const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const fmtTemp = (v: number | null) => (v == null ? '' : `${Number.isInteger(v) ? v : v.toFixed(1)}°C`);

const IcoTag = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></svg>;
const IcoBox = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg>;
const IcoUser = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>;

function ProductRow(props: {
  product: Product;
  sr: number;
  me: { id: number; name: string } | null;
  canViewSuppliers?: boolean;
  busyAction?: 'Edit' | 'Suppliers' | null;
  onAction: (label: string) => void;
}) {
  const { product: p, sr, me, onAction, canViewSuppliers = true, busyAction = null } = props;
  const editBusy = busyAction === 'Edit';
  const supBusy  = busyAction === 'Suppliers';
  const [imgOk, setImgOk] = useState(true);
  const isHigh = isHighReg(p.segmentReg);
  const haz = p.hazClass === 'HAZ';
  const hazLabel = haz ? (p.hazClassName ? `Hazardous: ${p.hazClassName}` : 'Hazardous') : 'Non Hazardous';
  // The list API sends only created_by; the name is known when it is the signed-in user.
  const creator = p.creatorName || (me && p.createdBy === me.id ? me.name : '');

  return (
    <tr className="prd-tr">
      <td><span className="prd-sr">{sr}</span></td>
      <td className="prd-td-prod">
        <div className="prd-lp">
          <span className="prd-lthumb">
            {p.images[0] && imgOk
              ? <img src={p.images[0]} alt="" loading="lazy" decoding="async" onError={() => setImgOk(false)} />
              : IcoBox}
          </span>
          <div className="prd-lpi">
            <b title={p.name}>{p.name}</b>
            {p.genericName && <span className="prd-lpi-gen" title={p.genericName}>{IcoTag}<span>{p.genericName}</span></span>}
            <span className="prd-lpi-meta"><span className="prd-lpi-code">{p.id}</span><span>HSN <em>{p.hsn}</em></span><i /><span>GST <em>{p.gstRate}%</em></span></span>
          </div>
        </div>
      </td>
      <td>
        <div className="prd-lseg">
          <span className="prd-lseg-b" title={p.segment}>{p.segment}</span>
          {p.segCode && <b className="prd-lseg-id">{p.segCode}</b>}
          {p.segmentReg && <span className={`prd-lreg ${isHigh ? 'is-hi' : 'is-lo'}`}><i />{isHigh ? 'High' : 'Less'} Regulatory</span>}
        </div>
      </td>
      <td>
        <span className={`prd-lhaz ${haz ? 'prd-lhaz--yes' : 'prd-lhaz--no'}`} title={hazLabel}>
          {haz
            ? <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
            : <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
          <span>{hazLabel}</span>
        </span>
      </td>
      <td><span className="prd-ltxt">{p.uom || '—'}</span></td>
      <td>{p.condition ? <span className="prd-lflag is-on"><i />{p.condition}</span> : <span className="prd-ltxt">—</span>}</td>
      <td><span className="prd-ltxt">{p.packaging || '—'}</span></td>
      <td>
        {p.coldChain ? (
          <div className="prd-lcold">
            {/* the chosen preset (Chilled / Cool / Frozen / Deep Frozen); "Custom" for a hand-typed range */}
            <span className="prd-lflag is-cold"><i />{coldChainPreset(p.coldMin, p.coldMax)?.label ?? (p.coldMin != null && p.coldMax != null ? 'Custom' : 'Required')}</span>
            {(p.coldMin != null || p.coldMax != null) && <span className="prd-lcold-t">{[fmtTemp(p.coldMin), fmtTemp(p.coldMax)].filter(Boolean).join(' – ')}</span>}
          </div>
        ) : <span className="prd-lflag"><i />Not Required</span>}
      </td>
      <td>
        {canViewSuppliers ? (
          <Tooltip label={supBusy ? 'Opening mapped suppliers...' : p.vendorCount > 0 ? `${p.vendorCount} supplier${p.vendorCount !== 1 ? 's' : ''} mapped — click to view` : 'Map a supplier to this product'}>
            <button type="button" className={`prd-lcnt${p.vendorCount ? '' : ' is-zero'}`} aria-busy={supBusy} disabled={busyAction != null} onClick={() => onAction('Suppliers')}>
              {supBusy ? <span className="prd-btn-spinner" /> : p.vendorCount}
            </button>
          </Tooltip>
        ) : <span className={`prd-lcnt${p.vendorCount ? '' : ' is-zero'}`}>{p.vendorCount}</span>}
      </td>
      <td>
        <div className="prd-lcby">
          <span className="prd-lav">{creator ? initialsOf(creator) : IcoUser}</span>
          <div className="prd-lcby-t">
            <b>{creator || '—'}</b>
            <span>{fmtDate(p.createdAt)}</span>
          </div>
        </div>
      </td>
      <td>
        <div className="prd-lacts">
          <Tooltip label={editBusy ? 'Opening edit form...' : 'Edit Product'}>
            <button type="button" className="prd-lact prd-lact--edit" aria-label="Edit product" aria-busy={editBusy} disabled={busyAction != null} onClick={() => onAction('Edit')}>
              {editBusy ? <span className="prd-btn-spinner" /> : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>}
            </button>
          </Tooltip>
          <Tooltip label="View Product Details">
            <button type="button" className="prd-lact" aria-label="View product" onClick={() => onAction('View')}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
            </button>
          </Tooltip>
          <Tooltip label="Add to Cart">
            <button type="button" className="prd-lact" aria-label="Add to cart" onClick={() => onAction('Cart')}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="21" r="1.4" /><circle cx="19" cy="21" r="1.4" /><path d="M2.5 3h2.2l2.6 12.6a1.6 1.6 0 0 0 1.6 1.3h8.7a1.6 1.6 0 0 0 1.6-1.25l1.6-7.55H6" /></svg>
            </button>
          </Tooltip>
          <Tooltip label="Add to Wishlist">
            <button type="button" className="prd-lact" aria-label="Add to wishlist" onClick={() => onAction('Wishlist')}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" /></svg>
            </button>
          </Tooltip>
        </div>
      </td>
    </tr>
  );
}

// Loading placeholders drawn on the real card / row structure, so the page
// keeps its exact shape while the list loads (first load, tab switch, filters).
function ProductCardShimmer() {
  return (
    <div className="prd-pcard prd-pcard--shim" aria-hidden>
      <div className="prd-pcard-thumb prd-shim" />
      <div className="prd-pcard-body">
        <div className="prd-shim prd-shim-line" style={{ width: '78%', height: 14 }} />
        <div className="prd-shim prd-shim-info" />
        <div className="prd-shim prd-shim-pill" />
      </div>
      <div className="prd-pcard-foot">
        <div className="prd-shim prd-shim-cta" />
        <div className="prd-shim prd-shim-cta" />
      </div>
    </div>
  );
}

function ProductRowShimmer() {
  const line = (w: number | string, h = 10) => <div className="prd-shim prd-shim-line" style={{ width: w, height: h }} />;
  return (
    <tr className="prd-tr prd-tr--shim" aria-hidden>
      <td><div className="prd-shim prd-shim-box" style={{ width: 26, height: 26, borderRadius: 8 }} /></td>
      <td className="prd-td-prod">
        <div className="prd-lp">
          <div className="prd-shim prd-shim-box" style={{ width: 38, height: 38, borderRadius: 11 }} />
          <div className="prd-shim-stack" style={{ alignItems: 'flex-start', flex: 1 }}>
            {line('72%', 12)}{line('48%')}{line('60%')}
          </div>
        </div>
      </td>
      <td><div className="prd-shim-stack">{line(90, 19)}{line(40, 9)}</div></td>
      <td><div className="prd-shim prd-shim-pill" style={{ width: 120 }} /></td>
      <td>{line(56, 11)}</td>
      <td><div className="prd-shim prd-shim-pill" style={{ width: 70 }} /></td>
      <td>{line(70, 11)}</td>
      <td><div className="prd-shim prd-shim-pill" style={{ width: 84 }} /></td>
      <td><div className="prd-shim prd-shim-box" style={{ width: 34, height: 32, borderRadius: 10 }} /></td>
      <td>
        <div className="prd-lcby">
          <div className="prd-shim prd-shim-box" style={{ width: 28, height: 28, borderRadius: 9 }} />
          <div className="prd-shim-stack" style={{ alignItems: 'flex-start' }}>{line(80, 11)}{line(60, 9)}</div>
        </div>
      </td>
      <td>
        <div className="prd-lacts">
          {Array.from({ length: 5 }).map((_, i) => <div key={i} className="prd-shim prd-shim-box" style={{ width: 40, height: 40, borderRadius: 10 }} />)}
        </div>
      </td>
    </tr>
  );
}
