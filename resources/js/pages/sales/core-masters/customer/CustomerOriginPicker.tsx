import { useState, type ReactNode } from 'react';
import { MasterPopup, MasterPopupButton, MasterOriginCards, MasterOriginCard } from '../../../../components/master-kit';

/* Add Customer — step 0: choose the customer's origin (Figma "Domestic / International Customer",
   the same gate as Add Supplier). Kept out of the AddCustomerModal chunk so the list page can show
   it instantly; the form (and its loading skeleton) only opens after Continue. */
export type CustomerOrigin = 'domestic' | 'international';

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const I = {
  addUser: svg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></>),
  home: svg(<><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>),
  globe: svg(<><circle cx="12" cy="12" r="9.5" /><line x1="2.5" y1="12" x2="21.5" y2="12" /><path d="M12 2.5c2.6 2.6 4 6 4 9.5s-1.4 6.9-4 9.5c-2.6-2.6-4-6-4-9.5s1.4-6.9 4-9.5z" /></>),
  cur: svg(<><line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></>),
  pct: svg(<><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></>),
  doc: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  truck: svg(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>),
  ship: svg(<><path d="M2 20c2 1 4 1 6 0s4-1 6 0 4 1 6 0" /><path d="M4 17l-1-5h18l-1 5" /><path d="M6 12V7h12v5" /><path d="M12 3v4" /></>),
  arrow: svg(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>),
};

export default function CustomerOriginPicker({ forced = null, leadCurrency = null, onCancel, onContinue, party = 'customer' }: {
  forced?: CustomerOrigin | null; leadCurrency?: string | null; onCancel: () => void; onContinue: (o: CustomerOrigin) => void;
  /* 'consignee' — the Add Consignee wording (prototype consignee mode). */
  party?: 'customer' | 'consignee';
}) {
  const cons = party === 'consignee';
  const noun = cons ? 'consignee' : 'customer', Noun = cons ? 'Consignee' : 'Customer';
  const [sel, setSel] = useState<CustomerOrigin | null>(forced);

  const cards = [
    { o: 'domestic' as const, icon: I.home, tag: { label: 'Local Sale', icon: I.truck }, title: `Domestic ${Noun}`,
      desc: cons ? 'Consignee based in India — goods are delivered within India.' : 'Customer based in India — we sell in ₹ with GST.',
      flow: [`Indian ${noun}`, 'Sale in India'] as [string, string],
      rows: [{ icon: I.cur, k: 'Currency', v: 'INR (₹)' }, { icon: I.pct, k: 'GST', v: 'Charged on our tax invoice' }, { icon: I.doc, k: 'Tax ID', v: 'GST Number · PAN' }],
      pills: ['Price in ₹', 'GST %', 'State & GST Code'] },
    { o: 'international' as const, icon: I.globe, tag: { label: 'Export', icon: I.ship }, title: `International ${Noun}`,
      desc: cons ? 'Consignee based outside India — goods are exported and delivered abroad.' : 'Customer based outside India — we export and sell in foreign currency.',
      flow: [`Overseas ${noun}`, 'Export from India'] as [string, string],
      rows: [{ icon: I.cur, k: 'Currency', v: 'Foreign · USD, EUR, AED…' }, { icon: I.pct, k: 'GST', v: 'Zero-rated export · LUT / IGST' }, { icon: I.doc, k: 'Tax ID', v: `TIN · ${noun} country` }],
      pills: ['Price in Currency', 'Exchange Rate', 'INR Equivalent'] },
  ];

  return (
    <MasterPopup size="form" width={820} className="mk-pop--plainhd" icon={I.addUser} title={`Add ${Noun}`}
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
