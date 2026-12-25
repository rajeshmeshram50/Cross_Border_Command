/**
 * Planner date field (prototype .mtf-trig + .sh-cal): a field-style button showing dd/mm/yyyy that opens a
 * month calendar (Sunday first) with Today / Tomorrow / +7 days. Days before minDate cannot be picked.
 * Value in and out is YYYY-MM-DD, the same as the kit MasterDateField it replaces in the planner forms.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MasterIcon } from '../../../../components/master-kit';
import { MONTHS, addDays, dmy, isoOf, todayIso } from './meetingModel';

const cx = (...n: (string | false | null | undefined)[]) => n.filter(Boolean).join(' ');
const WK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const POP_W = 300;
const POP_H = 370;

export function MeetingDateField({ value, onChange, minDate, invalid, placeholder = 'Select date' }: {
  value: string; onChange: (v: string) => void; minDate?: string; invalid?: boolean; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => { const d = new Date(`${value || todayIso()}T00:00:00`); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  const toggle = () => {
    if (open) { setOpen(false); return; }
    const d = new Date(`${value || todayIso()}T00:00:00`);
    setView({ y: d.getFullYear(), m: d.getMonth() });
    setOpen(true);
  };

  /* Below the field, or above it when there is no room (prototype mtfCal). */
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const h = Math.max(pop.current?.offsetHeight ?? 0, POP_H);
    setPos({
      left: Math.max(12, Math.min(r.left, window.innerWidth - POP_W - 12)),
      top: window.innerHeight - r.bottom - 12 >= h ? r.bottom + 6 : Math.max(12, r.top - 6 - h),
    });
  }, [open, view]);

  /* Outside click, Escape (kept from the popup underneath), scroll or resize closes it. */
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    // Scrolling inside the calendar keeps it; any other scroll (or a resize, target = window) closes it.
    const away = (e: Event) => { if (!(e.target instanceof Node && pop.current?.contains(e.target))) setOpen(false); };
    document.addEventListener('mousedown', out, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', away);
    return () => {
      document.removeEventListener('mousedown', out, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', away);
    };
  }, [open]);

  const pick = (v: string) => { onChange(v); setOpen(false); btn.current?.focus(); };
  const nav = (d: number) => setView(p => { const m = p.m + d; return { y: p.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 }; });
  const blocked = (v: string) => !!minDate && v < minDate;

  const today = todayIso();
  const lead = new Date(view.y, view.m, 1).getDay();
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const prevBlocked = !!minDate && isoOf(new Date(view.y, view.m, 0)) < minDate;
  const quick: [string, string][] = [['Today', today], ['Tomorrow', addDays(today, 1)], ['+7 days', addDays(today, 7)]];

  return (
    <>
      <button ref={btn} type="button" className={cx('mk-input mk-mt-dt', open && 'is-open', invalid && 'is-error', !value && 'is-ph')}
        aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
        <span className="mk-mt-dt__v">{value ? dmy(value) : placeholder}</span>
        {MasterIcon.calendar(15)}
      </button>
      {open && createPortal(
        <div ref={pop} className="mk-mt-cal" role="dialog" aria-label="Choose a date"
          style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
          <div className="mk-mt-cal__hd">
            <button type="button" className="mk-mt-cal__nav" disabled={prevBlocked} onClick={() => nav(-1)} aria-label="Previous month">{MasterIcon.chevronLeft(14, 2.6)}</button>
            <b>{MONTHS[view.m]} {view.y}</b>
            <button type="button" className="mk-mt-cal__nav" onClick={() => nav(1)} aria-label="Next month">{MasterIcon.chevronRight(14, 2.6)}</button>
          </div>
          <div className="mk-mt-cal__wk">{WK.map(w => <span key={w}>{w}</span>)}</div>
          <div className="mk-mt-cal__g">
            {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
            {Array.from({ length: days }, (_, i) => {
              const v = isoOf(new Date(view.y, view.m, i + 1));
              return (
                <button key={v} type="button" disabled={blocked(v)} onClick={() => pick(v)} aria-label={dmy(v)} aria-pressed={v === value}
                  className={cx(v === value && 'is-sel', v === today && 'is-today')}>{i + 1}</button>
              );
            })}
          </div>
          <div className="mk-mt-cal__ft">
            {quick.map(([label, v]) => <button key={label} type="button" disabled={blocked(v)} onClick={() => pick(v)}>{label}</button>)}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
