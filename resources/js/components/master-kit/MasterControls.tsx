/**
 * MasterControls: small form and toolbar controls (segmented buttons, value tiles, slider, checks,
 * code boxes, icon buttons, copy bar, filter chip, "+N" popover, month field).
 */
import {
  useEffect, useLayoutEffect, useRef, useState,
  type ButtonHTMLAttributes, type ClipboardEvent, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { MkSpin, MkSwitch } from './MasterCells';
import { MasterDateField, MasterField, MasterInput } from './MasterField';
import { MasterPopupButton } from './MasterPopup';
import { MasterIcon } from './MasterIcon';
import './MasterControls.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/* ── Pick one ── */
export type MasterSegmentOption<K extends string = string> = {
  value: K; label: ReactNode; icon?: ReactNode; disabled?: boolean;
  /** Tooltip, e.g. why it is disabled. */
  title?: string;
};

/** Pick-one buttons in one bar. `size`: sm 40px, md 48px (as tall as the page tabs). `block`: full width, equal parts. */
export function MasterSegment<K extends string>({ options, value, onChange, size = 'sm', block, ariaLabel }: {
  options: MasterSegmentOption<K>[]; value: K | null;
  /** Also called for the button that is already on. */
  onChange: (value: K) => void;
  size?: 'sm' | 'md'; block?: boolean; ariaLabel?: string;
}) {
  return (
    <div className={cx('mk-seg', size === 'md' && 'mk-seg--md', block && 'is-block')} role="group" aria-label={ariaLabel}>
      {options.map(o => (
        <button key={o.value} type="button" className={cx('mk-seg__b', o.value === value && 'is-on')} aria-pressed={o.value === value}
          disabled={o.disabled} title={o.title} onClick={() => onChange(o.value)}>{o.icon}{o.label}</button>
      ))}
    </div>
  );
}

/* ── Period: ready ranges and a custom one ── */
const PERIOD_W = 300;
/** The day in India (YYYY-MM-DD), whatever the computer's time zone: the server reads the dates as IST days. */
const istYmd = (daysAgo = 0) => new Date(Date.now() + 330 * 60e3 - daysAgo * 864e5).toISOString().slice(0, 10);
const dayMonth = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

export type MasterPeriodValue<K extends string = string> = { key: K | 'custom'; /** Only for 'custom', YYYY-MM-DD. */ from?: string; to?: string };

/** MasterSegment of ready periods plus "Custom", which opens a small From / To box under it. */
export function MasterPeriod<K extends string>({ options, value, onChange }: {
  options: { value: K; label: string }[]; value: MasterPeriodValue<K>; onChange: (value: MasterPeriodValue<K>) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const today = istYmd();
  const open = !!pos;

  const toggle = () => {
    const r = bar.current?.getBoundingClientRect();
    if (open || !r) { setPos(null); return; }
    // Starts on the last 30 days.
    setFrom(value.from || istYmd(29)); setTo(value.to || today); setError('');
    setPos({ top: r.bottom + 8, left: Math.max(8, Math.min(r.right - PERIOD_W, window.innerWidth - PERIOD_W - 8)) });
  };
  const apply = () => {
    if (!from || !to) { setError('Select both dates.'); return; }
    if (from > to) { setError('“From” must be on or before “To”.'); return; }
    onChange({ key: 'custom', from, to });
    setPos(null);
  };

  useEffect(() => {
    if (!open) return;
    const away = () => setPos(null);
    const down = (e: Event) => {
      const el = e.target as Element;
      if (!pop.current?.contains(el) && !bar.current?.contains(el) && !el.closest?.('.master-datepicker-popup')) away();
    };
    // The calendar closes first, then this box.
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.master-datepicker-popup')) away(); };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', away);
    return () => {
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', away);
    };
  }, [open]);

  return (
    <div ref={bar} className="mk-period">
      <MasterSegment<K | 'custom'> ariaLabel="Period" value={value.key} onChange={k => { if (k === 'custom') toggle(); else { setPos(null); onChange({ key: k }); } }}
        options={[...options, {
          value: 'custom', icon: MasterIcon.calendar(12),
          label: value.key !== 'custom' || !value.from || !value.to ? 'Custom'
            : value.from === value.to ? dayMonth(value.from) : `${dayMonth(value.from)} – ${dayMonth(value.to)}`,
        }]} />
      {pos && createPortal(
        <div ref={pop} className="mk-period__pop mk-std" role="dialog" aria-label="Custom date range" style={{ ...pos, width: PERIOD_W }}>
          <div className="mk-period__hd">{MasterIcon.calendar(14)}<b>Custom date range</b></div>
          <MasterField label="From"><MasterDateField maxDate={today} today={today} value={from} onChange={v => { setFrom(v); setError(''); }} /></MasterField>
          <MasterField label="To" error={error}><MasterDateField maxDate={today} today={today} value={to} invalid={!!error} onChange={v => { setTo(v); setError(''); }} /></MasterField>
          <div className="mk-period__a">
            <MasterPopupButton onClick={() => setPos(null)}>Cancel</MasterPopupButton>
            <MasterPopupButton primary onClick={apply}>Apply</MasterPopupButton>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** Pick-one tiles with a large value and its unit ("30 / days"). */
export function MasterValueTiles<V extends string | number>({ options, value, onChange, cols = 4, ariaLabel }: {
  options: { value: V; big: ReactNode; unit: string; disabled?: boolean }[]; value: V | null; onChange: (value: V) => void;
  cols?: number; ariaLabel?: string;
}) {
  return (
    <div className="mk-vt" role="group" aria-label={ariaLabel} style={{ '--mk-cols': cols } as CSSProperties}>
      {options.map(o => (
        <button key={o.value} type="button" className={cx('mk-vt__b', o.value === value && 'is-on')} aria-pressed={o.value === value}
          disabled={o.disabled} onClick={() => onChange(o.value)}><b>{o.big}</b><small>{o.unit}</small></button>
      ))}
    </div>
  );
}

/* ── Slider ── */
/** Range slider with its label, current value and end marks. */
export function MasterSlider({ label, value, min, max, unit, onChange }: {
  label: string; value: number; min: number; max: number; unit?: string; onChange: (value: number) => void;
}) {
  const pct = max > min ? (value - min) / (max - min) * 100 : 0;
  return (
    <div className="mk-sl">
      <div className="mk-sl__top"><MasterMiniLabel>{label}</MasterMiniLabel><span className="mk-sl__v"><b>{value}</b>{unit}</span></div>
      <input type="range" className="mk-sl__in" aria-label={label} min={min} max={max} value={value}
        style={{ '--mk-pct': `${pct}%` } as CSSProperties} onChange={e => onChange(+e.target.value)} />
      <div className="mk-sl__ends"><span>{min}</span><span>{max}</span></div>
    </div>
  );
}

/** Small uppercase label for a control that is not a MasterField. */
export function MasterMiniLabel({ children }: { children: ReactNode }) {
  return <b className="mk-mini">{children}</b>;
}

/* ── On / off ── */
/** The kit switch with its text beside it; the whole row switches it. */
export function MasterSwitchRow({ on, text, sub, title, disabled, onChange }: {
  on: boolean; text: string; sub?: ReactNode;
  /** Tooltip, e.g. why it is locked. */
  title?: string; disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className={cx('mk-swr', on && 'is-on', disabled && 'is-off')} onClick={disabled ? undefined : () => onChange(!on)}>
      <MkSwitch on={on} label={title ?? text} disabled={disabled} onClick={() => onChange(!on)} />
      <span className="mk-swr__t"><b>{text}</b>{sub && <small>{sub}</small>}</span>
    </div>
  );
}

/** "I understand" checkbox row. `danger`: red, for a risky step. */
export function MasterCheck({ checked, danger, disabled, onChange, children }: {
  checked: boolean; danger?: boolean; disabled?: boolean; onChange: (checked: boolean) => void; children: ReactNode;
}) {
  return (
    <label className={cx('mk-check', checked && 'is-on', danger && 'is-danger', disabled && 'is-off')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span className="mk-check__box">{MasterIcon.check(11, 3.2)}</span>
      <span>{children}</span>
    </label>
  );
}

/** Grid of MasterCheckTile. */
export function MasterCheckTiles({ children }: { children: ReactNode }) {
  return <div className="mk-ctiles">{children}</div>;
}

/** Pick-many tile: tick box, name and count. */
export function MasterCheckTile({ on, label, count, onToggle }: { on: boolean; label: string; count?: number; onToggle: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} className={cx('mk-ctile', on && 'is-on')} onClick={onToggle}>
      <span className="mk-check__box">{MasterIcon.check(10, 3.2)}</span><b>{label}</b>{count != null && <i>{count}</i>}
    </button>
  );
}

/* ── Code boxes ── */
/** One box per digit of a one-time code: moves on by itself, Backspace goes back, a whole code can be pasted. */
export function MasterCodeInput({ value, onChange, onEnter, length = 6, size = 'md', invalid, busy, autoFocus }: {
  /** Digits typed so far, one per box ('' = empty). */
  value: string[]; onChange: (value: string[]) => void; onEnter?: () => void;
  length?: number; size?: 'sm' | 'md' | 'lg'; invalid?: boolean;
  /** Being checked: dimmed and locked. */
  busy?: boolean;
  /** Focus the first box on open, and again when the code is cleared after a wrong try. */
  autoFocus?: boolean;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const focus = (i: number) => refs.current[i]?.focus({ preventScroll: true });
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');
  const empty = digits.every(d => !d);
  useEffect(() => {
    if (!autoFocus) return;
    const t = setTimeout(() => focus(0), 40);
    return () => clearTimeout(t);
  }, [autoFocus]);
  useEffect(() => { if (autoFocus && empty && !invalid) focus(0); }, [autoFocus, empty, invalid]);

  const set = (i: number, d: string) => { const n = [...digits]; n[i] = d; onChange(n); };
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key === 'Backspace' && !digits[i] && i > 0) { e.preventDefault(); set(i - 1, ''); focus(i - 1); }
    else if (e.key === 'ArrowLeft') focus(i - 1);
    else if (e.key === 'ArrowRight') focus(i + 1);
    else if (e.key === 'Enter') { e.preventDefault(); onEnter?.(); }
  };
  const onPaste = (e: ClipboardEvent) => {
    const t = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, length);
    if (!t) return;
    e.preventDefault();
    onChange(Array.from({ length }, (_, k) => t[k] ?? ''));
    focus(Math.min(t.length, length - 1));
  };
  return (
    <div className={cx('mk-otp', `mk-otp--${size}`, invalid && 'is-bad', busy && 'is-busy')} role="group" aria-label={`${length}-digit code`} aria-busy={busy || undefined}>
      {digits.map((d, i) => [
        i > 0 && i * 2 === length && <span key="sep" className="mk-otp__sep" />,
        <input key={i} ref={el => { refs.current[i] = el; }} className={cx('mk-otp__d', d && 'is-f')}
          type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={1} aria-label={`Digit ${i + 1}`} aria-invalid={invalid || undefined}
          readOnly={busy} value={d} onPaste={onPaste} onKeyDown={e => onKey(e, i)}
          onChange={e => { const v = e.target.value.replace(/\D/g, '').slice(-1); set(i, v); if (v) focus(i + 1); }} />,
      ])}
    </div>
  );
}

/* ── Icon buttons ── */
/** Small icon-only button (show, copy, download, remove). `size`: sm 28px, md 34px. */
export function MasterIconButton({ icon, label, on, danger, red, size = 'sm', busy, disabled, href, className, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: ReactNode;
  /** Tooltip and accessible name. */
  label: string;
  on?: boolean;
  /** Red on hover. */
  danger?: boolean;
  /** Always red: Remove beside a chosen item. */
  red?: boolean;
  size?: 'sm' | 'md';
  /** Spinner in place of the icon. */
  busy?: boolean;
  /** Opens this address in a new tab. */
  href?: string;
}) {
  const cls = cx('mk-ib', size === 'md' && 'mk-ib--md', on && 'is-on', danger && 'is-danger', red && 'is-red', className);
  if (href) return <a className={cls} href={href} target="_blank" rel="noopener noreferrer" title={label} aria-label={label}>{icon}</a>;
  return (
    <button type="button" {...rest} className={cls} title={label} aria-label={label} disabled={disabled || busy} aria-busy={busy || undefined}>
      {busy ? <MkSpin /> : icon}
    </button>
  );
}

/** A MasterInput / MasterTextarea with buttons inside its right edge. `count`: how many buttons. */
export function MasterInputActions({ count, multiline, actions, children }: {
  count: number;
  /** For a textarea: the buttons stay at the top. */
  multiline?: boolean;
  actions: ReactNode; children: ReactNode;
}) {
  return (
    <div className={cx('mk-ina', multiline && 'is-multi')} style={{ '--mk-n': count } as CSSProperties}>
      {children}
      <MasterActionGroup>{actions}</MasterActionGroup>
    </div>
  );
}

/** The bar that holds MasterInputAction buttons. `large`: 36px buttons. */
export function MasterActionGroup({ large, children }: { large?: boolean; children: ReactNode }) {
  return <span className={cx('mk-ina__btns', large && 'is-large')}>{children}</span>;
}

/** One button of MasterInputActions / MasterActionGroup. `primary`: solid teal (Generate). */
export function MasterInputAction({ icon, label, on, primary, disabled, onClick }: {
  icon: ReactNode; label: string; on?: boolean; primary?: boolean; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className={cx('mk-ina__b', on && 'is-on', primary && 'is-primary')} title={label} aria-label={label}
      aria-pressed={on} disabled={disabled} onClick={onClick}>{icon}</button>
  );
}

/* ── Read-only value with a Copy button ── */
export function MasterCopyBar({ icon, label, value, onCopy }: { icon: ReactNode; label: string; value: string; onCopy: () => void }) {
  return (
    <div className="mk-copy">
      <span className="mk-copy__ico">{icon}</span>
      <div className="mk-copy__t"><small>{label}</small><code>{value}</code></div>
      <button type="button" className="mk-copy__b" onClick={onCopy}>{COPY}Copy</button>
    </div>
  );
}
const COPY = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

/* ── Active filter ── */
/** Strip under the toolbar that shows what the list is filtered by. */
export function MasterFilterChips({ children }: { children: ReactNode }) {
  return <div className="mk-fchips">{children}</div>;
}

export function MasterFilterChip({ icon, label, clearLabel = 'Clear filter', onClear }: { icon?: ReactNode; label: string; clearLabel?: string; onClear: () => void }) {
  return (
    <span className="mk-fchip" title={label}>
      {icon}<span className="mk-fchip__t">{label}</span>
      <button type="button" aria-label={clearLabel} onClick={onClear}>{MasterIcon.x(11, 2.6)}</button>
    </span>
  );
}

/* ── "+N" popover ── */
const MORE_W = 290;

/** "+N" button that opens the rest of a short list in a small popover. */
export function MasterMore({ count, title, children }: {
  count: number;
  /** Heading of the popover. */
  title: string; children: ReactNode;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r || r.bottom < 0 || r.top > window.innerHeight) return null;
    return { top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - MORE_W - 10)) };
  };
  const open = !!pos;
  useEffect(() => {
    if (!open) return;
    const inPop = (e: Event) => !!pop.current?.contains(e.target as Node);
    const down = (e: Event) => { if (!inPop(e) && !btn.current?.contains(e.target as Node)) setPos(null); };
    const follow = (e: Event) => { if (!inPop(e)) setPos(place()); };
    const away = () => setPos(null);
    // Taken first and stopped here, so Escape closes this and not the popup around it.
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setPos(null); } };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', away);
    return () => {
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', away);
    };
  }, [open]);
  return (
    <>
      <button ref={btn} type="button" className={cx('mk-more', open && 'is-on')} aria-expanded={open} title={`Show the other ${count}`}
        onClick={() => setPos(pos ? null : place())}>+{count}</button>
      {pos && createPortal(
        <div ref={pop} className="mk-more__pop mk-scrollbar" role="dialog" aria-label={title} style={{ ...pos, width: MORE_W }}><small>{title}</small>{children}</div>,
        document.body,
      )}
    </>
  );
}

/* ── Month and year (MM/YY) ── */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_W = 260;
const parseMonth = (v: string) => {
  const r = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(v.trim());
  return r ? { m: Number(r[1]) - 1, y: 2000 + Number(r[2]) } : null;
};

/** MM/YY field (card expiry): type it or pick it. Months before this one cannot be picked. */
export function MasterMonthField({ value, onChange, years = 20, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'prefix' | 'onClick' | 'type'> & {
  value: string; onChange: (value: string) => void;
  /** How many years ahead can be picked. */
  years?: number;
}) {
  const now = new Date();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => parseMonth(value)?.y ?? now.getFullYear());
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const picked = parseMonth(value);

  const toggle = () => {
    if (!open) setYear(parseMonth(value)?.y ?? now.getFullYear());
    setOpen(o => !o);
  };

  useLayoutEffect(() => {
    if (!open || !wrap.current) { setPos(null); return; }
    const place = () => {
      const r = wrap.current!.getBoundingClientRect();
      const left = Math.max(8, Math.min(r.left, window.innerWidth - MONTH_W - 8));
      const h = pop.current?.offsetHeight || 230;
      setPos(window.innerHeight - r.bottom - 13 >= h || r.top < h ? { top: r.bottom + 5, bottom: 'auto', left } : { top: 'auto', bottom: window.innerHeight - r.top + 5, left });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener('resize', place);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', place); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const inPop = (e: Event) => !!pop.current?.contains(e.target as Node);
    const down = (e: MouseEvent) => { if (!inPop(e) && !wrap.current?.contains(e.target as Node)) setOpen(false); };
    // Taken first and stopped here, so Escape closes this and not the popup around it.
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    const scroll = (e: Event) => { if (!inPop(e)) setOpen(false); };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('scroll', scroll, true);
    return () => {
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [open]);

  const pick = (m: number) => { onChange(`${String(m + 1).padStart(2, '0')}/${String(year % 100).padStart(2, '0')}`); setOpen(false); };
  const past = (m: number) => year < now.getFullYear() || (year === now.getFullYear() && m < now.getMonth());

  return (
    <div ref={wrap} className="mk-month">
      <button type="button" className="mk-month__b" aria-label="Pick the month and year" aria-expanded={open} onClick={toggle}>{MasterIcon.calendar(13)}</button>
      <MasterInput {...rest} type="text" value={value} maxLength={5} inputMode="numeric" autoComplete="off"
        onChange={e => onChange(e.target.value)} onClick={() => { if (!open) toggle(); }} />
      {open && pos && createPortal(
        <div ref={pop} className="master-datepicker-popup mk-month__pop" role="dialog" aria-label="Month and year" style={{ ...pos, width: MONTH_W }}>
          <div className="mk-month__hd">
            <button type="button" className="master-datepicker-nav" aria-label="Previous year" disabled={year <= now.getFullYear()} onClick={() => setYear(y => y - 1)}>{MasterIcon.chevronLeft(13)}</button>
            <span className="master-datepicker-title-btn">{year}</span>
            <button type="button" className="master-datepicker-nav" aria-label="Next year" disabled={year >= now.getFullYear() + years} onClick={() => setYear(y => y + 1)}>{MasterIcon.chevronRight(13)}</button>
          </div>
          <div className="mk-month__grid">
            {MONTHS.map((label, m) => {
              const sel = !!picked && picked.y === year && picked.m === m;
              const cur = year === now.getFullYear() && m === now.getMonth();
              return (
                <button key={label} type="button" disabled={past(m)} onClick={() => pick(m)}
                  className={cx('master-datepicker-cell', sel && 'is-selected', !sel && cur && 'is-today')}>{label}</button>
              );
            })}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
