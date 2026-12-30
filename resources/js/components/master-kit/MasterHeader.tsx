/**
 * MasterHeader: page header strip (icon, title, subtitle, actions) plus an optional collapsible
 * "What We Are Doing Here" box (`brief`). Icons are sized by the CSS; pass any 24x24 viewBox svg.
 */
import { createContext, useCallback, useContext, useEffect, useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { MasterIcon } from './MasterIcon';
import './tokens.css';
import './MasterHeader.css';

export type MasterStep = { icon: ReactNode; title: string; desc: string };

export type MasterBrief = {
  /** Module name shown before the divider. */
  label: string;
  /** Defaults to "What We Are Doing Here". */
  title?: string;
  subtitle: string;
  /** Defaults to the header strip's icon. */
  icon?: ReactNode;
  steps?: MasterStep[];
  body?: ReactNode;
  /** Open on first render (default false). */
  defaultOpen?: boolean;
};

export type MasterHeaderProps = {
  icon: ReactNode;
  title: string;
  subtitle: string;
  /** Right-side buttons, usually MasterHeaderButton. */
  actions?: ReactNode;
  brief?: MasterBrief;
  className?: string;
};

const CHEVRON = MasterIcon.chevronDown(10, 2.8);

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/* A page-wide job (an export) running: +1 when it starts, -1 when it ends. */
const PageLockCtx = createContext<(delta: 1 | -1) => void>(() => {});

/** Page wrapper: stacks the header and the list card.
 *  While `busy` (or a useMasterPageLock(true) inside it) is on, the page is inert: no button, row, tab or search responds. */
export function MasterPage({ children, className, busy }: { children: ReactNode; className?: string; busy?: boolean }) {
  const [locks, setLocks] = useState(0);
  const lock = useCallback((delta: 1 | -1) => setLocks(n => Math.max(0, n + delta)), []);
  const locked = !!busy || locks > 0;
  return (
    <PageLockCtx.Provider value={lock}>
      <div className={cx('mk-page', className, locked && 'is-locked')} inert={locked || undefined} aria-busy={locked || undefined}>
        {children}
      </div>
    </PageLockCtx.Provider>
  );
}

/** Locks the surrounding MasterPage while `busy` (e.g. Export All is downloading). */
export function useMasterPageLock(busy: boolean) {
  const lock = useContext(PageLockCtx);
  useEffect(() => {
    if (!busy) return;
    lock(1);
    return () => lock(-1);
  }, [busy, lock]);
}

/** Header-strip button; `ghost` = white outline style; `icon` = 40px square, icon only (give it an aria-label). */
/** `busy`: its request is running, so it is locked but keeps its normal look (not the disabled one); show the spinner in children. */
export function MasterHeaderButton({ ghost, icon, busy, disabled, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { ghost?: boolean; icon?: boolean; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} aria-busy={busy || undefined}
      className={cx('mk-strip__btn', ghost && 'mk-strip__btn--ghost', icon && 'mk-strip__btn--icon', busy && 'is-busy', className)}>
      {children}
    </button>
  );
}

function MasterBriefBox({ brief, fallbackIcon }: { brief: MasterBrief; fallbackIcon: ReactNode }) {
  const [open, setOpen] = useState(brief.defaultOpen ?? false);
  const bodyId = useId();

  return (
    <div className={cx('mk-wdh', !open && 'is-collapsed')}>
      <button type="button" className="mk-wdh__header" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(o => !o)}>
        <span className="mk-wdh__ico">{brief.icon ?? fallbackIcon}</span>
        <span className="mk-wdh__mid">
          <span className="mk-wdh__row">
            <span className="mk-wdh__label">{brief.label}</span>
            <span className="mk-wdh__sep" />
            <span className="mk-wdh__title">{brief.title ?? 'What We Are Doing Here'}</span>
          </span>
          <span className="mk-wdh__sub">{brief.subtitle}</span>
        </span>
        <span className="mk-wdh__toggle">{CHEVRON}</span>
      </button>
      <div id={bodyId} className={cx('mk-wdh__body', !!brief.body && 'is-cards')} aria-hidden={!open} inert={(!!brief.body && !open) || undefined}>
        {brief.body}
        {brief.steps?.map((s, i) => (
          <div key={s.title} className="mk-step">
            <div className="mk-step__top">
              <span className="mk-step__ico">{s.icon}</span>
              <span className="mk-step__num">Step {String(i + 1).padStart(2, '0')}</span>
            </div>
            <div className="mk-step__title">{s.title}</div>
            <div className="mk-step__desc">{s.desc}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MasterHeader({ icon, title, subtitle, actions, brief, className }: MasterHeaderProps) {
  return (
    <div className={cx('mk-head', className)}>
      <div className="mk-strip">
        <div className="mk-strip__left">
          <span className="mk-strip__avatar">
            {icon}
            <span className="mk-strip__dot" />
          </span>
          <div className="mk-strip__text">
            <div className="mk-strip__title">{title}</div>
            <div className="mk-strip__sub">{subtitle}</div>
          </div>
        </div>
        {actions && <div className="mk-strip__right">{actions}</div>}
      </div>
      {brief && <MasterBriefBox brief={brief} fallbackIcon={icon} />}
    </div>
  );
}
