import type { CSSProperties } from 'react';
import { Shimmer } from '../../../../components/ui/Shimmer';

const col = (gap = 6, center = false): CSSProperties =>
  ({ display: 'flex', flexDirection: 'column', alignItems: center ? 'center' : 'flex-start', gap });

export function ShimServiceForm({ sections = [8, 3] }: { sections?: number[] }) {
  return (
    <div aria-busy="true" aria-label="Loading form">
      {sections.map((n, s) => (
        <div className="svf-section" key={s}>
          <div className="svf-section-head">
            <Shimmer width={30} height={30} radius={8} />
            <Shimmer width={170 + (s % 2) * 60} height={12} />
          </div>
          <div className="svf-section-body">
            <div className="svf-grid svf-grid-4">
              {Array.from({ length: n }, (_, f) => (
                <div key={f} style={col(8)}>
                  <Shimmer width={70 + ((s * 3 + f) * 17) % 60} height={9} />
                  <Shimmer width="100%" height={42} radius={12} />
                </div>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}


export function SavingLock({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="svf-lock">
      <div className="svf-lock__box"><span className="svf-lock__spin" />{label}</div>
    </div>
  );
}
