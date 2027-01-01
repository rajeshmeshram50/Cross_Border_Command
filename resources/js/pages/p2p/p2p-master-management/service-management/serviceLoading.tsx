import type { ReactNode } from 'react';
import { MasterFieldSkeleton, MasterFormGrid, MasterPopupCard } from '../../../../components/master-kit';

export function ServiceFormSkeleton({ cards }: { cards: Array<{ icon: ReactNode; title: string; fields: number; cols?: 2 | 3 | 4 }> }) {
  return (
    <>
      {cards.map(c => (
        <MasterPopupCard key={c.title} icon={c.icon} title={c.title}>
          <MasterFormGrid cols={c.cols ?? 3}>
            {Array.from({ length: c.fields }, (_, i) => <MasterFieldSkeleton key={i} label={35 + (i * 17) % 30} height={42} />)}
          </MasterFormGrid>
        </MasterPopupCard>
      ))}
    </>
  );
}
