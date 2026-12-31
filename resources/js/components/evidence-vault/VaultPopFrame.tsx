import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MkPill, type MkTone } from '../master-kit/MasterCells';
import { MasterPopupFooter, MasterPopupHeader } from '../master-kit/MasterPopup';
import { VAULT_POPUP_Z } from './vaultConfig';
import './evidence-vault.css';

export type VaultPopTone = 'ok' | 'warn' | 'dec' | 'bad';

export const VAULT_POP_TONE: Record<VaultPopTone, MkTone> = { ok: 'green', warn: 'amber', dec: 'crimson', bad: 'red' };

type Props = {
  icon: ReactNode;
  title: string;
  sub?: ReactNode;
  badge?: { tone: VaultPopTone; label: string };
  className: string;
  footerStart?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  children: ReactNode;
};

export const VaultPopTile = ({ icon, label, value, sub }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode }) => (
  <div className="evv-trk-tile">
    <span className="evv-trk-tile__ic">{icon}</span>
    <div><small>{label}</small><b title={typeof value === 'string' ? value : undefined}>{value}</b>{sub && <em>{sub}</em>}</div>
  </div>
);

export function VaultPopFrame(p: Props) {
  const ovRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(p.onClose);
  closeRef.current = p.onClose;

  useLayoutEffect(() => {
    const html = document.documentElement, body = document.body;
    const prev = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const layers = document.querySelectorAll('.mk-pop-ov');
      if (layers[layers.length - 1] !== ovRef.current) return;
      e.stopPropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  return createPortal(
    <div ref={ovRef} className="mk-pop-ov" style={{ zIndex: VAULT_POPUP_Z }}>
      <div className={`mk-pop evv-pop ${p.className}`} role="dialog" aria-modal="true" aria-label={p.title}>
        <MasterPopupHeader
          form
          icon={p.icon}
          title={p.title}
          sub={p.sub}
          actions={p.badge && <MkPill tone={VAULT_POP_TONE[p.badge.tone]} dot>{p.badge.label}</MkPill>}
          onClose={p.onClose}
        />
        <div className="mk-pop-bd"><div className="mk-pop-form">{p.children}</div></div>
        {(p.footer || p.footerStart) && <MasterPopupFooter start={p.footerStart}>{p.footer}</MasterPopupFooter>}
      </div>
    </div>,
    document.body,
  );
}
