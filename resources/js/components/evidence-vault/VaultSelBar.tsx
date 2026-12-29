import { useCallback, useState } from 'react';
import { MasterPopupButton } from '../master-kit/MasterPopup';
import type { VaultDealSelection } from './VaultDealDocs';
import { VAULT_ICON } from './vaultIcons';
import './evidence-vault.css';

export interface VaultDealPick extends VaultDealSelection {
  leadId: number;
}

export function useVaultDealPicks() {
  const [picks, setPicks] = useState<Record<number, VaultDealSelection>>({});
  const pick = useCallback((leadId: number, sel: VaultDealSelection | null) => setPicks(prev => {
    if (sel) return { ...prev, [leadId]: sel };
    if (!(leadId in prev)) return prev;
    const next = { ...prev };
    delete next[leadId];
    return next;
  }), []);
  const clear = useCallback(() => setPicks({}), []);
  const get = (leadId: number) => picks[leadId] ?? null;
  const list: VaultDealPick[] = Object.entries(picks).filter(([, s]) => s.docs.length > 0).map(([id, s]) => ({ leadId: Number(id), ...s }));
  return { pick, get, clear, list, count: list.reduce((n, p) => n + p.docs.length, 0) };
}

export function VaultSelBar({ count, deals, onClear, onSend }: {
  count: number;
  deals: number;
  onClear: () => void;
  onSend: () => void;
}) {
  if (!count) return null;
  return (
    <div className="evv-sel">
      <span className="evv-sel__ic">{VAULT_ICON.tick}</span>
      <span className="evv-sel__tx">
        <b>{count} document{count === 1 ? '' : 's'} selected</b>
        <small>across {deals} transaction{deals === 1 ? '' : 's'}</small>
      </span>
      <MasterPopupButton onClick={onClear}>Clear</MasterPopupButton>
      <MasterPopupButton primary onClick={onSend}>{VAULT_ICON.send}Send For Signature</MasterPopupButton>
    </div>
  );
}
