import type { ImportCol } from '../product-management/importTemplate';

/* Import Bulk Suppliers - the template's columns (Figma "sbi"; they mirror the Add Supplier form).
   Domestic and International differ only in the tax / state / bank columns. */

export type SupplierImportScope = 'domestic' | 'international';
export type SupplierCol = ImportCol & { s: SupplierSection; multi?: boolean };
export type SupplierSection = 'Core' | 'Address' | 'Contact' | 'Bank';

const SEC_ICO: Record<SupplierSection, string> = {
  Core: '<path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/>',
  Address: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  Contact: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  Bank: '<line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/><line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/><line x1="18" y1="18" x2="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
};
const SEC_NAME: Record<SupplierSection, string> = {
  Core: 'Basic Company Details',
  Address: 'Supplier Address Details',
  Contact: 'Primary Contact Person',
  Bank: 'Supplier Bank Details',
};
export const SUPPLIER_SECTIONS = Object.fromEntries(
  (Object.keys(SEC_NAME) as SupplierSection[]).map(k => [k, { name: SEC_NAME[k], icon: SEC_ICO[k] }]),
) as Record<SupplierSection, { name: string; icon: string }>;

/** The template's columns for a scope, in sheet order. */
export function supplierCols(scope: SupplierImportScope): SupplierCol[] {
  const I = scope === 'international';
  const cols: Array<SupplierCol | false> = [
    { k: 'name', h: 'Company Name', req: true, t: 'text', w: 30, s: 'Core', n: 'Trading name of the supplier — must not already exist in Supplier Management.' },
    { k: 'legal', h: 'Company Legal Name', req: true, t: 'text', w: 32, s: 'Core', n: `Registered legal name as on ${I ? 'the tax registration.' : 'the GST certificate.'}` },
    { k: 'type', h: 'Supplier Type', req: true, l: 'type', w: 22, s: 'Core', multi: true, n: 'Pick from the list. For more than one type, type them comma-separated, e.g. Material/ Goods, Professional Services.' },
    { k: 'web', h: 'Company Website', req: false, t: 'url', w: 26, s: 'Core', n: 'Optional. Must start with http:// or https://' },
    { k: 'segment', h: 'Supplier Segment', req: true, l: 'segment', w: 24, s: 'Core', multi: true, n: 'Pick from the list (must suit the Supplier Type: Material/ Goods → product segments, services → service segments, FFD → transport). For more than one, type them comma-separated.' },
    { k: 'risk', h: 'Risk Level', req: true, l: 'risk', w: 12, s: 'Core', n: 'Pick from the list.' },
    { k: 'behaviour', h: 'Supplier Behaviour', req: true, l: 'behaviour', w: 26, s: 'Core', n: 'Pick from the list.' },
    { k: 'category', h: 'Supplier Category', req: false, l: 'category', w: 20, s: 'Core', n: 'Optional. Defaults to Regular Supplier.' },
    I
      ? { k: 'tin', h: 'Tax Identification Number (TIN)', req: true, t: 'code', w: 24, s: 'Core', fmt: '5–20 letters / digits', n: 'Tax / VAT / company registration number in the supplier country.' }
      : { k: 'gst', h: 'GST Number', req: true, t: 'code', w: 20, s: 'Core', fmt: '15 characters, e.g. 27AAAAA0000A1Z5', n: '15-character GSTIN.' },
    { k: 'addr', h: 'Registered Office Address', req: true, t: 'text', w: 40, s: 'Address', n: `Building / street / area / landmark, with ${I ? 'postal' : 'PIN'} code.` },
    { k: 'country', h: 'Country', req: true, l: 'country', w: 16, s: 'Address', n: I ? 'Supplier country (not India).' : 'Always India for domestic suppliers.' },
    { k: 'state', h: I ? 'State / Province' : 'State', req: true, t: 'text', w: 18, s: 'Address', n: I ? 'State, province or emirate.' : 'Indian state name.' },
    /* Domestic only, as in the server template: the GST state code (= first 2 digits of the GSTIN). */
    !I && { k: 'scode', h: 'State Code', req: true, t: 'code', w: 12, s: 'Address', fmt: '2 digits, e.g. 27', n: 'GST state code of the State — the first 2 digits of the GST Number.' },
    { k: 'city', h: 'City', req: true, t: 'text', w: 16, s: 'Address', n: 'City / town.' },
    { k: 'map', h: 'Google Location Link', req: false, t: 'url', w: 30, s: 'Address', n: 'Optional Google Maps share link.' },
    { k: 'cname', h: 'Contact Person Name', req: true, t: 'text', w: 22, s: 'Contact', n: 'Primary point of contact.' },
    { k: 'desig', h: 'Designation', req: true, t: 'text', w: 18, s: 'Contact', n: 'Role of the contact person.' },
    { k: 'phone', h: 'Contact No', req: true, t: 'code', w: 18, s: 'Contact', fmt: I ? '+country code and number' : '10-digit mobile', n: I ? 'With country code, e.g. +971 501234567.' : '10-digit Indian mobile number (starts with 6–9).' },
    { k: 'email', h: 'Email', req: true, t: 'email', w: 26, s: 'Contact', n: 'Valid email address.' },
    { k: 'wa', h: 'WhatsApp Enabled', req: false, l: 'yesno', w: 12, s: 'Contact', n: 'Yes or No. Defaults to Yes.' },
    { k: 'bank', h: 'Bank Name', req: false, t: 'text', w: 22, s: 'Bank', n: `Optional — fill Bank Name, Account No and ${I ? 'SWIFT' : 'IFSC'} together.` },
    { k: 'branch', h: 'Branch', req: false, t: 'text', w: 18, s: 'Bank', n: 'Optional.' },
    { k: 'acc', h: I ? 'Account No / IBAN' : 'Account No', req: false, t: 'code', w: 22, s: 'Bank', fmt: I ? '6–34 letters / digits' : '9–18 digits', n: 'Required when Bank Name is filled.' },
    I
      ? { k: 'swift', h: 'SWIFT / BIC Code', req: false, t: 'code', w: 16, s: 'Bank', fmt: '8 or 11 characters', n: 'Required when Bank Name is filled. 8 or 11 characters.' }
      : { k: 'ifsc', h: 'IFSC Code', req: false, t: 'code', w: 14, s: 'Bank', fmt: '11 characters, e.g. HDFC0001234', n: 'Required when Bank Name is filled. 4 letters, 0, then 6 letters / digits.' },
    { k: 'baddr', h: 'Branch Address', req: false, t: 'text', w: 30, s: 'Bank', n: 'Optional.' },
  ];
  return cols.filter((c): c is SupplierCol => !!c);
}

/* Dropdown lists (design build: Figma values; Segment and Country take the user's masters when loaded). */
const TYPES = ['Material/ Goods', 'FFD/ Transporter', 'Soft Service Provider', 'Trackable Services', 'Consumable Services', 'Professional Services', 'Utility Services', 'Facility Services', 'Maintenance Services', 'Outsourcing Services'];
const SEGMENTS = ['Rice', 'Wheat', 'Corn', 'Pulses', 'Millets', 'Oilseeds', 'Spices', 'Oil', 'Sweeteners', 'Pharma', 'Devices', 'Surgical', 'Consumables', 'Equipment'];
const COUNTRIES = ['UAE', 'Singapore', 'USA', 'United Kingdom', 'Germany', 'China', 'Japan', 'Netherlands', 'Saudi Arabia', 'Australia', 'Canada', 'France'];

/* The user's masters (GET /vendors/master-bundle): the lists the server checks an import against. */
export type SupplierMasterNames = { segments?: string[]; countries?: string[]; types?: string[]; risks?: string[]; behaviours?: string[] };

export function supplierLists(scope: SupplierImportScope, m: SupplierMasterNames = {}): Record<string, string[]> {
  const foreign = (m.countries ?? []).filter(c => c.trim().toLowerCase() !== 'india');
  return {
    type: m.types?.length ? m.types : TYPES,
    segment: m.segments?.length ? m.segments : SEGMENTS,
    risk: m.risks?.length ? m.risks : ['Low', 'High'],
    behaviour: m.behaviours?.length ? m.behaviours : ['Excellent', 'Good', 'Fraud Alert'],
    category: ['Star Supplier', 'Regular Supplier', 'High Risk Supplier', 'Blacklisted Supplier'],
    country: scope === 'international' ? (foreign.length ? foreign : COUNTRIES) : ['India'],
    yesno: ['Yes', 'No'],
  };
}

/** The preview's one example record per scope (Figma). */
export const SUPPLIER_SAMPLE: Record<SupplierImportScope, Record<string, string>> = {
  domestic: {
    name: 'Shakti Agro Traders', legal: 'Shakti Agro Traders Pvt Ltd', type: 'Material/ Goods', web: 'https://shaktiagro.in', segment: 'Rice', risk: 'Low', behaviour: 'Genuine', category: 'Regular Supplier', gst: '27AAKCS4821M1Z5',
    addr: 'Plot 14, MIDC Industrial Area, Nashik 422010', country: 'India', state: 'Maharashtra', scode: '27', city: 'Nashik', map: 'https://maps.google.com/?q=Nashik',
    cname: 'Rahul Sharma', desig: 'Sales Manager', phone: '9876543210', email: 'rahul@shaktiagro.in', wa: 'Yes',
    bank: 'HDFC Bank', branch: 'Nashik Road', acc: '50200012345678', ifsc: 'HDFC0001234', baddr: 'Nashik Road, Nashik 422101',
  },
  international: {
    name: 'Rhine Valley Polymers', legal: 'Rhine Valley Polymers GmbH', type: 'Material/ Goods', web: 'https://rhinepoly.de', segment: 'Consumables', risk: 'Medium', behaviour: 'Cooperative & Responsive', category: 'Regular Supplier', tin: 'DE123456789',
    addr: 'Industriestraße 12, 60311 Frankfurt', country: 'Germany', state: 'Hesse', city: 'Frankfurt', map: 'https://maps.google.com/?q=Frankfurt',
    cname: 'Lukas Becker', desig: 'Export Manager', phone: '+4969123456789', email: 'lukas@rhinepoly.de', wa: 'No',
    bank: 'Deutsche Bank', branch: 'Frankfurt Main', acc: 'DE89370400440532013000', swift: 'DEUTDEFF', baddr: 'Taunusanlage 12, Frankfurt',
  },
};

/** Builds the blank template workbook: Suppliers (header row), Instructions and Lists sheets. */
export async function buildSupplierTemplate(scope: SupplierImportScope, cols: SupplierCol[], lists: Record<string, string[]>): Promise<Blob> {
  const XLSX = await import('xlsx'); // loaded only when the template is downloaded
  const wb = XLSX.utils.book_new();

  const data = XLSX.utils.aoa_to_sheet([cols.map(c => c.h + (c.req ? ' *' : ''))]);
  data['!cols'] = cols.map(c => ({ wch: c.w }));
  XLSX.utils.book_append_sheet(wb, data, 'Suppliers');

  const label = scope === 'international' ? 'International' : 'Domestic';
  const ins = XLSX.utils.aoa_to_sheet([
    [`${label} Supplier Bulk Import — Instructions`],
    ['Fill the "Suppliers" sheet, one supplier per row (row 2 onwards). Do not rename or reorder the header row. Columns marked * are required. Multiple Supplier Types / Segments can be entered comma-separated.'],
    ['KYC / Due Diligence documents, GST scrutiny, additional contacts and product / service mapping are added after import from Edit Supplier. Imported suppliers start as Non Compliant until KYC is completed.'],
    [],
    ['Column', 'Form Section', 'Required', 'Allowed values / format', 'Notes'],
    ...cols.map(c => [
      c.h, SEC_NAME[c.s], c.req ? 'Yes' : /Required when/.test(c.n) ? 'Conditional' : 'No',
      c.l ? (lists[c.l] ?? []).join(', ') : c.fmt ?? 'Text', c.n,
    ]),
  ]);
  ins['!cols'] = [{ wch: 32 }, { wch: 26 }, { wch: 12 }, { wch: 60 }, { wch: 70 }];
  XLSX.utils.book_append_sheet(wb, ins, 'Instructions');

  const keys = Object.keys(lists);
  const depth = Math.max(...keys.map(k => lists[k].length));
  const lr = XLSX.utils.aoa_to_sheet([keys, ...Array.from({ length: depth }, (_, i) => keys.map(k => lists[k][i] ?? ''))]);
  lr['!cols'] = keys.map(() => ({ wch: 28 }));
  XLSX.utils.book_append_sheet(wb, lr, 'Lists');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
