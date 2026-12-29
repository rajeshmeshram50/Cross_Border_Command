import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../../../contexts/ToastContext';
import { MasterPanel, MkActions, MkBadge, MkClip, MkCode, MkId, MkLine, MkPill, MkSr, MkStack, MkTag, TableFooter, type MasterColumn, type MkTone } from '../../../components/master-kit';
import { cvApi, CvApiError, setListSync, takeListSynced, type CredentialDetail, type CredentialRow, type PageMeta, type ShareRow } from '../cvApi';
import UnlockModal from '../critical/UnlockModal';
import CredentialFormModal from '../form/CredentialFormModal';
import {
  ActBtn, ConfirmModal, copyText, CvEmpty, CvPage, CvStrip, CvTable, CvTabsRow, DateCell, errMsg, fmtDate, IC, NameCell, PersonCell, StripBtn, useCvMeta,
} from '../shared';
import CredentialTable from './CredentialTable';
import BinConfirm from './BinConfirm';
import GeneratorModal from './GeneratorModal';
import ShareModal from './ShareModal';
import ViewDrawer from './ViewDrawer';

type TabKey = 'all' | 'mine' | 'team' | 'shared' | 'sharedby';

const TABS: { k: TabKey; l: string; i: string }[] = [
  { k: 'all', l: 'All Credentials', i: IC.lock },
  { k: 'mine', l: 'My Credentials', i: IC.user },
  { k: 'team', l: 'Team Credentials', i: IC.users },
  { k: 'shared', l: 'Shared With Me', i: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>' },
  { k: 'sharedby', l: 'Shared By Me', i: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>' },
];

const STEP_ICO = {
  cred: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17c.6-1.8 2-2.8 3.5-2.8s2.9 1 3.5 2.8"/><line x1="15" y1="10" x2="18" y2="10"/><line x1="15" y1="14" x2="18" y2="14"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
};
const STEPS = [
  { icon: STEP_ICO.cred, title: 'Add Credential', desc: 'Save a login, secure note, card, or API key with its URL, username, and password.' },
  { icon: STEP_ICO.folder, title: 'Organise with Folders & Tags', desc: 'Group credentials by system, project, or purpose so they are quick to find.' },
  { icon: IC.shield, title: 'Keep Passwords Strong', desc: 'Generate strong passwords and fix weak, reused, or expiring ones flagged by Password Health.' },
  { icon: IC.share, title: 'Share Securely When Needed', desc: 'Share a credential with a colleague or team, with view-only or edit access you can revoke.' },
];
const BAN = '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>';

const STATE_LABEL: Record<ShareRow['state'], string> = { active: 'Active', soon: 'Expiring soon', expired: 'Expired', revoked: 'Revoked' };
const STATE_TONE: Record<ShareRow['state'], MkTone> = { active: 'green', soon: 'amber', expired: 'grey', revoked: 'crimson' };

const isDead = (s: ShareRow) => s.state === 'revoked' || s.state === 'expired';
function expiresLeft(s: ShareRow): string {
  if (s.state === 'revoked') return '—';
  const ms = new Date(s.expires_at!).getTime() - Date.now();
  if (ms <= 0) { const d = Math.max(1, Math.round(-ms / 864e5)); return `Expired ${d} ${d === 1 ? 'day' : 'days'} ago`; }
  if (ms < 864e5) return `${Math.max(1, Math.round(ms / 36e5))}h left`;
  const d = Math.round(ms / 864e5);
  return `${d} ${d === 1 ? 'day' : 'days'} left`;
}

export default function MyVault() {
  const toast = useToast();
  const { typeOf } = useCvMeta();
  const [params, setParams] = useSearchParams();

  const [tab, setTab] = useState<TabKey>('all');
  const [dq, setQ] = useState('');   // the search box waits for a typing pause itself
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [rows, setRows] = useState<CredentialRow[]>([]);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [pm, setPm] = useState<PageMeta | null>(null);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick(t => t + 1), []);
  const seq = useRef(0);
  // Tab badge counts change only with the search term or a data change (tick),
  // never on a tab / page switch — so we refetch them only when this key moves
  // and otherwise keep the set we already have.
  const countsKey = useRef('');

  const [form, setForm] = useState<{ credentialId?: number; prefillPassword?: string; detail?: CredentialDetail } | null>(null);
  const [gen, setGen] = useState(false);
  const [viewId, setViewId] = useState<number | null>(null);
  const [shareId, setShareId] = useState<number | null>(null);
  const [binRow, setBinRow] = useState<CredentialRow | null>(null);
  const [unlockId, setUnlockId] = useState<number | null>(null);
  const [revoke, setRevoke] = useState<ShareRow | null>(null);
  const [revoking, setRevoking] = useState(false);

  const [shareCred, setShareCred] = useState<number | null>(null);

  useEffect(() => {
    const a = params.get('action');
    const t = params.get('tab');
    const cid = Number(params.get('credential_id')) || null;
    if (!a && !t && !cid) return;
    if (a === 'add') setForm({});
    else if (a === 'generate') setGen(true);
    if (t && TABS.some(x => x.k === t)) { setTab(t as TabKey); setPage(1); }
    if (cid) setShareCred(cid);
    const next = new URLSearchParams(params);
    ['action', 'tab', 'credential_id'].forEach(k => next.delete(k));
    setParams(next, { replace: true });
  }, [params, setParams]);

  useEffect(() => { setPage(1); }, [dq]);

  useEffect(() => {
    const n = ++seq.current;
    setLoading(true);
    setFailed(null);
    const key = `${dq}|${tick}`;
    const wantCounts = countsKey.current !== key;
    (async () => {
      try {
        if (tab === 'sharedby') {
          // The shares page and the tab badges do not depend on each other: ask for both at once.
          const countsReq = wantCounts ? cvApi.vaultList(false, { tab: 'all', page: 1, per_page: 1 }) : null;
          countsReq?.catch(() => {});   // its failure is handled where it is awaited below
          const r = await cvApi.sharedByMe({ q: dq, page, per_page: perPage, ...(shareCred ? { credential_id: shareCred } : {}) });
          if (n !== seq.current) return;
          if (!r.data.length && page > 1 && r.meta.last_page < page) { setPage(Math.max(1, r.meta.last_page)); return; }
          setShares(r.data); setPm(r.meta);
          if (countsReq) {
            const c = await countsReq;
            if (n !== seq.current) return;
            setCounts(c.tabs); countsKey.current = key;
          }
        } else {
          const r = await cvApi.vaultList(false, { tab, q: dq, page, per_page: perPage, with_counts: wantCounts ? 1 : 0 });
          if (n !== seq.current) return;
          if (!r.data.length && page > 1 && r.meta.last_page < page) { setPage(Math.max(1, r.meta.last_page)); return; }
          setRows(r.data); setPm(r.meta);
          if (wantCounts && r.tabs) { setCounts(r.tabs); countsKey.current = key; }
        }
      } catch (e) {
        if (n !== seq.current) return;
        setFailed(errMsg(e));
        if (tab === 'sharedby') setShares([]); else setRows([]);
        setPm(null);
      } finally {
        if (n === seq.current) setLoading(false);
      }
    })();
  }, [tab, dq, page, perPage, tick, shareCred]);

  // A save / edit / move-to-bin brings this page back with it (cvApi ListSync): no second request.
  useEffect(() => {
    if (tab === 'sharedby') return;
    return setListSync({
      critical: false,
      query: () => ({ tab, q: dq, page, per_page: perPage, with_counts: 1 }),
      tabs: () => (countsKey.current === `${dq}|${tick}` ? counts : null),
      apply: r => {
        if (!r.data.length && page > 1 && r.meta.last_page < page) { setPage(Math.max(1, r.meta.last_page)); return; }
        seq.current++;   // a load still on the wire is older than this answer
        setRows(r.data); setPm(r.meta); setFailed(null); setLoading(false);
        if (r.tabs) { setCounts(r.tabs); countsKey.current = `${dq}|${tick}`; }
      },
    });
  }, [tab, dq, page, perPage, tick, counts]);
  const afterWrite = useCallback(() => { if (!takeListSynced()) reload(); }, [reload]);

  const copyPw = useCallback(async (r: CredentialRow) => {
    try {
      const d = await cvApi.reveal(r.id, 'copy');
      await copyText(d.value, d.clear_clipboard_after);
      toast.success(`${d.label} for ${r.name} copied`, d.clear_clipboard_after ? `The clipboard clears in ${d.clear_clipboard_after} seconds.` : undefined);
    } catch (e) {
      if (e instanceof CvApiError && e.status === 423) { setUnlockId(r.id); return; }
      toast.error('Could not copy', errMsg(e));
    }
  }, [toast]);

  const doRevoke = async () => {
    if (!revoke || revoking) return;
    setRevoking(true);
    try {
      const r = await cvApi.revoke(revoke.id);
      toast.warning(r.message || `${revoke.recipient.name} no longer has access to ${revoke.credential?.name ?? 'the credential'}`);
      setRevoke(null);
      reload();
    } catch (e) {
      toast.error('Could not revoke access', errMsg(e));
    } finally {
      setRevoking(false);
    }
  };

  const tabLabel = TABS.find(t => t.k === tab)?.l ?? 'My Vault';
  const onTab = (k: string) => { setTab(k as TabKey); setPage(1); setShareCred(null); };
  const start = pm ? (pm.current_page - 1) * pm.per_page : 0;

  const emptyTitle = failed ? 'Could not load credentials' : dq ? 'No credentials match your search' : 'No credentials yet';
  const emptySub = failed ? failed
    : dq ? 'Try a different credential ID, name, category, username, or owner.'
      : tab === 'shared' ? 'Credentials that colleagues share with you will appear here.'
        : `Credentials you add to ${tab === 'all' ? 'My Vault' : tabLabel} will appear here.`;

  const shareCols: MasterColumn<ShareRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 56, render: (_s, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Credential ID', width: 110, render: s => <MkCode code={s.credential?.code ?? '—'} date={fmtDate(s.credential?.updated_at)} /> },
    { key: 'name', label: 'Credential Name', width: 236, align: 'left', render: s => (s.credential ? <NameCell row={s.credential} typeIcon={typeOf(s.credential.type)?.icon} /> : <MkId>Deleted credential</MkId>) },
    { key: 'to', label: 'Shared With', width: 190, align: 'left',
      render: s => <PersonCell name={s.recipient.name} initials={s.recipient.type === 'team' ? 'T' : s.recipient.initials}><MkBadge dot tone="teal">{s.recipient.sub}</MkBadge></PersonCell> },
    { key: 'perm', label: 'Permission', width: 110, render: s => <MkTag>{s.permission_label}</MkTag> },
    { key: 'on', label: 'Shared On', width: 110, render: s => <DateCell iso={s.shared_at} /> },
    { key: 'exp', label: 'Expires', width: 130,
      render: s => (s.expires_at ? <DateCell iso={s.expires_at} sub={expiresLeft(s)} /> : <MkStack><MkId>No expiry</MkId><MkLine>Until revoked</MkLine></MkStack>) },
    { key: 'reason', label: 'Reason', width: 220, align: 'left', render: s => <MkLine><MkClip text={s.reason || '—'} max={34} /></MkLine> },
    { key: 'status', label: 'Status', width: 130, render: s => <MkPill dot tone={STATE_TONE[s.state]}>{STATE_LABEL[s.state]}</MkPill> },
    { key: 'act', label: 'Action', width: 110,
      render: s => {
        const c = s.credential;
        return (
          <MkActions>
            <ActBtn icon={IC.view} title="View credential" disabled={!c} onClick={() => c && setViewId(c.id)} />
            <ActBtn icon={BAN} title={isDead(s) ? STATE_LABEL[s.state] : 'Revoke access'} disabled={isDead(s)} onClick={() => setRevoke(s)} />
          </MkActions>
        );
      } },
  ];

  return (
    <CvPage>
      <CvStrip icon={IC.lock} title="My Vault"
        sub="Store and manage your personal logins, secure notes, and secrets — encrypted and visible only to you."
        brief={{ sub: 'Saving your personal credentials securely, keeping them organised and strong, and sharing them only when needed.', steps: STEPS }}
        actions={(
          <>
            <StripBtn ghost icon={IC.key} onClick={() => setGen(true)}>Generate Password</StripBtn>
            <StripBtn icon={IC.plus} onClick={() => setForm({})}>Add Credential</StripBtn>
          </>
        )} />

      <MasterPanel>
        <CvTabsRow tabs={TABS.map(t => ({ key: t.k, label: t.l, icon: t.i, count: counts ? counts[t.k] ?? 0 : null }))}
          active={tab} onTab={onTab} search={dq} onSearch={setQ}
          placeholder={tab === 'sharedby' ? 'Search by credential ID, name, person, team or reason...' : 'Search by credential ID, name, category, username or owner...'} />

        {tab === 'sharedby' ? (
          <CvTable columns={shareCols} rows={shares} rowKey={s => s.id} rowClassName={s => (isDead(s) ? 'cv-dead' : undefined)} loading={loading}
            empty={<CvEmpty title={failed ? 'Could not load your shares' : dq ? 'No shares match your search' : 'You haven’t shared any credentials yet'}
              sub={failed ?? (dq ? 'Try a credential name, ID, person or team.' : 'Use Share on any of your credentials and it will be tracked here.')} />} />
        ) : (
          <CredentialTable secretLabels rows={rows} startIndex={start} loading={loading} emptyTitle={emptyTitle} emptySub={emptySub}
            onEdit={r => setForm({ credentialId: r.id })}
            onShare={r => setShareId(r.id)}
            onView={r => setViewId(r.id)}
            onCopy={copyPw}
            onDelete={r => setBinRow(r)} />
        )}

        <TableFooter loading={loading} unit={tab === 'sharedby' ? 'shares' : 'credentials'}
          total={pm?.total ?? 0} page={pm?.current_page ?? page} pageSize={perPage}
          onPage={setPage} onPageSize={n => { setPerPage(n); setPage(1); }} />
      </MasterPanel>

      {form && (
        <CredentialFormModal credentialId={form.credentialId} prefillPassword={form.prefillPassword} initialDetail={form.detail}
          onClose={() => setForm(null)} onSaved={() => { setForm(null); afterWrite(); }} />
      )}
      {gen && <GeneratorModal onClose={() => setGen(false)} onUse={pw => { setGen(false); setForm({ prefillPassword: pw }); }} />}
      {viewId != null && (
        <ViewDrawer fieldLabels key={viewId} credentialId={viewId} onClose={() => setViewId(null)} onChanged={afterWrite}
          onEdit={(id, detail) => { setViewId(null); setForm({ credentialId: id, detail }); }}
          onShare={id => { setViewId(null); setShareId(id); }} />
      )}
      {shareId != null && <ShareModal credentialId={shareId} onClose={() => setShareId(null)} onShared={reload} />}
      {binRow && <BinConfirm row={binRow} onClose={() => setBinRow(null)} onDone={() => { setBinRow(null); afterWrite(); }} />}
      {unlockId != null && (
        <UnlockModal credentialId={unlockId} onClose={() => setUnlockId(null)} onChanged={afterWrite}
          onFullDetails={id => { setUnlockId(null); setViewId(id); }} />
      )}
      {revoke && (
        <ConfirmModal title="Revoke access?" icon={BAN}
          sub="They lose access immediately. You can share it again later."
          cred={revoke.credential ? { icon: typeOf(revoke.credential.type)?.icon, name: revoke.credential.name, code: revoke.credential.code, meta: revoke.credential.type_label, risk: revoke.credential.risk } : undefined}
          busy={revoking} confirmLabel="Revoke" confirmIcon={BAN} onConfirm={doRevoke} onClose={() => setRevoke(null)}>
          <p className="cv-note">
            <b>{revoke.recipient.name}</b> will immediately lose access to <b>{revoke.credential?.name}</b> ({revoke.credential?.code}). You can share it again later.
          </p>
        </ConfirmModal>
      )}
    </CvPage>
  );
}
