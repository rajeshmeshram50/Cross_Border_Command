import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { Shimmer } from '../../../components/ui/Shimmer';
import {
  MasterBanner, MasterBannerButton, type MasterColumn, MasterKpi, MasterListEmptyAction, MasterPanel, MasterPopupButton, MasterSubTabs,
  MasterValueTiles, MkAction, MkActions, MkCode, MkSr, MkTag, TableFooter, MasterFieldNote, MasterPopupTable, MkId, MkLine, MkMeter, MkStack,
  MkTwoLine, type MkTone,
} from '../../../components/master-kit';
import { cvApi, type BinCounts, type BinRetention, type RetentionImpact, type BinRow, type BinVault, type Loose, type PageMeta } from '../cvApi';
import {
  ActBtn, CategoryCell, ConfirmModal, CvEmpty, CvPage, CvPopup, CvStrip, CvTable, CvTabsRow, DateCell, NameCell, OwnerCell, PersonCell, RiskFlag, StripBtn,
  Svg, IC, errMsg, fmtDay, useCvMeta,
} from '../shared';

const LEFT_TONE: Record<string, MkTone> = { ok: 'green', warn: 'amber', bad: 'red' };
const I_ALL = '<path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><line x1="10" y1="12" x2="14" y2="12"/>';
const I_SOON = '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M9 2h6"/>';
const I_CLOCK = '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>';
const I_SHIELD = '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>';
const I_GEAR = '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>';
const I_INFO = '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>';

const TABS: { key: string; label: string; icon: string }[] = [
  { key: 'all', label: 'All Items', icon: I_ALL },
  { key: 'mine', label: 'Deleted by Me', icon: IC.user },
  { key: 'team', label: 'Team Credentials', icon: IC.users },
  { key: 'soon', label: 'Expiring Soon', icon: I_SOON },
];
const VAULT_TABS: { key: BinVault; label: string; icon: string }[] = [
  { key: 'normal', label: 'My Vault', icon: IC.lock },
  { key: 'critical', label: 'Critical Vault', icon: I_SHIELD },
];
const VAULT_LABEL: Record<BinVault, string> = { normal: 'My Vault', critical: 'Critical Vault' };

type Ask = { kind: 'purge'; row: BinRow } | { kind: 'empty' } | null;

export default function RecycleBin() {
  const toast = useToast();
  const { typeOf } = useCvMeta();
  const [tab, setTab] = useState('all');
  const [vault, setVault] = useState<BinVault>('normal');
  const [counts, setCounts] = useState<Record<BinVault | 'total', BinCounts> | null>(null);
  const [dq, setQ] = useState('');   // the search box waits for a typing pause itself
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [rows, setRows] = useState<BinRow[]>([]);
  const [rowsKey, setRowsKey] = useState('');
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [tabs, setTabs] = useState<Record<string, number>>({});
  const [summary, setSummary] = useState<Loose | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [retention, setRetention] = useState(false);
  const [reload, setReload] = useState(0);
  const [restoring, setRestoring] = useState<Set<number>>(new Set());

  const days: number = summary?.retention_days ?? 30;
  const purgeAllowed = !!summary?.purge_allowed;
  const next: { name: string; days: number } | null = summary?.next_deletion ?? null;
  const canEmpty = !!summary?.can_empty;

  const filt = `${tab}|${vault}|${dq}`;
  const lastFilt = useRef(filt);

  useEffect(() => {
    if (lastFilt.current !== filt) {
      lastFilt.current = filt;
      if (page !== 1) { setPage(1); return; }
    }
    let on = true;
    setLoading(true);
    cvApi.bin({ tab, vault, q: dq, page, per_page: perPage }).then(r => {
      if (!on) return;
      setRows(r.data); setRowsKey(`${tab}|${vault}|${dq}`); setMeta(r.meta); setTabs(r.tabs); setCounts(r.counts ?? null); setSummary(r.summary); setError('');
      if (r.purged > 0) toast.warning(`${r.purged} item${r.purged > 1 ? 's' : ''} permanently deleted after ${r.summary?.retention_days ?? ''} days`);
      if (r.meta.current_page > r.meta.last_page && r.meta.last_page >= 1) setPage(r.meta.last_page);
    }).catch(e => { if (on) { setError(errMsg(e)); setRows([]); } }).finally(() => { if (on) setLoading(false); });
    return () => { on = false; };
  }, [tab, vault, dq, page, perPage, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(() => setReload(n => n + 1), []);

  const restore = async (row: BinRow) => {
    if (restoring.has(row.id)) return;
    setRestoring(s => new Set(s).add(row.id));
    try {
      const r = await cvApi.restore(row.id);
      toast.success(r.message);
      refresh();
    } catch (e) { toast.error('Could not restore', errMsg(e)); }
    finally { setRestoring(s => { const n = new Set(s); n.delete(row.id); return n; }); }
  };

  const confirmAsk = async () => {
    if (!ask) return;
    setBusy(true);
    try {
      if (ask.kind === 'purge') {
        const r = await cvApi.purge(ask.row.id);
        toast.warning(r.message);
      } else {
        const r = await cvApi.emptyBin(vault);
        toast.warning(r.message);
      }
      setAsk(null);
      refresh();
    } catch (e) {
      toast.error('Could not delete', errMsg(e));
    } finally { setBusy(false); }
  };

  const start = meta ? (meta.current_page - 1) * meta.per_page : 0;

  const shimmer = (loading && (!rows.length || rowsKey !== `${tab}|${vault}|${dq}`));

  const columns: MasterColumn<BinRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 56, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Credential ID', width: 116, render: r => <MkCode code={r.code} date={r.type_label} /> },
    { key: 'name', label: 'Credential Name', width: 236, align: 'left', render: r => <NameCell row={r} typeIcon={typeOf(r.type)?.icon} /> },
    { key: 'category', label: 'Category', width: 150, render: r => <CategoryCell label={r.type_label} group={r.category_group} /> },
    { key: 'owner', label: 'Owner', width: 184, align: 'left', render: r => <OwnerCell row={{ owner: r.owner, scope: r.scope } as Parameters<typeof OwnerCell>[0]['row']} /> },
    { key: 'risk', label: 'Risk', width: 96, render: r => <RiskFlag risk={r.risk} /> },
    { key: 'by', label: 'Deleted By', width: 176, align: 'left', render: r => <PersonCell name={r.deleted_by.name} initials={r.deleted_by.initials} /> },
    { key: 'on', label: 'Deleted On', width: 110, render: r => <DateCell iso={r.deleted_at} /> },
    { key: 'left', label: 'Auto-delete In', width: 124,
      render: r => (
        <MkStack>
          <MkId>{r.days_left} {r.days_left === 1 ? 'day' : 'days'}</MkId>
          <MkMeter variant="bar" value={Math.max(3, r.left_pct)} tone={LEFT_TONE[r.urgency]} title={`Deleted permanently on ${fmtDay(r.purges_at)}`} />
          <MkLine>on {fmtDay(r.purges_at).replace(/ \d{4}$/, '')}</MkLine>
        </MkStack>
      ) },
    { key: 'act', label: 'Action', width: 186,
      render: r => (
        <MkActions>
          <span title={r.can_restore ? undefined : (r.locked_reason ?? undefined)}>
            <MkAction showLabel icon={<Svg d={IC.restore} />} label={restoring.has(r.id) ? 'Restoring…' : 'Restore'} busy={restoring.has(r.id)}
              disabled={!r.can_restore || busy} onClick={() => restore(r)} />
          </span>
          {r.can_purge && <ActBtn icon={IC.del} title="Delete permanently" onClick={() => setAsk({ kind: 'purge', row: r })} />}
        </MkActions>
      ) },
  ];

  const askRow = ask?.kind === 'purge' ? ask.row : null;
  const empty = (summary?.items ?? 0) === 0;

  return (
    <CvPage className="rb-page tv-page">
      <CvStrip icon={IC.bin} title="Recycle Bin"
        sub={`Credentials moved to the bin stay here for ${days} days — restore them anytime, or delete them permanently.`}
        actions={
          <StripBtn icon={IC.bin} onClick={() => setAsk({ kind: 'empty' })} disabled={empty || !canEmpty}
            title={summary && !purgeAllowed ? 'Permanent delete is turned off by the CredVault policy'
              : summary && !canEmpty ? (summary.is_bin_admin ? 'Only the Branch Admin can empty the Critical Vault bin' : 'Only a Vault Admin (client admin or Branch Admin) can empty the bin') : undefined}>Empty Bin</StripBtn>
        }
        brief={{
          sub: 'Keeping removed credentials safe for a set period so nothing is lost by mistake.',
          steps: [
          { icon: IC.bin, title: 'Move to Bin', desc: 'Credentials removed from My Vault, Team Vault or Critical Vault come here instead of being erased.' },
          { icon: IC.restore, title: 'Restore Anytime', desc: 'Restore a credential to its vault with all its fields, owner and settings.' },
          { icon: I_CLOCK, title: `Auto-delete After ${days} Days`, desc: 'Items are permanently deleted when the retention period ends. You can change the period.' },
          { icon: IC.close, title: 'Delete Permanently', desc: 'Erase an item right away, or empty the whole bin. This cannot be undone.' },
          ],
        }} />

      <div className="rbx">
        <MasterBanner icon={<Svg d={IC.bin} size={26} />} label="Retention period" title={summary ? `${days} days` : '—'}
          action={summary && <MasterBannerButton onClick={() => setRetention(true)}><Svg d={I_GEAR} size={11} />Change period</MasterBannerButton>}>
          {summary?.retention_fixed
            ? `Critical Vault items are permanently deleted ${days} days after they are moved to the bin. This period is fixed.`
            : `Items are permanently deleted ${days} days after they are moved to the bin.`}
        </MasterBanner>
        <MasterKpi stacked tone="teal" icon={<Svg d={I_ALL} />} label="Items in bin" value={summary?.items ?? null} sub="Restorable until purged" />
        <MasterKpi stacked tone="sky" icon={<Svg d={IC.user} />} label="Deleted by me" value={summary?.deleted_by_me ?? null} sub="Moved to bin by you" />
        <MasterKpi stacked tone="amber" icon={<Svg d={I_SOON} />} label="Expiring soon" value={summary?.expiring_soon ?? null} sub="Deleted within 7 days" />
        <MasterKpi stacked tone="rose" icon={<Svg d={I_SHIELD} />} label="Critical items" value={summary?.critical ?? null} sub="High-risk credentials in bin" />
        <MasterKpi stacked tone="green" icon={<Svg d={I_CLOCK} />} label="Next deletion" value={next ? `${next.days} ${next.days === 1 ? 'day' : 'days'}` : null}
          sub={next ? `Deletes ${next.name}` : summary ? 'Bin is empty' : '…'} />
      </div>

      <MasterPanel>
        <CvTabsRow tabs={TABS.map(t => ({ ...t, count: counts?.total[t.key as keyof BinCounts] ?? tabs[t.key] ?? null }))} active={tab} onTab={setTab}
          search={dq} onSearch={setQ} placeholder="Search by credential ID, name, category or owner..." />
        <MasterSubTabs list ariaLabel="Vault" value={vault} onChange={setVault}
          tabs={VAULT_TABS.map(v => ({ key: v.key, label: v.label, icon: <Svg d={v.icon} />, count: counts?.[v.key]?.[tab as keyof BinCounts] ?? 0 }))} />
        <CvTable columns={columns} rows={rows} rowKey={r => r.id} loading={shimmer}
          empty={error
            ? <CvEmpty icon={IC.bin} title="Could not load the recycle bin" sub={error} action={<MasterListEmptyAction onClick={refresh}>Try again</MasterListEmptyAction>} />
            : <CvEmpty icon={IC.bin} title={dq ? 'No items match your search' : 'The recycle bin is empty'}
              sub={dq ? 'Try a credential name, ID, owner or category.' : `Credentials you move to the bin stay here for ${days} days.`} />} />
        <TableFooter loading={loading} unit="items"
          total={error ? 0 : meta?.total ?? 0} page={meta?.current_page ?? page} pageSize={perPage}
          onPage={setPage} onPageSize={n => { setPerPage(n); setPage(1); }} />
      </MasterPanel>

      {ask && (
        <ConfirmModal
          danger
          icon={IC.bin}
          title={ask.kind === 'empty' ? 'Empty the recycle bin?' : 'Delete permanently?'}
          sub="This cannot be undone."
          cred={askRow ? { icon: typeOf(askRow.type)?.icon, name: askRow.name, code: askRow.code, meta: askRow.type_label, risk: askRow.risk } : undefined}
          points={[
            ask.kind === 'purge'
              ? { icon: IC.del, title: 'All saved data is erased', text: <><b>{askRow?.name}</b> and all its saved data will be erased.</> }
              : { icon: IC.del, title: `All ${summary?.items ?? 0} ${VAULT_LABEL[vault]} items will be erased`, text: `Every ${VAULT_LABEL[vault]} item in the bin will be permanently deleted. The other vault's bin is not touched.` },
            { icon: IC.restore, title: 'No way back', text: 'Deleted items cannot be restored from the bin or anywhere else.' },
          ]}
          ackLabel={ask.kind === 'purge' ? 'I understand this credential cannot be restored.' : 'I understand none of these credentials can be restored.'}
          confirmLabel={ask.kind === 'empty' ? 'Empty Bin' : 'Delete Permanently'}
          confirmIcon={IC.bin}
          busy={busy}
          onConfirm={confirmAsk}
          onClose={() => { if (!busy) setAsk(null); }}
        />
      )}

      {retention && summary && (
        <RetentionModal vault={vault} current={days}
          options={(summary.retention_options as number[] | undefined)?.length ? summary.retention_options as number[] : [7, 15, 30, 60, 90]}
          fixed={!!summary.retention_fixed} canChange={!!summary.can_change_retention}
          onClose={() => setRetention(false)}
          onSaved={() => { setRetention(false); refresh(); }} />
      )}
    </CvPage>
  );
}

function RetentionModal({ vault, current: listDays, options, fixed: listFixed, canChange: listCanChange, onClose, onSaved }: {
  vault: BinVault; current: number; options: number[]; fixed: boolean; canChange: boolean; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [ret, setRet] = useState<BinRetention | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [d, setD] = useState(listDays);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let on = true;
    cvApi.binRetention().then(r => {
      if (!on) return;
      setRet(r);
      setD(r[vault].days);
    }).catch(e => { if (on) setLoadErr(errMsg(e)); });
    return () => { on = false; };
  }, [vault]);

  const v = ret?.[vault];
  const current = v?.days ?? listDays;
  const fixed = ret ? vault === 'critical' && !!ret.critical.fixed : listFixed;
  const canChange = v ? v.can_change : listCanChange;
  const opts = useMemo(() => (v?.options.length ? v.options : options), [v, options]);
  const locked = fixed || !canChange;
  const loading = !ret && !loadErr;

  const [warn, setWarn] = useState<RetentionImpact | null>(null);

  const commit = async (confirmPurge: boolean) => {
    setBusy(true);
    try {
      const r = await cvApi.saveBinRetention(d, confirmPurge);
      toast.success(r.message);
      cvApi.meta(true).catch(() => undefined);
      onSaved();
    } catch (e) {
      if ((e as { status?: number })?.status === 409 && !confirmPurge) {
        const p = (await cvApi.binRetention(d).catch(() => null))?.preview;
        if (p?.total) { setWarn(p); setBusy(false); return; }
      }
      toast.error('Could not change the period', errMsg(e));
      setBusy(false);
    }
  };

  const save = async () => {
    if (locked || d === current) { onClose(); return; }
    if (d > current) { await commit(false); return; }
    setBusy(true);
    try {
      const p = (await cvApi.binRetention(d)).preview;
      if (p && p.total > 0) { setWarn(p); setBusy(false); return; }
    } catch (e) {
      toast.error('Could not check the recycle bin', errMsg(e));
      setBusy(false);
      return;
    }
    await commit(false);
  };

  if (warn) {
    const rows = warn.items;
    return (
      <ConfirmModal
        danger
        icon={IC.bin}
        title={`Change retention to ${warn.days} days?`}
        sub={`${warn.total} ${warn.total === 1 ? 'credential' : 'credentials'} will be permanently deleted. This cannot be undone.`}
        points={[
          { icon: I_CLOCK, title: `Older than ${warn.days} days`, text: <>{warn.total === 1 ? 'This credential has' : 'These credentials have'} been in the bin longer than {warn.days} days, so the new period deletes {warn.total === 1 ? 'it' : 'them'} right away.</> },
          { icon: IC.restore, title: 'Everything else stays', text: `Other items stay in the bin and are counted on the new ${warn.days}-day period.` },
        ]}
        ackLabel={`I understand ${warn.total === 1 ? 'this credential' : `these ${warn.total} credentials`} will be deleted permanently.`}
        confirmLabel="Confirm & Delete"
        confirmIcon={IC.bin}
        busy={busy}
        busyLabel="Deleting…"
        onConfirm={() => commit(true)}
        onClose={() => { if (!busy) setWarn(null); }}
      >
        <MasterPopupTable head={['Credential ID', 'Credential Name', 'In Bin']} maxRows={5}
          rows={rows.map(it => [
            <MkTag>{it.code}</MkTag>,
            <MkTwoLine title={it.name} sub={it.in_my_bin === false && it.owner ? `${it.owner}'s bin` : undefined} />,
            `${it.days_in_bin} ${it.days_in_bin === 1 ? 'day' : 'days'}`,
          ])} />
      </ConfirmModal>
    );
  }

  return (
    <CvPopup size="narrow" icon={I_CLOCK} title="Retention period" busy={busy} onClose={onClose}
      sub="How long credentials stay in the recycle bin before they are permanently deleted."
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} disabled={locked || loading} onClick={save}>{busy ? 'Saving…' : 'Save'}</MasterPopupButton>
      </>}>
      {ret && <MasterFieldNote>{`One period for My Vault and Critical Vault${ret.scope === 'branch' && ret.branch?.name
        ? `, for everyone in ${ret.branch.name}.` : ' — the company default, for every branch without its own period.'}`}</MasterFieldNote>}
      {loading ? (
        <div role="status" aria-label="Loading the retention period"><Shimmer height={66} radius={14} /></div>
      ) : <>
        <MasterValueTiles ariaLabel="Retention period" cols={opts.length} value={d} onChange={o => { if (!locked) setD(o); }}
          options={opts.map(o => ({ value: o, big: o, unit: 'days', disabled: locked && o !== d }))} />
        <MasterFieldNote icon={<Svg d={I_INFO} />}>{fixed
          ? `The Critical Vault keeps binned items a fixed ${current} days. This period cannot be changed.`
          : loadErr ? loadErr
            : !canChange ? 'Only a Vault Admin (client admin or Branch Admin) can change the retention period.'
              : (ret?.note ?? 'Items already older than the new period are deleted right away.')}</MasterFieldNote>
      </>}
    </CvPopup>
  );
}
