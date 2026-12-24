import { type ReactNode } from 'react';
import { MasterPopup, MasterPopupButton, MasterPopupNote } from '../../../components/master-kit';
import { inits } from './clmOpsData';

export type CtcResendRejection = { name: string; desig?: string; at?: string; remark?: string };

const svg = (d: ReactNode, sw = 2.2) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const PEN = <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></>;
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
    <MasterPopup formHeader width={660} zIndex={zIndex} className="ctc-pop ctc-rs"
      title={`Edit & Resend for Internal Approval · ${code}`}
      sub={`${title || 'Untitled contract'}${version ? ` · Contract V${version}` : ''}`}
      icon={svg(PEN)} onClose={onClose}
      footerStart={<MasterPopupNote><span className="ctc-rs__note">{svg(INFO)}Approval round {round} is kept in the activity log</span></MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={onEdit}>{svg(PEN, 2.4)}Edit Contract</MasterPopupButton>
      </>}>
      <div className="ctc-rs__lbl">Rejection remarks</div>
      <div className="ctc-rs__rj">
        {rejections.length ? rejections.map((r, i) => (
          <div key={`${r.name}-${i}`} className="ctc-rs__r">
            <span className="ctc-rs__av">{inits(r.name)}</span>
            <div>
              <div className="ctc-rs__n"><b>{r.name}</b><small>{[r.desig, r.at ? `rejected ${fmt(r.at)}` : 'rejected'].filter(Boolean).join(' · ')}</small></div>
              <p>“{r.remark || 'No remark given'}”</p>
            </div>
          </div>
        )) : <div className="ctc-rs__r"><div><p>“No remark given”</p></div></div>}
      </div>
      <div className="ctc-rs__lbl">What happens next</div>
      <ol className="ctc-rs__st">
        {steps.map(([b, s], i) => <li key={b}><span>{i + 1}</span><div><b>{b}</b><small>{s}</small></div></li>)}
      </ol>
    </MasterPopup>
  );
}
