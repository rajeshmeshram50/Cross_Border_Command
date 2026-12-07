/**
 * MasterPopup: the popup frame used by the Supplier / Product popups
 * (same look as MapPopupFrame), as a shared piece.
 *
 *   <MasterPopup
 *     size="form" icon={…} title="Edit Mapped Service" sub="…"
 *     onClose={close}
 *     footerStart={<MasterPager …/>}
 *     footer={<>
 *       <MasterPopupButton onClick={close}>Cancel</MasterPopupButton>
 *       <MasterPopupButton primary onClick={save}>{checkIcon}Save</MasterPopupButton>
 *     </>}
 *   >
 *     …body…
 *   </MasterPopup>
 *
 * Sizes: 'list' 1240px (default) · 'form' 860px · 'wide' 1040px · 'medium' 784px · 'narrow' 560px.
 * 'form' and 'wide' use the taller form header (50px icon, 19px title).
 * Escape closes it (not while busy, and only the top popup when one is open over another);
 * page scroll is locked while it is open.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './tokens.css';
import './MasterPopup.css';

export type MasterPopupSize = 'list' | 'form' | 'wide' | 'medium' | 'narrow';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

const ICON_X = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

/** 40px popup footer button. Default = white Cancel style; `primary` = teal. */
export function MasterPopupButton({ primary, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button type="button" {...rest} className={cx('mk-pop-btn', primary ? 'mk-pop-btn--primary' : 'mk-pop-btn--ghost', className)}>
      {children}
    </button>
  );
}

export function MasterPopup({ title, sub, icon, size = 'list', width, zIndex, busy, onClose, footerStart, footer, className, children }: {
  /** Stacking order of the overlay, for a popup opened over another full-screen layer. */
  zIndex?: number;
  title: string;
  sub?: ReactNode;
  icon: ReactNode;
  size?: MasterPopupSize;
  /** An exact width in px instead of the size's (it still fits the window). */
  width?: number;
  /** Saving: a veil covers the body and Close / Escape are disabled. */
  busy?: boolean;
  onClose: () => void;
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

  // Lock page scroll (html too, or the page behind still scrolls) and close on Escape.
  // A layout effect, so the lock is in place before the first paint: with a plain effect the page
  // scrollbar showed for a frame and then vanished, and the page behind jumped sideways. The page
  // also keeps the scrollbar's width as padding, so nothing behind the popup moves.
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
    <div ref={ovRef} className={cx('mk-pop-ov', isForm && 'is-form')} style={zIndex ? { zIndex } : undefined}>
      <div className={cx('mk-pop', size !== 'list' && `mk-pop--${size}`, className)} style={width ? { maxWidth: `min(${width}px, calc(100vw - 32px))` } : undefined} role="dialog" aria-modal="true" aria-label={title}>
        <MasterPopupHeader form={isForm} icon={icon} title={title} sub={sub} onClose={onClose} busy={busy} />
        <div className="mk-pop-bd">
          {children}
          {busy && <div className="mk-pop-veil" aria-hidden="true" />}
        </div>
        {(footer || footerStart) && <MasterPopupFooter start={footerStart}>{footer}</MasterPopupFooter>}
      </div>
    </div>,
    document.body,
  );
}

/** The popup header on its own, for a page-built frame (e.g. a full-size Add form).
 *  `form`: the taller form header (50px icon, 19px title). `actions`: buttons before the close button. */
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

/** 40px translucent button in a popup header (the Customer form's "Same as Customer" / Supplier's
 *  GST · TDS buttons). `on`: filled white (a value is set); disabled: locked look. */
export function MasterPopupHeadButton({ on, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) {
  return <button type="button" {...rest} className={cx('mk-pop-hd__btn', on && 'is-on', className)}>{children}</button>;
}

/** The popup footer on its own, for a page-built frame. `start` = left side (a note, a pager). */
export function MasterPopupFooter({ start, children }: { start?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mk-pop-ft">
      {start}
      {children && <div className="mk-pop-ft__btns">{children}</div>}
    </div>
  );
}

/** Footer note, e.g. "Read-only · edit from Edit Customer". Without an icon it shows a teal dot. */
export function MasterPopupNote({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return <span className="mk-pop-note">{icon ?? <i className="mk-pop-note__dot" />}{children}</span>;
}

/** The red * inside a note: "Fields marked with <MasterRequiredMark /> are required". */
export function MasterRequiredMark() {
  return <span className="mk-pop-note__req">*</span>;
}

/** A card inside a popup: icon, uppercase title and an optional count. */
export function MasterPopupCard({ icon, title, count, sub, subInline, actions, invalid, fieldKey, className, children }: {
  icon: ReactNode; title: string; count?: number;
  /** Small grey line under the title. */
  sub?: ReactNode;
  /** Show the sub on the title line, after a "|". */
  subInline?: boolean;
  /** Right side of the card header, e.g. MasterPopupSearch + MasterPopupAction. */
  actions?: ReactNode;
  /** Red ring: something required inside the card is missing. */
  invalid?: boolean;
  /** Sets data-field, so a form can scroll to it. */
  fieldKey?: string;
  /** Extra class on the card, for a screen's own tweaks. */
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

/** A read-only table inside a popup card. `alignLeft`: every column but the first is left-aligned.
 *  `maxRows`: show that many rows, the rest scroll inside the table under a fixed header. */
export function MasterPopupTable({ head, rows, alignLeft, maxRows }: { head: ReactNode[]; rows: ReactNode[][]; alignLeft?: boolean; maxRows?: number }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [cap, setCap] = useState<{ h: number; hd: number } | undefined>();
  // Rows differ in height (one-line vs two-line cells), so measure the header + the first maxRows rows.
  // Measured again whenever the table resizes: the web font loads after the first paint and makes rows taller.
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

/** 48px search box for a popup card header. `block`: a full-width 42px search above a table. */
export function MasterPopupSearch({ value, onChange, placeholder, block }: { value: string; onChange: (v: string) => void; placeholder: string; block?: boolean }) {
  return (
    <label className={cx('mk-pop-search', block && 'is-block')}>
      {ICON_SEARCH}
      <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" />
      {value && <button type="button" className="mk-pop-search__x" aria-label="Clear search" onClick={() => onChange('')}>{ICON_X}</button>}
    </label>
  );
}

/** Count pill for a card header, e.g. "6 documents". */
export function MasterPopupCount({ children }: { children: ReactNode }) {
  return <span className="mk-pop-cnt">{children}</span>;
}

/** 40px "Map …" button for a popup card header. */
export function MasterPopupAction({ className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...rest} className={cx('mk-pop-act', className)}>{children}</button>;
}

/** Wraps a MasterTable inside a popup card: rounded border box. */
export function MasterPopupTableBox({ children }: { children: ReactNode }) {
  return <div className="mk-pop-tblbox">{children}</div>;
}

const ICON_TICK = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
);

/** Two (or more) "pick one" option cards. */
export function MasterChoices({ children }: { children: ReactNode }) {
  return <div className="mk-choices" role="radiogroup">{children}</div>;
}

/** One option card: icon, tag (e.g. "Create"), radio, title, description and ticked points. */
export function MasterChoice({ icon, tag, title, desc, points, selected, disabled, onSelect }: {
  icon: ReactNode; tag?: string; title: string; desc?: ReactNode; points?: ReactNode[];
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

/** Dashed help box in a popup card, e.g. "What will be copied". `note`: the small italic line at the end. */
export function MasterPopupInfo({ title, icon, note, children }: { title: string; icon?: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="mk-pop-info">
      <b className="mk-pop-info__t">{icon}{title}</b>
      {children}
      {note && <em className="mk-pop-info__n">{note}</em>}
    </div>
  );
}

/** One line of MasterPopupInfo: a green "✓ Copied" / red "✗ Not copied" pill and its text. */
export function MasterPopupInfoItem({ tone, label, children }: { tone: 'ok' | 'no'; label: string; children: ReactNode }) {
  return (
    <span className="mk-pop-info__i">
      <i className={cx('mk-pop-info__pill', `is-${tone}`)}>{tone === 'ok' ? ICON_TICK : ICON_X}{label}</i>
      {children}
    </span>
  );
}

/** Empty state inside a popup card. Without icon and title it is the small "no match" line. */
export function MasterPopupEmpty({ icon, title, children }: { icon?: ReactNode; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mk-pop-empty">
      {icon && <span className="mk-pop-empty__ico">{icon}</span>}
      {title && <b>{title}</b>}
      {children && <small>{children}</small>}
    </div>
  );
}
