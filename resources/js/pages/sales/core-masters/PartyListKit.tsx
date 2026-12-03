import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Tooltip from '../../../components/ui/Tooltip';
import { MasterMultiSelect } from '../../../components/ui/MasterMultiSelect';
import '../../p2p/p2p-master-management/service-management/service-management.css';
import './partyList.css';

/* Shared pieces of the Customer and Consignee lists (Kryptone_V2 prototype
   port): icons, flag/status helpers, the cut-off tooltip and the filter-drawer
   multi-select. The filter drawer is the Service Management one (svfd-* in
   service-management.css, MasterMultiSelect dropdowns). */

/* ── Icons (prototype SL_I) ── */
export const P = {
  bldg: <><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="6" x2="9.01" y2="6" /><line x1="15" y1="6" x2="15.01" y2="6" /><line x1="9" y1="10" x2="9.01" y2="10" /><line x1="15" y1="10" x2="15.01" y2="10" /><line x1="9" y1="14" x2="9.01" y2="14" /><line x1="15" y1="14" x2="15.01" y2="14" /><path d="M10 22v-4h4v4" /></>,
  pin: <><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>,
  globe: <><circle cx="12" cy="12" r="9.5" /><line x1="2.5" y1="12" x2="21.5" y2="12" /><path d="M12 2.5a14.5 14.5 0 0 1 0 19M12 2.5a14.5 14.5 0 0 0 0 19" /></>,
  home: <><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>,
  phone: <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />,
  mail: <><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22,6 12,13 2,6" /></>,
  edit: <><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></>,
  shield: <path d="M12 2l8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z" />,
  x: <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>,
  search: <><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>,
  truck: <><rect x="1" y="3" width="15" height="13" rx="1" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>,
  copy: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
  user: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
  sliders: <><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></>,
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></>,
  plus: <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>,
  grid: <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>,
  flag: <><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></>,
  warn: <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />,
  cat: <><path d="M3 9l1-5h16l1 5" /><path d="M3 9h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" /></>,
  shieldOk: <><path d="M12 2l8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z" /><path d="M9 12l2 2 4-4" /></>,
  shieldChk: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>,
  checkCircle: <><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>,
  userPlus: <><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><line x1="20" y1="8" x2="20" y2="14" /><line x1="23" y1="11" x2="17" y2="11" /></>,
  wa: <path d="M21 11.5a8.4 8.4 0 0 1-12.5 7.4L3 21l2.1-5.4A8.4 8.4 0 1 1 21 11.5z" />,
  cal: <><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>,
  bolt: <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />,
  star: <path d="M12 2l3 6 6 .9-4.5 4.3 1 6.3L12 16.6 6.5 19.5l1-6.3L3 8.9 9 8z" />,
  xCircle: <><circle cx="12" cy="12" r="9" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></>,
  check: <polyline points="20 6 9 17 4 12" />,
  reset: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>,
  info: <><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>,
  chev: <polyline points="6 9 12 15 18 9" />,
  selAll: <><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>,
  funnel: <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />,
  unlink: <><path d="M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71" /><line x1="8" y1="2" x2="8" y2="5" /><line x1="2" y1="8" x2="5" y2="8" /><line x1="16" y1="19" x2="16" y2="22" /><line x1="19" y1="16" x2="22" y2="16" /></>,
  layers: <><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></>,
};
export const sv = (path: ReactNode, size = 14, sw = 2.2) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{path}</svg>
);
export const WA_GLYPH = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 1 1-4.2 15.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8zm-3.1 4.1c-.2 0-.5 0-.7.3-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3 2.4 1 2.9.8 3.4.7.5-.1 1.7-.7 1.9-1.4.2-.7.2-1.2.2-1.4l-.5-.3-1.9-.9c-.3-.1-.4-.1-.6.1l-.8 1c-.2.2-.3.2-.6.1a6.8 6.8 0 0 1-3.4-3c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.5l-.9-2c-.2-.5-.4-.5-.6-.5z" /></svg>
);

/* ── Classification flags (prototype FLAG / FLAG_I) ── */
export type FlagKind = 'gold' | 'star' | 'highrisk' | 'blacklisted';
const FLAG_KIND: Record<string, FlagKind> = {
  'standard': 'gold', 'new / probation': 'gold', 'new': 'gold', 'probation': 'gold',
  'premium': 'star', 'vip': 'star', 'strategic / key account': 'star', 'strategic': 'star', 'key account': 'star',
  'credit hold': 'highrisk', 'watchlist': 'highrisk',
  'blacklisted': 'blacklisted',
};
export const FLAG_ICON: Record<FlagKind, ReactNode> = {
  star: <polygon points="12 2 15.1 8.6 22 9.6 17 14.5 18.2 21.5 12 18.2 5.8 21.5 7 14.5 2 9.6 8.9 8.6 12 2" />,
  gold: <><circle cx="12" cy="8" r="6" /><polyline points="8.2 13.9 7 22 12 19 17 22 15.8 13.9" /></>,
  highrisk: <path d="M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />,
  blacklisted: <><circle cx="12" cy="12" r="9" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></>,
};
export const flagKind = (f: string): FlagKind => FLAG_KIND[f.trim().toLowerCase()] ?? 'gold';
export const KEY_ACCOUNTS = ['VIP', 'Premium', 'Strategic / Key Account'];

/* Prototype rule: a watch / hold / blacklist / probation flag, or high risk = Non Compliant. */
const NON_COMPLIANT_FLAGS = ['watchlist', 'credit hold', 'blacklisted', 'new / probation'];
export const compliantOf = (flag: string, risk: string): 'Compliant' | 'Non Compliant' =>
  (NON_COMPLIANT_FLAGS.includes(flag.trim().toLowerCase()) || risk === 'High') ? 'Non Compliant' : 'Compliant';

/** "Low" / "Medium" / "High" from a risk-level master value ("Low Risk", "high", …). */
export const riskOf = (r?: string | null) => {
  const v = String(r ?? '').replace(/\s*risk\s*$/i, '').trim();
  if (!v) return '';
  return v.charAt(0).toUpperCase() + v.slice(1).toLowerCase();
};
export const isHighReg = (s?: string | null) => String(s ?? '').toLowerCase().startsWith('high');
export const dmy = (d: Date | null) => d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : '';
/* TEMPORARY placeholder for the "created on" date under the code: the list APIs do not send
   created_at yet. Stable per record (derived from the code), so a row keeps the same date across
   reloads. Remove once the API returns the real date (rows then use it automatically). */
export const dummyCreated = (code: string): Date => {
  let h = 0;
  for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) >>> 0;
  return new Date(2025, h % 12, 1 + (h % 28));
};
export const parseDate = (s?: string | null): Date | null => {
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
};
export const sinceBucket = (d: Date | null) => {
  if (!d) return '';
  const now = new Date();
  const m = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth();
  return m <= 3 ? 'Last 3 months' : m <= 6 ? '3 – 6 months' : m <= 12 ? '6 – 12 months' : 'Over 12 months';
};
export const SINCE_OPTS = ['Last 3 months', '3 – 6 months', '6 – 12 months', 'Over 12 months'];

export const OPT_DOT: Record<string, string> = {
  'Low Risk': '#059669', 'Medium Risk': '#d97706', 'High Risk': '#dc2626',
  'Compliant': '#059669', 'Non Compliant': '#dc2626',
  'WhatsApp Enabled': '#16a34a', 'Not on WhatsApp': '#94a3b8',
};

/* ── Filter drawer model ── */
export type Sec<K extends string, R> = { key: K; title: string; ico: ReactNode; multi?: boolean; val: (r: R) => string | string[]; opts?: string[]; seed?: string[] };
export const secHit = <K extends string, R>(s: Sec<K, R>, r: R, list: string[]) => {
  const v = s.val(r);
  return Array.isArray(v) ? v.some(x => list.includes(x)) : list.includes(v);
};
export const passAll = <K extends string, R>(secs: Sec<K, R>[], r: R, f: Record<K, string[]>, except?: K) =>
  secs.every(s => s.key === except || !f[s.key].length || secHit(s, r, f[s.key]));
export const filtCount = <K extends string, R>(secs: Sec<K, R>[], f: Record<K, string[]>) =>
  secs.reduce((n, s) => n + f[s.key].length, 0);

/* Text that may be cut with "…" or a 2-line clamp: tooltip with the full value only when it is cut. */
export function Clip({ text, className, as = 'span' }: { text: string; className?: string; as?: 'span' | 'b' }) {
  const ref = useRef<HTMLElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setCut(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  }, [text]);
  const Tag = as as 'span';
  const node = <Tag ref={ref as React.RefObject<HTMLSpanElement>} className={className}>{text}</Tag>;
  return cut ? <Tooltip label={text}>{node}</Tooltip> : node;
}

/* ── Filter drawer — same component look as the Service Management filter (ServiceFilterDrawer:
   svfd-* in service-management.css, MasterMultiSelect dropdowns with Select All / Clear / Done).
   Changes apply as they are picked. Render it only while open. ── */
export function PartyFilterDrawer<K extends string, R>(props: {
  open: boolean; onClose: () => void; noun: string; title: string;
  secs: Sec<K, R>[];
  groups: { title: string; sub: string; keys: K[]; ico: ReactNode }[];
  presets: { key: K; vals: string[]; title: string; sub: string; ico: ReactNode }[];
  base: R[]; allRows: R[]; filt: Record<K, string[]>; setFilt: (f: Record<K, string[]>) => void; empty: () => Record<K, string[]>;
  shown: number;
}) {
  const { secs, filt, base } = props;
  const n = filtCount(secs, filt);
  const setSec = (k: K, v: string[]) => props.setFilt({ ...filt, [k]: v });
  const secOf = (k: K) => secs.find(s => s.key === k)!;
  const optsOf = (s: Sec<K, R>): string[] => {
    if (s.opts) return s.opts;
    const set = new Set<string>(s.seed ?? []);
    (s.multi ? props.allRows : base).forEach(r => { const v = s.val(r); (Array.isArray(v) ? v : [v]).forEach(x => { if (x) set.add(x); }); });
    const seed = s.seed ?? [];
    return [...seed, ...Array.from(set).filter(x => !seed.includes(x)).sort((a, b) => a.localeCompare(b))];
  };
  const countsOf = (s: Sec<K, R>): Record<string, number> => {
    const m: Record<string, number> = {};
    base.filter(r => passAll(secs, r, filt, s.key)).forEach(r => { const v = s.val(r); (Array.isArray(v) ? v : [v]).forEach(x => { if (x) m[x] = (m[x] || 0) + 1; }); });
    return m;
  };
  const applied = secs.flatMap(s => filt[s.key].map(v => ({ s, v })));
  const remove = (k: K, v: string) => setSec(k, filt[k].filter(x => x !== v));

  /* Applied tags show on one row; the rest fold into a "+N more" pill that opens the full list
     (same as the Service filter). Widths come from an invisible copy of every tag. */
  const [showAll, setShowAll] = useState(false);
  const [fit, setFit] = useState(applied.length);
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const sig = applied.map(a => `${a.s.key}:${a.v}`).join('|');
  useLayoutEffect(() => {
    const row = rowRef.current, m = measureRef.current;
    if (!row || !m) return;
    const calc = () => {
      const tags = Array.from(m.children) as HTMLElement[];
      const GAP = 8, PLUS = 74;
      const avail = row.clientWidth;
      let used = 0, c = 0;
      for (let i = 0; i < tags.length; i++) {
        const w = tags[i].offsetWidth + (i ? GAP : 0);
        const reserve = i < tags.length - 1 ? PLUS + GAP : 0;
        if (used + w + reserve > avail) break;
        used += w; c++;
      }
      setFit(Math.max(c, tags.length ? 1 : 0));
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(row);
    return () => ro.disconnect();
  }, [sig, props.open]);
  useEffect(() => { if (!applied.length) setShowAll(false); }, [applied.length]);
  if (!props.open) return null;

  const tagEl = ({ s, v }: (typeof applied)[number], live: boolean) => (
    <span key={`${s.key}:${v}`} className="svfd-tag" title={`${s.title}: ${v}`}>
      <i>{s.title}:</i><span className="svfd-tag__v">{v.length > 9 ? `${v.slice(0, 9)}…` : v}</span>
      <button type="button" aria-label={`Remove ${v}`} tabIndex={live ? 0 : -1} onClick={live ? () => remove(s.key, v) : undefined}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
      </button>
    </span>
  );
  const funnel = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>;
  const xIco = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>;

  return (
    <div className="svfd-ov">
      {showAll && applied.length > 0 && (
        <div className="svfd-ap-bd">
          <div className="svfd-ap" role="dialog" aria-modal="true" aria-label="Applied filters">
            <div className="svfd-ap__hd">
              <span className="svfd-ap__ico">{funnel}</span>
              <div className="svfd-ap__titles">
                <b>Applied Filters</b>
                <small>All {props.noun} — {applied.length} filter{applied.length === 1 ? '' : 's'} applied</small>
              </div>
              <button type="button" className="svfd-ap__x" aria-label="Close" onClick={() => setShowAll(false)}>{xIco}</button>
            </div>
            <div className="svfd-ap__body">
              <section className="svfd-ap__card">
                <div className="svfd-ap__card-hd">
                  <span className="svfd-grp__ico">{funnel}</span>
                  <b>Applied Filters</b>
                  <span className="svfd-grp__n">{applied.length}</span>
                </div>
                <div className="svfd-ap__scroll">
                  <table className="svfd-ap__tbl">
                    <thead><tr><th>Sr. No</th><th>Filter Fields</th><th>Value</th><th>Action</th></tr></thead>
                    <tbody>
                      {applied.map(({ s, v }, i) => (
                        <tr key={`${s.key}:${v}`}>
                          <td><span className="svfd-ap__sr">{i + 1}</span></td>
                          <td><span className="svfd-ap__ftxt">{s.title}</span></td>
                          <td><span className="svfd-ap__v" title={v}>{v}</span></td>
                          <td>
                            <button type="button" className="svfd-ap__rm" aria-label={`Remove ${v}`} title="Remove filter" onClick={() => remove(s.key, v)}>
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
              <button type="button" className="svfd-ap__clear" onClick={() => { props.setFilt(props.empty()); setShowAll(false); }}>Clear all</button>
              <button type="button" className="svfd-ap__close" onClick={() => setShowAll(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
      <aside className="svfd" role="dialog" aria-modal="true" aria-label={props.title}>
        <div className="svfd-hd">
          <span className="svfd-hd__ico">{funnel}</span>
          <div className="svfd-hd__txt">
            <b>{props.title}</b>
            <small>{n ? `${n} filter${n > 1 ? 's' : ''} applied` : 'No filters applied'} · {props.shown} of {base.length} {props.noun}</small>
          </div>
          <button type="button" className="svfd-hdbtn" onClick={() => props.setFilt(props.empty())} disabled={n === 0}>Clear All</button>
          <button type="button" className="svfd-x" onClick={props.onClose} aria-label="Close">{xIco}</button>
        </div>

        <div className="svfd-applied">
          {applied.length ? (
            <>
              <div className="svfd-applied__hd"><b>Applied Filters</b></div>
              <div className="svfd-applied__list" ref={rowRef}>
                {applied.slice(0, fit).map(a => tagEl(a, true))}
                {applied.length > fit && (
                  <button type="button" className="svfd-applied__more" title="Show all applied filters" onClick={() => setShowAll(true)}>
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
              {props.presets.map(p => {
                const on = filt[p.key].length === p.vals.length && p.vals.every(v => filt[p.key].includes(v));
                return (
                  <button key={p.title} type="button" className={`svfd-qt${on ? ' is-on' : ''}`} aria-pressed={on}
                    onClick={() => setSec(p.key, on ? [] : [...p.vals])}>
                    <span className="svfd-qt__ico">{sv(p.ico, 15)}</span>
                    <span className="svfd-qt__t"><b>{p.title}</b><small>{p.sub}</small></span>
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

          {props.groups.map(g => {
            const nSel = g.keys.reduce((t, k) => t + filt[k].length, 0);
            return (
              <section key={g.title} className="svfd-grp">
                <div className="svfd-grp__hd">
                  <span className="svfd-grp__ico">{sv(g.ico)}</span><b>{g.title}</b>
                  {nSel > 0 && <span className="svfd-grp__n">{nSel}</span>}
                </div>
                <div className="svfd-grid">
                  {g.keys.map((k, i) => {
                    const s = secOf(k);
                    const counts = countsOf(s);
                    return (
                      <div key={k} className={`svfd-f${g.keys.length % 2 === 1 && i === g.keys.length - 1 ? ' svfd-f--wide' : ''}`}>
                        <span className="svfd-f__l">
                          {s.title}
                          {filt[k].length > 0 && <span className="svfd-f__n">{filt[k].length}</span>}
                        </span>
                        <MasterMultiSelect
                          values={filt[k]}
                          options={optsOf(s).map(o => ({ value: o, label: o, count: counts[o] ?? 0 }))}
                          placeholder={`Select ${s.title}`}
                          overflowAfter={1}
                          overflowTitle={s.title}
                          menuClassName="svfd-menu"
                          plusOpensMenu
                          bulkActions
                          closeOnScroll
                          onChange={vals => setSec(k, vals)}
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        <div className="svfd-ft">
          <button type="button" className="svfd-btn svfd-btn--ghost" onClick={() => props.setFilt(props.empty())}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></svg>
            Reset
          </button>
          <button type="button" className="svfd-btn svfd-btn--primary" onClick={props.onClose}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
            Show Results ({props.shown})
          </button>
        </div>
      </aside>
    </div>
  );
}

/* ── Contact persons of a customer / consignee: the primary address's contact, then every other
   address that has a contact person (GET /customers and /consignees rows). ── */
export type PartyContact = {
  name: string; desig: string; atype: string;
  city: string; state: string; country: string; zip: string;
  phone: string; email: string; wa: boolean;
};
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
export const contactsOf = (d: any): PartyContact[] => {
  const s = (v: unknown) => String(v ?? '').trim();
  const primary: PartyContact = {
    name: s(d.contact), desig: s(d.cpDesig), atype: s(d.addrType),
    city: s(d.city), state: s(d.state), country: s(d.country), zip: s(d.pin),
    phone: s(d.phone), email: s(d.email), wa: d.whatsapp === 'Yes',
  };
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const others: PartyContact[] = (Array.isArray(d.locations) ? d.locations : []).map((a: any) => ({
    name: s(a.cp_name), desig: s(a.cp_designation), atype: s(a.type),
    city: s(a.city), state: s(a.state), country: s(a.country), zip: s(a.pin),
    phone: s(a.cp_contact), email: s(a.cp_email), wa: s(a.cp_whatsapp).toLowerCase() === 'yes',
  }));
  return [primary, ...others].filter(c => c.name);
};

/* "+N more" segments / "+N" contacts — read-only list popup (prototype cuListModal / slm-lmodal). */
export function PartyListModal(props: {
  kind: 'seg' | 'contact'; who: 'Customer' | 'Consignee'; code: string; name: string; domestic: boolean;
  segs: { name: string; code: string; reg: 'hi' | 'lo' | null }[];
  contacts: PartyContact[];
  onClose: () => void;
}) {
  const seg = props.kind === 'seg';
  const n = seg ? props.segs.length : props.contacts.length;
  const unit = seg ? 'segment' : 'contact person';
  const ico = seg ? P.layers : P.users;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') props.onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onClose]);
  return (
    <div className="plm-ov" onMouseDown={e => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className={`plm${seg ? '' : ' plm--wide'}`} role="dialog" aria-modal="true" aria-label={`${props.who} ${seg ? 'Segments' : 'Contact Persons'}`}>
        <div className="plm-hd">
          <span className="plm-hd__ico">{sv(ico, 22)}</span>
          <div className="plm-hd__mid">
            <div className="plm-hd__t">{props.who} {seg ? 'Segments' : 'Contact Persons'} · {props.code}</div>
            <div className="plm-hd__s">{props.name} — {n} {unit}{n === 1 ? '' : 's'}</div>
          </div>
          <button type="button" className="plm-hd__x" onClick={props.onClose} aria-label="Close">{sv(P.x, 15)}</button>
        </div>
        <div className="plm-bd">
          <div className="plm-card">
            <div className="plm-sec">
              <span className="plm-sec__ico">{sv(ico, 13)}</span>
              <b>{seg ? 'Mapped Segments' : 'Addresses & Contact Persons'} <span className="plm-count">{n}</span></b>
            </div>
            <div className="plm-tblwrap">
              <table className="plm-tbl">
                <thead>
                  {seg
                    ? <tr><th>Sr. No</th><th>Segment ID</th><th className="l">Segment Name</th><th>Regulatory Type</th></tr>
                    : <tr><th>Sr. No</th><th className="l">Contact Person</th><th className="l">Address Type &amp; Location</th><th className="l">Contact Details</th><th>WhatsApp</th></tr>}
                </thead>
                <tbody>
                  {seg
                    ? props.segs.map((s, i) => (
                      <tr key={i}>
                        <td><span className="cul-sr">{i + 1}</span></td>
                        <td>{s.code ? <span className="plm-mid">{s.code}</span> : <span className="cul-nomap">—</span>}</td>
                        <td className="l"><span className="plm-mseg">{s.name}</span></td>
                        <td>{s.reg
                          ? <span className={`cul-reg ${s.reg === 'hi' ? 'is-hi' : 'is-lo'}`}><i />{s.reg === 'hi' ? 'High' : 'Low'} Regulatory</span>
                          : <span className="cul-nomap">—</span>}</td>
                      </tr>
                    ))
                    : props.contacts.map((p, i) => {
                      const loc = [p.city, p.state, p.country].filter((x, k, a) => x && a.indexOf(x) === k).join(', ');
                      return (
                        <tr key={i}>
                          <td><span className="cul-sr">{i + 1}</span></td>
                          <td className="l"><div className="plm-mc"><b>{p.name}</b><small>{p.desig || '—'}</small></div></td>
                          <td className="l">
                            <div className="plm-mc">
                              <span className="cul-type"><span className="cul-type__dot" /><span className="cul-type__t">{p.atype || 'Address'}</span></span>
                              <small>{loc || '—'}{p.zip ? ` · ${props.domestic ? 'PIN' : 'ZIP'} ${p.zip}` : ''}</small>
                            </div>
                          </td>
                          <td className="l"><div className="plm-mc"><b>{p.phone || '—'}</b><small>{p.email || '—'}</small></div></td>
                          <td>{p.wa
                            ? <span className="cul-status is-low"><i />Enabled</span>
                            : <span className="cul-status is-off"><i />Disabled</span>}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div className="plm-ft">
          <span className="plm-ft__note">{sv(P.info, 13)}Read-only · edit from Edit {props.who}</span>
          <button type="button" className="plm-btn" onClick={props.onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

/* Prev · 1 2 3 · Next pager with "Showing X–Y of N noun(s)" (prototype bst-pager). */
export function PartyPager({ total, page, size, noun, onPage }: { total: number; page: number; size: number; noun: string; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  const st = (page - 1) * size;
  const end = Math.min(total, st + size);
  return (
    <div className="cul-pager">
      <span className="cul-pg-info">
        {total
          ? <>Showing <b>{st + 1}–{end}</b> of <b>{total}</b> {noun}{total === 1 ? '' : 's'}</>
          : <>Showing <b>0</b> {noun}s</>}
      </span>
      {total > 0 && (
        <div className="cul-pg-ctrls">
          <button type="button" className="cul-pg-btn" disabled={page === 1} onClick={() => onPage(page - 1)}>Prev</button>
          {Array.from({ length: pages }, (_, i) => i + 1).map(n => (
            <button key={n} type="button" className={`cul-pg-num${n === page ? ' is-active' : ''}`} onClick={() => onPage(n)}>{n}</button>
          ))}
          <button type="button" className="cul-pg-btn" disabled={page === pages} onClick={() => onPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}

/* International / Domestic tabs + Filters button + search with match chip (prototype parch-main-row). */
export function PartyToolbar(props: {
  scope: 'international' | 'domestic'; onScope: (s: 'international' | 'domestic') => void;
  labels: [string, string]; counts: { international: number; domestic: number };
  nFilt: number; onFilters: () => void; filterTip: string;
  q: string; setQ: (v: string) => void; placeholder: string; matches: number;
}) {
  const needle = props.q.trim();
  /* Browsers ignore autocomplete="off" and drop the saved login email in here on page load, which filters the
     list. A read-only field is never autofilled, so it stays read-only until the user focuses it. */
  const [searchRo, setSearchRo] = useState(true);
  return (
    <div className="cul-mainrow">
      <div className="cul-tabs" role="tablist">
        {([['international', props.labels[0], P.globe], ['domestic', props.labels[1], P.home]] as const).map(([k, l, ico]) => (
          <button key={k} type="button" role="tab" aria-selected={props.scope === k} className={`cul-tab${props.scope === k ? ' is-active' : ''}`} onClick={() => props.onScope(k)}>
            <span className="cul-tab__ico">{sv(ico, 15)}</span>
            <span className="cul-tab__lbl">{l}</span>
            <span className="cul-tab__c">{props.counts[k]}</span>
          </button>
        ))}
      </div>
      <div className="cul-tools">
        <Tooltip label={props.filterTip}>
          <button type="button" className={`cul-fbtn${props.nFilt ? ' is-on' : ''}`} onClick={props.onFilters}>
            <span className="cul-fbtn__ico">{sv(P.sliders, 15)}</span>
            <span className="cul-fbtn__lbl">Filters</span>
            {props.nFilt > 0 && <span className="cul-fbtn__badge">{props.nFilt}</span>}
          </button>
        </Tooltip>
        <div className="cul-search">
          <span className="cul-search__ico">{sv(P.search, 14)}</span>
          <input
            type="search" name="party-list-search" autoComplete="off" autoCorrect="off" spellCheck={false}
            data-lpignore="true" data-1p-ignore="true" data-form-type="other"
            readOnly={searchRo} onFocus={() => setSearchRo(false)} onBlur={() => { if (!props.q) setSearchRo(true); }}
            placeholder={props.placeholder} value={props.q} onChange={e => props.setQ(e.target.value)}
          />
          {needle && <span className={`cul-search__res${props.matches ? '' : ' is-empty'}`}>{props.matches ? `${props.matches} match${props.matches > 1 ? 'es' : ''}` : 'No matches'}</span>}
          {props.q && (
            <Tooltip label="Clear search">
              <button type="button" className="cul-search__clear" aria-label="Clear search" onClick={() => props.setQ('')}>{sv(P.x, 13)}</button>
            </Tooltip>
          )}
        </div>
      </div>
    </div>
  );
}

/* Prototype option lists for the drawer (cufdJs / cnfdJs). Values found in the data that are not
   in these lists are still offered after them. */
export const CATEGORY_OPTS = ['Retailer', 'Wholesaler', 'Distributor', 'Dealer / Stockist', 'Manufacturer / OEM', 'Institutional / B2B', 'Government / PSU', 'Trading House', 'End User / Direct Buyer'];
export const FLAG_OPTS = ['Standard', 'Premium', 'VIP', 'Strategic / Key Account', 'New / Probation', 'Credit Hold', 'Watchlist', 'Blacklisted'];
