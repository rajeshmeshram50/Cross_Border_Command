import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../../api';
import { toInfo, type ApiProduct, type MasterProduct, type Member } from './data';
import { useAbort } from './useAbort';

export type Lookups = {
  /** null while loading. */
  products: MasterProduct[] | null;
  members: Member[] | null;
  /** The last read failed; the list is then empty, or what was loaded before. `reload` tries again. */
  failed: { products: boolean; members: boolean };
  /** Reads both again unless they are under a minute old; what is loaded stays on screen meanwhile. */
  reload: () => void;
};

/** Every Supplier Master supplier. The server sends them in pages (at most 200 a page). */
export async function loadSuppliers<T>(signal?: AbortSignal): Promise<T[]> {
  const read = (page: number) => api.get<{ data: T[]; pagination: { last_page: number } }>('/p2p/suppliers', { signal, params: { per_page: 200, page } }).then(r => r.data);
  const first = await read(1);
  const rest = await Promise.all(Array.from({ length: first.pagination.last_page - 1 }, (_, i) => read(i + 2)));
  return [first, ...rest].flatMap(p => p.data);
}

const FRESH_MS = 60_000;

/** The Product Master and team lists of the Assign popup. `warm`: load them now, ahead of the popup. */
export function useLookups(warm: boolean): Lookups {
  const [products, setProducts] = useState<MasterProduct[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [failed, setFailed] = useState({ products: false, members: false });
  const next = useAbort();
  const readAt = useRef(0);
  const reload = useCallback(() => {
    if (Date.now() - readAt.current < FRESH_MS) return;
    readAt.current = Date.now();
    const signal = next();
    const fail = (which: keyof Lookups['failed']) => {
      if (signal.aborted) return;
      readAt.current = 0;
      setFailed(f => ({ ...f, [which]: true }));
    };
    setFailed({ products: false, members: false });
    // Empty after a failed read: loading again.
    setProducts(p => (p?.length ? p : null));
    setMembers(m => (m?.length ? m : null));
    api.get<{ data: ApiProduct[] }>('/p2p/products', { signal })
      .then(r => setProducts(r.data.data.map(p => ({ ...toInfo(p), id: p.id, suppliers: p.supplierCount ?? 0, status: p.status ?? '' }))))
      .catch(() => { fail('products'); if (!signal.aborted) setProducts(p => p ?? []); });
    api.get<{ data: Member[] }>('/p2p/team-members', { signal })
      .then(r => setMembers(r.data.data))
      .catch(() => { fail('members'); if (!signal.aborted) setMembers(m => m ?? []); });
  }, [next]);
  useEffect(() => { if (warm) reload(); }, [warm, reload]);
  return useMemo(() => ({ products, members, failed, reload }), [products, members, failed, reload]);
}
