/**
 * MasterPrevSummary: collapsible "What We Did in the Previous Stages" strip for step-wise forms.
 * Nest MasterPrevStage > MasterPrevGroup > MasterPrevCell.
 */
import type { ReactNode } from 'react';
import Tooltip from '../ui/Tooltip';
import { MasterIcon } from './MasterIcon';
import { MasterPopupCard } from './MasterPopup';
import './MasterPrevSummary.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

const ICO_HISTORY = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><path d="M12 7v5l4 2" /></svg>
);
const ICO_CHEV = MasterIcon.chevronDown(10, 2.8);
const ICO_TICK = MasterIcon.check(10, 3.2);

/** The strip: header and, while open, its body. */
export function MasterPrevSummary({ open, onToggle, done, className, children }: {
  open: boolean; onToggle: () => void;
  /** Completed stages, for the note under the title. */
  done: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cx('mk-prev', open && 'is-open', className)}>
      <div className="mk-prev__hd" role="button" tabIndex={0} aria-expanded={open} onClick={onToggle}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}>
        <span className="mk-prev__ico">{ICO_HISTORY}</span>
        <span className="mk-prev__txt">
          <span className="mk-prev__row">
            <span className="mk-prev__label">Summary</span>
            <span className="mk-prev__sep" />
            <span className="mk-prev__title">What We Did in the Previous Stages</span>
          </span>
          <span className="mk-prev__sub">Read-only summary of all completed stages so far — {done} stage{done !== 1 ? 's' : ''} done.</span>
        </span>
        <span className="mk-prev__chev">{ICO_CHEV}</span>
      </div>
      {open && <div className="mk-prev__bd">{children}</div>}
    </div>
  );
}

/** One completed stage and its groups. */
export function MasterPrevStage({ num, title, children }: { num: number; title: ReactNode; children: ReactNode }) {
  return (
    <div className="mk-prev-stage">
      <div className="mk-prev-stage__hd">
        <span className="mk-prev-stage__num">{String(num).padStart(2, '0')}</span>
        <span className="mk-prev-stage__t">{title}</span>
        <span className="mk-prev-stage__done">{ICO_TICK}Completed</span>
      </div>
      <div className="mk-prev-stage__bd">{children}</div>
    </div>
  );
}

/** Titled 4-column grid of MasterPrevCell (2 columns under 900px). */
export function MasterPrevGroup({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <div className="mk-prev-grp">
      {title && <div className="mk-prev-grp__t">{title}</div>}
      <div className="mk-prev-grid">{children}</div>
    </div>
  );
}

/** One read-only value; empty shows "— Not provided" (or `empty`). */
export function MasterPrevCell({ label, value, node, href, tip, suffix, span, full, empty }: {
  label?: ReactNode;
  value?: string;
  /** Rendered instead of the value text (the value still feeds the tooltip). */
  node?: ReactNode;
  /** The value is a link (opens in a new tab). */
  href?: string;
  /** Tooltip content when it should differ from the value. */
  tip?: ReactNode;
  /** Grey text after the value. */
  suffix?: ReactNode;
  /** Columns to span: 2 or 3 (4 = full). */
  span?: 2 | 3 | 4;
  full?: boolean;
  empty?: string;
}) {
  const isEmpty = !node && (!value || !value.trim() || value === '—');
  const wide = full || span === 4;
  return (
    <div className={cx('mk-prev-cell', wide ? 'is-full' : span && `is-span${span}`)}>
      {label && <span className="mk-prev-cell__k">{label}</span>}
      {isEmpty ? <span className="mk-prev-cell__v is-empty">— {empty ?? 'Not provided'}</span>
        : href ? <Tooltip label={value}><a href={href} target="_blank" rel="noopener noreferrer" className="mk-prev-cell__v is-link">{value}</a></Tooltip>
        : (
          <Tooltip label={tip ?? value} disabled={!(tip ?? value)}>
            <span className="mk-prev-cell__v">{node ?? value}{suffix ? <span className="mk-prev-cell__suffix"> {suffix}</span> : null}</span>
          </Tooltip>
        )}
    </div>
  );
}

/** Read-only card of what a record belongs to ("Business Reference"): up to four values in one row; undefined values are left out. */
export function MasterReferenceCard({ title = 'Business Reference', items }: { title?: string; items: [label: string, value: string | undefined][] }) {
  const shown = items.filter(i => i[1]);
  const spare = 4 - shown.length;   // the last one fills the row
  return (
    <MasterPopupCard icon={MasterIcon.link(null)} title={title}>
      <MasterPrevGroup>
        {shown.map(([label, value], i) => <MasterPrevCell key={label} label={label} value={value} span={i === shown.length - 1 && spare > 0 ? spare + 1 as 2 | 3 | 4 : undefined} />)}
      </MasterPrevGroup>
    </MasterPopupCard>
  );
}
