/* Add / Edit Supplier form (one component for both; opened from the list, Product, Service and the quick-add "+").
   It holds the form values and joins the pieces: useSupplierIdentity (Step 1 save), useSupplierContacts,
   useSupplierEditLoad (Edit fill), useSupplierKyc + useSupplierSegmentDocs (Step 2), and the screens
   SupplierStep1Cards, SupplierStep2Kyc, SupplierStageSummary. Rules and API calls live in those files, not here. */
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  MasterFormBody, MasterFormBox, MasterFormOverlay, MasterFormWait, MasterPopupButton, MasterPopupFooter,
  MasterPopupHeadButton, MasterPopupHeader, MasterPopupNote, MasterRequiredMark, MasterStages, MasterSubTabs, MasterIcon,
} from '../../../../components/master-kit';
import { segmentLabel } from '../../../../components/ui/SegmentBadge';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { useRuledSegments, type SegDocType } from '../../../../hooks/useRuledSegments';
import { sanitizeTin, validateEmail, validatePincode } from '../../../../utils/fieldValidators';
import { lazyPage } from '../../../../utils/lazyPage';
import type { SegmentForm } from '../../../clm/compliance/ClmSegmentPage';
import './add-vendor-modal.css';
import '../product-management/product-form.css';
import '../product-management/product-list.css';
import './supplier-map.css';
import './supplier-wizard.css';
import '../../../sales/core-masters/PartyListKit.css';
/* Supplier form pieces: one file per job (see each file's header). */
import { serviceBucketOf } from './serviceMapping';
import { squashType, type ProductMappingRow } from './supplier-map-kit';
import { MappedProductsServicesPopup, MappedProductsViewPopup, MappedServicesPopup } from './SupplierMapPopups';
import { SVW_ICO, WIZARD_TABLE_ROWS } from './supplier-wizard-ui';
import {
  type BankRow, type DueDiligenceRow, type GstScrutinyRow, type OwnerKycRow, type SanitizeResult, type TradeLicenseRow,
  sanitizeKycAddress, sanitizeKycAlpha,
} from './SupplierKycTables';
import {
  type PrimaryContactInput, Step1ContactSkeleton, Step1IdentitySkeleton, SUPPLIER_TYPE_OPTS, validateContactNumber,
} from './supplier-wizard-fields';
import { SUPPLIER_CATEGORY_OPTS } from './supplierCategory';
import { bustVendorMasterBundle, readVendorMasterBundle, writeVendorMasterBundle } from './vendorBundleCache';
import { canonicalSupplierType, useSupplierEditLoad } from './useSupplierEditLoad';
import {
  checkSegmentChange, type IdentityCheckCtx, type IdentityForm, type SegmentRules,
  useSupplierFieldErrors, useSupplierIdentity, validateAddress,
} from './useSupplierIdentity';
import { useSupplierContacts } from './useSupplierContacts';
import { KYC_SUB, KYC_TAB_OF, KYC_TAB_ORDER, type KycTab, useSupplierKyc } from './useSupplierKyc';
import { type TradeDocRow, useSupplierSegmentDocs } from './useSupplierSegmentDocs';
import { AddressDetailsCard, type AddressCardProps, CompanyDetailsCard, type CompanyCardProps, COMPANY_NAME_MAX } from './SupplierStep1Cards';
import SupplierStageSummary from './SupplierStageSummary';
import SupplierStep2Kyc from './SupplierStep2Kyc';
/* Shared with Customer / Consignee. */
import { KycTabRail } from '../../../sales/core-masters/customer/PartyStage2Kyc';
import { LocationSubModal, Stage1AddressContacts } from '../../../sales/core-masters/customer/PartyStage1';
/* Re-exported so existing imports (list, View drawer, Purchase History, Vault) still load this module's CSS. */
export { SegmentRefUploadPopup } from './SegmentDocUploadPopup';
export { MappedServicesPopup, MapCard, MappedProductsViewPopup, MappedProductsServicesPopup } from './SupplierMapPopups';
export type { ProductMappingRow, ProductMappingDraft, ProductMappingOpt } from './supplier-map-kit';
export type { DueDiligenceRow, OwnerKycRow, TradeLicenseRow, BankRow, GstStatus, GstScrutinyRow } from './SupplierKycTables';

/* The "+" quick-add popups pull ~300 KB of Master / CLM kit, so they load on demand. */
const MasterRecordModal = lazyPage(() => import('../../../master/MasterRecordModal').then(m => ({ default: m.MasterRecordModal })));
const loadSegmentKit = () => import('../../../clm/compliance/ClmSegmentPage');
const SegmentModal = lazyPage(() => loadSegmentKit().then(m => ({ default: m.SegmentModal })));
// Only the segment "+" is reachable today, so only its kit is warmed.
const warmQuickAdds = () => { void loadSegmentKit(); };

export const SUPPLIER_BEHAVIOUR_OPTS: { value: string; label: string }[] = [
  { value: 'Genuine', label: 'Genuine' },
  { value: 'Cooperative & Responsive', label: 'Cooperative & Responsive' },
  { value: 'Non Responsive & Inconsistent', label: 'Non Responsive & Inconsistent' },
  { value: 'Fraud Alert', label: 'Fraud Alert' },
];

export type SupplierPrefill = {
  origin?: 'domestic' | 'international';
  identity: { company_name?: string | null; legal_name?: string | null; segment_id?: number | null; gst_applicable?: 'Yes' | 'No' | null };
  address: {
    address_line?: string | null; country_id?: number | null; state_id?: number | null; state_code?: string | null; city?: string | null; postal_code?: string | null;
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
/* Re-exported: VendorPayload's trade documents (the row type lives with the hook that builds them). */
export type { TradeDocRow };

type StepKey = 1 | 2 | 3;
type IdTab = 'identification' | 'address';
/** A failed API call: HTTP status, server message and field errors. */
type ApiError = {
  response?: {
    status?: number;
    data?: { message?: string; errors?: Record<string, string[]> };
  };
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
  const isEdit = !!initialVendorId;

  const [step, setStep] = useState<StepKey>(isEdit && initialStep ? initialStep : 1);
  const [idTab, setIdTab] = useState<IdTab>('identification');
  const [kycTab, setKycTab] = useState<KycTab>(initialKycTab && initialKycTab !== 'gst' ? initialKycTab : 'company');
  const pendingGstTab = useRef(initialKycTab === 'gst');
  const [prevOpen, setPrevOpen] = useState(false);

  type Opt = { value: string; label: string; reg?: string; code?: string; reason?: string; disabled?: boolean; disabledReason?: string };
  const [vendorTypeOpts, setVendorTypeOpts] = useState<Opt[]>([]);
  const [riskLevelOpts, setRiskLevelOpts] = useState<Opt[]>([]);
  const [behaviourOpts, setBehaviourOpts] = useState<Opt[]>([]);
  const [segmentOpts, setSegmentOpts] = useState<Opt[]>([]);
  const [countryOpts, setCountryOpts] = useState<Opt[]>([]);
  const [stateRows, setStateRows] = useState<Array<{
    id: string;
    name: string;
    country_id: string;
    /** Inactive in the master: listed greyed out, not selectable. */
    off?: boolean;
  }>>([]);
  /* The supplier's saved master values with their names (from the edit load). The dropdowns hold active
     rows only, so a value made inactive after saving is added back to its own list (as the Customer form does). */
  const [savedMasters, setSavedMasters] = useState<{ risk?: Opt; segs: Opt[]; country?: Opt; state?: { id: string; name: string; country_id: string } }>({ segs: [] });
  useEffect(() => {
    const { risk, segs, country } = savedMasters;
    if (risk) setRiskLevelOpts(l => (l.some(o => o.value === risk.value) ? l : [...l, risk]));
    if (country) setCountryOpts(l => (l.some(o => o.value === country.value) ? l : [...l, country]));
    if (segs.length) setSegmentOpts(l => { const miss = segs.filter(x => !l.some(o => o.value === x.value)); return miss.length ? [...l, ...miss] : l; });
  }, [savedMasters, riskLevelOpts, countryOpts, segmentOpts]);
  const [stateCodeRows, setStateCodeRows] = useState<Array<{
    id: string;
    state_id: string;
    state_code: string;
    state_name: string;
    country_id: string;
  }>>([]);

  const COMPANY_NAME_SQL_RE = /(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/gi;
  const COMPANY_NAME_INVALID_RE = /[^\p{L}\p{N}\s\-.,()&/'%]/gu;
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
    if (afterAngles !== raw) msg = 'HTML characters (< or >) are not allowed';
    else if (afterSql !== afterAngles) msg = 'SQL-like patterns are not allowed';
    else msg = "Use letters, numbers, spaces, and . , - ( ) & / ' % only";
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
      const [{ data }, segKit] = await Promise.all([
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
  const [saving, setSaving] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  /* Edit: load the supplier once and put its values in the form. */
  const loadingEdit = useSupplierEditLoad(initialVendorId, {
    onLoaded: s => {
      segmentDocs.fillFromVendor(s.segUploads);
      setVendorCode(s.vendorCode);
      setCompanyName(s.companyName);
      setLegalName(s.legalName);
      setWebsite(s.website);
      setGstApplicable(s.gstApplicable);
      setGstNumber(s.gstNumber);
      setVendorType(s.types[0] ?? '');
      setSavedVendorTypes(s.types);
      setExtraVendorTypes(s.types.slice(1));
      setRiskLevel(s.riskLevel);
      setSupplierCategory(s.supplierCategory);
      setVendorBehaviour(s.vendorBehaviour);
      setSegment(s.segment);
      savedSegmentRef.current = s.segment;
      setComplianceBehaviour(s.complianceBehaviour);
      setLockedSegments(s.lockedSegments);
      setLockedSegmentReasons(s.lockedSegmentReasons);
      setStateLocked(s.stateLocked);
      setTypeLock(s.typeLock);
      setServiceLockedTypes(s.serviceLockedTypes);
      setSegReqKeys(s.segReqKeys);
      setUploadedKeys(s.uploadedKeys);
      if (s.address) {
        setAddressType(s.address.addressType);
        setRegisteredOffice(s.address.registeredOffice);
        setCountry(s.address.country);
        setState(s.address.state);
        setStateCode(s.address.stateCode);
        setCity(s.address.city);
        setPincode(s.address.pincode);
        setGoogleLocation(s.address.googleLocation);
      }
      supplierContacts.fillFromVendor(s.vendor.primary_address, s.vendor.extra_contacts);
      fillFromVendor(s.vendor);
      setProductMappings(s.productMappings);
      {
        const v = s.vendor as unknown as {
          risk_level_id?: number | null; risk_level_name?: string | null;
          segments?: Array<{ id: number | string; name?: string | null; code?: string | null; regulatory_status?: string | null }> | null;
          primary_address?: { country_id?: number | null; country_name?: string | null; state_id?: number | null; state_name?: string | null } | null;
        };
        const pa = v.primary_address;
        setSavedMasters({
          risk: v.risk_level_id != null && v.risk_level_name ? { value: String(v.risk_level_id), label: v.risk_level_name, disabled: true, disabledReason: `${v.risk_level_name} · Inactive in the master · cannot be selected` } : undefined,
          segs: (v.segments ?? []).filter(x => x.name).map(x => ({ value: String(x.id), label: String(x.name), code: x.code ?? undefined, reg: x.regulatory_status ?? undefined, reason: 'Inactive segment · cannot be selected' })),
          country: pa?.country_id != null && pa.country_name ? { value: String(pa.country_id), label: pa.country_name, disabled: true, disabledReason: `${pa.country_name} · Inactive in the master · cannot be selected` } : undefined,
          state: pa?.state_id != null && pa.state_name ? { id: String(pa.state_id), name: pa.state_name, country_id: String(pa.country_id ?? '') } : undefined,
        });
      }
    },
    onFailed: () => {
      toast.error('Load failed', 'Could not load the supplier — closing the form.');
      onClose();
    },
  });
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
  const [legalName, setLegalName] = useState('');
  const [vendorType, setVendorType] = useState(() => (!props.vendorId && props.initialSupplierType) || '');
  /* Supplier Type is multi-select: vendorType is the first pick, extraVendorTypes the rest; mapping follows saved types. */
  const [extraVendorTypes, setExtraVendorTypes] = useState<string[]>([]);
  const [savedVendorTypes, setSavedVendorTypes] = useState<string[]>([]);
  const pickedTypes = vendorType ? [vendorType, ...extraVendorTypes] : extraVendorTypes;
  const typeKey = (list: string[]) => list.map(squashType).sort().join('|');
  const typeUnsaved = typeKey(pickedTypes) !== typeKey(savedVendorTypes);
  const isGoodsSupplier = savedVendorTypes.some(t => squashType(t) === squashType('Material/ Goods'));
  /* A supplier maps one bucket of services: that of its first saved service type. */
  const serviceBucket = savedVendorTypes.map(serviceBucketOf).find(b => b !== null) ?? null;
  const canMapAnything = isGoodsSupplier || serviceBucket !== null;
  /* Goods types map products, service types map services, both = "Product / Service"; FFD / none hides it. */
  const picksGoods = pickedTypes.some(t => squashType(t) === squashType('Material/ Goods'));
  const picksService = pickedTypes.some(t => serviceBucketOf(t) !== null);
  const mapLabel = picksGoods && picksService ? 'Product / Service' : picksGoods ? 'Product' : 'Service';
  /* The supplier's mapped services for the previous-stages summary (the wizard holds products only). */
  const [mappedServices, setMappedServices] = useState<{ code: string; name: string }[]>([]);
  const [mappedServicesReady, setMappedServicesReady] = useState(false);
  const [website, setWebsite] = useState('');
  const [supplierCategory, setSupplierCategory] = useState('general');
  const [gstApplicable, setGstApplicable] = useState<'Yes' | 'No'>('No');
  const [gstNumber, setGstNumber] = useState('');
  const kycTabOrder = useMemo(
    () => (gstApplicable === 'Yes' ? KYC_TAB_ORDER : KYC_TAB_ORDER.filter(t => t !== 'gst')),
    [gstApplicable],
  );
  const [riskLevel, setRiskLevel] = useState('');
  const [vendorBehaviour, setVendorBehaviour] = useState('');
  const supplierBehaviourOptions = useMemo(() => {
    const base = behaviourOpts.length ? behaviourOpts : SUPPLIER_BEHAVIOUR_OPTS;
    return vendorBehaviour && !base.some(o => o.value.toLowerCase() === vendorBehaviour.toLowerCase())
      ? [...base, { value: vendorBehaviour, label: vendorBehaviour }]
      : base;
  }, [behaviourOpts, vendorBehaviour]);
  const [segment, setSegment] = useState<string[]>([]);
  const [lockedSegments, setLockedSegments] = useState<string[]>([]);
  const [lockedSegmentReasons, setLockedSegmentReasons] = useState<Record<string, string>>({});
  const savedSegmentRef = useRef<string[]>([]);
  const [segReqKeys, setSegReqKeys] = useState<Record<string, string[]>>({});
  const [uploadedKeys, setUploadedKeys] = useState<string[]>([]);
  const { ruledIds: ruledSegIds, typesById: segTypesById, loaded: segRulesLoaded } = useRuledSegments(true);
  const [complianceBehaviour, setComplianceBehaviour] = useState('');

  const [addressType, setAddressType] = useState('Registered Office');
  const [registeredOffice, setRegisteredOffice] = useState('');
  const [country, setCountry] = useState('');
  const [state, setState] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [stateLocked, setStateLocked] = useState(false);
  const [typeLock, setTypeLock] = useState<string | null>(null);
  /* Types with a mapped service on this supplier stay ticked until those services are unmapped. */
  const [serviceLockedTypes, setServiceLockedTypes] = useState<Record<string, { name: string; services: string[] }>>({});
  // The server keys locked types by id; the picker holds names, so it is re-keyed by name.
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
  const [city, setCity] = useState('');
  const [pincode, setPincode] = useState('');
  const [googleLocation, setGoogleLocation] = useState('');
  const mapsLinkOk = /^https?:\/\/[^\s]+$/i.test(googleLocation.trim());

  /* The master bundle holds only India's states; other countries' states load when the country is picked. */
  const [extraStateRows, setExtraStateRows] = useState<Record<string, Array<{ id: string; name: string; country_id: string; off?: boolean }>>>({});
  const statesAsked = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!country || countryOpts.length === 0) return;   // wait for the bundle: it may already hold this country
    if (stateRows.some(r => r.country_id === country) || statesAsked.current.has(country)) return;
    statesAsked.current.add(country);
    api.get<{ states?: Array<{ id: number | string; name?: string | null; country_id?: number | string | null; status?: string | null }> }>(
      '/vendors/master-bundle/states', { params: { country_id: country } },
    )
      .then(r => {
        const rows = (r.data?.states ?? [])
          .map(s => ({ id: String(s.id), name: String(s.name ?? ''), country_id: String(s.country_id ?? ''), off: String(s.status ?? '').trim().toLowerCase() === 'inactive' }))
          .filter(s => s.name !== '');
        setExtraStateRows(prev => ({ ...prev, [country]: rows }));
      })
      .catch(() => { statesAsked.current.delete(country); });
  }, [country, stateRows, countryOpts.length]);

  const stateOpts = useMemo<Opt[]>(() => {
    const all = [...stateRows, ...Object.values(extraStateRows).flat()];
    // The saved State stays listed even when it is now inactive (state lists hold active rows only).
    const st = savedMasters.state;
    const offId = st && !all.some(r => r.id === st.id) ? st.id : null;
    if (st && offId) all.push(st);
    const filtered = country
      ? all.filter(r => r.country_id === country)
      : all;
    return filtered
      .map((r): Opt => (r.id === offId || ('off' in r && r.off) ? { value: r.id, label: r.name, disabled: true, disabledReason: `${r.name} · Inactive in the master · cannot be selected` } : { value: r.id, label: r.name }))
      .sort((a, b) => Number(!!a.disabled) - Number(!!b.disabled) || a.label.localeCompare(b.label));
  }, [stateRows, extraStateRows, country, savedMasters.state]);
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
  /* Field errors: one per field, flagged together with a toast that names them. */
  const { fieldErrors, setFieldErrors, clearFieldError, flagErrors, showServerErrors } = useSupplierFieldErrors(isInternational);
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
  /* Contact persons: the table, the popup and their saves; the address save passes the first contact on. */
  const supplierContacts = useSupplierContacts({
    vendorId, domestic: supplierDocType === 'domestic', setSaving,
    saveWithAddress: (primary, onError) => saveContacts({ outerSpinner: false, primary, onError }),
  });
  const { contactName, designation, contactNo, email, whatsappEnabled } = supplierContacts;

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
    if (a.postal_code) setPincode(s(a.postal_code));
    if (a.google_location) setGoogleLocation(s(a.google_location));
    supplierContacts.prefill({ name: s(a.contact_name), phone: s(a.contact_no), email: s(a.email) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /* Stage 2: the five tables and their saves (Supplier APIs; the screen is the shared Customer panels). */
  const kyc = useSupplierKyc({ vendorId, kycTab, gstApplicable, gstNumber, setSaving, clearErrors: () => setFieldErrors({}) });
  const { ddRows, ownerRows, licenseRows, bankRows, gstRows, fillFromVendor, saveKyc } = kyc;
  /* Stage 2: the documents the picked segments require, and their uploaded files. */
  const segmentDocs = useSupplierSegmentDocs({
    enabled: step >= 2 || !!initialVendorId,
    segment, docType: supplierDocType, vendorType,
    ownerId: vendorId || initialVendorId || null,
    onUploaded: key => setUploadedKeys(prev => (prev.includes(key) ? prev : [...prev, key])),
    keepInactive: isEdit,
  });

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




  const [productMappings, setProductMappings] = useState<ProductMappingRow[]>([]);
  /* Count = exactly what the header popup lists (same rule the button uses to pick the popup). */
  const mapsServices = serviceBucket !== null;
  const mappedServicesCount = mappedServicesReady ? mappedServices.length : (props.mappedServicesHint ?? 0);
  const mappedTotal = (isGoodsSupplier ? productMappings.length : 0) + (mapsServices ? mappedServicesCount : 0);
  const [mappedListOpen, setMappedListOpen] = useState(false);
  const [mappedServicesOpen, setMappedServicesOpen] = useState(false);
  /* A goods + service supplier: one popup with both lists (as from the Supplier list). */
  const [mappedBothOpen, setMappedBothOpen] = useState(false);
  /* Bumped when a services popup closes, so the mapped-services count is read again. */
  const [servicesTick, setServicesTick] = useState(0);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  useEffect(() => {
    type IdRow = { id: number | string; status?: string | null };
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

    /* Bundle rows with status 'inactive' are listed after the active ones, greyed out and not selectable. */
    const isOff = (r: IdRow) => String(r.status ?? '').trim().toLowerCase() === 'inactive';
    const toOpt = (rows: NamedRow[]): Opt[] =>
      (rows || [])
        .map((r): Opt => {
          const label = String(r.name ?? '');
          return isOff(r) ? { value: String(r.id), label, disabled: true, disabledReason: `${label} · Inactive in the master · cannot be selected` } : { value: String(r.id), label };
        })
        .filter(o => o.value !== '' && o.label !== '')
        .sort((a, b) => Number(!!a.disabled) - Number(!!b.disabled));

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
          .map(r => ({ value: String(r.id), label: String(r.title ?? r.name ?? ''), reg: (r as { regulatory_status?: string }).regulatory_status, code: (r as { code?: string }).code,
            ...(isOff(r) ? { reason: 'Inactive segment · cannot be selected' } : {}) }))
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
            off: isOff(r),
          }))
          .filter(r => r.name !== '')
      );
    };

    /* A fresh cached bundle (preloaded by the list, busted by quick-adds) is used as is. */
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

  useEffect(() => {
    if (!vendorId || !mapsServices) { setMappedServices([]); return; }
    let live = true;
    api.get<{ data?: { service_code?: string | null; service_name?: string | null; status?: string | null }[] }>(`/vendors/${vendorId}/service-mappings`, { params: { status: 'active' } })
      .then(r => { if (live) setMappedServices((r.data?.data ?? []).filter(m => (m.status ?? 'active') === 'active').map(m => ({ code: m.service_code ?? '', name: m.service_name ?? '' }))); })
      .catch(() => { if (live) setMappedServices([]); })
      .finally(() => { if (live) setMappedServicesReady(true); });
    return () => { live = false; };
  }, [vendorId, mapsServices, servicesTick]);

  // Mapped services change which Supplier Types are locked: re-read the list when Map Services closes.
  useEffect(() => {
    if (!vendorId || servicesTick === 0) return;
    let live = true;
    api.get<{ data?: { locked_type_ids?: Record<string, { name: string; services: string[] }> | null } }>(`/vendors/${vendorId}`)
      .then(r => { const m = r.data?.data?.locked_type_ids; if (live) setServiceLockedTypes(m && typeof m === 'object' ? m : {}); })
      .catch(() => { });
    return () => { live = false; };
  }, [vendorId, servicesTick]);


  const labelFor = (id: string, opts: Opt[]): string =>
    opts.find(o => o.value === id)?.label ?? '';

  /* Step 1 field changes: what each Identification-tab field does when it changes (cards: SupplierStep1Cards). */
  const segmentRules: SegmentRules = {
    country, docType: supplierDocType, segTypesById, segText, lockedSegments, lockedSegmentReasons, segReqKeys, uploadedKeys,
  };
  const companyCardChange: CompanyCardProps['onChange'] = {
    companyName: raw => handleCompanyNameChange(raw, 'companyName', setCompanyName),
    legalName: raw => handleCompanyNameChange(raw, 'legalName', setLegalName),
    types: types => { setVendorType(types[0] ?? ''); setExtraVendorTypes(types.slice(1)); clearFieldError('vendorType'); },
    website: value => { setWebsite(value); clearFieldError('website'); },
    segment: ids => {
      const { value, refused } = checkSegmentChange(segment, ids, segmentRules);
      refused.forEach(r => toast.error(r.title, r.text));
      setSegment(value);
      clearFieldError('segment');
    },
    riskLevel: value => { setRiskLevel(value); clearFieldError('riskLevel'); },
    behaviour: value => { setVendorBehaviour(value); clearFieldError('vendorBehaviour'); },
    category: setSupplierCategory,
    taxNumber: raw => {
      setGstNumber(isInternational ? sanitizeTin(raw) : raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15));
      clearFieldError('gstNumber');
    },
  };
  const addressCardChange: AddressCardProps['onChange'] = {
    registeredOffice: raw => applySanitizer(raw, 'registeredOffice', setRegisteredOffice, sanitizeKycAddress),
    country: id => {
      // A new country starts the State, its GST code and the PIN over.
      setCountry(id); setState(''); setStateCode(''); setPincode('');
      clearFieldError('country'); clearFieldError('pincode');
    },
    state: id => {
      setState(id);
      setStateCode(stateCodeRows.find(r => r.state_id === id)?.state_code ?? '');
      clearFieldError('state'); clearFieldError('stateCode');
    },
    city: raw => applySanitizer(raw, 'city', setCity, r => sanitizeKycAlpha(r, 60)),
    pincode: raw => { setPincode(sanitizePin(raw)); clearFieldError('pincode'); },
    googleLocation: value => { setGoogleLocation(value); clearFieldError('googleLocation'); },
  };

  /* Identity: its checks and save (useSupplierIdentity); the values stay here. */
  const identityForm: IdentityForm = {
    companyName, legalName, website, gstApplicable, gstNumber, vendorType, pickedTypes, riskLevel, vendorBehaviour,
    segment, supplierCategory, registeredOffice, country, state, stateCode, city, pincode, googleLocation,
  };
  const identityCtx: IdentityCheckCtx = {
    docType: supplierDocType, segRulesLoaded, segTypesById, segText,
    stateName: labelFor(state, stateOpts), mapsLinkOk, pinError,
  };
  const { saveIdentity } = useSupplierIdentity({
    form: identityForm, ctx: identityCtx, vendorId, vendorTypeOpts, setSaving,
    errors: { setFieldErrors, flagErrors, showServerErrors },
    onSaved: (id, code) => {
      setVendorId(id);
      if (code) setVendorCode(code);
      savedSegmentRef.current = segment;
      setSavedVendorTypes(pickedTypes);
    },
    onSegmentRefused: () => setSegment(savedSegmentRef.current),
  });

  /** Saves the address and primary contact (from the contact popup, or the last saved values). */
  const saveContacts = async (opts?: { outerSpinner?: boolean; primary?: PrimaryContactInput; onError?: (err: unknown) => void }): Promise<boolean> => {
    const useOuter = opts?.outerSpinner !== false;
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return false; }
    const p: PrimaryContactInput = opts?.primary ?? supplierContacts.firstInput();
    if (!p.name.trim()) {
      toast.error('Add a contact person', 'A supplier needs at least one contact person.');
      return false;
    }
    const { pincode: pinErr, ...errs } = validateAddress(identityForm, identityCtx);
    if (!p.designation.trim()) errs.designation = 'Designation is required';
    if (!p.phone.trim()) errs.contactNo = 'Contact No is required';
    if (!p.email.trim()) errs.email = 'Email is required';
    if (!errs.email && p.email) { const e = validateEmail(p.email); if (e) errs.email = e; }
    if (!errs.contactNo && p.phone) { const e = validateContactNumber(p.phone, 'Contact No', supplierDocType === 'domestic'); if (e) errs.contactNo = e; }
    if (pinErr) errs.pincode = pinErr;
    if (Object.keys(errs).length) { flagErrors(errs); return false; }

    if (useOuter) setSaving(true);
    try {
      const fd = new FormData();
      fd.append('_method', 'PUT');
      const pa: Record<string, string> = {
        address_type: addressType,
        address_line: registeredOffice,
        country_id: country ? String(Number(country)) : '',
        state_id: state ? String(Number(state)) : '',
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
      supplierContacts.markFirstSaved(p, savedPa);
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
      tradeDocuments: segmentDocs.tradeDocRows,
      productMappings,
      mappedProductCodes: productMappings.map(m => m.productCode).filter(Boolean),
    });
  };

  /* Keep the popup's last height and animate to the new one, so step / tab changes do not jump it. */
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
      .finished.catch(() => { }).finally(() => el.classList.remove('is-resizing'));
  }, [step, idTab, kycTab]);

  return createPortal((
    <MasterFormOverlay className="avm-backdrop pty-grad">
      <MasterFormBox ref={modalRef} className="avm-modal" onClick={(e) => e.stopPropagation()}>
        {(saving || segAddLoading) && <div className="avm-busy-veil" aria-hidden />}
        {/* Master Kit header and footer; the stage strip and previous-stages summary stay the Supplier's own. */}
        <MasterPopupHeader form icon={MasterIcon.userPlus(22)} onClose={onClose} busy={saving}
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
              {MasterIcon.tag(14)}<span>Map {mapLabel}{mappedTotal > 0 ? ` (${mappedTotal})` : ''}</span>
            </MasterPopupHeadButton>
          ) : undefined} />

        <MasterStages current={step} steps={[
          { title: 'Supplier Legal Identity', sub: 'Company, GST, PAN & contact', icon: SVW_ICO.building },
          { title: 'Standard Documentation', sub: 'Due diligence, KYC, licence & bank', icon: SVW_ICO.shield },
        ]} />

        <MasterFormBody className="avm-body">
          {step === 1 && (
            <MasterSubTabs ariaLabel="Supplier details" value={idTab}
              tabs={[
                { key: 'identification', label: 'Supplier Identification & Address Details', icon: SVW_ICO.idCard, disabled: loadingEdit || mastersLoading || advancing },
                { key: 'address', label: 'Contact Person Details', icon: MasterIcon.user(12), disabled: saving || advancing || loadingEdit || mastersLoading },
              ]}
              onChange={async key => {
                if (key === 'identification') { setIdTab(key); return; }
                if (saving || advancing) return;
                setAdvancing(true);
                try { if (await saveIdentity()) setIdTab('address'); } finally { setAdvancing(false); }
              }}
            />
          )}
          {(loadingEdit || mastersLoading) ? (
            <div className="avm-load-overlay avm-load-overlay-static" role="status" aria-live="polite" aria-label="Loading supplier form">
              <div style={{ width: '100%' }}>
                {/* First load only: Save & Next keeps the current view under the busy veil, so only one skeleton shows. */}
                {step === 1
                  ? (idTab === 'identification' ? <Step1IdentitySkeleton /> : <Step1ContactSkeleton />)
                  : <ShimmerTable rows={4} cols={6} />}
              </div>
            </div>
          ) : (<>
            {/* Summary bar + Stage 2 tabs: one sticky block, so both stay in view while the form scrolls. */}
            <div className={`svw-pin ${step === 2 && !prevOpen ? 'is-pinned' : 'is-free'}`}>
              <SupplierStageSummary step={step} open={prevOpen} onToggle={() => setPrevOpen(o => !o)}
                domestic={supplierDocType === 'domestic'}
                editRef={isEdit ? vendorCode : undefined}
                identity={{
                  companyName, legalName, website,
                  types: pickedTypes.map(t => labelFor(t, SUPPLIER_TYPE_OPTS) || t).join(', '),
                  segments: segment.map(id => segmentOpts.find(x => x.value === String(id))?.label ?? segText(id)).join(', '),
                  category: SUPPLIER_CATEGORY_OPTS.find(o => o.value === supplierCategory)?.label ?? '',
                  riskLevel: labelFor(riskLevel, riskLevelOpts),
                  behaviour: vendorBehaviour,
                  taxNumber: gstNumber,
                }}
                address={{
                  line: registeredOffice, country: labelFor(country, countryOpts), state: labelFor(state, stateOpts),
                  city, pinLabel, pin: pincode, mapLink: googleLocation,
                }}
                contacts={{ names: supplierContacts.contactNames, name: contactName, designation, phone: contactNo, email }}
                mapping={{
                  goods: picksGoods, service: picksService, productCount: productMappings.length,
                  productNames: productMappings.map(m => m.productName).filter(Boolean),
                  services: mappedServices.map(m => m.code || m.name),
                }}
                kyc={{ bank: bankRows[0], dd: ddRows[0], owner: ownerRows[0] }}
              />
              {step === 2 && (
                <KycTabRail tabs={kycTabOrder.map(t => KYC_SUB[t])} sub={KYC_SUB[kycTab]} setSub={s => setKycTab(KYC_TAB_OF[s])} />
              )}
            </div>

            {step === 1 && (
              <>
                {idTab === 'identification' && (
                  <>
                    <CompanyDetailsCard
                      values={{
                        companyName, legalName, types: pickedTypes, website, segment, riskLevel,
                        behaviour: vendorBehaviour, category: supplierCategory, taxNumber: gstNumber,
                      }}
                      errors={fieldErrors}
                      international={isInternational}
                      gstApplies={gstApplicable === 'Yes'}
                      options={{ segments: sortedSegmentOpts, riskLevels: riskLevelOpts, behaviours: supplierBehaviourOptions, categories: SUPPLIER_CATEGORY_OPTS }}
                      segmentPicker={{ disabledIds: disabledSegmentIds, disabledHint: segmentDisabledHint, addLoading: segAddLoading, onAdd: openSegmentAdd }}
                      locks={{ type: !!typeLock, heldTypes: heldTypeHints, tax: stateLocked, onTypeLockClick: typeLockToast, onTaxLockClick: lockToast }}
                      onChange={companyCardChange}
                    />
                    <AddressDetailsCard
                      values={{ registeredOffice, country, state, city, pincode, googleLocation }}
                      errors={fieldErrors}
                      international={isInternational}
                      pinLabel={pinLabel}
                      options={{
                        countries: scopedCountryOpts,
                        countryPlaceholder: scope === 'international' ? 'Select Country (outside India)' : 'Select Country',
                        states: stateOpts,
                      }}
                      locks={{ state: stateLocked, countryScope: countryScopeLocked, onStateLockClick: lockToast, onScopeLockClick: scopeLockToast }}
                      onChange={addressCardChange}
                    />
                  </>
                )}

                {idTab === 'address' && (
                  <Stage1AddressContacts noAddress noun="supplier" maxRows={WIZARD_TABLE_ROWS}
                    {...supplierContacts.table}
                    lockLast={{ tip: 'At least one contact person is required', onClick: () => toast.info('Can’t remove this contact', 'A supplier needs at least one contact person.') }}
                  />
                )}
              </>
            )}

            {step === 2 && (
              <SupplierStep2Kyc tab={kycTab} kyc={kyc} segmentDocs={segmentDocs}
                supplierName={companyName} gstNumber={gstNumber} gstApplies={gstApplicable === 'Yes'}
                domestic={supplierDocType === 'domestic'} isEdit={isEdit}
              />
            )}

          </>)}
        </MasterFormBody>

        <MasterPopupFooter busy={saving} start={<MasterPopupNote>Fields marked with <MasterRequiredMark /> are required</MasterPopupNote>}>
          {!(step === 1 && idTab === 'identification') && (
            <MasterPopupButton onClick={goPrev} disabled={saving}>{MasterIcon.chevronLeft(14, 2.4)}Previous</MasterPopupButton>
          )}
          {(() => {
            /* Edit mode: "Update Supplier" saves the whole supplier from any tab. Add mode steps tab by tab. */
            const last = step === 2 && (isEdit || kycTabOrder.indexOf(kycTab) === kycTabOrder.length - 1);
            return (
              <MasterPopupButton primary onClick={last ? finishSupplier : goNext}
                disabled={saving || loadingEdit || mastersLoading} aria-busy={saving || undefined}>
                {saving ? <span className="avm-spinner" role="status" aria-hidden="true" /> : MasterIcon.saveAlt(15, 2.2)}
                {saving ? 'Saving…' : last ? (isEdit ? 'Update Supplier' : 'Submit Supplier') : <>{isEdit ? 'Update' : 'Save'} &amp; Next</>}
                {!saving && !last && MasterIcon.chevronRight(14, 2.4)}
              </MasterPopupButton>
            );
          })()}
        </MasterPopupFooter>
      </MasterFormBox>

      {supplierContacts.popupOpen && (
        <LocationSubModal noAddress noun="supplier"
          {...supplierContacts.popup}
          origin={supplierDocType === 'domestic' ? 'domestic' : 'international'}
          customerName={companyName.trim() || 'this supplier'}
          confirmCardRemove="This attachment will be removed from this contact person. It is deleted for good once you save."
        />
      )}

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
      {segAdd && (
        <Suspense fallback={<MasterFormWait />}>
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
        <Suspense fallback={<MasterFormWait />}><MasterRecordModal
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

    </MasterFormOverlay>
  ), document.body);
}

type VendorMasterSlug = 'vendor_types' | 'risk_levels' | 'vendor_behaviour' | 'segments' | 'compliance_behaviours' | 'countries';

