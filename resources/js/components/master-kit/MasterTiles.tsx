/** MasterTiles: count cards, teal banner, score ring, "choose a type" tiles with their side menu, group cards. */
import type { ReactNode } from 'react';
import AnimatedNumber from '../ui/AnimatedNumber';
import { Shimmer } from '../ui/Shimmer';
import { MasterIcon } from './MasterIcon';
import './MasterTiles.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

export type MasterKpiTone = 'teal' | 'sky' | 'amber' | 'rose' | 'green';

/** Count card: accent rail on the left, icon tile on the right, count-up value. With `onClick` it filters the list.
 *  `stacked`: accent strip on top, icon and value in one line, label and text under them. */
export function MasterKpi({ tone, icon, label, value, tag, sub, title, active, stacked, onClick }: {
  tone: MasterKpiTone; icon: ReactNode; label: string;
  /** null while loading; a text ("1 day") is shown as it is. */
  value: number | string | null; stacked?: boolean;
  /** Small pill after the value ("40%"). */
  tag?: ReactNode; sub: string; title?: string; active?: boolean; onClick?: () => void;
}) {
  const shown = value === null ? '—' : typeof value === 'string' ? value : <AnimatedNumber value={value} />;
  const body = stacked ? (
    <>
      <span className="mk-kpi__v"><span className="mk-kpi__ico">{icon}</span><b>{shown}</b>{tag && <em>{tag}</em>}</span>
      <span className="mk-kpi__l">{label}</span>
      <span className="mk-kpi__s" title={sub}>{sub}</span>
    </>
  ) : (
    <>
      <span className="mk-kpi__t">
        <small>{label}</small>
        <span className="mk-kpi__v"><b>{shown}</b>{tag && <em>{tag}</em>}</span>
        <span className="mk-kpi__s">{sub}</span>
      </span>
      <span className="mk-kpi__ico">{icon}</span>
    </>
  );
  const cls = cx('mk-kpi', `mk-kpi--${tone}`, stacked && 'is-stacked', active && 'is-active');
  return onClick
    ? <button type="button" className={cls} title={title} aria-pressed={active} onClick={onClick}>{body}</button>
    : <div className={cls} title={title}>{body}</div>;
}

/** Teal banner: icon (or `visual`), small label, title and text. `stats`: number tiles under it. `onBack`: back button. */
export function MasterBanner({ icon, visual, label, title, tone, foot, action, stats, onBack, backLabel = 'Back', compact, children, after }: {
  icon?: ReactNode;
  /** Shown instead of the icon tile, e.g. MasterScoreRing. */
  visual?: ReactNode;
  label: string; title: ReactNode;
  /** Colour of the title: warn = amber, bad = red. */
  tone?: 'warn' | 'bad';
  /** Pill under the text. */
  foot?: ReactNode;
  /** MasterBannerButton in the top corner. */
  action?: ReactNode;
  stats?: { value: ReactNode; label: string }[];
  onBack?: () => void; backLabel?: string;
  /** Smaller icon and title, for a side column. */
  compact?: boolean;
  /** Text under the title. */
  children?: ReactNode;
  /** Content under the stats. */
  after?: ReactNode;
}) {
  return (
    <div className={cx('mk-ban', compact && 'is-compact', tone && `is-${tone}`)}>
      <div className="mk-ban__top">
        {onBack && <button type="button" className="mk-ban__back" title={backLabel} aria-label={backLabel} onClick={onBack}>{MasterIcon.chevronLeft(14)}</button>}
        {visual ?? (icon && <span className="mk-ban__ico">{icon}</span>)}
        <div className="mk-ban__t">
          <span className="mk-ban__l"><small>{label}</small>{action}</span>
          <b>{title}</b>
          {children && <span>{children}</span>}
          {foot && <em>{foot}</em>}
        </div>
      </div>
      {stats && <div className="mk-ban__stats">{stats.map(s => <span key={s.label}><b>{s.value}</b>{s.label}</span>)}</div>}
      {after}
    </div>
  );
}

export function MasterBannerButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" className="mk-ban__btn" onClick={onClick}>{children}</button>;
}

const RING = 2 * Math.PI * 34;

/** Score out of 100 in a ring, for MasterBanner `visual`. */
export function MasterScoreRing({ value, tone }: { /** null while loading. */ value: number | null; tone?: 'warn' | 'bad' }) {
  return (
    <div className={cx('mk-ring', tone && `is-${tone}`)}>
      <svg viewBox="0 0 80 80" aria-hidden="true">
        <circle cx="40" cy="40" r="34" />
        <circle cx="40" cy="40" r="34" className="mk-ring__fg" strokeDasharray={RING} strokeDashoffset={(1 - (value ?? 0) / 100) * RING} />
      </svg>
      <span className={cx((value ?? 0) >= 100 && 'is-full')}><b>{value ?? '—'}</b><small>/100</small></span>
    </div>
  );
}

/* ── Choose a type ── */
/** Grid of MasterTypeTile. */
export function MasterTypeTiles({ children }: { children: ReactNode }) {
  return <div className="mk-types">{children}</div>;
}

/** Clickable tile: icon, name, two-line text and a small line of pills / notes. */
export function MasterTypeTile({ icon, title, desc, meta, badge, tooltip, ariaLabel, onClick }: {
  icon: ReactNode; title: ReactNode; desc?: ReactNode; meta?: ReactNode;
  /** Small tag after the name ("New"). */
  badge?: string; tooltip?: string; ariaLabel?: string;
  /** Without it the tile is a plain box (loading placeholder). */
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="mk-type__ico">{icon}</span>
      <span className="mk-type__b">
        <span className="mk-type__l"><b>{title}</b>{badge && <em>{badge}</em>}</span>
        {desc && <span className="mk-type__d">{desc}</span>}
        {meta && <span className="mk-type__m">{meta}</span>}
      </span>
      {onClick && <span className="mk-type__go">{ARROW}</span>}
    </>
  );
  return onClick
    ? <button type="button" className="mk-type" title={tooltip} aria-label={ariaLabel} onClick={onClick}>{body}</button>
    : <div className="mk-type is-shim" aria-hidden="true">{body}</div>;
}
const ARROW = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
);

export type MasterSideNavItem = {
  key: string; label: string; icon: ReactNode; count?: number;
  /** Nothing in it for the current search. */
  dim?: boolean;
};

/** Side menu of categories with counts. `items` null: loading. `top`: e.g. a search; `tip`: note at the bottom. */
export function MasterSideNav({ title, items, active, onSelect, top, tip }: {
  title: string; items: MasterSideNavItem[] | null; active: string; onSelect: (key: string) => void; top?: ReactNode; tip?: ReactNode;
}) {
  return (
    <aside className="mk-nav">
      <small className="mk-nav__h">{title}</small>
      {top}
      <nav className="mk-nav__list" aria-label={title} aria-busy={!items || undefined}>
        {items ? items.map(x => (
          <button key={x.key} type="button" className={cx('mk-nav__b', x.key === active && 'is-on', x.dim && 'is-dim')} aria-current={x.key === active || undefined} onClick={() => onSelect(x.key)}>
            <span className="mk-nav__i">{x.icon}</span><span className="mk-nav__t">{x.label}</span>{x.count != null && <span className="mk-nav__c">{x.count}</span>}
          </button>
        )) : [70, 96, 119, 102, 125, 108].map(w => (
          <span key={w} className="mk-nav__b is-shim"><Shimmer width={28} height={28} radius={9} /><Shimmer width={w} height={11} /></span>
        ))}
      </nav>
      {tip && <div className="mk-nav__tip">{tip}</div>}
    </aside>
  );
}

/* ── Group card ── */
/** Clickable card of a group (department, team): icon, name, a count, and a bottom line. `hero`: solid teal, for the top group. */
export function MasterGroupCard({ icon, badge, eyebrow, title, sub, count, countLabel, hero, foot, go = 'View', onClick }: {
  icon: ReactNode;
  /** Small mark on the corner of the icon tile, e.g. a shield. */
  badge?: ReactNode;
  eyebrow?: string; title: string; sub?: ReactNode; count: number; countLabel: string; hero?: boolean;
  /** Left of the bottom line: chips (MasterGroupChip) or a bar. */
  foot?: ReactNode; go?: string; onClick: () => void;
}) {
  return (
    <button type="button" className={cx('mk-grp', hero && 'is-hero')} onClick={onClick}>
      <span className="mk-grp__top">
        <span className="mk-grp__ico">{icon}{badge && <i>{badge}</i>}</span>
        <span className="mk-grp__t">{eyebrow && <small className="mk-grp__eb">{eyebrow}</small>}<b>{title}</b>{sub && <small>{sub}</small>}</span>
        <span className="mk-grp__n"><b>{count}</b><small>{countLabel}</small></span>
      </span>
      <span className="mk-grp__bot">{foot}<span className="mk-grp__go">{go}{ARROW}</span></span>
    </button>
  );
}

export function MasterGroupChip({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return <span className="mk-grp__chip">{icon}{children}</span>;
}

/** Bar over a list that is filtered to one person or group, with a Clear button. */
export function MasterFilterBar({ avatar, label, title, end, clearLabel = 'Clear filter', onClear }: {
  avatar?: ReactNode; label: string; title: ReactNode; end?: ReactNode; clearLabel?: string; onClear: () => void;
}) {
  return (
    <div className="mk-fbar">
      {avatar}
      <span className="mk-fbar__t"><small>{label}</small><b>{title}</b></span>
      {end && <span className="mk-fbar__n">{end}</span>}
      <button type="button" className="mk-fbar__x" onClick={onClear}>{MasterIcon.x(11, 2.8)}{clearLabel}</button>
    </div>
  );
}
