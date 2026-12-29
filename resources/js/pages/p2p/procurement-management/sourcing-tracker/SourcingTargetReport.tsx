/**
 * Sourcing Target Report: a target's products with their price, attachment, status and mapped suppliers.
 * The creator and the assignee map suppliers here and mark each product Completed (needs one mapped supplier).
 * GET /p2p/sourcing-targets/{id}/report · PATCH …/products/{product}/status
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  MasterIcon, MasterListEmptyAction, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupNote,
  MasterPopupTableBox, MasterSearch, MasterTable, MasterTabs, MkAction, MkActions, MkCount, MkPill, MkSr, TableFooter,
  type MasterColumn,
} from '../../../../components/master-kit';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import { apiErrorMessage } from './apiError';
import { todayIso, toReport, type ApiProduct, type ReportProduct, type SourceType, type SourcingTarget } from './data';
import { dmy } from './format';
import MapSupplierModal, { type MapEdit } from './MapSupplierModal';
import MappedSuppliers from './MappedSuppliers';
import { AttachmentCell, PriceCell, ProductCell, SegmentCell } from './StmBits';
import { useAbort } from './useAbort';

const PER_PAGE = 5;
const NO_MAP = 'Only the creator or the assignee maps suppliers to this target';
const CARD: Record<SourceType, { title: string; icon: ReactNode; sub: string }> = {
  master: { title: 'Product Master', icon: MasterIcon.database(null), sub: 'Products picked from the Product Master' },
  manual: { title: 'Manual Product Entry', icon: MasterIcon.edit(null), sub: 'Products typed in manually' },
};
const statusOf = (p: ReportProduct) => (p.done ? 'Completed' : 'In Progress');

type Props = {
  row: SourcingTarget;
  /** The creator or the assignee; anyone else only reads. */
  canMap: boolean;
  onClose: () => void;
  /** A status or mapping was saved: the list behind refreshes. */
  onChanged: () => void;
  /** Convert a New Supplier (its directory id) into a Supplier Master one. */
  onConvert: (supplierId: number, name: string) => void;
};

export default function SourcingTargetReport({ row, canMap, onClose, onChanged, onConvert }: Props) {
  const toast = useToast();
  const url = `/p2p/sourcing-targets/${encodeURIComponent(row.code)}`;
  const [products, setProducts] = useState<ReportProduct[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<SourceType | null>(null);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<number | null>(null);
  const [mapping, setMapping] = useState<{ id: number; edit?: MapEdit } | null>(null);
  /** Goes up after a mapping is saved, so the open Mapped Suppliers popup reads its list again. */
  const [version, setVersion] = useState(0);

  const next = useAbort();
  const load = useCallback(() => {
    const signal = next();
    setFailed(false);
    api.get<{ data: { products?: ApiProduct[] } }>(`${url}/report`, { signal })
      .then(r => setProducts((r.data.data.products ?? []).map(toReport)))
      .catch(() => { if (!signal.aborted) setFailed(true); });
  }, [url, next]);
  useEffect(() => { load(); }, [load]);
  const changed = useCallback(() => { load(); onChanged(); }, [load, onChanged]);

  /** Products whose status is being saved; several can be at once. */
  const [saving, setSaving] = useState<ReadonlySet<number>>(new Set());
  const toggle = useCallback(async (p: ReportProduct) => {
    if (!p.done && !p.suppliers) {
      toast.warning('Map a supplier first', `Map at least one supplier to “${p.name}” before marking it Completed.`);
      return;
    }
    const done = !p.done;
    const put = (v: boolean) => setProducts(l => l && l.map(x => (x.id === p.id ? { ...x, done: v } : x)));
    const busy = (on: boolean) => setSaving(s => { const ids = new Set(s); if (on) ids.add(p.id); else ids.delete(p.id); return ids; });
    put(done);
    busy(true);
    try {
      await api.patch(`${url}/products/${p.id}/status`, { status: done ? 'Completed' : 'In Progress' });
      toast.success(done ? 'Marked as Completed' : 'Moved back to In Progress', p.name);
      onChanged();
    } catch (e) {
      put(!done);
      toast.error('Status not updated', apiErrorMessage(e, 'Please try again.'));
    } finally {
      busy(false);
    }
  }, [url, toast, onChanged]);

  const groups = useMemo(() => ({
    master: (products ?? []).filter(p => p.source === 'master'), manual: (products ?? []).filter(p => p.source === 'manual'),
  }), [products]);
  const tab: SourceType = picked ?? (groups.master.length || !groups.manual.length ? 'master' : 'manual');
  const all = groups[tab];
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? all.filter(p => [p.code, p.name, p.generic, p.segment, p.hsn, statusOf(p)].some(v => v.toLowerCase().includes(needle))) : all;
  }, [all, q]);
  const pageSafe = Math.min(page, Math.max(1, Math.ceil(shown.length / PER_PAGE)));
  const from = (pageSafe - 1) * PER_PAGE;
  const done = all.filter(p => p.done).length;

  const columns = useMemo<MasterColumn<ReportProduct>[]>(() => [
    { key: 'sr', label: 'Sr. No', width: 63, render: (_p, i) => <MkSr n={from + i + 1} /> },
    { key: 'product', label: 'Product', width: tab === 'master' ? 330 : 360, grow: true, align: 'left', render: p => <ProductCell p={p} /> },
    ...(tab === 'master' ? [{ key: 'segment', label: 'Segment', width: 138, render: (p: ReportProduct) => <SegmentCell p={p} /> }] : []),
    { key: 'price', label: 'Target Price', width: 126, render: p => <PriceCell p={p} /> },
    { key: 'clarity', label: 'Product Clarity', width: 101, render: p => <AttachmentCell c={p.clarity} name={p.name} brief /> },
    { key: 'status', label: 'Sourcing Status', width: 126, render: p => {
      const pill = <MkPill tone={p.done ? 'green' : 'cyan'} dot>{statusOf(p)}</MkPill>;
      return canMap
        ? <button type="button" className="mk-stm-pillbtn" title="Click to update sourcing status" aria-label={`${p.name}: ${statusOf(p)}. Mark as ${p.done ? 'In Progress' : 'Completed'}`} disabled={saving.has(p.id)} onClick={() => void toggle(p)}>{pill}</button>
        : pill;
    } },
    { key: 'count', label: 'Supplier Count', width: 113, render: p => <MkCount value={p.suppliers} label="View mapped suppliers" onClick={() => setViewing(p.id)} /> },
    { key: 'act', label: 'Action', width: 239, render: p => (
      <MkActions>
        <MkAction icon={MasterIcon.mapPin(14)} label={canMap ? 'Map Supplier Directory' : NO_MAP} showLabel={canMap} disabled={!canMap} onClick={() => setMapping({ id: p.id })} />
      </MkActions>
    ) },
  ], [tab, from, canMap, saving, toggle]);

  const viewed = products?.find(p => p.id === viewing);
  const mapped = products?.find(p => p.id === mapping?.id);
  const refs: [label: string, value: string, chip?: string][] = [
    ['Sourcing Target ID', row.code, dmy(row.startDate)], ['Created By', row.createdBy || '—'], ['Assigned To', row.assignedTo || 'Unassigned', `Due ${dmy(row.dueDate)}`],
  ];

  return (
    <>
      <MasterPopup formHeader width={1320} className="mk-mt-pop mk-stm" icon={MasterIcon.barChart(null)} onClose={onClose} title={`Sourcing Target Report · ${row.code}`}
        sub={`Product-wise sourcing progress of ${row.code} · generated ${dmy(todayIso())}`}
        headerActions={<div className="mk-stm-refs">{refs.map(([label, value, chip]) => (
          <div key={label} className="mk-stm-ref"><small>{label}</small><span>{value}{chip && <em>{chip}</em>}</span></div>
        ))}</div>}
        footerStart={<MasterPopupNote icon={MasterIcon.info()}>
          Report of <b>{row.code}</b>{canMap && ' · click a status badge to update sourcing progress'}
        </MasterPopupNote>}
        footer={<MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.6)}Done</MasterPopupButton>}>
        <div className="mk-mt-form">
          <div className="mk-stm-tabrow">
            <MasterTabs<SourceType> ariaLabel="Product source" value={tab} onChange={t => { setPicked(t); setPage(1); }} tabs={[
              { key: 'master', label: CARD.master.title, icon: MasterIcon.database(14), count: products ? groups.master.length : null },
              { key: 'manual', label: CARD.manual.title, icon: MasterIcon.edit(14), count: products ? groups.manual.length : null },
            ]} />
            <MasterSearch name="sourcing-report-search" value={q} onSearch={v => { setQ(v); setPage(1); }} placeholder="Search product code, name, segment, HSN or status…" />
          </div>
          <MasterPopupCard icon={CARD[tab].icon} title={CARD[tab].title} count={products ? all.length : undefined}
            sub={`${CARD[tab].sub} · sourcing status, target price & supplier directory of ${row.code}`}
            actions={products && <>
              <MkPill tone="green" dot>Completed {done}</MkPill>{all.length > done && <MkPill tone="cyan" dot>In Progress {all.length - done}</MkPill>}
            </>}>
            {!products && !failed ? <MasterPopupTableBox><ShimmerTable rows={Math.min(PER_PAGE, row.totalProducts || 3)} cols={columns.length} /></MasterPopupTableBox>
              : !products ? (
                <MasterPopupEmpty icon={MasterIcon.box(null)} title="Products could not be loaded">
                  Check your connection and <MasterListEmptyAction onClick={load}>try again</MasterListEmptyAction>.
                </MasterPopupEmpty>
              ) : !shown.length ? (
                <MasterPopupEmpty icon={CARD[tab].icon} title={q ? `No products match “${q}”` : tab === 'master' ? 'No Product Master products' : 'No manually entered products'}>
                  {q ? 'Try a different code, name, segment, HSN or status.' : 'This sourcing target has none of these.'}
                </MasterPopupEmpty>
              ) : <>
                <MasterPopupTableBox><MasterTable columns={columns} rows={shown.slice(from, from + PER_PAGE)} rowKey={p => p.key} empty="" /></MasterPopupTableBox>
                <TableFooter plain unit={shown.length === 1 ? 'product' : 'products'} total={shown.length} page={pageSafe} pageSize={PER_PAGE} onPage={setPage} />
              </>}
          </MasterPopupCard>
        </div>
      </MasterPopup>

      {viewed && (
        <MappedSuppliers targetCode={row.code} product={viewed} canMap={canMap} version={version} onClose={() => setViewing(null)}
          onMap={edit => setMapping({ id: viewed.id, edit })} onChanged={changed} onConvert={onConvert} />
      )}
      {mapping && mapped && (
        <MapSupplierModal targetCode={row.code} product={mapped} edit={mapping.edit} onClose={() => setMapping(null)}
          onMapped={name => {
            toast.success(mapping.edit ? 'Supplier updated' : 'Supplier mapped', `${name} · ${mapped.name}`);
            setMapping(null);
            setVersion(v => v + 1);
            changed();
          }} />
      )}
    </>
  );
}
