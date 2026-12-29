import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../../api';
import { toInfo, type ApiProduct, type MasterProduct, type Member } from './data';

export type Lookups = {
  /** null while loading. */
  products: MasterProduct[] | null;
  members: Member[] | null;
  /** Reads both again unless they are under a minute old; what is loaded stays on screen meanwhile. */
  reload: () => void;
};

const FRESH_MS = 60_000;

/** The Product Master and team lists of the Assign popup. `warm`: load them now, ahead of the popup. */
export function useLookups(warm: boolean): Lookups {
  const [products, setProducts] = useState<MasterProduct[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const seq = useRef(0);
  const readAt = useRef(0);
  const reload = useCallback(() => {
    if (Date.now() - readAt.current < FRESH_MS) return;
    readAt.current = Date.now();
    const mine = ++seq.current;
    const live = () => mine === seq.current;
    api.get<{ data: ApiProduct[] }>('/p2p/products')
      .then(r => { if (live()) setProducts(r.data.data.map(p => ({ ...toInfo(p), id: p.id, suppliers: p.supplierCount ?? 0 }))); }, () => { readAt.current = 0; if (live()) setProducts(p => p ?? []); });
    api.get<{ data: Member[] }>('/p2p/team-members')
      .then(r => { if (live()) setMembers(r.data.data); }, () => { readAt.current = 0; if (live()) setMembers(m => m ?? []); });
  }, []);
  useEffect(() => { if (warm) reload(); }, [warm, reload]);
  return useMemo(() => ({ products, members, reload }), [products, members, reload]);
}
