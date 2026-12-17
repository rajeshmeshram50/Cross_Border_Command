/**
 * MasterOriginCards / MasterOriginCard: "Domestic or International?" choice cards shown before an
 * Add form, inside a form-size MasterPopup. Click selects, double click picks and continues.
 */
import type { ReactNode } from 'react';
import Tooltip from '../ui/Tooltip';
import { MkClip } from './MasterCells';
import { MasterIcon } from './MasterIcon';
import './tokens.css';
import './MasterOrigin.css';

const svg = (children: ReactNode, sw = 2.1) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const ARROW = svg(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>);
const TICK = MasterIcon.check(null, 3.2);

/** `toneTags`: tags take their origin colour (domestic green, international blue) instead of teal. */
export function MasterOriginCards({ children, toneTags = false }: { children: ReactNode; toneTags?: boolean }) {
  return <div className={`mk-org${toneTags ? ' mk-org--toned' : ''}`} role="radiogroup">{children}</div>;
}

/** Text clip length, so a long value can't widen the card and scroll the popup sideways. */
const CLIP = 30;

export function MasterOriginCard({ kind, icon, tag, title, desc, flow, rows, pills, selected, blockedHint, onSelect, onPick }: {
  /** Also colours the tag when MasterOriginCards has toneTags. */
  kind: 'domestic' | 'international';
  icon: ReactNode;
  tag?: { label: string; icon?: ReactNode };
  title: string;
  desc?: ReactNode;
  /** "who → where" strip. */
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
