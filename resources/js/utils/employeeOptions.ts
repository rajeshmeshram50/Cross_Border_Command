import api from '../api';

/**
 * The onboarded-employee list the pickers use (Referred By, Hiring Manager,
 * Assigned HR), cached for the whole app.
 *
 * Every picker refetched it on each modal open. It is branch-scoped - the
 * Axios interceptor injects branch_id - so the cache is keyed by the same
 * branch the request would carry, and switching branch cannot paint the
 * previous branch's people.
 */
export type LiteEmployee = {
  id: number;
  emp_code: string | null;
  display_name: string | null;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  employee_type: string | null;
  work_type: string | null;
  department: { id: number; name: string } | null;
  designation: { id: number; name: string; level: string | null } | null;
  primary_role: { id: number; name: string } | null;
};

const TTL_MS = 5 * 60_000;

let rows: LiteEmployee[] = [];
let forBranch: number | null = null;
let filledAt = 0;
let inFlight: Promise<LiteEmployee[]> | null = null;

/** The branch the Axios interceptor would put on a GET, or null. */
function activeBranchId(): number | null {
  try {
    const raw = localStorage.getItem('cbc_user');
    const user = raw ? JSON.parse(raw) : null;
    if (!user?.id) return null;
    const stored = localStorage.getItem(`cbc_selected_branch_id_${user.id}`);
    const id = stored && stored !== 'null' ? Number(stored) : NaN;
    return Number.isFinite(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export function getLiteEmployees(): Promise<LiteEmployee[]> {
  const branch = activeBranchId();
  if (forBranch === branch && Date.now() - filledAt < TTL_MS) {
    return Promise.resolve(rows);
  }
  if (inFlight) return inFlight;

  inFlight = api.get('/employees', { params: { view: 'lite', onboarded_only: 1 } })
    .then(({ data }) => {
      rows = Array.isArray(data) ? data : [];
      forBranch = branch;
      filledAt = Date.now();
      return rows;
    })
    .catch(() => (forBranch === branch ? rows : []))
    .finally(() => { inFlight = null; });

  return inFlight;
}
