import { MasterIcon, MkPill } from '../../../../components/master-kit';
import './hazard-pill.css';

export function HazardPill({ haz, hazClass }: { haz: boolean; hazClass?: string | null }) {
  const label = haz ? (hazClass ? `Hazardous: ${hazClass}` : 'Hazardous') : 'Non Hazardous';
  return (
    <MkPill className="hz-pill" tone={haz ? 'crimson' : 'green'} icon={haz ? MasterIcon.warning() : MasterIcon.check(11, 2.6)} title={label}>
      <span>{label}</span>
    </MkPill>
  );
}
