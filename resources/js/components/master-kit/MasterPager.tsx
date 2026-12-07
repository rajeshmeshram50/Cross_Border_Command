/**
 * MasterPager: the Supplier / Product list pager, as a shared piece.
 *
 *   <MasterPager total={total} page={page} pageSize={rpp} onPage={setPage}
 *     onPageSize={n => { setRpp(n); setPage(1); }} />
 *
 * It is the app's WorklistPager ("Showing 1–10 of 42" · Rows per page ·
 * "1 / 5" · ‹ ›) with the Product list's teal look. WorklistPager itself is
 * used as-is, not edited, so every other screen that uses it is unaffected.
 */
import WorklistPager from '../ui/WorklistPager';
import './MasterPager.css';

export function MasterPager({ total, page, pageSize, onPage, onPageSize, pageSizeOptions = [10, 25, 50], refetching, loading, plain, hideNavWhenSinglePage, unit }: {
  total: number;
  /** Current page, 1-based. */
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  /** Shows the Rows-per-page selector when given. */
  onPageSize?: (size: number) => void;
  pageSizeOptions?: number[];
  /** Dims the pager while a new page is loading (same as the Supplier list). */
  refetching?: boolean;
  /** Rows not loaded yet: the count shimmers and the buttons are inert. */
  loading?: boolean;
  /** Inside a popup card: no band, no border (Supplier map popups). */
  plain?: boolean;
  /** Hide the page buttons when everything fits on one page. */
  hideNavWhenSinglePage?: boolean;
  /** What the rows are: "Showing 1–3 of 3 suppliers". */
  unit?: string;
}) {
  return (
    <WorklistPager
      className={`tc-wl-pag mk-wlpag${plain ? ' is-plain' : ''}${refetching ? ' is-refetching' : ''}`}
      total={total}
      page={page}
      pageSize={pageSize}
      onPage={onPage}
      onPageSize={onPageSize}
      pageSizeOptions={pageSizeOptions}
      loading={loading}
      hideNavWhenSinglePage={hideNavWhenSinglePage}
      unit={unit}
    />
  );
}
