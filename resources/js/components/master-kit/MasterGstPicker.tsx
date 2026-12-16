/**
 * MasterGstPicker: GST % single-select used by the Product and Service GST fields. Each rate shows its
 * CGST + SGST split and IGST; the list is portalled to <body> so a popup's rounded clip never cuts it off.
 * Keyboard: ↓ / Enter / Space open it, ↑ / ↓ move, Enter / Space pick, Escape closes.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import './MasterGstPicker.css';

/** One GST rate: its id, its percentage (null when the master row has no number) and its label. */
export type MasterGstRate = { id: string; pct: number | null; label: string };

const CHECK = <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>;

/** Display text of a rate: "GST 18%", the chip, the CGST + SGST line and the IGST tag. */
const rowOf = ({ id, pct, label }: MasterGstRate) => {
  const ok = pct != null && Number.isFinite(pct);
  const p = ok ? `${pct}%` : label;
  const half = ok ? `${Math.round((pct / 2) * 1000) / 1000}%` : '';
  return {
    value: id,
    name: `GST ${p}`,
    chip: p,
    sub: !ok ? '' : pct ? `CGST ${half} + SGST ${half}` : 'Nil rated',
    tag: !ok ? '' : pct ? `IGST ${p}` : 'No GST charged',
  };
};

export function MasterGstPicker({ value, onChange, rates, loading = false }: {
  value: string;
  onChange: (id: string) => void;
  rates: MasterGstRate[];
  /** Rates still loading: the field is disabled and says so. */
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(-1);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const trigRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const rows = useMemo(() => rates.map(rowOf), [rates]);
  const selIdx = rows.findIndex(r => r.value === value);
  const sel = selIdx >= 0 ? rows[selIdx] : null;

  // Under the field, or above it when there is more room there.
  const place = useCallback(() => {
    const r = trigRef.current?.getBoundingClientRect();
    if (!r) return;
    const want = Math.min(278, rows.length * 58 + 28);
    const below = window.innerHeight - r.bottom - 12;
    setPos(below >= want || below >= r.top - 12
      ? { left: r.left, width: r.width, top: r.bottom + 6 }
      : { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 6 });
  }, [rows.length]);

  useEffect(() => {
    if (!open) return;
    place();
    setHl(selIdx);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!trigRef.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place, selIdx]);

  useEffect(() => {
    if (open && hl >= 0) panelRef.current?.querySelectorAll('.mk-gstp-opt')[hl]?.scrollIntoView({ block: 'nearest' });
  }, [open, hl]);

  const pick = (v: string) => { onChange(v); setOpen(false); trigRef.current?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHl(h => Math.min(rows.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHl(h => Math.max(0, h - 1)); }
    else if ((e.key === 'Enter' || e.key === ' ') && hl >= 0) { e.preventDefault(); pick(rows[hl].value); }
  };

  return (
    <>
      <button ref={trigRef} type="button" className={`mk-gstp-trig${open ? ' is-open' : ''}`} aria-haspopup="listbox" aria-expanded={open}
        disabled={loading} onClick={() => setOpen(v => !v)} onKeyDown={onKey}>
        {sel
          ? <><span className="mk-gstp-chip">{sel.chip}</span><span className="mk-gstp-val">{sel.name}</span></>
          : <span className="mk-gstp-ph">{loading ? 'Loading GST rates…' : 'Select GST %'}</span>}
        <i className="mk-gstp-chev" aria-hidden="true" />
      </button>
      {open && pos && createPortal(
        <div ref={panelRef} className="mk-gstp-panel" role="listbox" onKeyDown={onKey}
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}>
          <div className="mk-gstp-list">
            {rows.length === 0 && <div className="mk-gstp-empty">No GST rates yet — add one with the + button.</div>}
            {rows.map((r, i) => (
              <button key={r.value} type="button" role="option" aria-selected={r.value === value}
                className={`mk-gstp-opt${r.value === value ? ' is-on' : ''}${i === hl ? ' is-hl' : ''}`}
                onMouseEnter={() => setHl(i)} onClick={() => pick(r.value)}>
                <span className="mk-gstp-av" aria-hidden="true">%</span>
                <span className="mk-gstp-txt"><b>{r.name}</b>{r.sub && <span>{r.sub}</span>}</span>
                <span className="mk-gstp-r"><span className="mk-gstp-chip">{r.chip}</span>{r.tag && <span className="mk-gstp-tag">{r.tag}</span>}</span>
                <span className="mk-gstp-ck" aria-hidden="true">{CHECK}</span>
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
