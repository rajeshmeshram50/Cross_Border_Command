import type { ReactNode } from 'react';
import { MasterPopupButton, MasterPopupFooter } from '../master-kit/MasterPopup';
import { MkPill } from '../master-kit/MasterCells';
import Tooltip from '../ui/Tooltip';
import { VAULT_ICON } from './vaultIcons';
import './evidence-vault.css';

export function VaultFootChip({ children }: { children: ReactNode }) {
  return <span className="evv-fchip"><MkPill tone="cyan">{children}</MkPill></span>;
}

export function VaultFooter({ updated, exportTip, exporting, uploading, onExport, onClose }: {
  updated: string;
  exportTip: string;
  exporting: boolean;
  uploading: boolean;
  onExport: () => void;
  onClose: () => void;
}) {
  return (
    <MasterPopupFooter start={(
      <div className="evv-foot">
        <span className="evv-foot__upd">Last updated:&nbsp;<strong>{updated || '—'}</strong></span>
        <i className="evv-foot__div" aria-hidden="true" />
        <span className="evv-foot__by">{VAULT_ICON.shield}Vault managed by Compliance Team</span>
      </div>
    )}>
      <MasterPopupButton onClick={onClose} disabled={uploading} title={uploading ? 'Please wait — an upload is in progress' : undefined}>
        {VAULT_ICON.close}{uploading ? 'Uploading…' : 'Close Vault'}
      </MasterPopupButton>
      <Tooltip label={exportTip}>
        <span className="evv-foot__tip">
          <MasterPopupButton primary busy={exporting} onClick={onExport}>
            {VAULT_ICON.download}{exporting ? 'Exporting…' : 'Export All'}
          </MasterPopupButton>
        </span>
      </Tooltip>
    </MasterPopupFooter>
  );
}
