import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { MasterListEmptyAction, MasterPanel, MkAction, MkActions, MkClip, MkCode, MkLine, MkPill, MkPlace, MkSr, MkStack, TableFooter, type MasterColumn, type MkTone } from '../../../components/master-kit';
import { useToast } from '../../../contexts/ToastContext';
import { CV_ROUTES, type AccessRequestRow, type PageMeta } from '../cvApi';
import { arData } from './arData';
import {
  ConfirmModal, CvEmpty, CvPage, CvStrip, CvTable, CvTabsRow, NameCell, PersonCell, StripBtn, Svg,
  errMsg, fmtDate, fmtTime, mmss, useCvMeta, useNow, type CvTab,
} from '../shared';

/* ─────────────────────────────────────────────────────────────────────────
 * CredVault · Access Request Management — requests to unlock critical
 * credentials, each approved by the Vault Admin and then the requester's
 * Reporting Manager (prototype: accessRequestsBody / arListHtml / arReject).
 * ───────────────────────────────────────────────────────────────────────── */

const I = {
  all: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  pending: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>',
  approved: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  rejected: '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
  req: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  admin: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
  mgr: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M16 11l2 2 4-4"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M9 2h6"/>',
  vault: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>',
  ok: '<polyline points="20 6 9 17 4 12"/>',
  no: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  rejectHd: '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM15 9l-6 6M9 9l6 6"/>',
  shieldO: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
};

const TABS: { key: string; label: string; icon: string; empty: string }[] = [
  { key: 'all', label: 'All Requests', icon: I.all, empty: 'No access requests yet' },
  { key: 'pending', label: 'Pending Requests', icon: I.pending, empty: 'No pending requests' },
  { key: 'approved', label: 'Approved Requests', icon: I.approved, empty: 'No approved requests' },
  { key: 'rejected', label: 'Rejected Requests', icon: I.rejected, empty: 'No rejected requests' },
];

const POLL_MS = 30_000;

type Stage = NonNullable<AccessRequestRow['admin']> | NonNullable<AccessRequestRow['manager']>;

const credSub = (x: AccessRequestRow) => {
  const c = x.credential;
  if (!c) return '';
  return [c.critical_code ?? c.code, c.type_label, c.in_bin ? 'In Recycle Bin' : ''].filter(Boolean).join(' · ');
};
const roleLine = (x: AccessRequestRow) =>
  x.requester.role_line ?? [x.requester.designation, x.requester.department].filter(Boolean).join(' · ');

/** One approver cell: who decides, and where their decision stands. */
function Approver({ st, role, waitTxt, anyName }: { st: Stage | null; role: string; waitTxt: string; anyName: string }) {
  const s = st?.status;
  if (!st || (s !== 'pending' && s !== 'approved' && s !== 'rejected')) {
    return <MkPlace icon={<Svg d={I.clock} />} title={role}><MkLine>{waitTxt}</MkLine></MkPlace>;
  }
  const [lbl, tone] = ({ pending: ['Pending', 'amber'], approved: ['Approved', 'green'], rejected: ['Rejected', 'crimson'] } as Record<string, [string, MkTone]>)[s];
  return (
    <PersonCell name={st.decided_by?.name ?? st.user?.name ?? anyName} initials={st.decided_by?.initials ?? st.user?.initials ?? '··'}>
      <MkPill dot tone={tone} title={s === 'rejected' && st.note ? `Reason: ${st.note}` : undefined}>{lbl}{st.decided_at ? ` · ${fmtTime(st.decided_at)}` : ''}</MkPill>
    </PersonCell>
  );
}

const awaitingForward = (x: AccessRequestRow) => x.stage === 'manager' && x.manager?.status === 'after_admin';

type Dialog = { kind: 'reject' | 'cancel' | 'lock'; row: AccessRequestRow } | null;

export default function AccessRequests() {
  const navigate = useNavigate();
  const toast = useToast();
  const { typeOf } = useCvMeta();

  const [tab, setTab] = useState('all');
  const [dq, setQ] = useState('');   // the search box waits for a typing pause itself
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [rows, setRows] = useState<AccessRequestRow[]>([]);
  const [tabs, setTabs] = useState<Record<string, number>>({});
  const [meta, setMeta] = useState<PageMeta>({ current_page: 1, per_page: 10, total: 0, last_page: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState(() => Date.now());
  // One flag per row: approving A then B must not re-enable B when A finishes first.
  const [busyIds, setBusyIds] = useState<ReadonlySet<number>>(() => new Set());
  const setBusy = (id: number, on: boolean) => setBusyIds(s => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const [dialog, setDialog] = useState<Dialog>(null);
  const seq = useRef(0);

  const load = useCallback(async (silent = false) => {
    const my = ++seq.current;
    if (!silent) setLoading(true);
    try {
      const r = await arData.requests({ tab, q: dq, page, per_page: perPage });
      if (my !== seq.current) return;
      setRows(r.data); setTabs(r.tabs); setMeta(r.meta); setError(null); setFetchedAt(Date.now());
      if (r.meta.current_page > r.meta.last_page && r.meta.last_page >= 1) setPage(r.meta.last_page);
    } catch (e) {
      if (my !== seq.current) return;
      if (!silent) { setError(errMsg(e)); setRows([]); }
    } finally {
      // A silent poll can supersede a normal load, so whichever finishes last clears the shimmer.
      if (my === seq.current) setLoading(false);
    }
  }, [tab, dq, page, perPage]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [dq]);

  // Refresh every 30 s while the page is visible, and on coming back to it.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, POLL_MS);
    const v = () => { if (document.visibilityState === 'visible') load(true); };
    document.addEventListener('visibilitychange', v);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', v); };
  }, [load]);

  const anyLive = rows.some(r => r.seconds_left > 0);
  const now = useNow(anyLive);
  // `now` is frozen while nothing is live, so it can trail fetchedAt — never count up past the server's figure.
  const left = (r: AccessRequestRow) => Math.max(0, Math.min(r.seconds_left, r.seconds_left - Math.floor(Math.max(0, now - fetchedAt) / 1000)));

  /* CS-1467 / CS-1468: once a decision is accepted the row's Approve / Reject are switched off at
     once, and the row stays busy until the refreshed list lands — before, both buttons came back for
     3–4 s while the reload was still on its way. */
  const decided = (id: number) => setRows(rs => rs.map(r => (r.id === id ? { ...r, can: { ...r.can, approve: false, reject: false } } : r)));

  const [approving, setApproving] = useState<number | null>(null);
  const approve = async (x: AccessRequestRow) => {
    setBusy(x.id, true);
    setApproving(x.id);
    try {
      const res = await arData.approve(x.id);
      decided(x.id);
      // A Vault Admin approval waits for the requester to forward it to the manager (raise-manager).
      const toMgr = x.stage === 'admin' && x.manager;
      toast.success(`${x.code} ${toMgr ? 'approved · the requester forwards it to the Manager' : 'fully approved'}`, res.message);
      await load(true);
    } catch (e) { toast.error('Could not approve', errMsg(e)); await load(true); }
    finally { setBusy(x.id, false); setApproving(null); }
  };

  const openDialog = (kind: 'reject' | 'cancel' | 'lock', row: AccessRequestRow) => setDialog({ kind, row });

  const confirmDialog = async () => {
    if (!dialog) return;
    const x = dialog.row;
    setBusy(x.id, true);
    try {
      if (dialog.kind === 'reject') {
        const res = await arData.reject(x.id);
        decided(x.id);
        toast.warning(`${x.code} rejected`, res.message);
      } else if (dialog.kind === 'cancel') {
        const res = await arData.cancel(x.id);
        toast.info(`${x.code} cancelled`, res.message);
      } else {
        const res = await arData.lock(x.id);
        toast.info(`${x.credential?.name ?? x.code} locked`, res.message);
      }
      setDialog(null);
      await load(true);
    } catch (e) {
      toast.error('Action failed', errMsg(e)); setDialog(null); await load(true);
    } finally { setBusy(x.id, false); }
  };

  const cvTabs: CvTab[] = TABS.map(t => ({ key: t.key, label: t.label, icon: t.icon, count: tabs[t.key] ?? 0 }));
  const start = (meta.current_page - 1) * meta.per_page;
  const tabDef = TABS.find(t => t.key === tab) ?? TABS[0];

  const statusCell = (x: AccessRequestRow) => {
    const cell = (tone: MkTone, label: string, sub: ReactNode, icon?: ReactNode, title?: string) => (
      <MkStack><MkPill dot tone={tone}>{label}</MkPill><MkLine icon={icon} title={title}>{typeof sub === 'string' ? <MkClip text={sub} max={26} /> : sub}</MkLine></MkStack>
    );
    if (x.display_status === 'pending') {
      const fwd = x.stage === 'manager' && x.manager?.status === 'after_admin';
      return cell('amber', 'Pending', fwd ? 'Vault Admin approved · awaiting forward' : x.status_label);
    }
    if (x.display_status === 'approved') {
      const live = left(x);
      return live > 0
        ? cell('green', 'Unlocked', <b>{mmss(live)} left</b>, <Svg d={I.timer} />, `Locks again at ${fmtTime(x.expires_at)}`)
        : cell('green', 'Approved', x.status_label);
    }
    if (x.display_status === 'rejected') return cell('crimson', 'Rejected', x.status_label.replace(/^Rejected /, ''));
    return cell('grey', x.display_status === 'reset' ? 'Reset' : 'Cancelled', x.status_label);
  };

  const columns: MasterColumn<AccessRequestRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 56, render: (_x, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Request ID', width: 116, render: x => <MkCode code={x.code} date={`${fmtDate(x.created_at)} · ${fmtTime(x.created_at)}`} /> },
    { key: 'name', label: 'Credential', width: 204, align: 'left',
      render: x => <NameCell row={{ name: x.credential?.name ?? 'Deleted credential' }} typeIcon={x.credential ? typeOf(x.credential.type)?.icon : undefined} sub={<MkClip text={credSub(x)} max={28} />} /> },
    { key: 'by', label: 'Requested By', width: 160, align: 'left',
      render: x => <PersonCell name={x.requester.is_me ? 'You' : x.requester.name} initials={x.requester.initials}><MkLine><MkClip text={roleLine(x)} max={22} /></MkLine></PersonCell> },
    { key: 'reason', label: 'Reason', width: 136, align: 'left', render: x => <MkLine><MkClip text={x.reason || '—'} max={26} /></MkLine> },
    { key: 'win', label: 'Access Window', width: 92, render: x => <MkPill icon={<Svg d={I.clock} />}>{x.duration_label}</MkPill> },
    { key: 'admin', label: 'Vault Admin', width: 168, align: 'left', render: x => <Approver st={x.admin} role="Vault Admin" waitTxt="Not required" anyName="Any Branch Admin" /> },
    { key: 'mgr', label: 'Reporting Manager', width: 168, align: 'left',
      render: x => (
        <Approver st={x.manager} role="Manager" anyName="Reporting Manager"
          waitTxt={!x.manager || x.manager.status === 'not_required' || x.admin?.status === 'rejected' ? 'Not required' : awaitingForward(x) ? 'Awaiting forward' : 'After Vault Admin'} />
      ) },
    { key: 'status', label: 'Status', width: 136, render: statusCell },
    { key: 'act', label: 'Action', width: 272,
      render: x => {
        const busy = busyIds.has(x.id);
        // The manager stage opens only once the requester forwards it (raise-manager); until then approve is refused (409).
        const wait = awaitingForward(x);
        const asRole = x.stage === 'admin' ? 'Vault Admin' : 'Reporting Manager';
        const why = (ok: boolean, verb: string) => (wait ? 'The requester has not forwarded this to the manager yet' : ok ? `${verb} as ${asRole}` : undefined);
        return (
          <MkActions>
            <span title={why(x.can.approve, 'Approve')}>
              <MkAction showLabel icon={<Svg d={I.ok} />} label={approving === x.id ? 'Approving…' : 'Approve'} busy={approving === x.id}
                disabled={!x.can.approve || wait || busy} onClick={() => approve(x)} />
            </span>
            <span title={why(x.can.reject, 'Reject')}>
              <MkAction soft showLabel icon={<Svg d={I.no} />} label="Reject" disabled={!x.can.reject || wait || busy} onClick={() => openDialog('reject', x)} />
            </span>
            {x.can.lock && <MkAction soft icon={<Svg d={I.lock} />} label="Lock now — before the window ends" disabled={busy} onClick={() => openDialog('lock', x)} />}
            {x.can.cancel && <MkAction soft icon={<Svg d={I.rejectHd} />} label="Cancel — withdraw this request" disabled={busy} onClick={() => openDialog('cancel', x)} />}
          </MkActions>
        );
      } },
  ];

  const d = dialog?.row;
  const dType = d?.credential ? typeOf(d.credential.type) : undefined;

  return (
    <CvPage>
      <CvStrip
        icon={I.req}
        title="Access Request Management"
        sub="Review requests to unlock critical credentials — each request needs approval from the Vault Admin and the Reporting Manager."
        actions={<StripBtn icon={I.vault} onClick={() => navigate(CV_ROUTES.critical)}>Critical Vault</StripBtn>}
        brief={{
          sub: "Controlling who can unlock critical credentials with two-person approval and time-limited access.",
          steps: [
          { icon: I.inbox, title: 'Receive Request', desc: 'A request is raised from the Critical Vault with a reason and the access window needed.' },
          { icon: I.admin, title: 'Vault Admin Review', desc: 'The Vault Admin checks the reason and approves or rejects the request first.' },
          { icon: I.mgr, title: 'Reporting Manager Approval', desc: 'After the Vault Admin, the requester’s reporting manager gives the second approval.' },
          { icon: I.timer, title: 'Time-limited Access', desc: 'Once both approve, the credential unlocks for the requested window and then locks again.' },
          ],
        }}
      />
      <MasterPanel>
        <CvTabsRow tabs={cvTabs} active={tab} onTab={k => { setTab(k); setPage(1); }}
          search={dq} onSearch={setQ} placeholder="Search by request ID, credential, requester, reason or window..." />
        <CvTable columns={columns} rows={rows} rowKey={x => x.id} loading={loading} skeletonRows={perPage}
          empty={error
            ? <CvEmpty icon={I.all} title="Could not load requests" sub={error} action={<MasterListEmptyAction onClick={() => load()}>Try again</MasterListEmptyAction>} />
            : <CvEmpty icon={I.all} title={dq ? 'No requests match your search' : tabDef.empty}
              sub={dq ? 'Try a request ID, credential, person, reason or access window.' : 'Requests raised from the Critical Vault will appear here.'} />} />
        <TableFooter loading={loading} unit="requests"
          total={meta.total} page={meta.current_page} pageSize={perPage}
          onPage={setPage} onPageSize={n => { setPerPage(n); setPage(1); }} />
      </MasterPanel>

      {dialog && d && (
        <ConfirmModal
          icon={dialog.kind === 'reject' ? I.rejectHd : dialog.kind === 'lock' ? I.lock : I.no}
          title={dialog.kind === 'reject' ? 'Reject access request?' : dialog.kind === 'lock' ? 'Lock this credential now?' : 'Cancel this request?'}
          sub={dialog.kind === 'reject'
            ? 'The requester will not be able to unlock this credential. They can raise a new request later.'
            : dialog.kind === 'lock'
              ? 'The access window ends now. A new request is needed to unlock it again.'
              : 'The approvers will no longer see it. You can raise a new request later.'}
          cred={{ icon: dType?.icon, name: d.credential?.name ?? 'Deleted credential', code: d.code, meta: credSub(d) }}
          busy={busyIds.has(d.id)}
          confirmIcon={dialog.kind === 'lock' ? I.lock : I.no}
          confirmLabel={dialog.kind === 'reject' ? 'Reject Request' : dialog.kind === 'lock' ? 'Lock Now' : 'Cancel Request'}
          busyLabel={dialog.kind === 'reject' ? 'Rejecting…' : dialog.kind === 'lock' ? 'Locking…' : 'Cancelling…'}
          onConfirm={confirmDialog} onClose={() => setDialog(null)}>
          <div className="mb-cred">
            <PersonCell name={d.requester.is_me ? 'You' : d.requester.name} initials={d.requester.initials}><MkLine>{roleLine(d)}</MkLine></PersonCell>
            <MkPill icon={<Svg d={I.clock} />}>{d.duration_label}</MkPill>
          </div>
          {dialog.kind === 'reject' && <p className="cv-note">Rejecting as <b>{d.stage === 'admin' ? 'Vault Admin' : 'Reporting Manager'}</b></p>}
        </ConfirmModal>
      )}
    </CvPage>
  );
}
