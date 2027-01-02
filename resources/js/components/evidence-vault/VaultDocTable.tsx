import { useRef, useState, type ReactNode } from 'react';
import { MasterTable, type MasterColumn } from '../master-kit/MasterTable';
import { MkBadge, MkCode, MkDash, MkFile, MkEntity, MkLine, MkPill, MkSr } from '../master-kit/MasterCells';
import TableFooter from '../ui/TableFooter';
import Tooltip from '../ui/Tooltip';
import ClmAuthListPopup, { splitList, type ClmAuthority } from '../../pages/clm/shared/ClmAuthListPopup';
import { clmFetchAll } from '../../pages/clm/shared/clmShared';
import { VAULT_POPUP_Z } from './vaultConfig';
import { VaultEmpty } from './VaultEmpty';
import { isInactiveVaultDoc, type VaultDoc, type VaultStatus } from './vaultTypes';
import './evidence-vault.css';

const PAGE_SIZE = 5;

const NUM_FITS = 16;

export const VAULT_STATUS_TONE: Record<VaultStatus, 'green' | 'amber' | 'red'> = {
  Verified: 'green',
  Signed: 'green',
  Expiring: 'amber',
  Pending: 'red',
};

const DAY = 86400000;

const AUTH_FITS = 20;

let authorityReq: Promise<ClmAuthority[]> | null = null;
const loadAuthorities = () => {
  authorityReq ??= clmFetchAll<ClmAuthority>('/clm/authorities', { next_code: 0 }).catch(() => {
    authorityReq = null;
    return [];
  });
  return authorityReq;
};

export function VaultAuthority({ doc }: { doc: VaultDoc }) {
  const [list, setList] = useState<ClmAuthority[] | null>(null);
  const names = splitList(doc.authority);
  if (!names.length) return <MkDash />;
  const more = names.length - 1;
  return (
    <span className="evv-auth">
      <Tooltip label={names[0]} disabled={names[0].length <= AUTH_FITS}>
        <span className="evv-auth__first">{names[0]}</span>
      </Tooltip>
      {more > 0 && (
        <Tooltip label={`View all ${names.length} issuing authorities`}>
          <span className="evv-auth__more"><MkBadge tone="teal" onClick={() => void loadAuthorities().then(setList)}>+{more}</MkBadge></span>
        </Tooltip>
      )}
      {list && (
        <ClmAuthListPopup code={doc.doc_code || doc.reference || '—'} docName={doc.name} noun="Document" tokens={names} names={names}
          authorities={list} zIndex={VAULT_POPUP_Z + 10} onClose={() => setList(null)} />
      )}
    </span>
  );
}

export const vaultFileName = (d: VaultDoc): string | null => {
  const name = d.attachment && d.attachment !== '—' ? d.attachment : null;
  return d.attachment_url ? (name ?? 'Attachment') : name;
};

export function VaultReqPill({ doc }: { doc: VaultDoc }) {
  return doc.requirement === 'M' ? <MkPill tone="cyan" dot>Mandatory</MkPill> : <MkPill tone="grey" dot>Optional</MkPill>;
}

export function VaultStatusPill({ doc }: { doc: VaultDoc }) {
  return <MkPill tone={VAULT_STATUS_TONE[doc.status] ?? 'red'} dot>{doc.status}</MkPill>;
}

function ExpiryCell({ date }: { date?: string | null }) {
  if (!date) return <span className="evv-na">N/A</span>;
  const due = new Date(date).getTime();
  const days = Number.isNaN(due) ? null : Math.ceil((due - Date.now()) / DAY);
  if (days === null) return <span className="evv-date">{date}</span>;
  const note = days < 0 ? `Expired ${Math.abs(days)} day(s) ago` : `Expires in ${days} day(s)`;
  return <Tooltip label={note}><span className="evv-date">{date}</span></Tooltip>;
}

export function VaultDocTable({ rows, authorityLabel, renderActions, onDownload, empty = <VaultEmpty title="No documents yet" />, alwaysFooter, skeleton }: {
  rows: VaultDoc[];
  authorityLabel: string;
  renderActions: (doc: VaultDoc) => ReactNode;
  onDownload?: (doc: VaultDoc) => Promise<void>;
  empty?: ReactNode;
  alwaysFooter?: boolean;
  skeleton?: (columns: MasterColumn<VaultDoc>[]) => ReactNode;
}) {
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState<ReadonlySet<VaultDoc>>(new Set());
  const running = useRef(new Set<VaultDoc>());
  const download = async (d: VaultDoc) => {
    if (!onDownload || running.current.has(d)) return;
    running.current.add(d);
    setSaving(prev => new Set(prev).add(d));
    try { await onDownload(d); } finally {
      running.current.delete(d);
      setSaving(prev => { const next = new Set(prev); next.delete(d); return next; });
    }
  };
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const cur = Math.min(page, pages);
  const start = (cur - 1) * PAGE_SIZE;
  const shown = rows.slice(start, start + PAGE_SIZE);

  const columns: MasterColumn<VaultDoc>[] = [
    { key: 'sr', label: 'Sr. No', width: 56, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'name', label: 'Document Name', width: 120, align: 'left', render: d => <span className="evv-doc__nm"><MkEntity title={d.name || '—'} fit>{isInactiveVaultDoc(d) && <MkLine>Inactive in CLM master</MkLine>}</MkEntity></span> },
    { key: 'num', label: 'License / Number', width: 128, align: 'left', render: d => (d.reference ? <Tooltip label={d.reference} disabled={d.reference.length <= NUM_FITS}><span className="evv-num"><MkCode code={d.reference} /></span></Tooltip> : <MkDash />) },
    { key: 'auth', label: authorityLabel, width: 144, align: 'left', render: d => <VaultAuthority doc={d} /> },
    { key: 'issue', label: 'Issue Date', width: 84, render: d => (d.issue_date ? <span className="evv-date">{d.issue_date}</span> : <span className="evv-na">N/A</span>) },
    { key: 'expiry', label: 'Expiry', width: 84, render: d => <ExpiryCell date={d.expiry_date} /> },
    { key: 'req', label: 'Required Status', width: 128, render: d => <VaultReqPill doc={d} /> },
    { key: 'file', label: 'Attachment', width: 200, render: d => (onDownload && d.attachment_url
      ? <MkFile name={vaultFileName(d)} onView={() => window.open(d.attachment_url!, '_blank', 'noopener')} busy={saving.has(d) ? 'download' : null} disabled={saving.has(d)} onDownload={() => void download(d)} />
      : <MkFile name={vaultFileName(d)} url={d.attachment_url} none="Not uploaded" />) },
    { key: 'status', label: 'Status', width: 90, render: d => <VaultStatusPill doc={d} /> },
    { key: 'acts', label: 'Actions', width: 112, render: renderActions },
  ];

  if (skeleton) return <>{skeleton(columns)}</>;

  return (
    <>
      <MasterTable
        className="evv-tbl"
        columns={columns}
        rows={shown}
        rowKey={(d, i) => `${d.doc_code ?? d.db_id ?? 'doc'}-${start + i}`}
        rowClassName={d => (isInactiveVaultDoc(d) ? 'evv-row-off' : undefined)}
        empty={empty}
      />
      {(rows.length > PAGE_SIZE || (alwaysFooter && rows.length > 0)) && (
        <TableFooter plain total={rows.length} page={cur} pageSize={PAGE_SIZE} onPage={setPage} unit={rows.length === 1 ? 'document' : 'documents'} />
      )}
    </>
  );
}
