import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { saveAs } from 'file-saver';
import api from '../../../api';
import Tooltip from '../../../components/ui/Tooltip';
import { useToast } from '../../../contexts/ToastContext';
import { formatDmy } from '../../../utils/formatDmy';
import { money2In } from '../../../utils/currency';
import { encodeOppId, encodeStage } from '../../../utils/oppCrypto';
import {
  MasterPage, MasterHeader, MasterToolbar, MasterTabs, MasterSearch, MasterIcon, MasterPanel, MasterScrollArea, MasterTable,
  MasterListEmpty, MasterListEmptyAction, MasterPopup, MasterPopupButton, MasterPopupNote, TableFooter,
  MkSr, MkCode, MkEntity, MkRow, MkTag, MkLine, MkDash, MkStack, MkId, MkPill, MkCount, MkCodeChip, MkActions, MkAction, type MasterColumn,
} from '../../../components/master-kit';
import { sv, P } from '../core-masters/PartyListKit';
import { QpiParty, QpiCurrency } from './QpiCells';
import { displayCurrency, docCode, ROWS_PER_PAGE } from './qpiConfig';
import { LeadTableSkeleton, SEARCH_ICON } from './leadMeta';
import { fetchSignedPdf } from './salesDocActions';
import ClosedLeadVault from './ClosedLeadVault';
import Stage3ProductSourcing from './matrix/stages/Stage3ProductSourcing';
import './qpi.css';
import './salesOpportunities.css';

type Scope = 'intl' | 'dom';

type ShipmentRow = {
  id: number;
  shipment_code: string | null;
  created_at: string | null;
  lead_id: number | null;
  opp_code: string | null;
  opp_date: string | null;
  customer_name: string | null;
  customer_code: string | null;
  customer_location: string | null;
  consignee_name: string | null;
  consignee_code: string | null;
  consignee_location: string | null;
  same_as_customer: boolean;
  salesperson_name: string | null;
  salesperson_role: string | null;
  pi_no: string | null;
  pi_date: string | null;
  grand_total: string | number | null;
  currency: string | null;
  products_count: number;
  pi_sign_status: string | null;
  pi_signature_request_id: number | null;
  doc_type: string | null;
  shipping_liability: string | null;
  cold_chain: boolean;
  shipping_mode: string | null;
  is_domestic: boolean;
  inco_term: string | null;
  port_of_loading: string | null;
  port_of_unloading: string | null;
  port_of_loading_location?: string | null;
  port_of_unloading_location?: string | null;
  final_destination: string | null;
  origin_country: string | null;
  place_of_dispatch: string | null;
  place_of_delivery: string | null;
};

type Counts = { all: number; domestic: number; international: number };

type ListPayload = { data?: ShipmentRow[]; counts?: Counts; pagination?: { last_page: number; total: number } };

type Party = { name: string; code: string; place: string };

export type ClosedLead = {
  id: number;
  domestic: boolean;
  shipment: string;
  shipmentDate: string;
  oppId: string;
  oppDate: string;
  leadId: number | null;
  piNo: string;
  piDate: string;
  customer: Party;
  consignee: Party;
  sameParty: boolean;
  salesperson: string;
  salesRole: string;
  products: number;
  signStatus: string;
  signedId: number | null;
  value: number | null;
  currency: string;
  liability: string;
  coldChain: boolean;
  mode: string;
  inco: string;
  incoName: string;
  loading: string;
  unloading: string;
  loadingPlace: string;
  unloadingPlace: string;
  destination: string;
  origin: string;
  dispatch: string;
  delivery: string;
};

const ANCHOR = <><circle cx="12" cy="5" r="3" /><line x1="12" y1="22" x2="12" y2="8" /><path d="M5 12H2a10 10 0 0 0 20 0h-3" /></>;
const SHIP = <><path d="M2 20a2.4 2.4 0 0 0 2 1 2.4 2.4 0 0 0 2-1 2.4 2.4 0 0 1 2-1 2.4 2.4 0 0 1 2 1 2.4 2.4 0 0 0 2 1 2.4 2.4 0 0 0 2-1 2.4 2.4 0 0 1 2-1 2.4 2.4 0 0 1 2 1 2.4 2.4 0 0 0 2 1 2.4 2.4 0 0 0 2-1" /><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-9-4-9 4c0 2.9.94 5.34 2.81 7.76" /><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6" /><path d="M12 10v4" /><path d="M12 2v3" /></>;
const SNOW = <><line x1="12" y1="2" x2="12" y2="22" /><path d="M17 5l-5 3-5-3" /><path d="M17 19l-5-3-5 3" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M5 7l3 5-3 5" /><path d="M19 7l-3 5 3 5" /></>;
const ROUTE = <><circle cx="6" cy="19" r="3" /><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" /><circle cx="18" cy="5" r="3" /></>;
const FILE_DOWN = <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><polyline points="9 14 12 17 15 14" /><line x1="12" y1="11" x2="12" y2="17" /></>;
const FLAG = <><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></>;
const SELLER = <><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></>;
const ROLE = <><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></>;
const SEARCH = sv(<><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>, 22);

const day = (iso: string | null) => (iso ? formatDmy(new Date(iso)) : '');
const placeOf = (v: string | null) => (v ?? '').split(', ').filter((part, i, all) => part !== all[i - 1]).join(', ');
const UNSIGNED: Record<string, string> = {
  Pending: 'Signed PI not available · signature pending',
  Declined: 'Signed PI not available · signature declined',
  Recalled: 'Signed PI not available · signature request recalled',
};
const splitCode = (v: string): [string, string] => {
  const m = v.match(/^(.+?)\s+[–—]\s+(.+)$/) ?? v.match(/^(\S+)\s+-\s+(.+)$/);
  return m ? [m[1], m[2]] : ['', v];
};

const toRow = (s: ShipmentRow): ClosedLead => {
  const [inco, incoName] = splitCode((s.inco_term ?? '').trim());
  return {
    id: s.id,
    domestic: !!s.is_domestic,
    shipment: s.shipment_code ?? '',
    shipmentDate: day(s.created_at),
    oppId: s.opp_code ?? '',
    oppDate: day(s.opp_date),
    leadId: s.lead_id,
    piNo: docCode(s.pi_no),
    piDate: day(s.pi_date),
    customer: { name: s.customer_name ?? '', code: s.customer_code ?? '', place: placeOf(s.customer_location) },
    consignee: { name: s.consignee_name ?? '', code: s.consignee_code ?? '', place: placeOf(s.consignee_location) },
    sameParty: !!s.same_as_customer,
    salesperson: s.salesperson_name ?? '',
    salesRole: s.salesperson_role ?? '',
    products: s.products_count ?? 0,
    signStatus: s.pi_sign_status ?? '',
    signedId: s.pi_signature_request_id ?? null,
    value: s.grand_total != null && s.grand_total !== '' ? Number(s.grand_total) : null,
    currency: displayCurrency(s.currency, s.doc_type),
    liability: s.shipping_liability ?? '',
    coldChain: !!s.cold_chain,
    mode: s.shipping_mode ?? '',
    inco: inco || incoName,
    incoName: inco ? incoName : '',
    loading: s.port_of_loading ?? '',
    unloading: s.port_of_unloading ?? '',
    loadingPlace: placeOf(s.port_of_loading_location ?? null),
    unloadingPlace: placeOf(s.port_of_unloading_location ?? null),
    destination: s.final_destination ?? '',
    origin: s.origin_country ?? '',
    dispatch: s.place_of_dispatch ?? '',
    delivery: s.place_of_delivery ?? '',
  };
};

const portCell = (value: string, place: string, icon: ReactNode) => {
  if (!value) return <MkDash />;
  const [code, name] = splitCode(value);
  return <QpiParty icon={icon} name={name} code={code} place={place} />;
};

const tipLines = (lines: string[]) => <span className="so-tip-lines">{lines.map(l => <span key={l}>{l}</span>)}</span>;
const logisticsTip = (r: ClosedLead) => tipLines([
  `Shipping Liability: ${r.liability || '—'}`, `Cold Chain: ${r.coldChain ? 'Yes' : 'No'}`, `Mode of Transport: ${r.mode || '—'}`,
  r.domestic ? `Place of Dispatch: ${r.dispatch || '—'}` : `INCO Term: ${[r.inco, r.incoName].filter(Boolean).join(' · ') || '—'}`,
]);
const relationTip = (r: ClosedLead) => {
  const customer = r.customer.code || r.customer.name;
  const consignee = r.consignee.code || r.consignee.name;
  return r.sameParty ? `${consignee} was created Same as ${customer} — one party` : `${consignee} is a separate party from ${customer}`;
};

const textCell = (value: string, icon: ReactNode) => (value ? <MkEntity icon={icon} title={value} fit /> : <MkDash />);

const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' });
const currencyName = (code: string) => {
  try { return code ? currencyNames.of(code) ?? '' : ''; } catch { return ''; }
};
const flat = (v: string) => v.replace(/\s+/g, ' ').trim().toLowerCase();

const searchText = (r: ClosedLead) => [
  r.shipment, r.shipmentDate, r.oppId, r.oppDate, r.piNo, r.piDate,
  r.customer.name, r.customer.code, r.customer.place, r.consignee.name, r.consignee.code, r.consignee.place,
  ...(r.consignee.name ? [r.sameParty ? 'Same Party' : 'Different Parties', r.sameParty ? 'Customer = Consignee' : 'Customer ≠ Consignee'] : []),
  r.salesperson, r.salesRole, String(r.products),
  ...(r.value == null ? [] : [money2In(r.currency)(r.value), r.value.toFixed(2), r.domestic ? 'Incl. GST' : 'Export value']),
  r.currency, currencyName(r.currency),
  r.mode, `Liability: ${r.liability || '—'}`, `Cold Chain: ${r.coldChain ? 'Yes' : 'No'}`,
  ...(r.domestic ? [`Dispatch: ${r.dispatch || '—'}`, r.delivery]
    : [r.inco, r.incoName, r.loading, ...splitCode(r.loading), r.loadingPlace, r.unloading, ...splitCode(r.unloading), r.unloadingPlace, r.destination, r.origin]),
].map(v => flat(v ?? '')).filter(Boolean).join('\n');

export default function SalesClosedLeads() {
  const toast = useToast();
  const navigate = useNavigate();
  const [scope, setScope] = useState<Scope>('intl');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [rpp, setRpp] = useState(ROWS_PER_PAGE);
  const [listed, setListed] = useState<ClosedLead[]>([]);
  const [listedTotal, setListedTotal] = useState(0);
  const [listedCounts, setListedCounts] = useState<Counts>({ all: 0, domestic: 0, international: 0 });
  const [everyLead, setEveryLead] = useState<ClosedLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [productsOf, setProductsOf] = useState<ClosedLead | null>(null);
  const [vaultOf, setVaultOf] = useState<ClosedLead | null>(null);
  const [downloading, setDownloading] = useState<number | null>(null);

  const searching = q !== '';
  const params = useMemo(() => (searching ? undefined : { type: scope === 'dom' ? 'domestic' : 'international', page, per_page: rpp }), [searching, scope, page, rpp]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setFailed(false);
    api.get<ListPayload>('/sales/shipment-orders', { params })
      .then(({ data }) => {
        if (!live) return;
        const found = (data.data ?? []).map(toRow);
        if (!params) {
          setEveryLead(found);
          setLoading(false);
          return;
        }
        const last = data.pagination?.last_page ?? 1;
        if (params.page > last) { setPage(last); return; }
        setListed(found);
        setListedTotal(data.pagination?.total ?? 0);
        if (data.counts) setListedCounts(data.counts);
        setLoading(false);
      })
      .catch(() => { if (live) { setFailed(true); setLoading(false); } });
    return () => { live = false; };
  }, [params, tick]);

  const indexed = useMemo(() => everyLead.map(lead => ({ lead, text: searchText(lead) })), [everyLead]);
  const matches = useMemo(() => {
    const term = flat(q);
    return term ? indexed.filter(x => x.text.includes(term)).map(x => x.lead) : [];
  }, [indexed, q]);
  const inTab = matches.filter(r => r.domestic === (scope === 'dom'));
  const domesticMatches = matches.filter(r => r.domestic).length;
  const counts = searching && !loading ? { all: matches.length, domestic: domesticMatches, international: matches.length - domesticMatches } : listedCounts;
  const total = searching ? inTab.length : listedTotal;
  const start = (page - 1) * rpp;
  const rows = searching ? inTab.slice(start, start + rpp) : listed;

  const openJourney = (r: ClosedLead) =>
    navigate(`/sales/matrix/${encodeOppId(r.oppId)}/stage/${encodeStage(1)}`, { state: { oppId: r.oppId, stage: 1, closedLead: true } });

  const downloadSigned = async (r: ClosedLead) => {
    if (downloading != null || !r.signedId) return;
    setDownloading(r.id);
    try {
      saveAs(await fetchSignedPdf(r.signedId, 'download'), `${r.piNo.replace(/\//g, '-')}-signed.pdf`);
    } catch {
      toast.error('Download failed', `Could not download the signed PI ${r.piNo}.`);
    } finally {
      setDownloading(null);
    }
  };

  const w = (intl: number, dom: number) => (scope === 'intl' ? intl : dom);
  const columns: MasterColumn<ClosedLead>[] = [
    { key: 'sr', label: 'Sr. No', width: 67, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'ship', label: 'Shipment ID', width: w(99, 107), render: r => <MkCode code={r.shipment} date={r.shipmentDate} dateTitle="Shipment date" /> },
    { key: 'opp', label: 'Opportunity ID', width: 115, render: r => <MkCode code={r.oppId} date={r.oppDate} dateTitle="Opportunity date" /> },
    { key: 'pi', label: 'PI Number', width: w(136, 137), render: r => (r.piNo ? <MkCode code={r.piNo} date={r.piDate} dateTitle="PI date" /> : <MkDash />) },
    { key: 'cust', label: 'Customer', width: w(326, 290), align: 'left', render: r => <QpiParty icon={MasterIcon.user(16)} name={r.customer.name} code={r.customer.code} place={r.customer.place} /> },
    { key: 'cons', label: 'Consignee', width: w(366, 322), align: 'left', render: r => <QpiParty icon={MasterIcon.home(16)} name={r.consignee.name} code={r.consignee.code} place={r.consignee.place} /> },
    {
      key: 'rel', label: 'Party Relation', width: 143,
      render: r => (!r.consignee.name ? <MkDash /> : (
        <Tooltip label={relationTip(r)}><span className="qpi-rel"><MkStack>
          <MkPill tone={r.sameParty ? 'green' : 'cyan'} dot>{r.sameParty ? 'Same Party' : 'Different Parties'}</MkPill>
          <MkLine>{r.sameParty ? 'Customer = Consignee' : 'Customer ≠ Consignee'}</MkLine>
        </MkStack></span></Tooltip>
      )),
    },
    { key: 'sales', label: 'Assigned Sales Person', width: 198, align: 'left', render: r => (r.salesperson ? <MkEntity icon={sv(SELLER, 16)} title={r.salesperson} fit><MkLine teal icon={sv(ROLE, 11)} title={r.salesRole || undefined}><span className="qpi-loc">{r.salesRole || '—'}</span></MkLine></MkEntity> : <MkDash />) },
    { key: 'products', label: 'Total Products', width: 120, render: r => <MkCount value={r.products} label={`View ${r.products} product${r.products === 1 ? '' : 's'} of ${r.oppId}`} disabled={!r.leadId} onClick={() => setProductsOf(r)} /> },
    {
      key: 'value', label: 'Total PI Value', width: w(110, 115),
      render: r => (r.value == null ? <MkDash /> : <MkStack><MkId>{money2In(r.currency)(r.value)}</MkId><MkLine>{r.domestic ? 'Incl. GST' : 'Export value'}</MkLine></MkStack>),
    },
    { key: 'cur', label: 'Currency', width: w(132, 151), render: r => <QpiCurrency code={r.currency} /> },
    {
      key: 'log', label: 'Logistics Details', width: w(323, 264), align: 'left',
      render: r => (
        <Tooltip label={logisticsTip(r)}><div className="so-log"><MkEntity icon={sv(P.truck, 16)} title={r.mode || '—'} fit>
          <MkRow>
            {!r.domestic && r.inco && <MkTag>{r.inco}</MkTag>}
            <MkLine teal icon={sv(P.shield, 11)}>Liability: {r.liability || '—'}</MkLine>
            <MkLine teal icon={sv(SNOW, 11)}>Cold Chain: {r.coldChain ? 'Yes' : 'No'}</MkLine>
          </MkRow>
          {r.domestic && <MkLine teal icon={MasterIcon.mapPin(11)}><span className="qpi-loc">Dispatch: {r.dispatch || '—'}</span></MkLine>}
        </MkEntity></div></Tooltip>
      ),
    },
    ...(scope === 'intl' ? [
      { key: 'pol', label: 'Port of Loading', width: 307, align: 'left', render: r => portCell(r.loading, r.loadingPlace, sv(ANCHOR, 16)) },
      { key: 'pod', label: 'Port of Unloading', width: 287, align: 'left', render: r => portCell(r.unloading, r.unloadingPlace, sv(SHIP, 16)) },
      { key: 'dest', label: 'Final Destination', width: 263, align: 'left', render: r => textCell(r.destination, sv(FLAG, 16)) },
      { key: 'origin', label: 'Country of Origin', width: 135, align: 'left', render: r => textCell(r.origin, sv(P.globe, 16)) },
    ] as MasterColumn<ClosedLead>[] : [
      { key: 'deliver', label: 'Place of Delivery', width: 284, align: 'left', render: r => textCell(r.delivery, MasterIcon.mapPin(16)) },
    ] as MasterColumn<ClosedLead>[]),
    {
      key: 'act', label: 'Action', width: 207,
      render: r => (
        <MkActions>
          <MkAction icon={sv(ROUTE, 14)} label="View Sales Lead Journey" onClick={() => openJourney(r)} />
          <MkAction soft icon={MasterIcon.box(14)} label="Product Details" disabled={!r.leadId} onClick={() => setProductsOf(r)} />
          <MkAction soft icon={sv(P.shieldChk, 14)} label="Lead Evidence Vault" disabled={!r.leadId} onClick={() => setVaultOf(r)} />
          <MkAction soft icon={sv(FILE_DOWN, 14)} label={r.signedId ? 'Download Signed PI' : UNSIGNED[r.signStatus] ?? 'Signed PI not available · not sent for signature'} disabled={!r.signedId} busy={downloading === r.id} onClick={() => void downloadSigned(r)} />
        </MkActions>
      ),
    },
  ];

  const scopeText = scope === 'dom' ? 'domestic' : 'international';

  return (
    <MasterPage className="qpi-root pty-grad so-closed">
      <MasterHeader icon={MasterIcon.checkCircle(17)} title="Closed Leads"
        subtitle="Review closed opportunities that reached shipment — PI value, assigned sales owner and logistics details for domestic and international leads in one place." />
      <MasterPanel>
        <MasterToolbar tabs={(
          <MasterTabs<Scope> ariaLabel="Closed lead type" value={scope} onChange={v => { setScope(v); setPage(1); }} tabs={[
            { key: 'intl', label: 'International Closed Leads', icon: sv(P.globe, 15), count: counts.international },
            { key: 'dom', label: 'Domestic Closed Leads', icon: MasterIcon.home(15, 2.2), count: counts.domestic },
          ]} />
        )}>
          <MasterSearch name="closed-leads-search" value={q} onSearch={v => { setQ(v); setPage(1); }}
            placeholder="Search anything in the table - ID, date, customer, sales person, amount, currency, logistics, port..." />
        </MasterToolbar>
        <MasterScrollArea>
          {loading ? <LeadTableSkeleton columns={columns} rows={rpp} />
            : failed ? (
              <MasterListEmpty icon={MasterIcon.warning(30)} title="Could not load the closed leads">
                <MasterListEmptyAction onClick={() => setTick(t => t + 1)}>Try Again</MasterListEmptyAction>
              </MasterListEmpty>
            ) : !rows.length ? (
              <MasterListEmpty icon={q ? SEARCH_ICON : MasterIcon.box(30)} title={q ? 'No closed leads match' : `No ${scopeText} closed leads yet`}>
                {q ? 'Try a different search.' : 'Leads appear here once a Shipment ID is created in the last stage of the Sales Lead Journey.'}
              </MasterListEmpty>
            ) : <MasterTable columns={columns} rows={rows} rowKey={r => r.id} empty="" />}
        </MasterScrollArea>
        <TableFooter unit={total === 1 ? 'closed lead' : 'closed leads'} total={total} page={page} pageSize={rpp} loading={loading}
          onPage={setPage} onPageSize={n => { setRpp(n); setPage(1); }} />
      </MasterPanel>

      {productsOf && (
        <MasterPopup formHeader width={1480} className="so-embed" icon={SEARCH} title={`Product Sourcing · ${productsOf.oppId}`}
          sub="Sourcing requirement, RFQs and mapped suppliers for every product of this opportunity." onClose={() => setProductsOf(null)}
          footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Showing products of <MkCodeChip>{productsOf.oppId}</MkCodeChip> · progress counts only Sourcing Required products</MasterPopupNote>}
          footer={<MasterPopupButton primary onClick={() => setProductsOf(null)}>{MasterIcon.check(14, 2.2)}Done</MasterPopupButton>}>
          <Stage3ProductSourcing embedded readOnly closedLead={{ shipment: productsOf.shipment }} onNext={() => {}}
            header={{ leadId: productsOf.leadId ?? undefined, oppId: productsOf.oppId, oppDate: productsOf.oppDate, customer: productsOf.customer.name } as Parameters<typeof Stage3ProductSourcing>[0]['header']} />
        </MasterPopup>
      )}

      {vaultOf && <ClosedLeadVault lead={vaultOf} onClose={() => setVaultOf(null)} />}
    </MasterPage>
  );
}
