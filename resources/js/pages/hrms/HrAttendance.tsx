import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardBody, Col, Row, Input, Popover, PopoverBody } from 'reactstrap';
import { MasterFormStyles, MasterDatePicker } from '../master/masterFormKit';
import { useToast } from '../../contexts/ToastContext';
import { Turtle } from 'lucide-react';
import api, { recallPage, rememberPage, pageEpoch } from '../../api';
import RegularizationModal, { type RegPrefillPunch } from './RegularizationModal';
import type { ApiRegularization } from './regularizationApi';
import WorklistPager from '../../components/ui/WorklistPager';
import { Shimmer, ShimmerTable } from '../../components/ui/Shimmer';
import BusyOverlay from '../../components/ui/BusyOverlay';
import '../../../css/recruitment.css';
import SearchClear from '../../components/ui/SearchClear';

const TODAY_ISO = new Date().toISOString().slice(0, 10);

/* How often today's view re-checks the server for punches that landed while it
   was open — a biometric push, or a colleague clocking in. 45s is under the
   eSSL default push cycle, so a punch shows up within about a minute without
   the roster fetch becoming chatty. */
const LIVE_POLL_MS = 45000;
const MONTHS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const WEEK_LABELS  = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

const parseISO  = (iso: string) => { const [y,m,d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const toISO     = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const addDays   = (iso: string, n: number) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return toISO(d); };
const fmtLong   = (iso: string) => { const d = parseISO(iso); return `${WEEK_LABELS[d.getDay()]}, ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`; };
/** "2026-08-20" -> "20 Aug 2026" — the exit date on a roster badge (#91). */
const fmtShort  = (iso: string) => { const d = parseISO(iso); return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`; };
const monthKey  = (iso: string) => `${iso.slice(0,7)}`;
const monthOf   = (iso: string) => MONTHS_SHORT[parseISO(iso).getMonth()];
const yearOf    = (iso: string) => parseISO(iso).getFullYear();

type DayStatus =
  | 'Present'
  | 'Late'
  | 'Half Day'
  | 'Missing In'
  | 'Missing Out'
  | 'Weekly Off'
  | 'Holiday'
  | 'On Duty'
  | 'Work From Home'
  | 'Absent'
  | 'Leave'
  | 'Paid Leave'
  | 'Unpaid Leave'
  | 'Corrected'
  /* Selected date falls before the employee's joining date — the day is out of
     scope for them, NOT an absence (CBC #74). */
  | 'Not Joined'
  /* Mirror image: the selected date falls after the employee's last working
     day. Out of scope, not an absence — a person who has left must not sit in
     the Absent column for every day since (#91). Only ever seen while the
     roster is showing exited staff for audit. */
  | 'Exited'
  /* Past the last working day, but Exit Management has not closed the case
     yet. Deliberately NOT 'Exited': the two screens have to agree, and the
     one that owns the decision still says the exit is in progress. (#13) */
  | 'Exit in Progress';

type CorrStatus = 'Pending' | 'Approved' | 'Rejected';

interface AttendanceEmployee {
  id: number;
  empCode: string;
  name: string;
  initials: string;
  accent: string;
  department: string;
  designation: string;
  managerName: string;
  /** 'YYYY-MM-DD' — nothing before this is an attendance day (CBC #74). */
  dateOfJoining?: string | null;
  shift: string;
  shiftStart: string;
  shiftEnd: string;
  weeklyOff: string;
  attendanceNumber: string;
  status: DayStatus;
  firstIn?: string;
  lastOut?: string | null;
  workedMinutes: number;
  workedSeconds?: number;
  workedCompletedSeconds?: number;
  openInAt?: string | null;
  autoCutoffAt?: string | null;
  /** Employee master → Leave & Attendance → "Overtime Applicable" = Yes. */
  overtimeApplicable?: boolean;
  /** ISO instant this day's shift ends — where overtime starts counting. */
  shiftEndAt?: string | null;
  /** Overtime credited for the day (provisional while still clocked in). */
  overtimeSeconds?: number;
  expectedMinutes: number;
  lateByMinutes: number;
  /** Server's grace window; the client no longer decides this for itself (#22). */
  lateGraceMinutes?: number;
  punches: PunchEvent[];
  correction?: CorrectionRequest;
  presentDays: number;
  lateMarks: number;
  missingPunch: number;
  logs: AttendanceLog[];
  /* { "YYYY-MM-DD": "Holiday name" }, running a year past today so the
     calendar can mark holidays that have not arrived yet (#93). `logs` stops
     at today by design — attendance for a day that has not happened is not a
     fact — but a holiday is declared in advance, which is the whole point of
     announcing one. */
  holidays?: Record<string, string>;
  /* { "YYYY-MM-DD": true } — weekly-off days resolved by WeekOff on the
     server, over the same window as `holidays`. The label in `weeklyOff` is
     for display only; it is not parsed here any more (#94). */
  weeklyOffDates?: Record<string, boolean>;
  /* Last working day, or null for current staff. Bounds the calendar the way
     dateOfJoining does at the other end, and badges the roster row (#91). */
  exitedOn?: string | null;
  /** Last working day while an exit is still IN PROGRESS. Same date as
   *  exitedOn would carry, but the person has not left yet — they are serving
   *  notice and must not be badged as exited (#13). */
  noticeUntil?: string | null;
  /** Far end of the employment window whatever the exit's stage — what the
   *  calendar bounds itself by, distinct from having left (#13). */
  employedUntil?: string | null;
}

interface PunchEvent {
  time: string;
  type: 'in' | 'out' | 'missing';
  source: 'BIOMETRIC' | 'MANUAL' | 'WEB' | 'MOBILE';
  label?: string;
  worked?: string;
  breakAfter?: string;
  note?: string;
  lat?: number | null;
  lng?: number | null;
  place?: string | null;
}

interface CorrectionRequest {
  id: string;
  date: string;
  type: string;
  requestedIn?: string;
  requestedOut?: string;
  reason: string;
  status: CorrStatus;
  raisedAt: string;
  managerActionAt?: string;
  hrActionAt?: string;
}

interface AttendanceLog {
  iso?: string;
  date: string;
  weekday: string;
  status: DayStatus;
  holidayName?: string | null;
  shift: string;
  /* The window THIS day was worked under. Absent on rows from before the
     server sent it, so the employee's current shift stays the fallback. (#35) */
  shiftStart?: string | null;
  shiftEnd?: string | null;
  firstIn: string;
  lastOut: string;
  worked: string;
  deviation: string;
  exception?: string;
  /* Approved leave covering this day. `leavePortion` is 'full' for a whole-day
     leave and 'first_half' / 'second_half' for a half-day one — a half-day
     leave still has the employee working the other half, so the row stays a
     working row and shows the leave as a pill instead of blanking the day. */
  leaveKind?: 'Paid' | 'Unpaid' | null;
  leavePortion?: 'full' | 'first_half' | 'second_half' | null;
  /* `open` = an in-punch with no matching out (still clocked in, or a forgotten
     check-out). The out time is unknown, so the popover prints MISSING for it. */
  workSegments?: Array<{ start: number; end: number; open?: boolean }>;
  effectiveMinutes?: number;
  grossMinutes?: number;
  expectedMinutes?: number;
  lateMinutes?: number;
}

const STATUS_TONE: Record<DayStatus, { fg: string; bg: string; dot: string; label: string }> = {
  'Present':         { fg: '#15803d', bg: '#dcfce7', dot: '#22c55e', label: 'Present' },
  'Late':            { fg: '#92400e', bg: '#fef3c7', dot: '#f59e0b', label: 'Late' },
  'Half Day':        { fg: '#92400e', bg: '#fef3c7', dot: '#f59e0b', label: 'Half Day' },
  'Missing In':      { fg: '#b91c1c', bg: '#fee2e2', dot: '#ef4444', label: 'Missing In' },
  'Missing Out':     { fg: '#b91c1c', bg: '#fee2e2', dot: '#ef4444', label: 'Missing Out' },
  'Weekly Off':      { fg: '#3b82f6', bg: '#dbeafe', dot: '#60a5fa', label: 'Weekly Off' },
  'Holiday':         { fg: '#3b82f6', bg: '#dbeafe', dot: '#60a5fa', label: 'Holiday' },
  'On Duty':         { fg: '#0d9488', bg: '#ccfbf1', dot: '#14b8a6', label: 'On Duty' },
  'Work From Home':  { fg: '#0d9488', bg: '#ccfbf1', dot: '#14b8a6', label: 'WFH' },
  'Absent':          { fg: '#b91c1c', bg: '#fee2e2', dot: '#ef4444', label: 'Absent' },
  'Leave':           { fg: '#5b3fd1', bg: '#ede9fe', dot: '#7c5cfc', label: 'Leave' },
  'Paid Leave':      { fg: '#0a716a', bg: '#d3f0ee', dot: '#0ab39c', label: 'Paid Leave' },
  'Unpaid Leave':    { fg: '#a4661c', bg: '#fde8c4', dot: '#f59e0b', label: 'Unpaid Leave' },
  'Corrected':       { fg: '#5b3fd1', bg: '#ede9fe', dot: '#7c5cfc', label: 'Corrected' },
  // Neutral slate on purpose — it must not read as a good or a bad day.
  'Not Joined':      { fg: '#475569', bg: '#f1f5f9', dot: '#94a3b8', label: 'Not Joined' },
  'Exited':          { fg: '#475569', bg: '#f1f5f9', dot: '#94a3b8', label: 'Exited' },
  // Amber, not slate: an open exit case is an OUTSTANDING item for HR, so it
  // must not wear the same settled grey as someone who has actually gone.
  'Exit in Progress':{ fg: '#a4661c', bg: '#fde8c4', dot: '#f59e0b', label: 'Exit in Progress' },
};

const ACCENTS = ['#7c5cfc', '#0ab39c', '#f7b84b', '#f06548', '#0ea5e9', '#e83e8c', '#0c63b0', '#22c55e', '#a855f7'];
const accent = (i: number) => ACCENTS[i % ACCENTS.length];
const fmtMinutes = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
// Human-readable late duration for the Logs table: "37 min" under an hour,
// "1h 05m" once it crosses the hour mark.
const fmtLateDuration = (m: number) => m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`;
// Break Taken = idle time inside the work window (gross − effective).
const fmtDurHm = (m: number) => m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`;
/* Hours in the same shape the server formats `worked` in ("7h 05m", em dash at
   zero). Effective and Gross sit side by side and get compared, so they must be
   written identically — fmtDurHm above switches to "45 min" under the hour,
   which would make one column change units and not the other. */
const fmtWorkHm = (m: number) => m > 0
  ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
  : '—';
/* Grace window (minutes after shift start) before an arrival counts as late.
   The server sends its own figure as `lateGraceMinutes` and that is what every
   reading here uses; this is only the fallback for a payload that predates it.
   The number itself lives in Attendance::LATE_GRACE_MINUTES — one policy, read
   by the roster, the log, the payslip and the captions below (#22). */
const LATE_GRACE_MINUTES = 0;

/* Leave portion labels. A half-day leave is shown on an otherwise normal
   working row (the employee worked the other half), so the label has to say
   WHICH half rather than the row reading "Full day Paid Leave". */
const LEAVE_PORTION_LABEL: Record<string, string> = {
  full: 'Full day', first_half: 'First half', second_half: 'Second half',
};
const LEAVE_PORTION_PILL: Record<string, string> = {
  first_half: '1ST HALF', second_half: '2ND HALF',
};
const isHalfLeave = (l: AttendanceLog) => l.leavePortion === 'first_half' || l.leavePortion === 'second_half';
const leaveToneOf = (l: AttendanceLog) => STATUS_TONE[l.leaveKind === 'Unpaid' ? 'Unpaid Leave' : 'Paid Leave'];

/* ── Calendar month summary tiles ──────────────────────────────────────────
   A day carries ONE status, but the KPI totals aren't mutually exclusive:
   turning up late is still turning up, so a Late day counts under BOTH Present
   and Late. Same for a half day, a forgotten punch (Missing In/Out) and a
   corrected day — the employee attended, and only the exception tile should
   single them out. `Leave` aggregates Paid + Unpaid, which previously read 0
   even with leave days on the calendar because the raw statuses are stored as
   "Paid Leave" / "Unpaid Leave". WFH and On Duty stay out of Present: they get
   their own tiles and aren't office attendance. */
const CAL_PRESENT_LIKE: DayStatus[] = ['Present', 'Late', 'Half Day', 'Missing In', 'Missing Out', 'Corrected'];
const CAL_LEAVE_LIKE:   DayStatus[] = ['Leave', 'Paid Leave', 'Unpaid Leave'];
const CAL_KPIS: { key: DayStatus; label: string; icon: string }[] = [
  { key: 'Present',        label: 'Present',     icon: 'ri-checkbox-circle-line' },
  { key: 'Late',           label: 'Late',        icon: 'ri-time-line' },
  { key: 'Half Day',       label: 'Half Day',    icon: 'ri-contrast-2-line' },
  { key: 'Work From Home', label: 'WFH',         icon: 'ri-home-office-line' },
  { key: 'On Duty',        label: 'On Duty',     icon: 'ri-briefcase-line' },
  { key: 'Leave',          label: 'Leave',       icon: 'ri-calendar-check-line' },
  { key: 'Absent',         label: 'Absent',      icon: 'ri-close-circle-line' },
  { key: 'Weekly Off',     label: 'Weekly Off',  icon: 'ri-calendar-2-line' },
  { key: 'Missing Out',    label: 'Missing Out', icon: 'ri-error-warning-line' },
  { key: 'Holiday',        label: 'Holiday',     icon: 'ri-flag-2-line' },
];
export type AttLeavePortion = 'full' | 'first_half' | 'second_half';

/* Month totals for the KPI tiles, from the calendar's own cells.
   A half-day leave is the case a plain per-status tally gets wrong: the day's
   status is whatever was WORKED (Present / Late), so it never lands on a Leave
   status at all — Leave under-counted and Half Day sat permanently at 0.
     · Present    — every day actually attended (see CAL_PRESENT_LIKE).
     · Leave      — leave DAYS: a full day is 1, each half-day leave is 0.5.
     · Half Day   — half-day leaves, plus any day whose own status is Half Day.
   Future days and days outside the month are excluded, as before. */
const calTotals = (cells: { inMonth: boolean; future: boolean; status: DayStatus | null; leavePortion?: AttLeavePortion; lateMinutes?: number }[]): Record<string, number> => {
  const raw: Record<string, number> = {};
  let halfLeave = 0;
  let fullLeave = 0;
  let lateDays = 0;
  for (const c of cells) {
    if (!c.inMonth || !c.status || c.future) continue;
    raw[c.status] = (raw[c.status] || 0) + 1;
    // A late arrival counts even when the day's main status is something else (e.g. Missing Out) — same rule as the calendar's Late pill.
    if (c.status === 'Late' || (c.lateMinutes ?? 0) > LATE_GRACE_MINUTES) lateDays += 1;
    if (c.leavePortion === 'first_half' || c.leavePortion === 'second_half') halfLeave += 1;
    else if (CAL_LEAVE_LIKE.includes(c.status)) fullLeave += 1;
  }
  return {
    ...raw,
    Present:    CAL_PRESENT_LIKE.reduce((n, s) => n + (raw[s] || 0), 0),
    Leave:      fullLeave + halfLeave * 0.5,
    'Half Day': (raw['Half Day'] || 0) + halfLeave,
    Late:       lateDays,
  };
};
/** 5 → "5", 4.5 → "4.5" — half-day leaves make the Leave total fractional. */
const calNum = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** "18:30" → "06:30 PM". Plain string (renderTime returns a ReactNode). */
const fmt12h = (hhmm?: string | null): string => {
  const m = /^(\d{1,2}):(\d{2})/.exec((hhmm || '').trim());
  if (!m) return '';
  const h = Number(m[1]);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${m[2]} ${ampm}`;
};

const renderTime = (t?: string | null, hour24 = false): ReactNode => {
  if (!t) return '—';
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  const mm = m[2];
  if (hour24) return `${String(h).padStart(2,'0')}:${mm}`;
  const ampm = h >= 12 ? ' PM' : ' AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return <>{`${String(h12).padStart(2,'0')}:${mm}`}<span className="att-tile-am">{ampm}</span></>;
};

/* The detail-panel skeletons.
 *
 * Used by BOTH the first page load and every employee switch. They were
 * duplicated before — the switch dropped a plain block where the first load
 * drew a structured skeleton, so the same wait looked like two different
 * states of the app. One definition each, referenced twice. */
function EmployeeBarShimmer() {
  return (
    <div className="d-flex align-items-center gap-3 mb-3">
      <Shimmer width={48} height={48} radius={999} />
      <div className="flex-grow-1 d-flex flex-column gap-2">
        <Shimmer height={16} width={200} />
        <Shimmer height={12} width={320} />
      </div>
    </div>
  );
}

/* Three tiles, laid out on the same grid as the real KPI row it stands in for
   — the first-load skeleton used to draw four on a four-up grid, so the page
   visibly reflowed the moment the data arrived. */
function KpiRowShimmer() {
  return (
    <Row className="g-2 mb-3 align-items-stretch row-cols-xl-3 row-cols-md-3 row-cols-2">
      {Array.from({ length: 3 }).map((_, i) => (
        <Col key={i}><Shimmer height={84} radius={12} /></Col>
      ))}
    </Row>
  );
}

function DetailPanesShimmer() {
  return (
    <Row className="g-2">
      <Col xl={7} lg={12}><Shimmer height={230} radius={14} /></Col>
      <Col xl={5} lg={12}><Shimmer height={230} radius={14} /></Col>
    </Row>
  );
}

/* The right-hand detail panel: identity bar, month KPIs, today's record and
   the punch timeline. Lifted out of the page body so it can be handed EITHER
   the selected employee or, mid-switch, the one being replaced — the blurred
   panel under the spinner is this same markup, not a second rendition of it. */
function EmployeeDetailPanel({
  employee, viewDate, isPast, hour24,
}: {
  employee: AttendanceEmployee;
  viewDate: string;
  isPast: boolean;
  hour24: boolean;
}) {
  return (
    <>
      <div className="att-emp-bar">
        <span className="att-emp-bar-avatar" style={{ background: employee.accent }}>{employee.initials.slice(0, 2).toUpperCase()}</span>
        <div className="att-emp-bar-info">
          <div className="att-emp-bar-name">{employee.name}</div>
          <div className="att-emp-bar-meta">
            {employee.empCode} · {employee.designation} · {employee.department}
          </div>
        </div>
        <div className="att-emp-bar-chips">
          <span className="att-chip">
            <i className="ri-time-line" />
            {employee.shift}
            {employee.shiftStart && employee.shiftEnd && (
              <span className="att-chip-sub">{fmt12h(employee.shiftStart)} – {fmt12h(employee.shiftEnd)}</span>
            )}
          </span>
          <span className="att-chip"><i className="ri-calendar-2-line" />Off: {employee.weeklyOff}</span>
          <span className="att-chip"><i className="ri-fingerprint-line" />{employee.attendanceNumber}</span>
          <span className="att-chip"><i className="ri-user-star-line" />Mgr: {employee.managerName}</span>
        </div>
      </div>

      <Row className="g-2 mb-3 align-items-stretch row-cols-xl-3 row-cols-md-3 row-cols-2 rec-page-kpis">
        {([
          { key: 'pres', label: 'Present Days',   value: employee.presentDays,  icon: 'ri-checkbox-circle-line', gradient: 'linear-gradient(135deg,#0ab39c,#22c8a9)', deep: '#0ab39c' },
          { key: 'late', label: 'Late Marks',     value: employee.lateMarks,    icon: 'ri-time-line',            gradient: 'linear-gradient(135deg,#f7b84b,#fbcc77)', deep: '#92400e' },
          { key: 'miss', label: 'Missing Punches',value: employee.missingPunch, icon: 'ri-error-warning-line',   gradient: 'linear-gradient(135deg,#f06548,#f47c5d)', deep: '#b91c1c' },
        ] as const).map(k => (
          <Col key={k.key}>
            <div className="rec-kpi-card">
              <span className="rec-kpi-strip" style={{ background: k.gradient }} />
              <div className="rec-kpi-text">
                <span className="rec-kpi-label">{k.label}</span>
                <span className="rec-kpi-num">{k.value}</span>
              </div>
              <span className="rec-kpi-icon" style={{ background: k.gradient }}>
                <i className={k.icon} />
              </span>
            </div>
          </Col>
        ))}
      </Row>

      {/* The last row takes whatever height is left in the column, so the
          detail side ends level with the roster beside it instead of stopping
          short of it. */}
      <Row className="g-2 align-items-stretch att-detail-fill">
        <Col xl={7} lg={12}>
          <TodayRecordCard employee={employee} viewDate={viewDate} isPast={isPast} hour24={hour24} />
        </Col>
        <Col xl={5} lg={12}>
          <PunchTimelineCard employee={employee} />
        </Col>
      </Row>
    </>
  );
}

function LogsShimmer() {
  return (
    <>
      <Shimmer height={48} radius={12} style={{ marginBottom: 12 }} />
      <ShimmerTable rows={6} cols={6} />
    </>
  );
}

/* Hovering "Attendance" in the menu starts the page's opening request (today's
   roster with the first employee's record), so it is on its way, or back,
   before the click lands. The page takes that request over when it mounts
   instead of sending its own. Same hand-off as My Team's prefetch: good for
   ten seconds, and only for the login and branch it was made under. */
const ATT_HANDOFF_MS = 10 * 1000;
const attCtx = () => {
  try {
    const uid = JSON.parse(localStorage.getItem('cbc_user') || 'null')?.id ?? '';
    return JSON.stringify([localStorage.getItem('cbc_token') || '', localStorage.getItem(`cbc_selected_branch_id_${uid}`) || '']);
  } catch { return ''; }
};
let attWarm: { ctx: string; ts: number; date: string; req: Promise<any> | null } | null = null;

export function prefetchAttendance(): void {
  if (!localStorage.getItem('cbc_token')) return;
  const ctx = attCtx();
  if (attWarm && attWarm.ctx === ctx && Date.now() - attWarm.ts < ATT_HANDOFF_MS) return;
  const req = api.get('/attendance/daily-view', { params: { date: TODAY_ISO, with_detail: 'first' } });
  req.catch(() => {});
  attWarm = { ctx, ts: Date.now(), date: TODAY_ISO, req };
}

/** The warmed request, once, if it is for this date, login and branch and still fresh. */
function takeWarmAttendance(date: string): Promise<any> | null {
  const w = attWarm;
  if (!w || !w.req || w.date !== date || w.ctx !== attCtx() || Date.now() - w.ts > ATT_HANDOFF_MS) return null;
  const req = w.req;
  w.req = null;
  return req;
}

export default function HrAttendance() {  const navigate = useNavigate();
  const [employees, setEmployees] = useState<AttendanceEmployee[]>([]);
  const [employeesLoading, setEmployeesLoading] = useState<boolean>(true);
  /* "Never loaded" vs "loading again" — the first roster fetch draws the
     full-page skeleton, every later one blurs what is already on screen. */
  const [rosterLoaded, setRosterLoaded] = useState<boolean>(false);
  const [employeesError, setEmployeesError] = useState<string | null>(null);
  // The selected employee's own record — punches + 90-day log. Fetched apart
  // from the roster so opening this screen no longer pays for the full history
  // of every employee in the branch when only one of them is ever on screen.
  const [detail, setDetail] = useState<AttendanceEmployee | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [filter, setFilter]       = useState<'all' | 'on_time' | 'late' | 'missing' | 'absent' | 'wfh' | 'leave'>('all');
  const [search, setSearch]       = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [logTab, setLogTab]       = useState<'log' | 'calendar'>('log');
  const [regOpen, setRegOpen]     = useState(false);
  const [regDate, setRegDate]     = useState<string>('');
  const [regPunches, setRegPunches] = useState<RegPrefillPunch[] | null>(null);
  const [attVersion, setAttVersion] = useState(0);
  const [regVersion, setRegVersion] = useState(0);
  const hour24 = false;

  const [viewDate, setViewDate]   = useState<string>(TODAY_ISO);
  const [calMonth, setCalMonth]   = useState<string>(monthKey(TODAY_ISO));
  const isToday = viewDate === TODAY_ISO;
  const isPast  = viewDate < TODAY_ISO;

  useEffect(() => {
    const wantedMonth = monthKey(viewDate);
    setCalMonth((prev) => (prev === wantedMonth ? prev : wantedMonth));
  }, [viewDate]);

  /* The roster behind the left-hand list and the status tabs.
     `silent` skips the loading flags: a background poll must not blur the list
     the user is reading, and a failed poll must not replace a good roster with
     an error. */
  /* Audit view — pull exited employees into the roster so their history is
     reachable from Attendance (#91).

     Off by default and deliberately so: the sheet is about who is working, and
     a leaver belongs there only when someone is looking for them. With it on
     the server labels their post-exit days 'Exited' rather than Absent, so
     they stay out of the Absent chip while they are on screen. */
  const [includeExited, setIncludeExited] = useState(false);

  const rosterReqRef = useRef(0);
  /* The page opens with the first employee selected. Until someone is selected
     the roster request asks for that first employee's record as well
     (?with_detail=first), so opening the page is one trip instead of two in a
     row. `prefilledDetailRef` names the record that arrived that way, so the
     detail loader below does not fetch it a second time. */
  const selectedIdRef = useRef<number | null>(null);
  const prefilledDetailRef = useRef<string | null>(null);
  const loadRoster = useCallback((silent = false) => {
    const token = ++rosterReqRef.current;
    const wantFirstDetail = !silent && selectedIdRef.current == null;
    /* Page memory (api.ts): the same day's roster answered under a minute ago
       is painted at once on an ordinary load; the request still refreshes it.
       A background poll neither shows nor waits for it. */
    const memKey = 'att:roster:' + JSON.stringify([viewDate, includeExited, wantFirstDetail]);
    const seen = silent ? undefined : recallPage<any>(memKey);
    const sentAt = pageEpoch();
    /* Paint one roster reply. `fromMemory`: a remembered one, shown while the
       fresh one is on its way; the fresh one then replaces it, the first
       employee's record included when it was asked for with the roster and
       that employee is still the one selected. */
    function applyRoster(data: any, fromMemory: boolean, withFirst: boolean) {
        /* { roster, detail } when the first record rode along; a bare array
           otherwise (and from a server that does not know the parameter). */
        const bundled = !Array.isArray(data) && Array.isArray(data?.roster);
        const rows: AttendanceEmployee[] = bundled ? data.roster : (Array.isArray(data) ? data : []);
        const firstDetail: AttendanceEmployee | undefined = bundled && Array.isArray(data.detail) ? data.detail[0] : undefined;
        const firstIsSelected = !fromMemory && withFirst && firstDetail != null
          && selectedIdRef.current === firstDetail.id && rows[0]?.id === firstDetail.id;
        if (firstDetail && ((selectedIdRef.current == null && rows[0]?.id === firstDetail.id) || firstIsSelected)) {
          if (selectedIdRef.current == null) prefilledDetailRef.current = `${firstDetail.id}|${viewDate}|${includeExited ? 1 : 0}`;
          setDetail({
            ...firstDetail,
            punches: Array.isArray(firstDetail.punches) ? firstDetail.punches : [],
            logs:    Array.isArray(firstDetail.logs)    ? firstDetail.logs    : [],
          });
        }
        const hydrated = rows.map((e, i) => ({
          ...e,
          accent: e.accent || accent(i),
          punches: Array.isArray(e.punches) ? e.punches : [],
          logs:    Array.isArray(e.logs)    ? e.logs    : [],
        }));
        /* Trust the server's `correction` (#92).
         *
         * This used to carry the previous render's value forward, because the
         * pill was set optimistically on filing and the roster payload had no
         * field to replace it with. That made it one-way: once shown it could
         * never be withdrawn, so "Correction Pending" stayed on the card long
         * after the request had been approved — until a full page reload
         * dropped the in-memory state.
         *
         * dailyView now returns `correction`, null unless a request for the
         * selected date is still Pending, so each refresh re-reads the truth
         * and an approval clears the pill on the next poll. The optimistic set
         * after filing still works — it just no longer outlives the answer. */
        setEmployees(hydrated);
        setSelectedId((prev) => {
          if (prev != null && hydrated.some((e) => e.id === prev)) return prev;
          return hydrated[0]?.id ?? null;
        });
    }
    if (seen) {
      applyRoster(seen, true, wantFirstDetail);
      setEmployeesError(null);
      setEmployeesLoading(false);
      setRosterLoaded(true);
    } else if (!silent) {
      setEmployeesLoading(true);
      setEmployeesError(null);
    }
    const fetchRoster = () => api.get('/attendance/daily-view', { params: { date: viewDate, ...(includeExited ? { include_exited: 1 } : {}), ...(wantFirstDetail ? { with_detail: 'first' } : {}) } });
    // Opening the page: use the request the menu hover started, if there is
    // one for exactly this view; if that one failed, ask again as usual.
    const warm = wantFirstDetail && !includeExited ? takeWarmAttendance(viewDate) : null;
    return (warm ? warm.catch(fetchRoster) : fetchRoster())
      .then((res) => {
        if (res?.data != null) rememberPage(memKey, res.data, sentAt);
        if (token !== rosterReqRef.current) return;
        applyRoster(res.data, false, wantFirstDetail);
        if (seen) setEmployeesError(null);
      })
      .catch((err) => {
        if (token !== rosterReqRef.current || silent) return;
        setEmployeesError(err?.response?.data?.message || 'Failed to load attendance for this date.');
        setEmployees([]);
      })
      .finally(() => {
        if (token !== rosterReqRef.current) return;
        if (!silent) setEmployeesLoading(false);
        setRosterLoaded(true);
      });

  }, [viewDate, includeExited]);

  useEffect(() => { loadRoster(); }, [loadRoster, attVersion]);

  /* One employee's full record. Re-runs when the user picks a different name,
     moves to another date, or an approved regularization rewrites the day
     (attVersion). The roster call above deliberately returns none of this. */
  const detailReqRef = useRef(0);
  const loadDetail = useCallback((silent = false) => {
    selectedIdRef.current = selectedId;
    if (selectedId == null) { setDetail(null); return Promise.resolve(); }
    // This exact record just arrived with the roster: nothing to fetch.
    if (!silent && prefilledDetailRef.current === `${selectedId}|${viewDate}|${includeExited ? 1 : 0}`) {
      prefilledDetailRef.current = null;
      return Promise.resolve();
    }
    prefilledDetailRef.current = null;
    const token = ++detailReqRef.current;
    // Page memory (api.ts): this record as read under a minute ago, shown while it is read again.
    const detailMemKey = 'att:detail:' + JSON.stringify([selectedId, viewDate, includeExited]);
    const seenDetail = silent ? undefined : recallPage<any>(detailMemKey);
    const detailSentAt = pageEpoch();
    if (seenDetail !== undefined) {
      setDetail(seenDetail);
      setDetailLoading(false);
    } else if (!silent) setDetailLoading(true);
    /* The flag rides along on the detail read as well: without it the selected
       leaver is filtered out of the very query meant to load their record, and
       clicking their name would empty the panel (#91). */
    return api.get('/attendance/daily-view', { params: { date: viewDate, employee_id: selectedId, ...(includeExited ? { include_exited: 1 } : {}) } })
      .then((res) => {
        if (token !== detailReqRef.current) return;
        const row: AttendanceEmployee | undefined = Array.isArray(res.data) ? res.data[0] : undefined;
        const hydrated = row
          ? {
              ...row,
              punches: Array.isArray(row.punches) ? row.punches : [],
              logs:    Array.isArray(row.logs)    ? row.logs    : [],
            }
          : null;
        if (hydrated) rememberPage(detailMemKey, hydrated, detailSentAt);
        setDetail(hydrated);

        /* Keep the LIST row in step with the panel.
         *
         * The two are separate fetches, and only this one re-runs when an
         * employee is selected — so a punch that arrived from the biometric
         * device after the page loaded showed up in the panel while the row on
         * the left still read "Absent", and the tab counts with it. The detail
         * payload is the same shape as a roster row, so the day's summary is
         * already here; copy it across rather than refetch 219 employees. */
        if (hydrated) {
          setEmployees(prev => prev.map(e => (e.id === hydrated.id
            ? {
                ...e,
                status:                 hydrated.status,
                firstIn:                hydrated.firstIn,
                lastOut:                hydrated.lastOut,
                workedMinutes:          hydrated.workedMinutes,
                workedSeconds:          hydrated.workedSeconds,
                workedCompletedSeconds: hydrated.workedCompletedSeconds,
                openInAt:               hydrated.openInAt,
                overtimeSeconds:        hydrated.overtimeSeconds,
              }
            : e)));
        }
      })
      .catch(() => { if (token === detailReqRef.current && !silent) setDetail(null); })
      .finally(() => { if (token === detailReqRef.current && !silent) setDetailLoading(false); });
  }, [selectedId, viewDate, includeExited]);

  /* One employee's full record. Re-runs when the user picks a different name,
     moves to another date, or an approved regularization rewrites the day
     (attVersion). The roster call above deliberately returns none of this. */
  useEffect(() => { loadDetail(); }, [loadDetail, attVersion]);

  /* Punches arrive on their own — from the biometric terminal pushing to
     /iclock, or from someone clocking in elsewhere in the app — so today's view
     goes stale while it sits open. Poll quietly for TODAY only: any other date
     is settled history and nothing will change under the user. Skipped while
     the tab is hidden, so a screen left open overnight isn't fetching 219
     employees a minute for nobody. */
  useEffect(() => {
    if (viewDate !== TODAY_ISO) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      loadRoster(true);
      loadDetail(true);
    }, LIVE_POLL_MS);
    return () => window.clearInterval(id);
  }, [viewDate, loadRoster, loadDetail]);

  const counts = useMemo(() => ({
    all:     employees.length,
    on_time: employees.filter(e => e.status === 'Present').length,
    late:    employees.filter(e => e.status === 'Late' || e.status === 'Half Day').length,
    missing: employees.filter(e => e.status === 'Missing In' || e.status === 'Missing Out').length,
    absent:  employees.filter(e => e.status === 'Absent').length,
    wfh:     employees.filter(e => e.status === 'Work From Home' || e.status === 'On Duty').length,
    leave:   employees.filter(e => e.status === 'Leave').length,
  }), [employees]);

  const filteredEmployees = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return employees.filter(e => {
      if (filter === 'on_time' && e.status !== 'Present') return false;
      if (filter === 'late'    && e.status !== 'Late' && e.status !== 'Half Day') return false;
      if (filter === 'missing' && e.status !== 'Missing In' && e.status !== 'Missing Out') return false;
      if (filter === 'absent'  && e.status !== 'Absent') return false;
      if (filter === 'wfh'     && e.status !== 'Work From Home' && e.status !== 'On Duty') return false;
      if (filter === 'leave'   && e.status !== 'Leave') return false;
      if (!needle) return true;
      return [e.name, e.empCode, e.department, e.designation, e.attendanceNumber].some(v => (v || '').toLowerCase().includes(needle));
    });
  }, [employees, filter, search]);

  const listEntry = useMemo(
    () => employees.find(e => e.id === selectedId) || employees[0],
    [employees, selectedId]
  );

  /* While the detail request is in flight `detail` still holds the PREVIOUS
     employee, so readiness is an id match — not merely "not loading". Without
     that check, clicking a second name paints the first one's punches under
     the second one's header for as long as the request takes. */
  const detailReady = !!listEntry && !!detail && detail.id === listEntry.id;

  /* Merged so every panel keeps taking one employee object. `accent` stays
     client-side — it is assigned by list index and the server payload carries
     an empty one that would otherwise clobber it.
     `correction` is taken from the LIST entry because that is the roster the
     pill is drawn from; both sides now carry the server's value (#92), so this
     is a choice of source rather than the client overriding the server. */
  const selected = useMemo(() => {
    if (!listEntry || !detail || detail.id !== listEntry.id) return listEntry;
    return { ...listEntry, ...detail, accent: listEntry.accent, correction: listEntry.correction };
  }, [listEntry, detail]);
  /* What the right-hand side actually draws.
     Switching employee used to tear the whole panel down to skeletons, which
     made a 300ms refresh look like a page rebuild. Instead the panel that is
     already laid out stays put — blurred, inert, under a spinner — until the
     new record lands. `lastShownRef` is what makes that possible: it holds the
     last fully-loaded employee, because `selected` degrades to the roster row
     (no punches, no logs) the moment the ids stop matching. */
  const lastShownRef = useRef<AttendanceEmployee | null>(null);
  if (detailReady) lastShownRef.current = selected;
  /* Falling back to `selected` (the roster row) matters on the FIRST load:
     the roster has already told us who is selected, their name, code and
     department, so there is a real panel to blur and the screen never shows a
     second stage of skeletons after the list has painted. On a later switch
     the previous employee is the better stand-in — its cards are populated, so
     the layout underneath the blur doesn't collapse and re-expand. */
  const shown = detailReady ? selected : (lastShownRef.current ?? selected);
  /* Blur only over a panel that is standing in for another one. The first ever
     load has nothing to blur, so it keeps the skeletons. */
  /* True for BOTH kinds of replacement: a different employee (ids stop
     matching) and a different date for the same employee (ids still match, but
     the punches on screen belong to the day being navigated away from). */
  const detailBusy = detailLoading;
  /* The roster is re-fetched by the same date change, so the left list is
     standing in for its next self too. */
  const rosterBusy = employeesLoading && rosterLoaded;
  const switchingLabel = listEntry && !detailReady
    ? `Loading ${listEntry.name}…`
    : 'Loading…';

  const onRegularizationSubmitted = (row: ApiRegularization) => {
    const firstPunch = (row.punches ?? [])[0];
    const newReq: CorrectionRequest = {
      id: `REG-${row.id}`,
      date: row.regularization_date,
      type: row.type || (row.mode === 'exempt' ? 'On Duty (OD)' : 'Forgot to Punch'),
      requestedIn: firstPunch?.in ?? undefined,
      requestedOut: firstPunch?.out ?? undefined,
      reason: row.reason || '',
      status: 'Pending',
      raisedAt: new Date().toLocaleString(),
    };
    if (selected) {
      setEmployees(prev => prev.map(e => e.id === selected.id ? { ...e, correction: newReq } : e));
    }
    setRegOpen(false);
    setRegVersion(v => v + 1);
    /* No attVersion bump. That counter means "an APPROVED regularization
       rewrote the day" — see the roster/detail effects. FILING one changes no
       punch; it creates a Pending request, which the optimistic merge above
       already puts on the card and regVersion puts in the list. The bump was
       reloading daily-view for every employee — 184 KB — to refresh one pill
       whose value we were holding. The panel still refreshes, silently,
       because it renders the pending state; and today's roster is polled
       quietly anyway, so nothing can sit stale. (QA #33) */
    void loadDetail(true);
  };
  /* The detail request finished without producing a record for this employee.
     Kept distinct from "still loading": a stale panel under a spinner is a
     promise that data is coming, and it must not stand in for a request that
     already failed — that would spin forever over someone else's punches. */
  const detailError = (
    <div style={{ minHeight: 160, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--vz-secondary-color)', fontSize: 13 }}>
      <i className="ri-error-warning-line" style={{ color: '#f06548' }} />
      <span>Could not load these records.</span>
    </div>
  );

  const openRegularizeFor = (iso: string) => {
    const log = selected?.logs?.find(l => l.iso === iso);
    // Rebuild prefill punches from the row's work segments (decimal hours →
    // "HH:MM"). An open segment contributes only its in-punch, so a forgotten
    // check-out opens with the out box empty and ready to fill.
    const hhmm = (h: number) => {
      let hr = Math.floor(h);
      let mi = Math.round((h - hr) * 60);
      if (mi === 60) { hr += 1; mi = 0; }
      return `${String(hr).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
    };
    const punches = (log?.workSegments ?? []).flatMap(s => ([
      { time: hhmm(s.start), type: 'in' as const },
      ...(s.open ? [] : [{ time: hhmm(s.end), type: 'out' as const }]),
    ]));
    setRegDate(iso);
    setRegPunches(punches);
    setRegOpen(true);
  };

  /* Only the FIRST roster load takes the whole page down to skeletons. The
     same effect re-runs on every date change and after every approval, and it
     used to blank the entire screen — header, roster and all — for a refresh
     of data the user was already looking at. Later refreshes keep the page and
     blur the parts that are actually being replaced. */
  if (employeesLoading && !rosterLoaded) {
    return (
      <>
        <MasterFormStyles />
        <Row>
            <div
              style={{
                padding: '18px',
                marginBottom: '24px',
              }}
            >
              <div className="d-flex align-items-center justify-content-between gap-3 mb-3 flex-wrap">
                <div className="d-flex align-items-center gap-3">
                  <Shimmer width={44} height={44} radius={12} />
                  <div className="d-flex flex-column gap-2">
                    <Shimmer width={150} height={18} />
                    <Shimmer width={280} height={12} />
                  </div>
                </div>
                <Shimmer width={230} height={40} radius={10} />
              </div>

              <Row className="g-2 align-items-stretch">
                <Col xl={3} lg={4} md={5} xs={12}>
                  <div className="d-flex flex-column gap-2">
                    <div className="d-flex gap-2 flex-wrap">
                      {Array.from({ length: 5 }).map((_, i) => <Shimmer key={i} width={56} height={30} radius={8} />)}
                    </div>
                    <Shimmer height={38} radius={10} />
                    {Array.from({ length: 7 }).map((_, i) => (
                      <div key={i} className="d-flex align-items-center gap-2" style={{ padding: '8px 4px' }}>
                        <Shimmer width={40} height={40} radius={999} />
                        <div className="flex-grow-1 d-flex flex-column gap-2">
                          <Shimmer height={13} width="70%" />
                          <Shimmer height={11} width="45%" />
                        </div>
                        <Shimmer width={64} height={22} radius={999} />
                      </div>
                    ))}
                  </div>
                </Col>

                <Col xl={9} lg={8} md={7} xs={12}>
                  <EmployeeBarShimmer />
                  <KpiRowShimmer />
                  <DetailPanesShimmer />
                </Col>
              </Row>

              <div className="mt-3">
                <LogsShimmer />
              </div>
            </div>
        </Row>
      </>
    );
  }

  if (!selected) {
    return (
      <>
        <MasterFormStyles />
        <Row>
          <Col xs={12}>
            <Card>
              <CardBody>
                <div style={{ minHeight: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 12, color: 'var(--vz-secondary-color)' }}>
                  {employeesError ? (
                    <>
                      <i className="ri-error-warning-line" style={{ fontSize: 28, color: '#f06548' }} />
                      <span style={{ fontSize: 13 }}>{employeesError}</span>
                    </>
                  ) : (
                    <>
                      <i className="ri-team-line" style={{ fontSize: 28 }} />
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--vz-body-color)' }}>No employees tracked for attendance</div>
                      <div style={{ fontSize: 12 }}>Add employees with Attendance Tracking enabled to see their punches here.</div>
                    </>
                  )}
                </div>
              </CardBody>
            </Card>
          </Col>
        </Row>
      </>
    );
  }

  return (
    <>
      <MasterFormStyles />
      <Row>
        <Col xs={12}>
          
            <div className="frm-cstrip hr-cstrip hr-cstrip--teal mb-3">
              <span className="frm-cstrip-accent" />
              <div className="frm-cstrip-left">
                <div className="frm-cstrip-icon"><i className="ri-time-line" /></div>
                <div className="min-w-0">
                  <div className="d-flex align-items-center gap-2 flex-wrap">
                    <span className="frm-cstrip-title">Attendance</span>
                    {isPast && <span className="att-head-readonly"><i className="ri-eye-line" />Read-only · past day</span>}
                  </div>
                  <div className="frm-cstrip-sub">
                    Track punches, exceptions and regularizations · pick any past day to review
                  </div>
                </div>
              </div>
              <div className="d-flex align-items-center gap-2 flex-wrap flex-shrink-0">
                {/* Reads the same pending count the queue shows, so the
                    number on the button and the number on the page cannot
                    disagree — it is the one fact a reviewer needs before
                    deciding whether to go there at all. */}
                <button
                  type="button"
                  className="cand-pill-btn cand-pill-btn--primary flex-shrink-0"
                  onClick={() => navigate('/hr/regularization-requests')}
                  title="Approve or reject attendance correction requests"
                >
                  <i className="ri-file-edit-line" />Regularization Requests
                </button>
                <div className="att-date-nav">
                  <button type="button" className="att-date-nav-btn" onClick={() => setViewDate(addDays(viewDate, -1))} aria-label="Previous day">
                    <i className="ri-arrow-left-s-line" />
                  </button>
                  <div className="att-date-nav-pick">
                    {/* Cap at today — attendance can't exist for a future date,
                        so future days must not be selectable (bug #17). The
                        Next-day button is already disabled at today. */}
                    <MasterDatePicker value={viewDate} onChange={v => setViewDate(v || TODAY_ISO)} maxDate={TODAY_ISO} placeholder="Pick date" />
                  </div>
                  <button type="button" className="att-date-nav-btn" onClick={() => setViewDate(addDays(viewDate, 1))} aria-label="Next day" disabled={isToday}>
                    <i className="ri-arrow-right-s-line" />
                  </button>
                  {!isToday && (
                    <button type="button" className="att-date-nav-today" onClick={() => setViewDate(TODAY_ISO)}>
                      Today
                    </button>
                  )}
                </div>
              </div>
            </div>

            <Row className="g-2 align-items-stretch">
              <Col xl={3} lg={4} md={5} xs={12} className="att-emplist-col">
                <div className="att-emplist">
                  <div className="att-emplist-tabs">
                    {[
                      { k: 'all'     as const, l: 'All',      c: counts.all },
                      { k: 'on_time' as const, l: 'On Time',  c: counts.on_time },
                      { k: 'late'    as const, l: 'Late',     c: counts.late },
                      { k: 'absent'  as const, l: 'Absent',   c: counts.absent },
                      { k: 'leave'   as const, l: 'Leave',    c: counts.leave },
                    ].map(t => (
                      <button key={t.k} type="button" className={`att-emplist-tab ${filter === t.k ? 'is-active' : ''}`} onClick={() => setFilter(t.k)}>
                        {t.l} <span className="att-emplist-tab-count">{t.c}</span>
                      </button>
                    ))}
                  </div>

                  <div className="att-emplist-search">
                    <div className="rec-req-search search-box">
                      <Input autoComplete="off" type="text" className="form-control form-control-sm" placeholder="Search name, EMP-ID, biometric…" value={search} onChange={e => setSearch(e.target.value)} />
                      <SearchClear show={search} onClear={() => { setSearch(''); }} />
                      <i className="ri-search-line search-icon" />
                    </div>
                  </div>

                  <div className="att-emplist-meta">
                    <span>{filteredEmployees.length} of {employees.length} employees</span>
                    {/* The only route from Attendance to a leaver's history
                        (#91). Sits with the count rather than among the status
                        tabs: those filter the roster, this changes who is IN
                        it. */}
                    <label className="att-emplist-exited" title="Show employees who have left, so their attendance history can be audited">
                      <input
                        type="checkbox"
                        checked={includeExited}
                        onChange={e => setIncludeExited(e.target.checked)}
                      />
                      <span>Include exited</span>
                    </label>
                  </div>

                  <BusyOverlay busy={rosterBusy} className="att-emplist-busy">
                  <div className="att-emplist-scroll">
                    {filteredEmployees.map(e => {
                      const tone = STATUS_TONE[e.status];
                      const isSelected = e.id === selectedId;
                      return (
                        <button key={e.id} type="button" onClick={() => setSelectedId(e.id)} className={`att-emp-card ${isSelected ? 'is-selected' : ''}`}>
                          <span className="att-emp-avatar" style={{ background: e.accent }}>{e.initials.slice(0, 2).toUpperCase()}</span>
                          <div className="att-emp-info">
                            <div className="att-emp-name">{e.name}</div>
                            <div className="att-emp-meta">{e.empCode} · {e.department}</div>
                            {/* Say WHEN they left, not just that they did — an
                                auditor's next move is to pick a date, and this
                                is the only place that date is on screen (#91). */}
                            {e.exitedOn && (
                              <span className="att-emp-exit-pill"><i className="ri-logout-box-r-line" />Left {fmtShort(e.exitedOn)}</span>
                            )}
                            {/* Serving notice — still employed, still expected
                                to punch in. Says when they finish rather than
                                claiming they have already gone (#13). */}
                            {!e.exitedOn && e.noticeUntil && (
                              /* "On notice till" only reads correctly while the date
                                 is still ahead. Once it has passed the person has
                                 stopped coming in but the exit case is still open, so
                                 the pill names the last day and says what is
                                 outstanding rather than promising a notice period
                                 that has already ended. (#13) */
                              <span className="att-emp-notice-pill">
                                <i className="ri-time-line" />
                                {e.noticeUntil >= TODAY_ISO
                                  ? `On notice till ${fmtShort(e.noticeUntil)}`
                                  : `Last day ${fmtShort(e.noticeUntil)} · exit in progress`}
                              </span>
                            )}
                            {e.correction?.status === 'Pending' && (
                              <span className="att-emp-corr-pill"><i className="ri-error-warning-line" />Correction Pending</span>
                            )}
                          </div>
                          <div className="att-emp-right">
                            <span className="att-status-pill att-tone-pill" data-status={e.status} style={{ color: tone.fg, background: tone.bg }}>
                              {tone.label}
                            </span>
                            {e.firstIn && <div className="att-emp-time">{renderTime(e.firstIn, hour24)}</div>}
                          </div>
                        </button>
                      );
                    })}
                    {filteredEmployees.length === 0 && (
                      <div className="att-emplist-empty">
                        <i className="ri-search-line" />
                        <span>No employees match.</span>
                      </div>
                    )}
                  </div>
                  </BusyOverlay>
                </div>
              </Col>

              <Col xl={9} lg={8} md={7} xs={12} className="att-detail-col">
                {detailReady || detailLoading ? (
                  /* While loading this holds the OUTGOING employee (or, on the
                     first load, the roster row), blurred behind a spinner, so
                     the panel keeps its shape until the record lands. */
                  <BusyOverlay busy={detailBusy} label={switchingLabel}>
                    <EmployeeDetailPanel employee={shown} viewDate={viewDate} isPast={isPast} hour24={hour24} />
                  </BusyOverlay>
                ) : detailError}
              </Col>
            </Row>

            <div className="mt-2">
              {detailReady || detailLoading ? (
                <BusyOverlay busy={detailBusy} label={switchingLabel}>
                  <LogsRequestsCard
                    employee={shown}
                    tab={logTab} setTab={setLogTab}
                    calMonth={calMonth} setCalMonth={setCalMonth}
                    onPickDate={(iso) => setViewDate(iso)}
                    onRegularize={openRegularizeFor}
                    hour24={hour24}
                  />
                </BusyOverlay>
              ) : detailError}
            </div>

            {/* The approval queue lives at /hr/regularization-requests now.
                Three stacked tables on one screen meant the one thing a
                reviewer comes here to ACT on sat below the two they only
                read, past a full day's timeline. The header carries a
                button to it instead. */}
        </Col>
      </Row>

      {selected && (
        <RegularizationModal
          open={regOpen}
          employeeId={selected.id}
          managerName={selected.managerName}
          dateIso={regDate || viewDate}
          shiftStart={selected.shiftStart}
          shiftEnd={selected.shiftEnd}
          shiftName={selected.shift}
          initialPunches={regPunches ?? selected.punches}
          onClose={() => setRegOpen(false)}
          onSubmitted={onRegularizationSubmitted}
        />
      )}
    </>
  );
}

function TodayRecordCard({
  employee, viewDate, isPast, hour24 = false,
}: {
  employee: AttendanceEmployee;
  viewDate: string;
  isPast: boolean;
  hour24?: boolean;
}) {
  void isPast;
  const effectiveStatus: DayStatus = employee.status;
  const tone = STATUS_TONE[effectiveStatus];

  // Live WORKED total — ticks every second while the employee is still on the
  // clock (an open 'in' with no matching 'out'), mirroring the employee's own
  // Clock-In screen so the same record reads the same in both portals. The
  // open pair is extended only up to a 9 PM auto-checkout (autoCutoffAt): the
  // timer runs to min(now, 9 PM) and then freezes — no phantom hours past 9 PM.
  // Past/closed days have no open punch, so the value is the static server
  // figure (which the model already capped at 9 PM for a missing out-punch).
  const openInMs = !isPast && employee.openInAt ? new Date(employee.openInAt).getTime() : null;
  const cutoffMs = employee.autoCutoffAt ? new Date(employee.autoCutoffAt).getTime() : null;
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (openInMs == null) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [openInMs]);
  // For an open (today) record, build from the COMPLETED-pairs baseline and add
  // the open stretch capped at 9 PM. Otherwise use the full server figure.
  /* The day is OPEN when there is a first-in and no last-out. Same condition
     the LAST OUT tile already uses to print "In Progress", so the two tiles
     can never disagree about whether the day is finished. */
  const dayOpen = !!employee.firstIn && employee.lastOut === null;

  const liveWorkedSecs = (() => {
    if (openInMs == null) {
      return typeof employee.workedSeconds === 'number' ? employee.workedSeconds : employee.workedMinutes * 60;
    }
    const base = typeof employee.workedCompletedSeconds === 'number'
      ? employee.workedCompletedSeconds
      : (typeof employee.workedSeconds === 'number' ? employee.workedSeconds : employee.workedMinutes * 60);
    const boundary = cutoffMs != null ? Math.min(nowMs, cutoffMs) : nowMs;
    return base + Math.max(0, Math.floor((boundary - openInMs) / 1000));
  })();

  /* Live OVERTIME — only for employees the employee master marks overtime-
     applicable. It starts the instant the SHIFT ENDS (arriving late does not
     push it out) and, because these employees get no auto-logout, keeps
     ticking while they stay on the clock. Not punching out before the next
     shift starts (= autoCutoffAt for them) forfeits the whole day's overtime,
     which is why the ticker drops to zero there instead of freezing. Closed /
     past days just show the server figure. */
  const otApplicable = !!employee.overtimeApplicable;
  const shiftEndMs   = employee.shiftEndAt ? new Date(employee.shiftEndAt).getTime() : null;
  const liveOvertimeSecs = (() => {
    if (!otApplicable) return 0;
    if (openInMs == null || shiftEndMs == null) return employee.overtimeSeconds ?? 0;
    if (cutoffMs != null && nowMs >= cutoffMs) return 0;
    return Math.max(0, Math.floor((nowMs - Math.max(shiftEndMs, openInMs)) / 1000));
  })();

  /* The roster, the log and payroll all score lateness against this; the
     caption below has to use the same figure or it contradicts them. (#22) */
  const lateGrace = employee.lateGraceMinutes ?? LATE_GRACE_MINUTES;

  const dateLabel = `${WEEK_LABELS[parseISO(viewDate).getDay()].slice(0,3)}, ${parseISO(viewDate).getDate()}-${monthOf(viewDate)}-${yearOf(viewDate)}`;

  return (
    <Card className="att-today-card mb-0 h-100">
      <CardBody className="p-0">
        <div className="att-today-titlebar">
          <div className="d-flex align-items-center gap-2 min-w-0">
            <span className="att-today-titlebar-icon"><i className="ri-time-line" /></span>
            <div className="att-today-titlebar-text">Updated Record</div>
            <span className="att-today-status-pill att-tone-pill" data-status={effectiveStatus} style={{ color: tone.fg, background: tone.bg }}>
              <span className="att-today-status-dot" style={{ background: tone.dot }} />
              {tone.label}
              {/* #22: this said "· 7m late" beside a roster that had filed the
                  same day under On Time, because it drew the raw difference
                  while everything else applied the grace window. Past the
                  grace it reads late, as it always did; inside it the arrival
                  is named for what it is — the minutes are still shown, since
                  hiding them would be its own kind of wrong. */}
              {!isPast && employee.lateByMinutes > 0 && effectiveStatus !== 'Weekly Off' && effectiveStatus !== 'Holiday' && effectiveStatus !== 'Leave' && effectiveStatus !== 'Absent' && (
                employee.lateByMinutes > lateGrace
                  ? <span className="att-today-status-sub"> · {employee.lateByMinutes}m late</span>
                  : <span className="att-today-status-sub"> · {employee.lateByMinutes}m within {lateGrace}m grace</span>
              )}
            </span>
          </div>
          <span className="att-today-date">{dateLabel}</span>
        </div>

        <div className="att-today-times-2">
          <div className="att-tile">
            <div className="att-tile-label"><i className="ri-login-circle-line" />FIRST IN</div>
            <div className="att-tile-value">{renderTime(employee.firstIn, hour24)}</div>
            {(() => {
              const firstInPunch = employee.punches.find(p => p.type === 'in' && p.lat != null && p.lng != null);
              if (!firstInPunch || firstInPunch.lat == null || firstInPunch.lng == null) return null;
              return (
                <a
                  href={`https://www.google.com/maps?q=${firstInPunch.lat},${firstInPunch.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="att-tile-geo"
                  title={`${firstInPunch.lat.toFixed(5)}, ${firstInPunch.lng.toFixed(5)} — open on map`}
                >
                  <i className="ri-map-pin-2-line" />
                  <span>{firstInPunch.place || `${firstInPunch.lat.toFixed(3)}, ${firstInPunch.lng.toFixed(3)}`}</span>
                </a>
              );
            })()}
          </div>
          <div className="att-tile">
            <div className="att-tile-label"><i className="ri-logout-circle-r-line" />LAST OUT</div>
            <div className="att-tile-value">
              {!employee.firstIn
                ? '—'
                : employee.lastOut === null
                  ? <span className="att-in-progress">In Progress</span>
                  : renderTime(employee.lastOut, hour24)}
            </div>
            {(() => {
              const outPunches = employee.punches.filter(p => p.type === 'out' && p.lat != null && p.lng != null);
              const lastOutPunch = outPunches[outPunches.length - 1];
              if (!lastOutPunch || lastOutPunch.lat == null || lastOutPunch.lng == null) return null;
              return (
                <a
                  href={`https://www.google.com/maps?q=${lastOutPunch.lat},${lastOutPunch.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="att-tile-geo"
                  title={`${lastOutPunch.lat.toFixed(5)}, ${lastOutPunch.lng.toFixed(5)} — open on map`}
                >
                  <i className="ri-map-pin-2-line" />
                  <span>{lastOutPunch.place || `${lastOutPunch.lat.toFixed(3)}, ${lastOutPunch.lng.toFixed(3)}`}</span>
                </a>
              );
            })()}
          </div>
        </div>

        <div className={`att-today-stats${otApplicable ? ' att-today-stats--4' : ''}`}>
          <div className="att-stat">
            <div className="att-stat-num" style={{ color: '#7c5cfc' }}>{employee.punches.filter(p => p.type !== 'missing').length}</div>
            <div className="att-stat-label">PUNCHES</div>
          </div>
          <div className="att-stat">
            {/* No out-punch yet -> no worked total to state.
                The server pads an open day out to its auto-checkout boundary
                (a payroll rule), so this tile used to print a settled-looking
                "14h 50m" next to a LAST OUT of "In Progress" -- hours derived
                from a punch-out that never happened (CBC #81). The figure
                appears once the day is actually closed. */}
            <div className="att-stat-num" style={{ color: dayOpen ? '#f59e0b' : '#0d9488' }}>
              {dayOpen ? <span className="att-in-progress">In Progress</span> : fmtMinutes(Math.floor(liveWorkedSecs / 60))}
            </div>
            <div className="att-stat-label">WORKED</div>
          </div>
          <div className="att-stat">
            <div className="att-stat-num" style={{ color: '#6b7280' }}>{fmtMinutes(employee.expectedMinutes)}</div>
            <div className="att-stat-label">EXPECTED</div>
          </div>
          {otApplicable && (
            <div className="att-stat" title={`Overtime runs from the ${employee.shiftEnd} shift end. It only counts once the employee punches out — before their next shift starts.`}>
              <div className="att-stat-num" style={{ color: '#f59e0b' }}>{fmtMinutes(Math.floor(liveOvertimeSecs / 60))}</div>
              <div className="att-stat-label">OVERTIME</div>
            </div>
          )}
        </div>

      </CardBody>
    </Card>
  );
}

function PunchTimelineCard({ employee }: { employee: AttendanceEmployee }) {
  const punchCount = employee.punches.filter(p => p.type !== 'missing').length;
  const hasMissing = employee.punches.some(p => p.type === 'missing');

  return (
    <Card className="att-timeline-card mb-0 h-100">
      <CardBody>
        <div className="att-timeline-head">
          <div className="d-flex align-items-center gap-2 min-w-0">
            <span className="att-timeline-icon"><i className="ri-pulse-line" /></span>
            <div className="att-timeline-title">Intraday Punch Timeline</div>
          </div>
          <span className="att-timeline-count">{punchCount} {punchCount === 1 ? 'punch' : 'punches'}</span>
        </div>

        <div className="att-h-timeline">
          {employee.punches.length === 0 ? (
            <div className="att-timeline-empty">
              <i className="ri-calendar-2-line" />
              <span>No punches recorded for today.</span>
            </div>
          ) : (
            <div className="att-h-timeline-track">
              <div className="att-h-timeline-line" />
              {employee.punches.map((p, i) => {
                const isIn      = p.type === 'in';
                const isOut     = p.type === 'out';
                const isMissing = p.type === 'missing';
                const label = p.label ?? (isIn ? 'Check In' : isOut ? 'Check Out' : 'Missing');
                return (
                  <div key={i} className="att-h-event">
                    <div className={`att-h-circle ${isIn ? 'is-in' : isOut ? 'is-out' : 'is-missing'}`}>
                      <i className={isIn ? 'ri-login-circle-line' : isOut ? 'ri-logout-circle-r-line' : 'ri-question-line'} />
                    </div>
                    <div className="att-h-time">{p.time}</div>
                    <div className={`att-h-label ${isMissing ? 'is-missing' : ''}`}>{label}</div>
                    {!isMissing && <span className={`att-h-source att-h-source--${p.source.toLowerCase()}`}>{p.source}</span>}
                    {isMissing && <span className="att-h-source att-h-source--missing">MISSING</span>}
                    {!isMissing && p.lat != null && p.lng != null && (
                      <a
                        href={`https://www.google.com/maps?q=${p.lat},${p.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="att-h-geo"
                        title={`${p.place || 'Open on map'} · ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`}
                      >
                        <i className="ri-map-pin-2-line" />
                        <span className="att-h-geo-place">{p.place || `${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`}</span>
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {hasMissing && (
          <div className="att-timeline-alert">
            <i className="ri-error-warning-fill" />
            <div>
              <div className="att-timeline-alert-title">Missing punch detected</div>
              <div className="att-timeline-alert-sub">Raise a regularization request to fix the record</div>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** Non-working day bands shown across the visual bar when there are no work
 *  segments (e.g. Leave / On Duty / WFH) — otherwise the graph looked empty. */
const VBAR_BANDS: Partial<Record<DayStatus, { label: string; fg: string; bg: string }>> = {
  'Leave':          { label: 'On Leave', fg: '#5a3fd1', bg: '#ede9fe' },
  'Paid Leave':     { label: 'Paid Leave', fg: '#0a716a', bg: '#d3f0ee' },
  'Unpaid Leave':   { label: 'Unpaid Leave', fg: '#a4661c', bg: '#fde8c4' },
  'On Duty':        { label: 'On Duty',  fg: '#0d9488', bg: '#ccfbf1' },
  'Work From Home': { label: 'WFH',      fg: '#0d9488', bg: '#ccfbf1' },
};

// Decimal-hour (e.g. 9.55) → "09:33 AM" for per-session tooltips on the bar.
function hourLabel(h: number): string {
  let hh = Math.floor(h);
  let mm = Math.round((h - hh) * 60);
  if (mm === 60) { hh += 1; mm = 0; }
  const ampm = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${ampm}`;
}

function AttendanceVisualBar({ segments, status }: { segments: Array<{ start: number; end: number; open?: boolean }>; status?: DayStatus }) {
  const ticks = Array.from({ length: 24 }, (_, h) => h);
  const band = status && segments.length === 0 ? VBAR_BANDS[status] : undefined;
  return (
    <div className="att-vbar">
      <div className="att-vbar-track">
        {ticks.map(h => <span key={h} className={`att-vbar-tick ${h % 6 === 0 ? 'is-major' : ''}`} />)}
        {band ? (
          <span
            className="att-vbar-band"
            style={{
              position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 11, fontWeight: 700, letterSpacing: 0.3,
              color: band.fg, background: band.bg, borderRadius: 6,
            }}
          >
            {band.label}
          </span>
        ) : segments.map((s, i) => (
          // One pill per work session (each punch-in → punch-out pair). The
          // empty track BETWEEN pills is the break/gap after a punch-out; the
          // next pill is where the employee punched back in.
          <span
            key={i}
            className="att-vbar-block"
            /* An open session (in with no out) on a PAST day has no known end,
               so it comes back zero-length — floor the width so the in time is
               still visible as a marker instead of vanishing. */
            style={{ left: `${(s.start / 24) * 100}%`, width: `${Math.max(((s.end - s.start) / 24) * 100, s.open ? 0.7 : 0)}%` }}
            title={`Session ${i + 1}: ${hourLabel(s.start)} – ${s.open ? 'missing' : hourLabel(s.end)}`}
          />
        ))}
      </div>
    </div>
  );
}

function EffectiveDonut({ effective, expected }: { effective: number; expected: number }) {
  const pct = Math.max(0, Math.min(1, effective / Math.max(1, expected)));
  const fill = (pct * 100).toFixed(4);
  return (
    <span
      className="att-fill-circle"
      style={{ backgroundImage: `linear-gradient(to top, #64c3d1 ${fill}%, transparent 0px)` }}
      aria-label={`${Math.round(pct * 100)}% effective`}
    />
  );
}

function TurtleIcon({ size = 24 }: { size?: number }) {
  return <Turtle size={size} color="#fbbf24" strokeWidth={1.5} aria-hidden="true" />;
}

function ArrivalIcon({ lateMinutes, arrival }: { lateMinutes: number; arrival: ReactNode }) {
  const late = lateMinutes > LATE_GRACE_MINUTES;
  return (
    <span className="att-arrival">
      <span className={`att-arrival-icon ${late ? 'att-arrival-icon--late' : 'att-arrival-icon--ok'}`}>
        {late ? <TurtleIcon size={20} /> : <i className="ri-check-line" />}
      </span>
      <span className="att-arrival-text">
        <span style={{ display: 'inline-block', minWidth: 62, textAlign: 'left' }}>{arrival || '—'}</span>
      </span>
    </span>
  );
}

function LogsRequestsCard({
  employee, tab, setTab, calMonth, setCalMonth, onPickDate, onRegularize, hour24,
}: {
  employee: AttendanceEmployee;
  tab: 'log' | 'calendar';
  setTab: (t: 'log' | 'calendar') => void;
  calMonth: string;
  setCalMonth: (m: string) => void;
  onPickDate: (iso: string) => void;
  /** Regularize the given log row's date — NOT the day panel's date. */
  onRegularize: (iso: string) => void;
  hour24: boolean;
}) {
  const [pageSize, setPageSize] = useState(5);
  const [page, setPage] = useState(1);

  const filteredLogs = useMemo(() => {
    if (!calMonth) return employee.logs;
    return employee.logs.filter((l) => (l.iso || '').startsWith(calMonth));
  }, [employee.logs, calMonth]);

  useEffect(() => { setPage(1); }, [calMonth, employee.id]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const safePage   = Math.min(page, totalPages);
  const pageStart  = (safePage - 1) * pageSize;
  const pageEnd    = Math.min(pageStart + pageSize, filteredLogs.length);
  const visibleLogs = filteredLogs.slice(pageStart, pageEnd);

  const [viewMode, setViewMode] = useState<'list' | 'cal'>('list');

  const ranges = useMemo(() => {
    const out: { key: string; label: string; mk: string }[] = [];
    const t = parseISO(TODAY_ISO);
    for (let i = 0; i < 7; i++) {
      const d = new Date(t.getFullYear(), t.getMonth() - i, 1);
      const mk = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
      out.push({ key: mk, label: MONTHS_SHORT[d.getMonth()].toUpperCase(), mk });
    }
    return out;
  }, []);

  const [popoverIdx, setPopoverIdx] = useState<number | null>(null);
  useEffect(() => {
    if (popoverIdx === null) return;
    const close = () => setPopoverIdx(null);
    window.addEventListener('scroll', close, { capture: true, passive: true });
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, { capture: true } as any);
      window.removeEventListener('resize', close);
    };
  }, [popoverIdx]);

  const fmtClock = (raw: string): string => {
    if (!raw || raw === '—') return raw;
    const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
    if (!m) return raw;
    const h = Number(m[1]);
    const mm = m[2];
    if (hour24) return `${String(h).padStart(2,'0')}:${mm}`;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12  = h % 12 === 0 ? 12 : h % 12;
    return `${String(h12).padStart(2,'0')}:${mm} ${ampm}`;
  };

  return (
    <Card className="att-logs-card mb-0">
      <CardBody>
        <div className="att-logs-headbar">
          <div className="d-flex align-items-center gap-3 min-w-0">
            <span className="att-logs-headbar-icon"><i className="ri-file-list-3-line" /></span>
            <div>
              <div className="att-logs-headbar-title">Logs &amp; Requests</div>
              <div className="att-logs-headbar-sub">Full attendance history for selected employee</div>
            </div>
          </div>
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <div className="att-logs-ranges">
              {ranges.map(r => (
                <button key={r.key} type="button" className={`att-logs-range ${calMonth === r.mk ? 'is-active' : ''}`} onClick={() => setCalMonth(r.mk)}>
                  {r.label}
                </button>
              ))}
            </div>
            <div className="att-logs-viewtoggle">
              <button type="button" className={`att-logs-vbtn ${viewMode === 'list' ? 'is-active' : ''}`} onClick={() => { setViewMode('list'); setTab('log'); }} title="Attendance Log view">
                <i className="ri-list-check" />Attendance Log
              </button>
              <button type="button" className={`att-logs-vbtn ${viewMode === 'cal' ? 'is-active' : ''}`} onClick={() => { setViewMode('cal'); setTab('calendar'); }} title="Calendar view">
                <i className="ri-calendar-2-line" />Calendar
              </button>
            </div>
          </div>
        </div>

        {/* No tab row — the labelled Attendance Log / Calendar buttons in the
            header strip above switch the same view, so this was a duplicate
            control for the same two states. */}

        {tab === 'log' && (
          <>
            <div
              className="table-responsive table-card border rounded att-logs-table-wrap--fixed"
              /* 34px accent header band + 46px rows — matches the DataTable
                 metrics the table now follows, so the card doesn't reserve
                 dead space below a short page. */
              style={{ minHeight: `${34 + Math.min(Math.max(visibleLogs.length, 1), pageSize) * 46}px` }}
            >
              <table className="table align-middle table-nowrap mb-0 att-logs-table att-logs-table--v2">
                {/* No `table-light`: the header is a solid accent band now, and
                    Bootstrap's light-header vars would paint over it. */}
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col" style={{ minWidth: 280 }}>Attendance Visual</th>
                    <th scope="col">Effective Hours</th>
                    <th scope="col">Gross Hours</th>
                    <th scope="col">Break Taken</th>
                    <th scope="col">Arrival</th>
                    <th scope="col">Late Duration</th>
                    <th scope="col" className="text-center pe-3">Log</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleLogs.map((l, i) => {
                    const dParts = l.date.split(' ');
                    const dateDay   = (dParts[0] || '').padStart(2, '0');
                    const dateMonth = dParts[1] || '';
                    const dateYear  = dParts[2] || '';
                    const formattedDate = `${dateDay}-${dateMonth}-${dateYear}`;
                    const popId = `att-log-info-${employee.id}-${pageStart + i}`;
                    const isOpen = popoverIdx === pageStart + i;
                    const isHolidayDay = l.status === 'Holiday';
                    /* Approved-leave days carry no punches, so they get the same
                       single-line treatment as a weekly-off / holiday — a pill
                       beside the date and one centred line — instead of a row of
                       dashes across Effective / Gross / Break / Arrival / Late. */
                    const isLeaveDay = l.status === 'Leave' || l.status === 'Paid Leave' || l.status === 'Unpaid Leave';
                    const isOff   = l.status === 'Weekly Off' || isHolidayDay || isLeaveDay;
                    /* The date is a declared holiday but the day has its own
                       status — they worked. The server sends holidayName on
                       every holiday date now, not only the ones nobody worked
                       (#102), so this is simply "a holiday that isn't an off
                       row". */
                    const workedOnHoliday = !!l.holidayName && !isOff;
                    const isAbsent = l.status === 'Absent';
                    // A day with no punches at all (synthesised Absent / no record)
                    // should read as "No Time Entries Logged" rather than three
                    // separate blank dashes, so it's clear no data exists vs. a
                    // load failure.
                    const noEntries = isAbsent
                      && (!l.workSegments || l.workSegments.length === 0)
                      && (!l.firstIn || l.firstIn === '—');
                    /* Prefer the leave KIND over a generic "Leave" status: the
                       server now upgrades it, but a row that still arrives as
                       plain "Leave" carries `leaveKind`, and "Full day Leave"
                       hides whether it is paid (QA #67). */
                    const tone = (l.status === 'Leave' && l.leaveKind)
                      ? leaveToneOf(l)
                      : STATUS_TONE[l.status];

                    if (isOff) {
                      return (
                        <tr key={pageStart + i} className={`att-log-row--off${isHolidayDay ? ' att-log-row--holiday' : ''}${isLeaveDay ? ' att-log-row--leave' : ''}`}>
                          <td className="att-log-datecell">
                            {formattedDate}
                            <span
                              className="att-log-woff-pill"
                              style={
                                isLeaveDay    ? { color: tone.fg, background: tone.bg }
                                : isHolidayDay ? { color: '#0c63b0', background: '#dceefe' }
                                : undefined
                              }
                            >
                              {isLeaveDay ? tone.label.toUpperCase() : isHolidayDay ? 'HOLIDAY' : 'W-OFF'}
                            </span>
                          </td>
                          <td colSpan={6} className="text-center att-log-woff-text">
                            {isLeaveDay
                              ? `${LEAVE_PORTION_LABEL[l.leavePortion || 'full']} ${tone.label}`
                              : isHolidayDay ? (l.holidayName ? `Holiday — ${l.holidayName}` : 'Holiday') : 'Full day Weekly-off'}
                          </td>
                          <td className="text-center">
                            {/* Holiday / Weekly-off rows have no punches to review
                                or regularize, so there's no Log action — show a
                                muted dash instead of a dead three-dot button that
                                does nothing on click (CBC #40). */}
                            <span className="text-muted">—</span>
                          </td>
                        </tr>
                      );
                    }

                    return (
                      <tr key={pageStart + i} className={isOpen ? 'is-open' : ''}>
                        <td className="att-log-datecell">
                          {formattedDate}
                          {/* Half-day leave on a day that was still (partly)
                              worked — the row keeps its punches and hours, and
                              the leave rides beside the date. */}
                          {isHalfLeave(l) && (
                            <span
                              className="att-log-woff-pill"
                              style={{ color: leaveToneOf(l).fg, background: leaveToneOf(l).bg }}
                              title={`${LEAVE_PORTION_LABEL[l.leavePortion!]} ${leaveToneOf(l).label}`}
                            >
                              {LEAVE_PORTION_PILL[l.leavePortion!]} {leaveToneOf(l).label.toUpperCase()}
                            </span>
                          )}
                          {/* Worked on a declared holiday. The status stays
                              Present — they did turn up — so the holiday rides
                              beside the date the way a half-day leave does
                              (#102). Only reached on non-off rows; a holiday
                              nobody worked is the single-line row above. */}
                          {workedOnHoliday && (
                            <span
                              className="att-log-woff-pill"
                              style={{ color: '#0c63b0', background: '#dceefe' }}
                              title={l.holidayName ? `Holiday — ${l.holidayName}` : 'Worked on a holiday'}
                            >
                              HOLIDAY
                            </span>
                          )}
                        </td>
                        {noEntries ? (
                          /* No punches → hide the Attendance Visual bar entirely
                             and let the "No Time Entries Logged" note span the
                             visual + data columns (bug #14). */
                          <td colSpan={6} className="att-log-noentry-cell">
                            <span className="att-log-noentry-text">
                              <i className="ri-time-line" />
                              No Time Entries Logged
                            </span>
                          </td>
                        ) : (
                          <>
                            <td>
                              <AttendanceVisualBar segments={l.workSegments || []} status={l.status} />
                            </td>
                            <td>
                              {isAbsent ? <span className="text-muted">—</span> : (
                                <div className="att-log-eff">
                                  <EffectiveDonut effective={l.effectiveMinutes || 0} expected={l.expectedMinutes || 9 * 60} />
                                  {/* Each column renders ITS OWN figure.
                                      Both used to print `l.worked`, which is the
                                      server's formatting of effectiveMinutes
                                      alone — so Gross echoed Effective on every
                                      row and the real first-in→last-out span was
                                      never shown, however long the breaks were
                                      (CBC #58). The backend has always sent the
                                      two separately; only this cell was wrong.
                                      Break Taken below already read grossMinutes
                                      directly, which is why it stayed correct. */}
                                  <span className="att-log-eff-text">{fmtWorkHm(l.effectiveMinutes || 0)}{(l.effectiveMinutes || 0) > (l.expectedMinutes || 9 * 60) ? ' +' : ''}</span>
                                </div>
                              )}
                            </td>
                            <td className={isAbsent ? 'text-muted' : ''}>
                              {isAbsent ? '—' : <>{fmtWorkHm(l.grossMinutes || 0)}{(l.grossMinutes || 0) > (l.expectedMinutes || 9 * 60) ? ' +' : ''}</>}
                            </td>
                            <td className={isAbsent ? 'text-muted' : ''}>
                              {/* Break Taken = gross − effective (idle time inside the
                                  work window). Absent days show a dash (bug #22). */}
                              {isAbsent
                                ? '—'
                                : (() => {
                                    const brk = Math.max(0, (l.grossMinutes || 0) - (l.effectiveMinutes || 0));
                                    return <span className="text-muted">{brk > 0 ? fmtDurHm(brk) : '—'}</span>;
                                  })()}
                            </td>
                            <td>
                              {isAbsent ? <span className="text-muted">—</span> : <ArrivalIcon lateMinutes={l.lateMinutes ?? 0} arrival={fmtClock(l.firstIn)} />}
                            </td>
                            <td>
                              {!isAbsent && (l.lateMinutes ?? 0) > LATE_GRACE_MINUTES
                                ? <span className="att-late-pill">{fmtLateDuration(l.lateMinutes ?? 0)} late</span>
                                : <span className="text-muted">—</span>}
                            </td>
                          </>
                        )}
                        <td className="text-center">
                          <button
                            type="button"
                            id={popId}
                            className={`att-log-status-btn ${l.exception || isAbsent ? 'is-warn' : 'is-ok'}`}
                            onClick={() => setPopoverIdx(isOpen ? null : pageStart + i)}
                            title="Day details"
                          >
                            <i className={l.exception || isAbsent ? 'ri-error-warning-line' : 'ri-checkbox-circle-line'} />
                          </button>
                          <Popover isOpen={isOpen} target={popId} placement="left" toggle={() => setPopoverIdx(isOpen ? null : pageStart + i)} trigger="legacy" className="att-log-pop att-log-pop--keka">
                            <PopoverBody>
                              <div className="att-log-pop-head--v2">
                                <span className="att-log-pop-head-text">
                                  {tone.label}
                                  {l.exception && <> · {l.exception}</>}
                                </span>
                                {(l.exception || isAbsent) && (
                                  <i className="ri-error-warning-fill att-log-pop-warn" />
                                )}
                              </div>

                              {l.shift !== '—' && (
                                <div className="att-log-pop-body">
                                  <div className="att-log-pop-shift--v2">
                                    {(() => {
                                      const raw = l.shift;
                                      if (raw === 'WFH') return 'WFH Shift';
                                      return /shift\s*$/i.test(raw) ? raw : `${raw} Shift`;
                                    })()} ({dateDay} {dateMonth})
                                  </div>
                                  {/* This day's window, and NOTHING when the day
                                      has none. Falling back to the employee here
                                      put the hours of a shift assigned minutes
                                      ago under the name of the shift the day was
                                      actually worked under — the same relabelling
                                      the ticket is about, one field narrower.
                                      (#216) */}
                                  <div className="att-log-pop-shift-time--v2">
                                    {l.shiftStart && l.shiftEnd
                                      ? `${fmtClock(l.shiftStart)} - ${fmtClock(l.shiftEnd)}`
                                      : 'Timings not recorded'}
                                  </div>

                                  <button type="button" className="att-log-pop-regularize" onClick={() => { setPopoverIdx(null); if (l.iso) onRegularize(l.iso); }}>
                                    <i className="ri-pencil-line" />
                                    Regularize
                                  </button>
                                </div>
                              )}

                              <div className="att-log-pop-body att-log-pop-body--tight">
                                <div className="att-log-pop-location--v2">Baner Office</div>
                              </div>

                              {l.workSegments && l.workSegments.length > 0 && (
                                <div className="att-log-pop-body att-log-pop-body--tight">
                                  <div className="att-log-pop-pairs">
                                    {l.workSegments.map((seg, idx) => {
                                      const isLast = idx === l.workSegments!.length - 1;
                                      const inMissing = false;
                                      // `seg.open` — punched in, never out: the out
                                      // time genuinely doesn't exist yet, so show
                                      // MISSING even while the day is still 'Present'
                                      // (today's row), not just once it turns
                                      // 'Missing Out' overnight.
                                      const outMissing = seg.open || (isLast && l.status === 'Missing Out');
                                      const inHrs = Math.floor(seg.start);
                                      const inMin = Math.floor((seg.start - inHrs) * 60);
                                      const inSec = Math.floor((((seg.start - inHrs) * 60) - inMin) * 60);
                                      const outHrs = Math.floor(seg.end);
                                      const outMin = Math.floor((seg.end - outHrs) * 60);
                                      const outSec = Math.floor((((seg.end - outHrs) * 60) - outMin) * 60);
                                      const fmtPair = (h: number, m: number, s: number) => {
                                        if (hour24) return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
                                        const ampm = h >= 12 ? 'PM' : 'AM';
                                        const h12  = h % 12 === 0 ? 12 : h % 12;
                                        return `${String(h12).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')} ${ampm}`;
                                      };
                                      return (
                                        <div key={idx} className="att-log-pop-pair">
                                          <span className="att-log-pop-cell att-log-pop-cell--in">
                                            <i className="ri-arrow-right-up-line" />
                                            {inMissing ? <span className="att-log-pop-missing">MISSING</span> : fmtPair(inHrs, inMin, inSec)}
                                          </span>
                                          <span className="att-log-pop-cell att-log-pop-cell--out">
                                            <i className="ri-arrow-right-up-line" />
                                            {outMissing ? <span className="att-log-pop-missing">MISSING</span> : fmtPair(outHrs, outMin, outSec)}
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </PopoverBody>
                          </Popover>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <WorklistPager
              total={filteredLogs.length}
              page={safePage}
              pageSize={pageSize}
              onPage={setPage}
              onPageSize={(n) => { setPageSize(n); setPage(1); }}
            />
          </>
        )}

        {tab === 'calendar' && (
          <CalendarMonthGrid
            employee={employee}
            month={calMonth}
            onPrevMonth={() => {
              const [y,m] = calMonth.split('-').map(Number);
              const d = new Date(y, m - 2, 1);
              setCalMonth(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`);
            }}
            onNextMonth={() => {
              const [y,m] = calMonth.split('-').map(Number);
              const d = new Date(y, m, 1);
              setCalMonth(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`);
            }}
            onPickDate={onPickDate}
          />
        )}
      </CardBody>
    </Card>
  );
}

function CalendarMonthGrid({
  employee, month, onPrevMonth, onNextMonth, onPickDate,
}: {
  employee: AttendanceEmployee;
  month: string;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onPickDate: (iso: string) => void;
}) {
  const [y, m] = month.split('-').map(Number);
  const first  = new Date(y, m - 1, 1);
  const last   = new Date(y, m, 0);
  const startWeekday = first.getDay();
  const daysInMonth  = last.getDate();

  // Whole log per day, not just its status — the KPI tiles need `leavePortion`
  // to tell a half-day leave from a full one.
  const logByIso = new Map<string, AttendanceLog>();
  for (const lg of (employee.logs || [])) {
    if (lg.iso) logByIso.set(lg.iso, lg);
  }
  /* Weekly-off days come RESOLVED from the server (#94).
     This used to scan the `weeklyOff` label for weekday names and mark those
     weekdays off forever. Two things were wrong with that. It could not express
     a rotational pattern — "Rotational — 1st & 3rd Saturday" contains the word
     "Saturday", so every Saturday in the month went off — and a label with no
     weekday name in it, like the seeded "Week Off Policy", matched nothing at
     all, which is why the calendar showed no weekly off despite one being
     configured. WeekOff on the server is the single authority the rest of the
     system (payroll, leave, the log builder) already agrees with. */
  const weeklyOffMap = employee.weeklyOffDates || {};
  /* Everything before the joining date is out of scope — the same way future
     days are. The backend already drops those days from `logs`, but the
     weekly-off fallback below would still have painted every pre-joining
     Sunday as "Weekly Off", so the gate has to live here too (CBC #74). */
  const joinedIso = employee.dateOfJoining || null;
  const preJoin = (iso: string) => !!joinedIso && iso < joinedIso;
  /* The same gate at the other end of employment (#91). Days after the last
     working day are out of scope, not absences — and the weekly-off fallback
     would otherwise paint every Sunday since they left. Reuses the pre-joining
     styling and the same "not clickable" rule: there is no day panel to open
     for a date the employee did not work. */
  /* Bound the calendar by the employment WINDOW, not by having left, so an
     employee serving notice still gets their full month painted (#13). */
  const exitedIso = employee.employedUntil || employee.exitedOn || null;
  const postExit = (iso: string) => !!exitedIso && iso > exitedIso;
  const outOfService = (iso: string) => preJoin(iso) || postExit(iso);
  const holidayMap = employee.holidays || {};
  /* A holiday is known ahead of time, so it paints on future cells — the one
     thing on this calendar that legitimately outruns today (#93).
     Ordered after the log deliberately: a holiday somebody actually WORKED has
     an attendance row and must keep reading Present, not be overpainted by the
     declaration. Weekly Off stays behind both, and — like a holiday — it now
     paints on FUTURE cells too (#94): a weekly off is a fixed recurring
     pattern, so the rest of the month is already known. Leaving it blank made
     the calendar look as though no weekly off was configured, which is the
     shape the bug was reported in. */
  const statusFor = (iso: string): DayStatus | null => {
    if (outOfService(iso)) return null;
    const fromLog = logByIso.get(iso);
    if (fromLog) return fromLog.status;
    if (holidayMap[iso]) return 'Holiday';
    if (weeklyOffMap[iso]) return 'Weekly Off';
    return null;
  };

  type Cell = { iso: string; day: number; inMonth: boolean; future: boolean; preJoin: boolean; status: DayStatus | null; leavePortion?: AttLeavePortion; holidayName?: string; lateMinutes?: number };
  /* Which holiday it is, for the cell tooltip. Read from the log first so a
     past day keeps the name the server resolved for it, then from the
     forward-looking map for days the log does not reach (#93). */
  const holidayNameFor = (iso: string): string | undefined =>
    logByIso.get(iso)?.holidayName || holidayMap[iso] || undefined;
  const cells: Cell[] = [];
  const prevMonthLast = new Date(y, m - 1, 0).getDate();
  for (let i = 0; i < startWeekday; i++) {
    const d = new Date(y, m - 2, prevMonthLast - startWeekday + i + 1);
    const iso = toISO(d);
    cells.push({ iso, day: d.getDate(), inMonth: false, future: iso > TODAY_ISO, preJoin: outOfService(iso), status: statusFor(iso), leavePortion: logByIso.get(iso)?.leavePortion ?? undefined, lateMinutes: logByIso.get(iso)?.lateMinutes, holidayName: holidayNameFor(iso) });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(y, m - 1, day);
    const iso = toISO(d);
    cells.push({ iso, day, inMonth: true, future: iso > TODAY_ISO, preJoin: outOfService(iso), status: statusFor(iso), leavePortion: logByIso.get(iso)?.leavePortion ?? undefined, lateMinutes: logByIso.get(iso)?.lateMinutes, holidayName: holidayNameFor(iso) });
  }
  while (cells.length % 7 !== 0 || cells.length < 42) {
    const idx = cells.length - (startWeekday + daysInMonth) + 1;
    const d = new Date(y, m, idx);
    const iso = toISO(d);
    cells.push({ iso, day: d.getDate(), inMonth: false, future: iso > TODAY_ISO, preJoin: outOfService(iso), status: statusFor(iso), leavePortion: logByIso.get(iso)?.leavePortion ?? undefined, lateMinutes: logByIso.get(iso)?.lateMinutes, holidayName: holidayNameFor(iso) });
    if (cells.length >= 42) break;
  }

  const summary = calTotals(cells);

  return (
    <div className="att-cal">
      <div className="att-cal-head">
        <button type="button" className="att-cal-nav" onClick={onPrevMonth}><i className="ri-arrow-left-s-line" /></button>
        <div className="att-cal-title">{MONTHS_SHORT[m - 1]} {y}</div>
        <button type="button" className="att-cal-nav" onClick={onNextMonth}><i className="ri-arrow-right-s-line" /></button>
      </div>

      <div className="att-cal-kpis">
        {CAL_KPIS.map(k => {
          const tone = STATUS_TONE[k.key];
          return (
            <div key={k.key} className="rec-kpi-card">
              <span className="rec-kpi-strip" style={{ background: tone.dot }} />
              <div className="rec-kpi-text">
                <span className="rec-kpi-label">{k.label}</span>
                <span className="rec-kpi-num">{calNum(summary[k.key] || 0)}</span>
              </div>
              <span className="rec-kpi-icon" style={{ background: tone.dot }}>
                <i className={k.icon} />
              </span>
            </div>
          );
        })}
      </div>

      <div className="att-cal-week">
        {WEEK_LABELS.map(d => <div key={d} className="att-cal-weekday">{d}</div>)}
      </div>
      <div className="att-cal-grid">
        {cells.map((c, i) => {
          const tone = c.status ? STATUS_TONE[c.status] : null;
          const isToday = c.iso === TODAY_ISO;
          /* Half-day leave on the calendar (QA #68).
             The month summary counts a half-day as 0.5, so a month can total
             2.5 leave days — but the cell only ever printed the day's status,
             so the half read exactly like a whole day and the calendar and the
             summary disagreed. Two shapes to cover:
               · the day IS the leave (no punches) → say "Half Day Paid Leave";
               · the employee worked the other half → the cell keeps its worked
                 status and carries a small ½ chip, which is the only place that
                 leave is visible at all. */
          const halfLeave = c.leavePortion === 'first_half' || c.leavePortion === 'second_half';
          const leaveLike = c.status === 'Leave' || c.status === 'Paid Leave' || c.status === 'Unpaid Leave';
          const cellLabel = tone ? (halfLeave && leaveLike ? `Half Day ${tone.label}` : tone.label) : '';
          /* Name the holiday in the tooltip — "12 — Holiday" says a day is off
             but not which one, and on a future cell that is the only detail
             there is to give (#93). */
          const cellTitle = tone
            ? (halfLeave
                ? `${c.day} — ${LEAVE_PORTION_LABEL[c.leavePortion!]} ${leaveLike ? tone.label : 'leave'}`
                : c.status === 'Holiday' && c.holidayName
                  ? `${c.day} — ${c.holidayName}`
                  : `${c.day} — ${tone.label}`)
            : c.preJoin
              ? `${c.day} — ${postExit(c.iso) ? 'after last working day' : 'before joining date'}`
              : `${c.day}`;
          return (
            <button
              key={i}
              type="button"
              className={`att-cal-cell ${c.inMonth ? '' : 'is-out'} ${c.future ? 'is-future' : ''} ${c.preJoin ? 'is-prejoin' : ''} ${isToday ? 'is-today' : ''}`}
              /* Pre-joining days aren't clickable either — picking one would
                 open a day panel for a date the employee did not work. */
              disabled={c.future || c.preJoin || !c.inMonth}
              onClick={() => onPickDate(c.iso)}
              title={cellTitle}
              style={tone ? { borderColor: tone.dot } : undefined}
            >
              <span className="att-cal-day">{c.day}</span>
              {tone && (
                <span className="att-cal-status att-tone-pill" data-status={c.status} style={{ color: tone.fg, background: tone.bg }}>
                  <span className="att-cal-status-dot" style={{ background: tone.dot }} />
                  {cellLabel}
                </span>
              )}
              {/* A late arrival on a day whose main pill is something else (a
                  missing punch, most often) would otherwise hide the late mark —
                  show it as its own chip so both read on the cell. (#25) */}
              {(c.lateMinutes ?? 0) > LATE_GRACE_MINUTES && c.status && c.status !== 'Late' && (
                <span
                  className="att-cal-status att-tone-pill"
                  data-status="Late"
                  title={`Late — ${fmtLateDuration(c.lateMinutes ?? 0)}`}
                  style={{ marginTop: 2, color: STATUS_TONE['Late'].fg, background: STATUS_TONE['Late'].bg }}
                >
                  <span className="att-cal-status-dot" style={{ background: STATUS_TONE['Late'].dot }} />
                  Late
                </span>
              )}
              {halfLeave && !leaveLike && (
                <span
                  className="att-tone-pill"
                  title={`${LEAVE_PORTION_LABEL[c.leavePortion!]} leave`}
                  style={{ marginTop: 2, color: '#0a716a', background: '#d3f0ee', fontSize: 9, fontWeight: 800, letterSpacing: '.02em' }}
                >
                  ½ DAY LEAVE
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
