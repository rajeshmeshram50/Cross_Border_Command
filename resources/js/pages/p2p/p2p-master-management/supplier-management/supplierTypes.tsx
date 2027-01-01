import type { MkTone } from '../../../../components/master-kit';
import type { Vendor } from './Vendors';

/* Supplier Type helpers for the list and View: kind, badge colour, group and Supplier Types popup rows. */

export function typeKind(type: string): 'material' | 'logistics' | 'services' {
  const t = (type || '').toLowerCase();
  /* Movement-of-goods types take the teal pill; 'ffd' (Freight Forwarding Division) catches "FFD / Transporter". */
  if (t.includes('logist') || t.includes('transport') || t.includes('ffd') || t.includes('freight')) return 'logistics';
  if (t.includes('service')) return 'services';
  return 'material';
}

/* Badge colour: material teal, FFD blue, services green / rose (trackable, consumable) / amber. */
export type TypeTone = 'mat' | 'ffd' | 'soft' | 'self' | 'other';
const SERVICE_TONE: Record<string, TypeTone> = {
  'soft service provider': 'soft',
  'trackable services': 'self',
  'consumable services': 'self',
};
export function typeTone(type: string): TypeTone {
  const kind = typeKind(type);
  if (kind === 'logistics') return 'ffd';
  if (kind === 'services') return SERVICE_TONE[type.trim().toLowerCase()] ?? 'other';
  return 'mat';
}
const TYPE_GROUP: Record<TypeTone, string> = {
  mat: 'Material / Goods', ffd: 'FFD / Transporter', soft: 'Soft Service Provider',
  self: 'Self Consumable Service Provider', other: 'Other Operational Service Provider',
};
export const typeGroupOf = (type: string) => TYPE_GROUP[typeTone(type)];

const TYPE_PILL: Record<TypeTone, MkTone> = { mat: 'teal', ffd: 'sky', soft: 'green', self: 'red', other: 'amber' };

/** The Supplier Types "+N" popup's rows: the type, its pill colour and its group. */
export const supplierTypeItems = (types: string[]) =>
  types.map(name => ({ name, group: typeGroupOf(name), tone: TYPE_PILL[typeTone(name)] }));

/** A supplier's segment, as the list and the View hold it. */
export type SupplierSegmentItem = { id?: number; name: string; code?: string | null; reg?: string | null };

/** The segment's code (SG-001): GET /vendors and GET /vendors/{id} send it on every segment. */
export const segmentCodeOf = (g: SupplierSegmentItem): string | null => g.code || null;

const real = (v?: string | null) => (v && v !== '—' ? v : '');

/** The Contact Persons "+N" popup's rows; the supplier's address goes on the primary contact. */
export const supplierContactItems = (v: Vendor) =>
  v.contacts.map(c => ({
    name: c.name, desig: c.desig, atype: '',
    city: c.isPrimary ? real(v.city) : '',
    state: c.isPrimary ? real(v.state) : '',
    country: c.isPrimary ? v.country ?? '' : '',
    zip: c.isPrimary ? v.pincode ?? '' : '',
    phone: c.phone, email: c.email, wa: c.wa,
  }));

/** The Supplier Segments "+N" popup's rows: code, name and High / Low Regulatory. */
export const supplierSegItems = (items: SupplierSegmentItem[]) =>
  items.map(g => ({
    name: g.name,
    code: segmentCodeOf(g) ?? '',
    reg: g.reg ? ((g.reg.trim().toLowerCase().startsWith('high') ? 'hi' : 'lo') as 'hi' | 'lo') : null,
  }));
