import type { ReactNode } from 'react';
import { VAULT_ICON } from './vaultIcons';
import './evidence-vault.css';

export type VaultRiskTone = 'lo' | 'md' | 'hi';

const TILE_SHRINK_AT = 20;

const tileClass = (t: VaultHeaderTile) =>
  ['evv-tile', t.tone && `is-${t.tone}`, t.party && `is-${t.party}`, t.text.length > TILE_SHRINK_AT && 'is-long'].filter(Boolean).join(' ');

export interface VaultHeaderTile {
  key: string;
  icon: ReactNode;
  label: string;
  tone?: VaultRiskTone;
  party?: 'on' | 'off';
  text: string;
  lead?: ReactNode;
  extra?: ReactNode;
}

export function VaultHeader({ eyebrow, code, name, mode, tiles, onClose, closeDisabled, closeTitle }: {
  eyebrow: string;
  code: string;
  name: ReactNode;
  mode?: { label: string; different?: boolean };
  tiles: VaultHeaderTile[];
  onClose: () => void;
  closeDisabled?: boolean;
  closeTitle?: string;
}) {
  return (
    <div className="evv-hd">
      <span className="evv-hd__dots" aria-hidden="true" />
      <span className="evv-hd__ic">
        {VAULT_ICON.vault}
        <span className="evv-hd__badge">{VAULT_ICON.tick}</span>
      </span>
      <div className="evv-hd__body">
        <div className="evv-hd__eyebrow">{eyebrow}</div>
        <div className="evv-hd__title">
          <span className="evv-hd__code">{code}</span>
          <span className="evv-hd__dash" aria-hidden="true">—</span>
          <span className="evv-hd__name" title={typeof name === 'string' ? name : undefined}>{name}</span>
          {mode && <span className={mode.different ? 'evv-hd__mode is-ne' : 'evv-hd__mode'}>{mode.label}</span>}
        </div>
        {tiles.length > 0 && (
          <div className="evv-tiles">
            {tiles.map(t => (
              <div key={t.key} className={tileClass(t)}>
                <span className="evv-tile__ic">{t.icon}</span>
                <span className="evv-tile__b">
                  <small>{t.label}</small>
                  <b>{t.lead}<span className="evv-tile__t" title={t.text}>{t.text}</span>{t.extra}</b>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      <button type="button" className="mk-pop-hd__x evv-hd__x" onClick={onClose} disabled={closeDisabled} title={closeTitle} aria-label="Close vault">
        {VAULT_ICON.close}
      </button>
    </div>
  );
}
