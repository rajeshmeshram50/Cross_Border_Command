import { useCallback, useState } from 'react';
import { MasterPopupButton } from '../master-kit/MasterPopup';
import { vaultDealPickAll, type VaultDealDocsSource, type VaultDealSelection } from './VaultDealDocs';
import type { VaultDealCheck } from './VaultDealTable';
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
  const checkFor = (docsOf: (leadId: number) => VaultDealDocsSource | undefined): VaultDealCheck => ({
    state: r => {
      const src = docsOf(r.id);
      const sel = get(r.id);
      return { on: sel?.docs.length ?? 0, total: src ? vaultDealPickAll(src, sel)?.docs.length ?? 0 : 0 };
    },
    onToggle: (r, on) => {
      const src = docsOf(r.id);
      const cur = get(r.id);
      pick(r.id, on && src ? vaultDealPickAll(src, cur) : cur && { ...cur, docs: [] });
    },
  });
  const list: VaultDealPick[] = Object.entries(picks).filter(([, s]) => s.docs.length > 0).map(([id, s]) => ({ leadId: Number(id), ...s }));
  return { pick, get, checkFor, clear, list, count: list.reduce((n, p) => n + p.docs.length, 0) };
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
