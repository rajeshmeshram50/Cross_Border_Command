/** RFQ to Supplier Mapping: every item of the RFQ with all its suppliers and their prices in ₹. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  MasterIcon, MasterListEmptyAction, MasterPopup, MasterPopupButton, MasterPopupEmpty, MasterPopupFacts, MasterPopupNote, MasterPopupSearch, MasterPopupTableBox, MasterTable,
  MkDash, MkEntity, MkId, MkItem, MkLine, MkPill, MkSr, MkTag, MkTotal, type MasterColumn,
} from '../../../../components/master-kit';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import { saveBlob } from '../../../../utils/downloadFile';
import { csvBlob } from '../../p2p-master-management/import-kit/useImportFlow';
import { apiErrorMessage } from '../sourcing-tracker/apiError';
import { money } from '../sourcing-tracker/currency';
import { todayIso } from '../sourcing-tracker/data';
import { dmy, initials } from '../sourcing-tracker/format';
import { curOf, isIntl } from '../sourcing-tracker/MappedSuppliers';
import { SegmentCell } from '../sourcing-tracker/StmBits';
import { count, csvCell, itemProps, wordsOf, type RfqDetail, type RfqItem } from './data';
import { rfqApi, type ItemSupplier } from './rfqApi';

/** One supplier of an item, or the item alone when it has none. The item's own cells are merged over its `span` rows. */
type Row = { item: RfqItem; n: number; span: number; s?: ItemSupplier; cls: string };
const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
/** A supplier's price, GST and total in ₹; an overseas supplier has no GST. */
const inInr = (s: ItemSupplier) => (isIntl(s) ? { price: s.inrAmount ?? 0, pct: 0, gst: 0, total: s.inrAmount ?? 0 } : { price: s.price ?? 0, pct: s.gstPercentage ?? 0, gst: s.gstAmount ?? 0, total: s.total ?? 0 });

export default function RfqSupplierMapping({ rfq, onClose }: { rfq: RfqDetail; onClose: () => void }) {
  const toast = useToast();
  const words = wordsOf(rfq.type);
  const [suppliers, setSuppliers] = useState<ItemSupplier[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  /** Goes up on "try again". */
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    rfqApi.allSuppliers(rfq.id).then(s => { if (live) setSuppliers(s); }, e => {
      if (!live) return;
      setFailed(true);
      toast.error('Suppliers not loaded', apiErrorMessage(e, 'Please try again.'));
    });
    return () => { live = false; };
  }, [rfq.id, toast, attempt]);

  const groups = useMemo(() => {
    const byItem = new Map<number, ItemSupplier[]>();
    suppliers?.forEach(s => byItem.set(s.itemId, [...(byItem.get(s.itemId) ?? []), s]));
    return rfq.items.map((item, i) => ({ item, n: i + 1, list: byItem.get(item.id) ?? [] }));
  }, [rfq.items, suppliers]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? groups.filter(({ item, list }) =>
    [item.code, item.name, item.hsn, item.segment, ...list.flatMap(s => [s.name, s.code])].some(v => v?.toLowerCase().includes(needle))) : groups;
  const mappings = shown.reduce((n, g) => n + g.list.length, 0);

  const all = rfq.items.length, done = rfq.items.filter(i => i.supplierCount).length;
  const pct = all ? Math.round(done / all * 100) : 0;
  const complete = all > 0 && done === all;

  const rows = useMemo<Row[]>(() => shown.flatMap<Row>(({ item, n, list }, g) => (list.length ? list : [undefined]).map((s, i, all) => (
    { item, n, s, span: i ? 0 : all.length, cls: `${g % 2 ? 'is-alt ' : ''}${i === all.length - 1 ? 'is-grp-end' : ''}` }))), [shown]);
  const columns = useMemo<MasterColumn<Row>[]>(() => {
    const price = (render: (v: ReturnType<typeof inInr>, s: ItemSupplier) => ReactNode) => ({ s }: Row) => (s?.price != null ? render(inInr(s), s) : <MkDash />);
    return [
      { key: 'sr', label: 'Sr. No', width: 56, merge: true, render: r => <MkSr n={r.n} /> },
      { key: 'item', label: words.One, width: 236, grow: true, align: 'left', merge: true, render: r => <MkItem {...itemProps(r.item, rfq.type)} /> },
      { key: 'segment', label: 'Segment', width: 140, merge: true, render: r => <SegmentCell p={r.item} /> },
      { key: 'qty', label: 'Quantity', width: 84, merge: true, render: r => <MkId>{r.item.quantity.toLocaleString('en-IN')}</MkId> },
      { key: 'target', label: 'Target Price', width: 104, merge: true, render: ({ item }) => (item.targetPrice ? <MkId>{money(item.currency, item.targetPrice)}</MkId> : <MkDash />) },
      { key: 'supplier', label: 'Supplier', width: 270, align: 'left', render: ({ s }) => (s
        ? <MkEntity icon={initials(s.name ?? '')} title={s.name || '—'} fit><MkLine>{[s.code, isIntl(s) ? s.country : s.state].filter(Boolean).join(' · ')}</MkLine></MkEntity>
        : <MkPill tone="grey" dot>No suppliers mapped yet</MkPill>) },
      { key: 'price', label: 'Purchase Price', width: 104, render: price((v, s) => <span title={isIntl(s) ? money(curOf(s), s.price!) : undefined}><MkId>{rupees(v.price)}</MkId></span>) },
      { key: 'gst', label: 'GST (%)', width: 70, render: price(v => <MkTag>{v.pct}%</MkTag>) },
      { key: 'gstAmount', label: 'GST Amount', width: 92, render: price(v => <MkId>{rupees(v.gst)}</MkId>) },
      { key: 'total', label: 'Total Purchase Amount', width: 172, render: price(v => <MkTotal>{rupees(v.total)}</MkTotal>) },
    ];
  }, [words, rfq.type]);

  const exportCsv = () => {
    saveBlob(csvBlob([
      ['Sr. No', `${words.One} Code`, `${words.One} Name`, 'Segment', 'Quantity', 'UOM', 'Target Price', 'Currency', 'Supplier Code', 'Supplier', 'Purchase Price (INR)', 'GST (%)', 'GST Amount (INR)', 'Total Purchase Amount (INR)'],
      ...groups.flatMap(({ item: i, n, list }) => {
        const own = [n, i.code, i.name, i.segment, i.quantity, i.uom, i.targetPrice ?? '', i.currency];
        return (list.length ? list.map(s => {
          const v = inInr(s);
          return [...own, s.code ?? '', s.name ?? '', v.price, v.pct, v.gst, v.total];
        }) : [[...own, '', 'No suppliers mapped', '', '', '', '']]).map(r => r.map(csvCell));
      }),
    ]), `${rfq.code}_Supplier_Mapping.csv`);
    toast.success(`${rfq.code} supplier mapping exported`);
  };

  return (
    <MasterPopup size="full" className="mk-stm mk-tight" icon={MasterIcon.users(null)} onClose={onClose} title={`${rfq.code} RFQ to Supplier Mapping`}
      titleTag={<MkPill tone={complete ? 'green' : 'amber'} dot>{complete ? 'Completed' : 'In Progress'}</MkPill>} sub={`Business Reference · Generated ${dmy(todayIso())}`}
      headerActions={<MasterPopupSearch value={q} onChange={setQ} placeholder={`Search by ${words.one} code, name, ${words.tax} or supplier…`} />}
      headerBelow={<MasterPopupFacts progress={pct} items={[
        { icon: MasterIcon.letterT(null), label: 'RFQ ID', value: rfq.code, tone: 'cyan' },
        { icon: MasterIcon.truck(null), label: 'Shipment ID', value: rfq.shipment?.code },
        { icon: MasterIcon.circleDot(null), label: 'Opportunity ID', value: rfq.opportunity?.code },
        { icon: MasterIcon.calendar(null), label: 'Created Date', value: dmy(rfq.createdDate) },
        { icon: MasterIcon.clock(null), label: 'RFQ TAT', value: dmy(rfq.dueDate), tone: 'amber' },
        { icon: MasterIcon.user(null), label: 'Assigned To', value: rfq.assignedTo || 'Unassigned', tone: 'green' },
      ]} stats={[
        { label: `Total ${words.One}s`, value: all }, { label: 'Completed', value: done, tone: 'green' }, { label: 'Pending', value: all - done, tone: 'amber' },
      ]} />}
      footerStart={suppliers && <MasterPopupNote plain>Showing <b>{mappings}</b> supplier mapping{mappings === 1 ? '' : 's'} across <b>{shown.length}</b> {count(shown.length, words.one).replace(/^\d+ /, '')} for <b>{rfq.code}</b></MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>{MasterIcon.arrowLeft(13, 2.4)}Close</MasterPopupButton>
        <MasterPopupButton primary disabled={!suppliers} onClick={exportCsv}>{MasterIcon.download(14)}Export Report</MasterPopupButton>
      </>}>
      {failed ? <MasterPopupEmpty icon={MasterIcon.users(null)} title="Suppliers could not be loaded">
        Check your connection and <MasterListEmptyAction onClick={() => setAttempt(n => n + 1)}>try again</MasterListEmptyAction>.
      </MasterPopupEmpty>
        : !suppliers ? <MasterPopupTableBox><ShimmerTable rows={5} cols={columns.length} /></MasterPopupTableBox>
          : !rows.length ? <MasterPopupEmpty icon={MasterIcon.users(null)} title={`No matches for “${q}”`} />
            : <MasterPopupTableBox><MasterTable columns={columns} rows={rows} rowKey={r => `${r.item.id}-${r.s?.id ?? 0}`} mergeRows={r => r.span} rowClassName={r => r.cls} empty="" /></MasterPopupTableBox>}
    </MasterPopup>
  );
}
