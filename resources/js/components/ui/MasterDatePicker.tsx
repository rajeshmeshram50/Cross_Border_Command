import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './MasterDatePicker.css';

/* Shared event name with MasterTimePicker — opening any one picker closes
 * every other open date/time picker so they never stack on screen. Keep this
 * string identical to the one in MasterTimePicker.tsx. */
const PICKER_OPEN_EVENT = 'master-picker-open';

/** "YYYY-MM-DD" as that day on this computer. `new Date('2026-06-01')` is UTC midnight, the day before west of UTC. */
const toDate = (v: string) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00` : v);


export function MasterDatePicker({
  name,
  value,
  defaultValue,
  onChange,
  placeholder = 'Select date',
  minDate,
  maxDate,
  today: todayIso,
  disabled,
  invalid,
  popupClassName,
  onDisabledSelect,
}: {
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (v: string) => void;
  placeholder?: string;
  minDate?: string;
  maxDate?: string;
  /** The day to treat as today (YYYY-MM-DD) when it is not this computer's, e.g. the day in India. */
  today?: string;
  disabled?: boolean;
  invalid?: boolean;
  /** Extra class on the portalled popup so a host can re-theme it (e.g. teal). */
  popupClassName?: string;
  /** When provided, min/max-blocked DAYS, MONTHS and YEARS stay clickable
   *  (rendered greyed) and fire this with the blocked date (day, or the 1st of
   *  the blocked month/year) instead of being inert — lets a host show a toast
   *  like "no quota is set up for this year". */
  onDisabledSelect?: (dateIso: string) => void;
}) {
  const [internal, setInternal] = useState<string>(defaultValue ?? '');
  useEffect(() => {
    if (value === undefined) setInternal(defaultValue ?? '');
  }, [defaultValue, value]);
  const currentValue = value !== undefined ? value : internal;

  const [open, setOpen] = useState(false);
  const pickerId = useId();

  const [viewDate, setViewDate] = useState<Date>(() => {
    if (currentValue) return toDate(currentValue);
    // Open on the CURRENT month by default; only clamp into [minDate, maxDate]
    // when today falls outside it. (Previously it jumped straight to maxDate's
    // month — e.g. a Dec salary cap made the picker open in December.)
    const t = todayIso ? toDate(todayIso) : new Date();
    if (maxDate && t > toDate(maxDate)) return toDate(maxDate);
    if (minDate && t < toDate(minDate)) return toDate(minDate);
    return t;
  });
  const [popupPos, setPopupPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  
  /* Single-open coordination: announce when we open so other open date/time
   * pickers close, and close ourselves when another picker opens. */
  useEffect(() => {
    if (!open) return;
    document.dispatchEvent(new CustomEvent(PICKER_OPEN_EVENT, { detail: pickerId }));
    const onOther = (e: Event) => {
      if ((e as CustomEvent).detail !== pickerId) setOpen(false);
    };
    document.addEventListener(PICKER_OPEN_EVENT, onOther);
    return () => document.removeEventListener(PICKER_OPEN_EVENT, onOther);
  }, [open, pickerId]);

  useEffect(() => {
    if (!open || !wrapRef.current) { setPopupPos(null); return; }
    const update = () => {
      if (!wrapRef.current) return;
      const rect = wrapRef.current.getBoundingClientRect();
      const margin = 8;
      const gap = 5;
      const popupW = 240;   // matches the popup's fixed 240px width
      // Clamp horizontally so the calendar never spills off the right edge.
      // Critical inside right-side drawers (e.g. Request Leave) where the
      // field sits near the screen edge and the popup would overflow — this
      // is what kept the Saturday column on-screen (HRMS-BUG-088).
      let left = rect.left;
      if (left + popupW + margin > window.innerWidth) {
        left = Math.max(margin, window.innerWidth - popupW - margin);
      }
      // Open BELOW the field by default. Flip above when there isn't room for
      // the full calendar below AND there's more room above — so a low field
      // in a tall modal opens upward instead of cramming a scrolled calendar
      // into a sliver below it. `desired` is the calendar's real rendered
      // height (measured on the post-render raf pass; the fallback covers the
      // first frame). Positioning never uses it — the above-branch anchors by
      // `bottom` so it stays snug regardless of height.
      const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
      const spaceAbove = rect.top - gap - margin;
      const desired = popupRef.current?.offsetHeight || 320;
      // Never let maxHeight collapse the popup to an invisible sliver — clamp
      // to a sane minimum so the calendar is ALWAYS visible even when the
      // chosen side is cramped (it may slightly overflow, but it shows).
      const MIN_H = 220;
      if (spaceBelow >= desired || spaceBelow >= spaceAbove) {
        // Open below, anchored to the field's bottom edge.
        setPopupPos({ top: rect.bottom + gap, left, width: rect.width, maxHeight: Math.max(MIN_H, spaceBelow) });
      } else {
        // Flip above. Anchor the popup's BOTTOM edge just above the field
        // (via `bottom`) instead of computing `top` from an estimated height —
        // an over-estimated height used to push the calendar far up and leave
        // a big gap between it and the field. Bottom-anchoring keeps it snug
        // no matter the rendered height.
        setPopupPos({ bottom: window.innerHeight - rect.top + gap, left, width: rect.width, maxHeight: Math.max(MIN_H, spaceAbove) });
      }
    };
    update();
    // Re-measure once the popup has actually rendered so the flip decision +
    // position use its true height (the first pass uses the estimate).
    const raf = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', update); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      const inWrap = wrapRef.current?.contains(target);
      const inPopup = popupRef.current?.contains(target);
      if (!inWrap && !inPopup) setOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    // Close if the user scrolls any ancestor (modal body, page, etc.) so the
    // portalled popup doesn't float in a stale position.
    const onScroll = (e: Event) => { if (!popupRef.current?.contains(e.target as Node)) setOpen(false); };
    // Capture phase: modal wrappers often stopPropagation on mousedown to
    // avoid backdrop-close, which (in React 17+) also blocks the native event
    // from reaching a bubble-phase document listener — leaving this picker
    // stuck open when another field inside the modal is clicked. Capturing
    // runs before that stopPropagation can swallow the event.
    document.addEventListener('mousedown', handler, true);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', handler, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  // When the bound value changes externally (e.g. record loaded in edit mode),
  // pull the month view into the selected month so it's visible on open.
  // Ignore an unparseable value — `new Date('Lifetime')` is an Invalid Date,
  // and letting it reach viewDate NaNs getFullYear()/getMonth() and renders the
  // day grid blank, which reads to the user as "the calendar doesn't open".
  useEffect(() => {
    if (!currentValue) return;
    const d = toDate(currentValue);
    if (!Number.isNaN(d.getTime())) setViewDate(d);
  }, [currentValue]);

  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  // Normalize to midnight so day-level comparisons aren't thrown off by the
  // "now" time-of-day that `new Date()` carries.
  const dayOnly = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const minD = minDate ? dayOnly(toDate(minDate)) : null;
  const maxD = maxDate ? dayOnly(toDate(maxDate)) : null;
  const today = todayIso ? toDate(todayIso) : new Date();
  const todayDisabled =
    (!!minD && dayOnly(today) < minD) ||
    (!!maxD && dayOnly(today) > maxD);
  const selected = currentValue ? toDate(currentValue) : null;
  // DD-Mon-YYYY (e.g. 11-Jun-2026) — dashed, matching the app's display format.
  const MDP_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const display = (() => {
    if (!currentValue) return '';
    const d = toDate(currentValue);
    return Number.isNaN(d.getTime())
      ? ''
      : `${String(d.getDate()).padStart(2, '0')}-${MDP_MONTHS[d.getMonth()]}-${d.getFullYear()}`;
  })();

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  // The popup has three drill-down views: day grid (default), month grid,
  // and year grid. Clicking the title in the header walks `days → months →
  // years`; picking a value walks back down the chain.
  const [view, setView] = useState<'days' | 'months' | 'years'>('days');
  // Reset to the day grid every time the popup re-opens so the user always
  // starts on the familiar day picker. Also re-anchor the month view on the
  // selected date (or today): browsing to a far month and closing WITHOUT
  // picking a date used to leave the calendar stranded on that month, so
  // reopening showed e.g. "February 2023" while the field held a 2026 date
  // (the value-sync effect below only fires when currentValue *changes*).
  useEffect(() => {
    if (!open) return;
    setView('days');
    setViewDate((() => {
      if (currentValue) return toDate(currentValue);
      const t = todayIso ? toDate(todayIso) : new Date();
      if (maxDate && t > toDate(maxDate)) return toDate(maxDate);
      if (minDate && t < toDate(minDate)) return toDate(minDate);
      return t;
    })());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Year grid spans 12 years anchored on the current view year.
  const yearBlockStart = Math.floor(year / 12) * 12;
  const monthLabelsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const prev = () => {
    if (view === 'days')        setViewDate(new Date(year, month - 1, 1));
    else if (view === 'months') setViewDate(new Date(year - 1, month, 1));
    else                        setViewDate(new Date(year - 12, month, 1));
  };
  const next = () => {
    if (view === 'days')        setViewDate(new Date(year, month + 1, 1));
    else if (view === 'months') setViewDate(new Date(year + 1, month, 1));
    else                        setViewDate(new Date(year + 12, month, 1));
  };

  // Title click: walks one level up in the drill-down (days → months → years),
  // and stops at the year grid (no level above it).
  const onTitleClick = () => {
    setView(v => (v === 'days' ? 'months' : v === 'months' ? 'years' : v));
  };
  const titleLabel =
    view === 'days'   ? viewDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    : view === 'months' ? String(year)
    :                     `${yearBlockStart} - ${yearBlockStart + 11}`;

  const sameDay = (a: Date | null, b: Date | null) =>
    !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  const commit = (v: string) => {
    if (value === undefined) setInternal(v);
    onChange?.(v);
  };

  return (
    <div
      ref={wrapRef}
      className={`master-datepicker-wrap${invalid ? ' invalid' : ''}${disabled ? ' disabled' : ''}`}
      style={{ position: 'relative', width: '100%' }}
    >
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        onClick={() => { if (!disabled) setOpen(o => !o); }}
        onKeyDown={e => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(o => !o); }
        }}
        className={`master-datepicker-toggle${open ? ' open' : ''}`}
      >
        <span className={display ? 'master-datepicker-value' : 'master-datepicker-placeholder'}>
          {display || placeholder}
        </span>
        {currentValue && !disabled && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); commit(''); }}
            className="master-datepicker-clear"
            title="Clear"
          >
            <i className="ri-close-line" />
          </button>
        )}
        <i className="ri-calendar-line master-datepicker-icon" />
      </div>

      {open && !disabled && popupPos && createPortal(
        <div
          ref={popupRef}
          className={`master-datepicker-popup ${popupClassName ?? ''}`}
          style={{
            position: 'fixed',
            // Always set BOTH top and bottom (the unused one to 'auto') — the
            // stylesheet has a non-!important `top: calc(100% + 5px)` for this
            // class, which on a position:fixed element resolves to just past
            // the viewport bottom. If we left `top` unset on the flip-above
            // branch, that CSS would leak in and push the popup off-screen
            // (it looked like the calendar "didn't open"). Explicit 'auto'
            // overrides it.
            top: popupPos.top !== undefined ? popupPos.top : 'auto',
            bottom: popupPos.bottom !== undefined ? popupPos.bottom : 'auto',
            left: popupPos.left,
            minWidth: Math.max(240, popupPos.width),
            maxHeight: popupPos.maxHeight,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            backgroundColor: '#ffffff',
            backgroundImage: 'none',
            opacity: 1,
          }}
        >
          {/* Header: nav + title (title is clickable to drill up: days → months → years) */}
          <div className="d-flex align-items-center justify-content-between master-datepicker-head">
            <button type="button" onClick={prev} className="master-datepicker-nav" title={view === 'days' ? 'Previous month' : view === 'months' ? 'Previous year' : 'Previous 12 years'}>
              <i className="ri-arrow-left-s-line" style={{ fontSize: 13 }} />
            </button>
            <button
              type="button"
              onClick={onTitleClick}
              className={`master-datepicker-title-btn${view !== 'years' ? ' is-clickable' : ''}`}
              disabled={view === 'years'}
              title={view === 'days' ? 'Click to pick a month or year' : view === 'months' ? 'Click to pick a year' : ''}
            >
              {titleLabel}
            </button>
            <button type="button" onClick={next} className="master-datepicker-nav" title={view === 'days' ? 'Next month' : view === 'months' ? 'Next year' : 'Next 12 years'}>
              <i className="ri-arrow-right-s-line" style={{ fontSize: 13 }} />
            </button>
          </div>

          {view === 'days' && (
            <>
              {/* Weekday labels */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, marginBottom: 2 }}>
                {['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => (
                  <div key={d} className="master-datepicker-dow">{d}</div>
                ))}
              </div>

              {/* Day grid */}
              {/* Always 6 weeks: the previous / next month's days fill the gaps, faint (as per HTML). */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3 }}>
                {Array.from({ length: 42 }).map((_, i) => {
                  const d = new Date(year, month, i - firstDow + 1);
                  const day = d.getDate();
                  const isOut = i < firstDow || i >= firstDow + daysInMonth;
                  const isToday = sameDay(today, d);
                  const isSelected = sameDay(selected, d);
                  const isDisabled =
                    (!!minD && d < minD) ||
                    (!!maxD && d > maxD);
                  // With an onDisabledSelect host, a blocked day stays clickable
                  // (a native `disabled` button swallows clicks) but is styled as
                  // blocked, so clicking it can raise a toast.
                  const blockedClickable = isDisabled && !!onDisabledSelect;
                  const cls = [
                    'master-datepicker-day',
                    isOut && 'is-out',
                    isSelected && 'is-selected',
                    isToday && !isSelected && 'is-today',
                    blockedClickable && 'is-blocked',
                  ].filter(Boolean).join(' ');
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={isDisabled && !onDisabledSelect}
                      onClick={() => {
                        if (isDisabled) { onDisabledSelect?.(fmt(d)); return; }
                        commit(fmt(d)); setOpen(false);
                      }}
                      className={cls}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {view === 'months' && (
            // Month grid — 4 columns × 3 rows. Picking a month drops back to
            // the day grid for that month so the user can pick the date.
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, padding: '4px 0' }}>
              {monthLabelsShort.map((m, i) => {
                const isCurrentView = i === month;
                const isSelectedMonth =
                  !!selected && selected.getFullYear() === year && selected.getMonth() === i;
                // A whole month is unreachable when its last day is before
                // minDate or its first day is after maxDate.
                const monthFirst = new Date(year, i, 1);
                const monthLast  = new Date(year, i + 1, 0);
                const isDisabled =
                  (!!minD && monthLast < minD) ||
                  (!!maxD && monthFirst > maxD);
                const blockedClickable = isDisabled && !!onDisabledSelect;
                const cls = [
                  'master-datepicker-cell',
                  isSelectedMonth && 'is-selected',
                  !isSelectedMonth && isCurrentView && 'is-today',
                  blockedClickable && 'is-blocked',
                ].filter(Boolean).join(' ');
                return (
                  <button
                    key={m}
                    type="button"
                    disabled={isDisabled && !onDisabledSelect}
                    onClick={() => {
                      if (isDisabled) { onDisabledSelect?.(fmt(new Date(year, i, 1))); return; }
                      setViewDate(new Date(year, i, 1)); setView('days');
                    }}
                    className={cls}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
          )}

          {view === 'years' && (
            // Year grid — 12 years per page, anchored on a 12-year block.
            // Picking a year drops back to the month grid for that year.
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, padding: '4px 0' }}>
              {Array.from({ length: 12 }).map((_, i) => {
                const y = yearBlockStart + i;
                const isCurrentView = y === year;
                const isSelectedYear = !!selected && selected.getFullYear() === y;
                // A whole year is unreachable when its last day is before
                // minDate or its first day is after maxDate.
                const yearFirst = new Date(y, 0, 1);
                const yearLast  = new Date(y, 11, 31);
                const isDisabled =
                  (!!minD && yearLast < minD) ||
                  (!!maxD && yearFirst > maxD);
                const blockedClickable = isDisabled && !!onDisabledSelect;
                const cls = [
                  'master-datepicker-cell',
                  isSelectedYear && 'is-selected',
                  !isSelectedYear && isCurrentView && 'is-today',
                  blockedClickable && 'is-blocked',
                ].filter(Boolean).join(' ');
                return (
                  <button
                    key={y}
                    type="button"
                    disabled={isDisabled && !onDisabledSelect}
                    onClick={() => {
                      if (isDisabled) { onDisabledSelect?.(fmt(new Date(y, 0, 1))); return; }
                      setViewDate(new Date(y, month, 1)); setView('months');
                    }}
                    className={cls}
                  >
                    {y}
                  </button>
                );
              })}
            </div>
          )}

          {/* Footer */}
          <div className="master-datepicker-footer">
            <button
              type="button"
              onClick={() => { commit(''); setOpen(false); }}
              className="clear-btn"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={todayDisabled}
              onClick={() => { commit(fmt(today)); setViewDate(today); setOpen(false); }}
              className="today-btn"
            >
              <i className="ri-calendar-line" />Today
            </button>
          </div>
        </div>,
        document.body
      )}

      {name !== undefined && <input type="hidden" name={name} value={currentValue} />}
    </div>
  );
}
