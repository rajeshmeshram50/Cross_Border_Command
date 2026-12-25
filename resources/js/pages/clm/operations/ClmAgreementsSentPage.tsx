import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MasterPage, MasterHeader, MasterPanel, MasterToolbar, MasterTabs, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkSubLine, MkActions, MkAction,
  type MasterColumn,
} from '../../../components/master-kit';
import TableFooter from '../../../components/ui/TableFooter';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import api from '../../../api';
import { getEcho } from '../../../echo';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { PER_PAGE, paginate, clmApiProblem } from '../shared/clmShared';
import { ClmTableSkeleton } from '../shared/clmKitForm';
import { type AwsContract, type Clarification } from './clmOpsData';
import {
  IC, dashDate, saveBlob, useCtcLookups, useCtcExtras,
  CtcTypeCell, CtcPartyCell, CtcOrgCell, CtcTermCell, CtcApprovalBar, CtcCounterpartiesPopup, CtcApproversPopup, CtcDownloadMenu,
  type Approver, type Detail,
} from './ctcListKit';
import CtcClarificationDrawer, { type CtcNote } from './CtcClarificationDrawer';
import CtcViewPopup from './CtcViewPopup';
import './ctc.css';

type SentRow = AwsContract & {
  dbId: number; approver: string; clarifications: Clarification[]; notes?: CtcNote[]; rejReason?: string; expDate: string;
  approvers?: Approver[]; approvedCount?: number; approverCount?: number;
  type?: string; typeCode?: string; agreementTypeCode?: string | null; version?: number;
  /** ISO time the contract was sent for approval (IST offset). */
  submittedAt?: string | null;
  counterparties?: { code?: string | null; referredAs?: string | null }[];
  /** The counterparty declined to sign: the contract goes back for revision and re-approval. */
  declined?: boolean;
};
type TabKey = 'all' | 'ok' | 'p' | 'x';

const TABS: { key: TabKey; label: string; icon: ReactNode }[] = [
  { key: 'all', label: 'All Contracts', icon: IC.list },
  { key: 'ok', label: 'Approved Contracts', icon: IC.ok },
  { key: 'p', label: 'Approval Pending Contracts', icon: IC.clock },
  { key: 'x', label: 'Rejected / Unapproved Contracts', icon: IC.x },
];
const EMPTY_TITLE: Record<TabKey, string> = {
  all: 'No contracts yet',
  ok: 'No approved contracts yet',
  p: 'No approval pending contracts yet',
  x: 'No rejected / unapproved contracts yet',
};

const stateOf = (c: SentRow): Exclude<TabKey, 'all'> =>
  (c.status === 'rejected' || c.approval === 'rejected' ? 'x' : c.status === 'approved' ? 'ok' : 'p');
const signedByAll = (c: SentRow): boolean => !!c.cpSent && (c.cpTotal ?? 0) > 0 && c.cpSigned === c.cpTotal;
// Edit opens the contract form (all stages) until it is signed by all parties, as on Case to Case.
// Under review or approved, the form is view only: fields change only after a rejection or a counterparty decline.
type LockWhy = '' | 'signed';
const lockWhy = (c: SentRow): LockWhy => (!c.declined && signedByAll(c) ? 'signed' : '');
const LOCK_LABEL: Record<Exclude<LockWhy, ''>, string> = {
  signed: 'signed contracts are locked and cannot be edited',
};
const LOCK_TOAST: Record<Exclude<LockWhy, ''>, string> = {
  signed: 'It is signed by all parties. Signed contracts are locked.',
};
/** Why the form opens view only, for the Edit tooltip ('' when the fields can be changed). */
const viewOnlyWhy = (c: SentRow): string => (c.declined ? ''
  : stateOf(c) === 'ok' ? 'opens view only · internally approved'
  : stateOf(c) === 'p' ? 'opens view only while internal approval is pending · editable once rejected' : '');
const typeCodeOf = (c: SentRow): string | undefined => c.agreementTypeCode || c.typeCode || undefined;
/** "HH:mm" of the sent time, read from the ISO string so the browser timezone does not shift it. */
const sentTimeOf = (c: SentRow): string | undefined => /T(\d{2}:\d{2})/.exec(c.submittedAt ?? '')?.[1];
/** Notes go to the approvers only while their decision is pending. */
const canNote = (c: SentRow): boolean => stateOf(c) === 'p' && !c.declined;
const openClars = (c: SentRow): number => (c.clarifications ?? []).filter(x => !x.response).length;

export default function ClmAgreementsSentPage() {
  const toast = useToast();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [rows, setRows] = useState<SentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<TabKey>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rpp, setRpp] = useState(PER_PAGE);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<{ id: string; left: number; top: number } | null>(null);
  const [cpsFor, setCpsFor] = useState<SentRow | null>(null);
  const [apprFor, setApprFor] = useState<SentRow | null>(null);
  const [viewFor, setViewFor] = useState<SentRow | null>(null);
  const [clarId, setClarId] = useState<string | null>(null);
  const { typeCodes, basics } = useCtcLookups();

  const load = (quiet = false) => {
    if (!quiet) setLoading(true);
    api.get<{ data?: SentRow[] }>('/clm/ctc-contracts/sent')
      .then(({ data }) => setRows(data?.data ?? []))
      .catch((e) => { if (!quiet) { setRows([]); toast.error('Could not load agreements', clmApiProblem(e, 'Please refresh and try again.')); } })
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  useEffect(() => {
    const echo = getEcho();
    const cid = user?.client_id;
    const onFocus = () => load(true);
    window.addEventListener('focus', onFocus);
    let name: string | null = null;
    if (echo && cid) {
      name = `clm.approvals.${cid}`;
      echo.private(name).listen('.approval.updated', () => load(true));
    }
    return () => {
      window.removeEventListener('focus', onFocus);
      if (echo && name) echo.leave(name);
    };
  }, [user?.client_id]);

  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [menuFor]);

  const counts = useMemo(() => ({
    all: rows.length,
    ok: rows.filter(r => stateOf(r) === 'ok').length,
    p: rows.filter(r => stateOf(r) === 'p').length,
    x: rows.filter(r => stateOf(r) === 'x').length,
  }), [rows]);

  const q = search.trim().toLowerCase();
  // Newest sent first.
  const sorted = useMemo(() => [...rows].sort((a, b) => (Date.parse(b.submittedAt ?? '') || 0) - (Date.parse(a.submittedAt ?? '') || 0) || b.dbId - a.dbId), [rows]);
  const shown = useMemo(() => sorted.filter(r => {
    if (tab !== 'all' && stateOf(r) !== tab) return false;
    if (!q) return true;
    const type = r.type ?? basics[r.dbId]?.type;
    const hay = [r.id, r.title, type, typeCodeOf(r) || (type ? typeCodes[type.trim().toLowerCase()] : ''), r.org, ...(r.cpLabeled ?? r.cp ?? []),
      ...(r.counterparties ?? []).flatMap(c => [c.code, c.referredAs]), ...(r.approvers ?? []).map(a => a.name), r.approver]
      .filter(Boolean).join(' ').toLowerCase();
    return q.split(/\s+/).every(w => hay.includes(w));
  }), [sorted, tab, q, basics, typeCodes]);
  const pg = paginate(shown, page, rpp);

  const extra = useCtcExtras(pg.slice.map(r => r.dbId));

  const tabs = useMemo(() => TABS.map(t => ({ ...t, count: loading ? null : counts[t.key] })), [counts, loading]);

  const download = async (c: SentRow, fmt: 'PDF' | 'DOCX') => {
    setMenuFor(null);
    if (!c.dbId) { toast.error('Not available', 'This contract has no saved record yet.'); return; }
    if (busyId) return;
    setBusyId(c.id);
    const docx = fmt === 'DOCX';
    try {
      const { data } = await api.get<{ data?: Detail }>(`/clm/ctc-contracts/${c.dbId}`);
      const d = data?.data ?? {};
      if (!docx && d.signed_document_url && d.signature_request_id) {
        try {
          const f = await api.get<Blob>(`/clm/signature-requests/${d.signature_request_id}/download-file/0`, { responseType: 'blob' });
          saveBlob(f.data, `${c.id}-signed.pdf`);
          toast.success('Signed copy downloaded', c.id);
          return;
        } catch { window.open(d.signed_document_url, '_blank'); return; }
      }
      const vers = d.versions ?? [];
      const latest = vers.length ? Math.max(...vers.map(v => Number(v.v) || 0)) : 1;
      const f = await api.get<Blob>(`/clm/ctc-contracts/${c.dbId}/versions/${latest}/download${docx ? '?format=docx' : ''}`, { responseType: 'blob' });
      saveBlob(f.data, `${c.id}.${docx ? 'docx' : 'pdf'}`);
      toast.success('Download started', `${c.id} · ${docx ? 'Word' : 'PDF'}`);
    } catch (e) {
      toast.error('Download failed', clmApiProblem(e, `Could not download the ${docx ? 'Word' : 'PDF'} file.`));
    } finally {
      setBusyId(null);
    }
  };

  const respond = async (c: SentRow, text: string, target?: { id?: number }) => {
    try {
      // With a target, only that clarification is answered; without, every open one.
      await api.post(`/clm/ctc-contracts/${c.dbId}/respond`, { response: text, ...(target?.id ? { clarification_id: target.id } : {}) });
      toast.success('Clarification submitted', `Response sent to ${c.approver || 'the approver'}`);
      load(true);
    } catch (e) {
      toast.error('Could not submit', clmApiProblem(e));
      throw e;
    }
  };

  const note = async (c: SentRow, text: string) => {
    try {
      await api.post(`/clm/ctc-contracts/${c.dbId}/notes`, { text, audience: 'approvers' });
      toast.success('Note sent', 'Shared with all internal approvers.');
      load(true);
    } catch (e) {
      toast.error('Could not send note', clmApiProblem(e));
      throw e;
    }
  };

  const clarRow = rows.find(r => r.id === clarId) ?? null;
  const viewType = viewFor ? (viewFor.type ?? basics[viewFor.dbId]?.type ?? extra[viewFor.dbId]?.type) : undefined;
  const clarType = clarRow ? (clarRow.type ?? basics[clarRow.dbId]?.type ?? extra[clarRow.dbId]?.type) : undefined;

  const columns: MasterColumn<SentRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, align: 'left', render: (_r, i) => <MkSr n={pg.start + i + 1} /> },
    { key: 'code', label: 'CTC ID', width: 104,
      render: r => <MkCode code={r.id} date={dashDate(r.date)} dateTitle="Sent for internal approval on" /> },
    { key: 'title', label: 'Contract Title', width: 300, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={IC.doc} title={r.title || 'Untitled contract'} maxChars={34}>
          <MkSubLine icon={IC.send}>Sent {dashDate(r.date)}{(r.version ?? extra[r.dbId]?.version) ? ` · Contract V${r.version ?? extra[r.dbId]?.version}` : ''}</MkSubLine>
        </MkEntity>
      ) },
    { key: 'type', label: 'Agreement Type', width: 210, align: 'left',
      render: r => {
        const type = r.type ?? basics[r.dbId]?.type ?? extra[r.dbId]?.type;
        return <CtcTypeCell type={type} code={typeCodeOf(r) || (type ? typeCodes[type.trim().toLowerCase()] : undefined)} />;
      } },
    { key: 'cps', label: 'Counterparties', width: 280, align: 'left',
      render: r => <CtcPartyCell names={r.cp} labeled={r.cpLabeled} extra={extra[r.dbId]} onMore={() => setCpsFor(r)} /> },
    { key: 'org', label: 'Our Organization', width: 220, align: 'left', render: r => <CtcOrgCell org={r.org} /> },
    { key: 'term', label: 'Effective From & End Date', width: 190, render: r => <CtcTermCell from={r.effDate} to={r.endDate} /> },
    { key: 'appr', label: 'Internal Approval Status', width: 190,
      render: r => {
        const list = r.approvers ?? [];
        return (
          <CtcApprovalBar state={stateOf(r)}
            n={r.approverCount ?? list.length}
            ok={r.approvedCount ?? list.filter(a => String(a.status).toLowerCase() === 'approved').length}
            rej={list.filter(a => String(a.status).toLowerCase() === 'rejected').length}
            onOpen={() => setApprFor(r)} />
        );
      } },
    { key: 'act', label: 'Action', width: 200,
      render: r => {
        const why = lockWhy(r);
        const n = (r.clarifications ?? []).length;
        const wait = openClars(r);
        const editLabel = why
          ? `Edit CTC Contract · ${LOCK_LABEL[why]}`
          : r.declined ? 'Edit & Resend for Approval · declined by the counterparty' : viewOnlyWhy(r) ? `Edit CTC Contract · ${viewOnlyWhy(r)}` : 'Edit CTC Contract';
        // With no clarification, the drawer still opens while approval is pending, to share a note with the approvers.
        const noteOnly = !n && canNote(r);
        const clarLabel = n
          ? (wait ? `Share Response on Clarification · ${wait} awaiting your response` : `Share Response on Clarification · all ${n} responded`)
          : noteOnly ? 'Share a Note with Approvers · no clarifications raised' : 'Share Response on Clarification · no clarifications raised';
        return (
          <MkActions>
            <MkAction icon={why ? IC.lock : MasterIcon.edit()} label={editLabel} locked={!!why}
              onClick={() => {
                if (why) { toast.info(`${r.id} cannot be edited`, LOCK_TOAST[why]); return; }
                navigate(`/clm/case-to-case?edit=${r.dbId}&back=sent`);
              }} />
            <MkAction soft icon={MasterIcon.eye()} label="View Contract" onClick={() => setViewFor(r)} />
            <span className="aws-clar">
              <MkAction soft icon={IC.chat} label={clarLabel} disabled={!n && !noteOnly} onClick={() => setClarId(r.id)} />
              {wait > 0 && <em>{wait}</em>}
            </span>
            <span onClickCapture={(e) => {
              if (busyId) return;
              const b = e.currentTarget.getBoundingClientRect();
              setMenuFor(m => (m?.id === r.id ? null : { id: r.id, left: Math.max(8, Math.min(b.right - 250, window.innerWidth - 258)), top: b.bottom + 6 }));
            }}>
              <MkAction soft icon={MasterIcon.download()} label="Download Contract" busy={busyId === r.id} disabled={!!busyId && busyId !== r.id} onClick={() => {}} />
            </span>
          </MkActions>
        );
      } },
  ];

  const menuRow = menuFor ? rows.find(r => r.id === menuFor.id) : null;

  return (
    <MasterPage className="aws-kit" busy={busyId !== null}>
      <MasterHeader
        icon={IC.send}
        title="Agreements We Sent (For Internal Approval Only)"
        subtitle="Track every agreement sent to customers, suppliers & partners for review and signature."
        actions={<MasterBackButton />}
      />

      <MasterPanel>
        <MasterToolbar tabs={<MasterTabs tabs={tabs} value={tab} onChange={(k) => { setTab(k); setPage(1); }} ariaLabel="Contract approval status" />}>
          <MasterSearch
            name="agreements-sent-search"
            value={search}
            onSearch={(v) => { setSearch(v); setPage(1); }}
            placeholder="Search by CTC ID, title, counterparty or approver..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            <ClmTableSkeleton columns={columns} rows={8} />
          ) : shown.length === 0 ? (
            <MasterListEmpty icon={q ? IC.search : IC.send} title={q ? 'No contracts match your search' : EMPTY_TITLE[tab]}>
              {q
                ? <>Try a different CTC ID, title, agreement type, counterparty or approver.</>
                : <>Case to case contracts sent for internal approval will appear here.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={pg.slice} rowKey={r => `${r.id}-${r.dbId}`} empty="" />
          )}
        </MasterScrollArea>
        <TableFooter unit={shown.length === 1 ? 'contract' : 'contracts'}
          total={shown.length}
          page={pg.safePage}
          pageSize={rpp}
          onPage={setPage}
          onPageSize={(n) => { setRpp(n); setPage(1); }}
          pageSizeOptions={[10, 25, 50]}
          loading={loading}
        />
      </MasterPanel>

      {menuFor && menuRow && (
        <CtcDownloadMenu heading={`Download ${menuRow.id}`} left={menuFor.left} top={menuFor.top}
          onPdf={() => void download(menuRow, 'PDF')} onWord={() => void download(menuRow, 'DOCX')} onClose={() => setMenuFor(null)} />
      )}

      {cpsFor && <CtcCounterpartiesPopup code={cpsFor.id} title={cpsFor.title} dbId={cpsFor.dbId} names={cpsFor.cp} labeled={cpsFor.cpLabeled} onClose={() => setCpsFor(null)} />}
      {apprFor && <CtcApproversPopup code={apprFor.id} title={apprFor.title} sent={apprFor.date} sentTime={sentTimeOf(apprFor)} state={stateOf(apprFor)} approvers={apprFor.approvers ?? []} rejReason={apprFor.rejReason} onClose={() => setApprFor(null)} />}
      {viewFor && (
        <CtcViewPopup code={viewFor.id} title={viewFor.title} dbId={viewFor.dbId} type={viewType}
          typeCode={typeCodeOf(viewFor) || (viewType ? typeCodes[viewType.trim().toLowerCase()] : undefined)}
          from={viewFor.effDate} to={viewFor.endDate} org={viewFor.org} createdBy={viewFor.createdBy}
          onShare={() => { setClarId(viewFor.id); setViewFor(null); }}
          onEdit={lockWhy(viewFor) ? undefined : () => navigate(`/clm/case-to-case?edit=${viewFor.dbId}&back=sent`)}
          onClose={() => setViewFor(null)} />
      )}
      {clarRow && (
        <CtcClarificationDrawer mode="owner" code={clarRow.id} title={clarRow.title} state={stateOf(clarRow)}
          type={clarType} typeCode={typeCodeOf(clarRow) || (clarType ? typeCodes[clarType.trim().toLowerCase()] : undefined)}
          version={clarRow.version ?? extra[clarRow.dbId]?.version}
          counterparty={clarRow.cp?.[0]} moreCounterparties={Math.max(0, (clarRow.cp?.length ?? 0) - 1)} onMoreCounterparties={() => setCpsFor(clarRow)} referred={extra[clarRow.dbId]?.referred}
          from={clarRow.effDate} to={clarRow.endDate} sent={extra[clarRow.dbId]?.sentAt ?? clarRow.date}
          approvers={clarRow.approvers ?? []} createdBy={clarRow.createdBy} me={user?.name}
          clarifications={clarRow.clarifications ?? []} notes={clarRow.notes} canSend={openClars(clarRow) > 0}
          onSend={(t, target) => respond(clarRow, t, target)} onNote={canNote(clarRow) ? (t) => note(clarRow, t) : undefined} onView={() => setViewFor(clarRow)} onClose={() => setClarId(null)} />
      )}
    </MasterPage>
  );
}
