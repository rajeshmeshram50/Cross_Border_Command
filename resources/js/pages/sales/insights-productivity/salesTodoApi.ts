import api from '../../../api';

/**
 * Thin REST helpers for Sales Matrix → Productivity Tracker
 * (/sales/reminders + /sales/meetings). Mirrors the shape used by
 * leavePlansApi.ts so the page code reads like local CRUD.
 *
 * Backend stores dates as YYYY-MM-DD; this helper converts to the SPA's
 * canonical dd/mm/yyyy display format and back. Times stay HH:mm.
 */

export type ReminderStatus = 'In Progress' | 'Done';
export type MeetingType    = 'virtual' | 'physical';
export type MeetingStatus  = 'In Progress' | 'Done' | 'Postponed' | 'Cancelled';

/* Shapes returned by the API — fields mirror the Eloquent column names
 * (snake_case) and are normalised to display-friendly shapes by the
 * caller. */
export interface ApiReminder {
  id: number;
  client_id: number | null;
  branch_id: number | null;
  created_by_user_id: number;
  employee_id: number | null;
  opp_id: string | null;
  opp_date: string | null;             // YYYY-MM-DD
  subject: string;
  set_date: string;                    // YYYY-MM-DD
  tat: string;
  remark: string | null;
  attachment_path: string | null;
  attachment_original_name: string | null;
  attachment_url: string | null;
  status: ReminderStatus;
  created_at: string;
  updated_at: string;
  creator?: { id: number; name: string; email: string };
}

export interface ApiMeeting {
  id: number;
  client_id: number | null;
  branch_id: number | null;
  created_by_user_id: number;
  employee_id: number | null;
  code: string;                        // VM-001 / PM-001 (older rows: M-001 / P-001)
  opp_id: string | null;
  opp_date?: string | null;            // YYYY-MM-DD
  /** The customer / company. Without an opportunity it holds the person's name. */
  customer: string;
  /** The person met; null on rows saved before the field existed (customer holds the name then). */
  person_name?: string | null;
  email: string | null;
  contact: string | null;
  platform: string | null;
  date: string;                        // YYYY-MM-DD
  start_time: string | null;           // HH:mm:ss
  end_time: string | null;             // HH:mm:ss
  link: string | null;
  venue: string | null;
  agenda: string | null;
  status: MeetingStatus;
  type: MeetingType;
  /** Done: the optional outcome and when it was marked. */
  outcome?: string | null;
  done_at?: string | null;
  /** Postponed: how many times, and every reschedule (oldest first). */
  postponed_count?: number | null;
  history?: ApiMeetingPostpone[] | null;
  /** Cancelled: the reason, remarks, when and by whom (a name). */
  cancel_reason?: string | null;
  cancel_note?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  created_at: string;
  updated_at: string;
  creator?: { id: number; name: string; email: string };
}

export interface ApiMeetingPostpone {
  from_date: string; from_start: string; from_end: string;
  to_date: string; to_start: string; to_end: string;
  reason: string; note: string | null; at: string; by: string;
}

/** Extra fields PATCH /status takes: outcome (Done), reason + note (Cancelled, Postponed), the new slot (Postponed). */
export interface MeetingStatusExtra {
  outcome?: string;
  reason?: string;
  note?: string;
  new_date?: string;         // YYYY-MM-DD
  new_start_time?: string;   // HH:mm
  new_end_time?: string;     // HH:mm
}

/* ── REMINDERS ─────────────────────────────────────────────────────── */

export interface ReminderPayload {
  opp_id?: string;
  opp_date?: string | null;            // YYYY-MM-DD
  subject: string;
  set_date: string;                    // YYYY-MM-DD
  tat?: string;
  remark?: string;
  status?: ReminderStatus;
  attachment?: File | null;
}

export const remindersApi = {
  async list(params?: { scope?: 'mine' | 'all'; status?: ReminderStatus; search?: string }): Promise<ApiReminder[]> {
    const r = await api.get('/sales/reminders', { params });
    return (Array.isArray(r.data) ? r.data : r.data?.data) ?? [];
  },

  async create(payload: ReminderPayload): Promise<ApiReminder> {
    const r = await api.post('/sales/reminders', buildReminderForm(payload), {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return r.data;
  },

  async update(id: number, payload: ReminderPayload): Promise<ApiReminder> {
    // Laravel can't parse multipart bodies on PUT, so we route through
    // POST with `_method=PUT`. The backend's update endpoint is wired to
    // accept POST at /sales/reminders/{id} for exactly this reason.
    const fd = buildReminderForm(payload);
    fd.append('_method', 'PUT');
    const r = await api.post(`/sales/reminders/${id}`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return r.data;
  },

  async setStatus(id: number, status: ReminderStatus): Promise<ApiReminder> {
    const r = await api.patch(`/sales/reminders/${id}/status`, { status });
    return r.data;
  },

  async destroy(id: number): Promise<void> {
    await api.delete(`/sales/reminders/${id}`);
  },
};

function buildReminderForm(p: ReminderPayload): FormData {
  const fd = new FormData();
  if (p.opp_id !== undefined)   fd.append('opp_id', p.opp_id);
  if (p.opp_date !== undefined && p.opp_date !== null) fd.append('opp_date', p.opp_date);
  fd.append('subject',  p.subject);
  fd.append('set_date', p.set_date);
  if (p.tat)               fd.append('tat', p.tat);
  if (p.remark !== undefined) fd.append('remark', p.remark);
  if (p.status)            fd.append('status', p.status);
  if (p.attachment instanceof File) fd.append('attachment', p.attachment);
  return fd;
}

/* ── MEETINGS ──────────────────────────────────────────────────────── */

export interface MeetingPayload {
  type: MeetingType;
  opp_id?: string;
  opp_date?: string;                   // YYYY-MM-DD
  customer: string;
  person_name?: string;
  email?: string;
  contact?: string;
  platform?: string;
  date: string;                        // YYYY-MM-DD
  start_time?: string;                 // HH:mm
  end_time?: string;                   // HH:mm
  link?: string;
  venue?: string;
  agenda?: string;
  status?: MeetingStatus;
}

/** GET /sales/meetings/options: the dropdown lists, the same ones the API validates against. */
export interface MeetingOptions {
  platforms: string[];        // virtual meetings
  meeting_types: string[];    // physical meetings (saved in platform)
  cancel_reasons: string[];
  postpone_reasons: string[];
}

export const meetingsApi = {
  /** One page: { data, count, total }. Default 10 per page, max 200. */
  async page(params: { scope?: 'mine' | 'all'; type?: MeetingType; status?: MeetingStatus; search?: string; date_from?: string; date_to?: string; page?: number; per_page?: number }): Promise<{ data: ApiMeeting[]; total: number }> {
    const r = await api.get('/sales/meetings', { params });
    const data: ApiMeeting[] = (Array.isArray(r.data) ? r.data : r.data?.data) ?? [];
    return { data, total: Number(r.data?.total ?? data.length) };
  },

  /** Every meeting in scope: pages of 200 (the API maximum), the rest fetched together after the first. */
  async list(params?: { scope?: 'mine' | 'all'; type?: MeetingType; status?: MeetingStatus; search?: string }): Promise<ApiMeeting[]> {
    const per_page = 200;
    const first = await meetingsApi.page({ ...params, page: 1, per_page });
    const pages = Math.ceil(first.total / per_page);
    if (pages <= 1) return first.data;
    const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => meetingsApi.page({ ...params, page: i + 2, per_page })));
    // A row added or removed between page requests can repeat across pages; keep one per id.
    const seen = new Set<number>();
    return [first, ...rest].flatMap(p => p.data).filter(m => !seen.has(m.id) && !!seen.add(m.id));
  },

  async options(): Promise<MeetingOptions> {
    const r = await api.get('/sales/meetings/options');
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
    return { platforms: list(r.data?.platforms), meeting_types: list(r.data?.meeting_types), cancel_reasons: list(r.data?.cancel_reasons), postpone_reasons: list(r.data?.postpone_reasons) };
  },

  async nextCode(type: MeetingType): Promise<string> {
    const r = await api.get('/sales/meetings/next-code', { params: { type } });
    return r.data?.code ?? (type === 'physical' ? 'P-001' : 'M-001');
  },

  async create(payload: MeetingPayload): Promise<ApiMeeting> {
    const r = await api.post('/sales/meetings', payload);
    return r.data;
  },

  async update(id: number, payload: MeetingPayload): Promise<ApiMeeting> {
    const r = await api.put(`/sales/meetings/${id}`, payload);
    return r.data;
  },

  async setStatus(id: number, status: MeetingStatus, extra: MeetingStatusExtra = {}): Promise<ApiMeeting> {
    const r = await api.patch(`/sales/meetings/${id}/status`, { status, ...extra });
    return r.data;
  },

  async destroy(id: number): Promise<void> {
    await api.delete(`/sales/meetings/${id}`);
  },
};

/* ── Date format helpers — bridge backend YYYY-MM-DD ↔ display dd/mm/yyyy. */
export const isoToDisplay = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
};

export const displayToIso = (display: string | null | undefined): string => {
  if (!display) return '';
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(display);
  if (!m) return display;
  return `${m[3]}-${m[2]}-${m[1]}`;
};

export const hmsToHm = (t: string | null | undefined): string => {
  if (!t) return '';
  return t.length >= 5 ? t.slice(0, 5) : t;
};
