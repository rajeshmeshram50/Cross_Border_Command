import { useState } from 'react';
import {
  MasterGateCard, MasterGateCards, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote,
} from '../../../../components/master-kit';
import { SVC_TYPES, type ServiceKind, type ServiceTab, type OtherType } from './serviceData';
import { SVC_ICONS } from './serviceIcons';

const CARDS: Array<{ k: ServiceTab; desc: string; includes: string[]; more?: number }> = [
  { k: 'material', desc: 'Physical goods, equipment, assets and consumables purchased for internal use.', includes: ['Trackable', 'Consumable'] },
  { k: 'soft', desc: 'Software, platforms, subscriptions, APIs, licences and cloud services.', includes: ['Licences', 'SaaS', 'Cloud', 'APIs'] },
  { k: 'other', desc: 'Professional, utility, facility, maintenance and outsourced services.', includes: ['Professional', 'Utility', 'Facility'], more: 2 },
];
const typeIcon = (k: ServiceTab) => SVC_ICONS[k === 'material' ? 'self' : k];

export default function ServiceTypeGate({
  onClose, onChoose,
}: {
  onClose: () => void;
  onChoose: (kind: ServiceKind, otype?: OtherType) => void;
}) {
  const [open, setOpen] = useState<ServiceTab | null>(null);

  const pick = (k: ServiceTab) => {
    if (k === 'soft') { onChoose('soft'); return; }
    setOpen(o => (o === k ? null : k));
  };

  const go = (top: ServiceTab, sub: string) => {
    if (top === 'material') onChoose(sub as ServiceKind);
    else onChoose('other', sub as OtherType);
  };

  const T = open ? SVC_TYPES[open] : null;

  return (
    <MasterPopup size="form" width={1180} icon={SVC_ICONS.wrench} title="Add Service"
      sub="Choose the primary service type, then its classification." onClose={onClose}
      footerStart={(
        <MasterPopupNote steps={[open ? 2 : 1, 2]}>
          {T ? `Now choose the ${T.short.toLowerCase()} classification.` : 'Choose a primary service type to continue.'}
        </MasterPopupNote>
      )}
      footer={<MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>}>
      <MasterGateCards cols={3} pointer>
        {CARDS.map((c, i) => (
          <MasterGateCard key={c.k} no={i + 1} icon={typeIcon(c.k)} title={SVC_TYPES[c.k].l} desc={c.desc}
            arrow={false} includes={c.includes} more={c.more} selected={open === c.k} onSelect={() => pick(c.k)} />
        ))}
      </MasterGateCards>

      {open && T && (
        <MasterPopupCard icon={typeIcon(open)} title={`${T.l} · ${T.cls}`} sub={T.desc}>
          <MasterGateCards cols={T.subs.length > 2 ? 3 : 2}>
            {T.subs.map(s => (
              <MasterGateCard key={s.k} icon={SVC_ICONS[s.k as keyof typeof SVC_ICONS]} title={open === 'material' ? s.full : s.l}
                desc={s.d} cta="Continue" onSelect={() => go(open, s.k)} />
            ))}
          </MasterGateCards>
        </MasterPopupCard>
      )}
    </MasterPopup>
  );
}
