import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LeadTableSkeleton } from '../leadMeta';
import {
  MasterIcon, MasterPopup, MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupNote, MasterPopupTableBox,
  MasterTable, MasterTabs, MkCode, MkEntity, MkLine, MkPill, MkSr, MkStack, MkTwoLine, TableFooter, type MasterColumn,
} from '../../../../components/master-kit';
import { useAuth } from '../../../../contexts/AuthContext';
import { useToast } from '../../../../contexts/ToastContext';
import { CancelPopup, CompletePopup, PostponePopup } from '../../insights-productivity/meeting-planner/MeetingActionPopups';
import { MeetingActions, StatusPill, WasTag, type MeetingHandlers } from '../../insights-productivity/meeting-planner/MeetingBits';
import MeetingFormPopup from '../../insights-productivity/meeting-planner/MeetingFormPopup';
import type { MeetingOpp } from '../../insights-productivity/meeting-planner/meetingOptions';
import MeetingViewPopup from '../../insights-productivity/meeting-planner/MeetingViewPopup';
import { dmy, initials, slot, toMeeting, type Meeting, type StatusFilter } from '../../insights-productivity/meeting-planner/meetingModel';
import '../../insights-productivity/meeting-planner/MeetingPlanner.css';
import { meetingAccess, meetingsApi } from '../../insights-productivity/salesTodoApi';
import '../salesOpportunities.css';

type Dialog = { kind: 'add' } | { kind: 'view' | 'edit' | 'done' | 'post' | 'cancel'; m: Meeting };

const PER_PAGE = 5;
const TABS: [StatusFilter, string, ReactNode][] = [
  ['all', 'All Meetings', MasterIcon.calendar(null)], ['Pending', 'Pending', MasterIcon.clock(null)], ['Postponed', 'Postponed', MasterIcon.postpone(null)],
  ['Completed', 'Completed', MasterIcon.checkCircle(null)], ['Cancelled', 'Cancelled', MasterIcon.xCircle(null)],
];

export default function MeetingsListModal({ opp, onClose }: { opp: MeetingOpp; onClose: () => void }) {
  const toast = useToast();
  const { user } = useAuth();
  const access = meetingAccess(user);
  const [rows, setRows] = useState<Meeting[] | null>(null);
  const [tab, setTab] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const req = useRef(0);

  const load = async () => {
    const mine = ++req.current;
    try {
      const data = await meetingsApi.all({ scope: 'all', opp_id: opp.id });
      if (req.current === mine) setRows(data.map(toMeeting));
    } catch {
      if (req.current !== mine) return;
      setRows(p => p ?? []);
      toast.error('Load failed', 'Could not load meetings');
    }
  };
  useEffect(() => { void load(); return () => { req.current++; }; }, [opp.id]);

  const close = () => setDialog(null);
  const saved = (m: Meeting) => {
    setRows(p => ((p ?? []).some(x => x.id === m.id) ? (p ?? []).map(x => (x.id === m.id ? m : x)) : [m, ...(p ?? [])]));
    close();
    void load();
  };
  const h = useMemo<MeetingHandlers>(() => ({
    onView: m => setDialog({ kind: 'view', m }), onEdit: m => setDialog({ kind: 'edit', m }), onDone: m => setDialog({ kind: 'done', m }),
    onPost: m => setDialog({ kind: 'post', m }), onCancel: m => setDialog({ kind: 'cancel', m }),
  }), []);
  const deny = (m: Meeting) => access.denyEdit(m.ownerId, m.canManage);

  const all = rows ?? [];
  const list = tab === 'all' ? all : all.filter(m => m.status === tab);
  const pageNo = Math.min(page, Math.max(1, Math.ceil(list.length / PER_PAGE)));
  const start = (pageNo - 1) * PER_PAGE;

  const columns: MasterColumn<Meeting>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_m, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Meeting Code', width: 110, render: m => <MkCode code={m.code} date={dmy(m.createdAt)} dateTitle="Created on" /> },
    { key: 'mode', label: 'Meeting Mode', width: 115, render: m => <MkPill icon={m.mode === 'virtual' ? MasterIcon.video(11) : MasterIcon.mapPin(11)}>{m.mode === 'virtual' ? 'Virtual' : 'Physical'}</MkPill> },
    { key: 'person', label: 'Person Name', width: 160, align: 'left', render: m => <MkEntity icon={initials(m.personName)} title={m.personName} fit /> },
    { key: 'contact', label: 'Contact Details', width: 165, grow: true, align: 'left', render: m => (
      <span className="so-left"><MkStack><MkLine icon={MasterIcon.phone(11)}>{m.phone || '-'}</MkLine><MkLine icon={MasterIcon.mail(11)} title={m.email}>{m.email || '-'}</MkLine></MkStack></span>
    ) },
    { key: 'platform', label: 'Platform / Type', width: 125, align: 'left', render: m => <MkLine strong>{m.platform || '-'}</MkLine> },
    { key: 'when', label: 'Meeting Date & Time', width: 150, render: m => <span className="mk-mt-when"><MkTwoLine title={dmy(m.date)} sub={slot(m)} /><WasTag m={m} /></span> },
    { key: 'status', label: 'Meeting Status', width: 120, render: m => <StatusPill m={m} /> },
    { key: 'act', label: 'Action', width: 260, render: m => <MeetingActions m={m} deny={deny(m)} h={h} /> },
  ];

  return (
    <>
      <MasterPopup formHeader width={1320} onClose={onClose} icon={MasterIcon.calendar(22, 2)} title={`Meetings · ${opp.id}`}
        sub="Schedule and track virtual and in-person meetings for the customer of this opportunity."
        footerStart={<MasterPopupNote icon={MasterIcon.info(13)}><span>Changes apply to <b>{opp.id}</b> and stay in sync with the Sales Meeting Planner</span></MasterPopupNote>}
        footer={<MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.6)}Done</MasterPopupButton>}>
        <MasterPopupCard icon={MasterIcon.calendar(14)} title="Opportunity Meetings" count={all.length || undefined}
          sub="Virtual and physical meetings linked to this opportunity · same records as the Sales Meeting Planner"
          actions={<MasterPopupAction disabled={!access.canAdd} title={access.canAdd ? undefined : 'You do not have permission to add meetings'} onClick={() => setDialog({ kind: 'add' })}>{MasterIcon.calendar(13)}Schedule Meeting</MasterPopupAction>}>
          <div className="so-tabs-row">
            <MasterTabs<StatusFilter> ariaLabel="Meeting status" value={tab} onChange={t => { setTab(t); setPage(1); }}
              tabs={TABS.map(([key, label, icon]) => ({ key, label, icon, count: rows ? (key === 'all' ? all.length : all.filter(m => m.status === key).length) : null }))} />
          </div>
          {!rows ? (
            <MasterPopupTableBox><LeadTableSkeleton columns={columns} rows={3} /></MasterPopupTableBox>
          ) : !list.length ? (
            <MasterPopupEmpty className="so-blank" icon={MasterIcon.calendar(20, 2)} title={all.length ? `No ${tab.toLowerCase()} meetings` : 'No meetings scheduled yet'}>
              {all.length ? 'Meetings with this status will appear here.' : <>Use <strong>Schedule Meeting</strong> above — it will also appear in the Sales Meeting Planner.</>}
            </MasterPopupEmpty>
          ) : (
            <>
              <MasterPopupTableBox><MasterTable columns={columns} rows={list.slice(start, start + PER_PAGE)} rowKey={m => m.id} empty="No meetings" /></MasterPopupTableBox>
              <TableFooter plain total={list.length} page={pageNo} pageSize={PER_PAGE} onPage={setPage} unit={list.length === 1 ? 'meeting' : 'meetings'} />
            </>
          )}
        </MasterPopupCard>
      </MasterPopup>

      {dialog?.kind === 'add' && <MeetingFormPopup opp={opp} onClose={close} onSaved={saved} />}
      {dialog?.kind === 'edit' && <MeetingFormPopup editing={dialog.m} onClose={close} onSaved={saved} />}
      {dialog?.kind === 'view' && <MeetingViewPopup m={dialog.m} canEdit={!deny(dialog.m)} onClose={close} onEdit={() => h.onEdit(dialog.m)} />}
      {dialog?.kind === 'done' && <CompletePopup m={dialog.m} onClose={close} onDone={saved} />}
      {dialog?.kind === 'post' && <PostponePopup m={dialog.m} onClose={close} onDone={saved} />}
      {dialog?.kind === 'cancel' && <CancelPopup forOpp m={dialog.m} onClose={close} onDone={saved} />}
    </>
  );
}
