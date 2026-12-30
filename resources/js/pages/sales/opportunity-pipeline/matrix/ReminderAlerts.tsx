import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { MasterHeaderButton, MasterIcon, MkCode, MkPill } from '../../../../components/master-kit';
import { ALERT_DAY as DAY, alertKey, dayText, dueOf, readSeen, REMINDERS_CHANGED, timeText, writeSeen, type AlertKind as Kind, type Reminder } from './reminderModel';
import { OPEN_MY_REMINDERS } from '../../../../components/NotificationsDrawer';
import './ReminderAlerts.css';

const RemindersListModal = lazy(() => import('./RemindersListModal'));

type Card = { key: string; kind: Kind; r: Reminder };

const REPEAT_MS = 5 * 60000;
const MAX_CARDS = 3;
const EARLY_MS = 20000;
const STALE_MS = 5 * 60000;

const ALARM = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="13" r="8" /><path d="M12 9v4l2 2" /><path d="M5 3 2 6" /><path d="m22 6-3-3" />
  </svg>
);
const RING = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />
  </svg>
);

const seenRecently = (at?: number) => !!at && Date.now() - at < REPEAT_MS;
const markSeen = (key: string, read = false) => {
  const now = Date.now();
  const keep = Object.fromEntries(Object.entries(readSeen()).filter(([, at]) => now - at < 3 * DAY));
  writeSeen({ ...keep, [key]: read ? now + 2 * DAY : now });
};

const alertOf = (r: Reminder, now: number): Kind | null => {
  const due = dueOf(r);
  if (Number.isNaN(due)) return null;
  if (now >= due) return now - due < DAY ? 'due' : null;
  return r.early_alert_minutes && now >= due - r.early_alert_minutes * 60000 ? 'early' : null;
};
const readOnServer = (r: Reminder, kind: Kind) => {
  const at = Date.parse(r.alert?.read_at ?? '');
  return at >= dueOf(r) - (kind === 'early' ? (r.early_alert_minutes ?? 0) * 60000 : 0);
};
const leftText = (r: Reminder) => {
  const min = Math.max(1, Math.round((dueOf(r) - Date.now()) / 60000));
  return `Due in ${min >= 60 ? `${Math.round(min / 60)} hr` : `${min} min`}`;
};

const lateText = (r: Reminder) => {
  const min = Math.floor((Date.now() - dueOf(r)) / 60000);
  return min < 1 ? 'Due now' : `${min >= 60 ? `${Math.floor(min / 60)} hr` : `${min} min`} late`;
};

export default function ReminderAlerts({ userId }: { userId: number }) {
  const [cards, setCards] = useState<Card[]>([]);
  const [open, setOpen] = useState<{ kind: 'view' | 'done'; r: Reminder } | null>(null);
  const [all, setAll] = useState(false);
  const rows = useRef<Reminder[]>([]);
  const loadedAt = useRef(0);
  const closed = useRef(new Set<string>());

  const tick = useCallback(() => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now(), seen = readSeen();
    const live: Card[] = rows.current.flatMap(r => {
      const kind = alertOf(r, now);
      return kind && !readOnServer(r, kind) ? [{ kind, r, key: alertKey(userId, r, kind) }] : [];
    }).sort((a, b) => dueOf(a.r) - dueOf(b.r));
    setCards(prev => {
      const kept = prev.flatMap(c => live.find(x => x.key === c.key && !((seen[c.key] ?? 0) > now)) ?? []);
      const fresh = live.filter(c => !seenRecently(seen[c.key]) && !closed.current.has(c.key) && !kept.some(k => k.key === c.key));
      return [...kept, ...fresh.slice(0, MAX_CARDS - kept.length)];
    });
  }, [userId]);

  const load = useCallback(async () => {
    loadedAt.current = Date.now();
    try {
      const { data } = await api.get<Reminder[]>('/sales/reminders', { params: { scope: 'mine', status: 'In Progress' } });
      rows.current = (Array.isArray(data) ? data : []).filter(r => r.status === 'In Progress' && r.created_by_user_id === userId);
      tick();
    } catch {
      loadedAt.current = 0;
    }
  }, [tick, userId]);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 4000);
    const timer = window.setInterval(tick, 10000);
    const changed = () => void load();
    const visible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - loadedAt.current > STALE_MS) void load(); else tick();
    };
    window.addEventListener(REMINDERS_CHANGED, changed);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener(REMINDERS_CHANGED, changed);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [load, tick]);

  useEffect(() => {
    const show = () => setAll(true);
    window.addEventListener(OPEN_MY_REMINDERS, show);
    return () => window.removeEventListener(OPEN_MY_REMINDERS, show);
  }, []);

  const hide = useCallback((key: string) => setCards(p => p.filter(c => c.key !== key)), []);
  const dismiss = useCallback((c: Card) => {
    markSeen(c.key, true);
    closed.current.add(c.key);
    hide(c.key);
    api.post<Reminder>(`/sales/reminders/${c.r.id}/alert-read`)
      .then(({ data }) => { rows.current = rows.current.map(r => (r.id === data?.id ? data : r)); })
      .catch(() => {});
  }, [hide]);
  const act = (c: Card, kind: 'view' | 'done') => { dismiss(c); setOpen({ kind, r: c.r }); };

  return (
    <>
      {cards.length > 0 && createPortal(
        <div className="rem-al" role="region" aria-label="Reminder alerts">
          {cards.map(c => <AlertCard key={c.key} card={c} onHide={hide} onClose={dismiss} onAct={act} />)}
        </div>, document.body)}
      {all && <Suspense fallback={null}><RemindersListModal onClose={() => setAll(false)} /></Suspense>}
      {open && (
        <Suspense fallback={null}>
          <RemindersListModal key={`${open.kind}${open.r.id}`} start={open} oppId={open.r.opp_id ?? ''} customer={open.r.display_name ?? undefined} onClose={() => setOpen(null)} />
        </Suspense>
      )}
    </>
  );
}

function AlertCard({ card, onHide, onClose, onAct }: {
  card: Card; onHide: (key: string) => void; onClose: (c: Card) => void; onAct: (c: Card, kind: 'view' | 'done') => void;
}) {
  const { key, kind, r } = card;
  const customer = r.display_name ?? '';
  const early = kind === 'early';

  useEffect(() => {
    if (!early) return;
    markSeen(key);
    const t = window.setTimeout(() => onHide(key), EARLY_MS);
    return () => window.clearTimeout(t);
  }, [early, key, onHide]);

  return (
    <div className={`rem-al__card${early ? '' : ' is-due'}`} role="alert">
      <div className="rem-al__top">
        <MkPill tone={early ? 'cyan' : 'amber'} dot>{early ? 'Early Alert' : 'Reminder Due'}</MkPill>
        <span className="rem-al__when">{early ? leftText(r) : lateText(r)}</span>
        <button type="button" className="rem-al__x" aria-label="Dismiss" onClick={() => onClose(card)}>{MasterIcon.x(12)}</button>
      </div>
      <div className="rem-al__mid">
        <span className="rem-al__ico">{early ? ALARM(20) : RING(20)}</span>
        <div className="rem-al__bd">
          <b>{r.subject}</b>
          {(r.opp_id || customer) && <div className="rem-al__meta">{r.opp_id && <MkCode code={r.opp_id} />}{customer && <span title={customer}>{customer}</span>}</div>}
          <span className="rem-al__tm">{MasterIcon.clock(11)}{[dayText(r), timeText(r)].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
      <div className="rem-al__acts">
        <MasterHeaderButton ghost onClick={() => onAct(card, 'view')}>{MasterIcon.eyeWide(14)}View</MasterHeaderButton>
        <MasterHeaderButton onClick={() => onAct(card, 'done')}>{MasterIcon.check(14, 2.6)}Mark as Done</MasterHeaderButton>
      </div>
      {early && <span className="rem-al__bar" />}
    </div>
  );
}
