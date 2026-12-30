import { useCallback, useEffect, useState } from 'react';
import api from '../../../api';
import { formatDmy } from '../../../utils/formatDmy';
import { type MasterOpt, partyScopeBadge, type LeadRow } from './qpiMasters';

export type OppOption = {
  value: string;
  label: string;
  row: LeadRow;
  badge?: MasterOpt['badge'];
  who: string;
  source: string;
  place: string;
};

export type OppQuery = {
  customerId?: number | null;
  excludeWithPi?: boolean;
  docType?: 'International' | 'Domestic';
};

const PER_PAGE = 50;

const clean = (v: unknown) => String(v ?? '').trim();

function mapLead(r: any): OppOption | null {
  const code = r.opp_code ?? r.opp_id ?? (r.id ? `OPP-${String(r.id).padStart(4, '0')}` : '');
  const who = clean(r.customer?.company_name || r.customer_company_name || r.sender_company || r.sender_name || r.company);
  const label = code && who ? `${code} – ${who}` : (code || who || '');
  if (!label) return null;
  const dateSrc = r.query_time ?? r.created_at;
  const addr = r.customer?.primary_address;
  const city = clean(addr?.city ?? r.sender_city);
  const state = clean(addr?.state ?? r.sender_state);
  const country = clean(addr?.country ?? r.sender_country_name ?? r.sender_country_iso);
  const row: LeadRow = {
    leadId:         Number(r.id ?? 0),
    opp_code:       code,
    sender_company: who,
    sender_country: r.sender_country_iso ?? r.sender_country ?? '',
    date:           dateSrc ? formatDmy(dateSrc) : '',
    customerDbId:   r.customer_id != null ? Number(r.customer_id) : (r.customer?.id != null ? Number(r.customer.id) : null),
    consigneeDbId:  r.consignee_id != null ? Number(r.consignee_id) : (r.consignee?.id != null ? Number(r.consignee.id) : null),
    currency:       r.currency ?? r.quote_currency ?? null,
  };
  return {
    value: label,
    label,
    row,
    badge: partyScopeBadge(addr?.country),
    who,
    source: [clean(r.query_type), clean(r.platform)].filter(Boolean).join(' · '),
    place: [city.toLowerCase() !== state.toLowerCase() ? city : '', state, country].filter(Boolean).join(', '),
  };
}

export function useOpportunityPages(active: boolean, search: string, { customerId, excludeWithPi, docType }: OppQuery) {
  const [items, setItems] = useState<OppOption[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const fetchPage = useCallback(async (pageNum: number, q: string, replace: boolean) => {
    setLoading(true);
    try {
      const res = await api.get<any>('/sales/leads', {
        params: {
          page: pageNum, per_page: PER_PAGE, with_counts: 0,
          search:      q.trim() || undefined,
          customer_id: customerId || undefined,
          lead_ack_complete: 1,
          exclude_with_pi: excludeWithPi ? 1 : undefined,
          doc_scope:   docType || undefined,
        },
      });
      const rows = Array.isArray(res.data?.data) ? res.data.data : [];
      const mapped = rows.map(mapLead).filter(Boolean) as OppOption[];
      setItems(prev => (replace ? mapped : [...prev, ...mapped]));
      const lastPage = res.data?.pagination?.last_page ?? null;
      setHasMore(lastPage != null ? pageNum < lastPage : mapped.length >= PER_PAGE);
      setTotal(res.data?.pagination?.total ?? null);
      setPage(pageNum);
    } catch {
      if (replace) setItems([]);
      setHasMore(false);
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, [customerId, excludeWithPi, docType]);

  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => { void fetchPage(1, search, true); }, search ? 300 : 0);
    return () => clearTimeout(t);
  }, [active, search, fetchPage]);

  const loadMore = () => {
    if (!loading && hasMore) void fetchPage(page + 1, search, false);
  };

  return { items, loading, loaded, hasMore, total, loadMore };
}
