import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkSubLine, MkSubLines, MkActions, MkAction,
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
import { type CtcContract, type Clarification } from './clmOpsData';
import ClmCtcForm from './ClmCtcForm';
import { useOpsTheme } from './useOpsTheme';
import { type CtcVersion, type CtcSigner } from './clmCtcModals';
import CtcActivityLogs, { type CtcLogApprover } from './CtcActivityLogs';
import CtcVersionsPopup from './CtcVersionsPopup';
import {
  IC, dashDate, dateSearchText, termOf, saveBlob, sentStamp, useCtcLookups, useCtcExtras,
  CtcTypeCell, CtcPartyCell, CtcOrgCell, CtcStatusBox,
  CtcCounterpartiesPopup,
  type RowExtra, type SegState, type Detail, type Approver,
} from './ctcListKit';
import CtcClarificationDrawer, { markCtcChatRead } from './CtcClarificationDrawer';
import CtcViewPopup from './CtcViewPopup';
import './ctc.css';

type Row = CtcContract & { dbId?: number; declined?: boolean; cpDeclined?: boolean; counterparties?: { code?: string | null; referredAs?: string | null }[];
  lastMessageAt?: string | null; clarCount?: number; clarOpen?: number; noteCount?: number;
  /** Approvers' clarifications and notes not yet seen by me (Share Response badge). */
  unreadCount?: number };
type TabKey = 'all' | 'pend' | 'rej' | 'dec' | 'sgn';
type Lifecycle = { code: string; title: string; dbId: number; stage: number; versions: CtcVersion[]; signers: CtcSigner[]; approvers: CtcLogApprover[]; signatureRequestId: number | null };
type ClarFor = { row: Row; approver?: string; createdBy?: string; list: Clarification[]; notes: NonNullable<Detail['notes']>; approvers: Approver[]; version?: number; sentAt?: string };

const TABS: { key: TabKey; label: string; icon: ReactNode }[] = [
  { key: 'all', label: 'All Contracts', icon: IC.list },
  { key: 'pend', label: 'Approval Pending', icon: IC.clock },
  { key: 'rej', label: 'Rejected (By Internal Approver)', icon: IC.x },
  { key: 'dec', label: 'Declined (By Counterparty)', icon: IC.fileX },
  { key: 'sgn', label: 'Signed Contracts', icon: IC.pen },
];
const EMPTY: Record<TabKey, [string, string]> = {
  all: ['No case to case contracts yet', ''],
  pend: ['No contracts pending approval', 'Contracts awaiting internal approvers will appear here.'],
  rej: ['No contracts rejected by internal approvers', 'Contracts rejected by an internal approver will appear here.'],
  dec: ['No contracts declined by counterparties', 'Contracts declined by a counterparty during signing will appear here.'],
  sgn: ['No signed contracts yet', 'Contracts signed by every party will appear here.'],
};

const isSent = (r: Row): boolean => (r.stage ?? 1) >= 2 || r.approval !== 'pending' || r.status !== 'inprogress';
const isSigned = (r: Row): boolean => r.status === 'signed';
const approvedOn = (list: { acted_at?: string }[]): string => {
  const last = list.map(a => Date.parse(a.acted_at ?? '')).filter(n => !Number.isNaN(n)).sort((x, y) => y - x)[0];
  const hit = last == null ? undefined : list.find(a => Date.parse(a.acted_at ?? '') === last)?.acted_at;
  return hit ? dashDate(hit.trim().split(/\s+/).slice(0, 3).join(' ')) : '';
};
const count = (list: { status?: string }[], s: string) => list.filter(a => String(a.status ?? '').toLowerCase().startsWith(s)).length;

export default function ClmCaseToCasePage() {
  const toast = useToast();
  const { user } = useAuth();
  useOpsTheme('violet');

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<TabKey>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rpp, setRpp] = useState(PER_PAGE);
  /* ?edit=<id> (Edit from Agreements We Sent): the form opens straight away, not after the list loads. It loads the
     contract itself by its id (code, title, type and the rest), so a stub row with the id is enough. */
  const editParam = Number(new URLSearchParams(window.location.search).get('edit')) || 0;
  const [formOpen, setFormOpen] = useState(editParam > 0);
  const [editing, setEditing] = useState<Row | null>(() => (editParam > 0
    ? { ...({ id: '', title: '', type: '', cp: [], org: '', stage: 1, status: 'inprogress', date: '', effDate: '', endDate: '', createdBy: '', approval: 'pending', cpSignedDate: '' } as unknown as Row), dbId: editParam }
    : null));
  const [busy, setBusy] = useState<{ id: string; kind: 'ver' | 'log' | 'dl' | 'cert' | 'clar' | 'view' } | null>(null);
  const [viewDetail, setViewDetail] = useState<Detail | null>(null);
  const [cpsFor, setCpsFor] = useState<Row | null>(null);
  const [viewFor, setViewFor] = useState<Row | null>(null);
  const [clarFor, setClarFor] = useState<ClarFor | null>(null);
  const [verFor, setVerFor] = useState<Lifecycle | null>(null);
  const [logFor, setLogFor] = useState<Lifecycle | null>(null);
  const { typeCodes } = useCtcLookups();

  const load = (quiet = false) => {
    if (!quiet) setLoading(true);
    api.get<{ data?: Row[] }>('/clm/ctc-contracts')
      .then(({ data }) => setRows(data?.data ?? []))
      .catch((e) => { if (!quiet) { setRows([]); toast.error('Could not load contracts', clmApiProblem(e, 'Please refresh and try again.')); } })
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);
  // New clarifications and notes come in as the approvers send them (as Agreements We Sent).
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
  }, [user?.client_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  // ?back=sent: the edit was opened from Agreements We Sent, so closing the form returns there.
  const backTo = useRef<string | null>(null);
  useEffect(() => {
    const editId = searchParams.get('edit');
    if (!editId) return;
    const id = Number(editId) || 0;
    if (id > 0) {
      setEditing(cur => (cur?.dbId === id ? cur : { ...(cur ?? ({} as Row)), dbId: id }));
      setFormOpen(true);
      backTo.current = searchParams.get('back') === 'sent' ? '/clm/agreements-sent' : null;
    }
    searchParams.delete('edit');
    searchParams.delete('back');
    setSearchParams(searchParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const q = search.trim().toLowerCase();
  const matched = useMemo(() => (!q ? rows : rows.filter(r => {
    const hay = [r.id, r.title, r.type, r.type ? typeCodes[r.type.trim().toLowerCase()] : '', r.org, r.createdBy, ...(r.cpLabeled ?? r.cp ?? []),
      ...(r.counterparties ?? []).flatMap(c => [c.code, c.referredAs]), dateSearchText(r.date)].join(' ').toLowerCase();
    return q.split(/\s+/).every(w => hay.includes(w));
  })), [rows, q, typeCodes]);

  const [known, setKnown] = useState<Record<number, RowExtra>>({});
  const declined = (r: Row): boolean => !!(r.declined ?? r.cpDeclined ?? (r.dbId ? known[r.dbId]?.declined : false));
  const inTab = (r: Row, k: TabKey): boolean => (k === 'all'
    || (k === 'sgn' ? isSigned(r)
      : k === 'dec' ? declined(r)
        : k === 'rej' ? r.approval === 'rejected' || r.status === 'rejected'
          : isSent(r) && r.approval === 'pending' && !isSigned(r)));
  const shown = matched.filter(r => inTab(r, tab));
  const pg = paginate(shown, page, rpp);
  // A row is read again when its chat changes, so the Share Response count follows new messages.
  const extra = useCtcExtras(pg.slice.map(r => r.dbId ?? 0),
    Object.fromEntries(pg.slice.map(r => [r.dbId ?? 0, `${r.lastMessageAt ?? ''}|${r.clarCount ?? ''}|${r.clarOpen ?? ''}|${r.noteCount ?? ''}`])));
  // Opening the chat marks it read: the badge (unreadCount) clears until a new message comes.
  const seen = (dbId?: number) => {
    if (!dbId) return;
    setRows(p => p.map(x => (x.dbId === dbId ? { ...x, unreadCount: 0 } : x)));
    void markCtcChatRead(dbId).catch(() => { /* the count stays until the next list load */ });
  };
  useEffect(() => { setKnown(prev => ({ ...prev, ...extra })); }, [extra]);

  const tabs = TABS.map(x => ({ ...x, count: loading ? null : matched.filter(r => inTab(r, x.key)).length }));

  const detailOf = async (r: Row): Promise<Detail & { code?: string; title?: string; stage?: number }> => {
    const { data } = await api.get<{ data?: Detail & { code?: string; title?: string; stage?: number } }>(`/clm/ctc-contracts/${r.dbId}`);
    return data?.data ?? {};
  };
  const lifeSeq = useRef(0);
  const [lifeLoading, setLifeLoading] = useState(false);
  const closeLife = () => { lifeSeq.current++; setLifeLoading(false); setVerFor(null); setLogFor(null); };
  const lifecycle = async (r: Row, kind: 'ver' | 'log') => {
    if (!r.dbId || busy) return;
    const seq = ++lifeSeq.current;
    const stub: Lifecycle = { code: r.id, title: String(r.title ?? ''), dbId: r.dbId, stage: 1, versions: [], signers: [], approvers: [], signatureRequestId: null };
    if (kind === 'ver') setVerFor(stub); else setLogFor(stub);
    setLifeLoading(true);
    try {
      const d = await detailOf(r) as Record<string, unknown>;
      if (seq !== lifeSeq.current) return;
      const life: Lifecycle = {
        code: String(d.code ?? r.id), title: String(d.title ?? r.title ?? ''), dbId: r.dbId, stage: Number(d.stage) || 1,
        versions: (Array.isArray(d.versions) ? d.versions : []) as CtcVersion[],
        signers: (Array.isArray(d.signing_recipients) ? d.signing_recipients : []) as CtcSigner[],
        approvers: (Array.isArray(d.approvers) ? d.approvers : []) as CtcLogApprover[],
        signatureRequestId: Number(d.signature_request_id) || null,
      };
      if (kind === 'ver') setVerFor(life); else setLogFor(life);
    } catch (e) {
      if (seq !== lifeSeq.current) return;
      closeLife();
      toast.error('Could not load', clmApiProblem(e, 'Failed to fetch the contract history.'));
    } finally {
      if (seq === lifeSeq.current) setLifeLoading(false);
    }
  };
  const signedFile = async (r: Row, kind: 'dl' | 'cert') => {
    if (!r.dbId || busy) return;
    setBusy({ id: r.id, kind });
    try {
      const d = await detailOf(r);
      const srId = Number(d.signature_request_id) || null;
      if (!srId) { toast.info('Not available', 'No signature record was found for this contract.'); return; }
      const f = await api.get<Blob>(`/clm/signature-requests/${srId}/${kind === 'cert' ? 'certificate' : 'download-file/0'}`, { responseType: 'blob' });
      saveBlob(f.data, kind === 'cert' ? `${r.id}_certificate.pdf` : `${r.id}-signed.pdf`);
      toast.success(kind === 'cert' ? 'Certificate downloaded' : 'Signed copy downloaded', r.id);
    } catch (e) {
      toast.error('Download failed', clmApiProblem(e, kind === 'cert' ? 'Could not download the signature certificate.' : 'Could not download the signed copy.'));
    } finally {
      setBusy(null);
    }
  };
  const clarOf = (r: Row, d: Detail): ClarFor => ({
    row: r, approver: d.primary_approver_name ?? undefined, createdBy: d.created_by_name ?? r.createdBy,
    list: d.clarifications ?? [], notes: d.notes ?? [], approvers: d.approvers ?? [], sentAt: sentStamp(d.submitted_at), version: d.versions?.length ? Math.max(...d.versions.map(v => Number(v.v) || 0)) || undefined : undefined,
  });
  /* View: the button spins while the contract loads, then the popup opens with it (as Version History, Activity Logs). */
  const openView = async (r: Row) => {
    if (!r.dbId || busy) return;
    setBusy({ id: r.id, kind: 'view' });
    try {
      setViewDetail(await detailOf(r));
      setViewFor(r);
    } catch (e) {
      toast.error('Could not load', clmApiProblem(e, 'Failed to fetch the contract.'));
    } finally {
      setBusy(null);
    }
  };
  const openClar = async (r: Row) => {
    if (!r.dbId || busy) return;
    setBusy({ id: r.id, kind: 'clar' });
    try {
      const d = await detailOf(r);
      setClarFor(clarOf(r, d));
      seen(r.dbId);
    } catch (e) {
      toast.error('Could not load', clmApiProblem(e, 'Failed to fetch the clarifications.'));
    } finally {
      setBusy(null);
    }
  };
  // Re-read the contract so the open drawer shows the message just sent.
  const refreshClar = async (r: Row) => {
    try { const d = await detailOf(r); setClarFor(cur => (cur && cur.row.dbId === r.dbId ? clarOf(r, d) : cur)); } catch { /* the list reload still runs */ }
  };
  const note = async (text: string) => {
    if (!clarFor?.row.dbId) return;
    try {
      await api.post(`/clm/ctc-contracts/${clarFor.row.dbId}/notes`, { text, audience: 'approvers' });
      toast.success('Note sent', 'Shared with all internal approvers.');
      await refreshClar(clarFor.row);
    } catch (e) {
      toast.error('Could not send note', clmApiProblem(e));
      throw e;
    }
  };
  const respond = async (text: string, target?: { id?: number }) => {
    if (!clarFor?.row.dbId) return;
    try {
      await api.post(`/clm/ctc-contracts/${clarFor.row.dbId}/respond`, { response: text, ...(target?.id ? { clarification_id: target.id } : {}) });
      toast.success('Clarification submitted', `Response sent to ${clarFor.approver || 'the approver'}`);
      load(true);
      void refreshClar(clarFor.row);
    } catch (e) {
      toast.error('Could not submit', clmApiProblem(e));
      throw e;
    }
    try { const d = await detailOf(clarFor.row); setClarFor(cur => (cur && cur.row.id === clarFor.row.id ? clarOf(cur.row, d) : cur)); } catch {  }
  };

  const approvalBox = (r: Row) => {
    const x = r.dbId ? extra[r.dbId] : undefined;
    const list = x?.approvers ?? [];
    const n = list.length, ok = count(list, 'approved'), rej = count(list, 'rejected'), clar = count(list, 'clarif');
    const segs: SegState[] = list.map(a => {
      const s = String(a.status ?? '').toLowerCase();
      return s === 'approved' ? 'ok' : s === 'rejected' ? 'x' : s.startsWith('clarif') ? 'c' : 'p';
    });
    const val = n ? <>{ok}<small>/{n}</small></> : undefined;
    if (!isSent(r)) return <CtcStatusBox tone="none" icon="none" label="Not Sent" segs={list.map(() => 'n' as SegState)} foot={`Draft${x?.version ? ` · V${x.version}` : ''}`} footIcon={IC.clock} />;
    if (r.approval === 'approved') {
      return <CtcStatusBox tone="ok" icon="ok" label="Approved" value={val} segs={segs} foot={approvedOn(list) || (n ? `All ${n} approved` : 'Internally approved')} footIcon={IC.calendar}
        tip={n ? `All ${n} internal approvers approved` : undefined} />;
    }
    if (r.approval === 'rejected') {
      const who = list.find(a => String(a.status ?? '').toLowerCase() === 'rejected')?.name;
      /* Rejected: the count is the rejections (at least the one that rejected it), with that segment red. */
      const nRej = Math.min(n, Math.max(rej, n ? 1 : 0));
      /* CS-4278: any rejection turns the whole bar red. */
      const rSegs: SegState[] = segs.length ? segs.map(() => 'x') : ['x'];
      return <CtcStatusBox tone="x" icon="x" label="Rejected" value={n ? <>{nRej}<small>/{n}</small></> : undefined} segs={rSegs} foot={who || 'Rejected by approver'} footIcon={MasterIcon.user()}
        tip={who ? `Rejected by ${who}` : undefined} />;
    }
    if (clar) return <CtcStatusBox tone="p" icon="c" label="Clarification" value={val} segs={segs} foot={`${clar} query raised`} footIcon={IC.clock} />;
    return <CtcStatusBox tone="p" icon="p" label="Pending" value={val} segs={segs}
      foot={n ? `${n - ok - rej} approver${n - ok - rej === 1 ? '' : 's'} awaiting` : 'Awaiting approvers'} footIcon={IC.clock} />;
  };

  const signingBox = (r: Row) => {
    const x = r.dbId ? extra[r.dbId] : undefined;
    const signers = x?.signers ?? [];
    const n = r.cpTotal ?? signers.length, ok = r.cpSigned ?? signers.filter(s => s.state === 'ok').length;
    const val = n ? <>{ok}<small>/{n}</small></> : undefined;
    const segs: SegState[] = signers.length && signers.length === n ? signers.map(s => s.state) : Array.from({ length: n }, (_, i) => (i < ok ? 'ok' : 'p'));
    if (!r.cpSent && !isSigned(r)) {
      const ready = r.approval === 'approved';
      return <CtcStatusBox tone={ready ? 'rdy' : 'none'} icon={ready ? 'pen' : 'none'} label={ready ? 'Ready' : 'Not Sent'} segs={Array.from({ length: n }, () => 'n' as SegState)}
        foot={ready ? 'Ready to send' : r.approval === 'rejected' ? 'Blocked by rejection' : 'Unlocks on approval'}
        footIcon={ready ? IC.send : IC.lock}
        tip={ready ? 'Fully approved · ready to send for counterparty signing' : undefined} />;
    }
    if (declined(r)) {
      const who = signers.find(s => s.state === 'x')?.name;
      const dSegs = segs.includes('x') ? segs : segs.map((sg, i) => (i === segs.indexOf('p') ? 'x' : sg));
      /* The count is the parties that declined (at least the one), as Rejected counts the rejections. */
      const nDec = Math.min(n, Math.max(dSegs.filter(sg => sg === 'x').length, n ? 1 : 0));
      return <CtcStatusBox tone="x" icon="x" label="Declined" value={n ? <>{nDec}<small>/{n}</small></> : undefined} segs={n ? Array.from({ length: n }, () => 'x' as SegState) : ['x']} foot={who || 'Declined by counterparty'} footIcon={IC.org} />;
    }
    if (isSigned(r) || (n > 0 && ok === n)) {
      return <CtcStatusBox tone="ok" icon="pen" label="Signed" value={val} segs={segs}
        foot={r.cpSignedDate && r.cpSignedDate !== '—' ? dashDate(r.cpSignedDate) : 'Signed by all'} footIcon={IC.calendar}
        tip={n ? `Signed by all ${n} parties` : undefined} />;
    }
    return <CtcStatusBox tone="p" icon="p" label="Awaiting…" value={val} segs={segs} foot={`${n - ok} signature${n - ok === 1 ? '' : 's'} awaited`} footIcon={IC.send} />;
  };

  const columns: MasterColumn<Row>[] = [
    { key: 'sr', label: 'Sr. No', width: 58, align: 'left', render: (_r, i) => <MkSr n={pg.start + i + 1} /> },
    { key: 'code', label: 'CTC ID', width: 86,
      render: r => <MkCode code={r.id} date={isSent(r) ? dashDate(r.date) : 'Draft'} dateTitle={isSent(r) ? 'Sent for internal approval on' : undefined} /> },
    { key: 'title', label: 'Contract Title', width: 426, align: 'left',
      render: r => {
        const v = r.dbId ? extra[r.dbId]?.version : undefined;
        return (
          <MkEntity size="lg" icon={IC.doc} title={r.title || 'Untitled contract'} maxChars={32}>
            {/* Created by first, then when it was sent (C2C list). */}
            <MkSubLines>{[
              r.createdBy && r.createdBy !== '—' ? <MkSubLine key="by" icon={MasterIcon.user()} title={`Created by ${r.createdBy}`}>{r.createdBy.length > 24 ? `${r.createdBy.slice(0, 23)}…` : r.createdBy}</MkSubLine> : null,
              isSent(r)
                ? <MkSubLine key="st" icon={IC.send}>Sent {dashDate(r.date)}{v ? ` · Contract V${v}` : ''}</MkSubLine>
                : <MkSubLine key="st" icon={MasterIcon.edit()}>Draft{v ? ` · Contract V${v}` : ''}</MkSubLine>,
            ]}</MkSubLines>
          </MkEntity>
        );
      } },
    { key: 'type', label: 'Agreement Type', width: 170, align: 'left',
      render: r => <CtcTypeCell type={r.type} code={r.type ? typeCodes[r.type.trim().toLowerCase()] : undefined} /> },
    { key: 'cps', label: 'Counterparties', width: 259, align: 'left',
      render: r => ((r.cp ?? []).some(n => n && n !== '—')
        ? <CtcPartyCell names={r.cp} labeled={r.cpLabeled} extra={r.dbId ? extra[r.dbId] : undefined} onMore={() => setCpsFor(r)} />
        : <span className="ctl-na">No counterparty yet</span>) },
    { key: 'org', label: 'Our Organization', width: 224, align: 'left', render: r => <CtcOrgCell org={r.org} /> },
    { key: 'term', label: 'Effective From & End Date', width: 167,
      render: r => {
        const term = termOf(r.effDate, r.endDate);
        return (
          <span className="aws-term">
            <b>{dashDate(r.effDate)}</b><small>to {dashDate(r.endDate)}</small>
            {term && <span className="ctl-term">{term}</span>}
          </span>
        );
      } },
    { key: 'appr', label: 'Internal Approval Status', width: 210, render: approvalBox },
    { key: 'sign', label: 'Counterparty Signing Status', width: 210, render: signingBox },
    { key: 'act', label: 'Action', width: 336,
      render: r => {
        const signed = isSigned(r);
        const locked = signed;
        const x = r.dbId ? extra[r.dbId] : undefined;
        const frozen = busy !== null;
        const is = (k: 'ver' | 'log' | 'dl' | 'cert' | 'clar' | 'view') => busy?.id === r.id && busy.kind === k;
        const editLabel = locked
          ? 'Edit Contract · signed by the counterparty — signed contracts are locked and cannot be edited'
          : 'Edit Contract';
        const clarLabel = !isSent(r) ? 'Share Response · contract not sent for internal approval'
          : x?.clarN ? (x.clarWait ? `Share Response · ${x.clarWait} awaiting your response` : `Share Response · all ${x.clarN} responded`)
            : 'Share Response';
        return (
          <MkActions>
            <MkAction icon={locked ? IC.lock : MasterIcon.edit()} label={editLabel} locked={locked}
              onClick={() => {
                if (locked) { toast.info(`${r.id} cannot be edited`, 'It is signed by all parties. Signed contracts are locked.'); return; }
                setEditing(r); setFormOpen(true);
              }} />
            <MkAction soft icon={MasterIcon.eye()} label="View Contract" busy={is('view')} disabled={!r.dbId || (frozen && !is('view'))} onClick={() => void openView(r)} />
            <span className="aws-clar">
              <MkAction soft icon={IC.chat} label={clarLabel} busy={is('clar')} disabled={!isSent(r) || (frozen && !is('clar'))} onClick={() => void openClar(r)} />
              {!!r.unreadCount && <em>{r.unreadCount}</em>}
            </span>
            <MkAction soft icon={IC.history} label={x?.version ? `Document Versions History · ${x.version} version${x.version === 1 ? '' : 's'}` : 'Document Versions History'}
              busy={is('ver')} disabled={!r.dbId || (frozen && !is('ver'))} onClick={() => void lifecycle(r, 'ver')} />
            <MkAction soft icon={IC.activity} label="Contract Activity Logs" busy={is('log')} disabled={!r.dbId || (frozen && !is('log'))} onClick={() => void lifecycle(r, 'log')} />
            <MkAction soft icon={MasterIcon.download()} label={signed ? 'Download Signed Copy' : 'Download Signed Copy · available once all parties sign'}
              busy={is('dl')} disabled={!signed || (frozen && !is('dl'))} onClick={() => void signedFile(r, 'dl')} />
            <MkAction soft icon={IC.award} label={signed ? 'Download Certificate' : 'Download Certificate · available once all parties sign'}
              busy={is('cert')} disabled={!signed || (frozen && !is('cert'))} onClick={() => void signedFile(r, 'cert')} />
          </MkActions>
        );
      } },
  ];

  if (formOpen) {
    const done = () => {
      setFormOpen(false); setEditing(null);
      const back = backTo.current; backTo.current = null;
      if (back) navigate(back); else load();
    };
    return <ClmCtcForm editing={editing} onClose={done} onSaved={done} />;
  }

  const openCreate = () => { setEditing(null); setFormOpen(true); };

  return (
    <MasterPage className="aws-kit ctl-kit mk-std">
      <MasterHeader
        icon={IC.docText}
        title="Case to Case Contracts"
        subtitle="Draft and manage one-time operational contracts that run without a shipment ID."
        actions={<>
          <MasterBackButton />
          <MasterHeaderButton onClick={openCreate} disabled={busy !== null}>{MasterIcon.plus(13, 2.6)}Create CTC Contract</MasterHeaderButton>
        </>}
      />

      <MasterPanel>
        <MasterToolbar tabs={<MasterTabs tabs={tabs} value={tab} onChange={(k) => { setTab(k); setPage(1); }} ariaLabel="Contract status" />}>
          <MasterSearch
            name="case-to-case-search"
            value={search}
            onSearch={(v) => { setSearch(v); setPage(1); }}
            placeholder="Search CTC ID, title, party..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            <ClmTableSkeleton columns={columns} rows={8} />
          ) : shown.length === 0 ? (
            <MasterListEmpty icon={q ? IC.search : IC.doc} title={q ? 'No contracts match your search' : EMPTY[tab][0]}>
              {q
                ? <>Try a different CTC ID, title, agreement type or counterparty.</>
                : EMPTY[tab][1]
                  ? <>{EMPTY[tab][1]}</>
                  : <>Use <b>Create CTC Contract</b> to create the first record.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={pg.slice} rowKey={r => `${r.id}-${r.dbId ?? ''}`} empty="" />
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

      {cpsFor?.dbId && (
        <CtcCounterpartiesPopup code={cpsFor.id} title={cpsFor.title} dbId={cpsFor.dbId} names={cpsFor.cp} labeled={cpsFor.cpLabeled} onClose={() => setCpsFor(null)} />
      )}
      {viewFor?.dbId && (
        <CtcViewPopup preloaded={viewDetail} code={viewFor.id} title={viewFor.title} dbId={viewFor.dbId} type={viewFor.type}
          typeCode={viewFor.type ? typeCodes[viewFor.type.trim().toLowerCase()] : undefined}
          from={viewFor.effDate} to={viewFor.endDate} org={viewFor.org} createdBy={viewFor.createdBy}
          onShare={() => { const r = viewFor; setViewFor(null); void openClar(r); }}
          onEdit={isSigned(viewFor) ? undefined : () => { const r = viewFor; setViewFor(null); setEditing(r); setFormOpen(true); }}
          onClose={() => setViewFor(null)} />
      )}
      {clarFor && (
        <CtcClarificationDrawer mode="owner" contractId={clarFor.row.dbId} code={clarFor.row.id} title={clarFor.row.title}
          state={clarFor.row.approval === 'approved' ? 'ok' : clarFor.row.approval === 'rejected' ? 'x' : 'p'}
          type={clarFor.row.type} typeCode={clarFor.row.type ? typeCodes[clarFor.row.type.trim().toLowerCase()] : undefined} version={clarFor.version}
          counterparty={clarFor.row.cp?.[0]} counterpartyCode={clarFor.row.dbId ? extra[clarFor.row.dbId]?.code : undefined} moreCounterparties={Math.max(0, (clarFor.row.cp?.length ?? 0) - 1)} onMoreCounterparties={() => setCpsFor(clarFor.row)}
          referred={clarFor.row.dbId ? extra[clarFor.row.dbId]?.referred : undefined}
          from={clarFor.row.effDate} to={clarFor.row.endDate} sent={clarFor.sentAt ?? clarFor.row.date}
          approvers={clarFor.approvers} createdBy={clarFor.createdBy} me={user?.name}
          clarifications={clarFor.list} notes={clarFor.notes} canSend={clarFor.list.some(c => !c.response)}
          onSend={respond} onNote={clarFor.row.approval === 'approved' || clarFor.row.approval === 'rejected' ? undefined : note} onView={() => { setViewDetail(null); setViewFor(clarFor.row); }} onClose={() => { seen(clarFor.row.dbId); setClarFor(null); }} />
      )}
      {verFor && <CtcVersionsPopup code={verFor.code} dbId={verFor.dbId} versions={verFor.versions} loading={lifeLoading} onClose={closeLife} />}
      {logFor && (
        <CtcActivityLogs code={logFor.code} title={logFor.title} versions={logFor.versions}
          approvers={logFor.approvers} signers={logFor.signers} dbId={logFor.dbId} loading={lifeLoading} onClose={closeLife} />
      )}
    </MasterPage>
  );
}
