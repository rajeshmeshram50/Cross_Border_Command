import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export function MasterMultiSelect({
  values,
  options,
  placeholder = 'Select…',
  addMorePlaceholder: _addMorePlaceholder,
  disabled,
  invalid,
  collapse,
  collapseNoun,
  overflowAfter,
  overflowTitle,
  loading,
  showDone,
  bulkActions,
  searchMin,
  closeOnScroll,
  menuClassName,
  plusOpensMenu,
  onChange,
}: {
  values: string[];
  options: { value: string; label: string; fullLabel?: string; count?: number; code?: string; tag?: { text: string; tone: 'red' | 'green' } }[];
  placeholder?: string;
  addMorePlaceholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  collapse?: boolean;
  collapseNoun?: string;
  overflowAfter?: number;
  overflowTitle?: string;
  loading?: boolean;
  showDone?: boolean;
  bulkActions?: boolean;
  searchMin?: number;
  closeOnScroll?: boolean;
  menuClassName?: string;
  /** Clicking the "+N" pill opens the option menu instead of the hidden-values popover. */
  plusOpensMenu?: boolean;
  onChange: (next: string[]) => void;
}) {
  void _addMorePlaceholder;
  const [open, setOpen]   = useState(false);
  const [pop, setPop] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const wrapRef   = useRef<HTMLDivElement | null>(null);
  const menuRef   = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const plusRef   = useRef<HTMLButtonElement | null>(null);

  const [menuRect, setMenuRect] = useState<
    { top?: number; bottom?: number; left: number; width: number; maxH: number } | null
  >(null);
  const reposition = () => {
    if (!wrapRef.current) return;
    const r = wrapRef.current.getBoundingClientRect();
    const GAP = 4, EDGE = 8, DESIRED = 260, MIN_H = 150;
    const below = window.innerHeight - r.bottom - GAP - EDGE;
    const above = r.top - GAP - EDGE;
    const flipUp = below < Math.min(DESIRED, MIN_H) && above > below;
    setMenuRect({
      top:    flipUp ? undefined : r.bottom + GAP,
      bottom: flipUp ? window.innerHeight - r.top + GAP : undefined,
      left:   Math.max(EDGE, Math.min(r.left, window.innerWidth - r.width - EDGE)),
      width:  r.width,
      maxH:   Math.max(MIN_H, Math.min(DESIRED, flipUp ? above : below)),
    });
  };
  useLayoutEffect(() => {
    if (!open) return;
    reposition();
  }, [open, values]);
  useEffect(() => {
    if (!open) return;
    const onScrollResize = (e: Event) => {
      if (closeOnScroll && e.type === 'scroll' && !menuRef.current?.contains(e.target as Node)) {
        setOpen(false);
        return;
      }
      reposition();
    };
    window.addEventListener('scroll', onScrollResize, true);
    window.addEventListener('resize', onScrollResize);
    return () => {
      window.removeEventListener('scroll', onScrollResize, true);
      window.removeEventListener('resize', onScrollResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t))  return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) setTimeout(() => searchRef.current?.focus(), 0);
    else      setQuery('');
  }, [open]);

  /* A selected option with a code reads "CODE · Label" in its chip. */
  const labelFor = (v: string) => {
    const o = options.find(x => x.value === v);
    return o ? (o.code ? `${o.code} · ${o.label}` : o.label) : v;
  };
  const remove = (v: string) => {
    if (disabled) return;
    onChange(values.filter(x => x !== v));
  };
  const toggle = (v: string) => {
    if (disabled) return;
    if (values.includes(v)) onChange(values.filter(x => x !== v));
    else                    onChange([...values, v]);
  };

  const filtered = query.trim()
    ? options.filter(o => `${o.code ?? ''} ${o.label}`.toLowerCase().includes(query.trim().toLowerCase()))
    : options;

  const cut = overflowAfter != null && values.length > overflowAfter ? overflowAfter
    : collapse && values.length > 1 ? 1
    : values.length;
  const shownValues = values.slice(0, cut);
  const hiddenValues = overflowAfter != null ? values.slice(cut) : [];

  const placePop = () => {
    const b = plusRef.current?.getBoundingClientRect();
    if (!b) return;
    const estH = Math.min(280, 34 + hiddenValues.length * 34);
    const below = window.innerHeight - b.bottom;
    const up = below < estH + 12 && b.top > below;
    setPop({ x: b.left, y: up ? b.top - 4 : b.bottom + 4, up });
  };

  useEffect(() => {
    if (!pop) return;
    const onMove = () => placePop();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pop !== null, hiddenValues.length]);

  return (
    <div ref={wrapRef} className={`mms-root ${invalid ? 'mms-invalid' : ''}`}>
      <style>{MMS_CSS}</style>

      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-expanded={open}
        onClick={() => { if (disabled) return; setPop(null); setOpen(o => !o); }}
        className={`mms-toggle ${open ? 'is-open' : ''} ${disabled ? 'is-disabled' : ''} ${invalid ? 'is-invalid' : ''} ${collapse ? 'mms-collapsed' : ''}`}
      >
        {values.length === 0 && <span className="mms-placeholder">{placeholder}</span>}
        {shownValues.map(v => (
          <span key={v} className="mms-chip" title={labelFor(v)}>
            <span className="mms-chip-label">{labelFor(v)}</span>
            {!disabled && (
              <button
                type="button"
                className="mms-chip-x"
                aria-label={`Remove ${labelFor(v)}`}
                onClick={(e) => { e.stopPropagation(); remove(v); }}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {hiddenValues.length > 0 && (
          <button
            type="button"
            className="mms-plus"
            ref={plusRef}
            aria-label={`Show ${hiddenValues.length} more`}
            onClick={(e) => {
              e.stopPropagation();
              if (disabled) return;
              if (plusOpensMenu) { setPop(null); setOpen(o => !o); return; }
              if (pop) { setPop(null); return; }
              setOpen(false);
              placePop();
            }}
          >
            +{hiddenValues.length}
          </button>
        )}
        {collapse && values.length > 1 && (
          <span
            role="button"
            className="mms-more"
            onClick={(e) => { e.stopPropagation(); if (!disabled) setOpen(o => !o); }}
          >
            {open ? 'Hide' : `View all ${values.length}${collapseNoun ? ` ${collapseNoun}` : ''}`}
          </span>
        )}
      </div>

      <svg
        className={`mms-chev ${open ? 'is-open' : ''}`}
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <polyline points="6 9 12 15 18 9" />
      </svg>

      {pop && createPortal(
        <>
          <div onClick={() => setPop(null)} style={{ position: 'fixed', inset: 0, zIndex: 259999 }} />
          <div
            className="mms-pop"
            style={{
              position: 'fixed',
              left: Math.max(8, Math.min(pop.x, window.innerWidth - 328)),
              top: pop.up ? undefined : pop.y,
              bottom: pop.up ? window.innerHeight - pop.y : undefined,
              zIndex: 260000,
            }}
          >
            <div className="mms-pop-title">
              {overflowTitle ?? collapseNoun ?? 'Selected'} ({values.length})
            </div>
            {hiddenValues.map((v, i) => (
              <div key={v} className={`mms-pop-row ${i % 2 ? 'is-alt' : ''}`}>
                <span className="mms-pop-pill">{labelFor(v)}</span>
                {!disabled && (
                  <button
                    type="button"
                    className="mms-chip-x mms-pop-x"
                    aria-label={`Remove ${labelFor(v)}`}
                    onClick={() => {
                      if (hiddenValues.length === 1) setPop(null);
                      remove(v);
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
        </>,
        document.body,
      )}

      {open && !disabled && menuRect && createPortal(
        <div
          ref={menuRef}
          className={`mms-menu ${menuClassName ?? ''}`}
          style={{ top: menuRect.top, bottom: menuRect.bottom, left: menuRect.left, width: menuRect.width, maxHeight: menuRect.maxH }}
          onMouseDown={e => e.stopPropagation()}
        >
          {(searchMin == null || options.length > searchMin) && (
          <div className="mms-search-wrap">
            <svg className="mms-search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" />
            </svg>
            <input
              ref={searchRef}
              type="text"
              className="mms-search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search…"
              onClick={e => e.stopPropagation()}
            />
          </div>
          )}
          <div className="mms-list">
            {loading && options.length === 0 ? (
              <div className="mms-skel-wrap" aria-busy="true" aria-label="Loading options">
                {[0, 1, 2, 3, 4].map(i => (
                  <div key={i} className="mms-skel-row">
                    <span className="mms-skel-check" />
                    <span className="mms-skel-bar" style={{ width: `${70 - i * 8}%` }} />
                  </div>
                ))}
              </div>
            ) : options.length === 0 ? (
              <div className="mms-empty">No options</div>
            ) : filtered.length === 0 ? (
              <div className="mms-empty">No matches for “{query}”</div>
            ) : filtered.map(opt => {
              const on = values.includes(opt.value);
              return (
                <div
                  key={opt.value}
                  className={`mms-item ${on ? 'is-on' : ''}`}
                  onClick={() => toggle(opt.value)}
                >
                  <span className="mms-check">
                    {on && (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </span>
                  {opt.code && <span className="mms-item-code">{opt.code}</span>}
                  <span className="mms-item-label" title={opt.fullLabel ?? opt.label}>{opt.label}</span>
                  {opt.tag && <span className={`mms-item-tag mms-item-tag--${opt.tag.tone}`}>{opt.tag.text}</span>}
                  {opt.count != null && <span className="mms-item-count">{opt.count}</span>}
                </div>
              );
            })}
          </div>
          {bulkActions && (
            <div className="mms-foot mms-foot--bulk">
              <button type="button" className="mms-bulk"
                onClick={(e) => { e.stopPropagation(); onChange([...new Set([...values, ...filtered.map(o => o.value)])]); }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
                Select All
              </button>
              <button type="button" className="mms-bulk"
                onClick={(e) => { e.stopPropagation(); onChange([]); }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></svg>
                Clear
              </button>
              <button type="button" className="mms-bulk mms-bulk--done" onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
                Done
              </button>
            </div>
          )}
          {showDone && !bulkActions && (
            <div className="mms-foot">
              <button type="button" className="mms-done" onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
                Done{values.length ? ` (${values.length})` : ''}
              </button>
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}

const MMS_CSS = `
.mms-root { position: relative; width: 100%; }

.mms-toggle {
  width: 100%; min-height: 38px; max-height: 108px;
  overflow-y: auto; overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: #cbd5e1 transparent;
  padding: 5px 36px 5px 10px;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  background: var(--vz-card-bg);
  font-size: 13px;
  color: #1f2937;
  cursor: pointer;
  display: flex; align-items: center; align-content: flex-start; flex-wrap: wrap; gap: 4px;
  position: relative;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.mms-toggle:hover:not(.is-disabled) { border-color: rgba(99,102,241,0.55); }
.mms-toggle.is-open {
  border-color: #6366f1;
  box-shadow: 0 0 0 3px rgba(99,102,241,0.15);
}
.mms-toggle.is-invalid { border-color: #ef4444; }
.mms-toggle.is-invalid.is-open { box-shadow: 0 0 0 3px rgba(239,68,68,0.18); }
.mms-toggle.is-disabled { background: var(--vz-card-bg); cursor: not-allowed; }

.mms-toggle.mms-collapsed { flex-wrap: nowrap; }
.mms-toggle.mms-collapsed .mms-chip { flex-shrink: 1; min-width: 0; }
.mms-more {
  flex-shrink: 0;
  display: inline-flex; align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  background: #f5f3ff;
  border: 1px solid #ddd6fe;
  font-size: 11px; font-weight: 700; color: #6d28d9;
  cursor: pointer; white-space: nowrap;
  transition: background .15s ease, border-color .15s ease;
}
.mms-more:hover { background: #ede9fe; border-color: #c4b5fd; }

.mms-placeholder {
  color: #9ca3af;
  font-weight: 400;
  padding: 3px 0;
}

.mms-plus {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 22px; height: 22px; padding: 0 7px;
  border: none; border-radius: 20px;
  background: linear-gradient(135deg, #06b6d4, #0891b2, #0e7490);
  color: #fff; font-family: inherit; font-size: 10px; font-weight: 800;
  cursor: pointer; flex-shrink: 0;
  box-shadow: 0 2px 8px rgba(8,145,178,.4);
}
.mms-plus:hover { filter: brightness(1.07); }

.mms-pop {
  width: 320px; max-height: 280px; overflow-y: auto; overscroll-behavior: contain;
  padding: 8px; border-radius: 12px;
  background: #fff; border: 1px solid #cfeaf1;
  box-shadow: 0 18px 40px -12px rgba(8,60,80,.38), 0 2px 8px rgba(8,60,80,.08);
  font-family: inherit;
}
.mms-pop-title {
  font-size: 8px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase;
  color: #0e7490; padding: 4px 8px 7px;
}
.mms-pop-row { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: 8px; }
.mms-pop-row.is-alt { background: rgba(6,182,212,.06); }
.mms-pop-pill {
  flex: 0 1 auto; min-width: 0;
  font-size: 11px; font-weight: 500; color: #0e7490;
  background: #ecfeff; border: 1px solid #cffafe; border-radius: 7px;
  padding: 3px 8px; white-space: normal; word-break: break-word;
}
.mms-pop-x { flex-shrink: 0; margin-left: auto; }
.mms-chip-x.mms-pop-x { background: rgba(8,145,178,.12); color: #0e7490; font-weight: 500; }
.mms-chip-x.mms-pop-x:hover { background: #0891b2; color: #fff; }

[data-bs-theme="dark"] .mms-chip-x.mms-pop-x,
[data-layout-mode="dark"] .mms-chip-x.mms-pop-x { background: rgba(165,243,252,.16); color: #a5f3fc; }
[data-bs-theme="dark"] .mms-chip-x.mms-pop-x:hover,
[data-layout-mode="dark"] .mms-chip-x.mms-pop-x:hover { background: #0891b2; color: #fff; }

[data-bs-theme="dark"] .mms-pop,
[data-layout-mode="dark"] .mms-pop { background: #1f2428; border-color: rgba(255,255,255,.1); }
[data-bs-theme="dark"] .mms-pop-pill,
[data-layout-mode="dark"] .mms-pop-pill { background: rgba(34,211,238,.12); border-color: rgba(34,211,238,.26); color: #7dd3e8; }

.mms-chev {
  position: absolute; right: 10px; top: 19px;
  transform: translateY(-50%);
  color: #9ca3af;
  pointer-events: none;
  transition: transform .2s ease, color .15s ease;
}
.mms-chev.is-open { transform: translateY(-50%) rotate(180deg); color: #6366f1; }

.mms-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 4px 3px 10px;
  border-radius: 999px;
  background: linear-gradient(135deg, #ede9fe 0%, #ddd6fe 100%);
  border: 1px solid #c4b5fd;
  font-size: 11.5px; font-weight: 600; color: #5b21b6;
  max-width: 240px;
}
.mms-chip-label {
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.mms-chip-x {
  display: inline-flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; border-radius: 999px;
  background: rgba(91,33,182,0.12);
  border: none; cursor: pointer;
  color: #5b21b6;
  font-size: 14px; line-height: 1; font-weight: 700;
  padding: 0;
}
.mms-chip-x:hover { background: #7c3aed; color: #fff; }

.mms-menu {
  position: fixed;
  z-index: 260000;
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  box-shadow: 0 14px 30px rgba(18,38,63,0.18), 0 2px 8px rgba(18,38,63,0.06);
  padding: 6px;
  max-height: 260px;
  display: flex; flex-direction: column;
  overflow: hidden;
}
.mms-search-wrap {
  position: relative; flex-shrink: 0;
  padding: 2px 2px 6px 2px;
  margin-bottom: 6px;
  border-bottom: 1px solid #e5e7eb;
}
.mms-search-icon {
  position: absolute; left: 11px; top: 50%;
  transform: translateY(calc(-50% - 3px));
  color: #9ca3af;
  pointer-events: none;
}
.mms-search {
  width: 100%; height: 32px;
  padding: 6px 10px 6px 32px;
  border: 1px solid #e5e7eb;
  border-radius: 7px;
  background: #fff;
  color: #1f2937;
  font-size: 12.5px;
  outline: none;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.mms-search:focus {
  border-color: #6366f1;
  box-shadow: 0 0 0 3px rgba(99,102,241,0.15);
}
.mms-list { overflow-y: auto; flex: 1 1 auto; min-height: 0; }
.mms-list::-webkit-scrollbar { width: 8px; }
.mms-list::-webkit-scrollbar-track { background: transparent; }
.mms-list::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 8px; border: 2px solid transparent; background-clip: content-box; }
.mms-list::-webkit-scrollbar-thumb:hover { background: #94a3b8; background-clip: content-box; }
.mms-list { scrollbar-width: thin; scrollbar-color: #cbd5e1 transparent; }
.mms-empty {
  padding: 14px 10px; text-align: center;
  color: #9ca3af; font-size: 12px;
}
.mms-item {
  display: flex; align-items: center; gap: 8px;
  padding: 7px 10px; border-radius: 6px;
  font-size: 13px; color: #1f2937; cursor: pointer;
  transition: background .15s ease;
}
.mms-item:hover { background: #f3f4f6; }
.mms-item.is-on {
  background: rgba(99,102,241,0.10);
  color: #6366f1;
  font-weight: 600;
}
.mms-check {
  width: 16px; height: 16px; border-radius: 4px;
  border: 1.5px solid #e5e7eb;
  display: inline-flex; align-items: center; justify-content: center;
  flex-shrink: 0;
  background: #fff;
  color: #fff;
}
.mms-item.is-on .mms-check {
  background: #6366f1;
  border-color: #6366f1;
}
.mms-item-label { flex: 1; }
.mms-item-tag { flex: 0 0 auto; margin-left: auto; padding: 2px 9px; border-radius: 999px; font-size: 10.5px; font-weight: 700; line-height: 1.4; }
.mms-item-tag--green { color: #15803d; background: #dcfce7; border: 1px solid #bbf7d0; }
.mms-item-tag--red { color: #dc2626; background: #fee2e2; border: 1px solid #fecaca; }
[data-bs-theme="dark"] .mms-item-tag--green, [data-layout-mode="dark"] .mms-item-tag--green { color: #86efac; background: rgba(34, 197, 94, .14); border-color: rgba(34, 197, 94, .3); }
[data-bs-theme="dark"] .mms-item-tag--red, [data-layout-mode="dark"] .mms-item-tag--red { color: #fca5a5; background: rgba(239, 68, 68, .16); border-color: rgba(239, 68, 68, .3); }
.mms-item-code { flex: 0 0 auto; padding: 2px 8px; border-radius: 7px; font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10.5px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.4; color: #0e7490; background: #ecfeff; border: 1px solid #bfeef4; }
[data-bs-theme="dark"] .mms-item-code, [data-layout-mode="dark"] .mms-item-code { color: #67e8f9; background: rgba(34, 211, 238, .12); border-color: rgba(34, 211, 238, .3); }

.mms-skel-wrap { padding: 4px 2px; }
.mms-skel-row {
  display: flex; align-items: center; gap: 8px;
  padding: 7px 10px;
}
.mms-skel-check {
  width: 16px; height: 16px; border-radius: 4px; flex-shrink: 0;
}
.mms-skel-bar { height: 10px; border-radius: 5px; }
.mms-skel-check, .mms-skel-bar {
  background: linear-gradient(90deg, #eef0f3 25%, #e2e6ea 37%, #eef0f3 63%);
  background-size: 400% 100%;
  animation: mms-shimmer 1.3s ease-in-out infinite;
}
@keyframes mms-shimmer {
  0% { background-position: 100% 50%; }
  100% { background-position: 0 50%; }
}

.mms-foot {
  flex-shrink: 0;
  padding: 6px 2px 2px;
  margin-top: 6px;
  border-top: 1px solid #e5e7eb;
  display: flex; justify-content: flex-end;
}
.mms-done {
  border: none; cursor: pointer;
  padding: 6px 18px; border-radius: 7px;
  background: #6366f1; color: #fff;
  font-size: 12.5px; font-weight: 700;
  transition: background .15s ease;
}
.mms-done:hover { background: #4f46e5; }

[data-bs-theme="dark"] .mms-toggle,
[data-layout-mode="dark"] .mms-toggle {
  border-color: rgba(255,255,255,0.10);
  color: #e5e7eb;
}
[data-bs-theme="dark"] .mms-placeholder,
[data-layout-mode="dark"] .mms-placeholder { color: #6b7280; }
[data-bs-theme="dark"] .mms-menu,
[data-layout-mode="dark"] .mms-menu {
  background: #2a2f34;
  border-color: rgba(255,255,255,0.08);
}
[data-bs-theme="dark"] .mms-search,
[data-layout-mode="dark"] .mms-search {
  background: #1f242a;
  border-color: rgba(255,255,255,0.10);
  color: #e5e7eb;
}
[data-bs-theme="dark"] .mms-item,
[data-layout-mode="dark"] .mms-item { color: #e5e7eb; }
[data-bs-theme="dark"] .mms-list,
[data-layout-mode="dark"] .mms-list { scrollbar-color: rgba(255,255,255,0.22) transparent; }
[data-bs-theme="dark"] .mms-list::-webkit-scrollbar-thumb,
[data-layout-mode="dark"] .mms-list::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.22); background-clip: content-box; }
[data-bs-theme="dark"] .mms-item:hover,
[data-layout-mode="dark"] .mms-item:hover { background: rgba(255,255,255,0.04); }
[data-bs-theme="dark"] .mms-search-wrap,
[data-layout-mode="dark"] .mms-search-wrap { border-bottom-color: rgba(255,255,255,0.08); }
[data-bs-theme="dark"] .mms-check,
[data-layout-mode="dark"] .mms-check {
  background: transparent;
  border-color: rgba(255,255,255,0.18);
}

[data-bs-theme="dark"] .mms-chip,
[data-layout-mode="dark"] .mms-chip {
  background: rgba(124,58,237,0.22);
  border-color: rgba(124,58,237,0.45);
  color: #c4b5fd;
}
[data-bs-theme="dark"] .mms-chip-x,
[data-layout-mode="dark"] .mms-chip-x {
  background: rgba(196,181,253,0.18);
  color: #c4b5fd;
}
[data-bs-theme="dark"] .mms-chip-x:hover,
[data-layout-mode="dark"] .mms-chip-x:hover {
  background: #7c3aed;
  color: #fff;
}

[data-bs-theme="dark"] .mms-skel-check, [data-bs-theme="dark"] .mms-skel-bar,
[data-layout-mode="dark"] .mms-skel-check, [data-layout-mode="dark"] .mms-skel-bar {
  background: linear-gradient(90deg, #2a2f34 25%, #363b41 37%, #2a2f34 63%);
  background-size: 400% 100%;
}
[data-bs-theme="dark"] .mms-foot,
[data-layout-mode="dark"] .mms-foot { border-top-color: rgba(255,255,255,0.08); }

[data-bs-theme="dark"] .mms-more,
[data-layout-mode="dark"] .mms-more {
  background: rgba(124,58,237,0.20);
  border-color: rgba(124,58,237,0.45);
  color: #c4b5fd;
}
[data-bs-theme="dark"] .mms-more:hover,
[data-layout-mode="dark"] .mms-more:hover {
  background: rgba(124,58,237,0.30);
  border-color: rgba(196,181,253,0.5);
}
`;
