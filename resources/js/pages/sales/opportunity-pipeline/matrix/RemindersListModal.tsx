import { useEffect, useRef, useState, type ReactNode } from 'react';
import api from '../../../../api';
import { LeadTableSkeleton } from '../leadMeta';
import {
  MasterDateField, MasterField, MasterFormGrid, MasterIcon, MasterPopup, MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupEmpty,
  MasterPopupNote, MasterPopupTableBox, MasterSelectField, MasterTable, MasterTabs, MkAction, MkActions, MkClip, MkCode, MkDash, MkPill, MkSr, MkStack,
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




export default function RemindersListModal({ oppId, oppDate, leadType, customer, start: first, onClose }: {
  customer?: string;
  start?: { kind: 'view' | 'done'; r: Reminder };
  oppId: string;
  oppDate?: string;
  leadType?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const perm = user?.permissions?.['sales.workplace'];
  const all4 = user?.user_type === 'super_admin';
  const canAdd = all4 || !!perm?.can_add, canEdit = all4 || !!perm?.can_edit;
  const [rows, setRows] = useState<Reminder[] | null>(null);
  const [tab, setTab] = useState<Tab>('all');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog | null>(first ?? null);
  const req = useRef(0);

  const load = async () => {
    const mine = ++req.current;
    try {
      const { data } = await api.get<Reminder[]>('/sales/reminders', { params: { scope: 'mine', opp_id: oppId } });
      if (req.current === mine) setRows(data ?? []);
    } catch {
      if (req.current !== mine) return;
      setRows(p => p ?? []);
      toast.error('Load failed', 'Could not load reminders');
    }
  };
  useEffect(() => { if (!first) void load(); return () => { req.current++; }; }, [oppId]);

  const close = () => { if (first) onClose(); else setDialog(null); };
  const saved = () => { close(); if (!first) void load(); };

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
    { key: 'sr', label: 'Sr. No', width: 64, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Reminder ID', width: 120, render: r => (r.code ? <MkCode code={r.code} date={dmy(r.created_at)} /> : <MkDash />) },
    { key: 'title', label: 'Reminder Title', width: 260, grow: true, align: 'left', render: r => (
      <MkTwoLine title={<MkClip text={r.subject} max={60} />} sub={notesOf(r) ? <MkClip text={notesOf(r)} max={70} /> : undefined} />
    ) },
    { key: 'date', label: 'Reminder Date & Time', width: 150, render: r => (
      <MkStack><MkTwoLine center title={dayText(r)} sub={timeText(r) || undefined} />{r.status !== 'Done' && movesOf(r) > 0 && <MkPill tone="cyan">Rescheduled</MkPill>}</MkStack>
    ) },
    { key: 'early', label: 'Early Alert', width: 120, render: r => (r.early_alert_minutes ? <MkPill tone="cyan" icon={ALARM}>{earlyText(r.early_alert_minutes).replace(' before', '')}</MkPill> : <MkDash />) },
    { key: 'status', label: 'Status', width: 130, render: r => <StatePill r={r} /> },
    { key: 'act', label: 'Action', width: 204, render: r => {
      const done = r.status === 'Done', stop = done || !canEdit;
      const say = (label: string) => (done ? 'Locked — reminder is done' : canEdit ? label : 'You do not have permission to change reminders');
      return (
        <MkActions>
          <MkAction icon={MasterIcon.edit(null)} label={say('Edit Reminder')} disabled={stop} onClick={() => setDialog({ kind: 'edit', r })} />
        </MkActions>
      );
    } },
  ];

  return (
    <>
      {!first && <MasterPopup formHeader width={1180} onClose={onClose} icon={BELL(22, 2)} title={`Reminders · ${oppId}`} sub={`${leadType || 'Lead'} — reminders saved to this opportunity with early alerts.`}
        footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Changes apply to <b>{oppId}</b></MasterPopupNote>}
        footer={<MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.6)}Done</MasterPopupButton>}>
        <MasterPopupCard icon={BELL(13)} title="Lead Reminders" count={all.length || undefined} sub="Reminders saved to this lead — you are notified in the system when each one is due"
          actions={<MasterPopupAction disabled={!canAdd} title={canAdd ? undefined : 'You do not have permission to add reminders'} onClick={() => setDialog({ kind: 'add' })}>{MasterIcon.plus(13, 2.6)}Add Reminder</MasterPopupAction>}>
          <div className="so-tabs-row">
            <MasterTabs<Tab> ariaLabel="Reminder status" value={tab} onChange={t => { setTab(t); setPage(1); }}
              tabs={tabs.map(([key, label, icon]) => ({ key, label, icon, count: count(key) }))} />
          </div>
          {!rows ? (
            <MasterPopupTableBox><LeadTableSkeleton columns={columns} rows={3} /></MasterPopupTableBox>
          ) : !list.length ? (
            <MasterPopupEmpty className="so-blank" icon={BELL(20, 2)} title={all.length ? `No ${tab === 'Done' ? 'completed' : tab.toLowerCase()} reminders` : 'No reminders set yet'}>
              {all.length ? 'Reminders in this status will appear here.' : <>Use <strong>Add Reminder</strong> to set a follow-up date and time for this opportunity.</>}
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
        <RemindersForLeadModal oppId={oppId} oppDate={oppDate} editing={dialog.kind === 'edit' ? dialog.r : null} onClose={close} onSaved={saved} />
      )}
    </>
  );
}
