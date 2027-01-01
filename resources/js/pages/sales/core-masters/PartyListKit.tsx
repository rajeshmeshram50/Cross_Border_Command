import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import api from '../../../api';
import Tooltip from '../../../components/ui/Tooltip';
import { useToast } from '../../../contexts/ToastContext';
import { saveBlobResponse } from '../../../utils/downloadFile';
import { formatDmy } from '../../../utils/formatDmy';
import { fetchCustomerMasterBundle, readCustomerMasterBundle, writeCustomerMasterBundle } from './customer/customerBundleCache';
import {
  MasterHeaderButton, MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupTable,
  MkSr, MkCodeChip, MkTwoLine, MkTag, MkPill, MkBadge, MkDash, MkClip, MkSpin, useMasterPageLock, type MasterFilterOption, type MkTone,
  MkCode, MkEntity, MkLine, MkLineSep, MkStack, MkId, MkPlace, MkLoc, MkPerson, type MasterColumn, MasterIcon, TableFooter,
} from '../../../components/master-kit';
import { mailComposeLink } from './partyOrigin';
import './PartyListKit.css';

/* Shared pieces of the Customer and Consignee lists: icons, flag / status / date helpers, filter-drawer
   model, contact rows and the "+N more" popup. */

/* ── Icons ── */
export const P = {
  bldg: MasterIcon.building.paths,
  pin: MasterIcon.mapPin.paths,
  globe: <><circle cx="12" cy="12" r="9.5" /><line x1="2.5" y1="12" x2="21.5" y2="12" /><path d="M12 2.5a14.5 14.5 0 0 1 0 19M12 2.5a14.5 14.5 0 0 0 0 19" /></>,
  home: MasterIcon.home.paths,
  phone: <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />,
  mail: MasterIcon.mail.paths,
  edit: MasterIcon.edit.paths,
  shield: <path d="M12 2l8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z" />,
  search: <><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>,
  truck: <><rect x="1" y="3" width="15" height="13" rx="1" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>,
  copy: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
  user: MasterIcon.user.paths,
  sliders: <><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></>,
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  upload: MasterIcon.upload.paths,
  download: MasterIcon.download.paths,
  plus: MasterIcon.plus.paths,
  grid: <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>,
  flag: MasterIcon.flag.paths,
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
  reset: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>,
  info: <><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>,
  selAll: <><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>,
  funnel: <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />,
  unlink: <><path d="M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71" /><line x1="8" y1="2" x2="8" y2="5" /><line x1="2" y1="8" x2="5" y2="8" /><line x1="16" y1="19" x2="16" y2="22" /><line x1="19" y1="16" x2="22" y2="16" /></>,
  layers: MasterIcon.layers.paths,
  tag: MasterIcon.tag.paths,
};
export const sv = (path: ReactNode, size = 14, sw = 2.2) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{path}</svg>
);
/** "Export All" header button: GET {base}/export with the list's params (Excel, one row per contact).
    Filters the list applies in the browser go as ids[]. */
export function PartyExportButton({ base, noun, total, getParams }: {
  base: '/customers' | '/consignees';
  noun: 'Customer' | 'Consignee';
  total: number;
  getParams: () => Promise<Record<string, unknown>>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  // The whole list waits while the file downloads (no Add, Import, Edit or tab switch mid-export).
  useMasterPageLock(busy);
  const plural = `${noun}s`;
  const run = async () => {
    if (busy || !total) return;
    setBusy(true);
    try {
      const res = await api.get<Blob>(`${base}/export`, { responseType: 'blob', params: { ...(await getParams()), format: 'xlsx' } });
      const name = saveBlobResponse(res, `${plural}_${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success('Export ready', `${name} has been downloaded.`);
    } catch {
      toast.error('Export failed', `Could not export the ${plural.toLowerCase()}. Please try again.`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Tooltip label={total ? `Download the ${total} ${(total === 1 ? noun : plural).toLowerCase()} in this list as Excel` : `No ${plural.toLowerCase()} to export`}>
      <MasterHeaderButton onClick={run} disabled={busy || !total} aria-busy={busy || undefined}>
        {busy ? <MkSpin /> : MasterIcon.download(14, 2.4)}{busy ? 'Exporting…' : `Export All ${plural}`}
      </MasterHeaderButton>
    </Tooltip>
  );
}

export const WA_GLYPH = (
  <svg width="12" height="12" viewBox="-0.4 0.8 24 24" fill="currentColor" aria-hidden><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 1 1-4.2 15.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8zm-3.1 4.1c-.2 0-.5 0-.7.3-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3 2.4 1 2.9.8 3.4.7.5-.1 1.7-.7 1.9-1.4.2-.7.2-1.2.2-1.4l-.5-.3-1.9-.9c-.3-.1-.4-.1-.6.1l-.8 1c-.2.2-.3.2-.6.1a6.8 6.8 0 0 1-3.4-3c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.5l-.9-2c-.2-.5-.4-.5-.6-.5z" /></svg>
);

/* ── Classification flags ── */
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
const FLAG_TONE: Record<FlagKind, MkTone> = { gold: 'gold', star: 'teal', highrisk: 'amber', blacklisted: 'crimson' };

/** Classification & Flags cell: the flag's kit pill, or a dash when there is no classification. */
export function PartyFlagPill({ flag }: { flag?: string | null }) {
  if (!flag) return <MkDash />;
  const fk = flagKind(flag);
  return <MkPill tone={FLAG_TONE[fk]} icon={sv(FLAG_ICON[fk], 11)}><MkClip text={flag} max={10} /></MkPill>;
}
export function PartyRegPill({ reg }: { reg: 'hi' | 'lo' }) {
  const text = reg === 'hi' ? 'High Regulatory' : 'Low Regulatory';
  return <MkPill tone={reg === 'hi' ? 'red' : 'green'} dot title={text}><span>{text}</span></MkPill>;
}
export const KEY_ACCOUNTS = ['VIP', 'Premium', 'Strategic / Key Account'];

/* A watch / hold / blacklist / probation flag, or high risk, means Non Compliant. */
const NON_COMPLIANT_FLAGS = ['watchlist', 'credit hold', 'blacklisted', 'new / probation'];
export const compliantOf = (flag: string, risk: string): 'Compliant' | 'Non Compliant' =>
  (NON_COMPLIANT_FLAGS.includes(flag.trim().toLowerCase()) || risk === 'High') ? 'Non Compliant' : 'Compliant';

type DocTally = { core_total_documents?: number; core_verified_signed?: number };
const TALLY_POOL = 6;
type DocsState = { token: unknown; key: string; map: Map<number, number | 'err'> };
export function useDocsPending(type: 'customer' | 'consignee', ids: (number | undefined)[], token?: unknown) {
  const key = [...new Set(ids.filter((v): v is number => typeof v === 'number' && v > 0))].join(',');
  const [st, setSt] = useState<DocsState>({ token: null, key: '', map: new Map() });
  useEffect(() => {
    const map = new Map<number, number | 'err'>();
    if (!key) { setSt({ token, key, map }); return; }
    let live = true;
    const queue = key.split(',').map(Number);
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined && live; id = queue.shift()) {
        try {
          const t = (await api.get<{ data?: DocTally }>(`/segment-uploads/${type}/${id}/vault`, { params: { tally: 1 }, timeout: 8000 })).data?.data ?? {};
          map.set(id, Math.max(0, Number(t.core_total_documents ?? 0) - Number(t.core_verified_signed ?? 0)));
        } catch { map.set(id, 'err'); }
      }
    };
    void Promise.all(Array.from({ length: Math.min(TALLY_POOL, queue.length) }, worker)).then(() => { if (live) setSt({ token, key, map }); });
    return () => { live = false; };
  }, [type, key, token]);
  const ready = st.token === token && st.key === key;
  return useCallback((id?: number): number | null | undefined => {
    if (typeof id !== 'number' || id <= 0) return undefined;
    if (!ready) return null;
    const v = st.map.get(id);
    return v === 'err' || v === undefined ? undefined : v;
  }, [ready, st]);
}
type DocsRow = { c: { db_id?: number }; compliant: 'Compliant' | 'Non Compliant'; docsPending?: number | null };
export function usePartyDocsPending<R extends DocsRow>(type: 'customer' | 'consignee', rows: R[]): { rows: R[]; loading: boolean } {
  const pendingOf = useDocsPending(type, rows.map(r => r.c.db_id), rows);
  return useMemo(() => {
    const out = rows.map(r => {
      const docsPending = pendingOf(r.c.db_id);
      return docsPending === undefined ? r : { ...r, docsPending, compliant: docsPending ? 'Non Compliant' : r.compliant };
    });
    return { rows: out, loading: out.some(r => r.docsPending === null) };
  }, [rows, pendingOf]);
}
export function usePickDocsStatus(type: 'customer' | 'consignee', ids: (number | undefined)[]) {
  const pendingOf = useDocsPending(type, ids);
  return useCallback((id: number | undefined, status: string): { label: string; ok: boolean } | undefined => {
    const pending = pendingOf(id);
    if (pending === null) return undefined;
    return pending ? { label: 'Non Compliant', ok: false } : { label: status, ok: status === 'Compliant' };
  }, [pendingOf]);
}
export function PartyCompliantPill({ status, pending }: { status: 'Compliant' | 'Non Compliant'; pending?: number | null }) {
  const n = pending ?? 0;
  const ok = status === 'Compliant' && !n;
  return <MkPill tone={ok ? 'green' : 'red'} dot title={n ? `${n} mandatory document${n === 1 ? '' : 's'} pending` : undefined}>{ok ? 'Compliant' : 'Non Compliant'}</MkPill>;
}

/** "Low" / "Medium" / "High" from a risk-level master value ("Low Risk", "high", …). */
export const riskOf = (r?: string | null) => {
  const v = String(r ?? '').replace(/\s*risk\s*$/i, '').trim();
  if (!v) return '';
  return v.charAt(0).toUpperCase() + v.slice(1).toLowerCase();
};
export const isHighReg = (s?: string | null) => String(s ?? '').toLowerCase().startsWith('high');

export type PartySeg = { name: string; code: string; reg: 'hi' | 'lo' | null };
export const partySeg = (s: { name: string; code?: string | null; regulatory_status?: string | null }): PartySeg =>
  ({ name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' : 'lo') : null });

export function PartySegCell({ segs, onMore }: { segs: PartySeg[]; onMore: () => void }) {
  const seg = segs[0];
  if (!seg) return <MkDash />;
  return (
    <MkStack>
      <MkTag title={seg.name}>{seg.name}</MkTag>
      {seg.code && <MkId>{seg.code}</MkId>}
      {seg.reg && <PartyRegPill reg={seg.reg} />}
      {segs.length > 1 && <span className="pty-seg-more"><MkBadge title={`View all ${segs.length} segments`} onClick={onMore}>+{segs.length - 1} more</MkBadge></span>}
    </MkStack>
  );
}
export const dmon = (d: Date | null) => d ? formatDmy(d) : '';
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

/* ── Server-side list filters (GET /customers and GET /consignees share them) ── */
/** One value of a {customers|consignees}/filter-options facet. */
export type Facet = { value: string | number; label: string; count: number; code?: string | null; iso?: string | null };
export type SegFacet = Facet & { id?: number; name?: string; regulatory_status?: string | null };

/* "… Since" buckets (sinceBucket) as months ago in (lo, hi]. */
const SINCE_RANGE: [number | null, number | null][] = [[null, 3], [3, 6], [6, 12], [12, null]];
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** created_from / created_to for the picked buckets; null when they are not one unbroken range. */
export const sinceDates = (picked: string[]): Record<string, string> | null => {
  const idx = picked.map(p => SINCE_OPTS.indexOf(p)).filter(i => i >= 0).sort((a, b) => a - b);
  if (!idx.length) return {};
  if (idx.some((v, i) => i > 0 && v !== idx[i - 1] + 1)) return null;
  const lo = SINCE_RANGE[idx[0]][0];
  const hi = SINCE_RANGE[idx[idx.length - 1]][1];
  const now = new Date();
  return {
    ...(hi !== null ? { created_from: ymd(new Date(now.getFullYear(), now.getMonth() - hi, 1)) } : {}),
    ...(lo !== null ? { created_to: ymd(new Date(now.getFullYear(), now.getMonth() - lo, 0)) } : {}),
  };
};
export const waParam = (picked: string[]) => picked.length === 1 ? (picked[0] === 'WhatsApp Enabled' ? 'yes' : 'no') : '';

/* Drawer options. */
export const plainOpt = (v: string): MasterFilterOption => ({ value: v, label: v, dot: OPT_DOT[v] });
/** The seed values first (in their order), then the facet's other values A–Z. */
export const withSeed = (seed: string[], list?: Facet[]) => {
  const vals = (list ?? []).map(x => String(x.value)).filter(v => !seed.includes(v)).sort((a, b) => a.localeCompare(b));
  return [...seed, ...vals];
};
/** Segment rows carry the SEG code and the regulatory badge; the value is the segment id. */
export const segOptions = (list?: SegFacet[]): MasterFilterOption[] => (list ?? []).map(g => ({
  value: String(g.id ?? g.value), label: g.name ?? g.label,
  seg: { code: g.code ?? undefined, reg: g.regulatory_status ? (isHighReg(g.regulatory_status) ? 'hi' as const : 'lo' as const) : undefined },
}));

/** The customer master bundle (countries, states, segments …), from the session cache or the API. */
type Named = { id?: number; name: string };
export type PartyBundle = {
  countries?: { id: number; name: string }[]; states?: { id: number; name: string; country_id: number | string }[]; segments?: { name: string }[];
  customer_types?: Named[]; customer_classifications?: Named[]; risk_levels?: Named[]; address_types?: Named[];
};
/* The bundle also sends inactive rows (status 'inactive', for the Add / Edit form); the list filters and the
   import checks use the active ones only. */
const activeOnly = (b: PartyBundle): PartyBundle => Object.fromEntries(Object.entries(b).map(([k, v]) => [k,
  Array.isArray(v) ? v.filter(r => String((r as { status?: string | null })?.status ?? '').trim().toLowerCase() !== 'inactive') : v])) as PartyBundle;
export const loadPartyBundle = (): Promise<PartyBundle> => {
  const cached = readCustomerMasterBundle<PartyBundle>();
  if (cached) return Promise.resolve(activeOnly(cached));
  return fetchCustomerMasterBundle<PartyBundle>()
    .then(b => { writeCustomerMasterBundle(b); return activeOnly(b); })
    .catch(() => ({}));
};
/** State / Region options: the states of the countries in a country facet (no API state filter). */
export const statesOf = (bundle: PartyBundle, countries?: Facet[]) => {
  // The API sends states' country_id as a string and countries' id as a number: compare as strings.
  const ids = new Set((bundle.countries ?? []).filter(c => (countries ?? []).some(x => String(x.value) === c.name)).map(c => String(c.id)));
  return Array.from(new Set((bundle.states ?? []).filter(s => ids.has(String(s.country_id))).map(s => s.name))).sort((a, b) => a.localeCompare(b));
};



/* ── Contact persons: the row's flat contacts[] (oldest first); older rows fall back to the primary
   address's contact plus every other address with a contact person. ── */
export type PartyContact = {
  name: string; desig: string; atype: string;
  city: string; state: string; country: string; zip: string;
  phone: string; email: string; wa: boolean;
};
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
export const contactsOf = (d: any): PartyContact[] => {
  const s = (v: unknown) => String(v ?? '').trim();
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const fromAddress = (a: any): PartyContact => ({
    name: s(a.cp_name), desig: s(a.cp_designation), atype: s(a.type),
    city: s(a.city), state: s(a.state), country: s(a.country), zip: s(a.pin),
    phone: s(a.cp_contact), email: s(a.cp_email), wa: s(a.cp_whatsapp).toLowerCase() === 'yes',
  });
  if (Array.isArray(d.contacts) && d.contacts.length) return d.contacts.map(fromAddress).filter((c: PartyContact) => c.name);
  const primary: PartyContact = {
    name: s(d.contact), desig: s(d.cpDesig), atype: s(d.addrType),
    city: s(d.city), state: s(d.state), country: s(d.country), zip: s(d.pin),
    phone: s(d.phone), email: s(d.email), wa: d.whatsapp === 'Yes',
  };
  return [primary, ...(Array.isArray(d.locations) ? d.locations : []).map(fromAddress)].filter(c => c.name);
};


/* "+N more" segments / "+N" contacts popup. Segments 560px, contact persons 784px. */
const INFO_PAGE = 5;
export type PartyInfoType = { name: string; group: string; tone: MkTone };

const INFO_KIND = {
  seg: { ico: P.layers, unit: 'segment', title: 'Segments', card: 'Mapped Segments', head: ['Sr. No', 'Segment ID', 'Segment Name', 'Regulatory Type'] },
  type: { ico: P.tag, unit: 'type', title: 'Types', card: 'Mapped Types', head: ['Sr. No', 'Type', 'Type Group'] },
  contact: { ico: P.users, unit: 'contact person', title: 'Contact Persons', card: 'Addresses & Contact Persons', head: ['Sr. No', 'Contact Person', 'Address Type & Location', 'Contact Details', 'WhatsApp'] },
} as const;

export function PartyInfoPopup(props: {
  kind: 'seg' | 'contact' | 'type'; who: 'Customer' | 'Consignee' | 'Supplier'; code: string; name: string; domestic: boolean;
  segs: { name: string; code: string; reg: 'hi' | 'lo' | null }[];
  contacts: PartyContact[];
  types?: PartyInfoType[];
  onClose: () => void;
  /** Over another full-screen layer (e.g. the consignee form), pass a higher stacking order. */
  zIndex?: number;
  className?: string;
}) {
  const [page, setPage] = useState(1);
  const cfg = INFO_KIND[props.kind];
  const types = props.types ?? [];
  const n = props.kind === 'seg' ? props.segs.length : props.kind === 'type' ? types.length : props.contacts.length;
  const start = (page - 1) * INFO_PAGE;
  const rows = props.kind === 'seg'
    ? props.segs.slice(start, start + INFO_PAGE).map((s, i) => [
      <MkSr n={start + i + 1} />,
      s.code ? <MkCodeChip>{s.code}</MkCodeChip> : <MkDash />,
      <MkTag title={s.name}>{s.name}</MkTag>,
      s.reg ? <PartyRegPill reg={s.reg} /> : <MkDash />,
    ])
    : props.kind === 'type'
    ? types.slice(start, start + INFO_PAGE).map((t, i) => [
      <MkSr n={start + i + 1} />,
      <MkPill tone={t.tone} dot>{t.name}</MkPill>,
      t.group,
    ])
    : props.contacts.slice(start, start + INFO_PAGE).map((p, i) => {
      const loc = [p.city, p.state, p.country].filter((x, k, a) => x && a.indexOf(x) === k).join(', ');
      return [
        <MkSr n={start + i + 1} />,
        /* Long values are cut at 20 characters (full text in a tooltip), as on the list. */
        <MkTwoLine title={<MkClip text={p.name || '—'} max={20} />} sub={<MkClip text={p.desig || '—'} max={20} />} />,
        <MkTwoLine sub={<><MkClip text={loc || '—'} max={20} />{p.zip && ` · ${props.domestic ? 'PIN' : 'ZIP'} ${p.zip}`}</>}>
          <MkPill tone="teal" dot type>{p.atype || 'Address'}</MkPill>
        </MkTwoLine>,
        <MkTwoLine title={p.phone || '—'} sub={<MkClip text={p.email || '—'} max={20} />} />,
        p.wa ? <MkPill tone="green" dot>Enabled</MkPill> : <MkPill tone="grey" dot>Disabled</MkPill>,
      ];
    });
  const narrow = props.kind !== 'contact';
  const head = props.kind === 'type' ? ['Sr. No', `${props.who} Type`, 'Type Group'] : [...cfg.head];
  return (
    <MasterPopup
      size={narrow ? 'narrow' : 'medium'}
      width={narrow ? 760 : undefined}
      className={`pty-info-pop pty-grad mk-std${props.className ? ` ${props.className}` : ''}`}
      zIndex={props.zIndex}
      icon={sv(cfg.ico, 22)}
      title={`${props.who} ${cfg.title} · ${props.code}`}
      sub={`${props.name} — ${n} ${cfg.unit}${n === 1 ? '' : 's'}`}
      onClose={props.onClose}
      footerStart={<MasterPopupNote icon={sv(P.info, 13)}>Read-only · edit from Edit {props.who}</MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={props.onClose}>Close</MasterPopupButton>}
    >
      <MasterPopupCard icon={sv(cfg.ico, 14)} title={props.kind === 'type' ? `Mapped ${props.who} Types` : cfg.card} count={n}>
        <MasterPopupTable alignLeft head={head} rows={rows} />
        {n > 0 && <TableFooter plain total={n} page={page} pageSize={INFO_PAGE} onPage={setPage} unit={`${cfg.unit}${n === 1 ? '' : 's'}`} />}
      </MasterPopupCard>
    </MasterPopup>
  );
}



/* Default drawer option lists; values found in the data but not listed are offered after them. */
export const CATEGORY_OPTS = ['Retailer', 'Wholesaler', 'Distributor', 'Dealer / Stockist', 'Manufacturer / OEM', 'Institutional / B2B', 'Government / PSU', 'Trading House', 'End User / Direct Buyer'];
export const FLAG_OPTS = ['Standard', 'Premium', 'VIP', 'Strategic / Key Account', 'New / Probation', 'Credit Hold', 'Watchlist', 'Blacklisted'];

/* ── List columns both pages show (each page adds its own and picks the order) ── */
/** What a Customer / Consignee list row needs for the shared columns. */
export type PartyListRow = {
  code: string; name: string; category: string; flag: string; intl: boolean; created: Date | null;
  state: string; country: string; iso: string; gst: string; zip: string;
  contact: string; phone: string; email: string; wa: boolean; contacts: PartyContact[];
  segs: { name: string; code: string; reg: 'hi' | 'lo' | null }[];
  compliant: 'Compliant' | 'Non Compliant';
  docsPending?: number | null;
};

const PARTY_CLIP = {
  list: { country: 11, state: 8, zip: 6, place: 11, contact: 14, email: 15 },
  profile: { country: 22, state: 18, zip: 10, place: 20, contact: 24, email: 30 },
};

export function partyColumns<R extends PartyListRow>(o: {
  /** "Customer" or "Consignee": column labels and the created-on hint. */
  noun: string;
  /** The Name column's icon (building / truck). */
  icon: ReactNode;
  /** Index of the page's first row, for Sr. No. */
  start: number;
  /** Column widths that differ between the two lists. */
  widths: { seg: number; flag: number; loc: number };
  /** "+N more" segments / "+N" contacts. */
  onMore: (row: R, kind: 'seg' | 'contact') => void;
  profile?: boolean;
}): Record<'sr' | 'code' | 'name' | 'seg' | 'flag' | 'loc' | 'contact' | 'comp', MasterColumn<R>> {
  const clip = o.profile ? PARTY_CLIP.profile : PARTY_CLIP.list;
  return {
    sr: { key: 'sr', label: 'Sr. No', width: 46, render: (_, i) => <MkSr n={o.start + i + 1} /> },
    code: { key: 'code', label: `${o.noun} Code`, width: 88, render: r => <MkCode code={r.code} date={dmon(r.created)} dateTitle={`${o.noun} created on`} /> },
    name: {
      key: 'name', label: o.noun, width: 179, align: 'left', indent: true,
      render: r => (
        <MkEntity icon={o.icon} title={r.name} maxChars={17}>
          {r.category && <MkPill tone="teal" dot type><MkClip text={r.category} max={9} /></MkPill>}
          {(r.state || r.country) && <MkLine teal icon={MasterIcon.mapPin(11)}><span className="mk-clip"><MkClip text={[r.state, r.country].filter(Boolean).join(', ')} max={11} /></span></MkLine>}
        </MkEntity>
      ),
    },
    seg: {
      key: 'seg', label: `${o.noun} Segment`, width: o.widths.seg,
      render: r => <PartySegCell segs={r.segs} onMore={() => o.onMore(r, 'seg')} />,
    },
    flag: { key: 'flag', label: 'Classification & Flags', width: o.widths.flag, render: r => <PartyFlagPill flag={r.flag} /> },
    loc: {
      key: 'loc', label: 'Location', width: o.widths.loc, align: 'left',
      render: r => (r.intl ? (
        <MkPlace icon={sv(P.globe, 15)} title={r.country || '—'} maxChars={clip.country} extra={r.iso ? <MkBadge title="Country code">{r.iso}</MkBadge> : undefined}>
          {o.profile ? (
            <>
              <MkLine icon={MasterIcon.mapPin(11)}>{r.state ? <MkClip text={r.state} max={clip.state} /> : '—'}</MkLine>
              <MkLine><em>ZIP</em>{r.zip ? <MkClip text={r.zip} max={clip.zip} /> : '—'}</MkLine>
            </>
          ) : (
            <MkLine icon={MasterIcon.mapPin(11)}>{r.state ? <MkClip text={r.state} max={clip.state} /> : '—'}<MkLineSep /><em>ZIP</em>{r.zip ? <MkClip text={r.zip} max={clip.zip} /> : '—'}</MkLine>
          )}
        </MkPlace>
      ) : (
        <MkLoc place={r.state || '—'} region={r.country || 'India'} sub={r.gst ? `GST ${r.gst}` : undefined} none="No GST state code" maxChars={clip.place} />
      )),
    },
    contact: {
      key: 'contact', label: 'Contact Person', width: 142, align: 'left',
      render: r => {
        if (!r.contact && !r.phone && !r.email) return <MkDash />;
        const extra = Math.max(0, r.contacts.length - 1);
        return (
          <MkPerson title={r.contact || '—'} maxChars={clip.contact} extra={extra > 0 ? <MkBadge tone="teal" title={`View all ${extra + 1} contacts`} onClick={() => o.onMore(r, 'contact')}>+{extra}</MkBadge> : undefined}>
            {r.phone && (r.wa
              ? <MkLine whatsapp icon={WA_GLYPH} title="WhatsApp enabled">{r.phone}</MkLine>
              : <MkLine icon={sv(P.phone, 11)}>{r.phone}</MkLine>)}
            {r.email && <MkLine icon={MasterIcon.mail()}><a {...mailComposeLink(r.email)}><MkClip text={r.email} max={clip.email} /></a></MkLine>}
          </MkPerson>
        );
      },
    },
    comp: { key: 'comp', label: 'Compliant Status', width: 124, render: r => <PartyCompliantPill status={r.compliant} pending={r.docsPending} /> },
  };
}
