import { useEffect, useState, type RefObject } from 'react';

/** True while the referenced element's text is visually cut by its own box.
 *  Measured from the DOM (scrollWidth vs clientWidth) rather than guessed from
 *  a character count, so it stays right at any column width or zoom level.
 *  A ResizeObserver keeps it honest when the *column* resizes without the
 *  window doing so (tab switch, data load, sidebar collapse).
 *  Lives on its own so a screen can use it without loading the whole DataTable. */
export function useIsClipped(ref: RefObject<HTMLElement | null>, value: unknown) {
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const el = ref.current;
    const measure = () => { const n = ref.current; if (n) setClipped(n.scrollWidth > n.clientWidth + 1); };
    measure();
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (el && ro) {
      ro.observe(el);
      /* The column can resize without the cell's own box being reported
         first, so watch the container too. */
      if (el.parentElement) ro.observe(el.parentElement);
    }
    /* And re-measure once the web fonts land. This is the case the observers
       cannot see: the element's BOX never changes, only its content, so text
       that grows from fitting to a few pixels too wide fires nothing. It is
       how a clipped email kept its tooltip hidden while a very long segment
       name - over by a mile under any font - got one. Fonts resolve once per
       document, so this is one extra measurement per cell. */
    let live = true;
    void document.fonts?.ready.then(() => { if (live) measure(); });
    return () => {
      live = false;
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return clipped;
}
