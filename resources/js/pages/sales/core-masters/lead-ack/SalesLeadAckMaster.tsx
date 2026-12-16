import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fillHeight } from '../../../../utils/fillHeight';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import Tooltip from '../../../../components/ui/Tooltip';
import SearchClear from '../../../../components/ui/SearchClear';
import '../../../../components/ui/DataTable.css';
import '../../../p2p/p2p-master-management/supplier-management/supplier-management.css';
import DeleteConfirmModal from '../../../../components/ui/DeleteConfirmModal';
import { LEAD_ACK_CSS, LEAD_ACK_CSS_TEAL } from './leadAckStyles';
import '../../../p2p/p2p-common.css';
import LeadAckReasonModal, { LEAD_ACK_TYPE_LABELS, type OppType, type LeadAckReason as Reason } from './LeadAckReasonModal';
import MasterBackButton from '../../../../components/ui/MasterBackButton';
import TableFooter from '../../../../components/ui/TableFooter';

type GroupedReasons = {
  qualified: Reason[];
  disqualified: Reason[];
  clarity_pending: Reason[];
};

/* The reasons list, kept for a minute per login + branch, the way the generic
   masters keep their pages: a revisit, or a click after hovering the Master
   dashboard card (which calls prefetchLeadAckReasons), shows the list at once
   and refreshes it behind the scenes when it is older than the TTL. Any write
   anywhere clears it, so a saved or deactivated reason is never shown stale. */
const LAM_TTL_MS = 60 * 1000;
let lamCache: { ctx: string; ts: number; data: GroupedReasons } | null = null;
let lamInflight: { ctx: string; p: Promise<GroupedReasons> } | null = null;
let lamEpoch = 0;

api.interceptors.response.use(res => {
  const m = (res.config?.method || 'get').toLowerCase();
  if (m !== 'get' && m !== 'head' && m !== 'options') { lamCache = null; lamInflight = null; lamEpoch++; }
  return res;
});

const lamCtx = () => {
  try {
    const uid = JSON.parse(localStorage.getItem('cbc_user') || 'null')?.id ?? '';
    return JSON.stringify([localStorage.getItem('cbc_token') || '', localStorage.getItem(`cbc_selected_branch_id_${uid}`) || '']);
  } catch { return ''; }
};

function loadLeadAckReasons(ctx: string): Promise<GroupedReasons> {
  if (lamInflight && lamInflight.ctx === ctx) return lamInflight.p;
  const epoch = lamEpoch;
  const p: Promise<GroupedReasons> = api.get('/sales/lead-ack-reasons').then(res => {
    const data: GroupedReasons = {
      qualified: res.data.qualified || [],
      disqualified: res.data.disqualified || [],
      clarity_pending: res.data.clarity_pending || [],
    };
    if (epoch === lamEpoch) lamCache = { ctx, ts: Date.now(), data };
    return data;
  }).finally(() => { if (lamInflight?.p === p) lamInflight = null; });
  lamInflight = { ctx, p };
  return p;
}

export function prefetchLeadAckReasons(): void {
  if (!localStorage.getItem('cbc_token')) return;
  const ctx = lamCtx();
  if (lamCache && lamCache.ctx === ctx && Date.now() - lamCache.ts < LAM_TTL_MS) return;
  loadLeadAckReasons(ctx).catch(() => {});
}

const TAB_KEYS: OppType[] = ['qualified', 'disqualified', 'clarity_pending'];
const TAB_LABELS = LEAD_ACK_TYPE_LABELS;
/* Tab icons on the Master Control Center page, drawn like the other masters' tabs. */
const TAB_ICONS: Record<OppType, ReactNode> = {
  qualified: <><circle cx="12" cy="12" r="9" /><polyline points="8.5 12.5 11 15 15.5 9.5" /></>,
  disqualified: <><circle cx="12" cy="12" r="9" /><line x1="6" y1="18" x2="18" y2="6" /></>,
  clarity_pending: <><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15.5 14" /></>,
};
const COLUMN_HEADERS: Record<OppType, string> = {
  qualified: 'Reason For Qualified Opportunity',
  disqualified: 'Reason For Disqualified Opportunity',
  clarity_pending: 'Reason For Clarity Pending Opportunity',
};

export default function SalesLeadAckMaster({ variant = 'violet' }: { variant?: 'violet' | 'teal' } = {}) {
  const teal = variant === 'teal';
  const SCOPED_CSS = teal ? LEAD_ACK_CSS_TEAL : LEAD_ACK_CSS;
  const toast = useToast();
  const { user } = useAuth();
  // Active branch (from the switcher) so writes are scoped to the SAME branch
  // the list is showing — the Axios interceptor only injects branch_id on GETs,
  // so POST/PUT must pass it explicitly to keep reasons branch-isolated.
  const branchParam = (): { branch_id?: number } => {
    try {
      const s = user?.id ? localStorage.getItem(`cbc_selected_branch_id_${user.id}`) : null;
      const n = s ? Number(s) : NaN;
      return Number.isFinite(n) && n > 0 ? { branch_id: n } : {};
    } catch { return {}; }
  };
  const isSuperAdmin = user?.user_type === 'super_admin';
  const perm = user?.permissions?.['sales.lead_ack_master'];
  const canView   = isSuperAdmin || !!perm?.can_view;
  const canAdd    = isSuperAdmin || !!perm?.can_add;
  const canEdit   = isSuperAdmin || !!perm?.can_edit;
  const canDelete = isSuperAdmin || !!perm?.can_delete;

  // Data
  const [data, setData] = useState<GroupedReasons>({ qualified: [], disqualified: [], clarity_pending: [] });
  const [loading, setLoading] = useState(true);

  // UI state
  const [tab, setTab]   = useState<OppType>('qualified');
  const [q, setQ]       = useState('');
  const [rpp, setRpp]   = useState(10);
  const [page, setPage] = useState(1);

  // Dynamic rows-per-page — auto-fit the number of rows to the space between the
  // table's top and the viewport bottom, so the page fills the screen (same as
  // CLM Segment Master / the QPI list). Stops overriding once the user manually
  // picks a value in the footer dropdown.
  const scrollRef  = useRef<HTMLDivElement>(null);
  /* The page fills down to the app footer: the root's height is measured
     (fillHeight), not the calc(100vh - 130px) guess in the CSS, which ran past
     the screen or stopped short of the footer depending on the header, footer
     and zoom, and gave the page its own scrollbar beside the table's. Only
     when opened from the Master Control Center (teal). */
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = rootRef.current;
    /* Master Control Center (teal) only; the Sales menu page keeps its CSS height. */
    if (!el || !teal) return;
    const fit = () => {
      if (window.innerWidth < 768) { el.style.height = ''; return; }
      const h = `${fillHeight(el, 320)}px`;
      if (el.style.height !== h) el.style.height = h;
    };
    fit();
    const raf = requestAnimationFrame(fit);
    window.addEventListener('resize', fit);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', fit); };
  });
  const autoFitRef = useRef(true);
  useEffect(() => {
    const recompute = () => {
      if (!autoFitRef.current) return;
      const el = scrollRef.current;
      if (!el) return;
      /* Measured, not estimated (same fix as the Customers / Consignee lists):
         the scroll box is flex-sized to the card, so its height minus the header
         row is exactly the space the rows get; the row height is the real one.
         The old fixed 46/46/60px guesses could round a fitting last row away. */
      const theadH = (el.querySelector('thead') as HTMLElement | null)?.offsetHeight || 46;
      const rowEl  = el.querySelector('tbody tr:not(.lam-skel-row)') as HTMLElement | null;
      const rowH   = rowEl?.getBoundingClientRect().height || 46;
      const avail  = el.clientHeight - theadH;
      if (avail <= 0) return;
      // +2: sub-pixel row heights must not cost a whole row.
      const fit = Math.max(4, Math.floor((avail + 2) / rowH));
      setRpp(prev => (prev === fit ? prev : fit));
    };
    recompute();
    const raf = requestAnimationFrame(recompute);
    let t: ReturnType<typeof setTimeout>;
    const onResize = () => { clearTimeout(t); t = setTimeout(recompute, 140); };
    window.addEventListener('resize', onResize);
    return () => { cancelAnimationFrame(raf); clearTimeout(t); window.removeEventListener('resize', onResize); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, loading, q, rpp]);

  // Add / Edit Reason popup — shared with Sales Matrix Stage 2 (LeadAckReasonModal).
  const [modalOpen, setModalOpen]   = useState(false);
  const [editingRow, setEditingRow] = useState<Reason | null>(null);

  // Mark-inactive confirmation. Routes the trash button through
  // DeleteConfirmModal so a stray click can't silently disable a reason.
  const [inactivateTarget, setInactivateTarget] = useState<Reason | null>(null);
  const [inactivating, setInactivating]         = useState(false);

  // Inject Google Fonts (DM Sans) once on mount.
  useEffect(() => {
    const id = 'sm-lam-fonts';
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700;800&display=swap';
    document.head.appendChild(link);
  }, []);

  // Fetch on mount if user can view.
  useEffect(() => {
    if (!canView) { setLoading(false); return; }
    let cancelled = false;
    const ctx = lamCtx();
    const hit = lamCache && lamCache.ctx === ctx ? lamCache : null;
    if (hit) {
      setData(hit.data);
      setLoading(false);
      if (Date.now() - hit.ts < LAM_TTL_MS) return;
    } else {
      setLoading(true);
    }
    loadLeadAckReasons(ctx)
      .then(d => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled && !hit) toast.error('Failed to load', 'Could not fetch lead acknowledgement reasons'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView]);

  // Filter + paginate
  const filtered = useMemo(() => {
    const rows = data[tab] || [];
    if (!q) return rows;
    const lo = q.toLowerCase();
    return rows.filter(r => r.reason.toLowerCase().includes(lo));
  }, [data, tab, q]);

  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / rpp));
  const safePage = Math.min(page, pages);
  const startIdx = (safePage - 1) * rpp;
  const rows = filtered.slice(startIdx, startIdx + rpp);

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  // Tab switch is instant — all three tabs' reasons are already fetched on
  // mount, so there's nothing to load. (Previously this flashed a 450ms fake
  // skeleton "so the swap reads as a fresh load", which just added lag.)
  const switchTab = (next: OppType) => {
    if (next === tab) return;
    setTab(next); setPage(1); setQ('');
  };

  // ── Modal actions ──
  const openAdd = () => {
    if (!canAdd) return;
    setEditingRow(null);
    setModalOpen(true);
  };

  const openEdit = (row: Reason) => {
    if (!canEdit) return;
    setEditingRow(row);
    setModalOpen(true);
  };

  const onReasonSaved = (row: Reason, mode: 'add' | 'edit') => {
    const t = row.opportunity_type;
    if (mode === 'edit') {
      setData(prev => ({ ...prev, [t]: prev[t].map(r => r.id === row.id ? row : r) }));
    } else {
      setData(prev => ({ ...prev, [t]: [...prev[t], row] }));
      setTab(t);
      setPage(1);
    }
  };

  /* Trash button now opens a confirmation modal first. The actual
   * PUT (status → inactive) runs in confirmInactivate so the user
   * has a clear "Cancel" path before flipping a reason out of view. */
  const requestInactivate = (row: Reason) => {
    if (!canDelete) return;
    if (row.status === 'inactive') return;
    setInactivateTarget(row);
  };

  const confirmInactivate = async () => {
    const row = inactivateTarget;
    if (!row) return;
    setInactivating(true);
    try {
      const res = await api.put(`/sales/lead-ack-reasons/${row.id}`, { status: 'inactive' }, { params: branchParam() });
      setData(prev => ({
        ...prev,
        [row.opportunity_type]: prev[row.opportunity_type].map(r => r.id === row.id ? res.data : r),
      }));
      toast.info('Marked as Inactive', row.reason);
      setInactivateTarget(null);
    } catch (err: any) {
      toast.error('Update failed', err?.response?.data?.message || 'Could not mark inactive');
    } finally {
      setInactivating(false);
    }
  };

  /* ─── No-access early return ─── */
  if (!canView) {
    return (
      <div className="lam-root">
        <style>{SCOPED_CSS}</style>
        <div className="lam-no-access">
          <i className="ri-lock-2-line lam-no-access-icon" />
          <div className="lam-no-access-title">No access</div>
          <div className="lam-no-access-sub">You don't have permission to view Lead Acknowledgement Master. Ask your branch admin to grant <strong>can_view</strong> on Sales Matrix → Lead Acknowledgement Master.</div>
        </div>
      </div>
    );
  }

  return (
    <div className={`lam-root${teal ? ' whm-page mp-inv' : ''}`} ref={rootRef}>
      <style>{SCOPED_CSS}</style>

      {/* ── Header strip — the Supplier list's header (.sup-fig .cstrip), same as
              the Customers / Consignee / Quotations V/S PI lists. ── */}
      {teal ? (
        <div className="spi-head">
          <div className="spi-head-left">
            <div className="spi-head-icon"><i className="ri-checkbox-circle-line" /></div>
            <div className="min-w-0">
              <div className="spi-head-title">Lead Acknowledgement</div>
              <div className="spi-head-sub">Manage qualification reasons for the sales pipeline</div>
            </div>
          </div>
          <MasterBackButton />
          {canAdd && (
            <button type="button" className="spi-head-btn" onClick={openAdd}>
              <i className="ri-add-line" />
              Add New Reason
            </button>
          )}
        </div>
      ) : (
        <div className="sup-fig">
          <div className="cstrip">
            <span className="cstrip__accent" />
            <span className="cstrip__glow" />
            <span className="cstrip__sheen" />
            <div className="cstrip__left">
              <div className="cstrip__avatar-wrap">
                <div className="cstrip__avatar"><i className="ri-checkbox-circle-line" style={{ fontSize: 17, color: '#fff' }} /></div>
                <span className="cstrip__online-dot" />
              </div>
              <div className="min-w-0">
                <div className="cstrip__title">Lead Acknowledgement</div>
                <div className="cstrip__sub">Manage qualification reasons for the sales pipeline</div>
              </div>
            </div>
            {canAdd && (
              <div className="cstrip__right">
                <button type="button" className="cstrip__action-btn" onClick={openAdd}>
                  <span className="cstrip__action-btn-sheen" />
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                  Add New Reason
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Table card — the Customers list card (dt-root hr-dt): toolbar with the
              list tab rail + search, the list header band, and the worklist pager. ── */}
      <div className={`lam-table-card dt-root ${teal ? 'ord-list' : 'hr-dt'}`} data-accent={teal ? 'teal' : 'violet'}>
        {teal ? (
        /* Master Control Center: the same tab rail and search as the other masters (MasterPage). */
        <div className="dt-toolbar">
          <div className="dt-lead">
            <div className="spi-segrow">
              <div className="spi-seg" role="tablist" aria-label="Opportunity type">
                {TAB_KEYS.map(t => (
                  <button
                    key={t} type="button" role="tab"
                    aria-selected={tab === t}
                    className={`spi-seg-btn${tab === t ? ' is-active' : ''}`}
                    onClick={() => switchTab(t)}
                  >
                    <span className="spi-seg-ico">
                      <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TAB_ICONS[t]}</svg>
                    </span>
                    {TAB_LABELS[t]}
                    <span className="spi-seg-c">{(data[t] || []).length}</span>
                  </button>
                ))}
              </div>
              <div className="spi-search">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  value={q}
                  onChange={e => { setQ(e.target.value); setPage(1); }}
                  name="lead-ack-list-search"
                  placeholder="Search reasons..."
                  aria-label="Search reasons"
                  autoComplete="off"
                />
                <SearchClear show={q} onClear={() => { setQ(''); setPage(1); }} />
              </div>
            </div>
          </div>
        </div>
        ) : (
        <div className="lam-toolbar">
          <div className="dt-tabrail hr-dt flex-shrink-0" data-accent="violet">
            <div className="dt-tabs" role="tablist">
              {TAB_KEYS.map(t => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  className={`dt-tab ${tab === t ? 'on' : 'off'}`}
                  onClick={() => switchTab(t)}
                >
                  {TAB_LABELS[t]} <span className="dt-tab-count">{(data[t] || []).length}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="dt-search">
            <i className="ri-search-line dt-search-icon" />
            <input
              type="text"
              autoComplete="off"
              placeholder="Search by reason…"
              value={q}
              onChange={e => { setQ(e.target.value); setPage(1); }}
            />
            {q && (
              <button type="button" className="dt-search-clear" onClick={() => { setQ(''); setPage(1); }} aria-label="Clear search">
                <i className="ri-close-line" />
              </button>
            )}
          </div>
        </div>
        )}
        <div className="lam-table-wrap" ref={scrollRef}>
          <table className="lam-table dt-table" style={{ tableLayout: 'fixed', minWidth: 560 }}>
            <thead>
              <tr>
                {/* Column widths mirror the IDIMS figma: a narrow Sr No, a
                    wide Reason, and balanced Status / Action columns whose
                    header + content are centre-aligned. */}
                <th style={{ width: tab === 'disqualified' ? '10%' : '12%' }}>Sr No</th>
                <th style={{ width: tab === 'disqualified' ? '34%' : '44%' }}>{COLUMN_HEADERS[tab]}</th>
                {tab === 'disqualified' && <th style={{ width: '18%', textAlign: 'center' }}>DQ Status</th>}
                <th style={{ width: tab === 'disqualified' ? '19%' : '22%', textAlign: 'center', paddingLeft: 70 }}>Status</th>
                <th style={{ width: tab === 'disqualified' ? '19%' : '22%', textAlign: 'center', paddingLeft: 50 }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 6 }).map((_, i) => (
                <tr key={`sk-${i}`} className="lam-skel-row">
                  <td className="lam-td-sr"><span className="lam-skel lam-skel-badge" /></td>
                  <td className="lam-td-reason">
                    <span className="lam-skel lam-skel-line" style={{ width: `${72 - (i % 3) * 14}%` }} />
                  </td>
                  {tab === 'disqualified' && (
                    <td style={{ textAlign: 'center' }}><span className="lam-skel lam-skel-pill" /></td>
                  )}
                  <td style={{ textAlign: 'center', paddingLeft: 70 }}><span className="lam-skel lam-skel-pill" /></td>
                  <td style={{ textAlign: 'center', paddingLeft: 50 }}>
                    <div className="lam-actions">
                      <span className="lam-skel lam-skel-btn" />
                      <span className="lam-skel lam-skel-btn" />
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={tab === 'disqualified' ? 5 : 4} className="lam-empty">
                  <i className={`${q.trim() ? 'ri-search-line' : 'ri-inbox-line'} lam-empty-icon`} />
                  {q.trim() ? 'No results found' : 'No reasons found'}
                </td></tr>
              )}
              {!loading && rows.map((r, i) => (
                <tr key={r.id}>
                  <td className="lam-td-sr"><span className="dt-serial">{startIdx + i + 1}</span></td>
                  <td className="lam-td-reason"><ReasonCell text={r.reason} /></td>
                  {tab === 'disqualified' && (
                    <td style={{ textAlign: 'center' }}>
                      {/* Same pill as Status (.smc-wa): Positive green, Negative red. */}
                      {r.dq_status === 'positive'
                        ? <span className="smc-wa yes smc-wa--icon"><i className="ri-arrow-up-line" />Positive</span>
                        : <span className="smc-wa no smc-wa--icon"><i className="ri-arrow-down-line" />Negative</span>}
                    </td>
                  )}
                  <td style={{ textAlign: 'center', paddingLeft: 70 }}>
                    {/* Same pill as the Customers list WhatsApp Yes / No (.smc-wa). */}
                    {r.status === 'active'
                      ? <span className="smc-wa yes">Active</span>
                      : <span className="smc-wa no">Inactive</span>}
                  </td>
                  <td style={{ textAlign: 'center', paddingLeft: 50 }}>
                    {/* Same buttons as the Customers list actions (.smc-act), with its edit icon. */}
                    <div className="lam-actions">
                      {canEdit && (
                        <Tooltip label="Edit reason" themed>
                          <button type="button" aria-label="Edit" className="smc-act smc-act-edit" onClick={() => openEdit(r)}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
                          </button>
                        </Tooltip>
                      )}
                      {canDelete && (
                        <Tooltip label={r.status === 'inactive' ? 'Already inactive' : 'Mark inactive'} themed>
                          <button
                            type="button"
                            aria-label={r.status === 'inactive' ? 'Already inactive' : 'Mark inactive'}
                            aria-disabled={r.status === 'inactive'}
                            className="smc-act smc-act-del"
                            onClick={() => requestInactivate(r)}
                          >
                            <i className="ri-delete-bin-6-line fs-14" />
                          </button>
                        </Tooltip>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <TableFooter accent={teal ? undefined : 'violet'} total={total} page={safePage} pageSize={rpp} onPage={setPage}
          onPageSize={n => { autoFitRef.current = false; setRpp(n); setPage(1); }}
          pageSizeOptions={[5, 10, 15, 25, 50]} />
      </div>

      {/* ── Add / Edit Reason popup (shared with Sales Matrix Stage 2) ── */}
      <LeadAckReasonModal
        open={modalOpen}
        editing={editingRow}
        onClose={() => { setModalOpen(false); setEditingRow(null); }}
        onSaved={onReasonSaved}
        variant={variant}
      />

      {/* ── Mark Inactive confirmation — reuses the project's
          destructive-confirmation modal so the styling and dark-mode
          coverage stay consistent with Delete flows elsewhere. ── */}
      <DeleteConfirmModal
        open={!!inactivateTarget}
        title="Mark Reason Inactive"
        itemName={inactivateTarget?.reason}
        subMessage="This reason will be hidden from the active dropdowns across the sales pipeline. You can re-activate it later from the edit screen."
        actionVerb="Mark inactive"
        confirmLabel="Mark Inactive"
        confirmingLabel="Marking…"
        confirmIcon="ri-archive-line"
        loading={inactivating}
        onClose={() => { if (!inactivating) setInactivateTarget(null); }}
        onConfirm={confirmInactivate}
      />
    </div>
  );
}

/* ─── Reason cell — caps the visible text at 30 chars and wraps a
 *      Tooltip so the full reason is available on hover. Short
 *      reasons render as plain text without the tooltip overhead. */
const REASON_MAX_CHARS = 60;
function ReasonCell({ text }: { text: string }) {
  const raw = text ?? '';
  if (raw.length <= REASON_MAX_CHARS) return <>{raw}</>;
  return (
    <Tooltip label={raw} maxWidth={420} themed>
      <span className="lam-reason-trunc">{raw.slice(0, REASON_MAX_CHARS).trimEnd()}…</span>
    </Tooltip>
  );
}
