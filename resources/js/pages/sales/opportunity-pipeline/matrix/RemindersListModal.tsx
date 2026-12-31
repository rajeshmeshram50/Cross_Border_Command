import { useEffect, useRef, useState, type ReactNode } from 'react';
import api from '../../../../api';
import { LeadTableSkeleton } from '../leadMeta';
import {
  MasterDateField, MasterField, MasterFormGrid, MasterIcon, MasterPopup, MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupEmpty,
  MasterPopupNote, MasterPopupTableBox, MasterSelectField, MasterTable, MasterTabs, MkAction, MkActions, MkCode, MkDash, MkPill, MkSr, MkStack,
  MkTwoLine, MasterTextarea, TableFooter, type MasterColumn, type MkTone,
} from '../../../../components/master-kit';
import { useAuth } from '../../../../contexts/AuthContext';
import { useToast } from '../../../../contexts/ToastContext';
import { InfoGrid, InfoItem } from '../../insights-productivity/meeting-planner/MeetingBits';
import { apiErrors, apiMessage, dmy, hm12, istNow } from '../../insights-productivity/meeting-planner/meetingModel';
import '../../insights-productivity/meeting-planner/MeetingPlanner.css';
import RemindersForLeadModal from './RemindersForLeadModal';
import {
  alertsSent, dayText, dueOf, EARLY_OPTIONS, earlyText, movesOf, newSchedule, notesOf, remindersChanged, scheduleErrors, stateOf, timeOf, timeOptions, timeText, toIsoDate,
  type Reminder, type ReminderState as State,
} from './reminderModel';
import '../salesOpportunities.css';

type Tab = 'all' | State;
type Dialog = { kind: 'add' } | { kind: 'edit' | 'view' | 'move' | 'done'; r: Reminder };

const PER_PAGE = 5;
const MOVE_NOTE_MAX = 300;
const DONE_NOTE_MAX = 500;
const TONE: Record<State, MkTone> = { Upcoming: 'cyan', 'Due Today': 'amber', Overdue: 'red', Done: 'green' };

const ALARM = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="13" r="8" /><path d="M12 9v4l2 2" /><path d="M5 3 2 6" /><path d="m22 6-3-3" />
  </svg>
);

export const BELL = (size: number | null = null, sw = 2.2) => (
  <svg width={size ?? undefined} height={size ?? undefined} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />
  </svg>
);

const StatePill = ({ r }: { r: Reminder }) => { const s = stateOf(r); return <MkPill tone={TONE[s]} dot>{s}</MkPill>; };

function Summary({ r, oppId }: { r: Reminder; oppId: string }) {
  return (
    <InfoGrid>
      <InfoItem label="Reminder ID">{r.code && <MkCode code={r.code} />}</InfoItem>
      <InfoItem label="Opportunity ID">{oppId && <MkCode code={oppId} />}</InfoItem>
      <InfoItem label="Status"><StatePill r={r} /></InfoItem>
      <InfoItem label="Reminder Title" span="full">{r.subject}</InfoItem>
      <InfoItem label="Reminder Date">{dayText(r)}</InfoItem>
      <InfoItem label="Reminder Time">{timeText(r)}</InfoItem>
      <InfoItem label="Early Alert">{earlyText(r.early_alert_minutes)}</InfoItem>
    </InfoGrid>
  );
}

function ReschedulePopup({ r, oppId, onClose, onSaved }: { r: Reminder; oppId: string; onClose: () => void; onSaved: (r: Reminder) => void }) {
  const toast = useToast();
  const today = istNow().date;
  const early0 = String(r.early_alert_minutes || '');
  const [at] = useState(() => (dueOf(r) > Date.now() ? { date: toIsoDate(r.set_date), time: timeOf(r) } : newSchedule()));
  const [date, setDate] = useState(at.date);
  const [time, setTime] = useState(at.time);
  const [early, setEarly] = useState(early0);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ date?: string; time?: string }>({});
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const next = scheduleErrors(date, time);
    if (!next.date && !next.time && date === toIsoDate(r.set_date) && time === timeOf(r) && early === early0) next.time = 'Pick a different date or time';
    setErrors(next);
    if (next.date || next.time) return;
    setBusy(true);
    try {
      const { data } = await api.post<Reminder>(`/sales/reminders/${r.id}/reschedule`, { set_date: date, due_time: time, early_alert_minutes: Number(early), note: note.trim() || null });
      toast.success(`Reminder ${r.code ? `${r.code} ` : ''}rescheduled`, `${dmy(date)} · ${hm12(time)}`);
      remindersChanged();
      onSaved(data);
    } catch (e) {
      const bad = apiErrors(e) as { set_date?: string; due_time?: string };
      if (bad.set_date || bad.due_time) setErrors({ date: bad.set_date, time: bad.due_time });
      else toast.error('Could not reschedule', apiMessage(e, 'Please try again.'));
      setBusy(false);
    }
  };

  return (
    <MasterPopup size="form" width={820} busy={busy} onClose={onClose} icon={BELL(22, 2)} title={`Reschedule Reminder · ${r.code || oppId}`} sub="Change the date and time — alerts are re-armed for the new schedule."
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Fields marked * are required</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={() => void save()}>{!busy && MasterIcon.check(14, 2.6)}{busy ? 'Saving…' : 'Reschedule'}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={BELL(13)} title="Current Reminder" sub={movesOf(r) ? `Rescheduled ${movesOf(r)} time${movesOf(r) > 1 ? 's' : ''} already` : 'Reminder as it is scheduled now'}><Summary r={r} oppId={oppId} /></MasterPopupCard>
      <MasterPopupCard icon={MasterIcon.postpone(13)} title="New Schedule" sub="Pick the new date and time for this reminder">
        <MasterFormGrid cols={3}>
          <MasterField label="New Reminder Date" required error={errors.date}>
            <MasterDateField value={date} minDate={today} placeholder="Select date" invalid={!!errors.date} onChange={v => { setDate(v); setErrors(p => ({ ...p, date: undefined })); }} />
          </MasterField>
          <MasterField label="New Reminder Time" required error={errors.time}>
            <MasterSelectField searchable={false} value={time} options={timeOptions(date, time)} placeholder="Select time" invalid={!!errors.time} onChange={v => { setTime(v); setErrors(p => ({ ...p, time: undefined })); }} />
          </MasterField>
          <MasterField label="Early Alert">
            <MasterSelectField searchable={false} value={early} options={EARLY_OPTIONS} placeholder="No early alert" onChange={setEarly} />
          </MasterField>
          <MasterField label="Reschedule Note" className="mk-span-full" count={{ len: note.length, max: MOVE_NOTE_MAX }}>
            <MasterTextarea rows={3} maxLength={MOVE_NOTE_MAX} placeholder="Why is this reminder being moved? (optional)" value={note} onChange={e => setNote(e.target.value)} />
          </MasterField>
        </MasterFormGrid>
      </MasterPopupCard>
    </MasterPopup>
  );
}

function DonePopup({ r, oppId, onClose, onSaved }: { r: Reminder; oppId: string; onClose: () => void; onSaved: (r: Reminder) => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.patch<Reminder>(`/sales/reminders/${r.id}/done`, { note: note.trim() || null });
      toast.success(`Reminder ${r.code ? `${r.code} ` : ''}marked as done`, r.subject);
      remindersChanged();
      onSaved(data);
    } catch (e) {
      toast.error('Update failed', apiMessage(e, 'Could not mark the reminder as done'));
      setBusy(false);
    }
  };

  return (
    <MasterPopup size="form" width={720} busy={busy} onClose={onClose} icon={BELL(22, 2)} title={`Mark ${r.code || 'Reminder'} as Done?`} sub="The reminder will be closed and no further alerts will be sent."
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Done reminders stop alerting and are locked</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={() => void save()}>{!busy && MasterIcon.check(14, 2.6)}{busy ? 'Saving…' : 'Mark as Done'}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={BELL(13)} title="Reminder Summary" sub="The reminder you are closing"><Summary r={r} oppId={oppId} /></MasterPopupCard>
      <MasterPopupCard icon={MasterIcon.checkCircle(13)} title="Completion" sub="Add an optional note about what was done">
        <MasterField label="Completion Note" count={{ len: note.length, max: DONE_NOTE_MAX }}>
          <MasterTextarea rows={3} maxLength={DONE_NOTE_MAX} placeholder="e.g. Called the customer — they confirmed the order (optional)" value={note} onChange={e => setNote(e.target.value)} />
        </MasterField>
      </MasterPopupCard>
    </MasterPopup>
  );
}

function Activity({ r }: { r: Reminder }) {
  const moves = [...(r.reschedules ?? [])].reverse();
  const { user } = useAuth();
  const alerts = user ? alertsSent(r, user.id) : [];
  if (!moves.length && !alerts.length && r.status !== 'Done') return null;
  return (
    <MasterPopupCard icon={MasterIcon.postpone(13)} title="Activity" sub="Reschedules, alerts and completion">
      <div className="mk-mt-hist so-hist">
        {alerts.map(a => (
          <div key={a.kind} className="mk-mt-hist__it">
            <span className="mk-mt-hist__ic so-rem-ic">{a.kind === 'early' ? ALARM : BELL(13)}</span>
            <div className="mk-mt-hist__b"><b>{a.kind === 'early' ? 'Early alert sent' : 'Due notification sent'}</b></div>
            <span className="mk-mt-hist__at">{dmy(a.at)}</span>
          </div>
        ))}
        {moves.map((m, i) => (
          <div key={m.id} className="mk-mt-hist__it">
            <span className="mk-mt-hist__ic">{MasterIcon.postpone(13)}</span>
            <div className="mk-mt-hist__b">
              <b>Rescheduled{moves.length > 1 ? ` #${i + 1}` : ''}</b>
              <small>{dmy(m.from_date)} {hm12(m.from_time.slice(0, 5))} → {dmy(m.to_date)} {hm12(m.to_time.slice(0, 5))}</small>
              {m.note && <p>{m.note}</p>}
            </div>
            <span className="mk-mt-hist__at">{dmy(m.created_at)}{m.creator?.name && <><br />{m.creator.name}</>}</span>
          </div>
        ))}
        {r.status === 'Done' && (
          <div className="mk-mt-hist__it">
            <span className="mk-mt-hist__ic is-ok">{MasterIcon.check(13, 2.6)}</span>
            <div className="mk-mt-hist__b"><b>Marked as Done</b>{r.done_note ? <p>{r.done_note}</p> : <small>No completion note added</small>}</div>
            <span className="mk-mt-hist__at">{dmy(r.done_at)}</span>
          </div>
        )}
      </div>
    </MasterPopupCard>
  );
}

export default function RemindersListModal({ oppId, oppDate, leadType, customer, start: first, onClose }: {
  customer?: string;
  start?: { kind: 'view' | 'done'; r: Reminder };
  oppId?: string;
  oppDate?: string;
  leadType?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const perm = user?.permissions?.['sales.workplace'];
  const all4 = user?.user_type === 'super_admin';
  const everyLead = !first && !oppId;
  const oppOf = (r: Reminder) => oppId || r.opp_id || '';
  const canAdd = all4 || !!perm?.can_add, canEdit = all4 || !!perm?.can_edit;
  const [rows, setRows] = useState<Reminder[] | null>(null);
  const [tab, setTab] = useState<Tab>('all');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog | null>(first ?? null);
  const req = useRef(0);

  const load = async () => {
    const mine = ++req.current;
    try {
      const { data } = await api.get<Reminder[]>('/sales/reminders', { params: { scope: 'mine', opp_id: oppId || undefined } });
      if (req.current === mine) setRows(data ?? []);
    } catch {
      if (req.current !== mine) return;
      setRows(p => p ?? []);
      toast.error('Load failed', 'Could not load reminders');
    }
  };
  useEffect(() => { if (!first) void load(); return () => { req.current++; }; }, [oppId]);

  const close = () => { if (first) onClose(); else setDialog(null); };
  const saved = (r: Reminder) => { close(); if (first) return; setRows(p => p && p.map(x => (x.id === r.id ? r : x))); void load(); };

  const all = rows ?? [];
  const list = tab === 'all' ? all : all.filter(r => stateOf(r) === tab);
  const pageNo = Math.min(page, Math.max(1, Math.ceil(list.length / PER_PAGE)));
  const start = (pageNo - 1) * PER_PAGE;
  const count = (t: Tab) => (rows ? (t === 'all' ? all.length : all.filter(r => stateOf(r) === t).length) : null);
  const tabs: [Tab, string, ReactNode][] = [
    ['all', 'All Reminders', MasterIcon.list(null)], ['Upcoming', 'Upcoming', MasterIcon.clock(null)], ['Due Today', 'Due Today', BELL()],
    ['Overdue', 'Overdue', MasterIcon.warning(null)], ['Done', 'Done', MasterIcon.checkCircle(null)],
  ];

  const columns: MasterColumn<Reminder>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Reminder ID', width: 112, render: r => (r.code ? <MkCode code={r.code} date={dmy(r.created_at)} /> : <MkDash />) },
    ...(everyLead ? [
      { key: 'opp', label: 'Opportunity ID', width: 112, render: r => (r.opp_id ? <MkCode code={r.opp_id} /> : <MkDash />) },
      { key: 'customer', label: 'Customer', width: 187, align: 'left', render: r => (r.display_name ? <div className="so-rem-cut"><MkTwoLine title={<span title={r.display_name}>{r.display_name}</span>} /></div> : <MkDash />) },
    ] as MasterColumn<Reminder>[] : []),
    { key: 'title', label: 'Reminder Title', width: everyLead ? 135 : 260, grow: true, align: 'left', render: r => (
      <div className="so-rem-cut"><MkTwoLine title={<span title={r.subject}>{r.subject}</span>} /></div>
    ) },
    { key: 'date', label: 'Reminder Date & Time', width: 150, render: r => (
      <MkStack><MkTwoLine center title={dayText(r)} sub={timeText(r) || undefined} />{r.status !== 'Done' && movesOf(r) > 0 && <MkPill tone="cyan">Rescheduled</MkPill>}</MkStack>
    ) },
    { key: 'early', label: 'Early Alert', width: 150, render: r => (r.early_alert_minutes ? <MkPill tone="cyan" icon={ALARM}>{earlyText(r.early_alert_minutes).replace(' before', '')}</MkPill> : <MkDash />) },
    { key: 'status', label: 'Status', width: 130, render: r => <StatePill r={r} /> },
    { key: 'act', label: 'Action', width: 210, render: r => {
      const done = r.status === 'Done', stop = done || !canEdit;
      const say = (label: string) => (done ? 'Locked — reminder is done' : canEdit ? label : 'You do not have permission to change reminders');
      return (
        <MkActions>
          <MkAction icon={MasterIcon.edit(null)} label={say('Edit Reminder')} disabled={stop} onClick={() => setDialog({ kind: 'edit', r })} />
          <MkAction soft icon={MasterIcon.eyeWide(null)} label="View Reminder Details" onClick={() => setDialog({ kind: 'view', r })} />
          <MkAction soft icon={MasterIcon.postpone(null)} label={say('Reschedule Reminder')} disabled={stop} onClick={() => setDialog({ kind: 'move', r })} />
          <MkAction soft icon={MasterIcon.checkCircle(null)} label={say('Mark as Done')} disabled={stop} onClick={() => setDialog({ kind: 'done', r })} />
        </MkActions>
      );
    } },
  ];

  return (
    <>
      {!first && <MasterPopup formHeader width={everyLead ? 1320 : 1180} onClose={onClose} icon={BELL(22, 2)} title={everyLead ? 'My Reminders' : `Reminders · ${oppId}`}
        sub={everyLead ? 'All reminders you have set across your sales opportunities.' : `${leadType || 'Lead'} — reminders saved to this opportunity with early alerts.`}
        footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>{everyLead ? <>Showing reminders across <b>all your leads</b></> : <>Changes apply to <b>{oppId}</b></>}</MasterPopupNote>}
        footer={<MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.6)}Done</MasterPopupButton>}>
        <MasterPopupCard icon={BELL(13)} title={everyLead ? 'My Reminders' : 'Lead Reminders'} count={all.length || undefined}
          sub={everyLead ? 'Every reminder you have set, with due status and early alerts' : 'Reminders saved to this lead — you are notified in the system when each one is due'}
          actions={everyLead ? undefined : <MasterPopupAction disabled={!canAdd} title={canAdd ? undefined : 'You do not have permission to add reminders'} onClick={() => setDialog({ kind: 'add' })}>{MasterIcon.plus(13, 2.6)}Add Reminder</MasterPopupAction>}>
          <div className="so-tabs-row">
            <MasterTabs<Tab> ariaLabel="Reminder status" value={tab} onChange={t => { setTab(t); setPage(1); }}
              tabs={tabs.map(([key, label, icon]) => ({ key, label, icon, count: count(key) }))} />
          </div>
          {!rows ? (
            <MasterPopupTableBox><LeadTableSkeleton columns={columns} rows={3} /></MasterPopupTableBox>
          ) : !list.length ? (
            <MasterPopupEmpty className="so-blank" icon={BELL(20, 2)} title={all.length ? `No ${tab === 'Done' ? 'completed' : tab.toLowerCase()} reminders` : 'No reminders set yet'}>
              {all.length ? 'Reminders in this status will appear here.' : everyLead ? <>Open a lead and use <strong>Reminders</strong> to set one.</> : <>Use <strong>Add Reminder</strong> to set a follow-up date and time for this opportunity.</>}
            </MasterPopupEmpty>
          ) : (
            <>
              <MasterPopupTableBox><MasterTable columns={columns} rows={list.slice(start, start + PER_PAGE)} rowKey={r => r.id} empty="No reminders" /></MasterPopupTableBox>
              <TableFooter plain total={list.length} page={pageNo} pageSize={PER_PAGE} onPage={setPage} unit={list.length === 1 ? 'reminder' : 'reminders'} />
            </>
          )}
        </MasterPopupCard>
      </MasterPopup>}

      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && (
        <RemindersForLeadModal oppId={dialog.kind === 'edit' ? oppOf(dialog.r) : oppId ?? ''} oppDate={oppDate} editing={dialog.kind === 'edit' ? dialog.r : null} onClose={close} onSaved={saved} />
      )}
      {dialog?.kind === 'move' && <ReschedulePopup r={dialog.r} oppId={oppOf(dialog.r)} onClose={close} onSaved={saved} />}
      {dialog?.kind === 'done' && <DonePopup r={dialog.r} oppId={oppOf(dialog.r)} onClose={close} onSaved={saved} />}
      {dialog?.kind === 'view' && (
        <MasterPopup size="form" width={900} onClose={close} icon={BELL(22, 2)} title={`Reminder Details${dialog.r.code ? ` · ${dialog.r.code}` : ''}`} sub={[`Reminder${oppOf(dialog.r) ? ` for ${oppOf(dialog.r)}` : ''}`, customer ?? dialog.r.display_name].filter(Boolean).join(' · ')}
          footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Read-only view of the reminder</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={close}>{first ? 'Close' : 'Back'}</MasterPopupButton>
            {dialog.r.status !== 'Done' && canEdit && <>
              <MasterPopupButton onClick={() => setDialog({ kind: 'edit', r: dialog.r })}>{MasterIcon.edit(14)}Edit</MasterPopupButton>
              <MasterPopupButton onClick={() => setDialog({ kind: 'done', r: dialog.r })}>{MasterIcon.checkCircle(14)}Mark as Done</MasterPopupButton>
              <MasterPopupButton primary onClick={() => setDialog({ kind: 'move', r: dialog.r })}>{MasterIcon.postpone(14)}Reschedule</MasterPopupButton>
            </>}
          </>}>
          <MasterPopupCard icon={BELL(13)} title="Reminder Details" sub="What this reminder is about">
            <InfoGrid>
              <InfoItem label="Reminder ID">{dialog.r.code && <MkCode code={dialog.r.code} />}</InfoItem>
              <InfoItem label="Opportunity ID">{oppOf(dialog.r) && <MkCode code={oppOf(dialog.r)} />}</InfoItem>
              <InfoItem label="Customer">{customer ?? dialog.r.display_name}</InfoItem>
              <InfoItem label="Reminder Title" span="full">{dialog.r.subject}</InfoItem>
              <InfoItem label="Notes" span="full">{notesOf(dialog.r) && <span className="mk-mt-pre">{notesOf(dialog.r)}</span>}</InfoItem>
            </InfoGrid>
          </MasterPopupCard>
          <MasterPopupCard icon={MasterIcon.clock(13)} title="Schedule & Alert" sub="When it is due and how you are alerted">
            <InfoGrid>
              <InfoItem label="Reminder Date">{dayText(dialog.r)}</InfoItem>
              <InfoItem label="Reminder Time">{timeText(dialog.r)}</InfoItem>
              <InfoItem label="Status"><StatePill r={dialog.r} /></InfoItem>
              <InfoItem label="Early Alert">{earlyText(dialog.r.early_alert_minutes)}</InfoItem>
              <InfoItem label="Created On">{[dmy(dialog.r.created_at), dialog.r.creator?.name].filter(Boolean).join(' · ')}</InfoItem>
              {dialog.r.attachment_url && <InfoItem label="Attachment"><a className="mk-mt-a" href={dialog.r.attachment_url} target="_blank" rel="noopener noreferrer">{dialog.r.attachment_original_name || 'Open attachment'}</a></InfoItem>}
              <InfoItem label="Times Rescheduled">{String(movesOf(dialog.r))}</InfoItem>
            </InfoGrid>
          </MasterPopupCard>
          <Activity r={dialog.r} />
        </MasterPopup>
      )}
    </>
  );
}
