import api from '../../../../api';
import type { MappedSupplier, OtherType, ServiceKind, ServiceRecord, ServiceTab } from './serviceData';

export type ApiServiceType = 'self_consumable' | 'soft_digital' | 'other_operational';

export const TAB_TO_TYPE: Record<ServiceTab, ApiServiceType> = {
  material: 'self_consumable',
  soft: 'soft_digital',
  other: 'other_operational',
};

interface ApiServiceRow {
  id: number;
  code: string;
  created_at: string;
  name: string;
  description: string | null;
  service_type: ApiServiceType;
  classification: string | null;
  category: string | null;
  segment_id: number | null;
  segment: string | null;
  provider_brand: string | null;
  delivery_type: string | null;
  billing_frequency: string | null;
  department: string | null;
  hsn_code: string | null;
  uom: string | null;
  condition: string | null;
  status: 'draft' | 'active' | 'inactive';
  step_completed: number;
  primary_image: string | null;
  gst_percentage?: number | null;
  suppliers_count: number;
  supplier_names: string[];
}

type TypeCounts = { total: number } & Record<string, number>;
export interface ServiceCounts {
  self_consumable: TypeCounts;
  soft_digital: TypeCounts;
  other_operational: TypeCounts;
  all: number;
}

interface ServiceListResponse {
  data: ApiServiceRow[];
  total: number;
  current_page: number;
  last_page: number;
  per_page: number;
  counts: ServiceCounts;
}

interface ServiceListParams {
  tab: ServiceTab;
  sub: string;
  q: string;
  page: number;
  perPage: number;
  filters?: Record<string, string[]>;
}

export type FacetKey =
  | 'category' | 'segment' | 'regulatory_type' | 'hsn' | 'condition' | 'uom' | 'department' | 'gst'
  | 'provider_brand' | 'delivery_type' | 'billing_frequency' | 'suppliers' | 'created';

const FACET_PARAM: Record<FacetKey, string> = {
  category: 'category_id', segment: 'segment_id', regulatory_type: 'regulatory', hsn: 'hsn_id',
  condition: 'condition_id', uom: 'uom_id', department: 'department_id', gst: 'gst_id',
  provider_brand: 'provider_brand', delivery_type: 'delivery_type', billing_frequency: 'billing_frequency',
  suppliers: 'suppliers', created: 'created',
};

interface FacetOption { value: string; label: string }
export type ServiceFilterOptions = Record<FacetKey, FacetOption[]>;

type ApiFacet = { value: string | number; label: string };

export async function fetchServiceFilterOptions(signal?: AbortSignal): Promise<ServiceFilterOptions> {
  const res = await api.get<{ data: Record<string, ApiFacet[]> }>('/p2p/services/filter-options', { signal });
  const d = res.data?.data ?? {};
  const out = {} as ServiceFilterOptions;
  (Object.keys(FACET_PARAM) as FacetKey[]).forEach(k => {
    const list = Array.isArray(d[k]) ? d[k] : [];
    out[k] = list.map(o => ({ value: String(o.value), label: String(o.label) }));
  });
  return out;
}

const filterParams = (f?: Record<string, string[]>) => {
  const out: Record<string, string[]> = {};
  Object.entries(f ?? {}).forEach(([k, vals]) => {
    const p = FACET_PARAM[k as FacetKey];
    if (p && vals.length) out[p] = vals;
  });
  return out;
};

export async function fetchServiceList(p: ServiceListParams, signal?: AbortSignal): Promise<ServiceListResponse> {
  const res = await api.get<ServiceListResponse>('/p2p/services', {
    params: {
      service_type: TAB_TO_TYPE[p.tab],
      classification: p.sub !== 'all' ? p.sub : undefined,
      q: p.q.trim() || undefined,
      page: p.page,
      per_page: p.perPage,
      ...filterParams(p.filters),
    },
    signal,
  });
  return res.data;
}

const kindOf = (r: ApiServiceRow): ServiceKind => {
  if (r.service_type === 'soft_digital') return 'soft';
  if (r.service_type === 'other_operational') return 'other';
  return r.classification === 'consumable' ? 'consumable' : 'trackable';
};

export function rowToRecord(r: ApiServiceRow): ServiceRecord {
  const kind = kindOf(r);
  const provider = r.provider_brand ?? undefined;
  return {
    id: r.id,
    code: r.code,
    kind,
    created: r.created_at,
    status: r.status,
    active: r.status !== 'inactive',
    suppliers: [],
    suppliersCount: Number(r.suppliers_count) || 0,
    segmentId: r.segment_id ?? undefined,
    vals: {
      name: r.name,
      desc: r.description ?? '',
      category: r.category ?? undefined,
      segment: r.segment ?? undefined,
      provider,
      make: provider,
      delivery: r.delivery_type ?? undefined,
      billing: r.billing_frequency ?? undefined,
      dept: r.department ?? undefined,
      hsn: r.hsn_code ?? undefined,
      uom: r.uom ?? undefined,
      condition: r.condition ?? undefined,
      otype: kind === 'other' ? ((r.classification ?? 'professional') as OtherType) : undefined,
      gstPct: r.gst_percentage == null ? undefined : Number(r.gst_percentage),
    },
  };
}

export async function setServiceStatus(id: number, status: 'active' | 'inactive'): Promise<void> {
  await api.patch(`/p2p/services/${id}/status`, { status });
}

interface ApiSupplierRow {
  id: number;
  vendor_id: number;
  vendor_code: string | null;
  vendor_name: string | null;
  supplier_type: string | null;
  origin: 'domestic' | 'international';
  country: string | null;
  state: string | null;
  gst_state_code?: string | null;
  city: string | null;
  contact_person: string | null;
  currency: string;
  price: number;
  exchange_rate: number | null;
  gst_percentage: number;
  gst_amount: number;
  total_amount: number;
  inr_amount: number;
  status: 'active' | 'inactive';
}

const supplierFromApi = (s: ApiSupplierRow): MappedSupplier => {
  const intl = s.origin === 'international';
  return {
    mapId: s.id,
    vendorId: String(s.vendor_id),
    code: s.vendor_code ?? '',
    name: s.vendor_name ?? '',
    type: s.supplier_type ?? '',
    state: (intl ? s.city : s.state) ?? '',
    stateCode: s.gst_state_code ?? undefined,
    contact: s.contact_person ?? '',
    country: s.country ?? undefined,
    origin: s.origin,
    currency: s.currency,
    fx: s.exchange_rate ?? undefined,
    price: Number(s.price) || 0,
    gst: Number(s.gst_percentage) || 0,
    gstAmt: Number(s.gst_amount) || 0,
    total: Number(s.total_amount) || 0,
    inr: Number(s.inr_amount) || 0,
  };
};

export async function fetchServiceSuppliers(id: number): Promise<MappedSupplier[]> {
  const res = await api.get<{ data: ApiSupplierRow[] }>(`/p2p/services/${id}/suppliers`);
  return (res.data?.data ?? []).filter(s => s.status !== 'inactive').map(supplierFromApi);
}

export interface BundleVendor {
  id: number;
  vendor_code: string | null;
  company_name: string | null;
  status: string | null;
  supplier_type: string | null;
  supplier_service_type: ApiServiceType | null;
  supplier_classification: string | null;
  origin: 'domestic' | 'international';
  country: string | null;
  state: string | null;
  gst_state_code: string | null;
  city: string | null;
  currency: string | null;
  contact_person: string | null;
}

export interface SupplierBucket {
  service_type: ApiServiceType;
  classification?: string | null;
  segment_id?: number | null;
}

export interface ServiceBundle {
  service_categories: Array<{ id: number; name: string; service_type: ApiServiceType; classification: string | null }>;
  segments: Array<{ id: number; name: string; regulatory_status?: string | null }>;
  hsn_codes: Array<{ id: number; hsn_code: string; description: string | null }>;
  uom: Array<{ id: number; title: string; short_code: string | null }>;
  haz_class: Array<{ id: number; name: string }>;
  conditions: Array<{ id: number; title: string }>;
  packaging_material: Array<{ id: number; title: string }>;
  departments: Array<{ id: number; name: string; code: string | null }>;
  gst_percentage: Array<{ id: number; percentage: string | number }>;
  delivery_types: string[];
  billing_frequencies: string[];
  haz_types: string[];
  vendors?: BundleVendor[];
  currencies: Array<{ id: number; code: string; name: string; symbol: string | null; exchange_rate: string | number }>;
}

let bundlePromise: Promise<ServiceBundle> | null = null;
export function loadServiceBundle(force = false): Promise<ServiceBundle> {
  if (!bundlePromise || force) {
    const p = api.get<ServiceBundle>('/p2p/services/master-bundle').then(r => r.data);
    p.catch(() => { if (bundlePromise === p) bundlePromise = null; });
    bundlePromise = p;
  }
  return bundlePromise;
}

export function bustServiceMasterCaches(): void {
  bundlePromise = null;
  categoryCache.clear();
}

export async function loadSupplierPool(bucket?: SupplierBucket | null): Promise<BundleVendor[]> {
  const out: BundleVendor[] = [];
  const scope = bucket
    ? { service_type: bucket.service_type, ...(bucket.classification ? { classification: bucket.classification } : {}), ...(bucket.segment_id ? { segment_id: bucket.segment_id } : {}) }
    : {};
  for (let page = 1; page <= 50; page++) {
    const res = await api.get<{ data: BundleVendor[]; last_page: number }>('/p2p/services/supplier-pool', {
      params: { per_page: 100, page, ...scope },
    });
    out.push(...(res.data?.data ?? []));
    if (page >= (Number(res.data?.last_page) || 1)) break;
  }
  return out;
}

export type Opt = {
  value: string; label: string;
  code?: string;
  fullLabel?: string;
  badges?: Array<{ text: string; reg?: string | null; tone?: 'green' | 'red' | 'gray' | 'violet' }>;
  disabled?: boolean; disabledReason?: string;
};

interface ApiDetail {
  id: number;
  code: string;
  created_at: string;
  name: string;
  description: string | null;
  service_type: ApiServiceType;
  classification: string | null;
  category_id: number | null;
  segment_id: number | null;
  hsn_id: number | null;
  uom_id: number | null;
  haz_class_id: number | null;
  condition_id: number | null;
  packaging_id: number | null;
  department_id: number | null;
  provider_brand: string | null;
  delivery_type: string | null;
  haz_type: string | null;
  billing_frequency: string | null;
  gst_id?: number | null;
  gst_percentage: string | number | null;
  remark: string | null;
  confidential_info: string | null;
  status: 'draft' | 'active' | 'inactive';
  step_completed: number;
  images?: Array<{ id: number; is_primary: boolean; original_name: string | null; file_path: string }>;
  attachments?: Array<{ id: number; original_name: string | null; file_path?: string; size?: number | null }>;
  suppliers?: ApiSupplierRow[];
  category?: { name?: string | null } | null;
  segment?: { name?: string | null } | null;
  hsn?: { hsn_code?: string | null; description?: string | null } | null;
  uom?: { title?: string | null; short_code?: string | null } | null;
  haz_class?: { name?: string | null } | null;
  condition?: { title?: string | null } | null;
  packaging?: { title?: string | null } | null;
  department?: { name?: string | null } | null;
}

export interface ExistingImage { id: number; isPrimary: boolean; name: string; path: string }

const toImages = (rows?: ApiDetail['images']): ExistingImage[] =>
  (rows ?? []).map(i => ({ id: i.id, isPrimary: !!i.is_primary, name: i.original_name ?? 'image', path: i.file_path }));

export interface SavedAttachment { id: number; name: string; path: string; size?: number }

const toAttachments = (rows?: ApiDetail['attachments']): SavedAttachment[] =>
  (rows ?? []).filter(a => a.file_path).map(a => ({ id: a.id, name: a.original_name ?? 'attachment', path: a.file_path!, size: a.size ?? undefined }));

interface ServiceDetail {
  record: ServiceRecord;
  attachments: SavedAttachment[];
  images: ExistingImage[];
}

export async function loadServiceFile(path: string): Promise<string> {
  const res = await api.get<Blob>('/p2p/files/download', { params: { path }, responseType: 'blob' });
  return URL.createObjectURL(res.data);
}

export async function fetchServiceDetail(id: number): Promise<ServiceDetail> {
  const d = (await api.get<ApiDetail>(`/p2p/services/${id}`)).data;
  const s = (v: number | null | undefined) => (v == null ? undefined : String(v));
  const kind: ServiceKind = d.service_type === 'soft_digital' ? 'soft'
    : d.service_type === 'other_operational' ? 'other'
      : d.classification === 'consumable' ? 'consumable' : 'trackable';
  const gst = d.gst_percentage == null || d.gst_percentage === '' ? undefined : Number(d.gst_percentage);
  return {
    attachments: toAttachments(d.attachments),
    images: toImages(d.images),
    record: {
      id: d.id,
      code: d.code,
      kind,
      created: d.created_at,
      status: d.status,
      active: d.status !== 'inactive',
      suppliers: (d.suppliers ?? []).filter(x => x.status !== 'inactive').map(supplierFromApi),
      savedLabels: {
        category: d.category?.name ?? undefined,
        segment: d.segment?.name ?? undefined,
        hsn: d.hsn?.hsn_code ? (d.hsn.description ? `${d.hsn.hsn_code} · ${d.hsn.description}` : d.hsn.hsn_code) : undefined,
        uom: d.uom?.title ? (d.uom.short_code ? `${d.uom.title} (${d.uom.short_code})` : d.uom.title) : undefined,
        dept: d.department?.name ?? undefined,
        hazClass: d.haz_class?.name ?? undefined,
        condition: d.condition?.title ?? undefined,
        packaging: d.packaging?.title ?? undefined,
      },
      vals: {
        name: d.name ?? '',
        desc: d.description ?? '',
        provider: d.provider_brand ?? undefined,
        make: d.provider_brand ?? undefined,
        category: s(d.category_id),
        segment: s(d.segment_id),
        hsn: s(d.hsn_id),
        uom: s(d.uom_id),
        dept: s(d.department_id),
        hazClass: s(d.haz_class_id),
        condition: s(d.condition_id),
        packaging: s(d.packaging_id),
        delivery: d.delivery_type ?? undefined,
        billing: d.billing_frequency ?? undefined,
        haz: d.haz_type ?? undefined,
        remark: d.remark ?? undefined,
        confidential: d.confidential_info ?? undefined,
        otype: kind === 'other' ? ((d.classification ?? 'professional') as OtherType) : undefined,
        gstPct: gst,
        gstId: d.gst_id != null ? String(d.gst_id) : undefined,
      },
    },
  };
}

export type CoreImage = { id: number } | { file: File };
interface CoreFiles { atts?: File[]; images?: CoreImage[] }

export async function saveServiceCore(args: {
  id?: number; kind: ServiceKind; vals: ServiceRecord['vals']; files: CoreFiles;
  removeAttachmentIds?: number[];
}): Promise<{ id: number; images: ExistingImage[]; attachments: SavedAttachment[] }> {
  const { id, kind, vals, files } = args;
  const fd = new FormData();
  const put = (k: string, v: string | number | boolean | null | undefined) => {
    if (v === undefined || v === null) return;
    fd.append(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
  };
  const type: ApiServiceType = kind === 'soft' ? 'soft_digital' : kind === 'other' ? 'other_operational' : 'self_consumable';
  if (id != null) put('id', id);
  put('service_type', type);
  put('name', vals.name.trim());
  put('description', vals.desc.trim());
  put('hsn_id', vals.hsn);
  put('uom_id', vals.uom);
  put('gst_id', vals.gstId);

  if (type === 'self_consumable') {
    put('classification', kind);
    put('provider_brand', (vals.make ?? '').trim());
    put('segment_id', vals.segment);
    put('haz_type', vals.haz);
    if (vals.haz === 'Hazardous') put('haz_class_id', vals.hazClass);
    put('condition_id', vals.condition);
    put('packaging_id', vals.packaging);
    put('confidential_info', vals.confidential ?? '');
    (files.images ?? []).forEach((it, i) => {
      if ('id' in it) fd.append(`images[${i}][id]`, String(it.id));
      else fd.append(`images[${i}][file]`, it.file);
      if (i === 0) fd.append(`images[${i}][is_primary]`, '1');
    });
  } else {
    put('provider_brand', (vals.provider ?? '').trim());
    put('category_id', vals.category);
    put('segment_id', vals.segment);
    put('remark', vals.remark ?? '');
    if (type === 'soft_digital') {
      put('delivery_type', vals.delivery);
    } else {
      put('classification', vals.otype ?? 'professional');
      put('department_id', vals.dept);
      put('billing_frequency', vals.billing);
    }
  }
  (files.atts ?? []).forEach(f => fd.append('attachment_files[]', f));
  (args.removeAttachmentIds ?? []).forEach(a => fd.append('remove_attachment_ids[]', String(a)));
  const res = await api.post<ApiDetail>('/p2p/services/step/core', fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return {
    id: res.data.id,
    images: toImages(res.data.images),
    attachments: toAttachments(res.data.attachments),
  };
}

const supplierPayload = (s: MappedSupplier) => {
  const intl = s.origin === 'international';
  return {
    vendor_id: Number(s.vendorId),
    origin: intl ? 'international' : 'domestic',
    price: s.price,
    ...(intl ? { currency: s.currency, exchange_rate: s.fx } : {}),
  };
};

export async function saveServiceSuppliersStep(id: number, suppliers: MappedSupplier[]): Promise<void> {
  await api.put(`/p2p/services/${id}/step/suppliers`, { suppliers: suppliers.map(supplierPayload) });
}

export async function addServiceSupplier(id: number, s: MappedSupplier): Promise<MappedSupplier> {
  const res = await api.post<ApiSupplierRow>(`/p2p/services/${id}/suppliers`, supplierPayload(s));
  return supplierFromApi(res.data);
}

export async function updateServiceSupplier(id: number, s: MappedSupplier): Promise<MappedSupplier> {
  const intl = s.origin === 'international';
  const res = await api.patch<ApiSupplierRow>(`/p2p/services/${id}/suppliers/${s.mapId}`, {
    price: s.price,
    ...(intl ? { currency: s.currency, exchange_rate: s.fx } : {}),
  });
  return supplierFromApi(res.data);
}

export const repriced = (prev: MappedSupplier[], next: MappedSupplier[]): MappedSupplier[] =>
  next.filter(s => {
    if (s.mapId == null) return false;
    const p = prev.find(x => x.mapId === s.mapId);
    return !!p && (p.price !== s.price || (p.currency ?? '') !== (s.currency ?? '') || (p.fx ?? 0) !== (s.fx ?? 0));
  });

export async function unmapServiceSupplier(id: number, mapId: number): Promise<void> {
  await api.patch(`/p2p/services/${id}/suppliers/${mapId}/status`, { status: 'inactive' });
}

export async function syncServiceSuppliers(id: number, prev: MappedSupplier[], next: MappedSupplier[]): Promise<MappedSupplier[]> {
  const keep = new Set(next.filter(s => s.mapId != null).map(s => s.mapId));
  for (const s of prev) if (s.mapId != null && !keep.has(s.mapId)) await unmapServiceSupplier(id, s.mapId);
  for (const s of repriced(prev, next)) await updateServiceSupplier(id, s);
  for (const s of next) if (s.mapId == null) await addServiceSupplier(id, s);
  return fetchServiceSuppliers(id);
}

export type ServiceCategoryRow = ServiceBundle['service_categories'][number] & { status?: string | null };

const categoryCache = new Map<string, Promise<ServiceCategoryRow[]>>();
export function loadServiceCategories(type: ApiServiceType, classification?: string, force = false): Promise<ServiceCategoryRow[]> {
  const key = `${type}:${classification ?? ''}`;
  if (!categoryCache.has(key) || force) {
    const p = api.get<ServiceCategoryRow[]>('/master/service_categories', {
      params: { service_type: type, ...(classification ? { classification } : {}) },
    }).then(r => (Array.isArray(r.data) ? r.data : [])
      .map(c => ({ id: c.id, name: c.name, service_type: c.service_type, classification: c.classification ?? null, status: c.status }))
      .sort((x, y) => x.name.localeCompare(y.name)));
    p.catch(() => { if (categoryCache.get(key) === p) categoryCache.delete(key); });
    categoryCache.set(key, p);
  }
  return categoryCache.get(key)!;
}
