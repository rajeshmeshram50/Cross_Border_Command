/* The notifications drawer, and the unread count that feeds a bell badge.
 *
 * One panel, shared by every header: the bell opens a drawer down the right
 * edge listing what arrived, and a row opens the thing itself — a PO waiting
 * for a senior's approval opens its review page. It used to be a 360px
 * dropdown on a header that is no longer the live one, so the bell people
 * actually click went straight to /inbox and the list was never seen.
 *
 * Reads /notifications (list), /notifications/unread-count (badge),
 * /notifications/{id}/read and /notifications/read-all. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getUnread, setUnread, subscribeUnread } from '../unreadStore';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Inbox, X } from 'lucide-react';
import api from '../api';
import { useAuth } from '../contexts/AuthContext';
import { canAccessPath } from '../utils/routeAccess';

/** One in-app notification — the toArray() payload of the notification class. */
export interface InAppNotification {
  id: string;
  type: string;
  data: Record<string, any> | null;
  read_at: string | null;
  created_at: string;
}

/**
 * Unread count for a bell badge.
 *
 * Every authenticated response carries X-Unread-Count (AttachUnreadCount), and
 * api.ts feeds those into unreadStore - so the badge follows the user's own
 * actions with no request of its own. It used to poll every 60s plus on every
 * window focus, which cost 7 queries and a DB write for 32 bytes each time.
 *
 * The fetch below runs once on mount (nothing has been seen yet) and then at a
 * slow interval, to pick up notifications raised by other people while this tab
 * sat idle making no requests.
 */
/* One timer and one request for the whole app, however many headers mount this
   hook - Topbar, Header and IdimsHeader all do, and each used to run its own. */
const BELL_SAFETY_NET_MS = 5 * 60_000;

let bellSubscribers = 0;
let bellTimer: number | null = null;
let bellInFlight = false;

function fetchBellCounts(): void {
  if (document.hidden || bellInFlight) return;
  bellInFlight = true;
  bellLastFetchAt = Date.now();
  api.get('/notifications/unread-count')
    .then((r) => setUnread({
      count: r.data?.data?.count ?? 0,
      total: r.data?.data?.total ?? r.data?.data?.count ?? 0,
    }))
    .catch(() => { /* a badge is not worth a toast */ })
    .finally(() => { bellInFlight = false; });
}

/* Returning to the window re-reads the count, but at most once a minute: every
   alt-tab used to fire a request, and a debugging session spends its life
   alt-tabbing. AuthContext throttles /me the same way and for the same reason. */
const BELL_FOCUS_THROTTLE_MS = 60_000;
let bellLastFetchAt = 0;

const onBellVisible = () => {
  if (document.hidden) return;
  if (Date.now() - bellLastFetchAt < BELL_FOCUS_THROTTLE_MS) return;
  fetchBellCounts();
};

export function useUnreadNotifications(): { count: number; total: number; refresh: () => void } {
  /* The bell prints the TOTAL, so there is always a number to see, and colours
     it by the unread count. A badge that vanishes the moment everything is read
     left people unsure whether the bell was empty or simply not working. */
  const [counts, setCounts] = useState(getUnread);

  useEffect(() => subscribeUnread(setCounts), []);

  useEffect(() => {
    bellSubscribers += 1;
    if (bellSubscribers === 1) {
      if (getUnread().total === 0) fetchBellCounts();
      bellTimer = window.setInterval(fetchBellCounts, BELL_SAFETY_NET_MS);
      document.addEventListener('visibilitychange', onBellVisible);
      window.addEventListener('focus', onBellVisible);
    }
    return () => {
      bellSubscribers -= 1;
      if (bellSubscribers === 0) {
        if (bellTimer !== null) { clearInterval(bellTimer); bellTimer = null; }
        document.removeEventListener('visibilitychange', onBellVisible);
        window.removeEventListener('focus', onBellVisible);
      }
    };
  }, []);

  return { count: counts.count, total: counts.total, refresh: fetchBellCounts };
}


export default function NotificationsDrawer({ open, onClose, onCountChange }: {
  open: boolean;
  onClose: () => void;
  /** The header's badge follows what happens in here (read / read all). */
  onCountChange?: (count: number) => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const { user } = useAuth();
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [items, setItems] = useState<InAppNotification[]>([]);
  const [loading, setLoading] = useState(false);

  // Fresh every time it opens — cheap, and the list is the point of opening it.
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api.get('/notifications', { params: { limit: 30 } })
      .then((r) => setItems(r.data?.data ?? []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [open]);

  // Escape closes it, like every other overlay in the app.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const unread = items.filter((i) => !i.read_at).length;
  const visible = tab === 'unread' ? items.filter((i) => !i.read_at) : items;

  const openItem = async (n: InAppNotification) => {
    onClose();
    if (!n.read_at) {
      try {
        await api.post(`/notifications/${n.id}/read`);
        setItems((prev) => prev.map((it) => (it.id === n.id ? { ...it, read_at: new Date().toISOString() } : it)));
        onCountChange?.(Math.max(0, unread - 1));
      } catch { /* opening it matters more than the read flag */ }
    }
    const url = n.data?.action_url ?? n.data?.url;
    if (!url) return;
    /* Strip scheme + host so the SPA router takes the path, and the Laravel
       sub-folder base too (APP_URL is .../Cross_Border_Command/public) — the
       router has no route for it, so it 404s straight to the dashboard. */
    const path = String(url)
      .replace(/^https?:\/\/[^/]+/, '')
      .replace(/^.*\/public(?=\/)/, '') || '/';
    /* A notification names a page its recipient may not be allowed to open.
       A reporting manager is asked to decide their team's leave, but the
       approvals page under HRMS needs an hr.leave_approvals grant they often
       do not hold — following their own "Action required" notification landed
       them on Access Denied. The Inbox carries the same approvals, scoped to
       whoever is looking, and every role can open it. */
    navigate(canAccessPath(path.split('?')[0], user) ? path : '/inbox');
  };

  const markAllRead = async () => {
    try {
      await api.post('/notifications/read-all');
      const now = new Date().toISOString();
      setItems((prev) => prev.map((it) => ({ ...it, read_at: it.read_at ?? now })));
      onCountChange?.(0);
    } catch { /* silent */ }
  };

  if (!open) return null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[1200] bg-black/20" onMouseDown={onClose} />
      <aside
        ref={panelRef}
        className="fixed top-0 right-0 bottom-0 z-[1201] w-[420px] max-w-[92vw] bg-surface border-l border-border shadow-2xl flex flex-col animate-in slide-in-from-right duration-200"
        role="dialog"
        aria-label="Notifications"
      >
        <div className="flex items-center justify-between px-3 pt-3 pb-2">
          <h5 className="text-[15px] font-bold text-text leading-tight mb-0">Notifications</h5>
          <div className="flex items-center gap-4">
            {/* The unread filter as a switch, where it is looked for. The track
                must be block-level: as an inline span its width was ignored, so
                only the knob showed and it drifted over the close icon. */}
            <button
              type="button"
              role="switch"
              aria-checked={tab === 'unread'}
              onClick={() => setTab(tab === 'unread' ? 'all' : 'unread')}
              className="flex items-center gap-2 cursor-pointer select-none bg-transparent border-0 p-0"
              title="Only show unread"
            >
              <span className="text-[11.5px] text-muted whitespace-nowrap">Only show unread</span>
              {/* An explicit off colour: the border token is nearly the panel's
                  own white, which left the switch looking like an empty outline. */}
              <span
                className={`relative block flex-shrink-0 w-[34px] h-[18px] rounded-full transition-colors ${tab === 'unread' ? 'bg-primary' : 'bg-slate-300 dark:bg-slate-600'}`}
              >
                <span className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow transition-all ${tab === 'unread' ? 'left-[18px]' : 'left-[2px]'}`} />
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close"
              className="w-7 h-7 rounded-md text-muted hover:text-text hover:bg-surface-2 flex items-center justify-center cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Tabs left, Mark all read hard right. `ml-auto` on the button was
            not pushing it over — the split is structural now. */}
        <div className="flex items-center justify-between gap-4 px-3 border-b border-border">
          <div className="flex items-center gap-4">
            {([['all', `All (${items.length})`], ['unread', `Unread (${unread})`]] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`py-2 text-[12.5px] font-semibold transition-colors cursor-pointer border-b-2 ${tab === key ? 'text-primary border-primary' : 'text-muted border-transparent hover:text-text'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {unread > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              className="flex-shrink-0 text-[11.5px] text-primary hover:underline cursor-pointer whitespace-nowrap"
            >
              Mark all read
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-muted text-[12px]">Loading…</div>
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
              <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center mb-3">
                <Inbox size={22} className="text-primary" />
              </div>
              <h6 className="text-[13px] font-semibold text-text">{tab === 'unread' ? 'Nothing unread' : 'No new notifications'}</h6>
              <p className="text-[11px] text-muted mt-1">You&rsquo;re all caught up.</p>
            </div>
          ) : (
            groupByDay(visible).map(([label, group]) => (
              <div key={label}>
                <div className="px-3 pt-3 pb-1 text-[11.5px] font-bold text-muted uppercase tracking-wide">{label}</div>
                {group.map((n) => <NotificationRow key={n.id} item={n} viewerId={user?.id} onClick={() => openItem(n)} />)}
              </div>
            ))
          )}
        </div>

        <div className="border-t border-border px-3 py-2">
          <button
            type="button"
            onClick={() => { onClose(); navigate('/inbox'); }}
            className="text-[12px] font-semibold text-primary hover:underline cursor-pointer"
          >
            Show all in Inbox
          </button>
        </div>
      </aside>
    </>,
    document.body,
  );
}

/** Today / Yesterday / a date, the way a notification list reads. */
function groupByDay(items: InAppNotification[]): [string, InAppNotification[]][] {
  const out = new Map<string, InAppNotification[]>();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (const n of items) {
    const d = new Date(n.created_at);
    const day = new Date(d); day.setHours(0, 0, 0, 0);
    const diff = Math.round((today.getTime() - day.getTime()) / 86_400_000);
    const label = isNaN(d.getTime()) ? 'Earlier'
      : diff <= 0 ? 'Today'
        : diff === 1 ? 'Yesterday'
          : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    out.set(label, [...(out.get(label) ?? []), n]);
  }
  return [...out.entries()];
}

/** One row: what happened and when, then the thing itself, then its reference. */
/* Where a notification came from. The notification class is the reliable
   marker — each module writes its own rows — so the list can say "P2P · PO
   approval" or "HR · Leave" instead of leaving every line looking alike. */
function sourceOf(type: string): { module: string; what: string; icon: string; cls: string } {
  switch ((type || '').split('\\').pop()) {
    case 'PoGstApproval':
      return { module: 'P2P', what: 'PO approval', icon: 'ri-file-shield-2-line', cls: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300' };
    case 'PoPaymentRequest':
      return { module: 'P2P', what: 'Payment request', icon: 'ri-wallet-3-line', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' };
    case 'LeaveRequestNotification':
      return { module: 'HR', what: 'Leave request', icon: 'ri-calendar-check-line', cls: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300' };
    case 'HrSignatureRequest':
    case 'HrSignatureReminder':
      return { module: 'HR', what: 'Signature', icon: 'ri-quill-pen-line', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' };
    default:
      return { module: 'Update', what: '', icon: 'ri-notification-3-line', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300' };
  }
}

function NotificationRow({ item, onClick, viewerId }: { item: InAppNotification; onClick: () => void; viewerId?: number }) {
  const kind = item.data?.kind ?? '';
  const isUnread = !item.read_at;
  const src = sourceOf(item.type);
  /* What happened to it, separate from where it came from: one says P2P · PO
     approval, the other says whether it is waiting on you or already decided. */
  const state = (() => {
    switch (kind) {
      case 'submitted_to_approver': return { label: 'Waiting on you', cls: 'text-amber-700 dark:text-amber-400' };
      case 'cc_submitted': return { label: 'For information', cls: 'text-muted' };
      case 'approved': return { label: 'Approved', cls: 'text-emerald-700 dark:text-emerald-400' };
      case 'rejected': return { label: 'Rejected', cls: 'text-red-700 dark:text-red-400' };
      case 'cancelled': return { label: 'Cancelled', cls: 'text-muted' };
      case 'hr_signature_request': return { label: 'Waiting on you', cls: 'text-amber-700 dark:text-amber-400' };
      case 'hr_signature_reminder': return { label: 'Signature needed', cls: 'text-amber-700 dark:text-amber-400' };
      default: return { label: '', cls: 'text-muted' };
    }
  })();
  const meta = { icon: src.icon, cls: src.cls, label: state.label || src.what };

  const summary = item.data?.subject
    ?? item.data?.message
    ?? (item.data?.template ? `${item.data.action ?? 'Sign'}: ${item.data.template}` : 'New notification');

  const sentence = (() => {
    if (kind === 'hr_signature_reminder' || kind === 'hr_signature_request') {
      return [item.data?.code, item.data?.sender_name ? `from ${item.data.sender_name}` : null].filter(Boolean).join(' · ');
    }
    const { from_date: from, to_date: to, days } = item.data ?? {};
    if (from && to) {
      const f = new Date(from).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      const t = new Date(to).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      return `${item.data?.leave_type ?? 'Leave'} · ${f}${f !== t ? ` – ${t}` : ''} · ${days ?? 0} day${days === 1 ? '' : 's'}`;
    }
    return item.data?.message ?? item.data?.leave_type ?? '';
  })();

  const when = (() => {
    const d = new Date(item.created_at);
    if (isNaN(d.getTime())) return '';
    const mins = Math.floor((Date.now() - d.getTime()) / 60_000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  })();

  /* Whose signature the document is waiting on. With two or more signers the
     run reads Pending from the first signature onwards, so "Pending" alone says
     nothing about whether the next move is yours. */
  const pending = (() => {
    if (kind !== 'hr_signature_request' && kind !== 'hr_signature_reminder') return null;
    /* The server fills these from the run at read time, so they describe the
       document now, not when the notification was written. */
    const status = item.data?.run_status as string | undefined;
    const role = item.data?.pending_role as string | undefined;
    const who = item.data?.pending_user_id as number | undefined;
    const done = item.data?.signed_count as number | undefined;
    const all = item.data?.signers_total as number | undefined;
    const count = typeof done === 'number' && typeof all === 'number' && all > 1 ? ` · ${done}/${all} signed` : '';
    const grey = 'bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300';

    // Nobody is waiting any more — say so instead of naming a signer.
    if (status === 'Completed') return { text: 'All signed', title: 'Every signature is in', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300' };
    if (status === 'Cancelled') return { text: 'Cancelled', title: 'This request was cancelled', cls: grey };
    if (status === 'Rejected')  return { text: 'Declined', title: 'A signer declined this document', cls: grey };
    if (!role && !who) return null;

    const mine = !!who && !!viewerId && who === viewerId;
    /* Short, because the drawer is narrow: Self / RM / CEO is how these roles
       are spoken about; the full name rides on the tooltip. */
    const r = (role ?? '').toLowerCase();
    const label = mine ? 'Self'
      : r.includes('reporting') ? 'RM'
        : (r.includes('ceo') || r.includes('client')) ? 'CEO'
          : r.includes('employee') ? 'Employee'
            : (role || item.data?.pending_name || 'another signer');
    return {
      text: `Pending: ${label}${count}`,
      title: `Waiting on ${mine ? 'you' : (item.data?.pending_name || role || 'the next signer')}`
        + (typeof all === 'number' && all > 1 ? ` — ${done ?? 0} of ${all} signatures done` : ''),
      cls: mine
        ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
        : grey,
    };
  })();

  /* The code the notification is about — "PO/2026-27/007 needs your GST
     approval" — so the row carries its own reference line. */
  const ref = /([A-Z]{2,}\/[0-9-]+\/[0-9]+|[A-Z]{2,}-[0-9]+)/.exec(String(item.data?.subject ?? ''))?.[1] ?? null;

  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-start gap-3 px-3 py-2.5 text-left hover:bg-surface-2 transition-colors cursor-pointer"
    >
      <span className={`rounded-full flex-shrink-0 flex items-center justify-center ${meta.cls}`} style={{ width: 32, height: 32 }}>
        <i className={meta.icon} style={{ fontSize: 15 }} />
      </span>
      <div className="min-w-0 flex-grow">
        {/* Where it came from, before what it says: a leave request, a PO
            approval and a payment request all read alike otherwise. */}
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${src.cls}`}
          >
            {src.module}{src.what ? ` · ${src.what}` : ''}
          </span>
          {state.label && <span className={`text-[10.5px] font-semibold ${state.cls}`}>{state.label}</span>}

          <span className="text-[10.5px] text-muted ml-auto">{when}</span>
        </div>
        <div className="mt-1 text-[12.5px] font-semibold text-primary truncate">{summary}</div>
        <div className="text-[11.5px] text-muted leading-snug mt-0.5">{sentence}</div>
        {pending && (
          <div className="mt-1">
            <span title={pending.title}
                  className={`inline-block text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${pending.cls}`}>
              {pending.text}
            </span>
          </div>
        )}
        {ref && <div className="text-[10.5px] text-muted mt-0.5 font-mono truncate">{ref}</div>}
      </div>
      {isUnread && <span className="w-2 h-2 rounded-full bg-primary flex-shrink-0 mt-2" title="Unread" />}
    </button>
  );
}
