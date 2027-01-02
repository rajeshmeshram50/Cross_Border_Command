import { saveXlsx } from '../../utils/xlsxBoldHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Card, CardBody, Col, Row, Button, Input, Dropdown, DropdownToggle, DropdownMenu, DropdownItem, Spinner } from 'reactstrap';
import * as XLSX from 'xlsx';
import { MasterFormStyles, MasterSelect } from '../master/masterFormKit';
import PayslipViewerModal, { type PayslipLine } from '../../components/PayslipViewerModal';
import PayrollRunModal, { type PayrollRunIssue, type PayrollSandwichItem, type PayrollExcludedItem } from '../../components/PayrollRunModal';
import SalaryStructureModal, { type SalaryEmployeeLite } from '../../components/SalaryStructureModal';
import SalaryHistoryModal from '../../components/SalaryHistoryModal';
import PaymentDisbursementModal from '../../components/PaymentDisbursementModal';
import PayrollExecutionHistoryModal from './PayrollExecutionHistoryModal';
import FullPageLoader from '../../components/ui/FullPageLoader';
import { ProgressRingModal, useEasedProgress } from '../../components/ui/ProgressRingModal';
import { useToast } from '../../contexts/ToastContext';
import useModulePermission from '../../hooks/useModulePermission';
import { Shimmer } from '../../components/ui/Shimmer';
import DataTable, { TruncCell, type DataTableColumn } from '../../components/ui/DataTable';
import Tooltip from '../../components/ui/Tooltip';
import api from '../../api';
import { assertApiBlob } from '../../utils/downloadFile';
import '../../../css/recruitment.css';
import '../employee-onboarding/HrEmployeeOnboarding.css';
import { MasterFilterButton } from '../../components/ui/MasterFilterModal';
type CycleStatus = 'Completed' | 'In Progress' | 'Not Started';
type RowStatus   = 'Ready' | 'Processed' | 'Pending Review' | 'On Hold' | 'Paid' | 'Not in Run';
type AttSource   = 'Biometric' | 'Review' | 'Manual';

interface CycleMonth {
  key: string;
  label: string;
  range: string;
  status: CycleStatus;
  month?: number;
  year?: number;
  /** Month hasn't started — frozen, nothing to process. */
  is_future?: boolean;
  /** Label of the earlier cycle that must be completed first (null when clear). */
  blocked_by?: string | null;
  /** Server's verdict: may this cycle be finalized/run right now? */
  processable?: boolean;
  /** Latest run's status for the cycle (draft/generated/approved/paid). */
  run_status?: string | null;
  /** Run is approved/paid — frozen against regeneration (Rule 14). */
  run_locked?: boolean;
  /** Frozen but recoverable: approved with nothing disbursed yet. */
  can_reopen?: boolean;
  /** Some payslips paid, some held — neither finished nor reopenable. */
  partially_paid?: boolean;
}

interface SeqInfo {
  blocked_by?: string | null;
  processable?: boolean;
  run_status?: string | null;
  run_locked?: boolean;
  can_reopen?: boolean;
  partially_paid?: boolean;
}

interface PayrollRow {
  id: string;
  payslip_id?: number;
  employee_id?: number;
  empId: string;
  /** URL-safe encrypted employee id — used to open the profile via an opaque
   *  token instead of the readable EMP-### code (matches the employee list). */
  encryptedId?: string | null;
  name: string;
  initials: string;
  accent: string;
  department: string;
  designation: string;
  ctc: number;
  earnings: number;
  deductions: number;
  netPay: number;
  attendance: number;
  status: RowStatus;
  attMismatch?: boolean;
  present: number;
  absent: number;
  lateMarks: number;
  missingPunch: number;
  unpaidLeave: number;
  paidLeave: number;
  attSource: AttSource;
  mismatch?: string;
  pfEmp: number;
  /* The PF figure is a snapshot taken when the slip was generated; "PF
     Applicable" on the employee master is live. Set by the server only when a
     finalized cycle disagrees with the flag as it reads today. (#90) */
  /** Weekly offs in the period. Null when the row has no payslip in the run. */
  weekOffDays?: number | null;
  /** Paid holidays in the period — excluded from Absent. Null when not computed. */
  holidayDays?: number | null;
  /** Of those holidays, how many the employee actually worked. Those are
   *  already inside `present`, so only the rest come out of Absent. */
  holidayDaysWorked?: number | null;
  pfStale?: boolean;
  pfNotice?: string | null;
  /* Full monthly salary from the structure, and whether this cycle pays less
     than it because of a mid-cycle join/exit. (#134) */
  monthlyGross?: number | null;
  prorated?: boolean;
  prorationNote?: string | null;
  esi: number;
  pt: number;
  tds: number;
  lopDeducted: number;
  lop_days?: number;
  workingDays?: number;
  advanceRec: number;
  holdReason?: string | null;
  reasons?: string[];
  bankVerified?: boolean;
}

 
const fmtINR = (n: number) =>
  new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(Math.round((Number(n) || 0) * 100) / 100);

const fmtINRShort = (n: number) => {
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)}Cr`;
  if (n >= 100000)   return `₹${(n / 100000).toFixed(2)}L`;
  if (n >= 1000)     return `₹${(n / 1000).toFixed(1)}K`;
  return `₹${n}`;
};

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const monthKey = (year: number, monthIdx: number) => `${MONTHS_SHORT[monthIdx].toLowerCase()}-${year}`;

// Indian financial year (Apr–Mar) of a cycle, e.g. Jan 2027 → "2026-27".
// Mirrors PayrollPeriod::financialYearFor() on the backend so a synthesised
// (not-yet-created) month shows the same FY the period will get. (PAY-49)
const financialYearOf = (month?: number, year?: number): string => {
  if (!month || !year) return '';
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
};


const CYCLE_SWITCH_DEBOUNCE_MS = 300;

const buildYearMonths = (
  year: number,
  statusByKey: Record<string, CycleStatus>,
  today: Date,
  seqByKey: Record<string, SeqInfo> = {},
): CycleMonth[] => {
  const curYear = today.getFullYear();
  const curMonth = today.getMonth() + 1;
  return MONTHS_SHORT.map((mon, idx) => {
    const m = idx + 1;
    const upper = mon.toUpperCase();
    const lastDay = new Date(year, m, 0).getDate();
    const raw = statusByKey[`${year}-${m}`] ?? 'Not Started';
    const isFuture = year > curYear || (year === curYear && m > curMonth);
    const status: CycleStatus = isFuture ? 'Not Started' : raw;
    // Sequencing comes from the server (it owns the rule). Months outside the
    // trailing 13-month window carry no verdict: a future one is frozen here,
    // and for anything else we stay permissive and let the 422 speak.
    const seq = seqByKey[`${year}-${m}`];
    return {
      key: monthKey(year, idx),
      label: `${mon} ${year}`,
      range: `01 ${upper}–${lastDay} ${upper}`,
      month: m,
      year,
      status,
      is_future: isFuture,
      blocked_by: isFuture ? null : (seq?.blocked_by ?? null),
      processable: isFuture ? false : (seq?.processable ?? true),
      run_status: seq?.run_status ?? null,
      run_locked: !isFuture && !!seq?.run_locked,
      can_reopen: !isFuture && !!seq?.can_reopen,
      partially_paid: !isFuture && !!seq?.partially_paid,
    };
  });
};

const CYCLE_TONES: Record<CycleStatus, { bg: string; fg: string; dot: string }> = {
  'Completed':   { bg: '#d6f4e3', fg: '#108548', dot: '#10b981' },
  'In Progress': { bg: '#fdf3d6', fg: '#a06f00', dot: '#f59e0b' },
  'Not Started': { bg: '#eef2f6', fg: '#5b6478', dot: '#878a99' },
};

const ROW_TONES: Record<string, { bg: string; fg: string; dot: string }> = {
  'Ready':          { bg: '#dceefe', fg: '#0c63b0', dot: '#3b82f6' },
  'Processed':      { bg: '#d6f4e3', fg: '#108548', dot: '#10b981' },
  'Pending Review': { bg: '#fdf3d6', fg: '#a06f00', dot: '#f59e0b' },
  'On Hold':        { bg: '#fdd9d6', fg: '#b1401d', dot: '#f06548' },
  'Paid':           { bg: '#d6f4e3', fg: '#0a7d5a', dot: '#0ab39c' },
  /* Eligible for this cycle, but the run predates them — a joiner the payroll
     has not been computed for yet. Neutral grey on purpose: nothing is wrong
     with the employee, the run is simply older than they are. (#121) */
  'Not in Run':     { bg: '#e9ecef', fg: '#5e6470', dot: '#adb5bd' },
};

const toneFor = (status: string) => ROW_TONES[status] ?? ROW_TONES['Processed'];


const STATUS_OPTIONS: { value: 'All' | RowStatus; label: string }[] = [
  { value: 'All',            label: 'All' },
  { value: 'Ready',          label: 'Ready' },
  { value: 'Processed',      label: 'Processed' },
  { value: 'Pending Review', label: 'Pending Review' },
  { value: 'On Hold',        label: 'On Hold' },
  { value: 'Paid',           label: 'Paid' },
  { value: 'Not in Run',     label: 'Not in Run' },
];

const KPI_CARDS = [
  { key: 'totalPayroll',   label: 'Total Payroll',     icon: 'ri-money-dollar-circle-line', tint: '#d6f4e3', fg: '#108548', strip: '#10b981', mode: 'currency' as const },
  { key: 'readyProcessed', label: 'Ready / Processed', icon: 'ri-checkbox-circle-line',    tint: '#dceefe', fg: '#0c63b0', strip: '#3b82f6', mode: 'fraction' as const },
  { key: 'pendingReview',  label: 'Pending Review',    icon: 'ri-time-line',               tint: '#fdf3d6', fg: '#a06f00', strip: '#f59e0b', mode: 'count' as const },
  { key: 'onHold',         label: 'On Hold',           icon: 'ri-error-warning-line',      tint: '#fdd9d6', fg: '#b1401d', strip: '#f06548', mode: 'count' as const },
] as const;

function AnimatedNumber({ value, prefix = '', suffix = '' }: { value: number; prefix?: string; suffix?: string }) {
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    let start = 0;
    const end = value;
    const duration = 1000;
    const step = Math.max(1, Math.floor(end / 60));
    const interval = duration / (end / step || 1);
    const timer = setInterval(() => {
      start += step;
      if (start >= end) { setDisplay(end); clearInterval(timer); }
      else setDisplay(start);
    }, interval);
    return () => clearInterval(timer);
  }, [value]);
  return <>{prefix}{display.toLocaleString('en-IN')}{suffix}</>;
}

export default function HrPayroll() {
  const toast = useToast();
  /* Salary Setup writes are gated on the Payroll module's Add/Edit flags —
     Set Salary creates a structure (can_add), Revise supersedes one
     (can_edit). Without this the button rendered live for a view-only user,
     who could fill the whole modal and only then meet the server's 403.
     (QA #153) */
  const perm = useModulePermission('hr.payroll', 'salary structures');
  const navigate = useNavigate();
  const location = useLocation();

  /* When we jump out of the "Payroll Execution Blocked" popup to fix an issue
     (Open Employee / Go to Attendance), tag the navigation with a return
     context. The destination's Back/Close reads `returnPage` and comes back
     here instead of the generic Active-Employees list (#38). `reopenRun` then
     re-surfaces the popup so the payroll-execution context is preserved.

     `cycle` travels with it. Coming back re-mounts this page, and the mount
     effect picks the cycle from scratch — it takes the first In Progress month
     of the year, and the strip runs oldest-first, so someone who left from June
     landed on January. Carrying the month back is what makes the return land
     where they were. Built at click time so it reflects the cycle on screen. */
  const buildReturnCtx = () => ({
    returnPage: 'hr-payroll',
    returnData: { reopenRun: true, cycleKey },
  });

  const handleIssueAction = (action: { kind?: string }, issue: { empCode?: string; encryptedId?: string | null }) => {
    setRunOpen(false);
    if (action.kind === 'attendance') {
      navigate('/hr/attendance', { state: buildReturnCtx() });
    } else if (action.kind === 'employee' && (issue.encryptedId || issue.empCode)) {
      // Prefer the opaque encrypted token so the URL never exposes EMP-###.
      navigate(`/hr/employees/${encodeURIComponent(issue.encryptedId || issue.empCode!)}/profile`, { state: buildReturnCtx() });
    }
  };

  const today = useMemo(() => new Date(), []);

  // Raw backend cycle statuses (trailing window from /payroll/cycles), keyed
  // by `${year}-${month}`. The visible strip is generated one full year at a
  // time from this map — no hardcoded month seed on the frontend.
  const [rawCycles, setRawCycles] = useState<CycleMonth[]>([]);
  /* True until /payroll/cycles has answered once. Until then the strip is
     generated from an EMPTY status map, so all twelve months render as "Not
     Started" — a confident wrong answer that then rewrites itself. It
     shimmers instead. */
  const [cyclesLoading, setCyclesLoading] = useState(true);
  const [selectedYear, setSelectedYear] = useState<number>(today.getFullYear());

  const statusByKey = useMemo(() => {
    const map: Record<string, CycleStatus> = {};
    for (const c of rawCycles) {
      if (c.year && c.month) map[`${c.year}-${c.month}`] = c.status;
    }
    return map;
  }, [rawCycles]);

  // Sequencing verdict per month, straight from the server (which owns the
  // "cycles run in order" rule) — keyed the same way as statusByKey.
  const seqByKey = useMemo(() => {
    const map: Record<string, SeqInfo> = {};
    for (const c of rawCycles) {
      if (c.year && c.month) {
        map[`${c.year}-${c.month}`] = {
          blocked_by: c.blocked_by, processable: c.processable,
          run_status: c.run_status, run_locked: c.run_locked,
          can_reopen: c.can_reopen,
        };
      }
    }
    return map;
  }, [rawCycles]);

  // The 12 months of the selected year — drives the strip + the hero dropdown.
  const cycleMonths = useMemo(
    () => buildYearMonths(selectedYear, statusByKey, today, seqByKey),
    [selectedYear, statusByKey, today, seqByKey],
  );

  // Years offered in the picker — whichever the backend returned, plus the
  // selected and current years.
  const yearOptions = useMemo(() => {
    const years = new Set<number>();
    rawCycles.forEach(c => { if (c.year) years.add(c.year); });
    years.add(selectedYear);
    years.add(today.getFullYear());
    return Array.from(years).sort((a, b) => a - b).map(y => ({ value: String(y), label: String(y) }));
  }, [rawCycles, selectedYear, today]);

  const [rows, setRows] = useState<PayrollRow[]>([]);
  const [periodMeta, setPeriodMeta] = useState<{ attendance_finalized: boolean; status: string; run_status: string | null; working_days?: number; total_month_days?: number } | null>(null);
  const [runMeta, setRunMeta] = useState<{ id: number; status: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /* What the veil says while `busy` is up. Running payroll over a few hundred
     employees takes seconds and the page gave no sign it had started. */
  const [busyLabel, setBusyLabel] = useState('Working…');
  const [exportOpen, setExportOpen] = useState(false);
  /* Payroll Execution History — who ran payroll each month and when.
     Opened from the header, beside Run Payroll, because that is where the
     question comes up: before running it again, who ran it last time. */
  const [historyOpen, setHistoryOpen] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  // Eased % rings for the two slow payroll actions — a PDF per employee (ZIP)
  // and the full payroll run — read better as a progress popup than a spinner.
  const exportProgress = useEasedProgress();   // shared by CSV + payslip-ZIP export
  const [exportText, setExportText] = useState({ title: 'Exporting…', subtitle: '', color: '#7c3aed' });
  const runProgress = useEasedProgress();
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);

  const [cycleKey, setCycleKey] = useState<string>(monthKey(today.getFullYear(), today.getMonth()));
  const [cycleCollapsed, setCycleCollapsed] = useState(false);

  /* Whether the eligibility notice lists every pending joiner or just the
     first five. (#48) */
  const [showAllJoiners, setShowAllJoiners] = useState(false);
  const [tab, setTab] = useState<'processing' | 'biometric' | 'report' | 'salary'>('processing');
  // Employees who became eligible AFTER this run was generated — a notice, never rows. (#30)
  const [pendingJoiners, setPendingJoiners] = useState<{ empId: string; name: string }[]>([]);

  const [roster, setRoster] = useState<SalaryEmployeeLite[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  /* Raised once /payroll has answered — the roster waits on it so its 80 kB
     does not queue ahead of the table the user is actually looking at. */
  const [payrollLanded, setPayrollLanded] = useState(false);
  const [salaryEmp, setSalaryEmp] = useState<SalaryEmployeeLite | null>(null);
  /* Separate state from salaryEmp: History is read-only and Revise is not, so
     opening one must never be mistaken for opening the other. */
  const [historyEmp, setHistoryEmp] = useState<SalaryEmployeeLite | null>(null);

  /* Salary Setup is a tab inside a CYCLE, so its roster has to be fetched for
     that cycle. It used to be fetched bare, which listed every active employee
     regardless of the month on screen — so an August joiner appeared in the
     July setup, and the "needs setup" badge counted them, leaving July looking
     permanently unfinished over people July will never pay. (#116) */
  const loadRoster = (forMonth?: number, forYear?: number) => {
    const m = forMonth ?? cycle?.month;
    const y = forYear ?? cycle?.year;
    setRosterLoading(true);
    api.get('/salary-structures/employees', {
      params: (m && y) ? { month: m, year: y } : undefined,
    })
      .then(res => setRoster(Array.isArray(res.data?.data) ? res.data.data : []))
      .catch(() => setRoster([]))
      .finally(() => setRosterLoading(false));
  };
  /* Loaded on mount, not on first visit to the tab.
   *
   * The Salary Setup badge is the length of this roster, so while the fetch was
   * deferred until the tab was opened the badge sat at 0 and only corrected
   * itself once someone clicked it. A count that is only right after you have
   * already gone looking is no count at all.
   *
   * The other three tabs already have their counts on mount (they come from
   * the payroll rows), so this also stops Salary Setup being the odd one out. */
  /* Re-fetched when the CYCLE changes, not just on mount — switching from
     August back to July has to drop the August joiners from the list and from
     the badge. (#116)

     Keyed on `cycleKey` (the state, declared above) and NOT on `cycle.month` /
     `cycle.year`: `cycle` is a useMemo declared further down the component, and
     a dependency array is evaluated DURING RENDER, so naming it here read a
     const before its initialiser had run and threw
     "Cannot access 'cycle' before initialization" — a blank payroll page.
     cycleKey is what `cycle` is derived from, so it changes on exactly the same
     occasions, and loadRoster() reads `cycle` when it is CALLED (after render),
     by which time it is initialised. */
  /* DEBOUNCED, like the cycle fetch below and for the same reason: the Cycle
     History strip is a row of twelve buttons and people click along it. Every
     key fired a roster request of its own — ~80 kB and well over a second each
     — so a walk from January to June queued six of them behind the six payroll
     requests, and the page stayed busy long after the clicking stopped. Only
     the month the user settles on is fetched now. */
  /* Still on mount, NOT on first visit to the tab — the badge reasoning above
     stands. It just waits for /payroll first, so the visible table is not
     stuck behind this request on a server that handles one at a time. (#61) */
  useEffect(() => {
    if (!payrollLanded) return;
    const t = setTimeout(() => loadRoster(), CYCLE_SWITCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
    /* eslint-disable-next-line */
  }, [cycleKey, payrollLanded]);
  const [q, setQ] = useState('');
  /* Lists, not single values: both filters take more than one option. (QA 49) */
  const [facets, setFacets] = useState<Record<string, string[]>>({
    department: [],
    status: [],
  });
  const activeFacets = Object.values(facets).filter(v => v.length).length;
  /* The export endpoints take a comma list; undefined when nothing is picked
     so the param is left off entirely. */
  const facetParam = (v: string[]) => (v.length ? v.join(',') : undefined);
  const [departments, setDepartments]   = useState<string[]>([]);

  useEffect(() => {
    /* Behind /payroll like the roster: this feeds the filter dropdown, which
       nobody can open before the table is on screen. Keeps screen-open to the
       two calls the SOP allows. */
    if (!payrollLanded) return;
    /* Narrowed to the two fields this dropdown reads: the plain master call
       returned 22 columns a row, 4.2 kB for seven names. (#61) */
    api.get('/master/bulk', { params: { keys: 'departments', fields: 'id,name,status' } })
      .then((res: any) => {
        const arr = Array.isArray(res?.data?.data?.departments) ? res.data.data.departments : [];
        setDepartments(arr
          .filter((d: any) => (d.status ?? 'Active') === 'Active')
          .map((d: any) => String(d.name ?? '').trim())
          .filter(Boolean));
      })
      .catch(() => setDepartments([]));
  }, [payrollLanded]);

  const deptOptions = useMemo(() => {
    const set = new Set<string>();
    departments.forEach(n => { if (n) set.add(n); });
    rows.forEach(r => { const n = (r.department || '').trim(); if (n) set.add(n); });
    return [
      { value: 'All', label: 'All' },
      ...Array.from(set).sort((a, b) => a.localeCompare(b)).map(n => ({ value: n, label: n })),
    ];
  }, [departments, rows]);
  const payrollFacets = useMemo(
  () => [
    {
      key: 'department',
      label: 'Department',
      multi: true,
      icon: 'ri-building-2-line',
      options: deptOptions
        .filter(o => o.value !== 'All')
        .map(o => ({ value: o.value, label: o.label })),
    },
    {
      key: 'status',
      label: 'Status',
      multi: true,
      icon: 'ri-checkbox-circle-line',
      options: STATUS_OPTIONS
        .filter(o => o.value !== 'All')
        .map(o => ({ value: o.value, label: o.label })),
    },
  ],
  [deptOptions],
);

  const [paySlipRow, setPaySlipRow] = useState<PayrollRow | null>(null);
  const [payslipBreakup, setPayslipBreakup] = useState<{ earnings: PayslipLine[]; deductions: PayslipLine[] } | null>(null);
  /* Whether THIS user may run/approve payroll, as decided by the server
     (PayrollController::canManage). Read-only viewers see the button disabled
     and told why, instead of a live-looking button that 403s. (CBC #16) */
  const [canManage, setCanManage] = useState(true);
  const [payslipNotices, setPayslipNotices] = useState<string[]>([]);
  /** Workings behind the "This Cycle" column, shown under Earnings. (#141) */
  const [payslipBasis, setPayslipBasis] = useState<string[]>([]);
  /* Which salary version priced the open payslip. Server-resolved from the
     pay window, so it answers "why does this slip disagree with Salary
     Setup" without the reader cross-checking dates by hand. */
  const [payslipVersion, setPayslipVersion] = useState<{ version?: number | null; from?: string | null; all: number[] }>({ all: [] });
  const [payslipFinal, setPayslipFinal] = useState<boolean | undefined>(undefined);
  const [payslipRecent, setPayslipRecent] = useState<{ label: string; now?: boolean; payslipId?: number; status?: string }[]>([]);
  const [payslipCompany, setPayslipCompany] = useState<{ name: string; meta: string; initials: string; hrEmail: string } | null>(null);
  // The payslip currently shown in the viewer. Starts as the opened row's slip
  // but switches when the user picks a different Month/Year (or Recent Payslip),
  // so View PDF / the day chips always reflect the SELECTED period — not the
  // period the modal was first opened on.
  const [activePayslipId, setActivePayslipId] = useState<number | undefined>(undefined);
  const [payslipDays, setPayslipDays] = useState<{ present?: number; lopDays?: number; totalMonthDays?: number; paidDays?: number; workingDays?: number; weekOffDays?: number; lateLopDays?: number; perDayRate?: number | null; perDaySalary?: number | null }  | null>(null);
  /* Overtime for the open payslip. Only populated for employees the employee
     master marks overtime-applicable — drives the OT Hours KPI and the
     Overtime Allowance earnings line. */
  const [payslipOt, setPayslipOt] = useState<{
    applicable: boolean; hours: number; detectedHours: number; pricedHours?: number; amount: number;
    multiplier?: number; hourly?: number; rate?: number; rateName?: string | null;
  } | null>(null);

  /** True while a payslip's detail is in flight — the viewer shows a loading
   *  state instead of half-filled numbers. (QA #94) */
  const [payslipLoading, setPayslipLoading] = useState(false);
  /* The payslip whose response we are still willing to accept. Switching cycle
     twice quickly fires two requests, and without this the SLOWER (older) one
     could land last and overwrite the newer month's figures — a payslip showing
     another month's numbers, with nothing on screen to say so. */
  const payslipReqRef = useRef(0);

  const loadPayslipDetail = (payslipId?: number) => {
    if (!payslipId) return;
    setActivePayslipId(payslipId);

    /* Clear before fetching.
     *
     * openPayslip() already did this, but selectRecent() — switching cycle from
     * inside the open viewer — called straight through to here, so the previous
     * payslip's breakup, day counts and overtime stayed on screen while the new
     * month loaded, and any field the new response does not set kept the old
     * value indefinitely. Clearing here covers both entry points. (QA #94) */
    setPayslipBreakup(null); setPayslipNotices([]); setPayslipBasis([]); setPayslipVersion({ all: [] });
    setPayslipDays(null);
    setPayslipOt(null);
    setPayslipFinal(undefined);
    setPayslipLoading(true);

    const reqId = ++payslipReqRef.current;
    api.get(`/payroll/payslip/${payslipId}`)
      .then(res => {
        if (reqId !== payslipReqRef.current) return;   // superseded by a newer click
        const d = res.data?.data ?? {};
        /* `monthly` carried through so the viewer can show the structure's own
           figure beside the pro-rated one. Left undefined when the server does
           not send it (older slips), which the viewer reads as "not pro-rated"
           and renders exactly as before. (#133) */
        const e = (d.earningsBreakup ?? []).map((c: any) => ({
          label: c.label,
          amount: Number(c.amount) || 0,
          monthly: c.monthly === undefined || c.monthly === null ? undefined : Number(c.monthly),
        }));
        const ded = (d.deductionsBreakup ?? []).map((c: any) => ({ label: c.label, amount: Number(c.amount) || 0 }));
        setPayslipBreakup(e.length || ded.length ? { earnings: e, deductions: ded } : null);
        // Server-side explanation for a deduction that applies today but was
        // not in force when this slip was finalized. (#130)
        setPayslipNotices(Array.isArray(d.notices) ? d.notices : []);
        setPayslipBasis(Array.isArray(d.payBasis) ? d.payBasis : []);
        setPayslipVersion({
          version: typeof d.salaryVersion === 'number' ? d.salaryVersion : null,
          from:    d.salaryVersionFrom ?? null,
          all:     Array.isArray(d.salaryVersions) ? d.salaryVersions : [],
        });
        setPayslipDays({
          present: typeof d.present === 'number' ? d.present : undefined,
          lopDays: typeof d.lopDays === 'number' ? d.lopDays : undefined,
          totalMonthDays: typeof d.totalMonthDays === 'number' ? d.totalMonthDays : undefined,
          // Authoritative server-computed day counts — paid_days + lop_days =
          // working_days. Use these instead of re-deriving Paid Days on the
          // client (which mixed calendar-month total with working-day LOP). (#33)
          paidDays: typeof d.paidDays === 'number' ? d.paidDays : undefined,
          workingDays: typeof d.workingDays === 'number' ? d.workingDays : undefined,
          /* Both of these were declared in the state's type and read by the
             viewer, but never actually set here — so the week-off note under
             Paid Days could never appear. (#114) */
          weekOffDays: typeof d.weekOffDays === 'number' ? d.weekOffDays : undefined,
          lateLopDays: typeof d.lateLopDays === 'number' ? d.lateLopDays : undefined,
          perDayRate: typeof d.perDayRate === 'number' ? d.perDayRate : null,
          perDaySalary: typeof d.perDaySalary === 'number' ? d.perDaySalary : null,
        });
        setPayslipOt(d.overtimeApplicable ? {
          applicable: true,
          hours:      Number(d.overtimeHours) || 0,
          detectedHours: Number(d.overtimeDetectedHours) || 0,
          // Hours the stored amount was priced on — the workings quote these,
          // NOT the live detected hours.
          pricedHours: typeof d.overtimePricedHours === 'number' ? d.overtimePricedHours : undefined,
          amount:     Number(d.overtimeAmount) || 0,
          multiplier: typeof d.overtimeMultiplier === 'number' ? d.overtimeMultiplier : undefined,
          hourly:     typeof d.overtimeHourly === 'number' ? d.overtimeHourly : undefined,
          rate:       typeof d.overtimeRate === 'number' ? d.overtimeRate : undefined,
          rateName:   d.overtimeRateName ?? null,
        } : null);
        setPayslipFinal(typeof d.is_final === 'boolean' ? d.is_final : undefined);
        if (d.company) {
          setPayslipCompany({
            name: d.company.name || '',
            meta: d.company.address || '',
            initials: d.company.initials || '',
            hrEmail: d.company.hr_email || '',
          });
        }
      })
      /* Swallowed, but the state is already cleared above — a failed load now
         shows an empty slip rather than the previously opened one's figures. */
      .catch(() => {})
      .finally(() => {
        if (reqId === payslipReqRef.current) setPayslipLoading(false);
      });
  };

  const openPayslip = (row: PayrollRow) => {
    /* A row with no payslip has nothing to show. "Not in Run" rows are
       employees this cycle is eligible to pay but the run predates, so there is
       no slip behind them until payroll is re-run — opening the viewer would
       fetch /payroll/payslip/undefined and land on an error dialog. Say what to
       do instead. (#121) */
    if (!row.payslip_id) {
      toast.error(
        'No payslip yet',
        `${row.name} is not in the current payroll run — re-run payroll for this cycle to compute their salary.`,
      );
      return;
    }
    setPaySlipRow(row);
    setPayslipBreakup(null); setPayslipNotices([]); setPayslipBasis([]); setPayslipVersion({ all: [] });
    setPayslipFinal(undefined);
    setPayslipCompany(null);
    setActivePayslipId(row.payslip_id);
    setPayslipDays(null);
    setPayslipOt(null);
    setPayslipRecent(row.payslip_id ? [{ label: cycle.label, now: true, payslipId: row.payslip_id, status: row.status }] : []);
    loadPayslipDetail(row.payslip_id);
    if (row.employee_id) {
      api.get(`/payroll/employee/${row.employee_id}/payslips`)
        .then(res => {
          const list = (res.data?.data ?? []) as any[];
          if (list.length) {
            setPayslipRecent(list.map((s, i) => ({
              label: s.label,
              now: i === 0,
              payslipId: s.payslip_id,
              status: s.status,
            })));
          }
        })
        .catch(() => {});
    }
  };
  const selectRecent = (entry: { payslipId?: number }) => loadPayslipDetail(entry.payslipId);
  const closePayslip = () => { setPaySlipRow(null); setPayslipBreakup(null); setPayslipNotices([]); setPayslipBasis([]); setPayslipVersion({ all: [] }); setPayslipFinal(undefined); setPayslipRecent([]); setPayslipCompany(null); setActivePayslipId(undefined); setPayslipDays(null); };

  const [runOpen, setRunOpen] = useState(false);
  const [proceeding, setProceeding] = useState(false);

  /** Latest runIssues, readable from an async handler — a closure would hold
   *  the list as it was when the handler was created, i.e. BEFORE the re-run. */
  const runIssuesRef = useRef<PayrollRunIssue[]>([]);
  const runIssues = useMemo<PayrollRunIssue[]>(() => {
    const list: PayrollRunIssue[] = [];
    for (const r of rows) {
      const realReasons = (r.reasons && r.reasons.length) ? r.reasons : null;
      if (r.status === 'On Hold') {
        const reasons: string[] = realReasons ?? [];
        if (!reasons.length) {
          if (r.holdReason) reasons.push(r.holdReason);
          if (r.bankVerified === false) reasons.push('Bank details not verified');
          if (r.missingPunch > 0) reasons.push(`${r.missingPunch} missing biometric punch${r.missingPunch === 1 ? '' : 'es'}`);
          if (!reasons.length) reasons.push('Blocking issue — resolve before running');
        }
        list.push({
          id: r.id,
          type: 'blocking',
          empCode: r.empId,
          encryptedId: r.encryptedId,
          empName: r.name,
          empInitials: r.initials,
          empAccent: r.accent,
          department: r.department,
          reasons,
          actions: [
            { label: 'Go to Attendance', tone: 'blue',   kind: 'attendance' },
            { label: 'Open Employee',    tone: 'purple', kind: 'employee' },
          ],
        });
      }
      // Warnings were removed: only On Hold (blocking) employees are listed.
    }
    return list;
  }, [rows]);
  /* Keep the ref in step with the memo — the async re-run handler reads it
     AFTER the roster reloads, when its own closure is already stale. */
  useEffect(() => { runIssuesRef.current = runIssues; }, [runIssues]);

  const blockedAmount = useMemo(
    () => rows.filter(r => r.status === 'On Hold').reduce((s, r) => s + r.netPay, 0),
    [rows],
  );
  const atRiskAmount  = useMemo(
    () => rows.filter(r => (r.attMismatch || r.mismatch) && r.status !== 'On Hold').reduce((s, r) => s + r.netPay, 0),
    [rows],
  );

  /* Paging lives in <DataTable> now. */


  const [loading, setLoading] = useState(true);

  const cycle = useMemo(
    () => cycleMonths.find(c => c.key === cycleKey) ?? cycleMonths[0],
    [cycleKey, cycleMonths],
  );

  /* Sandwich Leave Policy review for the open cycle — the list HR acts on
     inside the run modal. Loaded only while that modal is open: it is a
     per-employee, per-leave computation and there is no reason to pay for it
     on every page render. */
  const [sandwichItems, setSandwichItems] = useState<PayrollSandwichItem[]>([]);
  /* Keyed by leave_id, not by employee code.
     An employee's card lists every sandwiched leave they have, and the code
     matched all of them — so waiving ONE row put "Saving…" on every button in
     the card and made it look like they were all being changed. */
  const [sandwichBusyIds, setSandwichBusyIds] = useState<number[]>([]);

  const loadSandwichReview = useCallback(async () => {
    if (!cycle) return;
    try {
      const res = await api.get('/payroll/sandwich-review', {
        params: { month: cycle.month, year: cycle.year },
      });
      setSandwichItems(Array.isArray(res.data?.data) ? res.data.data : []);
    } catch {
      // Non-fatal: the review list is an aid, not a gate. A failure here must
      // not stop HR from running payroll.
      setSandwichItems([]);
    }
  }, [cycle]);

  useEffect(() => { if (runOpen) loadSandwichReview(); }, [runOpen, loadSandwichReview]);

  /* Employees the backend deliberately held OUT of this run — exited in the
     cycle (settled through F&F), resigned within 15 days of joining, or still
     half-onboarded. The API has always returned these on /payroll/preflight,
     but nothing read them, so an employee missing from the run looked like a
     bug with no explanation anywhere on the screen. Fetched with the modal,
     same as the sandwich review. */
  const [excluded, setExcluded] = useState<PayrollExcludedItem[]>([]);

  const loadExclusions = useCallback(async () => {
    if (!cycle) return;
    try {
      const res = await api.get('/payroll/preflight', {
        params: { month: cycle.month, year: cycle.year },
      });
      setExcluded(Array.isArray(res.data?.data?.excluded) ? res.data.data.excluded : []);
    } catch {
      // Non-fatal, like the sandwich review — an explanation panel must never
      // block the run itself.
      setExcluded([]);
    }
  }, [cycle]);

  useEffect(() => { if (runOpen) loadExclusions(); }, [runOpen, loadExclusions]);

  /* Set the sandwich charge on one or more of an employee's leaves.
     `waived` true excuses the off-days, false puts the policy back on — both
     directions, because the run modal now offers a Yes/No switch rather than a
     one-way "excuse" button, and a waiver applied by mistake has to be
     reversible from the same place it was applied.

     Sequential, not Promise.all: each call re-sizes leave_requests.days, and
     the sandwich for one leave can depend on a neighbouring one — firing them
     together would let two requests size themselves against the same stale
     picture. One refresh at the end rather than per leave. */
  const waiveSandwich = useCallback(async (items: PayrollSandwichItem[], waived: boolean) => {
    if (!items.length) return;
    setSandwichBusyIds(items.map(i => i.leave_id));
    try {
      for (const it of items) {
        await api.post(`/leave-requests/${it.leave_id}/sandwich-waiver`, { waived });
      }
      /* Both lists, not just the review one. The server recomputes the
         employee's draft payslips as part of the waiver, so the run modal's
         issue text and money figures are stale the moment this returns —
         refreshing only the sandwich rows left the LOP line beside them
         quoting the pre-toggle day count. */
      await Promise.all([loadSandwichReview(), reloadCycleRef.current?.()]);
      toast.success(
        waived ? 'Off-days excused' : 'Off-days will be deducted',
        `${items[0].emp_name} — the leave has been re-sized and the draft payslip updated.`,
      );
    } catch (err: any) {
      toast.error('Could not update', err?.response?.data?.message || err?.message || 'Please try again.');
    } finally {
      setSandwichBusyIds([]);
    }
  }, [loadSandwichReview, toast]);

  // Bug #22 — a cycle whose month hasn't started yet (e.g. July while it's June)
  // has no attendance to process; payroll for it must not be generated. Backend
  // enforces this too, but we disable the button so HR gets a clear signal
  // instead of a 422 after clicking.
  const isFutureCycle = useMemo(() => {
    if (!cycle) return false;
    if (cycle.is_future !== undefined) return cycle.is_future;
    const curYear = today.getFullYear();
    const curMonth = today.getMonth() + 1;
    return (cycle.year ?? 0) > curYear || (cycle.year === curYear && (cycle.month ?? 0) > curMonth);
  }, [cycle, today]);

  /* Cycles run in order: a month can't be processed while an earlier one is
     still open (PayrollController::guardPreviousCycleComplete). The server
     refuses it either way — this just turns a 422-after-clicking into a
     disabled button that says which cycle is in the way. */
  const blockedByCycle = useMemo(
    () => (cycle && !cycle.is_future ? (cycle.blocked_by ?? null) : null),
    [cycle],
  );
  /* An approved/paid run is frozen against regeneration (Rule 14). Clicking Run
     on one used to fire the request and come back with "already approved/paid
     and cannot be regenerated" — disable it and say so up front instead. */
  const runLockedCycle = !!cycle?.run_locked;
  /* …but "frozen" is not the same as "finished". Only a cycle that actually
     disbursed money is final. An approved run that was never paid (Proceed to
     Pay, then the payment popup closed) is recoverable — that is the state HR
     and QA actually get stuck in — so it gets a Reopen button instead of a
     dead Run button. The server decides which is which (`can_reopen` also
     rules out a partial disbursement, where reopening would re-pay people).

     `lockedFallback` covers months OUTSIDE the server's trailing 13-month
     window: those carry no verdict at all, so the strip lets Run fire and the
     422 is the first news of the lock. Recording it here turns that one failed
     click into the same Reopen button rather than a dead end. */
  const [lockedFallback, setLockedFallback] = useState<string | null>(null);
  const canReopenCycle = canManage && (
    (runLockedCycle && cycle?.can_reopen !== false && cycle?.run_status !== 'paid')
    || (!!cycle && lockedFallback === cycle.key));
  /* The selected cycle is the month we are currently IN, so it has NOT ended.
     Not runnable. (CBC #14)

     This used to be runnable with a warning tooltip — loss of pay counted only
     up to today — which meant a run generated on the 11th priced a whole month
     off eleven days of attendance, and the resulting payslips looked final. A
     month can only be processed once it is over and its attendance is complete;
     Aug becomes runnable on 1 Sep. */
  const isOpenCurrentCycle = (() => {
    if (!cycle || isFutureCycle) return false;
    const n = new Date();
    return cycle.year === n.getFullYear() && cycle.month === n.getMonth() + 1;
  })();
  /* No permission outranks every other reason: a viewer cannot act on the
     cycle whatever state it is in, and telling them "complete July first" when
     they could not run July either would be misleading. (CBC #16) */
  /* `loading` belongs in here. Run Payroll was live while the cycle's own rows,
     period meta and run meta were still in flight, so it could be pressed
     against the PREVIOUS month's state — and every guard below it (is this
     cycle locked, already run, blocked by an earlier one) reads that same
     not-yet-arrived data. The page now says it is loading and the button waits
     for it. */
  const cycleLocked = loading || !canManage || isFutureCycle || isOpenCurrentCycle || !!blockedByCycle || runLockedCycle;
  const cycleLockReason = loading
    ? 'Loading this cycle — the run button unlocks once its figures are on screen.'
    : !canManage
    ? 'You do not have permission to run payroll. Ask an administrator for the Payroll "edit" or "approve" permission on your account.'
    : isFutureCycle
    ? `${cycle?.label} hasn't started yet — a future cycle has no attendance to process.`
    : isOpenCurrentCycle
      ? `${cycle?.label} is still in progress — payroll can be run once the month ends and attendance is final.`
    : blockedByCycle
      ? `Complete the ${blockedByCycle} payroll first — cycles must be processed in order.`
      : runLockedCycle
        // A paid (or part-paid) cycle is deliberately final — don't promise a
        // reopen that the server will refuse; the correction goes to next cycle.
        ? (canReopenCycle
            ? `${cycle?.label} is already ${cycle?.run_status} but not disbursed — reopen it to run payroll again.`
            /* Part paid, part held: the cycle is still In Progress, so saying
               "already paid" contradicted the chip beside it and left HR with
               no idea the held rows were the thing to act on. */
            : cycle?.partially_paid
              ? `${cycle?.label} is part paid — the held employees below still need releasing. Rerunning would re-pay everyone already disbursed, so clear each hold and pay those rows instead.`
              : `${cycle?.label} has already been paid — corrections must be posted as an adjustment in the next cycle.`)
        : undefined;

  // Switch the displayed year — keep the same month if possible, else snap to
  // the live (In Progress) cycle of that year, else its first month.
  const selectYear = (y: number) => {
    const months = buildYearMonths(y, statusByKey, today, seqByKey);
    // Never land on a frozen (future) month — it can't be processed and the
    // chip isn't even selectable, so snapping to it would strand the page.
    const open = months.filter(m => !m.is_future);
    const sameMonth = cycle ? open.find(m => m.month === cycle.month) : undefined;
    const live = open.find(m => m.status === 'In Progress');
    setSelectedYear(y);
    setCycleKey((sameMonth ?? live ?? open[open.length - 1] ?? months[0]).key);
  };

  /* Re-read the cycle strip from the server.
   *
   * This used to run ONCE on mount, so `run_locked` went stale the moment the
   * run was approved in this same session: Proceed to Pay approves the run,
   * and if the payment popup is then closed without disbursing, the cycle is
   * frozen server-side while the page still believed it was runnable. Run
   * Payroll stayed green, fired, and came back "already approved/paid and
   * cannot be regenerated" — with no way out of it on screen. Every mutation
   * that can change a run's status now refreshes this. */
  const loadCycles = useMemo(() => () =>
    api.get('/payroll/cycles')
      .then(res => {
        const list = (res.data?.data ?? []) as CycleMonth[];
        if (Array.isArray(list) && list.length) setRawCycles(list);
      })
      .catch(() => {}), []);

  useEffect(() => {
    api.get('/payroll/cycles')
      .then(res => {
        const list = (res.data?.data ?? []) as CycleMonth[];
        if (Array.isArray(list) && list.length) {
          setRawCycles(list);
          // Always default the year dropdown to the CURRENT year (#37). The
          // strip is a trailing 13-month window (oldest→newest) where every
          // empty month reads "Not Started", so the old `find(In Progress ||
          // Not Started)` matched the oldest month and snapped the year to the
          // prior year. We now pin the year to `today` unconditionally so the
          // dropdown never lands on a past year — even when the only active
          // cycle belongs to a prior year (e.g. 2026 not yet started). Within
          // the current year, snap the cycle to: this year's active cycle →
          // the current month → this year's first month.
          /* Returning from an employee / attendance detour restores the cycle
             the user left from. Without this the picker below runs and takes
             the year's FIRST In Progress month — January on most tenants — so
             closing Employee Details dropped someone working on June back to
             January. */
          const returned = (location.state as { cycleKey?: string } | null)?.cycleKey;
          const returnedTo = returned ? list.find(c => monthKey(c.year!, c.month! - 1) === returned) : null;
          if (returnedTo) {
            setSelectedYear(returnedTo.year!);
            setCycleKey(returned!);
            return;
          }

          const curY = today.getFullYear();
          const curM = today.getMonth() + 1;
          setSelectedYear(curY);
          /* Open on the CURRENT month. (CBC #13)
           *
           * This used to prefer `find(status === 'In Progress')`, and find()
           * returns the FIRST match in a list the server sends oldest-first. A
           * tenant with an old cycle still sitting open — January, on most of
           * them — therefore opened on January every single time, in September.
           * The month the user wants is today's; an In Progress cycle only
           * matters when today's month has none, and then it is the LATEST one
           * that is live, not the oldest.
           *
           * Future months are excluded from the fallback: they cannot be
           * processed, and landing on one strands the page. */
          const thisMonth = list.find(c => c.year === curY && c.month === curM);
          const latestLive = list
            .filter(c => c.year === curY && c.status === 'In Progress' && (c.month ?? 0) <= curM)
            .sort((a, b) => (b.month ?? 0) - (a.month ?? 0))[0];
          const cur = thisMonth ?? latestLive;
          setCycleKey(monthKey(curY, (cur?.month ?? curM) - 1));
        }
      })
      .catch(() => {})
      .finally(() => setCyclesLoading(false));
  }, []);

  // Returning from Open Employee / Go to Attendance (#38): re-surface the
  // "Payroll Execution Blocked" popup once the cycle's rows have loaded, so the
  // user lands back where they left off instead of on Active Employees. Fires
  // once, then strips the flag from history so a refresh/back won't reopen it.
  const reopenHandled = useRef(false);
  useEffect(() => {
    if (reopenHandled.current) return;
    if ((location.state as { reopenRun?: boolean } | null)?.reopenRun && rows.length) {
      reopenHandled.current = true;
      setRunOpen(true);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.state, location.pathname, rows, navigate]);

  /* Sequence number for /payroll loads. (CBC #18)
   *
   * Switching months fired a request and kept the PREVIOUS month's rows,
   * period and run on screen until it answered, so the page showed August's
   * figures under a September heading while the table shimmered beneath them.
   *
   * Worse, nothing tied a response to the request that asked for it. Clicking
   * Aug → Sep → Aug left three in flight, and whichever answered LAST won —
   * not whichever was selected. The same race hit the loader: the first
   * response to land called setLoading(false) while a later request was still
   * running, so the shimmer stopped over half-loaded data. That is the
   * "incomplete data, correct after the shimmer" this ticket describes.
   *
   * Every load now takes a ticket. A response applies only if its ticket is
   * still the newest, and only that response clears the loader — a superseded
   * one resolves into nothing. */
  const loadSeq = useRef(0);

  const reloadCycle = useMemo(() => () => {
    const c = cycleMonths.find(m => m.key === cycleKey);
    const month = c?.month;
    const year  = c?.year;
    const seq = ++loadSeq.current;
    /* Clear before fetching so no stale month is ever on screen next to the
       new month's label. The tiles and the table both read these, and both
       already render their own loading state from `loading`. */
    setRows([]);
    setPendingJoiners([]);
    setPeriodMeta(null);
    setRunMeta(null);
    setLoading(true);
    return api.get('/payroll', { params: month && year ? { month, year } : {} })
      .then(res => {
        if (seq !== loadSeq.current) return;      // superseded by a newer switch
        const d = res.data?.data ?? {};
        setRows(Array.isArray(d.rows) ? d.rows : []);
        setPendingJoiners(Array.isArray(d.pending_employees) ? d.pending_employees : []);
        setPeriodMeta(d.period ?? null);
        setRunMeta(d.run ?? null);
        /* Defaults to TRUE when the key is absent so an older API (or a cached
           response from before `can` existed) leaves the button exactly as it
           was — the server still refuses an unauthorised run either way. (CBC #16) */
        setCanManage(d.can?.manage !== false);
      })
      .catch(err => {
        if (seq !== loadSeq.current) return;
        setRows([]);
        const msg = err?.response?.data?.message || 'Could not load payroll for this cycle.';
        toast.error('Load failed', msg);
      })
      .finally(() => {
        // Only the newest request owns the loader; an older one finishing must
        // not stop the shimmer over data still being fetched.
        if (seq === loadSeq.current) setLoading(false);
        // Raised even on failure, so a failed cycle load cannot strand the
        // roster (and the Salary Setup badge) behind it forever.
        setPayrollLanded(true);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycleKey, cycleMonths]);

  /* Debounced — see CYCLE_SWITCH_DEBOUNCE_MS. Mutations still call
     reloadCycle() directly and are never delayed; this only covers the user
     moving along the Cycle History strip. The loadSeq guard inside already
     discards a superseded response, so this is about not SENDING the requests
     rather than about correctness. */
  /* Keyed on the SELECTED cycle, not on reloadCycle's identity. reloadCycle is
     memoised on [cycleKey, cycleMonths], so every loadCycles() handed it a new
     identity and re-fired this effect: a run issued three /payroll calls for
     the same month — one on mount, one from runPayroll, one from the refreshed
     cycle strip. Mutations still reload directly, so nothing is lost. */
  const activeCycle = cycleMonths.find(m => m.key === cycleKey);
  const activeCycleMonth = activeCycle?.month;
  const activeCycleYear  = activeCycle?.year;
  useEffect(() => {
    const t = setTimeout(() => { reloadCycleRef.current?.(); }, CYCLE_SWITCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycleKey, activeCycleMonth, activeCycleYear]);

  /* reloadCycle is declared below the sandwich handlers that need it, and a
     `const` cannot be named in a dependency array before its own declaration.
     A ref carrying the current one is the way to call it from up there without
     reordering the file — the ref object is stable, so nothing re-memoises,
     and .current is always the latest closure rather than a stale capture. */
  const reloadCycleRef = useRef(reloadCycle);
  reloadCycleRef.current = reloadCycle;

  const runPayroll = async () => {
    if (busy) return;
    /* The figures this run would be launched against are not on screen yet. */
    if (loading) {
      toast.warning('Still loading', 'Wait for this cycle to finish loading before running payroll.');
      return;
    }
    /* Defence in depth. The button is already disabled without the permission,
       but this path is also reachable from the Reopen branch and a keyboard
       activation, and a silent no-op is what #16 was about. */
    if (!canManage) {
      toast.error(
        'Not allowed',
        'You do not have permission to run payroll. Ask an administrator for the Payroll "edit" or "approve" permission.',
      );
      return;
    }
    const month = cycle?.month, year = cycle?.year;
    if (!month || !year) { toast.error('Run failed', 'Select a valid cycle first.'); return; }
    if (isFutureCycle) {
      toast.error('Cycle not started', `${cycle.label} hasn't begun yet — payroll can be run once the period starts.`);
      return;
    }

    /* A month that has NOT ENDED cannot be run. (CBC #14)
     *
     * This was previously a confirmation rather than a block: the engine caps
     * loss of pay to the days actually elapsed, which made same-month payday
     * possible, and the dialog warned that the figures would move. In practice
     * that produced finished-looking payslips priced off a third of a month's
     * attendance, and nothing downstream distinguished them from a complete
     * cycle. A month is now processable only once it is over — Aug becomes
     * runnable on 1 Sep.
     *
     * The server enforces the same rule (guardPeriodComplete), so this is the
     * early, explanatory half of it rather than the whole guard. The
     * elapsed-days capping still applies to a cycle that ends mid-way for a
     * leaver, so it is not dead code. */
    const now = new Date();
    if (year === now.getFullYear() && month === now.getMonth() + 1) {
      const lastDay = new Date(year, month, 0).getDate();
      toast.error(
        `${cycle.label} has not ended yet`,
        `Today is day ${now.getDate()} of ${lastDay}. Payroll can be run once the month is over and `
        + `attendance is final — ${cycle.label} becomes runnable on `
        + `${new Date(year, month, 1).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}.`,
      );
      return;
    }

    setBusyLabel('Running payroll…');
    setBusy(true);
    runProgress.start();
    try {
      // Catch an empty cycle before the automatic attendance-finalize step.
      // The run endpoint repeats this check, so a failed preflight request does
      // not prevent a valid payroll run.
      let eligibleCount: number | undefined;
      try {
        const preflight = await api.get('/payroll/preflight', { params: { month, year } });
        const count = preflight.data?.data?.eligible_count;
        if (typeof count === 'number') eligibleCount = count;
      } catch {
        // The server-side /payroll/run guard remains authoritative.
      }
      if (eligibleCount === 0) {
        toast.error(
          'No payroll data',
          'Payroll cannot be processed because no payroll data is available for the selected month.',
        );
        return;
      }

      if (!periodMeta?.attendance_finalized) {
        await api.post('/payroll/finalize-attendance', { month, year });
      }
      await api.post('/payroll/run', { month, year });
      await Promise.all([reloadCycle(), loadCycles()]);
      await runProgress.finish();
      setRunOpen(true);
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Could not generate payroll.';
      // The cycle is frozen server-side (approved/paid) while this page thought
      // it was runnable — pull the fresh verdict so the button turns into
      // Reopen Cycle instead of leaving the user to click Run forever.
      if (err?.response?.status === 422 && /approved|locked/i.test(msg)) {
        await loadCycles();
        // Months outside the 13-month strip carry no server verdict, so the
        // refresh above tells us nothing — remember the lock locally.
        if (!/paid/i.test(msg) && cycle?.key) setLockedFallback(cycle.key);
      }
      toast.error('Payroll run failed', msg);
    } finally {
      runProgress.stop();
      setBusy(false);
    }
  };

  /* Reopen an approved-but-unpaid cycle for corrections.
   *
   * The backend has always had POST /payroll/reopen (it clears the payslips,
   * cancels any pending disbursement and drops the run back to draft) but
   * nothing on this screen ever called it — so an approval that was abandoned
   * at the payment step blocked the month permanently. A paid cycle is still
   * refused server-side; that one genuinely is final. */
  const reopenCycle = async () => {
    if (busy) return;
    const month = cycle?.month, year = cycle?.year;
    if (!month || !year) return;
    setBusyLabel('Reopening cycle…');
    setBusy(true);
    try {
      await api.post('/payroll/reopen', { month, year });
      setLockedFallback(null);
      await Promise.all([reloadCycle(), loadCycles()]);
      toast.success('Cycle reopened', `${cycle.label} is open again — run payroll to regenerate it.`);
    } catch (err: any) {
      toast.error('Could not reopen', err?.response?.data?.message || 'This cycle could not be reopened.');
    } finally {
      setBusy(false);
    }
  };

  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentRunId, setPaymentRunId] = useState<number | null>(null);
  const proceedToPay = async () => {
    if (!runMeta?.id) { setRunOpen(false); return; }
    if (proceeding) return;
    setProceeding(true);
    setBusyLabel('Approving payroll…');
    setBusy(true);
    try {
      if (runMeta.status !== 'approved' && runMeta.status !== 'paid') {
        await api.post('/payroll/approve', { run_id: runMeta.id });
      }
      setRunOpen(false);
      setPaymentRunId(runMeta.id);
      setPaymentOpen(true);
      // Approval just froze the cycle — keep the strip honest so closing the
      // payment popup leaves a correct Reopen button rather than a Run button
      // that can only fail.
      loadCycles();
    } catch (err: any) {
      toast.error('Could not start payment', err?.response?.data?.message || 'Approve the payroll first.');
    } finally {
      setBusy(false);
      setProceeding(false);
    }
  };

  /* The payroll sheet. Nothing scrolls to it any more — the header's View
     button is gone — but the ref stays as the sheet's anchor. */

  const downloadPayslipPdf = async (row: PayrollRow) => {
    if (!row.payslip_id) {
      toast.error('Not available', 'Generate payroll before downloading payslips.');
      return;
    }
    if (pdfBusyId) return;
    setPdfBusyId(row.id);
    try {
      const res = await api.get(`/payroll/payslip/${row.payslip_id}/pdf`, {
        params: { download: 1 },
        responseType: 'blob',
      });
      // A 200 is not proof of a PDF — see assertApiBlob. Without this a web
      // page returned by a route that never matched saves as a blank
      // payslip. (CBC #23)
      await assertApiBlob(res.data as Blob, 'pdf');
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${row.name.replace(/\s+/g, '_')}_${cycle.label.replace(' ', '_')}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      /* Surface what the SERVER said. This was a bare `catch {}` printing
         "Could not generate the payslip PDF" for every outcome — a permission
         refusal, a slip the run has not approved yet, a missing payslip — so a
         normal, explained 422 read as a broken PDF engine and got raised as
         one (#110). The body arrives as a Blob because the request asks for
         one, so it has to be read back as text before it is JSON. Mirrors the
         bulk-download handler below. */
      let msg = 'Could not generate the payslip PDF.';
      if (err?.response?.status === 403) msg = 'You are not allowed to download payslips.';
      else if (err?.response?.data instanceof Blob) {
        try { msg = JSON.parse(await err.response.data.text())?.message || msg; } catch { /* keep default */ }
      } else if (err?.response?.data?.message) msg = err.response.data.message;
      toast.error('Download failed', msg);
    } finally {
      setPdfBusyId(null);
    }
  };

  const downloadAllPayslips = async () => {
    if (downloading) return;
    const month = cycle?.month, year = cycle?.year;
    setDownloading('zip');
    // Green to match the "Payroll Processed Successfully" modal it's launched from.
    setExportText({ title: 'Generating Payslips…', subtitle: 'Please wait — building a PDF for each payslip can take a few seconds.', color: '#10b981' });
    exportProgress.start();
    try {
      const res = await api.get('/payroll/payslips/bulk', {
        params: {
  month, year,
  department: facetParam(facets.department),
  status: facetParam(facets.status),
},
        responseType: 'blob',
      });
      await exportProgress.finish();
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `Payslips_${cycle.label.replace(' ', '_')}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Payslips ready', `${cycle.label} payslips downloaded as a ZIP.`);
    } catch (err: any) {
      exportProgress.stop();
      let msg = 'Could not generate payslips.';
      if (err?.response?.status === 403) msg = 'You are not allowed to download payslips.';
      else if (err?.response?.data instanceof Blob) {
        try { msg = JSON.parse(await err.response.data.text())?.message || msg; } catch {}
      }
      toast.error('Bulk download failed', msg);
    } finally {
      setDownloading(null);
    }
  };

  const emailAllPayslips = async () => {
    if (downloading) return;
    const month = cycle?.month, year = cycle?.year;
    setDownloading('email');
    try {
      const res = await api.post('/payroll/payslips/email', {
        month, year,
department: facetParam(facets.department),
status: facetParam(facets.status),
      });
      toast.success('Payslips emailed', res.data?.message || `Payslips sent for ${cycle.label}.`);
    } catch (err: any) {
      toast.error('Email failed', err?.response?.data?.message || 'Could not email payslips.');
    } finally {
      setDownloading(null);
    }
  };

  const exportCsv = async () => {
    if (downloading) return;
    const month = cycle?.month, year = cycle?.year;
    setDownloading('csv');
    setExportText({ title: 'Exporting Payroll…', subtitle: 'Preparing the CSV for this cycle.', color: '#7c3aed' });
    exportProgress.start();
    try {
      const res = await api.get('/payroll/export', {
       params: {
  month, year,
  department: facetParam(facets.department),
  status: facetParam(facets.status),
},
        responseType: 'blob',
      });
      await exportProgress.finish();
      const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `payroll_${cycle.label.replace(' ', '_')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Export ready', `${cycle.label} payroll downloaded as CSV.`);
    } catch (err: any) {
      exportProgress.stop();
      const msg = err?.response?.status === 403
        ? 'You are not allowed to export payroll.'
        : (err?.response?.data?.message || 'Export failed.');
      toast.error('Export failed', msg);
    } finally {
      setDownloading(null);
    }
  };

  const exportExcelCurrent = () => {
    if (downloading) return;
    if (!rows.length) { toast.error('Nothing to export', 'Generate payroll for this cycle first.'); return; }
    setDownloading('excel');
    try {
    const sheet = rows.map(r => {
      /* Both of these came off the PERIOD, not the employee — and LOP was
         re-derived on the client from the difference. #114
         `periodMeta.working_days` is the company-wide figure (calendar minus
         Sundays), while Paid Days is per-employee: it honours that person's own
         weekly-off pattern and any mid-cycle join. Putting the two side by side
         showed a shortfall for people who had not missed anything — a
         Saturday-and-Sunday-off employee read "Working 26 / Paid 22 / LOP 4".
         The `|| 26` fallback invented a number of its own on top.
         The server already sends both figures per row, computed together; the
         export just has to print them. */
      const lopDays = r.lop_days ?? Math.max(0, (r.workingDays ?? 0) - r.attendance);
      return {
        'Emp Code': r.empId,
        'Employee': r.name,
        'Department': r.department,
        'Designation': r.designation,
        'Working Days': r.workingDays ?? periodMeta?.working_days ?? '',
        'Present': r.present,
        'Paid Days': r.attendance,
        'LOP Days': lopDays,
        'Unpaid Leave': r.unpaidLeave,
        'Late Marks': r.lateMarks,
        'Missing Punch': r.missingPunch,
        'Mismatch': r.mismatch ?? '',
        'Gross Earnings': r.earnings,
        'PF (Emp)': r.pfEmp,
        'ESI': r.esi,
        'PT': r.pt,
        'TDS': r.tds,
        'LOP Amount': r.lopDeducted,
        'Advance Rec.': r.advanceRec,
        'Total Deductions': r.deductions,
        'Net Pay': r.netPay,
        'Status': r.status,
      };
    });
    const ws = XLSX.utils.json_to_sheet(sheet);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Payroll');
    void saveXlsx(XLSX, wb, `Payroll_${cycle.label.replace(' ', '_')}.xlsx`);
    toast.success('Excel ready', `${cycle.label} payroll exported as Excel.`);
    } catch {
      toast.error('Excel export failed', 'Could not build the Excel file.');
    } finally {
      setDownloading(null);
    }
  };

  const exportHistoryExcel = async () => {
    if (downloading) return;
    setDownloading('history');
    try {
      const res = await api.get('/payroll/history');
      const d = res.data?.data ?? {};
      const cycles = (d.cycles ?? []) as any[];
      const histRows = (d.rows ?? []) as any[];
      if (!cycles.length && !histRows.length) {
        toast.error('No history', 'No payroll cycles found yet.');
        return;
      }
      const summary = cycles.map(c => ({
        'Cycle': c.label,
        'Run Status': c.run_status ?? '—',
        'Attendance Finalized': c.attendance_final ? 'Yes' : 'No',
        'Employees': c.employees,
        'On Hold': c.on_hold,
        'Total Gross': c.gross,
        'Total Deductions': c.deductions,
        'Net Disbursed': c.net,
        'Paid On': c.paid_at ?? '—',
      }));
      const detail = histRows.map(r => ({
        'Cycle': r.cycle,
        'Emp Code': r.employee_code,
        'Employee': r.employee_name,
        'Department': r.department,
        'Designation': r.designation,
        'Working Days': r.working_days,
        'Present': r.present_days,
        'Paid Days': r.paid_days,
        'LOP Days': r.lop_days,
        'Paid Leave': r.paid_leave_days,
        'Unpaid Leave': r.unpaid_leave_days,
        'Late Marks': r.late_marks,
        'Missing Punch': r.missing_punches,
        'Gross': r.gross_earnings,
        'Basic': r.basic,
        'PF': r.pf_employee,
        // Blank unless the frozen PF figure contradicts the live flag (#90).
        'PF Note': r.pf_notice ?? '',
        'ESI': r.esi,
        'PT': r.pt,
        'TDS': r.tds,
        'LOP Amount': r.lop_amount,
        'Advance Rec.': r.advance_recovery,
        'Total Deductions': r.total_deductions,
        'Net Pay': r.net_pay,
        'Status': r.status,
        'Bank A/C': r.bank_account,
        'IFSC': r.ifsc,
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Summary');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), 'Detail');
      void saveXlsx(XLSX, wb, `Payroll_History_${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success('History exported', `${cycles.length} cycles, ${histRows.length} payslips.`);
    } catch (err: any) {
      toast.error('History export failed', err?.response?.data?.message || 'Could not load payroll history.');
    } finally {
      setDownloading(null);
    }
  };

  const counts = useMemo(() => {
    const totalEmployees = rows.length;
    const ready          = rows.filter(r => r.status === 'Ready').length;
    const processed      = rows.filter(r => r.status === 'Processed' || r.status === ('Paid' as RowStatus)).length;
    const pendingReview  = rows.filter(r => r.status === 'Pending Review').length;
    const onHold         = rows.filter(r => r.status === 'On Hold').length;
    const totalPayroll   = rows.reduce((s, r) => s + r.netPay, 0);
    /* How much of that headline is NOT settled. "Total Payroll" is captioned
       "Net disbursable", but it sums every row — including slips the engine
       parked as Pending Review (a cycle with no attendance recorded lands
       here) or On Hold. Those amounts can still move, so the caption has to
       say how much of the figure is provisional rather than presenting the
       whole of it as final. */
    const provisionalPayroll = rows
      .filter(r => r.status === 'Pending Review' || r.status === 'On Hold')
      .reduce((s, r) => s + r.netPay, 0);
    const avgCtc         = totalEmployees ? Math.round(rows.reduce((s, r) => s + r.ctc, 0) / totalEmployees) : 0;
    const attMismatch    = rows.filter(r => r.attMismatch || r.attSource === 'Review').length;
    const syncedEmployees    = rows.filter(r => r.attSource === 'Biometric').length;
    const missingPunchCases  = rows.filter(r => r.missingPunch > 0).length;
    const unpaidLeaveCases   = rows.filter(r => r.unpaidLeave > 0).length;
    const paidLeaveCases     = rows.filter(r => r.paidLeave > 0).length;
    const totalGross    = rows.reduce((s, r) => s + r.earnings, 0);
    const totalNetPay   = rows.reduce((s, r) => s + r.netPay, 0);
    const totalPf       = rows.reduce((s, r) => s + r.pfEmp, 0);
    const totalTds      = rows.reduce((s, r) => s + r.tds, 0);
    const totalLop      = rows.reduce((s, r) => s + r.lopDeducted, 0);
    return {
      totalEmployees,
      ready,
      processed,
      readyProcessed: ready + processed,
      pendingReview,
      onHold,
      totalPayroll,
      provisionalPayroll,
      avgCtc,
      attMismatch,
      syncedEmployees,
      missingPunchCases,
      unpaidLeaveCases,
      paidLeaveCases,
      totalGross,
      totalNetPay,
      totalPf,
      totalTds,
      totalLop,
    };
  }, [rows]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows
     .filter(r => !facets.department.length || facets.department.includes(r.department))
     .filter(r => !facets.status.length     || facets.status.includes(r.status))
      .filter(r => {
        if (!needle) return true;
        return (
          r.name.toLowerCase().includes(needle)        ||
          r.empId.toLowerCase().includes(needle)       ||
          r.department.toLowerCase().includes(needle)  ||
          r.designation.toLowerCase().includes(needle)
        );
      });
  }, [rows, q, facets]);

  /* ── Column sets for the shared <DataTable> ──────────────────────────────
     One per tab, since each tab shows a different projection of the same
     payroll rows (and Salary Setup shows the roster instead). Widths in each
     set sum to 100 — the tables run in table-layout:fixed. */
  const processingColumns = useMemo<DataTableColumn<PayrollRow>[]>(() => [
    {
      header: 'Employee',
      accessorKey: 'name',
      // wrap: monthly CTC sits on a second line under the name.
      meta: { width: '18%', wrap: true },
      cell: info => {
        const r = info.row.original;
        return (
          <div className="d-flex align-items-center gap-2">
            <div className="min-w-0">
              <div className="fw-semibold fs-13 text-truncate">{r.name}</div>
              <div className="text-muted" style={{ fontSize: 11.5 }}>CTC ₹{fmtINR(r.ctc)}/mo</div>
            </div>
          </div>
        );
      },
    },
    { header: 'Emp ID', accessorKey: 'empId', meta: { width: '9%' }, cell: info => <span className="onb-id-pill">{String(info.getValue() ?? '')}</span> },
    { header: 'Department',  accessorKey: 'department',  meta: { width: '10%' }, cell: info => <TruncCell value={info.getValue() as string} caseSensitive /> },
    { header: 'Designation', accessorKey: 'designation', meta: { width: '10%' }, cell: info => <TruncCell value={info.getValue() as string} caseSensitive /> },
    // "Gross Earnings", not "Earnings" — the figure is the month's gross, and
    // the bare word read as though it might be one earnings component rather
    // than their total. Matches what the Salary Report column, the payslip
    // breakup and the Excel export have always called it. (#128)
    /* A pro-rated cycle is marked, with the full monthly salary on hover.
       Without it a mid-month joiner on ₹10,000 simply reads ₹6,774.20 in a
       column the reader takes to BE their salary — which is how a correct
       21/31 pro-ration got raised as the salary being calculated wrong. (#134) */
    {
      header: 'Gross Earnings', accessorKey: 'earnings', meta: { width: '9%', align: 'right' },
      cell: info => {
        const r = info.row.original;
        return (
          <span className="fs-13 fw-semibold" style={{ color: '#108548' }}>
            ₹{fmtINR(r.earnings)}
            {r.prorated && (
              <i
                className="ri-time-line ms-1"
                style={{ color: '#a16207', cursor: 'help' }}
                title={r.prorationNote ?? 'Pro-rated for a mid-cycle join or exit.'}
              />
            )}
          </span>
        );
      },
    },
    { header: 'Deductions', accessorKey: 'deductions', meta: { width: '9%', align: 'right' }, cell: info => <span className="fs-13 fw-semibold" style={{ color: '#b1401d' }}>−₹{fmtINR(info.row.original.deductions)}</span> },
    {
      header: 'Net Pay',
      accessorKey: 'netPay',
      meta: { width: '9%', align: 'right' },
      /* A slip the engine has not settled (On Hold, or Pending Review — which
         is what a cycle with no attendance recorded produces) still carried an
         exact rupee figure in bold, reading as a final, payable amount. The
         number is a real computation, so hiding it would be worse: it is what
         HR needs in order to judge the exception. It just must not claim to be
         final. Dim it and mark it Provisional until the slip is settled. */
      cell: info => {
        const r = info.row.original;
        const provisional = r.status === 'On Hold';
        return (
          <div className="d-flex flex-column align-items-end" style={{ lineHeight: 1.25 }}>
            <span
              /* Plain weight, one for every row.
                 #20 first levelled the settled/provisional split onto a single
                 fw-semibold. That removed the row-to-row difference but left
                 the column still reading as the emphasised one: Gross Earnings
                 and Deductions carry a colour (green / red) which lightens
                 them, while Net Pay is the only money figure in near-black, so
                 at the same 600 weight it looked bold beside them. Dropping to
                 the ordinary body weight settles it against the rest of the
                 row. The dim colour and the "Provisional" caption still carry
                 the settled/provisional meaning on their own. */
              className="fs-13"
              style={provisional ? { color: 'var(--vz-secondary-color)' } : undefined}
              title={provisional
                ? `Provisional — this slip is ${r.status}. The figure is a live calculation and can change once the exception is resolved.`
                : undefined}
            >
              ₹{fmtINR(r.netPay)}
            </span>
            {provisional && (
              <span
                style={{
                  fontSize: 9, fontWeight: 800, letterSpacing: '0.04em',
                  textTransform: 'uppercase', color: '#a06f00',
                }}
              >
                Provisional
              </span>
            )}
          </div>
        );
      },
    },
    {
      /* Att. = days actually PRESENT per the attendance record (not paid_days,
         which also counts paid leave/holidays). Denominator is the cycle's
         working days, so full attendance reads green. (#36) */
      header: () => <div className="text-center">Att.</div>,
      accessorKey: 'present',
      /* `wrap` opts the cell out of the table's default
         overflow:hidden + text-overflow:ellipsis, and 8% gives the pill room.
         The cell holds a rounded chip whose padding already pushed it past a
         6% column, so the cell drew a "…" beside a value that was perfectly
         legible. The payable-day basis moving to calendar days (CBC #11) made
         it worse — the denominator went from 26 to 31, so "27/31" is a
         character wider than anything this column was sized for. (CBC #12) */
      meta: { width: '8%', align: 'center', wrap: true },
      cell: info => {
        const r = info.row.original;
        /* The employee's OWN payable days, not the cycle's company-wide count.
           The denominator was periodMeta.working_days (calendar minus Sundays)
           while the numerator is this employee's attendance — so anyone on a
           Saturday-and-Sunday week-off, or who joined mid-cycle, read "22/26"
           and was flagged amber for four days they were never due to work. #114 */
        const wd = r.workingDays ?? periodMeta?.working_days ?? 0;
        const low = wd > 0 && r.present < wd;
        return (
          <span className="onb-role-pill pay-att-badge" data-att={low ? 'low' : 'ok'} style={low ? { background: '#fde8c4', color: '#a4661c' } : undefined}>
            {r.present}/{wd}
          </span>
        );
      },
    },
    {
      header: 'Status',
      accessorKey: 'status',
      /* `wrap` opts the cell out of the table's default
         overflow:hidden + text-overflow:ellipsis. The pill is an inline-flex
         chip whose padding and dot push it a few pixels past a 9% column, and
         the cell duly drew a "…" — beside a label that was fully legible, so
         it read as a truncated status that was not truncated. The pill itself
         never wraps (white-space:nowrap below), so opting out cannot cost a
         second line; 12% is simply enough room for "Pending Review", the
         longest value in RowStatus. (CBC #3) */
      meta: { width: '12%', align: 'center', wrap: true },
      cell: info => {
        const tone = toneFor(info.row.original.status);
        return (
          <span className="onb-pill pay-status-pill" style={{ background: tone.bg, color: tone.fg }}>
            <span className="d" style={{ background: tone.dot }} />
            {info.row.original.status}
          </span>
        );
      },
    },
    {
      header: () => <div className="text-center">Action</div>,
      id: '__actions',
      enableSorting: false,
      meta: { width: '6%', align: 'center' },
      cell: info => {
        const r = info.row.original;
        return (
          <div className="hr-acts justify-content-center">
            <button type="button" className="hr-act hr-act--edit" title="View Payslip" onClick={() => openPayslip(r)}>
              <i className="ri-eye-line" />
            </button>
            <button
              type="button"
              className="hr-act"
              title="Download payslip PDF"
              disabled={pdfBusyId === r.id}
              onClick={() => downloadPayslipPdf(r)}
            >
              {pdfBusyId === r.id
                ? <Spinner size="sm" style={{ width: 14, height: 14 }} />
                : <i className="ri-download-2-line" />}
            </button>
          </div>
        );
      },
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [periodMeta?.working_days, pdfBusyId]);

  /* Headers are PLAIN STRINGS, not `() => <div className="text-center">`. (#140)
   *
   * The wrapper was doing nothing for alignment — DataTable already centres a
   * header from `meta.align`, via justify-content on .dt-th-inner, and the th
   * and td take their text-align from the same alignToCss() call — so the div
   * was a second, redundant centring mechanism layered on the first.
   *
   * It was not harmless, though: DataTable reads the header as the cell's
   * `data-label` only when it is a STRING ("a JSX header has no text to borrow,
   * so those cells simply show no label"). Six of this table's seven columns
   * were JSX, so six of seven cells carried no label at all. */
  const biometricColumns = useMemo<DataTableColumn<PayrollRow>[]>(() => [
    {
      header: 'Employee',
      accessorKey: 'name',
      /* 25% -> 22%: the Weekly Off column (CBC #7) has to come out of the same
         100% budget (serial 4% + columns 96%), and the name cell had the most
         slack — it truncates with a tooltip anyway. */
      meta: { width: '22%', wrap: true },
      cell: info => {
        const r = info.row.original;
        return (
          <div className="d-flex align-items-center gap-2">
            <div className="min-w-0">
              <div className="fw-semibold fs-13 text-truncate">{r.name}</div>
              <div className="text-muted" style={{ fontSize: 11 }}>{r.empId}</div>
            </div>
          </div>
        );
      },
    },
    { header: 'Present', accessorKey: 'present', meta: { width: '10%', align: 'center' }, cell: info => <span className="fs-13 fw-bold">{info.row.original.present}</span> },
    {
      header: 'Absent',
      accessorKey: 'absent',
      meta: { width: '10%', align: 'center' },
      cell: info => {
        const r = info.row.original;
        /* Say which credits went into the figure. It is derived, and a reader
           counting days by hand has no way to see them — that invisibility is
           what got holidays reported as being counted twice (CBC #8), and then
           as being counted twice the OTHER way when a worked holiday was taken
           out of Absent as well as being counted Present (QA #55). */
        const hol = r.holidayDays ?? 0;
        const holWorked = r.holidayDaysWorked ?? 0;
        const holUnworked = Math.max(0, hol - holWorked);
        const title = hol > 0
          ? `${holUnworked} paid holiday day(s) are excluded from Absent.`
            + (holWorked > 0
              ? ` ${holWorked} holiday day(s) were worked and are already counted under Present.`
              : '')
          : undefined;
        return (
          <span
            className="fs-13 fw-bold"
            style={{ color: r.absent ? '#b1401d' : 'var(--vz-secondary-color)' }}
            title={title}
          >
            {r.absent}
          </span>
        );
      },
    },
    {
      /* Weekly offs sit next to Absent on purpose: they are the days that are
         NOT worked and NOT absence, and without them a full month reads short
         — Present + Absent never reached the days in the month and there was
         nothing on the row to say why. (CBC #7) */
      header: 'Weekly Off',
      accessorKey: 'weekOffDays',
      meta: { width: '11%', align: 'center' },
      cell: info => {
        const w = info.row.original.weekOffDays;
        return w === null || w === undefined
          ? <span className="text-muted" title="Not computed — this employee has no payslip in this run.">—</span>
          : <span className="fs-13 fw-bold" style={{ color: w ? '#0c63b0' : 'var(--vz-secondary-color)' }}>{w}</span>;
      },
    },
    {
      header: 'Late Marks',
      accessorKey: 'lateMarks',
      meta: { width: '11%', align: 'center' },
      cell: info => <span className="fs-13 fw-semibold" style={{ color: info.row.original.lateMarks ? '#a06f00' : 'var(--vz-secondary-color)' }}>{info.row.original.lateMarks}</span>,
    },
    {
      header: 'Missing Punch',
      accessorKey: 'missingPunch',
      meta: { width: '12%', align: 'center' },
      cell: info => {
        const r = info.row.original;
        return (
          <span
            className="onb-pill"
            style={r.missingPunch
              ? { background: '#fde7e3', color: '#b1401d', fontSize: 11 }
              : { background: '#eef2f6', color: '#5b6478', fontSize: 11 }}
          >
            {r.missingPunch}
          </span>
        );
      },
    },
    {
      header: 'Att. Status',
      accessorKey: 'attSource',
      meta: { width: '12%', align: 'center' },
      cell: info => {
        const r = info.row.original;
        const sourceTone =
          r.attSource === 'Biometric' ? { bg: '#d6f4e3', fg: '#108548', dot: '#10b981' } :
          r.attSource === 'Review'    ? { bg: '#fdf3d6', fg: '#a06f00', dot: '#f59e0b' } :
                                        { bg: '#eef2f6', fg: '#5b6478', dot: '#878a99' };
        return (
          <span className="onb-pill" style={{ background: sourceTone.bg, color: sourceTone.fg, fontSize: 11 }}>
            <span className="d" style={{ background: sourceTone.dot }} />
            {r.attSource}
          </span>
        );
      },
    },
  ], []);

  const reportColumns = useMemo<DataTableColumn<PayrollRow>[]>(() => {
    const dim = (n: number) => n === 0
      ? <span className="text-muted">—</span>
      : <span style={{ color: '#b1401d' }}>−₹{fmtINR(n)}</span>;
    // Derived per row and reused by both the deductions total and Net Payable.
    const totalDeductionsOf = (r: PayrollRow) => r.pfEmp + r.esi + r.pt + r.tds + r.lopDeducted + r.advanceRec;
    return [
      /* Employee first, then Emp ID — the same order as the Processing tab, so
         the eye finds the code in the same place on both tables. This column
         used to lead the row, which is why the two tables read as showing the
         employee differently for the same person. (#132) */
      {
        header: 'Employee',
        /* Emp ID 6% → 5% and Employee 10% → 9%: the two points fund the Payslip
           column at the far right, which was too narrow for its own button (QA
           #92). The budget has to total exactly 100% — see the serial-column
           note above.
           Employee 9% → 8%, with the point going to Emp ID below: the code is
           now a pill, whose padding needs room the bare text did not. The name
           already truncates by design, so it is the cell that can give it up.
           (#132) */
        accessorKey: 'name',
        meta: { width: '8%' },
        cell: info => {
          const r = info.row.original;
          return (
            <div className="d-flex align-items-center gap-2">
              <div className="fw-semibold fs-13 text-truncate">{r.name}</div>
            </div>
          );
        },
      },
      /* Identical to the Processing tab's Emp ID cell — same `onb-id-pill`
         chip, same position after Employee. It was plain purple text here, so
         the same employee appeared as a chip on one table and bare text on the
         other. The pill's own colour is already #5a3fd1, so nothing about the
         hue changes — only the chip around it. (#132) */
      { header: 'Emp ID', accessorKey: 'empId', meta: { width: '6%' }, cell: info => <span className="onb-id-pill">{String(info.getValue() ?? '')}</span> },
      { header: 'Gross Earnings',   accessorKey: 'earnings',    meta: { width: '9%', align: 'right' }, cell: info => <span className="fs-13 fw-semibold">₹{fmtINR(info.row.original.earnings)}</span> },
      /* A stale PF figure carries an inline marker rather than reading as a
         plain ₹0. Without it the report was indistinguishable from "PF
         Applicable doesn't work" — the explanation existed only on the payslip
         screen, which is not where anyone checking PF was looking. (#90) */
      {
        header: 'PF (Emp)', accessorKey: 'pfEmp', meta: { width: '7%', align: 'right' },
        cell: info => {
          const r = info.row.original;
          /* A zero is muted, the way ESI and PT already render theirs. (CBC #6)
             This column painted ₹0 in the same solid violet as a real
             deduction, so "not applicable" and "computed to nothing" looked
             identical to "the calculation failed" — which is how a correct ₹0
             kept getting raised as a bug. The amber ⓘ still carries the
             server's reason where there is one; where there is not, the zero
             now says plainly that PF does not apply to this employee, without
             needing a hover to find out. */
          const zero = !r.pfEmp;
          return (
            <span className="fs-13" style={zero ? undefined : { color: '#5a3fd1' }}>
              {zero
                ? <span className="text-muted" title={r.pfStale ? undefined : 'PF is not applicable for this employee.'}>₹0</span>
                : `₹${fmtINR(r.pfEmp)}`}
              {r.pfStale && (
                <i
                  className="ri-information-line ms-1"
                  style={{ color: '#f7b84b', cursor: 'help' }}
                  title={r.pfNotice ?? 'PF applicability changed after this cycle was finalized.'}
                />
              )}
            </span>
          );
        },
      },
      { header: 'ESI',              accessorKey: 'esi',         meta: { width: '6%', align: 'right' }, cell: info => <span className="fs-13">{info.row.original.esi === 0 ? <span className="text-muted">₹0</span> : `₹${fmtINR(info.row.original.esi)}`}</span> },
      { header: 'PT',               accessorKey: 'pt',          meta: { width: '6%', align: 'right' }, cell: info => <span className="fs-13">₹{fmtINR(info.row.original.pt)}</span> },
      {
        header: 'TDS',
        accessorKey: 'tds',
        meta: { width: '6%', align: 'right' },
        cell: info => <span className="fs-13" style={{ color: info.row.original.tds ? '#a06f00' : 'var(--vz-secondary-color)' }}>{info.row.original.tds === 0 ? '₹0' : `₹${fmtINR(info.row.original.tds)}`}</span>,
      },
      { header: 'LOP Deducted', accessorKey: 'lopDeducted', meta: { width: '7%', align: 'right' }, cell: info => <span className="fs-13">{dim(info.row.original.lopDeducted)}</span> },
      { header: 'Advance Rec.', accessorKey: 'advanceRec',  meta: { width: '7%', align: 'right' }, cell: info => <span className="fs-13">{dim(info.row.original.advanceRec)}</span> },
      {
        header: 'Total Deductions',
        id: 'totalDeductions',
        accessorFn: (r: PayrollRow) => totalDeductionsOf(r),
        meta: { width: '9%', align: 'right' },
        cell: info => <span className="fs-13" style={{ color: '#b1401d', fontWeight: 600 }}>−₹{fmtINR(totalDeductionsOf(info.row.original))}</span>,
      },
      {
        header: 'Net Payable',
        id: 'netPayable',
        accessorFn: (r: PayrollRow) => r.earnings - totalDeductionsOf(r),
        meta: { width: '9%', align: 'right' },
        /* 600, not fw-bold's 700 — the same weight as Total Deductions beside
           it. The two are a pair, and one of them printing heavier made Net
           Payable read as the emphasised column rather than the other half of
           the sum. Component columns stay at the plain body weight. */
        cell: info => <span className="fs-13" style={{ color: '#108548', fontWeight: 600 }}>₹{fmtINR(info.row.original.earnings - totalDeductionsOf(info.row.original))}</span>,
      },
      {
        header: () => <div className="text-center">Status</div>,
        accessorKey: 'status',
        /* 9%, matching the Processing tab's Status column. At 5% the cell was
           ~95px against the table's 1900px min-width, while the widest pill
           ("Pending Review") measures ~117px — so the badge overflowed its own
           cell and sat across the Payslip column next to it. The four points
           come off Employee / Emp ID / LOP Deducted, which all had slack. */
        meta: { width: '9%', align: 'center' },
        cell: info => {
          const tone = toneFor(info.row.original.status);
          return (
            // nowrap: a pill must never wrap to a second line and reflow the
            // row height; if space ever runs short again the table scrolls.
            <span className="onb-pill" style={{ background: tone.bg, color: tone.fg, fontSize: 11, whiteSpace: 'nowrap' }}>
              <span className="d" style={{ background: tone.dot }} />
              {info.row.original.status}
            </span>
          );
        },
      },
      {
        header: () => <div className="text-center">Payslip</div>,
        id: '__payslip',
        enableSorting: false,
        /* 7%, up from 5% (QA #92). At 5% the cell measured ~95px against the
           table's 1900px min-width, and 18px of that is the cell's own padding
           — leaving ~77px for a button whose icon and "Payslip" label need
           more. It overflowed its cell and ran into the table's right border.
           The two points come from Emp ID and Employee above. */
        meta: { width: '7%', align: 'center' },
        cell: info => {
          const r = info.row.original;
          // A payslip cannot be generated until the payroll status is resolved —
          // On Hold / Pending Review slips are blocked.
          const payslipBlocked = r.status === 'On Hold';
          return (
            <button
              type="button"
              className="hr-act hr-act--edit"
              title={payslipBlocked ? `Payslip unavailable while status is ${r.status}` : 'Download payslip'}
              disabled={payslipBlocked}
              onClick={() => { if (!payslipBlocked) openPayslip(r); }}
            >
              <i className={`${payslipBlocked ? 'ri-lock-line' : 'ri-download-2-line'}`} />
            </button>
          );
        },
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rosterColumns = useMemo<DataTableColumn<SalaryEmployeeLite>[]>(() => [
    {
      header: 'Employee',
      accessorKey: 'name',
      meta: { width: '23%' },
      cell: info => {
        const emp = info.row.original;
        const accent = '#7c5cfc';
        const initials = (emp.name || 'NA').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
        return (
          <div className="d-flex align-items-center gap-2">
            <div className="min-w-0">
              <div className="fw-semibold fs-13 text-truncate">{emp.name}</div>
              {/* An exit under way leaves employees.status on 'Active' until it
                  is finalised, so without this the row looked like ordinary
                  staff awaiting a salary revision. */}
              {emp.exit_in_progress && (
                <span
                  className="onb-pill"
                  style={{ background: '#fdd9d6', color: '#b1401d', fontSize: 10, marginTop: 2 }}
                  title={emp.exit_last_working_day
                    ? `Exit in progress — last working day ${emp.exit_last_working_day}`
                    : 'Exit in progress'}
                >
                  <span className="d" style={{ background: '#f06548' }} />
                  Exit in progress
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      header: 'Emp ID',
      id: 'emp_code',
      accessorFn: (e: SalaryEmployeeLite) => e.emp_code || `EMP-${e.employee_id}`,
      meta: { width: '12%' },
      cell: info => <span className="onb-id-pill">{String(info.getValue() ?? '')}</span>,
    },
    { header: 'Department', accessorKey: 'department', meta: { width: '15%' }, cell: info => <TruncCell value={info.getValue() as string} caseSensitive /> },
    {
      header: 'Monthly Gross',
      accessorKey: 'monthly_gross',
      meta: { width: '15%', align: 'right' },
      cell: info => {
        const emp = info.row.original;
        return (
          <span className="fs-13 fw-bold">
            {emp.monthly_gross ? `₹${fmtINR(emp.monthly_gross)}` : <span className="text-muted">₹0</span>}
            {emp.version ? <span className="text-muted ms-1" style={{ fontSize: 10.5 }}>v{emp.version}</span> : null}
          </span>
        );
      },
    },
    {
      header: () => <div className="text-center">Source</div>,
      accessorKey: 'source',
      meta: { width: '13%', align: 'center' },
      cell: info => {
        const emp = info.row.original;
        const sourceTone = emp.source === 'structure'
          ? { bg: '#d6f4e3', fg: '#108548', label: 'Structure' }
          : emp.source === 'annual_salary'
            ? { bg: '#fdf3d6', fg: '#a06f00', label: 'Annual (fallback)' }
            : { bg: '#fde7e3', fg: '#b1401d', label: 'Not set' };
        return <span className="onb-pill" style={{ background: sourceTone.bg, color: sourceTone.fg, fontSize: 11 }}>{sourceTone.label}</span>;
      },
    },
    {
      header: () => <div className="text-center">PF</div>,
      accessorKey: 'pf_eligible',
      meta: { width: '6%', align: 'center' },
      cell: info => info.row.original.pf_eligible ? <i className="ri-check-line text-success" /> : <span className="text-muted">—</span>,
    },
    {
      header: () => <div className="text-center">Action</div>,
      id: '__actions',
      enableSorting: false,
      /* Raised 12% -> 17% when History joined Revise in this cell.
           Not 8%: the "Set Salary" pill measures ~115px and the cell clips
         (no `wrap`, so the td's overflow:hidden cuts it) the moment the column
         is narrower than its content — at the table's 1200px floor 8% was only
         ~96px, which is exactly how the label lost its tail at the table edge. */
      meta: { width: '17%', align: 'center' },
      cell: info => {
        const emp = info.row.original;
        /* Someone on their way out is not a candidate for a salary revision —
           what they are owed to their last working day is settled by the exit's
           full & final, not by re-cutting their structure here. The row still
           shows (payroll must pay them until they leave); the action does not. */
        const exiting = !!emp.exit_in_progress;
        /* Revising an existing structure needs Edit; setting the first one
           needs Add. The row itself tells us which, via has_structure. */
        const action = emp.has_structure ? 'edit' as const : 'add' as const;
        const noRights = perm.ready && !perm.can(action);
        const locked = exiting || noRights;
        return (
          <div className="d-inline-flex align-items-center gap-1">
            <button
              type="button"
              className="btn btn-sm d-inline-flex align-items-center justify-content-center gap-1 fw-semibold"
              disabled={exiting}
              aria-disabled={locked || undefined}
              style={{
                height: 40, padding: '0 17px', fontSize: 12, borderRadius: 10,
                ...(locked
                  ? { opacity: 0.5, cursor: 'not-allowed', background: 'var(--vz-secondary-bg)', color: 'var(--vz-secondary-color)', border: '1px solid var(--vz-border-color)' }
                  : { color: '#fff', border: 'none', background: 'linear-gradient(135deg, #a78bfa 0%, #8b5cf6 38%, #7c3aed 70%, #6d28d9 100%)', boxShadow: '0 3px 8px rgba(124,58,237,.3), 0 1px 0 rgba(255,255,255,.35) inset' }),
              }}
              title={exiting
                ? `Exit in progress${emp.exit_last_working_day ? ` — last working day ${emp.exit_last_working_day}` : ''}. Settle this in Exit Management, not here.`
                : perm.lockedTitle(action)}
              onClick={() => { if (!exiting) perm.guard(action, () => setSalaryEmp(emp)); }}
            >
              <i className={`${locked ? 'ri-lock-line' : (emp.has_structure ? 'ri-edit-line' : 'ri-add-line')}`} style={{ fontSize: 13 }} />
              {exiting ? 'Exiting' : (emp.has_structure ? 'Revise' : 'Set Salary')}
            </button>

            {/* History — read-only, and only where there is something to read:
                an employee with no structure has no versions, so the button
                would open an empty panel.
                Deliberately NOT disabled during an exit. Reading what someone
                was paid is exactly what a full & final needs, and it changes
                nothing — only Revise is withheld from them. */}
            {emp.has_structure && (
              <button
                type="button"
                className="hr-act"
                title="Salary revision history — every version with its breakup"
                aria-label="Salary revision history"
                onClick={() => setHistoryEmp(emp)}
              >
                <i className="ri-history-line" />
              </button>
            )}
          </div>
        );
      },
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [perm.ready, perm.canAdd, perm.canEdit]);

  /* Department / Status pickers + result count — shared by the three tabs that
     list payroll rows (Salary Setup renders the roster and has no filters). */
  /* The four tabs, in the table's own toolbar. They used to be a rail above
     the card, which put the control one block away from the thing it
     switches and left the header repeating the active tab's name. */
  const payrollTabs = useMemo(() => ([
    { key: 'processing', label: 'Payroll Processing', icon: 'ri-money-rupee-circle-line', count: loading ? undefined : counts.totalEmployees },
    { key: 'biometric',  label: 'Biometric Input',    icon: 'ri-fingerprint-line',        count: loading ? undefined : counts.totalEmployees },
    { key: 'report',     label: 'Salary Report',      icon: 'ri-file-chart-line',         count: loading ? undefined : counts.totalEmployees },
    /* The roster's LENGTH, not the not-yet-configured subset (#141): the tab
       lists every employee in the cycle, so counting only those without a
       structure made the badge contradict the rows underneath it. */
    { key: 'salary',     label: 'Salary Setup',       icon: 'ri-money-rupee-circle-line', count: rosterLoading ? undefined : roster.length },
  ]), [counts.totalEmployees, roster.length, loading, rosterLoading]);

  const payrollToolbarActions = (
  <div className="text-muted" style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap' }}>
    
  </div>
);

  const cycleStripRef = useRef<HTMLDivElement | null>(null);
  const scrollCycle = (dir: 'prev' | 'next') => {
    const el = cycleStripRef.current;
    if (!el) return;
    el.scrollBy({ left: dir === 'next' ? 240 : -240, behavior: 'smooth' });
  };

  /* Future cycles are frozen, so they're kept out of the picker too — offering
     a month the Run button will refuse is just a dead end. The currently
     selected key is always kept so the control never shows an empty value. */
  const monthOptions = cycleMonths
    .filter(m => !m.is_future || m.key === cycleKey)
    .map(m => ({ value: m.key, label: m.blocked_by ? `${m.label} — after ${m.blocked_by}` : m.label }));

  return (
    <>
      <MasterFormStyles />
      {busy && !runProgress.active && <FullPageLoader label={busyLabel} />}
      <ProgressRingModal
        open={runProgress.active}
        value={runProgress.value}
        color="#7c3aed"
        title="Running Payroll…"
        subtitle="Please wait — computing each employee's pay can take a few seconds."
      />
      {/* CSV + payslip-ZIP exports show the eased % ring (both can run several
          seconds); email keeps the simple loader. */}
      {!busy && downloading && downloading !== 'zip' && downloading !== 'csv' && (
        <FullPageLoader label={downloading === "email" ? "Emailing payslips…" : "Preparing the download…"} />
      )}
      <ProgressRingModal
        open={exportProgress.active}
        value={exportProgress.value}
        color={exportText.color}
        title={exportText.title}
        subtitle={exportText.subtitle}
      />
      <div className="pay-page">
        {/* #22 — the page owns the viewport, so the table card below never
            scrolls out of reach. Everything down to the KPI strip lives in this
            box: it holds its natural height while there is room and scrolls
            inside itself on a short window, instead of pushing the tab rail and
            the table's search / filters / header off the bottom of the screen
            and taking the whole window's scrollbar with it. */}
        <div className="pay-top">

      <div className="frm-cstrip hr-cstrip mb-3">
        <span className="frm-cstrip-accent" />
        <div className="frm-cstrip-left">
          <div className="frm-cstrip-icon"><i className="ri-coins-line" /></div>
          <div className="min-w-0">
            <span className="frm-cstrip-title">Payroll</span>
            <div className="frm-cstrip-sub">
              Monthly payroll engine — biometric → run payroll → payslips & bank advice
            </div>
          </div>
        </div>
        <div className="d-flex align-items-center gap-2 flex-wrap pay-hero-actions">
          <div className="pay-hero-select" style={{ minWidth: 170 }}>
            {/* Frozen while a run is in flight. Switching cycle mid-run
                re-pointed the whole screen at another month while the request
                for THIS one was still outstanding — its response then landed on
                the newly-selected cycle, so the totals, the row list and the
                post-run modal could all describe a month the user was no longer
                looking at. The cycle strip below is frozen for the same reason. */}
            <MasterSelect
              value={cycleKey}
              onChange={(v) => { if (!busy) setCycleKey(String(v)); }}
              options={monthOptions}
              placeholder="Select cycle"
              disabled={busy}
            />
          </div>
          {/* The reason has to sit on a WRAPPER, not on the button. Bootstrap
              gives `.btn:disabled` pointer-events:none, so a disabled button
              never receives hover and its own title can never appear — the
              button just greyed out with no explanation. The span is not
              disabled, so it does. */}
          {/* Before Run Payroll on purpose: the question it answers —
              who ran this last, and when — is one you ask before you run
              it again, not after. */}
          <Tooltip label="Who ran payroll, when it was executed, and how it ended.">
            <Button
              className="rounded-pill fw-semibold d-inline-flex align-items-center"
              onClick={() => setHistoryOpen(true)}
              style={{
                padding: '10px 15px',
                fontSize: 12,
                border: '1px solid #705ad0',
                background: 'var(--vz-card-bg)',
                color: '#5a3fd1',
              }}
            >
              <i className="ri-history-line me-2" style={{ fontSize: 15 }} /> History
            </Button>
          </Tooltip>
          <Tooltip label={loading
            ? 'Loading this cycle — the run button unlocks once its figures are on screen.'
            : canReopenCycle
              ? `${cycle.label} is already ${cycle.run_status} but not disbursed — reopen it to run payroll again.`
              : busy
                ? 'Payroll is being generated for this cycle…'
                : (cycleLockReason ?? 'Generate payslips for every eligible employee in this cycle.')}>
          <span className="d-inline-flex">
          <Button
            className="rounded-pill fw-bold d-inline-flex align-items-center pay-hero-run"
            onClick={canReopenCycle ? reopenCycle : runPayroll}
            /* `loading` is listed on its own rather than left to cycleLocked,
               because the Reopen branch escapes cycleLocked — and reopening on
               a half-loaded cycle is the same mistake as running on one. */
            disabled={busy || loading || (cycleLocked && !canReopenCycle)}
            style={{
              padding: '10px 15px',
              fontSize: 12,
              minWidth: 150,
              justifyContent: 'center',
              color: '#fff',
              background: canReopenCycle
                ? 'linear-gradient(135deg,#f7a325 0%,#d9820a 100%)'
                : 'linear-gradient(135deg,#0ab39c 0%,#078b78 100%)',
              border: 'none',
              boxShadow: '0 8px 18px rgba(90,63,209,0.32)',
              opacity: (busy || loading || (cycleLocked && !canReopenCycle)) ? 0.6 : 1,
            }}
          >
            {/* Animated spinner while processing (the static loader icon read as
                "no loader"). Matches the Export button's Spinner pattern.
                "Loading…" is a separate word from "Processing…" so the two
                spinners never read as the same thing — one means the page is
                still arriving, the other that payroll is being generated. */}
            {busy
              ? <><Spinner size="sm" className="me-2" /> Processing…</>
              : loading
              ? <><Spinner size="sm" className="me-2" /> Loading…</>
              : canReopenCycle
                ? <><i className="ri-lock-unlock-line me-2" style={{ fontSize: 16 }} /> Reopen Cycle</>
                : <><i className="ri-play-circle-line me-2" style={{ fontSize: 16 }} /> Run Payroll</>}
          </Button>
          </span>
          </Tooltip>
          <Dropdown isOpen={exportOpen} toggle={() => { if (!downloading) setExportOpen(v => !v); }}>
            <DropdownToggle
              caret
              disabled={!!downloading}
              className="rounded-pill fw-semibold d-inline-flex align-items-center pay-hero-export"
              style={{
                padding: '10px 15px',
                fontSize: 12,
                border: '1px solid #705ad0',
                background: 'var(--vz-card-bg)',
                color: '#5a3fd1',
                opacity: downloading ? 0.7 : 1,
              }}
            >
              {downloading
                ? <><Spinner size="sm" className="me-2" /> Exporting…</>
                : <><i className="ri-download-2-line me-2" style={{ fontSize: 14 }} /> Export</>}
            </DropdownToggle>
            {/* Wears the SAME panel as every other dropdown on this page: the
                month picker and the tab filters are MasterSelects, which render
                `.master-select-menu` / `.master-select-item` (10px radius, 6px
                padding, soft shadow, rounded hover rows). This one was left on
                reactstrap's default menu — square corners, flat shadow, flush
                rows — so it read as a control from a different app. Reusing the
                classes rather than re-declaring the tokens keeps the two in
                step; the stylesheet ships via masterFormKit, already imported
                here. */}
            <DropdownMenu end container="body" strategy="fixed" className="master-select-menu" style={{ fontSize: 13, minWidth: 230 }}>
              <DropdownItem header>This cycle ({cycle.label})</DropdownItem>
              <DropdownItem className="master-select-item" toggle={false} disabled={!!downloading} onClick={exportExcelCurrent}>
                {downloading === 'excel' ? <Spinner size="sm" className="me-2" /> : <i className="ri-file-excel-2-line me-2 text-success" />} Excel (full data)
              </DropdownItem>
              <DropdownItem className="master-select-item" toggle={false} disabled={!!downloading} onClick={exportCsv}>
                {downloading === 'csv' ? <Spinner size="sm" className="me-2" /> : <i className="ri-file-text-line me-2" />} CSV
              </DropdownItem>
              <DropdownItem className="master-select-item" toggle={false} disabled={!!downloading} onClick={downloadAllPayslips}>
                {downloading === 'zip' ? <Spinner size="sm" className="me-2" /> : <i className="ri-file-zip-line me-2" />} All payslips (ZIP of PDFs)
              </DropdownItem>
              <DropdownItem className="master-select-item" toggle={false} disabled={!!downloading} onClick={emailAllPayslips}>
                {downloading === 'email' ? <Spinner size="sm" className="me-2" /> : <i className="ri-mail-send-line me-2" />} Email payslips to all
              </DropdownItem>
              <DropdownItem divider />
              <DropdownItem header>Overall</DropdownItem>
              <DropdownItem className="master-select-item" toggle={false} disabled={!!downloading} onClick={exportHistoryExcel}>
                {downloading === 'history' ? <Spinner size="sm" className="me-2" /> : <i className="ri-history-line me-2 text-primary" />} Payroll history (Excel)
              </DropdownItem>
            </DropdownMenu>
          </Dropdown>
          {/* "View" only scrolled down to the payroll sheet, which is the next
              thing on the page anyway. */}
        </div>
      </div>

      <Card className="mb-3">
        <CardBody style={{ padding: '14px 16px' }}>
          <div className="d-flex align-items-center justify-content-between mb-2 flex-wrap gap-2">
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <span
                className="d-inline-flex align-items-center justify-content-center rounded pay-cycle-icon"
                style={{ width: 24, height: 24 }}
              >
                <i className="ri-calendar-2-line" style={{ fontSize: 14 }} />
              </span>
              <span className="fw-bold" style={{ fontSize: 13 }}>Cycle History</span>
              {/* Counted from the same statuses the strip draws, so they are
                  held back together — a "Not Started · 12" that corrects itself
                  a second later is worse than no count. */}
              {cyclesLoading && <Shimmer height={17} width={190} radius={999} />}
              {!cyclesLoading && (['Completed', 'In Progress', 'Not Started'] as CycleStatus[]).map(s => {
                const t = CYCLE_TONES[s];
                const n = cycleMonths.filter(c => c.status === s).length;
                if (!n) return null;
                return (
                  <span
                    key={s}
                    className="onb-pill"
                    style={{ background: t.bg, color: t.fg, fontSize: 10.5 }}
                    title={`${n} ${s.toLowerCase()}`}
                  >
                    <span className="d" style={{ background: t.dot }} />
                    {s} · {n}
                  </span>
                );
              })}
            </div>
            <div className="d-flex align-items-center gap-2">
              <span className="text-muted text-uppercase fw-semibold" style={{ fontSize: 10.5, letterSpacing: '0.06em' }}>Year</span>
              <div style={{ minWidth: 104 }}>
                {/* Also frozen during a run: selectYear() re-points cycleKey at
                    a month in the chosen year, so it is another way to move the
                    selection out from under an in-flight request. */}
                <MasterSelect
                  value={String(selectedYear)}
                  onChange={(v) => { if (!busy) selectYear(Number(v)); }}
                  options={yearOptions}
                  placeholder="Year"
                  disabled={busy}
                />
              </div>
              {/* Icon only — the arrow says which way it goes, and the tooltip
                  says it in words for anyone who needs them. */}
              <Tooltip label={cycleCollapsed ? 'Expand cycle history' : 'Collapse cycle history'}>
                <button
                  type="button"
                  onClick={() => setCycleCollapsed(v => !v)}
                  aria-label={cycleCollapsed ? 'Expand cycle history' : 'Collapse cycle history'}
                  aria-expanded={!cycleCollapsed}
                  className="btn btn-sm d-inline-flex align-items-center justify-content-center"
                  style={{
                    background: 'transparent',
                    color: '#5a3fd1',
                    border: 'none',
                    width: 28,
                    height: 28,
                    padding: 0,
                    fontSize: 18,
                  }}
                >
                  <i className={cycleCollapsed ? 'ri-arrow-down-s-line' : 'ri-arrow-up-s-line'} />
                </button>
              </Tooltip>
            </div>
          </div>

          {!cycleCollapsed && (
            <div className="d-flex align-items-stretch gap-2">
              <button
                type="button"
                onClick={() => scrollCycle('prev')}
                className="d-flex align-items-center justify-content-center flex-shrink-0"
                style={{
                  width: 32,
                  borderRadius: 10,
                  border: '1px solid var(--vz-border-color)',
                  background: 'var(--vz-card-bg)',
                  color: 'var(--vz-body-color)',
                  cursor: 'pointer',
                }}
              >
                <i className="ri-arrow-left-s-line" />
              </button>
              <div
                ref={cycleStripRef}
                className="d-flex gap-2 flex-grow-1"
                style={{
                  overflowX: 'auto',
                  scrollBehavior: 'smooth',
                  paddingBottom: 4,
                }}
              >
                {cyclesLoading && Array.from({ length: 7 }).map((_, i) => (
                  /* Placeholder chips at the real chip's size, so the strip does
                     not jump when the statuses land. Without them the page drew
                     twelve "NOT STARTED" months and then rewrote every one. */
                  <div
                    key={`cyc-skel-${i}`}
                    className="flex-shrink-0 d-flex flex-column gap-2"
                    style={{ minWidth: 138, padding: '10px 12px', borderRadius: 12, border: '1px solid var(--vz-border-color)' }}
                    aria-hidden="true"
                  >
                    <Shimmer height={13} width="62%" radius={5} />
                    <Shimmer height={9} width="88%" radius={5} />
                    <Shimmer height={16} width={82} radius={999} />
                  </div>
                ))}
                {!cyclesLoading && cycleMonths.map(m => {
                  const on = m.key === cycleKey;
                  // A future month is frozen outright — not selectable, greyed,
                  // and labelled LOCKED. A month held up by an earlier open
                  // cycle stays selectable (HR must be able to look at it) but
                  // says what is blocking it; the Run button is disabled.
                  const frozen = !!m.is_future;
                  /* A run in flight freezes the whole strip too — same reason
                     the cycle dropdown is disabled: the in-flight request is for
                     the CURRENTLY selected month, and letting the selection move
                     under it lands the result on the wrong cycle. The selected
                     chip stays legible so it is still clear which month is
                     running. */
                  const heldByRun = busy && !on;
                  const locked = frozen || heldByRun;
                  const t = frozen
                    ? { bg: '#eef2f6', fg: '#878a99', dot: '#b6bcc8' }
                    : CYCLE_TONES[m.status];
                  const title = frozen
                    ? `${m.label} hasn't started yet — future cycles are locked.`
                    : heldByRun
                      ? `${cycle.label} payroll is running — wait for it to finish before switching cycle.`
                      : m.blocked_by
                        ? `Complete the ${m.blocked_by} payroll first — cycles run in order.`
                        : undefined;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => { if (!locked) setCycleKey(m.key); }}
                      disabled={locked}
                      title={title}
                      aria-disabled={locked}
                      className={`text-start flex-shrink-0 pay-cycle-chip${on ? ' is-selected' : ''}`}
                      style={{
                        minWidth: 138,
                        padding: '10px 12px',
                        borderRadius: 12,
                        cursor: locked ? 'not-allowed' : 'pointer',
                        opacity: frozen ? 0.55 : (heldByRun ? 0.5 : 1),
                        transition: 'all .15s ease',
                      }}
                    >
                      <div className="fw-bold pay-cycle-chip-label d-flex align-items-center gap-1" style={{ fontSize: 12.5 }}>
                        {m.label}
                        {(frozen || m.blocked_by) && (
                          <i className="ri-lock-2-line" style={{ fontSize: 12, color: '#878a99' }} />
                        )}
                      </div>
                      <div className="text-muted" style={{ fontSize: 10, letterSpacing: '0.04em' }}>{m.range}</div>
                      <span
                        className="onb-pill mt-2"
                        style={{
                          background: t.bg,
                          color: t.fg,
                          fontSize: 9.5,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                        }}
                      >
                        <span className="d" style={{ background: t.dot }} />
                        {frozen ? 'Locked' : m.status}
                      </span>
                      {!frozen && m.blocked_by && (
                        <div className="text-muted mt-1" style={{ fontSize: 9, letterSpacing: '0.02em' }}>
                          after {m.blocked_by}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => scrollCycle('next')}
                className="d-flex align-items-center justify-content-center flex-shrink-0"
                style={{
                  width: 32,
                  borderRadius: 10,
                  border: '1px solid var(--vz-border-color)',
                  background: 'var(--vz-card-bg)',
                  color: 'var(--vz-body-color)',
                  cursor: 'pointer',
                }}
              >
                <i className="ri-arrow-right-s-line" />
              </button>
            </div>
          )}
        </CardBody>
      </Card>

      {/* g-1, not g-3 — the KPI tiles sit ~4px apart, matching the Recruitment
          page's .rec-page-kpis row. The gap is set on the row itself rather
          than in CSS, same as the Employees and Onboarding hubs.

          rec-page-kpis is what makes these the PAGE-level tiles the rest of
          HRMS uses — 14px radius, 11px padding, an 82px floor, a 24px value
          and a 38px icon tile. The bare .rec-kpi-card is the compact variant
          Attendance puts inside its detail pane, which is a size smaller. */}
      <Row className="g-1 mb-3 align-items-stretch rec-page-kpis">
        {KPI_CARDS.map(k => {
          let displayValue: React.ReactNode;
          if (k.mode === 'currency') {
            displayValue = fmtINRShort(counts.totalPayroll);
          } else if (k.mode === 'fraction') {
            displayValue = (
              <>
                <span style={{ fontWeight: 800 }}><AnimatedNumber value={counts.readyProcessed} /></span>
                <span style={{ fontSize: 22, fontWeight: 800 }}> / {counts.totalEmployees}</span>
              </>
            );
          } else {
            const n = (counts as any)[k.key] ?? 0;
            displayValue = <AnimatedNumber value={n} />;
          }

          return (
            <Col key={k.key} xl={3} md={6} sm={6} xs={6}>
              {/* The shared KPI card, the same one Attendance and the employee
                  pages use, rather than a hand-rolled copy of it. These cards
                  were built inline and had drifted a size up on every part —
                  26px value against 22, an 11px label against 10.5, a 44px
                  icon tile against 36 with a 20px glyph against 16 — which is
                  what read as "larger and heavier than the rest of HRMS".
                  Only the per-card colours stay local; the type, the metrics
                  and the layout now come from one place. */}
              <div className="rec-kpi-card">
                <span className="rec-kpi-strip" style={{ background: k.strip }} />
                <div className="rec-kpi-text">
                  <span className="rec-kpi-label">{k.label}</span>
                  <span className="rec-kpi-num">
                    {loading ? <Shimmer height={22} width={90} radius={6} /> : displayValue}
                  </span>
                </div>
                {/* Solid accent behind a white glyph, as Attendance has it.
                    The pale tint these used needed a dark-mode override of its
                    own (.pay-page .onb-kpi-icon) or it showed as a bright
                    block on a dark card; a solid accent reads on both themes
                    and needs no second rule. */}
                <span className="rec-kpi-icon" style={{ background: k.strip }}>
                  <i className={k.icon} />
                </span>
              </div>
            </Col>
          );
        })}
      </Row>
        </div>

      {/* The active tab's own KPI cards, above the rail rather than under
          it: two card rows split by the tab strip read as two separate
          summaries when they are one. */}
      {tab === 'biometric' && (
      <Row className="g-1 mb-3 align-items-stretch rec-page-kpis">
        {[
          { key: 'syncedEmployees',   label: 'Synced Employees',    n: counts.syncedEmployees,   strip: '#10b981', icon: 'ri-user-follow-line' },
          { key: 'missingPunchCases', label: 'Missing Punch Cases', n: counts.missingPunchCases, strip: '#f06548', icon: 'ri-error-warning-line' },
          { key: 'paidLeaveCases',    label: 'Paid Leave Cases',    n: counts.paidLeaveCases,    strip: '#3b82f6', icon: 'ri-calendar-check-line' },
          { key: 'unpaidLeaveCases',  label: 'Unpaid Leave Cases',  n: counts.unpaidLeaveCases,  strip: '#f59e0b', icon: 'ri-calendar-close-line' },
        ].map(t => (
          <Col key={t.key} xl={true} md={4} sm={6} xs={6}>
            {/* The hero KPI card, not a tile of its own. */}
            <div className="rec-kpi-card">
              <span className="rec-kpi-strip" style={{ background: t.strip }} />
              <div className="rec-kpi-text">
                <span className="rec-kpi-label">{t.label}</span>
                <span className="rec-kpi-num">
                  {loading ? <Shimmer height={22} width={60} radius={6} /> : t.n}
                </span>
              </div>
              <span className="rec-kpi-icon" style={{ background: t.strip }}>
                <i className={t.icon} />
              </span>
            </div>
          </Col>
        ))}
      </Row>
      )}
      {tab === 'report' && (
      <Row className="g-1 mb-3 align-items-stretch rec-page-kpis">
        {[
          { key: 'totalGross',  label: 'Total Gross',    n: counts.totalGross,  strip: '#10b981', icon: 'ri-money-rupee-circle-line' },
          { key: 'totalNetPay', label: 'Total Net Pay',  n: counts.totalNetPay, strip: '#3b82f6', icon: 'ri-wallet-3-line' },
          { key: 'totalPf',     label: 'Total PF',       n: counts.totalPf,     strip: '#7c5cfc', icon: 'ri-safe-2-line' },
          { key: 'totalTds',    label: 'Total TDS',      n: counts.totalTds,    strip: '#f59e0b', icon: 'ri-percent-line' },
          { key: 'totalLop',    label: 'Total LOP Ded.', n: counts.totalLop,    strip: '#f06548', icon: 'ri-indeterminate-circle-line' },
        ].map(t => (
          <Col key={t.key} xl={true} md={4} sm={6} xs={6}>
            <div className="rec-kpi-card">
              <span className="rec-kpi-strip" style={{ background: t.strip }} />
              <div className="rec-kpi-text">
                <span className="rec-kpi-label">{t.label}</span>
                {/* 19px against the count cards' 22 — a full ₹ figure
                    is far wider and wraps at the larger size. */}
                <span className="rec-kpi-num" style={{ fontSize: 19 }}>
                  {loading ? <Shimmer height={19} width={80} radius={6} /> : `₹${fmtINR(t.n)}`}
                </span>
              </div>
              <span className="rec-kpi-icon" style={{ background: t.strip }}>
                <i className={t.icon} />
              </span>
            </div>
          </Col>
        ))}
      </Row>
      )}

        {/* Flex remainder. The tables carry `fitToViewport`, which measures
            from their own top down to the footer — inside this box that is
            exactly the space left under the tab rail, so the card fills it and
            the rows scroll within their own body. */}
        <div className="pay-tablearea">

      {/* Shared list tables (components/ui/DataTable) — search, the
          Department / Status pickers, sortable headers and the rows-per-page
          pager all come from the component; one instance per tab. The old
          wrapping Card is gone: DataTable brings its own card chrome. */}
      {/* Joined after this run was generated: named here, but kept out of every
          payroll tab until payroll is re-run for the cycle. (#30) */}
      {/* Cream paper with dark-amber ink — the one panel on this page that
          stayed light when the app went dark (bug #38). The colours moved to
          .pay-joiners-note in recruitment.css so the dark theme can restate
          them; an inline style cannot be overridden by a theme rule. */}
      {tab === 'processing' && pendingJoiners.length > 0 && (
        <div className="d-flex align-items-start gap-2 mb-3 pay-joiners-note">
          <i className="ri-user-add-line" style={{ fontSize: 15, marginTop: 1 }} />
          <span>
            {pendingJoiners.length === 1 ? '1 employee is' : `${pendingJoiners.length} employees are`} now eligible for this payroll but {pendingJoiners.length === 1 ? 'was' : 'were'} not in it when it was generated — re-run payroll to pay {pendingJoiners.length === 1 ? 'them' : 'them'}:{' '}
            <span style={{ fontWeight: 700 }}>
              {(showAllJoiners ? pendingJoiners : pendingJoiners.slice(0, 5))
                .map(p => `${p.empId} ${p.name}`).join(', ')}
            </span>
            {/* A toggle, not a link: every name is already in `pendingJoiners`
                — the notice was only ever showing the first five. It used to
                be the bare text "+N more", with nothing to click. (#48) */}
            {pendingJoiners.length > 5 && (
              <button
                type="button"
                className="pay-joiners-more"
                aria-expanded={showAllJoiners}
                onClick={() => setShowAllJoiners(v => !v)}
              >
                {showAllJoiners ? 'show less' : `+${pendingJoiners.length - 5} more`}
              </button>
            )}
          </span>
        </div>
      )}

      {tab === 'processing' && (
            <DataTable<PayrollRow>
              data={filtered}
              columns={processingColumns}
              tabs={payrollTabs}
              activeTab={tab}
              onTabChange={k => setTab(k as typeof tab)}
              className="pay-tbl-run"
              /* Percentage, not the default 56px. Every other column here is a
                 percentage of the table, so a pixel-width serial column made
                 the budget "100% + 56px" — impossible to satisfy, so the
                 browser shrank the percentage columns by however much 56px
                 happened to be at that viewport (3.7% at the 1500px minimum,
                 2.9% at 1900px). Column edges therefore moved as the window
                 resized and never matched the other tabs. With the serial
                 inside the 100% the proportions hold at any width. */
              serial={{ header: 'Sr. No.', width: '4%' }}
              accent="violet"
              /* Fills the viewport instead of collapsing to row count — each of
                 these tables is the only one on its tab, so it owns the space
                 left under whatever the tab renders above it. */
              fitToViewport
              /* Floor the auto-fit at 10 rows.
                 The fit sizes the card to the viewport space left BELOW it, and
                 on this page ~490px is already spent above the table: the page
                 header, the Cycle History strip, the four KPI cards, the tab bar
                 and the toolbar. What remains hits the 240px floor inside
                 DataTable, which has room for one row and so clamps to the
                 default minimum of 2 — a 219-row payroll rendered two at a time,
                 with no way to scroll to the rest.
                 minAutoRows is the prop DataTable documents for precisely this
                 ("pages with a tall header above the table can raise this so the
                 table never collapses to 2 rows on a big screen"). Set per table
                 HERE rather than changing the shared default, which 23 other
                 pages depend on. */
              autoFitRows
              minAutoRows={10}
              minWidth={1500}
              loading={loading}
              searchValue={q}
              onSearchChange={setQ}
              searchPlaceholder="Search name, ID, department…"
              toolbarActions={payrollToolbarActions}
              toolbarFilters={
                <MasterFilterButton
                  title="Filter Payroll"
                  /* No icon override: ri-money-rupee-circle-line is not in this
                     project's Remix build (no rupee glyph is), so the class
                     resolved to nothing and the header badge rendered empty.
                     The default is the filter glyph, which is what the other
                     filter panels show. (#187) */
                  facets={payrollFacets}
                  value={facets}
                  onApply={next => setFacets({
                    department: (next.department as string[]) ?? [],
                    status:     (next.status as string[]) ?? [],
                  })}
                />
              }
              emptyMessage={
                <>
                  <i className="ri-search-eye-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                  No payroll records match your filters
                </>
              }
            />
          )}

          {tab === 'biometric' && (
            <>
              {/* Back on its own line: the table header is the tab rail now,
                  so there is no title block to carry this. */}
              <div className="pay-banner d-flex align-items-center gap-2 mb-3" style={{ padding: '10px 14px', borderRadius: 10, fontSize: 12.5, fontWeight: 600 }}>
                <i className="ri-information-line" style={{ fontSize: 15 }} />
                Read-only · Source data from Attendance · {cycle.label} · {periodMeta?.working_days || 26} working days
              </div>

              <DataTable<PayrollRow>
                data={filtered}
                columns={biometricColumns}
                tabs={payrollTabs}
                activeTab={tab}
                onTabChange={k => setTab(k as typeof tab)}
                /* Percentage, matching the other three tabs — the 56px default
                   would put a pixel column into a percentage budget, which is
                   the layout drift fixed in #66. */
                serial={{ header: 'Sr. No.', width: '4%' }}
                accent="violet"
                className="pay-tbl-att"
                fitToViewport
                autoFitRows
                minAutoRows={10}
                /* +130px for the Weekly Off column, so the row still has its
                   real width to scroll to instead of compacting. (CBC #7) */
                minWidth={1230}
                loading={loading}
                searchValue={q}
                onSearchChange={setQ}
                searchPlaceholder="Search name, ID, department…"
                toolbarActions={payrollToolbarActions}
                toolbarFilters={
  <MasterFilterButton
    title="Filter Payroll"
    icon="ri-fingerprint-line"
    facets={payrollFacets}
    value={facets}
    onApply={next => setFacets({
      department: (next.department as string[]) ?? [],
      status:     (next.status as string[]) ?? [],
    })}
  />
}
                emptyMessage={
                  <>
                    <i className="ri-search-eye-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                    No biometric records match your filters
                  </>
                }
              />
            </>
          )}

          {tab === 'report' && (
            <>
              <DataTable<PayrollRow>
                data={filtered}
                columns={reportColumns}
                tabs={payrollTabs}
                activeTab={tab}
                onTabChange={k => setTab(k as typeof tab)}
                accent="violet"
                /* Same 4% percentage the Processing tab uses, so the two
                   tables' serial columns line up and the width budget stays
                   at exactly 100% (see the note on Processing's serial). */
                serial={{ header: 'Sr. No.', width: '4%' }}
                className="pay-tbl-report"
                fitToViewport
                autoFitRows
                minAutoRows={10}
                minWidth={1900}
                loading={loading}
                searchValue={q}
                onSearchChange={setQ}
                searchPlaceholder="Search name, ID, department…"
                toolbarActions={payrollToolbarActions}
                toolbarFilters={
  <MasterFilterButton
    title="Filter Payroll"
    icon="ri-file-chart-line"
    facets={payrollFacets}
    value={facets}
    onApply={next => setFacets({
      department: (next.department as string[]) ?? [],
      status:     (next.status as string[]) ?? [],
    })}
  />
}
                emptyMessage={
                  <>
                    <i className="ri-search-eye-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                    No salary records match your filters
                  </>
                }
              />
            </>
          )}

          {tab === 'salary' && (
            <>
              <div className="pay-banner d-flex align-items-center gap-2 mb-3" style={{ padding: '10px 14px', borderRadius: 10, fontSize: 12.5, fontWeight: 600 }}>
                <i className="ri-information-line" style={{ fontSize: 15 }} />
                Set each employee's salary here. Employees without a structure (or annual salary) show ₹0 and are held during payroll.
              </div>
              {/* Roster, not `filtered` — Salary Setup lists every employee in
                  the branch regardless of the payroll filters, so this table
                  gets its own client-side search from the component. */}
              <DataTable<SalaryEmployeeLite>
                data={roster}
                columns={rosterColumns}
                tabs={payrollTabs}
                activeTab={tab}
                onTabChange={k => setTab(k as typeof tab)}
                /* Percentage, matching Processing and Salary Report — the
                   56px default would put a pixel column into a percentage
                   budget, which is the drift fixed in #66. */
                serial={{ header: 'Sr. No.', width: '4%' }}
                className="pay-tbl-roster"
                accent="violet"
                fitToViewport
                autoFitRows
                minAutoRows={10}
                /* Floor raised 1100 → 1200 so the Action column's 12% still
                   clears the Set Salary pill on a narrow window; below that the
                   wrapper scrolls horizontally instead of crushing the button. */
                minWidth={1200}
                loading={rosterLoading}
                searchPlaceholder="Search employee, ID, department…"
                emptyMessage={
                  <>
                    <i className="ri-team-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                    No employees found for this branch
                  </>
                }
              />
            </>
          )}

        </div>
      </div>

      <PayrollExecutionHistoryModal
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
      />
      <PaymentDisbursementModal
        open={paymentOpen}
        onClose={() => { setPaymentOpen(false); loadCycles(); }}
        runId={paymentRunId}
        cycleLabel={cycle.label}
        onPaid={() => { reloadCycle(); loadCycles(); }}
      />

      <SalaryStructureModal
        open={!!salaryEmp}
        employee={salaryEmp}
        onClose={() => setSalaryEmp(null)}
        onSaved={loadRoster}
      />

      {/* Read-only companion to the Revise modal. No onSaved — it writes
          nothing, so the roster never needs reloading after it closes. */}
      <SalaryHistoryModal
        open={!!historyEmp}
        employee={historyEmp}
        onClose={() => setHistoryEmp(null)}
      />

      <PayrollRunModal
        open={runOpen}
        onClose={() => setRunOpen(false)}
        onProceedToPay={proceedToPay}
        /* The REAL re-run. (#160) The modal used to decide success from the
           boxes the operator ticked; it now regenerates the cycle on the
           server, waits for the roster to reload, and is handed back whatever
           issues the fresh data produced. `runIssues` is derived from `rows`,
           so reading it after the awaits above gives the post-run list. */
        onReRun={async () => {
          await runPayroll();
          return runIssuesRef.current;
        }}
        proceeding={proceeding}
        cycleLabel={cycle.label}
        totalEmployees={counts.totalEmployees}
        totalPayrollLabel={fmtINRShort(counts.totalPayroll)}
        blockedAmountLabel={fmtINRShort(blockedAmount)}
        atRiskAmountLabel={fmtINRShort(atRiskAmount)}
        issues={runIssues}
        sandwichItems={sandwichItems}
        onWaiveSandwich={waiveSandwich}
        sandwichBusyIds={sandwichBusyIds}
        excludedItems={excluded}
        onAction={handleIssueAction}
        onExportPayslips={downloadAllPayslips}
        exporting={downloading === 'zip'}
        /* Every figure the modal shows comes from this page's `rows`, so while
           the cycle is being fetched it would otherwise render a confident
           screen of zeros with its actions live. */
        loading={loading}
      />

      {paySlipRow && (() => {
        const r = paySlipRow;
        /* Until the real components arrive, show the ONE figure that is
           already known to be true — the row's gross — as a single line.
           (#85)
           It used to render an invented 50 / 25 / 25 split of that gross:

               basic = earnings * 0.50, hra = earnings * 0.25, …

           none of which was the employee's actual structure (the app's own
           seed is 50/30/20, and a real structure can be anything). The slip
           opened on those figures and then visibly rewrote itself when the
           breakup loaded, so the first thing the reader saw was wrong.
           A single truthful line simply gains detail instead: the total never
           moves, and no number on screen is ever a guess. */
        const earnings: PayslipLine[] = payslipBreakup?.earnings?.length
          ? payslipBreakup.earnings
          : [{ label: 'Gross Earnings', amount: r.earnings }];
        const deductions: PayslipLine[] = payslipBreakup?.deductions?.length
          ? payslipBreakup.deductions
          : [
              { label: 'Professional Tax',     amount: r.pt },
              { label: 'Provident Fund (12%)', amount: r.pfEmp },
              ...(r.esi         > 0 ? [{ label: 'ESI',                amount: r.esi }]         : []),
              { label: 'Income Tax (TDS)',     amount: r.tds },
              ...(r.lopDeducted > 0 ? [{ label: 'Loss of Pay',        amount: r.lopDeducted }] : []),
              ...(r.advanceRec  > 0 ? [{ label: 'Advance Recovery',   amount: r.advanceRec }]  : []),
            ];
        const [mAbbr, yStr] = cycle.label.split(' ');
        const monthFull = ({
          Jan:'January', Feb:'February', Mar:'March', Apr:'April', May:'May', Jun:'June',
          Jul:'July', Aug:'August', Sep:'September', Oct:'October', Nov:'November', Dec:'December',
        } as Record<string,string>)[mAbbr] || mAbbr;
        return (
          <PayslipViewerModal
            open={true}
            onClose={closePayslip}
            employee={{
              name: r.name,
              empId: r.empId,
              designation: r.designation,
              department: r.department,
            }}
            defaultMonth={monthFull}
            defaultYear={yStr}
            earnings={earnings}
            deductions={deductions}
            notices={payslipNotices}
            payBasis={payslipBasis}
            salaryVersion={payslipVersion.version}
            salaryVersionFrom={payslipVersion.from}
            salaryVersions={payslipVersion.all}
            /* Per-employee only. The old chain fell back to the cycle's
               company-wide figure and then to a hardcoded 26, either of which
               puts a number next to Paid Days that was never computed on the
               same basis. #114 */
            workingDays={payslipDays?.workingDays ?? r.workingDays}
            daysPresent={payslipDays?.present ?? r.present}
            lossOfPay={payslipDays?.lopDays ?? r.lop_days ?? 0}
            paidDays={payslipDays?.paidDays ?? r.attendance ?? 0}
            weekOffDays={payslipDays?.weekOffDays ?? 0}
            lateLopDays={payslipDays?.lateLopDays}
            perDayRate={payslipDays?.perDayRate}
            perDaySalary={payslipDays?.perDaySalary}
            overtimeApplicable={!!payslipOt?.applicable}
            overtimeHours={payslipOt?.hours ?? 0}
            overtimeDetectedHours={payslipOt?.detectedHours ?? 0}
            overtimePricedHours={payslipOt?.pricedHours}
            overtimeAmount={payslipOt?.amount ?? 0}
            overtimeMultiplier={payslipOt?.multiplier}
            overtimeHourly={payslipOt?.hourly}
            overtimeRate={payslipOt?.rate}
            overtimeRateName={payslipOt?.rateName}
            isFinal={payslipFinal}
            loading={payslipLoading}
            onSelectRecent={selectRecent}
            recentMonths={payslipRecent}
            payslipId={activePayslipId ?? r.payslip_id}
            companyName={payslipCompany?.name || undefined}
            companyMeta={payslipCompany?.meta || undefined}
            companyInitials={payslipCompany?.initials || undefined}
            hrEmail={payslipCompany?.hrEmail || undefined}
          />
        );
      })()}
    </>
  );
}
