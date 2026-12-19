import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import TableFooter from "../../../components/ui/TableFooter";
import { ShimmerTable } from '../../../components/ui/Shimmer';
import {
  MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch, MasterHeaderButton, MasterIcon, MkSwitch, MkSpin,
  MkSr, MkCode, MkEntity, MkLine, MkActions, MkAction, MkPill,
  MasterPage, MasterHeader, MasterPanel, MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction,
  MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterPopupHeader, MasterPopupFooter,
  MasterFormOverlay, MasterFormBox, MasterFormBody,
  MasterFormGrid, MasterField, MasterInput, MasterSelectField, MasterFieldNote,
  type MasterColumn,
} from '../../../components/master-kit';
import { lazyPage } from '../../../utils/lazyPage';
import { saveBlobResponse } from '../../../utils/downloadFile';
import { createPortal } from 'react-dom';
import api from '../../../api';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Modal } from 'reactstrap';
import { MasterFormStyles, MasterSavingLock } from '../../master/masterFormKit';
import '../../../../css/master.css';
import '../../p2p/p2p-common.css';
import '../../inventory-management/warehouse/warehouse-master.css';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { usePagedList } from '../shared/clmShared';
import { ICO } from '../shared/ClmPageShell';
import { ClmKitFormStyles, ClmAutoCode, ClmCharCount, ClmSwitchBox } from '../shared/clmKitForm';
import ClmFilterPopup, { type ClmFilterGroup, type ClmFilterValue } from '../shared/ClmFilterPopup';
import Tooltip from '../../../components/ui/Tooltip';
import { MasterSelect } from '../../../components/ui/MasterSelect';
import { bustCustomerMasterBundle } from '../../sales/core-masters/customer/customerBundleCache';
import { bustProductMasterBundle } from '../../p2p/p2p-master-management/product-management/productBundleCache';
import { bustVendorMasterBundle } from '../../p2p/p2p-master-management/supplier-management/vendorBundleCache';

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
  ...(f.buyer_consignee ? { buyer_consignee: f.buyer_consignee === 'allowed' ? 'allowed' : 'not' } : {}),
  ...(f.status ? { status: f.status } : {}),
  ...(f.created_by ? { created_by: Number(f.created_by) } : {}),
});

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

const fmtDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB');
};

function bustSegmentConsumerBundles(): void {
  bustCustomerMasterBundle();
  bustProductMasterBundle();
  bustVendorMasterBundle();
}

const clipName = (s?: string | null, n = 40) => (s && s.length > n ? s.slice(0, n) + '…' : (s ?? ''));

export type Reg = 'highly' | 'less';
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
  const confirm  = useConfirm();
  const navigate = useNavigate();

  const [tab, setTab]           = useState<'all'|'highly'|'less'>('all');
  const [filters, setFilters]   = useState<ClmFilterValue>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey(k => k + 1);

  const bcFilter = JSON.stringify(filters);
  const hasFilters = Object.keys(filters).length > 0;
  const nFilters = Object.keys(filters).length;
  const params = {
    ...(tab !== 'all' ? { regulatory_status: tab } : {}),
    ...segFilterParams(filters),
  };
  const { rows, total, loading, paramsPending, search, setSearch, page, setPage, rpp, setRpp, meta } =
    usePagedList<Segment, { counts: Counts }>('/clm/segments', reloadKey, params);
  const counts: Counts = meta.counts ?? { all: 0, highly: 0, less: 0 };
  const narrowed = !!search.trim() || hasFilters;

  const countFor = async (draft: ClmFilterValue) => {
    const { regulatory_status: reg, ...rest } = draft;
    const { data } = await api.get<{ total?: number }>('/clm/segments', {
      params: {
        ...(reg ? { regulatory_status: reg } : tab !== 'all' ? { regulatory_status: tab } : {}),
        ...segFilterParams(rest),
        ...(search.trim() ? { search: search.trim() } : {}),
        page: 1, per_page: 1, lite: 1,
      },
    });
    return Number(data?.total ?? 0);
  };
  const applyFilters = (draft: ClmFilterValue) => {
    const { regulatory_status: reg, ...rest } = draft;
    if (reg === 'highly' || reg === 'less') setTab(reg);
    setFilters(rest);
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
  const exportList = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await api.get<Blob>('/clm/segments/export', { params: { ...params, ...(search.trim() ? { search: search.trim() } : {}), format: 'xlsx' }, responseType: 'blob' });
      const name = saveBlobResponse(res, 'CLM_Segments.xlsx');
      toast.success('Export ready', `${name} has been downloaded.`);
    } catch {
      toast.error('Export failed', 'Could not export the segments. Please try again.');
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

  const topCodesRef = useRef<{ code: string }[]>([]);
  useEffect(() => {
    if (page === 1 && tab === 'all' && !hasFilters && !search.trim() && rows.length) topCodesRef.current = rows;
  }, [page, tab, bcFilter, search, rows]);

  useEffect(() => {
    if (!loading && rows.length === 0 && total > 0 && page > 1) setPage(Math.ceil(total / rpp));
  }, [loading, rows.length, total, page, rpp, setPage]);

  const [editing, setEditing]     = useState<Segment | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('add') !== '1') return;
    setEditing(null); setModalOpen(true);
    const next = new URLSearchParams(searchParams); next.delete('add');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const onSave = async (form: SegmentForm, id?: number): Promise<SaveResult> => {
    try {
      let created: { id: number; name: string; code?: string } | null = null;
      if (id) { await api.put(`/clm/segments/${id}`, form); toast.success('Updated', `${clipName(form.name)} saved`); }
      else {
        const res = await api.post('/clm/segments', form);
        const row = res.data?.data;
        if (row?.id) created = { id: Number(row.id), name: String(row.name ?? form.name), code: row.code ? String(row.code) : undefined };
        toast.success('Added', `${clipName(form.name)} added`);
      }
      bustSegmentConsumerBundles();
      setModalOpen(false); setEditing(null); reload();

      if (created) {
        const go = await confirm({
          tone: 'teal',
          icon: 'file-list-3-line',
          title: 'Add a document rule?',
          message: (
            <>
              <b>{clipName(created.name)}</b> is saved. Set up its document rule now —
              the KYC, Due Diligence, Trade Licenses and Quality &amp; Compliance
              documents this segment requires?
            </>
          ),
          confirmLabel: 'Yes, add rule',
          cancelLabel: 'Not now',
        });
        if (go) {
          navigate('/clm/document-panel', { state: { openRuleForSegment: created } });
        }
      }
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
      return { ok: false };
    }
  };

  const openAdd = () => { setEditing(null); setModalOpen(true); };

  const columns: MasterColumn<Segment>[] = [
    { key: 'sr', label: 'Sr. No', width: 70, align: 'left', render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Segment ID', width: 130, align: 'left',
      render: r => <MkCode code={r.code} date={fmtIdDate(r.created_at) || undefined} dateTitle="Segment created on" /> },
    { key: 'name', label: 'Segment Name', width: 540, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={MasterIcon.box()} title={r.name} maxChars={84}>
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
          <MkAction icon={MasterIcon.edit()} label={`Edit ${r.code}`} onClick={() => { setEditing(r); setModalOpen(true); }} />
          <MkSwitch
            on={statusOf(r) === 'active'}
            busy={statusBusy === r.id}
            disabled={statusBusy != null}
            onClick={() => void toggleStatus(r)}
            label={statusOf(r) === 'active' ? 'Active — click to deactivate' : 'Inactive — click to activate'}
          />
        </MkActions>
      ) },
  ];

  return (
    <MasterPage className="seg-kit" busy={exporting}>
      <style>{`
        .seg-kit .mk-tbl td.is-left .mk-code { align-items: flex-start; }
        .seg-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: linear-gradient(140deg,#cbd5e1,#94a3b8); box-shadow: none; }
      `}</style>

      <MasterHeader
        icon={ICO.hSeg}
        title="Segment Master"
        subtitle="Define segment-wise contract structures used across CLM agreements."
        actions={<>
          <MasterHeaderButton ghost onPointerEnter={warmImport} onFocus={warmImport} onClick={() => setImportOpen(true)}>{MasterIcon.upload(14, 2.4)}Import Bulk Segments</MasterHeaderButton>
          <Tooltip label={total ? 'Download the segments in this list as Excel' : 'No segments to export'}>
            <MasterHeaderButton onClick={() => void exportList()} disabled={exporting || !total} aria-busy={exporting || undefined}>
              {exporting ? <MkSpin /> : MasterIcon.download(14, 2.4)}
              {exporting ? 'Exporting…' : 'Export Segments'}
            </MasterHeaderButton>
          </Tooltip>
          <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.6)}Add Segment</MasterHeaderButton>
        </>}
      />

      <MasterPanel>
        <MasterToolbar
          tabs={(
            <MasterTabs<'all' | 'highly' | 'less'>
              ariaLabel="Regulatory status"
              value={tab}
              onChange={(k) => { setTab(k); setPage(1); }}
              tabs={tabs}
            />
          )}
        >
          <MasterFilterButton count={nFilters} onClick={() => setDrawerOpen(true)} title="Filter segments" />
          <MasterSearch
            name="segment-list-search"
            value={search.trim()}
            onSearch={(v) => { setSearch(v); setPage(1); }}
            placeholder="Search by segment ID or name..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {firstLoad ? (
            <ShimmerTable rows={Math.max(1, Math.min(rpp, rows.length || 8))} cols={columns.length} />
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
          kit
          existing={editing}
          nextCode={nextSegmentCode(topCodesRef.current)}
          existingSegments={rows.filter(r => r.id !== editing?.id)}
          onClose={() => { setModalOpen(false); setEditing(null); }}
          onSave={(form) => onSave(form, editing?.id)}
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

export function SegmentModal(props: {
  existing: Segment | null; nextCode: string; existingSegments?: { name: string; regulatory_status?: string }[];
  onClose: () => void; onSave: (f: SegmentForm) => SaveResult | Promise<SaveResult> | void | Promise<void>;
  masterLook?: boolean;
  kit?: boolean;
}) {
  const { existing, nextCode, existingSegments = [], onClose, onSave, masterLook, kit } = props;
  const isEdit = !!existing;

  const [name, setName]     = useState(existing?.name ?? '');
  const [reg, setReg]       = useState<Reg | ''>(existing?.regulatory_status ?? '');
  const [bc, setBc]         = useState<BC  | ''>(existing?.buyer_consignee   ?? (kit ? 'not_allowed' : ''));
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
      if (reg && existingSegments.some(s => s.name.trim().toLowerCase() === lower && s.regulatory_status === reg)) {
        next.name = `"${clipName(trimmed)}" already exists as ${kit ? (reg === 'highly' ? 'High Regulatory' : 'Low Regulatory') : (reg === 'highly' ? 'Highly Regulated' : 'Less Regulated')}. Pick a different name or regulatory status.`;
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

  if (kit) {
    const lockNote = (what: string, why: string) =>
      `${what} is locked because this segment is in use${existing?.used_in?.length ? ` by ${existing.used_in.join(', ')}` : ''} — ${why}.`;
    const ccOn = bc === 'allowed';
    const flipCc = () => { setBc(ccOn ? 'not_allowed' : 'allowed'); setErrors(p => ({ ...p, bc: '' })); };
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
              <ClmAutoCode label="Segment code" value={isEdit ? existing!.code : nextCode} />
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
              <MasterSelectField
                value={reg}
                invalid={!!errors.reg}
                disabled={inUse}
                placeholder="Select regulatory status"
                options={[{ value: 'highly', label: 'High Regulatory' }, { value: 'less', label: 'Low Regulatory' }]}
                searchable={false}
                menuClassName="clm-tick-menu"
                onChange={(v) => { setReg(v as Reg); setErrors(p => ({ ...p, reg: '' })); }}
              />
            </MasterField>
            <MasterField label="Customer ≠ Consignee" fieldKey="bc" error={errors.bc}>
              <ClmSwitchBox on={ccOn} onLabel="Allowed" offLabel="Not Allowed" ariaLabel="Customer ≠ Consignee" onChange={() => flipCc()} />
            </MasterField>
          </MasterFormGrid>
          {inUse && <MasterFieldNote>{lockNote('Regulatory status', 're-classifying would break those records')}</MasterFieldNote>}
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

  if (masterLook) {
    const lockHint = (what: string) => `${what} is locked because this segment is in use${existing?.used_in?.length ? ` by ${existing.used_in.join(', ')}` : ''}`;
    return (
      <>
        <MasterFormStyles />
        <Modal
          isOpen
          toggle={() => {}}
          centered
          modalClassName="master-modal mp-tealf seg-mf"
          contentClassName="whm-addmdl mp-tealf-content"
          backdropClassName="mp-tealf-backdrop"
          backdrop="static"
          keyboard={false}
          zIndex={1200}
        >
          <div className="spi-mdl-head">
            <div className="spi-mdl-head-left">
              <div className="spi-mdl-head-ico"><i className={isEdit ? 'ri-edit-2-line' : 'ri-apps-2-line'} style={{ fontSize: 20 }} /></div>
              <div className="min-w-0">
                <div className="spi-mdl-title">{isEdit ? 'Edit Segment' : 'Add Segment'}</div>
                <div className="spi-mdl-sub">{isEdit ? 'Update the details of this segment' : 'Fill in the details to register a new segment'}</div>
              </div>
            </div>
            <button type="button" className="spi-mdl-x" onClick={onClose} disabled={saving} aria-label="Close">
              <i className="ri-close-line" style={{ fontSize: 18 }} />
            </button>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); void handleSave(); }} noValidate>
            <div className="modal-body mp-tealf-body">
              <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
                <div className="whm-card">
                  <div className="row g-2">
                    <div className="col-md-12 master-field-row">
                      <label className="d-flex align-items-center gap-2">
                        <span>Segment Code</span>
                        {!isEdit && <span className="badge rounded-pill text-uppercase fw-semibold seg-mf-auto"><i className="ri-magic-line" style={{ fontSize: 10, marginRight: 3 }} />Auto</span>}
                      </label>
                      <div className="master-field">
                        <i className="ri-qr-code-line master-field-icon" />
                        <input className="form-control master-field-auto" value={isEdit ? existing!.code : nextCode} readOnly tabIndex={-1} />
                      </div>
                    </div>
                    <div className="col-md-12 master-field-row">
                      <label className="d-flex align-items-center gap-2">
                        <span>Segment Name<span className="req-star">*</span></span>
                        {!inUse && <span className={`seg-mf-count${name.length >= 255 ? ' is-full' : ''}`}>{name.length}/255</span>}
                      </label>
                      <div className="master-field">
                        <i className="ri-apps-2-line master-field-icon" />
                        <input className={`form-control${errors.name ? ' is-invalid' : ''}`} placeholder="e.g. Tobacco, Rice, Food Grade Ethanol" maxLength={255}
                          value={name} onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: '' })); }}
                          readOnly={inUse} tabIndex={inUse ? -1 : undefined} autoFocus={!inUse} />
                      </div>
                      {inUse && <div className="seg-mf-hint">{lockHint('Segment name')} — renaming would break those records.</div>}
                      {errors.name && <div className="invalid-feedback" style={{ display: 'block', fontSize: 11.5, marginTop: 4 }}>{errors.name}</div>}
                    </div>
                    <div className="col-md-12 master-field-row">
                      <label className="d-flex align-items-center gap-2"><span>Regulatory Status<span className="req-star">*</span></span></label>
                      <div className="master-field sel">
                        <i className="ri-shield-check-line master-field-icon" />
                        <MasterSelect
                          value={reg}
                          invalid={!!errors.reg}
                          disabled={inUse}
                          placeholder="Select..."
                          options={[{ value: 'highly', label: 'Highly Regulated' }, { value: 'less', label: 'Less Regulated' }]}
                          onChange={(v) => { setReg(v as Reg); setErrors(p => ({ ...p, reg: '' })); }}
                        />
                      </div>
                      {inUse && <div className="seg-mf-hint">{lockHint('Regulatory status')} — re-classifying would break those records.</div>}
                      {errors.reg && <div className="invalid-feedback" style={{ display: 'block', fontSize: 11.5, marginTop: 4 }}>{errors.reg}</div>}
                    </div>
                    <div className="col-md-12 master-field-row">
                      <label className="d-flex align-items-center gap-2"><span>Customer ≠ Consignee<span className="req-star">*</span></span></label>
                      <div className="master-field sel">
                        <i className="ri-user-shared-line master-field-icon" />
                        <MasterSelect
                          value={bc}
                          invalid={!!errors.bc}
                          placeholder="Select..."
                          options={[{ value: 'allowed', label: 'Allowed' }, { value: 'not_allowed', label: 'Not Allowed' }]}
                          onChange={(v) => { setBc(v as BC); setErrors(p => ({ ...p, bc: '' })); }}
                        />
                      </div>
                      {errors.bc && <div className="invalid-feedback" style={{ display: 'block', fontSize: 11.5, marginTop: 4 }}>{errors.bc}</div>}
                    </div>
                  </div>
                </div>
              </fieldset>
            </div>
            <div className="spi-mdl-foot">
              <span className="whm-footnote"><i className="ri-information-line" style={{ fontSize: 15, color: '#0891b2' }} /> Fields marked * are required</span>
              <div className="spi-mdl-foot-btns">
                <button type="button" className="spi-mdl-cancel" disabled={saving} onClick={onClose}>Cancel</button>
                <button type="submit" className="spi-mdl-confirm" disabled={saving} aria-busy={saving || undefined}>
                  {saving ? <span className="spi-mdl-spin" aria-hidden /> : <i className="ri-check-line" style={{ fontSize: 16 }} />}
                  {saving ? (isEdit ? 'Updating...' : 'Saving...') : (isEdit ? 'Update Segment' : 'Save Segment')}
                </button>
              </div>
            </div>
          </form>
          {saving && <MasterSavingLock label={isEdit ? 'Updating segment…' : 'Saving segment…'} />}
        </Modal>
      </>
    );
  }

  return createPortal((
    <div className="clm-modal-bd">
      <div className="clm-modal">
        {saving && <div className="clm-saving-veil" aria-hidden />}
        <div className="clm-modal-head">
          <div className="clm-modal-head-left">
            <div className="clm-modal-head-ico">{isEdit ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            )}</div>
            <div>
              <div className="clm-modal-head-title">{isEdit ? 'Edit Segment' : 'Add New Segment'}</div>
              <div className="clm-modal-head-sub">{isEdit ? 'Update the segment details below.' : 'Define a business or trade segment with regulatory classification and customer-consignee rules.'}</div>
            </div>
          </div>
          <button className="clm-modal-close" onClick={onClose} disabled={saving}>×</button>
        </div>

        <div className="clm-modal-body">
          <div className="clm-autocode">
            <div className="clm-autocode-ico"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg></div>
            <div className="clm-autocode-text">
              <div className="clm-autocode-label">{isEdit ? 'Segment Code' : 'Auto Generated Code'}</div>
              <div className="clm-autocode-val">{isEdit ? existing!.code : nextCode}</div>
            </div>
          </div>

          <div className="clm-modal-divider" />

          <div className="clm-field">
            <label className="clm-field-label">Segment Name <span className="clm-req">*</span>
              {!inUse && <span className={`clm-count ${name.length >= 255 ? 'is-full' : ''}`}>{name.length}/255</span>}
            </label>
            <input className={`clm-input ${errors.name ? 'clm-input-err' : ''}`} placeholder="e.g. Tobacco, Rice, Food Grade Ethanol" maxLength={255} value={name} onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: '' })); }} readOnly={inUse} tabIndex={inUse ? -1 : undefined} style={inUse ? { background: 'var(--vz-secondary-bg)', color: 'var(--vz-secondary-color)', cursor: 'not-allowed' } : undefined} autoFocus={!inUse} />
            {inUse && <div style={{ fontSize: 11.5, color: 'var(--vz-secondary-color)', marginTop: 4 }}>Segment name is locked because this segment is in use{(existing?.used_in?.length) ? ` by ${existing.used_in.join(', ')}` : ''} — renaming would break those records.</div>}
            {errors.name && (
              /already exists/i.test(errors.name) ? (
                <div role="alert" className="clm-dup-alert" style={{
                  marginTop: 6,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '8px 10px',
                  borderRadius: 8,
                  fontSize: 12,
                  lineHeight: 1.4,
                  minWidth: 0,
                }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 1 }}>
                    <circle cx="12" cy="12" r="10"/>
                    <line x1="12" y1="8" x2="12" y2="12"/>
                    <line x1="12" y1="16" x2="12.01" y2="16"/>
                  </svg>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word' }}><strong>Duplicate segment.</strong> {errors.name}</span>
                </div>
              ) : (
                <div className="clm-err">{errors.name}</div>
              )
            )}
          </div>

          <div className="clm-field">
            <label className="clm-field-label">Regulatory Status <span className="clm-req">*</span></label>
            <MasterSelect
              value={reg}
              invalid={!!errors.reg}
              disabled={inUse}
              placeholder="— Select —"
              options={[
                { value: 'highly', label: 'Highly Regulated' },
                { value: 'less',   label: 'Less Regulated' },
              ]}
              onChange={(v) => { setReg(v as Reg); setErrors(p => ({ ...p, reg: '' })); }}
            />
            {inUse && <div className="clm-field-hint">Regulatory status is locked because this segment is in use{(existing?.used_in?.length) ? ` by ${existing.used_in.join(', ')}` : ''} — re-classifying would break those records.</div>}
            {errors.reg && <div className="clm-err">{errors.reg}</div>}
          </div>

          <div className="clm-field">
            <label className="clm-field-label">Customer ≠ Consignee <span className="clm-req">*</span></label>
            <MasterSelect
              value={bc}
              invalid={!!errors.bc}
              placeholder="— Select —"
              options={[
                { value: 'allowed',     label: 'Allowed' },
                { value: 'not_allowed', label: 'Not Allowed' },
              ]}
              onChange={(v) => { setBc(v as BC); setErrors(p => ({ ...p, bc: '' })); }}
            />
            {errors.bc && <div className="clm-err">{errors.bc}</div>}
          </div>

        </div>

        <div className="clm-modal-foot">
          <button className="clm-btn-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="clm-btn-save" onClick={() => void handleSave()} disabled={saving}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            {saving ? 'Saving…' : (isEdit ? 'Update Segment' : 'Save Segment')}
          </button>
        </div>
      </div>
    </div>
  ), document.body);
}
