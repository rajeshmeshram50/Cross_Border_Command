import { useEffect, useState } from 'react';
import api from '../../../../api';
import { toInfo } from '../sourcing-tracker/data';
import { kindName, type ItemInfo, type RfqType } from './data';

/** An RFQ type's place in the Service Master and its supplier list. */
export type ServiceBucket = { service_type: 'other_operational' | 'self_consumable' | 'soft_digital'; classification?: string };
export const bucketOf = (type: Exclude<RfqType, 'material'>): ServiceBucket =>
  (type === 'trackable' || type === 'consumable' ? { service_type: 'self_consumable', classification: type } : { service_type: type });

/** `status`: a product's Product Master status; services are only loaded when active. */
export type PickItem = ItemInfo & { suppliers: number; status?: string };
type ApiService = {
  id: number; code: string; name: string; classification_label?: string | null; category: string | null; segment: string | null; hsn_code: string | null; gst_percentage: number | null;
  uom: string | null; primary_image: string | null; suppliers_count: number;
};

const load = async (type: Exclude<RfqType, 'material'>) => {
  const out: PickItem[] = [];
  for (let page = 1, last = 1; page <= last; page++) {
    const { data } = await api.get<{ data: ApiService[]; last_page: number }>('/p2p/services', { params: { ...bucketOf(type), status: 'active', sort: 'name', per_page: 200, page } });
    out.push(...data.data.map(s => ({
      ...toInfo({ code: s.code, name: s.name, generic: s.category ?? '', segment: s.segment ?? s.category ?? '', hsn: s.hsn_code ?? '', gst: s.gst_percentage, uom: s.uom ?? '', image: s.primary_image }),
      itemId: s.id, kind: kindName(s.classification_label), suppliers: s.suppliers_count,
    })));
    last = data.last_page || 1;
  }
  return out;
};

const FRESH_MS = 60_000;
const kept = new Map<RfqType, { at: number; items: Promise<PickItem[]> }>();

/** The Service Master's active services of a type (null while loading, or for material); read again after a minute. */
export function useServiceItems(type: RfqType) {
  const [items, setItems] = useState<PickItem[] | null>(null);
  useEffect(() => {
    if (type === 'material') return;
    let live = true;
    let hit = kept.get(type);
    if (!hit || Date.now() - hit.at > FRESH_MS) {
      hit = { at: Date.now(), items: load(type) };
      kept.set(type, hit);
      hit.items.catch(() => kept.delete(type));   // a failed load is tried again next time
    }
    hit.items.then(l => { if (live) setItems(l); }, () => { if (live) setItems([]); });
    return () => { live = false; };
  }, [type]);
  return items;
}
