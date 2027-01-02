/**
 * Sourcing Target Management (/p2p/sourcing-tracker): assign products to a team member to source, and track
 * each product until a supplier is mapped and it is marked Completed.
 *
 * GET /p2p/sourcing-targets?tab=all|created|assigned does the tab, search and paging, and sends the tab counts
 * with every page. Pages already seen are kept, so going back to a tab shows it at once while it refreshes.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon, TableFooter,
  MkAction, MkActions, MkBadge, MkCode, MkCount, MkDash, MkEntity, MkPill, MkSr,
  type MasterColumn,
} from '../../../../components/master-kit';
import FullPageLoader from '../../../../components/ui/FullPageLoader';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { preloadable, useIdlePreload } from '../../../../utils/preloadable';
import { useBodyClass } from '../../../../utils/useBodyClass';
import api from '../../../../api';
import type { SupplierPrefill, VendorPayload } from '../../p2p-master-management/supplier-management/AddVendorModal';
import { apiErrorMessage } from './apiError';
import { fromApi, tatState, type ApiTargetRow, type SourceType, type SourcingTarget } from './data';
import { dmy } from './format';
import { PersonCell, ProgressCell, TatCell } from './StmBits';
import { useAbort } from './useAbort';
import { useLookups } from './useLookups';
/* The planner's list and popup styling (mk-mt-*), shared so both screens look the same. */

/* Popups load once the page is idle, so opening one needs no wait. Add Supplier (Convert) is large and rare: on demand. */
const AssignTargetModal = preloadable(() => import('./AssignTargetModal'));
const SourcingTargetReport = preloadable(() => import('./SourcingTargetReport'));
const AddVendorModal = preloadable(() => import('../../p2p-master-management/supplier-management/AddVendorModal'));
const POPUPS = [AssignTargetModal, SourcingTargetReport];

type Tab = 'all' | 'created' | 'assigned';
type Counts = Record<Tab, number>;
type ListQuery = { tab: Tab; page: number; per_page: number; q?: string };
/** `query`: what the rows answer (its page is the one the server gave). */
type PageData = { rows: SourcingTarget[]; total: number; query: ListQuery };
type ListResponse = { data: { rows: ApiTargetRow[]; counts: Counts; pagination: { page: number; total: number } } };
type Dialog = { kind: 'add' } | { kind: 'edit' | 'report'; row: SourcingTarget };
type Converting = { supplierId: number; name: string; row: SourcingTarget; scope: 'domestic' | 'international'; prefill: SupplierPrefill };

const URL = '/p2p/sourcing-targets';
/** Pages kept per visit (oldest dropped first). */
const CACHE_MAX = 30;
const SOURCE: Record<SourceType | 'mixed', { label: string; icon: ReactNode; sub: string; subIcon: ReactNode }> = {
  mixed: { label: 'Mixed', icon: MasterIcon.box(11), sub: 'Master + Manual', subIcon: MasterIcon.box(12) },
  master: { label: 'Master', icon: MasterIcon.database(11), sub: 'Product Master', subIcon: MasterIcon.box(12) },
  manual: { label: 'Manual', icon: MasterIcon.edit(11), sub: 'Manual Entry', subIcon: MasterIcon.edit(12) },
};
/* Smallest column widths (px). compact: the Report button is icon only and Total Products takes any spare width. */
const LIST_W = {
  full: { sr: 53, code: 113, source: 128, tat: 128, by: 158, to: 165, products: 146, suppliers: 98, progress: 218, act: 278 },
  compact: { sr: 46, code: 110, source: 126, tat: 124, by: 140, to: 156, products: 130, suppliers: 96, progress: 215, act: 100 },
};
/* Each column's part of the full width (%), from the design, so wide screens spread the spare room evenly. */
const LIST_SHARE: Record<keyof typeof LIST_W.full, number> = { sr: 3.5, code: 7.5, source: 8.5, tat: 8.5, by: 10.5, to: 11, products: 11, suppliers: 6.5, progress: 14.5, act: 18.5 };
const LIST_FULL_W = Object.values(LIST_W.full).reduce((a, b) => a + b, 0);

export default function SourcingTracker() {
  useBodyClass('sct-page-on');   // the Add Supplier wizard's styles are scoped to this class
  const toast = useToast();
  const { user } = useAuth();
  const myId = user?.id != null ? String(user.id) : null;
  useIdlePreload(POPUPS);

  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rpp, setRpp] = useState(10);
  const [data, setData] = useState<PageData | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [dlg, setDlg] = useState<Dialog | null>(null);
  const closeDlg = useCallback(() => setDlg(null), []);

  /* The Assign popup's products and team, fetched once the list is in, so it opens with them ready. */
  const lookups = useLookups(!!data);

  /* ── List ── */
  const query = useMemo<ListQuery>(() => ({ tab, page, per_page: rpp, ...(search ? { q: search } : {}) }), [tab, page, rpp, search]);
  const key = JSON.stringify(query);
  const cache = useRef(new Map<string, PageData>());
  const shown = useRef<PageData | null>(null);
  shown.current = data;
  /** A page the list was moved to because its rows are already on screen: nothing to read. */
  const settled = useRef('');
  const next = useAbort();

  const fetchPage = useCallback((q: ListQuery) => {
    // A newer request cancels the one before it.
    const signal = next();
    setFailed(false);
    /** Moves the pager to the rows on screen. */
    const settle = (at: ListQuery) => { settled.current = JSON.stringify(at); setPage(at.page); setRpp(at.per_page); };
    return api.get<ListResponse>(URL, { params: q, signal })
      .then(r => {
        const { rows, counts: c, pagination } = r.data.data;
        // A page past the end comes back as the last page; it is kept as that one.
        const d: PageData = { rows: rows.map(fromApi), total: pagination.total, query: { ...q, page: pagination.page } };
        const k = JSON.stringify(d.query);
        cache.current.delete(k); cache.current.set(k, d);
        if (cache.current.size > CACHE_MAX) cache.current.delete(cache.current.keys().next().value!);
        setData(d);
        setCounts(c);
        if (d.query.page !== q.page) settle(d.query);
      })
      .catch(e => {
        if (signal.aborted) return;
        toast.error('Could not load sourcing targets', apiErrorMessage(e, 'Please try again.'));
        const on = shown.current?.query;
        if (on && on.tab === q.tab && on.q === q.q) { if (on.page !== q.page || on.per_page !== q.per_page) settle(on); }
        // The rows on screen are another tab's or another search's.
        else { setData(null); setFailed(true); }
      })
      .finally(() => { if (!signal.aborted) setLoading(false); });
  }, [toast, next]);

  /* A seen page shows at once and refreshes quietly; otherwise the rows on screen stay until the next ones arrive. */
  useEffect(() => {
    if (settled.current === key) { settled.current = ''; return; }
    settled.current = '';
    const hit = cache.current.get(key);
    if (hit) setData(hit);
    setLoading(!hit);
    void fetchPage(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, fetchPage]);

  /** After a save: the other pages are stale, this one refreshes in place. */
  const refresh = useCallback(() => { cache.current.clear(); void fetchPage(query); }, [fetchPage, query]);
  const retry = () => { setLoading(true); void fetchPage(query); };
  const changeTab = (t: Tab) => { setTab(t); setPage(1); };

  const onSaved = (r: { code: string; count: number; assignee: string; isEdit: boolean }) => {
    setDlg(null);
    const n = `${r.count} product${r.count === 1 ? '' : 's'}`;
    if (r.isEdit) toast.success(`Sourcing target ${r.code} updated`, `${n} · ${r.assignee}`);
    else toast.success(`Sourcing target ${r.code} assigned`, `${n} assigned to ${r.assignee}`);
    if (!r.isEdit && (tab === 'assigned' || page !== 1 || search)) {
      // Show the list where the new target is on top (that query fetches by itself).
      cache.current.clear();
      setTab('created'); setPage(1); setSearch('');
    } else refresh();
  };

  /* ── Convert to Supplier Master ──
     1. GET …/convert pre-fills the Add Supplier form; 2. that form saves the supplier; 3. POST …/convert links it, and
     its mappings become Supplier Master rows. The report closes meanwhile and comes back after. */
  const [opening, setOpening] = useState<string | null>(null);
  const [converting, setConverting] = useState<Converting | null>(null);
  const nextConvert = useAbort();
  const startConvert = useCallback(async (row: SourcingTarget, supplierId: number, name: string) => {
    const signal = nextConvert();
    setOpening(name);
    setDlg(null);
    const back = () => setDlg({ kind: 'report', row });
    try {
      const [r] = await Promise.all([
        api.get<{ data: Partial<SupplierPrefill> & { converted?: boolean } }>(`/p2p/new-suppliers/${supplierId}/convert`, { signal }),
        AddVendorModal.preload(),
      ]);
      const d = r.data?.data ?? {};
      if (d.converted) {
        toast.info(`${name} is already in the Supplier Master`, 'Its mappings show it as Supplier Master.');
        back();
        return;
      }
      const scope = d.origin === 'international' ? 'international' : 'domestic';
      setConverting({
        supplierId, name, row, scope,
        prefill: { origin: scope, identity: { ...d.identity, company_name: d.identity?.company_name ?? name }, address: d.address ?? {} },
      });
    } catch (e) {
      if (signal.aborted) return;
      toast.error('Couldn’t open Convert to Supplier', apiErrorMessage(e, 'Please try again.'));
      back();
    } finally {
      setOpening(null);
    }
  }, [toast, nextConvert]);
  const closeConvert = useCallback(() => {
    if (converting) setDlg({ kind: 'report', row: converting.row });
    setConverting(null);
  }, [converting]);
  const finishConvert = async (payload: VendorPayload) => {
    if (!converting) return;
    const { supplierId, name, row } = converting;
    const saved = payload.companyName || name;
    setConverting(null);
    if (!payload.vendorId) {
      toast.error('Supplier saved, not linked', `${saved} was saved, but its id did not come back. Open Convert to Supplier again to link it.`);
    } else {
      try {
        const r = await api.post<{ data?: { message?: string } }>(`/p2p/new-suppliers/${supplierId}/convert`, { vendor_id: payload.vendorId });
        toast.success('Converted to Supplier', r.data?.data?.message || `${saved} is now in the Supplier Master.`);
        refresh();
      } catch (e) {
        toast.error('Supplier saved, not linked', apiErrorMessage(e, 'The supplier was saved but could not be linked. Please try again.'));
      }
    }
    setDlg({ kind: 'report', row });
  };

  /* ── Fit the list to the screen: narrower screens use the compact widths before scrolling sideways ── */
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const fit = () => setCompact(el.clientWidth < LIST_FULL_W);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const start = data ? (data.query.page - 1) * data.query.per_page : 0;
  const columns = useMemo<MasterColumn<SourcingTarget>[]>(() => {
    const W = compact ? LIST_W.compact : LIST_W.full;
    const size = (k: keyof typeof LIST_SHARE) => (compact ? { width: W[k], grow: k === 'products' } : { width: W[k], share: LIST_SHARE[k] });
    const report = (row: SourcingTarget) => setDlg({ kind: 'report', row });
    return [
      { key: 'sr', label: 'Sr. No', ...size('sr'), render: (_r, i) => <MkSr n={start + i + 1} /> },
      { key: 'code', label: 'Sourcing Target ID', ...size('code'), render: r => <MkCode code={r.code} date={dmy(r.startDate)} dateTitle="Start date" /> },
      { key: 'source', label: 'I Want to Source To', ...size('source'), render: r => {
        const s = SOURCE[r.sources.length > 1 ? 'mixed' : r.sources[0]];
        return <span className="mk-stm-cell"><MkPill tone="cyan" icon={s.icon}>{s.label}</MkPill><span className="mk-stm-val">{s.subIcon}{s.sub}</span></span>;
      } },
      { key: 'tat', label: 'Sourcing TAT', ...size('tat'), render: r => <TatCell due={r.dueDate} state={tatState(r)} /> },
      { key: 'by', label: 'Created By', ...size('by'), align: 'left', render: r => <PersonCell name={r.createdBy} role={r.createdByRole} /> },
      { key: 'to', label: 'Assigned To', ...size('to'), align: 'left', render: r => <PersonCell name={r.assignedTo} role={r.assigneeRole} none="Unassigned" /> },
      { key: 'products', label: 'Total Products', ...size('products'), align: 'left', render: r => (r.totalProducts
        ? <MkEntity title={r.firstProduct || '—'} fit
            extra={r.totalProducts > 1 && <MkBadge tone="teal" title="View all products" onClick={() => report(r)}>+{r.totalProducts - 1}</MkBadge>} />
        : <MkDash />) },
      { key: 'suppliers', label: 'Mapped Suppliers', ...size('suppliers'), render: r =>
        <MkCount value={r.mappedSuppliers} label="View mapped suppliers in the report" onClick={() => report(r)} /> },
      { key: 'progress', label: 'Sourcing Progress Status', ...size('progress'), render: r =>
        <ProgressCell total={r.totalProducts} done={Math.min(r.completedProducts, r.totalProducts)} /> },
      { key: 'act', label: 'Action', ...size('act'), render: r => {
        const mine = !!myId && r.createdById === myId;
        return (
          <MkActions>
            <MkAction icon={MasterIcon.edit(15)} label={mine ? 'Edit Sourcing Target' : 'Only the creator can edit this target'} disabled={!mine}
              onClick={() => setDlg({ kind: 'edit', row: r })} />
            <MkAction icon={MasterIcon.barChart(14)} label="Sourcing Target Report" showLabel={!compact} onClick={() => report(r)} />
          </MkActions>
        );
      } },
    ];
  }, [compact, start, myId]);

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const addButton = <MasterHeaderButton onClick={() => setDlg({ kind: 'add' })}>{MasterIcon.plus(14, 2.6)}Assign Sourcing Target</MasterHeaderButton>;

  return (
    <MasterPage className="mk-mt-page mk-stm mk-stm-list">
      <MasterHeader icon={MasterIcon.searchCheck(17)} title="Sourcing Target Management"
        subtitle="Assign sourcing targets to team members and track product-wise sourcing progress." actions={addButton} />

      <MasterPanel>
        <MasterToolbar tabs={
          <MasterTabs<Tab> ariaLabel="Sourcing targets" value={tab} onChange={changeTab} tabs={[
            { key: 'all', label: 'All Sourcing Targets', icon: MasterIcon.grid(15, 2.1), count: counts?.all ?? null },
            { key: 'created', label: 'Sourcing Target Created by Me', icon: MasterIcon.edit(15, 2.1), count: counts?.created ?? null },
            { key: 'assigned', label: 'Sourcing Target Assigned to Me', icon: MasterIcon.user(15, 2.1), count: counts?.assigned ?? null },
          ]} />
        }>
          <MasterSearch name="sourcing-target-search" value={search} onSearch={v => { setSearch(v); setPage(1); }}
            placeholder="Search by ID, person, source or status…" />
        </MasterToolbar>

        <MasterScrollArea scrollRef={scrollRef}>
          {loading && !data ? (
            <ShimmerTable rows={Math.max(10, rpp)} cols={columns.length} />
          ) : failed && !data ? (
            <MasterListEmpty icon={MasterIcon.target(null)} title="Sourcing targets could not be loaded">
              Check your connection and <MasterListEmptyAction onClick={retry}>try again</MasterListEmptyAction>.
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={rows} rowKey={r => r.code} refetching={loading}
              empty={loading ? '' : (
                <MasterListEmpty icon={MasterIcon.target(null)} title={search ? `No sourcing targets match “${search}”` : 'No sourcing targets yet'}>
                  {search ? 'Try a different ID, product, person, date or status.'
                    : tab === 'assigned' ? 'Targets that a colleague assigns to you will appear here.'
                    : <>Use <b>Assign Sourcing Target</b> to give a team member products to source.</>}
                </MasterListEmpty>
              )} />
          )}
        </MasterScrollArea>

        {!(failed && !data) && (
          <TableFooter unit={total === 1 ? 'sourcing target' : 'sourcing targets'} total={total} page={page} pageSize={rpp}
            onPage={setPage} onPageSize={n => { setRpp(n); setPage(1); }} pageSizeOptions={[10, 25, 50]} loading={loading && !data} />
        )}
      </MasterPanel>

      <Suspense fallback={null}>
        {(dlg?.kind === 'add' || dlg?.kind === 'edit') && (
          <AssignTargetModal initial={dlg.kind === 'edit' ? dlg.row : undefined} lookups={lookups} onClose={closeDlg} onSaved={onSaved} />
        )}
        {dlg?.kind === 'report' && (
          <SourcingTargetReport row={dlg.row} canMap={!!myId && (dlg.row.createdById === myId || dlg.row.assigneeId === myId)}
            onClose={closeDlg} onChanged={refresh} onConvert={(id, name) => { void startConvert(dlg.row, id, name); }} />
        )}
        {converting && (
          <AddVendorModal scope={converting.scope} prefill={converting.prefill} convertSupplierId={converting.supplierId} canMapProducts={false}
            onClose={closeConvert} onSubmit={(p: VendorPayload) => { void finishConvert(p); }} />
        )}
      </Suspense>
      {opening && <FullPageLoader delayMs={0} label={`Opening Add Supplier — loading ${opening}'s details…`} />}
    </MasterPage>
  );
}
