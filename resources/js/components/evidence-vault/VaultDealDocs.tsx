import { useEffect, useRef, useState, type ReactNode } from 'react';
import api from '../../api';
import { useToast } from '../../contexts/ToastContext';
import { resolveFileUrl } from '../../utils/resolveFileUrl';
import type { SigReqRow } from '../../utils/vaultSignatureRows';
import Tooltip from '../ui/Tooltip';
import TableFooter from '../ui/TableFooter';
import { MasterTable, type MasterColumn } from '../master-kit/MasterTable';
import { MkAction, MkActions, MkEntity, MkPill, MkSr, MkTag, type MkTone } from '../master-kit/MasterCells';
import { MasterIcon } from '../master-kit/MasterIcon';
import { VaultPartyToggle } from './VaultPartyToggle';
import { VaultEmpty } from './VaultEmpty';
import VaultTrackTimeline from './VaultTrackTimeline';
import { vaultDay } from './vaultConfig';
import VaultDeclineReason from './VaultDeclineReason';
import { VAULT_ICON } from './vaultIcons';
import { remindSignature, saveSignatureFile, signFileStem } from './vaultSignActions';
import type { ShipmentSendParty, VaultShipmentDoc } from './vaultTypes';
import './evidence-vault.css';

type PartyTab = 'buyer' | 'consignee' | 'both';

export const STATUS_TONE: Record<VaultShipmentDoc['status'], MkTone> = {
  Signed: 'green',
  Pending: 'amber',
  Declined: 'crimson',
  Expired: 'red',
  Draft: 'red',
  Recalled: 'grey',
};

export const signStatusLabel = (status: string) => (status === 'Draft' ? 'Pending' : status === 'Pending' ? 'Sent' : status);

const TAB_EMPTY: Record<PartyTab, string> = {
  buyer: 'No customer documents yet',
  consignee: 'No consignee documents yet',
  both: 'No shared documents yet',
};

export const docKey = (d: VaultShipmentDoc) => (d.db_id != null ? `${d.doc_type ?? ''}#${d.db_id}` : `n#${d.name}#${d.sig_req_id}`);
export const sigIdOf = (d: VaultShipmentDoc) => d.signature_request_id ?? (d.sig_req_id > 0 ? d.sig_req_id : null);
export const isOptional = (d: VaultShipmentDoc) => d.required === 'O' || d.required === 'OPT';
export const isAgreement = (d: VaultShipmentDoc) => d.doc_type === 'agreement';
export const sigDocIndex = (row: SigReqRow | undefined, d: VaultShipmentDoc): number => {
  const id = Number(d.db_id);
  if (!row || !id) return 0;
  const kinds = row.metadata?.doc_kind_ids;
  if (kinds) {
    const trade = (kinds.trade_doc ?? []).map(Number);
    const at = isAgreement(d) ? (kinds.agreement ?? []).map(Number).indexOf(id) : trade.indexOf(id);
    if (at >= 0) return isAgreement(d) ? trade.length + at : at;
  }
  return Math.max(0, (row.trade_doc_ids ?? []).map(Number).indexOf(id));
};
export const isResend = (d: VaultShipmentDoc) => d.status === 'Declined' || d.status === 'Recalled';
export const sendableDoc = (d: VaultShipmentDoc) => {
  if (!d.db_id && !d.pi_id) return false;
  if (d.status === 'Signed' || (d.status === 'Pending' && d.sig_req_id > 0)) return false;
  if (isResend(d)) return true;
  const piSend = !!d.pi_id && !d.sig_req_id;
  return d.status === 'Draft' ? (!!d.db_id || piSend) : piSend && d.status !== 'Expired';
};
type LeadSegment = { trade_documents?: { db_id?: number | null; reference?: string | null }[]; agreements?: { id?: number | null; code?: string | null }[] };
const leadCodes = new Map<number, Promise<Map<string, string>>>();
const NO_CODES = new Map<string, string>();
const loadLeadCodes = (leadId: number) => {
  let codes = leadCodes.get(leadId);
  if (!codes) {
    codes = api.get(`/clm/leads/${leadId}/agreement-applicable`, { params: { light: 1 } }).then(r => {
      const out = new Map<string, string>();
      ((r.data?.data?.segments ?? []) as LeadSegment[]).forEach(s => {
        (s.trade_documents ?? []).forEach(t => { if (t.db_id && t.reference) out.set(`trade_doc#${t.db_id}`, t.reference); });
        (s.agreements ?? []).forEach(a => { if (a.id && a.code) out.set(`agreement#${a.id}`, a.code); });
      });
      return out;
    }, () => { leadCodes.delete(leadId); return new Map<string, string>(); });
    leadCodes.set(leadId, codes);
  }
  return codes;
};
function useLeadDocCodes(leadId?: number) {
  const [codes, setCodes] = useState<Map<string, string> | null>(null);
  useEffect(() => {
    if (!leadId) return;
    let alive = true;
    void loadLeadCodes(leadId).then(m => { if (alive) setCodes(m); });
    return () => { alive = false; };
  }, [leadId]);
  return leadId ? codes : NO_CODES;
}

export const vaultDocStem = (d: VaultShipmentDoc) => signFileStem(d.pi_code || d.name);
export const selectableDoc = (d: VaultShipmentDoc) => !!d.db_id && !d.pi_id && (d.status === 'Draft' || isResend(d));

export function VaultCheck({ checked, indeterminate, disabled, label, onChange }: {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!indeterminate && !checked; }, [indeterminate, checked]);
  return (
    <label className="evv-chk" onClick={e => e.stopPropagation()}>
      <input ref={ref} type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

function ReqToggle({ optional, locked, note, busy, onSet }: { optional: boolean; locked: boolean; note?: string; busy?: boolean; onSet?: (required: boolean) => void }) {
  if (onSet && !locked) {
    return (
      <span className="evv-seg is-edit" role="group" aria-label="Required status">
        {[true, false].map(req => (
          <button key={String(req)} type="button" disabled={busy} aria-pressed={req !== optional} className={req !== optional ? 'evv-seg__b is-on' : 'evv-seg__b'}
            onClick={() => { if (req === optional) onSet(req); }}>
            {req !== optional && VAULT_ICON.tick}{req ? 'Necessary' : 'Not Necessary'}
          </button>
        ))}
      </span>
    );
  }
  return (
    <Tooltip label={note ?? (locked ? 'Locked after signing' : "Set by the segment's document rules")}>
      <span className={locked ? 'evv-seg is-lock' : 'evv-seg'} role="group" aria-label={optional ? 'Not Necessary' : 'Necessary'}>
        <span className={optional ? 'evv-seg__b' : 'evv-seg__b is-on'}>{!optional && VAULT_ICON.tick}Necessary</span>
        <span className={optional ? 'evv-seg__b is-on' : 'evv-seg__b'}>{optional && VAULT_ICON.tick}Not Necessary</span>
      </span>
    </Tooltip>
  );
}

export interface VaultDealSelection { docs: VaultShipmentDoc[]; party: ShipmentSendParty }

export type VaultDealDocsSource = Pick<VaultDealDocsProps, 'buyer' | 'consignee' | 'buyerIsConsignee' | 'primaryParty'>;

const startTab = (p: VaultDealDocsSource, sel?: VaultDealSelection | null): PartyTab => {
  if (sel) return sel.party;
  return p.primaryParty ?? 'buyer';
};

const tabDocs = (p: VaultDealDocsSource, tab: PartyTab): VaultShipmentDoc[] => {
  if (p.buyerIsConsignee) return p.primaryParty === 'consignee' ? p.consignee : p.buyer;
  const buyerKeys = new Set(p.buyer.map(docKey));
  const consKeys = new Set(p.consignee.map(docKey));
  if (tab === 'both') return p.buyer.filter(d => consKeys.has(docKey(d)));
  return tab === 'buyer' ? p.buyer.filter(d => !consKeys.has(docKey(d))) : p.consignee.filter(d => !buyerKeys.has(docKey(d)));
};

const tabParty = (p: VaultDealDocsSource, tab: PartyTab): ShipmentSendParty =>
  p.buyerIsConsignee ? (p.primaryParty === 'consignee' ? 'consignee' : 'buyer') : tab;

export interface VaultDealCase {
  readOnly?: string;
  codes: Map<string, string>;
  busy: string[];
  lockNote: (doc: VaultShipmentDoc) => string | undefined;
  statusText: (doc: VaultShipmentDoc) => string;
  onRequired: (doc: VaultShipmentDoc, required: boolean) => void;
  onPreview: (doc: VaultShipmentDoc, party: ShipmentSendParty) => void;
}

export interface VaultDealDocsProps {
  skeleton?: (columns: MasterColumn<VaultShipmentDoc>[]) => ReactNode;
  buyer: VaultShipmentDoc[];
  consignee: VaultShipmentDoc[];
  buyerIsConsignee?: boolean;
  buyerName?: string | null;
  consigneeName?: string | null;
  onSend?: (doc: VaultShipmentDoc, party: ShipmentSendParty) => void;
  onBulkSend?: (docs: VaultShipmentDoc[], party: ShipmentSendParty) => void;
  pendingSend?: { doc: VaultShipmentDoc; party: ShipmentSendParty } | null;
  onSigSettled?: () => void;
  context?: string | null;
  primaryParty?: 'buyer' | 'consignee';
  selection?: VaultDealSelection | null;
  onSelection?: (sel: VaultDealSelection | null) => void;
  pageSize?: number;
  leadId?: number;
  dealCase?: VaultDealCase;
}

export function VaultDealDocs(props: VaultDealDocsProps) {
  const { buyer, buyerIsConsignee, onSend, pendingSend, onSigSettled, context, selection = null, onSelection, pageSize, leadId, dealCase } = props;
  const leadCodesMap = useLeadDocCodes(leadId);
  const codes = dealCase?.codes ?? leadCodesMap;
  const toast = useToast();
  const [party, setParty] = useState<PartyTab>(() => startTab(props, selection));
  const [busy, setBusy] = useState<string | null>(null);
  const [track, setTrack] = useState<VaultShipmentDoc | null>(null);
  const [reason, setReason] = useState<VaultShipmentDoc | null>(null);
  const [page, setPage] = useState(1);
  const [reminded, setReminded] = useState<Record<number, number>>({});

  const single = !!buyerIsConsignee;
  const docs = tabDocs(props, party);

  const bulkOn = !!onSelection;
  const selectable = dealCase ? (d: VaultShipmentDoc) => sendableDoc(d) && !isOptional(d) : selectableDoc;
  const lockReason = (d: VaultShipmentDoc) =>
    dealCase && isOptional(d) ? 'Mark this document Necessary to send it'
      : d.pi_id && !dealCase ? 'The Proforma Invoice is sent from its own action'
      : d.status === 'Signed' ? 'Already signed'
        : d.status === 'Pending' ? 'Sent and awaiting signature'
          : d.status === 'Expired' ? 'The signing request has expired'
            : 'This document cannot be sent for signature yet';
  const pickable = docs.filter(selectable);
  const picked = (selection?.docs ?? []).map(docKey);
  const chosen = docs.filter(d => picked.includes(docKey(d)) && selectable(d));
  const allPicked = pickable.length > 0 && chosen.length === pickable.length;
  const sendParty = (d: VaultShipmentDoc): ShipmentSendParty =>
    (!single && party === 'both') ? 'both' : buyer.includes(d) ? 'buyer' : 'consignee';
  const setPicked = (keys: string[]) => {
    const next = docs.filter(d => keys.includes(docKey(d)) && selectable(d));
    onSelection?.({ docs: next, party: tabParty(props, party) });
  };
  const toggle = (d: VaultShipmentDoc) =>
    setPicked(picked.includes(docKey(d)) ? picked.filter(k => k !== docKey(d)) : [...picked, docKey(d)]);
  const selectTab = (t: PartyTab) => {
    if (t === party) return;
    setParty(t);
    setPage(1);
    onSelection?.(single ? null : { docs: [], party: t });
  };

  useEffect(() => { if (selection && !single) setParty(selection.party); }, [selection?.party, single]);

  const pages = pageSize ? Math.max(1, Math.ceil(docs.length / pageSize)) : 1;
  const cur = Math.min(page, pages);
  const start = pageSize ? (cur - 1) * pageSize : 0;
  const shown = pageSize ? docs.slice(start, start + pageSize) : docs;

  const run = async (key: string, job: () => Promise<void>, fail: string) => {
    setBusy(key);
    try { await job(); } catch (e: any) {
      toast.error(fail, e?.response?.data?.message || e?.message || 'Please try again.');
    } finally { setBusy(null); }
  };

  const remind = (d: VaultShipmentDoc) => run(`r${d.sig_req_id}`, async () => {
    const n = await remindSignature(d.sig_req_id);
    setReminded(m => ({ ...m, [d.sig_req_id]: n }));
    toast.success('Reminder sent', `${d.name} — the signer has been reminded.`);
  }, 'Could not send reminder');

  const viewSigned = (d: VaultShipmentDoc) => {
    const id = sigIdOf(d);
    if (d.signed_url) { window.open(resolveFileUrl(d.signed_url), '_blank', 'noopener'); return; }
    if (!id) return;
    void run(`v${docKey(d)}`, async () => {
      const r = await api.get(`/clm/signature-requests/${id}/view-file/0`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }, 'Could not open the signed copy');
  };

  const save = (d: VaultShipmentDoc, kind: 'signed' | 'certificate') => {
    const id = sigIdOf(d);
    if (!id) return;
    void run(`${kind[0]}${docKey(d)}`, async () => {
      await saveSignatureFile(id, kind, vaultDocStem(d));
    }, kind === 'signed' ? 'Could not download the signed copy' : 'Could not download the certificate');
  };

  const primary = (d: VaultShipmentDoc): ReactNode => {
    const id = sigIdOf(d);
    const sending = !!pendingSend && pendingSend.doc === d;
    if (d.status === 'Signed') {
      return <MkAction icon={VAULT_ICON.signed} label="View Signed Copy" disabled={!d.signed_url && !id} busy={busy === `v${docKey(d)}`} onClick={() => viewSigned(d)} />;
    }
    if (d.status === 'Pending' && d.sig_req_id > 0) {
      if (dealCase?.readOnly) return <MkAction icon={VAULT_ICON.bell} label={dealCase.readOnly} disabled onClick={() => {}} />;
      const sentN = reminded[d.sig_req_id] ?? d.reminder_count ?? 0;
      return <MkAction icon={VAULT_ICON.bell} label={busy === `r${d.sig_req_id}` ? 'Sending reminder…' : `Send Reminder${sentN ? ` (${sentN} sent)` : ''}`} busy={busy === `r${d.sig_req_id}`} onClick={() => void remind(d)} />;
    }
    if (!onSend || !sendableDoc(d)) return null;
    if (dealCase?.readOnly) return <MkAction icon={VAULT_ICON.send} label={dealCase.readOnly} disabled onClick={() => {}} />;
    if (dealCase && isOptional(d)) return <MkAction icon={VAULT_ICON.send} label="Mark this document Necessary to send it" disabled onClick={() => {}} />;
    if (isResend(d)) {
      return <MkAction icon={VAULT_ICON.resend} label={sending ? 'Sending…' : `Resend for Signature (${d.status.toLowerCase()})`} busy={sending} onClick={() => onSend(d, sendParty(d))} />;
    }
    return <MkAction icon={VAULT_ICON.send} label={sending ? 'Sending…' : d.pi_id ? 'Send the Proforma Invoice for Signature' : 'Send for Signature'} busy={sending} onClick={() => onSend(d, sendParty(d))} />;
  };

  const actions = (d: VaultShipmentDoc) => {
    const id = sigIdOf(d);
    return (
      <MkActions>
        {primary(d)}
        {d.status === 'Signed' && (
          <>
            <MkAction soft icon={VAULT_ICON.download} label="Download Signed Copy" disabled={!id} busy={busy === `s${docKey(d)}`} onClick={() => save(d, 'signed')} />
            <MkAction soft icon={VAULT_ICON.award} label="Download Certificate" disabled={!id} busy={busy === `c${docKey(d)}`} onClick={() => save(d, 'certificate')} />
          </>
        )}
        {onSend && d.status !== 'Signed' && <MkAction soft icon={MasterIcon.eye()} label="View Draft" busy={!!dealCase?.busy.includes(`draft:${docKey(d)}`)} onClick={() => (dealCase && (dealCase.readOnly || isOptional(d)) ? dealCase.onPreview(d, sendParty(d)) : onSend(d, sendParty(d)))} />}
        {d.status === 'Declined' && id && <MkAction soft icon={VAULT_ICON.reason} label="View Declined Reason" onClick={() => setReason(d)} />}
        <MkAction soft icon={VAULT_ICON.clock} label="Document Tracking Timeline" onClick={() => setTrack(d)} />
      </MkActions>
    );
  };

  const columns: MasterColumn<VaultShipmentDoc>[] = [
    ...(bulkOn ? [{
      key: 'chk', width: 44,
      label: (
        <Tooltip label={pickable.length === 0 ? 'Nothing on this shipment can be sent right now' : allPicked ? 'Clear selection' : 'Select every document that is not sent yet or was declined'}>
          <span className="evv-chk-wrap">
            <VaultCheck label="Select all documents that can be sent" checked={allPicked} indeterminate={chosen.length > 0} disabled={pickable.length === 0}
              onChange={on => setPicked(on ? pickable.map(docKey) : [])} />
          </span>
        </Tooltip>
      ),
      render: (d: VaultShipmentDoc) => (
        <Tooltip label={selectable(d) ? 'Select to send for signature' : lockReason(d)}>
          <span className="evv-chk-wrap">
            <VaultCheck label={`Select ${d.name}`} checked={picked.includes(docKey(d)) && selectable(d)} disabled={!selectable(d)} onChange={() => toggle(d)} />
          </span>
        </Tooltip>
      ),
    } as MasterColumn<VaultShipmentDoc>] : []),
    { key: 'sr', label: 'Sr. No', width: 56, render: (_d, i) => <MkSr n={start + i + 1} /> },
    {
      key: 'doc', label: 'Document', width: 200, grow: true, align: 'left',
      render: d => {
        const code = d.pi_code || (d.db_id ? codes?.get(docKey(d)) : undefined);
        return (
          <span className="evv-dd__doc">
            <MkEntity title={(d.pi_id ? 'Proforma Invoice' : d.name) || '—'} fit>
              {code ? <MkTag title={code}>{code}</MkTag> : !codes && d.db_id ? <span className="evv-sk evv-dd__codesk" aria-hidden="true" /> : null}
              {dealCase && !single && <MkPill className={`evv-dd__party is-party-${party}`} tone="cyan">{party === 'both' ? 'Customer & consignee' : party === 'buyer' ? 'Customer document' : 'Consignee document'}</MkPill>}
            </MkEntity>
          </span>
        );
      },
    },
    { key: 'type', label: 'Document Type', width: 128, render: d => <MkPill type tone={isAgreement(d) ? 'sky' : 'cyan'}>{isAgreement(d) ? 'Agreement' : 'Trade Document'}</MkPill> },
    { key: 'req', label: 'Required Status', width: 236, render: d => { const note = dealCase?.lockNote(d); return <ReqToggle optional={isOptional(d)} locked={!!note || d.status === 'Signed'} note={note} busy={dealCase?.busy.includes(docKey(d))} onSet={dealCase && (req => dealCase.onRequired(d, req))} />; } },
    { key: 'gen', label: 'Generated Date', width: 122, render: d => { const g = vaultDay(d.generated_at); return g ? <span className="evv-date">{g}</span> : <span className="evv-na">—</span>; } },
    { key: 'status', label: 'Document Status', width: 126, render: d => <MkPill dot tone={STATUS_TONE[d.status] ?? 'red'}>{dealCase ? dealCase.statusText(d) : d.status}</MkPill> },
    { key: 'acts', label: 'Action', width: 198, render: actions },
  ];

  if (props.skeleton) return <div className="evv-dd">{props.skeleton(columns)}</div>;

  const tabs: { key: PartyTab; icon: ReactNode; label: string; count: number }[] = [
    { key: 'buyer', icon: VAULT_ICON.user, label: 'Customer Documents', count: tabDocs(props, 'buyer').length },
    { key: 'consignee', icon: VAULT_ICON.home, label: 'Consignee Documents', count: tabDocs(props, 'consignee').length },
    { key: 'both', icon: MasterIcon.users(), label: 'Both', count: tabDocs(props, 'both').length },
  ];

  return (
    <div className="evv-dd">
      {!single && <VaultPartyToggle inline items={tabs} active={party} onSelect={selectTab} />}
      <MasterTable
        className="evv-dd__tbl"
        columns={columns}
        rows={shown}
        rowKey={(d, i) => `${docKey(d)}-${start + i}`}
        rowClassName={d => (picked.includes(docKey(d)) && selectable(d) ? 'is-sel' : undefined)}
        empty={<VaultEmpty title={single ? 'No case documents yet' : TAB_EMPTY[party]} />}
      />
      {pageSize && docs.length > 0 && (
        <TableFooter plain total={docs.length} page={cur} pageSize={pageSize} onPage={setPage} unit="documents" />
      )}
      {track && (
        <VaultTrackTimeline
          doc={track}
          sigId={sigIdOf(track)}
          optional={isOptional(track)}
          agreement={isAgreement(track)}
          context={context}
          onClose={() => setTrack(null)}
          onSettled={() => onSigSettled?.()}
          onView={onSend && !dealCase?.readOnly && !(dealCase && isOptional(track)) ? () => { setTrack(null); onSend(track, sendParty(track)); } : track.status === 'Signed' ? () => { setTrack(null); viewSigned(track); } : undefined}
          onResend={onSend && !dealCase?.readOnly && isResend(track) && sendableDoc(track) && !(dealCase && isOptional(track)) ? () => { setTrack(null); onSend(track, sendParty(track)); } : undefined}
        />
      )}
      {reason && (
        <VaultDeclineReason
          name={reason.name}
          code={reason.pi_code}
          sigId={sigIdOf(reason)}
          optional={isOptional(reason)}
          agreement={isAgreement(reason)}
          context={context}
          onClose={() => setReason(null)}
          onView={onSend && !dealCase?.readOnly && !(dealCase && isOptional(reason)) ? () => { setReason(null); onSend(reason, sendParty(reason)); } : undefined}
          onResend={onSend && !dealCase?.readOnly && sendableDoc(reason) && !(dealCase && isOptional(reason)) ? () => { setReason(null); onSend(reason, sendParty(reason)); } : undefined}
        />
      )}
    </div>
  );
}
