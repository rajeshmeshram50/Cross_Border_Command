import { useEffect, useState, type ReactNode } from 'react';
import { Shimmer } from '../../../components/ui/Shimmer';
import {
  MasterPanel, MasterToolbar, MasterSearch, MasterScrollArea, MasterTable, MasterListEmpty, TableFooter,
  type MasterColumn,
} from '../../../components/master-kit';
import { usePagedList } from './clmShared';
import './clm-list-pane.css';

export type ClmListPaneProps<R> = {
  endpoint: string;
  reloadKey: number;
  params?: Record<string, string | number>;
  tabs: ReactNode;
  subTabs?: (meta: Record<string, unknown>) => ReactNode;
  columns: (start: number) => MasterColumn<R>[];
  isOff?: (row: R) => boolean;
  searchName: string;
  placeholder: string;
  toSearch?: (typed: string) => string;
  unit: [string, string];
  emptyIcon: ReactNode;
  addLabel: string;
  emptyLead: string;
  emptyTail?: ReactNode;
  searchHint: string;
  onFirstPage?: (rows: R[]) => void;
  onTotal?: (total: number) => void;
};

export default function ClmListPane<R extends { id: number }>({
  endpoint, reloadKey, params, tabs, subTabs, columns, isOff, searchName, placeholder, toSearch, unit, emptyIcon, addLabel, emptyLead, emptyTail, searchHint, onFirstPage, onTotal,
}: ClmListPaneProps<R>) {
  const { rows, total, booted, loading, search, setSearch, page, setPage, rpp, setRpp, meta } = usePagedList<R>(endpoint, reloadKey, params);
  const [box, setBox] = useState(search);

  useEffect(() => {
    if (page === 1 && rows.length) onFirstPage?.(rows);
  }, [page, rows, onFirstPage]);
  useEffect(() => { if (booted) onTotal?.(total); }, [booted, total, onTotal]);

  const start = (page - 1) * rpp;
  const cols = columns(start);
  const shimmer = !booted || loading;
  const shimCols: MasterColumn<number>[] = cols.map(({ key, label, width, grow, share, align, indent }) => ({
    key, label, width, grow, share, align, indent,
    render: () => <Shimmer width={align === 'left' ? '80%' : '60%'} height={12} className="clp-shim" />,
  }));

  return (
    <MasterPanel>
      <MasterToolbar tabs={tabs}>
        <MasterSearch name={searchName} value={box} onSearch={v => { setBox(v); setSearch(toSearch ? toSearch(v) : v); }} placeholder={placeholder} />
      </MasterToolbar>

      {subTabs?.(meta)}

      <MasterScrollArea>
        {shimmer ? (
          <MasterTable columns={shimCols} rows={Array.from({ length: rpp }, (_, i) => i)} rowKey={i => i} className="clp-tbl is-shim" empty="" />
        ) : rows.length === 0 ? (
          <MasterListEmpty className="clp-empty" icon={emptyIcon} title={search ? `No ${unit[1]} match` : `No ${unit[1]} set up yet`}>
            {search
              ? searchHint
              : <>{emptyLead} Use <b>{addLabel}</b>{emptyTail ?? ' to create the first one.'}</>}
          </MasterListEmpty>
        ) : (
          <MasterTable columns={cols} rows={rows} rowKey={r => r.id} rowClassName={r => (isOff?.(r) ? 'is-off' : undefined)} className="clp-tbl" empty="" />
        )}
      </MasterScrollArea>

      <TableFooter
        unit={total === 1 ? unit[0] : unit[1]}
        total={total}
        page={page}
        pageSize={rpp}
        onPage={setPage}
        onPageSize={n => { setRpp(n); setPage(1); }}
        loading={!booted}
      />
    </MasterPanel>
  );
}
