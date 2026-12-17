import api from '../../api';

export interface ApiLeaveType {
  id: number;
  client_id: number | null;
  branch_id: number | null;
  name: string;
  description: string | null;
  type: 'Regular' | 'Incident Based Leave' | 'Unpaid Leave' | 'Compoff' | null;
  short_code: string;
  is_sick_medical: boolean;
  paid_unpaid: 'Paid' | 'Unpaid' | null;
  gender_restriction: 'None' | 'Male' | 'Female';
  status: 'Active' | 'Inactive';
  pivot?: {
    id: number;
    leave_plan_id: number;
    leave_type_id: number;
    config_json: Record<string, any> | null;
    quota_summary: string | null;
    eoy_summary: string | null;
    is_setup: boolean;
    /** Calendar years any employee has raised this type's leave in — a year
     *  with leave against it can't be removed from the Yearly Quota table. */
    raised_years?: number[];
  };
}

export interface ApiLeavePlan {
  id: number;
  client_id: number | null;
  branch_id: number | null;
  plan_name: string;
  description: string | null;
  calendar_year: string | null;
  from_month_type: 'Calendar' | 'If Joining' | null;
  from_month: string | null;
  is_default: boolean;
  policy_explanation_mode: 'System' | 'Custom';
  policy_doc_path: string | null;
  status: 'Active' | 'Inactive';
  employees_count?: number;
  leave_types_count?: number;
  /** True only when the plan has ≥1 leave type AND every assigned type has its
   *  quota setup saved. The employee-form dropdowns hide plans where this is
   *  false (server-computed in LeavePlanController::index). */
  setup_complete?: boolean;
  unlocked?: boolean;
  client?: { id: number; org_name: string };
  branch?: { id: number; name: string };
  leave_types?: ApiLeaveType[];
  employees?: ApiPlanEmployee[];
}

export interface ApiPlanEmployee {
  id: number;
  emp_code: string;
  first_name: string;
  last_name: string;
  display_name: string | null;
  location: string | null;
  department?: { id: number; name: string } | null;
  designation?: { id: number; name: string } | null;
  reporting_manager?: {
    id: number;
    first_name: string;
    last_name: string;
    display_name: string | null;
  } | null;
  reporting_manager_user?: { id: number; name?: string | null; user_type?: string | null } | null;
}

export const leavePlansApi = {
  /* withDetail asks the index for each plan's types and employees, so the
     Leave Plans screen needs ONE request instead of a list plus a show() per
     plan. The relations batch server-side into one query apiece. (QA #8) */
  list: (withDetail = false) =>
    api.get<{ data: ApiLeavePlan[] }>('/leave-plans', {
      params: withDetail ? { with_detail: 1 } : undefined,
    }).then(r => r.data.data),

  /* One page of plans, plus the total so the footer can count.
     Separate from list() on purpose: the two dropdowns that call list() need
     EVERY plan to resolve the one an employee is on, and would break silently
     if the default became a page. Only the Leave Plans screen pages. (QA #8) */
  page: (page: number, perPage: number, withDetail = true, search?: string) =>
    api.get<{ data: ApiLeavePlan[]; total?: number }>('/leave-plans', {
      params: {
        page, per_page: perPage,
        ...(withDetail ? { with_detail: 1 } : {}),
        ...(search ? { search } : {}),
      },
    }).then(r => ({
      rows: r.data.data ?? [],
      total: Number(r.data.total ?? (r.data.data?.length ?? 0)),
    })),

  show: (id: number) =>
    api.get<{ data: ApiLeavePlan }>(`/leave-plans/${id}`).then(r => r.data.data),

  create: (payload: Partial<ApiLeavePlan>) =>
    api.post<{ data: ApiLeavePlan }>('/leave-plans', payload).then(r => r.data.data),

  update: (id: number, payload: Partial<ApiLeavePlan>) =>
    api.put<{ data: ApiLeavePlan }>(`/leave-plans/${id}`, payload).then(r => r.data.data),

  remove: (id: number) =>
    api.delete(`/leave-plans/${id}`),

  clone: (id: number, plan_name?: string) =>
    api.post<{ data: ApiLeavePlan }>(`/leave-plans/${id}/clone`, { plan_name }).then(r => r.data.data),

  makeDefault: (id: number) =>
    api.post<{ data: ApiLeavePlan }>(`/leave-plans/${id}/make-default`).then(r => r.data.data),

  assignTypes: (id: number, leave_type_ids: number[], mode: 'replace' | 'append' = 'replace') =>
    api.post<{ data: ApiLeavePlan }>(`/leave-plans/${id}/types`, { leave_type_ids, mode }).then(r => r.data.data),

  removeType: (id: number, typeId: number) =>
    api.delete(`/leave-plans/${id}/types/${typeId}`),

  // `finalize` flips the type's is_setup flag (marks setup finished). The
  // setup wizard sends it true only on the last section (Save & Close); the
  // intermediate "Save & Next" saves pass false so the plan doesn't lock
  // mid-wizard (bug #63). Defaults true for any non-wizard caller.
  saveTypeConfig: (id: number, typeId: number, config: Record<string, any>, quota_summary?: string, eoy_summary?: string, finalize: boolean = true) =>
    api.put(`/leave-plans/${id}/types/${typeId}/config`, { config, quota_summary, eoy_summary, finalize }),

  assignEmployees: (id: number, employee_ids: number[]) =>
    api.post(`/leave-plans/${id}/employees`, { employee_ids }),

  removeEmployee: (id: number, employeeId: number) =>
    api.delete(`/leave-plans/${id}/employees/${employeeId}`),
};

export interface ApiLeaveBalanceColumn {
  leave_type_id: number;
  name: string;
  short_code: string;
  category: string | null;
  paid_unpaid: 'Paid' | 'Unpaid' | null;
}

export interface ApiLeaveBalanceCell {
  leave_type_id: number;
  applies: boolean;
  unlimited: boolean;
  quota: number;
  used: number;
  available: number | null;
}

export interface ApiLeaveBalanceRow {
  id: number;
  emp_code: string;
  name: string;
  department: string | null;
  designation: string | null;
  location: string | null;
  plan_id: number;
  plan_name: string | null;
  balances: ApiLeaveBalanceCell[];
}

export interface ApiLeaveBalancesResponse {
  /** Calendar year these roster balances are for. */
  year?: number;
  columns: ApiLeaveBalanceColumn[];
  employees: ApiLeaveBalanceRow[];
  /** Rows matching the filters, across all pages. Null when per_page was not
   *  sent, i.e. `employees` is already everything. */
  total?: number | null;
  filters: { departments: string[]; locations: string[] };
}

export const leaveBalancesApi = {
  /* per_page makes the server return ONE page. Omitting it keeps the whole
     roster, which is what every other caller (and an export) still wants —
     the grid shows ten rows and used to receive every assigned employee,
     balances computed for all of them, on each search keystroke. */
  fetch: (
    params: {
      department?: string; department_id?: number; location?: string;
      search?: string; year?: number; page?: number; per_page?: number;
    } = {},
  ) =>
    api.get<{ data: ApiLeaveBalancesResponse }>('/leave-balances', { params }).then(r => r.data.data),
};

export const leaveTypesApi = {
  list: () =>
    api.get<{ data?: ApiLeaveType[] } | ApiLeaveType[]>('/master/leave_type').then(r => {
      const body: any = r.data;
      if (Array.isArray(body)) return body as ApiLeaveType[];
      if (Array.isArray(body?.data)) return body.data as ApiLeaveType[];
      return [] as ApiLeaveType[];
    }),

  /* One page of ACTIVE types, for the Assign Leave Types picker.
     Separate from list() deliberately, the same split leavePlansApi already
     uses: list() must stay whole because other callers resolve a single type
     out of it and would break silently if the default became a page.
     status_tab filters server-side, so a page of 10 is 10 assignable rows —
     filtering inactive in the browser would make pages arrive short. */
  page: (page: number, perPage = 10, opts: { search?: string; activeOnly?: boolean } = {}) =>
    api.get<{ data?: ApiLeaveType[]; total?: number; last_page?: number }>(
      '/master/leave_type',
      {
        params: {
          page,
          per_page: perPage,
          // The picker only offers assignable types; the Leave Types grid
          // lists active and inactive alike, so it opts out.
          ...(opts.activeOnly === false ? {} : { status_tab: 'active' }),
          ...(opts.search ? { search: opts.search } : {}),
        },
      },
    ).then(r => ({
      rows: r.data?.data ?? [],
      total: Number(r.data?.total ?? 0),
      lastPage: Number(r.data?.last_page ?? 1),
    })),

  create: (payload: Partial<ApiLeaveType>) =>
    api.post<{ data: ApiLeaveType }>('/master/leave_type', payload).then(r => r.data.data ?? (r.data as any)),

  update: (id: number, payload: Partial<ApiLeaveType>) =>
    api.put<{ data: ApiLeaveType }>(`/master/leave_type/${id}`, payload).then(r => r.data.data ?? (r.data as any)),

  remove: (id: number) =>
    api.delete(`/master/leave_type/${id}`),
};

export interface ApiLeaveRequest {
  id: number;
  client_id: number | null;
  branch_id: number | null;
  employee_id: number;
  leave_type_id: number;
  leave_plan_id: number | null;
  from_date: string;
  to_date: string;
  days: string | number;
  day_type: 'full' | 'first_half' | 'second_half';
  reason: string | null;
  attachment_path: string | null;
  notify: Record<string, any> | null;
  handover_required: boolean;
  cover_person_id: number | null;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
  approved_by: number | null;
  approved_at: string | null;
  approver_comment: string | null;
  /** Set the first time a view-only HR user opens the request — drives the
   *  green "HR reviewed" node in the timeline. */
  hr_viewed_at: string | null;
  hr_viewed_by: number | null;
  current_approval_level?: number | null;
  // Whether the logged-in user may Approve/Reject this row right now (it's
  // pending AND they're the approver for the current level). Server-computed.
  can_act_now?: boolean;
  /* Sandwich Leave Policy override for this one leave. When true, `days`
     excludes the off-days the branch policy would otherwise have charged. */
  sandwich_waived?: boolean;
  sandwich_waived_by?: number | null;
  sandwich_waived_at?: string | null;
  sandwich_waiver_reason?: string | null;
  sandwich_waiver?: { id: number; name: string } | null;
  created_at: string;
  updated_at: string;
  leave_type?: { id: number; name: string; short_code: string; type: string | null; paid_unpaid?: 'Paid' | 'Unpaid' | null };
  leave_plan?: { id: number; plan_name: string };
  cover_person?: { id: number; first_name: string; last_name: string | null; display_name: string | null; emp_code?: string };
  approver?: { id: number; name: string };
  employee?: {
    id: number;
    emp_code: string;
    first_name: string;
    last_name: string | null;
    display_name: string | null;
    email?: string | null;
    department_id?: number | null;
    designation_id?: number | null;
    reporting_manager_id?: number | null;
    department?: { id: number; name: string } | null;
    designation?: { id: number; name: string } | null;
    reporting_manager?: { id: number; first_name: string; last_name: string | null; display_name: string | null; email?: string | null } | null;
  };
}

export interface ApiLeaveRequestPayload {
  employee_id?: number;
  leave_type_id: number;
  from_date: string;
  to_date: string;
  day_type?: 'full' | 'first_half' | 'second_half';
  reason?: string;
  attachment_path?: string;
  notify?: Record<string, any>;
  handover_required?: boolean;
  cover_person_id?: number;
  handover_notes?: string;
  critical_tasks?: string;
  avail_on_call?: boolean;
  emergency_number?: string;
  avail_note?: string;
}

export interface ApiLeaveApprover {
  level: number;
  role: string;
  kind: string;
  employee_id: number | null;
  name: string;
  email: string | null;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Skipped';
  acted_at: string | null;
  comment: string | null;
  is_current: boolean;
}

/** Server-derived sandwich context for one leave. `sandwich_days` is the gap
 *  between sizing the leave with the policy and without it — derived per
 *  request, never stored, so it stays right when a neighbouring leave changes. */
export interface ApiSandwichMeta {
  sandwich_applicable: boolean;
  sandwich_days: number;
}

export const leaveRequestsApi = {
  list: (params: { employee_id?: number; status?: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled' } = {}) =>
    api.get<{ data: ApiLeaveRequest[] }>('/leave-requests', { params }).then(r => r.data.data),

  /* Paged: one page of history, the total for the status in force, and
     optionally the per-status counts for the tab strip plus the full set of
     PENDING requests (the cards above the table are a different set from the
     page below them, and ride along to save a second round trip). */
  listPage: (params: {
    employee_id?: number;
    status?: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
    page: number; per_page: number;
    with_counts?: boolean; with_pending?: boolean;
  }) =>
    api.get<{
      data: ApiLeaveRequest[]; total?: number;
      counts?: Record<string, number>; pending?: ApiLeaveRequest[];
    }>('/leave-requests', { params }).then(r => ({
      data:    Array.isArray(r.data?.data)    ? r.data.data    : [],
      total:   Number(r.data?.total ?? 0),
      counts:  r.data?.counts,
      pending: Array.isArray(r.data?.pending) ? r.data.pending : [],
    })),

  show: (id: number) =>
    api.get<{ data: ApiLeaveRequest }>(`/leave-requests/${id}`).then(r => r.data.data),

  /** show() plus the sandwich context an approver needs — how many of `days`
   *  the branch policy contributed, and whether it applies here at all. */
  showWithMeta: (id: number) =>
    api.get<{ data: ApiLeaveRequest; meta?: ApiSandwichMeta }>(`/leave-requests/${id}`)
      .then(r => ({
        data: r.data.data,
        meta: r.data.meta ?? { sandwich_applicable: false, sandwich_days: 0 },
      })),

  /** Set / clear the waiver. The server re-sizes `days` in the same call, so
   *  the caller must use the row it returns rather than patching locally. */
  sandwichWaiver: (id: number, waived: boolean, reason?: string) =>
    api.post<{ data: ApiLeaveRequest; days_before: number; days_after: number; message: string }>(
      `/leave-requests/${id}/sandwich-waiver`, { waived, reason },
    ).then(r => r.data),

  create: (payload: ApiLeaveRequestPayload) =>
    api.post<{ data: ApiLeaveRequest }>('/leave-requests', payload).then(r => r.data.data),

  approvers: (id: number) =>
    api.get<{ data: ApiLeaveApprover[] }>(`/leave-requests/${id}/approvers`).then(r => r.data.data),

  /** showWithMeta() and approvers() in one request: the chain comes back as
   *  `approvers` (undefined when the server did not include it). */
  showWithApprovers: (id: number) =>
    api.get<{ data: ApiLeaveRequest; meta?: ApiSandwichMeta; approvers?: { data?: ApiLeaveApprover[] } }>(
      `/leave-requests/${id}`, { params: { with_approvers: 1 } },
    ).then(r => ({
      data: r.data.data,
      meta: r.data.meta ?? { sandwich_applicable: false, sandwich_days: 0 },
      approvers: Array.isArray(r.data.approvers?.data) ? r.data.approvers!.data : undefined,
    })),

  /** approve() / reject(), with the approvals page for `list` read after the
   *  decision in the same reply, as approvalsPage() would answer it (`list` is
   *  undefined when the server did not include it). */
  decideWithList: (id: number, action: 'approve' | 'reject', comment: string | undefined, list: {
    status?: string; search?: string; page: number; per_page: number; with_counts?: boolean; branch_id?: number;
  }) => {
    const body: Record<string, unknown> = { comment, with_list: 1 };
    Object.entries(list).forEach(([k, v]) => { if (v !== undefined && v !== '') body['list_' + k] = v; });
    return api.post<{ data: ApiLeaveRequest; list?: { data?: ApiLeaveRequest[]; total?: number; counts?: Record<string, number> } }>(
      `/leave-requests/${id}/${action}`, body,
    ).then(r => ({
      data: r.data.data,
      list: r.data.list && Array.isArray(r.data.list.data)
        ? { data: r.data.list.data, total: Number(r.data.list.total ?? 0), counts: r.data.list.counts }
        : undefined,
    }));
  },

  approve: (id: number, comment?: string) =>
    api.post<{ data: ApiLeaveRequest }>(`/leave-requests/${id}/approve`, { comment }).then(r => r.data.data),

  reject: (id: number, comment?: string) =>
    api.post<{ data: ApiLeaveRequest }>(`/leave-requests/${id}/reject`, { comment }).then(r => r.data.data),

  cancel: (id: number) =>
    api.post<{ data: ApiLeaveRequest }>(`/leave-requests/${id}/cancel`).then(r => r.data.data),

  /** Mark the request as viewed by HR (idempotent server-side). */
  hrView: (id: number) =>
    api.post<{ data: ApiLeaveRequest }>(`/leave-requests/${id}/hr-view`).then(r => r.data.data),

  /* Unpaged: returns every matching row. Kept for the callers that need the
     whole set to count from (Inbox badges, the HR Leave overview). Sending no
     per_page is what tells the server not to page. */
  approvals: (params: {
    status?: string; search?: string; branch_id?: number;
    /** Approved leave spanning this YYYY-MM-DD — the "on leave today" panel. */
    on_leave_on?: string;
  } = {}) =>
    api.get<{ data: ApiLeaveRequest[] }>('/leave-requests/approvals', { params }).then(r => r.data.data),

  /* Paged: one page plus the total, for the approvals table. Separate from
     approvals() rather than an optional argument on it, because the two return
     different shapes and a caller that forgot to unwrap would silently render
     an object as an empty list. */
  approvalsPage: (params: {
    status?: string; search?: string; branch_id?: number;
    /** Filters, matched on the same names the filter modal offers. */
    leave_type?: string; department?: string; payroll?: string;
    page: number; per_page: number;
    /** Ask for per-status totals across every tab, under the filters in force. */
    with_counts?: boolean;
    /** Also answer approvals({ status: 'Approved', on_leave_on: <date> }) in the
     *  same reply, as `onLeave` (undefined when the server did not include it). */
    with_on_leave?: string;
  }) =>
    api.get<{ data: ApiLeaveRequest[]; total: number; counts?: Record<string, number>; on_leave?: { data?: ApiLeaveRequest[] } }>(
      '/leave-requests/approvals', { params },
    ).then(r => ({
      data: r.data.data ?? [],
      total: Number(r.data.total ?? 0),
      counts: r.data.counts,
      onLeave: Array.isArray(r.data.on_leave?.data) ? r.data.on_leave!.data : undefined,
    })),
};

export interface ApiEmployeeBalanceTransaction {
  date: string;
  change: string;
  balance: number;
  reason: string;
  kind: 'accrual' | 'approved' | 'pending' | 'adjustment';
}

export interface ApiEmployeeBalanceType {
  leave_type_id: number;
  name: string;
  short_code: string;
  category: string | null;
  paid_unpaid: 'Paid' | 'Unpaid' | null;
  quota: number;
  /** Days vested so far this plan year (periodic accrual grows over the year).
   *  `available` is derived from this, not the full `quota`. */
  accrued: number;
  /** Extra/overdraft days the employee may avail beyond the accrued quota
   *  (from the plan's "Extra Leave" setup). 0 when not enabled. Shown as a
   *  breakdown — it is NOT added to `quota` / `available`. */
  extra: number;
  /** Days carried forward into this year from the previous year's leftover
   *  (year-end rule carry_all / carry_capped). 0 for reset or the first year. */
  carried_in?: number;
  used: number;
  /** Days awaiting approval. These already consume balance server-side, so the
   *  apply form nets them out of `available` when checking a new request. */
  pending?: number;
  available: number | null;
  unlimited: boolean;
  /** Whether this leave type permits half-day (first/second half) requests. */
  allow_half_day?: boolean;
  /** Calendar years this type is set up for (per-year quota / unlimited rows,
   *  current year always included). The apply date picker is limited to these. */
  config_years?: number[];
  transactions: ApiEmployeeBalanceTransaction[];
}

export interface ApiEmployeeBalanceResponse {
  employee: {
    id: number;
    name: string;
    department?: string | null;
    plan_id: number | null;
    plan_name: string | null;
  };
  /** Calendar year these balances are for, and the years the selector can offer. */
  year?: number;
  years?: number[];
  types: ApiEmployeeBalanceType[];
}

export const employeeBalancesApi = {
  fetch: (employeeId: number, year?: number) =>
    api.get<{ data: ApiEmployeeBalanceResponse }>(
      `/employees/${employeeId}/leave-balances`,
      year ? { params: { year } } : undefined,
    ).then(r => r.data.data),
};
