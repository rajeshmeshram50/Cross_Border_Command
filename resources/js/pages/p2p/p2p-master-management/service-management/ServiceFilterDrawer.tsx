import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterMultiSelect } from '../../../../components/ui/MasterMultiSelect';
import { SVC_TYPES, type ServiceTab } from './serviceData';
import { apiError, fetchServiceFilterOptions, loadSegmentInfo, type FacetKey, type FacetOption, type ServiceFilterOptions } from './serviceApi';
import { useToast } from '../../../../contexts/ToastContext';

export type FilterKey = FacetKey | 'stype' | 'tds';
export type ServiceFilters = Partial<Record<FilterKey, string[]>>;

type Tabs = 'm' | 's' | 'o';
const TAB_KEY: Record<ServiceTab, Tabs> = { material: 'm', soft: 's', other: 'o' };

type Def = { k: FilterKey; t: string; g: 0 | 1 | 2 | 3; tabs: Tabs[] };

export const FILTER_DEFS: Def[] = [
  { k: 'stype', t: 'Service Type', g: 0, tabs: ['m', 'o'] },
  { k: 'category', t: 'Service Category', g: 0, tabs: ['s', 'o'] },
  { k: 'segment', t: 'Service Segment', g: 0, tabs: ['m', 's', 'o'] },
  { k: 'regulatory_type', t: 'Regulatory Type', g: 0, tabs: ['m', 's', 'o'] },
  { k: 'hsn', t: 'HSN / SAC Code', g: 0, tabs: ['m', 's', 'o'] },
  { k: 'condition', t: 'Condition', g: 0, tabs: ['m'] },
  { k: 'provider_brand', t: 'Service Provider / Brand', g: 1, tabs: ['m', 's'] },
  { k: 'provider_brand', t: 'Service Provider / Vendor', g: 1, tabs: ['o'] },
  { k: 'delivery_type', t: 'Service Delivery Type', g: 1, tabs: ['s'] },
  { k: 'department', t: 'Department / Cost Centre', g: 1, tabs: ['o'] },
  { k: 'billing_frequency', t: 'Billing Frequency', g: 1, tabs: ['o'] },
  { k: 'uom', t: 'Unit of Measurement', g: 1, tabs: ['m', 's', 'o'] },
  { k: 'gst', t: 'GST %', g: 2, tabs: ['m', 's', 'o'] },
  { k: 'tds', t: 'TDS %', g: 2, tabs: ['m', 's', 'o'] },
  { k: 'suppliers', t: 'Mapped Suppliers', g: 3, tabs: ['m', 's', 'o'] },
  { k: 'created', t: 'Creation Date', g: 3, tabs: ['m', 's', 'o'] },
];

const GROUPS: Array<{ t: string; icon: ReactNode }> = [
  { t: 'Classification', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg> },
  { t: 'Provider & Terms', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg> },
  { t: 'Tax Mapping', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></svg> },
  { t: 'Mapping & Timeline', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></svg> },
];

const QUICK: Array<[FilterKey, string, string, string, ReactNode]> = [
  ['suppliers', 'none', 'No supplier mapped', 'Services without a supplier', <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><line x1="5" y1="5" x2="19" y2="19" /></svg>],
  ['created', 'last7', 'Added this week', 'Created in the last 7 days', <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="3" y1="10" x2="21" y2="10" /></svg>],
  ['suppliers', '3+', 'Well covered', '3 or more suppliers mapped', <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /></svg>],
  ['regulatory_type', 'High', 'High regulatory', 'Segment needs extra compliance', <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>],
];

export const defsFor = (tab: ServiceTab) => FILTER_DEFS.filter(d => d.tabs.includes(TAB_KEY[tab]));
export const filterCount = (f: ServiceFilters) => Object.values(f).reduce((n, v) => n + (v?.length ?? 0), 0);

export default function ServiceFilterDrawer({
  tab, sub, subCounts, results, loading, filters, onChange, onClose,
}: {
  tab: ServiceTab;
  sub: string;
  subCounts: Record<string, number>;
  results: number;
  loading: boolean;
  filters: ServiceFilters;
  onChange: (next: ServiceFilters) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [opts, setOpts] = useState<ServiceFilterOptions | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    setOpts(null);
    fetchServiceFilterOptions(ctrl.signal)
      .then(setOpts)
      .catch(e => { if (!ctrl.signal.aborted) toast.error('Could not load filter options', apiError(e, 'Please close the filters and try again.')); });
    return () => ctrl.abort();
  }, [toast]);

  /* Segment ids (e.g. SEG-0004) shown before each segment name. */
  const [segInfo, setSegInfo] = useState<Record<string, { code: string; reg: 'highly' | 'less' | null }> | null>(null);
  useEffect(() => { loadSegmentInfo().then(setSegInfo).catch(() => setSegInfo({})); }, []);
  const segCodes = segInfo;

  const defs = defsFor(tab);
  const optsLoading = !opts;
  const optionsOf = useMemo(() => {
    const out: Partial<Record<FilterKey, FacetOption[]>> = {};
    defs.forEach(d => {
      if (d.k === 'stype') out.stype = SVC_TYPES[tab].subs.map(s => ({ value: s.k, label: s.full, count: subCounts[s.k] ?? 0 }));
      else if (d.k === 'tds') out.tds = opts ? [{ value: '0', label: '0%', count: opts.total }] : [];
      else if (d.k === 'segment') out.segment = (opts?.segment ?? []).map(o => {
        const s = segInfo?.[o.value];
        return { ...o, code: s?.code || undefined, tag: s?.reg ? { text: s.reg === 'highly' ? 'High Regulatory' : 'Low Regulatory', tone: s.reg === 'highly' ? 'red' as const : 'green' as const } : undefined };
      });
      else out[d.k] = opts?.[d.k] ?? [];
    });
    return out;
  }, [opts, defs, tab, subCounts, segCodes]);
  /* Until a field's options (and, for segments, their ids) arrive, its picked
     values are bare ids — show a shimmer instead of "6". */
  const pending = (k: FilterKey) => (filters[k]?.length ?? 0) > 0
    && (k === 'segment' ? optsLoading || !segCodes : optsLoading && k !== 'stype' && k !== 'tds');
  const labelOf = (k: FilterKey, v: string) => {
    const o = optionsOf[k]?.find(x => x.value === v);
    return o ? (o.code ? `${o.code} · ${o.label}` : o.label) : v;
  };

  const n = filterCount(filters);
  const set = (k: FilterKey, vals: string[]) => onChange({ ...filters, [k]: vals });
  const toggle = (k: FilterKey, v: string) => {
    const cur = filters[k] ?? [];
    set(k, cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v]);
  };
  const applied = defs.flatMap(d => (filters[d.k] ?? []).map(v => ({ d, v, label: labelOf(d.k, v) })));
  const quick = QUICK;
  const total = opts?.total;

  /* Applied tags show on one row; the rest fold into a "+N" pill that opens
     the full list. Widths come from an invisible copy of every tag. */
  const [showAllApplied, setShowAllApplied] = useState(false);
  const [fit, setFit] = useState(applied.length);
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const appliedSig = applied.map(a => `${a.d.k}:${a.v}:${a.label}:${pending(a.d.k) ? 1 : 0}`).join('|');
  useLayoutEffect(() => {
    const row = rowRef.current, m = measureRef.current;
    if (!row || !m) return;
    const calc = () => {
      const tags = Array.from(m.children) as HTMLElement[];
      const GAP = 8, PLUS = 74;
      const avail = row.clientWidth;
      let used = 0, n = 0;
      for (let i = 0; i < tags.length; i++) {
        const w = tags[i].offsetWidth + (i ? GAP : 0);
        const reserve = i < tags.length - 1 ? PLUS + GAP : 0;
        if (used + w + reserve > avail) break;
        used += w; n++;
      }
      setFit(Math.max(n, tags.length ? 1 : 0));
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(row);
    return () => ro.disconnect();
  }, [appliedSig]);
  useEffect(() => { if (!applied.length) setShowAllApplied(false); }, [applied.length]);
  const tagEl = ({ d, v, label }: (typeof applied)[number], live: boolean) => (
    <span key={`${d.k}:${v}`} className="svfd-tag" title={`${d.t}: ${label}`}>
      <i>{d.t}:</i>{pending(d.k)
        ? <span className="svfd-tag__sk shimmer" aria-label="Loading" />
        : <span className="svfd-tag__v">{label.length > 9 ? `${label.slice(0, 9)}…` : label}</span>}
      <button type="button" aria-label={`Remove ${label}`} tabIndex={live ? 0 : -1} onClick={live ? () => toggle(d.k, v) : undefined}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
      </button>
    </span>
  );

  return createPortal((
    <div className="svfd-ov">
      {showAllApplied && applied.length > 0 && (
        <div className="svfd-ap-bd">
          <div className="svfd-ap" role="dialog" aria-modal="true" aria-label="Applied filters">
            <div className="svfd-ap__hd">
              <span className="svfd-ap__ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg></span>
              <div className="svfd-ap__titles">
                <b>Applied Filters</b>
                <small>All service types — {applied.length} filter{applied.length === 1 ? '' : 's'} applied</small>
              </div>
              <button type="button" className="svfd-ap__x" aria-label="Close" onClick={() => setShowAllApplied(false)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            <div className="svfd-ap__body">
              <section className="svfd-ap__card">
                <div className="svfd-ap__card-hd">
                  <span className="svfd-grp__ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg></span>
                  <b>Applied Filters</b>
                  <span className="svfd-grp__n">{applied.length}</span>
                </div>
                <div className="svfd-ap__scroll">
                  <table className="svfd-ap__tbl">
                    <thead><tr><th>Sr. No</th><th>Filter Fields</th><th>Value</th><th>Action</th></tr></thead>
                    <tbody>
                      {applied.map(({ d, v, label }, i) => (
                        <tr key={`${d.k}:${v}`}>
                          <td><span className="svfd-ap__sr">{i + 1}</span></td>
                          <td><span className="svfd-ap__ftxt">{d.t}</span></td>
                          <td>{pending(d.k)
                            ? <span className="svfd-tag__sk shimmer" aria-label="Loading" />
                            : <span className="svfd-ap__v" title={label}>{label}</span>}</td>
                          <td>
                            <button type="button" className="svfd-ap__rm" aria-label={`Remove ${label}`} title="Remove filter" onClick={() => toggle(d.k, v)}>
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
            <div className="svfd-ap__ft">
              <button type="button" className="svfd-ap__clear" onClick={() => { onChange({}); setShowAllApplied(false); }}>Clear all</button>
              <button type="button" className="svfd-ap__close" onClick={() => setShowAllApplied(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
      <aside className="svfd" role="dialog" aria-modal="true" aria-label="Filter services">
        <div className="svfd-hd">
          <span className="svfd-hd__ico">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
          </span>
          <div className="svfd-hd__txt">
            <b>Filter Services</b>
            <small>{n ? `${n} filter${n > 1 ? 's' : ''} applied` : 'No filters applied'} · {loading || total == null ? '…' : `${results} of ${total}`} {SVC_TYPES[tab].l}</small>
          </div>
          <button type="button" className="svfd-hdbtn" onClick={() => onChange({})} disabled={n === 0}>Clear All</button>
          <button type="button" className="svfd-x" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>

        <div className="svfd-applied">
          {applied.length ? (
            <>
              <div className="svfd-applied__hd"><b>Applied Filters</b></div>
              <div className="svfd-applied__list" ref={rowRef}>
                {applied.slice(0, fit).map(a => tagEl(a, true))}
                {applied.length > fit && (
                  <button type="button" className="svfd-applied__more" title="Show all applied filters" onClick={() => setShowAllApplied(true)}>
                    +{applied.length - fit} more
                  </button>
                )}
              </div>
              <div className="svfd-applied__measure" ref={measureRef} aria-hidden="true">
                {applied.map(a => tagEl(a, false))}
              </div>
            </>
          ) : (
            <div className="svfd-applied__empty">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>
              Pick options below — results update instantly.
            </div>
          )}
        </div>

        <div className="svfd-bd">
          <section className="svfd-grp svfd-grp--quick">
            <div className="svfd-grp__hd">
              <span className="svfd-grp__ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg></span>
              <b>Quick Filters</b>
            </div>
            <div className="svfd-qgrid">
              {quick.map(([k, v, title, hint, icon]) => {
                const on = (filters[k] ?? []).includes(v);
                return (
                  <button key={`${k}:${v}`} type="button" className={`svfd-qt${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggle(k, v)}>
                    <span className="svfd-qt__ico">{icon}</span>
                    <span className="svfd-qt__t"><b>{title}</b><small>{hint}</small></span>
                    {on && (
                      <span className="svfd-qt__tick" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {GROUPS.map((g, gi) => {
            const ds = defs.filter(d => d.g === gi);
            if (!ds.length) return null;
            const nSel = ds.reduce((t, d) => t + (filters[d.k]?.length ?? 0), 0);
            return (
              <section key={g.t} className="svfd-grp">
                <div className="svfd-grp__hd">
                  <span className="svfd-grp__ico">{g.icon}</span><b>{g.t}</b>
                  {nSel > 0 && <span className="svfd-grp__n">{nSel}</span>}
                </div>
                <div className="svfd-grid">
                  {ds.map((d, i) => (
                    <div key={d.k} className={`svfd-f${ds.length % 2 === 1 && i === ds.length - 1 ? ' svfd-f--wide' : ''}`}>
                      <span className="svfd-f__l">
                        {d.t}
                        {(filters[d.k]?.length ?? 0) > 0 && <span className="svfd-f__n">{filters[d.k]?.length}</span>}
                      </span>
                      {pending(d.k) ? (
                        <div className="svfd-f__sk" aria-busy="true" aria-label={`Loading ${d.t}`}>
                          <span className="shimmer" />
                        </div>
                      ) : (
                      <MasterMultiSelect
                        values={filters[d.k] ?? []}
                        options={(optionsOf[d.k] ?? []).map(o => ({ value: o.value, label: o.label, code: o.code, tag: o.tag }))}
                        placeholder={`Select ${d.t}`}
                        overflowAfter={1}
                        overflowTitle={d.t}
                        loading={optsLoading}
                        menuClassName="svfd-menu"
                        plusOpensMenu
                        bulkActions
                        closeOnScroll
                        onChange={vals => set(d.k, vals)}
                      />
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>

        <div className="svfd-ft">
          <button type="button" className="svfd-btn svfd-btn--ghost" onClick={() => onChange({})}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></svg>
            Reset
          </button>
          <button type="button" className="svfd-btn svfd-btn--primary" onClick={onClose}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
            Show Results{loading ? '' : ` (${results})`}
          </button>
        </div>
      </aside>
    </div>
  ), document.body);
}
