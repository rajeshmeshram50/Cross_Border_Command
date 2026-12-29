/**
 * TableFooter: the app's one table footer (Figma list pager). Every table uses it,
 * directly or through DataTable's footer.
 * "Showing 1–10 of 12 consignees" on the left; Rows per page, Prev, two page
 * numbers (the current page and the next one) and Next on the right. With more pages,
 * the first and last page stay reachable: 1 … 5 6 … 198.
 * Colours come from the --tcwl-* variables a module sets (teal when none is set),
 * so a table keeps its module accent with the same footer everywhere.
 */
import type { ReactNode } from 'react';
import RowsPerPageSelect from './RowsPerPageSelect';
import { Shimmer } from './Shimmer';
import './TableFooter.css';

export interface TableFooterProps {
  /** Total row count across all pages. */
  total: number;
  /** Current page (1-based). */
  page: number;
  /** Rows per page. */
  pageSize: number;
  /** Called with the new 1-based page. */
  onPage: (p: number) => void;
  /** When provided, renders the Rows-per-page selector. */
  onPageSize?: (n: number) => void;
  pageSizeOptions?: number[];
  className?: string;
  /** Appended to the "Showing…" line after a middot. */
  note?: ReactNode;
  /** Drop the page controls when everything already fits on one page. */
  hideNavWhenSinglePage?: boolean;
  /** Rows still loading: the count shimmers and the controls are inert. */
  loading?: boolean;
  /** What the rows are, after the total: "Showing 1–3 of 3 suppliers". */
  unit?: string;
  /** Inside a popup card: no band, a dashed line above. */
  plain?: boolean;
  /** Dims the footer while the next page loads. */
  refetching?: boolean;
  /** Module colour; teal when not set (or the --tcwl-* variables a parent sets). */
  accent?: 'violet' | 'green';
}

/** Two page numbers: the current page and the next one (the last page pairs with the one before it),
    plus the first and last page when they fall outside it; 0 marks a gap ("…"). */
function pageWindow(page: number, pages: number): number[] {
  if (pages <= 1) return [1];
  const win = page < pages ? [page, page + 1] : [page - 1, page];
  const out: number[] = [];
  if (win[0] > 1) out.push(1);
  if (win[0] > 2) out.push(0);
  out.push(...win);
  if (win[1] < pages - 1) out.push(0);
  if (win[1] < pages) out.push(pages);
  return out;
}

export default function TableFooter({
  total, page, pageSize, onPage, onPageSize, pageSizeOptions = [10, 25, 50], className,
  note, hideNavWhenSinglePage, loading, unit, plain, refetching, accent,
}: TableFooterProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const cur = Math.min(Math.max(1, page), pages);
  const start = (cur - 1) * pageSize;
  const showNav = !hideNavWhenSinglePage || pages > 1;
  const go = (p: number) => { if (p !== cur) onPage(p); };

  return (
    <div className={`wl-pg${accent ? ` wl-pg--${accent}` : ''}${plain ? ' is-plain' : ''}${refetching ? ' is-refetching' : ''}${className ? ` ${className}` : ''}`}>
      <span className="wl-pg__info">
        {loading
          ? <Shimmer width={110} height={9} radius={5} style={{ display: 'inline-block', verticalAlign: 'middle' }} />
          : total === 0
            ? 'No records'
            : <>Showing <b>{start + 1}–{Math.min(start + pageSize, total)}</b> of <b>{total}</b>{unit ? ` ${unit}` : null}</>}
        {!loading && note != null && <> · {note}</>}
      </span>
      {showNav && (
        <div className="wl-pg__ctrls">
          {onPageSize && (
            <span className="wl-pg__rows">
              Rows per page
              <RowsPerPageSelect value={pageSize} options={pageSizeOptions} onChange={onPageSize} />
            </span>
          )}
          <button type="button" className="wl-pg__btn" disabled={loading || cur <= 1} onClick={() => go(cur - 1)}>Prev</button>
          {!loading && pageWindow(cur, pages).map((n, i) => n === 0 ? (
            <span key={`gap${i}`} className="wl-pg__gap" aria-hidden="true">…</span>
          ) : (
            <button key={n} type="button" className={`wl-pg__num${n === cur ? ' is-active' : ''}`}
              aria-current={n === cur ? 'page' : undefined} onClick={() => go(n)}>{n}</button>
          ))}
          <button type="button" className="wl-pg__btn" disabled={loading || cur >= pages} onClick={() => go(cur + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
