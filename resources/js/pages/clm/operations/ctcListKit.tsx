import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  MkSr, MkEntity, MkLine, MkClip, MkPill, MkDash, MkTwoLine, MkRow, MkCode, MasterIcon,
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupTable, MasterMapCard,
  type MasterColumn, type MkTone,
} from '../../../components/master-kit';
import Tooltip from '../../../components/ui/Tooltip';
import { Shimmer } from '../../../components/ui/Shimmer';
import api from '../../../api';
import { clmApiProblem } from '../shared/clmShared';
import { inits, type Clarification } from './clmOpsData';

export type Approver = { name: string; email?: string; role?: string; status?: string; acted_at?: string; remark?: string;
  /** The backend sends department / designation; dept / desig are the older names. */
  department?: string | null; designation?: string | null; dept?: string; desig?: string };
export type Party = {
  name?: string; referred?: string; badge?: string; source_id?: string; source_type?: string;
  contact?: string; contact_person?: string; category?: string; phone?: string; email?: string;
  city?: string; state?: string; country?: string;
  /** The contact picked when the counterparty was added to the contract. */
  contact_name?: string; contact_email?: string; contact_phone?: string; contact_designation?: string;
};
export type Detail = {
  counterparties?: Party[]; content_preview?: string | null; content?: string | null;
  versions?: { v: number; status?: string }[]; signed_document_url?: string | null; signature_request_id?: number | null;
  org_name?: string | null; agreement_type?: string | null; eff_date?: string | null; end_date?: string | null;
  approvers?: Approver[]; clarifications?: Clarification[]; created_by_name?: string | null; primary_approver_name?: string | null;
  notes?: { id?: number | null; text: string; by?: string | null; by_role?: string | null; date?: string | null }[];
  signing_recipients?: { name?: string; email?: string | null; role?: string | null; signed?: boolean; declined?: boolean; decline_reason?: string }[]; signature_declined_at?: string | null;
  submitted_at?: string | null;
  /** One row per draft sent for internal approval (backend draftRounds), oldest first. */
  draft_rounds?: DraftRound[];
};

export type DraftRound = { round: number; v: number; outcome?: string | null; outcome_at?: string | null; reason?: string | null };
export type RowExtra = {
  referred?: string; code?: string; version?: number; round?: number; rejectedRounds?: number;
  names?: string[]; labeled?: string[]; org?: string; type?: string; effDate?: string; endDate?: string;
  approvers?: Approver[]; signers?: { name: string; state: SegState }[]; declined?: boolean; clarN?: number; clarWait?: number; sentAt?: string;
};
export type SegState = 'ok' | 'x' | 'p' | 'c' | 'n';
type RowBasics = { type?: string; cp?: string[]; cpLabeled?: string[]; org?: string; effDate?: string; endDate?: string };
export type CtcState = 'ok' | 'p' | 'x' | 'c';

const ico = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
export const IC = {
  send: ico(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>),
  inbox: ico(<><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>),
  list: ico(<><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></>),
  ok: ico(<><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>),
  clock: ico(<><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>),
  x: ico(<><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></>),
  calendar: ico(<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>),
  award: ico(<><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></>),
  activity: ico(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><polyline points="8 15 10 13 12 15 16 11" /></>),
  plus: ico(<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>),
  round: ico(<><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></>),
  check: ico(<><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>),
  fileX: ico(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="9.5" y1="12.5" x2="14.5" y2="17.5" /><line x1="14.5" y1="12.5" x2="9.5" y2="17.5" /></>),
  pen: ico(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>),
  ban: ico(<><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></>),
  history: ico(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><path d="M12 7v5l4 2" /></>),
  doc: ico(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  /** Case to Case header (prototype): page with text lines. */
  docText: ico(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /><polyline points="10 9 9 9 8 9" /></>),
  org: ico(<><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="22" x2="9" y2="18" /><line x1="15" y1="22" x2="15" y2="18" /><line x1="8" y1="6" x2="8.01" y2="6" /><line x1="12" y1="6" x2="12.01" y2="6" /><line x1="16" y1="6" x2="16.01" y2="6" /><line x1="8" y1="10" x2="8.01" y2="10" /><line x1="12" y1="10" x2="12.01" y2="10" /><line x1="16" y1="10" x2="16.01" y2="10" /></>),
  users: ico(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  tag: ico(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>),
  shield: ico(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>),
  bubble: ico(<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />),
  chat: ico(<><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /><polyline points="9 10 7 12 9 14" /><line x1="7" y1="12" x2="15" y2="12" /></>),
  search: ico(<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>),
  lock: ico(<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>),
};

export const dashDate = (s?: string | null): string => (s && s !== '—' ? s.trim().replace(/\s+/g, '-') : '—');

export { dateSearchText } from '../shared/clmDateSearch';
const partyType = (label?: string): string => /\(([^)]+)\)\s*$/.exec(label ?? '')?.[1] ?? '';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fromIso = (s?: string | null): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''));
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1] ?? ''} ${m[1]}` : '';
};

export function termOf(from?: string, to?: string): string {
  const a = Date.parse(from ?? ''), b = Date.parse(to ?? '');
  if (Number.isNaN(a) || Number.isNaN(b)) return '';
  const days = Math.round((b - a) / 864e5) + 1;
  if (days <= 0) return '';
  if (days >= 365 && days % 365 <= 1) { const y = Math.round(days / 365); return `${y} yr${y > 1 ? 's' : ''}`; }
  return days >= 60 ? `${Math.round(days / 30.4)} months` : `${days} days`;
}

const approverTone = (s?: string): { tone: MkTone; label: string } => {
  const v = String(s ?? '').toLowerCase();
  if (v === 'approved') return { tone: 'green', label: 'Approved' };
  if (v === 'rejected') return { tone: 'red', label: 'Rejected' };
  if (v.startsWith('clarif')) return { tone: 'amber', label: 'Clarification' };
  return { tone: 'grey', label: 'Pending' };
};

export function saveBlob(data: Blob, name: string) {
  const u = URL.createObjectURL(data);
  const a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(u);
}

export const sentStamp = (iso?: string | null): string | undefined => {
  const t = iso ? new Date(iso) : null;
  if (!t || Number.isNaN(t.getTime())) return undefined;
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', ...o }).format(t);
  return `${part({ day: '2-digit', month: 'short', year: 'numeric' })} ${part({ hour: '2-digit', minute: '2-digit', hour12: false })}`;
};

/** The contract detail; `initial` (already loaded by the list, whose button showed the spinner) skips the fetch. */
export function useDetail(dbId: number, initial?: Detail | null) {
  const [detail, setDetail] = useState<Detail | null>(initial ?? null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (initial) return;
    let alive = true;
    api.get<{ data?: Detail }>(`/clm/ctc-contracts/${dbId}`)
      .then(({ data }) => { if (alive) setDetail(data?.data ?? {}); })
      .catch((e) => { if (alive) setError(clmApiProblem(e, 'Could not load the contract.')); });
    return () => { alive = false; };
  }, [dbId]);
  return { detail, error };
}

export function useCtcLookups(): { typeCodes: Record<string, string>; basics: Record<number, RowBasics> } {
  const [typeCodes, setTypeCodes] = useState<Record<string, string>>({});
  const [basics, setBasics] = useState<Record<number, RowBasics>>({});
  useEffect(() => {
    let alive = true;
    api.get<{ data?: { code?: string; name?: string }[] }>('/clm/agreement-types')
      .then(({ data }) => {
        if (alive) setTypeCodes(Object.fromEntries((data?.data ?? []).filter(x => x.name && x.code).map(x => [String(x.name).trim().toLowerCase(), String(x.code)])));
      }).catch(() => {});
    api.get<{ data?: (RowBasics & { dbId: number })[] }>('/clm/ctc-contracts')
      .then(({ data }) => { if (alive) setBasics(Object.fromEntries((data?.data ?? []).map(r => [r.dbId, r]))); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return { typeCodes, basics };
}

/** stamps: a value per id that changes when the contract does (e.g. its last message time): the row is then read again. */
export function useCtcExtras(ids: number[], stamps?: Record<number, string>): Record<number, RowExtra> {
  const [extra, setExtra] = useState<Record<number, RowExtra>>({});
  const asked = useRef<Map<number, string>>(new Map());
  const stampOf = (id: number) => stamps?.[id] ?? '';
  const key = ids.map(id => `${id}:${stampOf(id)}`).join(',');
  useEffect(() => {
    const todo = ids.filter(id => id && asked.current.get(id) !== stampOf(id));
    if (!todo.length) return;
    todo.forEach(id => asked.current.set(id, stampOf(id)));
    let alive = true;
    (async () => {
      /* One call per 100 rows (row-extras), not one show call per row: the same fields, without the document. */
      for (let i = 0; i < todo.length; i += 100) {
        const part = todo.slice(i, i + 100);
        const byId = await api.get<{ data?: Record<string, Detail> }>('/clm/ctc-contracts/row-extras', { params: { ids: part.join(',') } })
          .then(({ data }) => data?.data ?? {})
          .catch(() => { part.forEach(id => asked.current.delete(id)); return null; });
        if (!alive) return;
        if (!byId) continue;
        const got = part.filter(id => byId[id]).map(id => {
            const d = byId[id] ?? {};
            const cps = d.counterparties ?? [];
            const vers = d.versions ?? [];
            const dr = d.draft_rounds ?? [];
            let round = 0, rejected = 0, openRound = false;
            if (dr.length) {
              round = dr[dr.length - 1].round || dr.length;
              rejected = dr.filter(x => x.outcome === 'Rejected').length;
            } else for (const v of vers) {
              if (v.status === 'Under Review') { round++; openRound = true; }
              else if (v.status === 'Rejected' || v.status === 'Approved') {
                if (!openRound) round++;
                if (v.status === 'Rejected') rejected++;
                openRound = false;
              }
            }
            const x: RowExtra = {
              round: round || undefined, rejectedRounds: rejected,
              approvers: d.approvers ?? [],
              signers: (d.signing_recipients ?? []).map(s => ({ name: s.name ?? 'Signer', state: (s.signed ? 'ok' : s.declined ? 'x' : 'p') as SegState })),
              declined: !!d.signature_declined_at || (d.signing_recipients ?? []).some(s => !!s.declined),
              clarN: (d.clarifications ?? []).length, clarWait: (d.clarifications ?? []).filter(q => !q.response).length,
              referred: cps[0]?.referred, code: cps[0]?.source_id, sentAt: sentStamp(d.submitted_at),
              /* Contract V-number = drafts sent for review (as the form and Version History count them); the
                 history also logs every decision (approved / rejected / sent for signing) as its own entry. */
              version: vers.filter(v => (v.status || '').toLowerCase() === 'under review').length || undefined,
              names: cps.map(p => p.name ?? '').filter(Boolean),
              labeled: cps.map(p => (p.badge ? `${p.name ?? ''} (${p.badge.charAt(0)}${p.badge.slice(1).toLowerCase()})` : (p.name ?? ''))).filter(Boolean),
              org: d.org_name ?? undefined, type: d.agreement_type ?? undefined,
              effDate: fromIso(d.eff_date) || undefined, endDate: fromIso(d.end_date) || undefined,
            };
            return [id, x] as const;
          });
        const add: Record<number, RowExtra> = {};
        for (const g of got) if (g) add[g[0]] = g[1];
        if (Object.keys(add).length) setExtra(prev => ({ ...prev, ...add }));
      }
    })();
    return () => { alive = false; };
  }, [key]);
  return extra;
}

/** Agreement type: code pill, then the name in the Contract Title style (one line, cut by the column width). */
export function CtcTypeCell({ type, code }: { type?: string; code?: string }) {
  if (!type || type === '—') return <MkDash />;
  return (
    <span className="aws-type">
      {code && <span className="mk-codepill">{code}</span>}
      <MkEntity title={type} fit />
    </span>
  );
}

export function CtcPartyCell({ names, labeled, extra, onMore }: { names?: string[]; labeled?: string[]; extra?: RowExtra; onMore: () => void }) {
  const list = (names ?? []).filter(n => n && n !== '—');
  if (!list.length) return <MkDash />;
  const tag = [extra?.code, partyType(labeled?.[0])].filter(Boolean).join(' · ');
  return (
    <div className="ctc-live">
    <MkEntity size="lg" icon={inits(list[0])} title={list[0]} fit>
      {extra?.referred && <MkLine icon={IC.tag}>Referred as <b className="aws-ref"><MkClip text={extra.referred} max={22} /></b></MkLine>}
      <span className="aws-tags">
        {tag && <span className="aws-cptag">{tag}</span>}
        {list.length > 1 && (
          <Tooltip label={`View all ${list.length} counterparties`}>
            <button type="button" className="ctc-more" onClick={onMore}>{IC.users}+{list.length - 1} more</button>
          </Tooltip>
        )}
      </span>
    </MkEntity>
    </div>
  );
}

export function CtcOrgCell({ org }: { org?: string }) {
  if (!org || org === '—') return <MkDash />;
  return (
    <span className="aws-org ctc-live">
      <span className="mk-entity mk-entity--lg"><span className="mk-entity__ico">{IC.org}</span></span>
      <Tooltip label={org}><b>{org}</b></Tooltip>
    </span>
  );
}

export function CtcTermCell({ from, to }: { from?: string; to?: string }) {
  if (!from && !to) return <MkDash />;
  const t = termOf(from, to);
  return <span className="aws-term"><b>{dashDate(from)}</b><small>to {dashDate(to)}{t ? ` · ${t}` : ''}</small></span>;
}

const STATE_LABEL: Record<CtcState, string> = { ok: 'Approved', p: 'Pending', x: 'Rejected', c: 'Clarification' };

/** Bar label: the same master kit pill as the Case to Case status box. */
const BAR_TONE: Partial<Record<CtcState, 'green' | 'red' | 'sky' | 'cyan'>> = { ok: 'green', x: 'red', c: 'sky', p: 'cyan' };

export function CtcApprovalBar({ state, ok, n, rej = 0, onOpen }: { state: CtcState; ok: number; n: number; rej?: number; onOpen: () => void }) {
  /* A rejected contract counts and fills by its rejections (at least the one that rejected it), in red. */
  const rejected = state === 'x' ? Math.min(n, Math.max(rej, n ? 1 : 0)) : 0;
  const score = state === 'x' ? rejected : ok;
  // CS-4278: a rejected contract shows the whole bar red.
  const pct = state === 'x' ? 100 : n ? Math.round((score / n) * 100) : 0;
  const tip = `View approval details · ${ok} of ${n} approved${rejected ? ` · ${rejected} rejected` : n - ok ? ` · ${n - ok} pending` : ''}`;
  return (
    <Tooltip label={tip}>
      <button type="button" className={`ctc-sg is-${state}`} onClick={onOpen} aria-label={tip}>
        <span className="ctc-sg__top"><MkPill tone={BAR_TONE[state] ?? 'cyan'} dot>{STATE_LABEL[state]}</MkPill><span className="ctc-sg__sc">{score}<small>/{n}</small></span></span>
        <span className="ctc-sg__track"><span className="ctc-sg__fill" style={{ width: `${pct}%` }} /><span className="ctc-sg__knob" style={{ left: `${pct}%` }} /></span>
      </button>
    </Tooltip>
  );
}

const BOX_IC: Record<string, ReactNode> = {
  ok: ico(<polyline points="20 6 9 17 4 12" />),
  x: ico(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>),
  p: ico(<><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></>),
  none: ico(<><circle cx="12" cy="12" r="9" /><line x1="8" y1="12" x2="16" y2="12" /></>),
  c: ico(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />),
  pen: ico(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>),
};

/** Segments fill from the left by status (rejected / declined, approved / signed, clarification, pending), not by approver order. */
const SEG_RANK: Record<SegState, number> = { x: 0, ok: 1, c: 2, p: 3, n: 4 };
export const sortSegs = <T extends string>(segs: T[]) => [...segs].sort((a, b) => (SEG_RANK[a as SegState] ?? 9) - (SEG_RANK[b as SegState] ?? 9));

/** Status box labels are master kit pills, in the Segment Low / High Regulatory style. */
const BOX_TONE = { ok: 'green', x: 'red', p: 'cyan', none: 'grey', rdy: 'sky' } as const;

export function CtcStatusBox({ tone, icon, label, value, segs = [], foot, footIcon, tip, onClick }: {
  tone: 'ok' | 'p' | 'x' | 'none' | 'rdy'; icon: keyof typeof BOX_IC; label: string; value?: ReactNode;
  segs?: SegState[]; foot: string; footIcon?: ReactNode; tip?: string; onClick?: () => void;
}) {
  const body = (
    <>
      <span className="ctc-st__hd">
        <span className="ctc-st__ic">{BOX_IC[icon]}</span>
        <span className="ctc-st__h"><MkPill tone={BOX_TONE[tone]} dot>{label}</MkPill>{value != null && value !== '' && <b className="ctc-st__v">{value}</b>}</span>
      </span>
      <span className="ctc-st__seg">{segs.length ? sortSegs(segs).map((s, i) => <i key={i} className={`is-${s}`} />) : <i className="is-n" />}</span>
      <span className="ctc-st__ft">{footIcon ?? IC.clock}<span>{foot}</span></span>
    </>
  );
  const cls = `ctc-st is-${tone}`;
  const el = onClick
    ? <button type="button" className={cls} onClick={onClick} aria-label={tip || `${label} · ${foot}`}>{body}</button>
    : <span className={cls}>{body}</span>;
  return tip ? <Tooltip label={tip}>{el}</Tooltip> : el;
}

export function CtcCounterpartiesPopup({ code, title, dbId, names, labeled, onClose }: {
  code: string; title: string; dbId: number; names?: string[]; labeled?: string[]; onClose: () => void;
}) {
  const { detail, error } = useDetail(dbId);
  const list: Party[] = detail?.counterparties?.length
    ? detail.counterparties
    : (names ?? []).filter(n => n && n !== '—').map((name, i) => ({ name, badge: partyType(labeled?.[i]) }));
  const loading = !detail && !error;
  const typeOf = (p: Party) => (p.badge ? p.badge.charAt(0) + p.badge.slice(1).toLowerCase() : '');
  // Contact person: the signer picked in Stage 3 (Send for Signature) once there is one; before that the contact
  // picked when the counterparty was added, else the primary contact of its customer / supplier master (the detail
  // fills contact_person, phone, email and the address from the master). Location comes from the master address.
  // Recipients are saved in signing order: our organisation first (when it signs), then the parties.
  const recs = (detail?.signing_recipients ?? []).filter(r => r && (r.name || r.email));
  const skip = Math.max(0, recs.length - list.length);
  const same = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  const rows = list.map((p, i) => {
    const rec = recs[skip + i];
    const party = [
      <MkSr n={i + 1} />,
      <MkTwoLine title={<MkClip text={p.name || '—'} max={30} />}
        sub={<MkRow>{p.source_id && <MkCode code={p.source_id} />}{typeOf(p)}</MkRow>} />,
      p.referred ? <MkPill tone="teal" icon={IC.tag}><MkClip text={p.referred} max={22} /></MkPill> : <MkDash />
    ];
    const picked = p.contact_name || p.contact_email
      ? { name: p.contact_name || '', email: p.contact_email || '', phone: p.contact_phone || '', role: p.contact_designation || '' }
      : null;
    const person = rec?.name || picked?.name || p.contact_person || '';
    const email = rec?.email || picked?.email || p.email || '';
    // Only the e-mail is saved with a signer; its phone is known when it is the picked or the primary contact.
    const phone = rec
      ? (same(rec.email, picked?.email) ? picked?.phone : same(rec.email, p.email) ? p.phone : '') || ''
      : picked ? picked.phone || (same(picked.email, p.email) ? p.phone || '' : '') : p.phone || '';
    const role = (!rec || same(rec.email, picked?.email)) && picked?.role ? picked.role : p.category;
    // Location as in the prototype: state on top, country below (city only when there is no state).
    const loc = [p.state || p.city, p.country].filter((x, k, arr) => x && arr.indexOf(x) === k) as string[];
    return [
      ...party,
      person ? <MkTwoLine title={<MkClip text={person} max={20} />} sub={role ? <MkClip text={role} max={22} /> : undefined} /> : <MkDash />,
      phone || email ? <MkTwoLine title={phone || '—'} sub={<MkClip text={email || '—'} max={24} />} /> : <MkDash />,
      loc.length ? <MkTwoLine title={<MkClip text={loc[0]} max={20} />} sub={loc.slice(1).join(', ') || undefined} /> : <MkDash />,
    ];
  });
  const two = (a: number, b: number) => <span className="ctc-shim"><Shimmer width={a} height={11} radius={6} /><Shimmer width={b} height={9} radius={6} /></span>;
  const shimRows = Array.from({ length: Math.min(5, Math.max(2, list.length)) }, () => [
    <Shimmer width={26} height={26} radius={8} />,
    two(120, 84), <Shimmer width={78} height={22} radius={999} />, two(96, 64), two(104, 132), two(72, 52),
  ]);
  return (
    <MasterPopup className="ctc-pop"
      size="medium"
      width={1000}
      icon={IC.users}
      title={`Counterparties · ${code}`}
      sub={<><MkClip text={title || 'Untitled contract'} max={60} /> — {list.length} {list.length === 1 ? 'counterparty' : 'counterparties'}</>}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>{error || 'Read-only · edit from Edit CTC Contract'}</MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={onClose}>Close</MasterPopupButton>}
    >
      <MasterPopupCard icon={IC.users} title="Counterparties & References" count={list.length}>
        <MasterPopupTable
          alignLeft
          maxRows={5}
          head={['Sr. No', 'Counterparty', 'Referred As', 'Contact Person', 'Contact Details', 'Location']}
          rows={loading ? shimRows : rows}
        />
      </MasterPopupCard>
    </MasterPopup>
  );
}

export function CtcDownloadMenu({ heading, left, top, zIndex, onPdf, onWord, onClose }: {
  heading: string; left: number; top: number; zIndex?: number; onPdf: () => void; onWord: () => void; onClose: () => void;
}) {
  return createPortal(
    <>
      <div className="aws-menu-bd" style={zIndex ? { zIndex: zIndex + 1 } : undefined} onClick={onClose} />
      <div className="aws-menu" role="menu" style={{ left, top, ...(zIndex ? { zIndex: zIndex + 2 } : {}) }}>
        <div className="aws-menu__hd">{heading}</div>
        <button type="button" role="menuitem" onClick={onPdf}>
          <span className="aws-menu__ic is-pdf">{IC.doc}</span>
          <span><b>PDF Document</b><small>Print-ready .pdf · A4</small></span>
        </button>
        <button type="button" role="menuitem" onClick={onWord}>
          <span className="aws-menu__ic is-doc">{IC.doc}</span>
          <span><b>Word Document</b><small>Editable .docx for MS Word</small></span>
        </button>
      </div>
    </>,
    document.body,
  );
}

export function CtcApproversPopup({ code, title, sent, sentTime, state, approvers, rejReason, onClose }: {
  code: string; title: string; sent?: string; /** Optional time shown under the sent date. */ sentTime?: string; state: CtcState; approvers: Approver[]; rejReason?: string | null; onClose: () => void;
}) {
  const is = (a: Approver, s: string) => String(a.status ?? '').toLowerCase().startsWith(s);
  const ok = approvers.filter(a => is(a, 'approved')).length;
  const rej = approvers.filter(a => is(a, 'rejected')).length;
  const clar = approvers.filter(a => is(a, 'clarif')).length;
  const pend = approvers.length - ok - rej - clar;
  const headline = state === 'ok' ? 'Fully Approved' : state === 'x' ? 'Rejected' : state === 'c' || clar ? 'Clarification In Progress' : 'Approval Pending';
  const columns = (start: number): MasterColumn<Approver>[] => [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_a, i) => <MkSr n={start + i + 1} /> },
    { key: 'who', label: 'Internal Approver', width: 300, align: 'left', indent: true,
      render: a => (
        <MkEntity icon={inits(a.name)} title={a.name || '—'} maxChars={32}>
          <MkLine>{[a.department || a.dept, a.designation || a.desig, a.role || 'Approver'].filter(Boolean).join(' · ')}</MkLine>
        </MkEntity>
      ) },
    { key: 'sent', label: 'Approval Sent Date & Time', width: 190,
      render: () => (sentTime
        ? <span className="aws-stc"><b className="aws-dt">{dashDate(sent)}</b><small>{sentTime}</small></span>
        : <b className="aws-dt">{dashDate(sent)}</b>) },
    { key: 'st', label: 'Status', width: 190,
      render: a => {
        const t = approverTone(a.status);
        return (
          <span className="aws-stc">
            <MkPill tone={t.tone} dot>{t.label}</MkPill>
            <small>{t.label === 'Pending' ? 'Awaiting decision' : (a.acted_at || '—')}</small>
          </span>
        );
      } },
    { key: 'rm', label: 'Remark', width: 240, align: 'left',
      render: a => {
        const t = approverTone(a.status);
        const text = a.remark || (t.label === 'Rejected' ? rejReason : '') || '';
        return <span className={`aws-rm${text ? '' : ' is-nil'}`}>{text ? <MkClip text={text} max={70} /> : (t.label === 'Pending' ? 'Not reviewed yet' : 'No remark')}</span>;
      } },
  ];
  return (
    <MasterPopup className="ctc-pop" formHeader width={1040} icon={IC.shield}
      title={`Internal Approval Status · ${code}`}
      sub={<><MkClip text={title || 'Untitled contract'} max={60} /> — {headline} · {ok} of {approvers.length} approvers approved.</>}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Read-only · approval status of {code}</MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.6)}Close</MasterPopupButton>}>
      <MasterMapCard icon={MasterIcon.user()} cardTitle="Internal Approvers"
        cardSub={<>{ok} approved · {pend} pending · {rej} rejected{clar ? ` · ${clar} clarification` : ''}</>}
        rows={approvers} rowKey={(a, i) => `${a.email ?? a.name}-${i}`} columns={columns}
        unit="approvers"
        emptyTitle="No internal approvers" />
    </MasterPopup>
  );
}

/** CS-4288: a remark / decline reason in quotes, cut after 3 lines; the whole text in the tooltip when it is cut. */
export function CtcClampQuote({ text, className, quotes = true }: { text: string; className: string; quotes?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return (
    <Tooltip label={<span className="ctc-clamp-tip">{text}</span>} disabled={!cut} maxWidth={360}>
      {/* The box (padding, background) is the outer span; only the inner text is clamped, so no part of line 4 shows in the padding. */}
      <span className={`${className} ctc-clamp`}><span ref={ref} className="ctc-clamp3">{quotes ? `“${text}”` : text}</span></span>
    </Tooltip>
  );
}
