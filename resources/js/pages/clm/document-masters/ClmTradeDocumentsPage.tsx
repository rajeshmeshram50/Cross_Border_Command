import { Suspense, lazy, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { saveApiBlob } from '../../../utils/downloadFile';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterTabs, MasterSubTabs, MasterIcon,
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterMapCard, MasterFormGrid, MasterStagesSkeleton,
  MkSr, MkCode, MkEntity, MkClip, MkLine, MkLineSep, MkTag, MkPill, MkBadge, MkSwitch, MkActions, MkAction,
  type MasterColumn,
} from '../../../components/master-kit';
import { CLM_CSS, loadFailed, plural, clmDate } from '../shared/clmShared';
import ClmListPane from '../shared/ClmListPane';
import { Shimmer } from '../../../components/ui/Shimmer';
import TradeDocTypeModal, { TD_LIBRARY_URL, TD_NAMES_URL, nextSeqCode, nextTypeCode, tdShownCode, tdStoredSearch } from './TradeDocTypeModal';
import { PARTY_HINTS, PARTY_LABELS, PARTY_SUPPLIER_GROUPS } from './tradeDocParty';
import '../shared/clm-wizard.css';
import './trade-doc-wizard.css';
import './trade-documents.css';

const loadDraftModal = () => import('./ClmTradeDocumentDraftModal');
const ClmTradeDocumentDraftModal = lazy(loadDraftModal);

function DraftSkeleton({ code, onClose }: { code: string | null; onClose: () => void }) {
  const field = (key: number, className?: string) => (
    <div key={key} className={className ? `tdl-sk__f ${className}` : 'tdl-sk__f'}><Shimmer width={key % 2 ? '35%' : '45%'} height={10} /><Shimmer height={42} radius={12} /></div>
  );
  const line = (w1: number | string, w2: number | string) => (
    <div className="tdl-sk__f tdl-sk__grow"><Shimmer width={w1} height={11} /><Shimmer width={w2} height={9} /></div>
  );
  const card = (key: number, kind: 'c' | 's') => (
    <div key={key} className={`tdwz-card tdwz-card--${kind} tdl-sk__card`}><Shimmer width={32} height={32} radius={10} />{line('60%', '80%')}</div>
  );
  const section = (cards: number, kind: 'c' | 's', grid: string) => (
    <section className="tdwz-sec">
      <header className="tdwz-sec__hd"><Shimmer width={32} height={32} radius={10} />{line(110, 260)}</header>
      <div className={grid}>{Array.from({ length: cards }, (_, i) => card(i, kind))}</div>
    </section>
  );
  return (
    <MasterPopup size="form" width={1240} icon={ICON.lib} className="tdwz"
      title={code ? `Edit Trade Document · ${code}` : 'Draft New Trade Document'}
      sub="Step 1 of 2 · Document details & applicable parties"
      onClose={onClose}
      footerStart={<Shimmer width={260} height={30} radius={999} />}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary disabled>{MasterIcon.save()}Save &amp; Next{MasterIcon.chevronRight()}</MasterPopupButton>
      </>}>
      <MasterStagesSkeleton className="clm-stages" />
      <div className="tdl-sk" role="status" aria-label="Opening the editor">
        <MasterPopupCard icon={ICON.doc} title="Trade Document Details" subInline
          sub="Pick the trade document type, document type and segment — then name the draft">
          <MasterFormGrid cols={3}>
            {[0, 1, 2, 3, 4, 5].map(i => field(i))}
            {field(6, 'tdwz-span3')}
          </MasterFormGrid>
        </MasterPopupCard>
        <MasterPopupCard icon={ICON.users} title="Applicable Parties" subInline
          sub="Choose either the customer side or supplier categories — not both">
          <div className="tdwz-parties">
            {section(3, 'c', 'tdwz-cust')}
            {section(10, 's', 'tdwz-sup')}
          </div>
        </MasterPopupCard>
      </div>
    </MasterPopup>
  );
}

const LIST_VIEW = { view: 'list' } as const;
const DL_MENU_H = 150;
const SUPPLIER_TYPES = PARTY_SUPPLIER_GROUPS.reduce((n, g) => n + g.items.length, 0);

type TdName = { id: number; code: string; name: string; in_use?: number; status?: string; created_at?: string; creator?: { name?: string | null } | null; created_by_name?: string };
type TdLib = {
  id: number; code: string; name: string; title: string; doc_type: string; purpose: string; party: string;
  regulatory?: 'highly' | 'less'; segment?: string | null; file_path: string | null; content: string | null;
  is_signed?: boolean; status?: string; created_at?: string; creator?: { name?: string | null } | null; created_by_name?: string;
};
type Seg = { id: number; code: string; name: string; regulatory_status: 'highly' | 'less'; buyer_consignee?: 'allowed' | 'not_allowed' };
type Tab = 'types' | 'lib';
type Scope = 'domestic' | 'international';
type LibMeta = { scope_counts?: Partial<Record<Scope, number>> };
type RowStatus = 'active' | 'inactive';

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const ICON = {
  page: svg(<><path d="M12 2l8.66 5v10L12 22l-8.66-5V7z" /></>),
  type: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>),
  lib: svg(<><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>),
  doc: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  seg: svg(<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>),
  user: svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  home: svg(<><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>),
  users: svg(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  truck: svg(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>),
  globe: svg(<><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>),
  pdf: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M9 15h1.5a1.5 1.5 0 0 0 0-3H9v6" /></>),
  word: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><polyline points="8 12 9.5 18 12 14 14.5 18 16 12" /></>),
  shield: svg(<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />),
  filePlus: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="12" y1="12" x2="12" y2="18" /><line x1="9" y1="15" x2="15" y2="15" /></svg>,
};

const DL_ITEMS = [
  { kind: 'pdf', label: 'PDF Document', sub: 'Print-ready .pdf · A4', icon: ICON.pdf },
  { kind: 'docx', label: 'Word Document', sub: 'Editable .docx for MS Word', icon: ICON.word },
] as const;

const creatorOf = (r: { creator?: { name?: string | null } | null; created_by_name?: string }) => r.creator?.name || r.created_by_name || undefined;
const isInactive = (r: { status?: string }) => (r.status ?? 'active').toLowerCase() === 'inactive';

const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const splitList = (v?: string | null) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean);
const isSupplier = (v: string) => /^supplier/i.test(v);

const partyColumns = (sup: boolean) => (start: number): MasterColumn<string>[] => [
  { key: 'sr', label: 'Sr. No', width: 70, render: (_v, i) => <MkSr n={start + i + 1} /> },
  { key: 'party', label: sup ? 'Supplier Category' : 'Party', width: 360, grow: true, align: 'left', indent: true,
    render: v => (
      <MkEntity icon={isSupplier(v) ? ICON.truck : v === 'Consignee' ? ICON.home : ICON.user} title={PARTY_LABELS[v] ?? v} fit>
        {PARTY_HINTS[v] && <MkLine><MkClip text={PARTY_HINTS[v]} max={44} /></MkLine>}
      </MkEntity>
    ) },
  { key: 'side', label: 'Side', width: 140,
    render: v => {
      const sup = isSupplier(v);
      return <MkPill tone={sup ? 'teal' : v === 'Consignee' ? 'sky' : 'cyan'} dot>{sup ? 'Supplier' : 'Customer'} side</MkPill>;
    } },
];

const ByLine = ({ verb, name }: { verb: string; name?: string }) => (
  <MkLine teal icon={MasterIcon.user()}>{verb} by {name ? <MkClip text={name} max={22} /> : '—'}</MkLine>
);

export default function ClmTradeDocumentsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('types');
  const [names, setNames] = useState<TdName[]>([]);
  const [namesLoaded, setNamesLoaded] = useState(false);
  const [segments, setSegments] = useState<Seg[]>([]);
  const [libTotal, setLibTotal] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey(k => k + 1), []);
  const [typeForm, setTypeForm] = useState<{ row: TdName | null } | null>(null);
  const [draft, setDraft] = useState<{ row: TdLib | null } | null>(null);
  const [scope, setScope] = useState<Scope>('domestic');
  const libParams = useMemo(() => ({ ...LIST_VIEW, document_scope: scope }), [scope]);
  const [libCodes, setLibCodes] = useState<string[]>([]);
  const keepLibCodes = useCallback((rows: TdLib[]) => setLibCodes(rows.map(r => r.code)), []);

  useEffect(() => {
    const ctrl = new AbortController();
    api.get<{ data: TdName[] }>(TD_NAMES_URL, { signal: ctrl.signal })
      .then(r => { setNames(r.data.data ?? []); setNamesLoaded(true); })
      .catch(e => { if (!ctrl.signal.aborted) loadFailed(toast, 'trade document types', e); });
    api.get<{ total?: number; data?: TdLib[] }>(TD_LIBRARY_URL, { params: { ...LIST_VIEW, per_page: 1 }, signal: ctrl.signal })
      .then(r => {
        setLibTotal(Number(r.data.total ?? 0));
        const latest = r.data.data?.[0]?.code;
        if (latest) setLibCodes(codes => (codes.includes(latest) ? codes : [...codes, latest]));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const ctrl = new AbortController();
    api.get<{ data: Seg[] }>('/clm/segments', { params: { lite: 1 }, signal: ctrl.signal })
      .then(r => setSegments(r.data.data ?? []))
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  const nameByType = useMemo(() => new Map(names.map(n => [n.name.trim().toLowerCase(), n])), [names]);
  const segByName = useMemo(() => new Map(segments.map(s => [s.name.trim().toLowerCase(), s])), [segments]);

  const [statusNow, setStatusNow] = useState<Record<string, RowStatus>>({});
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const statusOf = (kind: Tab, r: { id: number; status?: string }): RowStatus =>
    statusNow[`${kind}:${r.id}`] ?? (isInactive(r) ? 'inactive' : 'active');
  const toggleStatus = async (kind: Tab, r: { id: number; code: string; status?: string }) => {
    if (actBusy) return;
    const key = `${kind}:${r.id}`;
    const next: RowStatus = statusOf(kind, r) === 'active' ? 'inactive' : 'active';
    const noun = kind === 'types' ? 'Trade document type' : 'Trade document';
    setStatusBusy(key);
    try {
      await api.put(`${kind === 'types' ? TD_NAMES_URL : TD_LIBRARY_URL}/${r.id}`, { status: next });
      setStatusNow(m => ({ ...m, [key]: next }));
      toast.success(`${noun} ${tdShownCode(r.code)} ${next === 'active' ? 'activated' : 'deactivated'}`);
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${tdShownCode(r.code)}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setStatusBusy(null);
    }
  };

  const saveType = async (name: string, id?: number) => {
    if (id) await api.put(`${TD_NAMES_URL}/${id}`, { name });
    else    await api.post(TD_NAMES_URL, { name });
    toast.success(id ? 'Trade document type updated' : 'Trade document type created', name);
    setTypeForm(null);
    if (!id) setTab('types');
    reload();
  };

  const [openingId, setOpeningId] = useState<number | null>(null);
  useEffect(() => {
    const warm = () => { void loadDraftModal(); };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(warm, 1500);
    return () => clearTimeout(id);
  }, []);

  const openNew = () => { void loadDraftModal(); setDraft({ row: null }); };
  const openEdit = async (r: TdLib) => {
    if (actBusy) return;
    void loadDraftModal();
    setOpeningId(r.id);
    try {
      const { data } = await api.get<{ data: TdLib }>(`${TD_LIBRARY_URL}/${r.id}`);
      setDraft({ row: data.data });
    } catch {
      toast.error('Could not open the document', 'Its content could not be loaded — please try again.');
    } finally {
      setOpeningId(null);
    }
  };

  const [partyView, setPartyView] = useState<TdLib | null>(null);
  const [dlMenu, setDlMenu] = useState<{ row: TdLib; top?: number; bottom?: number; right: number } | null>(null);
  const openDlMenu = (row: TdLib) => {
    if (actBusy) return;
    const b = (document.activeElement as HTMLElement | null)?.getBoundingClientRect();
    if (!b) return;
    const right = Math.max(8, window.innerWidth - b.right);
    setDlMenu(window.innerHeight - b.bottom < DL_MENU_H + 14
      ? { row, bottom: window.innerHeight - b.top + 6, right }
      : { row, top: b.bottom + 6, right });
  };
  useEffect(() => {
    if (!dlMenu) return;
    const close = () => setDlMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [dlMenu]);
  const [dl, setDl] = useState<{ id: number; kind: 'pdf' | 'docx' } | null>(null);
  const actBusy = openingId !== null || dl !== null || statusBusy !== null;
  const download = async (row: TdLib, kind: 'pdf' | 'docx') => {
    if (actBusy) return;
    setDl({ id: row.id, kind });
    try {
      const resp = await api.get(`${TD_LIBRARY_URL}/${row.id}/${kind === 'pdf' ? 'download-pdf' : 'download'}`, { responseType: 'blob' });
      await saveApiBlob(resp.data as Blob, `${row.code ? tdShownCode(row.code) : 'trade-document'}.${kind}`, kind);
    } catch (e: any) {
      let msg = typeof e?.message === 'string' && !e?.response ? e.message : 'Please try again.';
      const blob = e?.response?.data;
      if (blob instanceof Blob) { try { const j = JSON.parse(await blob.text()); if (j?.message) msg = j.message; } catch { /* keep msg */ } }
      toast.error('Download failed', msg);
    } finally {
      setDl(null);
    }
  };

  const tabs = (
    <MasterTabs<Tab>
      ariaLabel="Trade Documents"
      value={tab}
      onChange={setTab}
      tabs={[
        { key: 'types', label: 'Trade Document Types', icon: ICON.type, count: namesLoaded ? names.length : null },
        { key: 'lib', label: 'Trade Documents Library', icon: ICON.lib, count: libTotal },
      ]}
    />
  );

  const typeColumns = (start: number): MasterColumn<TdName>[] => [
    { key: 'sr', label: 'Sr. No', width: 64, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Type ID', width: 140, render: r => <MkCode code={r.code} date={clmDate(r.created_at)} /> },
    {
      key: 'type', label: 'Trade Document Type', width: 850, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={ICON.type} title={r.name} maxChars={60}>
          <ByLine verb="Created" name={creatorOf(r)} />
        </MkEntity>
      ),
    },
    {
      key: 'act', label: 'Action', width: 126,
      render: r => {
        return (
          <MkActions>
            <MkAction icon={MasterIcon.edit(null)} disabled={actBusy} label="Edit Trade Document Type" onClick={() => setTypeForm({ row: r })} />
            <MkSwitch on={statusOf('types', r) === 'active'} label={statusOf('types', r) === 'active' ? 'Active' : 'Inactive'}
              busy={statusBusy === `types:${r.id}`} disabled={actBusy} onClick={() => toggleStatus('types', r)} />
          </MkActions>
        );
      },
    },
  ];

  const libColumns = (start: number): MasterColumn<TdLib>[] => [
    { key: 'sr', label: 'Sr. No', width: 64, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Trade Document ID', width: 150, render: r => <MkCode code={tdShownCode(r.code)} date={clmDate(r.created_at)} /> },
    {
      key: 'title', label: 'Trade Document Title', width: 310, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={ICON.doc} title={r.title || 'Untitled document'} fit
          extra={<MkPill tone={r.is_signed ? 'green' : 'amber'} dot>{r.is_signed ? 'Used' : 'Draft'}</MkPill>}>
          <ByLine verb="Drafted" name={creatorOf(r)} />
        </MkEntity>
      ),
    },
    {
      key: 'type', label: 'Trade Document Type', width: 270, align: 'left',
      render: r => {
        const t = r.name ? nameByType.get(r.name.trim().toLowerCase()) : undefined;
        return (
          <MkEntity size="lg" icon={ICON.type} title={r.name || '—'} fit extra={t && <MkTag>{t.code}</MkTag>}>
            <MkLine teal icon={ICON.doc}>{plural(t?.in_use ?? 0, 'record')} of this type</MkLine>
          </MkEntity>
        );
      },
    },
    {
      key: 'seg', label: 'Segment', width: 300, grow: true, align: 'left',
      render: r => {
        const list = splitList(r.segment);
        const seg = list[0] ? segByName.get(list[0].toLowerCase()) : undefined;
        const high = (seg?.regulatory_status ?? r.regulatory) === 'highly';
        if (!list.length && !r.regulatory) return <span className="tdl-none">—</span>;
        return (
          <div className="tdl-seg">
            <MkEntity size="lg" icon={<>{ICON.seg}<i className={high ? 'tdl-seg__sh is-hi' : 'tdl-seg__sh'}>{ICON.shield}</i></>}
              title={list[0] ?? 'All segments'} maxChars={26}
              extra={<>{seg && <MkTag>{seg.code}</MkTag>}{list.length > 1 && <MkBadge title={list.join(', ')}>+{list.length - 1}</MkBadge>}</>}>
              <MkLine teal>
                <span className={high ? 'tdl-reg is-hi' : 'tdl-reg'}>{ICON.shield}{high ? 'High Regulatory' : 'Low Regulatory'}</span>
                {seg?.buyer_consignee && <><MkLineSep />{ICON.users}C≠C {seg.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed'}</>}
              </MkLine>
            </MkEntity>
          </div>
        );
      },
    },
    {
      key: 'party', label: 'Applicable Parties', width: 300, align: 'left',
      render: r => {
        const tokens = splitList(r.party);
        if (!tokens.length) return <span className="tdl-none">—</span>;
        const supplier = tokens.some(isSupplier);
        const customers = tokens.filter(t => !isSupplier(t));
        const both = !supplier && customers.length > 1;
        const labels = supplier ? tokens.filter(isSupplier).map(v => PARTY_LABELS[v] ?? v)
          : both ? ['Customer & Consignee'] : customers.map(v => PARTY_LABELS[v] ?? v);
        const side = supplier ? 'Supplier Side' : 'Customer Side';
        const tag = supplier
          ? labels.length >= SUPPLIER_TYPES ? `All ${SUPPLIER_TYPES} categories` : countOf(labels.length, 'category', 'categories')
          : both ? 'Both parties' : 'Single party';
        const icon = supplier ? ICON.truck : both ? ICON.users : customers[0] === 'Consignee' ? ICON.home : ICON.user;
        const shown = labels.slice(0, 2);
        return (
          <MkEntity size="lg" icon={icon} title={side} maxChars={20} extra={<MkTag>{tag}</MkTag>}>
            <MkLine teal icon={icon}>
              <MkClip text={shown.join(' · ')} max={30} />
              {labels.length > 2 && <MkBadge title={`View all ${labels.length} applicable parties`} onClick={() => setPartyView(r)}>+{labels.length - 2}</MkBadge>}
            </MkLine>
          </MkEntity>
        );
      },
    },
    {
      key: 'act', label: 'Action', width: 150,
      render: r => {
        const signed = !!r.is_signed;
        return (
          <MkActions>
            <MkAction icon={MasterIcon.edit(null)} locked={signed} busy={openingId === r.id} disabled={actBusy && openingId !== r.id}
              label={signed ? `${tdShownCode(r.code)} is signed — it can no longer be edited` : openingId === r.id ? 'Opening the draft…' : 'Edit Trade Document'}
              onClick={() => signed
                ? toast.warning('Signed document', `${r.title} (${tdShownCode(r.code)}) has already been signed, so it can no longer be edited.`)
                : void openEdit(r)} />
            <MkSwitch on={statusOf('lib', r) === 'active'} label={statusOf('lib', r) === 'active' ? 'Active' : 'Inactive'}
              busy={statusBusy === `lib:${r.id}`} disabled={actBusy} onClick={() => toggleStatus('lib', r)} />
            <MkAction soft icon={MasterIcon.download(null)} label="Download document draft (PDF / Word)"
              busy={dl?.id === r.id} disabled={actBusy && dl?.id !== r.id}
              onClick={() => openDlMenu(r)} />
          </MkActions>
        );
      },
    },
  ];

  return (
    <MasterPage>
      {draft && <style>{CLM_CSS}</style>}
      <MasterHeader
        icon={ICON.page}
        title="Trade Documents"
        subtitle="Maintain declarations, undertakings & trade papers required for shipments and contracts."
        actions={<>
          <MasterBackButton />
          <MasterHeaderButton onClick={() => setTypeForm({ row: null })}>{ICON.filePlus}Add Trade Document Type</MasterHeaderButton>
          <MasterHeaderButton onClick={openNew}>{MasterIcon.plus(13, 2.8)}Draft New Trade Document</MasterHeaderButton>
        </>}
      />

      {tab === 'types' ? (
        <ClmListPane<TdName>
          key="types"
          endpoint={TD_NAMES_URL}
          reloadKey={reloadKey}
          tabs={tabs}
          columns={typeColumns}
          isOff={r => statusOf('types', r) === 'inactive'}
          searchName="td-type-search"
          placeholder="Search by type ID, trade document type or created by..."
          unit={['trade document type', 'trade document types']}
          emptyIcon={ICON.type}
          addLabel="Add Trade Document Type"
        />
      ) : (
        <ClmListPane<TdLib>
          key="lib"
          endpoint={TD_LIBRARY_URL}
          params={libParams}
          reloadKey={reloadKey}
          tabs={tabs}
          subTabs={meta => {
            const counts = (meta as LibMeta).scope_counts;
            return (
              <MasterSubTabs<Scope>
                list
                ariaLabel="Trade document scope"
                value={scope}
                onChange={setScope}
                tabs={[
                  { key: 'domestic', label: 'Domestic Trade Documents', icon: ICON.home, count: counts?.domestic },
                  { key: 'international', label: 'International Trade Documents', icon: ICON.globe, count: counts?.international },
                ]}
              />
            );
          }}
          columns={libColumns}
          isOff={r => statusOf('lib', r) === 'inactive'}
          searchName="td-library-search"
          toSearch={tdStoredSearch}
          placeholder="Search by document ID, title, type, segment, party or purpose..."
          unit={[`${scope} trade document`, `${scope} trade documents`]}
          emptyIcon={scope === 'domestic' ? ICON.home : ICON.globe}
          addLabel="Draft New Trade Document"
          onFirstPage={keepLibCodes}
          onTotal={setLibTotal}
        />
      )}

      {typeForm && (
        <TradeDocTypeModal
          existing={typeForm.row}
          code={typeForm.row?.code ?? nextTypeCode(names)}
          names={names}
          onClose={() => setTypeForm(null)}
          onSave={name => saveType(name, typeForm.row?.id)}
        />
      )}

      {draft && (
        <Suspense fallback={<DraftSkeleton code={draft.row ? tdShownCode(draft.row.code) : null} onClose={() => setDraft(null)} />}>
          <ClmTradeDocumentDraftModal
            open
            existing={draft.row}
            names={names}
            nextCode={draft.row?.code ?? nextSeqCode(libCodes, 'TDL')}
            knownSegments={segments}
            onClose={() => setDraft(null)}
            onSaved={() => { setDraft(null); reload(); }}
            onNamesChanged={reload}
            defaultScope={draft.row ? undefined : tab === 'lib' ? scope : undefined}
          />
        </Suspense>
      )}

      {partyView && (() => {
        const tokens = splitList(partyView.party);
        const sup = tokens.some(isSupplier);
        return (
          <MasterPopup formHeader width={640} icon={ICON.users}
            title={`Applicable Parties · ${tdShownCode(partyView.code)}`}
            sub={`${partyView.title} — ${sup ? countOf(tokens.length, 'supplier category', 'supplier categories') : countOf(tokens.length, 'party', 'parties')}`}
            onClose={() => setPartyView(null)}
            footerStart={<MasterPopupNote icon={MasterIcon.info()}>Read-only · change from Edit Trade Document</MasterPopupNote>}
            footer={<MasterPopupButton primary onClick={() => setPartyView(null)}>Close</MasterPopupButton>}>
            <MasterMapCard icon={sup ? ICON.truck : ICON.users} cardTitle={sup ? 'Supplier Categories' : 'Customer Side Parties'}
              rows={tokens} rowKey={v => v} columns={partyColumns(sup)} searchable={false}
              unit={sup ? 'categories' : 'parties'} emptyTitle="No applicable parties" />
          </MasterPopup>
        );
      })()}

      {dlMenu && createPortal(
        <>
          <div className="tdl-dl-backdrop" onClick={() => setDlMenu(null)} />
          <div className="tdl-dl-menu" style={{ top: dlMenu.top, bottom: dlMenu.bottom, right: dlMenu.right }} role="menu">
            <div className="tdl-dl-menu__hd">Download document draft</div>
            {DL_ITEMS.map(it => (
              <button key={it.kind} type="button" role="menuitem" className="tdl-dl-item"
                onClick={() => { const row = dlMenu.row; setDlMenu(null); void download(row, it.kind); }}>
                <span className={`tdl-dl-item__ic is-${it.kind}`}>{it.icon}</span>
                <span className="tdl-dl-item__t"><b>{it.label}</b><small>{it.sub}</small></span>
              </button>
            ))}
          </div>
        </>,
        document.body,
      )}
    </MasterPage>
  );
}
