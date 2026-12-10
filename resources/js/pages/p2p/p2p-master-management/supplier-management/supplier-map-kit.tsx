/* Supplier map kit: the pieces the Add / Edit Supplier wizard and the Map Product / Map Service
   popups both use - mapping types and pricing maths, the map popup frames and sections, the
   product / service pickers and the form field wrappers. Moved out of AddVendorModal.tsx as is. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterField, MasterSelectField, MasterPopupTableBox,
  MasterPopupEmpty, MasterPopupNote, MasterTable, MasterPager, MkSr, MkDash, MkPill, MkTag, MkId, MkActions, MkAction,
  MkStack, MkBadge,
} from '../../../../components/master-kit';
import { segmentLabel } from '../../../../components/ui/SegmentBadge';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import './supplier-map.css'; // the map cells' own classes (UOM, service type)
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { formatProductCode } from '../../../../utils/formatProductCode';
import type { ServiceBucket } from './serviceMapping';
import { SVC_ICONS } from '../service-management/serviceIcons';
import { lazyPage } from '../../../../utils/lazyPage';

export const AddProductModal = lazyPage(() => import('../product-management/AddProductModal'));

export type ProductMappingRow = {
  id: string;
  productId: number | null;
  productCode: string;
  productName: string;
  hsnSacCode: string;
  segment: string;
  segmentReg?: string | null;
  batchSerialLot: string;
  purchasePrice: number;
  gstPercentage: number;
  gstAmount: number;
  totalAmount: number;
  /* Product details the Map Products table shows (Figma sfMapProdCard). Read from the
     product-mappings API under the Product API's own field names; empty until it sends them. */
  genericName?: string;
  imageUrl?: string;
  hazardous?: boolean | null;
  hazardClass?: string;
  uom?: string;
  segmentCode?: string;
  /* The mapping's currency (an international supplier's, else INR) and its INR equivalent. */
  currency?: string;
  inr?: number;
};

export type ProductMappingDraft = {
  productId: string; productCode: string; productName: string;
  hsnSacCode: string; segment: string; batchSerialLot: string;
  purchasePrice: string; gstPercentage: string; gstAmount: string; totalAmount: string;
};

export const EMPTY_MAPPING_DRAFT: ProductMappingDraft = {
  productId: '', productCode: '', productName: '', hsnSacCode: '', segment: '',
  batchSerialLot: '', purchasePrice: '', gstPercentage: '', gstAmount: '', totalAmount: '',
};

export function recomputeMappingTotals(draft: ProductMappingDraft): ProductMappingDraft {
  const price = parseFloat(draft.purchasePrice);
  const pct   = parseFloat(draft.gstPercentage);
  if (!isFinite(price) || price < 0) return { ...draft, gstAmount: '', totalAmount: '' };
  const safePct = isFinite(pct) ? pct : 0;
  const gstAmt  = +(price * (safePct / 100)).toFixed(2);
  const total   = +(price + gstAmt).toFixed(2);
  return { ...draft, gstAmount: gstAmt.toFixed(2), totalAmount: total.toFixed(2) };
}

export type ProductMappingOpt = {
  value: string; label: string; code: string; name: string;
  hsn: string; segment: string; segmentId: number | null; segmentName?: string; segmentReg?: string | null;
  basePrice: string; gstPercentage: string;
  /* Shown in the Map Product picker rows (Figma sfPmItem). */
  genericName?: string; imageUrl?: string; active?: boolean;
  /* GET mappable-products: false when the server would refuse the mapping (a domestic supplier and a
     product with no GST rate), with the reason to show. */
  canMap?: boolean; cannotMapReason?: string;
};

/** The product-list (lite) fields the Map Product picker shows; both product fetches use this. */
export type ProductPickFields = { generic_name?: string | null; primary_image_url?: string | null; primary_image?: string | null; status?: string | null };
export const productPickExtras = (r: ProductPickFields) => ({
  genericName: r.generic_name ?? '',
  imageUrl: r.primary_image_url || resolveFileUrl(r.primary_image),
  active: r.status == null ? undefined : String(r.status).toLowerCase() === 'active',
});

/** An international supplier's pricing (GET mappable-products meta): its currency and default INR rate. The
    server prices the mapping in that currency with no GST, so the Map form shows the same. */
export type MappingPricing = { currency: string; rate: number | null };

/** The Map Product picker: the products this supplier may map (GET /vendors/{id}/mappable-products - in its
    saved segments, not mapped yet; the server decides). One call: each row carries its thumbnail, generic
    name, base price, the segment's regulatory level and whether it can be mapped. */
export async function loadMappableProducts(vendorId: number): Promise<{ opts: ProductMappingOpt[]; pricing: MappingPricing | null }> {
  type Mappable = {
    product_id: number; product_code?: string | null; product_name?: string | null; hsn_sac_code?: string | null;
    segment_id?: number | null; segment?: string | null; segment_regulatory_status?: string | null;
    gst_percentage?: number | string | null; base_price?: number | string | null;
    can_map?: boolean; cannot_map_reason?: string | null;
  } & ProductPickFields;
  const mappable = await api.get<{ data?: Mappable[]; meta?: { origin?: string | null; currency?: string | null; default_exchange_rate?: number | string | null } }>(
    `/vendors/${vendorId}/mappable-products`, { params: { limit: 200 } });
  const meta = mappable.data?.meta;
  const rate = Number(meta?.default_exchange_rate);
  const pricing: MappingPricing | null = meta?.origin === 'international' && meta.currency && meta.currency !== 'INR'
    ? { currency: meta.currency, rate: Number.isFinite(rate) && rate > 0 ? rate : null }
    : null;
  const opts = (mappable.data?.data ?? []).map(r => {
    const reg = r.segment_regulatory_status ?? null;
    return {
      value:     String(r.product_id),
      label:     `${formatProductCode(r.product_code ?? '') || (r.product_code ?? '')} — ${r.product_name ?? ''}`.replace(/^ — /, ''),
      code:      r.product_code ?? '',
      name:      r.product_name ?? '',
      hsn:       r.hsn_sac_code ?? '',
      segment:   segmentLabel(r.segment ?? '', reg ?? undefined),
      segmentName: r.segment ?? '',
      segmentReg:  reg,
      segmentId: r.segment_id ?? null,
      basePrice:     r.base_price != null ? String(r.base_price) : '',
      gstPercentage: r.gst_percentage != null ? String(r.gst_percentage) : '',
      ...productPickExtras(r),
      canMap: r.can_map,
      cannotMapReason: r.cannot_map_reason ?? undefined,
    };
  });
  return { opts, pricing };
}

export const squashType = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** One wizard field on the kit MasterField: label, "*", the "+" quick-add (`addNew`), hint, badge, error. */
export function Field(props: {
  label: string;
  required?: boolean;
  addNew?: boolean;
  addLoading?: boolean;
  onAdd?: () => void;
  error?: string;
  hint?: string;
  badge?: string;
  children: ReactNode;
}) {
  const { addNew, onAdd, ...rest } = props;
  return <MasterField {...rest} onAdd={addNew && onAdd ? onAdd : undefined} />;
}

export type SelectOptBadge = { text: string; tone?: 'green' | 'red' | 'gray' | 'violet'; title?: string };

export function SelectInput(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  options: Array<string | { value: string; label: string; badges?: SelectOptBadge[] }>;
  disabled?: boolean;
  emptyText?: string;
}) {
  const normalized = props.options.map(o => typeof o === 'string' ? { value: o, label: o } : o);
  return (
    <MasterSelectField
      value={props.value}
      options={normalized}
      placeholder={props.placeholder ?? 'Select'}
      onChange={props.onChange}
      disabled={props.disabled}
      emptyText={props.emptyText}
    />
  );
}

export const MAPPED_PAGE_SIZE = 3;

export function useMappedProductsPaging(rows: ProductMappingRow[] | null, pageSize: number = MAPPED_PAGE_SIZE) {
  const [search, setSearchRaw] = useState('');
  const [page, setPage] = useState(1);
  const setSearch = (v: string) => { setSearchRaw(v); setPage(1); };

  const haystacks = useMemo(() => {
    const amounts = (n: number) => Number.isFinite(n) ? [String(n), n.toFixed(2), INR_FMT.format(n), inrAmt(n)] : [];
    return (rows ?? []).map(r => [
      r.productName, r.productCode, formatProductCode(r.productCode), r.hsnSacCode, r.segment,
      ...amounts(r.purchasePrice), ...amounts(r.gstAmount), ...amounts(r.totalAmount),
      `${Number(r.gstPercentage)}%`,
    ].map(v => String(v ?? '').toLowerCase()).join('\u0001'));
  }, [rows]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter((_, i) => !q || haystacks[i].includes(q));
  }, [rows, haystacks, search]);

  const prevLen = useRef<number | null>(rows ? rows.length : null);
  useEffect(() => {
    const len = rows ? rows.length : null;
    if (len !== null && prevLen.current !== null && len > prevLen.current) {
      setSearchRaw('');
      setPage(Math.ceil(len / pageSize));
    }
    prevLen.current = len;
  }, [rows]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pages);
  const start = (safePage - 1) * pageSize;
  return {
    search, setSearch, filtered, start, setPage, pageSize,
    page: safePage,
    pageRows: filtered.slice(start, start + pageSize),
  };
}

export type Setter<T> = (v: T) => void;

export const auto = (value: string, placeholder: string, title?: string) => (
  <div className="avm-auto" title={title}>
    <i className="ri-lock-line avm-auto-lock" aria-hidden />
    <input className="avm-input avm-auto-input" value={value} readOnly tabIndex={-1} placeholder={placeholder} />
    <span className="avm-auto-pill">Auto</span>
  </div>
);

export type ServiceListRow = {
  id: number; code: string; name: string; category?: string | null; hsn_code?: string | null;
  gst_percentage?: number | null; status?: string;
  segment?: string | null; uom?: string | null; service_type?: ServiceBucket['serviceType'] | null;
  segment_code?: string | null; segment_regulatory_status?: string | null; tds_percentage?: number | string | null;
};
export type ServiceMappingApiRow = {
  id: number; service_id: number; service_code?: string | null; service_name?: string | null;
  category?: string | null; origin?: 'domestic' | 'international' | null; currency?: string | null;
  price: number | string; exchange_rate?: number | string | null; gst_percentage?: number | string | null;
  gst_amount?: number | string | null; total_amount?: number | string | null; inr_amount?: number | string | null;
  remarks?: string | null; status?: string | null; service_type?: ServiceBucket['serviceType'] | null;
  /* The service's own SAC / segment / UOM (the service catalogue's fields). */
  hsn_code?: string | null; segment?: string | null; uom?: string | null;
  segment_code?: string | null; segment_regulatory_status?: string | null; tds_percentage?: number | string | null;
};
export type MappedServiceRow = {
  mapId: number;
  serviceId: number; code: string; name: string; hsn: string;
  origin: 'domestic' | 'international';
  currency: string; price: number; exchangeRate: number | null;
  gstPercentage: number; gstAmount: number; total: number; inr: number; remarks: string;
  /* From the service catalog, for the Map Services table (Figma sfMapSvcCard). */
  category: string; segment: string; uom: string; serviceType: ServiceBucket['serviceType'] | null;
  /* Segment code + regulatory status and TDS % (Figma row), when the API sends them. */
  segmentCode: string; segmentReg: string | null; tds: number | null;
};
export type CurrencyOpt = { code: string; name?: string; exchange_rate?: string | number | null };

export const SERVICE_BUCKET_LABEL: Record<ServiceBucket['serviceType'], string> = {
  soft_digital: 'Soft / Digital Services',
  self_consumable: 'Self-Consumable Services',
  other_operational: 'Other Operational Services',
};
export const money = (n: number, cur = 'INR') =>
  cur === 'INR' ? inrAmt(n) : `${cur} ${INR_FMT.format(Number.isFinite(n) ? n : 0)}`;
export const isForeign = (cur?: string) => !!cur && cur !== 'INR';
export const svcApiError = (e: unknown, fallback: string) => {
  const d = (e as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } })?.response?.data;
  const first = d?.errors ? Object.values(d.errors).flat()[0] : undefined;
  return first || d?.message || fallback;
};

/* Figma money: "₹ 37,800.00" - a space after the sign and always two decimals. */
export const INR_FMT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const inrAmt = (n: number) => `₹ ${INR_FMT.format(Number.isFinite(n) ? n : 0)}`;

/* Map Products table = the Figma's sfMapProdCard, drawn with the Product list's table classes
   (product-list.css .prd-tbl / .prd-lp / .prd-lseg / .prd-lhaz / .prd-lact - the same Figma table). */
export const MAP_ROW_ICO = {
  box: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg>,
  tag: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></svg>,
  warn: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>,
  ok: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>,
  edit: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>,
  bin: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /></svg>,
  up: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>,
  eye: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>,
  down: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>,
  reup: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></svg>,
};

/* A mapped service's row icon by its supplier type (Figma: barcode for Trackable, and so on). */
export const SVC_ROW_ICON: Record<string, ReactNode> = {
  [squashType('Soft Service Provider')]: SVC_ICONS.soft, [squashType('Trackable Services')]: SVC_ICONS.trackable,
  [squashType('Consumable Services')]: SVC_ICONS.consumable, [squashType('Professional Services')]: SVC_ICONS.professional,
  [squashType('Utility Services')]: SVC_ICONS.utility, [squashType('Facility Services')]: SVC_ICONS.facility,
  [squashType('Maintenance Services')]: SVC_ICONS.maintenance, [squashType('Outsourcing Services')]: SVC_ICONS.outsourcing,
};
export const svcIconOf = (type: string) => SVC_ROW_ICON[squashType(type)] ?? SVC_ICONS.wrench;
/** The Mapped Services table's row icon: the Figma's barcode-scan tile on every row. */
export const MAP_SVC_ROW_ICON = SVC_ICONS.trackable;

/* Map Services table (Figma sfMapSvcCard): same table as Map Products, plus the service-type badge. */
export const SVC_TYPE_BADGE: Record<ServiceBucket['serviceType'], { label: string; tone: 'soft' | 'self' | 'ops' }> = {
  soft_digital: { label: 'Soft/ Digital Service', tone: 'soft' },
  self_consumable: { label: 'Self Consumable Service', tone: 'self' },
  other_operational: { label: 'Operational Service', tone: 'ops' },
};

export function MappedProductsListCard(props: {
  paging: ReturnType<typeof useMappedProductsPaging>;
  onEdit: (id: string) => void;
  onUnmap: (row: ProductMappingRow) => void;
  busy?: boolean;
  empty?: ReactNode;
}) {
  const { paging } = props;
  if (props.empty) return <MasterPopupEmpty icon={MAP_ICO.tag} title="No products mapped yet">{props.empty}</MasterPopupEmpty>;
  if (paging.filtered.length === 0) return <MasterPopupEmpty>No mapped products match "{paging.search.trim()}".</MasterPopupEmpty>;
  return (
    <>
      <MasterPopupTableBox>
        <MasterTable<ProductMappingRow> className="sup-map-tbl" rows={paging.pageRows} rowKey={r => r.id} empty="" columns={[
          { key: 'sr', label: 'Sr. No', width: 56, render: (_r, i) => <MkSr n={paging.start + i + 1} /> },
          { key: 'prod', label: 'Product', width: 260, align: 'left', render: r => {
            const code = formatProductCode(r.productCode) || r.productCode;
            return (
              <div className="prd-lp">
                <span className="prd-lthumb">{r.imageUrl ? <img src={r.imageUrl} alt="" loading="lazy" decoding="async" /> : MAP_ROW_ICO.box}</span>
                <div className="prd-lpi">
                  <b title={r.productName}>{r.productName}</b>
                  {r.genericName && <span className="prd-lpi-gen" title={r.genericName}>{MAP_ROW_ICO.tag}<span>{r.genericName}</span></span>}
                  <span className="prd-lpi-meta">
                    {code && <span className="prd-lpi-code">{code}</span>}
                    <span>HSN <em>{r.hsnSacCode || '—'}</em></span><i />
                    <span>GST <em>{Number(r.gstPercentage.toFixed(2))}%</em></span>
                  </span>
                </div>
              </div>
            );
          } },
          { key: 'seg', label: 'Segment', width: 170, render: r => mapSegCell(r.segment ? r.segment.split(' · ')[0] : '', r.segmentCode, r.segmentReg) },
          { key: 'haz', label: 'Hazardous Status', width: 150, render: r => (r.hazardous == null ? <MkDash />
            : r.hazardous
              ? <MkPill tone="amber" icon={MAP_ROW_ICO.warn}>{`Hazardous${r.hazardClass ? `: ${r.hazardClass}` : ''}`}</MkPill>
              : <MkPill tone="green" icon={MAP_ROW_ICO.ok}>Non Hazardous</MkPill>) },
          { key: 'uom', label: 'UOM', width: 70, render: r => mapUomCell(r.uom) },
          { key: 'price', label: 'Price', width: 100, render: r => <span className="sup-map-amt">{money(r.purchasePrice, r.currency)}</span> },
          { key: 'gst', label: 'GST (%)', width: 95, render: r => (isForeign(r.currency) ? <MkPill tone="grey">No GST</MkPill> : mapGstCell(r.gstPercentage, r.gstAmount)) },
          { key: 'tot', label: 'Total Cost', width: 110, render: r => (isForeign(r.currency)
            ? <><b className="sup-map-tot">{money(r.totalAmount, r.currency)}</b><small className="sup-map-gv">≈ {inrAmt(r.inr ?? 0)}</small></>
            : <b className="sup-map-tot">{inrAmt(r.totalAmount)}</b>) },
          { key: 'act', label: 'Action', width: 96, render: r => mapActions(!!props.busy, () => props.onEdit(r.id), () => props.onUnmap(r), 'product') },
        ]} />
      </MasterPopupTableBox>
      <MapPager unit={paging.filtered.length === 1 ? 'product' : 'products'} total={paging.filtered.length} page={paging.page} onPage={paging.setPage} />
    </>
  );
}

/* Map popups (Figma sfMapOpen): the Product module's popup frame (.apm-sup-*) at the Supplier
   Figma's 1240px. Every map / edit is saved when it happens, so Save Mapping only closes. */
export const MAP_ICO = {
  tag: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></svg>,
  plus: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>,
  close: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>,
  check: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>,
  search: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>,
  chev: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>,
  info: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>,
  box: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg>,
  rupee: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h12" /><path d="M6 8h12" /><path d="M6 13l8.5 8" /><path d="M6 13h3a5 5 0 0 0 0-10" /></svg>,
  layers: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></svg>,
  globe: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></svg>,
};

/** The Map popups' frame: the kit MasterPopup. `sup-map` on the box keeps the Map cards' own styles
    (search, tables, pager); `sup-map--form` the form-only ones (field spans, teal labels). */
export function MapPopupFrame(props: {
  title: string;
  sub?: ReactNode;
  icon: ReactNode;
  busy?: boolean;
  /** The 860px Map Product / Map Service form (Figma sfpm-modal); otherwise the 1240px list. */
  form?: boolean;
  /** A 1040px form (the wizard's Contact / Document / Bank / GST popups - Figma sfpm-modal). */
  wide?: boolean;
  /** An exact width in px (the 640px Issuing Authorities popup). */
  width?: number;
  /** An extra class on the popup box. */
  className?: string;
  onClose: () => void;
  /** Left of the footer: the pager, or the form's AUTO note. */
  footerStart?: ReactNode;
  /** The footer buttons; the list's default is Cancel + Save Mapping (both close - each change is already saved). */
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <MasterPopup
      size={props.form ? (props.wide ? 'wide' : 'form') : 'list'}
      width={props.width}
      className={`sup-map apm-sup--map${props.form ? ' sup-map--form' : ''}${props.className ? ` ${props.className}` : ''}`}
      title={props.title}
      sub={props.sub}
      icon={props.icon}
      busy={props.busy}
      onClose={props.onClose}
      footerStart={props.footerStart}
      footer={props.footer ?? <>
        <MasterPopupButton onClick={props.onClose} disabled={props.busy}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={props.onClose} disabled={props.busy}>{MAP_ICO.check}Save Mapping</MasterPopupButton>
      </>}
    >
      {props.children}
    </MasterPopup>
  );
}

/** List popups' footer note (Figma): "Changes apply to S-013". */
export function MapChangesNote({ code }: { code?: string }) {
  return <MasterPopupNote icon={MAP_ICO.info}>{code ? <>Changes apply to <b>{code}</b></> : 'Changes apply to this supplier'}</MasterPopupNote>;
}

/** A form section (Figma whm-card + whm-sec) on the kit card: icon, uppercase title, note, then its fields. */
export function MapSection(props: { icon: ReactNode; title: string; note: string; children: ReactNode }) {
  return (
    <MasterPopupCard icon={props.icon} title={props.title} sub={props.note}>
      {props.children}
    </MasterPopupCard>
  );
}

/** The footer notes a form can carry. */
export const FORM_NOTE = {
  auto: <>Fields marked <b>AUTO</b> are fetched and locked</>,
  required: 'Fields marked * are required',
};

/** A popup form (Map Product / Map Service and the wizard's popups): a note on the left (AUTO by
    default), Cancel + Save on the right. Save shows a spinner while it runs and blocks a second click. */
export function MapFormFrame(props: {
  title: string;
  sub?: ReactNode;
  icon: ReactNode;
  saveLabel: string;
  note?: ReactNode;
  wide?: boolean;
  onClose: () => void;
  onSave: () => void | Promise<void>;
  children: ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try { await props.onSave(); } finally { setSaving(false); }
  };
  return (
    <MapPopupFrame
      form
      wide={props.wide}
      title={props.title}
      sub={props.sub}
      icon={props.icon}
      busy={saving}
      onClose={props.onClose}
      footerStart={<MasterPopupNote icon={MAP_ICO.info}>{props.note ?? FORM_NOTE.auto}</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={props.onClose} disabled={saving}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={() => { void save(); }} disabled={saving} aria-busy={saving || undefined}>
          {saving ? <span className="apm-spinner" aria-hidden /> : MAP_ICO.check}
          {saving ? 'Saving…' : props.saveLabel}
        </MasterPopupButton>
      </>}
    >
      {props.children}
    </MapPopupFrame>
  );
}

/** A map card's header row (Figma svf-suphead): icon, title + count + subtitle, search, map button.
    Also the Supplier View's Purchase Orders card header. */
/* Rows per page in a Map card (Figma upx: "Showing a–b of n", Prev / pages / Next). */
export const MAP_PAGE_SIZE = 5;

/** A Map card's footer: the kit pager (plain, dashed line on top) - "Showing 1–5 of 6", ‹ › - 5 rows a page. */
export function MapPager(props: { total: number; page: number; onPage: (n: number) => void; unit: string }) {
  if (!props.total) return null;
  return <MasterPager plain unit={props.unit} total={props.total} page={props.page} pageSize={MAP_PAGE_SIZE} onPage={props.onPage} />;
}

/* Map table cells the products and services tables share. Segment = Figma pll-segc: name tag, the code
   as plain bold text (no box, as in the Supplier list), regulatory badge. */
export const mapSegCell = (name: string, code?: string | null, reg?: string | null) => {
  if (!name) return <MkDash />;
  const high = /^high/i.test(reg ?? '');
  return (
    <MkStack>
      <MkTag title={name}>{name}</MkTag>
      {code && <MkId>{code}</MkId>}
      {reg && <MkBadge tone={high ? 'crimson' : 'green'} dot>{high ? 'High' : 'Low'} Regulatory</MkBadge>}
    </MkStack>
  );
};
/** UOM = Figma pll-txt (600 11.5px, slate). */
export const mapUomCell = (uom?: string | null) => (uom ? <span className="sup-map-uom">{uom}</span> : <MkDash />);
export const mapGstCell = (pct: number, amount: number) => (
  <><span className="sup-map-gst">{`${Number(pct.toFixed(2))}%`}</span><small className="sup-map-gv">{inrAmt(amount)}</small></>
);
export const mapActions = (busy: boolean, onEdit: () => void, onUnmap: () => void, what: string) => (
  <MkActions>
    <MkAction label="Edit mapping" icon={MAP_ROW_ICO.edit} disabled={busy} onClick={onEdit} />
    <MkAction soft label={`Unmap ${what}`} icon={MAP_ROW_ICO.bin} disabled={busy} onClick={onUnmap} />
  </MkActions>
);

/* Map Product - Product Name picker (Figma sfPmToggle / sfPmItem): a search box and rich product rows
   (image, name, generic name, code · HSN · GST · segment, status). MasterSelect can only draw a code +
   label + badges, so this one form has its own small picker; the panel is portalled and placed
   below (or above) the field like MasterSelect's. */
export const PICK_MAX_H = 380;
export const pickCode = (o: ProductMappingOpt) => formatProductCode(o.code) || o.code;

/** A picker's portalled panel: placed below the trigger (above when there is no room), kept in place on
    resize, closed by scrolling the form, an outside click or Escape. Shared by ProductPicker, SegmentPicker
    and SupplierTypeSelect. */
export function usePickerPanel(maxH: number, minWidth = 0) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const trigRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const r = trigRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.max(r.width, minWidth);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const below = window.innerHeight - r.bottom;
    const next = below < maxH && r.top > below
      ? { left, width, bottom: window.innerHeight - r.top + 6 }
      : { left, width, top: r.bottom + 6 };
    // Same spot: keep the old object so React skips the re-render.
    setPos(p => p && p.left === next.left && p.width === next.width && p.top === next.top && p.bottom === next.bottom ? p : next);
  }, [maxH, minWidth]);

  useEffect(() => {
    if (!open) return;
    let frame = 0;
    // Resize: at most one measure per frame.
    const follow = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; place(); });
    };
    // Scrolling the form closes the panel, as MasterSelect does: not the panel's own list, not in the
    // first 250ms (opening can scroll the field into view), and only once the field has really moved.
    const openedAt = Date.now();
    const anchorTop = trigRef.current?.getBoundingClientRect().top ?? 0;
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      if (Date.now() - openedAt < 250) return;
      const now = trigRef.current?.getBoundingClientRect().top ?? anchorTop;
      if (Math.abs(now - anchorTop) >= 4) setOpen(false);
    };
    const onDown = (e: globalThis.MouseEvent) => {
      const t = e.target as Node;
      if (trigRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); trigRef.current?.focus(); } };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, place]);

  const show = () => { place(); setOpen(true); };
  const close = (refocus = false) => { setOpen(false); if (refocus) trigRef.current?.focus(); };
  return { open, pos, trigRef, panelRef, show, close };
}

/** Map Service's service picker (Figma sfSvcPick): the Product picker's panel and rows - type icon, name,
    the supplier type, code / SAC / GST / TDS / segment, and the service type badge. */
export function ServicePicker(props: {
  value: string;
  services: ServiceListRow[];
  /** The supplier's service type ("Trackable Services"): the line under each name and the row icon. */
  typeName: string;
  onChange: (value: string) => void;
  placeholder: string;
  emptyText: string;
  disabled?: boolean;
}) {
  const { open, pos, trigRef, panelRef, show, close } = usePickerPanel(PICK_MAX_H);
  const [q, setQ] = useState('');
  const selected = props.services.find(o => String(o.id) === props.value) ?? null;
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return props.services;
    return props.services.filter(o => [o.name, o.code, o.hsn_code, o.category, o.segment].some(v => (v ?? '').toLowerCase().includes(t)));
  }, [props.services, q]);
  const toggle = () => {
    if (open) { close(); return; }
    setQ('');
    show();
  };
  const pick = (value: string) => { props.onChange(value); close(true); };
  const pct = (v: number | string | null | undefined) => Number(Number(v ?? 0).toFixed(2));

  return (
    <>
      <button ref={trigRef} type="button" className={`sup-pick${open ? ' is-open' : ''}`} onClick={toggle} disabled={props.disabled}
        aria-haspopup="listbox" aria-expanded={open}>
        {selected
          ? <span className="sup-pick__val"><b>{selected.name}</b><span className="sup-pick__code">{selected.code}</span></span>
          : <span className="sup-pick__ph">{props.placeholder}</span>}
        <span className="sup-pick__chev" aria-hidden>{MAP_ICO.chev}</span>
      </button>
      {open && pos && createPortal((
        <div ref={panelRef} className="sup-pick-panel sup-pick-panel--svc" style={{ ...pos, maxHeight: PICK_MAX_H }}>
          <label className="sup-pick-panel__search">
            {MAP_ICO.search}
            <input type="text" autoFocus autoComplete="off" placeholder="Search service name, code, SAC or category"
              aria-label="Search services" value={q} onChange={e => setQ(e.target.value)} />
          </label>
          <div className="sup-pick-panel__list" role="listbox">
            {list.length === 0 ? (
              <div className="sup-pick-panel__empty">{q.trim() ? `No service matches "${q.trim()}"` : props.emptyText}</div>
            ) : list.map(o => {
              const type = o.service_type ? SVC_TYPE_BADGE[o.service_type] : null;
              return (
                <button key={o.id} type="button" role="option" aria-selected={String(o.id) === props.value}
                  className={`sup-pick-opt sup-pick-opt--svc${String(o.id) === props.value ? ' is-on' : ''}`} onClick={() => pick(String(o.id))}>
                  <span className="sup-pick-opt__th">{svcIconOf(props.typeName)}</span>
                  <span className="sup-pick-opt__tx">
                    <b>{o.name}</b>
                    <span className="sup-map-svc-sub">{props.typeName}</span>
                    <span className="sup-pick-opt__meta">
                      <span className="sup-pick-opt__code">{o.code}</span>
                      <span>SAC <em>{o.hsn_code || '—'}</em></span><i />
                      <span>GST <em>{pct(o.gst_percentage)}%</em></span>
                      {o.tds_percentage != null && o.tds_percentage !== '' && <><i /><span>TDS <em>{pct(o.tds_percentage)}%</em></span></>}
                      {o.segment && <><i />{o.segment_code && <span className="sup-pick-opt__code">{o.segment_code}</span>}<span>{o.segment}</span></>}
                    </span>
                  </span>
                  {type && <span className={`sup-map-svctype sup-map-svctype--${type.tone}`}><i />{type.label}</span>}
                </button>
              );
            })}
          </div>
        </div>
      ), document.body)}
    </>
  );
}

export function ProductPicker(props: {
  value: string;
  options: ProductMappingOpt[];
  onChange: (value: string) => void;
  placeholder: string;
  emptyText: string;
  disabled?: boolean;
}) {
  const { open, pos, trigRef, panelRef, show, close } = usePickerPanel(PICK_MAX_H);
  const [q, setQ] = useState('');
  const selected = props.options.find(o => o.value === props.value) ?? null;

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return props.options;
    return props.options.filter(o =>
      [o.name, o.code, pickCode(o), o.hsn, o.segmentName ?? o.segment, o.genericName].some(v => (v ?? '').toLowerCase().includes(s)));
  }, [props.options, q]);

  const toggle = () => {
    if (open) { close(); return; }
    setQ('');
    show();
  };
  const pick = (value: string) => { props.onChange(value); close(true); };

  return (
    <>
      <button ref={trigRef} type="button" className={`sup-pick${open ? ' is-open' : ''}`} onClick={toggle} disabled={props.disabled}
        aria-haspopup="listbox" aria-expanded={open}>
        {selected
          ? <span className="sup-pick__val"><b>{selected.name}</b><span className="sup-pick__code">{pickCode(selected)}</span></span>
          : <span className="sup-pick__ph">{props.placeholder}</span>}
        <span className="sup-pick__chev" aria-hidden>{MAP_ICO.chev}</span>
      </button>
      {open && pos && createPortal((
        <div ref={panelRef} className="sup-pick-panel" style={{ ...pos, maxHeight: PICK_MAX_H }}>
          <label className="sup-pick-panel__search">
            {MAP_ICO.search}
            <input type="text" autoFocus autoComplete="off" placeholder="Search product name, code, HSN or segment"
              aria-label="Search products" value={q} onChange={e => setQ(e.target.value)} />
          </label>
          <div className="sup-pick-panel__list" role="listbox">
            {list.length === 0 ? (
              <div className="sup-pick-panel__empty">{q.trim() ? `No product matches "${q.trim()}"` : props.emptyText}</div>
            ) : list.map(o => {
              /* The server says which products it would refuse (can_map, e.g. a domestic supplier and no GST
                 rate); lists without that flag fall back to the no-GST-rate rule. */
              const noGst = (o.canMap === undefined ? o.gstPercentage === '' : !o.canMap) && o.value !== props.value;
              return (
              <button key={o.value} type="button" role="option" aria-selected={o.value === props.value} aria-disabled={noGst || undefined}
                title={noGst ? (o.cannotMapReason || `${o.name} has no GST rate - set a GST % on the product first`) : undefined}
                className={`sup-pick-opt${o.value === props.value ? ' is-on' : ''}${noGst ? ' is-off' : ''}`}
                onClick={() => { if (!noGst) pick(o.value); }}>
                <span className="sup-pick-opt__th">{o.imageUrl ? <img src={o.imageUrl} alt="" loading="lazy" decoding="async" /> : MAP_ROW_ICO.box}</span>
                <span className="sup-pick-opt__tx">
                  <b>{o.name}</b>
                  {o.genericName && <span className="sup-pick-opt__gen">{o.genericName}</span>}
                  <span className="sup-pick-opt__meta">
                    <span className="sup-pick-opt__code">{pickCode(o)}</span>
                    <span>HSN <em>{o.hsn || '—'}</em></span><i />
                    <span>GST <em>{o.gstPercentage === '' ? '—' : `${o.gstPercentage}%`}</em></span>
                    {(o.segmentName || o.segment) && <><i /><span>{o.segmentName || o.segment}</span></>}
                  </span>
                </span>
                {noGst
                  ? <span className="sup-pick-opt__st is-off"><i />No GST rate</span>
                  : o.active !== undefined && <span className={`sup-pick-opt__st${o.active ? '' : ' is-off'}`}><i />{o.active ? 'Active' : 'Inactive'}</span>}
              </button>
              );
            })}
          </div>
        </div>
      ), document.body)}
    </>
  );
}

/* Supplier Segment picker (Figma sfSegOpen / sfSegRender / sfSegPaint): the Product Name picker's trigger
   and panel, multi-select - a checkbox, code chip, name and regulatory badge per row, "N selected" with
   Clear / Done at the foot. The trigger shows the first two picks as tags and "+N" for the rest.
   Used by the Supplier and the Customer / Consignee forms. */
/** reason: why this one segment cannot be added (shown as its tooltip); disabledValues + disabledHint
    do the same for a whole list with one message. */
export type SegmentPickOpt = { value: string; label: string; code?: string; reg?: string; reason?: string };
export const SEG_PANEL_MAX_H = 340;
export const SEG_PANEL_MIN_W = 420;
export const SEG_TAGS_SHOWN = 2;
export const isHighReg = (reg?: string) => (reg ?? '').toLowerCase().startsWith('high');

export function SegmentPicker(props: {
  value: string[];
  options: SegmentPickOpt[];
  onChange: (value: string[]) => void;
  placeholder: string;
  /** Segments that cannot be added (no matching document rule); a picked one can still be removed. */
  disabledValues?: string[];
  disabledHint?: string;
  /** Extra badges after the name (the Domestic / International rule tags). */
  extraBadges?: (value: string) => ReactNode;
  invalid?: boolean;
}) {
  const { open, pos, trigRef, panelRef, show, close } = usePickerPanel(SEG_PANEL_MAX_H, SEG_PANEL_MIN_W);
  const [q, setQ] = useState('');
  const picked = useMemo(() => new Set(props.value), [props.value]);
  const blocked = useMemo(() => new Set([
    ...(props.disabledValues ?? []),
    ...props.options.filter(o => o.reason).map(o => o.value),
  ]), [props.disabledValues, props.options]);
  const chosen = useMemo(() => {
    const byValue = new Map(props.options.map(o => [o.value, o]));
    return props.value.map(v => byValue.get(v)).filter((o): o is SegmentPickOpt => !!o);
  }, [props.options, props.value]);

  const s = q.trim().toLowerCase();
  const list = useMemo(
    () => (s ? props.options.filter(o => `${o.code ?? ''} ${o.label}`.toLowerCase().includes(s)) : props.options),
    [props.options, s]);

  /* A row whose name is cut with "..." gets the full name as its title (drawn as the app's tooltip pill),
     on the whole row so it shows wherever the pointer is. Blocked rows keep their reason. */
  useLayoutEffect(() => {
    if (!open) return;
    panelRef.current?.querySelectorAll<HTMLElement>('.sup-seg-opt:not(.is-off)').forEach(row => {
      const name = row.querySelector<HTMLElement>('.sup-seg-opt__t');
      if (name && name.scrollWidth > name.clientWidth) row.title = name.textContent ?? '';
      else row.removeAttribute('title');
    });
  });

  const toggleOpt = (v: string) => {
    if (picked.has(v)) props.onChange(props.value.filter(x => x !== v));
    else if (!blocked.has(v)) props.onChange([...props.value, v]);
  };

  return (
    <>
      <button ref={trigRef} type="button" className={`sup-pick sup-seg${open ? ' is-open' : ''}${props.invalid ? ' is-invalid' : ''}`}
        onClick={() => { if (open) close(); else { setQ(''); show(); } }} aria-haspopup="listbox" aria-expanded={open}>
        {chosen.length === 0 ? <span className="sup-pick__ph">{props.placeholder}</span> : (
          <span className="sup-pick__val">
            {chosen.slice(0, SEG_TAGS_SHOWN).map(o => (
              <span key={o.value} className="sup-seg__tag" title={o.label}>{o.code && <b>{o.code}</b>}<span>{o.label}</span></span>
            ))}
            {chosen.length > SEG_TAGS_SHOWN && <span className="sup-seg__more">+{chosen.length - SEG_TAGS_SHOWN}</span>}
          </span>
        )}
        <span className="sup-pick__chev" aria-hidden>{MAP_ICO.chev}</span>
      </button>
      {open && pos && createPortal((
        <div ref={panelRef} className="sup-pick-panel" style={{ ...pos, maxHeight: SEG_PANEL_MAX_H }}>
          <label className="sup-pick-panel__search">
            {MAP_ICO.search}
            <input type="text" autoFocus autoComplete="off" placeholder="Search segment ID or name" aria-label="Search segments"
              value={q} onChange={e => setQ(e.target.value)} />
          </label>
          <div className="sup-pick-panel__list" role="listbox" aria-multiselectable="true">
            {list.length === 0 ? (
              <div className="sup-pick-panel__empty">{s ? 'No segments match' : 'No segments yet'}</div>
            ) : <>
              <div className="sup-seg-grp">Segments</div>
              {list.map(o => {
                const on = picked.has(o.value);
                const off = !on && blocked.has(o.value);
                return (
                  <button key={o.value} type="button" role="option" aria-selected={on} aria-disabled={off || undefined}
                    className={`sup-seg-opt${on ? ' is-on' : ''}${off ? ' is-off' : ''}`}
                    title={off ? (o.reason ?? (props.disabledHint ? `${o.label} — ${props.disabledHint}` : undefined)) : undefined}
                    onClick={() => toggleOpt(o.value)}>
                    <span className="sup-seg-box">{MAP_ICO.check}</span>
                    {o.code && <span className="sup-seg-code">{o.code}</span>}
                    <span className="sup-seg-opt__t">{o.label}</span>
                    {props.extraBadges?.(o.value)}
                    {o.reg && <span className={`sup-seg-reg ${isHighReg(o.reg) ? 'is-hi' : 'is-lo'}`}>{isHighReg(o.reg) ? 'High' : 'Low'} Regulatory</span>}
                  </button>
                );
              })}
            </>}
          </div>
          <div className="sup-seg-ft">
            <span>{props.value.length} selected</span>
            <button type="button" className="sup-seg-ft__clr" onClick={() => props.onChange([])} disabled={props.value.length === 0}>Clear</button>
            <button type="button" className="sup-seg-ft__done" onClick={() => close(true)}>Done</button>
          </div>
        </div>
      ), document.body)}
    </>
  );
}
