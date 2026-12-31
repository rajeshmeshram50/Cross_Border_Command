import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import ScrollShield from '../ScrollShield';
import { MasterIcon } from './MasterIcon';
import './tokens.css';
import './MasterTable.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

export function MasterPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mk-panel', className)}>{children}</div>;
}

function spaceBelow(el: HTMLElement, stop: HTMLElement): number {
  let sum = 0;
  for (let node: HTMLElement | null = el; node && node !== stop; node = node.parentElement) {
    const cs = getComputedStyle(node);
    sum += Math.max(0, parseFloat(cs.marginBottom) || 0);
    const parent = node.parentElement;
    if (!parent) break;
    const ps = getComputedStyle(parent);
    for (let sib = node.nextElementSibling as HTMLElement | null; sib; sib = sib.nextElementSibling as HTMLElement | null) {
      const ss = getComputedStyle(sib);
      if (ss.display === 'none' || ss.position === 'absolute' || ss.position === 'fixed') continue;
      sum += (parseFloat(ps.rowGap) || 0) + Math.max(0, parseFloat(ss.marginTop) || 0) + sib.offsetHeight + Math.max(0, parseFloat(ss.marginBottom) || 0);
    }
    sum += (parseFloat(ps.paddingBottom) || 0) + (parseFloat(ps.borderBottomWidth) || 0);
  }
  return sum;
}

const MIN_LIST_H = 130;

export function MasterScrollArea({ scrollRef, followHeader, children }: { scrollRef?: RefObject<HTMLDivElement | null>; followHeader?: boolean; children: ReactNode }) {
  const ownRef = useRef<HTMLDivElement | null>(null);
  const ref = scrollRef ?? ownRef;

  useEffect(() => {
    const wrap = ref.current;
    const main = wrap?.closest<HTMLElement>('.main-content');
    const page = wrap?.closest<HTMLElement>('.mk-page');
    if (!wrap || !main || !page) return;
    const fit = () => {
      const top = wrap.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
      wrap.style.maxHeight = `${Math.max(MIN_LIST_H, Math.floor(main.clientHeight - top - spaceBelow(wrap, main)))}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(main);
    for (const el of Array.from(page.children)) ro.observe(el);
    return () => { ro.disconnect(); wrap.style.maxHeight = ''; };
  }, [ref]);

  useEffect(() => {
    const wrap = ref.current;
    if (!wrap || followHeader) return;
    const set = () => {
      const head = wrap.querySelector('thead');
      if (head) wrap.style.setProperty('--mk-scroll-hd', `${head.offsetHeight}px`);
    };
    set();
    const mo = new MutationObserver(set);
    mo.observe(wrap, { childList: true });
    return () => mo.disconnect();
  }, [ref, followHeader]);

  useEffect(() => {
    const wrap = ref.current;
    if (!wrap || !followHeader) return;
    let seen: Element | null = null;
    const ro = new ResizeObserver(() => {
      if (seen?.isConnected) wrap.style.setProperty('--mk-scroll-hd', getComputedStyle(seen).height);
    });
    const watch = () => {
      const head = wrap.querySelector('thead');
      if (!head || head === seen) return;
      if (seen) ro.unobserve(seen);
      seen = head;
      ro.observe(head);
    };
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(wrap, { childList: true });
    return () => { mo.disconnect(); ro.disconnect(); };
  }, [ref, followHeader]);

  return (
    <div ref={ref} className="mk-scroll mk-scrollbar">
      <ScrollShield scrollerRef={ref} />
      {children}
    </div>
  );
}

export type MasterColumn<R> = {
  key: string;
  label: ReactNode;
  width: number;
  grow?: boolean;
  share?: number;
  align?: 'left' | 'center';
  indent?: boolean;
  /** One cell over the rows that belong together (see MasterTable's mergeRows). */
  merge?: boolean;
  render: (row: R, index: number) => ReactNode;
};

export function MasterTable<R>({ columns, rows, rowKey, rowClassName, empty, refetching, onRowClick, className, maxRows, scrolls, mergeRows }: {
  columns: MasterColumn<R>[];
  rows: R[];
  rowKey: (row: R, index: number) => string | number;
  rowClassName?: (row: R) => string | undefined;
  empty: ReactNode;
  refetching?: boolean;
  onRowClick?: (row: R) => void;
  className?: string;
  maxRows?: number;
  scrolls?: boolean;
  /** How many rows a row's `merge` cells cover: the group's size on its first row, 0 on the rest. */
  mergeRows?: (row: R) => number;
}) {
  const minWidth = columns.reduce((sum, c) => sum + c.width, 0);

  const wrapRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const wrap = wrapRef.current, head = wrap?.querySelector('thead');
    if (!wrap || !head) return;
    const set = () => wrap.style.setProperty('--mk-hd', `${head.getBoundingClientRect().height}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(head);
    return () => ro.disconnect();
  }, []);

  const capped = !!maxRows && rows.length > maxRows;
  useLayoutEffect(() => {
    const wrap = wrapRef.current, body = wrap?.querySelector('tbody');
    if (!wrap || !body || !capped) { wrap?.style.removeProperty('max-height'); return; }
    const set = () => {
      const next = body.rows[maxRows!] as HTMLTableRowElement | undefined;
      if (next) wrap.style.maxHeight = `${next.offsetTop}px`;
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(body);
    return () => ro.disconnect();
  }, [capped, maxRows, rows.length]);

  return (
    <div ref={wrapRef} className={cx('mk-tblwrap mk-scrollbar', refetching && 'is-refetching', (capped || scrolls) && 'is-capped', className)}>
      <table className={cx('mk-tbl', mergeRows && 'has-spans')} style={{ minWidth }}>
        <colgroup>
          {columns.map(c => <col key={c.key} style={c.grow ? undefined : { width: c.share ? `${c.share}%` : c.width }} />)}
        </colgroup>
        <thead>
          <tr>
            {columns.map(c => (
              <th key={c.key} scope="col" className={cx(c.align === 'left' && 'is-left', c.indent && 'is-indent')}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td className="mk-empty" colSpan={columns.length}>{empty}</td></tr>
          ) : rows.map((r, i) => (
            <tr key={rowKey(r, i)} className={cx(onRowClick && 'is-clickable', rowClassName?.(r)) || undefined} onClick={onRowClick ? () => onRowClick(r) : undefined}>
              {columns.map(c => {
                const span = c.merge ? mergeRows?.(r) : undefined;
                return span === 0 ? null : (
                  <td key={c.key} rowSpan={span} className={cx(c.align === 'left' && 'is-left', span != null && 'is-span') || undefined}>{c.render(r, i)}</td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MasterListEmpty({ icon, title, children, className }: { icon: ReactNode; title: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={className ? `mk-lempty ${className}` : 'mk-lempty'}>
      <div className="mk-lempty__ico">{icon}</div>
      <div className="mk-lempty__t">{title}</div>
      {children && <div className="mk-lempty__d">{children}</div>}
    </div>
  );
}

export function MasterListEmptyAction({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" className="mk-lempty__act" onClick={onClick}>{children}</button>;
}

/* ── Day-wise activity timeline (instead of a table) ── */
/** Holds the MasterDay groups; goes inside a MasterScrollArea. */
export function MasterDays({ children }: { children: ReactNode }) {
  return <div className="mk-days">{children}</div>;
}

/** One day: a bar that stays on top while its MasterDayEvent rows scroll. `end`: right side, e.g. an MkPill with the count. */
export function MasterDay({ label, date, end, children }: { label: ReactNode; date?: ReactNode; end?: ReactNode; children: ReactNode }) {
  return (
    <section className="mk-day">
      <div className="mk-day__hd">
        <span className="mk-day__ico">{MasterIcon.calendar(13)}</span>
        <b>{label}</b>
        {date && <small>{date}</small>}
        {end && <span className="mk-day__end">{end}</span>}
      </div>
      <div className="mk-day__list">{children}</div>
    </section>
  );
}

/** One event: time, icon on the line, and a card with who did what. */
export function MasterDayEvent({ time, seconds, icon, critical, avatar, mine, title, tag, end, badge, note, meta, code }: {
  time: string; seconds?: string; icon: ReactNode;
  /** A ring around the icon. */
  critical?: boolean;
  /** Initials of the person. */
  avatar: string;
  /** The logged-in user's own event: darker avatar. */
  mine?: boolean;
  /** Sentence; put names in <b> and the record's code in <em>. */
  title: ReactNode;
  /** After the sentence, e.g. the person's role. */
  tag?: ReactNode;
  /** Right end of the first line, e.g. the severity pill. */
  end?: ReactNode;
  /** Start of the second line: the action. */
  badge?: ReactNode;
  note?: string;
  meta?: { icon: ReactNode; text: string }[];
  code?: string;
}) {
  return (
    <div className="mk-ev">
      <span className="mk-ev__time">{time}{seconds && <small>{seconds}</small>}</span>
      <span className={cx('mk-ev__node', critical && 'is-critical')}>{icon}</span>
      <div className="mk-ev__card">
        <span className={cx('mk-ev__av', mine && 'is-me')} aria-hidden="true">{avatar}</span>
        <div className="mk-ev__b">
          <div className="mk-ev__l">
            <p>{title}</p>
            {tag}
            {end && <span className="mk-ev__end">{end}</span>}
          </div>
          <div className="mk-ev__l">
            {badge}
            <span className="mk-ev__note" title={note}>{note}</span>
            <span className="mk-ev__meta">
              {meta?.map(m => <span key={m.text}>{m.icon}{m.text}</span>)}
              {code && <i>{code}</i>}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
