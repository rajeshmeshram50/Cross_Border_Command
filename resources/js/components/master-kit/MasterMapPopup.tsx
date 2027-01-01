/**
 * The one "Map …" list popup of the 5 master modules (Figma: Map Product Suppliers).
 * - MasterMapCard: the card (title, count, sub, search, Map button) with the mapped rows, 5 a page, and
 *   the plain pager. Usable on its own (a form step that lists the same rows).
 * - MasterMapFrame: the popup around it (Figma's map header, note "Changes apply to X", Cancel / Save Mapping).
 * - MasterMapPopup: both together.
 * A module passes only its own texts, columns, rows, search match and Map button.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ShimmerTable } from '../ui/Shimmer';
import TableFooter from '../ui/TableFooter';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupSearch, MasterPopupTableBox, MasterPopupEmpty,
} from './MasterPopup';
import { MasterTable, type MasterColumn } from './MasterTable';
import { MasterIcon } from './MasterIcon';

const svg = (d: ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const ICO = {
  info: svg(<><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>, 13),
  check: MasterIcon.check(14, 2.2),
};

/** Figma: 5 mapped rows a page. */
const PAGE_SIZE = 5;

export type MasterMapCardProps<T> = {
  /** Card: "Mapped Product Suppliers", the line under it, and its icon. */
  icon: ReactNode;
  cardTitle: ReactNode;
  cardSub?: ReactNode;
  /** The Map button (with its own tooltip / disabled rule). */
  action?: ReactNode;
  /** Every mapped row (not yet searched); the card count. */
  rows: T[];
  rowKey: (row: T, i: number) => string | number;
  /** Columns; a function gets the page's first index, for the Sr. No. */
  columns: MasterColumn<T>[] | ((start: number) => MasterColumn<T>[]);
  /** Search: placeholder + what a row matches on. No `match` (or searchable false), no search box. */
  searchPlaceholder?: string;
  match?: (row: T, q: string) => boolean;
  searchable?: boolean;
  /** No Prev / Next when every row fits on one page. */
  hideNavWhenSinglePage?: boolean;
  /** Pager word: "suppliers", "products", "consignees". */
  unit: string;
  /** Nothing mapped yet. */
  emptyTitle: ReactNode;
  emptyText?: ReactNode;
  emptyClassName?: string;
  /** Rows still loading: shimmer rows, no count, no search. */
  loading?: boolean;
  skeleton?: (columns: MasterColumn<T>[]) => ReactNode;
};

export function MasterMapCard<T>(props: MasterMapCardProps<T>) {
  const { rows, match, loading } = props;
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);

  // A row was just mapped: clear the search and show the last page, where the new row is.
  // From 0 rows it is the first load (and one new row is on page 1 anyway), so no jump.
  const prevLen = useRef(loading ? null : rows.length);
  useEffect(() => {
    if (loading) return;
    if (prevLen.current && rows.length > prevLen.current) {
      setQ('');
      setPage(Math.ceil(rows.length / PAGE_SIZE));
    }
    prevLen.current = rows.length;
  }, [rows.length, loading]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle && match ? rows.filter(r => match(r, needle)) : rows;
  }, [rows, q, match]);
  // Clamped, so removing the last row of a page falls back to the page before.
  const pageSafe = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)));
  const start = (pageSafe - 1) * PAGE_SIZE;
  const paged = shown.slice(start, start + PAGE_SIZE);
  const columns = typeof props.columns === 'function' ? props.columns(start) : props.columns;
  // Shown even with nothing mapped yet, as in Figma; hidden only while loading.
  const canSearch = !!match && props.searchable !== false && !loading;

  return (
    <MasterPopupCard icon={props.icon} title={props.cardTitle} count={loading ? undefined : rows.length || undefined}
      sub={props.cardSub}
      actions={<>
        {canSearch && <MasterPopupSearch value={q} onChange={v => { setQ(v); setPage(1); }} placeholder={props.searchPlaceholder ?? 'Search…'} />}
        {props.action}
      </>}>
      {loading ? (
        <MasterPopupTableBox>{props.skeleton ? props.skeleton(columns) : <ShimmerTable rows={3} cols={columns.length} />}</MasterPopupTableBox>
      ) : rows.length === 0 ? (
        <MasterPopupEmpty className={props.emptyClassName} icon={props.icon} title={props.emptyTitle}>{props.emptyText}</MasterPopupEmpty>
      ) : (
        <>
          <MasterPopupTableBox>
            <MasterTable columns={columns} rows={paged} rowKey={props.rowKey} empty={`No mapped ${props.unit} match your search.`} />
          </MasterPopupTableBox>
          {shown.length > 0 && (
            <TableFooter plain total={shown.length} page={pageSafe} pageSize={PAGE_SIZE} onPage={setPage} unit={props.unit} hideNavWhenSinglePage={props.hideNavWhenSinglePage} />
          )}
        </>
      )}
    </MasterPopupCard>
  );
}

export type MasterMapFrameProps = {
  /** Header: icon, "Map Product Suppliers · P-001", "<name> — link suppliers with price & GST." */
  icon: ReactNode;
  title: string;
  sub?: ReactNode;
  /** Figma 1100px; a list with more columns may pass its own. */
  width?: number;
  zIndex?: number;
  /** Saving: the popup and its buttons are locked. */
  busy?: boolean;
  onClose: () => void;
  /** Footer note, e.g. <>Changes apply to <b>P-001</b></>. */
  note?: ReactNode;
  /** Icon of the note; the i in a circle when left out. */
  noteIcon?: ReactNode;
  /** Save Mapping; leave out for a popup with only Cancel. */
  onSave?: () => void;
  saveDisabled?: boolean;
  /** Still loading: no Save Mapping yet. */
  loading?: boolean;
  /** Extra class on the popup box, for a module's own cell styles. */
  className?: string;
  children?: ReactNode;
};

export function MasterMapFrame(props: MasterMapFrameProps) {
  const { busy } = props;
  return (
    /* formHeader: Figma's map header (deep teal, ring on the right, 50px icon, 19px title). */
    <MasterPopup formHeader width={props.width ?? 1100} zIndex={props.zIndex} busy={busy}
      icon={props.icon} title={props.title} sub={props.sub} onClose={props.onClose} className={props.className}
      footerStart={props.note != null ? <MasterPopupNote icon={props.noteIcon ?? ICO.info}>{props.note}</MasterPopupNote> : undefined}
      footer={<>
        <MasterPopupButton onClick={props.onClose} disabled={busy}>Cancel</MasterPopupButton>
        {props.onSave && !props.loading && (
          <MasterPopupButton primary onClick={props.onSave} busy={busy} disabled={props.saveDisabled}>
            {ICO.check}{busy ? 'Saving…' : 'Save Mapping'}
          </MasterPopupButton>
        )}
      </>}>
      {props.children}
    </MasterPopup>
  );
}

/** Frame + card; `children` are nested popups (Map form, origin chooser) that stack above it. */
export function MasterMapPopup<T>(props: MasterMapFrameProps & Omit<MasterMapCardProps<T>, 'icon'> & { cardIcon?: ReactNode }) {
  const { children, cardIcon, ...rest } = props;
  return (
    <MasterMapFrame {...rest}>
      <MasterMapCard {...rest} icon={cardIcon ?? props.icon} />
      {children}
    </MasterMapFrame>
  );
}
