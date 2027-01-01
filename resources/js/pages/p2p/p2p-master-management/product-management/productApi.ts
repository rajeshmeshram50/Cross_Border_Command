/* Product master API: every /products call of the list, the form, the view and the bulk import. */
import api from '../../../../api';
import { saveBlobResponse } from '../../../../utils/downloadFile';
import { writeProductMasterBundle } from './productBundleCache';

/* ── Masters bundle (segments, UOM, HSN, GST …) ── */

/** Downloads the bundle and refreshes its session cache. */
export async function fetchProductBundle<T>(): Promise<T> {
  const { data } = await api.get<T>('/products/master-bundle');
  writeProductMasterBundle(data);
  return data;
}

/* ── Supplier options (never in the bundle: mapped ones by id, the Map Supplier list by server search) ── */

export type VendorOptionParams = {
  /** Comma-separated supplier ids (the mapped ones). */
  ids?: string;
  origin?: string;
  segment_id?: string;
  q?: string;
  /** Comma-separated supplier ids to leave out (already mapped). */
  exclude?: string;
  per_page?: number;
};

export async function fetchVendorOptions<T>(params: VendorOptionParams): Promise<T[]> {
  const { data } = await api.get<{ data?: T[] }>('/products/vendor-options', { params });
  return data?.data ?? [];
}

export async function countVendorOptions(params: Omit<VendorOptionParams, 'per_page' | 'ids'>): Promise<number> {
  const { data } = await api.get<{ count?: number }>('/products/vendor-options', { params: { ...params, per_page: 1 } });
  return Number(data?.count ?? 0) || 0;
}

/* ── List ── */

export type ProductListParams = Record<string, unknown>;
export type ProductListResponse = {
  data?: Record<string, unknown>[];
  total?: number;
  counts?: { active?: number; inactive?: number };
};

export async function fetchProducts(params: ProductListParams, signal?: AbortSignal): Promise<ProductListResponse> {
  const { data } = await api.get<ProductListResponse>('/products', { params, signal });
  return data ?? {};
}

/** How many products match (a one-row request), for the filter drawer's "Show Results (N)". */
export async function countProducts(params: ProductListParams): Promise<number> {
  const { data } = await api.get<{ total?: number }>('/products', { params: { ...params, page: 1, per_page: 1 } });
  return Number(data?.total ?? 0) || 0;
}

/** Downloads the list as an Excel file; returns the file name. */
export async function exportProducts(params: ProductListParams): Promise<string> {
  const res = await api.get<Blob>('/products/export', { responseType: 'blob', params: { ...params, format: 'xlsx' } });
  return saveBlobResponse(res, `Products_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

/** The users who created products (the filter drawer's Created By list). */
export async function fetchProductOwners(): Promise<{ id: string; name: string }[]> {
  const { data } = await api.get<{ data?: Array<{ id: number; name: string }> }>('/products/owners');
  return (data?.data ?? []).map(o => ({ id: String(o.id), name: o.name }));
}

/* ── One product ── */

export async function fetchProduct<T>(id: number | string): Promise<T> {
  const { data } = await api.get<T>(`/products/${id}`);
  return data;
}

/** Where a product is used: open deals (segment change) and the codes / suppliers that lock its GST. */
export type ProductUsage = {
  in_po_or_spi?: boolean;
  latest_po_code?: string | null;
  latest_spi_code?: string | null;
  blocking_leads?: { opp_code: string; lead_id: number; product_id: number }[];
  gst_locked?: boolean;
  gst_lock_codes?: string[];
  gst_lock_suppliers?: string[];
};

export async function fetchProductUsage(id: number): Promise<ProductUsage> {
  const { data } = await api.get<{ data?: ProductUsage }>(`/products/${id}/usage`);
  return data?.data ?? {};
}

/* ── Form steps ── */

export type ProductCoreSaved = {
  id: number; product_code?: string;
  primary_image?: string | null; secondary_images?: string[] | null;
  primary_image_url?: string | null; secondary_images_url?: string[] | null;
  product_attachment?: string | null; product_attachment_url?: string | null;
  step_completed?: number;
};

/** Core step (creates the product the first time); the form data carries the images and attachment. */
export async function saveProductCore(fd: FormData): Promise<ProductCoreSaved> {
  const { data } = await api.post<ProductCoreSaved>('/products/step/core', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
  return data;
}

export async function saveProductSales(id: number, body: {
  base_price: number | null; gst_id: number | null; gst_amount: number | null; total_price: number | null; mark_bottom: string | null;
}): Promise<void> {
  await api.put(`/products/${id}/step/sales`, body);
}

/** Replaces the product's mapped suppliers. */
export async function saveProductVendors(id: number, vendors: Record<string, unknown>[]): Promise<void> {
  await api.put(`/products/${id}/step/vendors`, { vendors });
}

/* ── Bulk import ── */

/** Downloads the import template (built from this user's masters); returns the file name. */
export async function downloadProductImportTemplate(): Promise<string> {
  const res = await api.get<Blob>('/products/import/template', { responseType: 'blob' });
  return saveBlobResponse(res, 'Product_Import_Template.xlsx');
}

/** Checks (dryRun) or imports a filled template; skipInvalid saves the valid rows and reports the rest. */
export async function importProducts<T>(file: File, opts: { dryRun?: boolean; skipInvalid?: boolean } = {}): Promise<T> {
  const fd = new FormData();
  fd.append('file', file);
  if (opts.dryRun) fd.append('dry_run', '1');
  if (opts.skipInvalid) fd.append('skip_invalid', '1');
  const { data } = await api.post<T>('/products/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
  return data;
}
