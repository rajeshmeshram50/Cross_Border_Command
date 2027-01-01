import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDmy } from '../../../../../utils/formatDmy';
import api from '../../../../../api';
import {
  MasterFieldSkeleton, MasterHeaderButton, MasterIcon, MasterPopup,
  MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupNote, MasterPopupTableBox, MasterRadioList, MasterTable, 
  MkId, MkLine, MkPill, MkSr, TableFooter, type MasterColumn,
} from '../../../../../components/master-kit';
import { useAuth } from '../../../../../contexts/AuthContext';
import { useToast } from '../../../../../contexts/ToastContext';
import LeadAckReasonModal, {
  BUCKETS, BucketChoices, ackIcon, listIcon, type LeadAckReason as Reason, type OppType as Bucket, type ReasonGroups as Reasons,
} from '../../../core-masters/lead-ack/LeadAckReasonModal';
import type { StageAcknowledgement } from '../SalesMatrixDetail';
import { VIEW_ONLY, type StageProps } from './stageTypes';
import '../../salesOpportunities.css';

const PER_PAGE = 4;

function MarkStatusPopup({ oppId, reasons, onClose, onSubmit }: {
  oppId: string;
  reasons: Reasons | null;
  onClose: () => void;
  onSubmit: (r: Reason) => void;
}) {
  const [bucket, setBucket] = useState<Bucket | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const list = bucket && reasons ? reasons[bucket] : [];
  const reason = list.find(r => String(r.id) === picked);

  return (
    <MasterPopup size="form" width={1280} className="mk-tight" onClose={onClose} icon={ackIcon(22, 2)} title="Mark Lead Acknowledgement Status" sub={`${oppId} · choose a status and one reason`}
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Entry is recorded with the current date &amp; time</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary disabled={!reason} onClick={() => { if (reason) onSubmit(reason); }}>{MasterIcon.check(14, 2.6)}Mark Acknowledgement</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={ackIcon(13)} title="How do you want to mark this opportunity?" sub={`Select the acknowledgement status for ${oppId}`}>
        <BucketChoices value={bucket} reasons={reasons} onSelect={b => { if (b !== bucket) { setBucket(b); setPicked(null); } }} />
      </MasterPopupCard>
      {bucket && (
        <MasterPopupCard icon={listIcon(13)} title={`Select Reason · ${BUCKETS[bucket].label}`}
          sub={`Choose one reason that best describes this status${reasons ? ` · ${list.length} reason${list.length === 1 ? '' : 's'}` : ''}`}>
          {!reasons ? <MasterFieldSkeleton height={80} /> : list.length ? (
            <MasterRadioList plain tone={BUCKETS[bucket].tone} ariaLabel="Reason" value={picked} onChange={setPicked}
              options={list.map(r => ({ value: String(r.id), title: r.reason }))} />
          ) : (
            <MasterPopupEmpty className="so-blank" icon={listIcon(20)} title="No active reasons for this status">Add one with <strong>Add New Reason</strong> or in the Lead Acknowledgement master.</MasterPopupEmpty>
          )}
        </MasterPopupCard>
      )}
    </MasterPopup>
  );
}

export default function Stage2LeadAcknowledgement({ header, onNext, reloadLead, canEnterNextStage, readOnly = false, footAction }: StageProps) {
  const toast = useToast();
  const { user } = useAuth();
  const canAddReason = user?.user_type === 'super_admin' || !!user?.permissions?.['sales.lead_ack_master']?.can_add;

  const [pending, setPending] = useState<StageAcknowledgement[]>([]);
  const saved = header.acknowledgements ?? [];
  const savedBefore = useRef(0);
  const acks = useMemo(() => {
    const landed = Math.max(0, saved.length - savedBefore.current);
    return [...pending.slice(landed), ...saved];
  }, [pending, saved]);
  const latest = acks[0]?.opportunity_type as Bucket | undefined;

  const [reasons, setReasons] = useState<Reasons | null>(null);
  const [popup, setPopup] = useState<'mark' | 'reason' | null>(null);
  const [page, setPage] = useState(1);
  const [advancing, setAdvancing] = useState(false);

  useEffect(() => {
    const active = (l?: Reason[]) => (l ?? []).filter(r => r.status === 'active');
    api.get<Partial<Reasons>>('/sales/lead-ack-reasons')
      .then(({ data }) => setReasons({ qualified: active(data.qualified), disqualified: active(data.disqualified), clarity_pending: active(data.clarity_pending) }))
      .catch(() => { setReasons({ qualified: [], disqualified: [], clarity_pending: [] }); toast.error('Load failed', 'Could not load acknowledgement reasons'); });
  }, [toast]);

  const openMark = () => {
    if (readOnly) {
      toast.warning('Not available', `${VIEW_ONLY}.`);
      return;
    }
    if (!header.leadId) {
      toast.warning('No lead in context', 'Open this stage from the Lead Worksheet to enable saving');
      return;
    }
    setPopup('mark');
  };

  const submit = async (r: Reason) => {
    const work = header.downstreamWork ?? [];
    if (r.opportunity_type !== 'qualified' && work.length > 0) {
      toast.error(
        r.opportunity_type === 'disqualified' ? 'Cannot disqualify this lead' : 'Cannot move this lead back',
        `This opportunity already carries ${work.join(' and ')}. Remove that work from Stage 3 onwards first — the status is open again once the lead is clean.`,
      );
      return;
    }
    const row: StageAcknowledgement = {
      id: -Date.now(), lead_ack_reason_id: r.id, opportunity_type: r.opportunity_type, dq_status: r.dq_status, reason_snapshot: r.reason, created_at: new Date().toISOString(),
    };
    savedBefore.current = saved.length;
    setPending([row]);
    setPopup(null);
    setPage(1);
    try {
      await api.post(`/sales/leads/${header.leadId}/acknowledgements`, { reason_ids: [r.id] });
      toast.success(`Lead marked as ${BUCKETS[r.opportunity_type].label}`, r.reason);
      await reloadLead?.();
    } catch (e: any) {
      toast.error('Save failed', e?.response?.data?.message ?? 'Could not save the acknowledgement');
    }
    setPending([]);
  };

  const onSaveAndNext = async () => {
    if (readOnly) {
      if ((header.leadStageId ?? 1) > 2) onNext();
      else toast.warning('View only', 'This opportunity cannot be changed or moved to the next stage.');
      return;
    }
    if (!header.leadId) {
      toast.warning('Open from worksheet', 'Re-enter this stage from the Lead Worksheet to save your progress.');
      return;
    }
    if (!latest) {
      toast.warning('Acknowledge the lead first', 'Use Mark Lead Ack. Status to record a status with a reason before moving to Stage 3.');
      return;
    }
    if (latest !== 'qualified') {
      toast.warning('Qualify the lead first', 'You cannot proceed further without qualifying the lead.');
      return;
    }
    if (canEnterNextStage && !canEnterNextStage()) return;

    setAdvancing(true);
    try {
      await api.put(`/sales/leads/${header.leadId}`, { lead_stage_id: 3 });
      toast.success('Stage advanced', 'Moving to Product Sourcing (Stage 3)…');
      await reloadLead?.();
      onNext();
    } catch (e: any) {
      toast.error('Could not advance', e?.response?.data?.message ?? 'Network or server error — please try again.');
    } finally {
      setAdvancing(false);
    }
  };

  const pageNo = Math.min(page, Math.max(1, Math.ceil(acks.length / PER_PAGE)));
  const start = (pageNo - 1) * PER_PAGE;
  const columns: MasterColumn<StageAcknowledgement>[] = [
    { key: 'sr', label: 'Sr. No', width: 70, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'at', label: 'Date & Time', width: 130, align: 'left', render: r => {
      const d = new Date(r.created_at);
      return <span className="mk-stack align-items-start"><MkId>{formatDmy(d)}</MkId><MkLine>{d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}</MkLine></span>;
    } },
    { key: 'status', label: 'Status', width: 150, render: r => { const b = BUCKETS[r.opportunity_type as Bucket]; return <MkPill tone={b?.tone} dot>{b?.label ?? r.opportunity_type}</MkPill>; } },
    { key: 'reason', label: 'Reason', width: 260, grow: true, align: 'left', render: r => <span className="tnc-txt so-s2-wrap">{r.reason_snapshot || '—'}</span> },
  ];

  return (
    <>
      <div className="so-stage-scroll">
        <MasterPopupCard icon={ackIcon(14)} title="Lead Acknowledgement Report" count={acks.length || undefined} sub="Status history for this lead · latest entry on top"
          actions={<>
            {canAddReason && <MasterHeaderButton className="cfh-bb" onClick={() => setPopup('reason')}><span>{MasterIcon.plus(13, 2.3)}</span><span>Add New Reason</span></MasterHeaderButton>}
            <MasterHeaderButton className="cfh-bb" aria-disabled={readOnly || undefined} title={readOnly ? VIEW_ONLY : undefined} onClick={openMark}><span>{ackIcon(13, 2.3)}</span><span>Mark Lead Ack. Status</span></MasterHeaderButton>
          </>}>
          {acks.length ? (
            <>
              <MasterPopupTableBox><MasterTable columns={columns} rows={acks.slice(start, start + PER_PAGE)} rowKey={r => r.id} empty="No entries" /></MasterPopupTableBox>
              <TableFooter plain total={acks.length} page={pageNo} pageSize={PER_PAGE} onPage={setPage} unit={acks.length === 1 ? 'entry' : 'entries'} />
            </>
          ) : (
            <MasterPopupEmpty className="so-blank" icon={ackIcon(20, 2)} title="No acknowledgement entries yet">
              Use <strong>Mark Lead Ack. Status</strong> to record the lead status with a reason. The latest entry always appears at the top.
            </MasterPopupEmpty>
          )}
        </MasterPopupCard>
      </div>

      {popup === 'mark' && <MarkStatusPopup oppId={header.oppId} reasons={reasons} onClose={() => setPopup(null)} onSubmit={r => void submit(r)} />}
      {popup === 'reason' && <LeadAckReasonModal reasons={reasons} onClose={() => setPopup(null)} onSaved={r => setReasons(p => (p ? { ...p, [r.opportunity_type]: [...p[r.opportunity_type], r] } : p))} />}

      {footAction && createPortal(
        <MasterHeaderButton busy={advancing} onClick={() => void onSaveAndNext()}>
          {advancing && <span className="mk-spin" aria-hidden="true" />}{advancing ? 'Advancing…' : <>Save &amp; Next{MasterIcon.chevronRight(13, 2.6)}</>}
        </MasterHeaderButton>,
        footAction,
      )}
    </>
  );
}
