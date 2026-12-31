import { useState } from 'react';
import api from '../../../../api';
import {
  MasterDateField, MasterField, MasterFormGrid, MasterIcon, MasterInput, MasterPopup, MasterPopupButton, MasterPopupCard,
  MasterPopupNote, MasterSelectField, MasterTextarea,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import { apiErrors, apiMessage, dmy, hm12, istNow, textError } from '../../insights-productivity/meeting-planner/meetingModel';
import { BELL } from './RemindersListModal';
import { DEFAULT_TAT, dueMs, EARLY_OPTIONS, newSchedule, notesOf, remindersChanged, scheduleErrors, timeOf, timeOptions, toIsoDate, type Reminder } from './reminderModel';

type FieldKey = 'subject' | 'set_date' | 'due_time' | 'early_alert_minutes' | 'notes';
type Errors = Partial<Record<FieldKey, string>>;

const TITLE_MAX = 120;
const NOTES_MAX = 500;

export default function RemindersForLeadModal({ oppId, oppDate, editing, onClose, onSaved }: {
  oppId: string;
  oppDate?: string;
  editing?: Reminder | null;
  onClose: () => void;
  onSaved: (r: Reminder) => void;
}) {
  const toast = useToast();
  const today = istNow().date;
  const savedDate = toIsoDate(editing?.set_date);
  const savedTime = editing ? timeOf(editing) : '';
  const [fresh] = useState(newSchedule);
  const [subject, setSubject] = useState(editing?.subject ?? '');
  const [date, setDate] = useState(editing ? savedDate : fresh.date);
  const [time, setTime] = useState(editing ? savedTime : fresh.time);
  const [early, setEarly] = useState(editing ? String(editing.early_alert_minutes || '') : '15');
  const [notes, setNotes] = useState(editing ? notesOf(editing) : '');
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  const put = (key: FieldKey, set: (v: string) => void) => (v: string) => { set(v); setErrors(p => ({ ...p, [key]: undefined })); };

  const earlyLate = !!early && !!date && !!time && dueMs(date, time) > Date.now() && dueMs(date, time) - Number(early) * 60000 <= Date.now();

  const save = async () => {
    const moved = date !== savedDate || time !== savedTime;
    const when = !editing || moved ? scheduleErrors(date, time) : { date: undefined, time: undefined };
    const next: Errors = {
      subject: textError(subject, 'Reminder title', 3, TITLE_MAX) || undefined,
      set_date: when.date,
      due_time: !time ? 'Select a reminder time' : when.time,
      notes: notes.trim().length > NOTES_MAX ? `Notes cannot be more than ${NOTES_MAX} characters` : undefined,
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;

    const fd = new FormData();
    fd.append('opp_id', oppId);
    fd.append('subject', subject.trim());
    fd.append('set_date', date);
    fd.append('due_time', time);
    fd.append('early_alert_minutes', early);
    fd.append('tat', editing?.tat || DEFAULT_TAT);
    if (!editing) fd.append('status', 'In Progress');
    const iso = toIsoDate(oppDate);
    if (iso) fd.append('opp_date', iso);
    if (editing || notes.trim()) fd.append('notes', notes.trim());
    if (editing?.remark) fd.append('remark', '');

    setSaving(true);
    try {
      const { data } = await api.post<Reminder>(editing ? `/sales/reminders/${editing.id}` : '/sales/reminders', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success(editing ? 'Reminder updated' : 'Reminder saved', `${dmy(date)} · ${hm12(time)}`);
      remindersChanged();
      onSaved(data);
    } catch (e) {
      const bad = apiErrors(e) as Errors;
      setErrors(bad);
      if (!Object.keys(bad).length) toast.error('Save failed', apiMessage(e, 'Could not save the reminder'));
      setSaving(false);
    }
  };

  return (
    <MasterPopup size="form" width={700} busy={saving} onClose={onClose} icon={BELL(22, 2)}
      title={editing ? `Edit Reminder · ${editing.code || oppId}` : `Add Reminder · ${oppId}`}
      sub={editing ? `Update the reminder for ${oppId} — alerts are re-armed if the schedule or early alert changes.` : 'Save a reminder to this lead — you will be notified inside the system when it is due.'}
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Fields marked * are required</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} onClick={() => void save()}>{!saving && MasterIcon.check(14, 2.6)}{saving ? 'Saving…' : editing ? 'Update Reminder' : 'Save Reminder'}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={BELL(13)} title="Reminder Details" sub="Title, schedule and an optional early alert for this reminder">
        <MasterFormGrid cols={3}>
          <MasterField label="Reminder Title" required error={errors.subject} className="mk-span-full">
            <MasterInput autoFocus={!editing} maxLength={TITLE_MAX} placeholder="e.g. Follow up on quotation feedback" value={subject} tone={errors.subject ? 'error' : undefined}
              onChange={e => put('subject', setSubject)(e.target.value)} />
          </MasterField>
          <MasterField label="Reminder Date" required error={errors.set_date}>
            <MasterDateField value={date} onChange={put('set_date', setDate)} minDate={today} placeholder="Select date" invalid={!!errors.set_date} />
          </MasterField>
          <MasterField label="Reminder Time" required error={errors.due_time}>
            <MasterSelectField searchable={false} value={time} options={timeOptions(date, time)} onChange={put('due_time', setTime)} placeholder="Select time" invalid={!!errors.due_time} />
          </MasterField>
          <MasterField label="Early Alert" error={errors.early_alert_minutes} hint={earlyLate ? 'This early alert time has already passed' : undefined}>
            <MasterSelectField searchable={false} value={early} options={EARLY_OPTIONS} onChange={put('early_alert_minutes', setEarly)} placeholder="No early alert" invalid={!!errors.early_alert_minutes} />
          </MasterField>
          <MasterField label="Notes" error={errors.notes} className="mk-span-full" count={{ len: notes.length, max: NOTES_MAX }}>
            <MasterTextarea rows={3} maxLength={NOTES_MAX} placeholder="Anything to remember — talking points, documents to share… (optional)" value={notes}
              onChange={e => put('notes', setNotes)(e.target.value)} />
          </MasterField>
        </MasterFormGrid>
      </MasterPopupCard>
    </MasterPopup>
  );
}
