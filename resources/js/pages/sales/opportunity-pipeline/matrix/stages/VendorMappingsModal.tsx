import { useCallback, useRef, useState } from 'react';
import api from '../../../../../api';
import {
  MasterIcon, MasterMapCard, MasterPopup, MasterPopupButton, MasterPopupNote, MkClip, MkDash, MkLine, MkPill, MkSr, MkTwoLine,
  type MasterColumn,
} from '../../../../../components/master-kit';
import { useToast } from '../../../../../contexts/ToastContext';
import { formatProductCode } from '../../../../../utils/formatProductCode';
import { fetchVendorOptions } from '../../../../p2p/p2p-master-management/product-management/productApi';
import '../../salesOpportunities.css';

type VendorMap = {
  id: number;
  vendor_id: number | null;
  vendor_code: string | null;
  vendor_name: string | null;
  contact_person: string | null;
  origin: string | null;
  currency_code: string | null;
  exchange_rate: number | string | null;
  inr_amount: number | string | null;
  purchase_price: number | string | null;
  gst_percentage: number | string | null;
  gst_amount: number | string | null;
  total_amount: number | string | null;
};
type VendorPlace = { id: number | string; state?: string | null; country?: string | null; city?: string | null };
type SupplierRow = VendorMap & { place?: VendorPlace };

type VendorMapTarget = { product_id: number; product_code: string | null; product_name: string | null };

const isIntl = (v: VendorMap) => v.origin === 'international';
const amount = (n: number | string | null) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr = (n: number | string | null) => (n == null || n === '' ? '—' : `₹\u00a0${amount(n)}`);
const money = (v: VendorMap, n: number | string | null) => (n == null || n === '' ? '—' : isIntl(v) ? `${v.currency_code ?? ''} ${amount(n)}`.trim() : inr(n));
const supplierCode = (raw: string | null) => {
  const m = String(raw ?? '').match(/(\d+)\s*$/);
  return m ? `S-${m[1].padStart(3, '0')}` : raw ?? '';
};
const matches = (v: SupplierRow, q: string) => [
  v.vendor_name, v.vendor_code, supplierCode(v.vendor_code), v.place?.state, v.place?.country, v.place?.city, v.contact_person, isIntl(v) ? 'international' : 'domestic',
  money(v, v.purchase_price), v.purchase_price, money(v, v.total_amount), v.total_amount,
  ...(isIntl(v)
    ? ['no gst', Number(v.exchange_rate) > 0 && `@ ₹${Number(v.exchange_rate)} / ${v.currency_code}`, v.inr_amount != null && inr(v.inr_amount), v.inr_amount]
    : [v.gst_percentage != null && `${Number(v.gst_percentage)}%`, inr(v.gst_amount), v.gst_amount]),
].some(x => String(x || '').replace(/\u00a0/g, ' ').toLowerCase().includes(q));
const clip = (text: string | null | undefined, max: number) => (text ? <MkClip text={text} max={max} /> : '—');

const columns = (start: number): MasterColumn<SupplierRow>[] => [
  { key: 'sr', label: 'Sr. No', width: 66, render: (_, i) => <MkSr n={start + i + 1} /> },
  { key: 'supplier', label: 'Supplier', width: 200, align: 'left', render: v => <MkTwoLine title={clip(v.vendor_name, 26)}>{v.vendor_code && <MkLine teal>{supplierCode(v.vendor_code)}</MkLine>}</MkTwoLine> },
  {
    key: 'origin', label: 'Supplier Origin', width: 124, render: v => (isIntl(v)
      ? <MkPill tone="aqua" icon={MasterIcon.globe(null)}>International</MkPill>
      : <MkPill tone="green" icon={MasterIcon.flag(null)}>Domestic</MkPill>),
  },
  {
    key: 'place', label: 'State / Country', width: 124, align: 'left',
    render: ({ place, ...v }) => <MkTwoLine title={clip(isIntl(v) ? place?.country : place?.state, 16)} sub={isIntl(v) && place?.city ? clip(place.city, 16) : undefined} />,
  },
  { key: 'contact', label: 'Contact Person', width: 130, align: 'left', render: v => <MkTwoLine title={clip(v.contact_person, 18)} /> },
  { key: 'price', label: 'Price', width: 104, align: 'left', render: v => <MkTwoLine title={money(v, v.purchase_price)} sub={isIntl(v) && Number(v.exchange_rate) > 0 ? `@ ₹${Number(v.exchange_rate)} / ${v.currency_code}` : undefined} /> },
  { key: 'gst', label: 'GST (%)', width: 78, render: v => (isIntl(v) ? <MkPill tone="grey">No GST</MkPill> : v.gst_percentage == null ? <MkDash /> : <MkPill tone="amber">{Number(v.gst_percentage)}%</MkPill>) },
  { key: 'gstValue', label: 'GST Value', width: 92, align: 'left', render: v => (isIntl(v) ? <MkDash /> : <MkTwoLine title={inr(v.gst_amount)} />) },
  {
    key: 'total', label: 'Total Cost', width: 110, align: 'left', render: v => (
      <MkTwoLine title={<span className="so-vmap-price">{money(v, v.total_amount)}</span>} sub={isIntl(v) && v.inr_amount != null ? `≈ ${inr(v.inr_amount)}` : undefined} />
    ),
  },
];

export default function VendorMappingsModal({ target, maps, onClose }: { target: VendorMapTarget; maps: SupplierRow[]; onClose: () => void }) {
  const code = formatProductCode(target.product_code) || '—';
  return (
    <MasterPopup formHeader width={1100} icon={MasterIcon.userPlus(22, 2)} title={`Mapped Product Suppliers · ${code}`}
      sub={`${target.product_name ?? code} — suppliers with price & GST.`} onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Mapped suppliers of <b>{code}</b></MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.2)}Done</MasterPopupButton>}>
      <MasterMapCard icon={MasterIcon.userPlus(14)} cardTitle="Mapped Product Suppliers" cardSub="Suppliers who can supply this product, with price & GST"
        rows={maps} rowKey={v => v.id} columns={columns} match={matches} searchPlaceholder="Search supplier, code, state or contact…"
        unit={maps.length === 1 ? 'supplier' : 'suppliers'} emptyTitle="No suppliers mapped yet" />
    </MasterPopup>
  );
}

export function useVendorMappings() {
  const toast = useToast();
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const [target, setTarget] = useState<VendorMapTarget | null>(null);
  const [maps, setMaps] = useState<SupplierRow[]>([]);

  const seq = useRef(0);

  const openFor = useCallback(async (row: VendorMapTarget) => {
    const mine = ++seq.current;
    setLoadingId(row.product_id);
    try {
      const { data } = await api.get<{ data?: VendorMap[] }>(`/products/${row.product_id}/vendor-maps`);
      const list = data.data ?? [];
      if (!list.length) return;
      setMaps(list);
      setTarget(row);
      const ids = [...new Set(list.flatMap(v => v.vendor_id ?? []))].join(',');
      if (ids) {
        fetchVendorOptions<VendorPlace>({ ids }).then(places => {
          if (mine !== seq.current) return;
          const byId = new Map(places.map(p => [Number(p.id), p]));
          setMaps(list.map(v => ({ ...v, place: byId.get(Number(v.vendor_id)) })));
        }).catch(() => {});
      }
    } catch {
      toast.error('Load failed', 'Could not fetch the mapped suppliers');
    } finally {
      setLoadingId(null);
    }
  }, [toast]);

  const close = useCallback(() => { seq.current += 1; setTarget(null); setMaps([]); }, []);

  return { loadingId, target, maps, openFor, close };
}
