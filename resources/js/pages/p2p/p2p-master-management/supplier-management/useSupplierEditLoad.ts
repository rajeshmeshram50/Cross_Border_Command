/* Supplier Edit: loads GET /vendors/{id} (or the request the list started on the Edit click) and turns it
 * into the form's values. The form applies them; this file only reads and cleans the response. */
import { useEffect, useState } from 'react';
import api from '../../../../api';
import { squashType, type ProductMappingRow } from './supplier-map-kit';
import { SUPPLIER_TYPE_OPTS } from './supplier-wizard-fields';
import { SUPPLIER_CATEGORY_OPTS } from './supplierCategory';
import type { ApiContact } from './useSupplierContacts';
import type { SupplierKycApi } from './useSupplierKyc';
import { takeVendorDetail } from './vendorBundleCache';

/** A segment reference document already uploaded for the supplier (GET /vendors/{id} segment_uploads). */
export type SegUploadRef = {
  category: string;
  doc_code?: string | null;
  attachment_url?: string | null;
  attachment_name?: string | null;
  expiry_date?: string | null;
  issue_date?: string | null;
};

type ApiAddress = ApiContact & {
  address_type?: string | null;
  address_line?: string | null; country_id?: number | null; state_id?: number | null;
  state_code?: string | null; city?: string | null; pincode?: string | null;
  google_location?: string | null;
};
type ApiMapping = {
  id: number; product_id?: number | null; product_code?: string | null; product_name?: string | null; batch_serial_lot?: string | null;
  purchase_price?: number | string | null; gst_percentage?: number | string | null; gst_amount?: number | string | null; total_amount?: number | string | null;
};
type ServiceLocks = Record<string, { name: string; services: string[] }>;
/** The supplier as GET /vendors/{id} sends it. */
export type ApiVendor = SupplierKycApi & {
  id: number;
  vendor_code?: string | null;
  company_name?: string | null; legal_name?: string | null; website?: string | null;
  gst_applicable?: string | null; gst_number?: string | null;
  vendor_type_id?: number | null; vendor_type_name?: string | null; risk_level_id?: number | null;
  vendor_types?: Array<{ id: number; name?: string | null }> | null;
  vendor_behaviour_id?: number | null; vendor_behaviour_name?: string | null; segment_id?: number | null;
  segment_ids?: Array<number | string> | string | null;
  compliance_behaviour_id?: number | null;
  classification_id?: number | null;
  primary_address?: ApiAddress | null;
  extra_contacts?: (ApiContact & { id: number })[];
  product_mappings?: ApiMapping[];
  supplier_category?: string | null;
  /* Edit locks from the server: segments / State / type in use on a deal, and required vs uploaded docs. */
  locked_segments?: Array<number | string> | null;
  locked_segment_reasons?: Record<string, string> | null;
  state_locked?: boolean | null;
  vendor_type_lock?: string | null;
  /* Supplier Types that serve a mapped service: type id -> its name and the service codes. */
  locked_type_ids?: ServiceLocks | null;
  segment_required_doc_keys?: Record<string, string[]> | null;
  uploaded_doc_keys?: string[] | null;
};
type Detail = { data?: ApiVendor; segment_uploads?: { data?: SegUploadRef[] } };

/** A saved type name as the form's Supplier Type option (older names differ in spacing / case). */
export const canonicalSupplierType = (name: string) =>
  SUPPLIER_TYPE_OPTS.find(o => o.value === name || squashType(o.value) === squashType(name))?.value ?? name;

const numStr = (n?: number | null): string => (n == null ? '' : String(n));
const objOr = <T extends object>(v: T | null | undefined, empty: T): T => (v && typeof v === 'object' ? v : empty);

/** The loaded supplier: the form's values, its Edit locks, and the raw record for the KYC and contact hooks. */
export type LoadedSupplier = ReturnType<typeof readSupplier>;

function readSupplier(v: ApiVendor, segUploads: SegUploadRef[]) {
  // Every saved type (vendor_types[]); an older payload only has the one vendor_type_name.
  const typeNames = v.vendor_types?.length ? v.vendor_types.map(t => t.name ?? '') : (v.vendor_type_name ?? '').split(',');
  const category = String(v.supplier_category ?? '').trim().toLowerCase();
  const segFromIds = Array.isArray(v.segment_ids)
    ? v.segment_ids.map(x => String(x)).filter(Boolean)
    : typeof v.segment_ids === 'string' ? v.segment_ids.split(',').map(s => s.trim()).filter(Boolean) : [];
  const pa = v.primary_address;
  return {
    vendor: v,
    segUploads,
    vendorCode: v.vendor_code ?? '',
    companyName: v.company_name ?? '',
    legalName: v.legal_name ?? '',
    website: v.website ?? '',
    gstApplicable: (v.gst_applicable === 'Yes' ? 'Yes' : 'No') as 'Yes' | 'No',
    gstNumber: v.gst_number ?? '',
    types: typeNames.map(t => canonicalSupplierType(t.trim())).filter(Boolean),
    riskLevel: numStr(v.risk_level_id),
    supplierCategory: SUPPLIER_CATEGORY_OPTS.find(o =>
      category === o.value || category.replace(/[\s-]+/g, '_').startsWith(o.value) || category.startsWith(o.label.toLowerCase()),
    )?.value ?? 'general',
    vendorBehaviour: v.vendor_behaviour_name ?? '',
    segment: segFromIds.length ? segFromIds : (v.segment_id ? [String(v.segment_id)] : []),
    complianceBehaviour: numStr(v.compliance_behaviour_id),
    lockedSegments: Array.isArray(v.locked_segments) ? v.locked_segments.map(String) : [],
    lockedSegmentReasons: objOr(v.locked_segment_reasons, {}),
    stateLocked: !!v.state_locked,
    typeLock: v.vendor_type_lock ?? null,
    serviceLockedTypes: objOr<ServiceLocks>(v.locked_type_ids, {}),
    segReqKeys: objOr(v.segment_required_doc_keys, {}),
    uploadedKeys: Array.isArray(v.uploaded_doc_keys) ? v.uploaded_doc_keys : [],
    address: pa ? {
      addressType: pa.address_type || 'Registered Office',
      registeredOffice: pa.address_line ?? '',
      country: numStr(pa.country_id),
      state: numStr(pa.state_id),
      stateCode: pa.state_code ?? '',
      city: pa.city ?? '',
      pincode: pa.pincode ?? '',
      googleLocation: pa.google_location ?? '',
    } : null,
    productMappings: (v.product_mappings ?? []).map((m): ProductMappingRow => ({
      id: String(m.id),
      productId: m.product_id ?? null,
      productCode: m.product_code ?? '',
      productName: m.product_name ?? '',
      hsnSacCode: '',
      segment: '',
      batchSerialLot: m.batch_serial_lot ?? '',
      purchasePrice: Number(m.purchase_price ?? 0),
      gstPercentage: Number(m.gst_percentage ?? 0),
      gstAmount: Number(m.gst_amount ?? 0),
      totalAmount: Number(m.total_amount ?? 0),
    })),
  };
}

/** Loads the supplier once for Edit; returns true while it loads. A failed load calls onFailed. */
export function useSupplierEditLoad(vendorId: number | null | undefined, opts: {
  onLoaded: (s: LoadedSupplier) => void;
  onFailed: () => void;
}) {
  const [loading, setLoading] = useState(!!vendorId);
  useEffect(() => {
    if (!vendorId) return;
    (async () => {
      try {
        // The list starts this request on the Edit click; opened from elsewhere, fetch it here.
        const root = (await (takeVendorDetail<Detail>(vendorId) ?? api.get<Detail>(`/vendors/${vendorId}`).then(r => r.data))) ?? {};
        if (!root.data) return;
        const refs = Array.isArray(root.segment_uploads?.data) ? root.segment_uploads.data : [];
        opts.onLoaded(readSupplier(root.data, refs));
      } catch {
        opts.onFailed();
      } finally {
        setLoading(false);
      }
    })();
    // Loads once per supplier; the callbacks only set the form's state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId]);
  return loading;
}
