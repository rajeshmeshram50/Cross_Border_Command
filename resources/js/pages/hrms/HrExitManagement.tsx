import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardBody, Col, Row, Modal, ModalBody, Input } from 'reactstrap';
import { MasterSelect, MasterDatePicker, MasterFormStyles } from '../master/masterFormKit';
import api, { recallPage, rememberPage, pageEpoch } from '../../api';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import { useModulePermission } from '../../hooks/useModulePermission';
import { AncillaryRolesChip } from '../../components/AncillaryRolesChip';
import { Shimmer, ShimmerTableRows } from '../../components/ui/Shimmer';
import AnimatedNumber from '../../components/ui/AnimatedNumber';
import DataTable, { ChipCell, TruncCell, type DataTableColumn } from '../../components/ui/DataTable';
import { ciSort } from '../../utils/tableSort';
import Tooltip from '../../components/ui/Tooltip';
import EvidenceVaultModal from '../../components/EvidenceVaultModal';
import DocGenerateModal from './doc-templates/DocGenerateModal';
import ReportingManagerDependencyModal from './exit/ReportingManagerDependencyModal';
import FullPageLoader from '../../components/ui/FullPageLoader';
import { isOnProbation, probationEndLabel, isEarlyResignation, tenureDays, EARLY_EXIT_DAYS } from '../../utils/probation';

import { resolveFileUrl } from '../../utils/resolveFileUrl';
import '../../../css/recruitment.css';
import { downloadFile, saveBlob } from '../../utils/downloadFile';

/* Every exit save here awaits the PUT and reads nothing from its reply, while
   the server spent two extra reads building the full record for it. This asks
   for the acknowledgement alone; an older server ignores the flag and answers
   as before. */
const EXIT_SAVE_LITE = { params: { lite: 1 } } as const;

/* The save that starts an exit (Continue in the type picker) asks for the
   exit record in its reply (&with=exit): the same answer the wizard's first
   read (GET .../exit/overview?only=exit) gives once the save is in. It is
   handed to the wizard here, once, for that employee, for a few seconds; the
   wizard then opens without a second round trip. A server that does not send
   it leaves nothing here, and the wizard reads the record itself as before. */
let seededExitCore: { id: number; at: number; data: any } | null = null;
function takeSeededExitCore(empId: number): any | null {
  const s = seededExitCore;
  seededExitCore = null;
  return s && s.id === empId && Date.now() - s.at < 10_000 ? s.data : null;
}

/** A blob-typed request gets its JSON error as a Blob, so a 422 must be read
 *  back before `custom_fields` can be seen. Null = not that refusal. */
async function blobCustomFields(err: any): Promise<string[] | null> {
  const body = err?.response?.data;
  try {
    const json = body instanceof Blob ? JSON.parse(await body.text()) : body;
    const fields = json?.custom_fields;
    return Array.isArray(fields) && fields.length ? fields.map(String) : null;
  } catch { return null; }
}

/* A blob-typed response hides its JSON error message — read it back out. */
async function blobMessage(err: any): Promise<string | null> {
  const body = err?.response?.data;
  try {
    const json = body instanceof Blob ? JSON.parse(await body.text()) : body;
    return typeof json?.message === 'string' ? json.message : null;
  } catch { return null; }
}

type ExitStatus = 'Active' | 'Exit In Progress' | 'Exited' | 'Missing Details';
type DesigLevel = 'all' | 'hod' | 'lead' | 'exec' | 'employee' | 'intern';
type EmpType    = 'all' | 'it' | 'nonit';
type RoleOwner  = 'hr' | 'it' | 'fin' | 'mgr';

interface AssetMini {
  id: number;
  asset_name: string;
  code: string | null;
  asset_number: string | null;
}

interface EmployeeRow {
  id: number;
  empId: string;
  name: string;
  initials: string;
  accent: string;
  photoUrl?: string | null;
  department: string;
  designation: string;
  primaryRole: string;
  ancillaryRole: string;
  ancillaryRoles?: string[];
  managerName: string;
  managerInitials: string;
  managerAccent: string;
  exitReadiness: number;
  status: ExitStatus;
  disabled: boolean;
  exitInitiated: boolean;
  exitType: string;
  noticeStartIso: string;
  lastWorkingIso: string;
  blacklisted?: boolean;
  noticePeriodDays: number | null;
  noticePeriodLabel: string;
  monthlySalary: number | null;
  probationEndIso: string | null;
  dateOfJoiningIso: string | null;
  laptopAsset:  AssetMini | null;
  mobileAsset:  AssetMini | null;
  otherAssets:  AssetMini[];
}

interface ChecklistItem {
  name: string;
  sub: string;
  owner: RoleOwner;
  desig: DesigLevel[] | 'all';
  type: EmpType;
  tag?: string;
}

interface ChecklistStage {
  num: number;
  title: string;
  items: ChecklistItem[];
}

/** Rows-per-page this viewport settled on, remembered per browser. */
const PER_PAGE_KEY = 'cbc.hr.exit.perPage';

export default function HrExitManagement() {
  const toast = useToast();
  const { user } = useAuth();
  const selfEmployeeId = user?.employee_id ?? null;
  const selfEmployeeCode = (user?.employee_code ?? '').trim().toLowerCase();
  const isSelf = useCallback((e: EmployeeRow) => (
    (selfEmployeeId != null && Number(e.id) === Number(selfEmployeeId))
    || (!!selfEmployeeCode && e.empId.trim().toLowerCase() === selfEmployeeCode)
  ), [selfEmployeeId, selfEmployeeCode]);
 
  const perm = useModulePermission('hr.exit', 'exit records');

  const SELF_EXIT_MSG = 'You cannot run your own exit process. Ask another user with Exit Management access to process your exit.';
  const denySelfExit = useCallback(() => {
    toast.warning('Self exit not allowed', SELF_EXIT_MSG);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast]);
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [tab, setTab]             = useState<'active' | 'in-progress' | 'exited'>('active');
  const [search, setSearch]       = useState('');

  /* Paging, tabs and search are the SERVER's job now. The page used to fetch
     every employee and sort them into tabs in the browser, which meant
     serialising the whole roster on each load — measured at ~320 ms for 326
     rows, and it grew with the tenant. The server derives the same statuses in
     SQL (EmployeeController::sqlExited & friends) and answers one page. */
  const [page, setPage]       = useState(0);
  const [total, setTotal]     = useState(0);
  /* ROWS PER PAGE — why the STARTING value matters.
     <DataTable autoFitRows> measures the viewport only after `loading` drops,
     i.e. after the first fetch has already gone out, so that request always
     uses whatever we start with. If the measurement then disagrees it reports a
     new size and we fetch again — which is why the network tab showed
     per_page=25 followed by per_page=2 for a single screen.
     Starting at 10, the same value minAutoRows floors the fit to, means the
     measurement usually agrees: setPerPage() is handed the number it already
     holds, React bails out, and no second request happens. Zoom out far enough
     to fit more rows and it does correct itself once, which is the point.
     Remembered per browser so the next visit opens at the settled size. */
  const [perPage, setPerPage] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(PER_PAGE_KEY));
      return Number.isFinite(saved) && saved >= 1 && saved <= 200 ? saved : 10;
    } catch {
      return 10;   // private mode / storage disabled
    }
  });
  useEffect(() => {
    try { localStorage.setItem(PER_PAGE_KEY, String(perPage)); } catch { /* private mode */ }
  }, [perPage]);

  /* Typing is not a request. Without this every letter fires a page-1 fetch and
     the answers arrive out of order — the response for "nai" landing after the
     response for "nair". The wait is 200 ms, not 350: the search request is
     about 0.5 s on the server, so a shorter pause gets results on screen
     sooner; an answer for an older search is still dropped (listReqRef). */
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 200);
    return () => clearTimeout(t);
  }, [search]);

  /* Any change to what is being asked for goes back to page one. Staying on
     page 4 while narrowing to three results shows an empty table under a pager
     insisting there are four pages. */
  useEffect(() => { setPage(0); }, [debouncedSearch, tab]);

  /* KPI tiles + tab badges. Separate from the list because they describe the
     whole roster, not the page — counting the 25 rows on screen would report
     "Total Employees 25" on a tenant of 500. */
  const [counts, setCounts] = useState({ total: 0, active: 0, inProgress: 0, exited: 0, blacklisted: 0 });
  /* The tiles shimmer on their OWN request, not the table's. They come from
     /employees/exit-stats now, which lands independently of the list — tying
     the shimmer to the list meant the cards showed a real-looking 0 until the
     counts arrived, and then jumped. */
  const [countsLoading, setCountsLoading] = useState(true);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [processing, setProcessing] = useState<EmployeeRow | null>(null);
  /* "Initiate Exit" opens the exit-TYPE picker first — the wizard is only
     mounted once a type is chosen, since the type decides its stage list.
     `initiating` holds the employee while that question is on screen. */
  const [initiating, setInitiating] = useState<EmployeeRow | null>(null);
  const [initiatingBusy, setInitiatingBusy] = useState(false);
  /* Rehire — bringing an exited (standard-resignation) employee back. */
  const [rehiring, setRehiring] = useState<EmployeeRow | null>(null);
  const [vault, setVault] = useState<EmployeeRow | null>(null);

  /* Guards against an older response overwriting a newer one.
     Closing the wizard fires this twice in a row — completeExit() calls
     onCompleted() and then onClose(), and both reload — so two GETs are in
     flight at once. Whichever RESOLVES last wins, and that is not necessarily
     the one issued last: if the earlier request (sent before the exit was
     committed) lands second, its stale rows overwrite the fresh ones and the
     table shows the state from before the exit. Only the latest request is
     allowed to write. */
  const listReqRef = useRef(0);
  const countsReqRef = useRef(0);
  const loadCountsRef = useRef<() => void>(() => {});
  const loadEmployees = useCallback((silent = false, withTiles = false) => {
    const token = ++listReqRef.current;
    /* The tiles ride along with the rows when both are due (page open, a new
       search, a reload after an exit action): one request instead of two sent
       at the same moment, the second of which needed a connection of its own.
       They have their own token, because a tab switch may supersede this list
       request while its tiles are still the ones wanted. */
    const tilesToken = withTiles ? ++countsReqRef.current : 0;
    const applyTiles = (t: any) => setCounts({
      total:      Number(t.total ?? 0),
      active:     Number(t.active ?? 0),
      inProgress: Number(t.inProgress ?? 0),
      exited:     Number(t.exited ?? 0),
      blacklisted: Number(t.blacklisted ?? 0),
    });
    const applyList = (body: any) => {
      const list = Array.isArray(body.data) ? body.data : (Array.isArray(body) ? body : []);
      setEmployees(list.map(apiToExitRow));
      setTotal(Number(body.total ?? list.length) || 0);
    };
    /* Page memory (api.ts): the same page, tab and search answered under a
       minute ago is shown at once, and the request below still refreshes it. */
    const listKey  = 'exit:list:' + JSON.stringify([page, perPage, tab, debouncedSearch]);
    const tilesKey = 'exit:tiles:' + debouncedSearch;
    const seenList  = recallPage<any>(listKey);
    const seenTiles = withTiles ? recallPage<any>(tilesKey) : undefined;
    if (seenTiles) applyTiles(seenTiles);
    if (seenList) applyList(seenList);
    const sentAt = pageEpoch();
    if (withTiles && !seenTiles) setCountsLoading(true);
    /* Every fetch, not just the first. Paging and searching were instant while
       they happened in the browser, so the table never needed to say it was
       working; now they are requests, and without this the old rows sit there
       looking like the click did nothing. */
    if (seenList) setListLoading(false);
    else if (!silent) setListLoading(true);
    /* view=exit — the module's slice of /employees. Unnamed, this endpoint
       answers with the profile payload: the client, the branch and its shifts,
       the login user, the legal entity, six country/state pairs and the whole
       banking block, none of which this page renders. The two row filters this
       used to apply in the browser (fully onboarded; disabled-without-an-exit
       dropped) are now applyExitVisibility() on the server, which has to be
       exact rather than a superset — a page of 25 that the browser then
       filtered would render 23. */
    api.get('/employees', {
      params: {
        view: 'exit',
        page: page + 1,              // the API counts from 1, DataTable from 0
        per_page: perPage,
        exit_status: tab,
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
        ...(withTiles ? { with_exit_stats: 1 } : {}),
      },
    })
      .then(({ data }) => {
        if (withTiles) {
          const t: any = (data as any)?.exit_stats;
          if (t) rememberPage(tilesKey, t, sentAt);
          if (t && tilesToken === countsReqRef.current) {
            applyTiles(t);
            setCountsLoading(false);
          } else if (!t && tilesToken === countsReqRef.current) {
            loadCountsRef.current();      // a server without the combined reply: ask as before
          }
        }
        // `?? data` keeps this working if the envelope ever goes away — the
        // endpoint only paginates for callers that ask.
        const body: any = data ?? {};
        rememberPage(listKey, body, sentAt);
        if (token !== listReqRef.current) return;
        applyList(body);
      })
      .catch(() => {
        if (withTiles && tilesToken === countsReqRef.current) loadCountsRef.current();
        if (token === listReqRef.current) { setEmployees([]); setTotal(0); }
      })
      .finally(() => { if (token === listReqRef.current) setListLoading(false); });
  }, [page, perPage, tab, debouncedSearch]);
  /* Tiles follow the search, not the tab or the page: they are asked for with
     the rows only when the search they were last loaded for has changed. */
  const tilesSearchRef = useRef<string | null>(null);
  useEffect(() => {
    const due = tilesSearchRef.current !== debouncedSearch;
    tilesSearchRef.current = debouncedSearch;
    loadEmployees(false, due);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadEmployees]);

  /* Counts follow the search but NOT the tab — these tiles are the breakdown
     the tabs are cut from, and filtering them by tab would leave the current
     tab holding the total while every other tile read 0. */
  const loadCounts = useCallback(() => {
    const token = ++countsReqRef.current;
    setCountsLoading(true);
    api.get('/employees/exit-stats', {
      params: debouncedSearch ? { search: debouncedSearch } : undefined,
    })
      .then(({ data }) => {
        if (token !== countsReqRef.current) return;
        setCounts({
          total:      Number(data?.total ?? 0),
          active:     Number(data?.active ?? 0),
          inProgress: Number(data?.inProgress ?? 0),
          exited:     Number(data?.exited ?? 0),
          blacklisted: Number(data?.blacklisted ?? 0),
        });
      })
      .catch(() => { /* tiles keep their last good values */ })
      .finally(() => { if (token === countsReqRef.current) setCountsLoading(false); });
  }, [debouncedSearch]);
  // Kept as the fallback for a server that does not send the tiles with the rows.
  useEffect(() => { loadCountsRef.current = loadCounts; }, [loadCounts]);

  /* Processing an exit moves the row to another tab, so the rows AND every
     tile are stale together. Counts are not refreshed on plain paging — the
     roster doesn't change because you turned a page — so they are refetched
     here rather than inside loadEmployees. */
  const reload = useCallback(() => { loadEmployees(true, true); }, [loadEmployees]);


  /* `employees` IS the current page: the server has already applied the tab
     (applyExitStatusFilter) and the search (applySearch), so there is nothing
     left to filter here. Re-filtering in the browser would only be able to
     remove rows from a page of 25, leaving the pager and the tab badge
     describing a row count the table no longer shows. */
  const filtered = employees;

  /* Employee names clip to a hard character count rather than to whatever the
     column happens to be — the full name is always one hover away, and a fixed
     cap is what lets the column itself be narrow enough to keep the Active tab
     free of a horizontal scrollbar. */
  const NAME_MAX_CHARS = 28;

  /* Per-tab column widths.
     The Active tab shows neither Exit Type nor the Exited row's two-button
     action group, so the widths tuned for those tabs left it ~300px wider than
     it needed to be and it scrolled sideways for no reason. `w()` picks the
     tighter number when the Active tab is showing. Whatever these sum to has
     to match the `minWidth` passed to <DataTable> below — see WIDTH_SUM. */
  const isActiveTab = tab === 'active';
  const w = (wide: number, active: number) => (isActiveTab ? active : wide);

  /* Columns for the shared <DataTable>. */
  const columns = useMemo<DataTableColumn<EmployeeRow>[]>(() => [
    {
      header: 'Employee',
      accessorKey: 'name',
      sortingFn: ciSort,
      // wrap: the exit-state caption sits on a second line under the name.
      /* PIXEL widths, not percentages.
         Percentages are a share of the table's width, so on any container
         narrower than the content every column shrank together and the whole
         table truncated at once — worse, they summed to 110%, so `table-layout:
         fixed` scaled each one down even further. Fixed px gives every column a
         guaranteed size; when the viewport can't fit the total, .dt-scroll
         scrolls horizontally instead of crushing the columns. Their sum is
         mirrored in `minWidth` on the DataTable below — keep the two in step
         when adding or resizing a column. */
      meta: { width: w(260, 210), wrap: true },
      cell: info => {
        const e = info.row.original;
        const isScheduled = e.status === 'Active' && e.exitInitiated;
        const nameCapped = e.name.length > NAME_MAX_CHARS;
        const nameShown  = nameCapped ? `${e.name.slice(0, NAME_MAX_CHARS)}…` : e.name;
        const noticeFromLabel = e.noticeStartIso
          ? new Date(e.noticeStartIso + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
          : '';
        /* Avatar removed — same as the employee and onboarding lists. It said
           nothing the name beside it didn't, and this column is hard-capped at
           NAME_MAX_CHARS precisely because the room is tight. */
        return (
          <div className="d-flex align-items-center gap-2">
            <div className="d-flex flex-column" style={{ lineHeight: 1.15, minWidth: 0 }}>
              {/* Capped at NAME_MAX_CHARS with the full name on hover. A hard
                  cap, not just CSS ellipsis: the column has to stay narrow for
                  the table to fit without scrolling, and `text-truncate` alone
                  would still let a long name demand the room first. */}
              <Tooltip label={e.name} maxWidth={360}>
                <span className="fw-bold fs-13 text-truncate">{nameShown}</span>
              </Tooltip>
              <span className="text-muted text-truncate" style={{ fontSize: 10.5, fontWeight: 500 }}>
                {isScheduled ? (noticeFromLabel ? `Exit scheduled · notice ${noticeFromLabel}` : 'Exit scheduled')
                  : e.status === 'Active' ? 'Active'
                    : e.status === 'Exit In Progress' ? (
                      <>
                        In Progress
                        {/* A termination is blacklisted the moment its type is
                            saved, long before the case closes, so the mark has
                            to be visible here too — otherwise the Blacklisted
                            tile counts someone no row on any tab admits to.
                            Only the 'Yes' is shown: mid-exit the question is
                            usually still unanswered (NULL), and printing "Not
                            Blacklisted" would advertise a clearance nobody has
                            given yet. */}
                        {e.blacklisted && (
                          <span style={{ display: 'inline-block', marginLeft: 8 }}>
                            <span className="exit-bl-pill exit-bl-pill--on">Blacklisted</span>
                          </span>
                        )}
                      </>
                    )
                    : e.status === 'Exited' ? (
                      <>
                        Exited
                        <span style={{ display: 'inline-block', marginLeft: 8 }}>
                          {/* Same reason as the Exit Type pill: inline colours
                              could not be themed, so this badge stayed light on
                              the dark roster. (#131) */}
                          <span className={`exit-bl-pill exit-bl-pill--${e.blacklisted ? 'on' : 'off'}`}>
                            {e.blacklisted ? 'Blacklisted' : 'Not Blacklisted'}
                          </span>
                        </span>
                      </>
                    ) : 'Action Needed'}
                {/* Disabled mid-exit: the row legitimately sits here AND in
                    Employees > Disabled, so say so — otherwise "In Progress"
                    with a dead login reads as a bug. */}
                {e.disabled && e.status !== 'Exited' && (
                  <span style={{ color: '#b45309', fontWeight: 600 }}> · Disabled</span>
                )}
              </span>
            </div>
          </div>
        );
      },
    },
    {
      header: 'Emp ID',
      accessorKey: 'empId',
      /* `wrap` for the same reason as Status: the cell renders a PILL, which is
         an inline-block wider than its text, so the table's default
         `text-overflow: ellipsis` painted a "…" just past the pill's edge.
         Every column whose cell is a pill/badge needs this opt-out. */
      /* Centred, like every pill/chip column across the HR lists — a badge is a
         fixed shape, so left-aligning it leaves a ragged right-hand gap. */
      meta: { width: w(130, 108), wrap: true, align: 'center' },
      cell: info => <span className="rec-id-pill">{String(info.getValue() ?? '')}</span>,
    },
    { header: 'Department',  accessorKey: 'department',  sortingFn: ciSort, meta: { width: w(140, 118), align: 'center' },  cell: info => <TruncCell value={info.getValue() as string} caseSensitive /> },
    { header: 'Designation', accessorKey: 'designation', sortingFn: ciSort, meta: { width: w(150, 124), align: 'center' }, cell: info => <TruncCell value={info.getValue() as string} caseSensitive /> },
    {
      header: 'Primary Role',
      accessorKey: 'primaryRole',
      sortingFn: ciSort,
      meta: { width: w(140, 120), align: 'center' },
      /* Role names run long ("Software Developer", "Sales Intern") and the
         column is narrow — ChipCell ellipsises inside the pill and reveals
         the full name on hover, same contract as the Designation column. */
      cell: info => <ChipCell value={info.getValue() as string} className="exit-role-chip exit-role-chip--primary" />,
    },
    {
      header: 'Ancillary Role',
      id: 'ancillary',
      enableSorting: false,
      /* LEFT — variable chip count plus a "+N" counter, so the cell width
         changes row to row and centring made each row start at a different x. */
      meta: { width: w(150, 126) },
      cell: info => {
        const e = info.row.original;
        return (
          <AncillaryRolesChip
            names={(e.ancillaryRoles && e.ancillaryRoles.length > 0) ? e.ancillaryRoles : (e.ancillaryRole ? [e.ancillaryRole] : [])}
          />
        );
      },
    },
    {
      header: 'Rep. Manager',
      accessorKey: 'managerName',
      sortingFn: ciSort,
      meta: { width: w(170, 146) },
      cell: info => {
        const e = info.row.original;
        // Avatar removed here too — the name is the whole column.
        return (
          <Tooltip label={e.managerName} maxWidth={360}>
            <span className="fs-13 text-truncate d-block">{e.managerName}</span>
          </Tooltip>
        );
      },
    },
    /* Exit Type — only meaningful once an exit exists, so it's shown on the
       "Exit In Progress" and "Exited" tabs and omitted from Active Employees
       (where every cell would be a dash). */
    /* Annotated: the array inside this conditional is NOT reached by the
       useMemo's contextual type, so `align: 'center'` widened to `string` and
       failed to match DataTableAlign — and a single unassignable element made
       TypeScript give up contextually typing the WHOLE column list, surfacing
       the same complaint on three other columns that had been fine for months. */
    ...(tab === 'active' ? [] : ([{
      header: 'Exit Type',
      accessorKey: 'exitType',
      sortingFn: ciSort,
      meta: { width: 170, wrap: true, align: 'center' },
      cell: (info: any) => {
        const t = String(info.getValue() || '').trim();
        if (!t) return <span className="text-muted">—</span>;
        /* Tone by CLASS, not inline colours. (#131)
           These were three hardcoded pastel triplets, and an inline style
           outranks every stylesheet rule — including the dark-theme one — so
           the pill stayed a light sticker on the dark table while everything
           around it followed the theme. The palette (light + dark) now lives
           in recruitment.css next to the rest of .exit-page. */
        const tone = exitTypeToneKey(t);
        // The without-notice label is long — shorten it in the cell and keep
        // the full wording in the tooltip.
        const label = t === 'Resignation without notice period' ? 'Resignation (no notice)' : t;
        return (
          <Tooltip label={t} position="bottom" themed>
            <span className={`exit-type-pill exit-type-pill--${tone}`}>{label}</span>
          </Tooltip>
        );
      },
    }] as DataTableColumn<EmployeeRow>[])),
    {
      /* wrap: the meter is a fixed-width block with a badge floating above the
         bar, so the cell must not clip it. */
      header: 'Exit Readiness',
      accessorKey: 'exitReadiness',
      meta: { width: w(130, 126), wrap: true, align: 'center' },
      cell: info => {
        const p = info.row.original.exitReadiness;
        const TIER = p >= 90 ? { dark: '#0ab39c', light: '#4dd4be' }
                  : p >= 75 ? { dark: '#3b82f6', light: '#93c5fd' }
                  : p >= 60 ? { dark: '#f59e0b', light: '#fcd34d' }
                  :           { dark: '#f06548', light: '#fda192' };
        const badgeLeft = Math.max(11, Math.min(89, p));
        return (
          <Tooltip label={`Exit readiness ${p}%`} position="top" themed>
            <div style={{ position: 'relative', width: 110, paddingTop: 30 }}>
              <div style={{ position: 'absolute', top: 0, left: `${badgeLeft}%`, transform: 'translateX(-50%)', textAlign: 'center' }}>
                <div
                  className="d-flex align-items-center justify-content-center fw-bold"
                  style={{
                    width: 26, height: 26, borderRadius: '50%',
                    background: `linear-gradient(135deg, ${TIER.dark}, ${TIER.light})`,
                    color: '#fff', fontSize: 9.5,
                    boxShadow: `0 4px 10px ${TIER.dark}55`,
                  }}
                >
                  {p}%
                </div>
                <div
                  style={{
                    width: 0, height: 0, margin: '0 auto',
                    borderLeft: '4px solid transparent',
                    borderRight: '4px solid transparent',
                    borderTop: `5px solid ${TIER.dark}`,
                  }}
                />
              </div>
              <div style={{ width: '100%', height: 8, borderRadius: 999, background: '#e5e7eb', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${p}%`, height: '100%', borderRadius: 999,
                    background: `repeating-linear-gradient(-45deg, rgba(255,255,255,0.28) 0 4px, transparent 4px 8px), linear-gradient(90deg, ${TIER.dark}, ${TIER.light})`,
                    transition: 'width .25s ease',
                  }}
                />
              </div>
            </div>
          </Tooltip>
        );
      },
    },
    {
      header: 'Status',
      accessorKey: 'status',
      sortingFn: ciSort,
      /* `wrap` opts this cell out of the table's default
         `overflow:hidden; text-overflow:ellipsis` (DataTable.css). Without it
         the "Exit In Progress" pill was wider than the column and got clipped,
         and the ellipsis rendered just past the pill's edge — the stray dot
         that looked like a bug in the data. Widened to 10% as well so the pill
         fits outright rather than merely being allowed to overflow. */
      meta: { width: w(160, 132), align: 'center', wrap: true },
      cell: info => {
        const e = info.row.original;
        const statusColor = STATUS_COLOR[e.status];
        return (
          <span className={`badge rounded-pill bg-${statusColor}-subtle text-${statusColor} fw-semibold px-3 py-2`}>
            {e.status}
          </span>
        );
      },
    },
    {
      header: () => <div className="text-center">Action</div>,
      id: '__actions',
      enableSorting: false,
      /* An Exited row carries Evidence Vault plus the icon-only Rehire on ONE
         line, so this column needs real room. 12% of the raised minWidth
         (1700) is ~204px — MORE absolute space than the old 13% of 1500
         (~195px), so the buttons still fit on one line while the percentages
         now total exactly 100. */
      meta: { width: w(210, 150), align: 'center', wrap: true },
      cell: info => {
        const e = info.row.original;
        const isExited = e.status === 'Exited';
        const isInProgress = e.status === 'Exit In Progress';
        const isScheduled = e.status === 'Active' && e.exitInitiated;
        const noticeFromLabel = e.noticeStartIso
          ? new Date(e.noticeStartIso + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
          : '';
        if (isExited) {
          /* Rehire is offered for a STANDARD resignation only. Someone who
             left without serving notice, or who was terminated, needs a fresh
             hiring process rather than a one-click reactivation — the button
             stays visible but disabled so the rule is discoverable instead of
             the action just being absent. */
          /* One rule for the button and the endpoint — see
             rehireBlockedReason(), which mirrors the server. The button stays
             visible but disabled so the "why not" is discoverable in the
             tooltip instead of the action simply being absent. */
          /* Rehiring yourself is the same self-dealing as exiting yourself —
             it reverses a terminal decision about your own employment. */
          /* Rehire reverses a completed exit — an edit of the record, so it
             needs can_edit on top of the self / eligibility rules. */
          const rehireBlocked = isSelf(e)
            ? 'You cannot rehire yourself. Ask another user with Exit Management access.'
            : (perm.lockedTitle('edit') ?? rehireBlockedReason(e));
          const canRehire = !rehireBlocked;
          const rehireWhy = rehireBlocked ?? 'Reactivate this employee';
          return (
            <div className="exit-action-row">
              <Tooltip label="Open evidence vault" position="left" themed>
                <button type="button" className="exit-action-btn exit-action-btn--vault" onClick={() => setVault(e)}>
                  <i className="ri-shield-check-line" />Evidence Vault
                </button>
              </Tooltip>
              <Tooltip label={rehireWhy} position="left" themed>
                {/* Icon-only — the label lives in the tooltip, which also has
                    to carry the "why not" for the disabled case. aria-disabled
                    rather than `disabled`, since a disabled button swallows
                    pointer events and that tooltip would never fire. */}
                <button
                  type="button"
                  aria-label="Rehire employee"
                  className={`exit-action-btn exit-action-btn--icon exit-action-btn--rehire${canRehire ? '' : ' is-off'}`}
                  aria-disabled={!canRehire}
                  onClick={() => {
                    if (canRehire) { setRehiring(e); return; }
                    // Only the permission block has something to say; the
                    // eligibility rules are already in the tooltip.
                    if (!perm.canEdit && !isSelf(e)) perm.deny('edit');
                  }}
                >
                  <i className="ri-user-follow-line" />
                </button>
              </Tooltip>
            </div>
          );
        }
        /* Own row — the action stays VISIBLE but inert so the rule is
           discoverable rather than the button simply being absent (same
           treatment Rehire gets above). aria-disabled, not `disabled`: a
           disabled button swallows pointer events, so neither the tooltip nor
           the click-through message would ever fire. */
        const self = isSelf(e);
        /* Permission locks reuse the self-exit treatment exactly: greyed via
           `is-off`, aria-disabled (never `disabled`, which would swallow the
           click), and the click explains itself through a toast. */
        if (isInProgress || isScheduled) {
          const blocked = self || !perm.canEdit;
          return (
            <Tooltip label={self
              ? SELF_EXIT_MSG
              : (perm.lockedTitle('edit')
                ?? (isScheduled ? `Exit scheduled — notice starts ${noticeFromLabel || 'later'}. Continue editing.` : 'Continue exit process'))}
              position="left" themed>
              {/* A case saved before the type question existed still has to
                  answer it before the wizard can pick its stages. */}
              <button type="button" className={`exit-action-btn exit-action-btn--continue${blocked ? ' is-off' : ''}`}
                      aria-disabled={blocked}
                      onClick={() => {
                        if (self) { denySelfExit(); return; }
                        if (!perm.canEdit) { perm.deny('edit'); return; }
                        e.exitType.trim() ? setProcessing(e) : setInitiating(e);
                      }}>
                <i className="ri-arrow-right-line" />Continue
              </button>
            </Tooltip>
          );
        }
        // Starting a case creates an exit record → can_add.
        const initiateBlocked = self || !perm.canAdd;
        return (
          <Tooltip label={self ? SELF_EXIT_MSG : (perm.lockedTitle('add') ?? 'Initiate exit process')} position="left" themed>
            <button type="button" className={`exit-action-btn exit-action-btn--initiate${initiateBlocked ? ' is-off' : ''}`}
                    aria-disabled={initiateBlocked}
                    onClick={() => {
                      if (self) { denySelfExit(); return; }
                      if (!perm.canAdd) { perm.deny('add'); return; }
                      setInitiating(e);
                    }}>
            <i className="ri-logout-box-r-line" />Initiate Exit
            </button>
          </Tooltip>
        );
      },
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // `tab` drives whether the Exit Type column is present, so it must be a
    // dependency — with [] the column list froze on the first tab rendered.
    // `isSelf` too: it resolves once /me lands, and without it the actions
    // column would keep the pre-auth cells that treat every row as someone
    // else's.
    // Grants can land after mount (auth refresh), so the action cells have to
    // re-render when they do — same reasoning as `isSelf`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [tab, isSelf, perm.canAdd, perm.canEdit]);


  const KPI_CARDS = [
    { key: 'total',      label: 'Total Employees',     value: counts.total,      icon: 'ri-team-line',          gradient: 'linear-gradient(135deg, #4338ca 0%, #6366f1 60%, #818cf8 100%)', deep: '#4338ca' },
    { key: 'active',     label: 'Active Employees',    value: counts.active,     icon: 'ri-user-line',          gradient: 'linear-gradient(135deg, #047857 0%, #10b981 60%, #34d399 100%)', deep: '#047857' },
    { key: 'inProgress', label: 'Exit in Progress',    value: counts.inProgress, icon: 'ri-time-line',          gradient: 'linear-gradient(135deg, #4338ca 0%, #6366f1 60%, #818cf8 100%)', deep: '#4338ca' },
    { key: 'exited',     label: 'Exited Employees',    value: counts.exited,     icon: 'ri-checkbox-circle-line', gradient: 'linear-gradient(135deg, #047857 0%, #10b981 60%, #34d399 100%)', deep: '#047857' },
    /* Blacklisted is a flag on the exit CASE, not a tab: a termination is
       blacklisted the moment its type is saved (ExitController::
       applyTerminationBlacklist), so these people sit across Exit In Progress
       AND Exited. The tile therefore counts every live blacklisted case and
       deliberately does not drill in — no single tab could hold the number it
       advertises. The per-row answer is the Blacklisted pill on the row. */
    { key: 'blacklisted', label: 'Blacklisted Employees', value: counts.blacklisted, icon: 'ri-user-forbid-line', gradient: 'linear-gradient(135deg, #be123c 0%, #ef4444 60%, #fb7185 100%)', deep: '#be123c' },
  ];

  const STATUS_COLOR: Record<ExitStatus, string> = {
    'Active':           'success',
    'Exit In Progress': 'warning',
    'Exited':           'secondary',
    'Missing Details':  'danger',
  };

  return (
    <>
      <MasterFormStyles />

      <Row>
        <Col xs={12}>
          <div className="rec-page exit-page">
            <div className="frm-cstrip hr-cstrip mb-3">
              <span className="frm-cstrip-accent" />
              <div className="frm-cstrip-left">
                <div className="frm-cstrip-icon"><i className="ri-logout-box-r-line" /></div>
                <div className="min-w-0">
                  <div className="frm-cstrip-title">Exit Management Hub</div>
                  <div className="frm-cstrip-sub">Track active employees, ongoing exit cases, and completed employee exits</div>
                </div>
              </div>
              <button type="button" className="exit-checklist-btn flex-shrink-0" onClick={() => setChecklistOpen(true)}>
                <i className="ri-clipboard-line" />Exit Checklist
              </button>
            </div>

            <Row className="g-1 mb-3 align-items-stretch rec-page-kpis row-cols-xl-5 row-cols-md-3 row-cols-sm-2 row-cols-1">
              {KPI_CARDS.map(k => {
                /* None of the tiles drill in: they describe splits that either
                   are already a tab, have no filter to apply (Total), or span
                   more than one tab (Blacklisted). A card that looks clickable
                   but is not is the complaint this fixed. */
                return (
                <Col key={k.key}>
                  <div className="rec-kpi-card">
                    <span className="rec-kpi-strip" style={{ background: k.gradient }} />
                    <div className="rec-kpi-text">
                      <span className="rec-kpi-label">{k.label}</span>
                      {countsLoading
                        ? <Shimmer height={28} width={56} style={{ marginTop: 4 }} />
                        : <span className="rec-kpi-num"><AnimatedNumber value={k.value} /></span>}
                    </div>
                    <span className="rec-kpi-icon" style={{ background: k.gradient }}>
                      <i className={k.icon} />
                    </span>
                  </div>
                </Col>
                );
              })}
            </Row>

            {/* Shared list table (components/ui/DataTable) — tabs, search,
                sortable headers, the rows-per-page pager and the fit-to-viewport
                sizing all live in the component now. */}
            <DataTable<EmployeeRow>
              data={filtered}
              columns={columns}
              serial
              accent="violet"
              /* Sum of the columns' pixel widths (see the `meta.width` block at
                 the top of `columns`). Matching minWidth to the real total is
                 what stops the compaction — the table never shrinks below the
                 space its columns actually need, and .dt-scroll scrolls
                 horizontally instead. Keep this in step when a column is added
                 or resized.
                   Other tabs 1866 = 56 serial + 1810.
                   Active     1416 = 56 serial + 210+108+118+124+120+126+146
                                     +126+132+150 — Exit Type is not rendered
                                     here and the narrower `w()` widths apply,
                                     which is what took the Active tab off a
                                     horizontal scrollbar. */
              minWidth={tab === 'active' ? 1416 : 1866}
              fitToViewport
              autoFitRows
              loading={listLoading}
              searchValue={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search name, ID, designation, department…"
              minAutoRows={10}
              serverPagination={{
                total,
                pageIndex: page,
                onPageChange: setPage,
                onPageSizeChange: setPerPage,
              }}
              tabs={[
                { key: 'active',      label: 'Active Employees', icon: 'ri-user-line',            count: counts.active },
                { key: 'in-progress', label: 'Exit In Progress', icon: 'ri-time-line',            count: counts.inProgress },
                { key: 'exited',      label: 'Exited Employees', icon: 'ri-checkbox-circle-line', count: counts.exited },
              ]}
              activeTab={tab}
              onTabChange={k => { setPage(0); setTab(k as typeof tab); }}
              emptyMessage={
                <>
                  <i className="ri-user-search-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                  No employees match your filters
                </>
              }
            />
          </div>
        </Col>
      </Row>

      <ExitChecklistModal open={checklistOpen} onClose={() => setChecklistOpen(false)} />

      {/* Step 1 of initiating an exit: ask for the type, save it, and only
          then open the wizard — which now knows which stages it has. */}
      <ExitTypePickerModal
        open={!!initiating}
        employee={initiating}
        current=""
        busy={initiatingBusy}
        onClose={() => setInitiating(null)}
        onPick={async (value, noticeChoice) => {
          const emp = initiating;
          if (!emp || initiatingBusy) return;
          setInitiatingBusy(true);
          try {
            /* The notice answer travels WITH the type on the opening save. Sent
               separately it would leave a termination briefly stored with no
               choice, which the server reads as pay-in-lieu — so a crash between
               the two calls would silently price a notice nobody agreed to. */
            const { data: saved } = await api.put(`/employees/${emp.id}/exit`, { exit_type: value, notice_payment_choice: noticeChoice }, { params: { lite: 1, with: 'exit' } });
            seededExitCore = saved?.overview?.exit ? { id: emp.id, at: Date.now(), data: saved.overview } : null;
            setInitiating(null);
            setProcessing(emp);
          } catch (err: any) {
            toast.error('Could not start the exit', err?.response?.data?.message || 'Please try again.');
          } finally {
            setInitiatingBusy(false);
          }
        }}
      />

      <ExitProcessModal
        employee={processing}
        onClose={() => { setProcessing(null); reload(); }}
        /* completeExit() calls onClose() straight after this, and onClose reloads: one list GET, not two. */
        onCompleted={() => { /* reloaded by onClose */ }}
      />
      <RehireModal
        employee={rehiring}
        onClose={() => setRehiring(null)}
        onDone={() => { setRehiring(null); reload(); }}
      />

      {/* The shared vault (components/EvidenceVaultModal) — the same modal HR >
          Employees and Employee Onboarding now open. The LWD chip is still the
          placeholder this page has always shown; it lives here rather than in
          the shared component so the other two callers don't inherit it. */}
      <EvidenceVaultModal
        employee={vault ? { id: vault.id, empId: vault.empId, name: vault.name, department: vault.department, designation: vault.designation } : null}
        onClose={() => setVault(null)}
        extraChips={['LWD: 15 Apr 2026']}
      />
    </>
  );
}

function ExitChecklistModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [desig, setDesig] = useState<DesigLevel>('all');
  const [type, setType]   = useState<EmpType>('all');
  const [openStages, setOpenStages] = useState<Record<number, boolean>>({ 1: true });

  useEffect(() => {
    if (open) {
      setDesig('all');
      setType('all');
      setOpenStages({ 1: true });
    }
  }, [open]);

  const matches = (item: ChecklistItem) => {
    const desigOk = item.desig === 'all' || desig === 'all' || item.desig.includes(desig);
    const typeOk  = item.type === 'all' || type === 'all' || item.type === type;
    return desigOk && typeOk;
  };

  const filteredStages = useMemo(
    () => CHECKLIST_STAGES.map(s => ({
      ...s,
      visibleItems: s.items.filter(matches),
    })),
    [desig, type]
  );

  const totalVisible = filteredStages.reduce((acc, s) => acc + s.visibleItems.length, 0);

  const desigLabel = (() => {
    switch (desig) {
      case 'all': return 'All Levels';
      case 'hod': return 'HOD';
      case 'lead': return 'Team Leader';
      case 'exec': return 'Executive';
      case 'employee': return 'Employee';
      case 'intern': return 'Intern';
    }
  })();
  const typeLabel = (() => {
    switch (type) {
      case 'all': return 'All Types';
      case 'it': return 'IT Employee';
      case 'nonit': return 'Non-IT Employee';
    }
  })();

  const desigTabs: Array<{ key: DesigLevel; label: string; icon: string }> = [
    { key: 'all',      label: 'All Levels',         icon: 'ri-global-line' },
    { key: 'hod',      label: 'Head of Dept (HOD)', icon: 'ri-building-2-line' },
    { key: 'lead',     label: 'Team Leader',        icon: 'ri-team-line' },
    { key: 'exec',     label: 'Executive',          icon: 'ri-flashlight-line' },
    { key: 'employee', label: 'Employee',           icon: 'ri-user-line' },
    { key: 'intern',   label: 'Intern / Trainee',   icon: 'ri-graduation-cap-line' },
  ];

  return (
    <Modal isOpen={open} toggle={onClose} centered size="lg" backdrop="static" contentClassName="border-0 ecl-modal">
      <ModalBody className="p-0" style={{ borderRadius: 16, overflow: 'hidden' }}>
        <div className="ecl-head" style={{ position: 'relative' }}>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{ position: 'absolute', top: 12, right: 12, width: 30, height: 30, borderRadius: 8, border: 0, background: 'rgba(255,255,255,0.22)', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: 18, lineHeight: 1, zIndex: 3 }}
          >
            <i className="ri-close-line" />
          </button>
          <div className="ecl-head-left">
            <span className="ecl-head-icon"><i className="ri-clipboard-line" /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="ecl-head-title">Exit Process Checklist</div>
              <div className="ecl-head-sub">
                6 stages · {CHECKLIST_TOTAL} checkpoints · Filtered by Designation &amp; Employee Type
              </div>

              <div className="ecl-filter-row">
                <div className="ecl-head-section-label">Designation</div>
                <div className="ecl-desig-tabs">
                  {desigTabs.map(t => (
                    <button
                      key={t.key}
                      type="button"
                      className={`ecl-dt${desig === t.key ? ' is-active' : ''}`}
                      onClick={() => setDesig(t.key)}
                    >
                      <i className={t.icon} />{t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ecl-filter-row">
                <div className="ecl-head-section-label">Employee Type</div>
                <div className="ecl-type-toggle">
                  {([
                    { key: 'all',   label: 'All',             icon: '' },
                    { key: 'it',    label: 'IT Employee',     icon: 'ri-computer-line' },
                    { key: 'nonit', label: 'Non-IT Employee', icon: 'ri-building-line' },
                  ] as Array<{ key: EmpType; label: string; icon: string }>).map(t => (
                    <button
                      key={t.key}
                      type="button"
                      className={`ecl-type-btn${type === t.key ? ' is-active' : ''}`}
                      onClick={() => setType(t.key)}
                    >
                      {t.icon && <i className={t.icon} />}{t.label}
                    </button>
                  ))}
                </div>
                <span className="ecl-filter-badge">{desigLabel} · {typeLabel}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="ecl-info-bar">
          <div className="ecl-info-msg">
            <i className="ri-information-line" />
            Reference guideline — checkpoints shown based on selected designation &amp; employee type.
          </div>
          <div className="ecl-role-tags">
            <span className="ecl-role-tag ecl-role-tag--hr"><i className="ri-user-line" />HR</span>
            <span className="ecl-role-tag ecl-role-tag--it"><i className="ri-computer-line" />IT</span>
            <span className="ecl-role-tag ecl-role-tag--fin"><i className="ri-money-dollar-circle-line" />Finance</span>
            <span className="ecl-role-tag ecl-role-tag--mgr"><i className="ri-briefcase-4-line" />Manager</span>
          </div>
        </div>

        <div className="ecl-body">
          {filteredStages.map(stage => {
            const isOpen = !!openStages[stage.num];
            return (
              <div key={stage.num} className={`ecl-stage${isOpen ? ' is-open' : ''}`}>
                <button
                  type="button"
                  className="ecl-stage-header"
                  onClick={() => setOpenStages(s => ({ ...s, [stage.num]: !s[stage.num] }))}
                >
                  <span className="ecl-stage-num">{stage.num}</span>
                  <span className="ecl-stage-title">Stage {stage.num} — {stage.title}</span>
                  <span className="ecl-stage-count">{stage.visibleItems.length} steps</span>
                  <i className="ri-arrow-down-s-line ecl-stage-chevron" />
                </button>
                {isOpen && (
                  <div className="ecl-steps">
                    {stage.visibleItems.length === 0 ? (
                      <div className="ecl-empty">No checkpoints for the selected filters</div>
                    ) : stage.visibleItems.map((item, idx) => (
                      <div key={idx} className="ecl-item">
                        <span className={`ecl-step-dot ecl-step-dot--${item.owner}`} />
                        <div className="ecl-step-info">
                          <div className="ecl-step-name">
                            {item.name}
                            {item.tag && <span className={`ecl-dtag ecl-dtag--${item.tag.toLowerCase().replace(/[^a-z]/g, '')}`}>{item.tag}</span>}
                          </div>
                          <div className="ecl-step-sub">{item.sub}</div>
                        </div>
                        <span className={`ecl-step-owner ecl-step-owner--${item.owner}`}>
                          {OWNER_LABEL[item.owner]}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="ecl-footer">
          <div className="ecl-footer-note">
            <i className="ri-shield-check-line" />
            {desigLabel} · {typeLabel} · <strong>{totalVisible}</strong> checkpoints visible
          </div>
          <button type="button" className="ecl-close-action" onClick={onClose}>
            <i className="ri-check-line" />Close
          </button>
        </div>
      </ModalBody>
    </Modal>
  );
}

const OWNER_LABEL: Record<RoleOwner, string> = {
  hr: 'HR',
  it: 'IT',
  fin: 'Finance',
  mgr: 'Manager',
};

type StageStatus = 'Completed' | 'In Progress' | 'Pending';

/* ── Stages ──────────────────────────────────────────────────────────────
   The wizard is no longer a fixed four steps. The exit type chosen in the
   "Initiate Exit" picker decides how the notice period is settled, and that
   settlement adds a stage of its own:

     Resignation                       → no settlement stage (nothing owed)
     Resignation without notice period → + Notice Period Payment  (employee pays)
     Termination                       → + Full & Final Settlement (company pays)

   Stages are therefore addressed by KEY, never by a hardcoded number — the
   displayed number is just the position in the current list, so inserting a
   stage can't silently repoint "stage 2" at a different screen.            */
type StageKey = 'initiation' | 'notice_payment' | 'fnf' | 'clearance' | 'documents' | 'closure';

const STAGE_DEFS: Record<StageKey, { title: string; short: string; sub: string; icon: string }> = {
  initiation:     { title: 'Exit Initiation & Approval',   short: 'Exit Initiation & Approval',   sub: 'Record exit details, reason, dates, and collect approvals.',              icon: 'ri-clipboard-line' },
  notice_payment: { title: 'Notice Period Payment',        short: 'Notice Period Payment',        sub: 'Record the notice-period recovery from the employee, verify it and approve.', icon: 'ri-wallet-3-line' },
  fnf:            { title: 'Full & Final Settlement (FnF)', short: 'Full & Final Settlement',     sub: 'Calculate the final settlement amount, deductions, and process payment.', icon: 'ri-wallet-3-line' },
  clearance:      { title: 'Clearance & Handover',         short: 'Clearance & Handover',         sub: 'Confirm asset handover then collect every departmental clearance.',       icon: 'ri-checkbox-line' },
  documents:      { title: 'Exit Documents Management',    short: 'Exit Documents Management',    sub: 'Generate each document, then track the signing workflow per stakeholder.', icon: 'ri-file-text-line' },
  closure:        { title: 'Final Deactivation & Closure', short: 'Final Deactivation & Closure', sub: 'Complete final validation, lock profile, and close the exit case.',        icon: 'ri-flag-line' },
};

type Settlement = 'served' | 'recover' | 'pay_in_lieu';

/* HR's answer to "is the notice period paid on this termination?". Only a
   Termination carries one; null means either "not a termination" or a case
   opened before the question existed — both of which settle as pay-in-lieu,
   so nothing already recorded changes meaning. */
type NoticeChoice = 'pay' | 'no_pay' | null;

/** Mirrors ExitController::resolveSettlementMode() — keep the two in step. */
function settlementOf(exitType: string, noticeChoice: NoticeChoice = null): Settlement {
  const t = String(exitType || '').trim();
  if (t === 'Resignation without notice period' || t === 'Absconding') return 'recover';
  /* Termination is the one type the exit type alone does not settle. 'no_pay'
     resolves to 'served' — nothing paid AND nothing recovered — rather than to
     a mode of its own, so no recovery stage opens against someone who was
     dismissed. Same branch as the server's resolveSettlementMode(). */
  if (t === 'Termination') return noticeChoice === 'no_pay' ? 'served' : 'pay_in_lieu';
  return 'served';
}

/**
 * Why this exited employee cannot be reactivated — null when they can be.
 *
 * MIRROR of ExitController::rehireBlockedReason(); the endpoint enforces the
 * same rules, so the button and the server can't disagree:
 *
 *   · blacklisted                    → never, whatever the exit type
 *   · Termination                    → never (and blacklisted by default)
 *   · Absconding / no exit type      → never
 *   · Resignation                    → yes, unless blacklisted
 *   · Resignation w/o notice period  → yes, unless blacklisted — EXCEPT when
 *                                      they left during probation
 *
 * Probation is judged as at the EXIT (notice date, else last working day), not
 * as at today: a probation window that has since run out on paper must not make
 * a mid-probation walkout look rehirable.
 */
function rehireBlockedReason(e: EmployeeRow): string | null {
  if (e.blacklisted) return 'This employee is blacklisted and cannot be rehired.';
  const t = String(e.exitType || '').trim();
  if (!t) return 'No exit type on record — rehire is unavailable.';
  if (t === 'Termination') {
    return 'Terminated employees are blacklisted and cannot be rehired from here — this needs a fresh hiring process.';
  }
  if (t === 'Absconding') {
    return 'An employee who absconded cannot be rehired from here — this needs a fresh hiring process.';
  }
  if (t === 'Resignation without notice period') {
    const asOf = e.noticeStartIso || e.lastWorkingIso || '';
    // ISO dates compare correctly as strings; `<=` matches the server's lte().
    if (asOf && e.probationEndIso && asOf <= e.probationEndIso) {
      return 'This employee resigned during their probation period without serving notice — rehiring needs a fresh hiring process.';
    }
  }
  return null;
}

/** Tone CLASS per exit type — the single source for both the Exit Type column
 *  and the stage modal's locked badge, so a case reads identically wherever it
 *  is shown. It returns a class suffix rather than a {bg, fg, bd} triplet on
 *  purpose: the triplet had to be applied inline, an inline style outranks the
 *  dark-theme rule, and the modal badge therefore fell back to a neutral
 *  grey-outlined chip while the table showed a coloured tint — the same type
 *  rendered two different ways on one screen. (CBC #5) */
function exitTypeToneKey(exitType: string): 'violet' | 'teal' | 'red' {
  const t = String(exitType || '').trim();
  if (t === 'Termination') return 'violet';
  if (t === 'Resignation') return 'teal';
  return 'red';
}

type Stage = { key: StageKey; num: number; title: string; short: string; sub: string; icon: string };

/**
 * Every exit ends in a Full & Final settlement, whatever the type — a leaver is
 * dropped from the regular payroll run for their exit month (PayrollService
 * excludes anyone whose last working day falls in the cycle), so the salary
 * they earned up to that day is settled here or nowhere.
 *
 * F&F sits after Clearance (it can only be totalled once asset recovery and
 * departmental clearances are known) but BEFORE Exit Documents: the relieving
 * letter and experience certificate are only released once the employee has
 * actually been paid, so the money has to move first. The notice-recovery
 * stage stays early — that's collected while the employee is still serving,
 * not at the end.
 */
function stagesFor(exitType: string): Stage[] {
  const keys: StageKey[] = ['initiation'];
  if (settlementOf(exitType) === 'recover') keys.push('notice_payment');
  keys.push('clearance', 'fnf', 'documents', 'closure');
  return keys.map((key, i) => ({ key, num: i + 1, ...STAGE_DEFS[key] }));
}

/* The three types the Initiate-Exit picker offers, in the order shown. */
const EXIT_TYPE_CHOICES: { value: string; label: string; desc: string; icon: string; accent: string }[] = [
  {
    value: 'Resignation',
    label: 'Standard Exit (Resignation)',
    desc: 'Employee resigns and serves the full notice period. Nothing is recovered or paid for the notice itself — dues are settled in Full & Final.',
    icon: 'ri-user-shared-line',
    accent: '#0d9488',
  },
  {
    value: 'Resignation without notice period',
    label: 'Resignation without notice',
    desc: 'Employee resigns but will not serve the notice. They pay the unserved days — adds a Notice Period Payment stage for HR to verify and approve.',
    icon: 'ri-timer-flash-line',
    accent: '#b91c1c',
  },
  {
    value: 'Termination',
    label: 'Termination',
    desc: 'Company terminates and can relieve the same day. HR chooses whether the notice period is paid in lieu through the Full & Final settlement.',
    icon: 'ri-close-circle-line',
    accent: '#7c3aed',
  },
];

/* Step 2 of the Initiate-Exit picker, shown for Termination only. Neither is
   the default — the wrong answer here silently changes what the employee is
   paid, so it has to be chosen deliberately rather than accepted. */
const NOTICE_CHOICES: { value: Exclude<NoticeChoice, null>; label: string; desc: string; icon: string; accent: string }[] = [
  {
    value: 'pay',
    label: 'Pay for Notice Period',
    desc: 'Notice amount is calculated and added to Full & Final.',
    /* NOT ri-money-rupee-circle-line — that glyph is absent from the icon font
       this project bundles and renders as an empty box. ri-hand-coin-line is
       present. (Four other screens still reference the missing rupee icon.) */
    icon: 'ri-hand-coin-line',
    accent: '#0d9488',
  },
  {
    value: 'no_pay',
    label: 'No Pay for Notice Period',
    desc: 'No notice amount. Full & Final shows Not Applicable.',
    icon: 'ri-forbid-2-line',
    accent: '#b45309',
  },
];

/** The Full & Final lines, all blank.
 *
 *  `leaveEncash` and `bonus` no longer have fields on the stage (CBC #96) and
 *  no longer count towards the net. The KEYS stay so a case saved before the
 *  removal still round-trips its stored blob untouched — dropping them would
 *  quietly rewrite the record of what an already-settled F&F was made of. */
const FNF_LINES_EMPTY = { basic: '', leaveEncash: '', bonus: '', loan: '' };

/**
 * Coerce every value of a saved blob to a STRING, mapping null/undefined to ''.
 *
 * Laravel's global ConvertEmptyStringsToNull middleware rewrites '' → null on
 * every inbound request, nested JSON included — so a blank F&F line saved as ''
 * comes back as null. Spread straight into state, that null reaches a
 * controlled <input value>, which React warns about and then treats as
 * UNCONTROLLED, quietly breaking the field's binding. Anything non-object
 * returns an empty object so a malformed blob can't poison state either.
 */
function strValues(obj: unknown): Record<string, string> {
  if (!obj || typeof obj !== 'object') return {};
  return Object.fromEntries(
    Object.entries(obj as Record<string, unknown>)
      .map(([k, v]) => [k, v == null ? '' : String(v)]),
  );
}

/* Old rows persisted stage_status keyed by the numbers 1-4 of the original
   fixed stage list. Re-key them so a case created before this change reopens
   with its progress intact instead of showing every stage as Pending. */
/* Styling + wording for an action held back by the document-release gate. */
/** Remixicon glyph by file extension. This build has no `ri-file-check-line`,
 *  so using it rendered an empty box in the upload zone. */
/* Can the browser RENDER this attachment, or only save it? (#119)
 *
 * Uploads are restricted to PDF / JPG / PNG, all of which a browser displays
 * natively — those get a View action. Legacy attachments predate that rule and
 * may still be a Word or Excel file, which the browser downloads whatever the
 * link says; offering "View" for one of those is a button that silently does
 * something else, which is exactly why the earlier View was removed (#59).
 * Deciding per file lets both tickets be right at once: View where it works,
 * Download only where it doesn't. */
function fnfIsViewable(name?: string | null, url?: string | null): boolean {
  const from = String(name || url || '').split('?')[0];
  const ext = from.split('.').pop()?.toLowerCase() ?? '';
  return ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext);
}

function fnfFileIcon(name: string): string {
  const ext = String(name).split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return 'ri-file-pdf-line';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'ri-image-line';
  if (['doc', 'docx'].includes(ext)) return 'ri-file-word-2-line';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return 'ri-file-excel-2-line';
  return 'ri-file-3-line';
}

const OFF_STYLE: React.CSSProperties = { opacity: 0.45, cursor: 'not-allowed', filter: 'grayscale(0.5)' };
const releaseHint = 'Switch on “release this employee’s documents” above to enable this.';

const LEGACY_STAGE_KEYS: Record<string, StageKey> = { 1: 'initiation', 2: 'clearance', 3: 'documents', 4: 'closure' };
function normaliseStageStatus(raw: any): Record<string, StageStatus> {
  const out: Record<string, StageStatus> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of Object.keys(raw)) {
    const key = /^\d+$/.test(k) ? LEGACY_STAGE_KEYS[k] : (k as StageKey);
    if (key) out[key] = raw[k] as StageStatus;
  }
  return out;
}

/* ── Calendar-date helpers ─────────────────────────────────────────────────
   Deliberately LOCAL-date only. These used to go through
   `new Date(iso + 'T00:00:00').toISOString().slice(0, 10)`, which parses the
   string as local midnight and then formats it in UTC — so on any zone ahead
   of UTC (IST, +5:30) every result came back a day EARLY, and on any zone
   behind UTC it didn't. That made the notice-period end date, "tomorrow" and
   even "today" depend on the viewer's timezone: `addDaysIso(d, 1)` returned
   `d` itself in IST, and before 05:30 IST `todayIso` was still yesterday.
   Formatting from the local Y/M/D parts keeps every date the one the user
   sees on their own calendar. */
const isoOf = (d: Date): string => {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
};
const addDaysIso = (iso: string, days: number): string => {
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d.getTime())) return iso;
  d.setDate(d.getDate() + days);
  return isoOf(d);
};

function ExitProcessModal({ employee, onClose, onCompleted }: { employee: EmployeeRow | null; onClose: () => void; onCompleted?: () => void }) {
  const [stage, setStage] = useState<number>(1);
  const [stageStatus, setStageStatus] = useState<Record<string, StageStatus>>({});

  /* Set once by the Initiate-Exit picker before this wizard mounts, then
     read-only for the life of the case — it decides the stage list and the
     notice settlement, so it can't move underneath work already recorded. */
  const [exitType, setExitType]           = useState('');
  /* Termination only: whether the notice period is paid in lieu. Unlike the
     exit type this stays editable until the F&F is paid — HR can correct the
     answer, and both the notice fields and the F&F total re-derive from it. */
  const [noticeChoice, setNoticeChoice]   = useState<NoticeChoice>(null);
  const [reasonForExit, setReasonForExit] = useState('');
  const [noticeDate, setNoticeDate]       = useState('');
  const [lwd, setLwd]                     = useState('');
  // The dates as loaded from the server. A date already saved on an in-progress
  // exit is accepted even if it has since fallen into the past — the
  // "not in the past" rule only applies when HR newly picks/changes a date.
  const loadedNoticeRef = useRef<string>('');
  const loadedLwdRef     = useRef<string>('');
  /* An employee still on probation serves NO notice period — the exit is
     immediate. So the notice-period end date is not derived, and the last
     working day is not pushed out past it (it may even be today). */
  const onProbation = isOnProbation(employee?.probationEndIso);
  /* Same waiver for someone who RESIGNS within 15 days of joining, whether or
     not they were ever on probation — a "No Probation" hire who quits on day 8
     owes no notice either (they're also skipped by payroll entirely; see
     ProbationGuard::EARLY_EXIT_DAYS). Keyed on the notice start date currently
     in the form, so the waiver follows HR editing that date. */
  const earlyResignation = isEarlyResignation(employee?.dateOfJoiningIso, noticeDate);
  const earlyTenure      = tenureDays(employee?.dateOfJoiningIso, noticeDate);
  const noticeWaived     = onProbation || earlyResignation;
  /* "Resignation without notice period" is an IMMEDIATE exit — the employee is
     not serving anything, so the notice "start" can only be the day the exit is
     recorded. Same carve-out the probation case already has below: the
     tomorrow-or-later floor is lifted to TODAY and the field is seeded with it.
     Without this the type was impossible to express — today was greyed out of
     the picker and rejected on save. (#126)

     Deliberately NOT folded into `noticeWaived`. That flag means "no notice
     period exists", which zeroes the recovery — and the entire point of this
     type is that the unserved days ARE recovered from the employee. The notice
     period still has to derive from this start date; only the floor moves. */
  const noNoticeExit     = exitType.trim() === 'Resignation without notice period';

  /* ── No settlement, no documents ─────────────────────────────────────
     An employee still ON PROBATION who leaves before completing
     EARLY_EXIT_DAYS of service gets neither a Full & Final settlement nor a
     document release. Both stages are therefore not work HR has to do — they
     are answered by the employee's tenure — so each reads 100% with a note
     saying why, instead of sitting In Progress and blocking Complete Exit on
     a settlement that will never be paid.

     Service is counted in CALENDAR days, week-offs included (tenureDays counts
     the joining day itself: joined 1st, left 15th = 15 days). Measured to the
     LAST WORKING DAY — the day service actually ends — falling back to the
     notice start date before Stage 1 has an LWD on it.

     The 15-day figure is EARLY_EXIT_DAYS via isEarlyResignation(), the same
     predicate that already waives the notice period here and drops the
     employee from payroll server-side (ProbationGuard::isEarlyExit,
     PayrollService::earnedSalaryForExitMonth). Re-deriving it with a local
     threshold would let the two disagree — an exit priced at ₹0 by payroll
     while this screen still demanded an F&F payment for it. */
  const serviceEndIso   = lwd || noticeDate;
  const probationTenure = tenureDays(employee?.dateOfJoiningIso, serviceEndIso);
  const noSettlementDue = onProbation
    && isEarlyResignation(employee?.dateOfJoiningIso, serviceEndIso);
  /* One sentence, used on both stages and in the completion list, so the three
     can never drift into describing the rule differently. */
  const noSettlementWhy = `On probation and left after ${probationTenure ?? 0} day(s) of service`
    + ` — under the ${EARLY_EXIT_DAYS}-day minimum (calendar days, week-offs included).`;
  /* Force the choice to No-Pay once it turns out no notice period applies.
     The picker may have been answered "Pay" before the probation status was
     known (or the notice date edited into the early-exit window afterwards),
     leaving Stage 1 showing "Pay for Notice Period" against fields that read
     "no notice period is served". applyNoticeWaiver() already zeroes the money
     server-side — this stops the screen claiming otherwise. */
  useEffect(() => {
    if (noticeWaived && noticeChoice === 'pay') setNoticeChoice('no_pay');
  }, [noticeWaived, noticeChoice]);
  // Notice Period End Date — auto-derived from the notice start date + the
  // employee's notice period (set at hire). Read-only; the Last Working Day
  // stays a separate, manually-set field.
  /* The notice START DATE is day 1 of the notice, so an N-day notice ends on
     `notice date + N − 1`: a 1-day notice served from today ends today, and a
     30-day notice from 10 Aug ends 8 Sep. `days served` below counts the same
     way (inclusive), and so do the two server-side rules — the ceiling in
     ExitController::assertLastWorkingDayWithinNotice and the settlement in
     ExitNoticePaymentController. All four must move together or a fully served
     notice reads as one day short and bills the employee for it. */
  const noticePeriodEnd = useMemo(() => {
    if (noticeWaived) return '';   // probation / early resignation → no notice
    const days = Number(employee?.noticePeriodDays);
    if (!noticeDate || employee?.noticePeriodDays == null || !Number.isFinite(days) || days <= 0) return '';
    return addDaysIso(noticeDate, days - 1);
  }, [noticeDate, employee?.noticePeriodDays, noticeWaived]);
  const [reportingManagerId, setReportingManagerId] = useState<number | null>(null);
  const [reportingManagerName, setReportingManagerName] = useState('');
  // The assigned reporting manager is disabled/exited — exit can't proceed until
  // HR fixes the manager on the employee record.
  const [reportingManagerDisabled, setReportingManagerDisabled] = useState(false);
  const [comments, setComments]           = useState('');
  // Impact Assessment starts BLANK (MasterSelect shows its "Select…"
  // placeholder) — pre-selecting "Low" / "Yes — Immediate" let exits sail
  // through with an assessment nobody actually made. '' saves as null.
  const [businessImpact, setBusinessImpact] = useState('');
  const [replacementNeeded, setReplacementNeeded] = useState('');
  const [stage1Saving, setStage1Saving] = useState(false);

  /* ── Notice-period settlement ──────────────────────────────────────────
     Everything here is DERIVED from Stage 1 (type, dates, notice period) plus
     the salary basis; only the basis, the monthly figure and the payment
     record are actually entered. `settleStatus` is the gate Final
     Deactivation & Closure reads. */
  /* Always monthly GROSS — the recovery is priced on gross ÷ days-in-month
     (#130). Unserved notice is a charge against the whole package the employee
     would have earned over those days, not against the basic component alone,
     so basic under-recovered: on a ₹33,333 gross it quoted ₹500/day off a
     ₹15,000 basic instead of ₹1,111/day.
     Still a CONSTANT, not a picker. This was a gross/basic choice once and the
     option was removed because two selectable bases meant two different figures
     for the same settlement; that reasoning holds — only the correct basis has
     changed. Anything stored against the old 'basic' basis is ignored on load
     for the same reason. */
  const noticeBasis = 'gross' as const;
  const [monthlyAmount, setMonthlyAmount] = useState('');
  const [settleStatus, setSettleStatus]   = useState('NA');
  // Recovery side: what the employee paid + HR's verdict on it.
  const [noticePayment, setNoticePayment] = useState<any>(null);
  const [rcv, setRcv] = useState({ amount: '', date: '', mode: 'UPI', bank: '', ref: '', remarks: '' });
  // Payment-in-lieu side lives inside the FnF stage.
  const [fnf, setFnf] = useState<any>(null);
  const [fnfLines, setFnfLines] = useState({ ...FNF_LINES_EMPTY });
  const [fnfMeta, setFnfMeta]   = useState({ approval: '', payMode: 'Bank Transfer (NEFT)', payDate: '' });
  const [settleSaving, setSettleSaving] = useState(false);
  // `fnfMarkedPaid` records that the settlement was explicitly marked PAID
  // via the "Mark F&F Paid" action. It is initialized from saved data but
  // is NOT driven directly by edits to the approval/payDate fields — that
  // prevents the UI from flipping to 'paid' merely because someone typed a
  // date or chose Approved before actually recording the settlement.
  const [fnfMarkedPaid, setFnfMarkedPaid] = useState(false);
  /* Mandatory F&F document — uploaded separately (multipart) and stored on the
     exit's fnf blob, so it survives a Save Draft without re-uploading. */
  const [fnfDoc, setFnfDoc] = useState<{ name: string; url?: string } | null>(null);
  const [fnfDocUploading, setFnfDocUploading] = useState(false);
  /* Live dues pulled from the modules that hold them — earned salary for the
     exit month (payroll skipped it), outstanding advances, unpaid claims. */
  const [fnfDues, setFnfDues] = useState<any>(null);
  const [duesLoading, setDuesLoading] = useState(false);
  /* Payments the EMPLOYEE submitted themselves (profile → Payroll Details →
     Do Payment). HR verifies these rather than retyping them. */
  const [empPayments, setEmpPayments] = useState<any[]>([]);
  const [empPayLoading, setEmpPayLoading] = useState(false);
  /* How many people still report to this employee. Completing the exit disables
     their login, so the org chart would dead-end at a switched-off row — the
     reports must be moved first. Server enforces the same gate in complete(). */
  const [directReportCount, setDirectReportCount] = useState(0);
  /* Set once a reassignment has been saved in this sitting, so the panel stays
     on screen to show its confirmation table instead of vanishing the instant
     the count reaches zero. Session-only — it resets per employee. */
  const [rmReassigned, setRmReassigned] = useState(false);

  const settlement = settlementOf(exitType, noticeChoice);
  /* A termination is not a resignation, and the form should not ask as though
     it were: HR is recording WHY the company ended the employment, so the field
     reads "Reason for Termination" there and "Reason for Exit" everywhere else.
     Label only — the value is stored in the same `reason_for_exit` column for
     every exit type, so nothing downstream has to know which wording was shown. */
  const isTermination = exitType.trim() === 'Termination';
  const reasonLabel   = isTermination ? 'Reason for Termination' : 'Reason for Exit';
  /* No-Pay termination: nothing is priced against the notice period, so the
     notice dates stop being mandatory (FDD §5.5). They stay VISIBLE and
     editable rather than hidden — the notice date is also the day the exit was
     initiated, which is the floor every payment date on this case is checked
     against, so removing it would widen an unrelated rule. */
  const noticeNotApplicable = isTermination && noticeChoice === 'no_pay';
  /* Blacklist is asked on EVERY exit type. Someone who served their notice
     properly can still be barred from re-hire (conduct, a failed handover, a
     background finding), so gating the question on the settlement was wrong —
     it hid the decision exactly where HR still needed to make it. */
  const blacklistApplies = true;
  const stages     = useMemo(() => stagesFor(exitType), [exitType]);
  const stageCount = stages.length;
  const currentKey: StageKey = (stages[stage - 1] ?? stages[0]).key;

  // Changing the exit type reshapes the stage list, so a position that no
  // longer exists has to be pulled back in range.
  useEffect(() => {
    if (stage > stageCount) setStage(stageCount);
  }, [stageCount, stage]);

  /* Monthly GROSS resolved by the server (GET /exit → monthly_gross), which
     reads the employee's in-force SALARY STRUCTURE first and only falls back to
     annual_salary ÷ 12 — the same precedence PayrollService uses (#130).
     Held separately from the list row's `monthlySalary`, which knows only about
     annual_salary: an employee paid through a structure with no annual figure
     had no package to derive from, so the monthly figure, the per-day rate and
     the payable all showed ₹0 (bug #82). */
  const [serverMonthlyGross, setServerMonthlyGross] = useState<number | null>(null);

  // Prefill the monthly figure the first time the settlement is looked at; HR
  // can overwrite it. Server figure wins — the row's annual-only derivation is
  // the fallback for a case whose exit record hasn't loaded yet.
  useEffect(() => {
    if (monthlyAmount) return;
    const basis = serverMonthlyGross && serverMonthlyGross > 0
      ? serverMonthlyGross
      : employee?.monthlySalary;
    if (basis) setMonthlyAmount(String(basis));
  }, [serverMonthlyGross, employee?.monthlySalary, monthlyAmount]);

  /* The settlement figures. Overtime-style rule set:
       · days served  = last working day − notice start, clamped to the period
       · unserved     = required − served
       · per-day rate = monthly figure ÷ the DAYS IN THE EXIT MONTH
       · amount       = unserved × rate, and always 0 when the notice was served
     A late-starting exit, a probation exit or a resignation inside the 15-day
     early-exit window carries no notice period, so `required` collapses to 0
     and nothing is ever owed. */
  const settle = useMemo(() => {
    const required = noticeWaived ? 0 : Number(employee?.noticePeriodDays ?? 0) || 0;
    const dayMs = 86400000;
    let served = 0;
    if (noticeDate && lwd) {
      // Inclusive of the notice start day — working the notice date itself is
      // one day served, so LWD == notice date is 1, not 0. Matches
      // `noticePeriodEnd` (start + N − 1) and the two server-side rules.
      const d = Math.round((new Date(lwd + 'T00:00:00').getTime() - new Date(noticeDate + 'T00:00:00').getTime()) / dayMs);
      served = d < 0 ? 0 : Math.max(0, Math.min(required, d + 1));
    }
    const unserved = Math.max(0, required - served);
    const monthly  = Math.max(0, Number(monthlyAmount) || 0);
    /* Divisor = the real length of the applicable month, never a flat 30 (#129).
     *
     * The applicable month is the one the shortfall is settled in: the last
     * working day's month, falling back to the notice start's month and finally
     * to the current month. It used to fall back to a hard-coded 30 whenever
     * the LWD had not been picked yet, which is the ₹15,000 ÷ 30 = ₹500 on the
     * report — the card renders as soon as a monthly figure exists, so the
     * wrong rate was on screen (and saved with the stage) before the date that
     * would have corrected it was ever entered.
     *
     * A calendar month is the right basis here because that is what the salary
     * engine uses: PayrollService prices the FnF per-day rate over the period's
     * actual days (÷30 or ÷31), and a notice recovery has to agree with the
     * payslip it is recovered against. */
    const monthDays = (() => {
      const ref = lwd || noticeDate;
      const d = ref ? new Date(ref + 'T00:00:00') : new Date();
      const n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      // Guard only against an unparseable date, not against a real month.
      return Number.isFinite(n) && n > 0 ? n : 30;
    })();
    const perDay   = monthly > 0 ? monthly / monthDays : 0;
    const amount   = settlement === 'served' ? 0 : Math.round(unserved * perDay * 100) / 100;
    return { required, served, unserved, monthly, perDay, monthDays, amount };
  }, [noticeWaived, employee?.noticePeriodDays, noticeDate, lwd, monthlyAmount, settlement]);

  /* NA once nothing is owed; otherwise Pending until the money is accounted
     for — approved (recovery) or fully disbursed (payment in lieu). */
  const effSettleStatus = settlement === 'served' || settle.amount <= 0
    ? 'NA'
    : (settleStatus === 'Settled' || settleStatus === 'Rejected' ? settleStatus : 'Pending');

  /* Full & Final (Termination only). The notice pay-in-lieu is an EARNING here
     — the company owes it — so it sits with the other dues rather than in the
     deductions column where a recovery would go. */
  const fnfNum = (v: string) => Math.max(0, Number(v) || 0);

  /* A notice RECOVERY only hits F&F when it wasn't collected in cash. The
     Notice Period Payment stage owns that money: paid by transfer/cheque it has
     already come in and must not be deducted again here, so it only lands in
     F&F when HR recorded the mode as "Adjusted against F&F dues". */
  const noticeAdjustedInFnf = settlement === 'recover'
    && String(noticePayment?.mode ?? '').startsWith('Adjusted against F&F');

  const duesFetchedForRef = useRef<string | null>(null);
  /** Whether the dues have already been served from the opening bundle once. */
  const duesUsedBundleRef = useRef(false);
  useEffect(() => {
    /* Coming back to F&F (e.g. Previous from stage 4) read the summary again,
       ~0.8s on dev, though nothing it is computed from had changed. Within one
       open of the form it is read again only when the inputs this form can
       change differ: the employee, the last working day and the notice date
       (stage 1, saved before stage 1 is left). The summary reads nothing else
       this form edits. A failed read is retried on the next entry, as before;
       closing the form (or another employee) clears it, see the reset below. */
    if (currentKey !== 'fnf') return;
    if (!employee || duesLoading) return;
    const duesKey = `${employee.id}|${lwd}|${noticeDate}`;
    if (duesFetchedForRef.current === duesKey) return;
    duesFetchedForRef.current = duesKey;
    setDuesLoading(true);
    /* F&F is no longer bundled into the opening overview — it ran a full
       payroll computation that stages 1–3 never show (QA 292). It is fetched
       from its own endpoint when the F&F stage is actually opened, which also
       means the figures are always fresh rather than those the screen opened
       with. */
    const dues: Promise<any> = api.get(`/employees/${employee.id}/exit/fnf-summary`).then(r => r.data);
    dues
      .then((d) => setFnfDues(d?.data ?? null))
      .catch(() => { setFnfDues(null); duesFetchedForRef.current = null; })
      .finally(() => setDuesLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, employee?.id]);

  /* Prefill the editable lines from the pulled figures — only where HR hasn't
     already typed something, so reopening the stage never overwrites their
     work. Advances/claims are shown as their own read-only lines rather than
     folded into these. */
  useEffect(() => {
    if (!fnfDues) return;
    /* Earn = the SAME gross − deductions the breakdown table shows (advance is
       recovered on its own line, so it's excluded), not the engine's net_pay —
       the two round independently and drifted by a paisa, which is the ₹0.01
       the salary field and Net FnF disagreed by. Falls back to the engine net
       when there's no breakdown, or when the two differ by more than rounding
       (a floored / early-exit cycle keeps the authoritative figure). (#17) */
    const bd: any = fnfDues.payroll?.breakdown;
    const sumAmt = (arr: any, keep?: (r: any) => boolean) =>
      (Array.isArray(arr) ? arr : []).reduce((s: number, r: any) =>
        s + ((!keep || keep(r)) ? Number(r?.amount || 0) : 0), 0);
    const netAmount = Number(fnfDues.payroll?.amount ?? 0);
    const dispEarned = bd
      ? Math.round((sumAmt(bd.earnings) - sumAmt(bd.deductions, (r: any) => r?.code !== 'advance')) * 100) / 100
      : null;
    const earned = (dispEarned !== null && dispEarned >= 0 && Math.abs(dispEarned - netAmount) <= 0.05)
      ? dispEarned
      : netAmount;
    /* An EARLY EXIT (left within the early-exit window of joining) is not put
       through payroll at all, so its zero is a definite answer rather than a
       missing figure — it prefills as an explicit 0.00 instead of the blank
       used when the amount simply isn't known yet. */
    const earlyExit = !!fnfDues.payroll?.early_exit;
    setFnfLines(s => {
      /* The exit-month salary is COMPUTED, not entered — the field is
         read-only (see its FnfRow), and the payroll engine is the only thing
         that decides it. So the line tracks the pulled figure rather than
         preserving whatever it happened to hold: a stale value from an earlier
         open can no longer be corrected by hand, and leaving one on screen
         under a read-only box would present it as the engine's answer when it
         isn't.

         Once the settlement is marked PAID this stops: the stage is then the
         record of money that has left the building, and re-syncing it would
         leave the stored net disagreeing with the amount actually transferred.

         (This used to keep any non-zero figure HR had typed. That protection
         belonged to an editable field; with no way to type here, the only
         values it can now preserve are stale ones.) */
      if (fnfMarkedPaid) return s;
      if (earlyExit) return { ...s, basic: '0' };
      return { ...s, basic: earned ? String(earned) : '' };
    });
  }, [fnfDues, fnfMarkedPaid]);

  const duesAdvances = Number(fnfDues?.advances?.total ?? 0);
  const duesClaims   = Number(fnfDues?.claims?.total ?? 0);
  // Company advances must be fully reconciled (settled / returned-and-approved /
  // reimbursement raised) before the F&F can close. Self advances never block —
  // they're recovered from the F&F itself. Mirrors the ExitController gate.
  const advancesAllComplete = fnfDues?.advances?.all_complete !== false;
  const advancesIncomplete: any[] = (fnfDues?.advances?.items ?? []).filter((a: any) => a && a.complete === false);
  const fnfBlockHint = 'The Full & Final settlement must be paid before exit documents can be released.';
  const fnfPaid = fnfMarkedPaid;
  const fnfTotals = useMemo(() => {
    /* leaveEncash / bonus are deliberately absent (CBC #96): the fields were
       removed from the stage, and a line nobody can see must not move the net.
       A legacy case saved with a figure in either keeps it in `fnf.lines` for
       the record, but it no longer changes what is payable. */
    const earn = fnfNum(fnfLines.basic)
               + duesClaims                                        // approved, unpaid reimbursements
               + (settlement === 'pay_in_lieu' ? settle.amount : 0);
    const ded  = fnfNum(fnfLines.loan)
               + duesAdvances                                      // unrecovered salary advances
               + (noticeAdjustedInFnf ? settle.amount : 0);
    return { earn, ded, net: Math.round((earn - ded) * 100) / 100 };
  }, [fnfLines, settlement, settle.amount, noticeAdjustedInFnf, duesClaims, duesAdvances]);
  const fnfNet = fnfTotals.net;

  /* NOTHING TO SETTLE — every earning AND every deduction is zero, so no money
     moves in either direction. The common case is an early exit (resigned
     within EARLY_EXIT_DAYS of joining): no salary is processed, nothing is
     encashed, no advance or reimbursement is outstanding.

     Tested on BOTH sides rather than on `net === 0`: a case where ₹20,000 is
     earned and ₹20,000 is recovered also nets zero, but there real money is
     disbursed and collected, so finance must still approve it and a payment
     advice must still be filed. Only a genuinely empty settlement skips the
     payment step.

     A NEGATIVE net (the employee owes the company) is not "nothing" either —
     that recovery still has to be approved and recorded, so it keeps the full
     Finance Approval & Payment block. */
  const fnfNothingToSettle = fnfTotals.earn === 0 && fnfTotals.ded === 0;
  /* Gate for everything DOWNSTREAM of the settlement (exit-document release,
     the outstanding-items list). An empty settlement is settled by definition —
     waiting for a payment that will never happen would deadlock the case. The
     lock/disable semantics on the F&F inputs keep using `fnfPaid`, which means
     strictly "HR pressed Mark F&F Paid". */
  const fnfSettled = fnfPaid || fnfNothingToSettle;
  type Stage1FieldKey = 'exitType' | 'reasonForExit' | 'noticeDate' | 'lwd' | 'noticeChoice';
  const [s1Errors, setS1Errors] = useState<Set<Stage1FieldKey>>(new Set());
  const clearS1Err = (k: Stage1FieldKey) => setS1Errors(prev => {
    if (!prev.has(k)) return prev;
    const n = new Set(prev); n.delete(k); return n;
  });
  const [advancingStage, setAdvancingStage] = useState(false);

  const todayIso = isoOf(new Date());
  const fmtDateShort = (iso: string) => {
    try { return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); }
    catch { return iso; }
  };
  const fmtMoney = (n: number) =>
    '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  /* Notice starts TOMORROW at the earliest — never today, never in the past.
   * (#125)
   *
   * The floor was `todayIso`, so today was accepted. Notice is a period the
   * employee still has to serve, and a period cannot begin on a day already
   * part-spent: starting it today prices a full day of notice against hours
   * that have already gone, and the notice END is derived from this date
   * (start + N − 1), so every downstream figure — days served, days unserved,
   * the pay-in-lieu or recovery amount — inherits the error.
   *
   * The "already saved on this exit" exemption stays: a case filed last month
   * legitimately carries a past notice date, and re-opening it must not flag a
   * value nobody touched or force it forward on save. */
  const tomorrowIso = addDaysIso(todayIso, 1);
  /* Probation is exempt. There is no notice period to start — the exit is
   * immediate — so the field is frozen and auto-filled with TODAY on purpose.
   * Without this guard the new floor would reject that auto-filled value and
   * block Save on a field the user cannot even edit. */
  /* The floor itself, so the rule, the picker `min`, the inline error and the
     submit-time message can never state three different things. Tomorrow for a
     notice that will be SERVED; today for an immediate exit, which is over
     before a "tomorrow" exists. (#126) */
  const noticeFloor = noNoticeExit ? todayIso : tomorrowIso;
  const noticeDateInvalid = !onProbation
    && !!noticeDate && noticeDate !== loadedNoticeRef.current && noticeDate < noticeFloor;
  /* Last working day bounds — these follow the EXIT TYPE, because the whole
     point of the non-standard types is that the notice period is NOT served:

       Resignation            the notice IS served, so the last working day is
                              on/after the notice period end. There is NO extra
                              "must be in the future" rule: for a short notice
                              period the end date can be today (or, on a case
                              reopened later, already past), and today is then
                              a perfectly valid last working day. That extra
                              rule contradicted this floor and made a 1-day
                              notice impossible to close (bug #71).
       Resignation w/o notice the employee is leaving early — that's exactly
                              what is recovered from them — so the notice-end
                              floor doesn't apply and TODAY is a valid last day.
       Termination            relieving can be immediate, so the floor is the
                              termination date itself and today is valid.
       On probation           no notice period at all; immediate exit (existing
                              carve-out, unchanged).
       Early resignation      resigned within 15 days of joining — same waiver,
                              independent of probation.

     Applying the served-notice rule to every type was a bug: it pinned a
     "Resignation without notice period" exit to the notice-end date, making
     the type impossible to actually express. An already-saved value is still
     accepted as-is so reopening a case never invalidates it. */
  /* `isTermination` is part of the test, not just the settlement mode. A No-Pay
     termination settles as 'served' — nothing paid, nothing recovered — but the
     employee did NOT work a notice period, and the block comment above is
     explicit that a termination can relieve immediately. Without this guard the
     No-Pay choice would pin the last working day to the notice END date and
     re-create, for terminations, exactly the bug described above for
     "Resignation without notice period". */
  const noticeServed = !noticeWaived && settlement === 'served' && !isTermination;
  /* With no derivable end date (the employee record carries no notice period)
     there is no notice length to hold them to, so the floor is simply the
     notice start — you cannot stop working before you resign. It used to be
     start + 1, which was the old "must be a future date" rule in disguise. */
  const lwdMin = noticeServed
    ? (noticePeriodEnd || noticeDate || todayIso)
    : (noticeDate || todayIso);

  /* FLOOR for every money-movement date on this case (QA #89).
   *
   * A settlement cannot be paid — nor a recovery received — before the exit
   * that produced it was initiated. Stage 4's Payment Date had no minimum at
   * all, so the picker offered every past date back through the calendar, and
   * a settlement could be dated months before the resignation.
   *
   * The floor is the notice date, i.e. the day the exit was initiated. Left
   * empty (no minimum) when stage 1 hasn't been filled in yet, rather than
   * falling back to today — a case being back-filled would otherwise be unable
   * to record its own real payment date. */
  const exitStartIso = noticeDate || lwd || '';

  /* The picker greys out-of-range days, but a date can still arrive from
     state saved earlier — e.g. a payment date typed on stage 4, then stage 1's
     notice date pushed later. Re-checked at submit so the stored value can
     never sit outside the case's own timeline. Returns a message, or '' when
     the date is fine. */
  const paymentDateProblem = (iso: string): string => {
    if (!iso) return '';
    if (exitStartIso && iso < exitStartIso) {
      return `The exit was initiated on ${fmtDateShort(exitStartIso)} — a payment cannot be dated before it.`;
    }
    if (iso > todayIso) return 'A payment cannot be dated in the future.';
    return '';
  };

  /* CBC #92 — the Full & Final cannot be settled before the employee's LAST
     WORKING DAY. The settlement prices the exit month up to and including that
     day (PayrollService::earnedSalaryForExitMonth) and nets off leave, dues and
     recoveries; paying it while the employee is still working means paying
     against days not yet worked, on figures that will still move. The day
     itself counts — an F&F paid ON the last working day is normal practice —
     so the test is strictly "today is earlier than the LWD".

     No LWD recorded yet ⇒ not blocked here: Stage 1 already makes the date
     mandatory, and inventing a second gate for a missing value would report
     the wrong problem. */
  const fnfBeforeLwd = !!lwd && todayIso < lwd;
  /* CEILING — the last working day can never be LATER than the notice period
     end date; the two may be the SAME day (serving the notice in full, which is
     what a standard resignation looks like). The notice period end is the last
     date the employee is on the books, so a last working day beyond it would
     have them working days they are no longer employed for — and it silently
     inflated "days served" in the notice settlement.

     Only applies when an end date actually exists. It does not for a waived
     notice (probation / early resignation) or when the employee record carries
     no notice period, and there is nothing to cap against in those cases. */
  const lwdMax = noticePeriodEnd || '';
  const lwdOverEnd = !!lwd && !!lwdMax && lwd > lwdMax;
  /* One floor for every type: `lwdMin`. Served notice used to carry a second,
     independent "must be a future date" test, which is what rejected a last
     working day of today even when the notice period had already ended by then
     — the two rules disagreed, and the cruder one won. lwdMin already keeps the
     date far enough out whenever the notice genuinely still has days to run. */
  const lwdInvalid = !!lwd && lwd !== loadedLwdRef.current
    && (lwd < lwdMin || lwdOverEnd);
  // Picker `min`s must never exclude the value already saved on the exit — a
  // saved date earlier than today/lwdMin would otherwise get clamped forward to
  // the min on (re)mount, replacing the loaded value with "today".
  /* On probation the notice start date is not a choice either.
     A probationer serves no notice, so the exit is effective immediately and
     the "start" of a notice that is never served can only be today. The field
     is frozen for exactly the reason the end date is, and seeded here so the
     required check still passes on a case HR hasn't typed a date into.

     Keyed on `onProbation` ALONE, never on `noticeWaived`: the other half of
     that flag (earlyResignation) is derived from this very field, so freezing
     on it would trap HR — one date typed inside the early-exit window would
     lock the field it was computed from, with no way back to correct it. */
  /* Seeded for an immediate exit too (#126) — a resignation without notice is
     effective the day it is recorded, so today is the answer rather than a
     blank the user has to fill in with the only value the field will accept.
     Unlike probation the field stays EDITABLE: the value is a default, not a
     fact derived from the employee record.

     Guarded on `!noticeDate`, so switching the exit type on a case that already
     carries a date never overwrites what HR typed. */
  useEffect(() => {
    if ((onProbation || noNoticeExit) && !noticeDate) setNoticeDate(todayIso);
  }, [onProbation, noNoticeExit, noticeDate, todayIso]);

  const ndLoaded   = loadedNoticeRef.current ? loadedNoticeRef.current.slice(0, 10) : '';
  const lwdLoaded  = loadedLwdRef.current ? loadedLwdRef.current.slice(0, 10) : '';
  // Picker floor matches the rule above — tomorrow, unless this case already
  // carries an earlier date of its own. (#125)
  const noticeMin  = ndLoaded && ndLoaded < noticeFloor ? ndLoaded : noticeFloor;
  const effLwdMin  = lwdLoaded && lwdLoaded < lwdMin ? lwdLoaded : lwdMin;
  /* Same protection on the ceiling as on the floor: a value already saved on
     the exit is never clamped away. An approved UNPAID leave during notice
     legitimately pushes the last working day PAST the notice end
     (NoticePeriodGuard::applyExtension), so a loaded date beyond the cap is
     valid history, not a mistake. */
  const effLwdMax  = lwdMax && lwdLoaded && lwdLoaded > lwdMax ? lwdLoaded : lwdMax;
  // Exit can only be finalised on/after the Last Working Day — you can't close
  // out an employee before their last day has actually arrived.
  const lwdReached = !!lwd && lwd <= todayIso;

  const [clearances, setClearances] = useState<{ checked: boolean; status: string }[]>([
    { checked: false, status: 'Pending' },
    { checked: false, status: 'Pending' },
    { checked: false, status: 'Pending' },
    { checked: false, status: 'Pending' },
    { checked: false, status: 'Pending' },
  ]);
  const [handoverNotes, setHandoverNotes] = useState('');
  /* Exit-document release gate. Defaults to OFF — a sent document can't be
     un-sent, so the safe default is closed. It can only be switched ON once
     the Full & Final settlement has actually been PAID (see fnfPaid below):
     the relieving letter follows the money, never precedes it. */
  const [docsReleased, setDocsReleased] = useState(false);
  const [releaseSaving, setReleaseSaving] = useState(false);
  const [assetReturns, setAssetReturns]   = useState<Record<number, { checked: boolean; status: string }>>({});


  type TplSigner = { role_name?: string | null; designation_name?: string | null; action?: string | null; days?: number | null };
  type ExitTemplate = {
    id: number;
    code?: string | null;
    name?: string | null;
    doc_type?: string | null;
    status?: string | null;
    version?: string | null;
    signing_mode?: 'Sequential' | 'Parallel' | string | null;
    signers?: TplSigner[] | string | null;
    trigger_point?: { module_name?: string | null } | null;
  };
  /* WHICH employee's exit record is in hand.
     GET /employees/{id}/exit is the one request that fills the fields you can
     actually see, so it has to go first. React fires effects in DECLARATION
     order and the three document lookups below are declared above it, so they
     were issued first; with six connections open against a slow API the exit
     record landed last, at 7.5 s, and the form sat blank until then. Each of
     the three now waits for this to match the employee on screen.
     An id, not a boolean. On an employee change a "loading" flag would still
     read false during the render that precedes /exit's own effect, and the
     document effects — running earlier in that same pass — would fire anyway.
     The previous id cannot match the new employee, so the gate holds. */
  const [exitLoadedFor, setExitLoadedFor] = useState<number | null>(null);
  const exitLoading = !employee || exitLoadedFor !== employee.id;

  const [exitTemplates, setExitTemplates] = useState<ExitTemplate[]>([]);
  const [exitTplLoading, setExitTplLoading] = useState(false);
  type ExitMatchMeta = {
    employee_category: string | null;
    role_type:         string | null;
    department_name:   string | null;
    designation_name:  string | null;
  };
  const [exitMatchMeta, setExitMatchMeta] = useState<ExitMatchMeta | null>(null);
  useEffect(() => {
    if (!employee) { setExitTemplates([]); setExitMatchMeta(null); return; }
    if (exitLoading) return;          // behind the exit record — see exitLoadedFor
    let cancelled = false;
    setExitTplLoading(true);
    // From the shared bundle — see getExitBundle. (QA #13)
    getExitBundle(employee.id)
      .then((b) => ({ data: b?.match ?? {} }))
      .then(({ data }) => {
        if (cancelled) return;
        setExitTemplates(Array.isArray(data?.templates) ? data.templates : []);
        setExitMatchMeta({
          employee_category: data?.employee_category ?? null,
          role_type:         data?.role_type         ?? null,
          department_name:   data?.department_name   ?? null,
          designation_name:  data?.designation_name  ?? null,
        });
      })
      .catch(() => { if (!cancelled) { setExitTemplates([]); setExitMatchMeta(null); } })
      .finally(() => { if (!cancelled) setExitTplLoading(false); });
    return () => { cancelled = true; };
  }, [employee?.id, exitLoading]);

  const toast = useToast();
  type SignerState = {
    index: number; role_name: string; action: string; days: number;
    user_id: number | null; name: string;
    status: 'Pending' | 'Done' | 'Rejected' | 'Skipped';
    acted_at: string | null; signed_name: string | null; note: string | null;
  };
  type SignatureRun = {
    id: number; code: string | null; template_version?: string | null;
    status: 'Pending' | 'In Progress' | 'Completed' | 'Rejected' | 'Cancelled';
    template_id: number;
    employee_id: number;
    signers: SignerState[];
    current_index: number;
    created_at: string;
  };
  const [runs, setRuns] = useState<SignatureRun[]>([]);
  /* One request for the stage's four reads, shared by the four fetchers below.
   *
   * Measured on the server, those four cost 2.06 / 2.69 / 2.12 / 2.09 s for
   * 3.8 kB between them — the trip, not the work (12-57ms each locally). The
   * browser opens six connections, so nine requests on this screen is two
   * waves; collapsing four into one removes a wave.
   *
   * Memoised per employee and returned as the PROMISE, so the four fetchers
   * firing in the same render share one request rather than racing four.
   * `fresh` bypasses it: after sending or cancelling a document the caller
   * needs current data, and goes to the individual endpoint exactly as before.
   * (QA #13) */
  const exitBundleRef = useRef<{ id: number; p: Promise<any> } | null>(null);
  const getExitBundle = (empId: number): Promise<any> => {
    if (exitBundleRef.current?.id === empId) return exitBundleRef.current.p;
    const p = api
      .get(`/employees/${empId}/exit/document-bundle`, { params: { trigger_keyword: 'exit' } })
      .then(r => r.data ?? {})
      .catch(() => ({}));
    exitBundleRef.current = { id: empId, p };
    return p;
  };

  /* The exit RECORD's four reads, same arrangement: exit, fnf-summary,
     direct-reports (count only) and notice-payment. Measured on the server at
     2.0-4.3s EACH for 0.4-2.0 kB, so four trips were most of this screen's
     load. `fresh` goes to the individual endpoint, which is what every
     post-action refresh needs. (QA #13) */
  /* The first stage shows the exit record and nothing else, but waited for the
     whole bundle (direct reports and notice payment too). The record is now
     asked for on its own first (?only=exit) and fills the stage as soon as it
     lands; the other two parts follow on the same connection and reach their
     readers as before. A server that does not know `only` answers with all
     three, in which case that one reply serves everything and nothing more is
     requested. */
  const exitCoreRef = useRef<{ id: number; p: Promise<any> } | null>(null);
  const getExitCore = (empId: number): Promise<any> => {
    if (exitCoreRef.current?.id === empId) return exitCoreRef.current.p;
    const seeded = takeSeededExitCore(empId);
    if (seeded) {
      const ps = Promise.resolve(seeded);
      exitCoreRef.current = { id: empId, p: ps };
      return ps;
    }
    const p = api
      .get(`/employees/${empId}/exit/overview`, { params: { only: 'exit' } })
      .then(r => r.data ?? {})
      .catch(() => ({}));
    exitCoreRef.current = { id: empId, p };
    return p;
  };
  const exitOverviewRef = useRef<{ id: number; p: Promise<any> } | null>(null);
  const getExitOverview = (empId: number): Promise<any> => {
    if (exitOverviewRef.current?.id === empId) return exitOverviewRef.current.p;
    const p = getExitCore(empId).then((core) => {
      if (core && ('direct_reports' in core || 'notice_payment' in core)) return core;
      return api
        .get(`/employees/${empId}/exit/overview`, { params: { only: 'direct_reports,notice_payment' } })
        .then(r => ({ ...(core ?? {}), ...(r.data ?? {}) }))
        .catch(() => core ?? {});
    });
    exitOverviewRef.current = { id: empId, p };
    return p;
  };

  /* Both bundles, and the dues flag, are per EMPLOYEE. The getters key on the
     id so they could not serve the wrong person's data, but the promises would
     otherwise be held for the rest of the session; clearing them here also
     means re-opening the same exit later re-reads rather than replaying what
     it saw the first time. (QA #13) */
  useEffect(() => {
    exitBundleRef.current = null;
    exitOverviewRef.current = null;
    exitCoreRef.current = null;
    duesUsedBundleRef.current = false;
    duesFetchedForRef.current = null;
  }, [employee?.id]);

  const fetchRuns = async (fresh = false) => {
    if (!employee) { setRuns([]); return; }
    try {
      const data = fresh
        ? (await api.get('/hr-document-signatures', { params: { employee_id: employee.id } })).data
        : (await getExitBundle(employee.id)).runs;
      setRuns(Array.isArray(data) ? data : []);
    } catch {
      setRuns([]);
    }
  };
  useEffect(() => {
    if (!employee) { setRuns([]); return; }
    if (exitLoading) return;          // behind the exit record — see exitLoadedFor
    fetchRuns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id, exitLoading]);
  const runByTemplateId = useMemo(() => {
    const m = new Map<number, SignatureRun>();
    for (const r of runs) {
      const existing = m.get(r.template_id);
      if (!existing || r.id > existing.id) m.set(r.template_id, r);
    }
    return m;
  }, [runs]);

  /* Signers act in their own Inbox, not here, so an open exit panel never hears
     about a signature or a rejection. Re-read the runs when HR comes back to the
     tab, and poll lightly while a run is still in flight, so the status reflects
     without a hard refresh (#146). Both stop when the stage is left. */
  const anyRunInFlight = useMemo(
    () => runs.some(r => r.status === 'Pending' || r.status === 'In Progress'),
    [runs],
  );
  useEffect(() => {
    if (!employee || currentKey !== 'documents') return;
    const refresh = () => { if (document.visibilityState === 'visible') fetchRuns(true); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = anyRunInFlight ? window.setInterval(() => fetchRuns(true), 25000) : undefined;
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      if (timer) window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id, currentKey, anyRunInFlight]);

  /* Exit document SET — the ticked documents and the finalise lock, same as
     onboarding (kind=exit). Tick which exit documents this employee needs,
     finalise to freeze the requirement, re-open until the exit is complete. */
  const [docFinalized, setDocFinalized] = useState(false);
  const [docCanReopen, setDocCanReopen] = useState(false);
  const [docSelected, setDocSelected] = useState<Set<number>>(new Set());
  const [docSetLoaded, setDocSetLoaded] = useState(false);
  const [docSetBusy, setDocSetBusy] = useState(false);
  const applyDocSet = (d: any) => {
    const rows: any[] = Array.isArray(d?.templates) ? d.templates : [];
    setDocSelected(new Set(rows.filter(t => t.selected).map(t => Number(t.template_id))));
    setDocFinalized(!!d?.finalized);
    setDocCanReopen(!!d?.can_reopen);
    setDocSetLoaded(true);
  };
  const fetchDocSet = async (fresh = false) => {
    if (!employee) { setDocSetLoaded(false); return; }
    try {
      const data = fresh
        ? (await api.get(`/employees/${employee.id}/onboarding-doc-set`, { params: { kind: "exit" } })).data
        : (await getExitBundle(employee.id)).doc_set;
      applyDocSet(data);
    }
    catch { setDocSetLoaded(false); }
  };
  useEffect(() => {
    if (!employee) { setDocSetLoaded(false); return; }
    if (exitLoading) return;
    fetchDocSet();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id, exitLoading]);

  const toggleDocSelect = async (tid: number) => {
    if (docFinalized || docSetBusy || !employee) return;
    const next = new Set(docSelected);
    next.has(tid) ? next.delete(tid) : next.add(tid);
    setDocSelected(next);
    setDocSetBusy(true);
    try { const { data } = await api.put(`/employees/${employee.id}/onboarding-doc-set`, { template_ids: [...next] }, { params: { kind: 'exit' } }); applyDocSet(data); }
    catch (e: any) { toast.error('Could not update selection', e?.response?.data?.message || 'Please try again.'); fetchDocSet(true); }
    finally { setDocSetBusy(false); }
  };
  const finalizeDocSet = async () => {
    if (docSetBusy || !employee) return;
    setDocSetBusy(true);
    try { const { data } = await api.post(`/employees/${employee.id}/onboarding-doc-set/finalize`, {}, { params: { kind: 'exit' } }); applyDocSet(data); toast.success('Document set finalized', 'These are now the required exit documents for this employee.'); }
    catch (e: any) { toast.error('Could not finalize', e?.response?.data?.message || 'Please try again.'); }
    finally { setDocSetBusy(false); }
  };
  const reopenDocSet = async () => {
    if (docSetBusy || !employee) return;
    setDocSetBusy(true);
    try { const { data } = await api.post(`/employees/${employee.id}/onboarding-doc-set/reopen`, {}, { params: { kind: 'exit' } }); applyDocSet(data); toast.success('Document set re-opened', 'You can change the selection again.'); }
    catch (e: any) { toast.error('Could not re-open', e?.response?.data?.message || 'Please try again.'); }
    finally { setDocSetBusy(false); }
  };
  /* The required exit set = ticked templates; completion is measured against it. */
  const exitRequiredIds = useMemo(
    () => exitTemplates.filter(t => docSelected.has(t.id)).map(t => t.id),
    [exitTemplates, docSelected],
  );
  const exitDocsComplete = docSetLoaded && docFinalized
    && exitRequiredIds.every(id => runByTemplateId.get(id)?.status === 'Completed');

  const [generatedTplIds, setGeneratedTplIds] = useState<Set<number>>(new Set());
  const fetchGenerated = async (fresh = false) => {
    if (!employee) { setGeneratedTplIds(new Set()); return; }
    try {
      const data = fresh
        ? (await api.get('/hr-generated-documents', { params: { employee_id: employee.id } })).data
        : (await getExitBundle(employee.id)).generated;
      const ids = Array.isArray(data) ? data.map((d: any) => Number(d.template_id)) : [];
      setGeneratedTplIds(new Set(ids));
    } catch {
      setGeneratedTplIds(new Set());
    }
  };
  useEffect(() => {
    if (!employee) { setGeneratedTplIds(new Set()); return; }
    if (exitLoading) return;          // behind the exit record — see exitLoadedFor
    fetchGenerated();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id, exitLoading]);

  const [previewOpen, setPreviewOpen]     = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewTpl, setPreviewTpl]       = useState<ExitTemplate | null>(null);
  const [previewHtml, setPreviewHtml]     = useState<string>('');
  const [previewMissing, setPreviewMissing] = useState<string[]>([]);
  const [generating, setGenerating]       = useState(false);
  const [expandedDocs, setExpandedDocs]   = useState<Set<number>>(new Set());
  const toggleDoc = (id: number) =>
    setExpandedDocs(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const handleView = async (tpl: ExitTemplate) => {
    if (!employee) return;
    setPreviewTpl(tpl);
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      const { data } = await api.get(`/hr-document-templates/${tpl.id}/preview`, {
        params: { employee_id: employee.id },
      });
      setPreviewHtml((data?.content_html as string) || '<p style="color:#9ca3af;font-style:italic;">(empty template)</p>');
      setPreviewMissing(Array.isArray(data?.tokens_missing) ? data.tokens_missing : []);
    } catch (err: any) {
      toast.error('Could not load preview', err?.response?.data?.message || 'Please try again.');
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleGenerate = async (tpl: ExitTemplate) => {
    if (!employee || generating) return;
    setGenerating(true);
    try {
      const resp = await api.get(`/hr-document-templates/${tpl.id}/generate`, {
        params: { employee_id: employee.id },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(new Blob([resp.data], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(employee.name || 'employee').replace(/\s+/g, '-')}-${tpl.code || tpl.id}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      toast.success('Document generated', `${tpl.code || tpl.name || 'Document'} downloaded.`);
    } catch (err: any) {
      /* This route resolves employee data only. A template that also asks for
         custom fields is refused, and the modal is where they get entered. */
      const fields = await blobCustomFields(err);
      if (fields) {
        toast.error(`Fill ${fields.length} custom field${fields.length === 1 ? '' : 's'} first`, fields.join(', '));
        // Hand off to the generate modal — close the preview first, or it stacks
        // over the modal and the download looks like it did nothing (#145).
        setPreviewOpen(false);
        setGenTpl(tpl);
      } else {
        // Error bodies arrive as a Blob under responseType:'blob', so read the
        // message out rather than show a bare "try again" (#145).
        const msg = await blobMessage(err);
        toast.error('Could not generate', msg || 'Please try again.');
      }
    } finally {
      setGenerating(false);
    }
  };

  const [downloadingRunId, setDownloadingRunId] = useState<number | null>(null);
  const downloadSignedRun = async (run: { id: number; code?: string | null }) => {
    if (downloadingRunId !== null) return;
    setDownloadingRunId(run.id);
    try {
      const resp = await api.get(`/hr-document-signatures/${run.id}/download-pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([resp.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${run.code || `doc-${run.id}`}-signed.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Downloaded', 'Signed PDF saved.');
    } catch (err: any) {
      toast.error('Could not download', err?.response?.data?.message || 'Please try again.');
    } finally {
      setDownloadingRunId(null);
    }
  };

  const [remindingRunId, setRemindingRunId] = useState<number | null>(null);
  const sendReminder = async (run: SignatureRun) => {
    if (remindingRunId !== null) return;
    setRemindingRunId(run.id);
    try {
      // with_runs: the reply carries the runs list as GET /hr-document-signatures gives it after the reminder.
      const res = await api.post(`/hr-document-signatures/${run.id}/remind`, undefined, { params: { with_runs: 1 } });
      const signer = res?.data?.signer || run.signers?.[run.current_index]?.name || 'the current signer';
      toast.success('Reminder sent', `${signer} will see it in their Inbox.`);
      if (Array.isArray(res?.data?.runs)) setRuns(res.data.runs);
      else fetchRuns(true);   // after an action: current data, not the open bundle
    } catch (err: any) {
      const status = err?.response?.status;
      const msg = err?.response?.data?.message || 'Please try again.';
      toast.error(status === 429 ? 'Slow down' : 'Could not send reminder', msg);
    } finally {
      setRemindingRunId(null);
    }
  };

  const [genTpl, setGenTpl] = useState<ExitTemplate | null>(null);

  const [sendForTpl, setSendForTpl] = useState<ExitTemplate | null>(null);
  const [sending, setSending] = useState(false);
  const openSend = (tpl: ExitTemplate) => setSendForTpl(tpl);
  const confirmSend = async () => {
    if (!sendForTpl || !employee) return;
    setSending(true);
    try {
      // with_runs: the reply carries the runs list as GET /hr-document-signatures gives it after the send.
      const { data } = await api.post('/hr-document-signatures', {
        template_id: sendForTpl.id,
        employee_id: employee.id,
      }, { params: { with_runs: 1 } });
      toast.success('Sent for signing', `${data.code || data.template?.code || 'Document'} entered the workflow.`);
      setSendForTpl(null);
      if (Array.isArray(data?.runs)) setRuns(data.runs);
      else fetchRuns(true);
    } catch (err: any) {
      toast.error('Could not send', err?.response?.data?.message || 'Please try again.');
    } finally {
      setSending(false);
    }
  };

  const parseSigners = (raw: ExitTemplate['signers']): TplSigner[] => {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      try { const p = JSON.parse(raw); return Array.isArray(p) ? p : []; } catch { return []; }
    }
    return [];
  };

  const [validation, setValidation] = useState<boolean[]>([false, false, false, false, false]);
  const [draftSaving, setDraftSaving] = useState(false);
  const [completing, setCompleting]   = useState(false);
  const [profileLock, setProfileLock] = useState('Unlocked');
  const [exitCaseStatus, setExitCaseStatus] = useState('Open');
  const [hrSignOff, setHrSignOff] = useState('Pending');
  /* Blacklist decision, captured at final closure. Only posed where it can
     apply — an exit that skipped its notice, or a termination. A standard
     resignation never sees the field and saves null. */
  const [blacklisted, setBlacklisted]         = useState('No');
  const [blacklistReason, setBlacklistReason] = useState('');
  /* Has the blacklist answer been DECIDED — chosen by HR here, or loaded off a
     saved case? Only consulted for the exit types where the answer is HR's to
     give; a Termination overrides it (see below). */
  const blacklistDecidedRef = useRef(false);
  /* A TERMINATION ALWAYS blacklists — the answer is not HR's to give, so the
     dropdown below is locked to Yes rather than merely defaulted to it.
     A terminated employee can never be rehired from here (rehireBlockedReason
     refuses every termination), so "Terminated / Not Blacklisted" advertised a
     door that every rule downstream keeps shut.
     Unconditional, deliberately ignoring blacklistDecidedRef: with the control
     disabled there is no way to answer No, and a case SAVED as No before this
     rule existed has to be corrected on open rather than left contradicting
     the exit type. Mirrored by ExitController::applyTerminationBlacklist(). */
  const autoBlacklist = exitType === 'Termination';
  useEffect(() => {
    if (autoBlacklist) setBlacklisted('Yes');
  }, [autoBlacklist]);
  // The termination IS the reason, so HR is not held at the closing gate to
  // retype it — the server stamps it in words. A blacklist chosen on any other
  // exit type is a deliberate act and still has to be justified.

  /* Stage 1's progress is measured on what has been SAVED, not on what is
     currently typed into the form.
     Reading the live fields made the ring jump to 100% the moment a date was
     picked — including a date the save gate would reject — so the stage
     announced "Completed" while a validation error was on screen and nothing
     had been persisted. Committed here on load and on every successful save
     (Save Draft and Next Stage both go through saveStage1), which is exactly
     when the number is allowed to move. */
  const [committedS1, setCommittedS1] = useState({ reason: '', notice: '', lwd: '' });

  useEffect(() => {
    if (employee) {
      setStage(1);
      setStageStatus({ initiation: 'In Progress' });
    }
  }, [employee?.id]);

  useEffect(() => {
    if (!employee) return;
    let cancelled = false;
    getExitCore(employee.id)
      .then((b) => ({ data: b?.exit }))
      .then(({ data }) => {
        if (cancelled || !data) return;
        /* Drop any validation errors before the loaded values land.
           s1Errors was only ever cleared per-field on EDIT or by a successful
           save, so an error raised against an empty form — Next Stage pressed
           before the fetch returned, or a previous employee's case in the same
           mounted modal — stayed on screen against fields that now hold values.
           The result was a fully populated Stage 1 shouting "is required" at
           every field. */
        setS1Errors(new Set());
        setExitType(String(data.exit_type ?? ''));
        /* NULL on a saved termination means the case predates the question.
           Left null it settles as pay-in-lieu (same as the server), so the
           case renders exactly as it did before this field existed. */
        setNoticeChoice(
          data.notice_payment_choice === 'pay' || data.notice_payment_choice === 'no_pay'
            ? data.notice_payment_choice
            : null,
        );
        setReasonForExit(String(data.reason_for_exit ?? ''));
        setNoticeDate(data.notice_date ? String(data.notice_date) : '');
        setLwd(data.last_working_day ? String(data.last_working_day) : '');
        loadedNoticeRef.current = data.notice_date ? String(data.notice_date) : '';
        loadedLwdRef.current    = data.last_working_day ? String(data.last_working_day) : '';
        // What's on the server IS the committed state — an exit reopened
        // mid-way shows the progress it was actually saved with.
        setCommittedS1({
          reason: String(data.reason_for_exit ?? '').trim(),
          notice: data.notice_date ? String(data.notice_date) : '',
          lwd:    data.last_working_day ? String(data.last_working_day) : '',
        });
        setReportingManagerId(data.reporting_manager_id ?? null);
        setReportingManagerName(data.reporting_manager?.display_name || '');
        setReportingManagerDisabled(!!data.reporting_manager?.disabled);
        setComments(String(data.comments ?? ''));
        // No fallback default — an exit saved without an assessment reopens
        // blank, mirroring the initial state above.
        setBusinessImpact(String(data.business_impact ?? ''));
        setReplacementNeeded(String(data.replacement_required ?? ''));

        if (Array.isArray(data.clearances) && data.clearances.length) {
          setClearances(data.clearances.map((c: any) => ({
            checked: !!c?.checked,
            status: String(c?.status ?? 'Pending'),
          })));
        }
        if (data.asset_returns && typeof data.asset_returns === 'object') {
          setAssetReturns(data.asset_returns as Record<number, { checked: boolean; status: string }>);
        }
        setHandoverNotes(String(data.handover_notes ?? ''));
        setDocsReleased(!!data.documents_released);

        if (Array.isArray(data.validation) && data.validation.length) {
          setValidation(data.validation.map((v: any) => !!v));
        }
        setProfileLock(String(data.profile_lock ?? 'Unlocked'));
        setExitCaseStatus(String(data.exit_case_status ?? 'Open'));
        setHrSignOff(String(data.hr_sign_off ?? 'Pending'));
        /* A saved answer is the decided one. Nothing saved yet → leave it to
           the termination default below, which is why this only latches the
           ref when the server actually holds a value. */
        if (data.blacklisted != null && String(data.blacklisted) !== '') {
          setBlacklisted(String(data.blacklisted) === 'Yes' ? 'Yes' : 'No');
          blacklistDecidedRef.current = true;
        }
        setBlacklistReason(String(data.blacklist_reason ?? ''));

        if (data.stage_status && typeof data.stage_status === 'object') {
          setStageStatus(normaliseStageStatus(data.stage_status));
        }
        // Clamped against the widest possible list here; the effect below
        // trims it to the real length once the exit type resolves the stages.
        const savedStage = Number(data.current_stage);
        if (savedStage >= 1 && savedStage <= 6) setStage(savedStage);

        /* Monthly GROSS resolved from the salary structure (or the annual
           fallback) server-side — feeds the settlement prefill (#82, #130).
           Falls back to monthly_basic only for an exit record saved before the
           API carried a gross, so an older case still prices off something
           rather than showing ₹0. */
        const mg = Number(data.monthly_gross);
        const mb = Number(data.monthly_basic);
        const monthlyForNotice = Number.isFinite(mg) && mg > 0
          ? mg
          : (Number.isFinite(mb) && mb > 0 ? mb : null);
        setServerMonthlyGross(monthlyForNotice);

        // Notice-period settlement + FnF. The basis is no longer loaded — it's
        // always monthly gross now, so a stored 'basic' must not resurrect.
        setSettleStatus(String(data.notice_settlement_status ?? 'NA'));
        setNoticePayment(data.notice_payment && typeof data.notice_payment === 'object' ? data.notice_payment : null);
        const savedFnf = data.fnf && typeof data.fnf === 'object' ? data.fnf : null;
        setFnf(savedFnf);
        /* Every blank the wizard saves comes BACK as null, not '': Laravel's
           global ConvertEmptyStringsToNull middleware rewrites '' → null on the
           way in, all the way through the nested fnf blob. Spreading that
           straight over the '' defaults put null into a controlled <input
           value>, which React warns about and — worse — silently flips the
           field to UNCONTROLLED, so the box stopped tracking state. Coerce
           every value back to a string on the way out of the payload. */
        if (savedFnf?.lines) setFnfLines({ ...FNF_LINES_EMPTY, ...strValues(savedFnf.lines) });
        if (savedFnf?.meta) {
          const rawMeta = savedFnf.meta && typeof savedFnf.meta === 'object' ? savedFnf.meta : {};
          const { payStatus: _ignored, ...restMeta } = rawMeta as Record<string, any>;
          setFnfMeta({ approval: '', payMode: 'Bank Transfer (NEFT)', payDate: '', ...strValues(restMeta) });
          // Initialise whether this F&F was already recorded as paid on the
          // server. Backwards-compatible: if the server stored approval +
          // payDate, treat that as already paid.
          setFnfMarkedPaid(Boolean(rawMeta.approval === 'Approved' && rawMeta.payDate));
        }
        /* The saved monthly figure wins — HR may have typed it — EXCEPT when it
           is exactly the monthly BASIC while a gross is on file. A case worked
           before #130 stored the basic that the old prefill put there, and
           reopening it re-applied that stored basic over the gross the server
           now resolves, so the card went back to ₹15,000 → ₹500/day. There is
           no flag separating "HR typed this" from "the old prefill wrote it",
           so the basic-and-a-different-gross-exists shape is the signal: a
           deliberate HR override that happens to equal the basic to the paisa
           is vanishingly unlikely, and re-pricing it on gross is the correct
           answer for it anyway. Any other saved figure is left untouched. */
        const savedMonthly = Number(savedFnf?.monthly);
        const staleBasicPrefill = Number.isFinite(savedMonthly) && savedMonthly > 0
          && Number.isFinite(mb) && mb > 0 && Math.abs(savedMonthly - mb) < 0.01
          && Number.isFinite(mg) && mg > 0 && Math.abs(mg - mb) >= 0.01;
        if (savedFnf?.monthly && !String(savedFnf.monthly).startsWith('0') && !staleBasicPrefill) {
          setMonthlyAmount(String(savedFnf.monthly));
        } else if (staleBasicPrefill) {
          setMonthlyAmount(String(mg));
        }
        setFnfDoc(savedFnf?.attachment?.name
          // Older rows stored only `path`; resolveFileUrl handles both a
          // "/storage/…" url and a bare disk-relative path.
          ? { name: savedFnf.attachment.name, url: resolveFileUrl(savedFnf.attachment.url || savedFnf.attachment.path) }
          : null);

        // The type is answered BEFORE this modal opens (the list routes both
        // Initiate and Continue through the picker when it's missing), so the
        // wizard never has to pop a question over itself.

        exitBaselineArmedRef.current = true;
      })
      .catch(() => {  })
      /* Opens the gate: the skeleton comes down and the document lookups,
         the signature runs and the direct-report count all go out now.
         In .finally so a failed load still releases them — a 500 here must not
         leave the wizard stuck on a skeleton forever. */
      .finally(() => { if (!cancelled) setExitLoadedFor(employee.id); });
    return () => { cancelled = true; };
  }, [employee?.id]);

  // The COMPLETE list of everything that blocks "Complete Exit" — surfaced both
  // in the Stage-4 panel AND enforced in completeExit(), so the user sees every
  // blocker at once instead of hitting them one toast at a time.
  const exitPending = useMemo(() => {
    const CLR = ['Manager', 'IT', 'Admin', 'Finance', 'Legal / Compliance'];
    const CHK = ['All clearances obtained', 'All assets handed over', 'All access revoked', 'Exit documents signed', 'Exit interview completed'];
    const items: string[] = [];

    // 1. The last working day must have arrived.
    if (!lwdReached) {
      items.push(lwd ? `Last working day not yet reached (${fmtDateShort(lwd)})` : 'Last working day not set');
    }

    // 2. The reporting manager must be active (not disabled / exited).
    if (reportingManagerDisabled) {
      items.push('Reporting manager is disabled / exited — change it on the employee record');
    }

    // 2a. …and this employee must not still BE a reporting manager. Closing the
    //     exit disables their login, which would strand everyone reporting to
    //     them. Cleared from the Reporting Manager Dependency panel below.
    if (directReportCount > 0) {
      items.push(`${directReportCount} employee${directReportCount > 1 ? 's' : ''} still report${directReportCount > 1 ? '' : 's'} to this employee — assign them a new reporting manager`);
    }

    // 2b. The notice-period settlement has to have been closed out — money
    //     recovered and approved, or paid in full. Mirrored server-side in
    //     ExitController::complete().
    if (effSettleStatus === 'Pending') {
      items.push(settlement === 'recover'
        ? `Notice-period recovery of ${fmtMoney(settle.amount)} not verified — approve it in Notice Period Payment`
        : `Notice-period payment of ${fmtMoney(settle.amount)} not disbursed — settle it in Full & Final Settlement`);
    } else if (effSettleStatus === 'Rejected') {
      items.push('Notice-period payment was rejected — record a fresh payment and approve it');
    }

    // 2c. The Full & Final settlement has to be approved and disbursed. A
    //     leaver is dropped from the regular payroll run for their exit month,
    //     so closing the case with F&F outstanding would leave them unpaid.
    //     Skipped entirely when there is nothing to settle — an empty F&F has
    //     no approval and no payment to wait for, and listing them as
    //     outstanding would block Complete Exit permanently.
    //     Also skipped when no settlement is DUE (probation + under the
    //     minimum service): there is no F&F to approve or pay, and listing it
    //     would block Complete Exit on a payment that will never be made.
    if (!noSettlementDue && !fnfNothingToSettle) {
      if (fnfMeta.approval !== 'Approved') {
        items.push('Full & Final settlement not approved by the finance controller');
      } else if (!fnfPaid) {
        items.push('Full & Final settlement approved but no payment date recorded');
      }
    }

    // 3. Every assigned asset must be Handed Over (Pending / Not Returned block).
    const assignedAssets: { id: number; label: string }[] = [];
    if (employee?.laptopAsset) assignedAssets.push({ id: employee.laptopAsset.id, label: employee.laptopAsset.asset_name });
    if (employee?.mobileAsset) assignedAssets.push({ id: employee.mobileAsset.id, label: employee.mobileAsset.asset_name });
    for (const a of employee?.otherAssets || []) assignedAssets.push({ id: a.id, label: a.asset_name });
    const assetsPending = assignedAssets.filter(a => (assetReturns[a.id]?.status ?? 'Pending') !== 'Handed Over');
    if (assetsPending.length) {
      items.push(`${assetsPending.length} asset${assetsPending.length > 1 ? 's' : ''} not handed over`);
    }

    // 4. Every matched exit document must be fully signed — unless documents
    //    are not released for this exit at all, in which case none were issued
    //    and none can ever come back signed.
    // Required = the finalized ticked set (not every matched template).
    // docsReleased mirrors the gate in handleComplete — see the note there.
    if (docsReleased && !noSettlementDue && docSetLoaded && !docFinalized && exitTemplates.length > 0) {
      items.push('Exit document set not finalized');
    } else if (docsReleased && !noSettlementDue) {
      const unsigned = exitRequiredIds.filter(id => runByTemplateId.get(id)?.status !== 'Completed');
      if (unsigned.length) items.push(`${unsigned.length} exit document${unsigned.length > 1 ? 's' : ''} not fully signed`);
    }

    // 5. Every departmental clearance must be approved.
    clearances.forEach((c, i) => { if (c.status !== 'Approved') items.push(`${CLR[i]} clearance — ${c.status || 'Pending'}`); });

    // 4. Every final-validation checklist item must be ticked.
    validation.forEach((v, i) => { if (!v) items.push(CHK[i]); });

    // 5. HR Final Sign-off must be Approved (Rejected / Pending block).
    if (hrSignOff !== 'Approved') items.push(`HR final sign-off — ${hrSignOff === 'Rejected' ? 'Rejected' : 'Pending'}`);

    // 6. Blacklisting someone needs a reason on record — it blocks re-hire, so
    //    a bare "Yes" with no justification must not close the case.
    if (blacklistApplies && blacklisted === 'Yes' && !blacklistReason.trim() && !autoBlacklist) {
      items.push('Blacklist reason is required when blacklisting an employee');
    }

    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lwdReached, lwd, reportingManagerDisabled, directReportCount, employee, assetReturns, exitTemplates, runByTemplateId, clearances, validation, hrSignOff, effSettleStatus, settlement, settle.amount, fnfMeta.approval, fnfPaid, fnfNothingToSettle, noSettlementDue, blacklistApplies, blacklisted, blacklistReason, docFinalized, docSetLoaded, exitRequiredIds, docsReleased]);

  /* Direct-report COUNT, refreshed whenever the wizard opens and after each
     reassignment. Loaded up-front rather than on the closure stage so the
     blocker appears in the pending list from the start — HR can clear it while
     working through the earlier stages instead of discovering it at the gate.

     count_only, because up-front is exactly where the full payload hurt: the
     unfiltered call builds a replacement-manager pool out of every employee in
     the tenant (~37 KB, seconds on a real roster) and this caller reads a single
     number off it. The pool belongs to ReportingManagerDependencyModal, which
     only mounts on the closure stage — so the expensive half now happens there
     and nowhere else. */
  const loadDirectReports = useCallback((fresh = false) => {
    if (!employee) return;
    /* `fresh` goes straight to the endpoint and drops the memoised bundle.
       Without it the reassignment's own refresh replayed the promise captured
       when the wizard opened — so Complete Exit stayed disabled, still naming
       reports that had just been moved, until the page was reloaded. The
       bundle is cleared too, so nothing else serves that stale count either. */
    if (fresh) { exitOverviewRef.current = null; exitCoreRef.current = null; }
    const src = fresh
      ? api.get(`/employees/${employee.id}/exit/direct-reports`, { params: { count_only: 1 } })
          .then(r => r.data ?? {})
          .catch(() => ({}))
      : getExitOverview(employee.id).then((b) => b?.direct_reports ?? {});
    src
      .then((d: any) => setDirectReportCount(Array.isArray(d?.reports) ? d.reports.length : 0))
      .catch(() => setDirectReportCount(0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id]);

  // Also clears the sitting's confirmation state — a different employee's exit
  // must not open showing the previous one's reassignments.
  useEffect(() => {
    setRmReassigned(false);
    if (exitLoading) return;          // behind the exit record — see exitLoadedFor
    loadDirectReports();
  }, [loadDirectReports, exitLoading]);

  /* Payments the EMPLOYEE submitted from their own Payroll Details tab, loaded
     when the recovery stage is opened. MUST stay above the early return below —
     a hook after it is called conditionally, which breaks the hook order the
     moment `employee` goes from null to set. */
  const loadEmployeePayments = useCallback(() => {
    if (!employee) return;
    setEmpPayLoading(true);
    getExitOverview(employee.id)
      .then((b) => setEmpPayments(b?.notice_payment?.data?.payments ?? []))
      .catch(() => setEmpPayments([]))
      .finally(() => setEmpPayLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id]);

  useEffect(() => {
    if (currentKey === 'notice_payment') loadEmployeePayments();
  }, [currentKey, loadEmployeePayments]);

  const savedExitRef = useRef<Record<string, any> | null>(null);
  const exitBaselineArmedRef = useRef(false);
 
  const buildExitPayloadRef = useRef<() => Record<string, any>>(() => ({}));

  useEffect(() => {
    if (!exitBaselineArmedRef.current || exitLoading) return;
    const t = setTimeout(() => {
      savedExitRef.current = buildExitPayloadRef.current();
      exitBaselineArmedRef.current = false;
    }, 0);
    return () => clearTimeout(t);
  });

  if (!employee) return null;

  const statusOf = (k: StageKey): StageStatus => stageStatus[k] || (k === currentKey ? 'In Progress' : 'Pending');

  /* A date rule is currently broken on Stage 1. These are the same two flags
     saveStage1() refuses on, so "the stepper says incomplete" and "the save
     will be rejected" can never disagree. */
  const stage1HasDateError = noticeDateInvalid || lwdInvalid;

  const rawStagePct = (n: StageKey): number => {
    if (n === 'initiation') {
      /* Only the fields HR actually FILLS IN on this stage — it must read 0%
         on a freshly opened exit.

         Two were counted that HR never enters, which is where the phantom
         "50% with an empty form" came from:
           · exitType — answered in the type picker BEFORE this modal opens
             (the list routes both Initiate and Continue through it), so it is
             always already set and the stage could never start at zero.
           · reportingManagerId — read-only, populated from the employee
             record; the field on screen is disabled.

         Notice Start Date was missing even though saveStage1() requires it.
         The set now mirrors that required list exactly (minus exitType), so
         100% here means "Save & Next will pass" rather than an unrelated
         count. Business Impact / Replacement Required stay OUT: they are
         optional, and counting them would stop the stage ever reaching 100%
         for HR who legitimately skip them.

         Measured on committedS1 — the SAVED values — not on the live fields.
         Picking a date no longer moves the ring; Save Draft / Next Stage do,
         and both run the same validation gate first. */
      const items = [
        !!committedS1.reason.trim(),
        !!committedS1.notice.trim(),
        !!committedS1.lwd.trim(),
      ];
      const pct = Math.round((items.filter(Boolean).length / items.length) * 100);
      /* An unsaved edit that breaks a date rule pulls a previously-complete
         stage back off 100%. Without this, a case saved valid and then edited
         to an invalid last working day would keep claiming "Completed" while
         the error sits on screen — the report's exact complaint, just one save
         later. Held at 99 rather than recomputed: the saved work is still
         there, it simply isn't finished until the error is cleared. */
      return pct === 100 && stage1HasDateError ? 99 : pct;
    }
    // The notice recovery is binary: collected and approved, or not.
    if (n === 'notice_payment') {
      return effSettleStatus === 'NA' || effSettleStatus === 'Settled' ? 100 : 0;
    }
    // F&F needs finance approval AND the payment recorded before it's done —
    // UNLESS there is nothing to settle at all. With every line at zero there
    // is no payment to approve and none to record, so the two-step measure
    // could never move past 0% and the stage sat "In Progress" forever,
    // blocking the case on work that does not exist.
    if (n === 'fnf') {
      // No settlement is owed at all (probation + under the minimum service).
      // Same zero-denominator reasoning as fnfNothingToSettle below it.
      if (noSettlementDue) return 100;
      if (fnfNothingToSettle) return 100;
      const done = (fnfMeta.approval === 'Approved' ? 1 : 0) + (fnfPaid ? 1 : 0);
      return Math.round((done / 2) * 100);
    }
    if (n === 'clearance') {
      const assetIds  = Object.keys(assetReturns);
      const assetDone = assetIds.filter(k => assetReturns[Number(k)]?.status === 'Handed Over').length;
      const clrDone   = clearances.filter(c => c.status === 'Approved').length;
      const notesDone = handoverNotes.trim() ? 1 : 0;
      const total = assetIds.length + clearances.length + 1;
      const done  = assetDone + clrDone + notesDone;
      return total === 0 ? 0 : Math.round((done / total) * 100);
    }
    if (n === 'documents') {
      /* Documents are not released for this exit — nothing to generate, send
         or sign, so the stage holds no work.
         !docsReleased belongs here for the same reason, and without it the
         stage stuck at 90%: the cap below only lifts on finalising, and
         finalising is disabled while the release switch is off. Every other
         stage read Completed while this one sat at 90% and completion failed
         with "1 stage not complete" — the deadlock the total === 0 note below
         warns about, arrived at by a different road. (QA #15) */
      if (noSettlementDue || !docsReleased) return 100;
      const total = exitTemplates.length;
      /* Documents ARE released (the switch is on) but no exit document is
         available/configured for this employee — the HR asked for documents and
         there are none, so the stage is genuinely unfinished: 0%, not 100
         (#201). The stage already reads "In Progress" here, so completion was
         blocked all along; this only stops the ring from contradicting that by
         showing 100%. The escape is to turn the release switch OFF (nothing to
         do → 100 / Completed via the !docsReleased + effStatusOf paths) — so
         this does not deadlock the way the old 100 guarded against (that case
         was !docsReleased, handled above and unchanged). */
      if (total === 0) return 0;
      // Measured against the FINALISED ticked set — signing + the finalise step.
      // Before finalising, the stage is at most "in progress".
      if (docSetLoaded && !docFinalized) {
        const sent = exitRequiredIds.filter(id => runByTemplateId.has(id)).length;
        const base = exitRequiredIds.length || exitTemplates.length;
        return base === 0 ? 50 : Math.min(90, Math.round((sent / base) * 90));
      }
      const req = exitRequiredIds.length;
      if (req === 0) return 100;
      const done = exitRequiredIds.filter(id => runByTemplateId.get(id)?.status === 'Completed').length;
      return Math.round((done / req) * 100);
    }
    if (n === 'closure') {
      // Final actions expose only HR Final Sign-off, which is the single
      // completion gate. (Employee Status used to sit beside it; it decided
      // nothing and was removed — see the Final Actions row.)
      const validationDone = validation.filter(Boolean).length;
      const finalsDone = (hrSignOff === 'Approved' ? 1 : 0);
      const total = validation.length + 1;
      return Math.round(((validationDone + finalsDone) / total) * 100);
    }
    return 0;
  };

  /* Has the wizard actually got to this stage? A stage counts as reached once
     HR is on it or past it, or it carries a status saved in an earlier session.

     Stages that DERIVE their completion from data which is already settled
     before HR arrives would otherwise report 100% from the moment the modal
     opens: a probation exit owes no notice recovery, so Notice Period Payment
     measured "nothing outstanding" and sat there as Completed / 100% while
     Stage 1 was still an empty form. The percentage is meant to describe work
     HR has done, so a stage nobody has opened yet reads Pending / 0% however
     satisfied its own measure happens to be. Reaching it flips it to whatever
     the measure genuinely says — including straight to 100%. */
  const reachedStage = (n: StageKey): boolean => {
    const num = stages.find(s => s.key === n)?.num ?? 1;
    return num <= stage || !!stageStatus[n];
  };

  const effStatusOf = (n: StageKey): StageStatus => {
    if (!reachedStage(n)) return 'Pending';
    /* Neither settlement nor documents apply to this exit, so both stages are
       finished the moment HR reaches them. Placed ABOVE the per-stage measures
       below, which would otherwise hold them In Progress waiting on a payment
       that is not owed and signatures on documents that are not issued. */
    if (noSettlementDue && (n === 'fnf' || n === 'documents')) return 'Completed';
    /* Documents not released is the same "signatures on documents that are not
       issued" case the note above describes — it just arrives by the switch
       rather than by probation. Without it the stage read 100% (rawStagePct
       already exempts this) while its STATUS stayed In Progress, and completion
       gates on status: "1 stage not complete — Exit Documents Management
       (100%)", a percentage and a verdict contradicting each other.
       'documents' only; the F&F is money and owes nothing to this switch. */
    if (!docsReleased && n === 'documents') return 'Completed';
    // Clearance & Handover — only complete when EVERY clearance is approved AND
    // EVERY assigned asset is handed over. A stale persisted "Completed" must
    // not show 100% while clearances/assets are still pending.
    if (n === 'clearance') {
      const allClr = clearances.every(c => c.status === 'Approved');
      const assetIds: number[] = [];
      if (employee?.laptopAsset) assetIds.push(employee.laptopAsset.id);
      if (employee?.mobileAsset) assetIds.push(employee.mobileAsset.id);
      for (const a of employee?.otherAssets || []) assetIds.push(a.id);
      const allAssets = assetIds.every(id => (assetReturns[id]?.status ?? 'Pending') === 'Handed Over');
      if (!allClr || !allAssets) {
        return (n === currentKey || rawStagePct('clearance') > 0 || stageStatus.clearance === 'In Progress') ? 'In Progress' : 'Pending';
      }
    }
    // Exit Documents is complete once the set is FINALISED and every TICKED
    // document is signed (the finalised set is the requirement, not every
    // matched template). Sending one (Pending/In Progress) doesn't flip to 100%.
    if (n === 'documents') {
      if (!exitDocsComplete) {
        const anySent = exitRequiredIds.some(id => runByTemplateId.has(id));
        return (n === currentKey || anySent || docFinalized || rawStagePct('documents') > 0 || stageStatus.documents === 'In Progress') ? 'In Progress' : 'Pending';
      }
    }
    // A settlement stage is only complete once the money is accounted for.
    if (n === 'notice_payment' && effSettleStatus !== 'NA' && effSettleStatus !== 'Settled') {
      return 'In Progress';
    }
    if (n === 'fnf' && rawStagePct('fnf') < 100) {
      return 'In Progress';
    }
    // Final Deactivation & Closure is only complete when there are NO
    // outstanding blockers — it can't show 100% while earlier stages (assets,
    // clearances, documents, sign-off, last working day) are unfinished.
    if (n === 'closure' && exitPending.length > 0) {
      return (n === currentKey || rawStagePct('closure') > 0 || stageStatus.closure === 'In Progress') ? 'In Progress' : 'Pending';
    }
    /* A stage is Completed only when its OWN measure says so.
       `stageStatus[n]` is stamped 'Completed' by Save & Next / markStageCompleted,
       and letting that stamp alone win meant simply moving on jumped a
       part-filled stage straight to 100% — a 75% stage read as done the moment
       you clicked Next (#54), which is exactly the reassurance the percentage
       is supposed to withhold.

       The stamp still carries intent: it keeps a stage the user has worked on
       out of 'Pending' (second line) even when nothing measurable landed yet.
       It just can no longer claim a completion the data doesn't support. */
    if (rawStagePct(n) === 100) return 'Completed';
    if (n === currentKey || rawStagePct(n) > 0
        || stageStatus[n] === 'In Progress' || stageStatus[n] === 'Completed') return 'In Progress';
    return 'Pending';
  };

  /* Percentage as SHOWN in the stepper. Same gate as the status above: a stage
     the wizard hasn't reached reads 0%, not its pre-satisfied measure. */
  const stagePctOf = (n: StageKey): number => {
    if (!reachedStage(n)) return 0;
    return effStatusOf(n) === 'Completed' ? 100 : rawStagePct(n);
  };

  const completed = stages.filter(s => effStatusOf(s.key) === 'Completed').length;
  const progressPct = Math.round((completed / stageCount) * 100);

  const advance = () => {
    if (stage < stageCount) {
      setStage(stage + 1);
      setStageStatus(prev => ({
        ...prev,
        [stages[stage].key]: prev[stages[stage].key] === 'Completed' ? 'Completed' : 'In Progress',
      }));
    }
  };
  const markStageCompleted = (k: StageKey) => {
    setStageStatus(prev => ({ ...prev, [k]: 'Completed' }));
  };
  const goBack = () => {
    if (stage > 1) {
      setStage(stage - 1);
      setStageStatus(prev => ({ ...prev, [stages[stage - 2].key]: 'In Progress' }));
    }
  };
  const buildExitPayload = () => ({
    exit_type:             exitType || null,
    notice_payment_choice: noticeChoice,
    reason_for_exit:       reasonForExit.trim() || null,
    notice_date:           noticeDate || null,
    last_working_day:      lwd || null,
    reporting_manager_id:  reportingManagerId,
    comments:              comments.trim() || null,
    business_impact:       businessImpact || null,
    replacement_required:  replacementNeeded || null,
    clearances,
    asset_returns:         assetReturns,
    handover_notes:        handoverNotes.trim() || null,
    documents_released:    docsReleased,
    validation,
    profile_lock:          profileLock || null,
    hr_sign_off:           hrSignOff || null,
    // Null when the question doesn't apply, so "not asked" stays distinct from
    // a genuine "No" (the server enforces the same rule). A termination sends
    // Yes from the constant, not from state — so a save fired in the render
    // before the lock-to-Yes effect settles can never post a stale No.
    blacklisted:           blacklistApplies ? (autoBlacklist ? 'Yes' : blacklisted) : null,
    blacklist_reason:      blacklistApplies && (autoBlacklist || blacklisted === 'Yes') ? (blacklistReason.trim() || null) : null,
    stage_status:          stageStatus,
    current_stage:         stage,

    // Notice-period settlement. The figures are recomputed from Stage 1 on
    // every save, so a date or salary edit can never leave a stale amount
    // attached to the exit.
    notice_days_required:     settle.required,
    notice_days_served:       settle.served,
    notice_days_unserved:     settle.unserved,
    notice_settlement_basis:  noticeBasis,
    notice_per_day_rate:      Math.round(settle.perDay * 100) / 100,
    notice_settlement_amount: settle.amount,
    notice_settlement_status: effSettleStatus,
    notice_payment:           noticePayment,
    // Every exit type carries an F&F now — the exit month's payroll is skipped
    // for a leaver, so this is where their salary and dues are settled.
    // Carry the uploaded document through — it is stored on this same blob
    // by a separate multipart call, so omitting it here would wipe it on
    // the next Save Draft.
    /* `earn` / `ded` travel alongside `net` so the server can tell a settlement
       with NOTHING in it from one where earnings and deductions merely cancel
       out — both net zero, but only the first skips the payment step. */
    fnf:                      { lines: fnfLines, meta: { ...fnfMeta }, net: fnfNet,
                                earn: fnfTotals.earn, ded: fnfTotals.ded, monthly: settle.monthly,
                                ...(fnf?.attachment ? { attachment: fnf.attachment } : {}) },
  });

  buildExitPayloadRef.current = buildExitPayload;
  /* What counts as "HR changed something on this stage" — and what does not.
     Everything stripped here moves on its own, with nobody typing.

     current_stage / stage_status are wizard PROGRESS. They sit in the payload
     and change on every Next, so diffing them made every stage look edited and
     the skip could never fire — which is why stages 2-5 still saved. (Same
     reason the employee form leaves wizard_step_completed out of its diff.)
     Progress still rides along on any save that does happen; a stage nobody
     touched has no progress worth recording.

     The notice_* figures and the fnf aggregates are RECOMPUTED, never typed:
     buildExitPayload derives them from the Stage-1 dates and the monthly basic,
     and that basic is itself prefilled FROM THE SERVER a beat after the record
     loads. They therefore shift once, on their own, just after the baseline is
     taken — which is what made merely opening Full & Final ask for a save.
     Their inputs are all still diffed, so a genuine edit saves and refreshes
     them; nothing is lost by ignoring the outputs.

     fnf.lines.basic is the exit-month salary the payroll engine computes, and
     its field is rendered read-only — it can never be an HR edit either. */
  const diffableExit = (p: Record<string, any>): Record<string, any> => {
    const {
      current_stage: _stage, stage_status: _status,
      notice_days_required: _req, notice_days_served: _srv, notice_days_unserved: _uns,
      notice_per_day_rate: _rate, notice_settlement_amount: _amt, notice_settlement_basis: _basis,
      fnf, ...rest
    } = p;
    if (!fnf || typeof fnf !== 'object') return rest;
    const { net: _net, earn: _earn, ded: _ded, monthly: _monthly, lines, ...fnfRest } = fnf as any;
    const { basic: _computed, ...linesRest } = (lines ?? {}) as Record<string, any>;
    return { ...rest, fnf: { ...fnfRest, lines: linesRest } };
  };

  /* Keys whose value differs from the baseline. JSON per key because several
     of them are objects or arrays (clearances, asset_returns, fnf, …) that a
     === would call different on every render. */
  const changedExitKeys = (base: Record<string, any>, next: Record<string, any>): string[] =>
    Object.keys(next).filter(k => JSON.stringify(base[k]) !== JSON.stringify(next[k]));

  /** True when this payload carries nothing HR actually changed. */
  const isExitUnchanged = (payload: Record<string, any>): boolean => {
    const base = savedExitRef.current;
    // No baseline yet — never skip. An unknown server state must be written.
    if (!base) return false;
    return changedExitKeys(diffableExit(base), diffableExit(payload)).length === 0;
  };

  /** Record what the server now holds, for the next diff. */
  const commitExitBaseline = (payload: Record<string, any>) => {
    savedExitRef.current = { ...(savedExitRef.current ?? {}), ...payload };
  };

  const persistDraft = async (opts?: { silent?: boolean }): Promise<boolean> => {
    if (!employee || draftSaving) return false;
    const payload = buildExitPayload();

    if (isExitUnchanged(payload)) {
      if (!opts?.silent) toast.info('Nothing to save', 'No changes were made on this stage.');
      return true;
    }

    setDraftSaving(true);
    try {
      await api.put(`/employees/${employee.id}/exit`, payload, EXIT_SAVE_LITE);
      commitExitBaseline(payload);
      if (!opts?.silent) toast.success('Draft saved', 'Your progress on this stage was saved.');
      return true;
    } catch (err: any) {
      toast.error('Could not save draft', err?.response?.data?.message || 'Please try again.');
      return false;
    } finally {
      setDraftSaving(false);
    }
  };

  /* Release switch persists on the spot — relying on a later Save Draft lost
     the choice on a hard refresh, which reloaded the stored (OFF) value (#148). */
  const toggleDocsRelease = async (next: boolean) => {
    if (!fnfSettled || releaseSaving || !employee) return;
    const prev = docsReleased;
    setDocsReleased(next);
    setReleaseSaving(true);
    try {
      const payload = { ...buildExitPayload(), documents_released: next };
      await api.put(`/employees/${employee.id}/exit`, payload, EXIT_SAVE_LITE);
      commitExitBaseline(payload);
    } catch (err: any) {
      setDocsReleased(prev);
      toast.error('Could not update release', err?.response?.data?.message || 'Please try again.');
    } finally {
      setReleaseSaving(false);
    }
  };

  const completeExit = async () => {
    if (!employee || completing) return;

    // Can't finalise before the employee's last working day has arrived.
    if (!lwdReached) {
      toast.error(
        'Exit can’t be completed yet',
        lwd
          ? `You can complete this exit on or after the last working day (${fmtDateShort(lwd)}).`
          : 'Set the last working day in Stage 1 first.',
      );
      setStage(1);
      return;
    }

    // Reporting manager must be active — block if disabled / exited.
    if (reportingManagerDisabled) {
      toast.error(
        'Reporting manager is disabled',
        'This employee’s reporting manager is disabled / has exited. Change the reporting manager on the employee record (Add / Edit Employee) first, then complete the exit.',
      );
      setStage(1);
      return;
    }

    // Every assigned asset must be Handed Over (Pending / Not Returned block).
    const assignedAssets: { id: number }[] = [];
    if (employee.laptopAsset) assignedAssets.push({ id: employee.laptopAsset.id });
    if (employee.mobileAsset) assignedAssets.push({ id: employee.mobileAsset.id });
    for (const a of employee.otherAssets || []) assignedAssets.push({ id: a.id });
    const assetsPending = assignedAssets.filter(a => (assetReturns[a.id]?.status ?? 'Pending') !== 'Handed Over');
    if (assetsPending.length) {
      toast.error(
        `Exit can't be completed — ${assetsPending.length} asset${assetsPending.length > 1 ? 's' : ''} not handed over`,
        'Mark every assigned asset as “Handed Over” in Clearance & Handover (Stage 2) before completing the exit.',
      );
      setStage(2);
      return;
    }

    /* HARD gate: the document set must be FINALISED and every TICKED exit
       document fully SIGNED before the exit can be finalised.
       …but only where a set can exist at all. This carried neither of the two
       exemptions the completion checklist above already applies, so it blocked
       exits it had no business blocking (QA #15):

         exitTemplates.length === 0 — no exit template matches this employee,
           so there is nothing to tick and docFinalized can NEVER become true.
           The exit was unfinishable, with a toast telling the user to go and
           finalize a set that does not exist.
         noSettlementDue — no documents are released for this exit, which is
           why rawStageStatus already reports 'documents' as Completed. The
           stage read 100% while this refused to pass it.

       The two checks are now one rule stated once, rather than a lenient
       version on the checklist and a strict one on the button. */
    /* docsReleased as well: with the release switch off, View and Send are
       disabled, so nothing in the set can be sent and nothing can ever come
       back signed. Requiring a finalized, fully-signed set then is a demand
       the screen itself refuses to let anyone meet. (QA #15) */
    const docSetApplies = docsReleased && !noSettlementDue && exitTemplates.length > 0;
    if (docSetApplies && docSetLoaded && !docFinalized) {
      toast.error('Exit can’t be completed — document set not finalized',
        'Tick the exit documents this employee needs and finalize the set in “Exit Documents Management” first.');
      setStage(3);
      return;
    }
    const unsignedDocs = !docSetApplies
      ? []
      : exitRequiredIds.filter(id => runByTemplateId.get(id)?.status !== 'Completed');
    if (unsignedDocs.length) {
      toast.error(
        `Exit can't be completed — ${unsignedDocs.length} document${unsignedDocs.length > 1 ? 's' : ''} not fully signed`,
        'Every selected exit document must be sent and signed by all required signatories first. Finish them in “Exit Documents Management”.',
      );
      setStage(3);
      return;
    }

    if (exitPending.length) {
      toast.error(
        `Exit can't be completed — ${exitPending.length} item${exitPending.length > 1 ? 's' : ''} pending`,
        exitPending.join('  •  '),
      );
      setStage(clearances.some(c => c.status !== 'Approved') ? 2 : 4);
      return;
    }

    /* FINAL gate (#81): every stage on the stepper must read Completed.
       The checks above are better error messages — they name the exact asset or
       document and jump to it — but they are a hand-maintained list, and a stage
       whose measure is not mirrored in `exitPending` could sit Pending while
       completion sailed straight past it. That is what let an exit close with
       "Stage 4 — Exit Documents Management" at Pending / 0%.
       Gating on the stage model itself means the rule is "all stages complete",
       stated once, and a new stage or a changed measure is covered without
       having to remember to add it here as well. */
    const incompleteStages = stages.filter(s => effStatusOf(s.key) !== 'Completed');
    if (incompleteStages.length) {
      toast.error(
        `Exit can't be completed — ${incompleteStages.length} stage${incompleteStages.length > 1 ? 's' : ''} not complete`,
        incompleteStages
          .map(s => `Stage ${s.num}: ${s.title} (${stagePctOf(s.key)}%)`)
          .join('  •  '),
      );
      setStage(incompleteStages[0].num);
      return;
    }

    setCompleting(true);
    try {
      await api.post(`/employees/${employee.id}/exit/complete`, buildExitPayload());
      markStageCompleted(currentKey);
      toast.success('Exit completed', `${employee.name} has been marked as exited and their login disabled.`);
      onCompleted?.();
      onClose();
    } catch (err: any) {
      toast.error('Could not complete exit', err?.response?.data?.message || 'Please try again.');
    } finally {
      setCompleting(false);
    }
  };

  const saveStage1 = async (): Promise<boolean> => {
    if (!employee || stage1Saving) return false;
    const missing: string[] = [];
    const errs = new Set<Stage1FieldKey>();
    if (!exitType.trim())      { missing.push('Exit Type');        errs.add('exitType'); }
    if (!reasonForExit.trim()) { missing.push(reasonLabel);         errs.add('reasonForExit'); }
    /* A termination cannot proceed without the Pay / No-Pay answer — it is what
       decides whether the F&F carries a notice amount. Normally supplied by the
       Initiate Exit picker; this catches a case opened before the question
       existed, reopened after the type was set some other way. */
    if (isTermination && !noticeChoice) { missing.push('Notice Period Payment'); errs.add('noticeChoice'); }
    /* Mandatory on every exit type, No-Pay termination included.
       The stage-1 progress ring already counts this field unconditionally, so a
       No-Pay termination could pass this gate at 67% and never reach 100% — the
       ring and the gate disagreed about the same field. No-Pay does not mean
       "no notice" either: settlementOf() scores it 'served', so the notice IS
       worked and only left out of Full & Final. (QA #144) */
    if (!noticeDate) { missing.push('Notice Start Date'); errs.add('noticeDate'); }
    if (!lwd)                  { missing.push('Last Working Day'); errs.add('lwd'); }
    if (missing.length) {
      setS1Errors(errs);
      toast.error(
        'Fill the required fields',
        missing.length === 1
          ? `${missing[0]} is required.`
          : `${missing.slice(0, -1).join(', ')} and ${missing.slice(-1)} are required.`,
      );
      return false;
    }
    setS1Errors(new Set());
    // Block when the assigned reporting manager is disabled/exited — HR must
    // reassign the manager on the employee record first (we don't pick one here).
    if (reportingManagerDisabled) {
      toast.error(
        'Reporting manager unavailable',
        'This employee’s reporting manager is disabled or has already exited. Change the reporting manager on the employee record (Add / Edit Employee) before continuing the exit.',
      );
      return false;
    }
    if (noticeDateInvalid || lwdInvalid) {
      toast.error(
        'Fix the highlighted dates',
        (() => {
          // The last-working-day rule depends on whether a notice is served,
          // so the message has to say the right thing for each exit type.
          const lwdMsg = noticeServed
            ? 'the last working day must be on/after the notice period end date'
            : settlement === 'pay_in_lieu'
              ? 'the last working day cannot be before the termination date'
              : 'the last working day cannot be before the notice start date';
          // Same split as the inline error: an immediate exit's floor is today,
          // not tomorrow, so it must not be told to pick a future date. (#126)
          const ndMsg = noNoticeExit
            ? 'the notice start date cannot be in the past on an immediate exit'
            : 'notice start date must be tomorrow or later';
          if (noticeDateInvalid && lwdInvalid) {
            return `${ndMsg.charAt(0).toUpperCase()}${ndMsg.slice(1)}, and ${lwdMsg}.`;
          }
          if (noticeDateInvalid) return `${ndMsg.charAt(0).toUpperCase()}${ndMsg.slice(1)}.`;
          return `${lwdMsg.charAt(0).toUpperCase()}${lwdMsg.slice(1)}.`;
        })(),
      );
      return false;
    }
    const stage1Payload = {
      exit_type:            exitType || null,
      notice_payment_choice: noticeChoice,
      reason_for_exit:      reasonForExit.trim() || null,
      notice_date:          noticeDate || null,
      last_working_day:     lwd || null,
      reporting_manager_id: reportingManagerId,
      comments:             comments.trim() || null,
      business_impact:      businessImpact || null,
      replacement_required: replacementNeeded || null,
    };

    /* Untouched — every validation above has already passed, so the stage is
       both valid and identical to what the server holds. Advance without the
       round trip. The commit below still runs: it is local progress state, and
       at this point it can only be re-setting the values it already has.

       Diffed against the same baseline as persistDraft but on THESE keys only,
       so an edit made on a later stage cannot make Stage 1 look dirty. */
    if (isExitUnchanged(stage1Payload)) {
      setCommittedS1({ reason: reasonForExit.trim(), notice: noticeDate, lwd });
      return true;
    }

    setStage1Saving(true);
    try {
      await api.put(`/employees/${employee.id}/exit`, stage1Payload, EXIT_SAVE_LITE);
      commitExitBaseline(stage1Payload);
      /* Only now does Stage 1's progress move. Everything above this line is a
         gate: required fields, the reporting-manager check and the date rules
         all return early, so an invalid form can never reach here — which is
         what stops the stage reading 100% while an error is displayed. */
      setCommittedS1({ reason: reasonForExit.trim(), notice: noticeDate, lwd });
      return true;
    } catch (err: any) {
      const fieldErrors = err?.response?.data?.errors;
      const firstFieldErr =
        fieldErrors && typeof fieldErrors === 'object'
          ? (Array.isArray(Object.values(fieldErrors)[0])
              ? (Object.values(fieldErrors)[0] as string[])[0]
              : String(Object.values(fieldErrors)[0]))
          : null;
      toast.error(
        'Could not save exit details',
        firstFieldErr || err?.response?.data?.message || err?.message || 'Please try again.',
      );
      return false;
    } finally {
      setStage1Saving(false);
    }
  };

  /**
   * Navigate to a stage from the sidebar stepper.
   *
   * Leaving Stage 1 runs the SAME gate as the Next Stage button — saveStage1()
   * validates the mandatory fields, surfaces the inline errors and toast, and
   * only then persists. The stepper used to be a plain `setStage`, so an exit
   * could be walked straight past Stage 1 with Reason / Notice Start Date /
   * Last Working Day still empty: the validation existed but guarded only one
   * of the two ways out.
   *
   * Only LEAVING stage 1 is gated. Coming back to it, and moving between any
   * later stages, is free — those have their own completion rules and blocking
   * navigation there would trap HR on a stage they cannot yet finish.
   */
  const goToStage = async (num: number, key: StageKey) => {
    if (num === stage) return;
    if (currentKey === 'initiation') {
      if (stage1Saving) return;             // a save is already in flight
      const ok = await saveStage1();
      if (!ok) return;                      // errors already shown by saveStage1
      markStageCompleted('initiation');
    }
    setStage(num);
    setStageStatus(prev => ({
      ...prev,
      [key]: prev[key] === 'Completed' ? 'Completed' : 'In Progress',
    }));
  };

  const current = stages[stage - 1] ?? stages[0];
  const isLastStage = stage === stageCount;

  /* HR's verdict on a payment the employee submitted. The endpoint also
     mirrors the decision onto the exit case, so the completion gate updates
     without a second save from here. */
  const decideEmployeePayment = async (id: number, verdict: 'approve' | 'reject') => {
    if (settleSaving) return;
    setSettleSaving(true);
    try {
      const { data } = await api.post(`/notice-payments/${id}/${verdict}`, {});
      toast.success(verdict === 'approve' ? 'Payment approved' : 'Payment rejected',
        data?.message || '');
      setSettleStatus(verdict === 'approve' ? 'Settled' : 'Rejected');
      if (verdict === 'approve') markStageCompleted('notice_payment');
      loadEmployeePayments();
    } catch (err: any) {
      toast.error('Could not record the decision', err?.response?.data?.message || 'Please try again.');
    } finally {
      setSettleSaving(false);
    }
  };

  /* ── Settlement actions ────────────────────────────────────────────────
     Recovery side: HR verifies what the employee paid, then approves it.
     Approving under the amount due is refused — a part payment doesn't
     settle the exit, and letting it through would close the case on money
     that was never collected. */
  const recordVerdict = async (verdict: 'approved' | 'rejected') => {
    if (!employee || settleSaving) return;
    const got = Number(rcv.amount) || 0;
    const ref = rcv.ref.trim();
    const missing: string[] = [];
    if (got <= 0) missing.push('Amount Received');
    if (!rcv.date)         missing.push('Payment Date');
    if (!rcv.bank.trim())  missing.push('Bank Name');
    if (!ref)              missing.push('UTR / Cheque Number');
    if (missing.length) {
      toast.warning('Complete the payment details', `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required.`);
      return;
    }
    const rcvDateProblem = paymentDateProblem(rcv.date);
    if (rcvDateProblem) { toast.warning('Check the payment date', rcvDateProblem); return; }
    if (verdict === 'approved' && got + 0.005 < settle.amount) {
      toast.warning('Amount is short',
        `${fmtMoney(got)} received against ${fmtMoney(settle.amount)} due — collect the balance, or reject this payment.`);
      return;
    }

    setSettleSaving(true);
    try {
      /* Goes through the payments endpoint rather than straight onto the exit
         JSON, so an HR-recorded payment writes the SAME row an employee
         submission would — otherwise it never appears in the employee's own
         Payment Details tab and they'd see "nothing submitted" against a
         settlement HR had already closed. */
      const { data } = await api.post(`/employees/${employee.id}/notice-payment/record`, {
        amount: got,
        payment_mode: rcv.mode,
        bank_name: rcv.bank.trim(),
        utr_cheque_number: ref,
        payment_date: rcv.date,
        remarks: rcv.remarks.trim() || null,
        verdict: verdict === 'approved' ? 'Approved' : 'Rejected',
      });
      setSettleStatus(verdict === 'approved' ? 'Settled' : 'Rejected');
      setNoticePayment({
        amount: got, date: rcv.date, mode: rcv.mode, bank: rcv.bank.trim(),
        ref, remarks: rcv.remarks.trim(), verdict,
      });
      toast.success(verdict === 'approved' ? 'Payment approved' : 'Payment rejected',
        data?.message || '');
      if (verdict === 'approved') markStageCompleted('notice_payment');
      setRcv({ amount: '', date: '', mode: 'UPI', bank: '', ref: '', remarks: '' });
      loadEmployeePayments();
    } catch (err: any) {
      const e = err?.response?.data;
      const first = e?.errors ? (Object.values(e.errors)[0] as string[])?.[0] : null;
      toast.error('Could not save', first || e?.message || 'Please try again.');
    } finally {
      setSettleSaving(false);
    }
  };

  /* Accepted F&F attachment types. Kept in step with the server's
     `mimes:pdf,jpg,jpeg,png` rule — the check below only saves the user a
     round-trip, it is not the guard. */
  const FNF_DOC_EXTS = ['pdf', 'jpg', 'jpeg', 'png'];
  /* Matches the server rule on /exit/fnf-attachment (max:5120). Checked HERE so
     the request is never made: past PHP's post_max_size the whole body is
     discarded, the server sees no file at all, and the only message it can give
     is a generic failure that says nothing about size. */
  const FNF_DOC_MAX_MB = 5;

  const uploadFnfDoc = async (file: File | null) => {
    if (!file || !employee || fnfDocUploading) return;

    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!FNF_DOC_EXTS.includes(ext)) {
      toast.error(
        'File type not allowed',
        'The Full & Final document must be a PDF, JPG or PNG file.',
      );
      return;
    }

    const mb = file.size / (1024 * 1024);
    if (mb > FNF_DOC_MAX_MB) {
      toast.error(
        'File is too large',
        `${file.name} is ${mb.toFixed(1)} MB. The maximum is ${FNF_DOC_MAX_MB} MB — compress it or upload a smaller scan.`,
      );
      return;
    }

    setFnfDocUploading(true);
    try {
      const fd = new FormData();
      fd.append('attachment', file);
      const { data } = await api.post(`/employees/${employee.id}/exit/fnf-attachment`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setFnfDoc({
        name: data?.attachment?.name || file.name,
        url: resolveFileUrl(data?.attachment?.url || data?.attachment?.path),
      });
      // Mirror onto the fnf blob too — buildExitPayload reads it from there,
      // so without this the next Save Draft would overwrite the upload.
      setFnf((prev: any) => ({ ...(prev || {}), attachment: data?.attachment }));
      toast.success('Document uploaded', data?.message || '');
    } catch (err: any) {
      const e = err?.response?.data;
      const first = e?.errors ? (Object.values(e.errors)[0] as string[])?.[0] : null;
      toast.error('Upload failed', first || e?.message || 'Please try again.');
    } finally {
      setFnfDocUploading(false);
    }
  };

  /* F&F disbursement. Every exit type ends here, since a leaver is dropped
     from the regular payroll run for their exit month. On a Termination this
     also settles the notice pay-in-lieu (the company owes it, and this is where
     it goes out); on the other types the notice settlement is either nil or was
     already closed at the Notice Period Payment stage. */
  const markFnfPaid = async () => {
    if (!employee || settleSaving) return;
    /* A settlement is paid ONCE. The button is hidden once approval and a
       payment date are both present, but this guard still prevents a stale view
       from re-submitting the same save. */
    if (fnfPaid) {
      toast.info('Already settled', 'This Full & Final settlement has already been recorded as paid.');
      return;
    }
    /* CBC #92 — not before the last working day. Re-checked here and not only
       on the disabled button: the date lives on Stage 1 and can be pushed out
       after this stage was opened, so the view can be stale by the time it is
       clicked. */
    if (fnfBeforeLwd) {
      toast.warning('Too early to settle',
        `The Full & Final can be paid from the last working day (${fmtDateShort(lwd)}) onwards.`);
      return;
    }
    if (!fnfDoc) {
      toast.warning('Full & Final document required',
        'Upload the signed F&F sheet or payment advice before marking the settlement paid.');
      return;
    }
    if (!fnfMeta.payDate) { toast.warning('Payment date required', 'Enter the date the payment was made.'); return; }
    const payDateProblem = paymentDateProblem(fnfMeta.payDate);
    if (payDateProblem) { toast.warning('Check the payment date', payDateProblem); return; }
    if (fnfMeta.approval !== 'Approved') {
      toast.warning('Finance approval pending', 'The finance controller must approve the settlement before it can be marked paid.');
      return;
    }
    if (!advancesAllComplete) {
      const refs = advancesIncomplete.map(a => a.reference || a.type).filter(Boolean).join(', ');
      toast.warning('Company advances not settled',
        `Settle / return (payments approved) / raise reimbursement for ${refs || 'the flagged advance(s)'} before marking the F&F paid.`);
      return;
    }
    // Only the pay-in-lieu money is settled BY this stage. A recovery is owned
    // by the Notice Period Payment stage, so don't overwrite its verdict here.
    const settlesNotice = settlement === 'pay_in_lieu' && settle.amount > 0;
    if (settlesNotice) {
      setSettleStatus('Settled');
    }
    setSettleSaving(true);
    try {
      /* Built once and reused as the new baseline — this is a deliberate write,
         never skipped, but what it sends IS what the server holds afterwards.
         Leaving the baseline stale here would make the next Next Stage think
         the F&F block still differs and save it again for nothing. */
      const paidPayload = {
        ...buildExitPayload(),
        ...(settlesNotice ? { notice_settlement_status: 'Settled' } : {}),
        fnf: { lines: fnfLines, meta: { ...fnfMeta, payStatus: 'Paid' }, net: fnfNet,
               earn: fnfTotals.earn, ded: fnfTotals.ded, monthly: settle.monthly,
               ...(fnf?.attachment ? { attachment: fnf.attachment } : {}) },
      };
      await api.put(`/employees/${employee.id}/exit`, paidPayload, EXIT_SAVE_LITE);
      commitExitBaseline(paidPayload);
        // Record that the settlement was explicitly marked paid.
        setFnfMarkedPaid(true);
      toast.success('Settlement recorded', settlesNotice
        ? `${fmtMoney(fnfNet)} F&F paid, including ${fmtMoney(settle.amount)} in lieu of notice.`
        : `${fmtMoney(fnfNet)} F&F marked paid.`);
      markStageCompleted('fnf');
    } catch (err: any) {
      toast.error('Could not save', err?.response?.data?.message || 'Please try again.');
    } finally {
      setSettleSaving(false);
    }
  };

  return (
    <>
    {/* One veil for every write this wizard makes — a stage save, a draft,
        the settlement, or the final Complete Exit. Named per action so the
        label says which one is running rather than a generic wait. */}
    {!!employee && (stage1Saving || draftSaving || advancingStage || settleSaving || completing) && (
      <FullPageLoader label={
        completing ? 'Completing exit…'
        : settleSaving ? 'Saving settlement…'
        : draftSaving ? 'Saving draft…'
        : 'Saving…'
      } />
    )}
    <Modal isOpen={!!employee} toggle={onClose} centered size="xl" backdrop="static" contentClassName="border-0 ep-modal">
      <ModalBody className="p-0" style={{ borderRadius: 16, overflow: 'hidden' }}>
        <div className="ep-head">
          <div className="ep-head-top">
            <span className="ep-head-avatar" style={{ background: `linear-gradient(135deg, ${employee.accent}, ${employee.accent}cc)` }}>
              {employee.initials}
            </span>
            <div className="ep-head-text">
              <div className="ep-head-title-row">
                <div className="ep-head-title">{employee.name}</div>
              </div>
              <div className="ep-head-sub">
                {employee.empId} · {employee.department} · {employee.designation}
              </div>
            </div>
            <div className="ep-head-right">
              <div className="ep-head-chips">
                {/* Exit type chip — the type drives the whole flow (which
                    stages exist, the settlement direction, the LWD bounds), so
                    it belongs in the header next to Status instead of only in
                    the Stage-1 form. The long "without notice period" wording
                    is shortened here and kept in full in the title. */}
                {!!exitType.trim() && (
                  <span className="ep-head-chip" title={exitType}>
                    <i className="ri-logout-box-r-line" />
                    {exitType === 'Resignation without notice period' ? 'Resignation (no notice)' : exitType}
                  </span>
                )}
                <span className="ep-head-chip"><i className="ri-time-line" />Status: {statusOf(currentKey)}</span>
                <span className="ep-head-chip ep-head-chip--profile">
                  {/* Same number the list shows in Exit Readiness — both derive
                     from the exit's current stage, so they must not disagree. */}
                  <MiniProgressRing value={employee?.exitReadiness ?? progressPct} />
                  <span className="ep-head-chip-profile-text">
                    <span className="ep-head-chip-profile-label">Profile</span>
                    <span className="ep-head-chip-profile-sub">Completion</span>
                  </span>
                </span>
              </div>
              
            </div>
            <button type="button" className="ep-close" onClick={onClose} aria-label="Close">
              <i className="ri-close-line" />
            </button>
          </div>
        </div>

        <div className="ep-body">
          <aside className="ep-sidebar">
            {stages.map(s => {
              const st = effStatusOf(s.key);
              const stagePct = stagePctOf(s.key);
              return (
                <button
                  key={s.key}
                  type="button"
                  className={`ep-stage-card ep-stage-card--${st.toLowerCase().replace(' ', '-')}${stage === s.num ? ' is-current' : ''}`}
                  // Same mandatory-field gate as Next Stage — see goToStage().
                  disabled={stage1Saving && currentKey === 'initiation' && s.num !== stage}
                  onClick={() => { void goToStage(s.num, s.key); }}
                >
                  <span className="ep-stage-num">
                    {st === 'Completed' ? <i className="ri-check-line" /> : s.num}
                  </span>
                  <span className="ep-stage-meta">
                    <span className="ep-stage-title">{s.short}</span>
                    <span className="ep-stage-status">{st}</span>
                  </span>
                  <span className="ep-stage-pct">{stagePct}%</span>
                </button>
              );
            })}
          </aside>

          <section className="ep-content">
            {exitLoading && <ExitFormSkeleton />}
            {!exitLoading && (<>

            {currentKey === 'initiation' && (
              <>
                <div className="ep-section-label">Exit Details</div>
                <div className="ep-approval-card ep-details-card mb-2">
                <Row className="g-2">
                  <Col md={6}>
                    <EpField label="Exit Type" required invalid={s1Errors.has('exitType')}>
                      {/* Locked once chosen in the Initiate-Exit picker. The
                          type decides the stage list and the whole notice
                          settlement, so changing it mid-process would strand
                          anything already recorded against the old one — it is
                          fixed for the life of the case (enforced server-side
                          in ExitController too). */}
                      <div className="ep-type-lock">
                        {exitType ? (
                          // Shown as a tinted badge (same palette as the Exit
                          // Type column) rather than plain text — the type is
                          // the one field on this form that can never change,
                          // so it reads as a state, not an editable value.
                          <span className={`ep-type-value ep-type-badge exit-type-pill--${exitTypeToneKey(exitType)}`}>
                            {exitType}
                          </span>
                        ) : (
                          <span className="ep-type-value is-empty">Not selected</span>
                        )}
                        <i className="ri-lock-line ep-type-locked" title="The exit type cannot be changed once the exit has started." />
                      </div>
                      {s1Errors.has('exitType') && (
                        <div className="ep-err" style={{ fontSize: 11.5, color: '#b91c1c', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <i className="ri-error-warning-line" />Exit type is required.
                        </div>
                      )}
                    </EpField>
                  </Col>
                  <Col md={6}>
                    <EpField label={reasonLabel} required invalid={s1Errors.has('reasonForExit')}>
                      <EpInput
                        value={reasonForExit}
                        onChange={(v) => { setReasonForExit(v); clearS1Err('reasonForExit'); }}
                        placeholder={isTermination ? 'Describe the reason for termination' : 'Describe the reason for exit'}
                        maxLength={60}
                        invalid={s1Errors.has('reasonForExit')}
                      />
                      {s1Errors.has('reasonForExit') && (
                        <div className="ep-err" style={{ fontSize: 11.5, color: '#b91c1c', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <i className="ri-error-warning-line" />{reasonLabel} is required.
                        </div>
                      )}
                    </EpField>
                  </Col>
                  {/* Notice Period Payment — Termination only. Answered in the
                      Initiate Exit picker, restated here so HR can see and
                      correct it without cancelling the case. Locked once the
                      F&F is paid: by then it has priced money that already
                      moved (the server enforces the same freeze). */}
                  {isTermination && (
                    <Col md={12}>
                      <EpField label="Notice Period Payment" required invalid={s1Errors.has('noticeChoice')}>
                        <div className="ep-notice-choice" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          {/* Locked once the F&F is paid. The state is carried by
                              the CONTROLS — the chosen one keeps its colour and
                              gains a padlock, the other greys right out — rather
                              than by a sentence beside them. The reason still
                              reaches anyone who wants it, via the tooltip. */}
                          {NOTICE_CHOICES.map(c => {
                            const on = noticeChoice === c.value;
                            /* "Pay for Notice Period" is meaningless when the
                               employee serves no notice at all — on probation,
                               or resigning inside the early-exit window. The
                               notice fields beside this already say so, but the
                               choice stayed clickable, promising a payment that
                               applyNoticeWaiver() then zeroes on the server. */
                            const noticeNA = noticeWaived && c.value === 'pay';
                            const dimmed = (fnfPaid && !on) || noticeNA;
                            return (
                              <button
                                key={c.value}
                                type="button"
                                /* aria-disabled, NOT disabled: a disabled button
                                   swallows the click, so the user gets silence
                                   when they try a locked option. Intercepting it
                                   here lets the toast explain why instead. */
                                aria-disabled={fnfPaid || noticeNA}
                                aria-pressed={on}
                                onClick={() => {
                                  if (fnfPaid) {
                                    toast.warning(
                                      'Full & Final already paid',
                                      'The notice-period choice priced that settlement, so it can no longer be changed.',
                                    );
                                    return;
                                  }
                                  if (noticeNA) {
                                    toast.warning(
                                      'No notice period applies',
                                      onProbation
                                        ? `${employee?.name || 'This employee'} is on probation until ${probationEndLabel(employee?.probationEndIso)}, so no notice period is served and there is nothing to pay in lieu of.`
                                        : 'This exit falls inside the early-exit window, so no notice period is served and there is nothing to pay in lieu of.',
                                    );
                                    return;
                                  }
                                  setNoticeChoice(c.value);
                                  clearS1Err('noticeChoice');
                                }}
                                title={fnfPaid
                                  ? 'Locked — the Full & Final settlement has been paid.'
                                  : noticeNA
                                    ? 'No notice period is served, so nothing can be paid in lieu of it.'
                                    : c.desc}
                                style={{
                                  display: 'flex', alignItems: 'center', gap: 8,
                                  padding: '9px 14px', borderRadius: 10, fontSize: 12.5, fontWeight: 700,
                                  cursor: fnfPaid ? 'not-allowed' : 'pointer',
                                  /* Unpicked + locked reads as properly dead:
                                     muted fill, muted text, dashed border. The
                                     picked one stays legible — it is the answer
                                     of record, not a disabled control. */
                                  opacity: dimmed ? 0.45 : 1,
                                  background: on ? `${c.accent}14` : 'var(--vz-secondary-bg)',
                                  color: on ? c.accent : (dimmed ? 'var(--vz-secondary-color)' : 'var(--vz-body-color)'),
                                  border: `1.5px ${dimmed ? 'dashed' : 'solid'} ${on ? c.accent : 'var(--vz-border-color)'}`,
                                  filter: dimmed ? 'grayscale(1)' : undefined,
                                }}
                              >
                                <i className={c.icon} style={{ fontSize: 15 }} />
                                {c.label}
                                {on && (
                                  <i
                                    className={fnfPaid ? 'ri-lock-line' : 'ri-check-line'}
                                    style={{ fontSize: 14 }}
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                        {s1Errors.has('noticeChoice') ? (
                          <div className="ep-err" style={{ fontSize: 11.5, color: '#b91c1c', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                            <i className="ri-error-warning-line" />Select how the notice period is handled for this termination.
                          </div>
                        ) : (
                          <div className="ep-hint" style={{ fontSize: 11, color: (noticeNotApplicable || noticeWaived) ? '#b45309' : 'var(--vz-secondary-color)', marginTop: 4 }}>
                            {noticeWaived
                              ? (onProbation
                                  ? `On probation until ${probationEndLabel(employee?.probationEndIso)} — no notice period is served, so nothing can be paid in lieu.`
                                  : 'Inside the early-exit window — no notice period is served, so nothing can be paid in lieu.')
                              : noticeNotApplicable
                                ? 'No notice amount in Full & Final.'
                                : 'Notice amount is added to Full & Final.'}
                          </div>
                        )}
                      </EpField>
                    </Col>
                  )}
                  <Col md={6}>
                    <EpField label="Notice Start Date" required invalid={!onProbation && (s1Errors.has('noticeDate') || noticeDateInvalid)}>
                      {/* Frozen on probation, exactly like the end date beside
                          it: there is no notice period to start, so the date is
                          fixed at the immediate exit rather than picked. */}
                      <EpInput
                        type="date"
                        value={noticeDate}
                        disabled={onProbation}
                        onChange={(v) => {
                          setNoticeDate(v); clearS1Err('noticeDate');
                          if (v && v !== loadedNoticeRef.current && v < noticeFloor) {
                            toast.warning(
                              'Invalid notice start date',
                              noNoticeExit
                                ? 'This exit is effective immediately, so the notice start date cannot be in the past.'
                                : 'Notice start date must be tomorrow or later — notice cannot begin on a day already under way.',
                            );
                          }
                        }}
                        min={noticeMin}
                        invalid={!onProbation && (s1Errors.has('noticeDate') || noticeDateInvalid)}
                      />
                      {onProbation ? (
                        <div className="ep-hint" style={{ fontSize: 11, color: '#b45309', marginTop: 4 }}>
                          Fixed — employee is on probation until {probationEndLabel(employee?.probationEndIso)}. No notice period is served, so the exit is effective immediately.
                        </div>
                      ) : (s1Errors.has('noticeDate') || noticeDateInvalid) && (
                        <div className="ep-err" style={{ fontSize: 11.5, color: '#b91c1c', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <i className="ri-error-warning-line" />
                          {noticeDateInvalid
                            ? (noNoticeExit
                                ? 'This exit is effective immediately — the notice start date cannot be in the past.'
                                : 'Notice start date must be tomorrow or later.')
                            : 'Notice start date is required.'}
                        </div>
                      )}
                      {/* Says WHY the field arrived pre-filled, so today reads as
                          the rule for this exit type rather than a stray value. */}
                      {!onProbation && noNoticeExit && !s1Errors.has('noticeDate') && !noticeDateInvalid && (
                        <div className="ep-hint" style={{ fontSize: 11, color: '#b45309', marginTop: 4 }}>
                          No notice is served on this exit type, so it is effective immediately — the start date defaults to today.
                        </div>
                      )}
                    </EpField>
                  </Col>
                  <Col md={6}>
                    <EpField label={`Notice Period End Date${!noticeWaived && employee?.noticePeriodLabel ? ` (${employee.noticePeriodLabel})` : ''}`}>
                      <EpInput
                        type="date"
                        value={noticePeriodEnd}
                        disabled
                        onChange={() => {}}
                      />
                      <div className="ep-hint" style={{ fontSize: 11, color: noticeWaived ? '#b45309' : 'var(--vz-secondary-color)', marginTop: 4 }}>
                        {/* Probation is stated first when both apply: it's the
                            longer-running condition and the one HR recognises. */}
                        {onProbation
                          ? `Not applicable — employee is on probation until ${probationEndLabel(employee?.probationEndIso)}. No notice period is served; the exit can be effective immediately.`
                          : earlyResignation
                            ? `Not applicable — resigned within ${EARLY_EXIT_DAYS} days of joining${earlyTenure != null ? ` (${earlyTenure} day(s))` : ''}. No notice period is served, the exit can be effective immediately, and this employee is not included in payroll processing.`
                            : (employee?.noticePeriodDays != null
                                ? 'Auto-calculated — the notice start date counts as day 1, so the notice ends on start + notice period − 1.'
                                : 'No notice period set on this employee — set it on the employee record to auto-fill.')}
                      </div>
                    </EpField>
                  </Col>
                  <Col md={6}>
                    <EpField label="Last Working Day" required invalid={s1Errors.has('lwd') || lwdInvalid}>
                      <EpInput
                        type="date"
                        value={lwd}
                        onChange={(v) => {
                          setLwd(v); clearS1Err('lwd');
                          if (v && v !== loadedLwdRef.current) {
                            // Ceiling first — it applies to every exit type, so
                            // checking it before the type-specific floors keeps
                            // one message per mistake.
                            if (lwdMax && v > lwdMax) {
                              toast.warning(
                                'Invalid last working day',
                                `Last working day cannot be after the notice period end date (${fmtDateShort(lwdMax)}). It may be the same day, or earlier.`,
                              );
                            } else if (!noticeServed) {
                              // No notice is being served (probation, or an
                              // exit type that pays/recovers it instead), so
                              // today is fine — only "not before the start".
                              if (v < lwdMin) {
                                toast.warning('Invalid last working day',
                                  settlement === 'pay_in_lieu'
                                    ? 'Last working day cannot be before the termination date.'
                                    : 'Last working day cannot be before the notice start date.');
                              }
                            } else if (v < lwdMin) {
                              toast.warning(
                                'Invalid last working day',
                                noticePeriodEnd
                                  ? `Last working day must be on or after the notice period end date (${fmtDateShort(noticePeriodEnd)}). To release the employee earlier, change the exit type to “Resignation without notice period”.`
                                  : 'Last working day must be after the notice start date.',
                              );
                            }
                          }
                        }}
                        min={effLwdMin}
                        max={effLwdMax || undefined}
                        invalid={s1Errors.has('lwd') || lwdInvalid}
                      />
                      {(s1Errors.has('lwd') || lwdInvalid) && (
                        <div className="ep-err" style={{ fontSize: 11.5, color: '#b91c1c', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <i className="ri-error-warning-line" />
                          {lwdInvalid
                            ? (lwdOverEnd
                                ? `Last working day cannot be after the notice period end date (${fmtDateShort(lwdMax)}). It may be the same day, or earlier.`
                                : !noticeServed
                                ? (settlement === 'pay_in_lieu'
                                    ? 'Last working day cannot be before the termination date.'
                                    : 'Last working day cannot be before the notice start date.')
                                : (noticePeriodEnd
                                    ? `Last working day must be on or after the notice period end date (${fmtDateShort(noticePeriodEnd)}).`
                                    : 'Last working day must be after the notice start date.'))
                            : 'Last working day is required.'}
                        </div>
                      )}
                    </EpField>
                  </Col>
                  <Col xs={12}>
              
                  </Col>
                  <Col md={6}>
                    <EpField label="Reporting Manager" invalid={reportingManagerDisabled}>
                      <EpInput
                        value={reportingManagerName || '— Not set on employee record —'}
                        onChange={() => {}}
                        disabled
                        invalid={reportingManagerDisabled}
                      />
                      {reportingManagerDisabled && (
                        <div className="ep-err" style={{ fontSize: 11.5, color: '#b91c1c', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <i className="ri-error-warning-line" />
                          This reporting manager is disabled / has exited. Change it on the employee record (Add / Edit Employee) before continuing.
                        </div>
                      )}
                    </EpField>
                  </Col>
                  <Col xs={12}>
                    <EpField label="Comments / Notes">
                      <textarea
                        className="ep-textarea"
                        rows={2}
                        placeholder="Enter any additional comments…"
                        value={comments}
                        onChange={e => setComments(e.target.value)}
                      />
                    </EpField>
                  </Col>
                </Row>
                </div>

                <div className="ep-section-label">Impact Assessment</div>
                <Row className="g-2">
                  <Col md={6}>
                    <EpApprovalCard icon="ri-flashlight-line" title="Business Impact">
                      <EpSelect value={businessImpact} onChange={setBusinessImpact} options={['Low', 'Medium', 'High', 'Critical']} />
                    </EpApprovalCard>
                  </Col>
                  <Col md={6}>
                    <EpApprovalCard icon="ri-question-line" title="Replacement Required">
                      <EpSelect value={replacementNeeded} onChange={setReplacementNeeded} options={['Yes — Immediate', 'Yes — Within 30 days', 'Yes — Within 90 days', 'No']} />
                    </EpApprovalCard>
                  </Col>
                </Row>
              </>
            )}

            {/* ── Notice Period Payment — "Resignation without notice period".
                   The employee owes the unserved days; HR records what came in
                   and approves it. Approval is the only thing that settles it. */}
            {currentKey === 'notice_payment' && (
              <>
                <div className="ep-section-label">Notice Period Recovery</div>
                <SettlementSummary
                  settle={settle} settlement={settlement} status={effSettleStatus}
                  monthly={monthlyAmount}
                  fmtMoney={fmtMoney}
                />

                {settle.amount <= 0 ? (
                  <div className="ep-settle-note is-ok">
                    <i className="ri-check-double-line" />
                    <span>
                      Nothing to recover — {settle.required === 0
                        ? 'this employee has no notice period on record.'
                        : 'the notice period was served in full.'} This stage does not block completion.
                    </span>
                  </div>
                ) : (
                  <>
                    {/* What the EMPLOYEE submitted from their Payroll Details
                        tab, with their proof of transfer. HR verifies against
                        this rather than retyping it from an email. */}
                    <div className="ep-section-label" style={{ marginTop: 14 }}>Submitted by the Employee</div>
                    {empPayLoading ? (
                      <div className="ep-settle-note"><i className="ri-loader-4-line ri-spin" /><span>Loading submissions…</span></div>
                    ) : (empPayments.length === 0 ? (
                      <div className="ep-settle-note is-no">
                        <i className="ri-time-line" />
                        <span>
                          <strong>Nothing submitted yet.</strong><br />
                          The employee records this payment themselves from their profile → Payroll Details →
                          <em> Do Payment</em>. Once they do, it appears here for you to verify. You can still
                          record a payment manually below if it came in another way.
                        </span>
                      </div>
                    ) : (
                      <div className="ep-submitted">
                        {empPayments.map((p: any) => (
                          <div key={p.id} className={`ep-sub-card is-${String(p.status).toLowerCase()}`}>
                            <div className="ep-sub-head">
                              <span className="ep-sub-amt">{fmtMoney(p.amount)}</span>
                              <span className={`ep-sub-pill is-${String(p.status).toLowerCase()}`}>{p.status}</span>
                              <span className="ep-sub-when">
                                submitted {p.submitted_at ? fmtDateShort(String(p.submitted_at).slice(0, 10)) : '—'}
                              </span>
                            </div>
                            <div className="ep-sub-grid">
                              <div><span>Amount Due Then</span><strong>{fmtMoney(p.amount_due)}</strong></div>
                              <div><span>Mode</span><strong>{p.payment_mode || '—'}</strong></div>
                              <div><span>Bank</span><strong>{p.bank_name || '—'}</strong></div>
                              <div><span>UTR / Cheque</span><strong>{p.utr_cheque_number || '—'}</strong></div>
                              <div><span>Payment Date</span><strong>{p.payment_date ? fmtDateShort(p.payment_date) : '—'}</strong></div>
                              <div>
                                <span>Proof</span>
                                <strong>
                                  {p.attachment_url
                                    ? <a href={resolveFileUrl(p.attachment_url)} target="_blank" rel="noreferrer">
                                        <i className="ri-attachment-2" /> {p.attachment_name || 'View'}
                                      </a>
                                    : '—'}
                                </strong>
                              </div>
                            </div>
                            {p.employee_note && <div className="ep-sub-note"><strong>Employee note:</strong> {p.employee_note}</div>}
                            {p.status === 'Pending' ? (
                              <div className="ep-settle-actions">
                                <button type="button" className="ep-btn ep-btn--complete"
                                  disabled={settleSaving}
                                  onClick={() => decideEmployeePayment(p.id, 'approve')}>
                                  <i className="ri-check-double-line" />Verify &amp; Approve
                                </button>
                                <button type="button" className="ep-btn ep-btn--reject"
                                  disabled={settleSaving}
                                  onClick={() => decideEmployeePayment(p.id, 'reject')}>
                                  <i className="ri-close-circle-line" />Reject
                                </button>
                              </div>
                            ) : (
                              <div className="ep-sub-note">
                                {p.status} by {p.verified_by_name || 'HR'}
                                {p.verification_remarks ? ` — ${p.verification_remarks}` : ''}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}

                    {/* Manual entry disappears once the recovery is settled —
                        there is nothing left to record, and leaving the form up
                        invites a second payment against a closed settlement. */}
                    {effSettleStatus !== 'Settled' && (
                    <>
                    <div className="ep-section-label" style={{ marginTop: 14 }}>Record a Payment Manually</div>
                    <div className="ep-approval-card ep-details-card mb-2">
                      <Row className="g-2">
                        <Col md={4}>
                          <EpField label="Amount Received" required>
                            <EpInput type="number" value={rcv.amount} onChange={v => setRcv(s => ({ ...s, amount: v }))} placeholder={String(settle.amount)} />
                            <div className="ep-hint" style={{ fontSize: 11, color: 'var(--vz-secondary-color)', marginTop: 4 }}>
                              Amount due: {fmtMoney(settle.amount)}
                            </div>
                          </EpField>
                        </Col>
                        <Col md={4}>
                          <EpField label="Payment Date" required>
                            <EpInput type="date" value={rcv.date} onChange={v => setRcv(s => ({ ...s, date: v }))} min={exitStartIso || undefined} max={todayIso} />
                          </EpField>
                        </Col>
                        <Col md={4}>
                          <EpField label="Payment Mode" required>
                            <EpSelect value={rcv.mode} onChange={v => setRcv(s => ({ ...s, mode: v }))}
                              options={['UPI', 'Cheque', 'Adjusted against F&F dues']} />
                          </EpField>
                        </Col>
                        <Col md={6}>
                          <EpField label="Bank Name" required>
                            {/* Letters and spaces only, filtered as it is typed.
                                The same field on the employee's own payment form
                                is already filtered (CBC #183); this HR-side copy
                                took "%#%^&*(" straight onto the payment record
                                Finance reconciles against a bank statement
                                (CBC #108). */}
                            <EpInput value={rcv.bank} maxLength={120}
                              onChange={v => setRcv(s => ({ ...s, bank: v.replace(/[^A-Za-z ]/g, '') }))}
                              placeholder="Enter bank name" />
                          </EpField>
                        </Col>
                        <Col md={6}>
                          <EpField label="UTR / Cheque Number" required>
                            {/* Digits only, up to 12 — matches the employee-side
                                field and the server rule on this same endpoint
                                (CBC #109). A reference of "#$%&*()" cannot be
                                matched against a bank statement. */}
                            <EpInput value={rcv.ref}
                              onChange={v => setRcv(s => ({ ...s, ref: v.replace(/\D/g, '').slice(0, 12) }))}
                              placeholder="UPI ref or cheque number" maxLength={12} />
                            <div className="ep-hint" style={{ fontSize: 11, color: 'var(--vz-secondary-color)', marginTop: 4 }}>
                              UPI reference or cheque number — digits only, up to 12.
                            </div>
                          </EpField>
                        </Col>
                        <Col xs={12}>
                          <EpField label="HR Verification Remarks">
                            <textarea className="ep-textarea" rows={2} value={rcv.remarks}
                              onChange={e => setRcv(s => ({ ...s, remarks: e.target.value }))}
                              placeholder="What was checked — bank credit confirmed, amount tallied, etc." />
                          </EpField>
                        </Col>
                      </Row>

                      {noticePayment?.verdict && (
                        <div className={`ep-settle-note ${noticePayment.verdict === 'approved' ? 'is-ok' : 'is-no'}`}>
                          <i className={noticePayment.verdict === 'approved' ? 'ri-check-double-line' : 'ri-close-circle-line'} />
                          <span>
                            <strong>{noticePayment.verdict === 'approved' ? 'Verified & approved.' : 'Rejected.'}</strong>{' '}
                            {fmtMoney(Number(noticePayment.amount) || 0)} · {noticePayment.mode} · ref {noticePayment.ref} · {noticePayment.date ? fmtDateShort(noticePayment.date) : '—'}
                            {noticePayment.remarks ? <><br />{noticePayment.remarks}</> : null}
                          </span>
                        </div>
                      )}

                      <div className="ep-settle-actions">
                        {/* No need to re-check for 'Settled' — the whole manual
                            block is hidden once the recovery is settled. */}
                        <button type="button" className="ep-btn ep-btn--complete"
                          disabled={settleSaving}
                          onClick={() => recordVerdict('approved')}>
                          <i className="ri-check-double-line" />Verify &amp; Approve
                        </button>
                        <button type="button" className="ep-btn ep-btn--reject"
                          disabled={settleSaving}
                          onClick={() => recordVerdict('rejected')}>
                          <i className="ri-close-circle-line" />Reject
                        </button>
                      </div>
                    </div>
                    </>
                    )}
                  </>
                )}
              </>
            )}

            {/* ── Full & Final Settlement — Termination. The notice pay-in-lieu
                   is an EARNING here (the company owes it), alongside the usual
                   dues, with finance approval and the payment record. */}
            {currentKey === 'fnf' && (
              <>
                {/* Probation + under the minimum service → no settlement is
                    owed. Stated at the TOP of the stage, before the lines and
                    the finance panel below it, so HR reads the rule before
                    they start filling in a payment nobody should make. */}
                {noSettlementDue && (
                  <div className="ep-alert ep-alert--info">
                    <i className="ri-information-line" />
                    <div>
                      <strong>No Full &amp; Final settlement is due for this exit.</strong>
                      <div style={{ marginTop: 2 }}>
                        {noSettlementWhy} No settlement is payable, so this stage is complete
                        and it does not hold up the exit.
                      </div>
                    </div>
                  </div>
                )}
                {settlement === 'recover' && (
                  <>
                    <div className="ep-section-label">Notice Period — Recovery</div>
                    {/* NA is a settled question, not an outstanding one: there
                        is nothing to recover (probation, an early resignation,
                        or a notice served in full), so the band read
                        "₹0.00 recoverable … not settled yet · Pending" over a
                        stage the sidebar already showed as 100% Completed. It
                        now says so, and matches the Notice Period Payment
                        stage's own "Not applicable" wording. */}
                    <div className={`ep-echo ${effSettleStatus === 'Settled' || effSettleStatus === 'NA' ? 'is-ok' : effSettleStatus === 'Rejected' ? 'is-no' : 'is-due'}`}>
                      <i className={effSettleStatus === 'Settled' ? 'ri-check-double-line'
                        : effSettleStatus === 'NA' ? 'ri-shield-check-line'
                        : effSettleStatus === 'Rejected' ? 'ri-close-circle-line' : 'ri-time-line'} />
                      <span className="ep-echo-txt">
                        {effSettleStatus === 'NA' ? (
                          <>
                            <strong>Nothing to recover</strong> —{' '}
                            {onProbation ? 'the employee is on probation, so no notice period is served.'
                              : earlyResignation ? `they resigned within ${EARLY_EXIT_DAYS} days of joining, so no notice period is served.`
                              : 'the notice period carries no unserved days.'}
                          </>
                        ) : (
                          <>
                            <strong>{fmtMoney(settle.amount)}</strong> recoverable from the employee —{' '}
                            {effSettleStatus === 'Settled' ? 'collected and approved.'
                              : effSettleStatus === 'Rejected' ? 'the last payment was rejected, so it is still outstanding.'
                              : 'not settled yet.'}
                          </>
                        )}
                        <em> Handled in Stage {stages.find(s => s.key === 'notice_payment')?.num ?? 2} — Notice Period Payment.</em>
                      </span>
                      <span className="ep-echo-pill">
                        {effSettleStatus === 'Settled' ? 'Settled'
                          : effSettleStatus === 'NA' ? 'Not applicable'
                          : effSettleStatus === 'Rejected' ? 'Rejected' : 'Pending'}
                      </span>
                    </div>
                  </>
                )}

                {settlement === 'pay_in_lieu' && (
                  <>
                    <div className="ep-section-label">Notice Period — Payment in Lieu</div>
                    <SettlementSummary
                      settle={settle} settlement={settlement} status={effSettleStatus}
                      monthly={monthlyAmount}
                      fmtMoney={fmtMoney}
                    />
                  </>
                )}

                {/* No-Pay termination — state it, don't just omit the section.
                    Finance is verifying a settlement here: a missing notice
                    block reads as "not calculated yet", which is the same shape
                    as an unfinished case. Saying Not Applicable is the
                    difference between an answer and a gap (FDD §5.5, §7.1). */}
                {noticeNotApplicable && (
                  <>
                    <div className="ep-section-label">Notice Period — Payment in Lieu</div>
                    <div
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10,
                        padding: '12px 14px', borderRadius: 10, marginTop: 6,
                        background: 'rgba(180,83,9,0.07)', border: '1px solid rgba(180,83,9,0.25)',
                      }}
                    >
                      <i className="ri-forbid-2-line" style={{ fontSize: 18, color: '#b45309' }} />
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 800, color: '#b45309' }}>
                          Not Applicable — {fmtMoney(0)}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--vz-secondary-color)', marginTop: 2 }}>
                          <strong>No Pay for Notice Period</strong> — nothing added to Net F&amp;F Payable.
                        </div>
                      </div>
                    </div>
                  </>
                )}

                <div className="ep-section-label" style={{ marginTop: 14 }}>
                  Earnings &amp; Deductions
                  {duesLoading && <span style={{ marginLeft: 8, fontWeight: 400, textTransform: 'none' }}>· loading dues…</span>}
                </div>
                {/* Every editable figure below carries `readOnly={fnfPaid}`.
                    Once the settlement is paid the whole stage is the RECORD of
                    a payment that has left the building — changing a line after
                    the fact would leave the stored net disagreeing with the
                    money actually transferred, with nothing to reconcile the
                    two. */}
                <div className="ep-fnf">
                  {/* Read-only: this line is the payroll engine's own figure
                      for the exit month (earnedSalaryForExitMonth), and the
                      breakdown below shows how it was reached. A typed
                      override would silently contradict that breakdown — the
                      components, the per-day rate and the LOP would all still
                      describe a number no longer on screen. Adjustments belong
                      on the Bonus / Other Recovery lines, which stay editable. */}
                  <FnfRow label="Salary for the Exit Month (earned up to the last working day)"
                          value={fnfLines.basic} readOnly
                          hint={(() => {
                            const p = fnfDues?.payroll;
                            if (!p) return 'Payroll skipped this employee for the exit month — their earned salary belongs here.';
                            /* Early exit — the RULE is the headline, not the
                               day count. The cycle it was computed from is in
                               the breakdown panel below for anyone checking. */
                            if (p.early_exit) return p.note;
                            const b = p.breakdown;
                            if (!b) return `${p.earned_days} of ${p.month_days} days in ${p.cycle} — payroll skipped this employee for that cycle.`;
                            /* Component-level detail moved into the
                               <FnfSalaryBreakdown> panel below — it used to be
                               crammed into this one line, where a five-component
                               structure ran past the width of the row and the
                               figures could not be read against each other.
                               The caption keeps only the days context. */
                            const parts: string[] = [
                              `${b.paid_days} paid of ${b.working_days} working days in ${p.cycle}`,
                            ];
                            if (b.lop_days > 0)       parts.push(`LOP ${b.lop_days}d`);
                            if (b.overtime_hours > 0) parts.push(`overtime ${b.overtime_hours}h`);
                            /* A last working day still ahead means these figures
                               are earned-to-date, not a final settlement — say so
                               here rather than leaving a confident total next to
                               a month nobody has finished. */
                            const dmy = (iso?: string | null) => {
                              if (!iso) return '—';
                              try {
                                return new Date(iso + 'T00:00:00')
                                  .toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
                              } catch { return String(iso); }
                            };
                            const tail = p.is_provisional
                              ? ` Priced up to today (${dmy(p.priced_to)}) — the last working day is ${dmy(p.last_working_day)},`
                                + ' so these are earnings so far, not the final settlement.'
                                + " Re-run after that date to settle the remaining days."
                              : " Computed on the payroll basis — this employee was skipped in that cycle's run.";
                            return `${parts.join(' · ')}.${tail}`;
                          })()} />
                  {/* Payslip-style component breakdown for the line above, so
                      Finance can see WHICH heads make up the exit-month figure
                      (Basic / HRA / allowances vs PT / PF / LOP) instead of
                      reading a single unexplained total. Same source as the
                      payslip: PayrollService::earnedSalaryForExitMonth(). */}
                  <FnfSalaryBreakdown payroll={fnfDues?.payroll} fmtMoney={fmtMoney} />
                  {/* Leave Encashment and Bonus / Incentives were removed here
                      (CBC #96) — neither is used on this settlement, and both
                      sat on screen as required-looking money fields nobody
                      fills. They are dropped from the total below as well, so
                      the Net F&F Payable only ever adds up lines that are
                      actually on screen. */}

                  {/* Pulled from the Expense module — approved claims never
                      disbursed. Read-only here: the claim is the source. */}
                  <FnfRow label={`Reimbursements Payable${fnfDues?.claims?.items?.length ? ` (${fnfDues.claims.items.length} claim${fnfDues.claims.items.length === 1 ? '' : 's'})` : ''}`}
                          value={String(duesClaims)} readOnly
                          hint={fnfDues?.claims?.items?.length
                            ? fnfDues.claims.items.map((c: any) => `${c.reference || c.title}: ${fmtMoney(c.due)}`).join(' · ')
                            : 'No approved expense claims are awaiting payment.'} />

                  {/* Pulled from the Advance module — approved advances the
                      recovery schedule hasn't finished collecting. */}
                  <FnfRow label={`Advance Recovery${fnfDues?.advances?.items?.length ? ` (${fnfDues.advances.items.length} advance${fnfDues.advances.items.length === 1 ? '' : 's'})` : ''}`}
                          value={String(duesAdvances)} readOnly deduction
                          hint={fnfDues?.advances?.items?.length
                            ? fnfDues.advances.items.map((a: any) => {
                                const st = a.complete === false
                                  ? (a.settle_state === 'not_settled' ? 'NOT SETTLED'
                                    : a.settle_state === 'return_pending' ? 'return pending approval'
                                    : a.settle_state === 'reimburse_pending' ? 'reimbursement not raised'
                                    : 'incomplete')
                                  : (Number(a.outstanding) > 0 ? `${fmtMoney(a.outstanding)} outstanding` : 'settled');
                                return `${a.reference || a.type}: ${st}`;
                              }).join(' · ')
                            : 'No advances are outstanding.'} />
                  {/* Company advances that aren't fully reconciled block the F&F —
                      surface them so HR knows exactly what to close first. */}
                  {/* Themed class, not inline amber (#131). This banner lives in a
                      modal, which portals OUTSIDE .exit-page, so it carries its own
                      unscoped class rather than a page-scoped one — a .exit-page
                      selector would simply never match it. */}
                  {!advancesAllComplete && (
                    <div className="exit-adv-warn">
                      <i className="ri-error-warning-line" style={{ fontSize: 15, flexShrink: 0, marginTop: 1 }} />
                      <span>{advancesIncomplete.length} company advance{advancesIncomplete.length === 1 ? '' : 's'} not fully settled ({advancesIncomplete.map(a => a.reference || a.type).filter(Boolean).join(', ')}). Settle, return the balance (each payment approved), or raise the reimbursement before the F&F can be paid.</span>
                    </div>
                  )}

                  {settlement === 'pay_in_lieu' && (
                    <FnfRow label={`Salary in Lieu of Notice (${settle.unserved} days)`} value={String(settle.amount)} readOnly
                            hint="Computed from the notice period above — not editable here." />
                  )}
                  {settlement === 'recover' && (
                    <FnfRow label={`Notice Period Shortfall (${settle.unserved} days)`}
                            value={noticeAdjustedInFnf ? String(settle.amount) : '0'} readOnly deduction
                            hint={noticeAdjustedInFnf
                              ? 'Recovered here — HR recorded the payment mode as "Adjusted against F&F dues".'
                              : effSettleStatus === 'Settled'
                                ? 'Already collected in cash at the Notice Period Payment stage — not deducted again.'
                                : 'Not yet recovered. Settle it at the Notice Period Payment stage, or record the mode there as "Adjusted against F&F dues" to deduct it here.'} />
                  )}

                  {/* readOnly={fnfPaid} — the block comment above says every
                      editable figure carries it, and after CBC #96 removed
                      Leave Encashment and Bonus this is the only one left, so
                      it was the only one the rule still had to reach. Without
                      it a paid settlement could still be re-typed here, moving
                      the net away from the amount actually transferred. */}
                  <FnfRow label="Other Recovery"               value={fnfLines.loan}        onChange={v => setFnfLines(s => ({ ...s, loan: v }))} deduction
                          readOnly={fnfPaid}
                          hint={fnfPaid
                            ? 'Locked — the settlement has been paid.'
                            : 'Free input — anything not pulled automatically: loans, asset damage, notice shortfall settled elsewhere.'} />
                  <div className="ep-fnf-net">
                    {/* A NEGATIVE net means deductions (advances / recovery)
                        exceed the earnings — the company doesn't pay out, the
                        EMPLOYEE owes the balance back. Flag it so it's not read
                        as a payable to the employee. */}
                    <span>Net FnF Payable{fnfNet < 0 ? <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, opacity: 0.9 }}>(Employee Will Pay)</span> : null}</span>
                    <span>{fmtMoney(fnfNet)}</span>
                  </div>
                </div>

                {/* Nothing to settle → no payment step at all. Approval, payment
                    mode/date, the mandatory F&F document and "Mark F&F Paid"
                    are all about moving money; with every line at zero there is
                    no money, so asking for a payment advice and a payment date
                    demanded paperwork for a transaction that never happened —
                    and the stage could never reach 100% because neither half of
                    its measure could ever be satisfied. Says so plainly instead,
                    in the same band the Notice Period stage uses for its own
                    "nothing to recover" case. */}
                {fnfNothingToSettle ? (
                  <div className="ep-echo is-ok" style={{ marginTop: 14 }}>
                    <i className="ri-shield-check-line" />
                    <span className="ep-echo-txt">
                      <strong>Nothing to settle</strong> — the Full &amp; Final works out to{' '}
                      {fmtMoney(0)}, with no earnings to pay and no dues to recover.{' '}
                      <em>No finance approval or payment is required; continue to the next stage.</em>
                    </span>
                    <span className="ep-echo-pill">Not applicable</span>
                  </div>
                ) : (
                <>
                <div className="ep-section-label" style={{ marginTop: 14 }}>Finance Approval &amp; Payment</div>
                <div className="ep-approval-card ep-details-card mb-2">
                  {/* Says why the two fields above are dead. Without it a greyed
                      Approval box on a resignation reads as a broken form — the
                      date it is waiting on is set two stages back. */}
                  {!fnfPaid && fnfBeforeLwd && (
                    <div className="ep-settle-note is-due mb-2">
                      <i className="ri-time-line" />
                      <span>
                        Approval and payment open on the last working day
                        (<strong>{fmtDateShort(lwd)}</strong>). Everything else on this stage saves now —
                        the exit month is priced up to that day, so the settlement figures are not
                        final until then.
                      </span>
                    </div>
                  )}
                  <Row className="g-2">
                    <Col md={6}>
                      {/* Locked until the last working day, like "Mark F&F Paid"
                          beside it.

                          Approval + a payment date IS the settlement as far as
                          the server is concerned (ExitController::isFnfPaid),
                          and settling before the last working day is refused —
                          the exit month is priced up to that day, so the figures
                          are not final yet. But the refusal aborted the WHOLE
                          `PUT .../exit` call, so on a resignation still serving
                          notice, filling these two fields silently killed the
                          save for every OTHER field on the stage too: reopen it
                          and the work was gone and the bar back at 0% (CBC #102).

                          Greying them keeps the same rule and costs nothing —
                          nobody can approve a payment they are not yet allowed
                          to make — while the rest of the stage saves normally.
                          The note under the button already explains the date. */}
                      <EpField label="Finance Controller Approval" required invalid={!fnfPaid && !fnfBeforeLwd && fnfMeta.approval !== 'Approved'}>
                        <EpSelect value={fnfMeta.approval} onChange={v => setFnfMeta(s => ({ ...s, approval: v }))}
                          options={['Pending', 'Approved', 'Rejected']} disabled={fnfPaid || fnfBeforeLwd} />
                      </EpField>
                    </Col>
                    <Col md={6}>
                      <EpField label="Payment Mode" required>
                        <EpSelect value={fnfMeta.payMode} onChange={v => setFnfMeta(s => ({ ...s, payMode: v }))}
                          options={['Bank Transfer (NEFT)', 'Bank Transfer (RTGS)', 'IMPS', 'UPI', 'Cheque']} disabled={fnfPaid} />
                      </EpField>
                    </Col>
                    <Col md={6}>
                      <EpField label="Payment Date" required >
                        {/* Bounded to [exit initiated .. today]: a settlement
                            can be neither paid before the exit began nor dated
                            in the future — this records a payment that has
                            already happened. */}
                        <EpInput type="date" value={fnfMeta.payDate} onChange={v => setFnfMeta(s => ({ ...s, payDate: v }))} disabled={fnfPaid || fnfBeforeLwd} min={exitStartIso || undefined} max={todayIso} />
                      </EpField>
                    </Col>
                  </Row>

                  {/* Mandatory document — the settlement can't be marked paid
                      without it. */}
                  <div className="ep-section-label" style={{ marginTop: 14 }}>
                    Full &amp; Final Document <span style={{ color: '#b91c1c' }}>*</span>
                  </div>
                  <label className={`ep-fnf-drop${fnfDoc ? ' has-file' : ''}${fnfPaid ? ' is-locked' : ''}`}>
                   
                    <input type="file" hidden accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      disabled={fnfDocUploading}
                      onChange={e => {
                        const input = e.target as HTMLInputElement;
                        uploadFnfDoc(input.files?.[0] ?? null);
                        // Clear so picking the SAME rejected file again still
                        // fires onChange (the value is unchanged otherwise).
                        input.value = '';
                      }} />
                    <span className="ep-fnf-drop-ico">
                      <i className={fnfDocUploading ? 'ri-loader-4-line ri-spin' : fnfDoc ? fnfFileIcon(fnfDoc.name) : 'ri-upload-cloud-2-line'} />
                    </span>
                    <span className="ep-fnf-drop-txt">
                      <span className="ep-fnf-drop-t1">
                        {fnfDocUploading ? 'Uploading…' : fnfDoc ? fnfDoc.name : 'Click to upload the signed F&F sheet / payment advice'}
                      </span>
                      <span className="ep-fnf-drop-t2">
                        {fnfPaid
                          ? 'Locked — the settlement has been paid against this document'
                          : fnfDoc ? 'Click again to replace' : 'PDF, JPG or PNG · up to 5 MB · required'}
                      </span>
                    </span>
                    {/* View + Download. (#119)
                        View opens the file in a new tab so the settlement sheet
                        can be checked without saving a copy — shown only for
                        types the browser actually renders (see fnfIsViewable),
                        because a "View" that quietly downloads is the fault
                        #59 removed the old one for. Download stays for every
                        attachment, and carries the file's own name rather than
                        the storage hash. */}
                    {fnfDoc?.url && fnfIsViewable(fnfDoc.name, fnfDoc.url) && (
                      <a className="ep-fnf-drop-view" href={fnfDoc.url}
                         target="_blank" rel="noopener noreferrer"
                         title={`View ${fnfDoc.name || 'document'}`}
                         aria-label={`View ${fnfDoc.name || 'document'}`}
                         onClick={e => e.stopPropagation()}>
                        <i className="ri-eye-line" style={{ fontSize: 15 }} />
                      </a>
                    )}
                    {fnfDoc?.url && (
                      /* Same fix as the Evidence Vault's download: the
                         `download` attribute is ignored cross-origin, so this
                         navigated to the file and a PDF simply opened in a new
                         tab. downloadUrlAsFile() fetches the bytes and clicks a
                         same-origin blob: URL instead. (CBC #18) */
                      <button type="button" className="ep-fnf-drop-view"
                         title={`Download ${fnfDoc.name || 'document'}`}
                         aria-label={`Download ${fnfDoc.name || 'document'}`}
                         onClick={async e => {
                           e.stopPropagation(); e.preventDefault();
                           const url = fnfDoc.url!; const name = fnfDoc.name || '';
                           /* The saved file is asked of this server, which streams it
                              whether it sits on local disk or on Azure. Fetching the
                              Azure address from the browser is blocked (no CORS), so
                              that route cost a full round trip and then only opened
                              the file in a tab. A file still held in memory, or a
                              server without the route, falls back to the old path. */
                           if (employee && !/^(blob|data):/i.test(url)) {
                             try {
                               const res = await api.get(`/employees/${employee.id}/exit/fnf-attachment`, { responseType: 'blob' });
                               const blob = res.data as Blob;
                               if (!/^text\/html/i.test(blob.type)) { saveBlob(blob, name || 'full-and-final-document'); return; }
                             } catch { /* fall through */ }
                           }
                           downloadFile(url, name);
                         }}>
                        <i className="ri-download-2-line" style={{ fontSize: 15 }} />
                      </button>
                    )}
                  </label>

                  {/* An F&F is settled ONCE. Past that the action is replaced by
                      the record of it rather than left on screen greyed out —
                      a disabled "Mark F&F Paid" still reads as an outstanding
                      step and invites a second click. */}
                  {fnfPaid ? (
                    <div className="ep-settle-note is-ok">
                      <i className="ri-check-double-line" />
                      <span>
                        Full &amp; Final settled — {fmtMoney(fnfNet)} paid
                        {fnfMeta.payMode ? ` by ${fnfMeta.payMode}` : ''}
                        {fnfMeta.payDate ? ` on ${fmtDateShort(fnfMeta.payDate)}` : ''}.
                      </span>
                    </div>
                  ) : (
                    <div className="ep-settle-actions">
                      <button type="button" className="ep-btn ep-btn--complete"
                        disabled={settleSaving || fnfBeforeLwd}
                        title={fnfBeforeLwd
                          ? `Available from the last working day (${fmtDateShort(lwd)}).`
                          : undefined}
                        onClick={markFnfPaid}>
                        <i className="ri-wallet-3-line" />
                        {settlement === 'pay_in_lieu' && settle.amount > 0
                          ? 'Mark F&F Paid & Notice Settled'
                          : 'Mark F&F Paid'}
                      </button>
                    </div>
                  )}
                  {/* CBC #92 — say WHY the button is dead. A greyed-out action
                      with no reason reads as a broken screen, and the date it
                      is waiting on lives two stages back. */}
                  {!fnfPaid && fnfBeforeLwd && (
                    <div className="ep-settle-note is-due">
                      <i className="ri-time-line" />
                      <span>
                        The Full &amp; Final can be settled from the last working day
                        (<strong>{fmtDateShort(lwd)}</strong>) onwards — it prices the exit month up
                        to that day, so the figures are not final until then.
                      </span>
                    </div>
                  )}
                  {settlement === 'pay_in_lieu' && settle.amount <= 0 && (
                    <div className="ep-settle-note is-ok">
                      <i className="ri-check-double-line" />
                      <span>No notice-period amount is payable — only the F&amp;F dues remain.</span>
                    </div>
                  )}
                </div>
                </>
                )}
              </>
            )}

            {currentKey === 'clearance' && (
              <>
                <div className="ep-section-label">Asset Handover</div>
                {(() => {
                  const list: { id: number; label: string; code: string }[] = [];
                  if (employee.laptopAsset) {
                    const a = employee.laptopAsset;
                    list.push({ id: a.id, label: a.asset_name, code: a.code || a.asset_number || '—' });
                  }
                  if (employee.mobileAsset) {
                    const a = employee.mobileAsset;
                    list.push({ id: a.id, label: a.asset_name, code: a.code || a.asset_number || '—' });
                  }
                  for (const a of employee.otherAssets) {
                    list.push({ id: a.id, label: a.asset_name, code: a.code || a.asset_number || '—' });
                  }
                  if (list.length === 0) {
                    return (
                      <div className="ep-checklist mb-3" style={{ padding: 16, textAlign: 'center', color: 'var(--vz-secondary-color)' }}>
                        <i className="ri-inbox-line" style={{ fontSize: 22, marginRight: 6, verticalAlign: 'middle' }} />
                        No assets are currently assigned to this employee.
                      </div>
                    );
                  }
                  return (
                    <div className="ep-checklist mb-3">
                      {list.map(a => {
                        const row = assetReturns[a.id] ?? { checked: false, status: 'Pending' };
                        return (
                          <div key={a.id} className="ep-check-row">
                            <span className="ep-check-box" style={{
                              background: row.status === 'Handed Over' ? '#10b981' : row.status === 'Not Returned' ? '#ef4444' : 'transparent',
                              borderColor: row.status === 'Handed Over' ? '#10b981' : row.status === 'Not Returned' ? '#ef4444' : 'var(--vz-border-color)',
                            }}>
                              {row.status === 'Handed Over' && <i className="ri-check-line" style={{ color: '#fff' }} />}
                              {row.status === 'Not Returned' && <i className="ri-close-line" style={{ color: '#fff' }} />}
                            </span>
                            <span className="ep-check-label">
                              {a.label} <span className="ep-asset-code">({a.code})</span>
                            </span>
                            <div style={{ width: 160 }}>
                              <EpSelect
                                value={row.status}
                                onChange={v => setAssetReturns(prev => ({
                                  ...prev,
                                  [a.id]: { checked: v === 'Handed Over', status: v },
                                }))}
                                options={['Pending', 'Handed Over', 'Not Returned']}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* All 5 clearances must be Approved before the stage can
                    complete, so the section carries the mandatory * — the same
                    marker EpField renders — instead of a warning note appearing
                    underneath once the rule is broken (#55). */}
                <div className="ep-section-label">
                  Clearance Status
                  <span aria-hidden="true" style={{ color: '#dc2626', marginLeft: 3, fontWeight: 700 }}>*</span>
                </div>
                <div className="ep-checklist mb-2">
                  {['Manager Clearance','IT Clearance','Admin Clearance','Finance Clearance','Legal / Compliance'].map((label, idx) => (
                    <div key={idx} className="ep-check-row">
                      <input
                        type="checkbox"
                        checked={clearances[idx].checked}
                        onChange={() => setClearances(prev => prev.map((c, i) => i === idx ? { ...c, checked: !c.checked, status: !c.checked ? 'Approved' : 'Pending' } : c))}
                      />
                      <span className="ep-check-box" style={{
                        background: clearances[idx].status === 'Approved' ? '#10b981' : clearances[idx].status === 'Rejected' ? '#ef4444' : 'transparent',
                        borderColor: clearances[idx].status === 'Approved' ? '#10b981' : clearances[idx].status === 'Rejected' ? '#ef4444' : 'var(--vz-border-color)',
                      }}>
                        {clearances[idx].status === 'Approved' && <i className="ri-check-line" style={{ color: '#fff' }} />}
                        {clearances[idx].status === 'Rejected' && <i className="ri-close-line" style={{ color: '#fff' }} />}
                      </span>
                      <span className="ep-check-label">{label}</span>
                      <div style={{ width: 140 }}>
                        <EpSelect
                          value={clearances[idx].status}
                          onChange={v => setClearances(prev => prev.map((c, i) => i === idx ? { ...c, status: v, checked: v === 'Approved' } : c))}
                          options={['Pending','Approved','Rejected']}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="ep-section-label">Handover Notes</div>
                {/* `required`: these notes are counted by rawStagePct('clearance')
                    — they are one of the items the stage's completion is measured
                    against, so Clearance & Handover can never reach 100% without
                    them. The field behaved as mandatory but carried no * to say
                    so (#55). */}
                <EpField label="Work Handover Notes" required>
                  <textarea
                    className="ep-textarea"
                    rows={3}
                    placeholder="List key projects, pending tasks, credentials handed over…"
                    value={handoverNotes}
                    onChange={e => setHandoverNotes(e.target.value)}
                  />
                </EpField>
              </>
            )}

            {currentKey === 'documents' && (() => {
              const totalDocs = exitTemplates.length;
              // "Sent" = documents that have entered the signing workflow (a run exists).
              const sentCount = exitTemplates.filter(t => runByTemplateId.has(t.id)).length;
              const pendingCount = exitTemplates.filter(t => {
                const r = runByTemplateId.get(t.id);
                return r && (r.status === 'Pending' || r.status === 'In Progress');
              }).length;
              const completedCount = exitTemplates.filter(t => runByTemplateId.get(t.id)?.status === 'Completed').length;
              const KPIS = [
                { label: 'Total Docs',   value: totalDocs,      icon: 'ri-file-list-3-line',     gradient: 'linear-gradient(135deg, #4338ca 0%, #6366f1 60%, #818cf8 100%)', deep: '#4338ca' },
                { label: 'Sent',         value: sentCount,      icon: 'ri-send-plane-line',      gradient: 'linear-gradient(135deg, #047857 0%, #10b981 60%, #34d399 100%)', deep: '#047857' },
                { label: 'Pending Sign', value: pendingCount,   icon: 'ri-time-line',            gradient: 'linear-gradient(135deg, #c2410c 0%, #f59e0b 60%, #fbbf24 100%)', deep: '#c2410c' },
                { label: 'Completed',    value: completedCount, icon: 'ri-check-double-line',    gradient: 'linear-gradient(135deg, #0369a1 0%, #0ea5e9 60%, #38bdf8 100%)', deep: '#0369a1' },
              ];
              return (
                <>
                  {/* Same rule as the F&F stage: a probationer under the
                      minimum service is not issued exit documents, so nothing
                      here is outstanding. The templates below stay reachable —
                      the rule decides what is REQUIRED, and HR can still issue
                      one deliberately if a case calls for it. */}
                  {noSettlementDue && (
                    <div className="ep-alert ep-alert--info">
                      <i className="ri-information-line" />
                      <div>
                        <strong>Exit documents are not released for this exit.</strong>
                        <div style={{ marginTop: 2 }}>
                          {noSettlementWhy} No exit documents are issued, so this stage is
                          complete and it does not hold up the exit.
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="ep-doc-kpis rec-page-kpis mb-3">
                    {KPIS.map(k => (
                      <div key={k.label} className="rec-kpi-card">
                        <span className="rec-kpi-strip" style={{ background: k.gradient }} />
                        <div className="rec-kpi-text">
                          <span className="rec-kpi-label">{k.label}</span>
                          <span className="rec-kpi-num" style={{ color: k.deep }}>{k.value}</span>
                        </div>
                        <span className="rec-kpi-icon" style={{ background: k.gradient }}>
                          <i className={k.icon} />
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Release gate — nothing on this stage can be opened or sent
                      until HR confirms the employee is cleared to receive their
                      paperwork. A sent document can't be un-sent, so the switch
                      defaults to OFF. */}
                  {/* Gated on fnfSettled, not fnfPaid: an F&F with nothing to
                      settle is never "paid", so keying the release on the
                      payment alone locked the relieving letter behind a
                      disbursement that could never occur. */}
                  <div className={`ep-release${docsReleased ? ' is-on' : ''}${fnfSettled ? '' : ' is-blocked'}`}>
                    <span className="ep-release-ico">
                      <i className={docsReleased ? 'ri-lock-unlock-line' : 'ri-lock-line'} />
                    </span>
                    <div className="ep-release-text">
                      <div className="ep-release-title">Do you want to release this employee's documents?</div>
                      <div className="ep-release-sub">
                        {!fnfSettled
                          ? 'Blocked — the Full & Final settlement has not been paid yet. Documents are released only after the employee has been paid.'
                          : docsReleased
                            ? 'Released — the exit documents below can be viewed and sent for signature.'
                            : fnfNothingToSettle
                              ? 'Not released — the Full & Final had nothing to settle, so no payment is pending. Switch this on to release.'
                              : 'Not released — viewing and sending are disabled until you switch this on.'}
                      </div>
                    </div>
                    <label className={`ep-switch${fnfSettled ? '' : ' is-off'}`}
                           title={fnfSettled ? 'Release exit documents' : fnfBlockHint}>
                      <input
                        type="checkbox"
                        checked={docsReleased}
                        disabled={!fnfSettled || releaseSaving}
                        onChange={e => {
                          // Belt and braces — the input is disabled, but a
                          // programmatic change must not slip past the rule.
                          if (!fnfSettled) return;
                          // Persist right away so a refresh keeps it (#148).
                          toggleDocsRelease(e.target.checked);
                        }}
                      />
                      <span className="ep-switch-track"><span className="ep-switch-thumb" /></span>
                      <span className="ep-switch-label">{docsReleased ? 'Yes' : 'No'}</span>
                    </label>
                  </div>

                  <div className="ep-section-label">Exit Documents</div>

                  {exitMatchMeta && (
                    <div className="d-flex align-items-center gap-2 flex-wrap mb-3 ep-match-banner">
                      <i className="ri-magic-line ep-match-icon" />
                      <strong className="ep-match-title">Matching templates for</strong>
                      <span className="ep-match-text">
                        Department <strong>{exitMatchMeta.department_name || '—'}</strong> → Category{' '}
                        <span className="ep-match-chip">{exitMatchMeta.employee_category || '—'}</span>
                        {exitMatchMeta.role_type && (
                          <>{' '}· Level{' '}<span className="ep-match-chip">{exitMatchMeta.role_type}</span></>
                        )}
                        {' '}· Trigger contains{' '}
                        <span className="ep-match-chip">“exit”</span>
                      </span>
                    </div>
                  )}

                  {exitTplLoading ? (
                    <div style={{ padding: 16, textAlign: 'center', color: 'var(--vz-secondary-color)', fontSize: 12.5, border: '1px dashed var(--vz-border-color)', borderRadius: 10, marginBottom: 12 }}>
                      <i className="ri-loader-4-line" style={{ fontSize: 22, display: 'block', marginBottom: 6 }} />
                      Looking up exit-trigger templates…
                    </div>
                  ) : exitTemplates.length === 0 ? (
                    <div style={{ padding: 18, textAlign: 'left', color: 'var(--vz-secondary-color)', background: 'var(--vz-secondary-bg)', border: '1px dashed var(--vz-border-color)', borderRadius: 10, marginBottom: 12, fontSize: 12.5 }}>
                      <div style={{ textAlign: 'center', marginBottom: 10 }}>
                        <i className="ri-inbox-line" style={{ fontSize: 24, display: 'block', marginBottom: 6 }} />
                        <strong>No matching exit-trigger templates found.</strong>
                      </div>
                      <div style={{ paddingTop: 8, borderTop: '1px dashed var(--vz-border-color)' }}>
                        To surface a template here it must be created under <strong>HR &gt; Document &amp; Evidence &gt; Document Templates</strong> with:
                        <ul style={{ marginBottom: 0, paddingLeft: 20, marginTop: 6 }}>
                          <li>Status = <strong>Active</strong></li>
                          <li>Trigger Point = any row whose name contains <strong>“exit”</strong> (e.g. <em>Exit Management</em>, <em>Exit process trigger point</em>)</li>
                          {exitMatchMeta && (
                            <>
                              <li>Employee Category = <strong>{exitMatchMeta.employee_category || '—'}</strong> (this employee's department maps here)</li>
                              {exitMatchMeta.role_type
                                ? <li>Role Type = <strong>{exitMatchMeta.role_type}</strong> (this employee's designation level)</li>
                                : <li style={{ color: '#b45309' }}>⚠ This employee has no designation level set, so the role-type filter is skipped. Set a level on their designation master row.</li>}
                            </>
                          )}
                        </ul>
                      </div>
                    </div>
                  ) : (
                    <div className="ep-doc-list" style={{ marginBottom: 16 }}>
                      {/* Pick the required exit documents, then finalize. Same as
                          onboarding: the finalized set drives exit completion. */}
                      {docSetLoaded && (
                        <div style={{
                          display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                          padding: '10px 12px', margin: '0 0 12px', borderRadius: 10,
                          background: docFinalized ? 'rgba(16,185,129,.08)' : 'rgba(124,92,252,.07)',
                          border: `1px solid ${docFinalized ? 'rgba(16,185,129,.3)' : 'rgba(124,92,252,.22)'}`,
                        }}>
                          <i className={docFinalized ? 'ri-lock-2-line' : 'ri-checkbox-multiple-line'}
                             style={{ fontSize: 18, color: docFinalized ? '#059669' : '#7c3aed' }} />
                          <div style={{ flex: 1, minWidth: 180, fontSize: 12.5, color: 'var(--vz-body-color)' }}>
                            {docFinalized
                              ? <><strong>Document set finalized.</strong> {docSelected.size} exit document{docSelected.size === 1 ? '' : 's'} required.</>
                              : <><strong>Select the exit documents this employee needs</strong>, then finalize the set. Only ticked documents will be required.</>}
                          </div>
                          {docFinalized ? (
                            <button type="button" className="ep-doc-btn" disabled={docSetBusy || !docCanReopen}
                              title={docCanReopen ? 'Re-open to change the selection' : 'Some documents are signed, or the exit is complete — can’t re-open.'}
                              onClick={reopenDocSet}
                              style={{ background: 'transparent', border: '1px solid var(--vz-border-color)', color: 'var(--vz-body-color)', cursor: docCanReopen ? 'pointer' : 'not-allowed', opacity: docCanReopen ? 1 : .55 }}>
                              <i className="ri-lock-unlock-line" /> Re-open set
                            </button>
                          ) : (
                            /* Not while the documents are unreleased. Finalising
                               then was a trap: the set became required, but View
                               and Send stay disabled, so nothing in it could ever
                               be sent or signed — and the exit then refused to
                               complete over documents nobody was allowed to
                               touch. (QA #15) */
                            /* Greyed but still CLICKABLE when the release switch
                               is off, so the click can say why. `disabled` would
                               swallow it and leave a dead button — the same
                               reason the employee toolbar keeps its locked
                               actions clickable. */
                            <button type="button" className="ep-doc-btn"
                              disabled={docSetBusy || docSelected.size === 0}
                              aria-disabled={!docsReleased || undefined}
                              onClick={() => {
                                if (!docsReleased) {
                                  toast.warning(
                                    'Documents are not released yet',
                                    'Switch on “release this employee’s documents” above first — a set finalized now could never be sent or signed.',
                                  );
                                  return;
                                }
                                finalizeDocSet();
                              }}
                              title={!docsReleased ? releaseHint : undefined}
                              style={{ background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', border: 0, cursor: (docSelected.size === 0 || !docsReleased) ? 'not-allowed' : 'pointer', opacity: (docSelected.size === 0 || !docsReleased) ? .6 : 1 }}>
                              <i className="ri-check-double-line" /> Finalize document set
                            </button>
                          )}
                        </div>
                      )}
                      {exitTemplates.map(tpl => {
                        const signers = parseSigners(tpl.signers);
                        const run = runByTemplateId.get(tpl.id) || null;
                        /* A run keeps the chain it was sent under, so editing a
                         * template's signers looked like it had done nothing
                         * here (#66). Compared on role + action, which is what a
                         * send resolves people from. */
                        const chainOf = (list: Array<{ role_name?: string | null; designation_name?: string | null; action?: string | null }>) =>
                          list.map(s => `${(s.role_name || s.designation_name || '').trim()}:${(s.action || '').trim()}`)
                              .filter(v => v !== ':');
                        const chainChanged = !!run && signers.length > 0
                          && chainOf(signers).join('|') !== chainOf(run.signers as any).join('|');
                        const canGenerate = tpl.status === 'Active';
                        const runInFlight = !!run && (run.status === 'Pending' || run.status === 'In Progress');
                        const runCompleted = run?.status === 'Completed';
                        const canSend = canGenerate && (!run || run.status === 'Rejected' || run.status === 'Cancelled');
                        const runTone =
                          run?.status === 'Completed'  ? { bg: '#dcfce7', fg: '#15803d', dot: '#22c55e' }
                          : run?.status === 'Rejected'  ? { bg: '#fee2e2', fg: '#b91c1c', dot: '#ef4444' }
                          : run?.status === 'Cancelled' ? { bg: '#e5e7eb', fg: '#374151', dot: '#6b7280' }
                          : run?.status === 'In Progress' ? { bg: '#fef3c7', fg: '#92400e', dot: '#f59e0b' }
                          : run                          ? { bg: '#dbeafe', fg: '#1d4ed8', dot: '#3b82f6' }
                          : null;
                        const isExpanded = expandedDocs.has(tpl.id);
                        return (
                          <div key={`tpl-${tpl.id}`} className={`ep-doc-card${isExpanded ? ' is-open' : ''}`}>
                            <div className="ep-doc-row" style={{ cursor: 'default', flexWrap: 'wrap' }}>
                              {/* Tick = required for this exit. Locked once the set
                                  is finalized, or once the doc is sent/signed. */}
                              {(() => {
                                // !docsReleased too: ticking a document the user
                                // cannot then send only builds a set that blocks
                                // the exit. (QA #15)
                                const cbLocked = docFinalized || docSetBusy || runInFlight || runCompleted || !docsReleased;
                                return (
                                  <input type="checkbox" className="form-check-input mt-0" aria-label="Require this document"
                                    // Not disabled on !docsReleased — a disabled
                                    // input swallows the click, and the click is
                                    // what carries the explanation.
                                    checked={docSelected.has(tpl.id)} disabled={docFinalized || docSetBusy}
                                    aria-disabled={!docsReleased || undefined}
                                    title={!docsReleased ? releaseHint : runInFlight || runCompleted ? 'Already sent for signature — can’t be removed from the set' : docFinalized ? 'Set is finalized — re-open to change' : 'Require this document for this exit'}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (!docsReleased) {
                                        e.preventDefault();
                                        toast.warning('Documents are not released yet',
                                          'Switch on “release this employee’s documents” above to choose which ones this exit needs.');
                                        return;
                                      }
                                      if (runInFlight || runCompleted) { e.preventDefault(); toast.warning('Already in signing', 'This document is already sent for signature or signed — you can’t remove it from the set.'); }
                                    }}
                                    onChange={(e) => { e.stopPropagation(); if (runInFlight || runCompleted || !docsReleased) return; toggleDocSelect(tpl.id); }}
                                    style={{ flexShrink: 0, marginRight: 8, cursor: cbLocked ? 'not-allowed' : 'pointer', opacity: (runInFlight || runCompleted || !docsReleased) ? 0.6 : 1 }} />
                                );
                              })()}
                              <span className="ep-doc-icon"><i className="ri-file-text-line" /></span>
                              <div className="ep-doc-info">
                                <div className="ep-doc-name">
                                  {/* Truncated, with the full name on hover.
                                      A template name is free text and can be
                                      pasted in at any length with no spaces to
                                      wrap on, which let one row set the width
                                      of the whole card. The code chip and the
                                      run-status badge stay outside the clipped
                                      span so a long name can never hide
                                      them. */}
                                  <span className="ep-doc-name-txt" title={tpl.name || '(unnamed template)'}>
                                    {tpl.name || '(unnamed template)'}
                                  </span>
                                  {tpl.code && (
                                    <span className="ep-doc-code">{tpl.code}</span>
                                  )}
                                  {run?.template_version && (
                                    <span className="ep-doc-code" style={{ marginLeft: 6, background: '#eef2ff', color: '#4338ca' }}
                                      title={tpl.version && tpl.version !== run.template_version ? `Signing on ${run.template_version}; template is now ${tpl.version}` : `Signing on ${run.template_version}`}>
                                      {run.template_version}{tpl.version && tpl.version !== run.template_version ? ` · now ${tpl.version}` : ''}
                                    </span>
                                  )}
                                  {run && runTone && (
                                    <span className="ep-doc-status-badge" style={{ marginLeft: 8, padding: '2px 10px', borderRadius: 999, background: runTone.bg, color: runTone.fg, fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4, ['--pill-fg' as string]: runTone.fg } as React.CSSProperties}>
                                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: runTone.dot }} />
                                      {run.status}
                                    </span>
                                  )}
                                </div>
                                <div className="ep-doc-sub">
                                  {tpl.doc_type || 'Document'}
                                  {tpl.trigger_point?.module_name ? ` · Trigger: ${tpl.trigger_point.module_name}` : ''}
                                  {tpl.signing_mode ? ` · ${tpl.signing_mode} signing` : ''}
                                  {signers.length ? ` · ${signers.length} signer${signers.length === 1 ? '' : 's'}` : ''}
                                </div>
                              </div>
                              <span className={`ep-doc-tag ${tpl.status === 'Active' ? 'ep-doc-tag--pending' : 'ep-doc-tag--blank'}`}>
                                {tpl.status || 'Draft'}
                              </span>
                              <Tooltip label={docsReleased ? "Preview with this employee's data" : releaseHint} position="bottom" themed>
                                <button type="button" className="ep-doc-btn ep-doc-btn--ghost"
                                  disabled={!docsReleased}
                                  style={!docsReleased ? OFF_STYLE : undefined}
                                  onClick={() => handleView(tpl)}>
                                  <i className="ri-eye-line" />View
                                </button>
                              </Tooltip>
                              {runInFlight && run && (() => {
                                const isReminding = remindingRunId === run.id;
                                return (
                                  <Tooltip label="Send a reminder to the current pending signer" position="bottom" themed>
                                    <button
                                      type="button"
                                      className="ep-doc-btn"
                                      onClick={() => sendReminder(run)}
                                      disabled={isReminding}
                                      style={{ background: 'linear-gradient(135deg,#f59e0b,#d97706)', color: '#fff', border: 0, ...(isReminding ? { opacity: 0.65, cursor: 'wait' } : {}) }}
                                    >
                                      {isReminding
                                        ? <><span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true" />Sending…</>
                                        : <><i className="ri-mail-send-line" />Reminder</>}
                                    </button>
                                  </Tooltip>
                                );
                              })()}
                              {canSend && (() => {
                                const notFinalized = !docSetLoaded || !docFinalized;
                                const notInSet = docFinalized && !docSelected.has(tpl.id);
                                const setBlocked = notFinalized || notInSet;
                                // A rejected / cancelled run can be re-issued — say
                                // "Resend" so the action is obvious (#147).
                                const isResend = !!run && (run.status === 'Rejected' || run.status === 'Cancelled');
                                return (
                                <Tooltip label={
                                  notFinalized ? 'Finalize the document set before sending for signature'
                                  : notInSet   ? 'Not in the finalized set — re-open and tick it to send'
                                  : docsReleased ? (isResend ? 'Preview and send this document for signing again' : 'Preview the document (fills custom fields if any) then send for signing') : releaseHint} position="bottom" themed>
                                  <button
                                    type="button"
                                    className="ep-doc-btn"
                                    disabled={!docsReleased}
                                    onClick={() => {
                                      if (notFinalized) { toast.warning('Finalize the set first', 'Tick the exit documents this employee needs and finalize the set before sending any document for signature.'); return; }
                                      if (notInSet) { toast.warning('Not in the exit set', 'This document is not part of this employee’s finalized exit set, so it can’t be sent. Re-open the set and tick it first.'); return; }
                                      setGenTpl(tpl);
                                    }}
                                    style={(docsReleased && !setBlocked)
                                      ? { background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', border: 0 }
                                      : { background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', border: 0, ...OFF_STYLE }}
                                  >
                                    <i className={isResend ? 'ri-refresh-line' : 'ri-send-plane-line'} />{isResend ? 'Resend for Signature' : 'Send for Signature'}
                                  </button>
                                </Tooltip>
                                );
                              })()}
                              {runCompleted && run && (() => {
                                const isDownloading = downloadingRunId === run.id;
                                return (
                                  <Tooltip label="Download the signed PDF — all signatures complete" position="bottom" themed>
                                    <button
                                      type="button"
                                      className="ep-doc-btn ep-doc-btn--done"
                                      onClick={() => downloadSignedRun(run)}
                                      disabled={isDownloading}
                                      style={isDownloading ? { opacity: 0.65, cursor: 'wait' } : undefined}
                                    >
                                      {isDownloading
                                        ? <><span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true" />Downloading…</>
                                        : <><i className="ri-file-pdf-2-line" />Download</>}
                                    </button>
                                  </Tooltip>
                                );
                              })()}
                              <button
                                type="button"
                                onClick={() => toggleDoc(tpl.id)}
                                className="ep-doc-btn ep-doc-btn--ghost"
                                aria-expanded={isExpanded}
                                title={isExpanded ? 'Hide signing workflow' : 'Show signing workflow'}
                              >
                                <i className="ep-doc-chev ri-arrow-down-s-line" />
                              </button>
                            </div>

                            {isExpanded && !(signers.length > 0 || run) && (
                              <div className="ep-doc-empty">
                                <i className="ri-information-line" />No signing workflow configured for this document.
                              </div>
                            )}
                            {isExpanded && (signers.length > 0 || run) && (
                              <div className="ep-signing">
                                <div className="ep-signing-head">
                                  <i className="ri-shield-check-line" />Signing Workflow
                                  {run ? (
                                    <span className="ep-signing-pct">
                                      {run.signers.filter(s => s.status === 'Done').length}/{run.signers.length} signed
                                    </span>
                                  ) : (
                                    <span className="ep-signing-pct">Not yet sent</span>
                                  )}
                                </div>
                                <div className="ep-signing-flow">
                                  {(run ? run.signers.map((s, i) => ({
                                        name: s.name || s.role_name || `Signer ${i + 1}`,
                                        role: s.role_name,
                                        // Job title, falling back to the role (#23).
                                        desig: (s as any).designation || (s.name ? s.role_name : null) || null,
                                        action: s.action,
                                        status: s.status === 'Done' ? 'Completed' : s.status === 'Rejected' ? 'Rejected' : run.status === 'Completed' ? 'Completed' : (String((run as any).template?.signing_mode || '').toLowerCase() === 'parallel' || i === run.current_index) ? 'Awaiting' : 'Pending',
                                        active: (String((run as any).template?.signing_mode || '').toLowerCase() === 'parallel' ? (s.status !== 'Done' && s.status !== 'Rejected') : i === run.current_index) && (run.status === 'Pending' || run.status === 'In Progress'),
                                        // Carried so a refusal can say why — the
                                        // type already declared it, nothing drew
                                        // it (#140).
                                        note: s.status === 'Rejected' ? s.note : null,
                                        at: s.acted_at,
                                      }))
                                      : signers.map((s, i) => ({
                                        name: s.role_name || s.designation_name || `Signer ${i + 1}`,
                                        role: s.role_name,
                                        desig: s.designation_name || null,
                                        action: s.action,
                                        status: 'Pending' as string,
                                        active: i === 0,
                                        note: null as string | null,
                                        at: null as string | null,
                                      }))
                                  ).map((sg, i) => (
                                    <div key={i} className={`ep-signer${sg.active ? ' is-active' : ''}`}>
                                      <span className="ep-signer-dot">{i + 1}</span>
                                      <span className="ep-signer-name">
                                        {sg.name}
                                        {sg.action && (
                                          <span style={{ marginLeft: 6, fontSize: 10.5, color: 'var(--vz-secondary-color)', fontWeight: 500 }}>
                                            ({sg.action})
                                          </span>
                                        )}
                                        {sg.desig && <span className="ep-signer-desig">{sg.desig}</span>}
                                        {sg.status === 'Rejected' && (
                                          <>
                                            <span className="ep-signer-rejected-at">Rejected</span>
                                            {sg.note && (
                                              <span className="ep-signer-note" title={sg.note}>
                                                <i className="ri-chat-quote-line" />{sg.note}
                                              </span>
                                            )}
                                          </>
                                        )}
                                      </span>
                                      <span className="ep-signer-state">{sg.status}</span>
                                    </div>
                                  ))}
                                </div>
                                {/* The template's chain was edited after this run
                                    froze its own — show it, or the edit reads as
                                    having done nothing here (#66). */}
                                {chainChanged && (
                                  <p className="ep-signing-stale">
                                    <i className="ri-information-line" />
                                    <span>
                                      Sent under an earlier signing workflow. The template now reads{' '}
                                      <strong>{signers.map(s => s.role_name || s.designation_name).filter(Boolean).join(' \u2192 ')}</strong>
                                      {' '}&mdash; the next send will use it.
                                    </span>
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                </>
              );
            })()}

            {currentKey === 'closure' && (
              <>
                {/* Every one of the five below must be ticked before Complete
                    Exit unlocks (see the exitPending rule "Every final-validation
                    checklist item must be ticked"), so the section carries the
                    marker its individual rows can't. */}
                <div className="ep-section-label">
                  Final Validation Checklist<ReqStar />
                  <span style={{ marginLeft: 6, fontWeight: 500, textTransform: 'none', letterSpacing: 0, color: 'var(--vz-secondary-color)' }}>
                    — all {validation.length} required
                  </span>
                </div>
                <div className="ep-checklist mb-3">
                  {[
                    { title: 'All clearances obtained',    sub: 'Manager, IT, Admin, Finance, Legal' },
                    { title: 'All assets handed over',     sub: 'Laptop, phone, access cards, keys' },
                    { title: 'All access revoked',         sub: 'ERP, Email, GitHub, Cloud, CRM' },
                    { title: 'Exit documents signed',      sub: 'Templates from HR > Document Templates with trigger Exit Management' },
                    { title: 'Exit interview completed',   sub: 'Feedback recorded and filed' },
                  ].map((v, idx) => (
                    <label key={idx} className="ep-check-row">
                      <input type="checkbox" checked={validation[idx]} onChange={() => setValidation(prev => prev.map((x, i) => i === idx ? !x : x))} />
                      <span className="ep-check-box"><i className="ri-check-line" /></span>
                      <span className="ep-check-label" style={{ flex: 1 }}>
                        <div className="fw-bold fs-13">{v.title}</div>
                        <div className="text-muted" style={{ fontSize: 11 }}>{v.sub}</div>
                      </span>
                    </label>
                  ))}
                </div>

                <div className="ep-section-label">Final Actions</div>
                <Row className="g-2 mb-2">
                  {/* Employee Status was removed here (CBC #90). It offered
                      Active / Inactive / Exited as if HR chose the terminal
                      state, but nothing on completion read it: the employee's
                      real status comes from the EXIT TYPE via
                      ExitController::resolveFinalStatus() — Terminated for a
                      termination or absconding, Resigned otherwise — and
                      "Exited" is not even a value employees.status accepts.
                      A control that looks decisive and decides nothing is
                      worse than no control. */}
                  {/* Required: Pending AND Rejected both block Complete Exit —
                      only "Approved" clears it. */}
                  <Col md={6}><EpField label="HR Final Sign-off" required><EpSelect value={hrSignOff} onChange={setHrSignOff} options={['Pending','Approved','Rejected']} /></EpField></Col>

                  {/* Asked on every exit type — a clean resignation can still
                      warrant a re-hire bar. */}
                  {blacklistApplies && (
                    <>
                      <Col md={6}>
                        {/* Required as a DECISION, not as a blank to fill: it
                            defaults to No and is written to the exit record
                            either way, so the marker says "you are answering
                            this" rather than "this is empty". */}
                        <EpField label="Blacklist Employee" required>
                          {/* LOCKED on a termination — Yes is the only valid
                              answer, so the control is disabled rather than
                              merely pre-filled. Options collapse to ['Yes'] too:
                              a disabled select still listing "No" reads as a
                              choice the user is being denied, when in fact the
                              exit type has already decided it. */}
                          <EpSelect
                            value={autoBlacklist ? 'Yes' : blacklisted}
                            onChange={(v) => {
                              if (autoBlacklist) return;
                              blacklistDecidedRef.current = true;
                              setBlacklisted(v);
                            }}
                            options={autoBlacklist ? ['Yes'] : ['No', 'Yes']}
                            disabled={autoBlacklist}
                          />
                          <div className="ep-hint" style={{ fontSize: 11, color: autoBlacklist ? '#b45309' : 'var(--vz-secondary-color)', marginTop: 4 }}>
                            {autoBlacklist
                              ? 'Locked — a termination always blacklists the employee, and this cannot be set to No. A terminated employee can never be rehired from here; bringing them back needs a fresh hiring process.'
                              : 'Blocks re-hire — a blacklisted employee cannot be brought back, whatever the exit type.'}
                          </div>
                        </EpField>
                      </Col>
                      {blacklisted === 'Yes' && (
                        <Col md={6}>
                          <EpField label="Blacklist Reason" required={!autoBlacklist} invalid={!autoBlacklist && !blacklistReason.trim()}>
                            <EpInput
                              value={blacklistReason}
                              onChange={setBlacklistReason}
                              placeholder={autoBlacklist ? 'Optional — the termination itself is recorded as the reason' : 'Why this employee is being blacklisted'}
                              maxLength={500}
                              invalid={!autoBlacklist && !blacklistReason.trim()}
                            />
                            {!autoBlacklist && !blacklistReason.trim() && (
                              <div className="ep-err" style={{ fontSize: 11.5, color: '#b91c1c', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                                <i className="ri-error-warning-line" />A reason is required to blacklist.
                              </div>
                            )}
                          </EpField>
                        </Col>
                      )}
                    </>
                  )}
                </Row>

                {/* Reporting Manager Dependency — shown only while this
                    employee still manages people. It is the one blocker on this
                    stage that can't be cleared from the checklist above, so it
                    gets its own panel with the action attached rather than a
                    line in the pending list telling HR to go elsewhere. */}
                {/* Stays mounted after the count hits zero when something was
                    reassigned in this sitting, so the confirmation table below
                    survives long enough to be read. */}
                {(directReportCount > 0 || rmReassigned) && (
                  <div
                    style={{
                      padding: '14px 16px', borderRadius: 12, marginBottom: 12,
                      background: directReportCount > 0 ? 'rgba(180,83,9,0.07)' : 'rgba(13,148,136,0.06)',
                      border: `1px solid ${directReportCount > 0 ? 'rgba(180,83,9,0.28)' : 'rgba(13,148,136,0.25)'}`,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 12 }}>
                      <i className="ri-organization-chart" style={{ fontSize: 20, color: directReportCount > 0 ? '#b45309' : '#0d9488', marginTop: 1 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 800, color: directReportCount > 0 ? '#b45309' : '#0d9488' }}>
                          Reporting Manager Dependency
                          {/* Only while it actually blocks. Once every report has
                              been moved the panel stays mounted to show what was
                              done, and an asterisk on a finished task reads as
                              an outstanding one. */}
                          {directReportCount > 0 && <ReqStar />}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--vz-secondary-color)', marginTop: 3 }}>
                          {directReportCount > 0
                            ? <><strong>{directReportCount}</strong> {directReportCount === 1 ? 'employee reports' : 'employees report'} to
                              this person. Assign them a new manager before completing the exit.</>
                            : <>Done — no one reports to this person any more. This no longer blocks the exit.</>}
                        </div>
                      </div>
                    </div>
                    {/* The affected people and their new manager are shown HERE,
                        beside the rest of the blockers. It used to be a Reassign
                        button opening a modal, which meant HR had to leave the
                        checklist to find out who was actually blocking the exit. */}
                    <ReportingManagerDependencyModal
                      inline
                      open={false}
                      employeeId={employee?.id ?? null}
                      employeeName={employee?.name || 'This employee'}
                      onClose={() => {}}
                      onResolved={() => { setRmReassigned(true); loadDirectReports(true); }}
                    />
                  </div>
                )}

                {exitPending.length === 0 ? (
                  <div className="ep-close-case">
                    <i className="ri-flag-line" />
                    <div>
                      <div className="ep-close-case-title">Ready to close</div>
                      <div className="ep-close-case-sub">Everything's done — click "Complete Exit" to finalize and close the exit case for {employee.name}.</div>
                    </div>
                  </div>
                ) : (
                  <div className="ep-close-case ep-close-case--blocked">
                    <i className="ri-error-warning-line" />
                    <div>
                      <div className="ep-close-case-title">{exitPending.length} item{exitPending.length > 1 ? 's' : ''} pending before this exit can be completed</div>
                      <ul className="ep-close-case-list">
                        {exitPending.map((p, i) => <li key={i}>{p}</li>)}
                      </ul>
                    </div>
                  </div>
                )}
              </>
            )}

            </>)}
          </section>
        </div>

        <div className="ep-footer">
          <div className="ep-footer-info">
            <i className="ri-information-line" />
            Stage {stage} of {stageCount} — {current.title}
          </div>
          <div className="d-flex gap-2 align-items-center flex-wrap">
            <button
              type="button"
              className="ep-btn ep-btn--ghost"
              disabled={(currentKey === 'initiation' && stage1Saving) || draftSaving}
              onClick={() => { if (currentKey === 'initiation') saveStage1(); else persistDraft(); }}
            >
              <i className={(currentKey === 'initiation' ? stage1Saving : draftSaving) ? 'ri-loader-line' : 'ri-save-3-line'} />
              {(currentKey === 'initiation' ? stage1Saving : draftSaving) ? 'Saving…' : 'Save Draft'}
            </button>
            <div className="flex-grow-1" />
            {stage > 1 && (
              <button type="button" className="ep-btn ep-btn--prev" onClick={goBack}><i className="ri-arrow-left-s-line" />Previous</button>
            )}
            {isLastStage ? (
              <button
                type="button"
                className="ep-btn ep-btn--complete"
                /* Greyed whenever ANY blocker remains (see exitPending) — but
                   only HARD-disabled while a completion is in flight, so a
                   click still fires completeExit() to toast the exact reason
                   instead of silently doing nothing. */
                disabled={completing}
                aria-disabled={exitPending.length > 0}
                onClick={completeExit}
                title={exitPending.length > 0
                  ? `${exitPending.length} item(s) pending: ${exitPending.join('; ')}`
                  : 'Finalize and close this exit case'}
                style={exitPending.length > 0 ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
              >
                <i className={completing ? 'ri-loader-4-line ri-spin' : 'ri-check-double-line'} />
                {completing ? 'Completing…' : 'Complete Exit'}
              </button>
            ) : (() => {
              const busy = currentKey === 'initiation' ? stage1Saving : (advancingStage || draftSaving);
              return (
                <button
                  type="button"
                  className="ep-btn ep-btn--next"
                  disabled={busy}
                  onClick={async () => {
                    if (currentKey === 'initiation') {
                      const ok = await saveStage1();
                      if (!ok) return;
                      markStageCompleted('initiation');
                      advance();
                      return;
                    }
                    setAdvancingStage(true);
                    const ok = await persistDraft({ silent: true });
                    setAdvancingStage(false);
                    if (!ok) return;
                    markStageCompleted(currentKey);
                    advance();
                  }}
                >
                  {busy
                    ? <><i className="ri-loader-4-line ri-spin" /> Advancing…</>
                    : <>Next Stage<i className="ri-arrow-right-s-line" /></>}
                </button>
              );
            })()}
          </div>
        </div>
      </ModalBody>
    </Modal>

    <Modal isOpen={previewOpen} toggle={() => setPreviewOpen(false)} size="lg" centered contentClassName="border-0" backdrop="static">
      <ModalBody className="p-0" style={{ background: 'var(--vz-card-bg)' }}>
        <div style={{ padding: '14px 20px', background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 60%, #a855f7 100%)', borderRadius: '6px 6px 0 0' }}>
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-2 min-w-0">
              <span style={{ width: 36, height: 36, borderRadius: 10, background: 'rgba(255,255,255,0.18)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                <i className="ri-file-search-line" style={{ fontSize: 18, color: '#fff' }} />
              </span>
              <div className="min-w-0">
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17, lineHeight: 1.2 }}>
                  {previewTpl?.name || 'Document Preview'}
                </h5>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)' }}>
                  {employee?.name ? `Filled with ${employee.name}'s data` : 'Live preview'}
                  {previewTpl?.code ? ` · ${previewTpl.code}` : ''}
                </div>
              </div>
            </div>
            <button type="button" onClick={() => setPreviewOpen(false)} aria-label="Close"
              style={{ background: 'rgba(255,255,255,0.18)', border: 0, color: '#fff', borderRadius: 8, width: 32, height: 32 }}>
              <i className="ri-close-line" style={{ fontSize: 18 }} />
            </button>
          </div>
        </div>
        <div style={{ padding: 16, background: 'var(--vz-secondary-bg)', maxHeight: '70vh', overflowY: 'auto' }}>
          {previewLoading ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--vz-secondary-color)' }}>
              <i className="ri-loader-4-line" style={{ fontSize: 26, display: 'block', marginBottom: 8 }} />
              Resolving placeholders…
            </div>
          ) : (
            <>
              {previewMissing.length > 0 && (
                <div className="d-flex align-items-start gap-2 mb-3 ep-preview-warn">
                  <i className="ri-error-warning-line" style={{ marginTop: 2 }} />
                  <div>
                    <strong>Unfilled placeholders:</strong> {previewMissing.join(', ')}
                  </div>
                </div>
              )}
              {/* doc-html restores list markers inside rendered document
                  content — the app's global reset sets ul { list-style: none },
                  so a document's bullet points arrived here as flat lines of
                  text. (CBC #7) */}
              <div
                className="doc-html"
                style={{ background: '#fff', color: '#1f2937', padding: 24, borderRadius: 10, border: '1px solid var(--vz-border-color)', minHeight: 320, boxShadow: '0 6px 24px rgba(0,0,0,0.22)' }}
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            </>
          )}
        </div>
        <div style={{ padding: '16px 24px', borderTop: '1px solid var(--vz-border-color)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={() => setPreviewOpen(false)}
            className="btn rounded-pill px-3 fw-semibold"
            style={{ background: 'var(--vz-secondary-bg)', color: 'var(--vz-body-color)', border: '1px solid var(--vz-border-color)', fontSize: 13 }}>
            Close
          </button>
          {previewTpl && (
            <button type="button" onClick={() => { handleGenerate(previewTpl); }}
              disabled={generating}
              className="btn rounded-pill px-3 fw-semibold"
              style={{ background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', border: 0, fontSize: 13, boxShadow: '0 4px 10px rgba(124,58,237,0.30)', opacity: generating ? 0.7 : 1, cursor: generating ? 'progress' : 'pointer' }}>
              {generating
                ? <><span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true" />Downloading…</>
                : <><i className="ri-download-2-line me-1" />Download DOCX</>}
            </button>
          )}
        </div>
      </ModalBody>
    </Modal>

    <DocGenerateModal
      isOpen={!!genTpl}
      onClose={() => setGenTpl(null)}
      templateId={genTpl?.id ?? null}
      templateName={genTpl?.name}
      templateCode={genTpl?.code}
      employeeId={employee?.id ?? null}
      employeeName={employee?.name}
      /* fresh=true: both default to the memoised bundle, which still holds
         the pre-send response, so the row kept showing Send for Signature. */
      /* with_runs: the send reply carries the runs list as GET
         /hr-document-signatures gives it after the send, so no second request. */
      withRuns
      onSent={(reply) => { if (Array.isArray(reply?.runs)) setRuns(reply.runs); else fetchRuns(true); }}
      onGenerated={() => fetchGenerated(true)}
    />

    <Modal isOpen={!!sendForTpl} toggle={() => !sending && setSendForTpl(null)} size="md" centered contentClassName="border-0" backdrop="static">
      <ModalBody className="p-0" style={{ background: 'var(--vz-card-bg)', borderRadius: 16, overflow: 'hidden' }}>
        <div style={{ padding: '20px 24px 14px' }}>
          <div className="d-flex align-items-center gap-3 mb-2">
            <span style={{ width: 44, height: 44, borderRadius: 12, background: 'linear-gradient(135deg,#7c3aed,#a855f7)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
              <i className="ri-send-plane-fill" style={{ fontSize: 20, color: '#fff' }} />
            </span>
            <div>
              <div className="fw-bold" style={{ fontSize: 16, color: 'var(--vz-heading-color, var(--vz-body-color))' }}>Send for signing?</div>
              <div className="text-muted" style={{ fontSize: 12.5 }}>
                The document will enter the configured signing workflow.
              </div>
            </div>
          </div>
          {sendForTpl && (
            <div style={{ padding: 14, background: 'var(--vz-secondary-bg)', border: '1px solid var(--vz-border-color)', borderRadius: 10, marginTop: 10 }}>
              <div className="fw-semibold" style={{ fontSize: 13.5 }}>
                {sendForTpl.name || '(unnamed template)'}
                {sendForTpl.code && (
                  <span className="ep-tpl-code-badge" style={{ marginLeft: 8, fontSize: 11, fontFamily: 'monospace', padding: '1px 6px', borderRadius: 4 }}>{sendForTpl.code}</span>
                )}
              </div>
              <div className="text-muted" style={{ fontSize: 12, marginTop: 4 }}>
                {parseSigners(sendForTpl.signers).length} signer(s) · {sendForTpl.signing_mode || 'Sequential'} signing
              </div>
            </div>
          )}
        </div>
        <div style={{ padding: '12px 24px 22px', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" disabled={sending} onClick={() => setSendForTpl(null)}
            className="btn rounded-pill px-3 fw-semibold"
            style={{ background: 'var(--vz-secondary-bg)', color: 'var(--vz-body-color)', border: '1px solid var(--vz-border-color)', fontSize: 13 }}>
            Cancel
          </button>
          <button type="button" disabled={sending} onClick={confirmSend}
            className="btn rounded-pill px-3 fw-semibold"
            style={{ background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', border: 0, fontSize: 13, boxShadow: '0 4px 10px rgba(124,58,237,0.30)', opacity: sending ? 0.7 : 1 }}>
            <i className={sending ? 'ri-loader-4-line me-1' : 'ri-send-plane-line me-1'}
              style={{ animation: sending ? 'onb-spin 0.8s linear infinite' : undefined }} />
            {sending ? 'Sending…' : 'Yes, send'}
          </button>
        </div>
      </ModalBody>
    </Modal>
    </>
  );
}

/**
 * Rehire an exited employee.
 *
 * Two ways back, and the difference matters: reactivating restores the record
 * exactly as it was, while re-onboarding drops them below the "fully
 * onboarded" gate so the wizard reopens and HR can correct bank details,
 * address, documents — anything that has moved on since they left. Until that
 * is finished again they stay out of payroll, the manager picker and Exit
 * Management, which is the point.
 */
function RehireModal({ employee, onClose, onDone }: {
  employee: EmployeeRow | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [restart, setRestart] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  /* Rejoining date — the day they return, and the new joining date on the
     record. Defaults to today and cannot be moved into the past: a rejoin
     that already happened is not a rehire, it is a correction. Mirrors the
     server rule in ExitController::rehire(). (#120) */
  const todayIso = new Date().toISOString().slice(0, 10);
  const [rejoinDate, setRejoinDate] = useState(todayIso);
  const [dateErr, setDateErr] = useState<string | null>(null);

  useEffect(() => {
    if (employee) { setRestart(false); setNote(''); setRejoinDate(todayIso); setDateErr(null); }
  }, [employee?.id]);

  const submit = async () => {
    if (!employee || busy) return;
    if (!rejoinDate) { setDateErr('Rejoining date is required.'); return; }
    if (rejoinDate < todayIso) {
      setDateErr('The rejoining date cannot be in the past — it is the day this employee returns.');
      return;
    }
    setDateErr(null);
    setBusy(true);
    try {
      const { data } = await api.post(`/employees/${employee.id}/rehire`, {
        restart_onboarding: restart,
        note: note.trim() || null,
        rejoining_date: rejoinDate,
      });
      toast.success('Employee rehired', data?.message
        || 'Employee reactivated and now shows in the active employee list.');
      onDone();
    } catch (err: any) {
      toast.error('Could not rehire', err?.response?.data?.message || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={!!employee} toggle={() => { if (!busy) onClose(); }} centered size="lg"
           backdrop="static" contentClassName="border-0 ep-modal">
      <ModalBody className="p-0" style={{ borderRadius: 16, overflow: 'hidden' }}>
        <div className="ep-head">
          <div className="ep-head-top">
            <span className="ep-head-avatar" style={{ background: 'linear-gradient(135deg,#059669,#10b981)' }}>
              <i className="ri-user-follow-line" />
            </span>
            <div className="ep-head-text">
              <div className="ep-head-title-row"><div className="ep-head-title">Rehire Employee</div></div>
              <div className="ep-head-sub">
                {employee?.name} · {employee?.empId} — activate this employee again
              </div>
            </div>
            <button type="button" className="ep-close" onClick={onClose} disabled={busy} aria-label="Close">
              <i className="ri-close-line" />
            </button>
          </div>
        </div>

        <div style={{ padding: 18, background: 'var(--vz-secondary-bg)' }}>
          <div className="ep-section-label" style={{ marginBottom: 10 }}>How should they come back?</div>
          <div className="etp-grid etp-grid--pair">
            <button type="button" disabled={busy}
              className={`etp-card${!restart ? ' is-on' : ''}`}
              style={{ ['--etp-accent' as any]: '#0d9488' }}
              onClick={() => setRestart(false)}>
              <span className="etp-ico"><i className="ri-user-follow-line" /></span>
              <span className="etp-body">
                <span className="etp-title">Reactivate only</span>
                <span className="etp-desc">
                  Switch the login back on and return them to the active employee list with their
                  record exactly as it was. Nothing to re-enter.
                </span>
              </span>
            </button>

            <button type="button" disabled={busy}
              className={`etp-card${restart ? ' is-on' : ''}`}
              style={{ ['--etp-accent' as any]: '#7c3aed' }}
              onClick={() => setRestart(true)}>
              <span className="etp-ico"><i className="ri-refresh-line" /></span>
              <span className="etp-body">
                <span className="etp-title">Reactivate and re-onboard</span>
                <span className="etp-desc">
                  Same, but reopens onboarding so their details can be updated — bank account,
                  address, documents. They stay out of payroll and the manager picker until it's complete.
                </span>
              </span>
            </button>
          </div>

          {/* Rejoining date. Applies to BOTH ways back — "Reactivate only"
              restores the record as it was, but the date they return is new
              information either way, and payroll, tenure and probation all key
              off it. `min` blocks the past in the picker; submit() re-checks it
              because a typed value can bypass `min`, and the server checks it
              again. (#120)
              Date and note share a row (they stack below md). */}
          <div className="row g-3 mt-0">
          <div className="col-md-3">
            <label className="ep-label" style={{ fontSize: 11.5, fontWeight: 700 }}>
              Rejoining Date <span style={{ color: '#dc2626' }}>*</span>
            </label>
            <MasterDatePicker
              value={rejoinDate}
              onChange={v => { setRejoinDate(v); setDateErr(null); }}
              disabled={busy}
              placeholder="dd-mm-yyyy"
              minDate={todayIso}
              invalid={!!dateErr}
            />
            {dateErr
              ? <small className="d-block" style={{ color: '#dc2626', fontSize: 11, marginTop: 3 }}>{dateErr}</small>
              : (
                <small className="d-block text-muted" style={{ fontSize: 11, marginTop: 3 }}>
                  Becomes their joining date. Salary Effective From follows it, and the return
                  month&apos;s payroll is pro-rated from it.
                </small>
              )}
          </div>

          <div className="col-md-9">
            <label className="ep-label" style={{ fontSize: 11.5, fontWeight: 700 }}>Note (optional)</label>
            <input className="ep-input" value={note} maxLength={500} disabled={busy}
              onChange={e => setNote(e.target.value)}
              placeholder="Why this employee is being rehired" />
          </div>
          </div>

          <div className="etp-foot">
            <div className="etp-note">
              <i className="ri-information-line" />
              The original exit stays on record — what they resigned for, when they left and what was
              settled — it just stops counting them as exited.
            </div>
            <div className="d-flex gap-2">
              <button type="button" className="etp-cancel" onClick={onClose} disabled={busy}>Cancel</button>
              <button type="button" className="ep-btn ep-btn--complete" onClick={submit} disabled={busy}>
                <i className={busy ? 'ri-loader-4-line ri-spin' : 'ri-check-line'} />
                {busy ? 'Rehiring…' : 'Rehire Employee'}
              </button>
            </div>
          </div>
        </div>
      </ModalBody>
    </Modal>
  );
}

/**
 * Exit-type picker. This is the FIRST thing "Initiate Exit" opens — the exit
 * wizard isn't mounted until a type has been chosen, because the type decides
 * the stage list (a settlement stage is inserted for two of the three types).
 * Showing the wizard first and then covering it with this popup told the user
 * the process had already started, which it hadn't.
 *
 * The same component is reused from Stage 1's "Change" button, where a type is
 * already set — that's the only case with a close button, since the initiation
 * flow has nothing to go back to.
 */
function ExitTypePickerModal({ open, employee, current, onClose, onPick, busy }: {
  open: boolean;
  employee: EmployeeRow | null;
  current: string;
  onClose: () => void;
  onPick: (value: string, noticeChoice: NoticeChoice) => void;
  busy?: boolean;
}) {
  /* Two-step: pick a tile, then Continue. Committing on the first click made
     an irreversible choice (the type is locked for the life of the case) a
     single mis-click away. */
  const [selected, setSelected] = useState(current || '');
  /* Termination asks a SECOND question before the case opens: is the notice
     period being paid in lieu, or not? It cannot be derived — the same
     dismissal can go either way and only HR knows which — and it prices the
     F&F, so it is answered here rather than discovered on Stage 3.
     Rendered as a second step of THIS modal, not a modal on top of it: the
     wizard already stacks (see BatchPaymentModal's z-index fix) and a popup
     over a popup is where those bugs come from. */
  const [step, setStep]     = useState<'type' | 'notice'>('type');
  const [choice, setChoice] = useState<NoticeChoice>(null);
  useEffect(() => {
    if (!open) return;
    setSelected(current || '');
    setStep('type');
    setChoice(null);          // never pre-selected — FDD §4.1
  }, [open, current]);

  const needsNoticeChoice = selected === 'Termination';
  /* An employee still on probation serves no notice period, so "Pay for Notice
     Period" has nothing to price. Blocked here as well as on Stage 1 — asking
     the question, accepting "Pay", and only then showing "no notice period is
     served" on the next screen is how the two ended up contradicting. */
  const pickerNoticeWaived = isOnProbation(employee?.probationEndIso);

  return (
    /* Narrower on the notice step — two cards, not three, so the lg width left
       a lot of empty space either side and stretched each card wider than its
       own text needed. */
    <Modal isOpen={open && !!employee} toggle={() => { if (!busy) onClose(); }}
           centered size="lg" backdrop="static" contentClassName="border-0 ep-modal"
           style={step === 'notice' ? { maxWidth: 640 } : undefined}>
      <ModalBody className="p-0" style={{ borderRadius: 16, overflow: 'hidden' }}>
        <div className="ep-head">
          <div className="ep-head-top">
            <span className="ep-head-avatar" style={{ background: 'linear-gradient(135deg,#7c3aed,#a855f7)' }}>
              <i className={step === 'notice' ? 'ri-time-line' : 'ri-logout-box-r-line'} />
            </span>
            <div className="ep-head-text">
              <div className="ep-head-title-row">
                <div className="ep-head-title">
                  {step === 'notice' ? 'Termination Notice Period' : (current ? 'Change Exit Type' : 'Initiate Exit')}
                </div>
              </div>
              <div className="ep-head-sub">
                {employee?.name} · {employee?.empId} — {step === 'notice'
                  ? 'how is the notice period handled?'
                  : 'choose the exit type to start the process'}
              </div>
            </div>
            {/* Always closable. Backing out of a first-time initiation is safe
                — nothing is written until a type is picked — so the only time
                it's blocked is while that write is in flight. */}
            <button type="button" className="ep-close" onClick={onClose} disabled={busy} aria-label="Close">
              <i className="ri-close-line" />
            </button>
          </div>
        </div>
        <div style={{ padding: 18, background: 'var(--vz-secondary-bg)' }}>
          {step === 'type' ? (
            /* --tiles: three square boxes side by side. The Rehire picker reuses
               .etp-grid without this modifier and stays as stacked rows. */
            <div className="etp-grid etp-grid--tiles">
              {EXIT_TYPE_CHOICES.map(c => (
                <button
                  key={c.value}
                  type="button"
                  disabled={busy}
                  aria-pressed={selected === c.value}
                  className={`etp-card${selected === c.value ? ' is-on' : ''}`}
                  style={{ ['--etp-accent' as any]: c.accent }}
                  onClick={() => setSelected(c.value)}
                >
                  <span className="etp-ico"><i className={c.icon} /></span>
                  <span className="etp-body">
                    <span className="etp-title">{c.label}</span>
                    <span className="etp-desc">{c.desc}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            /* --tiles, same as the exit-type step: the two options are a
               side-by-side choice, not a list. The modifier is count-agnostic
               (grid-auto-flow: column / 1fr), so two cards split the row
               evenly, and it collapses back to stacked rows under 720px. */
            <div className="etp-grid etp-grid--tiles">
              {NOTICE_CHOICES.map(c => {
                const na = pickerNoticeWaived && c.value === 'pay';
                return (
                <button
                  key={c.value}
                  type="button"
                  disabled={busy}
                  aria-disabled={na}
                  aria-pressed={choice === c.value}
                  className={`etp-card${choice === c.value ? ' is-on' : ''}`}
                  /* The shared --tiles rule sets min-height 172px and top-aligns,
                     which suits the three exit-type cards and their longer copy.
                     Two short cards left a block of dead space underneath, so
                     these centre their content and stand shorter. Inline rather
                     than in recruitment.css — that file is shared with the
                     recruitment pages and this is the only caller that wants it. */
                  style={{
                    ['--etp-accent' as any]: c.accent, minHeight: 138, justifyContent: 'center',
                    ...(na ? { opacity: 0.45, filter: 'grayscale(1)', cursor: 'not-allowed' } : {}),
                  }}
                  title={na ? 'No notice period is served on probation, so nothing can be paid in lieu of it.' : c.desc}
                  onClick={() => { if (!na) setChoice(c.value); }}
                >
                  <span className="etp-ico"><i className={na ? 'ri-forbid-2-line' : c.icon} /></span>
                  <span className="etp-body" style={{ flex: 'none' }}>
                    <span className="etp-title">{c.label}</span>
                    <span className="etp-desc">
                      {na ? 'Not available — employee is on probation, so no notice period is served.' : c.desc}
                    </span>
                  </span>
                </button>
                );
              })}
            </div>
          )}
          <div className="etp-foot">
            {/* Note sits on the SAME row as the actions, filling the space to
                their left. */}
            <div className="etp-note">
              <i className="ri-alert-line" />
              {step === 'type' ? (
                /* Say WHY the notice question won't be asked. Skipping it
                   silently would look like the popup was simply missed. */
                needsNoticeChoice && pickerNoticeWaived ? (
                  <div className="etp-note-text">
                    {employee?.name || 'This employee'} is on probation — <strong>no notice is served</strong>, so the notice payment question is skipped.
                  </div>
                ) : (
                  <div className="etp-note-text">
                    Sets how notice is settled and which stages the exit runs.
                    <strong> Cannot be changed once the exit has started</strong> — pick carefully.
                  </div>
                )
              ) : (
                <div className="etp-note-text">Can be changed on Stage 1 — <strong>locked once the F&amp;F is paid</strong>.</div>
              )}
            </div>
            <div className="etp-actions">
              {step === 'notice' ? (
                <button type="button" className="etp-cancel" onClick={() => setStep('type')} disabled={busy}>
                  <i className="ri-arrow-left-line" />Back
                </button>
              ) : (
                <button type="button" className="etp-cancel" onClick={onClose} disabled={busy}>
                  Cancel
                </button>
              )}
              <button
                type="button"
                className="etp-continue"
                /* Step 1 needs a type; step 2 needs an answer. Nothing is
                   pre-selected on either, so Continue starts disabled both
                   times — the user cannot fall through the notice question. */
                disabled={busy || (step === 'type' ? !selected : !choice)}
                title={step === 'notice'
                  ? (choice ? 'Start the exit' : 'Select how the notice period is handled')
                  : (selected ? 'Continue' : 'Select an exit type first')}
                onClick={() => {
                  if (!selected) return;
                  /* A termination detours through the notice question before
                     anything is written; every other type opens the case now.
                     EXCEPT on probation: no notice period is served, so "Pay"
                     is not a valid answer and the question has only one. Asking
                     it anyway is a click that can only be answered one way, so
                     the case opens straight away as No-Pay. */
                  if (step === 'type' && needsNoticeChoice) {
                    if (pickerNoticeWaived) { onPick(selected, 'no_pay'); return; }
                    setStep('notice');
                    return;
                  }
                  if (step === 'notice' && !choice) return;
                  onPick(selected, needsNoticeChoice ? choice : null);
                }}
              >
                {busy ? <><i className="ri-loader-4-line ri-spin" />Starting…</> : <>Continue<i className="ri-arrow-right-line" /></>}
              </button>
            </div>
          </div>
        </div>
      </ModalBody>
    </Modal>
  );
}

/* Read-only recap of the notice-period settlement, shared by both settlement
   stages. Everything except the salary basis is derived from Stage 1, so this
   is a summary with two inputs rather than a form. */
function SettlementSummary({
  settle, settlement, status, monthly, fmtMoney,
}: {
  settle: { required: number; served: number; unserved: number; perDay: number; monthDays: number; amount: number };
  settlement: Settlement;
  status: string;
  monthly: string;
  fmtMoney: (n: number) => string;
}) {
  const tone = status === 'Settled' ? 'is-ok' : status === 'Rejected' ? 'is-no' : status === 'NA' ? 'is-na' : 'is-due';
  return (
    <div className={`ep-settle ${tone}`}>
      <div className="ep-settle-band">
        <div>
          <div className="ep-settle-lbl">
            {settlement === 'recover' ? 'Recoverable from employee' : 'Payable to employee'}
          </div>
          <div className="ep-settle-amt">{fmtMoney(settle.amount)}</div>
          <div className="ep-settle-sub">
            {settle.unserved} unserved day{settle.unserved === 1 ? '' : 's'} × {fmtMoney(settle.perDay)}/day
          </div>
        </div>
        <span className="ep-settle-chip">
          {status === 'NA' ? 'Not applicable'
            : status === 'Settled' ? 'Settled'
            : status === 'Rejected' ? 'Rejected'
            : settlement === 'recover' ? 'Pending verification' : 'Pending payment'}
        </span>
      </div>
      <div className="ep-settle-grid">
        <div><span>Notice days {settlement === 'pay_in_lieu' ? 'payable' : 'required'}</span><strong>{settle.required}</strong></div>
        <div><span>Days served</span><strong>{settle.served}</strong></div>
        <div><span>{settlement === 'pay_in_lieu' ? 'Days to pay' : 'Days unserved'}</span><strong>{settle.unserved}</strong></div>
        {/* Fixed, not a choice: the notice recovery is always priced on monthly
            GROSS ÷ the exit month's days (#130). Unserved notice is a charge
            against the whole package those days would have earned, not the
            basic component alone. Kept a constant rather than a picker because
            two selectable bases meant two different figures for one settlement. */}
        <div><span>Salary basis</span><strong>Monthly Gross</strong></div>
        <div>
          {/* Read-only: resolved from the employee's in-force salary structure
              (annual ÷ 12 as the fallback), so an editable box here only let the
              recovery be priced off a figure that doesn't match payroll. */}
          <span>Monthly gross</span><strong>{fmtMoney(Number(monthly) || 0)}</strong>
        </div>
        {/* The divisor is on screen: a per-day rate with no stated basis is the
            one number on this card nobody can verify by eye, and it is exactly
            the one that was wrong. */}
        <div><span>Per-day rate <span style={{ opacity: 0.7 }}>(gross ÷ {settle.monthDays})</span></span><strong>{fmtMoney(settle.perDay)}</strong></div>
      </div>
    </div>
  );
}

/* One line of the Full & Final breakdown.

   Most lines on this card are computed — payroll's exit-month figure, the
   claims the Expense module owes, the advances still outstanding. Exactly ONE
   is typed by hand (Other Recovery). Both used to render as an <input>, and
   because the computed ones arrive carrying a figure while the typed one
   starts empty, the affordance came out BACKWARDS: the locked boxes looked
   filled-in and alive, and the only box anybody may actually type in was the
   one showing grey placeholder text (CBC #98).

   So a computed line no longer draws a control at all — it is a locked figure
   with a padlock. The one field on the card that IS a control is the only
   thing on screen shaped like one, and says so on its label. */
function FnfRow({ label, value, onChange, deduction, readOnly, hint }: {
  label: string; value: string | null | undefined; onChange?: (v: string) => void;
  deduction?: boolean; readOnly?: boolean; hint?: string;
}) {
  const editable = !readOnly && !!onChange;
  return (
    <div className={`ep-fnf-row${deduction ? ' is-ded' : ''}${editable ? ' is-editable' : ''}`}>
      <span className="ep-fnf-label">
        {/* The "Editable" pill that used to sit here is gone. The field itself
            now carries the affordance — a bordered box with a ₹ prefix and a
            focus ring, against locked rows that draw no control at all — so the
            badge was labelling something the row already says. */}
        <span className="ep-fnf-label-top">{label}</span>
        {hint && <em className="ep-fnf-hint">{hint}</em>}
      </span>
      <span className="ep-fnf-amt">
        {deduction && <i className="ep-fnf-sign">−</i>}
        {editable ? (
          /* `value ?? ''` — the input must stay CONTROLLED. A saved blank round-
             trips through the API as null (ConvertEmptyStringsToNull), and a
             null here would flip the field to uncontrolled mid-life, so it stops
             tracking state. The load path already normalises; this is the leaf
             guard so no future caller can reintroduce it. */
          <span className="ep-fnf-field">
            <i className="ep-fnf-cur">₹</i>
            <input
              className="ep-fnf-in" type="number" min={0} step="0.01" value={value ?? ''}
              onChange={e => onChange!(e.target.value)} placeholder="0.00"
              aria-label={`${label} — enter an amount`}
              title="Free input — type any amount to deduct from this settlement"
            />
          </span>
        ) : (
          <span className="ep-fnf-ro" title="Calculated automatically — not editable here">
            <i className="ri-lock-2-line" />
            <span>{value ?? '0'}</span>
          </span>
        )}
      </span>
    </div>
  );
}

/* Component-level breakdown of "Salary for the Exit Month", laid out like the
   payslip's Earnings / Deductions tables so the two read the same way — the
   figure is produced by the SAME payroll engine
   (PayrollService::earnedSalaryForExitMonth → computeForEmployee), it is just
   settled in the F&F instead of in that month's run.

   One deliberate difference from the payslip: any ADVANCE recovery the engine
   deducted for the month is left out here. The F&F recovers the FULL
   outstanding advance on its own "Advance Recovery" line below, and the
   backend adds the month's EMI back into `amount` for exactly that reason
   (see earnedSalaryForExitMonth). Listing it in both places would show the
   same rupees being taken twice. Loan recovery is NOT added back, so it stays.

   With that exclusion, the arithmetic shown closes:
     gross earnings − deductions shown = the amount on the row above.        */
function FnfSalaryBreakdown({ payroll, fmtMoney }: {
  payroll: any; fmtMoney: (n: number) => string;
}) {
  /* Collapsed by default. The F&F stage is a list of settlement lines; a
     permanently-open component table for one of them buries the others under a
     screen of payroll detail. It is opened when somebody is checking the
     figure, which is not most of the time. */
  const [open, setOpen] = useState(false);
  const fmtDmy = (iso?: string | null) => {
    if (!iso) return '—';
    try {
      return new Date(iso + 'T00:00:00')
        .toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch { return String(iso); }
  };
  const b = payroll?.breakdown;
  /* Only a genuinely absent payroll basis hides this — an employee who never
     ran through a cycle at all, where there is nothing to tabulate.

     An EARLY EXIT no longer hides it. It used to: the settlement is zero, so
     the panel was suppressed as noise. But the zero is a POLICY decision, and
     suppressing the panel left "Salary for the Exit Month ₹0" standing alone
     with no way for Finance to see the cycle it was computed from, or to check
     the rule had been applied to the right person. The engine now returns the
     real cycle with an Early Exit Recovery line that takes it all back
     (PayrollService::earnedSalaryForExitMonth), so the table shows the money
     that was given up and closes on zero — which is the thing worth seeing. */
  if (!payroll || !b) return null;

  const earnings: any[] = Array.isArray(b.earnings) ? b.earnings.filter((r: any) => Number(r?.amount) !== 0) : [];
  const deductions: any[] = (Array.isArray(b.deductions) ? b.deductions : [])
    .filter((r: any) => r?.code !== 'advance' && Number(r?.amount) !== 0);
  if (!earnings.length && !deductions.length) return null;

  const totalEarnings   = earnings.reduce((s, r) => s + Number(r.amount || 0), 0);
  const totalDeductions = deductions.reduce((s, r) => s + Number(r.amount || 0), 0);
  const advanceHeld     = (Array.isArray(b.deductions) ? b.deductions : [])
    .filter((r: any) => r?.code === 'advance')
    .reduce((s: number, r: any) => s + Number(r.amount || 0), 0);

  /* The component rows show the MONTHLY PACKAGE exactly as the employee
     master / onboarding Compensation step shows it — Basic ₹28,125, HRA
     ₹16,875 and so on. `b.earnings` holds the same heads ALREADY pro-rated to
     the days on the books, which is why this card used to disagree with the
     master under identical labels. The pro-rated figure is still shown, but as
     a derived line ("Salary for This Cycle") rather than in place of the
     package, so both are on screen and the step between them is visible.

     Fallback to the pro-rated list for a payload from before
     structure_components existed, minus the OT / bonus lines, which are not
     part of the package. */
  const extras: any[] = (Array.isArray(b.extra_earnings) ? b.extra_earnings : [])
    .filter((r: any) => Number(r?.amount) !== 0);
  const extraCodes = new Set(extras.map((r: any) => r.code));
  const components: any[] = (Array.isArray(b.structure_components) && b.structure_components.length
    ? b.structure_components
    : earnings.filter((r: any) => !extraCodes.has(r.code))
  ).filter((r: any) => Number(r?.amount) !== 0);

  const monthlyFull   = Number(b.monthly_gross_full || 0)
    || components.reduce((s: number, r: any) => s + Number(r.amount || 0), 0);
  const structureFor  = Number(b.structure_gross || 0);
  const perDay        = Number(b.per_day_rate || 0);
  const proration     = Number(b.proration ?? 1);
  const activeDays    = Number(b.active_days || 0);
  const cycleDays     = Number(b.cycle_days || 0);
  const workingDays   = Number(b.working_days || 0);
  const paidDays      = Number(b.paid_days || 0);
  const lopDays       = Number(b.lop_days || 0);
  const nDays = (n: number) => `${Number(n.toFixed(2))}`;
  /* Two different per-day rates exist and they are NOT interchangeable:
       · gross ÷ cycle days   — prices the pro-ration for a mid-cycle exit.
       · LOP per day          — prices an absent day, on whatever basis the
                                BRANCH's LOP policy sets (basic or gross,
                                calendar or working days).
     Each is shown next to the figure it actually produced. */
  const perDayGross = cycleDays > 0 && monthlyFull > 0 ? monthlyFull / cycleDays : 0;
  const divisorDays = Number(b.lop_divisor_days || 0);
  const perDayBasis = perDay > 0 && divisorDays > 0
    ? `${b.lop_basis === 'gross' ? `Monthly gross ${fmtMoney(monthlyFull)}` : `Monthly basic ${fmtMoney(Number(b.monthly_basic_full || 0))}`}`
      + ` ÷ ${nDays(divisorDays)} ${b.lop_divisor === 'working' ? 'working' : 'calendar'} days`
    : '';
  // Mid-cycle exit / join: the package was pro-rated before anything else was
  // applied. On a full month the two figures are equal and the step is noise.
  const isProrated = structureFor > 0 && proration < 1;

  /* Paid days = the CALENDAR days on the books this cycle, less LOP.
   *
   * It used to report `paid_days`, which counts attendance-paid WORKING days
   * and so excludes week-offs and holidays — days the employee is paid for
   * without attending. The card then contradicted itself: the chip read "Paid
   * days 12" while the money beside it was priced as ₹3,225.81/day × 14 and the
   * row below read "Days Paid 14 of 31". Two figures, one label, and the one on
   * the chip was not the one the salary was built from.
   *
   * `active_days` is that basis, so the chip reports it — minus LOP, because a
   * day docked for loss of pay is precisely a day not paid for. The
   * attendance-based count is not lost: it still reads out under Days Paid as
   * "attendance: X of Y working days paid", where the label says what it is. */
  const paidCalendarDays = Math.max(0, activeDays - lopDays);

  /* The cycle's days, accounted for by REASON rather than as one total.
     Every row is a count and a paid/unpaid verdict — no dates, and no money:
     the figures live in the cycle card, this only says what the days were.
     Present is derived (paid working days minus the holidays and paid leave
     already credited inside it) so the rows sum to the days on the books
     instead of counting a holiday twice. */
  /* The week-offs that were PAID, not the ones that fell in the window.
   *
   * These differ when an unpaid leave covers a week-off: the sandwich rule
   * docks it, so it earns nothing and is already counted inside lop_days.
   * Listing the calendar count as "Weekly offs PAID" put those same days in
   * two rows at once, and the table then summed to more days than the employee
   * was employed — 15 against 13 on the books. The money was never wrong; the
   * account of it was. Falls back to the calendar count on a slip computed
   * before the field existed. (QA #14) */
  const weekOffDays   = b.weekoff_paid_days !== undefined && b.weekoff_paid_days !== null
    ? Number(b.weekoff_paid_days)
    : Number(b.weekoff_days || 0);
  const holidayDays   = Number(b.holiday_days || 0);
  const paidLeaveDays = Number(b.paid_leave_days || 0);
  /* Present is what is LEFT of the paid days once the other paid reasons are
     taken out — week-offs included, because paid_days credits them too. Leaving
     them in made Present absorb them and the rows over-count. */
  const presentOnly   = Math.max(0, paidDays - holidayDays - paidLeaveDays - weekOffDays);
  /* Every category is listed even at zero — this is an account of the cycle's
     days, and "no paid leave" is an answer the reader wants, not a row to hide.
     Dropping the empties made the table change shape between employees. */
  const dayRows = [
    { label: 'Present',       days: presentOnly,   paid: true },
    { label: 'Weekly offs',   days: weekOffDays,   paid: true },
    { label: 'Holidays',      days: holidayDays,   paid: true },
    { label: 'Paid leave',    days: paidLeaveDays, paid: true },
    { label: 'Loss of Pay (Absent / unpaid leave)', days: lopDays, paid: false },
  ];
  const dayTotal = dayRows.reduce((t, r) => t + r.days, 0);
  /* `title` on the day chips, because the pair that reads as a contradiction
     is "Working days 19" here against "Total days on the books 25" below.
     Both are right and they measure different things — the six-day gap is the
     week-offs and holidays, itemised row by row in that very table — but a
     reader has no way to know that from two bare numbers (QA #118). */
  const stats = [
    /* The hint used to say "minus week-offs and holidays", which is not what
       the engine does: working_days is every CALENDAR day in the window, and a
       week-off is paid out of it rather than removed from it (CBC #11). Stating
       the wrong basis is what makes the day table look like it double counts.
       (QA #14) */
    { label: 'Working days', value: b.working_days, hint: 'Calendar days employed this cycle — week-offs and holidays are paid out of these, not excluded.' },
    { label: 'Paid days',    value: activeDays > 0 ? paidCalendarDays : b.paid_days, hint: 'Calendar days on the books, less loss of pay.' },
    { label: 'LOP days',     value: b.lop_days, hint: 'Days docked as loss of pay (absent / unpaid leave).' },
    { label: 'OT hours',     value: b.overtime_hours, hint: 'Approved overtime hours this cycle.' },
  ].filter(s => Number(s.value) > 0 || s.label === 'Paid days');
  /* Which salary structure version priced this cycle — the same rule and the
     same "v1 → v2" range the payslip shows when a revision lands mid-month. */
  const verList: number[] = Array.isArray(payroll?.salary_versions) ? payroll.salary_versions : [];
  const verLabel = payroll?.salary_version
    ? (verList.length > 1 ? `v${verList[0]} → v${verList[verList.length - 1]}` : `v${payroll.salary_version}`)
    : null;
  const verFrom = payroll?.salary_version_from
    ? new Date(payroll.salary_version_from).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : null;

  return (
    <>
      <button
        type="button"
        className={`ep-fnf-bd-toggle${open ? ' is-open' : ''}`}
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
      >
        <i className={open ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'} />
        <span>{open ? 'Hide full breakdown' : 'See full breakdown'}</span>
        <em>
          {payroll.cycle} · gross {fmtMoney(totalEarnings)} − deductions {fmtMoney(totalDeductions)}
        </em>
      </button>

      {open && (
    <div className="ep-fnf-bd">
      <div className="ep-fnf-bd-head">
        <span>Breakdown — {payroll.cycle}</span>
        <div className="ep-fnf-bd-stats">
          {verLabel && (
            <span
              className="is-ver"
              title={`Salary structure version that priced this cycle${verFrom ? ` · effective from ${verFrom}` : ''}`}
            >
              <em>Salary Version</em>{verLabel}
            </span>
          )}
          {stats.map(s => (
            <span key={s.label} title={s.hint}><em>{s.label}</em>{Number(s.value)}</span>
          ))}
        </div>
      </div>

      <div className="ep-fnf-bd-grid">
        <div className="ep-fnf-bd-card">
          <div className="ep-fnf-bd-card-head is-earn">
            <span className="ep-fnf-bd-dot" /> EARNINGS — MONTHLY SALARY
          </div>
          <table className="ep-fnf-bd-table">
            <tbody>
              {/* The monthly package, verbatim from the salary structure —
                  same heads and same figures as Edit Employee → Compensation
                  and the onboarding Compensation step. */}
              {components.map((r, i) => (
                <tr key={`${r.code ?? r.label}-${i}`}>
                  <td>{r.label}</td>
                  <td>{fmtMoney(Number(r.amount || 0))}</td>
                </tr>
              ))}
              {!components.length && <tr><td colSpan={2} className="is-empty">No earning components.</td></tr>}
            </tbody>
            <tfoot>
              {/* The left card stops at the package — everything that turns it
                  into THIS cycle's money lives in the right-hand card, so the
                  two read as "what they're paid" then "what they earned". */}
              <tr className="is-earn">
                <td>Monthly Gross<em>Basic + allowances, as per the salary structure</em></td>
                <td>{fmtMoney(monthlyFull)}</td>
              </tr>
              {/* Annual CTC — the same package read as a year. (#124)
                  Derived from the monthly gross above rather than from
                  employees.annual_salary: the payslip and every figure in this
                  card are built from the salary STRUCTURE, and the two columns
                  can disagree (#133), so taking the annual from anywhere else
                  would put a number here that does not reconcile with the row
                  directly above it. Hidden when there is no package to
                  annualise, rather than printing ₹0.00. */}
              {monthlyFull > 0 && (
                <tr className="is-earn">
                  <td>Annual CTC<em>Monthly gross × 12</em></td>
                  <td>{fmtMoney(monthlyFull * 12)}</td>
                </tr>
              )}
            </tfoot>
          </table>

          {/* What the days on the books were made of.
              The cycle card beside this one says how many days were paid; it
              could not say WHY — a week-off and an absence both just vanished
              into a total. Counts only, no dates and no money: the arithmetic
              is the other card's job, this one only accounts for the days. */}
          <div className="ep-fnf-bd-card-head is-earn" style={{ marginTop: 14 }}>
            <span className="ep-fnf-bd-dot" /> DAYS — HOW THE CYCLE BREAKS DOWN
          </div>
          <table className="ep-fnf-bd-table ep-fnf-days">
            <tbody>
              {dayRows.map(r => (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  {/* Its own column rather than a caption under the label: the
                      paid/unpaid verdict is the thing being scanned down, and
                      as a sub-line it read as a description of the row instead
                      of a value in it. */}
                  <td className={`ep-fnf-days-tag${r.paid ? '' : ' is-unpaid'}`}>
                    {r.paid ? 'Paid' : 'Unpaid'}
                  </td>
                  <td>{nDays(r.days)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="is-earn">
                <td>Total days on the books<em>Employed this cycle</em></td>
                <td />
                <td>{nDays(dayTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="ep-fnf-bd-card">
          <div className="ep-fnf-bd-card-head is-earn">
            <span className="ep-fnf-bd-dot" /> THIS CYCLE{payroll.cycle ? ` — ${String(payroll.cycle).toUpperCase()}` : ''}
          </div>
          <table className="ep-fnf-bd-table">
            <tbody>
              {/* How the monthly package on the left becomes this cycle's pay:
                  one day of it, times the days on the books. */}
              <tr>
                <td>
                  Salary for This Cycle
                  <em>
                    {perDayGross > 0 && `${fmtMoney(perDayGross)}/day × `}
                    {nDays(activeDays)} day(s) on the books
                    {cycleDays > 0 && ` of ${nDays(cycleDays)}`}
                  </em>
                </td>
                <td>{fmtMoney(structureFor)}</td>
              </tr>
              {perDayGross > 0 && (
                <tr className="is-sub">
                  <td>
                    One Day&apos;s Salary
                    <em>Monthly gross {fmtMoney(monthlyFull)} ÷ {nDays(cycleDays)} calendar days</em>
                  </td>
                  <td>{fmtMoney(perDayGross)}</td>
                </tr>
              )}
              {activeDays > 0 && (
                <tr className="is-sub">
                  <td>
                    Days Paid
                    {/* Calendar days on the books — NOT the attendance-paid
                        working days, which the header chips report separately
                        (they read 0 of 14 here because no attendance was
                        recorded, so every working day fell to LOP). Two
                        different counts; labelling makes them tellable apart
                        instead of looking like a contradiction. */}
                    <em>
                      calendar days employed this cycle
                      {workingDays > 0 && ` · attendance: ${nDays(paidDays)} of ${nDays(workingDays)} working days paid`}
                    </em>
                  </td>
                  <td>{nDays(activeDays)}{cycleDays > 0 && ` of ${nDays(cycleDays)}`}</td>
                </tr>
              )}

              {/* Overtime / bonus sit OUTSIDE the package — they are added to
                  the cycle's pay, never pro-rated with it. */}
              {extras.map((r, i) => (
                <tr key={`x-${r.code ?? r.label}-${i}`}>
                  <td>{r.label}</td>
                  <td>{fmtMoney(Number(r.amount || 0))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {/* Labelled "this cycle" on purpose: sitting beside the full
                  monthly package, a bare "Total Earnings" that reads lower
                  looks like an error rather than a pro-ration. */}
              <tr className="is-earn">
                <td>Total Earnings{isProrated ? ' (this cycle)' : ''}</td>
                <td>{fmtMoney(totalEarnings)}</td>
              </tr>
            </tfoot>
          </table>

          <div className="ep-fnf-bd-card-head is-ded is-mid">
            <span className="ep-fnf-bd-dot" /> DEDUCTIONS
          </div>
          <table className="ep-fnf-bd-table">
            <tbody>
              {deductions.map((r, i) => (
                <tr key={`${r.code ?? r.label}-${i}`}>
                  <td>
                    {r.label}
                    {/* Show the workings on the loss-of-pay line — it is the
                        one deduction whose size follows from the days above.
                        It is priced at the BRANCH LOP rate, which is a
                        different rate from the per-day salary above (basic vs
                        gross), so the caption names its basis rather than
                        leaving two unequal "per day" figures on one card.
                        Suppressed when the two don't reconcile: the engine caps
                        LOP at the pro-rated basic, and a caption that doesn't
                        multiply out to the figure beside it is worse than no
                        caption at all. */}
                    {r.code === 'lop' && lopDays > 0 && perDay > 0
                      && Math.abs(lopDays * perDay - Number(r.amount || 0)) < 1 && (
                      <em>
                        {nDays(lopDays)} day(s) × {fmtMoney(perDay)}
                        {perDayBasis && ` — ${perDayBasis.toLowerCase()}`}
                      </em>
                    )}
                  </td>
                  <td>{fmtMoney(Number(r.amount || 0))}</td>
                </tr>
              ))}
              {!deductions.length && <tr><td colSpan={2} className="is-empty">No deductions this cycle.</td></tr>}
            </tbody>
            <tfoot>
              <tr className="is-ded"><td>Total Deductions</td><td>{fmtMoney(totalDeductions)}</td></tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="ep-fnf-bd-net">
        <span>
          {payroll?.is_provisional
            ? <>Earned up to <strong>today</strong> — gross {fmtMoney(totalEarnings)} − deductions {fmtMoney(totalDeductions)}</>
            : <>Earned up to the last working day — gross {fmtMoney(totalEarnings)} − deductions {fmtMoney(totalDeductions)}</>}
        </span>
        <strong>{fmtMoney(totalEarnings - totalDeductions)}</strong>
      </div>

      {/* Sits directly under the total it qualifies: the figure above is
          earnings SO FAR, because the last working day has not arrived. Amber,
          not the usual grey note — a number that looks final but isn't is the
          one thing on this card worth interrupting for. */}
      {payroll?.is_provisional && (
        <div className="ep-fnf-bd-note is-warn">
          <i className="ri-time-line" />
          <span>
            <strong>Not the final settlement.</strong> Priced up to <strong>today ({fmtDmy(payroll.priced_to)})</strong>;
            the last working day is <strong>{fmtDmy(payroll.last_working_day)}</strong>. Days between
            the two have not happened yet, so they are not in this figure — re-open and re-run
            the Full &amp; Final on or after that date to settle the remainder.
          </span>
        </div>
      )}

      {/* Why the table above closes on zero. Without this the Early Exit
          Recovery line reads as an unexplained deduction the size of the whole
          salary — the one line on the card most likely to be queried. */}
      {payroll?.early_exit && (
        <div className="ep-fnf-bd-note">
          <i className="ri-information-line" />
          <span>{payroll.note}</span>
        </div>
      )}

      {advanceHeld > 0 && (
        <div className="ep-fnf-bd-note">
          <i className="ri-information-line" />
          <span>
            The {fmtMoney(advanceHeld)} advance EMI payroll would have deducted this month is
            excluded here — the full outstanding advance is recovered on the Advance Recovery
            line below, so counting it twice would understate the settlement.
          </span>
        </div>
      )}
    </div>
      )}
    </>
  );
}

/* The required marker, in one place.
   EpField drew its own inline asterisk, so the SECTIONS that are equally
   mandatory — the validation checklist, the sign-off, the manager dependency —
   had no way to carry one without a second hand-rolled copy that would drift
   from it in colour or weight. Everything now renders this (CBC #100). */
function ReqStar() {
  return (
    <span aria-hidden="true" style={{ color: '#dc2626', marginLeft: 3, fontWeight: 700 }}>*</span>
  );
}

function EpField({ label, required, invalid, children }: { label: string; required?: boolean; invalid?: boolean; children: React.ReactNode }) {
  return (
    <div className={`ep-field${invalid ? ' ep-field--invalid' : ''}`}>
      <div className="ep-field-label">
        {label}
        {required && <ReqStar />}
      </div>
      {children}
    </div>
  );
}
function EpInput({ value, onChange, type = 'text', disabled = false, placeholder, min, max, maxLength, invalid }: { value: string; onChange: (v: string) => void; type?: string; disabled?: boolean; placeholder?: string; min?: string; max?: string; maxLength?: number; invalid?: boolean }) {
  if (type === 'date') {
    return (
      <MasterDatePicker
        value={value}
        onChange={onChange}
        disabled={disabled}
        placeholder={placeholder ?? 'dd-mm-yyyy'}
        minDate={min}
        maxDate={max}
        invalid={invalid}
      />
    );
  }
  return (
    <input
      type={type}
      className={`ep-input${invalid ? ' ep-input--invalid' : ''}`}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      min={min} max={max} maxLength={maxLength}
      onChange={e => onChange(e.target.value)}
    />
  );
}
function EpSelect({ value, onChange, options, invalid, disabled }: { value: string; onChange: (v: string) => void; options: string[]; invalid?: boolean; disabled?: boolean }) {
  const items = options.map(o => ({
    value: o,
    label: o.startsWith('— ') ? o : (o === 'Pending' ? '— Pending —' : o),
  }));
  return <MasterSelect value={value} onChange={onChange} options={items} placeholder="Select…" invalid={invalid} disabled={disabled} />;
}
function EpApprovalCard({ icon, title, children }: { icon: string; title: string; children: React.ReactNode }) {
  return (
    <div className="ep-approval-card">
      <div className="ep-approval-head"><i className={icon} />{title}</div>
      {children}
    </div>
  );
}
function ExitFormSkeleton() {
  const Field = () => (
    <Col md={6}>
      <Shimmer height={10} width="38%" />
      <div style={{ marginTop: 8 }}><Shimmer height={38} /></div>
    </Col>
  );
  return (
    <div aria-hidden>
      {[0, 1].map(card => (
        <div key={card}>
          <div className="ep-section-label"><Shimmer height={11} width={128} /></div>
          <div className="ep-approval-card ep-details-card mb-2">
            <Row className="g-2">
              {Array.from({ length: 4 }, (_, i) => <Field key={i} />)}
            </Row>
          </div>
        </div>
      ))}
    </div>
  );
}

function MiniProgressRing({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(100, value));
  const RADIUS = 16;
  const CIRC = 2 * Math.PI * RADIUS;
  const offset = CIRC * (1 - pct / 100);
  return (
    <span className="ep-mini-ring">
      <svg width="44" height="44" viewBox="0 0 44 44">
        <circle cx="22" cy="22" r={RADIUS} fill="none" stroke="rgba(255,255,255,0.20)" strokeWidth="3.5" />
        <circle
          cx="22" cy="22" r={RADIUS}
          fill="none"
          stroke="#34d399"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={CIRC}
          strokeDashoffset={offset}
          transform="rotate(-90 22 22)"
          style={{ transition: 'stroke-dashoffset .5s cubic-bezier(.4,0,.2,1)' }}
        />
      </svg>
      <span className="ep-mini-ring-pct">{pct}%</span>
    </span>
  );
}



const _exitAccentPalette = ['#7c5cfc', '#0ab39c', '#f59e0b', '#ef4444', '#3b82f6', '#a855f7', '#10b981', '#f97316', '#ec4899', '#06b6d4'];
function _exitAccent(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return _exitAccentPalette[h % _exitAccentPalette.length];
}
function _exitInitials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('') || '?';
}

function apiToExitRow(e: any): EmployeeRow {
  const name = (e.display_name || `${e.first_name ?? ''} ${e.last_name ?? ''}`).trim() || '—';
  const mgr  = e.reporting_manager;
  const mgrName = mgr?.display_name
    || (mgr ? [mgr.first_name, mgr.last_name].filter(Boolean).join(' ').trim() : '')
    || e.reporting_manager_user?.name
    || '—';

  const trashed   = !!e.deleted_at;
  const rawStatus = String(e.status ?? 'Active');
  /* A rehired exit is spent history — the person is active staff again, so the
     old case must not keep them in the Exited tab. The row is deliberately
     kept (what they resigned for, when they left, what was settled), just
     ignored for status. */
  const rawExit   = e?.exit ?? null;
  const ex        = rawExit?.rehired_at ? null : rawExit;
  const noticeRaw = ex?.notice_date ? String(ex.notice_date).slice(0, 10) : '';
  const caseClosed   = (ex?.exit_case_status === 'Closed') || !!ex?.completed_at;
 
  const hasExitCase  = !!ex;
  const statusExited = hasExitCase && ['Resigned', 'Terminated', 'Inactive'].includes(rawStatus);
  const statusNotice = rawStatus === 'Notice Period';
  const exitInitiated = !!ex && (
    !!ex.exit_type || !!ex.last_working_day || !!ex.notice_date || Number(ex.current_stage) >= 1
  );

  let status: ExitStatus;
  // NOTE: "Exited" means a completed/closed exit case, or an exit case whose
  // employee also carries a terminal employees.status (Resigned / Terminated /
  // Inactive). Both halves need the case: being switched off in HR > Employees
  // is not an exit, and must never put someone in the Exited tab.
  if      (caseClosed || statusExited)                              status = 'Exited';
  else if (exitInitiated || statusNotice)                           status = 'Exit In Progress';
  else if (!e.email || !e.department_id || !e.designation_id)        status = 'Missing Details';
  else                                                              status = 'Active';

  const currentStage = Math.max(1, Math.min(6, Number(ex?.current_stage) || 1));
  /* Six stages, so divide by six. The 90 cap stays: 100% is a CLOSED case,
     and an exit sitting on its last stage is not closed. */
  const exitReadiness = status === 'Exited' ? 100
    : status === 'Exit In Progress' ? Math.min(90, Math.round((currentStage / 6) * 100))
    : 0;

  return {
    id:         Number(e.id) || 0,
    empId:      e.emp_code || `EMP-${e.id}`,
    name,
    initials:   _exitInitials(name),
    accent:     _exitAccent(name),
    photoUrl:   (e as any).photo_url || null,
    department: e.department?.name   || '—',
    designation: e.designation?.name || '—',
    primaryRole:   e.primary_role?.name   || '—',
    ancillaryRole: e.ancillary_role?.name || '',
    ancillaryRoles: (Array.isArray(e.ancillary_roles_resolved) && e.ancillary_roles_resolved.length > 0)
      ? e.ancillary_roles_resolved.map((r: any) => r.name)
      : (e.ancillary_role?.name ? [e.ancillary_role.name] : []),
    managerName:     mgrName,
    managerInitials: _exitInitials(mgrName),
    managerAccent:   _exitAccent(mgrName || 'manager'),
    exitReadiness,
    status,
    disabled: trashed,
    exitInitiated,
    exitType: String(ex?.exit_type ?? ''),
    noticeStartIso: noticeRaw,
    lastWorkingIso: ex?.last_working_day ? String(ex.last_working_day).slice(0, 10) : '',
    blacklisted: !!ex && (ex.blacklisted === true || String(ex.blacklisted).toLowerCase() === 'yes'),
    // Prefer the explicit integer; fall back to parsing the label ("90 Days")
    // since notice_period_days is often null while notice_period holds "N Days".
    noticePeriodDays: (() => {
      const n = e.notice_period_days;
      if (n != null && n !== '' && Number.isFinite(Number(n))) return Number(n);
      const m = String(e.notice_period || '').match(/(\d+)/);
      return m ? Number(m[1]) : null;
    })(),
    noticePeriodLabel: e.notice_period || '',
    // Monthly gross, derived from the annual package when the list carries it.
    // Only a PREFILL for the notice-period settlement — HR confirms/overrides
    // the figure there, so a payload without salary just means an empty field
    // rather than a broken stage.
    /* Monthly GROSS — the full package, not half of it. (CBC #6)
       This halved the monthly figure to derive BASIC, but the field it
       prefills is labelled "Monthly Gross" and the server resolver behind the
       same field (ExitController::resolveMonthlyGross) returns the whole
       gross. So whenever this fallback was used — before the exit record has
       loaded, or for an employee with no salary structure — the stage showed
       half the employee's salary under a Gross heading, and the per-day rate
       and payable derived from it were half too. On a ₹3,99,996 package that
       is the ₹16,666.50 this ticket reports, against a true gross of
       ₹33,333.
       Notice recovery is a charge against the whole package the employee
       would have earned during the notice they did not serve, which is why
       the server prices it on gross; this now agrees with it. */
    monthlySalary: (() => {
      const a = Number(e.annual_salary);
      return Number.isFinite(a) && a > 0 ? Math.round((a / 12) * 100) / 100 : null;
    })(),
    probationEndIso: e.probation_end_date ? String(e.probation_end_date).slice(0, 10) : null,
    dateOfJoiningIso: e.date_of_joining ? String(e.date_of_joining).slice(0, 10) : null,
    laptopAsset: e.laptop_asset ? {
      id:           Number(e.laptop_asset.id),
      asset_name:   e.laptop_asset.asset_name,
      code:         e.laptop_asset.code ?? null,
      asset_number: e.laptop_asset.asset_number ?? null,
    } : null,
    mobileAsset: e.mobile_asset ? {
      id:           Number(e.mobile_asset.id),
      asset_name:   e.mobile_asset.asset_name,
      code:         e.mobile_asset.code ?? null,
      asset_number: e.mobile_asset.asset_number ?? null,
    } : null,
    otherAssets: Array.isArray(e.other_assets_resolved)
      ? e.other_assets_resolved.map((a: any) => ({
          id:           Number(a.id),
          asset_name:   a.asset_name,
          code:         a.code ?? null,
          asset_number: a.asset_number ?? null,
        }))
      : [],
  };
}







const CHECKLIST_STAGES: ChecklistStage[] = [
  {
    num: 1, title: 'Exit Initiation & Approval',
    items: [
      { name: 'Resignation letter received & acknowledged', sub: 'Formal resignation accepted and recorded in HRMS',                          owner: 'hr',  desig: 'all',                                  type: 'all',  tag: 'ALL' },
      { name: 'Exit type and reason documented',            sub: 'Exit category, reason and details captured accurately in system',           owner: 'hr',  desig: 'all',                                  type: 'all',  tag: 'ALL' },
      { name: 'Reporting manager notified of resignation',  sub: 'Manager informed via system notification and email',                        owner: 'hr',  desig: 'all',                                  type: 'all',  tag: 'ALL' },
      { name: 'HR approval obtained',                       sub: 'HR head sign-off on exit initiation',                                       owner: 'hr',  desig: 'all',                                  type: 'all',  tag: 'ALL' },
      { name: 'Manager approval obtained',                  sub: 'Department manager formal approval recorded',                               owner: 'mgr', desig: 'all',                                  type: 'all',  tag: 'ALL' },
      { name: 'Last working day confirmed',                 sub: 'Official LWD agreed and updated in system',                                 owner: 'hr',  desig: 'all',                                  type: 'all',  tag: 'ALL' },
      { name: 'Board / Director notification for HOD exit', sub: 'Director/CEO formally notified, transition plan approved at board level',  owner: 'hr',  desig: ['hod'],                                type: 'all',  tag: 'HOD' },
      { name: 'Interim HOD / acting authority designated',  sub: 'Interim Head identified and announced to department before LWD',            owner: 'mgr', desig: ['hod'],                                type: 'all',  tag: 'HOD' },
      { name: 'Team leadership temporarily re-assigned',    sub: 'Acting Team Lead identified, team informed of temporary reporting change', owner: 'mgr', desig: ['lead'],                               type: 'all',  tag: 'TL' },
      { name: 'Replacement requirement flagged',            sub: 'Need for backfill or replacement assessed and noted',                       owner: 'mgr', desig: ['hod', 'lead', 'exec', 'employee'],    type: 'all' },
      { name: 'Internship completion / early exit documented', sub: 'Internship outcome recorded — completion certificate or early exit reason noted', owner: 'hr', desig: ['intern'], type: 'all', tag: 'INTERN' },
    ],
  },
  {
    num: 2, title: 'Notice Period Management',
    items: [
      { name: 'Notice period start date confirmed',         sub: 'Notice period officially begins from confirmed date',                                                       owner: 'hr',  desig: ['hod', 'lead', 'exec', 'employee'], type: 'all' },
      { name: 'Notice period waiver / extension assessed',  sub: 'Check if buyout, waiver or extension applies per policy',                                                   owner: 'hr',  desig: ['hod', 'lead', 'exec', 'employee'], type: 'all' },
      { name: 'Attendance tracked during notice period',    sub: 'Leave, WFH and attendance monitored through LWD',                                                           owner: 'mgr', desig: ['hod', 'lead', 'exec', 'employee'], type: 'all' },
      { name: 'Knowledge transfer plan prepared',           sub: 'KT schedule created and shared with team and replacement',                                                  owner: 'mgr', desig: ['hod', 'lead', 'exec', 'employee'], type: 'all', tag: 'ALL' },
      { name: 'KT sessions completed and signed off',       sub: 'All knowledge transfer sessions documented and acknowledged',                                               owner: 'mgr', desig: ['hod', 'lead', 'exec', 'employee'], type: 'all' },
      { name: 'Handover document submitted',                sub: 'Complete handover note submitted and approved by manager',                                                  owner: 'mgr', desig: ['hod', 'lead', 'exec', 'employee'], type: 'all' },
      { name: 'Department strategy & ongoing projects briefed', sub: 'Comprehensive brief to successor/interim HOD on strategy, budgets and key projects',                    owner: 'mgr', desig: ['hod'],                              type: 'all', tag: 'HOD' },
      { name: 'Supplier / client relationships transitioned', sub: 'Key external relationships introduced to successor with formal handover emails',                          owner: 'mgr', desig: ['hod'],                              type: 'all', tag: 'HOD' },
      { name: 'Sprint / active tasks reassigned to team',   sub: 'All open tickets, sprint tasks and ongoing deliverables redistributed',                                     owner: 'mgr', desig: ['lead'],                             type: 'all', tag: 'TL' },
      { name: 'Client / project handover completed',        sub: 'Clients notified and project transitioned to new owner',                                                    owner: 'mgr', desig: ['hod', 'lead', 'exec'],              type: 'all' },
      { name: 'Intern project / work handover done',        sub: 'Incomplete work handed to supervisor, project progress documented',                                         owner: 'mgr', desig: ['intern'],                           type: 'all', tag: 'INTERN' },
    ],
  },
  {
    num: 3, title: 'Clearance & Asset Recovery',
    items: [
      { name: 'Department clearance obtained',              sub: 'Department head confirms no pending deliverables or dues',          owner: 'mgr', desig: 'all',                       type: 'all',   tag: 'ALL' },
      { name: 'Security and access card surrendered',       sub: 'Physical access cards and office keys returned',                    owner: 'mgr', desig: 'all',                       type: 'all',   tag: 'ALL' },
      { name: 'Admin and facility clearance done',          sub: 'Desk cleared, locker vacated, premises cleared',                    owner: 'mgr', desig: 'all',                       type: 'all',   tag: 'ALL' },
      { name: 'IT asset inventory completed',               sub: 'Laptop, accessories, dongles, and all devices listed and verified', owner: 'it',  desig: 'all',                       type: 'it',    tag: 'IT' },
      { name: 'All IT assets returned and verified',        sub: 'Physical return confirmed with IT team sign-off',                   owner: 'it',  desig: 'all',                       type: 'it',    tag: 'IT' },
      { name: 'System & application access revoked',        sub: 'All accounts, software and tool access disabled immediately on LWD',owner: 'it',  desig: 'all',                       type: 'it',    tag: 'IT' },
      { name: 'Email account deactivated / redirected',     sub: 'Email account closed or auto-forward set up per policy',            owner: 'it',  desig: 'all',                       type: 'it',    tag: 'IT' },
      { name: 'GitHub / cloud / server access removed',     sub: 'Repository access, VPN, AWS/Azure/GCP IAM roles all revoked',       owner: 'it',  desig: 'all',                       type: 'it',    tag: 'IT' },
      { name: 'Admin / elevated system access removed',     sub: 'HOD-level HRMS, finance dashboards, and admin portals access revoked', owner: 'it', desig: ['hod'],                  type: 'it',    tag: 'HOD + IT' },
      { name: 'ERP / CRM access revoked',                   sub: 'SAP/Salesforce/Zoho access removed, data exported/transferred as needed', owner: 'it', desig: 'all',                  type: 'nonit', tag: 'NON-IT' },
      { name: 'Field assets & tools returned',              sub: 'Uniform, SIM card, visiting cards, vehicle, field kit returned and acknowledged', owner: 'mgr', desig: ['exec','employee'], type: 'nonit', tag: 'NON-IT' },
      { name: 'Intern system access deactivated',           sub: 'Email, tool access, and any repo permissions removed on last day',  owner: 'it',  desig: ['intern'],                  type: 'all',   tag: 'INTERN' },
    ],
  },
  {
    num: 4, title: 'Exit Interview',
    items: [
      { name: 'Exit interview conducted by HR',             sub: 'Feedback collected on role, team, culture and management',                                 owner: 'hr', desig: 'all',                              type: 'all', tag: 'ALL' },
      { name: 'Exit interview form signed by employee',     sub: 'Signed acknowledgement form received and archived',                                        owner: 'hr', desig: 'all',                              type: 'all', tag: 'ALL' },
      { name: 'Insights recorded in HRMS',                  sub: 'Key feedback logged against employee profile for future reference',                        owner: 'hr', desig: 'all',                              type: 'all', tag: 'ALL' },
      { name: 'Director-level exit debrief conducted',      sub: 'Strategic debrief with Director/CEO — department feedback, leadership concerns captured',  owner: 'hr', desig: ['hod'],                            type: 'all', tag: 'HOD' },
      { name: 'Alumni network / rehire eligibility noted',  sub: 'Employee rehire eligibility flagged in system for future reference',                       owner: 'hr', desig: ['hod','lead','exec','employee'],   type: 'all' },
      { name: 'Intern feedback & performance recorded',     sub: 'Supervisor rating and intern self-assessment logged — PPO eligibility noted',              owner: 'hr', desig: ['intern'],                         type: 'all', tag: 'INTERN' },
    ],
  },
  {
    num: 5, title: 'Full & Final Settlement (FnF)',
    items: [
      { name: 'Leave encashment calculated',                sub: 'Pending leaves valued and included in FnF calculation',                                      owner: 'fin', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'Gratuity eligibility verified',              sub: 'Gratuity entitlement confirmed and computed per policy (min 5 years service)',              owner: 'fin', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'PF and statutory dues calculated',           sub: 'Provident fund and other statutory obligations finalised',                                  owner: 'fin', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'Salary arrears and deductions reconciled',   sub: 'All pending salary, recoveries and deductions netted off',                                  owner: 'fin', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'Executive perks & allowance settlement',     sub: 'Car allowance, club membership, phone reimbursements and other perks settled',              owner: 'fin', desig: ['hod'],                          type: 'all', tag: 'HOD' },
      { name: 'FnF settlement sheet approved',              sub: 'Final FnF breakdown approved by Finance and HR heads',                                      owner: 'fin', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'Payment processed to employee',              sub: 'FnF amount transferred to employee bank account',                                           owner: 'fin', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'Form 16 / tax documents issued',             sub: 'Tax documents provided for the current financial year',                                     owner: 'fin', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'Final stipend & reimbursements paid',        sub: 'Pro-rated stipend for last month, approved expense claims cleared',                         owner: 'fin', desig: ['intern'],                       type: 'all', tag: 'INTERN' },
    ],
  },
  {
    num: 6, title: 'Exit Documents Management',
    items: [
      { name: 'Relieving letter generated and signed',      sub: 'Formal relieving letter issued with authorised signature',                                  owner: 'hr', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'Experience letter generated and signed',     sub: 'Experience letter with role, tenure and performance issued',                                owner: 'hr', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'NOC certificate issued',                     sub: 'No Objection Certificate issued by the organisation',                                       owner: 'hr', desig: 'all',                            type: 'all', tag: 'ALL' },
      { name: 'Employee record marked as Exited',           sub: 'System status updated to Exited with LWD and exit reason',                                  owner: 'hr', desig: 'all',                            type: 'all', tag: 'ALL' },
      { name: 'Evidence vault archived & sealed',           sub: 'All exit documents archived and sealed in evidence vault',                                  owner: 'hr', desig: 'all',                            type: 'all', tag: 'ALL' },
      { name: 'Reference letter issued (if applicable)',    sub: 'Reference letter issued on request per company policy',                                     owner: 'hr', desig: ['hod','lead','exec','employee'], type: 'all' },
      { name: 'Internship completion certificate issued',   sub: 'Certificate with project name, duration and supervisor name issued to intern',              owner: 'hr', desig: ['intern'],                       type: 'all', tag: 'INTERN' },
      { name: 'Strategic / confidential documents archived',sub: 'Department strategy docs, board meeting minutes, confidential files formally archived',     owner: 'hr', desig: ['hod'],                          type: 'all', tag: 'HOD' },
    ],
  },
];

const CHECKLIST_TOTAL = CHECKLIST_STAGES.reduce((acc, s) => acc + s.items.length, 0);
