/**
 * Calendar view: month grid of day tiles (Monday first), status chips, a hover card and a
 * click card per meeting, drag-to-postpone, and the right panel (selected day's meetings,
 * a 7-day strip, and the next five meetings when the day is free).
 *
 * It loads only what it shows: the meetings of the visible grid (plus the 7-day strip past it), and the
 * next upcoming meetings for "Up next". Both reload when the month, tab or search changes, or after a save.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterIcon, MasterListEmpty, MasterListEmptyAction, MkAction, MkCodeChip } from '../../../../components/master-kit';
import { meetingsApi, type MeetingQuery } from '../salesTodoApi';
import CalendarShimmer from './CalendarShimmer';
import './MeetingCalendar.css';
import { MeetingActions, StatusPill, lockLabel, type MeetingHandlers } from './MeetingBits';
import {
  MONTHS, STATUS_KEY, WEEKDAYS, addDays, dmy, doneWait, initials, isFinal, isOverdue, isoOf, slot, startsAt, todayIso, hm12, toMeeting,
  type CalendarCache, type Meeting, type MeetingMode, type StatusFilter,
} from './meetingModel';

const cx = (...n: (string | false | null | undefined)[]) => n.filter(Boolean).join(' ');
const keyOf = (m: Meeting) => (isOverdue(m) ? 'od' : STATUS_KEY[m.status]);
/** Status chip / filter match: a pending or postponed meeting past its end time counts as Overdue only, not under its status. */
const inStatus = (m: Meeting, s: Meeting['status']) => m.status === s && !isOverdue(m);
const movable = (m: Meeting) => m.status === 'Pending' || m.status === 'Postponed';

type Handlers = MeetingHandlers & { onAdd: (date: string) => void };

type Float = { id: number; rect: DOMRect };

/** Upcoming meetings fetched for "Up next" (enough to skip completed / cancelled ones). */
const UP_NEXT_FETCH = 50;
/** Ranges kept in the page's calendar cache (oldest dropped first). */
const CAL_CACHE_MAX = 12;

export default function MeetingCalendar({ query, cache, version, mode, sub, onSub, canAdd, denyEdit, ...h }: Handlers & {
  /** Scope, tab and search of the page; the calendar adds the date range. */
  query: MeetingQuery;
  /** Ranges already loaded, owned by the page so they outlive a switch to the list view. */
  cache: CalendarCache;
  /** Changes after every save, so the month reloads. */
  version: number;
  mode: MeetingMode;
  sub: StatusFilter;
  onSub: (k: StatusFilter) => void;
  canAdd: boolean;
  /** Why this user can't change a meeting (no permission, not the owner), or ''. */
  denyEdit: (m: Meeting) => string;
}) {
  const today = todayIso();
  const [ym, setYm] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [sel, setSel] = useState(today);
  const [od, setOd] = useState(false);
  const [tip, setTip] = useState<Float | null>(null);
  const [peek, setPeek] = useState<Float | null>(null);
  const [drag, setDrag] = useState<Meeting | null>(null);
  const [drop, setDrop] = useState<{ k: string; ok: boolean } | null>(null);
  const virt = mode === 'virtual';

  /* The visible grid (Monday first, whole weeks) plus 6 days, so the side panel's 7-day strip has its counts. */
  const first = new Date(ym.y, ym.m, 1);
  const lead = (first.getDay() + 6) % 7;
  const nDays = new Date(ym.y, ym.m + 1, 0).getDate();
  const cells = Math.ceil((lead + nDays) / 7) * 7;
  const from = isoOf(new Date(ym.y, ym.m, 1 - lead));
  const to = addDays(from, cells + 6);

  const qKey = JSON.stringify(query);
  /* What the grid shows, read while rendering so a range seen before (switch back to the calendar, the other tab,
     an earlier month) is there from the very first frame: no skeleton, and never the old tab's meetings under the
     new tab. Not seen yet: the last loaded range of this tab stays until its data lands (the pills then fade in);
     another tab not loaded yet shows the skeleton. */
  const [data, setData] = useState<{ type: MeetingQuery['type']; rows: Meeting[]; later: Meeting[] } | null>(null);
  const hitNow = cache.get(`${qKey}|${from}|${to}|${today}|${version}`);
  const cur = hitNow ?? (data?.type === query.type ? data : null);
  const rows = cur?.rows ?? null;
  const later = cur?.later ?? [];
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const reqRef = useRef(0);
  useEffect(() => {
    const token = ++reqRef.current;
    const q: MeetingQuery = JSON.parse(qKey);
    const keyOf = (x: MeetingQuery) => `${JSON.stringify(x)}|${from}|${to}|${today}|${version}`;
    const load = (x: MeetingQuery) => Promise.all([
      meetingsApi.all({ ...x, date_from: from, date_to: to }),
      meetingsApi.soonest({ ...x, date_from: today }, UP_NEXT_FETCH),
    ]).then(([inRange, next]) => {
      const d = { rows: inRange.map(toMeeting), later: next.map(toMeeting) };
      cache.delete(keyOf(x)); cache.set(keyOf(x), d);
      if (cache.size > CAL_CACHE_MAX) cache.delete(cache.keys().next().value!);
      return d;
    });
    setFailed(false);
    // Always fetched: a cached range is on screen already and is refreshed quietly.
    load(q).then(d => {
      if (token !== reqRef.current) return;
      setData({ type: q.type, ...d });
      // The other tab's same range, in the background, so switching tabs shows its month without a skeleton.
      const other: MeetingQuery = { ...q, type: q.type === 'virtual' ? 'physical' : 'virtual' };
      if (!cache.has(keyOf(other))) load(other).catch(() => { /* fetched again when that tab opens */ });
    }).catch(() => { if (token === reqRef.current) setFailed(true); });
  }, [qKey, from, to, today, version, retry, cache]);

  /* The page scrolls inside the planner's scroll area, not the window: size the sticky side panel to that area
     (less the 8px top offset and 8px air below, the page padding), so it never outgrows it and slides under the toolbar. */
  const [side, setSide] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const box = side?.closest<HTMLElement>('.mk-scroll');
    if (!side || !box) return;
    const fit = () => side.style.setProperty('--mk-cal-side-h', `${Math.max(box.clientHeight - 16, 320)}px`);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [side]);

  // A scroll anywhere moves the anchor: close the hover and click cards.
  useEffect(() => {
    const off = () => { setTip(null); setPeek(null); };
    window.addEventListener('scroll', off, true);
    return () => window.removeEventListener('scroll', off, true);
  }, []);
  useEffect(() => {
    if (!peek) return;
    const onDown = (e: globalThis.MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest('.mk-cal-pk') && !t.closest('.mk-cal-ev')) setPeek(null);
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [peek]);

  const all = useMemo(() => rows ?? [], [rows]);
  const shown = useMemo(() => all.filter(x => (sub === 'all' || inStatus(x, sub)) && (!od || isOverdue(x))), [all, sub, od]);
  const byDay = useMemo(() => {
    const map = new Map<string, Meeting[]>();
    for (const x of shown) { const l = map.get(x.date); if (l) l.push(x); else map.set(x.date, [x]); }
    for (const l of map.values()) l.sort((a, b) => a.start.localeCompare(b.start));
    return map;
  }, [shown]);

  const monthKey = `${ym.y}-${String(ym.m + 1).padStart(2, '0')}`;
  const month = useMemo(() => all.filter(x => x.date.slice(0, 7) === monthKey), [all, monthKey]);
  const count = (s: Meeting['status']) => month.filter(x => inStatus(x, s)).length;

  const byId = (id: number) => all.find(x => x.id === id) ?? later.find(x => x.id === id);
  const selDate = new Date(`${sel}T00:00:00`);
  const selItems = byDay.get(sel) ?? [];
  const selPast = sel < today;
  const upNext = useMemo(() => {
    const now = Date.now();
    return later.filter(x => movable(x) && startsAt(x) >= now && (sub === 'all' || x.status === sub) && (!od || isOverdue(x)))
      .sort((a, b) => startsAt(a) - startsAt(b)).slice(0, 5);
  }, [later, sub, od]);

  const pick = (k: string) => { const d = new Date(`${k}T00:00:00`); setSel(k); setYm({ y: d.getFullYear(), m: d.getMonth() }); setTip(null); };
  const nav = (n: number) => {
    const d = new Date(ym.y, ym.m + n, 1);
    const next = { y: d.getFullYear(), m: d.getMonth() };
    setYm(next);
    setSel(today.slice(0, 7) === `${next.y}-${String(next.m + 1).padStart(2, '0')}` ? today : isoOf(d));
  };
  const goToday = () => pick(today);
  const stat = (k: StatusFilter) => { setOd(false); onSub(k); };
  const toggleOd = () => { const on = !od; setOd(on); if (on) onSub('all'); };

  /* drag to postpone: only to a later day than the meeting's own, and never before today (the API rejects an earlier slot) */
  const canDrop = (k: string) => !!drag && k >= today && k > drag.date;
  const onOver = (e: DragEvent, k: string) => {
    if (!drag) return;
    const ok = canDrop(k);
    if (ok) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
    setDrop(p => (p?.k === k && p.ok === ok ? p : { k, ok }));
  };
  const onDrop = (e: DragEvent, k: string) => {
    e.preventDefault();
    const m = drag;
    setDrag(null); setDrop(null);
    if (m && canDrop(k)) h.onPost(m, k);
  };

  const chip = (k: StatusFilter | 'od', label: string, n: number, cls: string) => {
    const on = k === 'od' ? od : !od && sub === k;
    return (
      <button key={k} type="button" className={cx('mk-cal-chip', `mk-cal-chip--${cls}`, on && 'is-on')}
        title={k === 'od' ? (od ? 'Show all meetings again' : 'Show only overdue meetings') : `Show ${label.toLowerCase()} meetings`}
        onClick={() => (k === 'od' ? toggleOd() : stat(k))}>
        <i />{label} {n}
      </button>
    );
  };

  const grid: ReactNode[] = [];
  for (let i = 0; i < cells; i++) {
    const d = new Date(ym.y, ym.m, 1 - lead + i), k = isoOf(d), items = byDay.get(k) ?? [];
    const out = d.getMonth() !== ym.m, past = k < today, wk = d.getDay() === 0 || d.getDay() === 6;
    grid.push(
      // Keyed by position: a month change rewrites the same 35/42 tiles instead of re-mounting them, so their entry
      // animation plays once (first load) and the grid never flashes when months, filters or data change.
      <div key={i} role="button" tabIndex={0} style={{ ['--i' as string]: i }}
        className={cx('mk-cal-c', out && 'is-out', k === today && 'is-today', k === sel && 'is-sel', past && 'is-past', wk && 'is-wk',
          drop?.k === k && (drop.ok ? 'is-drop' : 'is-nodrop'))}
        onClick={() => pick(k)} onKeyDown={e => { if (e.key === 'Enter') pick(k); }}
        onDragOver={e => onOver(e, k)} onDragLeave={() => setDrop(p => (p?.k === k ? null : p))} onDrop={e => onDrop(e, k)}
        aria-label={`${dmy(k)}, ${items.length} meeting${items.length === 1 ? '' : 's'}`}>
        <div className="mk-cal-c__hd">
          <span className="mk-cal-c__n">{d.getDate()}</span>
          {k === today && <span className="mk-cal-c__tdy">Today</span>}
          {items.length > 0 && <span className="mk-cal-c__cnt" title={`${items.length} meeting${items.length > 1 ? 's' : ''}`}>{items.length}</span>}
          {!past && canAdd && (
            <button type="button" className="mk-cal-c__add" title={`Schedule a meeting on ${dmy(k)}`} aria-label={`Schedule a meeting on ${dmy(k)}`}
              onClick={e => { e.stopPropagation(); h.onAdd(k); }}>{MasterIcon.plus(12, 2.8)}</button>
          )}
        </div>
        <div className="mk-cal-c__ev">
          {items.slice(0, 3).map(x => {
            const mv = !denyEdit(x) && ((!past && movable(x)) || isOverdue(x));
            return (
              <div key={x.id} className={`mk-cal-ev mk-cal-ev--${keyOf(x)}`} draggable={mv || undefined}
                onDragStart={mv ? e => { setDrag(x); setTip(null); setPeek(null); try { e.dataTransfer.setData('text/plain', String(x.id)); e.dataTransfer.effectAllowed = 'move'; } catch { /* old browsers */ } } : undefined}
                onDragEnd={() => { setDrag(null); setDrop(null); }}
                onClick={(e: MouseEvent<HTMLDivElement>) => { e.stopPropagation(); setTip(null); const r = e.currentTarget.getBoundingClientRect(); setPeek(p => (p?.id === x.id ? null : { id: x.id, rect: r })); }}
                onMouseEnter={e => { if (!drag) setTip({ id: x.id, rect: e.currentTarget.getBoundingClientRect() }); }}
                onMouseLeave={() => setTip(null)}>
                <span className="mk-cal-ev__t">{hm12(x.start)}</span>
                <span className="mk-cal-ev__n">{x.personName}</span>
              </div>
            );
          })}
          {items.length > 3 && <button type="button" className="mk-cal-more" onClick={e => { e.stopPropagation(); pick(k); }}>+{items.length - 3} more</button>}
        </div>
      </div>,
    );
  }

  /* As in the prototype, the strip starts at the picked day, so that day is always the first (active) tab. The tabs are
     keyed by position, not date: a pick only rewrites their text, the same seven buttons stay (nothing re-mounts or flashes). */
  const strip: ReactNode[] = [];
  for (let j = 0; j < 7; j++) {
    const k = addDays(sel, j), d = new Date(`${k}T00:00:00`), n = byDay.get(k)?.length ?? 0;
    strip.push(
      <button key={j} type="button" className={cx('mk-cal-ws', j === 0 && 'is-on', k === today && 'is-tdy')} onClick={() => pick(k)} aria-label={`${dmy(k)}, ${n} meetings`} aria-pressed={j === 0}>
        <small>{WEEKDAYS[d.getDay()].slice(0, 2)}</small><b>{d.getDate()}</b><i>{Array.from({ length: Math.min(n, 3) }, (_, z) => <em key={z} />)}</i>
      </button>,
    );
  }

  const tipM = tip ? byId(tip.id) : undefined;
  const peekM = peek ? byId(peek.id) : undefined;
  const unit = virt ? 'virtual' : 'physical';

  if (failed && !rows) {
    return (
      <MasterListEmpty icon={MasterIcon.calendar(null)} title="Meetings could not be loaded">
        Check your connection and <MasterListEmptyAction onClick={() => setRetry(n => n + 1)}>try again</MasterListEmptyAction>.
      </MasterListEmpty>
    );
  }
  // First month only: later months keep the grid on screen while they load.
  if (!rows) return <CalendarShimmer />;

  return (
    <div className={cx('mk-cal', drag && 'is-dragging')}>
      <div className="mk-cal-main">
        <div className="mk-cal-tb">
          <div className="mk-cal-nav">
            <span className="mk-cal-ico">{MasterIcon.calendar(17)}</span>
            <div className="mk-cal-ttlw">
              <b className="mk-cal-ttl">{MONTHS[ym.m]} {ym.y}</b>
              <small>{month.length} {unit} meeting{month.length === 1 ? '' : 's'} this month</small>
            </div>
            <div className="mk-cal-nbg">
              {/* Month arrows: the kit soft action button (CredVault), 40×40 */}
              <MkAction soft icon={MasterIcon.chevronLeft(null)} label="Previous month" onClick={() => nav(-1)} />
              <button type="button" className={cx('mk-cal-today', sel !== today && 'is-away')} onClick={goToday} title={sel === today ? 'Showing today' : 'Jump back to today'}>
                {sel === today ? 'Today' : <>{MasterIcon.revert(12, 2.4)}{selDate.getDate()} {MONTHS[selDate.getMonth()].slice(0, 3)} {selDate.getFullYear()}</>}
              </button>
              <MkAction soft icon={MasterIcon.chevronRight(null)} label="Next month" onClick={() => nav(1)} />
            </div>
          </div>
          <div className="mk-cal-sum">
            {chip('all', 'All', month.length, 'all')}
            {chip('Pending', 'Pending', count('Pending'), 'pend')}
            {chip('Postponed', 'Postponed', count('Postponed'), 'post')}
            {chip('Completed', 'Completed', count('Completed'), 'done')}
            {chip('Cancelled', 'Cancelled', count('Cancelled'), 'can')}
            {chip('od', 'Overdue', month.filter(x => isOverdue(x)).length, 'od')}
          </div>
        </div>
        <div className="mk-cal-wd">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w, i) => <span key={w} className={i > 4 ? 'is-wk' : undefined}>{w}</span>)}</div>
        <div className="mk-cal-grid">{grid}</div>
        <div className="mk-cal-ft">
          <span>{MasterIcon.move(12)}Drag a pending or postponed meeting to another future day to postpone it</span>
          <span>{MasterIcon.eye(12)}Click a meeting for quick actions</span>
        </div>
      </div>

      <aside className="mk-cal-side" ref={setSide}>
        <div className="mk-cal-side__hd">
          <div className="mk-cal-side__top">
            <span className="mk-cal-side__ic"><b>{selDate.getDate()}</b><small>{MONTHS[selDate.getMonth()].slice(0, 3)}</small></span>
            <div>
              <b>{WEEKDAYS[selDate.getDay()]}{sel === today && <em>Today</em>}</b>
              <small>{selItems.length} {unit} meeting{selItems.length === 1 ? '' : 's'} · {dmy(sel)}</small>
            </div>
          </div>
          <div className="mk-cal-strip">{strip}</div>
        </div>
        <div className="mk-cal-side__ls">
          {selItems.length ? (
            <div className="mk-cal-tl">
              {selItems.map(x => (
                <div key={x.id} className={`mk-cal-ag mk-cal-ag--${keyOf(x)}`}>
                  <span className="mk-cal-ag__dot" />
                  <div className="mk-cal-ag__card">
                    <div className="mk-cal-ag__top"><span className="mk-cal-ag__time">{MasterIcon.clock(12)}{slot(x)}</span><StatusPill m={x} /></div>
                    <div className="mk-cal-ag__who">
                      <span className="mk-cal-av">{initials(x.personName)}</span>
                      <div><b>{x.personName}</b><small>{x.oppId ? `Opportunity ${x.oppId}` : 'General meeting'}</small></div>
                    </div>
                    <div className="mk-cal-ag__meta">
                      <MkCodeChip>{x.code}</MkCodeChip>
                      {x.oppId && <MkCodeChip>{x.oppId}</MkCodeChip>}
                      <span className="mk-mt-tag">{virt ? MasterIcon.video(11) : MasterIcon.mapPin(11)}{x.platform}</span>
                    </div>
                    {!virt && x.venue && <div className="mk-cal-ag__ven">{MasterIcon.mapPin(11)}{x.venue}</div>}
                    <div className="mk-cal-ag__a"><MeetingActions m={x} deny={denyEdit(x)} h={h} /></div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="mk-cal-empty">
                <span className="mk-cal-empty__ic">{MasterIcon.calendar(22)}</span>
                <b>No meetings on this day</b>
                <small>{selPast ? 'This date has passed — pick another day.' : canAdd ? 'This day is free — schedule a meeting below.' : 'This day is free.'}</small>
              </div>
              {upNext.length > 0 && (
                <div className="mk-cal-up">
                  <div className="mk-cal-up__hd">{MasterIcon.chevronsRight(13)}Up next</div>
                  {upNext.map(x => (
                    <button key={x.id} type="button" className="mk-cal-up__it" onClick={() => pick(x.date)}>
                      <span className="mk-cal-up__d"><b>{new Date(`${x.date}T00:00:00`).getDate()}</b><small>{MONTHS[+x.date.slice(5, 7) - 1].slice(0, 3)}</small></span>
                      <span className="mk-cal-up__t"><b>{x.personName}</b><small>{hm12(x.start)} · {x.platform}</small></span>
                      <StatusPill m={x} />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        {!selPast && canAdd && (
          <div className="mk-cal-side__ft">
            <button type="button" className="mk-cal-side__add" onClick={() => h.onAdd(sel)}>{MasterIcon.plus(14, 2.6)}Schedule {virt ? 'Virtual' : 'Physical'} Meeting</button>
          </div>
        )}
      </aside>

      {tipM && tip && !peek && createPortal(<HoverCard m={tipM} rect={tip.rect} canEdit={!denyEdit(tipM)} />, document.body)}
      {peekM && peek && createPortal(
        <PeekCard m={peekM} rect={peek.rect} deny={denyEdit(peekM)} onClose={() => setPeek(null)}
          run={fn => { setPeek(null); fn(peekM); }} h={h} />,
        document.body,
      )}
    </div>
  );
}

/* Keeps a floating card inside the window: below the anchor, or above it when there is no room. */
function useFloat(rect: DOMRect, w: number, gap: number) {
  const [pos, setPos] = useState<{ top: number; left: number; on: boolean }>({ top: rect.bottom + gap, left: rect.left, on: false });
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!el) return;
    const hgt = el.offsetHeight;
    let top = rect.bottom + gap;
    if (top + hgt > window.innerHeight - 10) top = Math.max(10, rect.top - hgt - gap);
    setPos({ top, left: Math.max(10, Math.min(window.innerWidth - w - 10, rect.left)), on: false });
    const raf = requestAnimationFrame(() => setPos(p => ({ ...p, on: true })));
    return () => cancelAnimationFrame(raf);
  }, [el, rect, w, gap]);
  return { ref: setEl, style: { top: pos.top, left: pos.left }, on: pos.on };
}

function FloatItem({ icon, label, wide, children }: { icon: ReactNode; label: string; wide?: boolean; children: ReactNode }) {
  return <div className={cx('mk-cal-fl__it', wide && 'is-w')}><span>{icon}</span><div><small>{label}</small><b>{children}</b></div></div>;
}

function FloatHead({ m, children }: { m: Meeting; children?: ReactNode }) {
  return (
    <div className="mk-cal-fl__band">
      <span className="mk-cal-fl__av">{initials(m.personName)}</span>
      <div className="mk-cal-fl__who"><b>{m.personName}</b><small>{m.oppId ? `Opportunity ${m.oppId}` : 'General meeting'}</small></div>
      {children}
    </div>
  );
}

function HoverCard({ m, rect, canEdit }: { m: Meeting; rect: DOMRect; canEdit: boolean }) {
  const f = useFloat(rect, 290, 8);
  const virt = m.mode === 'virtual';
  return (
    <div ref={f.ref} className={cx('mk-cal-fl mk-cal-tip', f.on && 'is-in')} style={f.style} role="tooltip">
      <FloatHead m={m} />
      <div className="mk-cal-fl__row"><MkCodeChip>{m.code}</MkCodeChip><StatusPill m={m} /></div>
      <div className="mk-cal-fl__g">
        <FloatItem icon={MasterIcon.calendar(12)} label="Date">{dmy(m.date)}</FloatItem>
        <FloatItem icon={MasterIcon.tag(12)} label="Opportunity">{m.oppId || '—'}</FloatItem>
        <FloatItem icon={MasterIcon.clock(12)} label="Time" wide>{slot(m)}</FloatItem>
        <FloatItem icon={virt ? MasterIcon.video(12) : MasterIcon.mapPin(12)} label={virt ? 'Platform' : 'Meeting Type'} wide>{m.platform}</FloatItem>
        {!virt && <FloatItem icon={MasterIcon.mapPin(12)} label="Venue" wide>{m.venue}</FloatItem>}
      </div>
      <div className="mk-cal-tip__ft">{MasterIcon.eye(11)}Click for quick actions{canEdit && movable(m) ? ' · drag to postpone' : ''}</div>
    </div>
  );
}

function PeekCard({ m, rect, deny, onClose, run, h }: {
  m: Meeting; rect: DOMRect; deny: string; onClose: () => void;
  run: (fn: (m: Meeting) => void) => void; h: Handlers;
}) {
  const f = useFloat(rect, 340, 6);
  const virt = m.mode === 'virtual';
  const lock = lockLabel(m, deny);
  const b = (label: string, icon: ReactNode, fn: (m: Meeting) => void, cls?: string, wait = '') => (
    <button type="button" className={cx('mk-cal-pk__b', cls)} disabled={!!(lock || wait)} aria-label={lock || wait || label}
      onClick={() => run(fn)}>
      <span className="mk-cal-pk__bi">{icon}</span><span>{label}</span>
    </button>
  );
  return (
    <div ref={f.ref} className={cx('mk-cal-fl mk-cal-pk', f.on && 'is-in')} style={f.style} role="dialog" aria-label={`${m.code} quick actions`}
      onClick={e => e.stopPropagation()}>
      <FloatHead m={m}>
        <button type="button" className="mk-cal-pk__x" onClick={onClose} aria-label="Close">{MasterIcon.x(14, 2.6)}</button>
      </FloatHead>
      <div className="mk-cal-pk__bd">
        <div className="mk-cal-fl__row is-flush"><MkCodeChip>{m.code}</MkCodeChip><StatusPill m={m} /></div>
        <div className="mk-cal-fl__g is-flush">
          <FloatItem icon={MasterIcon.calendar(13)} label="Date">{dmy(m.date)}</FloatItem>
          <FloatItem icon={MasterIcon.tag(13)} label="Opportunity">{m.oppId || '—'}</FloatItem>
          <FloatItem icon={MasterIcon.clock(13)} label="Time" wide>{slot(m)}</FloatItem>
          <FloatItem icon={virt ? MasterIcon.video(13) : MasterIcon.mapPin(13)} label={virt ? 'Platform' : 'Meeting Type'} wide>{m.platform}</FloatItem>
          {!virt && <FloatItem icon={MasterIcon.mapPin(13)} label="Venue" wide>{m.venue}</FloatItem>}
        </div>
        <button type="button" className="mk-cal-pk__view" onClick={() => run(h.onView)}>{MasterIcon.eye(15)}View Meeting Details</button>
        <div className="mk-cal-pk__acts">
          {b('Edit', MasterIcon.edit(15), h.onEdit)}
          {b('Complete', MasterIcon.checkCircle(15), h.onDone, 'is-ok', doneWait(m))}
          {b('Postpone', MasterIcon.postpone(15), x => h.onPost(x))}
          {b('Cancel', MasterIcon.xCircle(15), h.onCancel, 'is-x')}
        </div>
        {isFinal(m) && <div className="mk-cal-pk__lock">{MasterIcon.lock(12)}This meeting is {m.status.toLowerCase()} — actions are locked</div>}
      </div>
    </div>
  );
}
