import { saveXlsx } from '../../utils/xlsxBoldHeader';
import { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import { Col, Row } from 'reactstrap';
import { useToast } from '../../contexts/ToastContext';
import { MasterSelect, MasterDatePicker, MasterFormStyles } from '../master/masterFormKit';
/* The same PF / PT maths the Employee form, Revise Salary and the onboarding
   wizard use, so no two screens can quote a different deduction for one
   employee. (#220) */
import { pfDeduction } from '../../utils/salaryBreakup';
import SalaryStructureModal, { type SalaryEmployeeLite } from '../../components/SalaryStructureModal';
import PayslipViewerModal from '../../components/PayslipViewerModal';
import HeaderFooterPanel, {
  DEFAULT_HEADER, DEFAULT_FOOTER,
  type HeaderConfig, type FooterConfig,
} from '../hrms/doc-templates/HeaderFooterPanel';
import api from '../../api';
import { assertApiBlob } from '../../utils/downloadFile';
import { useAuth } from '../../contexts/AuthContext';
import { draftFilesKey, saveDraftFiles, loadDraftFiles, deleteDraftFiles } from '../../utils/draftFileStore';
import { type AdvanceRequestRow } from '../../components/AdvanceRequestsTable';
import {
  RaiseHiringRequestModal,
  HiringRequestsListModal,
  ViewHiringRequestModal,
  apiToHiringRequestRow,
  type HiringRequestRow,
} from '../recruitment/HrRecruitment';
import './EmployeeProfile.css';
import ImageCropperModal from '../../components/ui/ImageCropperModal';
import { Shimmer } from '../../components/ui/Shimmer';
import FullPageLoader from '../../components/ui/FullPageLoader';
import { resolveFileUrl } from '../../utils/resolveFileUrl';
import { leaveTypesApi, leaveRequestsApi, ApiLeaveRequest } from '../hrms/leavePlansApi';
import LeaveSummaryPanel from './LeaveSummaryPanel';
import HolidayCalendarPanel from './HolidayCalendarPanel';
import { EpModal } from './EmployeeProfileShared';
import { markExpenseChanged, expenseChangedAt, onExpenseChanged } from '../../utils/expenseBus';
import { EmployeeProfileProvider, type EmployeeProfileCtx } from './EmployeeProfileContext';
import AttendanceTab from './tabs/AttendanceTab';
import ProfileTab from './tabs/ProfileTab';
import JobTab from './tabs/JobTab';
import VaultTab from './tabs/VaultTab';
import PayrollTab from './tabs/PayrollTab';
import ExpenseTab from './tabs/ExpenseTab';
import HiringTab from './tabs/HiringTab';

// Attachment limits. Each file is capped at 2 MB and the whole claim's
// receipts at 5 MB total. The total cap keeps a single claim's multipart
// POST under PHP's `post_max_size`, which is what produced the "Post data
// too long" (HTTP 413) error QA hit when several receipts were attached.
const UPLOAD_MAX_FILE_BYTES = 2 * 1024 * 1024;    // 2 MB per file
const UPLOAD_MAX_TOTAL_BYTES = 5 * 1024 * 1024;   // 5 MB total per claim
const UPLOAD_ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'];
const UPLOAD_ALLOWED_EXT = /\.(pdf|jpe?g|png)$/i;
const fmtMB = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;
/** Validate newly-picked files against the per-file and per-claim total
 *  caps. `existing` is whatever is already attached to this claim so the
 *  5 MB total is enforced across the whole claim, not just this batch. */
function filterValidUploads(picked: File[], existing: File[] = []): { accepted: File[]; errors: string[] } {
  const accepted: File[] = [];
  const errors: string[] = [];
  // Seed the running total from files already attached so re-picking can't
  // sneak past the 5 MB ceiling one batch at a time.
  let runningTotal = existing.reduce((n, f) => n + f.size, 0);
  for (const f of picked) {
    // Some browsers leave File.type empty (e.g. drag-drop on Windows), so
    // fall back to the extension when the MIME type isn't conclusive.
    const typeOk = UPLOAD_ALLOWED_MIME.includes(f.type) || UPLOAD_ALLOWED_EXT.test(f.name);
    if (!typeOk) { errors.push(`${f.name}: unsupported format (only PDF, JPG, PNG)`); continue; }
    if (f.size > UPLOAD_MAX_FILE_BYTES) { errors.push(`${f.name}: larger than 2 MB (${fmtMB(f.size)})`); continue; }
    if (runningTotal + f.size > UPLOAD_MAX_TOTAL_BYTES) {
      errors.push(`${f.name}: skipped — would push this claim over the 5 MB total`);
      continue;
    }
    runningTotal += f.size;
    accepted.push(f);
  }
  return { accepted, errors };
}
export interface EmployeeProfileTarget {
  id: string;
  name: string;
  email: string;
  initials?: string;
  accent?: string;
  department?: string;
  designation?: string;
  primaryRole?: string;
  ancillaryRole?: string | string[] | null;
  /** Multi-role array — populated by HrEmployees' apiToUiRow from the
   *  server-side `ancillary_roles_resolved` accessor. Preferred over the
   *  legacy single `ancillaryRole`. */
  ancillaryRoles?: string[];
  manager?: string;
  /** Passport-size photo URL — populated by ProfileRouter and HrEmployees
   *  apiToUiRow. The hero avatar (and a couple of fallback render sites)
   *  read it. */
  photoUrl?: string | null;
  profile?: number;
  onboarding?: 'Completed' | 'In Progress' | 'Pending';
  status?: 'active' | 'on_leave' | 'high_attention' | 'probation' | 'inactive';
  enabled?: boolean;
}
interface Props {
  employeeId: string;
  employee?: EmployeeProfileTarget;
  onBack: () => void;
}
type TabKey = 'profile' | 'job' | 'attendance' | 'vault' | 'payroll' | 'expense' | 'apply_leave' | 'holidays' | 'hiring';

/** Coerce a value that may be a plain string OR a relation object
 *  (e.g. department `{id, name, code}`) down to a renderable string.
 *  Guards against "Objects are not valid as a React child" when a caller
 *  passes the raw API row instead of a flattened name. */
const asName = (v: unknown): string =>
  v && typeof v === 'object' ? String((v as any).name ?? (v as any).title ?? '') : (v == null ? '' : String(v));
/** First day of the month AFTER the given ISO date (defaults to today).
 *  Salary recovery on an advance can only begin in the month following the
 *  request — the current month's payroll is already in flight (CBC #93). */
/**
 * Latest month recovery may begin — the end of the same month one year on.
 *
 * The picker had a floor but no ceiling, so 04-Jan-2040 was selectable against a
 * request raised in Aug 2026 (CBC #157). A recovery that starts more than a year
 * after the advance is taken is not a schedule, it is an open-ended loan.
 */
const recoveryLatestStart = (iso?: string | null): string => {
  const base = /^(\d{4})-(\d{2})/.exec(String(iso || ''));
  const now = new Date();
  const y = base ? Number(base[1]) : now.getFullYear();
  const m = base ? Number(base[2]) : now.getMonth() + 1;   // 1-based
  // Day 0 of month m (1-based → 0-based m means the NEXT month) is the last day
  // of month m, one year on.
  const d = new Date(y + 1, m, 0);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const nextMonthFirst = (iso?: string | null): string => {
  const base = /^(\d{4})-(\d{2})/.exec(String(iso || ''));
  const now = new Date();
  const y = base ? Number(base[1]) : now.getFullYear();
  const m = base ? Number(base[2]) : now.getMonth() + 1;   // 1-based
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-01`;
};
type PayrollTab = 'summary' | 'details';
type VaultTab = 'employee' | 'organizational' | 'exit';
type ExpenseFilter = 'all' | 'approved' | 'rejected' | 'pending' | 'draft';

/**
 * Per-instalment amount for an advance recovery — ROUNDED DOWN, never nearest.
 *
 * Math.round over-collects whenever the division doesn't come out even:
 * ₹5,00,000 over 120 months is ₹4,166.67, rounded to ₹4,167, and 120 × ₹4,167
 * is ₹5,00,040 — ₹40 more than the employee ever borrowed. (QA #132 reported
 * the same ₹40 overshoot on a ₹92,90,000 advance.) Flooring guarantees the
 * instalments can only ever total LESS than the advance; the shortfall is
 * cleared by the final instalment, which advFinalCycle() prices.
 */
function advPerCycle(amount: number, cycles: number): number {
  if (!(amount > 0) || !(cycles > 0)) return 0;
  return Math.max(1, Math.floor(amount / cycles));
}

/** The last instalment absorbs the remainder, so the schedule totals exactly. */
function advFinalCycle(amount: number, cycles: number): number {
  const per = advPerCycle(amount, cycles);
  if (!per || cycles < 1) return 0;
  return +(amount - per * (cycles - 1)).toFixed(2);
}
export default function EmployeeProfile({ employeeId, employee, onBack }: Props) {
  const initials = employee?.initials
    || (employee?.name ? employee.name.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase() : 'EM');
  const accent = employee?.accent || '#7c5cfc';

  // A disabled employee must read "Inactive" here regardless of the raw
  // `status` field — fixing the mismatch where the list showed "Disabled" but
  // the profile, going by status alone, still showed "Active". This must work
  // for BOTH entry paths:
  //   • navigated from the list → carries the computed `enabled` flag
  //   • deep-link / refresh → carries the raw backend record (no `enabled`,
  //     and status may be 'terminated'/'resigned' or it may be soft-deleted).
  // So we treat any of those signals as disabled (mirrors HrEmployees
  // apiToUiRow's `enabled` derivation).
  const rawStatus = String((employee as any)?.status ?? '').toLowerCase();
  const isDisabled =
    employee?.enabled === false
    || (employee as any)?.deleted_at != null
    || ['inactive', 'terminated', 'resigned'].includes(rawStatus);

  const statusTone =
      isDisabled                            ? { bg: 'rgba(255,255,255,0.18)', dot: '#94a3b8', label: 'Inactive' }
    : employee?.status === 'active'         ? { bg: 'rgba(255,255,255,0.18)', dot: '#22c55e', label: 'Active' }
    : employee?.status === 'on_leave'       ? { bg: 'rgba(255,255,255,0.18)', dot: '#f59e0b', label: 'On Leave' }
    : employee?.status === 'high_attention' ? { bg: 'rgba(255,255,255,0.18)', dot: '#ef4444', label: 'High Attention' }
    : employee?.status === 'probation'      ? { bg: 'rgba(255,255,255,0.18)', dot: '#3b82f6', label: 'Probation' }
    : employee?.status === 'inactive'       ? { bg: 'rgba(255,255,255,0.18)', dot: '#94a3b8', label: 'Inactive' }
    :                                          { bg: 'rgba(255,255,255,0.18)', dot: '#22c55e', label: 'Active' };

  const [tab, setTab] = useState<TabKey>('profile');

  /* Every tab starts at the top of its own content (#210).
   *
   * The profile is a fixed fullscreen overlay and `.ep-content-pane` — not the
   * window — is the element that scrolls. Switching tabs swaps the children
   * but leaves the pane's scrollTop where the previous tab left it, so after
   * scrolling down Profile Details and moving to Expense Details the new tab
   * opened part-way down: its heading and first cards sat above the viewport
   * and read as "cut off".
   *
   * Reset the pane rather than the window (window.scrollTo would be a no-op
   * here) and do it without smooth behaviour — a tab switch should land
   * already at the top, not animate there. */
  const contentPaneRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    contentPaneRef.current?.scrollTo({ top: 0, left: 0 });
  }, [tab]);
  const [payrollTab, setPayrollTab] = useState<PayrollTab>('summary');
  const [vaultTab, setVaultTab] = useState<VaultTab>('employee');
  /* The hero lists at most two ancillary roles; the rest live behind
     "+N more". Nine chips wrapped the identity block onto a second row
     and pushed the tab bar down with it. (#189) */
  const [rolesOpen, setRolesOpen] = useState(false);
  const rolesPopRef = useRef<HTMLSpanElement | null>(null);
  /* Escape collapses it. No outside-click close: the chips open in the line
     itself, so a click anywhere else is not a dismissal. */
  useEffect(() => {
    if (!rolesOpen) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setRolesOpen(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [rolesOpen]);
  const [expenseFilter, setExpenseFilter] = useState<ExpenseFilter>('all');
  // Free-text search over the Expense / Advance tables. Applied on top of the
  // status filter so the table, the "Showing N" counter and Export all narrow
  // to matching rows. Empty = no narrowing.
  const [expenseSearch, setExpenseSearch] = useState('');

  // ── Manager detection — the "Hiring Requests" tab is gated to people
  //   who actually manage someone (i.e. someone else's reporting_manager
  //   points at them). Fetched once via /my-team/employees so the gate
  //   is independent of whether the team has filed any expense claims /
  //   advances yet.
  const [isManager, setIsManager] = useState<boolean>(false);
  const [teamSize, setTeamSize] = useState<number>(0);
  // Hiring Requests state — filled only when the manager opens the tab
  // (lazy fetch). The list+raise modals reuse the existing HrRecruitment
  // components so we don't duplicate the form / KPI rendering logic.
  const [hiringRequests, setHiringRequests] = useState<HiringRequestRow[]>([]);
  const [hiringLoading, setHiringLoading] = useState<boolean>(false);
  const [raiseHiringOpen, setRaiseHiringOpen] = useState<boolean>(false);
  // When set, the Raise modal opens in EDIT mode to resume a saved Draft.
  const [hiringEditing, setHiringEditing] = useState<any | null>(null);
  // When set, opens the read-only View modal for a single hiring request.
  const [hiringViewing, setHiringViewing] = useState<any | null>(null);
  const [listHiringOpen, setListHiringOpen] = useState<boolean>(false);
  const [hiringRefreshKey, setHiringRefreshKey] = useState<number>(0);

  // Full employee record from /employees/{id} — drives the Personal /
  // Contact / Address sections so every field reflects what the admin
  // actually saved (was previously hardcoded with sample data).
  const [empDetail, setEmpDetail] = useState<any>(null);
  // Drives the shimmer placeholders shown across the Profile / Job tabs
  // while the /employees/{id} fetch is in flight. Without this every
  // field rendered "—" for the first 200-500ms which looked broken.
  const [empDetailLoading, setEmpDetailLoading] = useState(true);

  /* Login-password state for the Set/Reset Password dialog, from
     EmployeeController::passwordStatusFor(). This cannot be worked out on the
     client: users.password is seeded with a random value the moment an account
     is created, so it is never empty and "is a password set?" has no answer
     there. The server reports the change counter, the forced-reset flag and
     whether the person has ever signed in. */
  const pwStatus: {
    state?: 'no_login' | 'never_changed' | 'changed' | 'reset_required';
    change_count?: number;
    changed_at?: string | null;
    never_logged_in?: boolean;
  } | null = empDetail?.password_status ?? null;

  /* One sentence describing the current state, or null when there is no login
     account to describe (that case is already refused by the API with its own
     message, so a banner would only repeat it). */
  const pwStatusLine = (() => {
    if (!pwStatus?.state || pwStatus.state === 'no_login') return null;

    if (pwStatus.state === 'reset_required') {
      return {
        tone: 'danger',
        icon: 'ri-error-warning-line',
        text: 'Reset required — the previous password has already stopped working.',
      };
    }
    if (pwStatus.state === 'never_changed') {
      return {
        tone: 'warning',
        icon: 'ri-information-line',
        text: 'No password has been set yet — still the one generated during onboarding.',
      };
    }

    const when = pwStatus.changed_at
      ? new Date(pwStatus.changed_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      : null;
    const count = Number(pwStatus.change_count) || 0;
    const times = count === 1 ? 'once' : `${count} times`;
    return {
      tone: 'success',
      icon: 'ri-shield-check-line',
      text: when
        ? `Password is set — last changed ${when}, ${times} in total.`
        : `Password is set — changed ${times}.`,
    };
  })();

  // Ancillary roles for the header + Job tab. Prefer the freshly-fetched
  // empDetail.ancillary_roles_resolved (the full multi-role list from the
  // ancillary_role_ids JSON column) — the navigation-state `employee` row
  // often only carries the single legacy ancillaryRole, which is why the
  // profile showed just one role while the edit form showed all of them.
  const ancillaryList: string[] = Array.isArray(empDetail?.ancillary_roles_resolved) && empDetail.ancillary_roles_resolved.length > 0
    ? empDetail.ancillary_roles_resolved.map((r: any) => r?.name ?? '').filter(Boolean)
    : Array.isArray(employee?.ancillaryRoles) && employee.ancillaryRoles.length > 0
      ? employee.ancillaryRoles.filter(Boolean)
      : Array.isArray(employee?.ancillaryRole)
        ? (employee?.ancillaryRole as string[]).filter(Boolean)
        : (employee?.ancillaryRole ? [employee.ancillaryRole as string] : []);

  // The "Employee ID" shown under the name must be the emp_code (EMP-017),
  // never the raw numeric DB id. The route slug (`employeeId`) and the list's
  // `employee.id` can be either, so prefer the resolved emp_code and fall back
  // to any value that isn't purely numeric — otherwise show a dash.
  const displayEmpCode = (() => {
    const isCode = (v: unknown) => !!v && !/^\d+$/.test(String(v));
    return empDetail?.emp_code
      || (isCode(employee?.id) ? String(employee?.id) : '')
      || (isCode(employeeId)   ? String(employeeId)   : '')
      || '—';
  })();
  useEffect(() => {
    let cancelled = false;
    const ident = String(employeeId || '').trim();
    if (!ident) { setEmpDetailLoading(false); return; }
    // Fetch the full record DIRECTLY by the URL identifier. The backend's
    // resolveIdParam accepts an encrypted id, a numeric id, or an EMP-###
    // code, and show() lets an employee read their OWN record without the
    // master.employees grant. The old two-step (GET /employees?search=… then
    // /employees/{id}) routed through the permission-gated index, so an
    // ordinary employee (no module grant) got a 403 there — empDetail never
    // loaded, the Payment card showed dashes and the bank-details Edit modal
    // had nothing to prefill and no id to save (#35 reopen).
    setEmpDetailLoading(true);
    (async () => {
      try {
        const r = await api.get(`/employees/${encodeURIComponent(ident)}`);
        if (!cancelled) setEmpDetail(r.data?.employee || r.data || null);
      } catch {
        // Non-fatal — the page still renders the props-passed lightweight row.
      } finally {
        if (!cancelled) setEmpDetailLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [employeeId]);

  /* Re-read just the password state after a change, so reopening the dialog in
     the same session doesn't still say "no password has been set yet".
     Deliberately not computed locally: must_reset_password is cleared by
     AuthController::changePassword and ForgotPasswordController::resetPassword
     but NOT by EmployeeController::setPassword, so after an HR reset the flag
     may legitimately still be standing and only the server knows. Patching one
     key instead of refetching into empDetail keeps the page off its shimmer. */
  const refreshPasswordStatus = async () => {
    const ident = String(employeeId || '').trim();
    if (!ident) return;
    try {
      const r = await api.get(`/employees/${encodeURIComponent(ident)}`);
      const next = (r.data?.employee || r.data || null)?.password_status ?? null;
      setEmpDetail((d: any) => (d ? { ...d, password_status: next } : d));
    } catch {
      // Non-fatal — the banner keeps its previous value until the next load.
    }
  };

  // Real salary structure (Payroll tab) — the employee's active structure, so
  // the compensation card / Revise Salary reflect actual payroll data, not the
  // sample numbers this tab used to hardcode.
  const [salaryStruct, setSalaryStruct] = useState<any>(null);
  const [salaryModalOpen, setSalaryModalOpen] = useState(false);
  /* Re-read after a revision is saved. No longer bound to an effect of its
     own: the payslip effect below already fetches every version on open and
     picks the active one out, so running this on mount too was the same
     employee's structures fetched twice. Kept because saving a revision has
     to refresh both lists, and it now updates both rather than leaving the
     version history showing the state before the save. */
  const reloadSalaryStruct = () => {
    const empId = empDetail?.id;
    if (!empId) return;
    api.get('/salary-structures', { params: { employee_id: empId } })
      .then(res => {
        const all = Array.isArray(res.data?.data) ? res.data.data : [];
        setSalaryVersions(all);
        setSalaryStruct(all.find((s: any) => s?.status === 'active') ?? null);
      })
      .catch(() => { setSalaryVersions([]); setSalaryStruct(null); });
  };

  // Real compensation derived from the structure (falls back to the employee's
  // annual_salary, then to 0). Drives the Current Compensation card.
  const realMonthlyGross = salaryStruct ? Number(salaryStruct.monthly_gross) || 0
    : (empDetail?.annual_salary ? Math.round(Number(empDetail.annual_salary) / 12) : 0);
  const realAnnualCtc = salaryStruct ? Math.round((Number(salaryStruct.monthly_gross) || 0) * 12)
    : (empDetail?.annual_salary ? Math.round(Number(empDetail.annual_salary)) : 0);
  const fmtRupee = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n || 0);

  // Lightweight employee shape for the shared SalaryStructureModal.
  const salaryEmpLite: SalaryEmployeeLite | null = empDetail?.id ? {
    employee_id: empDetail.id,
    name: empDetail.display_name || `${empDetail.first_name ?? ''} ${empDetail.last_name ?? ''}`.trim() || (employee?.name || ''),
    emp_code: empDetail.emp_code,
    pf_eligible: !!empDetail.pf_eligible,
    // Without these the modal fell back to Statutory / no ESI and wrote that back over the Employee form.
    pf_type: empDetail.pf_type ?? null,
    esi_applicable: empDetail.esi_applicable === true || String(empDetail.esi_applicable ?? '').toLowerCase() === 'yes',
    /* Lets the modal say when the employee is off payroll entirely — otherwise
       it shows PF ticked for someone no run will ever price. Null is the legacy
       "never set" state and has always meant on. (#36) */
    enable_payroll: (empDetail as any).enable_payroll == null ? true : !!(empDetail as any).enable_payroll,
    date_of_joining: empDetail.date_of_joining ? String(empDetail.date_of_joining).slice(0, 10) : null,
    annual_salary: empDetail.annual_salary != null ? Number(empDetail.annual_salary) : null,
    has_structure: !!salaryStruct,
    structure_id: salaryStruct?.id ?? null,
    monthly_gross: realMonthlyGross,
    version: salaryStruct?.version ?? null,
    effective_from: salaryStruct?.effective_from ?? null,
  } : null;

  // ── Real payslip history + salary versions (Payroll tab) ──────────────
  const MONTH_ABBR_FULL: Record<string, string> = {
    Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', May: 'May', Jun: 'June',
    Jul: 'July', Aug: 'August', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December',
  };
  const [payslipHistory, setPayslipHistory] = useState<any[]>([]);
  const [salaryVersions, setSalaryVersions] = useState<any[]>([]);
  const [viewSlip, setViewSlip] = useState<any>(null);
  useEffect(() => {
    const empId = empDetail?.id;
    if (!empId) return;
    api.get(`/payroll/employee/${empId}/payslips`)
      .then(res => setPayslipHistory(Array.isArray(res.data?.data) ? res.data.data : []))
      .catch(() => setPayslipHistory([]));
    /* One read of the structures, not two.
     *
     * reloadSalaryStruct() above asked the same endpoint for the SAME employee
     * with active_only=1, which is `where status = active` server-side — a
     * strict subset of what this call already returns. Two requests, and on a
     * server each one costs a framework boot before it does any work.
     *
     * The active row is picked out here instead. The endpoint orders by id
     * descending and nothing else, so filtering the full list preserves the
     * order and [0] is the same row active_only=1 would have given. */
    api.get('/salary-structures', { params: { employee_id: empId } })
      .then(res => {
        const all = Array.isArray(res.data?.data) ? res.data.data : [];
        setSalaryVersions(all);
        setSalaryStruct(all.find((s: any) => s?.status === 'active') ?? null);
      })
      .catch(() => { setSalaryVersions([]); setSalaryStruct(null); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empDetail?.id]);

  /* Load a payslip's full breakup into the shared viewer.
   *
   * QA #85 — the viewer used to be rendered with whatever `viewSlip` currently
   * held while this request was still in flight, and every figure it draws
   * comes from that object. On first open it was null, so the modal fell back
   * to its own defaults and showed "March", empty earnings and deductions, and
   * zeroed day counts — then swapped to the real month, salary, PF and
   * professional tax a moment later. Switching months from Recent Payslips was
   * worse: the PREVIOUS month's figures stayed on screen under the new month's
   * heading until the fetch landed.
   *
   * PayslipViewerModal already had a `loading` prop for exactly this (added for
   * QA #94, and passed by the HR-side caller in HrPayroll) — this caller simply
   * never passed it, so the guard was dead code on the employee-login path.
   *
   * `payslipReq` is a race guard: Recent Payslips lets a second month be
   * clicked while the first is still loading, and without it a slow earlier
   * response can land last and leave the wrong month's money on screen. Only
   * the newest request is allowed to write state or clear the spinner. */
  const [slipLoading, setSlipLoading] = useState(false);
  const payslipReq = useRef(0);
    const slipCache = useRef<Map<number, any>>(new Map());
  const loadSlip = (payslipId?: number, label?: string) => {
    if (!payslipId) return;
    // A payslip's breakup doesn't change once shown — reuse it so flipping
    // through recent months (or re-opening one) is instant, not a fresh fetch.
    const cached = slipCache.current.get(payslipId);
    if (cached) {
      payslipReq.current++;           // supersede any in-flight fetch
      setViewSlip(cached);
      setSlipLoading(false);
      return;
    }
    const reqId = ++payslipReq.current;
    setSlipLoading(true);
    api.get(`/payroll/payslip/${payslipId}`)
      .then(res => {
        if (reqId !== payslipReq.current) return;   // superseded — drop it
        const d = res.data?.data ?? {};
        const [mAbbr, y] = String(label || '').split(' ');
        const built = {
          id: payslipId,
          earnings: (d.earningsBreakup ?? []).map((c: any) => ({ label: c.label, amount: Number(c.amount) || 0 })),
          deductions: (d.deductionsBreakup ?? []).map((c: any) => ({ label: c.label, amount: Number(c.amount) || 0 })),
          // Why an expected deduction (PF today) is absent from a slip that was
          // finalized before it applied — otherwise the section is simply short
          // a line, with nothing saying so. (#130)
          notices: Array.isArray(d.notices) ? d.notices : [],
          isFinal: d.is_final,
          company: d.company,
          month: MONTH_ABBR_FULL[mAbbr] || mAbbr || 'March',
          year: y || String(new Date().getFullYear()),
          /* workingDays FIRST — this feeds the viewer's "Payable Days" tile.
             It was reading totalMonthDays (the calendar length of the month),
             so an August slip showed "Payable Days 31" against "Paid Days 27"
             and read as a 4-day shortfall for an employee who had not missed a
             single day. The month's own length already has its own tile ("Days
             in Month"), which the viewer computes itself — this one has to be
             the payable WORKING days or the two cannot be compared. #114 */
          working: d.workingDays ?? d.totalMonthDays, present: d.present, paid: d.paidDays, lop: d.lopDays,
          weekOff: d.weekOffDays, lateLop: d.lateLopDays, perDay: d.perDayRate ?? null, perDaySalary: d.perDaySalary ?? null,
          /* Which salary version priced this month — the slip is costed on
             the version in force during its window, not the one current
             today, and without this the two look like a mismatch. */
          salaryVersion: typeof d.salaryVersion === 'number' ? d.salaryVersion : null,
          salaryVersionFrom: d.salaryVersionFrom ?? null,
          salaryVersions: Array.isArray(d.salaryVersions) ? d.salaryVersions : [],
        };
        slipCache.current.set(payslipId, built);
        setViewSlip(built);
      })
      .catch(() => { /* keep prior */ })
      .finally(() => {
        // Only the newest request clears the spinner — an outdated one finishing
        // late must not uncover a body the current request has not filled yet.
        if (reqId === payslipReq.current) setSlipLoading(false);
      });
  };
  const openLatestPayslip = () => {
    if (!payslipHistory.length) { toast.error('No payslip yet', 'No payroll has been processed for this employee.'); return; }
    const latest = payslipHistory[0];
    loadSlip(latest.payslip_id, latest.label);
    setPaySlipOpen(true);
  };

  // Real salary revision timeline from the structure versions (latest first).
  const realTimeline = salaryVersions.map((v: any) => {
    const d = v.effective_from ? new Date(v.effective_from) : null;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const dateShort = d && !isNaN(d.getTime())
      ? `${String(d.getDate()).padStart(2, '0')}-${months[d.getMonth()]}-${d.getFullYear()}`
      : '—';
    return {
      id: String(v.id),
      current: v.status === 'active',
      dateShort,
      annual: Math.round((Number(v.monthly_gross) || 0) * 12),
      version: v.version,
      note: v.revision_note,
    };
  });

  // Helper — formats a date string like "1985-11-02" → "02-Nov-1985".
  const fmtDate = (raw: any): string => {
    if (!raw) return '—';
    const d = new Date(String(raw));
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-');
  };

  // ── Signed Documents — final, fully-signed copies for this employee.
  // Fetched once when the Vault tab is opened. The route accepts either
  // the numeric employee id or the EMP-### code (the slug the profile
  // already has), so no extra resolve hop is required.
  type SignedDoc = {
    id: number;
    code: string | null;
    status: string;
    template?: { id: number; code: string; name: string; doc_type: string | null } | null;
    content_html: string | null;
    header_config: any;
    footer_config: any;
    signers: Array<{ name: string; role_name: string; action: string; status: string; acted_at: string | null }>;
    updated_at: string;
    /* Set by HrDocumentSignatureController::index and used right below to split
       organizational from exit documents — it was missing from the type, so the
       two filters that read it were type errors the build never surfaced. */
    trigger_keyword?: string | null;
    trigger_point_name?: string | null;
  };
  const [signedDocs, setSignedDocs] = useState<SignedDoc[]>([]);
  /** Templates the employee's current department + designation require, each
   *  carrying whether a signature run already exists for it. */
  const [applicableDocs, setApplicableDocs] = useState<any[]>([]);
  /** Template id currently being sent, so only its own row shows a spinner. */
  const [sendingTemplateId, setSendingTemplateId] = useState<number | null>(null);
  const [signedLoading, setSignedLoading] = useState(false);
  const [signedPreview, setSignedPreview] = useState<SignedDoc | null>(null);
  // Tracks which signed doc is currently being fetched so the Download PDF
  // button (both in the vault table and the preview modal) can show a loader.
  const [downloadingDocId, setDownloadingDocId] = useState<number | null>(null);

  // ── Uploaded employee documents — the rows the employee actually
  // uploaded through onboarding (Aadhaar/PAN/photo/etc.) plus anything HR
  // staff attached later. Drives the Employee Documents subtab below.
  type UploadedDoc = {
    id: number;
    document_key: string;
    status: 'uploaded' | 'verified' | 'rejected';
    original_name: string | null;
    mime_type: string | null;
    size_bytes: number | null;
    uploaded_at: string | null;
    verified_at: string | null;
    rejection_reason: string | null;
    uploader: { id: number; name: string } | null;
    verifier: { id: number; name: string } | null;
    url: string | null;
  };
  const [uploadedDocs, setUploadedDocs] = useState<UploadedDoc[]>([]);
  const [uploadedLoading, setUploadedLoading] = useState(false);
  /* Vault AND Payroll both load these docs, so flipping between the two re-ran
     two requests each time. Remember who's loaded; a 30s window bounds staleness
     and an upload/delete clears it so a change still shows at once. */
  const docsLoaded = useRef<{ emp: number; at: number } | null>(null);

  useEffect(() => {
    // Also load on the Payroll tab: its Identity status reads these uploaded docs.
    if ((tab !== 'vault' && tab !== 'payroll') || !employeeId) return;
    const empNum = Number(empDetail?.id);
    // Already loaded for this employee within the window — reuse what's in state.
    if (Number.isFinite(empNum) && empNum > 0
        && docsLoaded.current?.emp === empNum
        && Date.now() - docsLoaded.current.at < 30000) {
      return;
    }
    let cancelled = false;

    /* BOTH loaders go up here, synchronously, before the first await. (#43)
     *
     * They used to be raised inside the async body, one after the other, and
     * the two fetches ran in sequence. So for the whole duration of the
     * signed-documents request, `uploadedLoading` was still false while
     * `uploadedDocs` was still [] — and the Employee Documents list, which
     * keys its loader off that flag, rendered as a finished empty list. The
     * tab looked like it had loaded and found nothing, for one entire network
     * round-trip, before the real loader finally appeared. That is the missing
     * loader on this ticket: the flag existed and was wired up, it was just
     * raised too late to cover the wait.
     *
     * Raising both before any await means the loader is on screen from the
     * first paint of the tab. */
    setSignedLoading(true);
    setUploadedLoading(true);

    /* …and the two fetches now run CONCURRENTLY. They were sequential only by
       accident of sharing one async block: neither needs the other's result,
       so chaining them doubled the wait the user sits through. */
    const loadSigned = async () => {
      try {
        /* The NUMERIC id, resolved from the record — never the route slug.
           `employeeId` is whatever is in the URL, which is an ENCRYPTED id
           (or an EMP-### code), so `Number(employeeId) || employeeId` sent the
           encrypted string. The controller reads it with `$request->integer()`,
           which turns a non-numeric string into 0, and its filter is
           `if ($empId = ...)` — so the where clause was skipped entirely and
           the endpoint returned every signature run in the tenant. That is the
           "other employees' documents appear in Organizational Documents" bug:
           the vault was rendering the whole company's signed files. */
        const empId = Number(empDetail?.id);
        if (!Number.isFinite(empId) || empId <= 0) {
          // Record not resolved yet — show nothing rather than everything. The
          // effect re-runs once empDetail lands.
          if (!cancelled) setSignedDocs([]);
        } else {
          const { data } = await api.get('/hr-document-signatures', { params: { employee_id: empId } });
          if (!cancelled) setSignedDocs(Array.isArray(data) ? data : []);
        }
      } catch {
        if (!cancelled) setSignedDocs([]);
      } finally {
        if (!cancelled) setSignedLoading(false);
      }
    };

    // Uploaded employee documents — backend route binds {employee} to
    // a numeric id, so we resolve the slug first via the same helper
    // used for profile-photo uploads.
    const loadUploaded = async () => {
      try {
        const empId = await resolveEmployeeUploadId();
        if (cancelled) return;
        const { data } = await api.get(`/employees/${encodeURIComponent(String(empId))}/documents`);
        if (!cancelled) setUploadedDocs(Array.isArray(data) ? data : []);
      } catch {
        if (!cancelled) setUploadedDocs([]);
      } finally {
        if (!cancelled) setUploadedLoading(false);
      }
    };

    // Each settles its own flag, so one failing does not strand the other's
    // loader on screen.
    void Promise.all([loadSigned(), loadUploaded()]).then(() => {
      if (!cancelled && Number.isFinite(empNum) && empNum > 0) {
        docsLoaded.current = { emp: empNum, at: Date.now() };
      }
    });
    return () => { cancelled = true; };
    /* empDetail.id joins the deps: the signed-docs fetch now needs the resolved
       numeric id, and on a cold open the vault tab can render before the
       record has landed. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, employeeId, empDetail?.id]);

  // Pretty-print a document_key like `aadhaar` → "Aadhaar", `prev_3_relieving` → "Prev 3 Relieving"
  const prettyDocKey = (key: string): string =>
    key.split(/[_\-\s]+/).filter(Boolean)
       .map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
       .join(' ');

  const formatBytes = (b: number | null): string => {
    if (!b || b <= 0) return '—';
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / 1024 / 1024).toFixed(1)} MB`;
  };

  const downloadSignedPdf = async (docId: number, code: string | null) => {
    setDownloadingDocId(docId);
    try {
      const resp = await api.get(`/hr-document-signatures/${docId}/download-pdf`, { responseType: 'blob' });
      /* Reject a non-PDF before wrapping it as one — a 200 carrying the SPA's
         index.html or a JSON error would otherwise save/open as a blank
         document with nothing explaining why. (CBC #23) */
      await assertApiBlob(resp.data as Blob, 'pdf');
      const url = URL.createObjectURL(new Blob([resp.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${code || `doc-${docId}`}-signed.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Downloaded', 'Your signed PDF has been saved.');
    } catch (err: any) {
      toast.error('Could not download', err?.response?.data?.message || err?.message || 'Please try again.');
    } finally {
      setDownloadingDocId(null);
    }
  };

  // ── Change-password modal state ─────────────────────────────────────
  // The signed-in employee uses this to rotate their own login password.
  // Backend lives at POST /api/change-password (AuthController::changePassword),
  // which enforces min:8 + confirmed, blocks last-3-password reuse, and
  // dispatches PasswordChangedMail with the new credential. We keep field
  // errors here as a map so the inline <small className="text-danger"> hints
  // light up the right input.
  const [pwOpen, setPwOpen]         = useState(false);
  const [pwCurrent, setPwCurrent]   = useState('');
  const [pwNew, setPwNew]           = useState('');
  const [pwConfirm, setPwConfirm]   = useState('');
  const [pwSaving, setPwSaving]     = useState(false);
  const [pwShow, setPwShow]         = useState<{ cur: boolean; nw: boolean; cf: boolean }>({ cur: false, nw: false, cf: false });
  const [pwErrors, setPwErrors]     = useState<Record<string, string>>({});

  // Password strength rules — matched against the New Password value to
  // drive both the inline checklist and the colored strength bar. Same
  // ruleset used by Profile.tsx / ClientForm.tsx so the experience is
  // consistent across every password input in the app.
  const PW_RULES = [
    'At least 8 characters',
    'One uppercase letter',
    'One lowercase letter',
    'One number',
  ] as const;
  const validatePwRules = (pw: string): string[] => {
    const failed: string[] = [];
    if (pw.length < 8)        failed.push('At least 8 characters');
    if (!/[A-Z]/.test(pw))    failed.push('One uppercase letter');
    if (!/[a-z]/.test(pw))    failed.push('One lowercase letter');
    if (!/[0-9]/.test(pw))    failed.push('One number');
    return failed;
  };
  // Bonus rule for visual strength only — not required, but bumps the
  // bar to 5/5 and labels it "Strong" so users have a target to aim at.
  const pwHasSymbol = (pw: string) => /[^A-Za-z0-9]/.test(pw);
  const pwStrength = (() => {
    if (!pwNew) return { level: 0, text: '', barColor: '', barTextClass: '' };
    const passed = 4 - validatePwRules(pwNew).length + (pwHasSymbol(pwNew) ? 1 : 0);
    const labels = ['', 'Weak', 'Weak', 'Fair', 'Good', 'Strong'];
    const colors = ['', '#ef4444', '#ef4444', '#f97316', '#eab308', '#10b981'];
    const text   = ['', 'text-danger', 'text-danger', 'text-warning', 'text-warning', 'text-success'];
    return { level: passed, text: labels[passed] || 'Strong', barColor: colors[passed] || '#10b981', barTextClass: text[passed] || 'text-success' };
  })();

  const resetPwForm = () => {
    setPwCurrent(''); setPwNew(''); setPwConfirm('');
    setPwShow({ cur: false, nw: false, cf: false });
    setPwErrors({});
  };

  /* Self-service only (#232). The admin-reset path that posted to
     /employees/{id}/set-password was removed: nobody sets another person's
     login from the employee record. The dialog is unreachable on someone
     else's profile, so there is no branch left to take. */
  const handleChangePassword = async () => {
    // Client-side guards first so the user sees mistakes without a round-trip.
    const errs: Record<string, string> = {};
    if (!pwCurrent) errs.current_password = 'Current password is required';
    if (!pwNew) {
      errs.password = 'New password is required';
    } else {
      const failed = validatePwRules(pwNew);
      if (failed.length) errs.password = failed.join(', ');
      else if (pwNew === pwCurrent) errs.password = 'New password must differ from the current one';
    }
    if (!pwConfirm) errs.password_confirmation = 'Please re-enter the new password';
    else if (pwNew !== pwConfirm) errs.password_confirmation = 'Passwords do not match';
    if (Object.keys(errs).length > 0) { setPwErrors(errs); return; }

    setPwSaving(true);
    setPwErrors({});
    try {
      await api.post('/change-password', {
        current_password: pwCurrent,
        password: pwNew,
        password_confirmation: pwConfirm,
      });
      toast.success('Password updated', 'A confirmation email has been sent.');
      setPwOpen(false);
      resetPwForm();
      // Not awaited — the dialog is already closed and the toast has fired;
      // this only needs to land before the banner is next looked at.
      void refreshPasswordStatus();
    } catch (err: any) {
      const fieldErrors = err?.response?.data?.errors;
      if (fieldErrors && typeof fieldErrors === 'object') {
        const flat: Record<string, string> = {};
        for (const k of Object.keys(fieldErrors)) {
          flat[k] = Array.isArray(fieldErrors[k]) ? fieldErrors[k][0] : String(fieldErrors[k]);
        }
        setPwErrors(flat);
      } else {
        const msg = err?.response?.data?.message || err?.message || 'Could not change password';
        // 422 from the controller for wrong-current / re-use lands here.
        if (/current password/i.test(String(msg))) {
          setPwErrors({ current_password: String(msg) });
        } else if (/reuse|previous/i.test(String(msg))) {
          setPwErrors({ password: String(msg) });
        } else {
          toast.error('Password change failed', String(msg));
        }
      }
    } finally {
      setPwSaving(false);
    }
  };

   const [regOpen, setRegOpen] = useState(false);
  const [regOption, setRegOption] = useState<'adjust' | 'exempt'>('adjust');
  const [regLocations, setRegLocations] = useState<string[]>(['Baner Office']);
  const [regLocationDraft, setRegLocationDraft] = useState('');
  const [regLogs, setRegLogs] = useState<{ id: string; from: string; to: string }[]>([
    { id: 'log-1', from: '09:32', to: '13:14' },
    { id: 'log-2', from: '14:06', to: '14:06' },
    { id: 'log-3', from: '09:32', to: '09:32' },
  ]);
  const [regNote, setRegNote] = useState('');
  const REG_LOCATION_OPTIONS = ['Baner Office', 'Hinjewadi Office', 'Kharadi Office', 'Remote', 'Client Site'];

  const regSelectedDate = new Date()
    .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    .replace(/ /g, '-');

  // Toast hook — used by the Export Timelogs button and various save actions.
  const toast = useToast();

  // Payslip viewer modal — opens from the "View Payslip" button in the
  // Payroll Summary hero (PayslipViewerModal renders the real breakup).
  const [paySlipOpen, setPaySlipOpen] = useState(false);

  // Salary timeline + Revise Salary / View Breakdown modals (Payment Details
  // sub-tab). Timeline is defined here so both the inline list and the
  // breakdown modal stay in sync.
  /* The hard-coded SALARY_TIMELINE demo history and the makeBreakdown()
     40/20/remainder splitter that used to live here are gone. Between them
     they showed an employee with no salary structure a fictional pay history
     and a fabricated Basic / HRA / Special Allowance breakup. Everything on
     this screen now comes from the employee's real salary versions. (#147) */
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [breakdownRowId, setBreakdownRowId] = useState<string>('sal-1');
  // Breakdown modal — driven entirely by the employee's real salary versions.
  const breakdownVersion = salaryVersions.find((v: any) => String(v.id) === breakdownRowId) || salaryVersions[0];
  /* No structure on file means no figures — not invented ones. (#147)
   *
   * This used to fall back to `SALARY_TIMELINE`, a hard-coded demo history
   * (₹302,400 / ₹222,000 / ₹72,000 on fixed 2025 dates), and run its annual
   * figure through a 40/20/remainder split that manufactured a Basic, an HRA
   * and a Special Allowance. An employee with no salary structure therefore
   * showed HR a complete, confident, entirely fictional pay breakup — the same
   * fabricated-Special-Allowance defect as the payroll one, but with the whole
   * package invented rather than a single line.
   *
   * The empty shape below renders the modal's own "nothing on file" state, so
   * the screen says what is true: this employee has no salary structure yet. */
  const breakdownRow   = realTimeline.find(r => r.id === breakdownRowId) || realTimeline[0] || null;
  /* Annual figures for the breakdown table. (#219)
   *
   * Each row used to print `monthly * 12` raw, so a CTC of ₹4,00,000 — stored
   * as ₹33,333.33 a month, because that is what a twelfth of it is — came back
   * as ₹3,99,999.96 against a Total Earnings of ₹4,00,000 that WAS rounded.
   * One table, two conventions, four paise apart, and the row disagreeing with
   * the figure HR typed.
   *
   * The total is the anchor: the employee's configured annual CTC for the
   * current version (the number that was agreed), else the version's own
   * annualised gross. Rows are then rounded to the rupee and the leftover is
   * carried onto the largest component, so the column always sums to the total
   * exactly instead of missing it by a rupee or two once there are several
   * components. Nothing here changes what payroll pays — the monthly
   * components remain the figures of record and are untouched. */
  const breakdownData = (() => {
    if (!breakdownVersion) {
      return { rows: [] as any[], totalMonthly: 0, totalAnnual: 0, pf: 0, fixed: 0, deductions: 0, netPay: 0 };
    }

    const monthlyGross = Number(breakdownVersion.monthly_gross) || 0;
    const configured   = Number(empDetail?.annual_salary) || 0;
    const totalAnnual  = breakdownVersion.status === 'active' && configured > 0
      ? Math.round(configured)
      : Math.round(monthlyGross * 12);

    const rows = (breakdownVersion.earnings || [])
      /* Drop components the structure does not fund, matching what payroll
         now does with the payslip lines. A Special Allowance sitting at ₹0
         because Basic + HRA absorbed the whole CTC is not a pay component. */
      .filter((c: any) => (Number(c.amount) || 0) !== 0)
      .map((c: any) => {
        const monthly = Number(c.amount) || 0;
        return { label: c.label, monthly, annual: Math.round(monthly * 12) };
      });

    // Carry the rounding remainder onto the biggest component — the one where a
    // rupee is least visible — so the column reconciles with its own total.
    const drift = totalAnnual - rows.reduce((sum: number, r: any) => sum + r.annual, 0);
    if (drift !== 0 && rows.length > 0) {
      let biggest = 0;
      for (let i = 1; i < rows.length; i++) if (rows[i].annual > rows[biggest].annual) biggest = i;
      rows[biggest].annual += drift;
    }

    /* Net pay, from the employee's ACTUAL deductions. (#220)
     *
     * This was `monthlyGross * 0.88` — a flat 12% haircut applied to everyone,
     * every time. It was not PF, it was not tax, it was not anything: an
     * employee with PF switched off still had 12% taken off their net on this
     * screen, and one on a Standard PF basis above the ceiling had too little
     * taken off. The figure agreed with nothing the payslip would show.
     *
     * PF is charged only when the structure, the employee record AND payroll
     * eligibility all say so — the same three-way test PayrollService applies,
     * and the reason #36 exists. Its amount comes from the shared pfDeduction()
     * helper, so this screen cannot quote a different number from the Employee
     * form or Revise Salary.
     *
     * ESI and Professional Tax are already stored as rows in the structure's
     * own `deductions`, entered by HR — so they are summed rather than
     * re-derived. A row coded 'pf' is skipped: payroll recomputes PF from
     * applicability, and counting both would deduct it twice.
     *
     * TDS is still excluded, and the note under the figure says so — it depends
     * on declarations and investments this screen does not hold. */
    const payrollOn  = empDetail?.enable_payroll !== false;
    const pfOn       = payrollOn
      && breakdownVersion.pf_applicable !== false
      && !!empDetail?.pf_eligible;
    const basic      = Number(
      (breakdownVersion.earnings || []).find((c: any) => String(c.code ?? '').toLowerCase() === 'basic')?.amount,
    ) || 0;
    const pf         = pfOn ? pfDeduction(basic, String(empDetail?.pf_type ?? ''), true) : 0;

    const fixed = (breakdownVersion.deductions || [])
      .filter((d: any) => String(d.code ?? '').toLowerCase() !== 'pf')
      .reduce((sum: number, d: any) => sum + (Number(d.amount) || 0), 0);

    const deductions = payrollOn ? pf + fixed : 0;

    return {
      rows,
      totalMonthly: monthlyGross,
      totalAnnual,
      pf,
      fixed,
      deductions,
      netPay: Math.max(0, Math.round(monthlyGross - deductions)),
    };
  })();

  // Submit New Expense Claim modal — opens from "+ Raise New Claim" in the
  // Expense Details tab. Two modes: Expense Claim (orange) and Advance
  // Request (purple/indigo).
  const [claimOpen, setClaimOpen] = useState(false);
  const [claimMode, setClaimMode] = useState<'expense' | 'advance'>('expense');

  // Categories pulled from the expense_category master so the dropdown stays
  // in sync with what admins configure (and so we save the master id, not a
  // free-text label). Categories no longer carry spending limits — claims can
  // be any amount — so only id + name are needed.
  type ClaimCategory = {
    id: number; name: string;
  };
  const [claimCategories, setClaimCategories] = useState<ClaimCategory[]>([]);
  /* Separate from an empty list: the picker used to read "Loading…" forever
     when the branch simply had no categories configured. (#225) */
  const [claimCategoriesLoading, setClaimCategoriesLoading] = useState(false);
  useEffect(() => {
    if (!claimOpen) return;
    // Use the expense-claims categories endpoint (branch-scoped) rather than
    // the generic /master endpoint — the latter peer-isolates employees and
    // hides the branch-level categories HR configured, so the dropdown only
    // showed a few. This returns every Active category visible to the
    // employee's branch. Pass the profile's employee so the response carries
    // that person's already-spent / remaining budget per category.
    const params: Record<string, string> = {};
    if (/^\d+$/.test(String(employeeId))) params.employee_id = String(employeeId);
    else if (employeeId) params.employee_code = String(employeeId);
    setClaimCategoriesLoading(true);
    api.get('/expense-claims/categories', { params })
      .then((res: any) => {
        const rows = Array.isArray(res?.data) ? res.data : [];
        setClaimCategories(
          rows
            .filter((r: any) => (r.status ?? 'Active') === 'Active')
            .map((r: any) => ({
              id: Number(r.id),
              name: String(r.name ?? ''),
            })),
        );
      })
      .catch(() => setClaimCategories([]))
      .finally(() => setClaimCategoriesLoading(false));
  }, [claimOpen, employeeId]);
  const categoryById = (id: string | number | undefined): ClaimCategory | null => {
    if (id === undefined || id === '' || id === null) return null;
    const num = Number(id);
    return claimCategories.find(c => c.id === num) || null;
  };

  // Currencies pulled from the `currencies` master so the dropdown lists every
  // Active currency the admin configured (Master > Currencies) — the form
  // previously hardcoded just INR / USD / EUR, hiding the rest. Value is the
  // currency code (what the claim stores); label shows the symbol + code.
  type ClaimCurrency = { code: string; name: string; symbol: string };
  const [claimCurrencies, setClaimCurrencies] = useState<ClaimCurrency[]>([]);
  useEffect(() => {
    if (!claimOpen) return;
    api.get('/master/currencies')
      .then((res: any) => {
        const rows = Array.isArray(res?.data) ? res.data : [];
        setClaimCurrencies(
          rows
            .filter((r: any) => (r.status ?? 'Active') === 'Active')
            .map((r: any) => ({
              code:   String(r.code ?? '').trim(),
              name:   String(r.name ?? '').trim(),
              symbol: String(r.symbol ?? '').trim(),
            }))
            .filter((c: ClaimCurrency) => c.code !== ''),
        );
      })
      .catch(() => setClaimCurrencies([]));
  }, [claimOpen]);

  // Multi-draft tab support — every form-render reads/writes the active draft
  // in `claimDrafts`. "Save & Add Another" appends a fresh draft and switches
  // to it; clicking a tab swaps drafts in/out. This lets users line up several
  // claims in one sitting without losing in-progress work.
  type ClaimDraft = {
    employee: string;
    category: string;     // expense_category id (stringified)
    currency: string;
    project: string;
    payment: string;
    title: string;
    amount: string;
    date: string;
    vendor: string;
    purpose: string;
    saved: boolean;       // marked true once "Save & Add Another" / "Submit" runs on this draft
    // Each draft owns its own attachment list. Used to live in a single
    // top-level `claimFiles` state, which meant "Save & Add Another"
    // carried Claim 1's receipts into Claim 2 — the user saw the same
    // attachments on every draft and had no way to upload distinct ones.
    files: File[];
  };
  const blankDraft = (): ClaimDraft => ({
    employee: employeeId,
    category: '',
    // Payment and date start empty so each reads as "untouched" with its
    // placeholder visible. Currency, however, is fixed to INR (the only
    // configured currency) and shown read-only, so it defaults to INR.
    currency: 'INR',
    project: '',
    payment: '',
    title: '',
    amount: '',
    date: '',
    vendor: '',
    purpose: '',
    saved: false,
    files: [],
  });
  const [claimDrafts, setClaimDrafts] = useState<ClaimDraft[]>([blankDraft()]);
  const [activeClaimIdx, setActiveClaimIdx] = useState(0);
  // True only when the modal was opened via the Drafts tab's Resume button.
  // "Raise New Claim" / "New Advance Request" leaves this false so the
  // form opens empty regardless of what's parked in localStorage. The
  // open-side effects reset the flag back to false after consuming it.
  const [resumeFromDraft, setResumeFromDraft] = useState(false);
  // Local-storage key for the Save Draft feature. Scoped per employee so
  // viewing two different profiles doesn't cross-contaminate drafts.
  const claimDraftKey = `cbc.expense.draft.${employeeId || 'me'}`;
  // List of saved expense / advance drafts. Each entry is independently
  // resumable, editable, and discardable so the user can keep multiple
  // works-in-progress side by side. Stored as a JSON array under the
  // per-employee localStorage key.
  type ExpenseDraftEntry = { id: string; savedAt: string; drafts: ClaimDraft[] };
  type AdvanceDraftEntry = { id: string; savedAt: string; data: any };
  const [expenseDrafts, setExpenseDrafts] = useState<ExpenseDraftEntry[]>([]);
  const [advanceDrafts, setAdvanceDrafts] = useState<AdvanceDraftEntry[]>([]);
  // Id of the draft currently loaded in the modal (when the user opened
  // via Resume). When set, Save Draft updates that entry in place rather
  // than appending a new one. Null when the modal was opened via Raise
  // New Claim, so Save Draft always creates a fresh entry.
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  // Reimbursement context — set when the claim modal is opened from a settled
  // company advance ("Raise Expense"). The amount is capped at the balance and
  // the created claim is linked back to the advance on submit.
  const [reimburseCtx, setReimburseCtx] = useState<{ advanceId: number; balance: number; advanceNo: string } | null>(null);
  const openReimbursement = (info: { advanceId: number; balance: number; advanceNo: string }) => {
    setReimburseCtx(info);
    setClaimMode('expense');
    setEditingDraftId(null);
    setResumeFromDraft(false);
    setClaimDrafts([{
      ...blankDraft(),
      title: `Advance reimbursement — ${info.advanceNo}`,
      amount: String(info.balance),
      date: new Date().toISOString().slice(0, 10),
      currency: 'INR',
      purpose: `Reimbursement for the amount spent over company advance ${info.advanceNo}.`,
    }]);
    setActiveClaimIdx(0);
    setClaimOpen(true);
  };
  // Reader that pulls both saved-draft buckets out of localStorage. Each
  // bucket is a JSON-encoded array of entries. Back-compat: also accepts
  // the previous single-slot shapes — raw array or `{savedAt,data}` — and
  // promotes them to a one-entry array under a freshly-minted id so users
  // upgrading from the older flow don't lose their saved draft.
  const readSavedDrafts = () => {
    const mkId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      const raw = localStorage.getItem(claimDraftKey);
      if (!raw) { setExpenseDrafts([]); }
      else {
        const parsed = JSON.parse(raw);
        let entries: ExpenseDraftEntry[] = [];
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && typeof parsed[0] === 'object' && 'drafts' in parsed[0]) {
          // New format: array of entries.
          entries = (parsed as ExpenseDraftEntry[])
            .filter(e => e && Array.isArray(e.drafts) && e.drafts.length > 0)
            .map(e => ({ id: e.id || mkId('exp'), savedAt: e.savedAt || '', drafts: e.drafts }));
        } else if (Array.isArray(parsed) && parsed.length > 0) {
          // Old raw-array shape: ClaimDraft[]. Promote to single entry.
          entries = [{ id: mkId('exp'), savedAt: '', drafts: parsed as ClaimDraft[] }];
        } else if (parsed && Array.isArray(parsed.data) && parsed.data.length > 0) {
          // Old wrapped shape: { savedAt, data: ClaimDraft[] }. Promote.
          entries = [{ id: mkId('exp'), savedAt: parsed.savedAt || '', drafts: parsed.data as ClaimDraft[] }];
        }
        setExpenseDrafts(entries);
      }
    } catch { setExpenseDrafts([]); }
    try {
      const raw = localStorage.getItem(advanceDraftKey);
      if (!raw) { setAdvanceDrafts([]); }
      else {
        const parsed = JSON.parse(raw);
        let entries: AdvanceDraftEntry[] = [];
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && typeof parsed[0] === 'object' && 'data' in parsed[0] && 'id' in parsed[0]) {
          // New format: array of entries.
          entries = (parsed as AdvanceDraftEntry[])
            .filter(e => e && e.data && typeof e.data === 'object')
            .map(e => ({ id: e.id || mkId('adv'), savedAt: e.savedAt || '', data: e.data }));
        } else if (parsed && typeof parsed === 'object' && 'savedAt' in parsed && 'data' in parsed) {
          // Old wrapped shape. Promote to single entry.
          entries = [{ id: mkId('adv'), savedAt: parsed.savedAt || '', data: parsed.data }];
        } else if (parsed && typeof parsed === 'object') {
          // Old raw shape (advance payload at top level). Promote.
          entries = [{ id: mkId('adv'), savedAt: '', data: parsed }];
        }
        setAdvanceDrafts(entries);
      }
    } catch { setAdvanceDrafts([]); }
  };
  // Each time the modal re-opens, restore from localStorage if a draft is
  // saved there; otherwise start with one fresh draft. Also refresh the
  // draft-meta cache when the modal closes (the user may have just hit
  // Save Draft, or submitted, which clears storage).
  useEffect(() => {
    if (claimOpen && reimburseCtx) {
      // Opened for a reimbursement — openReimbursement() already seeded the
      // single pre-filled, amount-capped draft. Don't clobber it.
    } else if (claimOpen) {
      // Only restore from localStorage when the user explicitly hit
      // Resume on a specific draft card. Look up the entry by id from
      // the in-memory `expenseDrafts` array; if no editing id is set
      // (or the id no longer exists), fall back to a blank draft so
      // Raise New Claim always starts fresh.
      let restored: ClaimDraft[] | null = null;
      if (resumeFromDraft && editingDraftId) {
        const entry = expenseDrafts.find(e => e.id === editingDraftId);
        if (entry && entry.drafts.length > 0) {
          // Start with empty file lists (the JSON had `files: []`); the real
          // attachments are loaded from IndexedDB just below and patched in.
          restored = entry.drafts.map(p => ({ ...p, files: [] }));
        }
      }
      setClaimDrafts(restored || [blankDraft()]);
      setActiveClaimIdx(0);
      // Rehydrate attachments persisted in IndexedDB for this draft. Async, so
      // we patch them onto the just-set drafts once they load.
      if (resumeFromDraft && editingDraftId && restored) {
        const key = draftFilesKey(claimDraftKey, editingDraftId);
        loadDraftFiles<File[][]>(key).then(fileArrs => {
          if (!Array.isArray(fileArrs)) return;
          setClaimDrafts(prev => prev.map((d, i) => ({
            ...d,
            files: Array.isArray(fileArrs[i]) ? fileArrs[i] : (d.files || []),
          })));
        });
      }
    } else {
      // Modal just closed (or first mount) — refresh the cached meta so
      // the Drafts pill on the table reflects what's actually in storage.
      // Also clear the resume / editing flags so the next "Raise New
      // Claim" starts fresh even if Resume was used earlier this session.
      readSavedDrafts();
      setResumeFromDraft(false);
      setEditingDraftId(null);
      setReimburseCtx(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimOpen, employeeId]);

  // Save Draft handler — persists either the expense `claimDrafts` array
  // or the advance form fields, depending on which mode the modal is in.
  // Doesn't hit the backend (rows are created only on actual Submit).
  // File objects are stripped before serialising since browsers can't
  // round-trip File through JSON — attachments must be re-staged on resume.
  const handleSaveDraft = () => {
    // Require at least the minimum mandatory information — an entirely empty
    // form used to save a blank draft and silently close the modal (QA #83).
    // Expense: a title or amount on at least one claim. Advance: a type,
    // amount, or reason. Anything less isn't a meaningful draft.
    if (claimMode === 'advance') {
      const hasInput = !!(advType.trim() || String(advAmount).replace(/[^\d.]/g, '') || advReason.trim() || advTypeOther.trim());
      if (!hasInput) {
        // Not just a toast — highlight the required fields inline so the user
        // sees exactly what to fill before the draft can be saved (QA #97).
        setAdvErrors({
          type:   'Advance type is required',
          amount: 'Amount is required',
          reason: 'Reason / purpose is required',
        });
        toast.warning('Nothing to save', 'Fill at least the advance type, amount, or reason before saving a draft.');
        return;
      }
    } else {
      const hasInput = claimDrafts.some(d => d.title.trim() || String(d.amount).replace(/[^\d.]/g, ''));
      if (!hasInput) {
        // Highlight the required claim fields inline as well as the toast.
        setClaimErrors({
          title:  'Expense title is required',
          amount: 'Amount must be greater than 0',
        });
        toast.warning('Nothing to save', 'Add at least an expense title or amount before saving a draft.');
        return;
      }
    }
    try {
      const savedAt = new Date().toISOString();
      const newId = `${claimMode === 'advance' ? 'adv' : 'exp'}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      if (claimMode === 'advance') {
        const payload = {
          advType, advTypeOther, advAmount, advUsedFor,
          advRequestedDate, advRecoveryStart,
          advRecoveryMode, advMonths, advMonthlyEmi, advReason,
        };
        // If we opened via Resume, update that entry in place; otherwise
        // append a fresh one so multiple in-progress drafts coexist.
        const entryId = editingDraftId || newId;
        const next: AdvanceDraftEntry[] = editingDraftId
          ? advanceDrafts.map(e => e.id === editingDraftId ? { ...e, savedAt, data: payload } : e)
          : [...advanceDrafts, { id: newId, savedAt, data: payload }];
        localStorage.setItem(advanceDraftKey, JSON.stringify(next));
        // Attachments → IndexedDB (File can't round-trip JSON) so they survive
        // Save Draft and rehydrate on resume.
        void saveDraftFiles(draftFilesKey(advanceDraftKey, entryId), advFiles);
        toast.success(
          editingDraftId ? 'Draft updated' : 'Draft saved',
          advFiles.length > 0
            ? `Saved with ${advFiles.length} attachment${advFiles.length === 1 ? '' : 's'} — they'll be restored when you resume.`
            : 'Your draft is now available in the Drafts tab.',
        );
        setExpenseModuleTab('advance');
      } else {
        // Field data → localStorage (File can't round-trip JSON). The actual
        // attachments are persisted separately in IndexedDB keyed per draft,
        // so they survive Save Draft and rehydrate on resume.
        const entryId = editingDraftId || newId;
        const serialisable = claimDrafts.map(d => ({ ...d, files: [] }));
        const next: ExpenseDraftEntry[] = editingDraftId
          ? expenseDrafts.map(e => e.id === editingDraftId ? { ...e, savedAt, drafts: serialisable } : e)
          : [...expenseDrafts, { id: newId, savedAt, drafts: serialisable }];
        localStorage.setItem(claimDraftKey, JSON.stringify(next));
        // One File[] per sub-draft, index-aligned with `serialisable`.
        void saveDraftFiles(draftFilesKey(claimDraftKey, entryId), claimDrafts.map(d => d.files || []));
        const stagedFiles = claimDrafts.reduce((n, d) => n + (d.files?.length || 0), 0);
        toast.success(
          editingDraftId ? 'Draft updated' : 'Draft saved',
          stagedFiles > 0
            ? `Saved with ${stagedFiles} attachment${stagedFiles === 1 ? '' : 's'} — they'll be restored when you resume.`
            : 'Your draft is now available in the Drafts tab.',
        );
        setExpenseModuleTab('expense');
      }
      readSavedDrafts();
      setEditingDraftId(null);
      // Close the modal and jump straight to the Drafts pill so the user
      // sees the saved entry as the new active view.
      setClaimOpen(false);
      setExpenseFilter('draft');
    } catch {
      toast.error('Could not save draft', 'Browser storage is full or blocked.');
    }
  };
  const draft = claimDrafts[activeClaimIdx] ?? blankDraft();
  const updateDraft = (patch: Partial<ClaimDraft>) =>
    setClaimDrafts(d => d.map((x, i) => (i === activeClaimIdx ? { ...x, ...patch } : x)));
  const saveAndAddAnother = () => {
    setClaimDrafts(d => {
      const next = d.map((x, i) => (i === activeClaimIdx ? { ...x, saved: true } : x));
      next.push(blankDraft());
      return next;
    });
    setActiveClaimIdx(i => i + 1);
  };

  // Aliases so the existing JSX bindings (claimEmployee, setClaimEmployee, …)
  // keep working without touching every value/onChange site below.
  const claimEmployee = draft.employee;
  const setClaimEmployee = (v: string) => updateDraft({ employee: v });
  const claimCategory = draft.category;
  const setClaimCategory = (v: string) => updateDraft({ category: v });
  const claimCurrency = draft.currency;
  const claimProject = draft.project;
  const setClaimProject = (v: string) => updateDraft({ project: v });
  const claimPayment = draft.payment;
  const setClaimPayment = (v: string) => updateDraft({ payment: v });
  const claimTitle = draft.title;
  const setClaimTitle = (v: string) => updateDraft({ title: v });
  const claimAmount = draft.amount;
  const setClaimAmount = (v: string) => updateDraft({ amount: v });
  const claimDate = draft.date;
  const setClaimDate = (v: string) => updateDraft({ date: v });
  const claimVendor = draft.vendor;
  const setClaimVendor = (v: string) => updateDraft({ vendor: v });
  const claimPurpose = draft.purpose;
  const setClaimPurpose = (v: string) => updateDraft({ purpose: v });

  // Symbol that prefixes the Amount field — follows the selected currency
  // (master symbol first, then a fallback for common codes), so picking USD
  // shows "$" instead of always "₹".
  const claimCurrencySymbol =
    claimCurrencies.find(c => c.code === claimCurrency)?.symbol
    || ({ INR: '₹', USD: '$', EUR: '€', GBP: '£', JPY: '¥', AUD: 'A$', CAD: 'C$', AED: 'AED', SGD: 'S$' } as Record<string, string>)[claimCurrency]
    || (claimCurrency || '₹');
  const claimAmountNum = Number(String(claimAmount).replace(/[^0-9.]/g, ''));

  // Per-field error map for the active expense draft — wired to red
  // borders + inline error messages on every input, same pattern the
  // candidate form uses. Reset on draft switch or modal re-open so we
  // don't carry over errors from a previously-active draft.
  const [claimErrors, setClaimErrors] = useState<Record<string, string>>({});
  useEffect(() => { setClaimErrors({}); }, [activeClaimIdx, claimOpen]);
  /* The draft-chip strip now scrolls once it passes three rows, so the chip
     "Save & Add Another" just created can be outside the visible band. Bring
     whichever is active into view; `nearest` leaves it alone when it already
     is, so this does not fight the user's own scrolling. */
  const claimTabsStripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = claimTabsStripRef.current?.children[activeClaimIdx] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeClaimIdx, claimDrafts.length, claimOpen]);
  const clearClaimErr = (key: string) =>
    setClaimErrors(prev => (prev[key] ? { ...prev, [key]: '' } : prev));
  // Advance request — per-field error map. Cleared whenever the modal
  // re-opens or the mode toggles so old errors don't haunt a fresh form.
  const [advErrors, setAdvErrors] = useState<Record<string, string>>({});
  useEffect(() => { setAdvErrors({}); }, [claimOpen, claimMode]);
  const clearAdvErr = (key: string) =>
    setAdvErrors(prev => (prev[key] ? { ...prev, [key]: '' } : prev));

  // Validator for the Advance Request form. Same toast-summary +
  // per-field map pattern the expense draft validator uses, so both
  // forms surface mistakes identically (red border + inline message).
  const submitAdvanceRequest = async () => {
    // Re-entrancy guard — shares the same flag the expense flow uses so
    // a fast double-click on Submit Advance Request can't fire two POSTs
    // and create duplicate rows.
    if (claimSubmitting) return;
    const errs: Record<string, string> = {};
    const summary: string[] = [];
    const rawAmount = advAmount.trim();
    const amt = Number(rawAmount);
    if (!advType)              { errs.type = 'Advance type is required'; summary.push('Advance type is required'); }
    if (advType === 'Other' && !advTypeOther.trim()) {
      errs.type_other = 'Please specify the advance type';
      summary.push('Specify the advance type');
    }
    // Reject letters / special characters outright — don't silently strip them
    // to the numeric part (e.g. "1122@sss" must NOT pass as 1122).
    if (!rawAmount) {
      errs.amount = 'Amount is required'; summary.push('Amount is required');
    } else if (!/^\d+(\.\d{1,2})?$/.test(rawAmount)) {
      errs.amount = 'Amount must be a number (digits only, up to 2 decimals)';
      summary.push('Amount must be a valid number');
    } else if (!(amt > 0)) {
      errs.amount = 'Amount must be greater than 0'; summary.push('Amount must be greater than 0');
    } else if (amt < 100) {
      // Realistic floor — a token ₹1 advance spread over many cycles produced a
      // zero-value repayment (QA #135).
      errs.amount = 'Minimum advance amount is ₹100'; summary.push('Advance amount must be at least ₹100');
    }
    // Company advance = spent for the company, not recovered from salary — it has
    // NO recovery mode and NO recovery/expected-use date at all.
    const advIsCompany = advUsedFor === 'company';
    if (!advRequestedDate)     { errs.requested = 'Requested date is required';   summary.push('Requested date is required'); }
    if (!advIsCompany && !advRecoveryStart) { errs.recovery_start = 'Recovery start date is required'; summary.push('Recovery start date is required'); }
    // Today (local, YYYY-MM-DD) — lexicographic compare works because the
    // MasterDatePicker emits ISO date strings, so today/past detection is
    // a plain string compare. Both dates must be today or later; recovery
    // additionally must be on/after the requested date.
    const todayIso = new Date().toISOString().slice(0, 10);
    // Requested date IS the request creation date — it must be today. No future
    // (the request is created now) and no past.
    if (advRequestedDate && advRequestedDate !== todayIso) {
      errs.requested = 'Requested date must be today (the request creation date)';
      summary.push('Requested date must be today (the request creation date)');
    }
    // Recovery can only start in the month AFTER the request — the requested
    // month's payroll is already running, so no deduction can be applied to it
    // (CBC #93). This subsumes the old "not in the past / on or after the
    // requested date" checks.
    if (!advIsCompany && advRecoveryStart) {
      const minStart = nextMonthFirst(advRequestedDate || todayIso);
      if (advRecoveryStart < minStart) {
        errs.recovery_start = 'Recovery must start in the month after the requested date';
        summary.push('Recovery must start in the month after the requested date');
      }
    }
    // Recovery mode / EMI only apply to a self (salary-recovered) advance.
    if (!advIsCompany) {
      if (!advRecoveryMode)      { errs.recovery_mode = 'Recovery mode is required'; summary.push('Recovery mode is required'); }
      if (advRecoveryMode === 'emi' || advRecoveryMode === 'bimonthly') {
        const months = Number(advMonths);
        if (!advMonths || !Number.isFinite(months) || months <= 0) {
          errs.months = 'Enter the number of ' + (advRecoveryMode === 'bimonthly' ? 'cycles' : 'months');
          summary.push('Number of instalments is required');
        }
      }
      if (advRecoveryMode === 'lumpsum' && !advSingleLumpOk) {
        errs.recovery_mode = 'Amount exceeds EMI headroom';
        summary.push('Single lump ₹' + advAmountNum.toLocaleString('en-IN') + ' exceeds the EMI headroom ₹' + advEmiCap.toLocaleString('en-IN') + ' (70% of salary − ongoing EMIs). Use EMI / Bi-Monthly.');
      }
      if (advRecoveryMode === 'emi' || advRecoveryMode === 'bimonthly') {
        const perCycle = Number(String(advMonthlyEmi).replace(/[^\d.]/g, '')) || 0;
        const cycles = Number(advMonths) || 0;
        // Each instalment must be at least ₹500 — a self advance can't be repaid
        // in tiny sub-₹500 slices that stretch recovery out. For an advance under
        // ₹500 the floor is the whole amount (a single instalment).
        const minCycle = Math.min(ADV_MIN_EMI, advAmountNum);
        if (advAmountNum > 0 && perCycle > 0 && perCycle < minCycle - 0.005) {
          errs.months = 'Instalment below the ₹' + ADV_MIN_EMI + ' minimum';
          summary.push(advAmountNum >= ADV_MIN_EMI
            ? 'Each instalment must be at least ₹' + ADV_MIN_EMI.toLocaleString('en-IN') + ' — reduce the number of ' + (advRecoveryMode === 'bimonthly' ? 'cycles' : 'months') + '.'
            : '₹' + advAmountNum.toLocaleString('en-IN') + ' is below the ₹' + ADV_MIN_EMI + ' minimum instalment — recover it in a single instalment.');
        } else if (advAmountNum > 0 && perCycle > advAmountNum) {
          // A single instalment can't be bigger than the advance itself.
          errs.months = 'Instalment exceeds the advance amount';
          summary.push('Each instalment can’t exceed the advance amount ₹' + advAmountNum.toLocaleString('en-IN') + ' — it can be equal, but not more.');
        } else if (advEmiCap > 0 && advTenureExceeds) {
          // Even at the max 120 instalments the EMI would exceed the headroom.
          errs.recovery_mode = 'Advance can’t be granted';
          summary.push('This advance can’t be granted — at your available EMI headroom ₹' + advEmiCap.toLocaleString('en-IN') + ' it would take ' + advInstalmentsNeeded + ' instalments (over the ' + ADV_MAX_INSTALMENTS + ' limit). Clear your existing advances first.');
        } else if (advEmiCap > 0 && perCycle > advEmiCap) {
          errs.months = 'Instalment exceeds EMI headroom';
          summary.push('Each instalment must stay within the EMI headroom ₹' + advEmiCap.toLocaleString('en-IN') + ' (70% of salary − ongoing EMIs)');
        }
      }
    }
    if (advIsCompany) {
      // Company advance — the distribution rows carry the purpose + proof, and
      // must add up to the total Amount.
      const rowsFilled = advItems.filter(it =>
        String(it.amount).trim() || it.purpose.trim() || it.payment || it.file);
      if (rowsFilled.length === 0) {
        errs.items = 'Add at least one amount distribution row'; summary.push('Add at least one distribution row');
      } else if (advItems.some(it => {
        const a = Number(String(it.amount).replace(/[^\d.]/g, '')) || 0;
        return !(a > 0) || !it.purpose.trim() || !it.payment || !it.file;
      })) {
        errs.items = 'Each row needs an amount, purpose, payment type and attachment';
        summary.push('Complete every distribution row (amount, purpose, payment type, attachment)');
      } else if (amt > 0 && Math.abs(advItemsTotal - amt) >= 0.005) {
        errs.items = `Rows must total ₹${amt.toLocaleString('en-IN')} — currently ₹${advItemsTotal.toLocaleString('en-IN')}`;
        summary.push('The distribution rows must add up to the advance amount');
      }
    } else {
      if (!advReason.trim())     { errs.reason = 'Reason / purpose is required';    summary.push('Reason / purpose is required'); }
      // Attachment / proof is mandatory for an advance request (QA #84).
      if (!(advFiles && advFiles.length > 0)) {
        errs.files = 'An attachment / proof is required to submit an advance request';
        summary.push('An attachment / proof is required to submit an advance request');
      }
    }
    if (Object.keys(errs).length > 0) {
      setAdvErrors(errs);
      toast.error('Fix the highlighted issues', summary.slice(0, 3).join('. '));
      return;
    }
    setClaimSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('advance_type', advType);
      if (advType === 'Other') fd.append('advance_type_other', advTypeOther.trim());
      fd.append('amount', String(amt));
      fd.append('used_for', advUsedFor);
      fd.append('requested_date', advRequestedDate);
      // Company advance has NO recovery and NO date — only Self carries the
      // recovery start + mode (and EMI schedule).
      if (!advIsCompany) {
        fd.append('recovery_start', advRecoveryStart);
        fd.append('recovery_mode', advRecoveryMode);
        if (advRecoveryMode === 'emi' || advRecoveryMode === 'bimonthly') {
          fd.append('recovery_months', String(Number(advMonths)));
          if (advMonthlyEmi) {
            const emi = Number(String(advMonthlyEmi).replace(/[^\d.]/g, ''));
            if (Number.isFinite(emi) && emi > 0) fd.append('monthly_emi', String(emi));
          }
        }
      }
      // Profile owner — same routing logic as expense-claim store(). The
      // backend resolves either numeric id or EMP- code, and gates the
      // "you can only file under yourself" rule for non-super-admins.
      if (profileEmpIdNum !== null) {
        fd.append('employee_id', String(profileEmpIdNum));
      } else if (profileEmpCode) {
        fd.append('employee_code', profileEmpCode);
      }
      if (advIsCompany) {
        // Distribution rows → request_items metadata + one proof file per row
        // (index i lines up items[i] with files[i]). reason is synthesised from
        // the row purposes so the server's reason requirement is satisfied.
        const items = advItems.map((it, i) => ({
          amount: Number(String(it.amount).replace(/[^\d.]/g, '')) || 0,
          purpose: it.purpose.trim(),
          payment_type: it.payment,
          proof_index: i,
        }));
        fd.append('request_items', JSON.stringify(items));
        fd.append('reason', items.map(it => `${it.purpose} (₹${it.amount.toLocaleString('en-IN')})`).join(' · ').slice(0, 500));
        for (const it of advItems) if (it.file) fd.append('files[]', it.file);
      } else {
        fd.append('reason', advReason.trim());
        for (const f of advFiles) fd.append('files[]', f);
      }

      await api.post('/advance-requests', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success('Advance request submitted', 'Sent for manager + finance approval.');
      // If this submission resumed a parked draft, drop only that one
      // entry from storage so the rest of the user's drafts survive.
      // Fresh "Raise New Claim" submissions leave storage untouched.
      if (editingDraftId) {
        try {
          const next = advanceDrafts.filter(e => e.id !== editingDraftId);
          if (next.length) localStorage.setItem(advanceDraftKey, JSON.stringify(next));
          else             localStorage.removeItem(advanceDraftKey);
          void deleteDraftFiles(draftFilesKey(advanceDraftKey, editingDraftId));
        } catch { /* swallow */ }
      }
      setEditingDraftId(null);
      setClaimOpen(false);
      // Refresh the list table so the new row appears immediately. Wrapped
      // in try/catch so a stale-fetch failure doesn't surface a second
      // error toast right after the success one.
      // Not awaited: the popup is closed and the toast shown; the list catches up in the background
      // instead of holding the Submit button until both lists are back.
      void refreshAdvances({ force: true }).catch(() => { /* swallow */ });
    } catch (err: any) {
      // Same surface-the-best-message pattern submitAllDrafts uses —
      // 422 field errors first, then top-level message, then a status
      // hint as fallback.
      const fieldErrors = err?.response?.data?.errors;
      let msg = '';
      if (fieldErrors && typeof fieldErrors === 'object') {
        const first = Object.values(fieldErrors)[0];
        msg = Array.isArray(first) ? String(first[0]) : String(first);
      }
      if (!msg) msg = err?.response?.data?.message || '';
      const status = err?.response?.status;
      if (!msg) {
        msg = status === 500
          ? 'The server rejected the request. Check the amount fits 12 digits and try again.'
          : status === 413
            ? 'One or more attachments are too large to upload.'
            : 'Could not submit the advance request. Please try again.';
      }
      toast.error('Submit failed', msg);
    } finally {
      setClaimSubmitting(false);
    }
  };

  // Advance request fields
  const [advType, setAdvType] = useState('');
  const [advTypeOther, setAdvTypeOther] = useState(''); // shown only when advType === 'Other'
  const [advAmount, setAdvAmount] = useState('');
  // Who the advance is for: 'self' (recovered from salary — the default/current
  // flow) or 'company' (spent for the company, NOT recovered). For 'company' the
  // date field becomes an Expected Use Date and Recovery Mode is disabled.
  const [advUsedFor, setAdvUsedFor] = useState('company');
  const [advRequestedDate, setAdvRequestedDate] = useState(new Date().toISOString().slice(0, 10));
  // Shared date field — Recovery Start for self, Expected Use Date for company.
  const [advRecoveryStart, setAdvRecoveryStart] = useState('');
  const [advRecoveryMode, setAdvRecoveryMode] = useState('');
  const [advMonths, setAdvMonths] = useState('');
  const [advReason, setAdvReason] = useState('');
  // Company-advance amount DISTRIBUTION (QA request): the total Amount is split
  // into rows (amount + purpose + payment type + attachment) that must sum to
  // exactly the Amount. Company-used advances only; self advances keep the
  // single reason + recovery flow.
  type AdvItem = { amount: string; purpose: string; payment: string; file: File | null };
  const blankAdvItem = (): AdvItem => ({ amount: '', purpose: '', payment: '', file: null });
  const [advItems, setAdvItems] = useState<AdvItem[]>([blankAdvItem()]);
  const setAdvItem = (i: number, patch: Partial<AdvItem>) =>
    setAdvItems(prev => prev.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const addAdvItem = () => setAdvItems(prev => [...prev, blankAdvItem()]);
  const removeAdvItem = (i: number) => setAdvItems(prev => (prev.length > 1 ? prev.filter((_, j) => j !== i) : prev));
  // Pick / replace the proof file for a distribution row.
  const pickAdvItemFile = (i: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = Array.from(e.target.files || [])[0] || null;
    if (f) {
      const { accepted, errors } = filterValidUploads([f], []);
      if (errors.length) toast.error('File not added', errors[0]);
      if (accepted.length) { setAdvItem(i, { file: accepted[0] }); clearAdvErr('items'); }
    }
    e.target.value = '';
  };
  // Download a row's (client-side) proof file.
  const downloadAdvItemFile = (f: File) => {
    try {
      const url = URL.createObjectURL(f);
      const a = document.createElement('a');
      a.href = url; a.download = f.name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch { toast.error('Could not download', 'Your browser blocked it.'); }
  };
  // Open a row's proof in a new tab (QA #149). The chip used to expose only two
  // near-identical 20px circles — Download and Replace — so aiming at Download
  // and landing on Replace re-opened the file picker. Clicking the file name
  // itself is now the primary, unmissable action and just shows the file.
  const openAdvItemFile = (f: File) => {
    try {
      const url = URL.createObjectURL(f);
      // Popup blockers return null; saving the file is the sane fallback.
      if (!window.open(url, '_blank', 'noopener')) { downloadAdvItemFile(f); }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch { toast.error('Could not open', 'Your browser blocked it.'); }
  };
  const advItemComplete = (it: AdvItem) =>
    (Number(String(it.amount).replace(/[^\d.]/g, '')) || 0) > 0 && !!it.purpose.trim() && !!it.payment && !!it.file;
  const advAmountFirstToast = () =>
    toast.warning('Enter the amount first', 'Fill the advance Amount above before filling the distribution rows.');
  // Editable EMI — auto-derived from amount/months unless the user has typed
  // a value into the field. `advEmiTouched` flips on any keystroke and stops
  // the auto-fill from overwriting their manual override.
  const [advMonthlyEmi, setAdvMonthlyEmi] = useState('');
  const [advEmiTouched, setAdvEmiTouched] = useState(false);
  // EMI headroom (70% of salary − ongoing advance EMIs) fetched per employee.
  const [advEmiInfo, setAdvEmiInfo] = useState<{ net_salary: number | null; ongoing_emi: number; cap: number | null; available: number | null; pct: number } | null>(null);
  useEffect(() => {
    if (!claimOpen || claimMode !== 'advance') return;
    const params: Record<string, string> = {};
    if (/^\d+$/.test(String(employeeId))) params.employee_id = String(employeeId);
    else if (employeeId) params.employee_code = String(employeeId);
    api.get('/advance-requests/emi-info', { params }).then((r: any) => setAdvEmiInfo(r?.data ?? null)).catch(() => setAdvEmiInfo(null));
  }, [claimOpen, claimMode, employeeId]);
  useEffect(() => {
    if (advEmiTouched) return;
    const a = Number(String(advAmount).replace(/[^\d.]/g, ''));
    const m = Number(advMonths);
    if (a > 0 && m > 0) {
      setAdvMonthlyEmi(String(advPerCycle(a, m)));
    } else {
      setAdvMonthlyEmi('');
    }
  }, [advAmount, advMonths, advEmiTouched]);
  /* The AMOUNT is the numerator of the entire schedule, so when it changes the
     per-cycle figure MUST be re-derived — even when HR set that figure by hand.
     advEmiTouched (set by editing EITHER schedule field, including the months)
     was blocking the effect above: entering ₹5,00,000 over 120 months then
     changing the amount to ₹7,00,000 left the instalment at ₹4,166 and dumped
     the whole ₹2,04,246 shortfall onto the final one — a "schedule" of 119
     equal payments and one 49× larger. Months stay as entered; only the
     per-cycle amount moves, because that is what the amount divides into. */
  const lastAmountRef = useRef<string>('');
  useEffect(() => {
    if (advAmount === lastAmountRef.current) return;
    lastAmountRef.current = advAmount;
    const a = Number(String(advAmount).replace(/[^\d.]/g, ''));
    const m = Number(advMonths);
    if (a > 0 && m > 0) setAdvMonthlyEmi(String(advPerCycle(a, m)));
  }, [advAmount, advMonths]);
  // Reset the manual-override flag every time the modal re-opens so the
  // auto-fill kicks back in for a fresh request.
  useEffect(() => {
    if (claimOpen) setAdvEmiTouched(false);
  }, [claimOpen]);
  // Bidirectional recovery schedule (EMI / Bi-Monthly): edit months → per-cycle
  // amount recomputes, and vice-versa. End date derives from start + cycles.
  const advAmountNum = Number(String(advAmount).replace(/[^\d.]/g, '')) || 0;
  // Distribution roll-up (company advances).
  const advIsCompanyUsed = advUsedFor === 'company';
  const advItemsTotal = +advItems.reduce((s, it) => s + (Number(String(it.amount).replace(/[^\d.]/g, '')) || 0), 0).toFixed(2);
  const advItemsMatch = advAmountNum > 0 && Math.abs(advItemsTotal - advAmountNum) < 0.005;
  // Add-row is allowed only once the last row is fully filled AND there's still
  // budget left against the raised Amount (rows can't over-allocate).
  const advLastItemComplete = advItems.length === 0 || advItemComplete(advItems[advItems.length - 1]);
  const advCanAddItem = advLastItemComplete && (advAmountNum <= 0 || advItemsTotal < advAmountNum - 0.005);
  // The distribution rows can't be filled until the total Amount is entered.
  const advRowsDisabled = advAmountNum <= 0;
  const advStep = advRecoveryMode === 'bimonthly' ? 2 : 1;
  // Per-cycle deduction is capped by the remaining EMI headroom (70% of salary
  // − the employee's other ongoing advance EMIs), fetched from the backend.
  const advNetSalary = advEmiInfo?.net_salary ?? (realMonthlyGross > 0 ? Math.round(realMonthlyGross * 0.88) : 0);
  const advEmiCap = advEmiInfo?.available != null ? Math.floor(advEmiInfo.available) : 0;
  // Max recovery tenure = 120 instalments. If the amount can't be cleared within
  // 120 instalments at the available headroom, it can't be granted.
  const ADV_MAX_INSTALMENTS = 120;
  // Floor on a single recovery instalment — an advance can't be repaid in tiny
  // sub-₹500 slices. (For an advance below ₹500 the floor is the whole amount.)
  const ADV_MIN_EMI = 500;
  const advInstalmentsNeeded = advEmiCap > 0 && advAmountNum > 0 ? Math.ceil(advAmountNum / advEmiCap) : 0;
  const advTenureExceeds = advEmiCap > 0 && advAmountNum > 0 && advInstalmentsNeeded > ADV_MAX_INSTALMENTS;
  // A single instalment can never exceed the advance itself — it can be EQUAL
  // (a 1-month recovery) but not more. The effective per-cycle ceiling is the
  // smaller of the EMI headroom and the total amount.
  const advPerCycleNum = Number(String(advMonthlyEmi).replace(/[^\d.]/g, '')) || 0;
  /** The schedule fields are derived from the amount, so they stay locked until
   *  there is one to divide. */
  const advNeedsAmount = advAmountNum <= 0;
  /* A truly `disabled` input swallows the click — the browser fires no event at
     all, not even on the parent — so a locked field can only sit there looking
     inert. These use readOnly + aria-disabled instead, which keeps the same
     look but lets the click through to say why. */
  const warnNeedsAmount = () => toast.warning(
    'Enter the advance amount first',
    'The monthly instalment and the number of months are both calculated from the advance amount.',
  );
  /** Locked-field styling — matches `disabled` without blocking the click. */
  const advLockedStyle = advNeedsAmount
    ? { background: 'var(--vz-light, #f3f4f6)', cursor: 'not-allowed', color: 'var(--vz-secondary-color, #6b7280)' }
    : undefined;
  /* What the LAST instalment actually is. Every earlier one is the floored
     per-cycle figure, so the remainder lands here and the schedule totals the
     advance to the rupee instead of overshooting it. */
  const advCyclesNum = Number(advMonths) || 0;
  const advLastCycle = advCyclesNum > 0 && advPerCycleNum > 0
    ? +(advAmountNum - advPerCycleNum * (advCyclesNum - 1)).toFixed(2)
    : 0;
  const advUnevenSplit = advCyclesNum > 1 && advPerCycleNum > 0
    && Math.abs(advLastCycle - advPerCycleNum) > 0.005;
  const advEmiOverAmount = advAmountNum > 0 && advPerCycleNum > advAmountNum;
  const advEmiOverHeadroom = advEmiCap > 0 && advPerCycleNum > advEmiCap;
  // Each instalment must be at least ₹500 (or the whole amount when it's below ₹500).
  const advEmiUnderMin = advAmountNum > 0 && advPerCycleNum > 0 && advPerCycleNum < Math.min(ADV_MIN_EMI, advAmountNum) - 0.005;
  const advEmiInvalid = advEmiOverAmount || advEmiOverHeadroom || advEmiUnderMin;
  const advPerCycleCap = advAmountNum > 0
    ? (advEmiCap > 0 ? Math.min(advEmiCap, advAmountNum) : advAmountNum)
    : advEmiCap;
  const setAdvMonthsSync = (v: string) => {
    setAdvMonths(v); clearAdvErr('months');
    const m = Number(v);
    const perCycle = m > 0 && advAmountNum > 0 ? advPerCycle(advAmountNum, m) : 0;
    setAdvMonthlyEmi(perCycle ? String(perCycle) : '');
    setAdvEmiTouched(true);
    if (advEmiCap > 0 && perCycle > advEmiCap) {
      toast.warning('Over the EMI headroom', `Available EMI headroom is ₹${advEmiCap.toLocaleString('en-IN')} (70% of salary − ongoing EMIs) — increase the number of instalments.`);
    }
  };
  const setAdvMonthlySync = (v: string) => {
    const val = v.replace(/[^\d.]/g, '');
    setAdvMonthlyEmi(val); setAdvEmiTouched(true); clearAdvErr('months');
    const mo = Number(val);
    setAdvMonths(mo > 0 && advAmountNum > 0 ? String(Math.ceil(advAmountNum / mo)) : '');
    if (advEmiCap > 0 && mo > advEmiCap) {
      toast.warning('Over the EMI headroom', `Available EMI headroom is ₹${advEmiCap.toLocaleString('en-IN')} (70% of salary − ongoing EMIs).`);
    }
  };
  const advEndLabel = (() => {
    const m = Number(advMonths) || 0;
    if (!advRecoveryStart || m < 1) return '';
    const d = new Date(advRecoveryStart);
    return new Date(d.getFullYear(), d.getMonth() + (m - 1) * advStep, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  })();
  // Single Lump = full amount deducted in ONE payroll month, so it needs the
  // monthly take-home to cover it (net ≈ gross × 0.88, matching the profile).
  const advMonthlySalary = advNetSalary;
  // Single lump hits one payroll month → it must fit the remaining EMI headroom.
  const advSingleLumpOk = advEmiCap === 0 || advAmountNum === 0 || advAmountNum <= advEmiCap;
  // Expense receipts now live per-draft (`draft.files`) so each claim
  // owns its own attachments. The `claimFiles` / `setClaimFiles`
  // aliases below preserve the existing JSX bindings while reading and
  // writing the active draft's bucket. Advance docs stay top-level
  // since the advance form is a single record, not a list.
  const claimFiles = draft.files;
  const setClaimFiles = (next: File[] | ((prev: File[]) => File[])) => {
    setClaimDrafts(d => d.map((x, i) => {
      if (i !== activeClaimIdx) return x;
      const nextFiles = typeof next === 'function' ? (next as (prev: File[]) => File[])(x.files) : next;
      return { ...x, files: nextFiles };
    }));
  };
  const [advFiles, setAdvFiles] = useState<File[]>([]);
  // localStorage key for the advance-mode Save Draft. Kept separate from
  // the expense draft key so flipping modules doesn't clobber the other
  // form's saved fields. Scoped per employee like the expense draft.
  const advanceDraftKey = `cbc.advance.draft.${employeeId || 'me'}`;
  // Reset attachments + custom advance-type field every time the modal
  // opens — then, if a saved advance draft exists in localStorage, hydrate
  // every advance field from it. File objects don't round-trip JSON so
  // attachments must be re-staged on resume (same trade-off as the
  // expense Save Draft flow).
  useEffect(() => {
    if (claimOpen) {
      // Always wipe attachments + transient fields on open so the form is
      // visually consistent. Only re-hydrate other fields from localStorage
      // when the user explicitly opened via the Drafts Resume button;
      // "New Advance Request" should start blank even when a draft exists.
      setAdvFiles([]);
      setAdvTypeOther('');
      // Always clear the distribution rows on open (drafts don't persist them),
      // so a reopened form never shows the previous request's rows.
      setAdvItems([blankAdvItem()]);
      if (!resumeFromDraft || !editingDraftId) {
        setAdvType('');
        setAdvAmount('');
        setAdvRequestedDate(new Date().toISOString().slice(0, 10));
        setAdvUsedFor('company');
        setAdvRecoveryStart('');
        setAdvRecoveryMode('');
        setAdvMonths('');
        setAdvMonthlyEmi('');
        setAdvReason('');
        // Clear the company-advance distribution rows too — otherwise a fresh
        // "New Advance Request" reopened the form with the previous rows.
        setAdvItems([blankAdvItem()]);
        return;
      }
      try {
        // Hydrate the specific advance entry that was clicked in the
        // Drafts tab. Look it up by id in the in-memory list rather
        // than re-reading localStorage — same source of truth used by
        // the cards themselves.
        const entry = advanceDrafts.find(e => e.id === editingDraftId);
        if (entry) {
          const d = entry.data as Partial<{
            advType: string; advTypeOther: string; advAmount: string; advUsedFor: string;
            advRequestedDate: string; advRecoveryStart: string;
            advRecoveryMode: string; advMonths: string; advMonthlyEmi: string;
            advReason: string;
          }>;
          if (d && typeof d === 'object') {
            if (typeof d.advType            === 'string') setAdvType(d.advType);
            if (typeof d.advTypeOther       === 'string') setAdvTypeOther(d.advTypeOther);
            if (typeof d.advAmount          === 'string') setAdvAmount(d.advAmount);
            if (typeof d.advUsedFor         === 'string') setAdvUsedFor(d.advUsedFor);
            if (typeof d.advRequestedDate   === 'string') setAdvRequestedDate(d.advRequestedDate);
            if (typeof d.advRecoveryStart   === 'string') setAdvRecoveryStart(d.advRecoveryStart);
            if (typeof d.advRecoveryMode    === 'string') setAdvRecoveryMode(d.advRecoveryMode);
            if (typeof d.advMonths          === 'string') setAdvMonths(d.advMonths);
            if (typeof d.advMonthlyEmi      === 'string') setAdvMonthlyEmi(d.advMonthlyEmi);
            if (typeof d.advReason          === 'string') setAdvReason(d.advReason);
          }
        }
        // Rehydrate attachments persisted in IndexedDB for this advance draft.
        loadDraftFiles<File[]>(draftFilesKey(advanceDraftKey, editingDraftId)).then(files => {
          if (Array.isArray(files) && files.length) setAdvFiles(files);
        });
      } catch { /* ignore — leave defaults in place */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimOpen]);

  // ── Expense Claims — API-backed list ──────────────────────────────────
  // Shape mirrors what ExpenseClaimController::serialize() returns. The
  // table renders directly from `apiClaims` (own) and `teamClaims` (when the
  // current user is the reporting manager for someone). Both are refetched
  // after a successful submit / approve / reject.
  type ApiClaim = {
    id: number;
    claim_no: string | null;
    employee_id: number;
    employee_name: string | null;
    employee_code: string | null;
    department_id?: number | null;
    department_name?: string | null;
    manager_id: number | null;
    manager_name: string | null;
    category_id: number | null;
    category_name: string | null;
    currency: string | null;
    project: string | null;
    payment_method: string | null;
    title: string;
    amount: number;
    expense_date: string;
    vendor: string | null;
    purpose: string | null;
    attachments: { name: string; size?: number; url?: string }[];
    status: 'pending' | 'approved' | 'rejected';
    manager_status: 'pending' | 'approved' | 'rejected';
    manager_acted_at: string | null;
    manager_comment: string | null;
    hr_status: 'pending' | 'approved' | 'rejected';
    hr_user_name: string | null;
    hr_acted_at: string | null;
    hr_comment: string | null;
    creator_name: string | null;
    created_at: string | null;
  };
  const { user: authUser, refresh: refreshAuth } = useAuth();
  // The route `/hr/employees/:id/profile` carries the EMP- code (e.g.
  // "EMP-001") in the URL, NOT the numeric Employee.id. Pass both to the
  // backend — it will resolve whichever it gets.
  const profileEmpCode = String(employeeId || '');
  const profileEmpIdNum = /^\d+$/.test(profileEmpCode) ? Number(profileEmpCode) : null;
  // Profile photo upload & cropping mirrors Profile.tsx: validate the picked
  // image, open the square cropper, then stage a cropped JPEG preview.
  const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState<string | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [savingPhoto, setSavingPhoto] = useState(false);
  const profilePhotoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    // Prefer the freshly-fetched empDetail.photo_url over the lightweight
    // employee prop passed via navigation state — the prop can be stale if
    // the user uploaded a new photo elsewhere (HR Employees / Onboarding)
    // since opening this profile.
    const photo = empDetail?.photo_url || employee?.photoUrl || null;
    const resolved = photo ? resolveFileUrl(photo) : null;
    setProfilePhotoPreview(prev => (profilePhotoFile ? prev : resolved));
  }, [empDetail?.photo_url, employee?.photoUrl, profilePhotoFile]);

  const restoreSavedProfilePhoto = () => {
    const saved = empDetail?.photo_url || employee?.photoUrl || null;
    setProfilePhotoPreview(saved ? resolveFileUrl(saved) : null);
  };

  const validateProfilePhoto = (file: File): string | null => {
    const MAX_BYTES = 4 * 1024 * 1024;
    const OK_TYPES  = ['image/jpeg', 'image/png', 'image/webp'];
    if (!OK_TYPES.includes(file.type)) return 'Use a PNG, JPG or WebP file.';
    if (file.size > MAX_BYTES)         return `Photo is larger than 4 MB (got ${(file.size / 1024 / 1024).toFixed(1)} MB).`;
    return null;
  };

  const handleProfilePhotoChange = (file: File | null) => {
    if (!file) {
      setProfilePhotoFile(null);
      restoreSavedProfilePhoto();
      return;
    }
    const err = validateProfilePhoto(file);
    if (err) {
      toast.error('Invalid Photo', err);
      if (profilePhotoInputRef.current) profilePhotoInputRef.current.value = '';
      return;
    }
    const r = new FileReader();
    r.onload = ev => {
      setCropSrc(ev.target?.result as string);
      setCropOpen(true);
    };
    r.readAsDataURL(file);
    if (profilePhotoInputRef.current) profilePhotoInputRef.current.value = '';
  };

  const handleCropConfirm = (blob: Blob) => {
    const file = new File([blob], `profile-${Date.now()}.jpg`, { type: 'image/jpeg' });
    const r = new FileReader();
    r.onload = ev => setProfilePhotoPreview(ev.target?.result as string);
    r.readAsDataURL(blob);
    setCropOpen(false);
    setCropSrc(null);
    // Saving the crop is the upload — no separate "Save" step in the tile.
    uploadProfilePhoto(file);
  };

  const resolveEmployeeUploadId = async (): Promise<number | string> => {
    if (profileEmpIdNum !== null) return profileEmpIdNum;
    if (authUser?.employee_id && authUser?.employee_code === profileEmpCode) return authUser.employee_id;

    const res = await api.get('/employees', { params: { search: profileEmpCode } });
    const rows = Array.isArray(res.data) ? res.data : [];
    const match = rows.find((row: any) => String(row.emp_code || row.id) === profileEmpCode) || rows[0];
    if (!match?.id) throw new Error('Could not resolve employee record for photo upload.');
    return match.id;
  };

  const handleSaveProfilePhoto = async () => {
    if (!profilePhotoFile) return;
    await uploadProfilePhoto(profilePhotoFile);
  };

  const uploadProfilePhoto = async (file: File) => {
    setSavingPhoto(true);
    try {
      const uploadEmployeeId = await resolveEmployeeUploadId();
      const fd = new FormData();
      fd.append('document_key', 'photo');
      fd.append('file', file);
      const res = await api.post(`/employees/${encodeURIComponent(String(uploadEmployeeId))}/documents`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const nextUrl = res?.data?.document?.url;
      setProfilePhotoPreview(nextUrl ? resolveFileUrl(nextUrl) : profilePhotoPreview);
      // Mirror the new URL into empDetail so the avatar source stays in
      // sync without waiting for the next /employees/{id} refetch.
      if (nextUrl) {
        setEmpDetail((prev: any) => prev ? { ...prev, photo_url: nextUrl } : prev);
      }
      setProfilePhotoFile(null);
      // If the user is editing their OWN profile, re-fetch /me so the
      // header avatar (ProfileDropdown reads user.employee_profile_photo)
      // and any other auth-derived avatars pick up the new photo without
      // a hard refresh. Scoped check — HR admins editing someone else's
      // photo shouldn't trigger their own /me re-fetch.
      const editingSelf = !!authUser?.employee_id && (
        (profileEmpIdNum !== null && Number(authUser.employee_id) === profileEmpIdNum)
        || (!!authUser?.employee_code && authUser.employee_code === profileEmpCode)
      );
      if (editingSelf) {
        // Fire-and-forget — the toast doesn't depend on refresh succeeding,
        // and a failed /me shouldn't block the user's upload confirmation.
        refreshAuth().catch(() => {});
      }
      toast.success('Photo updated', 'Profile picture has been changed.');
    } catch (err: any) {
      toast.error('Upload failed', err?.response?.data?.message || err?.message || 'Could not update photo');
    } finally {
      setSavingPhoto(false);
    }
  };

  const profilePhotoSrc =
    profilePhotoPreview
    || (empDetail?.photo_url ? resolveFileUrl(empDetail.photo_url) : null)
    || (employee?.photoUrl   ? resolveFileUrl(employee.photoUrl)   : null);
  // "Is this the current user's own profile?" — first try numeric id match,
  // fall back to the linked Employee.id. We don't have the current user's
  // emp_code in /me, so when the URL is a code we trust the backend's later
  // claims API to scope correctly and just compare against the API rows'
  // employee_id once they load.
  const [apiClaims, setApiClaims] = useState<ApiClaim[]>([]);
  const [teamClaims, setTeamClaims] = useState<ApiClaim[]>([]);
  // Three signals that the profile being viewed belongs to the logged-in user.
  // Any one is enough: numeric id match, EMP-code match, or one of the loaded
  // "mine"-scope claims belongs to the auth user (catches edge cases where
  // /me's employee_code wasn't set yet but the API resolved correctly).
  const isOwnProfile = !!authUser?.employee_id
    && (
      (profileEmpIdNum !== null && Number(authUser.employee_id) === profileEmpIdNum)
      || (!!authUser?.employee_code && authUser.employee_code === profileEmpCode)
      || apiClaims.some(c => c.employee_id === authUser.employee_id)
    );

  // Onboarding gate (CBC #84/#85). A mid-onboarding employee is locked to the
  // Inbox everywhere else (App.tsx), but /profile stays open so they can view
  // their record — and this page carries the Leave / Expense Claim / Advance
  // Request forms, which is how those submissions were reachable. Hide the
  // entry points; App\Support\OnboardingGuard rejects them server-side too.
  const onboardingPending = authUser?.user_type === 'employee' && !!(authUser as any)?.onboarding_pending;
  const canRaiseHrRequest = isOwnProfile && !onboardingPending;

  // Detect whether the *profile owner* manages anyone — drives visibility
  // of the Hiring Requests tab. Hits /my-team/employees which, for an
  // employee user_type, returns rows where reporting_manager_id matches
  // their Employee.id. We only run the probe on the user's own profile
  // since the endpoint is auth-context-scoped (it always reflects the
  // logged-in user, not the profile being viewed).
  useEffect(() => {
    if (!isOwnProfile) {
      setIsManager(false);
      setTeamSize(0);
      return;
    }
    let cancelled = false;
    api.get('/my-team/employees')
      .then((res: any) => {
        if (cancelled) return;
        const list = Array.isArray(res?.data?.employees) ? res.data.employees : [];
        setTeamSize(list.length);
        setIsManager(list.length > 0);
      })
      .catch(() => {
        if (!cancelled) { setIsManager(false); setTeamSize(0); }
      });
    return () => { cancelled = true; };
  }, [isOwnProfile]);

  // Hiring Requests list — fetched lazily when the manager opens the tab
  // (or when a new request is submitted, signalled by hiringRefreshKey).
  // We filter client-side to entries this employee filed so the inline
  // KPI/list view shows just their own pipeline, even though the API
  // returns every request visible in their tenant scope.
  useEffect(() => {
    if (tab !== 'hiring') return;
    // Fetch when the user has access to the tab — either as a manager
    // (own raised requests) or as an admin-tier viewer (all org rows).
    const seesAll = ['branch_user', 'client_admin', 'super_admin']
      .includes(String(authUser?.user_type || ''));
    if (!isManager && !seesAll) return;
    let cancelled = false;
    setHiringLoading(true);
    // Pull hiring requests AND the recruitment list in parallel so the
    // table can show "Recruitment Created" once HR converts a request
    // into a recruitment row (hiring_request_id back-pointer). Mirrors
    // the cross-reference HiringRequestsListModal builds for its tabs.
    /* The second call asks ONLY for the hiring-request ids that already have a
       recruitment, which is all the annotation below uses. It used to pull the
       whole recruitment list — 53 rows and 117KB — to reduce it to that same
       set of ids, and discard the rest. */
    Promise.all([
      api.get('/hiring-requests'),
      api.get('/recruitments/linked-hiring-requests').catch(() => ({ data: [] })),
    ])
      .then(([reqRes, recRes]: any[]) => {
        if (cancelled) return;
        const rows: any[] = Array.isArray(reqRes.data) ? reqRes.data : [];
        // Visibility rules:
        //   - Reporting-manager *employee*       → only requests THEY raised.
        //   - branch_user / client_admin / super → full tenant list (they
        //                                            already have HR-wide
        //                                            visibility elsewhere).
        // The backend stores the creator id on `created_by` (not
        // `requested_by` — which is a free-text display field). Using the
        // wrong column was why freshly-raised requests didn't appear in
        // the manager's own list.
        const myUserId = authUser?.id;
        const visible = seesAll
          ? rows
          : (myUserId ? rows.filter(r => Number(r.created_by) === Number(myUserId)) : rows);
        // Annotate each row with `_hasRecruitment` so the table can render
        // a "Recruitment Created" pill that supersedes the raw status.
        // A bare array of hiring_request_id values, already de-duplicated server-side.
        const linked: any[] = Array.isArray(recRes.data) ? recRes.data : [];
        const linkedHrIds = new Set<number>();
        for (const id of linked) {
          const n = Number(id);
          if (n) linkedHrIds.add(n);
        }
        setHiringRequests(visible.map((r: any) => ({
          ...r,
          _hasRecruitment: linkedHrIds.has(Number(r.id)),
        })));
      })
      .catch(() => { if (!cancelled) setHiringRequests([]); })
      .finally(() => { if (!cancelled) setHiringLoading(false); });
    return () => { cancelled = true; };
  }, [tab, isManager, hiringRefreshKey, authUser?.id, authUser?.user_type]);
  const [loadingClaims, setLoadingClaims] = useState(false);
  const [expenseSubTab, setExpenseSubTab] = useState<'mine' | 'team'>('mine');
  // Fetch (or re-fetch) both lists. `mine` is filtered by employee_id so HR /
  // super-admin viewing someone else's profile sees that employee's claims.
  // `team` is only meaningful for the current user — backend scopes it to
  // claims where manager_id = the current user's Employee.id.
  /* One guard for both lists below.
   *
   * Four requests (claims mine+team, advances mine+team) fired on every visit
   * to the Expense tab, on every window focus AND on every visibilitychange —
   * and the last two arrive together when you return to the browser, so one
   * trip back cost twelve. Nothing had changed between them.
   *
   * `busy` drops a call while one is already in flight; `key` + `at` drop one
   * that would re-fetch the same profile within FRESH_MS. A mutation passes
   * force and is never dropped. */
  const EXPENSE_FRESH_MS = 30_000;
  const claimsFetch = useRef({ key: '', at: 0, busy: false });
  const advancesFetch = useRef({ key: '', at: 0, busy: false });
  /** When the last focus/visibility resync ran — see the resync effect. */
  const lastResync = useRef(0);
  /* The employee these tabs are ABOUT, as a real primary key.
     profileEmpIdNum is only set when the route slug happens to be all
     digits; the HR list links with the encrypted id, so on a colleague's
     profile it is null and the old fallback sent that encrypted blob as
     `employee_code`, which matches no row. empDetail was fetched BY the
     slug, so its id is the resolved one. (QA #64) */
  const profileEmployeeId: number | null =
    (empDetail?.id != null ? Number(empDetail.id) : null) ?? profileEmpIdNum;
  /* The id is in the key, so the fetch re-runs once the record resolves —
     without it the first attempt (id still null) would be cached as fresh. */
  const expenseKey = `${profileEmpCode ?? ''}|${profileEmployeeId ?? ''}|${isOwnProfile ? 1 : 0}`;

  const refreshClaims = async (opts?: { force?: boolean }) => {
    if (tab !== 'expense' || !profileEmpCode) return;
    const g = claimsFetch.current;
    if (g.busy) return;
    if (!opts?.force && g.key === expenseKey && Date.now() - g.at < EXPENSE_FRESH_MS) return;
    g.busy = true;
    setLoadingClaims(true);
    try {
      /* Concurrent. Neither needs the other's result, and awaiting them in turn
         made the Expense tab — and every submit that refreshes it — pay two
         round trips where one would do. `team` is the expensive half.

         Pass both id forms — the backend accepts whichever resolves first.
         Team claims are always fetched for the current user; the strip only
         renders when the result is non-empty AND this is their own profile. */
      const [mineRes, teamRes] = await Promise.all([
        api.get('/expense-claims', {
          params: {
            scope: 'mine',
            ...(profileEmployeeId !== null
              ? { employee_id: profileEmployeeId }
              : { employee_code: profileEmpCode }),
          },
        }),
        /* The Team list only shows on the user's own profile (see claimsForView); on anyone
           else's profile it was downloaded (for HR: every claim in the tenant) and never used. */
        isOwnProfile ? api.get('/expense-claims', { params: { scope: 'team' } }) : Promise.resolve({ data: [] }),
      ]);
      setApiClaims(Array.isArray(mineRes.data) ? mineRes.data : []);
      setTeamClaims(Array.isArray(teamRes.data) ? teamRes.data : []);
      claimsFetch.current.key = expenseKey;
      claimsFetch.current.at = Date.now();
    } catch {
      setApiClaims([]);
      setTeamClaims([]);
      // Not marked fresh — a failed load must be retried on the next visit.
    } finally {
      claimsFetch.current.busy = false;
      setLoadingClaims(false);
    }
  };
  // Re-fetch whenever the tab switches to expense, the profile changes, or
  // ownership changes (e.g. /me re-resolves and we now know the employee_id).
  useEffect(() => {
    refreshClaims();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, profileEmployeeId, isOwnProfile]);

  // ── Advance Requests — same shape as the expense-claim lists above.
  // `apiAdvances` = the profile owner's advances (mine scope, optionally
  // filtered to a specific employee). `teamAdvances` = pending requests
  // routed to the current user as the assigned reporting manager.
  const [apiAdvances, setApiAdvances]   = useState<AdvanceRequestRow[]>([]);
  const [teamAdvances, setTeamAdvances] = useState<AdvanceRequestRow[]>([]);
  const [loadingAdvances, setLoadingAdvances] = useState(false);
  // Top-level switcher: 'expense' (default) or 'advance'. The two surfaces
  // share the Expense Details tab so HR / employee can flip between
  // expense-claim and advance-request rows without leaving the page.
  const [expenseModuleTab, setExpenseModuleTab] = useState<'expense' | 'advance'>('expense');
  // Mine / Team sub-pill — same semantics as the expense version. When the
  // user is viewing their own profile and is also a reporting manager,
  // they can switch between their own advances and pending team requests.
  const [advanceSubTab, setAdvanceSubTab] = useState<'mine' | 'team'>('mine');
  // Advance Used-For filter — Self used / Company used (no "All"). Sits above the
  // status pills (All/Approved/Rejected/Pending), narrowing by used_for first.
  const [advUsedForTab, setAdvUsedForTab] = useState<'self' | 'company'>('company');

  const refreshAdvances = async (opts?: { force?: boolean }) => {
    if (tab !== 'expense' || !profileEmpCode) return;
    const g = advancesFetch.current;
    if (g.busy) return;
    if (!opts?.force && g.key === expenseKey && Date.now() - g.at < EXPENSE_FRESH_MS) return;
    g.busy = true;
    setLoadingAdvances(true);
    try {
      // Concurrent, for the same reason as refreshClaims above — and this one
      // also runs straight after submitting an advance, so the serial pair sat
      // in front of the user every time.
      const [mineRes, teamRes] = await Promise.all([
        api.get('/advance-requests', {
          params: {
            scope: 'mine',
            ...(profileEmployeeId !== null
              ? { employee_id: profileEmployeeId }
              : { employee_code: profileEmpCode }),
          },
        }),
        // As for claims: the Team list is shown on the user's own profile only.
        isOwnProfile ? api.get('/advance-requests', { params: { scope: 'team' } }) : Promise.resolve({ data: [] }),
      ]);
      setApiAdvances(Array.isArray(mineRes.data) ? mineRes.data : []);
      setTeamAdvances(Array.isArray(teamRes.data) ? teamRes.data : []);
      advancesFetch.current.key = expenseKey;
      advancesFetch.current.at = Date.now();
    } catch {
      setApiAdvances([]);
      setTeamAdvances([]);
      // Not marked fresh — a failed load must be retried on the next visit.
    } finally {
      advancesFetch.current.busy = false;
      setLoadingAdvances(false);
    }
  };
  useEffect(() => {
    refreshAdvances();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, profileEmployeeId, isOwnProfile]);

  /* Documents this employee's CURRENT department + designation call for.
   *
   * The server recomputes the set on every read, so promoting an Intern to
   * Employee changes what applies the moment the designation is saved — which
   * is the whole point: the applicable list follows the record, it is not a
   * snapshot taken at onboarding.
   *
   * HR-side only. An employee looking at their own vault would see
   * requirements nobody has sent them and have no way to act on them, which
   * reads as a broken screen rather than information. Same user-type triple
   * the Hiring tab uses; the send itself is permission-checked server-side.
   *
   * Deliberately its own effect and placed here, below `authUser` /
   * `isOwnProfile` — a dependency array is evaluated during render, so naming
   * them from the signed-docs effect further up would throw before first
   * paint. */
  const canSendDocuments = !isOwnProfile
    && ['branch_user', 'client_admin', 'super_admin'].includes(String(authUser?.user_type || ''));

  /* Only once onboarding has actually finished.
     Before that the wizard's Stage 5 owns document sending, and offering the
     same thing here would be two places to send one document from. */
  const onboardingComplete = Number(empDetail?.onboarding_stage_completed ?? 0) >= 6;

  const refreshApplicableDocs = async () => {
    if (tab !== 'vault' || !canSendDocuments || !onboardingComplete || !profileEmpIdNum) {
      setApplicableDocs([]);
      return;
    }
    try {
      /* PROMOTION templates only.
         Unfiltered, this returned the employee's onboarding templates too —
         the very documents Stage 5 of the wizard already lists — so the same
         document could be dispatched from two screens. The vault card exists
         for what comes AFTER onboarding: a change of designation bringing new
         paperwork with it. Exit documents have their own tab and are not this
         card's business either. */
      const { data } = await api.get('/hr-document-templates/match', {
        params: { employee_id: profileEmpIdNum, trigger_keyword: 'promotion' },
      });
      setApplicableDocs(Array.isArray(data?.templates) ? data.templates : []);
    } catch {
      setApplicableDocs([]);
    }
  };
  useEffect(() => {
    refreshApplicableDocs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, profileEmpIdNum, isOwnProfile, authUser?.user_type, onboardingComplete, empDetail?.designation_id]);

  /** Put one applicable template into the signing workflow for this employee. */
  const sendApplicableDoc = async (templateId: number, name: string) => {
    if (!profileEmpIdNum || sendingTemplateId) return;
    setSendingTemplateId(templateId);
    try {
      const { data } = await api.post('/hr-document-signatures', {
        template_id: templateId,
        employee_id: profileEmpIdNum,
      });
      toast.success('Sent for signing', `${data?.code || name} entered the workflow.`);
      /* Re-read so the row flips to Sent with its run code. The signed table
         below is not refreshed here on purpose — it lists COMPLETED runs only,
         and a run that has just been sent is Pending, so there would be
         nothing new for it to show. */
      await refreshApplicableDocs();
    } catch (err: any) {
      toast.error('Could not send', err?.response?.data?.message || err?.message || 'Please try again.');
    } finally {
      setSendingTemplateId(null);
    }
  };

  // Keep an already-open Expense Overview in sync with approve/reject
  // decisions made elsewhere (a manager / HR acting in another tab or
  // session). There's no realtime push, so without this the status pill
  // keeps showing the stale value until a full page reload. Refetch both
  // claims and advances whenever the tab regains focus / becomes visible.
  // The guards inside refreshClaims / refreshAdvances no-op unless the
  // Expense Details tab is active AND the lists are older than the freshness
  // window — `focus` and `visibilitychange` both fire on one trip back to the
  // browser, so without that second guard every return cost two full reloads
  // of four lists.

  useEffect(() => {
    if (tab !== 'expense') return;
    /* Re-read ONLY when something actually changed. (#185)
     *
     * Two wrong answers were tried here. Refetching on every focus meant four
     * list queries each time you Alt-Tabbed away and back — the slow, pointless
     * reload the user reported. Refetching no more than once per 30s meant an
     * approval made in the Inbox did not show on return, because the decision
     * was made by the clock instead of by the event.
     *
     * The bus carries a timestamp of the last change made anywhere — this tab
     * or another. On return we compare it to our own last read and re-read only
     * when it is newer, so an idle Alt-Tab costs nothing at all. `force` skips
     * the freshness window, which exists for a different purpose: stopping the
     * same view re-reading itself while nothing has happened. */
    const catchUp = () => {
      if (document.visibilityState === 'hidden') return;
      if (expenseChangedAt() <= lastResync.current) return;
      lastResync.current = Date.now();
      refreshClaims({ force: true });
      refreshAdvances({ force: true });
    };
    const off = onExpenseChanged(catchUp);
    window.addEventListener('focus', catchUp);
    document.addEventListener('visibilitychange', catchUp);
    return () => {
      off();
      window.removeEventListener('focus', catchUp);
      document.removeEventListener('visibilitychange', catchUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, profileEmployeeId, isOwnProfile]);

  /** Dispatcher for inline Approve / Reject buttons on advance-request
   *  rows. Same shape as `actOnClaim`, just a different REST collection. */
  const actOnAdvance = async (
    advanceId: number,
    action: 'manager-approve' | 'manager-reject' | 'hr-approve' | 'hr-reject',
    comment?: string,
  ) => {
    try {
      await api.post(`/advance-requests/${advanceId}/${action}`, comment ? { comment } : {});
      markExpenseChanged();   // (#185) — HR's list, and other tabs
      toast.success('Updated', 'Advance request status updated');
      await refreshAdvances({ force: true });
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Action failed.';
      toast.error('Action failed', msg);
    }
  };

  // POST every draft as multipart/form-data so the optional attachments[]
  // upload alongside. On success, clear drafts, close modal, refresh list.
  //
  // `claimSubmitting` is a re-entrancy guard — a fast double-click on the
  // Submit button used to fire the loop twice in parallel, creating two
  // copies of every draft. The flag flips immediately, the button is
  // disabled while it's true, and try/finally guarantees we always clear
  // it (success, failure, or the user closing the modal mid-flight).
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  const submitAllDrafts = async () => {
    if (claimSubmitting) return;
    // Per-draft validation — block submit when ANY draft is missing a
    // required field OR exceeds its category's monthly budget. Used to
    // silently close the modal on an empty form, which the user reported
    // as "form brings us back to profile view".
    //
    // We populate two things in parallel:
    //   - `errors` (toast summary, capped at 3 messages)
    //   - `firstFieldErrors` for the ACTIVE draft, mapped to the input
    //     keys (title / amount / date / category / purpose) so the form
    //     paints red borders + inline messages exactly like the candidate
    //     form does. Other drafts' errors aren't shown inline (they're
    //     not currently visible), but the toast still names them.
    const errors: string[] = [];
    const firstFieldErrors: Record<string, string> = {};
    claimDrafts.forEach((d, idx) => {
      const label = `Claim ${idx + 1}`;
      const title = d.title.trim();
      const amt   = Number(String(d.amount).replace(/[^\d.]/g, ''));
      const draftErrs: Record<string, string> = {};
      if (!title) {
        draftErrs.title = 'Expense title is required';
        errors.push(`${label}: Expense title is required`);
      }
      if (!d.amount.trim() || !Number.isFinite(amt) || amt <= 0) {
        draftErrs.amount = 'Amount must be greater than 0';
        errors.push(`${label}: Amount must be greater than 0`);
      }
      if (!d.date) {
        draftErrs.date = 'Expense date is required';
        errors.push(`${label}: Expense date is required`);
      } else {
        // No future dates; only the last 30 days are claimable.
        const todayIso = new Date().toISOString().slice(0, 10);
        const minIso = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
        // Can't claim an expense dated before the employee actually joined
        // (QA #136) — checked before the 30-day window so the joining-date
        // message wins when a new hire is still inside their first month.
        const dojIso = empDetail?.date_of_joining ? String(empDetail.date_of_joining).slice(0, 10) : '';
        if (d.date > todayIso) {
          draftErrs.date = 'Expense date cannot be in the future';
          errors.push(`${label}: Expense date cannot be in the future`);
        } else if (dojIso && d.date < dojIso) {
          draftErrs.date = `Expense date cannot be earlier than the joining date (${fmtDate(dojIso)})`;
          errors.push(`${label}: Expense date cannot be earlier than the joining date (${fmtDate(dojIso)})`);
        } else if (d.date < minIso) {
          draftErrs.date = 'Expense date must be within the last 30 days';
          errors.push(`${label}: Expense date must be within the last 30 days`);
        }
      }
      if (!d.category) {
        draftErrs.category = 'Category is required';
        errors.push(`${label}: Category is required`);
      }
      if (!d.purpose.trim()) {
        draftErrs.purpose = 'Business purpose is required';
        errors.push(`${label}: Business purpose is required`);
      }
      // Payment method is mandatory — finance reconciles the reimbursement
      // against how the employee actually paid, so a blank one stalls the
      // claim at settlement.
      if (!d.payment) {
        draftErrs.payment = 'Payment method is required';
        errors.push(`${label}: Payment method is required`);
      }
      // Proof & receipt is mandatory — every claim must carry at least one
      // supporting document before it can be submitted for approval. Drafts
      // parked via "Save Draft" lose their File objects on resume (File can't
      // survive JSON), so the user is forced to re-attach here — the same
      // trade-off already called out where drafts are restored.
      if (!(d.files && d.files.length > 0)) {
        draftErrs.files = 'At least one proof / receipt is required';
        errors.push(`${label}: At least one proof / receipt is required`);
      } else {
        // Re-check the attachment caps at submit time (defence-in-depth vs.
        // the picker) so a claim can never exceed PHP's post_max_size and
        // trigger the "Post data too long" error. Per file ≤ 2 MB, per
        // claim ≤ 5 MB total.
        const oversize = d.files.find(f => f.size > UPLOAD_MAX_FILE_BYTES);
        if (oversize) {
          draftErrs.files = `${oversize.name} is larger than 2 MB — replace it before submitting`;
          errors.push(`${label}: ${oversize.name} is larger than 2 MB`);
        } else {
          const total = d.files.reduce((n, f) => n + f.size, 0);
          if (total > UPLOAD_MAX_TOTAL_BYTES) {
            draftErrs.files = `Attachments total ${fmtMB(total)} — over the 5 MB per-claim limit`;
            errors.push(`${label}: attachments total ${fmtMB(total)}, over the 5 MB limit`);
          }
        }
      }
      if (idx === activeClaimIdx) Object.assign(firstFieldErrors, draftErrs);
    });
    if (errors.length > 0) {
      setClaimErrors(firstFieldErrors);
      toast.error('Fix the highlighted issues', errors.slice(0, 3).join('. '));
      return;
    }
    const valid = claimDrafts.filter(d => d.title.trim() && d.amount.trim());
    if (valid.length === 0) {
      toast.warning('Nothing to submit', 'Add at least one expense before submitting.');
      return;
    }
    if (reimburseCtx) {
      const over = valid.some(d => (Number(String(d.amount).replace(/[^\d.]/g, '')) || 0) > reimburseCtx.balance + 0.005);
      if (over) {
        toast.warning('Over the reimbursement', `The amount can't exceed the balance ₹${reimburseCtx.balance.toLocaleString('en-IN')}.`);
        return;
      }
    }
    // Turn an Axios error into the most useful human message:
    //   1. 422 field errors (Laravel validator) — pull the first one
    //   2. Top-level `message` (controller's abort/exception)
    //   3. Raw status — 413 is the "Post data too long" case, 500 is
    //      usually an amount overflow.
    const describeErr = (err: any): string => {
      const fieldErrors = err?.response?.data?.errors;
      let msg = '';
      if (fieldErrors && typeof fieldErrors === 'object') {
        const first = Object.values(fieldErrors)[0];
        msg = Array.isArray(first) ? String(first[0]) : String(first);
      }
      if (!msg) msg = err?.response?.data?.message || '';
      const status = err?.response?.status;
      if (!msg) {
        msg = status === 500
          ? 'The server rejected the claim. Check that the amount fits within 12 digits and try again.'
          : status === 413
            ? 'Receipts are too large — keep each file under 2 MB and the claim under 5 MB, then retry.'
            : 'Could not submit the claim. Please try again.';
      }
      return msg;
    };

    setClaimSubmitting(true);
    try {
      // Submit each claim independently so one failure (e.g. a 413 "Post
      // data too long") doesn't block the others — QA asked that "if any
      // one fails, the other claims still submit". Successes and failures
      // are tallied separately and reported together at the end; only the
      // failed drafts are kept in the modal for a retry.
      const created: ApiClaim[] = [];
      const failed: { draft: ClaimDraft; label: string; msg: string }[] = [];
      for (const d of valid) {
        const label = `Claim ${claimDrafts.indexOf(d) + 1}`;
        try {
          const fd = new FormData();
          fd.append('title', d.title.trim());
          fd.append('amount', String(Number(String(d.amount).replace(/[^\d.]/g, '')) || 0));
          fd.append('expense_date', d.date);
          if (d.category)       fd.append('category_id', d.category);
          if (d.currency)       fd.append('currency', d.currency);
          if (d.project)        fd.append('project', d.project);
          if (d.payment)        fd.append('payment_method', d.payment);
          if (d.vendor)         fd.append('vendor', d.vendor);
          if (d.purpose)        fd.append('purpose', d.purpose);
          if (reimburseCtx)     fd.append('reimbursement_for_advance_id', String(reimburseCtx.advanceId));
          // Always file under the profile we're viewing. The backend resolves
          // either employee_id (numeric) or employee_code (EMP- string), and
          // falls back to the current user's linked Employee row if neither is
          // present. Backend also enforces "non-super-admin can only file under
          // their own employee record".
          if (profileEmpIdNum !== null) {
            fd.append('employee_id', String(profileEmpIdNum));
          } else if (profileEmpCode) {
            fd.append('employee_code', profileEmpCode);
          }
          // Use THIS draft's own attachments — earlier the loop reused the
          // active-draft's files for every claim, so every backend row got
          // an identical copy of whichever attachment list was showing.
          for (const f of (d.files || [])) fd.append('files[]', f);
          const res = await api.post('/expense-claims', fd, {
            headers: { 'Content-Type': 'multipart/form-data' },
          });
          if (res?.data?.id) created.push(res.data as ApiClaim);
        } catch (err: any) {
          failed.push({ draft: d, label, msg: describeErr(err) });
        }
      }
      // Show the successfully-created claim(s) in the All Claims list
      // immediately — the POST returns the fully-serialized row, so prepend
      // it (newest first) without waiting on the refetch. refreshClaims()
      // then reconciles (claim_no / approval routing); the server replace
      // de-dupes since the row is already committed.
      if (created.length) {
        setApiClaims(prev => {
          const seen = new Set(prev.map(c => c.id));
          return [...created.slice().reverse().filter(c => c.id && !seen.has(c.id)), ...prev];
        });
      }

      if (failed.length === 0) {
        // Full success — clean up drafts and close as before.
        toast.success('Claim submitted', `${created.length} claim${created.length > 1 ? 's' : ''} sent for approval`);
        // If this submission resumed a parked draft entry, drop only that
        // one from storage. Other parked drafts are preserved. Fresh
        // submissions leave storage untouched.
        if (editingDraftId) {
          try {
            const next = expenseDrafts.filter(e => e.id !== editingDraftId);
            if (next.length) localStorage.setItem(claimDraftKey, JSON.stringify(next));
            else             localStorage.removeItem(claimDraftKey);
            void deleteDraftFiles(draftFilesKey(claimDraftKey, editingDraftId));
          } catch { /* ignore */ }
        }
        setEditingDraftId(null);
        setClaimOpen(false);
        // A reimbursement submission linked back to an advance — refresh advances
        // so the settled section flips to "Reimbursement raised", then clear ctx.
        if (reimburseCtx) { setReimburseCtx(null); void refreshAdvances({ force: true }); }
      } else if (created.length > 0) {
        // Partial — some went through, some didn't. Keep only the failed
        // drafts in the modal so the user can fix and resubmit just those.
        toast.warning(
          'Some claims not submitted',
          `${created.length} submitted · ${failed.length} failed. ${failed[0].label}: ${failed[0].msg}`,
        );
        setClaimDrafts(failed.map(f => f.draft));
        setActiveClaimIdx(0);
      } else {
        // Nothing went through — keep the modal open with all drafts intact.
        toast.error('Submit failed', failed.length > 1 ? `All ${failed.length} claims failed. ${failed[0].label}: ${failed[0].msg}` : failed[0].msg);
      }
      // Background: the new rows are already in the list from the replies; this only re-syncs it.
      void refreshClaims({ force: true }).catch(() => { /* the list keeps the rows it has */ });
    } finally {
      setClaimSubmitting(false);
    }
  };
  

  // Inline manager / HR actions used by the team-tab and HR pages.
  const actOnClaim = async (
    claimId: number,
    action: 'manager-approve' | 'manager-reject' | 'hr-approve' | 'hr-reject',
    comment?: string,
  ) => {
    try {
      const res = await api.post(`/expense-claims/${claimId}/${action}`, comment ? { comment } : {});
      // Patch the row in both lists so the Approval Audit Log reflects the
      // new Reporting Manager / HR status immediately (no page refresh). The
      // manager acts from the Team sub-tab, so teamClaims must update too.
      if (res?.data?.id) {
        const updated = res.data as ApiClaim;
        setApiClaims(prev => prev.map(c => c.id === updated.id ? updated : c));
        setTeamClaims(prev => prev.map(c => c.id === updated.id ? updated : c));
      }
      markExpenseChanged();
      toast.success('Updated', 'Claim status updated');
      await refreshClaims({ force: true });
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Action failed.';
      toast.error('Action failed', msg);
    }
  };

  // Live counts for the Evidence Vault hero KPIs and tab badges. Read
  // directly from the same `uploadedDocs` + `signedDocs` arrays the
  // tables render, so the header always agrees with the body.
  const verifiedUploadedCount = uploadedDocs.filter(d => d.status === 'verified').length;
  const pendingUploadedCount  = uploadedDocs.filter(d => d.status !== 'verified').length;
  const signedCompletedCount  = signedDocs.filter(d => String(d.status).toLowerCase() === 'completed').length;
  /* Held evidence only. A `rejected` upload is a document still owed — the
     table drew it as an amber "Pending" pill — so it is not part of this
     tab or its count. */
  const heldUploadedDocs = uploadedDocs.filter(
    d => d.status === 'verified' || d.status === 'uploaded',
  );
  const employeeDocCount       = heldUploadedDocs.length;

  /* Both vault tables show SIGNED copies only.
   *
   * `/hr-document-signatures` returns every run for the employee whatever its
   * status, and these two lists only split them by trigger point — so a run
   * still waiting on a signer appeared under "Final, fully-signed copies",
   * complete with a Download PDF button. The employee read that as done. It
   * also put the header KPI (which counts Completed) at 0 while the table
   * below it showed rows. Filter first, then split. */
  const completedSignedDocs = signedDocs.filter(d => String(d.status).toLowerCase() === 'completed');
  const isExitDoc = (d: SignedDoc) => String(d.trigger_keyword || '').toLowerCase() === 'exit';

  /* Exit paperwork sits inside Organizational Documents — the vault has two
     tabs, and both of these are signed runs on the same columns. isExitDoc
     stays for the badge the table draws on an exit row. */
  void isExitDoc;
  const exitDocs: SignedDoc[] = [];
  const organizationalDocs = completedSignedDocs;

  const organizationalDocCount = organizationalDocs.length;
  const exitDocCount = exitDocs.length;
  const vaultCounts = {
    total:    employeeDocCount + organizationalDocCount + exitDocCount,
    verified: verifiedUploadedCount,
    pending:  pendingUploadedCount,
    signed:   signedCompletedCount,
  };

  const TABS: { key: TabKey; label: string; icon: string; color: string }[] = [
    { key: 'profile',    label: 'Profile Details', icon: 'ri-user-line',                color: 'linear-gradient(135deg,#6366f1,#8b5cf6)' },
    { key: 'job',        label: 'Job Details',     icon: 'ri-briefcase-line',           color: 'linear-gradient(135deg,#0ab39c,#30d5b5)' },
    { key: 'attendance', label: 'Attendance',      icon: 'ri-calendar-check-line',      color: 'linear-gradient(135deg,#299cdb,#5fc8ff)' },
    { key: 'vault',      label: 'Evidence Vault',  icon: 'ri-folder-shield-2-line',     color: 'linear-gradient(135deg,#a855f7,#c084fc)' },
    { key: 'payroll',    label: 'Payroll Details', icon: 'ri-money-dollar-circle-line', color: 'linear-gradient(135deg,#f59e0b,#fbbf24)' },
    // Expense Details — only surfaced when the employee's Expense Policy is
    // "Applicable" (set at onboarding / on the employee Work Details form).
    // "Not Applicable" or unset hides the whole tab.
    ...(String(empDetail?.expense_policy || '') === 'Applicable' ? [{
      key: 'expense' as TabKey, label: 'Expense Details', icon: 'ri-wallet-3-line',
      color: 'linear-gradient(135deg,#f06548,#ff7a5c)',
    }] : []),
    { key: 'apply_leave',label: 'Leave',           icon: 'ri-calendar-2-line',          color: 'linear-gradient(135deg,#7c5cfc,#5a3fd1)' },
    { key: 'holidays',   label: 'Holidays',        icon: 'ri-calendar-event-line',      color: 'linear-gradient(135deg,#ec4899,#f472b6)' },
    // Hiring Requests — visible when the profile owner is also the
    // viewer AND they either (a) manage at least one direct report
    // (employee-as-manager) or (b) have org-wide HR visibility
    // (branch_user / client_admin / super_admin). The list view inside
    // applies the matching visibility filter — own-raised for managers,
    // tenant-wide for the admin tiers — so each role lands on data
    // they're meant to see.
    ...(isOwnProfile && (isManager || ['branch_user', 'client_admin', 'super_admin'].includes(String(authUser?.user_type || ''))) ? [{
      key: 'hiring' as TabKey, label: 'Hiring Requests', icon: 'ri-user-add-line',
      color: 'linear-gradient(135deg,#0ea5e9,#6366f1)',
    }] : []),
  ];

  // Onboarding progress as a numeric percent for the hero ring chart.
  // Profile completion % — prefer the backend's blended `profile_completion`
  // on the fetched record (the SAME source the HR list uses via apiToUiRow),
  // so the employee's own /profile view matches the HR panel. The caller only
  // passes `employee.profile` on the HR path, so without this the self-view
  // fell back to 0. Fall back: passed prop → 0.
  const profilePct = (() => {
    const backend = Number(empDetail?.profile_completion);
    if (Number.isFinite(backend)) return Math.max(0, Math.min(100, Math.round(backend)));
    return typeof employee?.profile === 'number' ? employee.profile : 0;
  })();

  // Onboarding ring — derive the stage from the fetched record the same way
  // the HR onboarding pill does, so it's consistent across both entry points.
  // Fall back to the caller-passed label, then a neutral default.
  const onboardingPct = (() => {
    const macroRaw = empDetail?.onboarding_stage_completed;
    const stepRaw  = empDetail?.wizard_step_completed;
    if (macroRaw != null || stepRaw != null) {
      const macro = Number(macroRaw) || 0;
      const step  = Number(stepRaw) || 0;
      if (macro >= 6) return 100;
      if (macro > 0 || step > 0) return 65;
      return 25;
    }
    return employee?.onboarding === 'Completed'   ? 100
         : employee?.onboarding === 'In Progress' ? 65
         : employee?.onboarding === 'Pending'     ? 25
         :                                          83;
  })();

  // Pre-compute counts and the filtered list from API rows. The list source
  // depends on the active sub-tab: "mine" → claims this employee raised,
  // "team" → claims where the current user is the assigned reporting manager.
  /* The Team strip only renders on your OWN profile, but the sub-tab selection
     survives navigating to somebody else's — so landing there with Team still
     active listed the viewer's teammates under that employee's name, with no
     visible tab saying so (QA #64). Ownership decides the source, not just the
     strip's visibility. */
  const activeClaimsSource: ApiClaim[] =
    (expenseSubTab === 'team' && isOwnProfile) ? teamClaims : apiClaims;
  const expenseCounts = {
    all:      activeClaimsSource.length,
    approved: activeClaimsSource.filter(c => c.status === 'approved').length,
    rejected: activeClaimsSource.filter(c => c.status === 'rejected').length,
    pending:  activeClaimsSource.filter(c => c.status === 'pending').length,
  };
  // Total Claimed = gross amount claimed across ALL rows, matching the hero
  // label ("Total Claimed") and the main Expense page's TOTAL AMOUNT card.
  // A pending claim of ₹X must not read as ₹0; the approved/pending split is
  // already shown in the sub-line beneath the figure.
  const totalClaimed = activeClaimsSource
    .reduce((sum, c) => sum + Number(c.amount || 0), 0);
  // Status filter first, then the free-text search. The search matches across
  // the columns the table renders (claim no, description, category, supplier,
  // project, employee, status, amount) so a search for any visible token finds
  // the row.
  const expenseQuery = expenseSearch.trim().toLowerCase();
  const filteredExpenses: ApiClaim[] = (expenseFilter === 'all'
    ? activeClaimsSource
    : activeClaimsSource.filter(c => c.status === expenseFilter)
  ).filter(c => {
    if (!expenseQuery) return true;
    return [
      c.claim_no, c.title, c.category_name, c.vendor, c.project,
      c.employee_name, c.employee_code, c.status, c.amount,
    ].some(v => v != null && String(v).toLowerCase().includes(expenseQuery));
  });

  // Mirror counts/filtering for the Advance Requests tab so the same set
  // of filter pills (All/Approved/Rejected/Pending) drives the advance
  // table. `activeAdvancesSource` follows the My/Team sub-tab selection
  // the same way `activeClaimsSource` does for expenses.
  const baseAdvancesSource: AdvanceRequestRow[] =
    (advanceSubTab === 'team' && isOwnProfile) ? teamAdvances : apiAdvances;
  // Used-For tab counts (from the My/Team source, before the status filter).
  const advUsedForCounts = {
    self:    baseAdvancesSource.filter(a => (a.used_for || 'self') === 'self').length,
    company: baseAdvancesSource.filter(a => (a.used_for || 'self') === 'company').length,
  };
  // Narrow by Used For first, then the status pills / search run on this.
  const activeAdvancesSource: AdvanceRequestRow[] =
    baseAdvancesSource.filter(a => (a.used_for || 'self') === advUsedForTab);
  const advanceCounts = {
    all:      activeAdvancesSource.length,
    approved: activeAdvancesSource.filter(a => a.status === 'approved').length,
    rejected: activeAdvancesSource.filter(a => a.status === 'rejected').length,
    pending:  activeAdvancesSource.filter(a => a.status === 'pending').length,
  };
  const filteredAdvances: AdvanceRequestRow[] = (expenseFilter === 'all'
    ? activeAdvancesSource
    : activeAdvancesSource.filter(a => a.status === expenseFilter)
  ).filter(a => {
    if (!expenseQuery) return true;
    return [
      a.advance_no, a.employee_name, a.employee_code, a.advance_type,
      a.advance_type_other, a.reason, a.status, a.amount,
    ].some(v => v != null && String(v).toLowerCase().includes(expenseQuery));
  });

  // ── Export (Excel / PDF / CSV) for the active module's filtered rows ──
  // The Export button used to be a no-op (no onClick) — clicking it did
  // nothing. It's now a format picker that exports whichever list is in
  // view (expense claims or advance requests), honouring the active
  // status filter + My/Team sub-tab.
  const [exportOpen, setExportOpen] = useState(false);
  // async: the PDF branch now awaits a server-rendered file instead of opening
  // a print window. (#166 / #167)
  const runProfileExport = async (fmt: 'xlsx' | 'pdf' | 'csv') => {
    setExportOpen(false);
    const isAdvance = expenseModuleTab === 'advance';
    /* Dates in the file must read exactly as they do on screen (CBC #94-96).
     * Calendar dates ("2026-07-26") are split textually — handing them to
     * `new Date()` treats them as UTC midnight, which renders a day early west
     * of Greenwich — while true instants are converted to local time. Dumping
     * the raw API values made every export look a day behind the table. */
    const XM = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const p2 = (n: number) => String(n).padStart(2, '0');
    const xDate = (v: any): string => {
      if (!v) return '';
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
      if (m) return `${m[3]}-${XM[Number(m[2]) - 1]}-${m[1]}`;
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? String(v) : `${p2(d.getDate())}-${XM[d.getMonth()]}-${d.getFullYear()}`;
    };
    const xStamp = (v: any): string => {
      if (!v) return '';
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) return String(v);
      return `${p2(d.getDate())}-${XM[d.getMonth()]}-${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    };
    const now = new Date();
    const stamp = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
    const baseName = `${isAdvance ? 'advance-requests' : 'expense-claims'}-${profileEmpCode || 'employee'}-${stamp}`;
    const label = isAdvance ? 'Advance Requests' : 'Expense Claims';

    let header: string[];
    let rows: (string | number | null)[][];
    if (isAdvance) {
      header = ['Advance No', 'Employee', 'Emp Code', 'Type', 'Amount', 'Requested Date', 'Recovery Start', 'Recovery Mode', 'Months', 'Monthly EMI', 'Reason', 'Status', 'Manager Status', 'HR Status', 'Created At'];
      rows = filteredAdvances.map(a => [
        a.advance_no, a.employee_name, a.employee_code,
        a.advance_type === 'Other' && a.advance_type_other ? `Other · ${a.advance_type_other}` : a.advance_type,
        a.amount, xDate(a.requested_date), xDate(a.recovery_start), a.recovery_mode, a.recovery_months, a.monthly_emi,
        a.reason, a.status, a.manager_status, a.hr_status, xStamp(a.created_at),
      ]);
    } else {
      header = ['Claim No', 'Employee', 'Emp Code', 'Category', 'Description', 'Expense Date', 'Amount', 'Currency', 'Supplier', 'Project', 'Payment Method', 'Status', 'Manager Status', 'HR Status', 'Created At'];
      rows = filteredExpenses.map(c => [
        c.claim_no, c.employee_name, c.employee_code, c.category_name, c.title, xDate(c.expense_date),
        c.amount, c.currency, c.vendor, c.project, c.payment_method, c.status, c.manager_status, c.hr_status, xStamp(c.created_at),
      ]);
    }
    if (rows.length === 0) {
      toast.error('Nothing to export', `No ${isAdvance ? 'advance requests' : 'expense claims'} match the current filter.`);
      return;
    }
    const noun = isAdvance ? 'advance request' : 'claim';
    const done = (f: string) => toast.success('Export ready', `${rows.length} ${noun}${rows.length === 1 ? '' : 's'} exported to ${f}.`);

    if (fmt === 'csv') {
      const esc = (v: any) => { if (v === null || v === undefined) return ''; const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const lines = [header.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))];
      // BOM keeps ₹ + accented names intact when opened in Excel.
      const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${baseName}.csv`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      done('CSV');
      return;
    }
    if (fmt === 'xlsx') {
      try {
        const ws = XLSX.utils.aoa_to_sheet([header, ...rows.map(r => r.map(v => v ?? ''))]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, label);
        void saveXlsx(XLSX, wb, `${baseName}.xlsx`);
        done('Excel');
      } catch {
        toast.error('Export failed', 'Could not generate the Excel file. Please try again.');
      }
      return;
    }
    const escHtml = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const title = `${label} — ${escHtml(employee?.name || profileEmpCode || '')}`;
    /* Download a real PDF instead of opening the print dialog. (#166 / #167)
     *
     * This screen carried the same fault the Expense export was raised for: it
     * wrote HTML into a new window, called window.print(), and then told the
     * user "Print view opened — Choose Save as PDF in the print dialog". That
     * is not an export, it is homework; a pop-up blocker stopped it outright,
     * and the message described the browser's UI rather than the result.
     *
     * Reuses the endpoint added for the expense export — the payload is the
     * same shape (title, meta, headers, rows) and the server owns the markup,
     * so both screens produce an identically formatted document. */
    try {
      const resp = await api.post('/expense-claims/export-pdf', {
        title,
        meta: `${rows.length} ${noun}(s) · generated ${stamp}`,
        filename: baseName,
        headers: header.map(h => String(h ?? '')),
        rows: rows.map(r => r.map(c => String(c ?? ''))),
      }, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([resp.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url; a.download = `${baseName}.pdf`; a.click();
      URL.revokeObjectURL(url);
      toast.success('Export ready', `${rows.length} ${noun}${rows.length === 1 ? '' : 's'} exported to PDF.`);
    } catch (err: any) {
      let msg = 'Could not generate the PDF. Please try again.';
      const d = err?.response?.data;
      if (d instanceof Blob) { try { msg = JSON.parse(await d.text())?.message || msg; } catch { /* keep default */ } }
      else if (d?.message) msg = d.message;
      toast.error('Export failed', msg);
    }
  };

  /* Snap back to All when the draft the user was looking at disappears —
     submitted or discarded — so they aren't stranded on an empty list.
     It must be the DISAPPEARANCE that triggers it, not emptiness: Drafts is a
     permanent pill (CBC #68) that opens on its own "no drafts yet" state, and
     a plain `if (!hasDraft)` fired the moment anyone with no drafts clicked it,
     which read as the tab refusing to select at all. (#269)
     The module is part of the memory, so switching module while on Drafts
     doesn't count as a draft vanishing. */
  const draftWatch = useRef<{ module: string; had: boolean }>({ module: expenseModuleTab, had: false });
  useEffect(() => {
    const hasDraft = expenseModuleTab === 'advance'
      ? advanceDrafts.length > 0
      : expenseDrafts.length > 0;
    const prev = draftWatch.current;
    draftWatch.current = { module: expenseModuleTab, had: hasDraft };
    if (expenseFilter !== 'draft') return;
    if (prev.module === expenseModuleTab && prev.had && !hasDraft) setExpenseFilter('all');
  }, [expenseFilter, expenseModuleTab, expenseDrafts, advanceDrafts]);


  // Everything the extracted tab panels (tabs/*.tsx) read is published here and
  // consumed via useEmployeeProfile(). The hero, tab bar and modals below keep
  // using the locals directly. Grow this object (and EmployeeProfileCtx) when a
  // tab needs a new field — tsc enforces both sides stay in sync.
  const ctx: EmployeeProfileCtx = {
    employeeId, employee, displayEmpCode, initials, accent, ancillaryList,
    empDetail, empDetailLoading, setEmpDetail,
    fmtDate, fmtRupee,
    // Profile tab
    profilePct, profilePhotoSrc, profilePhotoFile, setProfilePhotoFile, savingPhoto,
    handleProfilePhotoChange, handleSaveProfilePhoto, restoreSavedProfilePhoto,
    profilePhotoInputRef, setPwOpen,
    // Vault tab
    vaultTab, setVaultTab, signedDocs, uploadedDocs: heldUploadedDocs, organizationalDocs, exitDocs, signedLoading, uploadedLoading,
    applicableDocs, canSendDocuments, sendApplicableDoc, sendingTemplateId,
    vaultCounts, prettyDocKey, formatBytes, setSignedPreview, downloadSignedPdf, downloadingDocId,
    // Payroll tab
    payrollTab, setPayrollTab, salaryStruct, realMonthlyGross, realAnnualCtc, realTimeline,
    openLatestPayslip, setSalaryModalOpen, setBreakdownOpen, setBreakdownRowId,
    // Expense tab
    authUser, isOwnProfile, canRaiseHrRequest,
    expenseModuleTab, setExpenseModuleTab, expenseSubTab, setExpenseSubTab,
    advanceSubTab, setAdvanceSubTab,
    advUsedForTab, setAdvUsedForTab, advUsedForCounts,
    expenseFilter, setExpenseFilter,
    expenseSearch, setExpenseSearch,
    expenseCounts, advanceCounts, totalClaimed,
    activeClaimsSource, filteredExpenses, activeAdvancesSource,
    apiClaims, teamClaims, apiAdvances, teamAdvances,
    loadingClaims, loadingAdvances, refreshClaims, refreshAdvances,
    actOnClaim, actOnAdvance, claimCategories, expenseDrafts, advanceDrafts,
    claimDraftKey, advanceDraftKey,
    setClaimOpen, setClaimMode, setEditingDraftId, setResumeFromDraft,
    openReimbursement,
    exportOpen, setExportOpen,
    // Hiring tab
    hiringRequests, hiringLoading, setRaiseHiringOpen, setHiringEditing, setHiringViewing, teamSize,
    // Other shared (Profile/Vault/Expense)
    resetPwForm, employeeDocCount, organizationalDocCount, exitDocCount,
    runProfileExport, readSavedDrafts, filteredAdvances,
  };

  return (
    <EmployeeProfileProvider value={ctx}>
    {/* Inject the shared master form theme so MasterSelect / MasterDatePicker
        used inside the modals pick up the same look as the master forms. */}
    <MasterFormStyles />
    <div className="ep-fullscreen-overlay">

      {/* ── Hero banner ── */}
      <div className="ep-hero">
        <button type="button" className="ep-close-btn" onClick={onBack} aria-label="Close">
          <i className="ri-close-line ep-fs-20" />
        </button>

        <Row className="g-4 align-items-center ep-rel-z2 ep-hero-row">
          {/* Avatar */}
          <Col xs="auto">
            {profilePhotoSrc ? (
              <img
                src={profilePhotoSrc}
                alt={employee?.name || 'employee'}
                className="ep-avatar-square ep-avatar-img-fill"
              />
            ) : (
              <div className="ep-avatar-square">{initials}</div>
            )}
          </Col>

          {/* Identity — `col` (no xs=12) so it sits BESIDE the avatar at every
              breakpoint, including mobile (was xs=12 → wrapped under the photo). */}
          <Col className="min-w-0">
            <div className="d-flex align-items-center gap-2 mb-1">
              <h2 className="text-white mb-0 fw-bold ep-fs-22 ep-line-115">{employee?.name || employeeId}</h2>
            </div>
            {/* Employee code + role / status badges share one line so the
                identity reads compactly (was: code, then badges on a row of
                their own below the subline). */}
            <div className="d-flex align-items-center gap-2 flex-wrap mb-1">
              <p className="mb-0 ep-hero-empcode">{displayEmpCode}</p>
              {(empDetail?.primary_role?.name || employee?.primaryRole) && (
                <span className="ep-hero-pill ep-hero-pill-blue">
                  <i className="ri-suitcase-line" /> {empDetail?.primary_role?.name || employee?.primaryRole}
                </span>
              )}
              {ancillaryList.slice(0, 2).map(r => (
                <span key={r} className="ep-hero-pill ep-hero-pill-teal">{r}</span>
              ))}
              {/* The rest open in place, on this same line — a popup floating
                  over the hero hid the fields underneath it. */}
              {rolesOpen && ancillaryList.slice(2).map(r => (
                <span key={r} className="ep-hero-pill ep-hero-pill-teal">{r}</span>
              ))}
              {ancillaryList.length > 2 && (
                <span className="ep-hero-more-wrap" ref={rolesPopRef}>
                  <button
                    type="button"
                    className="ep-hero-pill ep-hero-pill-more"
                    onClick={() => setRolesOpen(v => !v)}
                    aria-expanded={rolesOpen}
                    title={ancillaryList.slice(2).join(', ')}
                  >
                    {rolesOpen ? 'Show less' : `+${ancillaryList.length - 2} more`}
                    <i className={rolesOpen ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'} />
                  </button>
                </span>
              )}
              <span className="ep-hero-pill ep-hero-pill-active">
                <span className="ep-hero-status-dot" />
                {statusTone.label}
              </span>
            </div>
            <p className="mb-2 ep-hero-subline">
              {/* Hero meta line — prefer the freshly-fetched empDetail
                  relations so newly-edited Department / Designation / work
                  type are reflected immediately, instead of the stale
                  navigation-state row that previously fell back to
                  hardcoded "Accounts" / "Associate Engineer" / "Full-time". */}
              {empDetail?.department?.name || asName(employee?.department) || '—'}
              <span className="mx-2 ep-opacity-50">·</span>
              {empDetail?.designation?.name || asName(employee?.designation) || '—'}
              <span className="mx-2 ep-opacity-50">·</span>
              {empDetail?.worker_type || empDetail?.work_type || empDetail?.time_type || '—'}
            </p>
            <div className="d-flex column-gap-4 row-gap-2 flex-wrap">
              {/* Each meta cell renders a thin shimmer placeholder until
                  empDetail resolves — keeps the row from flashing "—" /
                  partial data on first render. */}
              <div className="ep-hero-meta">
                <i className="ri-mail-line" />
                <div>
                  <span className="ep-hero-meta-label">Email</span>{' '}
                  {empDetailLoading
                    ? <Shimmer height={11} width={150} className="ep-hero-shimmer" />
                    : <span className="ep-hero-meta-value">{empDetail?.email || employee?.email || '—'}</span>}
                </div>
              </div>
              <div className="ep-hero-meta">
                <i className="ri-user-line" />
                <div>
                  <span className="ep-hero-meta-label">Manager</span>{' '}
                  {empDetailLoading
                    ? <Shimmer height={11} width={120} className="ep-hero-shimmer" />
                    : <span className="ep-hero-meta-value">{(() => {
                        const m = empDetail?.reporting_manager;
                        if (!m) return employee?.manager || '—';
                        return m.display_name || [m.first_name, m.middle_name, m.last_name].filter(Boolean).join(' ') || '—';
                      })()}</span>}
                </div>
              </div>
              <div className="ep-hero-meta">
                <i className="ri-phone-line" />
                <div>
                  <span className="ep-hero-meta-label">Mobile</span>{' '}
                  {empDetailLoading
                    ? <Shimmer height={11} width={100} className="ep-hero-shimmer" />
                    : <span className="ep-hero-meta-value">{empDetail?.mobile || '—'}</span>}
                </div>
              </div>
              <div className="ep-hero-meta">
                <i className="ri-calendar-line" />
                <div>
                  <span className="ep-hero-meta-label">Joined</span>{' '}
                  {empDetailLoading
                    ? <Shimmer height={11} width={90} className="ep-hero-shimmer" />
                    : <span className="ep-hero-meta-value">{empDetail?.date_of_joining ? fmtDate(empDetail.date_of_joining) : '—'}</span>}
                </div>
              </div>
            </div>
          </Col>

          {/* Ring charts — pulled in toward the centre with auto-margin.
              xs=12 so on mobile they drop to their own full-width row below the
              avatar+identity (centred via .ep-rings-col) instead of crowding
              the name beside the photo. */}
          <Col xs={12} md="auto" className="ms-md-auto ep-mr-80 ep-rings-col">
            <div className="d-flex gap-3">
              <div>
                <div
                  className="ep-ring"
                  style={{ ['--ring-color' as any]: '#a855f7', ['--ring-pct' as any]: profilePct, ['--ring-bg' as any]: '#131c46' }}
                >
                  <div className="ep-ring-inner">
                    <div className="ep-ring-num">{profilePct}</div>
                    <div className="ep-ring-pct">%</div>
                  </div>
                </div>
                <div className="ep-ring-label">Profile</div>
              </div>
              <div>
                <div
                  className="ep-ring"
                  style={{ ['--ring-color' as any]: '#22c55e', ['--ring-pct' as any]: onboardingPct, ['--ring-bg' as any]: '#131c46' }}
                >
                  <div className="ep-ring-inner">
                    <div className="ep-ring-num">{onboardingPct}</div>
                    <div className="ep-ring-pct">%</div>
                  </div>
                </div>
                <div className="ep-ring-label">Onboarding</div>
              </div>
            </div>
          </Col>
        </Row>

        {/* Tab nav nested inside the hero card so the strip reads as part of
            the same identity surface, not a separate floating bar. */}
        <div className="ep-hero-tabs">
          <div className="ep-tabbar">
            {TABS.map(t => {
              const on = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  className={`ep-tabbar-btn${on ? ' is-active' : ''}`}
                >
                  <span className="ep-tabbar-icon" style={{ ['--ep-tab-color' as any]: t.color }}>
                    <i className={t.icon} />
                  </span>
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── Tab content wrapper ── */}
      <div className="ep-content-pane px-4 pt-3" ref={contentPaneRef}>

      {/* ── Tab: Profile Details ── */}
      {tab === 'profile' && <ProfileTab />}

      {/* ── Tab: Job Details ── */}
      {tab === 'job' && <JobTab />}

      {/* ── Tab: Attendance — LIVE (face-driven, multi-punch). The
           ComingSoonShell wrapper was removed; the panel below renders
           real /api/attendance/employee/{id}/summary data. ── */}
      {tab === 'attendance' && (
        <AttendanceTab employeeId={employeeId} knownEmployeeId={profileEmployeeId} />
      )}


      {/* ── Tab: Evidence Vault ── */}
      {tab === 'vault' && <VaultTab />}

      {/* ── Tab: Payroll Details (live — backend wired) ── */}
      {tab === 'payroll' && <PayrollTab />}

      {/* ── Tab: Expense Details ── */}
      {tab === 'expense' && <ExpenseTab />}

      {/* ── Tab: Leave (clean Keka-style flow) ──
           LeaveSummaryPanel owns the whole experience now: the "Request
           Leave" button at the top opens a compact modal, the Pending /
           History rows are clickable to open the read-only details modal,
           and the donut cards show per-type balances inline. The old
           7-stage ApplyLeavePanel wizard is no longer rendered — kept in
           the file for now in case we want to re-introduce a "detailed
           application" entry point later. */}
      {tab === 'apply_leave' && (
        <div className="ep-tab-fill">
          <LeaveSummaryPanel
            employeeId={empDetail?.id != null ? String(empDetail.id) : (profileEmpIdNum != null ? String(profileEmpIdNum) : '')}
            canRequest={canRaiseHrRequest}
            probationEndDate={(empDetail as any)?.probation_end_date ?? null}
          />
        </div>
      )}

      {/* ── Holidays tab — read-only view of the employee's assigned Holiday
           Calendar (Holiday Group). Live-fetched per year from
           /employees/{id}/holidays, so changes to the assigned calendar reflect
           automatically. List + Calendar views inside the panel. */}
      {tab === 'holidays' && (
        <div className="ep-tab-fill">
          <div className="ep-section-card-flat ep-section-card mb-3 h-100 d-flex flex-column">
            <div className="px-3 py-3 flex-grow-1">
              <HolidayCalendarPanel employeeId={employeeId} />
            </div>
          </div>
        </div>
      )}

      {/* ── Hiring Requests tab — manager-only. Mirrors HrRecruitment's
           hiring-request surface (KPI strip + list table + Raise CTA),
           scoped to the requests THIS manager raised. Reuses the
           existing RaiseHiringRequestModal + HiringRequestsListModal
           components so the create form, validation and list filters
           stay in one place. */}
      {tab === 'hiring' && isOwnProfile && (isManager || ['branch_user', 'client_admin', 'super_admin'].includes(String(authUser?.user_type || ''))) && <HiringTab />}

      </div>
    </div>

    {/* ── Attendance Regularization Modal ── */}
    <EpModal open={regOpen} onClose={() => setRegOpen(false)} size="md" panelClassName="ep-reg-modal">

        <div className="ep-reg-header">
          <h5>Request Attendance Regularization</h5>
          {/* No top-right X — footer has Cancel; one dismiss path. */}
        </div>

        <div className="ep-reg-body">
          {/* Selected Date */}
          <div className="mb-3">
            <div className="ep-reg-label">Selected Date</div>
            <input className="ep-reg-input" value={regSelectedDate} readOnly />
          </div>

          {/* Radio options */}
          <div className="d-flex flex-column gap-2 mb-2">
            <label className={`ep-reg-radio${regOption === 'adjust' ? ' is-on' : ''}`}>
              <span className="ep-reg-radio-dot" />
              <input
                type="radio"
                checked={regOption === 'adjust'}
                onChange={() => setRegOption('adjust')}
                className="d-none"
              />
              <span>Add/update time entries to adjust attendance logs.</span>
            </label>
            <label className={`ep-reg-radio${regOption === 'exempt' ? ' is-on' : ''}`}>
              <span className="ep-reg-radio-dot" />
              <input
                type="radio"
                checked={regOption === 'exempt'}
                onChange={() => setRegOption('exempt')}
                className="d-none"
              />
              <span>Raise regularization request to exempt this day from penalization policy.</span>
            </label>
          </div>
          <small className="text-muted d-block mb-3 ep-fs-12">
            Click and select time stamp box that you would like to adjust and make changes to the time
          </small>

          {regOption === 'adjust' && (
            <>
              {/* Attendance Adjustment header + Add Log */}
              <div className="d-flex align-items-center justify-content-between mb-2">
                <h6 className="mb-0 fw-bold ep-fs-12">Attendance Adjustment</h6>
                <button
                  type="button"
                  className="ep-reg-add-btn"
                  onClick={() => setRegLogs(prev => [...prev, { id: `log-${Date.now()}`, from: '', to: '' }])}
                >
                  <i className="ri-add-line" /> Add Log
                </button>
              </div>

              {/* Work Location */}
              <div className="d-flex align-items-center justify-content-between mb-1">
                <div className="ep-reg-label ep-mb-0i">
                  Work Location <span className="ep-reg-req">*</span>
                </div>
                <small className="text-muted ep-fs-11">Select all that apply</small>
              </div>
              {regLocations.length > 0 && (
                <div className="d-flex flex-wrap gap-2 mb-2">
                  {regLocations.map(loc => (
                    <span key={loc} className="ep-reg-chip">
                      <span className="ep-reg-chip-dot" />
                      {loc}
                      <i
                        className="ri-close-line ep-reg-chip-x"
                        onClick={() => setRegLocations(prev => prev.filter(l => l !== loc))}
                      />
                    </span>
                  ))}
                </div>
              )}
              <div className="mb-1">
                <MasterSelect
                  value={regLocationDraft}
                  placeholder="— Select location —"
                  options={REG_LOCATION_OPTIONS.filter(o => !regLocations.includes(o)).map(o => ({ value: o, label: o }))}
                  onChange={(v) => {
                    if (v && !regLocations.includes(v)) {
                      setRegLocations(prev => [...prev, v]);
                    }
                    setRegLocationDraft('');
                  }}
                />
              </div>
              <small className="text-muted d-block mb-3 ep-fs-11">
                Select your work location(s) for this correction request
              </small>

              {/* Time-entry rows */}
              <div className="d-flex flex-column gap-2 mb-3">
                {regLogs.map(log => (
                  <div className="ep-reg-log-row" key={log.id}>
                    <i className="ri-checkbox-circle-fill ep-reg-log-check" />
                    <input
                      type="text"
                      className="ep-reg-time-input"
                      value={log.from}
                      onChange={e => setRegLogs(prev => prev.map(l => l.id === log.id ? { ...l, from: e.target.value } : l))}
                      placeholder="00:00"
                    />
                    <i className="ri-time-line ep-reg-log-icon" />
                    <i className="ri-time-line ep-reg-log-icon" />
                    <i className="ri-arrow-right-up-line ep-reg-log-arrow" />
                    <input
                      type="text"
                      className="ep-reg-time-input"
                      value={log.to}
                      onChange={e => setRegLogs(prev => prev.map(l => l.id === log.id ? { ...l, to: e.target.value } : l))}
                      placeholder="00:00"
                    />
                    <i className="ri-time-line ep-reg-log-icon" />
                    <i className="ri-time-line ep-reg-log-icon" />
                    <button
                      type="button"
                      className="ep-reg-log-remove"
                      onClick={() => setRegLogs(prev => prev.filter(l => l.id !== log.id))}
                      aria-label="Remove log"
                    >
                      <i className="ri-subtract-line" />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Note */}
          <div>
            <h6 className="fw-bold mb-2 ep-fs-14">Note</h6>
            <textarea
              className="ep-reg-textarea"
              placeholder="Enter note"
              rows={3}
              value={regNote}
              onChange={e => setRegNote(e.target.value)}
            />
          </div>
        </div>

        <div className="ep-reg-footer">
          <button type="button" className="ep-reg-cancel" onClick={() => setRegOpen(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="ep-reg-submit"
            onClick={() => { setRegOpen(false); }}
          >
            Request
          </button>
        </div>
      </EpModal>

      {/* ── Payslip Viewer Modal ── */}
      {/* Payslip viewer — real data via the shared PayslipViewerModal
          (replaces the old inline mock). Driven by the employee's real
          payslip history + the rendered PDF. */}
      <PayslipViewerModal
        open={paySlipOpen}
        onClose={() => { setPaySlipOpen(false); setViewSlip(null); }}
        employee={{
          name: empDetail?.display_name || employee?.name || String(employeeId),
          empId: empDetail?.emp_code || String(employeeId),
          designation: empDetail?.designation_name || asName(empDetail?.designation) || '—',
          department: empDetail?.department_name || asName(empDetail?.department) || '—',
        }}
        defaultMonth={viewSlip?.month || 'March'}
        defaultYear={viewSlip?.year || String(new Date().getFullYear())}
        earnings={viewSlip?.earnings || []}
        deductions={viewSlip?.deductions || []}
        notices={viewSlip?.notices || []}
        salaryVersion={viewSlip?.salaryVersion}
        salaryVersionFrom={viewSlip?.salaryVersionFrom}
        salaryVersions={viewSlip?.salaryVersions || []}
        payBasis={viewSlip?.payBasis || []}
        workingDays={viewSlip?.working}
        daysPresent={viewSlip?.present}
        paidDays={viewSlip?.paid}
        lossOfPay={viewSlip?.lop}
        weekOffDays={viewSlip?.weekOff ?? 0}
        lateLopDays={viewSlip?.lateLop}
        perDayRate={viewSlip?.perDay}
        perDaySalary={viewSlip?.perDaySalary}
        isFinal={viewSlip?.isFinal}
        /* #85 — hold the body until the breakup arrives. Without this the modal
           renders its own fallbacks (March, empty earnings/deductions, zero
           days) and then replaces them with the real figures. */
        loading={slipLoading || (paySlipOpen && !viewSlip)}
        payslipId={viewSlip?.id}
        recentMonths={payslipHistory.map((s: any, i: number) => ({ label: s.label, now: i === 0, payslipId: s.payslip_id, status: s.status }))}
        onSelectRecent={(e: any) => loadSlip(e.payslipId, e.label)}
        companyName={viewSlip?.company?.name || undefined}
        companyMeta={viewSlip?.company?.address || undefined}
        companyInitials={viewSlip?.company?.initials || undefined}
        hrEmail={viewSlip?.company?.hr_email || undefined}
      />

      {/* Revise Salary uses the real SalaryStructureModal (rendered above); old mock modal removed. */}

      {/* ── Salary Breakdown Modal ── */}
      <EpModal open={breakdownOpen} onClose={() => setBreakdownOpen(false)} size="lg" panelClassName="ep-bd-modal">
        <div className="ep-bd-hero">
          <div className="d-flex align-items-start justify-content-between gap-3">
            <div>
              <div className="ep-bd-eyebrow">SALARY DETAILS</div>
              <h4 className="text-white fw-bold mb-1 ep-fs-20">
                Salary Breakdown for{' '}
                <span className="ep-bd-annum">
                  {breakdownRow ? `₹${breakdownRow.annual.toLocaleString('en-IN')} / Annum` : 'no structure on file'}
                </span>
              </h4>
              <small className="ep-bd-subhead">
                {breakdownRow
                  ? <>Pay Group: <strong>Default</strong> · Structure: <strong>Class A</strong> · Effective: <strong>{breakdownRow.dateShort}</strong></>
                  : 'No salary structure has been saved for this employee yet.'}
              </small>
            </div>
            <button type="button" className="ep-bd-close" onClick={() => setBreakdownOpen(false)} aria-label="Close">
              <i className="ri-close-line ep-fs-18" />
            </button>
          </div>
        </div>

        <div className="ep-bd-body">
          <div className="ep-bd-main">
            <div className="ep-bd-card">
              <div className="d-flex align-items-center gap-2 px-3 py-2 ep-bd-card-head">
                <span className="ep-rev-icon ep-bd-icon-emerald">
                  <i className="ri-line-chart-line" />
                </span>
                <h6 className="mb-0 fw-bold ep-sec-head">Earnings Breakdown</h6>
              </div>
              <table className="ep-bd-table">
                <thead>
                  <tr>
                    <th>Component</th>
                    <th className="text-end">Monthly</th>
                    <th className="text-end">Annually</th>
                  </tr>
                </thead>
                <tbody>
                  {breakdownData.rows.length === 0 && (
                    <tr>
                      <td colSpan={3} className="text-center text-muted" style={{ padding: '18px 8px', fontSize: 12 }}>
                        No salary structure on file for this employee.
                      </td>
                    </tr>
                  )}
                  {breakdownData.rows.map((r: any) => (
                    <tr key={r.label}>
                      <td>{r.label}</td>
                      <td className="text-end font-monospace fw-semibold">₹{r.monthly.toLocaleString('en-IN')}</td>
                      <td className="text-end font-monospace fw-semibold">₹{r.annual.toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="ep-bd-total-row">
                    <td className="fw-bold ep-bd-total-cell">Total Earnings</td>
                    <td className="text-end fw-bold font-monospace ep-bd-total-cell">₹{breakdownData.totalMonthly.toLocaleString('en-IN')}</td>
                    <td className="text-end fw-bold font-monospace ep-bd-total-cell">₹{breakdownData.totalAnnual.toLocaleString('en-IN')}</td>
                  </tr>
                </tfoot>
              </table>

              <div className="ep-bd-net">
                <div>
                  <div className="ep-bd-eyebrow-net">AFTER TAX & DEDUCTIONS</div>
                  <h5 className="text-white fw-bold mb-0 ep-fs-16">NET PAY</h5>
                </div>
                <div className="text-end">
                  <h2 className="text-white fw-bold mb-0 ep-fs-32">₹{breakdownData.netPay.toLocaleString('en-IN')}</h2>
                  <small className="ep-bd-white78">per month (estimated)</small>
                </div>
              </div>
            </div>

            <div className="ep-bd-note">
              <i className="ri-information-line ep-bd-note-icon" />
              <div>
                {/* The note has to match what the figure above actually did.
                    It claimed Net Pay "excludes … statutory deductions (PF,
                    PT)" while the calculation took a flat 12% off regardless —
                    so it described neither the old behaviour nor the new. It
                    now names the deductions applied, and says plainly that TDS
                    is the one thing still missing. (#220) */}
                <strong>Note:</strong>{' '}
                {breakdownData.deductions > 0
                  ? <>Net Pay is Total Earnings less{breakdownData.pf > 0 ? <> PF (₹{breakdownData.pf.toLocaleString('en-IN')})</> : null}
                      {breakdownData.pf > 0 && breakdownData.fixed > 0 ? ' and' : null}
                      {breakdownData.fixed > 0 ? <> the structure&rsquo;s fixed deductions (₹{breakdownData.fixed.toLocaleString('en-IN')})</> : null}.
                      {' '}It excludes TDS, which depends on declarations and investments, so actual disbursement may vary.</>
                  : <>No deductions apply to this employee, so Net Pay equals Total Earnings. It excludes TDS, which depends on declarations and investments, so actual disbursement may vary.</>}
              </div>
            </div>
          </div>

          {/* Version history */}
          <aside className="ep-bd-history">
            <div className="d-flex align-items-center gap-2 mb-3">
              <i className="ri-history-line ep-bd-history-icon" />
              <h6 className="mb-0 fw-bold">Version History</h6>
            </div>
            <div className="position-relative ep-pl-22">
              <div className="ep-bd-history-line" />
              {realTimeline.length === 0 && (
                <div className="text-muted" style={{ fontSize: 12 }}>
                  No salary versions yet — add a salary structure to build the history.
                </div>
              )}
              {realTimeline.map(s => {
                const active = s.id === breakdownRow?.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`ep-bd-version${active ? ' is-current' : ''}`}
                    onClick={() => setBreakdownRowId(s.id)}
                  >
                    <span className={`ep-bd-dot ${active ? 'ep-bd-dot-active' : 'ep-bd-dot-inactive'}`}>
                      {active && <span className="ep-bd-dot-pip" />}
                    </span>
                    <div className="flex-grow-1 min-w-0 text-start">
                      <div className="d-flex align-items-center gap-2 mb-1">
                        <small className="fw-semibold">{s.dateShort}</small>
                        {s.current && <span className="ep-bd-now">CURRENT</span>}
                      </div>
                      <div className={`fw-bold ${active ? 'ep-bd-amount-active' : 'ep-bd-amount-inactive'}`}>
                        ₹{s.annual.toLocaleString('en-IN')}
                      </div>
                      <small className="text-muted">Per Annum</small>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      </EpModal>

      {/* ── Submit New Expense Claim / Advance Request Modal ── */}
      <EpModal open={claimOpen} onClose={() => setClaimOpen(false)} size="xl" panelClassName={`ep-claim-modal ${claimMode === 'expense' ? 'is-expense' : 'is-advance'}`}>
        {/* Hero header */}
        <div className="ep-claim-hero">
          <div className="d-flex align-items-start justify-content-between gap-3">
            <div className="d-flex align-items-center gap-3">
              <span className="ep-claim-icon">
                <i className="ri-file-text-line" />
              </span>
              <div>
                <h5 className="text-white fw-bold mb-0" style={{ fontSize: 17 }}>
                  {claimMode === 'expense' ? 'Submit New Expense Claim' : advUsedFor === 'company' ? 'Advance Request — Company Expense' : 'Advance Request — Recoverable Payout'}
                </h5>
                <small className="ep-claim-hero-sub">
                  {/* "Receipt required above ₹500" removed from both Expense and
                      Advance headers per QA — it isn't a valid rule here. */}
                  All required fields must be completed · Changes take effect after approval flow completes
                </small>
              </div>
            </div>
            <div className="d-flex align-items-center gap-2">
              <span className="ep-claim-mode-pill">
                {claimMode === 'expense' ? 'EXPENSE MODE' : 'ADVANCE MODE'}
              </span>
              <button type="button" className="ep-claim-x" onClick={() => setClaimOpen(false)} aria-label="Close">
                <i className="ri-close-line ep-fs-14" />
              </button>
            </div>
          </div>
        </div>

        {/* Body — frozen while the claim is being saved: `inert` blocks mouse,
            keyboard and focus across the whole form subtree (React 19) so no
            field can be edited mid-submit, and the dimmed/wait cursor signals
            it. Footer buttons handle their own disabled state below. */}
        <div
          className="ep-claim-body"
          inert={claimSubmitting}
          style={claimSubmitting ? { opacity: 0.6, cursor: 'wait' } : undefined}
        >
          {claimMode === 'expense' ? (
            <Row className="g-2">
              {/* Left column */}
              <Col lg={6}>
                {/* Draft tabs — one per "Save & Add Another" click. Sits above
                    section A so users can hop between in-progress claims. */}
                <div className="ep-claim-tabs-strip" ref={claimTabsStripRef}>
                  {claimDrafts.map((d, i) => {
                    const isActive = i === activeClaimIdx;
                    const label = d.title?.trim()
                      ? d.title.trim().slice(0, 22)
                      : `Claim ${i + 1}`;
                    return (
                      <button
                        key={i}
                        type="button"
                        className={`ep-claim-draft-tab${isActive ? ' is-active' : ''}${d.saved ? ' is-saved' : ''}`}
                        onClick={() => setActiveClaimIdx(i)}
                        title={d.saved ? 'Saved draft — click to view' : 'Click to switch to this draft'}
                      >
                        {d.saved && <i className="ri-check-line me-1" />}
                        {label}
                        {claimDrafts.length > 1 && (
                          <span
                            className="ep-claim-draft-tab-x"
                            onClick={(e) => {
                              e.stopPropagation();
                              const next = claimDrafts.filter((_, j) => j !== i);
                              setClaimDrafts(next.length ? next : [blankDraft()]);
                              setActiveClaimIdx(prev => {
                                if (next.length === 0) return 0;
                                if (i < prev) return prev - 1;
                                if (i === prev) return Math.max(0, prev - 1);
                                return prev;
                              });
                            }}
                            title="Close draft"
                          >
                            <i className="ri-close-line" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="ep-claim-section-head">
                  <span className="ep-claim-dot" /> A — Claim Context
                </div>
                <div className="mb-3">
                  <div className="ep-claim-label">Employee <span className="ep-claim-req">*</span></div>
                  <MasterSelect
                    value={claimEmployee || employeeId}
                    placeholder="Select employee"
                    disabled
                    options={[{ value: employeeId, label: `${employee?.name || 'Aarav Patel'} (${employeeId})` }]}
                    onChange={setClaimEmployee}
                  />
                </div>
                <Row className="g-2 mb-2">
                  <Col md={6}>
                    <div className="ep-claim-label">Category <span className="ep-claim-req">*</span></div>
                    <MasterSelect
                      value={claimCategory}
                      placeholder={claimCategoriesLoading ? 'Loading…' : 'Select category'}
                      emptyText="No category found"
                      options={claimCategories.map(c => ({ value: String(c.id), label: c.name }))}
                      onChange={(v) => { setClaimCategory(v); clearClaimErr('category'); }}
                      invalid={!!claimErrors.category}
                    />
                    {claimErrors.category && <div className="ep-claim-err"><i className="ri-error-warning-line" />{claimErrors.category}</div>}
                  </Col>
                  <Col md={6}>
                    <div className="ep-claim-label">Currency</div>
                    {/* Only INR is configured, so currency is fixed — shown
                        read-only instead of a one-option dropdown. */}
                    <input className="ep-claim-input" value="₹ INR" readOnly tabIndex={-1} style={{ background: '#f8fafc', color: '#374151', cursor: 'default' }} />
                  </Col>
                </Row>
                <Row className="g-3 mb-4">
                  <Col md={6}>
                    <div className="ep-claim-label">Project / Cost Center</div>
                    <MasterSelect
                      value={claimProject}
                      placeholder="Not assigned"
                      options={['HR','Sales','Operations','IT'].map(o => ({ value: o, label: o }))}
                      onChange={setClaimProject}
                    />
                  </Col>
                  <Col md={6}>
                    <div className="ep-claim-label">Payment Method <span className="ep-claim-req">*</span></div>
                    <MasterSelect
                      value={claimPayment}
                      placeholder="Select payment method"
                      options={['UPI','PhonePe','Cheque','Bank Transfer'].map(o => ({ value: o, label: o }))}
                      onChange={(v) => { setClaimPayment(v); clearClaimErr('payment'); }}
                      invalid={!!claimErrors.payment}
                    />
                    {claimErrors.payment && <div className="ep-claim-err"><i className="ri-error-warning-line" />{claimErrors.payment}</div>}
                  </Col>
                </Row>

                <div className="ep-claim-section-head">
                  <span className="ep-claim-dot is-faded" /> B — Expense Details
                </div>
                <div className="mb-3">
                  <div className="ep-claim-label">Expense Title <span className="ep-claim-req">*</span></div>
                  <input
                    className={`ep-claim-input${claimErrors.title ? ' is-invalid' : ''}`}
                    placeholder="Brief description of expense..."
                    value={claimTitle}
                    maxLength={255}
                    onChange={e => { setClaimTitle(e.target.value.slice(0, 255)); clearClaimErr('title'); }}
                  />
                  <div style={{ textAlign: 'right', fontSize: 11, color: claimTitle.length >= 255 ? '#ef4444' : 'var(--vz-secondary-color, #6b7280)', marginTop: 2 }}>{claimTitle.length}/255</div>
                  {claimErrors.title && <div className="ep-claim-err"><i className="ri-error-warning-line" />{claimErrors.title}</div>}
                </div>
                <Row className="g-3 mb-3">
                  <Col md={6}>
                    <div className="ep-claim-label">Amount ({claimCurrencySymbol}) <span className="ep-claim-req">*</span>{reimburseCtx && <span style={{ fontWeight: 500, color: '#0e7490' }}> · fixed ₹{reimburseCtx.balance.toLocaleString('en-IN')} (from advance — not editable)</span>}</div>
                    <div className="position-relative">
                      <span className="ep-claim-amount-prefix">{claimCurrencySymbol}</span>
                      <input
                        className={`ep-claim-input ep-pl-28${claimErrors.amount ? ' is-invalid' : ''}`}
                        placeholder="0.00"
                        value={claimAmount}
                        inputMode="decimal"
                        readOnly={!!reimburseCtx}
                        onChange={e => {
                          // Sanitise the input as the user types — only digits +
                          // one dot, cap the whole part at 12 digits and fraction
                          // at 2. The DB column is decimal(18,2) so 12+2 fits
                          // comfortably; without this cap a paste of a long
                          // number used to slip through and crash the backend
                          // with a "numeric field overflow" SQL error.
                          let raw = e.target.value.replace(/[^0-9.]/g, '');
                          const firstDot = raw.indexOf('.');
                          if (firstDot !== -1) {
                            raw = raw.slice(0, firstDot + 1) + raw.slice(firstDot + 1).replace(/\./g, '');
                          }
                          const [whole, frac] = raw.split('.');
                          let capped = (whole || '').slice(0, 12);
                          if (frac !== undefined) capped += '.' + frac.slice(0, 2);
                          // Reimbursement: never let the amount exceed the balance.
                          if (reimburseCtx && (Number(capped) || 0) > reimburseCtx.balance) {
                            capped = String(reimburseCtx.balance);
                          }
                          setClaimAmount(capped);
                          clearClaimErr('amount');
                        }}
                      />
                    </div>
                    {claimErrors.amount && <div className="ep-claim-err"><i className="ri-error-warning-line" />{claimErrors.amount}</div>}
                  </Col>
                  <Col md={6}>
                    <div className="ep-claim-label">Expense Date <span className="ep-claim-req">*</span></div>
                    <MasterDatePicker
                      value={claimDate}
                      onChange={(v) => { setClaimDate(v); clearClaimErr('date'); }}
                      invalid={!!claimErrors.date}
                      /* No future dates; only the last 30 days are claimable —
                         and never before the employee joined, since there is no
                         employment to claim against. The joining date wins when
                         it falls inside the 30-day window. Submit already
                         rejected those dates (QA #136); the calendar offered
                         them anyway, so the rule was only discoverable by
                         failing. (#270) */
                      minDate={(() => {
                        const windowStart = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
                        const doj = empDetail?.date_of_joining ? String(empDetail.date_of_joining).slice(0, 10) : '';
                        return doj && doj > windowStart ? doj : windowStart;
                      })()}
                      maxDate={new Date().toISOString().slice(0, 10)}
                    />
                    {claimErrors.date && <div className="ep-claim-err"><i className="ri-error-warning-line" />{claimErrors.date}</div>}
                  </Col>
                </Row>
                <div className="mb-3">
                  <div className="ep-claim-label">Supplier / Merchant</div>
                  <input className="ep-claim-input" placeholder="Supplier name (optional)" value={claimVendor} onChange={e => setClaimVendor(e.target.value)} />
                </div>
                <div className="mb-0">
                  <div className="ep-claim-label">Business Purpose <span className="ep-claim-req">*</span></div>
                  {/* Capped at 500 like the advance Reason: an unbounded purpose
                      was rendered in full on the approval screen and pushed that
                      layout apart (CBC #57). `slice` as well as maxLength — the
                      attribute doesn't stop a paste on every browser. */}
                  <textarea
                    className={`ep-claim-input${claimErrors.purpose ? ' is-invalid' : ''}`}
                    rows={3}
                    maxLength={500}
                    placeholder="Explain the business purpose..."
                    value={claimPurpose}
                    onChange={e => { setClaimPurpose(e.target.value.slice(0, 500)); clearClaimErr('purpose'); }}
                  />
                  <div style={{ textAlign: 'right', fontSize: 11, color: claimPurpose.length >= 500 ? '#ef4444' : 'var(--vz-secondary-color, #6b7280)', marginTop: 2 }}>{claimPurpose.length}/500</div>
                  {claimErrors.purpose && <div className="ep-claim-err"><i className="ri-error-warning-line" />{claimErrors.purpose}</div>}
                </div>
              </Col>

              {/* Right column */}
              <Col lg={6}>
                <div className="ep-claim-section-head">
                  <span className="ep-claim-dot is-faded" /> C — Proof &amp; Receipt
                  <span className="text-danger ms-1">*</span>
                </div>
                <label
                  className={`ep-claim-upload mb-2 d-block ep-claim-upload-cursor${claimErrors.files ? ' is-invalid' : ''}`}
                >
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.jpg,.jpeg,.png"
                    className="d-none"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files || []);
                      const { accepted, errors } = filterValidUploads(picked, claimFiles);
                      if (errors.length) toast.error('Some files were not added', errors.slice(0, 3).join(' · '));
                      if (accepted.length) { setClaimFiles(prev => [...prev, ...accepted]); clearClaimErr('files'); }
                      e.target.value = '';
                    }}
                  />
                  <span className="ep-claim-upload-icon">
                    <i className="ri-upload-2-line" />
                  </span>
                  <div className="fw-semibold ep-fs-13">Click to upload or drag &amp; drop</div>
                  <small className="text-muted ep-fs-115">PDF, JPG, PNG · Multiple files allowed · Max 2 MB per file · 5 MB total per claim</small>
                </label>
                {claimErrors.files && (
                  <div className="ep-claim-err mb-2"><i className="ri-error-warning-line" />{claimErrors.files}</div>
                )}
                {claimFiles.length > 0 && (
                  <div className="ep-claim-file-list mb-4">
                    {claimFiles.map((f, i) => (
                      <div key={i} className="ep-claim-file-row">
                        <i className="ri-attachment-2 ep-claim-file-icon" />
                        <div className="ep-claim-file-meta">
                          <div className="ep-claim-file-name">{f.name}</div>
                          <div className="ep-claim-file-size">{(f.size / 1024).toFixed(1)} KB</div>
                        </div>
                        {/* View — opens the just-picked file in a new tab
                            using an object URL so the user can sanity-check
                            their receipt before submitting. The URL is
                            revoked after a short delay so the new tab has
                            time to load it without leaking memory. */}
                        <button
                          type="button"
                          className="ep-claim-file-x"
                          title="View"
                          onClick={() => {
                            try {
                              const url = URL.createObjectURL(f);
                              window.open(url, '_blank', 'noopener,noreferrer');
                              setTimeout(() => URL.revokeObjectURL(url), 60_000);
                            } catch {
                              toast.error('Could not open file', 'Your browser blocked the preview.');
                            }
                          }}
                        >
                          <i className="ri-eye-line" />
                        </button>
                        <button
                          type="button"
                          className="ep-claim-file-x"
                          onClick={() => setClaimFiles(prev => prev.filter((_, j) => j !== i))}
                          title="Remove"
                        >
                          <i className="ri-close-line" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {claimFiles.length === 0 && <div className="mb-4" />}

                <div className="ep-claim-section-head">
                  <span className="ep-claim-dot is-faded" /> D — Approval Flow
                </div>
                <div className="ep-claim-flow mb-4">
                  <div className="ep-claim-flow-step">
                    <span className="ep-claim-flow-icon ep-claim-flow-icon-indigo">
                      <i className="ri-user-line" />
                    </span>
                    <div>
                      <div className="ep-claim-flow-title">You</div>
                      <div className="ep-claim-flow-sub">{employee?.name || employeeId}</div>
                    </div>
                  </div>
                  <i className="ri-arrow-right-line ep-claim-flow-arrow" />
                  <div className="ep-claim-flow-step">
                    <span className="ep-claim-flow-icon ep-claim-flow-icon-emerald">
                      <i className="ri-user-star-line" />
                    </span>
                    <div>
                      <div className="ep-claim-flow-title">Reporting Manager</div>
                      <div className="ep-claim-flow-sub">First-level review</div>
                    </div>
                  </div>
                  <i className="ri-arrow-right-line ep-claim-flow-arrow" />
                  <div className="ep-claim-flow-step">
                    <span className="ep-claim-flow-icon ep-claim-flow-icon-amber">
                      <i className="ri-shield-check-line" />
                    </span>
                    <div>
                      <div className="ep-claim-flow-title">HR / Finance Manager</div>
                      <div className="ep-claim-flow-sub">Final approval</div>
                    </div>
                  </div>
                </div>
              </Col>
            </Row>
          ) : (
            /* ── Advance Request mode ── */
            <Row className="g-4">
              {/* Column laid out as a flex COLUMN so the last block can absorb
                  the leftover height. The right side grows as the recovery
                  schedule appears (mode → three fields → instalment table),
                  and without this the left column just stopped after Reason /
                  Purpose and left a tall band of white space beside it. */}
              <Col lg={advIsCompanyUsed ? 5 : 6} className="d-flex flex-column">
                <div className="ep-claim-banner">
                  <span className="ep-claim-banner-icon">
                    <i className="ri-money-dollar-circle-line" />
                  </span>
                  <div className="flex-grow-1">
                    <h6 className="mb-1 fw-bold ep-claim-banner-title">{advUsedFor === 'company' ? 'Advance Request — Company Expense' : 'Advance Request — Recoverable Payout'}</h6>
                    <small className="ep-claim-banner-sub">{advUsedFor === 'company' ? 'Company-paid advance · not recovered from salary · Approval flow required' : 'Amount will be recovered through payroll deduction · Approval flow required'}</small>
                  </div>
                  <span className="ep-claim-flow-pill">APPROVAL FLOW</span>
                </div>

                {/* Employee + Used For share one 50-50 row. Used For: Self is the
                    recoverable-from-salary flow; Company is spent for the company
                    and is NOT recovered (recovery mode hidden; the date becomes an
                    Expected Use Date). */}
                <Row className="g-3 mb-3">
                  <Col md={6}>
                    <div className="ep-claim-label">Employee <span className="ep-claim-req">*</span></div>
                    <MasterSelect
                      value={claimEmployee || employeeId}
                      placeholder="Select employee"
                      disabled
                      options={[{ value: employeeId, label: `${employee?.name || 'Aarav Patel'} (${employeeId})` }]}
                      onChange={setClaimEmployee}
                    />
                  </Col>
                  <Col md={6}>
                    <div className="ep-claim-label">Used For <span className="ep-claim-req">*</span></div>
                    <MasterSelect
                      value={advUsedFor}
                      placeholder="Select..."
                      options={[
                        { value: 'self',    label: 'Self used' },
                        { value: 'company', label: 'Company used' },
                      ]}
                      onChange={(v) => {
                        setAdvUsedFor(v);
                        // Switching to Company drops any recovery-mode selection so a
                        // stale EMI schedule can't tag along.
                        if (v === 'company') { setAdvRecoveryMode(''); setAdvMonths(''); setAdvMonthlyEmi(''); }
                        clearAdvErr('recovery_mode'); clearAdvErr('recovery_start');
                      }}
                    />
                  </Col>
                </Row>
                <Row className="g-3 mb-3">
                  <Col md={6}>
                    <div className="ep-claim-label">Advance Type <span className="ep-claim-req">*</span></div>
                    <MasterSelect
                      value={advType}
                      placeholder="Select type..."
                      /* A SUBSET of AdvanceRequestController::ADVANCE_TYPES.
                         'Salary Advance' is not offered — the API still accepts
                         it, so rows raised under it stay valid and keep showing
                         their type; it is only no longer pickable. 'Loan' is the
                         type payroll reports on the payslip's Loan Recovery
                         line (Rule 11). */
                      options={['Travel Advance','Medical Advance','Loan','Other'].map(o => ({ value: o, label: o }))}
                      onChange={(v) => { setAdvType(v); clearAdvErr('type'); }}
                      invalid={!!advErrors.type}
                    />
                    {advErrors.type && <div className="ep-claim-err"><i className="ri-error-warning-line" />{advErrors.type}</div>}
                  </Col>
                  <Col md={6}>
                    <div className="ep-claim-label">Requested Date <span className="ep-claim-req">*</span></div>
                    <MasterDatePicker
                      value={advRequestedDate}
                      onChange={(v) => { setAdvRequestedDate(v); clearAdvErr('requested'); }}
                      invalid={!!advErrors.requested}
                      // Requested date IS the request's creation date — locked to today.
                      minDate={new Date().toISOString().slice(0, 10)}
                      maxDate={new Date().toISOString().slice(0, 10)}
                    />
                    {advErrors.requested && <div className="ep-claim-err"><i className="ri-error-warning-line" />{advErrors.requested}</div>}
                  </Col>
                </Row>
                {/* "Other" advance type — free-text input appears only when the
                    user picks Other so the dropdown stays uncluttered for the
                    common cases. */}
                {advType === 'Other' && (
                  <div className="mb-3">
                    <div className="ep-claim-label">Specify Advance Type <span className="ep-claim-req">*</span></div>
                    <input
                      className={`ep-claim-input${advErrors.type_other ? ' is-invalid' : ''}`}
                      placeholder="e.g. Conference Registration, Education Loan…"
                      value={advTypeOther}
                      onChange={e => { setAdvTypeOther(e.target.value); clearAdvErr('type_other'); }}
                    />
                    {advErrors.type_other && <div className="ep-claim-err"><i className="ri-error-warning-line" />{advErrors.type_other}</div>}
                  </div>
                )}
                <Row className="g-3 mb-3">
                  <Col md={advUsedFor === 'company' ? 12 : 6}>
                    <div className="ep-claim-label">Amount (₹) <span className="ep-claim-req">*</span></div>
                    <div className="position-relative">
                      <span className="ep-claim-amount-prefix">₹</span>
                      <input
                        className={`ep-claim-input ep-pl-28${advErrors.amount ? ' is-invalid' : ''}`}
                        placeholder="0"
                        /* WHOLE RUPEES ONLY. Decimals here were accepted and
                           carried straight into the schedule — "100000.145"
                           produced a final instalment of ₹873.15 and a total of
                           ₹1,00,000.145, which is not an amount that can be
                           paid or recovered. An advance is sanctioned in
                           rupees, so the paise never had a purpose. */
                        inputMode="numeric"
                        value={advAmount}
                        onChange={e => {
                          setAdvAmount(e.target.value.replace(/\D/g, ''));
                          clearAdvErr('amount');
                        }}
                      />
                    </div>
                    {advErrors.amount && <div className="ep-claim-err"><i className="ri-error-warning-line" />{advErrors.amount}</div>}
                  </Col>
                  {/* Recovery Start applies to a self advance only — a company
                      advance has no recovery and no expected-use date. */}
                  {advUsedFor !== 'company' && (
                  <Col md={6}>
                    <div className="ep-claim-label">Recovery Start <span className="ep-claim-req">*</span> <span className="ep-claim-muted">(from next month)</span></div>
                    <MasterDatePicker
                      value={advRecoveryStart}
                      onChange={(v) => { setAdvRecoveryStart(v); clearAdvErr('recovery_start'); }}
                      invalid={!!advErrors.recovery_start}
                      // Earliest is the 1st of the month after the request —
                      // the requested month's payroll has already run (CBC #93).
                      minDate={nextMonthFirst(advRequestedDate)}
                      // …and a ceiling: recovery must begin within a year of the
                      // request, or the calendar happily offers 2040 (CBC #157).
                      maxDate={recoveryLatestStart(advRequestedDate)}
                    />
                    {advErrors.recovery_start && <div className="ep-claim-err"><i className="ri-error-warning-line" />{advErrors.recovery_start}</div>}
                  </Col>
                  )}
                </Row>
                {!advIsCompanyUsed && (
                  /* flex:1 — this is the block that soaks up whatever height the
                     right column has gained, so the two sides finish level and
                     the extra space becomes usable typing room rather than a
                     gap. minHeight keeps it at the old 3-row size when the right
                     side is short (no recovery mode picked yet). */
                  <div className="mb-0 d-flex flex-column" style={{ flex: '1 1 auto', minHeight: 110 }}>
                    <div className="ep-claim-label">Reason / Purpose <span className="ep-claim-req">*</span></div>
                    <textarea
                      className={`ep-claim-input${advErrors.reason ? ' is-invalid' : ''}`}
                      rows={3}
                      maxLength={500}
                      placeholder="Describe why this advance is needed..."
                      value={advReason}
                      onChange={e => { setAdvReason(e.target.value.slice(0, 500)); clearAdvErr('reason'); }}
                      style={{ flex: '1 1 auto', resize: 'vertical' }}
                    />
                    <div style={{ textAlign: 'right', fontSize: 11, color: advReason.length >= 500 ? '#ef4444' : 'var(--vz-secondary-color, #6b7280)', marginTop: 2 }}>{advReason.length}/500</div>
                    {advErrors.reason && <div className="ep-claim-err"><i className="ri-error-warning-line" />{advErrors.reason}</div>}
                  </div>
                )}
              </Col>

              {/* Right column — Supporting Documents (multi-file) + Approval Flow.
                  Replaces the old Payroll Recovery Preview / Advance Intelligence
                  placeholders, which weren't wired to anything actionable. */}
              <Col lg={advIsCompanyUsed ? 7 : 6}>
                {/* Recovery Mode + schedule live on the RIGHT.
                    On the left they shared a ~560px column with everything
                    else, so the three schedule fields and the instalment
                    table were squeezed while the right column sat half empty
                    below the Approval Flow. Reason / Purpose stays on the
                    left — it is narrative, not part of the money schedule. */}
                {/* Recovery Mode only applies to a self advance — a company
                    advance isn't recovered from salary, so it's hidden entirely. */}
                {advUsedFor !== 'company' && (
                <div className="mb-3">
                  <div className="ep-claim-label">Recovery Mode <span className="ep-claim-req">*</span></div>
                  <MasterSelect
                    value={advRecoveryMode}
                    placeholder="Select mode..."
                    options={[
                      { value: 'emi', label: 'EMI' },
                      { value: 'lumpsum', label: 'Single Lump Sum' + (advSingleLumpOk ? '' : ' (over headroom)') },
                      { value: 'bimonthly', label: 'Bi-Monthly' },
                    ]}
                    onChange={(v) => { setAdvRecoveryMode(v); clearAdvErr('recovery_mode'); if (v === 'lumpsum' && !advSingleLumpOk) toast.warning('Over the EMI headroom', `Single lump ₹${advAmountNum.toLocaleString('en-IN')} exceeds the headroom ₹${advEmiCap.toLocaleString('en-IN')} (70% of salary − ongoing EMIs). Choose EMI or Bi-Monthly.`); }}
                    invalid={!!advErrors.recovery_mode}
                  />
                  {advErrors.recovery_mode && <div className="ep-claim-err"><i className="ri-error-warning-line" />{advErrors.recovery_mode}</div>}
                </div>
                )}
                {/* EMI / Bi-Monthly show a recovery schedule: per-cycle amount ↔
                    no. of cycles (bidirectional) + auto end date. Single Lump
                    hides them (recovered in one deduction on the start date). */}
                {(advRecoveryMode === 'emi' || advRecoveryMode === 'bimonthly') && (
                  <Row className="g-3 mb-3">
                    <Col md={5}>
                      {/* Label kept SHORT. The min/max/basis hint used to live
                          here and wrapped to three lines, which pushed this
                          column's input below the other two and broke the row.
                          It now sits under the field, where it can wrap freely. */}
                      <div className="ep-claim-label">{advRecoveryMode === 'bimonthly' ? 'Amount / Cycle' : 'Monthly Amount'} <span className="ep-claim-req">*</span></div>
                      <div className="position-relative">
                        <span className="ep-claim-amount-prefix">₹</span>
                        <input
                          className={`ep-claim-input ep-pl-28${advEmiInvalid ? ' is-invalid' : ''}`}
                          placeholder={advNeedsAmount ? 'Enter the amount first' : '0'}
                          /* Both schedule fields derive from the advance amount —
                             per-cycle is amount ÷ cycles and vice versa. With no
                             amount they were editable but did nothing: typing a
                             figure recalculated against 0 and cleared itself. */
                          readOnly={advNeedsAmount}
                          aria-disabled={advNeedsAmount}
                          style={advLockedStyle}
                          onMouseDown={advNeedsAmount ? (e) => { e.preventDefault(); warnNeedsAmount(); } : undefined}
                          inputMode="numeric"
                          value={advMonthlyEmi}
                          onChange={(e) => setAdvMonthlySync(e.target.value)}
                        />
                      </div>
                      {advEmiInvalid && (
                        <div className="ep-claim-err"><i className="ri-error-warning-line" />{advEmiOverAmount ? `Can’t exceed the advance ₹${advAmountNum.toLocaleString('en-IN')} (equal is fine)` : advEmiUnderMin ? (advAmountNum >= ADV_MIN_EMI ? `Minimum ₹${ADV_MIN_EMI.toLocaleString('en-IN')} per instalment` : `Recover ₹${advAmountNum.toLocaleString('en-IN')} in a single instalment`) : `Max ₹${advEmiCap.toLocaleString('en-IN')} (EMI headroom)`}</div>
                      )}
                      {/* Min / max moved off the label so the three columns line
                          up. Wraps here without disturbing the row. */}
                      {advPerCycleCap > 0 && (
                        <div className="ep-claim-muted" style={{ fontSize: 11, marginTop: 4 }}>
                          min ₹{Math.min(ADV_MIN_EMI, advAmountNum).toLocaleString('en-IN')} · max ₹{advPerCycleCap.toLocaleString('en-IN')}
                          {' '}({advEmiCap > 0 && advEmiCap < advAmountNum ? 'EMI headroom' : 'advance amount'})
                        </div>
                      )}
                    </Col>
                    {/* Narrower than the other two — it holds at most three
                        digits (the cap is 120 instalments), so a third of the
                        row was width it could never use. */}
                    <Col md={3}>
                      <div className="ep-claim-label">No. of {advRecoveryMode === 'bimonthly' ? 'Cycles' : 'Months'} <span className="ep-claim-req">*</span></div>
                      <input
                        className={`ep-claim-input${advErrors.months ? ' is-invalid' : ''}`}
                        placeholder={advNeedsAmount ? '—' : 'e.g. 6'}
                        readOnly={advNeedsAmount}
                        aria-disabled={advNeedsAmount}
                        style={advLockedStyle}
                        onMouseDown={advNeedsAmount ? (e) => { e.preventDefault(); warnNeedsAmount(); } : undefined}
                        inputMode="numeric"
                        maxLength={3}
                        value={advMonths}
                        onChange={e => setAdvMonthsSync(e.target.value.replace(/\D/g, ''))}
                      />
                      {advErrors.months && <div className="ep-claim-err"><i className="ri-error-warning-line" />{advErrors.months}</div>}
                    </Col>
                    <Col md={4}>
                      <div className="ep-claim-label">End Date <span className="ep-claim-muted">(auto)</span></div>
                      <input className="ep-claim-input" value={advTenureExceeds ? '—' : advEndLabel} placeholder="—" readOnly />
                    </Col>
                    {advNeedsAmount && (
                      <Col md={12}>
                        <div className="ep-claim-muted" style={{ fontSize: 11.5 }}>
                          <i className="ri-information-line" /> Enter the advance amount to set the recovery schedule.
                        </div>
                      </Col>
                    )}

                    {/* Recovery schedule, as a table rather than a sentence.
                       Written out as one line ("119 x ₹833 + ₹873 final") it was
                       read as though EVERY instalment were the final one. Count /
                       each / subtotal in columns cannot be misread, and the total
                       row proves the schedule settles the advance exactly. */}
                    {!advEmiInvalid && !advTenureExceeds && advCyclesNum > 0 && advPerCycleNum > 0 && (
                      <Col md={12}>
                        <div className="ep-claim-label" style={{ marginBottom: 6 }}>
                          Recovery Schedule
                        </div>
                        <div style={{
                          border: '1px solid var(--vz-border-color)', borderRadius: 10,
                          overflow: 'hidden', background: 'var(--vz-card-bg, #fff)',
                        }}>
                          <table className="table table-sm mb-0 align-middle" style={{ fontSize: 12.5 }}>
                            <thead>
                              <tr style={{ background: 'var(--vz-secondary-bg)' }}>
                                <th style={{ width: '40%', fontSize: 11, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--vz-secondary-color)', fontWeight: 700, border: 0, padding: '8px 12px' }}>
                                  {advRecoveryMode === 'bimonthly' ? 'Cycles' : 'Instalments'}
                                </th>
                                <th className="text-end" style={{ width: '30%', fontSize: 11, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--vz-secondary-color)', fontWeight: 700, border: 0, padding: '8px 12px' }}>
                                  Amount each
                                </th>
                                <th className="text-end" style={{ width: '30%', fontSize: 11, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--vz-secondary-color)', fontWeight: 700, border: 0, padding: '8px 12px' }}>
                                  Subtotal
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {advUnevenSplit ? (
                                <>
                                  <tr>
                                    <td style={{ padding: '8px 12px' }}>{advCyclesNum - 1} <span className="ep-claim-muted">x</span></td>
                                    <td className="text-end" style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>₹{advPerCycleNum.toLocaleString('en-IN')}</td>
                                    <td className="text-end" style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>₹{(advPerCycleNum * (advCyclesNum - 1)).toLocaleString('en-IN')}</td>
                                  </tr>
                                  <tr>
                                    <td style={{ padding: '8px 12px' }}>1 <span className="ep-claim-muted">(final)</span></td>
                                    <td className="text-end" style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>₹{advLastCycle.toLocaleString('en-IN')}</td>
                                    <td className="text-end" style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>₹{advLastCycle.toLocaleString('en-IN')}</td>
                                  </tr>
                                </>
                              ) : (
                                <tr>
                                  <td style={{ padding: '8px 12px' }}>{advCyclesNum} <span className="ep-claim-muted">x</span></td>
                                  <td className="text-end" style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>₹{advPerCycleNum.toLocaleString('en-IN')}</td>
                                  <td className="text-end" style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>₹{(advPerCycleNum * advCyclesNum).toLocaleString('en-IN')}</td>
                                </tr>
                              )}
                              <tr style={{ background: 'rgba(124,92,252,0.07)' }}>
                                <td style={{ padding: '9px 12px', fontWeight: 800, borderTop: '2px solid var(--vz-border-color)' }}>Total recovered</td>
                                <td style={{ borderTop: '2px solid var(--vz-border-color)' }} />
                                <td className="text-end" style={{ padding: '9px 12px', fontWeight: 800, borderTop: '2px solid var(--vz-border-color)', fontVariantNumeric: 'tabular-nums' }}>
                                  ₹{advAmountNum.toLocaleString('en-IN')}
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </Col>
                    )}
                    {advTenureExceeds && (
                      <Col md={12}>
                        <div className="ep-adv-note ep-adv-note--danger">
                          <i className="ri-error-warning-line" style={{ fontSize: 16, marginTop: 1 }} />
                          <span>This advance <strong>can’t be granted</strong> — at your available EMI headroom <strong>₹{advEmiCap.toLocaleString('en-IN')}</strong> it would take <strong>{advInstalmentsNeeded} instalments</strong> (over the {ADV_MAX_INSTALMENTS} limit). Reduce the amount, or <strong>clear your existing advances</strong> first.</span>
                        </div>
                      </Col>
                    )}
                  </Row>
                )}
                {/* Single Lump = one payroll deduction — needs salary to cover it. */}
                {advUsedFor !== 'company' && advRecoveryMode === 'lumpsum' && (
                  <div className={`ep-adv-note mb-3 ${advSingleLumpOk ? 'ep-adv-note--info' : 'ep-adv-note--warn'}`}>
                    <i className={advSingleLumpOk ? 'ri-information-line' : 'ri-error-warning-line'} style={{ fontSize: 16, marginTop: 1 }} />
                    <span>
                      {advEmiCap > 0 ? <>EMI headroom <strong>₹{advEmiCap.toLocaleString('en-IN')}</strong>{advEmiInfo && advEmiInfo.ongoing_emi > 0 ? <> (70% of ₹{advMonthlySalary.toLocaleString('en-IN')} − ₹{advEmiInfo.ongoing_emi.toLocaleString('en-IN')} ongoing)</> : ''}. </> : null}
                      {advSingleLumpOk
                        ? <>The full <strong>₹{advAmountNum.toLocaleString('en-IN')}</strong> will be deducted in one payroll month{advRecoveryStart ? <> ({new Date(advRecoveryStart).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })})</> : ''}.</>
                        : <>Single lump can’t be used — <strong>₹{advAmountNum.toLocaleString('en-IN')}</strong> exceeds the EMI headroom <strong>₹{advEmiCap.toLocaleString('en-IN')}</strong>. Choose <strong>EMI</strong> or <strong>Bi-Monthly</strong>.</>}
                    </span>
                  </div>
                )}
                {/* Company advances distribute the amount across rows (each with
                    its own proof) instead of a single Supporting Documents box.
                    Shown here on the right, above the Approval Flow. */}
                {advIsCompanyUsed ? (
                  <>
                    <div className="ep-claim-section-head">
                      <span className="ep-claim-dot is-faded" /> Amount Distribution
                      <span className="text-danger ms-1">*</span>
                      <span className="ep-claim-muted ms-1" style={{ fontWeight: 500 }}>(must total ₹{advAmountNum.toLocaleString('en-IN')})</span>
                    </div>
                    {/* Proper table (matches the PI Stage 3 look — violet
                        gradient sticky header, bordered rows, vertical scroll). */}
                    <style>{`
                      /* ~3 rows visible, the rest scroll (header + 3 × ~46px). */
                      .adv-dist-wrap { max-height: 196px; overflow-y: auto; overflow-x: hidden; border: 1px solid #ede9fe; border-radius: 10px; background: #fff; scrollbar-width: thin; scrollbar-color: #cbd5e1 transparent; }
                      .adv-dist-wrap::-webkit-scrollbar { width: 8px; }
                      .adv-dist-wrap::-webkit-scrollbar-track { background: transparent; }
                      .adv-dist-wrap::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 999px; }
                      .adv-dist-wrap::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
                      /* Fixed layout so a long attachment name can't stretch the
                         column — it truncates inside its fixed-width cell (the
                         filename's own container clips it, so no td overflow rule
                         that would clip the Payment dropdown). */
                      .adv-dist-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
                      .adv-dist-table thead th { position: sticky; top: 0; z-index: 1; padding: 9px 10px; text-align: center; font-size: 10px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; color: #fff; background: linear-gradient(180deg,#7c3aed,#6d28d9); white-space: nowrap; }
                      .adv-dist-table tbody td { padding: 6px 8px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
                      .adv-dist-table tbody tr:hover { background: #faf5ff; }
                      .adv-dist-table tbody tr:last-child td { border-bottom: none; }
                      .adv-dist-table .ep-claim-input { width: 100%; }
                      /* Dark mode: the wrap was pinned white under dark inputs. */
                      [data-bs-theme="dark"] .adv-dist-wrap,
                      [data-layout-mode="dark"] .adv-dist-wrap { background: rgba(255,255,255,.03); border-color: rgba(124,92,252,.32); scrollbar-color: rgba(255,255,255,.2) transparent; }
                      [data-bs-theme="dark"] .adv-dist-table tbody td,
                      [data-layout-mode="dark"] .adv-dist-table tbody td { border-bottom-color: rgba(255,255,255,.06); }
                      [data-bs-theme="dark"] .adv-dist-table tbody tr:hover,
                      [data-layout-mode="dark"] .adv-dist-table tbody tr:hover { background: rgba(124,92,252,.08); }
                    `}</style>
                    <div style={{ position: 'relative' }}>
                    {/* When the Amount isn't set yet the rows are disabled; this
                        transparent overlay catches the click and explains why via
                        a toaster (a disabled input can't fire one itself). */}
                    {advRowsDisabled && (
                      <div
                        onClick={advAmountFirstToast}
                        data-tooltip="Enter the advance Amount above first"
                        style={{ position: 'absolute', inset: 0, zIndex: 5, cursor: 'not-allowed' }}
                      />
                    )}
                    <div className="adv-dist-wrap mb-2">
                      <table className="adv-dist-table">
                        <thead>
                          <tr>
                            <th style={{ width: 112 }}>Amount</th>
                            <th style={{ width: 150 }}>Payment</th>
                            <th>Purpose</th>
                            <th style={{ width: 184 }}>Attachment</th>
                            <th style={{ width: 40 }} />
                          </tr>
                        </thead>
                        <tbody>
                          {advItems.map((it, i) => (
                            <tr key={i}>
                              <td>
                                <div className="position-relative">
                                  <span className="ep-claim-amount-prefix">₹</span>
                                  <input
                                    className="ep-claim-input ep-pl-28"
                                    placeholder="0"
                                    inputMode="decimal"
                                    value={it.amount}
                                    disabled={advRowsDisabled}
                                    title={advRowsDisabled ? 'Enter the advance Amount above first' : 'Amount spent on this line item'}
                                    onChange={e => {
                                      let v = e.target.value.replace(/[^\d.]/g, '');
                                      const k = v.indexOf('.');
                                      if (k !== -1) v = v.slice(0, k + 1) + v.slice(k + 1).replace(/\./g, '');
                                      // Rows can't allocate more than the advance amount — clamp this
                                      // row to the remaining budget and tell the user.
                                      const num = Number(v) || 0;
                                      const othersTotal = advItems.reduce((s, r, j) => j === i ? s : s + (Number(String(r.amount).replace(/[^\d.]/g, '')) || 0), 0);
                                      if (advAmountNum > 0 && othersTotal + num > advAmountNum + 0.005) {
                                        const remain = Math.max(0, +(advAmountNum - othersTotal).toFixed(2));
                                        v = String(remain);
                                        toast.warning('Exceeds advance amount', `You can allocate at most ₹${remain.toLocaleString('en-IN')} more — the rows can't total over ₹${advAmountNum.toLocaleString('en-IN')}.`);
                                      }
                                      setAdvItem(i, { amount: v }); clearAdvErr('items');
                                    }}
                                  />
                                </div>
                              </td>
                              <td>
                                <span
                                  style={{ display: 'block' }}
                                  title={advRowsDisabled ? 'Enter the advance Amount above first' : (it.payment ? `Payment: ${it.payment}` : 'Payment method for this line')}
                                >
                                  <MasterSelect
                                    value={it.payment || null}
                                    placeholder="Payment"
                                    disabled={advRowsDisabled}
                                    options={['UPI', 'PhonePe', 'Cheque', 'Bank Transfer'].map(o => ({ value: o, label: o }))}
                                    onChange={(v) => { setAdvItem(i, { payment: v }); clearAdvErr('items'); }}
                                  />
                                </span>
                              </td>
                              <td>
                                <input
                                  className="ep-claim-input"
                                  placeholder="Purpose / reason…"
                                  value={it.purpose}
                                  maxLength={200}
                                  disabled={advRowsDisabled}
                                  title={advRowsDisabled ? 'Enter the advance Amount above first' : (it.purpose || 'Purpose / reason for this amount')}
                                  onChange={e => { setAdvItem(i, { purpose: e.target.value.slice(0, 200) }); clearAdvErr('items'); }}
                                />
                              </td>
                              <td>
                                {it.file ? (
                                  /* Attached — bordered chip with the (truncated)
                                     name + exactly two actions: Download & Replace. */
                                  <div
                                    className="d-flex align-items-center gap-1"
                                    style={{ overflow: 'hidden', border: '1px solid #86efac', background: '#f0fdf4', borderRadius: 8, padding: '3px 6px' }}
                                  >
                                    <button
                                      type="button"
                                      className="adv-file-open"
                                      title={`${it.file.name} — click to open`}
                                      onClick={() => openAdvItemFile(it.file!)}
                                    >
                                      <i className="ri-checkbox-circle-fill flex-shrink-0" style={{ color: '#16a34a' }} />
                                      <span>{it.file.name}</span>
                                    </button>
                                    {/* Grouped and spaced: these two used to sit
                                        4px apart, so a slightly-off click on
                                        Download opened the file picker instead
                                        (CBC #149). */}
                                    <span className="adv-file-actions flex-shrink-0">
                                      <button type="button" className="ep-claim-file-x ep-file-act-dl" title="Download this file" onClick={() => downloadAdvItemFile(it.file!)}>
                                        <i className="ri-download-2-line" />
                                      </button>
                                      <label className="ep-claim-file-x ep-file-act-swap" title="Replace with a different file" style={{ cursor: 'pointer', marginBottom: 0 }}>
                                        <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="d-none" onChange={pickAdvItemFile(i)} />
                                        <i className="ri-refresh-line" />
                                      </label>
                                    </span>
                                  </div>
                                ) : (
                                  <label
                                    className="ep-claim-input d-flex align-items-center gap-1"
                                    title={advRowsDisabled ? 'Enter the advance Amount above first' : 'Attach proof (PDF / JPG / PNG · ≤ 2 MB)'}
                                    style={{ cursor: advRowsDisabled ? 'not-allowed' : 'pointer', overflow: 'hidden', color: '#6b7280', marginBottom: 0, opacity: advRowsDisabled ? 0.6 : 1 }}
                                  >
                                    <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="d-none" disabled={advRowsDisabled} onChange={pickAdvItemFile(i)} />
                                    <i className="ri-attachment-2" style={{ flexShrink: 0 }} />
                                    <span style={{ fontSize: 11 }}>Attach proof</span>
                                  </label>
                                )}
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                {advItems.length > 1 && (
                                  <button type="button" className="ep-claim-file-x" title="Remove row" onClick={() => removeAdvItem(i)}>
                                    <i className="ri-close-line" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    </div>
                    <div className="d-flex justify-content-between align-items-center mb-3">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary"
                        // Look-disabled but still clickable so we can explain WHY
                        // via a toaster instead of a dead button.
                        style={!advCanAddItem ? { opacity: 0.55 } : undefined}
                        onClick={() => {
                          if (advAmountNum <= 0) {
                            toast.warning('Enter the amount first', 'Fill the advance Amount above before distributing it across rows.');
                            return;
                          }
                          if (!advLastItemComplete) {
                            toast.warning('Complete the current row', 'Fill the amount, payment, purpose and attachment in the current row before adding another.');
                            return;
                          }
                          if (advItemsTotal >= advAmountNum - 0.005) {
                            toast.warning('Fully allocated', `The rows already total the advance amount ₹${advAmountNum.toLocaleString('en-IN')} — nothing left to distribute.`);
                            return;
                          }
                          addAdvItem();
                        }}
                      >
                        <i className="ri-add-line" /> Add row
                      </button>
                      <span style={{ fontSize: 12.5 }}>
                        <span className="text-muted me-1">Allocated</span>
                        <span className={advItemsMatch ? 'fw-semibold text-success' : 'fw-semibold text-danger'}>
                          ₹{advItemsTotal.toLocaleString('en-IN')} / ₹{advAmountNum.toLocaleString('en-IN')}
                        </span>
                      </span>
                    </div>
                    {advErrors.items && <div className="ep-claim-err mb-3"><i className="ri-error-warning-line" />{advErrors.items}</div>}
                  </>
                ) : (<>
                <div className="ep-claim-section-head">
                  <span className="ep-claim-dot is-faded" /> Supporting Documents
                  <span className="text-danger ms-1">*</span>
                  {/* Count belongs in the heading once the list scrolls — with
                      only 3 rows on screen there is otherwise no sign that a
                      4th, 5th or 6th file was attached. */}
                  {advFiles.length > 0 && (
                    <span className="ep-claim-muted ms-1" style={{ fontWeight: 500 }}>
                      ({advFiles.length} attached{advFiles.length > 3 ? ' — scroll for the rest' : ''})
                    </span>
                  )}
                </div>
                <label className={`ep-claim-upload mb-2 d-block ep-claim-upload-indigo${advErrors.files ? ' is-invalid' : ''}`}>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.jpg,.jpeg,.png"
                    className="d-none"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files || []);
                      const { accepted, errors } = filterValidUploads(picked, advFiles);
                      if (errors.length) toast.error('Some files were not added', errors.slice(0, 3).join(' · '));
                      if (accepted.length) { setAdvFiles(prev => [...prev, ...accepted]); clearAdvErr('files'); }
                      e.target.value = '';
                    }}
                  />
                  <span className="ep-claim-upload-icon ep-claim-upload-icon-indigo">
                    <i className="ri-attachment-line" />
                  </span>
                  <div className="fw-semibold ep-claim-upload-title-indigo">Attach documents (bank letter, itinerary…)</div>
                  <small className="text-muted ep-fs-115">PDF, JPG, PNG · Multiple files allowed · Max 2 MB per file · 5 MB total per claim</small>
                </label>
                {advErrors.files && (
                  <div className="ep-claim-err mb-2"><i className="ri-error-warning-line" />{advErrors.files}</div>
                )}
                {advFiles.length > 0 && (
                  /* Three rows visible, the rest scroll. Six attachments pushed
                     the Approval Flow and the submit note off the bottom of the
                     modal, so the panel grew with every file added. Capped at
                     ~3 rows (each ≈54px) — the count above says how many there
                     are, so nothing is hidden, just not all at once. */
                  <div
                    className="ep-claim-file-list mb-4"
                    style={advFiles.length > 3
                      ? { maxHeight: 168, overflowY: 'auto', paddingRight: 4 }
                      : undefined}
                  >
                    {advFiles.map((f, i) => (
                      <div key={i} className="ep-claim-file-row">
                        <i className="ri-attachment-2 ep-claim-file-icon" />
                        <div className="ep-claim-file-meta">
                          <div className="ep-claim-file-name">{f.name}</div>
                          <div className="ep-claim-file-size">{(f.size / 1024).toFixed(1)} KB</div>
                        </div>
                        <button
                          type="button"
                          className="ep-claim-file-x"
                          title="View"
                          onClick={() => {
                            try {
                              const url = URL.createObjectURL(f);
                              window.open(url, '_blank', 'noopener,noreferrer');
                              setTimeout(() => URL.revokeObjectURL(url), 60_000);
                            } catch {
                              toast.error('Could not open file', 'Your browser blocked the preview.');
                            }
                          }}
                        >
                          <i className="ri-eye-line" />
                        </button>
                        <button
                          type="button"
                          className="ep-claim-file-x"
                          onClick={() => setAdvFiles(prev => prev.filter((_, j) => j !== i))}
                          title="Remove"
                        >
                          <i className="ri-close-line" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {advFiles.length === 0 && <div className="mb-4" />}
                </>)}

                <div className="ep-claim-section-head">
                  <span className="ep-claim-dot is-faded" /> Approval Flow
                </div>
                <div className="ep-claim-flow mb-3">
                  <div className="ep-claim-flow-step">
                    <span className="ep-claim-flow-icon ep-claim-flow-icon-indigo">
                      <i className="ri-user-line" />
                    </span>
                    <div>
                      <div className="ep-claim-flow-title">You</div>
                      <div className="ep-claim-flow-sub">{employee?.name || employeeId}</div>
                    </div>
                  </div>
                  <i className="ri-arrow-right-line ep-claim-flow-arrow" />
                  <div className="ep-claim-flow-step">
                    <span className="ep-claim-flow-icon ep-claim-flow-icon-emerald">
                      <i className="ri-user-star-line" />
                    </span>
                    <div>
                      <div className="ep-claim-flow-title">Reporting Manager</div>
                      <div className="ep-claim-flow-sub">First-level review</div>
                    </div>
                  </div>
                  <i className="ri-arrow-right-line ep-claim-flow-arrow" />
                  <div className="ep-claim-flow-step">
                    <span className="ep-claim-flow-icon ep-claim-flow-icon-amber">
                      <i className="ri-shield-check-line" />
                    </span>
                    <div>
                      <div className="ep-claim-flow-title">HR / Finance Manager</div>
                      <div className="ep-claim-flow-sub">Final approval</div>
                    </div>
                  </div>
                </div>

                <div className="ep-claim-warn">
                  <i className="ri-error-warning-line" />
                  <div>
                    {advUsedFor === 'company'
                      ? 'This advance is spent on the company’s behalf and is not recovered from your salary. Original record is immutable after approval.'
                      : 'This creates a recoverable liability entry. The advance will be deducted from your salary per the selected schedule. Original record is immutable after approval.'}
                  </div>
                </div>
              </Col>
            </Row>
          )}
        </div>

        {/* Footer — every action is locked while a submit is in flight
            so the user can't close the modal, stage another draft, or
            (most importantly) re-fire the submit before the first one
            returns. */}
        <div className="ep-claim-footer">
          <button type="button" className="ep-claim-cancel" onClick={() => setClaimOpen(false)} disabled={claimSubmitting}>Cancel</button>
          <div className="d-flex gap-2 ms-auto">
            {!reimburseCtx && (
              <button type="button" className="ep-claim-secondary" onClick={handleSaveDraft} disabled={claimSubmitting}>
                <i className="ri-save-line me-1" /> Save Draft
              </button>
            )}
            {claimMode === 'expense' && !reimburseCtx && (
              <button type="button" className="ep-claim-secondary" onClick={saveAndAddAnother} disabled={claimSubmitting}>
                <i className="ri-add-line me-1" /> Save &amp; Add Another
              </button>
            )}
            <button
              type="button"
              className={`ep-claim-submit${claimSubmitting ? ' ep-claim-submit-busy' : ''}`}
              onClick={claimMode === 'expense' ? submitAllDrafts : submitAdvanceRequest}
              disabled={claimSubmitting}
            >
              {claimSubmitting ? (
                <>
                  <span className="spinner-border spinner-border-sm me-1 ep-claim-spinner-sm" role="status" aria-hidden="true" />
                  Submitting…
                </>
              ) : (
                <>
                  <i className={claimMode === 'expense' ? 'ri-send-plane-line me-1' : 'ri-send-plane-fill me-1'} />
                  {claimMode === 'expense'
                    ? (claimDrafts.length > 1 ? `Submit ${claimDrafts.length} Claims` : 'Submit Claim')
                    : 'Submit Advance Request'}
                </>
              )}
            </button>
          </div>
        </div>
        {/* Full "Saving…" loader while the claim submits — blocks the whole
            screen, same as the Revise Salary save. */}
        {claimSubmitting && <FullPageLoader label="Saving…" />}
      </EpModal>
      <EpModal open={pwOpen} onClose={() => { if (!pwSaving) { setPwOpen(false); resetPwForm(); } }} size="sm">
        {/* Header — gradient banner so the dialog reads as a distinct
            "Security" surface, not just a plain card. */}
        <div
          className="d-flex align-items-center justify-content-between px-3 py-3 ep-pw-header"
        >
          <div className="d-flex align-items-center gap-2">
            <span
              className="d-inline-flex align-items-center justify-content-center rounded-3 ep-pw-badge"
            >
              <i className="ri-lock-password-line ep-fs-18" />
            </span>
            <div>
              {/* "Reset" implies a password already exists. When nobody has
                  replaced the onboarding one, this is a first-time SET — and
                  saying so is half of what HR was missing here. */}
              <h6 className="mb-0 fw-bold ep-fs-14">Change Password</h6>
              <small className="text-muted ep-fs-11">Pick a strong, unique password</small>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-light btn-sm rounded-circle d-inline-flex align-items-center justify-content-center ep-pw-close"
            onClick={() => { if (!pwSaving) { setPwOpen(false); resetPwForm(); } }}
            disabled={pwSaving}
            aria-label="Close"
          >
            <i className="ri-close-line" />
          </button>
        </div>
        <div className="px-3 py-3">
          {/* Where this login currently stands. Without it the dialog showed an
              identical empty form whether the employee had been signing in for
              months or had never had a password set at all. */}
          {pwStatusLine && (
            <div className={`d-flex align-items-start gap-2 mb-3 ep-pw-state ep-pw-state-${pwStatusLine.tone}`}>
              <i className={`${pwStatusLine.icon} ep-fs-14 ep-pw-state-icon`} />
              <div className="ep-fs-11">
                <div>{pwStatusLine.text}</div>
                {/* A password can be set and still unused — worth separating,
                    because it changes whether HR should re-send credentials. */}
                {pwStatus?.never_logged_in && (
                  <div className="mt-1 opacity-75">This employee has never logged in.</div>
                )}
              </div>
            </div>
          )}

          {/* Current Password — always required: the dialog is self-service
              only now (#232), so there is no caller who doesn't know it. */}
          <div className="mb-3">
            <label className="emp-label fw-semibold ep-fs-12">Current Password<span className="text-danger">*</span></label>
            <div className="position-relative">
              <input
                type={pwShow.cur ? 'text' : 'password'}
                className={`form-control ep-pw-input${pwErrors.current_password ? ' is-invalid' : ''}`}
                value={pwCurrent}
                onChange={e => { setPwCurrent(e.target.value); if (pwErrors.current_password) setPwErrors(p => ({ ...p, current_password: '' })); }}
                placeholder="Enter your current password"
                /* NOT autoComplete="current-password": that is an instruction to
                   the browser and the password manager to fill this box with the
                   saved credential, which is why the current password appeared
                   in it by itself (#288). "new-password" is the value Chrome
                   honours as "do not autofill"; plain "off" it ignores on
                   password inputs. The field is cleared by the form itself on
                   open, close, cancel and success — nothing here stores it. */
                autoComplete="new-password"
                disabled={pwSaving}
              />
              <button
                type="button"
                className="btn btn-link p-0 position-absolute ep-pw-eye"
                onClick={() => setPwShow(s => ({ ...s, cur: !s.cur }))}
                tabIndex={-1}
                aria-label={pwShow.cur ? 'Hide password' : 'Show password'}
              >
                <i className={pwShow.cur ? 'ri-eye-off-line' : 'ri-eye-line'} />
              </button>
            </div>
            {pwErrors.current_password && <small className="text-danger d-block mt-1 ep-fs-11">{pwErrors.current_password}</small>}
          </div>

          {/* New Password */}
          <div className="mb-3">
            <label className="emp-label fw-semibold ep-fs-12">New Password<span className="text-danger">*</span></label>
            <div className="position-relative">
              <input
                type={pwShow.nw ? 'text' : 'password'}
                className={`form-control ep-pw-input${pwErrors.password ? ' is-invalid' : ''}`}
                value={pwNew}
                onChange={e => { setPwNew(e.target.value); if (pwErrors.password) setPwErrors(p => ({ ...p, password: '' })); }}
                placeholder="Minimum 8 characters"
                autoComplete="new-password"
                disabled={pwSaving}
              />
              <button
                type="button"
                className="btn btn-link p-0 position-absolute ep-pw-eye"
                onClick={() => setPwShow(s => ({ ...s, nw: !s.nw }))}
                tabIndex={-1}
                aria-label={pwShow.nw ? 'Hide password' : 'Show password'}
              >
                <i className={pwShow.nw ? 'ri-eye-off-line' : 'ri-eye-line'} />
              </button>
            </div>
            {pwErrors.password && <small className="text-danger d-block mt-1 ep-fs-11">{pwErrors.password}</small>}
            {/* Strength meter + rule checklist. The bar + label only show
                once the user starts typing (no point grading an empty
                field), but the checklist below stays visible upfront so
                users see exactly what a "strong" password needs — same
                pattern as the Reset Password / Forgot Password flows. */}
            <div className="mt-2">
              {pwNew && (
                <div className="d-flex align-items-center gap-2 mb-1">
                  <div className="ep-pw-strength-track">
                    <div
                      className="ep-pw-strength-fill"
                      style={{
                        ['--ep-pw-fill' as any]: `${(pwStrength.level / 5) * 100}%`,
                        ['--ep-pw-bar' as any]: pwStrength.barColor,
                      }}
                    />
                  </div>
                  <span className={`fw-bold ep-pw-strength-label ${pwStrength.barTextClass}`}>
                    {pwStrength.text}
                  </span>
                </div>
              )}
              <ul className="list-unstyled mb-0 mt-1 ep-fs-11">
                {PW_RULES.map(rule => {
                  const passed = !!pwNew && !validatePwRules(pwNew).includes(rule);
                  return (
                    <li key={rule} className={`d-inline-flex align-items-center gap-1 me-3 ${passed ? 'text-success fw-semibold' : 'text-muted'}`}>
                      <i className={`${passed ? 'ri-checkbox-circle-fill' : 'ri-checkbox-blank-circle-line'} ep-fs-12`} />
                      {rule}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          {/* Confirm New Password */}
          <div className="mb-2">
            <label className="emp-label fw-semibold ep-fs-12">Confirm New Password<span className="text-danger">*</span></label>
            <div className="position-relative">
              <input
                type={pwShow.cf ? 'text' : 'password'}
                className={`form-control ep-pw-input${pwErrors.password_confirmation ? ' is-invalid' : ''}`}
                value={pwConfirm}
                onChange={e => { setPwConfirm(e.target.value); if (pwErrors.password_confirmation) setPwErrors(p => ({ ...p, password_confirmation: '' })); }}
                placeholder="Re-enter the new password"
                autoComplete="new-password"
                disabled={pwSaving}
                onKeyDown={e => { if (e.key === 'Enter' && !pwSaving) handleChangePassword(); }}
              />
              <button
                type="button"
                className="btn btn-link p-0 position-absolute ep-pw-eye"
                onClick={() => setPwShow(s => ({ ...s, cf: !s.cf }))}
                tabIndex={-1}
                aria-label={pwShow.cf ? 'Hide password' : 'Show password'}
              >
                <i className={pwShow.cf ? 'ri-eye-off-line' : 'ri-eye-line'} />
              </button>
            </div>
            {pwErrors.password_confirmation && <small className="text-danger d-block mt-1 ep-fs-11">{pwErrors.password_confirmation}</small>}
            {/* Live match indicator — keeps users from racing each other to
                Submit before realising they typo'd the confirmation. */}
            {pwConfirm && (
              <div className="mt-2 d-inline-flex align-items-center gap-1 ep-fs-11">
                {pwNew === pwConfirm ? (
                  <span className="text-success d-inline-flex align-items-center gap-1 fw-semibold">
                    <i className="ri-checkbox-circle-fill ep-fs-12" /> Passwords match
                  </span>
                ) : (
                  <span className="text-danger d-inline-flex align-items-center gap-1 fw-semibold">
                    <i className="ri-close-circle-fill ep-fs-12" /> Passwords do not match
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        <div
          className="d-flex justify-content-end gap-2 px-3 py-3 ep-pw-footer"
        >
          <button
            type="button"
            className="btn fw-semibold rounded-pill ep-pw-cancel"
            onClick={() => { setPwOpen(false); resetPwForm(); }}
            disabled={pwSaving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn d-inline-flex align-items-center justify-content-center gap-2 fw-semibold rounded-pill ep-pw-submit"
            onClick={handleChangePassword}
            disabled={pwSaving}
          >
            {pwSaving ? (
              <>
                <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                Updating…
              </>
            ) : (
              <>
                <i className="ri-shield-check-line ep-fs-14" />
                Update Password
              </>
            )}
          </button>
        </div>
      </EpModal>

      {/* WhatsApp/Instagram-style square crop dialog for the profile photo. */}
      <ImageCropperModal
        open={cropOpen}
        src={cropSrc}
        aspect={1}
        cropShape="round"
        outputSize={512}
        title="Adjust profile photo"
        onCancel={() => { setCropOpen(false); setCropSrc(null); }}
        onConfirm={handleCropConfirm}
      />

      {/* Real salary structure editor — replaces the old mock "Revise Salary"
          flow. Saving creates a new version and propagates to payroll. */}
      <SalaryStructureModal
        open={salaryModalOpen}
        employee={salaryEmpLite}
        onClose={() => setSalaryModalOpen(false)}
        onSaved={() => {
          reloadSalaryStruct();
          // A revision also writes CTC / PF / ESI to the employee, so re-read it too.
          if (empDetail?.id) api.get(`/employees/${empDetail.id}`)
            .then(r => setEmpDetail(r.data?.employee || r.data || null)).catch(() => {});
        }}
      />
      {isOwnProfile && (isManager || ['branch_user', 'client_admin', 'super_admin'].includes(String(authUser?.user_type || ''))) && (
        <>
          <RaiseHiringRequestModal
            isOpen={raiseHiringOpen}
            editing={hiringEditing}
            onClose={() => { setRaiseHiringOpen(false); setHiringEditing(null); }}
            onSubmit={(savedRow, asDraft) => {
              // Bump the refresh key so the inline KPI strip + table
              // re-pull /hiring-requests on the next render.
              setHiringRefreshKey(k => k + 1);
              setRaiseHiringOpen(false);
              setHiringEditing(null);
              // Explicit confirmation so a Draft save reads as a draft (and
              // not as a submission to HR).
              if (asDraft) {
                toast.success('Saved as draft', `${savedRow?.code || 'Hiring request'} saved — edit and submit it to HR when ready.`);
              } else {
                toast.success('Submitted to HR', `${savedRow?.code || 'Hiring request'} sent to HR for review.`);
              }
            }}
          />
          <HiringRequestsListModal
            isOpen={listHiringOpen}
            onClose={() => setListHiringOpen(false)}
            onRaiseNew={() => { setListHiringOpen(false); setRaiseHiringOpen(true); }}
            onCreateRecruitment={() => { /* recruitment creation is HR-side; managers don't trigger this from the profile */ }}
            refreshKey={hiringRefreshKey}
          />
          {/* Read-only view of a single hiring request (eye action in the tab). */}
          <ViewHiringRequestModal
            request={hiringViewing ? apiToHiringRequestRow(hiringViewing) : null}
            onClose={() => setHiringViewing(null)}
            recruitmentCreated={!!hiringViewing?._hasRecruitment}
          />
        </>
      )}
      {signedPreview && (
        <div className="ep-signed-overlay"
          onClick={() => setSignedPreview(null)}>
          <div className="ep-signed-dialog"
            onClick={(e) => e.stopPropagation()}>
            <div className="ep-signed-head">
              <div className="d-flex align-items-center justify-content-between">
                <div className="min-w-0">
                  <strong className="ep-fs-15"><i className="ri-file-shield-2-line me-2" />{signedPreview.template?.name || 'Signed Document'}</strong>
                  <div className="ep-signed-head-sub">
                    {signedPreview.code ? `${signedPreview.code} · ` : ''}Status: <strong>{signedPreview.status}</strong>
                  </div>
                </div>
                <button type="button" onClick={() => setSignedPreview(null)} aria-label="Close"
                  className="ep-signed-head-x">
                  <i className="ri-close-line" />
                </button>
              </div>
            </div>
            <div className="ep-signed-body">
              <HeaderFooterPanel
                header={{ ...DEFAULT_HEADER, ...(signedPreview.header_config || {}) } as HeaderConfig}
                setHeader={() => {}}
                footer={{ ...DEFAULT_FOOTER, ...(signedPreview.footer_config || {}) } as FooterConfig}
                setFooter={() => {}}
                readOnly
              >
                <div className="tpl-readonly-preview ep-signed-preview-content"
                  dangerouslySetInnerHTML={{ __html: signedPreview.content_html || '<p>(empty)</p>' }}
                />
              </HeaderFooterPanel>
            </div>
            <div className="ep-signed-footer">
              <button type="button" onClick={() => setSignedPreview(null)}
                className="ep-signed-close-btn">
                Close
              </button>
              <button type="button" onClick={() => downloadSignedPdf(signedPreview.id, signedPreview.code)}
                className="ep-signed-download-btn" disabled={downloadingDocId === signedPreview.id}>
                {downloadingDocId === signedPreview.id
                  ? (<><span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true" />Downloading…</>)
                  : (<><i className="ri-file-pdf-2-line me-1" />Download PDF</>)}
              </button>
            </div>
          </div>
        </div>
      )}
    </EmployeeProfileProvider>
  );
}