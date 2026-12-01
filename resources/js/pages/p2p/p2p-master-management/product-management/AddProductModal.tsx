import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import AttachPicker from '../../procurement-management/sourcing-tracker/AttachPicker';
import { segmentLabel, SegmentBadgeLine } from '../../../../components/ui/SegmentBadge';
import './product-form.css';
import '../supplier-management/supplier-scope-gate-teal.css';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { MasterSelect } from '../../../../components/ui/MasterSelect';
import Tooltip from '../../../../components/ui/Tooltip';
import { SegmentModal, type SegmentForm } from '../../../clm/compliance/ClmSegmentPage';
import { CLM_CSS } from '../../../clm/shared/clmShared';
import { readProductMasterBundle,  writeProductMasterBundle,} from './productBundleCache';
import { COLD_CHAIN_PRESETS } from './coldChain';
import { bustAllMasterBundles } from '../../../../utils/bustMasterBundles';
import { formatProductCode } from '../../../../utils/formatProductCode';
import type { SupplierScope } from '../supplier-management/SupplierScopeGate';
import { lazyPage } from '../../../../utils/lazyPage';
const SupplierScopeGate = lazyPage(() => import('../supplier-management/SupplierScopeGate'));
const AddVendorModal    = lazyPage(() => import('../supplier-management/AddVendorModal'));
const ProductQuickAdd   = lazyPage(() => import('./ProductQuickAdd'));

export type VendorEntry = {
  id: string;
  vendorId: string;
  productCode: string;
  vendorCode: string;
  vendorName: string;
  website: string;
  contactPerson: string;
  contactNo: string;
  email: string;
  designation: string;
  purchasePrice: number;
  gstPct: number;
  gstAmt: number;
  totalAmt: number;
  origin?: 'domestic' | 'international';
  currency?: string;
  exchangeRate?: number;
  inrAmount?: number;
  mapDate: string;
  remarks: string;
};

const HAZ_TYPES = ['Non-Haz', 'Haz'];

// Product Inventory Details — saved with step/core (expires_after_days, best_before_days,
// scrap_alert_days, send_alert_days). Expires After counts from stock receipt; the rest count back from expiry.
type ShelfKey = 'exp' | 'best' | 'scrap' | 'alert';
const SHELF_FIELDS: Array<{ key: ShelfKey; label: string; help: string; tip: string }> = [
  { key: 'exp',   label: 'Expires After', help: 'Days after stock is received', tip: 'Number of days after the goods are received (GRN) on which the stock expires.' },
  { key: 'best',  label: 'Best Before',   help: 'Days before expiry',           tip: 'Number of days before the expiry date.' },
  { key: 'scrap', label: 'Scrap Alert',   help: 'Days before expiry',           tip: 'Number of days before the expiry date.' },
  { key: 'alert', label: 'Send Alert',    help: 'Days before expiry',           tip: 'Number of days before the expiry date.' },
];
const TEMP_LIMIT = 100;

export type VendorOpt = {
  id: string;
  code: string;
  name: string;
  website: string;
  contact: string;
  phone: string;
  email: string;
  designation: string;
  status: string;
  type: string;
  typeKind: string;
  state: string;
  country: string;
  city: string;
  origin: SupplierScope;
  currency: string;
  segmentIds: number[];
};

type BundleVendorRow = {
  id: number | string;
  vendor_code?: string | null;
  company_name?: string | null;
  website?: string | null;
  primary_email?: string | null;
  status?: string | null;
  vendor_type_name?: string | null;
  vendor_type_kind?: string | null;
  state?: string | null;
  country?: string | null;
  city?: string | null;
  origin?: 'domestic' | 'international' | null;
  currency?: string | null;
  segment_ids?: Array<number | string> | null;
  primary_address?: {
    contact_name?: string | null;
    contact_no?: string | null;
    email?: string | null;
    designation?: string | null;
  } | null;
};

const mapVendorRows = (rows?: BundleVendorRow[] | null): VendorOpt[] =>
  (rows || []).map(r => ({
    id:          String(r.id),
    code:        String(r.vendor_code ?? ''),
    name:        String(r.company_name ?? ''),
    website:     String(r.website ?? ''),
    contact:     String(r.primary_address?.contact_name ?? ''),
    phone:       String(r.primary_address?.contact_no ?? ''),
    email:       String(r.primary_address?.email ?? r.primary_email ?? ''),
    designation: String(r.primary_address?.designation ?? ''),
    status:      String(r.status ?? '').toLowerCase(),
    type:        String(r.vendor_type_name ?? ''),
    typeKind:    String(r.vendor_type_kind ?? ''),
    state:       String(r.state ?? ''),
    country:     String(r.country ?? ''),
    city:        String(r.city ?? ''),
    origin:      (r.origin === 'international' ? 'international' : 'domestic') as SupplierScope,
    currency:    String(r.currency ?? 'INR'),
    segmentIds:  Array.isArray(r.segment_ids) ? r.segment_ids.map(Number).filter(Number.isFinite) : [],
  }));

const isIntlEntry = (v: VendorEntry) => v.origin === 'international';

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const IcoFlag = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" />
  </svg>
);
const IcoGlobe = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><line x1="3" y1="12" x2="21" y2="12" /><path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z" />
  </svg>
);
const OriginCell = ({ v }: { v: VendorEntry }) => (
  isIntlEntry(v)
    ? <span className="apm-sup-origin apm-sup-origin--intl"><IcoGlobe /> International</span>
    : <span className="apm-sup-origin apm-sup-origin--dom"><IcoFlag /> Domestic</span>
);

const PlaceCell = ({ v, opt }: { v: VendorEntry; opt?: VendorOpt | null }) => (
  isIntlEntry(v)
    ? (
      <>
        <div>{opt?.country || '—'}</div>
        {opt?.city ? <div className="apm-sup-sub">{opt.city}</div> : null}
      </>
    )
    : <>{opt?.state || '—'}</>
);

const PriceCell = ({ v }: { v: VendorEntry }) => (
  isIntlEntry(v)
    ? (
      <>
        <div>{v.currency ?? ''} {money(v.purchasePrice)}</div>
        {v.exchangeRate ? <div className="apm-sup-sub">@ ₹{v.exchangeRate} / {v.currency}</div> : null}
      </>
    )
    : <>₹ {money(v.purchasePrice)}</>
);

const GstPctCell = ({ v }: { v: VendorEntry }) => (
  isIntlEntry(v)
    ? <span className="apm-sup-nogst">No GST</span>
    : <>{String(Number(v.gstPct.toFixed(2)))}%</>
);

const GstValueCell = ({ v }: { v: VendorEntry }) => (
  isIntlEntry(v) ? <span className="apm-sup-dash">—</span> : <>₹ {money(v.gstAmt)}</>
);

const TotalCell = ({ v }: { v: VendorEntry }) => (
  isIntlEntry(v)
    ? (
      <>
        <div>{v.currency ?? ''} {money(v.totalAmt)}</div>
        {v.inrAmount ? <div className="apm-sup-sub">≈ ₹{money(v.inrAmount)}</div> : null}
      </>
    )
    : <>₹ {money(v.totalAmt)}</>
);

type Tab = 'core' | 'sales';

const INTL_CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'CNY', 'AUD', 'CAD', 'CHF'];

const formatSupplierCode = (raw: string): string => {
  const m = String(raw ?? '').match(/(\d+)\s*$/);
  return m ? `S-${m[1].padStart(3, '0')}` : String(raw ?? '');
};

const today = () => {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
};

const formatDate = (iso: string) => {
  if (!iso) return '';
  const datePart = iso.split('T')[0];
  const [y, m, d] = datePart.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
};

const parseDmyToIso = (dmy: string): string | null => {
  if (!dmy) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(dmy)) return dmy;
  const m = dmy.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

const extractError = (e: unknown, fallback: string): string => {
  const err = e as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } };
  if (err?.response?.data?.errors) {
    const first = Object.values(err.response.data.errors)[0];
    if (first?.[0]) return first[0];
  }
  return err?.response?.data?.message || fallback;
};

type MasterOpt = { value: string; label: string; extra?: Record<string, unknown> };

export default function AddProductModal(props: {
  productId?: number | null;
  initialProduct?: any | null;
  supplierOnly?: boolean;
  hideSupplierMapping?: boolean;
  onClose: () => void;
  onSaved: (productId: number, finalised: boolean) => void;
  onReady?: () => void;
}) {
  const { productId: initialId, initialProduct, onClose, onSaved, onReady } = props;
  const supplierOnly = props.supplierOnly === true;
  const toast = useToast();
  const confirm = useConfirm();
  const { user } = useAuth();
  const dept = (user?.department || '').trim().toLowerCase();
  const isSalesDept    = dept === 'sales';
  const isPurchaseDept = dept === 'purchase';

  const [tab, setTab] = useState<Tab>('core');
  const [previousOpen, setPreviousOpen] = useState(false);
  const [productId, setProductId] = useState<number | null>(initialId ?? null);
  const [loadingEdit, setLoadingEdit] = useState<boolean>(!!initialId);
  const [productCodeFromApi, setProductCodeFromApi] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const focusFirstError = () => {
    requestAnimationFrame(() => {
      const el = bodyRef.current?.querySelector('.apm-field.has-error') as HTMLElement | null;
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (el.querySelector('input, textarea, select, button, [tabindex]') as HTMLElement | null)?.focus({ preventScroll: true });
    });
  };
  const clearFieldError = (k: string) => {
    setFieldErrors(prev => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };
  const PRODUCT_NAME_INVALID_RE = /[^A-Za-z0-9\s\-.,()&/'%]/g;

  const PRODUCT_NAME_MAX = 100;
  const GENERIC_NAME_MAX = 255;
  const BRAND_MAX = 255;
  const NAME_FIELD_MAX: Record<'name' | 'genericName', number> = {
    name: PRODUCT_NAME_MAX,
    genericName: GENERIC_NAME_MAX,
  };

  const handleProductNameChange = (
    raw: string,
    fieldKey: 'name' | 'genericName',
    setter: (v: string) => void,
  ) => {
    const max = NAME_FIELD_MAX[fieldKey];
    const stripped = raw.replace(PRODUCT_NAME_INVALID_RE, '');
    const cleaned = stripped.slice(0, max);
    setter(cleaned);
    if (stripped.length > max) {
      setFieldErrors(prev => ({
        ...prev,
        [fieldKey]: `Must be ${max} characters or fewer — the extra characters were not added`,
      }));
    } else if (cleaned !== raw) {
      setFieldErrors(prev => ({
        ...prev,
        [fieldKey]: "Special characters are not allowed. Use letters, numbers, spaces, and . , - ( ) & / ' % only",
      }));
    } else {
      clearFieldError(fieldKey);
    }
  };

  const DESCRIPTION_MAX = 10000;

  const HAS_ANGLE_BRACKET_RE = /[<>]/;
  const SQL_INJECTION_RE = /(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/i;
  const handleDescriptionChange = (raw: string) => {
    let cleaned = raw;
    const issues: string[] = [];
    if (HAS_ANGLE_BRACKET_RE.test(cleaned)) {
      cleaned = cleaned.replace(/[<>]/g, '');
      issues.push('HTML-like syntax (<, >) is not allowed');
    }
    if (SQL_INJECTION_RE.test(cleaned)) {
      cleaned = cleaned.replace(/(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/gi, '');
      issues.push('Suspicious SQL-like patterns are not allowed');
    }
    if (cleaned.length > DESCRIPTION_MAX) {
      cleaned = cleaned.slice(0, DESCRIPTION_MAX);
    }
    setDescription(cleaned);
    if (issues.length) {
      setFieldErrors(prev => ({ ...prev, description: issues.join('; ') }));
    } else {
      clearFieldError('description');
    }
  };
  const CONFIDENTIAL_MAX = 2000;
  const handleConfidentialChange = (raw: string) => {
    let cleaned = raw.replace(/[<>]/g, '');
    cleaned = cleaned.replace(/(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/gi, '');
    if (cleaned.length > CONFIDENTIAL_MAX) cleaned = cleaned.slice(0, CONFIDENTIAL_MAX);
    setConfidential(cleaned);
  };

  type MasterSlug = 'segments' | 'haz_class' | 'uom' | 'hsn_codes' | 'conditions' | 'packaging_material' | 'gst_percentage';
  const [quickAdd, setQuickAdd] = useState<MasterSlug | null>(null);

  const [optSegments, setOptSegments] = useState<MasterOpt[]>([]);
  const [optHazClasses, setOptHazClasses] = useState<MasterOpt[]>([]);
  const [optUoms, setOptUoms] = useState<MasterOpt[]>([]);
  const [optHsn, setOptHsn] = useState<MasterOpt[]>([]);
  const [optConditions, setOptConditions] = useState<MasterOpt[]>([]);
  const [optPackaging, setOptPackaging] = useState<MasterOpt[]>([]);
  const [optGst, setOptGst] = useState<MasterOpt[]>([]);
  const [mastersLoading, setMastersLoading] = useState<boolean>(true);

  const [name, setName] = useState('');
  const [genericName, setGenericName] = useState('');
  const [description, setDescription] = useState('');
  const [brand, setBrand] = useState('');
  const [segmentId, setSegmentId] = useState('');
  const [hazType, setHazType] = useState('');
  const [hazClassId, setHazClassId] = useState('');
  const [uomId, setUomId] = useState('');
  const [hsnId, setHsnId] = useState('');
  const [conditionId, setConditionId] = useState('');
  const [packagingMaterialId, setPackagingMaterialId] = useState('');
  const [confidential, setConfidential] = useState('');
  const [coldChain, setColdChain] = useState('No');
  const [shelf, setShelf] = useState<Record<ShelfKey, string>>({ exp: '', best: '', scrap: '', alert: '' });
  // Best Before / Scrap Alert / Send Alert are counted back from expiry, so each must be less than Expires After.
  const shelfBad = (k: ShelfKey) => k !== 'exp' && shelf[k] !== '' && shelf.exp !== '' && Number(shelf[k]) >= Number(shelf.exp);
  const [coldChainMin, setColdChainMin] = useState('');
  const [coldChainMax, setColdChainMax] = useState('');
  const [primaryImagePath, setPrimaryImagePath] = useState<string | null>(null);
  const [primaryImageFile, setPrimaryImageFile] = useState<File | null>(null);
  const [secondaryImagePaths, setSecondaryImagePaths] = useState<string[]>([]);
  const [secondaryImageFiles, setSecondaryImageFiles] = useState<File[]>([]);
  const [primaryImageUrl, setPrimaryImageUrl]     = useState<string | null>(null);
  const [secondaryImageUrls, setSecondaryImageUrls] = useState<string[]>([]);
  const [prodAttachmentFile, setProdAttachmentFile] = useState<File | null>(null);
  const [prodAttachmentPath, setProdAttachmentPath] = useState<string | null>(null);
  const [prodAttachmentUrl,  setProdAttachmentUrl]  = useState<string | null>(null);

  const primaryPreview = primaryImageFile
    ? URL.createObjectURL(primaryImageFile)
    : (primaryImageUrl || (primaryImagePath ? resolveFileUrl(primaryImagePath) : ''));
  const secondaryPreviews = [
    ...secondaryImagePaths.map((p, i) => secondaryImageUrls[i] || resolveFileUrl(p)),
    ...secondaryImageFiles.map(f => URL.createObjectURL(f)),
  ];
  const attachmentPreview = prodAttachmentFile
    ? URL.createObjectURL(prodAttachmentFile)
    : (prodAttachmentUrl || (prodAttachmentPath ? resolveFileUrl(prodAttachmentPath) : ''));
  const attachmentName = (() => {
    if (prodAttachmentFile) return prodAttachmentFile.name;
    const src = prodAttachmentPath || prodAttachmentUrl || '';
    if (!src) return '';
    const last = src.split('/').pop() ?? '';
    const sep = last.indexOf('__');
    return sep >= 0 ? last.slice(sep + 2) : last;
  })();

  const [basePrice, setBasePrice] = useState<string>('');
  const [gstId, setGstId] = useState<string>('');
  const [markBottom, setMarkBottom] = useState('');

  const basePriceNum = parseFloat(basePrice) || 0;
  const gstRow = useMemo(() => optGst.find(o => o.value === gstId), [optGst, gstId]);
  const gstPctNum = useMemo(
    () => parseFloat(String(gstRow?.extra?.percentage ?? '0')) || 0,
    [gstRow],
  );
  const optGstSorted = useMemo(() => {
    const pct = (o: MasterOpt) => {
      const n = parseFloat(String(o.extra?.percentage ?? o.label));
      return Number.isFinite(n) ? n : 0;
    };
    return [...optGst].sort((a, b) => pct(a) - pct(b));
  }, [optGst]);
  const gstPctStr = gstRow ? `${gstPctNum.toFixed(2)}%` : '';
  const canMapSupplier = !!gstId;
  const gstAmt    = +(basePriceNum * (gstPctNum / 100)).toFixed(2);
  const totalPrice = +(basePriceNum + gstAmt).toFixed(2);
  const [vendors, setVendors] = useState<VendorEntry[]>([]);
  const [vendorDraftOpen, setVendorDraftOpen] = useState(false);
  const [vendorErrors, setVendorErrors] = useState<Record<string, string>>({});
  const vendorBodyRef = useRef<HTMLDivElement | null>(null);
  const clearVendorError = (k: string) => setVendorErrors(prev => (prev[k] ? (() => { const n = { ...prev }; delete n[k]; return n; })() : prev));
  const focusFirstVendorError = () => {
    requestAnimationFrame(() => {
      const el = vendorBodyRef.current?.querySelector('.apm-field.has-error') as HTMLElement | null;
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (el.querySelector('input, textarea, select, button, [tabindex]') as HTMLElement | null)?.focus({ preventScroll: true });
    });
  };
  const [supplierPopupOpen, setSupplierPopupOpen] = useState(false);
  const [segGatePending, setSegGatePending] = useState('');
  const [segChecking, setSegChecking] = useState(false);
  const [gstMapOpen, setGstMapOpen] = useState(false);
  const [gstMapValue, setGstMapValue] = useState('');
  const [gstMasterOpen, setGstMasterOpen] = useState(false);
  const [gstChecking, setGstChecking] = useState(false);
  const [newGstRate, setNewGstRate] = useState('');
  const [gstBusy, setGstBusy] = useState(false);
  const [vendorOpts, setVendorOpts] = useState<VendorOpt[]>([]);
  const [vendorSelectedCode, setVendorSelectedCode] = useState('');
  const [vendorPurchasePrice, setVendorPurchasePrice] = useState<string>('');
  const [vendorMapGateOpen, setVendorMapGateOpen] = useState(false);
  const [vendorScope, setVendorScope] = useState<SupplierScope>('domestic');
  const [vendorCurrency, setVendorCurrency] = useState('USD');
  const [vendorFxRate, setVendorFxRate] = useState('');
  const [vendorEditingId, setVendorEditingId] = useState<string | null>(null);
  const supRows = useMemo(() => vendors
    .map(v => ({
      v,
      opt: vendorOpts.find(o => (v.vendorId && o.id === String(v.vendorId)) || (v.vendorCode && o.code === v.vendorCode)),
    })), [vendors, vendorOpts]);

  const mappedVendorKeys = useMemo(() => {
    const ids = new Set<string>();
    const codes = new Set<string>();
    vendors.forEach(row => {
      if (vendorEditingId && row.id === vendorEditingId) return;
      if (row.vendorId) ids.add(String(row.vendorId));
      if (row.vendorCode) codes.add(String(row.vendorCode));
    });
    return { ids, codes };
  }, [vendors, vendorEditingId]);

  // Map Supplier list: only suppliers that deal in this product's segment (plus the one being edited).
  const vendorPickOpts = useMemo(
    () => vendorOpts.filter(v =>
      !mappedVendorKeys.ids.has(String(v.id))
      && !(v.code && mappedVendorKeys.codes.has(String(v.code)))
      && (v.origin === vendorScope || v.code === vendorSelectedCode)
      && (v.typeKind === 'material' || v.code === vendorSelectedCode)
      && (!segmentId || (v.segmentIds ?? []).includes(Number(segmentId)) || v.code === vendorSelectedCode)),
    [vendorOpts, mappedVendorKeys, vendorScope, vendorSelectedCode, segmentId],
  );
  const [supplierGateOpen, setSupplierGateOpen] = useState(false);
  const [supplierAddScope, setSupplierAddScope] = useState<SupplierScope | null>(null);

  useEffect(() => {
    // Also on for the Map Supplier chooser: this class switches the supplier
    // module's teal gate / wizard styles on (supplier-scope-gate-teal.css).
    const open = supplierGateOpen || supplierAddScope !== null || vendorMapGateOpen;
    document.body.classList.toggle('apm-supplier-wizard-open', open);
    return () => document.body.classList.remove('apm-supplier-wizard-open');
  }, [supplierGateOpen, supplierAddScope, vendorMapGateOpen]);

  useEffect(() => {
    document.body.classList.toggle('apm-map-gate-open', vendorMapGateOpen);
    return () => document.body.classList.remove('apm-map-gate-open');
  }, [vendorMapGateOpen]);

  const refreshVendorOpts = async (selectCompanyName?: string) => {
    try {
      const res = await api.get<{ vendors?: BundleVendorRow[] }>('/products/master-bundle');
      writeProductMasterBundle(res.data);
      const opts = mapVendorRows(res.data?.vendors);
      setVendorOpts(opts);

      const wanted = (selectCompanyName ?? '').trim().toLowerCase();
      if (wanted) {
        const hit = opts.find(o => o.name.trim().toLowerCase() === wanted);
        if (hit?.code) setVendorSelectedCode(hit.code);
      }
    } catch {
    }
  };

  const vendorSelected = useMemo(
    () => vendorOpts.find(v => v.code === vendorSelectedCode) || null,
    [vendorOpts, vendorSelectedCode]
  );
  const vendorIsIntl = vendorScope === 'international';
  const vendorFx = parseFloat(vendorFxRate) || 0;
  const vendorPp   = parseFloat(vendorPurchasePrice) || 0;
  const vendorGp   = gstPctNum;
  const vendorGsta = +(vendorPp * (vendorGp / 100)).toFixed(2);
  const vendorTota = +(vendorPp + vendorGsta).toFixed(2);

  const productCode = productCodeFromApi || (name ? 'P-NEW' : '');
  const headerProductCode = formatProductCode(productCodeFromApi);

  const labelOf = (opts: MasterOpt[], id: string, fallback = '—') =>
    opts.find(o => o.value === id)?.label || fallback;
  const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
  const ALLOWED_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.jfif', '.jpe', '.pjpeg'];
  const ALLOWED_IMAGE_MIMES = /^image\/(png|jpeg|pjpeg)$/i;
  const validateFileSize = (file: File): boolean => {
    if (file.size <= MAX_IMAGE_BYTES) return true;
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    toast.error('File too large', `${file.name} is ${mb} MB — each file must be 2 MB or smaller.`);
    return false;
  };
  const validateImageFile = (file: File): boolean => {
    const lowerName = file.name.toLowerCase();
    const okExt  = ALLOWED_IMAGE_EXTS.some(ext => lowerName.endsWith(ext));
    const okMime = !!file.type && ALLOWED_IMAGE_MIMES.test(file.type);
    if (!okExt && !okMime) {
      toast.error('Unsupported file type', `${file.name} — only PNG or JPG images are allowed.`);
      return false;
    }
    return validateFileSize(file);
  };
  const ALLOWED_ATTACH_EXTS = ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.gif', '.webp'];
  const ALLOWED_ATTACH_MIMES = /^(application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|image\/(png|jpe?g|gif|webp))$/;
  const validateAttachmentFile = (file: File): boolean => {
    const lowerName = file.name.toLowerCase();
    const okExt  = ALLOWED_ATTACH_EXTS.some(ext => lowerName.endsWith(ext));
    const okMime = !!file.type && ALLOWED_ATTACH_MIMES.test(file.type);
    if (!okExt && !okMime) {
      toast.error('Unsupported file type', `${file.name} — only PDF, Word or image files are allowed.`);
      return false;
    }
    return validateFileSize(file);
  };

  const removeSecondary = (i: number) => {
    if (i < secondaryImagePaths.length) {
      setSecondaryImagePaths(prev => prev.filter((_, idx) => idx !== i));
      setSecondaryImageUrls(prev => prev.filter((_, idx) => idx !== i));
    } else {
      const fi = i - secondaryImagePaths.length;
      setSecondaryImageFiles(prev => prev.filter((_, idx) => idx !== fi));
    }
  };

  const clearPrimary = () => {
    setPrimaryImageFile(null);
    setPrimaryImagePath(null);
    setPrimaryImageUrl(null);
  };

  // Reference shows ONE "Product Images" box. The first image is the main (primary) image and
  // the rest are secondary — stored in the same primary / secondary fields as before.
  const onImagesUpload = (picked: File[]) => {
    const files = picked.filter(validateImageFile);
    if (!files.length) return;
    let rest = files;
    if (!primaryPreview) {
      setPrimaryImageFile(files[0]);
      setPrimaryImagePath(null);
      setPrimaryImageUrl(null);
      rest = files.slice(1);
    }
    if (rest.length) setSecondaryImageFiles(prev => [...prev, ...rest]);
    clearFieldError('primaryImage');
    clearFieldError('secondaryImage');
  };
  const removeImage = (i: number) => {
    if (primaryPreview && i === 0) clearPrimary();
    else removeSecondary(primaryPreview ? i - 1 : i);
  };

  // Click a thumbnail → it becomes the main image and the old main joins the rest. The images
  // API takes one ordered list with is_primary, so saved images just swap places by path —
  // nothing is downloaded or re-uploaded.
  const makeMainImage = (i: number) => {
    if (!primaryPreview || i === 0) return;
    const k = i - 1;
    const nPaths = secondaryImagePaths.length;
    let paths = secondaryImagePaths, urls = secondaryImageUrls, files = secondaryImageFiles;
    // the old main joins the front of the rest
    if (primaryImageFile) files = [primaryImageFile, ...files];
    else if (primaryImagePath) { paths = [primaryImagePath, ...paths]; urls = [primaryImageUrl || resolveFileUrl(primaryImagePath), ...urls]; }
    const shift = primaryImageFile ? 0 : 1;   // the target moved one place if the old main was put in front of it
    if (k < nPaths) {
      const at = k + shift;
      setPrimaryImagePath(paths[at]); setPrimaryImageUrl(urls[at] ?? null); setPrimaryImageFile(null);
      paths = paths.filter((_, j) => j !== at); urls = urls.filter((_, j) => j !== at);
    } else {
      const at = k - nPaths + (primaryImageFile ? 1 : 0);
      setPrimaryImageFile(files[at]); setPrimaryImagePath(null); setPrimaryImageUrl(null);
      files = files.filter((_, j) => j !== at);
    }
    setSecondaryImagePaths(paths); setSecondaryImageUrls(urls); setSecondaryImageFiles(files);
  };

  const onAttachmentUpload = ([f]: File[]) => {
    if (!f || !validateAttachmentFile(f)) return;
    setProdAttachmentFile(f);
    setProdAttachmentPath(null);
    setProdAttachmentUrl(null);
  };
  const clearAttachment = () => {
    setProdAttachmentFile(null);
    setProdAttachmentPath(null);
    setProdAttachmentUrl(null);
  };

  const persistsImmediately = initialId != null;

  const commitVendorList = async (newList: VendorEntry[], successTitle: string, successMsg: string): Promise<boolean> => {
    const prevList = vendors;
    setVendors(newList);
    if (persistsImmediately && !(await autoPersistVendors(newList))) {
      setVendors(prevList);
      return false;
    }
    toast.success(successTitle, successMsg);
    return true;
  };

  const requestSegmentChange = async (v: string) => {
    if (v === segmentId || segChecking) return;

    if (productId) {
      setSegChecking(true);
      let usage: {
        in_po_or_spi?: boolean;
        latest_po_code?: string | null;
        latest_spi_code?: string | null;
        blocking_leads?: [
          { opp_code: string; lead_id: number; product_id: number; }
        ];
      } = {};
      try {
        usage = (await api.get(`/products/${productId}/usage`)).data?.data ?? {};
      } catch {
       
        toast.error('Could not verify', 'Please try again.');
        setSegChecking(false);
        return;
      }
      setSegChecking(false);

      if (usage.in_po_or_spi) {
        const used = [usage.latest_po_code, usage.latest_spi_code].filter(Boolean);
        toast.error('Segment locked', `This product is used in ${used.join(' and ')}.`);
        return;
      }
      if (usage.blocking_leads?.length) {
        toast.error('Segment locked', `Remove it from the product directory first ${usage.blocking_leads[0].opp_code}.`);
        return;
      }
    }

    if (vendors.length > 0) {
      setSegGatePending(v);
      return;
    }
    setSegmentId(v);
    clearFieldError('segmentId');
  };

  const applyPendingSegment = (pending: string) => {
    setSegmentId(pending);
    clearFieldError('segmentId');
    setSegGatePending('');
    toast.success('Segment changed', 'Save this step to persist it.');
  };

  const unmapForSegmentChange = async (v: VendorEntry) => {
    const pending = segGatePending;
    const ok = await confirm({
      title: 'Unmap supplier to change segment?',
      message: persistsImmediately
        ? `“${v.vendorName}” will be unmapped now. The segment change still needs Save & Next.`
        : `“${v.vendorName}” will be removed from the list.`,
      confirmLabel: 'Unmap',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    if (vendorEditingId === v.id) setVendorEditingId(null);
    const next = vendors.filter(row => row.id !== v.id);
    if (!(await commitVendorList(next, 'Supplier unmapped', `${v.vendorName} unmapped from this product`))) return;
    if (next.length === 0) applyPendingSegment(pending);
  };

  // Row delete in the Map Product Suppliers popup (reference svms-del).
  const unmapVendor = async (v: VendorEntry) => {
    const ok = await confirm({
      title: 'Unmap supplier?',
      message: persistsImmediately
        ? `“${v.vendorName}” will be unmapped from this product now.`
        : `“${v.vendorName}” will be removed from the list.`,
      confirmLabel: 'Unmap',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    if (vendorEditingId === v.id) setVendorEditingId(null);
    await commitVendorList(vendors.filter(row => row.id !== v.id), 'Supplier unmapped', `${v.vendorName} unmapped from this product`);
  };

  const saveVendorDraft = async () => {
    if (!canMapSupplier) {
      toast.error('GST rate required', 'Select a GST rate for this product (Sales Config step) before you can map a supplier — 0% is allowed.');
      return;
    }
    const errs: Record<string, string> = {};
    const missing: string[] = [];
    if (!vendorSelected)        { errs.vendor = 'Supplier is required'; missing.push('Vendor'); }
    if (String(vendorPurchasePrice ?? '').trim() === '') { errs.price = 'Purchase Price is required'; missing.push('Purchase Price'); }
    if (vendorIsIntl && !(parseFloat(vendorFxRate) > 0)) { errs.fx = 'Exchange Rate is required'; missing.push('Exchange Rate'); }
    if (missing.length || !vendorSelected) {
      setVendorErrors(errs);
      focusFirstVendorError();
      toast.error('Missing required fields', `Please fill: ${missing.join(', ')}`);
      return;
    }
    if (!(vendorPp >= 1)) {
      setVendorErrors({ price: 'Purchase Price must be 1 or greater' });
      focusFirstVendorError();
      toast.error('Invalid Purchase Price', 'Purchase Price must be 1 or greater.');
      return;
    }
    setVendorErrors({});

    const selId   = String(vendorSelected.id);
    const selCode = String(vendorSelected.code ?? '');
    const alreadyMapped = vendors.some(row =>
      row.id !== vendorEditingId &&
      ((row.vendorId && String(row.vendorId) === selId) ||
       (selCode && String(row.vendorCode) === selCode))
    );
    if (alreadyMapped) {
      toast.error('Already mapped', `${vendorSelected.name} is already mapped to this product.`);
      return;
    }

    if (segmentId) {
      const prodSeg = Number(segmentId);
      const vendorSegs = vendorSelected.segmentIds ?? [];
      if (!vendorSegs.includes(prodSeg)) {
        const segName = labelOf(optSegments, segmentId) || "this product's segment";
        toast.error('Segment mismatch', `${vendorSelected.name} does not deal in "${segName}". Only a supplier in the same segment as the product can be mapped.`);
        return;
      }
    }

    if (vendorEditingId) {
      const newList = vendors.map(row =>
        row.id !== vendorEditingId ? row : {
          ...row,
          vendorId:      vendorSelected.id,
          vendorCode:    vendorSelected.code,
          vendorName:    vendorSelected.name,
          website:       vendorSelected.website,
          contactPerson: vendorSelected.contact,
          contactNo:     vendorSelected.phone,
          email:         vendorSelected.email,
          designation:   vendorSelected.designation,
          purchasePrice: vendorPp,
          gstPct:        vendorIsIntl ? 0 : vendorGp,
          gstAmt:        vendorIsIntl ? 0 : vendorGsta,
          totalAmt:      vendorIsIntl ? vendorPp : vendorTota,
          origin:        vendorScope,
          currency:      vendorIsIntl ? vendorCurrency : undefined,
          exchangeRate:  vendorIsIntl ? vendorFx : undefined,
          inrAmount:     vendorIsIntl ? Number((vendorPp * vendorFx).toFixed(2)) : undefined,
        }
      );
      if (await commitVendorList(newList, 'Supplier updated', `${vendorSelected.name} mapping updated`)) {
        closeVendorDraft();
      }
      return;
    }

    const entry: VendorEntry = {
      id: String(Date.now()),
      vendorId: vendorSelected.id,
      productCode: productCode || 'P-NEW',
      vendorCode: vendorSelected.code,
      vendorName: vendorSelected.name,
      website: vendorSelected.website,
      contactPerson: vendorSelected.contact,
      contactNo: vendorSelected.phone,
      email: vendorSelected.email,
      designation: vendorSelected.designation,
      purchasePrice: vendorPp,
      gstPct: vendorIsIntl ? 0 : vendorGp,
      gstAmt: vendorIsIntl ? 0 : vendorGsta,
      totalAmt: vendorIsIntl ? vendorPp : vendorTota,
      origin: vendorScope,
      currency: vendorIsIntl ? vendorCurrency : undefined,
      exchangeRate: vendorIsIntl ? vendorFx : undefined,
      inrAmount: vendorIsIntl ? Number((vendorPp * vendorFx).toFixed(2)) : undefined,
      mapDate: today(),
      remarks: '',
    };
    const newList = [...vendors, entry];
    if (await commitVendorList(newList, 'Supplier mapped', `${entry.vendorName} added to this product`)) {
      closeVendorDraft();
    }
  };

  const openVendorEdit = (v: VendorEntry) => {
    setVendorEditingId(v.id);
    const opt = vendorOpts.find(o => (v.vendorId && o.id === String(v.vendorId)) || (v.vendorCode && o.code === v.vendorCode));
    setVendorSelectedCode(opt?.code ?? v.vendorCode);
    setVendorPurchasePrice(v.purchasePrice ? String(v.purchasePrice) : '');
    setVendorScope(v.origin ?? opt?.origin ?? 'domestic');
    setVendorCurrency(v.currency ?? opt?.currency ?? 'USD');
    setVendorFxRate(v.exchangeRate ? String(v.exchangeRate) : '');
    setVendorDraftOpen(true);
  };

  const closeVendorDraft = () => {
    setVendorDraftOpen(false);
    setVendorEditingId(null);
    setVendorSelectedCode('');
    setVendorPurchasePrice('');
    setVendorCurrency('USD');
    setVendorFxRate('');
    setVendorErrors({});
  };

  const closeSupplierPopup = () => {
    if (saving) return;
    setSupplierPopupOpen(false);
    if (supplierOnly) onClose();
  };

  const addGstRate = async () => {
    const val = newGstRate.trim();
    const num = Number(val);
    if (!val || isNaN(num) || num < 0 || num > 100) {
      toast.error('Invalid rate', 'Enter a GST % between 0 and 100');
      return;
    }
    if (optGst.some(o => Number(o.extra?.percentage) === num)) {
      toast.error('Duplicate rate', `${num}% already exists`);
      return;
    }
    setGstBusy(true);
    try {
      const res = await api.post<Record<string, unknown>>('/master/gst_percentage', { percentage: num, status: 'Active' });
      onMasterAdded('gst_percentage', res.data);
      setNewGstRate('');
      toast.success('Rate added', `${num}% added to the GST master`);
    } catch (e: unknown) {
      toast.error('Failed', extractError(e, 'Could not add the GST rate.'));
    } finally {
      setGstBusy(false);
    }
  };
  const removeGstRate = async (id: string) => {
    setGstBusy(true);
    try {
      await api.delete(`/master/gst_percentage/${id}`);
      setOptGst(prev => prev.filter(o => o.value !== id));
      if (gstId === id) setGstId('');
      if (gstMapValue === id) setGstMapValue('');
      toast.success('Rate removed', 'GST rate removed from the master');
    } catch (e: unknown) {
      toast.error('Failed', extractError(e, 'Could not remove the GST rate.'));
    } finally {
      setGstBusy(false);
    }
  };

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  useEffect(() => {
    type Row = { id: number | string; status?: string | null };
    type Bundle = {
      segments:           Array<Row & { title?: string | null }>;
      haz_class:          Array<Row & { name?: string | null }>;
      uom:                Array<Row & { title?: string | null; short_code?: string | null; unit_type?: string | null }>;
      hsn_codes:          Array<Row & { hsn_code?: string | null; description?: string | null }>;
      conditions:         Array<Row & { title?: string | null }>;
      packaging_material: Array<Row & { title?: string | null }>;
      gst_percentage:     Array<Row & { percentage?: number | string | null }>;
      vendors:            BundleVendorRow[];
    };

    const toOpt = <T extends Row>(rows: T[], labelKey: keyof T, extraKeys?: Array<keyof T>): MasterOpt[] =>
      (rows || []).map(r => {
        const extra: Record<string, unknown> = {};
        extraKeys?.forEach(k => { extra[k as string] = r[k]; });
        return { value: String(r.id), label: String(r[labelKey] ?? ''), extra };
      });

    const hydrate = (b: Bundle) => {
      setOptSegments(toOpt(b.segments, 'title', ['regulatory_status' as keyof Row])
        .map(o => ({ ...o, label: segmentLabel(o.label, o.extra?.regulatory_status as string), extra: { ...o.extra, name: o.label } })));
      setOptHazClasses(toOpt(b.haz_class,                         'name'));
      setOptUoms(
        toOpt(b.uom, 'title', ['short_code', 'unit_type'])
          .map(o => ({ ...o, label: o.label + (o.extra?.short_code ? ` (${o.extra.short_code})` : '') }))
      );
      setOptHsn(
        toOpt(b.hsn_codes, 'hsn_code', ['description'])
          .map(o => ({ ...o, label: o.label + (o.extra?.description ? ` — ${String(o.extra.description).slice(0, 40)}` : '') }))
      );
      setOptConditions(toOpt(b.conditions,                        'title'));
      setOptPackaging(toOpt(b.packaging_material,                 'title'));
      setOptGst(
        toOpt(b.gst_percentage, 'percentage', ['percentage'])
          .map(o => {
            const n = parseFloat(o.label);
            const clean = Number.isFinite(n) ? String(Number(n.toFixed(2))) : o.label;
            return { ...o, label: `${clean}%` };
          })
      );
      setVendorOpts(mapVendorRows(b.vendors));
    };

    const cached = readProductMasterBundle<Bundle>();
    if (cached) {
      hydrate(cached);
      setMastersLoading(false);
    }

    (async () => {
      try {
        const res = await api.get<Bundle>('/products/master-bundle');
        hydrate(res.data);
        writeProductMasterBundle(res.data);
      } catch {
      } finally {
        setMastersLoading(false);
      }
    })();
  }, []);

  const onMasterAdded = (slug: MasterSlug, row: Record<string, unknown>) => {
    const id = String(row.id ?? '');
    if (!id) return;
    bustAllMasterBundles();
    const labelOf = (key: string) => String(row[key] ?? '');
    switch (slug) {
      case 'segments':
        setOptSegments(prev => [...prev, { value: id, label: segmentLabel(labelOf('title'), labelOf('regulatory_status')), extra: { name: labelOf('title'), regulatory_status: labelOf('regulatory_status') } }]);
        void requestSegmentChange(id);
        break;
      case 'haz_class':
        setOptHazClasses(prev => [...prev, { value: id, label: labelOf('name') }]);
        setHazClassId(id);
        clearFieldError('hazClassId');
        break;
      case 'uom': {
        const short = labelOf('short_code');
        const title = labelOf('title');
        setOptUoms(prev => [...prev, { value: id, label: title + (short ? ` (${short})` : '') }]);
        setUomId(id);
        clearFieldError('uomId');
        break;
      }
      case 'hsn_codes': {
        const code = labelOf('hsn_code');
        const desc = labelOf('description');
        setOptHsn(prev => [...prev, { value: id, label: code + (desc ? ` — ${desc.slice(0, 40)}` : '') }]);
        setHsnId(id);
        clearFieldError('hsnId');
        break;
      }
      case 'conditions':
        setOptConditions(prev => [...prev, { value: id, label: labelOf('title') }]);
        setConditionId(id);
        clearFieldError('conditionId');
        break;
      case 'packaging_material':
        setOptPackaging(prev => [...prev, { value: id, label: labelOf('title') }]);
        setPackagingMaterialId(id);
        clearFieldError('packagingMaterialId');
        break;
      case 'gst_percentage': {
        const raw = labelOf('percentage');
        const n = parseFloat(raw);
        const clean = Number.isFinite(n) ? String(Number(n.toFixed(2))) : raw;
        setOptGst(prev => [...prev, { value: id, label: `${clean}%`, extra: { percentage: row.percentage } }]);
      }
        setGstId(id);
        clearFieldError('gstId');
        break;
    }
  };

  useEffect(() => {
    if (!initialId) return;
    (async () => {
      try {
        type ProductDto = {
          id: number; product_code?: string;
          name?: string; generic_name?: string; description?: string; brand?: string;
          segment_id?: number; haz_type?: string; haz_class_id?: number;
          uom_id?: number; hsn_id?: number; condition_id?: number;
          packaging_material_id?: number; confidential_info?: string;
          cold_chain?: boolean | null; cold_chain_temp_min?: string | number | null; cold_chain_temp_max?: string | number | null;
          expires_after_days?: number | null; best_before_days?: number | null; scrap_alert_days?: number | null; send_alert_days?: number | null;
          primary_image?: string | null; secondary_images?: string[] | null;
          primary_image_url?: string | null; secondary_images_url?: string[] | null;
          product_attachment?: string | null; product_attachment_url?: string | null;
          base_price?: string | number; gst_id?: number; mark_bottom?: string;
          net_weight?: string | number; gross_weight?: string | number;
          length_cm?: string | number; width_cm?: string | number; height_cm?: string | number;
          step_completed?: number;
          qc_records?: Array<{ id: number; qc_name: string; qc_purpose?: string; issued_by?: string; qa_testing_parameter?: string; min_acceptance_criteria?: string; attachment_path?: string; attachment_url?: string | null }>;
          vendor_maps?: Array<Record<string, unknown>>;
          segment_uploads?: { data?: any[] };
        };
        const p: ProductDto = initialProduct
          ? (initialProduct as ProductDto)
          : (await api.get<ProductDto>(`/products/${initialId}`)).data;
        setProductId(p.id);
        setProductCodeFromApi(p.product_code ?? '');
        setName(p.name ?? '');
        setGenericName(p.generic_name ?? '');
        setDescription(p.description ?? '');
        setBrand(p.brand ?? '');
        setSegmentId(p.segment_id ? String(p.segment_id) : '');
        setHazType(p.haz_type ?? '');
        setHazClassId(p.haz_class_id ? String(p.haz_class_id) : '');
        setUomId(p.uom_id ? String(p.uom_id) : '');
        setHsnId(p.hsn_id ? String(p.hsn_id) : '');
        setConditionId(p.condition_id ? String(p.condition_id) : '');
        setPackagingMaterialId(p.packaging_material_id ? String(p.packaging_material_id) : '');
        setConfidential(p.confidential_info ?? '');
        setColdChain(p.cold_chain ? 'Yes' : 'No');
        setColdChainMin(p.cold_chain_temp_min != null ? String(Number(p.cold_chain_temp_min)) : '');
        setColdChainMax(p.cold_chain_temp_max != null ? String(Number(p.cold_chain_temp_max)) : '');
        const day = (v?: number | null) => (v == null ? '' : String(v));
        setShelf({ exp: day(p.expires_after_days), best: day(p.best_before_days), scrap: day(p.scrap_alert_days), alert: day(p.send_alert_days) });
        setPrimaryImagePath(p.primary_image ?? null);
        setPrimaryImageUrl(p.primary_image_url ?? (p.primary_image ? resolveFileUrl(p.primary_image) : null));
        setPrimaryImageFile(null);
        setSecondaryImagePaths(p.secondary_images ?? []);
        setSecondaryImageUrls(p.secondary_images_url ?? (p.secondary_images ?? []).map(s => resolveFileUrl(s)));
        setSecondaryImageFiles([]);
        setProdAttachmentPath(p.product_attachment ?? null);
        setProdAttachmentUrl(p.product_attachment_url ?? (p.product_attachment ? resolveFileUrl(p.product_attachment) : null));
        setProdAttachmentFile(null);
        setBasePrice(p.base_price != null ? String(p.base_price) : '');
        setGstId(p.gst_id ? String(p.gst_id) : '');
        setMarkBottom(p.mark_bottom ?? '');
        setVendors((p.vendor_maps ?? []).map(v => ({
          id: String(v.id),
          vendorId: (v as Record<string, unknown>).vendor_id ? String((v as Record<string, unknown>).vendor_id) : '',
          productCode: p.product_code ?? '',
          vendorCode: String(
            (v.vendor as { vendor_code?: string | null } | null | undefined)?.vendor_code
            ?? v.vendor_code
            ?? ''
          ),
          vendorName: String(v.vendor_name ?? ''),
          website: String(v.vendor_website ?? ''),
          contactPerson: String(v.contact_person ?? ''),
          contactNo: String(v.contact_no ?? ''),
          email: String(v.email ?? ''),
          designation: String(v.designation ?? ''),
          purchasePrice: Number(v.purchase_price ?? 0),
          gstPct: Number(v.gst_percentage ?? 0),
          gstAmt: Number(v.gst_amount ?? 0),
          totalAmt: Number(v.total_amount ?? 0),
          origin: v.origin === 'international' ? 'international' : 'domestic',
          currency: v.currency_code ? String(v.currency_code) : undefined,
          exchangeRate: v.exchange_rate != null ? Number(v.exchange_rate) : undefined,
          inrAmount: v.inr_amount != null ? Number(v.inr_amount) : undefined,
          mapDate: v.map_date ? formatDate(String(v.map_date)) : '',
          remarks: String(v.remarks ?? ''),
        })));
      } catch {
        toast.error('Not found', 'Failed to load product. Closing…');
        setTimeout(onClose, 1200);
      } finally {
        setLoadingEdit(false);
      }
    })();
  }, [initialId]);

  const fileTag = (f: File | null) => (f ? `${f.name}:${f.size}:${f.lastModified}` : null);

  const buildCorePayload = (gstOverride?: string): Record<string, unknown> => ({
    name: name.trim(),
    generic_name: genericName.trim(),
    description: description.trim(),
    brand: brand.trim(),
    segment_id: segmentId ? Number(segmentId) : null,
    haz_type: hazType || null,
    haz_class_id: hazClassId ? Number(hazClassId) : null,
    uom_id: uomId ? Number(uomId) : null,
    hsn_id: hsnId ? Number(hsnId) : null,
    condition_id: conditionId ? Number(conditionId) : null,
    packaging_material_id: packagingMaterialId ? Number(packagingMaterialId) : null,
    confidential_info: confidential,
    cold_chain: coldChain === 'Yes',
    cold_chain_temp_min: coldChain === 'Yes' ? coldChainMin : '',
    cold_chain_temp_max: coldChain === 'Yes' ? coldChainMax : '',
    gst_id: (gstOverride ?? gstId) ? Number(gstOverride ?? gstId) : null,
    primary_image: primaryImagePath ?? '',
    primary_image_file: fileTag(primaryImageFile),
    secondary_images: secondaryImagePaths,
    secondary_image_files: secondaryImageFiles.map(fileTag),
    product_attachment: prodAttachmentPath ?? '',
    product_attachment_file: fileTag(prodAttachmentFile),
    shelf,
  });

  const savedCoreRef = useRef<Record<string, unknown> | null>(null);
  const coreBaselineArmedRef = useRef(false);

  const coreChangedKeys = (base: Record<string, unknown>, next: Record<string, unknown>): string[] =>
    Object.keys(next).filter(k => JSON.stringify(next[k]) !== JSON.stringify(base[k]));

  useEffect(() => {
    if (initialId && !loadingEdit) coreBaselineArmedRef.current = true;
  }, [initialId, loadingEdit]);

  useEffect(() => {
    if (!coreBaselineArmedRef.current || loadingEdit) return;
    const t = setTimeout(() => {
      savedCoreRef.current = buildCorePayload();
      coreBaselineArmedRef.current = false;
    }, 0);
    return () => clearTimeout(t);
  });

  const saveCore = async () => {
    const errs: Record<string, string> = {};
    if (!name.trim())            errs.name              = 'Product name is required';
    else if (name.length > PRODUCT_NAME_MAX)
      errs.name = `Product name must be ${PRODUCT_NAME_MAX} characters or fewer (currently ${name.length})`;
    if (!genericName.trim())     errs.genericName       = 'Generic name is required';
    else if (genericName.length > GENERIC_NAME_MAX)
      errs.genericName = `Generic name must be ${GENERIC_NAME_MAX} characters or fewer (currently ${genericName.length})`;
    if (!description.trim())     errs.description       = 'Printable description is required';
    else if (description.length > DESCRIPTION_MAX)
      errs.description = `Printable description must be ${DESCRIPTION_MAX.toLocaleString()} characters or fewer (currently ${description.length.toLocaleString()})`;
    else if (HAS_ANGLE_BRACKET_RE.test(description)) errs.description = 'HTML-like syntax (<, >) is not allowed';
    else if (SQL_INJECTION_RE.test(description))     errs.description = 'Suspicious SQL-like patterns are not allowed';
    if (!brand.trim())           errs.brand             = 'Make / Brand / Specifications is required';
    if (!segmentId)              errs.segmentId         = 'Segment is required';
    if (!hazType)                errs.hazType           = 'Haz / Non-Haz is required';
    if (hazType === 'Haz' && !hazClassId) errs.hazClassId = 'Haz Class is required when Haz Type is Haz';
    if (!uomId)                  errs.uomId             = 'UOM is required';
    if (!hsnId)                  errs.hsnId             = 'HSN / SAC Code is required';
    if (!conditionId)            errs.conditionId       = 'Condition is required';
    if (!packagingMaterialId)    errs.packagingMaterialId = 'Packaging Material is required';
    if (coldChain === 'Yes') {
      const lo = Number(coldChainMin), hi = Number(coldChainMax);
      if (coldChainMin === '' || coldChainMax === '') errs.coldChainTemp = 'Min and max temperature are required when Cold Chain is Yes';
      else if (!Number.isFinite(lo) || !Number.isFinite(hi)) errs.coldChainTemp = 'Temperature must be a number';
      else if (Math.abs(lo) > TEMP_LIMIT || Math.abs(hi) > TEMP_LIMIT) errs.coldChainTemp = `Temperature must be between -${TEMP_LIMIT} and ${TEMP_LIMIT} °C`;
      else if (lo > hi) errs.coldChainTemp = 'Min temperature cannot be greater than max';
    }
    // Product Inventory Details — same rules as the API: the three "before expiry" counts need
    // Expires After and must be smaller than it.
    if (!shelf.exp && (shelf.best || shelf.scrap || shelf.alert)) errs.shelf = 'Enter Expires After first — Best Before, Scrap Alert and Send Alert are counted back from it';
    else if ((['best', 'scrap', 'alert'] as const).some(k => shelfBad(k))) errs.shelf = 'Best Before, Scrap Alert and Send Alert must be less than Expires After';
    const hasPrimary = !!primaryImageFile || !!primaryImagePath;
    const hasSecondary = secondaryImageFiles.length > 0 || secondaryImagePaths.length > 0;
    if (!hasPrimary)   errs.primaryImage   = 'Primary image is required';
    if (!hasSecondary) errs.secondaryImage = 'At least one secondary image is required';
    if (Object.keys(errs).length) {
      setFieldErrors(errs);
      focusFirstError();
      if (errs.shelf && Object.keys(errs).length === 1) toast.error('Product Inventory Details', errs.shelf);
      else toast.error('Missing required fields', 'Please fix the highlighted fields');
      return;
    }
    setFieldErrors({});
    if (!productId) {
      if (!gstId) toast.info('GST is mandatory', 'Please select a GST rate from the GST Master — the product is created once GST is mapped.');
      setGstMapValue(gstId);
      setGstMasterOpen(false);
      setGstMapOpen(true);
      return;
    }
    await commitCore();
  };

  const commitCore = async (
    gstToCommit?: string,
    opts?: { advance?: boolean; successToast?: string },
  ): Promise<boolean> => {
    const advance = opts?.advance !== false;

    if (productId && savedCoreRef.current) {
      const next = buildCorePayload(gstToCommit);
      if (coreChangedKeys(savedCoreRef.current, next).length === 0) {
        if (opts?.successToast) toast.success('GST mapped', opts.successToast);
        if (advance) setTab('sales');
        return true;
      }
    }

    setSaving(true);
    try {
      const fd = new FormData();
      const put = (k: string, v: unknown) => {
        if (v === null || v === undefined) return;
        fd.append(k, typeof v === 'string' ? v : String(v));
      };
      if (productId) put('id', productId);
      put('name', name);
      put('generic_name', genericName);
      put('description', description);
      put('brand', brand);
      put('segment_id', segmentId ? Number(segmentId) : null);
      put('haz_type', hazType || null);
      put('haz_class_id', hazClassId ? Number(hazClassId) : null);
      put('uom_id', uomId ? Number(uomId) : null);
      put('hsn_id', hsnId ? Number(hsnId) : null);
      put('condition_id', conditionId ? Number(conditionId) : null);
      put('packaging_material_id', packagingMaterialId ? Number(packagingMaterialId) : null);
      put('confidential_info', confidential);
      put('cold_chain', coldChain === 'Yes' ? '1' : '0');
      put('cold_chain_temp_min', coldChain === 'Yes' ? coldChainMin : '');
      put('cold_chain_temp_max', coldChain === 'Yes' ? coldChainMax : '');
      if (gstToCommit) put('gst_id', Number(gstToCommit));

      // Product Images = ONE ordered list (API: images[i][file | path], images[i][is_primary]).
      // Main image first; saved images go back by path, new ones as files. Any saved image left
      // out of the list is deleted by the backend, so the list is always sent in full.
      let n = 0;
      const addImage = (path: string | null, file: File | null, primary: boolean) => {
        if (file) fd.append(`images[${n}][file]`, file);
        else if (path) fd.append(`images[${n}][path]`, path);
        else return;
        fd.append(`images[${n}][is_primary]`, primary ? '1' : '0');
        n++;
      };
      addImage(primaryImagePath, primaryImageFile, true);
      secondaryImagePaths.forEach(p => addImage(p, null, false));
      secondaryImageFiles.forEach(f => addImage(null, f, false));

      // Product Inventory Details (optional days; '' clears a saved value).
      put('expires_after_days', shelf.exp);
      put('best_before_days', shelf.best);
      put('scrap_alert_days', shelf.scrap);
      put('send_alert_days', shelf.alert);

      fd.append('product_attachment', prodAttachmentPath ?? '');
      if (prodAttachmentFile) fd.append('product_attachment_file', prodAttachmentFile);

      const res = await api.post<{
        id: number; product_code?: string;
        primary_image?: string | null; secondary_images?: string[] | null;
        primary_image_url?: string | null; secondary_images_url?: string[] | null;
        product_attachment?: string | null; product_attachment_url?: string | null;
        step_completed?: number;
      }>(
        '/products/step/core',
        fd,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );

      setProductId(res.data.id);
      setProductCodeFromApi(res.data.product_code ?? '');
      setPrimaryImagePath(res.data.primary_image ?? null);
      setPrimaryImageUrl(res.data.primary_image_url ?? (res.data.primary_image ? resolveFileUrl(res.data.primary_image) : null));
      setPrimaryImageFile(null);
      setSecondaryImagePaths(res.data.secondary_images ?? []);
      setSecondaryImageUrls(res.data.secondary_images_url ?? (res.data.secondary_images ?? []).map(s => resolveFileUrl(s)));
      setSecondaryImageFiles([]);
      setProdAttachmentPath(res.data.product_attachment ?? null);
      setProdAttachmentUrl(res.data.product_attachment_url ?? (res.data.product_attachment ? resolveFileUrl(res.data.product_attachment) : null));
      setProdAttachmentFile(null);
      coreBaselineArmedRef.current = true;

      if (isPurchaseDept) {
        onSaved(res.data.id, true);
        if (!gstToCommit) toast.success('Product saved', 'Product created successfully');
        return true;
      }
      onSaved(res.data.id, false);
      if (opts?.successToast) toast.success('Product updated', opts.successToast);
      else if (!gstToCommit) toast.success('Core saved', 'Product Core Information saved');
      if (advance) setTab('sales');
      return true;
    } catch (e: unknown) {
      const msg = extractError(e, 'Failed to save Core information.');
      toast.error('Save failed', msg);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openGstMap = async () => {
    if (!productId) {
      toast.error('Complete Core Information first', 'Save Product Core Information (Save & Next) before mapping a GST %.');
      return;
    }

    if (gstId) {
      setGstChecking(true);
      let usage: { gst_locked?: boolean; gst_lock_codes?: string[]; gst_lock_suppliers?: string[] } = {};
      try {
        usage = (await api.get(`/products/${productId}/usage`)).data?.data ?? {};
      } catch {
        toast.error('Could not verify', 'Please try again.');
        setGstChecking(false);
        return;
      }
      setGstChecking(false);

      if (usage.gst_locked) {
        const used = (usage.gst_lock_codes ?? []).filter(Boolean);
        const sups = (usage.gst_lock_suppliers ?? []).filter(Boolean);
        const supList = sups.slice(0, 2).join(', ') + (sups.length > 2 ? ` and ${sups.length - 2} more` : '');
        toast.error(
          'GST % locked',
          used.length
            ? `This product is used in ${used.join(' and ')} — its GST % can no longer be changed.`
            : sups.length
              ? `${supList} ${sups.length === 1 ? 'is' : 'are'} mapped to this product at this GST rate, so it can no longer be changed. Unmap ${sups.length === 1 ? 'it' : 'them'} first.`
              : 'This product is already used in a Purchase Order, Proforma Invoice or Supplier Invoice — its GST % can no longer be changed.',
        );
        return;
      }
    }

    setGstMapValue(gstId);
    setGstMasterOpen(false);
    setGstMapOpen(true);
  };

  const closeGstMap = () => {
    setGstMapOpen(false);
    if (!productId) {
      toast.info('GST % required', 'Map a GST % to add this product. Your details are kept — nothing is saved until GST is mapped.');
    }
  };

  const saveSales = async () => {
    if (!productId) {
      toast.error('Step blocked', 'Save Core information first.'); return;
    }
    const errs: Record<string, string> = {};
    if (!basePrice || basePriceNum <= 0) errs.basePrice  = 'Selling Price is required (must be greater than 0)';
    if (!gstId)                          errs.gstId      = 'GST is mandatory. Please select a valid GST rate from the GST Master.';
    if (Object.keys(errs).length) {
      setFieldErrors(errs);
      focusFirstError();
      if (errs.gstId && !errs.basePrice) {
        toast.error('GST is mandatory', 'Product cannot be saved because the GST field is mandatory. Please select a GST rate from the GST Master.');
      } else {
        toast.error('Missing required fields', 'Please fix the highlighted fields');
      }
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      await api.put(`/products/${productId}/step/sales`, {
        base_price: basePriceNum || null,
        gst_id: gstId ? Number(gstId) : null,
        gst_amount: gstAmt || null,
        total_price: totalPrice || null,
        mark_bottom: markBottom || null,
      });
      onSaved(productId, true);
      toast.success('Product saved', 'Product created successfully');
    } catch (e: unknown) {
      const msg = extractError(e, 'Failed to save Sales information.');
      toast.error('Save failed', msg);
    } finally {
      setSaving(false);
    }
  };

  const persistVendors = async (list: VendorEntry[]): Promise<boolean> => {
    if (!productId) return false;
    try {
      await api.put(`/products/${productId}/step/vendors`, {
        vendors: list.map(v => ({
          vendor_id: v.vendorId ? Number(v.vendorId) : null,
          vendor_code: v.vendorCode,
          vendor_name: v.vendorName,
          vendor_website: v.website,
          contact_person: v.contactPerson,
          contact_no: v.contactNo,
          email: v.email,
          designation: v.designation,
          origin: v.origin ?? 'domestic',
          currency: v.origin === 'international' ? (v.currency ?? 'USD') : null,
          exchange_rate: v.origin === 'international' ? (v.exchangeRate ?? null) : null,
          purchase_price: v.purchasePrice,
          gst_percentage: v.gstPct,
          gst_amount: v.gstAmt,
          total_amount: v.totalAmt,
          map_date: parseDmyToIso(v.mapDate),
          remarks: v.remarks,
        })),
      });
      return true;
    } catch (e: unknown) {
      toast.error('Save failed', extractError(e, 'Failed to save suppliers.'));
      return false;
    }
  };

  const autoPersistVendors = async (list: VendorEntry[]): Promise<boolean> => {
    if (!productId) return false;
    setSaving(true);
    const ok = await persistVendors(list);
    if (ok) onSaved(productId, false);
    setSaving(false);
    return ok;
  };

  const saveVendorsAndFinish = async () => {
    if (!productId) {
      toast.error('Step blocked', 'Save Core information first.'); return;
    }
    setFieldErrors({});
    setSaving(true);
    const ok = await persistVendors(vendors);
    if (ok) {
      onSaved(productId, true);
      toast.success('Product saved', vendors.length
        ? 'Suppliers mapped — product is now Active'
        : 'Saved with no suppliers — map one to activate the product.');
    }
    setSaving(false);
  };

  const readyFiredRef = useRef(false);
  useEffect(() => {
    if (readyFiredRef.current || loadingEdit || mastersLoading) return;
    readyFiredRef.current = true;
    onReady?.();
  }, [loadingEdit, mastersLoading, onReady]);

  const supplierPopupFiredRef = useRef(false);
  useEffect(() => {
    if (supplierOnly && !supplierPopupFiredRef.current && productId && !mastersLoading && !loadingEdit) {
      supplierPopupFiredRef.current = true;
      setSupplierPopupOpen(true);
    }
  }, [supplierOnly, productId, mastersLoading, loadingEdit]);

  return createPortal((
    <div className={`apm-backdrop ${supplierOnly ? 'apm-backdrop-supplieronly' : ''}`}>
      {supplierOnly && (loadingEdit || mastersLoading) && <SupplierSkeleton onClose={onClose} />}
      <div className={`apm-modal ${supplierOnly ? 'apm-modal-hidden' : ''}`} onClick={(e) => e.stopPropagation()}>
        {saving && <div className="apm-busy-veil" aria-hidden />}
        <div className="apm-head">
          <div className="apm-head-left">
            <div className="apm-head-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                <line x1="7" y1="7" x2="7.01" y2="7" />
              </svg>
            </div>
            <div>
              <div className="apm-title">
                {initialId ? 'Edit Product' : 'Add Product'}
                {initialId != null && headerProductCode && (
                  <span className="apm-title-code">— {headerProductCode}</span>
                )}
              </div>
              <div className="apm-sub">
                {initialId
                  ? 'Update this product’s details, pricing, GST and supplier mapping, then save your changes.'
                  : 'Create products with pricing, compliance, quality controls, and supplier mapping for procurement and sales readiness.'}
              </div>
            </div>
          </div>
          <div className="apm-head-actions">
            <Tooltip label={productId ? 'Map / manage GST %' : 'Save Product Core Information (Stage 1) before mapping a GST %'}>
              <button
                type="button"
                className="apm-head-btn"
                disabled={saving || gstChecking || !productId}
                onClick={() => { void openGstMap(); }}
              >
                {gstRow ? `GST ${gstPctNum}%` : 'GST (%)'}
              </button>
            </Tooltip>
            {!isSalesDept && (
              <Tooltip label={productId ? 'Map a supplier to this product' : 'Save Product Core Information (Stage 1) before mapping suppliers'}>
              <button
                type="button"
                className="apm-head-btn"
                disabled={saving || !productId}
                onClick={() => {
                  if (!productId) {
                    toast.error('Complete Core Information first', 'Save Product Core Information (Save & Next) before mapping suppliers.');
                    return;
                  }
                  if (!gstId) {
                    toast.error('Map GST % first', 'Map a GST % to this product before mapping suppliers (it drives the supplier GST calculation).');
                    return;
                  }
                  setSupplierPopupOpen(true);
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></svg>
                Map Supplier
              </button>
              </Tooltip>
            )}
            <button className="apm-close" onClick={onClose} aria-label="Close" disabled={saving}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
          </div>
        </div>

        <div className={`apm-stepper${isPurchaseDept ? ' apm-stepper--solo' : ''}`}>
          <StepperItem
            n={1}
            title="Product Core Information"
            sub="Identity, classification & general info"
            current={tab === 'core' ? 1 : 2}
            icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg>}
          />
          {!isPurchaseDept && (
            <>
              <div className={`apm-step-connector${tab !== 'core' ? ' done' : ''}`} />
              <StepperItem
                n={2}
                title="For Sales Department"
                sub="Pricing, GST & sales details"
                current={tab === 'core' ? 1 : 2}
                icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>}
              />
            </>
          )}
        </div>

        <div className="apm-body" ref={bodyRef}>
          {(mastersLoading || loadingEdit) ? (
            <FormSkeleton />
          ) : (
            <>
              {tab !== 'core' && (
                <PreviousStages
                  open={previousOpen}
                  onToggle={() => setPreviousOpen(v => !v)}
                  completed={1}
                  stages={[
                    {
                      name: 'Product Core Information',
                      tone: 'violet',
                      fields: [
                        { group: 'Product Identity', label: 'Product Name', value: name || '—' },
                        { group: 'Product Identity', label: 'Generic Name', value: genericName || '—' },
                        { group: 'Product Identity', label: 'Segment', value: labelOf(optSegments, segmentId), node: (() => { const o = optSegments.find(x => x.value === segmentId); return o ? <SegmentBadgeLine label={String(o.extra?.name ?? o.label)} status={o.extra?.regulatory_status as string} /> : undefined; })() },
                        { group: 'Product Identity', label: 'Edit Reference', value: initialId != null && headerProductCode ? headerProductCode : 'New Product' },
                        { group: 'Product General Information', label: 'Haz / Non Haz', value: hazType || '—' },
                        { group: 'Product General Information', label: 'Haz Class', value: hazType === 'Haz' ? labelOf(optHazClasses, hazClassId) : '—' },
                        { group: 'Product General Information', label: 'UOM', value: labelOf(optUoms, uomId) },
                        { group: 'Product General Information', label: 'HSN / SAC Code', value: labelOf(optHsn, hsnId) },
                        { group: 'Product General Information', label: 'Condition', value: labelOf(optConditions, conditionId) },
                        { group: 'Product General Information', label: 'Packaging Material', value: labelOf(optPackaging, packagingMaterialId) },
                        { group: 'Product General Information', label: 'Cold Chain', value: coldChain === 'Yes' ? 'Required' : 'Not required' },
                        { group: 'Product General Information', label: 'Temperature Range', value: coldChain === 'Yes' && coldChainMin !== '' && coldChainMax !== '' ? `${coldChainMin} to ${coldChainMax} °C` : '—' },
                        ...SHELF_FIELDS.map(f => ({ group: 'Product Inventory Details', label: f.label, value: shelf[f.key] ? `${shelf[f.key]} days` : '—' })),
                        { group: 'Attachments & Mapping', label: 'Product Images', value: (() => { const n = (primaryPreview ? 1 : 0) + secondaryPreviews.length; return n ? `${n} image${n !== 1 ? 's' : ''} uploaded` : '—'; })() },
                        { group: 'Attachments & Mapping', label: 'Product Attachment', value: attachmentName || '—' },
                        { group: 'Attachments & Mapping', label: 'Mapped GST %', value: optGst.find(o => o.value === gstId)?.label ?? '—' },
                        { group: 'Attachments & Mapping', label: 'Mapped Suppliers', value: vendors.length ? `${vendors.length} supplier${vendors.length !== 1 ? 's' : ''}` : '—' },
                        { group: 'Attachments & Mapping', label: 'Supplier Names', value: vendors.map(v => v.vendorName).filter(Boolean).join(', ') || '—', full: true },
                      ],
                    },
                  ]}
                />
              )}

              {tab === 'core' && (
                <>
                <SectionCard
                  tone="violet"
                  icon={
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg>
                  }
                  title="PRODUCT CORE INFORMATION"
                >
                  <Field label="Product Name" required icon={<i className="ri-product-hunt-line" />} error={fieldErrors.name}>
                    <input className="apm-input apm-input-mf" placeholder="Enter product name" maxLength={PRODUCT_NAME_MAX} value={name} onChange={e => handleProductNameChange(e.target.value, 'name', setName)} />
                  </Field>

                  <div className="apm-grid-2">
                    <Field label="Generic Name" required icon={<i className="ri-price-tag-3-line" />} error={fieldErrors.genericName}>
                      <input className="apm-input apm-input-mf" placeholder="Enter generic name" maxLength={GENERIC_NAME_MAX} value={genericName} onChange={e => handleProductNameChange(e.target.value, 'genericName', setGenericName)} />
                    </Field>
                    <Field label="Segment" required addNew onAdd={() => setQuickAdd('segments')} error={fieldErrors.segmentId}>
                      <SelectInput value={segmentId} onChange={(v) => { void requestSegmentChange(v); }} placeholder="Select Segment" disabled={segChecking}
                        options={optSegments.map(o => ({ value: o.value, label: String(o.extra?.name ?? o.label), badges: [{ text: '', reg: o.extra?.regulatory_status as string }] }))} />
                    </Field>
                  </div>

                  <div className="apm-grid-2">
                    <Field label="Product Printable Description" required icon={<i className="ri-file-text-line" />} error={fieldErrors.description}>
                      <div className="apm-ta-box">
                        <textarea
                          className="apm-input apm-input-mf apm-textarea"
                          placeholder="Enter printable description"
                          value={description}
                          onChange={e => handleDescriptionChange(e.target.value)}
                          rows={3}
                        />
                        <div className="apm-char-count">
                          {description.length.toLocaleString()} / {DESCRIPTION_MAX.toLocaleString()} characters
                        </div>
                      </div>
                    </Field>
                    <Field label="Make / Brand / Specifications" required icon={<i className="ri-store-2-line" />} error={fieldErrors.brand}>
                      <textarea className="apm-input apm-input-mf apm-textarea" placeholder="Make / Brand / Specifications" rows={3}
                        maxLength={BRAND_MAX} value={brand}
                        onChange={e => {
                          const v = e.target.value.slice(0, BRAND_MAX);
                          setBrand(v);
                          clearFieldError('brand');
                          if (e.target.value.length > BRAND_MAX) {
                            setFieldErrors(prev => ({
                              ...prev,
                              brand: `Must be ${BRAND_MAX} characters or fewer — the extra characters were not added`,
                            }));
                          }
                        }} />
                    </Field>
                  </div>

                  <div className="apm-grid-2">
                    <UploadDropzone
                      label="Product Images"
                      required
                      error={fieldErrors.primaryImage
                        ? 'Add at least 2 product images — the first one is the main image'
                        : fieldErrors.secondaryImage ? 'Add at least one more image — the first one is the main image' : undefined}
                      hint="Click to upload"
                      sub="PNG or JPG · you can add multiple images · the first one is the main image"
                      multiple
                      mainFirst={!!primaryPreview}
                      preview={[...(primaryPreview ? [primaryPreview] : []), ...secondaryPreviews]}
                      onPick={onImagesUpload}
                      onRemove={removeImage}
                      onMakeMain={makeMainImage}
                    />
                    <UploadDropzone
                      label="Product Attachment"
                      hint="Click to upload"
                      sub="PDF, Word or image file"
                      multiple={false}
                      fileMode
                      fileName={attachmentName}
                      accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.gif,.webp,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/gif,image/webp"
                      preview={attachmentPreview ? [attachmentPreview] : []}
                      onPick={onAttachmentUpload}
                      onRemove={clearAttachment}
                    />
                  </div>

                </SectionCard>

                <SectionCard
                  tone="violet"
                  icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /></svg>}
                  title="PRODUCT GENERAL INFORMATION"
                >
                    <div className="apm-grid-3">
                      <Field label="Haz / Non Haz" required error={fieldErrors.hazType}>
                        <SelectInput
                          value={hazType}
                          onChange={(v) => {
                            setHazType(v);
                            clearFieldError('hazType');
                            if (v !== 'Haz') {
                              setHazClassId('');
                              clearFieldError('hazClassId');
                            }
                          }}
                          placeholder="Select Haz / Non Haz"
                          options={HAZ_TYPES}
                        />
                      </Field>
                      {/* Always open, as in the Figma: picking a class marks the product Haz
                          (switching back to Non-Haz still clears the class). */}
                      <Field
                        label="Haz Class"
                        required={hazType === 'Haz'}
                        addNew
                        onAdd={() => setQuickAdd('haz_class')}
                        error={fieldErrors.hazClassId}
                      >
                        <SelectInput
                          value={hazClassId}
                          onChange={(v) => {
                            setHazClassId(v);
                            clearFieldError('hazClassId');
                            if (v && hazType !== 'Haz') { setHazType('Haz'); clearFieldError('hazType'); }
                          }}
                          placeholder="Select Haz Class"
                          options={optHazClasses}
                        />
                      </Field>
                      <Field label="UOM" required addNew onAdd={() => setQuickAdd('uom')} error={fieldErrors.uomId}>
                        <SelectInput value={uomId} onChange={(v) => { setUomId(v); clearFieldError('uomId'); }} placeholder="Select UOM" options={optUoms} />
                      </Field>
                    </div>
                    <div className="apm-grid-3">
                      <Field label="HSN / SAC Code" required addNew onAdd={() => setQuickAdd('hsn_codes')} error={fieldErrors.hsnId}>
                        <SelectInput value={hsnId} onChange={(v) => { setHsnId(v); clearFieldError('hsnId'); }} placeholder="Select HSN / SAC Code" options={optHsn} />
                      </Field>
                      <Field label="Condition" required addNew onAdd={() => setQuickAdd('conditions')} error={fieldErrors.conditionId}>
                        <SelectInput value={conditionId} onChange={(v) => { setConditionId(v); clearFieldError('conditionId'); }} placeholder="Select Condition" options={optConditions} />
                      </Field>
                      <Field label="Packaging Material" required addNew onAdd={() => setQuickAdd('packaging_material')} error={fieldErrors.packagingMaterialId}>
                        <SelectInput value={packagingMaterialId} onChange={(v) => { setPackagingMaterialId(v); clearFieldError('packagingMaterialId'); }} placeholder="Select Packaging Material" options={optPackaging} />
                      </Field>
                    </div>
                    <div className={`apm-coldchain-box${coldChain === 'Yes' ? ' is-on' : ''}`}>
                      <div className="apm-grid-3">
                        <Field label="Cold Chain" required>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={coldChain === 'Yes'}
                            className={`apm-switch${coldChain === 'Yes' ? ' is-on' : ''}`}
                            onClick={() => {
                              const v = coldChain === 'Yes' ? 'No' : 'Yes';
                              setColdChain(v);
                              if (v !== 'Yes') {
                                setColdChainMin('');
                                setColdChainMax('');
                                clearFieldError('coldChainTemp');
                              }
                            }}
                          >
                            <span className="apm-switch-track"><span className="apm-switch-knob" /></span>
                            <span className="apm-switch-txt">{coldChain === 'Yes' ? 'Yes — cold chain required' : 'No — not required'}</span>
                          </button>
                        </Field>
                        <div className="apm-span-2">
                          {/* Figma: the label stays normal (with *); the presets are buttons that switch
                              Cold Chain on and fill Min / Max; only the two inputs lock while it is off. */}
                          <Field
                            label="Temperature Range"
                            required
                            error={fieldErrors.coldChainTemp}
                            labelExtra={
                              <span className="apm-temp-presets">
                                {COLD_CHAIN_PRESETS.map(pr => (
                                  <button key={pr.label} type="button" disabled={coldChain !== 'Yes'}
                                    className={`apm-temp-chip${coldChain === 'Yes' && coldChainMin === String(pr.min) && coldChainMax === String(pr.max) ? ' is-on' : ''}`}
                                    onClick={() => { setColdChainMin(String(pr.min)); setColdChainMax(String(pr.max)); clearFieldError('coldChainTemp'); }}>
                                    <b>{pr.label}</b> {pr.min}…{pr.max}°C
                                  </button>
                                ))}
                              </span>
                            }
                          >
                            <div className="apm-temp-range">
                              <div className="apm-temp-input">
                                <svg className="apm-temp-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z" /></svg>
                                <input
                                  className="apm-input apm-input-mf"
                                  type="number"
                                  step="0.1"
                                  min={-TEMP_LIMIT}
                                  max={TEMP_LIMIT}
                                  placeholder="Min"
                                  value={coldChainMin}
                                  disabled={coldChain !== 'Yes'}
                                  onChange={e => { setColdChainMin(e.target.value); clearFieldError('coldChainTemp'); }}
                                />
                                <span className="apm-temp-unit">°C</span>
                              </div>
                              <span className="apm-temp-to">to</span>
                              <div className="apm-temp-input">
                                <svg className="apm-temp-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z" /></svg>
                                <input
                                  className="apm-input apm-input-mf"
                                  type="number"
                                  step="0.1"
                                  min={-TEMP_LIMIT}
                                  max={TEMP_LIMIT}
                                  placeholder="Max"
                                  value={coldChainMax}
                                  disabled={coldChain !== 'Yes'}
                                  onChange={e => { setColdChainMax(e.target.value); clearFieldError('coldChainTemp'); }}
                                />
                                <span className="apm-temp-unit">°C</span>
                              </div>
                            </div>
                          </Field>
                        </div>
                      </div>
                      <div className="apm-coldchain-hint">
                        {coldChain === 'Yes'
                          ? 'Product must be stored and transported within this temperature range.'
                          : 'Set whether this product needs cold chain and the minimum and maximum temperature it must be held at.'}
                      </div>
                    </div>
                    <Field label="Confidential Info" icon={<i className="ri-lock-2-line" />}>
                      <div className="apm-ta-box">
                        <textarea
                          className="apm-input apm-input-mf apm-textarea"
                          placeholder="Confidential information"
                          value={confidential}
                          onChange={e => handleConfidentialChange(e.target.value)}
                          maxLength={CONFIDENTIAL_MAX}
                          rows={4}
                        />
                        <div className="apm-char-count">
                          {confidential.length.toLocaleString()} / {CONFIDENTIAL_MAX.toLocaleString()} characters
                        </div>
                      </div>
                    </Field>
                </SectionCard>

                <SectionCard
                  tone="violet"
                  icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>}
                  title="PRODUCT INVENTORY DETAILS"
                  badge={<span className="apm-opt">Optional</span>}
                >
                  <div className="apm-shelf">
                    {SHELF_FIELDS.map(f => (
                      <div key={f.key} className={`apm-shelf-f${shelfBad(f.key) ? ' is-err' : ''}`}>
                        <span className="apm-field-label">
                          {f.label}
                          <Tooltip label={f.tip}><span className="apm-shelf-q">?</span></Tooltip>
                        </span>
                        <div className="apm-shelf-in">
                          <input
                            className="apm-input"
                            type="number"
                            min={0}
                            step={1}
                            placeholder="0"
                            value={shelf[f.key]}
                            onChange={e => {
                              const v = e.target.value.replace(/[^0-9]/g, '');
                              setShelf(prev => ({ ...prev, [f.key]: v }));
                            }}
                          />
                          <span className="apm-shelf-u">days</span>
                        </div>
                        <span className="apm-shelf-h">{f.help}</span>
                      </div>
                    ))}
                  </div>
                  <div className={`apm-shelf-hint${SHELF_FIELDS.some(f => shelfBad(f.key)) ? ' is-err' : ''}`}>
                    All fields are optional. Expires After is counted from the date stock is received; Best Before, Scrap Alert and Send Alert are counted back from that expiry date, so each must be less than Expires After.
                  </div>
                </SectionCard>

                </>
              )}

              {tab === 'sales' && (
                <SectionCard
                  tone="violet"
                  icon={
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                    </svg>
                  }
                  title="FOR SALES DEPARTMENT"
                >
                  <div className="apm-grid-2">
                    <Field label="Product Selling Price (Without GST)" error={fieldErrors.basePrice}>
                      <input className="apm-input" placeholder="Enter base price" type="number" value={basePrice} onChange={e => { setBasePrice(e.target.value); clearFieldError('basePrice'); }} />
                    </Field>
                    <Field label="GST %" auto autoLabel="Mapped" error={fieldErrors.gstId}>
                      <Tooltip label='Use the "GST (%)" button at the top to map GST'>
                        <div className="apm-gstlock">
                          <input
                            className="apm-input"
                            value={optGst.find(o => o.value === gstId)?.label ?? ''}
                            readOnly
                            tabIndex={-1}
                            placeholder="Map GST % from the header GST button"
                          />
                          <svg className="apm-gstlock-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
                        </div>
                      </Tooltip>
                    </Field>
                  </div>
                  <div className="apm-grid-2">
                    <Field label="GST Amount">
                      <input className="apm-input apm-calc" value={gstAmt} readOnly tabIndex={-1} />
                    </Field>
                    <Field label="Total Selling Price">
                      <input className="apm-input apm-calc" value={totalPrice} readOnly tabIndex={-1} />
                    </Field>
                  </div>
                </SectionCard>
              )}
            </>
          )}

          {supplierPopupOpen && createPortal((
            <div className="apm-sup-overlay">
              <div className="apm-sup-modal apm-sup--map" onClick={(e) => e.stopPropagation()}>
                <div className="apm-sup-head">
                  <div className="apm-sup-head-ico">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><line x1="20" y1="8" x2="20" y2="14" /><line x1="23" y1="11" x2="17" y2="11" /></svg>
                  </div>
                  <div className="apm-sup-head-txt">
                    <div className="apm-sup-title">Map Product Suppliers{headerProductCode ? ` · ${headerProductCode}` : ''}</div>
                    <div className="apm-sup-sub">{name ? `${name.length > 60 ? `${name.slice(0, 60)}…` : name} — link suppliers with price & GST.` : 'Link suppliers with price & GST.'}</div>
                  </div>
                  <button className="apm-sup-close" onClick={closeSupplierPopup} disabled={saving} aria-label="Close">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                  </button>
                </div>
                <div className="apm-sup-body">
              <div className="apm-sup-card">
              <div className="apm-sup-bar">
                <span className="apm-sup-card-ico">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><line x1="20" y1="8" x2="20" y2="14" /><line x1="23" y1="11" x2="17" y2="11" /></svg>
                </span>
                <span className="apm-sup-card-tw">
                  <span className="apm-sup-card-title">Mapped Product Suppliers {supRows.length > 0 && <span className="apm-sup-card-count">{supRows.length}</span>}</span>
                </span>
                <Tooltip
                  label="Select a GST rate for this product (Sales Config) before mapping a supplier."
                  disabled={canMapSupplier}
                >
                <button
                  type="button"
                  className="apm-sup-map"
                  disabled={!canMapSupplier || saving}
                  onClick={() => {
                    if (!canMapSupplier) {
                      toast.error('GST rate required', 'Select a GST rate for this product (Sales Config step) before you can map a supplier — 0% is allowed.');
                      return;
                    }
                    setVendorMapGateOpen(true);
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                  Map Supplier
                </button>
                </Tooltip>
              </div>

              {vendorDraftOpen && createPortal((
                <div className="apm-mv-backdrop">
                  <div className="apm-mv-popup">
                    <div className="apm-mv-popup-head">
                      <div className="apm-mv-popup-title">
                        <span className="apm-mv-popup-ico">
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></svg>
                        </span>
                        <div className="apm-mv-popup-htxt">
                          <div className="apm-mv-popup-title-main">
                            {vendorEditingId ? 'Edit Mapped Supplier' : 'Map Supplier'}
                            <span className={`apm-mv-origin ${vendorIsIntl ? 'is-intl' : 'is-dom'}`}>
                              {vendorIsIntl ? <IcoGlobe /> : <IcoFlag />}
                              {vendorIsIntl ? 'International' : 'Domestic'}
                            </span>
                          </div>
                          <div className="apm-mv-popup-title-sub">
                            {vendorIsIntl ? 'Link an overseas supplier with its price in foreign currency for ' : 'Link an Indian supplier with price & GST for '}
                            {name ? <b>{name.length > 70 ? `${name.slice(0, 70)}…` : name}</b> : 'this product'}
                          </div>
                        </div>
                      </div>
                      <button className="apm-close apm-mv-close" onClick={closeVendorDraft} disabled={saving} aria-label="Close">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                      </button>
                    </div>

                    <div className="apm-mv-popup-body" ref={vendorBodyRef}>
                      <div className="apm-mv-sec">
                        {vendorIsIntl ? <IcoGlobe /> : <IcoFlag />}
                        Supplier Details
                      </div>
                      <div className="apm-mv-grid apm-mv-grid-sup">
                        <Field
                          label="Supplier Name"
                          required
                          error={vendorErrors.vendor}
                          addNew
                          addTitle="Add a new supplier"
                          onAdd={() => setSupplierGateOpen(true)}
                        >
                          <SelectInput value={vendorSelectedCode} onChange={(v) => { setVendorSelectedCode(v); clearVendorError('vendor'); }} placeholder="Select Supplier Name"
                            disabled={saving}
                            emptyText={segmentId
                              ? `No ${vendorIsIntl ? 'international' : 'domestic'} supplier in "${String(optSegments.find(o => o.value === segmentId)?.extra?.name ?? '') || "this product's segment"}" yet - add one with +`
                              : 'No suppliers available'}
                            // Each row: "S-006" code chip, the supplier name, and its supplier type badge
                            // ("Material/ Goods") on the right - the same in the list and the selected value.
                            options={vendorPickOpts.map(v => ({
                              value: v.code,
                              code: v.code ? formatSupplierCode(v.code) : undefined,
                              label: v.name,
                              badges: v.type ? [{ text: v.type, tone: 'gray' as const }] : [],
                            }))}
                          />
                        </Field>
                        <Field label="Supplier Code" auto>
                          <input className="apm-input apm-readonly" value={vendorSelected ? formatSupplierCode(vendorSelected.code) : ''} readOnly placeholder="Auto-fills from supplier" />
                        </Field>
                        <Field label="Supplier Type" auto>
                          <input className="apm-input apm-readonly" value={vendorSelected ? (vendorSelected.type || '—') : ''} readOnly placeholder="—" />
                        </Field>

                        {vendorIsIntl ? (
                          <>
                            <Field label="Country" auto>
                              <input className="apm-input apm-readonly" value={vendorSelected ? (vendorSelected.country || '—') : ''} readOnly placeholder="—" />
                            </Field>
                            <Field label="City / Region" auto>
                              <input className="apm-input apm-readonly" value={vendorSelected ? (vendorSelected.city || '—') : ''} readOnly placeholder="—" />
                            </Field>
                          </>
                        ) : (
                          <Field label="State" auto>
                            <input className="apm-input apm-readonly" value={vendorSelected ? (vendorSelected.state || '—') : ''} readOnly placeholder="—" />
                          </Field>
                        )}
                        <Field label="Contact Person" auto>
                          <input className="apm-input apm-readonly" value={vendorSelected?.contact ?? ''} readOnly placeholder="—" />
                        </Field>
                      </div>

                      <div className="apm-mv-sec">
                        {vendorIsIntl ? <IcoGlobe /> : <b className="apm-mv-sec-rs" aria-hidden>₹</b>}
                        {vendorIsIntl ? 'Price & Currency' : 'Price & GST'}
                        {vendorIsIntl && <span className="apm-mv-sec-note">No GST — overseas supplier</span>}
                      </div>
                      <div className="apm-mv-grid">
                        {vendorIsIntl ? (
                          <>
                            <Field label="Currency" required>
                              <SelectInput
                                value={vendorCurrency}
                                onChange={setVendorCurrency}
                                placeholder="Select currency"
                                options={INTL_CURRENCIES.map(c => ({ value: c, label: c }))}
                              />
                            </Field>
                            <Field label={`Price (${vendorCurrency})`} required error={vendorErrors.price}>
                              <input className="apm-input" type="number" placeholder="Price in supplier currency"
                                value={vendorPurchasePrice} onChange={e => { setVendorPurchasePrice(e.target.value); clearVendorError('price'); }} disabled={saving} />
                            </Field>
                            <Field label={`Exchange Rate (₹ per ${vendorCurrency})`} required error={vendorErrors.fx}>
                              <input className="apm-input" type="number" placeholder="e.g. 83.50"
                                value={vendorFxRate} onChange={e => { setVendorFxRate(e.target.value); clearVendorError('fx'); }} disabled={saving} />
                            </Field>
                            <Field label="INR Equivalent (₹)" auto>
                              <div className="apm-input-icon">
                                <input className="apm-input apm-readonly"
                                  value={vendorPurchasePrice.trim() === '' || !vendorFx ? '' : (vendorPp * vendorFx).toFixed(2)}
                                  readOnly placeholder="Auto-computed" />
                              </div>
                            </Field>
                          </>
                        ) : (
                          <>
                            <Field label="Price (₹)" required error={vendorErrors.price}>
                              <input className="apm-input" type="number" placeholder="Enter purchase price" value={vendorPurchasePrice} onChange={e => { setVendorPurchasePrice(e.target.value); clearVendorError('price'); }} disabled={saving} />
                            </Field>

                            <Field label="GST %" auto autoLabel="Mapped">
                              <Tooltip label="GST % comes from the product's Sales Config (Step 2)">
                                <input className="apm-input apm-readonly" value={gstPctStr || '—'} readOnly />
                              </Tooltip>
                            </Field>
                            <Field label="GST Amount (₹)" auto>
                              <input className="apm-input apm-readonly" value={vendorPurchasePrice.trim() === '' ? '' : vendorGsta.toFixed(2)} readOnly placeholder="Auto-computed" />
                            </Field>
                            <Field label="Total Amount (₹)" auto>
                              <input className="apm-input apm-readonly" value={vendorPurchasePrice.trim() === '' ? '' : vendorTota.toFixed(2)} readOnly placeholder="Auto-computed" />
                            </Field>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="apm-mv-popup-foot">
                      {!vendorEditingId && (
                        <button className="apm-btn-back" onClick={() => { closeVendorDraft(); setVendorMapGateOpen(true); }} disabled={saving}>
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 6 9 12 15 18" /></svg>
                          Back
                        </button>
                      )}
                      <div className="apm-mv-foot-right">
                        <button className="apm-btn-ghost" onClick={closeVendorDraft} disabled={saving}>Cancel</button>
                        <button className="apm-btn-primary" onClick={saveVendorDraft} disabled={saving}>
                          {saving ? <span className="apm-spinner" /> : (
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" className="apm-btn-tick"><polyline points="20 6 9 17 4 12" /></svg>
                          )}
                          {saving ? 'Saving…' : (vendorEditingId ? 'Save Changes' : 'Save')}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ), document.body)}
              {createPortal((
                <>
                  {supplierGateOpen && (
                    <Suspense fallback={null}>
                      <SupplierScopeGate
                        noOutsideClose
                        onClose={() => setSupplierGateOpen(false)}
                        onChoose={(scope) => { setSupplierGateOpen(false); setSupplierAddScope(scope); }}
                      />
                    </Suspense>
                  )}

                  {vendorMapGateOpen && (
                    <Suspense fallback={null}>
                      <SupplierScopeGate
                        noOutsideClose
                        title="Map Existing Supplier"
                        subtitle="Choose the supplier&rsquo;s origin to continue"
                        onClose={() => setVendorMapGateOpen(false)}
                        onChoose={(scope) => {
                          setVendorMapGateOpen(false);
                          setVendorScope(scope);
                          setVendorSelectedCode('');
                          setVendorPurchasePrice('');
                          setVendorFxRate('');
                          setVendorDraftOpen(true);
                        }}
                      />
                    </Suspense>
                  )}

                  {supplierAddScope !== null && (
                    <Suspense fallback={null}>
                      <AddVendorModal
                        scope={supplierAddScope}
                        canMapProducts={false}
                        onClose={() => setSupplierAddScope(null)}
                        onSubmit={(payload) => {
                          setSupplierAddScope(null);
                          void refreshVendorOpts(payload.companyName);
                        }}
                      />
                    </Suspense>
                  )}
                </>
              ), document.body)}

              {vendors.length === 0 ? (
                <div className="apm-sup-empty">
                  <span className="apm-sup-empty__ico">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></svg>
                  </span>
                  <b>No suppliers mapped yet</b>
                  <small>Use <em>Map Supplier</em> to link a <em>Domestic</em> supplier (price with GST) or an <em>International</em> supplier (price in its currency) to this product.</small>
                </div>
              ) : (
                <div className="apm-sup-tablewrap">
                  <table className="apm-sup-table">
                    <thead>
                      <tr>
                        <th className="c">Sr. No</th><th>Supplier</th><th className="c">Supplier Origin</th><th>State / Country</th><th>Contact Person</th>
                        <th>Price</th><th className="c">GST (%)</th><th>GST Value</th><th>Total Cost</th><th className="c">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {supRows.map(({ v, opt }, i) => {
                        return (
                        <tr key={v.id}>
                          <td className="c"><span className="apm-sup-sr">{i + 1}</span></td>
                          <td>
                            <div className="apm-sup-who">
                              {v.vendorName.length > 26
                                ? <Tooltip label={v.vendorName}><span className="apm-sup-who-n">{v.vendorName.slice(0, 26) + '…'}</span></Tooltip>
                                : <span className="apm-sup-who-n">{v.vendorName || '—'}</span>}
                              <span className="apm-sup-who-c">{formatSupplierCode(v.vendorCode)}</span>
                            </div>
                          </td>
                          <td className="c"><OriginCell v={v} /></td>
                          <td><PlaceCell v={v} opt={opt} /></td>
                          <td>{v.contactPerson || '—'}</td>
                          <td><PriceCell v={v} /></td>
                          <td className="c">{isIntlEntry(v) ? <GstPctCell v={v} /> : <span className="apm-sup-gstp"><GstPctCell v={v} /></span>}</td>
                          <td><GstValueCell v={v} /></td>
                          <td className="apm-sup-ctotal"><TotalCell v={v} /></td>
                          <td className="c">
                            <div className="apm-sup-actions">
                              <Tooltip label="Edit supplier">
                                <button type="button" className="apm-sup-edit" aria-label="Edit supplier" disabled={saving} onClick={() => openVendorEdit(v)}>
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
                                </button>
                              </Tooltip>
                              <Tooltip label="Unmap supplier">
                                <button type="button" className="apm-sup-unmap" aria-label="Unmap supplier" disabled={saving} onClick={() => { void unmapVendor(v); }}>
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4h6v2" /></svg>
                                </button>
                              </Tooltip>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              </div>
                </div>
                <div className="apm-sup-foot">
                  <span className="apm-sup-foot-note">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>
                    {headerProductCode ? <>Changes apply to <b>{headerProductCode}</b></> : 'Changes apply to this product'}
                  </span>
                  <div className="apm-sup-foot-btns">
                    <button className="apm-btn-ghost" onClick={closeSupplierPopup} disabled={saving}>Cancel</button>
                    {/* Each map / edit / unmap is already saved when it happens, so in
                        edit mode Save Suppliers just closes; a new product saves here. */}
                    <button className="apm-btn-primary" onClick={persistsImmediately ? closeSupplierPopup : saveVendorsAndFinish} disabled={saving}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                      {saving ? 'Saving…' : 'Save Suppliers'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ), document.body)}
        </div>

        <div className="apm-foot">
          <div className="apm-foot-left">
            <span className="apm-req-hint">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>
              Fields marked <span className="apm-req">*</span> are required
            </span>
          </div>
          <div className="apm-foot-right">
            {tab === 'core' && (
              <button className="apm-btn-outline apm-btn-cancel" disabled={saving} onClick={onClose}>Cancel</button>
            )}
            {tab === 'sales' && (
              <button
                className="apm-btn-outline apm-btn-cancel"
                disabled={saving}
                onClick={() => setTab('core')}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
                Previous
              </button>
            )}
            <button
              className="apm-btn-primary"
              disabled={saving || loadingEdit || mastersLoading}
              onClick={() => {
                if (tab === 'core') saveCore();
                else                saveSales();
              }}
            >
              {saving ? <span className="apm-spinner" /> : null}
              {!saving && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" /></svg>}
              {saving ? 'Saving…' : (tab === 'core' ? (isPurchaseDept ? <>Save &amp; Close</> : <>Save &amp; Next</>) : (initialId != null ? <>Update Product</> : <>Submit Product</>))}
              {!saving && tab === 'core' && !isPurchaseDept && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6" /></svg>}
            </button>
          </div>
        </div>
      </div>

      {segGatePending && createPortal((
        <div className="apm-sup-overlay">
          <div className="apm-sup-modal" onClick={(e) => e.stopPropagation()}>
            <div className="apm-sup-head">
              <div className="apm-sup-head-ico">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
              </div>
              <div className="apm-sup-head-txt">
                <div className="apm-sup-title">Suppliers are mapped to this segment</div>
                <div className="apm-sup-sub">Unmap them before moving this product to another segment</div>
              </div>
              <button className="apm-sup-close" onClick={() => setSegGatePending('')} disabled={saving} aria-label="Close">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            <div className="apm-sup-body">
              <div className="apm-seg-gate-note">
                <i className="ri-error-warning-line" />
                <span>
                  <b>{vendors.length}</b> supplier{vendors.length !== 1 ? 's' : ''} mapped under{' '}
                  <b>{labelOf(optSegments, segmentId)}</b>. Unmap {vendors.length !== 1 ? 'them' : 'it'} to move this
                  product to <b>{labelOf(optSegments, segGatePending)}</b>.
                </span>
              </div>
              <div className="apm-sup-tablewrap">
                <table className="apm-sup-table">
                  <thead>
                    <tr>
                      <th>Sr No</th><th>Supplier</th><th>Code</th><th>Type</th><th>Origin</th><th>State / Country</th><th>Contact</th>
                      <th>Price</th><th>GST %</th><th>GST Value</th><th>Total</th><th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vendors.map((v, i) => {
                      const opt = vendorOpts.find(o => (v.vendorId && o.id === String(v.vendorId)) || (v.vendorCode && o.code === v.vendorCode));
                      return (
                      <tr key={v.id}>
                        <td><span className="apm-sup-sr">{String(i + 1).padStart(2, '0')}</span></td>
                        <td className="apm-sup-cname">
                          {v.vendorName.length > 15
                            ? <Tooltip label={v.vendorName}><span>{v.vendorName.slice(0, 15) + '…'}</span></Tooltip>
                            : (v.vendorName || '—')}
                        </td>
                        <td><span className="apm-sup-code">{formatSupplierCode(v.vendorCode)}</span></td>
                        <td>{opt?.type || '—'}</td>
                        <td><OriginCell v={v} /></td>
                        <td><PlaceCell v={v} opt={opt} /></td>
                        <td className="apm-sup-cperson">{v.contactPerson || '—'}</td>
                        <td><PriceCell v={v} /></td>
                        <td><GstPctCell v={v} /></td>
                        <td><GstValueCell v={v} /></td>
                        <td className="apm-sup-ctotal"><TotalCell v={v} /></td>
                        <td>
                          <Tooltip label="Unmap supplier">
                            <button type="button" className="apm-sup-del" aria-label="Unmap supplier" disabled={saving} onClick={() => unmapForSegmentChange(v)}>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
                            </button>
                          </Tooltip>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="apm-sup-foot">
              <button className="apm-btn-ghost" onClick={() => setSegGatePending('')} disabled={saving}>
                Keep “{labelOf(optSegments, segmentId)}”
              </button>
            </div>
          </div>
        </div>
      ), document.body)}

      {gstMapOpen && createPortal((
        <div className="apm-gst-overlay apm-mgst-ov">
          <div className="apm-mgst" role="dialog" aria-modal="true" aria-label="Map GST (%)" onClick={(e) => e.stopPropagation()}>
            <div className="apm-mgst-hd">
              <div className="apm-mgst-hd-ico">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></svg>
              </div>
              <div className="apm-mgst-hd-mid">
                <div className="apm-mgst-title">Map GST (%){headerProductCode ? ` · ${headerProductCode}` : ''}</div>
                <div className="apm-mgst-sub">{name.trim() ? `${name.trim()} — select` : 'Select'} the GST percentage to map for this product.</div>
              </div>
              <button type="button" className="apm-mgst-x" onClick={closeGstMap} aria-label="Close">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            <div className="apm-mgst-bd">
              <div className="apm-mgst-card">
                <div className="apm-mgst-sec">
                  <span className="apm-mgst-sec-ico">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></svg>
                  </span>
                  <b>GST Details</b>
                  {gstRow && <span className="apm-mgst-cur">Mapped · {+gstPctNum}%</span>}
                </div>
                <div className="apm-mgst-f">
                  <label className="apm-mgst-lbl">
                    GST % <i>*</i>
                    <Tooltip label="Add / manage GST % master">
                      <button type="button" className="apm-mgst-plus" onClick={() => setGstMasterOpen(true)} aria-label="Add / manage GST % master">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                      </button>
                    </Tooltip>
                  </label>
                  <GstRatePicker value={gstMapValue} onChange={setGstMapValue} options={optGstSorted} />
                </div>
              </div>
            </div>
            <div className="apm-mgst-ft">
              <button type="button" className="apm-mgst-btn apm-mgst-btn--g" onClick={closeGstMap}>Cancel</button>
              <button type="button" className="apm-mgst-btn apm-mgst-btn--p" disabled={!gstMapValue || saving} onClick={async () => {
                const chosen = gstMapValue;
                setGstId(chosen); clearFieldError('gstId');
                const rate = optGst.find(o => o.value === chosen)?.label;
                if (!productId) {
                  const ok = await commitCore(chosen);
                  if (ok) {
                    setGstMapOpen(false);
                    toast.success('Product added', rate ? `GST ${rate} mapped — product created.` : 'Product created.');
                  }
                  return;
                }

                const ok = await commitCore(chosen, {
                  advance: false,
                  successToast: rate ? `GST ${rate} is mapped to this product.` : 'GST is mapped to this product.',
                });
                if (ok) setGstMapOpen(false);
              }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                Map GST
              </button>
            </div>
          </div>
        </div>
      ), document.body)}

      {gstMasterOpen && createPortal((
        <div className="apm-gst-overlay apm-gst-overlay--master">
          <div className="apm-gst-modal" onClick={(e) => e.stopPropagation()}>
            <div className="apm-gst-head">
              <div className="apm-gst-head-ico">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></svg>
              </div>
              <div className="apm-gst-head-txt">
                <div className="apm-gst-title">GST (%) Master</div>
                <div className="apm-gst-sub">Manage the GST percentage values available across products</div>
              </div>
              <button className="apm-gst-close" onClick={() => setGstMasterOpen(false)} aria-label="Back to Map GST">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            <div className="apm-gst-body">
              <div className="apm-gst-bar">
                <span className="apm-gst-count">{optGst.length} rate{optGst.length !== 1 ? 's' : ''} configured</span>
                <div className="apm-gst-add-wrap">
                  <input className="apm-input apm-gst-new" type="number" min="0" max="100" step="0.5" placeholder="e.g. 18" value={newGstRate} onChange={(e) => setNewGstRate(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addGstRate(); }} />
                  <button className="apm-gst-addbtn" disabled={gstBusy} onClick={addGstRate}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                    Add Rate
                  </button>
                </div>
              </div>
              {optGst.length === 0 ? (
                <div className="apm-gst-empty">No GST rates yet. Add one above.</div>
              ) : (
                <div className="apm-gst-tablewrap">
                  <table className="apm-gst-table">
                    <thead><tr><th>Sr No</th><th>GST Rate</th><th aria-label="Remove" /></tr></thead>
                    <tbody>
                      {optGstSorted.map((o, i) => (
                        <tr key={o.value}>
                          <td><span className="apm-sup-sr">{String(i + 1).padStart(2, '0')}</span></td>
                          <td className="apm-gst-rate">{o.label}</td>
                          <td>
                            <Tooltip label="Remove rate">
                              <button className="apm-sup-del" disabled={gstBusy} onClick={() => removeGstRate(o.value)}>×</button>
                            </Tooltip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="apm-gst-foot">
              <button className="apm-btn-primary" onClick={() => setGstMasterOpen(false)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
                Back to Map GST
              </button>
            </div>
          </div>
        </div>
      ), document.body)}

      {quickAdd === 'segments' ? (
        <>
          <style>{CLM_CSS}</style>
          <SegmentModal
            existing={null}
            nextCode={`S-${String(optSegments.length + 1).padStart(3, '0')}`}
            onClose={() => setQuickAdd(null)}
            onSave={async (form: SegmentForm) => {
              try {
                const { data } = await api.post('/clm/segments', form);
                const row = (data?.data ?? data) as Record<string, unknown>;
                onMasterAdded('segments', { ...row, title: row.title ?? row.name });
                setQuickAdd(null);
                toast.success('Segment added', String(row.name ?? row.title ?? form.name));
              } catch (e: any) {
                toast.error('Save failed', e?.response?.data?.message ?? 'Could not save segment');
              }
            }}
          />
        </>
      ) : quickAdd && (
        <Suspense fallback={null}><ProductQuickAdd
          slug={quickAdd}
          onClose={() => setQuickAdd(null)}
          onSaved={(row) => {
            if (row.status && String(row.status).toLowerCase() !== 'active') {
              bustAllMasterBundles();
              toast.info('Saved as Inactive', 'Only Active records appear in this dropdown. Set it to Active to select it here.');
              setQuickAdd(null);
              return;
            }
            onMasterAdded(quickAdd, row);
            setQuickAdd(null);
          }}
        /></Suspense>
      )}
    </div>
  ), document.body);
}

function StepperItem(props: { n: number; title: string; sub: string; current: number; icon?: ReactNode }) {
  const { n, title, sub, current, icon } = props;
  const state = current > n ? 'done' : current === n ? 'active' : 'idle';
  const defaultIcon = n === 1
    ? <i className="ri-home-line" />
    : <i className="ri-shield-check-line" />;
  return (
    <div className={`apm-step apm-step-${state}`}>
      <div className="apm-step-icon-wrap">
        <span className="apm-step-icon">
          {state === 'done'
            ? <i className="ri-check-line" />
            : (icon ?? defaultIcon)}
        </span>
        <span className="apm-step-num-badge">{state === 'done' ? '✓' : n}</span>
      </div>
      <div className="apm-step-text">
        <div className="apm-step-title">{title}</div>
        <div className="apm-step-sub">{sub}</div>
      </div>
      {state === 'active' && <span className="apm-step-flag">In Progress</span>}
      {state === 'done' && <span className="apm-step-flag apm-step-flag-done">Completed</span>}
    </div>
  );
}

function SectionCard(props: {
  tone: 'violet';
  icon: ReactNode;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`apm-section apm-section-${props.tone}`}>
      <div className="apm-section-head">
        <div className="apm-section-head-left">
          <div className="apm-section-icon">{props.icon}</div>
          <div className="apm-section-titles">
            <span className="apm-section-title">{props.title}</span>
            {props.badge}
            {props.subtitle && <span className="apm-section-sub">| {props.subtitle}</span>}
          </div>
        </div>
      </div>
      <div className="apm-section-body">{props.children}</div>
    </div>
  );
}

function SupplierSkeleton({ onClose }: { onClose: () => void }) {
  return createPortal((
    <div className="apm-sup-overlay">
      <div className="apm-sup-modal apm-sup--map" onClick={(e) => e.stopPropagation()} aria-busy="true" aria-live="polite">
        <div className="apm-sup-head">
          <div className="apm-sup-head-ico">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><line x1="20" y1="8" x2="20" y2="14" /><line x1="23" y1="11" x2="17" y2="11" /></svg>
          </div>
          <div className="apm-sup-head-txt">
            <div className="apm-sup-title">Mapped Suppliers</div>
            <div className="apm-sup-sub">Suppliers linked to this product with purchase price &amp; GST</div>
          </div>
          <button className="apm-sup-close" onClick={onClose} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>
        <div className="apm-sup-body">
          <div className="apm-sup-bar">
            <span className="apm-shim apm-sup-shim-search" />
            <span className="apm-shim apm-sup-shim-btn" />
          </div>
          <div className="apm-sup-tablewrap">
            <table className="apm-sup-table">
              <thead>
                <tr>
                  <th className="c">Sr. No</th><th>Supplier</th><th className="c">Supplier Origin</th><th>State / Country</th><th>Contact Person</th>
                  <th>Price</th><th className="c">GST (%)</th><th>GST Value</th><th>Total Cost</th><th className="c">Action</th>
                </tr>
              </thead>
              <tbody>
                {[0, 1, 2].map(r => (
                  <tr key={r}>
                    {Array.from({ length: 10 }).map((_, c) => (
                      <td key={c}><span className="apm-shim apm-sup-shim-cell" /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="apm-sup-foot">
          <button className="apm-btn-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  ), document.body);
}

function FormSkeleton() {
  // Same layout as the Product Core tab: Name; Generic | Segment;
  // Description | Make; Images | Attachment; then the 3-column general info.
  const Field = ({ tall = false }: { tall?: boolean }) => (
    <div className={`apm-shim-field${tall ? ' tall' : ''}`}>
      <div className="apm-shim apm-shim-label" />
      <div className="apm-shim apm-shim-input" />
    </div>
  );
  const Head = () => (
    <div className="apm-shim-section-head">
      <div className="apm-shim apm-shim-icon" />
      <div className="apm-shim apm-shim-title" />
    </div>
  );
  return (
    <div className="apm-shim-wrap" aria-busy="true" aria-live="polite">
      <div className="apm-shim-section">
        <Head />
        <div className="apm-shim-section-body">
          <Field />
          <div className="apm-shim-grid-2"><Field /><Field /></div>
          <div className="apm-shim-grid-2"><Field tall /><Field tall /></div>
          <div className="apm-shim-grid-2"><Field tall /><Field tall /></div>
        </div>
      </div>
      <div className="apm-shim-section">
        <Head />
        <div className="apm-shim-section-body">
          <div className="apm-shim-grid-3"><Field /><Field /><Field /></div>
          <div className="apm-shim-grid-3"><Field /><Field /><Field /></div>
        </div>
      </div>
    </div>
  );
}

function Field(props: {
  label: string;
  required?: boolean;
  addNew?: boolean;
  onAdd?: () => void;
  addTitle?: string;
  onEdit?: () => void;
  editTitle?: string;
  editDisabled?: boolean;
  icon?: ReactNode;
  error?: string;
  disabled?: boolean;
  labelExtra?: ReactNode;
  auto?: boolean;
  autoLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className={`apm-field${props.error ? ' has-error' : ''}${props.disabled ? ' is-disabled' : ''}${props.auto ? ' is-auto' : ''}`}>
      <span className="apm-field-label">
        {props.label} {props.required && <span className="apm-req">*</span>}
        {props.auto && <span className="apm-auto-chip">{props.autoLabel ?? 'Auto'}</span>}
        {props.addNew && !props.disabled && (
          <Tooltip label={props.addTitle ?? `Add new ${props.label}`}>
            <button
              type="button"
              className="apm-field-plus"
              aria-label={props.addTitle ?? 'Add new option'}
              tabIndex={-1}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onAdd?.(); }}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
            </button>
          </Tooltip>
        )}
        {props.onEdit && (
          <Tooltip label={props.editTitle ?? `Edit ${props.label}`}>
            <button
              type="button"
              className="apm-field-edit"
              aria-label={props.editTitle ?? `Edit ${props.label}`}
              tabIndex={-1}
              disabled={props.editDisabled}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onEdit?.(); }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z" /></svg>
            </button>
          </Tooltip>
        )}
        {props.labelExtra && <span className="apm-field-label-extra">{props.labelExtra}</span>}
      </span>
      {props.icon ? (
        <div className="apm-master-field">
          {props.children}
        </div>
      ) : props.children}
      {props.error && (
        <span className="apm-field-error">
          <i className="ri-error-warning-line" /> {props.error}
        </span>
      )}
    </div>
  );
}

type OptBadge = { text: string; tone?: 'green' | 'red' | 'gray' | 'violet'; title?: string; items?: (string | { text: string; reg?: string | null })[]; reg?: string | null };

type Opt = string | { value: string; label: string; code?: string; badges?: OptBadge[] };

/** GST % picker for the Map GST popup (Figma #pfGstOv): rows show a % tile, "GST 5%" with the CGST/SGST
 *  split, and the rate / IGST chips; the selected row is ticked. The menu is portalled and fixed under
 *  the field so the popup's rounded clip doesn't cut it off. */
function GstRatePicker(props: { value: string; onChange: (v: string) => void; options: MasterOpt[] }) {
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(-1);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const trigRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const rows = useMemo(() => props.options.map(o => {
    const n = parseFloat(String(o.extra?.percentage ?? o.label));
    const ok = Number.isFinite(n);
    const pct = ok ? `${n}%` : o.label;
    const half = ok ? `${Math.round((n / 2) * 1000) / 1000}%` : '';
    return {
      value: o.value,
      name: `GST ${pct}`,
      chip: pct,
      sub: !ok ? '' : n ? `CGST ${half} + SGST ${half}` : 'Nil rated',
      tag: !ok ? '' : n ? `IGST ${pct}` : 'No GST charged',
    };
  }), [props.options]);
  const selIdx = rows.findIndex(r => r.value === props.value);
  const sel = selIdx >= 0 ? rows[selIdx] : null;

  const place = useCallback(() => {
    const r = trigRef.current?.getBoundingClientRect();
    if (!r) return;
    const want = Math.min(278, rows.length * 58 + 28);
    const below = window.innerHeight - r.bottom - 12;
    setPos(below >= want || below >= r.top - 12
      ? { left: r.left, width: r.width, top: r.bottom + 6 }
      : { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 6 });
  }, [rows.length]);

  useEffect(() => {
    if (!open) return;
    place();
    setHl(selIdx);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!trigRef.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place, selIdx]);

  useEffect(() => {
    if (open && hl >= 0) panelRef.current?.querySelectorAll('.apm-gstp-opt')[hl]?.scrollIntoView({ block: 'nearest' });
  }, [open, hl]);

  const pick = (v: string) => { props.onChange(v); setOpen(false); trigRef.current?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHl(h => Math.min(rows.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHl(h => Math.max(0, h - 1)); }
    else if ((e.key === 'Enter' || e.key === ' ') && hl >= 0) { e.preventDefault(); pick(rows[hl].value); }
  };

  return (
    <>
      <button ref={trigRef} type="button" className={`apm-gstp-trig${open ? ' is-open' : ''}`} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => setOpen(v => !v)} onKeyDown={onKey}>
        {sel
          ? <><span className="apm-gstp-chip">{sel.chip}</span><span className="apm-gstp-val">{sel.name}</span></>
          : <span className="apm-gstp-ph">Select GST %</span>}
        <i className="apm-gstp-chev" aria-hidden="true" />
      </button>
      {open && pos && createPortal(
        <div ref={panelRef} className="apm-gstp-panel" role="listbox" onKeyDown={onKey}
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}>
          <div className="apm-gstp-list">
            {rows.length === 0 && <div className="apm-gstp-empty">No GST rates yet — add one with the + button.</div>}
            {rows.map((r, i) => (
              <button key={r.value} type="button" role="option" aria-selected={r.value === props.value}
                className={`apm-gstp-opt${r.value === props.value ? ' is-on' : ''}${i === hl ? ' is-hl' : ''}`}
                onMouseEnter={() => setHl(i)} onClick={() => pick(r.value)}>
                <span className="apm-gstp-av" aria-hidden="true">%</span>
                <span className="apm-gstp-txt"><b>{r.name}</b>{r.sub && <span>{r.sub}</span>}</span>
                <span className="apm-gstp-r"><span className="apm-gstp-chip">{r.chip}</span>{r.tag && <span className="apm-gstp-tag">{r.tag}</span>}</span>
                <span className="apm-gstp-ck" aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                </span>
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

function SelectInput(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  options: Opt[];
  disabled?: boolean;
  emptyText?: string;
}) {
  const normalized = props.options.map(o =>
    typeof o === 'string' ? { value: o, label: o } : o
  );
  return (
    <div className="apm-master-select">
      <MasterSelect
        value={props.value}
        options={normalized}
        placeholder={props.placeholder ?? 'Select'}
        onChange={props.onChange}
        disabled={props.disabled}
        emptyText={props.emptyText}
        // list exactly as wide as its field (long names end in "…"), so it never spills out of the popup
        fitWidth
      />
    </div>
  );
}

function UploadDropzone(props: {
  label: string;
  required?: boolean;
  hint: string;
  multiple: boolean;
  preview: string[];
  onPick: (files: File[]) => void;
  onRemove: (index: number) => void;
  /** Images only: click a thumbnail to make it the main image. */
  onMakeMain?: (index: number) => void;
  fileMode?: boolean;
  fileName?: string;
  accept?: string;
  error?: string;
  sub?: string;
  mainFirst?: boolean;
}) {
  const MAX_VISIBLE = 6;
  const [showAll, setShowAll] = useState(false);
  // The box opens the app's "Add attachment" menu (Upload file / Take photo) under itself.
  const boxRef = useRef<HTMLDivElement>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const closePick = useCallback(() => setPickOpen(false), []);
  const total = props.preview.length;
  const overflow = total > MAX_VISIBLE;
  const visible = overflow ? props.preview.slice(0, MAX_VISIBLE - 1) : props.preview;
  const hasFile = !!props.fileMode && total > 0;
  // Images already in the box (with an Add tile): only that tile opens the upload menu.
  const imgRow = total > 0 && !props.fileMode && props.multiple;
  const openKeys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setPickOpen(o => !o); }
  };

  return (
    <div className={`apm-field apm-upload-field${props.error ? ' has-error' : ''}`}>
      <span className="apm-field-label">
        {props.label} {props.required && <span className="apm-req">*</span>}
      </span>
      <AttachPicker anchorRef={boxRef} open={pickOpen} onClose={closePick}
        accept={props.accept ?? '.png,.jpg,.jpeg,.jfif,.jpe,.pjpeg,image/png,image/jpeg,image/pjpeg'}
        multiple={props.multiple} onFiles={props.onPick}
        camera={props.fileMode
          ? { title: 'Product attachment', subject: 'the product document', namePrefix: 'product-attachment' }
          : { title: 'Product images', subject: 'the product', namePrefix: 'product-image' }} />
      {!hasFile && (
        /* Empty box: the whole box opens the menu. With images in it, only the Add tile does —
           the row itself is not a click target (thumbs have their own click: main / remove / all). */
        <div ref={boxRef}
          {...(!imgRow ? { role: 'button', tabIndex: 0, 'aria-haspopup': 'menu' as const, 'aria-expanded': pickOpen, onClick: () => setPickOpen(o => !o), onKeyDown: openKeys } : {})}
          className={`apm-dropzone${total > 0 && !props.fileMode ? ' has-imgs' : ''}`}>
          {total > 0 && !props.fileMode ? (
            /* Reference: uploaded images sit INSIDE the box — thumbnails, an Add tile and a count. */
            <div className="apm-thumbs">
              {visible.map((src, i) => (
                <span
                  key={i}
                  className={`apm-th${props.mainFirst && i === 0 ? ' is-main' : ''}${props.onMakeMain && !(props.mainFirst && i === 0) ? ' can-main' : ''}`}
                  title={props.onMakeMain && !(props.mainFirst && i === 0) ? 'Set as main image' : undefined}
                  onClick={props.onMakeMain && !(props.mainFirst && i === 0) ? (e) => { e.preventDefault(); e.stopPropagation(); props.onMakeMain!(i); } : undefined}
                >
                  <img src={src} alt="" />
                  {props.mainFirst && i === 0 && <em>Main</em>}
                  <button type="button" className="apm-th-x" title="Remove image" aria-label="Remove image"
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onRemove(i); }}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                  </button>
                </span>
              ))}
              {overflow && (
                <button type="button" className="apm-th apm-th-more" aria-label={`Show all ${total} images`}
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShowAll(true); }}>
                  <img src={props.preview[MAX_VISIBLE - 1]} alt="" />
                  <span className="apm-upload-more-badge">+{total - (MAX_VISIBLE - 1)}</span>
                </button>
              )}
              {props.multiple && (
                <span className="apm-th-add" title="Add more images" role="button" tabIndex={0} aria-haspopup="menu" aria-expanded={pickOpen}
                  onClick={(e) => { e.stopPropagation(); setPickOpen(o => !o); }} onKeyDown={openKeys}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                  <small>Add</small>
                </span>
              )}
              <span className="apm-th-count">{total} image{total !== 1 ? 's' : ''}</span>
            </div>
          ) : (
            <>
              <span className="apm-dropzone-ico">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
              </span>
              <span className="apm-dropzone-txt">
                <b>{props.hint}</b>
                {props.sub && <small>{props.sub}</small>}
              </span>
            </>
          )}
        </div>
      )}
      {hasFile && (
        /* Reference: the uploaded file sits in the same teal box (click it to replace),
           with small View / Remove actions on the right. */
        <div ref={boxRef} className="apm-dropzone is-file">
          <div className="apm-dropzone-hit" role="button" tabIndex={0} aria-haspopup="menu" aria-expanded={pickOpen}
            onClick={() => setPickOpen(o => !o)} onKeyDown={openKeys}>
            <span className="apm-dropzone-ico">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
            </span>
            <Tooltip label={props.fileName || 'Attachment'}>
              <span className="apm-dropzone-txt">
                <b>{props.fileName || 'Attachment'}</b>
                <small>{props.sub ? `${props.sub} · click to replace` : 'Click to replace'}</small>
              </span>
            </Tooltip>
          </div>
          <div className="apm-file-acts">
            <Tooltip label="View this attachment">
              <a className="apm-file-act" href={props.preview[0]} target="_blank" rel="noopener noreferrer" aria-label="View attachment">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" /><circle cx="12" cy="12" r="3" /></svg>
              </a>
            </Tooltip>
            <Tooltip label="Replace with another file">
              <button type="button" className="apm-file-act" aria-label="Replace attachment" aria-haspopup="menu" onClick={() => setPickOpen(o => !o)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10" /><polyline points="1 20 1 14 7 14" /><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" /></svg>
              </button>
            </Tooltip>
            <Tooltip label="Remove this attachment">
              <button type="button" className="apm-file-act apm-file-act--del" aria-label="Remove attachment" onClick={() => props.onRemove(0)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
              </button>
            </Tooltip>
          </div>
        </div>
      )}
      {showAll && (
        <div className="apm-imgmodal-backdrop">
          <div className="apm-imgmodal" role="dialog" aria-label={props.label} onClick={(e) => e.stopPropagation()}>
            <div className="apm-imgmodal-head">
              <span className="apm-imgmodal-ico">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>
              </span>
              <div className="apm-imgmodal-titles">
                <div className="apm-imgmodal-title">
                  {props.label}
                  <span className="apm-imgmodal-count">{total} image{total !== 1 ? 's' : ''}</span>
                </div>
                {props.mainFirst && <div className="apm-imgmodal-sub">The first image is the main product image</div>}
              </div>
              <button type="button" className="apm-imgmodal-close" onClick={() => setShowAll(false)} aria-label="Close">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            <div className="apm-imgmodal-grid">
              {props.preview.map((src, i) => (
                <div
                  key={i}
                  className={`apm-imgmodal-chip${props.mainFirst && i === 0 ? ' is-main' : ''}${props.onMakeMain && !(props.mainFirst && i === 0) ? ' can-main' : ''}`}
                  title={props.onMakeMain && !(props.mainFirst && i === 0) ? 'Set as main image' : undefined}
                  onClick={props.onMakeMain && !(props.mainFirst && i === 0) ? () => props.onMakeMain!(i) : undefined}
                >
                  <img src={src} alt="" />
                  {props.mainFirst && i === 0 && <em>Main</em>}
                  <button type="button" className="apm-th-x" title="Remove image" aria-label="Remove image"
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onRemove(i); }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {props.error && (
        <span className="apm-field-error">
          <i className="ri-error-warning-line" /> {props.error}
        </span>
      )}
    </div>
  );
}

type PrevStage = {
  name: string;
  tone: 'violet';
  fields: { group?: string; label: string; value: string; node?: ReactNode; full?: boolean }[];
};

function PreviousStages(props: {
  open: boolean;
  onToggle: () => void;
  completed: number;
  stages: PrevStage[];
}) {
  const empty = (v: string) => !v || v === '—';
  return (
    <div className={`apm-prev ${props.open ? 'is-open' : ''}`}>
      <div className="apm-prev-head" onClick={props.onToggle}>
        <span className="apm-prev-ico">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><polyline points="3 3 3 8 8 8" /><polyline points="12 7 12 12 15 14" /></svg>
        </span>
        <div className="apm-prev-headtext">
          <div className="apm-prev-row">
            <span className="apm-prev-label">Summary</span>
            <span className="apm-prev-sep" />
            <span className="apm-prev-title">What We Did in the Previous Stages</span>
          </div>
          <div className="apm-prev-sub">Read-only summary of all completed stages so far — {props.completed} stage{props.completed !== 1 ? 's' : ''} done.</div>
        </div>
        <span className="apm-prev-chev">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6" /></svg>
        </span>
      </div>
      {props.open && (
        <div className="apm-prev-body">
          {props.stages.map((s, si) => {
            const groups: Array<{ name: string; fields: PrevStage['fields'] }> = [];
            for (const f of s.fields) {
              const g = f.group ?? '';
              if (!groups.length || groups[groups.length - 1].name !== g) groups.push({ name: g, fields: [] });
              groups[groups.length - 1].fields.push(f);
            }
            return (
              <div key={s.name} className="apm-prev-stage">
                <div className="apm-prev-stage-hd">
                  <span className="apm-prev-stage-num">{String(si + 1).padStart(2, '0')}</span>
                  <span className="apm-prev-stage-t">{s.name}</span>
                  <span className="apm-prev-stage-done">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                    Completed
                  </span>
                </div>
                <div className="apm-prev-stage-bd">
                  {groups.map(g => (
                    <div key={g.name} className="apm-prev-grp">
                      {g.name && <div className="apm-prev-grp-t">{g.name}</div>}
                      <div className="apm-prev-sumgrid">
                        {g.fields.map(f => (
                          <div key={f.label} className={`apm-prev-sumcell${f.full ? ' is-full' : ''}`}>
                            <span className="apm-prev-sumk">{f.label}</span>
                            {empty(f.value) && !f.node
                              ? <span className="apm-prev-sumv is-empty">— Not provided</span>
                              : (
                                <Tooltip label={f.value} disabled={empty(f.value)}>
                                  <span className="apm-prev-sumv">{f.node ?? (f.value.length > 40 ? `${f.value.slice(0, 40)}…` : f.value)}</span>
                                </Tooltip>
                              )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
