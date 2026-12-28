import Tooltip from '../ui/Tooltip';
import { VAULT_ICON } from './vaultIcons';
import './evidence-vault.css';

export function VaultEmpty({ title }: { title: string }) {
  return (
    <div className="evv-empty">
      <div className="evv-empty__orb">
        <span className="evv-empty__ring" />
        <span className="evv-empty__ring is-inner" />
        <span className="evv-empty__core">{VAULT_ICON.file}</span>
      </div>
      <Tooltip label={title} disabled={title.length <= 60}><h4 className="evv-empty__t">{title}</h4></Tooltip>
    </div>
  );
}
