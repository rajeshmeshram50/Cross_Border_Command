import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import api from '../../../api';
import {
  MasterDetailText, MasterIcon, MasterListEmptyAction, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupTableBox, MasterTable, MasterTabs, MasterTimeline, MasterTimelineItem,
  MkAction, MkActions, MkDash, MkEntity, MkLine, MkMeter, MkPill, MkSr, type MasterColumn, type MkTone,
} from '../../../components/master-kit';
import { ShimmerTable } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { saveApiBlob } from '../../../utils/downloadFile';
import { formatDmy } from '../../../utils/formatDmy';

type Signer = {
  name?: string | null; email?: string | null; role?: string | null; status?: string | null; action_status?: string | null;
  viewed_at?: string | null; signed_at?: string | null; delivery_failed?: boolean; delivery_failed_at?: string | null; decline_reason?: string | null;
};
type Attempt = {
  id: number; status?: string | null; created_at?: string | null; viewed_at?: string | null; delivery_failed?: boolean;
  completed_at?: string | null; declined_at?: string | null; decline_reason?: string | null; recalled_at?: string | null; recall_reason?: string | null;
};
type SignRequest = Attempt & {
  updated_at?: string | null; signers?: Signer[]; attempts?: Attempt[]; reminder_count?: number; last_reminder_sent_at?: string | null; undelivered_recipients?: string[];
};
type Tab = 'timeline' | 'signers' | 'activity';
type Step = {
  key: string; icon: ReactNode; label: string; desc: string; badge: string; date?: string; people?: string[];
  state: 'done' | 'current' | 'idle'; tone: 'green' | 'amber' | 'red'; closedId?: number;
};
type Activity = { icon: ReactNode; label: string; date: string; tone: MkTone; status: string };

const LAYER = 12000;
const UNDELIVERED = [
  'UNDELIVERED', 'NOTDELIVERED', 'NOT_DELIVERED', 'DELIVERYFAILED', 'DELIVERY_FAILED',
  'BOUNCED', 'MAILBOUNCED', 'MAIL_BOUNCED', 'EMAILBOUNCED', 'EMAIL_BOUNCED',
];
const I = MasterIcon;
const BOUNCED = 'Delivery Failed / Bounced';

const when = (d?: string | null) => {
  const dt = d ? new Date(d) : null;
  return dt && !Number.isNaN(dt.getTime()) ? `${formatDmy(dt)}, ${dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : '—';
};
const time = (d?: string | null) => (d ? new Date(d).getTime() : NaN);
const earliest = (list: (string | null | undefined)[]) => list.filter((v): v is string => !!v).sort()[0] ?? null;
const lower = (v?: string | null) => String(v ?? '').toLowerCase();
const signerLabel = (s: Signer) => `${s.name || s.email || 'signer'}${s.role ? ` (${/^buyer$/i.test(s.role) ? 'customer' : s.role})` : ''}`;

const sentStep = (key: string, resent: boolean, at?: string | null): Step => ({
  key, icon: I.send(null), label: resent ? 'Resent for signature' : 'Sent for signature', desc: resent ? 'Document re-sent after the previous round' : 'Document sent via secure e-sign link',
  badge: 'Done', date: when(at), state: 'done', tone: 'green',
});
const closed = (a: Attempt, declined: boolean, people?: string[]): Omit<Step, 'key'> => (declined
  ? { icon: I.x(null), label: 'Declined', desc: a.decline_reason || 'A signer declined the document', badge: 'Declined', people, date: when(a.declined_at || a.created_at), state: 'done', tone: 'red', closedId: a.id }
  : { icon: I.x(null), label: 'Recalled', desc: a.recall_reason || 'The request was recalled', badge: 'Recalled', people, date: when(a.recalled_at || a.created_at), state: 'done', tone: 'amber', closedId: a.id });

function pastSteps(a: Attempt, k: number): Step[] {
  const status = lower(a.status);
  const last = (): Omit<Step, 'key'> => {
    if (a.delivery_failed) return { icon: I.x(null), label: BOUNCED, desc: 'The e-sign email could not be delivered to the signer. Correct the email address, then re-send.', badge: 'Delivery Failed', date: when(a.created_at), state: 'done', tone: 'red' };
    if (status === 'recalled') return closed(a, false);
    if (status === 'completed') return { icon: I.check(null), label: 'Signed & completed', desc: 'A previous round was completed', badge: 'Done', date: when(a.completed_at || a.created_at), state: 'done', tone: 'green' };
    if (status === 'declined' || status === 'rejected' || a.declined_at) return closed(a, true);
    return { icon: I.x(null), label: 'Closed without signature', desc: 'This round ended without a signature and was replaced by a new request.', badge: 'Closed', date: when(a.created_at), state: 'done', tone: 'amber' };
  };
  return [
    sentStep(`${a.id}-sent`, k > 0, a.created_at),
    ...(a.viewed_at && !a.delivery_failed ? [{ key: `${a.id}-view`, icon: I.eye(null), label: 'Reviewed by signer(s)', desc: 'Opened & reviewed by the signer(s)', badge: 'Done', date: when(a.viewed_at), state: 'done', tone: 'green' } as Step] : []),
    { key: `${a.id}-final`, ...last() },
  ];
}

function readRequest(d: SignRequest, sigId: number) {
  const status = lower(d.status);
  const signers = Array.isArray(d.signers) ? d.signers : [];
  const done = status === 'completed';
  const declined = status === 'declined';
  const recalled = status === 'recalled';
  const ended = done || declined || recalled;
  const reminders = Number(d.reminder_count ?? 0);
  const lastReminder = d.last_reminder_sent_at;
  const people = signers.map(s => s.name ?? s.email).filter((v): v is string => !!v);
  const bounced = signers.filter(s => s.delivery_failed);
  const failed = d.delivery_failed === true || bounced.length > 0;
  const bouncedTo = d.undelivered_recipients?.length ? d.undelivered_recipients : bounced.map(s => s.name || s.email || 'signer');
  const firstView = earliest(signers.map(s => s.viewed_at));
  const current = { ...d, id: sigId };

  const middle: Step = failed ? {
    key: 'progress', icon: I.x(null), label: BOUNCED, badge: 'Delivery Failed', people, state: 'done', tone: 'red',
    desc: `The e-sign email could not be delivered to ${bouncedTo.join(', ') || 'the signer'}. Correct the address, then re-send.`,
    date: when(earliest(bounced.map(s => s.delivery_failed_at)) ?? d.updated_at ?? d.created_at),
  } : {
    key: 'progress', icon: I.eye(null), people, tone: 'green', state: ended ? 'done' : 'current',
    label: ended ? 'Reviewed by signer(s)' : firstView ? 'Viewed document' : 'Awaiting signature',
    desc: ended ? 'Opened & reviewed by the signer(s)' : firstView ? 'Opened by the signer(s) — awaiting signature' : 'In progress — with the signer(s)',
    badge: ended ? 'Done' : firstView ? 'Viewed' : 'In Progress',
    date: ended ? when(firstView ?? d.updated_at ?? d.created_at) : firstView ? when(firstView) : undefined,
  };

  const before = (Array.isArray(d.attempts) ? d.attempts : [])
    .filter(a => a && a.id !== sigId && time(a.created_at) < time(d.created_at))
    .sort((a, b) => time(a.created_at) - time(b.created_at));
  const now: Step[] = [
    sentStep('sent', before.length > 0, d.created_at),
    middle,
    ...(reminders > 0 ? [{ key: 'reminders', icon: I.clock(null), label: `${reminders} reminder${reminders === 1 ? '' : 's'} sent`, desc: 'Automatic signing reminders', badge: 'Done', date: lastReminder ? when(lastReminder) : undefined, state: 'done', tone: 'amber' } as Step] : []),
    ...(declined || recalled ? [{ key: 'closed', ...closed(current, declined, people) }] : []),
    {
      key: 'final', icon: I.check(null), label: 'Signed & completed', desc: done ? 'All parties have executed the document' : 'Awaiting completion — the document is not yet fully signed',
      badge: done ? 'Completed' : 'Pending', people: done ? people : undefined, date: done ? when(d.completed_at) : undefined, state: done ? 'done' : 'idle', tone: 'green',
    },
  ];

  const start = time(d.created_at), end = time(lastReminder);
  const reminderDate = (i: number) => {
    if (i === reminders && lastReminder) return when(lastReminder);
    return reminders > 1 && end > start ? when(new Date(start + ((end - start) * i) / reminders).toISOString()) : '—';
  };
  const row = (icon: ReactNode, label: string, date?: string | null, tone: MkTone = 'green', text = 'Done'): Activity => ({ icon, label, date: when(date), tone, status: text });
  const viewed = signers.filter(s => s.viewed_at && !s.delivery_failed);
  const activity: Activity[] = [
    row(I.send(12), 'Document sent', d.created_at),
    ...bounced.map(s => row(I.x(12), `Delivery failed — ${signerLabel(s)}`, s.delivery_failed_at ?? d.updated_at, 'red', 'Bounced')),
    ...(viewed.length ? viewed.map(s => row(I.eye(12), `Viewed by ${signerLabel(s)}`, s.viewed_at)) : !failed && ended ? [row(I.eye(12), 'Viewed by signer', d.updated_at ?? d.created_at)] : []),
    ...Array.from({ length: reminders }, (_, i) => ({ ...row(I.clock(12), `Reminder #${i + 1}`), date: reminderDate(i + 1) })),
    ...signers.filter(s => s.signed_at).map(s => row(I.check(12), `Signed by ${signerLabel(s)}`, s.signed_at)),
    ...(done ? [row(I.check(12), 'Signed & completed', d.completed_at)] : declined ? [row(I.x(12), 'Declined', d.declined_at, 'red', 'Declined')] : recalled ? [row(I.x(12), 'Recalled', d.recalled_at, 'amber', 'Recalled')] : []),
  ];

  const pill: [MkTone, string] = done ? ['green', 'Completed'] : declined ? ['red', 'Declined'] : recalled ? ['amber', 'Recalled'] : failed ? ['red', 'Delivery Failed']
    : ['cyan', status === 'inprogress' ? 'In Progress' : status ? status[0].toUpperCase() + status.slice(1) : 'Sent'];
  const signerPill = (s: Signer): [MkTone, string] => {
    const action = String(s.action_status ?? '').toUpperCase();
    const own = lower(s.status);
    if (action === 'SIGNED' || own === 'signed' || s.signed_at) return ['green', 'Signed'];
    if (s.delivery_failed || own === 'undelivered' || UNDELIVERED.includes(action)) return ['red', 'Delivery Failed'];
    if (action === 'DECLINED' || own === 'declined') return ['red', 'Declined'];
    if ((action && !['UNOPENED', 'NOTVIEWED', 'UNRECEIVED'].includes(action)) || own === 'viewed' || s.viewed_at) return ['cyan', 'Viewed'];
    if (own === 'pending') return ['amber', 'Pending'];
    return done ? ['green', 'Signed'] : declined ? ['red', 'Declined'] : ['amber', 'Pending'];
  };
  const doneCount = now.filter(s => s.state === 'done').length;
  return { done, declined, closed: declined || recalled, signers, signerPill, activity, pill, steps: [...before.flatMap(pastSteps), ...now], doneCount, total: now.length, completedAt: d.completed_at, declineReason: d.decline_reason };
}

export function SigningTrackerModal({ sigId, code, onClose, onSettled }: {
  sigId: number;
  code: string;
  onClose: () => void;
  onSettled?: (status: string) => void;
}) {
  const toast = useToast();
  const [data, setData] = useState<SignRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('timeline');
  const [saving, setSaving] = useState<string | null>(null);
  const [reason, setReason] = useState<{ title: string; text: string } | null>(null);

  const settled = useRef(onSettled);
  settled.current = onSettled;
  const settledFor = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get<{ data?: SignRequest | null }>(`/clm/signature-requests/${sigId}`);
      const row = res.data?.data ?? null;
      setData(row);
      if (!row) setError('This signature request was not found.');
      const status = lower(row?.status);
      if (status && status !== 'inprogress' && settledFor.current !== sigId) {
        settledFor.current = sigId;
        settled.current?.(status);
      }
    } catch (e: any) {
      setError(e?.response?.data?.message ?? 'Could not load signing status.');
    } finally {
      setLoading(false);
    }
  }, [sigId]);
  useEffect(() => { void load(); }, [load]);

  const save = async (kind: 'signed' | 'certificate' | 'declined', id = sigId) => {
    if (saving) return;
    setSaving(`${kind}-${id}`);
    const path = { signed: 'view-file/0', certificate: 'certificate', declined: 'declined-file' }[kind];
    try {
      const res = await api.get<Blob>(`/clm/signature-requests/${id}/${path}`, { responseType: 'blob' });
      await saveApiBlob(res.data, `${(code || `sig-${id}`).replace(/[^a-z0-9\-_.]/gi, '_')}_${kind}.pdf`, 'pdf');
    } catch {
      toast.error('Download failed', 'This file is not available yet.');
    } finally {
      setSaving(null);
    }
  };

  const view = useMemo(() => (data ? readRequest(data, sigId) : null), [data, sigId]);
  const ready = !loading && !error && view;

  const signerColumns: MasterColumn<Signer>[] = view ? [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_, i) => <MkSr n={i + 1} /> },
    { key: 'name', label: 'Signer', width: 210, grow: true, align: 'left', render: s => <MkEntity icon={I.user(15)} title={s.name || s.email || '—'} maxChars={32}>{s.name && s.email ? <MkLine icon={I.mail(11)} title={s.email}>{s.email}</MkLine> : null}</MkEntity> },
    { key: 'role', label: 'Role', width: 100, render: s => <MkPill tone="grey">{s.role || 'Signer'}</MkPill> },
    { key: 'status', label: 'Status', width: 130, render: s => { const [tone, text] = view.signerPill(s); return <MkPill tone={tone} dot>{text}</MkPill>; } },
    { key: 'viewed', label: 'Viewed On', width: 150, render: s => (s.viewed_at ? <MkLine>{when(s.viewed_at)}</MkLine> : <MkDash />) },
    { key: 'signed', label: 'Signed On', width: 150, render: s => (s.signed_at || view.done ? <MkLine>{when(s.signed_at || view.completedAt)}</MkLine> : <MkDash />) },
    ...(view.declined ? [{
      key: 'reason', label: 'Reason', width: 100, render: (s: Signer) => {
        const text = view.signerPill(s)[1] === 'Declined' ? s.decline_reason || view.declineReason : '';
        return text ? <MkActions><MkAction icon={I.eye(15)} label="View full reason" onClick={() => setReason({ title: 'Decline reason', text })} /></MkActions> : <MkDash />;
      },
    }] : []),
  ] : [];
  const activityColumns: MasterColumn<Activity>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_, i) => <MkSr n={i + 1} /> },
    { key: 'label', label: 'Activity', width: 320, grow: true, align: 'left', render: a => <MkLine strong icon={a.icon} title={a.label}>{a.label}</MkLine> },
    { key: 'date', label: 'Date / Time', width: 170, render: a => (a.date === '—' ? <MkDash /> : <MkLine>{a.date}</MkLine>) },
    { key: 'status', label: 'Status', width: 120, render: a => <MkPill tone={a.tone} dot>{a.status}</MkPill> },
  ];

  const timeline = ready && (
    <MasterPopupCard icon={I.clock(null)} title="Signing Timeline" sub="Every step of this e-signature request" actions={<MkMeter variant="line" value={Math.round((view.doneCount / view.total) * 100)} tone="green" label={`${view.doneCount} / ${view.total} steps`} />}>
      <MasterTimeline>
        {view.steps.map(s => (
          <MasterTimelineItem key={s.key} icon={s.icon} tone={s.state === 'done' ? s.tone : s.state === 'current' ? 'amber' : 'teal'} note={s.desc}
            title={<>{s.label}<MkPill tone={s.state === 'done' ? s.tone : s.state === 'current' ? 'amber' : 'grey'} dot>{s.badge}</MkPill></>}
            by={s.people?.length ? s.people.join(', ') : undefined} at={s.date}>
            {s.closedId != null && (
              <MkActions>
                <MkAction showLabel soft icon={I.eye(13)} label="View full reason" onClick={() => setReason({ title: s.label === 'Recalled' ? 'Recall reason' : 'Decline reason', text: s.desc })} />
                <MkAction showLabel soft icon={I.download(13)} label="Download document" busy={saving === `declined-${s.closedId}`} disabled={!!saving} onClick={() => void save('declined', s.closedId)} />
              </MkActions>
            )}
          </MasterTimelineItem>
        ))}
      </MasterTimeline>
    </MasterPopupCard>
  );

  return (
    <>
      <MasterPopup formHeader width={960} zIndex={LAYER} icon={I.users(22, 2)} onClose={onClose} title="Signing Tracker" sub={`${code} · e-Signature lifecycle`}
        titleTag={ready ? <MkPill tone={view.pill[0]} dot>{view.pill[1]}</MkPill> : undefined}
        footerStart={<MasterPopupButton soft busy={loading} disabled={!!saving} onClick={() => void load()}>{!loading && I.replace(14)}Refresh</MasterPopupButton>}
        footer={<>
          {ready && view.closed ? (
            <MasterPopupButton soft busy={saving === `declined-${sigId}`} disabled={!!saving} onClick={() => void save('declined')}>{saving !== `declined-${sigId}` && I.download(14)}{view.declined ? 'Download declined document' : 'Download document'}</MasterPopupButton>
          ) : <>
            <MasterPopupButton soft busy={saving === `certificate-${sigId}`} disabled={!ready || !view.done || !!saving} title={ready && view.done ? 'Download the completion certificate' : 'Available once the document is completed'} onClick={() => void save('certificate')}>{saving !== `certificate-${sigId}` && I.fileCheck(14)}Download Certificate</MasterPopupButton>
            <MasterPopupButton soft busy={saving === `signed-${sigId}`} disabled={!ready || !view.done || !!saving} title={ready && view.done ? 'Download the signed PDF' : 'Available once the document is completed'} onClick={() => void save('signed')}>{saving !== `signed-${sigId}` && I.download(14)}Download signed PDF</MasterPopupButton>
          </>}
          <MasterPopupButton primary onClick={onClose}>Close</MasterPopupButton>
        </>}>
        <MasterTabs<Tab> ariaLabel="Signing details" value={tab} onChange={setTab} tabs={[
          { key: 'timeline', label: 'Signing Timeline', icon: I.clock(null), count: ready ? view.steps.length : null },
          { key: 'signers', label: 'Signer Details', icon: I.users(null), count: ready ? view.signers.length : null },
          { key: 'activity', label: 'Activity History', icon: I.list(null), count: ready ? view.activity.length : null },
        ]} />
        {loading ? <MasterPopupTableBox><ShimmerTable rows={4} cols={4} /></MasterPopupTableBox>
          : !ready ? <MasterPopupEmpty icon={I.warning(null)} title="Signing status could not be loaded">{error} <MasterListEmptyAction onClick={() => void load()}>Try again</MasterListEmptyAction></MasterPopupEmpty>
            : tab === 'timeline' ? timeline
              : tab === 'signers' ? (
                <MasterPopupCard icon={I.users(null)} title="Signer Details" count={view.signers.length} sub="Who signs this document and where each one stands">
                  {view.signers.length ? <MasterPopupTableBox><MasterTable columns={signerColumns} rows={view.signers} rowKey={s => view.signers.indexOf(s)} empty="" /></MasterPopupTableBox> : <MasterPopupEmpty icon={I.users(null)} title="No signers on this request" />}
                </MasterPopupCard>
              ) : (
                <MasterPopupCard icon={I.list(null)} title="Activity History" count={view.activity.length} sub="Everything that happened on this request, in order">
                  <MasterPopupTableBox><MasterTable columns={activityColumns} rows={view.activity} rowKey={a => view.activity.indexOf(a)} empty="" /></MasterPopupTableBox>
                </MasterPopupCard>
              )}
      </MasterPopup>
      {reason && (
        <MasterPopup width={520} zIndex={LAYER} icon={I.chat(20)} title={reason.title} sub={code} onClose={() => setReason(null)} footer={<MasterPopupButton primary onClick={() => setReason(null)}>Close</MasterPopupButton>}>
          <MasterPopupCard icon={I.chat(null)} title="Reason given"><MasterDetailText multiline>{reason.text}</MasterDetailText></MasterPopupCard>
        </MasterPopup>
      )}
    </>
  );
}
