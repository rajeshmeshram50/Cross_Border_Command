import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import api from '../../../../../api';
import { useToast } from '../../../../../contexts/ToastContext';
import { formatProductCode } from '../../../../../utils/formatProductCode';
import { toInfo, type Member } from '../../../../p2p/procurement-management/sourcing-tracker/data';
import type { Lookups } from '../../../../p2p/procurement-management/sourcing-tracker/useLookups';
import type { Deal, Line, RfqPath } from '../../../../p2p/procurement-management/rfq/data';
import type { RfqSource } from '../../../../p2p/procurement-management/rfq/RfqForm';
import { imageOf, uomOf, type LeadProductBase, type ProductInfo } from '../ProductDirectoryModal';
import { rfqCode } from './ProcurementDetailsModal';

const RfqForm = lazy(() => import('../../../../p2p/procurement-management/rfq/RfqForm'));

export type SourcingRow = LeadProductBase & {
  id: number;
  product_id: number;
  sourcing_status: 'required' | 'not_required' | null;
  procurement_done: boolean;
  procurement_id: number | null;
  vendor_count: number;
};

type Person = { id: number; name: string; code: string; role?: string | null; department?: string | null };

const MB = 1024 * 1024;
const MAX_FILE = 5 * MB;
const MAX_TOTAL = 6 * MB;
const FILE_TYPES = ['jpg', 'jpeg', 'png', 'webp', 'pdf'];
const PATH: RfqPath = { category: 'international', sub: 'opportunity', type: 'material' };

const fileError = (file: File) => (!FILE_TYPES.includes(file.name.split('.').pop()?.toLowerCase() ?? '') ? 'Attach only JPG, PNG, WEBP or PDF files.'
  : file.size > MAX_FILE ? 'Each attachment must be 5 MB or smaller.' : '');

const tooLarge = () => ({ response: { data: { message: `All attachments together must be under ${MAX_TOTAL / MB} MB.` } } });

export default function CreateProcurementModal({ leadId, oppId, customer, rows, pool, info, onClose, onCreated }: {
  leadId: number;
  oppId: string;
  customer: string;
  rows: SourcingRow[];
  pool: SourcingRow[];
  info: Map<number, ProductInfo>;
  onClose: () => void;
  onCreated: () => void;
}) {
  const toast = useToast();
  const [members, setMembers] = useState<Member[] | null>(null);

  useEffect(() => {
    let live = true;
    api.get<{ data?: Person[] }>('/sales/leads/salespeople')
      .then(({ data }) => { if (live) setMembers((data.data ?? []).map(p => ({ id: String(p.id), name: p.name, code: p.code, role: p.role, department: p.department }))); })
      .catch(() => { if (live) { setMembers([]); toast.error('Load failed', 'Could not load assignable users'); } });
    return () => { live = false; };
  }, [toast]);

  const products = useMemo(() => pool.map(r => {
    const p = info.get(r.product_id);
    const gst = p?.gst_percentage?.percentage;
    return {
      ...toInfo({
        code: formatProductCode(r.product_code ?? p?.product_code), name: r.product_name || p?.name || '', generic: p?.generic_name ?? '', segment: p?.segment?.name ?? r.product_category ?? '',
        hsn: p?.hsn?.hsn_code ?? '', gst: gst == null ? null : Number(gst), uom: uomOf(p), image: imageOf(p),
      }),
      id: r.id, suppliers: r.vendor_count, status: r.product_status ?? '',
    };
  }), [pool, info]);

  const lookups = useMemo<Lookups>(() => ({ products, members, failed: { products: false, members: false }, reload: () => {} }), [products, members]);
  const deal = useMemo<Deal>(() => ({ id: leadId, code: oppId, opportunityCode: oppId, customer, currency: 'INR', date: '', country: '', piNumber: '' }), [leadId, oppId, customer]);

  const [source] = useState<RfqSource>(() => {
    const productOf = new Map(pool.map(r => [r.id, r.product_id]));
    return {
      currencies: ['INR'],
      itemsTitle: 'Sourcing Required products',
      fileError,
      lines: rows.flatMap((r): Line[] => {
        const p = products.find(x => x.id === r.id);
        return p ? [{ ...p, id: undefined, key: `i-${r.id}`, itemId: r.id, qty: Number(r.quantity) > 0 ? String(Number(r.quantity)) : '', price: '', currency: 'INR' }] : [];
      }),
      api: {
        nextCode: () => api.get<{ data?: { next_code?: string } }>('/procurements/next-number').then(r => r.data.data?.next_code ?? ''),
        save: async ({ dueDate, assigneeId, lines }) => {
          if (lines.reduce((sum, l) => sum + (l.clarity?.file?.size ?? 0), 0) > MAX_TOTAL) throw tooLarge();
          const body = new FormData();
          body.append('lead_id', String(leadId));
          body.append('procurement_date', dueDate);
          body.append('assign_id', assigneeId);
          body.append('status', 'inprogress');
          lines.forEach((l, i) => {
            body.append(`products[${i}][lead_product_id]`, String(l.itemId));
            body.append(`products[${i}][product_id]`, String(productOf.get(l.itemId)));
            body.append(`products[${i}][qty]`, l.qty);
            if (Number(l.price) > 0) body.append(`products[${i}][target_price]`, l.price);
            if (l.clarity?.file) body.append(`products[${i}][attachment][0]`, l.clarity.file);
          });
          const { data } = await api.post<{ data: { id: number } }>('/procurements', body, { headers: { 'Content-Type': 'multipart/form-data' } })
            .catch(e => { throw e?.response?.status === 413 ? tooLarge() : e; });
          return { id: data.data.id, code: rfqCode(data.data.id) };
        },
      },
    };
  });

  return (
    <Suspense fallback={null}>
      <RfqForm path={PATH} deal={deal} lookups={lookups} source={source} onClose={onClose}
        onSaved={r => {
          toast.success(`${r.code} created`, `${r.count} product${r.count === 1 ? '' : 's'} added`);
          onCreated();
          onClose();
        }} />
    </Suspense>
  );
}
