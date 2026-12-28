import { useState, useEffect, useMemo } from 'react';
import api from '../../../api';
import CustomerEvidenceVaultModal, { type CustomerVaultTarget, type TabKey as VaultTab } from '../../sales/core-masters/customer/CustomerEvidenceVaultModal';
import ConsigneeEvidenceVaultModal, { type ConsigneeVaultTarget } from '../../sales/core-masters/consignee/ConsigneeEvidenceVaultModal';
import { PER_PAGE } from '../shared/clmShared';
import { MasterPage, MasterHeader, MasterPanel, MasterScrollArea, TableFooter } from '../../../components/master-kit';
import ClmProfileSummary, { type CpsCard } from './ClmProfileSummary';
import ClmBuyerProfileNav from './ClmBuyerProfileNav';
import ClmPartyTable, { type CpOrigin } from './ClmPartyTable';
import ClmTxnTable from './ClmTxnTable';
import type { CpProfile } from './ClmProfileCells';
import type { VaultShipmentScope } from '../../../components/evidence-vault/vaultShipment';
import type { CustomerLite } from '../../sales/core-masters/customer/CustomerConsigneesModal';
import type { ConsigneeLite } from '../../sales/core-masters/consignee/ConsigneeCustomersModal';
import { useWritesWhileOpen } from '../../../hooks/useWritesWhileOpen';
import { lazyPage } from '../../../utils/lazyPage';

const CustomerConsigneesModal = lazyPage(() => import('../../sales/core-masters/customer/CustomerConsigneesModal'));
const ConsigneeCustomersModal = lazyPage(() => import('../../sales/core-masters/consignee/ConsigneeCustomersModal'));

type Prog = { d: number; t: number };

type BuyerRow = CpProfile & {
  sr: number; id: string; db_id?: number; name: string; seg: string[]; sc: string; sb: string;
  country: string; contact?: string | null; city?: string | null; type?: string | null; risk?: string | null;
  cn: number; kyc: Prog; dd: Prog; tl: Prog; td: Prog; agr: Prog; ship: number;
};

type ConsRow = CpProfile & {
  sr: number; id: string; cid: string; cids?: string[]; db_id?: number; name: string; seg: string; sc: string; sb: string;
  country: string; contact?: string | null; city?: string | null; type?: string | null; risk?: string | null;
  same_as_customer?: boolean; kyc: Prog; dd: Prog; tl: Prog; td: Prog; agr: Prog; ship: number;
};

type Reg = 'High' | 'Low' | 'Both';

type WsEqRow = {
  sr: number; shp: string; opp: string; customer: string; custId?: number; consId?: number; country?: string; pi: string; reg: Reg;
  shipment_date?: string | null; opportunity_date?: string | null;
  kyc: Prog; dd: Prog; tl: Prog; td: Prog; agr: Prog;
};
type ConsProg = { c_kyc?: Prog; c_dd?: Prog; c_tl?: Prog; c_td?: Prog; c_agr?: Prog };
type WsNeqRow = WsEqRow & { consignee: string } & ConsProg;
type WosEqRow = {
  sr: number; opp: string; customer: string; custId?: number; consId?: number; country?: string; pi: string; reg: Reg;
  kyc: Prog; dd: Prog; tl: Prog; td: Prog; agr: Prog;
};
type WosNeqRow = WosEqRow & { consignee: string } & ConsProg;

type BpData = {
  buyers: BuyerRow[]; consignees: ConsRow[];
  ws_eq: WsEqRow[]; ws_neq: WsNeqRow[]; wos_eq: WosEqRow[]; wos_neq: WosNeqRow[];
  summary?: { declined_count?: number };
};
const EMPTY_BP: BpData = { buyers: [], consignees: [], ws_eq: [], ws_neq: [], wos_eq: [], wos_neq: [] };

const sumIco = (d: React.ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const SUM_ICO = {
  parties: sumIco(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  compliant: sumIco(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>),
  standard: sumIco(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><polyline points="9 15 11 17 15 13" /></>),
  shipments: sumIco(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>),
  signed: sumIco(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>),
  awaiting: sumIco(<><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>),
};
const pctOf = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

const HOME_COUNTRY = 'india';
const isDomesticCountry = (c: string) => (c || '').trim().toLowerCase() === HOME_COUNTRY;
const isDomesticBuyer = isDomesticCountry;
const hits = (q: string, vals: (string | null | undefined)[]) => !q || vals.some((v) => (v || '').toLowerCase().includes(q));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const hasShipmentId = (r: { shp?: string }) => !!r.shp && r.shp.trim() !== '' && r.shp.trim() !== '—';
const linkedCodes = (r: { cid: string; cids?: string[] }) => (r.cids && r.cids.length ? r.cids : (r.cid ? [r.cid] : []));

const HEAD_ICO = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
);

export default function ClmBuyerProfilePage() {
  const [clmTab, setClmTab] = useState<'party' | 'txn'>('party');
  const [bpaTab, setBpaTab] = useState<'buyer' | 'consignee'>('buyer');
  const [buyerScope, setBuyerScope] = useState<'international' | 'domestic'>('international');
  const [consScope, setConsScope] = useState<'international' | 'domestic'>('international');
  type CardFilter = 'all' | 'compliant' | 'kyc' | 'dd' | 'tl' | 'td' | 'agr';
  /* The KPI cards no longer filter the list - they are read-only figures, and a
     click that quietly narrowed the Customer / Consignee list (one row left,
     nothing saying why) read as data going missing. The filter stays at 'all';
     the switch below is kept so the list query is unchanged. */
  const [cardFilter, setCardFilter] = useState<CardFilter>('all');
  const matchCard = (r: { kyc: Prog; dd: Prog; tl: Prog; td: Prog; agr: Prog }): boolean => {
    switch (cardFilter) {
      case 'compliant': return r.kyc.d === r.kyc.t && r.dd.d === r.dd.t && r.tl.d === r.tl.t;
      case 'kyc': return r.kyc.d < r.kyc.t;
      case 'dd':  return r.dd.d < r.dd.t;
      case 'tl':  return r.tl.d < r.tl.t;
      case 'td':  return r.td.d < r.td.t;
      case 'agr': return r.agr.d < r.agr.t;
      default:    return true;
    }
  };
  const [txnScope, setTxnScope] = useState<'international' | 'domestic'>('international');
  const [wsSub, setWsSub] = useState<'eq' | 'neq'>('eq');
  const [neqParty, setNeqParty] = useState<'buyer' | 'consignee'>('buyer');
  const [sumCollapsed, setSumCollapsed] = useState(false);

  const [buyerPage, setBuyerPage] = useState(1);
  const [consPage, setConsPage] = useState(1);
  const [bpPerPage, setBpPerPage] = useState(PER_PAGE);
  const [consPerPage, setConsPerPage] = useState(PER_PAGE);
  const [txnPerPage, setTxnPerPage] = useState(PER_PAGE);
  const [buyerSearch, setBuyerSearch] = useState('');
  const [consSearch, setConsSearch] = useState('');
  const [txnSearch, setTxnSearch] = useState('');
  const [wsEqPage, setWsEqPage] = useState(1);
  const [wsNeqPage, setWsNeqPage] = useState(1);

  const [buyerVault, setBuyerVault] = useState<CustomerVaultTarget | null>(null);
  const [consVault, setConsVault]   = useState<ConsigneeVaultTarget | null>(null);
  const [buyerVaultTab, setBuyerVaultTab] = useState<VaultTab>('company-dd');
  const [consVaultTab, setConsVaultTab]   = useState<VaultTab>('company-dd');
  const [txnShip, setTxnShip] = useState<VaultShipmentScope | null>(null);
  const [mapCust, setMapCust] = useState<CustomerLite | null>(null);
  const [linkCons, setLinkCons] = useState<ConsigneeLite | null>(null);
  const mapWroteRef = useWritesWhileOpen(!!mapCust);
  const linkWroteRef = useWritesWhileOpen(!!linkCons);
  const [bpTick, setBpTick] = useState(0);

  const openBuyerVault = (r: BuyerRow, tab: VaultTab) => {
    if (!r.db_id) return;
    setTxnShip(null);
    setBuyerVaultTab(tab);
    setBuyerVault({
      id: r.id, db_id: r.db_id, company: r.name, segment: r.seg.join(', '), country: r.country,
      contact: r.contact ?? undefined,
      contactCity: r.city ?? undefined,
      type: r.type ?? undefined,
      risk: r.risk ?? undefined,
    });
  };
  const openConsVault = (r: ConsRow, tab: VaultTab) => {
    if (!r.db_id) return;
    setTxnShip(null);
    setConsVaultTab(tab);
    setConsVault({
      id: r.id, db_id: r.db_id, company: r.name, segment: r.seg, country: r.country, customerId: r.cid,
      contact: r.contact ?? undefined,
      contactCity: r.city ?? undefined,
      risk: r.risk ?? undefined,
    });
  };
  const openTxnBuyerVault = (custId?: number, custName?: string, country?: string) => {
    if (!custId) return;
    const row = bp.buyers.find((b) => b.db_id === custId);
    if (row) { openBuyerVault(row, 'company-dd'); return; }
    setBuyerVaultTab('company-dd');
    setBuyerVault({ id: '—', db_id: custId, company: custName || '—', segment: '', country: country || '' });
  };
  const openTxnConsVault = (consId?: number, consName?: string, country?: string) => {
    if (!consId) return;
    const row = bp.consignees.find((c) => c.db_id === consId);
    if (row) { openConsVault(row, 'company-dd'); return; }
    setConsVaultTab('company-dd');
    setConsVault({ id: '—', db_id: consId, company: consName || '—', segment: '', country: country || '', customerId: '' });
  };

  const buyerLink = {
    label: 'Mapped Consignees',
    count: (r: BuyerRow) => r.cn,
    tip: (r: BuyerRow, n: number) => {
      if (!n) return 'No consignees mapped';
      const names = consOfBuyer.get(r.id);
      return `${plural(n, 'consignee')} mapped — ${names?.length ? names.join(', ') : 'click to view'}`;
    },
    onClick: (r: BuyerRow) => { if (r.db_id) setMapCust({ id: r.id, db_id: r.db_id, company: r.name, country: r.country }); },
  };
  const linkedBuyers = (r: ConsRow) => linkedCodes(r)
    .map((code) => buyerByCode.get(code))
    .filter((b): b is BuyerRow => !!b);
  const consLink = {
    label: 'Linked Customers',
    count: (r: ConsRow) => linkedBuyers(r).length,
    tip: (r: ConsRow, n: number) => {
      if (!n) return 'No customers linked';
      return `${plural(n, 'customer')} linked — click to view: ${linkedBuyers(r).map((b) => b.name).join(', ')}`;
    },
    onClick: (r: ConsRow) => {
      if (!r.db_id) return;
      const customers = linkedBuyers(r).flatMap((b) => (b.db_id ? [{ id: b.db_id }] : []));
      setLinkCons({ id: r.id, db_id: r.db_id, company: r.name, country: r.country, customers });
    },
  };
  const consOrigin = (r: ConsRow): CpOrigin => {
    if (!r.same_as_customer) return { same: false };
    const m = bp.buyers.find((b) => b.id === r.cid);
    return { same: true, mirror: m ? { name: m.name, code: m.id, type: m.type } : (r.cid ? { name: '', code: r.cid } : null) };
  };

  const [bp, setBp] = useState<BpData>(EMPTY_BP);
  const [bpLoading, setBpLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setBpLoading(true);
    api.get('/clm/buyer-profile')
      .then((r) => { if (!cancelled) setBp((r.data?.data ?? EMPTY_BP) as BpData); })
      .catch(() => { if (!cancelled) setBp(EMPTY_BP); })
      .finally(() => { if (!cancelled) setBpLoading(false); });
    return () => { cancelled = true; };
  }, [bpTick]);
  const buyerByDb = useMemo(() => new Map(bp.buyers.map((b) => [b.db_id, b])), [bp.buyers]);
  const buyerByCode = useMemo(() => new Map(bp.buyers.map((b) => [b.id, b])), [bp.buyers]);
  const consByDb = useMemo(() => new Map(bp.consignees.map((c) => [c.db_id, c])), [bp.consignees]);
  const consOfBuyer = useMemo(() => {
    const m = new Map<string, string[]>();
    bp.consignees.filter((c) => !c.same_as_customer).forEach((c) => linkedCodes(c).forEach((code) => m.set(code, [...(m.get(code) ?? []), c.name])));
    return m;
  }, [bp.consignees]);
  const neqShip = useMemo(() => {
    const cust = new Map<number, number>();
    const cons = new Map<number, number>();
    bp.ws_neq.filter(hasShipmentId).forEach((r) => {
      if (r.custId) cust.set(r.custId, (cust.get(r.custId) ?? 0) + 1);
      if (r.consId) cons.set(r.consId, (cons.get(r.consId) ?? 0) + 1);
    });
    return { cust, cons };
  }, [bp.ws_neq]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shipTip = (ship: number, neq: number) => `${Math.max(0, ship - neq)} Customer = Consignee · ${neq} Customer ≠ Consignee`;
  const buyerShipTip = (r: BuyerRow) => shipTip(r.ship, (r.db_id && neqShip.cust.get(r.db_id)) || 0);
  const consShipTip = (r: ConsRow) => shipTip(r.ship, (r.db_id && neqShip.cons.get(r.db_id)) || 0);
  const bpBuyerData = bp.buyers;
  const bpConsData  = bp.consignees;
  const scopedBuyers = useMemo(
    () => bpBuyerData.filter((r) => buyerScope === 'domestic' ? isDomesticBuyer(r.country) : !isDomesticBuyer(r.country)),
    [bpBuyerData, buyerScope]);
  const scopedCons = useMemo(
    () => bpConsData.filter((r) => consScope === 'domestic' ? isDomesticCountry(r.country) : !isDomesticCountry(r.country)),
    [bpConsData, consScope]);
  const inTxnScope = (country?: string) => (txnScope === 'domestic') === isDomesticCountry(country || '');
  const wsEqData   = useMemo(() => bp.ws_eq.filter((r) => hasShipmentId(r) && inTxnScope(r.country)), [bp.ws_eq, txnScope]);   // eslint-disable-line react-hooks/exhaustive-deps
  const wsNeqData  = useMemo(() => bp.ws_neq.filter((r) => hasShipmentId(r)
    && inTxnScope(neqParty === 'consignee' ? consByDb.get(r.consId)?.country : r.country)), [bp.ws_neq, txnScope, neqParty, consByDb]);   // eslint-disable-line react-hooks/exhaustive-deps

  const txnQ = txnSearch.trim().toLowerCase();
  const txnMatch = (r: WsEqRow & { consignee?: string }): boolean => {
    const cu = r.custId ? buyerByDb.get(r.custId) : undefined;
    const cn = r.consId ? consByDb.get(r.consId) : undefined;
    return hits(txnQ, [r.shp, r.opp, r.customer, r.consignee, cu?.id, cn?.id, r.pi, r.reg, r.country, ...(cu?.seg ?? [])]);
  };
  const wsEqRows   = wsEqData.filter(txnMatch);
  const wsNeqRows  = wsNeqData.filter(txnMatch);

  const buyerScopeCounts = useMemo(() => {
    const dom = bpBuyerData.filter((r) => isDomesticBuyer(r.country)).length;
    return { domestic: dom, international: bpBuyerData.length - dom };
  }, [bpBuyerData]);
  const consScopeCounts = useMemo(() => {
    const dom = bpConsData.filter((r) => isDomesticCountry(r.country)).length;
    return { domestic: dom, international: bpConsData.length - dom };
  }, [bpConsData]);
  const buyerQ = buyerSearch.trim().toLowerCase();
  const buyerFiltered = useMemo(() => scopedBuyers.filter((r) =>
    matchCard(r) && hits(buyerQ, [r.id, r.name, r.type, r.state, r.city, r.country, r.contact, r.phone, r.email, ...r.seg])),
    [scopedBuyers, buyerQ, cardFilter]);   // eslint-disable-line react-hooks/exhaustive-deps
  const consQ = consSearch.trim().toLowerCase();
  const consFiltered = useMemo(() => scopedCons.filter((r) =>
    matchCard(r) && hits(consQ, [
      r.id, r.name, r.type, r.state, r.city, r.country, r.contact, r.phone, r.email, r.seg, r.same_as_customer ? 'same as customer' : 'independent',
      ...linkedBuyers(r).flatMap((b) => [b.name, b.id]),
    ])),
    [scopedCons, consQ, cardFilter, buyerByCode]);   // eslint-disable-line react-hooks/exhaustive-deps
  const buyerListTotal = buyerFiltered.length;
  const consListTotal = consFiltered.length;

  const buyerPageSafe = Math.min(buyerPage, Math.max(1, Math.ceil(buyerListTotal / bpPerPage)));
  const consPageSafe = Math.min(consPage, Math.max(1, Math.ceil(consListTotal / consPerPage)));
  const buyerSlice = buyerFiltered.slice((buyerPageSafe - 1) * bpPerPage, (buyerPageSafe - 1) * bpPerPage + bpPerPage);
  const consSlice = consFiltered.slice((consPageSafe - 1) * consPerPage, (consPageSafe - 1) * consPerPage + consPerPage);
  const wsEqPageSafe = Math.min(wsEqPage, Math.max(1, Math.ceil(wsEqRows.length / txnPerPage)));
  const wsNeqPageSafe = Math.min(wsNeqPage, Math.max(1, Math.ceil(wsNeqRows.length / txnPerPage)));
  const wsEqSlice = wsEqRows.slice((wsEqPageSafe - 1) * txnPerPage, (wsEqPageSafe - 1) * txnPerPage + txnPerPage);
  const wsNeqSlice = wsNeqRows.slice((wsNeqPageSafe - 1) * txnPerPage, (wsNeqPageSafe - 1) * txnPerPage + txnPerPage);
  const txnRows = wsSub === 'eq' ? wsEqRows : wsNeqRows;
  const txnPageSafe = wsSub === 'eq' ? wsEqPageSafe : wsNeqPageSafe;
  const txnSlice: (WsEqRow & { consignee?: string } & ConsProg)[] = wsSub === 'eq' ? wsEqSlice : wsNeqSlice;
  const setTxnPage = wsSub === 'eq' ? setWsEqPage : setWsNeqPage;
  const openTxnVault = (r: WsEqRow & { consignee?: string }) => {
    const neq = wsSub === 'neq';
    const side = neq && neqParty === 'consignee' ? 'consignee' : 'customer';
    if (side === 'consignee') openTxnConsVault(r.consId, r.consignee, r.country);
    else openTxnBuyerVault(r.custId, r.customer, r.country);
    const cons = r.consId ? consByDb.get(r.consId) : undefined;
    setTxnShip({
      shp: r.shp, opp: r.opp, domestic: txnScope === 'domestic', neq, side,
      customer: { name: r.customer, code: (r.custId && buyerByDb.get(r.custId)?.id) || '' },
      consignee: neq ? { name: r.consignee || cons?.name || '', code: cons?.id || '' } : undefined,
    });
  };

  const resetTxnPages = () => { setWsEqPage(1); setWsNeqPage(1); };
  const clearParty = () => { setBuyerSearch(''); setConsSearch(''); setBuyerPage(1); setConsPage(1); };
  const clearTxn = () => { setTxnSearch(''); resetTxnPages(); };
  const nav = (
    <ClmBuyerProfileNav
      view={clmTab} onView={(v) => { if (v === clmTab) return; setClmTab(v); clearParty(); clearTxn(); }} partyCount={bpBuyerData.length + bpConsData.length}
      party={bpaTab} onParty={(p) => { if (p === bpaTab) return; setBpaTab(p); setCardFilter('all'); clearParty(); }}
      partyCounts={{ buyer: bpBuyerData.length, consignee: bpConsData.length }}
      scope={bpaTab === 'buyer' ? buyerScope : consScope}
      onScope={(k) => { if (bpaTab === 'buyer') { setBuyerScope(k); setBuyerPage(1); } else { setConsScope(k); setConsPage(1); } }}
      scopeCounts={bpaTab === 'buyer' ? buyerScopeCounts : consScopeCounts}
      txnScope={txnScope} onTxnScope={(k) => { if (k === txnScope) return; setTxnScope(k); clearTxn(); }}
      rel={wsSub} onRel={(k) => { setWsSub(k); resetTxnPages(); }}
      side={neqParty} onSide={(k) => { setNeqParty(k); resetTxnPages(); }}
      search={clmTab === 'txn' ? txnSearch : bpaTab === 'buyer' ? buyerSearch : consSearch}
      onSearch={(q) => {
        if (clmTab === 'txn') { setTxnSearch(q); resetTxnPages(); }
        else if (bpaTab === 'buyer') { setBuyerSearch(q); setBuyerPage(1); }
        else { setConsSearch(q); setConsPage(1); }
      }}
    />
  );

  const summaryCards = useMemo<CpsCard[]>(() => {
    const parties = [...bp.buyers, ...bp.consignees];
    const compliant = parties.filter((r) => (r.compliance_status ? r.compliance_status === 'Compliant' : r.kyc.d >= r.kyc.t && r.dd.d >= r.dd.t && r.tl.d >= r.tl.t)).length;
    const nonCompliant = parties.length - compliant;
    const std = parties.reduce((a, r) => ({ d: a.d + r.kyc.d + r.dd.d + r.tl.d, t: a.t + r.kyc.t + r.dd.t + r.tl.t }), { d: 0, t: 0 });
    const shipments = [...bp.ws_eq, ...bp.ws_neq].filter(hasShipmentId);
    const fullySigned = shipments.filter((r) => r.td.d >= r.td.t && r.agr.d >= r.agr.t).length;
    const domShip = shipments.filter((r) => isDomesticCountry(r.country || '')).length;
    const td = shipments.reduce((a, r) => ({ d: a.d + r.td.d, t: a.t + r.td.t }), { d: 0, t: 0 });
    const agr = shipments.reduce((a, r) => ({ d: a.d + r.agr.d, t: a.t + r.agr.t }), { d: 0, t: 0 });
    const docs = td.t + agr.t;
    const signed = td.d + agr.d;
    const awaiting = docs - signed;
    const declined = Math.min(awaiting, bp.summary?.declined_count ?? 0);
    return [
      { tone: 'blue', icon: SUM_ICO.parties, label: 'Total Parties', value: parties.length, caption: 'All registered parties', pct: parties.length ? 100 : 0,
        split: [{ value: bp.buyers.length, label: 'customers' }, { value: bp.consignees.length, label: 'consignees' }] },
      { tone: 'green', icon: SUM_ICO.compliant, label: 'Compliant Parties', value: compliant, caption: `${compliant.toLocaleString()} of ${parties.length.toLocaleString()} parties`, pct: pctOf(compliant, parties.length),
        status: nonCompliant ? `${nonCompliant.toLocaleString()} non-compliant` : 'All compliant' },
      { tone: 'teal', icon: SUM_ICO.standard, label: 'Standard Documents', value: std.d, caption: `${std.d.toLocaleString()} of ${std.t.toLocaleString()} documents`, pct: pctOf(std.d, std.t),
        split: [{ value: std.d, label: 'verified' }, { value: std.t - std.d, label: 'pending', red: std.t > std.d }] },
      { tone: 'violet', icon: SUM_ICO.shipments, label: 'Total Shipments', value: shipments.length, caption: `${fullySigned.toLocaleString()} of ${shipments.length.toLocaleString()} fully signed`, pct: pctOf(fullySigned, shipments.length),
        split: [{ value: shipments.length - domShip, label: 'international' }, { value: domShip, label: 'domestic' }] },
      { tone: 'amber', icon: SUM_ICO.signed, label: 'Signed Documents', value: signed, caption: `${signed.toLocaleString()} of ${docs.toLocaleString()} documents`, pct: pctOf(signed, docs),
        split: [{ value: `${td.d.toLocaleString()}/${td.t.toLocaleString()}`, label: 'trade docs' }, { value: `${agr.d.toLocaleString()}/${agr.t.toLocaleString()}`, label: 'agreements' }] },
      { tone: 'red', icon: SUM_ICO.awaiting, label: 'Awaiting Signature', value: awaiting, caption: `${awaiting.toLocaleString()} of ${docs.toLocaleString()} documents`, pct: pctOf(awaiting, docs),
        split: [{ value: awaiting - declined, label: 'pending / sent' }, { value: declined, label: 'declined', red: true }] },
    ];
  }, [bp]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <MasterPage className="ccp-page">
      <MasterHeader
        icon={HEAD_ICO}
        title="Customer Profile"
        subtitle="Track the end-to-end legal status of every customer & consignee — standard documents, case-to-case trade documents and agreements in one profile."
      />

      <ClmProfileSummary
        label="Customer Profile"
        title="Customer Profile Summary"
        sub="Live legal status of every customer & consignee — compliance, standard documents, shipments and signing progress."
        cards={summaryCards}
        collapsed={sumCollapsed}
        onToggle={() => setSumCollapsed((c) => !c)}
      />

      {clmTab === 'txn' && (
        <MasterPanel>
          {nav}
          <MasterScrollArea>
            <ClmTxnTable rows={txnSlice} start={(txnPageSafe - 1) * txnPerPage} loading={bpLoading} pageSize={txnPerPage} scope={txnScope}
              rel={wsSub} side={neqParty} searching={!!txnSearch.trim()}
              customerOf={(id) => buyerByDb.get(id)} consigneeOf={(id) => consByDb.get(id)} onVault={openTxnVault} />
          </MasterScrollArea>
          <TableFooter unit={txnRows.length === 1 ? 'shipment' : 'shipments'} total={txnRows.length} page={txnPageSafe} pageSize={txnPerPage}
            onPage={setTxnPage} onPageSize={(n) => { setTxnPerPage(n); resetTxnPages(); }} loading={bpLoading && txnRows.length === 0} />
        </MasterPanel>
      )}

      {clmTab === 'party' && bpaTab === 'buyer' && (
        <MasterPanel>
          {nav}
          <MasterScrollArea>
            <ClmPartyTable noun="Customer" rows={buyerSlice} start={(buyerPageSafe - 1) * bpPerPage} loading={bpLoading} pageSize={bpPerPage} scope={buyerScope}
              searching={!!buyerSearch.trim()} link={buyerLink} shipTip={buyerShipTip} onVault={(r) => openBuyerVault(r, 'company-dd')} />
          </MasterScrollArea>
          <TableFooter unit={buyerListTotal === 1 ? 'customer' : 'customers'} total={buyerListTotal} page={buyerPageSafe} pageSize={bpPerPage}
            onPage={setBuyerPage} onPageSize={(n) => { setBpPerPage(n); setBuyerPage(1); }} loading={bpLoading && buyerListTotal === 0} />
        </MasterPanel>
      )}

      {clmTab === 'party' && bpaTab === 'consignee' && (
        <MasterPanel>
          {nav}
          <MasterScrollArea>
            <ClmPartyTable noun="Consignee" rows={consSlice} start={(consPageSafe - 1) * consPerPage} loading={bpLoading} pageSize={consPerPage} scope={consScope}
              searching={!!consSearch.trim()} link={consLink} shipTip={consShipTip} origin={consOrigin} onVault={(r) => openConsVault(r, 'company-dd')} />
          </MasterScrollArea>
          <TableFooter unit={consListTotal === 1 ? 'consignee' : 'consignees'} total={consListTotal} page={consPageSafe} pageSize={consPerPage}
            onPage={setConsPage} onPageSize={(n) => { setConsPerPage(n); setConsPage(1); }} loading={bpLoading && consListTotal === 0} />
        </MasterPanel>
      )}

      <CustomerEvidenceVaultModal open={!!buyerVault} customer={buyerVault} initialTab={buyerVaultTab} shipment={txnShip} onClose={() => { setBuyerVault(null); setTxnShip(null); }} />
      <ConsigneeEvidenceVaultModal open={!!consVault} consignee={consVault} initialTab={consVaultTab} shipment={txnShip} onClose={() => { setConsVault(null); setTxnShip(null); }} />

      {mapCust && (
        <CustomerConsigneesModal open customer={mapCust}
          onClose={() => { setMapCust(null); if (mapWroteRef.current) setBpTick((t) => t + 1); }} />
      )}

      {linkCons && (
        <ConsigneeCustomersModal open consignee={linkCons}
          onClose={() => { setLinkCons(null); if (linkWroteRef.current) setBpTick((t) => t + 1); }} />
      )}
    </MasterPage>
  );
}
