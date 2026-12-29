import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  MasterPopupButton, MasterPopupCard, MasterPopupFooter, MasterPopupHeadButton, MasterPopupHeader, MasterPopupNote, MasterPopupTableBox,
} from '../master-kit/MasterPopup';
import { MasterTable, type MasterColumn } from '../master-kit/MasterTable';
import { MkAction, MkActions, MkDash, MkPill, MkSr, type MkTone } from '../master-kit/MasterCells';
import { MasterIcon } from '../master-kit/MasterIcon';
import TableFooter from '../ui/TableFooter';
import Tooltip from '../ui/Tooltip';
import { VaultDealDocs, type VaultDealDocsProps, type VaultDealSelection } from './VaultDealDocs';
import { VaultCodeCell, VaultDealPartyCell, codeColWidth, type VaultDealPartyCol, type VaultDealRow } from './VaultDealTable';
import { VaultPartyToggle, type VaultPartyToggleItem } from './VaultPartyToggle';
import { VAULT_ICON } from './vaultIcons';
import { VaultEmpty } from './VaultEmpty';
import { VaultFootChip } from './VaultFooter';
import { VAULT_POPUP_Z } from './vaultConfig';
import type { VaultShipmentDoc } from './vaultTypes';
import './evidence-vault.css';

export interface VaultCaseRow {
  deal: VaultDealRow;
  docs: VaultDealDocsProps;
}

export interface VaultCaseMode<K extends string> extends VaultPartyToggleItem<K> {
  sub: string;
  partyCols: VaultDealPartyCol[];
  match: (row: VaultCaseRow) => boolean;
}

const PAGE_SIZE = 5;

const docKey = (d: VaultShipmentDoc) => (d.db_id != null ? `${d.doc_type ?? ''}#${d.db_id}` : `n#${d.name}#${d.sig_req_id}`);

const caseDocs = ({ buyer, consignee, buyerIsConsignee, primaryParty }: VaultDealDocsProps): VaultShipmentDoc[] => {
  if (buyerIsConsignee) return primaryParty === 'consignee' ? consignee : buyer;
  const seen = new Set<string>();
  return [...buyer, ...consignee].filter(d => { const k = docKey(d); if (seen.has(k)) return false; seen.add(k); return true; });
};

const signCounts = (docs: VaultShipmentDoc[]) => {
  const signed = docs.filter(d => d.status === 'Signed').length;
  const sent = docs.filter(d => d.status === 'Pending' && (d.sig_req_id > 0 || !!d.signature_request_id)).length;
  const declined = docs.filter(d => d.status === 'Declined').length;
  return { total: docs.length, signed, sent, declined, pending: docs.length - signed - sent - declined };
};

const signState = (c: ReturnType<typeof signCounts>): { tone: MkTone; text: string } =>
  !c.total ? { tone: 'grey', text: 'No documents' }
    : c.signed === c.total ? { tone: 'green', text: 'Complete' }
      : c.declined ? { tone: 'crimson', text: 'Declined' }
        : c.signed || c.sent ? { tone: 'amber', text: 'Partial' }
          : { tone: 'red', text: 'Pending' };

const caseLabel = (deal: VaultDealRow) => deal.shipment || deal.opportunity || '—';

function DocsCell({ docs }: { docs: VaultShipmentDoc[] }) {
  const c = signCounts(docs);
  return (
    <span className="evv-cov__docs">
      <span className="evv-cov__cnt"><b>{c.signed}</b>/{c.total} signed</span>
      {(c.sent > 0 || c.pending > 0 || c.declined > 0) && (
        <span className="evv-cov__mini">
          {c.sent > 0 && <MkPill tone="amber">{c.sent} sent</MkPill>}
          {c.pending > 0 && <MkPill tone="red">{c.pending} pending</MkPill>}
          {c.declined > 0 && <MkPill tone="crimson">{c.declined} declined</MkPill>}
        </span>
      )}
    </span>
  );
}

function CaseParty({ name, icon, max }: { name: string; icon: ReactNode; max: number }) {
  return (
    <Tooltip label={name} disabled={name.length <= max}>
      <span className="evv-cov__who"><MkPill tone="teal" icon={icon}><span>{name}</span></MkPill></span>
    </Tooltip>
  );
}

function CaseContext({ docs }: { docs: VaultDealDocsProps }) {
  const buyer = docs.buyerName || '';
  const cons = docs.consigneeName && docs.consigneeName !== '—' ? docs.consigneeName : '';
  if (docs.buyerIsConsignee) {
    return buyer ? (
      <span className="evv-cov__ctx">
        <CaseParty name={buyer} icon={VAULT_ICON.user} max={28} />
        <MkPill tone="aqua" type>Customer = Consignee</MkPill>
      </span>
    ) : null;
  }
  return (
    <span className="evv-cov__ctx">
      {buyer && <CaseParty name={buyer} icon={VAULT_ICON.user} max={24} />}
      {cons && <CaseParty name={cons} icon={VAULT_ICON.home} max={24} />}
    </span>
  );
}

export function VaultCaseOverview<K extends string>({ code, name, modes, initialMode, rows, focused = false, onClose }: {
  code: string;
  name: string;
  modes: VaultCaseMode<K>[];
  initialMode: K;
  rows: VaultCaseRow[];
  focused?: boolean;
  onClose: () => void;
}) {
  const ovRef = useRef<HTMLDivElement>(null);
  const [modeKey, setModeKey] = useState<K>(initialMode);
  const [page, setPage] = useState(1);
  const focusId = focused && rows.length === 1 ? rows[0].deal.id : null;
  const [openId, setOpenId] = useState<number | null>(focusId);
  const [selection, setSelection] = useState<VaultDealSelection | null>(null);
  const picked = selection?.docs.length ? selection : null;

  const mode = modes.find(m => m.key === modeKey) ?? modes[0];
  const list = rows.filter(mode.match);
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const cur = Math.min(page, pages);
  const start = (cur - 1) * PAGE_SIZE;
  const shown = list.slice(start, start + PAGE_SIZE);
  const open = openId == null ? null : rows.find(r => r.deal.id === openId) ?? null;

  const back = () => { setOpenId(null); setSelection(null); };
  const pick = (r: VaultCaseRow) => { setSelection(null); setOpenId(r.deal.id); };
  const switchMode = (k: K) => { setModeKey(k); setPage(1); };

  useLayoutEffect(() => {
    const html = document.documentElement, body = document.body;
    const prev = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const layers = document.querySelectorAll('.mk-pop-ov');
      if (layers[layers.length - 1] === ovRef.current) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const shpW = codeColWidth(list.map(r => r.deal.shipment), 120);
  const oppW = codeColWidth(list.map(r => r.deal.opportunity), 130);
  const columns: MasterColumn<VaultCaseRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 64, render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'shp', label: 'Shipment ID', width: shpW, render: ({ deal }) => <VaultCodeCell code={deal.shipment} date={deal.shipmentDate} width={shpW} /> },
    { key: 'opp', label: 'Opportunity ID', width: oppW, render: ({ deal }) => <VaultCodeCell code={deal.opportunity} date={deal.opportunityDate} width={oppW} /> },
    ...mode.partyCols.map((c, ci): MasterColumn<VaultCaseRow> => ({
      key: c.key, label: c.label, width: 240, grow: true, align: 'left',
      render: ({ deal }) => (deal.parties[ci]?.name ? <VaultDealPartyCell p={deal.parties[ci]} col={c} /> : <MkDash />),
    })),
    { key: 'docs', label: 'Documents', width: 190, render: ({ docs }) => <DocsCell docs={caseDocs(docs)} /> },
    { key: 'st', label: 'Signing Status', width: 130, render: ({ docs }) => { const s = signState(signCounts(caseDocs(docs))); return <MkPill dot tone={s.tone}>{s.text}</MkPill>; } },
    {
      key: 'act', label: 'Action', width: 76,
      render: r => <MkActions><MkAction icon={MasterIcon.chevronRight(15)} label="View documents" onClick={() => pick(r)} /></MkActions>,
    },
  ];

  const openDocs = open ? caseDocs(open.docs) : [];
  const openSigned = openDocs.filter(d => d.status === 'Signed').length;
  const openLabel = open ? caseLabel(open.deal) : '';
  const partyLine = `${code ? `${code} · ` : ''}${name}`;
  const sendSelected = () => {
    if (!open || !picked) return;
    open.docs.onBulkSend?.(picked.docs, picked.party);
    setSelection(null);
  };

  return createPortal(
    <div ref={ovRef} className="mk-pop-ov" style={{ zIndex: VAULT_POPUP_Z }}>
      <div className="mk-pop evv-cov" role="dialog" aria-modal="true"
        aria-label={open ? `Case to Case · ${openLabel}` : 'Case to Case Documents & Agreements · Overview'}>
        <MasterPopupHeader
          form
          icon={VAULT_ICON.list}
          title={open ? `Case to Case · ${openLabel}` : 'Case to Case Documents & Agreements · Overview'}
          sub={open
            ? `${open.deal.shipment ? 'Shipment' : 'Opportunity'} trade documents & agreements — ${partyLine}`
            : `${partyLine} — select a shipment to view its documents.`}
          actions={open && focusId == null ? <MasterPopupHeadButton onClick={back}>{MasterIcon.chevronLeft(14)}Back to list</MasterPopupHeadButton> : undefined}
          onClose={onClose}
        />
        <div className="mk-pop-bd">
          {open ? (
            <MasterPopupCard
              icon={VAULT_ICON.file}
              title="Trade Documents & Agreements"
              sub={`${open.deal.shipment ? 'Shipment' : 'Opportunity'} ${openLabel} · ${openSigned} of ${openDocs.length} signed`}
              count={openDocs.length}
              actions={<CaseContext docs={open.docs} />}
            >
              <VaultDealDocs key={open.deal.id} {...open.docs} leadId={open.deal.id} selection={selection} onSelection={setSelection} pageSize={PAGE_SIZE} />
            </MasterPopupCard>
          ) : (
            <MasterPopupCard icon={VAULT_ICON.truck} title="Shipments" sub={`${mode.sub} · select a shipment to view its trade documents & agreements`} count={list.length}>
              {modes.length > 1 && <VaultPartyToggle inline items={modes.map(m => ({ key: m.key, label: m.label, icon: m.icon, count: rows.filter(m.match).length }))} active={mode.key} onSelect={switchMode} />}
              <MasterPopupTableBox>
                <MasterTable
                  columns={columns}
                  rows={shown}
                  rowKey={r => r.deal.id}
                  onRowClick={pick}
                  empty={<VaultEmpty title="No case documents yet" />}
                />
              </MasterPopupTableBox>
              {list.length > 0 && (
                <TableFooter plain total={list.length} page={cur} pageSize={PAGE_SIZE} onPage={setPage} unit="shipments" />
              )}
            </MasterPopupCard>
          )}
        </div>
        <MasterPopupFooter start={(
          <MasterPopupNote icon={MasterIcon.info()}>
            {open && picked
              ? <><VaultFootChip>{picked.docs.length}</VaultFootChip> document{picked.docs.length > 1 ? 's' : ''} selected</>
              : <>Documents of <VaultFootChip>{open ? openLabel : code || name}</VaultFootChip></>}
          </MasterPopupNote>
        )}>
          <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
          {open && open.docs.onBulkSend && (
            <Tooltip label="Select the documents to send for signature" disabled={!!picked}>
              <MasterPopupButton primary className={picked ? undefined : 'evv-cov__send-off'} onClick={sendSelected}>
                {VAULT_ICON.send}Send for Signature
              </MasterPopupButton>
            </Tooltip>
          )}
        </MasterPopupFooter>
      </div>
    </div>,
    document.body,
  );
}
