import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Full-screen circular-progress popup for operations that genuinely take a few
 * seconds (bulk PDF generation, a payroll run). The server reports no real
 * progress, so `useEasedProgress` eases the ring toward ~90% while the request
 * is in flight and snaps it to 100% on completion — the wait reads as "working",
 * not "stuck". Extracted from the CLM trade-document download popup so payroll
 * and anything else can reuse it with its own colour and wording.
 */
export function ProgressRingModal({
  open,
  value,
  title,
  subtitle,
  color = '#10b981',        // payroll green by default
  textColor,                 // defaults to `color` — stays readable in dark mode
}: {
  open: boolean;
  value: number;
  title: string;
  subtitle?: string;
  color?: string;
  textColor?: string;
}) {
  if (!open) return null;
  const v = Math.max(0, Math.min(100, value));
  const R = 34, C = 2 * Math.PI * R;
  // Theme-aware via Velzon vars so the card, text and ring track follow
  // light/dark; the ring + % keep the brand colour (bright enough for both).
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 3000000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.5)', backdropFilter: 'blur(3px)' }}>
      <div style={{ width: 300, background: 'var(--vz-card-bg, #fff)', border: '1px solid var(--vz-border-color, #e6edf2)', borderRadius: 18, padding: '26px 24px 22px', textAlign: 'center', boxShadow: '0 24px 60px rgba(0,0,0,.35)' }}>
        <div style={{ position: 'relative', width: 92, height: 92, margin: '0 auto' }}>
          <svg width="92" height="92" viewBox="0 0 92 92">
            <circle cx="46" cy="46" r={R} fill="none" stroke="var(--vz-border-color, #e6edf2)" strokeWidth="8" />
            <circle cx="46" cy="46" r={R} fill="none" stroke={color} strokeWidth="8" strokeLinecap="round"
              strokeDasharray={C} strokeDashoffset={C * (1 - v / 100)} transform="rotate(-90 46 46)"
              style={{ transition: 'stroke-dashoffset .3s ease' }} />
          </svg>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 800, color: textColor ?? color }}>
            {Math.round(v)}<span style={{ fontSize: 12, fontWeight: 700, marginLeft: 1 }}>%</span>
          </div>
        </div>
        <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--vz-body-color, #0c2c3a)', marginTop: 14 }}>{title}</div>
        {subtitle && <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--vz-secondary-color, #5e7888)', marginTop: 6, lineHeight: 1.5 }}>{subtitle}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Eased 0→100 progress for a request with no real progress signal.
 *  start() on request begin, finish() on success, stop() on error. */
export function useEasedProgress() {
  const [value, setValue] = useState(0);
  const [active, setActive] = useState(false);
  const timer = useRef<number | null>(null);

  const clear = () => { if (timer.current) { window.clearInterval(timer.current); timer.current = null; } };

  const start = () => {
    clear();
    setActive(true);
    setValue(6);
    let p = 6;
    timer.current = window.setInterval(() => {
      p = Math.min(90, p + Math.random() * 7 + 2);
      setValue(Math.round(p));
    }, 300);
  };

  const finish = async () => {
    clear();
    setValue(100);
    await new Promise(res => setTimeout(res, 400)); // let 100% show briefly
    setActive(false);
    setValue(0);
  };

  const stop = () => { clear(); setActive(false); setValue(0); };

  // Hand control to real progress (e.g. download bytes): stop the auto-ease and
  // track the measured value, never going backward and never hitting 100 early.
  const set = (n: number) => {
    clear();
    setValue(prev => Math.min(99, Math.max(prev, Math.round(n))));
  };

  return { value, active, start, finish, stop, set };
}
