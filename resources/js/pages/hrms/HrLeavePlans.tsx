import { Fragment, useEffect, useMemo, useState, useCallback, useRef, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { Col, Row, Modal, ModalBody } from 'reactstrap';
import { MasterFormStyles, MasterSelect } from '../master/masterFormKit';
import '../../../css/recruitment.css';
import '../../../css/leave.css';
import '../employee-onboarding/HrEmployeeOnboarding.css';
import { leavePlansApi, leaveTypesApi, leaveBalancesApi, ApiLeavePlan, ApiLeaveType, ApiPlanEmployee, ApiLeaveBalancesResponse, ApiLeaveBalanceRow } from './leavePlansApi';
import DataTable, { ActionIcon, type DataTableColumn } from '../../components/ui/DataTable';
import { ciSort } from '../../utils/tableSort';
import Tooltip from '../../components/ui/Tooltip';
import TruncText from '../../components/ui/TruncText';
import { Shimmer } from '../../components/ui/Shimmer';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmContext';
import api from '../../api';
import SearchClear from '../../components/ui/SearchClear';
import { bustEmployeeFormBundle } from '../../utils/employeeFormBundle';
import { MasterFilterButton } from '../../components/ui/MasterFilterModal';
import FullPageLoader from '../../components/ui/FullPageLoader';


type CalendarStart = 'fixed_month' | 'joining_date';

interface LeaveTypeRow {
  id: string;
  name: string;
  color: string;
  quotaLabel: string;
  endOfYearLabel: string;
  configured: boolean;
  inactive?: boolean;
}

interface LeavePlan {
  id: string;
  name: string;
  description?: string;
  isDefault: boolean;
  calendarStart: CalendarStart;
  startDate?: string;
  showSystemPolicy: boolean;
  customPolicyFile?: string;
  /** Empty on the LIST: with_detail no longer ships the roster, because every
   *  read of it here is a count. show() still returns it for a single plan. */
  employees: PlanEmployee[];
  /** The assigned headcount, straight from the API's employees_count. */
  employeeCount: number;
  leaveTypes: LeaveTypeRow[];
  unlocked?: boolean;
  inactive?: boolean;
}

interface AccrualConfig {
  unit: 'days';
  unlimited: boolean;
  yearlyQuota: number;
  /** Optional per-calendar-year quota overrides ({ "2026": 12, "2027": 15 }).
   *  Years not listed fall back to `yearlyQuota`. */
  quotaByYear?: Record<string, number>;
  /** Years that are unlimited (no quota) — e.g. ["2027"]. */
  unlimitedYears?: string[];
  mode: 'periodic' | 'attendance' | 'immediate';
  frequency: 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';
  dayOfMonth: number;
  variesEachMonth: boolean;
  // Attendance-based accrual: "For every <daysWorked> days worked, accrue
  // <daysAccrued> days of leave".
  attendanceDaysWorked: number;
  attendanceDaysAccrued: number;
  leaveExpires: { enabled: boolean; unit: 'day' | 'month' | 'year'; days: number };
  restrictByAttendance: boolean;
  noAccrualIfOnLeaveFor: { enabled: boolean; days: number };
  noAccrualIfBalanceExceeds: { enabled: boolean; days: number };
  noAccrualIfJoiningAfter: { enabled: boolean; day: number };
  managersCanGrantExtra: boolean;
  employeeOverdraft: { enabled: boolean; days: number };
  accrueByTenure: boolean;
}

interface LeaveAppConfig {
  allowHalfDay: boolean;
  priorNoticeNeeded: boolean;
  limitBackdated: boolean;
  backdatedWithin: { enabled: boolean; days: number };
  backdatedBefore: { enabled: boolean; day: number };
  roundBalances: { enabled: boolean; direction: string; unit: string };
  commentMandatory: boolean;
  preventSelfApply: boolean;
  attachmentsAfter: { enabled: boolean; days: number };
  earliestApply: { enabled: boolean; days: number };
  cannotUseSameYear: boolean;
  preventFutureExpected: boolean;
  minIfBalanceMore: { enabled: boolean; balance: number; minDays: number };
  managerCannotOverride: boolean;
  maxPerMonth: { enabled: boolean; days: number };
}

interface ApprovalLevel {
  approver_kind: 'reporting_manager' | 'role' | 'user' | 'employee';
  approver_role?: string | null;
  approver_user_id?: number | null;
  approver_employee_id?: number | null;
  label?: string | null;
  skip_if?: {
    days_lt?: number;
    days_lte?: number;
    days_gt?: number;
    days_gte?: number;
  } | null;
}

interface ApprovalConfig {
  required: boolean;
  approverRole: string;
  autoApproveIfMissing: boolean;
  doNotEmailEveryRequest: boolean;
  chain?: ApprovalLevel[];
}

interface YearEndConfig {
  encashmentAllowed: boolean;
  carryForward: 'reset' | 'carry_capped' | 'carry_all';
  carryForwardCap: number;
  carriedExpiresIn: { enabled: boolean; days: number };
  expiryUnchanged: boolean;
  applyForNextYear: boolean;
}

interface ProbationConfig {
  prorateFirstMonth: { enabled: boolean; basis: 'date' | 'range' };
  accrueDuringProbation: boolean;
  afterProbationStart: 'after_wait' | 'immediate';
  waitingDays: number;
  prorateAfterProbationBasis: 'date' | 'range';
  newJoinersAfter: { enabled: boolean; days: number; basis: string };
  maxDuringProbation: { enabled: boolean; days: number };
}

interface NoticePeriodConfig {
  prorateOnExit: boolean;
  noticeExtension: { enabled: boolean; times: number };
}

interface LeaveTypeConfig {
  accrual: AccrualConfig;
  leaveApp: LeaveAppConfig;
  approval: ApprovalConfig;
  yearEnd: YearEndConfig;
  probation: ProbationConfig;
  noticePeriod: NoticePeriodConfig;
}

const defaultLeaveTypeConfig = (): LeaveTypeConfig => ({
  accrual: {
    unit: 'days', unlimited: false, yearlyQuota: 12, quotaByYear: {}, unlimitedYears: [],
    // 'immediate' is the only allocation mode the UI can express (see
    // AccrualSectionView) — the whole yearly quota is available from day one.
    mode: 'immediate', frequency: 'monthly', dayOfMonth: 1,
    variesEachMonth: false,
    attendanceDaysWorked: 0, attendanceDaysAccrued: 0,
    leaveExpires: { enabled: false, unit: 'day', days: 0 },
    restrictByAttendance: false,
    noAccrualIfOnLeaveFor: { enabled: false, days: 30 },
    noAccrualIfBalanceExceeds: { enabled: false, days: 20 },
    noAccrualIfJoiningAfter: { enabled: false, day: 4 },
    managersCanGrantExtra: true,
    employeeOverdraft: { enabled: false, days: 1 },
    accrueByTenure: false,
  },
  leaveApp: {
    allowHalfDay: false, priorNoticeNeeded: false,
    limitBackdated: true,
    backdatedWithin: { enabled: true, days: 25 },
    backdatedBefore: { enabled: false, day: 1 },
    roundBalances: { enabled: false, direction: '', unit: '' },
    commentMandatory: true,
    preventSelfApply: false,
    attachmentsAfter: { enabled: false, days: 0 },
    earliestApply: { enabled: false, days: 0 },
    cannotUseSameYear: false,
    preventFutureExpected: true,
    minIfBalanceMore: { enabled: false, balance: 0, minDays: 0 },
    managerCannotOverride: false,
    maxPerMonth: { enabled: false, days: 0 },
  },
  approval: {
    required: true, approverRole: 'reporting_manager',
    autoApproveIfMissing: false, doNotEmailEveryRequest: false,
    // Approval is the reporting manager only — they approve or reject. HR is
    // view-only (can see every request but cannot act), so it is NOT part of
    // the acting chain.
    chain: [{ approver_kind: 'reporting_manager' }],
  },
  yearEnd: {
    encashmentAllowed: false, carryForward: 'reset', carryForwardCap: 0,
    carriedExpiresIn: { enabled: false, days: 90 },
    expiryUnchanged: true, applyForNextYear: false,
  },
  probation: {
    prorateFirstMonth: { enabled: true, basis: 'date' },
    accrueDuringProbation: false,
    afterProbationStart: 'immediate', waitingDays: 10,
    prorateAfterProbationBasis: 'date',
    newJoinersAfter: { enabled: true, days: 0, basis: 'joining_date' },
    maxDuringProbation: { enabled: false, days: 0 },
  },
  noticePeriod: {
    prorateOnExit: false,
    noticeExtension: { enabled: true, times: 0 },
  },
});

function mergeWithDefaultConfig(raw: Partial<LeaveTypeConfig> | string | undefined | null): LeaveTypeConfig {
  const def = defaultLeaveTypeConfig();
  /* A pivot without casts sends config_json as a JSON string. Silently
     returning the defaults here is what made a saved future year reappear
     empty after a refresh, so parse it instead of discarding it. */
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) as Partial<LeaveTypeConfig>; } catch { return def; }
  }
  if (!raw || typeof raw !== 'object') return def;
  const accrual = { ...def.accrual, ...(raw.accrual ?? {}) };
  /* "Leave accrued periodically" and "Leave accrues based on attendance" were
     both removed from the setup UI (#102 / earlier). A plan saved under either
     mode is normalised to 'immediate' on load, so the section never renders
     with no option selected and re-saving clears the dead mode from the stored
     config. The whole yearly quota is available from day one either way. */
  if (accrual.mode !== 'immediate') accrual.mode = 'immediate';
  // Unlimited is now row-wise: convert any legacy whole-type Unlimited into a
  // current-year unlimited row, then always drive from the per-year table.
  const curY = String(new Date().getFullYear());
  if (accrual.unlimited) {
    accrual.quotaByYear = { ...(accrual.quotaByYear ?? {}), [curY]: accrual.yearlyQuota || 0 };
    accrual.unlimitedYears = Array.from(new Set([...(accrual.unlimitedYears ?? []), curY]));
    accrual.unlimited = false;
  }
  if (!accrual.quotaByYear || Object.keys(accrual.quotaByYear).length === 0) {
    accrual.quotaByYear = { [curY]: accrual.yearlyQuota || 0 };
  }
  return {
    accrual,
    leaveApp:     { ...def.leaveApp,     ...(raw.leaveApp     ?? {}) },
    approval:     { ...def.approval,     ...(raw.approval     ?? {}) },
    yearEnd:      { ...def.yearEnd,      ...(raw.yearEnd      ?? {}) },
    probation:    { ...def.probation,    ...(raw.probation    ?? {}) },
    noticePeriod: { ...def.noticePeriod, ...(raw.noticePeriod ?? {}) },
  };
}

interface PlanEmployee {
  id: string;
  name: string;
  empNo: string;
  department: string;
  jobTitle: string;
  jobTitleTone: { bg: string; fg: string };
  reportingTo: { initials: string; name: string; accent: string };
  location: string;
  initials: string;
  accent: string;
}

/* A plan name is free text and arrives as long as whoever typed it made it.
 * Past 30 characters it is cut with an ellipsis and the whole of it moves to a
 * tooltip: in the header it ran off the card and under the kebab menu, and in
 * the sidebar it pushed the DEFAULT pill out of its row. (Leave #4)
 *
 * Cut by CHARACTER rather than by CSS width. The two places this renders have
 * very different widths, and a width-based ellipsis would truncate at a
 * different point in each — the same plan reading two different ways. */
const PLAN_NAME_MAX = 30;

/* Display only — the STORED name keeps whatever case it was typed in.
 * Capitalising on the way in would rewrite the row and make "sick leave"
 * and "Sick leave" two different plans to the uniqueness check; doing it
 * here leaves the data alone and only fixes how it reads. First letter,
 * not title case: "Leave Plan For Trainee" is already how someone typed
 * it, and capitalize would not change it, but a name like "sick leave for
 * interns" should not become "Sick Leave For Interns" either. */
const capFirst = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const PlanName = ({ name, className, max = PLAN_NAME_MAX }: { name: string; className?: string; max?: number }) => (
  <TruncText text={capFirst(name)} max={max} className={className} />
);

const ACCENTS = ['#7c5cfc', '#0ab39c', '#f7b84b', '#f06548', '#0ea5e9', '#e83e8c', '#0c63b0', '#22c55e'];
const accent = (i: number) => ACCENTS[i % ACCENTS.length];

const JOB_TITLE_TONES = [
  { bg: '#dceefe', fg: '#0c63b0' },
  { bg: '#fde8c4', fg: '#a4661c' },
  { bg: '#d3f0ee', fg: '#0a716a' },
  { bg: '#ece6ff', fg: '#5a3fd1' },
  { bg: '#fdd9ea', fg: '#a02960' },
  { bg: '#fee2e2', fg: '#b91c1c' },
];

const TYPE_PALETTE: Array<{ bg: string; fg: string; color: string }> = [
  { bg: '#fee2e2', fg: '#b91c1c', color: '#dc2626' },
  { bg: '#fde8c4', fg: '#a4661c', color: '#f59e0b' },
  { bg: '#ece6ff', fg: '#5a3fd1', color: '#7c5cfc' },
  { bg: '#d3f0ee', fg: '#0a716a', color: '#0a716a' },
  { bg: '#dceefe', fg: '#0c63b0', color: '#0ea5e9' },
  { bg: '#fdd9ea', fg: '#a02960', color: '#e83e8c' },
  { bg: '#dcfce7', fg: '#15803d', color: '#16a34a' },
];
const paletteFor = (id: number) => TYPE_PALETTE[id % TYPE_PALETTE.length];

function mapApiTypeCategory(t: ApiLeaveType['type']): string {
  if (t === 'Compoff') return 'Compensatory offs';
  if (t === 'Incident Based Leave') return 'Incident based';
  if (t === 'Unpaid Leave') return 'Unpaid';
  return 'Regular';
}

function apiTypeToCatalog(api: ApiLeaveType): CatalogType {
  const tone = paletteFor(api.id);
  return {
    id: String(api.id),
    name: api.name,
    type: mapApiTypeCategory(api.type),
    isPaid: api.paid_unpaid === 'Unpaid' || api.type === 'Unpaid Leave' ? 'Unpaid' : 'Paid',
    code: api.short_code,
    initials: (api.short_code || api.name).slice(0, 3).toUpperCase(),
    bg: tone.bg,
    fg: tone.fg,
    accent: tone.color,
    group: api.type === 'Incident Based Leave' ? 'incidental' : 'regular',
    inactive: String(api.status ?? '').toLowerCase() === 'inactive',
  };
}

function apiTypeToAssigned(api: ApiLeaveType): LeaveTypeRow {
  const tone = paletteFor(api.id);
  return {
    id: String(api.id),
    name: api.name,
    color: tone.color,
    quotaLabel: api.pivot?.quota_summary || 'Not Setup',
    endOfYearLabel: api.pivot?.eoy_summary || 'Not Setup',
    configured: !!api.pivot?.is_setup,
    inactive: String(api.status ?? '').toLowerCase() === 'inactive',
  };
}

function apiEmployeeToPlanEmployee(api: ApiPlanEmployee, idx: number): PlanEmployee {
  const fullName = api.display_name?.trim() || `${api.first_name} ${api.last_name ?? ''}`.trim();
  const initials = fullName.split(/\s+/).filter(Boolean).map(s => s[0]).join('').slice(0, 2).toUpperCase() || '?';
  const rmName = api.reporting_manager
    ? (api.reporting_manager.display_name?.trim() || `${api.reporting_manager.first_name} ${api.reporting_manager.last_name ?? ''}`.trim())
    : (api.reporting_manager_user?.name?.trim() || '');
  const rmInitials = rmName ? rmName.split(/\s+/).filter(Boolean).map(s => s[0]).join('').slice(0, 2).toUpperCase() : '';
  return {
    id: String(api.id),
    name: fullName,
    empNo: api.emp_code || `EMP-${api.id}`,
    department: api.department?.name ?? '',
    jobTitle: api.designation?.name ?? '',
    jobTitleTone: JOB_TITLE_TONES[idx % JOB_TITLE_TONES.length],
    reportingTo: { initials: rmInitials, name: rmName, accent: accent(idx + 3) },
    location: api.location ?? '',
    initials,
    accent: accent(idx),
  };
}

const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function apiPlanToFrontend(api: ApiLeavePlan): LeavePlan {
  let startDate: string | undefined;
  if (api.from_month && api.calendar_year) {
    const monthIdx = MONTH_NAMES.indexOf(api.from_month);
    if (monthIdx >= 0) {
      startDate = `${api.calendar_year}-${String(monthIdx + 1).padStart(2, '0')}-01`;
    }
  }
  return {
    id: String(api.id),
    name: api.plan_name,
    description: api.description ?? undefined,
    isDefault: !!api.is_default,
    calendarStart: api.from_month_type === 'If Joining' ? 'joining_date' : 'fixed_month',
    startDate,
    showSystemPolicy: api.policy_explanation_mode !== 'Custom',
    customPolicyFile: api.policy_doc_path ?? undefined,
    employees: (api.employees ?? []).map(apiEmployeeToPlanEmployee),
    employeeCount: api.employees_count ?? (api.employees?.length ?? 0),
    leaveTypes: (api.leave_types ?? []).map(apiTypeToAssigned),
    unlocked: !!api.unlocked,
    inactive: String(api.status ?? '').toLowerCase() === 'inactive',
  };
}

function frontendPlanToApi(p: Partial<LeavePlan>): Partial<ApiLeavePlan> {
  let from_month: string | null = null;
  let calendar_year: string | null = null;
  if (p.calendarStart === 'fixed_month' && p.startDate) {
    const d = new Date(p.startDate);
    if (!Number.isNaN(d.getTime())) {
      from_month = MONTH_NAMES[d.getMonth()] ?? null;
      calendar_year = String(d.getFullYear());
    } else {
      calendar_year = p.startDate;
    }
  }
  return {
    plan_name: p.name,
    description: p.description ?? null,
    from_month_type: p.calendarStart === 'joining_date' ? 'If Joining' : 'Calendar',
    from_month,
    calendar_year,
    policy_explanation_mode: p.showSystemPolicy === false ? 'Custom' : 'System',
    policy_doc_path: p.customPolicyFile ?? null,
    is_default: !!(p as any).isDefault,
    status: 'Active',
  };
}

type TopTab = 'plans' | 'types' | 'balances';

export default function HrLeavePlans() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const isSuperAdmin = user?.user_type === 'super_admin';
  const leavePerm = user?.permissions?.['hr.leave'];
  const canAdd    = isSuperAdmin || !!leavePerm?.can_add;
  const canEdit   = isSuperAdmin || !!leavePerm?.can_edit;
  const canDelete = isSuperAdmin || !!leavePerm?.can_delete;
  const [plans, setPlans] = useState<LeavePlan[]>([]);
  const [topTab, setTopTab] = useState<TopTab>('plans');
  const [activePlanId, setActivePlanId] = useState<string>('');
  const [planSearch, setPlanSearch] = useState('');
  const [showAddPlan, setShowAddPlan] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [showAssignTypes, setShowAssignTypes] = useState(false);
  const [setupTypeId, setSetupTypeId] = useState<string | null>(null);
  const [typeConfigs, setTypeConfigs] = useState<Record<string, LeaveTypeConfig>>({});
  // `planId::typeId` → years any employee has raised that type's leave in. The
  // config UI refuses to drop a year that already has leave against it.
  const [raisedYears, setRaisedYears] = useState<Record<string, number[]>>({});
  // Key (`planId::typeId`) of the Setup modal currently open. A background
  // loadPlans() re-seeds typeConfigs from the server; without preserving this
  // entry it would wipe the config the user is mid-way through editing, causing
  // an intermittent "glitch" where the setup form reset itself (bug #71).
  const activeSetupKeyRef = useRef<string | null>(null);
  const [showAddType, setShowAddType] = useState(false);
  const [editingTypeId, setEditingTypeId] = useState<string | null>(null);
  const [viewingTypeId, setViewingTypeId] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  /* `catalog` is ONE PAGE of the Leave Types grid, not the whole catalogue.
     It used to be every type, fetched in one request and paged in the browser.
     The rows the find()s below resolve are rows the user has just clicked, so
     they are always on the page in hand. The Assign picker no longer reads
     this at all — it pages the master endpoint itself. */
  const [catalog, setCatalog] = useState<CatalogType[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogPage, setCatalogPage] = useState(0);      // zero-based, DataTable's convention
  const [catalogPerPage, setCatalogPerPage] = useState(10);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  /* Make-default / delete / clone close the menu and then run for a second or
     two with nothing on screen. Holds the veil's label while one is in flight. */
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  /* Server-side paging for the plan list. 10 is the default the other HR
     tables use; the footer's selector can raise it and the backend caps at 100.
     Held in refs as well as state because loadPlans is a stable useCallback([])
     — reading the values through refs keeps it stable, so the many places that
     call loadPlans() after a save do not each need the page in their deps. */
  const [planPage, setPlanPage] = useState(1);
  /** Page size for the infinite scroll — 10 at a time, as the other HR lists. */
  const [planPerPage] = useState(10);
  const [planTotal, setPlanTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const planPageRef = useRef(1);
  const planPerPageRef = useRef(10);
  const planSearchRef = useRef('');
  /* Plans deleted here since the list was loaded. Each one moves the server's
     later rows up a place, so the next page would start one row too far on and
     skip a plan; the infinite scroll reads this to start where it should. */
  const planShiftRef = useRef(0);
  /* Mirrors of the two loading flags, read inside the IntersectionObserver.
     The observer closes over its creation render, so reading the state
     directly there would test a stale value and let a second page fire while
     the first is still out. */
  const loadingRef = useRef(false);
  const loadingMoreRef = useRef(false);
  useEffect(() => { planPageRef.current = planPage; }, [planPage]);
  useEffect(() => { planPerPageRef.current = planPerPage; }, [planPerPage]);
  useEffect(() => { loadingRef.current = loading; }, [loading]);
  useEffect(() => { loadingMoreRef.current = loadingMore; }, [loadingMore]);

  const loadPlans = useCallback(async (mode?: 'append') => {
    // Drive the body shimmer for the FULL reload lifecycle (list + per-plan
    // detail fetches) so every dataset refresh — including the one right after
    // creating a new plan — shows the skeleton until the data is ready, rather
    // than snapping in instantly.
    /* The body shimmer is for a FIRST page only. Appending page 2 must not
       blank the plan already open on the right — it is a scroll, not a reload. */
    const append = mode === 'append' || planPageRef.current > 1;
    if (!append) planShiftRef.current = 0;
    if (!append) setLoading(true); else setLoadingMore(true);
    try {
      /* One request, detail included. This was a list() followed by a show()
         per plan — 1+N round trips, each re-running the same heavy eager load
         for a single row, which is what made this screen take ~12s with a
         realistic number of plans. (QA #8) */
      const { rows: detailed, total } = await leavePlansApi.page(
        planPageRef.current, planPerPageRef.current, true, planSearchRef.current,
      );
      const mapped = detailed.map(apiPlanToFrontend);
      /* APPEND when loading a later page, replace otherwise.
         Keyed by id rather than concatenated blindly: a plan created or renamed
         between two pages shifts the ordering, and the same row can arrive
         twice. (QA #8) */
      setPlans(prev => {
        if (!append) return mapped;
        const seen = new Set(prev.map(p => p.id));
        return [...prev, ...mapped.filter(p => !seen.has(p.id))];
      });
      setPlanTotal(total);
      const seeded: Record<string, LeaveTypeConfig> = {};
      const seededRaised: Record<string, number[]> = {};
      detailed.forEach(p => {
        (p.leave_types ?? []).forEach(t => {
          if (t.pivot?.config_json) {
            seeded[`${p.id}::${t.id}`] = mergeWithDefaultConfig(t.pivot.config_json as Partial<LeaveTypeConfig>);
          }
          if (t.pivot?.raised_years) seededRaised[`${p.id}::${t.id}`] = t.pivot.raised_years;
        });
      });
      /* A later page ADDS its plans' settings; replacing them dropped the saved
         config of every plan loaded before it (they then showed defaults). */
      setRaisedYears(prev => (append ? { ...prev, ...seededRaised } : seededRaised));
      // Preserve the config the user is actively editing in an open Setup modal
      // so this (often background) reload doesn't reset the form mid-edit (#71).
      setTypeConfigs(prev => {
        const key = activeSetupKeyRef.current;
        const base = append ? { ...prev, ...seeded } : seeded;
        return key && prev[key] ? { ...base, [key]: prev[key] } : base;
      });
      setActivePlanId(curr => curr || mapped[0]?.id || '');
    } catch (err) {
      console.warn('[HrLeavePlans] failed to load plans', err);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  /* Infinite scroll for the plan list.
     A sentinel at the bottom of .lp-plan-list (which already scrolls inside the
     sidebar, max-height 390px) tells us when the operator has reached the end;
     the next page is then appended. IntersectionObserver rather than a scroll
     handler so nothing runs on frames where nothing changed. */
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const hasMorePlans = plans.length < planTotal;
  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || !hasMorePlans) return;
    const io = new IntersectionObserver((entries) => {
      if (!entries[0]?.isIntersecting) return;
      // Guard against a second trigger while the first page is still in flight.
      if (loadingRef.current || loadingMoreRef.current) return;
      const per = planPerPageRef.current;
      const shift = planShiftRef.current;
      planShiftRef.current = 0;
      /* After deletes the first row not loaded yet sits at offset page*per - shift:
         fetch the page holding it (rows already here are skipped by id). */
      planPageRef.current = shift > 0
        ? Math.floor(Math.max(0, planPageRef.current * per - shift) / per) + 1
        : planPageRef.current + 1;
      setPlanPage(planPageRef.current);
      loadPlans('append');
    }, { root: node.parentElement, rootMargin: '80px' });
    io.observe(node);
    return () => io.disconnect();
  }, [hasMorePlans, loadPlans]);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      /* activeOnly:false — this grid lists inactive types too, with a status
         chip; only the Assign picker restricts itself to assignable ones. */
      const { rows, total } = await leaveTypesApi.page(
        catalogPage + 1, catalogPerPage,
        { search: catalogSearch.trim() || undefined, activeOnly: false },
      );
      setCatalog(rows.map(apiTypeToCatalog));
      setCatalogTotal(total);
    } catch (err) {
      console.warn('[HrLeavePlans] failed to load leave-type catalog', err);
    } finally {
      setCatalogLoading(false);
    }
  }, [catalogPage, catalogPerPage, catalogSearch]);

  // A narrower search starts again at page one — the old page number means
  // nothing against a different result set.
  useEffect(() => { setCatalogPage(0); }, [catalogSearch]);

  /* Page size is CLAMPED, not reset.
   *
   * DataTable reports a size change from two places: the rows-per-page picker
   * and autoFitRows re-measuring. Resetting to page one on either sent the
   * reader back to the start the moment they opened page 2 — the shorter last
   * page re-measured, reported a new size, and the reset fired. Clamping keeps
   * the page they asked for and only pulls it in when it no longer exists. */
  useEffect(() => {
    const lastPage = Math.max(0, Math.ceil(catalogTotal / Math.max(1, catalogPerPage)) - 1);
    setCatalogPage(p => Math.min(p, lastPage));
  }, [catalogTotal, catalogPerPage]);

  useEffect(() => {
    let alive = true;
    (async () => {
      await loadPlans();
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, [loadPlans]);

  /* The catalogue reloads on its own, keyed to its page / size / search.
     It used to share the effect above, whose deps then included loadCatalog —
     so every page turn re-ran loadPlans as well, which is the second
     leave-plans request a paging click fired. */
  useEffect(() => { void loadCatalog(); }, [loadCatalog]);

  const editingType = catalog.find(t => t.id === editingTypeId) ?? null;

  const onSaveLeaveType = async (t: Omit<CatalogType, 'id' | 'initials' | 'bg' | 'fg' | 'accent'>) => {
    const apiType = (() => {
      if (t.type === 'Compensatory offs') return 'Compoff' as const;
      if (t.type === 'Incident based') return 'Incident Based Leave' as const;
      if (t.type === 'Unpaid') return 'Unpaid Leave' as const;
      return 'Regular' as const;
    })();
    const payload: Partial<ApiLeaveType> = {
      name: t.name,
      type: apiType,
      short_code: t.code,
      paid_unpaid: t.isPaid,
      status: 'Active',
    };
    const isEdit = !!editingTypeId;
    try {
      if (editingTypeId) {
        await leaveTypesApi.update(Number(editingTypeId), payload);
      } else {
        await leaveTypesApi.create(payload);
      }
      // Close instantly + toast; refresh the catalog in the BACKGROUND so the
      // modal doesn't sit blank for 2-3s while the (slow) re-fetch runs.
      setShowAddType(false);
      setEditingTypeId(null);
      toast.success(
        isEdit ? 'Leave type updated' : 'Leave type added',
        `"${t.name}" has been saved.`,
      );
      void loadCatalog();
      return null;
    } catch (err: any) {
      // 422 → return field errors so the form shows "already exists" inline
      // instead of silently closing.
      if (err?.response?.status === 422 && err?.response?.data?.errors) {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(err.response.data.errors as Record<string, string | string[]>)) {
          out[k] = Array.isArray(v) ? String(v[0]) : String(v);
        }
        return out;
      }
      const msg = err?.response?.data?.message || err?.message || 'Please try again.';
      toast.error(isEdit ? 'Could not update leave type' : 'Could not add leave type', msg);
      return {};
    }
  };

  const onEditLeaveType = (id: string) => {
    setEditingTypeId(id);
    setShowAddType(true);
  };
  const onViewLeaveType = (id: string) => {
    setViewingTypeId(id);
  };
  const onDeleteLeaveType = async (id: string) => {
    const row = catalog.find(c => c.id === id);
    const ok = await confirmDialog({
      title: 'Delete leave type?',
      // No longer promises to strip the type out of its plans — a type that is
      // assigned to a plan, or referenced by leave requests, is refused
      // server-side (#108) and the reason comes back as a toast.
      message: <>Delete <strong>{row ? row.name : 'this leave type'}</strong>? This cannot be undone. A type that is assigned to a leave plan, or already used by leave requests, cannot be deleted.</>,
      tone: 'danger',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setActionBusy('Deleting leave type…');
    try {
      await leaveTypesApi.remove(Number(id));
      toast.success('Leave type deleted', `"${row ? row.name : 'Leave type'}" deleted successfully!`);
      /* Only the type list is re-read.
       *
       * This also awaited loadPlans() — the with_detail call, the heaviest on
       * the screen — in series behind the delete and this refetch, with the
       * busy veil up for all three. It cannot tell us anything new: a type
       * that is assigned to a plan is REFUSED server-side (#108), so a delete
       * that succeeded was on no plan and left every plan untouched. */
      await loadCatalog();
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Delete failed';
      toast.error('Delete failed', msg);
    } finally {
      setActionBusy(null);
    }
  };
  const onCloseTypeModal = () => {
    setShowAddType(false);
    setEditingTypeId(null);
  };

  const onMakeDefault = async () => {
    if (!activePlanId) return;
    setActionBusy('Setting the default plan…');
    try {
      await leavePlansApi.makeDefault(Number(activePlanId));
      bustEmployeeFormBundle(); // the employee form reads leave plans from its cache
      await loadPlans();
    } catch (err) {
      console.error('[HrLeavePlans] make-default failed', err);
    } finally {
      setActionBusy(null);
    }
  };

  const onDeletePlan = async () => {
    if (!activePlanId) return;
    const plan = plans.find(p => p.id === activePlanId);
    const planName = plan?.name || 'this plan';
    // Cap + wrap: a long unspaced name used to overflow the dialog.
    const shownName = planName.length > 80 ? `${planName.slice(0, 80)}…` : planName;
    const ok = await confirmDialog({
      title: 'Delete leave plan?',
      message: <>Delete <strong style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{shownName}</strong>? This cannot be undone.</>,
      tone: 'danger',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setActionBusy('Deleting leave plan…');
    try {
      await leavePlansApi.remove(Number(activePlanId));
      bustEmployeeFormBundle(); // the employee form reads leave plans from its cache
      /* Updated here, not re-read: the list already holds every loaded plan with
         its detail, and the delete is all that changed. The re-read cost a second
         request and, past the first page, left the deleted plan in the list. */
      const goneKey = `${activePlanId}::`;
      const dropGone = <T,>(rec: Record<string, T>) =>
        Object.fromEntries(Object.entries(rec).filter(([k]) => !k.startsWith(goneKey))) as Record<string, T>;
      const remaining = plans.filter(p => p.id !== activePlanId);
      setPlans(remaining);
      setPlanTotal(t => Math.max(0, t - 1));
      planShiftRef.current += 1;
      setTypeConfigs(prev => dropGone(prev));
      setRaisedYears(prev => dropGone(prev));
      setActivePlanId(remaining[0]?.id ?? '');
      toast.success('Leave plan deleted', 'Leave plan deleted successfully!');
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Delete failed';
      toast.error('Delete failed', msg);
    } finally {
      setActionBusy(null);
    }
  };

  const onClonePlan = async () => {
    if (!activePlanId) return;
    const source = plans.find(p => p.id === activePlanId);
    if (!source) return;
    setActionBusy('Duplicating leave plan…');
    try {
      const cloned = await leavePlansApi.clone(Number(activePlanId), `${source.name} (Copy)`);
      bustEmployeeFormBundle(); // the employee form reads leave plans from its cache
      /* The copy is the source plan with its leave types and their settings,
         no employees, never default, unlocked: built here from the source rather
         than re-reading the page (the re-read only showed it if it fell on the
         last page loaded). Shown right after the source. */
      const newId = String(cloned.id);
      const copy: LeavePlan = {
        ...source,
        id: newId,
        name: cloned.plan_name ?? `${source.name} (Copy)`,
        isDefault: false,
        unlocked: true,
        employees: [],
        employeeCount: 0,
        leaveTypes: source.leaveTypes.map(t => ({ ...t })),
      };
      const srcKey = `${source.id}::`;
      setPlans(prev => {
        const at = prev.findIndex(p => p.id === source.id);
        const next = prev.filter(p => p.id !== newId);
        next.splice(at < 0 ? next.length : at + 1, 0, copy);
        return next;
      });
      setPlanTotal(t => t + 1);
      setTypeConfigs(prev => {
        const add: Record<string, LeaveTypeConfig> = {};
        Object.entries(prev).forEach(([k, v]) => {
          if (k.startsWith(srcKey)) add[`${newId}::${k.slice(srcKey.length)}`] = JSON.parse(JSON.stringify(v));
        });
        return { ...prev, ...add };
      });
      setActivePlanId(newId);
    } catch (err) {
      console.error('[HrLeavePlans] clone failed', err);
    } finally {
      setActionBusy(null);
    }
  };

  const onEditPlan = () => {
    if (!activePlanId) return;
    setEditingPlanId(activePlanId);
    setShowAddPlan(true);
  };

  const onClosePlanModal = () => {
    setShowAddPlan(false);
    setEditingPlanId(null);
  };

  /* The server already applied the search and the page, so `plans` IS the list
     to render. Filtering again here would be wrong as well as redundant: the
     browser holds one page, so a local filter would hide matches sitting on
     page 2 and report a count the footer disagrees with. (QA #8) */
  const filteredPlans = plans;

  /* Debounced: a search re-queries, so firing per keystroke would put a
     request on the wire for every letter. Resets to page 1 — staying on page 3
     while narrowing to two matches asks for a page that does not exist. */
  useEffect(() => {
    const t = window.setTimeout(() => {
      const next = planSearch.trim();
      if (next === planSearchRef.current) return;
      planSearchRef.current = next;
      planPageRef.current = 1;
      setPlanPage(1);
      loadPlans();
    }, 350);
    return () => window.clearTimeout(t);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [planSearch]);

  const activePlan = plans.find(p => p.id === activePlanId) ?? plans[0];

  // Keep the "currently editing" key in sync with the open Setup modal so a
  // background reload can preserve that entry (bug #71). Uses the same key the
  // modal reads its config from.
  useEffect(() => {
    activeSetupKeyRef.current = setupTypeId && activePlan ? `${activePlan.id}::${setupTypeId}` : null;
  }, [setupTypeId, activePlan]);

  /* Being fully set up no longer freezes a plan.
   *
   * The lock only ever caught a plan nobody was mapped to, because a live plan
   * has to stay editable for per-year quota (add next year, set a future one).
   * So a plan in use could be changed while an unused one — the harmless case —
   * showed View and had to be cloned first. Real balances are protected by the
   * per-year rule the setup modal already applies: current, past and raised
   * rows are frozen and only future years change.
   *
   * The components still take `locked`, so a narrower rule (say, leave already
   * taken on the plan) is this one line again. The API agrees — see
   * LeavePlanController::assertPlanEditable(). */
  const activePlanLocked = false;

  const onSavePlan = async (
    plan: Omit<LeavePlan, 'id' | 'employees' | 'employeeCount' | 'leaveTypes'>,
  ): Promise<Record<string, string> | null> => {
    const isEdit = !!editingPlanId;
    try {
      if (editingPlanId) {
        await leavePlansApi.update(Number(editingPlanId), frontendPlanToApi(plan));
        bustEmployeeFormBundle(); // the employee form reads leave plans from its cache
      } else {
        const created = await leavePlansApi.create(frontendPlanToApi(plan));
        bustEmployeeFormBundle(); // the employee form reads leave plans from its cache
        setActivePlanId(String(created.id));
      }
      // Close instantly + toast; refresh the plan list in the BACKGROUND so the
      // modal doesn't sit blank for 2-3s while the (slow N+1) re-fetch runs.
      setShowAddPlan(false);
      setEditingPlanId(null);
      toast.success(
        isEdit ? 'Leave plan updated' : 'Leave plan created',
        `"${plan.name}" has been saved.`,
      );
      void loadPlans();
      return null;
    } catch (err: any) {
      // 422 → hand the field errors back so the form shows them inline
      // (e.g. a duplicate plan name highlights the Name field).
      if (err?.response?.status === 422 && err?.response?.data?.errors) {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(err.response.data.errors as Record<string, string | string[]>)) {
          const key = k === 'plan_name' ? 'name' : k;
          out[key] = Array.isArray(v) ? String(v[0]) : String(v);
        }
        return out;
      }
      toast.error('Save failed', err?.response?.data?.message || err?.message || 'Save failed');
      return {};
    }
  };

  const onAssignTypes = async (chosen: LeaveTypeRow[]) => {
    if (!activePlanId) return;
    const existingIds = new Set(activePlan?.leaveTypes.map(t => Number(t.id)) ?? []);
    const newIds = chosen.map(c => Number(c.id)).filter(id => !existingIds.has(id));
    const allIds = [...existingIds, ...newIds];
    try {
      await leavePlansApi.assignTypes(Number(activePlanId), allIds, 'replace');
      bustEmployeeFormBundle(); // the employee form reads leave plans from its cache
      await loadPlans();
    } catch (err) {
      console.error('[HrLeavePlans] assign types failed', err);
    } finally {
      setShowAssignTypes(false);
    }
  };

  return (
    <>
      <MasterFormStyles />
      {actionBusy && <FullPageLoader label={actionBusy} />}
      <Row>
        <Col xs={12}>
          {/* Match the Leave Management layout: the shared header strip sits
              flat on the page (like every other HR page), and only the tabs +
              body content live inside the bordered .lp-shell card below it.
              Nesting the header inside .lp-shell produced a card-in-card look
              with inconsistent header/content spacing (bug #84). */}
          <div className="rec-page lplan-page">
            <div className="frm-cstrip hr-cstrip mb-3">
              <span className="frm-cstrip-accent" />
              <div className="frm-cstrip-left">
                <div className="frm-cstrip-icon"><i className="ri-calendar-2-line" /></div>
                <div className="min-w-0">
                  <div className="frm-cstrip-title">Leave Plans</div>
                  <div className="frm-cstrip-sub">Configure leave policies for employee groups</div>
                </div>
              </div>
              <button type="button" className="frm-cstrip-back" onClick={() => navigate('/hr/leave')}>
                <i className="ri-arrow-left-line" />
                Back
              </button>
            </div>

            <div className="lp-shell">
            <div className="lp-top-tabs">
              <div className="lp-tabs-row">
                {([
                  { key: 'plans',    label: 'Leave Plans' },
                  { key: 'types',    label: 'Leave Types' },
                  { key: 'balances', label: 'Leave Balances' },
                ] as const).map(t => (
                  <button
                    key={t.key}
                    type="button"
                    className={`lp-top-tab ${topTab === t.key ? 'is-active' : ''}`}
                    onClick={() => setTopTab(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              {topTab === 'plans' && canAdd && (
                <button
                  type="button"
                  className="rec-btn-primary"
                  onClick={() => setShowAddPlan(true)}
                >
                  <i className="ri-add-line" />Add Leave Plan
                </button>
              )}
              {topTab === 'types' && canAdd && (
                <button
                  type="button"
                  className="rec-btn-primary"
                  onClick={() => setShowAddType(true)}
                >
                  <i className="ri-add-line" />Add Leave Type
                </button>
              )}
            </div>

            {loading ? (
              <LeavePlansBodyShimmer />
            ) : topTab === 'plans' ? (
              <div className="lp-body">
                <aside className="lp-sidebar">
                  <div className="lp-search-box">
                    <i className="ri-search-line" />
                    <input
                      type="text"
                      autoComplete="off"
                      placeholder="Search plans..."
                      value={planSearch}
                      onChange={e => setPlanSearch(e.target.value)}
                    />
                    <SearchClear show={planSearch} onClear={() => { setPlanSearch(''); }} />
                  </div>
                  <div className="lp-section-label">
                    <span>LEAVE PLANS</span>
                    {!hasMorePlans && planTotal > 0 && (
                      <span className="lp-plan-count-note">{planTotal} {planTotal === 1 ? 'plan' : 'plans'}</span>
                    )}
                  </div>
                  <div className="lp-plan-list">
                    {filteredPlans.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setActivePlanId(p.id)}
                        className={`lp-plan-item ${p.id === activePlanId ? 'is-active' : ''}`}
                      >
                        <div className="d-flex align-items-center justify-content-between gap-2">
                          <PlanName name={p.name} className="lp-plan-name" />
                          {(p.isDefault || p.inactive) && (
                            <span className="d-inline-flex align-items-center gap-1 flex-shrink-0">
                              {p.isDefault && <span className="lp-default-pill">DEFAULT</span>}
                              {p.inactive && <span className="lp-inactive-pill" title="Marked Inactive in the Leave Plan master">INACTIVE</span>}
                            </span>
                          )}
                        </div>
                        <div className="lp-plan-count">
                          {p.employeeCount} {p.employeeCount === 1 ? 'Employee' : 'Employees'}
                        </div>
                      </button>
                    ))}
                    {/* The sentinel lives INSIDE the scrolling list, so the
                        observer's root is the list itself. rootMargin pulls the
                        next page in 80px early — the rows are there before the
                        scroll reaches the end, rather than after a visible stop.
                        (QA #8) */}
                    {hasMorePlans && (
                      <div ref={loadMoreRef} className="lp-plan-more">
                        {loadingMore
                          ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />Loading more…</>
                          : `${plans.length} of ${planTotal}`}
                      </div>
                    )}
                  </div>
                  {canAdd && (
                    <button
                      type="button"
                      className="lp-new-plan-btn"
                      onClick={() => setShowAddPlan(true)}
                    >
                      {/* Same label as the header button it duplicates, and the
                          same "Add <thing>" form as Add Leave Type — one action
                          should not have two names. */}
                      <i className="ri-add-line" />Add Leave Plan
                    </button>
                  )}
                </aside>

                <main className="lp-main">
                  {!activePlan ? (
                    <div className="text-muted text-center py-5">No plans yet. Click "+ Add Leave Plan" to create one.</div>
                  ) : (
                    <>
                      <div className="lp-main-head">
                        <div className="min-w-0">
                          <h5 className="fw-bold mb-1 d-flex align-items-center gap-2 lp-main-title">
                            <PlanName name={activePlan.name} max={120} />
                            {activePlan.inactive && (
                              <span className="lp-inactive-pill lp-inactive-pill--lg" title="This plan is marked Inactive in the Leave Plan master">
                                <i className="ri-forbid-2-line" /> Inactive
                              </span>
                            )}
                            {activePlanLocked && (
                              <span
                                className="badge d-inline-flex align-items-center gap-1 lvp-locked-chip"
                                style={{ fontWeight: 600 }}
                                title="This plan is fully set up and locked. Clone it to make changes."
                              >
                                <i className="ri-lock-2-line" /> Locked
                              </span>
                            )}
                          </h5>
                          <div className="text-muted fs-13 d-flex align-items-center gap-1">
                            <i className="ri-calendar-line" />
                            Apr – Mar
                          </div>
                        </div>
                        {(canEdit || canDelete || canAdd) && (
                        <div className="hr-acts justify-content-end">
                          {canEdit && !activePlanLocked && (
                            <Tooltip label="Edit plan">
                              <button type="button" className="hr-act hr-act--edit" aria-label="Edit plan" onClick={onEditPlan}>
                                <ActionIcon icon="edit-pencil" />
                              </button>
                            </Tooltip>
                          )}
                          {canEdit && (
                            <Tooltip label={activePlan.isDefault ? 'Already the default plan' : 'Make as default'}>
                              <button type="button" className="hr-act" aria-label="Make as default" onClick={onMakeDefault} disabled={activePlan.isDefault}>
                                <i className={activePlan.isDefault ? 'ri-pushpin-fill' : 'ri-pushpin-line'} />
                              </button>
                            </Tooltip>
                          )}
                          {canAdd && (
                            <Tooltip label="Clone plan">
                              <button type="button" className="hr-act" aria-label="Clone plan" onClick={onClonePlan}>
                                <i className="ri-file-copy-line" />
                              </button>
                            </Tooltip>
                          )}
                          {canDelete && (
                            <Tooltip label={activePlan.isDefault ? "Default plan can't be deleted" : activePlan.employeeCount > 0 ? "Employees are assigned — can't delete this plan" : 'Delete plan'}>
                              <button type="button" className="hr-act" aria-label="Delete plan" onClick={onDeletePlan} disabled={activePlan.isDefault || activePlan.employeeCount > 0}>
                                <ActionIcon icon="trash-svg" />
                              </button>
                            </Tooltip>
                          )}
                        </div>
                        )}
                      </div>

                      <div className="lp-sub-tabs">
                        <span className="lp-sub-tab is-active">Configuration</span>
                      </div>

                      <ConfigurationTab
                        plan={activePlan}
                        locked={activePlanLocked}
                        onAssignTypes={() => setShowAssignTypes(true)}
                        onSetupType={(typeId) => setSetupTypeId(typeId)}
                        onShowGuide={() => setShowGuide(true)}
                        canEdit={canEdit}
                      />
                    </>
                  )}
                </main>
              </div>
            ) : topTab === 'types' ? (
              <LeaveTypesTab
                catalog={catalog}
                total={catalogTotal}
                pageIndex={catalogPage}
                pageSize={catalogPerPage}
                loading={catalogLoading}
                search={catalogSearch}
                onSearchChange={setCatalogSearch}
                onPageChange={setCatalogPage}
                onPageSizeChange={setCatalogPerPage}
                onView={onViewLeaveType}
                onEdit={onEditLeaveType}
                onDelete={onDeleteLeaveType}
                onShowGuide={() => setShowGuide(true)}
                canEdit={canEdit}
                canDelete={canDelete}
              />
            ) : (
              <LeaveBalancesTab />
            )}
            </div>
          </div>
        </Col>
      </Row>

      <AddLeavePlanModal
        isOpen={showAddPlan}
        editing={plans.find(p => p.id === editingPlanId) ?? null}
        onClose={onClosePlanModal}
        onSave={onSavePlan}
      />

      <AddLeaveTypeModal
        isOpen={showAddType}
        editing={editingType}
        onClose={onCloseTypeModal}
        onSave={onSaveLeaveType}
      />

      <AssignLeaveTypesModal
        isOpen={showAssignTypes}
        planName={activePlan?.name ?? ''}
        existingTypeIds={new Set(activePlan?.leaveTypes.map(t => t.id) ?? [])}
        onClose={() => setShowAssignTypes(false)}
        onSave={onAssignTypes}
      />

      <LeaveTypeSetupModal
        isOpen={!!setupTypeId}
        readOnly={activePlanLocked}
        leaveType={activePlan?.leaveTypes.find(t => t.id === setupTypeId) ?? null}
        raisedYears={setupTypeId && activePlan ? (raisedYears[`${activePlan.id}::${setupTypeId}`] ?? []) : []}
        mapped={(activePlan?.employeeCount ?? 0) > 0}
        config={
          setupTypeId && activePlan
            ? typeConfigs[`${activePlan.id}::${setupTypeId}`] ?? defaultLeaveTypeConfig()
            : defaultLeaveTypeConfig()
        }
        onClose={() => setSetupTypeId(null)}
        onChange={(next) => {
          // Update the working draft only. Persistence happens on Save & Next /
          // Save & Close (see onSave) so the footer button can show a spinner
          // and prevent duplicate submissions.
          if (!setupTypeId || !activePlan) return;
          setTypeConfigs(prev => ({
            ...prev,
            [`${activePlan.id}::${setupTypeId}`]: next,
          }));
        }}
        onSave={async (finalize) => {
          if (!setupTypeId || !activePlan) return;
          const next = typeConfigs[`${activePlan.id}::${setupTypeId}`] ?? defaultLeaveTypeConfig();
          // Reject out-of-range quota / carry-forward before hitting the server
          // (bug #64) — days within a year, so 0..365. Throwing keeps the modal
          // open with the spinner off (goNext catches it).
          if (!next.accrual.unlimited) {
            const q = Number(next.accrual.yearlyQuota);
            if (!Number.isFinite(q) || q < 0 || q > 365) {
              toast.error('Invalid leave quota', 'Yearly quota must be between 0 and 365 days.');
              throw new Error('invalid-quota');
            }
            // Per-year rows must each be a valid 0..365 quota (unlimited years skip it).
            const unY = next.accrual.unlimitedYears ?? [];
            const badYear = Object.entries(next.accrual.quotaByYear ?? {}).find(
              ([y, v]) => !unY.includes(y) && (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 365),
            );
            if (badYear) {
              toast.error('Invalid leave quota', `Quota for ${badYear[0]} must be between 0 and 365 days.`);
              throw new Error('invalid-quota');
            }
            // Attendance-based accrual threshold — "for every X days worked in
            // a month" must be 1..31 (bug #65). Only checked when that mode is
            // selected, since the field is hidden/irrelevant otherwise.
            if (next.accrual.mode === 'attendance') {
              const d = Number(next.accrual.attendanceDaysWorked);
              if (!Number.isFinite(d) || d < 1 || d > 31) {
                toast.error('Invalid attendance threshold', 'Days worked in a month must be between 1 and 31.');
                throw new Error('invalid-attendance-days');
              }
            }
            // Extra leave (overdraft) — days beyond balance an employee may take,
            // 1..365 (bug #72). Only enforced when the option is enabled.
            if (next.accrual.employeeOverdraft?.enabled) {
              const od = Number(next.accrual.employeeOverdraft.days);
              if (!Number.isFinite(od) || od < 1 || od > 365) {
                toast.error('Invalid extra leave', 'Extra leave must be between 1 and 365 days.');
                throw new Error('invalid-overdraft');
              }
            }
          }
          const cap = Number(next.yearEnd.carryForwardCap);
          if (Number.isFinite(cap) && (cap < 0 || cap > 365)) {
            toast.error('Invalid carry-forward cap', 'Carry-forward cap must be between 0 and 365 days.');
            throw new Error('invalid-carryforward');
          }
          const quotaLabel = next.accrual.unlimited ? 'Unlimited' : `${next.accrual.yearlyQuota} ${next.accrual.unit}/year`;
          const eoyLabel =
            next.yearEnd.carryForward === 'reset'   ? 'Reset to zero'
            : next.yearEnd.carryForward === 'carry_all' ? 'Carry all forward'
            : `Carry up to ${next.yearEnd.carryForwardCap || 0}`;
          try {
            await leavePlansApi.saveTypeConfig(Number(activePlan.id), Number(setupTypeId), next as any, quotaLabel, eoyLabel, finalize);
            bustEmployeeFormBundle(); // the employee form reads leave plans from its cache
          } catch (err: any) {
            toast.error('Could not save configuration', err?.response?.data?.message || err?.message || 'Please try again.');
            throw err; // keep the modal open + spinner off
          }
          // Reflect the saved setup in the Configuration table. The type only
          // counts as "configured" once the wizard is finalized (Save & Close) —
          // matching the backend is_setup flag — so intermediate section saves
          // just refresh the labels without flipping the status / locking (#63).
          setPlans(prev => prev.map(p => {
            if (p.id !== activePlan.id) return p;
            const leaveTypes = p.leaveTypes.map(t =>
              t.id === setupTypeId
                ? { ...t, configured: finalize ? true : t.configured, quotaLabel, endOfYearLabel: eoyLabel }
                : t
            );
            // Mirror the backend: when this save leaves every assigned type
            // configured, a cloned plan's editable-draft override is cleared so
            // the plan locks (Setup buttons → "Locked"). Bug #61.
            const allConfigured = leaveTypes.length > 0 && leaveTypes.every(t => t.configured);
            return { ...p, leaveTypes, unlocked: allConfigured ? false : p.unlocked };
          }));
        }}
      />

      <ViewLeaveTypeModal
        isOpen={!!viewingTypeId}
        leaveType={catalog.find(c => c.id === viewingTypeId) ?? null}
        onClose={() => setViewingTypeId(null)}
        onEdit={(id) => { setViewingTypeId(null); onEditLeaveType(id); }}
        canEdit={canEdit}
      />

      <GuidanceModal
        isOpen={showGuide}
        onClose={() => setShowGuide(false)}
      />
    </>
  );
}

function ConfigurationTab({
  plan, locked, onAssignTypes, onSetupType, onShowGuide, canEdit,
}: {
  plan: LeavePlan;
  locked: boolean;
  onAssignTypes: () => void;
  onSetupType: (typeId: string) => void;
  onShowGuide: () => void;
  canEdit: boolean;
}) {

  /* The shared table's columns. `locked` and `canEdit` decide the Action cell,
     so they are dependencies — a plan that unlocks must re-render its rows. */
  const configColumns = useMemo<DataTableColumn<any>[]>(() => [
    {
      header: 'Leave Type',
      accessorKey: 'name',
      sortingFn: ciSort,
      meta: { width: '34%', wrap: true },
      cell: info => {
        const t = info.row.original;
        return (
          <div className="d-flex align-items-center gap-2">
            <span className="lp-type-dot" style={{ background: t.color }} />
            <span className="fw-semibold fs-13">{t.name}</span>
            {t.inactive && <span className="lp-inactive-pill" title="Marked Inactive in the Leave Type master">INACTIVE</span>}
          </div>
        );
      },
    },
    {
      header: 'Quota',
      accessorKey: 'quotaLabel',
      cell: info => {
        const t = info.row.original;
        return (
          <span className={t.configured ? 'lp-status-ok' : 'lp-status-todo'}>
            {!t.configured && <i className="ri-error-warning-line" />}
            {t.quotaLabel}
          </span>
        );
      },
    },
    {
      header: 'End of Year',
      accessorKey: 'endOfYearLabel',
      cell: info => {
        const t = info.row.original;
        return (
          <span className={t.configured ? 'lp-status-ok' : 'lp-status-todo'}>
            {!t.configured && <i className="ri-error-warning-line" />}
            {t.endOfYearLabel}
          </span>
        );
      },
    },
    {
      header: 'Action',
      id: 'action',
      enableSorting: false,
      meta: { width: 200, align: 'right' },
      cell: info => {
        const t = info.row.original;
        if (locked) {
          return (
            <span className="d-inline-flex align-items-center gap-2">
              <span className="text-muted fs-13 d-inline-flex align-items-center gap-1"><i className="ri-lock-2-line" /> Locked</span>
              {/* Locked plans are view-only, but users must still be able to
                  review the saved configuration (bug #67). */}
              <button type="button" className="lp-setup-btn" onClick={() => onSetupType(t.id)}>
                <i className="ri-eye-line" /> View
              </button>
            </span>
          );
        }
        return canEdit
          ? <button type="button" className="lp-setup-btn" onClick={() => onSetupType(t.id)}>Setup</button>
          : <span className="text-muted fs-13">—</span>;
      },
    },
  ], [locked, canEdit, onSetupType]);
  return (
    <div className="lp-config">
      <div className="lp-config-actions">
        {canEdit && !locked && (
        <button type="button" className="rec-btn-primary" onClick={onAssignTypes}>
          <i className="ri-add-line" />Assign Leave Type
        </button>
        )}
        {locked && (
        <span
          className="d-inline-flex align-items-center gap-1 px-2 py-1 rounded lvp-locked-chip"
          style={{ fontSize: 12.5, fontWeight: 600 }}
        >
          <i className="ri-lock-2-line" /> This plan is fully set up — view only. Clone it to make changes.
        </span>
        )}
        <span className="lp-help-chip">
          <i className="ri-information-line" />
          Need help configuring?{' '}
          <button
            type="button"
            onClick={onShowGuide}
            className="lp-banner-link"
            style={{ background: 'none', border: 'none', padding: 0, textDecoration: 'underline', fontWeight: 600, cursor: 'pointer' }}
          >
            Check the guide here.
          </button>
        </span>
      </div>

      <DataTable<any>
        data={plan.leaveTypes}
        columns={configColumns}
        title="Configuration"
        subtitle="Quota and year-end rule for each leave type on this plan"
        accent="violet"
        minWidth={760}
        /* Grow the rows to fill the panel height instead of hugging the data,
           so a short list doesn't leave a big blank below the table. */
        fitToViewport
        autoFitRows
        fillToFooter
        pageSize={10}
        emptyMessage="No leave types yet — use “+ Assign Leave Type” to configure categories for this plan."
      />    </div>
  );
}

type CatalogType = {
  id: string;
  name: string;
  type: string;
  isPaid: 'Paid' | 'Unpaid';
  code: string;
  initials: string;
  bg: string;
  fg: string;
  accent: string;
  group: 'regular' | 'incidental';
  inactive?: boolean;
};

function LeaveTypesTab({
  catalog, total, pageIndex, pageSize, loading, search, onSearchChange, onPageChange, onPageSizeChange,
  onView, onEdit, onDelete, onShowGuide, canEdit, canDelete,
}: {
  catalog: CatalogType[];
  total: number;
  pageIndex: number;
  pageSize: number;
  loading: boolean;
  search: string;
  onSearchChange: (v: string) => void;
  onPageChange: (i: number) => void;
  onPageSizeChange: (n: number) => void;
  onView: (id: string) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onShowGuide: () => void;
  canEdit: boolean;
  canDelete: boolean;
}) {
  /* `catalog` is already the page the server returned for this search, so the
     grouping below only orders what is in hand — it no longer filters. Search
     runs server-side: filtering here would have searched the current page
     only, which reads as "the type exists but cannot be found". */
  const regular     = catalog.filter(t => t.group === 'regular');
  const incidental  = catalog.filter(t => t.group === 'incidental');
  /* Paged over both groups at once. The divider is not a row in here — it is
     drawn from the page's own contents below, so it travels with the first
     incidental type wherever that lands. */
  const allTypes  = [...regular, ...incidental];

  /* The shared table's columns. The old markup injected a STATUTORY /
     INCIDENTAL divider row between the two groups; TanStack cannot emit a row
     between data rows, so the grouping is a sortable column now — the
     information is kept, the separator line is not. */
  const typeColumns = useMemo<DataTableColumn<CatalogType>[]>(() => [
    {
      header: 'Name',
      accessorKey: 'name',
      sortingFn: ciSort,
      meta: { width: '34%', wrap: true },
      cell: info => {
        const t = info.row.original;
        return (
          <div className="d-flex align-items-center gap-2">
            <span className="lp-code-pill" style={{ ['--pill-bg' as string]: t.bg, ['--pill-fg' as string]: t.fg, ['--pill-accent' as string]: t.accent } as CSSProperties}>{t.initials}</span>
            <span className="fw-semibold fs-13">{t.name}</span>
          </div>
        );
      },
    },
    {
      header: 'Status',
      id: 'status',
      accessorFn: (t: CatalogType) => (t.inactive ? 'Inactive' : 'Active'),
      meta: { width: 110, align: 'center' },
      cell: info => (info.row.original.inactive
        ? <span className="lp-inactive-pill" title="Marked Inactive in the Leave Type master">INACTIVE</span>
        : <span className="lp-active-pill">ACTIVE</span>),
    },
    {
      header: 'Type',
      accessorKey: 'type',
      sortingFn: ciSort,
      cell: info => <span className="fs-13 text-muted">{String(info.getValue() ?? '')}</span>,
    },
    {
      header: 'Group',
      accessorKey: 'group',
      sortingFn: ciSort,
      meta: { width: 130 },
      cell: info => (
        <span className="fs-13 text-muted text-capitalize">{String(info.getValue() ?? '—')}</span>
      ),
    },
    {
      header: 'Is Paid',
      accessorKey: 'isPaid',
      meta: { width: 110, align: 'center' },
      cell: info => {
        const t = info.row.original;
        return (
          <span className={`rec-pill lp-pay-pill ${t.isPaid === 'Paid' ? 'is-paid' : 'is-unpaid'}`}>{t.isPaid}</span>
        );
      },
    },
    {
      header: 'Code',
      accessorKey: 'code',
      sortingFn: ciSort,
      meta: { width: 100, align: 'center' },
      cell: info => {
        const t = info.row.original;
        return (
          <span className="lp-code-pill" style={{ ['--pill-bg' as string]: t.bg, ['--pill-fg' as string]: t.fg, ['--pill-accent' as string]: t.accent } as CSSProperties}>{t.code}</span>
        );
      },
    },
    {
      header: 'Actions',
      id: 'actions',
      enableSorting: false,
      meta: { width: 150, align: 'right' },
      cell: info => {
        const t = info.row.original;
        return (
          <div className="hr-acts justify-content-end">
            <Tooltip label="View details">
              <button type="button" className="hr-act" aria-label="View" onClick={() => onView(t.id)}>
                <i className="ri-eye-line" />
              </button>
            </Tooltip>
            {canEdit && (
              <Tooltip label="Edit leave type">
                <button type="button" className="hr-act hr-act--edit" aria-label="Edit" onClick={() => onEdit(t.id)}>
                  <ActionIcon icon="edit-pencil" />
                </button>
              </Tooltip>
            )}
            {canDelete && (
              <Tooltip label="Delete leave type">
                <button type="button" className="hr-act" aria-label="Delete" onClick={() => onDelete(t.id)}>
                  <ActionIcon icon="trash-svg" />
                </button>
              </Tooltip>
            )}
          </div>
        );
      },
    },
  ], [onView, onEdit, onDelete, canEdit, canDelete]);
  return (
    <div className="lp-types-pane">
      <div className="lp-info-banner-blue">
        <i className="ri-information-line" />
        Setting up new leave plans or types?{' '}
        <button
          type="button"
          onClick={onShowGuide}
          className="lp-banner-link"
          style={{ background: 'none', border: 'none', padding: 0, textDecoration: 'underline', fontWeight: 600, cursor: 'pointer' }}
        >
          Here's a quick guide to get you started!
        </button>
      </div>

      <DataTable<CatalogType>
        data={allTypes}
        columns={typeColumns}
        title="Leave types"
        subtitle="The types your organisation uses"
        /* Same header as the Leave Balances table below and the Master list,
           so the three leave tables number their rows alike. (QA #146) */
        serial={{ header: 'Sr. No.' }}
        accent="violet"
        /* 980 + the 56px serial column, so the other columns keep the width
           they had rather than the name column absorbing it. */
        minWidth={1036}
        /* Default 10 rows; raising rows-per-page scrolls inside the body
           (floor 10), and a short list fills to the footer. */
        fitToViewport
        autoFitRows
        fillToFooter
        pageSize={pageSize}
        loading={loading}
        /* One page per request. The grid showed ten rows and the screen had
           fetched every type to do it; the master endpoint pages, so it asks
           for the ten it draws. */
        serverPagination={{
          total,
          pageIndex,
          onPageChange,
          onPageSizeChange,
        }}
        searchValue={search}
        onSearchChange={onSearchChange}
        searchPlaceholder="Search leave types..."
        emptyMessage="No leave types match your search"
      />
    </div>
  );
}


function LeaveBalancesTab() {
  const [data, setData] = useState<ApiLeaveBalancesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  // DataTable owns the search input and debounces it before calling back, so
  // this value is already settled — no second debounce of our own.
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('All');
  const [location, setLocation] = useState('All');
  // Balances reset each calendar year; default to the current one, selectable.
  const [year, setYear] = useState<number>(() => new Date().getFullYear());
  /* Server-side paging. The grid shows ten rows and the endpoint used to
     return EVERY employee on every plan, balances computed for all of them,
     on each open, year change, refresh and search keystroke. Department moved
     to the server with it: filtering by name in the browser only worked while
     the browser held the whole roster. (#173 / #184-186) */
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(10);

  // Any change to what is being asked for starts again at the first page,
  // otherwise a narrower filter can land on a page that no longer exists.
  useEffect(() => { setPageIndex(0); }, [location, department, search, year, pageSize]);

  const refetch = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await leaveBalancesApi.fetch({
        department: department === 'All' ? undefined : department,
        location: location === 'All' ? undefined : location,
        search: search.trim() || undefined,
        year,
        page: pageIndex + 1,
        per_page: pageSize,
      });
      setData(resp);
    } catch (err) {
      console.warn('[LeaveBalancesTab] fetch failed', err);
      setData({ columns: [], employees: [], total: 0, filters: { departments: [], locations: [] } });
    } finally {
      setLoading(false);
    }
  }, [department, location, search, year, pageIndex, pageSize]);

  useEffect(() => { refetch(); }, [refetch]);

  /* The server already filtered and paged; this is one page, in Employee ID
     order (bug #10). Sorting here would only reorder the page, not the list. */
  const filteredRows = useMemo(() => {
    if (!data) return [];
    return [...data.employees].sort((a, b) => a.id - b.id);
  }, [data]);

  const accentFor = (id: number) => {
    const palette = ['#7c5cfc', '#0ab39c', '#f7b84b', '#f06548', '#0ea5e9', '#e83e8c', '#0c63b0', '#22c55e'];
    return palette[id % palette.length];
  };
  const initialsOf = (name: string) =>
    name.split(/\s+/).filter(Boolean).map(s => s[0]).join('').slice(0, 2).toUpperCase() || '?';

  const DEPT_OPTS = [{ value: 'All', label: 'Department' }, ...(data?.filters.departments ?? []).map(v => ({ value: v, label: v }))];
  const LOC_OPTS  = [{ value: 'All', label: 'Location'   }, ...(data?.filters.locations   ?? []).map(v => ({ value: v, label: v }))];

  /* Fixed identity columns + one per leave type. The type columns are
     data-driven, so the list is rebuilt whenever the server's column set
     changes. Each balance cell is looked up BY leave_type_id rather than by
     position — `balances` is parallel to `columns` today, but keying on the id
     means a row that is short an entry renders a dash instead of shifting every
     later column one place left. */
  const balanceColumns = useMemo<DataTableColumn<ApiLeaveBalanceRow>[]>(() => {
    const cols: DataTableColumn<ApiLeaveBalanceRow>[] = [
      {
        id: 'name',
        header: 'Employee Name',
        accessorFn: r => r.name,
        meta: { width: 240, wrap: true },
        cell: info => {
          const e = info.row.original;
          const accent = accentFor(e.id);
          return (
            <div className="d-flex align-items-center gap-2">
              <span
                className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0"
                style={{ width: 30, height: 30, fontSize: 11, background: `linear-gradient(135deg, ${accent}, ${accent}cc)` }}
              >
                {initialsOf(e.name)}
              </span>
              <div>
                <span className="lp-emp-name d-block fs-13 fw-semibold">{e.name}</span>
                <span className="text-muted" style={{ fontSize: 11 }}>{e.designation || e.plan_name || ''}</span>
              </div>
            </div>
          );
        },
      },
      {
        id: 'emp_code',
        header: 'Emp No.',
        accessorFn: r => r.emp_code,
        meta: { width: 110 },
        cell: info => <span className="lp-emp-link fs-13">{info.getValue()}</span>,
      },
      {
        id: 'location',
        header: 'Location',
        accessorFn: r => r.location ?? '',
        meta: { width: 140 },
        cell: info => {
          const v = String(info.getValue() ?? '');
          return v
            ? <span className="fs-13 text-muted"><i className="ri-map-pin-line me-1" />{v}</span>
            : <span className="text-muted">—</span>;
        },
      },
    ];

    for (const c of data?.columns ?? []) {
      cols.push({
        id: `lt_${c.leave_type_id}`,
        header: c.name,
        /* Sort on consumption ratio, so "who has burned the most of this leave
           type" is one header click. Rows the type doesn't apply to sort last
           (-1); unlimited never has a ratio, so it sorts last too. */
        accessorFn: r => {
          const b = r.balances.find(x => x.leave_type_id === c.leave_type_id);
          if (!b || !b.applies || b.unlimited || !b.quota) return -1;
          return b.used / b.quota;
        },
        meta: { width: 170 },
        cell: info => {
          const b = info.row.original.balances.find(x => x.leave_type_id === c.leave_type_id);
          if (!b || !b.applies) return <span className="text-muted">—</span>;
          if (b.unlimited) {
            return (
              <span className="rec-pill lvp-unlimited-pill" style={{ fontSize: 10.5 }}>
                <i className="ri-infinity-line me-1" />Unlimited
              </span>
            );
          }
          if (b.quota === 0) return <span className="text-muted">Not Setup</span>;
          const pct = Math.min(100, Math.round((b.used / b.quota) * 100));
          const tone = pct >= 100 ? '#dc2626' : pct >= 70 ? '#f59e0b' : '#7c5cfc';
          return (
            <div className="lp-balance-cell">
              <div className="d-flex align-items-center justify-content-between">
                <span className="fw-semibold fs-13">{b.used}/{b.quota}</span>
                <span className="text-muted" style={{ fontSize: 10.5 }}>{pct}%</span>
              </div>
              <span className="lp-balance-track">
                <span className="lp-balance-fill" style={{ width: `${pct}%`, background: tone }} />
              </span>
            </div>
          );
        },
      });
    }
    return cols;
  }, [data?.columns]);

  /* Department and Location as FACETS, not two selects parked in the toolbar.
     'All' is this screen's way of saying "no filter", and the filter modal
     says that with an empty string — so the two are mapped at the boundary
     rather than changing what the query expects. */
  const balanceFacets = useMemo(() => [
    {
      key: 'department',
      label: 'Department',
      icon: 'ri-building-2-line',
      options: (data?.filters.departments ?? []).map(v => ({ value: v, label: v })),
    },
    {
      key: 'location',
      label: 'Location',
      icon: 'ri-map-pin-line',
      options: (data?.filters.locations ?? []).map(v => ({ value: v, label: v })),
    },
  ], [data?.filters.departments, data?.filters.locations]);

  const balancesToolbarActions = (
    <>
      <MasterSelect
        value={String(year)}
        options={Array.from({ length: 5 }, (_, i) => new Date().getFullYear() + 1 - i).map(y => ({ value: String(y), label: String(y) }))}
        onChange={v => setYear(Number(v))}
        fitWidth
      />
      <MasterFilterButton
        title="Filter Leave Balances"
        facets={balanceFacets}
        value={{
          department: department === 'All' ? '' : department,
          location:   location   === 'All' ? '' : location,
        }}
        onApply={next => {
          setDepartment((next.department as string) || 'All');
          setLocation((next.location as string) || 'All');
        }}
      />
      <button type="button" className="lp-icon-btn" aria-label="Refresh" onClick={refetch} title="Refresh">
        <i className="ri-refresh-line" />
      </button>
    </>
  );

  return (
    <div className="lp-balances-pane">
      {/* Shared list table — search box, sortable headers, rows-per-page pager
          and card chrome all come from the component, so this list looks and
          behaves like every other list in the app. Search stays SERVER-side:
          passing onSearchChange puts DataTable in controlled mode, which
          disables its own client-side global filter (see DataTable), so the
          rows are filtered once, by the API. */}
      <DataTable<ApiLeaveBalanceRow>
        data={filteredRows}
        columns={balanceColumns}
        /* Names the list in the toolbar's left half. Without it the search and
           the two filters sat alone on the right and the band read as
           unfinished — the same reason <DataTable> grew these props. */
        title="Leave Balances"
        subtitle="Every employee, with their per-type quota and consumption"
        serial={{ header: 'Sr. No.' }}
        accent="violet"
        /* Default 10 rows; raise rows-per-page to scroll inside the body, and a
           short list fills to the footer — consistent with the other leave tabs.
           (Supersedes #125's hug-rows: the newer fillToFooter leaves plain
           whitespace below the rows, not the empty-table band #125 removed.) */
        fitToViewport
        autoFitRows
        fillToFooter
        pageSize={pageSize}
        /* One page per request. autoFitRows also reports its measured size
           through onPageSizeChange, so resizing the window refetches at the
           size it can actually show rather than re-slicing a roster the
           browser no longer holds. */
        serverPagination={{
          total: data?.total ?? filteredRows.length,
          pageIndex,
          onPageChange: setPageIndex,
          onPageSizeChange: setPageSize,
        }}
        /* 3 identity columns + a variable number of leave-type columns; below
           this the wrapper scrolls sideways rather than crushing the bars. */
        /* Base drops with the fixed columns the CSS hides below (see
           .lplan-page in recruitment.css), so the table stops reserving width
           for columns that are no longer on screen. The per-leave-type part
           stays: those balances ARE the table, and scrolling to reach one beats
           hiding it. */
        minWidth={(window.innerWidth <= 900 ? 400 : window.innerWidth <= 1200 ? 560 : 720)
          + (data?.columns.length ?? 0) * 170}
        loading={loading}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search employees…"
        toolbarActions={balancesToolbarActions}
        emptyMessage={
          <>
            <i className="ri-team-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
            {data && data.employees.length === 0
              ? 'No employees are assigned to a leave plan yet.'
              : 'No employees match your filters'}
          </>
        }
      />
    </div>
  );
}

function LeavePlansBodyShimmer() {
  const card: CSSProperties = { border: '1px solid var(--vz-border-color)', borderRadius: 12, padding: '10px 12px' };
  return (
    // Match the 20px side gutter of the tabs/body so the skeleton doesn't touch
    // the shell border; top/bottom padding keeps it clear of the tabs underline.
    <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', padding: '16px 20px 20px' }}>
      <aside style={{ width: 280, flexShrink: 0 }}>
        <Shimmer height={36} radius={10} style={{ marginBottom: 14 }} />
        <Shimmer height={10} width={90} style={{ marginBottom: 12 }} />
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} style={{ ...card, marginBottom: 8 }}>
            <Shimmer height={13} width="70%" style={{ marginBottom: 8 }} />
            <Shimmer height={10} width="40%" />
          </div>
        ))}
      </aside>
      <section style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <Shimmer width={44} height={44} radius={12} />
          <div style={{ flex: 1 }}>
            <Shimmer height={16} width={180} style={{ marginBottom: 8 }} />
            <Shimmer height={11} width={120} />
          </div>
          <Shimmer width={130} height={36} radius={10} />
        </div>
        <Shimmer height={40} radius={8} style={{ marginBottom: 14 }} />
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 12px', borderBottom: '1px solid var(--vz-border-color)' }}>
            <Shimmer width={32} height={32} radius={8} />
            <div style={{ flex: 1 }}><Shimmer height={13} width="50%" /></div>
            <Shimmer width={80} height={20} radius={999} />
            <Shimmer width={60} height={20} radius={999} />
          </div>
        ))}
      </section>
    </div>
  );
}

function ViewLeaveTypeModal({
  isOpen, leaveType, onClose, onEdit, canEdit,
}: {
  isOpen: boolean;
  leaveType: CatalogType | null;
  onClose: () => void;
  onEdit: (id: string) => void;
  canEdit: boolean;
}) {
  if (!leaveType) return null;
  const t = leaveType;
  return (
    <Modal isOpen={isOpen} toggle={onClose} centered size="md" backdrop="static" modalClassName="rec-form-modal" contentClassName="rec-form-content border-0">
      <ModalBody className="p-0">
        <div className="rec-form-header" style={{ padding: '14px 22px 12px' }}>
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-2">
              <span style={{ width: 38, height: 38, borderRadius: 10, background: 'rgba(255,255,255,0.18)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                <i className="ri-eye-line" style={{ color: '#fff', fontSize: 16 }} />
              </span>
              <div>
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17, lineHeight: 1.2 }}>
                  Leave Type Details
                </h5>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', marginTop: 1 }}>
                  Read-only view of "{t.name}"
                </div>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="rec-close-btn d-inline-flex align-items-center justify-content-center">
              <i className="ri-close-line" style={{ fontSize: 17 }} />
            </button>
          </div>
        </div>

        <div className="rec-form-body" style={{ padding: '18px 22px' }}>
          <div className="d-flex align-items-center gap-2 mb-3">
            <span className="lp-code-pill" style={{ ['--pill-bg' as string]: t.bg, ['--pill-fg' as string]: t.fg, ['--pill-accent' as string]: t.accent, fontSize: 13, padding: '4px 10px' } as CSSProperties}>{t.initials}</span>
            <h5 className="fw-bold mb-0" style={{ fontSize: 16 }}>{t.name}</h5>
          </div>

          <Row className="g-3">
            <Col md={6}>
              <div className="text-muted" style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.4 }}>CATEGORY</div>
              <div className="fw-semibold" style={{ fontSize: 13 }}>{t.type}</div>
            </Col>
            <Col md={6}>
              <div className="text-muted" style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.4 }}>SHORT CODE</div>
              <div className="fw-semibold" style={{ fontSize: 13 }}>{t.code}</div>
            </Col>
            <Col md={6}>
              <div className="text-muted" style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.4 }}>IS PAID</div>
              <span className={`rec-pill lp-pay-pill ${t.isPaid === 'Paid' ? 'is-paid' : 'is-unpaid'}`}>
                {t.isPaid}
              </span>
            </Col>
            <Col md={6}>
              <div className="text-muted" style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.4 }}>GROUP</div>
              <div className="fw-semibold text-capitalize" style={{ fontSize: 13 }}>{t.group}</div>
            </Col>
          </Row>
        </div>

        <div className="rec-form-footer">
          <span className="hint">Catalog entry — open Edit to change values</span>
          <div className="d-flex gap-2">
            <button type="button" className="rec-btn-ghost" onClick={onClose}>Close</button>
            {canEdit && (
            <button type="button" className="rec-btn-primary" onClick={() => onEdit(t.id)}>
              <i className="ri-pencil-line" />Edit
            </button>
            )}
          </div>
        </div>
      </ModalBody>
    </Modal>
  );
}

function GuidanceModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  return (
    <Modal isOpen={isOpen} toggle={onClose} centered size="md" backdrop="static" modalClassName="rec-form-modal" contentClassName="rec-form-content border-0">
      <ModalBody className="p-0">
        <div className="rec-form-header" style={{ padding: '14px 22px 12px' }}>
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-2">
              <span style={{ width: 38, height: 38, borderRadius: 10, background: 'rgba(255,255,255,0.18)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                <i className="ri-question-line" style={{ color: '#fff', fontSize: 16 }} />
              </span>
              <div>
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17, lineHeight: 1.2 }}>
                  Leave Setup — Quick Guide
                </h5>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', marginTop: 1 }}>
                  How leave types and plans fit together
                </div>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="rec-close-btn d-inline-flex align-items-center justify-content-center">
              <i className="ri-close-line" style={{ fontSize: 17 }} />
            </button>
          </div>
        </div>

        <div className="rec-form-body" style={{ padding: '18px 22px' }}>
          <ol style={{ paddingLeft: 18, marginBottom: 0 }}>
            <li className="mb-3">
              <div className="fw-bold" style={{ fontSize: 13 }}>1. Define your Leave Types</div>
              <div className="text-muted" style={{ fontSize: 12.5 }}>
                Open the <strong>Leave Types</strong> tab and add every kind of leave your branch uses (Sick, Casual, Maternity, etc.). Each type carries a name, short code, paid/unpaid flag, and category (Regular, Incident based, Compensatory offs, Unpaid).
              </div>
            </li>
            <li className="mb-3">
              <div className="fw-bold" style={{ fontSize: 13 }}>2. Create one or more Leave Plans</div>
              <div className="text-muted" style={{ fontSize: 12.5 }}>
                A plan groups together the leave types that apply to a set of employees (e.g. "Plan for Executives"). Decide when its calendar year starts — a fixed month or each employee's joining date.
              </div>
            </li>
            <li className="mb-3">
              <div className="fw-bold" style={{ fontSize: 13 }}>3. Assign types and configure each one</div>
              <div className="text-muted" style={{ fontSize: 12.5 }}>
                Inside a plan, click <strong>+ Assign Leave Type</strong> to attach types from your catalog. Then click <strong>Setup</strong> on each row to configure quota, accrual, application rules, approval chain, year-end behaviour, probation rules and notice-period handling.
              </div>
            </li>
            <li className="mb-3">
              <div className="fw-bold" style={{ fontSize: 13 }}>4. One plan can be the Default</div>
              <div className="text-muted" style={{ fontSize: 12.5 }}>
                The plan flagged DEFAULT is auto-applied to new joiners. Use the 3-dot menu on the plan header to mark a plan as default, clone it, or delete it.
              </div>
            </li>
            <li>
              <div className="fw-bold" style={{ fontSize: 13 }}>5. Track balances</div>
              <div className="text-muted" style={{ fontSize: 12.5 }}>
                The <strong>Leave Balances</strong> tab shows every employee with their per-type quota and consumption. Filter by department or location and search by name to drill in.
              </div>
            </li>
          </ol>
        </div>

        <div className="rec-form-footer">
          <span className="hint">Need more? Email your HR admin or check the docs.</span>
          <button type="button" className="rec-btn-primary" onClick={onClose}>Got it</button>
        </div>
      </ModalBody>
    </Modal>
  );
}

function AddLeavePlanModal({
  isOpen, editing, onClose, onSave,
}: {
  isOpen: boolean;
  editing: LeavePlan | null;
  onClose: () => void;
  onSave: (plan: Omit<LeavePlan, 'id' | 'employees' | 'employeeCount' | 'leaveTypes'>) => Promise<Record<string, string> | null | void>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [showDescription, setShowDescription] = useState(false);
  const [calendarStart, setCalendarStart] = useState<CalendarStart>('joining_date');
  const [showSystemPolicy, setShowSystemPolicy] = useState(true);
  const [isDefault, setIsDefault] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const clearErr = (k: string) => setErrors(prev => { if (!prev[k]) return prev; const n = { ...prev }; delete n[k]; return n; });

  const reset = () => {
    setName(''); setDescription(''); setShowDescription(false);
    setCalendarStart('joining_date');
    setShowSystemPolicy(true); setIsDefault(false);
    setErrors({}); setSaving(false);
  };

  useEffect(() => {
    if (!isOpen) return;
    setErrors({}); setSaving(false);
    if (editing) {
      setName(editing.name);
      setDescription(editing.description ?? '');
      setShowDescription(!!editing.description);
      setCalendarStart(editing.calendarStart);
      setShowSystemPolicy(editing.showSystemPolicy);
      setIsDefault(!!editing.isDefault);
    } else {
      reset();
    }
  }, [isOpen, editing]);

  const handleSave = async () => {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Leave plan name is required';
    /* A plan name is a label people pick from a dropdown. (#126) There was no
       format rule at all — "12345" and "@#$%" both saved with nothing said.
       Letters, numbers, spaces and hyphens only, and at least one LETTER, so a
       purely numeric or symbol-only name is refused while "Leave Plan 2026" and
       "Executives - Senior" still work. Same rule as the holiday group name
       (#58) and kept identical to LeavePlanController so the form and the API
       cannot disagree. */
    else if (!/^(?=.*\p{L})[\p{L}\p{N} \-]+$/u.test(name.trim())) {
      errs.name = 'Leave plan name must include at least one letter, and can only contain letters, numbers, spaces and hyphens';
    }
    if (Object.keys(errs).length) { setErrors(errs); return; }

    setSaving(true);
    const serverErrs = await onSave({
      name: name.trim(),
      description: description.trim() || undefined,
      calendarStart,
      startDate: undefined,
      showSystemPolicy,
      isDefault,
    });
    setSaving(false);
    if (serverErrs && Object.keys(serverErrs).length) { setErrors(serverErrs); return; }
    reset();
  };

  /* While the save is in flight the whole popup is frozen (#107): the fields
     below sit in a disabled <fieldset>, and closing is refused here so neither
     the X, Cancel, ESC nor the backdrop can abandon a request that is already
     on its way to the server — reopening would then show a stale form while
     the plan quietly got created. Mirrors the read-only fieldset used by the
     leave-type Setup wizard. */
  const handleClose = () => { if (saving) return; reset(); onClose(); };

  return (
    <Modal
      isOpen={isOpen}
      toggle={handleClose}
      centered
      size="lg"
      backdrop="static"
      keyboard={!saving}
      modalClassName="rec-form-modal"
      contentClassName="rec-form-content border-0"
    >
      <ModalBody className="p-0">
        <div className="rec-form-header" style={{ padding: '14px 22px 12px' }}>
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-2">
              <span
                style={{
                  width: 32, height: 32, borderRadius: 8,
                  background: 'rgba(255,255,255,0.18)',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <i className={editing ? 'ri-pencil-line' : 'ri-calendar-2-line'} style={{ color: '#fff', fontSize: 16 }} />
              </span>
              <div>
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17, lineHeight: 1.2 }}>
                  {editing ? 'Edit Leave Plan' : 'Add Leave Plan'}
                </h5>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', marginTop: 1 }}>
                  {editing ? `Update "${editing.name}"` : 'Create a new leave policy group'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              disabled={saving}
              aria-label="Close"
              className="rec-close-btn d-inline-flex align-items-center justify-content-center"
              style={saving ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
            >
              <i className="ri-close-line" style={{ fontSize: 17 }} />
            </button>
          </div>
        </div>

        {/* A disabled <fieldset> neutralises every native control inside it in
            one go; pointer-events covers anything non-native, and the dimming
            makes the frozen state visible rather than merely unresponsive. */}
        <fieldset
          disabled={saving}
          style={{
            border: 0, padding: 0, margin: 0, minInlineSize: 'auto',
            ...(saving ? { pointerEvents: 'none', opacity: 0.6 } : {}),
          }}
        >
        <div className="rec-form-body">
          <div className="rec-form-section">
            <div className="rec-form-section-head">
              <span
                className="rec-form-section-icon"
                style={{
                  background: 'linear-gradient(135deg,#5b3fd1 0%,#7c5cfc 50%,#a78bfa 100%)',
                  color: '#fff',
                  boxShadow: '0 4px 12px rgba(124,92,252,0.35), inset 0 1px 0 rgba(255,255,255,0.30)',
                }}
              >
                <i className="ri-shield-user-line" style={{ fontSize: 18 }} />
              </span>
              <div>
                <p className="rec-form-section-title">Section 1 · Plan Identity</p>
                <p className="rec-form-section-sub">A short name and optional description help HR pick the right plan.</p>
              </div>
            </div>
            <Row className="g-2">
              <Col md={12}>
                <label className="rec-form-label">Leave Plan Name<span className="req">*</span></label>
                <input
                  type="text"
                  className={`rec-input${errors.name ? ' is-invalid' : ''}`}
                  placeholder="e.g. Leave plan for Executives"
                  value={name}
                  onChange={e => { setName(e.target.value); clearErr('name'); }}
                />
                {errors.name && <div className="rec-error"><i className="ri-error-warning-line" />{errors.name}</div>}
              </Col>
              <Col md={12}>
                {showDescription ? (
                  <>
                    <label className="rec-form-label">Description</label>
                    <textarea
                      className="rec-input rec-textarea"
                      rows={2}
                      placeholder="What's this plan for?"
                      value={description}
                      onChange={e => setDescription(e.target.value)}
                    />
                  </>
                ) : (
                  <button
                    type="button"
                    className="rec-btn-ghost"
                    style={{ marginTop: 4 }}
                    onClick={() => setShowDescription(true)}
                  >
                    <i className="ri-add-line" />Add description
                  </button>
                )}
              </Col>
            </Row>
          </div>

          <div className="rec-form-section">
            <div className="rec-form-section-head">
              <span
                className="rec-form-section-icon"
                style={{
                  background: 'linear-gradient(135deg,#a4661c 0%,#f59e0b 50%,#fbbf24 100%)',
                  color: '#fff',
                  boxShadow: '0 4px 12px rgba(245,158,11,0.35), inset 0 1px 0 rgba(255,255,255,0.30)',
                }}
              >
                <i className="ri-calendar-event-line" style={{ fontSize: 18 }} />
              </span>
              <div>
                <p className="rec-form-section-title">Section 2 · Calendar Year</p>
                <p className="rec-form-section-sub">When does this plan's leave cycle reset?</p>
              </div>
            </div>
            <Row className="g-2">
              <Col md={12}>
                <label className={`lp-radio-card ${calendarStart === 'joining_date' ? 'is-active' : ''}`}>
                  <input
                    type="radio"
                    name="calendar-start"
                    checked={calendarStart === 'joining_date'}
                    onChange={() => setCalendarStart('joining_date')}
                  />
                  <div className="flex-grow-1">
                    <div className="fw-semibold" style={{ fontSize: 13 }}>From employee joining date</div>
                    <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      The calendar year for the employee will start from the date of their joining and end on their work anniversary.
                    </div>
                  </div>
                </label>
              </Col>
            </Row>
          </div>

        </div>
        </fieldset>

        <div className="rec-form-footer">
          <span className="hint" />
          <div className="d-flex gap-2">
            <button
              type="button"
              className="rec-btn-primary"
              onClick={handleSave}
              disabled={saving}
            >
              <i className={saving ? 'ri-loader-4-line' : (editing ? 'ri-save-line' : 'ri-save-3-line')} style={saving ? { animation: 'spin 1s linear infinite' } : undefined} />
              {saving ? (editing ? 'Updating…' : 'Saving…') : (editing ? 'Update Plan' : 'Save Plan')}
            </button>
            {saving && <FullPageLoader label={editing ? 'Updating leave plan…' : 'Saving leave plan…'} />}
          </div>
        </div>
      </ModalBody>
    </Modal>
  );
}

function AddLeaveTypeModal({
  isOpen, editing, onClose, onSave,
}: {
  isOpen: boolean;
  editing: CatalogType | null;
  onClose: () => void;
  onSave: (t: Omit<CatalogType, 'id' | 'initials' | 'bg' | 'fg' | 'accent'>) => Promise<Record<string, string> | null | void>;
}) {
  const [name, setName]   = useState('');
  const [type, setType]   = useState<string>('Regular');
  const [isPaid, setIsPaid] = useState<'Paid' | 'Unpaid'>('Paid');
  const [code, setCode]   = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const clearErr = (k: string) => setErrors(prev => { if (!prev[k]) return prev; const n = { ...prev }; delete n[k]; return n; });

  useEffect(() => {
    if (!isOpen) return;
    setErrors({}); setSaving(false);
    if (editing) {
      setName(editing.name);
      setType(editing.type);
      setIsPaid(editing.isPaid);
      setCode(editing.code);
    } else {
      setName(''); setType('Regular'); setIsPaid('Paid'); setCode('');
    }
  }, [isOpen, editing]);

  const reset = () => { setName(''); setType('Regular'); setIsPaid('Paid'); setCode(''); setErrors({}); setSaving(false); };
  /* Frozen while the save/update is in flight (#106) — same rule as the Add
     Leave Plan popup: closing is refused so neither the X, Cancel, ESC nor the
     backdrop can abandon a request already on its way to the server. */
  const handleClose = () => { if (saving) return; reset(); onClose(); };

  // 'Unpaid' is intentionally NOT a category — Paid/Unpaid is set by the
  // Compensation section below, so it would be a redundant/contradictory choice.
  const TYPE_OPTIONS = ['Regular', 'Compensatory offs', 'Incident based'];
  const group: CatalogType['group'] = type === 'Incident based' ? 'incidental' : 'regular';

  const handleSave = async () => {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Leave type name is required';
    // Reject names made of / containing special characters — must hold at least
    // one letter and stay within a conservative name charset. Mirrors the
    // backend `leave_type.name` pattern so the two layers agree.
    else if (!/^(?=.*[A-Za-z])[A-Za-z0-9 .,\-&()'/]+$/.test(name.trim()))
      errs.name = "Leave Type Name cannot contain special characters (only letters, numbers, spaces and . , - & ( ) / ' are allowed)";
    if (!code.trim()) errs.short_code = 'Code is required';
    else if (!/^[A-Z0-9]+$/.test(code.trim().toUpperCase())) errs.short_code = 'Only letters and numbers are allowed (no spaces or special characters)';
    if (Object.keys(errs).length) { setErrors(errs); return; }

    setSaving(true);
    const serverErrs = await onSave({
      name: name.trim(),
      type,
      isPaid: type === 'Unpaid' ? 'Unpaid' : isPaid,
      code: code.trim().toUpperCase(),
      group,
    });
    setSaving(false);
    if (serverErrs && Object.keys(serverErrs).length) { setErrors(serverErrs); return; }
    reset();
  };

  return (
    <Modal
      isOpen={isOpen}
      toggle={handleClose}
      centered
      size="lg"
      backdrop="static"
      keyboard={!saving}
      modalClassName="rec-form-modal"
      contentClassName="rec-form-content border-0"
    >
      <ModalBody className="p-0">
        <div className="rec-form-header" style={{ padding: '14px 22px 12px' }}>
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-2">
              <span
                style={{
                  width: 32, height: 32, borderRadius: 8,
                  background: 'rgba(255,255,255,0.18)',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <i className={editing ? 'ri-pencil-line' : 'ri-add-line'} style={{ color: '#fff', fontSize: 16 }} />
              </span>
              <div>
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17, lineHeight: 1.2 }}>
                  {editing ? 'Edit Leave Type' : 'Add Leave Type'}
                </h5>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', marginTop: 1 }}>
                  {editing ? `Update "${editing.name}" in the catalog` : 'Add a new leave type to the catalog'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              disabled={saving}
              aria-label="Close"
              className="rec-close-btn d-inline-flex align-items-center justify-content-center"
              style={saving ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
            >
              <i className="ri-close-line" style={{ fontSize: 17 }} />
            </button>
          </div>
        </div>

        {/* A disabled <fieldset> neutralises every native control inside it in
            one go; pointer-events covers anything non-native, and the dimming
            makes the frozen state visible rather than merely unresponsive. */}
        <fieldset
          disabled={saving}
          style={{
            border: 0, padding: 0, margin: 0, minInlineSize: 'auto',
            ...(saving ? { pointerEvents: 'none', opacity: 0.6 } : {}),
          }}
        >
        <div className="rec-form-body">
          <div className="rec-form-section">
            <div className="rec-form-section-head">
              <span
                className="rec-form-section-icon"
                style={{
                  background: 'linear-gradient(135deg,#5b3fd1 0%,#7c5cfc 50%,#a78bfa 100%)',
                  color: '#fff',
                  boxShadow: '0 4px 12px rgba(124,92,252,0.35), inset 0 1px 0 rgba(255,255,255,0.30)',
                }}
              >
                <i className="ri-bookmark-line" style={{ fontSize: 18 }} />
              </span>
              <div>
                <p className="rec-form-section-title">Section 1 · Identity</p>
                <p className="rec-form-section-sub">Name and short code that identify this leave type across the app.</p>
              </div>
            </div>
            <Row className="g-2">
              <Col md={7}>
                <label className="rec-form-label">Leave Type Name<span className="req">*</span></label>
                <input
                  type="text"
                  className={`rec-input${errors.name ? ' is-invalid' : ''}`}
                  placeholder="e.g. Bereavement Leave"
                  value={name}
                  onChange={e => { setName(e.target.value); clearErr('name'); }}
                />
                {errors.name && <div className="rec-error"><i className="ri-error-warning-line" />{errors.name}</div>}
              </Col>
              <Col md={5}>
                <label className="rec-form-label">Code<span className="req">*</span></label>
                <input
                  type="text"
                  className={`rec-input${errors.short_code ? ' is-invalid' : ''}`}
                  placeholder="e.g. BL"
                  maxLength={4}
                  value={code}
                  onChange={e => { setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); clearErr('short_code'); }}
                  style={{ textTransform: 'uppercase' }}
                />
                {errors.short_code && <div className="rec-error"><i className="ri-error-warning-line" />{errors.short_code}</div>}
              </Col>
              <Col md={12}>
                <label className="rec-form-label">Type Category</label>
                <MasterSelect
                  value={type}
                  onChange={setType}
                  options={TYPE_OPTIONS.map(o => ({ value: o, label: o }))}
                  placeholder="Select category"
                />
              </Col>
            </Row>
          </div>

          <div className="rec-form-section">
            <div className="rec-form-section-head">
              <span
                className="rec-form-section-icon"
                style={{
                  background: 'linear-gradient(135deg,#0a716a 0%,#10b981 50%,#34d399 100%)',
                  color: '#fff',
                  boxShadow: '0 4px 12px rgba(16,185,129,0.35), inset 0 1px 0 rgba(255,255,255,0.30)',
                }}
              >
                <i className="ri-money-dollar-circle-line" style={{ fontSize: 18 }} />
              </span>
              <div>
                <p className="rec-form-section-title">Section 2 · Compensation</p>
                <p className="rec-form-section-sub">Decides whether days off this type are paid or count as loss-of-pay.</p>
              </div>
            </div>
            <Row className="g-2">
              <Col md={6}>
                <label className={`lp-radio-card ${isPaid === 'Paid' ? 'is-active' : ''}`} style={{ marginBottom: 0 }}>
                  <input
                    type="radio"
                    name="lt-paid"
                    checked={isPaid === 'Paid'}
                    onChange={() => setIsPaid('Paid')}
                    disabled={type === 'Unpaid'}
                  />
                  <div className="flex-grow-1">
                    <div className="fw-semibold" style={{ fontSize: 13 }}>Paid</div>
                    <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      Counts toward salary; deducted from the configured quota.
                    </div>
                  </div>
                </label>
              </Col>
              <Col md={6}>
                <label className={`lp-radio-card ${isPaid === 'Unpaid' || type === 'Unpaid' ? 'is-active' : ''}`} style={{ marginBottom: 0 }}>
                  <input
                    type="radio"
                    name="lt-paid"
                    checked={isPaid === 'Unpaid' || type === 'Unpaid'}
                    onChange={() => setIsPaid('Unpaid')}
                  />
                  <div className="flex-grow-1">
                    <div className="fw-semibold" style={{ fontSize: 13 }}>Unpaid</div>
                    <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      Loss of pay — no salary credited for these days.
                    </div>
                  </div>
                </label>
              </Col>
            </Row>
          </div>
        </div>
        </fieldset>

        <div className="rec-form-footer">
          <span className="hint" />
          <div className="d-flex gap-2">
            {/* Cancel sits OUTSIDE the fieldset (so it stays reachable when
                nothing is in flight) and is disabled explicitly during a save. */}
            <button
              type="button"
              className="rec-btn-primary"
              onClick={handleSave}
              disabled={saving}
            >
              <i className={saving ? 'ri-loader-4-line' : (editing ? 'ri-save-line' : 'ri-add-line')} style={saving ? { animation: 'spin 1s linear infinite' } : undefined} />
              {saving ? (editing ? 'Updating…' : 'Saving…') : (editing ? 'Update Leave Type' : 'Save Leave Type')}
            </button>
            {saving && <FullPageLoader label={editing ? 'Updating leave type…' : 'Saving leave type…'} />}
          </div>
        </div>
      </ModalBody>
    </Modal>
  );
}

type AssignableType = {
  id: string;
  name: string;
  description: string;
  category: 'regular' | 'incident' | 'unpaid' | 'compoff';
  color: string;
};

const CATEGORY_META: Record<AssignableType['category'], { label: string; color: string }> = {
  regular:  { label: 'REGULAR',  color: '#7c5cfc' },
  incident: { label: 'INCIDENT', color: '#0ea5e9' },
  unpaid:   { label: 'UNPAID',   color: '#dc2626' },
  compoff:  { label: 'COMPOFF',  color: '#16a34a' },
};

function AssignLeaveTypesModal({
  isOpen, planName, existingTypeIds, onClose, onSave,
}: {
  isOpen: boolean;
  planName: string;
  existingTypeIds: Set<string>;

  onClose: () => void;
  onSave: (types: LeaveTypeRow[]) => void | Promise<void>;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const visibleSelectedCount = selected.size;

  /* The list pages in as it is scrolled, ten at a time.
   *
   * It rendered the whole leave-type catalogue the screen had already loaded
   * in one request. That is fine at a dozen types and not at a few hundred:
   * the master endpoint pages, so the picker asks for a page at a time and
   * fetches the next when the end of the list comes into view. The server
   * filters to active, so every row that arrives is assignable — filtering
   * inactive here would make pages land short and the count drift. */
  const PAGE_SIZE = 10;
  const [loaded, setLoaded] = useState<CatalogType[]>([]);
  const [typeTotal, setTypeTotal] = useState(0);
  const [nextPage, setNextPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loadingTypes, setLoadingTypes] = useState(false);
  const loadingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadPage = useCallback(async (page: number) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoadingTypes(true);
    try {
      const { rows, total, lastPage } = await leaveTypesApi.page(page, PAGE_SIZE);
      const mapped = rows.map(apiTypeToCatalog);
      setLoaded(prev => {
        // Keyed, not concatenated: a type added or renamed between two pages
        // shifts the ordering and the same row can arrive twice.
        if (page <= 1) return mapped;
        const seen = new Set(prev.map(t => t.id));
        return [...prev, ...mapped.filter(t => !seen.has(t.id))];
      });
      setTypeTotal(total);
      setNextPage(page + 1);
      setHasMore(page < lastPage);
    } catch (err) {
      console.warn('[AssignLeaveTypesModal] failed to load leave types', err);
      setHasMore(false);
    } finally {
      loadingRef.current = false;
      setLoadingTypes(false);
    }
  }, []);

  // Fresh each open, so a type created since last time shows up.
  useEffect(() => {
    if (!isOpen) return;
    setSaving(false);
    setLoaded([]); setNextPage(1); setHasMore(true); setTypeTotal(0);
    void loadPage(1);
  }, [isOpen, loadPage]);

  /* Sentinel at the foot of the list. `root` is the modal body, not the
     viewport — the list scrolls inside the dialog, so a viewport-rooted
     observer would never fire. */
  const sentinelRef = useCallback((node: HTMLDivElement | null) => {
    if (!node || !hasMore || loadingRef.current) return;
    const io = new IntersectionObserver(entries => {
      if (entries[0]?.isIntersecting) void loadPage(nextPage);
    }, { root: scrollRef.current, rootMargin: '120px' });
    io.observe(node);
    return () => io.disconnect();
  }, [hasMore, nextPage, loadPage]);

  // Inactive leave types (frozen in the Leave Type master) must not be offered
  // for assignment — they should not appear in this picker dropdown. The server
  // already excludes them; this keeps the guard if a stale row is ever seeded.
  const assignableTypes: AssignableType[] = useMemo(() => loaded.filter(c => !c.inactive).map(c => {
    const category: AssignableType['category'] =
      c.type === 'Compensatory offs' ? 'compoff'
      : c.type === 'Incident based' ? 'incident'
      : c.type === 'Unpaid' ? 'unpaid'
      : 'regular';
    const color =
      category === 'compoff' ? '#16a34a'
      : category === 'incident' ? '#0ea5e9'
      : category === 'unpaid' ? '#dc2626'
      : '#7c5cfc';
    return { id: c.id, name: c.name, description: c.type, category, color };
  }), [loaded]);

  const toggle = (id: string) => {
    if (existingTypeIds.has(id)) return;
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleSave = async () => {
    if (saving || selected.size === 0) return;
    const rows: LeaveTypeRow[] = assignableTypes
      .filter(t => selected.has(t.id))
      .map(t => ({
        id: t.id,
        name: t.name,
        color: t.color,
        quotaLabel: 'Not Setup',
        endOfYearLabel: 'Not Setup',
        configured: false,
      }));
    setSaving(true);
    try {
      await onSave(rows);
      setSelected(new Set());
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => { setSelected(new Set()); setSaving(false); onClose(); };

  const grouped = (cat: AssignableType['category']) =>
    assignableTypes.filter(t => t.category === cat);

  /* Against the server's total, not the rows loaded so far — the bar used to
     jump backwards as scrolling pulled in another page and grew its own
     denominator. */
  const assignablePool = Math.max(1, (typeTotal || assignableTypes.length) - existingTypeIds.size);
  const progressPct = Math.min(100, Math.round((visibleSelectedCount / assignablePool) * 100));

  return (
    <Modal
      isOpen={isOpen}
      toggle={handleClose}
      centered
      size="md"
      backdrop="static"
      modalClassName="rec-form-modal"
      contentClassName="rec-form-content border-0"
    >
      <ModalBody className="p-0">
        <div className="rec-form-header" style={{ padding: '14px 22px 12px' }}>
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-2">
              <span
                style={{
                  width: 32, height: 32, borderRadius: 8,
                  background: 'rgba(255,255,255,0.18)',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <i className="ri-checkbox-multiple-line" style={{ color: '#fff', fontSize: 16 }} />
              </span>
              <div>
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17, lineHeight: 1.2 }}>
                  Assign Leave Types
                </h5>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', marginTop: 1 }}>
                  to {planName || 'this plan'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close"
              disabled={saving}
              style={saving ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
              className="rec-close-btn d-inline-flex align-items-center justify-content-center"
            >
              <i className="ri-close-line" style={{ fontSize: 17 }} />
            </button>
          </div>
        </div>

        <div className="alt-progress-strip">
          <div className="alt-progress-info">
            <span
              className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0"
              style={{ width: 28, height: 28, fontSize: 12, background: 'linear-gradient(135deg,#7c5cfc,#5a3fd1)' }}
            >
              {visibleSelectedCount}
            </span>
            <span className="fw-semibold" style={{ fontSize: 13 }}>
              {visibleSelectedCount} leave type{visibleSelectedCount === 1 ? '' : 's'} selected
            </span>
          </div>
          <div className="alt-progress-track">
            <div className="alt-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        <div className="rec-form-body alt-scrollbody" style={{ paddingTop: 14 }} ref={scrollRef}>
          <div className="text-muted mb-2" style={{ fontSize: 12.5 }}>
            Select the leave types from below to add to the leave plan
          </div>

          {/* Frozen while the assignment saves. (#125) The checkbox `disabled`
              above stops the input, but each row is a <label> with its own hover
              and cursor, so the list still LOOKED interactive; pointer-events
              and the fade make the frozen state visible rather than merely
              unresponsive. Same treatment the leave-type modal in this file
              already uses. */}
          <fieldset
            disabled={saving}
            style={{ border: 0, padding: 0, margin: 0, minInlineSize: 'auto',
                     ...(saving ? { pointerEvents: 'none', opacity: 0.6 } : {}) }}
          >
          {(['regular', 'incident', 'unpaid', 'compoff'] as const).map(cat => {
            const meta = CATEGORY_META[cat];
            const items = grouped(cat);
            if (items.length === 0) return null;
            return (
              <div key={cat} className="alt-category">
                <div className="alt-category-head">
                  <span className="alt-category-dot" style={{ background: meta.color }} />
                  <span className="alt-category-label" style={{ color: meta.color }}>
                    {meta.label}
                  </span>
                </div>
                <div className="alt-list">
                  {items.map(t => {
                    const isExisting = existingTypeIds.has(t.id);
                    const isSelected = selected.has(t.id) || isExisting;
                    return (
                      <label
                        key={t.id}
                        className={`alt-row ${isSelected ? 'is-selected' : ''} ${isExisting ? 'is-locked' : ''}`}
                        style={{ ['--alt-accent' as string]: meta.color } as CSSProperties}
                      >
                        {/* …and while the assignment is being saved. (#125)
                            The guard was `isExisting` alone, so every other type
                            stayed tickable behind "Saving…" — a box ticked after
                            the request left is not in the set being assigned and
                            is wiped when the modal resets its selection on
                            success, so the click silently did nothing. */}
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={isExisting || saving}
                          onChange={() => toggle(t.id)}
                          style={{ accentColor: meta.color }}
                        />
                        <span className="alt-row-name">{t.name}</span>
                        {isExisting && <span className="alt-existing-pill">Already added</span>}
                        <Tooltip label={t.description || `${meta.label} · ${t.name}`} position="left" maxWidth={240}>
                          <i
                            className="ri-information-line alt-info-icon"
                            aria-label={t.description || t.name}
                          />
                        </Tooltip>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
          </fieldset>

          {/* Foot of the list: trips the observer above and shows why the
              list paused. Rendered only while more pages exist, so the
              observer is not re-created once everything is in. */}
          {hasMore && (
            <div ref={sentinelRef} className="d-flex justify-content-center py-3 text-muted" style={{ fontSize: 12 }}>
              {loadingTypes
                ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />Loading more…</>
                : 'Scroll for more'}
            </div>
          )}
          {!hasMore && loadingTypes && (
            <div className="d-flex justify-content-center py-3 text-muted" style={{ fontSize: 12 }}>
              <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />Loading…
            </div>
          )}
          {!hasMore && !loadingTypes && assignableTypes.length === 0 && (
            <div className="text-center py-4 text-muted" style={{ fontSize: 12.5 }}>
              No active leave types to assign. Create one under Leave Types.
            </div>
          )}
        </div>

        <div className="rec-form-footer">
          <span className="hint">
            {visibleSelectedCount === 0 ? 'Pick at least one leave type to enable Save' : `${visibleSelectedCount} selected · ready to save`}
          </span>
          <div className="d-flex gap-2">
            <button
              type="button"
              className="rec-btn-primary"
              onClick={handleSave}
              disabled={visibleSelectedCount === 0 || saving}
            >
              <i className={saving ? 'ri-loader-4-line' : 'ri-save-3-line'} style={saving ? { animation: 'spin 1s linear infinite' } : undefined} />
              {saving ? 'Saving…' : `Save (${visibleSelectedCount})`}
            </button>
            {saving && <FullPageLoader label="Assigning leave types…" />}
          </div>
        </div>
      </ModalBody>
    </Modal>
  );
}

type SetupSection = 'accrual' | 'leaveApp' | 'approval' | 'yearEnd' | 'probation' | 'noticePeriod';

const SETUP_SECTIONS: { key: SetupSection; label: string; icon: string; tone: string }[] = [
  { key: 'accrual',      label: 'Accrual',           icon: 'ri-time-line',           tone: '#7c5cfc' },
  { key: 'leaveApp',     label: 'Leave Application', icon: 'ri-file-list-3-line',    tone: '#0ea5e9' },
  { key: 'approval',     label: 'Approval',          icon: 'ri-checkbox-circle-line',tone: '#16a34a' },
];

function LeaveTypeSetupModal({
  isOpen, leaveType, config, onClose, onChange, onSave, readOnly, raisedYears = [], mapped = false,
}: {
  isOpen: boolean;
  leaveType: LeaveTypeRow | null;
  config: LeaveTypeConfig;
  onClose: () => void;
  onChange: (next: LeaveTypeConfig) => void;
  /** Years that already have leave raised against this type — the Yearly Quota
   *  table blocks removing them. */
  raisedYears?: number[];
  /** The plan has employees on it — existing year rows become read-only (only
   *  Add year / future years stay editable). */
  mapped?: boolean;
  /** Persist the current config. `finalize` is true only for the wizard's last
   *  section (Save & Close) so is_setup is flipped once, not on every section.
   *  Resolves on success; rejects on failure so the modal keeps the spinner off
   *  and stays open. */
  onSave?: (finalize: boolean) => Promise<void>;
  /** View-only mode for locked plans — every input is disabled and the Save
   *  actions are replaced by a Close button, so users can review a locked
   *  plan's configuration without editing it (bug #67). Section navigation
   *  still works. */
  readOnly?: boolean;
}) {
  const [active, setActive] = useState<SetupSection>('accrual');
  const [saving, setSaving] = useState(false);
  /* Highest section index the user is allowed to open. The wizard is a
     sequential flow: a later section only unlocks once the current one has been
     persisted with Save & Next (bug #135 — the sidebar previously let you jump
     straight to Approval and skip saving Accrual / Leave Application).
     Going BACK to an already-saved section stays free, and a leave type that is
     already configured opens with everything unlocked so edits aren't a forced
     re-walk of the wizard. */
  const [reached, setReached] = useState(0);
  /* Always open on the FIRST section (#103 / #105).
     useState's initial value only applies on MOUNT, and this component is never
     unmounted between opens — the `if (!leaveType) return null` below is an
     early return, not an unmount, so `active` survived from last time. After a
     full Save & Close the wizard ends on Approval, so the next Setup (a
     different leave type, or a read-only View) opened straight onto Approval
     and skipped the first two steps.

     Keyed on the leave type as well as `isOpen`, so switching types without
     closing the modal also rewinds to the start. */
  useEffect(() => {
    if (!isOpen) return;
    setActive(SETUP_SECTIONS[0].key);
    // Read-only review and already-configured types get the whole wizard;
    // a fresh setup starts with only the first section reachable.
    setReached(readOnly || leaveType?.configured ? SETUP_SECTIONS.length - 1 : 0);
  }, [isOpen, leaveType?.id, leaveType?.configured, readOnly]);
  const sectionIndex = SETUP_SECTIONS.findIndex(s => s.key === active);
  const sectionMeta = SETUP_SECTIONS[sectionIndex] ?? SETUP_SECTIONS[0];

  const updateAccrual      = (patch: Partial<AccrualConfig>)      => onChange({ ...config, accrual:      { ...config.accrual,      ...patch } });
  const updateLeaveApp     = (patch: Partial<LeaveAppConfig>)     => onChange({ ...config, leaveApp:     { ...config.leaveApp,     ...patch } });
  const updateApproval     = (patch: Partial<ApprovalConfig>)     => onChange({ ...config, approval:     { ...config.approval,     ...patch } });
  const updateYearEnd      = (patch: Partial<YearEndConfig>)      => onChange({ ...config, yearEnd:      { ...config.yearEnd,      ...patch } });
  const updateProbation    = (patch: Partial<ProbationConfig>)    => onChange({ ...config, probation:    { ...config.probation,    ...patch } });
  const updateNoticePeriod = (patch: Partial<NoticePeriodConfig>) => onChange({ ...config, noticePeriod: { ...config.noticePeriod, ...patch } });

  if (!leaveType) return null;

  const goNext = async () => {
    if (saving) return;
    // Persist the current config before advancing / closing. The button shows
    // a spinner and is disabled meanwhile so a double-click can't fire two
    // submissions. If the save fails the modal stays open (no navigation).
    const isLastSection = sectionIndex >= SETUP_SECTIONS.length - 1;
    if (onSave) {
      setSaving(true);
      try {
        await onSave(isLastSection);
      } catch {
        setSaving(false);
        return;
      }
      setSaving(false);
    }
    if (!isLastSection) {
      setReached(r => Math.max(r, sectionIndex + 1));
      setActive(SETUP_SECTIONS[sectionIndex + 1].key);
    } else {
      onClose();
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      toggle={onClose}
      backdrop="static"
      size="xl"
      contentClassName="lts-content"
      modalClassName="lts-modal"
    >
      <ModalBody className="p-0">
        <div className="lts-shell">
          <div className="lts-header">
            <div className="d-flex align-items-center gap-2 min-w-0">
              <span className="lts-type-icon" style={{ background: `${leaveType.color}20` }}>
                <i className="ri-file-list-3-line" style={{ color: leaveType.color }} />
              </span>
              <div className="min-w-0">
                <div className="fw-bold" style={{ fontSize: 17, lineHeight: 1.2 }}>{leaveType.name}</div>
                <div className="text-muted d-flex align-items-center gap-1" style={{ fontSize: 12, marginTop: 1 }}>
                  {readOnly && <i className="ri-lock-2-line" />}
                  Leave Type Configuration{readOnly ? ' · Read-only' : ''}
                </div>
              </div>
            </div>
            <div className="ms-auto d-flex align-items-center gap-2">
              <button type="button" className="lts-icon-btn" onClick={onClose} aria-label="Close">
                <i className="ri-close-line" />
              </button>
            </div>
          </div>

          <div className="lts-body">
            <aside className="lts-sidebar">
              <div className="lts-section-label">CONFIGURATION</div>
              {SETUP_SECTIONS.map((s, i) => {
                const locked = i > reached;
                return (
                  <button
                    key={s.key}
                    type="button"
                    className={`lts-side-item ${active === s.key ? 'is-active' : ''} ${locked ? 'is-locked' : ''}`}
                    style={active === s.key ? { color: s.tone } : undefined}
                    disabled={locked || saving}
                    title={locked ? 'Use Save & Next to continue to this section' : undefined}
                    onClick={() => { if (!locked) setActive(s.key); }}
                  >
                    <span
                      className="lts-side-icon"
                      style={active === s.key ? { background: `${s.tone}20`, color: s.tone } : undefined}
                    >
                      <i className={locked ? 'ri-lock-2-line' : s.icon} />
                    </span>
                    {s.label}
                  </button>
                );
              })}
            </aside>

            <main className="lts-main">
              {/* In read-only mode a disabled <fieldset> neutralises every
                  native control inside, and pointer-events:none covers any
                  custom (non-native) widgets — so a locked plan can be reviewed
                  but not edited (bug #67). Section navigation lives in the
                  sidebar, outside this fieldset, so browsing still works. */}
              <fieldset
                disabled={readOnly}
                style={{ border: 0, padding: 0, margin: 0, minInlineSize: 'auto', ...(readOnly ? { pointerEvents: 'none' } : {}) }}
              >
              {active === 'accrual'      && <AccrualSectionView      cfg={config.accrual}      update={updateAccrual} raisedYears={raisedYears} mapped={mapped} />}
              {active === 'leaveApp'     && <LeaveAppSectionView     cfg={config.leaveApp}     update={updateLeaveApp} />}
              {active === 'approval'     && <ApprovalSectionView     cfg={config.approval}     update={updateApproval} />}
              {active === 'yearEnd'      && <YearEndSectionView      cfg={config.yearEnd}      update={updateYearEnd} />}
              {active === 'probation'    && <ProbationSectionView    cfg={config.probation}    update={updateProbation} />}
              {active === 'noticePeriod' && <NoticePeriodSectionView cfg={config.noticePeriod} update={updateNoticePeriod} />}
              </fieldset>
            </main>
          </div>

          <div className="lts-footer">
            <span className="text-muted" style={{ fontSize: 12 }}>
              Section <strong className="text-body">{sectionIndex + 1}</strong> of {SETUP_SECTIONS.length}
              <span className="mx-2">·</span>
              {sectionMeta.label}
            </span>
            <div className="d-flex gap-2">
              {readOnly ? (
                <button type="button" className="rec-btn-primary" onClick={onClose}>Close</button>
              ) : (
                <>
                  <button type="button" className="rec-btn-primary" onClick={goNext} disabled={saving}>
                    {saving ? (
                      <><i className="ri-loader-4-line" style={{ animation: 'spin 1s linear infinite' }} /> Saving…</>
                    ) : (
                      sectionIndex === SETUP_SECTIONS.length - 1 ? 'Save & Close' : 'Save & Next'
                    )}
                  </button>
                  {saving && <FullPageLoader label={`Saving ${sectionMeta.label.toLowerCase()}…`} />}
                </>
              )}
            </div>
          </div>
        </div>
      </ModalBody>
    </Modal>
  );
}

function SectionCard({
  icon, iconBg, title, children,
}: {
  icon: string; iconBg: string; title: string; children: React.ReactNode;
}) {
  return (
    <div className="lts-card">
      <div className="lts-card-head">
        <span className="lts-card-icon" style={{ ['--lts-ic' as string]: iconBg, background: iconBg } as CSSProperties}>
          <i className={icon} />
        </span>
        <h6 className="fw-bold mb-0" style={{ fontSize: 13.5 }}>{title}</h6>
      </div>
      <div className="lts-card-body">{children}</div>
    </div>
  );
}

function CheckRow({
  checked, onChange, label, sub, children, locked, disabled,
}: {
  checked: boolean; onChange: (v: boolean) => void;
  label: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode;
  /** When true the checkbox is forced checked and disabled (mandatory). */
  locked?: boolean;
  /** When true the row is greyed out and non-interactive (not applicable in the
   *  current configuration). Unlike `locked`, it does NOT force the box on. */
  disabled?: boolean;
}) {
  const inert = locked || disabled;
  return (
    <div className="lts-check-row" style={disabled ? { opacity: 0.55 } : undefined}>
      <label className={`d-flex gap-2 mb-0 ${sub ? 'align-items-start' : 'align-items-center'}`} style={{ cursor: inert ? 'default' : 'pointer' }}>
        <input
          type="checkbox"
          className={`form-check-input ${sub ? 'mt-1' : ''}`}
          checked={locked ? true : checked}
          disabled={inert}
          onChange={e => { if (!inert) onChange(e.target.checked); }}
          style={{ accentColor: '#7c5cfc', marginTop: sub ? undefined : 0, flexShrink: 0 }}
        />
        <div className="flex-grow-1 min-w-0">
          <div className="fw-semibold d-flex align-items-center gap-1" style={{ fontSize: 13 }}>
            {label}
            {locked && <i className="ri-lock-2-line text-muted" style={{ fontSize: 12 }} title="Mandatory — cannot be turned off" />}
          </div>
          {sub && <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>{sub}</div>}
        </div>
      </label>
      {(locked || checked) && children && <div className="lts-check-nested">{children}</div>}
    </div>
  );
}

function RadioRow({
  selected, onSelect, label, sub,
}: {
  selected: boolean; onSelect: () => void;
  label: React.ReactNode; sub?: React.ReactNode;
}) {
  return (
    <label className="d-flex align-items-start gap-2 mb-2" style={{ cursor: 'pointer' }}>
      <input
        type="radio"
        className="form-check-input mt-1"
        checked={selected}
        onChange={onSelect}
        style={{ accentColor: '#7c5cfc' }}
      />
      <div className="flex-grow-1">
        <div className="fw-semibold" style={{ fontSize: 13 }}>{label}</div>
        {sub && <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>{sub}</div>}
      </div>
    </label>
  );
}

function AccrualSectionView({ cfg, update, raisedYears = [], mapped = false }: { cfg: AccrualConfig; update: (p: Partial<AccrualConfig>) => void; raisedYears?: number[]; mapped?: boolean }) {
  const toast = useToast();
  // Per-year quota table: { "2026": 12 }, with optional per-year "Unlimited"
  // years. Years are auto-serial (current year + consecutive) — not editable;
  // yearlyQuota is kept in sync with the current year's row.
  const curYear = String(new Date().getFullYear());
  const rawByYear = cfg.quotaByYear ?? {};
  // Old data (saved before per-year quota) has no map — show the current year
  // seeded from the legacy yearly quota so the table is never blank; an edit
  // then persists it as a real row.
  const byYear = Object.keys(rawByYear).length ? rawByYear : { [curYear]: Number(cfg.yearlyQuota) || 0 };
  const unlimitedYears = cfg.unlimitedYears ?? [];
  const setByYear = (next: Record<string, number>, nextUnlimited?: string[]) => {
    const base = next[curYear] ?? Object.values(next)[0] ?? cfg.yearlyQuota;
    update({ quotaByYear: next, yearlyQuota: Number(base) || 0, ...(nextUnlimited ? { unlimitedYears: nextUnlimited } : {}) });
  };
  // Add year = next consecutive year after the last one (serial, no picker).
  const addYear = () => {
    const yrs = Object.keys(byYear).map(Number).filter(n => !Number.isNaN(n));
    const y = yrs.length ? Math.max(...yrs) + 1 : Number(curYear);
    const base = byYear[curYear] ?? Object.values(byYear)[0] ?? cfg.yearlyQuota;
    setByYear({ ...byYear, [y]: Number(base) || 0 });
  };
  const isRaised = (y: string) => raisedYears.includes(Number(y));
  // On a LIVE plan (employees mapped) the quota/unlimited of a year employees
  // already run on is frozen — the current & past years, and any year with leave
  // raised against it. Only future years and Add year stay editable, so a live
  // plan can set next year's quota without rewriting what people already have.
  const lockedRow = (y: string) => isRaised(y) || (mapped && Number(y) <= Number(curYear));
  // Delete is blocked on the current year, raised years, and (live plan) past
  // years. A future year with no leave can still be removed to undo an Add.
  const deleteLocked = (y: string) => y === curYear || isRaised(y) || (mapped && Number(y) < Number(curYear));
  const removeYear = (y: string) => {
    if (y === curYear) { toast.warning('You cannot remove the current year', 'The current calendar year must stay in the quota table.'); return; }
    if (isRaised(y)) { toast.warning(`You cannot remove ${y}`, 'An employee has already raised leave for this year, so its quota must stay.'); return; }
    if (mapped && Number(y) < Number(curYear)) { toast.warning(`You cannot remove ${y}`, 'This plan is assigned to employees — a past year can’t be removed.'); return; }
    const next = { ...byYear }; delete next[y];
    setByYear(next, unlimitedYears.filter(u => u !== y));
  };
  const setYearUnlimited = (y: string, on: boolean) => {
    const set = new Set(unlimitedYears);
    if (on) set.add(y); else set.delete(y);
    update({ unlimitedYears: Array.from(set) });
  };
  return (
    <>
      <h5 className="fw-bold mb-3">Accrual</h5>

      <SectionCard icon="ri-information-line" iconBg="#ece6ff" title="Yearly Quota">
        {/* Row-wise quota table: each calendar year has its own quota, or is
            marked Unlimited for that year. */}
        {!cfg.unlimited && (
          <div>
            <div className="d-flex align-items-center justify-content-between mb-2">
              <span className="text-muted" style={{ fontSize: 12.5 }}>Quota per calendar year</span>
              <button type="button" className="rec-btn-primary" onClick={addYear} title="Add a year" style={{ padding: '7px 14px', fontSize: 12.5 }}>
                <i className="ri-add-line" />Add year
              </button>
            </div>
            {mapped && (
              <div className="d-flex align-items-center gap-1 mb-2 text-muted" style={{ fontSize: 11.5 }}>
                <i className="ri-lock-2-line" />
                <span>This plan is assigned to employees — the current and past years are locked. You can add future years and set their quota.</span>
              </div>
            )}
            <div style={{ border: '1px solid var(--vz-border-color)', borderRadius: 10, overflow: 'hidden' }}>
              <div
                className="d-flex align-items-center px-3 py-2"
                style={{ background: 'rgba(124,92,252,0.06)', fontSize: 11, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--vz-secondary-color)' }}
              >
                <div style={{ width: 60 }}>Sr No.</div>
                <div style={{ width: 150 }}>Year</div>
                <div style={{ width: 160 }}>Quota (days)</div>
                <div style={{ flex: 1 }} />
                <div style={{ width: 130 }}>Unlimited</div>
                <div style={{ width: 70, textAlign: 'right' }}>Action</div>
              </div>
              {Object.entries(byYear).sort((a, b) => Number(a[0]) - Number(b[0])).map(([yr, q], i) => {
                const un = unlimitedYears.includes(yr);
                const locked = lockedRow(yr);
                const lockTitle = isRaised(yr)
                  ? `${yr} has leave raised against it — its quota is locked.`
                  : 'This plan is assigned to employees — only future years can be edited.';
                return (
                  <div key={yr} className="d-flex align-items-center px-3 py-2" style={{ borderTop: '1px solid var(--vz-border-color)' }}>
                    <div style={{ width: 60, fontSize: 12.5, color: 'var(--vz-secondary-color)', fontWeight: 600 }}>{i + 1}</div>
                    <div style={{ width: 150, fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                      {yr}
                      {yr === curYear && (
                        <span className="badge" style={{ background: 'rgba(124,92,252,0.12)', color: '#7c5cfc', fontWeight: 600, fontSize: 10 }}>Current</span>
                      )}
                      {locked && yr !== curYear && (
                        <i className="ri-lock-2-line text-muted" style={{ fontSize: 12 }} title={lockTitle} />
                      )}
                    </div>
                    <div style={{ width: 160 }}>
                      {un ? (
                        <span className="text-muted d-inline-flex align-items-center" style={{ fontSize: 12.5 }}><i className="ri-infinity-line me-1" />Unlimited</span>
                      ) : (
                        <input
                          type="number"
                          className={`lts-input${(q < 0 || q > 365) ? ' is-invalid' : ''}`}
                          style={{ width: 120 }}
                          min={0}
                          max={365}
                          value={q}
                          disabled={locked}
                          title={locked ? lockTitle : undefined}
                          onChange={e => setByYear({ ...byYear, [yr]: Number(e.target.value) || 0 })}
                        />
                      )}
                    </div>
                    <div style={{ flex: 1 }} />
                    <div style={{ width: 130 }}>
                      <label className="d-flex align-items-center gap-2 mb-0" style={{ cursor: locked ? 'not-allowed' : 'pointer' }} title={locked ? lockTitle : undefined}>
                        <input type="checkbox" className="form-check-input" checked={un} disabled={locked} onChange={e => setYearUnlimited(yr, e.target.checked)} style={{ accentColor: '#7c5cfc' }} />
                        <span className="text-muted" style={{ fontSize: 12 }}>Unlimited</span>
                      </label>
                    </div>
                    <div style={{ width: 70, textAlign: 'right' }}>
                      {deleteLocked(yr) ? (
                        <button
                          type="button"
                          className="lp-icon-btn"
                          title={yr === curYear ? 'The current year cannot be removed' : isRaised(yr) ? `${yr} has leave raised against it and cannot be removed` : lockTitle}
                          style={{ opacity: 0.4, cursor: 'not-allowed' }}
                          onClick={() => removeYear(yr)}
                        >
                          <i className="ri-delete-bin-line" />
                        </button>
                      ) : (
                        <button type="button" className="lp-icon-btn" title="Remove year" onClick={() => removeYear(yr)}>
                          <i className="ri-delete-bin-line" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {!cfg.unlimited && Object.entries(byYear).some(([yr, v]) => !unlimitedYears.includes(yr) && (v < 0 || v > 365)) && (
          <div className="text-danger mt-2 d-flex align-items-center gap-1" style={{ fontSize: 12 }}>
            <i className="ri-error-warning-line" /> Quota must be between 0 and 365 days.
          </div>
        )}
      </SectionCard>

      {/* Unlimited quota makes accrual rate, restrictions and extra-leave rules
          irrelevant — hide the rest of the Accrual step so only the quota
          choice remains. */}
      {!cfg.unlimited && (
        <>
      <SectionCard icon="ri-pulse-line" iconBg="#dbeafe" title="Allocation & Accrual Rate">
        {/* "Leave accrued periodically" (#102) and "Leave accrues based on
            attendance" were both removed on request, leaving immediate
            allocation as the only mode. The values still exist in the config
            type so a plan saved under either one still loads — it is normalised
            to 'immediate' in mergeWithDefaultConfig(). Kept as a radio rather
            than plain text so the section reads the same as every other one. */}
        <RadioRow
          selected
          onSelect={() => update({ mode: 'immediate', attendanceDaysWorked: 0 })}
          label="Leave quota available immediately"
        />
        <div className="text-muted" style={{ fontSize: 12, marginTop: 6, marginLeft: 28 }}>
          The full yearly quota is available from the first day — it is not vested month by month.
          To limit how much can be taken in one month, use <strong>Leave Application → maximum days per month</strong>.
        </div>
      </SectionCard>

      <SectionCard icon="ri-add-circle-line" iconBg="#d3f0ee" title="Extra Leave">
        <CheckRow
          checked={cfg.employeeOverdraft.enabled}
          onChange={v => update({ employeeOverdraft: { ...cfg.employeeOverdraft, enabled: v } })}
          label={
            <span className="d-inline-flex align-items-center gap-2 flex-wrap">
              Employee can take
              <input
                type="number"
                className="lts-input"
                style={{ width: 70 }}
                min={1}
                max={365}
                value={cfg.employeeOverdraft.days}
                onChange={e => update({ employeeOverdraft: { ...cfg.employeeOverdraft, days: Number(e.target.value) || 0 } })}
                onClick={e => e.preventDefault()}
                disabled={!cfg.employeeOverdraft.enabled}
              />
              leave more than their balance
            </span>
          }
        />
        {cfg.employeeOverdraft.enabled && (cfg.employeeOverdraft.days < 1 || cfg.employeeOverdraft.days > 365) && (
          <div className="text-danger mt-2 d-flex align-items-center gap-1" style={{ fontSize: 12 }}>
            <i className="ri-error-warning-line" /> Extra leave must be between 1 and 365 days.
          </div>
        )}
      </SectionCard>
        </>
      )}
    </>
  );
}

/* The per-month cap used to be locked out under periodic accrual, which owned
   the monthly allocation itself (bug #66). Periodic accrual no longer exists
   (#102), so the cap is now the ONLY way to limit monthly usage and is always
   editable — the lock and its `accrualMode` prop went with the mode. */
function LeaveAppSectionView({ cfg, update }: { cfg: LeaveAppConfig; update: (p: Partial<LeaveAppConfig>) => void }) {
  return (
    <>
      <h5 className="fw-bold mb-3">Leave Application</h5>

      <SectionCard icon="ri-file-list-3-line" iconBg="#dbeafe" title="Leave Application Rules">
        <CheckRow checked={cfg.allowHalfDay}      onChange={v => update({ allowHalfDay: v })}      label="Allow half day leave" />
        <CheckRow
          checked={cfg.maxPerMonth.enabled}
          onChange={v => update({ maxPerMonth: { ...cfg.maxPerMonth, enabled: v } })}
          label={
            <span className="d-inline-flex align-items-center gap-2 flex-wrap">
              Allow at most
              <input
                type="number"
                min={0}
                className="lts-input"
                style={{ width: 70 }}
                value={cfg.maxPerMonth.days}
                onChange={e => update({ maxPerMonth: { ...cfg.maxPerMonth, days: Number(e.target.value) || 0 } })}
                disabled={!cfg.maxPerMonth.enabled}
              />
              day(s) of this leave type per calendar month
            </span>
          }
        />
      </SectionCard>
    </>
  );
}

/* Leave approval is the Reporting Manager only — they approve or reject and
 * that decision is final. HR is view-only: HR can see every request (via the
 * approvals queue / inbox) but is NOT an acting level on the chain. */
const FIXED_APPROVAL_LEVELS: Array<{
  kind: ApprovalLevel['approver_kind'];
  role: string | null;
  title: string; bg: string; fg: string; initials: string; desc: string;
}> = [
  { kind: 'reporting_manager', role: null, title: 'Reporting Manager', bg: '#d3f0ee', fg: '#0a716a', initials: 'RM',
    desc: 'Resolves to each requestor\'s reporting manager at submission time. Approves or rejects — their decision is final.' },
];

function ApprovalSectionView({ cfg, update }: { cfg: ApprovalConfig; update: (p: Partial<ApprovalConfig>) => void }) {
  // The acting chain is the Reporting Manager only. HR is view-only and is not
  // part of the saved chain.
  const chain: ApprovalLevel[] = FIXED_APPROVAL_LEVELS.map(lv => ({
    approver_kind: lv.kind,
    approver_role: lv.role,
  }));

  // Normalize any legacy / two-step chain down to Reporting Manager only so
  // saving the plan persists the view-only-HR rule. Approval is MANDATORY —
  // force `required` true so a legacy plan saved with it off is corrected and
  // the (locked) checkbox stays consistent with what's persisted.
  useEffect(() => {
    const c = cfg.chain;
    const chainOk = Array.isArray(c) && c.length === 1
      && c[0]?.approver_kind === 'reporting_manager';
    if (!chainOk || !cfg.required) update({ chain, required: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <h5 className="fw-bold mb-3">Approval</h5>

      <SectionCard icon="ri-checkbox-circle-line" iconBg="#d3f0ee" title="Leave Approval Chain">
        <CheckRow
          checked={cfg.required}
          onChange={v => update({ required: v })}
          locked
          label="Leave request requires an approval"
        >
          <div className="lts-approval-chain">
            <div className="lts-section-label mb-2">APPROVAL CHAIN</div>

            {FIXED_APPROVAL_LEVELS.map((lv, idx) => (
              <div key={idx} className="lts-approval-card" style={{ marginBottom: 10 }}>
                <div className="d-flex align-items-center gap-2 mb-2 flex-wrap">
                  <span className="lts-level-pill">LEVEL {idx + 1}</span>
                  <span
                    className="lts-kind-pill"
                    style={{ ['--kp-bg' as string]: lv.bg, ['--kp-fg' as string]: lv.fg } as CSSProperties}
                  >
                    {lv.title.toUpperCase()}
                  </span>
                </div>

                <div className="lts-assignee-row" style={{ marginTop: 2 }}>
                  <span
                    className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold"
                    style={{ width: 28, height: 28, fontSize: 10, background: lv.fg }}
                  >{lv.initials}</span>
                  <span className="text-muted" style={{ fontSize: 12 }}>{lv.desc}</span>
                </div>
              </div>
            ))}

            {/* HR — view only. Not an approval level: HR can see every request
                but cannot approve or reject. */}
            <div className="lts-approval-card" style={{ marginBottom: 10, opacity: 0.9 }}>
              <div className="d-flex align-items-center gap-2 mb-2 flex-wrap">
                <span
                  className="lts-kind-pill"
                  style={{ ['--kp-bg' as string]: '#ece6ff', ['--kp-fg' as string]: '#5a3fd1' } as CSSProperties}
                >
                  HR
                </span>
                <span
                  className="lts-kind-pill"
                  style={{ ['--kp-bg' as string]: '#eef2f6', ['--kp-fg' as string]: '#5b6478' } as CSSProperties}
                >
                  VIEW ONLY
                </span>
              </div>
              <div className="lts-assignee-row" style={{ marginTop: 2 }}>
                <span
                  className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold"
                  style={{ width: 28, height: 28, fontSize: 10, background: '#5a3fd1' }}
                >HR</span>
                <span className="text-muted" style={{ fontSize: 12 }}>
                  HR can view every leave request but cannot approve or reject.
                </span>
              </div>
            </div>

            <div className="text-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
              <i className="ri-information-line me-1" />
              The reporting manager approves or rejects each request — their decision is final. HR has view-only access.
            </div>
          </div>
        </CheckRow>
      </SectionCard>
    </>
  );
}

function YearEndSectionView({ cfg, update }: { cfg: YearEndConfig; update: (p: Partial<YearEndConfig>) => void }) {
  return (
    <>
      <h5 className="fw-bold mb-3">Year End Processing</h5>

      <SectionCard icon="ri-money-dollar-circle-line" iconBg="#fde8c4" title="Encashment">
        <CheckRow
          checked={cfg.encashmentAllowed}
          onChange={v => update({ encashmentAllowed: v })}
          label="Leave encashment is allowed"
        />
      </SectionCard>

      <SectionCard icon="ri-arrow-go-back-line" iconBg="#fde8c4" title="Carry Forward">
        <div className="text-muted mb-2" style={{ fontSize: 12.5 }}>
          What happens to the remaining leave balances (if any) at the end of the year?
        </div>
        <div style={{ width: '100%', maxWidth: 360 }}>
          <MasterSelect
            value={cfg.carryForward}
            onChange={v => update({ carryForward: v as YearEndConfig['carryForward'] })}
            options={[
              { value: 'reset',        label: 'Reset to zero' },
              { value: 'carry_capped', label: 'Carry forward (capped)' },
              { value: 'carry_all',    label: 'Carry forward all' },
            ]}
          />
        </div>

        <div className="mt-3">
          <CheckRow
            checked={cfg.carriedExpiresIn.enabled}
            onChange={v => update({ carriedExpiresIn: { ...cfg.carriedExpiresIn, enabled: v } })}
            label={
              <span className="d-inline-flex align-items-center gap-2 flex-wrap">
                Carried forward leave expire in
                <input
                  type="number"
                  className="lts-input"
                  style={{ width: 80 }}
                  placeholder="ex: 90"
                  value={cfg.carriedExpiresIn.days}
                  onChange={e => update({ carriedExpiresIn: { ...cfg.carriedExpiresIn, days: Number(e.target.value) || 0 } })}
                  disabled={!cfg.carriedExpiresIn.enabled}
                />
                days
              </span>
            }
          />
          <CheckRow
            checked={cfg.expiryUnchanged}
            onChange={v => update({ expiryUnchanged: v })}
            label="Expiry date of any leave remains unchanged whether through previous carry forward or the expiry settings."
          />
          <CheckRow
            checked={cfg.applyForNextYear}
            onChange={v => update({ applyForNextYear: v })}
            label="Employees can apply leave for next calendar year"
          />
        </div>
      </SectionCard>

      <div className="lts-info-banner lts-info-banner-success">
        <i className="ri-information-line" />
        Changed your leave plan after YEP and then rolled it back? <a href="#yep-rollback">Know the repercussions here.</a>
      </div>
    </>
  );
}

function ProbationSectionView({ cfg, update }: { cfg: ProbationConfig; update: (p: Partial<ProbationConfig>) => void }) {
  return (
    <>
      <h5 className="fw-bold mb-3">Probation</h5>

      <SectionCard icon="ri-user-3-line" iconBg="#ece6ff" title="Accrual for Probation">
        <CheckRow
          checked={cfg.prorateFirstMonth.enabled}
          onChange={v => update({ prorateFirstMonth: { ...cfg.prorateFirstMonth, enabled: v } })}
          label="Prorate leave in the 1st month of joining based on"
        >
          <RadioRow
            selected={cfg.prorateFirstMonth.basis === 'date'}
            onSelect={() => update({ prorateFirstMonth: { ...cfg.prorateFirstMonth, basis: 'date' } })}
            label="Date of Joining"
          />
          <RadioRow
            selected={cfg.prorateFirstMonth.basis === 'range'}
            onSelect={() => update({ prorateFirstMonth: { ...cfg.prorateFirstMonth, basis: 'range' } })}
            label="Range of date of joining"
          />
        </CheckRow>
        <CheckRow
          checked={cfg.accrueDuringProbation}
          onChange={v => update({ accrueDuringProbation: v })}
          label="During probation accrue leave"
        />
        <div className="lts-nested-block">
          <div className="text-muted mb-2" style={{ fontSize: 12.5 }}>After probation ends, start accrual:</div>
          <RadioRow
            selected={cfg.afterProbationStart === 'after_wait'}
            onSelect={() => update({ afterProbationStart: 'after_wait' })}
            label={
              <span className="d-inline-flex align-items-center gap-2 flex-wrap">
                After a waiting period of
                <input
                  type="number"
                  className="lts-input"
                  style={{ width: 80 }}
                  placeholder="Ex: 10"
                  value={cfg.waitingDays}
                  onChange={e => update({ waitingDays: Number(e.target.value) || 0 })}
                  disabled={cfg.afterProbationStart !== 'after_wait'}
                />
                days
              </span>
            }
          />
          <RadioRow
            selected={cfg.afterProbationStart === 'immediate'}
            onSelect={() => update({ afterProbationStart: 'immediate' })}
            label="Immediately"
          />

          <div className="text-muted mt-3 mb-2" style={{ fontSize: 12.5 }}>Prorate leave after probation end based on:</div>
          <RadioRow
            selected={cfg.prorateAfterProbationBasis === 'date'}
            onSelect={() => update({ prorateAfterProbationBasis: 'date' })}
            label="Probation end date"
          />
          <RadioRow
            selected={cfg.prorateAfterProbationBasis === 'range'}
            onSelect={() => update({ prorateAfterProbationBasis: 'range' })}
            label="Range of probation end date"
          />
        </div>
      </SectionCard>

      <SectionCard icon="ri-file-list-3-line" iconBg="#dbeafe" title="Leave Application During Probation">
        <CheckRow
          checked={cfg.newJoinersAfter.enabled}
          onChange={v => update({ newJoinersAfter: { ...cfg.newJoinersAfter, enabled: v } })}
          label={
            <span className="d-inline-flex align-items-center gap-2 flex-wrap">
              New joiners can request leave after
              <input
                type="number"
                className="lts-input"
                style={{ width: 70 }}
                value={cfg.newJoinersAfter.days}
                onChange={e => update({ newJoinersAfter: { ...cfg.newJoinersAfter, days: Number(e.target.value) || 0 } })}
                disabled={!cfg.newJoinersAfter.enabled}
              />
              days of their
              <select
                className="lts-input"
                style={{ width: 150 }}
                value={cfg.newJoinersAfter.basis}
                onChange={e => update({ newJoinersAfter: { ...cfg.newJoinersAfter, basis: e.target.value } })}
                disabled={!cfg.newJoinersAfter.enabled}
              >
                <option value="joining_date">Joining Date</option>
                <option value="probation_end">Probation End</option>
                <option value="confirmation_date">Confirmation Date</option>
              </select>
            </span>
          }
        />
        <CheckRow
          checked={cfg.maxDuringProbation.enabled}
          onChange={v => update({ maxDuringProbation: { ...cfg.maxDuringProbation, enabled: v } })}
          label={
            <span className="d-inline-flex align-items-center gap-2 flex-wrap">
              Maximum
              <input
                type="number"
                className="lts-input"
                style={{ width: 70 }}
                value={cfg.maxDuringProbation.days}
                onChange={e => update({ maxDuringProbation: { ...cfg.maxDuringProbation, days: Number(e.target.value) || 0 } })}
                disabled={!cfg.maxDuringProbation.enabled}
              />
              days of leave is allowed during probation
            </span>
          }
        />
      </SectionCard>

      <SectionCard icon="ri-calendar-check-line" iconBg="#fde8c4" title="Year End Processing for Probation">
        <div className="text-muted" style={{ fontSize: 12.5 }}>
          Inherits the parent leave-type's Year End Processing rules. Override only if probation employees should follow a different carry-forward / encashment policy.
        </div>
      </SectionCard>
    </>
  );
}

function NoticePeriodSectionView({ cfg, update }: { cfg: NoticePeriodConfig; update: (p: Partial<NoticePeriodConfig>) => void }) {
  return (
    <>
      <h5 className="fw-bold mb-3">Notice Period</h5>

      <SectionCard icon="ri-cup-line" iconBg="#fee2e2" title="Accrual for Notice Period">
        <CheckRow
          checked={cfg.prorateOnExit}
          onChange={v => update({ prorateOnExit: v })}
          label="For employees leaving, leave is prorated based on their exit date"
        />
      </SectionCard>

      <SectionCard icon="ri-file-list-3-line" iconBg="#dbeafe" title="Leave Application During Notice Period">
        <CheckRow
          checked={cfg.noticeExtension.enabled}
          onChange={v => update({ noticeExtension: { ...cfg.noticeExtension, enabled: v } })}
          label={
            <span className="d-inline-flex align-items-center gap-2 flex-wrap">
              Leave taken in notice period will extend it by
              <input
                type="number"
                className="lts-input"
                style={{ width: 70 }}
                value={cfg.noticeExtension.times}
                onChange={e => update({ noticeExtension: { ...cfg.noticeExtension, times: Number(e.target.value) || 0 } })}
                disabled={!cfg.noticeExtension.enabled}
              />
              time(s) for each leave availed
            </span>
          }
        />
      </SectionCard>

      <SectionCard icon="ri-calendar-check-line" iconBg="#fde8c4" title="Year End Processing for Notice Period">
        <div className="text-muted" style={{ fontSize: 12.5 }}>
          Inherits the parent leave-type's Year End Processing rules during notice. Override only if exiting employees should follow a different carry-forward / encashment policy.
        </div>
      </SectionCard>
    </>
  );
}

