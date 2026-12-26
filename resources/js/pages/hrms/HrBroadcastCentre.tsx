import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MasterFilterButton } from '../../components/ui/MasterFilterModal';
import { Col, Row, Modal, ModalBody } from 'reactstrap';
import FullPageLoader from '../../components/ui/FullPageLoader';
import BusyLabel from '../../components/ui/BusyLabel';
import { MasterFormStyles } from '../master/masterFormKit';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmContext';
import api, { recallPage, rememberPage, pageEpoch } from '../../api';
import Tooltip from '../../components/ui/Tooltip';
import DataTable, { ActionIcon, type DataTableColumn } from '../../components/ui/DataTable';
import '../../../css/recruitment.css';
import SearchClear from '../../components/ui/SearchClear';
import { Shimmer } from '../../components/ui/Shimmer';

const TITLE_MAX = 191;
const DESC_MAX  = 2000;

const REVIEW_TITLE_PREVIEW = 120;
const REVIEW_DESC_PREVIEW  = 300;

const attachBtn: React.CSSProperties = {
  width: 30, height: 30, borderRadius: 8, flexShrink: 0,
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',

  background: 'var(--vz-secondary-bg, #fff)',
  border: '1px solid var(--vz-border-color, #e5e7eb)',
  fontSize: 15, cursor: 'pointer',
};

type AnnType    = 'General' | 'Policy' | 'Urgent';
type AnnPriority = 'Normal' | 'High' | 'Critical';
type AnnStatus  = 'Draft' | 'Scheduled' | 'Active' | 'Expired' | 'Archived';
type AudienceType = 'all_employees' | 'roles' | 'designations';

interface AnnRow {
  id: number;
  code: string;
  title: string;
  description: string;
  type: AnnType;
  priority: AnnPriority;
  attachment_path: string | null;
  attachment_original_name: string | null;
  attachment_url: string | null;
  audience_type: AudienceType;
  audience_role_ids: number[] | null;
  audience_designation_ids: number[] | null;
  exclude_employee_ids: number[] | null;
  audience_count: number;

  publish_type: 'immediate' | 'scheduled';
  publish_at: string | null;
  expires_at: string | null;
  ack_required: boolean;
  notify_email: boolean;
  notify_in_app: boolean;
  notify_sms: boolean;
  notify_whatsapp: boolean;
  status: AnnStatus;
  created_at: string;
  creator?: { id: number; name: string };
}

interface Stats { total: number; active: number; scheduled: number; draft: number; expired: number; archived: number; high_priority: number; }
const ZERO_STATS: Stats = { total: 0, active: 0, scheduled: 0, draft: 0, expired: 0, archived: 0, high_priority: 0 };

/* The three facets behind the toolbar's Filter button. Each selected tile
   takes the colour that value already has in the table, so the panel and
   the rows agree on what Urgent or Draft looks like. */
/* The rail's categories. `icon` is the glyph beside the category name; the
 * per-option icons the popover drew are not used by the modal's rows. */
const ANN_FILTER_FACETS = [
  { key: 'type',     label: 'Type',     icon: 'ri-price-tag-3-line', options: [
    { value: 'General', label: 'General' },
    { value: 'Policy',  label: 'Policy'  },
    { value: 'Urgent',  label: 'Urgent'  },
  ] },
  { key: 'priority', label: 'Priority', icon: 'ri-flag-line', options: [
    { value: 'Normal',   label: 'Normal'   },
    { value: 'High',     label: 'High'     },
    { value: 'Critical', label: 'Critical' },
  ] },
  { key: 'status',   label: 'Status',   icon: 'ri-checkbox-circle-line', options: [
    { value: 'Draft',     label: 'Draft'     },
    { value: 'Active',    label: 'Active'    },
    { value: 'Expired',   label: 'Expired'   },
    // Scheduled / Archived dropped — not used here (QA 209).
  ] },
];

const ANN_FILTER_GROUPS = [
  {
    key: 'type', label: 'Type', cols: 3 as const,
    options: [
      { value: 'General', label: 'General', icon: 'ri-megaphone-line',      tone: '#3b82f6' },
      { value: 'Policy',  label: 'Policy',  icon: 'ri-shield-check-line',   tone: '#7c5cfc' },
      { value: 'Urgent',  label: 'Urgent',  icon: 'ri-alarm-warning-line',  tone: '#f06548' },
    ],
  },
  {
    key: 'priority', label: 'Priority', cols: 3 as const,
    options: [
      { value: 'Normal',   label: 'Normal',   icon: 'ri-flag-line',      tone: '#10b981' },
      { value: 'High',     label: 'High',     icon: 'ri-fire-line',      tone: '#f59e0b' },
      { value: 'Critical', label: 'Critical', icon: 'ri-error-warning-line', tone: '#f06548' },
    ],
  },
  {
    key: 'status', label: 'Status', cols: 3 as const,
    options: [
      { value: 'Draft',     label: 'Draft',     icon: 'ri-draft-line',           tone: '#f59e0b' },
      { value: 'Active',    label: 'Active',    icon: 'ri-checkbox-circle-line', tone: '#10b981' },
      { value: 'Expired',   label: 'Expired',   icon: 'ri-time-line',            tone: '#6b7280' },
      // Scheduled / Archived dropped — not used here (QA 209).
    ],
  },
];

const PER_PAGE_KEY = 'cbc.hr.broadcast.perPage.v1';

/* The SAME ceiling as AnnouncementController::MAX_PER_PAGE. autoFitRows has a
   floor but no upper bound, so a zoomed-out viewport can ask for more rows
   than the server will ever return — see setPerPage below. */
const MAX_PER_PAGE = 200;

const TYPE_TONES: Record<AnnType, { bg: string; fg: string }> = {
  General: { bg: '#e0e7ff', fg: '#4338ca' },
  Policy:  { bg: '#ede9fe', fg: '#6d28d9' },
  Urgent:  { bg: '#fee2e2', fg: '#b91c1c' },
};
const PRIORITY_TONES: Record<AnnPriority, { bg: string; fg: string }> = {
  Normal:   { bg: '#fef3c7', fg: '#92400e' },
  High:     { bg: '#fed7aa', fg: '#c2410c' },
  Critical: { bg: '#fee2e2', fg: '#b91c1c' },
};

const MONTH_ABBR = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function formatDate(raw: any): string {
  if (raw == null || raw === '') return '—';
  const d = new Date(String(raw));
  if (isNaN(d.getTime())) return String(raw);
  const dd = String(d.getDate()).padStart(2, '0');
  return `${dd} ${MONTH_ABBR[d.getMonth()]} ${d.getFullYear()}`;
}
function formatDateTime(raw: any): string {
  if (raw == null || raw === '') return '—';
  const d = new Date(String(raw));
  if (isNaN(d.getTime())) return String(raw);
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dd} ${MONTH_ABBR[d.getMonth()]} ${d.getFullYear()}, ${hh}:${mm}`;
}

export default function HrBroadcastCentre() {
  const toast = useToast();
  const confirmDialog = useConfirm();

  const [rows, setRows] = useState<AnnRow[]>([]);
  const [stats, setStats] = useState<Stats>(ZERO_STATS);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  /* Keyed by facet so the filter panel can set any of them by name, and so
     the query below is one spread instead of three conditionals. An empty
     string means the facet is not applied. */
  const [facets, setFacets] = useState<Record<string, string>>({ type: '', status: '', priority: '' });
  const activeFacets = Object.values(facets).filter(Boolean).length;

  const [page, setPage] = useState(0);
  const [perPage, setPerPageRaw] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(PER_PAGE_KEY));
      return Number.isFinite(saved) && saved > 0 && saved <= MAX_PER_PAGE ? saved : 10;
    } catch {
      return 10;
    }
  });

  /* Every write to the page size passes the server's ceiling. Without it the
     table pages as though it had a size the server clamped away, and page 2
     asks for rows that are not where it thinks they are. */
  const setPerPage = useCallback((n: number) => {
    setPerPageRaw(Math.max(1, Math.min(MAX_PER_PAGE, Math.floor(n) || 10)));
  }, []);
  useEffect(() => {
    try { localStorage.setItem(PER_PAGE_KEY, String(perPage)); } catch {}
  }, [perPage]);
  const [total, setTotal] = useState(0);
  const reqRef = useRef(0);


  const [createOpen, setCreateOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<AnnRow | null>(null);

  const [publishingId, setPublishingId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);

  /* The tiles count every announcement of the tenant, whatever the search,
     filter or page (the server counts them before applying any of those). So
     they are asked for only when they can have changed: on opening and after
     a create, edit, publish or delete (fetchAll). A search, filter or page
     turn asks for the rows alone, one query less. Cleared only once the tiles
     have arrived, so a request superseded by a newer one does not lose them. */
  const statsDueRef = useRef(true);
  const fetchList = useCallback(async () => {
    const token = ++reqRef.current;
    /* Page memory (api.ts): the same page, search and filters answered under a
       minute ago, and the tiles, are painted at once; the request below still
       refreshes them. */
    const memKey = 'ann:list:' + JSON.stringify([page, perPage, search.trim(), facets.type, facets.status, facets.priority]);
    const seen = recallPage<any>(memKey);
    const seenStats = statsDueRef.current ? recallPage<any>('ann:stats') : undefined;
    if (seenStats) setStats({ ...ZERO_STATS, ...seenStats });
    if (seen) {
      setRows(seen.rows);
      setTotal(seen.total);
      setLoading(false);
    } else {
      setLoading(true);
    }
    const sentAt = pageEpoch();
    try {
      const res = await api.get('/announcements', {
        params: {
          page: page + 1,
          per_page: perPage,
          // Tile counts ride back with the page instead of a second request.
          ...(statsDueRef.current ? { with_stats: 1 } : {}),
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(facets.type     ? { type: facets.type }         : {}),
          ...(facets.status   ? { status: facets.status }     : {}),
          ...(facets.priority ? { priority: facets.priority } : {}),
        },
      });
      const body = res.data ?? {};
      if (body.stats) rememberPage('ann:stats', body.stats, sentAt);
      rememberPage(memKey, {
        rows: Array.isArray(body.data) ? body.data : (Array.isArray(body) ? body : []),
        total: Number(body.total ?? (Array.isArray(body) ? body.length : 0)) || 0,
      }, sentAt);
      if (body.stats) { setStats({ ...ZERO_STATS, ...body.stats }); statsDueRef.current = false; }
      if (token !== reqRef.current) return;
      setRows(Array.isArray(body.data) ? body.data : (Array.isArray(body) ? body : []));
      setTotal(Number(body.total ?? (Array.isArray(body) ? body.length : 0)) || 0);

      /* Follow the size the paginator actually used. Every later page offset
         is computed from it, so believing our own request after the server
         clamped is how rows go missing. */
      const served = Number(body.per_page);
      if (Number.isFinite(served) && served > 0 && served !== perPage) setPerPage(served);
    } catch (err: any) {
      if (token !== reqRef.current) return;
      toast.error('Could not load announcements', err?.response?.data?.message || 'Please try again.');
      setRows([]);
      setTotal(0);
    } finally {
      if (token === reqRef.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, perPage, search, facets]);

  /* Returns the round trip so a caller can hold its busy state until the
     refreshed list is on screen. Dropping this promise is why the publish
     veil came down after the PUT and never showed (QA #167).
     One call now — the tiles come back with the page. */
  const fetchAll = () => { statsDueRef.current = true; return fetchList(); };

  useEffect(() => { fetchList(); }, [fetchList]);

  const columns = useMemo<DataTableColumn<AnnRow>[]>(() => [
    {
      header: 'ANN ID',
      id: 'code',
      accessorFn: (r: AnnRow) => r.code || `ANN-${r.id}`,
      sortingFn: (a, b, id) => String(a.getValue(id)).localeCompare(String(b.getValue(id)), undefined, { numeric: true, sensitivity: 'base' }),
      meta: { width: '10%' },
      cell: info => <span className="rec-id-pill">{String(info.getValue() ?? '')}</span>,
    },
    {
      header: 'Announcement Title',
      accessorKey: 'title',

      meta: { width: '26%', wrap: true },
      cell: info => {
        const r = info.row.original;
        return (
          <>

            <Tooltip label={r.title} maxWidth={420} position="bottom">
              <div
                className="fw-bold fs-13"
                style={{
                  overflowWrap: 'anywhere', wordBreak: 'break-word',
                  display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                }}
              >
                {r.title}
              </div>
            </Tooltip>
            {r.attachment_url && (
              <Tooltip label={r.attachment_original_name || 'attachment'} maxWidth={420} position="bottom">
                <a
                  href={r.attachment_url}
                  target="_blank"
                  rel="noreferrer"
                  className="d-inline-flex align-items-center gap-1 mt-1"
                  style={{ fontSize: 11.5, color: '#4c2d9c', maxWidth: '100%' }}
                >
                  <i className="ri-attachment-line flex-shrink-0" />

                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.attachment_original_name || 'attachment'}
                  </span>
                </a>
              </Tooltip>
            )}
          </>
        );
      },
    },
    {

      header: 'Type',
      accessorKey: 'type',
      meta: { width: '9%', align: 'center' },
      cell: info => {
        const tt = TYPE_TONES[info.row.original.type];
        return <span className="rec-pill" style={{ background: tt.bg, color: tt.fg, ['--pill-fg' as any]: tt.fg }}>{info.row.original.type}</span>;
      },
    },
    {
      header: 'Priority',
      accessorKey: 'priority',
      meta: { width: '9%', align: 'center' },
      cell: info => {
        const pp = PRIORITY_TONES[info.row.original.priority];
        return <span className="rec-pill" style={{ background: pp.bg, color: pp.fg, ['--pill-fg' as any]: pp.fg }}>{info.row.original.priority}</span>;
      },
    },
    {
      header: 'Audience',
      id: 'audience',
      enableSorting: false,
      meta: { width: '16%', wrap: true },
      cell: info => <AudienceCell row={info.row.original} />,
    },
    {

      header: 'Publish Date',
      id: 'publish_at',
      accessorFn: (r: AnnRow) => {
        const raw = r.publish_at || (r.status === 'Draft' ? null : r.created_at);
        return raw ? new Date(raw).getTime() : 0;
      },
      meta: { width: '12%' },
      cell: info => {
        const r = info.row.original;
        return <span className="rec-date">{r.publish_at ? formatDate(r.publish_at) : (r.status === 'Draft' ? '—' : formatDate(r.created_at))}</span>;
      },
    },
    {
      header: () => <div className="text-center">Actions</div>,
      id: '__actions',
      enableSorting: false,
      meta: { width: '13%', align: 'center' },
      cell: info => {
        const r = info.row.original;
        return (
          <div className="rec-row-actions justify-content-center">

            <Tooltip label={r.status === 'Draft' ? 'Edit' : 'View'}>
              <button
                type="button"
                className="hr-act hr-act--edit"
                aria-label={r.status === 'Draft' ? 'Edit' : 'View'}
                onClick={() => { setEditingRow(r); setCreateOpen(true); }}
              >
                {r.status === 'Draft' ? <ActionIcon icon="edit-pencil" /> : <i className="ri-eye-line" />}
              </button>
            </Tooltip>
            {r.status === 'Draft' && (
              <Tooltip label={publishingId === r.id ? 'Publishing…' : 'Publish Now'}>
                <button type="button" className="hr-act" aria-label="Publish Now" disabled={publishingId === r.id} onClick={() => handlePublishNow(r)}>
                  <i className={publishingId === r.id ? 'ri-loader-4-line ri-spin' : 'ri-send-plane-line'} />
                </button>
              </Tooltip>
            )}

            {r.status === 'Draft' && (
              <Tooltip label="Delete">
                <button type="button" className="hr-act" aria-label="Delete" onClick={() => handleDelete(r)}>
                  <i className="ri-delete-bin-line" />
                </button>
              </Tooltip>
            )}
          </div>
        );
      },
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [publishingId]);

  const KPI_CARDS = [
    { label: 'Total',         value: stats.total,       icon: 'ri-send-plane-fill',     gradient: 'linear-gradient(135deg,#299cdb 0%,#4dabf7 100%)', deep: '#1e6dd6' },
    { label: 'Draft',         value: stats.draft,       icon: 'ri-draft-line',          gradient: 'linear-gradient(135deg,#878a99 0%,#a3a6b4 100%)', deep: '#5b6478' },
    { label: 'Published',     value: stats.active,      icon: 'ri-checkbox-circle-fill',gradient: 'linear-gradient(135deg,#0ab39c 0%,#22c8a9 100%)', deep: '#089d7a' },
    { label: 'High Priority', value: stats.high_priority, icon: 'ri-fire-fill',           gradient: 'linear-gradient(135deg,#f06548 0%,#fb9b85 100%)', deep: '#c2410c' },
  ];

  const mergeSavedRow = (saved: AnnRow) => {
    setRows(prev => {
      const idx = prev.findIndex(r => r.id === saved.id);
      if (idx >= 0) { const next = [...prev]; next[idx] = saved; return next; }
      return [saved, ...prev];
    });
    return fetchAll();
  };

  const handleSaved = (saved: AnnRow) => {
    const done = mergeSavedRow(saved);
    setCreateOpen(false);
    setEditingRow(null);
    return done;
  };

  const handleSilentSave = (saved: AnnRow) => {
    mergeSavedRow(saved);
  };

  const handleDelete = async (row: AnnRow) => {
    const ok = await confirmDialog({
      title: 'Delete announcement',
      message: <>Delete announcement <strong>{row.code}</strong>? This cannot be undone.</>,
      tone: 'danger',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await api.delete(`/announcements/${row.id}`);
      toast.success('Deleted', `${row.code} removed.`);
      await fetchAll();
    } catch (err: any) {
      toast.error('Could not delete', err?.response?.data?.message || 'Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  const handlePublishNow = async (row: AnnRow) => {
    if (publishingId) return;

    const missing: string[] = [];
    if (!row.title?.trim())       missing.push('Announcement Title');
    if (!row.description?.trim()) missing.push('Description');
    if (missing.length) {
      toast.error('Cannot publish', `Please fill the required field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`);
      setEditingRow(row);
      setCreateOpen(true);
      return;
    }
    setPublishingId(row.id);
    try {
      const { data } = await api.put(`/announcements/${row.id}`, {
        status: 'Active',
        publish_type: 'immediate',
        publish_at: null,
      });
      toast.success('Published', `${data.code} is now live.`);
      await handleSaved(data);
    } catch (err: any) {
      toast.error('Could not publish', err?.response?.data?.message || 'Please try again.');
    } finally {
      setPublishingId(null);
    }
  };

  return (
    <>
      <MasterFormStyles />
      {/* QA #167 — the row actions post and then refetch the list; the create /
          edit wizard carries its own veil. */}
      {publishingId !== null && <FullPageLoader label="Publishing announcement…" />}
      {deleting && <FullPageLoader label="Deleting announcement…" />}
      <Row>
        <Col xs={12}>
          <div className="rec-page bcast-page">

            <div className="frm-cstrip hr-cstrip mb-3">
              <span className="frm-cstrip-accent" />
              <div className="frm-cstrip-left">
                <div className="frm-cstrip-icon"><i className="ri-send-plane-line" /></div>
                <div className="min-w-0">
                  <span className="frm-cstrip-title">Broadcast Centre</span>
                  <div className="frm-cstrip-sub">
                    Create, schedule and manage company-wide announcements with audience targeting and acknowledgement tracking
                  </div>
                </div>
              </div>
              {/* Page action rides INSIDE the strip, as on Candidate Management
                  and Holiday Calendar (#56). It was in the DataTable toolbar,
                  which put an action in the filter row and made this header
                  read as a different component. Filters stay below. */}
              <div className="cand-actions d-flex align-items-center gap-2 flex-wrap flex-shrink-0">
                <button type="button" className="cand-pill-btn cand-pill-btn--primary" onClick={() => { setEditingRow(null); setCreateOpen(true); }}>
                  <i className="ri-add-line" />New Announcement
                </button>
              </div>
            </div>

            <Row className="g-1 mb-3 align-items-stretch rec-page-kpis row-cols-1 row-cols-sm-2 row-cols-md-4">
              {KPI_CARDS.map(k => (
                <Col key={k.label}>
                  <div className="rec-kpi-card">
                    <span className="rec-kpi-strip" style={{ background: k.gradient }} />
                    <div className="rec-kpi-text">
                      <span className="rec-kpi-label">{k.label}</span>
                      <span className="rec-kpi-num">
                        {loading ? <Shimmer height={22} width={56} /> : k.value}
                      </span>
                    </div>
                    <span className="rec-kpi-icon" style={{ background: k.gradient }}>
                      <i className={k.icon} />
                    </span>
                  </div>
                </Col>
              ))}
            </Row>

            <DataTable<AnnRow>
              title="All Announcements"
              subtitle="Company-wide announcements and their reach"
              data={rows}
              columns={columns}
              serial
              accent="violet"

              fitToViewport
              autoFitRows
              minAutoRows={10}
              minWidth={1250}
              loading={loading}
              serverPagination={{
                total,
                pageIndex: page,
                onPageChange: setPage,
                onPageSizeChange: setPerPage,
              }}
              searchValue={search}
              onSearchChange={setSearch}
              /* 200 ms after the last keystroke, not the table's default 300: the
                 search request is about 0.5 s on the server, so results appear
                 sooner. An answer for an older search is still dropped (reqRef). */
              searchDebounce={200}
              searchPlaceholder="Search announcements…"
              emptyMessage={
                <>
                  <i className="ri-send-plane-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                  {(search.trim() || activeFacets > 0)
                    ? 'No announcements match your filters'
                    : 'No announcements yet — click New Announcement to add one'}
                </>
              }
              toolbarFilters={
                <MasterFilterButton
                  title="Filter Announcements"
                  icon="ri-megaphone-line"
                  facets={ANN_FILTER_FACETS}
                  value={facets}
                  onApply={next => {
                    setFacets({
                      type:     String(next.type ?? ''),
                      status:   String(next.status ?? ''),
                      priority: String(next.priority ?? ''),
                    });
                    setPage(0);
                  }}
                />
              }
            />
          </div>
        </Col>
      </Row>

      <CreateAnnouncementModal
        isOpen={createOpen}
        editing={editingRow}
        onClose={() => { setCreateOpen(false); setEditingRow(null); }}
        onSaved={handleSaved}
        onSilentSave={handleSilentSave}
      />
    </>
  );
}

function AudienceCell({ row }: { row: AnnRow }) {
  const sub = row.audience_count > 0 ? `${row.audience_count} employee${row.audience_count === 1 ? '' : 's'}` : '0 employees';
  let label = 'All Employees';
  if (row.audience_type === 'roles' && (row.audience_role_ids?.length || 0) > 0) {
    label = `Roles · ${row.audience_role_ids!.length}`;
  } else if (row.audience_type === 'designations' && (row.audience_designation_ids?.length || 0) > 0) {
    label = `Desig · ${row.audience_designation_ids!.length}`;
  }
  return (
    <div>
      <div className="fs-13">{label}</div>
      <div className="text-muted" style={{ fontSize: 11 }}>{sub}</div>
    </div>
  );
}

/* No sub-line: the four labels already say what each step is, and a second
   line under each one made the rail twice as tall as the controls in it. */
const STEPS: Array<{ key: number; label: string }> = [
  { key: 1, label: 'Basic Details' },
  { key: 2, label: 'Audience' },
  { key: 3, label: 'Notifications' },
  { key: 4, label: 'Review & Publish' },
];
const TOTAL_STEPS = STEPS.length;

function CreateAnnouncementModal({
  isOpen, editing, onClose, onSaved, onSilentSave,
}: {
  isOpen: boolean;
  editing: AnnRow | null;
  onClose: () => void;
  onSaved: (row: AnnRow) => void;
  onSilentSave: (row: AnnRow) => void;
}) {
  const toast = useToast();
  const [step, setStep] = useState(1);

  const [savedId, setSavedId] = useState<number | null>(editing?.id ?? null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<AnnType>('General');
  const [priority, setPriority] = useState<AnnPriority>('High');
  const [attachment, setAttachment] = useState<File | null>(null);

  const [removeAttachment, setRemoveAttachment] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [audienceType, setAudienceType] = useState<AudienceType>('all_employees');
  const [roleIds, setRoleIds]                 = useState<number[]>([]);
  const [designationIds, setDesignationIds]   = useState<number[]>([]);
  const [excludeIds, setExcludeIds]           = useState<number[]>([]);

  const [notifyEmail, setNotifyEmail] = useState(true);

  const [roles, setRoles]                       = useState<Array<{ id: number; name: string }>>([]);
  const [designations, setDesignations]         = useState<Array<{ id: number; name: string }>>([]);
  const [employees, setEmployees]               = useState<Array<{ id: number; display_name: string; emp_code?: string; primary_role_id?: number | null; ancillary_role_id?: number | null; designation_id?: number | null; designation_name?: string | null; department_name?: string | null }>>([]);

  const [saving, setSaving] = useState<'draft' | 'publish' | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [touched, setTouched] = useState<{ priority: boolean; audience: boolean; notify: boolean }>(
    { priority: false, audience: true, notify: true }
  );
  const [reachedReview, setReachedReview] = useState(false);
  useEffect(() => { if (step === 4) setReachedReview(true); }, [step]);

  const readOnly = !!editing && editing.status !== 'Draft';

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setErrors({});
    setSaving(null);
    setAttachment(null);
    setRemoveAttachment(false);
    setSavedId(editing?.id ?? null);

    setTouched({ priority: !!editing, audience: true, notify: true });
    setReachedReview(!!editing);

    if (editing) {
      setTitle(editing.title || '');
      setDescription(editing.description || '');
      setType(editing.type || 'General');
      setPriority(editing.priority || 'Normal');
      setAudienceType(editing.audience_type || 'all_employees');

      setRoleIds((editing.audience_role_ids || []).map(Number));
      setDesignationIds((editing.audience_designation_ids || []).map(Number));
      setExcludeIds((editing.exclude_employee_ids || []).map(Number));
      setNotifyEmail(!!editing.notify_email);
    } else {
      setTitle(''); setDescription('');
      setType('General'); setPriority('High');
      setAudienceType('all_employees'); setRoleIds([]); setDesignationIds([]); setExcludeIds([]);
      setNotifyEmail(true);
    }
  }, [isOpen, editing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      try {
        /* One call for both masters, narrowed to the three fields the two
           dropdowns read: /master/roles alone shipped 508 kB of unused
           columns for ~400 roles. (#86) */
        const [mastersRes, empRes] = await Promise.all([
          api.get('/master/bulk', { params: { keys: 'roles,designations', fields: 'id,name,status' } }),
          api.get('/employees', { params: { view: 'list', onboarded_only: true } }),
        ]);
        if (cancelled) return;
        const masters          = mastersRes.data?.data ?? {};
        const roleRows: any[]  = Array.isArray(masters.roles)        ? masters.roles        : [];
        const desigRows: any[] = Array.isArray(masters.designations) ? masters.designations : [];
        const empRows: any[]   = Array.isArray(empRes.data)   ? empRes.data   : [];
        const isActive = (r: any) => !r.status || String(r.status).toLowerCase() === 'active';
        setRoles(roleRows.filter(isActive).map(r => ({ id: r.id, name: r.name })));
        setDesignations(desigRows.filter(isActive).map(r => ({ id: r.id, name: r.name })));

        const empSelectable = (e: any) => {
          if (e.deleted_at) return false;
          const s = String(e.status || 'Active').toLowerCase();
          return s !== 'inactive' && s !== 'terminated' && s !== 'resigned';
        };
        setEmployees(empRows.filter(empSelectable).map(e => ({
          id: e.id,
          display_name: e.display_name || `${e.first_name || ''} ${e.last_name || ''}`.trim() || `Employee #${e.id}`,
          emp_code: e.emp_code,
          primary_role_id: e.primary_role_id ?? null,
          ancillary_role_id: e.ancillary_role_id ?? null,
          designation_id: e.designation_id ?? null,
          department_name: e.department?.name || null,

          designation_name: e.designation?.name
            || e.user?.designation
            || (e.user?.user_type ? String(e.user.user_type).replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()) : null),
        })));
      } catch {
        if (!cancelled) { setRoles([]); setDesignations([]); setEmployees([]); }
      }
    })();
    return () => { cancelled = true; };
  }, [isOpen]);

  const audienceCount = useMemo(() => {
    if (employees.length === 0) return 0;

    let pool = employees;
    if (audienceType === 'roles') {
      if (roleIds.length === 0) return 0;
      const set = new Set(roleIds);
      pool = pool.filter(e =>
        (e.primary_role_id != null && set.has(e.primary_role_id)) ||
        (e.ancillary_role_id != null && set.has(e.ancillary_role_id)));
    } else if (audienceType === 'designations') {
      if (designationIds.length === 0) return 0;
      const set = new Set(designationIds);
      pool = pool.filter(e => e.designation_id != null && set.has(e.designation_id));
    }
    if (excludeIds.length > 0) {
      const set = new Set(excludeIds);
      pool = pool.filter(e => !set.has(e.id));
    }
    return pool.length;
  }, [employees, audienceType, roleIds, designationIds, excludeIds]);

  const stepErrorsFor = (s: number): Record<string, string> => {
    const e: Record<string, string> = {};
    if (s === 1) {
      if (!title.trim()) e.title = 'Title is required';
      else if (title.trim().length > TITLE_MAX) e.title = `Title must be ${TITLE_MAX} characters or fewer (currently ${title.trim().length}).`;
      if (!description.trim()) e.description = 'Description is required';

      else if (description.trim().length > DESC_MAX) e.description = `Description must be ${DESC_MAX} characters or fewer (currently ${description.trim().length}).`;
    }
    if (s === 2) {

      if (audienceType === 'roles' && roleIds.length === 0) {
        e.audience = 'Select at least one role.';
      } else if (audienceType === 'designations' && designationIds.length === 0) {
        e.audience = 'Select at least one designation.';
      }
    }
    return e;
  };

  const validateStep = (s: number): boolean => {
    const e = stepErrorsFor(s);
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const validateStepWithToast = (s: number): boolean => {
    const ok = validateStep(s);
    if (!ok) {
      const reasons = Object.values(stepErrorsFor(s));
      toast.error(
        'Cannot continue',
        reasons.length === 1 ? reasons[0] : reasons.join(' '),
      );
    }
    return ok;
  };

  const handleNext = () => { if (validateStepWithToast(step)) setStep(s => Math.min(TOTAL_STEPS, s + 1)); };
  const handleBack = () => setStep(s => Math.max(1, s - 1));

  const buildPayload = (forceStatus?: 'Draft' | null): FormData => {
    const fd = new FormData();
    fd.append('title', title.trim());
    fd.append('description', description);
    fd.append('type', type);
    fd.append('priority', priority);

    fd.append('audience_type', audienceType);
    if (audienceType === 'roles')        roleIds.forEach(id => fd.append('audience_role_ids[]', String(id)));
    if (audienceType === 'designations') designationIds.forEach(id => fd.append('audience_designation_ids[]', String(id)));
    excludeIds.forEach(id => fd.append('exclude_employee_ids[]', String(id)));

    fd.append('publish_type', 'immediate');

    fd.append('ack_required', '0');
    fd.append('ack_mode', 'Optional');
    fd.append('ack_reminder_frequency', 'Never');
    fd.append('ack_escalation_days', '0');

    fd.append('notify_email',    notifyEmail ? '1' : '0');

    fd.append('notify_in_app',   '0');
    fd.append('notify_sms',      '0');
    fd.append('notify_whatsapp', '0');

    fd.append('status', forceStatus === 'Draft' ? 'Draft' : 'Active');
    if (attachment) fd.append('attachment', attachment);

    else if (removeAttachment) fd.append('remove_attachment', '1');
    return fd;
  };

  const handleSubmit = async (asDraft: boolean) => {
    /* STEP 1 IS REQUIRED FOR A DRAFT TOO. (#35)
     *
     * Save Draft skipped validation entirely, so an empty composer saved a row
     * with no title and no description — a draft nobody can identify in the
     * list, and one that cannot be published without filling in the fields the
     * form had already marked required.
     *
     * Only step 1. Audience (step 2) stays optional on a draft, because "I have
     * not decided who this goes to yet" is exactly what a draft is for; title
     * and description carry a red asterisk on screen, and the form should mean
     * it. The toast says which field is missing rather than failing silently. */
    if (!validateStepWithToast(1)) { setStep(1); return; }
    if (!asDraft && !validateStep(2)) { setStep(2); return; }
    setSaving(asDraft ? 'draft' : 'publish');
    try {
      const fd = buildPayload(asDraft ? 'Draft' : null);

      const isEdit = savedId != null;
      if (isEdit) fd.append('_method', 'PUT');
      const url = isEdit ? `/announcements/${savedId}` : '/announcements';
      const { data } = await api.post(url, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success(asDraft ? 'Saved as draft' : (isEdit ? 'Announcement updated' : 'Announcement published'),
        `${data.code || data.id} saved.`);
      if (asDraft) {

        setSavedId(data.id);

        onSilentSave(data);
      } else {
        onSaved(data);
      }
    } catch (err: any) {
      if (err?.response?.status === 422 && err?.response?.data?.errors) {
        const serverErrs = err.response.data.errors as Record<string, string | string[]>;
        const mapped: Record<string, string> = {};
        for (const k of Object.keys(serverErrs)) {
          const v = serverErrs[k];
          mapped[k] = Array.isArray(v) ? String(v[0]) : String(v);
        }
        setErrors(mapped);
        toast.error('Validation failed', 'Please fix the highlighted fields.');
      } else {
        toast.error('Could not save', err?.response?.data?.message || 'Please try again.');
      }
    } finally {
      setSaving(null);
    }
  };

  const audienceLabel =
    audienceType === 'all_employees' ? 'All Employees'
    : audienceType === 'roles'        ? `Roles: ${roleIds.length === 0 ? '—' : roles.filter(r => roleIds.includes(r.id)).map(r => r.name).join(', ')}`
                                       : `Desig: ${designationIds.length === 0 ? '—' : designations.filter(d => designationIds.includes(d.id)).map(d => d.name).join(', ')}`;

  return (
    <Modal
      isOpen={isOpen}
      toggle={onClose}
      centered
      size="xl"
      backdrop="static"
      keyboard={false}

      modalClassName="rec-form-modal broadcast-form-modal"

      contentClassName="rec-form-content border-0 brd-wizard"
    >
      {!!saving && <FullPageLoader label={saving === 'publish' ? 'Publishing…' : 'Saving…'} />}
      <ModalBody className="p-0" style={{ background: 'var(--vz-card-bg)' }}>

        <div className="brd-wizard-head" style={{ padding: '14px 20px', background: 'linear-gradient(135deg, #4c2d9c 0%, #6d28d9 60%, #7c3aed 100%)' }}>
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-2">

              <span style={{ width: 40, height: 40, borderRadius: 11, background: 'rgba(255,255,255,0.22)', border: '2px solid rgba(255,255,255,0.55)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <i className="ri-send-plane-line" style={{ fontSize: 18, color: '#fff' }} />
              </span>
              <div>
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17, lineHeight: 1.2 }}>{readOnly ? 'View Announcement' : editing ? 'Edit Announcement' : 'Create Announcement'}</h5>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)' }}>Manage company-wide communications and notifications</div>
              </div>
            </div>

            <button type="button" onClick={onClose} aria-label="Close" disabled={!!saving} className="brd-close-x" style={{ background: 'rgba(255,255,255,0.18)', border: '1px solid rgba(255,255,255,0.35)', color: '#fff', borderRadius: 8, width: 32, height: 32, flexShrink: 0, cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.5 : 1 }}>
              <i className="ri-close-line" style={{ fontSize: 18 }} />
            </button>
          </div>
        </div>

        <div className="brd-wizard-steps" style={{ padding: '12px 16px', borderBottom: '1px solid var(--vz-border-color, #e5e7eb)', overflowX: 'auto' }}>
          <div className="d-flex align-items-center" style={{ gap: 0, flexWrap: 'nowrap', minWidth: 620 }}>
            {STEPS.map((s, idx, arr) => {
              const active = step === s.key;
              const done = step > s.key;
              return (
                <Fragment key={s.key}>

                <button
                  type="button"
                  onClick={() => { if (!saving && (done || active)) setStep(s.key); }}
                  disabled={!!saving || (!done && !active)}
                  className="d-inline-flex flex-column align-items-center"
                  style={{
                    gap: 5, padding: '4px 8px', border: 0, background: 'transparent',
                    color: active ? '#6d28d9' : (done ? '#15803d' : '#9ca3af'),
                    cursor: saving ? 'not-allowed' : ((done || active) ? 'pointer' : 'default'),
                    opacity: saving ? 0.6 : 1,

                    flexShrink: 0,
                  }}
                >
                  <span
                    style={{
                      width: 32, height: 32, borderRadius: '50%',
                      /* Three states, three colours — not three violets.
                         Green for a step that is DONE, violet for the one you
                         are ON, grey for one you have not reached. Done and
                         active are different facts, and shading the same hue
                         made the reader compare brightness to tell them apart.
                         The tick already says "finished"; the colour should
                         agree with it. */
                      background: done
                        ? 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)'
                        : (active ? 'linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)'
                                  : 'var(--vz-border-color, #e9eaf2)'),
                      boxShadow: active ? '0 4px 10px -3px rgba(124, 58, 237, 0.55)'
                               : (done ? '0 3px 8px -3px rgba(22, 163, 74, 0.45)' : 'none'),
                      color: (active || done) ? '#fff' : '#9ca3af',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 12, fontWeight: 700,
                      transition: 'background .2s ease, box-shadow .2s ease',

                      flexShrink: 0,
                    }}
                  >
                    {done ? <i className="ri-check-line" /> : s.key}
                  </span>
                  <div style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                    <div style={{ fontSize: 11, fontWeight: 700, lineHeight: 1.1 }}>{s.label}</div>
                  </div>
                </button>

                {idx < arr.length - 1 && (
                  <div
                    aria-hidden
                    style={{
                      flex: 1, height: 2, minWidth: 16, margin: '0 4px',
                      alignSelf: 'flex-start', marginTop: 20, flexShrink: 0,
                      /* The line BEHIND a finished step is the ground you have
                          covered, so it matches the step it leads out of. */
                      background: done
                        ? 'linear-gradient(90deg, #22c55e, #4ade80)'
                        : 'var(--vz-border-color, #e9eaf2)',
                      transition: 'background .2s ease',
                    }}
                  />
                )}
                </Fragment>
              );
            })}
          </div>
        </div>

        <div className="d-flex" style={{ minHeight: 360, maxHeight: '70vh' }}>
          <div style={{ flex: '1 1 0', minWidth: 0, minHeight: 0, padding: 15, overflowY: 'auto' }}>

            <fieldset
              disabled={readOnly || !!saving}
              style={{ border: 0, padding: 0, margin: 0, minInlineSize: 'auto', pointerEvents: (readOnly || saving) ? 'none' : undefined }}
            >
            {step === 1 && (
              <Step1Basic
                title={title} setTitle={setTitle}
                description={description} setDescription={setDescription}
                type={type} setType={setType}
                priority={priority} setPriority={(v: AnnPriority) => { setPriority(v); setTouched(t => ({ ...t, priority: true })); }}
                attachment={attachment} setAttachment={setAttachment}
                fileRef={fileRef}
                removeAttachment={removeAttachment} setRemoveAttachment={setRemoveAttachment}
                existingName={editing?.attachment_original_name || null}
                existingUrl={editing?.attachment_url || null}
                readOnly={readOnly}
                errors={errors}
              />
            )}
            {step === 2 && (
              <Step2Audience
                audienceType={audienceType} setAudienceType={(v: AudienceType) => { setAudienceType(v); setTouched(t => ({ ...t, audience: true })); }}
                roles={roles} roleIds={roleIds} setRoleIds={(v: any) => { setRoleIds(v); setTouched(t => ({ ...t, audience: true })); }}
                designations={designations} designationIds={designationIds} setDesignationIds={(v: any) => { setDesignationIds(v); setTouched(t => ({ ...t, audience: true })); }}
                employees={employees} excludeIds={excludeIds} setExcludeIds={(v: any) => { setExcludeIds(v); setTouched(t => ({ ...t, audience: true })); }}
                audienceCount={audienceCount}
                errors={errors}
              />
            )}
            {step === 3 && (
              <Step3Notify
                notifyEmail={notifyEmail} setNotifyEmail={(v: boolean) => { setNotifyEmail(v); setTouched(t => ({ ...t, notify: true })); }}
              />
            )}
            {step === 4 && (
              <Step4Review
                title={title} description={description} type={type} priority={priority}
                audienceLabel={audienceLabel} audienceCount={audienceCount}
                notifyEmail={notifyEmail}
                editing={editing}
              />
            )}
            </fieldset>
          </div>

          <div style={{ flex: '0 0 320px', minHeight: 0, borderLeft: '1px solid var(--vz-border-color, #e5e7eb)', padding: 15, background: 'var(--vz-secondary-bg, #fafafa)', overflowY: 'auto' }}>
            <div className="text-uppercase fw-semibold mb-2" style={{ fontSize: 10.5, letterSpacing: '0.06em', color: 'var(--vz-secondary-color, #6b7280)' }}>Live Preview</div>

            <div style={{ background: 'rgba(124,58,237,0.12)', border: '1px solid rgba(124,58,237,0.26)', borderRadius: 12, padding: 14, marginBottom: 12 }}>
              {/* Icon and heading on one row (QA #62). The icon sat alone
                  above the title, so the card opened with a line containing
                  nothing but a glyph and the heading started under it rather
                  than beside it. flex-start, not center: a title that wraps to
                  three lines should keep its first line level with the icon. */}
              {/* The icon FLOATS, it is not a flex sibling.
                  Flex gave the title its own column, so a wrapped line started
                  under the first line of text — indented past the icon, with a
                  ragged notch down the left of the card. Floated, the first
                  line sits beside the icon and every line after it runs back
                  under the icon, which is the alignment asked for. */}
              <div style={{ marginBottom: 10, overflow: 'hidden' }}>
                <i className="ri-send-plane-line"
                  style={{ float: 'left', fontSize: 20, color: '#6d28d9', lineHeight: 1.35, marginRight: 9 }} />
                <Tooltip label={title} disabled={!title} maxWidth={420} position="left">
                  <span
                    className="fw-bold"
                    style={{
                      fontSize: 14, color: 'var(--vz-heading-color, var(--vz-body-color))',
                      wordBreak: 'break-word', overflowWrap: 'anywhere',
                    }}
                  >
                    {title || 'Announcement Title'}
                  </span>
                </Tooltip>
              </div>

              {/* No tooltip. The description already scrolls inside the card,
                  so the full text is readable in place — a hover panel
                  repeating it just covered the preview it was describing. */}
              {/* Scrolls inside the card instead of being cut off. (#5)
                  The six-line clamp ended a long description in an ellipsis
                  with no way to read the rest — the preview is there to show
                  what the announcement will look like, and a third of it was
                  unreachable. A max height keeps the card its shape and the
                  overflow becomes a scrollbar of its own. */}
              <div
                style={{
                  fontSize: 12, color: 'var(--vz-secondary-color, #475569)', minHeight: 18,
                  wordBreak: 'break-word', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap',
                  maxHeight: 128, overflowY: 'auto', overscrollBehavior: 'contain',
                }}
              >
                {description || 'Description appears here…'}
              </div>

              <div className="d-flex align-items-center justify-content-between mt-2">
                <span style={{ fontSize: 11, color: 'var(--vz-body-color, #4c2d9c)' }}>{audienceLabel}</span>
                <span className="rec-pill" style={{ background: TYPE_TONES[type].bg, color: TYPE_TONES[type].fg, ['--pill-fg' as any]: TYPE_TONES[type].fg, fontSize: 10.5 }}>{type}</span>
              </div>
            </div>
            <div style={{ background: 'rgba(124,58,237,0.08)', border: '1px solid rgba(124,58,237,0.26)', borderRadius: 10, padding: 12, fontSize: 12.5, color: 'var(--vz-body-color, #4c2d9c)' }}>
              <div><strong>Status:</strong> {reachedReview ? (editing?.status || 'Active') : '—'}</div>
              <div><strong>Priority:</strong> {touched.priority ? priority : '—'}</div>
              <div><strong>Audience:</strong> {touched.audience ? `${audienceLabel.replace(/^(Roles|Desig): /, '')} (${audienceCount})` : '—'}</div>
              <div><strong>Publish:</strong> {reachedReview ? 'Immediately' : '—'}</div>
              <div><strong>Notify:</strong> {touched.notify ? (notifyEmail ? 'Email' : '—') : '—'}</div>
            </div>
          </div>
        </div>

        <div style={{ padding: '10px 16px', borderTop: '1px solid var(--vz-border-color, #e5e7eb)', background: 'var(--vz-secondary-bg, #fafafa)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
          <div className="d-flex gap-2">

            {step > 1 && (
              <button type="button" className="rec-btn-ghost" onClick={handleBack} disabled={!!saving}>
                <i className="ri-arrow-left-line" />Previous
              </button>
            )}

            {readOnly ? (
              step < TOTAL_STEPS && (
                <button type="button" className="rec-btn-primary" onClick={() => setStep(s => Math.min(TOTAL_STEPS, s + 1))}>
                  Next<i className="ri-arrow-right-line" />
                </button>
              )
            ) : (
              <>
                <button type="button" className="rec-btn-ghost" onClick={() => handleSubmit(true)} disabled={!!saving}>
                  <BusyLabel busy={saving === 'draft'} icon="ri-save-3-line">Save Draft</BusyLabel>
                </button>
                {step < TOTAL_STEPS ? (
                  <button type="button" className="rec-btn-primary" onClick={handleNext} disabled={!!saving}>
                    Save & Next<i className="ri-arrow-right-line" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSubmit(false)}
                    disabled={!!saving}
                    style={{
                      padding: '8px 18px', borderRadius: 10, border: 0,
                      background: 'linear-gradient(135deg, #047857 0%, #10b981 100%)',
                      color: '#fff', fontSize: 13, fontWeight: 700,
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                    }}
                  >
                    <BusyLabel busy={saving === 'publish'} icon="ri-send-plane-line" busyText="Publishing…">Publish</BusyLabel>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </ModalBody>
    </Modal>
  );
}

function Step1Basic({
  title, setTitle, description, setDescription,
  type, setType, priority, setPriority,
  attachment, setAttachment, fileRef,
  removeAttachment, setRemoveAttachment,
  existingName, existingUrl, readOnly, errors,
}: any) {

  const MAX_ATTACHMENT_MB = 20;

  const ALLOWED_EXTS = ['png', 'jpg', 'jpeg', 'pdf'];
  const [fileError, setFileError] = useState('');

  const [pickedUrl, setPickedUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!attachment) { setPickedUrl(null); return; }
    const url = URL.createObjectURL(attachment);
    setPickedUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [attachment]);

  const showExisting = !attachment && !!existingName && !removeAttachment;
  const shownName    = attachment ? attachment.name : (showExisting ? existingName : '');
  const shownUrl     = attachment ? pickedUrl : (showExisting ? existingUrl : null);
  const hasFile      = !!attachment || showExisting;

  const clearFile = () => {
    setFileError('');
    if (attachment) {
      setAttachment(null);
    } else {
      setRemoveAttachment(true);
    }
    if (fileRef.current) fileRef.current.value = '';
  };
  return (

    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>

      <div className="rec-sec-head">
        <i className="ri-file-text-line" />Basic Details
      </div>

      <div>
        <label className="rec-form-label d-flex align-items-center justify-content-between">
          <span>Announcement Title<span className="req">*</span></span>
          <span style={{ fontSize: 11, fontWeight: 500, color: title.length >= TITLE_MAX ? '#b45309' : 'var(--vz-secondary-color, #9ca3af)' }}>
            {title.length} / {TITLE_MAX}
          </span>
        </label>
        <input
          type="text"
          className={`rec-input${errors.title ? ' is-invalid' : ''}`}
          placeholder="Enter a clear, concise title…"
          value={title}
          maxLength={TITLE_MAX}
          onChange={e => setTitle(e.target.value.slice(0, TITLE_MAX))}
        />
        {errors.title && <div className="rec-error"><i className="ri-error-warning-line" />{errors.title}</div>}
      </div>
      <div>
        <label className="rec-form-label d-flex align-items-center justify-content-between">
          <span>Description<span className="req">*</span></span>
          <span style={{ fontSize: 11, fontWeight: 500, color: description.length >= DESC_MAX ? '#b45309' : 'var(--vz-secondary-color, #9ca3af)' }}>
            {description.length} / {DESC_MAX}
          </span>
        </label>
        {/* In View mode this is a DIV, not a disabled <textarea>.
            The wizard sits inside <fieldset disabled>, which disables every form
            control within it and carries pointerEvents:'none' — so a long
            description could not be scrolled, read or selected, and the only
            text that mattered was the part that happened to fit. Chrome does not
            dispatch mouse events to a disabled control at all, so restoring
            pointer-events on the textarea would not have been enough.
            A div is not a form control, so the fieldset leaves it alone. */}
        {readOnly ? (
          <div
            className="rec-input rec-textarea"
            tabIndex={0}
            style={{
              height: 118, overflowY: 'auto', overscrollBehavior: 'contain',
              whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'anywhere',
              pointerEvents: 'auto', cursor: 'text', userSelect: 'text',
            }}
          >
            {description || '—'}
          </div>
        ) : (
          <textarea
            rows={5}
            className={`rec-input rec-textarea${errors.description ? ' is-invalid' : ''}`}
            placeholder="Describe this announcement in detail…"
            value={description}
            maxLength={DESC_MAX}
            onChange={e => setDescription(e.target.value.slice(0, DESC_MAX))}
          />
        )}
        {errors.description && <div className="rec-error"><i className="ri-error-warning-line" />{errors.description}</div>}
      </div>

      <div className="d-flex flex-wrap" style={{ gap: 18 }}>
        <div style={{ flex: '1 1 240px', minWidth: 0 }}>
          <label className="rec-form-label">Type</label>
          <div className="d-flex gap-2 flex-wrap">
            {(['General','Policy','Urgent'] as AnnType[]).map(v => (
              <button key={v} type="button" onClick={() => setType(v)}
                className={`rec-priority-pill${type === v ? ' is-active' : ''}`}

                style={type === v ? {
                  background: TYPE_TONES[v].bg, color: TYPE_TONES[v].fg,
                  border: `1px solid ${TYPE_TONES[v].fg}`, ['--pill-fg' as any]: TYPE_TONES[v].fg,
                } : undefined}>{v}</button>
            ))}
          </div>
        </div>
        <div style={{ flex: '1 1 240px', minWidth: 0 }}>
          <label className="rec-form-label">Priority<span className="req">*</span></label>
          <div className="d-flex gap-2 flex-wrap">
            {(['Normal','High','Critical'] as AnnPriority[]).map(v => (
              <button key={v} type="button" onClick={() => setPriority(v)}
                className={`rec-priority-pill${priority === v ? ' is-active' : ''}`}
                style={priority === v ? {
                  background: PRIORITY_TONES[v].bg, color: PRIORITY_TONES[v].fg,
                  border: `1px solid ${PRIORITY_TONES[v].fg}`, ['--pill-fg' as any]: PRIORITY_TONES[v].fg,
                } : undefined}>{v}</button>
            ))}
          </div>
        </div>
      </div>

      <div>
        <label className="rec-form-label">Attachment (Optional)</label>

        {hasFile ? (
          <div
            className="d-flex align-items-center gap-2"
            style={{
              border: '1px solid rgba(99,102,241,0.35)', borderRadius: 10,
              padding: '10px 12px', background: 'rgba(99,102,241,0.10)',
            }}
          >
            <i className={/\.pdf$/i.test(shownName) ? 'ri-file-pdf-2-line' : 'ri-image-line'}
               style={{ fontSize: 20, color: '#4338ca', flexShrink: 0 }} />
            <Tooltip label={shownName} maxWidth={420} position="bottom">
              <span
                className="fw-semibold"
                style={{ fontSize: 13, color: 'var(--vz-body-color)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {shownName}
              </span>
            </Tooltip>
            {attachment && (
              <span className="rec-pill" style={{ fontSize: 10.5, flexShrink: 0 }}>
                {(attachment.size / (1024 * 1024)).toFixed(2)} MB · not yet saved
              </span>
            )}

            {/* An <a>, not a <button> — this is the whole fix for View doing nothing.
                In View mode the form sits inside <fieldset disabled>, and the
                browser disables every <button> in a disabled fieldset: it swallows
                the click before any handler runs, so the old window.open handler never fired and no
                request was ever made. `pointerEvents: 'auto'` only brought HOVER
                back (which is why the tooltip still appeared) — it cannot re-enable
                a disabled control. Links are not form controls, so the fieldset
                leaves them alone, and a real href also opens the file natively
                (middle-click, open in new tab) instead of through window.open. */}
            <Tooltip label={shownUrl ? 'View' : 'Preview available once saved'} position="top">
              {shownUrl ? (
                <a
                  href={shownUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="View attachment"
                  style={{ ...attachBtn, color: '#4c2d9c', pointerEvents: 'auto', textDecoration: 'none' }}
                >
                  <i className="ri-eye-line" />
                </a>
              ) : (
                <span
                  aria-label="View attachment"
                  aria-disabled
                  style={{ ...attachBtn, color: '#4c2d9c', opacity: 0.45, cursor: 'not-allowed' }}
                >
                  <i className="ri-eye-line" />
                </span>
              )}
            </Tooltip>
            {!readOnly && (
              <>
                <Tooltip label="Replace" position="top">
                  <button type="button" onClick={() => fileRef.current?.click()} aria-label="Replace attachment"
                          style={{ ...attachBtn, color: '#6366f1' }}>
                    <i className="ri-refresh-line" />
                  </button>
                </Tooltip>
                <Tooltip label="Delete" position="top">
                  <button type="button" onClick={clearFile} aria-label="Delete attachment"
                          style={{ ...attachBtn, color: '#dc2626' }}>
                    <i className="ri-delete-bin-line" />
                  </button>
                </Tooltip>
              </>
            )}
          </div>
        ) : (
        <div
          onClick={() => { if (!readOnly) fileRef.current?.click(); }}
          style={{
            border: '1px dashed rgba(99,102,241,0.45)', borderRadius: 10,
            padding: '20px', textAlign: 'center', cursor: readOnly ? 'default' : 'pointer',
            background: 'var(--vz-secondary-bg, #fafafa)',
          }}
        >
          <i className="ri-upload-cloud-line" style={{ fontSize: 24, color: '#6366f1' }} />
          <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4, color: 'var(--vz-body-color)' }}>
            {removeAttachment && existingName
              ? 'Attachment removed — save to confirm, or upload a new file'
              : 'Click to upload (PNG, JPG, PDF · max 20MB)'}
          </div>
          <div style={{ fontSize: 11, color: 'var(--vz-secondary-color, #6b7280)' }}>or drag and drop here</div>
        </div>
        )}

        <div style={{ display: 'contents' }}>
          <input
            ref={fileRef}
            type="file"
            accept=".png,.jpg,.jpeg,.pdf"
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0] ?? null;
              if (f) {
                const ext = (f.name.split('.').pop() || '').toLowerCase();
                if (!ALLOWED_EXTS.includes(ext)) {
                  setFileError(`"${f.name}" is not an allowed file type. Please upload a PNG, JPG, or PDF file.`);
                  setAttachment(null);
                  e.currentTarget.value = '';
                  return;
                }
                if (f.size > MAX_ATTACHMENT_MB * 1024 * 1024) {
                  setFileError(`File size exceeds the maximum limit of ${MAX_ATTACHMENT_MB} MB. Please upload a file smaller than ${MAX_ATTACHMENT_MB} MB.`);
                  setAttachment(null);
                  e.currentTarget.value = '';
                  return;
                }
              }
              setFileError('');
              setAttachment(f);

              setRemoveAttachment(false);
            }}
          />
        </div>
        {fileError && <div className="rec-error mt-1"><i className="ri-error-warning-line" />{fileError}</div>}
      </div>
    </div>
  );
}

function Step2Audience({
  audienceType, setAudienceType,
  roles, roleIds, setRoleIds,
  designations, designationIds, setDesignationIds,
  employees, excludeIds, setExcludeIds,
  errors = {},
}: any) {

  /* Only the employees this announcement would actually reach. Exclude listed
     the whole roster whatever the target audience was, so a Designation-Based
     announcement offered people it was never going to send to, and the count
     below described the roster rather than the audience. Same rule as
     audienceCount in the parent - keep the two in step. */
  const pool = useMemo(() => {
    if (audienceType === 'roles') {
      if (roleIds.length === 0) return [];
      const set = new Set(roleIds);
      return employees.filter((e: any) =>
        (e.primary_role_id != null && set.has(e.primary_role_id)) ||
        (e.ancillary_role_id != null && set.has(e.ancillary_role_id)));
    }
    if (audienceType === 'designations') {
      if (designationIds.length === 0) return [];
      const set = new Set(designationIds);
      return employees.filter((e: any) => e.designation_id != null && set.has(e.designation_id));
    }
    return employees;
  }, [employees, audienceType, roleIds, designationIds]);

  /* An exclusion kept after the audience narrowed past it would sit in the
     payload invisibly, and reappear if the user switched back. */
  useEffect(() => {
    const ids = new Set(pool.map((e: any) => e.id));
    const kept = excludeIds.filter((id: number) => ids.has(id));
    if (kept.length !== excludeIds.length) setExcludeIds(kept);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool]);

  const totalEmps = pool.length;

  const excludeSet = new Set(excludeIds);
  const recipientCount = pool.filter((e: any) => !excludeSet.has(e.id)).length;

  return (

    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>

      <div className="rec-sec-head">
        <i className="ri-user-line" />Audience Selection
      </div>
      <div>
        <label className="rec-form-label">Target Audience<span className="req">*</span></label>
        <div className="d-flex gap-2 flex-wrap">
          {([
            { key: 'all_employees', label: 'All Employees' },
            { key: 'roles',         label: 'Role-Based' },
            { key: 'designations',  label: 'Designation-Based' },
          ] as { key: AudienceType; label: string }[]).map(o => {
            const active = audienceType === o.key;
            return (
              <button key={o.key} type="button" onClick={() => setAudienceType(o.key)} className="rec-priority-pill" style={{
                background: active ? 'rgba(124,58,237,0.16)' : 'var(--vz-secondary-bg, #fff)',
                color: active ? '#6d28d9' : 'var(--vz-body-color, #475569)',
                border: active ? '1px solid #6d28d9' : '1px solid var(--vz-border-color, #e5e7eb)',
              }}>{o.label}</button>
            );
          })}
        </div>
      </div>

      {audienceType === 'all_employees' && (
        <div style={{ background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.30)', borderRadius: 10, padding: '12px 16px', color: 'var(--vz-body-color, #15803d)', fontSize: 13 }}>
          <i className="ri-checkbox-circle-line me-1" style={{ color: '#22c55e' }} /> Announcement delivered to {recipientCount === totalEmps ? 'all ' : ''}<strong>{recipientCount}</strong> employee{recipientCount === 1 ? '' : 's'}.
        </div>
      )}

      {audienceType === 'roles' && (
        <div>
          <label className="rec-form-label">SELECT ROLES<span className="req">*</span></label>
          <CheckboxBox
            options={roles.map((r: any) => ({ id: r.id, label: r.name }))}
            selected={roleIds}
            onChange={setRoleIds}
            empty="No roles configured in Master → Roles"
          />
          {errors.audience && <div className="text-danger mt-1" style={{ fontSize: 12 }}><i className="ri-error-warning-line me-1" />{errors.audience}</div>}
        </div>
      )}

      {audienceType === 'designations' && (
        <div>
          <label className="rec-form-label">SELECT DESIGNATIONS<span className="req">*</span></label>
          <CheckboxBox
            options={designations.map((d: any) => ({ id: d.id, label: d.name }))}
            selected={designationIds}
            onChange={setDesignationIds}
            empty="No designations configured in Master → Designations"
          />
          {errors.audience && <div className="text-danger mt-1" style={{ fontSize: 12 }}><i className="ri-error-warning-line me-1" />{errors.audience}</div>}
        </div>
      )}

      <div>
        <label className="rec-form-label">EXCLUDE (OPTIONAL)</label>
        <MultiPicker
          options={pool.map((e: any) => {

            const meta = [e.department_name, e.designation_name].filter(Boolean).join(' - ');
            return {
              id: e.id,
              label: `${e.display_name}${e.emp_code ? ' · ' + e.emp_code : ''}${meta ? ' (' + meta + ')' : ''}`,
            };
          })}
          selected={excludeIds}
          onChange={setExcludeIds}
          placeholder="Names or departments to exclude…"
        />
      </div>
    </div>
  );
}

function CheckboxBox({ options, selected, onChange, empty }: {
  options: { id: number; label: string }[];
  selected: number[];
  onChange: (ids: number[]) => void;
  empty?: string;
}) {
  if (options.length === 0) {
    return (
      <div style={{ padding: 16, border: '1px solid var(--vz-border-color, #e5e7eb)', borderRadius: 10, color: '#9ca3af', fontSize: 13, textAlign: 'center' }}>
        {empty || 'No options available'}
      </div>
    );
  }
  const toggle = (id: number) => {
    if (selected.includes(id)) onChange(selected.filter(x => x !== id));
    else onChange([...selected, id]);
  };
  return (
    <div style={{ padding: 14, border: '1px solid var(--vz-border-color, #e5e7eb)', borderRadius: 10, background: 'var(--vz-secondary-bg, #fff)' }}>
      <div className="d-flex flex-wrap" style={{ gap: 10 }}>
        {options.map(o => {
          const active = selected.includes(o.id);
          return (
            <label
              key={o.id}
              className="d-inline-flex align-items-center"
              style={{
                gap: 6, padding: '6px 12px', borderRadius: 8,
                background: active ? 'rgba(124,58,237,0.16)' : 'var(--vz-secondary-bg, #fff)',
                border: active ? '1px solid #4c2d9c' : '1px solid var(--vz-border-color, #e5e7eb)',
                cursor: 'pointer', fontSize: 13, userSelect: 'none',
              }}
            >
              <input type="checkbox" checked={active} onChange={() => toggle(o.id)} />
              {o.label}
            </label>
          );
        })}
      </div>
    </div>
  );
}

function MultiPicker({ options, selected, onChange, placeholder }: {
  options: { id: number; label: string }[]; selected: number[]; onChange: (ids: number[]) => void; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const boxRef = useRef<HTMLDivElement | null>(null);

  /**
   * Close on a click outside, and on Escape (QA #9).
   *
   * The panel had no dismissal at all beyond a Done button that sat below
   * `maxHeight: 240, overflow: auto` — with 45 employees in the list it was
   * scrolled out of sight, so the dropdown read as having no way to close and
   * covered the fields beneath it.
   *
   * mousedown, not click: a click fires after mouseup, so a press that starts
   * outside and releases inside the panel would close it mid-interaction.
   * Bound only while open, so a page of pickers is not all listening at once.
   */
  useEffect(() => {
    if (!open) return;

    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) { setOpen(false); setSearch(''); }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); setSearch(''); }
    };

    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const n = search.trim().toLowerCase();
    return options.filter(o => !n || o.label.toLowerCase().includes(n));
  }, [options, search]);
  const toggle = (id: number) => {
    if (selected.includes(id)) onChange(selected.filter(x => x !== id));
    else onChange([...selected, id]);
  };
  return (
    <div style={{ position: 'relative' }} ref={boxRef}>
      <div
        onClick={() => setOpen(o => !o)}
        className="rec-input"
        role="button" tabIndex={0} aria-expanded={open}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(o => !o); } }}
        /* height:auto overrides .rec-input's fixed 34px (QA #61, #64).
           The chips wrap, but the box could not grow, so from the second row
           down they spilled out of the field and over whatever sat beneath it.
           Grows to four rows, then scrolls — unbounded growth would push the
           Save buttons off the modal instead. */
        style={{ height: 'auto', minHeight: 38, maxHeight: 112, overflowY: 'auto',
          cursor: 'pointer', display: 'flex', flexWrap: 'wrap', gap: 4,
          alignItems: 'flex-start', alignContent: 'flex-start',
          padding: '6px 10px', paddingRight: 30 }}
      >
        {selected.length === 0 && <span style={{ color: '#9ca3af', fontSize: 13 }}>{placeholder || 'Select…'}</span>}
        {/* All of them. The old slice(0,4) + "+1 more" existed because the
            box could not grow; now that it can, hiding four-fifths of the
            exclusions on a field whose whole job is to list them was the
            worse half of the bug. */}
        {selected.map(id => {
          const o = options.find(x => x.id === id);
          if (!o) return null;
          return (
            <span key={id} className="rec-pill" style={{ background: 'rgba(124,58,237,0.16)', color: 'var(--vz-body-color, #4c2d9c)', fontSize: 11.5 }}>
              {o.label}
              <i className="ri-close-line ms-1" onClick={(e) => { e.stopPropagation(); toggle(id); }} style={{ cursor: 'pointer' }} />
            </span>
          );
        })}

        {/* Says it opens, and which way. Without it the control looked like a
            text field that happened to sprout a list. */}
        <i className={open ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'}
          style={{ position: 'absolute', right: 10, top: 10, color: 'var(--vz-secondary-color)', pointerEvents: 'none' }} />
      </div>
      {open && (
        <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, background: 'var(--vz-secondary-bg, #fff)', border: '1px solid var(--vz-border-color, #e5e7eb)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.10)', zIndex: 10, maxHeight: 240, overflowY: 'auto' }}>
          <div className="ui-search-abs" style={{ padding: 8, borderBottom: '1px solid var(--vz-border-color, #e5e7eb)' }}>
            <input autoComplete="off" className="rec-input" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} autoFocus />
            <SearchClear show={search} onClear={() => { setSearch(''); }} />
          </div>
          {filtered.length === 0 ? (
            <div className="text-muted text-center py-3" style={{ fontSize: 12 }}>No matches</div>
          ) : filtered.map(o => (
            <div key={o.id} onClick={() => toggle(o.id)}
              style={{ padding: '8px 12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}
            >
              <input type="checkbox" readOnly checked={selected.includes(o.id)} />
              <span>{o.label}</span>
            </div>
          ))}
          {/* Sticky: it used to sit after the list inside the scrollport, so
              with more than a handful of options it was never on screen. */}
          <div style={{ position: 'sticky', bottom: 0, padding: 8, borderTop: '1px solid var(--vz-border-color, #e5e7eb)', background: 'var(--vz-secondary-bg, #fff)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span className="text-muted" style={{ fontSize: 11.5 }}>
              {selected.length} selected
            </span>
            <button type="button" className="rec-btn-ghost" onClick={() => { setOpen(false); setSearch(''); }}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Step3Notify({ notifyEmail, setNotifyEmail }: { notifyEmail: boolean; setNotifyEmail: (v: boolean) => void }) {
  return (

    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="rec-sec-head">
        <i className="ri-notification-3-line" />Notification Channels
      </div>

      <hr className="my-0" style={{ borderColor: '#e5e7eb' }} />

      <label
        className="d-flex align-items-center gap-3 p-3"
        style={{
          border: notifyEmail ? '1.5px solid #6d28d9' : '1px solid var(--vz-border-color, #e5e7eb)',
          borderRadius: 10, cursor: 'pointer',
          background: notifyEmail ? 'rgba(124,58,237,0.12)' : 'var(--vz-secondary-bg, #fff)',
          boxShadow: notifyEmail ? '0 0 0 3px rgba(14,165,233,0.10)' : 'none',
          transition: 'border-color .15s ease, background .15s ease, box-shadow .15s ease',
        }}
      >
        <input
          type="checkbox"
          checked={notifyEmail}
          onChange={e => setNotifyEmail(e.target.checked)}
          style={{ width: 18, height: 18, accentColor: '#6d28d9', cursor: 'pointer' }}
        />
        <i className="ri-mail-line" style={{ fontSize: 18, color: notifyEmail ? '#6d28d9' : '#6b7280' }} />
        <div className="d-flex flex-column">
          <span className="fw-bold" style={{ fontSize: 14, color: 'var(--vz-heading-color, var(--vz-body-color))' }}>Email Notification</span>
          <span style={{ fontSize: 12, color: 'var(--vz-secondary-color, #6b7280)' }}>Send directly to each recipient's inbox when you publish</span>
        </div>
      </label>
    </div>
  );
}

function Step4Review({
  title, description, type, priority,
  audienceLabel, audienceCount,
  notifyEmail,
  editing,
}: any) {
  const Field = ({ label, value }: { label: string; value: React.ReactNode }) => (
    <div style={{ background: 'var(--vz-secondary-bg, #fafafa)', border: '1px solid var(--vz-border-color, #e5e7eb)', borderRadius: 8, padding: '8px 12px' }}>
      <div className="text-uppercase fw-semibold" style={{ fontSize: 10, letterSpacing: '0.05em', color: 'var(--vz-secondary-color, #6b7280)' }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>{value || <span className="text-muted">—</span>}</div>
    </div>
  );

  const [showFullText, setShowFullText] = useState(false);
  const wrapStyle: React.CSSProperties = {
    overflowWrap: 'anywhere',
    wordBreak: 'break-word',
    whiteSpace: 'pre-wrap',
    maxWidth: '100%',
  };
  const fullTitle = String(title || '');
  const fullDesc  = String(description || '');
  const longTitle = fullTitle.length > REVIEW_TITLE_PREVIEW;
  const longDesc  = fullDesc.length  > REVIEW_DESC_PREVIEW;
  const shownTitle = showFullText || !longTitle ? fullTitle : `${fullTitle.slice(0, REVIEW_TITLE_PREVIEW).trimEnd()}…`;
  const shownDesc  = showFullText || !longDesc  ? fullDesc  : `${fullDesc.slice(0, REVIEW_DESC_PREVIEW).trimEnd()}…`;

  return (

    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>

      <div className="rec-sec-head">
        <i className="ri-file-text-line" />Review &amp; Publish
      </div>
      <div style={{ border: '1px solid var(--vz-border-color, #e5e7eb)', borderRadius: 12, padding: 16, maxWidth: '100%', overflow: 'hidden' }}>
        <Tooltip label={fullTitle} disabled={!longTitle} maxWidth={420} position="bottom">
          <div className="fw-bold" style={{ fontSize: 16, ...wrapStyle }}>
            {shownTitle || '—'}
          </div>
        </Tooltip>
        <div className="text-muted" style={{ fontSize: 13, ...wrapStyle }}>{shownDesc || '—'}</div>
        {(longTitle || longDesc) && (
          /* A <span role="button">, not a <button> — the same fix the attachment
             View link needed. (#37)
             In View mode this step sits inside <fieldset disabled>, and the
             browser disables every <button> within it: the click is swallowed
             before any handler runs, so Read more did nothing and the rest of a
             long announcement could not be read at all — which is precisely
             when a reader most needs it. The fieldset leaves non-form elements
             alone, and pointerEvents:'auto' undoes the 'none' the fieldset sets
             on the whole group. Keyboard activation is wired by hand, since a
             span does not get Enter/Space for free. */
          <span
            role="button"
            tabIndex={0}
            onClick={() => setShowFullText(v => !v)}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowFullText(v => !v); }
            }}
            className="p-0 mt-1 d-inline-block"
            style={{ background: 'none', border: 0, color: '#6d28d9', fontSize: 12, fontWeight: 600, cursor: 'pointer', pointerEvents: 'auto' }}
          >
            {showFullText
              ? 'Show less'
              : `Read more (${(fullTitle.length + fullDesc.length).toLocaleString()} characters)`}
          </span>
        )}

        <div style={{ height: 18 }} />
        <Row className="g-2">
          <Col md={3}><Field label="Type" value={type} /></Col>
          <Col md={3}><Field label="Priority" value={priority} /></Col>
          <Col md={3}><Field label="Audience" value={audienceLabel} /></Col>
          <Col md={3}><Field label="Count" value={`${audienceCount} employees`} /></Col>
          <Col md={3}><Field label="Publish" value="Immediately" /></Col>
          <Col md={3}><Field label="Notify" value={notifyEmail ? 'Email' : '—'} /></Col>
        </Row>
      </div>
      {editing && (
        <div className="text-muted" style={{ fontSize: 12 }}>
          Editing <strong>{editing.code}</strong> · created {formatDateTime(editing.created_at)}
          {editing.creator?.name ? <> by {editing.creator.name}</> : null}
        </div>
      )}
      <div style={{ background: 'rgba(124,58,237,0.10)', border: '1px solid rgba(124,58,237,0.26)', borderRadius: 10, padding: 12, color: 'var(--vz-body-color, #4c2d9c)', fontSize: 13 }}>
        <i className="ri-information-line" /> Clicking <strong>Publish</strong> will make this announcement live immediately
        {notifyEmail ? ' and email every selected recipient.' : '.'}
      </div>
    </div>
  );
}
