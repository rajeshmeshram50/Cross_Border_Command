import { useState, type ReactNode } from 'react';
import Tooltip from '../../../components/ui/Tooltip';
import { Shimmer } from '../../../components/ui/Shimmer';
import { IC } from './ctcListKit';
import { MasterHeaderButton } from '../../../components/master-kit';
import '../../../components/master-kit/MasterHeader.css';
import './ctc.css';

export type CtcFormStep = { n: number; label: string; sub: string };

export type CtcFormHeaderAction = {
  onClick?: () => void;
  count?: number;
  pulse?: boolean;
  offTitle?: string;
};

export type CtcFormHeaderRef = { label: string; value?: ReactNode; chip?: ReactNode; title?: string; shrink?: boolean };

export type CtcFormHeaderProps = {
  icon?: ReactNode;
  sub?: ReactNode;
  refs?: CtcFormHeaderRef[];
  tools?: ReactNode;
  bar?: ReactNode;
  closeLabel?: string;
  code: string;
  /** The new contract's code is still being fetched: show a shimmer in its place. */
  codeLoading?: boolean;
  status?: string;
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
        <MasterHeaderButton className={`cfh-act is-${kind}`} aria-label={`${label} · ${title}`}
          aria-disabled={off || undefined} onClick={off ? undefined : a?.onClick}>
          {icon}<span>{label}</span>
          {!off && !!a?.count && <em>{a.count}</em>}
          {!off && a?.pulse && <i />}
        </MasterHeaderButton>
      </Tooltip>
    );
  };

  return (
    <div className={`cfh${collapsed ? ' is-collapsed' : ''}`}>
      <div className="cfh-strip">
        {/* Same avatar, title and subtitle as the Case to Case list header (master-kit MasterHeader). */}
        <div className="mk-strip__left">
          <span className="mk-strip__avatar">{p.icon ?? IC.docText}<span className="mk-strip__dot" /></span>
          <div className="mk-strip__text">
            <div className="mk-strip__title">{p.codeLoading ? <Shimmer width={96} height={17} radius={6} /> : p.code}</div>
            <div className="mk-strip__sub">{p.sub ?? <>Case to Case Contract · {p.status}</>}</div>
          </div>
        </div>
        {p.refs && (
          <div className="cfh-refs">
            {p.refs.map(r => (
              <div key={r.label} className={`cfh-ref${r.shrink ? ' is-shrink' : ''}`} title={r.title}>
                <span>{r.label}</span>
                <div>{r.value ? <b>{r.value}</b> : <b className="is-nil">—</b>}{r.chip && <em>{r.chip}</em>}</div>
              </div>
            ))}
          </div>
        )}
        <div className={`cfh-right${p.tools ? ' is-fixed' : ''}`}>
          {p.tools ?? <>
          {action('rj', IC.ban, 'Rejection Remarks', p.rejection, 'View the internal approvers’ rejection remarks')}
          {action('rj', IC.fileX, 'Declined Contract Reasons', p.declined, 'View the counterparties’ decline reasons')}
          {action('shr', IC.chat, 'Share Responses', p.share, 'Respond to the internal approvers’ clarifications')}
          <Tooltip label={p.onLogs ? 'Activity Logs' : 'Activity logs appear once the contract is saved'}>
            <MasterHeaderButton icon aria-label="Activity Logs" disabled={!p.onLogs} onClick={p.onLogs}>{IC.history}</MasterHeaderButton>
          </Tooltip>
          </>}
          <Tooltip label={collapsed ? 'Show stages' : 'Hide stages'}>
            <MasterHeaderButton icon className="cfh-tog" aria-label="Show / hide stages" aria-expanded={!collapsed} onClick={() => setCollapsed(c => !c)}>{I.chevron}</MasterHeaderButton>
          </Tooltip>
          <Tooltip label={p.closeLabel ?? 'Close — back to Case to Case Contracts'}>
            <MasterHeaderButton icon className="cfh-x" aria-label="Close" onClick={p.onClose}>{I.close}</MasterHeaderButton>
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
      {p.bar && <div className="cfh-bar">{p.bar}</div>}
    </div>
  );
}

export function CtcPanel({ title, sub, children, onCollapse, collapseDir, icon, side }: { title: string; sub?: string; side?: ReactNode; children: ReactNode; onCollapse?: () => void; collapseDir?: 'left' | 'right'; icon?: ReactNode }) {
  return (
    <div className="cfp">
      <div className={`cfp-hd${onCollapse ? ' is-click' : ''}`} onClick={onCollapse} title={onCollapse ? `Hide ${title}` : undefined}>
        <span className="cfp-ico">{icon ?? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>}</span>
        <span className="cfp-t"><b>{title}</b>{sub && <small>{sub}</small>}</span>
        {side}
        {onCollapse && (
          <span className="cfp-chev" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">{collapseDir === 'right' ? <polyline points="9 18 15 12 9 6" /> : <polyline points="15 18 9 12 15 6" />}</svg>
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

export function CtcPanelRail({ title, dir, onExpand, icon }: { title: string; dir: 'left' | 'right'; onExpand: () => void; icon?: ReactNode }) {
  return (
    <Tooltip label={`Show ${title}`}>
      <div className="cfp cfp-rail" role="button" tabIndex={0} onClick={onExpand} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onExpand(); } }}>
        <span className="cfp-ico">{icon ?? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>}</span>
        <span className="cfp-rail__t">{title}</span>
        <span className="cfp-chev" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">{dir === 'left' ? <polyline points="9 18 15 12 9 6" /> : <polyline points="15 18 9 12 15 6" />}</svg>
        </span>
      </div>
    </Tooltip>
  );
}
