import { useMemo, useState, type ReactNode } from 'react';
import { useSegmentStatusByName } from '../../../components/ui/SegmentBadge';
import {
  MasterTable, MasterListEmpty, MkCount, MkEntity, MkPill, MkLine, MkSubLine, MkClip, MkStack, MkTwoLine, MkRow, MkTag,
  MasterIcon, type MasterColumn,
} from '../../../components/master-kit';
import { P, sv, partyColumns, PartyInfoPopup, type PartyListRow } from '../../sales/core-masters/PartyListKit';
import { ClmTableSkeleton } from '../shared/clmKitForm';
import { CovCell, VaultAction, toPartyRow, COV_WIDTH, type CpParty, type CpCovKey } from './ClmProfileCells';

export type CpOrigin = { same: boolean; mirror?: { name: string; code: string; type?: string | null } | null };

type Noun = 'Customer' | 'Consignee';
type Row<T> = PartyListRow & { p: T };

const NAME_ICON: Record<Noun, ReactNode> = { Customer: MasterIcon.building(15, 2.2), Consignee: sv(P.truck, 15) };
const NAME_MAX: Record<Noun, number> = { Customer: 28, Consignee: 44 };
const VAULT_TIP: Record<Noun, string> = { Customer: 'Open Evidence Vault', Consignee: 'Open Evidence Vault (Only Consignee Specific)' };

function OriginCell({ o }: { o: CpOrigin }) {
  if (!o.same) {
    return (
      <MkStack>
        <MkPill tone="grey" icon={MasterIcon.user(11)} title="Consignee created with its own details">Independent</MkPill>
        <MkTwoLine title="New Consignee Profile" />
        <MkLine>Own details &amp; documents</MkLine>
      </MkStack>
    );
  }
  const m = o.mirror;
  return (
    <MkStack>
      <MkPill tone="aqua" icon={sv(P.copy, 11)} title={m ? `Profile copied from customer ${m.name} (${m.code})` : 'Profile copied from a customer'}>Same as Customer</MkPill>
      {m?.name && <MkTwoLine title={<MkClip text={m.name} max={44} />} />}
      {(m?.code || m?.type) && (
        <MkRow>
          {m.code && <MkTag>{m.code}</MkTag>}
          {m.type && <MkLine>{m.type}</MkLine>}
        </MkRow>
      )}
    </MkStack>
  );
}

export default function ClmPartyTable<T extends CpParty>({ noun, rows, start, loading, pageSize, scope, searching, link, shipTip, origin, onVault }: {
  noun: Noun;
  rows: T[];
  start: number;
  loading: boolean;
  pageSize: number;
  scope: 'international' | 'domestic';
  searching: boolean;
  link: { label: string; count: (p: T) => number; tip: (p: T, n: number) => string; onClick: (p: T) => void };
  shipTip: (p: T) => string;
  origin?: (p: T) => CpOrigin;
  onVault: (p: T) => void;
}) {
  const statusOf = useSegmentStatusByName();
  const [pop, setPop] = useState<{ row: Row<T>; kind: 'seg' | 'contact' } | null>(null);

  const list = useMemo<Row<T>[]>(() => rows.map((p) => ({ ...toPartyRow(p, statusOf), p })), [rows, statusOf]);

  const col = partyColumns<Row<T>>({
    noun, icon: NAME_ICON[noun], start,
    widths: { seg: 124, flag: 0, loc: 165 },
    onMore: (row, kind) => setPop({ row, kind }),
    profile: true,
  });
  const cov = (key: CpCovKey, label: string): MasterColumn<Row<T>> => ({
    key, label, width: COV_WIDTH[key], render: (r) => <CovCell p={r.p[key]} />,
  });
  const name: MasterColumn<Row<T>> = {
    ...col.name, width: 140, grow: true,
    render: (r) => {
      const place = [r.state, r.country].filter(Boolean).join(', ');
      return (
        <MkEntity icon={NAME_ICON[noun]} title={r.name} maxChars={NAME_MAX[noun]}>
          {r.category && <MkPill tone="teal" dot type title={r.category}><span>{r.category}</span></MkPill>}
          {place && <MkSubLine icon={MasterIcon.mapPin(11)} title={place}>{place}</MkSubLine>}
        </MkEntity>
      );
    },
  };
  const mid: MasterColumn<Row<T>>[] = origin
    ? [{ key: 'origin', label: `${noun} Origin`, width: 142, grow: true, render: (r) => <OriginCell o={origin(r.p)} /> }, { ...col.seg, grow: true }]
    : [{ ...col.seg, grow: true }, { ...col.loc, grow: true }];
  const columns: MasterColumn<Row<T>>[] = [
    { ...col.sr, width: 40 }, { ...col.code, width: 78 }, name, ...mid, { ...col.contact, width: 140, grow: true },
    {
      key: 'link', label: link.label, width: 96,
      render: (r) => {
        const n = link.count(r.p);
        return <MkCount value={n} onClick={() => link.onClick(r.p)} label={link.tip(r.p, n)} />;
      },
    },
    cov('kyc', 'KYC'), cov('dd', 'Due Diligence'), cov('tl', 'Trade License'),
    { key: 'ship', label: 'Total Shipments', width: 84, render: (r) => <MkCount value={r.p.ship} label={shipTip(r.p)} /> },
    cov('td', 'Trade Document'), cov('agr', 'Agreement'),
    {
      key: 'act', label: 'Action', width: 154,
      render: (r) => <VaultAction tip={VAULT_TIP[noun]} disabled={!r.p.db_id} onClick={() => onVault(r.p)} />,
    },
  ];

  const plural = `${noun.toLowerCase()}s`;
  return (
    <>
      {loading ? (
        <ClmTableSkeleton columns={columns} rows={pageSize} />
      ) : list.length === 0 ? (
        <MasterListEmpty icon={sv(scope === 'international' ? P.globe : P.home, 30)} title={searching ? `No ${plural} match` : `No ${scope} ${plural} yet`}>
          {searching ? 'Try another code, name or country, or clear the search.' : `${noun}s based ${scope === 'international' ? 'outside' : 'in'} India will appear here once they are onboarded.`}
        </MasterListEmpty>
      ) : (
        <MasterTable columns={columns} rows={list} rowKey={(r) => r.code} empty="" className={`ccp-grid ccp-party ccp-party--${origin ? 'csg' : 'cust'}`} />
      )}
      {pop && (
        <PartyInfoPopup kind={pop.kind} who={noun} code={pop.row.code} name={pop.row.name} domestic={!pop.row.intl}
          segs={pop.row.segs} contacts={pop.row.contacts} onClose={() => setPop(null)} />
      )}
    </>
  );
}
