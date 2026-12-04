import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Tooltip from '../../../../components/ui/Tooltip';

/* Filter drawer pieces (Figma pfm-*): group heads, quick tiles, locked fields and the searchable
   multi-select. Used by the Product and Supplier filter drawers; styles in product-list.css
   (.prd-filter-* / .prd-fx-*). */

export const fxSvg = (path: ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{path}</svg>
);
const FX_LOCK = <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>;

export function FxGroupHead(props: { title: string; sub: string; path: ReactNode; count?: number }) {
  return (
    <div className="prd-fx-grp__hd">
      <span className="prd-fx-grp__ico">{fxSvg(props.path)}</span>
      <div>
        <b>{props.title}{props.count ? <span className="prd-fx-grp__n">{props.count}</span> : null}</b>
        <small>{props.sub}</small>
      </div>
    </div>
  );
}

/** A one-tap preset tile; `count` shows how many rows it matches. */
export function FxQuick(props: { title: string; sub: string; path: ReactNode; on?: boolean; frozen?: boolean; count?: number | null; onClick?: () => void }) {
  return (
    <button
      type="button"
      className={`prd-fx-qt${props.on ? ' is-on' : ''}${props.frozen ? ' is-frozen' : ''}`}
      disabled={props.frozen}
      title={props.frozen ? 'This quick filter is not available yet' : undefined}
      aria-pressed={props.frozen ? undefined : !!props.on}
      onClick={e => { e.stopPropagation(); props.onClick?.(); }}
    >
      <span className="prd-fx-qt__ico">{fxSvg(props.path, 15)}</span>
      <span className="prd-fx-qt__t"><b>{props.title}</b><small>{props.sub}</small></span>
      {!props.frozen && props.count !== undefined && <span className="prd-fx-opt__n">{props.count ?? '–'}</span>}
      {props.frozen
        ? <span className="prd-fx-qt__lock">{fxSvg(FX_LOCK, 11)}</span>
        : <span className="prd-fx-qt__ck">{fxSvg(<polyline points="20 6 9 17 4 12" />, 10)}</span>}
    </button>
  );
}

export type FxChip = { id: string; group: string; label: string; onRemove: () => void };
const APPLIED_SHOWN = 2;
const FX_FUNNEL = <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />;

/** The drawer's Applied Filters strip: the first two chips, then "+N more", which opens the Applied
    Filters popup (every filter in a table, each with its own delete). The popup closes only from
    x / Close, when the drawer closes, or when nothing is left. */
export function FxApplied(props: { chips: FxChip[]; drawerOpen: boolean; emptyText: string; popupSub: string; onClearAll: () => void }) {
  const [popOpen, setPopOpen] = useState(false);
  const { chips } = props;
  useEffect(() => { if (!props.drawerOpen || chips.length === 0) setPopOpen(false); }, [props.drawerOpen, chips.length]);
  return (
    <div className="prd-fx-applied">
      {chips.length === 0 ? (
        <div className="prd-fx-applied__empty">
          {fxSvg(<><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>, 13)}
          {props.emptyText}
        </div>
      ) : (
        <>
          <div className="prd-fx-applied__hd"><b>Applied Filters</b></div>
          <div className="prd-fx-applied__list">
            {chips.slice(0, APPLIED_SHOWN).map(t => (
              <Tooltip key={t.id} label={`${t.group}: ${t.label}`} zIndex={2000010}>
                <span className="prd-fx-tag">
                  <i>{t.group}:</i>
                  <span className="prd-fx-tag__v">{t.label}</span>
                  <button type="button" onClick={e => { e.stopPropagation(); t.onRemove(); }} aria-label={`Remove ${t.group} ${t.label}`}>
                    {fxSvg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 9)}
                  </button>
                </span>
              </Tooltip>
            ))}
            {chips.length > APPLIED_SHOWN && (
              <button type="button" className="prd-fx-applied__more" onClick={e => { e.stopPropagation(); setPopOpen(true); }}>
                +{chips.length - APPLIED_SHOWN} more
              </button>
            )}
          </div>
        </>
      )}

      {popOpen && chips.length > 0 && createPortal((
        <div className="prd-afp-ov">
          <div className="prd-afp" role="dialog" aria-modal="true" aria-label="Applied Filters">
            <div className="prd-afp-hd">
              <span className="prd-afp-hd-ico">{fxSvg(FX_FUNNEL, 20)}</span>
              <div className="prd-afp-hd-mid">
                <div className="prd-afp-title">Applied Filters</div>
                <div className="prd-afp-sub">{props.popupSub} — {chips.length} filter{chips.length === 1 ? '' : 's'} applied</div>
              </div>
              <button type="button" className="prd-afp-x" onClick={() => setPopOpen(false)} aria-label="Close">
                {fxSvg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 15)}
              </button>
            </div>
            <div className="prd-afp-bd">
              <div className="prd-afp-card">
                <div className="prd-afp-sec">
                  <span className="prd-afp-sec-ico">{fxSvg(FX_FUNNEL, 14)}</span>
                  <b>Applied Filters</b>
                  <span className="prd-afp-cnt">{chips.length}</span>
                </div>
                <div className="prd-afp-tw">
                  <table className="prd-afp-tbl">
                    <thead><tr><th>Sr. No</th><th>Filter Fields</th><th>Value</th><th>Action</th></tr></thead>
                    <tbody>
                      {chips.map((t, i) => (
                        <tr key={t.id}>
                          <td><span className="prd-afp-sr">{i + 1}</span></td>
                          <td className="prd-afp-f">{t.group}</td>
                          <td><Tooltip label={t.label} zIndex={2000030}><span className="prd-afp-v">{t.label}</span></Tooltip></td>
                          <td>
                            <Tooltip label={`Remove ${t.group}: ${t.label}`} zIndex={2000030}>
                              <button type="button" className="prd-afp-del" onClick={t.onRemove} aria-label={`Remove ${t.group} ${t.label}`}>
                                {fxSvg(<><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></>, 15)}
                              </button>
                            </Tooltip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            <div className="prd-afp-ft">
              <button type="button" className="prd-afp-btn prd-afp-btn--clear" onClick={() => { props.onClearAll(); setPopOpen(false); }}>Clear all</button>
              <button type="button" className="prd-afp-btn prd-afp-btn--close" onClick={() => setPopOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  );
}

/** A field that is not available yet: locked, "Disabled". */
export function FxFrozen(props: { label: string; path: ReactNode; wide?: boolean }) {
  return (
    <div className={`prd-fx-dd is-frozen${props.wide ? ' is-wide' : ''}`}>
      <span className="prd-fx-l">
        <span className="prd-fx-l__ico">{fxSvg(props.path, 10)}</span>{props.label}
        <span className="prd-fx-soon">{fxSvg(FX_LOCK, 8)}Disabled</span>
      </span>
      <span className="prd-fx-trig" aria-disabled="true">
        <span className="prd-fx-ph">Not available</span>
        <span className="prd-fx-chev">{fxSvg(FX_LOCK, 12)}</span>
      </span>
    </div>
  );
}

/* seg: segment row (Figma segOptCss) - code chip, name, High / Low Regulatory badge, count; with no
   rows its chip and badge fade. */
export type FxOpt = { value: string; label: string; tip?: string; count?: number; seg?: { code?: string; reg?: 'hi' | 'lo' }; dot?: string; mono?: boolean };

/* One option in an FxMulti menu. Long names are cut with "…"; the full name
   (or the option's own tip, e.g. HSN description) shows on hover. */
function FxOptRow(props: { opt: FxOpt; on: boolean; onToggle: () => void }) {
  const { opt } = props;
  const seg = opt.seg;
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setCut(el.scrollWidth > el.clientWidth + 1);
  }, [props.opt.label]);
  const tip = props.opt.tip ?? props.opt.label;
  return (
    <Tooltip label={tip} disabled={!props.opt.tip && !cut} zIndex={2000010}>
      <button type="button" className={`prd-fx-opt${props.on ? ' is-on' : ''}${seg ? ' prd-fx-sg' : ''}${opt.count === 0 ? ' is-zero' : ''}`} onClick={props.onToggle}>
        <span className="prd-fx-box">{props.on && fxSvg(<polyline points="20 6 9 17 4 12" />, 10)}</span>
        {seg && <span className="prd-fx-sg__id">{seg.code ?? ''}</span>}
        {opt.dot && <i className="prd-fx-dot" style={{ background: opt.dot }} />}
        <span ref={ref} className={`prd-fx-opt__t${opt.mono ? ' is-mono' : ''}`}>{opt.label}</span>
        {seg && (seg.reg
          ? <span className={`prd-fx-sg__reg is-${seg.reg}`}><i />{seg.reg === 'hi' ? 'High' : 'Low'} Regulatory</span>
          : <span />)}
        {opt.count != null && <span className="prd-fx-opt__n">{opt.count}</span>}
      </button>
    </Tooltip>
  );
}

/* Searchable multi-select (reference pfm-dd): tags in the trigger, a menu with
   search, Select All / Clear / Done. Changes apply as they are ticked. */
export function FxMulti(props: {
  label: string; placeholder: string; path: ReactNode; options: FxOpt[]; selected: string[];
  open: boolean; onToggle: () => void; onClose: () => void;
  onToggleOpt: (v: string) => void; onSet: (v: string[]) => void;
  noSearch?: boolean; empty?: string; extra?: ReactNode;
  /** Options still coming from the server: shimmer rows instead of an empty list. */
  loading?: boolean;
  /** The menu may grow wider than the field (rich rows: code chip + badge); it stays inside the window. */
  menuMinWidth?: number;
  /** Spans the whole row (the last field of an odd row, as in the Figma). */
  wide?: boolean;
}) {
  const [q, setQ] = useState('');
  useEffect(() => { if (!props.open) setQ(''); }, [props.open]);

  // The menu is part of the drawer's content (Figma .pfm-menu): absolutely placed under its field
  // inside the scroll area, so it scrolls with the cards and the scroll area cuts it at its edges -
  // no JavaScript following it around. It opens downward; the drawer scrolls just enough to show
  // all of it. A menu wider than its field (Segment) lines up with the field's right edge when it
  // would run past the drawer (Figma .sgo-right).
  // Scrolling the drawer while a menu is open closes the menu. Scrolling inside the menu's own
  // list does not (that scroll stays in the list), and neither does the drawer's own nudge that
  // brings the whole menu into view when it opens.
  const menuRef = useRef<HTMLDivElement>(null);
  const [alignRight, setAlignRight] = useState(false);
  /* Opens upward when it does not fit below its field inside the drawer and there is more room above -
     a field near the end (State, Supplier Since) no longer grows the drawer and scrolls the cards. */
  /** Upward menu: its distance from the bottom of the field block (just above the box, over the label). */
  const [upBottom, setUpBottom] = useState<number | null>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  useLayoutEffect(() => {
    if (!props.open) { setAlignRight(false); setUpBottom(null); return; }
    const m = menuRef.current;
    if (!m) return;
    const body = m.closest('.prd-filter-body');
    const box = body?.getBoundingClientRect();
    const menu = m.getBoundingClientRect();
    if (box && menu.right > box.right - 8) setAlignRight(true);
    const dd = m.parentElement;
    const trig = dd?.querySelector<HTMLElement>('.prd-fx-trig');
    const field = trig?.getBoundingClientRect();
    const up = !!(box && field && dd && trig && menu.bottom > box.bottom - 8 && field.top - box.top > box.bottom - field.bottom);
    setUpBottom(up && dd && trig ? dd.offsetHeight - trig.offsetTop + 6 : null);
    if (!up) m.scrollIntoView({ block: 'nearest' });
    if (!body) return;
    const settled = body.scrollTop;
    const onScroll = () => { if (Math.abs(body.scrollTop - settled) > 2) onCloseRef.current(); };
    body.addEventListener('scroll', onScroll, { passive: true });
    return () => body.removeEventListener('scroll', onScroll);
  }, [props.open]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? props.options.filter(o => o.label.toLowerCase().includes(needle) || o.value.toLowerCase().includes(needle) || !!o.seg?.code?.toLowerCase().includes(needle)) : props.options;
  const labelOf = (v: string) => props.options.find(o => o.value === v)?.label ?? v;
  const n = props.selected.length;
  return (
    <div className={`prd-fx-dd${props.open ? ' is-open' : ''}${n ? ' has-sel' : ''}${props.wide ? ' is-wide' : ''}`} onClick={e => e.stopPropagation()}>
      <span className="prd-fx-l">
        <span className="prd-fx-l__ico">{fxSvg(props.path, 10)}</span>{props.label}
        {n > 0 && <span className="prd-fx-l__n">{n}</span>}
      </span>
      <button type="button" className="prd-fx-trig" onClick={props.onToggle} aria-expanded={props.open}>
        {n === 0
          ? <span className="prd-fx-ph">{props.placeholder}</span>
          : (
            <span className="prd-fx-tags">
              <Tooltip label={props.selected.map(labelOf).join(', ')} zIndex={2000010}><span className="prd-fx-tagv">{labelOf(props.selected[0])}</span></Tooltip>
              {n > 1 && <span className="prd-fx-more">+{n - 1}</span>}
            </span>
          )}
        <span className="prd-fx-chev">{fxSvg(<polyline points="6 9 12 15 18 9" />, 12)}</span>
      </button>
      {props.open && (
        <div
          ref={menuRef} className={`prd-fx-menu${alignRight ? ' is-right' : ''}${upBottom != null ? ' is-up' : ''}`} onClick={e => e.stopPropagation()}
          style={{
            ...(props.menuMinWidth ? { width: `max(100%, ${props.menuMinWidth}px)` } : {}),
            ...(upBottom != null ? { bottom: upBottom } : {}),
          }}
        >
          {/* Figma: a search box only when there are more than 5 options to look through. */}
          {!props.noSearch && props.options.length > 5 && (
            <div className="prd-fx-menu__search">
              {fxSvg(<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>, 13)}
              <input type="text" placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} autoFocus />
            </div>
          )}
          <div className="prd-fx-menu__list" aria-busy={props.loading || undefined}>
            {props.loading && props.options.length === 0
              ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="prd-fx-opt prd-fx-opt--shim" aria-hidden>
                  <span className="prd-shim prd-fx-shim-box" />
                  <span className="prd-shim prd-fx-shim-line" style={{ width: `${[72, 54, 64, 46, 68, 58][i]}%` }} />
                </div>
              ))
              : shown.length === 0
              ? <div className="prd-fx-menu__empty">{props.options.length === 0 ? (props.empty ?? 'No options available') : 'No matches'}</div>
              : shown.map(o => (
                <FxOptRow key={o.value} opt={o} on={props.selected.includes(o.value)} onToggle={() => props.onToggleOpt(o.value)} />
              ))}
            {props.extra}
          </div>
          <div className="prd-fx-menu__ft">
            <button type="button" className="prd-fx-fb is-soft" disabled={props.loading && props.options.length === 0} onClick={() => props.onSet(Array.from(new Set([...props.selected, ...shown.map(o => o.value)])))}>
              {fxSvg(<><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>, 12)}Select All
            </button>
            <button type="button" className="prd-fx-fb is-ghost" onClick={() => props.onSet([])}>
              {fxSvg(<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>, 12)}Clear
            </button>
            <button type="button" className="prd-fx-fb is-pri" onClick={props.onClose}>
              {fxSvg(<polyline points="20 6 9 17 4 12" />, 12)}Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
