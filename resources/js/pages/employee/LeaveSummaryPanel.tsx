import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, ModalBody } from 'reactstrap';
// The withdraw flow used raw sweetalert2 dialogs, which carry their own look
// and sat outside the app's dialog system. It now uses the shared confirm
// modal + toaster, same as every other destructive action in the product.
import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useTheme } from '../../contexts/ThemeContext';
import DataTable, { type DataTableColumn } from '../../components/ui/DataTable';
import FullPageLoader from '../../components/ui/FullPageLoader';
import { MasterSelect } from '../../components/ui/MasterSelect';
import {
  employeeBalancesApi,
  leaveRequestsApi,
  ApiEmployeeBalanceResponse,
  ApiEmployeeBalanceType,
  ApiLeaveRequest,
  ApiLeaveApprover,
} from '../hrms/leavePlansApi';
import RequestLeaveModal from './RequestLeaveModal';
import LeaveRequestDetailsModal from './LeaveRequestDetailsModal';
import { Shimmer } from '../../components/ui/Shimmer';
import { isOnProbation, probationEndLabel, probationLeaveMessage } from '../../utils/probation';

interface Props {
  employeeId: string;
  canRequest?: boolean;
  /* Probation end date off the employee record. While it is in the future the
     leave policy does not apply, so "Request Leave" explains that instead of
     opening the form. The backend refuses the POST too (ProbationGuard), this
     just saves the round-trip. */
  probationEndDate?: string | null;
}

const TYPE_PALETTE: Record<string, { ring: string; track: string; bg: string; fg: string }> = {
  sick: { ring: '#ef4444', track: '#fee2e2', bg: '#fee2e2', fg: '#b91c1c' },
  paid: { ring: '#7c5cfc', track: '#ece6ff', bg: '#ece6ff', fg: '#5a3fd1' },
  casual: { ring: '#0ea5e9', track: '#dceefe', bg: '#dceefe', fg: '#0c63b0' },
  maternity: { ring: '#e83e8c', track: '#fdd9ea', bg: '#fdd9ea', fg: '#a02960' },
  paternity: { ring: '#0c63b0', track: '#dceefe', bg: '#dceefe', fg: '#0c63b0' },
  compoff: { ring: '#16a34a', track: '#dcfce7', bg: '#dcfce7', fg: '#15803d' },
  unpaid: { ring: '#6b7280', track: '#eef2f6', bg: '#eef2f6', fg: '#374151' },
  default: { ring: '#7c5cfc', track: '#ece6ff', bg: '#ece6ff', fg: '#5a3fd1' },
};
/* The donut's unfilled arc is a pale tint of the ring colour. On the dark
   card that pale tint reads as a bright ring, so dark mode uses a faint white
   wash instead. (CBC #13) */
const DARK_DONUT_TRACK = 'rgba(255,255,255,0.10)';

const toneFor = (t: ApiEmployeeBalanceType) => {
  const k = (t.name || '').toLowerCase();
  if (k.includes('sick')) return TYPE_PALETTE.sick;
  if (k.includes('paid')) return TYPE_PALETTE.paid;
  if (k.includes('casual')) return TYPE_PALETTE.casual;
  if (k.includes('maternity')) return TYPE_PALETTE.maternity;
  if (k.includes('paternity')) return TYPE_PALETTE.paternity;
  if (k.includes('comp')) return TYPE_PALETTE.compoff;
  if (k.includes('unpaid') || k.includes('loss')) return TYPE_PALETTE.unpaid;
  return TYPE_PALETTE.default;
};

/** Format a day count for display. Accrual produces fractions (e.g. 1/12 of a
 *  monthly quota) and float subtraction leaves precision noise like
 *  4.9799999999999995 — round to 2 dp and drop trailing zeros (4.98, 1.5, 2). */
const fmtDays = (n: number | null | undefined): string => {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v)) return '0';
  return String(parseFloat(v.toFixed(2)));
};
/** Rounded numeric value — used for singular/plural checks so 1.0000002 → 1. */
const roundDays = (n: number | null | undefined): number => {
  const v = Number(n ?? 0);
  return Number.isFinite(v) ? parseFloat(v.toFixed(2)) : 0;
};

function fmtDate(raw: string | null | undefined): string {
  if (!raw) return '—';
  const d = new Date(String(raw));
  if (isNaN(d.getTime())) return String(raw);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function shortDate(raw: string | null | undefined): string {
  if (!raw) return '';
  const d = new Date(String(raw));
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export default function LeaveSummaryPanel({ employeeId, canRequest = false, probationEndDate = null }: Props) {
  const onProbation = isOnProbation(probationEndDate);
  const confirm = useConfirm();
  const toast   = useToast();
  const { theme } = useTheme();
  const darkTheme = theme === 'dark';
  const [requests, setRequests] = useState<ApiLeaveRequest[]>([]);
  /* Server-paged: `requests` is ONE page. The pending cards and the tab counts
     are different sets from that page, so the server sends them alongside. */
  const [pendingRows, setPendingRows] = useState<ApiLeaveRequest[]>([]);
  const [counts, setCounts] = useState({ All: 0, Pending: 0, Approved: 0, Rejected: 0, Cancelled: 0 });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);          // 0-based, as DataTable reports it
  const [perPage, setPerPage] = useState(10);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(null);
  const [balances, setBalances] = useState<ApiEmployeeBalanceResponse | null>(null);
  // undefined = current year (server default); set to view another year's balances.
  const [selectedYear, setSelectedYear] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  /* The active status tab. 'All' first, the way every HRMS list opens. */
  const [leaveTab, setLeaveTab] = useState<'All' | 'Pending' | 'Approved' | 'Rejected' | 'Cancelled'>('All');
  const [approversFor, setApproversFor] = useState<number | null>(null);
  const [approversList, setApproversList] = useState<ApiLeaveApprover[]>([]);
  const [detailsType, setDetailsType] = useState<ApiEmployeeBalanceType | null>(null);
  const [showRequest, setShowRequest] = useState(false);
  const [detailsRequestId, setDetailsRequestId] = useState<number | null>(null);
  /** Id of the request currently being withdrawn — drives the row's spinner. */
  const [cancellingId, setCancellingId] = useState<number | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    try {
      const empId = Number(employeeId);
      const hasEmp = Number.isFinite(empId) && empId > 0;
      const [reqs, bal] = await Promise.all([
        leaveRequestsApi.listPage({
          ...(hasEmp ? { employee_id: empId } : {}),
          ...(leaveTab === 'All' ? {} : { status: leaveTab }),
          page: page + 1,
          per_page: perPage,
          with_counts: true,
          with_pending: true,
          ...(search ? { search } : {}),
          ...(sort ? { sort: sort.id, dir: sort.desc ? 'desc' : 'asc' } : {}),
        }),
        hasEmp ? employeeBalancesApi.fetch(empId, selectedYear) : Promise.resolve(null),
      ]);
      setRequests(reqs.data);
      setTotal(reqs.total);
      setPendingRows(reqs.pending);
      if (reqs.counts) {
        setCounts({
          All:       Number(reqs.counts.All ?? 0),
          Pending:   Number(reqs.counts.Pending ?? 0),
          Approved:  Number(reqs.counts.Approved ?? 0),
          Rejected:  Number(reqs.counts.Rejected ?? 0),
          Cancelled: Number(reqs.counts.Cancelled ?? 0),
        });
      }
      setBalances(bal);
    } catch (err) {
      console.warn('[LeaveSummaryPanel] load failed', err);
    } finally {
      setLoading(false);
    }
  }, [employeeId, selectedYear, leaveTab, page, perPage, search, sort]);

  useEffect(() => { refetch(); }, [refetch]);

  /* All three come from the server now — counting or filtering `requests` here
     would only ever describe the page on screen. */
  const pending       = pendingRows;
  const leaveCounts   = counts;
  const shownRequests = requests;
  /* Leave History columns for the shared DataTable — paging, sorting and the
     footer are the component's own, so there's no local page state here. */
  const historyColumns: DataTableColumn<ApiLeaveRequest>[] = useMemo(() => [
    {
      header: 'Dates',
      id: 'dates',
      accessorFn: (r) => r.from_date ?? '',
      meta: { width: '24%' },
      cell: info => {
        const r = info.row.original;
        return <>{shortDate(r.from_date)} – {shortDate(r.to_date)}</>;
      },
    },
    {
      header: 'Leave Type',
      id: 'leave_type',
      accessorFn: (r) => r.leave_type?.name ?? '',
      meta: { width: '20%' },
      cell: info => <>{String(info.getValue() || '—')}</>,
    },
    {
      header: 'Days',
      accessorKey: 'days',
      meta: { width: '10%' },
      cell: info => <>{Number(info.getValue() ?? 0)}</>,
    },
    {
      header: 'Status',
      accessorKey: 'status',
      meta: { width: '16%' },
      cell: info => {
        const s = String(info.getValue() ?? '');
        return (
          <span
            /* Cancelled gets the NEUTRAL grey chip, not the amber pending one.
               (#133)
               Everything that wasn't Approved or Rejected fell through to
               'pending', so a cancelled request sat in Leave History wearing the
               amber "still waiting on someone" chip with the word Cancelled
               printed inside it — a closed request dressed as an open one, which
               is the pending-style marker on the report. The `--neutral` class
               was already defined for exactly this and had no user.
               Explicit per status, with neutral (not pending) as the fallback:
               an unrecognised status is an unknown, and guessing "waiting" about
               it is the mistake this had in the first place. */
            className={`rec-pill leave-status-badge leave-status-badge--${
              s === 'Approved' ? 'approved'
                : s === 'Rejected' ? 'rejected'
                : s === 'Pending' ? 'pending'
                : 'neutral'
            }`}
            style={{ fontSize: 11 }}
          >{s}</span>
        );
      },
    },
    {
      header: 'Approved By',
      id: 'approver',
      accessorFn: (r) => r.approver?.name ?? '',
      meta: { width: '30%', wrap: true },
      cell: info => <span className="text-muted">{String(info.getValue() || '—')}</span>,
    },
  ], []);

  const openApprovers = async (requestId: number) => {
    setApproversFor(requestId);
    try {
      const list = await leaveRequestsApi.approvers(requestId);
      setApproversList(list);
    } catch (err) {
      console.warn('[LeaveSummaryPanel] approvers fetch failed', err);
      setApproversList([]);
    }
  };

  const cancel = async (requestId: number) => {
    const ok = await confirm({
      title: 'Cancel leave request?',
      message: 'This will withdraw the request. This cannot be undone.',
      tone: 'danger',
      confirmLabel: 'Yes, cancel it',
      cancelLabel: 'Keep request',
    });
    if (!ok) return;
    // The cancel POST plus the refetch that follows it take long enough that
    // the row would otherwise sit there unchanged, still showing "Pending",
    // as if the click had done nothing (QA #95). Mark the row busy for the
    // whole round trip: its X turns into a spinner and stops accepting
    // repeat clicks until the refreshed list has rendered.
    setCancellingId(requestId);
    try {
      await leaveRequestsApi.cancel(requestId);
      await refetch();
      toast.success('Leave request cancelled', 'Your leave request has been withdrawn.');
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Cancel failed';
      toast.error('Could not cancel', msg);
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="leave-summary-panel lsp-surface mb-4" style={{ border: '1px solid var(--vz-border-color)', borderRadius: 14, padding: 18, boxShadow: '0 1px 2px rgba(15,23,42,0.04), 0 4px 14px rgba(15,23,42,0.05)' }}>
      {/* The cancel POST plus its refetch is a blocking write, so it gets the
          same veil as the rest of the module (QA #164). */}
      {cancellingId !== null && <FullPageLoader label="Cancelling leave request…" />}
      {/* Status pill tints. Light mode keeps the original pastel chips; the
          dark-mode overrides (which out-rank the inline-free class colours via
          !important) swap to deep tints so the badges don't wash out to bright
          chips on the dark table — same treatment as the expense-claims table. */}
      <style>{`
        .leave-status-badge--approved { background: #d1fae5; color: #065f46; }
        .leave-status-badge--rejected { background: #fee2e2; color: #b91c1c; }
        .leave-status-badge--pending  { background: #fef3c7; color: #a16207; }
        .leave-status-badge--waiting  { background: #ede9fe; color: #5a3fd1; }
        .leave-status-badge--neutral  { background: #f3f4f6; color: #6b7280; }
        [data-bs-theme="dark"] .leave-status-badge--approved { background: #0c2e1d !important; color: #4ade80 !important; }
        [data-bs-theme="dark"] .leave-status-badge--rejected { background: #3a0e1e !important; color: #f9a8d4 !important; }
        [data-bs-theme="dark"] .leave-status-badge--pending  { background: #3a2a08 !important; color: #fbbf24 !important; }
        [data-bs-theme="dark"] .leave-status-badge--waiting  { background: #2a1d5c !important; color: #c4b5fd !important; }
        [data-bs-theme="dark"] .leave-status-badge--neutral  { background: rgba(255,255,255,0.08) !important; color: #cbd5e1 !important; }
        /* Every dark rule in this panel answers to BOTH theme attributes: the
           badge rules above were bound to [data-bs-theme] alone, so under the
           [data-layout-mode="dark"] variant none of them matched. (CBC #13) */
        [data-layout-mode="dark"] .leave-status-badge--approved { background: #0c2e1d !important; color: #4ade80 !important; }
        [data-layout-mode="dark"] .leave-status-badge--rejected { background: #3a0e1e !important; color: #f9a8d4 !important; }
        [data-layout-mode="dark"] .leave-status-badge--pending  { background: #3a2a08 !important; color: #fbbf24 !important; }
        [data-layout-mode="dark"] .leave-status-badge--waiting  { background: #2a1d5c !important; color: #c4b5fd !important; }
        [data-layout-mode="dark"] .leave-status-badge--neutral  { background: rgba(255,255,255,0.08) !important; color: #cbd5e1 !important; }

        /* Paid / Unpaid chip on each balance card. */
        /* THE PANEL SURFACE. (CBC #13, second attempt)
           These were inline var(--vz-card-bg, #ffffff). That token is a
           BOOTSTRAP COMPONENT variable — the built CSS defines it inside
           .card and nowhere else, never on :root — and the employee profile
           is a fullscreen overlay with no card ancestor, so every one of these
           surfaces resolved to the #ffffff FALLBACK and the tab stayed white in
           dark mode. The give-away was in the report itself: the one box that
           did go dark uses var(--vz-secondary-bg), which IS global.
           Explicit values, keyed to both theme attributes, same as the
           signed-document viewer and the Documentation page. */
        .lsp-surface { background: #ffffff; }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-surface { background: #222831; }

        .lsp-chip { font-size: 9.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; padding: 2px 7px; border-radius: 999px; white-space: nowrap; }
        .lsp-chip--unpaid { background: #fdf3d6; color: #a06f00; border: 1px solid #f0d990; }
        .lsp-chip--paid   { background: #d6f4e3; color: #108548; border: 1px solid #a7e3c4; }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-chip--unpaid { background: rgba(160,111,0,0.22); color: #fcd34d; border-color: rgba(240,217,144,0.35); }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-chip--paid   { background: rgba(16,133,72,0.22); color: #6ee7b7; border-color: rgba(167,227,196,0.35); }

        /* Avatar circle behind the pending-request icon — was an inline
           #ece6ff, a lilac disc on the dark card. */
        /* Violet accent used by the tab's icon and its inline links. #5a3fd1
           is a deep violet — fine on white, near-invisible on the dark card. */
        /* View Approvers chip (QA 200): an outlined pill, not a bare
           underlined link, legible in both themes. */
        .lsp-view-approvers { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 12px; margin-top: 2px; border-radius: 999px; font-size: 12px; font-weight: 600; color: #5a3fd1; background: rgba(124,92,252,0.10); border: 1px solid rgba(124,92,252,0.30); cursor: pointer; transition: background .15s ease, border-color .15s ease; }
        .lsp-view-approvers:hover { background: rgba(124,92,252,0.18); border-color: rgba(124,92,252,0.50); }
        .lsp-view-approvers i { font-size: 13px; }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-view-approvers { color: #c4b5fd; background: rgba(167,139,250,0.14); border-color: rgba(167,139,250,0.34); }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-view-approvers:hover { background: rgba(167,139,250,0.22); border-color: rgba(167,139,250,0.50); }
        .lsp-accent { color: #5a3fd1; }
        .lsp-danger { color: #dc2626; }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-danger { color: #fca5a5; }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-accent { color: #c4b5fd; }

        .lsp-txn--credit { background: #d1fae5; color: #065f46; }
        .lsp-txn--debit  { background: #fee2e2; color: #b91c1c; }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-txn--credit { background: rgba(16,185,129,0.18) !important; color: #6ee7b7 !important; }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-txn--debit  { background: rgba(239,68,68,0.18) !important;  color: #fca5a5 !important; }

        .lsp-avatar { background: #ece6ff; }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lsp-avatar { background: rgba(124,92,252,0.22); }
      `}</style>
      {/* The module's card header — same .att-logs-card / .att-logs-headbar
          row as Payroll, Expense and Evidence Vault, with the page action on
          its right. Was a bare 16px <h5> on the page background. */}
      <div className="att-logs-card lsp-headcard mb-3">
        <div className="att-logs-headbar px-3 py-2">
        <div className="d-flex align-items-center gap-3 min-w-0">
          <span className="att-logs-headbar-icon"><i className="ri-calendar-check-line" /></span>
          <div className="min-w-0">
            <div className="att-logs-headbar-title">Leave</div>
            <div className="att-logs-headbar-sub">Balances, pending requests and history</div>
          </div>
        </div>
        {canRequest && (
          /* Still rendered (not hidden) while on probation — clicking it
             explains WHY leave isn't available, which is more useful than a
             button that silently vanishes. */
          <button
            type="button"
            className="rec-btn-primary"
            onClick={() => {
              if (onProbation) {
                toast.info('On probation', probationLeaveMessage(probationEndDate));
                return;
              }
              setShowRequest(true);
            }}
            title={onProbation ? probationLeaveMessage(probationEndDate) : undefined}
          >
            <i className="ri-add-line" />Request Leave
          </button>
        )}
        </div>
      </div>

      <div className="mb-3">
        <h6 className="fw-bold mb-2 ep-sec-head">Pending leave requests</h6>
        {loading ? (
          <div className="d-flex flex-column gap-2">
            {[0, 1].map(i => (
              <div
                key={i}
                className="d-flex align-items-center gap-3 p-3 lsp-surface"
                style={{ border: '1px solid var(--vz-border-color)', borderRadius: 12 }}
              >
                <Shimmer width={44} height={44} radius={999} />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12, flex: 1, minWidth: 0 }}>
                  {[0, 1, 2, 3].map(j => (
                    <div key={j} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <Shimmer height={9} width="55%" />
                      <Shimmer height={13} width="80%" />
                    </div>
                  ))}
                </div>
                <Shimmer width={20} height={20} radius={999} />
              </div>
            ))}
          </div>
        ) : pending.length === 0 ? (
          <div className="text-muted text-center py-4" style={{ background: 'var(--vz-secondary-bg)', borderRadius: 12, fontSize: 13 }}>
            <i className="ri-flight-takeoff-line me-1" /> No pending requests
          </div>
        ) : pending.map(r => (
          <div
            key={r.id}
            className="lsp-request-card lsp-surface p-3 mb-2"
            style={{ border: '1px solid var(--vz-border-color)', borderRadius: 12, cursor: 'pointer' }}
            onClick={() => setDetailsRequestId(r.id)}
          >
            <div className="d-flex align-items-center gap-3">
              <span className="d-inline-flex align-items-center justify-content-center rounded-circle flex-shrink-0 lsp-avatar" style={{ width: 44, height: 44 }}>
                <i className="ri-flight-takeoff-line lsp-accent" style={{ fontSize: 20 }} />
              </span>
              <div className="d-grid gap-1" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr', flex: 1, minWidth: 0 }}>
                <div>
                  <div className="text-muted" style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: 0.5 }}>PAST LEAVE</div>
                  <div style={{ fontSize: 13 }}>
                    {shortDate(r.from_date)} – {shortDate(r.to_date)}
                    <span className="text-muted ms-1">({Number(r.days)} {Number(r.days) === 1 ? 'day' : 'days'})</span>
                  </div>
                </div>
                <div>
                  <div className="text-muted" style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: 0.5 }}>LEAVE TYPE</div>
                  <div style={{ fontSize: 13 }}>{r.leave_type?.name ?? '—'}</div>
                </div>
                <div>
                  <div className="text-muted" style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: 0.5 }}>REQUESTED ON</div>
                  <div style={{ fontSize: 13 }}>{fmtDate(r.created_at)}</div>
                </div>
                <div>
                  <div className="text-muted" style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: 0.5 }}>STATUS</div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>Pending</div>
                  <button
                    type="button"
                    /* A visible chip, not a bare underlined link that reads as
                       body text and is easy to miss (QA 200). */
                    className="lsp-view-approvers"
                    onClick={(e) => { e.stopPropagation(); openApprovers(r.id); }}
                  >
                    <i className="ri-group-line" /> View Approvers
                  </button>
                </div>
              </div>
              <button
                type="button"
                /* Palette on a class — #dc2626 is a mid red that goes muddy
                   against the dark card. (CBC #13) */
                className="btn btn-link p-0 lsp-danger"
                style={{ fontSize: 12 }}
                onClick={(e) => { e.stopPropagation(); cancel(r.id); }}
                disabled={cancellingId === r.id}
                title={cancellingId === r.id ? 'Cancelling…' : 'Cancel request'}
              >
                <i
                  className={cancellingId === r.id ? 'ri-loader-4-line ri-spin' : 'ri-close-circle-line'}
                  style={{ fontSize: 20 }}
                />
              </button>
            </div>

            {/* Inside the card, under the row. overflowWrap: anywhere because a
                note can be one unbroken string with no spaces to break at —
                which is what pushed the page sideways (QA #118). */}
            {r.reason && (
              <div
                className="text-muted mt-2 pt-2"
                style={{
                  fontSize: 12,
                  borderTop: '1px dashed var(--vz-border-color)',
                  overflowWrap: 'anywhere',
                  wordBreak: 'break-word',
                  whiteSpace: 'pre-wrap',
                }}
              >
                <strong>Leave Note:</strong> {r.reason}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="mb-3">
        <div className="d-flex align-items-center justify-content-between mb-2">
          <h6 className="fw-bold mb-0 ep-sec-head">Leave Balances</h6>
          {(balances?.years?.length ?? 0) > 0 && (
            <MasterSelect
              value={String(selectedYear ?? balances?.year ?? '')}
              options={(balances?.years ?? []).map(y => ({ value: String(y), label: String(y) }))}
              onChange={v => setSelectedYear(Number(v))}
              fitWidth
            />
          )}
        </div>
        {loading ? (
          <div className="d-flex gap-3 flex-wrap">
            {[0, 1, 2].map(i => (
              <div key={i} className="flex-grow-1 lsp-surface" style={{ minWidth: 240, border: '1px solid var(--vz-border-color)', borderRadius: 14, padding: 18, boxShadow: '0 1px 2px rgba(15,23,42,0.04), 0 6px 18px rgba(15,23,42,0.08)' }}>
                <div className="d-flex justify-content-between align-items-start mb-2">
                  <Shimmer height={14} width={90} />
                  <Shimmer height={10} width={60} />
                </div>
                <div className="d-flex justify-content-center my-2">
                  <Shimmer width={140} height={140} radius={999} />
                </div>
                <div className="d-flex justify-content-between mt-3 pt-2" style={{ borderTop: '1px solid var(--vz-border-color)' }}>
                  {[0, 1, 2].map(j => (
                    <div key={j} style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
                      <Shimmer height={9} width={60} />
                      <Shimmer height={13} width={50} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : !balances || balances.types.length === 0 ? (
          <div className="text-muted text-center py-4" style={{ background: 'var(--vz-secondary-bg)', borderRadius: 12, fontSize: 13 }}>
            {balances?.employee?.plan_id == null
              ? 'No leave plan assigned. Ask HR to add you to a plan.'
              : 'No leave types configured on your plan yet.'}
          </div>
        ) : (
          <div className="d-flex gap-3 flex-wrap">
            {balances.types.map(t => {
              const tone = toneFor(t);
              const total = t.unlimited ? null : roundDays(t.quota);
              const available = t.unlimited ? null : roundDays(t.available ?? 0);
              // Total allowance = yearly quota + any extra/overdraft days. Shown
              // inside the donut so the circle reads "available of total".
              const totalAllowance = t.unlimited ? null : roundDays(t.quota + (t.extra ?? 0));
              const pct = !t.unlimited && t.quota > 0 ? Math.min(100, ((t.used / t.quota) * 100)) : 0;
              return (
                <div key={t.leave_type_id} className="lsp-balance-card lsp-surface flex-grow-1" style={{ minWidth: 240, border: '1px solid var(--vz-border-color)', borderRadius: 14, padding: 18, boxShadow: '0 1px 2px rgba(15,23,42,0.04), 0 6px 18px rgba(15,23,42,0.08)' }}>
                  <div className="d-flex justify-content-between align-items-start mb-2">
                    {/* Paid / Unpaid sits with the name. (#129)
                        The card showed the type and the day counts but never
                        whether those days are PAID — the one thing that decides
                        what taking them costs the employee. The API has always
                        sent `paid_unpaid` (LeavePlanController); nothing
                        rendered it. Unpaid is tinted amber because it is the
                        answer that changes a decision; Paid stays neutral
                        green. Omitted entirely when the master has no value,
                        rather than guessing "Paid". */}
                    <div className="d-flex align-items-center gap-2 flex-wrap" style={{ minWidth: 0 }}>
                      <h6 className="fw-bold mb-0" style={{ fontSize: 14 }}>{t.name}</h6>
                      {t.paid_unpaid && (
                        <span
                          title={t.paid_unpaid === 'Unpaid'
                            ? 'Days taken under this type are not paid — they are deducted as loss of pay.'
                            : 'Days taken under this type are paid.'}
                          /* Palette lives in .lsp-chip-* below — it was inline,
                             which no dark rule could override. */
                          className={`lsp-chip ${t.paid_unpaid === 'Unpaid' ? 'lsp-chip--unpaid' : 'lsp-chip--paid'}`}
                        >
                          {t.paid_unpaid}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-link p-0 lsp-accent" style={{ fontSize: 12, textDecoration: 'underline' }}
                      onClick={() => setDetailsType(t)}
                    >
                      View details
                    </button>
                  </div>
                  <div className="d-flex justify-content-center my-2">
                    <Donut size={140} stroke={14} percent={pct} ring={tone.ring} track={darkTheme ? DARK_DONUT_TRACK : tone.track}>
                      {t.unlimited ? (
                        <>
                          <div className="fw-bold" style={{ fontSize: 14 }}>Unlimited</div>
                        </>
                      ) : (
                        <>
                          <div className="fw-bold" style={{ fontSize: 18 }}>{available} {available === 1 ? 'Day' : 'Days'}</div>
                          <div className="text-muted" style={{ fontSize: 11 }}>Available</div>
                          <div className="text-muted" style={{ fontSize: 9.5, marginTop: 2, fontWeight: 600, letterSpacing: 0.2 }}>
                            of {fmtDays(totalAllowance)} {roundDays(totalAllowance) === 1 ? 'day' : 'days'}
                          </div>
                        </>
                      )}
                    </Donut>
                  </div>
                  <div className="d-flex justify-content-between mt-3 pt-2" style={{ borderTop: '1px solid var(--vz-border-color)' }}>
                    <div>
                      <div className="text-muted" style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: 0.4 }}>AVAILABLE</div>
                      <div className="fw-semibold" style={{ fontSize: 13 }}>
                        {t.unlimited
                          ? <span style={{ fontSize: 22, lineHeight: 1, verticalAlign: 'middle' }}>∞</span>
                          : <>{available} {available === 1 ? 'day' : 'days'}</>}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted" style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: 0.4 }}>CONSUMED</div>
                      <div className="fw-semibold" style={{ fontSize: 13 }}>{fmtDays(t.used)} {roundDays(t.used) === 1 ? 'day' : 'days'}</div>
                    </div>
                    <div>
                      <div className="text-muted" style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: 0.4 }}>ANNUAL QUOTA</div>
                      <div className="fw-semibold" style={{ fontSize: 13 }}>
                        {t.unlimited
                          ? <span style={{ fontSize: 22, lineHeight: 1, verticalAlign: 'middle' }}>∞</span>
                          : <>{total} {total === 1 ? 'day' : 'days'}</>}
                      </div>
                    </div>
                  </div>
                  {/* Extra-leave breakdown — only when the plan grants an
                      overdraft. The extra is an allowance beyond the accrued
                      quota (yearly + extra = total), shown for visibility; it
                      does not change Available / Consumed above. */}
                  {!t.unlimited && t.extra > 0 && (
                    <div
                      className="mt-3 pt-2 d-flex align-items-center justify-content-between flex-wrap gap-1"
                      style={{ borderTop: '1px dashed var(--vz-border-color)' }}
                    >
                      <span className="text-muted" style={{ fontSize: 11.5 }}>
                        {fmtDays(t.quota)} yearly <span className="fw-semibold" style={{ color: tone.ring }}>+ {fmtDays(t.extra)} extra</span>
                      </span>
                      <span className="fw-semibold" style={{ fontSize: 12 }}>
                        Total allowance: {fmtDays(t.quota + t.extra)} {roundDays(t.quota + t.extra) === 1 ? 'day' : 'days'}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <h6 className="fw-bold mb-2 ep-sec-head">Leave Requests</h6>
        {/* Shared DataTable — same component as Holidays, Hiring Requests and
            the rest of HRMS, so the header band, sortable columns and the
            "Showing X–Y of Z / Rows per page" footer match everywhere. */}
        <DataTable
          data={shownRequests}
          columns={historyColumns}
          loading={loading}
          accent="violet"
          /* SR NO, which every other list in the module shows (QA 175). */
          serial
          /* Status tabs like the Leave module. They run over ALL requests, so
             Pending appears here — it used to be filtered out and shown
             nowhere. */
          tabs={[
            { key: 'All',       label: 'All Leaves', icon: 'ri-stack-line',           count: leaveCounts.All },
            { key: 'Pending',   label: 'Pending',    icon: 'ri-time-line',            count: leaveCounts.Pending },
            { key: 'Approved',  label: 'Approved',   icon: 'ri-checkbox-circle-line', count: leaveCounts.Approved },
            { key: 'Rejected',  label: 'Rejected',   icon: 'ri-close-circle-line',    count: leaveCounts.Rejected },
            { key: 'Cancelled', label: 'Cancelled',  icon: 'ri-forbid-line',          count: leaveCounts.Cancelled },
          ]}
          activeTab={leaveTab}
          onTabChange={k => setLeaveTab(k as typeof leaveTab)}
          /* .ep-hero, not .hr-cstrip, so the HRMS skin has to be named —
             without it the base skin's solid accent header band shows. */
          className="hr-dt"
          pageSize={perPage}
          /* Paging, search and sort are all the server's — see the comment on
             `requests` above. DataTable resets to page 0 itself when the tab or
             the search text changes. */
          serverPagination={{
            total,
            pageIndex: page,
            onPageChange: setPage,
            onPageSizeChange: setPerPage,
            onSortChange: s => setSort(s[0] ? { id: s[0].id, desc: s[0].desc } : null),
          }}
          searchValue={search}
          onSearchChange={setSearch}
          minWidth={720}
          onRowClick={(r) => setDetailsRequestId(r.id)}
          emptyMessage="No leave requests to show."
        />
      </div>

      {/* Standard app modal chrome — same gradient header, rounded corners and
          white close button used by the master Audit / Employee-Tree modals, so
          these popups match the rest of the app (QA #90, #97). Lives at the
          panel root rather than inside one modal: both the Approver chain and
          the Leave details popups use it, and a <style> nested inside a
          reactstrap Modal only exists while THAT modal is open. */}
      <style>{`
        .lrd-modal {
          border-radius: 16px !important;
          overflow: hidden;
          border: 0;
          box-shadow: 0 25px 60px rgba(15,23,42,0.25);
        }
        .lrd-modal-header {
          padding: 18px 22px;
          background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 60%, #a855f7 100%);
          border-bottom: 0;
        }
        .lrd-modal-title { color: #fff !important; letter-spacing: 0.01em; font-size: 16px; }
        .lrd-modal-sub   { color: rgba(255,255,255,0.85) !important; font-size: 12px; }
        .lrd-modal-icon {
          display: inline-flex; align-items: center; justify-content: center;
          width: 40px; height: 40px; border-radius: 10px; flex-shrink: 0;
          background: rgba(255,255,255,0.20); color: #fff;
          box-shadow: inset 0 1px 0 rgba(255,255,255,0.18);
        }
        .lrd-modal-icon i { font-size: 18px; line-height: 1; }
        .lrd-modal-close {
          width: 30px; height: 30px; border-radius: 8px; border: 0;
          background: rgba(255,255,255,0.18); color: #fff; cursor: pointer;
          flex-shrink: 0; display: inline-flex; align-items: center;
          justify-content: center; transition: background 0.15s ease;
        }
        .lrd-modal-close:hover { background: rgba(255,255,255,0.30); }
        .lrd-modal-close i { font-size: 16px; line-height: 1; }
        .lrd-modal-body { background: #fff; }
        :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .lrd-modal-body { background: #222831; }
      `}</style>

      <Modal
        isOpen={approversFor !== null}
        toggle={() => setApproversFor(null)}
        centered
        zIndex={2100}
        modalClassName="ep-leave-modal"
        backdropClassName="ep-leave-backdrop"
        contentClassName="lrd-modal"
      >
        <div className="lrd-modal-header">
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-3 min-w-0">
              <span className="lrd-modal-icon"><i className="ri-user-follow-line" /></span>
              <div className="min-w-0">
                <h5 className="mb-0 fw-bold lrd-modal-title">Approver chain</h5>
                <small className="lrd-modal-sub">Who signs off on this leave request, in order</small>
              </div>
            </div>
            <button type="button" className="lrd-modal-close" onClick={() => setApproversFor(null)} aria-label="Close">
              <i className="ri-close-line" />
            </button>
          </div>
        </div>
        <ModalBody className="lrd-modal-body px-4 py-3">
          {approversList.length === 0 ? (
            <div className="text-muted" style={{ fontSize: 12 }}>No approvers configured for this request.</div>
          ) : (
            <ol className="ps-3 mb-0">
              {approversList.map((a, i) => {
                const variant = a.status === 'Approved' ? 'approved'
                  : a.status === 'Rejected' ? 'rejected'
                  : a.is_current ? 'waiting' : 'neutral';
                return (
                  <li key={i} style={{ fontSize: 12.5, marginBottom: 8 }}>
                    <div className="d-flex align-items-center gap-2">
                      <strong>{a.role.toUpperCase()}</strong>
                      <span
                        className={`rec-pill leave-status-badge leave-status-badge--${variant}`}
                        style={{ fontSize: 10 }}
                      >
                        {a.is_current && a.status === 'Pending' ? 'WAITING' : a.status.toUpperCase()}
                      </span>
                    </div>
                    <div>{a.name}</div>
                    {a.email && <div className="text-muted" style={{ fontSize: 11 }}>{a.email}</div>}
                    {a.comment && <div className="text-muted" style={{ fontSize: 11, fontStyle: 'italic' }}>"{a.comment}"</div>}
                  </li>
                );
              })}
            </ol>
          )}
        </ModalBody>
      </Modal>

      <RequestLeaveModal
        isOpen={showRequest}
        employeeId={employeeId}
        onClose={() => setShowRequest(false)}
        onSubmitted={refetch}
      />

      <LeaveRequestDetailsModal
        isOpen={detailsRequestId !== null}
        requestId={detailsRequestId}
        onClose={() => setDetailsRequestId(null)}
      />

      <Modal
        isOpen={detailsType !== null}
        toggle={() => setDetailsType(null)}
        centered
        size="lg"
        zIndex={2100}
        modalClassName="ep-leave-modal"
        backdropClassName="ep-leave-backdrop"
        contentClassName="lrd-modal"
      >
        <div className="lrd-modal-header">
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-3 min-w-0">
              <span className="lrd-modal-icon"><i className="ri-calendar-line" /></span>
              <div className="min-w-0">
                <h5 className="mb-0 fw-bold lrd-modal-title">Leave details</h5>
                <small className="lrd-modal-sub">
                  {detailsType ? `Transaction ledger for ${detailsType.name}` : 'Transaction ledger'}
                </small>
              </div>
            </div>
            <button type="button" className="lrd-modal-close" onClick={() => setDetailsType(null)} aria-label="Close">
              <i className="ri-close-line" />
            </button>
          </div>
        </div>
        <ModalBody className="p-4 lrd-modal-body">
          {detailsType && (
            <>
              <div style={{ border: '1px solid var(--vz-border-color)', borderRadius: 10, overflow: 'hidden' }}>
                <table className="table mb-0" style={{ fontSize: 13 }}>
                  <thead style={{ background: 'var(--vz-secondary-bg)' }}>
                    <tr>
                      <th style={{ padding: '10px 14px' }}>Transaction date</th>
                      <th style={{ padding: '10px 14px' }}>Change</th>
                      <th style={{ padding: '10px 14px' }}>Balance</th>
                      <th style={{ padding: '10px 14px' }}>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detailsType.transactions.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="text-muted text-center" style={{ padding: '24px' }}>
                          No transactions yet for this leave type.
                        </td>
                      </tr>
                    ) : detailsType.transactions.map((tx, i) => (
                      <tr key={i}>
                        <td style={{ padding: '10px 14px' }}>{tx.date}</td>
                        <td style={{ padding: '10px 14px' }}>
                          {/* Credit / debit pill — palette lives in .lsp-txn-*
                              so the dark rules can repaint it; inline colours
                              stayed light-on-light in dark mode. (CBC #13) */}
                          <span
                            className={`rec-pill lsp-txn ${tx.change.startsWith('+') ? 'lsp-txn--credit' : 'lsp-txn--debit'}`}
                            style={{ fontSize: 11 }}
                          >{tx.change}</span>
                        </td>
                        <td style={{ padding: '10px 14px' }}>{fmtDays(tx.balance)}</td>
                        <td style={{ padding: '10px 14px' }} className="text-muted">{tx.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </ModalBody>
      </Modal>
    </div>
  );
}

function Donut({ size, stroke, percent, ring, track, children }: {
  size: number;
  stroke: number;
  percent: number;
  ring: string;
  track: string;
  children: React.ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (percent / 100) * c;
  return (
    <div className="position-relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r}
          fill="none" stroke={ring} strokeWidth={stroke}
          strokeDasharray={`${dash} ${c - dash}`} strokeLinecap="round"
        />
      </svg>
      <div className="position-absolute top-50 start-50 translate-middle text-center">
        {children}
      </div>
    </div>
  );
}
