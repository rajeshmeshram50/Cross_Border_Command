import { useEffect, useRef, useState } from 'react';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterField, MasterFieldNote, MasterTextarea, MasterIcon, MkClip, MkPill } from '../../../components/master-kit';
import { IC } from './ctcListKit';
import './ctc.css';

export type CtcRejectPopupProps = {
  code: string;
  title: string;
  type?: string;
  from?: string;
  counterparties?: number;
  status?: [string, 'ok' | 'p' | 'x' | 'c'];
  me?: string;
  meRole?: string;
  zIndex?: number;
  mode?: 'reject' | 'approve';
  onSubmit: (reason: string) => Promise<void>;
  onClose: () => void;
};

const MAX = { reject: 1000, approve: 500 };

export default function CtcRejectPopup(p: CtcRejectPopupProps) {
  const approve = p.mode === 'approve';
  const max = MAX[approve ? 'approve' : 'reject'];
  const label = approve ? 'Approve Contract' : 'Reject Contract';
  const icon = approve ? MasterIcon.check() : IC.ban;
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => { ref.current?.focus(); }, []);

  const submit = async () => {
    if (busy) return;
    const value = reason.trim();
    if (!value && !approve) { setErr('This field is required'); ref.current?.focus(); return; }
    setBusy(true);
    try {
      await p.onSubmit(value);
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : (approve ? 'Could not approve. Please try again.' : 'Could not reject. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const line = [p.type, p.from ? `from ${p.from}` : '', p.counterparties ? `${p.counterparties} counterpart${p.counterparties === 1 ? 'y' : 'ies'}` : '']
    .filter(Boolean).join(' · ');
  const TONE = { ok: 'green', p: 'teal', x: 'crimson', c: 'sky' } as const;

  return (
    <MasterPopup formHeader width={720} zIndex={p.zIndex} busy={busy} className="ctc-pop ctca"
      icon={icon}
      title={`${label} · ${p.code}`}
      sub={<MkClip text={p.title || 'Untitled contract'} max={70} />}
      onClose={p.onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Recorded as {[p.me || 'you', p.meRole].filter(Boolean).join(' · ')}</MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={p.onClose} disabled={busy}>Cancel</MasterPopupButton>
          <MasterPopupButton primary className={approve ? undefined : 'atq-go'} busy={busy} onClick={() => void submit()}>{!busy && icon}{label}</MasterPopupButton>
        </>
      )}
    >
      <div className="ctca-ctx">
        <span className="ctca-ctx__ic">{IC.doc}</span>
        <div className="ctca-ctx__t">
          <b><MkClip text={p.title || 'Untitled contract'} max={60} /></b>
          {line && <small><MkClip text={line} max={80} /></small>}
        </div>
        {p.status && <MkPill tone={TONE[p.status[1]]} dot>{p.status[0]}</MkPill>}
      </div>
      <MasterPopupCard icon={icon} title={approve ? 'Approval Remark' : 'Reason for Rejection'}
        sub={approve ? 'Optional · shared with the drafter and the other approvers' : `Returned to ${p.from || 'the drafter'} for revision`}>
        <div className="ctca-card">
          {!approve && (
            <MasterFieldNote tone="error" icon={MasterIcon.info()}>
              Rejecting marks this contract as Rejected and returns it to {p.from || 'the drafter'} for revision.
            </MasterFieldNote>
          )}
          <MasterField label={approve ? 'Approval remark' : 'Reason for rejection'} required={!approve} hint={approve ? '(optional)' : undefined}
            error={err || undefined}
            extra={<span className={`mk-f__count ctc-cnt${reason.length >= max ? ' is-full' : ''}`}><b>{reason.length.toLocaleString('en-IN')}</b>/<b>{max.toLocaleString('en-IN')}</b></span>}>
            <MasterTextarea ref={ref} rows={4} maxLength={max} value={reason} disabled={busy}
              placeholder={approve ? 'e.g. Approved — commercial and legal terms are in order' : 'e.g. Indemnity clause is one-sided — please revise'}
              onChange={e => { setReason(e.target.value); setErr(''); }} />
          </MasterField>
        </div>
      </MasterPopupCard>
    </MasterPopup>
  );
}
