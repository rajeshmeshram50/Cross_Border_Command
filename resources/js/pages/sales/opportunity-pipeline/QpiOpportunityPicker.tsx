import { useEffect, useMemo, useState } from 'react';
import { MasterPicker, MasterIcon, MkPill, type MasterPickOption } from '../../../components/master-kit';
import { sv } from '../core-masters/PartyListKit';
import type { LeadRow, LoadedMasters } from './qpiMasters';
import { useOpportunityPages, type OppOption } from './qpiOpportunities';
import { QpiGstPill } from './QpiCells';
import './qpi.css';
import './qpiOpportunityPicker.css';

const META_ICO = {
  date: sv(<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>, 11, 2.2),
  source: sv(<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />, 11, 2.2),
  place: MasterIcon.mapPin(11),
};
const GROUP = { domestic: 'Domestic Opportunities', international: 'International Opportunities' };

const isDomestic = (o: OppOption) => (o.badge ? o.badge.text === 'Domestic' : o.row.sender_country === 'IN');

function gstPill(o: OppOption, masters: LoadedMasters) {
  const code = masters.customersRaw.find(c => c.dbId === o.row.customerDbId)?.stateCode;
  if (!code) return undefined;
  return <QpiGstPill code={code} intra={code === masters.homeStateCode} />;
}

const initialsOf = (name: string) => name.split(/\s+/).filter(w => /\w/.test(w)).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

function toPickOption(o: OppOption, masters: LoadedMasters): MasterPickOption {
  const domestic = isDomestic(o);
  const title = o.who || o.row.opp_code;
  return {
    value: o.value,
    title,
    icon: initialsOf(title),
    code: o.row.opp_code,
    group: domestic ? GROUP.domestic : GROUP.international,
    meta: [{ icon: META_ICO.date, text: o.row.date }, { icon: META_ICO.source, text: o.source }, { icon: META_ICO.place, text: o.place }],
    end: (
      <>
        {o.row.date && <span className="qpi-opp-date">{o.row.date}</span>}
        {domestic ? <MkPill tone="green">Domestic</MkPill> : <MkPill tone="sky">International</MkPill>}
        {domestic && <span className="qpi-opp-gst">{gstPill(o, masters)}</span>}
      </>
    ),
  };
}

export function QpiOpportunityPicker({ value, masters, customerId, docType, onPick, onLoaded }: {
  value: string;
  masters: LoadedMasters;
  customerId?: number | null;
  docType?: 'International' | 'Domestic';
  onPick: (pick: { value: string; row: LeadRow } | null) => void;
  onLoaded?: () => void;
}) {
  const [search, setSearch] = useState('');
  const { items, loading, loaded, total, loadMore } = useOpportunityPages(true, search, { customerId, excludeWithPi: true, docType });
  useEffect(() => { if (loaded) onLoaded?.(); }, [loaded, onLoaded]);
  const options = useMemo(() => {
    const sorted = [...items.filter(isDomestic), ...items.filter(o => !isDomestic(o))];
    return sorted.map(o => toPickOption(o, masters));
  }, [items, masters]);

  return (
    <div className="qpi-opp-pick">
      <MasterPicker
        single flat keys searchCount hideCount showEnd showIcon
        menuClassName="qpi-opp-menu qpi-radio-menu"
        noun="opportunity record"
        groupTitle="Opportunities"
        placeholder="Select an opportunity ID"
        searchPlaceholder="Search by opportunity ID, company, lead type, source or country…"
        options={options}
        selected={value ? [value] : []}
        loading={loading}
        onSearch={setSearch}
        total={total}
        onMore={loadMore}
        onChange={([v]) => {
          const hit = v ? items.find(o => o.value === v) : undefined;
          onPick(hit ? { value: hit.value, row: hit.row } : null);
        }}
      />
    </div>
  );
}
