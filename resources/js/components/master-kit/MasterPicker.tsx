/**
 * MasterPicker: rich multi-select for "pick records" fields. Picks show as chips in the box and as a
 * removable list under it; the dropdown is portalled to <body>. Escape or an outside click closes it.
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterIcon } from './MasterIcon';
import { MkPill } from './MasterCells';
import { MasterHeaderButton } from './MasterHeader';
import './tokens.css';
import './MasterPicker.css';

export type MasterPickOption = {
  value: string;
  title: string;
  /** Avatar letters; defaults to the first letters of the title. */
  initials?: string;
  /** Shown in the avatar instead of the initials. */
  icon?: ReactNode;
  /** Sub-heading the row is listed under; rows of one group must follow each other. */
  group?: string;
  groupIcon?: ReactNode;
  code?: string;
  /** Second, softer ID after the code. */
  code2?: string;
  /** Second line under the title in a single-select field once this option is picked. */
  sub?: string | null;
  /** Own line between the title and the detail line in the dropdown list. */
  desc?: string | null;
  /** Pill after the code; amber = warning. */
  tag?: { label: string; icon?: ReactNode; title?: string; tone?: 'amber' };
  /** Detail line items; empty ones are skipped. */
  meta?: { icon?: ReactNode; text?: string | null; value?: { text: string; ok?: boolean } }[];
  status?: { label: string; ok: boolean };
  /** Extra words the search should match. */
  keywords?: string;
  /** Shown at the right end of the row in the dropdown (e.g. a status pill). */
  end?: ReactNode;
  /** Greyed out and not pickable (e.g. an inactive master value), with this reason as the row tooltip.
      A picked one stays listed and can still be removed. */
  off?: string;
};

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');
const svg = (children: ReactNode, sw = 2.2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const CHEV = MasterIcon.chevronDown(null, 2.2);
const SEARCH = svg(<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>);
const CHECK = MasterIcon.check(null);
const X = MasterIcon.x(null);
const CLEAR_X = MasterIcon.x(null, 2.6);
const CHIPS_SHOWN = 3;

const initialsOf = (o: MasterPickOption) => o.initials
  ?? (o.title.split(/\s+/).filter(w => /\w/.test(w)).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?');

function Title({ o, softCode, children }: { o: MasterPickOption; softCode?: boolean; children?: ReactNode }) {
  return (
    <span className="mk-pick__t">
      <b title={o.title}>{o.title}</b>
      {o.code && <span className={cx('mk-pick__code', softCode && 'is-soft')}>{o.code}</span>}
      {o.code2 && <span className="mk-pick__code is-soft">{o.code2}</span>}
      {/* Same badge as the tables (MkPill): a dot, or the tag's own icon. */}
      {o.tag && <MkPill tone={o.tag.tone ?? 'teal'} dot={!o.tag.icon} icon={o.tag.icon} title={o.tag.title}>{o.tag.label}</MkPill>}
      {children}
    </span>
  );
}

function Meta({ o }: { o: MasterPickOption }) {
  const items = (o.meta ?? []).filter(m => m.text);
  if (!items.length) return null;
  return (
    <span className="mk-pick__m">
      {items.map((m, i) => (
        <Fragment key={i}>
          {i > 0 && <i />}
          <span>{m.icon}{m.text}{m.value && <strong className={m.value.ok ? 'is-ok' : undefined}>{m.value.text}</strong>}</span>
        </Fragment>
      ))}
    </span>
  );
}

function Status({ o }: { o: MasterPickOption }) {
  return o.status ? <span className={cx('mk-pick__st', !o.status.ok && 'is-no')}><i />{o.status.label}</span> : null;
}

/** "shipment" → "shipments", "category" → "categories"; a word already plural stays. */
const pluralOf = (noun: string) => (/s$/.test(noun) ? noun : /[^aeiou]y$/.test(noun) ? `${noun.slice(0, -1)}ies` : `${noun}s`);

export function MasterPicker({ options, selected, onChange, placeholder, groupTitle, searchPlaceholder, loading, disabled, emptyHint, emptyIcon, noun = 'item', onSearch, total, onMore, menuMinWidth, chipIcon, chipOwnIcon, showCount, single, softCode, flat, footer, snug, hideCount, groupIcon, rowStatus, keys, rows, menuClassName, pageSize, showIcon, searchCount, menuStart, searchable = true, rowIcon = true, showEnd, tick, groupHint, chipCode, locked, record, codeFirst, view }: {
  /** Single pick: what the box shows for the picked option, e.g. the table's own MkItem; the box then has no frame. */
  view?: ReactNode;
  /** Single pick: the code comes before the name in the box. */
  codeFirst?: boolean;
  /** Single pick of a record: rows start with a radio and the IDs; the picked one is a chip with its `sub` beside it. */
  record?: boolean;
  /** Multi-select: show each option's code after its name in the selected chips (e.g. the employee code). */
  chipCode?: boolean;
  /** Small grey note at the right of the list heading, e.g. what the row details are ("Department · Designation · Role"). */
  groupHint?: ReactNode;
  options: MasterPickOption[];
  selected: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  /** Sticky heading of the list. */
  groupTitle: string;
  searchPlaceholder?: string;
  loading?: boolean;
  disabled?: boolean;
  /** Empty-preview text under the box; omit to hide the preview. */
  emptyHint?: ReactNode;
  emptyIcon?: ReactNode;
  /** Singular noun for the "N … selected" text. */
  noun?: string;
  /** Server search: gets the typed text, and `options` are already the matches (no filtering here). */
  onSearch?: (q: string) => void;
  /** With onSearch: how many records match in all (options may hold only the first page). */
  total?: number | null;
  /** With onSearch and total: load the next server page when the list is scrolled to its end. */
  onMore?: () => void;
  /** Lets the menu be wider than the box; it then lines up with the box's right edge. */
  menuMinWidth?: number;
  /** Chips show this icon and a lighter pill instead of the initials avatar. */
  chipIcon?: ReactNode;
  /** Chips show each option's own icon (e.g. a product photo) instead of its initials. */
  chipOwnIcon?: boolean;
  /** "N selected" pill before the chevron. */
  showCount?: boolean;
  /** One pick only: choosing a row replaces the pick and closes the menu. */
  single?: boolean;
  /** Multi-select rows without the checkbox: a picked row shows the tick on the right instead. */
  tick?: boolean;
  /** Single pick: the picked option's icon is shown in a teal tile before its title. */
  showIcon?: boolean;
  /** Code pills in the dropdown rows use the light outlined style instead of the filled one. */
  softCode?: boolean;
  /** Rows without their own outline; the picked row is tinted and ends with a round tick. */
  flat?: boolean;
  /** Multi-select: a bar under the list with the picked count, Clear and Done, in place of Select all. */
  footer?: boolean;
  /** 8px between the search box and the list heading instead of the roomier default. */
  snug?: boolean;
  /** Leaves the number out of the list heading. */
  hideCount?: boolean;
  /** Icon before the list heading. */
  groupIcon?: ReactNode;
  /** List rows show the option's status pill at the right. */
  rowStatus?: boolean;
  /** Arrow keys move through the list, Enter picks. */
  keys?: boolean;
  /** The list shows this many rows, then scrolls; it opens downwards while 1½ rows fit below. */
  rows?: number;
  /** Extra class on the dropdown menu, which is rendered outside the form. */
  menuClassName?: string;
  /** The list shows this many rows first and adds as many again each time it is scrolled to its end. */
  pageSize?: number;
  /** The match count sits in a pill beside the search box, in place of the list heading. */
  searchCount?: boolean;
  /** A wider menu lines up with the box's left edge instead, unless it would then cross the popup's or the screen's right edge. */
  menuStart?: boolean;
  /** Show the search box at the top of the list (default true); turn off for a short fixed list. */
  searchable?: boolean;
  /** Show the icon (or initials) tile at the start of each list row (default true). */
  rowIcon?: boolean;
  /** Single pick: the picked option's `end` (e.g. a type pill) is shown in the box too. */
  showEnd?: boolean;
  /** Fixes the selection: no dropdown, no Clear all, no remove; this text shows (with a lock) in the list header. Needs emptyHint for the list. */
  locked?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<CSSProperties>({});
  const [listH, setListH] = useState(340);
  const [act, setAct] = useState(0);
  const trigRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const byValue = new Map(options.map(o => [o.value, o]));
  const picked = selected.map(v => byValue.get(v)).filter((o): o is MasterPickOption => !!o);
  const needle = q.trim().toLowerCase();
  const list = needle && !onSearch
    ? options.filter(o => [o.title, o.code, o.desc, o.tag?.label, o.keywords, ...(o.meta ?? []).map(m => `${m.text} ${m.value?.text ?? ''}`)].join(' ').toLowerCase().includes(needle))
    : options;
  const [shown, setShown] = useState(pageSize ?? 0);
  useEffect(() => { setShown(pageSize ?? 0); }, [q, open, pageSize]);
  useEffect(() => { if (pageSize && act >= shown) setShown(act + pageSize); }, [act, shown, pageSize]);
  const visible = pageSize ? list.slice(0, shown) : list;
  const more = !!pageSize && shown < list.length;
  const serverMore = !!onMore && !!onSearch && total != null && total > list.length;
  const allOn = list.length > 0 && list.every(o => selected.includes(o.value));
  const toggle = (v: string) => {
    if (!selected.includes(v) && options.find(o => o.value === v)?.off) return;
    if (single) { onChange(selected.length === 1 && selected[0] === v ? [] : [v]); setOpen(false); return; }
    onChange(selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]);
  };
  const toggleAll = () => onChange(allOn
    ? selected.filter(v => !list.some(o => o.value === v))
    : [...selected, ...list.filter(o => !o.off).map(o => o.value).filter(v => !selected.includes(v))]);

  // Open below the box, or above when there is more room; size the list to fit.
  const place = () => {
    const r = trigRef.current?.getBoundingClientRect();
    if (!r) return;
    const hint = footer && !single ? 60 : 0;
    const below = window.innerHeight - r.bottom - 16;
    const menu = menuRef.current;
    const gh = searchCount ? 0 : (menu?.querySelector<HTMLElement>('.mk-pick__gh')?.offsetHeight ?? 36) + 6;
    const rowH = (menu?.querySelector<HTMLElement>('.mk-pick__opt')?.offsetHeight ?? 64) + 6;
    const downRoom = below - 6 - 64 - hint;
    const up = r.top > below && (rows ? downRoom < gh + rowH * 1.5 : below < 300 + hint);
    const room = up ? r.top - 22 - 64 - hint : downRoom;
    setListH(rows
      ? Math.max(gh + rowH, Math.min(gh + rowH * rows + 14, room))
      : Math.max(160, Math.min(340, room)));
    /* Portalled to <body>, so it must sit one layer above any popup it opens from. */
    const ov = trigRef.current?.closest<HTMLElement>('.mk-pop-ov');
    const popZ = ov ? Number(getComputedStyle(ov).zIndex) || 0 : 0;
    setPos({
      ...(menuMinWidth && menuMinWidth > r.width
        ? (() => {
          const w = Math.min(menuMinWidth, window.innerWidth - 24);
          const edge = Math.min(window.innerWidth - 16, trigRef.current?.closest('.mk-pop')?.getBoundingClientRect().right ?? Infinity);
          return { left: Math.max(12, menuStart && r.left + w <= edge ? r.left : r.right - w), width: w };
        })()
        : { left: r.left, width: r.width }),
      ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
      ...(popZ >= 1120 ? { zIndex: popZ + 1 } : {}),
    });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!keys || !open) return;
    const i = list.findIndex(o => selected.includes(o.value));
    setAct(i < 0 ? 0 : i);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, q]);
  useEffect(() => {
    if (keys && open) menuRef.current?.querySelector('.mk-pick__opt.is-act')?.scrollIntoView({ block: 'nearest' });
  }, [act, open, keys]);
  const onSearchKey = (e: ReactKeyboardEvent) => {
    if (!keys || !list.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setAct(a => (a + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = list[Math.min(act, list.length - 1)];
      if (o) toggle(o.value);
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onSearch?.(q); }, [q]);
  useEffect(() => {
    if (!open) { setQ(''); return; }
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || trigRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    const onMove = (e: Event) => {
      const t = e.target;
      if (menuRef.current?.contains(t as Node)) return;
      const trig = trigRef.current;
      if (trig && t instanceof Element && t.contains(trig)) {
        const box = t.getBoundingClientRect();
        const r = trig.getBoundingClientRect();
        if (r.top < box.top || r.bottom > box.bottom) { setOpen(false); return; }
      }
      place();
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onMove, true);
    /* Picking rows grows the selected list under the field, which resizes (and re-centres) the popup: keep the menu on the field. */
    const box = trigRef.current?.closest<HTMLElement>('.mk-pop') ?? trigRef.current?.parentElement ?? null;
    let raf = 0;
    const ro = box && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); }) : null;
    if (box) ro?.observe(box);
    return () => {
      ro?.disconnect();
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open]);

  const searchBox = (
    <label className={cx('mk-pick__search', snug && 'is-snug')}>
      {SEARCH}
      <input autoFocus type="text" value={q} onChange={e => setQ(e.target.value)} onKeyDown={onSearchKey} placeholder={searchPlaceholder ?? 'Search…'} autoComplete="off" />
      {/* Clear, as in the list view search: kept in the layout (just hidden) so the box never changes width. */}
      <button type="button" className="mk-pick__clear" aria-label="Clear search" title="Clear search" hidden={!q} tabIndex={q ? 0 : -1}
        onMouseDown={e => e.preventDefault()} onClick={e => { e.preventDefault(); setQ(''); e.currentTarget.parentElement?.querySelector('input')?.focus(); }}>
        {CLEAR_X}
      </button>
    </label>
  );

  return (
    <>
      {!locked && <>
      {/* Opens while loading too: the menu says so, instead of a dead box that ignores the click. */}
      <button type="button" ref={trigRef} className={cx('mk-pick__trig', open && 'is-open', single && view != null && picked.length > 0 && 'has-view')} disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="mk-pick__val">
          {!picked.length
            ? <span className="mk-pick__ph">{loading && !options.length ? 'Loading…' : placeholder}</span>
            : single && view ? view
            : single && record ? (
              <span className="mk-pick__rec" title={[picked[0].title, picked[0].code, picked[0].code2, picked[0].sub].filter(Boolean).join(' · ')}>
                <span className="mk-pick__rec-c"><i>{initialsOf(picked[0])}</i><Title o={picked[0]} /></span>
                {picked[0].sub && <small>{picked[0].sub}</small>}
              </span>
            )
            : single ? (
              <span className={cx('mk-pick__one', !!picked[0].sub && 'has-sub', codeFirst && 'is-code1')} title={picked[0].title}>
                {showIcon && (picked[0].icon ?? chipIcon) && <span className="mk-pick__one-ic">{picked[0].icon ?? chipIcon}</span>}
                {picked[0].sub
                  ? <span className="mk-pick__one-t"><b>{picked[0].title}</b><small>{picked[0].sub}</small></span>
                  : <b>{picked[0].title}</b>}
                {picked[0].code && <span className="mk-pick__code is-soft">{picked[0].code}</span>}
                {showEnd && picked[0].end != null && <span className="mk-pick__end">{picked[0].end}</span>}
              </span>
            )
            : <>
              {picked.slice(0, CHIPS_SHOWN).map(o => (
                <span key={o.value} className={cx('mk-pick__chip', !!chipIcon && 'is-ico')} title={o.title}>
                  {chipIcon
                    ? <span className="mk-pick__chip-ic">{chipIcon}</span>
                    : <span className="mk-pick__av mk-pick__av--xs">{chipOwnIcon && o.icon != null ? o.icon : initialsOf(o)}</span>}
                  <span className="mk-pick__chip-t">{o.title}</span>
                  {chipCode && o.code && <span className="mk-pick__chip-code">{o.code}</span>}
                </span>
              ))}
              {picked.length > CHIPS_SHOWN && <span className="mk-pick__more">+{picked.length - CHIPS_SHOWN} more</span>}
            </>}
        </span>
        {showCount && picked.length > 0 && <span className="mk-pick__cnt">{picked.length} selected</span>}
        <span className="mk-pick__chev">{CHEV}</span>
      </button>
      </>}

      {emptyHint != null && (
        <div className={cx('mk-pick__prev', !!locked && 'is-locked')}>
          {!picked.length ? (
            <div className="mk-pick__empty">{emptyIcon}<span>{emptyHint}</span></div>
          ) : (
            <>
              <div className="mk-pick__sel-hd">
                <b>{picked.length} {picked.length === 1 ? noun : pluralOf(noun)} selected</b>
                {locked
                  ? <span className="mk-pick__lock">{LOCK}{locked}</span>
                  : <button type="button" className="mk-pick__clr" onClick={() => onChange([])}>Clear all</button>}
              </div>
              <div className="mk-pick__sel">
                {picked.map(o => (
                  <div key={o.value} className="mk-pick__row">
                    <span className={cx('mk-pick__av mk-pick__av--sm', o.icon != null && 'is-ico')}>{o.icon ?? initialsOf(o)}</span>
                    <div className="mk-pick__b"><Title o={o} /><Meta o={o} /></div>
                    <Status o={o} />
                    {!locked && <button type="button" className="mk-pick__rm" aria-label={`Remove ${o.title}`} onClick={() => toggle(o.value)}>{X}</button>}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {open && !locked && createPortal(
        <div ref={menuRef} className={cx('mk-pick__menu', flat && 'is-flat', record && 'is-record', menuClassName)} style={pos} role="listbox" aria-multiselectable={!single}>
          {searchable && (searchCount ? (
            <div className="mk-pick__hd">
              {searchBox}
              {!hideCount && <span className="mk-pick__hd-n">{list.length} {list.length === 1 ? noun : pluralOf(noun)}</span>}
            </div>
          ) : searchBox)}
          <div className="mk-pick__list" style={{ maxHeight: listH }}
            onScroll={more || serverMore ? (e) => {
              const el = e.currentTarget;
              if (el.scrollHeight - el.scrollTop - el.clientHeight >= 48) return;
              if (more) setShown(n => n + (pageSize ?? 0));
              else if (serverMore && !loading) onMore?.();
            } : undefined}>
            {list.length ? (
              <>
                {!searchCount && <div className={cx('mk-pick__gh', (groupIcon != null || snug) && 'is-tight')}>
                  {groupIcon != null && <span className="mk-pick__gh-ic">{groupIcon}</span>}
                  {groupTitle}{!hideCount && <span className="mk-pick__gh-n">{onSearch && total != null ? total : list.length}</span>}
                  {groupHint != null && <span className="mk-pick__gh-hint">{groupHint}</span>}
                  {!single && !footer && <button type="button" className="mk-pick__all" onClick={toggleAll}>{allOn ? 'Deselect all' : 'Select all'}</button>}
                </div>}
                {visible.map((o, i) => {
                  const on = selected.includes(o.value);
                  const head = o.group && o.group !== visible[i - 1]?.group ? (
                    <div className="mk-pick__sub">
                      {o.groupIcon}{o.group}<span className="mk-pick__sub-n">{list.filter(x => x.group === o.group).length}</span>
                    </div>
                  ) : null;
                  return (
                    <Fragment key={o.value}>
                    {head}
                    <button type="button" role="option" aria-selected={on} aria-disabled={(!!o.off && !on) || undefined} title={o.off}
                      className={cx('mk-pick__opt', on && 'is-on', o.off && 'is-off', keys && i === act && 'is-act')}
                      onClick={() => toggle(o.value)} onMouseMove={keys ? () => setAct(i) : undefined}>
                      {!single && !tick && <span className="mk-pick__box">{CHECK}</span>}
                      {record && <span className="mk-radio__dot"><i /></span>}
                      {rowIcon && <span className={cx('mk-pick__av mk-pick__av--lg', o.icon != null && 'is-ico')}>{o.icon ?? initialsOf(o)}</span>}
                      <span className="mk-pick__b"><Title o={o} softCode={softCode} />{o.desc && <span className="mk-pick__d" title={o.desc}>{o.desc}</span>}<Meta o={o} /></span>
                      {rowStatus && <Status o={o} />}
                      {o.end != null && <span className="mk-pick__end">{o.end}</span>}
                      {((flat && single) || tick) && on && <span className="mk-pick__tick">{CHECK}</span>}
                    </button>
                    </Fragment>
                  );
                })}
                {more && (
                  <button type="button" className="mk-pick__loadmore" onClick={() => setShown(n => n + (pageSize ?? 0))} aria-live="polite">
                    Showing {visible.length} of {list.length} · scroll for more
                  </button>
                )}
                {onSearch && total != null && total > list.length && (
                  serverMore
                    ? <button type="button" className="mk-pick__loadmore" disabled={loading} onClick={() => onMore?.()} aria-live="polite">
                        {loading ? `Loading more ${pluralOf(noun)}…` : `Showing ${list.length} of ${total} · scroll for more`}
                      </button>
                    : <div className="mk-pick__none">Showing {list.length} of {total} · type to narrow the list</div>
                )}
              </>
            ) : (
              <div className="mk-pick__none" aria-busy={loading || undefined}>
                {loading ? `Loading ${pluralOf(noun)}…` : options.length || (onSearch && needle) ? `Nothing matches “${q.trim()}”` : `No ${pluralOf(noun)} available`}
              </div>
            )}
          </div>
          {footer && !single && (
            <div className="mk-pick__ft">
              <span className="mk-pick__ft-n"><b>{picked.length}</b> selected</span>
              {picked.length > 0 && <button type="button" className="mk-pick__ft-clr" onClick={() => onChange([])}>Clear</button>}
              {/* The header Add button (MasterHeaderButton), as on every list. */}
              <MasterHeaderButton className="mk-pick__done" onClick={() => setOpen(false)}>{CHECK}Done</MasterHeaderButton>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

/** A row of MasterRadioList: a picker option, plus extra badges and an optional lock. */
export type MasterRadioOption = MasterPickOption & {
  /** Extra pills after the title. */
  badges?: { label: string; tone: 'amber' | 'dashed'; icon?: ReactNode }[];
  /** Locks the row (greyed, not pickable); the text is its tooltip. */
  locked?: string;
};

const LOCK = svg(<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>, 2.4);

/** Pick one record from a short list; rows look like MasterPicker options with a radio circle. */
export function MasterRadioList({ options, value, onChange, ariaLabel }: {
  options: MasterRadioOption[]; value: string | null; onChange: (value: string) => void; ariaLabel?: string;
}) {
  return (
    <div className="mk-radio" role="radiogroup" aria-label={ariaLabel}>
      {options.map(o => {
        const on = !o.locked && value === o.value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} aria-disabled={!!o.locked || undefined}
            title={o.locked} className={cx('mk-pick__opt', 'mk-radio__opt', on && 'is-on', o.locked && 'is-locked')}
            onClick={() => { if (!o.locked) onChange(o.value); }}>
            <span className="mk-radio__dot">{o.locked ? LOCK : <i />}</span>
            <span className="mk-pick__av mk-pick__av--lg">{initialsOf(o)}</span>
            <span className="mk-pick__b">
              <Title o={o} softCode>
                {o.badges?.map(b => <span key={b.label} className={cx('mk-radio__badge', `is-${b.tone}`)}>{b.icon}{b.label}</span>)}
              </Title>
              <Meta o={o} />
            </span>
            <Status o={o} />
          </button>
        );
      })}
    </div>
  );
}
