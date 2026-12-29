import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardBody, Col, Row } from 'reactstrap';
import api from '../api';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { useConfirm } from '../contexts/ConfirmContext';
import { ShimmerTableRows, Shimmer } from '../components/ui/Shimmer';
import DataTable, { type DataTableColumn } from '../components/ui/DataTable';
import TableFooter from '../components/ui/TableFooter';
import SignaturePad, { consentLabel } from '../components/ui/SignaturePad';

import ExpenseSettlementModal from '../components/ExpenseSettlementModal';
import HeaderFooterPanel, {
  DEFAULT_HEADER, DEFAULT_FOOTER,
  type HeaderConfig, type FooterConfig,
} from './hrms/doc-templates/HeaderFooterPanel';
import { leaveRequestsApi, ApiLeaveRequest } from './hrms/leavePlansApi';
import PoApprovalInboxSection from './p2p/purchase-management/order/gst-approval/PoApprovalInboxSection';
import { poApprovalApi } from './p2p/purchase-management/order/api/po-api';
import '../../css/recruitment.css';
import './Inbox.css';
import ComingSoon from '../components/ui/ComingSoon';

type SignerState = {
  index: number; role_name: string; action: string; days: number;
  user_id: number | null; name: string;
  status: 'Pending' | 'Done' | 'Rejected' | 'Skipped';
  acted_at: string | null; signed_name: string | null; note: string | null;
};

interface SignatureRun {
  id: number;
  code: string | null;
  status: 'Pending' | 'In Progress' | 'Completed' | 'Rejected' | 'Cancelled';
  template_id: number;
  template?: { id: number; code: string; name: string; doc_type: string | null } | null;
  employee_id: number;
  employee?: {
    id: number; display_name: string | null; first_name: string | null; last_name: string | null;
    emp_code: string | null; department?: { id: number; name: string } | null;
  } | null;
  content_html: string | null;
  header_config: HeaderConfig | null;
  footer_config: FooterConfig | null;
  signers: SignerState[];
  current_index: number;
  audit_log?: AuditEvent[];
  created_at: string;
}
type AuditEvent = {
  at: string;
  actor_id: number | null;
  actor_name: string;
  action: string;
  message: string;
  signer_index?: number;
};
function latestReminder(run: SignatureRun): AuditEvent | null {
  const hits = (run.audit_log || []).filter(
    e => e.action === 'reminded' && (e.signer_index ?? -1) === run.current_index,
  );
  if (hits.length === 0) return null;
  return hits.reduce((a, b) => (a.at >= b.at ? a : b));
}

function hexA(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const n = parseInt(f, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/* The Inbox with nothing in it for this person: the shared ComingSoon panel
   (the dashboards' placeholder - soft colour in the corners, the wave mesh,
   the accent bar, the gradient line), so an empty Inbox reads as a finished
   screen and not a small card on a grey page. No logo: this is a state of the
   user's own inbox, not the product announcing a module.

   It fills what is left of the window above the footer. That height is
   measured, not a fixed calc: the header strip and the tab card above it wrap
   to different heights on narrow screens, and a panel taller than the space
   gives the page a scrollbar with nothing to scroll. */
function InboxBlank({ history }: { history: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number>();
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      const footer = document.querySelector('footer.footer') as HTMLElement | null;
      const reserve = footer && footer.offsetHeight > 0 ? footer.offsetHeight + 16 : 16;
      setH(Math.max(320, Math.floor(window.innerHeight - el.getBoundingClientRect().top - reserve)));
    };
    measure();
    const t = window.setTimeout(measure, 150);
    window.addEventListener('resize', measure);
    return () => { window.clearTimeout(t); window.removeEventListener('resize', measure); };
  }, []);
  return (
    <div ref={ref} style={{ ['--ib-blank-h' as any]: h ? `${h}px` : undefined }}>
      <ComingSoon
        className="ib-blank"
        logo={null}
        tagline="Inbox"
        title={history ? 'No notifications found' : 'No new notifications'}
        status={history ? 'Nothing here yet' : "You're all caught up"}
        subtitle={history
          ? 'Requests and documents you act on will be listed here.'
          : 'Approvals, claims and documents that need you will appear here.'}
      />
    </div>
  );
}

export default function Inbox() {
  const { user } = useAuth();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const navigate = useNavigate();

  const [rows, setRows] = useState<SignatureRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'new' | 'updated'>('new');
  const [poNewCount, setPoNewCount] = useState(0);
  const [poHistCount, setPoHistCount] = useState(0);
  const canSeePo = !!user?.client_id && (user?.user_type === 'super_admin'
    || !!user?.permissions?.['p2p.order']?.can_view);
  useEffect(() => {
    if (!canSeePo) return;
    poApprovalApi.inbox({ history: true, per_page: 1 })
      .then((res) => setPoHistCount(res.meta?.total ?? res.rows.length))
      .catch(() => {});
  }, [canSeePo]);
  const [leaveRows, setLeaveRows] = useState<ApiLeaveRequest[]>([]);
  const [leaveLoading, setLeaveLoading] = useState(true);
  const [leaveActing, setLeaveActing] = useState<{ id: number; verdict: 'approve' | 'reject' } | null>(null);
  const [leaveComment, setLeaveComment] = useState<Record<number, string>>({});
  const [leaveReviewId, setLeaveReviewId] = useState<number | null>(null);
  const [leaveReviewVerdict, setLeaveReviewVerdict] = useState<'approve' | 'reject' | null>(null);
  const openLeaveReview = (id: number, verdict: 'approve' | 'reject' | null = null) => {
    setLeaveReviewVerdict(verdict);
    setLeaveReviewId(id);
  };

  const fmtD = (d: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  const StatusPill = ({ ok, label }: { ok: boolean; label: string }) => (
    <span className={`ib-status-pill ${ok ? 'ib-status-pill--ok' : 'ib-status-pill--bad'}`}>
      <i className={ok ? 'ri-checkbox-circle-line me-1' : 'ri-close-circle-line me-1'} />{label}
    </span>
  );

  const histDocColumns = useMemo<DataTableColumn<SignatureRun>[]>(() => [
    {
      header: 'Document', id: 'document',
      accessorFn: (r) => `${r.template?.name ?? ''} ${r.code ?? ''}`,
      meta: { width: '26%' },
      cell: info => {
        const r = info.row.original;
        return (
          <div className="min-w-0">
            <div className="ib-doc-name-cell text-truncate">{r.template?.name || '(template removed)'}</div>
            {r.code && <code className="inbox-code-pill ib-code-amber">{r.code}</code>}
          </div>
        );
      },
    },
    {
      header: 'Subject Employee', id: 'subject',
      accessorFn: (r) => `${r.employee?.display_name ?? ''} ${r.employee?.emp_code ?? ''}`,
      meta: { width: '24%' },
      cell: info => {
        const r = info.row.original;
        const empName = r.employee?.display_name?.trim()
          || `${r.employee?.first_name || ''} ${r.employee?.last_name || ''}`.trim()
          || r.employee?.emp_code
          || (r.employee ? '—' : 'Employee record removed');
        const initials = String(empName).split(/\s+/).filter(Boolean)
          .map(s => s[0]).join('').slice(0, 2).toUpperCase() || '?';
        return (
          <div className="d-flex align-items-center gap-2">
            <span className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0 ib-avatar ib-avatar--doc" style={{ width: 28, height: 28, fontSize: 10 }}>{initials}</span>
            <div className="min-w-0">
              <div className="ib-name text-truncate">{empName}</div>
              <div className="ib-sub-meta">
                {r.employee?.emp_code || '—'}
                {r.employee?.department?.name ? ` · ${r.employee.department.name}` : ''}
              </div>
            </div>
          </div>
        );
      },
    },
    {
      header: 'Your Action', id: 'my_action',
      accessorFn: (r) => r.signers.find(s => s.user_id === user?.id)?.status ?? '',
      meta: { width: '14%', align: 'center' },
      cell: info => {
        const r = info.row.original;
        const mine = r.signers.find(s => s.user_id === user?.id);
        if (!mine) return <span className="ib-sub-meta">Sent by you</span>;
        const rejected = mine.status === 'Rejected';
        const label = rejected ? 'Rejected'
          : mine.status !== 'Done' ? 'Not acted'
          : mine.action === 'Sign' ? 'Signed'
          : mine.action === 'Approve' ? 'Approved'
          : 'Acknowledged';
        return <StatusPill ok={!rejected && mine.status === 'Done'} label={label} />;
      },
    },
    {
      header: 'Decided On', id: 'decided',
      accessorFn: (r) => r.signers.find(s => s.user_id === user?.id)?.acted_at ?? r.created_at,
      meta: { width: '14%', align: 'center' },
      cell: info => {
        const r = info.row.original;
        const mine = r.signers.find(s => s.user_id === user?.id);
        return <span className="ib-cell-muted text-nowrap">{mine?.acted_at ? fmtD(mine.acted_at) : '—'}</span>;
      },
    },
    {
      header: 'Document Status', id: 'run_status', accessorFn: (r) => r.status,
      meta: { width: '12%', align: 'center' },
      cell: info => {
        const st = info.row.original.status;
        return <StatusPill ok={st === 'Completed'} label={st} />;
      },
    },
    {
      header: 'Action', id: 'view', enableSorting: false,
      meta: { width: '10%', align: 'center' },
      cell: info => (
        <div onClick={e => e.stopPropagation()}>
          <button type="button" onClick={() => setViewRun(info.row.original)}
            className="inbox-view-btn ib-view-btn">
            <i className="ri-eye-line me-1" />View
          </button>
        </div>
      ),
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [user?.id]);

  const docColumns = useMemo<DataTableColumn<SignatureRun>[]>(() => [
    {
      header: 'Document', id: 'document',
      accessorFn: (r) => `${r.template?.name ?? ''} ${r.code ?? ''}`,
      meta: { width: '22%' },
      cell: info => {
        const r = info.row.original;
        return (
          <div className="min-w-0">
            <div className="ib-doc-name-cell text-truncate">{r.template?.name || '(template removed)'}</div>
            {r.code && <code className="inbox-code-pill ib-code-amber">{r.code}</code>}
          </div>
        );
      },
    },
    {
      header: 'Subject Employee', id: 'subject',
      accessorFn: (r) => `${r.employee?.display_name ?? ''} ${r.employee?.emp_code ?? ''}`,
      meta: { width: '22%' },
      cell: info => {
        const r = info.row.original;
        const empName = r.employee?.display_name?.trim()
          || `${r.employee?.first_name || ''} ${r.employee?.last_name || ''}`.trim()
          || r.employee?.emp_code
          || (r.employee ? '—' : 'Employee record removed');
        const initials = String(empName).split(/\s+/).filter(Boolean).map(s => s[0]).join('').slice(0, 2).toUpperCase() || '?';
        return (
          <div className="d-flex align-items-center gap-2">
            <span className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0 ib-avatar ib-avatar--doc" style={{ width: 28, height: 28, fontSize: 10 }}>{initials}</span>
            <div className="min-w-0">
              <div className="ib-name text-truncate">{empName}</div>
              <div className="ib-sub-meta">
                {r.employee?.emp_code || '—'}
                {r.employee?.department?.name ? ` · ${r.employee.department.name}` : ''}
              </div>
            </div>
          </div>
        );
      },
    },
    {
      header: 'Action Requested', id: 'action_requested',
      accessorFn: (r) => r.signers[r.current_index]?.action ?? '',
      meta: { width: '14%', align: 'center' },
      cell: info => {
        const current = info.row.original.signers[info.row.original.current_index];
        const tone = current?.action === 'Sign' ? 'ib-action-pill--sign'
          : current?.action === 'Approve' ? 'ib-action-pill--approve'
          : 'ib-action-pill--other';
        return (
          <span className={`inbox-action-pill inbox-action-${current?.action || 'Other'} ib-action-pill ${tone}`}>
            {current?.action || '—'}
          </span>
        );
      },
    },
    {
      header: 'Step', id: 'step',
      accessorFn: (r) => r.current_index,
      meta: { width: '10%', align: 'center' },
      cell: info => {
        const r = info.row.original;
        return <span className="ib-step-cell">Step <strong>{r.current_index + 1}</strong> of {r.signers.length}</span>;
      },
    },
    {
      header: 'Received', id: 'received', accessorFn: (r) => r.created_at,
      meta: { width: '14%' },
      cell: info => <span className="ib-cell-muted text-nowrap">{new Date(info.row.original.created_at).toLocaleString()}</span>,
    },
    {
      header: 'Action', id: 'take_action', enableSorting: false,
      meta: { width: '18%', align: 'center' },
      cell: info => {
        const r = info.row.original;
        return (
          <div className="d-inline-flex gap-1 flex-wrap" onClick={e => e.stopPropagation()}>
            <button type="button" onClick={() => setViewRun(r)}
              title="Preview the document before deciding"
              className="inbox-view-btn ib-view-btn">
              <i className="ri-eye-line me-1" />View
            </button>
            <button type="button" onClick={() => openAction(r)} className="ib-decide-btn">
              <i className="ri-checkbox-circle-line me-1" />Review &amp; Decide
            </button>
          </div>
        );
      },
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], []);
  const fmtLeaveDate = (d: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  const leaveColumns = useMemo<DataTableColumn<ApiLeaveRequest>[]>(() => [
    {
      header: 'Employee', id: 'employee',
      accessorFn: (r) => r.employee?.display_name || `${r.employee?.first_name ?? ''} ${r.employee?.last_name ?? ''}`.trim(),
      meta: { width: '24%' },
      cell: info => {
        const r = info.row.original; const emp = r.employee;
        const empName = (emp?.display_name?.trim() || `${emp?.first_name ?? ''} ${emp?.last_name ?? ''}`.trim()) || '—';
        const initials = empName.split(/\s+/).filter(Boolean).map(s => s[0]).join('').slice(0, 2).toUpperCase() || '?';
        return (
          <div className="d-flex align-items-center gap-2">
            <span className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0 ib-avatar ib-avatar--leave" style={{ width: 28, height: 28, fontSize: 10 }}>{initials}</span>
            <div className="min-w-0">
              <div className="ib-name text-truncate">{empName}</div>
              <div className="ib-sub-meta">{emp?.emp_code || '—'}{emp?.department?.name ? ` · ${emp.department.name}` : ''}</div>
            </div>
          </div>
        );
      },
    },
    {
      header: 'Leave Type', id: 'leave_type', accessorFn: (r) => r.leave_type?.name ?? '',
      meta: { width: '14%', align: 'center' },
      cell: info => <span className="ib-pill-leave">{info.row.original.leave_type?.name || 'Leave'}</span>,
    },
    {
      header: 'Dates', id: 'dates', accessorFn: (r) => r.from_date ?? '', meta: { width: '16%' },
      cell: info => { const r = info.row.original; return <span className="ib-cell-muted text-nowrap">{fmtLeaveDate(r.from_date)} – {fmtLeaveDate(r.to_date)}</span>; },
    },
    {
      header: 'Days', accessorKey: 'days', meta: { width: '7%', align: 'center' },
      cell: info => <span className="fw-semibold">{Number(info.getValue())}</span>,
    },
    {
      header: 'Reason', id: 'reason', accessorFn: (r) => r.reason ?? '', meta: { width: '19%' },
      cell: info => <span className="ib-cell-reason ib-cell-muted d-inline-block" title={info.row.original.reason || ''}>{info.row.original.reason || '—'}</span>,
    },
    {
      header: 'Action', id: 'action', enableSorting: false, meta: { width: '14%', align: 'center' },
      cell: info => {
        const id = info.row.original.id;
        return (
          <div className="d-inline-flex gap-2" onClick={e => e.stopPropagation()}>
            <button type="button" className="ib-btn-approve ib-btn-sm" onClick={() => openLeaveReview(id, 'approve')}><i className="ri-check-line me-1" />Approve</button>
            <button type="button" className="ib-btn-reject ib-btn-sm" onClick={() => openLeaveReview(id, 'reject')}><i className="ri-close-line me-1" />Reject</button>
          </div>
        );
      },
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], []);
  type ExpenseApprovalRow = {
    id: number;
    module: 'expense' | 'advance';
    code: string | null;
    title: string;
    subject_name: string;
    subject_dept: string;
    created_at: string;
    raw: {
      stage: 'manager' | 'hr';
      amount: number;
      currency: string | null;
      expense_date?: string | null;
      category_name: string | null;
      vendor?: string | null;
      employee_name: string | null;
      employee_code: string | null;
      department_name: string | null;
      manager_name: string | null;
      purpose?: string | null;
      reason?: string | null;
    };
  };
  const [expenseRows, setExpenseRows] = useState<ExpenseApprovalRow[]>([]);
  const [expenseLoading, setExpenseLoading] = useState(true);
  const [reviewItem, setReviewItem] = useState<{ id: number; module: 'expense' | 'advance' } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const review = params.get('review');
    if (!review) return;
    const [mod, idStr] = review.split(':');
    const id = Number(idStr);
    if ((mod === 'expense' || mod === 'advance') && id > 0) {
      setReviewItem({ id, module: mod });
    }
    params.delete('review');
    const clean = window.location.pathname + (params.toString() ? `?${params.toString()}` : '');
    window.history.replaceState({}, '', clean);
  }, []);
  const expRowKey = (r: { module: string; id: number }) => `${r.module}-${r.id}`;
 type MyUpdate = {
    module: 'expense' | 'advance';
    id: number;
    code: string | null;
    title: string;
    amount: number;
    currency: string | null;
    category: string | null;
    stage: 'manager' | 'hr';
    verdict: 'approved' | 'rejected';
    actor_name: string | null;
    comment: string | null;
    acted_at: string | null;
    final: boolean;
  };
  const [myUpdates, setMyUpdates] = useState<MyUpdate[]>([]);
  const [myUpdatesLoading, setMyUpdatesLoading] = useState(true);

  const PAGE_SIZE = 4;
  const [expensePage,  setExpensePage]  = useState(0);
  const [updatesPage,  setUpdatesPage]  = useState(0);

  type ActedExpenseRow = ExpenseApprovalRow & { verdict: 'approved' | 'rejected'; acted_at: string | null };
  const [histLeave, setHistLeave]     = useState<ApiLeaveRequest[]>([]);
  const [histExpense, setHistExpense] = useState<ActedExpenseRow[]>([]);
  const [histDocs, setHistDocs]       = useState<SignatureRun[]>([]);
  const [histLeavePage,   setHistLeavePage]   = useState(0);
  const [histExpensePage, setHistExpensePage] = useState(0);

  const [viewRun, setViewRun] = useState<SignatureRun | null>(null);
  const [dlRunId, setDlRunId] = useState<number | null>(null);
  const downloadSignedRun = async (run: SignatureRun) => {
    if (dlRunId !== null) return;
    setDlRunId(run.id);
    try {
      const resp = await api.get(`/hr-document-signatures/${run.id}/download-pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([resp.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url; a.download = `${run.code || `doc-${run.id}`}-signed.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      toast.success('Downloaded', 'Signed PDF saved.');
    } catch (err: any) {
      toast.error('Could not download', err?.response?.data?.message || 'Please try again.');
    } finally { setDlRunId(null); }
  };

  const [actionRun, setActionRun] = useState<SignatureRun | null>(null);
  const [actionName, setActionName] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [drawnSignature, setDrawnSignature] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      const { data } = await api.get<{ rows: SignatureRun[]; history: SignatureRun[] }>('/hr-document-signatures/inbox', { params: { include_history: 1 } });
      setRows(Array.isArray(data?.rows) ? data.rows : []);
      setHistDocs(Array.isArray(data?.history) ? data.history : []);
    } catch (err: any) {
      toast.error('Could not load inbox', err?.response?.data?.message || 'Please try again.');
      setRows([]);
      setHistDocs([]);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const applyLeaves = (list: unknown) => {
    const all = (Array.isArray(list) ? list : []) as Awaited<ReturnType<typeof leaveRequestsApi.approvals>>;
    setLeaveRows(all.filter(r => r.status === 'Pending' && r.can_act_now));
    setHistLeave(all.filter(r => (r.status === 'Approved' || r.status === 'Rejected') && r.approved_by === user?.id));
  };
  const loadLeaves = async () => {
    setLeaveLoading(true);
    try {
      applyLeaves(await leaveRequestsApi.approvals({ status: 'All' }));
    } catch (err: any) {
      console.warn('[Inbox] leave approvals load failed', err);
      setLeaveRows([]);
      setHistLeave([]);
    } finally {
      setLeaveLoading(false);
    }
  };
  useEffect(() => { loadLeaves(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const loadExpenses = async () => {
    setExpenseLoading(true);
    try {
      const { data } = await api.get('/my-team/approvals', { params: { view: 'inbox' } });
      const all = Array.isArray(data?.approvals) ? data.approvals : [];
      const expense: ExpenseApprovalRow[] = all
        .filter((a: any) => a.module === 'expense' || a.module === 'advance')
        .map((a: any) => ({
          id: a.id, module: a.module, code: a.code, title: a.title,
          subject_name: a.subject_name, subject_dept: a.subject_dept,
          created_at: a.created_at, raw: a.raw,
        }));
      setExpenseRows(expense);
      setHistExpense(((data?.history ?? []) as any[]).filter(a => a.module === 'expense' || a.module === 'advance'));
      setMyUpdates(Array.isArray(data?.updates) ? data.updates : []);
    } catch (err: any) {
      console.warn('[Inbox] expense approvals load failed', err);
      setExpenseRows([]);
      setHistExpense([]);
      setMyUpdates([]);
    } finally {
      setExpenseLoading(false);
      setMyUpdatesLoading(false);
    }
  };
  useEffect(() => { loadExpenses(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const histLoading = loading || leaveLoading || expenseLoading;

  /* Which sections this person sees. A section shows when they hold its
     module's view permission, OR when it actually has something of theirs in
     it. The second half matters: a reporting manager approves their team's
     leave and claims, and anyone can be named as a document signer, without
     holding the HR module's permission - hiding the section on permission
     alone would take their pending work away. So: no permission and nothing
     to act on -> no section; no section at all -> the blank state. */
  const canSection = (slug: string) => user?.user_type === 'super_admin' || !!user?.permissions?.[slug]?.can_view;
  const canLeave   = canSection('hr.leave');
  const canExpense = canSection('hr.expense');
  const canDocs    = canSection('hr.documents') || canSection('hr.doc_templates');
  const showLeaveNew    = canLeave   || leaveRows.length > 0;
  const showExpenseNew  = canExpense || expenseRows.length > 0;
  const showDocsNew     = canDocs    || rows.length > 0;
  const showLeaveHist   = canLeave   || histLeave.length > 0;
  const showExpenseHist = canExpense || histExpense.length > 0;
  const showDocsHist    = canDocs    || histDocs.length > 0;
  const showUpdates     = canExpense || myUpdates.length > 0;
  const anyNew  = showLeaveNew || showExpenseNew || showDocsNew || canSeePo;
  const anyHist = showLeaveHist || showExpenseHist || showDocsHist || showUpdates || canSeePo;
  const inboxLoaded = !(loading || leaveLoading || expenseLoading || myUpdatesLoading);

  const paginate = <T,>(arr: T[], page: number): T[] => arr.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const Pager = ({ total, page, onChange }: { total: number; page: number; onChange: (n: number) => void }) => {
    if (total <= PAGE_SIZE) return null;
    /* The app's own pager, as every other list uses — a plain "Page 1 of 3"
       with two text buttons matched nothing else in the product, and this is
       the page QA reached from a notification. (QA #32)
       The index is converted here rather than at the six call sites: the
       Inbox counts pages from 0, TableFooter from 1. No rows-per-page
       chooser — the sections are fixed at four and a chooser whose only
       setting is the one it has is a control with nothing to do. */
    return (
      <TableFooter
        total={total}
        page={page + 1}
        pageSize={PAGE_SIZE}
        onPage={p => onChange(p - 1)}
      />
    );
  };

  const actOnLeave = async (id: number, verdict: 'approve' | 'reject'): Promise<boolean> => {
    const comment = (leaveComment[id] || '').trim();
    if (verdict === 'reject' && !comment) {
      toast.error('Reason required', 'Please add a short comment explaining the rejection.');
      return false;
    }
    setLeaveActing({ id, verdict });
    try {
      /* The decision answers with the same approvals list loadLeaves() reads (with_list), so the
         inbox repaints from this reply instead of a second request. */
      const { data: r } = await api.post<{ list?: { data?: unknown } }>(`/leave-requests/${id}/${verdict}`,
        { comment: verdict === 'approve' ? (comment || undefined) : comment, with_list: 1, list_status: 'All' });
      if (verdict === 'approve') toast.success('Leave approved', 'The employee will be notified.');
      else toast.success('Leave rejected', 'The employee will see your remark.');
      setLeaveComment(prev => { const next = { ...prev }; delete next[id]; return next; });
      if (Array.isArray(r?.list?.data)) applyLeaves(r.list.data);
      else await loadLeaves();
      return true;
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Action failed';
      toast.error('Could not act on this request', msg);
      return false;
    } finally {
      setLeaveActing(null);
    }
  };

  const openAction = (run: SignatureRun) => {
    const current = run.signers[run.current_index];
    setActionRun(run);
    setActionName(user?.name || current?.name || '');
    setActionNote('');
    setDrawnSignature(null);
    setConsent(false);
    setConsentError(false);
  };

  const submitDecision = async (verdict: 'approve' | 'reject') => {
    if (!actionRun) return;
    const current = actionRun.signers[actionRun.current_index];
    if (!current) return;
    const apiAction = current.action === 'Sign' ? 'Sign'
                    : current.action === 'Approve' ? 'Approve'
                    : 'Acknowledge';

    if (verdict === 'reject') {
      const reason = actionNote.trim();
      if (!reason) {
        toast.error('Remark required', 'Add a remark explaining what should change.');
        return;
      }
      if (!consent) {
        setConsentError(true);
        toast.error('Consent required', 'Tick the box confirming you have read and understood the document.');
        return;
      }
      const targetRun = actionRun;
      const runId = targetRun.id;
      const code  = targetRun.code || 'this document';
      setActionRun(null);
      const ok = await confirmDialog({
        title: 'Reject Document?',
        message: (
          <>
            Reject <strong>{code}</strong>? The workflow will halt and the sender will see your remark.
          </>
        ),
        confirmLabel: 'Yes, Reject',
        cancelLabel:  'Cancel',
        tone:         'danger',
        icon:         'close-circle-line',
      });
      if (!ok) {
        setActionRun(targetRun);
        return;
      }
      setSubmitting(true);
      try {
        await api.post(`/hr-document-signatures/${runId}/reject`, { reason, consent });
        toast.success('Rejected', `${code} returned with your remark.`);
        load();
      } catch (err: any) {
        toast.error('Could not reject', err?.response?.data?.message || 'Please try again.');
        setActionRun(targetRun);
      } finally { setSubmitting(false); }
      return;
    }

    if (apiAction === 'Sign') {
      if (!actionName.trim()) {
        toast.error('Signature required', 'Please type your name to sign.');
        return;
      }
      if (!drawnSignature) {
        toast.error('Signature required', 'Please type, draw, or upload your signature.');
        return;
      }
    }
    if (!consent) {
      setConsentError(true);
      toast.error('Consent required', 'Tick the box confirming you have read and understood the document.');
      return;
    }
    setSubmitting(true);
    try {
      await api.post(`/hr-document-signatures/${actionRun.id}/action`, {
        action:          apiAction,
        signed_name:     apiAction === 'Sign' ? actionName.trim() : null,
        signature_image: apiAction === 'Sign' ? drawnSignature : null,
        note:            actionNote.trim() || null,
        consent,
      });
      toast.success(
        apiAction === 'Sign' ? 'Signed' : apiAction === 'Approve' ? 'Approved' : 'Acknowledged',
        `${actionRun.code || `Run #${actionRun.id}`} updated.`,
      );
      setActionRun(null);
      load();
    } catch (err: any) {
      toast.error('Could not record action', err?.response?.data?.message || 'Please try again.');
    } finally { setSubmitting(false); }
  };

  const reminderCount = rows.filter(r => latestReminder(r) !== null).length;

  return (
    <Row>
      <Col xs={12}>
        <div className="rec-page inbox-page">
          <div className="frm-cstrip mb-3">
            <span className="frm-cstrip-accent" />
            <div className="frm-cstrip-left">
              <div className="frm-cstrip-icon"><i className="ri-inbox-line" /></div>
              <div className="min-w-0">
                <div className="frm-cstrip-title">Inbox</div>
                <div className="frm-cstrip-sub">Documents waiting on your action — sign, approve, or acknowledge.</div>
              </div>
            </div>
            <div className="d-flex align-items-center gap-2 flex-shrink-0 flex-wrap">
              {!loading && reminderCount > 0 && (
                <span className="inbox-reminder-pill inbox-reminder-pill--header"
                  title="Someone has reminded you to act on these documents">
                  <i className="ri-notification-badge-line" />
                  {reminderCount} reminder{reminderCount === 1 ? '' : 's'}
                </span>
              )}
              <span className="ib-pending-badge">
                <i className="ri-mail-unread-line me-1" />
                {loading || leaveLoading || expenseLoading || myUpdatesLoading
                  ? '…'
                  : `${rows.length + leaveRows.length + expenseRows.length + poNewCount} pending${myUpdates.length ? ` · ${myUpdates.length} update${myUpdates.length === 1 ? '' : 's'}` : ''}`}
              </span>
              <button
                type="button"
                className="frm-cstrip-back"
                onClick={() => {
                  if (window.history.length > 1) navigate(-1);
                  else                            navigate('/dashboard');
                }}
              >
                <i className="ri-arrow-left-line" />
                Back
              </button>
            </div>
          </div>

          {(() => {
            const newCount = rows.length + leaveRows.length + expenseRows.length + poNewCount;
            const updatedCount = histLeave.length + histExpense.length + histDocs.length + myUpdates.length + poHistCount;
            const TabBtn = ({ id, label, icon, count, tone }: { id: 'new' | 'updated'; label: string; icon: string; count: number; tone: string }) => {
              const active = tab === id;
              return (
                <button type="button" onClick={() => setTab(id)}
                  className={`inbox-tab ib-tab-btn${active ? ' is-active' : ''}`}
                  style={{ ['--ib-tab-tone' as any]: tone }}>
                  <i className={`${icon} ib-tab-icon`} />
                  {label}
                  <span className="ib-tab-count">{count}</span>
                </button>
              );
            };
            return (
              <Card className="mb-3 ep-section-card-flat ib-tab-card">
                <CardBody className="ib-tab-cardbody">
                  <div className="d-flex align-items-center gap-2 flex-wrap">
                    <TabBtn id="new" label="New" icon="ri-inbox-unarchive-line" count={newCount} tone="#f59e0b" />
                    <TabBtn id="updated" label="Updated (History)" icon="ri-history-line" count={updatedCount} tone="#1d4ed8" />
                  </div>
                </CardBody>
              </Card>
            );
          })()}

          {/* Nothing this person may see, on this tab: one quiet card instead of a
              stack of empty tables. Held back until every list has answered, so it
              cannot flash before a section that is about to appear. */}
          {!(tab === 'new' ? anyNew : anyHist) && inboxLoaded && <InboxBlank history={tab === 'updated'} />}

          {tab === 'new' && showLeaveNew && (
          <Card className="mb-3 ep-section-card-flat">
            <CardBody className="ib-cardbody-0">
              <div className="d-flex align-items-center justify-content-between ib-section-head">
                <div className="d-flex align-items-center gap-2">
                  <span className="ib-head-chip ib-head-chip--leave">
                    <i className="ri-calendar-2-line ib-head-icon ib-head-icon--leave" />
                  </span>
                  <div>
                    <h6 className="mb-0 fw-bold ib-head-title">Leave Requests</h6>
                    <div className="text-muted ib-head-sub">
                      Approvals waiting on you. Either the reporting manager or a branch admin can decide.
                    </div>
                  </div>
                </div>
                <span className="ib-head-count ib-head-count--leave">
                  {leaveLoading ? '…' : `${leaveRows.length}`}
                </span>
              </div>

              <DataTable<ApiLeaveRequest>
                data={leaveRows}
                columns={leaveColumns}
                serial={{ header: 'SR NO', width: '6%' }}
                searchable={false}
                accent="violet"
                paginate
                pageSize={PAGE_SIZE}
                minWidth={1180}
                className="ib-leave-dt"
                loading={leaveLoading}
                onRowClick={(r) => openLeaveReview(r.id)}
                emptyMessage={
                  <>
                    <i className="ri-flight-takeoff-line d-block mb-2" style={{ fontSize: 30, opacity: 0.4 }} />
                    <div className="fw-semibold">No pending leave requests</div>
                    <div className="fs-13 mt-1">You're all caught up on approvals.</div>
                  </>
                }
              />
            </CardBody>
          </Card>
          )}

          {tab === 'new' && showExpenseNew && (
          <Card className="mb-3 ep-section-card-flat">
            <CardBody className="ib-cardbody-0">
              <div className="d-flex align-items-center justify-content-between ib-section-head">
                <div className="d-flex align-items-center gap-2">
                  <span className="ib-head-chip ib-head-chip--exp">
                    <i className="ri-bill-line ib-head-icon ib-head-icon--exp" />
                  </span>
                  <div>
                    <h6 className="mb-0 fw-bold ib-head-title">Expense &amp; Advance Requests</h6>
                    <div className="text-muted ib-head-sub">
                      Expense claims and advance requests waiting on you — reporting managers see manager-stage rows, branch admins see HR-stage rows.
                    </div>
                  </div>
                </div>
                <span className="ib-head-count ib-head-count--exp">
                  {expenseLoading ? '…' : `${expenseRows.length}`}
                </span>
              </div>

              {expenseLoading ? (
                <div>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={`exp-shim-${i}`} className="ib-row">
                      <div className="d-flex align-items-start gap-3 flex-wrap">
                        <Shimmer width={38} height={38} radius={999} />
                        <div className="ib-shim-col">
                          <div className="d-flex align-items-center gap-2">
                            <Shimmer width={140} height={13} />
                            <Shimmer width={90} height={11} />
                          </div>
                          <div className="d-flex align-items-center gap-2">
                            <Shimmer width={70} height={18} radius={6} />
                            <Shimmer width={100} height={11} />
                            <Shimmer width={80} height={11} />
                          </div>
                          <Shimmer height={32} radius={6} />
                        </div>
                        <div className="d-flex flex-column gap-2 ib-actions-col">
                          <Shimmer height={32} radius={8} />
                          <Shimmer height={32} radius={8} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : expenseRows.length === 0 ? (
                <div className="ib-empty">
                  <i className="ri-wallet-3-line ib-empty-icon" />
                  <div className="ib-empty-title">No pending expense or advance requests</div>
                  <div className="ib-empty-sub">You're all caught up on reimbursements and advances.</div>
                </div>
              ) : (
                <div>
                  {paginate(expenseRows, expensePage).map((r) => {
                    const rk = expRowKey(r);
                    const isAdvance = r.module === 'advance';
                    const empName = r.raw.employee_name || r.subject_name || '—';
                    const initials = empName.split(/\s+/).filter(Boolean).map(s => s[0]).join('').slice(0, 2).toUpperCase() || '?';
                    const fmtDate = (d: string | null | undefined) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
                    const fmtAmt = `₹${Number(r.raw.amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
                    const stageLabel = r.raw.stage === 'hr' ? 'HR / Finance stage' : 'Manager stage';
                    const note = r.raw.purpose || r.raw.reason;
                    return (
                      <div key={rk} className="ib-row">
                        <div className="d-flex align-items-start gap-3 flex-wrap">
                          <span className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0 ib-avatar ib-avatar--exp">
                            {initials}
                          </span>
                          <div className="ib-body-col">
                            <div className="d-flex align-items-center gap-2 flex-wrap">
                              <strong className="ib-name">{empName}</strong>
                              <span className="ib-sub-meta">
                                {r.raw.employee_code || '—'}
                                {r.raw.department_name ? ` · ${r.raw.department_name}` : ''}
                              </span>
                            </div>
                            <div className="mt-1 d-flex align-items-center flex-wrap gap-2 ib-line">
                              <span className={`ib-pill-type ${isAdvance ? 'ib-pill-type--adv' : 'ib-pill-type--exp'}`}>
                                {isAdvance ? 'Advance' : 'Expense'}
                              </span>
                              <span className="ib-pill-cat">
                                {r.raw.category_name || (isAdvance ? 'Advance' : 'Expense')}
                              </span>
                              {r.code && (
                                <code className="ib-code-grey">
                                  {r.code}
                                </code>
                              )}
                              {r.raw.expense_date && <span className="text-muted">· {fmtDate(r.raw.expense_date)}</span>}
                              <span className="fw-bold ib-amt">· {fmtAmt}</span>
                              <span className={`ib-pill-stage ${r.raw.stage === 'hr' ? 'ib-pill-stage--hr' : 'ib-pill-stage--mgr'}`}>
                                {stageLabel}
                              </span>
                            </div>
                            {r.title && r.title !== 'Expense Claim' && r.title !== 'Advance Request' && (
                              <div className="mt-1 ib-title-line">
                                <strong>{r.title}</strong>
                                {r.raw.vendor ? <span className="text-muted"> · {r.raw.vendor}</span> : null}
                              </div>
                            )}
                            {note && (
                              <div className="mt-1 text-muted ib-quote">
                                <i className="ri-double-quotes-l me-1" />{note}
                              </div>
                            )}
                          </div>
                          <div className="d-flex flex-column gap-2 ib-actions-col">
                            <button
                              type="button"
                              onClick={() => setReviewItem({ id: r.id, module: r.module })}
                              className={`ib-btn-approve${r.raw.stage === 'hr' ? ' ib-btn-approve--hr' : ''}`}
                            >
                              <i className="ri-checkbox-circle-line me-1" />Review &amp; Approve
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <Pager total={expenseRows.length} page={expensePage} onChange={setExpensePage} />
            </CardBody>
          </Card>
          )}

          {canSeePo && tab === 'new' && <PoApprovalInboxSection onCount={setPoNewCount} />}
          {canSeePo && tab === 'updated' && <PoApprovalInboxSection history onCount={setPoHistCount} />}

          {tab === 'updated' && (() => {

            const HistHead = ({ icon, bg, fg, darkFg, title, sub, count }: { icon: string; bg: string; fg: string; darkFg: string; title: string; sub: string; count: number }) => {
              const darkBg = hexA(darkFg, 0.18);
              const vars = {
                ['--ib-hist-bg' as any]: bg, ['--ib-hist-fg' as any]: fg,
                ['--ib-hist-bg-d' as any]: darkBg, ['--ib-hist-fg-d' as any]: darkFg,
              };
              return (
              <div className="d-flex align-items-center justify-content-between ib-section-head" style={vars}>
                <div className="d-flex align-items-center gap-2">
                  <span className="ib-hist-chip"><i className={`${icon} ib-hist-icon`} /></span>
                  <div><h6 className="mb-0 fw-bold ib-head-title">{title}</h6><div className="text-muted ib-head-sub">{sub}</div></div>
                </div>
                <span className="ib-hist-count">{histLoading ? '…' : count}</span>
              </div>
              );
            }
            return (
              <>
                {showLeaveHist && (
                <Card className="mb-3 ep-section-card-flat">
                  <CardBody className="ib-cardbody-0">
                    <HistHead icon="ri-calendar-2-line" bg="#ede9fe" fg="#5a3fd1" darkFg="#c4b5fd" title="Leave Requests" sub="Requests you've approved or rejected." count={histLeave.length} />
                    {histLoading ? (
                      <div className="ib-shim-wrap">{Array.from({ length: 2 }).map((_, i) => <Shimmer key={i} height={40} radius={8} />)}</div>
                    ) : histLeave.length === 0 ? (
                      <div className="ib-hist-empty">No decided leave requests yet.</div>
                    ) : paginate(histLeave, histLeavePage).map((r) => {
                      const emp = r.employee; const empName = emp ? (emp.display_name?.trim() || `${emp.first_name} ${emp.last_name ?? ''}`.trim()) : '—';
                      const initials = empName.split(/\s+/).filter(Boolean).map(s => s[0]).join('').slice(0, 2).toUpperCase() || '?';
                      return (
                        <div key={r.id} className="ib-row-hist">
                          <div className="d-flex align-items-center gap-3 flex-wrap">
                            <span className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0 ib-avatar-sm ib-avatar-sm--leave">{initials}</span>
                            <div className="ib-body-col-hist">
                              <div className="d-flex align-items-center gap-2 flex-wrap"><strong className="ib-name-sm">{empName}</strong><span className="ib-sub-meta">{emp?.emp_code || '—'}{emp?.department?.name ? ` · ${emp.department.name}` : ''}</span></div>
                              <div className="ib-hist-type-line"><span className="ib-pill-leave-sm">{r.leave_type?.name || 'Leave'}</span><span className="ms-2 text-muted">{fmtD(r.from_date)} – {fmtD(r.to_date)}</span></div>
                            </div>
                            <StatusPill ok={r.status === 'Approved'} label={r.status} />
                          </div>
                        </div>
                      );
                    })}
                    <Pager total={histLeave.length} page={histLeavePage} onChange={setHistLeavePage} />
                  </CardBody>
                </Card>
                )}

                {showExpenseHist && (
                <Card className="mb-3 ep-section-card-flat">
                  <CardBody className="ib-cardbody-0">
                    <HistHead icon="ri-bill-line" bg="#fef3c7" fg="#a16207" darkFg="#fcd34d" title="Expense & Advance Requests" sub="Requests you've approved or rejected at your stage." count={histExpense.length} />
                    {histLoading ? (
                      <div className="ib-shim-wrap">{Array.from({ length: 2 }).map((_, i) => <Shimmer key={i} height={40} radius={8} />)}</div>
                    ) : histExpense.length === 0 ? (
                      <div className="ib-hist-empty">No decided expense or advance requests yet.</div>
                    ) : paginate(histExpense, histExpensePage).map((r) => {
                      const empName = r.raw.employee_name || r.subject_name || '—';
                      const initials = empName.split(/\s+/).filter(Boolean).map(s => s[0]).join('').slice(0, 2).toUpperCase() || '?';
                      const amt = `₹${Number(r.raw.amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
                      return (
                        <div key={expRowKey(r)} className="ib-row-hist">
                          <div className="d-flex align-items-center gap-3 flex-wrap">
                            <span className="rounded-circle d-inline-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0 ib-avatar-sm ib-avatar-sm--exp">{initials}</span>
                            <div className="ib-body-col-hist">
                              <div className="d-flex align-items-center gap-2 flex-wrap"><strong className="ib-name-sm">{empName}</strong>{r.code && <code className="ib-code-grey">{r.code}</code>}</div>
                              <div className="ib-hist-type-line"><span className="ib-pill-cat-sm">{r.raw.category_name || 'Expense'}</span><span className="ms-2 fw-bold ib-amt">{amt}</span><span className="ms-2 text-muted ib-hist-stage">{r.raw.stage === 'hr' ? 'HR stage' : 'Manager stage'}</span></div>
                            </div>
                            <StatusPill ok={r.verdict === 'approved'} label={r.verdict === 'approved' ? 'Approved' : 'Rejected'} />
                          </div>
                        </div>
                      );
                    })}
                    <Pager total={histExpense.length} page={histExpensePage} onChange={setHistExpensePage} />
                  </CardBody>
                </Card>
                )}

                {showDocsHist && (
                <Card className="mb-3 ep-section-card-flat">
                  <CardBody className="ib-cardbody-0">
                    <HistHead icon="ri-file-text-line" bg="#e0e7ff" fg="#4338ca" darkFg="#a5b4fc" title="Documents" sub="Documents you've signed, approved or acknowledged." count={histDocs.length} />
                    <DataTable<SignatureRun>
                      data={histDocs}
                      columns={histDocColumns}
                      serial={{ header: 'SR NO', width: '6%' }}
                      searchable={false}
                      accent="violet"
                      paginate
                      pageSize={PAGE_SIZE}
                      minWidth={1180}
                      className="ib-leave-dt"
                      loading={histLoading}
                      emptyMessage={
                        <>
                          <i className="ri-file-text-line d-block mb-2" style={{ fontSize: 30, opacity: 0.4 }} />
                          <div className="fw-semibold">No decided documents yet</div>
                          <div className="fs-13 mt-1">Documents you sign, approve or decline will be listed here.</div>
                        </>
                      }
                    />
                  </CardBody>
                </Card>
                )}
              </>
            );
          })()}

          {tab === 'updated' && showUpdates && (
          <Card className="mb-3 ep-section-card-flat">
            <CardBody className="ib-cardbody-0">
              <div className="d-flex align-items-center justify-content-between ib-section-head">
                <div className="d-flex align-items-center gap-2">
                  <span className="claim-upd-icon ib-upd-chip">
                    <i className="ri-notification-3-line ib-upd-chip-icon" />
                  </span>
                  <div>
                    <h6 className="mb-0 fw-bold ib-head-title">Your Claim Updates</h6>
                    <div className="text-muted ib-head-sub">
                      Expense claims and advance requests you filed — recent manager / HR decisions.
                    </div>
                  </div>
                </div>
                <span className="claim-upd-badge ib-upd-badge">
                  {myUpdatesLoading ? '…' : `${myUpdates.length}`}
                </span>
              </div>

              {myUpdatesLoading ? (
                <div>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={`upd-shim-${i}`} className="ib-row">
                      <div className="d-flex align-items-start gap-3 flex-wrap">
                        <Shimmer width={38} height={38} radius={999} />
                        <div className="ib-shim-col">
                          <Shimmer width={160} height={13} />
                          <Shimmer width={220} height={11} />
                          <Shimmer width={140} height={11} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : myUpdates.length === 0 ? (
                <div className="ib-empty">
                  <i className="ri-mail-check-line ib-empty-icon" />
                  <div className="ib-empty-title">No recent updates</div>
                  <div className="ib-empty-sub">Manager or HR decisions on your filings will appear here.</div>
                </div>
              ) : (
                <div>
                  {paginate(myUpdates, updatesPage).map((u) => {
                    const isApproved = u.verdict === 'approved';
                    const stageLabel = u.stage === 'hr' ? 'HR / Finance' : 'Reporting Manager';
                    const moduleLabel = u.module === 'advance' ? 'Advance' : 'Expense';
                    const tone = isApproved
                      ? { bg: '#d1fae5', fg: '#047857', ring: '#a7f3d0', icon: 'ri-checkbox-circle-line' }
                      : { bg: '#fee2e2', fg: '#b91c1c', ring: '#fecaca', icon: 'ri-close-circle-line' };
                    const fmtTime = (iso: string | null) => {
                      if (!iso) return '—';
                      const d = new Date(iso);
                      if (isNaN(d.getTime())) return iso;
                      return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
                    };
                    return (
                      <div key={`${u.module}-${u.id}-${u.stage}`} className="ib-row"
                        style={{ ['--ib-tone-bg' as any]: tone.bg, ['--ib-tone-fg' as any]: tone.fg, ['--ib-tone-ring' as any]: tone.ring }}>
                        <div className="d-flex align-items-start gap-3 flex-wrap">
                          <span className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0 ib-upd-avatar">
                            <i className={`${tone.icon} ib-upd-icon`} />
                          </span>
                          <div className="ib-body-col">
                            <div className="d-flex align-items-center gap-2 flex-wrap">
                              <strong className="ib-name">
                                {u.code ? `${u.code} · ` : ''}{u.title}
                              </strong>
                              <span className="ib-upd-verdict">
                                {moduleLabel} · {isApproved ? 'Approved' : 'Rejected'}
                              </span>
                              {!u.final && (
                                <span className="ib-upd-pending">
                                  Awaiting next stage
                                </span>
                              )}
                            </div>
                            <div className="mt-1 ib-upd-desc">
                              <strong className="ib-upd-stage">{stageLabel}</strong>
                              {u.actor_name ? ` (${u.actor_name})` : ''} {isApproved ? 'approved' : 'rejected'} your {u.module === 'advance' ? 'advance request' : 'claim'}
                              {u.amount ? <> for <strong>₹{Number(u.amount).toLocaleString('en-IN')}</strong></> : null}.
                            </div>
                            {u.comment && (
                              <div className="mt-1 text-muted ib-quote">
                                <i className="ri-double-quotes-l me-1" />{u.comment}
                              </div>
                            )}
                            <small className="text-muted d-inline-flex align-items-center gap-1 mt-1 ib-upd-time">
                              <i className="ri-time-line" /> {fmtTime(u.acted_at)}
                            </small>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <Pager total={myUpdates.length} page={updatesPage} onChange={setUpdatesPage} />
            </CardBody>
          </Card>
          )}

          {tab === 'new' && showDocsNew && (
          <Card className="ep-section-card-flat">
            <CardBody className="ib-cardbody-0">
              <div className="d-flex align-items-center justify-content-between ib-section-head">
                <div className="d-flex align-items-center gap-2">
                  <span className="ib-head-chip ib-head-chip--doc"><i className="ri-file-text-line ib-head-icon ib-head-icon--doc" /></span>
                  <div>
                    <h6 className="mb-0 fw-bold ib-head-title">Documents</h6>
                    <div className="text-muted ib-head-sub">Documents waiting for you to sign, approve or acknowledge.</div>
                  </div>
                </div>
                <span className="ib-head-count ib-head-count--doc">{loading ? '…' : rows.length}</span>
              </div>
              <DataTable<SignatureRun>
                data={rows}
                columns={docColumns}
                serial={{ header: 'SR NO', width: '6%' }}
                searchable={false}
                accent="violet"
                paginate
                pageSize={PAGE_SIZE}
                minWidth={1180}
                className="ib-leave-dt"
                loading={loading}
                emptyMessage={
                  <>
                    <i className="ri-checkbox-circle-line d-block mb-2" style={{ fontSize: 30, opacity: 0.4 }} />
                    <div className="fw-semibold">No pending documents</div>
                    <div className="fs-13 mt-1">You're all caught up. Anything sent to you will land here.</div>
                  </>
                }
              />
            </CardBody>
          </Card>
          )}
        </div>
      </Col>

      {viewRun && (
        <ModalShell onClose={() => setViewRun(null)} title="Document Preview"
          subtitle={`${viewRun.template?.name || ''} · ${viewRun.code || ''}`}
          gradient="linear-gradient(135deg,#6366f1 0%,#8b5cf6 60%,#a855f7 100%)">
          <div className="inbox-modal-body ib-modal-body">
            <HeaderFooterPanel
              header={{ ...DEFAULT_HEADER, ...(viewRun.header_config || {}) } as HeaderConfig}
              setHeader={() => {}}
              footer={{ ...DEFAULT_FOOTER, ...(viewRun.footer_config || {}) } as FooterConfig}
              setFooter={() => {}}
              readOnly
            >
              <div className="tpl-readonly-preview ib-preview ib-preview--view"
                dangerouslySetInnerHTML={{ __html: viewRun.content_html || '<p>(empty)</p>' }}
              />
            </HeaderFooterPanel>
          </div>
          <div className="inbox-modal-footer ib-modal-footer ib-modal-footer--end">
            <button type="button" onClick={() => setViewRun(null)}
              className="inbox-btn-ghost ib-btn-ghost">
              Close
            </button>
            {(() => {
              if (viewRun.status === 'Completed') {
                return (
                  <button type="button" onClick={() => downloadSignedRun(viewRun)} disabled={dlRunId === viewRun.id}
                    className="ib-btn-decide" style={dlRunId === viewRun.id ? { opacity: 0.7, cursor: 'wait' } : undefined}>
                    <i className={dlRunId === viewRun.id ? 'ri-loader-4-line me-1' : 'ri-download-2-line me-1'} />{dlRunId === viewRun.id ? 'Downloading…' : 'Download'}
                  </button>
                );
              }
              const myIdx = viewRun.signers.findIndex(s => s.user_id != null && s.user_id === user?.id);
              const mine = myIdx >= 0 ? viewRun.signers[myIdx] : null;
              const isRunOpen = viewRun.status === 'Pending' || viewRun.status === 'In Progress';
              const myTurn = !!mine && mine.status === 'Pending' && myIdx === viewRun.current_index && isRunOpen;
              if (myTurn) {
                return (
                  <button type="button" onClick={() => { const v = viewRun; setViewRun(null); openAction(v); }}
                    className="ib-btn-decide">
                    <i className="ri-checkbox-circle-line me-1" />Review &amp; Decide
                  </button>
                );
              }
              if (mine && mine.status === 'Done') {
                return (
                  <span className="ib-btn-decide" style={{ cursor: 'default', background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' }}>
                    <i className="ri-check-double-line me-1" />You&rsquo;ve signed — awaiting other signers
                  </span>
                );
              }
              if (mine && mine.status === 'Rejected') {
                return (
                  <span className="ib-btn-decide" style={{ cursor: 'default', background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' }}>
                    <i className="ri-close-circle-line me-1" />You declined this document
                  </span>
                );
              }
              return (
                <span className="ib-btn-decide" style={{ cursor: 'default', background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0' }}>
                  <i className="ri-time-line me-1" />Awaiting earlier signer
                </span>
              );
            })()}
          </div>
        </ModalShell>
      )}

      {actionRun && (() => {
        const current = actionRun.signers[actionRun.current_index];
        const isSign = current?.action === 'Sign';
        return (
          <ModalShell onClose={() => setActionRun(null)} title="Review & Decide"
            subtitle={`Action requested: ${current?.action} · ${actionRun.code || ''}`}
            hint={`Add a remark below, then choose ${current?.action} or Reject.`}
            gradient="linear-gradient(135deg,#6366f1,#8b5cf6)">
            <div className="inbox-modal-body ib-modal-body">
              <HeaderFooterPanel
                header={{ ...DEFAULT_HEADER, ...(actionRun.header_config || {}) } as HeaderConfig}
                setHeader={() => {}}
                footer={{ ...DEFAULT_FOOTER, ...(actionRun.footer_config || {}) } as FooterConfig}
                setFooter={() => {}}
                readOnly
              >
                <div className="tpl-readonly-preview ib-preview ib-preview--action"
                  dangerouslySetInnerHTML={{ __html: actionRun.content_html || '<p>(empty)</p>' }}
                />
              </HeaderFooterPanel>

              <div className="inbox-form-card ib-form-card">
                {isSign && (
                  <>
                    <label className="inbox-input-label ib-input-label">
                      Signer name <span className="ib-req">*</span>
                    </label>
                    <input type="text" value={actionName} onChange={e => setActionName(e.target.value)}
                      placeholder="Your full name (used in the audit trail)"
                      className="inbox-input ib-input-text" />
                    <label className="inbox-input-label ib-input-label">
                      Signature <span className="ib-req">*</span>
                    </label>
                    <SignaturePad
                      typedName={actionName}
                      onChange={(v) => setDrawnSignature(v.dataUrl)}
                      height={150}
                    />
                  </>
                )}
                <label className={`ib-consent${consentError ? ' is-invalid' : ''}`}>
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={e => { setConsent(e.target.checked); if (e.target.checked) setConsentError(false); }}
                    className="ib-consent-box"
                  />
                  <span>
                    {consentLabel(current?.action)}
                    <span className="ib-req"> *</span>
                  </span>
                </label>
                {consentError && (
                  <div className="ib-consent-err">Please tick this box before you can {String(current?.action ?? 'continue').toLowerCase()}.</div>
                )}
                <label className={`inbox-input-label ib-input-label${isSign ? ' ib-input-label--mt' : ''}`}>Remark</label>
                <textarea value={actionNote} onChange={e => setActionNote(e.target.value)}
                  placeholder="Add a remark — optional when approving, REQUIRED when rejecting (describe what should change)."
                  rows={3} className="inbox-input ib-input-textarea" />
                <div className="inbox-hint ib-input-hint">
                  Remarks land in the audit trail. Rejection halts the workflow and returns the document to the sender.
                </div>
              </div>
            </div>
            <div className="inbox-modal-footer ib-modal-footer ib-modal-footer--between">
              <button type="button" onClick={() => submitDecision('reject')}
                disabled={submitting}
                aria-disabled={!actionNote.trim() || !consent}
                title={!consent ? 'Tick the consent box first'
                     : actionNote.trim() ? 'Reject with this remark' : 'Add a remark first'}
                style={(!actionNote.trim() || !consent) ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
                className={`inbox-btn-reject ib-btn-sendback ${actionNote.trim() ? 'is-ready' : 'is-blocked'}`}>
                <i className="ri-close-circle-line me-1" />Reject &amp; Send Back
              </button>
              <div className="d-flex gap-2">
                <button type="button" onClick={() => setActionRun(null)} disabled={submitting}
                  className="inbox-btn-ghost ib-btn-ghost">
                  Cancel
                </button>
                <button type="button" onClick={() => submitDecision('approve')}
                  disabled={submitting}
                  title={!consent ? `Tick the consent box to enable ${current?.action}` : undefined}
                  className={`ib-btn-submit ${current?.action === 'Approve' ? 'ib-btn-submit--approve' : isSign ? 'ib-btn-submit--sign' : 'ib-btn-submit--ack'}`}>
                  <i className={`${isSign ? 'ri-quill-pen-line' : current?.action === 'Approve' ? 'ri-check-double-line' : 'ri-thumb-up-line'} ib-btn-submit-icon`} />
                  {submitting ? 'Submitting…' : current?.action}
                </button>
              </div>
            </div>
          </ModalShell>
        );
      })()}

      {reviewItem?.module === 'expense' && (
        <ExpenseSettlementModal
          claimId={reviewItem.id}
          review
          onClose={() => setReviewItem(null)}
          onDone={() => { setReviewItem(null); loadExpenses(); }}
        />
      )}
      {reviewItem?.module === 'advance' && (
        <ExpenseSettlementModal
          claimId={reviewItem.id}
          basePath="/advance-requests"
          kind="advance"
          review
          canApproveSettle
          onClose={() => setReviewItem(null)}
          onDone={() => { setReviewItem(null); loadExpenses(); }}
        />
      )}

      {leaveReviewId !== null && (() => {
        const r = leaveRows.find(x => x.id === leaveReviewId);
        if (!r) return null;
        const emp = r.employee;
        const empName = emp ? (emp.display_name?.trim() || `${emp.first_name} ${emp.last_name ?? ''}`.trim()) : '—';
        const fmt = (d: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
        const acting = leaveActing?.id === r.id;
        const isApproving = acting && leaveActing?.verdict === 'approve';
        const isRejecting = acting && leaveActing?.verdict === 'reject';
        const close = () => { if (!acting) setLeaveReviewId(null); };
        const decide = async (v: 'approve' | 'reject') => { if (await actOnLeave(r.id, v)) setLeaveReviewId(null); };
        return (
          <ModalShell
            onClose={close}
            title="Leave Request"
            subtitle={`${empName} · ${emp?.emp_code || '—'}`}
            icon="ri-calendar-2-line"
            gradient="linear-gradient(135deg,#7c5cfc,#a78bfa)"
          >
            <div className="inbox-modal-body ib-modal-body">
              <div className="inbox-form-card ib-form-card">
                <div className="ib-lr-grid">
                  <div><span className="ib-lr-k">Leave Type</span><span className="ib-pill-leave">{r.leave_type?.name || 'Leave'}</span></div>
                  <div><span className="ib-lr-k">Dates</span><span className="ib-lr-v">{fmt(r.from_date)} – {fmt(r.to_date)}</span></div>
                  <div><span className="ib-lr-k">Days</span><span className="ib-lr-v fw-semibold">{Number(r.days)} {Number(r.days) === 1 ? 'day' : 'days'}</span></div>
                </div>
                {r.reason && (
                  <div className="ib-lr-reason"><span className="ib-lr-k">Reason</span><span className="ib-lr-v"><i className="ri-double-quotes-l me-1 text-muted" />{r.reason}</span></div>
                )}
              </div>

              <div className="inbox-form-card ib-form-card">
                {/* Required only on the reject path (actOnLeave refuses an empty one),
                    so the mark follows that condition rather than sitting there
                    on an approve-only review. (QA #291) */}
                <label className="inbox-input-label ib-input-label">
                  Remark{leaveReviewVerdict !== 'approve' && <span className="ib-req"> *</span>}
                </label>
                <textarea
                  className="inbox-input ib-input-textarea"
                  rows={3}
                  placeholder="Add a remark — optional when approving, REQUIRED when rejecting."
                  value={leaveComment[r.id] || ''}
                  onChange={e => setLeaveComment(prev => ({ ...prev, [r.id]: e.target.value }))}
                />
                <div className="inbox-hint ib-input-hint">Remarks are saved on the request. A rejection returns the leave to the employee with your note.</div>
              </div>
            </div>
            <div className="inbox-modal-footer ib-modal-footer ib-modal-footer--end">
              {leaveReviewVerdict !== 'approve' && (
                <button type="button" className="ib-btn-reject" autoFocus={leaveReviewVerdict === 'reject'} disabled={acting} onClick={() => decide('reject')}>
                  {isRejecting ? <><i className="ri-loader-4-line ri-spin me-1" />Rejecting…</> : <><i className="ri-close-line me-1" />Reject</>}
                </button>
              )}
              {leaveReviewVerdict !== 'reject' && (
                <button type="button" className="ib-btn-approve" autoFocus={leaveReviewVerdict === 'approve'} disabled={acting} onClick={() => decide('approve')}>
                  {isApproving ? <><i className="ri-loader-4-line ri-spin me-1" />Approving…</> : <><i className="ri-check-line me-1" />Accept</>}
                </button>
              )}
            </div>
          </ModalShell>
        );
      })()}
    </Row>
  );
}

function ModalShell({
  onClose, title, subtitle, hint, gradient, children, icon = 'ri-checkbox-circle-line',
}: {
  onClose: () => void; title: string; subtitle?: string; hint?: string;
  gradient: string; children: React.ReactNode; icon?: string;
}) {
  return (
    <div className="inbox-modal-backdrop ib-modal-backdrop" onClick={onClose}>
      <div className="inbox-modal-card ib-modal-card"
        style={{ ['--ib-modal-gradient' as any]: gradient }}
        onClick={(e) => e.stopPropagation()}>
        <div className="ib-modal-head">
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-3 min-w-0">
              <span className="ib-modal-badge d-inline-flex align-items-center justify-content-center flex-shrink-0">
                <i className={icon} />
              </span>
              <div className="min-w-0">
                <strong className="ib-modal-title">{title}</strong>
                {subtitle && <div className="ib-modal-subtitle">{subtitle}</div>}
                {hint && <div className="ib-modal-hint">{hint}</div>}
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Close"
              className="ib-modal-close flex-shrink-0">
              <i className="ri-close-line" />
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
