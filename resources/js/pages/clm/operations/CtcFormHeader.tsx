import { useState, type ReactNode } from 'react';
import Tooltip from '../../../components/ui/Tooltip';
import { Shimmer } from '../../../components/ui/Shimmer';
import { IC } from './ctcListKit';
import '../../../components/master-kit/MasterHeader.css';
import './ctc.css';

export type CtcFormStep = { n: number; label: string; sub: string };

export type CtcFormHeaderAction = {
  onClick?: () => void;
  count?: number;
  pulse?: boolean;
  offTitle?: string;
};

export type CtcFormHeaderProps = {
  code: string;
  /** The new contract's code is still being fetched: show a shimmer in its place. */
  codeLoading?: boolean;
  status: string;
  steps: CtcFormStep[];
  current: number;
  furthest: number;
  stopped?: number | null;
  onStep: (n: number) => void;
  rejection?: CtcFormHeaderAction;
  declined?: CtcFormHeaderAction;
  share?: CtcFormHeaderAction;
  onLogs?: () => void;
  onClose: () => void;
};

const svg = (d: ReactNode, w = 2.2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const I = {
  chevron: svg(<polyline points="6 9 12 15 18 9" />, 2.8),
  close: svg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 2.6),
  tick: svg(<polyline points="20 6 9 17 4 12" />, 3.2),
};

export default function CtcFormHeader(p: CtcFormHeaderProps) {
  const [collapsed, setCollapsed] = useState(false);

  const action = (kind: 'rj' | 'shr', icon: ReactNode, label: string, a: CtcFormHeaderAction | undefined, onTitle: string) => {
    const off = !a?.onClick;
    const title = off ? (a?.offTitle || `${label} is not available yet`) : onTitle;
    return (
      <Tooltip label={title}>
        <button type="button" className={`cfh-act is-${kind}${off ? ' is-off' : ''}`} aria-label={`${label} · ${title}`}
          aria-disabled={off || undefined} onClick={off ? undefined : a?.onClick}>
          {icon}<span>{label}</span>
          {!off && !!a?.count && <em>{a.count}</em>}
          {!off && a?.pulse && <i />}
        </button>
      </Tooltip>
    );
  };

  return (
    <div className={`cfh${collapsed ? ' is-collapsed' : ''}`}>
      <div className="cfh-strip">
        <div className="cfh-left">
          {/* Same avatar as the Case to Case list header (master-kit MasterHeader). */}
          <span className="mk-strip__avatar">{IC.docText}<span className="mk-strip__dot" /></span>
          <div className="cfh-ttl">
            <div className="cfh-id">{p.codeLoading ? <Shimmer width={96} height={20} radius={6} /> : p.code}</div>
            <div className="cfh-eb"><i />Case to Case Contract · {p.status}</div>
          </div>
        </div>
        <div className="cfh-right">
          {action('rj', IC.ban, 'Rejection Remarks', p.rejection, 'View the internal approvers’ rejection remarks')}
          {action('rj', IC.fileX, 'Declined Contract Reasons', p.declined, 'View the counterparties’ decline reasons')}
          {action('shr', IC.chat, 'Share Responses', p.share, 'Respond to the internal approvers’ clarifications')}
          <Tooltip label={p.onLogs ? 'Activity Logs' : 'Activity logs appear once the contract is saved'}>
            <button type="button" className="cfh-rnd" aria-label="Activity Logs" disabled={!p.onLogs} onClick={p.onLogs}>{IC.history}</button>
          </Tooltip>
          <Tooltip label={collapsed ? 'Show stages' : 'Hide stages'}>
            <button type="button" className="cfh-rnd is-tog" aria-label="Show / hide stages" aria-expanded={!collapsed} onClick={() => setCollapsed(c => !c)}>{I.chevron}</button>
          </Tooltip>
          <Tooltip label="Close — back to Case to Case Contracts">
            <button type="button" className="cfh-rnd is-x" aria-label="Close" onClick={p.onClose}>{I.close}</button>
          </Tooltip>
        </div>
      </div>
      {!collapsed && (
        <div className="cfh-steps">
          <div className="cfh-grid">
            {p.steps.map(s => {
              const active = s.n === p.current;
              const lock = s.n > p.furthest;
              const stop = p.stopped === s.n;
              const state = active ? 'is-active' : lock ? 'is-lock' : stop ? 'is-stop' : s.n === p.furthest ? 'is-cur' : 'is-done';
              const num = String(s.n).padStart(2, '0');
              return (
                <div key={s.n} role="button" tabIndex={lock ? -1 : 0} aria-current={active ? 'step' : undefined} aria-disabled={lock || undefined}
                  className={`cfh-sc ${state}${active && stop ? ' is-stop' : ''}`}
                  title={lock ? `${s.label} — complete the previous stage first` : s.label}
                  onClick={() => { if (!lock) p.onStep(s.n); }}
                  onKeyDown={e => { if (!lock && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); p.onStep(s.n); } }}>
                  {active && <span className="cfh-pill is-on"><i />{stop ? 'Stopped' : 'Active'}</span>}
                  {!active && state === 'is-done' && <span className="cfh-pill is-done">{I.tick}Done</span>}
                  {!active && state === 'is-cur' && <span className="cfh-pill is-cur"><i />Current</span>}
                  {!active && state === 'is-stop' && <span className="cfh-pill is-stop"><i />Stopped</span>}
                  <div className="cfh-sc__step">Step {num}</div>
                  <div className="cfh-sc__num">{num}</div>
                  <div className="cfh-sc__t">{s.label}</div>
                  <div className="cfh-sc__d">{s.sub}</div>
                  <div className="cfh-sc__g" aria-hidden="true">{num}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
