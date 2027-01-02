/**
 * Request for Quotations (/p2p/rfq): create RFQs for a shipment, an opportunity, stock or operations, map suppliers to
 * their items and compare the prices.
 *
 * The tabs are category → sub → type. Pages already seen are kept, so going back to a tab shows it at once while it
 * refreshes.
 */
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterSubTabs, MasterSearch, MasterScrollArea,
  MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon, TableFooter, MkAction, MkActions, MkBadge, MkCode, MkCount, MkDash,
  MkEntity, MkPill, MkSr, type MasterColumn,
} from '../../../../components/master-kit';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import { preloadable, useIdlePreload } from '../../../../utils/preloadable';
import { useBodyClass } from '../../../../utils/useBodyClass';
import { apiErrorMessage } from '../sourcing-tracker/apiError';
import { dmy } from '../sourcing-tracker/format';
import { useLookups } from '../sourcing-tracker/useLookups';
import { PersonCell, ProgressCell, TatCell } from '../sourcing-tracker/StmBits';
import { NO_EDIT, CATEGORIES, SUBS, TYPES, isLinked, pathOf, tatOf, typesOf, wordsOf, count, type Category, type DocRef, type RfqPath, type RfqRow, type RfqType, type Sub } from './data';
import { rfqApi, type ListPage } from './rfqApi';
import type { GateChoice } from './CreateRfqGate';

/* Popups load once the page is idle, so opening one needs no wait. */
const CreateRfqGate = preloadable(() => import('./CreateRfqGate'));
const RfqForm = preloadable(() => import('./RfqForm'));
const RfqReport = preloadable(() => import('./RfqReport'));
const POPUPS = [CreateRfqGate, RfqForm, RfqReport];

type Dialog = { kind: 'gate' } | { kind: 'create'; path: RfqPath } | { kind: 'edit' | 'report'; row: RfqRow };

/** Pages kept per visit (oldest dropped first). */
const CACHE_MAX = 30;
/** Column widths (px): the smallest, and the full one on a wide screen. */
const FIXED_W = { sr: [46, 58], code: [84, 104], ship: [84, 104], opp: [90, 104], suppliers: [74, 92], tat: [108, 132], progress: [198, 226], act: [226, 236] } as const;
/** These columns share the width that is left, in this proportion. */
const FLEX_W = { by: 136, to: 136, svc: 156, items: 351 } as const;
/** The items column next to a Service Type column. */
const ITEMS_WITH_SVC = 230;
type Col = keyof typeof FIXED_W | keyof typeof FLEX_W;
/** The items column gives up width first when the list is narrow: to the first size, then the Report button becomes
    its icon only, then to the second. */
const ITEMS_TIGHT = 180, ITEMS_MIN = 130;
/** Action column with the icon-only Report button. */
const ACT_COMPACT = 100;

/** Width an ID needs to show in full: its text, plus the padding of its chip and of the cell. */
const codeWidth = (codes: (string | undefined)[]) => Math.ceil(Math.max(0, ...codes.map(c => c?.length ?? 0)) * 7.4) + 40;

/** Each column's width in a list `total` px wide. Below the smallest sizes the table scrolls sideways.
    `need`: what the IDs of the page need; their columns are never narrower. */
function fitColumns(cols: Col[], total: number, need: Partial<Record<Col, number>>): { width: Record<Col, number>; compact: boolean } {
  const width = {} as Record<Col, number>;
  const sizeOf = (c: keyof typeof FIXED_W) => FIXED_W[c].map(w => Math.max(w, need[c] ?? 0));
  const sum = () => cols.reduce((n, c) => n + width[c], 0);
  for (const c of cols) width[c] = c in FIXED_W ? sizeOf(c as keyof typeof FIXED_W)[0] : FLEX_W[c as keyof typeof FLEX_W];
  if (cols.includes('svc')) width.items = ITEMS_WITH_SVC;
  let spare = total - sum();
  if (spare < 0) {
    const compact = spare + width.items - ITEMS_TIGHT < 0;
    if (compact) { spare += width.act - ACT_COMPACT; width.act = ACT_COMPACT; }
    const items = width.items + Math.min(0, spare);
    width.items = items < ITEMS_MIN ? ITEMS_TIGHT : items;   // it scrolls anyway, so the names stay readable
    return { width, compact };
  }
  // First every fixed column grows to its full size, then the others share the rest.
  const fixed = cols.filter((c): c is keyof typeof FIXED_W => c in FIXED_W), flex = cols.filter(c => c in FLEX_W);
  const room = fixed.reduce((n, c) => n + sizeOf(c)[1] - sizeOf(c)[0], 0);
  const part = Math.min(1, spare / room);
  for (const c of fixed) { const [min, max] = sizeOf(c); width[c] = Math.floor(min + (max - min) * part); }
  const base = flex.reduce((n, c) => n + width[c], 0), scale = Math.max(1, (total - fixed.reduce((n, c) => n + width[c], 0)) / base);
  for (const c of flex) width[c] = Math.floor(width[c] * (part < 1 ? 1 : scale));
  return { width, compact: false };
}

export default function Rfq() {
  useBodyClass('sct-page-on');   // the Add Supplier wizard's styles are scoped to this class
  const toast = useToast();
  useIdlePreload(POPUPS);

  const [path, setPath] = useState<RfqPath>(() => pathOf('international'));
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rpp, setRpp] = useState(10);
  const [data, setData] = useState<ListPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  /** Goes up after a save: the kept pages are stale, so the open one is read again. */
  const [version, setVersion] = useState(0);

  const [dlg, setDlg] = useState<Dialog | null>(null);
  const closeDlg = useCallback(() => setDlg(null), []);
  /** What is picked in the Create chooser; kept while the form is open, for its Back button. */
  const [choice, setChoice] = useState<GateChoice>({ category: null, sub: null, deal: null });
  const openCreate = useCallback(() => { setChoice({ category: null, sub: null, deal: null }); setDlg({ kind: 'gate' }); }, []);

  /* The header menu's Create RFQ opens this page with ?create=1. */
  const [params, setParams] = useSearchParams();
  const wantsCreate = params.has('create');
  useEffect(() => {
    if (!wantsCreate) return;
    openCreate();
    setParams({}, { replace: true });
  }, [wantsCreate, openCreate, setParams]);

  /* The form's products and team, read once the list is in. */
  const lookups = useLookups(!!data);

  /* ── List ── */
  const query = useMemo(() => ({ ...path, page, per_page: rpp, ...(search ? { q: search } : {}) }), [path, page, rpp, search]);
  const key = JSON.stringify(query);
  const cache = useRef(new Map<string, ListPage>());
  const reqRef = useRef(0);
  useEffect(() => {
    // A newer request wins: the late answer of an older one is dropped.
    const token = ++reqRef.current;
    const hit = cache.current.get(key);
    if (hit) setData(hit);
    setLoading(!hit);
    setFailed(false);
    rfqApi.list(query).then(d => {
      if (token !== reqRef.current) return;
      cache.current.delete(key); cache.current.set(key, d);
      if (cache.current.size > CACHE_MAX) cache.current.delete(cache.current.keys().next().value!);
      setData(d);
      // The server clamps a page past the end; follow it.
      if (d.page !== query.page) setPage(d.page);
    }, e => {
      if (token !== reqRef.current) return;
      setFailed(true);
      toast.error('Could not load RFQs', apiErrorMessage(e, 'Please try again.'));
    }).finally(() => { if (token === reqRef.current) setLoading(false); });
    return () => { reqRef.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version, toast]);
  const refresh = useCallback(() => { cache.current.clear(); setVersion(v => v + 1); }, []);

  /** Another tab has other columns, so its rows never show under the old ones. */
  const go = useCallback((p: RfqPath) => { setPath(p); setPage(1); setData(null); }, []);
  const closeReport = useCallback((changed: boolean) => { setDlg(null); if (changed) refresh(); }, [refresh]);

  const onSaved = (r: { code: string; count: number; path: RfqPath; isEdit: boolean }) => {
    setDlg(null);
    const n = count(r.count, wordsOf(r.path.type).one);
    if (r.isEdit) toast.success(`${r.code} updated`, n);
    else {
      toast.success(`${r.code} submitted`, `Submitted for ${n}`);
      setSearch('');   // the new RFQ is on top of its own tab
      go(r.path);
    }
    refresh();
  };

  const linked = isLinked(path.category), isMaterial = path.type === 'material';
  const words = wordsOf(path.type);
  const cols = useMemo<Col[]>(() => [
    'sr', 'code', ...(path.sub === 'shipment' ? ['ship' as const] : []), ...(linked ? ['opp' as const] : []), 'by', 'to',
    ...(isMaterial ? [] : ['svc' as const]), 'items', 'suppliers', 'tat', 'progress', 'act',
  ], [path.sub, linked, isMaterial]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [listWidth, setListWidth] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const fit = () => setListWidth(el.clientWidth);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { width, compact } = useMemo(() => {
    const list = data?.rows ?? [];
    return fitColumns(cols, listWidth, { code: codeWidth(list.map(r => r.code)), ship: codeWidth(list.map(r => r.shipment?.code)), opp: codeWidth(list.map(r => r.opportunity?.code)) });
  }, [cols, listWidth, data]);
  const start = ((data?.page ?? 1) - 1) * rpp;
  const columns = useMemo<MasterColumn<RfqRow>[]>(() => {
    const report = (row: RfqRow) => setDlg({ kind: 'report', row });
    const doc = (d: DocRef | null) => (d ? <MkCode code={d.code} date={dmy(d.date)} /> : <MkDash />);
    const spec: Record<Col, Omit<MasterColumn<RfqRow>, 'key' | 'width'>> = {
      sr: { label: 'Sr\u00a0No', render: (_r, i) => <MkSr n={start + i + 1} /> },
      code: { label: 'RFQ ID', render: r => <MkCode code={r.code} date={dmy(r.createdDate)} dateTitle="Created on" /> },
      ship: { label: 'Shipment ID', render: r => doc(r.shipment) },
      opp: { label: 'Opportunity ID', render: r => doc(r.opportunity) },
      by: { label: 'Created By', align: 'left', render: r => <PersonCell name={r.createdBy} role="RFQ Creator" /> },
      to: { label: 'Assigned To', align: 'left', render: r => <PersonCell name={r.assignedTo} role="RFQ Executive" none="Unassigned" /> },
      svc: { label: 'Service Type', render: r => { const name = r.itemCategory || TYPES[r.type].name; return <MkPill tone="cyan" icon={MasterIcon.briefcase(11)} title={name}><span>{name}</span></MkPill>; } },
      items: { label: `Total ${words.One}s`, align: 'left', render: r => (r.totalItems
        ? <MkEntity title={r.firstItem || '—'} fit
            extra={r.totalItems > 1 && <MkBadge tone="teal" title={`View all ${words.one}s`} onClick={() => report(r)}>+{r.totalItems - 1}</MkBadge>} />
        : <MkDash />) },
      suppliers: { label: 'Mapped Suppliers', render: r => <MkCount value={r.mappedSuppliers} label="View mapped suppliers in the report" onClick={() => report(r)} /> },
      tat: { label: 'RFQ TAT', render: r => <TatCell due={r.dueDate} state={tatOf(r)} /> },
      progress: { label: 'RFQ Progress', render: r => <ProgressCell total={r.totalItems} done={r.completedItems} word="done" /> },
      act: { label: 'Action', render: r => (
        <MkActions>
          <MkAction icon={MasterIcon.edit(15)} label={r.canEdit ? 'Edit RFQ' : NO_EDIT} disabled={!r.canEdit} onClick={() => setDlg({ kind: 'edit', row: r })} />
          <MkAction showLabel={!compact} icon={MasterIcon.barChart(15)} label="RFQ Tracker Report" onClick={() => report(r)} />
        </MkActions>
      ) },
    };
    return cols.map(c => ({
      key: c, width: width[c], grow: c === 'items', ...spec[c],
    }));
  }, [cols, start, words, width, compact]);

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const subs = SUBS[path.category];
  const typeTabs = typesOf(path.category, path.sub).map(t => ({ key: t as RfqType | 'ffd', label: TYPES[t].tab, icon: TYPES[t].icon(14) }));

  return (
    <MasterPage className="mk-mt-page mk-stm mk-stm-list mk-tight">
      <MasterHeader icon={MasterIcon.searchCheck(17)} title="Request for Quotations (RFQ's)"
        subtitle="Create RFQs, send them to suppliers and compare the quotations received."
        actions={<MasterHeaderButton onClick={openCreate}>{MasterIcon.plus(14, 2.6)}Create RFQ</MasterHeaderButton>} />

      <MasterPanel>
        <MasterToolbar tabs={
          <MasterTabs<Category> ariaLabel="RFQ category" value={path.category} onChange={c => go(pathOf(c))}
            tabs={CATEGORIES.map(c => ({ key: c.key, label: c.tab, sub: `(${c.sub})`, icon: c.icon(14) }))} />
        } />
        {subs.length > 0 && (
          <MasterSubTabs<Sub> list ariaLabel={linked ? 'Linked to' : 'Inventory type'} value={path.sub!} onChange={s => go(pathOf(path.category, s))}
            tabs={subs.map(s => ({ key: s.key, label: s.tab, note: s.note.toUpperCase(), icon: s.icon(12) }))} />
        )}
        <MasterToolbar tabs={
          <MasterTabs<RfqType | 'ffd'> ariaLabel="RFQ type" value={path.type} onChange={t => { if (t !== 'ffd') go({ ...path, type: t }); }}
            tabs={linked ? [typeTabs[0], { key: 'ffd', label: 'FFD / Transporter RFQs', note: 'Coming Soon', icon: MasterIcon.truck(14), disabled: true }, ...typeTabs.slice(1)] : typeTabs} />
        }>
          <MasterSearch name="rfq-search" value={search} onSearch={v => { setSearch(v); setPage(1); }} placeholder="Search RFQ ID, product, supplier…" />
        </MasterToolbar>

        <MasterScrollArea scrollRef={scrollRef}>
          {failed && !data ? (
            <MasterListEmpty icon={MasterIcon.searchCheck(null)} title="RFQs could not be loaded">
              Check your connection and <MasterListEmptyAction onClick={refresh}>try again</MasterListEmptyAction>.
            </MasterListEmpty>
          ) : !data ? (
            <ShimmerTable rows={Math.max(10, rpp)} cols={columns.length} />
          ) : (
            <MasterTable columns={columns} rows={rows} rowKey={r => r.id} onRowClick={row => setDlg({ kind: 'report', row })} refetching={loading}
              empty={loading ? '' : (
                <MasterListEmpty icon={MasterIcon.searchCheck(null)} title={search ? `No RFQs match “${search}”` : 'No RFQs here yet'}>
                  {search ? `Try a different RFQ ID, ${words.one}, supplier or person.`
                    : 'Create an RFQ to ask suppliers for their prices.'}
                </MasterListEmpty>
              )} />
          )}
        </MasterScrollArea>

        {!(failed && !data) && (
          <TableFooter unit={total === 1 ? 'RFQ' : 'RFQs'} total={total} page={page} pageSize={rpp}
            onPage={setPage} onPageSize={n => { setRpp(n); setPage(1); }} pageSizeOptions={[10, 25, 50]} loading={!data} />
        )}
      </MasterPanel>

      <Suspense fallback={null}>
        {dlg?.kind === 'gate' && <CreateRfqGate choice={choice} onChoice={setChoice} onClose={closeDlg} onType={p => setDlg({ kind: 'create', path: p })} />}
        {dlg?.kind === 'create' && (
          <RfqForm path={dlg.path} deal={choice.deal} lookups={lookups} onBack={() => setDlg({ kind: 'gate' })} onClose={closeDlg} onSaved={onSaved} />
        )}
        {dlg?.kind === 'edit' && <RfqForm path={dlg.row} row={dlg.row} deal={null} lookups={lookups} onClose={closeDlg} onSaved={onSaved} />}
        {dlg?.kind === 'report' && <RfqReport row={dlg.row} onClose={closeReport} />}
      </Suspense>
    </MasterPage>
  );
}
