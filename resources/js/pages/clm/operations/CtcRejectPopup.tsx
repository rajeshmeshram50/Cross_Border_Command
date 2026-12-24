import { useEffect, useRef, useState } from 'react';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MasterIcon } from '../../../components/master-kit';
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

  return (
    <MasterPopup className="ctc-pop"
      size="medium"
      width={1180}
      zIndex={p.zIndex}
      icon={icon}
      title={`${label} · ${p.code}`}
      sub={p.title}
      busy={busy}
      onClose={p.onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Recorded as {[p.me || 'you', p.meRole].filter(Boolean).join(' · ')}</MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={p.onClose} disabled={busy}>Cancel</MasterPopupButton>
          <MasterPopupButton primary className={approve ? undefined : 'atq-go'} busy={busy} onClick={() => void submit()}>{!busy && icon}{label}</MasterPopupButton>
        </>
      )}
    >
      <div className="atq">
        <div className="atq-ctx">
          <span className="atq-av">{IC.doc}</span>
          <div><b>{p.title}</b>{line && <small>{line}</small>}</div>
          {p.status && <span className={`ata-my is-${p.status[1]}`}>{p.status[0]}</span>}
        </div>
        {!approve && (
          <div className="atq-warn">
            {MasterIcon.info()}
            <span>Rejecting marks this contract as <b>Rejected</b> and returns it to {p.from || 'the drafter'} for revision.</span>
          </div>
        )}
        <div className={`atq-f${err ? ' is-err' : ''}`}>
          <label htmlFor="atq-reason">{approve ? <>Approval remark <span className="atq-opt">(optional)</span></> : <>Reason for rejection <i>*</i></>}</label>
          <textarea
            className="mk-scrollbar"
            id="atq-reason"
            ref={ref}
            rows={4}
            maxLength={max}
            value={reason}
            disabled={busy}
            placeholder={approve ? 'e.g. Approved — commercial and legal terms are in order' : 'e.g. Indemnity clause is one-sided — please revise'}
            onChange={e => { setReason(e.target.value); setErr(''); }}
          />
          <div className="atq-f__ft">
            <span>{err}</span>
            <small>{reason.length}/{max}</small>
          </div>
        </div>
      </div>
    </MasterPopup>
  );
}
