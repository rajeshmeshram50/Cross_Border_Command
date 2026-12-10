import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  MasterPopupButton, MasterPopupNote,
  MasterPopupHeader, MasterPopupHeadButton, MasterPopupFooter, MasterRequiredMark,
  MasterInput, MasterFieldNote,
  MasterPopupTableBox, MasterPopupEmpty, MasterTable,
  MkSr, MkEntity, MkClip, MkDash, MkLine, MkPill, MkActions, MkAction,
} from '../../../../components/master-kit';
import { SEG_TAG_DARK, segmentLabel } from '../../../../components/ui/SegmentBadge';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import Tooltip from '../../../../components/ui/Tooltip';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { useRuledSegments, type SegDocType } from '../../../../hooks/useRuledSegments';
import type { SegmentForm } from '../../../clm/compliance/ClmSegmentPage';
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
import { serviceBucketOf } from './serviceMapping';
import { lazyPage } from '../../../../utils/lazyPage';
import {
  AddProductModal, Field, MAP_ICO, MAP_ROW_ICO, SelectInput,
  productPickExtras, recomputeMappingTotals, squashType,
  type ProductMappingOpt, type ProductMappingRow, type ProductPickFields,
} from './supplier-map-kit';
import {
  AddProductMappingPopup, MappedProductsServicesPopup, MappedProductsViewPopup, MappedServicesPopup,
} from './SupplierMapPopups';
import { type FieldErrs, FileChip, fmtDMY, SectionCard, SVW_ICO, WIZARD_TABLE_ROWS } from './supplier-wizard-ui';
import {
  BankAddPopup, type BankRow, BankTable, DdAddPopup, DdTable,
  type DueDiligenceRow, GstScrutinyAddPopup, type GstScrutinyRow, GstScrutinyTable, OwnerKycAddPopup,
  type OwnerKycRow, OwnerKycTable, sanitizeKycAddress, sanitizeKycAlpha,
  type SanitizeResult, toGstStatus, TradeLicenseAddPopup, type TradeLicenseRow, TradeLicenseTable,
} from './SupplierKyc';
import {
  CityField, ContactAddPopup, initialsOf, LockField, type PrimaryContactInput, ProductMappingTable,
  SegmentPicker, Step1ContactSkeleton, Step1IdentitySkeleton, SUPPLIER_TYPE_OPTS, SupplierTypeSelect,
  validateContactNumber, WizardStage,
} from './supplier-wizard-fields';
import { SupplierSegmentRefTable, validateVendorUpload } from './SupplierSegmentDocs';
/* The map popups, the segment upload popup and the KYC / mapping types live in their own files;
   re-exported here so every existing import of them (Supplier list, View drawer, Purchase History,
   Evidence Vault) keeps loading this module and its CSS. */
export { SegmentRefUploadPopup } from './SupplierSegmentDocs';
export { MappedServicesPopup, MapCard, MappedProductsViewPopup, MappedProductsServicesPopup, SupplierInfoPopup } from './SupplierMapPopups';
export type { ProductMappingRow, ProductMappingDraft, ProductMappingOpt } from './supplier-map-kit';
export type { DueDiligenceRow, OwnerKycRow, TradeLicenseRow, BankRow, GstStatus, GstScrutinyRow } from './SupplierKyc';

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
/* GET /vendors/{id}/gst-scrutiny meta: is the latest scrutiny inside the 3-month window? */
type GstScrutinyMeta = { is_fresh?: boolean; freshness_note?: string | null; count?: number };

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

type StepKey = 1 | 2 | 3;
type IdTab = 'identification' | 'address';
export type KycTab = 'company' | 'owner' | 'license' | 'bank' | 'gst';

const KYC_TAB_ORDER: KycTab[] = ['company', 'owner', 'license', 'bank', 'gst'];


const SEED_DD: DueDiligenceRow[] = [];

const SEED_TRADE_LICENSE: TradeLicenseRow[] = [];

/** A failed API call as the wizard reads it: HTTP status, the server's message and field errors, and
    the 409 "documents are uploaded against a segment you removed" details. */
type ApiError = {
  response?: {
    status?: number;
    data?: {
      message?: string;
      errors?: Record<string, string[]>;
      requires_doc_confirmation?: boolean;
      orphan_documents?: Array<{ name: string; category?: string }>;
    };
  };
};

/** A segment reference document already uploaded for the supplier (GET /vendors/{id} segment_uploads). */
type SegUploadRef = {
  category: string;
  doc_code?: string | null;
  attachment_url?: string | null;
  attachment_name?: string | null;
  expiry_date?: string | null;
  issue_date?: string | null;
};

const canonicalSupplierType = (name: string) =>
  SUPPLIER_TYPE_OPTS.find(o => o.value === name || squashType(o.value) === squashType(name))?.value ?? name;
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
  'address.country_id': 'country', 'address.state_id': 'state', 'address.city': 'city', 'address.pincode': 'pincode', 'address.google_location': 'googleLocation',
  'primary_address.pincode': 'pincode',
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

  const [bundledSegUploads, setBundledSegUploads] = useState<SegUploadRef[] | null>(null);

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
    } catch (err) {
      const e = err as ApiError;
      const status = e?.response?.status;
      const body   = e?.response?.data;
      const detail = body?.errors
        ? Object.values(body.errors).flat()[0]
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
  /* Supplier Types with a mapped service on this supplier: they cannot be unticked until those services are unmapped. */
  const [serviceLockedTypes, setServiceLockedTypes] = useState<Record<string, { name: string; services: string[] }>>({});
  // The picker's hover / toast text per locked type. The server keys the list by type id, the picker
  // holds type names, so it is re-keyed by the type's name.
  const heldTypeHints = useMemo(() => Object.fromEntries(Object.values(serviceLockedTypes).map(t =>
    [canonicalSupplierType(t.name), `${t.services.join(', ')} ${t.services.length === 1 ? 'is' : 'are'} mapped under ${t.name} — unmap ${t.services.length === 1 ? 'it' : 'them'} first`])), [serviceLockedTypes]);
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

  /* The master bundle carries only the GST state-code countries' states (India); any other
     country's states are read once, when that country is picked (or prefilled on edit). */
  const [extraStateRows, setExtraStateRows] = useState<Record<string, Array<{ id: string; name: string; country_id: string }>>>({});
  const statesAsked = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!country || countryOpts.length === 0) return;   // wait for the bundle: it may already hold this country
    if (stateRows.some(r => r.country_id === country) || statesAsked.current.has(country)) return;
    statesAsked.current.add(country);
    api.get<{ states?: Array<{ id: number | string; name?: string | null; country_id?: number | string | null }> }>(
      '/vendors/master-bundle/states', { params: { country_id: country } },
    )
      .then(r => {
        const rows = (r.data?.states ?? [])
          .map(s => ({ id: String(s.id), name: String(s.name ?? ''), country_id: String(s.country_id ?? '') }))
          .filter(s => s.name !== '');
        setExtraStateRows(prev => ({ ...prev, [country]: rows }));
      })
      .catch(() => { statesAsked.current.delete(country); });
  }, [country, stateRows, countryOpts.length]);

  const stateOpts = useMemo<Opt[]>(() => {
    const all = [...stateRows, ...Object.values(extraStateRows).flat()];
    const filtered = country
      ? all.filter(r => r.country_id === country)
      : all;
    return filtered
      .map(r => ({ value: r.id, label: r.name }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [stateRows, extraStateRows, country]);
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
  // India uses a 6-digit PIN Code; other countries a ZIP / postal code (letters, digits, space, hyphen).
  const pinLabel = isInternational ? 'ZIP Code' : 'PIN Code';
  const sanitizePin = (raw: string) => isInternational
    ? raw.toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 10)
    : raw.replace(/\D/g, '').slice(0, 6);
  const pinError = (raw: string) => {
    const v = raw.trim();
    if (!v) return '';
    if (!isInternational) return validatePincode(v, 'PIN Code');
    return /^[A-Z0-9][A-Z0-9 -]{1,8}[A-Z0-9]$/i.test(v) ? '' : 'ZIP Code must be 3–10 letters or digits';
  };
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
  /* The server's view of the scrutiny (is the latest one inside 3 months?), read on the GST tab and
     again after each add / edit / delete. */
  const [gstMeta, setGstMeta] = useState<GstScrutinyMeta | null>(null);
  const [gstTick, setGstTick] = useState(0);

  const [licenseTypeOpts, setLicenseTypeOpts] = useState<Opt[]>([]);

  const [tradeDocRows, setTradeDocRows] = useState<TradeDocRow[]>([]);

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
        toast.error('Load failed', 'Could not load the dropdown options. Please reopen the form.');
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
    /* Every segment's rules in one call (GET for-segments, at most 50 ids a call): only the segments not
       fetched yet are asked, and each answer is cached per segment like before. */
    type SegRules = Partial<Record<'kyc' | 'dd' | 'tl' | 'td' | 'qc', SegDocRow[]>>;
    const rulesKey = (id: number) => `rules:${id}:${supplierDocType}`;
    const segmentRules = () => {
      const missing = ids.filter(id => !segDocsCacheRef.current.has(rulesKey(id)));
      for (let i = 0; i < missing.length; i += 50) {
        const chunk = missing.slice(i, i + 50);
        const batch = api.get<{ data?: Record<string, SegRules> }>('/clm/segment-rules/for-segments', {
          params: { segment_ids: chunk.join(','), document_type: supplierDocType },
        }).then(r => r.data?.data ?? {});
        chunk.forEach(id => { cached(rulesKey(id), () => batch.then(d => d[String(id)] ?? {})).catch(() => {}); });
      }
      return Promise.all(ids.map(id => cached<SegRules>(rulesKey(id), () => Promise.resolve({})).catch((): SegRules => ({}))));
    };
    const timer = window.setTimeout(() => Promise.all([
      segmentRules(),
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
  }, [bundledSegUploads]);

  useEffect(() => {
    if (!vendorId || !mapsServices) { setMappedServices([]); return; }
    let live = true;
    api.get<{ data?: { service_code?: string | null; service_name?: string | null; status?: string | null }[] }>(`/vendors/${vendorId}/service-mappings`, { params: { status: 'active' } })
      .then(r => { if (live) setMappedServices((r.data?.data ?? []).filter(m => (m.status ?? 'active') === 'active').map(m => ({ code: m.service_code ?? '', name: m.service_name ?? '' }))); })
      .catch(() => { if (live) setMappedServices([]); })
      .finally(() => { if (live) setMappedServicesReady(true); });
    return () => { live = false; };
  }, [vendorId, mapsServices, servicesTick]);

  // Services mapped or unmapped during this edit change which Supplier Types are locked: re-read the
  // server's list (it is only part of the vendor detail) once the Map Services popup closes.
  useEffect(() => {
    if (!vendorId || servicesTick === 0) return;
    let live = true;
    api.get<{ data?: { locked_type_ids?: Record<string, { name: string; services: string[] }> | null } }>(`/vendors/${vendorId}`)
      .then(r => { const m = r.data?.data?.locked_type_ids; if (live) setServiceLockedTypes(m && typeof m === 'object' ? m : {}); })
      .catch(() => {});
    return () => { live = false; };
  }, [vendorId, servicesTick]);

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
      supplier_category?: string | null;
      /* Edit locks the server works out: segments / State / Supplier Type already in use on a deal, and
         which required documents each segment asks for vs. those already uploaded. */
      locked_segments?: Array<number | string> | null;
      locked_segment_reasons?: Record<string, string> | null;
      state_locked?: boolean | null;
      vendor_type_lock?: string | null;
      /* Supplier Types that serve a mapped service: type id -> its name and the service codes. */
      locked_type_ids?: Record<string, { name: string; services: string[] }> | null;
      segment_required_doc_keys?: Record<string, string[]> | null;
      uploaded_doc_keys?: string[] | null;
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
        type Detail = { data?: ApiVendor; segment_uploads?: { data?: SegUploadRef[] } };
        // The list starts this request on the Edit click; opened from elsewhere, fetch it here.
        const root = (await (takeVendorDetail<Detail>(initialVendorId)
          ?? api.get<Detail>(`/vendors/${initialVendorId}`).then(r => r.data))) ?? ({} as Detail);
        const v = root.data;
        if (!v) return;
        const refs: SegUploadRef[] = Array.isArray(root.segment_uploads?.data) ? root.segment_uploads!.data! : [];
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
          const raw = String(v.supplier_category ?? '').trim().toLowerCase();
          const hit = SUPPLIER_CATEGORY_OPTS.find(o => raw === o.value || raw.replace(/[\s-]+/g, '_').startsWith(o.value) || raw.startsWith(o.label.toLowerCase()));
          setSupplierCategory(hit?.value ?? 'general');
        }
        setVendorBehaviour(v.vendor_behaviour_name ?? '');
        const fromIds: string[] = Array.isArray(v.segment_ids)
          ? v.segment_ids.map(x => String(x)).filter(Boolean)
          : typeof v.segment_ids === 'string'
            ? v.segment_ids.split(',').map(s => s.trim()).filter(Boolean)
            : [];
        const segIds: string[] = fromIds.length ? fromIds : (v.segment_id ? [String(v.segment_id)] : []);
        setSegment(segIds);
        savedSegmentRef.current = segIds;
        setLockedSegments(Array.isArray(v.locked_segments) ? v.locked_segments.map(String) : []);
        setLockedSegmentReasons(v.locked_segment_reasons && typeof v.locked_segment_reasons === 'object' ? v.locked_segment_reasons : {});
        setStateLocked(!!v.state_locked);
        setTypeLock(v.vendor_type_lock ?? null);
        setServiceLockedTypes(v.locked_type_ids && typeof v.locked_type_ids === 'object' ? v.locked_type_ids : {});
        setSegReqKeys(v.segment_required_doc_keys && typeof v.segment_required_doc_keys === 'object' ? v.segment_required_doc_keys : {});
        setUploadedKeys(Array.isArray(v.uploaded_doc_keys) ? v.uploaded_doc_keys : []);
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
    designation: 'Designation', contactNo: 'Contact No', email: 'Email', pincode: 'PIN / ZIP Code',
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
          const stateName = labelFor(state, stateOpts);
          errs.gstNumber = stateName
            ? `GST Number must start with ${expected}, the state code of ${stateName}.`
            : `GST Number must start with the state code ${expected}.`;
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
    { const e = pinError(pincode); if (e) errs.pincode = e; }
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
      } catch (err) {
        const e = err as ApiError;
        const d = e?.response?.data;
        if (e?.response?.status === 409 && d?.requires_doc_confirmation) {
          const docs = d.orphan_documents ?? [];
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
    { const e = pinError(pincode); if (e) errs.pincode = e; }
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
    setGstDraft({ ...EMPTY_GST_DRAFT, gstNumber: gstNumber.trim().toUpperCase() });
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
      // GST scrutiny rows are added, never edited (a new check is a new row); Remove takes one out.
      const { data } = await api.post<{ data: ApiGstRow }>(`/vendors/${vendorId}/gst-scrutiny`, body);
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
      setGstRows(prev => [saved, ...prev].map(r => ({ ...r, gstNumber: gstNo })));
      setGstPopupOpen(false);
      setGstTick(n => n + 1);
      toast.success('GST scrutiny saved', g.gst_number ?? '');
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
    } catch {
      toast.error('Load failed', 'Could not load the product list.');
    }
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

  /* Deleting the first contact (the one saved with the address): the next contact takes its place.
     The API keeps one contact on the address, so the swap is: copy the next contact's business card
     (deleting a contact row also deletes its file), delete that row (its email must be free before it can
     move), then save it onto the address. If that save fails, the contact is added back. */
  const removeFirstContact = async () => {
    const next = extraContacts[0];
    if (!next || !vendorId) return;
    const ok = await confirm({
      title: 'Delete Contact Person?',
      message: `This contact person will be permanently deleted from this supplier. ${next.name} becomes the first contact. This action cannot be undone.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setSaving(true);
    try {
      let card: File | null = next.attachmentFile ?? null;
      const cardHref = next.attachmentUrl || (next.attachmentPath ? resolveFileUrl(next.attachmentPath) : '');
      if (!card && cardHref) {
        try {
          const res = await fetch(cardHref);
          if (!res.ok) throw new Error(String(res.status));
          const blob = await res.blob();
          card = new File([blob], next.attachmentName || 'business-card', { type: blob.type });
        } catch {
          toast.error('Delete failed', `Could not copy ${next.name}’s business card, so nothing was changed. Please try again.`);
          return;
        }
      }
      await api.delete(`/vendors/${vendorId}/contacts/${next.id}`);
      const moved = await saveContacts({
        outerSpinner: false,
        primary: { name: next.name, designation: next.designation, phone: next.phone, email: next.email, whatsapp: next.whatsapp, file: card },
      });
      if (moved) {
        setExtraContacts(prev => prev.filter(c => c.id !== next.id));
        return;
      }
      // Put the contact back as it was (new id; same details and card).
      const fd = new FormData();
      fd.append('contact_name', next.name);
      fd.append('designation', next.designation || '');
      fd.append('contact_no', next.phone || '');
      fd.append('email', next.email);
      fd.append('whatsapp_enabled', next.whatsapp ? '1' : '0');
      if (card) fd.append('attachment', card);
      const { data } = await api.post<{ data: ApiContactRow }>(`/vendors/${vendorId}/contacts`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const restored = mapApiContact(data.data);
      setExtraContacts(prev => prev.map(c => c.id === next.id ? restored : c));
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
  /* Loading skeleton as many rows as the tab already knows it holds, so it is the same size as the table it turns into. */
  const kycSkelRows = kycDocCount > 0 ? Math.min(kycDocCount, 6) : 4;

  /* The popup is as tall as its content and centred, so a step / tab change used to resize (and move)
     it in one frame. Its last height is kept, and on a change it grows or shrinks to the new one. */
  const modalRef = useRef<HTMLDivElement>(null);
  const lastHeightRef = useRef(0);
  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (!el.getAnimations().length) lastHeightRef.current = el.offsetHeight; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = modalRef.current, from = lastHeightRef.current;
    if (!el || !from) return;
    const to = el.offsetHeight;
    lastHeightRef.current = to;
    if (Math.abs(to - from) < 4 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.classList.add('is-resizing');
    el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 240, easing: 'cubic-bezier(.2, .8, .2, 1)' })
      .finished.catch(() => {}).finally(() => el.classList.remove('is-resizing'));
  }, [step, idTab, kycTab]);

  return createPortal((
    <div className="avm-backdrop">
      <div ref={modalRef} className="avm-modal" onClick={(e) => e.stopPropagation()} style={{ position: 'relative' }}>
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
          {(loadingEdit || mastersLoading) ? (
            <div className="avm-load-overlay avm-load-overlay-static" role="status" aria-live="polite" aria-label="Loading supplier form">
              <div style={{ width: '100%' }}>
                {/* First load only. Save & Next keeps the current view under the busy veil while saving,
                    then the next view shows its own skeleton, so only one skeleton is ever seen. */}
                {step === 1
                  ? (idTab === 'identification' ? <Step1IdentitySkeleton /> : <Step1ContactSkeleton />)
                  : <ShimmerTable rows={4} cols={6} />}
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
            /* The summary grid draws its lines as 1px gaps over the line colour, so a row that ends early
               would show a grey hole: the cell before the hole (a wide cell wraps to the next row, or the
               last row is short) stretches to the end of its row. */
            const fillLastRow = (fields: PrevField[]): PrevField[] => {
              const out = fields.map(f => ({ ...f }));
              const widen = (f: PrevField, by: number) => { f.span = Math.min(4, (f.span ?? 1) + by) as PrevField['span']; };
              let col = 0;
              out.forEach((f, i) => {
                const w = f.span ?? 1;
                if (col > 0 && col + w > 4) { widen(out[i - 1], 4 - col); col = 0; }
                col = (col + w) % 4;
              });
              if (col > 0 && out.length) widen(out[out.length - 1], 4 - col);
              return out;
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
                    { label: 'City',       value: city || '—' },
                    { label: pinLabel,     value: pincode || '—' },
                    { label: 'Google Location Link', value: googleLocation || '—', href: googleLocation || undefined, span: 3 },
                  ],
                },
                {
                  label: 'Contact Person Details', kind: 'grid', fields: [
                    { label: 'Contact Persons',     value: contacts.length ? `${contacts.length} added` : '—' },
                    { label: 'Contact Person',      value: contactName ? `${contactName}${designation ? ` · ${designation}` : ''}` : '—' },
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
                                {g.kind === 'grid' ? fillLastRow(g.fields).map((f, j) => {
                                  const empty = !f.node && (!f.value || f.value === '—');
                                  return (
                                    <div key={`${f.label}-${j}`} className={`apm-prev-sumcell${f.span === 4 ? ' is-full' : f.span && f.span > 1 ? ` is-span${f.span}` : ''}`}>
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
                          held={heldTypeHints}
                          onHeldClick={t => toast.warning('Cannot remove Supplier Type', `${heldTypeHints[t]}.`)}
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
                  <div className="avm-grid-4">
                    <Field label="Country" required error={fieldErrors.country}>
                      <LockField
                        locked={stateLocked || countryScopeLocked}
                        onLockClick={stateLocked ? lockToast : scopeLockToast}
                      >
                        <SelectInput
                          value={country}
                          onChange={(v) => { setCountry(v); setState(''); setStateCode(''); setPincode(''); clearFieldError('country'); clearFieldError('pincode'); }}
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
                    <Field label={pinLabel} error={fieldErrors.pincode}>
                      <MasterInput
                        placeholder={isInternational ? 'e.g. 10001 or SW1A 1AA' : 'e.g. 400001'}
                        value={pincode}
                        inputMode={isInternational ? 'text' : 'numeric'}
                        maxLength={isInternational ? 10 : 6}
                        onChange={e => { setPincode(sanitizePin(e.target.value)); clearFieldError('pincode'); }}
                      />
                    </Field>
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
                          <MasterTable<Row> rows={rows} rowKey={r => r.key} maxRows={WIZARD_TABLE_ROWS} empty="" columns={[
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
                            /* Any contact can be deleted; only the last one left is kept (a supplier needs one). */
                            { key: 'act', label: 'Action', width: 100, render: r => (
                              <MkActions>
                                <MkAction label="Edit" icon={MAP_ROW_ICO.edit}
                                  onClick={() => (r.isPrimary ? startEditPrimary() : r.contactId !== undefined && openContactEdit(r.contactId))} />
                                {rows.length === 1
                                  ? <MkAction soft locked label="At least one contact person is required" icon={MAP_ROW_ICO.bin}
                                      onClick={() => toast.info('Can’t remove this contact', 'A supplier needs at least one contact person.')} />
                                  : <MkAction soft label="Delete" icon={MAP_ROW_ICO.bin}
                                      onClick={() => { if (r.isPrimary) void removeFirstContact(); else if (r.contactId !== undefined) void removeExtraContact(r.contactId); }} />}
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
                segmentDocsLoading || (ddRows.length === 0 && segmentDocs.dd.length > 0) ? (
                  <SupplierSegmentRefTable
                    loading={segmentDocsLoading ? kycSkelRows : undefined}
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
                segmentDocsLoading || (ownerRows.length === 0 && segmentDocs.kyc.length > 0) ? (
                  <SupplierSegmentRefTable
                    loading={segmentDocsLoading ? kycSkelRows : undefined}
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
                segmentDocsLoading || (licenseRows.length === 0 && segmentDocs.tl.length > 0) ? (
                  <SupplierSegmentRefTable
                    loading={segmentDocsLoading ? kycSkelRows : undefined}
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
                  <GstScrutinyTable rows={gstRows} onRemove={removeGstRow} lockLast={isEdit && gstApplicable === 'Yes'} />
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
          onClose={() => setGstPopupOpen(false)}
          onSave={saveGstDraft}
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
              } catch (err) {
                toast.error('Save failed', (err as ApiError)?.response?.data?.message ?? 'Could not save segment');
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

    </div>
  ), document.body);
}

type VendorMasterSlug = 'vendor_types' | 'risk_levels' | 'vendor_behaviour' | 'segments' | 'compliance_behaviours' | 'countries';

