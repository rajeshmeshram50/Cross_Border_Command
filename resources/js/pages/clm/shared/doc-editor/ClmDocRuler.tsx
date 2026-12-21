import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { MARGIN_MIN, SHEET_W, type CtcMargins } from '../../operations/CtcRichEditor';
import { MARGIN_WIDE } from './ClmDocChrome';

export type ClmDocRulerProps = { margins: CtcMargins; onChange: (m: CtcMargins) => void };

const PX_PER_CM = SHEET_W / 21;
const zoomOf = (el: Element) => (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1;

type Geo = { left: number; scale: number; padL: number; padR: number };

export default function ClmDocRuler({ margins, onChange, canvasRef, watch, pageW = SHEET_W }: ClmDocRulerProps & {
  canvasRef: RefObject<HTMLDivElement | null>;
  watch: unknown;
  pageW?: number;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Geo | null>(null);
  const [drag, setDrag] = useState<{ side: 'left' | 'right'; gutter: number; scale: number } | null>(null);
  const marginsRef = useRef(margins);
  marginsRef.current = margins;

  const measure = useCallback(() => {
    const bar = barRef.current;
    const page = canvasRef.current?.querySelector<HTMLElement>('.ctcte-pageview .ProseMirror');
    if (!bar || !page) { setGeo(null); return; }
    const z = zoomOf(bar);
    const pr = page.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    const scale = pr.width / z / pageW;
    const cs = getComputedStyle(page);
    const next: Geo = {
      left: Math.round(((pr.left - br.left) / z) * 10) / 10,
      scale: Math.round(scale * 1000) / 1000,
      padL: parseFloat(cs.paddingLeft) || 0,
      padR: parseFloat(cs.paddingRight) || 0,
    };
    setGeo(g => (g && g.left === next.left && g.scale === next.scale && g.padL === next.padL && g.padR === next.padR ? g : next));
  }, [canvasRef, pageW]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let raf = 0;
    let watched: Element | null = null;
    const ro = new ResizeObserver(() => queue());
    const attach = () => {
      const page = canvas.querySelector('.ctcte-pageview .ProseMirror');
      if (!page) return false;
      if (page === watched) return true;
      watched = page;
      for (let el: Element | null = page; el && el !== canvas; el = el.parentElement) ro.observe(el);
      return true;
    };
    const tick = (n: number) => {
      if (!attach() && n < 60) { raf = requestAnimationFrame(() => tick(n + 1)); return; }
      measure();
    };
    const queue = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => tick(0)); };
    ro.observe(canvas);
    queue();
    canvas.addEventListener('scroll', queue, { capture: true, passive: true });
    window.addEventListener('resize', queue);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('scroll', queue, { capture: true });
      window.removeEventListener('resize', queue);
    };
  }, [canvasRef, measure, watch]);

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const inner = innerRef.current;
      if (!inner) return;
      const x = (e.clientX - inner.getBoundingClientRect().left) / zoomOf(inner) / drag.scale;
      const v = Math.round(Math.max(MARGIN_MIN, Math.min(MARGIN_WIDE, drag.side === 'left' ? x - drag.gutter : pageW - x - drag.gutter)));
      const m = marginsRef.current;
      if (m[drag.side] !== v) onChange({ ...m, [drag.side]: v });
    };
    const up = () => setDrag(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [drag, onChange, pageW]);

  const start = (side: 'left' | 'right') => {
    if (!geo) return;
    setDrag({ side, scale: geo.scale, gutter: (side === 'left' ? geo.padL : geo.padR) - margins[side] });
  };

  const s = geo?.scale ?? 1;
  const ml = (geo?.padL ?? 0) * s;
  const mr = (geo?.padR ?? 0) * s;
  const zeroAt = Math.round((geo?.padL ?? 0) / PX_PER_CM);
  const nums: number[] = [];
  for (let g = 1; g < pageW / PX_PER_CM; g++) nums.push(g);

  return (
    <div className={`cde-ruler${drag ? ' is-drag' : ''}`} ref={barRef} aria-hidden={!geo}>
      {geo && (
        <div
          className="cde-ruler__in"
          ref={innerRef}
          style={{ width: pageW * s, marginLeft: geo.left, ['--cm' as string]: `${PX_PER_CM * s}px` } as CSSProperties}
        >
          <i className="cde-ruler__ml" style={{ width: ml }} />
          <i className="cde-ruler__mr" style={{ width: mr }} />
          <div className="cde-ruler__n">
            {nums.map(g => <span key={g} style={{ left: PX_PER_CM * g * s }}>{Math.abs(g - zeroAt) || ''}</span>)}
          </div>
          <button
            type="button"
            className="cde-ruler__m"
            style={{ left: ml }}
            title={`Left margin — ${margins.left}px`}
            onPointerDown={e => { e.preventDefault(); start('left'); }}
          />
          <button
            type="button"
            className="cde-ruler__m"
            style={{ left: pageW * s - mr }}
            title={`Right margin — ${margins.right}px`}
            onPointerDown={e => { e.preventDefault(); start('right'); }}
          />
        </div>
      )}
    </div>
  );
}
