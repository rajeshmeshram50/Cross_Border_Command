/**
 * RFQ Tracker Report: the RFQ's items with their target price, status and mapped suppliers. Suppliers are mapped here;
 * an item is Completed once it has one, and goes back to In Progress when its last one is removed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MasterIcon, MasterListEmptyAction, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupNote, MasterPopupTableBox,
  MasterSearch, MasterTable, MasterTabs, MkAction, MkActions, MkCount, MkItem, MkPill, MkSr, MkTwoLine, TableFooter, type MasterColumn,
} from '../../../../components/master-kit';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import { saveBlob } from '../../../../utils/downloadFile';
import { csvBlob } from '../../p2p-master-management/import-kit/useImportFlow';
import { money } from '../sourcing-tracker/currency';
import { todayIso } from '../sourcing-tracker/data';
import { dmy } from '../sourcing-tracker/format';
import type { MapEdit } from '../sourcing-tracker/MapSupplierModal';
import MappedSuppliers, { type SupplierIo } from '../sourcing-tracker/MappedSuppliers';
import { AttachmentCell, SegmentCell } from '../sourcing-tracker/StmBits';
import { NO_EDIT, categoryOf, count, csvCell, itemProps, subOf, wordsOf, type RfqDetail, type RfqItem, type RfqRow } from './data';
import MapRfqSupplier from './MapRfqSupplier';
import RfqSupplierMapping from './RfqSupplierMapping';
import { rfqApi } from './rfqApi';

const PER_PAGE = 5;
type Tab = 'all' | 'done' | 'open';
const isDone = (i: RfqItem) => i.supplierCount > 0;
const statusOf = (i: RfqItem) => (isDone(i) ? 'Completed' : 'In Progress');

type Props = {
  row: RfqRow;
  /** `changed`: a supplier was mapped, edited or removed, so the list behind is stale. */
  onClose: (changed: boolean) => void;
};

export default function RfqReport({ row, onClose }: Props) {
  const toast = useToast();
  const words = wordsOf(row.type);
  const [rfq, setRfq] = useState<RfqDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<number | null>(null);
  const [mapping, setMapping] = useState<{ id: number; edit?: MapEdit } | null>(null);
  const [showAll, setShowAll] = useState(false);
  /** Goes up after a mapping is saved, so the open Mapped Suppliers popup reads its list again. */
  const [version, setVersion] = useState(0);

  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current;
    setFailed(false);
    rfqApi.get(row.id).then(d => { if (mine === seq.current) setRfq(d); }, () => { if (mine === seq.current) setFailed(true); });
  }, [row.id]);
  useEffect(() => {
    load();
    return () => { seq.current = -1; };
  }, [load]);
  const dirty = useRef(false);
  const changed = useCallback(() => { dirty.current = true; load(); }, [load]);
  const close = useCallback(() => onClose(dirty.current), [onClose]);

  const items = useMemo(() => rfq?.items ?? [], [rfq]);
  const done = items.filter(isDone).length;
  /* An item keeps its own number under a filter. */
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.map((item, i) => ({ item, n: i + 1 })).filter(({ item }) => (tab === 'all' || isDone(item) === (tab === 'done'))
      && (!needle || [item.code, item.name, item.segment, item.hsn, statusOf(item)].some(v => v.toLowerCase().includes(needle))));
  }, [items, tab, q]);
  const pageSafe = Math.min(page, Math.max(1, Math.ceil(shown.length / PER_PAGE)));
  const from = (pageSafe - 1) * PER_PAGE;

  const columns = useMemo<MasterColumn<(typeof shown)[number]>[]>(() => [
    { key: 'sr', label: 'Sr. No', width: 63, render: r => <MkSr n={r.n} /> },
    { key: 'item', label: words.One, width: 250, grow: true, align: 'left', render: ({ item }) => <MkItem {...itemProps(item, row.type)} /> },
    { key: 'segment', label: 'Segment', width: 142, render: ({ item }) => <SegmentCell p={item} /> },
    { key: 'qty', label: 'Quantity', width: 92, render: ({ item }) => <MkTwoLine center title={item.quantity.toLocaleString('en-IN')} sub={item.uom || 'Unit'} /> },
    { key: 'price', label: 'Target Price', width: 126, render: ({ item }) => (item.targetPrice
      ? <MkTwoLine center title={money(item.currency, item.targetPrice)} sub={`per ${item.uom || 'unit'}`} /> : <MkPill tone="grey" dot>Not set</MkPill>) },
    { key: 'file', label: 'Attachment', width: 150, render: ({ item }) => <AttachmentCell c={item.clarity} name={item.name} brief /> },
    { key: 'status', label: 'Sourcing Status', width: 122, render: ({ item }) => <MkPill tone={isDone(item) ? 'green' : 'amber'} dot>{statusOf(item)}</MkPill> },
    { key: 'count', label: 'Supplier Count', width: 92, render: ({ item }) => <MkCount value={item.supplierCount} label="View mapped suppliers" onClick={() => setViewing(item.id)} /> },
    { key: 'act', label: 'Action', width: 158, render: ({ item }) => (
      <MkActions><MkAction icon={MasterIcon.mapPin(14)} label={row.canEdit ? 'Map Supplier' : NO_EDIT} showLabel={row.canEdit} disabled={!row.canEdit} onClick={() => setMapping({ id: item.id })} /></MkActions>
    ) },
  ], [row.type, row.canEdit, words]);

  const viewed = items.find(i => i.id === viewing);
  const mapped = items.find(i => i.id === mapping?.id);
  const viewedId = viewed?.id;
  const io = useMemo<SupplierIo | undefined>(() => (viewedId == null ? undefined : {
    list: () => rfqApi.suppliers(row.id, viewedId), remove: id => rfqApi.removeSupplier(row.id, viewedId, id),
  }), [row.id, viewedId]);
  const openMap = useCallback((edit?: MapEdit) => { if (viewedId != null) setMapping({ id: viewedId, edit }); }, [viewedId]);

  const exportCsv = () => {
    saveBlob(csvBlob([
      ['Sr. No', `${words.One} Code`, `${words.One} Name`, 'Segment', 'Quantity', 'UOM', 'Target Price', 'Currency', 'Sourcing Status', 'Supplier Count'],
      ...items.map((i, n) => [n + 1, i.code, i.name, i.segment, i.quantity, i.uom, i.targetPrice ?? '', i.currency, statusOf(i), i.supplierCount].map(csvCell)),
    ]), `${row.code}_Tracker_Report.csv`);
    toast.success(`${row.code} report exported`);
  };

  const refs: [label: string, value: string, chip?: string][] = [
    ['RFQ ID', row.code, dmy(row.createdDate)],
    row.shipment ? ['Shipment ID', row.shipment.code, row.opportunity?.code]
      : row.opportunity ? ['Opportunity ID', row.opportunity.code]
        : ['Category', categoryOf(row.category).title, subOf(row)?.tab.replace(/( Service)? Inventory$/, '') ?? 'Operational'],
    ['Assigned To', row.assignedTo || 'Unassigned', `TAT ${dmy(row.dueDate)}`],
  ];

  return (
    <>
      <MasterPopup formHeader width={1320} className="mk-mt-pop mk-stm mk-tight" icon={MasterIcon.barChart(null)} onClose={close} title={`RFQ Tracker Report · ${row.code}`}
        sub={`${words.One}-wise sourcing progress of ${row.code} · generated ${dmy(todayIso())}`}
        headerActions={<div className="mk-stm-refs">{refs.map(([label, value, chip]) => (
          <div key={label} className="mk-stm-ref"><small>{label}</small><span>{value}{chip && <em>{chip}</em>}</span></div>
        ))}</div>}
        footerStart={<MasterPopupNote icon={MasterIcon.about()}>Report of <b>{row.code}</b>{row.canEdit && ' · click Map Supplier to add supplier quotations'}</MasterPopupNote>}
        footer={<>
          <MasterPopupButton soft disabled={!rfq} onClick={exportCsv}>{MasterIcon.download(14)}Export Report</MasterPopupButton>
          <MasterPopupButton primary disabled={!rfq} title={`View all ${words.one}s and their mapped suppliers`} onClick={() => setShowAll(true)}>{MasterIcon.users(14)}{row.code} RFQ to Supplier Mapping</MasterPopupButton>
          <MasterPopupButton primary onClick={close}>{MasterIcon.check(14, 2.6)}Done</MasterPopupButton>
        </>}>
        <div className="mk-mt-form">
          <div className="mk-stm-tabrow">
            <MasterTabs<Tab> ariaLabel="Sourcing status" value={tab} onChange={t => { setTab(t); setPage(1); }} tabs={[
              { key: 'all', label: `All ${words.One}s`, icon: MasterIcon.grid(14), count: rfq ? items.length : null },
              { key: 'done', label: 'Completed', icon: MasterIcon.check(14), count: rfq ? done : null },
              { key: 'open', label: 'In Progress', icon: MasterIcon.clock(14), count: rfq ? items.length - done : null },
            ]} />
            <MasterSearch name="rfq-report-search" value={q} onSearch={v => { setQ(v); setPage(1); }} placeholder={`Search ${words.one} code, name, segment, ${words.tax} or status…`} />
          </div>
          <MasterPopupCard icon={words.icon(null)} title={`${words.One} Details`} count={rfq ? items.length : undefined}
            sub={`${words.One}s in ${row.code} · quantity, target price, sourcing status & supplier mapping`}
            actions={rfq && <>
              <MkPill tone="green" dot>Completed {done}</MkPill>{items.length > done && <MkPill tone="amber" dot>In Progress {items.length - done}</MkPill>}
            </>}>
            {!rfq && !failed ? <MasterPopupTableBox><ShimmerTable rows={Math.min(PER_PAGE, row.totalItems || 3)} cols={columns.length} /></MasterPopupTableBox>
              : !rfq ? (
                <MasterPopupEmpty icon={words.icon(null)} title={`${words.One}s could not be loaded`}>
                  Check your connection and <MasterListEmptyAction onClick={load}>try again</MasterListEmptyAction>.
                </MasterPopupEmpty>
              ) : !shown.length ? <MasterPopupEmpty icon={words.icon(null)} title={`No ${words.one}s match this filter`} />
                : <>
                  <MasterPopupTableBox><MasterTable columns={columns} rows={shown.slice(from, from + PER_PAGE)} rowKey={r => r.item.id} empty="" /></MasterPopupTableBox>
                  <TableFooter plain unit={count(shown.length, words.one).replace(/^\d+ /, '')} total={shown.length} page={pageSafe} pageSize={PER_PAGE} onPage={setPage} />
                </>}
          </MasterPopupCard>
        </div>
      </MasterPopup>

      {viewed && (
        <MappedSuppliers targetCode={row.code} product={viewed} noun={words.one} io={io} rowEdit canMap={row.canEdit} version={version} onClose={() => setViewing(null)} onMap={openMap} onChanged={changed} />
      )}
      {mapping && mapped && (
        <MapRfqSupplier rfqId={row.id} type={row.type} item={mapped} edit={mapping.edit} onClose={() => setMapping(null)}
          onMapped={name => {
            toast.success(mapping.edit ? 'Supplier updated' : 'Supplier mapped', `${name} · ${mapped.name}`);
            setMapping(null);
            setVersion(v => v + 1);
            changed();
          }} />
      )}
      {showAll && rfq && <RfqSupplierMapping rfq={rfq} onClose={() => setShowAll(false)} />}
    </>
  );
}
