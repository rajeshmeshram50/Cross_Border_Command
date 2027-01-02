import type { ReactNode } from 'react';
import { MasterHeaderButton } from '../../../components/master-kit';
import type { CtcFormStep } from './CtcFormHeader';
import './ctc.css';

export type CtcFormFooterProps = {
  steps: CtcFormStep[];
  current: number;
  furthest: number;
  onStep: (n: number) => void;
  actionLabel?: ReactNode;
  actionIcon?: ReactNode;
  actionBusy?: boolean;
  actionDisabled?: boolean;
  actionTitle?: string;
  onAction?: () => void;
  note?: ReactNode;
  statusRef?: (el: HTMLSpanElement | null) => void;
  actionRef?: (el: HTMLSpanElement | null) => void;
};

const BACK = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6" /></svg>
);
const pad = (n: number) => String(n).padStart(2, '0');

export default function CtcFormFooter(p: CtcFormFooterProps) {
  const step = p.steps.find(s => s.n === p.current);
  return (
    <div className="cff">
      <div className="cff-info">
        <span>Step {pad(p.current)} of {pad(p.steps.length)}</span>
        <b>{step?.label ?? ''}</b>
      </div>
      {p.note}
      <div className="cff-dots">
        {p.steps.map(s => {
          const lock = s.n > p.furthest;
          return (
            <span key={s.n} role="button" tabIndex={lock ? -1 : 0} aria-disabled={lock || undefined} title={s.label}
              className={`cff-dot${s.n === p.current ? ' is-active' : lock ? ' is-lock' : ' is-done'}`}
              onClick={() => { if (!lock) p.onStep(s.n); }}
              onKeyDown={e => { if (!lock && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); p.onStep(s.n); } }} />
          );
        })}
      </div>
      <div className="cff-btns">
        {p.statusRef && <span className="cff-slot" ref={p.statusRef} />}
        <MasterHeaderButton ghost disabled={p.current <= 1} onClick={() => p.onStep(p.current - 1)}>{BACK}Back</MasterHeaderButton>
        {p.onAction && p.actionLabel && (
          <MasterHeaderButton busy={p.actionBusy} disabled={p.actionDisabled} title={p.actionTitle} onClick={p.onAction}>
            {p.actionBusy ? <span className="mk-spin" aria-hidden="true" /> : p.actionIcon}{p.actionLabel}
          </MasterHeaderButton>
        )}
        {p.actionRef && <span className="cff-slot" ref={p.actionRef} />}
      </div>
    </div>
  );
}
