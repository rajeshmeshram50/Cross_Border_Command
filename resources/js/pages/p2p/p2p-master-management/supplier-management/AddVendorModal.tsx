import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupTable,
  MasterPopupHeader, MasterPopupHeadButton, MasterPopupFooter, MasterRequiredMark,
  MasterField, MasterSelectField, MasterInput, MasterDateField, MasterFile, MasterFieldNote,
  MasterPopupTableBox, MasterPopupEmpty, MasterTable,
  MkSr, MkEntity, MkClip, MkDash, MkLine, MkPill, MkTag, MkCodeChip, MkActions, MkAction, MkRow, MkStack, MkBadge,
  MasterPopupSearch, MasterPopupAction, MasterPager,
  type MasterColumn,
} from '../../../../components/master-kit';
import { useIsClipped } from '../../../../components/ui/DataTable';
import SegmentBadge, { SEG_TAG_DARK, segmentLabel, SegmentNameBadge } from '../../../../components/ui/SegmentBadge';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import Tooltip from '../../../../components/ui/Tooltip';
import SearchClear from '../../../../components/ui/SearchClear';
import { Shimmer, ShimmerForm, ShimmerTable } from '../../../../components/ui/Shimmer';
import { useRuledSegments, type SegDocType } from '../../../../hooks/useRuledSegments';
import AttachPicker from '../../procurement-management/sourcing-tracker/AttachPicker';
import type { SegmentForm } from '../../../clm/compliance/ClmSegmentPage';
import { downloadFile } from '../../../../utils/downloadFile';
import { formatProductCode } from '../../../../utils/formatProductCode';
import {
  validateEmail, validatePincode, validateWebsite,
  validateGstin, validateIfsc, validateSwift, validateAccountNumber,
  validateTin, sanitizeTin, TIN_MAX,
} from '../../../../utils/fieldValidators';
import {
  readVendorMasterBundle,
  writeVendorMasterBundle,
  bustVendorMasterBundle,
  takeVendorDetail,
} from './vendorBundleCache';
import './add-vendor-modal.css';
/* Map Product / Map Service popups reuse the Product module's "Map Product Suppliers" popup
   (.apm-sup-*): the same Figma design. supplier-map.css holds only what Supplier does differently. */
import '../product-management/product-form.css';
import '../product-management/product-list.css';   // .prd-tbl / .prd-lp / .prd-lseg / .prd-lact - the Map Products table
import './supplier-map.css';
import './supplier-tabs.css';     // the underlined tab strip shared with the Supplier list
import './supplier-wizard.css';   // the Add / Edit Supplier wizard frame: header, stage cards, footer
import { serviceBucketOf, supplierTypeForBucket, type ServiceBucket } from './serviceMapping';
import { SVC_ICONS } from '../service-management/serviceIcons';
import { lazyPage } from '../../../../utils/lazyPage';

/* QA #49: Send for Signature pulls in the PDF viewer (pdfjs) and the CLM rich-text editor kit -
   over a megabyte the form never needs to open. Loaded on the first Send for Signature click
   instead, and kept mounted from then on exactly as before. */
const SalesCustomerSendForSignatureModal = lazyPage(() => import('../../../sales/core-masters/customer/SalesCustomerSendForSignatureModal'));

/* The "+" quick-add popups (a master record, a CLM segment) bring the Master page kit and the CLM
   page styles - ~300 KB used only on that click. Loaded on demand; the segment kit is warmed in
   the background once the form is ready (warmQuickAdds) so its click does not wait. */
const MasterRecordModal = lazyPage(() => import('../../../master/MasterRecordModal').then(m => ({ default: m.MasterRecordModal })));
const loadSegmentKit = () => Promise.all([
  import('../../../clm/compliance/ClmSegmentPage'),
  import('../../../clm/shared/clmShared'),
]);
type SegmentModalProps = ComponentProps<typeof import('../../../clm/compliance/ClmSegmentPage').SegmentModal>;
const SegmentModal = lazyPage(() => loadSegmentKit().then(([m, s]) => ({
  default: (p: SegmentModalProps) => <><style>{s.CLM_CSS}</style><m.SegmentModal {...p} /></>,
})));
// Only the segment "+" is reachable today (nothing opens quickAdd), so only its kit is warmed.
const warmQuickAdds = () => { void loadSegmentKit(); };

const AddProductModal = lazyPage(() => import('../product-management/AddProductModal'));

function validateContactNumber(value: string, label = 'Contact No', isIndia = false): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  if (!/^\d+$/.test(v))           return `${label} must contain digits only (no spaces, +, or punctuation)`;
  if (isIndia) {
    if (v.length !== 10)          return `${label} must be exactly 10 digits (after +91) — you entered ${v.length}`;
    if (!/^[6-9]/.test(v))        return `${label} must start with 6, 7, 8 or 9 — Indian mobile numbers do not begin with ${v[0]}`;
    return '';
  }
  if (v.length < 7 || v.length > 15) return `${label} must be 7 to 15 digits`;
  return '';
}

const digitsOnly = (raw: string, max = 15): string => (raw || '').replace(/\D/g, '').slice(0, max);

/** Contact number (Figma: one plain box). Digits only - 10 for an Indian supplier, up to 15 otherwise. */
function ContactNoInput(props: { value: string; onChange: (next: string) => void; isIndia: boolean }) {
  const max = props.isIndia ? 10 : 15;
  return (
    <MasterInput
      type="tel"
      placeholder="Enter contact number"
      inputMode="numeric"
      maxLength={max}
      value={props.value}
      onChange={e => props.onChange(digitsOnly(e.target.value, max))}
    />
  );
}

export const SUPPLIER_CATEGORY_OPTS: { value: string; label: string }[] = [
  { value: 'star',        label: 'Star Supplier' },
  { value: 'general',     label: 'General' },
  { value: 'high_risk',   label: 'High Risk' },
  { value: 'blacklisted', label: 'Blacklisted' },
];

export const SUPPLIER_BEHAVIOUR_OPTS: { value: string; label: string }[] = [
  { value: 'Genuine',                      label: 'Genuine' },
  { value: 'Cooperative & Responsive',     label: 'Cooperative & Responsive' },
  { value: 'Non Responsive & Inconsistent', label: 'Non Responsive & Inconsistent' },
  { value: 'Fraud Alert',                  label: 'Fraud Alert' },
];

export type SupplierPrefill = {
  origin?: 'domestic' | 'international';
  identity: { company_name?: string | null; legal_name?: string | null; segment_id?: number | null; gst_applicable?: 'Yes' | 'No' | null };
  address: {
    address_line?: string | null; country_id?: number | null; state_id?: number | null; state_code?: string | null; city?: string | null;
    google_location?: string | null; contact_name?: string | null; contact_no?: string | null; email?: string | null;
  };
};

export type VendorPayload = {
  vendorId?: number | null;
  companyName: string;
  legalName: string;
  vendorType: string;
  website: string;
  gstApplicable: 'Yes' | 'No';
  gstNumber: string;
  riskLevel: string;
  vendorBehaviour: string;
  segment: string[];
  complianceBehaviour: string;
  registeredOffice: string;
  country: string;
  state: string;
  stateCode: string;
  city: string;
  pincode: string;
  googleLocation: string;
  contactName: string;
  designation: string;
  contactNo: string;
  email: string;
  whatsappEnabled: boolean;
  dueDiligence: DueDiligenceRow[];
  ownerKyc: OwnerKycRow[];
  tradeLicenses: TradeLicenseRow[];
  bankAccounts: BankRow[];
  gstScrutiny: GstScrutinyRow[];
  tradeDocuments: TradeDocRow[];
  productMappings: ProductMappingRow[];
  mappedProductCodes: string[];
};

export type DueDiligenceRow = {
  id: string;
  code: string;              
  documentName: string;
  issuingAuthority: string;
  expiry: string;            
  mandatory: boolean;
  file: File | null;
  fileName: string;
  existingPath?: string;
  existingUrl?: string;
};

export type OwnerKycRow = {
  id: string;
  code: string;              
  documentName: string;
  issuingAuthority: string;
  documentNumber: string;
  issueDate: string;         
  expiry: string;
  status: 'Active' | 'Inactive';
  file: File | null;
  fileName: string;
  existingPath?: string;
  existingUrl?: string;
};

export type TradeLicenseRow = {
  id: string;
  code: string;              
  licenseType: string;       
  licenseNumber: string;
  issuingAuthority: string;
  issueDate: string;
  expiryDate: string;
  file: File | null;
  fileName: string;
  existingPath?: string;
  existingUrl?: string;
};

export type BankRow = {
  id: string;
  bankName: string;
  branchName: string;
  accountNumber: string;
  ifsc: string;
  branchAddress: string;
  chequeFile: File | null;
  chequeFileName: string;
  existingPath?: string;
  existingUrl?: string;
};

/* GST Status: the Figma's four values (the API takes all four). */
export type GstStatus = 'Active' | 'Inactive' | 'Suspended' | 'Cancelled';
const GST_STATUSES: GstStatus[] = ['Active', 'Inactive', 'Suspended', 'Cancelled'];
const toGstStatus = (v?: string | null): GstStatus => GST_STATUSES.find(x => x.toLowerCase() === String(v ?? '').trim().toLowerCase()) ?? 'Active';
const GST_STATUS_TONE: Record<GstStatus, 'green' | 'grey' | 'amber' | 'red'> = { Active: 'green', Inactive: 'grey', Suspended: 'amber', Cancelled: 'red' };
/* GET /vendors/{id}/gst-scrutiny meta: is the latest scrutiny inside the 3-month window? */
type GstScrutinyMeta = { is_fresh?: boolean; freshness_note?: string | null; count?: number };

export type GstScrutinyRow = {
  id: string;
  gstNumber: string;
  status: GstStatus;
  scrutinyDate?: string;   
  lastFilingDate: string;
  prevNonGst2aInvoice: string;
  redFlags: string;
};

export type TradeDocRow = {
  code: string;             
  name: string;             
  db_id: number | null;
  sendForSignature: boolean;
  status: 'N/A' | 'Sent' | 'Signed' | 'inprogress' | 'completed' | 'declined' | 'recalled' | 'expired';
  attachment: File | null;
  attachmentName: string;
  signatureRequestId?: number;
  signedUrl?: string;
  certificateUrl?: string;
  cooldownActive?: boolean;
  reminder_count?: number;
  last_reminder_sent_at?: string | null;
};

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

const EMPTY_MAPPING_DRAFT: ProductMappingDraft = {
  productId: '', productCode: '', productName: '', hsnSacCode: '', segment: '',
  batchSerialLot: '', purchasePrice: '', gstPercentage: '', gstAmount: '', totalAmount: '',
};

function recomputeMappingTotals(draft: ProductMappingDraft): ProductMappingDraft {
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
};

/** The product-list (lite) fields the Map Product picker shows; both product fetches use this. */
type ProductPickFields = { generic_name?: string | null; primary_image_url?: string | null; primary_image?: string | null; status?: string | null };
const productPickExtras = (r: ProductPickFields) => ({
  genericName: r.generic_name ?? '',
  imageUrl: r.primary_image_url || resolveFileUrl(r.primary_image),
  active: r.status == null ? undefined : String(r.status).toLowerCase() === 'active',
});

/** The Map Product picker: the products this supplier may map (GET /vendors/{id}/mappable-products - in its
    saved segments, not mapped yet; the server decides). Thumbnail, generic name and the segment's regulatory
    level are not in that list, so they come from the product list (lite). */
/** An international supplier's pricing (GET mappable-products meta): its currency and default INR rate. The
    server prices the mapping in that currency with no GST, so the Map form shows the same. */
type MappingPricing = { currency: string; rate: number | null };

async function loadMappableProducts(vendorId: number): Promise<{ opts: ProductMappingOpt[]; pricing: MappingPricing | null }> {
  type Mappable = {
    product_id: number; product_code?: string | null; product_name?: string | null; hsn_sac_code?: string | null;
    segment_id?: number | null; segment?: string | null; gst_percentage?: number | string | null; status?: string | null;
  };
  type Lite = {
    id: number; base_price?: number | string | null;
    segment?: { regulatory_status?: string } | null;
  } & ProductPickFields;
  const [mappable, lite] = await Promise.all([
    api.get<{ data?: Mappable[]; meta?: { origin?: string | null; currency?: string | null; default_exchange_rate?: number | string | null } }>(`/vendors/${vendorId}/mappable-products`, { params: { limit: 200 } }),
    api.get<{ data?: Lite[] } | Lite[]>('/products?per_page=500&lite=1').catch(() => null),
  ]);
  const liteRows = lite ? (Array.isArray(lite.data) ? lite.data : (lite.data?.data ?? [])) : [];
  const liteById = new Map(liteRows.map(r => [r.id, r]));
  const meta = mappable.data?.meta;
  const rate = Number(meta?.default_exchange_rate);
  const pricing: MappingPricing | null = meta?.origin === 'international' && meta.currency && meta.currency !== 'INR'
    ? { currency: meta.currency, rate: Number.isFinite(rate) && rate > 0 ? rate : null }
    : null;
  const opts = (mappable.data?.data ?? []).map(r => {
    const extra = liteById.get(r.product_id);
    const reg = extra?.segment?.regulatory_status ?? null;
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
      basePrice:     extra?.base_price != null ? String(extra.base_price) : '',
      gstPercentage: r.gst_percentage != null ? String(r.gst_percentage) : '',
      ...productPickExtras({ ...(extra ?? {}), status: r.status ?? extra?.status }),
    };
  });
  return { opts, pricing };
}

type StepKey = 1 | 2 | 3;
type IdTab = 'identification' | 'address';
export type KycTab = 'company' | 'owner' | 'license' | 'bank' | 'gst';

const KYC_TAB_ORDER: KycTab[] = ['company', 'owner', 'license', 'bank', 'gst'];

type TradeTab = 'kyc' | 'trade';

const SEED_DD: DueDiligenceRow[] = [];

const SEED_TRADE_LICENSE: TradeLicenseRow[] = [];

/** `off`: shown but not selectable yet (a supplier that already has it can still untick it). */
type SupplierTypeOpt = { value: string; label: string; off?: boolean };
type SupplierTypeNode = SupplierTypeOpt | { group: string; items: SupplierTypeOpt[] };
const SUPPLIER_TYPE_TREE: SupplierTypeNode[] = [
  { value: 'Material/ Goods',       label: 'Material/ Goods' },
  { value: 'FFD/ Transporter',      label: 'FFD/ Transporter', off: true },
  { value: 'Soft Service Provider', label: 'Soft Service Provider' },
  { group: 'Self Consumable Service Provider', items: [
    { value: 'Trackable Services',  label: 'Trackable Services' },
    { value: 'Consumable Services', label: 'Consumable Services' },
  ] },
  { group: 'Other Operational Service Provider', items: [
    { value: 'Professional Services', label: 'Professional Services' },
    { value: 'Utility Services',      label: 'Utility Services' },
    { value: 'Facility Services',     label: 'Facility Services' },
    { value: 'Maintenance Services',  label: 'Maintenance Services' },
    { value: 'Outsourcing Services',  label: 'Outsourcing Services' },
  ] },
];
const SUPPLIER_TYPE_OPTS: { value: string; label: string }[] =
  SUPPLIER_TYPE_TREE.flatMap(n => 'group' in n ? n.items : [n]);

const squashType = (s: string) => s.replace(/\s+/g, '').toLowerCase();

const canonicalSupplierType = (name: string) =>
  SUPPLIER_TYPE_OPTS.find(o => o.value === name || squashType(o.value) === squashType(name))?.value ?? name;
/** A form's field errors, by the form's own field keys. */
type FieldErrs = Record<string, string>;
/** A 422's field errors renamed to a form's keys (API field -> form key; "x.0" counts as "x"). Fields the form
    does not show are left out - the toast still carries the server's message. */
const apiFieldErrors = (err: unknown, keys: Record<string, string>): FieldErrs => {
  const errors = (err as { response?: { data?: { errors?: Record<string, string[]> } } })?.response?.data?.errors ?? {};
  const out: FieldErrs = {};
  for (const [field, msgs] of Object.entries(errors)) {
    const key = keys[field] ?? keys[field.replace(/\.\d+$/, '')];
    if (key && msgs?.[0] && !out[key]) out[key] = msgs[0];
  }
  return out;
};
/* API field -> form field, per form. */
const IDENTITY_ERR_KEYS: Record<string, string> = {
  company_name: 'companyName', legal_name: 'legalName', website: 'website',
  vendor_type: 'vendorType', vendor_type_id: 'vendorType', vendor_type_ids: 'vendorType',
  segment_id: 'segment', segment_ids: 'segment', risk_level_id: 'riskLevel',
  vendor_behaviour: 'vendorBehaviour', vendor_behaviour_id: 'vendorBehaviour',
  gst_number: 'gstNumber', 'address.state_code': 'gstNumber', 'address.address_line': 'registeredOffice',
  'address.country_id': 'country', 'address.state_id': 'state', 'address.city': 'city', 'address.google_location': 'googleLocation',
};
const BANK_ERR_KEYS: Record<string, string> = {
  bank_name: 'bankName', branch_name: 'branchName', account_number: 'accountNumber',
  ifsc: 'ifsc', swift_code: 'ifsc', branch_address: 'branchAddress', cheque: 'cheque',
};
const GST_ERR_KEYS: Record<string, string> = {
  gst_number: 'gstNumber', last_filing_date: 'lastFilingDate', prev_non_gst_2a_invoice: 'prevNonGst2aInvoice', red_flags: 'redFlags',
};
const CONTACT_ERR_KEYS: Record<string, string> = {
  contact_name: 'name', designation: 'designation', contact_no: 'phone', email: 'email',
  'primary_address.contact_name': 'name', 'primary_address.designation': 'designation',
  'primary_address.contact_no': 'phone', 'primary_address.email': 'email',
};

const supplierTypeId = (name: string, opts: { value: string; label: string }[]) => {
  const hit = opts.find(o => o.label === name) ?? opts.find(o => squashType(o.label) === squashType(name));
  const id = hit ? Number(hit.value) : NaN;
  return Number.isFinite(id) && id > 0 ? id : null;
};

const KYC_TAB_ICON: Record<KycTab, ReactNode> = {
  company: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>,
  owner:   <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="11" r="2.5" /><line x1="14" y1="10" x2="18" y2="10" /><line x1="14" y1="14" x2="18" y2="14" /><path d="M5.5 17a3.5 3.5 0 0 1 7 0" /></svg>,
  license: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><polyline points="8.2 13.9 7 22 12 19 17 22 15.8 13.9" /></svg>,
  bank:    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="22" x2="21" y2="22" /><line x1="6" y1="18" x2="6" y2="11" /><line x1="10" y1="18" x2="10" y2="11" /><line x1="14" y1="18" x2="14" y2="11" /><line x1="18" y1="18" x2="18" y2="11" /><polygon points="12 2 20 7 4 7" /></svg>,
  gst:     <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2l8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z" /><path d="M9 12l2 2 4-4" /></svg>,
};

/* How long segment picking must pause before the segment document rules are fetched. */
const SEG_DOCS_DEBOUNCE_MS = 350;

/* Step 2 tabs, in order; GST Scrutiny shows only for a GST-registered supplier. */
const KYC_TABS: { key: KycTab; label: string }[] = [
  { key: 'company', label: 'Company Due Diligence' },
  { key: 'owner', label: 'Owner KYC' },
  { key: 'license', label: 'Trade Licence' },
  { key: 'bank', label: 'Bank Details' },
  { key: 'gst', label: 'GST Scrutiny' },
];

const KYC_TAB_TITLE: Record<string, string> = {
  company: 'Company Due Diligence',
  owner:   'Owner KYC',
  license: 'Trade Licence',
  bank:    'Supplier Bank Details',
  gst:     'GST Scrutiny',
};
const KYC_TAB_SUB: Record<string, string> = {
  company: 'Licenses, statutory documents, and compliance proofs',
  owner:   'Identity & address proofs for owners / directors',
  license: 'Export / import licences and registrations',
  bank:    'Account, IFSC, and cancelled cheque proof',
  gst:     'GST registration & compliance checks',
};

export default function AddVendorModal(props: {
  vendorId?: number | null;
  initialStep?: StepKey;
  initialKycTab?: KycTab;
  scope?: 'domestic' | 'international';
  vendorCodeHint?: string | null;
  /** The list row's active service-mapping count, shown on the Map button until the form's own list lands. */
  mappedServicesHint?: number;
  canMapProducts?: boolean;
  prefill?: SupplierPrefill | null;
  convertSupplierId?: number | null;
  /** Pre-selects the Supplier Type on a new supplier (e.g. the service being mapped). */
  initialSupplierType?: string | null;
  onClose: () => void;
  onSubmit: (payload: VendorPayload) => void;
}) {
  const { onClose, onSubmit, vendorId: initialVendorId, initialStep, initialKycTab, scope, vendorCodeHint } = props;
  const canMapProducts = props.canMapProducts !== false;
  const toast = useToast();
  const confirm = useConfirm();
  const isEdit = !!initialVendorId;

  const [step, setStep] = useState<StepKey>(isEdit && initialStep ? initialStep : 1);
  const [idTab,    setIdTab]    = useState<IdTab>('identification');
  const [kycTab,   setKycTab]   = useState<KycTab>(initialKycTab && initialKycTab !== 'gst' ? initialKycTab : 'company');
  const pendingGstTab = useRef(initialKycTab === 'gst');
  const [tradeTab, setTradeTab] = useState<TradeTab>('kyc');
  const [prevOpen, setPrevOpen] = useState(false);

  type Opt = { value: string; label: string; reg?: string; code?: string };
  const [vendorTypeOpts, setVendorTypeOpts]     = useState<Opt[]>([]);
  const [riskLevelOpts,  setRiskLevelOpts]      = useState<Opt[]>([]);
  const [behaviourOpts,  setBehaviourOpts]      = useState<Opt[]>([]);
  const [segmentOpts,    setSegmentOpts]        = useState<Opt[]>([]);
  const [countryOpts,    setCountryOpts]        = useState<Opt[]>([]);
  const [stateRows, setStateRows] = useState<Array<{
    id: string;
    name: string;
    country_id: string;
  }>>([]);
  const [stateCodeRows, setStateCodeRows] = useState<Array<{
    id: string;
    state_id: string;
    state_code: string;
    state_name: string;
    country_id: string;
  }>>([]);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const clearFieldError = (k: string) => {
    setFieldErrors(prev => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  const COMPANY_NAME_SQL_RE = /(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/gi;
  const COMPANY_NAME_INVALID_RE = /[^\p{L}\p{N}\s\-.,()&/'%]/gu;
  const COMPANY_NAME_MAX = 100;
  const handleCompanyNameChange = (
    raw: string,
    fieldKey: 'companyName' | 'legalName',
    setter: (v: string) => void,
  ) => {
    let cleaned = raw.replace(/[<>]/g, '');
    const afterAngles = cleaned;
    cleaned = cleaned.replace(COMPANY_NAME_SQL_RE, '');
    const afterSql = cleaned;
    cleaned = cleaned.replace(COMPANY_NAME_INVALID_RE, '');
    if (cleaned.length > COMPANY_NAME_MAX) cleaned = cleaned.slice(0, COMPANY_NAME_MAX);
    setter(cleaned);
    if (cleaned === raw) {
      clearFieldError(fieldKey);
      return;
    }
    let msg: string;
    if (afterAngles !== raw)        msg = 'HTML characters (< or >) are not allowed';
    else if (afterSql !== afterAngles) msg = 'SQL-like patterns are not allowed';
    else                            msg = "Use letters, numbers, spaces, and . , - ( ) & / ' % only";
    setFieldErrors(prev => ({ ...prev, [fieldKey]: msg }));
  };

  const applySanitizer = (
    raw: string,
    fieldKey: string,
    setter: (v: string) => void,
    sanitizer: (raw: string) => SanitizeResult,
  ) => {
    const { cleaned, error } = sanitizer(raw);
    setter(cleaned);
    if (error) setFieldErrors(prev => ({ ...prev, [fieldKey]: error }));
    else clearFieldError(fieldKey);
  };

  const [quickAdd, setQuickAdd] = useState<VendorMasterSlug | null>(null);

  const [segAdd, setSegAdd] = useState<{ nextCode: string; segments: { name: string; regulatory_status?: string }[] } | null>(null);
  const [segAddLoading, setSegAddLoading] = useState(false);
  const openSegmentAdd = async () => {
    if (segAddLoading) return;
    setSegAddLoading(true);
    try {
      const [{ data }, [segKit]] = await Promise.all([
        api.get<{ data: { code: string; name: string; regulatory_status?: string }[] }>('/clm/segments', { params: { lite: 1 } }),
        loadSegmentKit(),
      ]);
      const segRows = data.data ?? [];
      setSegAdd({ nextCode: segKit.nextSegmentCode(segRows), segments: segRows });
    } catch {
      setSegAdd({ nextCode: 'SG-001', segments: [] });
    } finally {
      setSegAddLoading(false);
    }
  };

  const [vendorId, setVendorId] = useState<number | null>(initialVendorId ?? null);
  const [vendorCode, setVendorCode] = useState<string>(vendorCodeHint ?? '');
  const [saving,   setSaving]   = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(isEdit);
  const [mastersLoading, setMastersLoading] = useState<boolean>(true);
  // Once the form has its data, fetch the "+" quick-add popups' code while the browser is idle.
  useEffect(() => {
    if (loadingEdit || mastersLoading) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warmQuickAdds, { timeout: 3000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(warmQuickAdds, 1000);
    return () => window.clearTimeout(t);
  }, [loadingEdit, mastersLoading]);

  const [companyName, setCompanyName] = useState('');
  const [legalName,   setLegalName]   = useState('');
  const [vendorType,  setVendorType]  = useState(() => (!props.vendorId && props.initialSupplierType) || '');
  /* Supplier Type is multi-select (Figma): vendorType is the first pick, extraVendorTypes the rest. Every pick
     is saved (vendor_type_ids[]); savedVendorTypes is what the API holds, so mapping follows the saved types. */
  const [extraVendorTypes, setExtraVendorTypes] = useState<string[]>([]);
  const [savedVendorTypes, setSavedVendorTypes] = useState<string[]>([]);
  const pickedTypes = vendorType ? [vendorType, ...extraVendorTypes] : extraVendorTypes;
  const typeKey = (list: string[]) => list.map(squashType).sort().join('|');
  const typeUnsaved = typeKey(pickedTypes) !== typeKey(savedVendorTypes);
  const isGoodsSupplier = savedVendorTypes.some(t => squashType(t) === squashType('Material/ Goods'));
  /* The services bucket of the first saved service type (a supplier maps one bucket of services). */
  const serviceBucket = savedVendorTypes.map(serviceBucketOf).find(b => b !== null) ?? null;
  const canMapAnything = isGoodsSupplier || serviceBucket !== null;
  /* Header button label from the types picked right now (Figma sfSyncMapBtn): Material/ Goods maps
     products, a service type maps services, both = "Product / Service"; FFD / none hides the button. */
  const picksGoods = pickedTypes.some(t => squashType(t) === squashType('Material/ Goods'));
  const picksService = pickedTypes.some(t => serviceBucketOf(t) !== null);
  const mapLabel = picksGoods && picksService ? 'Product / Service' : picksGoods ? 'Product' : 'Service';
  /* The supplier's mapped services for the previous-stages summary (the wizard holds products only). */
  const [mappedServices, setMappedServices] = useState<{ code: string; name: string }[]>([]);
  const [mappedServicesReady, setMappedServicesReady] = useState(false);
  const [website,     setWebsite]     = useState('');
  const [supplierCategory, setSupplierCategory] = useState('general');
  const [gstApplicable, setGstApplicable] = useState<'Yes' | 'No'>('No');
  const [gstNumber,     setGstNumber]     = useState('');
  const kycTabOrder = useMemo(
    () => (gstApplicable === 'Yes' ? KYC_TAB_ORDER : KYC_TAB_ORDER.filter(t => t !== 'gst')),
    [gstApplicable],
  );
  const [riskLevel,   setRiskLevel]   = useState('');
  const [vendorBehaviour, setVendorBehaviour] = useState('');
  const supplierBehaviourOptions = useMemo(() => {
    const base = behaviourOpts.length ? behaviourOpts : SUPPLIER_BEHAVIOUR_OPTS;
    return vendorBehaviour && !base.some(o => o.value.toLowerCase() === vendorBehaviour.toLowerCase())
      ? [...base, { value: vendorBehaviour, label: vendorBehaviour }]
      : base;
  }, [behaviourOpts, vendorBehaviour]);
  const [segment,     setSegment]     = useState<string[]>([]);
  const [lockedSegments, setLockedSegments] = useState<string[]>([]);
  const [lockedSegmentReasons, setLockedSegmentReasons] = useState<Record<string, string>>({});
  const savedSegmentRef = useRef<string[]>([]);
  const [segReqKeys, setSegReqKeys] = useState<Record<string, string[]>>({});
  const [uploadedKeys, setUploadedKeys] = useState<string[]>([]);
  const { ruledIds: ruledSegIds, typesById: segTypesById, loaded: segRulesLoaded } = useRuledSegments(true);
  const [expandedSegBadges, setExpandedSegBadges] = useState<Set<string>>(new Set());
  const toggleSegBadge = (id: string) => setExpandedSegBadges(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const [complianceBehaviour, setComplianceBehaviour] = useState('');

  type SegDocRow = { id:number; code:string; name:string; authority?:string|null; authority_list?:string[]|null; expiry?:string|null; status?:string; requirement:'M'|'O' };
  type SegmentDocs = { kyc: SegDocRow[]; dd: SegDocRow[]; tl: SegDocRow[]; td: SegDocRow[]; qc: SegDocRow[] };
  const EMPTY_SEG_DOCS: SegmentDocs = { kyc:[], dd:[], tl:[], td:[], qc:[] };
  const [segmentDocs, setSegmentDocs] = useState<SegmentDocs>(EMPTY_SEG_DOCS);
  const [segmentDocsLoading, setSegmentDocsLoading] = useState(false);

  type SegRefUpload = { file: File | null; url: string; name: string; expiry?: string; issue?: string };
  const [segmentRefUploads, setSegmentRefUploads] = useState<Record<string, SegRefUpload>>({});

  const [bundledSegUploads, setBundledSegUploads] = useState<any[] | null>(null);

  const SUB_TO_CAT_V: Record<string, 'kyc' | 'dd' | 'tl'> = {
    company: 'dd',
    owner:   'kyc',
    license: 'tl',
  };
  const persistSegmentRefUpload = async (refKey: string, file: File, docName: string, expiryDate?: string, issueDate?: string) => {
    const ownerId = vendorId || initialVendorId || null;
    if (!ownerId) {
      toast.error(
        'Save Step 1 first',
        'The supplier has to exist before documents can be attached to it. Save Supplier Legal Identity, then upload.',
      );
      throw new Error('vendor not saved');
    }
    const [sub, doc_code] = refKey.split('::');
    const category = SUB_TO_CAT_V[sub];
    if (!category || !doc_code) return;
    const fd = new FormData();
    fd.append('category', category);
    fd.append('doc_code', doc_code);
    fd.append('doc_name', docName || doc_code);
    if (issueDate) fd.append('issue_date', issueDate);
    if (expiryDate) fd.append('expiry_date', expiryDate);
    fd.append('attachment', file);
    try {
      const { data } = await api.post(`/segment-uploads/supplier/${ownerId}`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const guardKey = `${category}|${doc_code}`;
      setUploadedKeys(prev => (prev.includes(guardKey) ? prev : [...prev, guardKey]));

      const row = data?.data;
      if (row?.attachment_url) {
        setSegmentRefUploads(prev => {
          const existing = prev[refKey];
          if (existing?.url && existing.url.startsWith('blob:')) {
            try { URL.revokeObjectURL(existing.url); } catch {}
          }
          return {
            ...prev,
            [refKey]: { file: null, url: row.attachment_url, name: row.attachment_name || file.name, expiry: row.expiry_date || expiryDate || undefined, issue: row.issue_date || issueDate || undefined },
          };
        });
      }
    } catch (e: any) {
      const status = e?.response?.status;
      const body   = e?.response?.data;
      const detail = body?.errors
        ? Object.values(body.errors as Record<string, string[]>).flat()[0]
        : body?.message;
      toast.error(
        status === 403 ? 'Not allowed' : 'Upload failed',
        detail || 'The document could not be saved. Please try again.',
      );
      setSegmentRefUploads(prev => {
        const existing = prev[refKey];
        if (existing?.url && existing.url.startsWith('blob:')) {
          try { URL.revokeObjectURL(existing.url); } catch {}
        }
        const next = { ...prev };
        delete next[refKey];
        return next;
      });
      throw e;
    }
  };

  const [addressType, setAddressType] = useState('Registered Office');
  const [registeredOffice, setRegisteredOffice] = useState('');
  const [country,   setCountry]   = useState('');
  const [state,     setState]     = useState('');
  const [stateCode, setStateCode] = useState('');
  const [stateLocked, setStateLocked] = useState(false);
  const [typeLock, setTypeLock] = useState<string | null>(null);
  const lockToast = () => toast.warning(
    'Can’t change this',
    'This supplier is already used in a Purchase Order.',
  );
  const typeLockToast = () => toast.warning(
    'Can’t change this',
    `This supplier is already on ${typeLock === 'spi' ? 'a Supplier Invoice' : 'a Purchase Order'}, so its Supplier Type is fixed.`,
  );
  const [city,      setCity]      = useState('');
  const [pincode,   setPincode]   = useState('');
  const [googleLocation, setGoogleLocation] = useState('');
  const mapsLinkOk = /^https?:\/\/[^\s]+$/i.test(googleLocation.trim());

  const stateOpts = useMemo<Opt[]>(() => {
    const filtered = country
      ? stateRows.filter(r => r.country_id === country)
      : stateRows;
    return filtered
      .map(r => ({ value: r.id, label: r.name }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [stateRows, country]);
  const effectiveScope: 'domestic' | 'international' | null = useMemo(() => {
    const name = (countryOpts.find(o => o.value === country)?.label ?? '').trim().toLowerCase();
    if (name) return name === 'india' ? 'domestic' : 'international';
    return scope ?? null;   
  }, [country, countryOpts, scope]);

  const countryScopeLocked = effectiveScope === 'domestic';

  const scopedCountryOpts = useMemo<Opt[]>(() => {
    if (!effectiveScope) return countryOpts;
    const isIndia = (o: Opt) => String(o.label).trim().toLowerCase() === 'india';
    return effectiveScope === 'domestic'
      ? countryOpts.filter(isIndia)
      : countryOpts.filter(o => !isIndia(o));
  }, [countryOpts, effectiveScope]);

  useEffect(() => {
    if (isEdit || scope !== 'domestic' || country || countryOpts.length === 0) return;
    const india = countryOpts.find(o => String(o.label).trim().toLowerCase() === 'india');
    if (!india) return;
    setCountry(india.value);
    setState('');
    setStateCode('');
  }, [scope, isEdit, countryOpts, country]);

  const scopeLockToast = () => toast.info(
    'Country is fixed',
    isEdit
      ? 'This is a domestic supplier — GST and State Code are tied to India. Changing the country would change which documents apply, so it is set at creation.'
      : 'You chose Domestic, so this supplier is registered in India. Close and add them as an International supplier to pick another country.',
  );

  const supplierDocType: SegDocType = useMemo(() => {
    const name = (countryOpts.find(o => o.value === country)?.label ?? '').trim();
    if (!name) return scope === 'domestic' ? 'domestic' : 'international';
    return name === 'India' ? 'domestic' : 'international';
  }, [country, countryOpts, scope]);
  const isInternational = supplierDocType === 'international';
  const disabledSegmentIds = useMemo(() => {
    if (!segRulesLoaded) return [] as string[];
    return segmentOpts.map(o => o.value).filter(v => {
      if (!ruledSegIds.has(v)) return true;                 
      if (!country) return false;                           
      if (segment.includes(v)) return false;                
      const t = segTypesById.get(String(v));
      return !!t && t.size > 0 && !t.has(supplierDocType);  
    });
  }, [segRulesLoaded, segmentOpts, ruledSegIds, country, segment, segTypesById, supplierDocType]);

  const segText = (id: string) => { const o = segmentOpts.find(x => x.value === String(id)); return o ? segmentLabel(o.label, o.reg) : String(id); };

  const sortedSegmentOpts = useMemo(() => {
    const disabled = new Set(disabledSegmentIds);
    const rank = (v: string): number => {
      if (segment.includes(v)) return 0;
      if (!disabled.has(v)) return 1;
      return ruledSegIds.has(v) ? 2 : 3;
    };
    return [...segmentOpts].sort((a, b) => {
      const d = rank(a.value) - rank(b.value);
      return d !== 0 ? d : String(a.label).localeCompare(String(b.label));
    });
  }, [segmentOpts, disabledSegmentIds, segment, ruledSegIds]);

  const segmentDisabledHint = country
    ? `not available for a ${supplierDocType === 'domestic' ? 'Domestic' : 'International'} supplier — no matching rule in the Document Control Panel`
    : 'no document rule defined in the Document Control Panel yet';
  const [contactName, setContactName] = useState('');
  const [designation, setDesignation] = useState('');
  const [contactNo,   setContactNo]   = useState('');
  const [email,       setEmail]       = useState('');

  useEffect(() => {
    const pf = props.prefill;
    if (isEdit || !pf) return;
    const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
    if (pf.identity.company_name) setCompanyName(s(pf.identity.company_name));
    if (pf.identity.legal_name) setLegalName(s(pf.identity.legal_name));
    if (pf.identity.segment_id) setSegment([s(pf.identity.segment_id)]);
    if (pf.identity.gst_applicable) setGstApplicable(pf.identity.gst_applicable);
    const a = pf.address;
    if (a.address_line) setRegisteredOffice(s(a.address_line));
    if (a.country_id) setCountry(s(a.country_id));
    if (a.state_id) setState(s(a.state_id));
    if (a.state_code) setStateCode(s(a.state_code));
    if (a.city) setCity(s(a.city));
    if (a.google_location) setGoogleLocation(s(a.google_location));
    if (a.contact_name) setContactName(s(a.contact_name));
    if (a.contact_no) setContactNo(s(a.contact_no));
    if (a.email) setEmail(s(a.email));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [whatsappEnabled, setWhatsappEnabled] = useState(true);
  const [attachment, setAttachment] = useState<File | null>(null);
  type PrimarySnapshot = { name: string; designation: string; phone: string; email: string; whatsapp: boolean; attachmentName: string; attachmentHref: string };
  const [savedPrimary, setSavedPrimary] = useState<PrimarySnapshot | null>(null);
  const [editingPrimary, setEditingPrimary] = useState(false);
  const [primaryAttachmentPath, setPrimaryAttachmentPath] = useState<string>('');
  const [primaryAttachmentUrl, setPrimaryAttachmentUrl] = useState<string>('');

  type ContactRow = {
    id: number;
    name: string;
    designation: string;
    phone: string;
    email: string;
    whatsapp: boolean;
    attachmentName: string;
    attachmentPath?: string;
    attachmentUrl?: string;
    attachmentFile?: File | null;
  };
  const [extraContacts, setExtraContacts] = useState<ContactRow[]>([]);

  const [contactPopupOpen, setContactPopupOpen] = useState(false);
  const [contactDraft, setContactDraft] = useState<Omit<ContactRow, 'id'>>({
    name: '', designation: '', phone: '', email: '', whatsapp: true, attachmentName: '', attachmentFile: null,
  });

  const [ddRows,      setDdRows]      = useState<DueDiligenceRow[]>(SEED_DD);
  const [ownerRows,   setOwnerRows]   = useState<OwnerKycRow[]>([]);
  const [licenseRows, setLicenseRows] = useState<TradeLicenseRow[]>(SEED_TRADE_LICENSE);
  const [bankRows,    setBankRows]    = useState<BankRow[]>([]);
  const [gstRows,     setGstRows]     = useState<GstScrutinyRow[]>([]);

  type DdDraft     = Omit<DueDiligenceRow, 'id' | 'code'>;
  type OwnerDraft  = Omit<OwnerKycRow,    'id' | 'code'>;
  type LicDraft    = Omit<TradeLicenseRow,'id' | 'code'>;
  type BankDraft   = Omit<BankRow,        'id'>;
  type GstDraft    = Omit<GstScrutinyRow, 'id'>;
  const EMPTY_DD_DRAFT: DdDraft = { documentName: '', issuingAuthority: '', expiry: 'N/A', mandatory: false, file: null, fileName: '' };
  const EMPTY_OWNER_DRAFT: OwnerDraft = { documentName: '', issuingAuthority: '', documentNumber: '', issueDate: '', expiry: '', status: 'Active', file: null, fileName: '' };
  const EMPTY_LIC_DRAFT: LicDraft = { licenseType: '', licenseNumber: '', issuingAuthority: '', issueDate: '', expiryDate: '', file: null, fileName: '' };
  const EMPTY_BANK_DRAFT: BankDraft = { bankName: '', branchName: '', accountNumber: '', ifsc: '', branchAddress: '', chequeFile: null, chequeFileName: '' };
  const EMPTY_GST_DRAFT: GstDraft = { gstNumber: '', status: 'Active', lastFilingDate: '', prevNonGst2aInvoice: '', redFlags: '' };

  const [ddPopupOpen,    setDdPopupOpen]    = useState(false);
  const [ownerPopupOpen, setOwnerPopupOpen] = useState(false);
  const [licPopupOpen,   setLicPopupOpen]   = useState(false);
  const [bankPopupOpen,  setBankPopupOpen]  = useState(false);
  const [editingBankId,  setEditingBankId]  = useState<string | null>(null);
  const [gstPopupOpen,   setGstPopupOpen]   = useState(false);
  useEffect(() => {
    if (gstApplicable !== 'Yes' && kycTab === 'gst') setKycTab('bank');
  }, [gstApplicable, kycTab]);
  useEffect(() => {
    if (pendingGstTab.current && gstApplicable === 'Yes') { pendingGstTab.current = false; setKycTab('gst'); }
  }, [gstApplicable]);
  const prevDocTypeRef = useRef<SegDocType | null>(null);
  useEffect(() => {
    const scopeResolved = !!country && countryOpts.some(o => o.value === country);
    if (!scopeResolved) return;

    const derived = supplierDocType === 'domestic' ? 'Yes' : 'No';
    setGstApplicable(derived);
    clearFieldError('gstApplicable');

    const prev = prevDocTypeRef.current;
    if (prev !== null && prev !== supplierDocType) {
      setGstNumber('');
      clearFieldError('gstNumber');
    }
    prevDocTypeRef.current = supplierDocType;
  }, [supplierDocType, country, countryOpts]); 

  const [ddDraft,    setDdDraft]    = useState<DdDraft>(EMPTY_DD_DRAFT);
  const [ownerDraft, setOwnerDraft] = useState<OwnerDraft>(EMPTY_OWNER_DRAFT);
  const [licDraft,   setLicDraft]   = useState<LicDraft>(EMPTY_LIC_DRAFT);
  const [bankDraft,  setBankDraft]  = useState<BankDraft>(EMPTY_BANK_DRAFT);
  const [gstDraft,   setGstDraft]   = useState<GstDraft>(EMPTY_GST_DRAFT);
  /* The saved scrutiny row being edited (PUT), else null (a new one, POST). */
  const [editingGstId, setEditingGstId] = useState<string | null>(null);
  /* The server's view of the scrutiny (is the latest one inside 3 months?), read on the GST tab and
     again after each add / edit / delete. */
  const [gstMeta, setGstMeta] = useState<GstScrutinyMeta | null>(null);
  const [gstTick, setGstTick] = useState(0);

  const [licenseTypeOpts, setLicenseTypeOpts] = useState<Opt[]>([]);

  const [tradeDocRows, setTradeDocRows] = useState<TradeDocRow[]>([]);
  const [sendForSignature, setSendForSignature] = useState<number[] | null>(null);
  // Mounted from the first Send for Signature on (its code is lazy - see the import above).
  const sigMountedRef = useRef(false);
  if (Array.isArray(sendForSignature)) sigMountedRef.current = true;
  const [sigStatusByDoc, setSigStatusByDoc] = useState<Record<number, { status: TradeDocRow['status']; signatureRequestId: number; signedUrl?: string; certificateUrl?: string; reminderCount?: number; lastReminderAt?: string | null }>>({});

  const [recentReminds, setRecentReminds] = useState<Record<number, number>>({});
  useEffect(() => {
    const expiries = Object.values(recentReminds);
    if (expiries.length === 0) return;
    const earliest = Math.min(...expiries);
    const wait = Math.max(50, earliest - Date.now() + 50);
    const id = window.setTimeout(() => {
      setRecentReminds(prev => {
        const now = Date.now();
        const fresh: Record<number, number> = {};
        for (const k in prev) if (prev[k] > now) fresh[+k] = prev[k];
        return fresh;
      });
    }, wait);
    return () => window.clearTimeout(id);
  }, [recentReminds]);
  const isReminderCooldown = (reqId?: number | null): boolean => !!reqId && (recentReminds[reqId] ?? 0) > Date.now();
  const reminderCooldownSeconds = (reqId?: number | null): number => {
    if (!reqId) return 0;
    return Math.max(0, Math.ceil(((recentReminds[reqId] ?? 0) - Date.now()) / 1000));
  };

  type ProductOpt = ProductMappingOpt;
  const [productOpts,    setProductOpts]    = useState<ProductOpt[]>([]);
  const [productOptsLoaded, setProductOptsLoaded] = useState(false);
  const [, setGstPctOpts] = useState<Opt[]>([]);
  const [productMappings, setProductMappings] = useState<ProductMappingRow[]>([]);
  /* Header "Map Product / Service (N)": products and services together (Figma). */
  /* The header button's count = exactly what its popup lists: products when the saved types map products,
     services when they map services (the same rule the button uses to pick the popup). */
  const mapsServices = serviceBucket !== null;
  const mappedServicesCount = mappedServicesReady ? mappedServices.length : (props.mappedServicesHint ?? 0);
  const mappedTotal = (isGoodsSupplier ? productMappings.length : 0) + (mapsServices ? mappedServicesCount : 0);
  const [mapPopupOpen,   setMapPopupOpen]   = useState(false);
  const [newProductOpen, setNewProductOpen] = useState(false);
  const [newProductId,   setNewProductId]   = useState<number | null>(null);
  const [newProductBusy, setNewProductBusy] = useState(false);
  const [mappedListOpen, setMappedListOpen] = useState(false);
  const [mappedServicesOpen, setMappedServicesOpen] = useState(false);
  /* A goods + service supplier: one popup with both lists (as from the Supplier list). */
  const [mappedBothOpen, setMappedBothOpen] = useState(false);
  /* Bumped when a services popup closes, so the mapped-services count is read again. */
  const [servicesTick, setServicesTick] = useState(0);

  type MapDraft = {
    productId: string;         
    productCode: string;
    productName: string;
    hsnSacCode: string;
    segment: string;
    batchSerialLot: string;
    purchasePrice: string;     
    gstPercentage: string;
    gstAmount: string;
    totalAmount: string;
  };
  const EMPTY_MAP_DRAFT: MapDraft = { productId: '', productCode: '', productName: '', hsnSacCode: '', segment: '', batchSerialLot: '', purchasePrice: '', gstPercentage: '', gstAmount: '', totalAmount: '' };
  const [mapDraft,       setMapDraft]       = useState<MapDraft>(EMPTY_MAP_DRAFT);
  const [mapEditingId,   setMapEditingId]   = useState<string | null>(null);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  useEffect(() => {
    type IdRow = { id: number | string };
    type NamedRow = IdRow & { name?: string | null };
    type Bundle = {
      vendor_types: NamedRow[];
      risk_levels: NamedRow[];
      vendor_behaviour: NamedRow[];
      segments: Array<IdRow & { name?: string | null; title?: string | null }>;
      compliance_behaviours: NamedRow[];
      classifications: NamedRow[];
      countries: NamedRow[];
      state_codes: Array<IdRow & {
        state_id: number | string;
        state_code: string;
        status?: string | null;
        state?: { id?: number; name?: string; country_id?: number | string } | null;
      }>;
      states: Array<IdRow & { name?: string | null; country_id?: number | string | null }>;
      license_name: NamedRow[];
      gst_percentage: Array<IdRow & { percentage?: number | string | null }>;
    };

    const toOpt = (rows: NamedRow[]): Opt[] =>
      (rows || [])
        .map(r => ({ value: String(r.id), label: String(r.name ?? '') }))
        .filter(o => o.value !== '' && o.label !== '');

    const hydrate = (b: Bundle) => {
      setVendorTypeOpts(toOpt(b.vendor_types));
      setRiskLevelOpts(toOpt(b.risk_levels));
      {
        const seen = new Set<string>();
        setBehaviourOpts((b.vendor_behaviour || [])
          .map(r => String(r.name ?? '').trim())
          .filter(n => { const k = n.toLowerCase(); if (!n || seen.has(k)) return false; seen.add(k); return true; })
          .map(n => ({ value: n, label: n })));
      }
      setSegmentOpts(
        (b.segments || [])
          .map(r => ({ value: String(r.id), label: String(r.title ?? r.name ?? ''), reg: (r as { regulatory_status?: string }).regulatory_status, code: (r as { code?: string }).code }))
          .filter(o => o.value !== '' && o.label !== '')
      );
      setCountryOpts(toOpt(b.countries));
      setStateCodeRows(
        (b.state_codes || [])
          .map(r => ({
            id: String(r.id),
            state_id: String(r.state_id ?? ''),
            state_code: String(r.state_code ?? ''),
            state_name: String(r.state?.name ?? ''),
            country_id: String(r.state?.country_id ?? ''),
          }))
          .filter(r => r.state_name !== '')
      );
      setStateRows(
        (b.states || [])
          .map(r => ({
            id: String(r.id),
            name: String(r.name ?? ''),
            country_id: String(r.country_id ?? ''),
          }))
          .filter(r => r.name !== '')
      );
      setLicenseTypeOpts(
        (b.license_name || [])
          .map(r => ({ value: String(r.name ?? ''), label: String(r.name ?? '') }))
          .filter(o => o.value)
      );
      setGstPctOpts(
        (b.gst_percentage || [])
          .map(r => ({ value: String(r.percentage ?? ''), label: `${r.percentage ?? ''}%` }))
          .filter(o => o.value && o.value !== '')
      );
    };

    /* A fresh cached bundle (the list preloads it; every quick-add busts it) is used as is - no second
       download on open. */
    const cached = readVendorMasterBundle<Bundle>();
    if (cached) {
      hydrate(cached);
      setMastersLoading(false);
      return;
    }

    (async () => {
      try {
        const res = await api.get<Bundle>('/vendors/master-bundle');
        hydrate(res.data);
        writeVendorMasterBundle(res.data);
      } catch {
      } finally {
        setMastersLoading(false);
      }
    })();
  }, []);

  const segDocsCacheRef = useRef(new Map<string, Promise<unknown>>());
  const segmentDirtyRef = useRef(false);
  useEffect(() => {
    if (!segmentDirtyRef.current) {
      segmentDirtyRef.current = true;
      return;
    }
    setSegmentRefUploads(prev => {
      const kept: Record<string, SegRefUpload> = {};
      for (const [k, u] of Object.entries(prev)) {
        if (u?.url && !u.url.startsWith('blob:')) { kept[k] = u; continue; }
        try { URL.revokeObjectURL(u.url); } catch {}
      }
      return kept;
    });
  }, [segment]);

  useEffect(() => {
    if (step < 2 && !initialVendorId) return;

    const ids = (segment ?? [])
      .map(s => Number(s))
      .filter(n => Number.isFinite(n) && n > 0);
    if (ids.length === 0) { setSegmentDocs(EMPTY_SEG_DOCS); setTradeDocRows([]); setSegmentDocsLoading(false); return; }

    let cancelled = false;
    setSegmentDocsLoading(true);
    /* Ticking segments one after another must not fire a request burst per click: wait until the
       picking pauses, and reuse every segment's / library's answer already fetched (a failed one is
       dropped from the cache so the next pass retries it). */
    const cached = <T,>(key: string, load: () => Promise<T>): Promise<T> => {
      const hit = segDocsCacheRef.current.get(key) as Promise<T> | undefined;
      if (hit) return hit;
      const p = load().catch(err => { segDocsCacheRef.current.delete(key); throw err; });
      segDocsCacheRef.current.set(key, p);
      return p;
    };
    const timer = window.setTimeout(() => Promise.all([
      Promise.all(
        ids.map(id =>
          cached(`rules:${id}:${supplierDocType}`, () =>
            api.get(`/clm/segment-rules/for-segment/${id}`, { params: { document_type: supplierDocType } }).then(r => r.data?.data ?? {}))
            .catch(() => ({}))
        )
      ),
      cached(`party:${vendorType ?? ''}`, () =>
        api.get('/clm/trade-doc-library/for-party/supplier', { params: { view: 'list', ...(vendorType ? { vendor_type: vendorType } : {}) } })
          .then(r => Array.isArray(r.data?.data) ? r.data.data : []))
        .catch(() => [] as Array<{ code: string; name: string }>),
    ]).then(([results, partyDocs]) => {
      if (cancelled) return;
      const mergeCat = (cat: 'kyc'|'dd'|'tl'|'td'|'qc'): SegDocRow[] => {
        const map = new Map<string, SegDocRow>();
        for (const r of results) {
          const rows: SegDocRow[] = Array.isArray(r?.[cat]) ? r[cat] : [];
          for (const d of rows) {
            const existing = map.get(d.code);
            if (!existing) { map.set(d.code, d); continue; }
            if (existing.requirement !== 'M' && d.requirement === 'M') {
              map.set(d.code, { ...existing, requirement: 'M' });
            }
          }
        }
        return Array.from(map.values());
      };
      const partyById = new Map<string, number>(
        (partyDocs as Array<{ code: string; id: number }>).map(p => [p.code, p.id]),
      );
      const mergedTd = mergeCat('td').filter(d => partyById.has(d.code));
      setSegmentDocs({
        kyc: mergeCat('kyc'),
        dd:  mergeCat('dd'),
        tl:  mergeCat('tl'),
        td:  mergedTd,
        qc:  mergeCat('qc'),
      });
      setTradeDocRows(mergedTd.map(d => ({
        code: d.code,
        name: d.name,
        db_id: partyById.get(d.code) ?? null,
        sendForSignature: d.requirement === 'M',
        status: 'N/A' as const,
        attachment: null,
        attachmentName: '',
      })));
    }).finally(() => { if (!cancelled) setSegmentDocsLoading(false); }), SEG_DOCS_DEBOUNCE_MS);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, segment, supplierDocType, vendorType]);

  useEffect(() => {
    if (!bundledSegUploads || bundledSegUploads.length === 0) return;
    const CAT_TO_SUB: Record<string, string> = { dd: 'company', kyc: 'owner', tl: 'license' };
    const hydrated: Record<string, SegRefUpload> = {};
    for (const x of bundledSegUploads) {
      const sub = CAT_TO_SUB[x.category];
      if (!sub || !x.doc_code) continue;
      hydrated[`${sub}::${x.doc_code}`] = {
        file: null,
        url:  x.attachment_url || '',
        name: x.attachment_name || '',
        expiry: x.expiry_date || undefined,
        issue: x.issue_date || undefined,
      };
    }
    if (Object.keys(hydrated).length > 0) setSegmentRefUploads(hydrated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundledSegUploads]);

  useEffect(() => {
    if (!vendorId || tradeTab !== 'trade') return;
    let cancelled = false;
    const fetchAndUpdate = async (withSync: boolean) => {
      try {
        const r = await api.get('/clm/signature-requests', {
          params: { party_id: vendorId, model_name: 'Vendor', sync: withSync ? 1 : 0 },
        });
        if (cancelled) return;
        const rows: Array<{
          id: number;
          status: TradeDocRow['status'];
          trade_doc_ids: number[];
          signed_document_paths?: Array<{ url?: string; path?: string; file_url?: string }> | string[] | null;
          signed_document_path?: string | null;
          signed_document_url?: string | null;
          certificate_path?: string | null;
          certificate_url?: string | null;
          file_url?: string | null;
          reminder_count?: number;
          last_reminder_sent_at?: string | null;
        }> = Array.isArray(r.data?.data) ? r.data.data : [];
        const map: Record<number, { status: TradeDocRow['status']; signatureRequestId: number; signedUrl?: string; certificateUrl?: string; reminderCount?: number; lastReminderAt?: string | null }> = {};
        for (const row of rows) {
          const ids = Array.isArray(row.trade_doc_ids) ? row.trade_doc_ids : [];
          for (let i = 0; i < ids.length; i++) {
            const docId = Number(ids[i]);
            if (!docId || map[docId]) continue;
            const signedArr = row.signed_document_paths;
            let rawSignedUrl: string | null = null;
            if (Array.isArray(signedArr)) {
              const entry = signedArr[i] as { url?: string; path?: string; file_url?: string } | string | undefined;
              if (typeof entry === 'string') rawSignedUrl = entry;
              else if (entry && typeof entry === 'object') rawSignedUrl = entry.url || entry.file_url || entry.path || null;
            }
            if (!rawSignedUrl) rawSignedUrl = row.signed_document_url || null;
            if (!rawSignedUrl) rawSignedUrl = row.signed_document_path || null;
            const rawCertUrl = row.certificate_url || row.certificate_path || null;
            map[docId] = {
              status: row.status,
              signatureRequestId: row.id,
              signedUrl:      rawSignedUrl ? resolveFileUrl(rawSignedUrl) : undefined,
              certificateUrl: rawCertUrl   ? resolveFileUrl(rawCertUrl)   : undefined,
              reminderCount:  typeof row.reminder_count === 'number' ? row.reminder_count : undefined,
              lastReminderAt: row.last_reminder_sent_at ?? null,
            };
          }
        }
        setSigStatusByDoc(map);
      } catch { }
    };
    fetchAndUpdate(false);
    const iv = window.setInterval(() => fetchAndUpdate(true), 15000);
    return () => { cancelled = true; window.clearInterval(iv); };
  }, [vendorId, step, tradeTab]);

  useEffect(() => {
    setTradeDocRows(prev => prev.map(r => {
      if (!r.db_id) return r;
      const info = sigStatusByDoc[r.db_id];
      if (!info) return r;
      return {
        ...r,
        status: info.status,
        signatureRequestId: info.signatureRequestId,
        signedUrl:      info.signedUrl      ?? r.signedUrl,
        certificateUrl: info.certificateUrl ?? r.certificateUrl,
        reminder_count:        info.reminderCount  ?? r.reminder_count        ?? 0,
        last_reminder_sent_at: info.lastReminderAt ?? r.last_reminder_sent_at ?? null,
      };
    }));
  }, [sigStatusByDoc]);

  useEffect(() => {
    if (!vendorId || !mapsServices) { setMappedServices([]); return; }
    let live = true;
    api.get<{ data?: { service_code?: string | null; service_name?: string | null; status?: string | null }[] }>(`/vendors/${vendorId}/service-mappings`)
      .then(r => { if (live) setMappedServices((r.data?.data ?? []).filter(m => (m.status ?? 'active') === 'active').map(m => ({ code: m.service_code ?? '', name: m.service_name ?? '' }))); })
      .catch(() => { if (live) setMappedServices([]); })
      .finally(() => { if (live) setMappedServicesReady(true); });
    return () => { live = false; };
  }, [vendorId, mapsServices, servicesTick]);

  useEffect(() => {
    if (!initialVendorId) return;
    type ApiAddress = {
      address_type?: string | null;
      address_line?: string | null; country_id?: number | null; state_id?: number | null;
      state_code?: string | null; city?: string | null; pincode?: string | null;
      google_location?: string | null;
      contact_name?: string | null; designation?: string | null; contact_no?: string | null;
      email?: string | null; whatsapp_enabled?: boolean;
      attachment_path?: string | null; attachment_url?: string | null;
    };
    type ApiExtra = {
      id: number; contact_name?: string | null; designation?: string | null;
      contact_no?: string | null; email?: string | null; whatsapp_enabled?: boolean;
      attachment_path?: string | null; attachment_url?: string | null;
    };
    type ApiDd = { id: number; code?: string | null; document_name?: string | null; issuing_authority?: string | null; expiry?: string | null; mandatory?: boolean; attachment_path?: string | null; attachment_url?: string | null };
    type ApiOwner = { id: number; code?: string | null; document_name?: string | null; issuing_authority?: string | null; document_number?: string | null; issue_date?: string | null; expiry?: string | null; status?: string | null; attachment_path?: string | null; attachment_url?: string | null };
    type ApiTl = { id: number; code?: string | null; license_type_id?: number | null; license_type_name?: string | null; license_number?: string | null; issuing_authority?: string | null; issue_date?: string | null; expiry_date?: string | null; attachment_path?: string | null; attachment_url?: string | null };
    type ApiBank = { id: number; bank_name?: string | null; branch_name?: string | null; account_number?: string | null; ifsc?: string | null; branch_address?: string | null; cheque_path?: string | null; cheque_url?: string | null };
    type ApiGst = { id: number; gst_number?: string | null; status?: string | null; scrutiny_date?: string | null; last_filing_date?: string | null; prev_non_gst_2a_invoice?: string | null; red_flags?: string | null };
    type ApiMapping = { id: number; product_id?: number | null; product_code?: string | null; product_name?: string | null; batch_serial_lot?: string | null; purchase_price?: number | string | null; gst_percentage?: number | string | null; gst_amount?: number | string | null; total_amount?: number | string | null };
    type ApiVendor = {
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
      extra_contacts?: ApiExtra[];
      due_diligence?: ApiDd[];
      owner_kyc?: ApiOwner[];
      trade_licenses?: ApiTl[];
      bank_accounts?: ApiBank[];
      gst_scrutiny?: ApiGst[];
      product_mappings?: ApiMapping[];
    };

    const basename = (p?: string | null): string => {
      if (!p) return '';
      const last = String(p).split('/').pop() ?? '';
      const sep = last.indexOf('__');
      return sep >= 0 ? last.slice(sep + 2) : last;
    };
    const numStr = (n?: number | null): string => (n ?? '') === '' || n == null ? '' : String(n);

    (async () => {
      try {
        type Detail = { data?: ApiVendor; segment_uploads?: { data?: any[] } };
        // The list starts this request on the Edit click; opened from elsewhere, fetch it here.
        const root = (await (takeVendorDetail<Detail>(initialVendorId)
          ?? api.get<Detail>(`/vendors/${initialVendorId}`).then(r => r.data))) ?? ({} as Detail);
        const v = root.data;
        if (!v) return;
        const refs: any[] = Array.isArray(root.segment_uploads?.data) ? root.segment_uploads!.data! : [];
        setBundledSegUploads(refs);

        setVendorCode(v.vendor_code ?? '');
        setCompanyName(v.company_name ?? '');
        setLegalName(v.legal_name ?? '');
        setWebsite(v.website ?? '');
        setGstApplicable(v.gst_applicable === 'Yes' ? 'Yes' : 'No');
        setGstNumber(v.gst_number ?? '');
        {
          // Every saved type (vendor_types[]); an older payload only has the one vendor_type_name.
          const names = (v.vendor_types?.length ? v.vendor_types.map(t => t.name ?? '') : (v.vendor_type_name ?? '').split(','));
          const types = names.map(t => canonicalSupplierType(t.trim())).filter(Boolean);
          setVendorType(types[0] ?? '');
          setSavedVendorTypes(types);
          setExtraVendorTypes(types.slice(1));
        }
        setRiskLevel(numStr(v.risk_level_id));
        {
          const raw = String((v as { supplier_category?: string | null }).supplier_category ?? '').trim().toLowerCase();
          const hit = SUPPLIER_CATEGORY_OPTS.find(o => raw === o.value || raw.replace(/[\s-]+/g, '_').startsWith(o.value) || raw.startsWith(o.label.toLowerCase()));
          setSupplierCategory(hit?.value ?? 'general');
        }
        setVendorBehaviour(v.vendor_behaviour_name ?? '');
        const fromIds: string[] = Array.isArray((v as any).segment_ids)
          ? (v as any).segment_ids.map((x: any) => String(x)).filter(Boolean)
          : typeof (v as any).segment_ids === 'string'
            ? (v as any).segment_ids.split(',').map((s: string) => s.trim()).filter(Boolean)
            : [];
        const segIds: string[] = fromIds.length ? fromIds : (v.segment_id ? [String(v.segment_id)] : []);
        setSegment(segIds);
        savedSegmentRef.current = segIds;
        setLockedSegments(Array.isArray((v as any).locked_segments) ? (v as any).locked_segments.map(String) : []);
        setLockedSegmentReasons((v as any).locked_segment_reasons && typeof (v as any).locked_segment_reasons === 'object' ? (v as any).locked_segment_reasons : {});
        setLockedSegmentReasons((v as any).locked_segment_reasons && typeof (v as any).locked_segment_reasons === 'object' ? (v as any).locked_segment_reasons : {});
        setStateLocked(!!(v as any).state_locked);
        setTypeLock(((v as any).vendor_type_lock as string | null) ?? null);
        setSegReqKeys((v as any).segment_required_doc_keys && typeof (v as any).segment_required_doc_keys === 'object' ? (v as any).segment_required_doc_keys : {});
        setUploadedKeys(Array.isArray((v as any).uploaded_doc_keys) ? (v as any).uploaded_doc_keys : []);
        setComplianceBehaviour(numStr(v.compliance_behaviour_id));

        const pa = v.primary_address;
        if (pa) {
          setAddressType(pa.address_type || 'Registered Office');
          setRegisteredOffice(pa.address_line ?? '');
          setCountry(numStr(pa.country_id));
          setState(numStr(pa.state_id));
          setStateCode(pa.state_code ?? '');
          setCity(pa.city ?? '');
          setPincode(pa.pincode ?? '');
          setGoogleLocation(pa.google_location ?? '');
          setContactName(pa.contact_name ?? '');
          setDesignation(pa.designation ?? '');
          setContactNo(pa.contact_no ?? '');
          setEmail(pa.email ?? '');
          setWhatsappEnabled(pa.whatsapp_enabled ?? true);
          setPrimaryAttachmentPath(pa.attachment_path ?? '');
          setPrimaryAttachmentUrl(pa.attachment_url ?? '');
          if ((pa.contact_name ?? '').trim() || (pa.email ?? '').trim() || (pa.contact_no ?? '').trim()) {
            setSavedPrimary({
              name: pa.contact_name ?? '',
              designation: pa.designation ?? '',
              phone: pa.contact_no ?? '',
              email: pa.email ?? '',
              whatsapp: pa.whatsapp_enabled ?? true,
              attachmentName: basename(pa.attachment_path),
              attachmentHref: pa.attachment_url || (pa.attachment_path ? resolveFileUrl(pa.attachment_path) : ''),
            });
          }
        }
        setExtraContacts((v.extra_contacts ?? []).map(c => ({
          id: c.id,
          name: c.contact_name ?? '',
          designation: c.designation ?? '',
          phone: c.contact_no ?? '',
          email: c.email ?? '',
          whatsapp: c.whatsapp_enabled ?? true,
          attachmentName: basename(c.attachment_path),
          attachmentPath: c.attachment_path ?? undefined,
          attachmentUrl: c.attachment_url ?? undefined,
        })));

        setDdRows((v.due_diligence ?? []).map(r => ({
          id: String(r.id),
          code: r.code ?? '',
          documentName: r.document_name ?? '',
          issuingAuthority: r.issuing_authority ?? '',
          expiry: r.expiry ?? '',
          mandatory: !!r.mandatory,
          file: null,
          fileName: basename(r.attachment_path),
          existingPath: r.attachment_path ?? undefined,
          existingUrl: r.attachment_url ?? undefined,
        })));
        setOwnerRows((v.owner_kyc ?? []).map(r => ({
          id: String(r.id),
          code: r.code ?? '',
          documentName: r.document_name ?? '',
          issuingAuthority: r.issuing_authority ?? '',
          documentNumber: r.document_number ?? '',
          issueDate: r.issue_date ?? '',
          expiry: r.expiry ?? '',
          status: (r.status === 'Inactive' ? 'Inactive' : 'Active'),
          file: null,
          fileName: basename(r.attachment_path),
          existingPath: r.attachment_path ?? undefined,
          existingUrl: r.attachment_url ?? undefined,
        })));
        setLicenseRows((v.trade_licenses ?? []).map(r => ({
          id: String(r.id),
          code: r.code ?? '',
          licenseType: r.license_type_id != null ? String(r.license_type_id) : (r.license_type_name ?? ''),
          licenseNumber: r.license_number ?? '',
          issuingAuthority: r.issuing_authority ?? '',
          issueDate: r.issue_date ?? '',
          expiryDate: r.expiry_date ?? '',
          file: null,
          fileName: basename(r.attachment_path),
          existingPath: r.attachment_path ?? undefined,
          existingUrl: r.attachment_url ?? undefined,
        })));
        setBankRows((v.bank_accounts ?? []).map(r => ({
          id: String(r.id),
          bankName: r.bank_name ?? '',
          branchName: r.branch_name ?? '',
          accountNumber: r.account_number ?? '',
          ifsc: r.ifsc ?? '',
          branchAddress: r.branch_address ?? '',
          chequeFile: null,
          chequeFileName: basename(r.cheque_path),
          existingPath: r.cheque_path ?? undefined,
          existingUrl: r.cheque_url ?? undefined,
        })));
        setGstRows((v.gst_scrutiny ?? []).map(r => ({
          id: String(r.id),
          gstNumber: r.gst_number ?? '',
          status: toGstStatus(r.status),
          scrutinyDate: r.scrutiny_date ?? '',
          lastFilingDate: r.last_filing_date ?? '',
          prevNonGst2aInvoice: r.prev_non_gst_2a_invoice ?? '',
          redFlags: r.red_flags ?? '',
        })).reverse());   

        setProductMappings((v.product_mappings ?? []).map(m => ({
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
        })));
      } catch {
        toast.error('Load failed', 'Could not load the supplier — closing the form.');
        onClose();
      } finally {
        setLoadingEdit(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialVendorId]);

  const labelFor = (id: string, opts: Opt[]): string =>
    opts.find(o => o.value === id)?.label ?? '';

  const FIELD_LABELS: Record<string, string> = {
    companyName: 'Company Name', legalName: 'Legal Name', website: 'Company Website',
    gstNumber: isInternational ? 'Tax Identification Number (TIN)' : 'GST Number',
    gstApplicable: 'GST Applicable',
    vendorType: 'Supplier Type', riskLevel: 'Risk Level', vendorBehaviour: 'Supplier Behaviour',
    segment: 'Supplier Segment', complianceBehaviour: 'Compliance Behaviour',
    registeredOffice: 'Registered Office Address', country: 'Country', state: 'State',
    stateCode: 'State Code', city: 'City', contactName: 'Contact Person Name',
    designation: 'Designation', contactNo: 'Contact No', email: 'Email', pincode: 'Pincode',
    googleLocation: 'Google Location',
  };

  const flagErrors = (errs: Record<string, string>) => {
    setFieldErrors(prev => ({ ...prev, ...errs }));
    const keys = Object.keys(errs);
    const isRequiredMsg = (m: string) => /\bis required$/i.test((m ?? '').trim());
    const allRequired = keys.length > 0 && keys.every(k => isRequiredMsg(errs[k]));
    if (allRequired) {
      toast.error('Missing required fields', `Please check: ${keys.map(k => FIELD_LABELS[k] ?? k).join(', ')}`);
    } else {
      const lines = keys.map(k => {
        const label = FIELD_LABELS[k] ?? k;
        const msg = (errs[k] ?? '').trim() || `${label} is invalid`;
        return msg.toLowerCase().startsWith(label.toLowerCase()) ? msg : `${label}: ${msg}`;
      });
      toast.error(keys.length === 1 ? 'Invalid value' : 'Please fix these fields', lines.join(' · '));
    }
    setTimeout(() => {
      document.querySelector('.mk-f.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  };

  const saveIdentity = async (): Promise<boolean> => {
    const errs: Record<string, string> = {};
    if (!companyName.trim()) errs.companyName         = 'Company Name is required';
    if (!legalName.trim())   errs.legalName           = 'Company Legal Name is required';
    if (!vendorType)         errs.vendorType          = 'Supplier Type is required';
    if (!riskLevel)          errs.riskLevel           = 'Risk Level is required';
    if (!vendorBehaviour)    errs.vendorBehaviour     = 'Supplier Behaviour is required';
    if (!Array.isArray(segment) || segment.length === 0)
                              errs.segment             = 'Select at least one supplier segment';
    else if (segRulesLoaded && country) {
      const label = supplierDocType === 'domestic' ? 'Domestic' : 'International';
      const mismatched = segment.filter(id => {
        const t = segTypesById.get(String(id));
        return t && t.size > 0 && !t.has(supplierDocType);
      });
      if (mismatched.length) {
        const names = mismatched.map(segText);
        errs.segment = `${names.join(', ')} ${mismatched.length > 1 ? 'have' : 'has'} no ${label} rule — this is a ${label} supplier, so the segment's document type must match.`;
      }
    }
    if (website)             { const e = validateWebsite(website); if (e) errs.website = e; }
    if (isInternational) {
      if (!gstNumber.trim()) errs.gstNumber = 'Tax Identification Number (TIN) is required';
      else { const e = validateTin(gstNumber); if (e) errs.gstNumber = e; }
    }
    if (gstApplicable === 'Yes') {
      if (!gstNumber.trim()) errs.gstNumber = 'GST Number is required';
      else { const e = validateGstin(gstNumber); if (e) errs.gstNumber = e; }
      if (!errs.gstNumber && gstNumber.trim() && stateCode.trim()) {
        const expected = stateCode.trim().padStart(2, '0');
        if (gstNumber.trim().slice(0, 2) !== expected) {
          errs.gstNumber = `GST Number must start with the state code ${expected}.`;
        }
      }
    }
    if (!registeredOffice.trim()) errs.registeredOffice = 'Registered Office Address is required';
    if (!country)                 errs.country          = 'Country is required';
    if (googleLocation.trim() && !mapsLinkOk) {
      errs.googleLocation = 'Enter a full link starting with https://';
    }
    if (!state) errs.state = 'State is required';
    if (supplierDocType === 'domestic') {
      // The GST state code comes from the State (it is not shown); a State without one cannot be saved.
      if (state && !/^\d{1,2}$/.test(stateCode.trim())) errs.state = 'This State has no GST state code set up — pick another State or ask an admin to add it';
    }
    if (!city.trim())             errs.city             = 'City is required';
    if (Object.keys(errs).length) { flagErrors(errs); return false; }

    setSaving(true);
    try {
      const identityPayload = {
        id: vendorId,
        company_name: companyName,
        legal_name: legalName || null,
        website: website || null,
        gst_applicable: gstApplicable,
        gst_number: (isInternational || gstApplicable === 'Yes') ? (gstNumber.trim() || null) : null,
        ...(() => {
          /* Every picked type as vendor_type_ids[]; the first also as vendor_type_id (the API's primary type).
             A name missing from the master list falls back to vendor_type, as before. */
          const typeIds = pickedTypes.map(t => supplierTypeId(t, vendorTypeOpts)).filter((id): id is number => id !== null);
          return typeIds.length
            ? { vendor_type_ids: typeIds, vendor_type_id: typeIds[0], vendor_type: null }
            : { vendor_type: vendorType || null };
        })(),
        risk_level_id: riskLevel ? Number(riskLevel) : null,
        vendor_behaviour: vendorBehaviour || null,
        segment_id: (segment ?? [])[0] ? Number((segment ?? [])[0]) : null,
        segment_ids: (segment ?? []).map(Number),
        supplier_category: supplierCategory || 'general',
        address: {
          address_line: registeredOffice || null,
          country_id: country ? Number(country) : null,
          state_id: state ? Number(state) : null,
          state_code: stateCode || null,
          city: city || null,
          pincode: pincode || null,
          google_location: googleLocation.trim() || null,
        },
      };

      const attempt = async (): Promise<boolean> => {
        const res = await api.post<{ data: { id: number } }>('/vendors/step/identity', identityPayload);
        setVendorId(res.data?.data?.id ?? vendorId);
        const returnedCode = (res.data?.data as Record<string, unknown> | undefined)?.vendor_code;
        if (typeof returnedCode === 'string' && returnedCode) setVendorCode(returnedCode);
        setFieldErrors({});
        savedSegmentRef.current = segment;
        setSavedVendorTypes(pickedTypes);
        toast.success('Identity saved', 'Supplier identity details captured');
        return true;
      };

      try {
        return await attempt();
      } catch (e: any) {
        const d = e?.response?.data;
        if (e?.response?.status === 409 && d?.requires_doc_confirmation) {
          const docs = (d.orphan_documents ?? []) as Array<{ name: string; category?: string }>;
          const list = docs.map(x => `${x.name}${x.category ? ` (${x.category})` : ''}`).join(', ');
          toast.error(
            'Cannot remove segment',
            `${docs.length > 1 ? 'Documents are' : 'A document is'} uploaded against ${docs.length > 1 ? 'segments' : 'a segment'} you removed${list ? `: ${list}` : ''}. Delete ${docs.length > 1 ? 'them' : 'it'} in KYC / Due Diligence first, then remove the segment.`,
          );
          setSegment(savedSegmentRef.current);
          return false;   
        }
        throw e;   
      }
    } catch (err: unknown) {
      const res = (err as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } })?.response?.data;
      const msg = res?.message || 'Could not save supplier identity';
      /* Each server error goes on its field (e.g. "GST Number must start with the state code 27", a Supplier
         Type that is on a PO and can't be removed); the toast carries the message too. */
      const mapped = apiFieldErrors(err, IDENTITY_ERR_KEYS);
      if (Object.keys(mapped).length) {
        setFieldErrors(prev => ({ ...prev, ...mapped }));
        setTimeout(() => {
          document.querySelector('.mk-f.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 50);
      }
      toast.error('Save failed', msg);
      return false;
    } finally {
      setSaving(false);
    }
  };

  /** Saves the address and the primary contact. The primary contact comes from the Add Contact Person
      popup (`primary`) or, on Save & Next, from the last saved values. */
  const saveContacts = async (opts?: { outerSpinner?: boolean; primary?: PrimaryContactInput; onError?: (err: unknown) => void }): Promise<boolean> => {
    const useOuter = opts?.outerSpinner !== false;
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return false; }
    const p: PrimaryContactInput = opts?.primary ?? {
      name: contactName, designation, phone: contactNo, email, whatsapp: whatsappEnabled,
      file: attachment, attachmentPath: primaryAttachmentPath,
    };
    if (!p.name.trim()) {
      toast.error('Add a contact person', 'Use Add Contact Person to add the supplier’s primary point of contact.');
      return false;
    }
    const errs: Record<string, string> = {};
    if (!registeredOffice.trim())  errs.registeredOffice = 'Registered Office Address is required';
    if (!country)                  errs.country          = 'Country is required';
    if (googleLocation.trim() && !mapsLinkOk) {
      errs.googleLocation = 'Enter a full link starting with https://';
    }
    if (!state) errs.state = 'State is required';
    if (supplierDocType === 'domestic') {
      // The GST state code comes from the State (it is not shown); a State without one cannot be saved.
      if (state && !/^\d{1,2}$/.test(stateCode.trim())) errs.state = 'This State has no GST state code set up — pick another State or ask an admin to add it';
    }
    if (!city.trim())              errs.city             = 'City is required';
    if (!p.designation.trim())     errs.designation      = 'Designation is required';
    if (!p.phone.trim())           errs.contactNo        = 'Contact No is required';
    if (!p.email.trim())           errs.email            = 'Email is required';
    if (!errs.email && p.email)    { const e = validateEmail(p.email);            if (e) errs.email     = e; }
    if (!errs.contactNo && p.phone) { const e = validateContactNumber(p.phone, 'Contact No', supplierDocType === 'domestic'); if (e) errs.contactNo = e; }
    if (pincode)                   { const e = validatePincode(pincode);          if (e) errs.pincode   = e; }
    if (Object.keys(errs).length) { flagErrors(errs); return false; }

    if (useOuter) setSaving(true);
    try {
      const fd = new FormData();
      fd.append('_method', 'PUT');
      const pa: Record<string, string> = {
        address_type: addressType,
        address_line: registeredOffice,
        country_id: country ? String(Number(country)) : '',
        state_id:   state   ? String(Number(state))   : '',
        state_code: stateCode,
        city,
        pincode: pincode || '',
        google_location: googleLocation.trim(),
        contact_name: p.name,
        designation: p.designation,
        contact_no: p.phone,
        email: p.email,
        whatsapp_enabled: p.whatsapp ? '1' : '0',
      };
      Object.entries(pa).forEach(([k, v]) => fd.append(`primary_address[${k}]`, v));
      if (p.file) fd.append('primary_attachment', p.file);
      else if (p.attachmentPath) fd.append('primary_address[attachment_path]', p.attachmentPath);
      if (props.convertSupplierId) fd.append('convert_supplier_id', String(props.convertSupplierId));

      const { data } = await api.post(`/vendors/${vendorId}/step/contacts`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const savedPa = data?.data?.primary_address as { attachment_path?: string; attachment_url?: string } | undefined;
      setPrimaryAttachmentPath(savedPa?.attachment_path ?? '');
      setPrimaryAttachmentUrl(savedPa?.attachment_url ?? '');
      setSavedPrimary({
        name: p.name, designation: p.designation, phone: p.phone, email: p.email,
        whatsapp: p.whatsapp,
        attachmentName: p.file?.name ?? (savedPa?.attachment_path ? (savedPa.attachment_path.split('/').pop() ?? '') : ''),
        attachmentHref: savedPa?.attachment_url || (savedPa?.attachment_path ? resolveFileUrl(savedPa.attachment_path) : ''),
      });
      // Keep the primary values in step, so Save & Next re-sends what was just saved.
      setContactName(p.name);
      setDesignation(p.designation);
      setContactNo(p.phone);
      setEmail(p.email);
      setWhatsappEnabled(p.whatsapp);
      setAttachment(null);
      setFieldErrors({});
      toast.success('Contacts saved', 'Address & contact persons captured');
      return true;
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not save contacts';
      toast.error('Save failed', msg);
      opts?.onError?.(err);
      return false;
    } finally {
      if (useOuter) setSaving(false);
    }
  };

  const saveKyc = async (opts?: { silentToast?: boolean }): Promise<boolean> => {
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return false; }
    const missingDd = ddRows.filter(r => r.mandatory && !r.fileName);
    if (missingDd.length) {
      toast.error('Upload required documents', `Missing file on: ${missingDd.map(r => r.code).join(', ')}`);
      return false;
    }

    const fd = new FormData();
    ddRows.forEach((r, i) => {
      fd.append(`due_diligence[${i}][code]`, r.code);
      fd.append(`due_diligence[${i}][document_name]`, r.documentName);
      fd.append(`due_diligence[${i}][issuing_authority]`, r.issuingAuthority || '');
      fd.append(`due_diligence[${i}][expiry]`, r.expiry || '');
      fd.append(`due_diligence[${i}][mandatory]`, r.mandatory ? '1' : '0');
      if (r.file) fd.append(`dd_files[${i}]`, r.file);
      else if (r.existingPath) fd.append(`due_diligence[${i}][existing_path]`, r.existingPath);
    });
    ownerRows.forEach((r, i) => {
      fd.append(`owner_kyc[${i}][code]`, r.code);
      fd.append(`owner_kyc[${i}][document_name]`, r.documentName);
      fd.append(`owner_kyc[${i}][issuing_authority]`, r.issuingAuthority || '');
      fd.append(`owner_kyc[${i}][document_number]`, r.documentNumber || '');
      if (r.issueDate) fd.append(`owner_kyc[${i}][issue_date]`, r.issueDate);
      fd.append(`owner_kyc[${i}][expiry]`, r.expiry || '');
      fd.append(`owner_kyc[${i}][status]`, r.status);
      if (r.file) fd.append(`owner_files[${i}]`, r.file);
      else if (r.existingPath) fd.append(`owner_kyc[${i}][existing_path]`, r.existingPath);
    });
    licenseRows.forEach((r, i) => {
      fd.append(`trade_licenses[${i}][code]`, r.code);
      const ltId = Number(r.licenseType);
      if (Number.isInteger(ltId) && ltId > 0) {
        fd.append(`trade_licenses[${i}][license_type_id]`, String(ltId));
      }
      fd.append(`trade_licenses[${i}][license_number]`, r.licenseNumber || '');
      fd.append(`trade_licenses[${i}][issuing_authority]`, r.issuingAuthority || '');
      if (r.issueDate)  fd.append(`trade_licenses[${i}][issue_date]`, r.issueDate);
      if (r.expiryDate) fd.append(`trade_licenses[${i}][expiry_date]`, r.expiryDate);
      if (r.file) fd.append(`tl_files[${i}]`, r.file);
      else if (r.existingPath) fd.append(`trade_licenses[${i}][existing_path]`, r.existingPath);
    });

    setSaving(true);
    try {
      await api.post(`/vendors/${vendorId}/step/kyc`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setFieldErrors({});
      if (!opts?.silentToast) {
        toast.success(
          `${KYC_TAB_TITLE[kycTab] ?? 'KYC'} saved`,
          KYC_TAB_SUB[kycTab] ?? 'Details captured',
        );
      }
      return true;
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not save KYC';
      toast.error('Save failed', msg);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveProducts = async (): Promise<boolean> => {
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return false; }
    if (productMappings.length === 0) {
      toast.error('No products mapped', 'Map at least one product before saving the supplier.');
      return false;
    }
    setSaving(true);
    try {
      await api.post(`/vendors/${vendorId}/step/products`, {
        mappings: productMappings.map(m => ({
          product_id: m.productId,
          batch_serial_lot: m.batchSerialLot || null,
          purchase_price: m.purchasePrice,
          gst_percentage: m.gstPercentage,
          gst_amount: m.gstAmount,
          total_amount: m.totalAmount,
        })),
      });
      toast.success('Supplier saved', 'Products mapped — supplier is now Active');
      return true;
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not save product mappings';
      toast.error('Save failed', msg);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const goNext = async () => {
    if (saving || advancing) return;
    setAdvancing(true);
    try {
      if (step === 1 && idTab === 'identification') {
        const ok = await saveIdentity();
        if (ok) setIdTab('address');
      } else if (step === 1 && idTab === 'address') {
        const ok = await saveContacts();
        if (ok) setStep(2);
      } else if (step === 2) {
        if (kycTab === 'bank' && bankRows.length === 0) {
          toast.error('Bank Details required', 'Add at least one bank account before continuing.');
          return;
        }
        if (kycTab === 'gst' && gstApplicable === 'Yes' && gstRows.length === 0) {
          toast.error('GST Scrutiny required', 'Add at least one GST Scrutiny record for a domestic supplier before continuing.');
          return;
        }
        const ok = await saveKyc();
        if (!ok) return;
        const idx = kycTabOrder.indexOf(kycTab);
        if (idx >= 0 && idx < kycTabOrder.length - 1) {
          setKycTab(kycTabOrder[idx + 1]);
        }
      }
    } finally {
      setAdvancing(false);
    }
  };

  const goPrev = () => {
    if (step > 2) { setStep((step - 1) as StepKey); return; }
    if (step === 2) {
      const idx = kycTabOrder.indexOf(kycTab);
      if (idx > 0) { setKycTab(kycTabOrder[idx - 1]); return; }   
      setStep(1);
      setIdTab('address');
      return;
    }
    if (step === 1 && idTab === 'address') setIdTab('identification');
  };

  const finishSupplier = async () => {
    if (saving) return;
    if (bankRows.length === 0) {
      toast.error('Bank Details required', 'Add at least one bank account before saving the supplier.');
      setKycTab('bank');
      return;
    }
    if (gstApplicable === 'Yes' && gstRows.length === 0) {
      toast.error('GST Scrutiny required', 'Add at least one GST Scrutiny record for a domestic supplier before saving.');
      setKycTab('gst');
      return;
    }
    const okKyc = await saveKyc({ silentToast: true });
    if (!okKyc) return;
    if (productMappings.length > 0) {
      const okProd = await saveProducts();
      if (!okProd) return;
    }
    toast.success(
      isEdit ? 'Supplier updated' : 'Supplier saved',
      `${vendorCode ? vendorCode + ' — ' : ''}${companyName.trim() || 'Supplier'} completed and saved.`,
    );
    onSubmit({
      vendorId,
      companyName, legalName, vendorType, website, gstApplicable, gstNumber, riskLevel,
      vendorBehaviour, segment, complianceBehaviour,
      registeredOffice, country, state, stateCode, city, pincode, googleLocation,
      contactName, designation, contactNo, email, whatsappEnabled,
      dueDiligence: ddRows,
      ownerKyc: ownerRows,
      tradeLicenses: licenseRows,
      bankAccounts: bankRows,
      gstScrutiny: gstRows,
      tradeDocuments: tradeDocRows,
      productMappings,
      mappedProductCodes: productMappings.map(m => m.productCode).filter(Boolean),
    });
  };

  const nextCode = (prefix: string, rows: Array<{ code: string }>) => {
    let max = 0;
    const re = new RegExp(`^${prefix}-(\\d+)$`, 'i');
    for (const r of rows) {
      const m = re.exec(r.code);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    return `${prefix}-${String(max + 1).padStart(3, '0')}`;
  };
  const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const attachFileToDd = (id: string, file: File) => {
    const err = validateVendorUpload(file);
    if (err) { toast.error(err.title, err.body); return; }
    setDdRows(prev => prev.map(r => r.id === id ? { ...r, file, fileName: file.name } : r));
  };
  const attachFileToLicense = (id: string, file: File) => {
    const err = validateVendorUpload(file);
    if (err) { toast.error(err.title, err.body); return; }
    setLicenseRows(prev => prev.map(r => r.id === id ? { ...r, file, fileName: file.name } : r));
  };

  const openDdPopup = () => { setDdDraft(EMPTY_DD_DRAFT); setDdPopupOpen(true); };
  const saveDdDraft = () => {
    if (!ddDraft.documentName.trim()) { toast.error('Missing field', 'DD Document Name is required'); return; }
    if (!ddDraft.issuingAuthority.trim()) { toast.error('Missing field', 'Issuing Authority is required'); return; }
    const row: DueDiligenceRow = { id: uid(), code: nextCode('DD', ddRows), ...ddDraft };
    setDdRows(prev => [...prev, row]);
    setDdPopupOpen(false);
    toast.success('Document added', `${row.code} ${row.documentName} added`);
  };
  const removeDdRow = async (id: string) => {
    const ok = await confirm({
      title: 'Remove Due Diligence Document?',
      message: 'This due-diligence document will be removed from this supplier. It is deleted for good once you save.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setDdRows(prev => prev.filter(r => r.id !== id));
  };

  const openOwnerPopup = () => { setOwnerDraft(EMPTY_OWNER_DRAFT); setOwnerPopupOpen(true); };
  const saveOwnerDraft = () => {
    if (!ownerDraft.documentName.trim())     { toast.error('Missing field', 'KYC Document Name is required'); return; }
    if (!ownerDraft.issuingAuthority.trim()) { toast.error('Missing field', 'Issuing Authority is required'); return; }
    if (!ownerDraft.fileName)                { toast.error('Missing file', 'Please upload the KYC document'); return; }
    const row: OwnerKycRow = { id: uid(), code: nextCode('KYC', ownerRows), ...ownerDraft };
    setOwnerRows(prev => [...prev, row]);
    setOwnerPopupOpen(false);
    toast.success('Owner KYC added', `${row.code} ${row.documentName} added`);
  };
  const removeOwnerRow = async (id: string) => {
    const ok = await confirm({
      title: 'Remove Owner KYC Document?',
      message: 'This KYC document will be removed from this supplier. It is deleted for good once you save.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setOwnerRows(prev => prev.filter(r => r.id !== id));
  };

  const openLicPopup = () => {
    setLicDraft(EMPTY_LIC_DRAFT);
    setLicPopupOpen(true);
  };
  const saveLicDraft = () => {
    if (!licDraft.licenseType.trim())   { toast.error('Missing field', 'License Type is required'); return; }
    if (!licDraft.licenseNumber.trim()) { toast.error('Missing field', 'License Number is required'); return; }
    if (!licDraft.issuingAuthority.trim()) { toast.error('Missing field', 'Issuing Authority is required'); return; }
    if (!licDraft.issueDate)            { toast.error('Missing field', 'Issue Date is required'); return; }
    if (!licDraft.expiryDate)           { toast.error('Missing field', 'Expiry Date is required'); return; }
    if (!licDraft.fileName)             { toast.error('Missing file', 'Please upload the license document'); return; }
    const row: TradeLicenseRow = { id: uid(), code: nextCode('TL', licenseRows), ...licDraft };
    setLicenseRows(prev => [...prev, row]);
    setLicPopupOpen(false);
    toast.success('Trade license added', `${row.code} ${row.licenseType} added`);
  };
  const removeLicRow = async (id: string) => {
    const ok = await confirm({
      title: 'Remove Trade License?',
      message: 'This trade license will be removed from this supplier. It is deleted for good once you save.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setLicenseRows(prev => prev.filter(r => r.id !== id));
  };

  const lastName = (p?: string | null): string => {
    const f = (p ?? '').split('/').pop() ?? '';
    return f.includes('__') ? f.slice(f.indexOf('__') + 2) : f;
  };
  type ApiBankRow = { id: number; bank_name?: string | null; branch_name?: string | null; account_number?: string | null; ifsc?: string | null; branch_address?: string | null; cheque_path?: string | null; cheque_url?: string | null };
  type ApiGstRow = { id: number; gst_number?: string | null; status?: string | null; scrutiny_date?: string | null; last_filing_date?: string | null; prev_non_gst_2a_invoice?: string | null; red_flags?: string | null };

  const openBankPopup = () => { setEditingBankId(null); setBankDraft(EMPTY_BANK_DRAFT); setBankPopupOpen(true); };
  const openBankEdit = (row: BankRow) => {
    setEditingBankId(row.id);
    setBankDraft({
      bankName: row.bankName, branchName: row.branchName,
      accountNumber: row.accountNumber, ifsc: row.ifsc,
      branchAddress: row.branchAddress,
      chequeFile: null, chequeFileName: row.chequeFileName,
      existingPath: row.existingPath, existingUrl: row.existingUrl,
    });
    setBankPopupOpen(true);
  };
  const saveBankDraft = async (): Promise<FieldErrs | void> => {
    if (!bankDraft.bankName.trim())      { toast.error('Missing field', 'Bank Name is required'); return; }
    if (!bankDraft.branchName.trim())    { toast.error('Missing field', 'Branch is required'); return; }
    if (!bankDraft.accountNumber.trim()) { toast.error('Missing field', 'Account Number is required'); return; }
    const routingLabel = supplierDocType === 'international' ? 'SWIFT / BIC' : 'IFSC Code';
    if (!bankDraft.ifsc.trim())          { toast.error('Missing field', routingLabel + ' is required'); return; }
    if (!bankDraft.chequeFile && !bankDraft.existingPath) { toast.error('Missing field', 'Cancelled Cheque is required'); return; }
    const accErr = validateAccountNumber(bankDraft.accountNumber, 'Account Number', supplierDocType === 'international');
    if (accErr) { toast.error('Invalid Account Number', accErr); return; }
    const ifscErr = supplierDocType === 'international' ? validateSwift(bankDraft.ifsc) : validateIfsc(bankDraft.ifsc);
    if (ifscErr) { toast.error('Invalid ' + routingLabel, ifscErr); return; }
    const accNorm  = bankDraft.accountNumber.trim();
    const ifscNorm = bankDraft.ifsc.trim().toUpperCase();
    if (bankRows.some(b => b.id !== editingBankId && b.accountNumber.trim() === accNorm)) {
      toast.error('Duplicate Account Number', `Account number ${accNorm} is already added for this supplier.`);
      return;
    }
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return; }

    const fd = new FormData();
    fd.append('bank_name', bankDraft.bankName);
    fd.append('branch_name', bankDraft.branchName);
    fd.append('account_number', accNorm);
    fd.append('ifsc', ifscNorm);
    fd.append('branch_address', bankDraft.branchAddress || '');
    if (bankDraft.chequeFile) fd.append('cheque', bankDraft.chequeFile);

    try {
      if (editingBankId) {
        fd.append('_method', 'PUT');
        const { data } = await api.post<{ data: ApiBankRow }>(`/vendors/${vendorId}/bank-accounts/${editingBankId}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        const b = data.data;
        setBankRows(prev => prev.map(r => r.id === editingBankId ? {
          id: String(b.id),
          bankName: b.bank_name ?? '', branchName: b.branch_name ?? '',
          accountNumber: b.account_number ?? '', ifsc: b.ifsc ?? '',
          branchAddress: b.branch_address ?? '',
          chequeFile: null, chequeFileName: lastName(b.cheque_path),
          existingPath: b.cheque_path ?? undefined, existingUrl: b.cheque_url ?? undefined,
        } : r));
        setBankPopupOpen(false);
        setEditingBankId(null);
        toast.success('Bank updated', `${b.bank_name} (${b.branch_name})`);
      } else {
        const { data } = await api.post<{ data: ApiBankRow }>(`/vendors/${vendorId}/bank-accounts`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        const b = data.data;
        setBankRows(prev => [...prev, {
          id: String(b.id),
          bankName: b.bank_name ?? '', branchName: b.branch_name ?? '',
          accountNumber: b.account_number ?? '', ifsc: b.ifsc ?? '',
          branchAddress: b.branch_address ?? '',
          chequeFile: null, chequeFileName: lastName(b.cheque_path),
          existingPath: b.cheque_path ?? undefined, existingUrl: b.cheque_url ?? undefined,
        }]);
        setBankPopupOpen(false);
        toast.success('Bank saved', `${b.bank_name} (${b.branch_name})`);
      }
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not save bank';
      toast.error('Save failed', msg);
      return apiFieldErrors(err, BANK_ERR_KEYS);
    }
  };
  const removeBankRow = async (id: string) => {
    const ok = await confirm({
      title: 'Remove Bank Details?',
      message: 'This bank account will be permanently removed from this supplier. This action cannot be undone.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    if (!vendorId || !/^\d+$/.test(id)) { setBankRows(prev => prev.filter(r => r.id !== id)); return; }
    setSaving(true);
    try {
      await api.delete(`/vendors/${vendorId}/bank-accounts/${id}`);
      setBankRows(prev => prev.filter(r => r.id !== id));
      toast.success('Bank deleted', 'Bank account removed');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not delete bank';
      toast.error('Delete failed', msg);
    } finally {
      setSaving(false);
    }
  };

  /** Removes a GST scrutiny record (DELETE /vendors/{id}/gst-scrutiny/{gst}); a row not saved yet just leaves the list. */
  const removeGstRow = async (id: string) => {
    const ok = await confirm({
      title: 'Remove GST Scrutiny?',
      message: 'This GST scrutiny record will be permanently removed from this supplier. This action cannot be undone.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    if (!vendorId || !/^\d+$/.test(id)) { setGstRows(prev => prev.filter(r => r.id !== id)); return; }
    setSaving(true);
    try {
      await api.delete(`/vendors/${vendorId}/gst-scrutiny/${id}`);
      setGstRows(prev => prev.filter(r => r.id !== id));
      setGstTick(n => n + 1);
      toast.success('GST scrutiny deleted', 'GST scrutiny record removed');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not delete GST scrutiny';
      toast.error('Delete failed', msg);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!vendorId || kycTab !== 'gst' || gstApplicable !== 'Yes') return;
    let live = true;
    api.get<{ meta?: GstScrutinyMeta }>(`/vendors/${vendorId}/gst-scrutiny`)
      .then(r => { if (live) setGstMeta(r.data?.meta ?? null); })
      .catch(() => { if (live) setGstMeta(null); });
    return () => { live = false; };
  }, [vendorId, kycTab, gstApplicable, gstTick]);

  const openGstPopup = () => {
    if (gstApplicable !== 'Yes' || !gstNumber.trim()) {
      toast.error('GST Number missing', 'Set GST Applicable to “Yes” and enter the GST Number on Supplier Identification (Stage 1) first.');
      return;
    }
    setEditingGstId(null);
    setGstDraft({ ...EMPTY_GST_DRAFT, gstNumber: gstNumber.trim().toUpperCase() });
    setGstPopupOpen(true);
  };
  const openGstEdit = (row: GstScrutinyRow) => {
    setEditingGstId(row.id);
    setGstDraft({ gstNumber: row.gstNumber, status: row.status, lastFilingDate: row.lastFilingDate,
      prevNonGst2aInvoice: row.prevNonGst2aInvoice, redFlags: row.redFlags, scrutinyDate: row.scrutinyDate });
    setGstPopupOpen(true);
  };
  const saveGstDraft = async (): Promise<FieldErrs | void> => {
    if (!gstDraft.gstNumber.trim())     { toast.error('Missing field', 'GST Number is required'); return; }
    if (!gstDraft.lastFilingDate)       { toast.error('Missing field', 'GST Last Filing Date is required'); return; }
    const gstErr = validateGstin(gstDraft.gstNumber); if (gstErr) { toast.error('Invalid GST Number', gstErr); return; }
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return; }

    try {
      const body = {
        gst_number: gstDraft.gstNumber,
        status: gstDraft.status,
        last_filing_date: gstDraft.lastFilingDate || null,
        prev_non_gst_2a_invoice: gstDraft.prevNonGst2aInvoice || null,
        red_flags: gstDraft.redFlags || null,
      };
      const { data } = editingGstId
        ? await api.put<{ data: ApiGstRow }>(`/vendors/${vendorId}/gst-scrutiny/${editingGstId}`, body)
        : await api.post<{ data: ApiGstRow }>(`/vendors/${vendorId}/gst-scrutiny`, body);
      const g = data.data;
      const gstNo = g.gst_number ?? '';
      const saved: GstScrutinyRow = {
        id: String(g.id),
        gstNumber: gstNo,
        status: toGstStatus(g.status),
        scrutinyDate: g.scrutiny_date ?? new Date().toISOString().slice(0, 10),
        lastFilingDate: g.last_filing_date ?? '',
        prevNonGst2aInvoice: g.prev_non_gst_2a_invoice ?? '',
        redFlags: g.red_flags ?? '',
      };
      setGstRows(prev => (editingGstId ? prev.map(r => (r.id === editingGstId ? saved : r)) : [saved, ...prev])
        .map(r => ({ ...r, gstNumber: gstNo })));
      setGstPopupOpen(false);
      setEditingGstId(null);
      setGstTick(n => n + 1);
      toast.success(editingGstId ? 'GST scrutiny updated' : 'GST scrutiny saved', g.gst_number ?? '');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not save GST scrutiny';
      toast.error('Save failed', msg);
      return apiFieldErrors(err, GST_ERR_KEYS);
    }
  };

  const kycTabAddMeta: Record<KycTab, { label: string; onClick: () => void }> = {
    company: { label: 'Add More Due Diligence', onClick: openDdPopup },
    owner:   { label: 'Add Owner KYC',          onClick: openOwnerPopup },
    license: { label: 'Add Trade License',      onClick: openLicPopup },
    bank:    { label: 'Add More Bank',          onClick: openBankPopup },
    gst:     { label: 'Add GST Scrutiny',       onClick: openGstPopup },
  };

  const toggleTradeDocSign = (code: string) => {
    setTradeDocRows(prev => prev.map(r => r.code === code ? { ...r, sendForSignature: !r.sendForSignature } : r));
  };
  const toggleAllTradeDocSign = () => {
    const isSignedRow = (s: string) => s === 'completed' || s === 'Signed';
    setTradeDocRows(prev => {
      const selectable = prev.filter(r => !isSignedRow(r.status));
      const allOn = selectable.length > 0 && selectable.every(r => r.sendForSignature);
      return prev.map(r => isSignedRow(r.status) ? r : { ...r, sendForSignature: !allOn });
    });
  };
  const sendTradeDoc = (code: string) => {
    const row = tradeDocRows.find(r => r.code === code);
    if (!row?.db_id) {
      toast.info('Not a library document', 'This row is a legacy placeholder. Pick a segment with mapped trade documents to enable signature sending.');
      return;
    }
    if (!vendorId) {
      toast.info('Save supplier first', 'Save the supplier before sending documents for signature.');
      return;
    }
    const reqId = row.signatureRequestId;
    if (reqId && row.status === 'inprogress') {
      if (isReminderCooldown(reqId)) {
        toast.info('Already reminded', `One reminder covers every document in this bundle. Try again in ${reminderCooldownSeconds(reqId)}s.`);
        return;
      }
      const bundleCount = tradeDocRows.filter(r => r.signatureRequestId === reqId).length;
      api.post(`/clm/signature-requests/${reqId}/remind`)
        .then((res) => {
          setRecentReminds(prev => ({ ...prev, [reqId]: Date.now() + 60_000 }));
          toast.success('Reminder sent',
            bundleCount > 1
              ? `The signer was notified about all ${bundleCount} documents in this signature request.`
              : 'The signer has been notified.',
          );
          const serverCount = Number(res?.data?.data?.reminder_count ?? NaN);
          const serverLastAt = (res?.data?.data?.last_reminder_sent_at ?? null) as string | null;
          setTradeDocRows(prev => prev.map(r => (
            r.signatureRequestId === reqId
              ? {
                  ...r,
                  reminder_count: Number.isFinite(serverCount) ? serverCount : (r.reminder_count ?? 0) + 1,
                  last_reminder_sent_at: serverLastAt ?? new Date().toISOString(),
                }
              : r
          )));
        })
        .catch(err => toast.error('Reminder failed', err?.response?.data?.message ?? 'Could not send the reminder. Try again later.'));
      return;
    }
    setSendForSignature([row.db_id]);
  };
  const sendSelectedTradeDocs = () => {
    const ids = tradeDocRows
      .filter(r => r.sendForSignature && r.db_id && r.status !== 'completed' && r.status !== 'Signed')
      .map(r => r.db_id!);
    if (ids.length === 0) {
      toast.info('Nothing selected', 'Tick one or more unsigned documents under "Send for Signature" first.');
      return;
    }
    if (!vendorId) {
      toast.info('Save supplier first', 'Save the supplier before sending documents for signature.');
      return;
    }
    setSendForSignature(ids.slice(0, 10));
  };

  const fetchProductOptsIfNeeded = async (force = false): Promise<ProductOpt[]> => {
    if (productOpts.length && !force) return productOpts;
    try {
      setProductOptsLoaded(false);
      type ProductRow = {
        id: number; product_code?: string; name?: string;
        status?: string; step_completed?: number;
        base_price?: number | string | null;
        segment_id?: number | null;
        hsn?: { hsn_code?: string } | null;
        segment?: { id?: number; title?: string; regulatory_status?: string } | null;
        gst_percentage?: { percentage?: number | string } | null;
      } & ProductPickFields;
      const res = await api.get<{ data?: ProductRow[] } | ProductRow[]>('/products?per_page=500&lite=1');
      const rows = Array.isArray(res.data) ? res.data : (res.data?.data ?? []);
      const eligible = rows.filter(r => r.segment_id != null || r.segment?.id != null);
      const opts: ProductOpt[] = eligible.map(r => ({
        value:    String(r.id),
        label:    `${formatProductCode(r.product_code) || (r.product_code ?? '')} — ${r.name ?? ''}`.replace(/^ — /, ''),
        code:     r.product_code ?? '',
        name:     r.name ?? '',
        hsn:      r.hsn?.hsn_code ?? '',
        segment:  r.segment?.title ?? '',
        segmentName: r.segment?.title ?? '',
        segmentReg:  (r.segment as { regulatory_status?: string } | null | undefined)?.regulatory_status ?? null,
        segmentId: r.segment_id ?? r.segment?.id ?? null,
        basePrice:     r.base_price != null ? String(r.base_price) : '',
        gstPercentage: r.gst_percentage?.percentage != null ? String(r.gst_percentage.percentage) : '',
        ...productPickExtras(r),
      }));
      setProductOpts(opts);
      return opts;
    } catch { }
    finally { setProductOptsLoaded(true); }
    return [];
  };
  const fetchGstPctOptsIfNeeded = async () => { };

  const reloadProductOpts = async (newId: number) => {
    setNewProductBusy(true);
    try {
      const opts = await fetchProductOptsIfNeeded(true);
      const fresh = opts.find(o => o.value === String(newId));

      if (!fresh) {
        toast.info('Not in the list yet', 'The product was saved, but it needs a segment before it can be mapped.');
        return;
      }
      const segSet = new Set((segment ?? []).map(Number).filter(n => n > 0));
      if (segSet.size > 0 && (fresh.segmentId == null || !segSet.has(fresh.segmentId))) {
        toast.info('Not in the list yet', `${fresh.name || 'The product'} is in a segment this supplier isn't onboarded for.`);
        return;
      }
      toast.success('Product created', `Select ${fresh.name || 'it'} in Product Name to map it.`);
    } finally { setNewProductBusy(false); }
  };

  const recomputeMapTotals = recomputeMappingTotals;

  const openMapPopup = () => {
    setMapEditingId(null);
    setMapDraft(EMPTY_MAP_DRAFT);
    setMapPopupOpen(true);
    void fetchProductOptsIfNeeded();
    void fetchGstPctOptsIfNeeded();
  };

  const onMapProductChange = (productIdStr: string) => {
    const picked = productOpts.find(p => p.value === productIdStr);
    setMapDraft(d => recomputeMapTotals({
      ...d,
      productId:     productIdStr,
      productCode:   picked?.code ?? '',
      productName:   picked?.name ?? '',
      hsnSacCode:    picked?.hsn  ?? '',
      segment:       picked?.segment ?? '',
      gstPercentage: picked?.gstPercentage ?? d.gstPercentage,
    }));
  };

  const [mappingBusy, setMappingBusy] = useState(false);

  const persistMappings = async (list: ProductMappingRow[]): Promise<boolean> => {
    if (!vendorId) return true;   
    try {
      await api.post(`/vendors/${vendorId}/step/products`, {
        mappings: list.map(m => ({
          product_id: m.productId,
          batch_serial_lot: m.batchSerialLot || null,
          purchase_price: m.purchasePrice,
          gst_percentage: m.gstPercentage,
          gst_amount: m.gstAmount,
          total_amount: m.totalAmount,
        })),
      });
      return true;
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not save the product mapping';
      toast.error('Save failed', msg);
      return false;
    }
  };

  const saveMapDraft = async () => {
    if (!mapDraft.productId)             { toast.error('Missing field', 'Pick a Product Name'); return; }
    {
      const opt = productOpts.find(o => o.value === mapDraft.productId);
      if (opt && (opt.gstPercentage === '' || opt.gstPercentage == null)) {
        toast.error('GST required', `${mapDraft.productCode || 'This product'} has no GST rate — set a GST on the product before mapping it to a supplier.`);
        return;
      }
    }
    {
      const segSet = new Set((segment ?? []).map(Number).filter(n => n > 0));
      const opt = productOpts.find(o => o.value === mapDraft.productId);
      if (segSet.size > 0 && opt && opt.segmentId != null && !segSet.has(opt.segmentId)) {
        toast.error('Segment mismatch', `${mapDraft.productCode || 'This product'} is in a segment this supplier isn't onboarded for.`);
        return;
      }
    }
    if (!mapDraft.purchasePrice.trim())  { toast.error('Missing field', 'Purchase Price is required'); return; }
    const price = parseFloat(mapDraft.purchasePrice);
    if (!isFinite(price) || price < 0)   { toast.error('Invalid price', 'Purchase Price must be a non-negative number'); return; }
    if (productMappings.some(m => m.productId === Number(mapDraft.productId) && m.id !== mapEditingId)) {
      toast.error('Already mapped', `${mapDraft.productCode} is already mapped to this supplier`);
      return;
    }
    if (mapEditingId) {
      const next = productMappings.map(r => r.id !== mapEditingId ? r : {
        ...r,
        productId:    Number(mapDraft.productId),
        productCode:  mapDraft.productCode,
        productName:  mapDraft.productName,
        hsnSacCode:   mapDraft.hsnSacCode,
        segment:      mapDraft.segment,
        batchSerialLot: mapDraft.batchSerialLot,
        purchasePrice: price,
        gstPercentage: parseFloat(mapDraft.gstPercentage) || 0,
        gstAmount:    parseFloat(mapDraft.gstAmount) || 0,
        totalAmount:  parseFloat(mapDraft.totalAmount) || price,
      });
      if (!(await persistMappings(next))) return;   
      setProductMappings(next);
      setMapEditingId(null);
      setMapPopupOpen(false);
      toast.success('Mapping updated', `${mapDraft.productCode} ${mapDraft.productName} updated`);
      return;
    }
    const row: ProductMappingRow = {
      id: uid(),
      productId:    Number(mapDraft.productId),
      productCode:  mapDraft.productCode,
      productName:  mapDraft.productName,
      hsnSacCode:   mapDraft.hsnSacCode,
      segment:      mapDraft.segment,
      batchSerialLot: mapDraft.batchSerialLot,
      purchasePrice: price,
      gstPercentage: parseFloat(mapDraft.gstPercentage) || 0,
      gstAmount:    parseFloat(mapDraft.gstAmount) || 0,
      totalAmount:  parseFloat(mapDraft.totalAmount) || price,
    };
    const next = [...productMappings, row];
    if (!(await persistMappings(next))) return;     
    setProductMappings(next);
    setMapPopupOpen(false);
    toast.success('Product mapped', `${row.productCode} ${row.productName} added`);
  };
  const removeMapRow = async (id: string) => {
    if (mappingBusy) return;
    const ok = await confirm({
      title: 'Remove Mapped Product?',
      message: 'This product mapping will be permanently removed from this supplier. This action cannot be undone.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    if (mappingBusy) return;
    setMappingBusy(true);
    try {
      const next = productMappings.filter(r => r.id !== id);
      if (!(await persistMappings(next))) return;
      setProductMappings(next);
    } finally {
      setMappingBusy(false);
    }
  };

  /* The product list (~65 KB) only adds HSN / segment to the step-3 mapped-products table, so it is
     fetched when that step shows - not on every Edit open (the merge below fills the rows when it lands). */
  useEffect(() => {
    if (step === 3 && productMappings.length > 0) void fetchProductOptsIfNeeded();
  }, [step, productMappings.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (productOpts.length === 0 || productMappings.length === 0) return;
    let dirty = false;
    const next = productMappings.map(m => {
      if (m.hsnSacCode && m.segment) return m;
      const opt = productOpts.find(o => Number(o.value) === Number(m.productId));
      if (!opt) return m;
      if ((m.hsnSacCode || '') === (opt.hsn || '') && (m.segment || '') === (opt.segment || '')) return m;
      dirty = true;
      return { ...m, hsnSacCode: m.hsnSacCode || opt.hsn || '', segment: m.segment || opt.segment || '' };
    });
    if (dirty) setProductMappings(next);
  }, [productOpts, productMappings]);

  const openMapEdit = (id: string) => {
    const row = productMappings.find(r => r.id === id);
    if (!row) return;
    setMapEditingId(id);
    setMapDraft({
      productId: row.productId != null ? String(row.productId) : '',
      productCode: row.productCode,
      productName: row.productName,
      hsnSacCode: row.hsnSacCode,
      segment: row.segment,
      batchSerialLot: row.batchSerialLot,
      purchasePrice: String(row.purchasePrice ?? ''),
      gstPercentage: String(row.gstPercentage ?? ''),
      gstAmount: String(row.gstAmount ?? ''),
      totalAmount: String(row.totalAmount ?? ''),
    });
    setMapPopupOpen(true);
    void fetchProductOptsIfNeeded();
    void fetchGstPctOptsIfNeeded();
  };

  const [contactEditingId, setContactEditingId] = useState<number | null>(null);
  /* Figma: every contact is added in the Add Contact Person popup. The first one (and an edit of the
     primary row) is the supplier's primary contact, saved with the address; the rest are extra contacts. */
  const openContactPopup = () => {
    setContactEditingId(null);
    setEditingPrimary(!savedPrimary);
    setContactDraft({ name: '', designation: '', phone: '', email: '', whatsapp: true, attachmentName: '', attachmentFile: null });
    setContactPopupOpen(true);
  };
  const startEditPrimary = () => {
    setContactEditingId(null);
    setEditingPrimary(true);
    setContactDraft({
      name: contactName,
      designation,
      phone: contactNo,
      email,
      whatsapp: whatsappEnabled,
      attachmentName: savedPrimary?.attachmentName ?? '',
      attachmentFile: attachment,
      attachmentPath: primaryAttachmentPath || undefined,
      attachmentUrl: primaryAttachmentUrl || undefined,
    });
    setContactPopupOpen(true);
  };
  const openContactEdit = (id: number) => {
    const c = extraContacts.find(x => x.id === id);
    if (!c) return;
    setContactEditingId(id);
    setContactDraft({
      name: c.name,
      designation: c.designation,
      phone: c.phone,
      email: c.email,
      whatsapp: c.whatsapp,
      attachmentName: c.attachmentName,
      attachmentFile: c.attachmentFile ?? null,
      attachmentPath: c.attachmentPath,
      attachmentUrl: c.attachmentUrl,
    });
    setContactPopupOpen(true);
  };
  type ApiContactRow = {
    id: number; contact_name?: string | null; designation?: string | null;
    contact_no?: string | null; email?: string | null; whatsapp_enabled?: boolean;
    attachment_path?: string | null; attachment_url?: string | null;
  };
  const mapApiContact = (c: ApiContactRow): ContactRow => {
    const raw = (c.attachment_path ?? '').split('/').pop() ?? '';
    const label = raw.includes('__') ? raw.slice(raw.indexOf('__') + 2) : raw;
    return {
      id: c.id,
      name: c.contact_name ?? '',
      designation: c.designation ?? '',
      phone: c.contact_no ?? '',
      email: c.email ?? '',
      whatsapp: c.whatsapp_enabled ?? true,
      attachmentName: label,
      attachmentPath: c.attachment_path ?? undefined,
      attachmentUrl: c.attachment_url ?? undefined,
    };
  };

  // Ignore repeat clicks while a contact save is in flight (double-click used to create duplicate contacts).
  const contactSavingRef = useRef(false);
  const saveContactDraft = async (): Promise<FieldErrs | void> => {
    if (contactSavingRef.current) return;
    contactSavingRef.current = true;
    try {
      return await saveContactDraftOnce();
    } finally {
      contactSavingRef.current = false;
    }
  };

  const saveContactDraftOnce = async (): Promise<FieldErrs | void> => {
    const missing: string[] = [];
    if (!contactDraft.name.trim())        missing.push('Contact Person Name');
    if (!contactDraft.designation.trim()) missing.push('Designation');
    if (!contactDraft.phone.trim())       missing.push('Contact No');
    if (!contactDraft.email.trim())       missing.push('Email');
    if (missing.length) {
      toast.error('Missing required fields', `Please fill: ${missing.join(', ')}`);
      return;
    }
    const phoneErr = validateContactNumber(contactDraft.phone, 'Contact No', supplierDocType === 'domestic');
    if (phoneErr) { toast.error('Invalid Contact No', phoneErr); return; }
    const emailErr = validateEmail(contactDraft.email);
    if (emailErr) { toast.error('Invalid Email', emailErr); return; }
    const emailNorm = contactDraft.email.trim().toLowerCase();
    const usedEmails = new Set<string>([
      ...(editingPrimary ? [] : [email.trim().toLowerCase()]),
      ...extraContacts.filter(c => c.id !== contactEditingId).map(c => (c.email ?? '').trim().toLowerCase()),
    ].filter(Boolean));
    if (usedEmails.has(emailNorm)) {
      toast.error('Duplicate Email', 'This email is already used by another contact — each contact must have a unique email.');
      return;
    }
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return; }

    if (editingPrimary) {
      let primaryErrs: FieldErrs = {};
      const ok = await saveContacts({
        outerSpinner: false,
        onError: e => { primaryErrs = apiFieldErrors(e, CONTACT_ERR_KEYS); },
        primary: {
          name: contactDraft.name.trim(),
          designation: contactDraft.designation.trim(),
          phone: contactDraft.phone,
          email: emailNorm,
          whatsapp: contactDraft.whatsapp,
          file: contactDraft.attachmentFile ?? null,
          attachmentPath: contactDraft.attachmentFile ? undefined : contactDraft.attachmentPath,
        },
      });
      if (ok) { setContactPopupOpen(false); setEditingPrimary(false); }
      return ok ? undefined : primaryErrs;
    }

    const fd = new FormData();
    fd.append('contact_name', contactDraft.name);
    fd.append('designation', contactDraft.designation || '');
    fd.append('contact_no', contactDraft.phone || '');
    fd.append('email', emailNorm);
    fd.append('whatsapp_enabled', contactDraft.whatsapp ? '1' : '0');
    if (contactDraft.attachmentFile) fd.append('attachment', contactDraft.attachmentFile);
    else if (contactDraft.attachmentPath) fd.append('attachment_path', contactDraft.attachmentPath);
    else fd.append('remove_attachment', '1');  

    try {
      if (contactEditingId !== null) {
        fd.append('_method', 'PUT');  
        const { data } = await api.post<{ data: ApiContactRow }>(`/vendors/${vendorId}/contacts/${contactEditingId}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        const saved = mapApiContact(data.data);
        setExtraContacts(prev => prev.map(c => c.id === contactEditingId ? saved : c));
        toast.success('Contact updated', `${saved.name} updated`);
      } else {
        const { data } = await api.post<{ data: ApiContactRow }>(`/vendors/${vendorId}/contacts`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        const saved = mapApiContact(data.data);
        setExtraContacts(prev => [...prev, saved]);
        toast.success('Contact saved', `${saved.name} added`);
      }
      setContactPopupOpen(false);
      setContactEditingId(null);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not save contact';
      toast.error('Save failed', msg);
      return apiFieldErrors(err, CONTACT_ERR_KEYS);
    }
  };

  const removeExtraContact = async (id: number) => {
    const ok = await confirm({
      title: 'Delete Contact Person?',
      message: 'This contact person will be permanently deleted from this supplier. This action cannot be undone.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    if (!vendorId) { setExtraContacts(prev => prev.filter(c => c.id !== id)); return; }
    setSaving(true);
    try {
      await api.delete(`/vendors/${vendorId}/contacts/${id}`);
      setExtraContacts(prev => prev.filter(c => c.id !== id));
      toast.success('Contact deleted', 'Contact person removed');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not delete contact';
      toast.error('Delete failed', msg);
    } finally {
      setSaving(false);
    }
  };

  const kycDocCount =
    kycTab === 'company' ? (ddRows.length      || segmentDocs.dd.length) :
    kycTab === 'owner'   ? (ownerRows.length   || segmentDocs.kyc.length) :
    kycTab === 'license' ? (licenseRows.length || segmentDocs.tl.length) :
    kycTab === 'bank'    ? bankRows.length :
                           gstRows.length;

  return createPortal((
    <div className="avm-backdrop">
      <div className="avm-modal" onClick={(e) => e.stopPropagation()} style={{ position: 'relative' }}>
        {(saving || segAddLoading) && <div className="avm-busy-veil" aria-hidden />}
        {/* Wizard frame (Figma supplierModalShell / renderSupplierStage): header, stage cards, footer - supplier-wizard.css. */}
        {/* Wizard frame on the Master Kit (header and footer, as the Customer form); the stage strip and the
            previous-stages summary stay the Supplier's own. */}
        <MasterPopupHeader form icon={SVW_ICO.addUser} onClose={onClose}
          title={isEdit ? `Edit Supplier${vendorCode ? ` — ${vendorCode}` : ''}` : 'Add Supplier'}
          sub={isEdit ? 'Review, update, and modify this supplier profile, compliance, and product details.' : 'Capture, verify, and onboard suppliers with complete compliance and product readiness.'}
          actions={canMapProducts && (picksGoods || picksService) ? (
            <MasterPopupHeadButton
              onClick={() => {
                if (isGoodsSupplier && serviceBucket) setMappedBothOpen(true);
                else if (isGoodsSupplier) setMappedListOpen(true);
                else if (serviceBucket) setMappedServicesOpen(true);
              }}
              disabled={!vendorId || typeUnsaved || !canMapAnything}
              title={!vendorId ? 'Save the Supplier Legal Identity step first to map products or services'
                : typeUnsaved ? 'Supplier Type changed — click Update & Next to save it, then map products or services'
                : isGoodsSupplier && serviceBucket ? 'Map products and services to this supplier'
                : isGoodsSupplier ? 'Map products to this supplier'
                : serviceBucket ? 'Map services to this supplier'
                : 'Products or services can’t be mapped to this Supplier Type'}
            >
              {SVW_ICO.tag}<span>Map {mapLabel}{mappedTotal > 0 ? ` (${mappedTotal})` : ''}</span>
            </MasterPopupHeadButton>
          ) : undefined} />

        <div className="svw-stages">
          <WizardStage n={1} title="Supplier Legal Identity" sub="Company, GST, PAN & contact" current={step} icon={SVW_ICO.building} />
          <div className={`svw-stage-link${step > 1 ? ' is-done' : ''}`} aria-hidden />
          <WizardStage n={2} title="Standard Documentation" sub="Due diligence, KYC, licence & bank" current={step} icon={SVW_ICO.shield} />
        </div>

        <div className="avm-body">
          {step === 1 && (
            <div className="sup-kinds svw-tabs" role="tablist">
              <button
                type="button" role="tab" aria-selected={idTab === 'identification'}
                className={`sup-kind${idTab === 'identification' ? ' is-on' : ''}`}
                disabled={loadingEdit || mastersLoading || advancing}
                onClick={() => setIdTab('identification')}
              ><span className="sup-kind__ico">{SVW_ICO.idCard}</span>Supplier Identification &amp; Address Details</button>
              <button
                type="button" role="tab" aria-selected={idTab === 'address'}
                className={`sup-kind${idTab === 'address' ? ' is-on' : ''}`}
                disabled={saving || advancing || loadingEdit || mastersLoading}
                onClick={async () => { if (saving || advancing || idTab === 'address') return; setAdvancing(true); try { const ok = await saveIdentity(); if (ok) setIdTab('address'); } finally { setAdvancing(false); } }}
              ><span className="sup-kind__ico">{SVW_ICO.user}</span>Contact Person Details</button>
            </div>
          )}
          {(loadingEdit || mastersLoading || advancing) ? (
            <div className="avm-load-overlay avm-load-overlay-static" role="status" aria-live="polite" aria-label="Loading supplier form">
              <div style={{ width: '100%' }}>
                {step === 1 && idTab === 'identification' && !advancing
                  ? <Step1IdentitySkeleton />
                  : step === 1 && (idTab === 'identification' || !advancing)
                    ? <Step1ContactSkeleton />
                    : <ShimmerForm sections={4} cols={3} fieldsPerSection={6} header={false} />}
              </div>
            </div>
          ) : (<>
          {/* Summary bar + Stage 2 tabs: one sticky block, so both stay in view while the form scrolls. */}
          <div className={`svw-pin ${step === 2 && !prevOpen ? 'is-pinned' : 'is-free'}`}>
          {step > 1 && (() => {
            type PrevField = {
              label: string;
              value: string;
              node?: React.ReactNode;
              tip?: React.ReactNode;
              href?: string;        
              suffix?: string;      
              /** Columns the cell spans in the 4-column grid (4 = the whole row). */
              span?: 2 | 3 | 4;
            };
            type PrevGroup =
              | { label: string; kind: 'grid'; fields: PrevField[] }
              | { label: string; kind: 'line'; parts: string[]; empty: string };
            type PrevStage = {
              name: string;
              groups: PrevGroup[];
            };
            const prevStages: PrevStage[] = [];
            if (step > 1) {
              /* Figma sfPrevSummary, stage 01: Basic Company Details, Address, Contact Persons, Product &
                 Service Mapping - every field the stage captured, read-only. */
              const segNames = segment.map(id => segmentOpts.find(x => x.value === String(id))?.label ?? segText(id)).join(', ');
              const contacts = [contactName, ...extraContacts.map(c => c.name)].map(n => (n ?? '').trim()).filter(Boolean);
              const productNames = productMappings.map(m => m.productName).filter(Boolean);
              const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
              const groups: PrevGroup[] = [
                {
                  label: 'Basic Company Details', kind: 'grid', fields: [
                    { label: 'Company Name',         value: companyName || '—' },
                    { label: 'Company Legal Name',   value: legalName || '—' },
                    { label: 'Company Website',      value: website || '—' },
                    { label: 'Supplier Type',        value: pickedTypes.map(t => labelFor(t, SUPPLIER_TYPE_OPTS) || t).join(', ') || '—' },
                    { label: 'Supplier Segment',     value: segNames || '—' },
                    { label: 'Supplier Category',    value: (SUPPLIER_CATEGORY_OPTS.find(o => o.value === supplierCategory)?.label) || '—' },
                    { label: 'Risk Level',           value: labelFor(riskLevel, riskLevelOpts) || '—' },
                    { label: 'Supplier Behaviour',   value: vendorBehaviour || '—' },
                    { label: supplierDocType === 'domestic' ? 'GST Number' : 'Tax Identification Number (TIN)', value: gstNumber || '—' },
                    { label: 'Origin',               value: supplierDocType === 'domestic' ? 'Domestic' : 'International' },
                    ...(isEdit ? [{ label: 'Edit Reference', value: vendorCode || '—' }] : []),
                  ],
                },
                {
                  label: 'Supplier Address Details', kind: 'grid', fields: [
                    { label: 'Registered Office Address', value: registeredOffice || '—', span: 4 },
                    { label: 'Country',    value: labelFor(country, countryOpts) || '—' },
                    { label: 'State',      value: labelFor(state, stateOpts) || '—' },
                    ...(supplierDocType === 'domestic' ? [{ label: 'State Code', value: stateCode || '—' }] : []),
                    { label: 'City',       value: city || '—' },
                    { label: 'Pin Code',   value: pincode || '—' },
                    { label: 'Google Location Link', value: googleLocation || '—', href: googleLocation || undefined, span: 3 },
                  ],
                },
                {
                  label: 'Contact Person Details', kind: 'grid', fields: [
                    { label: 'Contact Persons',     value: contacts.length ? `${contacts.length} added` : '—' },
                    { label: 'Primary Contact',     value: contactName ? `${contactName} · ${designation || 'Primary Contact'}` : '—' },
                    { label: 'Contact No',          value: contactNo || '—' },
                    { label: 'Email',               value: email || '—' },
                    { label: 'All Contact Persons', value: contacts.join(', ') || '—', span: 4 },
                  ],
                },
              ];
              if (picksGoods || picksService) {
                groups.push({
                  label: 'Product & Service Mapping', kind: 'grid', fields: [
                    ...(picksGoods ? [{ label: 'Mapped Products', value: plural(productMappings.length, 'product') }] : []),
                    ...(picksService ? [{ label: 'Mapped Services', value: plural(mappedServices.length, 'service') }] : []),
                    { label: 'Product / Service Names', value: [...productNames, ...mappedServices.map(m => m.code || m.name)].join(', ') || '—', span: 4 },
                  ],
                });
              }
              prevStages.push({ name: 'Supplier Legal Identity', groups });
            }

            if (step > 2) {
              const bank = bankRows[0];
              const dd   = ddRows[0];
              const own  = ownerRows[0];
              const kycGroups: PrevGroup[] = [];

              if (bank) {
                kycGroups.push({
                  label: 'Bank Details', kind: 'grid',
                  fields: [
                    { label: 'Bank Name',      value: bank.bankName || '—' },
                    { label: 'Branch',         value: bank.branchName || '—' },
                    { label: 'Account Number', value: bank.accountNumber || '—' },
                    { label: supplierDocType === 'international' ? 'SWIFT / BIC' : 'IFSC Code', value: bank.ifsc || '—' },
                  ],
                });
              }
              if (dd) {
                const fileLabel = dd.fileName || (dd.existingPath ? dd.existingPath.split('/').pop() ?? '' : '');
                const href = dd.existingUrl || (dd.existingPath ? resolveFileUrl(dd.existingPath) : (dd.file ? URL.createObjectURL(dd.file) : ''));
                kycGroups.push({
                  label: 'Company Due Diligence', kind: 'grid',
                  fields: [{
                    label: dd.documentName || 'Document',
                    value: fileLabel || '—',
                    href: href || undefined,
                    suffix: dd.expiry && dd.expiry !== 'N/A' ? `(Validity: ${dd.expiry})` : undefined,
                  }],
                });
              }
              if (own) {
                kycGroups.push({
                  label: 'Owner KYC', kind: 'grid',
                  fields: [
                    { label: 'Document Name',     value: own.documentName || '—' },
                    { label: 'Issuing Authority', value: own.issuingAuthority || '—' },
                    { label: 'Document Number',   value: own.documentNumber || '—' },
                    { label: 'Issue Date',        value: fmtDMY(own.issueDate) },
                  ],
                });
              }
              if (kycGroups.length) {
                prevStages.push({
                  name: 'Standard Documentation',
                  groups: kycGroups,
                });
              }
            }

            if (prevStages.length === 0) return null;

            return (
              /* "What We Did in the Previous Stages" (Figma sfPrevSummary): the Product module's summary
                 strip (product-form.css .apm-prev-*) - Summary | title, note, chevron; numbered stage cards. */
              <div className={`apm-prev svw-prev${prevOpen ? ' is-open' : ''}`}>
                <div className="apm-prev-head" role="button" tabIndex={0} aria-expanded={prevOpen}
                  onClick={() => setPrevOpen(o => !o)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPrevOpen(o => !o); } }}>
                  <span className="apm-prev-ico">{SVW_ICO.history}</span>
                  <div className="apm-prev-headtext">
                    <div className="apm-prev-row">
                      <span className="apm-prev-label">Summary</span>
                      <span className="apm-prev-sep" />
                      <span className="apm-prev-title">What We Did in the Previous Stages</span>
                    </div>
                    <div className="apm-prev-sub">Read-only summary of all completed stages so far — {prevStages.length} stage{prevStages.length !== 1 ? 's' : ''} done.</div>
                  </div>
                  <span className="apm-prev-chev">{SVW_ICO.chevD}</span>
                </div>
                {prevOpen && (
                  <div className="apm-prev-body">
                    {prevStages.map((st, si) => (
                      <div key={st.name} className="apm-prev-stage">
                        <div className="apm-prev-stage-hd">
                          <span className="apm-prev-stage-num">{String(si + 1).padStart(2, '0')}</span>
                          <span className="apm-prev-stage-t">{st.name}</span>
                          <span className="apm-prev-stage-done">{SVW_ICO.tick}Completed</span>
                        </div>
                        <div className="apm-prev-stage-bd">
                          {st.groups.map(g => (
                            <div key={g.label} className="apm-prev-grp">
                              <div className="apm-prev-grp-t">{g.label}</div>
                              <div className="apm-prev-sumgrid">
                                {g.kind === 'grid' ? g.fields.map((f, j) => {
                                  const empty = !f.node && (!f.value || f.value === '—');
                                  return (
                                    <div key={`${f.label}-${j}`} className={`apm-prev-sumcell${f.span === 4 ? ' is-full' : f.span ? ` is-span${f.span}` : ''}`}>
                                      <span className="apm-prev-sumk">{f.label}</span>
                                      {empty ? <span className="apm-prev-sumv is-empty">— Not provided</span>
                                        : f.href ? <Tooltip label={f.value}><a href={f.href} target="_blank" rel="noopener noreferrer" className="apm-prev-sumv svw-prev-link">{f.value}</a></Tooltip>
                                        : <Tooltip label={f.tip ?? f.value}><span className="apm-prev-sumv">{f.node ?? f.value}{f.suffix ? <span className="svw-prev-suffix"> {f.suffix}</span> : null}</span></Tooltip>}
                                    </div>
                                  );
                                }) : (
                                  <div className="apm-prev-sumcell is-full">
                                    {g.parts.length
                                      ? <span className="apm-prev-sumv">{g.parts.join(' · ')}</span>
                                      : <span className="apm-prev-sumv is-empty">— {g.empty}</span>}
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
          {step === 2 && (
            <div className="sup-kinds svw-tabs" role="tablist">
              {KYC_TABS.filter(t => t.key !== 'gst' || gstApplicable === 'Yes').map(t => (
                <button key={t.key} type="button" role="tab" aria-selected={kycTab === t.key}
                  className={`sup-kind${kycTab === t.key ? ' is-on' : ''}`} onClick={() => setKycTab(t.key)}>
                  <span className="sup-kind__ico">{KYC_TAB_ICON[t.key]}</span>{t.label}
                </button>
              ))}
            </div>
          )}
          </div>

          {step === 1 && (
            <>
              {idTab === 'identification' && (
                <SectionCard icon={<i className="ri-home-line" />} title="Basic Company Details" subtitle="Supplier identity, type, and risk classification">
                  <div className="avm-grid-3">
                    <Field label="Company Name" required error={fieldErrors.companyName}>
                      <MasterInput
                        placeholder="e.g. ABC Logistics"
                        value={companyName}
                        maxLength={COMPANY_NAME_MAX}
                        onChange={e => handleCompanyNameChange(e.target.value, 'companyName', setCompanyName)}
                      />
                    </Field>
                    <Field label="Company Legal Name" required error={fieldErrors.legalName}>
                      <MasterInput
                        placeholder="ABC Logistics Pvt Ltd"
                        value={legalName}
                        maxLength={COMPANY_NAME_MAX}
                        onChange={e => handleCompanyNameChange(e.target.value, 'legalName', setLegalName)}
                      />
                    </Field>
                    <Field label="Supplier Type" required error={fieldErrors.vendorType}
                      badge="Multi-select">
                      <LockField locked={!!typeLock} onLockClick={typeLockToast}>
                        <SupplierTypeSelect
                          value={pickedTypes}
                          onChange={(v) => { setVendorType(v[0] ?? ''); setExtraVendorTypes(v.slice(1)); clearFieldError('vendorType'); }}
                          invalid={!!fieldErrors.vendorType}
                          disabled={!!typeLock}
                        />
                      </LockField>
                    </Field>
                  </div>
                  <div className="avm-grid-3">
                    <Field label="Company Website" error={fieldErrors.website}>
                      <MasterInput placeholder="https://abclogistics.com" value={website} onChange={e => { setWebsite(e.target.value); clearFieldError('website'); }} />
                    </Field>
                    <Field label="Supplier Segment" required addNew addLoading={segAddLoading} onAdd={openSegmentAdd} error={fieldErrors.segment}
                      badge="Multi-select">
                      <SegmentPicker
                        value={segment}
                        options={sortedSegmentOpts}
                        placeholder="Select Segment"
                        invalid={!!fieldErrors.segment}
                        disabledValues={disabledSegmentIds}
                        disabledHint={segmentDisabledHint}
                        extraBadges={(id) => {
                          const t = segTypesById.get(String(id));
                          if (!t || t.size === 0) return null;
                          const badge = (text: string, title: string, color: string, bg: string, bd: string, onClick?: (e: React.MouseEvent) => void) => (
                            <span className="seg-type-badge" title={title} onClick={onClick} style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '.02em', padding: '1px 6px', borderRadius: 10, whiteSpace: 'nowrap', color, background: bg, border: `1px solid ${bd}`, cursor: onClick ? 'pointer' : undefined, '--sb-dk': SEG_TAG_DARK[text] } as React.CSSProperties}>{text}</span>
                          );
                          const intl = () => badge('INT', 'International rule', '#3730a3', '#eef2ff', '#c7d2fe');
                          const dom  = () => badge('DOM', 'Domestic rule', '#0f766e', '#ecfdf5', '#99f6e4');
                          if (t.has('international') && t.has('domestic')) {
                            return expandedSegBadges.has(String(id))
                              ? <>{intl()}{dom()}</>
                              : badge('+2', 'Both International & Domestic — click to show', '#6d28d9', '#f5f3ff', '#ddd6fe',
                                  (e) => { e.stopPropagation(); toggleSegBadge(String(id)); });
                          }
                          return t.has('international') ? intl() : dom();
                        }}
                        onChange={vs => {
                          const added = vs.filter(s => !segment.includes(s));
                          const badAdd = country ? added.filter(s => {
                            const t = segTypesById.get(String(s));
                            return t && t.size > 0 && !t.has(supplierDocType);
                          }) : [];
                          if (badAdd.length) {
                            const names = badAdd.map(segText);
                            const label = supplierDocType === 'domestic' ? 'Domestic' : 'International';
                            toast.error(
                              'Segment not allowed',
                              `${names.join(', ')} has no ${label} rule — this is a ${label} supplier. Add the ${label} rule in the Document Control Panel first.`,
                            );
                            vs = vs.filter(s => !badAdd.includes(s));
                          }
                          const removed = segment.filter(s => !vs.includes(s));
                          if (removed.length) {
                            const lockedRemoved = removed.filter(s => lockedSegments.includes(s));
                            const uploadedSet = new Set(uploadedKeys);
                            const docRemoved = removed.filter(s => !lockedRemoved.includes(s)
                              && (segReqKeys[String(s)] ?? []).some(k => uploadedSet.has(k)));
                            if (lockedRemoved.length) {
                              const label = segText;
                              const by = (r: string) => lockedRemoved.filter(s => lockedSegmentReasons[String(s)] === r).map(label);
                              const poNames   = lockedRemoved.filter(s => !['spi', 'product'].includes(lockedSegmentReasons[String(s)] ?? '')).map(label);
                              const spiNames  = by('spi');
                              const prodNames = by('product');
                              if (poNames.length) {
                                toast.error('Cannot remove segment', `${poNames.join(', ')} — used on a Purchase Order.`);
                              }
                              if (spiNames.length) {
                                toast.error('Cannot remove segment', `${spiNames.join(', ')} — used on a Supplier Invoice.`);
                              }
                              if (prodNames.length) {
                                toast.error('Cannot remove segment', `${prodNames.join(', ')} — has a mapped product. Unmap it first.`);
                              }
                            }
                            if (docRemoved.length) {
                              const n = docRemoved.map(segText);
                              toast.error(
                                'Cannot remove segment',
                                `${n.join(', ')} — has uploaded documents. Delete them in KYC / Due Diligence first.`,
                              );
                            }
                            const blocked = [...lockedRemoved, ...docRemoved];
                            if (blocked.length) vs = [...vs, ...blocked.filter(s => !vs.includes(s))];
                          }
                          setSegment(vs);
                          clearFieldError('segment');
                        }}
                      />
                    </Field>
                    <Field label="Risk Level" required error={fieldErrors.riskLevel}>
                      <SelectInput value={riskLevel} onChange={(v) => { setRiskLevel(v); clearFieldError('riskLevel'); }} placeholder="Select" options={riskLevelOpts} />
                    </Field>
                  </div>
                  <div className="avm-grid-3">
                    <Field label="Supplier Behaviour" required error={fieldErrors.vendorBehaviour}>
                      <SelectInput value={vendorBehaviour} onChange={(v) => { setVendorBehaviour(v); clearFieldError('vendorBehaviour'); }} placeholder="Select" options={supplierBehaviourOptions} />
                    </Field>
                    <Field label="Supplier Category">
                      <SelectInput
                        value={supplierCategory}
                        onChange={setSupplierCategory}
                        placeholder="Select"
                        options={SUPPLIER_CATEGORY_OPTS}
                      />
                    </Field>
                    <Field
                      label={isInternational ? 'Tax Identification Number (TIN)' : 'GST Number'}
                      required={isInternational || gstApplicable === 'Yes'}
                      error={fieldErrors.gstNumber}
                    >
                      <LockField locked={stateLocked} onLockClick={lockToast}>
                        <MasterInput
                          placeholder={isInternational ? 'e.g. GB 123456789 / 01' : 'e.g. 27AADCI6120M1ZH'}
                          value={gstNumber}
                          maxLength={isInternational ? TIN_MAX : 15}
                          disabled={stateLocked || (!isInternational && gstApplicable !== 'Yes')}
                          onChange={e => {
                            setGstNumber(isInternational
                              ? sanitizeTin(e.target.value)
                              : e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15));
                            clearFieldError('gstNumber');
                          }}
                        />
                      </LockField>
                    </Field>
                  </div>
                </SectionCard>
              )}

              {idTab === 'identification' && (
                <SectionCard icon={<i className="ri-map-pin-line" />} title="Supplier Address Details" subtitle="Registered office and location">
                  <div className="avm-grid-2" style={{ gridTemplateColumns: '1fr' }}>
                    <Field label="Registered Office Address" required error={fieldErrors.registeredOffice}>
                      <MasterInput
                        placeholder="Plot 21, Industrial Area"
                        value={registeredOffice}
                        maxLength={200}
                        onChange={e => applySanitizer(e.target.value, 'registeredOffice', setRegisteredOffice, sanitizeKycAddress)}
                      />
                    </Field>
                  </div>
                  <div className="avm-grid-3">
                    <Field label="Country" required error={fieldErrors.country}>
                      <LockField
                        locked={stateLocked || countryScopeLocked}
                        onLockClick={stateLocked ? lockToast : scopeLockToast}
                      >
                        <SelectInput
                          value={country}
                          onChange={(v) => { setCountry(v); setState(''); setStateCode(''); clearFieldError('country'); }}
                          placeholder={scope === 'international' ? 'Select Country (outside India)' : 'Select Country'}
                          options={scopedCountryOpts}
                          disabled={stateLocked || countryScopeLocked}
                        />
                      </LockField>
                    </Field>
                    <Field label="State" required error={fieldErrors.state}>
                      <LockField locked={stateLocked} onLockClick={lockToast}>
                        <SelectInput
                          value={state}
                          onChange={(v) => {
                            setState(v);
                            const sc = stateCodeRows.find(r => r.state_id === v)?.state_code ?? '';
                            setStateCode(sc);
                            clearFieldError('state');
                            clearFieldError('stateCode');
                          }}
                          placeholder={country ? 'Select State' : 'Select country first'}
                          options={stateOpts}
                          disabled={!country || stateLocked}
                        />
                      </LockField>
                    </Field>
                    <CityField
                      value={city}
                      error={fieldErrors.city}
                      onChange={v => applySanitizer(v, 'city', setCity, raw => sanitizeKycAlpha(raw, 60))}
                    />
                  </div>
                  <div className="avm-grid-1">
                    <Field label="Google Location Link" error={fieldErrors.googleLocation}>
                      <MasterInput
                        placeholder="Paste the Google Maps link — e.g. https://maps.app.goo.gl/…"
                        value={googleLocation}
                        maxLength={1000}
                        onChange={e => { setGoogleLocation(e.target.value); clearFieldError('googleLocation'); }}
                      />
                    </Field>
                  </div>
                </SectionCard>
              )}

              {idTab === 'address' && (
                <>
                  <SectionCard stacked icon={SVW_ICO.addUserSm} title="Contact Persons Details" subtitle="Points of contact for this supplier"
                    count={(savedPrimary ? 1 : 0) + extraContacts.length} headerAction={
                    <button type="button" className="apm-sup-map" onClick={openContactPopup}>{MAP_ICO.plus}Add Contact Person</button>
                  }>
                    {(() => {
                      type Row = {
                        key: string;
                        isPrimary: boolean;
                        contactId?: number;
                        name: string;
                        designation: string;
                        phone: string;
                        email: string;
                        whatsapp: boolean;
                        attachmentName: string;
                        attachmentHref: string;
                      };
                      const rows: Row[] = [];
                      if (savedPrimary) {
                        rows.push({
                          key: 'primary',
                          isPrimary: true,
                          name: savedPrimary.name,
                          designation: savedPrimary.designation,
                          phone: savedPrimary.phone,
                          email: savedPrimary.email,
                          whatsapp: savedPrimary.whatsapp,
                          attachmentName: savedPrimary.attachmentName,
                          attachmentHref: savedPrimary.attachmentHref,
                        });
                      }
                      extraContacts.forEach(c => rows.push({
                        key: String(c.id),
                        isPrimary: false,
                        contactId: c.id,
                        name: c.name,
                        designation: c.designation,
                        phone: c.phone,
                        email: c.email,
                        whatsapp: c.whatsapp,
                        attachmentName: c.attachmentName,
                        attachmentHref: c.attachmentUrl || (c.attachmentPath ? resolveFileUrl(c.attachmentPath) : ''),
                      }));

                      if (rows.length === 0) {
                        return (
                          <MasterPopupEmpty icon={SVW_ICO.user} title="No contact persons added yet">
                            Use <em>Add Contact Person</em> to add a point of contact for this supplier.
                          </MasterPopupEmpty>
                        );
                      }
                      return (
                        <MasterPopupTableBox>
                          <MasterTable<Row> rows={rows} rowKey={r => r.key} empty="" columns={[
                            { key: 'sr', label: 'Sr. No', width: 60, render: (_r, i) => <MkSr n={i + 1} /> },
                            { key: 'name', label: 'Name', width: 190, align: 'left', indent: true, render: r => (
                              <MkEntity icon={initialsOf(r.name)} title={r.name || '—'} maxChars={20} />
                            ) },
                            { key: 'desig', label: 'Designation', width: 150, render: r => r.designation ? <MkClip text={r.designation} max={20} /> : <MkDash /> },
                            { key: 'phone', label: 'Contact No', width: 130, render: r => r.phone ? <MkLine strong icon={SVW_ICO.phone}>{r.phone}</MkLine> : <MkDash /> },
                            { key: 'email', label: 'Email', width: 190, render: r => r.email
                              ? <MkLine strong icon={SVW_ICO.mail}><MkClip text={r.email} max={22} /></MkLine> : <MkDash /> },
                            { key: 'wa', label: 'WhatsApp', width: 90, render: r => r.whatsapp
                              ? <MkPill tone="green" dot>Yes</MkPill> : <MkPill tone="grey" dot>No</MkPill> },
                            { key: 'card', label: 'Business Card', width: 220, render: r => <FileChip name={r.attachmentName} href={r.attachmentHref} /> },
                            { key: 'act', label: 'Action', width: 100, render: r => (
                              <MkActions>
                                {r.isPrimary ? <>
                                  <MkAction label="Edit primary contact" icon={MAP_ROW_ICO.edit} onClick={startEditPrimary} />
                                  <MkAction soft locked label="Primary contact can’t be deleted" icon={MAP_ROW_ICO.bin}
                                    onClick={() => toast.info('Primary contact locked', 'The primary contact can’t be deleted here.')} />
                                </> : <>
                                  <MkAction label="Edit" icon={MAP_ROW_ICO.edit} onClick={() => r.contactId !== undefined && openContactEdit(r.contactId)} />
                                  <MkAction soft label="Delete" icon={MAP_ROW_ICO.bin} onClick={() => r.contactId !== undefined && removeExtraContact(r.contactId)} />
                                </>}
                              </MkActions>
                            ) },
                          ]} />
                        </MasterPopupTableBox>
                      );
                    })()}
                  </SectionCard>
                </>
              )}
            </>
          )}

          {step === 2 && (<>
            <SectionCard icon={<i className="ri-file-line" style={{ transform: 'scaleX(-1)' }} />} title={KYC_TAB_TITLE[kycTab] ?? 'KYC / Due Diligence'} subtitle={KYC_TAB_SUB[kycTab] ?? 'Upload statutory & identity proofs'} headerAction={
              <div className="d-inline-flex align-items-center gap-2">
                {kycTab !== 'bank' && kycTab !== 'gst' && (
                  <span className="apm-sup-card-count svw-count">{kycDocCount} document{kycDocCount === 1 ? '' : 's'}</span>
                )}
                {(kycTab === 'bank' || kycTab === 'gst') && (
                  <button type="button" className="apm-sup-map" onClick={kycTabAddMeta[kycTab].onClick}>
                    {MAP_ICO.plus}{kycTabAddMeta[kycTab].label}
                  </button>
                )}
              </div>
            }>

              {kycTab === 'company' && (
                segmentDocsLoading ? <ShimmerTable rows={4} cols={6} /> :
                ddRows.length === 0 && segmentDocs.dd.length > 0 ? (
                  <SupplierSegmentRefTable
                    title="DD DOCUMENT NAME"
                    rows={segmentDocs.dd}
                    tabKey="company"
                    uploads={segmentRefUploads}
                    setUploads={setSegmentRefUploads}
                    persistUpload={persistSegmentRefUpload}
                  />
                ) : (
                  <DdTable
                    rows={ddRows}
                    onRemove={removeDdRow}
                    onAttach={attachFileToDd}
                    onClearFile={(id) => setDdRows(prev => prev.map(r => r.id === id ? { ...r, file: null, fileName: '', existingPath: undefined } : r))}
                  />
                )
              )}
              {kycTab === 'owner' && (
                segmentDocsLoading ? <ShimmerTable rows={4} cols={6} /> :
                ownerRows.length === 0 && segmentDocs.kyc.length > 0 ? (
                  <SupplierSegmentRefTable
                    title="KYC DOCUMENT NAME"
                    rows={segmentDocs.kyc}
                    tabKey="owner"
                    uploads={segmentRefUploads}
                    setUploads={setSegmentRefUploads}
                    persistUpload={persistSegmentRefUpload}
                  />
                ) : (
                  <OwnerKycTable
                    rows={ownerRows}
                    onRemove={removeOwnerRow}
                  />
                )
              )}
              {kycTab === 'license' && (
                segmentDocsLoading ? <ShimmerTable rows={4} cols={6} /> :
                licenseRows.length === 0 && segmentDocs.tl.length > 0 ? (
                  <SupplierSegmentRefTable
                    title="TRADE LICENSE NAME"
                    rows={segmentDocs.tl}
                    tabKey="license"
                    uploads={segmentRefUploads}
                    setUploads={setSegmentRefUploads}
                    persistUpload={persistSegmentRefUpload}
                  />
                ) : (
                  <TradeLicenseTable
                    rows={licenseRows}
                    onRemove={removeLicRow}
                    onAttach={attachFileToLicense}
                    onClearFile={(id) => setLicenseRows(prev => prev.map(r => r.id === id ? { ...r, file: null, fileName: '', existingPath: undefined } : r))}
                  />
                )
              )}
              {kycTab === 'bank' && (
                <BankTable
                  rows={bankRows}
                  onRemove={removeBankRow}
                  lockRemove={isEdit}
                  international={supplierDocType === "international"}
                />
              )}
              {kycTab === 'gst' && (
                <>
                  {/* The server's 3-month rule: the latest scrutiny is too old to raise a PO on. */}
                  {gstMeta && gstMeta.is_fresh === false && gstMeta.freshness_note && (
                    <MasterFieldNote tone="error" icon={MAP_ROW_ICO.warn}>{gstMeta.freshness_note}</MasterFieldNote>
                  )}
                  <GstScrutinyTable rows={gstRows} onRemove={removeGstRow} onEdit={openGstEdit} lockLast={isEdit && gstApplicable === 'Yes'} />
                </>
              )}
            </SectionCard>
          </>)}

          {step === 3 && (
            <SectionCard icon={<i className="ri-box-3-line" />} title="Products Details" subtitle="Link products to this vendor with purchase price & GST" headerAction={
              <button type="button" className="apm-sup-map" onClick={openMapPopup}>{MAP_ICO.plus}Add More Products</button>
            }>
              <ProductMappingTable rows={productMappings} onRemove={removeMapRow} onEdit={openMapEdit} />
            </SectionCard>
          )}
          </>)}
        </div>

        <MasterPopupFooter start={<MasterPopupNote>Fields marked with <MasterRequiredMark /> are required</MasterPopupNote>}>
          {!(step === 1 && idTab === 'identification') && (
            <MasterPopupButton onClick={goPrev}>{SVW_ICO.chevL}Previous</MasterPopupButton>
          )}
          {(() => {
            const last = step === 2 && kycTabOrder.indexOf(kycTab) === kycTabOrder.length - 1;
            return (
              <MasterPopupButton primary onClick={last ? finishSupplier : goNext}
                disabled={saving || loadingEdit || mastersLoading} aria-busy={saving || undefined}>
                {saving ? <span className="avm-spinner" role="status" aria-hidden="true" /> : SVW_ICO.save}
                {saving ? 'Saving…' : last ? (isEdit ? 'Update Supplier' : 'Submit Supplier') : <>{isEdit ? 'Update' : 'Save'} &amp; Next</>}
                {!saving && !last && SVW_ICO.chevR}
              </MasterPopupButton>
            );
          })()}
        </MasterPopupFooter>
      </div>

      {contactPopupOpen && (
        <ContactAddPopup
          draft={contactDraft}
          setDraft={setContactDraft}
          onClose={() => setContactPopupOpen(false)}
          onSave={saveContactDraft}
          isEdit={contactEditingId !== null || (editingPrimary && !!savedPrimary)}
          isIndia={supplierDocType === 'domestic'}
          supplierName={companyName.trim() || undefined}
        />
      )}

      {ddPopupOpen && (
        <DdAddPopup
          nextCodePreview={nextCode('DD', ddRows)}
          draft={ddDraft}
          setDraft={setDdDraft}
          onClose={() => setDdPopupOpen(false)}
          onSave={saveDdDraft}
        />
      )}
      {ownerPopupOpen && (
        <OwnerKycAddPopup
          nextCodePreview={nextCode('KYC', ownerRows)}
          draft={ownerDraft}
          setDraft={setOwnerDraft}
          onClose={() => setOwnerPopupOpen(false)}
          onSave={saveOwnerDraft}
        />
      )}
      {licPopupOpen && (
        <TradeLicenseAddPopup
          draft={licDraft}
          setDraft={setLicDraft}
          typeOpts={licenseTypeOpts}
          onClose={() => setLicPopupOpen(false)}
          onSave={saveLicDraft}
        />
      )}
      {bankPopupOpen && (
        <BankAddPopup
          draft={bankDraft}
          setDraft={setBankDraft}
          onClose={() => { setBankPopupOpen(false); setEditingBankId(null); }}
          onSave={saveBankDraft}
          isEdit={editingBankId !== null}
          existingAccounts={bankRows.filter(b => b.id !== editingBankId).map(b => b.accountNumber.trim())}
          international={supplierDocType === 'international'}
          supplierName={companyName.trim() || undefined}
        />
      )}
      {gstPopupOpen && (
        <GstScrutinyAddPopup
          draft={gstDraft}
          setDraft={setGstDraft}
          onClose={() => { setGstPopupOpen(false); setEditingGstId(null); }}
          onSave={saveGstDraft}
          isEdit={editingGstId !== null}
          supplierName={companyName.trim() || undefined}
        />
      )}
      {/* Map Product / Service in the header: the same Figma Map popups as the Supplier list. */}
      {mappedListOpen && vendorId && (
        <MappedProductsViewPopup
          vendorId={Number(vendorId)}
          code={vendorCode}
          name={companyName.trim() || vendorCode}
          onRowsChange={setProductMappings}
          onClose={() => setMappedListOpen(false)}
        />
      )}
      {mappedServicesOpen && vendorId && serviceBucket && (
        <MappedServicesPopup
          vendorId={Number(vendorId)}
          bucket={serviceBucket}
          international={isInternational}
          code={vendorCode}
          name={companyName.trim() || undefined}
          onClose={() => { setMappedServicesOpen(false); setServicesTick(n => n + 1); }}
        />
      )}
      {mappedBothOpen && vendorId && serviceBucket && (
        <MappedProductsServicesPopup
          vendorId={Number(vendorId)}
          code={vendorCode}
          name={companyName.trim() || vendorCode}
          bucket={serviceBucket}
          international={isInternational}
          onProductRowsChange={setProductMappings}
          onClose={() => { setMappedBothOpen(false); setServicesTick(n => n + 1); }}
        />
      )}
      {newProductOpen && (
        <Suspense fallback={null}>
          <style>{'.apm-backdrop{z-index:1120;}.apm-sup-overlay:not(.sup-map-ov){z-index:1125;}.apm-gst-overlay{z-index:1180;}'}</style>
          <AddProductModal
            productId={newProductId}
            hideSupplierMapping
            onClose={() => { setNewProductOpen(false); setNewProductId(null); }}
            onSaved={(productId, finalised) => {
              if (!finalised) { setNewProductId(productId); return; }
              setNewProductOpen(false);
              setNewProductId(null);
              void reloadProductOpts(productId);
            }}
          />
        </Suspense>
      )}
      {mapPopupOpen && (
        <AddProductMappingPopup
          supplierName={companyName.trim() || undefined}
          onAddProduct={() => setNewProductOpen(true)}
          addingProduct={newProductBusy}
          optsLoaded={productOptsLoaded}
          editing={mapEditingId !== null}
          draft={mapDraft}
          setDraft={setMapDraft}
          productOpts={(() => {
            const segSet = new Set((segment ?? []).map(Number).filter(n => n > 0));
            const mapped = new Set(
              productMappings
                .filter(m => m.id !== mapEditingId)      
                .map(m => String(m.productId ?? '')),
            );
            return productOpts
              .filter(o => {
                if (o.value === mapDraft.productId) return true;
                if (mapped.has(String(o.value))) return false;
                return segSet.size === 0 || (o.segmentId != null && segSet.has(o.segmentId));
              });
          })()}
          onProductChange={onMapProductChange}
          recompute={recomputeMapTotals}
          onClose={() => setMapPopupOpen(false)}
          onSave={saveMapDraft}
        />
      )}

      {segAdd && (
        <Suspense fallback={null}>
          <SegmentModal
            existing={null}
            nextCode={segAdd.nextCode}
            existingSegments={segAdd.segments}
            onClose={() => setSegAdd(null)}
            onSave={async (form: SegmentForm) => {
              try {
                const { data } = await api.post<{ data: { id: number; name: string } }>('/clm/segments', form);
                const created = data?.data;
                if (created?.id) {
                  const id = String(created.id);
                  setSegmentOpts(prev => [...prev, { value: id, label: String(created.name ?? form.name), reg: form.regulatory_status }]);
                  toast.info(
                    'Segment created',
                    `${created.name ?? form.name} can't be selected until a rule is defined for it in the Document Control Panel.`,
                  );
                }
                bustVendorMasterBundle();
                setSegAdd(null);
                return { ok: true } as const;
              } catch (e: any) {
                toast.error('Save failed', e?.response?.data?.message ?? 'Could not save segment');
                return { ok: false } as const;
              }
            }}
          />
        </Suspense>
      )}

      {quickAdd && (
        <Suspense fallback={null}><MasterRecordModal
          slug={quickAdd}
          onClose={() => setQuickAdd(null)}
          onSaved={(row) => {
            const id = String(row.id ?? '');
            if (!id) { setQuickAdd(null); return; }
            bustVendorMasterBundle();
            if (row.status && String(row.status).toLowerCase() !== 'active') {
              toast.info('Saved as Inactive', 'Only Active records appear in this dropdown. Set it to Active to select it here.');
              setQuickAdd(null);
              return;
            }
            switch (quickAdd) {
              case 'vendor_types': {
                const label = String(row.name ?? '');
                if (label) { setVendorTypeOpts(prev => [...prev, { value: id, label }]); setVendorType(id); clearFieldError('vendorType'); }
                break;
              }
              case 'risk_levels': {
                const label = String(row.name ?? '');
                if (label) { setRiskLevelOpts(prev => [...prev, { value: id, label }]); setRiskLevel(id); clearFieldError('riskLevel'); }
                break;
              }
              case 'vendor_behaviour': {
                const label = String(row.name ?? '').trim();
                if (label) {
                  setBehaviourOpts(prev => prev.some(o => o.value.toLowerCase() === label.toLowerCase()) ? prev : [...prev, { value: label, label }]);
                  setVendorBehaviour(label);
                  clearFieldError('vendorBehaviour');
                }
                break;
              }
              case 'segments': {
                const label = String(row.title ?? '');
                if (label) {
                  setSegmentOpts(prev => [...prev, { value: id, label, reg: row.regulatory_status as string }]);
                  setSegment(prev => prev.includes(id) ? prev : [...prev, id]);
                  clearFieldError('segment');
                }
                break;
              }
              case 'compliance_behaviours': {
                const label = String(row.name ?? '');
                if (label) { setComplianceBehaviour(id); clearFieldError('complianceBehaviour'); }
                break;
              }
              case 'countries': {
                const label = String(row.name ?? '');
                if (label) { setCountryOpts(prev => [...prev, { value: id, label }]); setCountry(id); clearFieldError('country'); }
                break;
              }
            }
            setQuickAdd(null);
          }}
        /></Suspense>
      )}

      {sigMountedRef.current && <Suspense fallback={null}><SalesCustomerSendForSignatureModal
        open={Array.isArray(sendForSignature)}
        boxSize={{ width: 240, height: 55 }}
        multiBox
        modelName="Vendor"
        customer={(() => {
          if (!vendorId) return null;
          return {
            id:      `v-${vendorId}`,
            db_id:   vendorId,
            company: companyName || '',
            contact: contactName || '',
            email:   email || '',
          };
        })()}
        preselectedDocIds={sendForSignature ?? undefined}
        onClose={() => setSendForSignature(null)}
        onSent={(sentDocIds) => {
          const sentSet = new Set(sentDocIds);
          setTradeDocRows(prev => prev.map(r => (r.db_id && sentSet.has(r.db_id))
            ? { ...r, sendForSignature: false, status: 'inprogress' as const }
            : r));
          setSendForSignature(null);
        }}
      /></Suspense>}
    </div>
  ), document.body);
}

type VendorMasterSlug = 'vendor_types' | 'risk_levels' | 'vendor_behaviour' | 'segments' | 'compliance_behaviours' | 'countries';

/** The primary contact as sent with the address (POST /vendors/{id}/step/contacts). */
type PrimaryContactInput = {
  name: string;
  designation: string;
  phone: string;
  email: string;
  whatsapp: boolean;
  file: File | null;
  attachmentPath?: string;
};

type ContactDraft = {
  name: string;
  designation: string;
  phone: string;
  email: string;
  whatsapp: boolean;
  attachmentName: string;
  attachmentFile?: File | null;
  attachmentPath?: string;
  attachmentUrl?: string;
};
function ContactAddPopup(props: {
  draft: ContactDraft;
  setDraft: (next: ContactDraft) => void;
  onClose: () => void;
  /** Resolves with the server's field errors when it refused the save. */
  onSave: () => void | Promise<void | FieldErrs>;
  /** Editing a saved contact: "Edit Contact Person" / "Update Contact". */
  isEdit?: boolean;
  isIndia?: boolean;
  supplierName?: string;
}) {
  const { draft, setDraft, onClose, onSave, isEdit, isIndia = false } = props;
  const confirm = useConfirm();
  const set = <K extends keyof ContactDraft>(k: K, v: ContactDraft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ name?: string; designation?: string; phone?: string; email?: string }>({});
  const handleNameChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycAlpha(raw, 60);
    setDraft({ ...draft, name: cleaned });
    setErrors(prev => ({ ...prev, name: error }));
  };
  const handleDesignationChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycDesignation(raw, 60);
    setDraft({ ...draft, designation: cleaned });
    setErrors(prev => ({ ...prev, designation: error }));
  };
  /* Required fields are checked first; nothing is saved until they are filled. */
  const save = async () => {
    const errs: typeof errors = { ...errors };
    errs.name        = draft.name.trim()        ? errs.name        : 'Contact Person Name is required';
    errs.designation = draft.designation.trim() ? errs.designation : 'Designation is required';
    errs.phone       = draft.phone.trim()       ? undefined        : 'Contact No is required';
    errs.email       = draft.email.trim()       ? undefined        : 'Email is required';
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    const serverErrs = await onSave();
    if (serverErrs && Object.keys(serverErrs).length) setErrors(prev => ({ ...prev, ...serverErrs }));
  };
  const pickCard = async (f: File | null) => {
    if (!f && (draft.attachmentFile || draft.attachmentPath)) {
      const ok = await confirm({
        title: 'Remove Attachment?',
        message: 'This attachment will be removed from this contact person. It is deleted for good once you save.',
        confirmLabel: 'Remove',
        cancelLabel: 'Cancel',
        tone: 'danger',
        icon: 'delete-bin-line',
      });
      if (!ok) return;
    }
    setDraft({ ...draft, attachmentFile: f, attachmentName: f?.name ?? '', attachmentPath: f ? draft.attachmentPath : undefined });
  };
  /* Figma: Contact Person Details (name, designation, number / email, WhatsApp) and Business Card. */
  return (
    <MapFormFrame
      wide
      title={isEdit ? 'Edit Contact Person' : 'Add Contact Person'}
      sub={`${isEdit ? 'Update this' : 'Add a'} point of contact for ${props.supplierName ?? 'this supplier'}`}
      icon={SVW_ICO.addUser}
      saveLabel={isEdit ? 'Update Contact' : 'Save Contact'}
      note={FORM_NOTE.required}
      onClose={onClose}
      onSave={save}
    >
      <SectionCard icon={SVW_ICO.user} title="Contact Person Details" subtitle="Name, designation and how to reach this person">
        <div className="avm-grid-3">
          <Field label="Contact Person Name" required error={errors.name}>
            <MasterInput placeholder="Enter name" value={draft.name} maxLength={60} onChange={e => handleNameChange(e.target.value)} />
          </Field>
          <Field label="Designation" required error={errors.designation}>
            <MasterInput placeholder="Enter designation" value={draft.designation} maxLength={60} onChange={e => handleDesignationChange(e.target.value)} />
          </Field>
          <Field label="Contact No" required error={errors.phone}>
            <ContactNoInput value={draft.phone} isIndia={isIndia} onChange={(v) => { set('phone', v); setErrors(prev => ({ ...prev, phone: undefined })); }} />
          </Field>
          <Field label="Email" required error={errors.email}>
            <MasterInput placeholder="Enter email" value={draft.email} onChange={e => { set('email', e.target.value.toLowerCase()); setErrors(prev => ({ ...prev, email: undefined })); }} />
          </Field>
          <Field label="WhatsApp Enabled?">
            <button type="button" role="switch" aria-checked={draft.whatsapp} className={`avm-wa-switch${draft.whatsapp ? ' is-on' : ''}`} onClick={() => set('whatsapp', !draft.whatsapp)}>
              <span className="avm-wa-switch__track"><span className="avm-wa-switch__knob" /></span>
              <span className="avm-wa-switch__lbl">{draft.whatsapp ? 'Enabled' : 'Disabled'}</span>
            </button>
          </Field>
        </div>
      </SectionCard>
      <SectionCard icon={SVW_ICO.clip} title="Business Card" subtitle="Optional — attach the contact person’s business card">
        <Field label="Attachment (Business Card)" hint="Optional">
          <UploadField
            file={draft.attachmentFile ?? null}
            existingPath={draft.attachmentFile ? undefined : draft.attachmentPath}
            existingUrl={draft.attachmentFile ? undefined : draft.attachmentUrl}
            existingName={draft.attachmentFile ? undefined : (draft.attachmentName || undefined)}
            onPick={pickCard}
            prompt="Click to upload business card"
            camera={{ title: 'Take a photo of the business card', subject: 'business card', namePrefix: 'business-card' }}
          />
        </Field>
      </SectionCard>
    </MapFormFrame>
  );
}

/* Wizard frame icons (Figma supplierModalShell / renderSupplierStage). */
const svwSvg = (d: ReactNode, size: number, width = 2.2) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
const SVW_ICO = {
  addUser: svwSvg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></>, 22),
  bank: svwSvg(<path d="M3 21h18M5 21V10M19 21V10M9 21v-6h6v6M12 3l9 5H3z" />, 22),
  bankSm: svwSvg(<path d="M3 21h18M5 21V10M19 21V10M9 21v-6h6v6M12 3l9 5H3z" />, 14),
  pin: svwSvg(<><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>, 14),
  docSearch: svwSvg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><circle cx="11.5" cy="14.5" r="2.5" /><line x1="13.3" y1="16.3" x2="15" y2="18" /></>, 22),
  docSearchSm: svwSvg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><circle cx="11.5" cy="14.5" r="2.5" /><line x1="13.3" y1="16.3" x2="15" y2="18" /></>, 14),
  flag: svwSvg(<><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></>, 14),
  phone: svwSvg(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />, 11),
  mail: svwSvg(<><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22,6 12,13 2,6" /></>, 11),
  addUserSm: svwSvg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></>, 14),
  building: svwSvg(<><path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-4" /><path d="M9 9v.01M9 12v.01M9 15v.01M9 18v.01" /></>, 18, 2),
  shield: svwSvg(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>, 18, 2),
  check: svwSvg(<polyline points="20 6 9 17 4 12" />, 18, 2.6),
  idCard: svwSvg(<><rect x="4" y="3" width="16" height="18" rx="2" /><line x1="8" y1="8" x2="16" y2="8" /><line x1="8" y1="12" x2="16" y2="12" /><line x1="8" y1="16" x2="12" y2="16" /></>, 12),
  user: svwSvg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>, 12),
  clip: svwSvg(<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />, 14),
  tag: svwSvg(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>, 14),
  close: svwSvg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 16, 2.6),
  /* Save (floppy disk), as on the Customer / Consignee form's Save & Next. */
  save: svwSvg(<><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v13a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" /></>, 15),
  chevL: svwSvg(<polyline points="15 18 9 12 15 6" />, 14, 2.4),
  chevR: svwSvg(<polyline points="9 18 15 12 9 6" />, 14, 2.4),
  chevD: svwSvg(<polyline points="6 9 12 15 18 9" />, 10, 2.8),
  tick: svwSvg(<polyline points="20 6 9 17 4 12" />, 10, 3.2),
  history: svwSvg(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><path d="M12 7v5l4 2" /></>, 14, 2.3),
  file: svwSvg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>, 14),
  cal: svwSvg(<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>, 14),
  upload: svwSvg(<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></>, 22),
};

/** "Durgesh Urkude" -> "DU" (the contact row's avatar). */
const initialsOf = (name: string) =>
  name.trim().split(/\s+/).map(w => w[0] ?? '').join('').slice(0, 2).toUpperCase() || '?';

/** A table's file cell (Figma sfContactList business card / bank proof): the file with View / Download,
    or a grey "Not attached". */
function FileChip({ name, href, none = 'Not attached' }: { name: string; href: string; none?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!name) return <span className="svw-card svw-card--none">{none}</span>;
  const download = async () => {
    if (busy || !href) return;
    setBusy(true);
    try { await downloadFile(href, name); }
    catch { toast.error('Download failed', 'Could not download the file. Please try again.'); }
    finally { setBusy(false); }
  };
  return (
    <span className="svw-card" title={name}>
      <span className="svw-card__ico">{SVW_ICO.file}</span>
      <span className="svw-card__n">{name}</span>
      {href && (
        <span className="svw-card__acts">
          <a href={href} target="_blank" rel="noopener noreferrer" className="svw-card__b" aria-label={`View ${name}`}>{MAP_ROW_ICO.eye}</a>
          <button type="button" className="svw-card__b svw-card__b--dl" aria-label={`Download ${name}`} aria-busy={busy || undefined}
            disabled={busy} onClick={() => { void download(); }}>{MAP_ROW_ICO.down}</button>
        </span>
      )}
    </span>
  );
}

/** One stage card of the wizard (Figma sf-stage-card): current = teal, done = green with a tick. */
function WizardStage(props: { n: number; title: string; sub: string; current: number; icon: ReactNode }) {
  const done = props.current > props.n;
  const current = props.current === props.n;
  return (
    <div className={`svw-stage${current ? ' is-current' : ''}${done ? ' is-done' : ''}`}>
      <div className="svw-stage-ico">
        {done ? SVW_ICO.check : props.icon}
        <span className="svw-stage-num">{done ? '✓' : props.n}</span>
      </div>
      <div className="svw-stage-txt">
        <div className="svw-stage-name">{props.title}</div>
        <div className="svw-stage-desc">{props.sub}</div>
      </div>
      {current && <span className="svw-stage-flag">In Progress</span>}
      {done && <span className="svw-stage-flag svw-stage-flag--done">Completed</span>}
    </div>
  );
}

/** A form section (Figma whm-card + whm-sec) on the kit card: icon tile, uppercase title with its note on
    the same line (`stacked`: note under the title), an optional action on the right, then the fields. */
function SectionCard(props: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  headerAction?: ReactNode;
  /** A count pill after the title (shown when above zero). */
  count?: number;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <MasterPopupCard icon={props.icon} title={props.title} count={props.count || undefined}
      sub={props.subtitle} subInline={!props.stacked} actions={props.headerAction}>
      <div className="svw-sec-body">{props.children}</div>
    </MasterPopupCard>
  );
}

function SkelField({ label = 60 }: { label?: number }) {
  return (
    <div className="mk-f">
      <Shimmer width={`${label}%`} height={10} radius={4} />
      <Shimmer width="100%" height={38} radius={10} />
    </div>
  );
}

function Step1ContactSkeleton() {
  return (
    <>
      <SectionCard stacked icon={SVW_ICO.addUserSm} title="Contact Persons Details" subtitle="Points of contact for this supplier"
        headerAction={<Shimmer width={194} height={40} radius={11} />}>
        <div className="avm-skel-tbl" aria-hidden>
          {[0, 1, 2].map(r => (
            <div key={r} className={`avm-skel-tbl-row${r === 0 ? ' is-head' : ''}`}>
              {[30, 70, 60, 54, 72, 40, 48, 44].map((w, c) => <Shimmer key={c} width={`${r === 0 ? Math.min(w, 56) : w}%`} height={r === 0 ? 9 : 12} radius={4} />)}
            </div>
          ))}
        </div>
      </SectionCard>
    </>
  );
}

function Step1IdentitySkeleton() {
  return (
    <>
      <SectionCard icon={<i className="ri-home-line" />} title="Basic Company Details" subtitle="Supplier identity, type, and risk classification">
        <div className="avm-grid-3">
          {[52, 62, 46, 50, 58, 40, 56, 60, 64].map((w, i) => <SkelField key={i} label={w} />)}
        </div>
      </SectionCard>
      <SectionCard icon={<i className="ri-map-pin-line" />} title="Supplier Address Details" subtitle="Registered office and location">
        <div className="avm-grid-2" style={{ gridTemplateColumns: '1fr' }}><SkelField label={28} /></div>
        <div className="avm-grid-4">
          {[42, 38, 52, 30].map((w, i) => <SkelField key={i} label={w} />)}
        </div>
        <div className="avm-grid-2">
          {[46, 40].map((w, i) => <SkelField key={i} label={w} />)}
        </div>
      </SectionCard>
    </>
  );
}

/** One wizard field on the kit MasterField: label, "*", the "+" quick-add (`addNew`), hint, badge, error. */
function Field(props: {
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

function LockField({ locked, onLockClick, children }: { locked: boolean; onLockClick: () => void; children: React.ReactNode }) {
  if (!locked) return <>{children}</>;
  return (
    <div className="avm-lockwrap" onClick={onLockClick} title="Locked — this supplier is mapped to a Purchase Order">
      <div className="avm-lockwrap-inner">{children}</div>
    </div>
  );
}

type SelectOptBadge = { text: string; tone?: 'green' | 'red' | 'gray' | 'violet'; title?: string };

function SelectInput(props: {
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

/* Supplier Type (Figma sfTypeOpen / sfTypeRender / sfTypePaint): the Segment picker's trigger, panel and
   rows - checkboxes, group headings with indented sub-types, "N selected" with Clear / Done. The trigger
   shows the first two picks as plain tags and "+N" for the rest. */
const TYPE_PANEL_MAX_H = 400;
const TYPE_PANEL_MIN_W = 300;

function SupplierTypeSelect(props: { value: string[]; onChange: (v: string[]) => void; invalid?: boolean; disabled?: boolean }) {
  const { value, onChange } = props;
  const { open, pos, trigRef, panelRef, show, close } = usePickerPanel(TYPE_PANEL_MAX_H, TYPE_PANEL_MIN_W);
  const picked = useMemo(() => new Set(value), [value]);
  const labelOf = (v: string) => SUPPLIER_TYPE_OPTS.find(o => o.value === v)?.label ?? v;
  const toggleOpt = (v: string) => onChange(picked.has(v) ? value.filter(x => x !== v) : [...value, v]);

  const opt = (o: SupplierTypeOpt, sub: boolean) => {
    const on = picked.has(o.value);
    const off = !!o.off && !on;
    return (
      <button key={o.value} type="button" role="option" aria-selected={on} aria-disabled={off || undefined}
        title={off ? 'Not available yet' : undefined}
        className={`sup-seg-opt${sub ? ' is-sub' : ''}${on ? ' is-on' : ''}${off ? ' is-off' : ''}`} onClick={() => { if (!off) toggleOpt(o.value); }}>
        <span className="sup-seg-box">{MAP_ICO.check}</span>
        <span className="sup-seg-opt__t">{o.label}</span>
      </button>
    );
  };

  return (
    <>
      <button ref={trigRef} type="button" className={`sup-pick sup-seg${open ? ' is-open' : ''}${props.invalid ? ' is-invalid' : ''}`}
        disabled={props.disabled} onClick={() => (open ? close() : show())} aria-haspopup="listbox" aria-expanded={open}>
        {value.length === 0 ? <span className="sup-pick__ph">Select Supplier Type</span> : (
          <span className="sup-pick__val">
            {value.slice(0, SEG_TAGS_SHOWN).map(v => <span key={v} className="sup-seg__tag" title={labelOf(v)}><span>{labelOf(v)}</span></span>)}
            {value.length > SEG_TAGS_SHOWN && <span className="sup-seg__more">+{value.length - SEG_TAGS_SHOWN}</span>}
          </span>
        )}
        <span className="sup-pick__chev" aria-hidden>{MAP_ICO.chev}</span>
      </button>
      {open && pos && createPortal((
        <div ref={panelRef} className="sup-pick-panel" style={{ ...pos, maxHeight: TYPE_PANEL_MAX_H }}>
          <div className="sup-pick-panel__list" role="listbox" aria-label="Supplier Type" aria-multiselectable="true">
            {SUPPLIER_TYPE_TREE.map(n => 'group' in n ? (
              <div key={n.group} role="group" aria-label={n.group}>
                <div className="sup-seg-grp">{n.group}</div>
                {n.items.map(o => opt(o, true))}
              </div>
            ) : opt(n, false))}
          </div>
          <div className="sup-seg-ft">
            <span>{value.length} selected</span>
            <button type="button" className="sup-seg-ft__clr" onClick={() => onChange([])} disabled={value.length === 0}>Clear</button>
            <button type="button" className="sup-seg-ft__done" onClick={() => close(true)}>Done</button>
          </div>
        </div>
      ), document.body)}
    </>
  );
}

const todayIso = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const FILE_MAX_BYTES  = 2 * 1024 * 1024; 
const FILE_TYPE_LABEL = 'JPG / PNG / PDF / DOC / DOCX';
const FILE_ALLOWED_EXT_RE   = /\.(jpe?g|png|pdf|docx?)$/i;
const FILE_ALLOWED_MIME_RE  = /^(image\/(jpeg|png)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document))$/i;

const IMG_PDF_ACCEPT    = '.jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf';
const IMG_PDF_LABEL     = 'JPG / JPEG / PNG / WEBP / PDF';
const IMG_PDF_EXT_RE    = /\.(jpe?g|png|webp|pdf)$/i;
const IMG_PDF_MIME_RE   = /^(image\/(jpe?g|png|webp)|application\/pdf)$/i;
const FILE_DENY_EXT_RE = /\.(exe|bat|cmd|com|scr|msi|js|jse|vbs|vbe|ws[hf]?|ps1|psm1|jar|sh|app|apk|dll|deb|rpm|html?|svg|php|asp[x]?|jsp)$/i;

function validateVendorUpload(file: File): { title: string; body: string } | null {
  if (FILE_DENY_EXT_RE.test(file.name)) {
    return { title: 'Unsafe file type blocked', body: `${file.name} — executable / script files are not allowed` };
  }
  const mimeOk = file.type && FILE_ALLOWED_MIME_RE.test(file.type);
  const extOk  = FILE_ALLOWED_EXT_RE.test(file.name);
  if (!mimeOk && !extOk) {
    return { title: 'Unsupported file', body: `Only ${FILE_TYPE_LABEL} files are allowed` };
  }
  if (file.size > FILE_MAX_BYTES) {
    return { title: 'File too large', body: `${file.name} exceeds the 2 MB limit` };
  }
  return null;
}

/** A Stage 2 table (documents, bank, GST): the kit table in its box, or the card's empty line.
    A `false` column is left out (e.g. Actions on a read-only table). */
function KycTable<R>(props: { rows: R[]; rowKey: (r: R) => string; empty: string; columns: (MasterColumn<R> | false)[] }) {
  if (!props.rows.length) return <MasterPopupEmpty>{props.empty}</MasterPopupEmpty>;
  return (
    <MasterPopupTableBox>
      <MasterTable<R> rows={props.rows} rowKey={props.rowKey} empty=""
        columns={props.columns.filter((c): c is MasterColumn<R> => !!c)} />
    </MasterPopupTableBox>
  );
}

function fmtSegRefExpiry(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

const DMY_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDMY(iso?: string | null): string {
  if (!iso) return '—';
  const m = String(iso).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}-${DMY_MONTHS[parseInt(m[2], 10) - 1]}-${m[1]}`;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso) : `${String(d.getDate()).padStart(2, '0')}-${DMY_MONTHS[d.getMonth()]}-${d.getFullYear()}`;
}

/* Expiry chip tone (Figma sfDocBadges): an uploaded date is red once expired, amber within 90 days,
   green after that. Without an upload the segment's rule shows: N/A grey, Varies amber, other text teal. */
type ExpiryTone = 'na' | 'info' | 'ok' | 'warn' | 'bad';
const EXPIRY_WARN_DAYS = 90;
/** A date written in the document rule: "12/2026" (the end of that month), "31/12/2026" or "2026-12-31". */
function ruleExpiryDate(rule: string): Date | null {
  const t = rule.trim();
  let m = t.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return new Date(Number(m[2]), Number(m[1]), 0, 23, 59, 59);   // day 0 of the next month = last day
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 23, 59, 59);
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59);
  return null;
}

/* Expiry pill tone (Figma): red once expired, yellow when it runs out within EXPIRY_WARN_DAYS, green after
   that - for an uploaded expiry date and for a date written in the rule ("12/2026"). */
function expiryTone(uploadedIso?: string, rule?: string | null): ExpiryTone {
  const byDate = (d: Date): ExpiryTone => {
    const days = (d.getTime() - Date.now()) / 864e5;
    return days < 0 ? 'bad' : days <= EXPIRY_WARN_DAYS ? 'warn' : 'ok';
  };
  if (uploadedIso) {
    const d = new Date(uploadedIso);
    if (!isNaN(d.getTime())) return byDate(d);
  }
  if (!rule || /^n\/?a$/i.test(rule.trim())) return 'na';
  const ruleDate = ruleExpiryDate(rule);
  if (ruleDate) return byDate(ruleDate);
  return /^varies$/i.test(rule.trim()) ? 'warn' : 'info';
}

type SegRefRow = { code: string; name: string; authority?: string | null; authority_list?: string[] | null; expiry?: string | null; requirement: 'M' | 'O' };

/** A document name cut to the column; the tooltip shows only when it is actually cut. */
function ClippedName({ text }: { text: string }) {
  const ref = useRef<HTMLElement | null>(null);
  const cut = useIsClipped(ref, text);
  return (
    <Tooltip label={text} disabled={!cut}>
      <strong ref={ref} className="svw-doc-name">{text}</strong>
    </Tooltip>
  );
}

/** Requirement (Figma sfStatusPill): Mandatory / Optional as a two-part switch, the segment's rule lit. */
function RequirementSwitch({ mandatory }: { mandatory: boolean }) {
  return (
    <span className="svw-reqs">
      <span className={mandatory ? 'is-on' : undefined}>{mandatory && MAP_ICO.check}Mandatory</span>
      <span className={mandatory ? undefined : 'is-on'}>Optional</span>
    </span>
  );
}

const authorityList = (value?: string | string[] | null): string[] =>
  (Array.isArray(value) ? value : String(value ?? '').split(',')).map(s => String(s).trim()).filter(Boolean);

/** Issuing authority cell (Figma sfAuthCell): the first authority, and a "+N" pill that opens the full list. */
function AuthorityCell({ value, code, docName }: { value?: string | string[] | null; code: string; docName: string }) {
  const [open, setOpen] = useState(false);
  const list = authorityList(value);
  if (list.length === 0) return <span className="prd-ltxt">—</span>;
  return (
    <span className="svw-auth">
      <span className="svw-auth-t" title={list[0]}>{list[0]}</span>
      {list.length > 1 && (
        <button type="button" className="svw-auth-more" aria-label={`View all ${list.length} issuing authorities`} onClick={() => setOpen(true)}>+{list.length - 1}</button>
      )}
      {open && <AuthorityListPopup list={list} code={code} docName={docName} onClose={() => setOpen(false)} />}
    </span>
  );
}


/** Issuing Authorities popup (Figma sfAuthModal). */
function AuthorityListPopup(props: { list: string[]; code: string; docName: string; onClose: () => void }) {
  return (
    <MapPopupFrame
      form
      width={640}
      title={`Issuing Authorities · ${props.code}`}
      sub={`${props.docName} — ${props.list.length} authorities can issue this document`}
      icon={SVW_ICO.building}
      onClose={props.onClose}
      footerStart={<span className="apm-sup-foot-note">{MAP_ICO.info}Any one of these authorities can issue the document</span>}
      footer={<MasterPopupButton primary onClick={props.onClose}>Close</MasterPopupButton>}
    >
      <MasterPopupCard icon={SVW_ICO.building} title="Issuing Authorities" count={props.list.length}>
        <MasterPopupTable alignLeft maxRows={5} head={['Sr. No', 'Issuing Authority']}
          rows={props.list.map((a, i) => [<MkSr key="sr" n={i + 1} />, <MkTag key="a" title={a}>{a}</MkTag>])} />
      </MasterPopupCard>
    </MapPopupFrame>
  );
}

function SupplierSegmentRefTable(props: {
  title: string;
  tabKey: string;
  rows: SegRefRow[];
  uploads: Record<string, { file: File | null; url: string; name: string; expiry?: string; issue?: string }>;
  setUploads: React.Dispatch<React.SetStateAction<Record<string, { file: File | null; url: string; name: string; expiry?: string; issue?: string }>>>;
  persistUpload: (refKey: string, file: File, docName: string, expiryDate?: string, issueDate?: string) => Promise<void> | void;
}) {
  const { title, tabKey, rows, uploads, setUploads, persistUpload } = props;
  const toast = useToast();
  const [popupRow, setPopupRow] = useState<SegRefRow | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const doDownload = async (refKey: string, url: string, name: string) => {
    if (downloadingKey) return;
    setDownloadingKey(refKey);
    try { await downloadFile(url, name); }
    catch { toast.error('Download failed', 'Could not download the file. Please try again.'); }
    finally { setDownloadingKey(null); }
  };
  const onSubmit = async (row: SegRefRow, f: File, expiryDate?: string, issueDate?: string): Promise<boolean> => {
    const refKey = `${tabKey}::${row.code}`;
    const err = validateVendorUpload(f);
    if (err) { toast.error(err.title, err.body); return false; }
    setUploads(prev => {
      const existing = prev[refKey];
      if (existing?.url && existing.url.startsWith('blob:')) {
        try { URL.revokeObjectURL(existing.url); } catch {}
      }
      return { ...prev, [refKey]: { file: f, url: URL.createObjectURL(f), name: f.name, expiry: expiryDate || undefined, issue: issueDate || undefined } };
    });
    try {
      await persistUpload(refKey, f, row.name, expiryDate, issueDate);
    } catch {
      return false;
    }
    return true;
  };
  const [q, setQ] = useState('');
  const lo = q.trim().toLowerCase();
  const filtered = lo
    ? rows.filter(r => `${r.code} ${r.name} ${r.authority ?? ''}`.toLowerCase().includes(lo))
    : rows;
  /* "DD DOCUMENT NAME" -> "Search DD document name…" (Figma). */
  const placeholder = `Search ${title.replace(/ NAME$/i, '').split(' ').map(w => (w.length <= 3 ? w.toUpperCase() : w.toLowerCase())).join(' ')} name…`;
  return (
    <>
      <label className="sup-map-search svw-search">
        {MAP_ICO.search}
        <input type="text" autoComplete="off" data-lpignore="true" value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
        {q && <button type="button" className="sup-map-search__x" aria-label="Clear search" onClick={() => setQ('')}>{MAP_ICO.close}</button>}
      </label>
      {filtered.length === 0 ? (
        <MasterPopupEmpty>No documents match "{q.trim()}".</MasterPopupEmpty>
      ) : (
      <MasterPopupTableBox>
        <MasterTable<SegRefRow> rows={filtered} rowKey={r => r.code} empty="" columns={[
          { key: 'sr', label: 'Sr No', width: 60, render: (_r, i) => <MkSr n={i + 1} pad /> },
          { key: 'code', label: 'Document Code', width: 120, render: r => <MkCodeChip>{r.code}</MkCodeChip> },
          { key: 'name', label: title, width: 200, align: 'left', render: r => <ClippedName text={r.name || ''} /> },
          { key: 'auth', label: 'Issuing Authority', width: 170, align: 'left', render: r => (
            <AuthorityCell value={r.authority_list?.length ? r.authority_list : r.authority} code={r.code} docName={r.name} />
          ) },
          { key: 'issued', label: 'Issuing Date', width: 110, render: r => {
            const issued = fmtSegRefExpiry(uploads[`${tabKey}::${r.code}`]?.issue);
            return issued ? <span className="svw-idate">{issued}</span> : <MkDash />;
          } },
          { key: 'exp', label: 'Expiry', width: 110, render: r => {
            const up = uploads[`${tabKey}::${r.code}`];
            return <span className={`svw-exp svw-exp--${expiryTone(up?.expiry, r.expiry)}`}>{fmtSegRefExpiry(up?.expiry) || r.expiry || 'N/A'}</span>;
          } },
          { key: 'req', label: 'Requirement', width: 190, render: r => <RequirementSwitch mandatory={r.requirement === 'M'} /> },
          { key: 'act', label: 'Actions', width: 140, render: r => {
            const refKey = `${tabKey}::${r.code}`;
            const up = uploads[refKey];
            if (!up) return <MkActions><MkAction label={`Upload ${r.name}`} icon={MAP_ROW_ICO.up} onClick={() => setPopupRow(r)} /></MkActions>;
            const downloading = downloadingKey === refKey;
            return (
              <MkActions>
                <MkAction label={`View ${up.name}`} icon={MAP_ROW_ICO.eye} onClick={() => window.open(up.url, '_blank', 'noopener')} />
                <MkAction soft busy={downloading} label={downloading ? 'Downloading…' : `Download ${up.name}`} icon={MAP_ROW_ICO.down}
                  onClick={() => doDownload(refKey, up.url, up.name)} />
                <MkAction soft label="Re-upload" icon={MAP_ROW_ICO.reup} onClick={() => setPopupRow(r)} />
              </MkActions>
            );
          } },
        ]} />
      </MasterPopupTableBox>
      )}
      {popupRow && (
        <SegmentRefUploadPopup
          title={title}
          row={popupRow}
          existing={uploads[`${tabKey}::${popupRow.code}`]}
          onClose={() => setPopupRow(null)}
          onSubmit={async (f, expiryDate, issueDate) => { const ok = await onSubmit(popupRow, f, expiryDate, issueDate); if (ok) setPopupRow(null); }}
        />
      )}
    </>
  );
}

/** Image / PDF upload area (Figma): a dashed strip that opens Upload file / Take photo (AttachPicker);
    once a file is chosen it shows as a file chip with the table's action tiles - View, Replace, Delete. */
const IMG_PDF_HINT = 'JPG, PNG, WEBP or PDF · max 2 MB';
/** A stored path's file name without the upload prefix ("1712__card.jpg" -> "card.jpg"). */
const storedFileName = (path: string) => {
  const raw = path.split('/').pop() ?? '';
  return raw.includes('__') ? raw.slice(raw.indexOf('__') + 2) : raw;
};
function UploadField(props: {
  file: File | null;
  existingUrl?: string;
  existingPath?: string;
  existingName?: string;
  onPick: (f: File | null) => void | Promise<void>;
  prompt: string;
  camera: { title: string; subject: string; namePrefix: string };
  noDelete?: boolean;
}) {
  const toast = useToast();
  const tileRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const hasFile = !!props.file || !!props.existingUrl || !!props.existingPath;
  // A picked file is viewed from a blob URL, released when the file changes or the field closes.
  const blobUrl = useMemo(() => (props.file ? URL.createObjectURL(props.file) : ''), [props.file]);
  useEffect(() => () => { if (blobUrl) URL.revokeObjectURL(blobUrl); }, [blobUrl]);
  const viewUrl = blobUrl || props.existingUrl || (props.existingPath ? resolveFileUrl(props.existingPath) : '');
  const fileName = props.file?.name || props.existingName || (props.existingPath ? storedFileName(props.existingPath) : '') || 'Attachment';
  const pick = (f: File) => {
    if (FILE_DENY_EXT_RE.test(f.name)) { toast.error('Unsafe file type blocked', `${f.name} — executable / script files are not allowed`); return; }
    if (!(f.type && IMG_PDF_MIME_RE.test(f.type)) && !IMG_PDF_EXT_RE.test(f.name)) { toast.error('Unsupported file', `Only ${IMG_PDF_LABEL} files are allowed`); return; }
    if (f.size > FILE_MAX_BYTES) { toast.error('File too large', `${f.name} exceeds the 2 MB limit`); return; }
    void props.onPick(f);
  };
  return (
    <>
      {hasFile ? (
        /* The attached file — same as the Customer / Consignee form: clip tile, name + "PNG · Attached",
           then View · Download · Replace · Remove. */
        <div ref={fileRef} className="svw-card svw-card--field svw-card--attached">
          <span className="svw-card__ico">{SVW_ICO.clip}</span>
          <span className="svw-card__info">
            <b className="svw-card__n" title={fileName}>{fileName}</b>
            <small>{(fileName.split('.').pop() || 'File').toUpperCase()} · Attached</small>
          </span>
          <div className="prd-lacts svw-card__acts2">
            {viewUrl && (
              <Tooltip label={`View ${fileName}`}>
                <a href={viewUrl} target="_blank" rel="noopener noreferrer" className="prd-lact" aria-label={`View ${fileName}`}>{MAP_ROW_ICO.eye}</a>
              </Tooltip>
            )}
            {viewUrl && (
              <Tooltip label={`Download ${fileName}`}>
                <a href={viewUrl} download={fileName} className="prd-lact" aria-label={`Download ${fileName}`}>{MAP_ROW_ICO.down}</a>
              </Tooltip>
            )}
            <Tooltip label="Replace">
              <button type="button" className="prd-lact" aria-label="Replace file" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)}>{MAP_ROW_ICO.reup}</button>
            </Tooltip>
            {!props.noDelete && (
              <Tooltip label="Remove">
                <button type="button" className="prd-lact" aria-label={`Remove ${fileName}`} onClick={() => { void props.onPick(null); }}>{MAP_ROW_ICO.bin}</button>
              </Tooltip>
            )}
          </div>
        </div>
      ) : (
        <button type="button" ref={tileRef} className="avm-doc-upload" onClick={() => setOpen(true)} aria-haspopup="menu" aria-expanded={open}>
          <span className="avm-doc-upload-ico"><i className="ri-upload-2-line" /></span>
          <span className="avm-doc-upload-txt"><b>{props.prompt}</b><small>{IMG_PDF_HINT}</small></span>
        </button>
      )}
      <AttachPicker anchorRef={hasFile ? fileRef : tileRef} open={open} onClose={close} accept={IMG_PDF_ACCEPT} onFile={pick} camera={props.camera} />
    </>
  );
}

export function SegmentRefUploadPopup(props: {
  title: string;
  row: SegRefRow;
  existing?: { file: File | null; url: string; name: string; expiry?: string; issue?: string };
  onClose: () => void;
  onSubmit: (file: File, expiryDate?: string, issueDate?: string) => void | Promise<void>;
}) {
  const { title, row, existing, onClose, onSubmit } = props;
  const toast = useToast();
  const [file, setFile] = useState<File | null>(existing?.file ?? null);
  const [hasExpiry, setHasExpiry] = useState<boolean>(!!existing?.expiry);
  const [expiryDate, setExpiryDate] = useState<string>(existing?.expiry ?? '');
  const [issueDate, setIssueDate] = useState<string>(existing?.issue ?? '');
  const catLabel = title.replace(/ (DOCUMENT )?NAME$/i, '').replace(/\bDD\b/i, 'Due Diligence');
  const save = async () => {
    if (hasExpiry && !expiryDate) { toast.error('Expiry date required', 'Pick the expiry date, or switch Expiry to No.'); return; }
    if (issueDate && hasExpiry && expiryDate && expiryDate < issueDate) {
      toast.error('Dates out of order', 'The expiry date cannot be earlier than the issue date.');
      return;
    }
    let toSubmit = file;
    if (!toSubmit) {
      if (!existing?.url) { toast.error('File required', 'Choose a document to upload.'); return; }
      try {
        const res = await fetch(existing.url);
        if (!res.ok) throw new Error('fetch failed');
        const blob = await res.blob();
        toSubmit = new File([blob], existing.name || 'document', { type: blob.type || 'application/octet-stream' });
      } catch {
        toast.error('Could not keep the current file', 'Please pick the document again to re-upload.');
        return;
      }
    }
    await onSubmit(toSubmit, hasExpiry ? expiryDate : undefined, issueDate || undefined);
  };
  const today = todayIso();
  const authorities = authorityList(row.authority_list?.length ? row.authority_list : row.authority).join(', ') || '—';
  /* Figma sfDocOpen: Document Details (fetched from the checklist, locked) and Validity & Attachment. */
  return (
    <PopupShell
      title={`${existing ? 'Re-upload' : 'Upload'} ${catLabel} Document`}
      icon={SVW_ICO.upload}
      subtitle={row.name}
      saveLabel={existing ? 'Update Document' : 'Save Document'}
      footNote={FORM_NOTE.auto}
      onClose={onClose}
      onSave={save}
    >
      <SectionCard icon={SVW_ICO.file} title="Document Details" subtitle="Document code, document name and issuing authority are fetched from the checklist">
        <div className="avm-grid-3">
          <Field label="Document Code">{auto(row.code, '—')}</Field>
          <Field label="Document Name">{auto(row.name, '—', row.name)}</Field>
          <Field label="Issuing Authority">{auto(authorities, '—', authorities)}</Field>
        </div>
      </SectionCard>
      <SectionCard icon={SVW_ICO.cal} title="Validity & Attachment" subtitle="Issue date is optional — add an expiry date if the document expires">
        <div className="avm-grid-3">
          <Field label="Issue Date" hint="Optional">
            <MasterDateField value={issueDate} onChange={setIssueDate} placeholder="Select issue date" maxDate={today} />
          </Field>
          <Field label="Expiry" hint="Has an expiry date?">
            <button type="button" role="switch" aria-checked={hasExpiry} className={`avm-wa-switch${hasExpiry ? ' is-on' : ''}`}
              onClick={() => { setHasExpiry(!hasExpiry); if (hasExpiry) setExpiryDate(''); }}>
              <span className="avm-wa-switch__track"><span className="avm-wa-switch__knob" /></span>
              <span className="avm-wa-switch__lbl">{hasExpiry ? 'Yes — document expires' : 'No expiry date'}</span>
            </button>
          </Field>
          {hasExpiry && (
            <Field label="Expiry Date" required>
              <MasterDateField value={expiryDate} onChange={setExpiryDate} placeholder="Select expiry date" minDate={issueDate && issueDate > today ? issueDate : today} />
            </Field>
          )}
        </div>
        <Field label="Attachment" required>
          <UploadField
            file={file}
            existingUrl={existing && !existing.file ? existing.url : undefined}
            existingName={existing && !existing.file ? existing.name : undefined}
            onPick={setFile}
            prompt="Click to upload document"
            noDelete
            camera={{ title: `Take a photo of the ${row.name}`, subject: row.name, namePrefix: row.code.toLowerCase() || 'document' }}
          />
        </Field>
      </SectionCard>
    </PopupShell>
  );
}

function AttachmentCell(props: {
  fileName?: string;
  file?: File | null;
  existingPath?: string;
  existingUrl?: string;
  onClear?: () => void;
}) {
  const { fileName, file, existingPath, existingUrl } = props;
  const hasContent = !!(fileName || file || existingPath);
  if (!hasContent) return <span className="prd-ltxt">—</span>;
  const href = file
    ? URL.createObjectURL(file)
    : (existingUrl || (existingPath ? resolveFileUrl(existingPath) : ''));
  const label = fileName || 'Attachment';
  return href ? (
    <Tooltip label={`Open ${label}`}>
      <a href={href} target="_blank" rel="noopener noreferrer" className="svw-file is-link">{label}</a>
    </Tooltip>
  ) : (
    <Tooltip label={label}><span className="svw-file">{label}</span></Tooltip>
  );
}

/** A saved document row's actions: Upload / replace (images or PDF) and, when allowed, Remove. */
function DocRowActions(props: { name: string; hasFile: boolean; onAttach?: (file: File) => void; onRemove?: () => void }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <MkActions>
      {props.onAttach && <>
        {/* Upload (no file yet) is the filled teal button; Replace is the light one. */}
        <MkAction soft={props.hasFile} label={props.hasFile ? 'Replace file' : 'Upload'}
          icon={props.hasFile ? MAP_ROW_ICO.reup : MAP_ROW_ICO.up} onClick={() => fileRef.current?.click()} />
        <input ref={fileRef} type="file" hidden accept={IMG_PDF_ACCEPT} aria-label={`${props.hasFile ? 'Replace' : 'Upload'} ${props.name}`}
          onChange={e => {
            const f = e.target.files?.[0];
            e.currentTarget.value = '';
            if (!f) return;
            if (!IMG_PDF_EXT_RE.test(f.name) && !IMG_PDF_MIME_RE.test(f.type || '')) {
              toast.error('Unsupported file type', 'Only JPG, JPEG, PNG or PDF files are allowed.');
              return;
            }
            props.onAttach?.(f);
          }} />
      </>}
      {props.onRemove && <MkAction soft label="Remove" icon={MAP_ROW_ICO.bin} onClick={props.onRemove} />}
    </MkActions>
  );
}

/* Columns the Stage 2 tables share. */
const srCol = <R,>(): MasterColumn<R> => ({ key: 'sr', label: 'Sr No', width: 60, render: (_r, i) => <MkSr n={i + 1} pad /> });
const codeCol = <R,>(code: (r: R) => string, label = 'Document Code'): MasterColumn<R> =>
  ({ key: 'code', label, width: 120, render: r => code(r) ? <MkCodeChip>{code(r)}</MkCodeChip> : <MkDash /> });
const dateCell = (iso?: string | null) => (iso ? <span className="svw-idate">{fmtDMY(iso)}</span> : <MkDash />);
const ruleExpiryCell = (rule?: string | null) => <span className={`svw-exp svw-exp--${expiryTone(undefined, rule)}`}>{rule || 'N/A'}</span>;
const textCell = (text?: string | null, max = 20) => (text ? <MkClip text={text} max={max} /> : <MkDash />);

function DdTable(props: {
  rows: DueDiligenceRow[];
  onRemove?: (id: string) => void;
  onAttach?: (id: string, file: File) => void;
  onClearFile?: (id: string) => void;
  readOnly?: boolean;
}) {
  return (
    <KycTable<DueDiligenceRow> rows={props.rows} rowKey={r => r.id}
      empty="No due-diligence documents are required for this supplier's segment."
      columns={[
        srCol(),
        codeCol(r => r.code),
        { key: 'name', label: 'DD Document Name', width: 200, align: 'left', render: r => <ClippedName text={r.documentName} /> },
        { key: 'auth', label: 'Issuing Authority', width: 170, align: 'left', render: r => <AuthorityCell value={r.issuingAuthority} code={r.code} docName={r.documentName} /> },
        { key: 'exp', label: 'Expiry', width: 100, render: r => ruleExpiryCell(r.expiry) },
        { key: 'req', label: 'Requirement', width: 190, render: r => <RequirementSwitch mandatory={r.mandatory} /> },
        { key: 'file', label: 'File', width: 170, render: r => (
          <AttachmentCell fileName={r.fileName} file={r.file} existingPath={r.existingPath} existingUrl={r.existingUrl}
            onClear={props.onClearFile && !props.readOnly ? () => props.onClearFile?.(r.id) : undefined} />
        ) },
        !props.readOnly && { key: 'act', label: 'Actions', width: 100, render: r => (
          <DocRowActions name={r.documentName} hasFile={!!r.fileName}
            onAttach={props.onAttach ? f => props.onAttach?.(r.id, f) : undefined}
            onRemove={props.onRemove && !r.mandatory ? () => props.onRemove?.(r.id) : undefined} />
        ) },
      ]} />
  );
}

function OwnerKycTable(props: {
  rows: OwnerKycRow[];
  onRemove?: (id: string) => void;
  onClearFile?: (id: string) => void;
  readOnly?: boolean;
}) {
  return (
    <KycTable<OwnerKycRow> rows={props.rows} rowKey={r => r.id}
      empty="No owner-KYC documents are required for this supplier's segment."
      columns={[
        srCol(),
        codeCol(r => r.code),
        { key: 'name', label: 'KYC Document Name', width: 180, align: 'left', render: r => <ClippedName text={r.documentName} /> },
        { key: 'auth', label: 'Issuing Authority', width: 160, align: 'left', render: r => <AuthorityCell value={r.issuingAuthority} code={r.code} docName={r.documentName} /> },
        { key: 'no', label: 'Document No', width: 130, render: r => r.documentNumber ? <span className="svw-mono">{r.documentNumber}</span> : <MkDash /> },
        { key: 'issued', label: 'Issuing Date', width: 110, render: r => dateCell(r.issueDate) },
        { key: 'exp', label: 'Expiry', width: 100, render: r => ruleExpiryCell(r.expiry) },
        { key: 'status', label: 'Status', width: 100, render: r => <MkPill tone={r.status === 'Active' ? 'green' : 'grey'} dot>{r.status}</MkPill> },
        { key: 'file', label: 'File', width: 160, render: r => (
          <AttachmentCell fileName={r.fileName} file={r.file} existingPath={r.existingPath} existingUrl={r.existingUrl}
            onClear={props.onClearFile && !props.readOnly ? () => props.onClearFile?.(r.id) : undefined} />
        ) },
        !props.readOnly && { key: 'act', label: 'Actions', width: 90, render: r => (
          <DocRowActions name={r.documentName} hasFile={!!r.fileName} onRemove={props.onRemove ? () => props.onRemove?.(r.id) : undefined} />
        ) },
      ]} />
  );
}

function TradeLicenseTable(props: {
  rows: TradeLicenseRow[];
  onRemove?: (id: string) => void;
  onAttach?: (id: string, file: File) => void;
  onClearFile?: (id: string) => void;
  readOnly?: boolean;
}) {
  return (
    <KycTable<TradeLicenseRow> rows={props.rows} rowKey={r => r.id}
      empty="No trade licences are required for this supplier's segment."
      columns={[
        srCol(),
        codeCol(r => r.code),
        { key: 'type', label: 'Licence Type', width: 180, align: 'left', render: r => <ClippedName text={r.licenseType} /> },
        { key: 'no', label: 'Licence No', width: 130, render: r => r.licenseNumber ? <span className="svw-mono">{r.licenseNumber}</span> : <MkDash /> },
        { key: 'auth', label: 'Issuing Authority', width: 160, align: 'left', render: r => <AuthorityCell value={r.issuingAuthority} code={r.code} docName={r.licenseType} /> },
        { key: 'issued', label: 'Issuing Date', width: 110, render: r => dateCell(r.issueDate) },
        { key: 'exp', label: 'Expiry', width: 110, render: r => (r.expiryDate
          ? <span className={`svw-exp svw-exp--${expiryTone(r.expiryDate)}`}>{fmtDMY(r.expiryDate)}</span>
          : <span className="svw-exp svw-exp--na">N/A</span>) },
        { key: 'file', label: 'File', width: 160, render: r => (
          <AttachmentCell fileName={r.fileName} file={r.file} existingPath={r.existingPath} existingUrl={r.existingUrl}
            onClear={props.onClearFile && !props.readOnly ? () => props.onClearFile?.(r.id) : undefined} />
        ) },
        !props.readOnly && { key: 'act', label: 'Actions', width: 100, render: r => (
          <DocRowActions name={r.licenseType} hasFile={!!r.fileName}
            onAttach={props.onAttach ? f => props.onAttach?.(r.id, f) : undefined}
            onRemove={props.onRemove && !r.id.startsWith('seed-') ? () => props.onRemove?.(r.id) : undefined} />
        ) },
      ]} />
  );
}

/** Remove for a bank / GST row. `lockedTip`: the record the supplier must keep - dimmed, the tip says why. */
function RowRemove(props: { label: string; locked: boolean; lockedTip: string; onClick: () => void }) {
  return (
    <MkAction soft locked={props.locked} label={props.locked ? props.lockedTip : props.label} icon={MAP_ROW_ICO.bin}
      onClick={() => { if (!props.locked) props.onClick(); }} />
  );
}

/* Bank Details table (Figma sfBankPanel): the proof is a file chip; Edit / Delete when allowed. */
function BankTable(props: { rows: BankRow[]; international?: boolean; onRemove?: (id: string) => void; onEdit?: (row: BankRow) => void; lockRemove?: boolean }) {
  const hasActions = !!props.onEdit || !!props.onRemove;
  /* Editing a saved supplier (QA #99): it must keep one bank account, so the LAST one cannot be deleted -
     its button stays visible but locked; extra accounts can be deleted. */
  const lastLocked = !!props.lockRemove && props.rows.length <= 1;
  return (
    <KycTable<BankRow> rows={props.rows} rowKey={r => r.id}
      empty="No bank records added yet."
      columns={[
        srCol(),
        { key: 'bank', label: 'Bank Name', width: 180, align: 'left', render: r => <ClippedName text={r.bankName} /> },
        { key: 'branch', label: 'Branch', width: 130, render: r => textCell(r.branchName, 18) },
        { key: 'acct', label: props.international ? 'Account No / IBAN' : 'Account No', width: 160, render: r => <span className="svw-mono">{r.accountNumber}</span> },
        codeCol(r => r.ifsc, props.international ? 'SWIFT / BIC' : 'IFSC Code'),
        { key: 'addr', label: 'Branch Address', width: 190, render: r => textCell(r.branchAddress, 24) },
        { key: 'proof', label: 'Proof', width: 220, render: r => (
          <FileChip name={r.chequeFileName} href={r.existingUrl || (r.existingPath ? resolveFileUrl(r.existingPath) : '')} />
        ) },
        hasActions && { key: 'act', label: 'Action', width: 100, render: r => (
          <MkActions>
            {props.onEdit && <MkAction label="Edit" icon={MAP_ROW_ICO.edit} onClick={() => props.onEdit?.(r)} />}
            {props.onRemove && (
              <RowRemove label="Remove" locked={lastLocked}
                lockedTip="A supplier needs at least one bank account - add another one before removing this"
                onClick={() => props.onRemove?.(r.id)} />
            )}
          </MkActions>
        ) },
      ]} />
  );
}

/* GST Scrutiny table (Figma sfGstPanel). */
function GstScrutinyTable(props: { rows: GstScrutinyRow[]; onRemove?: (id: string) => void; onEdit?: (row: GstScrutinyRow) => void; lockLast?: boolean }) {
  /* Editing a GST-applicable supplier: it keeps one GST record, so the last one cannot be removed. */
  const lastLocked = !!props.lockLast && props.rows.length <= 1;
  return (
    <KycTable<GstScrutinyRow> rows={props.rows} rowKey={r => r.id}
      empty={'No GST scrutiny records. Click "Add GST Scrutiny" to begin.'}
      columns={[
        srCol(),
        { key: 'date', label: 'Scrutiny Date', width: 110, render: r => dateCell(r.scrutinyDate) },
        codeCol(r => r.gstNumber, 'GST Number'),
        { key: 'status', label: 'GST Status', width: 110, render: r => <MkPill tone={GST_STATUS_TONE[r.status]} dot>{r.status}</MkPill> },
        { key: 'filing', label: 'Last Filing', width: 110, render: r => dateCell(r.lastFilingDate) },
        { key: 'inv', label: 'Invoice Ref', width: 150, render: r => textCell(r.prevNonGst2aInvoice) },
        { key: 'flags', label: 'Red Flags', width: 190, render: r => textCell(r.redFlags, 24) },
        (!!props.onRemove || !!props.onEdit) && { key: 'act', label: 'Action', width: 100, render: r => (
          <MkActions>
            {props.onEdit && <MkAction label="Edit" icon={MAP_ROW_ICO.edit} onClick={() => props.onEdit?.(r)} />}
            {props.onRemove && <RowRemove label="Remove" locked={lastLocked}
              lockedTip="A GST-registered supplier needs at least one GST scrutiny record - add another one before removing this"
              onClick={() => props.onRemove?.(r.id)} />}
          </MkActions>
        ) },
      ]} />
  );
}

const MAPPED_PAGE_SIZE = 3;

function useMappedProductsPaging(rows: ProductMappingRow[] | null, pageSize: number = MAPPED_PAGE_SIZE) {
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

function MappedProductsSearch(props: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string }) {
  return (
    <div className="avm-mapped-search">
      <i className="ri-search-line" aria-hidden />
      <input
        type="text"
        placeholder={props.placeholder ?? 'Search product, code, HSN/SAC, segment…'}
        value={props.value}
        onChange={e => props.onChange(e.target.value)}
        aria-label={props.label ?? 'Search mapped products'}
      />
      <SearchClear show={props.value} onClear={() => props.onChange('')} />
    </div>
  );
}

/** Products step table (wizard step 3, kept for the product-mapping integration): price, GST and total per product. */
function ProductMappingTable(props: { rows: ProductMappingRow[]; onRemove: (id: string) => void; onEdit?: (id: string) => void; busy?: boolean; readOnly?: boolean; allowRemove?: boolean; srOffset?: number }) {
  const money = (n: number) => <span className="avm-num">₹{n.toFixed(2)}</span>;
  return (
    <KycTable<ProductMappingRow> rows={props.rows} rowKey={r => r.id}
      empty={props.readOnly
        ? 'No products mapped to this supplier yet.'
        : 'No products mapped yet. Use “+ Add More Products” to link this supplier to one or more products.'}
      columns={[
        { key: 'sr', label: 'Sr No', width: 60, render: (_r, i) => <MkSr n={(props.srOffset ?? 0) + i + 1} pad /> },
        { key: 'name', label: 'Product', width: 180, align: 'left', render: r => <ClippedName text={r.productName} /> },
        { key: 'code', label: 'Code', width: 120, render: r => <MkCodeChip>{formatProductCode(r.productCode) || r.productCode}</MkCodeChip> },
        { key: 'hsn', label: 'HSN/SAC', width: 100, render: r => r.hsnSacCode ? <span className="svw-mono">{r.hsnSacCode}</span> : <MkDash /> },
        { key: 'seg', label: 'Segment', width: 200, render: r => {
          if (!r.segment) return <MkDash />;
          const name = r.segment.split(' · ')[0];
          return (
            <MkRow>
              <MkTag title={name}>{name}</MkTag>
              {r.segmentReg ? <SegmentBadge status={r.segmentReg} /> : <SegmentNameBadge name={name} style={{ marginLeft: 0 }} />}
            </MkRow>
          );
        } },
        { key: 'price', label: 'Price (₹)', width: 100, render: r => money(r.purchasePrice) },
        { key: 'gstp', label: 'GST %', width: 80, render: r => Number.isFinite(r.gstPercentage) ? `${r.gstPercentage.toFixed(2)}%` : <MkDash /> },
        { key: 'gst', label: 'GST (₹)', width: 100, render: r => money(r.gstAmount) },
        { key: 'total', label: 'Total (₹)', width: 110, render: r => <b>{money(r.totalAmount)}</b> },
        !props.readOnly && { key: 'act', label: 'Actions', width: 100, render: r => (
          <MkActions>
            {props.onEdit && <MkAction label="Edit product" icon={MAP_ROW_ICO.edit} disabled={props.busy} onClick={() => props.onEdit?.(r.id)} />}
            {props.allowRemove !== false && <MkAction soft label="Remove product" icon={MAP_ROW_ICO.bin} disabled={props.busy} onClick={() => props.onRemove(r.id)} />}
          </MkActions>
        ) },
      ]} />
  );
}

function CityField(props: { value: string; error?: string; onChange: (v: string) => void }) {
  return (
    <Field label="City" required error={props.error}>
      <MasterInput
        placeholder="e.g. Pune"
        value={props.value}
        maxLength={60}
        onChange={e => props.onChange(e.target.value)}
      />
    </Field>
  );
}

type Setter<T> = (v: T) => void;

const auto = (value: string, placeholder: string, title?: string) => (
  <div className="avm-auto" title={title}>
    <i className="ri-lock-line avm-auto-lock" aria-hidden />
    <input className="avm-input avm-auto-input" value={value} readOnly tabIndex={-1} placeholder={placeholder} />
    <span className="avm-auto-pill">Auto</span>
  </div>
);

type ServiceListRow = {
  id: number; code: string; name: string; category?: string | null; hsn_code?: string | null;
  gst_percentage?: number | null; status?: string;
  segment?: string | null; uom?: string | null; service_type?: ServiceBucket['serviceType'] | null;
  segment_code?: string | null; segment_regulatory_status?: string | null; tds_percentage?: number | string | null;
};
type ServiceMappingApiRow = {
  id: number; service_id: number; service_code?: string | null; service_name?: string | null;
  category?: string | null; origin?: 'domestic' | 'international' | null; currency?: string | null;
  price: number | string; exchange_rate?: number | string | null; gst_percentage?: number | string | null;
  gst_amount?: number | string | null; total_amount?: number | string | null; inr_amount?: number | string | null;
  remarks?: string | null; status?: string | null;
  /* The service's own SAC / segment / UOM, used when the service is not in the loaded catalog. */
  hsn_code?: string | null; segment?: string | null; uom?: string | null;
  segment_code?: string | null; segment_regulatory_status?: string | null; tds_percentage?: number | string | null;
};
type MappedServiceRow = {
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
type CurrencyOpt = { code: string; name?: string; exchange_rate?: string | number | null };

const SERVICE_BUCKET_LABEL: Record<ServiceBucket['serviceType'], string> = {
  soft_digital: 'Soft / Digital Services',
  self_consumable: 'Self-Consumable Services',
  other_operational: 'Other Operational Services',
};
const money = (n: number, cur = 'INR') =>
  cur === 'INR' ? inrAmt(n) : `${cur} ${INR_FMT.format(Number.isFinite(n) ? n : 0)}`;
const isForeign = (cur?: string) => !!cur && cur !== 'INR';
const svcApiError = (e: unknown, fallback: string) => {
  const d = (e as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } })?.response?.data;
  const first = d?.errors ? Object.values(d.errors).flat()[0] : undefined;
  return first || d?.message || fallback;
};

export function MappedServicesPopup(props: {
  vendorId: number;
  bucket: ServiceBucket;
  international: boolean;
  /** Popup close; not used when `inline`. */
  onClose?: () => void;
  onChanged?: () => void;
  code?: string;
  name?: string;
  /** Only the card (the Supplier View drawer), not the Map popup around it. */
  inline?: boolean;
  /** Reports the mapped count once loaded and after every change. */
  onCount?: (n: number) => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const { vendorId } = props;
  const [serverKind, setServerKind] = useState<{ bucket: ServiceBucket | null; international: boolean } | null>(null);
  const bucket: ServiceBucket = serverKind?.bucket ?? props.bucket;
  const international = serverKind ? serverKind.international : props.international;
  const servesNone = serverKind !== null && serverKind.bucket === null;
  const [services, setServices] = useState<ServiceListRow[] | null>(null);
  /* Map Service picker: GET /vendors/{id}/mappable-services - every type of the supplier, unmapped only
     (the server decides). Read each time the form opens; null while loading. */
  const [mappable, setMappable] = useState<ServiceListRow[] | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rows, setRows] = useState<MappedServiceRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [serviceId, setServiceId] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('');
  const [rate, setRate] = useState('');
  const [remarks, setRemarks] = useState('');
  const [tried, setTried] = useState(false);
  const [currencies, setCurrencies] = useState<CurrencyOpt[]>([]);

  const catalogs = useRef(new Map<string, Promise<ServiceListRow[]>>());
  const catalogOf = (b: ServiceBucket) => {
    const key = `${b.serviceType}|${b.classification ?? ''}`;
    let p = catalogs.current.get(key);
    if (!p) {
      p = api.get<{ data?: ServiceListRow[] }>('/p2p/services', {
        params: { service_type: b.serviceType, ...(b.classification ? { classification: b.classification } : {}), per_page: 200, sort: 'name' },
      }).then(r => r.data?.data ?? []);
      p.catch(() => catalogs.current.delete(key));
      catalogs.current.set(key, p);
    }
    return p;
  };

  const load = useCallback(async () => {
    try {
      const guess = catalogOf(props.bucket);
      const mapRes = await api.get<{
        data?: ServiceMappingApiRow[];
        meta?: { supplier_service_type?: ServiceBucket['serviceType'] | null; supplier_classification?: string | null; origin?: string | null };
      }>(`/vendors/${vendorId}/service-mappings`);
      const meta = mapRes.data?.meta;
      const kind = {
        bucket: meta?.supplier_service_type
          ? { serviceType: meta.supplier_service_type, classification: meta.supplier_classification ?? null }
          : null,
        international: meta?.origin === 'international',
      };
      setServerKind(kind);
      const sameType = !!kind.bucket && kind.bucket.serviceType === props.bucket.serviceType
        && (kind.bucket.classification ?? null) === (props.bucket.classification ?? null);
      if (!sameType) guess.catch(() => {});
      const list = !kind.bucket ? [] : await (sameType ? guess : catalogOf(kind.bucket));
      const byId = new Map(list.map(s => [Number(s.id), s]));
      const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
      setServices(list);
      setRows((mapRes.data?.data ?? [])
        .filter(m => (m.status ?? 'active') === 'active')
        .map((m): MappedServiceRow => {
          const svc = byId.get(Number(m.service_id));
          return {
            mapId: Number(m.id), serviceId: Number(m.service_id),
            code: m.service_code || svc?.code || '—', name: m.service_name || svc?.name || '—',
            hsn: svc?.hsn_code || m.hsn_code || '—',
            origin: m.origin === 'international' ? 'international' : 'domestic',
            currency: m.currency || 'INR', price: num(m.price),
            exchangeRate: m.exchange_rate != null ? num(m.exchange_rate) : null,
            gstPercentage: num(m.gst_percentage), gstAmount: num(m.gst_amount),
            total: num(m.total_amount), inr: num(m.inr_amount ?? m.total_amount), remarks: m.remarks ?? '',
            category: svc?.category || m.category || '', segment: svc?.segment || m.segment || '', uom: svc?.uom || m.uom || '',
            segmentCode: svc?.segment_code || m.segment_code || '',
            segmentReg: svc?.segment_regulatory_status ?? m.segment_regulatory_status ?? null,
            tds: (() => { const t = svc?.tds_percentage ?? m.tds_percentage; return t == null || t === '' ? null : num(t); })(),
            serviceType: svc?.service_type ?? kind.bucket?.serviceType ?? null,
          };
        }));
      setFailed(false);
    } catch {
      setFailed(true);
      setServices([]);
      setRows([]);
      toast.error('Load failed', 'Could not load the services for this supplier.');
    }
  }, [vendorId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  const onCount = props.onCount;
  useEffect(() => { if (rows) onCount?.(rows.length); }, [rows, onCount]);

  useEffect(() => {
    if (!international) return;
    api.get<{ currencies?: CurrencyOpt[] }>('/p2p/services/master-bundle')
      .then(r => setCurrencies((r.data?.currencies ?? []).filter(c => c.code && c.code.toUpperCase() !== 'INR')))
      .catch(() => setCurrencies([]));
  }, [international]);

  const haystacks = useMemo(() => {
    const amounts = (n: number) => Number.isFinite(n) ? [String(n), n.toFixed(2), INR_FMT.format(n), inrAmt(n)] : [];
    return (rows ?? []).map(r => [
      r.name, r.code, r.hsn, money(r.price, r.currency),
      ...amounts(r.price), ...amounts(r.gstAmount), ...amounts(r.total), ...amounts(r.inr),
      `${Number(r.gstPercentage.toFixed(2))}%`,
    ].map(v => String(v ?? '').toLowerCase()).join('\u0001'));
  }, [rows]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter((_, i) => !q || haystacks[i].includes(q));
  }, [rows, haystacks, search]);
  /* 5 rows a page (Figma upx); a new search starts again at page 1. */
  const [svcPage, setSvcPage] = useState(1);
  useEffect(() => { setSvcPage(1); }, [search]);
  const svcPages = Math.max(1, Math.ceil(filtered.length / MAP_PAGE_SIZE));
  const svcPageNo = Math.min(svcPage, svcPages);
  const svcStart = (svcPageNo - 1) * MAP_PAGE_SIZE;
  const svcRows = filtered.slice(svcStart, svcStart + MAP_PAGE_SIZE);

  const mapped = useMemo(() => new Set((rows ?? []).map(r => r.serviceId)), [rows]);
  const editRow = editingId != null ? (rows ?? []).find(r => r.mapId === editingId) ?? null : null;
  const pickable = useMemo(() => (mappable ?? []).filter(s => !mapped.has(s.id)), [mappable, mapped]);
  const picked = pickable.find(s => String(s.id) === serviceId) ?? (services ?? []).find(s => String(s.id) === serviceId) ?? null;

  const p = Number(price) || 0;
  const gstPct = Number(picked?.gst_percentage ?? editRow?.gstPercentage ?? 0);
  const gstAmt = international ? 0 : Math.round(p * gstPct) / 100;
  const total = Math.round((p + gstAmt) * 100) / 100;
  const fx = Number(rate) || 0;

  const errs = {
    service: !serviceId ? 'Select a service' : '',
    price: !(p > 0) ? 'Enter a price greater than 0' : '',
    currency: international && !currency ? 'Select the supplier’s currency' : '',
    rate: international && !(fx > 0) ? 'Enter the exchange rate (₹ per unit)' : '',
    gst: !international && !editRow && picked && picked.gst_percentage == null ? 'This service has no GST % yet — set it in Service Management first' : '',
  };
  const err = (k: keyof typeof errs) => (tried ? errs[k] || undefined : undefined);

  const loadMappable = async () => {
    setMappable(null);
    type Row = {
      service_id: number; service_code?: string | null; service_name?: string | null; hsn_sac_code?: string | null;
      service_type?: ServiceBucket['serviceType'] | null; category?: string | null;
      gst_percentage?: number | string | null; status?: string | null;
    };
    try {
      const res = await api.get<{ data?: Row[] }>(`/vendors/${vendorId}/mappable-services`, { params: { limit: 200 } });
      const byId = new Map((services ?? []).map(sv => [Number(sv.id), sv]));
      setMappable((res.data?.data ?? []).map((r): ServiceListRow => {
        const cat = byId.get(Number(r.service_id));
        return {
          id: Number(r.service_id), code: r.service_code ?? '', name: r.service_name ?? '',
          category: r.category ?? cat?.category ?? null, hsn_code: r.hsn_sac_code ?? cat?.hsn_code ?? null,
          gst_percentage: r.gst_percentage != null ? Number(r.gst_percentage) : null, status: r.status ?? undefined,
          service_type: r.service_type ?? cat?.service_type ?? null,
          segment: cat?.segment ?? null, uom: cat?.uom ?? null, segment_code: cat?.segment_code ?? null,
          segment_regulatory_status: cat?.segment_regulatory_status ?? null, tds_percentage: cat?.tds_percentage ?? null,
        };
      }));
    } catch {
      setMappable([]);
      toast.error('Load failed', 'Could not load the services this supplier can map.');
    }
  };

  const openForm = () => {
    setEditingId(null);
    setServiceId(''); setPrice(''); setRemarks(''); setTried(false);
    setCurrency(''); setRate('');
    setFormOpen(true);
    void loadMappable();
  };
  const openEdit = (r: MappedServiceRow) => {
    setEditingId(r.mapId);
    setServiceId(String(r.serviceId)); setPrice(String(r.price)); setRemarks(r.remarks); setTried(false);
    setCurrency(r.origin === 'international' ? r.currency.toUpperCase() : '');
    setRate(r.exchangeRate != null ? String(r.exchangeRate) : '');
    setFormOpen(true);
  };
  const closeForm = () => { setFormOpen(false); setEditingId(null); };

  const unmap = async (r: MappedServiceRow) => {
    const ok = await confirm({
      title: 'Unmap this service?',
      message: `${r.name} will no longer be mapped to this supplier. You can map it again later.`,
      confirmLabel: 'Unmap',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setBusyId(r.mapId);
    try {
      await api.delete(`/vendors/${vendorId}/service-mappings/${r.mapId}`);
      toast.success('Service unmapped', `${r.name} is no longer mapped to this supplier.`);
      await load();
      props.onChanged?.();
    } catch (e) {
      toast.error('Could not unmap the service', svcApiError(e, 'Please try again.'));
    } finally { setBusyId(null); }
  };
  const pickCurrency = (c: string) => {
    setCurrency(c);
    const r = currencies.find(x => x.code.toUpperCase() === c)?.exchange_rate;
    setRate(r != null && Number(r) > 0 ? String(Number(r)) : '');
  };

  const save = async () => {
    setTried(true);
    if (Object.values(errs).some(Boolean)) {
      toast.warning('Fill in the service details', Object.values(errs).filter(Boolean)[0]);
      return;
    }
    try {
      if (editRow) {
        await api.patch(`/vendors/${vendorId}/service-mappings/${editRow.mapId}`, {
          price: p,
          ...(international ? { currency, exchange_rate: fx } : {}),
          remarks: remarks.trim() || null,
        });
        toast.success('Service updated', `${editRow.name} has been updated for this supplier.`);
      } else {
        /* One row: GST comes from the service on the server; international sends currency + rate. */
        await api.post(`/vendors/${vendorId}/service-mappings`, {
          service_id: Number(serviceId),
          price: p,
          ...(international ? { currency, exchange_rate: fx } : {}),
          remarks: remarks.trim() || null,
        });
        toast.success('Service mapped', `${picked?.name ?? 'The service'} is now mapped to this supplier.`);
      }
      closeForm();
      setSearch('');
      await load();
      props.onChanged?.();
    } catch (e) {
      toast.error(editRow ? 'Could not update the service' : 'Could not map the service', svcApiError(e, 'Please try again.'));
    }
  };

  // The card's note names the supplier type ("Trackable Services", Figma), else the bucket.
  const bucketLabel = supplierTypeForBucket(bucket.serviceType, bucket.classification) ?? SERVICE_BUCKET_LABEL[bucket.serviceType];

  const card = (
    <MapCard
      icon={SVC_ICONS.wrench}
      title="Mapped Services"
      count={rows?.length ?? 0}
      sub={bucketLabel}
      search={search}
      onSearch={setSearch}
      placeholder="Search service, code, SAC or segment…"
      action={(
        <MasterPopupAction onClick={openForm} disabled={services === null || rows === null || servesNone}
          title={servesNone ? 'This supplier’s type does not supply services' : undefined}>
          {MAP_ICO.plus}Map Service
        </MasterPopupAction>
      )}
    >
      {rows === null ? (
        <MasterPopupTableBox><ShimmerTable rows={5} cols={9} /></MasterPopupTableBox>
      ) : rows.length === 0 ? (
        <MasterPopupEmpty icon={SVC_ICONS.wrench} title="No services mapped yet">
          {failed ? 'Could not load the services. Close and open this popup to try again.'
            : servesNone ? 'This supplier’s type does not supply services, so no service can be mapped.'
            : <>Use <em>Map Service</em> to link the services this supplier can deliver for <em>{bucketLabel}</em>.</>}
        </MasterPopupEmpty>
      ) : filtered.length === 0 ? (
        <MasterPopupEmpty>No mapped services match "{search.trim()}".</MasterPopupEmpty>
      ) : (<>
        <MasterPopupTableBox>
          <MasterTable<(typeof svcRows)[number]> className="sup-map-tbl" rows={svcRows} rowKey={r => r.mapId} empty="" columns={[
            { key: 'sr', label: 'Sr. No', width: 56, render: (_r, i) => <MkSr n={svcStart + i + 1} /> },
            { key: 'svc', label: 'Service', width: 260, align: 'left', render: r => {
              const intl = r.origin === 'international';
              return (
                <div className="prd-lp">
                  <span className="prd-lthumb sup-map-svc-ico">{svcIconOf(r.category)}</span>
                  <div className="prd-lpi">
                    <b title={r.name}>{r.name}</b>
                    {r.category && <span className="sup-map-svc-sub" title={r.category}>{r.category}</span>}
                    <span className="prd-lpi-meta">
                      <span className="prd-lpi-code">{r.code}</span>
                      <span>SAC <em>{r.hsn}</em></span><i />
                      {intl ? <span><em>{r.currency}</em> pricing</span> : <span>GST <em>{Number(r.gstPercentage.toFixed(2))}%</em></span>}
                      {r.tds != null && <><i /><span>TDS <em>{Number(r.tds.toFixed(2))}%</em></span></>}
                    </span>
                  </div>
                </div>
              );
            } },
            { key: 'type', label: 'Service Type', width: 150, render: r => {
              const type = r.serviceType ? SVC_TYPE_BADGE[r.serviceType] : null;
              return type ? <span className={`sup-map-svctype sup-map-svctype--${type.tone}`}><i />{type.label}</span> : <MkDash />;
            } },
            { key: 'seg', label: 'Segment', width: 170, render: r => mapSegCell(r.segment, r.segmentCode, r.segmentReg) },
            { key: 'uom', label: 'UOM', width: 70, render: r => r.uom || <MkDash /> },
            { key: 'price', label: 'Price', width: 100, render: r => <span className="sup-map-amt">{money(r.price, r.currency)}</span> },
            { key: 'gst', label: 'GST (%)', width: 95, render: r => (r.origin === 'international' ? <MkPill tone="grey">No GST</MkPill> : mapGstCell(r.gstPercentage, r.gstAmount)) },
            { key: 'tot', label: 'Total Cost', width: 110, render: r => (r.origin === 'international'
              ? <><b className="sup-map-tot">{money(r.total, r.currency)}</b><small className="sup-map-gv">≈ {inrAmt(r.inr)}</small></>
              : <b className="sup-map-tot">{inrAmt(r.inr)}</b>) },
            { key: 'act', label: 'Action', width: 96, render: r => mapActions(busyId !== null, () => openEdit(r), () => { void unmap(r); }, 'service') },
          ]} />
        </MasterPopupTableBox>
        <MapPager unit={filtered.length === 1 ? 'service' : 'services'} total={filtered.length} page={svcPageNo} onPage={setSvcPage} />
      </>)}
    </MapCard>
  );

  return (
    <>
      {props.inline ? card : (
        <MapPopupFrame
          title={props.code ? `Map Services · ${props.code}` : 'Map Services'}
          sub={`${props.name ? `${props.name} — ` : ''}link services this supplier can deliver.`}
          icon={SVC_ICONS.wrench}
          busy={busyId !== null}
          onClose={() => props.onClose?.()}
          footerStart={<MapChangesNote code={props.code} />}
        >
          {card}
        </MapPopupFrame>
      )}

      {formOpen && (
        <MapFormFrame
          title={editRow ? 'Edit Mapped Service' : 'Map Service'}
          sub={<>Link a service with purchase price &amp; GST for {props.name ? <b>{props.name}</b> : 'this supplier'}</>}
          icon={SVC_ICONS.wrench}
          saveLabel={editRow ? 'Update Service' : 'Save Service'}
          onClose={closeForm}
          onSave={save}
        >
          <MapSection icon={SVC_ICONS.wrench} title="Service Details" note="Pick a service — code, SAC, type and GST fill in automatically">
            <div className="avm-grid-3">
              <div className="sup-map-span">
                <Field label="Service Name" required error={err('service')}>
                  {editRow ? (
                    /* The mapped service, read-only (Figma sfMapSvcForm): icon, name, code / SAC / GST / TDS /
                       segment, and its service type. The service of a mapping is not changed - only its price. */
                    <div className="sup-pick sup-pick--svc" aria-label={editRow.name}>
                      <span className="sup-pick-opt__th">{svcIconOf(editRow.category)}</span>
                      <span className="sup-pick-opt__tx">
                        <b>{editRow.name}</b>
                        <span className="sup-pick-opt__meta">
                          <span className="sup-pick-opt__code">{editRow.code}</span>
                          <span>SAC <em>{editRow.hsn}</em></span><i />
                          <span>GST <em>{Number(editRow.gstPercentage.toFixed(2))}%</em></span>
                          {editRow.tds != null && <><i /><span>TDS <em>{Number(editRow.tds.toFixed(2))}%</em></span></>}
                          {editRow.segment && <><i />{editRow.segmentCode && <span className="sup-pick-opt__code">{editRow.segmentCode}</span>}<span>{editRow.segment}</span></>}
                        </span>
                      </span>
                      {editRow.serviceType && <span className={`sup-map-svctype sup-map-svctype--${SVC_TYPE_BADGE[editRow.serviceType].tone}`}><i />{SVC_TYPE_BADGE[editRow.serviceType].label}</span>}
                    </div>
                  ) : (
                    <ServicePicker value={serviceId} onChange={setServiceId}
                      services={pickable} typeName={bucketLabel}
                      placeholder={mappable === null ? 'Loading services…' : 'Select Service Name'}
                      disabled={mappable === null}
                      emptyText={`No unmapped service in ${bucketLabel}${bucket.classification ? ` (${bucket.classification})` : ''} — add one in Service Management.`} />
                  )}
                </Field>
              </div>
              <Field label="Service Code">{auto(picked?.code ?? editRow?.code ?? '', 'Auto-fills from service')}</Field>
              <Field label="HSN / SAC Code">{auto(picked?.hsn_code ?? (editRow && editRow.hsn !== '—' ? editRow.hsn : ''), 'Auto-fills from service')}</Field>
              {/* Empty until a service is picked (Figma); then the supplier's service type. */}
              <Field label="Service Type">{auto(editRow ? (editRow.category || bucketLabel) : picked ? bucketLabel : '', 'Auto-fills from service')}</Field>
            </div>
          </MapSection>
          <MapSection icon={international ? MAP_ICO.globe : MAP_ICO.rupee}
            title={international ? 'Pricing & Exchange Rate' : 'Pricing & GST'}
            note={international ? 'Enter the price in the supplier’s currency — the ₹ value is calculated' : 'Enter the purchase price — GST amount and total are calculated'}>
            {international ? (
              <div className="avm-grid-4">
                <Field label="Currency" required error={err('currency')}>
                  <SelectInput value={currency} onChange={pickCurrency} placeholder="Select Currency"
                    options={currencies.map(c => ({ value: c.code.toUpperCase(), label: c.name ? `${c.code.toUpperCase()} · ${c.name}` : c.code.toUpperCase() }))} />
                </Field>
                <Field label={`Price${currency ? ` (${currency})` : ''}`} required error={err('price')}>
                  <MasterInput type="number" min="0" step="0.01" placeholder="Enter price" value={price} onChange={e => setPrice(e.target.value)} />
                </Field>
                <Field label="Exchange Rate (₹)" required error={err('rate')}>
                  <MasterInput type="number" min="0" step="0.0001" placeholder="₹ per unit" value={rate} onChange={e => setRate(e.target.value)} />
                </Field>
                <Field label="₹ Value">{auto(p && fx ? inrAmt(Math.round(total * fx * 100) / 100) : '', 'Auto-computed')}</Field>
              </div>
            ) : (
              <div className="avm-grid-4">
                <Field label="Purchase Price (₹)" required error={err('price')}>
                  <MasterInput type="number" min="0" step="0.01" placeholder="Enter purchase price" value={price} onChange={e => setPrice(e.target.value)} />
                </Field>
                <Field label="GST %" error={err('gst')}>{auto((picked && picked.gst_percentage != null) || editRow ? String(gstPct) : '', 'From service')}</Field>
                <Field label="GST Amount (₹)">{auto((picked || editRow) && p ? gstAmt.toFixed(2) : '', 'Auto-computed')}</Field>
                <Field label="Total Amount (₹)">{auto((picked || editRow) && p ? total.toFixed(2) : '', 'Auto-computed')}</Field>
              </div>
            )}
          </MapSection>
        </MapFormFrame>
      )}
    </>
  );
}

/* Figma money: "₹ 37,800.00" - a space after the sign and always two decimals. */
const INR_FMT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inrAmt = (n: number) => `₹ ${INR_FMT.format(Number.isFinite(n) ? n : 0)}`;

/* Map Products table = the Figma's sfMapProdCard, drawn with the Product list's table classes
   (product-list.css .prd-tbl / .prd-lp / .prd-lseg / .prd-lhaz / .prd-lact - the same Figma table). */
const MAP_ROW_ICO = {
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
const SVC_ROW_ICON: Record<string, ReactNode> = {
  [squashType('Soft Service Provider')]: SVC_ICONS.soft, [squashType('Trackable Services')]: SVC_ICONS.trackable,
  [squashType('Consumable Services')]: SVC_ICONS.consumable, [squashType('Professional Services')]: SVC_ICONS.professional,
  [squashType('Utility Services')]: SVC_ICONS.utility, [squashType('Facility Services')]: SVC_ICONS.facility,
  [squashType('Maintenance Services')]: SVC_ICONS.maintenance, [squashType('Outsourcing Services')]: SVC_ICONS.outsourcing,
};
const svcIconOf = (type: string) => SVC_ROW_ICON[squashType(type)] ?? SVC_ICONS.wrench;

/* Map Services table (Figma sfMapSvcCard): same table as Map Products, plus the service-type badge. */
const SVC_TYPE_BADGE: Record<ServiceBucket['serviceType'], { label: string; tone: 'soft' | 'self' | 'ops' }> = {
  soft_digital: { label: 'Soft/ Digital Service', tone: 'soft' },
  self_consumable: { label: 'Self Consumable Service', tone: 'self' },
  other_operational: { label: 'Operational Service', tone: 'ops' },
};

function MappedProductsListCard(props: {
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
          { key: 'uom', label: 'UOM', width: 70, render: r => r.uom || <MkDash /> },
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
const MAP_ICO = {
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
function MapPopupFrame(props: {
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
function MapChangesNote({ code }: { code?: string }) {
  return <span className="apm-sup-foot-note">{MAP_ICO.info}{code ? <>Changes apply to <b>{code}</b></> : 'Changes apply to this supplier'}</span>;
}

/** A form section (Figma whm-card + whm-sec) on the kit card: icon, uppercase title, note, then its fields. */
function MapSection(props: { icon: ReactNode; title: string; note: string; children: ReactNode }) {
  return (
    <MasterPopupCard icon={props.icon} title={props.title} sub={props.note}>
      {props.children}
    </MasterPopupCard>
  );
}

/** The footer notes a form can carry. */
const FORM_NOTE = {
  auto: <>Fields marked <b>AUTO</b> are fetched and locked</>,
  required: 'Fields marked * are required',
};

/** A popup form (Map Product / Map Service and the wizard's popups): a note on the left (AUTO by
    default), Cancel + Save on the right. Save shows a spinner while it runs and blocks a second click. */
function MapFormFrame(props: {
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
      footerStart={<span className="apm-sup-foot-note">{MAP_ICO.info}{props.note ?? FORM_NOTE.auto}</span>}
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
const MAP_PAGE_SIZE = 5;

/** A Map card's footer: the kit pager (plain, dashed line on top) - "Showing 1–5 of 6", ‹ › - 5 rows a page. */
function MapPager(props: { total: number; page: number; onPage: (n: number) => void; unit: string }) {
  if (!props.total) return null;
  return <MasterPager plain unit={props.unit} total={props.total} page={props.page} pageSize={MAP_PAGE_SIZE} onPage={props.onPage} />;
}

/** A Map card (Figma svf-suphead + its table): the kit card - icon, title + count, the note under it, the
    search (once there is something to search) and the card's action. Also the Supplier View's Purchase Orders card. */
export function MapCard(props: {
  icon: ReactNode;
  title: string;
  count: number;
  sub: string;
  search: string;
  onSearch: (v: string) => void;
  placeholder: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const searchable = props.count > 0 || !!props.search;
  return (
    <MasterPopupCard className={props.className} icon={props.icon} title={props.title} count={props.count || undefined} sub={props.sub}
      actions={(searchable || props.action) ? <>
        {searchable && <MasterPopupSearch value={props.search} onChange={props.onSearch} placeholder={props.placeholder} />}
        {props.action}
      </> : undefined}>
      {props.children}
    </MasterPopupCard>
  );
}

/* Map table cells the products and services tables share. */
const mapSegCell = (name: string, code?: string | null, reg?: string | null) => {
  if (!name) return <MkDash />;
  const high = /^high/i.test(reg ?? '');
  return (
    <MkStack>
      <MkTag title={name}>{name}</MkTag>
      {code && <MkCodeChip>{code}</MkCodeChip>}
      {reg && <MkBadge tone={high ? 'crimson' : 'green'} dot>{high ? 'High' : 'Low'} Regulatory</MkBadge>}
    </MkStack>
  );
};
const mapGstCell = (pct: number, amount: number) => (
  <><span className="sup-map-gst">{`${Number(pct.toFixed(2))}%`}</span><small className="sup-map-gv">{inrAmt(amount)}</small></>
);
const mapActions = (busy: boolean, onEdit: () => void, onUnmap: () => void, what: string) => (
  <MkActions>
    <MkAction label="Edit mapping" icon={MAP_ROW_ICO.edit} disabled={busy} onClick={onEdit} />
    <MkAction soft label={`Unmap ${what}`} icon={MAP_ROW_ICO.bin} disabled={busy} onClick={onUnmap} />
  </MkActions>
);

export function MappedProductsViewPopup(props: {
  vendorId: number;
  code: string;
  name: string;
  segments?: string[];
  /** Popup close; not used when `inline`. */
  onClose?: () => void;
  onChanged?: () => void;
  /** Only the card (the Supplier View drawer), not the Map popup around it. */
  inline?: boolean;
  /** Reports the mapped count once loaded and after every change. */
  onCount?: (n: number) => void;
  /** Hands back the mapped rows once loaded and after every change (the wizard keeps its copy in step). */
  onRowsChange?: (rows: ProductMappingRow[]) => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState<ProductMappingRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  // Search only: the Map popup lists every mapped product (no pager; the table scrolls).
  const paging = useMappedProductsPaging(rows, MAP_PAGE_SIZE);

  const [mapOpen,     setMapOpen]     = useState(false);
  const [mapEditingId, setMapEditingId] = useState<string | null>(null);
  const [mapDraft,    setMapDraft]    = useState<ProductMappingDraft>(EMPTY_MAPPING_DRAFT);
  const [productOpts, setProductOpts] = useState<ProductMappingOpt[]>([]);
  const [saving,      setSaving]      = useState(false);

  const [newProductOpen, setNewProductOpen] = useState(false);
  const [newProductId,   setNewProductId]   = useState<number | null>(null);
  const [newProductBusy, setNewProductBusy] = useState(false);
  const [pricing, setPricing] = useState<MappingPricing | null>(null);

  const loadMappings = async (): Promise<ProductMappingRow[]> => {
    type ApiRow = {
      id: number; product_id?: number | null;
      product_code?: string | null; product_name?: string | null;
      hsn_sac_code?: string | null; segment?: string | null; segment_regulatory_status?: string | null; batch_serial_lot?: string | null;
      purchase_price?: number | string | null; gst_percentage?: number | string | null;
      gst_amount?: number | string | null; total_amount?: number | string | null;
      currency?: string | null; inr_amount?: number | string | null;
      /* Not sent yet (VendorController::productMappings) - shown as soon as they are. */
      generic_name?: string | null; primary_image_url?: string | null; haz_type?: string | null;
      hazardous_class?: string | null; uom?: string | null; segment_code?: string | null;
    };
    try {
      const res = await api.get<{ data?: ApiRow[] }>(`/vendors/${props.vendorId}/product-mappings`);
      const list = Array.isArray(res.data) ? res.data as ApiRow[] : (res.data?.data ?? []);
      const mapped: ProductMappingRow[] = list.map(m => ({
        id: String(m.id),
        productId: m.product_id ?? null,
        productCode: m.product_code ?? '',
        productName: m.product_name ?? '—',
        hsnSacCode: m.hsn_sac_code ?? '',
        segment: m.segment ?? '',
        segmentReg: m.segment_regulatory_status ?? null,
        batchSerialLot: m.batch_serial_lot ?? '',
        purchasePrice: Number(m.purchase_price ?? 0),
        gstPercentage: Number(m.gst_percentage ?? 0),
        gstAmount: Number(m.gst_amount ?? 0),
        totalAmount: Number(m.total_amount ?? 0),
        genericName: m.generic_name ?? '',
        imageUrl: m.primary_image_url ?? '',
        hazardous: m.haz_type ? !/non/i.test(m.haz_type) : null,
        hazardClass: m.hazardous_class ?? '',
        uom: m.uom ?? '',
        segmentCode: m.segment_code ?? '',
        currency: m.currency || 'INR',
        inr: Number(m.inr_amount ?? m.total_amount ?? 0),
      }));
      setRows(mapped);
      setFailed(false);
      return mapped;
    } catch {
      setFailed(true);
      setRows([]);
      toast.error('Load failed', 'Could not load the mapped products for this supplier.');
      return [];
    }
  };

  useEffect(() => {
    let alive = true;
    void (async () => { const r = await loadMappings(); if (!alive) setRows(r === null ? null : r); })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.vendorId]);
  const { onCount, onRowsChange } = props;
  useEffect(() => { if (rows) { onCount?.(rows.length); onRowsChange?.(rows); } }, [rows, onCount, onRowsChange]);

  /* The server already limits the list to this supplier's segments and leaves out mapped products. Editing a
     row (its product is locked) adds that row's product, which the list no longer has. */
  const mappableOpts = useMemo(() => {
    if (!mapEditingId || productOpts.some(o => o.value === mapDraft.productId)) return productOpts;
    const row = (rows ?? []).find(r => r.id === mapEditingId);
    if (!row) return productOpts;
    const code = formatProductCode(row.productCode) || row.productCode;
    return [{
      value: mapDraft.productId, label: `${code} — ${row.productName}`.replace(/^ — /, ''), code: row.productCode,
      name: row.productName, hsn: row.hsnSacCode, segment: row.segment, segmentId: null,
      basePrice: '', gstPercentage: String(row.gstPercentage ?? ''), genericName: row.genericName, imageUrl: row.imageUrl,
    }, ...productOpts];
  }, [productOpts, rows, mapEditingId, mapDraft.productId]);

  /* Read again after every map / unmap: the server's list changes with them. */
  const ensureProductOpts = async () => {
    if (productOpts.length) return;
    try { const r = await loadMappableProducts(props.vendorId); setProductOpts(r.opts); setPricing(r.pricing); }
    catch { toast.error('Load failed', 'Could not load the product list.'); }
  };

  const openMapForm = async () => {
    setMapEditingId(null);
    setMapDraft(EMPTY_MAPPING_DRAFT);
    setMapOpen(true);
    await ensureProductOpts();
  };

  const openEditForm = async (rowId: string) => {
    const row = (rows ?? []).find(r => r.id === rowId);
    if (!row) return;
    setMapEditingId(rowId);
    setMapDraft({
      productId:      row.productId != null ? String(row.productId) : '',
      productCode:    row.productCode,
      productName:    row.productName,
      hsnSacCode:     row.hsnSacCode,
      segment:        row.segment,
      batchSerialLot: row.batchSerialLot,
      purchasePrice:  String(row.purchasePrice ?? ''),
      gstPercentage:  String(row.gstPercentage ?? ''),
      gstAmount:      String(row.gstAmount ?? ''),
      totalAmount:    String(row.totalAmount ?? ''),
    });
    setMapOpen(true);
    await ensureProductOpts();
  };

  const reloadProductOpts = async (newId: number) => {
    setNewProductBusy(true);
    try {
      const { opts, pricing: p } = await loadMappableProducts(props.vendorId);
      setProductOpts(opts);
      setPricing(p);
      const fresh = opts.find(o => o.value === String(newId));
      if (!fresh) {
        toast.info('Not in the list yet', `The product was saved, but it isn't in one of ${props.code}'s segments, so it can't be mapped here.`);
        return;
      }
      toast.success('Product created', `Select ${fresh.name || 'it'} in Product Name to map it.`);
    } catch {
      toast.error('Could not refresh', 'The product was saved — reopen this form to select it.');
    } finally { setNewProductBusy(false); }
  };

  const onMapProductChange = (productIdStr: string) => {
    const picked = productOpts.find(p => p.value === productIdStr);
    setMapDraft(d => recomputeMappingTotals({
      ...d,
      productId:     productIdStr,
      productCode:   picked?.code ?? '',
      productName:   picked?.name ?? '',
      hsnSacCode:    picked?.hsn  ?? '',
      segment:       picked?.segment ?? '',
      // An overseas supplier charges no GST (the server saves 0).
      gstPercentage: pricing ? '0' : picked?.gstPercentage ?? d.gstPercentage,
    }));
  };

  const saveMapping = async () => {
    if (!mapDraft.productId)      { toast.error('Missing field', 'Pick a Product Name'); return; }
    if (!mapDraft.purchasePrice)  { toast.error('Missing field', 'Enter a Purchase Price'); return; }
    setSaving(true);
    try {
      /* One row at a time: add = POST, edit = PATCH (the product is locked; price / batch change). The server
         takes GST from the product and, for an international supplier, the currency and rate from its masters. */
      const body = { purchase_price: Number(mapDraft.purchasePrice || 0), batch_serial_lot: mapDraft.batchSerialLot || null };
      if (mapEditingId) await api.patch(`/vendors/${props.vendorId}/product-mappings/${mapEditingId}`, body);
      else await api.post(`/vendors/${props.vendorId}/product-mappings`, { product_id: Number(mapDraft.productId), ...body });
      setProductOpts([]);
      setMapOpen(false);
      const wasEditing = mapEditingId !== null;
      setMapEditingId(null);
      await loadMappings();
      props.onChanged?.();
      toast.success(
        wasEditing ? 'Mapping updated' : 'Product mapped',
        wasEditing
          ? `${mapDraft.productName || 'Product'} has been updated for ${props.code}.`
          : `${mapDraft.productName || 'Product'} is now linked to ${props.code}.`,
      );
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not save the product mapping';
      toast.error('Save failed', msg);
    } finally { setSaving(false); }
  };

  /* Unmap (the Figma's Delete): DELETE this one row. The server refuses (422, its message is shown) when the
     product is on one of this supplier's Purchase Orders. */
  const unmapProduct = async (row: ProductMappingRow) => {
    const ok = await confirm({
      title: 'Unmap this product?',
      message: `${row.productName} will no longer be linked to ${props.code}.`,
      confirmLabel: 'Unmap',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setSaving(true);
    try {
      await api.delete(`/vendors/${props.vendorId}/product-mappings/${row.id}`);
      setProductOpts([]);
      await loadMappings();
      props.onChanged?.();
      toast.success('Product unmapped', `${row.productName} is no longer linked to ${props.code}.`);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not unmap the product';
      toast.error('Unmap failed', msg);
    } finally { setSaving(false); }
  };

  const card = (
    <MapCard
      icon={MAP_ICO.tag}
      title="Mapped Products"
      count={rows?.length ?? 0}
      sub="Material / Goods this supplier can supply"
      search={paging.search}
      onSearch={paging.setSearch}
      placeholder="Search product, code, HSN or segment…"
      action={<MasterPopupAction onClick={openMapForm} disabled={saving}>{MAP_ICO.plus}Map Product</MasterPopupAction>}
    >
      {rows === null ? (
        <MasterPopupTableBox><ShimmerTable rows={5} cols={9} /></MasterPopupTableBox>
      ) : (
        <MappedProductsListCard
          paging={paging}
          onEdit={openEditForm}
          onUnmap={row => { void unmapProduct(row); }}
          busy={saving}
          empty={failed
            ? 'Could not load the mapped products. Close and try again.'
            : rows.length === 0 ? <>Use <em>Map Product</em> to link the <em>Material / Goods</em> this supplier can supply, with price &amp; GST.</> : null}
        />
      )}
    </MapCard>
  );

  return (
    <>
    {props.inline ? card : (
      <MapPopupFrame
        title={`Map Products · ${props.code}`}
        sub={`${props.name} — link products this supplier can supply.`}
        icon={MAP_ICO.tag}
        busy={saving}
        onClose={() => props.onClose?.()}
        footerStart={<MapChangesNote code={props.code} />}
      >
        {card}
      </MapPopupFrame>
    )}

    {newProductOpen && (
      <Suspense fallback={null}>
        <style>{'.apm-backdrop{z-index:1120;}.apm-sup-overlay:not(.sup-map-ov){z-index:1125;}.apm-gst-overlay{z-index:1180;}'}</style>
        <AddProductModal
          productId={newProductId}
          hideSupplierMapping
          onClose={() => { setNewProductOpen(false); setNewProductId(null); }}
          onSaved={(productId, finalised) => {
            if (!finalised) { setNewProductId(productId); return; }
            setNewProductOpen(false);
            setNewProductId(null);
            void reloadProductOpts(productId);
          }}
        />
      </Suspense>
    )}

    {mapOpen && (
      <AddProductMappingPopup
        supplierName={props.name}
        optsLoaded
        draft={mapDraft}
        setDraft={setMapDraft}
        productOpts={mappableOpts}
        pricing={pricing}
        onProductChange={onMapProductChange}
        recompute={recomputeMappingTotals}
        editing={mapEditingId !== null}
        onAddProduct={mapEditingId === null ? () => setNewProductOpen(true) : undefined}
        addingProduct={newProductBusy}
        onClose={() => { setMapOpen(false); setMapEditingId(null); }}
        onSave={saveMapping}
      />
    )}
    </>
  );
}

/** A supplier with both a goods type and a service type (Figma slMapOpen, both books): one Map popup
    with the Mapped Products card and the Mapped Services card, each saving on its own as in its own popup. */
export function MappedProductsServicesPopup(props: {
  vendorId: number;
  code: string;
  name: string;
  segments?: string[];
  bucket: ServiceBucket;
  international: boolean;
  onClose: () => void;
  onChanged?: () => void;
  /** The mapped products after every change (the wizard keeps its copy in step). */
  onProductRowsChange?: (rows: ProductMappingRow[]) => void;
}) {
  return (
    <MapPopupFrame
      title={`Map Products & Services · ${props.code}`}
      sub={`${props.name} — link products and services this supplier can supply.`}
      icon={SVC_ICONS.mapUser}
      onClose={props.onClose}
      footerStart={<MapChangesNote code={props.code} />}
    >
      <div className="sup-map-both">
        <MappedProductsViewPopup inline vendorId={props.vendorId} code={props.code} name={props.name}
          segments={props.segments} onChanged={props.onChanged} onRowsChange={props.onProductRowsChange} />
        <MappedServicesPopup inline vendorId={props.vendorId} bucket={props.bucket} international={props.international}
          code={props.code} name={props.name} onChanged={props.onChanged} />
      </div>
    </MapPopupFrame>
  );
}

/** A read-only list about one supplier (Figma slListModal: Supplier Types, Supplier Segments) on the
    Map popup frame: one card with a count and a table, "Read-only" note, Close. */
/** Read-only "+N" list (Supplier Types / Segments) from the Supplier list and the View popup: the Master
 *  Kit popup and table (as the Customer list's "+N" popups). The table keeps .sup-info-tbl so the supplier
 *  type pills keep their colours. */
export function SupplierInfoPopup(props: {
  title: string;
  sub: string;
  icon: 'tag' | 'layers';
  cardTitle: string;
  head: string[];
  rows: ReactNode[][];
  /** Text columns left-aligned (all but Sr. No) - the Supplier Types / Segments lists. */
  alignLeft?: boolean;
  onClose: () => void;
}) {
  const icon = props.icon === 'tag' ? MAP_ICO.tag : MAP_ICO.layers;
  return (
    <MasterPopup size="narrow" width={760} icon={icon} title={props.title} sub={props.sub} onClose={props.onClose}
      footerStart={<MasterPopupNote icon={MAP_ICO.info}>Read-only · edit from Edit Supplier</MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={props.onClose}>Close</MasterPopupButton>}>
      <MasterPopupCard icon={icon} title={props.cardTitle} count={props.rows.length}>
        <div className="sup-info-tbl">
          <MasterPopupTable alignLeft={props.alignLeft} maxRows={5} head={props.head} rows={props.rows} />
        </div>
      </MasterPopupCard>
    </MasterPopup>
  );
}

/** The wizard's popups (Due Diligence / Owner KYC / Trade Licence / Bank / GST / Upload Document) on the
    shared Figma form frame (MapFormFrame): teal header, section cards, "Fields marked * are required",
    Cancel + Save. */
function PopupShell(props: {
  title: string;
  icon: string | ReactNode;
  subtitle?: ReactNode;
  saveLabel?: string;
  footNote?: ReactNode;
  onClose: () => void;
  onSave: () => void | Promise<void>;
  children: ReactNode;
}) {
  return (
    <MapFormFrame
      wide
      title={props.title}
      sub={props.subtitle}
      icon={typeof props.icon === 'string' ? <i className={props.icon} aria-hidden /> : props.icon}
      saveLabel={props.saveLabel ?? 'Save'}
      note={props.footNote ?? FORM_NOTE.required}
      onClose={props.onClose}
      onSave={props.onSave}
    >
      {props.children}
    </MapFormFrame>
  );
}

type DdAddPopupDraft = { documentName: string; issuingAuthority: string; expiry: string; mandatory: boolean; file: File | null; fileName: string; existingPath?: string };

const VENDOR_KYC_SQL_RE = /(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/gi;

type SanitizeResult = { cleaned: string; error?: string };

const stripXssAndSql = (raw: string): { cleaned: string; afterAngles: string; afterSql: string } => {
  const afterAngles = raw.replace(/[<>]/g, '');
  const afterSql = afterAngles.replace(VENDOR_KYC_SQL_RE, '');
  return { cleaned: afterSql, afterAngles, afterSql };
};

const VENDOR_NAME_INVALID_RE = /[^A-Za-z0-9\s\-.,()&/'%]/g;
const sanitizeKycName = (raw: string, maxLen = 120): SanitizeResult => {
  const { cleaned: stripped, afterAngles, afterSql } = stripXssAndSql(raw);
  let cleaned = stripped.replace(VENDOR_NAME_INVALID_RE, '');
  if (cleaned.length > maxLen) cleaned = cleaned.slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  let error: string;
  if (afterAngles !== raw)          error = 'HTML characters (< or >) are not allowed';
  else if (afterSql !== afterAngles) error = 'SQL-like patterns are not allowed';
  else                              error = "Use letters, numbers, spaces, and . , - ( ) & / ' % only";
  return { cleaned, error };
};

const VENDOR_ID_INVALID_RE = /[^A-Za-z0-9\-/]/g;
const sanitizeKycId = (raw: string, maxLen = 40): SanitizeResult => {
  const { cleaned: stripped, afterAngles, afterSql } = stripXssAndSql(raw);
  let cleaned = stripped.replace(VENDOR_ID_INVALID_RE, '');
  if (cleaned.length > maxLen) cleaned = cleaned.slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  let error: string;
  if (afterAngles !== raw)          error = 'HTML characters (< or >) are not allowed';
  else if (afterSql !== afterAngles) error = 'SQL-like patterns are not allowed';
  else                              error = 'Only letters, digits, hyphens and slashes are allowed';
  return { cleaned, error };
};

const VENDOR_ALPHA_INVALID_RE = /[^A-Za-z\s.,'-]/g;
const sanitizeKycAlpha = (raw: string, maxLen = 60): SanitizeResult => {
  const cleaned = raw.replace(VENDOR_ALPHA_INVALID_RE, '').slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  return { cleaned, error: 'Only alphabetic characters are allowed' };
};

const VENDOR_ALPHANUM_INVALID_RE = /[^A-Za-z0-9\s.,'-]/g;
const sanitizeKycAlphaNum = (raw: string, maxLen = 60): SanitizeResult => {
  const cleaned = raw.replace(VENDOR_ALPHANUM_INVALID_RE, '').slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  return { cleaned, error: 'Only letters and numbers are allowed' };
};

const VENDOR_DESIGNATION_INVALID_RE = /[^A-Za-z\s.,'/-]/g;
const sanitizeKycDesignation = (raw: string, maxLen = 60): SanitizeResult => {
  const cleaned = raw.replace(VENDOR_DESIGNATION_INVALID_RE, '').slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  return { cleaned, error: 'Only letters, spaces, and . , - / are allowed' };
};

const VENDOR_ADDRESS_INVALID_RE = /[^A-Za-z0-9\s\-.,()&/'#%]/g;
const sanitizeKycAddress = (raw: string, maxLen = 200): SanitizeResult => {
  const { cleaned: stripped, afterAngles, afterSql } = stripXssAndSql(raw);
  let cleaned = stripped.replace(VENDOR_ADDRESS_INVALID_RE, '');
  if (cleaned.length > maxLen) cleaned = cleaned.slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  let error: string;
  if (afterAngles !== raw)          error = 'HTML characters (< or >) are not allowed';
  else if (afterSql !== afterAngles) error = 'SQL-like patterns are not allowed';
  else                              error = "Use letters, numbers, spaces, and . , - ( ) & / ' # % only";
  return { cleaned, error };
};

const VENDOR_EXPIRY_INVALID_RE = /[^0-9NA/]/gi;
const sanitizeKycExpiry = (raw: string): SanitizeResult => {
  let cleaned = raw.replace(VENDOR_EXPIRY_INVALID_RE, '');
  if (cleaned.length > 7) cleaned = cleaned.slice(0, 7);
  if (cleaned === raw) return { cleaned };
  return { cleaned, error: 'Enter MM/YYYY (e.g. 12/2026) or N/A' };
};

const sanitizeDdDocName = (raw: string) => sanitizeKycName(raw, 120);
const DD_DOC_NAME_MAX = 120;

function DdAddPopup(props: {
  nextCodePreview: string;
  draft: DdAddPopupDraft;
  setDraft: Setter<DdAddPopupDraft>;
  onClose: () => void;
  onSave: () => void;
}) {
  const { draft, setDraft, onClose, onSave, nextCodePreview } = props;
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ documentName?: string; issuingAuthority?: string; expiry?: string }>({});
  const handleDocNameChange = (raw: string) => {
    const { cleaned, error } = sanitizeDdDocName(raw);
    setDraft({ ...draft, documentName: cleaned });
    setErrors(prev => ({ ...prev, documentName: error }));
  };
  const handleAuthorityChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 120);
    setDraft({ ...draft, issuingAuthority: cleaned });
    setErrors(prev => ({ ...prev, issuingAuthority: error }));
  };
  const handleExpiryChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycExpiry(raw);
    setDraft({ ...draft, expiry: cleaned });
    setErrors(prev => ({ ...prev, expiry: error }));
  };
  return (
    <PopupShell title="Add Due Diligence Document" icon="ri-file-text-line" saveLabel="Save Document" onClose={onClose} onSave={onSave}>
      <div className="avm-grid-2">
        <Field label="Auto Code">
          <MasterInput readOnlyLook className="svw-code-input" value={nextCodePreview} />
        </Field>
        <Field label="DD Document Name" required error={errors.documentName}>
          <MasterInput
            placeholder="e.g. Memorandum of Association"
            value={draft.documentName}
            maxLength={DD_DOC_NAME_MAX}
            onChange={e => handleDocNameChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-2">
        <Field label="Issuing Authority" required error={errors.issuingAuthority}>
          <MasterInput
            placeholder="e.g. Registrar of Companies (ROC)"
            value={draft.issuingAuthority}
            maxLength={120}
            onChange={e => handleAuthorityChange(e.target.value)}
          />
        </Field>
        <Field label="Expiry" error={errors.expiry}>
          <MasterInput
            placeholder="MM/YYYY or N/A"
            value={draft.expiry}
            maxLength={7}
            onChange={e => handleExpiryChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-2">
        <Field label="Status">
          <SelectInput value={draft.mandatory ? 'Mandatory' : 'Optional'} onChange={v => set('mandatory', v === 'Mandatory')} options={['Mandatory', 'Optional']} />
        </Field>
        <Field label="Upload Document">
          <MasterFile
            file={draft.file}
            existingPath={draft.existingPath}
            onPick={f => setDraft({ ...draft, file: f, fileName: f?.name ?? '', existingPath: f ? undefined : draft.existingPath })}
            placeholder="Upload DD document (JPG / PNG / PDF, max 2 MB)"
            imagesPdfOnly
          />
        </Field>
      </div>
    </PopupShell>
  );
}

type OwnerKycAddPopupDraft = { documentName: string; issuingAuthority: string; documentNumber: string; issueDate: string; expiry: string; status: 'Active' | 'Inactive'; file: File | null; fileName: string; existingPath?: string };
function OwnerKycAddPopup(props: {
  nextCodePreview: string;
  draft: OwnerKycAddPopupDraft;
  setDraft: Setter<OwnerKycAddPopupDraft>;
  onClose: () => void;
  onSave: () => void;
}) {
  const { draft, setDraft, onClose, onSave, nextCodePreview } = props;
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ documentName?: string; issuingAuthority?: string; documentNumber?: string; expiry?: string }>({});
  const handleDocNameChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 120);
    setDraft({ ...draft, documentName: cleaned });
    setErrors(prev => ({ ...prev, documentName: error }));
  };
  const handleAuthorityChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 120);
    setDraft({ ...draft, issuingAuthority: cleaned });
    setErrors(prev => ({ ...prev, issuingAuthority: error }));
  };
  const handleDocNumberChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycId(raw, 40);
    setDraft({ ...draft, documentNumber: cleaned });
    setErrors(prev => ({ ...prev, documentNumber: error }));
  };
  const handleExpiryChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycExpiry(raw);
    setDraft({ ...draft, expiry: cleaned });
    setErrors(prev => ({ ...prev, expiry: error }));
  };
  return (
    <PopupShell title="Add Owner KYC Document" icon="ri-user-add-line" saveLabel="Save Document" subtitle="Upload an identity, address, or compliance document for the owner" onClose={onClose} onSave={onSave}>
      <div className="avm-grid-2">
        <Field label="Auto Code">
          <MasterInput readOnlyLook className="svw-code-input" value={nextCodePreview} />
        </Field>
        <Field label="KYC Document Name" required error={errors.documentName}>
          <MasterInput
            placeholder="e.g. PAN Card, Aadhaar Card, Passport"
            value={draft.documentName}
            maxLength={120}
            onChange={e => handleDocNameChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-2">
        <Field label="Issuing Authority" required error={errors.issuingAuthority}>
          <MasterInput
            placeholder="e.g. Income Tax Department"
            value={draft.issuingAuthority}
            maxLength={120}
            onChange={e => handleAuthorityChange(e.target.value)}
          />
        </Field>
        <Field label="Document Number" error={errors.documentNumber}>
          <MasterInput
            placeholder="e.g. AABCT1234F"
            value={draft.documentNumber}
            maxLength={40}
            onChange={e => handleDocNumberChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-3">
        <Field label="Issue Date">
          <MasterDateField
            value={draft.issueDate}
            onChange={(v) => set('issueDate', v)}
            placeholder="dd/mm/yyyy"
            maxDate={new Date().toISOString().slice(0, 10)}
          />
        </Field>
        <Field label="Expiry" error={errors.expiry}>
          <MasterInput
            placeholder="MM/YYYY or N/A"
            value={draft.expiry}
            maxLength={7}
            onChange={e => handleExpiryChange(e.target.value)}
          />
        </Field>
        <Field label="Status">
          <SelectInput value={draft.status} onChange={v => set('status', v as 'Active' | 'Inactive')} options={['Active', 'Inactive']} />
        </Field>
      </div>
      <Field label="Upload Document" required>
        <MasterFile
          file={draft.file}
          existingPath={draft.existingPath}
          onPick={f => setDraft({ ...draft, file: f, fileName: f?.name ?? '', existingPath: f ? undefined : draft.existingPath })}
          placeholder="Upload KYC document (JPG / PNG / PDF, max 2 MB)"
          imagesPdfOnly
        />
      </Field>
    </PopupShell>
  );
}

type TradeLicenseAddPopupDraft = { licenseType: string; licenseNumber: string; issuingAuthority: string; issueDate: string; expiryDate: string; file: File | null; fileName: string; existingPath?: string };
function TradeLicenseAddPopup(props: {
  draft: TradeLicenseAddPopupDraft;
  setDraft: Setter<TradeLicenseAddPopupDraft>;
  typeOpts: Array<{ value: string; label: string }>;
  onClose: () => void;
  onSave: () => void;
}) {
  const { draft, setDraft, onClose, onSave, typeOpts } = props;
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ licenseNumber?: string; issuingAuthority?: string }>({});
  const handleLicenseNumberChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycId(raw, 40);
    setDraft({ ...draft, licenseNumber: cleaned });
    setErrors(prev => ({ ...prev, licenseNumber: error }));
  };
  const handleAuthorityChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 120);
    setDraft({ ...draft, issuingAuthority: cleaned });
    setErrors(prev => ({ ...prev, issuingAuthority: error }));
  };
  return (
    <PopupShell title="Add Trade License" icon="ri-file-list-3-line" saveLabel="Save Licence" subtitle="Register a regulatory license, certification, or trade authorization" onClose={onClose} onSave={onSave}>
      <div className="avm-grid-2">
        <Field label="License Type" required>
          {typeOpts.length > 0
            ? <SelectInput value={draft.licenseType} onChange={v => set('licenseType', v)} placeholder="Select License Type" options={typeOpts} />
            : <MasterInput placeholder="e.g. FSSAI License" value={draft.licenseType} onChange={e => set('licenseType', e.target.value)} />}
        </Field>
        <Field label="License Number" required error={errors.licenseNumber}>
          <MasterInput
            placeholder="e.g. 10019011000123"
            value={draft.licenseNumber}
            maxLength={40}
            onChange={e => handleLicenseNumberChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-3">
        <Field label="Issuing Authority" required error={errors.issuingAuthority}>
          <MasterInput
            placeholder="e.g. FSSAI, Govt. of India"
            value={draft.issuingAuthority}
            maxLength={120}
            onChange={e => handleAuthorityChange(e.target.value)}
          />
        </Field>
        <Field label="Issue Date" required>
          <MasterDateField
            value={draft.issueDate}
            onChange={(v) => set('issueDate', v)}
            placeholder="dd/mm/yyyy"
            maxDate={new Date().toISOString().slice(0, 10)}
          />
        </Field>
        <Field label="Expiry Date" required>
          <MasterDateField
            value={draft.expiryDate}
            onChange={(v) => set('expiryDate', v)}
            placeholder="dd/mm/yyyy"
            minDate={new Date().toISOString().slice(0, 10)}
          />
        </Field>
      </div>
      <Field label="License Document" required>
        <MasterFile
          file={draft.file}
          existingPath={draft.existingPath}
          onPick={f => setDraft({ ...draft, file: f, fileName: f?.name ?? '', existingPath: f ? undefined : draft.existingPath })}
          placeholder="Upload License document (JPG / PNG / PDF, max 2 MB)"
          imagesPdfOnly
        />
      </Field>
    </PopupShell>
  );
}

type BankAddPopupDraft = { bankName: string; branchName: string; accountNumber: string; ifsc: string; branchAddress: string; chequeFile: File | null; chequeFileName: string; existingPath?: string; existingUrl?: string };
function BankAddPopup(props: {
  draft: BankAddPopupDraft;
  setDraft: Setter<BankAddPopupDraft>;
  onClose: () => void;
  /** Resolves with the server's field errors when it refused the save. */
  onSave: () => void | Promise<void | FieldErrs>;
  existingAccounts: string[];
  international?: boolean;
  isEdit?: boolean;
  supplierName?: string;
}) {
  const { draft, setDraft, onClose, onSave, existingAccounts, isEdit } = props;
  const intl = !!props.international;
  const proofLabel = intl ? 'Bank Letter / Account Confirmation' : 'Cancelled Cheque';
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ bankName?: string; branchName?: string; branchAddress?: string; accountNumber?: string; ifsc?: string; cheque?: string }>({});
  const handleSave = async () => {
    const e: typeof errors = {};
    if (!draft.bankName.trim())      e.bankName = 'Bank Name is required';
    if (!draft.branchName.trim())    e.branchName = 'Branch is required';
    if (!draft.accountNumber.trim()) e.accountNumber = 'Account Number is required';
    else { const accErr = validateAccountNumber(draft.accountNumber, 'Account Number', !!props.international); if (accErr) e.accountNumber = accErr; }
    const routingLabel = props.international ? 'SWIFT / BIC' : 'IFSC Code';
    if (!draft.ifsc.trim()) e.ifsc = `${routingLabel} is required`;
    else {
      const err = props.international ? validateSwift(draft.ifsc) : validateIfsc(draft.ifsc);
      if (err) e.ifsc = err;
    }
    if (!draft.chequeFile && !draft.existingPath) e.cheque = `${proofLabel} is required`;
    if (!e.accountNumber && existingAccounts.includes(draft.accountNumber.trim())) {
      e.accountNumber = 'This account number is already added for this supplier.';
    }
    if (Object.keys(e).length) { setErrors(prev => ({ ...prev, ...e })); return; }
    const serverErrs = await onSave();
    if (serverErrs && Object.keys(serverErrs).length) setErrors(prev => ({ ...prev, ...serverErrs }));
  };
  const handleBankNameChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 80);
    setDraft({ ...draft, bankName: cleaned });
    setErrors(prev => ({ ...prev, bankName: error }));
  };
  const handleBranchChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycAlphaNum(raw, 60);
    setDraft({ ...draft, branchName: cleaned });
    setErrors(prev => ({ ...prev, branchName: error }));
  };
  const handleBranchAddressChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycAddress(raw, 200);
    setDraft({ ...draft, branchAddress: cleaned });
    setErrors(prev => ({ ...prev, branchAddress: error }));
  };
  const acctMax = props.international ? 34 : 18;
  const handleAccountNumberChange = (raw: string) => {
    const cleaned = raw.replace(props.international ? /[^A-Za-z0-9]/g : /\D/g, '').slice(0, acctMax);
    setDraft({ ...draft, accountNumber: cleaned });
    setErrors(prev => ({
      ...prev,
      accountNumber: cleaned !== raw.slice(0, acctMax)
        ? (props.international ? 'Only letters and digits are allowed' : 'Only digits are allowed')
        : undefined,
    }));
  };
  const handleAccountNumberBlur = () => {
    const err = validateAccountNumber(draft.accountNumber, 'Account Number', !!props.international);
    if (err) setErrors(prev => ({ ...prev, accountNumber: err }));
  };
  /* Figma sfOpenBank: Bank Account Details, then Branch Address & Proof. */
  return (
    <PopupShell
      title={isEdit ? 'Edit Bank Details' : 'Add Bank Details'}
      icon={SVW_ICO.bank}
      subtitle={<>Bank account for payments to {props.supplierName ? <b>{props.supplierName}</b> : 'this supplier'} · {intl ? 'international (SWIFT)' : 'domestic (IFSC)'}</>}
      saveLabel="Save Bank Details"
      onClose={onClose}
      onSave={handleSave}
    >
      <SectionCard icon={SVW_ICO.bankSm} title="Bank Account Details"
        subtitle={intl ? 'Bank, branch, account number / IBAN and SWIFT / BIC' : 'Bank, branch, account number and IFSC'}>
        <div className="avm-grid-4">
          <Field label="Bank Name" required error={errors.bankName}>
            <MasterInput placeholder="Enter bank name" value={draft.bankName} maxLength={80} onChange={e => handleBankNameChange(e.target.value)} />
          </Field>
          <Field label="Branch" required error={errors.branchName}>
            <MasterInput placeholder="Enter branch" value={draft.branchName} maxLength={60} onChange={e => handleBranchChange(e.target.value)} />
          </Field>
          <Field label={intl ? 'Account No / IBAN' : 'Account Number'} required error={errors.accountNumber}>
            <MasterInput
              placeholder={intl ? 'e.g. AE07 0331 2345 6789 0123 456' : 'Enter account number'}
              inputMode={intl ? 'text' : 'numeric'}
              value={draft.accountNumber}
              onChange={e => handleAccountNumberChange(e.target.value)}
              onBlur={handleAccountNumberBlur}
            />
          </Field>
          <Field label={intl ? 'SWIFT / BIC Code' : 'IFSC Code'} required error={errors.ifsc}>
            <MasterInput
              placeholder={intl ? 'e.g. EBILAEAD' : 'e.g. HDFC0001234'}
              maxLength={11}
              value={draft.ifsc}
              onChange={e => { set('ifsc', e.target.value.toUpperCase()); setErrors(p => ({ ...p, ifsc: undefined })); }}
            />
          </Field>
        </div>
      </SectionCard>
      <SectionCard icon={SVW_ICO.pin} title="Branch Address & Proof"
        subtitle={intl ? 'Branch address and a bank letter / account confirmation as proof' : 'Branch address and a cancelled cheque as proof of account'}>
        <div className="avm-grid-2">
          <Field label="Branch Address" hint="Optional" error={errors.branchAddress}>
            <MasterInput placeholder="Enter branch address" value={draft.branchAddress} maxLength={200} onChange={e => handleBranchAddressChange(e.target.value)} />
          </Field>
          <Field label={proofLabel} required error={errors.cheque}>
            <UploadField
              file={draft.chequeFile}
              existingPath={draft.chequeFile ? undefined : draft.existingPath}
              existingUrl={draft.chequeFile ? undefined : draft.existingUrl}
              existingName={draft.chequeFile ? undefined : (draft.chequeFileName || undefined)}
              onPick={f => { setDraft({ ...draft, chequeFile: f, chequeFileName: f?.name ?? '', existingPath: undefined, existingUrl: undefined }); setErrors(p => ({ ...p, cheque: undefined })); }}
              prompt={intl ? 'Upload bank letter' : 'Upload cancelled cheque'}
              camera={{ title: `Take a photo of the ${intl ? 'bank letter' : 'cancelled cheque'}`, subject: intl ? 'bank letter' : 'cancelled cheque', namePrefix: intl ? 'bank-letter' : 'cancelled-cheque' }}
            />
          </Field>
        </div>
      </SectionCard>
    </PopupShell>
  );
}

type GstScrutinyAddPopupDraft = { gstNumber: string; status: GstStatus; lastFilingDate: string; prevNonGst2aInvoice: string; redFlags: string };
function GstScrutinyAddPopup(props: {
  draft: GstScrutinyAddPopupDraft;
  setDraft: Setter<GstScrutinyAddPopupDraft>;
  onClose: () => void;
  /** Resolves with the server's field errors when it refused the save. */
  onSave: () => void | Promise<void | FieldErrs>;
  supplierName?: string;
  /** Editing a saved scrutiny row. */
  isEdit?: boolean;
}) {
  const { draft, setDraft, onClose, onSave } = props;
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ gstNumber?: string; prevNonGst2aInvoice?: string; redFlags?: string; lastFilingDate?: string }>({});
  const handlePrevInvoiceChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycId(raw, 50);
    set('prevNonGst2aInvoice', cleaned);
    setErrors(prev => ({ ...prev, prevNonGst2aInvoice: error }));
  };
  const handleRedFlagsChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycAddress(raw, 300);
    set('redFlags', cleaned);
    setErrors(prev => ({ ...prev, redFlags: error }));
  };
  const handleSave = async () => {
    const e: typeof errors = {};
    if (!draft.gstNumber.trim()) {
      e.gstNumber = 'GST Number is required';
    } else {
      const gstErr = validateGstin(draft.gstNumber);
      if (gstErr) e.gstNumber = gstErr;
    }
    if (!draft.lastFilingDate)    e.lastFilingDate = 'GST Last Filing Date is required';
    if (Object.keys(e).length) { setErrors(prev => ({ ...prev, ...e })); return; }
    const serverErrs = await onSave();
    if (serverErrs && Object.keys(serverErrs).length) setErrors(prev => ({ ...prev, ...serverErrs }));
  };
  /* Figma sfOpenGst: GST Scrutiny Details, then Remarks & Red Flags. The GSTIN comes from Stage 1. */
  return (
    <PopupShell
      title={props.isEdit ? 'Edit GST Scrutiny' : 'Add GST Scrutiny'}
      icon={SVW_ICO.docSearch}
      subtitle={<>{props.isEdit ? 'Update' : 'Record'} the GST check for {props.supplierName ? <b>{props.supplierName}</b> : 'this supplier'}</>}
      saveLabel={props.isEdit ? 'Update GST Scrutiny' : 'Save GST Scrutiny'}
      onClose={onClose}
      onSave={handleSave}
    >
      <SectionCard icon={SVW_ICO.docSearchSm} title="GST Scrutiny Details" subtitle="GSTIN, current status and the last return filing date">
        <div className="avm-grid-3">
          <Field label="GST Number" required error={errors.gstNumber}>
            {auto(draft.gstNumber, '—', "Comes from the supplier's GST Number on Stage 1 — change it there")}
          </Field>
          <Field label="GST Status" required>
            <SelectInput value={draft.status} onChange={v => set('status', toGstStatus(v))} placeholder="Select GST status" options={GST_STATUSES} />
          </Field>
          <Field label="GST Last Filing Date" required error={errors.lastFilingDate}>
            <MasterDateField
              value={draft.lastFilingDate}
              onChange={(v) => { set('lastFilingDate', v); setErrors(p => ({ ...p, lastFilingDate: undefined })); }}
              placeholder="dd/mm/yyyy"
              maxDate={new Date().toISOString().slice(0, 10)}
            />
          </Field>
        </div>
      </SectionCard>
      <SectionCard icon={SVW_ICO.flag} title="Remarks & Red Flags" subtitle="Invoice mismatches and anything that needs attention">
        <div className="avm-grid-2">
          <Field label="Previous Non-GST 2A Reflected Invoice" hint="Optional" error={errors.prevNonGst2aInvoice}>
            <MasterInput placeholder="Enter invoice reference" value={draft.prevNonGst2aInvoice} maxLength={50} onChange={e => handlePrevInvoiceChange(e.target.value)} />
          </Field>
          <Field label="Red Flags" hint="Optional" error={errors.redFlags}>
            <MasterInput placeholder="Enter red flags" value={draft.redFlags} maxLength={300} onChange={e => handleRedFlagsChange(e.target.value)} />
          </Field>
        </div>
      </SectionCard>
    </PopupShell>
  );
}

/* Map Product - Product Name picker (Figma sfPmToggle / sfPmItem): a search box and rich product rows
   (image, name, generic name, code · HSN · GST · segment, status). MasterSelect can only draw a code +
   label + badges, so this one form has its own small picker; the panel is portalled and placed
   below (or above) the field like MasterSelect's. */
const PICK_MAX_H = 380;
const pickCode = (o: ProductMappingOpt) => formatProductCode(o.code) || o.code;

/** A picker's portalled panel: placed below the trigger (above when there is no room), kept in place on
    resize, closed by scrolling the form, an outside click or Escape. Shared by ProductPicker, SegmentPicker
    and SupplierTypeSelect. */
function usePickerPanel(maxH: number, minWidth = 0) {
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
function ServicePicker(props: {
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

function ProductPicker(props: {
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
              /* The server refuses to map a product without a GST rate (422), so it can't be picked here. */
              const noGst = o.gstPercentage === '' && o.value !== props.value;
              return (
              <button key={o.value} type="button" role="option" aria-selected={o.value === props.value} aria-disabled={noGst || undefined}
                title={noGst ? `${o.name} has no GST rate - set a GST % on the product first` : undefined}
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
   Clear / Done at the foot. The trigger shows the first two picks as tags and "+N" for the rest. */
type SegmentPickOpt = { value: string; label: string; code?: string; reg?: string };
const SEG_PANEL_MAX_H = 340;
const SEG_PANEL_MIN_W = 420;
const SEG_TAGS_SHOWN = 2;
const isHighReg = (reg?: string) => (reg ?? '').toLowerCase().startsWith('high');

function SegmentPicker(props: {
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
  const blocked = useMemo(() => new Set(props.disabledValues ?? []), [props.disabledValues]);
  const chosen = useMemo(() => {
    const byValue = new Map(props.options.map(o => [o.value, o]));
    return props.value.map(v => byValue.get(v)).filter((o): o is SegmentPickOpt => !!o);
  }, [props.options, props.value]);

  const s = q.trim().toLowerCase();
  const list = useMemo(
    () => (s ? props.options.filter(o => `${o.code ?? ''} ${o.label}`.toLowerCase().includes(s)) : props.options),
    [props.options, s]);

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
                    title={off && props.disabledHint ? `${o.label} — ${props.disabledHint}` : undefined}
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

function AddProductMappingPopup(props: {
  draft: ProductMappingDraft;
  setDraft: Setter<ProductMappingDraft>;
  productOpts: ProductMappingOpt[];
  onProductChange: (productIdStr: string) => void;
  recompute: (d: ProductMappingDraft) => ProductMappingDraft;
  onClose: () => void;
  onSave: () => void | Promise<void>;
  onAddProduct?: () => void;
  addingProduct?: boolean;
  optsLoaded?: boolean;
  editing?: boolean;
  /** Shown in the subtitle ("…for <supplier>"). */
  supplierName?: string;
  /** An international supplier: priced in its currency, no GST (as the server saves it). */
  pricing?: MappingPricing | null;
}) {
  const { draft, setDraft, productOpts, onProductChange, recompute, onClose, onSave, pricing } = props;
  const cur = pricing ? pricing.currency : '₹';
  const totalNum = parseFloat(draft.totalAmount);
  const inrNote = pricing?.rate && Number.isFinite(totalNum) ? ` · ≈ ${inrAmt(totalNum * pricing.rate)}` : '';
  /* Figma sfOpenProductForm: Product Details (name, then code / HSN / segment) and Pricing & GST (4 across). */
  return (
    <MapFormFrame
      title={props.editing ? 'Edit Mapped Product' : 'Map Product'}
      sub={<>Link a product with purchase price &amp; GST for {props.supplierName ? <b>{props.supplierName}</b> : 'this supplier'}</>}
      icon={MAP_ICO.box}
      saveLabel={props.editing ? 'Save Changes' : 'Save Product'}
      onClose={onClose}
      onSave={onSave}
    >
      <MapSection icon={MAP_ICO.box} title="Product Details" note="Pick a product — code, HSN / SAC, segment and GST fill in automatically">
        <div className="avm-grid-3">
          <div className="sup-map-span">
            <Field label="Product Name" required addNew={!!props.onAddProduct && !props.editing} addLoading={props.addingProduct} onAdd={props.onAddProduct}>
              <ProductPicker
                value={draft.productId}
                onChange={onProductChange}
                placeholder={props.optsLoaded ? 'Select Product Name' : 'Loading products…'}
                options={productOpts}
                disabled={props.editing || !props.optsLoaded}
                emptyText="No product in this supplier’s segments — use + to create one."
              />
            </Field>
          </div>
          <Field label="Product Code">{auto(formatProductCode(draft.productCode) || draft.productCode, 'Auto-fills from product')}</Field>
          <Field label="HSN / SAC Code">{auto(draft.hsnSacCode, 'Auto-fills from product')}</Field>
          <Field label="Segment">{auto(draft.segment, 'Auto-fills from product')}</Field>
        </div>
      </MapSection>
      <MapSection icon={MAP_ICO.rupee} title="Pricing & GST" note={pricing
        ? `Price in ${pricing.currency} — no GST from an overseas supplier${pricing.rate ? ` · 1 ${pricing.currency} = ${inrAmt(pricing.rate)}` : ''}${inrNote}`
        : 'Enter the purchase price — GST amount and total are calculated'}>
        <div className="avm-grid-4">
          <Field label={`Purchase Price (${cur})`} required>
            <div className={`avm-rs${cur.length > 1 ? ' is-code' : ''}`}>
              <span className="avm-rs-sym" aria-hidden>{cur}</span>
              <MasterInput type="number" min="0" step="0.01" placeholder="Enter purchase price" value={draft.purchasePrice} onChange={e => setDraft(recompute({ ...draft, purchasePrice: e.target.value }))} />
            </div>
          </Field>
          <Field label="GST %">
            {pricing
              ? auto('Not charged', '', 'An overseas supplier charges no GST')
              : auto(draft.gstPercentage ? `${draft.gstPercentage}%` : '', 'From product', "GST % comes from the product's Sales Config — not editable here")}
          </Field>
          <Field label={`GST Amount (${cur})`}>{auto(draft.gstAmount, 'Auto-computed')}</Field>
          <Field label={`Total Amount (${cur})`}>{auto(draft.totalAmount, 'Auto-computed')}</Field>
        </div>
      </MapSection>
    </MapFormFrame>
  );
}

