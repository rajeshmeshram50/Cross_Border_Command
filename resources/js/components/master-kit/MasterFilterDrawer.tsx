import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Tooltip from '../ui/Tooltip';
import TableFooter from '../ui/TableFooter';
import { MasterIcon } from './MasterIcon';
import { MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterPopupTable } from './MasterPopup';
import { MkActions, MkSr } from './MasterCells';
import './MasterFilterDrawer.css';

const TRASH = <><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></>;

export type MasterFilterValue = Record<string, string[]>;
export type MasterFilterOption = {
  value: string; label: string;
  dot?: string;
  seg?: { code?: string; reg?: 'hi' | 'lo'; cc?: string };
  tip?: string;
  mono?: boolean;
  count?: number;
  node?: ReactNode;
  card?: boolean;
  find?: string;
};
export type MasterFilterField = {
  key: string; label: string; icon: ReactNode; options: MasterFilterOption[];
  placeholder?: string;
  wide?: boolean;
  noSearch?: boolean;
  alwaysSearch?: boolean;
  steady?: boolean;
  skeleton?: 'text' | 'code' | 'card';
  loading?: boolean;
  menuMinWidth?: number;
  empty?: string;
  frozen?: boolean;
  extra?: (draft: MasterFilterValue, set: (key: string, values: string[]) => void) => ReactNode;
  below?: (draft: MasterFilterValue, set: (key: string, values: string[]) => void) => ReactNode;
  labelFor?: (value: string, draft: MasterFilterValue) => string | undefined;
};
export type MasterFilterGroup = { key: string; title: string; sub: string; icon: ReactNode; fields: MasterFilterField[] };
export type MasterQuickFilter = { key: string; title: string; sub: string; icon: ReactNode; field: string; value?: string; values?: string[]; frozen?: boolean; loading?: boolean; chip?: { group: string; label: string } };

const fxSvg = (path: ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{path}</svg>
);
const LOCK = <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>;
const FUNNEL = <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />;
const BOLT = <polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />;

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

function QuickTile(props: { title: string; sub: string; icon: ReactNode; on?: boolean; frozen?: boolean; loading?: boolean; onClick?: () => void }) {
  if (props.loading) {
    return (
      <button type="button" className="mk-fx-qt is-loading" disabled aria-busy="true" aria-label={props.title}>
        <span className="mk-fx-shim mk-fx-shim-ico" />
        <span className="mk-fx-qt__t"><span className="mk-fx-shim mk-fx-shim-line" style={{ width: '52%', height: 11 }} /><span className="mk-fx-shim mk-fx-shim-line" style={{ width: '70%', height: 9, marginTop: 5 }} /></span>
      </button>
    );
  }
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
      {props.frozen
        ? <span className="mk-fx-qt__lock">{fxSvg(LOCK, 11)}</span>
        : <span className="mk-fx-qt__ck">{MasterIcon.check(10, 2.1)}</span>}
    </button>
  );
}

type Chip = { id: string; group: string; label: string; onRemove: () => void };
const APPLIED_SHOWN = 2;
const APPLIED_PAGE_SIZE = 5;

function AppliedStrip(props: { chips: Chip[]; drawerOpen: boolean; emptyText: string; popupSub: string; onClearAll: () => void; popupClassName?: string; clearLink?: boolean }) {
  const [popOpen, setPopOpen] = useState(false);
  const [page, setPage] = useState(1);
  const { chips } = props;
  useEffect(() => { if (!props.drawerOpen || chips.length === 0) setPopOpen(false); }, [props.drawerOpen, chips.length]);
  const pageSafe = Math.min(page, Math.max(1, Math.ceil(chips.length / APPLIED_PAGE_SIZE)));
  const start = (pageSafe - 1) * APPLIED_PAGE_SIZE;
  return (
    <div className="mk-fx-applied">
      {chips.length === 0 ? (
        <div className="mk-fx-applied__empty">
          {fxSvg(<><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>, 13)}
          {props.emptyText}
        </div>
      ) : (
        <>
          <div className="mk-fx-applied__hd"><b>Applied Filters</b>{props.clearLink && <button type="button" className="mk-fx-applied__clear" onClick={props.onClearAll}>Clear all</button>}</div>
          <div className="mk-fx-applied__list">
            {chips.slice(0, APPLIED_SHOWN).map(t => (
              <Tooltip key={t.id} label={`${t.group}: ${t.label}`} zIndex={2000010}>
                <span className="mk-fx-tag">
                  <i>{t.group}:</i>
                  <span className="mk-fx-tag__v">{t.label}</span>
                  <button type="button" onClick={e => { e.stopPropagation(); t.onRemove(); }} aria-label={`Remove ${t.group} ${t.label}`}>{MasterIcon.x(9, 2.1)}</button>
                </span>
              </Tooltip>
            ))}
            {chips.length > APPLIED_SHOWN && (
              <button type="button" className="mk-fx-applied__more" onClick={e => { e.stopPropagation(); setPage(1); setPopOpen(true); }}>
                +{chips.length - APPLIED_SHOWN} more
              </button>
            )}
          </div>
        </>
      )}

      {popOpen && chips.length > 0 && (
        <MasterPopup size="medium" width={720} zIndex={2000020}
          className={`mk-afp${props.popupClassName ? ` ${props.popupClassName}` : ''}`}
          icon={fxSvg(FUNNEL, 20)}
          title="Applied Filters"
          sub={`${props.popupSub} — ${chips.length} filter${chips.length === 1 ? '' : 's'} applied`}
          onClose={() => setPopOpen(false)}
          footerStart={<MasterPopupNote icon={MasterIcon.info()}>Removing a filter updates the list right away</MasterPopupNote>}
          footer={<>
            <MasterPopupButton className="mk-afp-clear" onClick={() => { props.onClearAll(); setPopOpen(false); }}>Clear all</MasterPopupButton>
            <MasterPopupButton primary onClick={() => setPopOpen(false)}>Close</MasterPopupButton>
          </>}
        >
          <MasterPopupCard icon={fxSvg(FUNNEL, 14)} title="Applied Filters" count={chips.length}>
            <MasterPopupTable alignLeft
              head={['Sr. No', 'Filter Fields', 'Value', 'Action']}
              rows={chips.slice(start, start + APPLIED_PAGE_SIZE).map((t, i) => [
                <MkSr n={start + i + 1} />,
                <b className="mk-afp-f">{t.group}</b>,
                /* Tooltips are raised above this popup (it sits over the filter drawer), so the kit pill and button
                   classes are used here with their own Tooltip rather than MkClip / MkAction. */
                <Tooltip label={t.label} zIndex={2000030}><span className="mk-pill is-teal mk-afp-v"><span>{t.label}</span></span></Tooltip>,
                <MkActions>
                  <Tooltip label={`Remove ${t.group}: ${t.label}`} zIndex={2000030}>
                    <button type="button" className="mk-act mk-act--soft" onClick={t.onRemove} aria-label={`Remove ${t.group} ${t.label}`}>{fxSvg(TRASH, 15)}</button>
                  </Tooltip>
                </MkActions>,
              ])}
            />
            <TableFooter plain total={chips.length} page={pageSafe} pageSize={APPLIED_PAGE_SIZE} onPage={setPage} unit={chips.length === 1 ? 'filter' : 'filters'} />
          </MasterPopupCard>
        </MasterPopup>
      )}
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

function OptRow(props: { opt: MasterFilterOption; on: boolean; onToggle: () => void }) {
  const { opt } = props;
  const seg = opt.seg;
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setCut(el.scrollWidth > el.clientWidth + 1);
  }, [opt.label]);
  if (seg?.cc) {
    return (
      <Tooltip label={opt.tip ?? opt.label} disabled={!opt.tip && !cut} zIndex={2000010}>
        <button type="button" className={`mk-fx-opt mk-fx-sg2${props.on ? ' is-on' : ''}`} onClick={props.onToggle}>
          <span className="mk-fx-box">{props.on && MasterIcon.check(10, 2.1)}</span>
          <span className="mk-fx-sg2__t">
            <span className="mk-fx-sg2__r1">
              <b ref={ref}>{opt.label}</b>
              {seg.code && <em>{seg.code}</em>}
            </span>
            <small>
              {seg.reg && <><i className={`is-${seg.reg}`} />{seg.reg === 'hi' ? 'High' : 'Low'} Regulatory<span className="mk-fx-sg2__sep" /></>}
              Customer ≠ Consignee: {seg.cc}
            </small>
          </span>
        </button>
      </Tooltip>
    );
  }
  return (
    <Tooltip label={opt.tip ?? opt.label} disabled={!opt.tip && !cut} zIndex={2000010}>
      <button type="button" className={`mk-fx-opt${props.on ? ' is-on' : ''}${seg ? ' mk-fx-sg' : ''}${opt.card ? ' is-card' : ''}`} onClick={props.onToggle}>
        <span className="mk-fx-box">{props.on && MasterIcon.check(10, 2.1)}</span>
        {seg && <span className="mk-fx-sg__id">{seg.code ?? ''}</span>}
        {opt.dot && <i className="mk-fx-dot" style={{ background: opt.dot }} />}
        <span ref={ref} className={`mk-fx-opt__t${opt.mono ? ' is-mono' : ''}${opt.node ? ' has-node' : ''}`}>{opt.node ?? opt.label}</span>
        {seg && (seg.reg
          ? <span className={`mk-fx-sg__reg is-${seg.reg}`}><i />{seg.reg === 'hi' ? 'High' : 'Low'} Regulatory</span>
          : <span />)}
        {opt.count != null && <span className="mk-fx-opt__n">{opt.count}</span>}
      </button>
    </Tooltip>
  );
}

function OptSkeleton({ kind, i }: { kind?: 'text' | 'code' | 'card'; i: number }) {
  const width = `${[72, 54, 64, 46, 68, 58, 50][i]}%`;
  if (kind === 'card') {
    return (
      <div className="mk-fx-opt is-card mk-fx-opt--shim" aria-hidden>
        <span className="mk-fx-shim mk-fx-shim-box" />
        <span className="mk-fx-shim mk-fx-shim-ico" />
        <span className="mk-fx-qt__t">
          <span className="mk-fx-shim-row"><span className="mk-fx-shim mk-fx-shim-code" style={{ width: 46 }} /><span className="mk-fx-shim mk-fx-shim-line" style={{ width: `${[34, 46, 38, 30][i % 4]}%` }} /></span>
          <span className="mk-fx-shim mk-fx-shim-line" style={{ width: `${[52, 62, 48, 56][i % 4]}%`, height: 9, marginTop: 4 }} />
        </span>
      </div>
    );
  }
  return (
    <div className="mk-fx-opt mk-fx-opt--shim" aria-hidden>
      <span className="mk-fx-shim mk-fx-shim-box" />
      {kind === 'code' && <span className="mk-fx-shim mk-fx-shim-code" />}
      <span className="mk-fx-shim mk-fx-shim-line" style={{ width: kind === 'code' ? `${[22, 16, 26, 18, 30, 20, 24][i]}%` : width }} />
    </div>
  );
}

function MultiField(props: {
  field: MasterFilterField; selected: string[]; open: boolean;
  onToggle: () => void; onClose: () => void; onSet: (v: string[]) => void;
  draft: MasterFilterValue; setKey: (key: string, values: string[]) => void;
}) {
  const { selected, draft } = props;
  const field = props.field.labelFor
    ? { ...props.field, options: props.field.options.map(o => ({ ...o, label: props.field.labelFor!(o.value, draft) ?? o.label })) }
    : props.field;
  const [q, setQ] = useState('');
  useEffect(() => { if (!props.open) setQ(''); }, [props.open]);

  const menuRef = useRef<HTMLDivElement>(null);
  const [alignRight, setAlignRight] = useState(false);
  const [upBottom, setUpBottom] = useState<number | null>(null);
  const [maxH, setMaxH] = useState<number | null>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  useLayoutEffect(() => {
    if (!props.open) { setAlignRight(false); setUpBottom(null); setMaxH(null); return; }
    const m = menuRef.current;
    if (!m) return;
    const body = m.closest('.mk-fx-body, .mk-form-bd');
    const box = body?.getBoundingClientRect();
    const menu = m.getBoundingClientRect();
    if (box && menu.right > box.right - 8) setAlignRight(true);
    const dd = m.parentElement;
    const trig = dd?.querySelector<HTMLElement>('.mk-fx-trig');
    const fieldBox = trig?.getBoundingClientRect();
    const up = !!(box && fieldBox && dd && trig && menu.bottom > box.bottom - 8 && fieldBox.top - box.top > box.bottom - fieldBox.bottom);
    setUpBottom(up && dd && trig ? dd.offsetHeight - trig.offsetTop + 6 : null);
    const room = up && box && fieldBox ? Math.floor(fieldBox.top - box.top - 14) : 0;
    setMaxH(up && room < menu.height ? Math.max(room, 160) : null);
    if (field.steady && (!field.loading || field.skeleton)) m.style.minHeight = `${up && room < menu.height ? Math.max(room, 160) : menu.height}px`;
    if (!up) m.scrollIntoView({ block: 'nearest' });
    if (!body) return;
    let settled = 0;
    const onScroll = () => { if (Math.abs(body.scrollTop - settled) > 2) onCloseRef.current(); };
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        settled = body.scrollTop;
        body.addEventListener('scroll', onScroll, { passive: true });
      });
    });
    return () => { cancelAnimationFrame(raf); body.removeEventListener('scroll', onScroll); };
  }, [props.open]);

  const needle = q.trim().toLowerCase();
  const shown = needle
    ? field.options.filter(o => o.label.toLowerCase().includes(needle) || o.value.toLowerCase().includes(needle) || !!o.seg?.code?.toLowerCase().includes(needle) || !!o.find?.toLowerCase().includes(needle))
    : field.options;
  const labelOf = (v: string) => field.options.find(o => o.value === v)?.label ?? v;
  const toggleOpt = (v: string) => props.onSet(selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]);
  const n = selected.length;
  const below = field.below?.(draft, props.setKey);

  return (
    <>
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
        <span className="mk-fx-chev">{MasterIcon.chevronDown(12, 2.1)}</span>
      </button>
      {props.open && (
        <div
          ref={menuRef} className={`mk-fx-menu${alignRight ? ' is-right' : ''}${upBottom != null ? ' is-up' : ''}`} onClick={e => e.stopPropagation()}
          style={{
            ...(field.menuMinWidth ? { width: `max(100%, ${field.menuMinWidth}px)` } : {}),
            ...(upBottom != null ? { bottom: upBottom } : {}),
            ...(maxH != null ? { maxHeight: maxH } : {}),
          }}
        >
          {field.skeleton && field.loading && field.options.length === 0 && (
            <div className="mk-fx-menu__search" aria-hidden>
              {fxSvg(<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>, 13)}
              <span className="mk-fx-shim mk-fx-shim-line" style={{ width: 64 }} />
            </div>
          )}
          {!field.noSearch && (field.alwaysSearch || field.options.length > 5) && (
            <div className="mk-fx-menu__search">
              {fxSvg(<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>, 13)}
              <input type="text" placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} autoFocus />
            </div>
          )}
          <div className="mk-fx-menu__list" aria-busy={field.loading || undefined}>
            {field.loading && field.options.length === 0
              ? field.skeleton ? Array.from({ length: field.skeleton === 'card' ? 4 : field.skeleton === 'code' ? 7 : 6 }, (_, i) => <OptSkeleton key={i} kind={field.skeleton} i={i} />)
              : Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="mk-fx-opt mk-fx-opt--shim" aria-hidden>
                  <span className="mk-fx-shim mk-fx-shim-box" />
                  <span className="mk-fx-shim mk-fx-shim-line" style={{ width: `${[72, 54, 64, 46, 68, 58][i]}%` }} />
                </div>
              ))
              : shown.length === 0
                ? <div className="mk-fx-menu__empty">{field.options.length === 0 ? (field.empty ?? 'No options available') : 'No matches'}</div>
                : shown.map(o => <OptRow key={o.value} opt={o} on={selected.includes(o.value)} onToggle={() => toggleOpt(o.value)} />)}
            {field.extra?.(draft, props.setKey)}
          </div>
          <div className="mk-fx-menu__ft">
            <button type="button" className="mk-fx-fb is-soft" disabled={field.loading && field.options.length === 0} onClick={() => props.onSet(Array.from(new Set([...selected, ...shown.map(o => o.value)])))}>
              {fxSvg(<><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>, 12)}Select All
            </button>
            <button type="button" className={`mk-fx-fb is-ghost${n ? '' : ' mk-btn-off'}`} disabled={!n} onClick={() => props.onSet([])}>
              {fxSvg(<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>, 12)}Clear
            </button>
            <button type="button" className="mk-fx-fb is-pri" onClick={props.onClose}>{MasterIcon.check(12, 2.1)}Done</button>
          </div>
        </div>
      )}
    </div>
    {below && <div className="mk-fx-below">{below}</div>}
    </>
  );
}

export { MultiField as MasterFilterMultiField, AppliedStrip as MasterFilterAppliedStrip };

const keysOf = (...vals: MasterFilterValue[]) => [...new Set(vals.flatMap(v => Object.keys(v)))];
const sameValue = (a: MasterFilterValue, b: MasterFilterValue) =>
  keysOf(a, b).every(k => (a[k] ?? []).join('\u0001') === (b[k] ?? []).join('\u0001'));

export function MasterFilterDrawer(props: {
  open: boolean;
  hideClosed?: boolean;
  onClose: () => void;
  title: string;
  scopeLabel: string;
  total: number;
  applied: MasterFilterValue;
  resultCount: number;
  onApply: (draft: MasterFilterValue) => Promise<void> | void;
  countFor?: (draft: MasterFilterValue) => Promise<number> | number;
  groups: MasterFilterGroup[];
  quick?: MasterQuickFilter[];
  emptyText?: string;
  resultsCount?: boolean;
  clearLink?: boolean;
  dotRing?: boolean;
}) {
  const { open, onClose, applied, onApply, countFor } = props;
  const dialogRef = useRef<HTMLElement>(null);

  const [draft, setDraft] = useState<MasterFilterValue>(applied);
  useEffect(() => {
    if (open) { setDraft(applied); dialogRef.current?.focus(); }
  }, [open]);
  const valuesOf = (k: string) => draft[k] ?? [];
  const setField = (k: string, v: string[]) => setDraft(d => ({ ...d, [k]: v }));
  const toggleValue = (k: string, v: string) => setDraft(d => {
    const cur = d[k] ?? [];
    return { ...d, [k]: cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v] };
  });
  const clearDraft = () => setDraft(Object.fromEntries(keysOf(draft, applied).map(k => [k, [] as string[]])));

  const same = sameValue(draft, applied);
  const [matchN, setMatchN] = useState<number | null>(null);
  const draftSig = JSON.stringify(draft);
  useEffect(() => {
    if (!open || same || !countFor) { setMatchN(null); return; }
    let live = true;
    setMatchN(null);
    const t = window.setTimeout(() => {
      Promise.resolve(countFor(draft)).then(n => { if (live) setMatchN(n); }).catch(() => { if (live) setMatchN(-1); });
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [open, same, draftSig]);
  const shownN = same ? props.resultCount : matchN === -1 ? '—' : matchN;

  const [applying, setApplying] = useState(false);
  const cancel = useCallback(() => { if (!applying) onClose(); }, [onClose, applying]);
  const showResults = async () => {
    if (same) { onClose(); return; }
    if (applying) return;
    setApplying(true);
    try { await onApply(draft); }
    finally { setApplying(false); onClose(); }
  };

  useEffect(() => {
    if (!open) return;
    const b = document.body.style.overflow, h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);

  const [panel, setPanel] = useState<string | null>(null);
  useEffect(() => { if (!open) setPanel(null); }, [open]);
  const togglePanel = (k: string) => setPanel(p => (p === k ? null : k));

  const fields = props.groups.flatMap(g => g.fields);
  const labelOf = (f: MasterFilterField, v: string) => f.labelFor?.(v, draft) ?? f.options.find(o => o.value === v)?.label ?? v;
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
  const quickOnly = quick.filter(p => !p.frozen && quickOn(p) && !fields.some(f => f.key === p.field));
  const chips: Chip[] = [
    ...quickOnly.map(p => ({ id: `quick:${p.key}`, group: p.chip?.group ?? 'Quick Filter', label: p.chip?.label ?? p.title, onRemove: () => toggleQuick(p) })),
    ...fields.flatMap(f => valuesOf(f.key).map(v => ({
      id: `${f.key}:${v}`, group: f.label, label: labelOf(f, v), onRemove: () => toggleValue(f.key, v),
    }))),
  ];
  const draftCount = chips.length;

  return createPortal((
    <>
      <div className={`mk-fx-overlay${open ? ' open' : ''}`} onClick={() => setPanel(null)} aria-hidden={!open} />
      <aside className={`mk-fx-drawer${open ? ' open' : ''}${props.hideClosed ? ' hide-closed' : ''}${props.dotRing ? ' has-dot-ring' : ''}`} role="dialog" aria-modal="true" aria-label={props.title}
        aria-hidden={!open} ref={dialogRef} tabIndex={-1} onClick={() => setPanel(null)}>
        <div className="mk-fx-head">
          <span className="mk-fx-head-icon" aria-hidden>{fxSvg(FUNNEL, 18)}</span>
          <div className="mk-fx-head-titles">
            <div className="mk-fx-head-title">{props.title}</div>
            <div className="mk-fx-head-sub">
              {draftCount ? `${draftCount} filter${draftCount === 1 ? '' : 's'} applied` : 'No filters applied'}
              {' · '}{countFor ? <>{shownN ?? '…'} of </> : null}{props.total} {props.scopeLabel.toLowerCase()}
            </div>
          </div>
          <button type="button" className="mk-fx-clear-all" onClick={clearDraft} disabled={!draftCount}>Clear All</button>
          <button type="button" className="mk-fx-icon-btn close" onClick={cancel} aria-label="Close filters" disabled={applying}>{MasterIcon.x(16, 2.1)}</button>
        </div>

        <AppliedStrip
          chips={chips}
          drawerOpen={open}
          emptyText={props.emptyText ?? 'Pick options below, then click Show Results to apply them.'}
          popupSub={props.scopeLabel}
          onClearAll={clearDraft}
          clearLink={props.clearLink}
        />

        <div className="mk-fx-body">
          {quick.length > 0 && (
            <section className={`mk-fx-grp${quickAct ? ' is-act' : ''}`}>
              <GroupHead title="Quick Filters" sub="One-tap presets for the most common views" icon={BOLT} />
              <div className="mk-fx-qgrid">
                {quick.map(p => (
                  <QuickTile key={p.key} title={p.title} sub={p.sub} icon={p.icon} frozen={p.frozen} loading={p.loading}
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
                        draft={draft}
                        setKey={setField}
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
            {MasterIcon.check(14, 2.1)}
            {applying ? 'Applying…' : 'Show Results'}
            {props.resultsCount && !applying && <span>({shownN ?? '…'})</span>}
          </button>
        </div>
      </aside>
    </>
  ), document.body);
}
