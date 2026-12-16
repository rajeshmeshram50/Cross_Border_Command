import { useEffect, useRef, type RefObject } from 'react';

/**
 * Put as the FIRST child of a scroll container. While it scrolls, a transparent layer covers its
 * visible area until 150ms after the last scroll. Rows sliding under a still cursor otherwise fire
 * hover after hover (row tint, button lift and glow, tooltips), which is what dropped frames while
 * scrolling. Only this one small element is shown and hidden: no class change (that re-checks the
 * app's many body:has() rules) and no inherited property on the content (that restyles every
 * element). The layer sits inside the scroller, so the wheel over it keeps scrolling it.
 */
export default function ScrollShield({ scrollerRef }: { scrollerRef: RefObject<HTMLElement | null> }) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const scroller = scrollerRef.current;
    const layer = layerRef.current;
    if (!scroller || !layer) return;
    let timer: number | undefined;
    let shown = false;
    const show = (on: boolean) => {
      shown = on;
      if (on) layer.style.height = `${scroller.clientHeight}px`;
      layer.style.display = on ? 'block' : 'none';
    };
    const onScroll = () => {
      if (!shown) show(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => show(false), 150);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      window.clearTimeout(timer);
      if (shown) show(false);
    };
  }, [scrollerRef]);

  // A zero-height sticky anchor, so it never adds to the scroller's height; its layer covers the visible area.
  return (
    <div aria-hidden style={{ position: 'sticky', top: 0, height: 0, zIndex: 1050 }}>
      <div ref={layerRef} style={{ display: 'none', position: 'absolute', top: 0, left: 0, right: 0 }} />
    </div>
  );
}
