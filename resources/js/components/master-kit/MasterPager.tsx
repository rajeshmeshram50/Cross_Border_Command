/** MasterPager: the shared WorklistPager with the kit's teal look (WorklistPager itself is unchanged). */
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
  /** Dims the pager while a new page is loading. */
  refetching?: boolean;
  /** Rows not loaded yet: the count shimmers and the buttons are inert. */
  loading?: boolean;
  /** Inside a popup card: no band, no border. */
  plain?: boolean;
  /** Hide the page buttons when everything fits on one page. */
  hideNavWhenSinglePage?: boolean;
  /** Noun after the count, e.g. "suppliers". */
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
