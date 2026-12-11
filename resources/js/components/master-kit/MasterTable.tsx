/**
 * MasterPanel + MasterTable: the list card and its table (toolbar, table, pager inside the panel).
 * Column widths are px; the table never shrinks below their sum, so small screens scroll sideways.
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
  /** Indent the header to line up with text after an entity icon. */
  indent?: boolean;
  render: (row: R, index: number) => ReactNode;
};

export function MasterTable<R>({ columns, rows, rowKey, rowClassName, empty, refetching, onRowClick, className, maxRows }: {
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

/** Empty-list card shown in place of the table. */
export function MasterListEmpty({ icon, title, children }: { icon: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="mk-lempty">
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
