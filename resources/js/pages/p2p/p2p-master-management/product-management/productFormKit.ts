/* Add / Edit Product form: its types, fixed lists and small helpers (no React).
   The form's JSX pieces live in ProductFormPieces.tsx. */
import type { SupplierScope } from '../supplier-management/SupplierScopeGate';
import { formatSupplierCode } from '../../../../utils/formatSupplierCode';

export type Tab = 'core' | 'sales';

/** A dropdown option built from a master row. */
export type MasterOpt = { value: string; label: string; extra?: Record<string, unknown> };

/* ── Inventory ── */

export const HAZ_TYPES = ['Non-Haz', 'Haz'];

// Inventory Details (saved with step/core): Expires After counts from stock receipt; the rest back from expiry.
export type ShelfKey = 'exp' | 'best' | 'scrap' | 'alert';
export const SHELF_FIELDS: Array<{ key: ShelfKey; label: string; help: string; tip: string }> = [
  { key: 'exp',   label: 'Expires After', help: 'Days after stock is received', tip: 'Number of days after the goods are received (GRN) on which the stock expires.' },
  { key: 'best',  label: 'Best Before',   help: 'Days before expiry',           tip: 'Number of days before the expiry date.' },
  { key: 'scrap', label: 'Scrap Alert',   help: 'Days before expiry',           tip: 'Number of days before the expiry date.' },
  { key: 'alert', label: 'Send Alert',    help: 'Days before expiry',           tip: 'Number of days before the expiry date.' },
];
export const TEMP_LIMIT = 100;

/* ── Suppliers ── */

/** One mapped supplier of the product (a vendor_product_mappings row, as the form edits it). */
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

/** A supplier that can be picked in Map Supplier. */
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

/** A supplier row as /products/vendor-options sends it. */
export type BundleVendorRow = {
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

export const mapVendorRows = (rows?: BundleVendorRow[] | null): VendorOpt[] =>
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

export const isIntlEntry = (v: VendorEntry) => v.origin === 'international';

export const INTL_CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'CNY', 'AUD', 'CAD', 'CHF'];

/* ── Map Product Suppliers popup (the kit MasterMapPopup, Figma 1100px) ── */

/* The segment-change popup lists the same suppliers plus a Type column, so it is wider. */
export const SEG_GATE_W = 1220;
/** Escape belongs to the Supplier form when it is open over the popup. */
export const mapPopupIsTop = () => !document.querySelector('.avm-backdrop');
export type MapRow = { v: VendorEntry; opt?: VendorOpt | null };
/** Map popup search: name, code, place, contact or origin. */
export const matchMapRow = ({ v, opt }: MapRow, q: string) =>
  [v.vendorName, v.vendorCode, formatSupplierCode(v.vendorCode), opt?.state, opt?.country, opt?.city, v.contactPerson,
    isIntlEntry(v) ? 'international' : 'domestic']
    .some(x => String(x ?? '').toLowerCase().includes(q));

/* ── Formatting ── */

export const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const inr = (n: number) => `₹ ${money(n)}`;   // no-break space: "₹" never wraps away from the amount

export const fileSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Today as DD/MM/YYYY. */
export const today = () => {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
};

/** ISO date (or date-time) → DD/MM/YYYY; anything else is returned as is. */
export const formatDate = (iso: string) => {
  if (!iso) return '';
  const datePart = iso.split('T')[0];
  const [y, m, d] = datePart.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
};

/** DD/MM/YYYY (or ISO) → YYYY-MM-DD for the server; null when it is not a date. */
export const parseDmyToIso = (dmy: string): string | null => {
  if (!dmy) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(dmy)) return dmy;
  const m = dmy.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
