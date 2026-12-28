import { useCallback, useLayoutEffect, useRef, type Ref } from 'react';

/* When the last popup frame left the page. */
let lastClosed = -Infinity;
const SWAP_MS = 50;

/**
 * Stops the blink when one popup frame replaces another (loading placeholder -> real popup, View -> Edit).
 * The new frame gets data-swap, and the CSS then skips its fade-in, so it takes over at full opacity.
 * Put the returned ref on the overlay; `ref` is the caller's own ref, if any.
 */
export function usePopupSwap(ref?: Ref<HTMLDivElement>) {
  const node = useRef<HTMLDivElement | null>(null);
  const opened = useRef(false);
  useLayoutEffect(() => {
    // `opened`: the same frame shown again after React hid it (a child was loading), not a new one.
    if (opened.current || performance.now() - lastClosed < SWAP_MS) node.current?.setAttribute('data-swap', '');
    opened.current = true;
    return () => { lastClosed = performance.now(); };
  }, []);
  return useCallback((el: HTMLDivElement | null) => {
    node.current = el;
    if (typeof ref === 'function') return ref(el);
    if (ref) ref.current = el;
  }, [ref]);
}
