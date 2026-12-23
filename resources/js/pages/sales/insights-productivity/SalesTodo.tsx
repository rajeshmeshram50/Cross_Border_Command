/**
 * Sales Meeting Planner (/sales/todo): virtual and physical meetings in a list or a calendar,
 * filtered by status and search, with add / edit / view / complete / postpone / cancel.
 *
 * The API returns the user's whole meeting set in one call, so the tabs, status counts, search
 * and paging all run in memory, and a save patches the one changed row instead of refetching.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterSubTabs, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon, TableFooter,
  MkSr, MkCode, MkDash, MkEntity, MkLine, MkStack, MkTwoLine,
  type MasterColumn,
} from '../../../components/master-kit';
import { Shimmer, ShimmerTable } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { meetingsApi } from './salesTodoApi';
import { MeetingActions, MeetingPopupShimmer, OverdueTag, StatusPill, loadMeetingOptions, platformIcon, typeIcon, type MeetingHandlers } from './meeting-planner/MeetingBits';
import {
  dmy, initials, isFinal, slot, toMeeting,
  type Meeting, type MeetingMode, type StatusFilter,
} from './meeting-planner/meetingModel';

/* Popups and the calendar load on first use, so the list paints with the smallest bundle. */
const MeetingFormPopup = lazy(() => import('./meeting-planner/MeetingFormPopup'));
const MeetingViewPopup = lazy(() => import('./meeting-planner/MeetingViewPopup'));
const MeetingCalendar = lazy(() => import('./meeting-planner/MeetingCalendar'));
const ActionPopups = () => import('./meeting-planner/MeetingActionPopups');
const CompletePopup = lazy(() => ActionPopups().then(x => ({ default: x.CompletePopup })));
const PostponePopup = lazy(() => ActionPopups().then(x => ({ default: x.PostponePopup })));
const CancelPopup = lazy(() => ActionPopups().then(x => ({ default: x.CancelPopup })));

type Dialog =
  | { kind: 'add'; preset?: MeetingMode; date?: string }
  | { kind: 'edit' | 'view' | 'done' | 'cancel'; m: Meeting }
  | { kind: 'post'; m: Meeting; toDate?: string };

/** How long the table shimmer shows on a tab / filter swap. */
const SHIMMER_HOLD_MS = 300;

const SUBS: { key: StatusFilter; label: (virt: boolean) => string; icon: () => ReactNode }[] = [
  { key: 'all', label: v => (v ? 'All Virtual Meetings' : 'All Physical Meetings'), icon: () => null },
  { key: 'Completed', label: () => 'Completed Meetings', icon: () => MasterIcon.check(12, 2.6) },
  { key: 'Pending', label: () => 'Pending Meetings', icon: () => MasterIcon.clock(12) },
  { key: 'Postponed', label: () => 'Postponed Meetings', icon: () => MasterIcon.revert(12) },
  { key: 'Cancelled', label: () => 'Cancelled Meetings', icon: () => MasterIcon.xCircle(12) },
];

/** Text the search box matches against, built once per meeting. */
const haystack = (m: Meeting) =>
  [m.code, m.oppId, m.customerName, m.personName, m.email, m.phone, m.platform, m.link, m.venue, dmy(m.date), m.date, m.agenda, m.status].join(' ').toLowerCase();

const newestFirst = (a: Meeting, b: Meeting) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id - a.id;

export default function SalesTodo() {
  const toast = useToast();
  const { user } = useAuth();

  /* Same permission model the page has always used (Sales Matrix → To-Do). */
  const isSuperAdmin = user?.user_type === 'super_admin';
  const perm = user?.permissions?.['sales.todo'];
  const isRolloutUser = user?.user_type === 'branch_user' || user?.user_type === 'employee';
  const canView = isSuperAdmin || isRolloutUser || perm?.can_view !== false;
  const canAdd = isSuperAdmin || isRolloutUser || !!perm?.can_add;
  const canEdit = isSuperAdmin || isRolloutUser || !!perm?.can_edit;
  const scope: 'mine' | 'all' = isSuperAdmin || user?.user_type === 'client_admin' || user?.user_type === 'client_user' ? 'all' : 'mine';

  const [rows, setRows] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState<MeetingMode>('virtual');
  const [sub, setSub] = useState<StatusFilter>('all');
  const [view, setView] = useState<'list' | 'cal'>('list');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rpp, setRpp] = useState(10);
  const [dlg, setDlg] = useState<Dialog | null>(null);

  const reqRef = useRef(0);
  const load = useCallback(() => {
    if (!canView) return;
    const token = ++reqRef.current;
    setLoading(true); setFailed(false);
    meetingsApi.list({ scope })
      .then(list => { if (token === reqRef.current) setRows(list.map(toMeeting).sort(newestFirst)); })
      .catch(e => {
        if (token !== reqRef.current) return;
        setFailed(true);
        toast.error('Could not load meetings', e?.response?.data?.message || e?.message || 'Please try again.');
      })
      .finally(() => { if (token === reqRef.current) setLoading(false); });
  }, [canView, scope, toast]);
  useEffect(() => { load(); }, [load]);
  /* The dropdown lists, fetched alongside the meetings so the popups open with them ready. */
  useEffect(() => { if (canView) loadMeetingOptions().catch(() => {}); }, [canView]);

  /* ?add=1 (header quick action "Add Meeting") opens the add flow once. */
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (params.get('add') !== '1') return;
    if (canAdd) setDlg({ kind: 'add' });
    const next = new URLSearchParams(params); next.delete('add'); next.delete('tab');
    setParams(next, { replace: true });
  }, [params, setParams, canAdd]);

  /* ── Derived lists ── */
  const hay = useMemo(() => new Map(rows.map(m => [m.id, haystack(m)])), [rows]);
  const modeCount = useMemo(() => {
    let v = 0; for (const m of rows) if (m.mode === 'virtual') v++;
    return { virtual: v, physical: rows.length - v };
  }, [rows]);
  const modeRows = useMemo(() => rows.filter(m => m.mode === mode), [rows, mode]);
  const searched = useMemo(() => {
    const q = search.toLowerCase();
    return q ? modeRows.filter(m => hay.get(m.id)!.includes(q)) : modeRows;
  }, [modeRows, search, hay]);
  const subCount = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: modeRows.length, Pending: 0, Completed: 0, Postponed: 0, Cancelled: 0 };
    for (const m of modeRows) c[m.status]++;
    return c;
  }, [modeRows]);
  const listed = useMemo(() => (sub === 'all' ? searched : searched.filter(m => m.status === sub)), [searched, sub]);
  const pages = Math.max(1, Math.ceil(listed.length / rpp));
  const curPage = Math.min(page, pages);
  const start = (curPage - 1) * rpp;
  const pageRows = useMemo(() => listed.slice(start, start + rpp), [listed, start, rpp]);

  /* ── Changes ── */
  const upsert = useCallback((m: Meeting) => {
    setRows(prev => {
      const i = prev.findIndex(x => x.id === m.id);
      if (i < 0) return [m, ...prev];
      const next = prev.slice(); next[i] = m; return next;
    });
  }, []);
  const onSaved = (m: Meeting, created: boolean) => {
    upsert(m); setDlg(null);
    if (created) { setMode(m.mode); setSub('all'); setPage(1); }
  };
  const onActed = (m: Meeting) => { upsert(m); setDlg(null); };

  const h: MeetingHandlers & { onAdd: (date: string) => void } = useMemo(() => ({
    onView: m => setDlg({ kind: 'view', m }),
    onEdit: m => { if (!isFinal(m)) setDlg({ kind: 'edit', m }); },
    onDone: m => { if (!isFinal(m)) setDlg({ kind: 'done', m }); },
    onPost: (m, toDate) => { if (!isFinal(m)) setDlg({ kind: 'post', m, toDate }); },
    onCancel: m => { if (!isFinal(m)) setDlg({ kind: 'cancel', m }); },
    onAdd: date => setDlg({ kind: 'add', preset: mode, date }),
  }), [mode]);

  /* Tab / status filter swap: the list shows the table shimmer briefly, like the Vendors list (list view only,
     so the calendar keeps its month and selected day). */
  const [swapping, setSwapping] = useState(false);
  const swapTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(swapTimer.current), []);
  const swap = () => {
    if (view !== 'list') return;
    setSwapping(true);
    window.clearTimeout(swapTimer.current);
    swapTimer.current = window.setTimeout(() => setSwapping(false), SHIMMER_HOLD_MS);
  };
  const changeMode = (k: MeetingMode) => { if (k !== mode) swap(); setMode(k); setSub('all'); setPage(1); };
  const changeSub = (k: StatusFilter) => { if (k !== sub) swap(); setSub(k); setPage(1); };
  const virt = mode === 'virtual';
  const unit = virt ? 'virtual' : 'physical';

  /* ── Columns ── */
  const columns = useMemo<MasterColumn<Meeting>[]>(() => [
    { key: 'sr', label: 'Sr. No', width: 64, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Meeting Code', width: 116, render: r => <MkCode code={r.code} date={dmy(r.createdAt)} dateTitle="Created on" /> },
    { key: 'opp', label: 'Opportunity ID', width: 124, render: r => (r.oppId ? <MkCode code={r.oppId} /> : <MkDash />) },
    {
      key: 'person', label: 'Person Name (Meeting With)', width: 210, align: 'left',
      render: r => <MkEntity icon={initials(r.personName)} title={r.personName} fit />,
    },
    {
      key: 'contact', label: 'Contact Details', width: 220, align: 'left',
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
      key: 'platform', label: virt ? 'Platform' : 'Meeting Type / Format', width: virt ? 170 : 200, align: 'left',
      render: r => {
        const [ico, tone] = virt ? platformIcon(r.platform) : [typeIcon(r.platform), 'ty'];
        return <span className={`mk-mt-plt mk-mt-plt--${tone}`}><span className="mk-mt-plt__ico">{ico}</span><b title={r.platform}>{r.platform || '-'}</b></span>;
      },
    },
    {
      key: 'where', label: virt ? 'Meeting Link' : 'Place / Venue', width: 220, grow: true, align: 'left',
      render: r => (virt
        ? (r.link
          ? <a className={`mk-mt-lnk${isFinal(r) ? ' is-off' : ''}`} href={r.link} target="_blank" rel="noopener noreferrer" title={r.link} onClick={e => e.stopPropagation()}>
              {MasterIcon.external(11)}<span>{r.link.replace(/^https?:\/\//, '')}</span>
            </a>
          : <MkDash />)
        : <span className="mk-mt-ven" title={r.venue}>{r.venue || '-'}</span>),
    },
    {
      key: 'when', label: 'Meeting Date & Time', width: 156,
      render: r => (
        <span className="mk-mt-when">
          <MkTwoLine title={dmy(r.date)} sub={slot(r)} />
          <OverdueTag m={r} />
        </span>
      ),
    },
    {
      key: 'status', label: 'Meeting Status', width: 132,
      render: r => {
        const n = r.notes, last = n.postponed?.[n.postponed.length - 1];
        const title = r.status === 'Postponed' && last ? `${last.reason}${last.note ? ` — ${last.note}` : ''}`
          : r.status === 'Cancelled' && n.cancelReason ? `${n.cancelReason}${n.cancelNote ? ` — ${n.cancelNote}` : ''}` : undefined;
        return <StatusPill m={r} title={title} />;
      },
    },
    { key: 'act', label: 'Action', width: 248, render: r => <MeetingActions m={r} canEdit={canEdit} h={h} /> },
  ], [virt, start, canEdit, h]);


  if (!canView) {
    return (
      <MasterPage className="mk-mt-page">
        <MasterPanel>
          <MasterListEmpty icon={MasterIcon.lock(null)} title="No access">
            You don't have permission to view the Sales Meeting Planner. Ask your branch admin to grant <b>can_view</b> on Sales Matrix → To-Do.
          </MasterListEmpty>
        </MasterPanel>
      </MasterPage>
    );
  }

  const subLabel = sub === 'all' ? '' : `${sub.toLowerCase()} `;

  return (
    <MasterPage className="mk-mt-page">
      <MasterHeader
        icon={MasterIcon.calendarCheck(17, 2.2)}
        title="Sales Meeting Planner"
        subtitle="Schedule and track virtual and in-person meetings."
        actions={canAdd ? <MasterHeaderButton onClick={() => setDlg({ kind: 'add' })}>{MasterIcon.calendarPlus(14, 2.4)}Add Meeting</MasterHeaderButton> : undefined}
      />

      <MasterPanel className="mk-mt-panel">
        <MasterToolbar tabs={
          <MasterTabs<MeetingMode> ariaLabel="Meeting mode" value={mode} onChange={changeMode} tabs={[
            { key: 'virtual', label: 'Virtual Meetings', icon: MasterIcon.video(15, 2.1), count: loading ? null : modeCount.virtual },
            { key: 'physical', label: 'Physical Meetings', icon: MasterIcon.mapPin(15, 2.1), count: loading ? null : modeCount.physical },
          ]} />
        }>
          <MasterSearch name="meeting-planner-search" value={search} onSearch={v => { setSearch(v); setPage(1); }}
            placeholder={`Search ${unit} meetings by code, opportunity, person, ${virt ? 'platform' : 'venue'} or date...`} />
          <div className="mk-viewsw" role="tablist" aria-label="View">
            <button type="button" role="tab" aria-selected={view === 'list'} className={`mk-viewsw__b${view === 'list' ? ' is-on' : ''}`} title="List view" aria-label="List view" onClick={() => setView('list')}>{MasterIcon.list(16)}</button>
            <button type="button" role="tab" aria-selected={view === 'cal'} className={`mk-viewsw__b${view === 'cal' ? ' is-on' : ''}`} title="Calendar view" aria-label="Calendar view" onClick={() => setView('cal')}>{MasterIcon.calendar(16)}</button>
          </div>
        </MasterToolbar>

        <MasterSubTabs<StatusFilter> list ariaLabel="Meeting status" value={sub} onChange={changeSub}
          tabs={SUBS.map(s => ({
            key: s.key, label: s.label(virt), count: loading ? undefined : subCount[s.key],
            icon: s.key === 'all' ? (virt ? MasterIcon.video(12) : MasterIcon.mapPin(12)) : s.icon(),
          }))} />

        <MasterScrollArea>
          {loading || (swapping && view === 'list') ? (
            view === 'cal' ? <CalendarShimmer /> : (
              /* As the Customers list: ShimmerTable, one bar per column; at least 10 rows, up to the page size. */
              <ShimmerTable rows={Math.max(10, Math.min(rpp, listed.length || rpp))} cols={columns.length} />
            )
          ) : failed ? (
            <MasterListEmpty icon={MasterIcon.calendar(null)} title="Meetings could not be loaded">
              Check your connection and <MasterListEmptyAction onClick={load}>try again</MasterListEmptyAction>.
            </MasterListEmpty>
          ) : view === 'cal' ? (
            <Suspense fallback={<CalendarShimmer />}>
              <MeetingCalendar rows={searched} mode={mode} sub={sub} onSub={changeSub} canAdd={canAdd} canEdit={canEdit} {...h} />
            </Suspense>
          ) : listed.length === 0 ? (
            <MasterListEmpty icon={virt ? MasterIcon.video(null) : MasterIcon.mapPin(null)} title={search ? `No ${subLabel}${unit} meetings match “${search}”` : `No ${subLabel}${unit} meetings yet`}>
              {search
                ? 'Try a different code, person, date or ' + (virt ? 'platform.' : 'venue.')
                : `${virt ? 'Schedule an online meeting (Google Meet, Teams, Zoom) with a customer' : 'Schedule an in-person meeting or site visit with a customer'} — it will appear here in the list.`}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={pageRows} rowKey={r => r.id} className="mk-mt-tbl"
              rowClassName={r => (isFinal(r) ? 'is-fin' : undefined)} onRowClick={h.onView} empty="" />
          )}
        </MasterScrollArea>

        {view === 'list' && !failed && (
          <TableFooter unit={listed.length === 1 ? 'meeting' : 'meetings'} total={listed.length} page={curPage} pageSize={rpp}
            onPage={setPage} onPageSize={n => { setRpp(n); setPage(1); }} pageSizeOptions={[10, 25, 50]} loading={loading && rows.length === 0} />
        )}
      </MasterPanel>

      {/* Until a popup's code has loaded (first open), its skeleton shows in the same frame, like the Customers form. */}
      <Suspense fallback={dlg ? <MeetingPopupShimmer kind={dlg.kind} m={'m' in dlg ? dlg.m : undefined} onClose={() => setDlg(null)} /> : null}>
        {dlg?.kind === 'add' && (
          <MeetingFormPopup preset={dlg.preset} preDate={dlg.date} onClose={() => setDlg(null)} onSaved={onSaved} />
        )}
        {dlg?.kind === 'edit' && (
          <MeetingFormPopup editing={dlg.m} onClose={() => setDlg(null)} onSaved={onSaved} />
        )}
        {dlg?.kind === 'view' && (
          <MeetingViewPopup m={dlg.m} canEdit={canEdit} onClose={() => setDlg(null)} onEdit={() => setDlg({ kind: 'edit', m: dlg.m })} />
        )}
        {dlg?.kind === 'done' && <CompletePopup m={dlg.m} onClose={() => setDlg(null)} onDone={onActed} />}
        {dlg?.kind === 'post' && <PostponePopup m={dlg.m} toDate={dlg.toDate} onClose={() => setDlg(null)} onDone={onActed} />}
        {dlg?.kind === 'cancel' && <CancelPopup m={dlg.m} onClose={() => setDlg(null)} onDone={onActed} />}
      </Suspense>
    </MasterPage>
  );
}


/* ── Loading skeleton for the calendar view (project Shimmer) ── */
/** Month grid + side panel skeleton: while meetings load in calendar view and while the calendar code downloads. */
function CalendarShimmer() {
  return (
    <div className="mk-cal-shim" aria-busy="true" aria-label="Loading calendar">
      <div className="mk-cal-shim__main">
        <div className="mk-cal-shim__bar">
          <Shimmer width={44} height={44} radius={13} />
          <div className="mk-cal-shim__ttl"><Shimmer width={150} height={16} /><Shimmer width={110} height={9} /></div>
          <Shimmer width={150} height={40} radius={12} />
          <div className="mk-cal-shim__chips">{[56, 76, 90, 90, 84, 78].map((w, i) => <Shimmer key={i} width={w} height={24} radius={999} />)}</div>
        </div>
        <div className="mk-cal-shim__grid">{Array.from({ length: 35 }, (_, i) => <Shimmer key={i} height="100%" radius={14} />)}</div>
      </div>
      <div className="mk-cal-shim__side">
        <Shimmer height={150} radius={18} />
        {[0, 1, 2].map(i => <Shimmer key={i} height={112} radius={14} />)}
        <Shimmer height={42} radius={13} />
      </div>
    </div>
  );
}
