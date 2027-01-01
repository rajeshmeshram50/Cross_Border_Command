import type { ReactNode } from 'react';
import { VAULT_ICON } from './vaultIcons';
import './evidence-vault.css';

export interface VaultGroupItem<K extends string> {
  key: K;
  title: string;
  sub: string;
  subStrong?: string;
  icon: ReactNode;
  action: string;
  onAction: () => void;
  disabled?: boolean;
}

export function VaultGroupTabs<K extends string>({ groups, active, onSelect }: {
  groups: VaultGroupItem<K>[];
  active: K;
  onSelect: (key: K) => void;
}) {
  return (
    <div className="evv-groups" role="tablist">
      {groups.map(g => {
        const on = g.key === active;
        return (
          <div key={g.key} className={on ? 'evv-group is-on' : g.disabled ? 'evv-group is-off' : 'evv-group'}>
            <button type="button" role="tab" aria-selected={on} disabled={g.disabled} className="evv-group__main" title={`${g.title} · ${g.sub}${g.subStrong ?? ''}`} onClick={() => onSelect(g.key)}>
              <span className="evv-group__ic">{g.icon}</span>
              <span className="evv-group__tx">
                <b>{g.title}</b>
                <small>{g.sub}{g.subStrong && <b>{g.subStrong}</b>}</small>
              </span>
            </button>
            <button type="button" className="evv-group__act" disabled={g.disabled} onClick={() => { if (!on) onSelect(g.key); g.onAction(); }}>
              {VAULT_ICON.list}{g.action}
            </button>
          </div>
        );
      })}
    </div>
  );
}
