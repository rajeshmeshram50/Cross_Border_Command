/**
 * MasterViewDrawer: shared record-view side panel. Pages pass header panels, tabs and the active
 * tab's content as children; the drawer is the frame. Escape closes it.
 */
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Shimmer } from '../ui/Shimmer';
import { MasterIcon } from './MasterIcon';
import './MasterToolbar.css';
import './MasterViewDrawer.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');
const svg = (children: ReactNode, size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
const TAG = svg(<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />, 10);
const CLOSE = MasterIcon.x(14, 2.2);
const PHONE = svg(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />, 11);
const MAIL = MasterIcon.mail(11, 2.2);

export type MasterViewTab<K extends string = string> = { key: K; label: string; icon: ReactNode; /** false: a tab without a count. */ count?: number | null | false };

/** Footer button: white by default, teal when `primary`. */
export function MasterViewButton({ primary, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return <button type="button" {...rest} className={cx('mk-vw-btn', primary ? 'mk-vw-btn--primary' : 'mk-vw-btn--ghost', className)}>{children}</button>;
}

/** The white details panel in the header. */
export function MasterViewPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mk-vw-panel mk-vw-prof', className)}>{children}</div>;
}

/** Labelled item of the details panel: icon, small label, value (b) and extra lines (span). */
export function MasterViewItem({ icon, label, wide, children }: { icon: ReactNode; label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cx('mk-vw-pi', wide && 'mk-vw-pi--wide')}>
      <span className="mk-vw-pi__i">{icon}</span>
      <div className="mk-vw-pi__t"><small>{label}</small>{children}</div>
    </div>
  );
}

export function MasterViewChips({ children }: { children: ReactNode }) {
  return <div className="mk-vw-chips">{children}</div>;
}

/** Details-panel chip. `type` adds a dot; `code` shows a small code after the name. */
export function MasterViewChip({ type, code, children }: { type?: boolean; code?: string; children: ReactNode }) {
  return <span className={cx('mk-vw-chip', type && 'mk-vw-chip--type')}>{type && <i />}{children}{code && <em>{code}</em>}</span>;
}

/** "+N more" after the first chips. */
export function MasterViewMore({ count, onClick }: { count: number; onClick: () => void }) {
  return <button type="button" className="mk-vw-more" onClick={onClick}>+{count} more</button>;
}

/** Risk / status pill in the header (ok = green, warn = amber, bad = red). `glass`: see-through white pill; the tone (also `high`,
 *  orange) only colours its dot, and without a tone there is no dot. */
export function MasterViewStatus({ tone, glass, children }: { children: ReactNode } & ({ tone: 'ok' | 'warn' | 'bad'; glass?: false } | { tone?: 'ok' | 'warn' | 'high' | 'bad'; glass: true })) {
  return <span className={cx('mk-vw-st', glass && 'is-glass', tone && `mk-vw-st--${tone}`)}>{tone && <i />}{children}</span>;
}

const initialsOf = (name: string) => name.trim().split(/\s+/).map(w => w[0] ?? '').join('').slice(0, 2).toUpperCase() || '?';

/** Contact person row of the details panel. */
export function MasterViewContact({ label = 'Contact Person', name, designation, phone, email }: {
  label?: string; name?: string; designation?: string; phone?: string; email?: string;
}) {
  return (
    <div className="mk-vw-pi mk-vw-pi--wide">
      <span className="mk-vw-av">{initialsOf(name || '?')}</span>
      <div className="mk-vw-pi__t">
        <small>{label}</small>
        <b>{name || '—'}{designation && <em>{designation}</em>}</b>
        <div className="mk-vw-cl">
          {phone && <span>{PHONE}{phone}</span>}
          {email && <span>{MAIL}{email}</span>}
        </div>
      </div>
    </div>
  );
}

export function MasterViewDrawer<K extends string>({ icon, code, title, subline, chips, panels, tabs, tab, onTab, footerTitle, footerMeta, footerIcon, actions, width, stacked, className, onClose, children }: {
  /** Title, second line and pills under each other, without the code tag (put the code in a pill); equal tabs that stay while the content scrolls. */
  stacked?: boolean;
  /** Icon in the header tile. */
  icon: ReactNode;
  code: string;
  title: string;
  /** Second header line; wrap a muted part in <em>. */
  subline?: ReactNode;
  /** Pills after the second line. */
  chips?: ReactNode;
  /** Panels under the title. */
  panels?: ReactNode;
  tabs?: MasterViewTab<K>[];
  tab?: K;
  onTab?: (key: K) => void;
  footerTitle?: ReactNode;
  /** Small line under the footer title; null shows a shimmer while it loads. */
  footerMeta?: ReactNode | null;
  footerIcon?: ReactNode;
  /** Footer buttons after Close. */
  actions?: ReactNode;
  /** Panel width in px for short records; default 85% of the screen. */
  width?: number;
  onClose: () => void;
  className?: string;
  children?: ReactNode;
}) {
  // Lock html and body: a body-only lock still lets the page scroll.
  useEffect(() => {
    const els = [document.documentElement, document.body];
    const prev = els.map(e => e.style.overflow);
    els.forEach(e => { e.style.overflow = 'hidden'; });
    return () => els.forEach((e, i) => { e.style.overflow = prev[i]; });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal((
    <div className="mk-vw-ov" role="dialog" aria-modal="true" aria-label={`${code} ${title}`}>
      <div className="mk-vw-scrim" />
      <aside className={cx('mk-vw', stacked && 'is-stacked', className)} style={width ? { width: `min(${width}px, 100vw)` } : undefined}>
        <header className="mk-vw-hd">
          <div className="mk-vw-hd__top">
            <span className="mk-vw-hd__ico">{icon}</span>
            <div className="mk-vw-hd__t">
              <div className="mk-vw-hd__nm">
                {!stacked && <span className="mk-vw-hd__id"><em>{TAG}</em><b>{code}</b></span>}
                <h3 title={title}>{title}</h3>
              </div>
              {(subline || chips) && (
                <div className="mk-vw-hd__l2">
                  {subline && <span className="mk-vw-hd__cat">{subline}</span>}
                  {subline && chips && !stacked && <i className="mk-vw-hd__sep" />}
                  {chips && <span className="mk-vw-hd__chips">{chips}</span>}
                </div>
              )}
            </div>
            <button type="button" className="mk-vw-x" onClick={onClose} aria-label="Close">{CLOSE}</button>
          </div>
          {panels && <div className="mk-vw-hwrap">{panels}</div>}
        </header>

        <div className="mk-vw-body">
          {tabs && tabs.length > 0 && (
            <div className="mk-tabs mk-vw-tabs" role="tablist">
              {tabs.map(t => (
                <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
                  className={cx('mk-tab', tab === t.key && 'is-on')} onClick={() => onTab?.(t.key)}>
                  <span className="mk-tab__ico">{t.icon}</span>{t.label}
                  {t.count === false ? null : t.count != null ? <span className="mk-tab__cnt">{t.count}</span> : <Shimmer width={24} height={17} radius={999} />}
                </button>
              ))}
            </div>
          )}
          <div className="mk-vw-tabbody">{children}</div>
        </div>

        <footer className="mk-vw-ft">
          <span className="mk-vw-ft__i">
            {footerIcon && <span className="mk-vw-ft__ico">{footerIcon}</span>}
            <span><b>{footerTitle ?? `${code} · ${title}`}</b>{footerMeta === null ? <Shimmer width={150} height={10} radius={5} /> : footerMeta && <small>{footerMeta}</small>}</span>
          </span>
          <div className="mk-vw-ft__a">
            <MasterViewButton onClick={onClose}>Close</MasterViewButton>
            {actions}
          </div>
        </footer>
      </aside>
    </div>
  ), document.body);
}
