import { type ReactNode } from 'react';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MkClip } from '../../../components/master-kit';
import { inits } from './clmOpsData';
import { CtcClampQuote } from './ctcListKit';

export type CtcResendRejection = { name: string; desig?: string; at?: string; remark?: string };

const svg = (d: ReactNode, sw = 2.2) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const PEN = <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></>;
const DOC = <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="16" y2="17" /></>;
const BAN = <><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></>;
const STEPS = <><line x1="10" y1="6" x2="21" y2="6" /><line x1="10" y1="12" x2="21" y2="12" /><line x1="10" y1="18" x2="21" y2="18" /><path d="M4 6h1v4" /><path d="M4 10h2" /><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1" /></>;
const INFO = <><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>;
const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec';

/** "22 Dec 2026 12:34" → "22/12/2026 · 12:34" */
const fmt = (s?: string) => {
  const raw = String(s ?? '').trim();
  const m = /^(\d{1,2})\s+([A-Za-z]{3})\w*\s+(\d{4})(?:\s+(\d{1,2}:\d{2}))?/.exec(raw);
  if (!m) return raw;
  const day = `${m[1].padStart(2, '0')}/${String(MONTHS.indexOf(m[2].toLowerCase()) / 3 + 1).padStart(2, '0')}/${m[3]}`;
  return m[4] ? `${day} · ${m[4]}` : day;
};

export default function CtcResendPopup({ code, title, version, nextVersion, round, approverCount, rejections, zIndex, onClose, onEdit }: {
  code: string;
  title: string;
  version?: number;
  nextVersion?: number;
  round: number;
  approverCount: number;
  rejections: CtcResendRejection[];
  zIndex?: number;
  onClose: () => void;
  onEdit: () => void;
}) {
  const steps: [string, string][] = [
    ['Back to Stage 1 · Draft Contract', 'The contract re-opens for editing; Stage 2 is locked until you resend'],
    ['Revise & Save Contract Draft', `Address the remarks — resending creates Contract V${nextVersion ?? (version ?? 0) + 1}`],
    ['Resend for Internal Approval', `The same ${approverCount} approver${approverCount === 1 ? ' is' : 's are'} pre-selected; every approval restarts as Pending`],
  ];
  return (
    <MasterPopup formHeader width={720} zIndex={zIndex} className="ctc-pop ctca ctc-rs"
      title={`Edit & Resend for Internal Approval · ${code}`}
      sub={<MkClip text={`${title || 'Untitled contract'}${version ? ` · Contract V${version}` : ''}`} max={70} />}
      icon={svg(PEN)} onClose={onClose}
      footerStart={<MasterPopupNote icon={svg(INFO)}>Approval round {round} is kept in the activity log</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={onEdit}>{svg(PEN, 2.4)}Edit Contract</MasterPopupButton>
      </>}>
      <div className="ctca-ctx">
        <span className="ctca-ctx__ic">{svg(DOC)}</span>
        <div className="ctca-ctx__t">
          <b><MkClip text={title || 'Untitled contract'} max={60} /></b>
          <small><MkClip text={`${code} · rejected in approval round ${round} · ${rejections.length || 1} rejection${rejections.length > 1 ? 's' : ''}`} max={80} /></small>
        </div>
        {!!version && <span className="ctca-pill"><i />Contract V{version}</span>}
      </div>
      <MasterPopupCard icon={svg(BAN)} title="Rejection Remarks" sub="Address these before you resend">
        <div className="ctc-rs__rj mk-scrollbar">
          {rejections.length ? rejections.map((r, i) => (
            <div key={`${r.name}-${i}`} className="ctc-rs__r">
              <span className="ctc-rs__av">{inits(r.name)}</span>
              <div>
                <div className="ctc-rs__n"><b><MkClip text={r.name} max={40} /></b><small>{[r.desig, r.at ? `rejected ${fmt(r.at)}` : 'rejected'].filter(Boolean).join(' · ')}</small></div>
                <CtcClampQuote className="ctc-rs__q" text={r.remark || 'No remark given'} />
              </div>
            </div>
          )) : <div className="ctc-rs__r"><div><p>“No remark given”</p></div></div>}
        </div>
      </MasterPopupCard>
      <MasterPopupCard icon={svg(STEPS)} title="What Happens Next" sub="Three steps to send the revised contract again">
        <ol className="ctc-rs__st">
          {steps.map(([b, s], i) => <li key={b}><span>{i + 1}</span><div><b>{b}</b><small>{s}</small></div></li>)}
        </ol>
      </MasterPopupCard>
    </MasterPopup>
  );
}
