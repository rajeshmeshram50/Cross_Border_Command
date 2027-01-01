import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Dispatch, type SetStateAction } from 'react';
import { segmentLabel, SegmentBadgeLine } from '../../../../components/ui/SegmentBadge';
import './product-form.css';
import '../supplier-management/supplier-scope-gate-teal.css';
import { createPortal } from 'react-dom';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { useAuth } from '../../../../contexts/AuthContext';
import Tooltip from '../../../../components/ui/Tooltip';
import {
  MasterPopup, MasterPopupHeader, MasterPopupHeadButton, MasterPopupFooter, MasterPopupNote, MasterRequiredMark, MasterPopupButton,
  MasterPopupCard, MasterPopupAction, MasterPopupTableBox, MasterPopupEmpty, MasterPopupTable, MasterTable, MasterField, MasterFieldSkeleton, MasterInput, MasterTextarea,
  MkSr, MkTwoLine, MkClip, MkLine, MkEntity, MkPill, MkDash, MkActions, MkAction, MasterStages, MasterPrevSummary, MasterPrevStage, MasterPrevGroup, MasterPrevCell, MasterFormOverlay, MasterFormBox, MasterFormBody, MasterMapPopup, type MasterColumn,
  MasterFormWait, MasterGstPicker, MasterIcon, MasterAutoInput, MasterFormGrid, MasterChoices, MasterChoice, MasterPicker,
} from '../../../../components/master-kit';
import type { SegmentForm } from './ProductSegmentQuickAdd';
import { readProductMasterBundle, isProductMasterBundleJustFetched } from './productBundleCache';
import {
  fetchProduct, fetchProductBundle, fetchProductUsage, fetchVendorOptions, countVendorOptions, saveProductCore, saveProductSales, saveProductVendors, type ProductUsage,
} from './productApi';
import { createGstRate, createSegment, deleteGstRate, loadSegmentCodes, segmentReg } from '../masterDataApi';
import { apiError } from '../../../../utils/apiError';
import { COLD_CHAIN_PRESETS } from './coldChain';
import { SVC_ICONS } from '../service-management/serviceIcons';
import { bustAllMasterBundles } from '../../../../utils/bustMasterBundles';
import { formatProductCode } from '../../../../utils/formatProductCode';
import type { SupplierScope } from '../supplier-management/SupplierScopeGate';
import { lazyPage } from '../../../../utils/lazyPage';
import { Field, SelectInput } from './productFields';
import { ImageDrop, FileDrop } from './MediaDrop';
const SupplierScopeGate = lazyPage(() => import('../supplier-management/SupplierScopeGate'));
const AddVendorModal    = lazyPage(() => import('../supplier-management/AddVendorModal'));
const ProductQuickAdd   = lazyPage(() => import('./ProductQuickAdd'));
// Segment quick-add pulls in the CLM Segment page + CLM's big shared styles: load them only when opened.
const ProductSegmentQuickAdd = lazyPage(() => import('./ProductSegmentQuickAdd'));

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

// Inventory Details (saved with step/core): Expires After counts from stock receipt; the rest back from expiry.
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
  stateCode: string;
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
  state_code?: string | null;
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
    stateCode:   String(r.state_code ?? ''),
    country:     String(r.country ?? ''),
    city:        String(r.city ?? ''),
    origin:      (r.origin === 'international' ? 'international' : 'domestic') as SupplierScope,
    currency:    String(r.currency ?? 'INR'),
    segmentIds:  Array.isArray(r.segment_ids) ? r.segment_ids.map(Number).filter(Number.isFinite) : [],
  }));

const isIntlEntry = (v: VendorEntry) => v.origin === 'international';

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const IcoGlobe = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><line x1="3" y1="12" x2="21" y2="12" /><path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z" />
  </svg>
);
type Tab = 'core' | 'sales';

const INTL_CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'CNY', 'AUD', 'CAD', 'CHF'];

/* ── Map Product Suppliers popup (the kit MasterMapPopup, Figma 1100px) ── */
/* The segment-change popup lists the same suppliers plus a Type column, so it is wider. */
const SEG_GATE_W = 1220;
const IMG_MAX = 10;
const IMG_MAX_TEXT = `You can add up to ${IMG_MAX} product images.`;
const MAP_DEL = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4h6v2" /></svg>
);
/** Core tab section heads: shared by the form and its loading skeleton. */
const CORE_SEC = {
  title: 'PRODUCT CORE INFORMATION',
  icon: MasterIcon.box(),
};
const GENERAL_SEC = {
  title: 'PRODUCT GENERAL INFORMATION',
  icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /></svg>,
};
/** Escape belongs to the Supplier form when it is open over the popup. */
const mapPopupIsTop = () => !document.querySelector('.avm-backdrop');
type MapRow = { v: VendorEntry; opt?: VendorOpt | null };
const inr = (n: number) => `₹ ${money(n)}`;   // no-break space: "₹" never wraps away from the amount
/** Map popup search: name, code, place, contact or origin. */
const matchMapRow = ({ v, opt }: MapRow, q: string) =>
  [v.vendorName, v.vendorCode, formatSupplierCode(v.vendorCode), opt?.state, opt?.country, opt?.city, v.contactPerson,
    isIntlEntry(v) ? 'international' : 'domestic']
    .some(x => String(x ?? '').toLowerCase().includes(q));
/** Mapped-suppliers columns, for the Map popup (edit + unmap) and the segment-change popup (unmap only). */
function mapColumns(ctx: { busy: boolean; onEdit?: (v: VendorEntry) => void; onUnmap: (v: VendorEntry) => void; withType?: boolean; start?: number }): MasterColumn<MapRow>[] {
  const cols: MasterColumn<MapRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 62, render: (_r, i) => <MkSr n={(ctx.start ?? 0) + i + 1} /> },
    {
      key: 'sup', label: 'Supplier', width: 170, align: 'left',
      render: ({ v }) => <MkEntity fit title={v.vendorName || '—'}><MkLine teal>{formatSupplierCode(v.vendorCode)}</MkLine></MkEntity>,
    },
    ...(ctx.withType ? [{ key: 'type', label: 'Type', width: 110, align: 'left' as const, render: ({ opt }: MapRow) => <MkTwoLine title={opt?.type || '—'} /> }] : []),
    {
      key: 'org', label: 'Supplier Origin', width: 112,
      render: ({ v }) => (isIntlEntry(v)
        ? <MkPill tone="aqua" icon={<IcoGlobe />}>International</MkPill>
        : <MkPill tone="green" icon={MasterIcon.flag(null)}>Domestic</MkPill>),
    },
    {
      key: 'loc', label: 'State / Country', width: 124, align: 'left',
      render: ({ v, opt }) => (isIntlEntry(v)
        ? <MkEntity fit title={opt?.country || '—'}>{opt?.city && <MkLine><MkClip text={opt.city} max={14} /></MkLine>}</MkEntity>
        : <MkEntity fit title={opt?.state || '—'} />),
    },
    { key: 'ct', label: 'Contact Person', width: 120, align: 'left', render: ({ v }) => <MkEntity fit title={v.contactPerson || '—'} /> },
    {
      key: 'price', label: 'Price', width: 100, align: 'left',
      render: ({ v }) => (isIntlEntry(v)
        ? <MkTwoLine title={`${v.currency ?? ''} ${money(v.purchasePrice)}`} sub={v.exchangeRate ? `@ ₹${v.exchangeRate} / ${v.currency}` : undefined} />
        : <MkTwoLine title={inr(v.purchasePrice)} />),
    },
    {
      key: 'gst', label: 'GST (%)', width: 70, align: 'left',
      render: ({ v }) => (isIntlEntry(v) ? <MkPill tone="grey">No GST</MkPill> : <MkPill tone="amber">{String(Number(v.gstPct.toFixed(2)))}%</MkPill>),
    },
    { key: 'gv', label: 'GST Value', width: 88, align: 'left', render: ({ v }) => (isIntlEntry(v) ? <MkDash /> : <MkTwoLine title={<MkClip text={inr(v.gstAmt)} max={12} />} />) },
    {
      key: 'tot', label: 'Total Cost', width: 104, align: 'left',
      render: ({ v }) => (isIntlEntry(v)
        ? <MkTwoLine title={<span className="apm-map-tot">{v.currency ?? ''} {money(v.totalAmt)}</span>} sub={v.inrAmount ? `≈ ₹${money(v.inrAmount)}` : undefined} />
        : <MkTwoLine title={<span className="apm-map-tot">{inr(v.totalAmt)}</span>} />),
    },
    {
      key: 'act', label: 'Action', width: 100,
      render: ({ v }) => (
        <MkActions>
          {ctx.onEdit && <MkAction icon={MasterIcon.edit()} label="Edit supplier" disabled={ctx.busy} onClick={() => ctx.onEdit?.(v)} />}
          <MkAction soft icon={MAP_DEL} label="Unmap supplier" disabled={ctx.busy} onClick={() => ctx.onUnmap(v)} />
        </MkActions>
      ),
    },
  ];
  return cols;
}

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

type MasterOpt = { value: string; label: string; extra?: Record<string, unknown>; disabled?: boolean; disabledReason?: string };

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
      const el = bodyRef.current?.querySelector('.apm-f.has-error') as HTMLElement | null;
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
  const [segCodes, setSegCodes] = useState<Record<string, string>>({});
  const [optHazClasses, setOptHazClasses] = useState<MasterOpt[]>([]);
  const [optUoms, setOptUoms] = useState<MasterOpt[]>([]);
  const [optHsn, setOptHsn] = useState<MasterOpt[]>([]);
  const [optConditions, setOptConditions] = useState<MasterOpt[]>([]);
  const [optPackaging, setOptPackaging] = useState<MasterOpt[]>([]);
  const [optGst, setOptGst] = useState<MasterOpt[]>([]);
  /* The record's saved master values, from its relations: the dropdowns hold active rows only, so a value
     made inactive after saving is added back to its own list on edit (as the Customer form does). */
  const [savedOpts, setSavedOpts] = useState<Partial<Record<'seg' | 'haz' | 'uom' | 'hsn' | 'cond' | 'pack' | 'gst', MasterOpt>>>({});
  useEffect(() => {
    const add = (set: Dispatch<SetStateAction<MasterOpt[]>>, o?: MasterOpt) => {
      if (o) set(list => (list.some(x => x.value === o.value) ? list : [...list, o]));
    };
    add(setOptSegments, savedOpts.seg); add(setOptHazClasses, savedOpts.haz); add(setOptUoms, savedOpts.uom);
    add(setOptHsn, savedOpts.hsn); add(setOptConditions, savedOpts.cond); add(setOptPackaging, savedOpts.pack); add(setOptGst, savedOpts.gst);
  }, [savedOpts, optSegments, optHazClasses, optUoms, optHsn, optConditions, optPackaging, optGst]);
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
      const el = vendorBodyRef.current?.querySelector('.apm-f.has-error') as HTMLElement | null;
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
  /* Which GST master request is running: 'add', or the id of the rate being removed. */
  const [gstBusy, setGstBusy] = useState<string | null>(null);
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

  /* Suppliers are never loaded in bulk: the mapped ones by id, the Map Supplier list by a server search
     (origin, segment, material, not yet mapped, typed text; first 50). vendorOpts holds every row seen. */
  const mergeVendorOpts = useCallback((rows: VendorOpt[]) => setVendorOpts(prev => {
    const m = new Map(prev.map(o => [o.id, o]));
    rows.forEach(o => m.set(o.id, o));
    return [...m.values()];
  }), []);
  const mappedIdsKey = vendors.map(v => String(v.vendorId ?? '')).filter(Boolean).join(',');
  useEffect(() => {
    const missing = mappedIdsKey ? mappedIdsKey.split(',').filter(id => !vendorOpts.some(o => o.id === id)) : [];
    if (!missing.length) return;
    let alive = true;
    fetchVendorOptions<BundleVendorRow>({ ids: missing.join(',') })
      .then(rows => { if (alive) mergeVendorOpts(mapVendorRows(rows)); })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mappedIdsKey]);
  const [vendorQ, setVendorQ] = useState('');
  const [vendorFound, setVendorFound] = useState<string[]>([]);
  const [vendorFinding, setVendorFinding] = useState(false);
  const [vendorFindTick, setVendorFindTick] = useState(0);
  const excludeKey = [...mappedVendorKeys.ids].sort().join(',');
  useEffect(() => {
    if (!vendorDraftOpen) return;
    let alive = true;
    setVendorFinding(true);
    const t = setTimeout(() => {
      fetchVendorOptions<BundleVendorRow>({
        origin: vendorScope, segment_id: segmentId || undefined, q: vendorQ.trim() || undefined, exclude: excludeKey || undefined, per_page: 50,
      })
        .then(found => { if (!alive) return; const rows = mapVendorRows(found); mergeVendorOpts(rows); setVendorFound(rows.map(o => o.id)); })
        .catch(() => { if (alive) setVendorFound([]); })
        .finally(() => { if (alive) setVendorFinding(false); });
    }, vendorQ.trim() ? 250 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [vendorDraftOpen, vendorScope, segmentId, vendorQ, excludeKey, vendorFindTick, mergeVendorOpts]);

  const [vendorCounts, setVendorCounts] = useState<Record<SupplierScope, number> | null>(null);
  useEffect(() => {
    if (!vendorMapGateOpen) return;
    let alive = true;
    setVendorCounts(null);
    const base = { segment_id: segmentId || undefined, exclude: excludeKey || undefined };
    Promise.all([countVendorOptions({ ...base, origin: 'domestic' }), countVendorOptions({ ...base, origin: 'international' })])
      .then(([domestic, international]) => { if (alive) setVendorCounts({ domestic, international }); })
      .catch(() => {});
    return () => { alive = false; };
  }, [vendorMapGateOpen, segmentId, excludeKey]);
  const vendorCountTag = (scope: SupplierScope) => <MkPill tone="cyan" dot>{vendorCounts ? `${vendorCounts[scope]} available` : 'Loading…'}</MkPill>;
  const pickVendorScope = (scope: SupplierScope) => {
    setVendorMapGateOpen(false);
    setVendorScope(scope);
    setVendorSelectedCode('');
    setVendorPurchasePrice('');
    setVendorFxRate('');
    setVendorDraftOpen(true);
  };

  // Map Supplier list: only suppliers that deal in this product's segment (plus the one being edited).
  const vendorPickOpts = useMemo(() => {
    const byId = new Map(vendorOpts.map(o => [o.id, o]));
    const list = vendorFound.map(id => byId.get(id)).filter((o): o is VendorOpt => !!o);
    const sel = vendorSelectedCode ? vendorOpts.find(o => o.code === vendorSelectedCode) : undefined;
    if (sel && !list.includes(sel)) list.unshift(sel);
    return list.filter(v =>
      !mappedVendorKeys.ids.has(String(v.id))
      && !(v.code && mappedVendorKeys.codes.has(String(v.code)))
      && (v.origin === vendorScope || v.code === vendorSelectedCode)
      && (v.typeKind === 'material' || v.code === vendorSelectedCode)
      && (!segmentId || (v.segmentIds ?? []).includes(Number(segmentId)) || v.code === vendorSelectedCode));
  }, [vendorOpts, vendorFound, mappedVendorKeys, vendorScope, vendorSelectedCode, segmentId]);
  const [supplierGateOpen, setSupplierGateOpen] = useState(false);
  const [supplierAddScope, setSupplierAddScope] = useState<SupplierScope | null>(null);

  useEffect(() => {
    // This body class switches on the supplier module's teal gate / wizard styles.
    const open = supplierGateOpen || supplierAddScope !== null || vendorMapGateOpen;
    document.body.classList.toggle('apm-supplier-wizard-open', open);
    return () => document.body.classList.remove('apm-supplier-wizard-open');
  }, [supplierGateOpen, supplierAddScope, vendorMapGateOpen]);

  useEffect(() => {
    document.body.classList.toggle('apm-map-gate-open', vendorMapGateOpen);
    return () => document.body.classList.remove('apm-map-gate-open');
  }, [vendorMapGateOpen]);

  /* A supplier was just added: find it by name (in the origin it was added for) and select it. */
  const refreshVendorOpts = async (selectCompanyName?: string, scope: SupplierScope = vendorScope) => {
    const wanted = (selectCompanyName ?? '').trim();
    try {
      const opts = mapVendorRows(await fetchVendorOptions<BundleVendorRow>({
        origin: scope, segment_id: segmentId || undefined, q: wanted || undefined, per_page: 50,
      }));
      mergeVendorOpts(opts);
      const hit = wanted ? opts.find(o => o.name.trim().toLowerCase() === wanted.toLowerCase()) : undefined;
      if (hit?.code) setVendorSelectedCode(hit.code);
    } catch {
    }
    setVendorFindTick(n => n + 1);
  };

  const vendorSelected = useMemo(
    () => vendorOpts.find(v => v.code === vendorSelectedCode) || null,
    [vendorOpts, vendorSelectedCode]
  );
  const vendorIsIntl = vendorScope === 'international';
  const vendorAuto = (label: string, value?: string | null, placeholder = '—') => (
    <MasterField label={label}><MasterAutoInput value={value ?? ''} label={label} placeholder={placeholder} /></MasterField>
  );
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

  // One images box: the first image is the primary, the rest are secondary.
  const onImagesUpload = (picked: File[]) => {
    const room = IMG_MAX - ((primaryPreview ? 1 : 0) + secondaryPreviews.length);
    const valid = picked.filter(validateImageFile);
    if (!valid.length) return;
    if (valid.length > room) toast.warning(room > 0 ? `Only ${room} more image${room !== 1 ? 's' : ''} added` : 'Image limit reached', IMG_MAX_TEXT);
    const files = valid.slice(0, Math.max(0, room));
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
  };
  const removeImage = (i: number) => {
    if (primaryPreview && i === 0) clearPrimary();
    else removeSecondary(primaryPreview ? i - 1 : i);
  };

  // Saved images swap places by path (the API takes one ordered list), so nothing is re-uploaded.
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
      let usage: ProductUsage = {};
      try {
        usage = await fetchProductUsage(productId);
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

  // Row delete in the Map Product Suppliers popup.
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
  const mapCols = (start: number) => mapColumns({ busy: saving, onEdit: openVendorEdit, onUnmap: v => { void unmapVendor(v); }, start });
  const segGateCols = mapColumns({ busy: saving, withType: true, onUnmap: v => { void unmapForSegmentChange(v); } });

  // Kit popups sit above the form's layer: the Supplier wizard can lift the form above the kit's z-index.
  const backdropRef = useRef<HTMLDivElement>(null);
  const [aboveFormZ, setAboveFormZ] = useState<number>();
  useLayoutEffect(() => {
    const z = backdropRef.current ? Number(getComputedStyle(backdropRef.current).zIndex) : NaN;
    if (z > 0) setAboveFormZ(z + 5);
  }, []);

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
    setGstBusy('add');
    try {
      onMasterAdded('gst_percentage', await createGstRate(num));
      setNewGstRate('');
      toast.success('Rate added', `${num}% added to the GST master`);
    } catch (e: unknown) {
      toast.error('Failed', apiError(e, 'Could not add the GST rate.'));
    } finally {
      setGstBusy(null);
    }
  };
  const removeGstRate = async (id: string) => {
    setGstBusy(id);
    try {
      await deleteGstRate(id);
      setOptGst(prev => prev.filter(o => o.value !== id));
      if (gstId === id) setGstId('');
      if (gstMapValue === id) setGstMapValue('');
      toast.success('Rate removed', 'GST rate removed from the master');
    } catch (e: unknown) {
      toast.error('Failed', apiError(e, 'Could not remove the GST rate.'));
    } finally {
      setGstBusy(null);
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
    };

    /* Bundle rows with status 'inactive' are listed after the active ones, greyed out and not selectable. */
    const isOff = (r: Row) => String(r.status ?? '').trim().toLowerCase() === 'inactive';
    const toOpt = <T extends Row>(rows: T[], labelKey: keyof T, extraKeys?: Array<keyof T>): MasterOpt[] =>
      (rows || []).map(r => {
        const extra: Record<string, unknown> = {};
        extraKeys?.forEach(k => { extra[k as string] = r[k]; });
        const label = String(r[labelKey] ?? '');
        return isOff(r)
          ? { value: String(r.id), label, extra, disabled: true, disabledReason: `${label} · Inactive in the master · cannot be selected` }
          : { value: String(r.id), label, extra };
      }).sort((a, b) => Number(!!a.disabled) - Number(!!b.disabled));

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
    };

    loadSegmentCodes().then(setSegCodes).catch(() => {});
    const cached = readProductMasterBundle<Bundle>();
    if (cached) {
      hydrate(cached);
      setMastersLoading(false);
      // The list fetched it a moment ago: no second download.
      if (isProductMasterBundleJustFetched()) return;
    }

    (async () => {
      try {
        hydrate(await fetchProductBundle<Bundle>());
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
        loadSegmentCodes(true).then(setSegCodes).catch(() => {});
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
          : await fetchProduct<ProductDto>(initialId);
        setProductId(p.id);
        setProductCodeFromApi(p.product_code ?? '');
        setName(p.name ?? '');
        setGenericName(p.generic_name ?? '');
        setDescription(p.description ?? '');
        setBrand(p.brand ?? '');
        setSegmentId(p.segment_id ? String(p.segment_id) : '');
        setHazType(p.haz_type ?? '');
        setHazClassId(p.haz_class_id && p.haz_type !== 'Non-Haz' ? String(p.haz_class_id) : '');   // Non-Haz has no class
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
        {
          type Rel = Record<string, unknown> | null | undefined;
          const rel = p as unknown as Record<string, Rel>;
          const str = (v: unknown) => String(v ?? '').trim();
          const mk = (r: Rel, label: string, extra?: Record<string, unknown>): MasterOpt | undefined =>
            (r && r.id != null && label ? { value: String(r.id), label, extra, disabled: true, disabledReason: `${label} · Inactive in the master · cannot be selected` } : undefined);
          const seg = rel.segment, uom = rel.uom, hsn = rel.hsn, gst = rel.gst_percentage;
          const pct = parseFloat(str(gst?.percentage));
          setSavedOpts({
            seg: mk(seg, str(seg?.title ?? seg?.name) && segmentLabel(str(seg?.title ?? seg?.name), str(seg?.regulatory_status)), { name: str(seg?.title ?? seg?.name), regulatory_status: str(seg?.regulatory_status) }),
            haz: p.haz_type !== 'Non-Haz' ? mk(rel.haz_class, str(rel.haz_class?.name)) : undefined,
            uom: mk(uom, str(uom?.title ?? uom?.name) && str(uom?.title ?? uom?.name) + (str(uom?.short_code) ? ` (${str(uom?.short_code)})` : '')),
            hsn: mk(hsn, str(hsn?.hsn_code) && str(hsn?.hsn_code) + (str(hsn?.description) ? ` — ${str(hsn?.description).slice(0, 40)}` : '')),
            cond: mk(rel.condition, str(rel.condition?.title ?? rel.condition?.name)),
            pack: mk(rel.packaging_material, str(rel.packaging_material?.title ?? rel.packaging_material?.name)),
            gst: mk(gst, Number.isFinite(pct) ? `${Number(pct.toFixed(2))}%` : '', { percentage: gst?.percentage }),
          });
        }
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
    haz_class_id: hazClassId && hazType !== 'Non-Haz' ? Number(hazClassId) : null,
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
    // Same rules as the API: the "before expiry" counts need Expires After and must be smaller.
    if (!shelf.exp && (shelf.best || shelf.scrap || shelf.alert)) errs.shelf = 'Enter Expires After first — Best Before, Scrap Alert and Send Alert are counted back from it';
    else if ((['best', 'scrap', 'alert'] as const).some(k => shelfBad(k))) errs.shelf = 'Best Before, Scrap Alert and Send Alert must be less than Expires After';
    const hasPrimary = !!primaryImageFile || !!primaryImagePath;
    // One image is required (same as the API); more are optional.
    if (!hasPrimary) errs.primaryImage = 'Primary image is required';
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
      put('haz_class_id', hazClassId && hazType !== 'Non-Haz' ? Number(hazClassId) : null);
      put('uom_id', uomId ? Number(uomId) : null);
      put('hsn_id', hsnId ? Number(hsnId) : null);
      put('condition_id', conditionId ? Number(conditionId) : null);
      put('packaging_material_id', packagingMaterialId ? Number(packagingMaterialId) : null);
      put('confidential_info', confidential);
      put('cold_chain', coldChain === 'Yes' ? '1' : '0');
      put('cold_chain_temp_min', coldChain === 'Yes' ? coldChainMin : '');
      put('cold_chain_temp_max', coldChain === 'Yes' ? coldChainMax : '');
      if (gstToCommit) put('gst_id', Number(gstToCommit));

      // Images go as one ordered list (saved by path, new as files). The backend deletes any saved
      // image missing from the list, so it is always sent in full.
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

      // Inventory Details: '' clears a saved value.
      put('expires_after_days', shelf.exp);
      put('best_before_days', shelf.best);
      put('scrap_alert_days', shelf.scrap);
      put('send_alert_days', shelf.alert);

      fd.append('product_attachment', prodAttachmentPath ?? '');
      if (prodAttachmentFile) fd.append('product_attachment_file', prodAttachmentFile);

      const saved = await saveProductCore(fd);

      setProductId(saved.id);
      setProductCodeFromApi(saved.product_code ?? '');
      setPrimaryImagePath(saved.primary_image ?? null);
      setPrimaryImageUrl(saved.primary_image_url ?? (saved.primary_image ? resolveFileUrl(saved.primary_image) : null));
      setPrimaryImageFile(null);
      setSecondaryImagePaths(saved.secondary_images ?? []);
      setSecondaryImageUrls(saved.secondary_images_url ?? (saved.secondary_images ?? []).map(s => resolveFileUrl(s)));
      setSecondaryImageFiles([]);
      setProdAttachmentPath(saved.product_attachment ?? null);
      setProdAttachmentUrl(saved.product_attachment_url ?? (saved.product_attachment ? resolveFileUrl(saved.product_attachment) : null));
      setProdAttachmentFile(null);
      coreBaselineArmedRef.current = true;

      if (isPurchaseDept) {
        onSaved(saved.id, true);
        if (!gstToCommit) toast.success('Product saved', 'Product created successfully');
        return true;
      }
      onSaved(saved.id, false);
      if (opts?.successToast) toast.success('Product updated', opts.successToast);
      else if (!gstToCommit) toast.success('Core saved', 'Product Core Information saved');
      if (advance) setTab('sales');
      return true;
    } catch (e: unknown) {
      const msg = apiError(e, 'Failed to save Core information.');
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
      let usage: ProductUsage = {};
      try {
        usage = await fetchProductUsage(productId);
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

  /** Map GST: a new product is created with it; an existing one saves the GST without leaving the step. */
  const mapGstNow = async () => {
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
      await saveProductSales(productId, {
        base_price: basePriceNum || null,
        gst_id: gstId ? Number(gstId) : null,
        gst_amount: gstAmt || null,
        total_price: totalPrice || null,
        mark_bottom: markBottom || null,
      });
      onSaved(productId, true);
      toast.success('Product saved', 'Product created successfully');
    } catch (e: unknown) {
      const msg = apiError(e, 'Failed to save Sales information.');
      toast.error('Save failed', msg);
    } finally {
      setSaving(false);
    }
  };

  const persistVendors = async (list: VendorEntry[]): Promise<boolean> => {
    if (!productId) return false;
    try {
      await saveProductVendors(productId, list.map(v => ({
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
      })));
      return true;
    } catch (e: unknown) {
      toast.error('Save failed', apiError(e, 'Failed to save suppliers.'));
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
    <MasterFormOverlay ref={backdropRef} className="apm-backdrop" bare={supplierOnly}>
      {supplierOnly && !supplierPopupOpen && !supplierPopupFiredRef.current && <SupplierSkeleton onClose={onClose} zIndex={aboveFormZ} />}
      <MasterFormBox className={`apm-modal${supplierOnly ? ' apm-modal-hidden' : ''}`} onClick={(e) => e.stopPropagation()}>
        {saving && <div className="apm-busy-veil" aria-hidden />}
        <MasterPopupHeader form onClose={onClose} busy={saving}
          icon={MasterIcon.tag(20)}
          title={<>
            {initialId ? 'Edit Product' : 'Add Product'}
            {initialId != null && headerProductCode && <span className="apm-title-code">— {headerProductCode}</span>}
          </>}
          sub={initialId
            ? 'Update this product’s details, pricing, GST and supplier mapping, then save your changes.'
            : 'Create products with pricing, compliance, quality controls, and supplier mapping for procurement and sales readiness.'}
          actions={<>
            <Tooltip label={productId ? 'Map / manage GST %' : 'Save Product Core Information (Stage 1) before mapping a GST %'}>
              <MasterPopupHeadButton
                disabled={saving || gstChecking || !productId}
                onClick={() => { void openGstMap(); }}
              >
                {gstRow ? `GST ${gstPctNum}%` : 'GST (%)'}
              </MasterPopupHeadButton>
            </Tooltip>
            {!isSalesDept && (
              <Tooltip label={productId ? 'Map a supplier to this product' : 'Save Product Core Information (Stage 1) before mapping suppliers'}>
              <MasterPopupHeadButton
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
                {MasterIcon.userPlus()}
                Map Supplier
              </MasterPopupHeadButton>
              </Tooltip>
            )}
          </>} />

        <MasterStages current={tab === 'core' ? 1 : 2} steps={[
          { title: 'Product Core Information', sub: 'Identity, classification & general info', icon: MasterIcon.box() },
          ...(isPurchaseDept ? [] : [{ title: 'For Sales Department', sub: 'Pricing, GST & sales details', icon: MasterIcon.dollar() }]),
        ]} />

        <MasterFormBody className="apm-body" ref={bodyRef}>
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
                <SectionCard {...CORE_SEC}>
                  <Field label="Product Name" required error={fieldErrors.name}>
                    <MasterInput placeholder="Enter product name" maxLength={PRODUCT_NAME_MAX} value={name} onChange={e => handleProductNameChange(e.target.value, 'name', setName)} />
                  </Field>

                  <div className="apm-grid-2">
                    <Field label="Generic Name" required error={fieldErrors.genericName}>
                      <MasterInput placeholder="Enter generic name" maxLength={GENERIC_NAME_MAX} value={genericName} onChange={e => handleProductNameChange(e.target.value, 'genericName', setGenericName)} />
                    </Field>
                    <Field label="Segment" required addNew onAdd={() => setQuickAdd('segments')} error={fieldErrors.segmentId}>
                      <MasterPicker single keys flat softCode codeFirst showEnd rowIcon={false} disabled={segChecking} noun="segment" rows={5.2} menuClassName="apm-seg-menu"
                        options={optSegments.map(o => {
                          const reg = segmentReg(o.extra?.regulatory_status as string);
                          const regLabel = reg ? (reg === 'highly' ? 'High Regulatory' : 'Low Regulatory') : '';
                          return { value: o.value, title: String(o.extra?.name ?? o.label), code: segCodes[o.value] || undefined, keywords: regLabel, off: o.disabled ? o.disabledReason || 'Not available' : undefined,
                            end: reg ? <MkPill tone={reg === 'highly' ? 'red' : 'green'} dot>{regLabel}</MkPill> : undefined };
                        })}
                        selected={segmentId ? [segmentId] : []} onChange={(v) => { if (v[0] && v[0] !== segmentId) void requestSegmentChange(v[0]); }}
                        placeholder="Select Segment" groupTitle="Segments" searchPlaceholder="Search segment ID or name" />
                    </Field>
                  </div>

                  <div className="apm-grid-2">
                    <Field label="Product Printable Description" required error={fieldErrors.description}>
                      <div className="apm-ta-box">
                        <MasterTextarea
                          className="apm-textarea"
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
                    <Field label="Make / Brand / Specifications" required error={fieldErrors.brand}>
                      <MasterTextarea className="apm-textarea" placeholder="Make / Brand / Specifications" rows={3}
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
                    <Field label="Product Images" required
                      error={fieldErrors.primaryImage ? 'Add at least one product image — the first one is the main image' : undefined}>
                      <ImageDrop
                        label="Product Images"
                        hint="Click to upload"
                        sub="PNG or JPG · you can add multiple images · the first one is the main image"
                        items={[...(primaryPreview ? [primaryPreview] : []), ...secondaryPreviews].map((src, i) => ({ key: String(i), src }))}
                        mainIndex={primaryPreview ? 0 : -1}
                        mainSub="The first image is the main product image"
                        accept=".png,.jpg,.jpeg,.jfif,.jpe,.pjpeg,image/png,image/jpeg,image/pjpeg"
                        camera={{ title: 'Product images', subject: 'the product', namePrefix: 'product-image' }}
                        max={IMG_MAX}
                        maxText={IMG_MAX_TEXT}
                        onPick={onImagesUpload}
                        onRemove={removeImage}
                        onMakeMain={makeMainImage}
                      />
                    </Field>
                    <Field label="Product Attachment">
                      <FileDrop
                        hint="Click to upload"
                        sub="PDF, Word or image file"
                        file={attachmentPreview ? {
                          name: attachmentName || 'Attachment',
                          meta: prodAttachmentFile ? `${fileSize(prodAttachmentFile.size)} · Ready to upload` : 'Saved',
                          href: attachmentPreview,
                        } : null}
                        accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.gif,.webp,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/gif,image/webp"
                        camera={{ title: 'Product attachment', subject: 'the product document', namePrefix: 'product-attachment' }}
                        onPick={onAttachmentUpload}
                        onRemove={clearAttachment}
                      />
                    </Field>
                  </div>

                </SectionCard>

                <SectionCard {...GENERAL_SEC}>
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
                      {/* Locked (and cleared) for Non-Haz; until a type is chosen, picking a class marks the product Haz. */}
                      <Field
                        label="Haz Class"
                        required={hazType === 'Haz'}
                        addNew={hazType !== 'Non-Haz'}
                        onAdd={() => setQuickAdd('haz_class')}
                        error={fieldErrors.hazClassId}
                      >
                        <SelectInput
                          value={hazClassId}
                          disabled={hazType === 'Non-Haz'}
                          onChange={(v) => {
                            setHazClassId(v);
                            clearFieldError('hazClassId');
                            if (v && hazType !== 'Haz') { setHazType('Haz'); clearFieldError('hazType'); }
                          }}
                          placeholder={hazType === 'Non-Haz' ? 'Not needed for Non-Haz' : 'Select Haz Class'}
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
                          {/* Presets switch Cold Chain on and fill Min / Max; only the inputs lock while off. */}
                          <Field
                            label="Temperature Range"
                            required
                            error={fieldErrors.coldChainTemp}
                            labelExtra={
                              <span className="apm-temp-presets">
                                {/* The preset matching the typed Min / Max is highlighted. */}
                                {COLD_CHAIN_PRESETS.map(pr => (
                                  <span key={pr.label}
                                    className={`apm-temp-chip${coldChain !== 'Yes' ? ' is-off' : ''}${coldChain === 'Yes' && coldChainMin === String(pr.min) && coldChainMax === String(pr.max) ? ' is-on' : ''}`}>
                                    <b>{pr.label}</b> {pr.min}…{pr.max}°C
                                  </span>
                                ))}
                              </span>
                            }
                          >
                            <div className="apm-temp-range">
                              <div className="apm-temp-input">
                                {MasterIcon.thermo(15, 2.2, { className: 'apm-temp-ico' })}
                                <MasterInput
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
                                {MasterIcon.thermo(15, 2.2, { className: 'apm-temp-ico' })}
                                <MasterInput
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
                    <Field label="Confidential Info">
                      <div className="apm-ta-box">
                        <MasterTextarea
                          className="apm-textarea"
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
                  icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>}
                  title="PRODUCT INVENTORY DETAILS"
                  badge={<span className="apm-opt">Optional</span>}
                >
                  <div className="apm-shelf">
                    {SHELF_FIELDS.map(f => (
                      <div key={f.key} className={`apm-shelf-f${shelfBad(f.key) ? ' is-err' : ''}`}>
                        <span className="mk-f__label">
                          {f.label}
                          <Tooltip label={f.tip}><span className="apm-shelf-q">?</span></Tooltip>
                        </span>
                        <div className="apm-shelf-in">
                          <MasterInput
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
                  icon={MasterIcon.dollar()}
                  title="FOR SALES DEPARTMENT"
                >
                  <div className="apm-grid-2">
                    <Field label="Product Selling Price (Without GST)" error={fieldErrors.basePrice}>
                      <MasterInput placeholder="Enter base price" type="number" value={basePrice} onChange={e => { setBasePrice(e.target.value); clearFieldError('basePrice'); }} />
                    </Field>
                    <Field label="GST %" auto autoLabel="Mapped" error={fieldErrors.gstId}>
                      <Tooltip label='Use the "GST (%)" button at the top to map GST'>
                        <div className="apm-gstlock">
                          <MasterAutoInput label="GST %" value={optGst.find(o => o.value === gstId)?.label ?? ''} placeholder="Map GST % from the header GST button" />
                          <span className="mk-f__lock" aria-hidden="true">{MasterIcon.lock(11, 2.4)}</span>
                        </div>
                      </Tooltip>
                    </Field>
                  </div>
                  <div className="apm-grid-2">
                    <Field label="GST Amount">
                      <MasterInput className="apm-calc" value={gstAmt} readOnly tabIndex={-1} />
                    </Field>
                    <Field label="Total Selling Price">
                      <MasterInput className="apm-calc" value={totalPrice} readOnly tabIndex={-1} />
                    </Field>
                  </div>
                </SectionCard>
              )}
            </>
          )}

          {supplierPopupOpen && (
            <MasterMapPopup className="mk-std" zIndex={aboveFormZ} busy={saving}
              icon={MasterIcon.userPlus()}
              title={`Map Product Suppliers${headerProductCode ? ` · ${headerProductCode}` : ''}`}
              sub={name ? <><MkClip text={name} max={60} /> — link suppliers with price & GST.</> : 'Link suppliers with price & GST.'}
              onClose={() => { if (mapPopupIsTop()) closeSupplierPopup(); }}
              cardTitle="Mapped Product Suppliers"
              cardSub="Suppliers who can supply this product, with price & GST"
              action={(
                <Tooltip label="Select a GST rate for this product (Sales Config) before mapping a supplier." disabled={canMapSupplier}>
                  <MasterPopupAction disabled={!canMapSupplier || saving} onClick={() => setVendorMapGateOpen(true)}>
                    {MasterIcon.plus(13, 2.6)}Map Supplier
                  </MasterPopupAction>
                </Tooltip>
              )}
              rows={supRows} rowKey={r => r.v.id} columns={mapCols}
              searchPlaceholder="Search supplier, code, state or contact..." match={matchMapRow}
              unit="suppliers"
              emptyTitle="No suppliers mapped yet"
              emptyText={<>Use <em>Map Supplier</em> to link a <em>Domestic</em> supplier (price with GST) or an <em>International</em> supplier (price in its currency) to this product.</>}
              note={headerProductCode ? <>Changes apply to <b>{headerProductCode}</b></> : 'Changes apply to this product'}
              /* In edit mode each change is saved as it happens, so Save just closes. */
              onSave={persistsImmediately ? closeSupplierPopup : saveVendorsAndFinish}>

              {vendorDraftOpen && (
                <MasterPopup formHeader width={1120} zIndex={aboveFormZ} className="mk-mt-pop mk-stm" busy={saving}
                  icon={MasterIcon.userPlus(null)}
                  title={`${vendorEditingId ? 'Edit Mapped Supplier' : 'Map Supplier'} · ${vendorIsIntl ? 'International' : 'Domestic'}`}
                  sub={<>
                    {vendorIsIntl ? 'Link an overseas supplier with its price in foreign currency for ' : 'Link an Indian supplier with price & GST for '}
                    {name ? <b><MkClip text={name} max={15} /></b> : 'this product'}
                  </>}
                  onClose={closeVendorDraft}
                  footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are fetched and locked</MasterPopupNote>}
                  footer={<>
                    {!vendorEditingId && (
                      <MasterPopupButton onClick={() => { closeVendorDraft(); setVendorMapGateOpen(true); }} disabled={saving}>
                        {MasterIcon.chevronLeft(14, 2.4)}Back
                      </MasterPopupButton>
                    )}
                    <MasterPopupButton onClick={closeVendorDraft} disabled={saving}>Cancel</MasterPopupButton>
                    <MasterPopupButton primary onClick={saveVendorDraft} busy={saving}>
                      {!saving && MasterIcon.check(14, 2.6)}
                      {saving ? 'Saving…' : (vendorEditingId ? 'Save Changes' : 'Save')}
                    </MasterPopupButton>
                  </>}>
                  <div ref={vendorBodyRef} className="mk-mt-form">
                    <MasterPopupCard icon={vendorIsIntl ? MasterIcon.globe(null) : MasterIcon.flag(null)} title="Supplier Details"
                      sub="Pick a supplier — code, type, location and contact fill in automatically">
                      <MasterFormGrid cols={3}>
                        <MasterField label="Supplier Name" className="mk-stm-sup" required error={vendorErrors.vendor}
                          onAdd={() => setSupplierGateOpen(true)} addTitle="Add a new supplier">
                          <MasterPicker single keys flat softCode showEnd rowIcon={false} disabled={saving}
                            options={vendorPickOpts.map(v => ({
                              value: v.code,
                              title: [v.name || '—', vendorIsIntl && v.country].filter(Boolean).join(' · '),
                              code: v.code ? formatSupplierCode(v.code) : undefined,
                              end: v.type ? <MkPill tone="teal">{v.type}</MkPill> : undefined,
                              keywords: [v.type, v.city, v.state, v.country].filter(Boolean).join(' '),
                            }))}
                            selected={vendorSelectedCode ? [vendorSelectedCode] : []}
                            onChange={(v) => { setVendorSelectedCode(v[0] ?? ''); clearVendorError('vendor'); }}
                            onSearch={setVendorQ} loading={vendorFinding} noun="supplier" pageSize={30} rows={5.2} menuMinWidth={460} menuStart menuClassName="mk-stm-sups"
                            placeholder="Select Supplier Name" groupTitle={`${vendorIsIntl ? 'International' : 'Domestic'} Suppliers`}
                            searchPlaceholder={`Search supplier code, name${vendorIsIntl ? ' or country' : ''}`} />
                        </MasterField>
                        {vendorAuto('Supplier Code', vendorSelected ? formatSupplierCode(vendorSelected.code) : '', 'Auto-fills from supplier')}
                        {vendorAuto('Supplier Type', vendorSelected?.type)}
                        {vendorIsIntl ? vendorAuto('Country', vendorSelected?.country) : vendorAuto('State', vendorSelected?.state)}
                        {vendorIsIntl
                          ? vendorAuto('City / Region', vendorSelected?.city)
                          : vendorAuto('GST State Code', vendorSelected?.stateCode)}
                        {vendorAuto('Contact Person', vendorSelected?.contact)}
                      </MasterFormGrid>
                    </MasterPopupCard>

                    <MasterPopupCard icon={vendorIsIntl ? MasterIcon.globe(null) : MasterIcon.rupee(null)} title={vendorIsIntl ? 'Price & Currency' : 'Price & GST'}
                      sub={vendorIsIntl ? 'Enter the price in the supplier currency — INR equivalent is calculated' : 'Enter the unit price — GST amount and total are calculated'}
                      actions={vendorIsIntl && <span className="mk-stm-chip">No GST — overseas supplier</span>}>
                      <MasterFormGrid cols={4}>
                        {vendorIsIntl ? (
                          <>
                            <MasterField label="Currency" required>
                              <SelectInput
                                value={vendorCurrency}
                                onChange={setVendorCurrency}
                                placeholder="Select currency"
                                options={INTL_CURRENCIES.map(c => ({ value: c, label: c }))}
                              />
                            </MasterField>
                            <MasterField label={`Price (${vendorCurrency})`} required error={vendorErrors.price}>
                              <MasterInput type="number" placeholder="Price in supplier currency"
                                value={vendorPurchasePrice} onChange={e => { setVendorPurchasePrice(e.target.value); clearVendorError('price'); }} disabled={saving} />
                            </MasterField>
                            <MasterField label={`Exchange Rate (₹ per ${vendorCurrency})`} required error={vendorErrors.fx}>
                              <MasterInput type="number" placeholder="e.g. 83.50"
                                value={vendorFxRate} onChange={e => { setVendorFxRate(e.target.value); clearVendorError('fx'); }} disabled={saving} />
                            </MasterField>
                            {vendorAuto('INR Equivalent (₹)', vendorPurchasePrice.trim() === '' || !vendorFx ? '' : (vendorPp * vendorFx).toFixed(2), 'Auto-computed')}
                          </>
                        ) : (
                          <>
                            <MasterField label="Price (₹)" required error={vendorErrors.price}>
                              <MasterInput type="number" placeholder="Enter purchase price" value={vendorPurchasePrice} onChange={e => { setVendorPurchasePrice(e.target.value); clearVendorError('price'); }} disabled={saving} />
                            </MasterField>
                            <MasterField label="GST %">
                              <Tooltip label="GST % comes from the product's Sales Config (Step 2)">
                                <div><MasterAutoInput value={gstPctStr || ''} tag="MAPPED" label="GST %" placeholder="—" /></div>
                              </Tooltip>
                            </MasterField>
                            {vendorAuto('GST Amount (₹)', vendorPurchasePrice.trim() === '' ? '' : vendorGsta.toFixed(2), 'Auto-computed')}
                            {vendorAuto('Total Amount (₹)', vendorPurchasePrice.trim() === '' ? '' : vendorTota.toFixed(2), 'Auto-computed')}
                          </>
                        )}
                      </MasterFormGrid>
                    </MasterPopupCard>
                  </div>
                </MasterPopup>
              )}
              {createPortal((
                <>
                  {supplierGateOpen && (
                    <Suspense fallback={<MasterFormWait />}>
                      {/* The same detailed Add Supplier chooser as the Supplier page. */}
                      <SupplierScopeGate
                        detailed
                        noOutsideClose
                        zIndex={aboveFormZ}
                        onClose={() => setSupplierGateOpen(false)}
                        onChoose={(scope) => { setSupplierGateOpen(false); setSupplierAddScope(scope); }}
                      />
                    </Suspense>
                  )}

                  {vendorMapGateOpen && (
                    <MasterPopup formHeader width={940} zIndex={aboveFormZ} className="mk-mt-pop mk-stm mk-std apm-mapgate" icon={MasterIcon.userPlus(null)}
                      title="Map Supplier"
                      sub={<>Choose the supplier type for {name ? <b><MkClip text={name} max={40} /></b> : 'this product'}</>}
                      onClose={() => setVendorMapGateOpen(false)}
                      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Pick the supplier type to map from the Supplier Master</MasterPopupNote>}
                      footer={<MasterPopupButton onClick={() => setVendorMapGateOpen(false)}>Cancel</MasterPopupButton>}>
                      <MasterPopupCard icon={MasterIcon.userPlus(null)} title="Choose Supplier Type" sub="Is the supplier based in India or overseas? Pick one to continue">
                        <MasterChoices>
                          <MasterChoice icon={MasterIcon.flag(null)} tag={vendorCountTag('domestic')} title="Domestic Supplier" selected={false} onSelect={() => pickVendorScope('domestic')}
                            desc="Supplier based in India — price in ₹ with GST applied." points={['Price in INR (₹)', 'GST % with CGST / SGST / IGST', 'State & GST state code']} />
                          <MasterChoice icon={MasterIcon.globe(null)} tag={vendorCountTag('international')} title="International Supplier" selected={false} onSelect={() => pickVendorScope('international')}
                            desc="Overseas supplier — price in its own currency, no GST charged." points={['Price in supplier currency', 'Exchange rate to INR', 'No GST — overseas supplier']} />
                        </MasterChoices>
                      </MasterPopupCard>
                    </MasterPopup>
                  )}

                  {supplierAddScope !== null && (
                    <Suspense fallback={<MasterFormWait />}>
                      <AddVendorModal
                        scope={supplierAddScope}
                        canMapProducts={false}
                        onClose={() => setSupplierAddScope(null)}
                        onSubmit={(payload) => {
                          const addedScope = supplierAddScope ?? vendorScope;
                          setSupplierAddScope(null);
                          void refreshVendorOpts(payload.companyName, addedScope);
                        }}
                      />
                    </Suspense>
                  )}
                </>
              ), document.body)}

            </MasterMapPopup>
          )}
        </MasterFormBody>

        <MasterPopupFooter start={<MasterPopupNote>Fields marked with <MasterRequiredMark /> are required</MasterPopupNote>}>
            {tab === 'core' && (
              <MasterPopupButton disabled={saving} onClick={onClose}>Cancel</MasterPopupButton>
            )}
            {tab === 'sales' && (
              <MasterPopupButton disabled={saving} onClick={() => setTab('core')}>
                {MasterIcon.chevronLeft()}
                Previous
              </MasterPopupButton>
            )}
            <MasterPopupButton
              primary
              disabled={saving || loadingEdit || mastersLoading}
              onClick={() => {
                if (tab === 'core') saveCore();
                else                saveSales();
              }}
            >
              {saving ? <span className="apm-spinner" /> : null}
              {!saving && MasterIcon.save()}
              {saving ? 'Saving…' : (tab === 'core' ? (isPurchaseDept ? <>Save &amp; Close</> : <>Save &amp; Next</>) : (initialId != null ? <>Update Product</> : <>Submit Product</>))}
              {!saving && tab === 'core' && !isPurchaseDept && MasterIcon.chevronRight()}
            </MasterPopupButton>
        </MasterPopupFooter>
      </MasterFormBox>

      {segGatePending && (
        <MasterPopup width={SEG_GATE_W} zIndex={aboveFormZ} busy={saving} icon={MasterIcon.warning(null, 2.2)}
          title="Suppliers are mapped to this segment" sub="Unmap them before moving this product to another segment"
          onClose={() => setSegGatePending('')}
          footer={<MasterPopupButton onClick={() => setSegGatePending('')} disabled={saving}><span>Keep “<MkClip text={labelOf(optSegments, segmentId)} />”</span></MasterPopupButton>}>
          <div className="apm-seg-gate-note">
            <i className="ri-error-warning-line" />
            <span>
              <b>{vendors.length}</b> supplier{vendors.length !== 1 ? 's' : ''} mapped under{' '}
              <b><MkClip text={labelOf(optSegments, segmentId)} /></b>. Unmap {vendors.length !== 1 ? 'them' : 'it'} to move this
              product to <b><MkClip text={labelOf(optSegments, segGatePending)} /></b>.
            </span>
          </div>
          <MasterPopupTableBox dense>
            <MasterTable columns={segGateCols} rows={supRows} rowKey={r => r.v.id} empty="" />
          </MasterPopupTableBox>
        </MasterPopup>
      )}

      {/* Map GST, with the GST (%) Master over it. */}
      {gstMapOpen && (
        <MasterPopup size="form" width={560} zIndex={aboveFormZ} busy={saving} icon={SVC_ICONS.pct}
          title={`Map GST (%)${headerProductCode ? ` · ${headerProductCode}` : ''}`}
          sub={name.trim()
            ? <><MkClip text={name.trim()} max={30} /> — select the GST percentage to map for this product.</>
            : 'Select the GST percentage to map for this product.'}
          onClose={closeGstMap}
          footer={<>
            <MasterPopupButton onClick={closeGstMap} disabled={saving}>Cancel</MasterPopupButton>
            <MasterPopupButton primary busy={saving} disabled={!gstMapValue} onClick={() => { void mapGstNow(); }}>{MasterIcon.check()}Map GST</MasterPopupButton>
          </>}>
          <MasterPopupCard icon={SVC_ICONS.pct} title="GST Details"
            actions={gstRow ? <MkPill tone="teal" dot>Mapped · {+gstPctNum}%</MkPill> : undefined}>
            <MasterField label="GST %" required onAdd={() => setGstMasterOpen(true)}>
              <MasterGstPicker value={gstMapValue} onChange={setGstMapValue}
                rates={optGstSorted.map(o => ({ id: o.value, pct: parseFloat(String(o.extra?.percentage ?? o.label)), label: o.label }))} />
            </MasterField>
          </MasterPopupCard>
        </MasterPopup>
      )}

      {gstMasterOpen && (
        <MasterPopup size="form" width={560} zIndex={aboveFormZ} busy={!!gstBusy} icon={SVC_ICONS.pct} title="GST (%) Master"
          sub="Manage the GST percentage values available across products"
          onClose={() => setGstMasterOpen(false)}
          footer={
            <MasterPopupButton primary onClick={() => setGstMasterOpen(false)} disabled={!!gstBusy}>
              {MasterIcon.chevronLeft(null, 2.4)}
              Back to Map GST
            </MasterPopupButton>
          }>
          <MasterPopupCard icon={SVC_ICONS.pct} title="GST Rates" count={optGst.length}
            actions={<>
              <MasterInput className="apm-gstm-new" type="number" min="0" max="100" step="0.5" placeholder="e.g. 18"
                value={newGstRate} onChange={e => setNewGstRate(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void addGstRate(); }} />
              <MasterPopupAction busy={gstBusy === 'add'} disabled={!!gstBusy} onClick={() => { void addGstRate(); }}>{MasterIcon.plus(13, 2.6)}Add Rate</MasterPopupAction>
            </>}>
            {optGst.length === 0 ? (
              <MasterPopupEmpty>No GST rates yet. Add one above.</MasterPopupEmpty>
            ) : (
              <MasterPopupTable maxRows={6}
                head={['Sr. No', 'GST Rate', 'Action']}
                rows={optGstSorted.map((o, i) => [
                  <MkSr key="sr" n={i + 1} pad />,
                  <MkPill key="rate" tone="teal">{o.label}</MkPill>,
                  <MkActions key="act">
                    <MkAction soft icon={MasterIcon.trash()} label="Remove rate" busy={gstBusy === o.value} disabled={!!gstBusy} onClick={() => { void removeGstRate(o.value); }} />
                  </MkActions>,
                ])} />
            )}
          </MasterPopupCard>
        </MasterPopup>
      )}

      {quickAdd === 'segments' ? (
        <Suspense fallback={<MasterFormWait />}>
          <ProductSegmentQuickAdd
            existing={null}
            onClose={() => setQuickAdd(null)}
            onSave={async (form: SegmentForm) => {
              try {
                const row = await createSegment(form);
                onMasterAdded('segments', { ...row, title: row.title ?? row.name });
                setQuickAdd(null);
                toast.success('Segment added', String(row.name ?? row.title ?? form.name));
              } catch (e: any) {
                toast.error('Save failed', e?.response?.data?.message ?? 'Could not save segment');
              }
            }}
          />
        </Suspense>
      ) : quickAdd && (
        <Suspense fallback={<MasterFormWait />}><ProductQuickAdd
          slug={quickAdd}
          className="apm-qadd"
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
    </MasterFormOverlay>
  ), document.body);
}

/** A form section: the kit card, with the fields stacked 8px apart. */
function SectionCard({ icon, title, badge, children }: { icon: ReactNode; title: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <MasterPopupCard icon={icon} title={<>{title}{badge}</>}>
      <div className="apm-section-body">{children}</div>
    </MasterPopupCard>
  );
}

/** The Map popup's columns, only counted by its loading shimmer. */
const SKELETON_COLS = mapColumns({ busy: true, onUnmap: () => {} });
/** Supplier-only mode, while the product loads: the Map Product Suppliers popup with shimmer rows. */
function SupplierSkeleton({ onClose, zIndex }: { onClose: () => void; zIndex?: number }) {
  return (
    <MasterMapPopup className="mk-std" loading zIndex={zIndex} icon={MasterIcon.userPlus()} title="Map Product Suppliers" sub="Link suppliers with price & GST."
      onClose={onClose} cardTitle="Mapped Product Suppliers" cardSub="Suppliers who can supply this product, with price & GST"
      action={<MasterPopupAction disabled>{MasterIcon.plus(13, 2.6)}Map Supplier</MasterPopupAction>}
      rows={[] as MapRow[]} rowKey={r => r.v.id} columns={SKELETON_COLS} unit="suppliers" emptyTitle="" />
  );
}

/** The Core tab while it loads: its real section cards with shimmer fields in the same layout. */
function FormSkeleton() {
  const F = MasterFieldSkeleton;
  return (
    <>
      <SectionCard {...CORE_SEC}>
        <F label={18} height={42} />
        <div className="apm-grid-2"><F label={30} height={42} /><F label={22} height={42} /></div>
        <div className="apm-grid-2"><F label={34} height={80} /><F label={20} height={80} /></div>
        <div className="apm-grid-2"><F label={28} height={80} /><F label={32} height={80} /></div>
      </SectionCard>
      <SectionCard {...GENERAL_SEC}>
        <div className="apm-grid-3">{[44, 36, 30, 52, 40, 56].map((w, i) => <F key={i} label={w} height={42} />)}</div>
      </SectionCard>
    </>
  );
}



/** GST % picker; the menu is portalled so the popup's rounded clip doesn't cut it off. */

const fileSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

type PrevStage = {
  name: string;
  fields: { group?: string; label: string; value: string; node?: ReactNode; full?: boolean }[];
};

/** Summary strip: each stage's fields grouped by consecutive group name. */
function PreviousStages({ open, onToggle, completed, stages }: { open: boolean; onToggle: () => void; completed: number; stages: PrevStage[] }) {
  return (
    <MasterPrevSummary open={open} onToggle={onToggle} done={completed}>
      {stages.map((s, si) => {
        const groups: Array<{ name: string; fields: PrevStage['fields'] }> = [];
        for (const f of s.fields) {
          const g = f.group ?? '';
          if (!groups.length || groups[groups.length - 1].name !== g) groups.push({ name: g, fields: [] });
          groups[groups.length - 1].fields.push(f);
        }
        return (
          <MasterPrevStage key={s.name} num={si + 1} title={s.name}>
            {groups.map(g => (
              <MasterPrevGroup key={g.name} title={g.name}>
                {g.fields.map(f => <MasterPrevCell key={f.label} label={f.label} value={f.value} node={f.node} full={f.full} />)}
              </MasterPrevGroup>
            ))}
          </MasterPrevStage>
        );
      })}
    </MasterPrevSummary>
  );
}
