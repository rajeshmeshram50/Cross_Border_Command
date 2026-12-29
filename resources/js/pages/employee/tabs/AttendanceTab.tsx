import { useCallback, useState, useEffect, useRef } from 'react';
import { Row, Col, Card, CardBody } from 'reactstrap';
import api from '../../../api';
import { Shimmer } from '../../../components/ui/Shimmer';
import { KpiTile, AnimatedNumber } from '../EmployeeProfileShared';
import RegularizationModal, { type RegPrefillPunch } from '../../hrms/RegularizationModal';
import { to12h } from '../../../utils/timeFormat';
import { regularizationApi, type ApiRegularization } from '../../hrms/regularizationApi';
import AttendanceLogsView, { type AttLog } from './AttendanceLogsView';
import TableFooter from '../../../components/ui/TableFooter';

interface AttendancePanelPunch {
  id: number;
  punched_at: string;
  direction: 'in' | 'out';
  label: string;
  method: 'face' | 'manual' | 'auto';
}
interface AttendancePanelRecord {
  id: number;
  attendance_date: string;
  check_in_at: string | null;
  check_out_at: string | null;
  status: string;
  total_worked_seconds: number;
  punches_count: number;
  punches: AttendancePanelPunch[];
}
interface AttendancePanelResponse {
  employee: {
    id: number; emp_code: string | null; name: string; face_registered: boolean;
    shift_start?: string | null; shift_end?: string | null;
    date_of_joining?: string | null;
  attendance_from?: string | null;
  owes_attendance?: boolean;
    /** 'YYYY-MM-DD' for an exited employee; null while still employed. (#87) */
    last_working_day?: string | null;
  };
  month: string;
  stats: { present_days: number; late_marks: number; missing_biometric: number; total_leaves: number };
  today: AttendancePanelRecord | null;
  history: AttendancePanelRecord[];
  // Rich per-day logs (same shape the HR Attendance "Logs & Requests" view uses).
  shift?: string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  weekly_off?: string | null;
  /** Weekly-off days resolved server-side by WeekOff (#94). */
  weekly_off_dates?: Record<string, boolean>;
  expected_minutes?: number;
  logs?: AttLog[];
  date_of_joining?: string | null;
  /** Effective lower bound of the attendance window — joining date, else the
   *  record's creation date. (#218) */
  attendance_from?: string | null;
  /** False while onboarding is unfinished. (#218) */
  owes_attendance?: boolean;
}


// Colour duties moved to the global .ep-tone-* classes in EmployeeProfile.css.
// This map keeps ONLY the per-label remix icon + the global tone slug.
const ATT_LABEL_TONE: Record<string, { slug: string; icon: string }> = {
  'Check In':  { slug: 'checkin',  icon: 'ri-login-circle-line'  },
  'Step Out':  { slug: 'stepout',  icon: 'ri-walk-line'          },
  'Step In':   { slug: 'stepin',   icon: 'ri-walk-line'          },
  'Lunch Out': { slug: 'lunchout', icon: 'ri-restaurant-line'    },
  'Lunch In':  { slug: 'lunchin',  icon: 'ri-restaurant-line'    },
  'Meeting':   { slug: 'meeting',  icon: 'ri-presentation-line'  },
  'Check Out': { slug: 'checkout', icon: 'ri-logout-circle-line' },
};
const toneClass = (label: string) => `ep-tone-${ATT_LABEL_TONE[label]?.slug || 'default'}`;
const toneIcon  = (label: string) => ATT_LABEL_TONE[label]?.icon || 'ri-time-line';

// Day-status pill colours — mirrors STATUS_TONE in HrAttendance so the
// Today's Record card reads like the HR "Updated Record" card.
const DAY_TONE: Record<string, { fg: string; bg: string; dot: string }> = {
  'Present':     { fg: '#15803d', bg: '#dcfce7', dot: '#22c55e' },
  'Late':        { fg: '#92400e', bg: '#fef3c7', dot: '#f59e0b' },
  'Half Day':    { fg: '#92400e', bg: '#fef3c7', dot: '#f59e0b' },
  'Missing In':  { fg: '#b91c1c', bg: '#fee2e2', dot: '#ef4444' },
  'Missing Out': { fg: '#b91c1c', bg: '#fee2e2', dot: '#ef4444' },
  'Absent':      { fg: '#b91c1c', bg: '#fee2e2', dot: '#ef4444' },
  'Weekly Off':  { fg: '#3b82f6', bg: '#dbeafe', dot: '#60a5fa' },
  'Holiday':     { fg: '#3b82f6', bg: '#dbeafe', dot: '#60a5fa' },
  'Leave':       { fg: '#5b3fd1', bg: '#ede9fe', dot: '#7c5cfc' },
};
const dayTone = (status: string) => DAY_TONE[status] || { fg: '#475569', bg: '#f1f5f9', dot: '#94a3b8' };

// ISO timestamp -> "09:02" with a small " AM/PM" suffix (att-tile-am), the
// same big-number/small-suffix treatment the HR card's renderTime gives.
const attRenderClock = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? ' PM' : ' AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return <>{`${String(h12).padStart(2, '0')}:${mm}`}<span className="att-tile-am">{ampm}</span></>;
};

const attFmtClock = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
const attFmtHM    = (secs: number) => {
  const h = Math.floor(Math.max(0, secs) / 3600);
  const m = Math.floor((Math.max(0, secs) % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
};
const attFmtDate  = (iso: string) => {
  // regularization_date can arrive date-only ("2026-07-10") or as a full ISO
  // timestamp. Parse the Y-M-D off the front as a LOCAL date (new Date on a
  // "…Z" string parses UTC and can render a day early), and pin the en-IN
  // full-month format — "14 July 2026" — matching the approvals list (bug #25).
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return iso || '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' });
};

/** knownEmployeeId: the profile's numeric employee id, when the page already has it. The
    regularization list then loads alongside the summary instead of waiting for it. */
export default function AttendanceTab({ employeeId, knownEmployeeId = null }: { employeeId: string; knownEmployeeId?: number | null }) {
  const [data, setData] = useState<AttendancePanelResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);
  const [month, setMonth] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  // Regularization (attendance correction) — self-service. The modal needs the
  // numeric employee id, which comes back on the summary payload.
  const [regOpen, setRegOpen]     = useState(false);
  const [regDate, setRegDate]     = useState<string>('');
  const [regPunches, setRegPunches] = useState<RegPrefillPunch[]>([]);
  const [myRegs, setMyRegs]       = useState<ApiRegularization[]>([]);
  // Pagination for "My Regularization Requests" — same TableFooter and the
  // same 5-per-page default as the Logs & Requests table above it.
  const [regPageSize, setRegPageSize] = useState(5);
  const [regPage, setRegPage]         = useState(1);
  const [regTotal, setRegTotal]       = useState(0);
  const numericEmployeeId = data?.employee?.id ?? knownEmployeeId ?? null;
  /* Which month the tab OPENS on, for an employee who has already left. (#87)
   *
   * The initial state above is always the current month, which is correct for
   * current staff and useless for a leaver: someone whose last working day was
   * in March has no rows in September, so the tab opened on an empty month and
   * read as "previous attendance not displayed" even though every row was
   * there and reachable. Snapped once, to the last month they actually worked.
   *
   * `monthPinnedRef` makes it a ONE-TIME redirect, not a clamp — HR can still
   * browse to any month afterwards, including empty ones, and the snap never
   * fights their choice or loops against the fetch it triggers. */
  const monthPinnedRef = useRef(false);
  /* Everything above is per-EMPLOYEE, so it all has to reset when the profile
     switches to a different person without this component unmounting.
     Without this the pin stayed spent — the second leaver opened on the FIRST
     one's exit month and never snapped to their own — and `data` still held the
     previous employee's rows, which the snap below would then have pinned
     against. Clearing `data` also stops one employee's attendance from being
     painted under another's name for the duration of the fetch. */
  useEffect(() => {
    monthPinnedRef.current = false;
    setData(null);
    setRegPage(1);
    setRegTotal(0);
    setMyRegs([]);
    const d = new Date();
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }, [employeeId]);

  useEffect(() => {
    if (monthPinnedRef.current) return;
    const lwd = data?.employee?.last_working_day;
    if (!lwd) return;                       // still employed — today is right
    monthPinnedRef.current = true;
    const exitMonth = lwd.slice(0, 7);
    if (exitMonth < month) setMonth(exitMonth);
  }, [data?.employee?.last_working_day, month]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.get(`/attendance/employee/${encodeURIComponent(employeeId)}/summary`, { params: { month } })
      .then((r: any) => { if (!cancelled) { setData(r.data); } })
      .catch((err: any) => {
        if (cancelled) return;
        setError(err?.response?.data?.message || err?.message || 'Failed to load attendance.');
        setData(null);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [employeeId, month]);

  /* One page from the server, not the whole history: this list had no paging at
     all on the API side, so a long-serving employee's every request came down
     to render five rows. */
  const loadRegs = useCallback(() => {
    if (!numericEmployeeId) return;
    regularizationApi.listPage({ employee_id: numericEmployeeId, page: regPage, per_page: regPageSize })
      .then(r => {
        setMyRegs(r.data);
        setRegTotal(r.total);
        // The list shrank under us (a cancel, or a smaller page size): step
        // back rather than sit on a page the server has no rows for.
        const pages = Math.max(1, Math.ceil(r.total / regPageSize));
        if (regPage > pages) setRegPage(pages);
      })
      .catch(() => { /* non-blocking — history just stays empty */ });
  }, [numericEmployeeId, regPage, regPageSize]);

  useEffect(() => { loadRegs(); }, [loadRegs]);

  // Open the regularization modal for a given day, prefilling the punch rows
  // from that day's first-in / last-out when available.
  const openReg = (record: AttendancePanelRecord | null, dateIso: string) => {
    const punches: RegPrefillPunch[] = [];
    const hhmm = (iso: string | null) => iso
      ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
      : null;
    if (record?.punches?.length) {
      for (const p of record.punches) {
        const t = hhmm(p.punched_at);
        if (t) punches.push({ time: t, type: p.direction });
      }
    } else if (record) {
      const ci = hhmm(record.check_in_at);
      const co = hhmm(record.check_out_at);
      if (ci) punches.push({ time: ci, type: 'in' });
      if (co) punches.push({ time: co, type: 'out' });
    }
    setRegPunches(punches);
    setRegDate(dateIso);
    setRegOpen(true);
  };

  /* Only the FIRST load blanks the tab. A month change used to hit this too,
     which unmounted the whole tab — so the Logs & Requests view lost its own
     state and came back in Attendance Log view even when the arrow that
     triggered it was the Calendar's. The month's figures below stay on screen,
     dimmed, until the new ones land. */
  if (loading && !data) {
    return (
      <div className="att-loading-root">
        <div className="att-loading-grid">
          {[0, 1, 2, 3, 4].map(i => (
            <div key={i} className="att-loading-card">
              <Shimmer height={10} width="50%" />
              <Shimmer height={22} width="35%" />
              <Shimmer height={8} width="65%" />
            </div>
          ))}
        </div>
        <div className="att-loading-section">
          <Shimmer height={14} width={180} />
          <Shimmer height={220} radius={10} />
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-4 text-center text-muted ep-fs-13">
        <i className="ri-error-warning-line me-1" /> {error}
      </div>
    );
  }
  if (!data) return null;

  const { stats, today, history } = data;
  const todayPunches = today?.punches || [];
  /* The timeline is a "today" card, but today is empty for anyone not currently
     clocked in (off-hours, a day off, a freshly opened profile). Fall back to
     the most recent day that has punches so it shows real attendance data
     instead of sitting permanently empty, and label which day that is. */
  const timelineRecord: AttendancePanelRecord | null = todayPunches.length
    ? today
    : [...history]
        .filter(r => (r.punches?.length ?? 0) > 0)
        .sort((a, b) => b.attendance_date.slice(0, 10).localeCompare(a.attendance_date.slice(0, 10)))[0]
      || null;
  const timelinePunches = timelineRecord?.punches ?? [];
  const timelineIsToday = !!timelineRecord && timelineRecord.attendance_date === today?.attendance_date;
  const timelineDayLabel = timelineRecord
    ? new Date(timelineRecord.attendance_date).toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' })
    : '';

  // Rich Logs & Requests view (mirrors the HR Attendance module). Built from
  // the per-day `logs` the summary endpoint now returns.
  const logsEmployee = numericEmployeeId ? {
    id: numericEmployeeId,
    shiftStart: data.shift_start || data.employee.shift_start || '09:30',
    shiftEnd:   data.shift_end   || data.employee.shift_end   || '18:30',
    weeklyOff:  data.weekly_off || '',
    weeklyOffDates: data.weekly_off_dates || {},
    logs:       data.logs || [],
    /* Blanks out calendar cells from before the employee joined (CBC #74).
       `attendance_from` is the effective bound: the joining date, or the
       record's creation date when there is none. Without it an employee still
       in onboarding had no bound at all and the whole month painted as
       Absent. (#218) */
    dateOfJoining: data.attendance_from || data.date_of_joining || data.employee?.date_of_joining || null,
    // False while onboarding is unfinished — the calendar shows no absences.
    owesAttendance: data.owes_attendance !== false,
    // Anchors the month rail to the end of the employment window (#87).
    lastWorkingDay: data.employee?.last_working_day || null,
  } : null;
  const recForIso = (iso: string): AttendancePanelRecord | null => {
    if (today && today.attendance_date.slice(0, 10) === iso) return today;
    return history.find(r => r.attendance_date.slice(0, 10) === iso) || null;
  };
  const onRegularizeDate = (iso: string) => openReg(recForIso(iso), iso);

  // Regularization list paging. safePage is clamped rather than reset in state
  // so a shrinking list (or a page-size bump) can't strand the table on an
  // out-of-range page showing zero rows.
  const regTotalPages = Math.max(1, Math.ceil(regTotal / regPageSize));
  const regSafePage   = Math.min(regPage, regTotalPages);
  const visibleRegs   = myRegs;

  const G_SUCCESS = 'linear-gradient(135deg, #0ab39c 0%, #30d5b5 100%)';
  const G_WARNING = 'linear-gradient(135deg, #f7b84b 0%, #ffd47a 100%)';
  const G_DANGER  = 'linear-gradient(135deg, #f06548 0%, #ff9e7c 100%)';
  const G_PURPLE  = 'linear-gradient(135deg, #6a5acd 0%, #a78bfa 100%)';
  return (
    // Fill the content pane's full height (it's a flex item of the fixed-height
    // profile overlay) so the cards stretch to the bottom instead of leaving a
    // large empty area below — the two content rows below grow to share it.
    <div
      className={`att-tab-fill d-flex flex-column${loading ? ' att-tab-busy' : ''}`}
      aria-busy={loading}
      style={{ minHeight: '100%' }}
    >
      {/* KPI strip. .rec-page-kpis is what makes this the MODULE's strip
          rather than four plain KPI cards — see recruitment.css. */}
      <Row className="g-1 mb-3 align-items-stretch rec-page-kpis">
        <Col xl><KpiTile label="Present Days"      value={<AnimatedNumber value={stats.present_days} />}      icon="ri-checkbox-circle-line" gradient={G_SUCCESS} /></Col>
        <Col xl><KpiTile label="Late Marks"        value={<AnimatedNumber value={stats.late_marks} />}        icon="ri-time-line"            gradient={G_WARNING} /></Col>
        <Col xl><KpiTile label="Missing Biometric" value={<AnimatedNumber value={stats.missing_biometric} />} icon="ri-error-warning-line"   gradient={G_DANGER}  /></Col>
        <Col xl><KpiTile label="Total Leaves"      value={<AnimatedNumber value={stats.total_leaves} />}      icon="ri-calendar-todo-line"   gradient={G_PURPLE}  /></Col>
      </Row>

      {/* Today + Timeline side-by-side */}
      <Row className="g-3 mb-3 align-items-stretch flex-grow-1">
        <Col xl={6}>
          {/* The attendance module's card header — same .att-logs-card /
              .att-logs-headbar as Logs & Requests and My Regularization
              Requests further down this tab. These two used the profile's
              tinted section head, so one tab showed two header styles. */}
          {/* Mirrors the HR Attendance "Updated Record" card — teal top rail,
              inline status pill, headline IN/OUT tiles, centred stat trio. */}
          <div className="att-today-card h-100">
            <div className="att-today-titlebar">
              <div className="d-flex align-items-center gap-2 min-w-0">
                <span className="att-today-titlebar-icon"><i className="ri-time-line" /></span>
                <div className="att-today-titlebar-text">Today's Record</div>
                {today && (() => {
                  const t = dayTone(today.status);
                  return (
                    <span className="att-today-status-pill att-tone-pill" data-status={today.status} style={{ color: t.fg, background: t.bg }}>
                      <span className="att-today-status-dot" style={{ background: t.dot }} />
                      {today.status}
                    </span>
                  );
                })()}
              </div>
              <span className="att-today-date">
                {new Date().toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
              </span>
            </div>
            {today ? (
              <>
                <div className="att-today-times-2">
                  <div className="att-tile">
                    <div className="att-tile-label"><i className="ri-login-circle-line" />FIRST IN</div>
                    <div className="att-tile-value">{attRenderClock(today.check_in_at)}</div>
                  </div>
                  <div className="att-tile">
                    <div className="att-tile-label"><i className="ri-logout-circle-r-line" />LAST OUT</div>
                    <div className="att-tile-value">{attRenderClock(today.check_out_at)}</div>
                  </div>
                </div>
                <div className="att-today-stats">
                  <div className="att-stat">
                    <div className="att-stat-num" style={{ color: '#7c5cfc' }}>{today.punches_count}</div>
                    <div className="att-stat-label">PUNCHES</div>
                  </div>
                  <div className="att-stat">
                    <div className="att-stat-num" style={{ color: '#0d9488' }}>{attFmtHM(today.total_worked_seconds)}</div>
                    <div className="att-stat-label">WORKED</div>
                  </div>
                  <div className="att-stat">
                    <div className="att-stat-num" style={{ color: '#6b7280' }}>{attFmtHM((data.expected_minutes ?? 540) * 60)}</div>
                    <div className="att-stat-label">EXPECTED</div>
                  </div>
                </div>
              </>
            ) : (
              <div className="text-center text-muted py-3 ep-fs-13">
                No attendance record for today yet.
              </div>
            )}
          </div>
        </Col>

        <Col xl={6}>
          <div className="att-logs-card h-100 d-flex flex-column">
            <div className="att-logs-headbar px-3 py-2">
              <div className="d-flex align-items-center gap-3 min-w-0">
                <span className="att-logs-headbar-icon"><i className="ri-pulse-line" /></span>
                <div>
                  <div className="att-logs-headbar-title">Intraday Punch Timeline</div>
                  <div className="att-logs-headbar-sub">
                    {timelineIsToday ? 'Every tap recorded today, in order' : `Last recorded day · ${timelineDayLabel}`}
                  </div>
                </div>
              </div>
              <small className="text-muted ep-fs-11">
                {timelinePunches.length} {timelinePunches.length === 1 ? 'punch' : 'punches'}{timelineIsToday ? ' today' : ''}
              </small>
            </div>
            {/* Horizontal track-and-line timeline, matching HR Attendance's
                "Updated Record" Intraday card (QA 211). */}
            <div className="att-h-timeline px-3 flex-grow-1 att-overflow-x">
              {timelinePunches.length === 0 ? (
                <div className="att-timeline-empty">
                  <i className="ri-calendar-2-line" />
                  <span>No punches recorded yet.</span>
                </div>
              ) : (
                <div className="att-h-timeline-track">
                  <div className="att-h-timeline-line" />
                  {timelinePunches.map((p) => {
                    const isIn = p.direction === 'in';
                    return (
                      <div key={p.id} className="att-h-event">
                        <div className={`att-h-circle ${isIn ? 'is-in' : 'is-out'}`}>
                          <i className={isIn ? 'ri-login-circle-line' : 'ri-logout-circle-r-line'} />
                        </div>
                        <div className="att-h-time">{attFmtClock(p.punched_at)}</div>
                        <div className="att-h-label">{p.label}</div>
                        <span className={`att-h-source att-h-source--${String(p.method).toLowerCase()}`}>{p.method}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </Col>
      </Row>

      {/* Attendance Timelog History — same rich Logs & Requests view as the HR Attendance module */}
      <Row className="g-3 flex-grow-1 align-items-stretch">
        <Col xs={12}>
          {logsEmployee && (
            <AttendanceLogsView
              employee={logsEmployee}
              month={month}
              onMonthChange={setMonth}
              onRegularize={onRegularizeDate}
            />
          )}
        </Col>
      </Row>

      {/* My Regularization Requests — the employee's own history + live status */}
      {regTotal > 0 && (
        <Row className="g-3 mt-1">
          <Col xs={12}>
            {/* Same shell as the Logs & Requests card above — att-logs-card +
                att-logs-headbar rather than the profile's tinted section card,
                so the two stack as one component. The table inside uses the
                shared `att-tablebox` frame and `reg-req-table` accent header;
                no `table-sm`, whose compressed padding breaks the row rhythm. */}
            <Card className="att-logs-card mb-0">
              <CardBody>
                <div className="att-logs-headbar">
                  <div className="d-flex align-items-center gap-3 min-w-0">
                    <span className="att-logs-headbar-icon"><i className="ri-file-edit-line" /></span>
                    <div>
                      <div className="att-logs-headbar-title">My Regularization Requests</div>
                      <div className="att-logs-headbar-sub">Your attendance corrections and their approval status</div>
                    </div>
                  </div>
                </div>
                <div className="table-responsive att-tablebox att-tablebox--solo">
                  <table className="table align-middle mb-0 reg-req-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Type</th>
                        <th>Requested Punches</th>
                        <th>Reason</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRegs.map(rg => {
                        const punches = (rg.punches ?? []).map(p => `${to12h(p.in)}–${to12h(p.out)}`).join(', ');
                        // data-tone (not the raw status) drives the dark-mode
                        // override, so any pending-like label ("Pending", "In
                        // Process") themes the same amber. (QA 232)
                        const toneKey =
                          rg.status === 'Approved' ? 'approved' :
                          rg.status === 'Rejected' ? 'rejected' :
                          rg.status === 'Cancelled' ? 'cancelled' : 'pending';
                        const tone =
                          toneKey === 'approved' ? { bg: '#dcfce7', fg: '#15803d' } :
                          toneKey === 'rejected' ? { bg: '#fee2e2', fg: '#b91c1c' } :
                          toneKey === 'cancelled' ? { bg: '#f1f5f9', fg: '#475569' } :
                                                    { bg: '#fef3c7', fg: '#92400e' };
                        return (
                          <tr key={rg.id}>
                            <td className="fw-semibold">{attFmtDate(rg.regularization_date)}</td>
                            <td className="ep-fs-12">{rg.mode === 'exempt' ? 'Exempt day' : 'Adjust log'}{rg.type ? ` · ${rg.type}` : ''}</td>
                            <td className="font-monospace ep-fs-12">{rg.mode === 'exempt' ? '—' : (punches || '—')}</td>
                            <td className="ep-fs-12" style={{ maxWidth: 240 }}>{rg.reason || '—'}</td>
                            <td>
                              <span className="reg-status-pill d-inline-flex align-items-center fw-semibold ep-fs-11 px-2 py-1 rounded" data-tone={toneKey} style={{ background: tone.bg, color: tone.fg }}>
                                {rg.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <TableFooter
                  total={regTotal}
                  page={regSafePage}
                  pageSize={regPageSize}
                  onPage={setRegPage}
                  onPageSize={(n) => { setRegPageSize(n); setRegPage(1); }}
                />
              </CardBody>
            </Card>
          </Col>
        </Row>
      )}

      {numericEmployeeId && (
        <RegularizationModal
          open={regOpen}
          employeeId={numericEmployeeId}
          dateIso={regDate}
          shiftStart={data?.employee?.shift_start ?? undefined}
          shiftEnd={data?.employee?.shift_end ?? undefined}
          shiftName={data?.shift ?? null}
          initialPunches={regPunches}
          onClose={() => setRegOpen(false)}
          /* Merge the created row instead of refetching the whole history.
             The POST returns a row shaped exactly like one from the list, and
             a second request costs a full boot plus ~8 queries — over a second
             against a remote database. Re-sorted with the server's own rule
             (regularization_date desc, then id desc) so a request filed for an
             OLDER day lands where the server would have put it. (QA #148) */
          onSubmitted={(row) => {
            setRegPage(1);
            setRegTotal(t => t + 1);
            // Trimmed to the page size, since the rows held are now one page
            // rather than the whole history. Off page 1 the page change above
            // refetches anyway and this merge is simply overwritten.
            setMyRegs(prev => [row, ...prev.filter(r => r.id !== row.id)].sort((a, b) => {
              const d = String(b.regularization_date).slice(0, 10)
                .localeCompare(String(a.regularization_date).slice(0, 10));
              return d !== 0 ? d : b.id - a.id;
            }).slice(0, regPageSize));
          }}
        />
      )}
    </div>
  );
}
