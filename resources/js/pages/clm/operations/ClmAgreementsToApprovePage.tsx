import { useEffect, useMemo, useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { getEcho } from '../../../echo';
import api from '../../../api';
import { type AtaContract, PER_PAGE } from './clmOpsData';
import {
  MasterPage, MasterHeader, MasterPanel, MasterToolbar, MasterTabs, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkSubLine, MkActions, MkAction, MkPill,
  type MasterColumn,
} from '../../../components/master-kit';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import { ClmTableSkeleton } from '../shared/clmKitForm';
import { type CtcVersion } from './clmCtcModals';
import CtcVersionsPopup from './CtcVersionsPopup';
import CtcRejectPopup from './CtcRejectPopup';
import CtcDocPreview from './CtcDocPreview';
import {
  IC, dateSearchText, saveBlob, useCtcLookups, useCtcExtras,
  CtcTypeCell, CtcPartyCell, CtcOrgCell, CtcTermCell, CtcApprovalBar, CtcCounterpartiesPopup, CtcApproversPopup, CtcDownloadMenu,
  type CtcState, type DraftRound,
} from './ctcListKit';
import CtcClarificationDrawer, { type CtcNote, fetchCtcMessages, markCtcChatRead } from './CtcClarificationDrawer';
import './ctc.css';
import TableFooter from '../../../components/ui/TableFooter';
import { clmApiProblem, paginate } from '../shared/clmShared';

type AtaRow = AtaContract & {
  dbId: number; notes?: CtcNote[]; agreementTypeCode?: string | null;
  counterparties?: { code?: string | null; referredAs?: string | null }[];
  /** When it was last sent for approval (set again on every resend). */
  submittedAt?: string | null;
  /** The drafter's responses and notes not yet seen by me (Share Response badge). */
  unreadCount?: number;
};

const dateTimeParts = (s: string): { date: string; time: string } => {
  if (!s || s === '—') return { date: s || '—', time: '' };
  const p = s.trim().split(/\s+/);
  const date = p.slice(0, 3).join('-');
  let time = '';
  if (p[3] && /^\d{1,2}:\d{2}/.test(p[3])) {
    const [hh, mm] = p[3].split(':');
    let h = parseInt(hh, 10);
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    time = `${h}:${mm} ${ap}`;
  }
  return { date, time };
};


type AtaTab = 'all' | 'ok' | 'p' | 'x';
const ATA_TABS: { key: AtaTab; label: string; icon: React.ReactNode }[] = [
  { key: 'all', label: 'All Contracts', icon: IC.list },
  { key: 'ok', label: 'Approved Contracts', icon: IC.ok },
  { key: 'p', label: 'Pending Approval', icon: IC.clock },
  { key: 'x', label: 'Rejected Contracts', icon: IC.x },
];
const ATA_EMPTY: Record<AtaTab, string> = {
  all: 'No contracts yet',
  ok: 'No approved contracts yet',
  p: 'No pending approval yet',
  x: 'No rejected contracts yet',
};
const myTab = (r: AtaRow): Exclude<AtaTab, 'all'> => (r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'x' : 'p');
const barState = (r: AtaRow): CtcState => {
  const list = r.approvers ?? [];
  const has = (s: string) => list.some(a => String(a.status).toLowerCase() === s);
  if (has('rejected') || r.status === 'rejected') return 'x';
  if (list.length > 0 && list.every(a => String(a.status).toLowerCase() === 'approved')) return 'ok';
  return r.status === 'clarification' ? 'c' : 'p';
};
const norm = (s?: string | null) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const rejectedBy = (r: AtaRow, me?: string | null): string | null => {
  if (r.status !== 'rejected') return null;
  const who = (r.approvers ?? []).find(a => String(a.status).toLowerCase() === 'rejected');
  return who && me && norm(who.name) !== norm(me) ? who.name : null;
};
type Me = { name?: string | null; email?: string | null } | null | undefined;
/** A clarification I raised: matched by email, by name when it has no email (same as the backend). */
const raisedByMe = (c: { by?: string | null; by_email?: string | null }, me: Me): boolean => {
  const byEmail = norm(c.by_email);
  if (byEmail) return !!me?.email && byEmail === norm(me.email);
  return !!me?.name && norm(c.by) === norm(me.name);
};
const myLine = (r: AtaRow, me: Me): [string, CtcState] => {
  if (r.status === 'approved') return ['Approved by you', 'ok'];
  if (r.status === 'rejected') { const by = rejectedBy(r, me?.name); return [by ? `Rejected by ${by}` : 'Rejected by you', 'x']; }
  if (r.status === 'clarification') {
    const mine = (r.clarifications ?? []).filter(c => raisedByMe(c, me));
    return [mine.some(c => c.response && !c.resolved) ? 'Response received' : 'Awaiting response', 'c'];
  }
  return ['Awaiting your approval', 'p'];
};
/** My decision under the approval bar: a master kit pill, same style as the Case to Case list labels. */
const MY_TONE: Partial<Record<CtcState, 'green' | 'red' | 'sky' | 'cyan'>> = { ok: 'green', x: 'red', c: 'sky', p: 'cyan' };
/** The chip in the Approve / Reject popups (prototype wording). */
const decideLine = (r: AtaRow, me: Me): [string, CtcState] => (r.status === 'clarification' ? ['Clarification raised', 'c'] : myLine(r, me));

export default function ClmAgreementsToApprovePage() {
  const toast = useToast();
  const { user } = useAuth();
  const [tab, setTab]   = useState<AtaTab>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rpp, setRpp] = useState(PER_PAGE);
  const { typeCodes, basics } = useCtcLookups();
  const [menuFor, setMenuFor] = useState<{ id: string; left: number; top: number } | null>(null);
  const [cpsFor, setCpsFor] = useState<AtaRow | null>(null);
  const [apprFor, setApprFor] = useState<AtaRow | null>(null);
  const [verFor, setVerFor] = useState<{ code: string; dbId: number; versions: CtcVersion[]; rounds: DraftRound[]; by: string } | null>(null);
  const [verBusy, setVerBusy] = useState<string | null>(null);
  const [clarId, setClarId] = useState<string | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [ata, setAta]   = useState<AtaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const load = (quiet = false) => {
    if (!quiet) setLoading(true);
    api.get('/clm/ctc-contracts/to-approve')
      .then(r => setAta(r.data?.data ?? []))
      .catch(() => { if (!quiet) { setAta([]); toast.error('Could not load agreements', 'Please refresh and try again.'); } })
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
  const clarRow = ata.find(c => c.id === clarId) ?? null;

  /* Share Response: the button shows its loader while the chat's first page loads, then the drawer opens with it
     (if the fetch fails the drawer still opens and loads the chat itself). */
  const [clarBusy, setClarBusy] = useState<string | null>(null);
  const [clarPre, setClarPre] = useState<unknown>(undefined);
  // Opening the chat marks it read: the badge (unreadCount) clears until a new message comes.
  const seen = (r: { dbId?: number } | null | undefined) => {
    if (!r?.dbId) return;
    const id = r.dbId;
    setAta(p => p.map(x => (x.dbId === id ? { ...x, unreadCount: 0 } : x)));
    void markCtcChatRead(id).catch(() => { /* the count stays until the next list load */ });
  };
  const unseenOf = (r: { unreadCount?: number }) => r.unreadCount ?? 0;
  const openClar = async (r: { id: string; dbId?: number }) => {
    if (clarBusy) return;
    if (!r.dbId) { setClarPre(undefined); setClarId(r.id); return; }
    setClarBusy(r.id);
    let pre: unknown;
    try { pre = await fetchCtcMessages(r.dbId); } catch { pre = undefined; }
    setClarPre(pre);
    setClarId(r.id);
    setClarBusy(null);
    seen(r);
  };
  const closeClar = () => { seen(clarRow); setClarId(null); setClarPre(undefined); };
  const rejectRow = ata.find(c => c.id === rejectId) ?? null;
  const approveRow = ata.find(c => c.id === approveId) ?? null;
  const reviewContract = ata.find(c => c.id === reviewId) || null;

  const [dlId, setDlId] = useState<string | null>(null);
  const downloadCtcPdf = async (id: string) => {
    const row = ata.find(c => c.id === id); if (!row?.dbId || dlId) return;
    setDlId(id);
    try {
      let blob: Blob;
      try {
        const res = await api.post('/clm/signature-requests/ctc-preview', { contract_id: row.dbId }, { responseType: 'blob' });
        blob = res.data as Blob;
      } catch {
        const meta = await api.get(`/clm/ctc-contracts/${row.dbId}`);
        const r = (meta.data?.data ?? meta.data ?? {}) as Record<string, unknown>;
        const versions = (Array.isArray(r.versions) ? r.versions : []) as { v?: number }[];
        const latestV = versions.length ? Math.max(...versions.map(v => Number(v.v) || 0)) : 1;
        const res2 = await api.get(`/clm/ctc-contracts/${row.dbId}/versions/${latestV}/download`, { responseType: 'blob' });
        blob = res2.data as Blob;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${row.id || 'agreement'}.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e: any) {
      toast.error('Download failed', e?.response?.data?.message ?? 'Could not download the agreement.');
    } finally {
      setDlId(null);
    }
  };

  const downloadWord = async (row: AtaRow) => {
    if (!row.dbId || dlId) return;
    setDlId(row.id);
    try {
      const meta = await api.get<{ data?: { versions?: { v?: number }[] } }>(`/clm/ctc-contracts/${row.dbId}`);
      const vers = meta.data?.data?.versions ?? [];
      const latest = vers.length ? Math.max(...vers.map(v => Number(v.v) || 0)) : 1;
      const res = await api.get<Blob>(`/clm/ctc-contracts/${row.dbId}/versions/${latest}/download?format=docx`, { responseType: 'blob' });
      saveBlob(res.data, `${row.id || 'agreement'}.docx`);
    } catch (e) {
      toast.error('Download failed', clmApiProblem(e, 'Could not download the Word file.'));
    } finally {
      setDlId(null);
    }
  };
  const openVersions = async (row: AtaRow) => {
    if (!row.dbId || verBusy) return;
    setVerBusy(row.id);
    try {
      const res = await api.get<{ data?: { code?: string; versions?: CtcVersion[]; draft_rounds?: DraftRound[]; created_by_name?: string | null } }>(`/clm/ctc-contracts/${row.dbId}`);
      const d = res.data?.data;
      setVerFor({ code: String(d?.code ?? row.id), dbId: row.dbId, versions: d?.versions ?? [], rounds: d?.draft_rounds ?? [], by: String(d?.created_by_name ?? '') });
    } catch (e) {
      toast.error('Could not load', clmApiProblem(e, 'Failed to fetch the version history.'));
    } finally {
      setVerBusy(null);
    }
  };

  const doApprove = async (row: AtaRow, remark: string) => {
    if (!row.dbId) return;
    try {
      await api.post(`/clm/ctc-contracts/${row.dbId}/approve`, remark ? { remark } : {});
    } catch (e: any) {
      const err = e?.response?.data;
      throw new Error(err?.errors?.remark?.[0] || err?.message || 'Could not approve. Please try again.');
    }
    toast.success('Agreement approved', 'Approved successfully');
    setApproveId(null); setReviewId(null);
    load();
  };
  const raise = async (row: AtaRow, text: string, followUp?: { n: number; id?: number }) => {
    try {
      // The link is sent as follow_up_of (the clarification's id); the text stays plain.
      await api.post(`/clm/ctc-contracts/${row.dbId}/clarify`, followUp?.id
        ? { query: text, follow_up_of: followUp.id }
        : followUp ? { query: `Follow-up on #${followUp.n}: ${text}` } : { query: text });
      toast.info(followUp ? `Follow-up sent on clarification #${followUp.n}` : 'Clarification raised', 'Sent to initiator');
      const r = await api.get('/clm/ctc-contracts/to-approve');
      setAta(r.data?.data ?? []);
    } catch (e: any) {
      const err = e?.response?.data;
      toast.error('Could not raise clarification', err?.errors?.query?.[0] || err?.message || 'Please try again.');
      throw e;
    }
  };
  const resolveClar = async (row: AtaRow, cid: number) => {
    try {
      await api.post(`/clm/ctc-contracts/${row.dbId}/clarifications/${cid}/resolve`, { resolved: true });
      toast.success('Marked as resolved', 'The drafter’s response is marked as seen.');
      const r = await api.get('/clm/ctc-contracts/to-approve');
      setAta(r.data?.data ?? []);
    } catch (e) {
      toast.error('Could not resolve', clmApiProblem(e, 'Please try again.'));
      throw e;
    }
  };
  const reject = async (row: AtaRow, reason: string) => {
    try {
      await api.post(`/clm/ctc-contracts/${row.dbId}/reject`, { reason });
    } catch (e: any) {
      const err = e?.response?.data;
      throw new Error(err?.errors?.reason?.[0] || err?.message || 'Could not reject. Please try again.');
    }
    toast.error('Agreement rejected', 'Sent back to initiator');
    setRejectId(null); setReviewId(null);
    load();
  };

  const q = search.trim().toLowerCase();
  const infoOf = (r: AtaRow) => {
    const b = basics[r.dbId], x = extra[r.dbId];
    const type = b?.type && b.type !== '—' ? b.type : x?.type;
    return {
      type,
      typeCode: type ? typeCodes[type.trim().toLowerCase()] : undefined,
      names: b?.cp?.length ? b.cp : x?.names,
      labeled: b?.cpLabeled?.length ? b.cpLabeled : x?.labeled,
      org: b?.org && b.org !== '—' ? b.org : x?.org,
      from: b?.effDate && b.effDate !== '—' ? b.effDate : x?.effDate,
      to: b?.endDate && b.endDate !== '—' ? b.endDate : (x?.endDate ?? r.expDate),
    };
  };
  /* Search first, then the tab: the tab counts are of the rows that match the search (as the CTC list counts). */
  // Latest first: the contract most recently sent (or resent) for approval is on the first row.
  const sorted = useMemo(() => [...ata].sort((a, b) => (Date.parse(b.submittedAt ?? '') || 0) - (Date.parse(a.submittedAt ?? '') || 0) || b.dbId - a.dbId), [ata]);
  const matched = useMemo(() => sorted.filter(r => {
    if (!q) return true;
    const b = basics[r.dbId];
    const hay = [r.id, r.title, r.createdBy, r.approver, b?.type, r.agreementTypeCode || (b?.type ? typeCodes[b.type.trim().toLowerCase()] : ''), b?.org,
      ...(b?.cpLabeled ?? b?.cp ?? []), ...(r.counterparties ?? []).flatMap(c => [c.code, c.referredAs]), ...(r.approvers ?? []).map(a => a.name), dateSearchText(r.date), r.rejReason]
      .filter(Boolean).join(' ').toLowerCase();
    return q.split(/\s+/).every(w => hay.includes(w));
  }), [sorted, q, basics, typeCodes]);
  const shown = useMemo(() => (tab === 'all' ? matched : matched.filter(r => myTab(r) === tab)), [matched, tab]);
  const pg = paginate(shown, page, rpp);
  const extra = useCtcExtras(pg.slice.map(r => r.dbId));
  const tabs = useMemo(() => ATA_TABS.map(x => ({ ...x, count: loading ? null : (x.key === 'all' ? matched.length : matched.filter(r => myTab(r) === x.key).length) })), [matched, loading]);

  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [menuFor]);

  const columns: MasterColumn<AtaRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 58, align: 'left', render: (_r, i) => <MkSr n={pg.start + i + 1} /> },
    { key: 'code', label: 'CTC ID', width: 129,
      render: r => (
        <span className="ata-idc">
          <MkCode code={r.id} date={dateTimeParts(r.date).date} dateTitle="Sent to you for internal approval on" />
          {extra[r.dbId]?.version && (() => {
            const x = extra[r.dbId];
            const round = x.round ?? 1, rej = x.rejectedRounds ?? 0;
            return (
              <span className="ata-rd" title={`Approval round ${round}${rej ? ` · ${rej} earlier round${rej === 1 ? '' : 's'} rejected` : ' · first round'} · version V${x.version} under review`}>
                {IC.round}Round {round}<i />V{x.version}
              </span>
            );
          })()}
        </span>
      ) },
    { key: 'title', label: 'Contract Title', width: 304, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={IC.doc} title={r.title || 'Untitled contract'} maxChars={34}>
          <MkSubLine icon={IC.inbox}>From {r.createdBy || '—'} · {dateTimeParts(r.date).date}</MkSubLine>
        </MkEntity>
      ) },
    { key: 'type', label: 'Agreement Type', width: 174, align: 'left',
      render: r => { const i = infoOf(r); return <CtcTypeCell type={i.type} code={i.typeCode} />; } },
    { key: 'cps', label: 'Counterparties', width: 294, align: 'left',
      render: r => { const i = infoOf(r); return <CtcPartyCell names={i.names} labeled={i.labeled} extra={extra[r.dbId]} onMore={() => setCpsFor(r)} />; } },
    { key: 'org', label: 'Our Organization', width: 257, align: 'left', render: r => <CtcOrgCell org={infoOf(r).org} /> },
    { key: 'term', label: 'Effective From & End Date', width: 191,
      render: r => { const i = infoOf(r); return <CtcTermCell from={i.from} to={i.to} />; } },
    { key: 'appr', label: 'Internal Approval Status', width: 190,
      render: r => {
        const list = r.approvers ?? [];
        const my = myLine(r, user);
        return (
          <span className="ata-stc">
            <CtcApprovalBar state={barState(r)} n={list.length}
              ok={list.filter(a => String(a.status).toLowerCase() === 'approved').length}
              rej={list.filter(a => String(a.status).toLowerCase() === 'rejected').length}
              onOpen={() => setApprFor(r)} />
            <MkPill tone={MY_TONE[my[1]] ?? 'cyan'} dot>{my[0]}</MkPill>
          </span>
        );
      } },
    { key: 'act', label: 'Action', width: 269,
      render: r => {
        const open = r.status === 'pending' || r.status === 'clarification';
        const n = (r.clarifications ?? []).length;
        const fresh = unseenOf(r);
        const clarLabel = open
          ? (n ? `Clarifications (${n})${fresh ? ` · ${fresh} new message${fresh === 1 ? '' : 's'}` : ''}` : 'Raise Clarification')
          : 'View Clarifications';
        return (
          <MkActions>
            <MkAction icon={MasterIcon.eye()} label="View Contract" onClick={() => setReviewId(r.id)} />
            <MkAction soft icon={IC.history} label={extra[r.dbId]?.round && extra[r.dbId]?.version ? `Document Version History · Round ${extra[r.dbId].round} · V${extra[r.dbId].version}` : 'Document Version History'} busy={verBusy === r.id} disabled={!!verBusy && verBusy !== r.id} onClick={() => void openVersions(r)} />
            <span className={`aws-clar is-ata${fresh ? ' is-new' : ''}`}>
              <MkAction soft icon={IC.bubble} label={clarLabel} busy={clarBusy === r.id} disabled={(!open && !n && !(r.notes ?? []).length && !fresh) || (!!clarBusy && clarBusy !== r.id)} onClick={() => void openClar(r)} />
              {fresh > 0 && <em>{fresh}</em>}
            </span>
            <MkAction soft icon={IC.ok} label={open ? 'Approve Contract' : 'Approve Contract · only a contract awaiting your decision can be approved'} disabled={!open}
              onClick={() => setApproveId(r.id)} />
            <MkAction soft icon={IC.ban} label={open ? 'Reject Contract' : 'Reject Contract · only a contract awaiting your decision can be rejected'} disabled={!open}
              onClick={() => setRejectId(r.id)} />
            <span onClickCapture={(e) => {
              if (dlId) return;
              const b = e.currentTarget.getBoundingClientRect();
              setMenuFor(m => (m?.id === r.id ? null : { id: r.id, left: Math.max(8, Math.min(b.right - 250, window.innerWidth - 258)), top: b.bottom + 6 }));
            }}>
              <MkAction soft icon={MasterIcon.download()} label="Download Contract" busy={dlId === r.id} disabled={!!dlId && dlId !== r.id} onClick={() => {}} />
            </span>
          </MkActions>
        );
      } },
  ];
  const menuRow = menuFor ? ata.find(r => r.id === menuFor.id) : null;

  return (
    <MasterPage className="aws-kit ata-kit mk-std" busy={dlId !== null}>

      <MasterHeader
        icon={IC.check}
        title="Agreements To Approve (For Internal Approval Only)"
        subtitle="Review, approve or return agreements received from counterparties before they are executed."
        actions={<MasterBackButton />}
      />

      <MasterPanel>
        <MasterToolbar tabs={<MasterTabs tabs={tabs} value={tab} onChange={(k) => { setTab(k); setPage(1); }} ariaLabel="Contract approval status" />}>
          <MasterSearch
            name="agreements-to-approve-search"
            value={search}
            onSearch={(v) => { setSearch(v); setPage(1); }}
            placeholder="Search by CTC ID, title, counterparty or sender..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            <ClmTableSkeleton columns={columns} rows={8} />
          ) : shown.length === 0 ? (
            <MasterListEmpty icon={q ? IC.search : IC.inbox} title={q ? 'No contracts match your search' : ATA_EMPTY[tab]}>
              {q
                ? <>Try a different CTC ID, title, counterparty or sender.</>
                : <>Case to case contracts sent to you for internal approval will appear here.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={pg.slice} rowKey={(r, i) => `${r.id}-${r.dbId}-${i}`} empty="" />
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
          onPdf={() => { setMenuFor(null); void downloadCtcPdf(menuRow.id); }} onWord={() => { setMenuFor(null); void downloadWord(menuRow); }}
          onClose={() => setMenuFor(null)} />
      )}

      {cpsFor && (
        <CtcCounterpartiesPopup code={cpsFor.id} title={cpsFor.title} dbId={cpsFor.dbId}
          names={infoOf(cpsFor).names} labeled={infoOf(cpsFor).labeled} onClose={() => setCpsFor(null)} />
      )}
      {apprFor && (
        <CtcApproversPopup code={apprFor.id} title={apprFor.title} sent={dateTimeParts(apprFor.date).date} state={barState(apprFor)}
          approvers={apprFor.approvers ?? []}
          rejReason={apprFor.rejReason} onClose={() => setApprFor(null)} />
      )}
      {verFor && (() => {
        const n = verFor.versions.filter(v => (v.status || '').toLowerCase() === 'under review').length;
        const last = verFor.rounds[verFor.rounds.length - 1];
        const sub = last ? `Versions shared by ${verFor.by || 'the drafter'} for approval · currently Round ${last.round} with Contract V${n || 1}` : undefined;
        return <CtcVersionsPopup code={verFor.code} dbId={verFor.dbId} versions={verFor.versions} rounds={verFor.rounds} sub={sub} onClose={() => setVerFor(null)} />;
      })()}

      {reviewContract && (
        <CtcDocPreview dbId={reviewContract.dbId} onClose={() => setReviewId(null)}
          sub={[reviewContract.title.trim(), reviewContract.id, infoOf(reviewContract).type].filter(Boolean).join(' · ')} />
      )}
      {clarRow && (() => {
        const i = infoOf(clarRow), x = extra[clarRow.dbId];
        const open = clarRow.status === 'pending' || clarRow.status === 'clarification';
        return (
          <CtcClarificationDrawer preloaded={clarPre} mode="approver" contractId={clarRow.dbId} code={clarRow.id} title={clarRow.title} state={barState(clarRow)}
            type={i.type} typeCode={i.typeCode} version={x?.version}
            counterparty={i.names?.[0]} counterpartyCode={x?.code} moreCounterparties={Math.max(0, (i.names?.length ?? 0) - 1)} onMoreCounterparties={() => setCpsFor(clarRow)} referred={x?.referred}
            from={i.from} to={i.to} sent={clarRow.date}
            approvers={(clarRow.approvers ?? []).map(a => ({ ...a, status: String(a.status) }))}
            createdBy={clarRow.createdBy} me={user?.name}
            myStatus={(() => { const [label, tone] = myLine(clarRow, user); return { label, tone, acted: clarRow.status === 'approved' ? 'approved' as const : clarRow.status === 'rejected' ? 'rejected' as const : undefined }; })()}
            clarifications={clarRow.clarifications ?? []} notes={clarRow.notes} canSend={open}
            onSend={(text, fu) => raise(clarRow, text, fu)} onResolve={cid => resolveClar(clarRow, cid)} onView={() => setReviewId(clarRow.id)} onClose={closeClar} />
        );
      })()}
      {rejectRow && (
        <CtcRejectPopup code={rejectRow.id} title={rejectRow.title} type={infoOf(rejectRow).type} from={rejectRow.createdBy}
          counterparties={infoOf(rejectRow).names?.length} status={decideLine(rejectRow, user)}
          me={user?.name} meRole={user?.employee_designation || user?.designation || undefined}
          onSubmit={(reason) => reject(rejectRow, reason)} onClose={() => setRejectId(null)} />
      )}
      {approveRow && (
        <CtcRejectPopup mode="approve" code={approveRow.id} title={approveRow.title} type={infoOf(approveRow).type} from={approveRow.createdBy}
          counterparties={infoOf(approveRow).names?.length} status={decideLine(approveRow, user)}
          me={user?.name} meRole={user?.employee_designation || user?.designation || undefined}
          onSubmit={(remark) => doApprove(approveRow, remark)} onClose={() => setApproveId(null)} />
      )}
    </MasterPage>
  );
}

