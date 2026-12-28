import { VAULT_ICON } from './vaultIcons';
import type { VaultHeaderTile } from './VaultHeader';
import { vaultDay } from './vaultConfig';

export interface VaultShipmentParty {
  name: string;
  code: string;
}

export interface VaultShipmentScope {
  shp: string;
  opp: string;
  domestic: boolean;
  neq: boolean;
  side: 'customer' | 'consignee';
  customer: VaultShipmentParty;
  consignee?: VaultShipmentParty;
}

interface ShipmentDates {
  shipment_id: string;
  shipment_date?: string | null;
  opportunity_date?: string | null;
}

const VAULT_PARTY = ' · Vault Party';

export function vaultShipmentHeader(s: VaultShipmentScope, deals: ShipmentDates[], segment?: VaultHeaderTile) {
  const deal = deals.find(d => d.shipment_id === s.shp);
  const onCons = s.neq && s.side === 'consignee';
  const cons = s.consignee;
  const own = onCons && cons ? cons : s.customer;
  const tiles: VaultHeaderTile[] = [
    { key: 'opp', icon: VAULT_ICON.target, label: 'Opportunity ID', text: s.opp || '—', extra: vaultDay(deal?.opportunity_date) ? <small>{vaultDay(deal?.opportunity_date)}</small> : undefined },
    { key: 'shp-date', icon: VAULT_ICON.calendar, label: 'Shipment Date', text: vaultDay(deal?.shipment_date) ?? '—' },
    {
      key: 'customer', icon: VAULT_ICON.user, label: s.neq && !onCons ? `Customer${VAULT_PARTY}` : 'Customer',
      party: s.neq && onCons ? 'off' : 'on', text: s.customer.name || '—', extra: s.customer.code ? <em>{s.customer.code}</em> : undefined,
    },
    s.neq ? {
      key: 'consignee', icon: VAULT_ICON.truck, label: onCons ? `Consignee${VAULT_PARTY}` : 'Consignee',
      party: onCons ? 'on' : 'off', text: cons?.name || '—', extra: cons?.code ? <em>{cons.code}</em> : undefined,
    } : {
      key: 'consignee', icon: VAULT_ICON.truck, label: 'Consignee', text: 'Same as Customer', extra: s.customer.code ? <em>{s.customer.code}</em> : undefined,
    },
    ...(segment ? [segment] : []),
  ];
  return {
    eyebrow: `Shipment wise Evidence Vault · ${s.domestic ? 'Domestic' : 'International'} Transaction`,
    code: s.shp,
    name: s.neq ? 'Customer ≠ Consignee' : 'Customer = Consignee',
    mode: { label: s.neq ? 'Different Parties' : 'Same Party', different: s.neq },
    tiles,
    standardSub: 'One Time · ',
    standardStrong: `${onCons ? 'Consignee' : 'Customer'} ${own.code} only`,
  };
}
