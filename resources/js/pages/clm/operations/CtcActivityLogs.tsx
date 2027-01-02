import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../api';
import { MkSubLine } from '../../../components/master-kit';
import { CtcClampQuote } from './ctcListKit';
import './ctc.css';

export type CtcLogVersion = { v: number; label: string; status: string; date: string; by: string };
export type CtcLogSigner = { name: string; role?: string; signed: boolean; signed_at: string | null; declined?: boolean; decline_reason?: string; declined_at?: string | null };
export type CtcLogEvent = { at: string | null; title: string; by: string; detail?: string; cat: 'nw' | 'cp' | 'rv' | 'sv' | 'ok' | 'x' | 'cq'; icon?: ReactNode };
export type CtcLogApprover = { name?: string; role?: string; status?: string; acted_at?: string; remark?: string };

type Tone = 't' | 'ok' | 'x' | 'am' | 'in' | 'vi';
type TimelineEvent = { type?: string; text?: string | null; by?: string | null; at_iso?: string | null; at?: string | null; clarification_id?: number | null;
  reminder_no?: number | null; clarification_ids?: number[] | null; reminded?: { name?: string | null; email?: string | null }[] };
type Entry = { at: Date; title: string; detail?: string; quote?: string; by: string; tone: Tone; icon: ReactNode };

const svg = (d: ReactNode, w = 2.2) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const IC = {
  hist: svg(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><polyline points="12 7 12 12 15 14" /></>),
  x: svg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 2.4),
  user: svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  empty: svg(<><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>, 1.8),
};
const CAT: Record<string, { tone: Tone; icon: ReactNode }> = {
  dc: { tone: 'x', icon: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="9.5" y1="12.5" x2="14.5" y2="17.5" /><line x1="14.5" y1="12.5" x2="9.5" y2="17.5" /></>) },
  x: { tone: 'x', icon: svg(<><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></>) },
  rv: { tone: 'am', icon: svg(<><polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></>) },
  rm: { tone: 'am', icon: svg(<><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>) },
  sg: { tone: 'ok', icon: svg(<><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></>) },
  ok: { tone: 'ok', icon: svg(<polyline points="20 6 9 17 4 12" />, 2.6) },
  snd: { tone: 'in', icon: svg(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>) },
  ver: { tone: 'vi', icon: svg(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><polyline points="12 7 12 12 15 14" /></>) },
  cp: { tone: 't', icon: svg(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /></>) },
  nw: { tone: 'vi', icon: svg(<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>, 2.6) },
  cq: { tone: 'am', icon: svg(<><circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><line x1="12" y1="17" x2="12.01" y2="17" /></>) },
  rs: { tone: 't', icon: svg(<><polyline points="9 10 4 15 9 20" /><path d="M20 4v7a4 4 0 0 1-4 4H4" /></>) },
  nt: { tone: 'in', icon: svg(<><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></>) },
  sv: { tone: 't', icon: svg(<><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /></>) },
};
const catOf = (title: string) => {
  const t = title.toLowerCase();
  return /declin/.test(t) ? 'dc' : /reject/.test(t) ? 'x' : /returned for revision|revision|resubmit/.test(t) ? 'rv' : /reminder/.test(t) ? 'rm'
    : /signed|signing completed/.test(t) ? 'sg' : /approved/.test(t) ? 'ok' : /sent|resent|submitted/.test(t) ? 'snd'
    : /version|v\d+ created/.test(t) ? 'ver' : /counterpart/.test(t) ? 'cp' : /created/.test(t) ? 'nw' : 'sv';
};
const parse = (v?: string | null): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  if (!isNaN(d.getTime())) return d;
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
  return m ? new Date(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) : null;
};
const p2 = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;

function build(versions: CtcLogVersion[], approvers: CtcLogApprover[], signers: CtcLogSigner[]): Entry[] {
  const out: Entry[] = [];
  const add = (at: Date | null, title: string, by: string, detail?: string, quote?: string) => {
    if (!at) return;
    const c = CAT[catOf(title)];
    out.push({ at, title, by: by || 'System', detail, quote, tone: c.tone, icon: c.icon });
  };
  versions.forEach(v => {
    const label = v.label || v.status || `Version ${v.v}`;
    const cut = label.indexOf(' — ');
    add(parse(v.date), cut > 0 ? label.slice(0, cut) : label, v.by,
      [`Contract V${v.v}`, v.label && v.status && v.status !== v.label ? v.status : ''].filter(Boolean).join(' · '),
      cut > 0 ? label.slice(cut + 3) : undefined);
  });
  approvers.forEach(a => {
    const s = String(a.status ?? '').toLowerCase();
    if (s !== 'approved' && s !== 'rejected') return;
    add(parse(a.acted_at), `${s === 'approved' ? 'Approved' : 'Rejected'} by ${a.name || 'approver'}`, a.name || '', a.role || 'Internal approver', a.remark || undefined);
  });
  signers.forEach(s => {
    if (s.signed) add(parse(s.signed_at), `Signed by ${s.name}`, s.name, s.role || 'Signatory');
    else if (s.declined) add(parse(s.declined_at ?? s.signed_at), `Declined by ${s.name}`, s.name, s.role || 'Signatory', s.decline_reason || undefined);
  });
  const seen = new Set<string>();
  return out
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .filter(e => { const k = `${e.title.toLowerCase()}|${Math.floor(e.at.getTime() / 60000)}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const talkOf = (events: TimelineEvent[]): Entry[] => {
  let n = 0;
  const nums = new Map<number, number>();
  return events.flatMap(e => {
    const at = parse(e.at_iso ?? e.at);
    if (!at) return [];
    const make = (k: keyof typeof CAT, title: string, detail: string): Entry[] => [{ at, title, detail, quote: e.text || undefined, by: e.by || detail, tone: CAT[k].tone, icon: CAT[k].icon }];
    if (e.type === 'clarification') { const no = ++n; if (e.clarification_id) nums.set(e.clarification_id, no); return make('cq', `Clarification #${no} raised`, 'Internal approver'); }
    if (e.type === 'response') {
      const nos = (e.clarification_ids?.length ? e.clarification_ids : e.clarification_id ? [e.clarification_id] : []).map(id => nums.get(id)).filter(Boolean);
      return make('rs', `Response${nos.length ? ` to clarification${nos.length > 1 ? 's' : ''} ${nos.map(n => `#${n}`).join(', ')}` : ''}`, 'Drafter');
    }
    if (e.type === 'note') return make('nt', 'Note shared with approvers', 'Visible to everyone');
    if (e.type === 'reminder') {
      const to = (e.reminded ?? []).map(x => x.name || x.email).filter(Boolean).join(', ');
      return [{ at, title: `Signing reminder${e.reminder_no ? ` #${e.reminder_no}` : ''} sent to counterparty`, detail: to ? `To ${to}` : 'Pending signers',
        by: e.by || 'System', tone: CAT.rm.tone, icon: CAT.rm.icon }];
    }
    return [];
  });
};

const NONE: never[] = [];

export default function CtcActivityLogs({ code, title, heading = 'Contract Activity Logs', emptyText = 'Actions on this contract will appear here.', versions = NONE, approvers = NONE, signers = NONE, events = NONE, dbId, loading, ring, zIndex, onClose }: {
  code: string; title: string; heading?: string; emptyText?: string; versions?: CtcLogVersion[]; events?: CtcLogEvent[]; approvers?: CtcLogApprover[]; signers?: CtcLogSigner[];
  dbId?: number | null;
  loading?: boolean;
  ring?: boolean;
  zIndex?: number; onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [talk, setTalk] = useState<Entry[]>([]);
  const [talkLoading, setTalkLoading] = useState(!!dbId);
  useEffect(() => {
    if (!dbId) return;
    let alive = true;
    setTalkLoading(true);
    api.get<{ data?: { events?: TimelineEvent[] } }>(`/clm/ctc-contracts/${dbId}/timeline`)
      .then(r => { if (alive) setTalk(talkOf(r.data?.data?.events ?? [])); })
      .catch(() => { })
      .finally(() => { if (alive) setTalkLoading(false); });
    return () => { alive = false; };
  }, [dbId]);
  const entries = useMemo(() => {
    const given = events.flatMap(({ cat, at, icon, ...e }): Entry[] => { const d = parse(at); return d ? [{ ...e, ...CAT[cat], ...(icon ? { icon } : {}), at: d }] : []; });
    return [...build(versions, approvers, signers), ...talk, ...given].sort((a, b) => b.at.getTime() - a.at.getTime());
  }, [versions, approvers, signers, talk, events]);
  const close = () => { setOpen(false); window.setTimeout(onClose, 260); };

  useEffect(() => {
    const id = requestAnimationFrame(() => setOpen(true));
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.mk-pop-ov')) { e.stopPropagation(); e.preventDefault(); close(); } };
    document.addEventListener('keydown', onKey, true);
    return () => { cancelAnimationFrame(id); document.removeEventListener('keydown', onKey, true); };
  }, []);

  const today = dayKey(new Date());
  const yest = dayKey(new Date(Date.now() - 864e5));
  let last = '';

  return createPortal(
    <div className={`cal${open ? ' is-open' : ''}${ring ? ' has-ring' : ''}`} style={zIndex ? { zIndex } : undefined}>
      <div className="cal-bd" />
      <aside className="cal-dr" role="dialog" aria-modal="true" aria-label={heading}>
        <div className="cal-hd">
          <span className="cal-hd__i">{IC.hist}</span>
          <div className="cal-hd__t"><b>{heading}</b><small title={title}>{title || 'Untitled contract'}</small></div>
          {code && <span className="cal-id">{code}</span>}
          <button type="button" className="cal-x" onClick={close} aria-label="Close">{IC.x}</button>
        </div>
        <div className="cal-list">
          {loading || talkLoading ? [0, 1, 2, 3].map(i => (
            <div className="cal-it is-shim" key={`sh-${i}`} aria-hidden="true">
              <i className="shimmer ctc-sh is-dot" />
              <div className="cal-tx"><i className="shimmer ctc-sh is-l" /><i className="shimmer ctc-sh is-m" /><i className="shimmer ctc-sh is-s" /></div>
            </div>
          )) : entries.length ? entries.map((e, i) => {
            const k = dayKey(e.at);
            const head = k !== last ? (last = k, <div className="cal-day" key={`d-${k}`}><span>{k === today ? 'Today' : k === yest ? 'Yesterday' : k}</span></div>) : null;
            return [head, (
              <div className={`cal-it is-${e.tone}`} key={`e-${i}`}>
                <span className="cal-dot">{e.icon}</span>
                <div className="cal-tx">
                  <div className="cal-row"><b>{e.title}</b><time>{`${p2(e.at.getHours())}:${p2(e.at.getMinutes())}:${p2(e.at.getSeconds())}`}</time></div>
                  {e.detail && <em>{e.detail}</em>}
                  {e.quote && <CtcClampQuote className="cal-q" text={e.quote} />}
                  {e.by && <MkSubLine icon={IC.user} title={e.by}>{e.by}</MkSubLine>}
                </div>
              </div>
            )];
          }) : (
            <div className="cal-empty">{IC.empty}<b>No activity yet</b><span>{emptyText}</span></div>
          )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}
