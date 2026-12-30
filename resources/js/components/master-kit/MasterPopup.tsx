/**
 * MasterPopup: shared popup frame (header / body / footer) plus the pieces used inside it.
 * Sizes: list 1240 (default), form 860, wide 1040, medium 784, narrow 560. Escape closes the top popup.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterIcon } from './MasterIcon';
import { usePopupSwap } from './usePopupSwap';
import './tokens.css';
import './MasterPopup.css';

export type MasterPopupSize = 'list' | 'form' | 'wide' | 'medium' | 'narrow';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

const ICON_X = MasterIcon.x(null);

/** 40px popup footer button. Default = white Cancel style; `primary` = teal.
 *  `busy`: its request is running, so it is locked and a spinner takes the icon's place. */
export function MasterPopupButton({ primary, busy, disabled, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} aria-busy={busy || undefined}
      className={cx('mk-pop-btn', primary ? 'mk-pop-btn--primary' : 'mk-pop-btn--ghost', busy && 'is-busy', className)}>
      {busy && <span className="mk-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function MasterPopup({ title, titleTag, sub, icon, size = 'list', formHeader, width, zIndex, busy, onClose, stages, headerActions, footerStart, footer, className, children }: {
  /** Before the close button in the header. */
  headerActions?: ReactNode;
  /** Use the taller form header on a list-size popup. */
  formHeader?: boolean;
  /** Stacking order of the overlay, for a popup opened over another full-screen layer. */
  zIndex?: number;
  title: string;
  /** Small tag after the title. */
  titleTag?: ReactNode;
  sub?: ReactNode;
  icon: ReactNode;
  size?: MasterPopupSize;
  /** Exact width in px instead of the size's (still capped to the window). */
  width?: number;
  /** Saving: body and footer are inert, Close / Escape are disabled. */
  busy?: boolean;
  onClose: () => void;
  stages?: ReactNode;
  /** Left side of the footer (a pager, a note). */
  footerStart?: ReactNode;
  /** Footer buttons; omit both footer props for a popup without a footer. */
  footer?: ReactNode;
  /** Extra class on the box, for a popup with its own width. */
  className?: string;
  children: ReactNode;
}) {
  const isForm = size === 'form' || size === 'wide';
  const ovRef = useRef<HTMLDivElement>(null);
  const setOv = usePopupSwap(ovRef);

  // Lock html + body scroll before first paint, padding for the scrollbar so the page doesn't shift.
  useLayoutEffect(() => {
    const html = document.documentElement, body = document.body;
    const prev = [html.style.overflow, body.style.overflow, body.style.paddingRight];
    const bar = window.innerWidth - html.clientWidth;
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
    if (bar > 0) body.style.paddingRight = `${(parseFloat(getComputedStyle(body).paddingRight) || 0) + bar}px`;
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; body.style.paddingRight = prev[2]; };
  }, []);
  useEffect(() => {
    // Popups portal into body in the order they open, so the last overlay is the top one.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return;
      const layers = document.querySelectorAll('.mk-pop-ov');
      if (layers[layers.length - 1] === ovRef.current) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  return createPortal(
    <div ref={setOv} className={cx('mk-pop-ov', isForm && 'is-form')} style={zIndex ? { zIndex } : undefined}>
      <div className={cx('mk-pop', size !== 'list' && `mk-pop--${size}`, !!stages && 'has-stages', className)} style={width ? { maxWidth: `min(${width}px, calc(100vw - 32px))` } : undefined} role="dialog" aria-modal="true" aria-label={title}>
        <MasterPopupHeader form={isForm || formHeader} icon={icon} title={titleTag ? <span className="mk-pop-hd__tline">{title}{titleTag}</span> : title} sub={sub} onClose={onClose} busy={busy} actions={headerActions} />
        {stages && <div className="mk-pop-stages" inert={busy || undefined}>{stages}</div>}
        {/* inert: while saving, nothing in the body takes a click, focus or key (not even a scrolled-down row). */}
        <div className="mk-pop-bd" inert={busy || undefined}>
          {children}
        </div>
        {(footer || footerStart) && <MasterPopupFooter start={footerStart} busy={busy}>{footer}</MasterPopupFooter>}
      </div>
    </div>,
    document.body,
  );
}

/** Popup header on its own, for a page-built frame. `actions`: buttons before the close button. */
export function MasterPopupHeader({ icon, title, sub, onClose, busy, form, actions }: {
  icon: ReactNode; title: ReactNode; sub?: ReactNode; onClose: () => void; busy?: boolean; form?: boolean; actions?: ReactNode;
}) {
  return (
    <div className={cx('mk-pop-hd', form && 'is-form')}>
      <div className="mk-pop-hd__ico">{icon}</div>
      <div className="mk-pop-hd__txt">
        <div className="mk-pop-hd__title">{title}</div>
        {sub && <div className="mk-pop-hd__sub">{sub}</div>}
      </div>
      {actions && <div className="mk-pop-hd__acts">{actions}</div>}
      <button type="button" className="mk-pop-hd__x" onClick={onClose} disabled={busy} aria-label="Close">{ICON_X}</button>
    </div>
  );
}

/** Translucent button in a popup header. `on`: filled white (a value is set). */
export function MasterPopupHeadButton({ on, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) {
  return <button type="button" {...rest} className={cx('mk-pop-hd__btn', on && 'is-on', className)}>{children}</button>;
}

/** Popup footer on its own, for a page-built frame. `start`: left side.
 *  `busy`: saving, so no footer button (Cancel, Back, a second Save) can be pressed. */
export function MasterPopupFooter({ start, busy, children }: { start?: ReactNode; busy?: boolean; children?: ReactNode }) {
  return (
    <div className="mk-pop-ft" inert={busy || undefined}>
      {start}
      {children && <div className="mk-pop-ft__btns">{children}</div>}
    </div>
  );
}

/** Footer note; shows a teal dot when no icon is given. */
export function MasterPopupNote({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return <span className="mk-pop-note">{icon ?? <i className="mk-pop-note__dot" />}{children}</span>;
}

/** Red required-field asterisk for use inside a note. */
export function MasterRequiredMark() {
  return <span className="mk-pop-note__req">*</span>;
}

/** A card inside a popup: icon, uppercase title and an optional count. */
export function MasterPopupCard({ icon, title, count, sub, subInline, actions, invalid, fieldKey, className, children }: {
  icon: ReactNode; title: ReactNode; count?: number;
  /** Small grey line under the title. */
  sub?: ReactNode;
  /** Show the sub on the title line, after a "|". */
  subInline?: boolean;
  /** Right side of the card header. */
  actions?: ReactNode;
  /** Red ring: something required inside the card is missing. */
  invalid?: boolean;
  /** Sets data-field, so a form can scroll to it. */
  fieldKey?: string;
  /** Extra class on the card. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cx('mk-pop-card', invalid && 'is-invalid', className)} data-field={fieldKey}>
      <div className="mk-pop-card__bar">
        <span className="mk-pop-card__ico">{icon}</span>
        <span className={cx('mk-pop-card__tw', subInline && 'is-inline')}>
          <span className="mk-pop-card__title">{title}{count != null && <span className="mk-pop-card__count">{count}</span>}</span>
          {sub && <span className="mk-pop-card__sub">{sub}</span>}
        </span>
        {actions && <span className="mk-pop-card__acts">{actions}</span>}
      </div>
      {children}
    </div>
  );
}

/** Read-only table in a popup card. `alignLeft`: all but the first column left-aligned.
 *  `maxRows`: rows beyond this scroll under a sticky header. */
export function MasterPopupTable({ head, rows, alignLeft, maxRows }: { head: ReactNode[]; rows: ReactNode[][]; alignLeft?: boolean; maxRows?: number }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [cap, setCap] = useState<{ h: number; hd: number } | undefined>();
  // Rows vary in height, so measure; re-measure on resize since the web font loads after first paint.
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !maxRows || rows.length <= maxRows) { setCap(undefined); return; }
    const measure = () => {
      const head = wrap.querySelector('thead')?.getBoundingClientRect().height ?? 0;
      const trs = wrap.querySelectorAll('tbody tr');
      let h = head;
      for (let i = 0; i < maxRows && i < trs.length; i++) h += trs[i].getBoundingClientRect().height;
      const next = { h: Math.ceil(h) + 2, hd: Math.ceil(head) };
      setCap(prev => (prev && prev.h === next.h && prev.hd === next.hd ? prev : next));
    };
    measure();
    const table = wrap.querySelector('table');
    const ro = table ? new ResizeObserver(measure) : null;
    if (table && ro) ro.observe(table);
    return () => ro?.disconnect();
  }, [rows, maxRows]);
  return (
    <div ref={wrapRef} className={cx('mk-pop-tw', cap && 'is-capped')}
      style={cap ? { maxHeight: cap.h, ['--mk-hd' as string]: `${cap.hd}px` } as CSSProperties : undefined}>
      <table className={cx('mk-pop-tbl', alignLeft && 'is-left')}>
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const ICON_SEARCH = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

/** Search box for a popup card header. `block`: full width above a table. */
export function MasterPopupSearch({ value, onChange, placeholder, block }: { value: string; onChange: (v: string) => void; placeholder: string; block?: boolean }) {
  return (
    <label className={cx('mk-pop-search', block && 'is-block')}>
      {ICON_SEARCH}
      <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" />
      {value && <button type="button" className="mk-pop-search__x" aria-label="Clear search" onClick={() => onChange('')}>{ICON_X}</button>}
    </label>
  );
}

/** Count pill for a card header. */
export function MasterPopupCount({ children }: { children: ReactNode }) {
  return <span className="mk-pop-cnt">{children}</span>;
}

/** Action button for a popup card header. */
export function MasterPopupAction({ busy, disabled, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} aria-busy={busy || undefined} className={cx('mk-pop-act', busy && 'is-busy', className)}>
      {busy && <span className="mk-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

/** Wraps a MasterTable inside a popup card: rounded border box. */
export function MasterPopupTableBox({ dense, children }: {
  /** Tighter rows and smaller row icons. */
  dense?: boolean;
  children: ReactNode;
}) {
  return <div className={cx('mk-pop-tblbox', dense && 'is-dense')}>{children}</div>;
}

const ICON_TICK = MasterIcon.check(null);

/** Two (or more) "pick one" option cards; `cols`: cards per row. */
export function MasterChoices({ cols = 2, children }: { cols?: 1 | 2 | 3; children: ReactNode }) {
  return <div className={cx('mk-choices', cols !== 2 && `is-c${cols}`)} role="radiogroup">{children}</div>;
}

/** One option card: icon, tag, radio, title, description and ticked points. */
export function MasterChoice({ icon, tag, title, desc, points, selected, disabled, onSelect }: {
  icon: ReactNode; tag?: ReactNode; title: string; desc?: ReactNode; points?: ReactNode[];
  selected: boolean; disabled?: boolean; onSelect: () => void;
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} disabled={disabled}
      className={cx('mk-choice', selected && 'is-on')} onClick={onSelect}>
      <span className="mk-choice__top">
        <span className="mk-choice__ico">{icon}</span>
        {tag && <span className="mk-choice__tag">{tag}</span>}
        <span className="mk-choice__radio"><i /></span>
      </span>
      <span className="mk-choice__t">{title}</span>
      {desc && <span className="mk-choice__d">{desc}</span>}
      {points && points.length > 0 && (
        <span className="mk-choice__pts">{points.map((p, i) => <span key={i}>{ICON_TICK}{p}</span>)}</span>
      )}
    </button>
  );
}

/** Dashed help box in a popup card. `note`: small italic line at the end. */
export function MasterPopupInfo({ title, icon, note, children }: { title: string; icon?: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="mk-pop-info">
      <b className="mk-pop-info__t">{icon}{title}</b>
      {children}
      {note && <em className="mk-pop-info__n">{note}</em>}
    </div>
  );
}

/** One line of MasterPopupInfo: a green (ok) or red (no) pill and its text. */
export function MasterPopupInfoItem({ tone, label, children }: { tone: 'ok' | 'no'; label: string; children: ReactNode }) {
  return (
    <span className="mk-pop-info__i">
      <i className={cx('mk-pop-info__pill', `is-${tone}`)}>{tone === 'ok' ? ICON_TICK : ICON_X}{label}</i>
      {children}
    </span>
  );
}

/** Empty state inside a popup card; without icon/title it is a small "no match" line. */
export function MasterPopupEmpty({ icon, title, children }: { icon?: ReactNode; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mk-pop-empty">
      {icon && <span className="mk-pop-empty__ico">{icon}</span>}
      {title && <b>{title}</b>}
      {children && <small>{children}</small>}
    </div>
  );
}

/** Vertical timeline in a popup card (audit / history). One MasterTimelineItem per event. */
export function MasterTimeline({ children }: { children: ReactNode }) {
  return <div className="mk-tl">{children}</div>;
}

/** One event: tinted dot icon, title, then "by" / when meta. `tone`: teal (default), green, amber, red. */
export function MasterTimelineItem({ icon, title, by, byLabel, at, tone = 'teal' }: {
  icon: ReactNode; title: ReactNode; by?: ReactNode; byLabel?: string; at?: ReactNode; tone?: 'teal' | 'green' | 'amber' | 'red';
}) {
  return (
    <div className={cx('mk-tl__item', `is-${tone}`)}>
      <span className="mk-tl__dot">{icon}</span>
      <span className="mk-tl__b">
        <span className="mk-tl__t">{title}</span>
        {(by || at) && (
          <span className="mk-tl__meta">
            {by && <>{byLabel && <span className="mk-tl__lbl">{byLabel}</span>}<span className="mk-tl__by">{MasterIcon.user(11)}{by}</span></>}
            {by && at && <span className="mk-tl__sep">·</span>}
            {at && <span className="mk-tl__at">{MasterIcon.clock(11)}{at}</span>}
          </span>
        )}
      </span>
    </div>
  );
}
