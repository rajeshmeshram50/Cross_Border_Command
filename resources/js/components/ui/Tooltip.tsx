import { cloneElement, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Reusable Tooltip component — portal-based so it never gets clipped by
 * parent overflow / z-index, dark pill matching the project's design
 * language.
 *
 * Usage:
 *
 *   import Tooltip from '@/components/ui/Tooltip';
 *
 *   <Tooltip label="Delete">
 *     <button onClick={…}><i className="ri-delete-bin-line" /></button>
 *   </Tooltip>
 *
 *   // Custom position (default: 'top'):
 *   <Tooltip label="Open" position="bottom">…</Tooltip>
 *
 *   // Disable when needed:
 *   <Tooltip label="Save" disabled={!hasChanges}>…</Tooltip>
 *
 * Why this over the CSS-only [data-tooltip] approach we still ship in
 * app.css: a portal renders the tooltip at document.body, so it always
 * floats above modals, sticky headers, table overflow regions etc.
 * The CSS-only path is still fine for simple cases inside non-overflow
 * containers — both can coexist.
 */
export type Position = 'top' | 'bottom' | 'left' | 'right';

/**
 * Where the pill sits, given the trigger's rect and the pill's own measured
 * size. Exported because the app-wide native-title bridge
 * (components/NativeTitleTooltips.tsx) positions the same pill against
 * elements it does not own, and two copies of this would drift apart.
 */
export function placeTip(trig: DOMRect, tip: DOMRect, position: Position, offset: number) {
  let top = 0;
  let left = 0;
  if (position === 'top') {
    top = trig.top - tip.height - offset;
    left = trig.left + trig.width / 2 - tip.width / 2;
  } else if (position === 'bottom') {
    top = trig.bottom + offset;
    left = trig.left + trig.width / 2 - tip.width / 2;
  } else if (position === 'left') {
    top = trig.top + trig.height / 2 - tip.height / 2;
    left = trig.left - tip.width - offset;
  } else {
    top = trig.top + trig.height / 2 - tip.height / 2;
    left = trig.right + offset;
  }
  // Clamp to viewport so the tooltip never falls off the edge.
  const margin = 6;
  left = Math.max(margin, Math.min(left, window.innerWidth - tip.width - margin));
  top = Math.max(margin, Math.min(top, window.innerHeight - tip.height - margin));
  return { top, left };
}

/**
 * Where the trigger's TEXT actually is, when the trigger is a plain text
 * element — otherwise null, and the caller falls back to the element's box.
 *
 * A truncating table cell is written as a block-level div with a maxWidth, so
 * its box fills the column whatever the text says. Centring the pill on that
 * box put it over the middle of the column while a short value sat at the far
 * left: hovering "test" in a 190px Agreement Title cell drew the tooltip some
 * 80px to its right, apparently pointing at nothing.
 *
 * A Range over the element's contents measures the glyphs rather than the box.
 * It is then intersected with the box, because a Range reports the FULL text
 * width even where overflow:hidden is showing only part of it — without the
 * clamp a long, ellipsised value would push the pill off past the cell.
 *
 * Only for an element whose entire content is one text node: anything with
 * child elements (an icon button, a chip with a dot) keeps its box, which is
 * what should be pointed at there.
 */
export function visibleTextRect(el: HTMLElement): DOMRect | null {
  try {
    if (el.childNodes.length !== 1 || el.firstChild?.nodeType !== 3) return null;
    const text = (el.textContent ?? '').trim();
    if (!text) return null;

    const range = document.createRange();
    range.selectNodeContents(el);
    const t = range.getBoundingClientRect();
    range.detach?.();
    if (!t.width || !t.height) return null;

    const box = el.getBoundingClientRect();
    const left = Math.max(box.left, t.left);
    const right = Math.min(box.right, t.right);
    if (right - left < 1) return null;

    return new DOMRect(left, t.top, right - left, t.height);
  } catch {
    /* Range unsupported, or a detached node — the box is a fine fallback. */
    return null;
  }
}

/**
 * The pill itself — everything this component looks like, and nothing about
 * what triggers it. `Tooltip` below renders it for a React child; the
 * native-title bridge renders the same one for any element on the page, so
 * every tooltip in the app is literally this markup.
 */
export function TooltipPill({
  label, position, coords, scrollable, maxWidth, zIndex, themed, innerRef, onMouseEnter, onMouseLeave,
}: {
  label: React.ReactNode;
  position: Position;
  coords: { top: number; left: number } | null;
  scrollable: boolean;
  maxWidth?: number;
  zIndex: number;
  themed: boolean;
  innerRef: React.MutableRefObject<HTMLDivElement | null>;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}) {
  // Theme-aware palette. Default (themed=false) stays the always-dark pill.
  // When themed, follow the live app theme — read from the <html> attribute
  // the ThemeContext maintains (data-bs-theme / data-theme), so the tooltip
  // matches whatever is active even though it's portalled to <body>.
  const isDark = !themed
    ? true
    : (typeof document !== 'undefined'
        && (document.documentElement.getAttribute('data-bs-theme') === 'dark'
          || document.documentElement.getAttribute('data-theme') === 'dark'));
  const palette = isDark
    ? {
        background: 'linear-gradient(180deg, #2a3444 0%, #1f2937 100%)',
        color: '#fff',
        border: '1px solid rgba(255,255,255,0.06)',
        boxShadow: '0 12px 26px -6px rgba(15,23,42,0.45), 0 4px 10px rgba(15,23,42,0.22), 0 0 0 1px rgba(0,0,0,0.10)',
        arrow: '#1f2937',
        sheen: 'linear-gradient(180deg, rgba(255,255,255,0.10), rgba(255,255,255,0))',
      }
    : {
        background: 'linear-gradient(180deg, #ffffff 0%, #f3f4f6 100%)',
        color: '#1f2937',
        border: '1px solid #e5e7eb',
        boxShadow: '0 12px 26px -6px rgba(15,23,42,0.18), 0 4px 10px rgba(15,23,42,0.10), 0 0 0 1px rgba(15,23,42,0.04)',
        arrow: '#f3f4f6',
        sheen: 'linear-gradient(180deg, rgba(255,255,255,0.65), rgba(255,255,255,0))',
      };

  // Arrow positioning per side — sits flush against the tooltip body.
  const arrowStyle: React.CSSProperties = (() => {
    const C = palette.arrow;
    if (position === 'top') {
      return { top: '100%', left: '50%', marginLeft: -5, borderWidth: '5px 5px 0 5px', borderColor: `${C} transparent transparent transparent` };
    }
    if (position === 'bottom') {
      return { bottom: '100%', left: '50%', marginLeft: -5, borderWidth: '0 5px 5px 5px', borderColor: `transparent transparent ${C} transparent` };
    }
    if (position === 'left') {
      return { left: '100%', top: '50%', marginTop: -5, borderWidth: '5px 0 5px 5px', borderColor: `transparent transparent transparent ${C}` };
    }
    return { right: '100%', top: '50%', marginTop: -5, borderWidth: '5px 5px 5px 0', borderColor: `transparent ${C} transparent transparent` };
  })();

  return createPortal(
    <div
      ref={innerRef}
      role="tooltip"
      /* Measured once it is on screen: taller than the cap means it has to
         scroll, which in turn means it has to accept the pointer. */
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      // Haptic-style entrance: combine soft scale-in (0.86 → 1) with
      // a directional slide so the tooltip *pops* toward its target
      // edge — feels like a gentle tap response rather than a flat
      // fade. Spring easing (cubic-bezier 0.34, 1.56, 0.64, 1)
      // adds the slight overshoot that reads as a physical bounce.
      // The transform-origin is set per-side so the scale grows out
      // of the edge nearest the trigger element.
      data-tooltip-pos={position}
      style={{
        position: 'fixed',
        top: coords?.top ?? -9999,
        left: coords?.left ?? -9999,
        background: palette.background,
        color: palette.color,
        fontFamily: "var(--mk-font, 'DM Sans', sans-serif)",
        fontSize: 11.5,
        fontWeight: 500,
        letterSpacing: 'normal',
        lineHeight: 1.45,
        padding: '7px 14px',
        borderRadius: 9,
        border: palette.border,
        boxShadow: palette.boxShadow,
        // Inner highlight — a subtle white sheen at the top so the
        // pill reads as a glossy surface, not a flat rectangle.
        backgroundClip: 'padding-box',
        /* Wrap long content by default — without this, a 200-char
         * tooltip label (e.g. a customer's pasted-junk Contact
         * Person field) blows past the right edge of the screen
         * and the viewport clamp can't help because the tooltip
         * itself is wider than the viewport. A generous default
         * cap (360px) keeps short labels on one line while long
         * ones wrap cleanly. wordBreak + overflowWrap handle the
         * pathological "Gggggggggg…" no-space case. The caller
         * can still pass an explicit `maxWidth` to override. */
        whiteSpace: 'normal',
        wordBreak: 'break-word',
        overflowWrap: 'anywhere',
        /* Size to content, not to the space left of the viewport edge. A fixed
           box with width:auto shrink-to-fits against `left`→edge, so a tooltip
           on a far-right trigger (e.g. the Profile icon) got squeezed and broke
           mid-word ("Profil"/"e"). max-content sizes it to the text; maxWidth
           still caps long labels, and the caller's viewport clamp keeps it on
           screen. */
        width: 'max-content',
        maxWidth: maxWidth ?? `min(360px, calc(100vw - 16px))`,
        /* And a height cap, for the same reason as the width one. Without
           it a 2,000-character product description rendered as a column
           taller than the screen, covering the table it came from. Past
           the cap it scrolls. */
        maxHeight: 'min(40vh, 320px)',
        overflowY: scrollable ? 'auto' : 'hidden',
        zIndex,
        /* Only a scrolling tip takes the pointer; every other tooltip stays
           click-through, so it can never swallow a click on what is under
           it. */
        pointerEvents: scrollable ? 'auto' : 'none',
        animation: 'cbcTooltipSpring 0.12s cubic-bezier(0.34, 1.56, 0.64, 1)',
        transformOrigin:
          position === 'top'    ? 'center bottom' :
          position === 'bottom' ? 'center top' :
          position === 'left'   ? 'right center' :
                                  'left center',
      }}
    >
      {/* Glossy inner highlight — tiny gradient strip on the top
          edge gives the pill a subtle "lit from above" look. */}
      <span
        aria-hidden
        style={{
          position: 'absolute', top: 0, left: 0, right: 0, height: '50%',
          borderRadius: '9px 9px 0 0',
          background: palette.sheen,
          pointerEvents: 'none',
        }}
      />
      <span style={{ position: 'relative', zIndex: 1 }}>{label}</span>
      <span
        aria-hidden
        style={{
          position: 'absolute',
          width: 0,
          height: 0,
          borderStyle: 'solid',
          filter: 'drop-shadow(0 1px 1px rgba(15,23,42,0.20))',
          ...arrowStyle,
        }}
      />
      {/* Inline keyframes — keeps the component fully self-contained
          so a fresh project drop-in doesn't need extra CSS. The
          from-state offsets are per-side so the pop direction
          feels physically anchored to the trigger. */}
      <style>{`
        @keyframes cbcTooltipSpring {
          0%   { opacity: 0; transform: scale(0.86) translateY(var(--cbc-tt-from-y, 0)) translateX(var(--cbc-tt-from-x, 0)); }
          60%  { opacity: 1; transform: scale(1.04) translateY(0) translateX(0); }
          100% { opacity: 1; transform: scale(1) translateY(0) translateX(0); }
        }
        [role="tooltip"][data-tooltip-pos="top"]    { --cbc-tt-from-y: 6px; }
        [role="tooltip"][data-tooltip-pos="bottom"] { --cbc-tt-from-y: -6px; }
        [role="tooltip"][data-tooltip-pos="left"]   { --cbc-tt-from-x: 6px; }
        [role="tooltip"][data-tooltip-pos="right"]  { --cbc-tt-from-x: -6px; }
      `}</style>
    </div>,
    document.body,
  );
}

interface TooltipProps {
  label: React.ReactNode;
  children: React.ReactElement;
  position?: Position;
  /** Render delay in ms before the tooltip appears. Default 40 — long enough
   *  that sweeping the cursor across a row of icons does not flash every one,
   *  short enough that a deliberate hover feels immediate. */
  delay?: number;
  /** Skip rendering the tooltip entirely (e.g. when the label is empty). */
  disabled?: boolean;
  /** Optional offset from the trigger in px (gap + arrow). Default 8. */
  offset?: number;
  /** Optional max width in px. Default no cap. */
  maxWidth?: number;
  /**
   * Follow the active app theme (DEFAULT): a white/light pill with dark text
   * in light mode, a dark pill with light text in dark mode. The dark-mode
   * appearance is identical to the old always-dark pill, so only light mode
   * changes (dark pill → white pill). Pass `themed={false}` for the legacy
   * always-dark pill on a specific tooltip.
   */
  themed?: boolean;
  /** Stacking layer. Default 260000 — above every overlay in this
   *  project. The CLM modules raised their stack sharply: the CLM
   *  modal backdrop is 200000 and their portalled dropdowns sit at
   *  250000 (see clmShared.ts). A tooltip must float above all of
   *  them, hence the high default. Bump higher if you ever introduce
   *  a deeper layer. */
  zIndex?: number;
}

export default function Tooltip({
  label,
  children,
  position = 'top',
  delay = 40,
  disabled = false,
  offset = 8,
  maxWidth,
  themed = true,
  zIndex = 260000,
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);
  /* True once the content is taller than the cap below — a long product
     description rather than a short label. Only then does the tip take the
     pointer, so an ordinary tooltip still never sits in front of a click. */
  const [scrollable, setScrollable] = useState(false);

  // Compute the tooltip's screen position from the trigger's rect + the
  // tooltip's own measured size (so it's centred precisely along the
  // chosen edge). Re-runs on open and on scroll/resize while open.
  const place = () => {
    const el = triggerRef.current;
    const trig = el?.getBoundingClientRect();
    const tipEl = tipRef.current;
    if (!el || !trig || !tipEl) return;
    /* The tip's LAYOUT size, not getBoundingClientRect(): the entrance
       animation starts at scale(.86), and a bounding rect includes the
       transform, so the width read here was 14% short. The viewport clamp then
       stopped that much too late and a long label beside the right edge (the
       Action column's "In use by ... can't delete") ran off the screen with its
       text cut (QA #59). offsetWidth/Height ignore transforms. */
    const tip = new DOMRect(0, 0, tipEl.offsetWidth, tipEl.offsetHeight);
    setCoords(placeTip(visibleTextRect(el) ?? trig, tip, position, offset));
  };

  /* useLayoutEffect, not useEffect: the tooltip renders at -9999 until
     place() has measured it, so with a passive effect the browser painted
     it off-screen first and the entrance animation began out of view. The
     tooltip then jumped into position partway through its own animation,
     which is what read as "slow to appear". Laying out before paint means
     the first frame the user sees is already in the right place. */
  useLayoutEffect(() => {
    if (!open) { setScrollable(false); return; }
    place();
    /* Whether the content outgrew the cap. Read after `place`, so the tip has
       its final width and the text has wrapped.

       The margin is 12px, not 1: the arrow and the inner sheen are absolutely
       positioned a few pixels outside the box, so every tooltip — including a
       two-word one — overflows by about five. At 1px every tooltip counted as
       scrollable and took the pointer, which is the one thing a tooltip must
       not do. Real overflow here is hundreds of pixels. */
    const el = tipRef.current;
    if (el) setScrollable(el.scrollHeight - el.clientHeight > 12);
    /* The page moving under a fixed tooltip would leave it pointing at
       nothing, so a scroll closes it — but NOT a scroll inside the tooltip
       itself. Registered in the capture phase, so without this check reading a
       long description closed the very thing being read on the first wheel
       click. */
    const onScrollOrResize = (e?: Event) => {
      if (e?.type === 'scroll' && tipRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Cancel any pending show timer when the component unmounts so we
  // don't try to setState on an unmounted component.
  useEffect(() => () => {
    if (showTimer.current) window.clearTimeout(showTimer.current);
  }, []);

  /* A tooltip whose trigger gets covered can never be closed by the trigger:
     no `mouseleave` is coming once something is drawn on top of it. Clicking
     closes it, but opening a modal also locks the page scroll, and losing the
     scrollbar shifts the layout under a stationary cursor — the browser then
     fires a fresh `mouseover` on the trigger and the tooltip reopens behind
     the dialog, where it sits until the page is reloaded.

     So while one is open, any pointer movement that is not over the trigger
     or the tip itself closes it. That is true of every ghost tooltip and of
     nothing a reader is still using.

     Declared above the disabled early-return below: a hook after it ran only
     when the tooltip was enabled, so a tooltip that switches on once its text
     is clipped (TruncCell, FitTip) changed its hook count and crashed. */
  useEffect(() => {
    if (!open) return;
    const elsewhere = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (triggerRef.current?.contains(t)) return;
      if (tipRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mouseover', elsewhere, true);
    return () => document.removeEventListener('mouseover', elsewhere, true);
  }, [open]);

  if (disabled || label === null || label === undefined || label === '') {
    return children;
  }

  const onEnter = () => {
    if (showTimer.current) window.clearTimeout(showTimer.current);
    showTimer.current = window.setTimeout(() => setOpen(true), delay) as unknown as number;
  };
  const onLeave = () => {
    if (showTimer.current) window.clearTimeout(showTimer.current);
    /* A tooltip long enough to scroll has to survive the pointer leaving the
       trigger, or it would close the moment you reached for its scrollbar.
       One frame's grace: if the pointer lands on the tip it cancels this. */
    if (scrollable) {
      hideTimer.current = window.setTimeout(() => setOpen(false), 160) as unknown as number;
      return;
    }
    setOpen(false);
  };
  const keepOpen = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
  };

  // Compose hover/focus handlers + ref onto the child via React's
  // cloneElement (the spread-into-object approach below this used to
  // be silently broken — the resulting plain object isn't a real React
  // element, so React rendered it without the handlers and the
  // tooltip never showed up). cloneElement does the right thing.
  // React 19 passes `ref` as a regular prop; `element.ref` only still resolves
  // through a dev-only compatibility getter (which also warns). Reading
  // props.ref FIRST keeps the caller's own ref alive in production builds —
  // without it, a child that measures itself (TruncCell / ChipCell checking
  // scrollWidth to decide whether to tooltip at all) got a null ref once
  // bundled, so truncated values silently lost their hover reveal.
  const childProps = (children as any).props ?? {};
  const originalChildRef = childProps.ref ?? (children as any).ref;
  const childWithProps = cloneElement(children, {
    ref: (node: HTMLElement) => {
      triggerRef.current = node;
      if (typeof originalChildRef === 'function') originalChildRef(node);
      else if (originalChildRef && typeof originalChildRef === 'object') {
        (originalChildRef as any).current = node;
      }
    },
    onMouseEnter: (e: any) => {
      childProps.onMouseEnter?.(e);
      onEnter();
    },
    onMouseLeave: (e: any) => {
      childProps.onMouseLeave?.(e);
      onLeave();
    },
    /* Keyboard focus opens the tooltip; MOUSE focus must not.
     *
     * onClick below closes the tooltip, but a click also FOCUSES the button.
     * When that click opens something modal — a native file picker, a confirm
     * dialog — focus returns to the trigger on dismiss, onFocus fires, and the
     * tooltip reopens with the pointer nowhere near it. Nothing can close it
     * after that: no mouseleave is coming. Upload a few documents in a row and
     * the labels pile up on screen looking like stray buttons.
     *
     * :focus-visible is the browser's own answer to "was this focus worth
     * showing an affordance for" — true for keyboard, false for a click. So
     * keyboard users keep the tooltip and mouse users stop collecting ghosts. */
    onFocus: (e: any) => {
      childProps.onFocus?.(e);
      const el = e?.currentTarget as HTMLElement | null;
      try {
        if (el && typeof el.matches === 'function' && !el.matches(':focus-visible')) return;
      } catch { /* engine without :focus-visible support — fall through */ }
      onEnter();
    },
    onBlur: (e: any) => {
      childProps.onBlur?.(e);
      onLeave();
    },
    /* Hide the tooltip immediately on click — without this, clicking
       a tooltipped button that opens a modal leaves the tooltip
       floating on screen because the modal covers the trigger so
       `mouseleave` never fires (the cursor doesn't physically leave;
       the element just disappears under the overlay). */
    onClick: (e: any) => {
      childProps.onClick?.(e);
      onLeave();
    },
    'aria-label': childProps['aria-label'] ?? (typeof label === 'string' ? label : undefined),
  } as any);

  // A native disabled control (a <button disabled> / aria-disabled trigger)
  // emits NO pointer events, so the hover handlers cloned onto it above never
  // fire and its tooltip never appears — e.g. an "in use — can't edit" Edit
  // button reads as having no explanation, while its enabled Delete sibling
  // tooltips fine. Wrap such a trigger in a span that carries the handlers and
  // let pointer events fall THROUGH the disabled child (pointerEvents:none)
  // onto that span, so hovering a disabled control still surfaces the reason.
  const isChildDisabled = !!(childProps.disabled || childProps['aria-disabled']);
  const disabledTrigger = isChildDisabled ? (
    <span
      ref={(node: HTMLElement | null) => { triggerRef.current = node; }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onFocus={onEnter}
      onBlur={onLeave}
      style={{ display: 'inline-flex', cursor: 'not-allowed' }}
    >
      {cloneElement(children, {
        style: { ...(childProps.style ?? {}), pointerEvents: 'none' },
        'aria-label': childProps['aria-label'] ?? (typeof label === 'string' ? label : undefined),
      } as any)}
    </span>
  ) : null;
  const trigger = disabledTrigger ?? childWithProps;

  return (
    <>
      {trigger}
      {open && (
        <TooltipPill
          label={label}
          position={position}
          coords={coords}
          scrollable={scrollable}
          maxWidth={maxWidth}
          zIndex={zIndex}
          themed={themed}
          innerRef={tipRef}
          onMouseEnter={keepOpen}
          onMouseLeave={() => setOpen(false)}
        />
      )}
    </>
  );
}
