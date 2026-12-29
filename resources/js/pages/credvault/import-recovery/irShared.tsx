import type { PageMeta, TransferRow } from '../cvApi';
import {
  MasterToolbar, MasterToolbarTitle, MkClip, MkCodeChip, MkDash, MkId, MkLine, MkPill, MkSr, MkTag, MkTwoLine, TableFooter, type MasterColumn,
} from '../../../components/master-kit';
import { CvEmpty, CvTable, DateCell, PersonCell, Svg, bytes } from '../shared';

export const IR_I = {
  up: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  down: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  check: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  unlock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  sheet: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/><line x1="12" y1="11" x2="12" y2="19"/>',
  code: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><polyline points="10 13 8 15 10 17"/><polyline points="14 13 16 15 14 17"/>',
  db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>',
  warn: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  hist: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>',
  zip: '<path d="M21 8v13H3V3h12l6 5z"/><line x1="10" y1="3" x2="10" y2="5"/><line x1="10" y1="7" x2="10" y2="9"/><line x1="10" y1="11" x2="10" y2="13"/><rect x="8.5" y="14" width="3" height="4" rx=".8"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  team: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/>',
  globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  tick: '<polyline points="20 6 9 17 4 12"/>',
  chev: '<polyline points="9 18 15 12 9 6"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
};

export function fmtIcon(f?: string | null): string {
  const k = String(f ?? '').toLowerCase();
  if (k === 'json') return IR_I.code;
  if (k === 'xlsx' || k === 'excel' || k === 'xml' || k === 'excel 2003' || k === 'sample') return IR_I.sheet;
  return IR_I.file;
}

const start = (meta: PageMeta | null) => (meta ? (meta.current_page - 1) * meta.per_page : 0);
const cols = (kind: 'import' | 'backup', from: number): MasterColumn<TransferRow>[] => {
  const by: MasterColumn<TransferRow> = { key: 'by', label: kind === 'import' ? 'Imported By' : 'Downloaded By', width: 190, align: 'left',
    render: t => <PersonCell name={t.by_me ? 'You' : t.by}>{t.by_role && <MkLine>{t.by_role}</MkLine>}</PersonCell> };
  const fmt: MasterColumn<TransferRow> = { key: 'fmt', label: 'Format', width: 110, render: t => <MkPill icon={<Svg d={fmtIcon(t.format)} />}>{t.format_label || 'CSV'}</MkPill> };
  const lead: MasterColumn<TransferRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 56, render: (_t, i) => <MkSr n={from + i + 1} /> },
    { key: 'id', label: kind === 'import' ? 'Import ID' : 'Backup ID', width: 110, render: t => <MkCodeChip>{t.code}</MkCodeChip> },
    { key: 'on', label: kind === 'import' ? 'Imported On' : 'Downloaded On', width: 120, render: t => <DateCell iso={t.at} /> },
    by,
  ];
  if (kind === 'import') {
    return [...lead,
    { key: 'file', label: 'File', width: 260, align: 'left',
      render: t => <MkTwoLine title={<MkClip text={t.file_name || '—'} max={34} />} sub={`${t.source ?? ''} · into ${t.scope_label ?? 'My Vault'}`} /> },
      fmt,
    { key: 'n', label: 'Imported', width: 90, render: t => <MkId>{t.items}</MkId> },
    { key: 'skip', label: 'Skipped', width: 90, render: t => <MkId>{t.skipped || 0}</MkId> },
    { key: 'weak', label: 'Weak', width: 90, render: t => <MkPill dot tone={t.weak ? 'crimson' : 'grey'}>{t.weak}</MkPill> },
    { key: 'dup', label: 'Duplicates', width: 100, render: t => <MkPill dot tone={t.duplicates ? 'amber' : 'grey'}>{t.duplicates}</MkPill> },
    ];
  }
  const ok = (t: TransferRow) => t.status !== 'failed';
  return [...lead, fmt,
  { key: 'scope', label: 'Scope', width: 120, render: t => (t.scope_label ? <MkTag>{t.scope_label}</MkTag> : <MkDash />) },
  { key: 'n', label: 'Items', width: 80, render: t => (ok(t) ? <MkId>{t.items}</MkId> : <MkDash />) },
  { key: 'size', label: 'Size', width: 90, render: t => (ok(t) && t.size_bytes ? <MkId>{bytes(t.size_bytes)}</MkId> : <MkDash />) },
  { key: 'lock', label: 'Protection', width: 160,
    render: t => (t.locked ? <MkPill tone="cyan" icon={<Svg d={IR_I.lock} />}>Password locked</MkPill> : <MkPill tone="grey" icon={<Svg d={IR_I.unlock} />}>Not locked</MkPill>) },
  { key: 'status', label: 'Status', width: 130, render: t => <MkPill dot tone={ok(t) ? 'green' : 'crimson'} title={t.failure_reason ?? undefined}>{ok(t) ? 'Downloaded' : 'Failed'}</MkPill> },
  ];
};

export function HistoryCard({ kind, rows, meta, loading, error, onPage, onPageSize, searching, shimmer }: {
  kind: 'import' | 'backup'; rows: TransferRow[]; meta: PageMeta | null; loading: boolean; error: string; onPage: (p: number) => void;
  onPageSize?: (n: number) => void; searching?: boolean; shimmer?: boolean;
}) {
  const imp = kind === 'import';
  return (
    <>
      <MasterToolbar tabs={<MasterToolbarTitle icon={<Svg d={IR_I.hist} />} count={meta?.total ?? null}
        title={imp ? 'Imported Credentials History' : 'Downloaded Backup History'}
        sub={imp ? 'Every import into My Vault — who ran it, which file and what was checked' : 'Every backup download — format, scope and whether it was password-locked'} />} />
      <CvTable columns={cols(kind, start(meta))} rows={error ? [] : rows} rowKey={t => t.id} loading={!!shimmer || (loading && !rows.length)} skeletonRows={3}
        empty={<CvEmpty icon={error ? IR_I.warn : IR_I.hist}
          title={error ? 'Could not load the history' : searching ? 'No matching records' : 'Nothing here yet'}
          sub={error || (searching ? 'Nothing matches your search. Try a different word or clear the search.' : imp ? 'Imports you run will be listed here.' : 'Backups you download will be listed here.')} />} />
      <TableFooter loading={loading} unit={imp ? 'imports' : 'backups'} total={error ? 0 : meta?.total ?? 0}
        page={meta?.current_page ?? 1} pageSize={meta?.per_page ?? 10} onPage={onPage} onPageSize={onPageSize} />
    </>
  );
}
