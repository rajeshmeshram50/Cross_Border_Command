import api, { activeBranchParam } from '../../../api';
import type { AuthUser } from '../../../types';

/**
 * REST helpers for /sales/meetings (Sales Meeting Planner and the lead's Meetings dialogs).
 * Dates go over the wire as YYYY-MM-DD and times as HH:mm.
 */

/** Permission module for meetings: the menu, the route guard and the API (SalesTodoController) use the same slug. */
export const MEETING_MODULE = 'sales.productivity_tracker';

/* Admins pass every meeting check without permission rows (ClmMasterAccess::accessDenial). */
const MEETING_ADMINS = ['super_admin', 'client_admin', 'client_user'];

/**
 * What the user may do with meetings, as the API decides it:
 * - admins: everything, on any meeting in their scope;
 * - branch users and employees: what their Productivity Tracker grant allows, on the meetings they created, the
 *   meetings of anyone reporting to them (HOD, team lead, executive, any level down), and, for a branch user, every
 *   meeting of their branch. The API decides this per meeting and sends it as can_manage (403 for any other).
 * denyEdit / denyDelete give the reason a meeting can't be changed, or '' when it can.
 */
export function meetingAccess(user: AuthUser | null | undefined) {
  const admin = !!user && MEETING_ADMINS.includes(user.user_type);
  const p = user?.permissions?.[MEETING_MODULE];
  const can = (k: 'can_view' | 'can_add' | 'can_edit' | 'can_delete') => admin || !!p?.[k];
  /* The server's can_manage when the row has it; otherwise (an older response) only the creator and admins. */
  const notOwner = (ownerId: number, canManage?: boolean) => (canManage !== undefined ? !canManage : !admin && ownerId !== user?.id);
  const OWN_ONLY = 'You can change only your own meetings and those of people who report to you';
  return {
    canView: can('can_view'),
    canAdd: can('can_add'),
    denyEdit: (ownerId: number, canManage?: boolean) =>
      !can('can_edit') ? 'You do not have permission to change meetings' : notOwner(ownerId, canManage) ? OWN_ONLY : '',
    denyDelete: (ownerId: number, canManage?: boolean) =>
      !can('can_delete') ? 'You do not have permission to delete meetings' : notOwner(ownerId, canManage) ? OWN_ONLY : '',
  };
}

export type MeetingType   = 'virtual' | 'physical';
export type MeetingStatus = 'In Progress' | 'Done' | 'Postponed' | 'Cancelled';

/* Shape returned by the API: the sales_meetings columns (snake_case). */
export interface ApiMeeting {
  id: number;
  client_id: number | null;
  branch_id: number | null;
  created_by_user_id: number;
  /** The signed-in user may change this meeting: creator, someone above the creator in the reporting chain, the branch user of its branch, or an admin. */
  can_manage?: boolean;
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
  /** Cancelled: the reason, remarks, when, and who (a user id; older rows hold a name in cancelled_by instead). */
  cancel_reason?: string | null;
  cancel_note?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancelled_by_user_id?: number | null;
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

/** POST / PUT body. Status is not part of it: status changes go through PATCH /status. */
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
}

/** GET /sales/meetings/options: the dropdown lists, the same ones the API validates against. */
export interface MeetingOptions {
  platforms: string[];        // virtual meetings
  meeting_types: string[];    // physical meetings (saved in platform)
  cancel_reasons: string[];
  postpone_reasons: string[];
}

/** Per type, the total and the count per status, for the whole scope (no status / search filter). */
export type MeetingCounts = Record<MeetingType, { total: number } & Record<MeetingStatus, number>>;

export interface MeetingQuery {
  scope?: 'mine' | 'all';
  type?: MeetingType;
  status?: MeetingStatus;
  opp_id?: string;
  search?: string;
  date_from?: string;                  // YYYY-MM-DD
  date_to?: string;                    // YYYY-MM-DD
  sort?: 'date';                       // default: newest added first; 'date': latest meeting date first
}

const STATUSES: MeetingStatus[] = ['In Progress', 'Done', 'Postponed', 'Cancelled'];

/** Success bodies are { status: true, data }; the list adds count and total. Errors are { status: false, message } or a Laravel 422. */
type Ok<T> = { status: true; data: T };

export const meetingsApi = {
  /** One page (default 10 per page, max 200) and the total that matches. */
  async page(params: MeetingQuery & { page?: number; per_page?: number }): Promise<{ data: ApiMeeting[]; total: number }> {
    const r = await api.get('/sales/meetings', { params });
    const data: ApiMeeting[] = r.data?.data ?? [];
    return { data, total: Number(r.data?.total ?? data.length) };
  },

  /** The tab and status counts: one row per type and status (per_page=1), only the totals are read. 8 small requests in parallel. */
  async counts(scope: MeetingQuery['scope']): Promise<MeetingCounts> {
    const types: MeetingType[] = ['virtual', 'physical'];
    const totals = await Promise.all(types.flatMap(type => STATUSES.map(status =>
      meetingsApi.page({ scope, type, status, per_page: 1 }).then(r => r.total))));
    const out = {} as MeetingCounts;
    types.forEach((type, t) => {
      const per = Object.fromEntries(STATUSES.map((st, i) => [st, totals[t * STATUSES.length + i]])) as Record<MeetingStatus, number>;
      out[type] = { ...per, total: STATUSES.reduce((n, st) => n + per[st], 0) };
    });
    return out;
  },

  /** The (up to) `n` earliest matching meetings. The list runs latest date first, so they sit on its last pages:
   *  one request when everything fits in `n`, otherwise the last two pages. Returned earliest first. */
  async soonest(params: MeetingQuery, n = 50): Promise<ApiMeeting[]> {
    const first = await meetingsApi.page({ ...params, sort: 'date', page: 1, per_page: n });
    let rows = first.data;
    if (first.total > n) {
      const last = Math.ceil(first.total / n);
      const tail = await Promise.all([last - 1, last].filter(p => p > 1).map(p => meetingsApi.page({ ...params, sort: 'date', page: p, per_page: n })));
      rows = tail.flatMap(p => p.data);
    }
    const key = (m: ApiMeeting) => `${m.date.slice(0, 10)} ${m.start_time ?? ''}`;
    return [...rows].sort((a, b) => key(a).localeCompare(key(b))).slice(0, n);
  },

  /** Every matching meeting: pages of 200 (the API maximum), the rest fetched together after the first.
   *  For bounded sets only (one calendar month, one opportunity), never the whole list. */
  async all(params: MeetingQuery): Promise<ApiMeeting[]> {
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
    const r = await api.get<Ok<MeetingOptions>>('/sales/meetings/options');
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
    const d = r.data?.data;
    return { platforms: list(d?.platforms), meeting_types: list(d?.meeting_types), cancel_reasons: list(d?.cancel_reasons), postpone_reasons: list(d?.postpone_reasons) };
  },

  /** An admin's meeting is saved under the branch picked in the switcher (the API reads branch_id from the body). */
  async create(payload: MeetingPayload): Promise<ApiMeeting> {
    const r = await api.post<Ok<ApiMeeting>>('/sales/meetings', { ...payload, ...activeBranchParam() });
    return r.data.data;
  },

  async update(id: number, payload: MeetingPayload): Promise<ApiMeeting> {
    const r = await api.put<Ok<ApiMeeting>>(`/sales/meetings/${id}`, payload);
    return r.data.data;
  },

  async setStatus(id: number, status: MeetingStatus, extra: MeetingStatusExtra = {}): Promise<ApiMeeting> {
    const r = await api.patch<Ok<ApiMeeting>>(`/sales/meetings/${id}/status`, { status, ...extra });
    return r.data.data;
  },

  /** Used by the lead's Meetings list. Done and Cancelled meetings are kept as records (the API refuses with 422). Returns the deleted id. */
  async destroy(id: number): Promise<number> {
    const r = await api.delete<Ok<{ id: number }>>(`/sales/meetings/${id}`);
    return Number(r.data?.data?.id ?? id);
  },
};
