import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Card, CardBody } from 'reactstrap';
import { Turtle } from 'lucide-react';
import WorklistPager from '../../../components/ui/WorklistPager';
import '../../../../css/recruitment.css';

// ─────────────────────────────────────────────────────────────────────────
// Self-contained copy of the HR Attendance "Logs & Requests" view so the
// employee profile renders the IDENTICAL UI (same att-* classes). Fed by the
// rich `logs` the /attendance/employee/{id}/summary endpoint now returns.
// ─────────────────────────────────────────────────────────────────────────

const TODAY_ISO = new Date().toISOString().slice(0, 10);
const MONTHS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const WEEK_LABELS  = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const parseISO = (iso: string) => { const [y,m,d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const toISO    = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

export type DayStatus =
  | 'Present' | 'Late' | 'Half Day' | 'Missing In' | 'Missing Out'
  | 'Weekly Off' | 'Holiday' | 'On Duty' | 'Work From Home' | 'Absent' | 'Leave' | 'Paid Leave' | 'Unpaid Leave' | 'Corrected'
  /* Date falls before the employee's joining date — out of scope, not an
     absence (CBC #74). */
  | 'Not Joined';

export interface AttLog {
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
  exception?: string | null;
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

export interface AttLogsEmployee {
  id: number;
  shiftStart: string;
  shiftEnd: string;
  weeklyOff: string;
  /** { 'YYYY-MM-DD': true } — weekly-off days resolved by WeekOff server-side.
   *  `weeklyOff` above is the display label only; it is not parsed here (#94). */
  weeklyOffDates?: Record<string, boolean>;
  logs: AttLog[];
  /** 'YYYY-MM-DD' — nothing before this is an attendance day (CBC #74). */
  dateOfJoining?: string | null;
  /** False while onboarding is unfinished — no absences are shown. (#218) */
  owesAttendance?: boolean;
  /** 'YYYY-MM-DD' for an exited employee; null while still employed. (#87) */
  lastWorkingDay?: string | null;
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
  // Neutral slate — neither a good nor a bad day, just not one of theirs.
  'Not Joined':      { fg: '#475569', bg: '#f1f5f9', dot: '#94a3b8', label: 'Not Joined' },
};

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

// Human-readable late duration for the Logs table: "37 min" under an hour,
// "1h 05m" once it crosses the hour mark.
const fmtLateDuration = (m: number) => m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`;
// Break Taken = time inside the work window that wasn't worked (gross − effective).
const fmtDurHm = (m: number) => m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`;
/* Hours in the same shape the server formats `worked` in ("7h 05m", em dash at
   zero). Effective and Gross sit side by side and get compared, so they must be
   written identically — fmtDurHm above switches to "45 min" under the hour,
   which would make one column change units and not the other. */
const fmtWorkHm = (m: number) => m > 0
  ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
  : '—';
// Grace window (minutes after shift start) before an arrival counts as late —
// mirrors the server rule in AttendanceController (`minutesBetween > 10`). Below
// this an arrival is on-time; at/above it we show the minutes-late measured from
// the shift start time (e.g. 9:30 start, arrive 9:47 → 17 min late).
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
const isHalfLeave = (l: AttLog) => l.leavePortion === 'first_half' || l.leavePortion === 'second_half';
const leaveToneOf = (l: AttLog) => STATUS_TONE[l.leaveKind === 'Unpaid' ? 'Unpaid Leave' : 'Paid Leave'];

/* ── Calendar month summary tiles ──────────────────────────────────────────
   A day carries ONE status, but the KPI totals aren't mutually exclusive:
   turning up late is still turning up, so a Late day counts under BOTH Present
   and Late. Same for a half day, a forgotten punch (Missing In/Out) and a
   corrected day — the employee attended, and only the exception tile should
   single them out. `Leave` aggregates Paid + Unpaid, which previously read 0
   even with leave days on the calendar because the raw statuses are stored as
   "Paid Leave" / "Unpaid Leave". WFH and On Duty stay out of Present: they get
   their own tiles and aren't office attendance. Mirrors HrAttendance.tsx. */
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

interface Props {
  employee: AttLogsEmployee;
  /** Controlled 'YYYY-MM' — the parent refetches its summary on change. */
  month: string;
  onMonthChange: (m: string) => void;
  /** Open the regularization modal for a given ISO date. */
  onRegularize: (iso: string) => void;
}

export default function AttendanceLogsView({ employee, month, onMonthChange, onRegularize }: Props) {
  const [tab, setTab] = useState<'log' | 'calendar'>('log');
  const [viewMode, setViewMode] = useState<'list' | 'cal'>('list');
  /* Fixed 12-hour clock — the "24 hour format" toggle was removed from the
     header. Not read back from localStorage on purpose: anyone who had it
     switched on would be stranded in 24-hour with no control to undo it. */
  const hour24 = false;

  const [pageSize, setPageSize] = useState(5);
  const [page, setPage] = useState(1);
  /* Day-details popup. Deliberately NOT a reactstrap <Popover>: inside the
     employee-profile fullscreen overlay that component resolved its target by
     document lookup and threw ("could not be identified in the dom"), which
     took the whole tab down and left the Log button looking dead. This is a
     plain panel portalled to <body> and positioned from the button's own
     bounding rect — same att-log-pop markup and styling, no target resolution,
     no Popper, nothing that can silently fail. */
  const [popoverIdx, setPopoverIdx] = useState<number | null>(null);
  const [popPos, setPopPos] = useState<{ top: number; right: number } | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const closeDayPop = () => { setPopoverIdx(null); setPopPos(null); };
  const openDayPop = (idx: number, btn: HTMLElement) => {
    if (popoverIdx === idx) { closeDayPop(); return; }
    const r = btn.getBoundingClientRect();
    // Sits to the LEFT of the button (its right edge 10px clear of it) and is
    // clamped into the viewport so a row near the bottom still shows the whole
    // panel, Regularize button included.
    const EST_H = 300;
    setPopPos({
      top:   Math.max(12, Math.min(r.top - 8, window.innerHeight - EST_H)),
      right: Math.max(12, window.innerWidth - r.left + 10),
    });
    setPopoverIdx(idx);
  };

  // Close on outside click, Esc, or any scroll/resize (the panel is pinned to a
  // rect that goes stale the moment the page moves under it).
  useEffect(() => {
    if (popoverIdx === null) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current?.contains(e.target as Node)) return;
      if ((e.target as HTMLElement)?.closest?.('.att-log-status-btn')) return;
      closeDayPop();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeDayPop(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', closeDayPop, true);
    window.addEventListener('resize', closeDayPop);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', closeDayPop, true);
      window.removeEventListener('resize', closeDayPop);
    };
  }, [popoverIdx]);

  const filteredLogs = useMemo(() => {
    if (!month) return employee.logs;
    return employee.logs.filter((l) => (l.iso || '').startsWith(month));
  }, [employee.logs, month]);

  // Month / employee / page / tab changes invalidate the anchored panel — its
  // row may not even be on screen any more.
  useEffect(() => { setPage(1); closeDayPop(); }, [month, employee.id]);
  useEffect(() => { closeDayPop(); }, [page, pageSize, tab]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const safePage   = Math.min(page, totalPages);
  const pageStart  = (safePage - 1) * pageSize;
  const pageEnd    = Math.min(pageStart + pageSize, filteredLogs.length);
  const visibleLogs = filteredLogs.slice(pageStart, pageEnd);

  /* The month shortcut rail, anchored on the EMPLOYMENT window rather than on
     today. (#87)

     It used to walk back seven months from today for everyone. For an exited
     employee that is seven months of guaranteed-empty rail — a leaver whose
     last day was in March, viewed in September, had no button that could reach
     a single day they worked, and the only way back was the calendar's one-
     month-at-a-time arrow. Ending the rail at the last worked month puts their
     real history under the first button instead.

     Months before the joining date are dropped for the same reason they are
     blanked in the calendar (CBC #74): they are not days this person was
     absent, they are days they did not work here. A short tenure therefore
     shows a short rail, which is the honest shape of it. */
  const ranges = useMemo(() => {
    const out: { key: string; label: string; mk: string }[] = [];
    const endIso = employee.lastWorkingDay && employee.lastWorkingDay < TODAY_ISO
      ? employee.lastWorkingDay
      : TODAY_ISO;
    const t = parseISO(endIso);
    const joinMk = employee.dateOfJoining ? employee.dateOfJoining.slice(0, 7) : null;
    for (let i = 0; i < 7; i++) {
      const d = new Date(t.getFullYear(), t.getMonth() - i, 1);
      const mk = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
      /* `i > 0` guard: the anchor month is always offered, even when it sits
         before the joining date. Bad data (a last working day earlier than the
         joining date, or a joining date recorded after the fact) would
         otherwise break on the first pass and render a rail with NO buttons at
         all — a worse failure than showing one month that happens to be empty,
         because it removes the only navigation there is. */
      if (i > 0 && joinMk && mk < joinMk) break;
      /* Year suffix once the rail leaves the current one. A leaver's rail can
         sit entirely in a past year, where a bare "MAR" gives no clue which
         March is being opened. */
      const label = MONTHS_SHORT[d.getMonth()].toUpperCase()
        + (d.getFullYear() !== parseISO(TODAY_ISO).getFullYear()
            ? ` '${String(d.getFullYear()).slice(2)}`
            : '');
      out.push({ key: mk, label, mk });
    }
    /* The month on screen always gets a button, even when it sits outside the
       window above. Without this, navigating past the anchor left the rail
       with nothing highlighted and no way to tell which month was open. */
    if (!out.some(r => r.mk === month)) {
      const [my, mm] = month.split('-').map(Number);
      const label = MONTHS_SHORT[mm - 1].toUpperCase()
        + (my !== parseISO(TODAY_ISO).getFullYear() ? ` '${String(my).slice(2)}` : '');
      out.push({ key: month, label, mk: month });
      out.sort((a, b) => b.mk.localeCompare(a.mk));
    }
    return out;
  }, [employee.lastWorkingDay, employee.dateOfJoining, month]);

  /* The window the rail covers, so the calendar's arrows cannot walk outside
     it. Stepping past the last worked month painted a leaver's whole next
     month as Absent, and no rail button could match where you had landed. */
  const monthBounds = useMemo(() => {
    const endIso = employee.lastWorkingDay && employee.lastWorkingDay < TODAY_ISO
      ? employee.lastWorkingDay
      : TODAY_ISO;
    return {
      min: employee.dateOfJoining ? employee.dateOfJoining.slice(0, 7) : null,
      max: endIso.slice(0, 7),
    };
  }, [employee.lastWorkingDay, employee.dateOfJoining]);

  const fmtClock = (raw: string): string => {
    if (!raw || raw === '—') return raw;
    const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
    if (!m) return raw;
    const h = Number(m[1]); const mm = m[2];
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
                <button key={r.key} type="button" className={`att-logs-range ${month === r.mk ? 'is-active' : ''}`} onClick={() => onMonthChange(r.mk)}>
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
                    {/* "Sr No.", the heading every other table in the app uses
                        for this column — DataTable's own serial column included. */}
                    <th scope="col" className="text-center" style={{ width: 56 }}>Sr No.</th>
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
                    const popId = `ep-att-log-info-${employee.id}-${pageStart + i}`;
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
                          <td className="text-center text-muted att-log-sno">{pageStart + i + 1}</td>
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
                            {/* Leave / Holiday / Weekly-off rows have no punches to
                                review or regularize — muted dash rather than a dead
                                three-dot button that does nothing on click. Matches
                                the HR Attendance module (CBC #40). */}
                            <span className="text-muted">—</span>
                          </td>
                        </tr>
                      );
                    }

                    return (
                      <tr key={pageStart + i} className={isOpen ? 'is-open' : ''}>
                        <td className="text-center text-muted att-log-sno">{pageStart + i + 1}</td>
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
                                    return brk > 0
                                      ? <span className="text-muted">{fmtDurHm(brk)}</span>
                                      : <span className="text-muted">—</span>;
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
                            onClick={(ev) => openDayPop(pageStart + i, ev.currentTarget)}
                            title="Day details"
                          >
                            <i className={l.exception || isAbsent ? 'ri-error-warning-line' : 'ri-checkbox-circle-line'} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {visibleLogs.length === 0 && (
                    <tr><td colSpan={9} className="text-center text-muted py-4">No attendance records for this period.</td></tr>
                  )}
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
            month={month}
            canPrev={!monthBounds.min || month > monthBounds.min}
            canNext={month < monthBounds.max}
            onPrevMonth={() => {
              const [y,m] = month.split('-').map(Number);
              const d = new Date(y, m - 2, 1);
              const next = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
              if (!monthBounds.min || next >= monthBounds.min) onMonthChange(next);
            }}
            onNextMonth={() => {
              const [y,m] = month.split('-').map(Number);
              const d = new Date(y, m, 1);
              const next = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
              if (next <= monthBounds.max) onMonthChange(next);
            }}
            onPickDate={onRegularize}
          />
        )}

        {/* Day-details panel — portalled to <body> so it escapes the scrolling
            table AND the profile's fullscreen overlay stacking context. */}
        {popoverIdx !== null && popPos && filteredLogs[popoverIdx] && createPortal(
          (() => {
            const l = filteredLogs[popoverIdx];
            const tone = STATUS_TONE[l.status];
            const isAbsent = l.status === 'Absent';
            const dParts = l.date.split(' ');
            const dDay   = (dParts[0] || '').padStart(2, '0');
            const dMonth = dParts[1] || '';
            return (
              <div
                ref={popRef}
                className="popover show att-log-pop att-log-pop--keka ep-att-log-pop"
                style={{ position: 'fixed', top: popPos.top, right: popPos.right, zIndex: 2090 }}
              >
                <div className="popover-body">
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
                        })()} ({dDay} {dMonth})
                      </div>
                      {/* This day's window, not the employee's current one. (#35) */}
                      <div className="att-log-pop-shift-time--v2">
                        {fmtClock(l.shiftStart || employee.shiftStart)} - {fmtClock(l.shiftEnd || employee.shiftEnd)}
                      </div>
                    </div>
                  )}

                  {/* Regularize must always be reachable, even for a day with no
                      configured shift (l.shift === '—') — otherwise the whole
                      action disappears and the icon looks dead (bug #24). */}
                  {l.iso && (
                    <div className="att-log-pop-body att-log-pop-body--tight">
                      <button type="button" className="att-log-pop-regularize" onClick={() => { closeDayPop(); onRegularize(l.iso!); }}>
                        <i className="ri-pencil-line" />
                        Regularize
                      </button>
                    </div>
                  )}

                  {l.workSegments && l.workSegments.length > 0 && (
                    <div className="att-log-pop-body att-log-pop-body--tight">
                      <div className="att-log-pop-pairs">
                        {l.workSegments.map((seg, idx) => {
                          const isLast = idx === l.workSegments!.length - 1;
                          // `seg.open` — punched in, never out: show MISSING for the
                          // out time even while the day still reads 'Present'.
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
                                {fmtPair(inHrs, inMin, inSec)}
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
                </div>
              </div>
            );
          })(),
          document.body,
        )}
      </CardBody>
    </Card>
  );
}

function CalendarMonthGrid({
  employee, month, onPrevMonth, onNextMonth, onPickDate, canPrev = true, canNext = true,
}: {
  employee: AttLogsEmployee;
  month: string;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onPickDate: (iso: string) => void;
  /** False at the ends of the employment window — see monthBounds. */
  canPrev?: boolean;
  canNext?: boolean;
}) {
  const [y, m] = month.split('-').map(Number);
  const first  = new Date(y, m - 1, 1);
  const last   = new Date(y, m, 0);
  const startWeekday = first.getDay();
  const daysInMonth  = last.getDate();

  // Whole log per day, not just its status — the KPI tiles need `leavePortion`
  // to tell a half-day leave from a full one.
  const logByIso = new Map<string, AttLog>();
  for (const lg of (employee.logs || [])) {
    if (lg.iso) logByIso.set(lg.iso, lg);
  }
  /* Server-resolved weekly-off days (#94). The label scan this replaces marked
     every Saturday off for a rotational pattern, and marked nothing at all for
     a label carrying no weekday name — "Week Off Policy", which is what the
     seeded employees hold — so the calendar showed no weekly off at all. */
  const weeklyOffMap = employee.weeklyOffDates || {};
  /* Out of scope before the joining date, exactly as future days are. The
     backend drops those days from `logs`, but the weekly-off fallback below
     would still paint every pre-joining Sunday as "Weekly Off" (CBC #74). */
  const joinedIso = employee.dateOfJoining || null;
  const preJoin = (iso: string) => !!joinedIso && iso < joinedIso;
  /* A weekly off is a known recurring pattern, so upcoming ones paint like a
     declared holiday does rather than leaving the rest of the month blank
     (#94) — the future gate applies to attendance facts, not to the roster
     pattern. Pre-joining days stay out of scope at the other end. */
  /* Not onboarded yet → the calendar shows nothing, not a month of absences.
     The backend already withholds the synthesised days; this also stops the
     weekly-off pattern below painting a roster for someone who has none. (#218) */
  const owes = employee.owesAttendance !== false;
  const statusFor = (iso: string): DayStatus | null => {
    if (preJoin(iso)) return null;
    if (!owes && !logByIso.has(iso)) return null;
    const fromLog = logByIso.get(iso);
    if (fromLog) return fromLog.status;
    if (weeklyOffMap[iso]) return 'Weekly Off';
    if (iso > TODAY_ISO) return null;
    return null;
  };

  type Cell = { iso: string; day: number; inMonth: boolean; future: boolean; preJoin: boolean; status: DayStatus | null; leavePortion?: AttLeavePortion; lateMinutes?: number };
  const cells: Cell[] = [];
  const prevMonthLast = new Date(y, m - 1, 0).getDate();
  for (let i = 0; i < startWeekday; i++) {
    const d = new Date(y, m - 2, prevMonthLast - startWeekday + i + 1);
    const iso = toISO(d);
    cells.push({ iso, day: d.getDate(), inMonth: false, future: iso > TODAY_ISO, preJoin: preJoin(iso), status: statusFor(iso), leavePortion: logByIso.get(iso)?.leavePortion ?? undefined, lateMinutes: logByIso.get(iso)?.lateMinutes });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(y, m - 1, day);
    const iso = toISO(d);
    cells.push({ iso, day, inMonth: true, future: iso > TODAY_ISO, preJoin: preJoin(iso), status: statusFor(iso), leavePortion: logByIso.get(iso)?.leavePortion ?? undefined, lateMinutes: logByIso.get(iso)?.lateMinutes });
  }
  while (cells.length % 7 !== 0 || cells.length < 42) {
    const idx = cells.length - (startWeekday + daysInMonth) + 1;
    const d = new Date(y, m, idx);
    const iso = toISO(d);
    cells.push({ iso, day: d.getDate(), inMonth: false, future: iso > TODAY_ISO, preJoin: preJoin(iso), status: statusFor(iso), leavePortion: logByIso.get(iso)?.leavePortion ?? undefined, lateMinutes: logByIso.get(iso)?.lateMinutes });
    if (cells.length >= 42) break;
  }

  const summary = calTotals(cells);

  return (
    <div className="att-cal">
      <div className="att-cal-head">
        <button type="button" className="att-cal-nav" onClick={onPrevMonth} disabled={!canPrev} title={canPrev ? 'Previous month' : 'No attendance before this month'}><i className="ri-arrow-left-s-line" /></button>
        <div className="att-cal-title">{MONTHS_SHORT[m - 1]} {y}</div>
        <button type="button" className="att-cal-nav" onClick={onNextMonth} disabled={!canNext} title={canNext ? 'Next month' : 'No attendance after this month'}><i className="ri-arrow-right-s-line" /></button>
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
          const cellTitle = tone
            ? (halfLeave
                ? `${c.day} — ${LEAVE_PORTION_LABEL[c.leavePortion!]} ${leaveLike ? tone.label : 'leave'}`
                : `${c.day} — ${tone.label}`)
            : c.preJoin ? `${c.day} — before joining date` : `${c.day}`;
          return (
            <button
              key={i}
              type="button"
              className={`att-cal-cell ${c.inMonth ? '' : 'is-out'} ${c.future ? 'is-future' : ''} ${c.preJoin ? 'is-prejoin' : ''} ${isToday ? 'is-today' : ''}`}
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
