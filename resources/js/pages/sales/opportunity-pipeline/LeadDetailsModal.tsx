import { Fragment, useEffect, useState, type ReactNode } from 'react';
import api from '../../../api';
import { mailComposeLink } from '../core-masters/partyOrigin';
import { useToast } from '../../../contexts/ToastContext';
import {
  MasterFormGrid, MasterIcon, MasterPersonLine, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote,
  MkBadge, MkClip, MkCodeChip, MkPill, MkRow,
} from '../../../components/master-kit';
import { Shimmer } from '../../../components/ui/Shimmer';
import type { Lead } from './SalesLeadWorksheet';
import { LINE, PULSE, initialsOf } from './leadMeta';
import './salesOpportunities.css';

type ServerLead = {
  sender_address: string | null;
  sender_city: string | null;
  sender_state: string | null;
  sender_pincode: string | null;
};

const icon = (shape: ReactNode, size = 13) => <svg {...LINE} width={size} height={size}>{shape}</svg>;
const ASSIGN = <><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></>;
const STAGES: [string, ReactNode][] = [
  ['Inquiry Received', <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />],
  ['Lead Acknowledgement', <><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>],
  ['Product Sourcing', <><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>],
  ['Price Shared', <><line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></>],
  ['Quotation to PI Conversion', <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="9" y1="15" x2="15" y2="15" /></>],
  ['Victory Stage', <><path d="M8 21h8" /><path d="M12 17v4" /><path d="M7 4h10v5a5 5 0 0 1-10 0z" /><path d="M17 5h3v2a3 3 0 0 1-3 3" /><path d="M7 5H4v2a3 3 0 0 0 3 3" /></>],
];
const TAG = <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />;
const ARROW = <polyline points="9 18 15 12 9 6" />;


const STEP_FLAG = { done: 'Completed', now: 'In Progress', stopped: 'Stopped', pending: 'Pending' };

const row = (shape: ReactNode, name: string, value: ReactNode) => (
  <div className="so-asg-row"><span className="so-ldm-row-icon">{shape}</span><div className="so-ldm-text"><span className="so-ldm-label">{name}</span>{value}</div></div>
);
const plain = (value: ReactNode) => <span className="so-ldm-value">{value || <span className="so-ldm-none">Not added</span>}</span>;

export default function LeadDetailsModal({ lead, ownerRole, onAssign, onClose }: {
  lead: Lead; ownerRole?: string; onAssign?: () => void; onClose: () => void;
}) {
  const toast = useToast();
  const [more, setMore] = useState<ServerLead | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    api.get<{ data: ServerLead }>(`/sales/leads/${lead.id}`)
      .then(({ data }) => { if (live) setMore(data.data); })
      .catch(() => { if (live) { setFailed(true); toast.error('Load failed', 'Could not load lead details'); } });
    return () => { live = false; };
  }, [lead.id]);

  const stopped = lead.status === 'disqualified';
  const percent = Math.round((100 * (lead.stageId - 1)) / (STAGES.length - 1));
  const strong = `so-ldm-strong${stopped ? ' is-stopped' : ''}`;
  const location = more ? [more.sender_address, more.sender_city, more.sender_state, lead.country, more.sender_pincode].filter(Boolean).join(', ') : lead.place;

  return (
    <MasterPopup
      size="wide" width={980} icon={MasterIcon.eyeWide(22)} title="Lead Details" sub="Complete information of this sales opportunity" onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Lead ID <b>{lead.oppId}</b></MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
          {onAssign && <MasterPopupButton primary onClick={onAssign}>{icon(ASSIGN, 14)}{lead.owner ? 'Reassign Lead' : 'Assign Lead'}</MasterPopupButton>}
        </>
      )}
    >
      <MasterPopupCard icon={icon(PULSE)} title="Lead Stage" sub="Where this lead stands in the sales journey"
        actions={(
          <span className={stopped ? 'so-ldm-sum so-ldm-sum-stop' : 'so-ldm-sum'}>
            <span>Step <b className={strong}>{lead.stageId}</b> of {STAGES.length}</span><i className="so-ldm-sum-dot" /><span><b className={strong}>{percent}%</b> complete</span>
          </span>
        )}>
        <div className="so-ldm-steps">
          {STAGES.map(([name, shape], i) => {
            const n = i + 1;
            const state = n < lead.stageId ? 'done' : n > lead.stageId ? 'pending' : stopped ? 'stopped' : 'now';
            return (
              <Fragment key={name}>
                {i > 0 && <span className={n <= lead.stageId ? 'so-ldm-arrow so-ldm-arrow-on' : 'so-ldm-arrow'}>{icon(ARROW, 14)}</span>}
                <div className={`so-ldm-step is-${state}`}>
                  <i className="so-ldm-bar" />
                  <span className="so-ldm-no">STEP 0{n}</span>
                  <span className="so-ldm-tile">{icon(shape, 16)}{n < lead.stageId && <span className="so-ldm-tick">{MasterIcon.check(9)}</span>}</span>
                  <b className="so-ldm-name">{name}</b>
                  <span className="so-ldm-flag">{STEP_FLAG[state]}</span>
                </div>
              </Fragment>
            );
          })}
        </div>
      </MasterPopupCard>
      <MasterFormGrid cols={2}>
        <MasterPopupCard icon={MasterIcon.user(13)} title="Customer & Contact" sub="Who enquired and how to reach them">
          <div className="so-anl-rows">
            <div className="so-ldm-person">
              <span className="so-ldm-avatar">{initialsOf(lead.customer) || '?'}</span>
              <div className="so-ldm-text">
                <MkRow><b className="so-ldm-person1"><MkClip text={lead.customer || '—'} max={34} /></b>{lead.customerCode && <MkCodeChip>{lead.customerCode}</MkCodeChip>}</MkRow>
                {lead.mapped ? <MkPill tone="cyan" icon={MasterIcon.check(10)}>Existing Customer</MkPill> : lead.customer && <MkPill tone="amber">New Customer</MkPill>}
              </div>
            </div>
            {row(MasterIcon.phone(13), 'Mobile Number', plain(lead.phone && <a className="so-ldm-link" href={`tel:${lead.phone}`}>{lead.phone}</a>))}
            {row(icon(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>), 'Email', plain(lead.email && <a className="so-ldm-link" {...mailComposeLink(lead.email)}>{lead.email}</a>))}
            {row(icon(<><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M9 22v-4h6v4" /></>), 'Company', plain(lead.company))}
            {row(MasterIcon.mapPin(13), 'Location', !more && !failed ? <Shimmer height={16} width={180} radius={6} /> : plain(location))}
          </div>
        </MasterPopupCard>
        <MasterPopupCard icon={icon(<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />)} title="Opportunity" sub="Lead identity, status and ownership">
          <div className="so-anl-rows">
            {row(icon(TAG), 'Opportunity ID & Date', (
              <MkRow><MkCodeChip>{lead.oppId}</MkCodeChip>{lead.date && <span className="so-ldm-date"><span className="so-ldm-date-icon">{MasterIcon.calendar(12)}</span>{lead.date}</span>}</MkRow>
            ))}
            {row(icon(PULSE), 'Lead Type & Source', <MkRow><MkPill tone="cyan">{lead.type}</MkPill>{lead.source && <MkPill tone="cyan" icon={icon(TAG, 10)}>{lead.source}</MkPill>}</MkRow>)}
            {row(MasterIcon.star(13), 'Lead Status', (
              <MkRow>
                {stopped ? <MkPill tone="red" dot>Disqualified</MkPill>
                  : lead.status === 'qualified' ? <MkPill tone="green" dot>Qualified</MkPill> : <MkPill tone="grey" dot>New / Not Reviewed</MkPill>}
                {lead.keyOpportunity && <span className="so-ldm-key"><MkBadge><svg {...LINE} width={11} height={11} fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>Key Opportunity</MkBadge></span>}
              </MkRow>
            ))}
            {row(icon(ASSIGN), 'Assigned To', lead.owner ? <div className="so-ldm-owner"><MasterPersonLine avatar={initialsOf(lead.owner) || '?'} name={lead.owner} sub={ownerRole} /></div> : <MkPill tone="grey">Unassigned</MkPill>)}
          </div>
        </MasterPopupCard>
      </MasterFormGrid>
    </MasterPopup>
  );
}
