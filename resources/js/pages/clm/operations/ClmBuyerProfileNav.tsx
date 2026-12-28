import type { ReactNode } from 'react';
import { MasterTabs, MasterSubTabs, MasterSearch } from '../../../components/master-kit';
import './clm-profile-nav.css';

export type BpView = 'party' | 'txn';
export type BpParty = 'buyer' | 'consignee';
export type BpScope = 'international' | 'domestic';
export type BpRel = 'eq' | 'neq';

const ico = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const ICO = {
  parties: ico(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  txn: ico(<><polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></>),
  customer: ico(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  consignee: ico(<><path d="M3 21V9l9-6 9 6v12" /><path d="M9 21v-7h6v7" /></>),
  intl: ico(<><circle cx="12" cy="12" r="9.5" /><line x1="2.5" y1="12" x2="21.5" y2="12" /><path d="M12 2.5c2.6 2.6 4 6 4 9.5s-1.4 6.9-4 9.5c-2.6-2.6-4-6-4-9.5s1.4-6.9 4-9.5z" /></>),
  dom: ico(<><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>),
  eq: ico(<><line x1="5" y1="9" x2="19" y2="9" /><line x1="5" y1="15" x2="19" y2="15" /></>),
  neq: ico(<><line x1="5" y1="9" x2="19" y2="9" /><line x1="5" y1="15" x2="19" y2="15" /><line x1="16" y1="4" x2="8" y2="20" /></>),
};

const note = (label: string, text: string) => <>{label}<span className="mk-stab__n">{text}</span></>;

export default function ClmBuyerProfileNav({
  view, onView, partyCount,
  party, onParty, partyCounts,
  scope, onScope, scopeCounts,
  txnScope, onTxnScope,
  rel, onRel,
  side, onSide,
  search, onSearch,
}: {
  view: BpView; onView: (v: BpView) => void; partyCount: number;
  party: BpParty; onParty: (p: BpParty) => void; partyCounts: Record<BpParty, number>;
  scope: BpScope; onScope: (s: BpScope) => void; scopeCounts: Record<BpScope, number>;
  txnScope: BpScope; onTxnScope: (s: BpScope) => void;
  rel: BpRel; onRel: (r: BpRel) => void;
  side: BpParty; onSide: (p: BpParty) => void;
  search: string; onSearch: (q: string) => void;
}) {
  const noun = party === 'buyer' ? 'Customers' : 'Consignees';
  return (
    <div className="bpn">
      <div className="bpn-main">
        <MasterTabs<BpView>
          ariaLabel="Customer profile view"
          value={view}
          onChange={onView}
          tabs={[
            { key: 'party', label: 'Party wise CLM', icon: ICO.parties, count: partyCount },
            { key: 'txn', label: 'Transaction wise CLM', icon: ICO.txn },
          ]}
        />
      </div>

      {view === 'party' ? (
        <>
          <div className="bpn-sub">
            <MasterSubTabs<BpParty>
              list flush
              ariaLabel="Party"
              value={party}
              onChange={onParty}
              tabs={[
                { key: 'buyer', label: 'Customers', icon: ICO.customer, count: partyCounts.buyer },
                { key: 'consignee', label: 'Consignees', icon: ICO.consignee, count: partyCounts.consignee },
              ]}
            />
          </div>
          <div className="bpn-types">
            <MasterTabs<BpScope>
              ariaLabel={`${noun} scope`}
              value={scope}
              onChange={onScope}
              tabs={[
                { key: 'international', label: `International ${noun}`, icon: ICO.intl, count: scopeCounts.international },
                { key: 'domestic', label: `Domestic ${noun}`, icon: ICO.dom, count: scopeCounts.domestic },
              ]}
            />
            <MasterSearch key={party} name={`bp-${party}-search`} value={search} onSearch={onSearch} placeholder="Search party code, name, country..." />
          </div>
        </>
      ) : (
        <>
          <div className="bpn-sub">
            <MasterSubTabs<BpScope>
              list flush
              ariaLabel="Transaction scope"
              value={txnScope}
              onChange={onTxnScope}
              tabs={[
                { key: 'international', label: note('International Transactions', 'EXPORT'), icon: ICO.intl },
                { key: 'domestic', label: note('Domestic Transactions', 'INDIA'), icon: ICO.dom },
              ]}
            />
          </div>
          <div className="bpn-types">
            <MasterTabs<BpRel>
              ariaLabel="Customer and consignee"
              value={rel}
              onChange={onRel}
              tabs={[
                { key: 'eq', label: 'Customer = Consignee', sub: '(Same Party)', icon: ICO.eq },
                { key: 'neq', label: 'Customer ≠ Consignee', sub: '(Different Parties)', icon: ICO.neq },
              ]}
            />
            <MasterSearch key={txnScope} name="bp-txn-search" value={search} onSearch={onSearch} placeholder="Search shipment ID, party, document..." />
          </div>
          {rel === 'neq' && (
            <div className="bpn-sub bpn-sub--side">
              <MasterSubTabs<BpParty>
                list flush
                ariaLabel="Vault party"
                value={side}
                onChange={onSide}
                tabs={[
                  { key: 'buyer', label: note('Customer Transactions', 'BUYER SIDE'), icon: ICO.customer },
                  { key: 'consignee', label: note('Consignee Transactions', 'DELIVERY SIDE'), icon: ICO.consignee },
                ]}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
