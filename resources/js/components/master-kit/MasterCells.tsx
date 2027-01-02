/**
 * Cell pieces for MasterTable, so pages compose cells instead of copying classes.
 * Icons are sized by the CSS; pass any 24x24 viewBox svg.
 */
import { Fragment, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref } from 'react';
import Tooltip from '../ui/Tooltip';
import { MasterIcon } from './MasterIcon';
import './tokens.css';
import './MasterTable.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** Row clicks open the record on some lists; a button inside a cell must not. */
const own = (fn: () => void) => (e: MouseEvent) => { e.stopPropagation(); fn(); };

export type MkTone = 'teal' | 'aqua' | 'cyan' | 'mint' | 'sky' | 'green' | 'amber' | 'gold' | 'red' | 'crimson' | 'grey';

/** Serial number box. `pad`: two digits ("01"). */
export function MkSr({ n, pad }: { n: number; pad?: boolean }) {
  return <span className="mk-sr">{pad ? String(n).padStart(2, '0') : n}</span>;
}

export function MkCode({ code, date, dateTitle }: { code: string; date?: string; dateTitle?: string }) {
  return (
    <span className="mk-code">
      <span className="mk-codepill">{code}</span>
      {date && <span className="mk-code__date" title={dateTitle}>{date}</span>}
    </span>
  );
}

export function MkTag({ children, title }: { children: ReactNode; title?: string }) {
  return <span className="mk-tag" title={title}>{children}</span>;
}

export function MkStack({ children }: { children: ReactNode }) {
  return <span className="mk-stack">{children}</span>;
}

export function MkId({ children }: { children: ReactNode }) {
  return <b className="mk-id">{children}</b>;
}

/** Code chip for popup tables. */
export function MkCodeChip({ children }: { children: ReactNode }) {
  return <span className="mk-codechip">{children}</span>;
}

/** Two lines in a cell: bold value and a small grey line. */
export function MkTwoLine({ title, sub, center, children }: { title?: ReactNode; sub?: ReactNode; /** For a centred column. */ center?: boolean; children?: ReactNode }) {
  return <div className={cx('mk-2l', center && 'is-center')}>{title != null && <b>{title}</b>}{children}{sub != null && <small>{sub}</small>}</div>;
}

/** Grand total of a row in a filled teal box. */
export function MkTotal({ label = 'Total', children }: { label?: string; children: ReactNode }) {
  return <span className="mk-total"><small>{label}</small><b>{children}</b></span>;
}

/** Small pieces side by side. */
export function MkRow({ children }: { children: ReactNode }) {
  return <span className="mk-row">{children}</span>;
}

/** One teal icon + text line under an MkEntity title (the T&C "Domestic" line): one line, cut with "…". */
export function MkSubLine({ icon, title, grey, children }: { icon?: ReactNode; title?: string; grey?: boolean; children: ReactNode }) {
  return <span className={cx('mk-subline', grey && 'mk-subline--grey')} title={title}>{icon}<span>{children}</span></span>;
}

/** Several MkSubLine parts on one row, a small dot between them (T&C segment: "High Regulatory • C≠C Allowed"). */
export function MkSubLines({ children }: { children: ReactNode[] }) {
  const parts = children.filter(Boolean);
  return <span className="mk-sublines">{parts.map((p, i) => <Fragment key={i}>{i > 0 && <i className="mk-sublines__dot" />}{p}</Fragment>)}</span>;
}

/** A 0-max rank as stars; with children (e.g. an MkPill) the stars sit under it. */
export function MkStars({ value, max = 5, title, children }: { value: number; max?: number; title?: string; children?: ReactNode }) {
  const stars = <span className="mk-stars" title={children ? undefined : title}>{Array.from({ length: max }, (_, i) => <i key={i} className={i < value ? 'is-on' : undefined}>{MasterIcon.star(10, 2)}</i>)}</span>;
  return children ? <span className="mk-stars-cell" title={title}>{children}{stars}</span> : stars;
}

export function MkPill({ tone = 'teal', dot, type, icon, title, className, onClick, label, disabled, children }: {
  className?: string;
  tone?: MkTone;
  /** Coloured dot before the text (risk / status pills). */
  dot?: boolean;
  /** Type pill: slightly wider padding. */
  type?: boolean;
  icon?: ReactNode;
  title?: string;
  /** Makes the pill a button, e.g. a status that a click changes. */
  onClick?: () => void;
  /** With onClick: the accessible name, when the pill's text does not say what a click does. */
  label?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const pill = (
    <span className={cx('mk-pill', `is-${tone}`, dot && 'has-dot', type && 'is-type', className)} title={onClick ? undefined : title}>
      {dot && <i />}
      {icon}
      {children}
    </span>
  );
  return onClick
    ? <button type="button" className="mk-pill-btn" title={title} aria-label={label} disabled={disabled} onClick={own(onClick)}>{pill}</button>
    : pill;
}

/** Text-only button. `teal`: underlined link ("Try again"); `red`: small, "Clear all"; `ink`: a name in a cell that opens its record. */
export function MkTextButton({ tone = 'teal', title, onClick, children }: { tone?: 'teal' | 'red' | 'ink'; title?: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" className={cx('mk-txtbtn', `is-${tone}`)} title={title} onClick={own(onClick)}>{children}</button>;
}

/** Small badge; renders as a button when onClick is given. */
export function MkBadge({ tone = 'solid', dot, title, onClick, children }: {
  /** 'solid' = filled teal gradient; the others are outlined tints. */
  tone?: 'solid' | 'teal' | 'green' | 'red' | 'crimson' | 'amber';
  dot?: boolean;
  title?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  const cls = cx('mk-badge', tone === 'solid' ? 'mk-badge--solid' : `mk-badge--teal is-${tone}`);
  const body = <>{dot && <i />}{children}</>;
  return onClick
    ? <button type="button" className={cls} title={title} onClick={own(onClick)}>{body}</button>
    : <span className={cls} title={title}>{body}</span>;
}

/** Text cut after `max` characters, full text in a tooltip. */
export function MkClip({ text, max = 20 }: { text: string; max?: number }) {
  if (text.length <= max) return <>{text}</>;
  return <Tooltip label={text}><span className="mk-clip">{text.slice(0, max).trimEnd()}…</span></Tooltip>;
}

/** Bold name cut by the column width, with the full name in a tooltip only while it is cut. */
function FitName({ text }: { text: string }) {
  const ref = useRef<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setCut(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return <Tooltip label={text} disabled={!cut}><b ref={ref}>{text}</b></Tooltip>;
}

/** One-line name, cut after `maxChars` with the full name in a tooltip. `fit`: cut by the column width instead. */
function Title({ title, extra, maxChars = 20, fit }: { title: string; extra?: ReactNode; maxChars?: number; fit?: boolean }) {
  return (
    <span className="mk-title">
      {fit ? <FitName text={title} /> : <b><MkClip text={title} max={maxChars} /></b>}
      {extra}
    </span>
  );
}

export function MkEntity({ icon, title, extra, kicker, maxChars, fit, size, children }: {
  /** An svg, or initials as text. */
  icon?: ReactNode; title: string; extra?: ReactNode;
  /** Small teal uppercase line above the title. */
  kicker?: ReactNode;
  /** Cut the name after this many characters (default 20). */
  maxChars?: number;
  /** Cut the name by the column width and show the tooltip only while it is cut. */
  fit?: boolean;
  size?: 'lg';
  children?: ReactNode;
}) {
  return (
    <div className={cx('mk-entity', kicker != null && 'has-kicker', size === 'lg' && 'mk-entity--lg')}>
      {icon != null && <span className="mk-entity__ico">{icon}</span>}
      <div className="mk-body">
        {kicker != null && <span className="mk-entity__kicker">{kicker}</span>}
        <Title title={title} extra={extra} maxChars={maxChars} fit={fit} />{children}
      </div>
    </div>
  );
}

const FILE_I = {
  doc: MasterIcon.file(null, 2.2),
  eye: MasterIcon.eye(null),
  dl: MasterIcon.download(null),
  del: MasterIcon.trash(null),
  mail: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></svg>,
};

/** One button of an MkFile. `tone`: dark (download), swap (replace), mail (email), del (delete). */
export function MkFileAction({ icon, label, tone, menuOpen, busy, disabled, ref, onClick }: {
  icon: ReactNode; label: string; tone?: 'dark' | 'swap' | 'del' | 'mail';
  /** The button opens a menu: whether it is open now. */
  menuOpen?: boolean;
  /** Spinner in place of the icon. */
  busy?: boolean;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>; onClick: () => void;
}) {
  return (
    <Tooltip label={label}>
      <button type="button" ref={ref} className={cx('mk-filecell__b', tone && `is-${tone}`)} aria-label={label}
        aria-haspopup={menuOpen === undefined ? undefined : 'menu'} aria-expanded={menuOpen} aria-busy={busy || undefined} disabled={disabled} onClick={own(onClick)}>{busy ? <MkSpin /> : icon}</button>
    </Tooltip>
  );
}

/** An attached file in a cell or form: icon, name and its buttons. With `url` the View and Download buttons work by themselves;
 *  a file that needs a request uses onView / onDownload. `onOpen`: no buttons, the whole box opens the file. */
export function MkFile({ name, url, none = 'Not attached', icon = FILE_I.doc, note, onOpen, onView, onDownload, onMail, onDelete, actions, busy, disabled }: {
  name?: string | null; url?: string | null; none?: string; icon?: ReactNode;
  /** Small line under the name. */
  note?: string;
  onOpen?: () => void; onView?: () => void; onDownload?: () => void; onMail?: () => void; onDelete?: () => void;
  /** The button that shows a spinner. */
  busy?: 'view' | 'download' | null;
  /** Locks the buttons. */
  disabled?: boolean;
  /** More buttons (MkFileAction), before Delete. */
  actions?: ReactNode;
}) {
  if (!name) return <span className="mk-file-none">{none}</span>;
  const ico = <span className="mk-filecell__ico">{icon}</span>;
  if (onOpen) {
    return (
      <Tooltip label={`View ${name}`}>
        <button type="button" className="mk-filecell is-btn" onClick={own(onOpen)}>{ico}<span className="mk-filecell__n">{name}</span></button>
      </Tooltip>
    );
  }
  const view = onView ?? (url ? () => { window.open(url, '_blank', 'noopener'); } : undefined);
  return (
    <span className="mk-filecell">
      {ico}
      <Tooltip label={name}><span className="mk-filecell__n">{name}{note && <small>{note}</small>}</span></Tooltip>
      {(view || onDownload || onMail || actions || onDelete) && (
        <span className="mk-filecell__acts">
          {view && <MkFileAction icon={FILE_I.eye} label={`View ${name}`} busy={busy === 'view'} disabled={disabled} onClick={view} />}
          {onDownload ? <MkFileAction icon={FILE_I.dl} label={`Download ${name}`} tone="dark" busy={busy === 'download'} disabled={disabled} onClick={onDownload} /> : url && (
            <Tooltip label={`Download ${name}`}>
              <a className="mk-filecell__b is-dark" aria-label={`Download ${name}`} href={url} download={name} onClick={e => e.stopPropagation()}>{FILE_I.dl}</a>
            </Tooltip>
          )}
          {onMail && <MkFileAction icon={FILE_I.mail} label={`Email ${name}`} tone="mail" disabled={disabled} onClick={onMail} />}
          {actions}
          {onDelete && <MkFileAction icon={FILE_I.del} label={`Delete ${name}`} tone="del" onClick={onDelete} />}
        </span>
      )}
    </span>
  );
}

export function MkPlace({ icon, title, extra, maxChars, children }: { icon: ReactNode; title: string; extra?: ReactNode; maxChars?: number; children?: ReactNode }) {
  return (
    <div className="mk-place">
      <span className="mk-place__ico">{icon}</span>
      <div className="mk-body"><Title title={title} extra={extra} maxChars={maxChars} />{children}</div>
    </div>
  );
}

export function MkPerson({ title, extra, maxChars, children }: { title: string; extra?: ReactNode; maxChars?: number; children?: ReactNode }) {
  return (
    <div className="mk-person">
      <Title title={title} extra={extra} maxChars={maxChars} />
      {children}
    </div>
  );
}

/** Simple location: bold `place`, grey `region`, then `sub` (or `none` when empty). */
export function MkLoc({ place, region, sub, none, maxChars }: { place: string; region?: string; sub?: ReactNode; none?: string; maxChars?: number }) {
  return (
    <div className="mk-loc">
      <span className="mk-loc__main"><b>{maxChars ? <MkClip text={place} max={maxChars} /> : place}</b>{region && <>, {region}</>}</span>
      {sub ? <span className="mk-loc__sub">{sub}</span> : none && <span className="mk-loc__none">{none}</span>}
    </div>
  );
}

export function MkDash() {
  return <span className="mk-dash">—</span>;
}

/** One line of secondary text. `teal` = the wrapping teal line under a name. */
export function MkLine({ icon, teal, strong, kv, whatsapp, title, children }: {
  icon?: ReactNode; teal?: boolean;
  /** Label / value pairs (<em>HSN</em>1006…): grey labels, dark bold values (Figma product line). */
  kv?: boolean;
  /** Dark value with a teal icon, as the cell's main value. */
  strong?: boolean;
  /** Green WhatsApp disc for the icon. */ whatsapp?: boolean; title?: string; children: ReactNode;
}) {
  return <span className={cx('mk-line', teal && 'mk-line--teal', strong && 'mk-line--strong', kv && 'mk-line--kv', whatsapp && 'mk-line--wa')} title={title}>{icon}{children}</span>;
}

/** Small dot between two parts of one line. */
export function MkLineSep() {
  return <i className="mk-line__sep" />;
}

/** A product or service: generic name and kind, then code, HSN / SAC and GST. */
export function MkItem({ icon, name, generic, genericIcon, genericMax = 30, kind, code, taxLabel = 'HSN', tax, gst }: {
  icon: ReactNode; name: string; generic?: string; genericIcon?: ReactNode;
  /** Letters of the generic name shown before it is cut. */
  genericMax?: number;
  /** Kind of service, e.g. "Facility Services". */
  kind?: string;
  code?: string; taxLabel?: 'HSN' | 'SAC'; tax?: string; gst?: number | null;
}) {
  return (
    <MkEntity icon={icon} title={name} fit>
      {(generic || kind) && <MkLine>{generic && <MkLine teal icon={genericIcon}><MkClip text={generic} max={genericMax} /></MkLine>}{generic && kind && <MkLineSep />}{kind}</MkLine>}
      <MkLine kv>
        {code && <MkCodeChip>{code}</MkCodeChip>}<em>{taxLabel}</em>{tax || '—'}
        <MkLineSep /><em>GST</em>{gst != null ? `${gst}%` : '—'}
      </MkLine>
    </MkEntity>
  );
}

const METER_TONE = (v: number): MkTone => (v <= 25 ? 'crimson' : v <= 50 ? 'amber' : v <= 75 ? 'cyan' : 'green');

/** A 0-100 bar: `card` (label and score over the bar, for a list cell), `line` (bar, label and note in one row, under a
 *  field) or `bar` (the bar alone). Without `tone` the colour follows the value. */
export function MkMeter({ value, label, note, tone, variant = 'card', title }: {
  value: number; label?: ReactNode; note?: ReactNode; tone?: MkTone; variant?: 'card' | 'line' | 'bar'; title?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  const track = <span className="mk-meter__track"><i style={{ width: `${pct}%` }} /></span>;
  return (
    <span className={cx('mk-meter', `mk-meter--${variant}`, `is-${tone ?? METER_TONE(pct)}`)} title={title}>
      {variant === 'card' && <span className="mk-meter__top"><b><i />{label}</b><em>{pct}<small>/100</small></em></span>}
      {track}
      {variant === 'line' && <>{label && <b>{label}</b>}{note && <small>{note}</small>}</>}
    </span>
  );
}

/** Small spinner in the text colour, for a busy cell button. */
export function MkSpin() {
  return <span className="mk-spin" aria-hidden="true" />;
}

export function MkCount({ value, label, disabled, busy, onClick }: {
  value: number; label: string; disabled?: boolean;
  /** Spinner in place of the number. */
  busy?: boolean;
  /** Without it the count is a plain tile, not a button. */
  onClick?: () => void;
}) {
  const cls = cx('mk-count', value === 0 && 'is-zero');
  if (!onClick) return <span className={cls} title={label}>{value}</span>;
  return (
    <Tooltip label={label}>
      <button type="button" className={cls} aria-label={label} aria-busy={busy || undefined} disabled={disabled || busy} onClick={own(onClick)}>
        {busy ? <MkSpin /> : value}
      </button>
    </Tooltip>
  );
}

/** Active / Inactive switch; `label` is the tooltip and accessible name. */
/** `busy`: its request is running; locked, with a spinner in the knob. */
export function MkSwitch({ on, label, disabled, busy, onClick }: { on: boolean; label: string; disabled?: boolean; busy?: boolean; onClick: () => void }) {
  return (
    <Tooltip label={label}>
      <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled || busy} aria-busy={busy || undefined}
        className={cx('mk-switch', on && 'is-on', busy && 'is-busy')} onClick={own(onClick)}>
        <span className="mk-switch__tr"><span>{busy && <MkSpin />}</span></span>
      </button>
    </Tooltip>
  );
}

export function MkActions({ children }: { children: ReactNode }) {
  return <div className="mk-acts">{children}</div>;
}

export function MkAction({ icon, label, showLabel, soft, disabled, locked, busy, onClick }: {
  icon: ReactNode;
  /** Tooltip + screen-reader name; also the visible text when showLabel is set. */
  label: string;
  /** Show the label as button text. */
  showLabel?: boolean;
  /** White button with a teal icon, for secondary actions. */
  soft?: boolean;
  disabled?: boolean;
  /** Looks not-allowed but stays clickable, so onClick can explain why. */
  locked?: boolean;
  /** Marked busy and not clickable. */
  busy?: boolean;
  onClick: () => void;
}) {
  const btn = (
    <button
      type="button"
      className={cx('mk-act', soft && 'mk-act--soft', showLabel && 'has-label', locked && 'is-locked')}
      aria-label={showLabel ? undefined : label}
      aria-disabled={locked || undefined}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      onClick={own(onClick)}
    >
      {busy ? <MkSpin /> : icon}
      {showLabel && label}
    </button>
  );
  return showLabel ? btn : <Tooltip label={label}>{btn}</Tooltip>;
}
