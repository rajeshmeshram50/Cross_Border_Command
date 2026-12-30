import { useEffect, useMemo, useState, type ReactNode } from 'react';
import api from '../../../../../api';
import { MasterHeaderButton, MasterIcon, MasterPopupCard, MkFile, MkPill } from '../../../../../components/master-kit';
import { Shimmer } from '../../../../../components/ui/Shimmer';
import { useToast } from '../../../../../contexts/ToastContext';
import { formatDmy } from '../../../../../utils/formatDmy';
import { resolveFileUrl } from '../../../../../utils/resolveFileUrl';
import { InfoGrid, InfoItem } from '../../../insights-productivity/meeting-planner/MeetingBits';
import '../../../insights-productivity/meeting-planner/MeetingPlanner.css';
import { VIEW_ONLY, type StageProps } from './stageTypes';
import CreateShipmentOrderModal, { type ShipmentInitialContext } from './CreateShipmentOrderModal';
import { DealWonPopup, TROPHY, sigLabel, sigTone, type PIRow } from './Stage5QuotationVsPI';
import RupeeRain from './RupeeRain';
import '../../salesOpportunities.css';

type LeadAddress = { cp_contact?: string | null; country?: string | null } | null;
type LeadDetail = {
  id:         number;
  won_at:     string | null;
  customer?:  { company_name: string | null; customer_code: string | null; gst_number?: string | null; primary_email?: string | null; primary_address?: LeadAddress } | null;
  consignee?: { company_name: string | null; consignee_code?: string | null; primary_email?: string | null } | null;
};

type Place = { city?: string | null; state?: string | null; country?: string | null } | null;
type DealPi = PIRow & {
  customer?:          { primary_address?: Place } | null;
  consignee?:         { primary_address?: Place } | null;
  bank_label?:        string | null;
  state_code?:        string | null;
  inco_term?:         string | null;
  port_of_loading?:   string | null;
  port_of_discharge?: string | null;
  final_destination?: string | null;
  origin_country?:    string | null;
  shipping?:          number | string | null;
  dispatch_from?:     string | null;
  deliver_to?:        string | null;
  customer_gst_no?:   string | null;
};

type Shipment = {
  id:                 number;
  shipment_code:      string | null;
  shipping_liability: string | null;
  cold_chain:         boolean;
  shipping_mode:      string | null;
  zip_code:           string | null;
  freight_cost:       number | string | null;
  inco_term:          string | null;
  port_of_loading:    string | null;
  port_of_unloading:  string | null;
  final_destination:  string | null;
  origin_country:     string | null;
  pin_code?:          string | null;
  shipping_cost?:     number | string | null;
  place_of_dispatch?: string | null;
  place_of_delivery?: string | null;
  remarks:            string | null;
  attachments:        string[] | null;
  attachments_url?:   string[] | null;
  created_at:         string;
  proforma_invoice?:  { id: number; code: string | null; created_at: string } | null;
  creator?:           { id: number; name: string } | null;
};

const day = (s: string | null | undefined): string => {
  if (!s) return '';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : formatDmy(d);
};
const currencyOf = (raw: string | null | undefined) => (raw ?? '').split(/\s*[–—-]\s*/)[0].trim().toUpperCase();
const money = (v: number | string | null | undefined, currency: string): string => {
  if (v == null || v === '' || !Number.isFinite(Number(v))) return '';
  return `${currency} ${Number(v).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();
};
const placeOf = (a: Place | undefined) => [a?.city !== a?.state ? a?.city : '', a?.state, a?.country].filter(Boolean).join(', ');

const SHIP = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" />
  </svg>
);

const CELEBRATED_KEY = 'cbc_stage6_celebrated_leads';
const loadCelebrated = (): Set<number> => {
  try {
    const list = JSON.parse(localStorage.getItem(CELEBRATED_KEY) ?? '[]');
    return new Set<number>(Array.isArray(list) ? list.filter(n => typeof n === 'number') : []);
  } catch {
    return new Set<number>();
  }
};
const celebratedLeads = loadCelebrated();
const markCelebrated = (id: number): void => {
  celebratedLeads.add(id);
  try { localStorage.setItem(CELEBRATED_KEY, JSON.stringify(Array.from(celebratedLeads).slice(-500))); } catch {  }
};

const LoadingCards = () => <>{[0, 1].map(k => (
  <MasterPopupCard key={k} icon={MasterIcon.file(14, 2.1)} title={<Shimmer height={12} width={190} radius={5} className="so-mb6" />} sub={<Shimmer height={9} width={260} radius={4} />}>
    <InfoGrid>{Array.from({ length: 8 }, (_, i) => <div key={i} className="mk-mt-info__it"><span><Shimmer height={8} width={90} radius={4} /></span><b><Shimmer height={12} width={i % 3 ? 120 : 160} radius={5} /></b></div>)}</InfoGrid>
  </MasterPopupCard>
))}</>;

export default function Stage6VictoryStage({ header, reloadLead, onStage, readOnly = false }: StageProps) {
  const toast = useToast();
  const leadId = header.leadId ?? null;

  const [loading, setLoading] = useState(!!leadId);
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [pi, setPi] = useState<DealPi | null>(null);
  const [shipment, setShipment] = useState<Shipment | null>(null);
  const [signing, setSigning] = useState<string | null | undefined>(undefined);
  const [celebrating, setCelebrating] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [wonOpen, setWonOpen] = useState(false);

  const fetchAll = async (): Promise<boolean> => {
    if (!leadId) return false;
    const [leadRes, piRes, shipRes] = await Promise.allSettled([
      api.get<{ data: LeadDetail }>(`/sales/leads/${leadId}`),
      api.get<{ data: DealPi[] }>('/sales/proforma-invoices', { params: { opp_id: leadId, per_page: 200 } }),
      api.get<{ data: Shipment | null }>(`/sales/leads/${leadId}/shipment-order`),
    ]);
    const ship = shipRes.status === 'fulfilled' ? shipRes.value.data.data ?? null : null;
    if (leadRes.status === 'fulfilled') setLead(leadRes.value.data.data);
    if (piRes.status === 'fulfilled') {
      const live = (piRes.value.data.data ?? []).filter(p => (p.status ?? '').toLowerCase() !== 'cancelled');
      setPi(live.find(p => p.id === ship?.proforma_invoice?.id) ?? live[0] ?? null);
    }
    if (shipRes.status === 'fulfilled') setShipment(ship);
    if ([leadRes, piRes, shipRes].some(r => r.status === 'rejected')) toast.error('Load failed', 'Could not load all the deal details. Reopen this stage to try again.');
    setLoading(false);
    return shipRes.status === 'fulfilled' && !ship;
  };

  useEffect(() => {
    if (!leadId) return;
    let openForm = false;
    let forced = false;
    try {
      openForm = sessionStorage.getItem('cbc_open_shipment') === String(leadId);
      sessionStorage.removeItem('cbc_open_shipment');
      forced = sessionStorage.getItem('cbc_celebrate_victory') === String(leadId);
      if (forced) sessionStorage.removeItem('cbc_celebrate_victory');
    } catch {  }
    void fetchAll().then(noShipment => { if (openForm && noShipment && !readOnly) setCreateOpen(true); });
    if (forced || !celebratedLeads.has(leadId)) { markCelebrated(leadId); setCelebrating(15_000); }
  }, [leadId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!celebrating) return;
    const t = setTimeout(() => setCelebrating(0), celebrating);
    return () => clearTimeout(t);
  }, [celebrating]);

  const piId = pi?.id;
  const shipped = !!shipment;
  useEffect(() => {
    if (!shipped || !piId || !leadId) return;
    let live = true;
    api.get<{ data: { id: number; status: string | null; trade_doc_id?: number | null; trade_doc_ids?: number[] }[] }>('/clm/signature-requests', { params: { lead_id: leadId, document_type: 'proforma_invoice', sync: 0 } })
      .then(({ data }) => {
        const mine = (data.data ?? []).filter(r => Number(r.trade_doc_id ?? r.trade_doc_ids?.[0]) === piId).sort((a, b) => b.id - a.id)[0];
        if (live) setSigning(String(mine?.status ?? '').toLowerCase());
      })
      .catch(() => { if (live) setSigning(null); });
    return () => { live = false; };
  }, [leadId, piId, shipped]);

  const won = !!lead?.won_at || header.leadStageId === 6;
  const domestic = (() => {
    const code = (shipment?.shipment_code ?? '').toUpperCase();
    if (code.startsWith('DSHP-')) return true;
    if (code.startsWith('SHP-')) return false;
    return (pi?.doc_type ?? '').trim().toLowerCase() === 'domestic';
  })();
  const kind = domestic ? 'Domestic' : 'International';
  const currency = currencyOf(pi?.currency);

  const shipmentContext: ShipmentInitialContext = useMemo(() => {
    const gst = pi?.customer_gst_no ?? lead?.customer?.gst_number ?? null;
    return {
      oppCode:           header.oppId,
      oppDate:           header.oppDate,
      piCode:            pi?.code ?? null,
      piDate:            pi?.created_at ?? null,
      piId:              pi?.id ?? null,
      piCurrency:        pi?.currency ?? null,
      docType:           pi?.doc_type ?? null,
      customerCode:      lead?.customer?.customer_code ?? null,
      customerName:      lead?.customer?.company_name ?? header.customer,
      customerGstNumber: gst,
      customerStateCode: pi?.state_code ?? ((gst ?? '').trim().slice(0, 2) || null),
      placeOfDispatch:   pi?.dispatch_from ?? null,
      placeOfDelivery:   pi?.deliver_to ?? null,
      consigneeCode:     lead?.consignee?.consignee_code ?? null,
      consigneeName:     lead?.consignee?.company_name ?? null,
      incoTerm:          pi?.inco_term ?? null,
      portOfLoading:     pi?.port_of_loading ?? null,
      portOfDischarge:   pi?.port_of_discharge ?? null,
      finalDestination:  pi?.final_destination ?? null,
      originCountry:     pi?.origin_country ?? null,
      shippingCost:      pi?.shipping ?? null,
    };
  }, [header.oppId, header.oppDate, header.customer, pi, lead]);

  const markWon = async (): Promise<boolean> => {
    try {
      await api.put(`/sales/leads/${leadId}`, { lead_stage_id: 6 });
      void reloadLead?.();
      return true;
    } catch (e: any) {
      toast.error('Could not mark as won', e?.response?.data?.message ?? 'Network or server error — please try again.');
      return false;
    }
  };

  const pending = () => {
    const step = !pi
      ? { tone: 'is-grey', pill: 'PI Pending', icon: MasterIcon.file(26, 1.9), title: 'Create the Proforma Invoice', text: `Create or convert a proforma invoice for ${header.oppId} in Stage 5 first.`, button: 'Go to Stage 5', buttonIcon: MasterIcon.file(13, 2.2), go: () => onStage?.(5) }
      : !won
        ? { tone: '', pill: 'Ready to Close', icon: TROPHY(26), title: 'Mark as Deal Won', text: `Close ${header.oppId} as Deal Won to unlock shipment creation for ${pi.code ?? 'the PI'}.`, button: 'Mark as Deal Won', buttonIcon: TROPHY(13), go: () => setWonOpen(true) }
        : { tone: 'is-won', pill: 'Deal Won', icon: SHIP(26), title: `Create ${kind} Shipment ID`, text: `${header.oppId} is closed as Deal Won. Create the shipment ID to hand the order over to logistics.`, button: 'Create Shipment ID', buttonIcon: SHIP(13), go: () => setCreateOpen(true) };
    return (
      <div className="cfl-empty">
        <div className="cfl-orb"><span className="cfl-orb__r" /><span className="cfl-orb__r is-2" /><span className="cfl-orb__c">{step.icon}</span></div>
        <span className={`cfl-pill ${step.tone}`}><i />{step.pill}</span>
        <h4>{step.title}</h4>
        <p>{step.text}</p>
        {won && pi && <div className="so-s6-chips"><span>{MasterIcon.target(11)}<b>{header.oppId}</b></span><span>{MasterIcon.file(11, 2.2)}<b>{pi.code ?? `#${pi.id}`}</b></span></div>}
        <MasterHeaderButton disabled={readOnly && !!pi} title={readOnly && pi ? VIEW_ONLY : undefined} onClick={step.go}>{step.buttonIcon}{step.button}{MasterIcon.chevronRight(13, 2.6)}</MasterHeaderButton>
      </div>
    );
  };

  const card = (icon: ReactNode, title: string, sub: string, children: ReactNode) => (
    <MasterPopupCard icon={icon} title={title} sub={sub} actions={<MkPill tone="grey" icon={MasterIcon.lock(11)}>Read only</MkPill>}>{children}</MasterPopupCard>
  );
  const section = (title: string, children: ReactNode) => <><div className="so-s6-sub">{title}</div><InfoGrid>{children}</InfoGrid></>;

  const details = (s: Shipment) => {
    const code = s.shipment_code || `SHP-${String(s.id).padStart(3, '0')}`;
    const customer = lead?.customer;
    const consignee = lead?.consignee;
    const source = pi?.source_quotation?.code;
    return (
      <>
        <div className="so-s6-won">
          <span>{TROPHY(15)}</span><b>Deal Won</b>
          <p>{header.oppId} closed{lead?.won_at ? ` on ${day(lead.won_at)}` : ''} · handed over to logistics as <em>{code}</em></p>
        </div>
        {card(SHIP(14), 'Shipment ID & Logistics Details', `${kind} shipment · created ${day(s.created_at)}`, <>
          {section('Shipment Details', <>
            <InfoItem label="Shipment ID">{code}</InfoItem>
            <InfoItem label="Shipment Date">{day(s.created_at)}</InfoItem>
            <InfoItem label="Created By">{s.creator?.name}</InfoItem>
            <InfoItem label="Shipment Type">{kind}</InfoItem>
            <InfoItem label="Shipping Liability">{s.shipping_liability === 'Buyer' ? 'Customer' : s.shipping_liability}</InfoItem>
            <InfoItem label="Cold Chain">{s.cold_chain ? 'Yes — Required' : 'No — Not Required'}</InfoItem>
            <InfoItem label="Mode of Transport">{s.shipping_mode}</InfoItem>
            <InfoItem label={domestic ? 'Shipping Cost' : 'Freight Cost'}>{money(domestic ? s.shipping_cost : s.freight_cost, currency)}</InfoItem>
          </>)}
          {section(domestic ? 'Dispatch & Delivery' : 'Route & Destination', <>
            {domestic ? <>
              <InfoItem label="Place of Dispatch">{s.place_of_dispatch}</InfoItem>
              <InfoItem label="Place of Delivery">{s.place_of_delivery}</InfoItem>
              <InfoItem label="PIN Code">{s.pin_code}</InfoItem>
              <InfoItem label="State Code">{pi?.state_code}</InfoItem>
            </> : <>
              <InfoItem label="INCO Term">{s.inco_term}</InfoItem>
              <InfoItem label="Port of Loading">{s.port_of_loading}</InfoItem>
              <InfoItem label="Port of Unloading">{s.port_of_unloading}</InfoItem>
              <InfoItem label="Final Destination">{s.final_destination}</InfoItem>
              <InfoItem label="Origin Country">{s.origin_country}</InfoItem>
              <InfoItem label="Zip Code">{s.zip_code}</InfoItem>
            </>}
            <InfoItem label="Attachment" span={2}>
              {s.attachments?.length ? <span className="so-s6-files">{s.attachments.map((a, i) => <MkFile key={a} name={a.split('/').pop() ?? 'Attachment'} url={s.attachments_url?.[i] ?? resolveFileUrl(a)} />)}</span> : ''}
            </InfoItem>
            <InfoItem label="Remarks" span="full">{s.remarks}</InfoItem>
          </>)}
        </>)}
        {card(MasterIcon.user(14), 'Customer & Consignee Details', 'Parties on the proforma invoice', <>
          {section('Customer Details', <>
            <InfoItem label="Customer Name">{customer?.company_name ?? header.customer}</InfoItem>
            <InfoItem label="Customer Code">{customer?.customer_code}</InfoItem>
            <InfoItem label="Location">{placeOf(pi?.customer?.primary_address)}</InfoItem>
            {domestic
              ? <InfoItem label="GSTIN">{pi?.customer_gst_no || customer?.gst_number}</InfoItem>
              : <InfoItem label="Country">{pi?.customer?.primary_address?.country ?? customer?.primary_address?.country}</InfoItem>}
            <InfoItem label="Contact No">{customer?.primary_address?.cp_contact}</InfoItem>
            <InfoItem label="Email" span={2}>{customer?.primary_email}</InfoItem>
          </>)}
          {section('Consignee Details', <>
            <InfoItem label="Consignee Name">{consignee?.company_name}</InfoItem>
            <InfoItem label="Consignee Code">{consignee?.consignee_code}</InfoItem>
            <InfoItem label="Location">{placeOf(pi?.consignee?.primary_address)}</InfoItem>
            <InfoItem label="Email">{consignee?.primary_email}</InfoItem>
          </>)}
        </>)}
        {card(MasterIcon.file(14, 2.1), 'PI Details', 'Final commercial document for the order', section('Proforma Invoice', <>
          <InfoItem label="PI Number">{pi?.code ?? s.proforma_invoice?.code}</InfoItem>
          <InfoItem label="PI Date">{day(pi?.created_at ?? s.proforma_invoice?.created_at)}</InfoItem>
          <InfoItem label="Converted From">{source ?? (pi ? 'Direct PI' : '')}</InfoItem>
          <InfoItem label="Document Type">{kind}</InfoItem>
          <InfoItem label="Currency">{currency}</InfoItem>
          <InfoItem label="PI Amount">{money(pi?.grand_total, currency)}</InfoItem>
          <InfoItem label="PI Signing Status">{!pi ? '' : signing === undefined ? 'Checking…' : signing === null ? 'Could not check' : <MkPill dot tone={sigTone(signing)}>{sigLabel(signing)}</MkPill>}</InfoItem>
          <InfoItem label="Zohobook Status">{pi && <MkPill dot tone={pi.zoho_status === 'Sync' ? 'green' : 'amber'}>{pi.zoho_status === 'Sync' ? 'Synced' : 'Pending'}</MkPill>}</InfoItem>
          <InfoItem label="Bank" span={2}>{pi?.bank_label}</InfoItem>
          <InfoItem label={domestic ? 'Dispatch From' : 'INCO Term'} span={2}>{domestic ? pi?.dispatch_from : pi?.inco_term}</InfoItem>
        </>))}
      </>
    );
  };

  return (
    <>
      <div className="so-s6">
        {celebrating > 0 && <RupeeRain />}
        <div className="so-stage-scroll">
          {loading ? <LoadingCards /> : shipment ? details(shipment) : pending()}
        </div>
      </div>

      {createOpen && (
        <CreateShipmentOrderModal leadId={leadId} context={shipmentContext} onClose={() => setCreateOpen(false)}
          onCreated={() => { void fetchAll(); setCelebrating(25_000); }} />
      )}

      {wonOpen && pi && (
        <DealWonPopup header={header} pi={pi} onClose={() => setWonOpen(false)} onConfirm={markWon}
          onFinish={createShipment => { setWonOpen(false); void fetchAll(); setCreateOpen(createShipment); }} />
      )}
    </>
  );
}
