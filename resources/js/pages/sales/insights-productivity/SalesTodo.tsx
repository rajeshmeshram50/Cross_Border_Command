/**
 * Sales Meeting Planner (/sales/meeting-planner): virtual and physical meetings in a list or a calendar,
 * filtered by status and search, with add / edit / view / complete / postpone / cancel.
 *
 * The list is paged on the server: each request asks for one page of the tab + status + search (latest
 * meeting date first). The tab and status counts load separately, on open and after each save
 * (meetingsApi.counts). Pages already seen are kept, so going back to a tab
 * shows it at once while it refreshes; the calendar loads its own month (MeetingCalendar).
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterSubTabs, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon, TableFooter,
  MkSr, MkCode, MkDash, MkEntity, MkLine, MkStack, MkTwoLine,
  type MasterColumn,
} from '../../../components/master-kit';
import { ShimmerTable } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { preloadable, useIdlePreload } from '../../../utils/preloadable';
import { meetingAccess, meetingsApi, type MeetingCounts, type MeetingQuery } from './salesTodoApi';
import { MeetingActions, MeetingPopupShimmer, StatusPill, WasTag, platformIcon, typeIcon, type MeetingHandlers } from './meeting-planner/MeetingBits';
import { loadMeetingOptions } from './meeting-planner/meetingOptions';
import CalendarShimmer from './meeting-planner/CalendarShimmer';
import {
  TO_API, dmy, initials, isFinal, slot, toMeeting,
  type CalendarCache, type Meeting, type MeetingMode, type StatusFilter,
} from './meeting-planner/meetingModel';
import './meeting-planner/MeetingPlanner.css';

/* Popups and the calendar load once the page is idle (after the list paints), so opening one needs no skeleton. */
const MeetingFormPopup = preloadable(() => import('./meeting-planner/MeetingFormPopup'));
const MeetingViewPopup = preloadable(() => import('./meeting-planner/MeetingViewPopup'));
const MeetingCalendar = preloadable(() => import('./meeting-planner/MeetingCalendar'));
const ActionPopups = () => import('./meeting-planner/MeetingActionPopups');
const CompletePopup = preloadable(() => ActionPopups().then(x => ({ default: x.CompletePopup })));
const PostponePopup = preloadable(() => ActionPopups().then(x => ({ default: x.PostponePopup })));
const CancelPopup = preloadable(() => ActionPopups().then(x => ({ default: x.CancelPopup })));
const POPUPS = [MeetingViewPopup, MeetingFormPopup, CompletePopup, PostponePopup, CancelPopup, MeetingCalendar];
const POPUP_OF = { add: MeetingFormPopup, edit: MeetingFormPopup, view: MeetingViewPopup, done: CompletePopup, post: PostponePopup, cancel: CancelPopup };
/* A popup opened before its code is in would show its skeleton and then swap to the real content a moment later,
   which reads as a blink. So wait for the code (normally already loaded by the idle preload) up to this long first;
   only a slower load shows the skeleton. */
const POPUP_WAIT_MS = 400;

type Dialog =
  | { kind: 'add'; preset?: MeetingMode; date?: string }
  | { kind: 'edit' | 'view' | 'done' | 'cancel'; m: Meeting }
  | { kind: 'post'; m: Meeting; toDate?: string };

type PageData = { rows: Meeting[]; total: number; mode: MeetingMode };

const SUBS: { key: StatusFilter; label: (virt: boolean) => string; icon: () => ReactNode }[] = [
  { key: 'all', label: v => (v ? 'All Virtual Meetings' : 'All Physical Meetings'), icon: () => null },
  { key: 'Completed', label: () => 'Completed Meetings', icon: () => MasterIcon.check(12, 2.6) },
  { key: 'Pending', label: () => 'Pending Meetings', icon: () => MasterIcon.clock(12) },
  { key: 'Postponed', label: () => 'Postponed Meetings', icon: () => MasterIcon.revert(12) },
  { key: 'Cancelled', label: () => 'Cancelled Meetings', icon: () => MasterIcon.xCircle(12) },
];

/** Pages kept per visit, so tab / page swaps back are instant (oldest dropped first). */
const CACHE_MAX = 30;


/* List column widths (px). The Link / Venue column also takes any spare width. Action: five 40px buttons + 6px gaps + padding.
   full: sums to LIST_FULL_W, both tabs. compact: sums to 1200, both tabs. */
const LIST_W = {
  // Platform / Meeting Type and Link / Venue get the same widths on both tabs, so switching tabs does not move the columns.
  full: { sr: 50, code: 100, opp: 104, person: 184, contact: 160, kind: 150, where: 124, when: 124, status: 108, act: 236 },
  compact: { sr: 48, code: 96, opp: 100, person: 140, contact: 140, kind: 134, where: 86, when: 116, status: 104, act: 236 },
};
const LIST_FULL_W = 1340;
const LIST_COMPACT_W = 1200;

export default function SalesTodo() {
  const toast = useToast();
  const { user } = useAuth();

  /* The Productivity Tracker grants, the same rule the route guard and the API (SalesTodoController::authorizeMeetings)
     apply. Super admins have every grant; branch users and employees still change only their own meetings (API). */
  const access = useMemo(() => meetingAccess(user), [user]);
  const { canView, canAdd } = access;
  /** Why this user can't change the meeting (no permission, or someone else's in a branch user's list), or ''. */
  const denyEdit = useCallback((m: Meeting) => access.denyEdit(m.ownerId, m.canManage), [access]);
  /* Every meeting the user may see: the whole client for admins, the whole branch for branch users. */
  const scope = 'all' as const;

  useIdlePreload(POPUPS);

  const [mode, setMode] = useState<MeetingMode>('virtual');
  const [sub, setSub] = useState<StatusFilter>('all');
  const [view, setView] = useState<'list' | 'cal'>('list');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rpp, setRpp] = useState(10);
  const [dlg, setDlg] = useState<Dialog | null>(null);
  const opening = useRef(0);
  const openDlg = useCallback((d: Dialog) => {
    const P = POPUP_OF[d.kind], seq = ++opening.current;
    if (P.isLoaded()) { setDlg(d); return; }
    void Promise.race([P.preload(), new Promise(r => setTimeout(r, POPUP_WAIT_MS))])
      .then(() => { if (seq === opening.current) setDlg(d); });
  }, []);
  const closeDlg = useCallback(() => { opening.current++; setDlg(null); }, []);

  const [data, setData] = useState<PageData | null>(null);
  const [counts, setCounts] = useState<MeetingCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  /* Bumped after every save, so the calendar reloads its month too. */
  const [version, setVersion] = useState(0);

  const query = useMemo(() => ({
    scope, type: mode, status: sub === 'all' ? undefined : TO_API[sub], search: search || undefined,
    page, per_page: rpp,
  }), [scope, mode, sub, search, page, rpp]);
  const key = JSON.stringify(query);

  const cache = useRef(new Map<string, PageData>());
  const remember = (k: string, d: PageData) => {
    cache.current.delete(k); cache.current.set(k, d);
    if (cache.current.size > CACHE_MAX) cache.current.delete(cache.current.keys().next().value!);
  };

  /* Calendar months already loaded (both tabs), kept while the planner is open, so switching back to the calendar
     or to the other tab draws the month at once instead of a skeleton. Lives with this page (not the module): a
     sign-out drops it with the page. */
  const calCache = useRef<CalendarCache>(new Map());

  const reqRef = useRef(0);
  const fetchPage = useCallback((q: typeof query, k: string, quiet = false) => {
    const token = ++reqRef.current;
    if (!quiet) setFailed(false);
    return meetingsApi.page(q)
      .then(r => {
        const d: PageData = { rows: r.data.map(toMeeting), total: r.total, mode: q.type };
        remember(k, d);
        if (token !== reqRef.current) return;
        setFailed(false);
        setData(d);
        // The page ran past the end (rows removed, or a smaller result): go to the last page.
        if (!d.rows.length && d.total > 0 && q.page > 1) setPage(Math.ceil(d.total / q.per_page));
      })
      .catch(e => {
        if (token !== reqRef.current) return;
        setFailed(true);
        toast.error('Could not load meetings', e?.response?.data?.message || e?.message || 'Please try again.');
      })
      .finally(() => { if (token === reqRef.current) setLoading(false); });
  }, [toast]);

  /* List view: show the cached page at once; otherwise keep the rows on screen while the next page loads, and
     show the shimmer only when there is nothing of this tab to show (first load, or the other tab not yet seen). */
  useEffect(() => {
    if (!canView || view !== 'list') return;
    const hit = cache.current.get(key);
    if (hit) { setData(hit); setLoading(false); }
    else setLoading(d => d || !data || data.mode !== query.type);
    void fetchPage(query, key, !!hit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, view, key, fetchPage]);

  /* The other tab's first page, fetched once the first list is in, so switching tabs needs no shimmer. */
  const prefetched = useRef(false);
  useEffect(() => {
    if (prefetched.current || !data || search) return;
    prefetched.current = true;
    const q = { ...query, type: data.mode === 'virtual' ? 'physical' as const : 'virtual' as const, status: undefined, page: 1 };
    const k = JSON.stringify(q);
    meetingsApi.page(q).then(r => remember(k, { rows: r.data.map(toMeeting), total: r.total, mode: q.type })).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  /* Tab and status counts: on load and after every save (version), not on paging, search or tab changes. */
  useEffect(() => {
    if (!canView) return;
    let live = true;
    meetingsApi.counts(scope).then(c => { if (live) setCounts(c); }, () => { /* the badges stay hidden */ });
    return () => { live = false; };
  }, [canView, scope, version]);

  /* The dropdown lists, fetched alongside the meetings so the popups open with them ready. */
  useEffect(() => { if (canView) loadMeetingOptions().catch(() => {}); }, [canView]);

  const reload = () => { setLoading(true); void fetchPage(query, key); };

  /* ?add=1 (header quick action "Add Meeting") opens the add flow once. */
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (params.get('add') !== '1') return;
    if (canAdd) openDlg({ kind: 'add' });
    const next = new URLSearchParams(params); next.delete('add'); next.delete('tab');
    setParams(next, { replace: true });
  }, [params, setParams, canAdd, openDlg]);

  /* ── After a save: patch the row on screen at once, then refresh the page and the counts quietly ── */
  const refreshAfterSave = (m: Meeting) => {
    cache.current.clear();
    setVersion(v => v + 1);
    setData(d => (d && d.mode === m.mode ? { ...d, rows: d.rows.map(x => (x.id === m.id ? m : x)) } : d));
  };
  const onSaved = (m: Meeting, created: boolean) => {
    setDlg(null);
    refreshAfterSave(m);
    if (created && (m.mode !== mode || sub !== 'all' || page !== 1 || search)) {
      // Show the new meeting's tab from its first page (that query refetches); the toast names the meeting.
      setMode(m.mode); setSub('all'); setPage(1); setSearch('');
    } else void fetchPage(query, key, true);
  };
  const onActed = (m: Meeting) => { setDlg(null); refreshAfterSave(m); void fetchPage(query, key, true); };

  const h: MeetingHandlers & { onAdd: (date: string) => void } = useMemo(() => ({
    onView: m => openDlg({ kind: 'view', m }),
    onEdit: m => { if (!isFinal(m)) openDlg({ kind: 'edit', m }); },
    onDone: m => { if (!isFinal(m)) openDlg({ kind: 'done', m }); },
    onPost: (m, toDate) => { if (!isFinal(m)) openDlg({ kind: 'post', m, toDate }); },
    onCancel: m => { if (!isFinal(m)) openDlg({ kind: 'cancel', m }); },
    onAdd: date => openDlg({ kind: 'add', preset: mode, date }),
  }), [mode, openDlg]);

  const changeMode = (k: MeetingMode) => { setMode(k); setSub('all'); setPage(1); };
  const changeSub = (k: StatusFilter) => { setSub(k); setPage(1); };
  const virt = mode === 'virtual';
  const unit = virt ? 'virtual' : 'physical';

  /* Rows of this tab only: while the other tab loads, its rows (other columns) are not shown. A page already in the
     cache is used in the same render as the tab change, so a seen tab never flashes empty for a frame. */
  const shown = data && data.mode === mode ? data : (cache.current.get(key) ?? null);
  const rows = shown?.rows ?? [];
  const total = shown?.total ?? 0;
  const start = (page - 1) * rpp;

  const modeCounts = counts?.[mode];
  const subCount = (k: StatusFilter) => (modeCounts ? (k === 'all' ? modeCounts.total : modeCounts[TO_API[k]]) : undefined);

  /* ── Fit the list to the screen ──
     Full widths sum to 1340px (LIST_FULL_W): a 1366px laptop at 100% shows every column with no sideways scroll.
     Narrower (1280px, or 1536px at 125%) uses the compact set (1200px): long headers wrap to two lines and
     long text cuts with "…". Only below that does the table scroll sideways. */
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);
  /* Too narrow even for the compact set: the table scrolls sideways, so its scrollbar must stay visible. */
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const fit = () => { setCompact(el.clientWidth < LIST_FULL_W); setWide(el.clientWidth < LIST_COMPACT_W); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [canView]);
  const W = compact ? LIST_W.compact : LIST_W.full;

  /* ── Columns ── */
  const columns = useMemo<MasterColumn<Meeting>[]>(() => [
    { key: 'sr', label: 'Sr. No', width: W.sr, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Meeting Code', width: W.code, render: r => <MkCode code={r.code} date={dmy(r.createdAt)} dateTitle="Created on" /> },
    { key: 'opp', label: 'Opportunity ID', width: W.opp, render: r => (r.oppId
      // Read only: a click on the OPP ID does not open the meeting details (the rest of the row still does).
      ? <span className="mk-mt-oppc" onClick={e => e.stopPropagation()}><MkCode code={r.oppId} date={dmy(r.oppDate)} dateTitle="Opportunity date" /></span>
      : <MkDash />) },
    {
      key: 'person', label: 'Person Name (Meeting With)', width: W.person, align: 'left',
      render: r => <MkEntity icon={initials(r.personName)} title={r.personName} fit />,
    },
    {
      key: 'contact', label: 'Contact Details', width: W.contact, align: 'left',
      render: r => (
        <MkStack>
          <MkLine icon={MasterIcon.phone(11)}>{r.phone || '-'}</MkLine>
          <MkLine icon={MasterIcon.mail(11)} title={r.email}>
            {r.email ? <a className="mk-mt-mail" href={`mailto:${r.email}`} onClick={e => e.stopPropagation()}>{r.email}</a> : '-'}
          </MkLine>
        </MkStack>
      ),
    },
    {
      key: 'platform', label: virt ? 'Platform' : 'Meeting Type / Format', width: W.kind, align: 'left',
      render: r => {
        const [ico, tone] = virt ? platformIcon(r.platform) : [typeIcon(r.platform), 'ty'];
        return <span className={`mk-mt-plt mk-mt-plt--${tone}`}><span className="mk-mt-plt__ico">{ico}</span><b title={r.platform}>{r.platform || '-'}</b></span>;
      },
    },
    {
      key: 'where', label: virt ? 'Meeting Link' : 'Place / Venue', width: W.where, grow: true, align: 'left',
      render: r => (virt
        ? (r.link
          ? <a className={`mk-mt-lnk${isFinal(r) ? ' is-off' : ''}`} href={r.link} target="_blank" rel="noopener noreferrer" title={r.link} onClick={e => e.stopPropagation()}>
              {MasterIcon.external(11)}<span>{r.link.replace(/^https?:\/\//, '')}</span>
            </a>
          : <MkDash />)
        : <span className="mk-mt-ven" title={r.venue}>{r.venue || '-'}</span>),
    },
    {
      key: 'when', label: 'Meeting Date & Time', width: W.when,
      render: r => (
        <span className="mk-mt-when">
          <MkTwoLine title={dmy(r.date)} sub={slot(r)} />
          <WasTag m={r} />
        </span>
      ),
    },
    {
      key: 'status', label: 'Meeting Status', width: W.status,
      render: r => {
        const n = r.notes, last = n.postponed?.[n.postponed.length - 1];
        const title = r.status === 'Postponed' && last ? `${last.reason}${last.note ? ` — ${last.note}` : ''}`
          : r.status === 'Cancelled' && n.cancelReason ? `${n.cancelReason}${n.cancelNote ? ` — ${n.cancelNote}` : ''}` : undefined;
        return <StatusPill m={r} title={title} />;
      },
    },
    { key: 'act', label: 'Action', width: W.act, render: r => <MeetingActions m={r} deny={denyEdit(r)} h={h} /> },
  ], [virt, start, denyEdit, h, W]);

  if (!canView) {
    return (
      <MasterPage className="mk-mt-page">
        <MasterPanel>
          <MasterListEmpty icon={MasterIcon.lock(null)} title="No access">
            You don't have permission to view the Sales Meeting Planner. Ask your admin to grant <b>View</b> on Sales Matrix → Productivity Tracker.
          </MasterListEmpty>
        </MasterPanel>
      </MasterPage>
    );
  }

  const subLabel = sub === 'all' ? '' : `${sub.toLowerCase()} `;
  const calQuery: MeetingQuery = { scope, type: mode, search: search || undefined };

  return (
    <MasterPage className="mk-mt-page">
      <MasterHeader
        icon={MasterIcon.calendarCheck(17, 2.2)}
        title="Sales Meeting Planner"
        subtitle="Schedule and track virtual and in-person meetings."
        actions={canAdd ? <MasterHeaderButton onClick={() => openDlg({ kind: 'add' })}>{MasterIcon.calendarPlus(14, 2.4)}Add Meeting</MasterHeaderButton> : undefined}
      />

      <MasterPanel>
        <MasterToolbar tabs={
          <MasterTabs<MeetingMode> ariaLabel="Meeting mode" value={mode} onChange={changeMode} tabs={[
            { key: 'virtual', label: 'Virtual Meetings', icon: MasterIcon.video(15, 2.1), count: counts ? counts.virtual.total : null },
            { key: 'physical', label: 'Physical Meetings', icon: MasterIcon.mapPin(15, 2.1), count: counts ? counts.physical.total : null },
          ]} />
        }>
          <MasterSearch name="meeting-planner-search" value={search} onSearch={v => { setSearch(v); setPage(1); }}
            /* The server (SalesTodoController::listMeetings) searches every list column: code, OPP ID, customer, person, email,
               contact, platform / meeting type, link / venue, agenda, date (25-Mar-2027), times (12:00 PM) and status. */
            placeholder={`Search ${unit} meetings by code, opportunity ID, person, email, contact, ${virt ? 'platform, link' : 'meeting type, venue'}, date or status...`} />
          <div className="mk-viewsw" role="tablist" aria-label="View">
            <button type="button" role="tab" aria-selected={view === 'list'} className={`mk-viewsw__b${view === 'list' ? ' is-on' : ''}`} title="List view" aria-label="List view" onClick={() => setView('list')}>{MasterIcon.list(16)}</button>
            <button type="button" role="tab" aria-selected={view === 'cal'} className={`mk-viewsw__b${view === 'cal' ? ' is-on' : ''}`} title="Calendar view" aria-label="Calendar view" onClick={() => setView('cal')}>{MasterIcon.calendar(16)}</button>
          </div>
        </MasterToolbar>

        <MasterSubTabs<StatusFilter> list ariaLabel="Meeting status" value={sub} onChange={changeSub}
          tabs={SUBS.map(s => ({
            key: s.key, label: s.label(virt), count: subCount(s.key),
            icon: s.key === 'all' ? (virt ? MasterIcon.video(12) : MasterIcon.mapPin(12)) : s.icon(),
          }))} />

        <MasterScrollArea scrollRef={scrollRef}>
          {view === 'cal' ? (
            <Suspense fallback={<CalendarShimmer />}>
              <MeetingCalendar query={calQuery} cache={calCache.current} version={version} mode={mode} sub={sub} onSub={changeSub} canAdd={canAdd} denyEdit={denyEdit} {...h} />
            </Suspense>
          ) : loading && !shown ? (
            /* As the Customers list: ShimmerTable, one bar per column; at least 10 rows, up to the page size. */
            <ShimmerTable rows={Math.max(10, rpp)} cols={columns.length} />
          ) : failed && !shown ? (
            <MasterListEmpty icon={MasterIcon.calendar(null)} title="Meetings could not be loaded">
              Check your connection and <MasterListEmptyAction onClick={reload}>try again</MasterListEmptyAction>.
            </MasterListEmpty>
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={virt ? MasterIcon.video(null) : MasterIcon.mapPin(null)} title={search ? `No ${subLabel}${unit} meetings match “${search}”` : `No ${subLabel}${unit} meetings yet`}>
              {search
                ? 'Try a different code, opportunity ID, person, email, contact, date or status.'
                : `${virt ? 'Schedule an online meeting (Google Meet, Teams, Zoom) with a customer' : 'Schedule an in-person meeting or site visit with a customer'} — it will appear here in the list.`}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={rows} rowKey={r => r.id} className={`mk-mt-tbl${compact ? ' is-compact' : ''}${rows.length < rpp && !wide ? ' is-short' : ''}`}
              rowClassName={r => (isFinal(r) ? 'is-fin' : undefined)} onRowClick={h.onView} empty="" />
          )}
        </MasterScrollArea>

        {view === 'list' && !(failed && !shown) && (
          <TableFooter unit={total === 1 ? 'meeting' : 'meetings'} total={total} page={page} pageSize={rpp}
            onPage={setPage} onPageSize={n => { setRpp(n); setPage(1); }} pageSizeOptions={[10, 25, 50]} loading={loading && !shown} />
        )}
      </MasterPanel>

      {/* Until a popup's code has loaded (opened before the idle preload), its skeleton shows in the same frame, like the Customers form. */}
      <Suspense fallback={dlg ? <MeetingPopupShimmer kind={dlg.kind} m={'m' in dlg ? dlg.m : undefined} onClose={closeDlg} /> : null}>
        {dlg?.kind === 'add' && (
          <MeetingFormPopup preset={dlg.preset} preDate={dlg.date} onClose={closeDlg} onSaved={onSaved} />
        )}
        {dlg?.kind === 'edit' && (
          <MeetingFormPopup editing={dlg.m} onClose={closeDlg} onSaved={onSaved} />
        )}
        {dlg?.kind === 'view' && (
          <MeetingViewPopup m={dlg.m} canEdit={!denyEdit(dlg.m)} onClose={closeDlg} onEdit={() => openDlg({ kind: 'edit', m: dlg.m })} />
        )}
        {dlg?.kind === 'done' && <CompletePopup m={dlg.m} onClose={closeDlg} onDone={onActed} />}
        {dlg?.kind === 'post' && <PostponePopup m={dlg.m} toDate={dlg.toDate} onClose={closeDlg} onDone={onActed} />}
        {dlg?.kind === 'cancel' && <CancelPopup m={dlg.m} onClose={closeDlg} onDone={onActed} />}
      </Suspense>
    </MasterPage>
  );
}
