/**
 * MasterFilterDrawer: the Supplier / Product filter drawer, as a shared piece.
 * Same markup and behaviour as the Supplier filter (Vendors.tsx RefineSuppliers +
 * product-management/filterDrawer.tsx), with the kit's mk- classes.
 *
 *   <MasterFilterDrawer
 *     open={open} onClose={() => setOpen(false)}
 *     title="Filter Suppliers" scopeLabel="International Suppliers" total={grandTotal}
 *     applied={filters} resultCount={rows} onApply={draft => loadWith(draft)}
 *     countFor={draft => countOnly(draft)}
 *     quick={[{ key: 'star', title: 'Star suppliers', sub: 'Top-rated, high-volume', icon: STAR, field: 'category', value: 'star', count: 4 }]}
 *     groups={[{ key: 'cls', title: 'Classification', sub: 'Type, segment and category', icon: GRID, fields: [
 *       { key: 'category', label: 'Supplier Category', icon: STAR, options: [{ value: 'star', label: 'Star Supplier', count: 4 }], noSearch: true },
 *     ] }]}
 *   />
 *
 * Every module passes its own fields; the drawer is only the design and the
 * behaviour:
 *  - picks are a DRAFT; the list changes only on Show Results (onApply), and
 *    x drops the draft. Show Results shows "Applying…" until onApply resolves;
 *  - "N of M" in the header and on Show Results is the list's own count while
 *    the draft equals what is applied, otherwise countFor(draft) (debounced);
 *  - one dropdown open at a time; a click anywhere else in the drawer closes it;
 *  - the page behind cannot scroll while it is open.
 * Icons (`icon` on groups, fields, quick tiles) are svg CHILDREN (paths), drawn
 * at the Supplier sizes.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Tooltip from '../ui/Tooltip';
import './MasterFilterDrawer.css';

export type MasterFilterValue = Record<string, string[]>;
export type MasterFilterOption = {
  value: string; label: string;
  /** Rows this option matches; 0 fades the row. */
  count?: number;
  /** A coloured status dot before the label. */
  dot?: string;
  /** Segment row: code chip + High / Low Regulatory badge. */
  seg?: { code?: string; reg?: 'hi' | 'lo' };
  /** Hover text instead of the label (e.g. an HSN description). */
  tip?: string;
  /** Monospace label (codes). */
  mono?: boolean;
};
export type MasterFilterField = {
  key: string; label: string; icon: ReactNode; options: MasterFilterOption[];
  placeholder?: string;
  /** Spans the whole row (the last field of an odd row). */
  wide?: boolean;
  /** No search box (short lists; it also hides itself at 5 options or fewer). */
  noSearch?: boolean;
  /** Options still loading: shimmer rows. */
  loading?: boolean;
  /** Menu wider than the field (rich rows such as segments). */
  menuMinWidth?: number;
  /** Text when there are no options. */
  empty?: string;
  /** Not available yet: shown locked, "Disabled". */
  frozen?: boolean;
};
export type MasterFilterGroup = { key: string; title: string; sub: string; icon: ReactNode; fields: MasterFilterField[] };
/** A one-tap preset: toggles `value` in `field`, or several `values` together (e.g. VIP + Premium + Strategic). */
export type MasterQuickFilter = { key: string; title: string; sub: string; icon: ReactNode; field: string; value?: string; values?: string[]; count?: number | null; frozen?: boolean };

const fxSvg = (path: ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{path}</svg>
);
const LOCK = <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>;
const FUNNEL = <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />;
const X = <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>;
const CHECK = <polyline points="20 6 9 17 4 12" />;
const BOLT = <polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />;

/* ── Pieces (filterDrawer.tsx) ── */

function GroupHead(props: { title: string; sub: string; icon: ReactNode; count?: number }) {
  return (
    <div className="mk-fx-grp__hd">
      <span className="mk-fx-grp__ico">{fxSvg(props.icon)}</span>
      <div>
        <b>{props.title}{props.count ? <span className="mk-fx-grp__n">{props.count}</span> : null}</b>
        <small>{props.sub}</small>
      </div>
    </div>
  );
}

function QuickTile(props: { title: string; sub: string; icon: ReactNode; on?: boolean; frozen?: boolean; count?: number | null; onClick?: () => void }) {
  return (
    <button
      type="button"
      className={`mk-fx-qt${props.on ? ' is-on' : ''}${props.frozen ? ' is-frozen' : ''}`}
      disabled={props.frozen}
      title={props.frozen ? 'This quick filter is not available yet' : undefined}
      aria-pressed={props.frozen ? undefined : !!props.on}
      onClick={e => { e.stopPropagation(); props.onClick?.(); }}
    >
      <span className="mk-fx-qt__ico">{fxSvg(props.icon, 15)}</span>
      <span className="mk-fx-qt__t"><b>{props.title}</b><small>{props.sub}</small></span>
      {!props.frozen && props.count !== undefined && <span className="mk-fx-opt__n">{props.count ?? '–'}</span>}
      {props.frozen
        ? <span className="mk-fx-qt__lock">{fxSvg(LOCK, 11)}</span>
        : <span className="mk-fx-qt__ck">{fxSvg(CHECK, 10)}</span>}
    </button>
  );
}

type Chip = { id: string; group: string; label: string; onRemove: () => void };
const APPLIED_SHOWN = 2;

/** Applied Filters strip: the first two chips, then "+N more", which opens the Applied Filters popup. */
function AppliedStrip(props: { chips: Chip[]; drawerOpen: boolean; emptyText: string; popupSub: string; onClearAll: () => void }) {
  const [popOpen, setPopOpen] = useState(false);
  const { chips } = props;
  useEffect(() => { if (!props.drawerOpen || chips.length === 0) setPopOpen(false); }, [props.drawerOpen, chips.length]);
  return (
    <div className="mk-fx-applied">
      {chips.length === 0 ? (
        <div className="mk-fx-applied__empty">
          {fxSvg(<><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>, 13)}
          {props.emptyText}
        </div>
      ) : (
        <>
          <div className="mk-fx-applied__hd"><b>Applied Filters</b></div>
          <div className="mk-fx-applied__list">
            {chips.slice(0, APPLIED_SHOWN).map(t => (
              <Tooltip key={t.id} label={`${t.group}: ${t.label}`} zIndex={2000010}>
                <span className="mk-fx-tag">
                  <i>{t.group}:</i>
                  <span className="mk-fx-tag__v">{t.label}</span>
                  <button type="button" onClick={e => { e.stopPropagation(); t.onRemove(); }} aria-label={`Remove ${t.group} ${t.label}`}>{fxSvg(X, 9)}</button>
                </span>
              </Tooltip>
            ))}
            {chips.length > APPLIED_SHOWN && (
              <button type="button" className="mk-fx-applied__more" onClick={e => { e.stopPropagation(); setPopOpen(true); }}>
                +{chips.length - APPLIED_SHOWN} more
              </button>
            )}
          </div>
        </>
      )}

      {popOpen && chips.length > 0 && createPortal((
        <div className="mk-afp-ov">
          <div className="mk-afp" role="dialog" aria-modal="true" aria-label="Applied Filters">
            <div className="mk-afp-hd">
              <span className="mk-afp-hd-ico">{fxSvg(FUNNEL, 20)}</span>
              <div className="mk-afp-hd-mid">
                <div className="mk-afp-title">Applied Filters</div>
                <div className="mk-afp-sub">{props.popupSub} — {chips.length} filter{chips.length === 1 ? '' : 's'} applied</div>
              </div>
              <button type="button" className="mk-afp-x" onClick={() => setPopOpen(false)} aria-label="Close">{fxSvg(X, 15)}</button>
            </div>
            <div className="mk-afp-bd">
              <div className="mk-afp-card">
                <div className="mk-afp-sec">
                  <span className="mk-afp-sec-ico">{fxSvg(FUNNEL, 14)}</span>
                  <b>Applied Filters</b>
                  <span className="mk-afp-cnt">{chips.length}</span>
                </div>
                <div className="mk-afp-tw">
                  <table className="mk-afp-tbl">
                    <thead><tr><th>Sr. No</th><th>Filter Fields</th><th>Value</th><th>Action</th></tr></thead>
                    <tbody>
                      {chips.map((t, i) => (
                        <tr key={t.id}>
                          <td><span className="mk-afp-sr">{i + 1}</span></td>
                          <td className="mk-afp-f">{t.group}</td>
                          <td><Tooltip label={t.label} zIndex={2000030}><span className="mk-afp-v">{t.label}</span></Tooltip></td>
                          <td>
                            <Tooltip label={`Remove ${t.group}: ${t.label}`} zIndex={2000030}>
                              <button type="button" className="mk-afp-del" onClick={t.onRemove} aria-label={`Remove ${t.group} ${t.label}`}>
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
            <div className="mk-afp-ft">
              <button type="button" className="mk-afp-btn mk-afp-btn--clear" onClick={() => { props.onClearAll(); setPopOpen(false); }}>Clear all</button>
              <button type="button" className="mk-afp-btn mk-afp-btn--close" onClick={() => setPopOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  );
}

function FrozenField(props: { label: string; icon: ReactNode; wide?: boolean }) {
  return (
    <div className={`mk-fx-dd is-frozen${props.wide ? ' is-wide' : ''}`}>
      <span className="mk-fx-l">
        <span className="mk-fx-l__ico">{fxSvg(props.icon, 10)}</span>{props.label}
        <span className="mk-fx-soon">{fxSvg(LOCK, 8)}Disabled</span>
      </span>
      <span className="mk-fx-trig" aria-disabled="true">
        <span className="mk-fx-ph">Not available</span>
        <span className="mk-fx-chev">{fxSvg(LOCK, 12)}</span>
      </span>
    </div>
  );
}

/* One option row. A long name is cut with "…"; the full name (or the tip) shows on hover. */
function OptRow(props: { opt: MasterFilterOption; on: boolean; onToggle: () => void }) {
  const { opt } = props;
  const seg = opt.seg;
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setCut(el.scrollWidth > el.clientWidth + 1);
  }, [opt.label]);
  return (
    <Tooltip label={opt.tip ?? opt.label} disabled={!opt.tip && !cut} zIndex={2000010}>
      <button type="button" className={`mk-fx-opt${props.on ? ' is-on' : ''}${seg ? ' mk-fx-sg' : ''}${opt.count === 0 ? ' is-zero' : ''}`} onClick={props.onToggle}>
        <span className="mk-fx-box">{props.on && fxSvg(CHECK, 10)}</span>
        {seg && <span className="mk-fx-sg__id">{seg.code ?? ''}</span>}
        {opt.dot && <i className="mk-fx-dot" style={{ background: opt.dot }} />}
        <span ref={ref} className={`mk-fx-opt__t${opt.mono ? ' is-mono' : ''}`}>{opt.label}</span>
        {seg && (seg.reg
          ? <span className={`mk-fx-sg__reg is-${seg.reg}`}><i />{seg.reg === 'hi' ? 'High' : 'Low'} Regulatory</span>
          : <span />)}
        {opt.count != null && <span className="mk-fx-opt__n">{opt.count}</span>}
      </button>
    </Tooltip>
  );
}

/* Searchable multi-select: tags in the trigger, a menu with search, Select All / Clear / Done. */
function MultiField(props: {
  field: MasterFilterField; selected: string[]; open: boolean;
  onToggle: () => void; onClose: () => void; onSet: (v: string[]) => void;
}) {
  const { field, selected } = props;
  const [q, setQ] = useState('');
  useEffect(() => { if (!props.open) setQ(''); }, [props.open]);

  // The menu sits inside the scroll area under its field. It lines up right when it would run past
  // the drawer, opens upward when there is more room above, and scrolling the drawer closes it.
  const menuRef = useRef<HTMLDivElement>(null);
  const [alignRight, setAlignRight] = useState(false);
  const [upBottom, setUpBottom] = useState<number | null>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  useLayoutEffect(() => {
    if (!props.open) { setAlignRight(false); setUpBottom(null); return; }
    const m = menuRef.current;
    if (!m) return;
    const body = m.closest('.mk-fx-body');
    const box = body?.getBoundingClientRect();
    const menu = m.getBoundingClientRect();
    if (box && menu.right > box.right - 8) setAlignRight(true);
    const dd = m.parentElement;
    const trig = dd?.querySelector<HTMLElement>('.mk-fx-trig');
    const fieldBox = trig?.getBoundingClientRect();
    const up = !!(box && fieldBox && dd && trig && menu.bottom > box.bottom - 8 && fieldBox.top - box.top > box.bottom - fieldBox.bottom);
    setUpBottom(up && dd && trig ? dd.offsetHeight - trig.offsetTop + 6 : null);
    if (!up) m.scrollIntoView({ block: 'nearest' });
    if (!body) return;
    const settled = body.scrollTop;
    const onScroll = () => { if (Math.abs(body.scrollTop - settled) > 2) onCloseRef.current(); };
    body.addEventListener('scroll', onScroll, { passive: true });
    return () => body.removeEventListener('scroll', onScroll);
  }, [props.open]);

  const needle = q.trim().toLowerCase();
  const shown = needle
    ? field.options.filter(o => o.label.toLowerCase().includes(needle) || o.value.toLowerCase().includes(needle) || !!o.seg?.code?.toLowerCase().includes(needle))
    : field.options;
  const labelOf = (v: string) => field.options.find(o => o.value === v)?.label ?? v;
  const toggleOpt = (v: string) => props.onSet(selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]);
  const n = selected.length;

  return (
    <div className={`mk-fx-dd${props.open ? ' is-open' : ''}${n ? ' has-sel' : ''}${field.wide ? ' is-wide' : ''}`} onClick={e => e.stopPropagation()}>
      <span className="mk-fx-l">
        <span className="mk-fx-l__ico">{fxSvg(field.icon, 10)}</span>{field.label}
        {n > 0 && <span className="mk-fx-l__n">{n}</span>}
      </span>
      <button type="button" className="mk-fx-trig" onClick={props.onToggle} aria-expanded={props.open}>
        {n === 0
          ? <span className="mk-fx-ph">{field.placeholder ?? `Select ${field.label.toLowerCase()}`}</span>
          : (
            <span className="mk-fx-tags">
              <Tooltip label={selected.map(labelOf).join(', ')} zIndex={2000010}><span className="mk-fx-tagv">{labelOf(selected[0])}</span></Tooltip>
              {n > 1 && <span className="mk-fx-more">+{n - 1}</span>}
            </span>
          )}
        <span className="mk-fx-chev">{fxSvg(<polyline points="6 9 12 15 18 9" />, 12)}</span>
      </button>
      {props.open && (
        <div
          ref={menuRef} className={`mk-fx-menu${alignRight ? ' is-right' : ''}${upBottom != null ? ' is-up' : ''}`} onClick={e => e.stopPropagation()}
          style={{
            ...(field.menuMinWidth ? { width: `max(100%, ${field.menuMinWidth}px)` } : {}),
            ...(upBottom != null ? { bottom: upBottom } : {}),
          }}
        >
          {/* A search box only when there are more than 5 options to look through. */}
          {!field.noSearch && field.options.length > 5 && (
            <div className="mk-fx-menu__search">
              {fxSvg(<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>, 13)}
              <input type="text" placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} autoFocus />
            </div>
          )}
          <div className="mk-fx-menu__list" aria-busy={field.loading || undefined}>
            {field.loading && field.options.length === 0
              ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="mk-fx-opt mk-fx-opt--shim" aria-hidden>
                  <span className="mk-fx-shim mk-fx-shim-box" />
                  <span className="mk-fx-shim mk-fx-shim-line" style={{ width: `${[72, 54, 64, 46, 68, 58][i]}%` }} />
                </div>
              ))
              : shown.length === 0
                ? <div className="mk-fx-menu__empty">{field.options.length === 0 ? (field.empty ?? 'No options available') : 'No matches'}</div>
                : shown.map(o => <OptRow key={o.value} opt={o} on={selected.includes(o.value)} onToggle={() => toggleOpt(o.value)} />)}
          </div>
          <div className="mk-fx-menu__ft">
            <button type="button" className="mk-fx-fb is-soft" disabled={field.loading && field.options.length === 0} onClick={() => props.onSet(Array.from(new Set([...selected, ...shown.map(o => o.value)])))}>
              {fxSvg(<><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>, 12)}Select All
            </button>
            <button type="button" className="mk-fx-fb is-ghost" onClick={() => props.onSet([])}>
              {fxSvg(<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>, 12)}Clear
            </button>
            <button type="button" className="mk-fx-fb is-pri" onClick={props.onClose}>{fxSvg(CHECK, 12)}Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Drawer ── */

const keysOf = (...vals: MasterFilterValue[]) => [...new Set(vals.flatMap(v => Object.keys(v)))];
const sameValue = (a: MasterFilterValue, b: MasterFilterValue) =>
  keysOf(a, b).every(k => (a[k] ?? []).join('\u0001') === (b[k] ?? []).join('\u0001'));

export function MasterFilterDrawer(props: {
  open: boolean;
  /** x: close and drop the draft (the list never changed). */
  onClose: () => void;
  /** e.g. "Filter Suppliers". */
  title: string;
  /** e.g. "International Suppliers": the "of M …" text and the Applied Filters popup. */
  scopeLabel: string;
  /** M in "N of M". */
  total: number;
  /** The filters the list uses now. */
  applied: MasterFilterValue;
  /** Rows the applied filters return (N while the draft equals `applied`). */
  resultCount: number;
  /** Show Results: hand the draft to the list; resolve once the filtered list has loaded. */
  onApply: (draft: MasterFilterValue) => Promise<void> | void;
  /** How many rows a draft would return (count only). Without it N shows "…" for a changed draft. */
  countFor?: (draft: MasterFilterValue) => Promise<number> | number;
  groups: MasterFilterGroup[];
  quick?: MasterQuickFilter[];
  /** Text shown while nothing is picked. */
  emptyText?: string;
}) {
  const { open, onClose, applied, onApply, countFor } = props;
  const dialogRef = useRef<HTMLElement>(null);

  // The draft starts from what is applied each time the drawer opens.
  const [draft, setDraft] = useState<MasterFilterValue>(applied);
  useEffect(() => {
    if (open) { setDraft(applied); dialogRef.current?.focus(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const valuesOf = (k: string) => draft[k] ?? [];
  const setField = (k: string, v: string[]) => setDraft(d => ({ ...d, [k]: v }));
  const toggleValue = (k: string, v: string) => setDraft(d => {
    const cur = d[k] ?? [];
    return { ...d, [k]: cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v] };
  });
  const clearDraft = () => setDraft(Object.fromEntries(keysOf(draft, applied).map(k => [k, [] as string[]])));
  const draftCount = Object.values(draft).reduce((n, v) => n + v.length, 0);

  // "N of M" for the draft: the list's own count while the draft equals what is applied, otherwise a
  // count-only request (debounced; a newer one wins).
  const same = sameValue(draft, applied);
  const [matchN, setMatchN] = useState<number | null>(null);
  const draftSig = JSON.stringify(draft);
  useEffect(() => {
    if (!open || same || !countFor) { setMatchN(null); return; }
    let live = true;
    setMatchN(null);
    const t = window.setTimeout(() => {
      Promise.resolve(countFor(draft)).then(n => { if (live) setMatchN(n); }).catch(() => {});
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, same, draftSig]);
  const shownN = same ? props.resultCount : matchN;

  // Show Results shows "Applying…" until the filtered list has loaded, then closes; x waits meanwhile.
  const [applying, setApplying] = useState(false);
  const cancel = useCallback(() => { if (!applying) onClose(); }, [onClose, applying]);
  const showResults = async () => {
    if (same) { onClose(); return; }
    if (applying) return;
    setApplying(true);
    try { await onApply(draft); }
    finally { setApplying(false); onClose(); }
  };

  // The page behind stays still while the drawer is open (html too: a body-only lock still scrolls).
  useEffect(() => {
    if (!open) return;
    const b = document.body.style.overflow, h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);

  // One open dropdown at a time; a click anywhere else in the drawer closes it.
  const [panel, setPanel] = useState<string | null>(null);
  useEffect(() => { if (!open) setPanel(null); }, [open]);
  const togglePanel = (k: string) => setPanel(p => (p === k ? null : k));

  const fields = props.groups.flatMap(g => g.fields);
  const labelOf = (f: MasterFilterField, v: string) => f.options.find(o => o.value === v)?.label ?? v;
  const chips: Chip[] = fields.flatMap(f => valuesOf(f.key).map(v => ({
    id: `${f.key}:${v}`, group: f.label, label: labelOf(f, v), onRemove: () => toggleValue(f.key, v),
  })));
  const quick = props.quick ?? [];
  const quickVals = (p: MasterQuickFilter) => p.values ?? (p.value != null ? [p.value] : []);
  const quickOn = (p: MasterQuickFilter) => { const v = quickVals(p); return v.length > 0 && v.every(x => valuesOf(p.field).includes(x)); };
  const toggleQuick = (p: MasterQuickFilter) => {
    const v = quickVals(p);
    setDraft(d => {
      const cur = d[p.field] ?? [];
      return { ...d, [p.field]: quickOn(p) ? cur.filter(x => !v.includes(x)) : [...new Set([...cur, ...v])] };
    });
  };
  const quickAct = quick.some(quickOn);

  return createPortal((
    <>
      <div className={`mk-fx-overlay${open ? ' open' : ''}`} onClick={() => setPanel(null)} aria-hidden={!open} />
      <aside className={`mk-fx-drawer${open ? ' open' : ''}`} role="dialog" aria-modal="true" aria-label={props.title}
        aria-hidden={!open} ref={dialogRef} tabIndex={-1} onClick={() => setPanel(null)}>
        <div className="mk-fx-head">
          <span className="mk-fx-head-icon" aria-hidden>{fxSvg(FUNNEL, 18)}</span>
          <div className="mk-fx-head-titles">
            <div className="mk-fx-head-title">{props.title}</div>
            <div className="mk-fx-head-sub">
              {draftCount ? `${draftCount} filter${draftCount === 1 ? '' : 's'} applied` : 'No filters applied'}
              {' · '}{shownN ?? '…'} of {props.total} {props.scopeLabel.toLowerCase()}
            </div>
          </div>
          <button type="button" className="mk-fx-clear-all" onClick={clearDraft} disabled={!draftCount}>Clear All</button>
          <button type="button" className="mk-fx-icon-btn close" onClick={cancel} aria-label="Close filters" disabled={applying}>{fxSvg(X, 16)}</button>
        </div>

        <AppliedStrip
          chips={chips}
          drawerOpen={open}
          emptyText={props.emptyText ?? 'Pick options below, then click Show Results to apply them.'}
          popupSub={props.scopeLabel}
          onClearAll={clearDraft}
        />

        <div className="mk-fx-body">
          {quick.length > 0 && (
            <section className={`mk-fx-grp${quickAct ? ' is-act' : ''}`}>
              <GroupHead title="Quick Filters" sub="One-tap presets for the most common views" icon={BOLT} />
              <div className="mk-fx-qgrid">
                {quick.map(p => (
                  <QuickTile key={p.key} title={p.title} sub={p.sub} icon={p.icon} count={p.count} frozen={p.frozen}
                    on={quickOn(p)} onClick={() => toggleQuick(p)} />
                ))}
              </div>
            </section>
          )}

          {props.groups.map(g => {
            const nSel = g.fields.reduce((t, f) => t + valuesOf(f.key).length, 0);
            return (
              <section key={g.key} className={`mk-fx-grp${nSel ? ' is-act' : ''}`}>
                <GroupHead title={g.title} sub={g.sub} icon={g.icon} count={nSel} />
                <div className="mk-fx-grid">
                  {g.fields.map(f => f.frozen
                    ? <FrozenField key={f.key} label={f.label} icon={f.icon} wide={f.wide} />
                    : (
                      <MultiField
                        key={f.key}
                        field={f}
                        selected={valuesOf(f.key)}
                        open={panel === f.key}
                        onToggle={() => togglePanel(f.key)}
                        onClose={() => setPanel(null)}
                        onSet={v => setField(f.key, v)}
                      />
                    ))}
                </div>
              </section>
            );
          })}
        </div>

        <div className="mk-fx-footer">
          <button type="button" className="mk-fx-fbtn ghost" onClick={clearDraft} disabled={!draftCount || applying}>
            {fxSvg(<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>, 14)}
            Reset
          </button>
          <button type="button" className="mk-fx-fbtn primary" onClick={() => void showResults()} disabled={applying} aria-busy={applying || undefined}>
            {fxSvg(CHECK, 14)}
            {applying ? 'Applying…' : <>Show Results <span className="mk-fx-fbtn-cnt">({shownN ?? '…'})</span></>}
          </button>
        </div>
      </aside>
    </>
  ), document.body);
}
