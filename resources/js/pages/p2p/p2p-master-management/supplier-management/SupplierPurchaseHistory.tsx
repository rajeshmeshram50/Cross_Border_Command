import { useEffect, useState } from 'react';
import { poApi } from '../../purchase-management/order/api/po-api';
import { ORDER_COLUMNS, OrderRowBody, toOrderRow, type OrderRow } from '../../purchase-management/order/po-list/Order';
import '../../purchase-management/order/po-list/order.css';
import '../../p2p-detail.css';
import WorklistPager from '../../../../components/ui/WorklistPager';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import { MapCardBar } from './AddVendorModal';

/* Supplier View - Purchase History tab (Figma svdPOShell / svdPOListHtml): the Purchase Order list's own
   table and row, read-only (its summary mode, as the Payment Request screen uses it), for this supplier.
   Search and paging are server-side (GET /p2p/orders?vendor_id=). */

const PAGE_SIZE = 10;
/* Summary mode leaves out these cells, so their headers go too. */
const SUMMARY_DROP = ['Action', 'Advance Receipt Refund Adjustment', 'Payment Recovery Status', 'PO Status'];
const COLUMNS = ORDER_COLUMNS.filter(c => !SUMMARY_DROP.includes(c.label));
const TABLE_WIDTH = COLUMNS.reduce((sum, c) => sum + c.width, 0);
const SEARCH_DELAY_MS = 350;

const PO_ICO = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" />
  </svg>
);
const noop = () => {};

export default function SupplierPurchaseHistory(props: { vendorId: number; supplierName: string; onTotal?: (n: number) => void }) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<OrderRow[] | null>(null);
  const [total, setTotal] = useState(0);
  /* Every PO of the supplier (no search) - the header count; it also keeps the search box usable. */
  const [allTotal, setAllTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  // The server searches once typing pauses; a new search starts from page 1.
  useEffect(() => {
    const t = window.setTimeout(() => { setQuery(search.trim()); setPage(1); }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [search]);

  const { vendorId, onTotal } = props;
  useEffect(() => {
    let live = true;
    setLoading(true);
    poApi.list({ vendor_id: vendorId, ...(query ? { search: query } : {}), page, per_page: PAGE_SIZE })
      .then(({ rows: list, meta }) => {
        if (!live) return;
        const n = meta?.total ?? list.length;
        setRows(list.map(toOrderRow));
        setTotal(n);
        if (!query) { setAllTotal(n); onTotal?.(n); }
      })
      .catch(() => {
        if (!live) return;
        setRows([]);
        setTotal(0);
        toast.error('Load failed', 'Could not load the purchase orders for this supplier.');
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId, query, page]);

  return (
    <div className="apm-sup-card spv-po">
      <MapCardBar
        icon={PO_ICO}
        title="Purchase Orders"
        count={allTotal}
        sub={`Purchase orders sent to ${props.supplierName}`}
        search={search}
        onSearch={setSearch}
        placeholder="Search PO, shipment, case or status…"
        action={null}
      />
      {rows === null ? (
        <ShimmerTable rows={5} cols={10} />
      ) : rows.length === 0 ? (
        <div className="apm-sup-empty">
          <span className="apm-sup-empty__ico">{PO_ICO}</span>
          <b>{query ? 'No matching purchase orders' : 'No purchase orders yet'}</b>
          <small>{query ? `Nothing matches "${query}". Try a PO number, shipment, case or status.` : `No purchase order has been raised against ${props.supplierName} so far.`}</small>
        </div>
      ) : (
        <>
          <div className={`ord-table-scroll spv-po-scroll${loading ? ' is-loading' : ''}`}>
            <table className="ord-table" style={{ width: TABLE_WIDTH }}>
              <colgroup>{COLUMNS.map(c => <col key={c.label} style={{ width: c.width }} />)}</colgroup>
              <thead>
                <tr>{COLUMNS.map(c => <th key={c.label} className={c.groupEnd ? 'ord-table__group-end' : undefined}>{c.label}</th>)}</tr>
              </thead>
              {rows.map((r, i) => (
                <OrderRowBody key={r.po} row={r} sr={(page - 1) * PAGE_SIZE + i + 1} inspected={r.inspectionDone} onInspect={noop} onManage={noop} summary />
              ))}
            </table>
          </div>
          <WorklistPager className="spv-po-pag" total={total} page={page} pageSize={PAGE_SIZE} onPage={setPage} loading={loading} hideNavWhenSinglePage />
        </>
      )}
    </div>
  );
}
