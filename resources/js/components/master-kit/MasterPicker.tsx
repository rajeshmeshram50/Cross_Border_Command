/**
 * MasterPicker: rich multi-select for "pick records" fields (link consignees, customers, …).
 *
 *   <MasterField label="Consignees" required error={err}>
 *     <MasterPicker
 *       placeholder="Select domestic consignees" groupTitle="Domestic Consignees"
 *       options={rows.map(c => ({ value: String(c.db_id), title: c.company, code: c.id,
 *         tag: c.sameAs ? { label: 'Same as Customer – C-004', icon: COPY } : undefined,
 *         meta: [{ icon: CAT, text: c.type }, { icon: PIN, text: place }, { icon: USER, text: c.contact }],
 *         status: { label: 'Compliant', ok: true } }))}
 *       selected={sel} onChange={setSel}
 *       emptyHint="Select one or more consignees to see their details here."
 *       emptyIcon={TRUCK}
 *     />
 *   </MasterField>
 *
 * The field box shows the picks as chips; the dropdown (in <body>, placed under the box,
 * or above it when there is more room) has a search, "Select all" and rich rows; under the
 * box the picks are listed with a remove button. Escape or a click outside closes it.
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './tokens.css';
import './MasterPicker.css';

export type MasterPickOption = {
  value: string;
  title: string;
  /** Avatar letters; defaults to the first letters of the title. */
  initials?: string;
  code?: string;
  /** Pill after the code; tone amber = a warning, e.g. "Used for Consignee". */
  tag?: { label: string; icon?: ReactNode; title?: string; tone?: 'amber' };
  /** Detail line: category, place, contact… (empty items are skipped). */
  meta?: { icon?: ReactNode; text?: string | null }[];
  status?: { label: string; ok: boolean };
  /** Extra words the search should match. */
  keywords?: string;
};

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');
const svg = (children: ReactNode, sw = 2.2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const CHEV = svg(<polyline points="6 9 12 15 18 9" />);
const SEARCH = svg(<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>);
const CHECK = svg(<polyline points="20 6 9 17 4 12" />, 3);
const X = svg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 2.4);
const CHIPS_SHOWN = 3;

const initialsOf = (o: MasterPickOption) => o.initials
  ?? (o.title.split(/\s+/).filter(w => /\w/.test(w)).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?');

function Title({ o, softCode, children }: { o: MasterPickOption; softCode?: boolean; children?: ReactNode }) {
  return (
    <span className="mk-pick__t">
      <b title={o.title}>{o.title}</b>
      {o.code && <span className={cx('mk-pick__code', softCode && 'is-soft')}>{o.code}</span>}
      {o.tag && <span className={cx('mk-pick__tag', o.tag.tone && `is-${o.tag.tone}`)} title={o.tag.title}>{o.tag.icon}{o.tag.label}</span>}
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
          <span>{m.icon}{m.text}</span>
        </Fragment>
      ))}
    </span>
  );
}

function Status({ o }: { o: MasterPickOption }) {
  return o.status ? <span className={cx('mk-pick__st', !o.status.ok && 'is-no')}><i />{o.status.label}</span> : null;
}

export function MasterPicker({ options, selected, onChange, placeholder, groupTitle, searchPlaceholder, loading, disabled, emptyHint, emptyIcon, noun = 'item' }: {
  options: MasterPickOption[];
  selected: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  /** Sticky heading of the list, e.g. "Domestic Consignees". */
  groupTitle: string;
  searchPlaceholder?: string;
  loading?: boolean;
  disabled?: boolean;
  /** Text of the empty preview under the box. Without it, no preview is shown. */
  emptyHint?: ReactNode;
  emptyIcon?: ReactNode;
  /** For "2 consignees selected"; singular. */
  noun?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<CSSProperties>({});
  const [listH, setListH] = useState(340);
  const trigRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const byValue = new Map(options.map(o => [o.value, o]));
  const picked = selected.map(v => byValue.get(v)).filter((o): o is MasterPickOption => !!o);
  const needle = q.trim().toLowerCase();
  const list = needle
    ? options.filter(o => [o.title, o.code, o.tag?.label, o.keywords, ...(o.meta ?? []).map(m => m.text)].join(' ').toLowerCase().includes(needle))
    : options;
  const allOn = list.length > 0 && list.every(o => selected.includes(o.value));
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]);
  const toggleAll = () => onChange(allOn
    ? selected.filter(v => !list.some(o => o.value === v))
    : [...selected, ...list.map(o => o.value).filter(v => !selected.includes(v))]);

  // Place the menu under the box (above it when there is more room there), list height to fit.
  const place = () => {
    const r = trigRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 16;
    const up = below < 300 && r.top > below;
    const room = (up ? r.top - 22 : below - 6) - 64;
    setListH(Math.max(160, Math.min(340, room)));
    /* The menu is portalled to <body>, so inside a raised popup it must sit one layer above that popup. */
    const ov = trigRef.current?.closest<HTMLElement>('.mk-pop-ov');
    const popZ = ov ? Number(getComputedStyle(ov).zIndex) || 0 : 0;
    setPos({
      left: r.left, width: r.width,
      ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
      ...(popZ >= 1120 ? { zIndex: popZ + 1 } : {}),
    });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) { setQ(''); return; }
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || trigRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    const onMove = (e: Event) => { if (!menuRef.current?.contains(e.target as Node)) place(); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open]);

  return (
    <>
      <button type="button" ref={trigRef} className={cx('mk-pick__trig', open && 'is-open')} disabled={disabled || loading}
        aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="mk-pick__val">
          {!picked.length
            ? <span className="mk-pick__ph">{loading ? 'Loading…' : placeholder}</span>
            : <>
              {picked.slice(0, CHIPS_SHOWN).map(o => (
                <span key={o.value} className="mk-pick__chip" title={o.title}>
                  <span className="mk-pick__av mk-pick__av--xs">{initialsOf(o)}</span><span>{o.title}</span>
                </span>
              ))}
              {picked.length > CHIPS_SHOWN && <span className="mk-pick__more">+{picked.length - CHIPS_SHOWN} more</span>}
            </>}
        </span>
        <span className="mk-pick__chev">{CHEV}</span>
      </button>

      {emptyHint != null && (
        <div className="mk-pick__prev">
          {!picked.length ? (
            <div className="mk-pick__empty">{emptyIcon}<span>{emptyHint}</span></div>
          ) : (
            <>
              <div className="mk-pick__sel-hd">
                <b>{picked.length} {noun}{picked.length === 1 ? '' : 's'} selected</b>
                <button type="button" className="mk-pick__clr" onClick={() => onChange([])}>Clear all</button>
              </div>
              <div className="mk-pick__sel">
                {picked.map(o => (
                  <div key={o.value} className="mk-pick__row">
                    <span className="mk-pick__av mk-pick__av--sm">{initialsOf(o)}</span>
                    <div className="mk-pick__b"><Title o={o} /><Meta o={o} /></div>
                    <Status o={o} />
                    <button type="button" className="mk-pick__rm" aria-label={`Remove ${o.title}`} onClick={() => toggle(o.value)}>{X}</button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {open && createPortal(
        <div ref={menuRef} className="mk-pick__menu" style={pos} role="listbox" aria-multiselectable="true">
          <label className="mk-pick__search">
            {SEARCH}
            <input autoFocus type="text" value={q} onChange={e => setQ(e.target.value)} placeholder={searchPlaceholder ?? 'Search…'} autoComplete="off" />
          </label>
          <div className="mk-pick__list" style={{ maxHeight: listH }}>
            {list.length ? (
              <>
                <div className="mk-pick__gh">
                  {groupTitle}<span className="mk-pick__gh-n">{list.length}</span>
                  <button type="button" className="mk-pick__all" onClick={toggleAll}>{allOn ? 'Deselect all' : 'Select all'}</button>
                </div>
                {list.map(o => {
                  const on = selected.includes(o.value);
                  return (
                    <button key={o.value} type="button" role="option" aria-selected={on} className={cx('mk-pick__opt', on && 'is-on')} onClick={() => toggle(o.value)}>
                      <span className="mk-pick__box">{CHECK}</span>
                      <span className="mk-pick__av mk-pick__av--lg">{initialsOf(o)}</span>
                      <span className="mk-pick__b"><Title o={o} /><Meta o={o} /></span>
                      <Status o={o} />
                    </button>
                  );
                })}
              </>
            ) : (
              <div className="mk-pick__none">{options.length ? `Nothing matches “${q.trim()}”` : 'Nothing left to pick'}</div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/** A row of MasterRadioList: a picker option, plus extra badges and an optional lock. */
export type MasterRadioOption = MasterPickOption & {
  /** Extra pills after the title, e.g. "Used for Consignee – CN-106" (amber) or "Link only" (dashed). */
  badges?: { label: string; tone: 'amber' | 'dashed'; icon?: ReactNode }[];
  /** The row cannot be picked: shown greyed with a lock; the text is its tooltip. */
  locked?: string;
};

const LOCK = svg(<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>, 2.4);

/** Pick one record from a short list (e.g. Same as Customer): rows with a radio circle, the initials
 *  avatar, name + code, badges, the detail line and the status pill (same row look as MasterPicker). */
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
