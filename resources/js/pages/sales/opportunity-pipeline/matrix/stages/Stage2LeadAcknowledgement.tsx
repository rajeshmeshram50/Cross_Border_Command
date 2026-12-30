import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
import type { StageProps } from './stageTypes';
import '../../salesOpportunities.css';

const PER_PAGE = 4;


export default function Stage2LeadAcknowledgement({ header, onNext, reloadLead, canEnterNextStage, footAction }: StageProps) {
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
    if (!header.leadId) {
      toast.warning('No lead in context', 'Open this stage from the Lead Worksheet to enable saving');
      return;
    }
    setPopup('mark');
  };


  const onSaveAndNext = async () => {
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
      return <span className="mk-stack align-items-start"><MkId>{d.toLocaleDateString('en-GB')}</MkId><MkLine>{d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}</MkLine></span>;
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
