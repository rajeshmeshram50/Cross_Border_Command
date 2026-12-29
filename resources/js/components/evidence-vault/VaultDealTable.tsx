import { Fragment, useState, type ReactNode } from 'react';
import type { MasterColumn } from '../master-kit/MasterTable';
import { MkCode, MkDash, MkEntity, MkPill, MkSr, MkSubLine, MkTag, type MkTone } from '../master-kit/MasterCells';
import Tooltip from '../ui/Tooltip';
import { VAULT_ICON } from './vaultIcons';
import { VaultCheck } from './VaultDealDocs';
import type { VaultDocSectionPill } from './VaultDocSection';
import './evidence-vault.css';

export interface VaultRatio { ratio: string; pct: number }

export interface VaultDealParty {
  name: string;
  code?: string | null;
  location?: string | null;
  tag?: ReactNode;
}

export interface VaultDealRow {
  id: number;
  shipment: string | null;
  shipmentDate?: string | null;
  opportunity: string;
  opportunityDate?: string | null;
  parties: VaultDealParty[];
  ratios: VaultRatio[];
}

export interface VaultDealPartyCol { key: string; label: string; icon: ReactNode }
export interface VaultDealRatioCol { key: string; label: string; width: number }

export interface VaultDealCheck {
  state: (r: VaultDealRow) => { on: number; total: number };
  onToggle: (r: VaultDealRow, on: boolean) => void;
}

const checkTip = (on: number, total: number) =>
  total === 0 ? 'Nothing on this shipment can be sent right now' : on >= total ? 'Clear the selection on this shipment' : 'Select every document on this shipment that is not sent yet or was declined';

export type VaultRatioTone = 'ok' | 'warn' | 'bad' | 'na';

export const ratioParts = (r: VaultRatio) => {
  const [d, t] = (r.ratio || '0/0').split('/').map(n => parseInt(n, 10) || 0);
  return { done: d, total: t };
};

export const ratioTone = (r: VaultRatio): VaultRatioTone => {
  const { done, total } = ratioParts(r);
  return total === 0 ? 'na' : done >= total ? 'ok' : done === 0 ? 'bad' : 'warn';
};

export const VAULT_DEAL_CUSTOMER: VaultDealPartyCol = { key: 'cust', label: 'Customer', icon: VAULT_ICON.user };
export const VAULT_DEAL_CONSIGNEE: VaultDealPartyCol = { key: 'csg', label: 'Consignee', icon: VAULT_ICON.home };
export const VAULT_DEAL_BOTH_PARTIES: VaultDealPartyCol[] = [VAULT_DEAL_CUSTOMER, VAULT_DEAL_CONSIGNEE];

export type VaultDealMode = 'buyer-eq-consignee' | 'buyer-neq-consignee';

export const VAULT_DEAL_MODES: { key: VaultDealMode; label: string; icon: ReactNode }[] = [
  { key: 'buyer-eq-consignee', label: 'Customer = Consignee', icon: VAULT_ICON.user },
  { key: 'buyer-neq-consignee', label: 'Customer ≠ Consignee', icon: VAULT_ICON.truck },
];

export const vaultDealInMode = (mode: VaultDealMode, buyerIsConsignee?: boolean) => !buyerIsConsignee === (mode === 'buyer-neq-consignee');

const CODE_CHAR_PX = 7;
const CODE_CELL_PAD = 48;
const CODE_COL_MAX = 180;
export const codeColWidth = (codes: (string | null | undefined)[], min: number) =>
  Math.min(CODE_COL_MAX, Math.max(min, Math.ceil(Math.max(0, ...codes.map(c => (c ?? '').length)) * CODE_CHAR_PX + CODE_CELL_PAD)));

export function VaultCodeCell({ code, date, width }: { code?: string | null; date?: string | null; width: number }) {
  if (!code) return <MkDash />;
  const fits = Math.floor((width - CODE_CELL_PAD) / CODE_CHAR_PX);
  return (
    <Tooltip label={code} disabled={code.length <= fits}>
      <span className="evv-codecell"><MkCode code={code} date={date ?? undefined} /></span>
    </Tooltip>
  );
}

export const VAULT_DEAL_RATIO_COLS: VaultDealRatioCol[] = [
  { key: 'kyc', label: 'KYC', width: 62 },
  { key: 'dd', label: 'Due Diligence', width: 74 },
  { key: 'tl', label: 'Trade License', width: 68 },
  { key: 'td', label: 'Trade Document', width: 78 },
  { key: 'agr', label: 'Agreement', width: 86 },
];

type DealRatioSource = { kyc: VaultRatio; due_dil: VaultRatio; trade_lic: VaultRatio; trade_docs: VaultRatio; agreement: VaultRatio };

export const vaultDealRatios = (r: DealRatioSource): VaultRatio[] => [r.kyc, r.due_dil, r.trade_lic, r.trade_docs, r.agreement];

export const vaultDealState = (ratios: VaultRatio[]): 'complete' | 'partial' | 'pending' => {
  const parts = ratios.map(ratioParts).filter(p => p.total > 0);
  if (parts.length && parts.every(p => p.done >= p.total)) return 'complete';
  return parts.some(p => p.done > 0) ? 'partial' : 'pending';
};

export const vaultDealPills = (rows: VaultDealRow[]): VaultDocSectionPill[] => {
  const n = { complete: 0, partial: 0, pending: 0 };
  rows.forEach(r => { n[vaultDealState(r.ratios)] += 1; });
  return [
    ...(n.complete ? [{ key: 'c', tone: 'green' as const, text: `Complete ${n.complete}` }] : []),
    ...(n.partial ? [{ key: 'p', tone: 'amber' as const, text: `Partial ${n.partial}` }] : []),
    ...(n.pending ? [{ key: 'n', tone: 'red' as const, text: `Pending ${n.pending}` }] : []),
  ];
};

const RATIO_PILL: Record<VaultRatioTone, MkTone> = { ok: 'green', warn: 'amber', bad: 'red', na: 'grey' };

export function VaultRatioCell({ r }: { r: VaultRatio }) {
  const { done, total } = ratioParts(r);
  return (
    <span className={`evv-ratio is-${ratioTone(r)}`}>
      <MkPill tone={RATIO_PILL[ratioTone(r)]}>{done}/{total}</MkPill>
      <span className="evv-ratio__bar"><b style={{ width: `${Math.min(100, Math.max(0, r.pct))}%` }} /></span>
      <span className="evv-ratio__pc">{r.pct}%</span>
    </span>
  );
}

export function VaultDealPartyCell({ p, col }: { p: VaultDealParty; col: VaultDealPartyCol }) {
  const meta = p.code || p.location;
  return (
    <span className="evv-deal__pty">
      <MkEntity icon={col.icon} title={p.name} fit size="lg">
        {meta && (
          <span className="evv-deal__meta">
            {p.code && <MkTag title={p.code}>{p.code}</MkTag>}
            {p.location && <MkSubLine icon={VAULT_ICON.mapPin} title={p.location}>{p.location}</MkSubLine>}
          </span>
        )}
        {p.tag}
      </MkEntity>
    </span>
  );
}

export function VaultDealTable({ rows, partyCols, ratioCols, empty, check, renderExpanded }: {
  rows: VaultDealRow[];
  partyCols: VaultDealPartyCol[];
  ratioCols: VaultDealRatioCol[];
  empty: ReactNode;
  check?: VaultDealCheck;
  renderExpanded: (row: VaultDealRow) => ReactNode;
}) {
  const [openIds, setOpenIds] = useState<ReadonlySet<number>>(() => new Set());
  const isOpen = (id: number) => openIds.has(id);
  const toggle = (id: number) => setOpenIds(cur => {
    const next = new Set(cur);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const rowCheck = (r: VaultDealRow) => {
    if (!check) return null;
    const { on, total } = check.state(r);
    return (
      <Tooltip label={checkTip(on, total)}>
        <span className="evv-chk-wrap">
          <VaultCheck label={`Select the documents of ${r.shipment ?? r.opportunity}`} checked={total > 0 && on >= total} indeterminate={on > 0}
            disabled={total === 0} onChange={v => check.onToggle(r, v)} />
        </span>
      </Tooltip>
    );
  };

  const shpW = codeColWidth(rows.map(r => r.shipment), 88);
  const oppW = codeColWidth(rows.map(r => r.opportunity), 96);
  const columns: MasterColumn<VaultDealRow>[] = [
    {
      key: 'arr', label: '', width: check ? 76 : 46,
      render: r => (
        <span className="evv-deal__ctl">
          {rowCheck(r)}
          <button type="button" className="evv-deal__arr" aria-expanded={isOpen(r.id)} aria-label={isOpen(r.id) ? 'Hide documents' : 'Show documents'}
            onClick={e => { e.stopPropagation(); toggle(r.id); }}>
            {VAULT_ICON.chevron}
          </button>
        </span>
      ),
    },
    { key: 'sr', label: 'Sr. No', width: 46, render: (_r, i) => <MkSr n={i + 1} /> },
    { key: 'shp', label: 'Shipment ID', width: shpW, render: r => <VaultCodeCell code={r.shipment} date={r.shipmentDate} width={shpW} /> },
    { key: 'opp', label: 'Opportunity ID', width: oppW, render: r => <VaultCodeCell code={r.opportunity} date={r.opportunityDate} width={oppW} /> },
    ...partyCols.map((c, ci): MasterColumn<VaultDealRow> => ({
      key: c.key, label: c.label, width: 180, grow: true, align: 'left',
      render: r => (r.parties[ci]?.name ? <VaultDealPartyCell p={r.parties[ci]} col={c} /> : <MkDash />),
    })),
    ...ratioCols.map((c, ci): MasterColumn<VaultDealRow> => ({
      key: c.key, label: c.label, width: c.width,
      render: r => <VaultRatioCell r={r.ratios[ci] ?? { ratio: '0/0', pct: 0 }} />,
    })),
  ];

  return (
    <div className="mk-tblwrap mk-scrollbar evv-tbl evv-deal">
      <table className="mk-tbl" style={{ minWidth: columns.reduce((sum, c) => sum + c.width, 0) }}>
        <colgroup>
          {columns.map(c => <col key={c.key} style={c.grow ? undefined : { width: c.width }} />)}
        </colgroup>
        <thead>
          <tr>{columns.map(c => <th key={c.key} scope="col" className={c.align === 'left' ? 'is-left' : undefined}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td className="mk-empty" colSpan={columns.length}>{empty}</td></tr>
          ) : rows.map((r, i) => (
            <Fragment key={r.id}>
              <tr className={isOpen(r.id) ? 'is-clickable is-open' : 'is-clickable'} onClick={() => toggle(r.id)}>
                {columns.map(c => <td key={c.key} className={c.align === 'left' ? 'is-left' : undefined}>{c.render(r, i)}</td>)}
              </tr>
              {isOpen(r.id) && <tr className="evv-deal__sub"><td colSpan={columns.length}>{renderExpanded(r)}</td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
