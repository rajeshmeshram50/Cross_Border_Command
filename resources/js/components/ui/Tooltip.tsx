import { cloneElement, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type Position = 'top' | 'bottom' | 'left' | 'right';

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

  const margin = 6;
  left = Math.max(margin, Math.min(left, window.innerWidth - tip.width - margin));
  top = Math.max(margin, Math.min(top, window.innerHeight - tip.height - margin));
  return { top, left };
}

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

    return null;
  }
}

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

  const pageDark = typeof document !== 'undefined'
    && (document.documentElement.getAttribute('data-bs-theme') === 'dark'
      || document.documentElement.getAttribute('data-theme') === 'dark');
  const isDark = !themed ? true : pageDark;

  const TEXT = 'var(--vz-heading-color, var(--vz-body-color))';
  const palette = isDark
    ? {
        background: '#0c171d',
        color: pageDark ? TEXT : '#fff',
        border: '1px solid rgba(255,255,255,0.06)',
        boxShadow: '0 12px 26px -6px rgba(15,23,42,0.45), 0 4px 10px rgba(15,23,42,0.22), 0 0 0 1px rgba(0,0,0,0.10)',
        arrow: '#0c171d',
        sheen: 'none',
      }
    : {
        background: 'linear-gradient(180deg, #ffffff 0%, #f3f4f6 100%)',
        color: '#64748b',
        border: '1px solid #e5e7eb',
        boxShadow: '0 12px 26px -6px rgba(15,23,42,0.18), 0 4px 10px rgba(15,23,42,0.10), 0 0 0 1px rgba(15,23,42,0.04)',
        arrow: '#f3f4f6',
        sheen: 'linear-gradient(180deg, rgba(255,255,255,0.65), rgba(255,255,255,0))',
      };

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

      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}

      data-tooltip-pos={position}
      style={{
        position: 'fixed',
        top: coords?.top ?? -9999,
        left: coords?.left ?? -9999,
        background: palette.background,
        color: palette.color,
        fontFamily: "var(--mk-font, 'DM Sans', sans-serif)",
        fontSize: 11.5,
        fontWeight: 400,
        letterSpacing: 'normal',
        lineHeight: 1.45,
        padding: '7px 14px',
        borderRadius: 9,
        border: palette.border,
        boxShadow: palette.boxShadow,

        backgroundClip: 'padding-box',

        whiteSpace: 'normal',
        wordBreak: 'break-word',
        overflowWrap: 'anywhere',

        width: 'max-content',
        maxWidth: maxWidth ?? `min(360px, calc(100vw - 16px))`,

        maxHeight: 'min(40vh, 320px)',
        overflowY: scrollable ? 'auto' : 'hidden',
        scrollbarWidth: 'thin',
        scrollbarColor: isDark ? 'rgba(255,255,255,0.18) transparent' : '#cbd5e1 transparent',
        zIndex,

        pointerEvents: scrollable ? 'auto' : 'none',
        animation: 'cbcTooltipSpring 0.12s cubic-bezier(0.34, 1.56, 0.64, 1)',
        transformOrigin:
          position === 'top'    ? 'center bottom' :
          position === 'bottom' ? 'center top' :
          position === 'left'   ? 'right center' :
                                  'left center',
      }}
    >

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

  delay?: number;

  disabled?: boolean;

  offset?: number;

  maxWidth?: number;

  themed?: boolean;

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

  const [scrollable, setScrollable] = useState(false);

  const place = () => {
    const el = triggerRef.current;
    const trig = el?.getBoundingClientRect();
    const tipEl = tipRef.current;
    if (!el || !trig || !tipEl) return;

    const tip = new DOMRect(0, 0, tipEl.offsetWidth, tipEl.offsetHeight);
    setCoords(placeTip(visibleTextRect(el) ?? trig, tip, position, offset));
  };

  useLayoutEffect(() => {
    if (!open) { setScrollable(false); return; }
    place();

    const el = tipRef.current;
    if (el) setScrollable(el.scrollHeight - el.clientHeight > 12);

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

  useEffect(() => () => {
    if (showTimer.current) window.clearTimeout(showTimer.current);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
  }, []);

  /* A short wait before hiding, cancelled when the pointer comes back. A button that lifts on hover, or a pointer on
     its edge, fires leave -> enter in a tight loop; hiding at once made the tooltip blink, the wait absorbs it. */
  const scheduleHide = (ms = 90) => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => { hideTimer.current = null; setOpen(false); }, ms) as unknown as number;
  };
  const hideNow = () => {
    if (showTimer.current) window.clearTimeout(showTimer.current);
    if (hideTimer.current) { window.clearTimeout(hideTimer.current); hideTimer.current = null; }
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const elsewhere = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (triggerRef.current?.contains(t)) return;
      if (tipRef.current?.contains(t)) return;
      if (!hideTimer.current) scheduleHide();
    };
    document.addEventListener('mouseover', elsewhere, true);
    return () => document.removeEventListener('mouseover', elsewhere, true);
  }, [open]);

  if (disabled || label === null || label === undefined || label === '') {
    return children;
  }

  const onEnter = () => {
    if (hideTimer.current) { window.clearTimeout(hideTimer.current); hideTimer.current = null; }
    if (open) return;
    if (showTimer.current) window.clearTimeout(showTimer.current);
    showTimer.current = window.setTimeout(() => setOpen(true), delay) as unknown as number;
  };
  const onLeave = () => {
    if (showTimer.current) window.clearTimeout(showTimer.current);

    scheduleHide(scrollable ? 160 : 90);
  };
  const keepOpen = () => {
    if (hideTimer.current) { window.clearTimeout(hideTimer.current); hideTimer.current = null; }
  };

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

    onFocus: (e: any) => {
      childProps.onFocus?.(e);
      const el = e?.currentTarget as HTMLElement | null;
      try {
        if (el && typeof el.matches === 'function' && !el.matches(':focus-visible')) return;
      } catch {  }
      onEnter();
    },
    onBlur: (e: any) => {
      childProps.onBlur?.(e);
      onLeave();
    },

    onClick: (e: any) => {
      childProps.onClick?.(e);
      hideNow();
    },
    'aria-label': childProps['aria-label'] ?? (typeof label === 'string' ? label : undefined),
  } as any);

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
