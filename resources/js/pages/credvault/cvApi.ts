import axios from 'axios';
import api from '../../api';

export class CvApiError extends Error {
  status: number;
  errors: Record<string, string[]>;
  code?: string;
  data?: unknown;
  constructor(message: string, status = 0, errors: Record<string, string[]> = {}, code?: string, data?: unknown) {
    super(message);
    this.status = status;
    this.errors = errors;
    this.code = code;
    this.data = data;
  }
  field(name: string): string | undefined {
    return this.errors[name]?.[0];
  }
}

function toError(e: unknown): CvApiError {
  if (axios.isAxiosError(e)) {
    const d = e.response?.data as { message?: string; errors?: Record<string, string[]>; code?: string; data?: unknown } | undefined;
    return new CvApiError(d?.message || e.message || 'Something went wrong.', e.response?.status ?? 0, d?.errors ?? {}, d?.code, d?.data);
  }
  return new CvApiError(e instanceof Error ? e.message : 'Something went wrong.');
}

type Q = Record<string, string | number | boolean | null | undefined>;
const viewerTz = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
const clean = (q?: Q) => Object.fromEntries(Object.entries(q ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));

async function get<T>(path: string, params?: Q): Promise<T> {
  try { return (await api.get(`/credvault${path}`, { params: clean(params) })).data as T; } catch (e) { throw toError(e); }
}
/* The last detail per credential id, kept only for a few seconds so a dialog that opens right
   after another screen read the same credential does not fetch it again. Any write drops it. */
const justFetched = new Map<number, { d: CredentialDetail; at: number }>();

async function send<T>(method: 'post' | 'put' | 'delete', path: string, body?: unknown): Promise<T> {
  justFetched.clear();
  try {
    const cfg = body instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : undefined;
    const r = method === 'delete'
      ? await api.delete(`/credvault${path}`, { data: body })
      : await api[method](`/credvault${path}`, body, cfg);
    return r.data as T;
  } catch (e) { throw toError(e); }
}

export interface CvDownload { name: string; size: number; headers: Record<string, string> }
async function download(method: 'get' | 'post', path: string, body?: unknown, params?: Q): Promise<CvDownload> {
  try {
    const r = await api.request({ method, url: `/credvault${path}`, data: body, params: clean(params), responseType: 'blob' });
    const cd = String(r.headers['content-disposition'] ?? '');
    const name = /filename="?([^";]+)"?/.exec(cd)?.[1] ?? 'credvault-file';
    const blob = r.data as Blob;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    const headers: Record<string, string> = {};
    Object.entries(r.headers).forEach(([k, v]) => { headers[k.toLowerCase()] = String(v); });
    return { name, size: blob.size, headers };
  } catch (e) {
    if (axios.isAxiosError(e) && e.response?.data instanceof Blob) {
      try {
        const d = JSON.parse(await e.response.data.text());
        throw new CvApiError(d.message ?? 'Download failed.', e.response.status, d.errors ?? {});
      } catch (inner) { if (inner instanceof CvApiError) throw inner; }
    }
    throw toError(e);
  }
}

export type Risk = 'low' | 'medium' | 'high' | 'critical';
export type Twofa = 'yes' | 'no' | 'na';
export type Perm = 'use' | 'view' | 'copy' | 'full';
export type Via = 'owner' | 'admin' | 'branch' | 'manager' | 'hod' | 'team' | 'branch_team' | 'branch_critical' | 'share' | 'oversee';
export type LockStep = 'admin' | 'manager' | 'otp';

export interface PageMeta { current_page: number; per_page: number; total: number; last_page: number }
export interface ListResponse<T, Tabs = Record<string, number>> { status: true; data: T[]; tabs: Tabs; meta: PageMeta }

export interface FieldDef {
  key: string; label: string; kind: 'text' | 'url' | 'email' | 'tel' | 'number' | 'date' | 'select' | 'textarea' | 'password' | 'secret' | 'file' | 'toggle';
  required: boolean; placeholder: string | null; options: string[] | null; icon: string | null;
  span: number; max: number | null; upper: boolean; mono: boolean; secret: boolean;
}
export interface TypeDef {
  key: string; label: string; icon: string; group: string; risk: Risk; twofa: boolean; id: string | null; sec: string | null;
  is_new: boolean; description: string; field_count: number;
  extras: { reg_email: boolean; reg_phone: boolean; recovery_key: boolean; attachments: boolean };
  fields: FieldDef[];
}
export interface Meta {
  types: TypeDef[];
  groups: { name: string; description: string; icon: string; types: string[] }[];
  risks: { key: Risk; label: string }[];
  rotations: { days: number | null; label: string }[];
  strengths: Record<number, string>;
  permissions: { key: Perm; label: string; description: string }[];
  share_durations: { days: number | null; label: string; critical_allowed: boolean }[];
  unlock_durations: number[];
  audit_actions: { key: string; label: string; severity: string; verb: string }[];
  file_types: { attachments: string[]; file_fields: string[]; max_mb: number; max_attachments: number };
  policy: Policy;
  bin_days?: { normal: number; critical: number };
  me: { id: number; name: string; is_vault_admin: boolean; department_id: number | null; manager_user_id: number | null };
}

export interface Can { reveal: boolean; copy: boolean; edit: boolean; share: boolean; delete: boolean; remove: boolean; edit_protection: boolean }
export interface UnlockState {
  state: 'locked' | 'pending' | 'progress' | 'open';
  label: string; stage?: LockStep; request_id?: number; code?: string;
  needs_forward?: boolean;
  waiting_for?: { name: string; role: string } | null;
  step?: { number: number; of: number };
  expires_at?: string; seconds_left?: number; total_seconds?: number;
}
export interface CredentialRow {
  id: number; code: string; critical_code: string | null; type: string; type_label: string; category_group: string;
  name: string; url: string | null; username: string | null; scope: 'personal' | 'team';
  owner: { id: number; name: string | null; initials: string; is_me: boolean };
  department: { id: number; name: string | null } | null;
  risk: Risk; strength: string | null; strength_level: number; has_password: boolean; twofa: Twofa;
  rotation_days: number | null; next_rotation_due: string | null; rotation_state: 'ok' | 'soon' | 'over' | null;
  protected: boolean; lock_steps: LockStep[];
  access: { permission: Perm; via: Via; shared_by?: { id: number; name: string }[] } | null; can: Can | null; unlock: UnlockState | null;
  active_shares: number; created_at: string | null; updated_at: string | null;
}
export interface DetailField { key: string; label: string; kind: string; value: string | null; masked: boolean; has_value: boolean; attachment_key?: string | null;
  secret?: boolean }
export interface Attachment { key: string; name: string; size: number; mime: string; at: string }
export interface PlanStep { step: number; key: LockStep; label: string; approver: { id: number | null; name: string; initials: string; role: string } | null; ready: boolean }
export interface CredentialDetail extends CredentialRow {
  locked: boolean; updated_by: string | null;
  fields?: DetailField[];
  recovery?: { reg_email: string | null; reg_phone: string | null; has_recovery_key: boolean; recovery_key?: string | null };
  all_values?: Record<string, string | null>;
  notes?: string | null; attachments?: Attachment[];
  shares?: ShareRow[];
  protection?: { admin: boolean; admin_user: { id: number; name: string } | null; manager: boolean; manager_user: { id: number; name: string } | null; otp: boolean; otp_linked: boolean; otp_method?: 'google' | 'email' | null; otp_email?: string | null; policy: { admin: boolean; manager: boolean; otp: boolean } };
  unlock_plan?: { steps: PlanStep[]; of: number; durations: number[]; asks_reason: boolean; default_minutes: number; otp_method?: 'google' | 'email' | null; otp_sent_to?: string | null };
  last_request?: AccessRequestRow | null;
  health?: { resolved: { type: string; severity: string; issue: string }[]; still_open: { type: string; severity: string; issue: string }[] };
}

export interface ShareMail { status: 'sent' | 'partly_sent' | 'failed' | 'mail_off' | 'no_recipients'; recipients: number; sent: number; failed: number }
export interface ShareRow {
  id: number;
  credential: { id: number; code: string; name: string; type: string; type_label: string; category_group: string | null; risk: Risk; url: string | null; updated_at: string | null } | null;
  recipient: { type: 'user' | 'team'; id: number; name: string | null; initials?: string; sub: string; members?: number | null; branch?: string | null };
  permission: Perm; permission_label: string; reason: string | null;
  shared_at: string | null; updated_at: string | null; expires_at: string | null; revoked_at: string | null;
  state: 'active' | 'soon' | 'expired' | 'revoked';
}

export interface Chip { id: number; name: string; initials: string }
export interface AccessRequestRow {
  id: number; code: string;
  credential: { id: number; code: string; critical_code: string | null; name: string; type: string; type_label: string; category_group: string; risk: Risk; url: string | null; in_bin: boolean } | null;
  requester: { id: number; name: string | null; initials: string; designation: string | null; department: string | null; role_line: string | null; is_me: boolean };
  reason: string | null; duration_minutes: number; duration_label: string;
  admin: { user: Chip | null; any_admin: boolean; status: string | null; decided_at: string | null; decided_by: Chip | null; note: string | null } | null;
  manager: { user: Chip | null; status: string; decided_at: string | null; decided_by: Chip | null; note: string | null } | null;
  otp: { method?: 'google' | 'email' | null; label?: string; sent_to?: string | null; verified_at: string | null; attempts_left: number } | null;
  status: 'pending' | 'approved' | 'unlocked' | 'locked' | 'rejected' | 'cancelled';
  display_status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'reset';
  status_label: string; stage: LockStep | null; stage_label: string | null; steps: LockStep[];
  step: { number: number; of: number; label: string } | null;
  unlocked_at: string | null; expires_at: string | null; seconds_left: number; total_seconds: number; locked_reason: string | null;
  can: { approve: boolean; reject: boolean; cancel: boolean; verify_otp: boolean; send_otp?: boolean; lock: boolean };
  created_at: string | null;
}

export interface HealthIssue {
  type: 'weak' | 'reused' | 'twofa' | 'rotation' | 'shared'; severity: 'critical' | 'high' | 'medium';
  issue: string; detail: string; details: Record<string, unknown>; action: string; can_fix: boolean;
  credential: { id: number; code: string; name: string; type: string | null; type_label: string | null; category_group: string | null; url: string | null; risk: Risk | null; scope: string | null; owner: string; strength: number | null; strength_pct?: number; has_password: boolean | null };
  resolved_at?: string; resolved_by?: string | null;
}

export interface Policy {
  min_strength: number; rotation_default: number | null; rotation_warn: number;
  gen_length?: number; gen_symbols?: boolean;
  twofa_risks: Risk[]; share_critical: boolean; share_max_days: number; share_reason: boolean; overshare_limit: number;
  cp_admin: boolean; cp_admin_user_id: number | null; cp_manager: boolean; cp_otp: boolean; cp_max_minutes: number;
  bin_days: number; bin_purge: boolean;
}
export interface PolicyRule { key: keyof Policy; section: string; label: string; description: string; applies_to: string[]; control: 'seg' | 'multi' | 'switch' | 'admin'; default: unknown; options: { value: unknown; label: string }[] | null }

export interface AuditEvent {
  id: number; event_id: string; at: string;
  actor: { id: number | null; name: string; full_name: string; initials: string; role: string; is_me: boolean };
  action: string; label: string; verb: string; severity: 'info' | 'warn' | 'critical'; severity_label: string;
  credential: { id: number; code: string | null; name: string | null; risk: Risk | null; type: string | null } | null;
  target: string; module: string | null; detail: string | null; ip: string | null;
  date?: string; time?: string; seconds?: string;
}

export interface AuditGroup {
  date: string; date_display: string; label: string; heading: string; events: number; events_label: string;
}

export type ExportSelection = { tab: 'mine' | 'team'; department_id?: number | null; q?: string };

export interface TransferRow {
  id: number; code: string; kind: 'import' | 'export' | 'backup'; scope: string | null; scope_label: string | null;
  format: string; format_label: string; file_name: string | null; source: string | null;
  items: number; skipped: number; weak: number; duplicates: number; size_bytes: number | null;
  include_passwords: boolean; locked: boolean; status: 'done' | 'failed'; failure_reason: string | null;
  by: string | null; by_id: number; by_me: boolean | null; by_role: string | null; at: string | null;
}

export type BinVault = 'normal' | 'critical';
export type BinCounts = Record<'all' | 'mine' | 'team' | 'soon', number>;

export interface BinRetention {
  days?: number;
  scope?: 'branch' | 'company';
  branch?: { id: number; name: string | null; source: 'branch' | 'company' } | null;
  normal: { days: number; options: number[]; can_change: boolean };
  critical: { days: number; options: number[]; can_change: boolean; fixed: boolean };
  note: string;
  preview?: RetentionImpact;
}

export interface RetentionImpact {
  days: number; total: number; visible_total: number;
  items: { id: number; code: string; name: string; type: string; risk: Risk; vault?: BinVault; deleted_at: string; days_in_bin: number; in_my_bin?: boolean; owner?: string | null }[];
}

export interface BinRow {
  id: number; code: string; vault: BinVault; name: string; type: string; type_label: string; category_group: string; url: string | null;
  scope: string; risk: Risk; owner: { id: number; name: string | null; initials?: string; is_me: boolean };
  deleted_by: { id: number | null; name: string | null; initials?: string }; deleted_at: string; purges_at: string;
  days_left: number; left_pct: number; urgency: 'bad' | 'warn' | 'ok';
  can_restore: boolean; can_purge: boolean; locked_reason: string | null;
}

export interface ImportPreviewRow {
  index: number; name: string; url: string; username: string; category: string; strength: number; strength_label: string;
  flags: ('invalid' | 'nopw' | 'dup' | 'dupfile' | 'weak')[]; dup_of: { id: number; code: string; name: string } | null;
  ok: boolean; ready: boolean; selected: boolean; has_password: boolean;
}
export interface ImportType {
  key: string; label: string; group: string; icon: string; sheet: string;
  columns: { key: string; header: string; label: string; required: boolean; kind: string; options?: string[]; hint?: string }[];
  attach_later: { key: string; label: string; required: boolean }[];
}

export interface TypedImportError { field: string; label: string; message: string }
export interface TypedImportRow {
  index: number; row: number; name: string; status: 'valid' | 'failed'; errors: TypedImportError[];
  flags: ('dup' | 'dupfile' | 'weak')[]; notes: string[]; strength: string | null;
  dup_of: { id: number; code: string; name: string } | null; selected: boolean;
}
export interface TypedImportPreview {
  token: string; expires_in: number; type: string; type_label: string; file_name: string; sheet: string | null;
  format: string; format_label: string; columns: { matched: Record<string, string>; ignored: string[] };
  stats: { rows: number; valid: number; failed: number; duplicates: number; weak: number; selected: number };
  rows: TypedImportRow[];
  failed: { row: number; name: string; errors: TypedImportError[] }[];
}

export interface ImportPreview {
  token: string; expires_in: number; file_name: string; format: string; format_label: string; source: string;
  columns: Record<string, string>;
  stats: { rows: number; ready: number; duplicates: number; weak: number; cannot: number; selected: number };
  rows: ImportPreviewRow[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = Record<string, any>;

let metaCache: Promise<Meta> | null = null;
// The same /meta once it has arrived, readable synchronously — so a popup opened
// after the fetch renders its content on the first frame instead of a loader.
let metaReady: Meta | null = null;

/* Who these caches belong to: the signed-in token plus the active branch. The SPA
   does not reload on logout → login or on a branch switch, so module-level caches
   would otherwise keep serving the previous user's /meta (e.g. `me.name`, shown as
   the form's Owner) until a hard refresh. When the key changes, every cache resets. */
let cacheOwner: string | null = null;
function sessionKey(): string {
  const token = localStorage.getItem('cbc_token') ?? '';
  let branch = '';
  try {
    const user = JSON.parse(localStorage.getItem('cbc_user') ?? 'null');
    if (user?.id) branch = `${user.id}:${localStorage.getItem(`cbc_selected_branch_id_${user.id}`) ?? ''}`;
  } catch { /* unreadable user → token alone */ }
  return `${token}|${branch}`;
}
function ensureSessionCaches(): void {
  const key = sessionKey();
  if (cacheOwner === key) return;
  cacheOwner = key;
  metaCache = null;
  metaReady = null;
  rowHints.clear();
  recentDetails.clear();
  nextCodes.clear();
}

/* The next-code preview for the Add form. It is asked for as soon as the form
   opens on its type picker, so it is usually in hand by the time a type is
   picked. One request per vault is shared for 20 s; any create or import moves
   the series on, so those drop it, as does a change of login or branch. The
   code is a preview either way: the saved credential gets its number at save. */
const nextCodes = new Map<string, { p: Promise<string>; at: number }>();
const NEXT_CODE_REUSE_MS = 20_000;
function fetchNextCode(critical: boolean): Promise<string> {
  ensureSessionCaches();
  const key = critical ? 'critical' : 'normal';
  const hit = nextCodes.get(key);
  if (hit && Date.now() - hit.at < NEXT_CODE_REUSE_MS) return hit.p;
  const p = get<{ data: { next_code: string } }>(`${vaultPath(critical)}/credentials/next-code`).then(r => r.data.next_code);
  nextCodes.set(key, { p, at: Date.now() });
  p.catch(() => { if (nextCodes.get(key)?.p === p) nextCodes.delete(key); });
  return p;
}
const forgetNextCodes = <R,>(p: Promise<R>): Promise<R> => { nextCodes.clear(); return p.finally(() => nextCodes.clear()); };

/* The last list row seen for each credential id. The edit form uses it while
   the full detail loads, so its header already shows the right type icon,
   "Edit Login Credentials", the name and the code, instead of a generic
   "Edit Credential" that then jumps to the real header. */
export const rowHints = new Map<number, CredentialRow>();

/* "Full details" from the unlock dialog: the unlocked detail the dialog showed a moment ago.
   The details drawer that opens next takes it (once) instead of asking the server again, and
   reads the activity at the same time instead of after the detail. */
export const unlockedHandoff = new Map<number, { d: CredentialDetail; at: number }>();
export function takeUnlockedHandoff(id: number, maxAgeMs = 30_000): CredentialDetail | null {
  const h = unlockedHandoff.get(id);
  unlockedHandoff.delete(id);
  return h && !h.d.locked && Date.now() - h.at <= maxAgeMs ? h.d : null;
}
function rememberRows<R extends { data?: CredentialRow[] }>(r: R): R {
  ensureSessionCaches();
  if (Array.isArray(r?.data)) r.data.forEach(x => { if (x && typeof x.id === 'number') rowHints.set(x.id, x); });
  return r;
}

/* The last full detail fetched for each credential id, with when it arrived. When
   Edit is clicked from the view drawer, the form reuses the detail the drawer just
   loaded instead of waiting on the same request again. Dropped on any write to it. */
const recentDetails = new Map<number, { d: CredentialDetail; at: number }>();
const DETAIL_REUSE_MS = 30_000;
const forgetDetail = <R,>(id: number, p: Promise<R>): Promise<R> => { recentDetails.delete(id); return p.finally(() => recentDetails.delete(id)); };
/** The detail fetched for `id` in the last 30 s, if any — read-only, never fetches. */
export const recentDetail = (id: number): CredentialDetail | undefined => {
  ensureSessionCaches();
  const hit = recentDetails.get(id);
  if (!hit) return undefined;
  if (Date.now() - hit.at > DETAIL_REUSE_MS) { recentDetails.delete(id); return undefined; }
  // Critical / locked credentials change state through approvals and OTP: always fetch those fresh.
  if (hit.d.locked || hit.d.protected) return undefined;
  return hit.d;
};

const vaultPath = (critical: boolean) => (critical ? '/critical-vault' : '/normal-vault');

/** An unlock-flow answer carries the credential's detail (with_detail=1): keep it as just fetched,
 *  so the dialog's reload right after (and a duplicate one) reads it instead of a second request. */
function keepDetail<R extends { detail?: CredentialDetail }>(r: R): R {
  const d = r?.detail;
  if (d && typeof d.id === 'number') {
    const at = Date.now();
    justFetched.set(d.id, { d, at });
    recentDetails.set(d.id, { d, at });
  }
  return r;
}

/* ── A write and the list page in one request ──
   The list page on screen (My / Team / Critical Vault) registers its list query and how to show
   a list answer. A save, edit or move-to-bin sends that query as `_list`; the API answers with the
   refreshed page in `list` — the same answer as the list GET — so the page shows it instead of
   reloading with a second request. If the page's query changed while the write was on the wire,
   the answer is not used and the page reloads as before. */
export interface ListSync {
  critical: boolean; query: () => Q; apply: (r: ListResponse<CredentialRow>) => void;
  /** The badge counts on screen for exactly this query, if any: sent as `_list_tabs` so the server
      can work out the counts after the write instead of counting the whole vault again. */
  tabs?: () => Record<string, number> | null | undefined;
}
let listSync: ListSync | null = null;
let listSyncedAt = 0;
/** Register the list on screen; returns the unregister function (for a useEffect cleanup). */
export function setListSync(s: ListSync): () => void {
  listSync = s;
  return () => { if (listSync === s) listSync = null; };
}
/** True once after a write already handed its refreshed list page to the page: skip the reload. */
export function takeListSynced(): boolean {
  const v = listSyncedAt > 0 && Date.now() - listSyncedAt < 15_000;
  listSyncedAt = 0;
  return v;
}
function listQueryNow(): { key: string; q: Q } | null {
  if (!listSync) return null;
  const q: Q = { vault: listSync.critical ? 'critical' : 'normal', ...listSync.query(), tz: viewerTz() };
  Object.keys(q).forEach(k => { if (q[k] === null || q[k] === undefined || q[k] === '') delete q[k]; });
  return { key: JSON.stringify(q), q };
}
function withList(body: Loose | FormData | undefined, sent: { key: string } ): Loose | FormData | undefined {
  listSyncedAt = 0;
  const l = listQueryNow();
  if (!l) return body;
  sent.key = l.key;
  const tabs = listSync?.tabs?.() ?? null;
  if (body instanceof FormData) {
    body.append('_list', l.key);
    if (tabs) body.append('_list_tabs', JSON.stringify(tabs));
    return body;
  }
  return { ...(body ?? {}), _list: l.q, ...(tabs ? { _list_tabs: tabs } : {}) };
}
function applyList<R>(r: R, sent: { key: string }): R {
  const list = (r as { list?: ListResponse<CredentialRow> })?.list;
  const now = listQueryNow();
  if (list && listSync && sent.key && now?.key === sent.key) {
    listSync.apply(rememberRows(list));
    listSyncedAt = Date.now();
  }
  return r;
}
/** send() for a write that may bring the list page back (see ListSync). */
function sendWithList<T>(method: 'post' | 'put' | 'delete', path: string, body?: Loose | FormData): Promise<T> {
  const sent = { key: '' };
  return send<T>(method, path, withList(body, sent)).then(r => applyList(r, sent));
}

export const cvApi = {
  meta: (fresh = false): Promise<Meta> => {
    ensureSessionCaches();
    if (!metaCache || fresh) metaCache = get<{ data: Meta }>('/meta').then(r => (metaReady = r.data)).catch(e => { metaCache = null; throw e; });
    return metaCache;
  },
  /** The cached /meta if it has already arrived for this session, else null. */
  peekMeta: (): Meta | null => { ensureSessionCaches(); return metaReady; },
  approvers: (q?: string) => get<{ data: Loose }>('/critical-vault/approvers', { q }).then(r => r.data),
  newAuthenticator: (label?: string) => send<{ data: { secret: string; secret_display: string; otpauth_uri: string; works_with: string } }>('post', '/critical-vault/two-step/google/new', { label }).then(r => r.data),
  verifyAuthenticator: (secret: string, code: string) => send<{ message: string; data: { method: 'google'; verified: boolean } }>('post', '/critical-vault/two-step/google/verify', { secret, code }),
  emailSetupSend: (email: string, label?: string) => send<{ message: string; data: { token: string; sent_to: string; expires_in: number; resend_in: number } }>('post', '/critical-vault/two-step/email/send', { email, label }).then(r => r.data),
  emailSetupVerify: (token: string, code: string) => send<{ message: string; data: { token: string; email: string; sent_to: string } }>('post', '/critical-vault/two-step/email/verify', { token, code }).then(r => r.data),
  generatePassword: (opts: Loose = {}) => send<{ data: { password: string; bits: number; level: string; strength_level: number; meets_policy: boolean; policy_minimum: string } }>('post', '/generate-password', opts).then(r => r.data),
  dashboard: (range = 14) => get<{ data: Loose }>('/dashboard', { range, tz: viewerTz() }).then(r => r.data),

  list: (q: Q) => get<ListResponse<CredentialRow> & { member: Loose | null }>('/credentials', { ...q, tz: viewerTz() }).then(rememberRows),
  vaultList: (critical: boolean, q: Q) => get<ListResponse<CredentialRow> & { member: Loose | null }>(`${vaultPath(critical)}/credentials`, { ...q, tz: viewerTz() }).then(rememberRows),
  nextCode: (critical = false) => fetchNextCode(critical),
  /** Start the Add form's next-code read early (no result needed; nextCode() then reuses it). */
  prefetchNextCode: (critical = false) => { fetchNextCode(critical).catch(() => {}); },
  /** `reuseMs`: hand back a detail fetched for this id within that many ms (no write since) instead of fetching again. */
  show: (id: number, reuseMs = 0): Promise<CredentialDetail> => {
    const hit = justFetched.get(id);
    if (reuseMs > 0 && hit && Date.now() - hit.at <= reuseMs) return Promise.resolve(hit.d);
    return get<{ data: CredentialDetail }>(`/credentials/${id}`).then(r => {
      const at = Date.now();
      recentDetails.set(id, { d: r.data, at });
      justFetched.set(id, { d: r.data, at });
      return r.data;
    });
  },
  /** show() that also brings the first activity page when the credential is not locked (the
   *  details drawer), so the drawer does not read it with a second request after the detail. */
  showWithActivity: (id: number): Promise<{ detail: CredentialDetail; activity: { data: AuditEvent[]; meta: PageMeta } | null }> =>
    get<{ data: CredentialDetail; activity?: { data: AuditEvent[]; meta: PageMeta } }>(`/credentials/${id}`, { with_activity: 1 }).then(r => {
      const at = Date.now();
      recentDetails.set(id, { d: r.data, at });
      justFetched.set(id, { d: r.data, at });
      return { detail: r.data, activity: r.activity ?? null };
    }),
  // `light`: the server answers with just id / code / name / vault / type / scope / risk / updated_at
  // (+ health on update) instead of rebuilding the full detail — for callers that reload their list anyway.
  // These three also bring back the list page on screen when one is registered (setListSync).
  create: (body: Loose | FormData, critical = false, light = false) => forgetNextCodes(sendWithList<{ data: CredentialDetail; message: string }>('post', `${vaultPath(critical)}/credentials${light ? '?light=1' : ''}`, body)),
  update: (id: number, body: Loose | FormData, critical = false, light = false) => forgetDetail(id, body instanceof FormData
    ? sendWithList<{ data: CredentialDetail; message: string }>('post', `${vaultPath(critical)}/credentials/${id}${light ? '?light=1' : ''}`, body)
    : sendWithList<{ data: CredentialDetail; message: string }>('put', `${vaultPath(critical)}/credentials/${id}${light ? '?light=1' : ''}`, body)),
  remove: (id: number, critical = false) => forgetDetail(id, sendWithList<{ message: string; data: { id: number; purges_at?: string; removed_share?: boolean } }>('delete', `${vaultPath(critical)}/credentials/${id}`)),
  reveal: (id: number, action: 'reveal' | 'copy', field?: string) => send<{ data: { field: string; label: string; value: string; hide_after_seconds: number; clear_clipboard_after: number } }>('post', `/credentials/${id}/reveal`, { action, field }).then(r => r.data),
  event: (id: number, action: 'view' | 'launch' | 'copy', field?: string) => send('post', `/credentials/${id}/events`, { action, field }),
  activity: (id: number, page = 1) => get<{ data: AuditEvent[]; meta: PageMeta }>(`/credentials/${id}/activity`, { page }),
  attachment: (id: number, key: string) => download('get', `/credentials/${id}/attachments/${key}`),

  recipients: (q?: string) => get<{ data: { users: Loose[]; teams: Loose[] } }>('/share-recipients', { q }).then(r => r.data),
  share: (id: number, body: Loose) => forgetDetail(id, send<{ data: ShareRow & { mail?: ShareMail }; message: string }>('post', `/credentials/${id}/shares`, body)),
  sharedByMe: (q: Q) => get<ListResponse<ShareRow>>('/shares', q),
  revoke: (shareId: number) => { recentDetails.clear(); return send<{ data: ShareRow; message: string }>('delete', `/shares/${shareId}`).finally(() => recentDetails.clear()); },

  departments: (q?: string) => get<{ data: Loose }>('/team/departments', { q }).then(r => r.data),
  department: (id: number) => get<{ data: Loose }>(`/team/departments/${id}`).then(r => r.data),
  organisation: () => get<{ data: Loose }>('/team/organisation').then(r => r.data),

  // The unlock dialog's actions bring the credential's detail back with them (keepDetail), and the
  // list page on screen with it (sendWithList): its reload after the action is then skipped.
  requestAccess: (credId: number, body: { reason?: string; duration_minutes?: number }) => sendWithList<{ data: AccessRequestRow; message: string; detail?: CredentialDetail }>('post', `/critical-vault/credentials/${credId}/access-requests?with_detail=1`, body).then(keepDetail),
  requests: (q: Q) => get<ListResponse<AccessRequestRow>>('/critical-vault/access-requests', q),
  request: (id: number) => get<{ data: AccessRequestRow }>(`/critical-vault/access-requests/${id}`).then(r => r.data),
  approve: (id: number, note?: string) => send<{ data: AccessRequestRow; message: string }>('post', `/critical-vault/access-requests/${id}/approve`, { note }),
  raiseManager: (id: number) => sendWithList<{ data: AccessRequestRow; message: string; detail?: CredentialDetail }>('post', `/critical-vault/access-requests/${id}/raise-manager?with_detail=1`, {}).then(keepDetail),
  reject: (id: number, note?: string) => send<{ data: AccessRequestRow; message: string }>('post', `/critical-vault/access-requests/${id}/reject`, { note }),
  cancel: (id: number, withDetail = false) => sendWithList<{ data: AccessRequestRow; message: string; detail?: CredentialDetail }>('post', `/critical-vault/access-requests/${id}/cancel${withDetail ? '?with_detail=1' : ''}`, {}).then(keepDetail),
  sendOtp: (id: number) => send<{ data: { sent_to: string; expires_in: number; resend_in: number }; message: string }>('post', `/critical-vault/access-requests/${id}/send-otp`, {}),
  verifyOtp: (id: number, code: string) => sendWithList<{ data: AccessRequestRow; message: string; detail?: CredentialDetail }>('post', `/critical-vault/access-requests/${id}/verify-otp?with_detail=1`, { code }).then(keepDetail),
  lock: (id: number) => sendWithList<{ data: AccessRequestRow; message: string }>('post', `/critical-vault/access-requests/${id}/lock`, {}),

  health: (q: Q) => get<{ data: HealthIssue[]; tabs: Record<string, number>; meta: PageMeta; summary: Loose }>('/health', q),

  audit: (q: Q) => get<{ data: AuditEvent[]; groups?: AuditGroup[]; tabs: Record<string, number>; meta: PageMeta; summary: Loose }>('/audit-logs', { ...q, tz: viewerTz() }),
  auditExport: (q: Q) => download('get', '/audit-logs/export', undefined, { ...q, tz: viewerTz() }),

  importSample: (format: 'xlsx' | 'csv', type?: string) => download('get', '/imports/sample', undefined, { format, type }),
  importTypes: () => get<{ data: ImportType[]; meta: { formats: Record<string, string>; max_rows: number; max_mb: number } }>('/imports/types'),
  importPreviewTyped: (type: string, file: File) => {
    const fd = new FormData(); fd.append('type', type); fd.append('file', file);
    return send<{ data: TypedImportPreview }>('post', '/imports/preview', fd).then(r => r.data);
  },
  importPreview: (file: File) => {
    const fd = new FormData(); fd.append('file', file);
    return send<{ data: ImportPreview }>('post', '/imports/preview', fd).then(r => r.data);
  },
  importRun: (body: { token: string; rows: number[]; duplicates: 'skip' | 'copy'; scope?: string; department_id?: number }) => forgetNextCodes(send<{ data: TransferRow; message: string }>('post', '/imports', body)),
  imports: (page = 1, perPage?: number, q?: string) => get<{ data: TransferRow[]; meta: PageMeta }>('/imports', { page, per_page: perPage, q: q || undefined }),
  backup: (body: Loose) => download('post', '/backups', body),
  backups: (mine = false, page = 1, perPage?: number, q?: string) => get<{ data: TransferRow[]; meta: PageMeta; scopes: Loose[]; columns: Loose; lock_note: string }>('/backups', { mine: mine ? 1 : undefined, page, per_page: perPage, q: q || undefined }),
  exportPreview: (sel: ExportSelection) => get<{ data: Loose }>('/exports/preview', sel).then(r => r.data),
  exportRun: (body: Loose) => download('post', '/exports', body),
  exports: (page = 1) => get<{ data: TransferRow[]; meta: PageMeta }>('/exports', { page }),

  bin: (q: Q) => get<ListResponse<BinRow> & { summary: Loose; purged: number; counts: Record<BinVault | 'total', BinCounts> }>('/recycle-bin', { ...q, tz: viewerTz() }),
  restore: (id: number) => send<{ message: string }>('post', `/recycle-bin/${id}/restore`, {}),
  purge: (id: number) => send<{ message: string }>('delete', `/recycle-bin/${id}`, { confirm: true }),
  binRetention: (days?: number) => get<{ data: BinRetention }>('/recycle-bin/retention', { days }).then(r => r.data),
  saveBinRetention: (days: number, confirmPurge = false) => send<{ message: string; data: { vault: BinVault; days: number; purged: number } }>(
    'put', '/recycle-bin/retention', { days, vault: 'normal', ...(confirmPurge ? { confirm_purge: true } : {}) }),
  emptyBin: (vault: BinVault | 'all' = 'all') => send<{ message: string }>('delete', '/recycle-bin', { confirm: true, vault }),
};

export const CV_ROUTES = {
  dashboard: '/credentials-vault/dashboard',
  health: '/credentials-vault/password-health',
  myVault: '/credentials-vault/my-vault',
  teamVault: '/credentials-vault/team-vault',
  critical: '/credentials-vault/critical-vault',
  requests: '/credentials-vault/access-requests',
  importRecovery: '/credentials-vault/import-recovery',
  audit: '/credentials-vault/audit-logs',
  bin: '/credentials-vault/recycle-bin',
} as const;
