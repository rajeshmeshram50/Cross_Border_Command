import type { ReactNode } from 'react';
import './evidence-vault.css';

export interface VaultPartyToggleItem<K extends string> {
  key: K;
  label: string;
  icon: ReactNode;
  count?: number;
}

export function VaultPartyToggle<K extends string>({ items, active, onSelect, inline }: {
  items: VaultPartyToggleItem<K>[];
  active: K;
  onSelect: (key: K) => void;
  inline?: boolean;
}) {
  return (
    <div className={inline ? 'evv-ptbar is-inline' : 'evv-ptbar'}>
      <div className="evv-ptog" role="tablist">
        {items.map(it => {
          const on = it.key === active;
          return (
            <button key={it.key} type="button" role="tab" aria-selected={on} className={on ? 'evv-ptog__b is-on' : 'evv-ptog__b'} onClick={() => onSelect(it.key)}>
              <span className="evv-ptog__ic">{it.icon}</span>
              {it.label}
              {it.count != null && <span className="evv-ptog__n">{it.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
