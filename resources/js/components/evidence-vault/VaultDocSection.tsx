import type { ReactNode } from 'react';
import { MasterPopupCard } from '../master-kit/MasterPopup';
import { MkBadge, MkPill } from '../master-kit/MasterCells';
import type { VaultDoc, VaultStatus } from './vaultTypes';
import './evidence-vault.css';

export interface VaultDocSectionPill {
  key: string;
  tone: 'green' | 'amber' | 'red';
  text: string;
}

export const vaultStatusPills = (rows: VaultDoc[]): VaultDocSectionPill[] => {
  const n = (test: (s: VaultStatus) => boolean) => rows.filter(d => test(d.status)).length;
  const verified = n(s => s === 'Verified' || s === 'Signed');
  const expiring = n(s => s === 'Expiring');
  const pending = n(s => s === 'Pending');
  return [
    ...(verified ? [{ key: 'ok', tone: 'green' as const, text: `Verified ${verified}` }] : []),
    ...(expiring ? [{ key: 'exp', tone: 'amber' as const, text: `Expiring ${expiring}` }] : []),
    ...(pending ? [{ key: 'pd', tone: 'red' as const, text: `Pending ${pending}` }] : []),
  ];
};

export const VAULT_UNIT = {
  doc: ['Document', 'Documents'],
  shipment: ['Shipment', 'Shipments'],
} as const;

export function VaultDocSection({ icon, title, sub, pills, count, unit, children }: {
  icon: ReactNode;
  title: string;
  sub: string;
  pills: VaultDocSectionPill[];
  count?: number;
  unit?: readonly [string, string];
  children: ReactNode;
}) {
  return (
    <MasterPopupCard className="evv-dsec" icon={icon} title={title} sub={sub} count={unit ? undefined : count}
      actions={<>
        {pills.map(p => <MkPill key={p.key} tone={p.tone} dot>{p.text}</MkPill>)}
        {unit && <MkBadge>{count} {unit[count === 1 ? 0 : 1]}</MkBadge>}
      </>}>
      {children}
    </MasterPopupCard>
  );
}
