import { useState, type ReactNode } from 'react';
import api, { activeBranchParam } from '../../../../api';
import {
  MasterChoice, MasterChoices, MasterField, MasterFieldNote, MasterFormGrid, MasterIcon, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote,
  MasterSegment, MasterTextarea, MkPill,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';

export type OppType = 'qualified' | 'disqualified' | 'clarity_pending';
export type Status = 'active' | 'inactive';
export type DQ = 'positive' | 'negative';
export type LeadAckReason = { id: number; opportunity_type: OppType; reason: string; status: Status; dq_status: DQ | null };
export type ReasonGroups = Record<OppType, LeadAckReason[]>;

export const LEAD_ACK_TYPE_LABELS: Record<OppType, string> = {
  qualified: 'Qualified Opportunity',
  disqualified: 'Disqualified Opportunity',
  clarity_pending: 'Clarity Pending Opportunity',
};

const REASON_MIN = 10;
const REASON_MAX = 120;

const svg = (children: ReactNode, size: number | null = null, sw = 2.2) => (
  <svg width={size ?? undefined} height={size ?? undefined} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
export const ackIcon = (size: number | null = null, sw = 2.2) => svg(<><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>, size, sw);
const filePlusIcon = (size: number) => svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="12" y1="18" x2="12" y2="12" /><line x1="9" y1="15" x2="15" y2="15" /></>, size, 2);

export const listIcon = (size: number) => svg(<><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></>, size);

export const BUCKETS: Record<OppType, { label: string; desc: string; tone: 'green' | 'red' | 'amber'; icon: ReactNode }> = {
  qualified: { label: 'Qualified', desc: 'The lead is genuine and ready to move forward', tone: 'green', icon: svg(<><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>) },
  disqualified: { label: 'Disqualified', desc: 'The lead cannot be converted into business', tone: 'red', icon: MasterIcon.xCircle(null) },
  clarity_pending: { label: 'Clarity Pending', desc: 'More information is needed before deciding', tone: 'amber', icon: MasterIcon.clock(null) },
};
const KEYS = Object.keys(BUCKETS) as OppType[];
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

export function BucketChoices({ value, reasons, counts, onSelect }: { value: OppType | null; reasons: ReasonGroups | null; counts?: boolean; onSelect: (b: OppType) => void }) {
  return (
    <MasterChoices cols={3}>
      {KEYS.map(k => (
        <MasterChoice key={k} tone={BUCKETS[k].tone} icon={BUCKETS[k].icon} title={BUCKETS[k].label} selected={value === k} onSelect={() => onSelect(k)}
          desc={counts && reasons ? <span className="d-flex flex-column align-items-start gap-2">{BUCKETS[k].desc}<MkPill dot tone={BUCKETS[k].tone}>{reasons[k].length} reason{reasons[k].length === 1 ? '' : 's'}</MkPill></span> : BUCKETS[k].desc} />
      ))}
    </MasterChoices>
  );
}

export default function LeadAckReasonModal({ reasons, editing = null, onClose, onSaved }: {
  reasons: ReasonGroups | null;
  editing?: LeadAckReason | null;
  onClose: () => void;
  onSaved: (row: LeadAckReason, mode: 'add' | 'edit') => void;
}) {
  const toast = useToast();
  const [bucket, setBucket] = useState<OppType | null>(editing?.opportunity_type ?? null);
  const [text, setText] = useState(editing?.reason ?? '');
  const [status, setStatus] = useState<Status>(editing?.status ?? 'active');
  const [dq, setDq] = useState<DQ>(editing?.dq_status ?? 'negative');
  const [saving, setSaving] = useState<'one' | 'more' | null>(null);
  const [added, setAdded] = useState(false);
  const [round, setRound] = useState(0);

  const max = Math.max(REASON_MAX, editing?.reason.length ?? 0);
  const value = clean(text);
  const same = !!editing && value === clean(editing.reason);
  const twin = value && !same && reasons ? KEYS.find(k => reasons[k].some(r => r.id !== editing?.id && clean(r.reason).toLowerCase() === value.toLowerCase())) : undefined;
  const error = !value ? (editing ? 'Reason is required' : '')
    : same ? ''
    : value.length < REASON_MIN ? `Reason must be at least ${REASON_MIN} characters (${value.length}/${REASON_MIN})`
    : !/[\p{L}\p{N}]/u.test(value) ? 'Reason must contain letters or numbers'
    : twin ? (twin === bucket ? `This reason already exists under ${BUCKETS[twin].label}` : `This reason already exists under ${BUCKETS[twin].label} — a reason can belong to one category only`)
    : '';
  const ok = !!bucket && !!value && !error;

  const save = async (more: boolean) => {
    if (!ok || !bucket || saving) return;
    setSaving(more ? 'more' : 'one');
    const isDq = bucket === 'disqualified';
    const reason = same ? editing!.reason : value.charAt(0).toUpperCase() + value.slice(1);
    try {
      if (editing) {
        const { data } = await api.put<LeadAckReason>(`/sales/lead-ack-reasons/${editing.id}`, { reason, status, ...(isDq ? { dq_status: dq } : {}) }, { params: activeBranchParam() });
        onSaved(data, 'edit');
        toast.success('Reason updated');
        onClose();
        return;
      }
      const { data } = await api.post<LeadAckReason>('/sales/lead-ack-reasons',
        { opportunity_type: bucket, reason, status: 'active', ...(isDq ? { dq_status: 'negative' } : {}) }, { params: activeBranchParam() });
      onSaved(data, 'add');
      toast.success(`Reason added to ${BUCKETS[bucket].label}`);
      if (!more) { onClose(); return; }
      setText('');
      setAdded(true);
      setRound(n => n + 1);
    } catch (e: any) {
      toast.error('Save failed', e?.response?.data?.message ?? 'Could not save the reason');
    }
    setSaving(null);
  };

  return (
    <MasterPopup size="form" width={1280} className="mk-tight" busy={!!saving} onClose={onClose} icon={editing ? MasterIcon.edit(22, 2) : filePlusIcon(22)}
      title={editing ? 'Edit Reason' : 'Add New Reason'} sub="Lead acknowledgement reason master · Qualified, Disqualified & Clarity Pending"
      footerStart={<MasterPopupNote>{bucket ? <span>{editing ? 'Editing in' : 'Adding to'} <b className={`is-${BUCKETS[bucket].tone}`}>{BUCKETS[bucket].label}</b></span> : 'Select a category to continue'}</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        {!editing && <MasterPopupButton disabled={!ok} busy={saving === 'more'} onClick={() => void save(true)}>{saving !== 'more' && MasterIcon.plus(14, 2.6)}Save &amp; Add Another</MasterPopupButton>}
        <MasterPopupButton primary disabled={!ok} busy={saving === 'one'} onClick={() => void save(false)}>{saving !== 'one' && MasterIcon.check(14, 2.6)}{editing ? 'Update Reason' : 'Save Reason'}</MasterPopupButton>
      </>}>
      {!editing && (
        <MasterPopupCard icon={MasterIcon.tag(13)} title="Step 1 · Select Reason Category" sub="Choose the acknowledgement status this reason belongs to">
          <BucketChoices counts value={bucket} reasons={reasons} onSelect={b => { setBucket(b); setAdded(false); }} />
        </MasterPopupCard>
      )}
      {bucket && (
        <MasterPopupCard icon={MasterIcon.edit(13)} title={<>{editing ? 'Edit Reason' : 'Step 2 · Enter Reason'}<span className="ms-2 text-capitalize"><MkPill dot tone={BUCKETS[bucket].tone}>{BUCKETS[bucket].label}</MkPill></span></>}
          sub={`Write one clear, complete sentence · it becomes selectable under ${BUCKETS[bucket].label} in Mark Lead Ack. Status`}>
          <MasterField label="Reason" required error={error} count={{ len: text.length, max }}>
            <MasterTextarea key={`${bucket}-${round}`} autoFocus rows={3} maxLength={max} placeholder={`Enter the reason for marking a lead as ${BUCKETS[bucket].label}`} value={text}
              onChange={e => { setText(e.target.value); setAdded(false); }} />
          </MasterField>
          {!error && (added && !value
              ? <MasterFieldNote tone="ok" icon={MasterIcon.check(12, 2.4)}>Reason added to {BUCKETS[bucket].label} · you can add another</MasterFieldNote>
              : ok && !editing
                ? <MasterFieldNote tone="ok" icon={MasterIcon.check(12, 2.4)}>Looks good — this reason will be added to {BUCKETS[bucket].label}</MasterFieldNote>
                : <MasterFieldNote>Minimum {REASON_MIN} characters</MasterFieldNote>)}
          {editing && (
            <div className="mt-2">
              <MasterFormGrid cols={2}>
                <MasterField label="Status" required>
                  <MasterSegment<Status> ariaLabel="Status" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
                </MasterField>
                {bucket === 'disqualified' && (
                  <MasterField label="DQ Status" required>
                    <MasterSegment<DQ> ariaLabel="DQ status" value={dq} onChange={setDq} options={[{ value: 'negative', label: 'Negative' }, { value: 'positive', label: 'Positive' }]} />
                  </MasterField>
                )}
              </MasterFormGrid>
            </div>
          )}
        </MasterPopupCard>
      )}
    </MasterPopup>
  );
}
