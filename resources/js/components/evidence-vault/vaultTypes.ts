import type { SegmentItem } from '../ui/SegmentBadge';

export type VaultStatus = 'Verified' | 'Pending' | 'Expiring' | 'Signed';

export type ShipmentSendParty = 'buyer' | 'consignee' | 'both';

export type VaultTabKey = 'company-dd' | 'owner-kyc' | 'trade-licenses' | 'trade-documents' | 'shipment-agreements';

export type VaultGroupKey = 'standard' | 'case-to-case';

export type VaultRatio = { ratio: string; pct: number };

export interface VaultDoc {
  id: number;
  db_id?: number | null;
  po_id?: number | null;
  po_doc_id?: number | null;
  po_code?: string | null;
  doc_kind?: string | null;
  party?: string | null;
  signature_request_id?: number | null;
  sig_state?: string | null;
  name: string;
  reference?: string | null;
  authority?: string | null;
  issue_date?: string | null;
  expiry?: string | null;
  expiry_date?: string | null;
  attachment?: string | null;
  attachment_url?: string | null;
  status: VaultStatus;
  doc_code?: string | null;
  requirement?: 'M' | 'O' | null;
  certificate_url?: string | null;
  doc_status?: 'active' | 'inactive' | null;
}

export interface VaultShipmentDoc {
  sig_req_id: number;
  signature_request_id?: number | null;
  sig_state?: string | null;
  db_id?: number | null;
  doc_type?: string | null;
  name: string;
  required: string;
  status: 'Signed' | 'Pending' | 'Declined' | 'Recalled' | 'Expired' | 'Draft';
  uploaded_on: string;
  valid_upto: string;
  generated_at?: string | null;
  signed_url?: string | null;
  pi_id?: number | null;
  pi_code?: string | null;
  reminder_count?: number | null;
}

export interface VaultShipmentRow {
  id: number;
  shipment_id: string;
  opportunity_id: string;
  customer: string;
  consignee?: string;
  country: string;
  due_dil: VaultRatio;
  kyc: VaultRatio;
  trade_lic: VaultRatio;
  trade_docs: VaultRatio;
  agreement: VaultRatio;
  risk: 'Compliant' | 'Medium' | 'High';
  buyer_is_consignee?: boolean;
  buyer_is_supplier?: boolean;
  has_shipment?: boolean;
  trade_docs_buyer?: VaultShipmentDoc[];
  trade_docs_consignee?: VaultShipmentDoc[];
  agreements_buyer?: VaultShipmentDoc[];
  agreements_consignee?: VaultShipmentDoc[];
}

export type VaultDealCount = { d: number; t: number };

export interface VaultDealRatios { kyc: VaultDealCount; dd: VaultDealCount; tl: VaultDealCount; td: VaultDealCount; agr?: VaultDealCount }

export interface VaultDealPoRow {
  po_id: number;
  po_code: string;
  procurement_id?: string | null;
  po_date?: string | null;
  po_status?: string;
  po_total?: number;
  currency?: string | null;
  ratios?: VaultDealRatios;
  docs?: VaultDoc[];
  agreements?: VaultDoc[];
}

export interface VaultVendorDealRow {
  sr: number;
  shipment_id?: string;
  procurement_id?: string | null;
  po_code?: string;
  po_date?: string | null;
  po_status?: string;
  po_total?: number;
  currency?: string | null;
  pos?: VaultDealPoRow[];
  po_count?: number;
  customer?: string;
  consignee?: string;
  supplier: string;
  ratios: VaultDealRatios;
  docs?: VaultDoc[];
  agreements?: VaultDoc[];
}

export interface VaultMirrorCustomer {
  id: number;
  code?: string | null;
  name?: string | null;
  segment?: string | null;
  type?: string | null;
  risk?: string | null;
  country?: string | null;
  city?: string | null;
  contact?: string | null;
}

export interface VaultData {
  segment_rows?: SegmentItem[];
  same_as_customer?: boolean;
  mirror_customer?: VaultMirrorCustomer | null;
  party_contact?: { name?: string | null; email?: string | null } | null;
  total_documents: number;
  verified_signed: number;
  pending: number;
  company_dd_count: number;
  owner_kyc_count: number;
  trade_license_count: number;
  trade_documents_count: number;
  agreements_count?: number;
  total_shipments: number;
  company_dd: VaultDoc[];
  owner_kyc: VaultDoc[];
  trade_licenses: VaultDoc[];
  trade_documents: VaultDoc[];
  agreements?: VaultDoc[];
  shipment_agreements: VaultShipmentRow[];
  vendor_with_shipment?: VaultVendorDealRow[];
  vendor_without_shipment?: VaultVendorDealRow[];
  vendor_deal_ratios?: VaultDealRatios | null;
  last_updated: string;
  last_updated_at?: string | null;
}

export interface VaultTarget {
  id: string;
  db_id?: number;
  company: string;
  risk?: string;
  type?: string;
  segment?: string;
  segments?: string[];
  segmentItems?: { name: string; reg?: string | null }[];
  country?: string;
  contact?: string;
  contactCity?: string;
  email?: string;
  customerId?: string;
  customers?: { id?: number; code?: string | null; name?: string | null }[];
  sameAsCustomer?: boolean;
  mirrorCustomer?: VaultMirrorCustomer | null;
}

export const EMPTY_VAULT: VaultData = {
  total_documents: 0,
  verified_signed: 0,
  pending: 0,
  company_dd_count: 0,
  owner_kyc_count: 0,
  trade_license_count: 0,
  trade_documents_count: 0,
  agreements_count: 0,
  total_shipments: 0,
  company_dd: [],
  owner_kyc: [],
  trade_licenses: [],
  trade_documents: [],
  agreements: [],
  shipment_agreements: [],
  last_updated: '—',
};

export const isInactiveVaultDoc = (d: { doc_status?: string | null }) => d.doc_status === 'inactive';

type StdDoc = { doc_status?: string | null; attachment_url?: string | null };

export function withoutInactiveGaps<D extends StdDoc, T extends { company_dd: D[]; owner_kyc: D[]; trade_licenses: D[] }>(v: T): T {
  const keep = (rows: D[]) => rows.filter(d => !isInactiveVaultDoc(d) || !!d.attachment_url);
  const company_dd = keep(v.company_dd);
  const owner_kyc = keep(v.owner_kyc);
  const trade_licenses = keep(v.trade_licenses);
  if (company_dd.length === v.company_dd.length && owner_kyc.length === v.owner_kyc.length && trade_licenses.length === v.trade_licenses.length) return v;
  const counts = 'company_dd_count' in v ? { company_dd_count: company_dd.length, owner_kyc_count: owner_kyc.length, trade_license_count: trade_licenses.length } : {};
  return { ...v, company_dd, owner_kyc, trade_licenses, ...counts };
}
