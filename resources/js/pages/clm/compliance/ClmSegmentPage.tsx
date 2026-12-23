import { useClmPermissions } from '../shared/useClmPermissions';
import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import TableFooter from "../../../components/ui/TableFooter";
import {
  MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch, MasterHeaderButton, MasterIcon, MkSwitch, MkSpin,
  MkSr, MkCode, MkEntity, MkLine, MkActions, MkAction, MkPill,
  MasterPage, MasterHeader, MasterPanel, MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction,
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterPopupHeader, MasterPopupFooter,
  MasterFormOverlay, MasterFormBox, MasterFormBody,
  MasterFormGrid, MasterField, MasterInput, MasterPicker, MasterFieldNote,
  type MasterColumn,
  type MasterPickOption,
} from '../../../components/master-kit';
import { lazyPage } from '../../../utils/lazyPage';
import { saveBlobResponse } from '../../../utils/downloadFile';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import api from '../../../api';
import { useSearchParams } from 'react-router-dom';
import '../../../../css/master.css';
import '../../p2p/p2p-common.css';
import '../../inventory-management/warehouse/warehouse-master.css';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { clmBlobProblem, usePagedList } from '../shared/clmShared';
import { ICO } from '../shared/ClmPageShell';
import { ClmKitFormStyles, ClmAutoCode, ClmCharCount, ClmSwitchBox, ClmTableSkeleton } from '../shared/clmKitForm';
import ClmFilterPopup, { type ClmFilterGroup, type ClmFilterValue } from '../shared/ClmFilterPopup';
import Tooltip from '../../../components/ui/Tooltip';
import { bustCustomerMasterBundle } from '../../sales/core-masters/customer/customerBundleCache';
import { bustProductMasterBundle } from '../../p2p/p2p-master-management/product-management/productBundleCache';
import { bustVendorMasterBundle } from '../../p2p/p2p-master-management/supplier-management/vendorBundleCache';

const loadRuleForm = () => import('./ClmDcpPage');
type RuleFormMod = Awaited<ReturnType<typeof loadRuleForm>>;
type RuleFormOpen = { Form: RuleFormMod['SegmentRuleQuickAdd']; authorities: Parameters<RuleFormMod['SegmentRuleQuickAdd']>[0]['authorities']; code: string };

const loadImport = () => import('./ImportBulkSegments');
const ImportBulkSegments = lazyPage(loadImport);
const warmImport = () => { void loadImport().catch(() => {}); };

const fxIco = (children: React.ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const FX_SHIELD = fxIco(<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />);
const FX_USER = fxIco(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>);
const SEG_FILTER_GROUPS: ClmFilterGroup[] = [
  { key: 'rule', title: 'Regulation & Party Rule', icon: FX_SHIELD, fields: [
    { key: 'regulatory_status', label: 'Regulatory Status', placeholder: 'Select regulatory status' },
    { key: 'buyer_consignee', label: 'Customer ≠ Consignee', placeholder: 'Select customer ≠ consignee' },
  ] },
  { key: 'own', title: 'Status & Ownership', icon: FX_USER, fields: [
    { key: 'status', label: 'Segment Status', placeholder: 'Select segment status' },
    { key: 'created_by', label: 'Created By', placeholder: 'Select created by', single: true, search: true },
  ] },
];
const SEG_QUICK_ICONS: Record<string, React.ReactNode> = {
  'regulatory_status:highly': FX_SHIELD,
  'regulatory_status:less': fxIco(<polyline points="20 6 9 17 4 12" />),
  'buyer_consignee:allowed': fxIco(<><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></>),
  'status:inactive': fxIco(<><path d="M18.36 6.64a9 9 0 1 1-12.73 0" /><line x1="12" y1="2" x2="12" y2="12" /></>),
};
const segFilterParams = (f: ClmFilterValue): Record<string, string | number> => ({
  ...(f.buyer_consignee ? { buyer_consignee: f.buyer_consignee === 'allowed' ? 'allowed' : 'not_allowed' } : {}),
  ...(f.status ? { status: f.status } : {}),
  ...(f.created_by ? { created_by: Number(f.created_by) } : {}),
});

const SEG_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /></svg>;

const TAB_ICONS = {
  all: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg>,
  highly: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>,
  less: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></svg>,
};

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtIdDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}-${MON[d.getMonth()]}-${d.getFullYear()}`;
};

function bustSegmentConsumerBundles(): void {
  bustCustomerMasterBundle();
  bustProductMasterBundle();
  bustVendorMasterBundle();
}

const clipName = (s?: string | null, n = 40) => (s && s.length > n ? s.slice(0, n) + '…' : (s ?? ''));

export type Reg = 'highly' | 'less';
const SEG_REG_OPTIONS: MasterPickOption[] = [
  { value: 'highly', title: 'High Regulatory', end: <MkPill tone="red" dot>High</MkPill> },
  { value: 'less', title: 'Low Regulatory', end: <MkPill tone="green" dot>Low</MkPill> },
];
export type BC  = 'allowed' | 'not_allowed';
export type SegStatus = 'active' | 'inactive';

export type Segment = {
  id: number; code: string; name: string;
  regulatory_status: Reg; buyer_consignee: BC; status: SegStatus;
  in_use?: boolean; used_in?: string[];
  created_at?: string | null;
  created_by?: number | null;
  creator?: { id: number; name: string } | null;
  created_by_name?: string | null;
};
type Counts = { all: number; highly: number; less: number };

export type SegmentForm = {
  name: string;
  regulatory_status: Reg;
  buyer_consignee: BC;
  status: SegStatus;
};

export type SaveResult = { ok: true } | { ok: false; fieldErrors?: Record<string, string> };

export function nextSegmentCode(rows: { code: string }[]): string {
  let maxN = 0;
  const taken = new Set<string>();
  for (const r of rows) {
    const m = /^SG?-(\d+)$/.exec(r.code ?? '');
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxN) maxN = n;
    }
    if (r.code) taken.add(r.code);
  }
  let n = maxN;
  let code: string;
  do {
    n++;
    code = `SG-${String(n).padStart(3, '0')}`;
  } while (taken.has(code));
  return code;
}

export default function ClmSegmentPage() {
  const toast = useToast();
  const { user: authUser } = useAuth();
  const creatorOf = (r: Segment) => r.creator?.name || r.created_by_name
    || (r.created_by != null && authUser && r.created_by === authUser.id ? authUser.name : '');

  const [tab, setTab]           = useState<'all'|'highly'|'less'>('all');
  const [filters, setFilters]   = useState<ClmFilterValue>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey(k => k + 1);

  const bcFilter = JSON.stringify(filters);
  const hasFilters = Object.keys(filters).length > 0;
  const nFilters = Object.keys(filters).length;
  const regFilter = filters.regulatory_status === 'highly' || filters.regulatory_status === 'less' ? filters.regulatory_status : null;
  const params = {
    ...(regFilter ? { regulatory_status: regFilter } : tab !== 'all' ? { regulatory_status: tab } : {}),
    ...segFilterParams(filters),
  };
  const { rows, total, loading, paramsPending, search, setSearch, page, setPage, rpp, setRpp, meta } =
    usePagedList<Segment, { counts: Counts }>('/clm/segments', reloadKey, params);
  const counts: Counts = meta.counts ?? { all: 0, highly: 0, less: 0 };
  const narrowed = !!search.trim() || hasFilters;

  const countFor = async (draft: ClmFilterValue) => {
    const { regulatory_status: picked, ...rest } = draft;
    const reg = picked || (tab !== 'all' ? tab : '');
    const { data } = await api.get<{ total?: number }>('/clm/segments', {
      params: {
        ...(reg ? { regulatory_status: reg } : {}),
        ...segFilterParams(rest),
        ...(search.trim() ? { search: search.trim() } : {}),
        page: 1, per_page: 1, lite: 1,
      },
    });
    return Number(data?.total ?? 0);
  };
  const applyFilters = (draft: ClmFilterValue) => {
    const reg = draft.regulatory_status;
    if (reg === 'highly' || reg === 'less') setTab(reg);
    setFilters(draft);
    setPage(1);
  };

  const [statusBusy, setStatusBusy] = useState<number | null>(null);
  const [statusNow, setStatusNow] = useState<Record<number, SegStatus>>({});
  useEffect(() => { setStatusNow({}); }, [rows]);
  const statusOf = (r: Segment): SegStatus => statusNow[r.id] ?? (r.status === 'inactive' ? 'inactive' : 'active');
  const toggleStatus = async (r: Segment) => {
    if (statusBusy != null) return;
    const next: SegStatus = statusOf(r) === 'active' ? 'inactive' : 'active';
    setStatusBusy(r.id);
    try {
      await api.put(`/clm/segments/${r.id}`, { status: next });
      setStatusNow(m => ({ ...m, [r.id]: next }));
      bustSegmentConsumerBundles();
      toast.success(`Segment ${r.code} ${next === 'active' ? 'activated' : 'deactivated'}`, clipName(r.name));
      reload();
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${r.code}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setStatusBusy(null);
    }
  };

  const [importOpen, setImportOpen] = useState(false);
  useEffect(() => { const t = window.setTimeout(warmImport, 1200); return () => window.clearTimeout(t); }, []);
  const [exporting, setExporting] = useState(false);
  const perm = useClmPermissions();
  const canAdd = perm.can('clm.segment', 'add');
  const canEdit = perm.can('clm.segment', 'edit');
  const canImport = perm.can('clm.segment', 'import');
  const canExport = perm.can('clm.segment', 'export');
  const exportList = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await api.get<Blob>('/clm/segments/export', { params: { ...params, ...(tab !== 'all' ? { tab } : {}), ...(search.trim() ? { search: search.trim() } : {}), format: 'xlsx' }, responseType: 'blob' });
      const name = saveBlobResponse(res, 'CLM_Segments.xlsx');
      toast.success('Export ready', `${name} has been downloaded.`);
    } catch (e) {
      toast.error('Export failed', await clmBlobProblem(e, 'Could not export the segments. Please try again.'));
    } finally {
      setExporting(false);
    }
  };

  const tabs = useMemo(() => [
    { key: 'all' as const, label: 'All Segments', icon: TAB_ICONS.all, count: counts.all },
    { key: 'highly' as const, label: 'High Regulatory Segments', icon: TAB_ICONS.highly, count: counts.highly },
    { key: 'less' as const, label: 'Low Regulatory Segments', icon: TAB_ICONS.less, count: counts.less },
  ], [counts.all, counts.highly, counts.less]);

  const [booted, setBooted] = useState(false);
  useEffect(() => { if (!loading) setBooted(true); }, [loading]);

  const [switching, setSwitching] = useState(false);
  const switchedOnce = useRef(false);
  useEffect(() => {
    if (!switchedOnce.current) { switchedOnce.current = true; return; }
    setSwitching(true);
    const t = window.setTimeout(() => setSwitching(false), 450);
    return () => window.clearTimeout(t);
  }, [tab, bcFilter]);
  const firstLoad  = (loading && !booted) || paramsPending || switching;
  const isEmpty    = !firstLoad && rows.length === 0;
  const start      = (page - 1) * rpp;

  const [topCodes, setTopCodes] = useState<{ code: string }[]>([]);
  useEffect(() => {
    if (page === 1 && tab === 'all' && !hasFilters && !search.trim() && rows.length) setTopCodes(rows);
  }, [page, tab, bcFilter, search, rows]);

  useEffect(() => {
    if (!loading && rows.length === 0 && total > 0 && page > 1) setPage(Math.ceil(total / rpp));
  }, [loading, rows.length, total, page, rpp, setPage]);

  const [editing, setEditing]     = useState<Segment | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [ruleAsk, setRuleAsk]     = useState<Segment | null>(null);
  const [ruleOpening, setRuleOpening] = useState(false);
  const [ruleForm, setRuleForm]   = useState<RuleFormOpen | null>(null);
  // Start fetching the form's code and authority options as soon as the prompt shows.
  const rulePrep = useRef<Promise<[RuleFormMod, RuleFormOpen['authorities']]> | null>(null);
  const prepRuleForm = () => {
    if (!rulePrep.current) {
      rulePrep.current = loadRuleForm().then(m => Promise.all([m, m.loadRuleAuthorities()]));
      rulePrep.current.catch(() => { rulePrep.current = null; });
    }
    return rulePrep.current;
  };
  useEffect(() => { if (ruleAsk) void prepRuleForm().catch(() => {}); }, [ruleAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  const openRuleForm = async () => {
    if (!ruleAsk || ruleOpening) return;
    setRuleOpening(true);
    try {
      const [m, authorities] = await prepRuleForm();
      setRuleForm({ Form: m.SegmentRuleQuickAdd, authorities, code: ruleAsk.code });
      setRuleAsk(null);
    } catch {
      toast.error('Load failed', 'Could not open the segment rule form. Please try again.');
    } finally {
      setRuleOpening(false);
    }
  };

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('add') !== '1') return;
    setEditing(null); setModalOpen(true);
    const next = new URLSearchParams(searchParams); next.delete('add');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const onSave = async (form: SegmentForm, id?: number): Promise<SaveResult> => {
    try {
      let created: Segment | null = null;
      if (id) { await api.put(`/clm/segments/${id}`, form); toast.success('Updated', `${clipName(form.name)} saved`); }
      else {
        const res = await api.post<{ data?: Partial<Segment> }>('/clm/segments', form);
        const row = res.data?.data;
        if (row?.code) {
          created = {
            id: Number(row.id), code: String(row.code), name: String(row.name ?? form.name),
            regulatory_status: (row.regulatory_status ?? form.regulatory_status) as Reg,
            buyer_consignee: (row.buyer_consignee ?? form.buyer_consignee) as BC,
            status: (row.status ?? form.status) as SegStatus,
          };
        }
        toast.success('Added', `${clipName(form.name)} added`);
      }
      bustSegmentConsumerBundles();
      setModalOpen(false); setEditing(null); reload();
      if (created) setRuleAsk(created);

      return { ok: true };
    } catch (e: any) {
      const status = e?.response?.status as number | undefined;
      const err = e?.response?.data?.errors as Record<string, string[]> | undefined;
      const first = err ? Object.values(err)[0]?.[0] : undefined;
      const message = first ?? e?.response?.data?.message ?? 'Could not save';
      toast.error('Save failed', message);
      if (status === 409 && /already exists/i.test(message)) {
        return { ok: false, fieldErrors: { name: message } };
      }
      if (err?.name?.[0]) {
        return { ok: false, fieldErrors: { name: err.name[0] } };
      }
      if (err?.buyer_consignee?.[0]) return { ok: false, fieldErrors: { bc: err.buyer_consignee[0] } };
      if (err?.regulatory_status?.[0]) return { ok: false, fieldErrors: { reg: err.regulatory_status[0] } };
      return { ok: false };
    }
  };

  const openAdd = () => { setEditing(null); setModalOpen(true); };

  const columns: MasterColumn<Segment>[] = [
    { key: 'sr', label: 'Sr. No', width: 58, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Segment ID', width: 108, align: 'left',
      render: r => <MkCode code={r.code} date={fmtIdDate(r.created_at) || undefined} dateTitle="Segment created on" /> },
    { key: 'name', label: 'Segment', width: 574, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={SEG_ICO} title={r.name} maxChars={100}>
          <MkLine teal icon={MasterIcon.user()}>Created by {creatorOf(r) || '—'}</MkLine>
        </MkEntity>
      ) },
    { key: 'reg', label: 'Regulatory Status', width: 170,
      render: r => r.regulatory_status === 'highly'
        ? <MkPill tone="red" dot>High Regulatory</MkPill>
        : <MkPill tone="green" dot>Low Regulatory</MkPill> },
    { key: 'bc', label: 'Customer ≠ Consignee', width: 180,
      render: r => r.buyer_consignee === 'allowed'
        ? <MkPill tone="cyan" dot>Allowed</MkPill>
        : <MkPill tone="grey" dot>Not Allowed</MkPill> },
    { key: 'act', label: 'Actions', width: 130,
      render: r => (
        <MkActions>
          {canEdit && <MkAction icon={MasterIcon.edit()} label={`Edit ${r.code}`} onClick={() => { setEditing(r); setModalOpen(true); }} />}
          {canEdit && (
            <MkSwitch
              on={statusOf(r) === 'active'}
              busy={statusBusy === r.id}
              disabled={statusBusy != null}
              onClick={() => void toggleStatus(r)}
              label={statusOf(r) === 'active' ? 'Active — click to deactivate' : 'Inactive — click to activate'}
            />
          )}
        </MkActions>
      ) },
  ];

  return (
    <MasterPage className="clm-page seg-kit" busy={exporting}>
      <style>{`
        :is(.seg-kit, .ibp-rtbl) .mk-pill.is-red > i { box-shadow: 0 0 0 3px rgba(239, 68, 68, .18); }
        .seg-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: linear-gradient(140deg,#cbd5e1,#94a3b8); box-shadow: none; }
        [data-bs-theme="dark"] .seg-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: rgba(34, 211, 238, .12); box-shadow: inset 0 0 0 1px rgba(34, 211, 238, .28); }
      `}</style>

      <MasterHeader
        icon={ICO.hSeg}
        title="Segment Master"
        subtitle="Define segment-wise contract structures used across CLM agreements."
        actions={<>
          <MasterBackButton />
          {canImport && <MasterHeaderButton ghost onPointerEnter={warmImport} onFocus={warmImport} onClick={() => setImportOpen(true)}>{MasterIcon.upload(14, 2.4)}Import Bulk Segments</MasterHeaderButton>}
          {canExport && (
  <Tooltip label={total ? 'Download the segments in this list as Excel' : 'No segments to export'}>
              <MasterHeaderButton onClick={() => void exportList()} disabled={exporting || !total} aria-busy={exporting || undefined}>
                {exporting ? <MkSpin /> : MasterIcon.download(14, 2.4)}
                {exporting ? 'Exporting…' : 'Export Segments'}
              </MasterHeaderButton>
            </Tooltip>
          )}
          {canAdd && <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.6)}Add Segment</MasterHeaderButton>}
        </>}
      />

      <MasterPanel>
        <MasterToolbar
          tabs={(
            <MasterTabs<'all' | 'highly' | 'less'>
              ariaLabel="Regulatory status"
              value={tab}
              onChange={(k) => {
                setTab(k);
                if (regFilter && k !== 'all' && k !== regFilter) setFilters(f => ({ ...f, regulatory_status: k }));
                setPage(1);
              }}
              tabs={tabs}
            />
          )}
        >
          <MasterFilterButton count={nFilters} onClick={() => setDrawerOpen(true)} title="Filter segments" />
          <MasterSearch
            name="segment-list-search"
            value={search.trim()}
            onSearch={(v) => { setSearch(v); setPage(1); }}
            placeholder="Search by segment ID, name, regulatory status or created by..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {firstLoad ? (
            <ClmTableSkeleton columns={columns} rows={Math.max(1, Math.min(rpp, rows.length || 8))} />
          ) : isEmpty ? (
            <MasterListEmpty icon={MasterIcon.layers()}
              title={narrowed ? 'No matching segments' : tab === 'highly' ? 'No high regulatory segments yet' : tab === 'less' ? 'No low regulatory segments yet' : 'No segments yet'}>
              {narrowed
                ? <>Try a different search or clear the filters.</>
                : <>Segments added with <MasterListEmptyAction onClick={openAdd}>Add Segment</MasterListEmptyAction> will be listed here.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable
              columns={columns}
              rows={rows}
              rowKey={r => r.id}
              rowClassName={r => (statusOf(r) === 'inactive' ? 'is-off' : undefined)}
              empty=""
            />
          )}
        </MasterScrollArea>
        <TableFooter unit={total === 1 ? 'segment' : 'segments'}
          total={total}
          page={page}
          pageSize={rpp}
          onPage={setPage}
          onPageSize={(n) => { setRpp(n); setPage(1); }}
          pageSizeOptions={[10, 25, 50]}
          loading={firstLoad && rows.length === 0}
        />
      </MasterPanel>

      {modalOpen && (
        <SegmentModal
          existing={editing}
          nextCode={topCodes.length ? nextSegmentCode(topCodes) : ''}
          existingSegments={rows.filter(r => r.id !== editing?.id)}
          onClose={() => { setModalOpen(false); setEditing(null); }}
          onSave={(form) => onSave(form, editing?.id)}
        />
      )}

      {ruleAsk && (
        <SegmentRulePrompt
          segment={ruleAsk}
          busy={ruleOpening}
          onLater={() => setRuleAsk(null)}
          onAdd={() => void openRuleForm()}
        />
      )}

      {ruleForm && (
        <ruleForm.Form
          segmentCode={ruleForm.code}
          authorities={ruleForm.authorities}
          onClose={() => setRuleForm(null)}
          onSaved={reload}
        />
      )}

      {drawerOpen && (
        <ClmFilterPopup
          title="Filter Segments"
          sub="Narrow the Segment Master list by regulation, party rule, status and creator"
          noun="segment"
          nounPlural="segments"
          optionsEndpoint="/clm/segments/filter-options"
          groups={SEG_FILTER_GROUPS}
          quickIcons={SEG_QUICK_ICONS}
          optionLabels={{ 'buyer_consignee:allowed': 'Allowed', 'buyer_consignee:not_allowed': 'Not Allowed' }}
          applied={filters}
          countFor={countFor}
          onApply={applyFilters}
          onClose={() => setDrawerOpen(false)}
        />
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ImportBulkSegments
            onClose={() => setImportOpen(false)}
            onImported={() => { bustSegmentConsumerBundles(); reload(); }}
          />
        </Suspense>
      )}
    </MasterPage>
  );
}

const SRP_ICO = (children: React.ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const SRP_DOC = SRP_ICO(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>);
const SRP_ARROW = SRP_ICO(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>);
const SRP_STEPS = ['Choose document type', 'Pick CLM documents', 'Mark mandatory / optional'];

/** Shown after a new segment is saved: offers to set up its document rule in the Document Control Panel. */
function SegmentRulePrompt({ segment, busy, onLater, onAdd }: { segment: Segment; busy?: boolean; onLater: () => void; onAdd: () => void }) {
  const high = segment.regulatory_status === 'highly';
  const ccAllowed = segment.buyer_consignee === 'allowed';
  return (
    <MasterPopup
      size="narrow"
      width={660}
      formHeader
      className="srp"
      icon={MasterIcon.edit(null)}
      title="Add Segment Rule?"
      sub={<>Segment {segment.code} has been created successfully</>}
      onClose={onLater}
      busy={busy}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Can be added later in Document Control Panel</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onLater}>Later</MasterPopupButton>
        <MasterPopupButton primary autoFocus busy={busy} onClick={onAdd}>{!busy && MasterIcon.plus(13, 2.6)}{busy ? 'Opening…' : 'Add Segment Rule'}</MasterPopupButton>
      </>}
    >
      <style>{`
        .srp-card { position: relative; border: 1px solid var(--mk-line-soft); border-radius: 14px; background: var(--mk-surface);
          padding: 8px 8px 8px 12px; overflow: hidden; box-shadow: 0 6px 20px -14px rgba(var(--mk-teal-rgb), .55); }
        .srp-card::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--mk-grad-accent); }
        .srp-q { display: flex; gap: 12px; align-items: flex-start; }
        .srp-q__ico { flex: 0 0 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; color: #fff;
          background: var(--mk-grad-icon); box-shadow: var(--mk-shadow-icon); }
        .srp-q__ico svg { width: 22px; height: 22px; }
        .srp-q__title { font-size: 15px; font-weight: 600; color: var(--vz-heading-color, var(--vz-body-color)); line-height: 1.35; }
        .srp-q__sub { margin-top: 4px; font-size: 12.5px; color: #64748b; line-height: 1.55; }
        .srp-seg { margin-top: 8px; display: flex; align-items: center; gap: 12px; padding: 8px;
          border: 1px solid var(--mk-line-soft); border-radius: 12px; background: linear-gradient(180deg, #f8feff, #fff); }
        .srp-seg__ico { flex: 0 0 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; color: #fff; background: var(--mk-grad-icon); }
        .srp-seg__ico svg { width: 18px; height: 18px; }
        .srp-seg__txt { flex: 1; min-width: 0; }
        .srp-seg__name { display: flex; align-items: center; gap: 8px; min-width: 0; }
        .srp-seg__name b { font-size: 14px; font-weight: 600; color: var(--vz-heading-color, var(--vz-body-color)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .srp-seg__code { flex: none; font-size: 11.5px; font-weight: 700; color: var(--mk-teal-700); padding: 3px 9px; border-radius: 7px;
          border: 1px solid var(--mk-line); background: #ecfeff; }
        .srp-seg__cc { margin-top: 4px; font-size: 12px; color: #64748b; }
        .srp-seg__cc b { font-weight: 700; color: var(--mk-teal-700); }
        .srp-steps { margin-top: 8px; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 8px;
          border: 1px dashed #8fdcea; border-radius: 12px; background: #f0fdff; }
        .srp-step { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 700; color: var(--mk-teal-700); white-space: nowrap; }
        .srp-step i { font-style: normal; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center;
          font-size: 11px; border: 1px solid #8fdcea; background: #fff; }
        .srp-steps > svg { flex: none; width: 13px; height: 13px; color: var(--mk-teal-400); }
        :is(.seg-kit, .srp) .mk-pill.is-red > i { box-shadow: 0 0 0 3px rgba(239, 68, 68, .18); }
        [data-bs-theme="dark"] .srp-q__sub, [data-bs-theme="dark"] .srp-seg__cc { color: var(--mk-sub); }
        [data-bs-theme="dark"] .srp-seg, [data-bs-theme="dark"] .srp-steps { background: rgba(255, 255, 255, .03); border-color: var(--mk-line); }
        [data-bs-theme="dark"] .srp-seg__code, [data-bs-theme="dark"] .srp-step i { background: transparent; color: var(--mk-label); }
        [data-bs-theme="dark"] .srp-step, [data-bs-theme="dark"] .srp-seg__cc b { color: var(--mk-label); }
        @media (max-width: 600px) { .srp-steps { flex-wrap: wrap; justify-content: flex-start; } .srp-steps > svg { display: none; } }
      `}</style>
      <div className="srp-card">
        <div className="srp-q">
          <span className="srp-q__ico">{SRP_DOC}</span>
          <div>
            <div className="srp-q__title">Do you want to add the segment rule for this segment?</div>
            <div className="srp-q__sub">
              A segment rule decides which Due Diligence, KYC, Trade Licence and Quality &amp; Compliance documents
              contracts in this segment need — and which are mandatory.
            </div>
          </div>
        </div>

        <div className="srp-seg">
          <span className="srp-seg__ico">{MasterIcon.grid(null)}</span>
          <div className="srp-seg__txt">
            <div className="srp-seg__name">
              <b title={segment.name}>{clipName(segment.name, 48)}</b>
              <span className="srp-seg__code">{segment.code}</span>
            </div>
            <div className="srp-seg__cc">Customer ≠ Consignee: <b>{ccAllowed ? 'Allowed' : 'Not Allowed'}</b></div>
          </div>
          {high ? <MkPill tone="red" dot>High Regulatory</MkPill> : <MkPill tone="green" dot>Low Regulatory</MkPill>}
        </div>

        <div className="srp-steps" aria-label="Steps to add a segment rule">
          {SRP_STEPS.map((s, i) => (
            <Fragment key={s}>
              {i > 0 && SRP_ARROW}
              <span className="srp-step"><i>{i + 1}</i>{s}</span>
            </Fragment>
          ))}
        </div>
      </div>
    </MasterPopup>
  );
}

export function SegmentModal(props: {
  existing: Segment | null; nextCode: string; existingSegments?: { name: string; regulatory_status?: string }[];
  onClose: () => void; onSave: (f: SegmentForm) => SaveResult | Promise<SaveResult> | void | Promise<void>;
}) {
  const { existing, nextCode, existingSegments = [], onClose, onSave } = props;
  const isEdit = !!existing;

  const [name, setName]     = useState(existing?.name ?? '');
  const [reg, setReg]       = useState<Reg | ''>(existing?.regulatory_status ?? '');
  const [bc, setBc]         = useState<BC  | ''>(existing?.buyer_consignee   ?? 'not_allowed');
  const status: SegStatus = existing?.status ?? 'active';
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const inUse = isEdit && !!existing?.in_use;

  const handleSave = async () => {
    if (saving) return;
    const trimmed = name.trim();
    const next: Record<string, string> = {};
    if (!trimmed) next.name = 'Name is required';
    else if (trimmed.length > 255) next.name = 'Segment Name must be 255 characters or fewer';
    else if (/[<>]/.test(trimmed)) next.name = 'Segment Name cannot contain HTML characters (< or >)';
    else if (/(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/i.test(trimmed)) {
      next.name = 'Segment Name contains disallowed patterns (possible SQL/JS injection)';
    }
    else if (!/[A-Za-z0-9]/.test(trimmed)) next.name = 'Segment Name must contain meaningful text (letters or numbers, not only symbols)';
    else if (!/^[A-Za-z0-9\s\-.,()&/'%]+$/.test(trimmed)) {
      next.name = "Segment Name may only contain letters, numbers, spaces, and . , - ( ) & / ' %";
    }
    else {
      const lower = trimmed.toLowerCase();
      if (existingSegments.some(s => s.name.trim().toLowerCase() === lower)) {
        next.name = `"${clipName(trimmed)}" already exists. Each segment name can be used once.`;
      }
    }
    if (!reg) next.reg = 'Regulatory status is required';
    else if (inUse && reg !== existing?.regulatory_status) next.reg = "This segment is in use — its regulatory status can't be changed.";
    if (!bc)  next.bc  = 'Customer / Consignee rule is required';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      const result = await Promise.resolve(onSave({
        name: trimmed,
        regulatory_status: reg as Reg,
        buyer_consignee: bc as BC,
        status,
      }));
      if (result && result.ok === false && result.fieldErrors) {
        setErrors(prev => ({ ...prev, ...result.fieldErrors }));
      }
    } finally { setSaving(false); }
  };

  const lockNote = (what: string, why: string) =>
    `${what} is locked because this segment is in use${existing?.used_in?.length ? ` by ${existing.used_in.join(', ')}` : ''} — ${why}.`;
  const ccOn = bc === 'allowed';
  const flipCc = () => { if (inUse) return; setBc(ccOn ? 'not_allowed' : 'allowed'); setErrors(p => ({ ...p, bc: '' })); };
  const title = isEdit ? `Edit Segment · ${existing!.code}` : 'Add Segment';
  return (
    <MasterFormOverlay>
      <MasterFormBox className="seg-form" aria-label={title}>
      <ClmKitFormStyles />
      <style>{'.seg-form { --mk-form-w: 760px; }'}</style>
      <MasterPopupHeader form
        icon={MasterIcon.grid(null)}
        title={title}
        sub={isEdit ? 'Update the segment name, regulatory status or party rule' : 'Create a segment-wise contract structure for CLM agreements'}
        onClose={onClose}
        busy={saving}
      />
      <MasterFormBody inert={saving || undefined}>

      <MasterPopupCard icon={MasterIcon.grid()} title="Segment Details" sub="Code is generated automatically — name the segment">
        <MasterFormGrid cols={2}>
          <MasterField label="Segment Code">
            <ClmAutoCode label="Segment code" value={isEdit ? existing!.code : (nextCode || 'Generated on save')} />
          </MasterField>
          <MasterField label="Segment Name" required fieldKey="name" error={errors.name}
            extra={!inUse ? <ClmCharCount len={name.length} max={255} /> : undefined}>
            <MasterInput
              placeholder="e.g. Tobacco, Rice, Food Grade Ethanol"
              maxLength={255}
              value={name}
              readOnlyLook={inUse}
              autoFocus={!inUse}
              tone={errors.name ? 'error' : undefined}
              onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: '' })); }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void handleSave(); } }}
            />
          </MasterField>
        </MasterFormGrid>
        {inUse && <MasterFieldNote>{lockNote('Segment name', 'renaming would break those records')}</MasterFieldNote>}
      </MasterPopupCard>

      <MasterPopupCard
        icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></svg>}
        title="Regulatory & Party Rules"
        sub="How contracts in this segment are regulated and who can be the consignee"
      >
        <MasterFormGrid cols={2}>
          <MasterField label="Regulatory Status" required fieldKey="reg" error={errors.reg}>
            <MasterPicker
              options={SEG_REG_OPTIONS}
              selected={reg ? [reg] : []}
              onChange={(v) => { if (v[0] === 'highly' || v[0] === 'less') { setReg(v[0]); setErrors(p => ({ ...p, reg: '' })); } }}
              single
              flat
              hideCount
              searchable={false}
              rowIcon={false}
              disabled={inUse}
              placeholder="Select regulatory status"
              groupTitle="Regulatory status"
              noun="regulatory status"
            />
          </MasterField>
          <MasterField label="Customer ≠ Consignee" fieldKey="bc" error={errors.bc}>
            <ClmSwitchBox on={ccOn} disabled={inUse} onLabel="Allowed" offLabel="Not Allowed" ariaLabel="Customer ≠ Consignee" onChange={() => flipCc()} />
          </MasterField>
        </MasterFormGrid>
        {inUse && <MasterFieldNote>{lockNote('Regulatory status and Customer ≠ Consignee', 'changing them would break those records')}</MasterFieldNote>}
      </MasterPopupCard>
      </MasterFormBody>
      <MasterPopupFooter busy={saving} start={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are generated and locked</MasterPopupNote>}>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} onClick={() => void handleSave()}>
          {!saving && MasterIcon.check(14, 2.6)}
          {saving ? (isEdit ? 'Updating…' : 'Saving…') : (isEdit ? 'Update Segment' : 'Save Segment')}
        </MasterPopupButton>
      </MasterPopupFooter>
      </MasterFormBox>
    </MasterFormOverlay>
  );
}
