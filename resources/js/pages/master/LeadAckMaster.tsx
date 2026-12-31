import { useEffect, useMemo, useState, type ReactNode } from 'react';
import api, { activeBranchParam } from '../../api';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import { Shimmer } from '../../components/ui/Shimmer';
import {
  MasterHeader, MasterHeaderButton, MasterIcon, MasterListEmpty, MasterListEmptyAction, MasterPage, MasterPanel, MasterScrollArea, MasterSearch, MasterTable,
  MasterTabs, MasterToolbar, MkAction, MkActions, MkClip, MkPill, MkSr, MkSwitch, TableFooter, type MasterColumn,
} from '../../components/master-kit';
import MasterBackButton from '../../components/ui/MasterBackButton';
import LeadAckReasonModal, { LEAD_ACK_TYPE_LABELS, type LeadAckReason as Reason, type OppType, type ReasonGroups } from '../sales/core-masters/lead-ack/LeadAckReasonModal';

const LAM_TTL_MS = 60 * 1000;
let lamCache: { ctx: string; ts: number; data: ReasonGroups } | null = null;
let lamInflight: { ctx: string; p: Promise<ReasonGroups> } | null = null;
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

function loadLeadAckReasons(ctx: string): Promise<ReasonGroups> {
  if (lamInflight && lamInflight.ctx === ctx) return lamInflight.p;
  const epoch = lamEpoch;
  const p: Promise<ReasonGroups> = api.get('/sales/lead-ack-reasons').then(res => {
    const data: ReasonGroups = {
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
const tabIcon = (body: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>
);
const TAB_ICONS: Record<OppType, ReactNode> = {
  qualified: tabIcon(<><circle cx="12" cy="12" r="9" /><polyline points="8.5 12.5 11 15 15.5 9.5" /></>),
  disqualified: tabIcon(<><circle cx="12" cy="12" r="9" /><line x1="6" y1="18" x2="18" y2="6" /></>),
  clarity_pending: tabIcon(<><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15.5 14" /></>),
};
const COLUMN_HEADERS: Record<OppType, string> = {
  qualified: 'Reason For Qualified Opportunity',
  disqualified: 'Reason For Disqualified Opportunity',
  clarity_pending: 'Reason For Clarity Pending Opportunity',
};

const REASON_MAX_CHARS = 60;

export default function LeadAckMaster() {
  const toast = useToast();
  const { user } = useAuth();
  const isSuperAdmin = user?.user_type === 'super_admin';
  const perm = user?.permissions?.['sales.lead_ack_master'];
  const canView   = isSuperAdmin || !!perm?.can_view;
  const canAdd    = isSuperAdmin || !!perm?.can_add;
  const canEdit   = isSuperAdmin || !!perm?.can_edit;
  const canToggle = canEdit || isSuperAdmin || !!perm?.can_delete;

  const [data, setData] = useState<ReasonGroups>({ qualified: [], disqualified: [], clarity_pending: [] });
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<OppType>('qualified');
  const [q, setQ] = useState('');
  const [rpp, setRpp] = useState(10);
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<Reason | null>(null);
  const [togglingIds, setTogglingIds] = useState<Set<number>>(new Set());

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

  const switchTab = (next: OppType) => {
    if (next === tab) return;
    setTab(next); setPage(1); setQ('');
  };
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

  const toggleStatus = async (row: Reason) => {
    if (!canToggle || togglingIds.has(row.id)) return;
    const next = row.status === 'active' ? 'inactive' : 'active';
    setTogglingIds(prev => new Set(prev).add(row.id));
    try {
      const res = await api.put(`/sales/lead-ack-reasons/${row.id}`, { status: next }, { params: activeBranchParam() });
      setData(prev => ({
        ...prev,
        [row.opportunity_type]: prev[row.opportunity_type].map(r => r.id === row.id ? res.data : r),
      }));
      toast.success(next === 'active' ? 'Activated' : 'Deactivated', row.reason);
    } catch (err: any) {
      toast.error('Update failed', err?.response?.data?.message || 'Could not change the status');
    } finally {
      setTogglingIds(prev => { const n = new Set(prev); n.delete(row.id); return n; });
    }
  };

  if (!canView) {
    return (
      <MasterPage>
        <MasterHeader icon={<i className="ri-checkbox-circle-line" />} title="Lead Acknowledgement" subtitle="Manage qualification reasons for the sales pipeline" actions={<MasterBackButton />} />
        <MasterPanel>
          <MasterListEmpty icon={MasterIcon.lock(22, 2)} title="Access Denied">You don't have permission to view Lead Acknowledgement. Please contact your administrator if you need access.</MasterListEmpty>
        </MasterPanel>
      </MasterPage>
    );
  }

  const columns: MasterColumn<Reason>[] = [
    { key: 'sr', label: 'Sr. No', width: 64, render: (_r, i) => <MkSr n={startIdx + i + 1} /> },
    { key: 'reason', label: COLUMN_HEADERS[tab], width: 320, grow: true, align: 'left', render: r => <MkClip text={r.reason} max={REASON_MAX_CHARS} /> },
    { key: 'status', label: 'Status', width: 180, render: r => <MkPill dot tone={r.status === 'active' ? 'green' : 'crimson'}>{r.status === 'active' ? 'Active' : 'Inactive'}</MkPill> },
    {
      key: 'actions', label: 'Actions', width: 200,
      render: r => {
        const on = r.status === 'active';
        const tip = !canToggle ? (on ? 'Active' : 'Inactive') : on ? 'Active — click to deactivate' : 'Inactive — click to activate';
        return (
          <MkActions>
            {canEdit && <MkAction icon={MasterIcon.edit()} label="Edit" onClick={() => openEdit(r)} />}
            <MkSwitch on={on} label={tip} disabled={!canToggle} busy={togglingIds.has(r.id)} onClick={() => toggleStatus(r)} />
          </MkActions>
        );
      },
    },
  ];
  const skeleton: MasterColumn<number>[] = columns.map(c => ({ ...c, render: () => <Shimmer width={c.key === 'sr' ? 26 : '70%'} height={c.key === 'sr' ? 26 : 12} /> }));
  return (
    <MasterPage>
      <MasterHeader
        icon={<i className="ri-checkbox-circle-line" />}
        title="Lead Acknowledgement"
        subtitle="Manage qualification reasons for the sales pipeline"
        actions={<>
          <MasterBackButton />
          {canAdd && <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.6)}Add New Reason</MasterHeaderButton>}
        </>}
      />
      <MasterPanel>
        <MasterToolbar
          tabs={<MasterTabs<OppType> ariaLabel="Opportunity type" value={tab} onChange={switchTab}
            tabs={TAB_KEYS.map(t => ({ key: t, label: TAB_LABELS[t], icon: TAB_ICONS[t], count: data[t].length }))} />}
        >
          <MasterSearch name="lead-ack-list-search" value={q} onSearch={v => { setQ(v); setPage(1); }} placeholder="Search reasons..." />
        </MasterToolbar>
        <MasterScrollArea>
          {loading ? (
            <div aria-busy="true" aria-label="Loading">
              <MasterTable columns={skeleton} rows={Array.from({ length: 8 }, (_, i) => i)} rowKey={n => n} empty="" />
            </div>
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={<i className="ri-checkbox-circle-line" />} title={q ? 'No reasons match your search' : 'No reasons yet'}>
              {q ? 'Try a different search or tab.' : canAdd ? <><MasterListEmptyAction onClick={openAdd}>Add New Reason</MasterListEmptyAction> to create the first one.</> : null}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={rows} rowKey={r => r.id} rowClassName={r => (r.status === 'inactive' ? 'is-off' : undefined)} empty="" />
          )}
        </MasterScrollArea>
        <TableFooter unit={total === 1 ? 'reason' : 'reasons'} total={total} page={safePage} pageSize={rpp} onPage={setPage}
          onPageSize={n => { setRpp(n); setPage(1); }} pageSizeOptions={[10, 25, 50]} loading={loading} />
      </MasterPanel>
      {modalOpen && (
        <LeadAckReasonModal reasons={data} editing={editingRow} onSaved={onReasonSaved}
          onClose={() => { setModalOpen(false); setEditingRow(null); }} />
      )}
    </MasterPage>
  );
}
