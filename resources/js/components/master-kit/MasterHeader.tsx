/**
 * MasterHeader: the shared page header for master / list screens.
 *  - the teal header strip (icon, title, subtitle, action buttons), and
 *  - the optional collapsible "What We Are Doing Here" box with numbered steps.
 *
 * Usage:
 *   <MasterHeader
 *     icon={<UsersIcon />}
 *     title="Customer Management"
 *     subtitle="Create and manage customers..."
 *     actions={<>
 *       <MasterHeaderButton ghost onClick={openImport}>{uploadIcon} Import Bulk Customers</MasterHeaderButton>
 *       <MasterHeaderButton onClick={openAdd}>{plusIcon} Add Customer</MasterHeaderButton>
 *     </>}
 *     brief={{ label: 'Customer Management', subtitle: '...', steps: [{ icon, title, desc }] }}
 *   />
 *
 * Icon sizes are set by the CSS (strip 17px, box 13px, steps 11px), so any
 * 24x24 viewBox svg can be passed as-is.
 */
import { useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import './tokens.css';
import './MasterHeader.css';

export type MasterStep = { icon: ReactNode; title: string; desc: string };

export type MasterBrief = {
  /** Module name shown before the divider, e.g. "Customer Management". */
  label: string;
  /** Defaults to "What We Are Doing Here". */
  title?: string;
  subtitle: string;
  /** Defaults to the header strip's icon. */
  icon?: ReactNode;
  steps: MasterStep[];
  /** Open on first render (default true). */
  defaultOpen?: boolean;
};

export type MasterHeaderProps = {
  icon: ReactNode;
  title: string;
  subtitle: string;
  /** Buttons for the right side of the strip, usually MasterHeaderButton. */
  actions?: ReactNode;
  brief?: MasterBrief;
  className?: string;
};

const CHEVRON = (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** Page wrapper: stacks the header and the list card 8px apart. */
export function MasterPage({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mk-page', className)}>{children}</div>;
}

/** 40px header-strip button. `ghost` = white outline style. */
export function MasterHeaderButton({ ghost, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { ghost?: boolean }) {
  return (
    <button type="button" {...rest} className={cx('mk-strip__btn', ghost && 'mk-strip__btn--ghost', className)}>
      {children}
    </button>
  );
}

function MasterBriefBox({ brief, fallbackIcon }: { brief: MasterBrief; fallbackIcon: ReactNode }) {
  const [open, setOpen] = useState(brief.defaultOpen ?? true);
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
      <div id={bodyId} className="mk-wdh__body" aria-hidden={!open}>
        {brief.steps.map((s, i) => (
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
