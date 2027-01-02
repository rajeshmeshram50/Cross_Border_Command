/**
 * MasterStages: stage cards under a form header. Stages before `current` show Completed; pass
 * onGoto to allow jumping (plus `reached` / `done` when visited and complete differ).
 */
import { Fragment, type KeyboardEvent, type ReactNode } from 'react';
import { Shimmer } from '../ui/Shimmer';
import { MasterIcon } from './MasterIcon';
import './MasterStages.css';

export type MasterStageItem = { title: ReactNode; sub: ReactNode; icon: ReactNode };

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

const CHECK = MasterIcon.check(18, 2.6);

export function MasterStages({ steps, current, reached = current, done, onGoto, compact, className }: {
  steps: MasterStageItem[];
  /** The stage in progress, from 1. */
  current: number;
  /** Furthest stage opened (default current); later stages are not clickable. */
  reached?: number;
  /** Per stage: shown as Completed (default: every stage before current). */
  done?: boolean[];
  /** Click a stage to go to it. */
  onGoto?: (n: number) => void;
  /** Four or more stages in a narrow pop-up: short links and no status flag (the tick and colour still show it). */
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={cx('mk-stages', steps.length === 1 && 'is-solo', compact && 'is-compact', className)}>
      {steps.map((s, i) => {
        const n = i + 1;
        const isCurrent = n === current;
        const isDone = !isCurrent && (done ? !!done[i] : n < current);
        const canGo = !!onGoto && n <= reached;
        return (
          <Fragment key={n}>
            {/* Green once the stage before it is complete. */}
            {i > 0 && <div className={cx('mk-stage-link', i < (done ? reached : current) && 'is-done')} aria-hidden="true" />}
            <div
              className={cx('mk-stage', isCurrent && 'is-current', isDone && 'is-done', onGoto && (canGo ? 'is-link' : 'is-locked'))}
              {...(canGo ? { role: 'button', tabIndex: 0, onClick: () => onGoto(n), onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onGoto(n); } } } : {})}
            >
              <div className="mk-stage__ico">
                {isDone ? CHECK : s.icon}
                <span className="mk-stage__num">{isDone ? '✓' : n}</span>
              </div>
              <div className="mk-stage__txt">
                <div className="mk-stage__name">{s.title}</div>
                <div className="mk-stage__desc">{s.sub}</div>
              </div>
              {isCurrent && <span className="mk-stage__flag">In Progress</span>}
              {isDone && <span className="mk-stage__flag mk-stage__flag--done">Completed</span>}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

/** Loading placeholder for the stage cards. */
export function MasterStagesSkeleton({ count = 2, className }: { count?: number; className?: string }) {
  return (
    <div className={cx('mk-stages', count === 1 && 'is-solo', className)} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <Fragment key={i}>
          {i > 0 && <div className="mk-stage-link" />}
          <div className="mk-stage">
            <Shimmer width={38} height={38} radius={12} />
            <div className="mk-stage__txt">
              <Shimmer height={11} width="70%" radius={4} style={{ marginBottom: 6 }} />
              <Shimmer height={9} width="55%" radius={4} />
            </div>
          </div>
        </Fragment>
      ))}
    </div>
  );
}
