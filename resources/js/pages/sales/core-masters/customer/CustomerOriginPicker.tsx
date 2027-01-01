import { useState, type ReactNode } from 'react';
import { MasterPopup, MasterPopupButton, MasterOriginCards, MasterOriginCard, MasterIcon } from '../../../../components/master-kit';

/* Add Customer step 0: choose Domestic / International. Kept out of the form chunk so it shows instantly. */
export type CustomerOrigin = 'domestic' | 'international';

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const I = {
  pct: svg(<><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></>),
  truck: svg(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>),
  ship: svg(<><path d="M2 20c2 1 4 1 6 0s4-1 6 0 4 1 6 0" /><path d="M4 17l-1-5h18l-1 5" /><path d="M6 12V7h12v5" /><path d="M12 3v4" /></>),
  arrow: svg(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>),
};

export default function CustomerOriginPicker({ forced = null, leadCurrency = null, onCancel, onContinue, party = 'customer' }: {
  forced?: CustomerOrigin | null; leadCurrency?: string | null; onCancel: () => void; onContinue: (o: CustomerOrigin) => void;
  /* 'consignee' - the Add Consignee wording. */
  party?: 'customer' | 'consignee';
}) {
  const cons = party === 'consignee';
  const noun = cons ? 'consignee' : 'customer', Noun = cons ? 'Consignee' : 'Customer';
  const [sel, setSel] = useState<CustomerOrigin | null>(forced);

  const cards = [
    { o: 'domestic' as const, icon: MasterIcon.home(null, 2.1), tag: { label: 'Local Sale', icon: I.truck }, title: `Domestic ${Noun}`,
      desc: cons ? 'Consignee based in India — goods are delivered within India.' : 'Customer based in India — we sell in ₹ with GST.',
      flow: [`Indian ${noun}`, 'Sale in India'] as [string, string],
      rows: [{ icon: MasterIcon.dollar(null, 2.1), k: 'Currency', v: 'INR (₹)' }, { icon: I.pct, k: 'GST', v: 'Charged on our tax invoice' }, { icon: MasterIcon.file(null, 2.1), k: 'Tax ID', v: 'GST Number · PAN' }],
      pills: ['Price in ₹', 'GST %', 'State & GST Code'] },
    { o: 'international' as const, icon: MasterIcon.globeAlt(null, 2.1), tag: { label: 'Export', icon: I.ship }, title: `International ${Noun}`,
      desc: cons ? 'Consignee based outside India — goods are exported and delivered abroad.' : 'Customer based outside India — we export and sell in foreign currency.',
      flow: [`Overseas ${noun}`, 'Export from India'] as [string, string],
      rows: [{ icon: MasterIcon.dollar(null, 2.1), k: 'Currency', v: 'Foreign · USD, EUR, AED…' }, { icon: I.pct, k: 'GST', v: 'Zero-rated export · LUT / IGST' }, { icon: MasterIcon.file(null, 2.1), k: 'Tax ID', v: `TIN · ${noun} country` }],
      pills: ['Price in Currency', 'Exchange Rate', 'INR Equivalent'] },
  ];

  return (
    <MasterPopup size="form" width={820} className="mk-pop--plainhd pty-grad mk-std" icon={MasterIcon.userPlus(null, 2.1)} title={`Add ${Noun}`}
      sub={<>Choose the {noun}&rsquo;s origin to continue</>} onClose={onCancel}
      footer={<>
        <MasterPopupButton onClick={onCancel}>Cancel</MasterPopupButton>
        <MasterPopupButton primary disabled={!sel} onClick={() => { if (sel) onContinue(sel); }}>Continue{I.arrow}</MasterPopupButton>
      </>}>
      <MasterOriginCards toneTags>
        {cards.map(({ o, ...c }) => (
          <MasterOriginCard key={o} kind={o} {...c} selected={sel === o}
            blockedHint={forced && forced !== o
              ? `This opportunity is priced in ${leadCurrency} — the ${noun} must be ${forced === 'domestic' ? 'based in India' : 'based outside India'}.`
              : undefined}
            onSelect={() => setSel(o)} onPick={() => onContinue(o)} />
        ))}
      </MasterOriginCards>
    </MasterPopup>
  );
}
