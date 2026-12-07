import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MasterFilterDrawer, type MasterFilterGroup, type MasterFilterOption, type MasterFilterValue, type MasterQuickFilter } from '../../../../components/master-kit';
import { SVC_TYPES, type ServiceTab } from './serviceData';
import { apiError, fetchServiceFilterOptions, loadSegmentInfo, type FacetKey, type ServiceFilterOptions, type SegmentInfo } from './serviceApi';
import { useToast } from '../../../../contexts/ToastContext';

/* Service filter drawer = the kit's MasterFilterDrawer (the Supplier / Customer filter, Figma
   "SERVICE FILTER DRAWER (same design as the Product filter drawer)"). This file only says which
   fields each service tab has and where their options come from. */

export type FilterKey = FacetKey | 'stype' | 'tds';
export type ServiceFilters = Partial<Record<FilterKey, string[]>>;

type Tabs = 'm' | 's' | 'o';
const TAB_KEY: Record<ServiceTab, Tabs> = { material: 'm', soft: 's', other: 'o' };

/* Field icons: svg children, drawn by the drawer at the Supplier sizes. */
const P = {
  grid: <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>,
  user: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /></>,
  pct: <><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></>,
  layers: <><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></>,
  tag: <><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>,
  shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
  hash: <><line x1="4" y1="9" x2="20" y2="9" /><line x1="4" y1="15" x2="20" y2="15" /><line x1="10" y1="3" x2="8" y2="21" /><line x1="16" y1="3" x2="14" y2="21" /></>,
  star: <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />,
  truck: <><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>,
  building: <><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="6" x2="9.01" y2="6" /><line x1="15" y1="6" x2="15.01" y2="6" /><line x1="9" y1="10" x2="9.01" y2="10" /><line x1="15" y1="10" x2="15.01" y2="10" /><path d="M9 22v-4h6v4" /></>,
  repeat: <><polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></>,
  ruler: <><path d="M21.3 8.7 8.7 21.3a1 1 0 0 1-1.4 0l-4.6-4.6a1 1 0 0 1 0-1.4L15.3 2.7a1 1 0 0 1 1.4 0l4.6 4.6a1 1 0 0 1 0 1.4z" /><line x1="7.5" y1="10.5" x2="9.5" y2="12.5" /><line x1="10.5" y1="7.5" x2="12.5" y2="9.5" /><line x1="13.5" y1="4.5" x2="15.5" y2="6.5" /></>,
  doc: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>,
  cal: <><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>,
  none: <><circle cx="12" cy="12" r="9" /><line x1="5" y1="5" x2="19" y2="19" /></>,
};

type Def = { k: FilterKey; t: string; g: 0 | 1 | 2 | 3; tabs: Tabs[]; icon: ReactNode };

export const FILTER_DEFS: Def[] = [
  { k: 'stype', t: 'Service Type', g: 0, tabs: ['m', 'o'], icon: P.layers },
  { k: 'category', t: 'Service Category', g: 0, tabs: ['s', 'o'], icon: P.tag },
  { k: 'segment', t: 'Service Segment', g: 0, tabs: ['m', 's', 'o'], icon: P.grid },
  { k: 'regulatory_type', t: 'Regulatory Type', g: 0, tabs: ['m', 's', 'o'], icon: P.shield },
  { k: 'hsn', t: 'HSN / SAC Code', g: 0, tabs: ['m', 's', 'o'], icon: P.hash },
  { k: 'condition', t: 'Condition', g: 0, tabs: ['m'], icon: P.star },
  { k: 'provider_brand', t: 'Service Provider / Brand', g: 1, tabs: ['m', 's'], icon: P.building },
  { k: 'provider_brand', t: 'Service Provider / Vendor', g: 1, tabs: ['o'], icon: P.building },
  { k: 'delivery_type', t: 'Service Delivery Type', g: 1, tabs: ['s'], icon: P.truck },
  { k: 'department', t: 'Department / Cost Centre', g: 1, tabs: ['o'], icon: P.users },
  { k: 'billing_frequency', t: 'Billing Frequency', g: 1, tabs: ['o'], icon: P.repeat },
  { k: 'uom', t: 'Unit of Measurement', g: 1, tabs: ['m', 's', 'o'], icon: P.ruler },
  { k: 'gst', t: 'GST %', g: 2, tabs: ['m', 's', 'o'], icon: P.pct },
  { k: 'tds', t: 'TDS %', g: 2, tabs: ['m', 's', 'o'], icon: P.doc },
  { k: 'suppliers', t: 'Mapped Suppliers', g: 3, tabs: ['m', 's', 'o'], icon: P.users },
  { k: 'created', t: 'Creation Date', g: 3, tabs: ['m', 's', 'o'], icon: P.cal },
];

const GROUPS: Array<{ key: string; title: string; sub: string; icon: ReactNode }> = [
  { key: 'cls', title: 'Classification', sub: 'Type, category, segment and HSN / SAC', icon: P.grid },
  { key: 'prov', title: 'Provider & Terms', sub: 'Provider, delivery, billing and unit', icon: P.user },
  { key: 'tax', title: 'Tax Mapping', sub: 'GST and TDS rates', icon: P.pct },
  { key: 'map', title: 'Mapping & Timeline', sub: 'Mapped suppliers and creation date', icon: P.clock },
];

const QUICK: MasterQuickFilter[] = [
  { key: 'q-none', title: 'No supplier mapped', sub: 'Services without a supplier', icon: P.none, field: 'suppliers', value: 'none' },
  { key: 'q-week', title: 'Added this week', sub: 'Created in the last 7 days', icon: P.cal, field: 'created', value: 'last7' },
  { key: 'q-well', title: 'Well covered', sub: '3 or more suppliers mapped', icon: P.users, field: 'suppliers', value: '3+' },
  { key: 'q-high', title: 'High regulatory', sub: 'Segment needs extra compliance', icon: P.shield, field: 'regulatory_type', value: 'High' },
];

export const defsFor = (tab: ServiceTab) => FILTER_DEFS.filter(d => d.tabs.includes(TAB_KEY[tab]));
export const filterCount = (f: ServiceFilters) => Object.values(f).reduce((n, v) => n + (v?.length ?? 0), 0);

export default function ServiceFilterDrawer({
  open, tab, subCounts, total, results, filters, onApply, countFor, onClose,
}: {
  open: boolean;
  tab: ServiceTab;
  subCounts: Record<string, number>;
  /** Services of this type: M in "N of M". */
  total: number;
  /** Rows the applied filters return. */
  results: number;
  filters: ServiceFilters;
  onApply: (next: ServiceFilters) => void;
  countFor: (draft: ServiceFilters) => Promise<number>;
  onClose: () => void;
}) {
  const toast = useToast();

  /* Options load the first time the drawer opens, then stay. */
  const [opts, setOpts] = useState<ServiceFilterOptions | null>(null);
  const [segInfo, setSegInfo] = useState<Record<string, SegmentInfo> | null>(null);
  const wanted = open || filterCount(filters) > 0;
  useEffect(() => {
    if (!wanted || opts) return;
    const ctrl = new AbortController();
    fetchServiceFilterOptions(ctrl.signal)
      .then(setOpts)
      .catch(e => { if (!ctrl.signal.aborted) toast.error('Could not load filter options', apiError(e, 'Please close the filters and try again.')); });
    loadSegmentInfo().then(setSegInfo).catch(() => setSegInfo({}));
    return () => ctrl.abort();
  }, [wanted, opts, toast]);

  const groups = useMemo<MasterFilterGroup[]>(() => {
    const optionsOf = (k: FilterKey): MasterFilterOption[] => {
      if (k === 'stype') return SVC_TYPES[tab].subs.map(s => ({ value: s.k, label: s.full, count: subCounts[s.k] ?? 0 }));
      if (k === 'tds') return opts ? [{ value: '0', label: '0%', count: opts.total }] : [];
      const list = opts?.[k] ?? [];
      if (k === 'segment') return list.map(o => {
        const s = segInfo?.[o.value];
        return { value: o.value, label: o.label, count: o.count, seg: s ? { code: s.code || undefined, reg: s.reg === 'highly' ? 'hi' : s.reg === 'less' ? 'lo' : undefined } : undefined };
      });
      return list.map(o => ({ value: o.value, label: o.label, count: o.count, mono: k === 'hsn' }));
    };
    const loadingOf = (k: FilterKey) => (k === 'stype' ? false : k === 'segment' ? !opts || !segInfo : !opts);
    const defs = defsFor(tab);
    return GROUPS.map((g, gi) => {
      const ds = defs.filter(d => d.g === gi);
      return {
        ...g,
        fields: ds.map((d, i) => ({
          key: d.k, label: d.t, icon: d.icon, options: optionsOf(d.k), loading: loadingOf(d.k),
          wide: ds.length % 2 === 1 && i === ds.length - 1,
          menuMinWidth: d.k === 'segment' ? 320 : undefined,
        })),
      };
    }).filter(g => g.fields.length > 0);
  }, [tab, subCounts, opts, segInfo]);

  return (
    <MasterFilterDrawer
      open={open}
      onClose={onClose}
      title="Filter Services"
      scopeLabel={SVC_TYPES[tab].l}
      total={total}
      applied={filters as MasterFilterValue}
      resultCount={results}
      onApply={draft => onApply(draft as ServiceFilters)}
      countFor={draft => countFor(draft as ServiceFilters)}
      quick={QUICK}
      groups={groups}
    />
  );
}
