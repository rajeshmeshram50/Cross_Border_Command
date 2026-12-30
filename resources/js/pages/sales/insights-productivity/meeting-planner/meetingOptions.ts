/**
 * The dropdown lists from GET /sales/meetings/options (platforms, meeting types, cancel and postpone
 * reasons). Loaded once per page visit and shared by the planner and the lead's Add Meeting dialog;
 * a failed load is dropped so the next popup tries again.
 */
import { useEffect, useRef, useState } from 'react';
import api from '../../../../api';
import { meetingsApi, type MeetingOptions } from '../salesTodoApi';
import { isoOf } from './meetingModel';

let optionsReq: Promise<MeetingOptions> | null = null;
let optionsCache: MeetingOptions | null = null;

export const loadMeetingOptions = () => {
  optionsReq ??= meetingsApi.options()
    .then(o => (optionsCache = o))
    .catch(e => { optionsReq = null; throw e; });
  return optionsReq;
};

/** { options, loading, failed } for the platform / meeting type / reason dropdowns. */
export function useMeetingOptions() {
  const [options, setOptions] = useState<MeetingOptions | null>(optionsCache);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (optionsCache) return;
    let live = true;
    loadMeetingOptions().then(o => { if (live) setOptions(o); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  return { options, loading: !options && !failed, failed };
}

/** Empty-list text for a dropdown whose options did not load. */
export const OPTIONS_FAILED = 'Could not load the options. Close and open the popup to try again.';

export type MeetingOpp = { id: string; date?: string; customer: string; person?: string; email?: string; phone?: string };

type ApiLead = {
  opp_code: string; query_type: string | null; query_time: string | null; created_at: string;
  sender_name: string | null; sender_email: string | null; sender_mobile: string | null;
  customer?: {
    company_name: string | null; primary_email?: string | null;
    primary_address?: { cp_name?: string | null; cp_email?: string | null; cp_contact?: string | null } | null;
  } | null;
};

const OPP_PAGE = 50;

const toOpp = (r: ApiLead): MeetingOpp => {
  const c = !r.query_type || r.query_type === 'Manual' ? r.customer : null;
  const at = c?.primary_address;
  const customer = c?.company_name || r.sender_name || '';
  return {
    id: r.opp_code,
    date: isoOf(new Date(r.query_time ?? r.created_at)),
    customer,
    person: at?.cp_name || r.sender_name || customer,
    email: (c?.primary_email || at?.cp_email || r.sender_email || '').toLowerCase(),
    phone: (at?.cp_contact || r.sender_mobile || '').replace(/[^\d\s+-]/g, '').trim().slice(0, 20),
  };
};

export function useMeetingOpportunities(active: boolean, search: string) {
  const [items, setItems] = useState<MeetingOpp[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const req = useRef(0);

  const load = async (next: number) => {
    const mine = ++req.current;
    setLoading(true);
    try {
      const { data } = await api.get('/sales/leads', { params: { status: 'all', page: next, per_page: OPP_PAGE, with_counts: 0, search: search.trim() || undefined } });
      if (req.current !== mine) return;
      const rows = ((data?.data ?? []) as ApiLead[]).map(toOpp);
      setItems(p => (next === 1 ? rows : [...p, ...rows]));
      setTotal(data?.pagination?.total ?? null);
      setPage(next);
      setFailed(false);
    } catch {
      if (req.current !== mine) return;
      if (next === 1) setItems([]);
      setFailed(true);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!active) return;
    setLoading(true);
    const t = setTimeout(() => { void load(1); }, search ? 300 : 0);
    return () => { clearTimeout(t); req.current++; };
  }, [active, search]);

  return { items, total, loading, failed, more: () => { if (!loading) void load(page + 1); } };
}
