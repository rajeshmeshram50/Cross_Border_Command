import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import type { SigReqRow } from '../../../../utils/vaultSignatureRows';
import { LeadTableSkeleton } from '../leadMeta';
import {
  MasterIcon, MasterPopup, MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupNote, MkCode,
} from '../../../../components/master-kit';
import { VaultDealDocs, docKey, isAgreement, isOptional, sendableDoc, type VaultDealSelection } from '../../../../components/evidence-vault/VaultDealDocs';
import type { ShipmentSendParty, VaultShipmentDoc } from '../../../../components/evidence-vault/vaultTypes';
import { vaultDay } from '../../../../components/evidence-vault/vaultConfig';
import { VAULT_ICON } from '../../../../components/evidence-vault/vaultIcons';
import { docRefs } from '../LeadEvidenceVaultModal';
import { fetchSalesPdf, openPdf } from '../salesDocActions';
import { VIEW_ONLY } from './stages/stageTypes';
import '../salesOpportunities.css';

export const SendForSignature = lazy(() => import('../../core-masters/customer/CustomerEvidenceVaultModal').then(m => ({ default: m.ShipmentDocSendForSignature })));

type DocKind = 'trade_doc' | 'agreement';
type CaseSignature = {
  id: number;
  status: string;
  signed_url?: string | null;
  reminder_count?: number;
  signed?: number;
  signers?: number;
} | null;

type CaseAgreement = {
  id: number;
  code: string | null;
  title: string;
  party: string;
  needed?: boolean | null;
  generated_at?: string | null;
  signature_request: CaseSignature;
};

type CaseTradeDoc = {
  db_id: number | null;
  name: string;
  title: string;
  reference: string;
  needed?: boolean | null;
  for_buyer: boolean;
  for_consignee: boolean;
  status: 'Verified' | 'Pending';
  attachment_url: string | null;
  generated_at?: string | null;
  signature_request?: CaseSignature;
};

type CaseParty = { id: number; code: string | null; name: string } | null;

export type ApplicablePayload = {
  buyerEqualsConsignee: boolean;
  lead: { id: number; code: string | null; opportunity_date?: string | null; customer: CaseParty; consignee: CaseParty };
  pi: { id: number; code: string | null } | null;
  pi_document: { pi_id: number; pi_code: string; generated_at?: string | null; signature_request: CaseSignature } | null;
  segments: { id: number; agreements: CaseAgreement[]; trade_documents: CaseTradeDoc[] }[];
};

type CaseDocs = {
  buyer: VaultShipmentDoc[];
  consignee: VaultShipmentDoc[];
  all: VaultShipmentDoc[];
  codes: Map<string, string>;
  single: boolean;
};

const STATUS: Record<string, VaultShipmentDoc['status']> = {
  completed: 'Signed', inprogress: 'Pending', declined: 'Declined', rejected: 'Declined', recalled: 'Recalled', expired: 'Expired',
};

const partySides = (party?: string | null) => {
  const t = String(party ?? '').toLowerCase().split(',').map(x => x.trim());
  const buyer = t.includes('buyer');
  const consignee = t.includes('consignee');
  return buyer || consignee ? { buyer, consignee } : { buyer: true, consignee: true };
};

const rowOf = (kind: DocKind, id: number, name: string, needed: boolean | null | undefined, generated: string | null | undefined, sig: CaseSignature | undefined, uploaded?: string | null): VaultShipmentDoc => {
  const status = sig ? STATUS[sig.status] ?? 'Draft' : uploaded !== undefined ? 'Signed' : 'Draft';
  const live = status === 'Signed' || (status === 'Pending' && !!sig);
  return {
    sig_req_id: sig?.id ?? 0,
    signature_request_id: sig?.id ?? null,
    db_id: id,
    doc_type: kind,
    name,
    required: live || needed === true || (!!sig && needed !== false) ? 'REQ' : 'OPT',
    status,
    generated_at: generated ?? null,
    signed_url: sig?.signed_url ?? uploaded ?? null,
    reminder_count: sig?.reminder_count ?? 0,
  } as VaultShipmentDoc;
};

export const piDoc = (pi: NonNullable<ApplicablePayload['pi_document']>): VaultShipmentDoc => ({
  ...rowOf('trade_doc', 0, `Proforma Invoice (${pi.pi_code})`, true, pi.generated_at, pi.signature_request),
  db_id: null, pi_id: pi.pi_id, pi_code: pi.pi_code,
});

export const caseDocs = (p: ApplicablePayload | null | undefined, sameParty = !!p?.buyerEqualsConsignee): CaseDocs => {
  const out: CaseDocs = { buyer: [], consignee: [], all: [], codes: new Map(), single: sameParty };
  if (!p) return out;
  const seen = new Set<string>();
  const add = (doc: VaultShipmentDoc, code: string | null, side: { buyer: boolean; consignee: boolean }) => {
    const key = docKey(doc);
    if (seen.has(key)) return;
    seen.add(key);
    if (code) out.codes.set(key, code);
    out.all.push(doc);
    if (side.buyer || out.single) out.buyer.push(doc);
    if (side.consignee && !out.single) out.consignee.push(doc);
  };
  const pi = p.pi_document;
  if (pi) {
    add(piDoc(pi), pi.pi_code, { buyer: true, consignee: false });
  }
  const verified = new Map<number, string | null>();
  p.segments.forEach(s => s.trade_documents.forEach(t => { if (t.db_id && t.status === 'Verified') verified.set(t.db_id, t.attachment_url ?? null); }));
  p.segments.forEach(s => s.trade_documents.forEach(t => {
    if (!t.db_id || (out.single && !t.for_buyer)) return;
    add(rowOf('trade_doc', t.db_id, t.title || t.name, t.needed, t.generated_at, t.signature_request, verified.get(t.db_id)), t.reference, { buyer: t.for_buyer, consignee: t.for_consignee });
  }));
  p.segments.forEach(s => s.agreements.forEach(a => add(rowOf('agreement', a.id, a.title, a.needed, a.generated_at, a.signature_request), a.code, partySides(a.party))));
  return out;
};

const withNeed = (p: ApplicablePayload | null, kind: DocKind, id: number, needed: boolean | null): ApplicablePayload | null => p && {
  ...p,
  segments: p.segments.map(s => (kind === 'agreement'
    ? { ...s, agreements: s.agreements.map(a => (a.id === id ? { ...a, needed } : a)) }
    : { ...s, trade_documents: s.trade_documents.map(t => (t.db_id === id ? { ...t, needed } : t)) })),
};

type SigRow = Omit<SigReqRow, 'signers'> & { trade_doc_id?: number | null; reminder_count?: number; signers?: { action_status?: string; signed?: boolean; declined?: boolean }[] | null };

const withSignatures = (p: ApplicablePayload | null, rows: SigRow[]): ApplicablePayload | null => {
  if (!p) return p;
  const map = new Map<string, NonNullable<CaseSignature>>();
  rows.forEach(r => {
    const own = r.trade_doc_ids?.length ? r.trade_doc_ids : r.trade_doc_id ? [r.trade_doc_id] : [];
    const kinds = r.metadata?.doc_kind_ids ?? { [r.document_type || 'trade_doc']: own };
    const people = r.signers ?? [];
    let at = 0;
    ['trade_doc', 'agreement', 'proforma_invoice'].forEach(kind => ((kinds as Record<string, number[] | undefined>)[kind] ?? []).forEach(id => {
      const key = `${kind}:${id}`;
      const file = r.signed_document_paths?.[at++];
      if (map.has(key)) return;
      const url = file?.file_url || file?.url || r.signed_document_url;
      map.set(key, {
        id: r.id,
        status: r.status,
        signed_url: url ? resolveFileUrl(url) : null,
        reminder_count: r.reminder_count ?? 0,
        signed: people.filter(x => !x.declined && (x.signed || /^(signed|completed|approved)$/i.test(x.action_status ?? ''))).length,
        signers: people.length,
      });
    }));
  });
  if (!map.size) return p;
  const pick = <T extends { signature_request?: CaseSignature }>(x: T, key: string): T => {
    const sig = map.get(key);
    return sig ? { ...x, signature_request: { ...sig, signed_url: sig.signed_url ?? x.signature_request?.signed_url ?? null } } : x;
  };
  return {
    ...p,
    pi_document: p.pi_document && pick(p.pi_document, `proforma_invoice:${p.pi_document.pi_id}`),
    segments: p.segments.map(s => ({
      ...s,
      trade_documents: s.trade_documents.map(t => pick(t, `trade_doc:${t.db_id}`)),
      agreements: s.agreements.map(a => pick(a, `agreement:${a.id}`)),
    })),
  };
};

const LIST = (
  <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" />
    <line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
  </svg>
);

type SendState = { leadId: number; doc: VaultShipmentDoc; docs?: VaultShipmentDoc[]; party: ShipmentSendParty };

export default function LeadAgreementSendModal({ leadId, oppId, oppDate, data, sameParty, readOnly = false, onClose, onSent }: {
  leadId: number;
  oppId: string;
  oppDate?: string;
  data: ApplicablePayload | null;
  sameParty?: boolean;
  readOnly?: boolean;
  onClose: () => void;
  onSent?: () => void;
}) {
  const toast = useToast();
  const [payload, setPayload] = useState<ApplicablePayload | null>(data);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string[]>([]);
  const [selection, setSelection] = useState<VaultDealSelection | null>(null);
  const [send, setSend] = useState<{ target: SendState; docs: CaseDocs } | null>(null);

  const signatures = useCallback((sync: boolean) => api.get('/clm/signature-requests', { params: { lead_id: leadId, sync: sync ? 1 : 0 } })
    .then(r => { if (Array.isArray(r.data?.data)) setPayload(p => withSignatures(p, r.data.data as SigRow[])); }, () => undefined), [leadId]);

  const load = useCallback(() => {
    setFailed(false);
    return api.get(`/clm/leads/${leadId}/agreement-applicable`, { params: { light: 1 } })
      .then(r => setPayload((r.data?.data ?? null) as ApplicablePayload | null), () => setFailed(true))
      .then(() => signatures(false));
  }, [leadId, signatures]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void signatures(true), 15000);
    return () => window.clearInterval(t);
  }, [load, signatures]);

  const docs = useMemo(() => caseDocs(payload, sameParty), [payload, sameParty]);
  const required = docs.all.filter(d => !isOptional(d));
  const signed = required.filter(d => d.status === 'Signed').length;
  const people = useMemo(() => {
    const m = new Map<number, string>();
    const note = (s?: CaseSignature) => { if (s?.signed && s.signers && s.signers > 1) m.set(s.id, `${s.signed} of ${s.signers} Signed`); };
    note(payload?.pi_document?.signature_request);
    payload?.segments.forEach(s => { s.trade_documents.forEach(t => note(t.signature_request)); s.agreements.forEach(a => note(a.signature_request)); });
    return m;
  }, [payload]);

  const picked = (selection?.docs ?? []).map(docKey);
  const chosen = docs.all.filter(d => picked.includes(docKey(d)) && sendableDoc(d) && !isOptional(d));

  const setRequired = async (doc: VaultShipmentDoc, needed: boolean) => {
    if (!doc.db_id) return;
    const id = doc.db_id;
    const kind: DocKind = isAgreement(doc) ? 'agreement' : 'trade_doc';
    const key = docKey(doc);
    setBusy(b => [...b, key]);
    setPayload(p => withNeed(p, kind, id, needed));
    try {
      await api.post(`/clm/leads/${leadId}/doc-needs`, { items: [{ doc_kind: kind, doc_id: id, needed }] });
    } catch {
      setPayload(p => withNeed(p, kind, id, !needed));
      toast.error('Could not save', 'The required status was not saved. Please try again.');
    } finally {
      setBusy(b => b.filter(k => k !== key));
    }
  };

  const preview = async (doc: VaultShipmentDoc, party: ShipmentSendParty) => {
    const key = `draft:${docKey(doc)}`;
    const owner = party === 'consignee' ? payload?.lead.consignee : payload?.lead.customer;
    const win = window.open('', '_blank');
    setBusy(b => [...b, key]);
    try {
      if (doc.pi_id) { openPdf(await fetchSalesPdf('pi', doc.pi_id, false), win); return; }
      const r = isAgreement(doc)
        ? await api.post('/clm/signature-requests/agreement-preview', { agreement_id: doc.db_id, lead_id: leadId }, { responseType: 'blob' })
        : await api.post('/clm/signature-requests/preview', { party_id: owner?.id, model_name: party === 'consignee' ? 'Consignee' : 'Customer', lead_id: leadId, trade_doc_id: doc.db_id }, { responseType: 'blob' });
      openPdf(new Blob([r.data], { type: 'application/pdf' }), win);
    } catch {
      win?.close();
      toast.error('Could not open the draft', 'Please try again.');
    } finally {
      setBusy(b => b.filter(k => k !== key));
    }
  };

  const openSend = (doc: VaultShipmentDoc, party: ShipmentSendParty, list?: VaultShipmentDoc[]) => setSend({ target: { leadId, doc, docs: list, party }, docs });

  const customer = payload?.lead.customer;
  const consignee = payload?.lead.consignee;
  const refs = [
    { label: 'Opportunity ID', value: oppId, chip: oppDate || vaultDay(payload?.lead.opportunity_date) || undefined },
    ...(docs.single
      ? [{ label: 'Customer = Consignee', value: customer?.name ?? '', chip: [customer?.code, consignee?.code].filter(Boolean).join(' · ') || undefined }]
      : [{ label: 'Customer', value: customer?.name ?? '', chip: customer?.code ?? undefined }, { label: 'Consignee', value: consignee?.name ?? '', chip: consignee?.code ?? undefined }]),
    { label: 'Party Relation', relation: docs.single ? 'same' as const : 'diff' as const },
  ];

  return (
    <>
      <MasterPopup formHeader width={1500} className="so-casepop" icon={LIST} title={`Trade Documents & Agreements · ${oppId}`} onClose={onClose}
        sub={[docs.single ? 'Same Party' : 'Different Parties', payload?.pi?.code].filter(Boolean).join(' · ')}
        headerActions={payload && docRefs(refs)}
        footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>
          {chosen.length ? <><b>{chosen.length}</b> document{chosen.length === 1 ? '' : 's'} selected</> : <>Documents of <MkCode code={oppId} /></>}
        </MasterPopupNote>}
        footer={<>
          <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
          <MasterPopupButton primary disabled={!chosen.length} title={readOnly ? VIEW_ONLY : undefined} onClick={() => openSend(chosen[0], selection?.party ?? 'buyer', chosen)}>{VAULT_ICON.send}Send for Signature</MasterPopupButton>
        </>}>
        <MasterPopupCard icon={MasterIcon.file(14, 2.2)} title="Trade Documents & Agreements" count={payload ? docs.all.length : undefined} sub={payload ? `Opportunity ${oppId} · ${signed} of ${required.length} signed` : `Opportunity ${oppId}`}>
          {payload ? (
            <VaultDealDocs
              buyer={docs.buyer}
              consignee={docs.consignee}
              buyerIsConsignee={docs.single}
              context={oppId}
              pageSize={5}
              selection={selection}
              onSelection={readOnly ? undefined : setSelection}
              onSend={(d, party) => openSend(d, party)}
              onSigSettled={() => void signatures(false)}
              dealCase={{
                readOnly: readOnly ? VIEW_ONLY : undefined,
                codes: docs.codes,
                busy,
                lockNote: d => (readOnly ? VIEW_ONLY : d.pi_id ? 'The Proforma Invoice is always necessary' : d.status === 'Signed' ? 'Locked after signing' : d.status === 'Pending' && d.sig_req_id > 0 ? 'Locked while the document is out for signature' : undefined),
                statusText: d => (d.status === 'Draft' ? 'Pending' : d.status === 'Pending' ? people.get(d.sig_req_id) ?? 'Sent' : d.status),
                onRequired: (d, needed) => void setRequired(d, needed),
                onPreview: (d, party) => void preview(d, party),
              }}
            />
          ) : failed ? (
            <MasterPopupEmpty className="so-blank" icon={MasterIcon.warning(20)} title="Could not load the documents">
              <MasterPopupAction onClick={() => void load()}>{MasterIcon.revert(13, 2.2)}Try Again</MasterPopupAction>
            </MasterPopupEmpty>
          ) : (
            <VaultDealDocs buyer={[]} consignee={[]} selection={selection} onSelection={setSelection} onSend={() => undefined} skeleton={cols => <LeadTableSkeleton columns={cols} rows={5} />} />
          )}
        </MasterPopupCard>
      </MasterPopup>
      {send && (
        <Suspense fallback={null}>
          <SendForSignature
            vault="Customer"
            pickContact
            target={send.target}
            deal={{
              opportunity: oppId,
              opportunityDate: oppDate,
              buyer: send.docs.buyer.filter(d => !isOptional(d)),
              consignee: send.docs.consignee.filter(d => !isOptional(d)),
              single: send.docs.single,
            }}
            onClose={() => setSend(null)}
            onSent={() => { setSend(null); setSelection(null); void load(); onSent?.(); }}
          />
        </Suspense>
      )}
    </>
  );
}
