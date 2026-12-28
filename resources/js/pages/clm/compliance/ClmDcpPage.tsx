import { useClmPermissions } from '../shared/useClmPermissions';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import TableFooter from "../../../components/ui/TableFooter";
import api from '../../../api';
import { Shimmer, ShimmerTable } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { useSelectionLock } from '../../../hooks/useSelectionLock';
import { bustAllMasterBundles } from '../../../utils/bustMasterBundles';
import { PER_PAGE, plural } from '../shared/clmShared';
import { ICO } from '../shared/ClmPageShell';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon,
  MkSr, MkEntity, MkTag, MkLine, MkPill, MkStack, MkCount, MkActions, MkAction,
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterPopupInfo, MasterRequiredMark, MasterStages,
  MasterFormGrid, MasterField, MasterFieldNote, MasterSubTabs, MasterPopupSearch, MasterPopupCount,
  MasterPopupTableBox, MasterPicker, MasterPrevSummary, MasterPrevStage, MasterPrevGroup, MasterPrevCell, MkCodeChip, MkClip,
  type MasterColumn, type MasterFilterValue, type MasterStageItem, type MasterPickOption,
} from '../../../components/master-kit';
import ClmFilterPopup, { ico as fxIco, type ClmFilterGroup, type ClmFilterOptions } from '../shared/ClmFilterPopup';
import AuthorityBadges from './AuthorityBadges';
import ClmAuthListPopup, { type ClmAuthority } from '../shared/ClmAuthListPopup';
import './dcp-list.css';
import '../shared/clm-list-pane.css';
import '../shared/clm-wizard.css';


type DocSel = Record<string, 'M' | 'O'>;
type DocSelections = { kyc?: DocSel; dd?: DocSel; tl?: DocSel; qc?: DocSel };
type DocType = 'domestic' | 'international';

type SegRule = {
  id: number; rule_code: string; segment_id: number | null;
  segment_code: string; regulatory_status: 'highly' | 'less';
  document_type: DocType | null;
  auths_json: string[] | null;
  doc_selections?: DocSelections;
  doc_counts?: Partial<Record<keyof DocSelections, number>>;
  mandatory_counts?: Partial<Record<keyof DocSelections, number>>;
  mandatory_count: number; optional_count: number;
  segment_name?: string | null;
  segment_buyer_consignee?: 'allowed' | 'not_allowed' | null;
  status?: string | null;
};
type RegCounts = { all: number; highly: number; less: number };
type CcCounts = { allowed: number; not_allowed: number };
type RulePage = { status: boolean; data: SegRule[]; total: number; counts: RegCounts; type_counts?: Partial<Record<DocType, RegCounts>>; cc_counts?: CcCounts };
const NO_COUNTS: RegCounts = { all: 0, highly: 0, less: 0 };
const SEG_PICK_PAGE = 20;
const fetchSegmentByCode = (code: string) =>
  api.get<{ data: Segment[] }>('/clm/segments', { params: { q: code, per_page: 50, lite: 1 } })
    .then(({ data }) => (data.data ?? []).find(s => s.code === code));

type Segment   = { id: number; code: string; name: string; regulatory_status: 'highly'|'less'; buyer_consignee: 'allowed'|'not_allowed'; status?: string };
type DocItem   = { id: number; code: string; name: string; authority?: string; issued_by?: string; title?: string; authority_list?: string[]; authority_names?: string; issued_by_names?: string; status?: string };
/* Inactive in its master: still listed in the rule (greyed out, like an inactive row in a list) but frozen - it can't be ticked, unticked or changed. */
const docOff = (d: DocItem) => String(d.status ?? 'active').toLowerCase() === 'inactive';

const CAT_KEYS: Array<keyof DocSelections> = ['kyc', 'dd', 'tl', 'qc'];
const CAT_LABELS: Record<keyof DocSelections, string> = {
  kyc: 'KYC', dd: 'Due Diligence', tl: 'Trade Licenses', qc: 'Quality & Compliance',
};

const TABS: Array<{ key: DocType; label: string; icon: ReactNode }> = [
  { key: 'domestic', label: 'Domestic Document Segment Rules', icon: MasterIcon.home(null) },
  { key: 'international', label: 'International Document Segment Rules', icon: MasterIcon.globe(null) },
];
const LIST_CATS: Array<{ key: keyof DocSelections; width: number }> = [
  { key: 'dd', width: 132 }, { key: 'kyc', width: 132 }, { key: 'tl', width: 132 }, { key: 'qc', width: 150 },
];

const FX_SHIELD = fxIco(<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />);
const DCP_FILTER_GROUPS: ClmFilterGroup[] = [
  { key: 'rule', title: 'Segment, Regulation & Party Rule', icon: FX_SHIELD, counted: true, fields: [
    { key: 'reg', label: 'Regulatory Status', placeholder: 'Select regulatory status' },
    { key: 'seg', label: 'Segment', placeholder: 'Select segment', search: true, menuMinWidth: 440 },
    { key: 'cc', label: 'Customer ≠ Consignee', placeholder: 'Select customer ≠ consignee' },
  ] },
];
const DCP_QUICK_ICONS: Record<string, ReactNode> = {
  'type:domestic': fxIco(<><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>),
  'type:international': fxIco(<><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>),
  'cc:allowed': fxIco(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></>),
  'cc:not_allowed': fxIco(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="18" y1="8" x2="23" y2="13" /><line x1="23" y1="8" x2="18" y2="13" /></>),
};
const DCP_FILTER_LABELS: Record<string, string> = { 'type:domestic': 'Domestic', 'type:international': 'International' };
const DCP_FILTER_KEYS = ['reg', 'seg', 'cc'];
const one = (v?: string[]) => (v?.length === 1 ? v[0] : undefined);
const oneOrList = (v?: string[]) => (v && v.length > 1 ? v : one(v));
const filterParams = (f: MasterFilterValue) => ({ regulatory_status: one(f.reg), segment_code: oneOrList(f.seg), buyer_consignee: one(f.cc) });
type RuleFieldErrors = { seg?: string; reg?: string; conflict?: boolean };
type RuleForm = { segment_code: string; regulatory_status: 'highly'|'less'; document_type: DocType; doc_selections: DocSelections };

/** Saves a segment rule with the toasts both entry points share. true = saved; otherwise the errors for the form. */
async function saveSegmentRule(toast: ReturnType<typeof useToast>, form: RuleForm, id?: number): Promise<true | RuleFieldErrors | void> {
  try {
    if (id) { await api.put(`/clm/segment-rules/${id}`, form); toast.success('Updated', `${form.segment_code} rules saved`); }
    else    { await api.post('/clm/segment-rules', form);     toast.success('Added',   `${form.segment_code} rules created`); }
    bustAllMasterBundles();
    return true;
  } catch (e: any) {
    if (e?.response?.status === 409) {
      toast.info('Rule already exists', 'The form now updates the existing rule. Click Update Segment Rule to save your selection.');
      return { conflict: true };
    }
    const fieldErrs = e?.response?.status === 422 ? e.response.data?.errors : undefined;
    const seg = fieldErrs?.segment_code?.[0];
    const reg = fieldErrs?.regulatory_status?.[0];
    if (seg || reg) return { seg, reg };
    toast.error('Save failed', e?.response?.data?.message ?? 'Could not save');
  }
}

/** Authority options the rule form needs; the Segment page loads them before opening the form. */
export const loadRuleAuthorities = () =>
  api.get<{ data: ClmAuthority[] }>('/clm/authorities', { params: { view: 'options' } }).then(({ data }) => data.data ?? []);

/** The Add Segment Rule form on its own, for another page (Segment Master) to open in place for a segment. */
export function SegmentRuleQuickAdd({ segmentCode, authorities, onClose, onSaved }: {
  segmentCode: string; authorities: ClmAuthority[]; onClose: () => void; onSaved?: () => void;
}) {
  const toast = useToast();
  return (
    <SegmentRuleModal
      prefillSegmentCode={segmentCode}
      existing={null}
      authorities={authorities}
      onClose={onClose}
      onSave={async (form, ruleId) => {
        const res = await saveSegmentRule(toast, form, ruleId);
        if (res === true) { onSaved?.(); onClose(); return; }
        return res;
      }}
    />
  );
}
const docCountOf = (r: SegRule, key: keyof DocSelections) =>
  r.doc_counts?.[key] ?? Object.keys(r.doc_selections?.[key] ?? {}).length;

function DocCount({ n, mandatory }: { n: number; mandatory: number }) {
  return (
    <MkStack>
      <MkCount value={n} label={plural(n, 'document')} />
      <MkLine>{n ? `${mandatory} mandatory` : 'None'}</MkLine>
    </MkStack>
  );
}

export default function ClmDcpPage() {
  const toast = useToast();

  const [rows, setRows]       = useState<SegRule[]>([]);
  const [total, setTotal]     = useState(0);
  const [loading, setLoading] = useState(true);
  const [listVer, setListVer] = useState(0);
  const [typeTotals, setTypeTotals] = useState<Record<DocType, RegCounts>>({ domestic: NO_COUNTS, international: NO_COUNTS });
  const listReq = useRef(0);
  const [tab, setTab]         = useState<DocType>('domestic');
  const [search, setSearch]   = useState('');
  const [page, setPage]       = useState(1);
  const [rpp, setRpp]         = useState(PER_PAGE);
  const [filterOpen, setFilterOpen] = useState(false);
  const [dcpFilters, setDcpFilters] = useState<MasterFilterValue>({});

  const [authorities, setAuthorities] = useState<ClmAuthority[] | null>(null);
  const [editFull, setEditFull] = useState<SegRule | null>(null);
  const [editing, setEditing] = useState<SegRule | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const perm = useClmPermissions();
  const canAdd = perm.can('clm.segment', 'add');
  const canEdit = perm.can('clm.segment', 'edit');
  const location = useLocation();
  const navigate = useNavigate();
  const [prefillSegmentCode, setPrefillSegmentCode] = useState<string | null>(null);
  const [returnToSegments, setReturnToSegments] = useState(false);
  const finishRuleSave = () => {
    setModalOpen(false); setEditing(null); setPrefillSegmentCode(null); reload();
    if (returnToSegments) { setReturnToSegments(false); navigate('/clm/segment'); }
  };
  useEffect(() => {
    const seg = (location.state as { openRuleForSegment?: { code?: string } } | null)?.openRuleForSegment;
    if (!seg?.code) return;
    navigate(location.pathname, { replace: true, state: null });
    setPrefillSegmentCode(seg.code);
    setReturnToSegments(true);
    setEditing(null);
    setModalOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
  const reload = () => setListVer(v => v + 1);
  const [ccCounts, setCcCounts] = useState<CcCounts | null>(null);
  const [segOpts, setSegOpts] = useState<Segment[] | null>(null);
  useEffect(() => {
    if (!filterOpen || segOpts) return;
    api.get<{ data: Segment[] }>('/clm/segments', { params: { lite: 1, per_page: 200 } })
      .then(({ data }) => setSegOpts(data.data ?? []))
      .catch(() => setSegOpts([]));
  }, [filterOpen, segOpts]);
  const listFilters = filterParams(dcpFilters);
  const filterKey = JSON.stringify(listFilters);

  useEffect(() => {
    const req = ++listReq.current;
    setLoading(true);
    api.get<RulePage>('/clm/segment-rules', {
      params: { per_page: rpp, page, document_type: tab, q: search || undefined, ...listFilters },
    }).then(({ data }) => {
      if (req !== listReq.current) return;
      const n = data.total ?? 0;
      const last = Math.max(1, Math.ceil(n / rpp));
      if (page > last) { setPage(last); return; }
      setRows(data.data ?? []);
      setTotal(n);
      setTypeTotals({ domestic: data.type_counts?.domestic ?? NO_COUNTS, international: data.type_counts?.international ?? NO_COUNTS });
      setCcCounts(data.cc_counts ?? null);
    }).catch(() => { if (req === listReq.current) toast.error('Load failed', 'Could not load segment rules'); })
      .finally(() => { if (req === listReq.current) setLoading(false); });
  }, [tab, page, rpp, search, filterKey, listVer]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!modalOpen) return;
    let live = true;
    Promise.all([
      authorities
        ? Promise.resolve(authorities)
        : loadRuleAuthorities(),
      editing ? api.get<{ data: SegRule }>(`/clm/segment-rules/${editing.id}`).then(({ data }) => data.data) : Promise.resolve(null),
    ]).then(([a, rule]) => { if (live) { setAuthorities(a); setEditFull(rule); } })
      .catch(() => { if (live) { toast.error('Load failed', 'Could not load the segment rule form'); setModalOpen(false); setEditing(null); } });
    return () => { live = false; setEditFull(null); };
  }, [modalOpen, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const formReady = modalOpen && !!authorities && (!editing || editFull?.id === editing.id);
  const regOf = (r: SegRule) => r.regulatory_status;

  const filterOptions = useMemo((): ClmFilterOptions => ({
    total: typeTotals.domestic.all + typeTotals.international.all,
    filters: {
      reg: [{ value: 'highly', label: 'High Regulatory' }, { value: 'less', label: 'Low Regulatory' }],
      seg: (segOpts ?? []).map(sg => ({ value: sg.code, label: sg.name, seg: { code: sg.code, reg: sg.regulatory_status === 'highly' ? 'hi' : 'lo', cc: sg.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed' } })),
      cc: [{ value: 'allowed', label: 'Allowed' }, { value: 'not_allowed', label: 'Not Allowed' }],
    },
    quick_filters: [
      { key: 'type', value: 'domestic', label: 'Domestic Document Type', description: 'Rules for contracts inside India', count: typeTotals.domestic.all },
      { key: 'type', value: 'international', label: 'International Document Type', description: 'Rules for cross-border contracts', count: typeTotals.international.all },
      { key: 'cc', value: 'allowed', label: 'Customer ≠ Consignee: Allowed', description: 'Consignee can differ from the customer', count: ccCounts?.allowed },
      { key: 'cc', value: 'not_allowed', label: 'Customer ≠ Consignee: Not Allowed', description: 'Customer must be the consignee', count: ccCounts?.not_allowed },
    ],
  }), [typeTotals, segOpts, ccCounts]);

  const dcpCount = DCP_FILTER_KEYS.reduce((t, k) => t + (dcpFilters[k]?.length ?? 0), 0);
  const narrowed = !!search || dcpCount > 0;
  const start = (page - 1) * rpp;

  const tabs = useMemo(() => TABS.map(t => ({ ...t, count: typeTotals[t.key].all })), [typeTotals]);

  const openAdd = () => { setEditing(null); setModalOpen(true); };

  const columns: MasterColumn<SegRule>[] = [
    { key: 'sr', label: 'Sr. No', width: 72, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'seg', label: 'Segment', width: 340, grow: true, align: 'left',
      render: r => {
        const cc = r.segment_buyer_consignee;
        const allowed = cc === 'allowed';
        return (
          <MkEntity size="lg" icon={SR_ICON.grid} title={r.segment_name || r.segment_code} maxChars={20} extra={<MkTag>{r.segment_code}</MkTag>}>
            <MkLine kv>
              <em>Customer ≠ Consignee:</em>
              <b className={allowed ? 'dcpl-cc is-ok' : 'dcpl-cc'}>{cc ? (allowed ? 'Allowed' : 'Not Allowed') : '—'}</b>
            </MkLine>
          </MkEntity>
        );
      } },
    { key: 'reg', label: 'Regulatory Status', width: 170,
      render: r => regOf(r) === 'highly'
        ? <MkPill tone="red" dot>High Regulatory</MkPill>
        : <MkPill tone="green" dot>Low Regulatory</MkPill> },
    ...LIST_CATS.map(({ key, width }): MasterColumn<SegRule> => ({
      key, label: CAT_LABELS[key], width,
      render: r => <DocCount n={docCountOf(r, key)} mandatory={r.mandatory_counts?.[key] ?? 0} />,
    })),
    { key: 'act', label: 'Action', width: 96,
      render: r => (
        <MkActions>
          {canEdit && <MkAction icon={MasterIcon.edit()} label="Edit Segment Rule" onClick={() => { setEditing(r); setModalOpen(true); }} />}
        </MkActions>
      ) },
  ];

  const onSave = async (form: RuleForm, id?: number): Promise<RuleFieldErrors | void> => {
    const res = await saveSegmentRule(toast, form, id);
    if (res === true) { finishRuleSave(); return; }
    if (res?.conflict) reload();
    return res;
  };

  const tabWord = tab === 'domestic' ? 'domestic' : 'international';

  return (
    <MasterPage className="clm-page dcpl">

      <MasterHeader
        icon={ICO.hDcp}
        title="Document Control Panel"
        subtitle="Where all CLM masters converge — map documents, authorities, T&C and clauses to every contract execution."
        actions={<>
          <MasterBackButton />
          {canAdd && <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.8)}Add Segment Rule</MasterHeaderButton>}
        </>}
      />

      <MasterPanel>
        <MasterToolbar
          tabs={(
            <MasterTabs<DocType>
              ariaLabel="Document type"
              value={tab}
              onChange={(k) => { setTab(k); setPage(1); }}
              tabs={tabs}
            />
          )}
        >
          <MasterFilterButton count={dcpCount} onClick={() => setFilterOpen(true)} title="Filter segment rules" />
          <MasterSearch
            name="dcp-list-search"
            value={search}
            onSearch={(v) => { setSearch(v); setPage(1); }}
            placeholder="Search by segment, segment ID, rule ID or document ID..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            <ShimmerTable rows={Math.max(1, Math.min(rpp, rows.length || 8))} cols={columns.length} />
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={MasterIcon.layers()}
              title={narrowed ? 'No segment rules match' : `No ${tabWord} segment rules yet`}>
              {narrowed
                ? <>Try a different search or clear the filters.</>
                : <>Use <MasterListEmptyAction onClick={openAdd}>Add Segment Rule</MasterListEmptyAction> to create the first rule.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={rows} rowKey={r => r.id || `seg-${r.segment_code}`} empty="" />
          )}
        </MasterScrollArea>
        <TableFooter unit={total === 1 ? 'segment rule' : 'segment rules'}
          total={total}
          page={page}
          pageSize={rpp}
          onPage={setPage}
          onPageSize={(n) => { setRpp(n); setPage(1); }}
          pageSizeOptions={[10, 25, 50]}
          loading={loading}
        />
      </MasterPanel>

      {formReady && authorities && (
        <SegmentRuleModal
          prefillSegmentCode={prefillSegmentCode}
          existing={editing && editFull ? { ...editing, ...editFull } : null}
          authorities={authorities}
          onClose={() => { setModalOpen(false); setEditing(null); setPrefillSegmentCode(null); }}
          onSave={(form, ruleId) => onSave(form, ruleId ?? editing?.id)}
        />
      )}

      {filterOpen && (
        <ClmFilterPopup
          multi
          title="Filter Segment Rules"
          sub="Narrow the segment rules by regulation, segment and consignee rule"
          noun="segment rule"
          nounPlural="segment rules"
          options={filterOptions}
          groups={DCP_FILTER_GROUPS}
          fieldColumns={3}
          width={1040}
          quickIcons={DCP_QUICK_ICONS}
          chipGroups={{ type: 'Document Type' }}
          optionLabels={DCP_FILTER_LABELS}
          quickCounts
          applied={dcpFilters}
          countFor={(d) => api.get<RulePage>('/clm/segment-rules', {
            params: { per_page: 1, document_type: one(d.type) ?? tab, q: search || undefined, ...filterParams(d) },
          }).then(({ data }) => data.total ?? 0)}
          onApply={(d) => {
            const t = d.type ?? [];
            setDcpFilters(Object.fromEntries(DCP_FILTER_KEYS.filter(k => d[k]?.length).map(k => [k, d[k]])));
            if (t.length === 1) setTab(t[0] as DocType);
            setPage(1);
          }}
          onClose={() => setFilterOpen(false)}
        />
      )}
    </MasterPage>
  );
}


const SR_ICON = {
  pen: fxIco(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>),
  grid: fxIco(<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>),
  doc: fxIco(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>),
  save: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 7h6" /></svg>,
};
const SR_STEPS: MasterStageItem[] = [
  { title: 'Segment & Regulatory', sub: 'Document type, regulatory status & segment', icon: SR_ICON.grid },
  { title: 'CLM Documents', sub: 'KYC, Due Diligence, Trade Licenses & QC', icon: SR_ICON.doc },
];
const SR_CATS: { key: keyof DocSelections; tab: string; title: string; icon: ReactNode }[] = [
  { key: 'dd', tab: 'Due Diligence', title: 'Due Diligence Documents',
    icon: fxIco(<><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><polyline points="8 11 10.3 13.3 14.3 9.3" /></>) },
  { key: 'kyc', tab: 'KYC Documents', title: 'KYC Documents',
    icon: fxIco(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="12" cy="11" r="3" /><path d="M7 18a5 5 0 0 1 10 0" /></>) },
  { key: 'tl', tab: 'Trade Licenses', title: 'Trade Licenses',
    icon: fxIco(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><circle cx="12" cy="13.5" r="2.5" /><path d="M10.6 15.7 10 19l2-1 2 1-.6-3.3" /></>) },
  { key: 'qc', tab: 'Quality & Compliance', title: 'Quality & Compliance Documents',
    icon: fxIco(<><rect x="3" y="3" width="18" height="18" rx="2" /><polyline points="8 12 11 15 16 9" /></>) },
];
const SR_DOC_PAGE = 5;
const DOC_SHIM: Record<string, [number | string, number, number]> = {
  cb: [16, 16, 4], sr: [30, 22, 6], code: [86, 22, 999], name: ['72%', 12, 4], auth: ['60%', 12, 4], req: [170, 30, 999],
};
const DOC_SHIM_ROWS = Array.from({ length: SR_DOC_PAGE }, (_, i) => i);
const docShimCell = (key: string, left?: boolean) => {
  const [w, h, r] = DOC_SHIM[key] ?? ['60%', 12, 4];
  return <Shimmer width={w} height={h} radius={r} className={left ? undefined : 'dcp-shim-c'} />;
};
const CAT_NOUN: Record<keyof DocSelections, string> = { kyc: 'KYC Document', dd: 'DD Document', tl: 'Trade License', qc: 'QC Document' };
const CAT_URL: Record<keyof DocSelections, string> = {
  kyc: '/clm/kyc-documents', dd: '/clm/dd-documents', tl: '/clm/trade-licenses', qc: '/clm/qc-documents',
};
const authNamesOf = (d: DocItem) => (Array.isArray(d.authority_list) && d.authority_list.length
  ? d.authority_list
  : String(d.authority_names || d.issued_by_names || d.authority || d.issued_by || '').split(',').map(x => x.trim()).filter(Boolean));

function SrCheck({ on, indet, title, onClick, disabled }: { on: boolean; indet?: boolean; title: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={indet ? 'mixed' : on} aria-label={title} title={disabled ? title : undefined} disabled={disabled}
      className={`dcp-cb${on || indet ? ' is-on' : ''}`} onClick={onClick}>
      {indet ? <i /> : MasterIcon.check(11, 3.2)}
    </button>
  );
}

const SR_DOC_TYPES: MasterPickOption[] = [{ value: 'domestic', title: 'Domestic' }, { value: 'international', title: 'International' }];
const SR_REGS: MasterPickOption[] = [
  { value: 'highly', title: 'High Regulatory', end: <MkPill tone="red" dot>High</MkPill> },
  { value: 'less', title: 'Low Regulatory', end: <MkPill tone="green" dot>Low</MkPill> },
];

function SegmentRuleModal(props: {
  existing: SegRule | null; authorities: ClmAuthority[];
  onClose: () => void;
  onSave: (f: { segment_code: string; regulatory_status: 'highly'|'less'; document_type: DocType; doc_selections: DocSelections }, ruleId?: number) => Promise<RuleFieldErrors | void>;
  prefillSegmentCode?: string | null;
}) {
  const { existing, authorities, onClose, onSave, prefillSegmentCode } = props;
  const toast = useToast();
  const [stage, setStage]     = useState<1 | 2>(1);
  const [reg, setReg]         = useState<'highly'|'less'|null>(existing?.regulatory_status ?? null);
  const [docType, setDocType] = useState<DocType | null>(existing?.document_type ?? null);
  const [segCode, setSegCode] = useState(existing?.segment_code ?? prefillSegmentCode ?? '');
  const [selSeg, setSelSeg]   = useState<Segment | null>(null);
  const [segQ, setSegQ]       = useState('');
  const [segOpts, setSegOpts] = useState<Segment[]>([]);
  const [segTotal, setSegTotal] = useState(0);
  const [segRegTotal, setSegRegTotal] = useState(0);
  const [segLoading, setSegLoading] = useState(false);
  const [segPage, setSegPage] = useState(1);
  const segReq = useRef(0);
  const [docSel, setDocSel]   = useState<DocSelections>(existing?.doc_selections ?? {});
  const [activeCat, setActiveCat] = useState<keyof DocSelections>(SR_CATS[0].key);
  const [docSearch, setDocSearch] = useState<Record<string, string>>({});
  const [docPage, setDocPage] = useState(1);
  const [prevOpen, setPrevOpen] = useState(false);
  const [saving, setSaving]   = useState(false);
  const [authView, setAuthView] = useState<DocItem | null>(null);
  const openAuthView = (d: DocItem) => setAuthView(d);

  useSelectionLock();


  const [segRulesAll, setSegRulesAll] = useState<SegRule[]>([]);
  const [rulesVer, setRulesVer] = useState(0);
  const keepSel = useRef(false);
  useEffect(() => {
    if (!segCode) { setSegRulesAll([]); return; }
    let live = true;
    api.get<{ data: SegRule[] }>('/clm/segment-rules', { params: { segment_code: segCode } })
      .then(({ data }) => { if (live) setSegRulesAll(data.data ?? []); })
      .catch(() => { if (live) setSegRulesAll([]); });
    return () => { live = false; };
  }, [segCode, rulesVer]);
  const segRules = useMemo(() => segRulesAll.filter(r => r.id !== existing?.id), [segRulesAll, existing?.id]);
  const matchedRule = useMemo(
    () => segRules.find(r => r.segment_code === segCode && r.document_type === docType) ?? null,
    [segRules, segCode, docType]
  );
  const isEdit = !!existing || !!matchedRule;

  /* Editing a rule whose segment is already used elsewhere (customers, consignees, vendors, products, agreements, T&C):
     Stage 1 (document type, regulatory status, segment) is frozen; the CLM documents (Stage 2) stay editable.
     Segment Rules themselves don't count - every rule uses its segment. */
  const [segUsedIn, setSegUsedIn] = useState<string[]>([]);
  useEffect(() => {
    const code = existing?.segment_code;
    if (!code) { setSegUsedIn([]); return; }
    let live = true;
    api.get<{ data: (Segment & { used_in?: string[] })[] }>('/clm/segments', { params: { q: code, per_page: 20 } })
      .then(({ data }) => {
        if (!live) return;
        const row = (data.data ?? []).find(s => s.code === code);
        setSegUsedIn((row?.used_in ?? []).filter(l => l !== 'Segment Rules'));
      })
      .catch(() => { if (live) setSegUsedIn([]); });
    return () => { live = false; };
  }, [existing?.segment_code]);
  const stage1Locked = !!existing && segUsedIn.length > 0;

  useEffect(() => {
    if (!existing && matchedRule) {
      if (keepSel.current) { keepSel.current = false; return; }
      setReg(selSeg?.code === matchedRule.segment_code ? selSeg.regulatory_status : matchedRule.regulatory_status);
      setDocSel(matchedRule.doc_selections ?? {});
    }
  }, [matchedRule, existing]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (existing?.segment_name) {
      setSelSeg({
        id: existing.segment_id ?? 0, code: existing.segment_code, name: existing.segment_name,
        regulatory_status: existing.regulatory_status,
        buyer_consignee: existing.segment_buyer_consignee === 'allowed' ? 'allowed' : 'not_allowed',
      });
      return;
    }
    const code = existing?.segment_code ?? prefillSegmentCode;
    if (!code) return;
    let live = true;
    fetchSegmentByCode(code).then(s => {
      if (!live || !s) return;
      setSelSeg(s);
      setReg(s.regulatory_status);
    }).catch(() => {});
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* Segments that already have a rule for this document type are left out (the segment being edited is kept by `segments` below). */
  const ruledOut = docType ? { exclude_ruled_for: docType } : {};
  useEffect(() => {
    setSegPage(1);
    if (!reg) { setSegOpts([]); setSegTotal(0); setSegRegTotal(0); return; }
    const req = ++segReq.current;
    setSegLoading(true);
    const t = window.setTimeout(() => {
      api.get<{ data: Segment[]; total: number }>('/clm/segments', {
        params: { regulatory_status: reg, q: segQ.trim() || undefined, per_page: SEG_PICK_PAGE, page: 1, lite: 1, ...ruledOut },
      }).then(({ data }) => {
        if (req !== segReq.current) return;
        setSegOpts(data.data ?? []);
        setSegTotal(data.total ?? 0);
        if (!segQ.trim()) setSegRegTotal(data.total ?? 0);
      }).catch(() => { if (req === segReq.current) setSegOpts([]); })
        .finally(() => { if (req === segReq.current) setSegLoading(false); });
    }, segQ ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [reg, segQ, docType]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scrolled to the end of the segment list: append the next page (same status and search).
  const loadMoreSegs = () => {
    if (!reg || segLoading || segOpts.length >= segTotal) return;
    const req = ++segReq.current;
    const next = segPage + 1;
    setSegLoading(true);
    api.get<{ data: Segment[]; total: number }>('/clm/segments', {
      params: { regulatory_status: reg, q: segQ.trim() || undefined, per_page: SEG_PICK_PAGE, page: next, lite: 1, ...ruledOut },
    }).then(({ data }) => {
      if (req !== segReq.current) return;
      setSegOpts(prev => {
        const seen = new Set(prev.map(x => x.code));
        return [...prev, ...(data.data ?? []).filter(x => !seen.has(x.code))];
      });
      setSegTotal(data.total ?? 0);
      setSegPage(next);
    }).catch(() => {})
      .finally(() => { if (req === segReq.current) setSegLoading(false); });
  };

  const segMore = segOpts.length < segTotal ? segTotal : null;
  const segments = useMemo(() => {
    const list = segOpts.filter(s => s.regulatory_status === reg);
    return selSeg && selSeg.code === segCode && selSeg.regulatory_status === reg && !list.some(s => s.code === selSeg.code)
      ? [selSeg, ...list] : list;
  }, [segOpts, reg, selSeg, segCode]);


  const [errors, setErrors] = useState<{ type?: string; reg?: string; seg?: string }>({});
  const clearErr = (k: 'type' | 'reg' | 'seg') => setErrors(p => (p[k] ? { ...p, [k]: undefined } : p));
  const goStage2 = () => {
    const next = {
      type: docType ? undefined : 'Select a document type',
      reg: reg ? undefined : 'Select a regulatory status',
      seg: segCode ? undefined : 'Select a segment',
    };
    setErrors(next);
    if (!next.type && !next.reg && !next.seg) setStage(2);
  };

  const setDocReq = (cat: keyof DocSelections, code: string, val: 'M' | 'O' | null) => {
    setDocSel(prev => {
      const next = { ...prev, [cat]: { ...(prev[cat] ?? {}) } };
      if (val === null) delete next[cat]![code];
      else next[cat]![code] = val;
      return next;
    });
  };

  const activeQuery = (docSearch[activeCat] ?? '').trim();
  const [typed, setTyped] = useState({ cat: activeCat, q: '' });
  useEffect(() => {
    const t = window.setTimeout(() => setTyped({ cat: activeCat, q: activeQuery }), activeQuery ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [activeCat, activeQuery]);
  const docQuery = typed.cat === activeCat ? typed.q : activeQuery;

  const docCache = useRef(new Map<string, { rows: DocItem[]; total: number }>());
  const [docRes, setDocRes] = useState<{ key: string; rows: DocItem[]; total: number } | null>(null);
  const [catTotals, setCatTotals] = useState<Partial<Record<keyof DocSelections, number>>>({});
  const docReq = useRef(0);
  const docKey = `${activeCat}|${docQuery}|${docPage}`;
  useEffect(() => {
    if (stage !== 2) return;
    const req = ++docReq.current;
    const hit = docCache.current.get(docKey);
    if (hit) { setDocRes({ key: docKey, ...hit }); return; }
    const cat = activeCat, q = docQuery, key = docKey;
    api.get<{ data: DocItem[]; total: number }>(CAT_URL[cat], {
      params: { per_page: SR_DOC_PAGE, page: docPage, q: q || undefined, sort: 'oldest', lite: 1, status: 'active' },
    }).then(({ data }) => {
      const res = { rows: data.data ?? [], total: data.total ?? 0 };
      docCache.current.set(key, res);
      if (!q) setCatTotals(p => ({ ...p, [cat]: res.total }));
      if (req !== docReq.current) return;
      const last = Math.max(1, Math.ceil(res.total / SR_DOC_PAGE));
      if (docPage > last) { setDocPage(last); return; }
      setDocRes({ key, ...res });
    }).catch(() => { if (req === docReq.current) toast.error('Load failed', `Could not load ${CAT_LABELS[cat]} documents`); });
  }, [stage, docKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Documents this rule already had that were made inactive in their master afterwards: kept in the table
     (greyed out and frozen) instead of vanishing. Inactive documents the rule never had stay hidden. */
  const [offDocs, setOffDocs] = useState<Partial<Record<keyof DocSelections, DocItem[]>>>({});
  useEffect(() => {
    if (stage !== 2 || offDocs[activeCat]) return;
    const cat = activeCat;
    const codes = new Set(Object.keys(existing?.doc_selections?.[cat] ?? {}));
    if (!codes.size) { setOffDocs(p => ({ ...p, [cat]: [] })); return; }
    api.get<{ data: DocItem[] }>(CAT_URL[cat], { params: { status: 'inactive', lite: 1, per_page: 200, page: 1, sort: 'oldest' } })
      .then(({ data }) => setOffDocs(p => ({ ...p, [cat]: (data.data ?? []).filter(d => codes.has(d.code)).map(d => ({ ...d, status: 'inactive' })) })))
      .catch(() => setOffDocs(p => ({ ...p, [cat]: [] })));
  }, [stage, activeCat]); // eslint-disable-line react-hooks/exhaustive-deps
  const offShown = useMemo(() => {
    const q = docQuery.toLowerCase();
    return (offDocs[activeCat] ?? []).filter(d => !q || [d.code, d.name, d.title, d.authority_names].some(v => String(v ?? '').toLowerCase().includes(q)));
  }, [offDocs, activeCat, docQuery]);

  const docLoading = docRes?.key !== docKey;
  const docTotal = (docRes?.total ?? 0) + offShown.length;
  // The rule's inactive documents head page 1; later pages number on from them.
  const docStart = docPage > 1 ? (docPage - 1) * SR_DOC_PAGE + offShown.length : 0;
  const pagedDocs = useMemo(() => [...(docPage === 1 ? offShown : []), ...(docRes?.rows ?? [])].map(d => ({ d })), [docRes, offShown, docPage]);

  const totalSel = (cat: keyof DocSelections) => Object.values(docSel[cat] ?? {}).filter(Boolean).length;
  const mandCount = (cat: keyof DocSelections) => Object.values(docSel[cat] ?? {}).filter(v => v === 'M').length;
  const grandTotal = CAT_KEYS.reduce((sum, c) => sum + totalSel(c), 0);

  // Select all / clear all acts on the active rows only; inactive ones keep whatever the rule had.
  const pickable = pagedDocs.filter(({ d }) => !docOff(d));
  const allSel  = pickable.length > 0 && pickable.every(({ d }) => !!docSel[activeCat]?.[d.code]);
  const someSel = pickable.some(({ d }) => !!docSel[activeCat]?.[d.code]);
  const cat = SR_CATS.find(c => c.key === activeCat) ?? SR_CATS[0];

  type DocRow = (typeof pagedDocs)[number];
  const docColumns: MasterColumn<DocRow>[] = [
    { key: 'cb', width: 52,
      label: <SrCheck on={allSel} indet={someSel && !allSel} title={allSel ? 'Clear all' : 'Select all'} onClick={() => toggleAllDocs()} />,
      render: ({ d }) => {
        const sel = docSel[activeCat]?.[d.code];
        const off = docOff(d);
        return <SrCheck on={!!sel} disabled={off} title={off ? 'Inactive in the master — cannot be changed' : sel ? 'Remove' : 'Select'} onClick={() => { if (!off) setDocReq(activeCat, d.code, sel ? null : 'M'); }} />;
      } },
    { key: 'sr', label: 'Sr No', width: 72, render: (_r, i) => <MkSr n={docStart + i + 1} pad /> },
    { key: 'code', label: 'Document Code', width: 140, render: ({ d }) => <MkCodeChip>{d.code}</MkCodeChip> },
    { key: 'name', label: 'Document Name', width: 220, grow: true, align: 'left',
      render: ({ d }) => <b className="dcp-doc-nm"><MkClip text={String(d.title || d.name || '')} max={25} /></b> },
    { key: 'auth', label: 'Issuing Authority', width: 210, align: 'left',
      render: ({ d }) => <AuthorityBadges plain value={authNamesOf(d)} onMore={() => openAuthView(d)} /> },
    { key: 'req', label: 'Requirement', width: 220,
      render: ({ d }) => {
        const sel = docSel[activeCat]?.[d.code];
        const lock = !sel || docOff(d);
        return (
          <span className={`dcp-req${lock ? ' is-dis' : ''}`}>
            <button type="button" disabled={lock} className={sel === 'M' ? 'is-on' : undefined} onClick={() => setDocReq(activeCat, d.code, 'M')}>
              {sel === 'M' && MasterIcon.check(10, 3)}Mandatory
            </button>
            <button type="button" disabled={lock} className={sel === 'O' ? 'is-on' : undefined} onClick={() => setDocReq(activeCat, d.code, 'O')}>
              Optional
            </button>
          </span>
        );
      } },
  ];
  const docShimColumns: MasterColumn<number>[] = docColumns.map(c => ({
    key: c.key, width: c.width, grow: c.grow, align: c.align,
    label: c.key === 'cb' ? docShimCell('cb') : c.label,
    render: () => docShimCell(c.key, c.align === 'left'),
  }));
  const toggleAllDocs = () => {
    setDocSel(prev => {
      const cat = activeCat;
      const next = { ...prev, [cat]: { ...(prev[cat] ?? {}) } };
      const rows = pagedDocs.filter(({ d }) => !docOff(d));
      const every = rows.length > 0 && rows.every(({ d }) => !!next[cat]![d.code]);
      if (every) for (const { d } of rows) delete next[cat]![d.code];
      else for (const { d } of rows) { if (!next[cat]![d.code]) next[cat]![d.code] = 'M'; }
      return next;
    });
  };

  const handleSave = async () => {
    if (saving) return;
    if (!docType || !reg || !segCode) {
      toast.error('Incomplete form', 'Select a document type, regulatory status and segment first.');
      setStage(1);
      return;
    }
    if (grandTotal === 0) {
      toast.error('No documents selected', 'Select at least one document requirement before saving.');
      return;
    }
    setSaving(true);
    try {
      const fieldErrs = await onSave(
        { segment_code: segCode, regulatory_status: reg, document_type: docType, doc_selections: docSel },
        existing?.id ?? matchedRule?.id,
      );
      if (fieldErrs?.conflict) { keepSel.current = true; setRulesVer(v => v + 1); return; }
      if (fieldErrs) { setErrors(fieldErrs); setStage(1); }
    } finally { setSaving(false); }
  };

  const ruleCode = existing?.rule_code ?? matchedRule?.rule_code;
  const regLabel = reg === 'highly' ? 'High Regulatory' : 'Low Regulatory';

  return (
    <MasterPopup size="form" width={1040} icon={SR_ICON.pen} className="dcp-wiz mk-pop--plainhd"
      title={isEdit && ruleCode ? `Edit Segment Rule — ${ruleCode}` : 'Add Segment Rule'}
      sub="Configure the CLM documents a business segment needs before contracts are executed."
      busy={saving}
      onClose={onClose}
      footerStart={<MasterPopupNote>Fields marked with <MasterRequiredMark /> are required</MasterPopupNote>}
      footer={stage === 1 ? (
        <>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary onClick={goStage2}>{SR_ICON.save}Save &amp; Next{MasterIcon.chevronRight()}</MasterPopupButton>
        </>
      ) : (
        <>
          <MasterPopupButton onClick={() => setStage(1)}>{MasterIcon.chevronLeft()}Previous</MasterPopupButton>
          <MasterPopupButton primary busy={saving} onClick={() => void handleSave()}>
            {SR_ICON.save}{isEdit ? 'Update Segment Rule' : 'Submit Segment Rule'}
          </MasterPopupButton>
        </>
      )}>
      <MasterStages className="clm-stages" steps={SR_STEPS} current={stage} reached={stage} onGoto={n => (n === 1 ? setStage(1) : goStage2())} />

        {stage === 1 ? (
          <>
            <MasterPopupCard icon={SR_ICON.grid} title="Segment & Regulatory Details"
              sub="Document type, regulatory status & segment — segments are filtered by status">
              <MasterFormGrid cols={3}>
                <MasterField label="Document Type" required error={errors.type}>
                  <MasterPicker single flat hideCount searchable={false} rowIcon={false} disabled={stage1Locked}
                    placeholder="Select Document Type" groupTitle="Document types" noun="document type"
                    selected={docType ? [docType] : []} options={SR_DOC_TYPES}
                    onChange={v => {
                      if (v[0] !== 'domestic' && v[0] !== 'international') return;
                      const t: DocType = v[0];
                      setDocType(t);
                      if (segRules.some(r => r.document_type === t)) setSegCode('');
                      clearErr('type');
                    }} />
                </MasterField>
                <MasterField label="Regulatory Status" required error={errors.reg}>
                  <MasterPicker single flat hideCount searchable={false} rowIcon={false} disabled={stage1Locked || !docType}
                    placeholder={docType ? 'Select Regulatory Status' : 'Select Document Type First'} groupTitle="Regulatory status" noun="regulatory status"
                    selected={reg ? [reg] : []} options={SR_REGS}
                    onChange={v => { if (v[0] === 'highly' || v[0] === 'less') { setReg(v[0]); setSegCode(''); clearErr('reg'); } }} />
                </MasterField>
                <MasterField label="Segment" required error={errors.seg}
                  badge={reg ? `${segRegTotal} available` : undefined}>
                  <MasterPicker single showIcon flat softCode keys searchCount hideCount menuStart noun="segment" menuMinWidth={460} rows={5}
                    disabled={stage1Locked || !reg} loading={segLoading} onSearch={setSegQ} total={segMore} onMore={loadMoreSegs}
                    placeholder={reg ? `Select ${regLabel} Segment` : 'Select Regulatory Status First'}
                    searchPlaceholder="Search segment name or SG code"
                    groupTitle={`${regLabel} Segments · Segment Master`}
                    selected={segCode ? [segCode] : []}
                    options={segments.map(sg => ({
                      value: sg.code, title: sg.name, code: sg.code, icon: SR_ICON.grid,
                      // Inactive segments are listed too, greyed out and not pickable (as in the T&C / CTC pickers).
                      ...((sg.status ?? 'active').toLowerCase() === 'inactive' ? { off: `${sg.name} · Inactive segment · cannot be selected` } : {}),
                      meta: [{ text: `Customer ≠ Consignee: ${sg.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed'}` }],
                      end: sg.regulatory_status === 'highly' ? <MkPill tone="red" dot>High Regulatory</MkPill> : <MkPill tone="green" dot>Low Regulatory</MkPill>,
                    }))}
                    onChange={v => {
                      const code = v[0] ?? '';
                      setSegCode(code);
                      setSelSeg(segments.find(s => s.code === code) ?? null);
                      clearErr('seg');
                    }} />
                </MasterField>
              </MasterFormGrid>
              {stage1Locked && (
                <MasterFieldNote>Locked — this segment is in use ({segUsedIn.join(', ')}), so its document type, regulatory status and segment can't change. The CLM documents in the next step can still be edited.</MasterFieldNote>
              )}
              {!existing && matchedRule && (
                <MasterPopupInfo title={`A rule already exists for this segment (${matchedRule.rule_code})`}
                  note="Save will update that rule instead of creating a new one.">{null}</MasterPopupInfo>
              )}
            </MasterPopupCard>
          </>
        ) : (
          <>
            <MasterPrevSummary open={prevOpen} onToggle={() => setPrevOpen(o => !o)} done={1}>
              <MasterPrevStage num={1} title="Segment & Regulatory">
                <MasterPrevGroup title="Segment & Regulatory Details">
                  <MasterPrevCell label="Document Type" value={SR_DOC_TYPES.find(t => t.value === docType)?.title} />
                  <MasterPrevCell label="Regulatory Status" value={reg ? regLabel : ''} />
                  <MasterPrevCell label="Segment Name" value={selSeg?.name} />
                  <MasterPrevCell label="Segment Code" value={selSeg?.code} />
                  <MasterPrevCell label="Customer ≠ Consignee" value={selSeg ? (selSeg.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed') : ''} />
                  <MasterPrevCell label="Segment Status" value={selSeg ? ((selSeg.status ?? 'active').toLowerCase() === 'inactive' ? 'Inactive' : 'Active') : ''} />
                  <MasterPrevCell label="Rule Reference" value={ruleCode ?? 'New Segment Rule'} />
                  <MasterPrevCell label="Available Segments"
                    value={`${segRegTotal} ${regLabel.toLowerCase()} segments`} />
                  <MasterPrevCell label="Existing Rules for this Segment" full empty="None yet"
                    value={segRules.map(r => `${SR_DOC_TYPES.find(t => t.value === r.document_type)?.title ?? '—'} — ${r.rule_code}`).join(', ')} />
                </MasterPrevGroup>
              </MasterPrevStage>
            </MasterPrevSummary>

            <MasterSubTabs ariaLabel="Document categories" value={activeCat}
              onChange={k => { setActiveCat(k); setDocPage(1); }}
              tabs={SR_CATS.map(c => ({ key: c.key, label: c.tab, icon: c.icon, count: totalSel(c.key) || undefined }))} />

            <MasterPopupCard className="dcp-docs" icon={cat.icon} title={cat.title}
              sub="Tick the documents this segment needs and mark each Mandatory or Optional"
              actions={<>
                <MasterPopupCount>
                  {totalSel(activeCat)} of {catTotals[activeCat] ?? '…'} selected{totalSel(activeCat) > 0 ? ` · ${mandCount(activeCat)} mandatory` : ''}
                </MasterPopupCount>
              </>}>
              <MasterPopupSearch block value={docSearch[activeCat] ?? ''}
                placeholder={`Search ${CAT_LABELS[activeCat]} document name, code or authority...`}
                onChange={v => { setDocSearch(prev => ({ ...prev, [activeCat]: v })); setDocPage(1); }} />
              <MasterPopupTableBox>
                {docLoading ? (
                  <MasterTable columns={docShimColumns} rows={DOC_SHIM_ROWS} rowKey={i => i} empty={null} />
                ) : (
                  <MasterTable columns={docColumns} rows={pagedDocs} rowKey={r => r.d.id}
                    rowClassName={r => [docSel[activeCat]?.[r.d.code] && 'is-sel', docOff(r.d) && 'is-off'].filter(Boolean).join(' ') || undefined}
                    empty={docQuery
                      ? <MasterListEmpty className="clp-empty" icon={SR_ICON.doc} title={`No ${CAT_LABELS[activeCat]} documents match`}>Try another document name, code or authority, or clear the search.</MasterListEmpty>
                      : <MasterListEmpty className="clp-empty" icon={SR_ICON.doc} title={`No active ${CAT_LABELS[activeCat]} documents`}>Add them in the {CAT_LABELS[activeCat]} master first.</MasterListEmpty>} />
                )}
              </MasterPopupTableBox>
              {docTotal > 0 && (
                <TableFooter plain total={docTotal} page={docPage} pageSize={SR_DOC_PAGE} onPage={setDocPage} unit="documents" loading={docLoading} />
              )}
            </MasterPopupCard>
          </>
        )}
      {authView && (
        <ClmAuthListPopup code={authView.code} docName={String(authView.title || authView.name || '')} noun={CAT_NOUN[activeCat]}
          tokens={authNamesOf(authView)} authorities={authorities} zIndex={1120} onClose={() => setAuthView(null)} />
      )}
    </MasterPopup>
  );
}


