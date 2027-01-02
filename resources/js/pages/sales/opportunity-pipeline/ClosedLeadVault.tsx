import { useEffect, useState } from 'react';
import api from '../../../api';
import { useAuth } from '../../../contexts/AuthContext';
import { MasterChoice, MasterChoices, MasterIcon, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote } from '../../../components/master-kit';
import { sv, P } from '../core-masters/PartyListKit';
import CustomerConsigneesModal from '../core-masters/customer/CustomerConsigneesModal';
import LeadEvidenceVaultModal, { docRefs, type LeadVaultTarget } from './LeadEvidenceVaultModal';
import LeadAgreementSendModal, { caseDocs, type ApplicablePayload } from './matrix/LeadAgreementSendModal';
import type { ClosedLead } from './SalesClosedLeads';

type View = 'category' | 'party' | 'customer' | 'consignees' | 'case';

const VAULT = <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="12" cy="12" r="3" /><path d="M12 9V7" /><path d="M12 17v-2" /><path d="M9 12H7" /><path d="M17 12h-2" /></>;
const LIST = <><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></>;
const USER = <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>;
const TRUCK = <><rect x="1" y="3" width="15" height="13" rx="1" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>;
const DOC_OK = <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M9 15l2 2 4-4" /></>;
const BACK = <polyline points="15 18 9 12 15 6" />;

export default function ClosedLeadVault({ lead, onClose }: { lead: ClosedLead; onClose: () => void }) {
  const [view, setView] = useState<View>('category');
  const [caseData, setCaseData] = useState<ApplicablePayload | null>(null);
  const [picked, setPicked] = useState<LeadVaultTarget | null>(null);
  const [ownLead, setOwnLead] = useState(false);
  const [ids, setIds] = useState<{ customer: number | null; consignee: number | null }>({ customer: null, consignee: null });
  const [mapped, setMapped] = useState<number | null>(null);
  const { customer, consignee, leadId } = lead;
  const { user } = useAuth();
  const canEdit = user?.user_type === 'super_admin' || !!user?.permissions?.['sales.workplace']?.can_edit;

  useEffect(() => {
    if (!leadId) return;
    let live = true;
    api.get<{ data?: ApplicablePayload | null }>(`/clm/leads/${leadId}/agreement-applicable`, { params: { light: 1 } })
      .then(({ data }) => { if (live) setCaseData(data.data ?? null); })
      .catch(() => {});
    api.get<{ data?: { read_only?: boolean; customer_id?: number | null; consignee_id?: number | null } }>(`/sales/leads/${leadId}`)
      .then(({ data }) => {
        if (!live || !data.data) return;
        setOwnLead(!data.data.read_only);
        setIds({ customer: data.data.customer_id ?? null, consignee: data.data.consignee_id ?? null });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [leadId]);

  const countFor = view === 'party' ? ids.customer : null;
  useEffect(() => {
    if (!countFor) return;
    let live = true;
    api.get<{ data?: unknown[] }>('/consignees', { params: { customer_id: countFor } })
      .then(({ data }) => { if (live) setMapped(data.data?.length ?? 0); })
      .catch(() => {});
    return () => { live = false; };
  }, [countFor]);

  if (view === 'case' && lead.leadId) {
    return <LeadAgreementSendModal leadId={lead.leadId} oppId={lead.oppId} oppDate={lead.oppDate} data={caseData} sameParty={lead.sameParty} readOnly={!canEdit || !ownLead} onClose={onClose} />;
  }

  const refs = [
    { label: 'Opportunity ID', value: lead.oppId, chip: lead.oppDate || undefined },
    { label: 'Customer', value: customer.name, chip: customer.code || undefined },
  ];
  const target = view === 'customer' && ids.customer ? { ownerType: 'customer' as const, id: customer.code, db_id: ids.customer, company: customer.name } : picked;
  if (target) {
    return (
      <LeadEvidenceVaultModal key={`${target.ownerType}:${target.db_id}`} readOnly={!canEdit || !ownLead} oppId={lead.oppId} scopeCustomerId={ids.customer} target={target}
        refs={picked ? [...refs, { label: 'Consignee', value: picked.company, chip: picked.id }] : refs}
        onBack={picked ? () => setPicked(null) : undefined} onClose={onClose} />
    );
  }
  if (view === 'consignees' && ids.customer) {
    return (
      <CustomerConsigneesModal open emptyClassName="so-blank" title={`Consignee Standard Documents · ${lead.oppId}`}
        customer={{ id: customer.code, db_id: ids.customer, company: customer.name }} onClose={onClose}
        docs={{
          headerActions: docRefs(refs),
          mappedId: ids.consignee,
          mappedTag: `In PI · ${lead.piNo}`,
          onOpen: c => setPicked({ ownerType: 'consignee', ...c }),
        }} />
    );
  }

  const isParty = view === 'party';
  const standard = ['Company due diligence', 'Owner KYC details', 'Trade licenses'];
  const docs = caseDocs(caseData, lead.sameParty).all;
  const signed = docs.filter(d => d.status === 'Signed').length;
  const cards = isParty ? [
    {
      to: 'customer' as const, icon: USER, count: customer.code ? 1 : 0, unit: 'customer', title: 'Customer Documents', none: !ids.customer, points: standard,
      desc: customer.code ? `${customer.code} · ${customer.name} — documents managed in the Customer Master.` : 'No customer on this lead.',
    },
    {
      to: 'consignees' as const, icon: TRUCK, count: customer.code ? mapped ?? undefined : 0, unit: 'mapped', title: 'Consignee Documents', none: !ids.customer,
      desc: consignee.code ? `${consignee.code} · ${consignee.name} and the other consignees mapped to ${customer.code}.` : `Consignees mapped to ${customer.code || 'this customer'}.`,
      points: ['Mapped consignees list', 'Open documents per consignee', consignee.code ? `In PI · ${consignee.code}` : 'No consignee in the PI'],
    },
  ] : [
    { to: 'party' as const, icon: P.shieldChk, count: 2, unit: 'parties', title: 'Standard Documents', desc: 'One time — KYC, due diligence and trade licences of the customer and consignee.', none: false, points: standard },
    {
      to: 'case' as const, icon: DOC_OK, count: caseData ? signed : undefined, unit: 'signed', title: 'Case to Case Documents & Agreements', desc: `Per deal — trade documents and agreements of ${lead.piNo}.`, none: false,
      points: ['Proforma invoice & trade documents', 'Sales & non-disclosure agreements', !docs.length ? 'Signed documents' : signed === docs.length ? 'All documents signed' : `${signed} of ${docs.length} documents signed`],
    },
  ];

  return (
    <MasterPopup formHeader width={940} className="mk-mt-pop mk-stm mk-tight so-clv" icon={sv(VAULT, 22)} title={`Lead Evidence Vault · ${lead.oppId}`}
      sub={isParty ? `Standard Documents · choose the party for ${lead.oppId}` : `${customer.name} · ${lead.shipment} · choose the documents you want to view`} onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.about()}>{isParty ? 'Pick the party to view its standard documents' : 'Pick the document category to view'}</MasterPopupNote>}
      footer={<>
        {isParty && <MasterPopupButton onClick={() => setView('category')}>{sv(BACK, 14, 2.6)}Back</MasterPopupButton>}
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={sv(isParty ? USER : LIST, 14)} title={isParty ? 'Choose the Party' : 'Choose Document Category'}
        sub={isParty ? `Standard documents are kept per party · ${lead.sameParty ? 'Customer = Consignee' : 'Customer ≠ Consignee'} · pick one to continue` : `Evidence vault of ${lead.oppId} · ${lead.piNo} · pick one to continue`}>
        <MasterChoices>
          {cards.map(c => (
            <MasterChoice key={c.to} icon={sv(c.icon, 22, 2)} tag={c.count == null ? undefined : <><b>{c.count}</b>{c.unit}</>} title={c.title} desc={c.desc} points={c.points}
              disabled={c.none} selected={false} onSelect={() => setView(c.to)} />
          ))}
        </MasterChoices>
      </MasterPopupCard>
    </MasterPopup>
  );
}
