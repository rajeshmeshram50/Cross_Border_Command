import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterIcon } from './MasterIcon';
import { MkPill, MkTextButton } from './MasterCells';
import { MasterHeaderButton } from './MasterHeader';
import './tokens.css';
import './MasterPicker.css';

export type MasterPickOption = {
  value: string;
  title: string;
  initials?: string;
  icon?: ReactNode;
  group?: string;
  groupIcon?: ReactNode;
  code?: string;
  /** Second, softer ID after the code. */
  code2?: string;
  sub?: string | null;
  desc?: string | null;
  tag?: { label: string; icon?: ReactNode; title?: string; tone?: 'amber'; className?: string };
  meta?: { icon?: ReactNode; text?: string | null; value?: { text: string; ok?: boolean } }[];
  status?: { label: string; ok: boolean };
  keywords?: string;
  end?: ReactNode;
  off?: string;
  /** Selected and cannot be removed: no untick, no remove (x), kept by Clear. The text is its tooltip. */
  keep?: string;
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
      {o.tag && <MkPill tone={o.tag.tone ?? 'teal'} dot={!o.tag.icon} icon={o.tag.icon} title={o.tag.title} className={o.tag.className}>{o.tag.label}</MkPill>}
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

export function MasterPicker({ options, chipOwnIcon, selected, onChange, placeholder, groupTitle, searchPlaceholder, loading, disabled, emptyHint, emptyIcon, noun = 'item', onSearch, total, onMore, menuMinWidth, chipIcon, showCount, single, softCode, flat, footer, snug, hideCount, groupIcon, rowStatus, keys, rows, menuClassName, pageSize, showIcon, searchCount, menuStart, searchable = true, rowIcon = true, showEnd, tick, groupHint, chipCode, locked, fullPick, cards, codeLead, record, codeFirst, view }: {
  codeLead?: boolean;
  cards?: boolean;
  fullPick?: boolean;
  /** Single pick: what the box shows for the picked option, e.g. the table's own MkItem; the box then has no frame. */
  view?: ReactNode;
  /** Single pick: the code comes before the name in the box. */
  codeFirst?: boolean;
  /** Single pick of a record: rows start with a radio and the IDs; the picked one is a chip with its `sub` beside it. */
  record?: boolean;
  chipCode?: boolean;
  groupHint?: ReactNode;
  options: MasterPickOption[];
  selected: string[];
  onChange: (values: string[]) => void;
  placeholder: ReactNode;
  groupTitle: string;
  searchPlaceholder?: string;
  loading?: boolean;
  disabled?: boolean;
  emptyHint?: ReactNode;
  emptyIcon?: ReactNode;
  noun?: string;
  onSearch?: (q: string) => void;
  total?: number | null;
  onMore?: () => void;
  menuMinWidth?: number;
  chipIcon?: ReactNode;
  chipOwnIcon?: boolean;
  showCount?: boolean;
  single?: boolean;
  tick?: boolean;
  showIcon?: boolean;
  softCode?: boolean;
  flat?: boolean;
  footer?: boolean;
  snug?: boolean;
  hideCount?: boolean;
  groupIcon?: ReactNode;
  rowStatus?: boolean;
  keys?: boolean;
  rows?: number;
  menuClassName?: string;
  pageSize?: number;
  searchCount?: boolean;
  menuStart?: boolean;
  searchable?: boolean;
  rowIcon?: boolean;
  showEnd?: boolean;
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
  const kept = options.filter(o => o.keep && selected.includes(o.value)).map(o => o.value);
  const clear = () => onChange(kept);
  const toggle = (v: string) => {
    if (!selected.includes(v) && options.find(o => o.value === v)?.off) return;
    if (selected.includes(v) && options.find(o => o.value === v)?.keep) return;
    if (single) { onChange(selected.length === 1 && selected[0] === v ? [] : [v]); setOpen(false); return; }
    onChange(selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]);
  };
  const toggleAll = () => onChange(allOn
    ? selected.filter(v => kept.includes(v) || !list.some(o => o.value === v))
    : [...selected, ...list.filter(o => !o.off).map(o => o.value).filter(v => !selected.includes(v))]);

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
      <button type="button" className="mk-pick__clear" aria-label="Clear search" title="Clear search" hidden={!q} tabIndex={q ? 0 : -1}
        onMouseDown={e => e.preventDefault()} onClick={e => { e.preventDefault(); setQ(''); e.currentTarget.parentElement?.querySelector('input')?.focus(); }}>
        {CLEAR_X}
      </button>
    </label>
  );

  return (
    <>
      {!locked && <>
      <button type="button" ref={trigRef} className={cx('mk-pick__trig', open && 'is-open', codeLead && 'is-code-first', single && view != null && picked.length > 0 && 'has-view')} disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="mk-pick__val">
          {!picked.length
            ? <span className="mk-pick__ph">{loading && !options.length ? 'Loading…' : placeholder}</span>
            : single && fullPick ? (
              <span className="mk-pick__one is-full">
                <span className={cx('mk-pick__av mk-pick__av--lg', picked[0].icon != null && 'is-ico')}>{picked[0].icon ?? initialsOf(picked[0])}</span>
                <span className="mk-pick__b"><Title o={{ ...picked[0], tag: undefined }} softCode={softCode} /><Meta o={picked[0]} /></span>
                {showEnd && picked[0].end != null && <span className="mk-pick__end">{picked[0].end}</span>}
              </span>
            )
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
                  : <MkTextButton tone="red" onClick={clear}>Clear all</MkTextButton>}
              </div>
              <div className="mk-pick__sel">
                {picked.map(o => (
                  <div key={o.value} className="mk-pick__row">
                    <span className={cx('mk-pick__av mk-pick__av--sm', o.icon != null && 'is-ico')}>{o.icon ?? initialsOf(o)}</span>
                    <div className="mk-pick__b"><Title o={o} /><Meta o={o} /></div>
                    <Status o={o} />
                    {!locked && (o.keep
                      ? <span className="mk-pick__lock" title={o.keep}>{LOCK}</span>
                      : <button type="button" className="mk-pick__rm" aria-label={`Remove ${o.title}`} onClick={() => toggle(o.value)}>{X}</button>)}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {open && !locked && createPortal(
        <div ref={menuRef} className={cx('mk-pick__menu', flat && 'is-flat', cards && 'is-cards', codeLead && 'is-code-first', record && 'is-record', menuClassName)} style={pos} role="listbox" aria-multiselectable={!single}>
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
                {!searchCount && !cards && <div className={cx('mk-pick__gh', (groupIcon != null || snug) && 'is-tight')}>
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
                      {(!single || cards) && !tick && <span className="mk-pick__box">{CHECK}</span>}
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
              {picked.length > 0 && <button type="button" className="mk-pick__ft-clr" onClick={clear}>Clear</button>}
              <MasterHeaderButton className="mk-pick__done" onClick={() => setOpen(false)}>{CHECK}Done</MasterHeaderButton>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

export type MasterRadioOption = MasterPickOption & {
  badges?: { label: string; tone: 'amber' | 'dashed'; icon?: ReactNode }[];
  locked?: string;
};

const LOCK = svg(<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>, 2.4);

export function MasterRadioList({ options, value, onChange, ariaLabel, plain, tone }: {
  options: MasterRadioOption[]; value: string | null; onChange: (value: string) => void; ariaLabel?: string;
  plain?: boolean; tone?: 'green' | 'red' | 'amber';
}) {
  return (
    <div className={cx('mk-radio', plain && 'is-plain mk-scrollbar', tone && `is-${tone}`)} role="radiogroup" aria-label={ariaLabel}>
      {options.map(o => {
        const on = !o.locked && value === o.value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} aria-disabled={!!o.locked || undefined}
            title={o.locked} className={cx('mk-pick__opt', 'mk-radio__opt', on && 'is-on', o.locked && 'is-locked')}
            onClick={() => { if (!o.locked) onChange(o.value); }}>
            <span className="mk-radio__dot">{o.locked ? LOCK : <i />}</span>
            {!plain && <span className="mk-pick__av mk-pick__av--lg">{initialsOf(o)}</span>}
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
