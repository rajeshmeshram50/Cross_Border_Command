/**
 * Sales Meeting Planner: the page's meeting shape, the option lists, the status rules and the
 * field checks. The checks mirror SalesTodoController::validateMeetingPayload so an error shows
 * beside the field before the request is sent.
 *
 * The API keeps its own status words ("In Progress", "Done"); the planner shows the prototype's
 * (Pending, Completed). The physical meeting type is stored in `platform`.
 */
import type { ApiMeeting, MeetingPayload, MeetingStatus as ApiStatus } from '../salesTodoApi';

export type MeetingMode = 'virtual' | 'physical';
export type MeetingStatus = 'Pending' | 'Completed' | 'Postponed' | 'Cancelled';
export type StatusFilter = 'all' | MeetingStatus;

export type Meeting = {
  id: number;
  code: string;
  mode: MeetingMode;
  oppId: string;
  /** YYYY-MM-DD, or empty. */
  oppDate: string;
  /** The customer / company; empty when it is only the person (no opportunity). */
  customerName: string;
  personName: string;
  email: string;
  phone: string;
  /** Virtual: the platform. Physical: the meeting type / format. */
  platform: string;
  link: string;
  venue: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm (24h) */
  start: string;
  end: string;
  agenda: string;
  status: MeetingStatus;
  createdAt: string;
  createdBy: string;
  /** Outcome, cancel details and postpone history, as the server stores them. */
  notes: MeetingNotes;
};

const FROM_API: Record<ApiStatus, MeetingStatus> = {
  'In Progress': 'Pending', Done: 'Completed', Postponed: 'Postponed', Cancelled: 'Cancelled',
};
export const TO_API: Record<MeetingStatus, ApiStatus> = {
  Pending: 'In Progress', Completed: 'Done', Postponed: 'Postponed', Cancelled: 'Cancelled',
};

export const toMeeting = (m: ApiMeeting): Meeting => ({
  id: m.id,
  code: displayCode(m.code),
  mode: m.type === 'physical' ? 'physical' : 'virtual',
  oppId: m.opp_id ?? '',
  oppDate: (m.opp_date ?? '').slice(0, 10),
  customerName: m.person_name && m.customer !== m.person_name ? m.customer : '',
  personName: m.person_name || m.customer || '',
  email: m.email ?? '',
  phone: m.contact ?? '',
  platform: m.platform ?? '',
  link: m.link ?? '',
  venue: m.venue ?? '',
  date: (m.date ?? '').slice(0, 10),
  start: (m.start_time ?? '').slice(0, 5),
  end: (m.end_time ?? '').slice(0, 5),
  agenda: m.agenda ?? '',
  status: FROM_API[m.status] ?? 'Pending',
  createdAt: m.created_at,
  createdBy: m.creator?.name ?? '',
  notes: {
    postponed: (m.history ?? []).map(h => ({
      from: h.from_date, fromStart: (h.from_start ?? '').slice(0, 5), fromEnd: (h.from_end ?? '').slice(0, 5),
      to: h.to_date, toStart: (h.to_start ?? '').slice(0, 5), toEnd: (h.to_end ?? '').slice(0, 5),
      reason: h.reason ?? '', note: h.note ?? '', by: h.by ?? '', at: h.at ?? '',
    })),
    outcome: m.outcome ?? '', doneAt: m.done_at ?? '',
    cancelReason: m.cancel_reason ?? '', cancelNote: m.cancel_note ?? '',
    cancelAt: m.cancelled_at ?? '', cancelBy: m.cancelled_by ?? '',
  },
});

/** The full PUT body for a meeting, with `over` applied (an edit sends every field). */
export const toPayload = (m: Meeting, over: Partial<Meeting> = {}): MeetingPayload => {
  const x = { ...m, ...over };
  const virt = x.mode === 'virtual';
  return {
    type: x.mode,
    opp_id: x.oppId || undefined,
    opp_date: x.oppDate || undefined,
    // The API requires customer; without an opportunity there is no company, so it carries the person.
    customer: x.customerName || x.personName,
    person_name: x.personName,
    email: x.email,
    contact: x.phone,
    platform: x.platform,
    date: x.date,
    start_time: x.start,
    end_time: x.end,
    link: virt ? x.link : undefined,
    venue: virt ? undefined : x.venue,
    agenda: x.agenda,
    status: TO_API[x.status],
  };
};

/* Platforms, meeting types and reasons come from the API (GET /sales/meetings/options): see useMeetingOptions in MeetingBits. */

/** Meeting window and step of the time pickers. */
export const DAY_START = '07:00';
export const DAY_END = '21:00';
export const TIME_STEP = 15;

export const AGENDA_MAX = 1000;
export const OUTCOME_MAX = 1000;
export const REMARKS_MAX = 500;

export const STATUS_TONE: Record<MeetingStatus, 'amber' | 'green' | 'cyan' | 'red'> = {
  Pending: 'amber', Completed: 'green', Postponed: 'cyan', Cancelled: 'red',
};
/** Short class key per status (calendar pills, chips, popups). */
export const STATUS_KEY: Record<MeetingStatus, 'pend' | 'done' | 'post' | 'can'> = {
  Pending: 'pend', Completed: 'done', Postponed: 'post', Cancelled: 'can',
};

/* ── Dates and times ── */
const p2 = (n: number) => String(n).padStart(2, '0');
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const isoOf = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const todayIso = () => isoOf(new Date());
export const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return isoOf(d); };

/** YYYY-MM-DD (or a full timestamp) → dd/mm/yyyy. */
export const dmy = (v: string | null | undefined) => {
  if (!v) return '';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v);
  return Number.isNaN(d.getTime()) ? '' : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
};

export const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export const fromMin = (n: number) => `${p2(Math.floor(n / 60))}:${p2(n % 60)}`;
/** HH:mm → 09:30 AM */
export const hm12 = (hhmm: string) => {
  if (!hhmm) return '';
  const n = toMin(hhmm), h = Math.floor(n / 60);
  return `${p2(h % 12 || 12)}:${p2(n % 60)} ${h < 12 ? 'AM' : 'PM'}`;
};
export const slot = (m: Pick<Meeting, 'start' | 'end'>) => `${hm12(m.start)} – ${hm12(m.end)}`;
/** Now, rounded up to the next time step, as HH:mm. */
export const nextStepNow = () => {
  const d = new Date(), n = d.getHours() * 60 + d.getMinutes();
  return fromMin(Math.min(24 * 60 - TIME_STEP, Math.ceil((n + 1) / TIME_STEP) * TIME_STEP));
};
const at = (date: string, hhmm: string) => new Date(`${date}T00:00:00`).getTime() + toMin(hhmm || '00:00') * 60000;

export const isFinal = (m: Pick<Meeting, 'status'>) => m.status === 'Completed' || m.status === 'Cancelled';
/** Pending or postponed, and its end time has passed. */
export const isOverdue = (m: Meeting, now = Date.now()) => !isFinal(m) && !!m.date && at(m.date, m.end || m.start) < now;
export const startsAt = (m: Meeting) => at(m.date, m.start);

export const initials = (name: string) =>
  name.replace(/^(Dr|Mr|Ms|Mrs)\.?\s+/i, '').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';

/* ── Field checks (same rules as the API) ── */
const SAFE = /^[A-Za-z0-9 ,.'\-&()/:]+$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const URL_RE = /^https?:\/\/\S+\.\S+/;

/** Plain-text field: letters, digits and , . ' - & ( ) / : only. */
export const textError = (v: string, label: string, min: number, max: number, required = true) => {
  const t = v.trim();
  if (!t) return required ? `${label} is required` : '';
  if (!SAFE.test(t)) return `Special characters are not allowed in ${label}`;
  if (!/[A-Za-z]/.test(t)) return `${label} must contain letters`;
  if (t.length < min) return `${label} must be at least ${min} characters`;
  if (t.length > max) return `${label} cannot exceed ${max} characters`;
  return '';
};

export const phoneError = (v: string) => {
  const t = v.trim();
  if (!t) return 'Contact number is required';
  if (!/^\+?[\d\s-]{10,20}$/.test(t)) return 'Enter a valid contact number';
  const digits = t.replace(/\D/g, '').length;
  if (digits < 10) return 'Contact number must be at least 10 digits';
  if (digits > 15) return 'Contact number cannot exceed 15 digits';
  return '';
};

/** The first message per field from a Laravel 422, keyed by API field name. */
export const apiErrors = (e: unknown): Record<string, string> => {
  const errs = (e as { response?: { data?: { errors?: Record<string, string[] | string> } } })?.response?.data?.errors;
  if (!errs) return {};
  return Object.fromEntries(Object.entries(errs).map(([k, v]) => [k, Array.isArray(v) ? v[0] : String(v)]));
};
export const apiMessage = (e: unknown, fallback: string) => {
  const d = (e as { response?: { data?: { message?: string } } })?.response?.data;
  const first = Object.values(apiErrors(e))[0];
  return first || d?.message || fallback;
};

/* ── Status details (from sales_meetings: outcome, cancel_*, history) ── */
export type PostponeEntry = { from: string; fromStart: string; fromEnd: string; to: string; toStart: string; toEnd: string; reason: string; note: string; by: string; at: string };
export type MeetingNotes = {
  postponed?: PostponeEntry[];
  outcome?: string; doneAt?: string;
  cancelReason?: string; cancelNote?: string; cancelAt?: string; cancelBy?: string;
};

/** The server now issues VM-001 / PM-001; rows saved before that still hold M-001 / P-001, shown the new way. */
export function displayCode(code: string): string {
  return code.replace(/^M-/, 'VM-').replace(/^P-/, 'PM-');
}
