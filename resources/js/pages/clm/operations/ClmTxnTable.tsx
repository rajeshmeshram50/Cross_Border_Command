import { useState, type ReactNode } from 'react';
import { useSegmentStatusByName } from '../../../components/ui/SegmentBadge';
import {
  MasterTable, MasterListEmpty, MkSr, MkCode, MkEntity, MkRow, MkTag, MkSubLine, MkDash, MasterIcon,
  type MasterColumn,
} from '../../../components/master-kit';
import { P, sv, dmon, parseDate, partyColumns, PartyInfoPopup, type PartyListRow } from '../../sales/core-masters/PartyListKit';
import { ClmTableSkeleton } from '../shared/clmKitForm';
import { CovCell, VaultAction, toPartyRow, COV_WIDTH, type CpParty, type CpProg, type CpCovKey } from './ClmProfileCells';

export type CpTxn = {
  shp: string; opp: string; customer: string; consignee?: string; custId?: number; consId?: number;
  shipment_date?: string | null; opportunity_date?: string | null;
  kyc: CpProg; dd: CpProg; tl: CpProg; td: CpProg; agr: CpProg;
  c_kyc?: CpProg; c_dd?: CpProg; c_tl?: CpProg; c_td?: CpProg; c_agr?: CpProg;
};

type Side = 'buyer' | 'consignee';
type Row<T> = { t: T; cu: PartyListRow | null; cn: PartyListRow | null };

const SIDE_CLASS: Record<Side, string> = { buyer: 'is-side-cust', consignee: 'is-side-csg' };

function PartyCell({ icon, name, party }: { icon: ReactNode; name: string; party: PartyListRow | null }) {
  const place = party ? [party.state, party.country].filter(Boolean).join(', ') : '';
  return (
    <MkEntity icon={icon} title={party?.name || name || '—'} fit>
      <MkRow>
        {party?.code ? <MkTag>{party.code}</MkTag> : <MkDash />}
        {place && <MkSubLine icon={MasterIcon.mapPin(11)} title={place}>{place}</MkSubLine>}
      </MkRow>
    </MkEntity>
  );
}

function partyHead(label: string, on: boolean | null) {
  return <>{label}{on && <span className="ccp-ptag">Vault Party</span>}</>;
}

export default function ClmTxnTable<T extends CpTxn>({ rows, start, loading, pageSize, scope, rel, side, searching, customerOf, consigneeOf, onVault }: {
  rows: T[];
  start: number;
  loading: boolean;
  pageSize: number;
  scope: 'international' | 'domestic';
  rel: 'eq' | 'neq';
  side: Side;
  searching: boolean;
  customerOf: (id?: number) => CpParty | undefined;
  consigneeOf: (id?: number) => CpParty | undefined;
  onVault: (row: T) => void;
}) {
  const statusOf = useSegmentStatusByName();
  const [pop, setPop] = useState<PartyListRow | null>(null);
  const neq = rel === 'neq';
  const csg = neq && side === 'consignee';

  const list: Row<T>[] = rows.map((t) => {
    const cu = customerOf(t.custId);
    const cn = neq ? consigneeOf(t.consId) : undefined;
    return { t, cu: cu ? toPartyRow(cu, statusOf) : null, cn: cn ? toPartyRow(cn, statusOf) : null };
  });

  const seg = partyColumns<PartyListRow>({
    noun: 'Customer', icon: null, start, widths: { seg: 124, flag: 0, loc: 0 },
    onMore: (row) => setPop(row),
  }).seg;
  const prog = (t: T, key: CpCovKey): CpProg => (csg ? t[`c_${key}`] ?? t[key] : t[key]);
  const cov = (key: CpCovKey, label: string): MasterColumn<Row<T>> => ({
    key, label, width: COV_WIDTH[key], render: (r) => <CovCell p={prog(r.t, key)} />,
  });

  const columns: MasterColumn<Row<T>>[] = [
    { key: 'sr', label: 'Sr. No', width: 40, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'shp', label: 'Shipment ID', width: 96, render: (r) => <MkCode code={r.t.shp} date={dmon(parseDate(r.t.shipment_date))} dateTitle="Shipment date" /> },
    { key: 'opp', label: 'Opportunity ID', width: 92, render: (r) => <MkCode code={r.t.opp} date={dmon(parseDate(r.t.opportunity_date))} dateTitle="Opportunity date" /> },
    {
      key: 'cust', label: partyHead('Customer', neq && !csg), width: 180, align: 'left',
      render: (r) => <PartyCell icon={MasterIcon.user(15, 2.2)} name={r.t.customer} party={r.cu} />,
    },
    ...(neq ? [{
      key: 'cons', label: partyHead('Consignee', csg), width: 180, align: 'left' as const,
      render: (r: Row<T>) => <PartyCell icon={sv(P.truck, 15)} name={r.t.consignee ?? ''} party={r.cn} />,
    }] : []),
    { ...seg, key: 'seg', render: (r, i) => (r.cu ? seg.render(r.cu, i) : <MkDash />) },
    cov('kyc', 'KYC'), cov('dd', 'Due Diligence'), cov('tl', 'Trade License'), cov('td', 'Trade Document'), cov('agr', 'Agreement'),
    {
      key: 'act', label: 'Action', width: 154,
      render: (r) => (
        <VaultAction tip={`Open Evidence Vault · ${r.t.shp} only`}
          disabled={csg ? !r.t.consId : !r.t.custId} onClick={() => onVault(r.t)} />
      ),
    },
  ];

  const autoColumns = columns.map((c) => ({ ...c, grow: true }));

  return (
    <>
      {loading ? (
        <ClmTableSkeleton columns={columns} rows={pageSize} />
      ) : list.length === 0 ? (
        <MasterListEmpty icon={sv(P.truck, 30)} title={searching ? 'No transactions match' : `No ${scope} transactions yet`}>
          {searching ? 'Try another shipment ID, opportunity or party, or clear the search.' : 'Shipments of this kind will appear here once they are created.'}
        </MasterListEmpty>
      ) : (
        <MasterTable columns={autoColumns} rows={list} rowKey={(r, i) => `${r.t.shp}-${i}`} empty="" className={neq ? `ccp-grid ccp-txn is-neq ccp-tx ${SIDE_CLASS[side]}` : 'ccp-grid ccp-txn'} />
      )}
      {pop && (
        <PartyInfoPopup kind="seg" who="Customer" code={pop.code} name={pop.name} domestic={!pop.intl}
          segs={pop.segs} contacts={pop.contacts} onClose={() => setPop(null)} />
      )}
    </>
  );
}
