import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import TableFooter from "../../../components/ui/TableFooter";
import api from '../../../api';
import { ShimmerTable } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { useSelectionLock } from '../../../hooks/useSelectionLock';
import { bustAllMasterBundles } from '../../../utils/bustMasterBundles';
import { CLM_CSS, PER_PAGE, paginate } from '../shared/clmShared';
import { ICO } from '../shared/ClmPageShell';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon,
  MkSr, MkEntity, MkTag, MkLine, MkPill, MkStack, MkCount, MkActions, MkAction,
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterPopupInfo, MasterRequiredMark, MasterStages,
  MasterFormGrid, MasterField, MasterSelectField, MasterSubTabs, MasterPopupSearch, MasterPopupCount,
  MasterPopupTableBox, MasterPopupEmpty, MasterPicker, MasterPrevSummary, MasterPrevStage, MasterPrevGroup, MasterPrevCell, MkCodeChip, MkClip,
  type MasterColumn, type MasterFilterValue, type MasterStageItem,
} from '../../../components/master-kit';
import ClmFilterPopup, { ico as fxIco, type ClmFilterGroup, type ClmFilterOptions } from '../shared/ClmFilterPopup';
import AuthorityBadges from './AuthorityBadges';
import ClmAuthListPopup, { type ClmAuthority } from '../shared/ClmAuthListPopup';
import './dcp-list.css';
import '../shared/clm-wizard.css';


type DocSel = Record<string, 'M' | 'O'>;
type DocSelections = { kyc?: DocSel; dd?: DocSel; tl?: DocSel; qc?: DocSel };
type DocType = 'domestic' | 'international';

type SegRule = {
  id: number; rule_code: string; segment_id: number | null;
  segment_code: string; regulatory_status: 'highly' | 'less';
  document_type: DocType | null;
  auths_json: string[] | null;
  doc_selections: DocSelections;
  mandatory_count: number; optional_count: number;
};

type Segment   = { id: number; code: string; name: string; regulatory_status: 'highly'|'less'; buyer_consignee: 'allowed'|'not_allowed'; status?: string };
type Authority = { id: number; code: string; name: string; description: string };
type DocItem   = { id: number; code: string; name: string; authority?: string; issued_by?: string; title?: string; authority_list?: string[] };

type Bootstrap = {
  segments: Segment[]; authorities: Authority[];
  kyc: DocItem[]; dd: DocItem[]; tl: DocItem[]; td: DocItem[]; qc: DocItem[];
};

const CAT_KEYS: Array<keyof DocSelections> = ['kyc', 'dd', 'tl', 'qc'];
const CAT_LABELS: Record<keyof DocSelections, string> = {
  kyc: 'KYC', dd: 'Due Diligence', tl: 'Trade Licenses', qc: 'Quality & Compliance',
};

const SEG_AUTH_MAP: Record<string, string[]> = {
  'S-011': ['AUTH-002','AUTH-003','AUTH-004','AUTH-010'],
  'S-012': ['AUTH-002','AUTH-003','AUTH-004','AUTH-010'],
  'S-013': ['AUTH-003','AUTH-004','AUTH-002'],
  'S-014': ['AUTH-003','AUTH-004','AUTH-005'],
  'S-015': ['AUTH-003','AUTH-004','AUTH-008'],
  'S-016': ['AUTH-001','AUTH-002','AUTH-003'],
  'S-017': ['AUTH-001','AUTH-003'],
  'S-018': ['AUTH-006','AUTH-007','AUTH-002'],
  'S-019': ['AUTH-003','AUTH-002','AUTH-005'],
  'S-020': ['AUTH-003','AUTH-002','AUTH-008'],
  'S-001': ['AUTH-002','AUTH-012'], 'S-002': ['AUTH-002','AUTH-012'],
  'S-003': ['AUTH-002','AUTH-003'], 'S-004': ['AUTH-002','AUTH-012'],
  'S-005': ['AUTH-002','AUTH-006'], 'S-006': ['AUTH-002','AUTH-012'],
  'S-007': ['AUTH-002','AUTH-012'], 'S-008': ['AUTH-002','AUTH-012'],
  'S-009': ['AUTH-002','AUTH-006'], 'S-010': ['AUTH-002','AUTH-012'],
};

function authsForSegment(segCode: string, allAuths: Authority[]): Authority[] {
  const codes = SEG_AUTH_MAP[segCode] ?? ['AUTH-002', 'AUTH-012'];
  return allAuths.filter(a => codes.includes(a.code));
}

const TABS: Array<{ key: DocType; label: string; icon: ReactNode }> = [
  { key: 'domestic', label: 'Domestic Document Segment Rules', icon: MasterIcon.home(null) },
  { key: 'international', label: 'International Document Segment Rules', icon: MasterIcon.globe(null) },
];
const LIST_CATS: Array<{ key: keyof DocSelections; width: number }> = [
  { key: 'dd', width: 132 }, { key: 'kyc', width: 132 }, { key: 'tl', width: 132 }, { key: 'qc', width: 150 },
];
const typeOf = (r: SegRule): DocType => r.document_type ?? 'domestic';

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
type RuleFieldErrors = { seg?: string; reg?: string };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function DocCount({ sel }: { sel?: DocSel }) {
  const codes = Object.keys(sel ?? {});
  const mandatory = codes.filter(c => sel![c] === 'M').length;
  return (
    <MkStack>
      <MkCount
        value={codes.length}
        label={`${plural(codes.length, 'document')} · ${mandatory} mandatory`}
      />
      <MkLine>{codes.length ? `${mandatory} mandatory` : 'None'}</MkLine>
    </MkStack>
  );
}

export default function ClmDcpPage() {
  const toast = useToast();

  const [rows, setRows]       = useState<SegRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab]         = useState<DocType>('domestic');
  const [search, setSearch]   = useState('');
  const [page, setPage]       = useState(1);
  const [rpp, setRpp]         = useState(PER_PAGE);
  const [filterOpen, setFilterOpen] = useState(false);
  const [dcpFilters, setDcpFilters] = useState<MasterFilterValue>({});

  const [boot, setBoot]       = useState<Bootstrap | null>(null);
  const [editing, setEditing] = useState<SegRule | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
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
  const reload = () => {
    setLoading(true);
    Promise.all([
      api.get<{ status: boolean; data: SegRule[] }>('/clm/segment-rules'),
      api.get<{ status: boolean; data: Bootstrap }>('/clm/segment-rules/bootstrap'),
    ]).then(([r, b]) => {
      setRows(r.data.data ?? []);
      setBoot(b.data.data);
    }).catch(() => toast.error('Load failed', 'Could not load segment rules'))
      .finally(() => setLoading(false));
  };
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const segByCode = useMemo(() => new Map((boot?.segments ?? []).map(s => [s.code, s])), [boot]);
  const regOf = (r: SegRule) => segByCode.get(r.segment_code)?.regulatory_status ?? r.regulatory_status;
  const bcOf = (r: SegRule) => (segByCode.get(r.segment_code)?.buyer_consignee === 'allowed' ? 'allowed' : 'not_allowed');
  const ruleMatches = (r: SegRule, f: MasterFilterValue) =>
    (!f.type?.length || f.type.includes(typeOf(r)))
    && (!f.reg?.length || f.reg.includes(regOf(r)))
    && (!f.seg?.length || f.seg.includes(r.segment_code))
    && (!f.cc?.length || f.cc.includes(bcOf(r)));

  const docNameByCode = useMemo(() => {
    const m = new Map<string, string>();
    for (const list of [boot?.kyc, boot?.dd, boot?.tl, boot?.qc]) {
      for (const d of list ?? []) m.set(d.code.toLowerCase(), (d.title || d.name || '').toLowerCase());
    }
    return m;
  }, [boot]);

  const ruleHasDocMatching = (r: SegRule, s: string): boolean =>
    CAT_KEYS.some(c => Object.keys(r.doc_selections?.[c] ?? {}).some(code => {
      const lc = code.toLowerCase();
      return lc.includes(s) || (docNameByCode.get(lc) ?? '').includes(s);
    }));

  const typeCounts = useMemo(() => {
    const n: Record<DocType, number> = { domestic: 0, international: 0 };
    for (const r of rows) n[typeOf(r)]++;
    return n;
  }, [rows]);

  const filtered = useMemo(() => {
    let base = rows.filter(r => typeOf(r) === tab && ruleMatches(r, dcpFilters));
    if (search) {
      const s = search.toLowerCase();
      base = base.filter(r => {
        const segName = segByCode.get(r.segment_code)?.name ?? '';
        const regLabel = regOf(r) === 'highly' ? 'high regulatory' : 'low regulatory';
        return r.rule_code.toLowerCase().includes(s)
          || r.segment_code.toLowerCase().includes(s)
          || segName.toLowerCase().includes(s)
          || regLabel.includes(s)
          || ruleHasDocMatching(r, s);
      });
    }
    return base;
  }, [rows, tab, search, segByCode, dcpFilters]); // eslint-disable-line react-hooks/exhaustive-deps

  const filterOptions = useMemo((): ClmFilterOptions => {
    const segs = new Map<string, { label: string; reg: 'hi' | 'lo' }>();
    for (const r of rows) {
      const seg = segByCode.get(r.segment_code);
      segs.set(r.segment_code, { label: seg?.name ?? r.segment_code, reg: regOf(r) === 'highly' ? 'hi' : 'lo' });
    }
    const n = (pred: (r: SegRule) => boolean) => rows.filter(pred).length;
    return {
      total: rows.length,
      filters: {
        reg: [{ value: 'highly', label: 'High Regulatory' }, { value: 'less', label: 'Low Regulatory' }],
        seg: Array.from(segs.entries())
          .sort((a, b) => a[1].label.localeCompare(b[1].label))
          .map(([code, s]) => ({ value: code, label: s.label, seg: { code, reg: s.reg } })),
        cc: [{ value: 'allowed', label: 'Allowed' }, { value: 'not_allowed', label: 'Not Allowed' }],
      },
      quick_filters: [
        { key: 'type', value: 'domestic', label: 'Domestic Document Type', description: 'Rules for contracts inside India', count: n(r => typeOf(r) === 'domestic') },
        { key: 'type', value: 'international', label: 'International Document Type', description: 'Rules for cross-border contracts', count: n(r => typeOf(r) === 'international') },
        { key: 'cc', value: 'allowed', label: 'Customer ≠ Consignee: Allowed', description: 'Consignee can differ from the customer', count: n(r => bcOf(r) === 'allowed') },
        { key: 'cc', value: 'not_allowed', label: 'Customer ≠ Consignee: Not Allowed', description: 'Customer must be the consignee', count: n(r => bcOf(r) === 'not_allowed') },
      ],
    };
  }, [rows, segByCode]); // eslint-disable-line react-hooks/exhaustive-deps

  const dcpCount = DCP_FILTER_KEYS.reduce((t, k) => t + (dcpFilters[k]?.length ?? 0), 0);
  const narrowed = !!search || dcpCount > 0;
  const { slice, start, safePage } = paginate(filtered, page, rpp);

  const tabs = useMemo(() => TABS.map(t => ({ ...t, count: typeCounts[t.key] })), [typeCounts]);

  const openAdd = () => { setEditing(null); setModalOpen(true); };

  const columns: MasterColumn<SegRule>[] = [
    { key: 'sr', label: 'Sr. No', width: 72, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'seg', label: 'Segment', width: 340, grow: true, align: 'left',
      render: r => {
        const seg = segByCode.get(r.segment_code);
        const allowed = seg?.buyer_consignee === 'allowed';
        return (
          <MkEntity size="lg" icon={SR_ICON.grid} title={seg?.name ?? r.segment_code} maxChars={20} extra={<MkTag>{r.segment_code}</MkTag>}>
            <MkLine kv>
              <em>Customer ≠ Consignee:</em>
              <b className={allowed ? 'dcpl-cc is-ok' : 'dcpl-cc'}>{seg ? (allowed ? 'Allowed' : 'Not Allowed') : '—'}</b>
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
      render: r => <DocCount sel={r.doc_selections?.[key]} />,
    })),
    { key: 'act', label: 'Action', width: 96,
      render: r => (
        <MkActions>
          <MkAction icon={MasterIcon.edit()} label="Edit Segment Rule" onClick={() => { setEditing(r); setModalOpen(true); }} />
        </MkActions>
      ) },
  ];

  const onSave = async (form: { segment_code: string; regulatory_status: 'highly'|'less'; document_type: DocType; auths: string[]; doc_selections: DocSelections }, id?: number): Promise<RuleFieldErrors | void> => {
    try {
      if (id) { await api.put(`/clm/segment-rules/${id}`, form); toast.success('Updated', `${form.segment_code} rules saved`); }
      else    { await api.post('/clm/segment-rules', form);     toast.success('Added',   `${form.segment_code} rules created`); }
      bustAllMasterBundles();
      finishRuleSave();
    } catch (e: any) {
      if (e?.response?.status === 409) { toast.info('Already exists', e.response.data?.message ?? 'A rule already exists for this segment.'); reload(); return; }
      const fieldErrs = e?.response?.status === 422 ? e.response.data?.errors : undefined;
      const seg = fieldErrs?.segment_code?.[0];
      const reg = fieldErrs?.regulatory_status?.[0];
      if (seg || reg) return { seg, reg };
      toast.error('Save failed', e?.response?.data?.message ?? 'Could not save');
    }
  };

  const tabWord = tab === 'domestic' ? 'domestic' : 'international';

  return (
    <MasterPage className="dcpl">
      {modalOpen && <style>{CLM_CSS}</style>}

      <MasterHeader
        icon={ICO.hDcp}
        title="Document Control Panel"
        subtitle="Where all CLM masters converge — map documents, authorities, T&C and clauses to every contract execution."
        actions={<>
          <MasterBackButton />
          <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.8)}Add Segment Rule</MasterHeaderButton>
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
            placeholder="Search by segment, segment ID, rule ID or regulatory status..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            <ShimmerTable rows={Math.max(1, Math.min(rpp, slice.length || 8))} cols={columns.length} />
          ) : slice.length === 0 ? (
            <MasterListEmpty icon={MasterIcon.layers()}
              title={narrowed ? 'No segment rules match' : `No ${tabWord} segment rules yet`}>
              {narrowed
                ? <>Try a different search or clear the filters.</>
                : <>Use <MasterListEmptyAction onClick={openAdd}>Add Segment Rule</MasterListEmptyAction> to create the first rule.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={slice} rowKey={r => r.id || `seg-${r.segment_code}`} empty="" />
          )}
        </MasterScrollArea>
        <TableFooter unit={filtered.length === 1 ? 'segment rule' : 'segment rules'}
          total={filtered.length}
          page={safePage}
          pageSize={rpp}
          onPage={setPage}
          onPageSize={(n) => { setRpp(n); setPage(1); }}
          pageSizeOptions={[10, 25, 50]}
          loading={loading}
        />
      </MasterPanel>

      {modalOpen && boot && (
        <SegmentRuleModal
          prefillSegmentCode={prefillSegmentCode}
          existing={editing}
          existingRules={rows}
          boot={boot}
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
          applied={{ ...dcpFilters, type: [tab] }}
          countFor={(d) => rows.filter(r => ruleMatches(r, d)).length}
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
const CAT_NOUN: Record<keyof DocSelections, string> = { kyc: 'KYC Document', dd: 'DD Document', tl: 'Trade License', qc: 'QC Document' };
const authNamesOf = (d: DocItem) => (Array.isArray(d.authority_list) && d.authority_list.length
  ? d.authority_list
  : String(d.authority || d.issued_by || '').split(',').map(x => x.trim()).filter(Boolean));

function SrCheck({ on, indet, title, onClick }: { on: boolean; indet?: boolean; title: string; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={indet ? 'mixed' : on} aria-label={title}
      className={`dcp-cb${on || indet ? ' is-on' : ''}`} onClick={onClick}>
      {indet ? <i /> : MasterIcon.check(11, 3.2)}
    </button>
  );
}

const SR_DOC_TYPES = [{ value: 'domestic', label: 'Domestic' }, { value: 'international', label: 'International' }];
const SR_REGS = [{ value: 'highly', label: 'High Regulatory' }, { value: 'less', label: 'Low Regulatory' }];

function SegmentRuleModal(props: {
  existing: SegRule | null; existingRules: SegRule[]; boot: Bootstrap;
  onClose: () => void;
  onSave: (f: { segment_code: string; regulatory_status: 'highly'|'less'; document_type: DocType; auths: string[]; doc_selections: DocSelections }, ruleId?: number) => Promise<RuleFieldErrors | void>;
  prefillSegmentCode?: string | null;
}) {
  const { existing, existingRules, boot, onClose, onSave, prefillSegmentCode } = props;
  const toast = useToast();
  const [stage, setStage]     = useState<1 | 2>(1);
  const prefillSeg = prefillSegmentCode
    ? (boot.segments.find(sg => sg.code === prefillSegmentCode) ?? null)
    : null;
  const existingSeg = existing ? boot.segments.find(sg => sg.code === existing.segment_code) : undefined;
  const [reg, setReg]         = useState<'highly'|'less'|null>(existingSeg?.regulatory_status ?? existing?.regulatory_status ?? prefillSeg?.regulatory_status ?? null);
  const [docType, setDocType] = useState<DocType | null>(existing?.document_type ?? null);
  const [segCode, setSegCode] = useState(existing?.segment_code ?? prefillSeg?.code ?? '');
  const [docSel, setDocSel]   = useState<DocSelections>(existing?.doc_selections ?? {});
  const [activeCat, setActiveCat] = useState<keyof DocSelections>(SR_CATS[0].key);
  const [docSearch, setDocSearch] = useState<Record<string, string>>({});
  const [docPage, setDocPage] = useState(1);
  const [prevOpen, setPrevOpen] = useState(false);
  const [saving, setSaving]   = useState(false);
  const [authView, setAuthView] = useState<DocItem | null>(null);
  const [authList, setAuthList] = useState<ClmAuthority[]>([]);
  const authReq = useRef<Promise<void> | null>(null);
  const openAuthView = (d: DocItem) => {
    authReq.current ??= api.get<{ data: ClmAuthority[] }>('/clm/authorities', { params: { next_code: 0 } })
      .then(({ data }) => setAuthList(data.data ?? []))
      .catch(() => { authReq.current = null; });
    void authReq.current.then(() => setAuthView(d));
  };

  useSelectionLock();


  const matchedRule = useMemo(
    () => existingRules.find(r => r.id !== existing?.id && r.segment_code === segCode && r.document_type === docType) ?? null,
    [existingRules, segCode, existing?.id, docType]
  );
  const isEdit = !!existing || !!matchedRule;

  useEffect(() => {
    if (!existing && matchedRule) {
      setReg(boot.segments.find(sg => sg.code === matchedRule.segment_code)?.regulatory_status ?? matchedRule.regulatory_status);
      setDocSel(matchedRule.doc_selections ?? {});
    }
  }, [matchedRule, existing]);

  const ruledCodes = useMemo(
    () => new Set(existingRules.filter(r => r.id !== existing?.id && r.document_type === docType).map(r => r.segment_code)),
    [existingRules, existing?.id, docType]
  );
  const segments = useMemo(() => reg ? boot.segments.filter(s => s.regulatory_status === reg && !ruledCodes.has(s.code)) : [], [reg, boot.segments, ruledCodes]);
  const selSeg   = useMemo(() => boot.segments.find(s => s.code === segCode) ?? null, [segCode, boot.segments]);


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

  const catData: Record<keyof DocSelections, DocItem[]> = {
    kyc: boot.kyc, dd: boot.dd, tl: boot.tl, qc: boot.qc,
  };

  const activeQuery = (docSearch[activeCat] ?? '').trim().toLowerCase();
  const visibleDocs = useMemo(() => {
    const rows = catData[activeCat].map((d, i) => ({ d, srNo: i + 1 }));
    if (!activeQuery) return rows;
    return rows.filter(({ d }) => {
      const hay = [d.code, d.title, d.name, d.authority, d.issued_by]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(activeQuery);
    });
  }, [boot, activeCat, activeQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalSel = (cat: keyof DocSelections) => Object.values(docSel[cat] ?? {}).filter(Boolean).length;
  const mandCount = (cat: keyof DocSelections) => Object.values(docSel[cat] ?? {}).filter(v => v === 'M').length;
  const grandTotal = CAT_KEYS.reduce((sum, c) => sum + totalSel(c), 0);

  const allSel  = visibleDocs.length > 0 && visibleDocs.every(({ d }) => !!docSel[activeCat]?.[d.code]);
  const someSel = visibleDocs.some(({ d }) => !!docSel[activeCat]?.[d.code]);
  const cat = SR_CATS.find(c => c.key === activeCat) ?? SR_CATS[0];
  const segRules = existingRules.filter(r => r.segment_code === segCode && r.id !== existing?.id);
  const docPageSafe = Math.min(docPage, Math.max(1, Math.ceil(visibleDocs.length / SR_DOC_PAGE)));
  const docStart = (docPageSafe - 1) * SR_DOC_PAGE;
  const pagedDocs = visibleDocs.slice(docStart, docStart + SR_DOC_PAGE);

  type DocRow = (typeof visibleDocs)[number];
  const docColumns: MasterColumn<DocRow>[] = [
    { key: 'cb', width: 52,
      label: <SrCheck on={allSel} indet={someSel && !allSel} title={allSel ? 'Clear all' : 'Select all'} onClick={() => toggleAllDocs()} />,
      render: ({ d }) => {
        const sel = docSel[activeCat]?.[d.code];
        return <SrCheck on={!!sel} title={sel ? 'Remove' : 'Select'} onClick={() => setDocReq(activeCat, d.code, sel ? null : 'M')} />;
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
        return (
          <span className={`dcp-req${sel ? '' : ' is-dis'}`}>
            <button type="button" disabled={!sel} className={sel === 'M' ? 'is-on' : undefined} onClick={() => setDocReq(activeCat, d.code, 'M')}>
              {sel === 'M' && MasterIcon.check(10, 3)}Mandatory
            </button>
            <button type="button" disabled={!sel} className={sel === 'O' ? 'is-on' : undefined} onClick={() => setDocReq(activeCat, d.code, 'O')}>
              Optional
            </button>
          </span>
        );
      } },
  ];
  const toggleAllDocs = () => {
    setDocSel(prev => {
      const cat = activeCat;
      const next = { ...prev, [cat]: { ...(prev[cat] ?? {}) } };
      const every = visibleDocs.length > 0 && visibleDocs.every(({ d }) => !!next[cat]![d.code]);
      if (every) for (const { d } of visibleDocs) delete next[cat]![d.code];
      else for (const { d } of visibleDocs) { if (!next[cat]![d.code]) next[cat]![d.code] = 'M'; }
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
      const auths = authsForSegment(segCode, boot.authorities).map(a => a.code);
      const fieldErrs = await onSave(
        { segment_code: segCode, regulatory_status: reg, document_type: docType, auths, doc_selections: docSel },
        existing?.id ?? matchedRule?.id,
      );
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
            {SR_ICON.save}{isEdit ? 'Update Segment Rule' : 'Submit Segment Rule'} ({grandTotal})
          </MasterPopupButton>
        </>
      )}>
      <MasterStages className="clm-stages" steps={SR_STEPS} current={stage} reached={stage} onGoto={n => (n === 1 ? setStage(1) : goStage2())} />

        {stage === 1 ? (
          <>
            <MasterPopupCard icon={SR_ICON.grid} title="Segment & Regulatory Details" subInline
              sub="Document type, regulatory status & segment — segments are filtered by status">
              <MasterFormGrid cols={3}>
                <MasterField label="Document Type" required error={errors.type}>
                  <MasterSelectField value={docType ?? ''} invalid={!!errors.type}
                    placeholder="Select Document Type" options={SR_DOC_TYPES}
                    onChange={v => {
                      const t = v as DocType;
                      setDocType(t);
                      const ruledForType = new Set(existingRules.filter(r => r.id !== existing?.id && r.document_type === t).map(r => r.segment_code));
                      if (ruledForType.has(segCode)) setSegCode('');
                      clearErr('type');
                    }} />
                </MasterField>
                <MasterField label="Regulatory Status" required error={errors.reg}>
                  <MasterSelectField value={reg ?? ''} invalid={!!errors.reg} disabled={!docType}
                    placeholder={docType ? 'Select Regulatory Status' : 'Select Document Type First'} options={SR_REGS}
                    onChange={v => { setReg(v as 'highly' | 'less'); setSegCode(''); clearErr('reg'); }} />
                </MasterField>
                <MasterField label="Segment" required error={errors.seg}
                  badge={reg ? `${segments.length} available` : undefined}>
                  <MasterPicker single rowStatus keys noun="segment" menuMinWidth={600} rows={3} hideCount menuClassName="dcp-seg-menu"
                    disabled={!reg}
                    placeholder={reg ? `Select ${regLabel} Segment` : 'Select Regulatory Status First'}
                    searchPlaceholder="Search segment name or code"
                    groupTitle={`${regLabel} Segments · Segment Master`}
                    selected={segCode ? [segCode] : []}
                    options={segments.map(sg => ({
                      value: sg.code, title: sg.name, code: sg.code, icon: SR_ICON.grid,
                      meta: [{ text: `Customer ≠ Consignee: ${sg.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed'}` }],
                      status: { label: sg.regulatory_status === 'highly' ? 'High Regulatory' : 'Low Regulatory', ok: sg.regulatory_status !== 'highly' },
                    }))}
                    onChange={v => { setSegCode(v[0] ?? ''); clearErr('seg'); }} />
                </MasterField>
              </MasterFormGrid>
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
                  <MasterPrevCell label="Document Type" value={SR_DOC_TYPES.find(t => t.value === docType)?.label} />
                  <MasterPrevCell label="Regulatory Status" value={reg ? regLabel : ''} />
                  <MasterPrevCell label="Segment Name" value={selSeg?.name} />
                  <MasterPrevCell label="Segment Code" value={selSeg?.code} />
                  <MasterPrevCell label="Customer ≠ Consignee" value={selSeg ? (selSeg.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed') : ''} />
                  <MasterPrevCell label="Segment Status" value={selSeg ? ((selSeg.status ?? 'active').toLowerCase() === 'inactive' ? 'Inactive' : 'Active') : ''} />
                  <MasterPrevCell label="Rule Reference" value={ruleCode ?? 'New Segment Rule'} />
                  <MasterPrevCell label="Available Segments"
                    value={`${boot.segments.filter(sg => sg.regulatory_status === reg).length} ${regLabel.toLowerCase()} segments`} />
                  <MasterPrevCell label="Existing Rules for this Segment" full empty="None yet"
                    value={segRules.map(r => `${SR_DOC_TYPES.find(t => t.value === r.document_type)?.label ?? '—'} — ${r.rule_code}`).join(', ')} />
                </MasterPrevGroup>
              </MasterPrevStage>
            </MasterPrevSummary>

            <MasterSubTabs ariaLabel="Document categories" value={activeCat}
              onChange={k => { setActiveCat(k); setDocPage(1); }}
              tabs={SR_CATS.map(c => ({ key: c.key, label: c.tab, icon: c.icon, count: totalSel(c.key) || undefined }))} />

            <MasterPopupCard className="dcp-docs" icon={cat.icon} title={cat.title} subInline
              sub="Tick the documents this segment needs and mark each Mandatory or Optional"
              actions={<>
                <MasterPopupCount>
                  {totalSel(activeCat)} of {catData[activeCat].length} selected{totalSel(activeCat) > 0 ? ` · ${mandCount(activeCat)} mandatory` : ''}
                </MasterPopupCount>
              </>}>
              <MasterPopupSearch block value={docSearch[activeCat] ?? ''}
                placeholder={`Search ${CAT_LABELS[activeCat]} document name, code or authority...`}
                onChange={v => { setDocSearch(prev => ({ ...prev, [activeCat]: v })); setDocPage(1); }} />
              <MasterPopupTableBox>
                <MasterTable columns={docColumns} rows={pagedDocs} rowKey={r => r.d.id}
                  rowClassName={r => (docSel[activeCat]?.[r.d.code] ? 'is-sel' : undefined)}
                  empty={activeQuery
                    ? <MasterPopupEmpty title={`No ${CAT_LABELS[activeCat]} documents match`}>Try a different search.</MasterPopupEmpty>
                    : <MasterPopupEmpty title={`No active ${CAT_LABELS[activeCat]} documents`}>Add them in the {CAT_LABELS[activeCat]} master first.</MasterPopupEmpty>} />
              </MasterPopupTableBox>
              {visibleDocs.length > 0 && (
                <TableFooter plain total={visibleDocs.length} page={docPageSafe} pageSize={SR_DOC_PAGE} onPage={setDocPage} unit="documents" />
              )}
            </MasterPopupCard>
          </>
        )}
      {authView && (
        <ClmAuthListPopup code={authView.code} docName={String(authView.title || authView.name || '')} noun={CAT_NOUN[activeCat]}
          tokens={authNamesOf(authView)} authorities={authList} zIndex={1120} onClose={() => setAuthView(null)} />
      )}
    </MasterPopup>
  );
}


