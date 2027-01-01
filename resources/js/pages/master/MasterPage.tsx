import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Card, CardBody, Row, Col, Button, Modal, ModalBody, Spinner,
} from 'reactstrap';
import api from '../../api';
import Tooltip from '../../components/ui/Tooltip';
import MasterPlaceholder from '../MasterPlaceholder';
import TableFooter from '../../components/ui/TableFooter';
import { Shimmer } from '../../components/ui/Shimmer';
import {
  MasterPage as KitPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterToolbarTitle, MasterTabs, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterIcon,
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterPopupEmpty, MasterChoices, MasterChoice, MasterTimeline, MasterTimelineItem,
  MasterFormGrid, MasterField, MasterFieldNote, MasterInput, MasterTextarea, MasterSelectField, MasterDateField,
  MkSr, MkCode, MkEntity, MkPerson, MkLine, MkTag, MkStars, MkId, MkPill, MkClip, MkDash, MkTwoLine, MkActions, MkAction, MkSwitch,
  type MasterColumn, type MkTone,
} from '../../components/master-kit';
import InlineSublist from '../../components/ui/InlineSublist';
import DeleteConfirmModal from '../../components/ui/DeleteConfirmModal';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { getMasterConfig, masterEndpoint, normalizeOpts, type FieldDef, type MasterConfig } from './masterConfigs';
import { MasterSelect, MasterFileInput, MasterFormStyles, MasterSavingLock } from './masterFormKit';
import { MasterSelectMenuClass } from '../../components/ui/MasterSelect';
import { resolveFileUrl } from '../../utils/resolveFileUrl';
import { bustAllMasterBundles } from '../../utils/bustMasterBundles';
import '../../../css/master.css';
import '../p2p/p2p-common.css';
import '../p2p/purchase-management/order/po-list/order.css';
import '../inventory-management/warehouse/warehouse-master.css';
import MasterBackButton from '../../components/ui/MasterBackButton';

const MP_TTL_MS = 60 * 1000;
const MP_STORE_KEY = 'cbc_mp_pages';
const MP_STORE_MAX = 40;
/* These four have always loaded whole and paged in the browser. */
const MP_CLIENT_MASTERS = ['designations', 'roles', 'kpis', 'departments'];
/* BROWSER SEARCH, without making the list heavier to open.
   Every other master OPENS with its ordinary 10-row server page - the small,
   cached, hover-warmed request it has always made. Only when someone starts
   typing in the search box is the whole list fetched, once, in the background;
   when it lands the page switches to filtering in the browser and no further
   keystroke costs a request. Until it lands (and if it fails) search goes to
   the server exactly as before. The switch lasts for that visit only, so the
   next open is the 10-row page again.

   Which masters qualify:
   - the ones named here, known to be small: Geography (countries 249 rows,
     state_codes, address_types), Shipment & Export and conditions (~100 rows
     each), organization_types (it has no server search schema, so the server
     ignored q), and holiday_groups (own endpoint, where the unpaged call is
     the whole list - the same call the HR Holiday page and the employee form
     already make);
   - any other generic /master/{slug} master whose first page reported no more
     than MP_SMALL_MAX rows in all. One that has grown past it (HSN codes, a
     vendor directory, the exchange rate log; states has 5k+) stays on server
     search. 200: Assets, the heaviest rows among them, is 5.8 KB gzipped at
     151 rows. */
const MP_BROWSER_SEARCH = ['countries', 'state_codes', 'port_of_loading', 'port_of_discharge', 'incoterms', 'organization_types', 'address_types', 'conditions', 'holiday_groups'];
const MP_SMALL_MAX = 200;
const mpPages = new Map<string, { body: any; ts: number }>();
const mpInflight = new Map<string, Promise<any>>();
let mpEpoch = 0;

try {
  const saved = JSON.parse(sessionStorage.getItem(MP_STORE_KEY) || '[]');
  const tok = localStorage.getItem('cbc_token') || '';
  if (tok && Array.isArray(saved)) {
    for (const [k, body] of saved) {
      try { if (JSON.parse(JSON.parse(k)[0])[0] === tok) mpPages.set(k, { body, ts: 0 }); } catch { /* skip */ }
    }
  }
} catch { /* ignore */ }

let mpSaveTimer: number | undefined;
const mpPersist = () => {
  window.clearTimeout(mpSaveTimer);
  mpSaveTimer = window.setTimeout(() => {
    try {
      const entries = [...mpPages.entries()].slice(-MP_STORE_MAX).map(([k, v]) => [k, v.body]);
      sessionStorage.setItem(MP_STORE_KEY, JSON.stringify(entries));
    } catch { try { sessionStorage.removeItem(MP_STORE_KEY); } catch { /* ignore */ } }
  }, 300);
};
const mpStore = (key: string, body: any) => {
  mpPages.delete(key);
  mpPages.set(key, { body, ts: Date.now() });
  while (mpPages.size > MP_STORE_MAX) mpPages.delete(mpPages.keys().next().value as string);
  mpPersist();
};

api.interceptors.response.use(res => {
  const m = (res.config?.method || 'get').toLowerCase();
  if (m !== 'get' && m !== 'head' && m !== 'options') {
    mpPages.clear(); mpInflight.clear(); mpEpoch++;
    window.clearTimeout(mpSaveTimer);
    try { sessionStorage.removeItem(MP_STORE_KEY); } catch { /* ignore */ }
  }
  return res;
});

const mpCtx = () => {
  try {
    const uid = JSON.parse(localStorage.getItem('cbc_user') || 'null')?.id ?? '';
    return JSON.stringify([localStorage.getItem('cbc_token') || '', localStorage.getItem(`cbc_selected_branch_id_${uid}`) || '']);
  } catch { return ''; }
};

const mpFetchPage = (key: string, url: string, params: Record<string, any>): Promise<any> => {
  const running = mpInflight.get(key);
  if (running) return running;
  const epoch = mpEpoch;
  const p = api.get(url, { params }).then(r => {
    const body: any = r.data ?? {};
    if (epoch === mpEpoch) mpStore(key, body);
    return body;
  }).finally(() => { if (mpInflight.get(key) === p) mpInflight.delete(key); });
  mpInflight.set(key, p);
  return p;
};

export function prefetchMasterPage(slug: string): void {
  const cfg = getMasterConfig(slug);
  if (!cfg || !localStorage.getItem('cbc_token')) return;
  const params = MP_CLIENT_MASTERS.includes(cfg.slug)
    ? {}
    : { per_page: 10, page: 1, status_tab: undefined, q: undefined, tz: undefined };
  const key = JSON.stringify([mpCtx(), masterEndpoint(cfg), params]);
  const hit = mpPages.get(key);
  if (hit && Date.now() - hit.ts < MP_TTL_MS) return;
  mpFetchPage(key, masterEndpoint(cfg), params).catch(() => {});
}


const MP_KC_TONES = ['teal', 'sky', 'amber', 'rose', 'green', 'violet'] as const;
type MpKpi = { key: string; label: string; icon: string; value: ReactNode; sub?: string; tone?: typeof MP_KC_TONES[number] | "slate" };
function MpKpiCards({ items }: { items: MpKpi[] }) {
  return (
    <div className="mp-kc-row">
      {items.map((k, i) => (
        <div key={k.key} className={`mp-kc mp-kc--${k.tone ?? MP_KC_TONES[i % MP_KC_TONES.length]}`}>
          <span className="mp-kc__glow" />
          <div className="mp-kc__top">
            <span className="mp-kc__ico"><i className={k.icon} /></span>
            <b className="mp-kc__n">{typeof k.value === 'number' ? k.value.toLocaleString() : k.value}</b>
          </div>
          <span className="mp-kc__l">{k.label}</span>
          {k.sub && <small className="mp-kc__s">{k.sub}</small>}
        </div>
      ))}
    </div>
  );
}

function createdDateText(raw: unknown): string {
  if (!raw) return '';
  const d = new Date(String(raw));
  if (isNaN(d.getTime())) return '';
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const y = d.getFullYear();
  const mon = months[d.getMonth()];
  return [`${dd}-${mon}-${y}`, `${dd} ${mon} ${y}`, `${dd}/${mm}/${y}`, `${dd}-${mm}-${y}`, `${y}-${mm}-${dd}`].join(' | ');
}

type MpStatusTab = 'all' | 'active' | 'inactive';
const mpStatusOf = (row: any): 'active' | 'inactive' =>
  String(row?.status ?? '').trim().toLowerCase() === 'inactive' ? 'inactive' : 'active';
const mpPlural = (w: string) =>
  /[^aeiou]y$/i.test(w) ? w.slice(0, -1) + 'ies'
  : /(s|x|z|ch|sh)$/i.test(w) ? w + 'es'
  : w + 's';
const mpSvg = (d: ReactNode) => (
  <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const MP_STATUS_TABS: Array<{ key: MpStatusTab; label: string; icon: ReactNode }> = [
  { key: 'all', label: 'All', icon: mpSvg(<><rect x="4" y="2" width="16" height="20" rx="1.5" /><line x1="4" y1="8" x2="20" y2="8" /><line x1="4" y1="14" x2="20" y2="14" /></>) },
  { key: 'active', label: 'Active', icon: mpSvg(<><circle cx="12" cy="12" r="9" /><polyline points="8.5 12.5 11 15 15.5 9.5" /></>) },
  { key: 'inactive', label: 'Inactive', icon: mpSvg(<><circle cx="12" cy="12" r="9" /><line x1="6" y1="18" x2="18" y2="6" /></>) },
];

const MP_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** dd-Mmm-yyyy, or '' when empty / not a date. */
const mpDate = (raw: unknown): string => {
  if (raw == null || raw === '') return '';
  const d = new Date(String(raw));
  return isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}-${MP_MONTHS[d.getMonth()]}-${d.getFullYear()}`;
};

/** Loading rows in the list's own columns. */
function MpTableSkeleton({ columns, rows }: { columns: MasterColumn<any>[]; rows: number }) {
  const cols: MasterColumn<number>[] = columns.map(c => ({ ...c, render: () => <Shimmer width={c.key === '__sr' ? 26 : '70%'} height={c.key === '__sr' ? 26 : 12} /> }));
  return <div aria-busy="true" aria-label="Loading"><MasterTable columns={cols} rows={Array.from({ length: rows }, (_, i) => i)} rowKey={n => n} empty="" /></div>;
}

export default function MasterPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const cfg = slug ? getMasterConfig(slug) : null;

  if (!cfg) return <MasterPlaceholder />;

  return <MasterPageInner key={cfg.slug} cfg={cfg} navigate={navigate} />;
}

/** The Master page's own Add form, opened on its own from a "+" button in another popup
 *  (Product / Service / Supplier forms). Same form, fields, validation and save as the Master page. */
export function MasterQuickAddForm({ slug, defaults, className, onClose, onSaved }: {
  slug: string;
  defaults?: Record<string, string>;
  /** Extra class on the modal, for the opening screen's own tweaks (e.g. width). */
  className?: string;
  onClose: () => void;
  onSaved: (row: Record<string, unknown>) => void;
}) {
  const navigate = useNavigate();
  const cfg = getMasterConfig(slug);
  if (!cfg) return null;
  return <MasterPageInner key={cfg.slug} cfg={cfg} navigate={navigate} quick={{ defaults, className, onClose, onSaved }} />;
}

function MasterPageInner({
  cfg,
  navigate,
  quick,
}: {
  cfg: MasterConfig;
  navigate: ReturnType<typeof useNavigate>;
  /** Set: render only the Add form (see MasterQuickAddForm). */
  quick?: { defaults?: Record<string, string>; className?: string; onClose: () => void; onSaved: (row: Record<string, unknown>) => void };
}) {
  const { user, refresh } = useAuth();
  const backTo    = cfg.parent?.path ?? '/master';
  const backLabel = cfg.parent ? 'Back' : 'Back to Master list';
  useEffect(() => {
    if (!quick) refresh({ maxAgeMs: 60000 });
  }, [cfg.slug]);
  const toast = useToast();
  const [records, setRecords] = useState<any[]>([]);
  const [refData, setRefData] = useState<Record<string, any[]>>({});
  const [apiOpts, setApiOpts] = useState<Record<string, any[]>>({});
  const [loading, setLoading] = useState(false);

  const isSuperAdmin = user?.user_type === 'super_admin';
  const fullSlug = cfg.perm ?? `master.${cfg.slug}`;
  const modulePerm = user?.permissions?.[fullSlug];
  const permitsAdd = isSuperAdmin || !!modulePerm?.can_add;

  const caps = useMemo(() => ({
    view:   isSuperAdmin || !!modulePerm?.can_view,
    add:    !cfg.lockedFixed && (isSuperAdmin || !!modulePerm?.can_add),
    edit:   isSuperAdmin || !!modulePerm?.can_edit,
    delete: false,
    export: isSuperAdmin || !!modulePerm?.can_export,
    import: isSuperAdmin || !!modulePerm?.can_import,
  }), [isSuperAdmin, modulePerm?.can_view, modulePerm?.can_add, modulePerm?.can_edit, modulePerm?.can_export, modulePerm?.can_import, cfg.lockedFixed]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [viewOnly, setViewOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [apiAutogen, setApiAutogen] = useState<Record<string, string>>({});
  const [searchInput, setSearchInput] = useState('');
  const CLIENT_MASTERS = MP_CLIENT_MASTERS;
  /* True once the whole list has been fetched for searching (see
     MP_BROWSER_SEARCH). Per visit: this component is keyed by slug, so the
     next open starts on the 10-row server page again. */
  const [browserMode, setBrowserMode] = useState(false);
  const serverPaged = !CLIENT_MASTERS.includes(cfg.slug) && !browserMode;
  /** Rows in the whole master, read off the last UNFILTERED server page (the
   *  all-tabs count when it has status tabs); null until known. */
  const wholeTotal = useRef<number | null>(null);
  /** The whole-list fetch for browser search has been started (once per visit). */
  const fullWanted = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []);
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(10);
  const [totalRows, setTotalRows] = useState(0);
  const [serverCounts, setServerCounts] = useState<{ all: number; active: number; inactive: number } | null>(null);
  const [kpiRows, setKpiRows] = useState<any[] | null>(null);
  const [kpiTick, setKpiTick] = useState(0);
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    if (!serverPaged) { setDebouncedSearch(searchInput.trim()); return; }
    const t = window.setTimeout(() => { setDebouncedSearch(searchInput.trim()); setPage(0); }, 350);
    return () => window.clearTimeout(t);
  }, [searchInput, serverPaged]);

  useEffect(() => { setPage(0); setTotalRows(0); }, [cfg.slug]);
  const [roleTab, setRoleTab] = useState<'all' | 'primary' | 'ancillary'>('all');
  const [statusTab, setStatusTab] = useState<MpStatusTab>('all');
  const [tabShimmer, setTabShimmer] = useState(false);
  const tabShimTimer = useRef<number | undefined>(undefined);
  const flashTabShimmer = () => {
    setTabShimmer(true);
    window.clearTimeout(tabShimTimer.current);
    tabShimTimer.current = window.setTimeout(() => setTabShimmer(false), 350);
  };
  const switchStatusTab = (k: MpStatusTab) => {
    if (k === statusTab) return;
    setStatusTab(k);
    if (serverPaged) setPage(0);
    flashTabShimmer();
  };
  useEffect(() => () => window.clearTimeout(tabShimTimer.current), []);

  /* First keystroke on a master that qualifies for browser search: fetch the
     whole list once, in the background. The table keeps showing what it has
     and search keeps going to the server meanwhile; when the list lands the
     page switches to filtering it locally. Opening the list never does this,
     so its load time is the 10-row page's, as before. A generic master
     qualifies by its row count; one with its own endpoint only if named,
     since only /master/{slug} is known to return the whole list unpaged. */
  useEffect(() => {
    if (!serverPaged || fullWanted.current || !searchInput.trim()) return;
    if (!MP_BROWSER_SEARCH.includes(cfg.slug)) {
      if (cfg.endpoint) return;
      const all = wholeTotal.current;
      if (all === null || all > MP_SMALL_MAX) return;
    }
    fullWanted.current = true;
    const url = masterEndpoint(cfg);
    mpFetchPage(JSON.stringify([mpCtx(), url, {}]), url, {})
      .then(body => { if (aliveRef.current && Array.isArray(body)) setBrowserMode(true); })
      .catch(() => { /* server search carries on */ });
  }, [searchInput, serverPaged, loading, cfg]);
  const hasStatus =cfg.slug !== 'roles' && cfg.fields.some(ff => ff.n === 'status');
  const statusOpts = ((cfg.fields.find(ff => ff.n === 'status') as any)?.opts ?? [])
    .map((o: any) => String(typeof o === 'object' ? o?.value : o).trim().toLowerCase());
  const extraStatuses = statusOpts.includes('active') && statusOpts.some((o: string) => o !== 'active' && o !== 'inactive');
  const tabStatusOf = (row: any): 'active' | 'inactive' => extraStatuses
    ? (String(row?.status ?? '').trim().toLowerCase() === 'active' ? 'active' : 'inactive')
    : mpStatusOf(row);
  const bumpCounts = (row: any, by: 1 | -1) => setServerCounts(c => c && ({
    ...c,
    all: Math.max(0, c.all + by),
    [tabStatusOf(row)]: Math.max(0, c[tabStatusOf(row)] + by),
  }));
  const matchesStatusTab = (row: any) => !hasStatus || statusTab === 'all' || tabStatusOf(row) === statusTab;
  // A master whose status is exactly Active / Inactive shows it as a switch in
  // the Actions column instead of a Status column. One with further statuses
  // (Under Repair, Superseded, …) keeps its column.
  const statusSwitch = statusOpts.length === 2 && statusOpts.includes('active') && statusOpts.includes('inactive');
  const [togglingIds, setTogglingIds] = useState<Set<number>>(() => new Set());
  const toggleStatusRef = useRef<(row: any) => void>(() => {});
  toggleStatusRef.current = async (row: any) => {
    if (togglingIds.has(row.id)) return;
    const makeActive = tabStatusOf(row) !== 'active';
    const rawOpts = ((cfg.fields.find(ff => ff.n === 'status') as any)?.opts ?? []).map((o: any) => String(typeof o === 'object' ? o?.value : o));
    const target = rawOpts.find((o: string) => o.trim().toLowerCase() === (makeActive ? 'active' : 'inactive'));
    if (!target) return;
    // A master with its own endpoint validates the whole record, so it gets
    // the row's own values back with only the status changed.
    const body: Record<string, any> = { status: target };
    if (cfg.endpoint) {
      for (const f of cfg.fields) {
        if (f.n && f.n !== 'status' && f.t !== 'file') body[f.n] = row[f.n] ?? null;
      }
    }
    setTogglingIds(prev => new Set(prev).add(row.id));
    try {
      const { data } = await api.put(`${masterEndpoint(cfg)}/${row.id}`, body);
      const next = { ...row, ...data };
      if (tabStatusOf(row) !== tabStatusOf(next)) { bumpCounts(row, -1); bumpCounts(next, 1); }
      setRecords(prev => (matchesStatusTab(next) ? prev.map(r => r.id === row.id ? next : r) : prev.filter(r => r.id !== row.id)));
      if (serverPaged && !matchesStatusTab(next)) setTotalRows(t => Math.max(0, t - 1));
      bustAllMasterBundles();
      setKpiTick(t => t + 1);
      toast.success(makeActive ? 'Activated' : 'Deactivated', `${cfg.titleSingular || cfg.title} marked ${makeActive ? 'Active' : 'Inactive'}`);
    } catch (err: any) {
      toast.error('Error', err?.response?.data?.message || 'Failed to change the status.');
    } finally {
      setTogglingIds(prev => { const n = new Set(prev); n.delete(row.id); return n; });
    }
  };
  const [kpiRoleFilter, setKpiRoleFilter] = useState<string>('all');
  const [kpiTargetFilter, setKpiTargetFilter] = useState<string>('all');
  const [kpiPriorityFilter, setKpiPriorityFilter] = useState<string>('all');

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [auditOpen, setAuditOpen] = useState(false);
  const [auditTarget, setAuditTarget] = useState<any | null>(null);
  const [treeOpen, setTreeOpen] = useState(false);
  const [treeTarget, setTreeTarget] = useState<any | null>(null);

  const [sublistValues, setSublistValues] = useState<Record<string, any[]>>({});
  const [radioValues, setRadioValues] = useState<Record<string, string>>({});

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const clearFieldError = (name: string) => {
    setFieldErrors(prev => {
      if (!prev[name]) return prev;
      const n = { ...prev };
      delete n[name];
      return n;
    });
  };
  const ownershipCols = useMemo<{ key: string; label: string }[]>(() => {
    if (!user?.user_type) return [];
    return [{ key: '__creator', label: 'Created By' }];
  }, [user?.user_type]);

  const refSlugs = useMemo(() => {
    const set = new Set<string>();
    for (const f of cfg.fields) if (f.ref) set.add(f.ref);
    return [...set];
  }, [cfg]);

  const sectionedFields = useMemo(() => {
    const groups: { sec: string | null; fields: FieldDef[] }[] = [];
    let current: { sec: string | null; fields: FieldDef[] } = { sec: null, fields: [] };
    groups.push(current);
    for (const f of cfg.fields) {
      if (f.sec) {
        current = { sec: f.sec, fields: [] };
        groups.push(current);
      } else {
        current.fields.push(f);
      }
    }
    if (groups[0].sec == null && groups[0].fields.length === 0) groups.shift();
    return groups;
  }, [cfg]);

  const nonSecFieldCount = useMemo(
    () => cfg.fields.filter(f => !f.sec).length,
    [cfg]
  );
  const modalSize: 'lg' | 'xl' | undefined =
    nonSecFieldCount <= 4 ? undefined : nonSecFieldCount <= 9 ? 'lg' : 'xl';
  const defaultFieldSpan: number =
    modalSize === undefined ? (quick && cfg.slug === 'uom' ? 6 : 12) : modalSize === 'lg' ? 6 : 4;
  // Kit popup: up to 4 fields in one column (narrow), up to 9 in two (medium), more in three (wide).
  const popupSize = modalSize === undefined ? 'narrow' : modalSize === 'lg' ? 'medium' : 'wide';
  const popupCols = (12 / defaultFieldSpan) as 1 | 2 | 3;

  const labelFieldForRef = (refSlug: string, fallback?: string): string => {
    const f = cfg.fields.find(ff => ff.ref === refSlug);
    if (f?.refL) return f.refL;
    if (fallback) return fallback;
    return 'name';
  };

  const resolveRefLabel = (refSlug: string, refLabel: string | undefined, value: any): string => {
    if (value == null || value === '') return '';
    const rows = refSlug === cfg.slug ? records : (refData[refSlug] || []);
    const row = rows.find(r => String(r.id) === String(value))
      ?? (rowRefData[refSlug] || []).find(r => String(r.id) === String(value));
    if (!row) return String(value ?? '');
    const lf = refLabel || labelFieldForRef(refSlug);
    return String(row[lf] ?? value);
  };

  const refFieldsFor = useCallback((slug: string): string => {
    const set = new Set<string>(['id', 'status', 'name']);
    for (const f of cfg.fields) {
      if (f.ref !== slug) continue;
      if (f.refL) set.add(f.refL);
      if (f.refLFmt) for (const m of f.refLFmt.matchAll(/\{(\w+)\}/g)) set.add(m[1]);
      const cascade = (f as any).cascadeFrom as string | undefined;
      if (cascade) set.add(cascade);
    }
    return [...set].join(',');
  }, [cfg]);

  const rowRefData = useMemo(() => {
    const out: Record<string, any[]> = {};
    for (const f of cfg.fields) {
      if (!f.ref || !f.refRow) continue;
      const seen = new Map<string, any>();
      for (const r of out[f.ref] ?? []) seen.set(String(r.id), r);
      for (const r of records) {
        const o = r?.[f.refRow];
        if (o && o.id != null) seen.set(String(o.id), o);
      }
      out[f.ref] = [...seen.values()];
    }
    return out;
  }, [records, cfg]);

  const deferredRefSlugs = useMemo(() => refSlugs.filter(s =>
    cfg.fields.filter(f => f.ref === s).every(f => !!f.refRow || !!f.refIds || !cfg.cols.includes(f.n))), [refSlugs.join('|'), cfg]);
  const idsRefFields = useMemo(() => cfg.fields.filter(f =>
    f.ref && f.refIds && cfg.cols.includes(f.n) && deferredRefSlugs.includes(f.ref)), [cfg, deferredRefSlugs]);
  const fullRefs = useRef<Set<string>>(new Set());
  const idsLoaded = useRef<Record<string, Set<string>>>({});

  const selfRefFromRecords = !serverPaged && refSlugs.includes(cfg.slug);
  const formRefData = useMemo(
    () => (selfRefFromRecords ? { ...refData, [cfg.slug]: records } : refData),
    [selfRefFromRecords, refData, records, cfg.slug]);

  const fetchRefs = useCallback(async (eagerOnly = false) => {
    const slugs = (eagerOnly ? refSlugs.filter(s => !deferredRefSlugs.includes(s)) : refSlugs)
      .filter(s => !(selfRefFromRecords && s === cfg.slug));
    if (slugs.length === 0) return;
    if (!eagerOnly) for (const s of slugs) fullRefs.current.add(s);
    const pairs = await Promise.all(slugs.map(s => {
      const refCfg = getMasterConfig(s);
      const url = refCfg ? masterEndpoint(refCfg) : `/master/${s}`;
      const slim = url.startsWith('/master/');
      return api.get(url, slim ? { params: { fields: refFieldsFor(s), status_tab: 'inactive' } } : undefined)
        .then(r => [s, Array.isArray(r.data) ? r.data : []] as const)
        .catch(() => [s, [] as any[]] as const);
    }));
    const next: Record<string, any[]> = {};
    for (const [k, v] of pairs) next[k] = v;
    setRefData(prev => ({ ...prev, ...next }));
  }, [refSlugs.join('|'), refFieldsFor, deferredRefSlugs, selfRefFromRecords, cfg.slug]);

  const fetchRefIds = useCallback(async (rows: any[]) => {
    const want: Record<string, string[]> = {};
    for (const f of idsRefFields) {
      const s = f.ref!;
      if (fullRefs.current.has(s)) continue;
      const have = idsLoaded.current[s] ?? (idsLoaded.current[s] = new Set());
      for (const r of rows) {
        const v = r?.[f.n];
        if (v == null || v === '' || !/^\d+$/.test(String(v)) || have.has(String(v))) continue;
        (want[s] ??= []).includes(String(v)) || want[s].push(String(v));
      }
    }
    const slugs = Object.keys(want);
    if (slugs.length === 0) return;
    const pairs = await Promise.all(slugs.map(s => {
      const refCfg = getMasterConfig(s);
      const url = refCfg ? masterEndpoint(refCfg) : `/master/${s}`;
      return api.get(url, { params: { fields: refFieldsFor(s), status_tab: 'inactive', ids: want[s].join(',') } })
        .then(r => { for (const id of want[s]) idsLoaded.current[s].add(id); return [s, Array.isArray(r.data) ? r.data : []] as const; })
        .catch(() => [s, [] as any[]] as const);
    }));
    setRefData(prev => {
      const out = { ...prev };
      for (const [s, rows2] of pairs) {
        if (fullRefs.current.has(s)) continue;
        const byId = new Map<string, any>((prev[s] ?? []).map(r => [String(r.id), r]));
        for (const r of rows2) if (!byId.has(String(r.id))) byId.set(String(r.id), r);
        out[s] = [...byId.values()];
      }
      return out;
    });
  }, [idsRefFields, refFieldsFor]);
  const refsLoadedFor = useRef<string | null>(null);

  const optsApiFields = useMemo(() => cfg.fields.filter(f => f.optsApi), [cfg]);

  const fetchApiOpts = useCallback(async () => {
    if (optsApiFields.length === 0) return;
    const pairs = await Promise.all(optsApiFields.map(f =>
      api.get(f.optsApi!)
        .then(r => {
          const raw = Array.isArray(r.data) ? r.data : (Array.isArray(r.data?.data) ? r.data.data : []);
          const opts = f.optsApiBuild ? f.optsApiBuild(raw) : raw;
          return [f.n, opts] as const;
        })
        .catch(() => [f.n, [] as any[]] as const)));
    const next: Record<string, any[]> = {};
    for (const [k, v] of pairs) next[k] = v;
    setApiOpts(next);
  }, [optsApiFields.map(f => f.n).join('|')]);

  useEffect(() => {
    if (quick) { openAdd(); fetchApiOpts(); return; }
    let aborted = false;
    const pagedParams = serverPaged
      ? { per_page: perPage, page: page + 1, status_tab: hasStatus && statusTab !== 'all' ? statusTab : undefined, q: debouncedSearch || undefined, tz: debouncedSearch ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined }
      : null;
    const cacheKey = JSON.stringify([mpCtx(), masterEndpoint(cfg), pagedParams ?? {}]);
    const hit = mpPages.get(cacheKey);
    const rowsOf = (body: any): any[] => (Array.isArray(body) ? body : (Array.isArray(body?.data) ? body.data : []));
    const applyBody = (body: any): any[] => {
      const rows = rowsOf(body);
      setRecords(rows);
      setTotalRows(Number(body?.total ?? (Array.isArray(body) ? body.length : 0)) || 0);
      setServerCounts(body?.status_counts ?? null);
      // The whole master's row count, known only from a page that was not a search result.
      if (pagedParams && !pagedParams.q) {
        const all = body?.status_counts?.all ?? (pagedParams.status_tab ? null : body?.total);
        if (all != null) wholeTotal.current = Number(all) || 0;
      }
      return rows;
    };

    setLoading(!(hit && refSlugs.length === 0 && optsApiFields.length === 0));
    setEditingId(null);
    setViewOnly(false);
    setModalOpen(false);
    if (hit) applyBody(hit.body); else setRecords([]);
    setApiAutogen({});

    const loadRecords = hit && Date.now() - hit.ts < MP_TTL_MS
      ? fetchRefIds(rowsOf(hit.body))
      : mpFetchPage(cacheKey, masterEndpoint(cfg), pagedParams ?? {}).then(body => {
          if (aborted) return;
          return fetchRefIds(applyBody(body));
        }).catch(() => { if (!aborted && !hit) { setRecords([]); setTotalRows(0); } });

    const refsKey = `${cfg.slug}|${refSlugs.join('|')}`;
    if (refsLoadedFor.current !== refsKey) { fullRefs.current = new Set(); idsLoaded.current = {}; }
    const loadRefs = refsLoadedFor.current === refsKey
      ? Promise.resolve()
      : fetchRefs(true).then(() => { refsLoadedFor.current = refsKey; });
    const loadApiOpts = fetchApiOpts();

    Promise.all([loadRecords, loadRefs, loadApiOpts]).finally(() => { if (!aborted) setLoading(false); });

    return () => { aborted = true; };
  }, [cfg.slug, refSlugs.join('|'), serverPaged, serverPaged ? page : 0, serverPaged ? perPage : 0, serverPaged ? debouncedSearch : '', serverPaged ? statusTab : '']);

  useEffect(() => {
    setKpiRows(null);
    if (quick || !serverPaged || !cfg.kpis?.length) return;
    let aborted = false;
    api.get(masterEndpoint(cfg), cfg.kpiFields?.length
      ? { params: { fields: ['id', ...cfg.kpiFields].join(','), status_tab: 'inactive' } }
      : undefined)
      .then(r => { if (!aborted) setKpiRows(Array.isArray(r.data) ? r.data : []); })
      .catch(() => {});
    return () => { aborted = true; };
  }, [cfg.slug, serverPaged, kpiTick]);

  const editing = editingId != null ? records.find(r => r.id === editingId) : (quick?.defaults ?? null);
  const statusOnlyEdit = !!cfg.inUseStatusOnly && !!editing?.in_use;

  const tenantScopedRecords = useMemo(() => {
    if (!user) return [];
    const eq = (a: any, b: any) => String(a ?? '') === String(b ?? '');
    if (user.user_type === 'super_admin') {
      return records.filter(r => r.client_id == null && r.branch_id == null);
    }
    if (user.user_type === 'client_admin') {
      return records.filter(r => eq(r.client_id, user.client_id) && r.branch_id == null);
    }
    if (user.user_type === 'branch_user') {
      return records.filter(r => eq(r.client_id, user.client_id) && eq(r.branch_id, user.branch_id));
    }
    return records;
  }, [records, user]);

  const searchMatched = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    const isRole = cfg.slug === 'roles';
    const searchableKeys = [
      ...cfg.cols,
      'client_name', 'branch_name', 'creator_name',
      // Masters moved off server search also match the fields the server
      // matched but the list doesn't show (a port's address, a hidden select).
      ...(browserMode
        ? cfg.fields.filter(ff => ['text', 'textarea', 'email', 'select'].includes(ff.t) && !ff.ref && !cfg.cols.includes(ff.n)).map(ff => ff.n)
        : []),
    ];
    return records.filter(row => {
      if (isRole) {
        const rt = String(row.role_type ?? '').toLowerCase();
        if (roleTab === 'primary' && !/primary/.test(rt)) return false;
        if (roleTab === 'ancillary' && !/ancillary|auxiliary|operational|administrative|functional/.test(rt)) return false;
      }
      if (cfg.slug === 'kpis') {
        if (kpiRoleFilter !== 'all') {
          if (String(row.role_id ?? '') !== String(kpiRoleFilter)) return false;
        }
        if (kpiTargetFilter !== 'all') {
          if (String(row.target_type ?? '') !== kpiTargetFilter) return false;
        }
        if (kpiPriorityFilter !== 'all') {
          if (String(row.priority ?? '') !== kpiPriorityFilter) return false;
        }
      }
      if (!q) return true;
      if (createdDateText(row.created_at).includes(q)) return true;
      for (const key of searchableKeys) {
        const f = cfg.fields.find(ff => ff.n === key);
        const val = f?.ref ? resolveRefLabel(f.ref, f.refL, row[key]) : row[key];
        if (val != null && String(val).toLowerCase().includes(q)) return true;
      }
      return false;
    });
  }, [records, searchInput, cfg, browserMode, refData, roleTab, kpiRoleFilter, kpiTargetFilter, kpiPriorityFilter]);

  const filteredRecords = useMemo(() => searchMatched.filter(matchesStatusTab), [searchMatched, statusTab, hasStatus]);

  const roleTabs = useMemo(() => {
    const isAncillary = (rt: string) => /ancillary|auxiliary|operational|administrative|functional/i.test(rt);
    return [
      { key: 'all',       label: 'All Roles',       icon: 'ri-shield-line', count: records.length },
      { key: 'primary',   label: 'Primary Roles',   icon: 'ri-star-fill',   count: records.filter(r => /primary/i.test(String(r.role_type ?? ''))).length },
      { key: 'ancillary', label: 'Ancillary Roles', icon: 'ri-time-line',   count: records.filter(r => isAncillary(String(r.role_type ?? ''))).length },
    ];
  }, [records]);


  const seedRadioValues = (row?: any) => {
    const next: Record<string, string> = {};
    const conditionalSources = new Set(
      cfg.fields.flatMap(f => f.showWhen ? [f.showWhen.field] : []),
    );
    for (const f of cfg.fields) {
      if (f.t !== 'radio' && !conditionalSources.has(f.n)) continue;
      const v = row?.[f.n];
      if (v != null && v !== '') {
        next[f.n] = String(v);
      } else {
        const first = normalizeOpts(f.opts)[0]?.value;
        if (first != null && (f.t === 'radio' || f.t === 'select')) next[f.n] = String(first);
      }
    }
    setRadioValues(next);
  };

  const openAdd = () => {
    setFieldErrors({});
    setEditingId(null);
    setViewOnly(false);
    setSublistValues({});
    setApiAutogen({});
    seedRadioValues(quick?.defaults ?? null);
    setModalOpen(true);
    fetchRefs();
    const apiFields = cfg.fields.filter(f => (f as any).autogenApi);
    if (apiFields.length > 0) {
      api.get(`${masterEndpoint(cfg)}/next-code`)
        .then(r => {
          const code = r?.data?.code;
          if (!code) return;
          const next: Record<string, string> = {};
          for (const f of apiFields) next[f.n] = String(code);
          setApiAutogen(next);
        })
        .catch(() => {});
    }
  };
  const openEdit = (row: any, readonly = false) => {
    setFieldErrors({});
    setEditingId(row.id);
    setViewOnly(readonly);
    const init: Record<string, any[]> = {};
    for (const f of cfg.fields) {
      if (f.t === 'sublist' && f.n) {
        const v = row?.[f.n];
        init[f.n] = Array.isArray(v) ? v : [];
      }
    }
    setSublistValues(init);
    seedRadioValues(row);
    setModalOpen(true);
    fetchRefs();
  };

  useEffect(() => {
    if (!modalOpen) return;
    const deriveFields = cfg.fields.filter((f: any) => f.autoDeriveFrom);
    if (deriveFields.length === 0) return;

    const findForm = (): HTMLFormElement | null => {
      const selectors = [
        '.master-modal form',
        '.master-form-modal form',
        'form.master-form',
        '.modal.show form',
        '.modal[role="dialog"] form',
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel) as HTMLFormElement | null;
        if (el) return el;
      }
      return null;
    };

    let attemptHandle = 0;
    const attach = () => {
      const form = findForm();
      if (!form) {
        if (attemptHandle < 12) {
          attemptHandle++;
          window.setTimeout(attach, 50);
        }
        return;
      }

      const cleanups: Array<() => void> = [];
      deriveFields.forEach((field: any) => {
        const source = form.querySelector(`[name="${field.autoDeriveFrom}"]`) as HTMLInputElement | null;
        const target = form.querySelector(`[name="${field.n}"]`) as HTMLInputElement | null;
        if (!source || !target) return;

        let userEdited = !!target.value && editing != null;
        let programmatic = false;
        const onTargetInput = () => {
          if (programmatic) return;
          userEdited = target.value !== '';
        };
        target.addEventListener('input', onTargetInput);

        const onSourceInput = () => {
          if (userEdited) return;
          const next = deriveValue(cfg.slug, field.n, source.value);
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
          programmatic = true;
          try {
            setter ? setter.call(target, next) : (target.value = next);
            target.dispatchEvent(new Event('input', { bubbles: true }));
          } finally {
            programmatic = false;
          }
        };
        source.addEventListener('input', onSourceInput);

        cleanups.push(() => {
          source.removeEventListener('input', onSourceInput);
          target.removeEventListener('input', onTargetInput);
        });
      });

      (window as any).__autoDeriveCleanups = cleanups;
    };
    const timer = window.setTimeout(attach, 60);

    return () => {
      window.clearTimeout(timer);
      const cleanups: Array<() => void> = (window as any).__autoDeriveCleanups || [];
      cleanups.forEach(fn => fn());
      (window as any).__autoDeriveCleanups = [];
    };
  }, [modalOpen, cfg.slug, editing?.id]);

  const validateForm = (fd: FormData): Record<string, string> => {
    const errs: Record<string, string> = {};
    const isHiddenByShowWhen = (f: FieldDef): boolean => {
      if (!f.showWhen) return false;
      const live = radioValues[f.showWhen.field];
      const fromRow = editing?.[f.showWhen.field];
      const cur = String((live ?? fromRow) ?? '');
      const need = Array.isArray(f.showWhen.equals)
        ? f.showWhen.equals.map(String)
        : [String(f.showWhen.equals)];
      return !need.includes(cur);
    };
    for (const f of cfg.fields) {
      if (f.sec || !f.n) continue;
      if (f.auto) continue;
      if (statusOnlyEdit && f.n !== 'status') continue;
      if (f.t === 'sublist') {
        if (f.r && (!sublistValues[f.n] || sublistValues[f.n].length === 0)) {
          errs[f.n] = `Please add at least one ${f.subSingular || f.l}.`;
        }
        continue;
      }
      if (isHiddenByShowWhen(f)) continue;
      if (f.t === 'file') {
        const v = fd.get(f.n);
        const file = v instanceof File ? v : null;
        const hasFile = !!file && file.size > 0;
        const isEdit = editingId != null;
        if (f.r && !hasFile && !isEdit) {
          errs[f.n] = `${f.l} is required`;
        } else if (hasFile && f.maxMb && file!.size > f.maxMb * 1024 * 1024) {
          errs[f.n] = `${f.l} must be under ${f.maxMb}MB`;
        }
        continue;
      }
      const raw = String(fd.get(f.n) ?? '').trim();
      if (f.r && !raw) {
        errs[f.n] = `${f.l} is required`;
        continue;
      }
      if (!raw) continue;

      if (f.t === 'text' || (f.t === 'textarea' && typeof (f as any).maxLen === 'number')) {
        const cap = typeof (f as any).maxLen === 'number' ? (f as any).maxLen : 50;
        if (raw.length > cap) {
          errs[f.n] = `${f.l} must be ${cap} characters or fewer`;
          continue;
        }
      }

      if (f.t === 'text' || f.t === 'textarea') {
        if (/[<>]/.test(raw)) {
          errs[f.n] = `${f.l} cannot contain HTML characters (< or >)`;
          continue;
        }
        if (/(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/i.test(raw)) {
          errs[f.n] = `${f.l} contains disallowed patterns (possible SQL/JS injection)`;
          continue;
        }
        if (f.n !== 'symbol' && f.r && !/[A-Za-z0-9]/.test(raw)) {
          errs[f.n] = `${f.l} must contain meaningful text (letters or numbers, not only symbols)`;
          continue;
        }

        const NAME_FIELD_NAMES = new Set([
          'name', 'title', 'role_name', 'behaviour_name', 'category_name',
          'short_code', 'code', 'license_code', 'cat_code', 'iso_code', 'state_code',
        ]);
        if (NAME_FIELD_NAMES.has(f.n)) {
          if (!/^[A-Za-z0-9\s\-.,()&/'%]+$/.test(raw)) {
            errs[f.n] = `${f.l} may only contain letters, numbers, spaces, and . , - ( ) & / ' %`;
            continue;
          }
        }
        if (f.pattern && !new RegExp(f.pattern).test(raw)) {
          errs[f.n] = f.patternMessage || `${f.l} is invalid`;
          continue;
        }
      }
      if (f.t === 'date' && f.futureOnly) {
        const todayIso = new Date().toISOString().slice(0, 10);
        if (raw < todayIso) {
          errs[f.n] = `${f.l} must be a future date`;
          continue;
        }
      }
      if (f.t === 'date' && (f as any).afterField) {
        const other = String(fd.get((f as any).afterField) ?? '').trim();
        const otherLabel = cfg.fields.find(x => x.n === (f as any).afterField)?.l || 'the start date';
        if (raw && other && raw <= other) {
          errs[f.n] = `${f.l} must be after ${otherLabel}.`;
          continue;
        }
      }
      if (f.t === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
        errs[f.n] = 'Please enter a valid email address';
      } else if (f.t === 'number' && isNaN(Number(raw))) {
        errs[f.n] = 'Must be a valid number';
      } else if (f.t === 'number') {
        const num = Number(raw);
        const minOverride = typeof (f as any).min === 'number' ? (f as any).min : 0;
        const maxOverride = typeof (f as any).max === 'number' ? (f as any).max : 999999999;
        if (num < minOverride) {
          errs[f.n] = `${f.l} must be at least ${minOverride}`;
        } else if (num > maxOverride) {
          errs[f.n] = `${f.l} must be at most ${maxOverride}`;
        }
      } else if (f.n === 'gstin' && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(raw.toUpperCase())) {
        errs[f.n] = 'Invalid GSTIN — must be 15 characters (e.g. 27AADCI6120M1ZH)';
      } else if (f.n === 'pan' && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(raw.toUpperCase())) {
        errs[f.n] = 'Invalid PAN — must be 10 characters (e.g. AADCI6120M)';
      } else if (f.n === 'cin' && raw.length !== 21) {
        errs[f.n] = 'Invalid CIN — must be 21 characters';
      } else if (f.n === 'ifsc_code' && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(raw.toUpperCase())) {
        errs[f.n] = 'Invalid IFSC — must be 11 characters (e.g. HDFC0000350)';
      } else if (f.n === 'hsn_code' && !/^[0-9]{4,8}$/.test(raw)) {
        errs[f.n] = 'Invalid HSN / SAC — 4 to 8 digit numeric code';
      } else if (cfg.slug === 'hsn_codes' && f.n === 'description') {
        if (!/^[A-Za-z0-9\s\-—–.,()&/'%]+$/.test(raw)) {
          errs[f.n] = "Description may only contain letters, numbers, spaces, and . , - ( ) & / ' %";
        } else if (raw.length > 150) {
          errs[f.n] = 'Description must be 150 characters or fewer';
        }
      }
    }

    if (!statusOnlyEdit && cfg.uFields && cfg.uFields.length > 0 && records.length > 0) {
      const labelOf = (u: string) => cfg.fields.find(ff => ff.n === u)?.l || u;
      if (cfg.uFields.length > 1) {
        const vals = cfg.uFields.map(u => String(fd.get(u) ?? '').trim());

        if (vals[0] !== '') {
          const dup = records.find(r => {
            if (editingId != null && r.id === editingId) return false;
            return cfg.uFields!.every((u, i) => String(r[u] ?? '').trim().toLowerCase() === vals[i].toLowerCase());
          });
          if (dup) {
            const first = cfg.uFields[0];

            const ctx = cfg.uFields.slice(1).map((u, i) => {
              const f = cfg.fields.find(ff => ff.n === u);
              const raw = vals[i + 1];
              const shown = raw
                ? (f?.ref ? resolveRefLabel(f.ref, f.refL, raw) : (normalizeOpts(f?.opts).find(o => o.value === raw)?.label ?? raw))
                : '—';
              return `${labelOf(u)}: ${shown}`;
            });
            errs[first] = ctx.length
              ? `${labelOf(first)} "${vals[0]}" already exists (${ctx.join(', ')}) — change one of them.`
              : `${labelOf(first)} "${vals[0]}" already exists — change one of them.`;
          }
        }
      } else {
        const uName = cfg.uFields[0];
        const dupRaw = String(fd.get(uName) ?? '').trim();
        if (dupRaw && !errs[uName]) {

          const dup = records.find(r => {
            if (editingId != null && r.id === editingId) return false;
            return String(r[uName] ?? '').trim().toLowerCase() === dupRaw.toLowerCase();
          });
          if (dup) {
            const ctx = (cfg.uContext ?? [])
              .filter(c => c !== uName)
              .map(c => {
                const f = cfg.fields.find(ff => ff.n === c);
                const val = f?.ref ? resolveRefLabel(f.ref, f.refL, dup[c]) : dup[c];
                const text = String(val ?? '').trim();
                return text ? `${labelOf(c)}: ${text}` : '';
              })
              .filter(Boolean);
            errs[uName] = ctx.length
              ? `${labelOf(uName)} "${dupRaw}" already exists (${ctx.join(', ')}) — pick a different value`
              : `${labelOf(uName)} "${dupRaw}" already exists — pick a different value`;
          }
        }
      }
    }

    return errs;
  };

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (savingRef.current) return;
    const fd = new FormData(e.currentTarget);

    const errs = validateForm(fd);
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      const count = Object.keys(errs).length;
      toast.error('Validation Error', `${count} field${count === 1 ? '' : 's'} need attention`);
      return;
    }
    setFieldErrors({});

    const SKIP_CAPITALIZE = new Set([
      'code', 'iso_code', 'state_code', 'short_code', 'hsn_code',
      'gstin', 'pan', 'tan', 'cin', 'iec',
      'ifsc_code', 'swift_code', 'ad_code',
      'email', 'website', 'url', 'domain', 'phone', 'mobile', 'whatsapp',
      'pincode', 'postal_code', 'zip',
    ]);
    const capitalizeFirst = (s: string): string => {
      if (!s) return s;
      const idx = s.search(/[a-zA-Z]/);
      if (idx === -1) return s;
      return s.slice(0, idx) + s[idx].toUpperCase() + s.slice(idx + 1);
    };

    const isHiddenByShowWhenForPayload = (f: FieldDef): boolean => {
      if (!f.showWhen) return false;
      const live = radioValues[f.showWhen.field];
      const fromRow = editing?.[f.showWhen.field];
      const cur = String((live ?? fromRow) ?? '');
      const need = Array.isArray(f.showWhen.equals)
        ? f.showWhen.equals.map(String)
        : [String(f.showWhen.equals)];
      return !need.includes(cur);
    };
    const payload: Record<string, any> = {};
    for (const f of cfg.fields) {
      if (f.sec || !f.n) continue;
      if (f.t === 'file') continue;
      if (f.auto) continue;
      if (f.t === 'sublist') {
        payload[f.n] = sublistValues[f.n] || [];
        continue;
      }
      if (isHiddenByShowWhenForPayload(f)) {
        payload[f.n] = null;
        continue;
      }
      const raw = fd.get(f.n);
      if (f.t === 'number') {
        if (raw == null || raw === '') {
          payload[f.n] = null;
        } else {

          let num = Number(raw);
          const minOverride = typeof (f as any).min === 'number' ? (f as any).min : 0;
          const maxOverride = typeof (f as any).max === 'number' ? (f as any).max : 999999999;
          if (Number.isFinite(num)) {
            if (num < minOverride) num = minOverride;
            else if (num > maxOverride) num = maxOverride;
          } else {
            num = minOverride;
          }
          payload[f.n] = num;
        }
      } else {
        let s = String(raw ?? '').trim();
        if (s !== '' && (f.t === 'text' || f.t === 'textarea') && !SKIP_CAPITALIZE.has(f.n)) {
          s = capitalizeFirst(s);
        }
        payload[f.n] = s === '' ? null : s;
      }
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const base = masterEndpoint(cfg);

      const filesToUpload: { name: string; file: File }[] = [];
      for (const f of cfg.fields) {
        if (f.t !== 'file' || !f.n) continue;
        const v = fd.get(f.n);
        if (v instanceof File && v.size > 0) {
          filesToUpload.push({ name: f.n, file: v });
        }
      }

      let body: any = statusOnlyEdit ? { status: payload.status } : payload;
      let headers: any = undefined;
      if (filesToUpload.length > 0) {
        const out = new FormData();
        for (const k of Object.keys(payload)) {
          const v = (payload as Record<string, any>)[k];
          if (v === null || v === undefined) {
            out.append(k, '');
          } else if (Array.isArray(v) || (typeof v === 'object' && !(v instanceof File))) {
            out.append(k, JSON.stringify(v));
          } else {
            out.append(k, String(v));
          }
        }
        for (const { name, file } of filesToUpload)     {
          out.append(name, file);
        }
        if (editingId != null) out.append('_method', 'PUT');
        body = out;
        headers = { 'Content-Type': 'multipart/form-data' };
      }

      if (editingId != null) {
        const url = `${base}/${editingId}`;
        const { data } = filesToUpload.length > 0
          ? await api.post(url, body, { headers })
          : await api.put(url, body);
        if (editing && tabStatusOf(editing) !== tabStatusOf(data)) { bumpCounts(editing, -1); bumpCounts(data, 1); }
        setRecords(prev => (matchesStatusTab(data) ? prev.map(r => r.id === editingId ? data : r) : prev.filter(r => r.id !== editingId)));
        if (serverPaged && !matchesStatusTab(data)) setTotalRows(t => Math.max(0, t - 1));
        toast.success('Updated', `${cfg.titleSingular || cfg.title} updated successfully`);
      } else {
        const { data } = await api.post(base, body, headers ? { headers } : undefined);
        if (matchesStatusTab(data)) {
          setRecords(prev => [data, ...prev]);
          setTotalRows(t => t + 1);
        }
        bumpCounts(data, 1);
        toast.success('Created', `${cfg.titleSingular || cfg.title} created successfully`);
        if (quick) { bustAllMasterBundles(); setModalOpen(false); quick.onSaved(data); return; }
      }
      bustAllMasterBundles();
      setKpiTick(t => t + 1);
      setModalOpen(false);
    } catch (err: any) {
      if (err?.response?.status === 422 && err?.response?.data?.errors) {
        const serverErrors = err.response.data.errors as Record<string, string | string[]>;
        const mapped: Record<string, string> = {};
        for (const k of Object.keys(serverErrors)) {
          const v = serverErrors[k];
          mapped[k] = Array.isArray(v) ? String(v[0]) : String(v);
        }
        setFieldErrors(mapped);
        toast.error('Validation Error', 'Please fix the highlighted fields');
      } else {
        const msg = err?.response?.data?.message || 'Failed to save record.';
        toast.error('Error', msg);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const deleteLabel = (row: any): string => {
    const firstCol = cfg.cols[0];
    return row?.[firstCol] || `Record #${row?.id}`;
  };

  const handleDeleteClick = (row: any) => {
    setDeleteTarget(row);
    setDeleteOpen(true);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const label = deleteLabel(deleteTarget);
    if (deleteTarget.id == null) {
      toast.error('Cannot delete', 'This record is missing an identifier. Refresh the page and try again.');
      setDeleteOpen(false);
      setDeleteTarget(null);
      return;
    }
    setDeleting(true);
    try {
      await api.delete(`${masterEndpoint(cfg)}/${deleteTarget.id}`);
      setRecords(prev => prev.filter(r => r.id !== deleteTarget.id));
      setTotalRows(t => Math.max(0, t - 1));
      bumpCounts(deleteTarget, -1);
      bustAllMasterBundles();
      setKpiTick(t => t + 1);
      toast.success('Deleted', `"${label}" removed successfully`);
      setDeleteOpen(false);
      setDeleteTarget(null);
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Failed to delete.';
      toast.error('Error', msg);
    } finally {
      setDeleting(false);
    }
  };

  const formatCell = (fieldName: string, row: any): React.ReactNode => {
    const f = cfg.fields.find(ff => ff.n === fieldName);
    const raw = row[fieldName];

    if (f?.t === 'date') {
      if (raw == null || raw === '') return <MkDash />;
      return mpDate(raw) || String(raw);
    }

    if (fieldName === 'status') {
      const active = raw === true || raw === 1
        || ['active', '1', 'true', 'yes', 'enabled'].includes(String(raw).toLowerCase());
      const inactive = raw === false || raw === 0 || ['0', 'false'].includes(String(raw).toLowerCase());
      const titleCase = (s: string) => s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s;
      return active
        ? <MkPill tone="green" dot>Active</MkPill>
        : <MkPill tone="grey" dot>{inactive || !raw ? 'Inactive' : titleCase(String(raw))}</MkPill>;
    }

    if (f?.ref) {
      const refTxt = resolveRefLabel(f.ref, f.refL, raw);
      return refTxt ? <MkClip text={refTxt} max={28} /> : <MkDash />;
    }

    if (raw === undefined || raw === null || raw === '') return <MkDash />;

    if (fieldName === 'code') return <MkCode code={String(raw).toUpperCase()} />;

    if (fieldName === 'target_type' || fieldName === 'priority' || fieldName === 'role_type') {
      const v = String(raw);
      const tone = fieldName === 'priority'
        ? (/critical/i.test(v) ? 'red' : /high/i.test(v) ? 'amber' : 'teal')
        : 'teal';
      return <MkPill tone={tone as MkTone} dot>{v}</MkPill>;
    }

    if (fieldName === 'level') {
      const v = String(raw);
      const lv = /director|ceo/i.test(v) ? { rank: 5, short: 'Director / CEO' }
        : /head|hod/i.test(v) ? { rank: 4, short: 'Head of Department' }
        : /lead|team/i.test(v) ? { rank: 3, short: 'Team Leader' }
        : /executive|senior/i.test(v) ? { rank: 2, short: 'Executive' }
        : /employee|mid|junior/i.test(v) ? { rank: 1, short: 'Employee' }
        : /intern|trainee/i.test(v) ? { rank: 1, short: 'Intern / Trainee' }
        : { rank: 0, short: v };
      return (
        <MkStars value={lv.rank} title={`${lv.rank} of 5 hierarchy rank`}><MkPill tone="teal">{lv.short}</MkPill></MkStars>
      );
    }

    if (['gstin', 'pan', 'tan', 'cin', 'ifsc_code', 'swift_code'].includes(fieldName)) {
      return <MkId>{String(raw).toUpperCase()}</MkId>;
    }

    if (typeof raw === 'string' && /^[A-Z0-9]{2,}$/.test(raw.replace(/\s|-/g, ''))) {
      return <MkId><MkClip text={raw} max={18} /></MkId>;
    }

    if (f?.t === 'select' && f.opts?.some(o => typeof o !== 'string')) {
      const opt = normalizeOpts(f.opts).find(o => o.value === String(raw));
      if (opt) return <MkClip text={opt.label} max={28} />;
    }

    return <MkClip text={String(raw)} max={cfg.colMax?.[fieldName] ?? 28} />;
  };

  const listRows = serverPaged ? records.filter(matchesStatusTab) : filteredRecords;
  const listTotal = serverPaged ? totalRows : filteredRecords.length;
  const pageStart = page * perPage;
  const pageRows = serverPaged ? listRows : listRows.slice(pageStart, pageStart + perPage);
  useEffect(() => { if (!serverPaged) setPage(0); }, [debouncedSearch, statusTab, roleTab, serverPaged]);
  useEffect(() => { if (!serverPaged && page > 0 && pageStart >= listTotal) setPage(0); }, [listTotal]);

  const columns = useMemo<MasterColumn<any>[]>(() => {
    const cols: MasterColumn<any>[] = [
      { key: '__sr', label: 'Sr. No', width: 64, render: (_r, i) => <MkSr n={pageStart + i + 1} /> },
    ];
    cfg.cols.forEach((colName, idx) => {
      if (statusSwitch && colName === 'status') return;
      const label = cfg.colL[idx] || colName;
      if (cfg.entityCol ? colName === cfg.entityCol : idx === 0 && colName !== 'status' && colName !== 'code') {
        cols.push({
          key: `col_${colName}`, label, width: cfg.colW?.[colName] ?? 240, grow: !cfg.growCol || cfg.growCol === colName, align: 'left',
          render: row => {
            const f = cfg.fields.find(ff => ff.n === colName);
            const txt = String((f?.ref ? resolveRefLabel(f.ref, f.refL, row[colName]) : row[colName]) || '—');
            return <MkEntity icon={<i className={cfg.icon} />} title={txt} fit />;
          },
        });
        return;
      }
      cols.push({
        key: `col_${colName}`, label, width: cfg.colW?.[colName] ?? (colName === 'code' ? 130 : 160), grow: cfg.growCol === colName,
        align: colName === 'level' || colName === 'code' || colName === 'status' ? 'center' : 'left',
        render: row => formatCell(colName, row),
      });
    });
    if (cfg.createdCombined) {
      cols.push({
        key: '__created', label: 'Created By', width: 280, grow: cfg.growCol === '__created', align: 'left',
        render: row => row?.creator_name || row?.created_at
          ? <MkPerson title={String(row?.creator_name || 'System')} maxChars={20}>{mpDate(row?.created_at) && <MkLine teal>{mpDate(row?.created_at)}</MkLine>}</MkPerson>
          : <MkDash />,
      });
    } else ownershipCols.forEach(o => {
      cols.push({ key: o.key, label: o.label, width: o.key === '__creator' ? 180 : 150, align: 'left', render: row => renderOwnership(o.key, row) });
    });
    if (cfg.slug === 'designations' || cfg.slug === 'roles' || cfg.slug === 'departments') {
      cols.push({
        key: '__employees', label: 'Employees', width: 110,
        render: row => <MkTwoLine title={Number(row?.employees_count ?? 0).toLocaleString()} sub="employees" />,
      });
    }
    if (!cfg.createdCombined) cols.push({ key: '__created_at', label: 'Created Date', width: 120, render: row => mpDate(row?.created_at) || <MkDash /> });
    cols.push({
      key: '__actions', label: 'Actions', width: cfg.rowActions ? 130 : statusSwitch ? 236 : 200,
      render: row => {
        const act = (a: 'edit' | 'view' | 'delete' | 'audit') => !cfg.rowActions || cfg.rowActions.includes(a);
        const showAny = (caps.view && act('view')) || (caps.edit && act('edit')) || (caps.delete && act('delete')) || act('audit');
        const rankFor = (t?: string): number => {
          switch (t) {
            case 'super_admin':                return 4;
            case 'client_admin':
            case 'client_user':                return 3;
            case 'branch_user': case 'employee': return 2;
            default:                           return 0;
          }
        };
        const myRank = rankFor(user?.user_type);
        const creatorRank = rankFor(row?.creator_user_type);
        const fallbackCreatorRank = !row?.created_by
          ? (row?.client_id == null ? 4 : row?.branch_id == null ? 3 : 2)
          : creatorRank;
        const blockedByRank = user?.user_type !== 'super_admin' && row?.created_by !== user?.id && fallbackCreatorRank > myRank;
        const whoLabel = row?.creator_user_type === 'super_admin'  ? 'Super Admin'
                       : row?.creator_user_type === 'client_admin' ? 'Client Admin'
                       : row?.creator_user_type === 'client_user'  ? 'Client user'
                       : (row?.creator_user_type === 'branch_user' || row?.creator_user_type === 'employee') ? 'another Branch'
                       : 'a higher-privileged user';
        const isSystemRow = !!row?.is_system;
        const inUseRow = !!row?.in_use;
        const editLocked = blockedByRank || isSystemRow;
        const editTip = isSystemRow ? 'System-managed — cannot be edited'
                      : blockedByRank ? `Cannot edit — created by ${whoLabel}`
                      : inUseRow && cfg.inUseStatusOnly ? 'In use by a service — only the status can be changed'
                      : 'Edit';
        const deleteTip = isSystemRow ? 'System-managed — cannot be deleted'
                        : blockedByRank ? `Cannot delete — created by ${whoLabel}`
                        : inUseRow ? 'In use — cannot be deleted while it is assigned to products or HSN codes'
                        : 'Delete';
        const on = tabStatusOf(row) === 'active';
        const switchLocked = !caps.edit || blockedByRank || isSystemRow;
        const switchTip = !caps.edit ? (on ? 'Active' : 'Inactive')
                        : isSystemRow ? `${on ? 'Active' : 'Inactive'} — system-managed, cannot be changed`
                        : blockedByRank ? `${on ? 'Active' : 'Inactive'} — created by ${whoLabel}`
                        : on ? 'Active — click to deactivate' : 'Inactive — click to activate';
        if (!showAny && !statusSwitch) return <MkDash />;
        return (
          <MkActions>
            {caps.edit && act('edit') && <MkAction icon={MasterIcon.edit()} label={editTip} locked={editLocked}
              onClick={() => { if (editLocked) toast.error('Not allowed', editTip); else openEdit(row); }} />}
            {caps.view && act('view') && <MkAction soft icon={MasterIcon.eye()} label="View" onClick={() => openEdit(row, true)} />}
            {caps.delete && act('delete') && <MkAction soft icon={MasterIcon.trash()} label={deleteTip} disabled={blockedByRank || isSystemRow || inUseRow} onClick={() => handleDeleteClick(row)} />}
            {!act('audit') ? null : cfg.slug === 'departments'
              ? <MkAction soft icon={MasterIcon.layers()} label="Employee Tree" onClick={() => { setTreeTarget(row); setTreeOpen(true); }} />
              : <MkAction soft icon={MasterIcon.clock()} label="Audit History" onClick={() => { setAuditTarget(row); setAuditOpen(true); }} />}
            {statusSwitch && <MkSwitch on={on} label={switchTip} disabled={switchLocked} busy={togglingIds.has(row.id)} onClick={() => toggleStatusRef.current(row)} />}
          </MkActions>
        );
      },
    });
    return cols;
  }, [cfg, ownershipCols, refData, caps, records, togglingIds, pageStart]);

  const renderOwnership = (key: string, row: any): React.ReactNode => {
    if (key === '__client') return row.client_name ? <MkClip text={row.client_name} max={24} /> : <MkDash />;
    if (key === '__branch') return row.branch_name ? <MkTag title={row.branch_name}>{row.branch_name}</MkTag> : <MkDash />;
    if (key === '__creator') {
      const name = row.creator_name;
      if (!name) return <MkDash />;
      const scope = row.branch_name ? `Branch: ${row.branch_name}` : row.client_name ? `Client: ${row.client_name}` : null;
      return (
        <MkPerson title={String(name)} maxChars={18}>
          {scope && <MkLine teal>{scope}</MkLine>}
        </MkPerson>
      );
    }
    return null;
  };


  const singular = cfg.titleSingular || cfg.title;
  const statusCounts = useMemo(() => {
    if (serverPaged) {
      if (serverCounts) return serverCounts;
      const active = records.filter(r => tabStatusOf(r) === 'active').length;
      return { all: totalRows, active, inactive: records.length - active };
    }
    const active = searchMatched.filter(r => tabStatusOf(r) === 'active').length;
    return { all: searchMatched.length, active, inactive: searchMatched.length - active };
  }, [records, searchMatched, serverPaged, serverCounts, totalRows]);
  // Empty list message: from the typed search and the tab, not from whether the master has records at all
  // (an empty Inactive tab said "No … match your search" with the search cleared).
  const emptyKind: 'search' | 'tab' | 'none' = searchInput.trim() ? 'search'
    : hasStatus && statusTab !== 'all' && statusCounts.all > 0 ? 'tab' : 'none';

  const closeForm = () => { setModalOpen(false); quick?.onClose(); };
  // A quick-add opened with a className: its dropdown menus carry "<className>-menu" (they open in <body>).
  const formId = `mp-form-${cfg.slug}`;
  const formModal = !modalOpen ? null : (
    <MasterSelectMenuClass.Provider value={quick?.className ? `${quick.className}-menu` : undefined}>
      <MasterFormStyles />
      <MasterPopup
        size={quick ? 'narrow' : popupSize}
        width={quick || popupSize === 'narrow' ? 620 : undefined}
        className={quick?.className}
        zIndex={quick ? 1200 : undefined}
        icon={<i className={cfg.icon} />}
        title={viewOnly ? `View ${singular}` : editingId != null ? `Edit ${singular}` : `Add ${singular}`}
        sub={viewOnly ? `Viewing details for this ${singular.toLowerCase()}`
          : editingId != null ? `Update the details of this ${singular.toLowerCase()}`
          : `Fill in the details to register a new ${singular.toLowerCase()}`}
        busy={saving}
        onClose={closeForm}
        footerStart={viewOnly ? undefined : <MasterPopupNote icon={MasterIcon.info()}>Fields marked * are required</MasterPopupNote>}
        footer={<>
          <MasterPopupButton onClick={closeForm}>{viewOnly ? 'Close' : 'Cancel'}</MasterPopupButton>
          {!viewOnly && (
            <MasterPopupButton primary type="submit" form={formId} busy={saving}>
              {!saving && MasterIcon.check(13, 2.6)}
              {saving
                ? (editingId != null ? 'Updating…' : 'Saving…')
                : (editingId != null ? `Update ${singular}` : `Save ${singular}`)}
            </MasterPopupButton>
          )}
        </>}
      >
        <form id={formId} className="mk-pop-form" onSubmit={handleSave} noValidate>
          {sectionedFields.map((group, gIdx) => (
            <MasterPopupCard key={gIdx} icon={<i className={cfg.icon} />} title={group.sec || `${singular} Details`}>
              <MasterFormGrid cols={popupCols}>
                {group.fields
                  .filter((f) => {
                    if (!f.showWhen) return true;
                    const live = radioValues[f.showWhen.field];
                    const fromRow = editing?.[f.showWhen.field];
                    const cur = String((live ?? fromRow) ?? '');
                    const need = Array.isArray(f.showWhen.equals)
                      ? f.showWhen.equals.map(String)
                      : [String(f.showWhen.equals)];
                    return need.includes(cur);
                  })
                  .map((f, i) => renderField(f, i, editing, viewOnly || (statusOnlyEdit && f.n !== 'status'), formRefData, labelFieldForRef, fieldErrors, clearFieldError, defaultFieldSpan, tenantScopedRecords, sublistValues, (field, next) => setSublistValues(prev => ({ ...prev, [field.n]: next })), apiAutogen, radioValues, (name, value) => setRadioValues((prev) => ({ ...prev, [name]: value })), apiOpts))}
              </MasterFormGrid>
            </MasterPopupCard>
          ))}
        </form>
      </MasterPopup>
    </MasterSelectMenuClass.Provider>
  );
  if (quick) return formModal;

  if (!caps.view) {
    return (
      <Row>
        <Col xs={12}>
          <Card className="shadow-sm" style={{ borderRadius: 16 }}>
            <CardBody className="text-center py-5">
              <div
                className="mx-auto mb-3 d-flex align-items-center justify-content-center rounded-circle bg-danger-subtle text-danger"
                style={{ width: 80, height: 80 }}
              >
                <i className="ri-lock-2-line fs-32"></i>
              </div>
              <h4 className="fw-bold mb-2">Access Denied</h4>
              <p className="text-muted mb-4" style={{ maxWidth: 460, marginInline: 'auto' }}>
                You don't have permission to view <strong>{cfg.title}</strong>.
                Please contact your administrator if you need access.
              </p>
              <Button color="light" onClick={() => navigate(backTo)}>
                <i className="ri-arrow-left-line me-1"></i>{backLabel}
              </Button>
            </CardBody>
          </Card>
        </Col>
      </Row>
    );
  }

  const pageTitle = cfg.slug === 'roles' ? 'Role Master'
    : cfg.slug === 'kpis' ? 'KPI Master'
    : cfg.slug === 'assets' ? 'Asset Master'
    : cfg.slug === 'haz_class' ? 'Hazard Classifications'
    : cfg.slug === 'uom' ? 'Units of Measurement'
    : cfg.slug === 'hsn_codes' ? 'HSN Codes'
    : cfg.slug === 'gst_percentage' ? 'GST Percentages'
    : cfg.slug === 'packaging_material' ? 'Packaging Materials'
    : cfg.slug === 'conditions' ? 'Product Conditions'
    : cfg.slug === 'segments' ? 'Segments'
    : cfg.slug === 'departments' ? 'Department Master'
    : cfg.title;
  const pageSub = cfg.slug === 'roles' ? 'Manage all employee roles, role types, and role structure for workforce assignment'
    : cfg.slug === 'kpis' ? 'Define performance targets, role assignments and tracking criteria for KPIs'
    : cfg.slug === 'assets' ? 'Track company equipment, vendors, warranties and depreciation across the organisation'
    : cfg.slug === 'haz_class' ? 'Manage GHS/UN hazard classes used to tag products requiring special handling'
    : cfg.slug === 'uom' ? 'Manage units (Kg, Box, Pcs) used on product & shipment records'
    : cfg.slug === 'hsn_codes' ? 'Manage 8-digit HSN commodity codes used for GST & customs filings'
    : cfg.slug === 'gst_percentage' ? 'Manage GST slabs (0%, 5%, 12%, 18%, 28%) applied to products & invoices'
    : cfg.slug === 'packaging_material' ? 'Manage packaging materials (carton, drum, sack) used for product shipments'
    : cfg.slug === 'conditions' ? 'Manage storage & handling states (Organic, Fresh, Frozen) for products'
    : cfg.slug === 'segments' ? 'Manage business segments (Dry Fruits, Pharma, etc.) used to classify orders & products'
    : cfg.slug === 'departments' ? 'Manage department hierarchy, heads & configuration across the organisation'
    : cfg.parent && cfg.desc ? cfg.desc
    : `Manage ${cfg.title.toLowerCase()} records`;
  const plural = mpPlural(singular);
  const showSkeleton = (loading || tabShimmer) && (pageRows.length === 0 || tabShimmer);

  return (
    <KitPage>
      <MasterHeader
        icon={<i className={cfg.icon} />}
        title={pageTitle}
        subtitle={pageSub}
        actions={<>
          <MasterBackButton />
          {caps.add ? (
            <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.6)}Add {singular}</MasterHeaderButton>
          ) : cfg.lockedFixed && permitsAdd ? (
            <Tooltip label={cfg.lockedReason || `${cfg.title} is a fixed master — no new records can be added.`}>
              <span><MasterHeaderButton disabled>{MasterIcon.lock(13, 2.4)}Add {singular}</MasterHeaderButton></span>
            </Tooltip>
          ) : null}
        </>}
      />

      {cfg.kpis && cfg.kpis.length > 0 && (
        <MpKpiCards items={cfg.kpis.map(k => ({ key: k.label, label: k.label, icon: k.icon, value: k.compute(kpiRows ?? records) }))} />
      )}
      {cfg.slug === 'designations' && <DesignationExtras />}
      {cfg.slug === 'roles' && <RolesExtras records={records} />}
      {cfg.slug === 'kpis' && <KpiExtras records={records} />}

      <MasterPanel>
        <MasterToolbar
          tabs={hasStatus ? (
            <MasterTabs<MpStatusTab>
              ariaLabel={`${singular} status`}
              value={statusTab}
              onChange={switchStatusTab}
              tabs={MP_STATUS_TABS.map(t => ({ key: t.key, label: `${t.label} ${plural}`, icon: t.icon, count: statusCounts[t.key] }))}
            />
          ) : cfg.slug === 'roles' ? (
            <MasterTabs<'all' | 'primary' | 'ancillary'>
              ariaLabel="Role type"
              value={roleTab}
              onChange={k => { if (k !== roleTab) { setRoleTab(k); flashTabShimmer(); } }}
              tabs={roleTabs.map(t => ({ key: t.key as 'all' | 'primary' | 'ancillary', label: t.label, icon: <i className={t.icon} />, count: t.count }))}
            />
          ) : (
            <MasterToolbarTitle icon={<i className={cfg.icon} />} title={plural} sub={cfg.desc} count={statusCounts.all} />
          )}
        >
          {cfg.slug === 'kpis' && (
            <KpiInlineFilters
              refData={refData}
              roleFilter={kpiRoleFilter}
              setRoleFilter={setKpiRoleFilter}
              targetFilter={kpiTargetFilter}
              setTargetFilter={setKpiTargetFilter}
              priorityFilter={kpiPriorityFilter}
              setPriorityFilter={setKpiPriorityFilter}
            />
          )}
          <MasterSearch
            name={`${cfg.slug}-list-search`}
            value={searchInput.trim()}
            onSearch={v => setSearchInput(v)}
            placeholder={`Search ${plural.toLowerCase()}...`}
          />
        </MasterToolbar>

        <MasterScrollArea>
          {showSkeleton ? (
            <MpTableSkeleton columns={columns} rows={Math.max(1, Math.min(perPage, pageRows.length || 8))} />
          ) : pageRows.length === 0 ? (
            <MasterListEmpty icon={<i className={cfg.icon} />}
              title={emptyKind === 'search' ? `No ${cfg.title.toLowerCase()} match your search`
                : emptyKind === 'tab' ? `No ${statusTab} ${cfg.title.toLowerCase()}`
                : `No ${cfg.title.toLowerCase()} yet`}>
              {emptyKind === 'search' ? <>Try a different search or tab.</>
                : emptyKind === 'tab' ? <>All {cfg.title.toLowerCase()} are {statusTab === 'inactive' ? 'active' : 'inactive'} right now.</>
                : (caps.add ? <>Use Add {singular} to create the first one.</> : null)}
            </MasterListEmpty>
          ) : (
            <MasterTable
              columns={columns}
              rows={pageRows}
              rowKey={(r, i) => r?.id ?? i}
              rowClassName={r => (hasStatus && tabStatusOf(r) === 'inactive' ? 'is-off' : undefined)}
              refetching={loading && pageRows.length > 0}
              empty=""
            />
          )}
        </MasterScrollArea>
        <TableFooter
          unit={listTotal === 1 ? singular.toLowerCase() : plural.toLowerCase()}
          total={listTotal}
          page={page + 1}
          pageSize={perPage}
          onPage={p => setPage(p - 1)}
          onPageSize={n => { setPerPage(n); setPage(0); }}
          pageSizeOptions={[10, 25, 50]}
          loading={loading && pageRows.length === 0}
        />
      </MasterPanel>


      {formModal}

      <DeleteConfirmModal
        open={deleteOpen}
        title={`Delete ${cfg.titleSingular || cfg.title}`}
        itemName={deleteTarget ? deleteLabel(deleteTarget) : undefined}
        subMessage="This action cannot be undone. The record will be permanently removed."
        onClose={() => { if (!deleting) { setDeleteOpen(false); setDeleteTarget(null); } }}
        onConfirm={confirmDelete}
        loading={deleting}
        loadingOverlay={<MasterSavingLock label={`Deleting ${singular.toLowerCase()}…`} />}
      />

      <AuditHistoryModal
        open={auditOpen}
        onClose={() => { setAuditOpen(false); setAuditTarget(null); }}
        masterTitle={cfg.title}
        record={auditTarget}
        primaryLabel={auditTarget ? deleteLabel(auditTarget) : ''}
      />

      <EmployeeTreeModal
        open={treeOpen}
        onClose={() => { setTreeOpen(false); setTreeTarget(null); }}
        department={treeTarget}
      />

    </KitPage>
  );
}

function EmployeeTreeModal({
  open,
  onClose,
  department,
}: {
  open: boolean;
  onClose: () => void;
  department: any | null;
}) {
  type TreeNode = { id: string; name: string; role: string; photo?: string | null; children?: TreeNode[] };
  const [loading, setLoading] = useState(false);
  const [roots, setRoots] = useState<TreeNode[] | null>(null);
  const [error, setError] = useState('');
  const [badPhotos, setBadPhotos] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!open || !department?.id) return;
    let alive = true;
    setLoading(true); setError(''); setRoots(null);
    api.get(`/employees/department-tree/${department.id}`)
      .then(r => { if (alive) setRoots((r.data?.data?.roots ?? []) as TreeNode[]); })
      .catch(() => { if (alive) setError('Could not load the department tree.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, department?.id]);

  const initials = (n: string) => (n || '').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';
  const accentFor = (node: TreeNode) => {
    if (node.id.startsWith('u')) return '#0e7490';
    const r = (node.role || '').toLowerCase();
    if (r.includes('head of department') || r === 'hod') return '#0891b2';
    if (r.includes('team leader')) return '#059669';
    return '#d97706';
  };

  const chart = useMemo(() => layoutOrgChart(roots ?? []), [roots]);
  const ET_ZOOM_DEFAULT = 0.75;
  const [zoom, setZoom] = useState(ET_ZOOM_DEFAULT);
  useEffect(() => { if (open) setZoom(ET_ZOOM_DEFAULT); }, [open]);
  const zoomBy = (d: number) => setZoom(z => Math.min(1.5, Math.max(0.4, Math.round((z + d) * 100) / 100)));
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [chart, zoom]);

  const renderNode = (node: TreeNode, left: number, top: number): React.ReactNode => {
    const accent = accentFor(node);
    return (
      <div key={node.id} className="et-pos" style={{ left, top }}>
        <div className="et-node" style={{ background: `linear-gradient(180deg, ${accent}20 0%, transparent 58%), var(--vz-card-bg)`, borderColor: `${accent}45`, boxShadow: `0 10px 26px ${accent}26` }}>
          <div className="et-avatar-ring" style={{ background: `linear-gradient(135deg, ${accent}, ${accent}66)`, boxShadow: `0 6px 16px ${accent}55` }}>
            {node.photo && !badPhotos.has(node.id)
              ? <img className="et-avatar et-avatar-img" src={node.photo} alt={node.name}
                  onError={() => setBadPhotos(s => new Set(s).add(node.id))} />
              : <div className="et-avatar" style={{ background: `linear-gradient(135deg, ${accent}, ${accent}cc)` }}>{initials(node.name)}</div>}
          </div>
          <div className="et-name" title={node.name}>{node.name}</div>
          <div className="et-role" style={{ background: `${accent}1f`, color: accent }}>{node.role}</div>
        </div>
      </div>
    );
  };

  return (
    <Modal isOpen={open} toggle={onClose} centered backdrop="static" contentClassName="et-modal whm-addmdl" modalClassName="et-modal-wrap mp-tealf" backdropClassName="mp-tealf-backdrop">
      <style>{ET_TREE_CSS}</style>
      <div className="spi-mdl-head">
        <div className="spi-mdl-head-left">
          <div className="spi-mdl-head-ico"><i className="ri-organization-chart" style={{ fontSize: 20 }} /></div>
          <div className="min-w-0">
            <div className="spi-mdl-title">Employee Tree</div>
            <div className="spi-mdl-sub">{(department?.name ?? 'Department')}{/department/i.test(department?.name ?? '') ? '' : ' Department'}</div>
          </div>
        </div>
        <button type="button" className="spi-mdl-x" onClick={onClose} aria-label="Close"><i className="ri-close-line" style={{ fontSize: 18 }} /></button>
      </div>
      <ModalBody className="et-modal-body" style={{ padding: '22px 12px 26px' }}>
        {loading ? (
          <div className="text-center py-5"><Spinner /></div>
        ) : error ? (
          <div className="text-center text-danger py-4">{error}</div>
        ) : roots && roots.length ? (
          <div className="et-scroll" ref={scrollRef}>
            <div className="et-zoom-box" style={{ width: chart.width * zoom, height: chart.height * zoom }}>
              <div className="et-canvas" style={{ width: chart.width, height: chart.height, transform: `scale(${zoom})` }}>
                <svg className="et-lines" width={chart.width} height={chart.height} aria-hidden>
                  <path d={chart.lines} />
                </svg>
                {chart.placed.map(p => renderNode(p.node, p.left, p.top))}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-center text-muted py-4">No employees in this department yet.</div>
        )}
      </ModalBody>
      <div className="spi-mdl-foot">
        <span className="whm-footnote"><i className="ri-information-line" style={{ fontSize: 15, color: '#0891b2' }} /> Reporting lines in this department</span>
        <div className="spi-mdl-foot-btns">
          {chart.placed.length > 0 && (
            <div className="et-zoom" role="group" aria-label="Zoom">
              <button type="button" className="et-zoom-btn" onClick={() => zoomBy(-0.1)} disabled={zoom <= 0.4} aria-label="Zoom out" title="Zoom out">
                <i className="ri-zoom-out-line" />
              </button>
              <button type="button" className="et-zoom-val" onClick={() => setZoom(ET_ZOOM_DEFAULT)} title="Reset to 75%">
                {Math.round(zoom * 100)}%
              </button>
              <button type="button" className="et-zoom-btn" onClick={() => zoomBy(0.1)} disabled={zoom >= 1.5} aria-label="Zoom in" title="Zoom in">
                <i className="ri-zoom-in-line" />
              </button>
            </div>
          )}
          <button type="button" className="spi-mdl-cancel" onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
}

type OrgNode = { id: string; children?: OrgNode[] };
const ET_CARD_W = 150;
const ET_CARD_H = 150;
const ET_GAP_X = 30;
const ET_GAP_Y = 58;

function layoutOrgChart<T extends OrgNode>(roots: T[]) {
  type Item = { node: T; x: number; depth: number; parentId: string | null };
  type Sub = { items: Item[]; left: number[]; right: number[] };

  const lay = (node: T, depth: number, parentId: string | null): Sub => {
    const kids = (node.children ?? []) as T[];
    const self: Item = { node, x: 0, depth, parentId };
    if (!kids.length) return { items: [self], left: [0], right: [0] };

    const subs = kids.map(k => lay(k, depth + 1, node.id));
    const offsets: number[] = [];
    const accL: number[] = [];
    const accR: number[] = [];
    subs.forEach((s, i) => {
      let off = 0;
      if (i > 0) {
        off = -Infinity;
        const n = Math.min(accR.length, s.left.length);
        for (let d = 0; d < n; d++) off = Math.max(off, accR[d] - s.left[d] + ET_CARD_W + ET_GAP_X);
      }
      offsets.push(off);
      s.left.forEach((v, d) => { accL[d] = accL[d] === undefined ? v + off : Math.min(accL[d], v + off); });
      s.right.forEach((v, d) => { accR[d] = accR[d] === undefined ? v + off : Math.max(accR[d], v + off); });
    });
    const mid = (offsets[0] + offsets[offsets.length - 1]) / 2;
    const items: Item[] = [self];
    subs.forEach((s, i) => s.items.forEach(it => items.push({ ...it, x: it.x + offsets[i] - mid })));
    return { items, left: [0, ...accL.map(v => v - mid)], right: [0, ...accR.map(v => v - mid)] };
  };

  const virtual = { id: '__root', children: roots } as unknown as T;
  const items = roots.length ? lay(virtual, -1, null).items.filter(it => it.node.id !== '__root') : [];
  if (!items.length) return { placed: [] as { node: T; left: number; top: number }[], lines: '', width: 0, height: 0 };

  let minX = Math.min(...items.map(i => i.x));
  const maxX = Math.max(...items.map(i => i.x));
  if (roots.length === 1) {
    const rootX = items.find(i => i.node.id === roots[0].id)!.x;
    minX = rootX - Math.max(rootX - minX, maxX - rootX);
  }
  const rowH = ET_CARD_H + ET_GAP_Y;
  const pos = new Map<string, { left: number; top: number }>();
  items.forEach(i => pos.set(i.node.id, { left: i.x - minX, top: i.depth * rowH }));

  let lines = '';
  items.forEach(i => {
    if (!i.parentId || i.parentId === '__root') return;
    const p = pos.get(i.parentId)!;
    const c = pos.get(i.node.id)!;
    const px = p.left + ET_CARD_W / 2;
    const py = p.top + ET_CARD_H;
    const my = py + ET_GAP_Y / 2;
    const cx = c.left + ET_CARD_W / 2;
    lines += `M${px} ${py}V${my}H${cx}V${c.top}`;
  });

  const width = roots.length === 1
    ? 2 * (items.find(i => i.node.id === roots[0].id)!.x - minX) + ET_CARD_W
    : maxX - minX + ET_CARD_W;
  const height = Math.max(...items.map(i => i.depth)) * rowH + ET_CARD_H;
  return { placed: items.map(i => ({ node: i.node, ...pos.get(i.node.id)! })), lines, width, height };
}

const ET_TREE_CSS = `
.et-zoom-box { position: relative; margin: 0 auto; }
.et-canvas { position: absolute; top: 0; left: 0; transform-origin: 0 0; transition: transform .15s ease; }
.et-zoom {
  display: inline-flex; align-items: center; height: 40px; padding: 3px; gap: 2px;
  border: 1px solid #cfe8ef; border-radius: 12px; background: #fff;
}
.et-zoom-btn, .et-zoom-val {
  height: 32px; border: 0; border-radius: 9px; background: transparent; color: #0e7490;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  font-family: inherit; transition: background .15s;
}
.et-zoom-btn { width: 32px; font-size: 16px; }
.et-zoom-val { min-width: 52px; padding: 0 6px; font-size: 12.5px; font-weight: 700; }
.et-zoom-btn:hover:not(:disabled), .et-zoom-val:hover { background: #ecfeff; }
.et-zoom-btn:disabled { opacity: .4; cursor: not-allowed; }
[data-bs-theme="dark"] .et-zoom { background: rgba(255,255,255,.04); border-color: rgba(34,211,238,.25); }
[data-bs-theme="dark"] .et-zoom-btn, [data-bs-theme="dark"] .et-zoom-val { color: #67e8f9; }
[data-bs-theme="dark"] .et-zoom-btn:hover:not(:disabled), [data-bs-theme="dark"] .et-zoom-val:hover { background: rgba(34,211,238,.12); }
.et-lines { position: absolute; inset: 0; overflow: visible; pointer-events: none; }
.et-lines path { fill: none; stroke: rgba(8,145,178,0.35); stroke-width: 2; }
.et-pos { position: absolute; width: ${ET_CARD_W}px; }
.et-canvas .et-node { width: ${ET_CARD_W}px; height: ${ET_CARD_H}px; min-height: 0; box-sizing: border-box; overflow: hidden; justify-content: center; }
.et-canvas .et-name { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; max-width: 100%; }
.et-modal-wrap .modal-dialog { width: min(1200px, 94vw); max-width: min(1200px, 94vw); }
.et-modal {
  border-radius: 26px !important; overflow: hidden; border: 1px solid rgba(255,255,255,.7);
  box-shadow: 0 50px 120px -30px rgba(8,47,73,.7), 0 0 0 6px rgba(255,255,255,.12);
  width: min(1200px, 94vw); max-width: 100%; margin: 0 auto;
}
.et-modal-body {
  position: relative;
  height: 70vh; overflow: hidden;
  background:
    radial-gradient(circle at 10% 8%,  rgba(34,211,238,0.14), transparent 26%),
    radial-gradient(circle at 90% 90%, rgba(8,145,178,0.10),  transparent 28%),
    linear-gradient(180deg, #f4fbfd 0%, #eef7fa 100%);
}
.et-scroll { position: relative; z-index: 1; height: 100%; overflow: auto; padding: 16px 6px 8px; box-sizing: border-box; }
.et-tree { display: inline-block; text-align: center; }
.et-avatar-img { object-fit: cover; background: var(--vz-card-bg); }
.et-tree ul { position: relative; padding: 26px 0 0; margin: 0; display: flex; justify-content: center; list-style: none; }
.et-tree li { position: relative; padding: 26px 8px 0; list-style: none; }
.et-tree li::before, .et-tree li::after {
  content: ''; position: absolute; top: 0; right: 50%; width: 50%; height: 26px;
  border-top: 2px solid rgba(8,145,178,0.35);
}
.et-tree li::after { right: auto; left: 50%; border-left: 2px solid rgba(8,145,178,0.35); }
.et-tree li:only-child::before, .et-tree li:only-child::after { display: none; }
.et-tree li:only-child { padding-top: 26px; }
.et-tree li:first-child::before, .et-tree li:last-child::after { border: 0 none; }
.et-tree li:last-child::before { border-right: 2px solid rgba(8,145,178,0.35); border-radius: 0 7px 0 0; }
.et-tree li:first-child::after { border-radius: 7px 0 0 0; }
.et-tree ul ul::before {
  content: ''; position: absolute; top: 0; left: 50%; width: 0; height: 26px;
  border-left: 2px solid rgba(8,145,178,0.35);
}
.et-tree > ul { padding-top: 0; }
.et-node {
  display: inline-flex; flex-direction: column; align-items: center; justify-content: flex-start; gap: 7px;
  width: 150px; min-height: 148px; padding: 14px 10px 12px; border-radius: 14px;
  border: 1px solid rgba(34,211,238,0.12); background: var(--vz-card-bg);
  box-shadow: 0 8px 20px rgba(76,29,149,0.10); transition: transform .15s ease, box-shadow .15s ease;
}
.et-node:hover { transform: translateY(-3px); box-shadow: 0 14px 28px rgba(8,145,178,0.22); }
.et-modal .spi-mdl-head { border-radius: 25px 25px 0 0; }
.et-modal .spi-mdl-foot { padding: 12px 22px; border-top-color: #e3f1f5; background: #eef7fa; }
.et-modal .spi-mdl-cancel { height: 42px; border-radius: 12px; }
[data-bs-theme="dark"] .et-modal-body { background: #0b1626; }
[data-bs-theme="dark"] .et-modal .spi-mdl-foot { background: #0b1626; border-top-color: rgba(148,163,184,.16); }
.et-avatar-ring {
  padding: 3px; border-radius: 50%; display: inline-flex;
}
.et-avatar {
  width: 46px; height: 46px; border-radius: 50%; color: #fff; display: flex;
  align-items: center; justify-content: center; font-weight: 800; font-size: 16px;
  border: 2.5px solid var(--vz-card-bg);
}
.et-name { font-weight: 700; font-size: 12.5px; line-height: 1.25; color: var(--vz-body-color); text-align: center; }
.et-role {
  display: inline-block; padding: 3px 10px; border-radius: 999px;
  font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: .04em;
  text-align: center; line-height: 1.35;
}
`;

function AuditHistoryModal({
  open,
  onClose,
  masterTitle,
  record,
  primaryLabel,
}: {
  open: boolean;
  onClose: () => void;
  masterTitle: string;
  record: any | null;
  primaryLabel: string;
}) {
  type Event = {
    kind: 'created' | 'updated';
    title: string;
    user: string;
    at: string;
  };

  const events: Event[] = useMemo(() => {
    if (!record) return [];
    const list: Event[] = [];
    const fmt = (raw: any): string => {
      if (!raw) return '—';
      const d = new Date(raw);
      if (isNaN(d.getTime())) return String(raw);
      const pad = (n: number) => String(n).padStart(2, '0');
      const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      return `${pad(d.getDate())}-${months[d.getMonth()]}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const userLabel = record.creator_name || 'System';

    list.push({
      kind: 'created',
      title: 'Created',
      user: userLabel,
      at: fmt(record.created_at),
    });

    if (record.updated_at && record.updated_at !== record.created_at) {
      list.push({
        kind: 'updated',
        title: 'Updated',
        user: userLabel,
        at: fmt(record.updated_at),
      });
    }

    return list;
  }, [record]);

  if (!open) return null;
  return (
    <MasterPopup
      size="narrow"
      icon={MasterIcon.clock(null)}
      title={`Audit History — ${masterTitle}`}
      sub={record ? `Record #${record.id}${primaryLabel ? ` · ${primaryLabel}` : ''}` : undefined}
      onClose={onClose}
      footer={<MasterPopupButton onClick={onClose}>Close</MasterPopupButton>}
    >
      <MasterPopupCard icon={MasterIcon.clock()} title="Record History" count={events.length}>
        {events.length === 0 ? (
          <MasterPopupEmpty icon={MasterIcon.clock(null)} title="No history yet">No history available for this record.</MasterPopupEmpty>
        ) : (
          <MasterTimeline>
            {events.map((ev, idx) => (
              <MasterTimelineItem
                key={idx}
                tone={ev.kind === 'created' ? 'teal' : 'amber'}
                icon={ev.kind === 'created' ? MasterIcon.plus(15, 2.6) : MasterIcon.edit(15)}
                title={ev.title}
                byLabel={`${ev.title} by:`}
                by={ev.user}
                at={ev.at}
              />
            ))}
          </MasterTimeline>
        )}
      </MasterPopupCard>
    </MasterPopup>
  );
}

const UOM_SHORT_CODE_DICT: Record<string, string> = {
  'kilogram': 'Kg', 'kilo': 'Kg', 'kg': 'Kg',
  'gram': 'g', 'milligram': 'mg',
  'ton': 'T', 'metric ton': 'Mt', 'tonne': 'Mt', 'tonnes': 'Mt',
  'pound': 'Lb', 'pounds': 'Lb', 'ounce': 'Oz', 'ounces': 'Oz',
  'liter': 'Ltr', 'litre': 'Ltr', 'liters': 'Ltr', 'litres': 'Ltr',
  'milliliter': 'Ml', 'millilitre': 'Ml',
  'gallon': 'Gal', 'cubic meter': 'Cbm', 'cubic metre': 'Cbm',
  'meter': 'm', 'metre': 'm', 'meters': 'm', 'metres': 'm',
  'centimeter': 'Cm', 'centimetre': 'Cm', 'centimeters': 'Cm', 'centimetres': 'Cm',
  'millimeter': 'Mm', 'millimetre': 'Mm', 'millimeters': 'Mm', 'millimetres': 'Mm',
  'milimeter': 'Mm', 'milimetre': 'Mm', 'milimeters': 'Mm', 'milimetres': 'Mm',
  'kilometer': 'Km', 'kilometre': 'Km', 'kilometers': 'Km', 'kilometres': 'Km',
  'killogram': 'Kg', 'killograms': 'Kg', 'kilograms': 'Kg',
  'inch': 'IN', 'inches': 'IN', 'foot': 'FT', 'feet': 'FT', 'yard': 'YD', 'yards': 'YD',
  'piece': 'PCS', 'pieces': 'PCS', 'pcs': 'PCS',
  'box': 'BOX', 'boxes': 'BOX',
  'carton': 'CTN', 'cartons': 'CTN',
  'bag': 'BAG', 'bags': 'BAG',
  'dozen': 'DOZ', 'dozens': 'DOZ',
  'pack': 'PK', 'packs': 'PK', 'pallet': 'PLT', 'pallets': 'PLT',
  'roll': 'ROL', 'rolls': 'ROL', 'sheet': 'SHT', 'sheets': 'SHT',
  'unit': 'UNIT', 'units': 'UNIT',
  'set': 'SET', 'sets': 'SET', 'pair': 'PR', 'pairs': 'PR',
  'barrel': 'BBL', 'drum': 'DR', 'bottle': 'BTL',
};
function deriveValue(slug: string, fieldName: string, sourceValue: string): string {
  const raw = (sourceValue || '').trim();
  if (!raw) return '';
  if (slug === 'uom' && fieldName === 'short_code') {
    const key = raw.toLowerCase();
    if (UOM_SHORT_CODE_DICT[key]) return UOM_SHORT_CODE_DICT[key];
    const words = raw.split(/\s+/);
    if (words.length > 1) {
      return words.map(w => (w[0] || '').toUpperCase()).join('').slice(0, 4);
    }
    return raw.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  }
  return raw.toUpperCase().slice(0, 4);
}



function DesignationExtras() {
  const TIERS: { label: string; icon: string; bg: string; fg: string; border: string; bright: string }[] = [
    { label: 'Director / CEO',           icon: 'ri-vip-crown-fill', bg: '#fef3c7', fg: '#92400e', border: '#f59e0b', bright: '#f59e0b' },
    { label: 'Head of Department (HOD)', icon: 'ri-medal-2-fill',   bg: '#ede9fe', fg: '#6d28d9', border: '#8b5cf6', bright: '#a78bfa' },
    { label: 'Team Leader',              icon: 'ri-team-fill',      bg: '#dbeafe', fg: '#1d4ed8', border: '#3b82f6', bright: '#60a5fa' },
    { label: 'Executive',                icon: 'ri-user-star-fill', bg: '#ccfbf1', fg: '#0d9488', border: '#14b8a6', bright: '#2dd4bf' },
    { label: 'Employee',                 icon: 'ri-user-3-fill',    bg: '#dcfce7', fg: '#15803d', border: '#22c55e', bright: '#4ade80' },
    { label: 'Intern / Trainee',         icon: 'ri-book-open-fill', bg: '#f1f5f9', fg: '#475569', border: '#94a3b8', bright: '#94a3b8' },
  ];

  return (
    <div className="dsn-extras">
      <div className="dsn-hier-row">
        <span className="dsn-hier-label">Hierarchy</span>
        {TIERS.map((t, i) => (
          <span key={t.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span
              className="dsn-hier-chip"
              style={{ '--hc-bg': t.bg, '--hc-fg': t.fg, '--hc-bd': t.border, '--hc-br': t.bright } as React.CSSProperties}
            >
              <i className={t.icon} style={{ fontSize: 13 }} />
              {t.label}
            </span>
            {i < TIERS.length - 1 && <i className="ri-arrow-right-s-line dsn-hier-arrow" />}
          </span>
        ))}
      </div>
    </div>
  );
}

function RolesExtras({ records }: { records: any[] }) {
  const total = records.length;
  const primaryCount = records.filter(r => /primary/i.test(String(r.role_type ?? ''))).length;
  const ancillaryCount = records.filter(r => /ancillary|auxiliary|operational|administrative|functional/i.test(String(r.role_type ?? ''))).length;
  const activeCount = records.filter(r => String(r.status ?? '').toLowerCase() === 'active').length;
  const inactiveCount = records.filter(r => String(r.status ?? '').toLowerCase() !== 'active').length;
  const assignedCount = records.filter(r => Number(r.employees_count ?? 0) > 0).length;

  const KPIS = [
    { key: 'total',     label: 'Total Roles',     icon: 'ri-shield-fill',          deep: '#3d4eb1', bright: '#6691e7', accent: 'linear-gradient(135deg,#3d4eb1 0%,#6691e7 100%)', tint: 'rgba(102,145,231,0.10)', value: total },
    { key: 'primary',   label: 'Primary Roles',   icon: 'ri-star-fill',            deep: '#6940d8', bright: '#a78bfa', accent: 'linear-gradient(135deg,#6940d8 0%,#a78bfa 100%)', tint: 'rgba(167,139,250,0.12)', value: primaryCount },
    { key: 'ancillary', label: 'Ancillary Roles', icon: 'ri-time-fill',            deep: '#e08a1a', bright: '#fbbf60', accent: 'linear-gradient(135deg,#e08a1a 0%,#fbbf60 100%)', tint: 'rgba(247,184,75,0.12)', value: ancillaryCount },
    { key: 'active',    label: 'Active',          icon: 'ri-checkbox-circle-fill', deep: '#089d7a', bright: '#34d4ad', accent: 'linear-gradient(135deg,#089d7a 0%,#34d4ad 100%)', tint: 'rgba(52,212,173,0.12)', value: activeCount },
    { key: 'assigned',  label: 'Assigned',        icon: 'ri-user-3-fill',          deep: '#1e6dd6', bright: '#5fc8ff', accent: 'linear-gradient(135deg,#1e6dd6 0%,#5fc8ff 100%)', tint: 'rgba(95,200,255,0.14)', value: assignedCount },
    { key: 'inactive',  label: 'Inactive',        icon: 'ri-forbid-fill',          deep: '#d63a5e', bright: '#ff8b9b', accent: 'linear-gradient(135deg,#d63a5e 0%,#ff8b9b 100%)', tint: 'rgba(255,139,155,0.12)', value: inactiveCount },
  ];

  return <MpKpiCards items={KPIS.map(k => ({ key: k.key, label: k.label, icon: k.icon, value: k.value }))} />;
}

function KpiExtras({ records }: { records: any[] }) {
  const total = records.length;
  const numCount       = records.filter(r => /numeric|number/i.test(String(r.target_type ?? ''))).length;
  const currencyCount  = records.filter(r => /currency/i.test(String(r.target_type ?? ''))).length;
  const booleanCount   = records.filter(r => /boolean|done/i.test(String(r.target_type ?? ''))).length;
  const highCount      = records.filter(r => /high|critical/i.test(String(r.priority ?? ''))).length;

  const KPIS = [
    { key: 'total',     label: 'Total KPIs',           sub: 'All KPIs',         icon: 'ri-bar-chart-2-fill',   tag: 'ALL',  deep: '#3d4eb1', bright: '#6691e7', accent: 'linear-gradient(135deg,#3d4eb1 0%,#6691e7 100%)', value: total },
    { key: 'numeric',   label: 'Number Target',        sub: 'Number Target',    icon: 'ri-hashtag',            tag: 'NUM',  deep: '#1d4ed8', bright: '#60a5fa', accent: 'linear-gradient(135deg,#1d4ed8 0%,#60a5fa 100%)', value: numCount },
    { key: 'currency',  label: 'Currency Target',      sub: 'Currency Target',  icon: 'ri-money-dollar-circle-fill', tag: 'CUR', deep: '#0f766e', bright: '#2dd4bf', accent: 'linear-gradient(135deg,#0f766e 0%,#2dd4bf 100%)', value: currencyCount },
    { key: 'boolean',   label: 'Done/Not Done Target', sub: 'Done/Not Done',    icon: 'ri-check-double-fill',  tag: 'D/N',  deep: '#6d28d9', bright: '#a78bfa', accent: 'linear-gradient(135deg,#6d28d9 0%,#a78bfa 100%)', value: booleanCount },
    { key: 'priority',  label: 'High Priority',        sub: 'Priority Level',   icon: 'ri-alarm-warning-fill', tag: 'HIGH', deep: '#b91c1c', bright: '#ef4444', accent: 'linear-gradient(135deg,#b91c1c 0%,#ef4444 100%)', value: highCount },
  ];

  return (
    <div className="kpi-extras">

      <div className="kpi-cards">
        {KPIS.map(k => (
          <div
            className="kpi-card"
            key={k.key}
            title={k.label}
            style={{
              ['--kpi-deep' as any]: k.deep,
              ['--kpi-bright' as any]: k.bright,
              ['--kpi-accent' as any]: k.accent,
            }}
          >
            <div className="kpi-card-text">
              <span className="kpi-card-label">{k.label}</span>
              <span className="kpi-card-num">{k.value}</span>
            </div>
            <span
              className="kpi-card-icon"
              style={{
                background: k.accent,
                boxShadow: `0 4px 10px ${k.bright}55, inset 0 1px 0 rgba(255,255,255,0.25)`,
              }}
            >
              <i className={k.icon} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function KpiInlineFilters({
  refData,
  roleFilter,     setRoleFilter,
  targetFilter,   setTargetFilter,
  priorityFilter, setPriorityFilter,
}: {
  refData: Record<string, any[]>;
  roleFilter: string;
  setRoleFilter: (v: string) => void;
  targetFilter: string;
  setTargetFilter: (v: string) => void;
  priorityFilter: string;
  setPriorityFilter: (v: string) => void;
}) {
  const TARGETS = ['Numeric', 'Percentage', 'Currency', 'Boolean', 'Date-based', 'Rating'];
  const PRIORITIES = ['Critical', 'High', 'Medium', 'Low'];
  const roles = refData['roles'] || [];
  return (
    <div className="kpi-inline-filters d-flex align-items-center flex-wrap" style={{ gap: 12 }}>
      <div className="kpi-il-group">
        <span className="kpi-il-label">Role</span>
        <div style={{ minWidth: 150 }}>
          <MasterSelect
            value={roleFilter}
            onChange={(v) => setRoleFilter(v || 'all')}
            options={[
              { value: 'all', label: 'All Roles' },
              ...roles.map((r: any) => ({ value: String(r.id), label: String(r.name) })),
            ]}
            placeholder="All Roles"
          />
        </div>
      </div>
      <div className="kpi-il-group">
        <span className="kpi-il-label">Target</span>
        <div style={{ minWidth: 140 }}>
          <MasterSelect
            value={targetFilter}
            onChange={(v) => setTargetFilter(v || 'all')}
            options={[{ value: 'all', label: 'All Types' }, ...TARGETS.map(t => ({ value: t, label: t }))]}
            placeholder="All Types"
          />
        </div>
      </div>
      <div className="kpi-il-group">
        <span className="kpi-il-label">Priority</span>
        <div style={{ minWidth: 120 }}>
          <MasterSelect
            value={priorityFilter}
            onChange={(v) => setPriorityFilter(v || 'all')}
            options={[{ value: 'all', label: 'All' }, ...PRIORITIES.map(p => ({ value: p, label: p }))]}
            placeholder="All"
          />
        </div>
      </div>
    </div>
  );
}

function iconForField(f: FieldDef): string {
  const n = (f.n || '').toLowerCase();
  if (f.ref) return 'ri-links-line';
  if (f.t === 'email' || n.includes('email')) return 'ri-mail-line';
  if (n.includes('phone') || n.includes('mobile') || n.includes('whatsapp')) return 'ri-phone-line';
  if (n === 'name' || n.endsWith('_name') || n.includes('title') || n.includes('holder')) return 'ri-user-3-line';
  if (n.includes('address')) return 'ri-map-pin-line';
  if (n === 'city' || n === 'taluka' || n === 'district') return 'ri-map-2-line';
  if (n.includes('state') || n.includes('country') || n.includes('region')) return 'ri-earth-line';
  if (n.includes('pincode') || n.includes('postal') || n.includes('zip')) return 'ri-mail-send-line';
  if (n.includes('website') || n.includes('url') || n === 'domain') return 'ri-global-line';
  if (n.includes('gst') || n.includes('pan') || n === 'iec' || n === 'cin' || n.includes('tax')) return 'ri-file-list-3-line';
  if (n.includes('bank') || n.includes('account_number')) return 'ri-bank-line';
  if (n.includes('ifsc') || n.includes('swift') || n.includes('short_code') || (n.includes('code') && !n.includes('country'))) return 'ri-qr-code-line';
  if (n.includes('price') || n.includes('amount') || n.includes('fee') || n.includes('cost') || n.includes('rate') || n.includes('salary')) return 'ri-coins-line';
  if (n === 'status') return 'ri-pulse-line';
  if (n.includes('description') || n.includes('note') || n.includes('detail') || n.includes('remark')) return 'ri-file-text-line';
  if (n.includes('logo') || n.includes('image') || n.includes('icon') || n.includes('photo')) return 'ri-image-line';
  if (n.includes('quantity') || n === 'qty' || n.includes('count')) return 'ri-hashtag';
  if (n.includes('currency')) return 'ri-coins-line';
  if (n.includes('weight')) return 'ri-scales-line';
  if (n.includes('color') || n.includes('colour')) return 'ri-palette-line';
  if (n.includes('category') || n.includes('type')) return 'ri-price-tag-3-line';
  if (n === 'slug') return 'ri-link';
  if (f.t === 'textarea') return 'ri-align-left';
  if (f.t === 'number') return 'ri-hashtag';
  if (f.t === 'date' || n.includes('date') || n.endsWith('_at')) return 'ri-calendar-line';
  if (f.t === 'select') return 'ri-list-check-2';
  return 'ri-edit-box-line';
}

function CharCount({ name, max }: { name: string; max: number }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [len, setLen] = useState(0);

  useEffect(() => {
    const el = ref.current?.closest('.mk-f__box')?.querySelector(
      `input[name="${name}"], textarea[name="${name}"]`,
    ) as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el) return;
    const read = () => setLen(el.value.length);
    read();
    el.addEventListener('input', read);
    return () => el.removeEventListener('input', read);
  }, [name]);

  const full = len >= max;
  return (
    <span ref={ref} className={`mk-f__count${full ? ' is-full' : ''}`} title={`Up to ${max} characters`}>
      {len}/{max}
    </span>
  );
}

export function renderField(
  f: FieldDef,
  i: number,
  editing: any,
  viewOnly: boolean,
  refData: Record<string, any[]>,
  labelFieldForRef: (refSlug: string, fallback?: string) => string,
  fieldErrors: Record<string, string> = {},
  clearFieldError: (name: string) => void = () => {},
  defaultSpan: number = 4,
  allRecords: any[] = [],
  sublistValues: Record<string, any[]> = {},
  onSublistChange: (field: FieldDef, next: any[]) => void = () => {},
  apiAutogen: Record<string, string> = {},
  radioValues: Record<string, string> = {},
  onRadioChange: (name: string, value: string) => void = () => {},
  apiOpts: Record<string, any[]> = {},
): React.ReactNode {
  if (f.sec) {
    return (
      <div className="mk-span-full mk-f-sec" key={`sec-${i}`}>{f.sec}</div>
    );
  }

  if (f.t === 'sublist') {
    const items = sublistValues[f.n] || [];
    return (
      <div className="mk-span-full" key={f.n || `sub-${i}`}>
        {f.subDesc && <MasterFieldNote>{f.subDesc}</MasterFieldNote>}
        <InlineSublist
          field={f}
          value={items}
          viewOnly={viewOnly}
          onChange={(next) => onSublistChange(f, next)}
        />
      </div>
    );
  }

  const full = !!f.full || f.t === 'textarea' || f.t === 'radio';
  const isAutogen = (!!f.autogen || !!f.autogenApi) && !viewOnly;
  const apiAutogenVal = apiAutogen[f.n];
  const autogenVal = (isAutogen && editing == null)
    ? (apiAutogenVal || (f.autogen ? f.autogen(allRecords) : ''))
    : '';
  const rawDefaultVal = (isAutogen && editing == null) ? autogenVal : (editing?.[f.n] ?? '');
  const defaultVal = (() => {
    if (f.t !== 'number' || rawDefaultVal === '' || rawDefaultVal == null) return rawDefaultVal;
    const s = String(rawDefaultVal);
    const m = s.match(/^-?\d+/);
    return m ? m[0].replace(/^-/, '') : '';
  })();
  const err = fieldErrors[f.n];
  const onFieldChange = () => clearFieldError(f.n);
  const isTextarea = f.t === 'textarea';

  let input: React.ReactNode;
  if (f.ref) {
    const rows = refData[f.ref] || [];
    const labelField = f.refL || labelFieldForRef(f.ref);
    const buildLabel = (r: any): string => {
      if (f.refLFmt) {
        return f.refLFmt
          .replace(/\{(\w+)\}/g, (_m: string, k: string) => {
            const v = r[k];
            return v == null || v === '' ? '' : String(v);
          })
          .replace(/\s*\(\)\s*/g, '')
          .trim() || String(r[labelField] ?? r.id);
      }
      return String(r[labelField] ?? r.id);
    };
    let refRows = (f.ref === undefined || editing == null)
      ? rows
      : rows.filter((r: any) => String(r.id) !== String(editing.id));
    refRows = refRows.filter((r: any) =>
      mpStatusOf(r) === 'active' || (defaultVal != null && String(r.id) === String(defaultVal)));
    const cascadeKey = (f as any).cascadeFrom as string | undefined;
    if (cascadeKey) {
      const srcVal = radioValues[cascadeKey] ?? (editing != null ? String(editing[cascadeKey] ?? '') : '');
      if (srcVal) refRows = refRows.filter((r: any) => String(r[cascadeKey] ?? '') === String(srcVal));
    }
    let options = refRows.map((r: any) => ({
      value: String(r.id),
      label: buildLabel(r),
    }));
    if (f.noneLabel) {
      options = [{ value: '', label: f.noneLabel }, ...options];
    }
    input = (
      <MasterSelectField
        name={f.n}
        defaultValue={defaultVal == null ? '' : String(defaultVal)}
        options={options}
        placeholder={f.noneLabel || `Select ${f.l}…`}
        disabled={viewOnly}
        invalid={!!err}
        onChange={(v) => { onFieldChange(); onRadioChange(f.n, v); }}
      />
    );
  } else if (f.t === 'select') {
    let options = f.optsApi ? normalizeOpts(apiOpts[f.n] || []) : normalizeOpts(f.opts);
    if (f.optsApi && defaultVal != null && String(defaultVal) !== '' && !options.some(o => String(o.value) === String(defaultVal))) {
      options = [{ value: String(defaultVal), label: String(defaultVal) }, ...options];
    }
    if (f.noneLabel) {
      options = [{ value: '', label: f.noneLabel }, ...options];
    }
    const selectDefault = typeof defaultVal === 'boolean' ? (defaultVal ? '1' : '0') : defaultVal;
    input = (
      <MasterSelectField
        name={f.n}
        defaultValue={selectDefault != null && String(selectDefault) !== ''
          ? String(selectDefault)
          : (f.r ? (options[0]?.value ?? '') : '')}
        options={options}
        placeholder={f.noneLabel || 'Select…'}
        disabled={viewOnly}
        invalid={!!err}
        onChange={(v) => { onFieldChange(); onRadioChange(f.n, v); }}
      />
    );
  } else if (f.t === 'radio' && f.segmented) {
    const options = normalizeOpts(f.opts);
    const current = radioValues[f.n] ?? (defaultVal ? String(defaultVal) : (options[0]?.value ?? ''));
    input = (
      <div className="mp-seg" role="radiogroup" aria-label={f.l}>
        {options.map((o) => {
          const checked = String(current) === String(o.value);
          return (
            <label key={o.value} className={`mp-seg__opt${checked ? ' is-on' : ''}${viewOnly ? ' is-disabled' : ''}`}>
              <input
                type="radio"
                name={f.n}
                value={o.value}
                checked={checked}
                disabled={viewOnly}
                onChange={() => {
                  onRadioChange(f.n, String(o.value));
                  onFieldChange();
                }}
              />
              <span className="mp-seg__dot" />
              {o.label}
            </label>
          );
        })}
      </div>
    );
  } else if (f.t === 'radio') {
    const options = normalizeOpts(f.opts);
    const current = radioValues[f.n] ?? (defaultVal ? String(defaultVal) : (options[0]?.value ?? ''));
    input = (
      <>
        <input type="hidden" name={f.n} value={current} />
        <MasterChoices>
          {options.map((o) => (
            <MasterChoice
              key={o.value}
              icon={<i className={f.icon || iconForField(f)} />}
              title={o.label}
              desc={f.optDesc?.[o.value]}
              selected={String(current) === String(o.value)}
              disabled={viewOnly}
              onSelect={() => { onRadioChange(f.n, String(o.value)); onFieldChange(); }}
            />
          ))}
        </MasterChoices>
      </>
    );
  } else if (f.t === 'textarea') {
    input = (
      <MasterTextarea
        name={f.n}
        rows={3}
        placeholder={f.p}
        maxLength={typeof (f as any).maxLen === 'number' ? (f as any).maxLen : undefined}
        defaultValue={defaultVal}
        disabled={viewOnly}
        onInput={onFieldChange}
      />
    );
  } else if (f.t === 'date') {
    const todayIso = new Date().toISOString().slice(0, 10);
    input = (
      <MasterDateField
        name={f.n}
        defaultValue={defaultVal ? String(defaultVal) : ''}
        placeholder={f.p || 'Select date'}
        disabled={viewOnly}
        invalid={!!err}
        onChange={onFieldChange}
        minDate={f.futureOnly ? todayIso : undefined}
      />
    );
  } else if (f.t === 'file') {
    const isEdit = !!editing;
    const hintParts: string[] = [];
    if (f.accept) hintParts.push(f.accept);
    if (f.maxMb) hintParts.push(`Max ${f.maxMb}MB`);
    const existingPath: string | null = editing
      ? (editing[`${f.n}_path`] || editing[f.n] || null)
      : null;
    const serverUrl: string | null = editing
      ? (editing[`${f.n}_path_url`] || editing[`${f.n}_url`] || null)
      : null;
    const existingUrl = serverUrl || (existingPath ? resolveFileUrl(existingPath) : '');
    const existingName = existingPath ? String(existingPath).split('/').pop() : '';
    input = (
      <>
        {existingUrl && (
          <a href={existingUrl} target="_blank" rel="noopener noreferrer" className="mk-f__file-link" title={`View existing file (${existingName})`}>
            <i className="ri-attachment-line" />
            <span>{existingName || 'View existing file'}</span>
            <i className="ri-external-link-line" />
          </a>
        )}
        <MasterFileInput
          name={f.n}
          accept={f.accept}
          required={f.r && !isEdit}
          disabled={viewOnly}
          invalid={!!err}
          onChange={() => onFieldChange()}
        />
        {hintParts.length > 0 && (
          <MasterFieldNote>
            {hintParts.join(' · ')}
            {existingUrl && ' · upload a new file to replace the one above'}
          </MasterFieldNote>
        )}
      </>
    );
  } else {
    const SKIP_AUTOCAP_FIELDS = new Set([
      'code', 'iso_code', 'state_code', 'short_code', 'hsn_code',
      'gstin', 'pan', 'tan', 'cin', 'iec',
      'ifsc_code', 'swift_code', 'ad_code',
      'email', 'website', 'url', 'domain', 'phone', 'mobile', 'whatsapp',
      'pincode', 'postal_code', 'zip',
    ]);
    const shouldAutoCap = f.t === 'text' && !isAutogen && !SKIP_AUTOCAP_FIELDS.has(f.n);
    const NUMERIC_ONLY_FIELDS = new Set(['hsn_code']);
    const isNumericOnly = f.t === 'text' && NUMERIC_ONLY_FIELDS.has(f.n);

    const handleInput = (e: React.FormEvent<HTMLInputElement>) => {
      if (isNumericOnly) {
        const target = e.currentTarget;
        const v = target.value;
        const cleaned = v.replace(/\D/g, '');
        if (cleaned !== v) {
          const cursor = target.selectionStart;
          target.value = cleaned;
          if (cursor != null) {
            const next = Math.min(cursor, cleaned.length);
            target.setSelectionRange(next, next);
          }
        }
      } else if (shouldAutoCap) {
        const target = e.currentTarget;
        const v = target.value;
        const idx = v.search(/[a-zA-Z]/);
        if (idx !== -1 && v[idx] !== v[idx].toUpperCase()) {
          const cursor = target.selectionStart;
          target.value = v.slice(0, idx) + v[idx].toUpperCase() + v.slice(idx + 1);
          if (cursor != null) target.setSelectionRange(cursor, cursor);
        }
      }
      if (f.t === 'number') {
        const target = e.currentTarget;
        let cleaned = target.value.replace(/[^\d.]/g, '');
        const firstDot = cleaned.indexOf('.');
        if (firstDot !== -1) {
          cleaned = cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
        }
        if (target.value !== cleaned) {
          const cursor = Math.max(0, (target.selectionStart ?? cleaned.length) - (target.value.length - cleaned.length));
          target.value = cleaned;
          try { target.setSelectionRange(cursor, cursor); } catch {}
        }
      }
      onFieldChange();
    };

    const handleNumberKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (f.t !== 'number') return;
      if (['e', 'E', '+', '-', ','].includes(e.key)) {
        e.preventDefault();
      }
    };

    const TEXT_MAX = 50;
    const maxLength =
      f.t === 'text' && !isAutogen
        ? (typeof (f as any).maxLen === 'number' ? (f as any).maxLen : TEXT_MAX)
        : undefined;

    const numMin = f.t === 'number'
      ? (typeof (f as any).min === 'number' ? (f as any).min : 0)
      : undefined;
    const numMax = f.t === 'number'
      ? (typeof (f as any).max === 'number' ? (f as any).max : 999999999)
      : undefined;

    input = (
      <MasterInput
        type={f.t === 'email' ? 'email' : f.t === 'number' ? 'number' : 'text'}
        name={f.n}
        placeholder={f.p}
        maxLength={maxLength}
        min={numMin}
        max={numMax}
        inputMode={(f.t === 'number' || isNumericOnly) ? 'numeric' : undefined}
        key={isAutogen ? autogenVal : undefined}
        defaultValue={defaultVal}
        disabled={viewOnly}
        readOnlyLook={isAutogen || !!f.auto}
        onInput={handleInput}
        onKeyDown={handleNumberKeyDown}
      />
    );
  }
  const optTag = f.optionalLabel;
  const isMandatoryTag = !!optTag && /mandator/i.test(optTag);

  const textCap = (f.t === 'text' || (f.t === 'textarea' && typeof (f as any).maxLen === 'number'))
    && !isAutogen && !f.auto && !viewOnly
      ? (typeof (f as any).maxLen === 'number' ? (f as any).maxLen : 50)
      : null;

  return (
    <MasterField
      key={f.n || `f-${i}`}
      label={f.l}
      required={f.r}
      badge={isAutogen ? 'Auto' : undefined}
      hint={optTag ? <span className={isMandatoryTag ? 'mk-f__hint is-req' : undefined}>{optTag}</span> : undefined}
      error={err}
      fieldKey={f.n}
      className={full ? 'mk-span-full' : undefined}
    >
      {isTextarea && textCap !== null && f.n
        ? <div className="mk-f__box">{input}<CharCount name={f.n} max={textCap} /></div>
        : input}
    </MasterField>
  );
}
