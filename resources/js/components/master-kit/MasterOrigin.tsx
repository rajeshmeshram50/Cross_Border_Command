/**
 * MasterOriginCards / MasterOriginCard: the "Domestic or International?" cards that stand
 * in front of an Add form (Figma openSupplierTypeChoice, same values as the Add Supplier
 * gate: SupplierScopeGate detailed). Put them in a MasterPopup size="form" width={820}.
 *
 *   <MasterOriginCards>
 *     <MasterOriginCard kind="domestic" icon={HOME} tag={{ label: 'Local Sale', icon: TRUCK }}
 *       title="Domestic Customer" desc="Customer based in India — we sell in ₹ with GST."
 *       flow={['Indian customer', 'Sale in India']}
 *       rows={[{ icon: CUR, k: 'Currency', v: 'INR (₹)' }, …]}
 *       pills={['Price in ₹', 'GST %', 'State & GST Code']}
 *       selected={sel === 'domestic'} onSelect={() => setSel('domestic')} onPick={() => go('domestic')} />
 *     …
 *   </MasterOriginCards>
 *
 * A click marks the card (border, glow ring, corner tick); a double click picks it at once.
 * `blockedHint`: the card cannot be chosen and the hint shows as a tooltip.
 */
import type { ReactNode } from 'react';
import Tooltip from '../ui/Tooltip';
import { MkClip } from './MasterCells';
import './tokens.css';
import './MasterOrigin.css';

const svg = (children: ReactNode, sw = 2.1) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const ARROW = svg(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>);
const TICK = svg(<polyline points="20 6 9 17 4 12" />, 3.2);

/** `toneTags`: each card's tag takes its origin colour (domestic green, international blue - the Add
 *  Supplier Figma). Without it both tags stay in the kit's teal. */
export function MasterOriginCards({ children, toneTags = false }: { children: ReactNode; toneTags?: boolean }) {
  return <div className={`mk-org${toneTags ? ' mk-org--toned' : ''}`} role="radiogroup">{children}</div>;
}

/** Row values, flow labels and pills are cut after this many characters (full text in a tooltip),
 *  so a long value can never widen the card and scroll the popup sideways. */
const CLIP = 30;

export function MasterOriginCard({ kind, icon, tag, title, desc, flow, rows, pills, selected, blockedHint, onSelect, onPick }: {
  /** Domestic or international; with MasterOriginCards toneTags it also colours the tag (green / blue). */
  kind: 'domestic' | 'international';
  icon: ReactNode;
  tag?: { label: string; icon?: ReactNode };
  title: string;
  desc?: ReactNode;
  /** "who → where" strip, e.g. ['Indian customer', 'Sale in India']. */
  flow?: [string, string];
  rows?: { icon: ReactNode; k: string; v: string }[];
  /** What the form will ask for. */
  pills?: string[];
  selected: boolean;
  blockedHint?: ReactNode;
  onSelect: () => void;
  /** Double click: choose and continue. */
  onPick?: () => void;
}) {
  const blocked = blockedHint != null;
  const card = (
    <button type="button" role="radio" aria-checked={selected} aria-disabled={blocked || undefined}
      className={`mk-org-card is-${kind}${selected ? ' is-on' : ''}${blocked ? ' is-blocked' : ''}`}
      onClick={() => { if (!blocked) onSelect(); }}
      onDoubleClick={() => { if (!blocked) onPick?.(); }}>
      <span className="mk-org-card__tick">{TICK}</span>
      <span className="mk-org-card__top">
        <span className="mk-org-card__ico">{icon}</span>
        {tag && <span className="mk-org-card__tag">{tag.icon}{tag.label}</span>}
      </span>
      <span className="mk-org-card__t">{title}</span>
      {desc && <span className="mk-org-card__d">{desc}</span>}
      {flow && <span className="mk-org-card__flow"><span><MkClip text={flow[0]} max={CLIP} /></span>{ARROW}<span><MkClip text={flow[1]} max={CLIP} /></span></span>}
      {rows && rows.length > 0 && (
        <span className="mk-org-card__rows">
          {rows.map(r => (
            <span key={r.k} className="mk-org-card__row"><i>{r.icon}</i><span><MkClip text={r.k} max={CLIP} /></span><b><MkClip text={r.v} max={CLIP} /></b></span>
          ))}
        </span>
      )}
      {pills && pills.length > 0 && <span className="mk-org-card__pills">{pills.map(p => <span key={p}><MkClip text={p} max={CLIP} /></span>)}</span>}
    </button>
  );
  return blocked ? <Tooltip label={blockedHint}>{card}</Tooltip> : card;
}
