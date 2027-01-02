import { saveXlsx } from '../../utils/xlsxBoldHeader';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';

/* Settlement modal (159 KB) and Batch Payment ride along with the page bundle
   when imported normally, even though neither is on screen at load. Both
   already render null while closed, so they are also only MOUNTED while open
   below — a lazy component that is always rendered fetches its chunk
   immediately and saves nothing. */
const ExpenseSettlementModal = lazyPage(() => import('../../components/ExpenseSettlementModal'));
const BatchPaymentModal = lazyPage(() => import('../../components/BatchPaymentModal'));
/* Spend Analytics chart. recharts is ~250 KB and the card it lives in is
   COLLAPSED by default, so the library was downloaded on every visit to draw
   something nobody had opened. Its own module = its own chunk, fetched the
   first time the card is expanded. */
const ExpenseSpendChart = lazyPage(() => import('./ExpenseSpendChart'));

/* Hover-prefetch. Splitting these off keeps them out of the page load, but it
   also means the FIRST click pays for the download. Warming on hover spends
   that time while the pointer is still travelling to the button, so the click
   itself stays instant. import() de-duplicates and caches the same promise,
   so hovering repeatedly costs nothing and a failed warm is simply retried by
   lazyPage() at render time. */
const warmSettlementModal = () => { void import('../../components/ExpenseSettlementModal'); };
const warmBatchModal      = () => { void import('../../components/BatchPaymentModal'); };
const warmSpendChart      = () => { void import('./ExpenseSpendChart'); };
const warmXlsx            = () => { void import('xlsx'); };
import { createPortal } from 'react-dom';
import { Col, Row } from 'reactstrap';
import api from '../../api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { expenseClaimColumns, expenseClaimsMinWidth, EXPENSE_CLAIM_BADGE_CSS, type ExpenseClaimRow } from '../../components/ExpenseClaimsTable';
import { advanceRequestColumns, advanceRequestsMinWidth, DeclineReasonModal, ADVANCE_BADGE_CSS, type AdvanceRequestRow } from '../../components/AdvanceRequestsTable';
import { MasterSelect, MasterFormStyles } from '../master/masterFormKit';
import DataTable from '../../components/ui/DataTable';
import { markExpenseChanged, expenseChangedAt, onExpenseChanged } from '../../utils/expenseBus';
import '../../../css/expense.css';
import { lazyPage } from '../../utils/lazyPage';


type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected';
type DateFilter = 'all' | 'today' | 'week' | 'month' | 'year';

/** Rows-per-page the viewport settled on, remembered per browser. */
const CLAIMS_PER_PAGE_KEY = 'hrexp.claims.perPage';

/* Floor for the auto-fit row count AND for what a remembered value may be.
   One source, because a stored size below the floor used to cost a second
   request: the page opened at the stored 8, then the fit reported 10. */
const CLAIMS_MIN_ROWS = 10;

/* Figures the SERVER computes across every matching claim: the five KPI
   tiles, the status-tab badges and the Spend-by-Category rollup. They used
   to be reduced in the browser over the full list — which is the one thing
   paging takes away. */
interface ClaimsSummary {
  counts: { all: number; pending: number; approved: number; rejected: number };
  total_amount: number;
  approved_amount: number;
  categories: { id: number | null; name: string; spent: number }[];
}
const EMPTY_SUMMARY: ClaimsSummary = {
  counts: { all: 0, pending: 0, approved: 0, rejected: 0 },
  total_amount: 0,
  approved_amount: 0,
  categories: [],
};

const DATE_FILTER_LABELS: Record<DateFilter, string> = {
  all:   'All Dates',
  today: 'Today',
  week:  'This Week',
  month: 'This Month',
  year:  'This Year',
};

/* The date picker as an explicit window, computed in the BROWSER's timezone.
 *
 * The server now does the date narrowing, but it must narrow to the same days
 * the user is looking at. Re-deriving "this week" server-side would put the two
 * ends on different days for anyone outside the server's timezone, so the
 * resolved boundaries travel with the request instead of the keyword.
 *
 * Deliberately the same arithmetic as withinDateFilter() below, which still
 * runs for the Advance Requests tab. */
export function dateFilterRange(filter: DateFilter): { from?: string; to?: string } {
  if (filter === 'all') return {};
  const ymd = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  if (filter === 'today') return { from: ymd(now), to: ymd(now) };
  if (filter === 'week') {
    const dayIdx = (now.getDay() + 6) % 7;            // Monday-first, as below
    const start = new Date(now); start.setDate(now.getDate() - dayIdx);
    const end = new Date(start); end.setDate(start.getDate() + 6);
    return { from: ymd(start), to: ymd(end) };
  }
  if (filter === 'month') {
    return {
      from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)),
      to:   ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
    };
  }
  return {                                            // year
    from: ymd(new Date(now.getFullYear(), 0, 1)),
    to:   ymd(new Date(now.getFullYear(), 11, 31)),
  };
}

function withinDateFilter(iso: string | null | undefined, filter: DateFilter): boolean {
  if (filter === 'all' || !iso) return filter === 'all';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return false;
  const now = new Date();
  if (filter === 'today') {
    return d.toDateString() === now.toDateString();
  }
  if (filter === 'week') {
    const dayIdx = (now.getDay() + 6) % 7;
    const start = new Date(now); start.setDate(now.getDate() - dayIdx); start.setHours(0,0,0,0);
    const end   = new Date(start); end.setDate(start.getDate() + 7);
    return d >= start && d < end;
  }
  if (filter === 'month') {
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }
  if (filter === 'year') {
    return d.getFullYear() === now.getFullYear();
  }
  return true;
}

/* The shared KPI card. `tint` and `fg` are gone with the hand-built tile:
   they painted a pale icon background behind a coloured glyph, which took a
   dark-mode override of its own; the shared icon is a solid accent. */
function KpiTile({
  label, value, iconClass, strip, titleText,
}: {
  label: string;
  value: React.ReactNode;
  iconClass: string;
  strip: string;
  /** Native hover tooltip — used to surface the exact rupee value behind a
   *  compact figure (e.g. "₹500.00Cr" → "₹5,00,00,32,001"). */
  titleText?: string;
}) {
  return (
    <div className="rec-kpi-card" title={titleText}>
      <span className="rec-kpi-strip" style={{ background: strip }} />
      <div className="rec-kpi-text">
        <span className="rec-kpi-label">{label}</span>
        <span className="rec-kpi-num">{value}</span>
      </div>
      <span className="rec-kpi-icon" style={{ background: strip }}>
        <i className={iconClass} />
      </span>
    </div>
  );
}
export default function HrExpenseManagement() {
  const { user } = useAuth();
  const toast = useToast();
  // Claim whose Record-Payment (settlement) modal is open.
  const [settleClaimId, setSettleClaimId] = useState<number | null>(null);
  // Claim whose "Review & Approve" modal is open.
  const [reviewClaimId, setReviewClaimId] = useState<number | null>(null);
  // Advance whose Record-Payment / Review modal is open (same flow as claims).
  const [settleAdvId, setSettleAdvId] = useState<number | null>(null);
  const [reviewAdvId, setReviewAdvId] = useState<number | null>(null);
  // Advance whose "Decline reason" popup is open (rejected rows' Remark).
  const [remarkAdv, setRemarkAdv] = useState<AdvanceRequestRow | null>(null);
  // Advance Used-For view — Company used shows first, then Self used.
  const [advUsedFor, setAdvUsedFor] = useState<'self' | 'company'>('company');

  const [rows, setRows] = useState<ExpenseClaimRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [advanceRows, setAdvanceRows] = useState<AdvanceRequestRow[]>([]);
  const [advanceLoading, setAdvanceLoading] = useState(false);
  const [module, setModule] = useState<'expense' | 'advance'>('expense');
  // Brief shimmer when switching tabs (module or used-for) — the data is already
  // in memory so the swap is instant and users couldn't tell the tab changed;
  // a 500ms skeleton makes the transition legible.
  const [switching, setSwitching] = useState(false);
  const switchTimer = useRef<number | null>(null);
  const flashSwitch = () => {
    setSwitching(true);
    if (switchTimer.current) window.clearTimeout(switchTimer.current);
    switchTimer.current = window.setTimeout(() => setSwitching(false), 500);
  };
  const [batchOpen, setBatchOpen] = useState(false);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const canHrApprove = useMemo(() => {
    if (!user) return false;
    if (user.user_type === 'super_admin') return true;
    const perm = user.permissions?.['hr.expense'];
    if (perm?.can_approve) return true;
    return user.user_type === 'client_admin';
  }, [user]);

  /* ── Claims list: paged on the SERVER ────────────────────────────────────
   * This used to fetch scope=all — every claim in the tenant — and do the
   * status tabs, the search, the date window and the KPI maths in the browser.
   * Measured at 700 claims: 205 ms and a 762 KB payload, growing with the
   * tenant and with no ceiling. One page of 25 is 17 ms and 27 KB, and stays
   * there however many claims exist.
   *
   * The endpoint answers { data, meta, summary } when asked for a page. The
   * summary carries the tile figures and the Spend-by-Category rollup, because
   * those describe EVERY matching claim, not the 25 on screen — counting the
   * page would report "Total Claims 25" on a tenant of 700.
   *
   * Mirrors the pattern HrExitManagement already uses for the same reason. */
  const [page, setPage]       = useState(0);
  const [total, setTotal]     = useState(0);
  const [perPage, setPerPage] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(CLAIMS_PER_PAGE_KEY));
      return Number.isFinite(saved) && saved >= CLAIMS_MIN_ROWS && saved <= 200 ? saved : CLAIMS_MIN_ROWS;
    } catch {
      return CLAIMS_MIN_ROWS;   // private mode / storage disabled
    }
  });
  useEffect(() => {
    try { localStorage.setItem(CLAIMS_PER_PAGE_KEY, String(perPage)); } catch { /* private mode */ }
  }, [perPage]);

  /* Server-side aggregates. Starts at zero and is replaced by the first
     response — the tiles show a real 0 for a heartbeat either way, exactly as
     they did while the list was loading before. */
  const [summary, setSummary] = useState<ClaimsSummary>(EMPTY_SUMMARY);

  /* Typing is not a request. Without this every letter fires a fetch and the
     answers arrive out of order — the response for "tra" landing after "trav". */
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  /* Anything that changes WHAT is being asked for goes back to page one.
     Staying on page 4 while narrowing to three results shows an empty table
     under a pager insisting there are four pages. */
  useEffect(() => { setPage(0); }, [debouncedSearch, filter, dateFilter]);

  /* Only the newest response is allowed to land — a slow page 1 must not
     overwrite the page 2 the user has already moved to. */
  const claimsReqRef = useRef(0);
  // Raised by the first claims response — gates the off-path fetches below.
  const [claimsLanded, setClaimsLanded] = useState(false);

  /* Per-filter page cache: flipping between All / Pending / Approved / Rejected
     (or back to a search) re-queried the server every time. Reuse a result for
     30s; any mutation clears it so an approval shows at once. */
  const CLAIMS_FRESH_MS = 30_000;
  const claimsCache = useRef<Map<string, { rows: any[]; total: number; summary: ClaimsSummary | null; at: number }>>(new Map());
  /* The status tiles + category spend depend only on the date window, so they
     are asked for once per date (and on a mutation) — a tab switch, search or
     page turn reuses the one on screen instead of recomputing it server-side. */
  const summaryDateRef = useRef<string | null>(null);

  const refresh = async (opts?: { force?: boolean }) => {
    const token = ++claimsReqRef.current;
    const { from, to } = dateFilterRange(dateFilter);
    const sig = `${page}|${perPage}|${filter}|${debouncedSearch}|${dateFilter}`;
    const needSummary = !!opts?.force || summaryDateRef.current !== dateFilter;
    if (opts?.force) {
      claimsCache.current.clear();
    } else {
      const hit = claimsCache.current.get(sig);
      if (hit && Date.now() - hit.at < CLAIMS_FRESH_MS) {
        setRows(hit.rows);
        setTotal(hit.total);
        if (hit.summary) setSummary(hit.summary);
        setClaimsLanded(true);
        setLoading(false);
        return;
      }
    }
    setLoading(true);
    /* Two requests in parallel: the rows (no total, no summary), and the stats
       (the total for the filters, plus the summary when it is due). The rows appear
       as soon as they land; the total and summary follow without holding them back. */
    const filters = {
      scope: 'all',
      ...(filter !== 'all' ? { status: filter } : {}),
      ...(debouncedSearch ? { q: debouncedSearch } : {}),
      ...(from ? { date_from: from } : {}),
      ...(to ? { date_to: to } : {}),
    };
    const listP = api.get('/expense-claims', {
      params: { ...filters, page: page + 1, per_page: perPage, with_total: 0, with_summary: 0 },
    });
    /* The summary on screen already counts every status for this date window, and a
       status tab's filter is exactly one of those counts. With no search and no new
       date, the tab's total comes from it, and no count is asked for. */
    const countFromSummary: number | undefined = !needSummary && !debouncedSearch && summaryDateRef.current === dateFilter
      ? ({ all: summary.counts.all, pending: summary.counts.pending, approved: summary.counts.approved, rejected: summary.counts.rejected } as Record<StatusFilter, number>)[filter]
      : undefined;
    const statsP = countFromSummary !== undefined
      ? Promise.resolve(null)
      : api.get('/expense-claims/stats', { params: { ...filters, with_summary: needSummary ? 1 : 0 } }).catch(() => null);
    try {
      const res = await listP;
      if (token !== claimsReqRef.current) return;
      /* `?? res.data` keeps this working against the bare-array shape — the
         endpoint only wraps the response for callers that ask for a page. */
      const body: any = res.data ?? {};
      const list = Array.isArray(body.data) ? body.data : (Array.isArray(body) ? body : []);
      setRows(list);
      setLoading(false);
      setClaimsLanded(true);

      if (countFromSummary !== undefined) {
        setTotal(countFromSummary);
        if (claimsCache.current.size > 30) claimsCache.current.clear();
        claimsCache.current.set(sig, { rows: list, total: countFromSummary, summary: null, at: Date.now() });
        return;
      }
      const [stRes] = await Promise.allSettled([statsP]);
      if (token !== claimsReqRef.current) return;
      const statsBody: any = stRes.status === 'fulfilled' && stRes.value ? stRes.value.data : null;
      const total = statsBody ? (Number(statsBody.total) || 0) : list.length;
      const summary = needSummary && statsBody?.summary ? (statsBody.summary as ClaimsSummary) : null;
      setTotal(total);
      if (summary) { setSummary(summary); summaryDateRef.current = dateFilter; }
      if (claimsCache.current.size > 30) claimsCache.current.clear();
      claimsCache.current.set(sig, { rows: list, total, summary, at: Date.now() });
    } catch (err: any) {
      if (token !== claimsReqRef.current) return;
      const msg = err?.response?.data?.message || 'Could not load claims.';
      toast.error('Load failed', msg);
      setRows([]);
      setTotal(0);
      setSummary(EMPTY_SUMMARY);
    } finally {
      if (token === claimsReqRef.current) {
        setLoading(false);
        // Raised even on failure, or a failed first load would strand the
        // off-path fetches that wait on it.
        setClaimsLanded(true);
      }
    }
  };

  const refreshAdvances = async () => {
    setAdvanceLoading(true);
    try {
      const res = await api.get('/advance-requests', { params: { scope: 'all' } });
      setAdvanceRows(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Could not load advance requests.';
      toast.error('Load failed', msg);
      setAdvanceRows([]);
    } finally {
      setAdvanceLoading(false);
    }
  };

  /* Fetched once, but NOT in the page-open burst. Its table is off screen and
     its chip count can land a beat later, so it waits for the claims list. */
  const advancesOnce = useRef(false);
  useEffect(() => {
    if (module !== 'advance' && !claimsLanded) return;
    if (advancesOnce.current) return;
    advancesOnce.current = true;
    void refreshAdvances();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, claimsLanded]);

  /* The claims list is a server query now, so it re-runs whenever any part of
     that query changes — page, size, status tab, search or date window. */
  useEffect(() => {
    /* Skipped while Advance Requests is open: `filter` is shared by both
       tables, so a status click there used to buy a request nobody sees. */
    if (module !== 'expense') return;
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, page, perPage, filter, debouncedSearch, dateFilter]);

  /* Re-read when an approval happened SOMEWHERE ELSE. (#185)
   *
   * Approvals are made in the Inbox, on the employee's own profile, or in
   * another tab, and nothing pushes that back here — this page refetched only
   * when its own query changed, so a manager who approved in the Inbox returned
   * to a row still showing the old status.
   *
   * Driven by the expense bus, not by focus: a focus refetch costs a query
   * every time you Alt-Tab, and this list is already the expensive one. The bus
   * carries a timestamp, so the only question asked on return is "has anything
   * changed since I last read?" — and when the answer is no, nothing happens.
   * `onExpenseChanged` additionally refreshes while the page is OPEN, which is
   * the two-tab case. */
  const lastReadAt = useRef(0);
  useEffect(() => { lastReadAt.current = Date.now(); }, [rows, advanceRows]);
  useEffect(() => {
    const catchUp = () => {
      if (document.visibilityState === 'hidden') return;
      if (expenseChangedAt() <= lastReadAt.current) return;
      lastReadAt.current = Date.now();
      /* BOTH lists. This page shows claims or advances depending on the module
         tab, and the ticket is about an ADVANCE — refreshing only the claims
         query would have left the exact row it reports untouched. */
      void refresh({ force: true });   // a change landed elsewhere — read fresh
      void refreshAdvances();
    };
    const off = onExpenseChanged(catchUp);
    window.addEventListener('focus', catchUp);
    document.addEventListener('visibilitychange', catchUp);
    return () => {
      off();
      window.removeEventListener('focus', catchUp);
      document.removeEventListener('visibilitychange', catchUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, perPage, filter, debouncedSearch, dateFilter]);

  const onAct = async (
    claimId: number,
    action: 'manager-approve' | 'manager-reject' | 'hr-approve' | 'hr-reject',
    comment?: string,
  ) => {
    try {
      const res = await api.post(`/expense-claims/${claimId}/${action}`, comment ? { comment } : {});
      // Patch the row in place so the Approval Audit Log reflects the new
      // Reporting Manager / HR status immediately, without a page refresh.
      // The endpoint returns the fully-serialized, updated claim.
      if (res?.data?.id) {
        setRows(prev => prev.map(r => r.id === res.data.id ? res.data : r));
      }
      // Tell the other expense screens — the employee's own tab, another
      // browser tab — that a status moved. (#185)
      markExpenseChanged();
      claimsCache.current.clear();   // a status move changes every tab's list
      toast.success('Updated', 'Claim status updated');
      /* Only refetch when the response did NOT carry the updated row.
         The endpoint returns the fully-serialized claim and it is patched in
         above, so the unconditional refresh() that used to follow re-downloaded
         every claim in the tenant to arrive at the list we already had. The
         fallback stays for any response shape that omits the row. */
      if (!res?.data?.id) await refresh({ force: true });
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Action failed.';
      toast.error('Action failed', msg);
    }
  };

  // Email the employee their reimbursement confirmation (fully paid + all synced).
  const emailReimbursement = async (claimId: number) => {
    try {
      const res = await api.post(`/expense-claims/${claimId}/email-reimbursement`);
      toast.success('Emailed', res?.data?.message || 'Reimbursement emailed to the employee.');
      await refresh({ force: true });
    } catch (err: any) {
      toast.error('Email failed', err?.response?.data?.message || 'Could not send the email.');
    }
  };

  const onActAdvance = async (
    advanceId: number,
    action: 'manager-approve' | 'manager-reject' | 'hr-approve' | 'hr-reject',
    comment?: string,
  ) => {
    try {
      await api.post(`/advance-requests/${advanceId}/${action}`, comment ? { comment } : {});
      markExpenseChanged();   // (#185) — the employee's own tab, and other tabs
      toast.success('Updated', 'Advance status updated');
      await refreshAdvances();
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Action failed.';
      toast.error('Action failed', msg);
    }
  };

  /* `rows` is ONE PAGE now, already narrowed by the server to this date window,
     status tab and search term — so nothing here re-filters it. The figures that
     describe the whole set come from `summary`, not from these rows. */
  const dateFilteredAdvances = useMemo(
    () => advanceRows.filter(a => withinDateFilter(a.requested_date, dateFilter)),
    [advanceRows, dateFilter],
  );

  // Straight from the server — counting the page would report "Total Claims 25".
  const counts = summary.counts;
  // Used-For tab counts (from the date-filtered set, before the status filter).
  const advUsedForCounts = {
    self:    dateFilteredAdvances.filter(a => (a.used_for || 'self') === 'self').length,
    company: dateFilteredAdvances.filter(a => (a.used_for || 'self') === 'company').length,
  };
  // Narrow by Used For first — the status tabs + table then run on this subset.
  const usedForAdvances = dateFilteredAdvances.filter(a => (a.used_for || 'self') === advUsedFor);
  const advanceCounts = {
    all:      usedForAdvances.length,
    pending:  usedForAdvances.filter(a => a.status === 'pending').length,
    approved: usedForAdvances.filter(a => a.status === 'approved').length,
    rejected: usedForAdvances.filter(a => a.status === 'rejected').length,
  };
  // "Total Amount" is a SPEND total, so rejected claims are excluded — they
  // were previously summed in here while being excluded from the Approved
  // card and the Spend-by-Category chart, which made the figures look like
  // they mixed statuses (QA #87). Total = pending + approved (money in play).
  /* Same two sums the browser used to reduce, now SUM(...) FILTER(...) in SQL —
     total excludes rejected (that money is not in play, QA #87), approved is
     approved only. */
  const totalAmount    = summary.total_amount;
  const approvedAmount = summary.approved_amount;
  const advanceTotalAmount = dateFilteredAdvances
    .filter(a => a.status !== 'rejected')
    .reduce((sum, a) => sum + Number(a.amount || 0), 0);
  const advanceApprovedAmount = dateFilteredAdvances
    .filter(a => a.status === 'approved')
    .reduce((sum, a) => sum + Number(a.amount || 0), 0);

  // The KPI cards + analytics follow the header toggle: Expense Claims vs Advance
  // Requests. Pick the matching counts / amounts up front.
  const isAdvanceModule = module === 'advance';
  const kpiCounts        = isAdvanceModule ? advanceCounts : counts;
  const kpiTotalAmount   = isAdvanceModule ? advanceTotalAmount : totalAmount;
  const kpiApprovedAmount = isAdvanceModule ? advanceApprovedAmount : approvedAmount;

  /* KPI tiles are one line of 26px type in a narrow card, so a long figure
     wraps or clips. Compact it — but never at the cost of being wrong.
     QA #88 was exactly that: ₹6,550 rendered as "₹7K", a total that read as
     ₹450 too high. The answer is not "no K", it is ENOUGH PRECISION — two
     decimals keep ₹6,550 as ₹6.55K, and a round ₹2,000 still shows as ₹2K
     because trailing zeros are trimmed.
     Where two decimals still round (₹6,555 → ₹6.56K), the tile's tooltip
     carries the exact rupee figure — every caller passes titleText. */
  /* Truncated, not rounded. toFixed() rounds UP, which turned ₹99,999 into
     "₹100K" — a figure that reads as a lakh. On money, a display that rounds up
     overstates the total; truncating is at most a few rupees short and never
     claims more than there is. The exact figure is on the tile's tooltip. */
  const compactAt = (n: number, unit: number) =>
    String(Math.floor((n / unit) * 100) / 100);
  const fmtCompact = (n: number): string => {
    if (n >= 1_00_00_000) return `₹${compactAt(n, 1_00_00_000)}Cr`;
    if (n >= 1_00_000)    return `₹${compactAt(n, 1_00_000)}L`;
    if (n >= 1_000)       return `₹${compactAt(n, 1_000)}K`;
    return `₹${Math.round(n).toLocaleString('en-IN')}`;
  };

  const CAT_PALETTE = [
    '#3b82f6', '#0ab39c', '#7c5cfc', '#22c55e', '#f97316',
    '#94a3b8', '#0c63b0', '#a06f00', '#ef4444', '#0d9488',
  ];
  const colorForCat = (key: string): string => {
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
    return CAT_PALETTE[Math.abs(h) % CAT_PALETTE.length];
  };

  /* Spend by category — grouped in SQL over every approved claim in the
     window, not over the 25 rows on screen. The server drops zero-spend
     categories (CBC #159); the colour stays a client concern so the palette
     cannot drift between the two. */
  const categoryRollup = useMemo(
    () => summary.categories.map(row => ({
      ...row,
      color: colorForCat(`${row.id ?? ''}:${row.name}`),
    })),
    [summary.categories],
  );

  // Advance Requests analytics — grouped by Advance Type (only APPROVED advances
  // count toward the disbursed total), mirroring the expense category rollup.
  const advanceTypeRollup = useMemo(() => {
    const byKey = new Map<string, { id: number | null; name: string; spent: number }>();
    for (const a of dateFilteredAdvances) {
      if (a.status !== 'approved') continue;
      const name = (a.advance_type === 'Other' ? (a.advance_type_other || 'Other') : a.advance_type) || '—';
      const key = `nm:${name.toLowerCase()}`;
      const cur = byKey.get(key) || { id: null, name, spent: 0 };
      cur.spent += Number(a.amount || 0);
      byKey.set(key, cur);
    }
    return Array.from(byKey.values()).map(row => ({ ...row, color: colorForCat(`:${row.name}`) }));
  }, [dateFilteredAdvances]);

  // Follows the header toggle: category breakdown for claims, advance-type
  // breakdown for advances.
  const spendByCategory = useMemo(
    () => [...(isAdvanceModule ? advanceTypeRollup : categoryRollup)].sort((a, b) => {
      // Biggest spend first; alphabetical to break exact ties. The old
      // "non-zero before zero" step is gone with the padded rows it sorted.
      if (b.spent !== a.spent) return b.spent - a.spent;
      return a.name.localeCompare(b.name);
    }),
    [categoryRollup, advanceTypeRollup, isAdvanceModule],
  );
  const dateSubLabel = useMemo(() => {
    const d = new Date();
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    if (dateFilter === 'today') return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    if (dateFilter === 'week')  return 'Current week';
    if (dateFilter === 'month') return `${months[d.getMonth()]} ${d.getFullYear()}`;
    if (dateFilter === 'year')  return `${d.getFullYear()}`;
    return 'All time';
  }, [dateFilter]);

  const filteredAdvances = usedForAdvances.filter(a => {
    if (filter !== 'all' && a.status !== filter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return [
        a.advance_no, a.employee_name, a.employee_code,
        a.advance_type, a.advance_type_other, a.reason,
      ].some(v => (v || '').toString().toLowerCase().includes(q));
    }
    return true;
  });

  /* The server already applied the status tab and the search across the same
     eight fields this used to scan (claim no, employee name + code, category,
     department, title, vendor, purpose), so the page is rendered as it
     arrives. Re-filtering here would drop rows the server counted, and the
     pager would then disagree with the table. */
  const filtered = rows;

  /* Still needed by the Export handlers — they export what the filters select,
     not just the visible page. Paging itself is <DataTable>'s job now. */
  const activeRows = module === 'advance' ? filteredAdvances : filtered;

  const [exportOpen, setExportOpen] = useState(false);
  // Self-contained export dropdown — portalled to <body> so it isn't clipped by
  // the hero strip's `overflow:hidden`, and not dependent on reactstrap's
  // Popper dropdown (which can fail to open here, leaving the button inert).
  const exportBtnRef = useRef<HTMLButtonElement | null>(null);
  const [exportPos, setExportPos] = useState<{ top: number; right: number } | null>(null);
  const toggleExport = () => {
    setExportOpen(prev => {
      const next = !prev;
      if (next && exportBtnRef.current) {
        const r = exportBtnRef.current.getBoundingClientRect();
        setExportPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
      }
      return next;
    });
  };
  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (exportBtnRef.current?.contains(t)) return;
      if (document.getElementById('hrexp-export-menu')?.contains(t)) return;
      setExportOpen(false);
    };
    const close = () => setExportOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [exportOpen]);

  const EXPORT_HEADER = [
    'Claim No', 'Employee', 'Emp Code', 'Category',
    'Description', 'Expense Date', 'Amount', 'Currency',
    'Supplier', 'Project', 'Payment Method',
    'Status', 'Manager Status', 'Manager Acted', 'Manager Comment',
    'HR Status', 'HR User', 'HR Acted', 'HR Comment',
    'Payment Status', 'Zoho Sync',
    'Created By', 'Created At',
  ];
  const ZOHO_LABEL: Record<string, string> = { completed: 'Completed', partial: 'Partial', pending: 'Pending', na: 'N/A' };
  const PAY_LABEL: Record<string, string> = { paid: 'Completed', partial: 'Partial', unpaid: 'Pending' };

  /* Export date formatting (CBC #94/#95/#96).
   *
   * The raw API values went straight into the file: `expense_date` as the
   * plain "2026-07-26" and the action stamps as UTC ISO8601. Read back in IST
   * those timestamps land on the previous evening, so every export looked a
   * day behind the Expense Date shown in the table. Both now render exactly
   * what the UI renders.
   *
   * `expense_date` is a calendar date, NOT an instant — it is split textually
   * rather than fed to `new Date()`, which would treat it as UTC midnight and
   * shift it a day for anyone west of Greenwich. */
  const EXPORT_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const fmtExportDate = (v: string | null | undefined): string => {
    if (!v) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
    if (m) return `${m[3]}-${EXPORT_MONTHS[Number(m[2]) - 1]}-${m[1]}`;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? String(v)
      : `${pad2(d.getDate())}-${EXPORT_MONTHS[d.getMonth()]}-${d.getFullYear()}`;
  };
  // Instants — converted to the viewer's local time, same as every on-screen stamp.
  const fmtExportDateTime = (v: string | null | undefined): string => {
    if (!v) return '';
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v);
    return `${pad2(d.getDate())}-${EXPORT_MONTHS[d.getMonth()]}-${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };

  const exportRow = (r: ExpenseClaimRow): (string | number | null)[] => [
    r.claim_no, r.employee_name, r.employee_code, r.category_name,
    r.title, fmtExportDate(r.expense_date), r.amount, r.currency,
    r.vendor, r.project, r.payment_method,
    r.status, r.manager_status, fmtExportDateTime(r.manager_acted_at), r.manager_comment,
    r.hr_status, r.hr_user_name, fmtExportDateTime(r.hr_acted_at), r.hr_comment,
    PAY_LABEL[r.settlement_status ?? 'unpaid'] ?? (r.settlement_status ?? ''),
    ZOHO_LABEL[r.zoho_sync ?? 'na'] ?? '',
    r.creator_name, fmtExportDateTime(r.created_at),
  ];

  // Advance Requests have a different shape from expense claims, so their
  // export needs its own header + row mapper — otherwise the Advance tab
  // exported expense-claim columns/data (QA #131).
  const ADVANCE_EXPORT_HEADER = [
    'Advance No', 'Employee', 'Emp Code', 'Department', 'Advance Type', 'Used For',
    'Reason', 'Amount', 'Requested Date', 'Expected Use Date',
    'Recovery Mode', 'Recovery Start', 'Months', 'Monthly EMI', 'Recovery Recovered',
    'Status', 'Manager Status', 'Manager Acted', 'Manager Comment',
    'HR Status', 'HR User', 'HR Acted', 'HR Comment',
    'Sanctioned', 'Deductions', 'Total Paid', 'Remaining', 'Advance Paid', 'Settle Type',
    'Created By', 'Created At',
  ];
  const RECOVERY_EXPORT_LABEL: Record<string, string> = { emi: 'EMI', lumpsum: 'Lump Sum', bimonthly: 'Bi-Monthly' };
  const advanceExportRow = (r: AdvanceRequestRow): (string | number | null)[] => {
    const isCompany = (r.used_for || 'self') === 'company';
    return [
      r.advance_no ?? `#${r.id}`, r.employee_name, r.employee_code, r.department_name ?? '',
      r.advance_type === 'Other' ? (r.advance_type_other || 'Other') : r.advance_type,
      isCompany ? 'Company' : 'Self',
      r.reason, r.amount, fmtExportDate(r.requested_date), fmtExportDate(r.expected_use_date),
      isCompany ? '—' : (RECOVERY_EXPORT_LABEL[r.recovery_mode] ?? r.recovery_mode ?? '—'),
      isCompany ? '' : fmtExportDate(r.recovery_start),
      isCompany ? '' : (r.recovery_months ?? ''),
      isCompany ? '' : (r.monthly_emi ?? ''),
      isCompany ? '' : (r.recovery_recovered ?? ''),
      r.status, r.manager_status, fmtExportDateTime(r.manager_acted_at), r.manager_comment,
      r.hr_status, r.hr_user_name, fmtExportDateTime(r.hr_acted_at), r.hr_comment,
      r.sanctioned_amount ?? '', r.deduction_amount ?? '', r.total_paid ?? '', r.remaining_amount ?? '',
      r.status === 'rejected' ? 'N/A' : (PAY_LABEL[r.settlement_status ?? 'unpaid'] ?? ''),
      r.settle_type ?? '',
      r.creator_name, fmtExportDateTime(r.created_at),
    ];
  };

  // Active export config follows the visible tab (advance vs expense).
  const activeExportHeader = isAdvanceModule ? ADVANCE_EXPORT_HEADER : EXPORT_HEADER;
  /* What is on screen. The export handlers shadow this with the full
     server-side set (see resolveExportRows); this one only backs the
     "nothing to export" guard. */
  const activeExportRows: (ExpenseClaimRow | AdvanceRequestRow)[] = isAdvanceModule ? filteredAdvances : filtered;
  const activeExportRow = (r: ExpenseClaimRow | AdvanceRequestRow): (string | number | null)[] =>
    isAdvanceModule ? advanceExportRow(r as AdvanceRequestRow) : exportRow(r as ExpenseClaimRow);
  const exportNoun = isAdvanceModule ? 'advance request' : 'claim';

  // Local, not toISOString(): after ~05:30 IST the UTC date is still yesterday,
  // which stamped exports (and their filenames) with the wrong day.
  const exportStamp = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };
  const exportBaseName = () => `${isAdvanceModule ? 'advance-requests' : 'expense-claims'}-${dateFilter}-${exportStamp()}`;

  /* Export has always meant "everything the filters select", not "what is on
   * screen" — and now that the table holds one page, `filtered` is no longer
   * the whole set. So the handlers ask the server for the same query WITHOUT a
   * page, once, at the moment Export is clicked.
   *
   * Only the claims side needs this: the Advance Requests tab still holds its
   * full list in memory.
   *
   * On failure it falls back to the rows already on screen rather than
   * exporting nothing — a short export beats a dead button, and the toast says
   * how many rows went out. */
  const fetchAllForExport = async (): Promise<ExpenseClaimRow[]> => {
    const { from, to } = dateFilterRange(dateFilter);
    try {
      const res = await api.get('/expense-claims', {
        params: {
          scope: 'all',
          ...(filter !== 'all' ? { status: filter } : {}),
          ...(debouncedSearch ? { q: debouncedSearch } : {}),
          ...(from ? { date_from: from } : {}),
          ...(to ? { date_to: to } : {}),
        },
      });
      const body: any = res.data ?? {};
      return Array.isArray(body) ? body : (Array.isArray(body.data) ? body.data : rows);
    } catch {
      toast.warning('Export limited', 'Could not fetch the full list — exporting the rows on screen.');
      return rows;
    }
  };

  /* Rows an export should write: every match on the claims tab, the in-memory
     list on the advances tab. */
  const resolveExportRows = async (): Promise<(ExpenseClaimRow | AdvanceRequestRow)[]> =>
    isAdvanceModule ? filteredAdvances : await fetchAllForExport();

  const hasExportRows = (): boolean => {
    if (activeExportRows.length === 0) {
      toast.error('Nothing to export', `No ${exportNoun}s match the current filters.`);
      return false;
    }
    return true;
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  /* Count is passed in, not closed over. The handlers shadow activeExportRows
     with the full server-side set, but this helper is defined outside them — it
     would have reported the size of the page on screen after writing a file
     containing every match. */
  const exportDoneToast = (fmt: string, n: number) =>
    toast.success('Export ready', `${n} ${exportNoun}${n === 1 ? '' : 's'} exported to ${fmt}.`);

  const exportCsv = async () => {
    if (!hasExportRows()) return;
    const activeExportRows = await resolveExportRows();
    const escape = (v: any): string => {
      if (v === null || v === undefined) return '';
      const s = String(v);
      if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const lines = [activeExportHeader.map(escape).join(',')];
    for (const r of activeExportRows) lines.push(activeExportRow(r).map(escape).join(','));
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    triggerDownload(blob, `${exportBaseName()}.csv`);
    exportDoneToast('CSV', activeExportRows.length);
  };

  /* xlsx is 419 KB — a fifth of everything this page downloads — and it is
     only ever used by this one handler. Imported at the top it landed on every
     visit, including the ones that never touch Export. Fetched here it costs
     nothing until the button is actually pressed. */
  const exportXlsx = async () => {
    if (!hasExportRows()) return;
    const activeExportRows = await resolveExportRows();
    try {
      const XLSX = await import('xlsx');
      const aoa = [activeExportHeader, ...activeExportRows.map(r => activeExportRow(r).map(v => v ?? ''))];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, isAdvanceModule ? 'Advance Requests' : 'Expense Claims');
      void saveXlsx(XLSX, wb, `${exportBaseName()}.xlsx`);
      exportDoneToast('Excel', activeExportRows.length);
    } catch {
      toast.error('Export failed', 'Could not generate the Excel file. Please try again.');
    }
  };

  /* Downloads a real PDF instead of opening the print dialog. (#166)
   *
   * This used to write an HTML document into a new window and call
   * window.print(), which is not an export: the user got a print preview and
   * had to know to pick "Save as PDF" themselves, and a pop-up blocker stopped
   * it happening at all. The rows are now posted to the API, dompdf renders
   * them, and the browser receives a finished file — the same path the payslip
   * and signed-document PDFs already take.
   *
   * The rows are sent rather than re-queried because the export must match what
   * is on screen, and the module toggle, status tab, date range and search are
   * all client-side state; re-deriving them server-side would be a second
   * implementation of the same filtering, free to disagree with this one. */
  const exportPdf = async () => {
    if (!hasExportRows()) return;
    const activeExportRows = await resolveExportRows();
    const title = `${isAdvanceModule ? 'Advance Requests' : 'Expense Claims'} — ${DATE_FILTER_LABELS[dateFilter]}`;
    try {
      const resp = await api.post('/expense-claims/export-pdf', {
        title,
        meta: `${activeExportRows.length} ${exportNoun}(s) · generated ${exportStamp()}`,
        filename: exportBaseName(),
        headers: activeExportHeader.map(h => String(h ?? '')),
        rows: activeExportRows.map(r => activeExportRow(r).map(c => String(c ?? ''))),
      }, { responseType: 'blob' });
      triggerDownload(new Blob([resp.data], { type: 'application/pdf' }), `${exportBaseName()}.pdf`);
      exportDoneToast('PDF', activeExportRows.length);
    } catch (err: any) {
      /* The body is a Blob because the request asked for one, so the server's
         message has to be read back as text before it is JSON. */
      let msg = 'Could not generate the PDF. Please try again.';
      const d = err?.response?.data;
      if (d instanceof Blob) { try { msg = JSON.parse(await d.text())?.message || msg; } catch { /* keep default */ } }
      else if (d?.message) msg = d.message;
      toast.error('Export failed', msg);
    }
  };

  const runExport = (fmt: 'xlsx' | 'pdf' | 'csv') => {
    setExportOpen(false);
    if (fmt === 'xlsx') exportXlsx();
    else if (fmt === 'pdf') exportPdf();
    else exportCsv();
  };

  /* ── Shared <DataTable> config ──────────────────────────────────────────
     Status tabs, the All-Dates picker and Export are identical for Claims and
     Advances, so they're built once here and handed to whichever table the
     module toggle is showing. */
  const statusTabs = useMemo(() => {
    const c = module === 'advance' ? advanceCounts : counts;
    return [
      { key: 'all',      label: module === 'advance' ? 'All Advances' : 'All Claims', icon: 'ri-stack-line',           count: c.all },
      { key: 'pending',  label: 'Pending Review',                                     icon: 'ri-time-line',            count: c.pending },
      { key: 'approved', label: 'Approved',                                           icon: 'ri-checkbox-circle-line', count: c.approved },
      { key: 'rejected', label: 'Rejected',                                           icon: 'ri-close-circle-line',    count: c.rejected },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, counts.all, counts.pending, counts.approved, counts.rejected,
      advanceCounts.all, advanceCounts.pending, advanceCounts.approved, advanceCounts.rejected]);

  // Date-range filter — placed in the page header (next to the module toggle).
  const dateFilterEl = (
    <div className="hrexp-hero-select" style={{ minWidth: 150 }}>
      <MasterSelect
        value={dateFilter}
        onChange={(v) => setDateFilter((v as DateFilter) || 'all')}
        options={(Object.keys(DATE_FILTER_LABELS) as DateFilter[]).map(k => ({ value: k, label: DATE_FILTER_LABELS[k] }))}
        placeholder="All Dates"
      />
    </div>
  );

  // Company Used / Self Used toggle — sits at the START of the Advance table
  // toolbar (before the status tabs) via the DataTable `leadingToolbar` slot.
  // ONE active colour for both halves, which the shared rail gives it: Self
  // Used used to fill blue while Company Used filled violet, so the toggle
  // changed colour as well as side and the page read as two different
  // screens depending on which half was chosen.
  /* The product's tab rail, not a copy of it. This used to inline the numbers
     it was imitating — 34px tabs, a 20x18 count puck — and then the shared
     rail moved to 48 with 40px tabs and this one did not follow. The classes
     carry the geometry, the accent, the hover and the dark mode. */
  const usedForToggle = (
    <div className="dt-tabrail flex-shrink-0" data-accent="violet">
      <div className="dt-tabs" role="tablist">
        {[
          { key: 'company' as const, label: 'Company Used', count: advUsedForCounts.company },
          { key: 'self'    as const, label: 'Self Used',    count: advUsedForCounts.self },
        ].map(t => {
          const on = advUsedFor === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={on}
              className={`dt-tab ${on ? 'on' : 'off'}`}
              onClick={() => { if (advUsedFor !== t.key) flashSwitch(); setAdvUsedFor(t.key); setFilter('all'); }}
            >
              {t.label}
              <span className="dt-tab-count">{t.count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
  const expenseToolbarActions = (
    <>
      {module === 'expense' && canHrApprove && (
        <button
          type="button"
          className="hrexp-cta rounded-pill"
          onClick={() => setBatchOpen(true)}
          onMouseEnter={warmBatchModal}
          onFocus={warmBatchModal}
          title="Pay several small approved claims of one employee at once"
        >
          <i className="ri-stack-line me-2" style={{ fontSize: 16 }} />
          Batch Payment
        </button>
      )}
      <button
        ref={exportBtnRef}
        type="button"
        className="hrexp-cta rounded-pill"
        onClick={toggleExport}
        onMouseEnter={warmXlsx}
        onFocus={warmXlsx}
        aria-haspopup="true"
        aria-expanded={exportOpen}
      >
        <i className="ri-download-2-line me-2" style={{ fontSize: 16 }} />
        Export
        <i className="ri-arrow-down-s-line ms-1" style={{ fontSize: 16 }} />
      </button>
    </>
  );

  /* Columns come from the shared row components, so an expense row looks the
     same here and on the employee profile's Expense tab. */
  // Review & Approve on the HR page only handles the HR / Finance stage. A row
  // still at the reporting-manager stage isn't actionable here — the manager
  // approval is Inbox-only — so nudge the branch admin there with a toast
  // instead of opening the modal. (QA: "you are the reporting manager, approve
  // in the inbox first, then make deduction and payment".)
  const myEmpId = user?.employee_id ?? null;
  // A row belonging to the LOGGED-IN user is their own request — an HR/HOD
  // approver must NOT review, approve, deduct or pay their own advance/claim
  // (self-approval). Their reporting manager (the branch user) does all of it.
  const isOwnRow = (row: { employee_id?: number | null }): boolean =>
    myEmpId != null && row.employee_id != null && Number(row.employee_id) === Number(myEmpId);
  const ownToast = () => toast.info('Handled by your reporting manager',
    'This is your own request — you can’t review, approve, set deductions or pay it. Your reporting manager (the branch user) will do the approval and payment.');

    const reviewGate = (row: { id?: number; employee_id?: number | null; manager_status?: string | null; manager_id?: number | null; manager_name?: string | null; reporting_manager_user_id?: number | null }, moduleKind: 'expense' | 'advance' = 'expense'): boolean => {
    if (isOwnRow(row)) { ownToast(); return false; }
    if ((row.manager_status ?? 'pending') !== 'approved') {
      // The Inbox redirect is ONLY for the person who actually owns the
      // MANAGER-review step of this row — not for HR approval or payment (those
      // stay here on the Expense page). Two ways to be that person:
      //   • the assigned employee-manager (manager_id = my employee id), OR
      //   • a branch USER acting as the DE-FACTO reporting manager — but only
      //     when NO employee-manager is assigned (manager_id is null). This
      //     mirrors MyTeamController::pendingAdvanceRequests, which surfaces a
      //     manager-stage row to a branch admin only when manager_id is null.
      // When an employee-manager IS assigned, a branch user is acting as HR,
      // not the manager, so we must NOT bounce them to an Inbox that doesn't
      // even list this row — they wait on the manager (manager stage) or
      // approve inline (once the manager has approved).
      const iAmEmployeeManager = myEmpId != null && row.manager_id != null && Number(row.manager_id) === Number(myEmpId);
      const iAmBranchUserManager = user?.id != null && row.manager_id == null
        && row.reporting_manager_user_id != null
        && Number(row.reporting_manager_user_id) === Number(user.id);
      if (iAmEmployeeManager || iAmBranchUserManager) {
        toast.info('Approve as reporting manager in your Inbox',
          'You are the reporting manager for this — opening it in your Inbox to review & approve. Once approved, come back here to set deductions and record the payment.');
        window.location.href = `/inbox?review=${moduleKind}:${row.id}`;
      } else {
        toast.info('Reporting Manager approval is pending',
          `HR approval can’t be processed until ${row.manager_name ? row.manager_name : 'the reporting manager'} approves this request in their Inbox. Once approved, it returns here for HR / Finance to set deductions and record the payment.`);
      }
      return false;
    }
    return true;
  };
  const payGate = (row: { employee_id?: number | null }): boolean => {
    if (isOwnRow(row)) { ownToast(); return false; }
    return true;
  };
  /* The row actions are deliberately NOT in the memo's dependencies — rebuilding
     the columns on every render would churn the table. That makes every callback
     below a closure over the render that first built them, so they must be
     reached through a ref that each render refreshes, never captured directly.
     (#192) Captured directly, a row action ran against the FIRST render's state:
     emailing a reimbursement from the Approved tab called a refresh() that still
     believed the filter was 'all', so it reloaded every claim into a table whose
     tab strip — driven by live state — still read "Approved". Pending and
     Rejected rows appeared under it. Approving and rejecting shared the fault. */
  const actionsRef = useRef({ onAct, onActAdvance, emailReimbursement, payGate, reviewGate });
  actionsRef.current = { onAct, onActAdvance, emailReimbursement, payGate, reviewGate };

  const claimColumns = useMemo(
    () => expenseClaimColumns({
      mode: 'hr',
      canHrApprove,
      currentEmployeeId: user?.employee_id ?? null,
      onAct: (...args: Parameters<typeof onAct>) => actionsRef.current.onAct(...args),
      onRecordPayment: (row) => { if (actionsRef.current.payGate(row)) setSettleClaimId(row.id); },
      onReview: (row) => { if (actionsRef.current.reviewGate(row, 'expense')) setReviewClaimId(row.id); },
      onEmailReimbursement: (row) => actionsRef.current.emailReimbursement(row.id),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canHrApprove, user?.employee_id],
  );
  const advanceColumns = useMemo(
    () => advanceRequestColumns({
      mode: 'hr',
      canHrApprove,
      currentEmployeeId: user?.employee_id ?? null,
      usedFor: advUsedFor,
      onAct: (...args: Parameters<typeof onActAdvance>) => actionsRef.current.onActAdvance(...args),
      onRecordPayment: (row) => { if (actionsRef.current.payGate(row)) setSettleAdvId(row.id); },
      onReview: (row) => { if (actionsRef.current.reviewGate(row, 'advance')) setReviewAdvId(row.id); },
      onShowRemark: setRemarkAdv,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canHrApprove, user?.employee_id, advUsedFor],
  );

  return (
    <>
      <MasterFormStyles />
      {/* Pill tints for the claims + advances grids. This page uses only the
          column factories from those two files, so the <style> their own
          component renders never mounted here — every badge stayed light in
          dark mode. Mount them explicitly. */}
      <style>{EXPENSE_CLAIM_BADGE_CSS}</style>
      <style>{ADVANCE_BADGE_CSS}</style>
      <div className="hrexp-page">

        {/* Plain .frm-cstrip, exactly as every other HRMS module renders its
            header. (#165) This carried an extra `hrexp-hero-card` modifier that
            re-skinned the shared strip — purple gradient instead of the white
            surface, its own border colour, shadow, padding and gap — so the one
            element meant to look identical across modules was the one that did
            not. The base class already supplies the whole layout (flex,
            space-between, min-height, padding, border, radius, shadow); the
            modifier only changed how it looked.
            mb-3 rather than mb-2 for the same reason: the standard spacing. */}
        <div className="frm-cstrip hr-cstrip mb-3">
          <span className="frm-cstrip-accent" />
          <div className="frm-cstrip-left">
            <div className="frm-cstrip-icon"><i className="ri-bank-card-2-line" /></div>
            <div className="min-w-0">
              <span className="frm-cstrip-title">Expense Management</span>
              <div className="frm-cstrip-sub">
                Employee expense claims, approvals, and reimbursements
              </div>
            </div>
          </div>
          <div className="d-flex align-items-center gap-2 flex-wrap">
            {/* Date-range filter lives in the header (left of the module toggle). */}
            {dateFilterEl}
            {/* Module toggle (Expense Claims / Advance Requests).
                The shared .dt-tabrail / .dt-tabs / .dt-tab rail, as every other
                module uses — not the hand-rolled one this had, whose 8/16px
                padding, radius-8 pills and Bootstrap count badges made it the
                one tab strip in the app that matched nothing else. The rail is
                the standalone variant DataTable.css documents for exactly this
                case: a toggle dropped into a page header, outside any table. */}
            <div className="dt-tabrail flex-shrink-0">
              <div className="dt-tabs" role="tablist">
                {[
                  { key: 'expense' as const, label: 'Expense Claims',   total: counts.all,        icon: 'ri-file-list-3-line' },
                  { key: 'advance' as const, label: 'Advance Requests', total: advanceCounts.all, icon: 'ri-money-dollar-circle-line' },
                ].map(m => {
                  const on = module === m.key;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => {
                        if (module !== m.key) flashSwitch();
                        setModule(m.key);
                        setFilter('all');
                      }}
                      className={`dt-tab ${on ? 'on' : 'off'}`}
                    >
                      <i className={m.icon} />
                      {m.label}
                      <span className="dt-tab-count">{m.total}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            {exportOpen && exportPos && createPortal(
              <div
                id="hrexp-export-menu"
                className="hrexp-export-menu"
                role="menu"
                style={{ position: 'fixed', top: exportPos.top, right: exportPos.right, zIndex: 10600 }}
              >
                <div className="hrexp-export-head">Download as</div>
                <button type="button" className="hrexp-export-item" role="menuitem" onClick={() => runExport('xlsx')}>
                  <i className="ri-file-excel-2-line me-2 text-success" />Excel (.xlsx)
                </button>
                <button type="button" className="hrexp-export-item" role="menuitem" onClick={() => runExport('pdf')}>
                  <i className="ri-file-pdf-2-line me-2 text-danger" />PDF (.pdf)
                </button>
                <button type="button" className="hrexp-export-item" role="menuitem" onClick={() => runExport('csv')}>
                  <i className="ri-file-text-line me-2 text-primary" />CSV (.csv)
                </button>
              </div>,
              document.body
            )}
          </div>
        </div>

        <Row className="g-1 mb-3 align-items-stretch hrexp-kpi-row rec-page-kpis">
          <Col xl={true} md={4} sm={6} xs={6}>
            <KpiTile
              label={isAdvanceModule ? 'Total Advances' : 'Total Claims'}
              value={kpiCounts.all}
              iconClass="ri-file-list-3-line"
              strip="#7c5cfc"
            />
          </Col>
          <Col xl={true} md={4} sm={6} xs={6}>
            <KpiTile
              label="Total Amount"
              value={fmtCompact(kpiTotalAmount)}
              titleText={`₹${kpiTotalAmount.toLocaleString('en-IN')} · excludes rejected`}
              iconClass="ri-cash-line"
              strip="#f97316"
            />
          </Col>
          <Col xl={true} md={4} sm={6} xs={6}>
            <KpiTile
              label="Approved"
              value={fmtCompact(kpiApprovedAmount)}
              titleText={`₹${kpiApprovedAmount.toLocaleString('en-IN')} · approved only`}
              iconClass="ri-checkbox-circle-line"
              strip="#10b981"
            />
          </Col>
          <Col xl={true} md={4} sm={6} xs={6}>
            <KpiTile
              label="Pending Review"
              value={kpiCounts.pending}
              iconClass="ri-time-line"
              strip="#3b82f6"
            />
          </Col>
          <Col xl={true} md={4} sm={6} xs={6}>
            <KpiTile
              label="Rejected"
              value={kpiCounts.rejected}
              iconClass="ri-close-circle-line"
              strip="#f06548"
            />
          </Col>
        </Row>

        <div
          className="hrexp-surface mb-2 hrexp-analytics-card"
          style={{
            borderRadius: 14,
            border: '1px solid var(--vz-border-color)',
            boxShadow: '0 2px 10px rgba(0,0,0,0.04)',
            overflow: 'hidden',
          }}
        >
          <button
            type="button"
            onClick={() => setAnalyticsOpen(o => !o)}
            onMouseEnter={warmSpendChart}
            onFocus={warmSpendChart}
            className="btn w-100 d-flex align-items-center justify-content-between"
            /* 58, the same band as the scope row below and the header strip
               above. Height rather than vertical padding: 13px of it put the
               bar at 59 and one pixel off everything beside it. */
            style={{ height: 58, padding: '0 18px', border: 'none', background: 'transparent' }}
            aria-expanded={analyticsOpen}
          >
            <span className="d-inline-flex align-items-center gap-2 fw-bold" style={{ fontSize: 14 }}>
              <span
                className="d-inline-flex align-items-center justify-content-center"
                style={{ width: 28, height: 28, borderRadius: 8, background: '#ece6ff', color: '#7c5cfc', fontSize: 14 }}
              >
                <i className="ri-pie-chart-2-line" />
              </span>
              Spend Analytics
            </span>
            <i
              className="ri-arrow-down-s-line"
              style={{ fontSize: 22, color: 'var(--vz-secondary-color)', transition: 'transform .2s ease', transform: analyticsOpen ? 'rotate(180deg)' : 'none' }}
            />
          </button>
          {analyticsOpen && (
          <div style={{ padding: '0 14px 14px' }}>
        <Row className="g-3 align-items-stretch">
          <Col xs={12}>
            <div
              className="hrexp-surface"
              style={{
                borderRadius: 14,
                border: '1px solid var(--vz-border-color)',
                boxShadow: '0 2px 10px rgba(0,0,0,0.04)',
                padding: '16px 20px',
                height: '100%',
              }}
            >
              <div className="d-flex align-items-center justify-content-between mb-3">
                <div className="d-flex align-items-center gap-2">
                  <span
                    className="d-inline-flex align-items-center justify-content-center hrexp-card-ic--chart"
                    style={{ width: 28, height: 28, borderRadius: 8, background: '#ece6ff', color: '#7c5cfc', fontSize: 14 }}
                  >
                    <i className="ri-bar-chart-2-line" />
                  </span>
                  <h6 className="mb-0 fw-bold" style={{ fontSize: 14 }}>{isAdvanceModule ? 'Advances by Type' : 'Spend by Category'}</h6>
                </div>
                <small className="text-muted" style={{ fontSize: 11 }}>{dateSubLabel}</small>
              </div>
              {spendByCategory.length === 0 ? (
                <div className="text-center text-muted py-4" style={{ fontSize: 12 }}>
                  <i className="ri-bar-chart-line d-block mb-2" style={{ fontSize: 24, opacity: 0.45 }} />
                  No expense categories configured yet.
                </div>
              ) : (
                <>
                  {/* Chart + legend moved verbatim into ExpenseSpendChart so
                      recharts loads only when this card is opened. fallback
                      reserves the same 320px so the card does not jump. */}
                  <Suspense fallback={<div style={{ width: '100%', height: 320 }} />}>
                    <ExpenseSpendChart data={spendByCategory} />
                  </Suspense>
                </>
              )}
            </div>
          </Col>
        </Row>
          </div>
          )}
        </div>

        {/* ROW 1 — scope + page actions.
            Company/Self decides WHICH SET of advances the page is showing; the
            four status tabs then filter within that set. They were sharing one
            toolbar with the search and the buttons, which put six controls and
            an input on a single line — the tabs wrapped and the search shrank
            on any window under ~1500px. Splitting them by what they do (choose
            the set, then filter it) also matches the P2P listing pages. */}
        {/* ADVANCES ONLY. Claims have no Company/Self split, so this row would
            be an empty band with two buttons floated right — the buttons go
            back into the table toolbar there and the page stays one line. */}
        {module === 'advance' && (
          <div className="hrexp-scoperow hrexp-surface d-flex align-items-center gap-2 flex-wrap mb-2">
            {usedForToggle}
            <div className="d-flex align-items-center gap-2 ms-auto">
              {expenseToolbarActions}
            </div>
          </div>
        )}

        {/* ROW 2 — the table's own toolbar: status tabs on the left, search on
            the right (DataTable renders both).
            Advances and Claims are two different row shapes, so each gets its
            own instance with its own column set. */}
        {/* Warm the settlement modal on first hover over the grid. Record
            Payment and Review & Approve both live in the row actions, and the
            pointer always crosses the table on its way to them — so the 159 KB
            is already in flight by the time the button is clicked. Attaching it
            here instead of to each button keeps the column factories unchanged. */}
        <div onMouseEnter={warmSettlementModal}>
        {module === 'advance' ? (
          <DataTable<AdvanceRequestRow>
            data={filteredAdvances}
            columns={advanceColumns}
            serial
            accent="violet"
            /* autoFitRows picks the rows-per-page from the space available;
               minAutoRows floors it at 10 (the SOP page size, and what nearly
               every other list passes) so a tall header (hero + 5 KPI cards +
               Spend Analytics + tabs) cannot squeeze the card down to ~2 rows.

               fitToViewport is back on (#162). Without it the card took its
               natural height, so a short list left a screen-tall dead gap
               between the pager and the page footer — every other HRMS list
               passes it, which is why this was the only page reported. The two
               settings are complementary rather than opposed: minAutoRows keeps
               the row COUNT honest, fitToViewport keeps the card's HEIGHT
               filling the space it was given. */
            autoFitRows
            fitToViewport
            minAutoRows={CLAIMS_MIN_ROWS}
            /* From the column definitions, not restated here — the total moves
               with both the Company/Self toggle and the mode (#177). */
            minWidth={advanceRequestsMinWidth('hr', advUsedFor)}
            loading={advanceLoading || switching}
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search employee, advance no, type, reason…"
            tabs={statusTabs}
            activeTab={filter}
            onTabChange={k => { if (filter !== k) flashSwitch(); setFilter(k as StatusFilter); }}
            emptyMessage={
              <>
                <i className="ri-inbox-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                No advance requests to show.
              </>
            }
          />
        ) : (
          <DataTable<ExpenseClaimRow>
            data={filtered}
            columns={claimColumns}
            serial
            accent="violet"
            // Same pairing as the Advances table above — see the note there. (#162)
            autoFitRows
            fitToViewport
            minAutoRows={CLAIMS_MIN_ROWS}
            /* Taken from the column definitions rather than restated here —
               the two used to be maintained separately and drifted (#176). */
            minWidth={expenseClaimsMinWidth('hr')}
            loading={loading || switching}
            searchValue={search}
            onSearchChange={setSearch}
            /* Paging is the server's job — `data` is ONE page, and the pager's
               "showing x–y of z" reads the server's total instead of counting
               the rows on screen. pageIndex is controlled, so a page that fails
               to load never leaves the pager claiming rows that aren't there. */
            serverPagination={{
              total,
              pageIndex: page,
              onPageChange: setPage,
              onPageSizeChange: setPerPage,
            }}
            searchPlaceholder="Search employee, claim no, category, vendor…"
            tabs={statusTabs}
            activeTab={filter}
            /* No flashSwitch: this tab change is a server query and `loading`
               already shimmers for it, so the 500ms floor was pure delay. */
            onTabChange={k => { if (filter !== k) setFilter(k as StatusFilter); }}
            toolbarActions={expenseToolbarActions}
            emptyMessage={
              <>
                <i className="ri-inbox-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                No claims to show.
              </>
            }
          />
        )}
        </div>
      </div>

      {/* Every modal below is lazily loaded, so each is mounted only while it is
          actually open — otherwise React fetches the chunk on first render and
          the split buys nothing. All of them already returned null when closed,
          so unmounting changes nothing the user can see; they reset their own
          state on open regardless. fallback={null} because a modal that has not
          been asked for should show nothing at all. */}
      <Suspense fallback={null}>
        {/* Consolidated (batch) payment — settle several small approved claims at once. */}
        {batchOpen && (
          <BatchPaymentModal open onClose={() => setBatchOpen(false)} onDone={refresh} />
        )}

        {/* Record Payment (settlement) for an approved claim — partial payments supported. */}
        {settleClaimId != null && (
          <ExpenseSettlementModal
            claimId={settleClaimId}
            onClose={() => setSettleClaimId(null)}
            onDone={(row?: any) => {
              // Payment reply carries the updated claim: patch it instead of reloading the list.
              if (row?.id) {
                setRows(prev => prev.map(r => r.id === row.id ? row : r));
                claimsCache.current.clear();
              } else {
                refresh();
              }
            }}
          />
        )}

        {/* Review & Approve — HR sets adjustments and approves/rejects a pending claim. */}
        {reviewClaimId != null && (
          <ExpenseSettlementModal
            claimId={reviewClaimId}
            review
            onClose={() => setReviewClaimId(null)}
            onDone={refresh}
            onGoToInbox={() => { window.location.href = '/inbox'; }}
          />
        )}

        {/* Advance settlement + review — SAME modal, driven off the advance endpoints.
            These refresh the ADVANCE list (not claims), and also on close so the
            row reflects a just-recorded payout instantly without a reload. */}
        {settleAdvId != null && (
          <ExpenseSettlementModal
            claimId={settleAdvId}
            basePath="/advance-requests"
            kind="advance"
            canApproveSettle={canHrApprove}
            onClose={() => { setSettleAdvId(null); refreshAdvances(); }}
            onDone={refreshAdvances}
          />
        )}
        {reviewAdvId != null && (
          <ExpenseSettlementModal
            claimId={reviewAdvId}
            basePath="/advance-requests"
            kind="advance"
            review
            canApproveSettle={canHrApprove}
            onClose={() => { setReviewAdvId(null); refreshAdvances(); }}
            onDone={refreshAdvances}
            onGoToInbox={() => { window.location.href = '/inbox'; }}
          />
        )}
      </Suspense>
      <DeclineReasonModal row={remarkAdv} onClose={() => setRemarkAdv(null)} />
    </>
  );
}
