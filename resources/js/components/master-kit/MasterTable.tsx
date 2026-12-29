/**
 * MasterPanel + MasterTable: the list card and its table (toolbar, table, pager inside the panel).
 * Column widths are px; the table never shrinks below their sum, so small screens scroll sideways.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import ScrollShield from '../ScrollShield';
import './tokens.css';
import './MasterTable.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

export function MasterPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mk-panel', className)}>{children}</div>;
}

/* What must still fit under `el` inside `stop`: each ancestor's bottom padding + border, positive
   bottom margins and the in-flow blocks after it. Read from the boxes' own styles, not from where the
   page ends, so filler under a short page and negative margins never skew it. */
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

/** Shortest the list box may get (column header + about two rows). */
const MIN_LIST_H = 130;

/**
 * The list's table + pager area. The page never scrolls: this box is capped at the screen height left,
 * the rows and the pager scroll inside it, and with few rows it is only as tall as they are.
 * `scrollRef`: pass one when the page also needs the box (e.g. to hold its height while a tab swaps).
 */
export function MasterScrollArea({ scrollRef, children }: { scrollRef?: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const ownRef = useRef<HTMLDivElement | null>(null);
  const ref = scrollRef ?? ownRef;

  // Cap the height at what is left on screen; re-fit when the window or the page's blocks resize.
  /* The floor is only the column header and about two rows: a higher one (it was 240) outgrew a short
     screen and scrolled the whole page; the table scrolls inside itself instead. */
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
    // The page's blocks (header, steps, list card): the page box itself may keep its size.
    for (const el of Array.from(page.children)) ro.observe(el);
    return () => { ro.disconnect(); wrap.style.maxHeight = ''; };
  }, [ref]);

  // The scrollbar starts under the column header: its height as --mk-scroll-hd whenever a table is shown.
  useEffect(() => {
    const wrap = ref.current;
    if (!wrap) return;
    const set = () => {
      const head = wrap.querySelector('thead');
      if (head) wrap.style.setProperty('--mk-scroll-hd', `${head.offsetHeight}px`);
    };
    set();
    const mo = new MutationObserver(set);
    mo.observe(wrap, { childList: true });
    return () => mo.disconnect();
  }, [ref]);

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
  /** Column width in px. */
  width: number;
  /** Takes all the spare width (at least `width`); the other columns keep their px. */
  grow?: boolean;
  share?: number;
  /** Default 'center'. */
  align?: 'left' | 'center';
  /** Indent the header to line up with text after an entity icon. */
  indent?: boolean;
  /** One cell over the rows that belong together (see MasterTable's mergeRows). */
  merge?: boolean;
  render: (row: R, index: number) => ReactNode;
};

export function MasterTable<R>({ columns, rows, rowKey, rowClassName, empty, refetching, onRowClick, className, maxRows, scrolls, mergeRows }: {
  columns: MasterColumn<R>[];
  rows: R[];
  rowKey: (row: R, index: number) => string | number;
  /** Extra class on a row, e.g. "is-off" for an inactive record. */
  rowClassName?: (row: R) => string | undefined;
  /** Content of the single row shown when `rows` is empty. */
  empty: ReactNode;
  /** Dims the table while a new page or filter is loading. */
  refetching?: boolean;
  onRowClick?: (row: R) => void;
  className?: string;
  /** Rows beyond this scroll inside the table under a sticky header. */
  maxRows?: number;
  /** The parent sizes the box and its rows scroll: same sticky header and under-header scrollbar as maxRows, no row cap. */
  scrolls?: boolean;
  /** How many rows a row's `merge` cells cover: the group's size on its first row, 0 on the rest. */
  mergeRows?: (row: R) => number;
}) {
  const minWidth = columns.reduce((sum, c) => sum + c.width, 0);

  // Header height as --mk-hd so a scrolling table's scrollbar can start below the header.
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

  // Cap the box at the top of row maxRows + 1 (measured, since row heights vary).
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

/** Empty-list card shown in place of the table. */
export function MasterListEmpty({ icon, title, children, className }: { icon: ReactNode; title: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={className ? `mk-lempty ${className}` : 'mk-lempty'}>
      <div className="mk-lempty__ico">{icon}</div>
      <div className="mk-lempty__t">{title}</div>
      {children && <div className="mk-lempty__d">{children}</div>}
    </div>
  );
}

/** Clickable link inside MasterListEmpty's help line. */
export function MasterListEmptyAction({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" className="mk-lempty__act" onClick={onClick}>{children}</button>;
}
