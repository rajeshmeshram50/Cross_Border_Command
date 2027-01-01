import { useState, type ReactNode } from 'react';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupTableBox } from '../master-kit/MasterPopup';
import { MasterTable, type MasterColumn } from '../master-kit/MasterTable';
import { MkDash, MkLine, MkEntity, MkPill, MkSr, type MkTone } from '../master-kit/MasterCells';
import { MasterIcon } from '../master-kit/MasterIcon';
import TableFooter from '../ui/TableFooter';
import Tooltip from '../ui/Tooltip';
import { downloadFile } from '../../utils/downloadFile';
import { VaultDocSection, vaultStatusPills } from './VaultDocSection';
import { VaultAuthority, VaultStatusPill, vaultFileName } from './VaultDocTable';
import { VAULT_ICON } from './vaultIcons';
import { VaultFootChip } from './VaultFooter';
import { VaultEmpty } from './VaultEmpty';
import { VAULT_POPUP_Z } from './vaultConfig';
import { isInactiveVaultDoc, type VaultDoc } from './vaultTypes';
import './evidence-vault.css';

export type VaultStdCategory = 'dd' | 'kyc' | 'tl';

export interface VaultStdRow {
  doc: VaultDoc;
  cat: VaultStdCategory;
}

const PAGE_SIZE = 5;

const CATEGORY: Record<VaultStdCategory, { label: string; tone: MkTone; violet?: boolean }> = {
  dd: { label: 'Company Due Diligence', tone: 'cyan' },
  kyc: { label: 'Owner KYC', tone: 'sky', violet: true },
  tl: { label: 'Trade License', tone: 'amber' },
};

const FILE_FITS = 18;

function FileChip({ name }: { name: string | null }) {
  if (!name) return <MkDash />;
  return (
    <Tooltip label={name} disabled={name.length <= FILE_FITS}>
      <span className="evv-file">{VAULT_ICON.file}<span>{name}</span></span>
    </Tooltip>
  );
}

export function VaultStdOverview({ code, name, rows, renderActions, onClose }: {
  code: string;
  name: string;
  rows: VaultStdRow[];
  renderActions: (row: VaultStdRow) => ReactNode;
  onClose: () => void;
}) {
  const [page, setPage] = useState(1);
  const [downloading, setDownloading] = useState(false);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const cur = Math.min(page, pages);
  const start = (cur - 1) * PAGE_SIZE;
  const shown = rows.slice(start, start + PAGE_SIZE);
  const docs = rows.map(r => r.doc);
  const withFile = docs.filter(d => !!d.attachment_url);

  const downloadAll = async () => {
    setDownloading(true);
    try {
      for (const d of withFile) await downloadFile(d.attachment_url, vaultFileName(d) ?? `${d.name}.pdf`);
    } finally {
      setDownloading(false);
    }
  };

  const columns: MasterColumn<VaultStdRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 62, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'doc', label: 'Document', width: 160, grow: true, align: 'left',
      render: ({ doc }) => (
        <MkEntity title={doc.name || '—'} fit>
          {doc.reference && <MkLine teal>{doc.reference}</MkLine>}
          {isInactiveVaultDoc(doc) && <MkLine>Inactive in CLM master</MkLine>}
        </MkEntity>
      ) },
    { key: 'cat', label: 'Category', width: 170, render: ({ cat }) => <span className={CATEGORY[cat].violet ? 'evv-cat is-violet' : 'evv-cat'}><MkPill tone={CATEGORY[cat].tone} type>{CATEGORY[cat].label}</MkPill></span> },
    { key: 'auth', label: 'Issuing Authority', width: 140, align: 'left', render: ({ doc }) => <VaultAuthority doc={doc} /> },
    { key: 'req', label: 'Required Status', width: 120, render: ({ doc }) => (doc.requirement === 'M' ? <MkPill tone="cyan">Mandatory</MkPill> : <MkPill tone="grey">Optional</MkPill>) },
    { key: 'file', label: 'Attachment', width: 170, render: ({ doc }) => <FileChip name={vaultFileName(doc)} /> },
    { key: 'status', label: 'Status', width: 110, render: ({ doc }) => <VaultStatusPill doc={doc} /> },
    { key: 'acts', label: 'Action', width: 156, render: renderActions },
  ];

  return (
    <MasterPopup
      className="evv-std-ov"
      formHeader
      width={1180}
      zIndex={VAULT_POPUP_Z}
      icon={VAULT_ICON.list}
      title="Standard Documents · Overview"
      sub={`${code ? `${code} · ` : ''}${name} — Company Due Diligence, Owner KYC & Trade Licenses in one list.`}
      busy={downloading}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Documents of <VaultFootChip>{code || name}</VaultFootChip></MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
          <MasterPopupButton primary busy={downloading} disabled={!withFile.length} onClick={() => void downloadAll()}>
            {MasterIcon.download()}Download All
          </MasterPopupButton>
        </>
      )}
    >
      <VaultDocSection
        icon={VAULT_ICON.file}
        title="All Standard Documents"
        sub="One-time KYC, due diligence & licence records"
        pills={vaultStatusPills(docs)}
        count={rows.length}
      >
        <MasterPopupTableBox>
          <MasterTable
            columns={columns}
            rows={shown}
            rowKey={({ doc, cat }, i) => `${cat}-${doc.doc_code ?? doc.db_id ?? 'doc'}-${start + i}`}
            rowClassName={({ doc }) => (isInactiveVaultDoc(doc) ? 'evv-row-off' : undefined)}
            empty={<VaultEmpty title="No standard documents yet" />}
          />
        </MasterPopupTableBox>
        {rows.length > 0 && (
          <TableFooter plain total={rows.length} page={cur} pageSize={PAGE_SIZE} onPage={setPage} unit="documents" />
        )}
      </VaultDocSection>
    </MasterPopup>
  );
}
