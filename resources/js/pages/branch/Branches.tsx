import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Col, Row, Spinner } from 'reactstrap';
import DataTable, { ActionIcon } from '../../components/ui/DataTable';
import DeleteConfirmModal from '../../components/ui/DeleteConfirmModal';
import Tooltip from '../../components/ui/Tooltip';
import { Shimmer } from '../../components/ui/Shimmer';
import api from '../../api';
import { useToast } from '../../contexts/ToastContext';
import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import type { Branch, PaginatedResponse } from '../../types';
import { readBranchFormBundle, writeBranchFormBundle } from './branchFormBundleCache';

interface Props {
  onNavigate: (page: string, data?: any) => void;
}

const typeIconMap: Record<string, string> = {
  company: 'ri-building-line',
  division: 'ri-git-branch-line',
  factory: 'ri-home-gear-line',
  warehouse: 'ri-archive-2-line',
};

const AVATAR_COLORS = ['#405189', '#0ab39c', '#f7b84b', '#f06548', '#299cdb', '#9b72cf'];

type BranchStats = { total: number; active: number; inactive: number; users: number };
const BR_CACHE_TTL_MS = 60 * 1000;
const brPages = new Map<string, { rows: Branch[]; total: number; ts: number }>();
let brStatsCache: { ctx: string; stats: BranchStats; ts: number } | null = null;
let brEpoch = 0;
const BR_LOCAL_MAX = 25;
let brProbe: { ctx: string; rows: Branch[]; total: number; ts: number } | null = null;

api.interceptors.response.use(res => {
  const m = (res.config?.method || 'get').toLowerCase();
  if (m !== 'get' && m !== 'head' && m !== 'options') { brPages.clear(); brStatsCache = null; brProbe = null; brEpoch++; }
  return res;
});

const brCtx = () => {
  try {
    const uid = JSON.parse(localStorage.getItem('cbc_user') || 'null')?.id ?? '';
    return JSON.stringify([localStorage.getItem('cbc_token') || '', localStorage.getItem(`cbc_selected_branch_id_${uid}`) || '']);
  } catch { return ''; }
};
const brKey = (ctx: string, page: number, perPage: number, search: string, sort: { id: string; desc: boolean } | null) =>
  JSON.stringify([ctx, page, perPage, search, sort ? `${sort.id}:${sort.desc ? 'desc' : 'asc'}` : '']);
const brFresh = (ts: number) => Date.now() - ts < BR_CACHE_TTL_MS;
const savedBranchPerPage = () => {
  try {
    const saved = Number(localStorage.getItem('branches.perPage'));
    return Number.isFinite(saved) && saved > 0 && saved <= 100 ? saved : 10;
  } catch { return 10; }
};

export default function Branches({ onNavigate }: Props) {
  const toast = useToast();

  const [seed] = useState(() => {
    const ctx = brCtx();
    const probe = brProbe && brProbe.ctx === ctx ? brProbe : null;
    const st = brStatsCache && brStatsCache.ctx === ctx ? brStatsCache : null;
    if (!probe || !st) return null;
    if (probe.total <= BR_LOCAL_MAX) return { mode: 'local' as const, rows: probe.rows, total: probe.total, stats: st.stats };
    const hit = brPages.get(brKey(ctx, 0, savedBranchPerPage(), '', null));
    return hit ? { mode: 'server' as const, rows: hit.rows, total: hit.total, stats: st.stats } : null;
  });
  const [mode, setMode] = useState<'local' | 'server' | null>(() => seed?.mode ?? null);
  const [branches, setBranches] = useState<Branch[]>(() => seed?.rows ?? []);
  const [loading, setLoading] = useState(() => !seed);
  const [searchInput, setSearchInput] = useState('');
  const [deleting, setDeleting] = useState<number | null>(null);
  const [deleteModal, setDeleteModal] = useState<{ open: boolean; branch: Branch | null }>({ open: false, branch: null });
  const [exporting, setExporting] = useState(false);

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [perPage, setPerPageRaw] = useState<number>(savedBranchPerPage);
  const setPerPage = useCallback((n: number) => {
    const v = Math.max(1, Math.min(100, Math.floor(n) || 10));
    setPerPageRaw(v);
    try { localStorage.setItem('branches.perPage', String(v)); } catch { }
  }, []);
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(null);
  const [total, setTotal] = useState(() => seed?.total ?? 0);
  const [stats, setStats] = useState<BranchStats>(() => seed?.stats ?? { total: 0, active: 0, inactive: 0, users: 0 });
  const reqRef = useRef(0);
  const statsStale = useRef(true);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(0); }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchBranches = useCallback(async () => {
    const token = ++reqRef.current;
    const ctx = brCtx();
    const key = brKey(ctx, page, perPage, search, sort);
    const hit = brPages.get(key);
    const st = brStatsCache && brStatsCache.ctx === ctx ? brStatsCache : null;
    if (hit) {
      setBranches(hit.rows);
      setTotal(hit.total);
      if (st) { setStats(st.stats); statsStale.current = false; }
      if (brFresh(hit.ts) && st && brFresh(st.ts)) { setLoading(false); return; }
    }
    const wantStats = statsStale.current || !st || !brFresh(st.ts);
    const epoch = brEpoch;
    if (!hit) setLoading(true);
    try {
      const res = await api.get<PaginatedResponse<Branch> & { stats?: { total: number; active: number; users: number } }>('/branches', {
        params: {
          page: page + 1,
          per_page: perPage,
          ...(search ? { search, search_scope: 'full' } : {}),
          ...(sort ? { sort: sort.id, dir: sort.desc ? 'desc' : 'asc' } : {}),
          ...(wantStats ? { include_stats: 1 } : {}),
        },
      });
      if (token !== reqRef.current) return;
      setBranches(res.data.data);
      setTotal(Number(res.data.total) || 0);
      const s = res.data.stats;
      const next = s ? { total: s.total, active: s.active, inactive: s.total - s.active, users: s.users } : null;
      if (next) {
        setStats(next);
        statsStale.current = false;
      }
      if (epoch === brEpoch) {
        brPages.set(key, { rows: res.data.data, total: Number(res.data.total) || 0, ts: Date.now() });
        if (next) brStatsCache = { ctx, stats: next, ts: Date.now() };
      }
    } catch {
      if (token !== reqRef.current) return;
      if (hit) return;
      setBranches([]);
      setTotal(0);
    } finally {
      if (token === reqRef.current) setLoading(false);
    }
  }, [page, perPage, search, sort]);

  const applyProbe = useCallback((rows: Branch[], tot: number, s: BranchStats, ts: number) => {
    setStats(s);
    statsStale.current = false;
    if (tot <= BR_LOCAL_MAX) {
      setBranches(rows);
      setTotal(tot);
      setMode('local');
      return;
    }
    setPage(0);
    if (perPage <= BR_LOCAL_MAX && !search && !sort) {
      const first = rows.slice(0, perPage);
      setBranches(first);
      setTotal(tot);
      brPages.set(brKey(brCtx(), 0, perPage, '', null), { rows: first, total: tot, ts });
    }
    setMode('server');
  }, [perPage, search, sort]);

  const runProbe = useCallback(async () => {
    const token = ++reqRef.current;
    const ctx = brCtx();
    const hit = brProbe && brProbe.ctx === ctx ? brProbe : null;
    const st = brStatsCache && brStatsCache.ctx === ctx ? brStatsCache : null;
    if (hit && st) {
      applyProbe(hit.rows, hit.total, st.stats, hit.ts);
      if (brFresh(hit.ts) && brFresh(st.ts)) { setLoading(false); return; }
    } else {
      setLoading(true);
    }
    const epoch = brEpoch;
    try {
      const res = await api.get<PaginatedResponse<Branch> & { stats?: { total: number; active: number; users: number } }>('/branches', {
        params: { page: 1, per_page: BR_LOCAL_MAX, include_stats: 1 },
      });
      if (token !== reqRef.current) return;
      const rows = res.data.data;
      const tot = Number(res.data.total) || 0;
      const s = res.data.stats;
      const next = s
        ? { total: s.total, active: s.active, inactive: s.total - s.active, users: s.users }
        : { total: tot, active: 0, inactive: 0, users: 0 };
      const now = Date.now();
      if (epoch === brEpoch) {
        brProbe = { ctx, rows, total: tot, ts: now };
        brStatsCache = { ctx, stats: next, ts: now };
      }
      applyProbe(rows, tot, next, now);
    } catch {
      if (token !== reqRef.current) return;
      if (hit) return;
      setBranches([]);
      setTotal(0);
      setMode('local');
    } finally {
      if (token === reqRef.current) setLoading(false);
    }
  }, [applyProbe]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { runProbe(); }, []);

  useEffect(() => { if (mode === 'server') fetchBranches(); }, [mode, fetchBranches]);

  const filtered = useMemo(() => {
    if (mode !== 'local') return branches;
    const q = searchInput.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter(b =>
      [b.name, b.code, b.branch_type, b.industry, b.city, b.state, b.contact_person, b.email, b.phone]
        .filter(Boolean)
        .some(v => String(v).toLowerCase().includes(q))
    );
  }, [mode, branches, searchInput]);

  /* Warm the BranchForm master bundle in the background.
   *
   * BranchForm.tsx needs /branches/form-bundle (countries + states + a
   * fresh next_code). By fetching the masters portion the moment the
   * Branches list page mounts, country/state dropdowns hydrate
   * synchronously when the user clicks "Add Branch" — next_code still
   * gets refreshed on each modal open but the dropdowns are instant.
   *
   * Skips when a fresh cached copy is already present. Uses
   * requestIdleCallback (with a setTimeout fallback) so the warm-up
   * never competes with the visible list render. */
  useEffect(() => {
    if (readBranchFormBundle()) return;
    const warm = () => {
      api.get('/branches/form-bundle')
        .then(res => {
          // Cache only the static masters portion — next_code is mutable
          // per-tenant and must stay fresh per modal open.
          writeBranchFormBundle({
            countries: res.data?.countries ?? [],
            states: res.data?.states ?? [],
          });
        })
        .catch(() => { /* silent — form will retry on open */ });
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (h: number) => void;
    };
    const handle = w.requestIdleCallback ? w.requestIdleCallback(warm) : window.setTimeout(warm, 800);
    return () => {
      if (w.requestIdleCallback) w.cancelIdleCallback?.(handle);
      else window.clearTimeout(handle);
    };
  }, []);


  const openDeleteModal = (branch: Branch) => {
    setDeleteModal({ open: true, branch });
  };

  const confirmDelete = async () => {
    if (!deleteModal.branch) return;
    const branch = deleteModal.branch;
    setDeleting(branch.id);
    try {
      await api.delete(`/branches/${branch.id}`);
      toast.success('Branch Deleted', `"${branch.name}" has been deleted successfully`);
      setDeleteModal({ open: false, branch: null });
      statsStale.current = true;
      if (mode === 'server') fetchBranches();
      else runProbe();
    } catch (err: any) {
      toast.error('Delete Failed', err.response?.data?.message || 'Failed to delete branch');
    } finally {
      setDeleting(null);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const all = (await api.get<PaginatedResponse<Branch>>('/branches', { params: { per_page: 9999 } })).data.data;
      const rows = all.map((b, i) => ({
        '#': i + 1,
        'Branch': b.name,
        'Code': b.code || '',
        'Type': b.branch_type || '',
        'Industry': b.industry || '',
        'Contact Person': b.contact_person || '',
        'Email': b.email || '',
        'Phone': b.phone || '',
        'City': b.city || '',
        'State': b.state || '',
        // Letterhead / export-house compliance — included so the export
        // is a complete branch snapshot (audit, compliance teams need it).
        'GST Number': b.gst_number || '',
        'GST State Code': b.gst_state_code || '',
        'PAN Number': b.pan_number || '',
        'CIN': b.cin || '',
        'IEC': b.iec || '',
        'Drug License': b.drug_license || '',
        'PCPNDT No': b.pcpndt_no || '',
        'AEO Code': b.aeo_code || '',
        'One Star File No': b.one_star_file_no || '',
        'One Star UDIN No': b.one_star_udin_no || '',
        'Users': b.users_count ?? 0,
        'Status': b.status,
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Branches');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      saveAs(new Blob([buf]), `Branches_${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success('Exported', `${all.length} branches exported to Excel`);
    } catch {
      toast.error('Export Failed', 'Could not export branches');
    } finally {
      setExporting(false);
    }
  };

  // ── Clients-page style compact action button ──
  const ActionBtn = ({
    title, icon, onClick, disabled, solid,
  }: { title: string; icon: string; color?: string; onClick: () => void; disabled?: boolean; solid?: boolean }) => (
    <Tooltip label={title}>
      <button
        type="button"
        aria-label={title}
        disabled={disabled}
        className={`hr-act${solid ? ' hr-act--edit' : ''}`}
        onClick={onClick}
      >
        <ActionIcon icon={icon} />
      </button>
    </Tooltip>
  );

  // ── Table columns ──
  // No Sr No column — DataTable's `serial` prop prepends one that numbers the
  // row's VISIBLE position, so it stays 1..n once a column is sorted.
  const columns = useMemo(() => [
    {
      header: 'Branch',
      accessorKey: 'name',
      cell: (info: any) => {
        const b: any = info.row.original;
        const photo = b.profile_photo_url || b.profile_photo;
        return (
          <div className="d-flex align-items-center gap-2">
            {photo ? (
              <img
                src={photo}
                alt={b.name}
                className="rounded-circle flex-shrink-0"
                style={{ width: 34, height: 34, objectFit: 'cover', border: '1px solid rgba(128,128,128,0.2)' }}
              />
            ) : (
              <div
                className="rounded-circle d-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0"
                style={{
                  width: 34, height: 34, fontSize: 12,
                  background: `linear-gradient(135deg, ${AVATAR_COLORS[info.row.index % AVATAR_COLORS.length]}, ${AVATAR_COLORS[info.row.index % AVATAR_COLORS.length]}cc)`,
                  boxShadow: `0 2px 6px ${AVATAR_COLORS[info.row.index % AVATAR_COLORS.length]}40`,
                }}
              >
                {b.name.charAt(0)}{b.name.split(' ')[1]?.charAt(0) || ''}
              </div>
            )}
            <div className="min-w-0">
              <Tooltip label={b.name}>
                <div className="fw-semibold fs-13 d-flex align-items-center gap-1 text-truncate">
                  {b.name}
                </div>
              </Tooltip>
              {b.description && (
                <Tooltip label={b.description}>
                  <div className="text-muted fs-11 text-truncate" style={{ maxWidth: 240 }}>{b.description}</div>
                </Tooltip>
              )}
            </div>
          </div>
        );
      },
    },
    {
      header: 'Code',
      accessorKey: 'code',
      cell: (info: any) => info.row.original.code
        ? <span className="fw-medium text-primary font-monospace fs-13">{info.row.original.code}</span>
        : <span className="text-muted fs-13">—</span>,
    },
    {
      header: 'Type',
      accessorKey: 'branch_type',
      cell: (info: any) => {
        const b: Branch = info.row.original;
        const ti = typeIconMap[b.branch_type || ''] || 'ri-git-branch-line';
        return b.branch_type ? (
          <div>
            <span className="d-inline-flex align-items-center gap-1 fs-13">
              <i className={`${ti} text-muted`} />
              <span className="text-capitalize">{b.branch_type}</span>
            </span>
            {b.industry && <div className="text-muted fs-11">{b.industry}</div>}
          </div>
        ) : <span className="text-muted">—</span>;
      },
    },
    {
      header: 'Contact',
      accessorKey: 'contact_person',
      cell: (info: any) => {
        const b: Branch = info.row.original;
        return b.contact_person
          ? <span className="fw-semibold fs-13" style={{ color: 'var(--vz-heading-color, var(--vz-body-color))' }}>{b.contact_person}</span>
          : <span className="text-muted fs-13">—</span>;
      },
    },
    {
      header: 'Email',
      accessorKey: 'email',
      cell: (info: any) => {
        const b: Branch = info.row.original;
        if (!b.email) return <span className="text-muted fs-13">—</span>;
        return (
          <Tooltip label={b.email}>
            <a
              href={`mailto:${b.email}`}
              className="d-inline-flex align-items-center gap-1 text-decoration-none fs-13"
              style={{ color: 'var(--vz-body-color)', maxWidth: '100%' }}
            >
              <i className="ri-mail-line flex-shrink-0 fs-13" style={{ color: '#7c5cfc' }} />
              <span className="text-truncate" style={{ minWidth: 0 }}>{b.email}</span>
            </a>
          </Tooltip>
        );
      },
    },
    {
      header: 'Phone',
      accessorKey: 'phone',
      cell: (info: any) => {
        const b: Branch = info.row.original;
        if (!b.phone) return <span className="text-muted fs-13">—</span>;
        return (
          <Tooltip label={b.phone}>
            <a
              href={`tel:${b.phone}`}
              className="d-inline-flex align-items-center gap-1 text-decoration-none fs-13"
              style={{ color: 'var(--vz-body-color)' }}
            >
              <i className="ri-phone-line flex-shrink-0 fs-13" style={{ color: '#0ab39c' }} />
              <span className="font-monospace">{b.phone}</span>
            </a>
          </Tooltip>
        );
      },
    },
    {
      header: 'Location',
      accessorKey: 'city',
      cell: (info: any) => {
        const b: Branch = info.row.original;
        const loc = [b.city, b.state].filter(Boolean).join(', ');
        return loc ? <span className="fs-13">{loc}</span> : <span className="text-muted fs-13">—</span>;
      },
    },
    {
      header: 'Users',
      accessorKey: 'users_count',
      cell: (info: any) => (
        <span className="d-inline-flex align-items-center gap-1 fs-13">
          <i className="ri-team-line text-muted" />
          <span className="fw-semibold">{info.row.original.users_count ?? 0}</span>
        </span>
      ),
    },
    {
      header: 'Org. Status',
      accessorKey: 'status',
      cell: (info: any) => {
        const isActive = info.row.original.status === 'active';
        const color = isActive ? 'success' : 'danger';
        const label = isActive ? 'Active' : 'Inactive';
        return (
          <span className={`badge rounded-pill bg-${color}-subtle text-${color} fw-semibold px-3 py-2`}>
            {label}
          </span>
        );
      },
    },
    {
      header: () => <div className="text-center">Actions</div>,
      id: 'actions',
      // Reserve width for the five 30px tiles + gaps so the whole group sits
      // inside the horizontal scroll instead of clipping at the edge.
      meta: { width: 196, align: 'center' },
      cell: (info: any) => {
        const b: Branch = info.row.original;
        return (
          <div className="d-flex gap-1 justify-content-center">
            {/* Edit leads and is the filled tile; Delete (destructive) sits last. */}
            <ActionBtn title="Edit" icon="edit-pencil" solid onClick={() => onNavigate('branch-form', { editId: b.id })} />
            <ActionBtn title="View" icon="ri-eye-line" onClick={() => onNavigate('branch-view', { branchId: b.id })} />
            <ActionBtn title="Employees" icon="ri-team-line" onClick={() => onNavigate('branch-users', { branchId: b.id, branchName: b.name })} />
            <ActionBtn title="Permissions" icon="ri-shield-check-line" onClick={() => onNavigate('permissions', { branchId: b.id, branchName: b.name })} />
            <ActionBtn title="Delete" icon="ri-delete-bin-line" disabled={deleting === b.id} onClick={() => openDeleteModal(b)} />
          </div>
        );
      },
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [deleting]);

  // ── KPI cards definition ──
  const KPI_CARDS = [
    { label: 'Total Branches', value: stats.total, icon: 'ri-git-branch-line', gradient: 'linear-gradient(135deg,#405189,#6691e7)' },
    { label: 'Active Branches', value: stats.active, icon: 'ri-checkbox-circle-fill', gradient: 'linear-gradient(135deg,#0ab39c,#02c8a7)' },
    { label: 'Inactive Branches', value: stats.inactive, icon: 'ri-close-circle-fill', gradient: 'linear-gradient(135deg,#f06548,#f4907b)' },
    { label: 'Total Users', value: stats.users, icon: 'ri-team-fill', gradient: 'linear-gradient(135deg,#7c5cfc,#a993fd)' },
  ];

  return (
    <>
      <style>{`
        .branches-surface { background: #ffffff; }
        /* .dt-root ships 0 8px 28px in the accent colour: offset 8 with a
           28px blur still bleeds 20px UPWARD, so the violet haze covered the
           entire 8px channel between the KPI strip and the table and the two
           blocks read as one. Kept as a real lift, just shorter than the gap. */
        .branches-surface .dt-root {
          box-shadow:
            0 2px 0 rgba(255, 255, 255, .85) inset,
            0 2px 6px rgba(var(--dt-a-rgb), .12),
            0 1px 3px rgba(0, 0, 0, .05);
        }
        [data-bs-theme="dark"] .branches-surface { background: #1c2531; }

        /* Header strip — same shape/parts as the Customers (.smc-cstrip)
           header (rounded container, left accent strip, violet icon, gradient
           Add button) but on a plain white surface (no violet wash). */
        .br-cstrip {
          position: relative; overflow: hidden;
          display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
          min-height: 58px; padding: 0 10px;
          background: #ffffff;
          /* 1px violet border on all sides (the left accent strip stays). */
          border: 1px solid #c4b5fd;
          border-radius: 16px;
          box-shadow: 0 2px 12px rgba(0,0,0,0.05);
          font-family: var(--font-sans);
        }
        .br-cstrip-accent {
          position: absolute; left: 0; top: 0; bottom: 0; width: 5px; z-index: 2;
          background: linear-gradient(180deg, #a78bfa, #7c3aed, #5b21b6);
          border-radius: 16px 0 0 16px;
        }
        .br-cstrip-left { display: flex; align-items: center; gap: 13px; padding-left: 10px; position: relative; z-index: 1; min-width: 0; flex: 1; }
        .br-cstrip-icon {
          position: relative; width: 38px; height: 38px; border-radius: 12px;
          background: linear-gradient(135deg, #7c3aed, #5b21b6);
          display: inline-flex; align-items: center; justify-content: center;
          color: #fff; font-size: 19px; flex-shrink: 0;
          box-shadow: 0 4px 14px rgba(91,33,182,0.40), 0 0 0 3px rgba(124,58,237,0.10);
        }
        .br-cstrip-icon::after {
          content: ''; position: absolute; bottom: -1px; right: -1px;
          width: 10px; height: 10px; border-radius: 50%;
          background: #22c55e; border: 2px solid #ffffff;
          box-shadow: 0 0 0 1px rgba(34,197,94,0.25), 0 2px 5px rgba(34,197,94,0.45);
        }
        .br-cstrip-title { font-size: 14.5px; font-weight: 800; color: var(--vz-heading-color, #2e1065); letter-spacing: -.3px; line-height: 1.2; }
        .br-cstrip-sub { font-size: 12px; color: var(--vz-secondary-color, #6b7280); font-weight: 400; max-width: 760px; }
        .br-cstrip-add {
          position: relative; z-index: 1; overflow: hidden;
          display: inline-flex; align-items: center; justify-content: center; gap: 8px;
          padding: 0 22px; height: 40px; border: none; border-radius: 999px;
          font-family: inherit; font-size: 12.5px; font-weight: 700; color: #fff;
          white-space: nowrap; cursor: pointer; flex-shrink: 0;
          background: linear-gradient(135deg, #8b5cf6 0%, #7c3aed 45%, #6d28d9 100%);
          box-shadow: 0 5px 16px rgba(124,58,237,.40), 0 2px 5px rgba(91,33,182,.25), 0 1px 0 rgba(255,255,255,.22) inset;
          transition: background .18s, transform .18s, box-shadow .18s, filter .18s;
        }
        .br-cstrip-add:hover { transform: translateY(-2px); filter: brightness(1.05); background: linear-gradient(135deg, #7c3aed 0%, #6d28d9 45%, #5b21b6 100%); }
        .br-cstrip-add:active { transform: translateY(0); }
        .br-cstrip-add i { font-size: 16px; }
        .br-cstrip-export {
          display: inline-flex; align-items: center; justify-content: center; gap: 7px;
          padding: 0 18px; height: 40px; border-radius: 999px;
          border: 1px solid color-mix(in srgb, #7c3aed 30%, var(--vz-border-color));
          background: #fff; color: #6d28d9;
          font-family: inherit; font-size: 12.5px; font-weight: 700; white-space: nowrap; cursor: pointer; flex-shrink: 0;
          transition: background .15s, border-color .15s, transform .15s;
        }
        .br-cstrip-export:hover:not(:disabled) { background: #f5f3ff; border-color: #c4b5fd; transform: translateY(-1px); }
        .br-cstrip-export:disabled { opacity: 0.6; cursor: default; }
        .br-cstrip-export i { font-size: 15px; }
        [data-bs-theme="dark"] .br-cstrip { background: var(--vz-card-bg); border-color: rgba(167,139,250,0.40); box-shadow: 0 6px 18px rgba(0,0,0,0.30); }
        [data-bs-theme="dark"] .br-cstrip-icon::after { border-color: var(--vz-card-bg); }
        [data-bs-theme="dark"] .br-cstrip-export { background: transparent; color: #c4b5fd; }
        [data-bs-theme="dark"] .br-cstrip-export:hover:not(:disabled) { background: rgba(124,58,237,.14); }

        /* The .branches-list-frame wrapper (search row + table in one panel) is
           gone — components/ui/DataTable is its own bordered card with the search
           in its toolbar. */

        /* Unify table typography — every cell + header reads at the same
           13px size so the table looks like a single grid (matches the
           Clients list). */
        .branches-surface .table thead th,
        .branches-surface .table tbody td {
          font-size: 11.5px; font-weight: 500;
          vertical-align: middle;
        }
        .branches-surface .table thead th {
          /* The Customers header strip's type, used on every module's
             header strip so the tables read as one product. */
          font-size: 9.5px;
          font-weight: 800;
          letter-spacing: .07em;
          text-transform: uppercase;
        }

        /* KPI cards — haptic hover lift, identical feel to the Clients /
           Payments / Branch-dashboard KPIs so every list page feels alive
           on hover instead of sitting flat. Transform + layered shadow
           only — no layout change so the row never reflows. */
        .branches-kpi {
          /* Fills its column. Without this the tile is only as tall as its own
             content while the column stretches to the tallest one, so the row's
             bottom margin was measured from the COLUMN's edge — a few invisible
             pixels below the tile people actually see. The gap under the KPI
             strip then read wider than the 8px between the tiles even though
             both numbers were 8. */
          height: 100%;
          transition:
            transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1),
            box-shadow 220ms ease,
            border-color 220ms ease;
          will-change: transform;
          cursor: default;
        }
        .branches-kpi:hover {
          transform: translateY(-4px);
          box-shadow:
            0 18px 36px -8px rgba(64, 81, 137, 0.28),
            0 8px 16px -4px rgba(64, 81, 137, 0.18),
            0 2px 4px rgba(0, 0, 0, 0.06);
          border-color: rgba(64, 81, 137, 0.35);
        }
        .branches-kpi:hover .branches-kpi-icon {
          transform: scale(1.08) rotate(-3deg);
          box-shadow: 0 10px 22px rgba(0, 0, 0, 0.22);
        }
        .branches-kpi-icon {
          transition:
            transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1),
            box-shadow 220ms ease;
        }
        [data-bs-theme="dark"] .branches-kpi:hover {
          box-shadow:
            0 18px 36px -8px rgba(0, 0, 0, 0.65),
            0 8px 16px -4px rgba(0, 0, 0, 0.45),
            0 2px 4px rgba(0, 0, 0, 0.30);
          border-color: rgba(124, 92, 252, 0.50);
        }

        /* Export button — outlined emerald style. Distinct from the
           solid-purple Add button so the two never read as duplicates.
           Uses transparent + theme-aware tints so dark mode doesn't
           glow bright like a hard-coded #fff would. */
        .export-btn,
        .export-btn:focus,
        .export-btn:active {
          background: transparent !important;
          color: #0ab39c !important;
          border: 1px solid #0ab39c !important;
          box-shadow: none !important;
          transition:
            background 200ms ease,
            color 200ms ease,
            border-color 200ms ease,
            transform 200ms ease;
        }
        .export-btn:hover:not(:disabled) {
          background: rgba(10, 179, 156, 0.10) !important;
          color: #099481 !important;
          border-color: #099481 !important;
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(10, 179, 156, 0.18) !important;
        }
        .export-btn:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }
        [data-bs-theme="dark"] .export-btn,
        [data-bs-theme="dark"] .export-btn:focus,
        [data-bs-theme="dark"] .export-btn:active {
          color: #2ec7b0 !important;
          border-color: #2ec7b0 !important;
        }
        [data-bs-theme="dark"] .export-btn:hover:not(:disabled) {
          background: rgba(46, 199, 176, 0.14) !important;
          color: #5be0cb !important;
          border-color: #5be0cb !important;
          box-shadow: 0 4px 14px rgba(46, 199, 176, 0.28) !important;
        }
      `}</style>

      <Row>
        <Col xs={12}>
          {/* Header strip — same shape as the Customers (smc-cstrip) header:
              rounded container + left accent strip + violet icon + gradient
              "Add" button — on a plain white surface (no violet wash). */}
          <div className="br-cstrip mb-2">
            <span className="br-cstrip-accent" />
            <div className="br-cstrip-left">
              <div className="br-cstrip-icon"><i className="ri-git-branch-line" /></div>
              <div className="min-w-0">
                <div className="br-cstrip-title">Branches</div>
                <div className="br-cstrip-sub">
                  Manage branch offices, users, locations and status.
                </div>
              </div>
            </div>
            <div className="d-flex align-items-center gap-2 flex-shrink-0">
              <button
                type="button"
                className="br-cstrip-export"
                onClick={handleExport}
                disabled={exporting}
              >
                {exporting ? <Spinner size="sm" /> : <i className="ri-download-2-line" />}
                {exporting ? 'Exporting...' : 'Export'}
              </button>
              <button
                type="button"
                className="br-cstrip-add"
                onClick={() => onNavigate('branch-form')}
              >
                <i className="ri-add-line" />
                Add Branch
              </button>
            </div>
          </div>
        </Col>
      </Row>

      <Row>
        <Col xs={12}>
          {/* Whole-page card container removed — content sits flush on the
              page background. The `branches-surface` class is kept (table /
              KPI / dark-mode styles are scoped to it) with no card chrome. */}
          <div className="branches-surface" style={{ background: 'transparent' }}>
            {/* ── KPI cards ── */}
            <Row className="g-2 mb-2 align-items-stretch">
              {KPI_CARDS.map(k => (
                <Col key={k.label} md={3} sm={6} xs={12}>
                  <div
                    className="branches-surface branches-kpi"
                    style={{
                      borderRadius: 14,
                      border: '1px solid var(--vz-border-color)',
                      // Blur stays under the 8px gutter above. A 10px blur in an
                      // 8px channel means both neighbours' shadows meet in the
                      // middle and the page colour never shows through, so the
                      // tiles read as joined however exact the gap is.
                      boxShadow: '0 1px 5px rgba(0,0,0,0.05)',
                      padding: '16px 18px',
                      position: 'relative',
                      overflow: 'hidden',
                      height: '100%',
                    }}
                  >
                    <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: k.gradient }} />
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', height: '100%' }}>
                      <div>
                        <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--vz-secondary-color)', letterSpacing: '0.06em', textTransform: 'uppercase', margin: '0 0 8px' }}>
                          {k.label}
                        </p>
                        {loading ? (
                          <Shimmer width={72} height={26} radius={6} style={{ marginTop: 2 }} />
                        ) : (
                          <h3 style={{ fontSize: 26, fontWeight: 800, color: 'var(--vz-heading-color, var(--vz-body-color))', margin: 0, lineHeight: 1 }}>
                            {k.value.toLocaleString()}
                          </h3>
                        )}
                      </div>
                      <div className="branches-kpi-icon" style={{ width: 44, height: 44, borderRadius: 10, background: k.gradient, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 4px 12px rgba(0,0,0,0.10)' }}>
                        <i className={k.icon} style={{ fontSize: 20, color: '#fff' }} />
                      </div>
                    </div>
                  </div>
                </Col>
              ))}
            </Row>

            {/* Shared list table (components/ui/DataTable) — the same component
                the masters and My Workplace use: violet header band, sortable
                headers, search in the toolbar, the rows-per-page footer and the
                fit-the-viewport row sizing. */}
            <DataTable<any>
              key={mode === 'server' ? 'server' : 'local'}
              data={filtered}
              columns={columns}
              serial
              serverPagination={mode === 'server' ? {
                total,
                pageIndex: page,
                onPageChange: setPage,
                onPageSizeChange: setPerPage,
                onSortChange: s => { setSort(s[0] ? { id: s[0].id, desc: s[0].desc } : null); setPage(0); },
              } : undefined}
              /* Names the list so the toolbar's left half isn't an empty band —
                 with no tabs, the search otherwise floats alone (QA #15). */
              title="Branch List"
              subtitle={
                loading
                  ? 'Loading…'
                  : `${total} ${total === 1 ? 'branch' : 'branches'}`
              }
              /* Same pale skin as Clients and the HRMS lists — see the note there. */
              className="hr-dt"
              accent="violet"
              minWidth={1400}
              fitToViewport
              autoFitRows
              loading={loading}
              searchValue={searchInput}
              onSearchChange={setSearchInput}
              searchPlaceholder="Search by name, code, city..."
              emptyMessage={
                <>
                  <i className="ri-git-branch-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                  {stats.total === 0
                    ? 'No branches yet — click Add Branch to create one'
                    : 'No branches match your search'}
                </>
              }
            />
          </div>
        </Col>
      </Row>

      <DeleteConfirmModal
        open={deleteModal.open}
        clientName={deleteModal.branch?.name}
        onClose={() => setDeleteModal({ open: false, branch: null })}
        onConfirm={confirmDelete}
        loading={deleting !== null}
      />
    </>
  );
}
