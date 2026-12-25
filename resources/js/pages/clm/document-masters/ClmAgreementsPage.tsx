import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { CLM_CSS, clmDate, loadFailed, plural } from '../shared/clmShared';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterTabs, MasterSubTabs, MasterIcon,
  MkSr, MkCode, MkEntity, MkClip, MkSwitch, MkActions, MkAction,
  type MasterColumn,
} from '../../../components/master-kit';
import ClmListPane from '../shared/ClmListPane';
import { CLM_ICON as ICON, ByLine, creatorOf, splitList, useClmRowStatus } from '../shared/clmMasterList';
import ClmDocTypeModal, { agShownCode, agStoredSearch, nextSeqCode, type ClmTypeForm } from './ClmDocTypeModal';
import {
  CLM_LIB_LIST, ClmDraftSkeleton, ClmLibPartyCell, ClmLibPartyPopup, ClmLibSegmentCell, ClmLibTitleCell, ClmLibTypeCell,
  SCOPE_WORD, useByName, useClmDownload, useClmSegments, type ClmLibMeta, type ClmLibScope,
} from './clmLibraryList';

type AgrType = {
  id: number; code: string; name: string; description: string; in_use?: number; status?: string;
  created_at?: string; creator?: { name?: string | null } | null; created_by_name?: string;
};
type AgrLib = {
  id: number; code: string; agreement_type: string; title: string; purpose?: string | null; party: string;
  regulatory: 'highly' | 'less'; signing: boolean; segment: string | null; document_scope?: ClmLibScope;
  agr_status: string; content?: string | null; is_signed?: boolean; in_use?: boolean; status?: string;
  created_at?: string; creator?: { name?: string | null } | null; created_by_name?: string;
};

const loadDraftModal = () => import('./ClmDocDraftModal');
const ClmDocDraftModal = lazy(loadDraftModal);

const TYPES_URL = '/clm/agreement-types';
const LIB_URL = '/clm/agreement-library';
type Tab = 'types' | 'lib';

const slugForFile = (s: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'agreement';

export default function ClmAgreementsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('types');
  const [types, setTypes] = useState<AgrType[]>([]);
  const [typesLoaded, setTypesLoaded] = useState(false);
  const [libTotal, setLibTotal] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey(k => k + 1), []);
  const [typeForm, setTypeForm] = useState<{ row: AgrType | null } | null>(null);
  const [wizard, setWizard] = useState<{ row: AgrLib | null } | null>(null);
  const [scope, setScope] = useState<ClmLibScope>('domestic');
  const libParams = useMemo(() => ({ ...CLM_LIB_LIST, document_scope: scope }), [scope]);
  const [libCodes, setLibCodes] = useState<string[]>([]);
  const keepLibCodes = useCallback((rows: AgrLib[]) => setLibCodes(rows.map(r => r.code)), []);
  const { segments, segByName, reloadSegments } = useClmSegments();
  const typeOf = useByName(types);

  useEffect(() => {
    const ctrl = new AbortController();
    api.get<{ data: AgrType[] }>(TYPES_URL, { signal: ctrl.signal })
      .then(r => { setTypes(r.data.data ?? []); setTypesLoaded(true); })
      .catch(e => { if (!ctrl.signal.aborted) loadFailed(toast, 'agreement types', e); });
    api.get<{ total?: number; data?: AgrLib[] }>(LIB_URL, { params: { ...CLM_LIB_LIST, per_page: 1 }, signal: ctrl.signal })
      .then(r => {
        setLibTotal(Number(r.data.total ?? 0));
        const latest = r.data.data?.[0]?.code;
        if (latest) setLibCodes(codes => (codes.includes(latest) ? codes : [...codes, latest]));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const { statusOf, toggle, busy: statusBusy } = useClmRowStatus<Tab>({
    url: kind => (kind === 'types' ? TYPES_URL : LIB_URL),
    noun: kind => (kind === 'types' ? 'Agreement type' : 'Agreement'),
    code: agShownCode,
    onChanged: (kind, id, next) => { if (kind === 'types') setTypes(ts => ts.map(t => (t.id === id ? { ...t, status: next } : t))); },
  });

  const saveType = async (form: ClmTypeForm, id?: number) => {
    if (id) await api.put(`${TYPES_URL}/${id}`, form);
    else    await api.post(TYPES_URL, form);
    toast.success(id ? 'Agreement type updated' : 'Agreement type created', form.name);
    setTypeForm(null);
    if (!id) setTab('types');
    reload();
  };

  const [openingId, setOpeningId] = useState<number | null>(null);
  const [partyView, setPartyView] = useState<AgrLib | null>(null);
  const dl = useClmDownload<AgrLib>({
    heading: 'Download agreement draft',
    url: (id, kind) => `${LIB_URL}/${id}/${kind === 'pdf' ? 'download-pdf' : 'download'}`,
    fileName: (row, kind) => `${agShownCode(row.code)}-${slugForFile(row.title)}.${kind}`,
  });
  const actBusy = openingId !== null || dl.busyId !== null || statusBusy !== null;
  const toggleStatus = (kind: Tab, r: { id: number; code: string; status?: string }) => { if (!actBusy) void toggle(kind, r); };

  useEffect(() => {
    const warm = () => { void loadDraftModal(); };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(warm, 1500);
    return () => clearTimeout(id);
  }, []);

  const openNew = () => { void loadDraftModal(); setWizard({ row: null }); };
  const openEdit = async (r: AgrLib) => {
    if (actBusy) return;
    void loadDraftModal();
    setOpeningId(r.id);
    try {
      const { data } = await api.get<{ data: AgrLib }>(`${LIB_URL}/${r.id}`);
      setWizard({ row: { ...r, ...data.data } });
    } catch (e: any) {
      toast.error('Could not open the agreement', e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setOpeningId(null);
    }
  };

  const knownSegments = useMemo(() => {
    const row = wizard?.row;
    const legacy = row
      ? splitList(row.segment).filter(name => !segByName.has(name.toLowerCase())).map(name => ({ name, regulatory_status: row.regulatory ?? 'less' }))
      : [];
    return [...segments, ...legacy];
  }, [segments, segByName, wizard]);

  const tabs = (
    <MasterTabs<Tab>
      ariaLabel="Agreements"
      value={tab}
      onChange={setTab}
      tabs={[
        { key: 'types', label: 'Agreement Types', icon: ICON.type, count: typesLoaded ? types.length : null },
        { key: 'lib', label: 'Agreement Library', icon: ICON.lib, count: libTotal },
      ]}
    />
  );

  const typeColumns = (start: number): MasterColumn<AgrType>[] => [
    { key: 'sr', label: 'Sr. No', width: 64, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Agreement ID', width: 140, render: r => <MkCode code={r.code} date={clmDate(r.created_at)} /> },
    {
      key: 'type', label: 'Agreement Type', width: 460, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={ICON.type} title={r.name} maxChars={48}>
          <ByLine verb="Created" name={creatorOf(r)} />
        </MkEntity>
      ),
    },
    {
      key: 'desc', label: 'Description', width: 420, grow: true, align: 'left',
      render: r => (r.description ? <MkClip text={r.description} max={96} /> : <span className="clp-none">—</span>),
    },
    {
      key: 'act', label: 'Action', width: 126,
      render: r => {
        const used = (r.in_use ?? 0) > 0;
        return (
          <MkActions>
            <MkAction icon={MasterIcon.edit(null, 2.3, { className: 'cdl-act-ico' })} locked={used} disabled={actBusy}
              label={used ? `${r.code} is used by ${plural(r.in_use ?? 0, 'agreement')} — it can no longer be edited` : 'Edit Agreement Type'}
              onClick={() => used
                ? toast.warning('Agreement type in use', `${r.name} (${r.code}) is used by ${plural(r.in_use ?? 0, 'agreement')}, so it can no longer be edited.`)
                : setTypeForm({ row: r })} />
            <MkSwitch on={statusOf('types', r) === 'active'} label={statusOf('types', r) === 'active' ? 'Active' : 'Inactive'}
              busy={statusBusy === `types:${r.id}`} disabled={actBusy} onClick={() => toggleStatus('types', r)} />
          </MkActions>
        );
      },
    },
  ];

  const libColumns = (start: number): MasterColumn<AgrLib>[] => [
    { key: 'sr', label: 'Sr. No', width: 52, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Agreement ID', width: 128, render: r => <MkCode code={agShownCode(r.code)} date={clmDate(r.created_at)} /> },
    {
      key: 'title', label: 'Agreement Title', width: 278, share: 22, align: 'left',
      render: r => <ClmLibTitleCell title={r.title || 'Untitled agreement'} used={!!(r.in_use || r.is_signed)} by={creatorOf(r)} />,
    },
    {
      key: 'type', label: 'Agreement Type', width: 230, share: 17, align: 'left',
      render: r => { const t = typeOf(r.agreement_type); return <ClmLibTypeCell name={r.agreement_type} code={t?.code} count={t?.in_use ?? 0} />; },
    },
    {
      key: 'seg', label: 'Segment', width: 230, grow: true, align: 'left',
      render: r => <ClmLibSegmentCell segment={r.segment} regulatory={r.regulatory} segByName={segByName} />,
    },
    {
      key: 'party', label: 'Applicable Parties', width: 260, share: 19, align: 'left',
      render: r => <ClmLibPartyCell party={r.party} onMore={() => setPartyView(r)} />,
    },
    {
      key: 'act', label: 'Action', width: 162,
      render: r => {
        const used = !!(r.in_use || r.is_signed);
        return (
          <MkActions>
            <MkAction icon={MasterIcon.edit(null, 2.3, { className: 'cdl-act-ico' })} locked={used} busy={openingId === r.id} disabled={actBusy && openingId !== r.id}
              label={used ? `${agShownCode(r.code)} is in use — it can no longer be edited` : openingId === r.id ? 'Opening the agreement…' : 'Edit Agreement'}
              onClick={() => used
                ? toast.warning('Agreement in use', `${r.title} (${agShownCode(r.code)}) is used by a live agreement, so it can no longer be edited.`)
                : void openEdit(r)} />
            <MkSwitch on={statusOf('lib', r) === 'active'} label={statusOf('lib', r) === 'active' ? 'Active' : 'Inactive'}
              busy={statusBusy === `lib:${r.id}`} disabled={actBusy} onClick={() => toggleStatus('lib', r)} />
            <MkAction soft icon={MasterIcon.download(null, 2.3, { className: 'cdl-act-ico' })} label="Download agreement draft (PDF / Word)"
              busy={dl.busyId === r.id} disabled={actBusy && dl.busyId !== r.id}
              onClick={() => { if (!actBusy) dl.open(r); }} />
          </MkActions>
        );
      },
    },
  ];

  return (
    <MasterPage className="clm-page cdl-page">
      {wizard && <style>{CLM_CSS}</style>}
      <MasterHeader
        icon={ICON.users}
        title="Agreements Master"
        subtitle="Manage agreement templates & masters used to draft and execute contracts with every party."
        actions={<>
          <MasterBackButton />
          <MasterHeaderButton onClick={() => setTypeForm({ row: null })}>{ICON.filePlus}Add Agreement Type</MasterHeaderButton>
          <MasterHeaderButton onClick={openNew}>{MasterIcon.plus(13, 2.8)}Draft New Agreement</MasterHeaderButton>
        </>}
      />

      {tab === 'types' ? (
        <ClmListPane<AgrType>
          key="types"
          endpoint={TYPES_URL}
          reloadKey={reloadKey}
          tabs={tabs}
          columns={typeColumns}
          isOff={r => statusOf('types', r) === 'inactive'}
          searchName="agm-type-search"
          placeholder="Search by agreement ID, agreement type, description or created by..."
          unit={['agreement type', 'agreement types']}
          emptyIcon={ICON.type}
          addLabel="Add Agreement Type"
          emptyLead="Agreement types will appear here once they are added."
          searchHint="Try another agreement ID, agreement type, description or created by, or clear the search."
        />
      ) : (
        <ClmListPane<AgrLib>
          key="lib"
          endpoint={LIB_URL}
          params={libParams}
          reloadKey={reloadKey}
          tabs={tabs}
          subTabs={meta => {
            const counts = (meta as ClmLibMeta).scope_counts;
            return (
              <MasterSubTabs<ClmLibScope>
                list
                ariaLabel="Agreement scope"
                value={scope}
                onChange={setScope}
                tabs={[
                  { key: 'domestic', label: 'Domestic Agreements', icon: ICON.home, count: counts?.domestic },
                  { key: 'international', label: 'International Agreements', icon: ICON.globe, count: counts?.international },
                ]}
              />
            );
          }}
          columns={libColumns}
          isOff={r => statusOf('lib', r) === 'inactive'}
          searchName="agm-library-search"
          toSearch={agStoredSearch}
          placeholder="Search by agreement ID, title, type, segment, party or purpose..."
          unit={[`${scope} agreement`, `${scope} agreements`]}
          emptyIcon={scope === 'domestic' ? ICON.home : ICON.globe}
          addLabel="Draft New Agreement"
          emptyLead={`${SCOPE_WORD[scope]} agreements will appear here once they are drafted.`}
          emptyTail={<> and choose <b>{SCOPE_WORD[scope]}</b> as the Document Type.</>}
          searchHint="Try another agreement ID, title, type, segment, party or purpose, or clear the search."
          onFirstPage={keepLibCodes}
        />
      )}

      {typeForm && (
        <ClmDocTypeModal
          kind="agreement"
          existing={typeForm.row}
          code={typeForm.row?.code ?? nextSeqCode(types.map(t => t.code), 'AT')}
          names={types}
          onClose={() => setTypeForm(null)}
          onSave={form => saveType(form, typeForm.row?.id)}
        />
      )}

      {wizard && (
        <Suspense fallback={<ClmDraftSkeleton kind="agreement" code={wizard.row ? agShownCode(wizard.row.code) : null} onClose={() => setWizard(null)} />}>
          <ClmDocDraftModal
            kind="agreement"
            open
            existing={wizard.row}
            names={types}
            nextCode={wizard.row?.code ?? nextSeqCode(libCodes, 'A')}
            knownSegments={knownSegments}
            onClose={() => setWizard(null)}
            onSaved={() => { setWizard(null); reload(); }}
            onNamesChanged={reload}
            onSegmentsChanged={reloadSegments}
            defaultScope={wizard.row ? undefined : tab === 'lib' ? scope : undefined}
          />
        </Suspense>
      )}

      {partyView && (
        <ClmLibPartyPopup code={agShownCode(partyView.code)} title={partyView.title} party={partyView.party}
          editLabel="Edit Agreement" onClose={() => setPartyView(null)} />
      )}

      {dl.node}
    </MasterPage>
  );
}
