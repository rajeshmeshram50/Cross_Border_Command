/**
 * Cell pieces for MasterTable. Each one is a few lines of markup with the
 * Figma styles in MasterTable.css, so pages compose cells instead of copying
 * classes. Icons are sized by the CSS; pass any 24x24 viewBox svg.
 *
 *   MkSr       Sr. No chip                       <MkSr n={1} />
 *   MkCode     code chip + optional date         <MkCode code="C-101" date="11/02/2025" />
 *   MkTag      segment-name chip                 <MkTag>Wheat</MkTag>
 *   MkStack    vertical stack of chips           <MkStack><MkTag/>…</MkStack>
 *   MkId       bold id text (SEG-002)            <MkId>SEG-002</MkId>
 *   MkRow      pieces side by side               <MkRow><MkPill type dot/>{plusOne}</MkRow>
 *   MkPill     24px flag / risk / status pill    <MkPill tone="green" dot>Low Risk</MkPill>
 *   MkBadge    20px "+N more", "+1", country     <MkBadge onClick={…}>+1 more</MkBadge>
 *   MkEntity   solid icon + name + lines         <MkEntity icon={…} title="Gulf Star">…lines</MkEntity>
 *   MkPlace    soft icon + title + lines         <MkPlace icon={…} title="Germany" extra={<MkBadge>DE</MkBadge>}>…</MkPlace>
 *   MkPerson   title + lines, no icon            <MkPerson title="Omar Al Farsi" extra={…}>…</MkPerson>
 *   MkLoc      state, country + GST line          <MkLoc place="Maharashtra" region="India" sub="GST 27" />
 *   MkDash     "—" for an empty cell             <MkDash />
 *   MkClip     text cut after N chars + tooltip   <MkClip text={email} max={20} />
 *   MkLine     icon + one line of muted text     <MkLine icon={…}>+971-501234567</MkLine>
 *   MkCount    38x34 count button                <MkCount value={4} label="4 consignees mapped" onClick={…} />
 *   MkActions  row-action group                  <MkActions><MkAction …/></MkActions>
 *   MkAction   40px action (icon, or icon+label) <MkAction icon={…} label="Edit Customer" onClick={…} />
 */
import type { MouseEvent, ReactNode } from 'react';
import Tooltip from '../ui/Tooltip';
import './tokens.css';
import './MasterTable.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** Row clicks open the record on some lists; a button inside a cell must not. */
const own = (fn: () => void) => (e: MouseEvent) => { e.stopPropagation(); fn(); };

export type MkTone = 'teal' | 'aqua' | 'green' | 'amber' | 'gold' | 'red' | 'crimson' | 'grey';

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

/** Code chip for popup tables (26px). */
export function MkCodeChip({ children }: { children: ReactNode }) {
  return <span className="mk-codechip">{children}</span>;
}

/** Two lines in a cell: bold value and a small grey line. */
export function MkTwoLine({ title, sub, children }: { title?: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return <div className="mk-2l">{title != null && <b>{title}</b>}{children}{sub != null && <small>{sub}</small>}</div>;
}

/** A row of small pieces side by side, e.g. a type pill and its "+1". */
export function MkRow({ children }: { children: ReactNode }) {
  return <span className="mk-row">{children}</span>;
}

export function MkPill({ tone = 'teal', dot, type, icon, title, children }: {
  tone?: MkTone;
  /** Coloured dot before the text (risk / status pills). */
  dot?: boolean;
  /** Supplier-type pill (dot + type name): 2px wider padding. */
  type?: boolean;
  icon?: ReactNode;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span className={cx('mk-pill', `is-${tone}`, dot && 'has-dot', type && 'is-type')} title={title}>
      {dot && <i />}
      {icon}
      {children}
    </span>
  );
}

/** 20px badge. With onClick it renders as a button. */
export function MkBadge({ tone = 'solid', dot, title, onClick, children }: {
  /** 'solid' = filled teal gradient; the others are outlined tints. */
  tone?: 'solid' | 'teal' | 'green' | 'red' | 'crimson';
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

/** Text cut after `max` characters with "…"; the full text shows in a tooltip. Short text is shown as is. */
export function MkClip({ text, max = 20 }: { text: string; max?: number }) {
  if (text.length <= max) return <>{text}</>;
  return <Tooltip label={text}><span className="mk-clip">{text.slice(0, max).trimEnd()}…</span></Tooltip>;
}

/** A name is always one line: cut after `maxChars` (20 unless the table asks for more), full name in a tooltip. */
function Title({ title, extra, maxChars = 20 }: { title: string; extra?: ReactNode; maxChars?: number }) {
  return (
    <span className="mk-title">
      <b><MkClip text={title} max={maxChars} /></b>
      {extra}
    </span>
  );
}

export function MkEntity({ icon, title, extra, kicker, maxChars, children }: {
  /** An svg, or initials as text (e.g. "W"). */
  icon: ReactNode; title: string; extra?: ReactNode;
  /** Small teal uppercase line above the title, e.g. "Registered Office". */
  kicker?: ReactNode;
  /** Cut the name after this many characters (default 20; full name in a tooltip). */
  maxChars?: number;
  children?: ReactNode;
}) {
  return (
    <div className={cx('mk-entity', kicker != null && 'has-kicker')}>
      <span className="mk-entity__ico">{icon}</span>
      <div className="mk-body">
        {kicker != null && <span className="mk-entity__kicker">{kicker}</span>}
        <Title title={title} extra={extra} maxChars={maxChars} />{children}
      </div>
    </div>
  );
}

const FILE_I = {
  doc: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>,
  eye: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" /><circle cx="12" cy="12" r="3" /></svg>,
  dl: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>,
};

/** Attached file in a cell: file tile, name (cut, full name in a tooltip), View and Download.
 *  Without a file it shows `none` in grey. */
export function MkFile({ name, url, none = 'Not attached' }: { name?: string | null; url?: string | null; none?: string }) {
  if (!name) return <span className="mk-file-none">{none}</span>;
  return (
    <span className="mk-filecell">
      <span className="mk-filecell__ico">{FILE_I.doc}</span>
      <Tooltip label={name}><span className="mk-filecell__n">{name}</span></Tooltip>
      {url && (
        <span className="mk-filecell__acts">
          <Tooltip label={`View ${name}`}>
            <button type="button" className="mk-filecell__b" aria-label={`View ${name}`} onClick={own(() => window.open(url, '_blank', 'noopener'))}>{FILE_I.eye}</button>
          </Tooltip>
          <Tooltip label={`Download ${name}`}>
            <a className="mk-filecell__b is-dark" aria-label={`Download ${name}`} href={url} download={name} onClick={e => e.stopPropagation()}>{FILE_I.dl}</a>
          </Tooltip>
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

/** Simple location: `place` bold, `region` grey after a comma, then a small line
 *  (e.g. "GST 27"), or `none` in grey when there is nothing to show. */
export function MkLoc({ place, region, sub, none, maxChars }: { place: string; region?: string; sub?: ReactNode; none?: string; maxChars?: number }) {
  return (
    <div className="mk-loc">
      <span className="mk-loc__main"><b>{maxChars ? <MkClip text={place} max={maxChars} /> : place}</b>{region && <>, {region}</>}</span>
      {sub ? <span className="mk-loc__sub">{sub}</span> : none && <span className="mk-loc__none">{none}</span>}
    </div>
  );
}

/** "—" for an empty cell. */
export function MkDash() {
  return <span className="mk-dash">—</span>;
}

/** One line of secondary text. `teal` = the wrapping teal line under a name. */
export function MkLine({ icon, teal, strong, whatsapp, title, children }: {
  icon?: ReactNode; teal?: boolean;
  /** Dark 12px value with a teal icon (phone / email in a Contact Details column). */
  strong?: boolean;
  /** Green WhatsApp disc for the icon. */ whatsapp?: boolean; title?: string; children: ReactNode;
}) {
  return <span className={cx('mk-line', teal && 'mk-line--teal', strong && 'mk-line--strong', whatsapp && 'mk-line--wa')} title={title}>{icon}{children}</span>;
}

/** Small dot between two parts of one line (e.g. "Dubai · ZIP 00000"). */
export function MkLineSep() {
  return <i className="mk-line__sep" />;
}

export function MkCount({ value, label, disabled, onClick }: { value: number; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Tooltip label={label}>
      <button type="button" className={cx('mk-count', value === 0 && 'is-zero')} aria-label={label} disabled={disabled} onClick={own(onClick)}>
        {value}
      </button>
    </Tooltip>
  );
}

/** Active / Inactive switch for an Action column (Figma .svl-tg). `label` is the tooltip and
 *  screen-reader name. */
export function MkSwitch({ on, label, disabled, onClick }: { on: boolean; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Tooltip label={label}>
      <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
        className={cx('mk-switch', on && 'is-on')} onClick={own(onClick)}>
        <span className="mk-switch__tr"><span /></span>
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
  /** Wide button with the label as text (e.g. "Evidence Vault"). */
  showLabel?: boolean;
  /** White button with a teal icon (secondary actions such as Map / Link). */
  soft?: boolean;
  disabled?: boolean;
  /** Dimmed with a not-allowed cursor, yet still clickable (its onClick says why it is not allowed). */
  locked?: boolean;
  /** Running (e.g. a download): marked busy and not clickable. */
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
      {icon}
      {showLabel && label}
    </button>
  );
  return showLabel ? btn : <Tooltip label={label}>{btn}</Tooltip>;
}
