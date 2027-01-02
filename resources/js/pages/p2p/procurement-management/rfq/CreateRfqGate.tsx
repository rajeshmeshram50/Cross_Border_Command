/** Create RFQ, before the form: the category, then what it is linked to (or the inventory type), then the RFQ type. */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MasterGateCard, MasterGateCards, MasterGateStep, MasterIcon, MasterPicker, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote,
  type MasterPickOption,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import { apiErrorMessage } from '../sourcing-tracker/apiError';
import { dmy, initials } from '../sourcing-tracker/format';
import { CATEGORIES, SUBS, TYPES, categoryOf, isLinked, subOf, typesOf, type Category, type Deal, type RfqPath, type RfqType, type Sub } from './data';
import { rfqApi } from './rfqApi';

export type GateChoice = { category: Category | null; sub: Sub | null; deal: Deal | null };
const PER_PAGE = 30;

/** Shipments or opportunities to link, searched on the server a page at a time. */
function useDeals(category: Category, sub: Sub) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [state, setState] = useState<{ rows: Deal[]; total: number | null }>({ rows: [], total: null });
  const [loading, setLoading] = useState(true);
  const seen = useRef('');
  useEffect(() => {
    let live = true;
    const wait = q === seen.current ? 0 : 300;   // only typing waits
    seen.current = q;
    setLoading(true);
    const t = window.setTimeout(() => {
      rfqApi.deals({ category, sub, q: q.trim(), page, per_page: PER_PAGE }).then(d => {
        if (live) setState(s => ({ rows: page > 1 ? [...s.rows, ...d.rows] : d.rows, total: d.total }));
      }, e => {
        if (!live) return;
        setState(s => ({ rows: s.rows, total: s.total ?? 0 }));
        toast.error(`${sub === 'shipment' ? 'Shipments' : 'Opportunities'} not loaded`, apiErrorMessage(e, 'Please try again.'));
      }).finally(() => { if (live) setLoading(false); });
    }, wait);
    return () => { live = false; window.clearTimeout(t); };
  }, [category, sub, q, page, toast]);
  return { ...state, loading, search: (v: string) => { setQ(v); setPage(1); }, more: () => setPage(p => p + 1) };
}

function DealPicker({ category, sub, deal, onPick }: { category: Category; sub: Sub; deal: Deal | null; onPick: (d: Deal) => void }) {
  const { rows, total, loading, search, more } = useDeals(category, sub);
  const label = sub === 'shipment' ? 'Shipment ID' : 'Opportunity ID';
  // The picked one stays listed while a search leaves it out, or the box would go blank.
  const list = useMemo(() => (deal && !rows.some(d => d.id === deal.id) ? [...rows, deal] : rows), [rows, deal]);
  const options = useMemo<MasterPickOption[]>(() => list.map(d => ({
    value: String(d.id), title: d.customer || '—', initials: initials(d.customer), code: d.code, code2: sub === 'shipment' ? d.opportunityCode : undefined,
    sub: [dmy(d.date), d.country, d.currency, d.piNumber].filter(Boolean).join(' · '),
    meta: [
      { icon: MasterIcon.calendar(11), text: dmy(d.date) }, { icon: MasterIcon.globeAlt(11), text: d.country },
      { icon: MasterIcon.dollar(11), text: d.currency }, { icon: MasterIcon.file(11), text: d.piNumber },
    ],
  })), [list, sub]);
  return (
    <MasterPicker single record keys options={options} selected={deal ? [String(deal.id)] : []} onChange={v => { const d = list.find(x => String(x.id) === v[0]); if (d) onPick(d); }}
      onSearch={search} total={total} onMore={more} loading={loading} noun={sub === 'shipment' ? 'shipment' : 'opportunity'}
      placeholder={`Select ${label}`} groupTitle={sub === 'shipment' ? 'Shipments' : 'Opportunities'}
      searchPlaceholder="Search by ID, date, customer, country, currency or PI number…" />
  );
}

type Props = { choice: GateChoice; onChoice: (c: GateChoice) => void; onType: (p: RfqPath) => void; onClose: () => void };

export default function CreateRfqGate({ choice, onChoice, onType, onClose }: Props) {
  const { category, sub, deal } = choice;
  const linked = !!category && isLinked(category);
  const open = (c: GateChoice, type = typesOf(c.category!, c.sub)[0]) => { onChoice(c); onType({ category: c.category!, sub: c.sub, type }); };
  const pickCategory = (c: Category) => {
    const next: GateChoice = { category: c, sub: null, deal: null };
    // Other RFQs have one type only: straight to the form. The open card closes on a second click.
    if (c === 'other') open(next); else onChoice(c === category ? { ...next, category: null } : next);
  };
  const pickSub = (s: Sub) => {
    const next: GateChoice = { category, sub: s, deal: null };
    if (s === 'soft_digital') open(next); else if (s !== sub) onChoice(next);
  };
  const askType = !!category && !!sub && (!linked || !!deal);
  const note = !category ? 'Choose an RFQ category to continue.'
    : askType ? 'Now choose the RFQ type.'
      : !linked ? 'Choose the inventory type.'
        : !sub ? 'Link the RFQ to a shipment or an opportunity.' : `Select the ${sub === 'shipment' ? 'Shipment' : 'Opportunity'} ID, then choose the RFQ type.`;
  const typeDesc = (t: RfqType) => (sub === 'resale' ? 'Products and goods bought as resale stock to sell on to customers.' : TYPES[t].desc);

  // The next step is brought into view when it appears.
  const last = useRef<HTMLDivElement>(null);
  useEffect(() => { if (category) last.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [category, sub, askType]);

  return (
    <MasterPopup formHeader width={1340} className="mk-mt-pop mk-stm mk-tight" icon={MasterIcon.filePlus(null)} title="Create RFQ" sub="Choose the RFQ category, then its RFQ type."
      onClose={onClose} footerStart={<MasterPopupNote steps={[category ? 2 : 1, 2]}>{note}</MasterPopupNote>} footer={<MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>}>
      <div className="mk-mt-form" ref={last}>
        <MasterGateCards cols={4} pointer>
          {CATEGORIES.map((c, i) => (
            <MasterGateCard key={c.key} no={i + 1} icon={c.cardIcon(null)} title={c.title} desc={c.desc} includes={c.has} more={c.more}
              selected={c.key === category} onSelect={() => pickCategory(c.key)} />
          ))}
        </MasterGateCards>

        {category && SUBS[category].length > 0 && (
          <MasterPopupCard icon={categoryOf(category).cardIcon(null)} title={`${categoryOf(category).title} · RFQ Type`} sub={categoryOf(category).desc}>
            <MasterGateStep no={1} done={askType} title={linked ? 'Link this RFQ' : 'Choose the inventory type'}
              hint={linked ? 'Deal won → Shipment ID · Deal not won yet → Opportunity ID' : 'Resale → Material / Goods · Self Consumable → Trackable or Consumable · Soft / Digital → opens its form'} />
            <MasterGateCards cols={linked ? 2 : 3}>
              {SUBS[category].map(s => {
                const on = s.key === sub, direct = s.key === 'soft_digital';
                return (
                  <MasterGateCard key={s.key} radio={!direct} icon={s.cardIcon(null)} title={s.tab} desc={s.desc} selected={on} onSelect={() => pickSub(s.key)}
                    cta={direct ? 'Open Form' : on ? 'Selected' : 'Select'}>
                    {linked && on && <DealPicker key={`${category}-${s.key}`} category={category} sub={s.key} deal={deal} onPick={d => onChoice({ category, sub, deal: d })} />}
                  </MasterGateCard>
                );
              })}
            </MasterGateCards>
            {askType && <>
              <MasterGateStep no={2} title="Choose the RFQ type"
                hint={linked ? <>Linked to <b>{deal!.code}</b> — pick the type of RFQ to raise.</> : `${subOf({ category, sub })?.tab} — pick the type of RFQ to raise.`} />
              <MasterGateCards cols={3}>
                {typesOf(category, sub).flatMap((t, i) => [
                  // Freight sits second, and is not available yet.
                  linked && i === 1 && <MasterGateCard key="ffd" icon={MasterIcon.truck(null)} title="FFD / Transporter RFQ" desc="Freight forwarding, courier and transport services." cta="Coming Soon" disabled />,
                  // Goods are sourced before the deal is won, so a shipment takes service RFQs only.
                  sub === 'shipment' && t === 'material'
                    ? <MasterGateCard key={t} icon={TYPES[t].icon(null)} title={TYPES[t].title} desc="Not available with a Shipment ID. Create it with the Opportunity ID." cta="Not Available" disabled />
                    : <MasterGateCard key={t} icon={TYPES[t].icon(null)} title={TYPES[t].title} desc={typeDesc(t)} cta="Continue" onSelect={() => open(choice, t)} />,
                ])}
              </MasterGateCards>
            </>}
          </MasterPopupCard>
        )}
      </div>
    </MasterPopup>
  );
}
