/**
 * MasterPopup: shared popup frame (header / body / footer) plus the pieces used inside it.
 * Sizes: list 1240 (default), form 860, wide 1040, medium 784, narrow 560, full (the whole window). Escape closes the top popup.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterIcon } from './MasterIcon';
import { usePopupSwap } from './usePopupSwap';
import './tokens.css';
import './MasterPopup.css';

export type MasterPopupSize = 'list' | 'form' | 'wide' | 'medium' | 'narrow' | 'full';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

const ICON_X = MasterIcon.x(null);
const ICON_BACK = MasterIcon.arrowLeft(null, 2.6);

/** 40px popup footer button. Default = white Cancel style; `primary` = teal.
 *  `busy`: its request is running, so it is locked and a spinner takes the icon's place. */
export function MasterPopupButton({ primary, soft, busy, disabled, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; /** Light teal instead of grey, e.g. Export. */ soft?: boolean; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} aria-busy={busy || undefined}
      className={cx('mk-pop-btn', primary ? 'mk-pop-btn--primary' : 'mk-pop-btn--ghost', soft && 'is-soft', busy && 'is-busy', className)}>
      {busy && <span className="mk-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function MasterPopup({ title, titleTag, sub, icon, size = 'list', formHeader, width, zIndex, busy, onClose, stages, headerActions, headerBelow, footerStart, footer, className, children }: {
  /** Before the close button in the header. */
  headerActions?: ReactNode;
  /** Second row of the header, e.g. MasterPopupFacts. */
  headerBelow?: ReactNode;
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
    <div ref={setOv} className={cx('mk-pop-ov', isForm && 'is-form', size === 'full' && 'is-full')} style={zIndex ? { zIndex } : undefined}>
      <div className={cx('mk-pop', size !== 'list' && `mk-pop--${size}`, !!stages && 'has-stages', className)} style={width ? { maxWidth: `min(${width}px, calc(100vw - 32px))` } : undefined} role="dialog" aria-modal="true" aria-label={title}>
        <MasterPopupHeader form={isForm || formHeader || size === 'full'} icon={icon} title={titleTag ? <span className="mk-pop-hd__tline">{title}{titleTag}</span> : title} sub={sub} onClose={onClose} busy={busy} actions={headerActions} below={headerBelow} back={size === 'full'} />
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
export function MasterPopupHeader({ icon, title, sub, onClose, busy, form, actions, below, back }: {
  icon: ReactNode; title: ReactNode; sub?: ReactNode; onClose: () => void; busy?: boolean; form?: boolean; actions?: ReactNode;
  /** A second row inside the header. */
  below?: ReactNode;
  /** Back arrow instead of the cross. */
  back?: boolean;
}) {
  return (
    <div className={cx('mk-pop-hd', form && 'is-form')}>
      <div className="mk-pop-hd__ico">{icon}</div>
      <div className="mk-pop-hd__txt">
        <div className="mk-pop-hd__title">{title}</div>
        {sub && <div className="mk-pop-hd__sub">{sub}</div>}
      </div>
      {actions && <div className="mk-pop-hd__acts">{actions}</div>}
      <button type="button" className="mk-pop-hd__x" onClick={onClose} disabled={busy} aria-label={back ? 'Back' : 'Close'}>{back ? ICON_BACK : ICON_X}</button>
      {below}
    </div>
  );
}

type FactTone = 'cyan' | 'amber' | 'green';
/** Header row of a full-screen popup (pass as `headerBelow`): a box per detail, then one box with the totals and the overall progress. */
export function MasterPopupFacts({ items, stats, progress }: {
  items: { icon: ReactNode; label: string; value?: string; tone?: FactTone }[];
  stats: { label: string; value: number; tone?: FactTone }[];
  /** 0-100 */
  progress: number;
}) {
  return (
    <div className="mk-pop-facts">
      {items.map(i => (
        <div key={i.label} className="mk-pop-fact"><small>{i.icon}<span>{i.label}</span></small><b className={i.tone && `is-${i.tone}`} title={i.value}>{i.value || '—'}</b></div>
      ))}
      <div className="mk-pop-fact mk-pop-facts__sum">
        {stats.map(s => <span key={s.label}><small>{s.label}</small><b className={s.tone && `is-${s.tone}`}>{s.value}</b></span>)}
        <span className="mk-pop-facts__prog"><span><small>Overall Progress</small><b className="is-green">{progress}%</b></span><i><i style={{ width: `${progress}%` }} /></i></span>
      </div>
    </div>
  );
}

/** What the record belongs to, in the popup header (pass as `headerActions`); entries without a value are left out. */
export function MasterPopupRefs({ title = 'Business Reference', items }: { title?: string; items: { icon: ReactNode; label: string; value?: string }[] }) {
  return (
    <div className="mk-pop-refs">
      <small>{title}</small>
      <div className="mk-pop-refs__row">
        {items.filter(i => i.value).map(i => (
          <div key={i.label} className="mk-pop-refs__it"><i>{i.icon}</i><span><small>{i.label}</small><b title={i.value}>{i.value}</b></span></div>
        ))}
      </div>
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

/** Footer note; shows a teal dot when no icon is given. `steps`: progress dots instead, [reached, all]. */
export function MasterPopupNote({ icon, steps, plain, children }: { icon?: ReactNode; steps?: [number, number]; /** Text only: no pill, no icon. */ plain?: boolean; children: ReactNode }) {
  if (plain) return <span className="mk-pop-ftxt">{children}</span>;
  return (
    <span className="mk-pop-note">
      {steps
        ? <span className="mk-pop-note__steps" aria-hidden="true">{Array.from({ length: steps[1] }, (_, i) => <i key={i} className={i < steps[0] ? 'is-on' : undefined} />)}</span>
        : icon ?? <i className="mk-pop-note__dot" />}
      {children}
    </span>
  );
}

/** Red required-field asterisk for use inside a note. */
export function MasterRequiredMark() {
  return <span className="mk-pop-note__req">*</span>;
}

/** A card inside a popup: icon, uppercase title and an optional count. */
export function MasterPopupCard({ icon, title, count, sub, subInline, actions, invalid, fieldKey, className, children }: {
  icon: ReactNode; title: ReactNode;
  /** A number, or words ("2 products") in a light pill. */
  count?: number | string;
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
          <span className="mk-pop-card__title">{title}{count != null && <span className={cx('mk-pop-card__count', typeof count === 'string' && 'is-text')}>{count}</span>}</span>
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

/** Search box for a popup card header, or for the popup header itself (as `headerActions`). `block`: full width above a table. */
export function MasterPopupSearch({ value, onChange, placeholder, block, shortcut }: {
  value: string; onChange: (v: string) => void; placeholder: string; block?: boolean;
  /** Key shown at the end while the box is empty; the screen itself handles the key. */
  shortcut?: string;
}) {
  return (
    <label className={cx('mk-pop-search', block && 'is-block')}>
      {ICON_SEARCH}
      <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" />
      {value && <button type="button" className="mk-pop-search__x" aria-label="Clear search" onClick={() => onChange('')}>{ICON_X}</button>}
      {!value && shortcut && <kbd className="mk-pop-search__k" aria-hidden="true">{shortcut}</kbd>}
    </label>
  );
}

/** Count pill for a card header. */
export function MasterPopupCount({ children }: { children: ReactNode }) {
  return <span className="mk-pop-cnt">{children}</span>;
}

/** Action button for a popup card header. */
export function MasterPopupAction({ busy, soft, disabled, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; /** White with teal text, for a minor action. */ soft?: boolean }) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} aria-busy={busy || undefined} className={cx('mk-pop-act', busy && 'is-busy', soft && 'is-soft', className)}>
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

/** `row`: low cards, icon at the left of the title and a round tick at the right (no tag or points). `plain`: row cards with a bare icon and no tick. */
export function MasterChoices({ cols = 2, row, plain, children }: { cols?: 1 | 2 | 3; row?: boolean; plain?: boolean; children: ReactNode }) {
  return <div className={cx('mk-choices', cols !== 2 && `is-c${cols}`, (row || plain) && 'is-row', plain && 'is-plain')} role="radiogroup">{children}</div>;
}

/** One option card: icon, tag, radio, title, description and ticked points. */
export function MasterChoice({ icon, tag, title, desc, points, tone, selected, disabled, onSelect }: {
  icon: ReactNode; tag?: ReactNode; title: string; desc?: ReactNode; points?: ReactNode[];
  tone?: 'green' | 'red' | 'amber';
  selected: boolean; disabled?: boolean; onSelect: () => void;
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} disabled={disabled}
      className={cx('mk-choice', tone && `is-${tone}`, selected && 'is-on')} onClick={onSelect}>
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

const GO = { next: MasterIcon.chevronRight(null, 2.4), open: MasterIcon.chevronDown(null, 2.4) };

/** Row of MasterGateCard. `pointer`: the picked card points at the panel right under the row. */
export function MasterGateCards({ cols, pointer, children }: { cols: 2 | 3 | 4; pointer?: boolean; children: ReactNode }) {
  return <div className={cx('mk-gates', `is-c${cols}`, pointer && 'has-pointer')}>{children}</div>;
}

/** Large card of a "choose first, then the form" popup. Its last line is `includes` (what the choice covers) or `cta`;
 *  `children` (e.g. a picker) take that line's place, outside the card's own button. */
export function MasterGateCard({ icon, title, desc, no, radio, includes, more, arrow = true, cta, selected, disabled, onSelect, children }: {
  icon: ReactNode; title: string; desc: ReactNode;
  /** Number in the corner. */
  no?: number;
  /** Shows a radio in the corner. */
  radio?: boolean;
  includes?: string[];
  /** "+N" after `includes`. */
  more?: number;
  /** false: no arrow at the end of the `includes` line. */
  arrow?: boolean;
  cta?: string;
  selected?: boolean; disabled?: boolean; onSelect?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className={cx('mk-gate', selected && 'is-on', disabled && 'is-off')}>
      <span className="mk-gate__wm" aria-hidden="true">{icon}</span>
      <button type="button" className="mk-gate__btn" disabled={disabled} aria-pressed={selected} onClick={onSelect}>
        <span className="mk-gate__top">
          <span className="mk-gate__ico">{icon}</span>
          <span className="mk-gate__t">{title}</span>
          {no != null && <span className="mk-gate__no" aria-hidden="true">{String(no).padStart(2, '0')}</span>}
          {radio && <span className="mk-gate__radio">{selected && ICON_TICK}</span>}
        </span>
        <span className="mk-gate__d">{desc}</span>
        {includes && (
          <span className="mk-gate__inc">
            <small>Includes</small>
            <span>{includes.join(' · ')}{!!more && <> · <b>+{more}</b></>}</span>
            {arrow && <i>{selected ? GO.open : GO.next}</i>}
          </span>
        )}
        {cta && !children && <span className="mk-gate__cta">{cta}{!disabled && (selected ? GO.open : GO.next)}</span>}
      </button>
      {children && <div className="mk-gate__in">{children}</div>}
    </div>
  );
}

/** Numbered heading of one step inside a popup card; a tick once it is `done`. */
export function MasterGateStep({ no, done, title, hint }: { no: number; done?: boolean; title: string; hint?: ReactNode }) {
  return (
    <div className={cx('mk-gstep', done && 'is-done')}>
      <span className="mk-gstep__n">{done ? ICON_TICK : no}</span>
      <span className="mk-gstep__t"><b>{title}</b>{hint && <small>{hint}</small>}</span>
    </div>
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

/** One line of MasterPopupInfo: a green (ok) or red (no) pill and its text. `round`: a round tick or cross instead of the pill. */
export function MasterPopupInfoItem({ tone, label, round, children }: { tone: 'ok' | 'no'; label: string; round?: boolean; children: ReactNode }) {
  if (round) {
    return (
      <span className={cx('mk-pop-info__i', 'is-round', `is-${tone}`)}>
        <i>{tone === 'ok' ? ICON_TICK : ICON_X}</i><span className="visually-hidden">{label}: </span>{children}
      </span>
    );
  }
  return (
    <span className="mk-pop-info__i">
      <i className={cx('mk-pop-info__pill', `is-${tone}`)}>{tone === 'ok' ? ICON_TICK : ICON_X}{label}</i>
      {children}
    </span>
  );
}

export function MasterPopupEmpty({ icon, title, line, action, className, children }: { icon?: ReactNode; title?: ReactNode; line?: boolean; /** Button under the text. */ action?: ReactNode; className?: string; children?: ReactNode }) {
  return (
    <div className={cx('mk-pop-empty', line && 'is-line', className)}>
      {icon && <span className="mk-pop-empty__ico">{icon}</span>}
      {title && <b>{title}</b>}
      {children && <small>{children}</small>}
      {action}
    </div>
  );
}

/** Vertical timeline in a popup card (audit / history). One MasterTimelineItem per event. `plain`: all events in one white card, the latest one with a solid dot. */
export function MasterTimeline({ plain, children }: { plain?: boolean; children: ReactNode }) {
  return <div className={cx('mk-tl', plain && 'is-plain')}>{children}</div>;
}

/** One event: tinted dot icon, title, then "by" / when meta. `tone`: teal (default), green, amber, red. */
export function MasterTimelineItem({ icon, title, note, by, byLabel, at, tone = 'teal', children }: {
  icon: ReactNode; title: ReactNode; /** Line under the title. */ note?: ReactNode; /** Buttons under the meta. */ children?: ReactNode; by?: ReactNode; byLabel?: string; at?: ReactNode; tone?: 'teal' | 'green' | 'amber' | 'red';
}) {
  return (
    <div className={cx('mk-tl__item', `is-${tone}`)}>
      <span className="mk-tl__dot">{icon}</span>
      <span className="mk-tl__b">
        <span className="mk-tl__t">{title}</span>
        {note && <span className="mk-tl__note">{note}</span>}
        {(by || at) && (
          <span className="mk-tl__meta">
            {by && <>{byLabel && <span className="mk-tl__lbl">{byLabel}</span>}<span className="mk-tl__by">{MasterIcon.user(11)}{by}</span></>}
            {by && at && <span className="mk-tl__sep">·</span>}
            {at && <span className="mk-tl__at">{MasterIcon.clock(11)}{at}</span>}
          </span>
        )}
        {children}
      </span>
    </div>
  );
}
