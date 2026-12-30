/** Read-only meeting details, with the status history the server keeps. */
import {
  MasterPopup, MasterPopupCard, MasterPopupButton, MasterPopupNote, MasterIcon, MkCode,
} from '../../../../components/master-kit';
import { InfoGrid, InfoItem, StatusPill } from './MeetingBits';
import { dmy, hm12, isFinal, type Meeting } from './meetingModel';
import { useAuth } from '../../../../contexts/AuthContext';

export default function MeetingViewPopup({ m, canEdit, onClose, onEdit }: { m: Meeting; canEdit: boolean; onClose: () => void; onEdit: () => void }) {
  const virt = m.mode === 'virtual';
  const withOpp = !!m.oppId;
  const n = m.notes;
  const { user } = useAuth();
  /* Who cancelled: the stored name (older rows), the creator, or the signed-in user when it was them. */
  const cancelBy = n.cancelBy || (n.cancelById && n.cancelById === user?.id ? user.name : '');
  const hist = n.postponed ?? [];
  const showHistory = hist.length > 0 || isFinal(m) || m.status === 'Postponed';

  return (
    <MasterPopup size="form" width={860} className="mk-mt-fade" icon={virt ? MasterIcon.video(null) : MasterIcon.mapPin(null)} title={`Meeting Details · ${m.code}`}
      sub={`${virt ? 'Virtual' : 'Physical'} meeting with ${m.personName}`} onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Read-only view of the meeting</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
        {!isFinal(m) && canEdit && <MasterPopupButton primary onClick={onEdit}>{MasterIcon.edit(14)}Edit Meeting</MasterPopupButton>}
      </>}>
      {/* Prototype mtfView: a meeting with an Opportunity ID shows "Opportunity & Attendee" (OPP ID, OPP date, customer, then
          the person); one without shows "Attendee Details" (the person only). */}
      <MasterPopupCard icon={MasterIcon.user(null)} title={withOpp ? 'Opportunity & Attendee' : 'Attendee Details'}
        sub={withOpp ? 'Linked opportunity and the person you are meeting' : 'Person you are meeting'}>
        <InfoGrid>
          {withOpp && <>
            <InfoItem label="Opportunity ID"><MkCode code={m.oppId} /></InfoItem>
            <InfoItem label="Opportunity Date">{dmy(m.oppDate)}</InfoItem>
            <InfoItem label="Customer">{m.customerName}</InfoItem>
          </>}
          <InfoItem label="Person Name">{m.personName}</InfoItem>
          <InfoItem label="Email">{m.email}</InfoItem>
          <InfoItem label="Contact No.">{m.phone}</InfoItem>
        </InfoGrid>
      </MasterPopupCard>

      <MasterPopupCard icon={virt ? MasterIcon.video(null) : MasterIcon.mapPin(null)} title="Meeting Details"
        sub={virt ? 'Platform, link, schedule and agenda' : 'Format, venue, schedule and agenda'}>
        <InfoGrid>
          <InfoItem label="Meeting Code"><MkCode code={m.code} /></InfoItem>
          <InfoItem label="Meeting Status"><StatusPill m={m} /></InfoItem>
          <InfoItem label="Created On">{`${dmy(m.createdAt)}${m.createdBy ? ` · ${m.createdBy}` : ''}`}</InfoItem>
          {virt ? <>
            <InfoItem label="Platform">{m.platform}</InfoItem>
            <InfoItem label="Meeting Link" span={2}>{m.link && <a className="mk-mt-a" href={m.link} target="_blank" rel="noopener noreferrer">{m.link}</a>}</InfoItem>
          </> : <>
            <InfoItem label="Meeting Type / Format">{m.platform}</InfoItem>
            <InfoItem label="Place / Venue" span={2}>{m.venue}</InfoItem>
          </>}
          <InfoItem label="Meeting Date">{dmy(m.date)}</InfoItem>
          <InfoItem label="Start Time">{hm12(m.start)}</InfoItem>
          <InfoItem label="End Time">{hm12(m.end)}</InfoItem>
          <InfoItem label="Meeting Agenda" span="full"><span className="mk-mt-pre">{m.agenda}</span></InfoItem>
        </InfoGrid>
      </MasterPopupCard>

      {showHistory && (
        <MasterPopupCard icon={MasterIcon.clock(null)} title="Status History" sub="Postponements, completion and cancellation with reasons">
          <div className="mk-mt-hist">
            {hist.map((p, i) => (
              <div key={p.at} className="mk-mt-hist__it">
                <span className="mk-mt-hist__ic">{MasterIcon.postpone(13)}</span>
                <div className="mk-mt-hist__b">
                  <b>Postponed{hist.length > 1 ? ` #${i + 1}` : ''} · {p.reason}</b>
                  <small>{dmy(p.from)} {hm12(p.fromStart)} → {dmy(p.to)} {hm12(p.toStart)}</small>
                  {p.note && <p>{p.note}</p>}
                </div>
                <span className="mk-mt-hist__at">{dmy(p.at)}<br />{p.by}</span>
              </div>
            ))}
            {m.status === 'Postponed' && hist.length === 0 && (
              <div className="mk-mt-hist__it">
                <span className="mk-mt-hist__ic">{MasterIcon.postpone(13)}</span>
                <div className="mk-mt-hist__b"><b>Postponed</b><small>Rescheduled to {dmy(m.date)} {hm12(m.start)}</small></div>
              </div>
            )}
            {m.status === 'Completed' && (
              <div className="mk-mt-hist__it">
                <span className="mk-mt-hist__ic is-ok">{MasterIcon.check(13, 2.6)}</span>
                <div className="mk-mt-hist__b"><b>Completed</b>{n.outcome ? <p>{n.outcome}</p> : <small>No outcome notes added</small>}</div>
                <span className="mk-mt-hist__at">{dmy(n.doneAt || m.date)}</span>
              </div>
            )}
            {m.status === 'Cancelled' && (
              <div className="mk-mt-hist__it">
                <span className="mk-mt-hist__ic is-no">{MasterIcon.xCircle(13)}</span>
                <div className="mk-mt-hist__b"><b>Cancelled{n.cancelReason ? ` · ${n.cancelReason}` : ''}</b>{n.cancelNote && <p>{n.cancelNote}</p>}</div>
                <span className="mk-mt-hist__at">{dmy(n.cancelAt || m.date)}{cancelBy && <><br />{cancelBy}</>}</span>
              </div>
            )}
          </div>
        </MasterPopupCard>
      )}
    </MasterPopup>
  );
}
