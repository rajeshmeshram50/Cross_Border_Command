import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import api from '../../../api';
import { MasterIcon, MasterPopupButton, MkSpin } from '../../../components/master-kit';
import { useTyping } from '../../../hooks/useTyping';
import { TypingIndicator } from '../../../components/TypingIndicator';
import { inits, type Clarification } from './clmOpsData';
import { IC, dashDate, type CtcState } from './ctcListKit';
import CtcDrawer, { CtcDrawerTile } from './CtcDrawer';
import './ctc.css';

type Entry = Clarification & { id?: number | null; follow_up_of?: number | null; by_email?: string | null; response_date?: string | null; resolved_by?: string | null };
export type CtcNote = { id?: number | null; text: string; by?: string | null; by_role?: string | null; date?: string | null };
type Person = { name: string; status?: string; role?: string; desig?: string; acted_at?: string };

export type CtcClarificationDrawerProps = {
  mode: 'owner' | 'approver';
  /** The contract's id: the chat then loads from GET {id}/messages, PAGE at a time (latest first, older on scroll up). */
  contractId?: number;
  /** Page 1 of GET {id}/messages, already fetched by the list (its button showed the loader): the chat shows it without fetching again. */
  preloaded?: unknown;
  code: string;
  title: string;
  type?: string;
  typeCode?: string;
  version?: number;
  state?: CtcState;
  counterparty?: string;
  /** Master code of the first counterparty (e.g. C-003), shown under its name. */
  counterpartyCode?: string;
  moreCounterparties?: number;
  onMoreCounterparties?: () => void;
  referred?: string;
  from?: string;
  to?: string;
  sent?: string;
  approvers?: Person[];
  createdBy?: string;
  me?: string;
  clarifications: Entry[];
  canSend: boolean;
  /**
   * Approver: the clarification this one follows up (its #n and id, sent as follow_up_of).
   * Owner: the one clarification this response answers (its id, sent as clarification_id); none = all open ones.
   */
  onSend: (text: string, target?: { n: number; id?: number }) => Promise<void>;
  /** Approver only: my own status on this contract, for the header pill, footer line and composer. */
  myStatus?: { label: string; tone: CtcState; acted?: 'approved' | 'rejected' };
  /** Notes posted to the whole group (POST /notes). */
  notes?: CtcNote[];
  /** Owner only: post a note to all approvers when no clarification is open. */
  onNote?: (text: string) => Promise<void>;
  /** Approver only: mark an answered clarification as resolved (POST /clarifications/{id}/resolve). */
  onResolve?: (id: number) => Promise<void>;
  onView?: () => void;
  onClose: () => void;
  zIndex?: number;
};

type Item =
  | { kind: 'msg'; at: number; time: string; day: string; mine: boolean; who: string; role: string; tag: string; text: string; quote?: string; quoteHead?: string; pending?: boolean; resolveId?: number; resolved?: boolean; note?: boolean }
  | { kind: 'event'; at: number; time: string; day: string; who: string; text: string; tone: 'ok' | 'x' };

const MAX = 2000;
const PAGE = 10;
/* Share Response badge: the messages from the other side that came after I last opened the chat.
   Drafter (C2C, Agreements We Sent): approvers' clarifications and notes. Approver (Agreements To Approve):
   the drafter's responses and notes. Opening the chat marks all of it seen (this browser, per user). */
type ChatItems = { clarifications?: readonly unknown[] | null; notes?: readonly unknown[] | null };
const seenKey = (uid: number | string, cid: number) => `ctc-chat-seen:${uid}:${cid}`;
const stampOf = (s: unknown) => Date.parse(String(s ?? '')) || 1;
const recOf = (x: unknown) => (x && typeof x === 'object' ? x as Record<string, unknown> : {});
const seenAt = (uid: number | string, cid: number) => { try { return Number(localStorage.getItem(seenKey(uid, cid))) || 0; } catch { return 0; } };
export function chatUnseen(role: 'owner' | 'approver', items: ChatItems | null | undefined, uid?: number | string | null, cid?: number | null, myEmail?: string | null): number {
  if (!items || !uid || !cid) return 0;
  const seen = seenAt(uid, cid);
  const me = String(myEmail ?? '').trim().toLowerCase();
  const mine = (e: unknown) => !!me && String(e ?? '').trim().toLowerCase() === me;
  let n = 0;
  for (const c of (items.clarifications ?? []).map(recOf)) {
    if (role === 'owner') { if (!mine(c.by_email) && stampOf(c.date_iso) > seen) n++; }
    else if (String(c.response ?? '').trim() && stampOf(c.response_date_iso) > seen) n++;
  }
  for (const x of (items.notes ?? []).map(recOf)) if (!mine(x.by_email) && stampOf(x.date_iso) > seen) n++;
  return n;
}
export function markChatSeen(items: ChatItems | null | undefined, uid?: number | string | null, cid?: number | null): void {
  if (!items || !uid || !cid) return;
  let latest = 1;
  for (const c of (items.clarifications ?? []).map(recOf)) latest = Math.max(latest, stampOf(c.date_iso), c.response ? stampOf(c.response_date_iso) : 1);
  for (const x of (items.notes ?? []).map(recOf)) latest = Math.max(latest, stampOf(x.date_iso));
  try { localStorage.setItem(seenKey(uid, cid), String(Math.max(seenAt(uid, cid), latest))); } catch { /* storage off: the badge just stays */ }
}

/** Page 1 of the chat, for a list button to fetch while it shows its loader; pass the result as preloaded. */
export const fetchCtcMessages = (contractId: number) => api.get(`/clm/ctc-contracts/${contractId}/messages`, { params: { page: 1, per_page: PAGE } });
const STATE_LABEL: Record<CtcState, string> = { ok: 'Fully approved', p: 'Approval pending', x: 'Rejected', c: 'Clarification' };
const svg = (d: ReactNode, w = 2.2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const BUBBLE = svg(<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />, 2.1);
const REPLY = svg(<><polyline points="9 10 4 15 9 20" /><path d="M20 4v7a4 4 0 0 1-4 4H4" /></>, 2.4);
const SEEN = svg(<><polyline points="18 7 9.5 15.5 6 12" /><polyline points="22 7 13.5 15.5" /></>, 2.4);
const BULB = svg(<><path d="M9 18h6" /><path d="M10 22h4" /><path d="M12 2a7 7 0 0 0-4 12.74V17h8v-2.26A7 7 0 0 0 12 2z" /></>, 2.2);
const ARROW = svg(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>, 2.4);

const stamp = (s?: string): { at: number; time: string; day: string } => {
  const raw = String(s ?? '').trim();
  const at = Date.parse(raw);
  const parts = raw.split(/\s+/);
  const time = parts.find(p => /^\d{1,2}:\d{2}/.test(p)) ?? '';
  return { at: Number.isNaN(at) ? 0 : at, time: time.slice(0, 5), day: parts.length >= 3 ? dashDate(parts.slice(0, 3).join(' ')) : '' };
};
const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

const FU_RE = /^Follow-up on #(\d+):\s*/;

/* One message of GET /clm/ctc-contracts/{id}/messages. */
type ApiMsg = {
  key: string; type: 'question' | 'follow_up' | 'response' | 'note' | 'approver_approved' | 'approver_rejected'; role?: string;
  text: string; by?: string | null; at?: string | null; at_iso?: string | null; pending?: boolean; quote?: string | null;
  clarification_id?: number | null; clarification_no?: number; follow_up_of_no?: number | null;
  resolved?: boolean; asked_by?: string | null;
};
type Feed = { msgs: ApiMsg[]; hasOlder: boolean; total: number };
const msgsOf = (r: { data?: { data?: ApiMsg[]; meta?: { has_older?: boolean; total?: number } } }) =>
  ({ msgs: Array.isArray(r.data?.data) ? r.data!.data! : [], hasOlder: !!r.data?.meta?.has_older, total: Number(r.data?.meta?.total ?? 0) });
const SUGGEST = [
  'Please confirm whether price escalation is capped at 5% per annum.',
  'Who bears freight and insurance up to the delivery point?',
  'Can the payment terms be extended to 45 days?',
];

export default function CtcClarificationDrawer(p: CtcClarificationDrawerProps) {
  const { mode, code, title, clarifications: list, approvers = [], createdBy, me } = p;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const [toPick, setToPick] = useState(0);
  const [fuPick, setFuPick] = useState(0);
  const [resolving, setResolving] = useState(0);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const { typingName, notifyTyping, stopTyping } = useTyping(code, { expect: [createdBy, ...approvers.map(a => a.name), ...list.map(c => c.by)] });

  const waiting = list.filter(c => !c.response).length;
  // Approver view: still open = unanswered, or answered but not yet marked resolved.
  const stillOpen = list.filter(c => !c.response || !c.resolved).length;
  const my = mode === 'approver' ? p.myStatus : undefined;
  const drafter = createdBy || 'Drafter';
  // With no clarification open, the drafter can still post a note to every approver.
  const noteMode = mode === 'owner' && waiting === 0 && !!p.onNote;
  const canWrite = p.canSend || noteMode;

  const items: Item[] = [];
  list.forEach((c, i) => {
    const n = i + 1;
    const asker = c.by || 'Approver';
    const q = stamp(c.date);
    const askedByMe = mode === 'approver' && same(asker, me);
    // The link comes from follow_up_of (a clarification id); older entries only carry the "Follow-up on #n:" text prefix.
    const fu = FU_RE.exec(c.query || '');
    const byId = c.follow_up_of ? list.findIndex(x => Number(x.id) === Number(c.follow_up_of)) + 1 : 0;
    const fuOf = byId || (fu ? Number(fu[1]) : 0);
    const parent = fuOf ? list[fuOf - 1] : undefined;
    items.push({
      kind: 'msg', ...q, mine: askedByMe, who: askedByMe ? 'You' : asker, role: 'Approver', tag: `#${n} · ${fuOf ? 'Follow-up' : 'Question'}`,
      text: fu ? c.query.slice(fu[0].length) : c.query, pending: !c.response,
      ...(parent ? { quoteHead: `Follow-up on #${fuOf}`, quote: (parent.query || '').replace(FU_RE, '') } : {}),
    });
    if (c.response) {
      const r = stamp(c.response_date || c.date);
      items.push({
        kind: 'msg', at: r.at || q.at + 1, time: r.time, day: r.day || q.day, mine: mode === 'owner', who: mode === 'owner' ? 'You' : drafter,
        role: 'Drafter', tag: `#${n} · Response`, text: c.response,
        resolved: !!c.resolved, resolveId: askedByMe && !c.resolved && c.id ? Number(c.id) : undefined,
        quoteHead: `Re: ${askedByMe ? 'your' : `${asker}'s`} ${fuOf ? 'follow-up' : 'question'} · #${n}`, quote: fu ? c.query.slice(fu[0].length) : c.query,
      });
    }
  });
  (p.notes ?? []).forEach(nt => {
    const role = nt.by_role === 'drafter' ? 'Drafter' : nt.by_role === 'admin' ? 'Admin' : 'Approver';
    const mine = same(nt.by ?? '', me) || (mode === 'owner' && !me && nt.by_role === 'drafter');
    items.push({ kind: 'msg', ...stamp(nt.date ?? ''), mine, who: mine ? 'You' : (nt.by || role), role, tag: 'Note · to everyone', text: nt.text, note: true });
  });
  approvers.forEach(a => {
    const s = String(a.status ?? '').toLowerCase();
    if ((s !== 'approved' && s !== 'rejected') || !a.acted_at) return;
    items.push({ kind: 'event', ...stamp(a.acted_at), who: a.name, text: `${s} this contract`, tone: s === 'approved' ? 'ok' : 'x' });
  });
  items.sort((x, y) => x.at - y.at);

  /* Server chat (contractId): page 1 is the latest PAGE messages; scrolling up loads the next older page.
     After a send / response / resolve / note (the props change) page 1 is read again and merged by key.
     Without contractId, or if the API fails, the chat is built from the props and paged on screen. */
  const [feed, setFeed] = useState<Feed | null>(null);
  const loadedRef = useRef<ApiMsg[]>([]);
  const sig = [list.length, list.map(c => (c.response ? 1 : 0) + (c.resolved ? 2 : 0)).join(''), (p.notes ?? []).length,
    approvers.map(a => String(a.status ?? '')).join(',')].join('|');
  const preRef = useRef(p.preloaded);
  useEffect(() => {
    if (!p.contractId) return;
    let alive = true;
    const pre = preRef.current;
    preRef.current = undefined;
    (pre ? Promise.resolve(pre as Parameters<typeof msgsOf>[0]) : api.get(`/clm/ctc-contracts/${p.contractId}/messages`, { params: { page: 1, per_page: PAGE } }))
      .then(r => {
        if (!alive) return;
        const page = msgsOf(r);
        const prev = loadedRef.current;
        const fresh = new Map(page.msgs.map(m => [m.key, m]));
        // Messages already shown keep their place (updated), new ones join at the end; older pages stay loaded.
        const merged = prev.map(m => fresh.get(m.key) ?? m);
        for (const m of page.msgs) if (!prev.some(x => x.key === m.key)) merged.push(m);
        loadedRef.current = merged;
        setFeed(f => ({ msgs: merged, hasOlder: f && prev.length ? f.hasOlder : page.hasOlder, total: page.total }));
      })
      .catch(() => { if (alive && !loadedRef.current.length) setFeed(null); });
    return () => { alive = false; };
  }, [p.contractId, sig]);
  const toItem = (m: ApiMsg): Item => {
    const t = stamp(m.at ?? '');
    const at = Date.parse(m.at_iso ?? '') || t.at;
    if (m.type === 'approver_approved' || m.type === 'approver_rejected') {
      return { kind: 'event', at, time: t.time, day: t.day, who: m.by || 'Approver', text: `${m.type === 'approver_approved' ? 'approved' : 'rejected'} this contract`, tone: m.type === 'approver_approved' ? 'ok' : 'x' };
    }
    if (m.type === 'note') {
      const role = m.role === 'drafter' ? 'Drafter' : m.role === 'admin' ? 'Admin' : 'Approver';
      const mine = same(m.by ?? '', me) || (mode === 'owner' && !me && m.role === 'drafter');
      return { kind: 'msg', at, time: t.time, day: t.day, mine, who: mine ? 'You' : (m.by || role), role, tag: 'Note · to everyone', text: m.text, note: true };
    }
    const no = m.clarification_no ?? 0;
    const fuNo = m.follow_up_of_no ?? 0;
    if (m.type === 'response') {
      const askedByMe = mode === 'approver' && same(m.asked_by ?? '', me);
      return {
        kind: 'msg', at, time: t.time, day: t.day, mine: mode === 'owner', who: mode === 'owner' ? 'You' : (m.by || drafter),
        role: 'Drafter', tag: `#${no} · Response`, text: m.text,
        resolved: !!m.resolved, resolveId: askedByMe && !m.resolved && m.clarification_id ? Number(m.clarification_id) : undefined,
        quoteHead: `Re: ${askedByMe ? 'your' : `${m.asked_by || 'Approver'}'s`} ${fuNo ? 'follow-up' : 'question'} · #${no}`, quote: m.quote ?? undefined,
      };
    }
    const askedByMe = mode === 'approver' && same(m.by ?? '', me);
    return {
      kind: 'msg', at, time: t.time, day: t.day, mine: askedByMe, who: askedByMe ? 'You' : (m.by || 'Approver'), role: 'Approver',
      tag: `#${no} · ${fuNo ? 'Follow-up' : 'Question'}`, text: m.text, pending: !!m.pending,
      ...(fuNo && m.quote ? { quoteHead: `Follow-up on #${fuNo}`, quote: m.quote } : {}),
    };
  };
  const remote = !!feed;
  const view: Item[] = feed ? feed.msgs.map(toItem) : items;

  const [shown, setShown] = useState(PAGE);
  const [older, setOlder] = useState(false);
  const keep = useRef<{ h: number; top: number } | null>(null);
  /* New messages: to the bottom. Older ones added at the top: stay on the message being read. */
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const k = keep.current;
    if (k) { el.scrollTop = el.scrollHeight - k.h + k.top; keep.current = null; } else el.scrollTop = el.scrollHeight;
  }, [view.length, shown]);
  /* On-screen paging (no API): a new message joins the window instead of pushing its oldest message out. */
  const seenLen = useRef(items.length);
  useLayoutEffect(() => {
    const grew = items.length - seenLen.current;
    seenLen.current = items.length;
    if (grew > 0 && grew < items.length) setShown(n => n + grew); // not the first load of the conversation
  }, [items.length]);
  const from = remote ? 0 : Math.max(0, items.length - shown);
  const olderLeft = remote ? (feed!.hasOlder ? Math.max(0, feed!.total - feed!.msgs.length) : 0) : from;
  const loadOlder = () => {
    const el = bodyRef.current;
    if (!el || older || !olderLeft) return;
    setOlder(true);
    if (!remote) {
      window.setTimeout(() => { keep.current = { h: el.scrollHeight, top: el.scrollTop }; setShown(n => n + PAGE); setOlder(false); }, 350);
      return;
    }
    // The next older page: it may repeat a few shown messages when new ones arrived meanwhile (merged by key).
    const page = Math.floor(feed!.msgs.length / PAGE) + 1;
    api.get(`/clm/ctc-contracts/${p.contractId}/messages`, { params: { page, per_page: PAGE } })
      .then(r => {
        const got = msgsOf(r);
        const have = new Set(loadedRef.current.map(m => m.key));
        const add = got.msgs.filter(m => !have.has(m.key));
        keep.current = { h: el.scrollHeight, top: el.scrollTop };
        loadedRef.current = [...add, ...loadedRef.current];
        setFeed({ msgs: loadedRef.current, hasOlder: got.hasOlder && add.length > 0, total: got.total });
      })
      .catch(() => { /* scrolling up again retries */ })
      .finally(() => setOlder(false));
  };
  /* Messages that do not fill the panel cannot be scrolled up: load older ones until it scrolls. */
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el && olderLeft > 0 && !older && el.scrollHeight <= el.clientHeight + 40) loadOlder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [olderLeft, view.length]);
  const onScroll = () => { const el = bodyRef.current; if (el && el.scrollTop <= 40) loadOlder(); };

  const close = () => { if (sending) return; stopTyping(); p.onClose(); };

  const resolve = async (id: number) => {
    if (!p.onResolve || resolving) return;
    setResolving(id);
    try { await p.onResolve(id); } catch { /* the page shows the error */ } finally { setResolving(0); }
  };

  const send = async () => {
    if (sending || !canWrite) return;
    const value = text.trim();
    if (!value) { setErr(noteMode ? 'Type your note before sending.' : mode === 'owner' ? 'Type your response before sending.' : 'Type your clarification before sending.'); return; }
    setSending(true);
    stopTyping();
    try { if (noteMode) await p.onNote!(value); else await p.onSend(value, mode === 'approver'
      ? (fuPick ? { n: fuPick, id: list[fuPick - 1]?.id ?? undefined } : undefined)
      : (to ? { n: to.n, id: list[to.n - 1]?.id ?? undefined } : undefined)); setText(''); setFuPick(0); setToPick(0); } catch { setErr('Not sent. Please try again.'); } finally { setSending(false); }
  };

  const members: { name: string; you: boolean; role: string; label: string; tone: 'd' | 'ok' | 'x' | 'p' }[] = [
    { name: mode === 'owner' ? (me || drafter) : drafter, you: mode === 'owner', role: 'Contract Owner', label: 'Drafter', tone: 'd' },
    ...approvers.map(a => {
      const s = String(a.status ?? '').toLowerCase();
      const tone = s === 'approved' ? 'ok' as const : s === 'rejected' ? 'x' as const : 'p' as const;
      return {
        name: a.name, you: mode === 'approver' && same(a.name, me), role: a.desig || a.role || 'Internal Approver',
        label: tone === 'ok' ? 'Approved' : tone === 'x' ? 'Rejected' : s.startsWith('clarif') ? 'On hold' : 'Pending', tone,
      };
    }),
  ];
  const open = list.map((c, i) => ({ n: i + 1, by: c.by || 'Approver', done: !!c.response })).filter(c => !c.done);
  const to = open.find(o => o.n === toPick);
  const fuList = mode === 'approver' ? list.map((c, i) => ({ n: i + 1, by: c.by || 'Approver', resolved: !!c.resolved })).filter(c => !c.resolved) : [];
  const fuOn = fuList.find(f => f.n === fuPick);
  const clip = (t: string) => (t.length > 28 ? `${t.slice(0, 27)}…` : t);
  const answer = (n: number) => { setToPick(n); inputRef.current?.focus(); };
  const followUp = (n: number) => { setFuPick(n); inputRef.current?.focus(); };
  const hint = noteMode
    ? 'Note · visible to all internal approvers · Enter to send · Shift+Enter for new line'
    : !p.canSend
    ? (mode === 'owner' ? 'There is no open clarification to respond to.' : 'Clarifications can be raised only while the contract awaits your decision.')
    : mode === 'owner'
      ? `${to && open.length > 1 ? `Answers #${to.n} only` : open.length > 1 ? `Answers all ${open.length} open clarifications (${open.map(o => `#${o.n}`).join(', ')})` : `Answers #${open[0]?.n ?? 1}`} · visible to all internal approvers · Enter to send · Shift+Enter for new line`
      : 'Visible to the drafter and all internal approvers · Enter to send · Shift+Enter for new line';

  const avatar = (who: string, mine: boolean) => <span className={`ccd-av${mine ? ' is-me' : ''}`}>{mine ? 'You' : inits(who)}</span>;

  const more = `+${p.moreCounterparties ?? 0} more counterpart${p.moreCounterparties === 1 ? 'y' : 'ies'}`;

  let lastDay = '';
  return (
    <CtcDrawer label="Clarification responses" zIndex={p.zIndex} icon={BUBBLE} code={code} title={title}
      eyebrow={mode === 'owner' ? 'Clarification Responses' : 'Clarifications'}
      meta={(p.type || p.version) ? [p.type, p.typeCode, p.version ? `V${p.version}` : ''].filter(Boolean).join(' · ') : undefined}
      state={my ? { cls: `is-${my.tone}`, text: my.label } : p.state ? { cls: `is-${p.state}`, text: STATE_LABEL[p.state] } : null} closeDisabled={sending}
      cards={<>
        <CtcDrawerTile icon={IC.users} label="Counterparty" value={p.counterparty || '—'} sub={(p.counterpartyCode || p.moreCounterparties) ? <>
          {p.counterpartyCode}
          {!!p.counterpartyCode && !!p.moreCounterparties && ' · '}
          {!!p.moreCounterparties && (p.onMoreCounterparties
            ? <button type="button" className="ccd-c__more" onClick={p.onMoreCounterparties}>{more}</button>
            : more)}
        </> : undefined} />
        <CtcDrawerTile icon={IC.tag} label="Referred As" value={p.referred || '—'} sub="in this contract" />
        <CtcDrawerTile icon={IC.calendar} label="Contract Period" value={dashDate(p.from)} sub={`to ${dashDate(p.to)}`} />
        <CtcDrawerTile icon={IC.inbox} label="Sent for Approval" value={stamp(p.sent).day || dashDate(p.sent)} sub={stamp(p.sent).time ? `at ${stamp(p.sent).time} hrs` : undefined} />
        <CtcDrawerTile icon={BUBBLE} label="Clarifications" value={`${list.length} ${mode === 'owner' ? 'received' : 'raised'}`}
          sub={waiting ? `${waiting} awaiting reply` : (list.length ? (mode === 'owner' ? 'all responded' : 'all answered') : (mode === 'owner' ? 'none raised' : 'none yet'))} hot />
      </>}
      footIcon={BUBBLE}
      footSub={my
        ? (my.acted
          ? `You ${my.acted} this contract · ${list.length} clarification${list.length === 1 ? '' : 's'} in the group`
          : list.length
            ? (stillOpen ? `Approval on hold · ${stillOpen} clarification${stillOpen === 1 ? '' : 's'} still open` : 'All clarifications resolved · you can approve or reject now')
            : 'No clarifications raised yet')
        : waiting
        ? `${waiting} clarification${waiting === 1 ? '' : 's'} awaiting ${mode === 'owner' ? 'your response' : 'the drafter’s response'}`
        : list.length ? 'All clarifications responded' : (mode === 'owner' ? 'No clarifications received' : 'No clarifications raised')}
      footActions={p.onView && (
        <MasterPopupButton primary disabled={sending} onClick={() => { const view = p.onView; close(); view?.(); }}>{MasterIcon.eye()}View Contract</MasterPopupButton>
      )}
      onClose={close}>

        <div className="ccd-grp">
          <span className="ccd-stack">
            {members.slice(0, 8).map((m, i) => (
              <span className="ccd-sa" key={i} tabIndex={0} aria-label={m.you ? `${m.name} (You)` : m.name}>
                {avatar(m.name, m.you)}
                <span className="ccd-tip" role="tooltip" style={{ '--ax': `${30 * i + 17}px` } as CSSProperties}>
                  <b>{m.name}{m.you && <em> (You)</em>}</b>
                  <small>{m.role}</small>
                  <span className={`ccd-tip__st is-${m.tone}`}><i />{m.label}</span>
                </span>
              </span>
            ))}
          </span>
          <div className="ccd-grp__t">
            <b>Clarification Group · {members.length} member{members.length === 1 ? '' : 's'}</b>
            <small>{mode === 'owner' ? 'You (Drafter)' : `${drafter} (Drafter)`} + {approvers.length} internal approver{approvers.length === 1 ? '' : 's'} · {list.length} clarification{list.length === 1 ? '' : 's'} · {waiting} awaiting response</small>
          </div>
        </div>

        <div className="ccd-body" ref={bodyRef} onScroll={onScroll}>
          {olderLeft > 0 && (
            <div className="ccd-more" aria-live="polite">
              {older ? <><MkSpin />Loading earlier messages…</> : <>Scroll up for {Math.min(PAGE, olderLeft)} earlier message{Math.min(PAGE, olderLeft) === 1 ? '' : 's'} · {olderLeft} more</>}
            </div>
          )}
          {view.length === 0 && (
            <div className="ccd-empty">
              <div className="ccd-empty__ring"><span>{BUBBLE}</span></div>
              <span className="ccd-empty__pill"><i />{mode === 'owner' ? 'No messages yet' : 'No clarifications yet'}</span>
              <b>{mode === 'owner' ? 'Group conversation with your approvers' : 'Start the group conversation'}</b>
              <small>{mode === 'owner'
                ? 'Clarifications raised by any internal approver, and your responses, appear here for everyone.'
                : `Your question goes to ${drafter} and is visible to every internal approver on this contract.`}</small>
              {mode === 'approver' && p.canSend && (
                <div className="ccd-sug">
                  {SUGGEST.map(s => (
                    <button type="button" key={s} onClick={() => { setText(s); setErr(''); inputRef.current?.focus(); }}>
                      <span>{BULB}</span><em>{s}</em><i>{ARROW}</i>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {view.slice(from).map((it, j) => {
            const i = from + j;
            const sep = it.day && it.day !== lastDay ? <div className="ccd-day"><span>{it.day}</span></div> : null;
            if (it.day) lastDay = it.day;
            if (it.kind === 'event') {
              return (
                <div className="ccd-item" key={i}>
                  {sep}
                  <div className={`ccd-ev is-${it.tone}`}><span><i /><b>{it.who}</b>{it.text}{it.time ? ` · ${it.time}` : ''}</span></div>
                </div>
              );
            }
            const ref = it.tag.split(' ')[0];
            return (
              <div className="ccd-item" key={i}>
                {sep}
                <div className={`ccd-row ${it.mine ? 'is-me' : 'is-them'}${it.note ? ' is-note' : ''}`}>
                  {avatar(it.who, it.mine)}
                  <div className="ccd-col">
                    <div className="ccd-mt">
                      <b>{it.mine ? 'You' : it.who}</b>
                      {!it.mine && <span className="ccd-chip"><i />{it.role}</span>}
                      <span className="ccd-chip is-tag"><i />{it.tag}</span>
                    </div>
                    <div className="ccd-line">
                      <div className="ccd-bb">
                        {it.quote && (
                          <div className="ccd-quote">
                            <span className="ccd-quote__ic">{REPLY}</span>
                            <div className="ccd-quote__t"><b>{it.quoteHead}</b><span>{it.quote}</span></div>
                          </div>
                        )}
                        <p>{it.text}</p>
                        {it.time && <span className="ccd-time">{it.time}{it.mine && SEEN}</span>}
                      </div>
                      {it.resolveId && p.onResolve && (
                        <button type="button" className="ccd-wt__go" disabled={!!resolving} onClick={() => void resolve(it.resolveId!)}>
                          {resolving === it.resolveId ? <span className="mk-spin" aria-hidden="true" /> : SEEN}Mark resolved
                        </button>
                      )}
                      {it.resolved && <span className="ccd-res">{SEEN}Resolved</span>}
                      {mode === 'approver' && p.canSend && !it.note && /· (Question|Follow-up)$/.test(it.tag) && fuList.some(f => f.n === (Number(ref.slice(1)) || 0)) && (
                        <button type="button" className="ccd-wt__go" disabled={sending} onClick={() => followUp(Number(ref.slice(1)) || 0)}>{REPLY}Follow-up</button>
                      )}
                      {it.pending && mode === 'owner' && p.canSend && (
                        <button type="button" className="ccd-wt__go" onClick={() => answer(Number(ref.slice(1)) || 0)}>{REPLY}Respond</button>
                      )}
                    </div>
                    {it.pending && mode === 'approver' && (
                      <div className="ccd-wt">
                        <span className="ccd-wt__dots"><i /><i /><i /></span>
                        <span className="ccd-wt__t"><b>Awaiting {drafter}’s response</b>{' '}<small>on clarification {ref}</small></span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <TypingIndicator name={typingName} color="#0891b2" />
        </div>

        {my?.acted ? (
          <div className="ccd-comp">
            <div className="ccd-ro">{MasterIcon.info()}You have {my.acted} this contract · you can still read the group conversation</div>
          </div>
        ) : (
        <div className="ccd-comp">
          <div className="ccd-to">
            <small>Send as</small>
            {mode === 'approver' && (
              <>
                {fuOn ? (
                  <button type="button" className="ccd-to__c is-on" disabled={!p.canSend || sending} title="Send as a new clarification instead"
                    onClick={() => { setFuPick(0); inputRef.current?.focus(); }}><i />Follow-up #{fuOn.n}<span className="ccd-to__x" aria-hidden="true">×</span></button>
                ) : (
                  <span className="ccd-to__c is-on"><i />New clarification</span>
                )}
              </>
            )}
            {mode === 'owner' && open.length > 1 && (
              <>
                {/* One chip for what this reply answers: pick a clarification with its Respond button; × goes back to all open. */}
                {to ? (
                  <button type="button" className="ccd-to__c is-on" disabled={!p.canSend || sending} title={`Respond #${to.n} · ${to.by} · click to answer all open instead`}
                    onClick={() => { setToPick(0); inputRef.current?.focus(); }}><i />Respond #{to.n}<span className="ccd-to__x" aria-hidden="true">×</span></button>
                ) : (
                  <span className="ccd-to__c is-on"><i />All open · {open.length}</span>
                )}
              </>
            )}
            {mode === 'owner' && open.length <= 1 && (
              <span className="ccd-to__c is-on" title={open[0] ? `Respond #${open[0].n} · ${open[0].by}` : undefined}>
                <i />{!open.length ? (noteMode ? 'Note to all approvers' : 'No open clarification') : `Respond #${open[0].n}`}
              </span>
            )}
          </div>
          <div className="ccd-comp__row">
            <div className={`ccd-inp${err ? ' is-err' : ''}${!canWrite ? ' is-off' : ''}`}>
              <span className="ccd-inp__ic">{BUBBLE}</span>
              <textarea
                className="mk-scrollbar"
                ref={inputRef}
                rows={1}
                value={text}
                maxLength={fuOn ? MAX - 24 : MAX}
                disabled={!canWrite || sending}
                placeholder={noteMode ? 'Write a note for all internal approvers…' : mode === 'owner' ? (to ? `Type your response to ${to.by} on #${to.n}…` : 'Type your response for the approvers…') : (fuOn ? `Type your follow-up on #${fuOn.n}…` : `Ask ${drafter} a new clarification…`)}
                onChange={e => { setText(e.target.value); setErr(''); notifyTyping(); }}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}
              />
            </div>
            <button type="button" className="ccd-send" onClick={() => void send()} disabled={!canWrite || sending} aria-busy={sending || undefined} aria-label="Send" title="Send to group">
              {sending ? <span className="mk-spin" aria-hidden="true" /> : IC.send}
            </button>
          </div>
          <div className={`ccd-hint${err ? ' is-err' : ''}`}>{err || hint}</div>
        </div>
        )}
    </CtcDrawer>
  );
}
