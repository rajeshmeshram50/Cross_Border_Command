import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterTabs, MasterSubTabs, MasterIcon,
  MkSr, MkCode, MkEntity, MkSwitch, MkActions, MkAction,
  type MasterColumn,
} from '../../../components/master-kit';
import { CLM_CSS, loadFailed, clmDate } from '../shared/clmShared';
import ClmListPane from '../shared/ClmListPane';
import { CLM_ICON as ICON, ByLine, creatorOf, useClmRowStatus } from '../shared/clmMasterList';
import ClmDocTypeModal, { TD_LIBRARY_URL, TD_NAMES_URL, nextSeqCode, nextTypeCode, tdShownCode, tdStoredSearch } from './ClmDocTypeModal';
import {
  CLM_LIB_LIST, ClmDraftSkeleton, ClmLibPartyCell, ClmLibPartyPopup, ClmLibSegmentCell, ClmLibTitleCell, ClmLibTypeCell,
  SCOPE_WORD, useByName, useClmDownload, useClmSegments, type ClmLibMeta, type ClmLibScope,
} from './clmLibraryList';

const loadDraftModal = () => import('./ClmDocDraftModal');
const ClmDocDraftModal = lazy(loadDraftModal);

type TdName = { id: number; code: string; name: string; in_use?: number; status?: string; created_at?: string; creator?: { name?: string | null } | null; created_by_name?: string };
type TdLib = {
  id: number; code: string; name: string; title: string; doc_type: string; purpose: string; party: string;
  regulatory?: 'highly' | 'less'; segment?: string | null; file_path: string | null; content: string | null;
  is_signed?: boolean; status?: string; created_at?: string; creator?: { name?: string | null } | null; created_by_name?: string;
};
type Tab = 'types' | 'lib';

export default function ClmTradeDocumentsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('types');
  const [names, setNames] = useState<TdName[]>([]);
  const [namesLoaded, setNamesLoaded] = useState(false);
  const { segments, segByName, reloadSegments } = useClmSegments();
  const [libTotal, setLibTotal] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey(k => k + 1), []);
  const [typeForm, setTypeForm] = useState<{ row: TdName | null } | null>(null);
  const [draft, setDraft] = useState<{ row: TdLib | null } | null>(null);
  const [scope, setScope] = useState<ClmLibScope>('domestic');
  const libParams = useMemo(() => ({ ...CLM_LIB_LIST, document_scope: scope }), [scope]);
  const [libCodes, setLibCodes] = useState<string[]>([]);
  const keepLibCodes = useCallback((rows: TdLib[]) => setLibCodes(rows.map(r => r.code)), []);

  useEffect(() => {
    const ctrl = new AbortController();
    api.get<{ data: TdName[] }>(TD_NAMES_URL, { signal: ctrl.signal })
      .then(r => { setNames(r.data.data ?? []); setNamesLoaded(true); })
      .catch(e => { if (!ctrl.signal.aborted) loadFailed(toast, 'trade document types', e); });
    api.get<{ total?: number; data?: TdLib[] }>(TD_LIBRARY_URL, { params: { ...CLM_LIB_LIST, per_page: 1 }, signal: ctrl.signal })
      .then(r => {
        setLibTotal(Number(r.data.total ?? 0));
        const latest = r.data.data?.[0]?.code;
        if (latest) setLibCodes(codes => (codes.includes(latest) ? codes : [...codes, latest]));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const typeOf = useByName(names);

  const { statusOf, toggle, busy: statusBusy } = useClmRowStatus<Tab>({
    url: kind => (kind === 'types' ? TD_NAMES_URL : TD_LIBRARY_URL),
    noun: kind => (kind === 'types' ? 'Trade document type' : 'Trade document'),
    code: tdShownCode,
    onChanged: (kind, id, next) => { if (kind === 'types') setNames(ns => ns.map(n => (n.id === id ? { ...n, status: next } : n))); },
  });
  const toggleStatus = (kind: Tab, r: { id: number; code: string; status?: string }) => { if (!actBusy) void toggle(kind, r); };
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
  const dl = useClmDownload<TdLib>({
    heading: 'Download document draft',
    url: (id, kind) => `${TD_LIBRARY_URL}/${id}/${kind === 'pdf' ? 'download-pdf' : 'download'}`,
    fileName: (row, kind) => `${row.code ? tdShownCode(row.code) : 'trade-document'}.${kind}`,
  });
  const actBusy = openingId !== null || dl.busyId !== null || statusBusy !== null;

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
            <MkAction icon={MasterIcon.edit(null, 2.3, { className: 'cdl-act-ico' })} disabled={actBusy} label="Edit Trade Document Type" onClick={() => setTypeForm({ row: r })} />
            <MkSwitch on={statusOf('types', r) === 'active'} label={statusOf('types', r) === 'active' ? 'Active' : 'Inactive'}
              busy={statusBusy === `types:${r.id}`} disabled={actBusy} onClick={() => toggleStatus('types', r)} />
          </MkActions>
        );
      },
    },
  ];

  const libColumns = (start: number): MasterColumn<TdLib>[] => [
    { key: 'sr', label: 'Sr. No', width: 52, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Trade Document ID', width: 128, render: r => <MkCode code={tdShownCode(r.code)} date={clmDate(r.created_at)} /> },
    {
      key: 'title', label: 'Trade Document Title', width: 278, share: 20, align: 'left',
      render: r => <ClmLibTitleCell title={r.title || 'Untitled document'} used={!!r.is_signed} by={creatorOf(r)} />,
    },
    {
      key: 'type', label: 'Trade Document Type', width: 230, share: 17, align: 'left',
      render: r => { const t = typeOf(r.name); return <ClmLibTypeCell name={r.name} code={t?.code} count={t?.in_use ?? 0} />; },
    },
    {
      key: 'seg', label: 'Segment', width: 260, grow: true, align: 'left',
      render: r => <ClmLibSegmentCell segment={r.segment} regulatory={r.regulatory} segByName={segByName} />,
    },
    {
      key: 'party', label: 'Applicable Parties', width: 260, share: 19, align: 'left',
      render: r => <ClmLibPartyCell party={r.party} onMore={() => setPartyView(r)} />,
    },
    {
      key: 'act', label: 'Action', width: 162,
      render: r => {
        const signed = !!r.is_signed;
        return (
          <MkActions>
            <MkAction icon={MasterIcon.edit(null, 2.3, { className: 'cdl-act-ico' })} locked={signed} busy={openingId === r.id} disabled={actBusy && openingId !== r.id}
              label={signed ? `${tdShownCode(r.code)} is signed — it can no longer be edited` : openingId === r.id ? 'Opening the draft…' : 'Edit Trade Document'}
              onClick={() => signed
                ? toast.warning('Signed document', `${r.title} (${tdShownCode(r.code)}) has already been signed, so it can no longer be edited.`)
                : void openEdit(r)} />
            <MkSwitch on={statusOf('lib', r) === 'active'} label={statusOf('lib', r) === 'active' ? 'Active' : 'Inactive'}
              busy={statusBusy === `lib:${r.id}`} disabled={actBusy} onClick={() => toggleStatus('lib', r)} />
            <MkAction soft icon={MasterIcon.download(null, 2.3, { className: 'cdl-act-ico' })} label="Download document draft (PDF / Word)"
              busy={dl.busyId === r.id} disabled={actBusy && dl.busyId !== r.id}
              onClick={() => { if (!actBusy) dl.open(r); }} />
          </MkActions>
        );
      },
    },
  ];

  return (
    <MasterPage className="clm-page cdl-page">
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
          emptyLead="Trade document types will appear here once they are added."
          searchHint="Try another type ID, trade document type or created by, or clear the search."
        />
      ) : (
        <ClmListPane<TdLib>
          key="lib"
          endpoint={TD_LIBRARY_URL}
          params={libParams}
          reloadKey={reloadKey}
          tabs={tabs}
          subTabs={meta => {
            const counts = (meta as ClmLibMeta).scope_counts;
            return (
              <MasterSubTabs<ClmLibScope>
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
          emptyLead={`${SCOPE_WORD[scope]} trade documents will appear here once they are drafted.`}
          emptyTail={<> and choose <b>{SCOPE_WORD[scope]}</b> as the Document Type.</>}
          searchHint="Try another document ID, title, type, segment, party or purpose, or clear the search."
          onFirstPage={keepLibCodes}
        />
      )}

      {typeForm && (
        <ClmDocTypeModal
          kind="trade"
          existing={typeForm.row}
          code={typeForm.row?.code ?? nextTypeCode(names)}
          names={names}
          onClose={() => setTypeForm(null)}
          onSave={form => saveType(form.name, typeForm.row?.id)}
        />
      )}

      {draft && (
        <Suspense fallback={<ClmDraftSkeleton kind="trade" code={draft.row ? tdShownCode(draft.row.code) : null} onClose={() => setDraft(null)} />}>
          <ClmDocDraftModal
            kind="trade"
            open
            existing={draft.row}
            names={names}
            nextCode={draft.row?.code ?? nextSeqCode(libCodes, 'TDL')}
            knownSegments={segments}
            onClose={() => setDraft(null)}
            onSaved={() => { setDraft(null); reload(); }}
            onNamesChanged={reload}
            onSegmentsChanged={reloadSegments}
            defaultScope={draft.row ? undefined : tab === 'lib' ? scope : undefined}
          />
        </Suspense>
      )}

      {partyView && (
        <ClmLibPartyPopup code={tdShownCode(partyView.code)} title={partyView.title} party={partyView.party}
          editLabel="Edit Trade Document" onClose={() => setPartyView(null)} />
      )}

      {dl.node}
    </MasterPage>
  );
}
