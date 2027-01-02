import { Suspense, useCallback, useEffect, useState, useMemo, useRef, type ReactNode } from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../../../contexts/AuthContext';
import api from '../../../../api';
import { decodeOppId, decodeStage, encodeOppId, encodeStage } from '../../../../utils/oppCrypto';
import { useToast } from '../../../../contexts/ToastContext';
import EntityPickerModal, { type CustomerRow, type PickerOption } from '../EntityPickerModal';
import AddCustomerModal, { type EditCustomer } from '../../core-masters/customer/AddCustomerModal';
import CustomerConsigneesModal, { type CustomerLite } from '../../core-masters/customer/CustomerConsigneesModal';
import LeadEvidenceVaultModal, { docRefs, type LeadVaultTarget } from '../LeadEvidenceVaultModal';
import AddProductModal from '../../../p2p/p2p-master-management/product-management/AddProductModal';
import ProductDirectoryModal from './ProductDirectoryModal';
import RemarksModal from './RemarksModal';
import Stage1InquiryReceived     from './stages/Stage1InquiryReceived';
import Stage2LeadAcknowledgement from './stages/Stage2LeadAcknowledgement';
import Stage3ProductSourcing     from './stages/Stage3ProductSourcing';
import Stage4PriceShared         from './stages/Stage4PriceShared';
import Stage5QuotationVsPI       from './stages/Stage5QuotationVsPI';
import Stage6VictoryStage        from './stages/Stage6VictoryStage';
import type { CurrencyStore } from './stages/stageTypes';
import WhatsAppStatusModal from './WhatsAppStatusModal';
import RemindersListModal from './RemindersListModal';
import { toIsoDate } from './reminderModel';
import MeetingsListModal from './MeetingsListModal';
import CtcFormHeader, { CtcPanel, CtcPanelRail, type CtcFormStep } from '../../../clm/operations/CtcFormHeader';
import CtcFormFooter from '../../../clm/operations/CtcFormFooter';
import { MasterFieldSkeleton, MasterHeaderButton, MasterIcon, MasterPopup, MasterPopupButton, MasterPopupNote, MkPill } from '../../../../components/master-kit';
import Tooltip from '../../../../components/ui/Tooltip';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { lazyPage } from '../../../../utils/lazyPage';
import AssignLeadsModal from '../AssignLeadsModal';
import type { Lead, Salesperson, ServerLead } from '../SalesLeadWorksheet';
import type { LeadPerson } from '../LeadActivityModal';
import { countryIso, countryName, toLead, whatsAppIcon, isSameParty } from '../leadMeta';
import LeadAgreementSendModal, { caseDocs, type ApplicablePayload as AgreementApplicablePayload } from './LeadAgreementSendModal';
import { isAgreement, isOptional } from '../../../../components/evidence-vault/VaultDealDocs';
import '../salesOpportunities.css';


const LeadDetailsModal = lazyPage(() => import('../LeadDetailsModal'));
const LeadActivityModal = lazyPage(() => import('../LeadActivityModal'));

type StageNum = 1 | 2 | 3 | 4 | 5 | 6;

const STAGES: CtcFormStep[] = [
  { n: 1, label: 'Inquiry Received', sub: 'Capture & log the incoming buyer inquiry' },
  { n: 2, label: 'Lead Acknowledgement', sub: 'Acknowledge lead & confirm requirement' },
  { n: 3, label: 'Product Sourcing', sub: 'Source products & check availability' },
  { n: 4, label: 'Price Shared', sub: 'Share pricing & commercial terms' },
  { n: 5, label: 'Quotation to PI Conversion', sub: 'Convert quotation into proforma invoice' },
  { n: 6, label: 'Victory Stage', sub: 'Close the deal & hand over to order' },
];

export type StageTaskManager = {
  id?:                 number;
  order_value?:        string | number | null;
  order_value_currency?: string | null;
  buying_plan?:        string | null;
  buying_plan_option?: string | null;
  attachment_size?:    number | null;
  name?:               string | null;
  mobile_no?:          string | null;
  email?:              string | null;
  attachment?:         string | null;
  attachment_url?:     string | null;
  attachment_original?: string | null;
};

export type StageAcknowledgement = {
  id:                 number;
  lead_ack_reason_id: number;
  opportunity_type:   'qualified' | 'disqualified' | 'clarity_pending';
  dq_status:          'positive' | 'negative' | null;
  reason_snapshot:    string;
  created_at:         string;
};

const sameTask = (a?: StageTaskManager | null, b?: StageTaskManager | null) => JSON.stringify({ ...a, attachment_url: '' }) === JSON.stringify({ ...b, attachment_url: '' });

type Badges = { remarks: number };

export type OppHeaderData = {
  leadId?: number;
  oppId: string;
  customer: string;
  customerCode: string;
  oppDate: string;
  country: string;
  qualified?:    boolean;
  disqualified?: boolean;
  downstreamWork?: string[];
  taskManager?: StageTaskManager | null;
  inquiry?: { name: string | null; email: string | null; phone: string | null };
  acknowledgements?: StageAcknowledgement[];
  customerId?:        number | null;
  customerRow?:       Record<string, unknown> | null;
  lockedCurrency?:    string | null;
  consigneeId?:       number | null;
  consigneeRow?:      Record<string, unknown> | null;
  leadStageId?:       number;
  salespersonId?:     number | null;
  salespersonName?:   string;
  whatsappStatus?:     'connected' | 'pending' | 'not_connected' | 'opted_out' | null;
  whatsappReason?:     string | null;
  whatsappScreenshot?: string | null;
};

const SEARCH_ICON = (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
);

const DEFAULT_HEADER: OppHeaderData = {
  oppId:        'OPP-001',
  customer:     '—',
  customerCode: '',
  oppDate:      '—',
  country:      '—',
};

const DMY_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const isIndiaCountry = (c?: string | null): boolean => {
  const v = (c ?? '').trim().toLowerCase();
  return v === 'india' || v === 'in' || v === 'ind';
};
const fmtDmy = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : `${String(d.getDate()).padStart(2, '0')}-${DMY_MONTHS[d.getMonth()]}-${d.getFullYear()}`;
};

const shimCard = (fields: number) => (
  <div className="cfm-card smd-card">
    <div className="so-sk-row so-sk-head"><Shimmer width={30} height={30} radius={9} className="so-noshrink" /><Shimmer height={12} width={210} radius={5} /></div>
    <div className="mk-grid-3">{Array.from({ length: fields }, (_, i) => <MasterFieldSkeleton key={i} height={42} />)}</div>
  </div>
);

function BodyShimmer({ stage }: { stage: number }) {
  const docs = (n: number) => Array.from({ length: n }, (_, i) => <Shimmer key={i} height={92} radius={14} />);
  return (
    <div className="ctc-workspace" aria-busy="true" aria-label="Loading">
      <div className="ctf-col is-side is-l">
        <CtcPanel title="CLM Details" sub="Customer KYC, trade docs & agreements">
          <div className="ctc-mid-scroll ctc-noshrink ctf-scroll is-still">
            <DocBox icon={IconDoc} title="Standard Documents" sub="KYC, Due Diligence & Trade Licenses">{docs(2)}</DocBox>
            <DocBox icon={IconPen} title="Case to Case Documents & Agreements" sub="Deal-specific Trade Documents & Agreements">{docs(1)}</DocBox>
          </div>
        </CtcPanel>
      </div>
      <div className="ctf-col is-mid">
        <CtcPanel title={`Stage ${stage}: ${STAGES[stage - 1].label}`} sub={STAGES[stage - 1].sub} icon={IconLayout}>
          <div className="so-stage-scroll so-sk-body">
            {stage === 1 ? <>{shimCard(6)}{shimCard(3)}</> : <>
              <Shimmer height={48} radius={14} />
              <Shimmer height={54} radius={16} />
              {[0, 1, 2].map(i => <Shimmer key={i} height={70} radius={12} />)}
            </>}
          </div>
        </CtcPanel>
      </div>
      <div className="ctf-col is-side is-r">
        <CtcPanel title="Deal Execution & Decision Engine" sub="AI guidance, approvals & deal decisions" icon={IconPulse}>
          <div className="so-stage-scroll so-sk-body"><Shimmer height={46} radius={12} /><Shimmer height={260} radius={14} /></div>
        </CtcPanel>
      </div>
    </div>
  );
}

export default function SalesMatrixDetail() {
  const params   = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [customerRows, setCustomerRows] = useState<Record<string, EditCustomer>>({});
  const [customerAddOpen, setCustomerAddOpen] = useState(false);

  const [manageConsigneesTarget, setManageConsigneesTarget] = useState<CustomerLite | null>(null);

  const [leadVaultTarget, setLeadVaultTarget] = useState<LeadVaultTarget | null>(null);
  const [consigneeDocs, setConsigneeDocs] = useState<CustomerLite | null>(null);

  const [productAddOpen, setProductAddOpen] = useState(false);
  const [productDirectoryOpen, setProductDirectoryOpen] = useState(false);
  const [productsTick, setProductsTick]                 = useState(0);
  const [priceTick, setPriceTick]                       = useState(0);
  const [productSourcingOpen, setProductSourcingOpen]   = useState(false);
  const [priceSharedOpen, setPriceSharedOpen]           = useState(false);
  const [changeOwnerOpen, setChangeOwnerOpen] = useState(false);
  const [remarksOpen, setRemarksOpen] = useState(false);
  const [keySaving, setKeySaving] = useState(false);
  const currencyStore: CurrencyStore = useRef(null);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [meetingsOpen, setMeetingsOpen] = useState(false);
  const [salespeople, setSalespeople] = useState<Salesperson[] | null>(null);

  const [agreementApplicable, setAgreementApplicable] = useState<AgreementApplicablePayload | null>(null);
  const [agreementModalOpen, setAgreementModalOpen] = useState(false);

  const [leadRow, setLeadRow] = useState<Lead | null>(null);
  const [leadPopup, setLeadPopup] = useState<'activity' | 'details' | null>(null);
  const [staff, setStaff] = useState<Map<number, LeadPerson>>(() => new Map());
  const [footAction, setFootAction] = useState<HTMLElement | null>(null);
  const [clmCollapsed, setClmCollapsed] = useState(false);
  const [dealCollapsed, setDealCollapsed] = useState(false);

  type ClmTally = { total: number; verified: number; mapped?: number; catalog?: number; catalogVerified?: number; error?: boolean; loading?: boolean } | null;
  const [custTally, setCustTally] = useState<ClmTally>(null);
  const [consTally, setConsTally] = useState<ClmTally>(null);
  const [custRefreshTick, setCustRefreshTick] = useState(0);
  const [consRefreshTick, setConsRefreshTick] = useState(0);
  const [agreementRefreshTick, setAgreementRefreshTick] = useState(0);
  const [clmInitialStage, setClmInitialStage] = useState<1 | 2 | undefined>(undefined);

  const fetchCustomers = async () => {
    setCustomerLoading(true);
    try {
      type Row = EditCustomer & { db_id?: number };
      const res = await api.get<{ data?: Row[] } | Row[]>('/customers', { params: { tab: 'all' } });
      const rows = Array.isArray(res.data) ? res.data : ((res.data as { data?: Row[] })?.data ?? []);
      const cache: Record<string, EditCustomer> = {};
      rows.forEach(r => { if (r.id) cache[r.id] = r; });
      setCustomerRows(cache);
    } catch {
      toast.error('Failed to load customers', 'Could not reach the Customer API');
    } finally {
      setCustomerLoading(false);
    }
  };

  const oppId = params.oppId ? decodeOppId(params.oppId) : DEFAULT_HEADER.oppId;
  const stage = Math.min(6, Math.max(1, decodeStage(params.stage || '1'))) as StageNum;

  const seedHeader: OppHeaderData = useMemo(() => {
    const fromState = (location.state as any)?.row;
    if (fromState && fromState.oppId === oppId) {
      return {
        leadId:       typeof fromState.id === 'number' ? fromState.id : undefined,
        oppId:        fromState.oppId        || oppId,
        customer:     fromState.customer     || DEFAULT_HEADER.customer,
        customerCode: fromState.customerCode || `C-${oppId.replace(/^OPP-/, '')}`,
        oppDate:      fromState.date         || DEFAULT_HEADER.oppDate,
        country:      fromState.country      || DEFAULT_HEADER.country,
      };
    }
    return { ...DEFAULT_HEADER, oppId };
  }, [location.state, oppId]);

  const [serverHeader, setServerHeader] = useState<{
    qualified?:           boolean;
    disqualified?:        boolean;
    downstreamWork?:      string[];
    readOnly?:            boolean;
    keyOpportunity?:      boolean;
    taskManager?:         StageTaskManager | null;
    inquiry?:             OppHeaderData['inquiry'];
    acknowledgements?:    StageAcknowledgement[];
    salespersonId?:       number | null;
    salespersonName?:     string;
    leadStageId?:         number;
    customerId?:          number | null;
    customerRow?:         Record<string, unknown> | null;
    consigneeId?:         number | null;
    consigneeRow?:        Record<string, unknown> | null;
    badges?:              Badges;
    whatsappStatus?:      'connected' | 'pending' | 'not_connected' | 'opted_out' | null;
    whatsappReason?:      string | null;
    whatsappScreenshot?:  string | null;
    piSignedAt?:          string | null;
    piSentForSignatureAt?: string | null;
    oppDateIso?:          string | null;
    leadSenderName?:      string | null;
    customerRemoved?:     boolean;
    leadSenderCompany?:   string | null;
    leadCountry?:         string | null;
    lockedCurrency?:      string | null;
  }>({});

  const [resolvedLeadId, setResolvedLeadId] = useState<number | undefined>(seedHeader.leadId);

  useEffect(() => {
    if (seedHeader.leadId !== undefined) setResolvedLeadId(seedHeader.leadId);
  }, [seedHeader.leadId]);

  const [leadIdResolved, setLeadIdResolved] = useState<boolean>(!!seedHeader.leadId);

  useEffect(() => {
    if (resolvedLeadId || !oppId) { setLeadIdResolved(true); return; }
    let cancelled = false;
    api.get<{ data: Array<{ id: number; opp_code: string }> }>('/sales/leads', {
      params: { search: oppId, status: 'all', per_page: 5, page: 1, with_counts: 0 },
    })
      .then(({ data }) => {
        const exact = (data.data ?? []).find(r => r.opp_code === oppId);
        if (exact) setResolvedLeadId(exact.id);
      })
      .catch(() => {  })
      .finally(() => { if (!cancelled) setLeadIdResolved(true); });
    return () => { cancelled = true; };
  }, [resolvedLeadId, oppId]);

  const [headerLoaded, setHeaderLoaded] = useState(false);

  const reloadLead = useCallback(() => {
    if (!resolvedLeadId) return;
    return api.get<{ status: boolean; data: {
      qualified: boolean;
      disqualified: boolean;
      downstream_work?: string[];
      key_opportunity: boolean;
      lead_stage_id: number;
      salesperson_id: number | null;
      salesperson: { id: number; name: string } | null;
      customer_id: number | null;
      customer: Record<string, unknown> | null;
      consignee_id: number | null;
      consignee: Record<string, unknown> | null;
      badge_counts?: Badges;
      whatsapp_status: 'connected' | 'pending' | 'not_connected' | 'opted_out' | null;
      whatsapp_reason: string | null;
      whatsapp_screenshot: string | null;
      whatsapp_screenshot_url: string | null;
      task_manager: StageTaskManager | null;
      acknowledgements: StageAcknowledgement[];
      read_only: boolean;

      pi_signed_at: string | null;
      pi_sent_for_signature_at: string | null;
      opportunity_date_iso: string | null;
      locked_currency: string | null;
      sender_name: string | null;
      customer_removed?: boolean;
      sender_email: string | null;
      sender_mobile: string | null;
      sender_company: string | null;
      sender_country_iso: string | null;
      sender_country_name: string | null;
    }}>(`/sales/leads/${resolvedLeadId}`)
      .then(({ data }) => {
        const d = data.data;
        setLeadRow(toLead(d as unknown as ServerLead));
        setServerHeader(prev => ({
          qualified:           d.qualified,
          disqualified:        d.disqualified,
          downstreamWork:      d.downstream_work ?? [],
          keyOpportunity:      !!d.key_opportunity,
          taskManager:         prev.taskManager && sameTask(prev.taskManager, d.task_manager) ? prev.taskManager : d.task_manager,
          acknowledgements:    d.acknowledgements ?? [],
          salespersonId:       d.salesperson_id,
          salespersonName:     d.salesperson?.name ?? '',
          leadStageId:         d.lead_stage_id,
          customerId:          d.customer_id,
          customerRow:         d.customer,
          lockedCurrency:      d.locked_currency ?? null,
          consigneeId:         d.consignee_id,
          consigneeRow:        d.consignee,
          badges:              d.badge_counts,
          whatsappStatus:      d.whatsapp_status,
          whatsappReason:      d.whatsapp_reason,
          whatsappScreenshot:  d.whatsapp_screenshot_url ?? d.whatsapp_screenshot,
          readOnly:            !!d.read_only,

          piSignedAt:          d.pi_signed_at,
          piSentForSignatureAt: d.pi_sent_for_signature_at,
          oppDateIso:          d.opportunity_date_iso,
          leadSenderName:      d.customer_removed ? null : d.sender_name,
          customerRemoved:     !!d.customer_removed,
          inquiry:             { name: d.sender_name, email: d.sender_email, phone: d.sender_mobile },
          leadSenderCompany:   d.customer_removed ? null : d.sender_company,
          leadCountry:         d.sender_country_iso || d.sender_country_name,
        }));
      })
      .catch(() => toast.error('Load failed', 'Could not load this lead'))
      .finally(() => setHeaderLoaded(true));
  }, [resolvedLeadId, toast, productsTick]);

  useEffect(() => { reloadLead(); }, [reloadLead]);

  type VaultResponse = {
    data?: {
      total_documents?: number;
      verified_signed?: number;
      core_total_documents?: number;
      core_verified_signed?: number;
      core_catalog_documents?: number;
      core_catalog_verified?: number;
    };
  };

  useEffect(() => {
    const cid = serverHeader.customerId;
    if (!cid) { setCustTally(null); return; }
    setCustTally({ total: 0, verified: 0, loading: true });
    let cancelled = false;
    api.get<VaultResponse>(`/segment-uploads/customer/${cid}/vault`, { params: { tally: 1 } })
      .then(res => {
        if (cancelled) return;
        const d = res.data?.data;
        setCustTally({
          total:    Number(d?.core_total_documents ?? d?.total_documents ?? 0),
          verified: Number(d?.core_verified_signed ?? d?.verified_signed ?? 0),
          catalog:         Number(d?.core_catalog_documents ?? d?.total_documents ?? 0),
          catalogVerified: Number(d?.core_catalog_verified ?? d?.verified_signed ?? 0),
        });
      })
      .catch(() => { if (!cancelled) setCustTally({ total: 0, verified: 0, error: true }); });
    return () => { cancelled = true; };
  }, [serverHeader.customerId, custRefreshTick]);

  useEffect(() => {
    const directId = serverHeader.consigneeId;
    const custId   = serverHeader.customerId;
    if (!directId && !custId) { setConsTally(null); return; }
    let cancelled = false;
    setConsTally({ total: 0, verified: 0, loading: true });

    type VaultTally = {
      total: number; verified: number; catalog: number; catalogVerified: number;
    };
    const fetchVault = (consigneeDbId: number): Promise<VaultTally> =>
      api.get<VaultResponse>(`/segment-uploads/consignee/${consigneeDbId}/vault`,
        { params: { tally: 1, ...(custId ? { scope_customer_id: custId } : {}) } })
        .then(res => {
          const d = res.data?.data;
          return {
            total:    Number(d?.core_total_documents ?? d?.total_documents ?? 0),
            verified: Number(d?.core_verified_signed ?? d?.verified_signed ?? 0),
            catalog:         Number(d?.core_catalog_documents ?? d?.total_documents ?? 0),
            catalogVerified: Number(d?.core_catalog_verified ?? d?.verified_signed ?? 0),
          };
        });

    if (directId) {
      fetchVault(directId)
        .then(t => { if (!cancelled) setConsTally({ total: t.total, verified: t.verified, catalog: t.catalog, catalogVerified: t.catalogVerified }); })
        .catch(() => { if (!cancelled) setConsTally({ total: 0, verified: 0, error: true }); });
    } else {
      api.get('/consignees', { params: { customer_id: custId } })
        .then(async r => {
          if (cancelled) return;
          const rows: Array<{ db_id?: number }> = Array.isArray(r.data?.data) ? r.data.data : [];
          const ids = rows
            .map(x => x.db_id)
            .filter((x): x is number => typeof x === 'number');
          if (ids.length === 0) { setConsTally({ total: 0, verified: 0 }); return; }

          const settled = await Promise.all(ids.map(id => fetchVault(id).catch(() => null)));
          if (cancelled) return;
          const loaded = settled.filter((t): t is VaultTally => t !== null);
          if (loaded.length === 0) { setConsTally({ total: 0, verified: 0, error: true }); return; }

          setConsTally({
            mapped:          ids.length,
            total:           loaded.reduce((s, t) => s + t.total, 0),
            verified:        loaded.reduce((s, t) => s + t.verified, 0),
            catalog:         loaded.reduce((s, t) => s + t.catalog, 0),
            catalogVerified: loaded.reduce((s, t) => s + t.catalogVerified, 0),
          });
        })
        .catch(() => { if (!cancelled) setConsTally({ total: 0, verified: 0, error: true }); });
    }
    return () => { cancelled = true; };
  }, [serverHeader.consigneeId, serverHeader.customerId, consRefreshTick]);

  useEffect(() => {
    if (!resolvedLeadId) { setAgreementApplicable(null); return; }
    let cancelled = false;
    api.get(`/clm/leads/${resolvedLeadId}/agreement-applicable`, { params: { light: 1 } })
      .then(res => {
        if (cancelled) return;
        setAgreementApplicable((res.data?.data ?? null) as AgreementApplicablePayload | null);
      })
      .catch(() => { if (!cancelled) setAgreementApplicable(null); });
    return () => { cancelled = true; };
  }, [resolvedLeadId, custRefreshTick, consRefreshTick, agreementRefreshTick, stage]);

  const sameParty = serverHeader.consigneeRow ? isSameParty(serverHeader.consigneeRow, serverHeader.customerId) : undefined;
  const segDocTallies = useMemo(() => {
    const all = caseDocs(agreementApplicable, sameParty).all.filter(d => !isOptional(d));
    const agr = all.filter(isAgreement);
    const td = all.filter(d => !isAgreement(d));
    const done = (list: typeof all) => list.filter(d => d.status === 'Signed').length;
    return { agrTotal: agr.length, agrDone: done(agr), tdTotal: td.length, tdDone: done(td), declined: all.filter(d => d.status === 'Declined').length };
  }, [agreementApplicable, sameParty]);

  const isKeyOpportunity = !!serverHeader.keyOpportunity;
  const customerSegments = useMemo(() => {
    const raw = serverHeader.customerRow?.segment;
    return typeof raw === 'string'
      ? raw.split(',').map(s => s.trim()).filter(Boolean)
      : [];
  }, [serverHeader.customerRow]);
  const customerSegmentIds = useMemo<number[]>(() => {
    const ids = (serverHeader.customerRow as { segment_ids?: unknown } | null | undefined)?.segment_ids;
    return Array.isArray(ids) ? ids.map(Number).filter(Boolean) : [];
  }, [serverHeader.customerRow]);
  const customerOpts = useMemo<PickerOption[]>(() => {
    const lc = (serverHeader.lockedCurrency ?? '').trim().toUpperCase();
    const wantDomestic = lc === 'INR';
    const out: PickerOption[] = [];
    for (const r of Object.values(customerRows)) {
      if (!r.id) continue;
      const x = r as { country?: string | null; state?: string | null; type?: string | null; classification?: string | null; contact?: string | null };
      const domestic = isIndiaCountry(x.country);
      if (lc && wantDomestic !== domestic) continue;
      out.push({
        value: r.id,
        title: r.company,
        code: r.id,
        meta: [x.type || x.classification, [x.state, x.country].filter(Boolean).join(', '), x.contact].filter(Boolean).map(text => ({ text })),
        tag: { label: domestic ? 'Domestic' : 'International', className: domestic ? 'so-epk-type' : 'so-epk-type is-intl' },
      });
    }
    return out;
  }, [customerRows, serverHeader.lockedCurrency]);

  const customerCountry = useMemo<string | null>(() => {
    const pa = serverHeader.customerRow?.primary_address as Record<string, unknown> | null | undefined;
    const c = pa?.country;
    return typeof c === 'string' && c.trim() ? c.trim() : null;
  }, [serverHeader.customerRow]);
  const isSigned = !!serverHeader.piSignedAt;
  const onLockedClick = useCallback(() => {
    toast.warning('PI is signed', 'You cannot edit anything — this opportunity is read-only.');
  }, [toast]);

  const { user } = useAuth();
  const noEditRight = !!user && user.user_type !== 'super_admin' && !user.permissions?.['sales.workplace']?.can_edit;
  const closedLead = !!(location.state as { closedLead?: boolean } | null)?.closedLead;
  const isReadOnlyLead = !!serverHeader.readOnly || noEditRight || closedLead;
  const onReadOnlyClick = useCallback(() => {
    toast.warning(
      'View only',
      noEditRight
        ? 'You do not have permission to edit opportunities. Ask your admin for the edit right on this module.'
        : closedLead ? 'This lead is closed. You can view its journey, but not change it.'
        : 'This opportunity has been reassigned to another user. You can still follow its history and progress, but not change it.',
    );
  }, [toast, noEditRight, closedLead]);

  const writeLocked   = isSigned || isReadOnlyLead;
  const onWriteLocked = isReadOnlyLead ? onReadOnlyClick : onLockedClick;

  const isPiSent     = !!serverHeader.piSentForSignatureAt;
  const viewOnlyText = isReadOnlyLead
    ? (noEditRight ? 'You do not have permission to edit opportunities.' : closedLead ? 'This lead is closed.' : 'This opportunity is assigned to another user.')
    : isSigned ? 'The PI is signed.' : undefined;
  const ownerLockText = viewOnlyText ?? (isPiSent ? 'The PI has been sent for signature. Recall it first to change the owner.' : undefined);

  const header: OppHeaderData = {
    ...seedHeader,
    oppDate:            serverHeader.oppDateIso
                          ? (fmtDmy(serverHeader.oppDateIso) || seedHeader.oppDate)
                          : seedHeader.oppDate,
    customer:           (serverHeader.customerRow?.company_name as string | undefined)?.trim()
                          || serverHeader.leadSenderCompany?.trim()
                          || serverHeader.leadSenderName?.trim()
                          || (serverHeader.customerRemoved ? '—' : seedHeader.customer),
    country:            customerCountry || serverHeader.leadCountry?.trim() || seedHeader.country,
    leadId:             resolvedLeadId,
    leadStageId:        serverHeader.leadStageId,
    qualified:          serverHeader.qualified,
    disqualified:       serverHeader.disqualified,
    downstreamWork:     serverHeader.downstreamWork ?? [],
    lockedCurrency:     serverHeader.lockedCurrency,
    taskManager:        serverHeader.taskManager,
    inquiry:            serverHeader.inquiry,
    acknowledgements:   serverHeader.acknowledgements,
    customerId:         serverHeader.customerId,
    customerRow:        serverHeader.customerRow,
    consigneeId:        serverHeader.consigneeId,
    consigneeRow:       serverHeader.consigneeRow,
    salespersonId:      serverHeader.salespersonId,
    salespersonName:    serverHeader.salespersonName,
    whatsappStatus:     serverHeader.whatsappStatus,
    whatsappReason:     serverHeader.whatsappReason,
    whatsappScreenshot: serverHeader.whatsappScreenshot,
  };

  const furthestStage = Math.max(stage, serverHeader.leadStageId ?? 0);

  const veilWheelRef = useCallback((veil: HTMLDivElement | null) => {
    if (!veil) return;
    const onWheel = (e: WheelEvent) => {
      veil.style.pointerEvents = 'none';
      let el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      veil.style.pointerEvents = '';
      for (; el && el !== veil.parentElement; el = el.parentElement) {
        const s = getComputedStyle(el);
        const canY = /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight;
        const canX = /(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth;
        if ((canY && e.deltaY) || (canX && e.deltaX)) {
          e.preventDefault();
          el.scrollBy(e.deltaX, e.deltaY);
          return;
        }
      }
    };
    veil.addEventListener('wheel', onWheel, { passive: false });
  }, []);

  const navStage = (n: StageNum) => navigate(`/sales/matrix/${encodeOppId(oppId)}/stage/${encodeStage(n)}`, { state: { oppId, stage: n, ...(closedLead && { closedLead }) } });

  const requireSalespersonForSourcing = (): boolean => {
    if ((serverHeader.salespersonName ?? '').trim()) return true;
    toast.error('Sales Person Name required', 'Assign a salesperson (Change Owner) before moving to Product Sourcing.');
    return false;
  };

  const customerLite = (): CustomerLite => {
    const row = (serverHeader.customerRow ?? {}) as Record<string, unknown>;
    return {
      id:      (row.customer_code as string | undefined) || header.customerCode || `C-${String(serverHeader.customerId).padStart(3, '0')}`,
      db_id:   serverHeader.customerId ?? 0,
      company: (row.company_name as string | undefined) ?? header.customer ?? '',
      country: (row.country as string | undefined) ?? header.country ?? undefined,
    };
  };
  const openCustomerVault = () => {
    const { id, db_id, company } = customerLite();
    if (!db_id) return;
    setLeadVaultTarget({ ownerType: 'customer', id, db_id, company });
  };
  const closeVaults = () => {
    setCustRefreshTick(t => t + 1);
    setConsRefreshTick(t => t + 1);
    setLeadVaultTarget(null);
    setConsigneeDocs(null);
  };
  const vaultRefs = (consignee?: LeadVaultTarget | null) => {
    const c = customerLite();
    return [
      { label: 'Opportunity ID', value: header.oppId, chip: header.oppDate || undefined },
      { label: 'Customer', value: c.company, chip: c.id },
      ...(consignee ? [{ label: 'Consignee', value: consignee.company, chip: consignee.id }] : []),
    ];
  };

  const requireQualifiedForSourcing = (): boolean => {
    if (serverHeader.qualified && !serverHeader.disqualified) return true;
    toast.error(
      serverHeader.disqualified ? 'Lead is disqualified' : 'Lead is not qualified yet',
      'Mark the lead Qualified in Lead Acknowledgement before sourcing products.',
    );
    return false;
  };

  const goToStage = (n: StageNum) => {
    if (n > furthestStage) return;
    if (n >= 3 && !requireQualifiedForSourcing()) return;
    if (n === 3 && !requireSalespersonForSourcing()) return;
    navStage(n);
  };

  const goPrev = () => stage > 1 && navStage((stage - 1) as StageNum);
  const goNext = () => {
    if (stage >= 6) return;
    if (stage === 2 && !requireQualifiedForSourcing()) return;
    if (stage === 2 && !requireSalespersonForSourcing()) return;
    navStage((stage + 1) as StageNum);
  };

  const goBack = () => navigate(closedLead ? '/sales/closed-leads' : '/sales/lead-worksheet', { state: { back: true } });
  const onFooterStep = (n: number) => (n === stage - 1 ? goPrev() : goToStage(n as StageNum));

  const openLeadPopup = (kind: 'activity' | 'details') => {
    setLeadPopup(kind);
    if (staff.size) return;
    api.get<{ data?: { salesperson_id: number; salesperson_name: string; primary_role?: string | null; designation?: string | null }[] }>('/sales/leads/salesperson-summary')
      .then(({ data }) => setStaff(new Map((data.data ?? []).map(p => [p.salesperson_id, { name: p.salesperson_name, role: p.primary_role || p.designation || '' }]))))
      .catch(() => {});
  };

  const openChangeOwner = () => {
    setChangeOwnerOpen(true);
    if (salespeople) return;
    api.get<{ data?: Salesperson[] }>('/sales/leads/salespeople')
      .then(({ data }) => setSalespeople(data.data ?? []))
      .catch(() => { toast.error('Load failed', 'Could not load salespeople'); setChangeOwnerOpen(false); });
  };

  const toggleKey = async () => {
    if (keySaving) return;
    if (viewOnlyText) {
      toast.info(isKeyOpportunity ? 'This is a Key Opportunity' : 'Not a Key Opportunity', `${viewOnlyText} The key status cannot be changed.`);
      return;
    }
    if (!resolvedLeadId) {
      toast.warning('No lead in context', 'Open this opportunity from the Lead Worksheet to mark it');
      return;
    }
    const next = !isKeyOpportunity;
    setKeySaving(true);
    try {
      await api.put(`/sales/leads/${resolvedLeadId}`, { key_opportunity: next });
      await reloadLead();
      toast.success(next ? `${header.oppId} marked as Key Opportunity` : `${header.oppId} removed from Key Opportunities`);
    } catch {
      toast.error('Save failed', 'Could not update the key-opportunity flag');
    } finally {
      setKeySaving(false);
    }
  };

  const mapCustomer = async (id: number | null) => {
    if (!resolvedLeadId) {
      toast.warning('No lead in context', 'Open this opportunity from the Lead Worksheet to link a customer');
      return false;
    }
    try {
      await api.put(`/sales/leads/${resolvedLeadId}`, { customer_id: id });
      await reloadLead();
      toast.success(id ? 'Customer mapped' : 'Customer removed', id ? `Linked to ${header.oppId}` : `Removed from ${header.oppId}`);
      return true;
    } catch (e: any) {
      toast.error(id ? 'Mapping failed' : 'Remove failed', e?.response?.data?.message ?? 'Could not update the customer of this lead');
      return false;
    }
  };
  const onConsigneeClick = () => {
    if (!serverHeader.customerId) {
      toast.warning('Customer required first', 'Pick or add a customer before managing consignees');
      return;
    }
    setManageConsigneesTarget(customerLite());
  };

  const openConsigneeVault = () => {
    if (!customerAddOpen && !manageConsigneesTarget && serverHeader.customerId) setConsigneeDocs(customerLite());
  };

  const StageComponent = (
    stage === 1 ? Stage1InquiryReceived :
    stage === 2 ? Stage2LeadAcknowledgement :
    stage === 3 ? Stage3ProductSourcing :
    stage === 4 ? Stage4PriceShared :
    stage === 5 ? Stage5QuotationVsPI :
                  Stage6VictoryStage
  );

  const customerWork = (serverHeader.downstreamWork ?? []).filter(w => /quotation|proforma/i.test(w)).join(' and ');
  const waDone = serverHeader.whatsappStatus === 'connected';
  const waTip = isReadOnlyLead ? 'WhatsApp — view only' : waDone ? 'Communicated on WhatsApp — click to view' : 'Confirm WhatsApp communication';
  const loading = !leadIdResolved || (!!resolvedLeadId && !headerLoaded);
  const customerRow = serverHeader.customerRow;
  const consigneeRow = serverHeader.consigneeRow;
  const customerCode = (customerRow?.customer_code as string | undefined) ?? '';
  const customerName = (customerRow?.company_name as string | undefined)?.trim() || (serverHeader.customerId ? header.customer : '');
  const consigneeName = (consigneeRow?.company_name as string | undefined) ?? '';
  const country = customerCountry ? countryName(customerCountry) : leadRow?.country ?? '';
  const iso = leadRow?.iso && countryName(leadRow.iso).toLowerCase() === country.toLowerCase() ? leadRow.iso : countryIso(country);
  const ownerRole = staff.get(Number(serverHeader.salespersonId))?.role || (location.state as { row?: { ownerRole?: string } } | null)?.row?.ownerRole || '';
  const hasPi = !!agreementApplicable?.pi;
  const relation = hasPi && consigneeRow ? (sameParty ? 'Same Party' : 'Different Parties') : '';
  const leadKind = leadRow ? (leadRow.type === 'Manual' ? 'Manual Lead' : leadRow.type) : '';
  const stageInfo = STAGES[stage - 1];
  const customerContact = (customerRow?.primary_address ?? customerRow?.primaryAddress) as Record<string, string | null | undefined> | null | undefined;
  const meetingOpp = {
    id: header.oppId,
    date: toIsoDate(header.oppDate),
    customer: customerName || header.customer,
    person: customerContact?.cp_name || leadRow?.customer || '',
    email: (customerRow?.primary_email as string | undefined) || customerContact?.cp_email || leadRow?.email || '',
    phone: customerContact?.cp_contact || leadRow?.phone || '',
  };

  return (
    <div className="smd-root">
      <div className="ctc-shell">
        <CtcFormHeader
          icon={MasterIcon.target(null)}
          code={header.oppId}
          sub={loading ? <Shimmer width={130} height={9} radius={4} /> : [isKeyOpportunity && 'Key Opportunity', leadKind].filter(Boolean).join(' · ') || 'Sales Opportunity'}
          steps={STAGES} current={stage} furthest={furthestStage} onStep={n => goToStage(n as StageNum)}
          onClose={goBack} closeLabel={`Close — back to ${closedLead ? 'Closed Leads' : 'Sales Opportunities'}`}
          refs={loading
            ? ['Opportunity ID', 'Lead Type & Source', 'Assigned To', 'Customer', 'Consignee', 'Country', 'Party Relation'].map(label => ({ label, value: <Shimmer width={72} height={11} radius={4} /> }))
            : [
              { label: 'Opportunity ID', value: header.oppId, chip: header.oppDate },
              { label: 'Lead Type & Source', value: leadRow?.type, chip: leadRow?.source, title: leadRow?.type },
              { label: 'Assigned To', value: serverHeader.salespersonName, chip: ownerRole, title: [serverHeader.salespersonName, ownerRole].filter(Boolean).join(' · '), shrink: true },
              { label: 'Customer', value: customerName, chip: customerCode, title: customerName, shrink: true },
              { label: 'Consignee', value: consigneeName, chip: consigneeRow?.consignee_code as string | undefined, title: consigneeName, shrink: true },
              { label: 'Country', value: country, chip: iso, title: country },
              { label: 'Party Relation', value: !hasPi ? <i>Awaiting PI</i> : relation && <MkPill dot tone={sameParty ? 'green' : 'cyan'}>{relation}</MkPill>, title: relation ? (sameParty ? 'Customer = Consignee' : 'Customer ≠ Consignee') : undefined },
            ]}
          tools={<>
            <Tooltip label={waTip}><MasterHeaderButton icon className={waDone ? 'smd-wa is-done' : 'smd-wa'} aria-label="WhatsApp communication" disabled={loading || isReadOnlyLead} onClick={() => setWhatsappOpen(true)}>{whatsAppIcon(17)}</MasterHeaderButton></Tooltip>
            <Tooltip label="Lead Activity Logs"><MasterHeaderButton icon aria-label="Lead Activity Logs" disabled={!leadRow} onClick={() => openLeadPopup('activity')}>{IconHistory}</MasterHeaderButton></Tooltip>
            <Tooltip label="View Lead Details"><MasterHeaderButton icon aria-label="View Lead Details" disabled={!leadRow} onClick={() => openLeadPopup('details')}>{MasterIcon.eyeWide(15)}</MasterHeaderButton></Tooltip>
          </>}
          bar={loading ? BAR_SHIMMER : <>
            <ActionBtn icon={IconUser} label="Customer" onClick={() => setCustomerPickerOpen(true)} />
            <ActionBtn icon={IconHouse} label="Consignee" off={!serverHeader.customerId} offTitle="Map a customer first" onClick={onConsigneeClick} />
            <ActionBtn icon={IconPlus} label="Add New Product" off={writeLocked} onOff={onWriteLocked} onClick={() => setProductAddOpen(true)} />
            <ActionBtn icon={IconBox} label="Product Directory" onClick={() => setProductDirectoryOpen(true)} />
            <ActionBtn icon={IconSearch} label="Product Sourcing" onClick={() => setProductSourcingOpen(true)} />
            <ActionBtn icon={IconDollar} label="Price Shared" onClick={() => setPriceSharedOpen(true)} />
            <ActionBtn icon={IconOwner} label="Change Owner" onClick={openChangeOwner} />
            <ActionBtn icon={IconStar} label="Key Opportunity" on={isKeyOpportunity} onClick={() => void toggleKey()} />
            <ActionBtn icon={IconBell} label="Reminders" onClick={() => setRemindersOpen(true)} />
            <ActionBtn icon={IconCalendar} label="Meetings" onClick={() => setMeetingsOpen(true)} />
            <ActionBtn icon={IconMsg} label="Remark" count={serverHeader.badges?.remarks} onClick={() => setRemarksOpen(true)} />
          </>}
        />

        <div className="ctc-stagebody">
        {loading ? <BodyShimmer stage={stage} /> : (
        <div className="ctc-workspace">
          <div className={`ctf-col is-side is-l${clmCollapsed ? ' is-shut' : ''}`}>
            {clmCollapsed ? <CtcPanelRail title="CLM Details" dir="left" onExpand={() => setClmCollapsed(false)} /> : (
              <CtcPanel title="CLM Details" sub="Customer KYC, trade docs & agreements" onCollapse={() => setClmCollapsed(true)} collapseDir="left">
                <div className="ctc-mid-scroll ctc-noshrink ctf-scroll">
                  <DocBox icon={IconDoc} title="Standard Documents" sub="KYC, Due Diligence & Trade Licenses">
                    {serverHeader.customerId ? <>
                      <DocCard icon={IconUser} title="Customer Documents" sub={[customerCode, customerName].filter(Boolean).join(' · ')} tally={custTally}
                        onOpen={() => { if (!customerAddOpen && !manageConsigneesTarget) openCustomerVault(); }} onRetry={() => setCustRefreshTick(t => t + 1)} />
                      {consTally && !consTally.loading && !consTally.error && !serverHeader.consigneeId && !consTally.mapped
                        ? <DocNone icon={IconTruck} title="Consignee Documents" sub={`No consignee mapped to ${customerName || 'this customer'} yet`} />
                        : <DocCard green icon={IconTruck} title="Consignee Documents" tag={relation} tally={consTally}
                            sub={serverHeader.consigneeId ? [consigneeRow?.consignee_code as string | undefined, consigneeName].filter(Boolean).join(' · ') : consTally?.mapped ? `${consTally.mapped} mapped consignee${consTally.mapped === 1 ? '' : 's'}` : 'Mapped consignees'}
                            onOpen={openConsigneeVault} onRetry={() => setConsRefreshTick(t => t + 1)} />}
                    </> : <DocsEmpty icon={IconDoc} title="No standard documents yet" />}
                  </DocBox>
                  <DocBox icon={IconPen} title="Case to Case Documents & Agreements" sub="Deal-specific Trade Documents & Agreements">
                    {hasPi
                      ? <CaseCard sub={[header.oppId, agreementApplicable?.pi?.code].filter(Boolean).join(' · ')} tally={segDocTallies} onOpen={() => setAgreementModalOpen(true)} />
                      : <DocsEmpty icon={IconPen} title="No case documents yet" />}
                  </DocBox>
                </div>
              </CtcPanel>
            )}
          </div>

          <div className="ctf-col is-mid">
            <CtcPanel title={`Stage ${stage}: ${stageInfo.label}`} sub={stageInfo.sub} icon={IconLayout}>
              <div className="smd-stage-card">
          {isSigned && stage <= 2 && (
            <div
              className="smd-stage-veil"
              onClick={onLockedClick}
              ref={veilWheelRef}
              role="button"
              tabIndex={-1}
              aria-label="PI signed — read-only"
            >
              <span className="smd-stage-veil-badge">{MasterIcon.lock(13)}PI signed — read-only</span>
            </div>
          )}
          <div className="smd-stg-scroll">
          <StageComponent
            header={header}
            currencyStore={currencyStore}
            onNext={goNext}
            onStage={onFooterStep}
            canEnterNextStage={() => (stage === 2 ? requireSalespersonForSourcing() : true)}
            reloadLead={reloadLead}
            refreshTick={productsTick}
            onProductsChanged={() => setProductsTick(t => t + 1)}
            priceRefreshTick={priceTick}
            onPricesChanged={() => setPriceTick(t => t + 1)}
            locked={isSigned && stage <= 5}
            readOnly={isReadOnlyLead}
            footAction={closedLead ? null : footAction}
            piDocGate={
              !custTally          ? 'ok'
              : custTally.loading ? 'checking'
              : custTally.error   ? 'error'
              : custTally.total > 0 && custTally.verified < custTally.total
                                  ? 'incomplete'
              :                     'ok'
            }
            onPiChange={() => setAgreementRefreshTick(t => t + 1)}
          />
          </div>
              </div>
            </CtcPanel>
          </div>

          <div className={`ctf-col is-side is-r${dealCollapsed ? ' is-shut' : ''}`}>
            {dealCollapsed ? <CtcPanelRail title="Deal Execution & Decision Engine" dir="right" icon={IconPulse} onExpand={() => setDealCollapsed(false)} /> : (
              <CtcPanel title="Deal Execution & Decision Engine" sub="AI guidance, approvals & deal decisions" icon={IconPulse} onCollapse={() => setDealCollapsed(true)} collapseDir="right">
                <div className="ctc-mid-scroll ctc-noshrink ctf-scroll">
                  <div className="smd-soon-tabs">
                    {([['Chanakya', IconBulb], ['Sarthi', IconCompass], ['Chat View', IconMsg]] as [string, ReactNode][]).map(([name, icon]) => (
                      <span key={name} title={`${name} — coming soon`}><i>{icon}</i>{name}<em>{IconLock}</em></span>
                    ))}
                  </div>
                  <div className="cfl-empty">
                    <div className="cfl-orb"><span className="cfl-orb__r" /><span className="cfl-orb__r is-2" /><span className="cfl-orb__c">{IconSpark}</span></div>
                    <span className="cfl-pill"><i />Coming Soon</span>
                    <h4>Deal Execution &amp; Decision Engine</h4>
                    <p>AI-assisted guidance to move every opportunity from inquiry to victory — with Chanakya insights, Sarthi guidance and a unified chat view.</p>
                    <div className="cfl-feats">
                      <div className="cfl-feat"><span>{IconBolt}</span>Smart deal recommendations</div>
                      <div className="cfl-feat"><span>{IconCheck}</span>Approval &amp; decision workflow</div>
                      <div className="cfl-feat"><span>{IconPulse}</span>Guided next-best actions</div>
                    </div>
                  </div>
                </div>
              </CtcPanel>
            )}
          </div>
        </div>
        )}
        </div>
        <CtcFormFooter steps={STAGES} current={stage} furthest={furthestStage} onStep={onFooterStep} actionRef={setFootAction}
          {...(closedLead && {
            note: <MkPill tone="grey" icon={MasterIcon.lock(11)}>View only</MkPill>,
            onAction: () => (stage < 6 ? navStage((stage + 1) as StageNum) : goBack()),
            actionLabel: stage < 6 ? <>Next{MasterIcon.chevronRight(13, 2.6)}</> : <>{MasterIcon.x(13, 2.4)}Close</>,
          })} />
      </div>

      {leadPopup && leadRow && (
        <Suspense fallback={null}>
          {leadPopup === 'activity'
            ? <LeadActivityModal lead={leadRow} people={staff} onClose={() => setLeadPopup(null)} />
            : <LeadDetailsModal lead={leadRow} ownerRole={ownerRole} onClose={() => setLeadPopup(null)} />}
        </Suspense>
      )}

      {customerPickerOpen && (
        <EntityPickerModal
          oppId={header.oppId}
          note={!serverHeader.lockedCurrency ? undefined
            : serverHeader.lockedCurrency.toUpperCase() === 'INR'
              ? 'This opportunity is in INR — Indian customers only'
              : `This opportunity is in ${serverHeader.lockedCurrency} — customers outside India only`}
          leadType={leadKind}
          linkedId={serverHeader.customerId ?? null}
          lock={isReadOnlyLead ? (noEditRight ? 'View only — you do not have permission to edit opportunities.' : closedLead ? 'View only — this lead is closed.' : 'View only — this opportunity is assigned to another user.') : isSigned ? 'The PI is signed — the customer can no longer be changed.' : undefined}
          keepReason={customerWork ? `This opportunity already carries ${customerWork} for this customer.` : undefined}
          options={customerOpts}
          rowOf={value => customerRows[value] as CustomerRow | undefined}
          loading={customerLoading}
          onNeedOptions={() => { if (!Object.keys(customerRows).length) void fetchCustomers(); }}
          onClose={() => setCustomerPickerOpen(false)}
          onAdd={() => {
            setCustomerPickerOpen(false);
            setCustomerAddOpen(true);
          }}
          onSave={async id => { if (await mapCustomer(id)) setCustomerPickerOpen(false); }}
        />
      )}
      <AddCustomerModal
        open={customerAddOpen}
        customer={null}
        initialStage={clmInitialStage}
        leadCurrency={serverHeader.lockedCurrency}
        onClose={() => { setCustomerAddOpen(false); setClmInitialStage(undefined); }}
        onSaved={(savedId) => {
          setCustomerRows({});
          setCustomerAddOpen(false); setClmInitialStage(undefined);
          setCustRefreshTick(t => t + 1);
          setConsRefreshTick(t => t + 1);
          void (async () => {
            if (savedId && resolvedLeadId && savedId !== serverHeader.customerId) {
              await mapCustomer(savedId);
              return;
            }
            await reloadLead();
          })();
        }}
      />

      <CustomerConsigneesModal
        emptyClassName="so-blank"
        open={!!manageConsigneesTarget}
        customer={manageConsigneesTarget}
        onClose={() => {
          setManageConsigneesTarget(null);
          setConsRefreshTick(t => t + 1);
          void reloadLead();
        }}
      />

      {productAddOpen && (
        <AddProductModal
          productId={null}
          onClose={() => setProductAddOpen(false)}
          onSaved={(_pid, finalised) => {
            if (!finalised) return;
            setProductAddOpen(false);
            toast.success('Product created', 'Map it from the Product Directory to attach it to this opportunity');
          }}
        />
      )}

      <ProductDirectoryModal
        open={productDirectoryOpen}
        oppId={header.oppId}
        leadType={leadRow?.type}
        leadId={resolvedLeadId ?? null}
        leadStage={furthestStage}
        customerSegments={customerSegments}
        customerSegmentIds={customerSegmentIds}
        customerCountry={customerCountry}
        viewOnly={viewOnlyText}
        onClose={() => setProductDirectoryOpen(false)}
        onChanged={() => setProductsTick(t => t + 1)}
      />

      {productSourcingOpen && (
        <MasterPopup formHeader width={1320} className="so-embed" icon={SEARCH_ICON} title={`Product Sourcing · ${header.oppId}`}
          sub="Set sourcing status, create RFQs and complete sourcing for the products of this opportunity." onClose={() => setProductSourcingOpen(false)}
          footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>{viewOnlyText ? <><b>View only</b> · {viewOnlyText}</> : <>Changes apply to <b>{header.oppId}</b> and stay in sync with Stage 3</>}</MasterPopupNote>}
          footer={<MasterPopupButton primary onClick={() => setProductSourcingOpen(false)}>{MasterIcon.check(14, 2.2)}Done</MasterPopupButton>}>
          <Stage3ProductSourcing
            header={header}
            onNext={() => {}}
            reloadLead={reloadLead}
            refreshTick={productsTick}
            onProductsChanged={() => setProductsTick(t => t + 1)}
            locked={isSigned}
            readOnly={isReadOnlyLead}
            embedded
          />
        </MasterPopup>
      )}

      {priceSharedOpen && (
        <MasterPopup formHeader width={1320} className="so-embed so-embed-price" icon={MasterIcon.dollar(22, 2)} title={`Price Shared · ${header.oppId}`}
          sub="Quote prices per product, view versioned history and share quotation PDFs." onClose={() => setPriceSharedOpen(false)}
          footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>{viewOnlyText ? <><b>View only</b> · {viewOnlyText}</> : <>Changes apply to <b>{header.oppId}</b> and stay in sync with Stage 4</>}</MasterPopupNote>}
          footer={<MasterPopupButton primary onClick={() => setPriceSharedOpen(false)}>{MasterIcon.check(14, 2.2)}Done</MasterPopupButton>}>
          <Stage4PriceShared
            header={header}
            onNext={() => {}}
            reloadLead={reloadLead}
            priceRefreshTick={priceTick}
            onPricesChanged={() => setPriceTick(t => t + 1)}
            locked={isSigned}
            readOnly={writeLocked}
            embedded
          />
        </MasterPopup>
      )}

      {changeOwnerOpen && leadRow && (
        <AssignLeadsModal mode="single" leads={[leadRow]} accountLabels={[]} totalLeads={0} salespeople={salespeople ?? []} loadingPeople={!salespeople} viewOnly={ownerLockText}
          onSave={async id => { await api.put(`/sales/leads/${resolvedLeadId}`, { salesperson_id: id }); await reloadLead(); }}
          onClose={() => setChangeOwnerOpen(false)} onAssigned={() => setChangeOwnerOpen(false)} />
      )}

      {remarksOpen && resolvedLeadId && (
        <RemarksModal leadId={resolvedLeadId} oppId={header.oppId} readOnly={isReadOnlyLead} stageText={`Stage ${String(furthestStage).padStart(2, '0')} · ${STAGES[furthestStage - 1].label}`}
          onClose={() => setRemarksOpen(false)} onAdded={() => void reloadLead()} />
      )}

      <WhatsAppStatusModal
        open={whatsappOpen}
        leadId={resolvedLeadId ?? null}
        oppId={header.oppId}
        company={(serverHeader.customerRow?.company_name as string | undefined)?.trim() || header.customer}
        currentStatus={serverHeader.whatsappStatus ?? null}
        currentReason={serverHeader.whatsappReason ?? null}
        currentScreenshot={serverHeader.whatsappScreenshot ?? null}
        onClose={() => setWhatsappOpen(false)}
        onSaved={() => { setWhatsappOpen(false); void reloadLead(); }}
      />

      {remindersOpen && <RemindersListModal oppId={header.oppId} oppDate={header.oppDate} leadType={leadRow?.type} customer={header.customer} onClose={() => { setRemindersOpen(false); void reloadLead(); }} />}
      {meetingsOpen && <MeetingsListModal opp={meetingOpp} onClose={() => { setMeetingsOpen(false); void reloadLead(); }} />}

      {agreementModalOpen && resolvedLeadId && (
        <LeadAgreementSendModal
          leadId={resolvedLeadId}
          oppId={header.oppId}
          oppDate={header.oppDate}
          data={agreementApplicable}
          sameParty={sameParty}
          readOnly={isReadOnlyLead}
          onClose={() => {
            setAgreementModalOpen(false);
            setAgreementRefreshTick(t => t + 1);
          }}
          onSent={() => setAgreementRefreshTick(t => t + 1)}
        />
      )}

      <CustomerConsigneesModal
        emptyClassName="so-blank"
        open={!!consigneeDocs && !leadVaultTarget}
        customer={consigneeDocs}
        title={`Consignee Standard Documents · ${header.oppId}`}
        docs={{
          headerActions: consigneeDocs && docRefs(vaultRefs()),
          mappedId: serverHeader.consigneeId,
          mappedTag: hasPi ? ['In PI', agreementApplicable?.pi?.code].filter(Boolean).join(' · ') : 'Selected in this lead',
          onOpen: c => setLeadVaultTarget({ ownerType: 'consignee', ...c }),
        }}
        onClose={closeVaults}
      />

      {leadVaultTarget && (
        <LeadEvidenceVaultModal
          key={`${leadVaultTarget.ownerType}:${leadVaultTarget.db_id}`}
          target={leadVaultTarget}
          oppId={header.oppId}
          refs={vaultRefs(leadVaultTarget.ownerType === 'consignee' ? leadVaultTarget : null)}
          scopeCustomerId={serverHeader.customerId}
          readOnly={closedLead}
          onBack={leadVaultTarget.ownerType === 'consignee' ? () => setLeadVaultTarget(null) : undefined}
          onClose={closeVaults}
        />
      )}
    </div>
  );
}


type Tally = { total: number; verified: number; mapped?: number; catalog?: number; catalogVerified?: number; error?: boolean; loading?: boolean } | null;

const BAR_SHIMMER = Array.from({ length: 11 }, (_, i) => <Shimmer key={i} height={40} radius={12} className="so-det-head-skel" />);

function ActionBtn({ icon, label, count, on, off, offTitle, onOff, onClick }: {
  icon: ReactNode; label: string; count?: number; on?: boolean; off?: boolean; offTitle?: string; onOff?: () => void; onClick: () => void;
}) {
  return (
    <MasterHeaderButton className={`cfh-bb${off ? ' is-off' : on ? ' is-on' : ''}`} aria-disabled={off || undefined}
      title={off ? offTitle ?? `${label} is locked` : on ? `${label} (marked)` : label} onClick={off && onOff ? onOff : onClick}>
      <span>{icon}</span><span>{label}</span>{!!count && <em className="smd-bb-n">{count}</em>}{on && <i>{MasterIcon.check(9, 3.4)}</i>}
    </MasterHeaderButton>
  );
}

function DocBox({ icon, title, sub, children }: { icon: ReactNode; title: string; sub: string; children: ReactNode }) {
  return (
    <div className="smd-docs">
      <div className="smd-docs__hd"><span className="cfp-ico">{icon}</span><div><b>{title}</b><small>{sub}</small></div></div>
      <div className="smd-docs__bd">{children}</div>
    </div>
  );
}

function DocRing({ value }: { value: number | null }) {
  return (
    <span className="smd-doc__ring">
      <svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="16" /><circle cx="20" cy="20" r="16" pathLength={100} strokeDasharray={`${value ?? 0} 100`} className="is-fg" /></svg>
      <b>{value === null ? '…' : `${value}%`}</b>
    </span>
  );
}

function DocNone({ icon, title, sub }: { icon: ReactNode; title: string; sub: string }) {
  return (
    <div className="smd-doc is-green is-none">
      <span className="smd-doc__hd">
        <span className="smd-doc__ic">{icon}</span>
        <span className="smd-doc__t"><b>{title}</b><small>{sub}</small></span>
      </span>
    </div>
  );
}

const DOC_TONE = { ok: 'green', x: 'red', p: 'cyan' } as const;

function CaseCard({ sub, tally, onOpen }: {
  sub: string; tally: { tdTotal: number; tdDone: number; agrTotal: number; agrDone: number; declined: number }; onOpen: () => void;
}) {
  const total = tally.tdTotal + tally.agrTotal;
  const done = tally.tdDone + tally.agrDone;
  const status = tally.declined ? 'x' : total && done >= total ? 'ok' : 'p';
  const label = !total ? 'Not required' : tally.declined ? `${tally.declined} declined` : done >= total ? 'Complete' : `${total - done} pending`;
  return (
    <div className="smd-doc is-case">
      <span className="smd-doc__hd">
        <span className="smd-doc__ic">{IconDocCheck}</span>
        <span className="smd-doc__t"><b>Trade Documents & Agreements</b><small>{sub}</small></span>
        <DocRing value={total ? Math.round((done / total) * 100) : 0} />
      </span>
      <span className="smd-split">
        <button type="button" title="Open Trade Documents" onClick={onOpen}>
          <i>{IconFile}</i><span><small>Trade Docs</small><b>{tally.tdDone}/{tally.tdTotal}</b></span>
        </button>
        <button type="button" title="Open Agreements" onClick={onOpen}>
          <i className="is-ag">{IconPen}</i><span><small>Agreements</small><b>{tally.agrDone}/{tally.agrTotal}</b></span>
        </button>
      </span>
      <span className="smd-doc__row">
        <span><b>{done}</b>/{total} signed</span>
        <span className="smd-doc__end">
          <MkPill dot tone={DOC_TONE[status]}>{label}</MkPill>
          <button type="button" className="smd-doc__go" aria-label="Open Trade Documents and Agreements" onClick={onOpen}>{IconGo}</button>
        </span>
      </span>
    </div>
  );
}

function DocsEmpty({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <div className="cfl-empty">
      <div className="cfl-orb"><span className="cfl-orb__r" /><span className="cfl-orb__r is-2" /><span className="cfl-orb__c">{icon}</span></div>
      <span className="cfl-pill"><i />Awaiting Documents</span>
      <h4 className="smd-docs__none">{title}</h4>
    </div>
  );
}

function DocCard({ icon, title, sub, tag, tally, green, onOpen, onRetry }: {
  icon: ReactNode; title: string; sub: string; tag?: string; tally: Tally; green?: boolean; onOpen: () => void; onRetry?: () => void;
}) {
  const wait = !tally || tally.loading;
  const total = tally?.total || tally?.catalog || 0;
  const done = tally?.total ? tally.verified : tally?.catalogVerified ?? 0;
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const status = tally?.error ? 'x' : !total ? 'p' : done >= total ? 'ok' : 'x';
  const label = tally?.error ? 'Retry' : !total ? 'Not required' : done >= total ? 'Compliant' : 'Non Compliant';
  return (
    <button type="button" className={`smd-doc${green ? ' is-green' : ''}`} disabled={!!wait} title={tally?.error ? 'Could not load — click to retry' : `Open ${title}`} onClick={tally?.error && onRetry ? onRetry : onOpen}>
      <span className="smd-doc__hd">
        <span className="smd-doc__ic">{icon}</span>
        <span className="smd-doc__t"><b>{title}</b><small>{sub || '—'}</small></span>
        <DocRing value={wait ? null : pct} />
      </span>
      <span className="smd-doc__row">
        {wait ? <Shimmer width="100%" height={20} radius={8} /> : <>
          <span>{tally?.error ? 'Could not load' : total ? <><b>{done}</b>/{total} docs</> : 'No documents required'}</span>
          {tag && <MkPill dot tone={tag === 'Same Party' ? 'green' : 'cyan'}>{tag}</MkPill>}
          <span className="smd-doc__end">
            <MkPill dot tone={DOC_TONE[status]}>{label}</MkPill>
            <span className="smd-doc__go">{IconGo}</span>
          </span>
        </>}
      </span>
    </button>
  );
}

const line = (shape: ReactNode, width = 2.2) => <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shape}</svg>;
const IconUser = line(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>);
const IconHouse = line(<><path d="M3 21V9l9-6 9 6v12" /><path d="M9 21v-7h6v7" /></>);
const IconPlus = line(<><circle cx="12" cy="12" r="9" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" /></>);
const IconBox = line(<><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></>);
const IconSearch = line(<><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>);
const IconDollar = line(<><line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></>);
const IconOwner = line(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></>);
const IconStar = line(<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />);
const IconBell = line(<><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>);
const IconCalendar = line(<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>);
const IconMsg = line(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />);
const IconHistory = line(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><polyline points="12 7 12 12 15 14" /></>);
const IconTruck = line(<><rect x="1" y="3" width="15" height="13" rx="1" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>);
const IconDoc = line(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>);
const IconDocCheck = line(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M9 15l2 2 4-4" /></>);
const IconFile = line(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>);
const IconPen = line(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" /></>);
const IconLayout = line(<><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M3 9h18" /><path d="M9 21V9" /></>);
const IconPulse = line(<polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />);
const IconBulb = line(<><path d="M12 2a7 7 0 0 0-4 12.74V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.26A7 7 0 0 0 12 2z" /><line x1="9" y1="21" x2="15" y2="21" /></>);
const IconLock = line(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>, 2.6);
const IconSpark = line(<path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8l-6.2 4.5 2.4-7.4L2 9.4h7.6z" />, 1.9);
const IconCompass = line(<><circle cx="12" cy="12" r="10" /><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" /></>);
const IconBolt = line(<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />);
const IconCheck = line(<><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>);
const IconGo = line(<><line x1="7" y1="17" x2="17" y2="7" /><polyline points="7 7 17 7 17 17" /></>, 2.6);
