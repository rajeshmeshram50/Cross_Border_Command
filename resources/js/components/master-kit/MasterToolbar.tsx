/**
 * MasterToolbar: the row above a list table. Pass <MasterTabs> as `tabs` and
 * <MasterFilterButton> / <MasterSearch> (or any node) as children.
 */
import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import Tooltip from '../ui/Tooltip';
import { MasterIcon } from './MasterIcon';
import './tokens.css';
import './MasterToolbar.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

const svg = (children: ReactNode, sw = 2.2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const ICON_FILTER = svg(<>
  <line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" />
  <line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" />
  <line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" />
  <line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" />
</>);
const ICON_SEARCH = svg(<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>);
const ICON_X = MasterIcon.x(null, 2.6);

/* ── Row ── */
export function MasterToolbarTitle({ icon, title, sub, count }: { icon: ReactNode; title: string; sub?: string; count?: number | null }) {
  return (
    <div className="mk-tbtitle">
      <span className="mk-tbtitle__ico" aria-hidden="true">{icon}</span>
      <div className="mk-tbtitle__txt">
        <b>{title}{count != null && <span className="mk-tbtitle__n">{count}</span>}</b>
        {sub && <small>{sub}</small>}
      </div>
    </div>
  );
}

export function MasterToolbar({ tabs, children, className }: { tabs?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cx('mk-toolbar', className)}>
      {tabs}
      {children && <div className="mk-toolbar__tools">{children}</div>}
    </div>
  );
}

/* ── Scope tabs ── */
export type MasterTab<K extends string = string> = {
  key: K;
  label: string;
  /** Lighter note after the label; hidden on phones. */
  sub?: string;
  icon: ReactNode;
  /** Shown in the pill after the label; hidden when undefined or null. */
  count?: number | null;
  /** Small capitals pill after the label, e.g. "Coming soon"; hidden on phones. */
  note?: string;
  /** Greyed out and not clickable (e.g. a tab that is coming soon). */
  disabled?: boolean;
};

export function MasterTabs<K extends string>({ tabs, value, onChange, ariaLabel }: {
  tabs: MasterTab<K>[];
  value: K;
  onChange: (key: K) => void;
  ariaLabel?: string;
}) {
  return (
    <div className="mk-tabs" role="tablist" aria-label={ariaLabel}>
      {tabs.map(t => {
        const on = t.key === value;
        return (
          <button key={t.key} type="button" role="tab" aria-selected={on} className={cx('mk-tab', on && 'is-on')} disabled={t.disabled} onClick={() => { if (!on) onChange(t.key); }}>
            <span className="mk-tab__ico">{t.icon}</span>
            <span className="mk-tab__lbl">{t.label}{t.sub && <span className="mk-tab__sub">{t.sub}</span>}</span>
            {t.note && <span className="mk-tab__note">{t.note}</span>}
            {t.count != null && <span className="mk-tab__cnt">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Underlined tab strip for forms and popups; MasterTabs is the list-page tray. */
export function MasterSubTabs<K extends string>({ tabs, value, onChange, ariaLabel, list, flush }: {
  /** disabled: shown but not clickable (e.g. while the form saves). */
  tabs: { key: K; label: ReactNode; icon?: ReactNode; count?: number; note?: string; disabled?: boolean }[];
  value: K;
  onChange: (key: K) => void;
  ariaLabel?: string;
  /** List variant: under a list toolbar, with the table straight under the line. */
  list?: boolean;
  /** No line of its own; the parent row draws it. */
  flush?: boolean;
}) {
  return (
    <div className={cx('mk-stabs', list && 'mk-stabs--list', flush && 'mk-stabs--flush')} role="tablist" aria-label={ariaLabel}>
      {tabs.map(t => {
        const on = t.key === value;
        return (
          <button key={t.key} type="button" role="tab" aria-selected={on} className={cx('mk-stab', on && 'is-on')} disabled={t.disabled} onClick={() => { if (!on) onChange(t.key); }}>
            {t.icon && <span className="mk-stab__ico">{t.icon}</span>}
            {t.label}
            {t.count != null && <span className="mk-stab__n">{t.count}</span>}
            {t.note && <span className="mk-stab__n mk-stab__n--txt">{t.note}</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ── Filters button ── */
type FilterButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  /** Number of applied filters; the badge shows when > 0. */
  count?: number;
  label?: string;
};

/** forwardRef so a page can anchor its own filter popover to the button. */
export const MasterFilterButton = forwardRef<HTMLButtonElement, FilterButtonProps>(function MasterFilterButton(
  { count = 0, label = 'Filters', className, ...rest }, ref,
) {
  return (
    <button ref={ref} type="button" {...rest} className={cx('mk-fbtn', count > 0 && 'is-on', className)}>
      <span className="mk-fbtn__ico">{ICON_FILTER}</span>
      <span className="mk-fbtn__lbl">{label}</span>
      {count > 0 && <span className="mk-fbtn__badge">{count}</span>}
    </button>
  );
});

/* ── Search ── */
/** Typing pause before a search is handed to the page; clearing hands it over at once. */
const SEARCH_DELAY_MS = 300;

/**
 * The box keeps the typed text itself and hands the page the trimmed search only once typing pauses,
 * so a keystroke re-renders this box, not the whole list page.
 */
export function MasterSearch({ value, onSearch, placeholder, name = 'master-list-search' }: {
  /** The search the page last received (or set itself, e.g. a reset). */
  value: string;
  onSearch: (search: string) => void;
  placeholder: string;
  /** Unique per page, so browsers don't autofill one list's search into another. */
  name?: string;
}) {
  /* Chrome ignores autoComplete="off" on a field it takes for an email (the placeholder mentions one) and drops
     the email just saved in a form into it. A search input that stays read-only until focused is never autofilled. */
  const [armed, setArmed] = useState(false);

  const [typed, setTyped] = useState(value);
  const sentRef = useRef(value);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;
  // The page changed the search itself: show it.
  if (value !== sentRef.current) { sentRef.current = value; setTyped(value); }
  useEffect(() => {
    const next = typed.trim();
    if (next === sentRef.current) return;
    const t = window.setTimeout(() => { sentRef.current = next; onSearchRef.current(next); }, next ? SEARCH_DELAY_MS : 0);
    return () => window.clearTimeout(t);
  }, [typed]);

  return (
    <div className="mk-search">
      <span className="mk-search__ico">{ICON_SEARCH}</span>
      <input
        type="search"
        className="mk-search__input"
        name={name}
        readOnly={!armed}
        onFocus={() => setArmed(true)}
        onBlur={() => setArmed(false)}
        autoComplete="off"
        data-lpignore="true"
        data-form-type="other"
        placeholder={placeholder}
        aria-label={placeholder.replace(/…$/, '')}
        value={typed}
        onChange={e => setTyped(e.target.value)}
      />
      <Tooltip label="Clear search" disabled={!typed}>
        <button type="button" className="mk-search__clear" aria-label="Clear search" hidden={!typed} onClick={() => setTyped('')}>
          {ICON_X}
        </button>
      </Tooltip>
    </div>
  );
}
