/** Mark as Completed, Postpone and Cancel: each shows the meeting, asks for the details, then saves. */
import { useState } from 'react';
import {
  MasterPopup, MasterPopupCard, MasterPopupButton, MasterPopupNote, MasterFormGrid, MasterField,
  MasterTextarea, MasterSelectField, MasterDateField, MasterIcon,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { meetingsApi } from '../salesTodoApi';
import { SummaryCard, TimeField } from './MeetingBits';
import {
  CANCEL_REASONS, DAY_END, DAY_START, OUTCOME_MAX, POSTPONE_REASONS, REMARKS_MAX, TIME_STEP,
  addDays, addNotes, apiErrors, apiMessage, dmy, fromMin, hm12, nextStepNow, notesOf, startsAt, toMeeting, toMin, toPayload, todayIso,
  type Meeting,
} from './meetingModel';

type Done = (m: Meeting) => void;
const reasonOptions = (l: string[]) => l.map(v => ({ value: v, label: v }));

/* ── Mark as Completed ── */
export function CompletePopup({ m, onClose, onDone }: { m: Meeting; onClose: () => void; onDone: Done }) {
  const toast = useToast();
  const [outcome, setOutcome] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const next = toMeeting(await meetingsApi.setStatus(m.id, 'Done'));
      addNotes(m.id, { outcome: outcome.trim(), doneAt: new Date().toISOString() });
      toast.success(`Meeting ${m.code} completed`, m.personName);
      onDone(next);
    } catch (e) {
      toast.error(`Could not complete ${m.code}`, apiMessage(e, 'Please try again.'));
    } finally { setBusy(false); }
  };

  return (
    <MasterPopup size="medium" width={720} className="mk-mt-act" icon={MasterIcon.check(null)} title={`Mark ${m.code} as Completed?`} sub="The meeting status changes to Completed"
      busy={busy} onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>The change is recorded against the meeting</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={() => void run()}>{!busy && MasterIcon.check(14, 2.6)}{busy ? 'Saving…' : 'Mark as Completed'}</MasterPopupButton>
      </>}>
      <SummaryCard m={m} />
      <MasterPopupCard icon={MasterIcon.checkCircle(null)} title="Completion Details" sub="Capture the outcome before closing the meeting">
        <MasterField label="Meeting Outcome / Minutes" hint="(optional)" count={{ len: outcome.length, max: OUTCOME_MAX }}>
          <MasterTextarea rows={3} maxLength={OUTCOME_MAX} placeholder="Key decisions, next steps, follow-up actions" value={outcome} onChange={e => setOutcome(e.target.value)} />
        </MasterField>
      </MasterPopupCard>
    </MasterPopup>
  );
}

/* Reason + remarks (remarks required when the reason is Other). */
function ReasonFields({ label, reasons, reason, note, err, onReason, onNote, notePlaceholder, wide, menuClassName, noCount }: {
  label: string; reasons: string[]; reason: string; note: string; err: { reason?: string; note?: string };
  onReason: (v: string) => void; onNote: (v: string) => void; notePlaceholder: string; wide?: boolean; menuClassName?: string; noCount?: boolean;
}) {
  return (
    <>
      <MasterField label={label} required fieldKey="reason" error={err.reason} className={wide ? 'mk-span-full' : undefined}>
        <MasterSelectField value={reason} options={reasonOptions(reasons)} placeholder="Select a reason" invalid={!!err.reason} onChange={onReason} menuClassName={menuClassName} />
      </MasterField>
      <MasterField label="Remarks" hint={reason === 'Other' ? undefined : '(required if reason is Other)'} required={reason === 'Other'}
        fieldKey="note" error={err.note} className={wide ? 'mk-span-full' : undefined} count={noCount ? undefined : { len: note.length, max: REMARKS_MAX }}>
        <MasterTextarea rows={3} maxLength={REMARKS_MAX} placeholder={notePlaceholder} value={note} onChange={e => onNote(e.target.value)} />
      </MasterField>
    </>
  );
}

const reasonErrors = (reason: string, note: string) => ({
  reason: reason ? '' : 'Select a reason',
  note: reason === 'Other' && !note.trim() ? 'Add remarks for the reason “Other”' : '',
});

/* ── Postpone ── */
export function PostponePopup({ m, toDate, onClose, onDone }: { m: Meeting; toDate?: string; onClose: () => void; onDone: Done }) {
  const toast = useToast();
  const { user } = useAuth();
  const today = todayIso();
  const times = notesOf(m.id).postponed?.length ?? 0;
  const [date, setDate] = useState(toDate && toDate >= today ? toDate : addDays(m.date > today ? m.date : today, 1));
  const [start, setStart] = useState(m.start);
  const [end, setEnd] = useState(m.end);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<{ date?: string; start?: string; end?: string; reason?: string; note?: string }>({});
  const [busy, setBusy] = useState(false);

  const startMin = date === today ? (toMin(nextStepNow()) > toMin(DAY_START) ? nextStepNow() : DAY_START) : DAY_START;
  const endMin = start ? fromMin(Math.min(toMin(start) + TIME_STEP, toMin(DAY_END))) : startMin;

  const onStart = (v: string) => {
    setStart(v);
    if (v && (!end || toMin(end) <= toMin(v))) setEnd(fromMin(Math.min(toMin(v) + 60, toMin(DAY_END))));
    setErr(p => ({ ...p, start: '', end: '' }));
  };

  const run = async () => {
    const e = {
      date: !date ? 'Pick the new meeting date' : date < today ? 'Pick today or a later date' : '',
      start: start ? '' : 'Select a start time',
      end: !end ? 'Select an end time' : start && toMin(end) <= toMin(start) ? 'End time must be after start time' : '',
      ...reasonErrors(reason, note),
    };
    if (Object.values(e).some(Boolean)) { setErr(e); return; }
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    if (date === today && toMin(start) <= nowMin) {
      setErr({ start: 'This start time has already passed' });
      toast.warning('New start time has already passed today', 'Pick a later time or another day.');
      return;
    }
    if (startsAt({ ...m, date, start }) <= startsAt(m)) {
      setErr({ date: 'Must be later than the current schedule' });
      toast.warning('Postponed slot must be later than the current schedule', `Currently ${dmy(m.date)} · ${hm12(m.start)}`);
      return;
    }
    setBusy(true);
    try {
      const next = toMeeting(await meetingsApi.update(m.id, toPayload(m, { date, start, end, status: 'Postponed' })));
      addNotes(m.id, { postponed: [{ from: m.date, fromStart: m.start, fromEnd: m.end, to: date, toStart: start, toEnd: end, reason, note: note.trim(), by: user?.name ?? 'You', at: new Date().toISOString() }] });
      toast.success(`Meeting ${m.code} postponed`, `New slot ${dmy(date)} · ${hm12(start)}`);
      onDone(next);
    } catch (ex) {
      const a = apiErrors(ex);
      setErr(p => ({ ...p, date: a.date, start: a.start_time, end: a.end_time }));
      toast.error(`Could not postpone ${m.code}`, apiMessage(ex, 'Please try again.'));
    } finally { setBusy(false); }
  };

  return (
    <MasterPopup size="medium" width={760} className="mk-mt-act" icon={MasterIcon.postpone(null)} title={`Postpone Meeting ${m.code}`}
      sub={times ? `Postponed ${times} time${times > 1 ? 's' : ''} already — pick the new slot` : 'Pick a new date and time for this meeting'}
      busy={busy} onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>The change is recorded against the meeting</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={() => void run()}>{!busy && MasterIcon.postpone(14, 2.4)}{busy ? 'Saving…' : 'Postpone Meeting'}</MasterPopupButton>
      </>}>
      <SummaryCard m={m} title="Current Schedule" />
      <MasterPopupCard icon={MasterIcon.postpone(null)} title="New Schedule" sub="Pick the new slot and the reason for postponing">
        <MasterFormGrid cols={3}>
          <MasterField label="New Meeting Date" required fieldKey="date" error={err.date}>
            <MasterDateField value={date} minDate={today} invalid={!!err.date} popupClassName="mk-mt-date-pop" onChange={v => { setDate(v); setErr(p => ({ ...p, date: '', start: '' })); }} />
          </MasterField>
          <MasterField label="New Start Time" required fieldKey="start" error={err.start}>
            <TimeField value={start} onChange={onStart} minTime={startMin} invalid={!!err.start} placeholder="Select start time" />
          </MasterField>
          <MasterField label="New End Time" required fieldKey="end" error={err.end}>
            <TimeField value={end} onChange={v => { setEnd(v); setErr(p => ({ ...p, end: '' })); }} minTime={endMin} invalid={!!err.end} placeholder="Select end time" />
          </MasterField>
          <ReasonFields wide label="Reason for Postponing" reasons={POSTPONE_REASONS} reason={reason} note={note} err={err}
            onReason={v => { setReason(v); setErr(p => ({ ...p, reason: '', note: '' })); }} onNote={v => { setNote(v); setErr(p => ({ ...p, note: '' })); }}
            notePlaceholder="Add details about the postponement (required when reason is Other)" />
        </MasterFormGrid>
      </MasterPopupCard>
    </MasterPopup>
  );
}

/* ── Cancel ── */
export function CancelPopup({ m, onClose, onDone }: { m: Meeting; onClose: () => void; onDone: Done }) {
  const toast = useToast();
  const { user } = useAuth();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<{ reason?: string; note?: string }>({});
  const [busy, setBusy] = useState(false);

  const run = async () => {
    const e = reasonErrors(reason, note);
    if (e.reason || e.note) { setErr(e); return; }
    setBusy(true);
    try {
      const next = toMeeting(await meetingsApi.setStatus(m.id, 'Cancelled'));
      addNotes(m.id, { cancelReason: reason, cancelNote: note.trim(), cancelAt: new Date().toISOString(), cancelBy: user?.name ?? 'You' });
      toast.success(`Meeting ${m.code} cancelled`, reason === 'Other' ? note.trim() : reason);
      onDone(next);
    } catch (ex) {
      toast.error(`Could not cancel ${m.code}`, apiMessage(ex, 'Please try again.'));
    } finally { setBusy(false); }
  };

  return (
    <MasterPopup size="medium" width={720} className="mk-mt-act mk-mt-red" icon={MasterIcon.xCircle(null)} title={`Cancel Meeting ${m.code}?`} sub="This meeting will be marked as Cancelled and locked"
      busy={busy} onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>The meeting stays in the list as Cancelled</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} className="mk-mt-btn-danger" onClick={() => void run()}>{!busy && MasterIcon.x(14, 2.6)}{busy ? 'Cancelling…' : 'Cancel Meeting'}</MasterPopupButton>
      </>}>
      <SummaryCard m={m} />
      <MasterPopupCard icon={MasterIcon.xCircle(null)} title="Cancellation Details" sub="Select why this meeting is being cancelled">
        <MasterFormGrid cols={1}>
          <ReasonFields label="Reason for Cancellation" reasons={CANCEL_REASONS} reason={reason} note={note} err={err}
            onReason={v => { setReason(v); setErr({}); }} onNote={v => { setNote(v); setErr(p => ({ ...p, note: '' })); }}
            notePlaceholder="Add details about the cancellation (required when reason is Other)" menuClassName="mk-mt-red-menu" noCount />
        </MasterFormGrid>
      </MasterPopupCard>
    </MasterPopup>
  );
}
