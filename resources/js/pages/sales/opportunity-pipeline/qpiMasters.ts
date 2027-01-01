import { productPickExtras } from '../../p2p/p2p-master-management/supplier-management/supplier-map-kit';
import { useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import { formatDmy } from '../../../utils/formatDmy';
import { formatProductCode } from '../../../utils/formatProductCode';
import { DEFAULT_HOME_STATE_CODE, type QpiInitialOpp } from './qpiFormModel';

export type MasterOpt = {
  value: string;
  label: string;
  sub?: string;
  id?: number;
  badge?: { text: string; tone?: 'green' | 'red' | 'gray' | 'violet'; title?: string };
  disabled?: boolean;
  disabledReason?: string;
};

export function displayProductLabel(rawLabel: string): string {
  const [code, ...rest] = rawLabel.split(' – ');
  return rest.length ? `${formatProductCode(code)} – ${rest.join(' – ')}` : rawLabel;
}

export function splitSegmentNames(raw: string | null | undefined): string[] {
  return typeof raw === 'string'
    ? raw.split(',').map(s => s.trim()).filter(Boolean)
    : [];
}

export function partyScopeBadge(country: string | null | undefined): MasterOpt['badge'] {
  const c = (country ?? '').trim();
  if (!c) return undefined;
  return c === 'India'
    ? { text: 'Domestic', tone: 'green', title: 'India — use with a Domestic document' }
    : { text: 'International', tone: 'violet', title: `${c} — use with an International document` };
}
export type LeadRow = {
  leadId:          number;
  opp_code:        string;
  sender_company:  string;
  sender_country:  string;
  date:            string;
  customerDbId:    number | null;
  consigneeDbId:   number | null;
  currency:        string | null;
};
export type CustomerRow = {
  dbId:      number;
  segmentIds?: number[];
  code:      string;
  company:   string;
  country:   string;
  state:     string;
  currency:  string | null;
  stateCode: string;
  gstNumber: string;
  segment:   string | null;
  type:      string;
  contact:   string;
};
export type ConsigneeRow = {
  dbId:          number;
  code:          string;
  company:       string;
  customerDbId:  number | null;
  customerDbIds: number[];
  country:       string;
  state:         string;
  type:          string;
  contact:       string;
  sameAsCustomer: boolean;
  sourceCode:    string;
};
type BankRow = {
  dbId:   number;
  label:  string;
};
export type ProductMasterRow = {
  dbId:    number;
  code:    string;
  name:    string;
  hsn:     string | null;
  rate:    number;
  taxPct:  number;
  segment: string | null;
  segmentId?: number | null;
  segmentReg?: string | null;
  uom:     string | null;
  genericName?: string;
  imageUrl?: string;
  active?: boolean;
};
export type LoadedMasters = {
  currencies:       MasterOpt[];
  incoterms:        MasterOpt[];
  ports:            MasterOpt[];
  /** Ports of Discharge master, active only (Quotation / PI and Create Shipment ID). */
  dischargePorts:   MasterOpt[];
  countries:        MasterOpt[];
  banks:            MasterOpt[];
  opportunities:    MasterOpt[];
  products:         MasterOpt[];
  homeStateCode:    string;
  opportunitiesRaw: LeadRow[];
  customersRaw:     CustomerRow[];
  consigneesRaw:    ConsigneeRow[];
  banksRaw:         BankRow[];
  productsRaw:      ProductMasterRow[];
  loading:          boolean;
};

const QPI_MASTERS_CACHE_TTL_MS = 5 * 60 * 1000;
let qpiMastersCache: {
  data:     LoadedMasters;
  branchId: string;
  loadedAt: number;
} | null = null;
let qpiMastersInFlight: Promise<LoadedMasters> | null = null;

export function prewarmQpiMasters(): void {
  const branch = currentBranchKey();
  if (
    qpiMastersCache
    && qpiMastersCache.branchId === branch
    && Date.now() - qpiMastersCache.loadedAt < QPI_MASTERS_CACHE_TTL_MS
  ) return;
  if (qpiMastersInFlight) return;
  void loadQpiMasters(branch).catch(() => {});
}

function loadQpiMasters(branch: string): Promise<LoadedMasters> {
  if (qpiMastersInFlight) return qpiMastersInFlight;
  const grab = (url: string) => api
    .get(url)
    .then(r => (r.data ?? {}) as Record<string, unknown>)
    .catch(() => ({} as Record<string, unknown>));

  qpiMastersInFlight = Promise
    .all([grab('/sales/qpi/master-bundle'), grab('/sales/qpi/geo-bundle')])
    .then(([bundle, geo]): LoadedMasters => {
      const b = { ...bundle, ...geo };
      const pick = <T,>(key: string, fallback: T) => ({ data: (b[key] ?? fallback) as T });
      const list  = <T,>(key: string) => pick<T[]>(key, [] as T[]);
      const paged = (key: string) => pick<{ data: unknown[] }>(key, { data: [] });

      const next = shapeQpiMasters(
        list('currencies'),
        list('incoterms'),
        list('port_of_loading'),
        list('countries'),
        paged('customers'),
        paged('consignees'),
        list('bank_accounts'),
        paged('leads'),
        paged('products'),
        pick('gst_home_state', {}),
        list('port_of_discharge'),
      );
      qpiMastersCache    = { data: next, branchId: branch, loadedAt: Date.now() };
      qpiMastersInFlight = null;
      return next;
    })
    .catch((err): never => {
      qpiMastersInFlight = null;
      throw err;
    });
  return qpiMastersInFlight;
}

function shapeQpiMasters(
  cur: any, inco: any, port: any, ctry: any,
  cust: any, cons: any, bank: any, lead: any,
  prod: any, home?: any, dport?: any,
): LoadedMasters {
  const arr = (x: any) => Array.isArray(x?.data?.data) ? x.data.data : (Array.isArray(x?.data) ? x.data : []);
  const optByCode = (rows: any[], codeKey = 'code', nameKey = 'name', subKey?: string) =>
    rows.map((r: any) => {
      const code = r[codeKey] ?? '';
      const name = r[nameKey] ?? r.full_name ?? r.title ?? '';
      const label = code && name ? `${code} – ${name}` : (name || code || '');
      const sub = subKey ? String(r[subKey] ?? '').trim() : '';
      return sub ? { value: label, label, sub } : { value: label, label };
    }).filter(o => o.label);
  const INCO_CODE_MAP: Record<string, string> = { EXW: 'EXW', FOB: 'FOB', CIF: 'CIF', CFR: 'C&F', CNF: 'C&F', 'C&F': 'C&F' };
  const INCO_ORDER = ['FOB', 'EXW', 'CIF', 'C&F'];
  const incoSeen = new Set<string>();
  const incoOpts: MasterOpt[] = arr(inco)
    .map((r: any) => {
      const code = INCO_CODE_MAP[String(r.code ?? '').trim().toUpperCase()];
      if (!code || incoSeen.has(code)) return null;
      incoSeen.add(code);
      const name = String(r.full_name ?? r.name ?? '').trim();
      const label = name ? `${code} – ${name}` : code;
      return { id: Number(r.id), value: label, label };
    })
    .filter(Boolean)
    .sort((a: any, b: any) =>
      INCO_ORDER.indexOf(String(a.label).split(/\s|–/)[0]) - INCO_ORDER.indexOf(String(b.label).split(/\s|–/)[0]));

  const customerRows = arr(cust);
  const consigneeRows = arr(cons);
  const bankRows = arr(bank);
  const leadRows = arr(lead);
  const productRows = arr(prod);

  const productOptList: MasterOpt[] = [];
  const productRawList: ProductMasterRow[] = [];
  productRows.forEach((r: any) => {
    const dbId = Number(r.id ?? 0);
    if (!dbId) return;
    const code = String(r.product_code ?? r.code ?? `P-${String(dbId).padStart(2, '0')}`);
    const name = r.name ?? '';
    if (!name) return;
    const label = `${code} – ${name}`;
    productOptList.push({ value: label, label: displayProductLabel(label) });
    const gstPct = Number(
      r.gstPercentage?.percentage
      ?? r.gst_percentage?.percentage
      ?? r.gst_percentage
      ?? (Number(r.base_price) > 0 ? (Number(r.gst_amount) / Number(r.base_price)) * 100 : 0)
    );
    productRawList.push({
      dbId, code, name,
      hsn:    r.hsn?.hsn_code ?? null,
      rate:   Number(r.base_price ?? 0),
      taxPct: isFinite(gstPct) ? Number(gstPct.toFixed(2)) : 0,
      segment: (r.segment?.name ?? '').trim() || null,
      segmentId: r.segment_id ?? r.segment?.id ?? null,
      segmentReg: r.segment?.regulatory_status ?? null,
      uom: r.uom?.short_code ?? r.uom?.title ?? null,
      ...productPickExtras(r),
    });
  });

  const bankOptList: MasterOpt[] = [];
  const bankRawList: BankRow[]   = [];
  bankRows.forEach((r: any) => {
    const dbId = Number(r.id ?? 0);
    if (!dbId) return;
    const name = r.bank_name ?? r.name ?? '';
    const holder = r.account_holder ?? '';
    const label = holder ? `${name} (${holder})` : name;
    if (!label) return;
    bankOptList.push({ value: label, label });
    bankRawList.push({ dbId, label });
  });

  const customersRaw: CustomerRow[] = [];
  customerRows.forEach((r: any) => {
    const dbId = Number(r.db_id ?? r.id ?? 0);
    if (!dbId) return;
    const code = String(r.id ?? r.customer_code ?? `C-${String(dbId).padStart(3, '0')}`);
    const co   = r.company ?? r.company_name ?? r.name ?? '';
    if (!co) return;
    const country = r.country ?? r.country_iso ?? '';
    customersRaw.push({
      dbId, code, company: co,
      country,
      state: r.state ?? '',
      currency: r.currency ?? r.default_currency ?? null,
      stateCode: String(r.stateCode ?? r.state_code ?? ''),
      gstNumber: String(r.gstNumber ?? r.gst_number ?? ''),
      segment:   (r.segment ?? '').trim() || null,
      type:      String(r.type ?? ''),
      contact:   String(r.contact ?? ''),
      segmentIds: Array.isArray(r.segment_ids) ? r.segment_ids.map(Number).filter(Boolean) : [],
    });
  });
  const consigneesRaw: ConsigneeRow[] = [];
  consigneeRows.forEach((r: any) => {
    const dbId = Number(r.db_id ?? r.id ?? 0);
    if (!dbId) return;
    const code = String(r.id ?? r.consignee_code ?? `CN-${String(dbId).padStart(3, '0')}`);
    const co   = r.company ?? r.company_name ?? r.name ?? '';
    if (!co) return;
    const mappedIds: number[] = Array.isArray(r.customer_ids)
      ? r.customer_ids.map((v: any) => Number(v)).filter((n: number) => Number.isFinite(n) && n > 0)
      : [];
    const primaryId = r.customer_id != null ? Number(r.customer_id) : null;
    if (primaryId && !mappedIds.includes(primaryId)) mappedIds.push(primaryId);
    consigneesRaw.push({
      dbId, code, company: co,
      customerDbId: primaryId,
      customerDbIds: mappedIds,
      country: r.country ?? '',
      state: r.state ?? '',
      type: String(r.type ?? ''),
      contact: String(r.contact ?? ''),
      sameAsCustomer: !!r.same_as_customer,
      sourceCode: String(r.customer_code ?? ''),
    });
  });
  const opportunityOpts: MasterOpt[] = [];
  const opportunitiesRaw: LeadRow[] = [];
  leadRows.forEach((r: any) => {
    const code = r.opp_code ?? r.opp_id ?? (r.id ? `OPP-${String(r.id).padStart(4, '0')}` : '');
    const who  = (
      r.customer?.company_name
      || r.customer_company_name
      || r.sender_company
      || r.sender_name
      || r.company
      || ''
    ).toString();
    const label = code && who ? `${code} – ${who}` : (code || who || '');
    if (!label) return;
    opportunityOpts.push({ value: label, label });
    const dateSrc = r.query_time ?? r.created_at;
    opportunitiesRaw.push({
      leadId:         Number(r.id ?? 0),
      opp_code:       code,
      sender_company: who,
      sender_country: r.sender_country_iso ?? r.sender_country ?? '',
      date:           dateSrc ? formatDmy(dateSrc) : '',
      customerDbId:   r.customer_id != null ? Number(r.customer_id)
                      : (r.customer?.id != null ? Number(r.customer.id) : null),
      consigneeDbId:  r.consignee_id != null ? Number(r.consignee_id)
                      : (r.consignee?.id != null ? Number(r.consignee.id) : null),
      currency:       r.currency ?? r.quote_currency ?? null,
    });
  });
  return {
    currencies: optByCode(arr(cur)),
    incoterms:  incoOpts,
    // Only active ports are offered; a port already on the record stays selectable (withCurrent in the forms).
    ports:         optByCode(arr(port).filter((r: any) => String(r?.status ?? 'Active').toLowerCase() === 'active'), 'code', 'name', 'address'),
    dischargePorts: optByCode(arr(dport).filter((r: any) => String(r?.status ?? 'Active').toLowerCase() === 'active'), 'code', 'name', 'address'),
    countries:  arr(ctry).map((r: any) => ({ value: r.name ?? '', label: r.name ?? '' })).filter((o: MasterOpt) => o.label),
    banks:      bankOptList,
    banksRaw:   bankRawList,
    products:   productOptList,
    productsRaw: productRawList,
    homeStateCode: String(home?.data?.data?.state_code ?? '') || DEFAULT_HOME_STATE_CODE,
    opportunities:    opportunityOpts,
    opportunitiesRaw,
    customersRaw,
    consigneesRaw,
    loading: false,
  };
}

function currentBranchKey(): string {
  try {
    const userRaw = localStorage.getItem('cbc_user');
    const user    = userRaw ? JSON.parse(userRaw) : null;
    if (!user?.id) return 'anon';
    const b = localStorage.getItem(`cbc_selected_branch_id_${user.id}`);
    return `${user.id}:${b ?? 'all'}`;
  } catch { return 'anon'; }
}

export function useQpiMasters(open: boolean): LoadedMasters {
  const [state, setState] = useState<LoadedMasters>(() => {
    const branch = currentBranchKey();
    if (
      qpiMastersCache
      && qpiMastersCache.branchId === branch
      && Date.now() - qpiMastersCache.loadedAt < QPI_MASTERS_CACHE_TTL_MS
    ) return qpiMastersCache.data;
    return {
      currencies: [], incoterms: [], ports: [], dischargePorts: [], countries: [],
      banks: [], opportunities: [],
      products: [],
      homeStateCode: DEFAULT_HOME_STATE_CODE,
      opportunitiesRaw: [], customersRaw: [], consigneesRaw: [],
      banksRaw: [], productsRaw: [],
      loading: false,
    };
  });
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const branch = currentBranchKey();

    if (
      qpiMastersCache
      && qpiMastersCache.branchId === branch
      && Date.now() - qpiMastersCache.loadedAt < QPI_MASTERS_CACHE_TTL_MS
    ) {
      setState(qpiMastersCache.data);
      if (!qpiMastersInFlight) {
        loadQpiMasters(branch).then(d => { if (!cancelled) setState(d); }).catch(() => {});
      }
      return () => { cancelled = true; };
    }

    if (qpiMastersInFlight) {
      setState(s => ({ ...s, loading: true }));
      qpiMastersInFlight.then(d => { if (!cancelled) setState(d); }).catch(() => {});
      return () => { cancelled = true; };
    }

    setState(s => ({ ...s, loading: true }));
    loadQpiMasters(branch)
      .then(d => { if (!cancelled) setState(d); })
      .catch(() => { if (!cancelled) setState(s => ({ ...s, loading: false })); });
    return () => { cancelled = true; };
  }, [open]);
  return state;
}

export function useFrozenConsigneeId(
  leadConsigneeId: number | null | undefined,
  initialOpp: QpiInitialOpp | undefined,
  oppId: number | null,
  masters: LoadedMasters,
): number | null {
  return useMemo(() => {
    if (leadConsigneeId)          return leadConsigneeId;
    if (initialOpp?.consigneeId)  return initialOpp.consigneeId;
    if (!oppId)                   return null;
    return masters.opportunitiesRaw.find(o => o.leadId === oppId)?.consigneeDbId ?? null;
  }, [leadConsigneeId, initialOpp?.consigneeId, oppId, masters.opportunitiesRaw]);
}
