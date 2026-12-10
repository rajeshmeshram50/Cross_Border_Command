/**
 * MasterPanel + MasterTable: the list card and its table.
 *
 *   <MasterPanel>
 *     <MasterToolbar …/>
 *     <MasterTable
 *       columns={[
 *         { key: 'sr', label: 'Sr. No', width: 46, render: (_, i) => <MkSr n={start + i + 1} /> },
 *         { key: 'name', label: 'Customer', width: 205, align: 'left', indent: true, render: r => <MkEntity …/> },
 *       ]}
 *       rows={rows}
 *       rowKey={r => r.id}
 *       empty="No customers match your search."
 *     />
 *     <MasterPager …/>
 *   </MasterPanel>
 *
 * Widths are px. The table is never narrower than the sum of the widths, so
 * on a small screen it scrolls sideways instead of squeezing the columns.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import './tokens.css';
import './MasterTable.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

export function MasterPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mk-panel', className)}>{children}</div>;
}

export type MasterColumn<R> = {
  key: string;
  label: ReactNode;
  /** Column width in px. */
  width: number;
  /** Default 'center'. */
  align?: 'left' | 'center';
  /** Header starts where the text after an entity icon starts (name columns). */
  indent?: boolean;
  render: (row: R, index: number) => ReactNode;
};

export function MasterTable<R>({ columns, rows, rowKey, rowClassName, empty, refetching, onRowClick, className, maxRows }: {
  columns: MasterColumn<R>[];
  rows: R[];
  rowKey: (row: R, index: number) => string | number;
  /** Extra class on a row, e.g. "is-off" for an inactive record (grey, dimmed). */
  rowClassName?: (row: R) => string | undefined;
  /** Text (or node) for the single row shown when `rows` is empty. */
  empty: ReactNode;
  /** Dims the table while a new page or filter is loading. */
  refetching?: boolean;
  onRowClick?: (row: R) => void;
  className?: string;
  /** Show at most this many rows; the rest scroll inside the table under a fixed column header. */
  maxRows?: number;
}) {
  const minWidth = columns.reduce((sum, c) => sum + c.width, 0);

  // The header's height as --mk-hd, so a table that scrolls inside a popup can start its scrollbar
  // under the header (one- and two-line headers differ). Re-measured when the header resizes.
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

  // maxRows: the box ends where row maxRows + 1 starts (rows differ in height, so it is measured, and
  // re-measured when the rows resize). Fewer rows: no cap.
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
    <div ref={wrapRef} className={cx('mk-tblwrap', refetching && 'is-refetching', capped && 'is-capped', className)}>
      <table className="mk-tbl" style={{ minWidth }}>
        <colgroup>
          {columns.map(c => <col key={c.key} style={{ width: c.width }} />)}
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
              {columns.map(c => (
                <td key={c.key} className={c.align === 'left' ? 'is-left' : undefined}>{c.render(r, i)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Shown in place of the table when there is nothing to list (the Supplier / Product list's
 *  .prd-empty card): dashed card, icon tile, title and a line of help. */
export function MasterListEmpty({ icon, title, children }: { icon: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="mk-lempty">
      <div className="mk-lempty__ico">{icon}</div>
      <div className="mk-lempty__t">{title}</div>
      {children && <div className="mk-lempty__d">{children}</div>}
    </div>
  );
}

/** A clickable word inside MasterListEmpty's help line, e.g. "Use <Add Customer> to create one." */
export function MasterListEmptyAction({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" className="mk-lempty__act" onClick={onClick}>{children}</button>;
}
