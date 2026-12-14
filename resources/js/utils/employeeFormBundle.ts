import api from '../api';

/**
 * The Employee form's six dropdown sources, in one request.
 *
 * Masters, legal entities, holiday groups, branch shifts, leave plans and the
 * manager pool were six calls. Measured on the server they cost 2.3-5.3 s each,
 * almost none of it work: between them they run 13 ms of SQL. The request count
 * was the cost.
 *
 * Every caller goes through here, so four effects asking at once still make one
 * request; the answer is then held per branch for a few minutes.
 */
export type EmployeeFormBundle = {
  masters: { data?: Record<string, any> } | null;
  legal_entities: { legal_entities?: any[] } | null;
  holiday_groups: any[] | null;
  branch_shifts: { shifts?: any[] } | null;
  leave_plans: { data?: any[] } | null;
  managers: { employees?: any[]; login_users?: any[] } | null;
};

const EMPTY: EmployeeFormBundle = {
  masters: null, legal_entities: null, holiday_groups: null,
  branch_shifts: null, leave_plans: null, managers: null,
};

const TTL_MS = 5 * 60_000;

let cached: EmployeeFormBundle | null = null;
let forBranch: number | null = null;
let filledAt = 0;
let inFlight: Promise<EmployeeFormBundle> | null = null;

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

/** @param force after a save, when the pool has genuinely changed. */
export function getEmployeeFormBundle(force = false): Promise<EmployeeFormBundle> {
  const branch = activeBranchId();

  if (!force && cached && forBranch === branch && Date.now() - filledAt < TTL_MS) {
    return Promise.resolve(cached);
  }
  if (inFlight) return inFlight;

  inFlight = api.get<EmployeeFormBundle>('/hr/employee-form-bundle')
    .then(({ data }) => {
      cached = data ?? EMPTY;
      forBranch = branch;
      filledAt = Date.now();
      return cached;
    })
    .catch(() => (forBranch === branch && cached ? cached : EMPTY))
    .finally(() => { inFlight = null; });

  return inFlight;
}

/**
 * Drop the cache so the next open refetches.
 *
 * Call this when a master the bundle exposes — department, designation, role,
 * overtime rate, holiday group, leave plan, shift — is created or edited
 * elsewhere. Without it the form kept serving its held copy for the rest of
 * the TTL, so a master added in Master › … did not appear in the Add/Edit
 * Employee dropdowns until five minutes had passed or the page was reloaded
 * (QA #280). The server side was already correct: MasterBundleCache::key()
 * carries a version that a master edit bumps, so the API returns fresh rows —
 * only this module-level copy was stale.
 *
 * Registered in utils/bustMasterBundles, the same way the Client, Branch,
 * Customer, Product and Vendor bundles are.
 */
export function bustEmployeeFormBundle(): void {
  cached = null;
  forBranch = null;
  filledAt = 0;
}
