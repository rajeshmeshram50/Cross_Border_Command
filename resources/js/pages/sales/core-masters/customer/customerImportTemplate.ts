/* Import Bulk Customers / Consignees: the columns of the server's template (GET /customers|consignees/
   import/template, PartyBulkSheet), its lists for the preview, and reading a filled file for the review
   table. The server owns the template, the row checks (dry run) and the import; nothing here decides
   whether a row is valid. */

import type { PartyBundle } from '../PartyListKit';

export type CustomerScope = 'domestic' | 'international';
export type Party = 'customer' | 'consignee';
export type CListKey = 'type' | 'segment' | 'classification' | 'risk_level' | 'address_type' | 'country' | 'yes_no';
export type CLists = Record<CListKey, string[]>;
export type CSection = 'Core' | 'Address' | 'Contact';
export type CColType = 'text' | 'code' | 'url' | 'email';

export type CCol = {
  k: string;
  /** Header exactly as the server's template writes it (the server reads columns by header). */
  h: string;
  req: boolean;
  l?: CListKey;
  t?: CColType;
  /** Column width in characters (Excel); the preview scales it. */
  w: number;
  s: CSection;
  /** Allowed format text (Instructions). */
  fmt?: string;
  /** Comma-separated values allowed (Customer Segment). */
  multi?: boolean;
  n: string;
};

export const SECN: Record<Party, Record<CSection, string>> = {
  customer: { Core: 'Basic Customer Details', Address: 'Address Details', Contact: 'Contact Person Details' },
  consignee: { Core: 'Basic Consignee Details', Address: 'Address Details', Contact: 'Contact Person Details' },
};

/** Address + contact columns, the same for both parties (PartyBulkSheet::CONTACT). */
const CONTACT_COLS: CCol[] = [
  { k: 'atype', h: 'Address Type', req: true, l: 'address_type', w: 22, s: 'Address', n: 'Pick from the list. More than one Registered Office is allowed.' },
  { k: 'address_line', h: 'Address', req: true, t: 'text', w: 40, s: 'Address', fmt: '4 to 75 characters', n: 'Building / street / area / landmark.' },
  { k: 'country', h: 'Country', req: true, l: 'country', w: 20, s: 'Address', n: 'India = domestic. All contacts of one record must be in India, or all outside it.' },
  { k: 'state', h: 'State', req: true, t: 'text', w: 20, s: 'Address', fmt: 'Pick from the list in the template', n: 'Must belong to the Country.' },
  { k: 'city', h: 'City', req: true, t: 'text', w: 16, s: 'Address', n: 'City name.' },
  { k: 'pin', h: 'PIN / ZIP Code', req: true, t: 'code', w: 14, s: 'Address', fmt: 'India: 6 digits · others: up to 12 letters / digits', n: 'Postal code of the address.' },
  { k: 'cp_name', h: 'Contact Person Name', req: true, t: 'text', w: 24, s: 'Contact', n: 'Full name.' },
  { k: 'cp_designation', h: 'Designation', req: true, t: 'text', w: 20, s: 'Contact', n: 'e.g. Purchase Manager.' },
  { k: 'cp_contact', h: 'Contact No', req: true, t: 'code', w: 16, s: 'Contact', fmt: '7 to 15 digits, + allowed', n: 'e.g. +91 9822011223.' },
  { k: 'cp_email', h: 'Email ID', req: true, t: 'email', w: 28, s: 'Contact', fmt: 'name@company.com', n: 'Unique per contact in the record.' },
  { k: 'cp_whatsapp', h: 'WhatsApp Enabled', req: false, l: 'yes_no', w: 14, s: 'Contact', n: 'Yes or No (blank = No).' },
];

/** One sheet for every customer: Country decides Domestic / International. One row = one contact;
    rows with the same Company Legal Name are one customer (same as the server's PartyBulkSheet). */
const CUSTOMER_COLS: CCol[] = [
  { k: 'company_name', h: 'Company Name', req: true, t: 'text', w: 30, s: 'Core', n: 'Display name of the customer (max 255).' },
  { k: 'legal_name', h: 'Company Legal Name', req: true, t: 'text', w: 34, s: 'Core', n: 'Registered legal name, unique in your branch. Repeat it on the next rows to add more contacts to the same customer.' },
  { k: 'type', h: 'Customer Category', req: true, l: 'type', w: 22, s: 'Core', n: 'Pick from the list (Customer Category master).' },
  { k: 'segment', h: 'Customer Segment', req: true, l: 'segment', w: 24, s: 'Core', multi: true, n: 'Pick from the list. For more than one, separate with commas.' },
  { k: 'classification', h: 'Classification & Flags', req: true, l: 'classification', w: 22, s: 'Core', n: 'Pick from the list (Classification & Flags master).' },
  { k: 'risk_level', h: 'Risk Level', req: true, l: 'risk_level', w: 12, s: 'Core', n: 'Pick from the list (Risk Level master).' },
  { k: 'website', h: 'Company Website', req: false, t: 'url', w: 26, s: 'Core', fmt: 'e.g. https://www.example.com', n: 'Optional.' },
  { k: 'gst_number', h: 'GST Number', req: false, t: 'code', w: 20, s: 'Core', fmt: '15 characters, e.g. 27AAAAA0000A1Z5', n: 'Required when Country = India (15-character GSTIN). Leave blank for international.' },
  { k: 'tin', h: 'Tax Identification Number (TIN)', req: false, t: 'code', w: 24, s: 'Core', fmt: '3 to 32 letters / digits, spaces, "/" and "-"', n: 'Required when Country is outside India. Leave blank for India.' },
  ...CONTACT_COLS,
];

/** Consignee: the customer code(s) it receives goods for first, no Segment, and Category /
    Classification optional (PartyBulkSheet::COMPANY['consignee']). */
const CONSIGNEE_COLS: CCol[] = [
  { k: 'customer_codes', h: 'Customer Codes', req: true, t: 'code', w: 20, s: 'Core', fmt: 'e.g. C-001 or C-001, C-004', n: 'Customer code(s) this consignee receives goods for. All must be on the same side of the India border as the consignee.' },
  { k: 'company_name', h: 'Company Name', req: true, t: 'text', w: 30, s: 'Core', n: 'Display name of the consignee (max 255).' },
  { k: 'legal_name', h: 'Company Legal Name', req: true, t: 'text', w: 34, s: 'Core', n: 'Registered legal name, unique in your branch. Repeat it on the next rows to add more contacts to the same consignee.' },
  { k: 'type', h: 'Consignee Category', req: false, l: 'type', w: 22, s: 'Core', n: 'Optional. Pick from the list (Customer Category master).' },
  { k: 'classification', h: 'Classification & Flags', req: false, l: 'classification', w: 22, s: 'Core', n: 'Optional. Pick from the list.' },
  { k: 'risk_level', h: 'Risk Level', req: true, l: 'risk_level', w: 12, s: 'Core', n: 'Pick from the list (Risk Level master).' },
  { k: 'website', h: 'Company Website', req: false, t: 'url', w: 26, s: 'Core', fmt: 'e.g. https://www.example.com', n: 'Optional.' },
  { k: 'gst_number', h: 'GST Number', req: false, t: 'code', w: 20, s: 'Core', fmt: '15 characters, e.g. 27AAAAA0000A1Z5', n: 'Required when Country = India (15-character GSTIN). Leave blank for international.' },
  { k: 'tin', h: 'Tax Identification Number (TIN)', req: false, t: 'code', w: 24, s: 'Core', fmt: '3 to 32 letters / digits, spaces, "/" and "-"', n: 'Required when Country is outside India. Leave blank for India.' },
  ...CONTACT_COLS,
];

/** The template's columns for a party, in sheet order (headers exactly as the server writes them). */
export const partyCols = (party: Party): CCol[] => (party === 'consignee' ? CONSIGNEE_COLS : CUSTOMER_COLS);

const names = (list?: { name?: string | null }[]) => (list ?? []).map(x => (x.name ?? '').trim()).filter(Boolean);

/** The template's dropdown lists, from the customer master bundle (the same masters the server uses). */
export function buildLists(b: PartyBundle): CLists {
  return {
    type: names(b.customer_types),
    segment: names(b.segments),
    classification: names(b.customer_classifications),
    risk_level: names(b.risk_levels),
    address_type: names(b.address_types),
    country: names(b.countries),
    yes_no: ['Yes', 'No'],
  };
}

/** The preview's example record: one Indian and one overseas customer. List columns that are not in
    the user's masters are swapped for the list's first value in the preview. */
const CUSTOMER_SAMPLE: Record<CustomerScope, Record<string, string>> = {
  domestic: {
    company_name: 'Shree Ganesh Traders', legal_name: 'Shree Ganesh Traders Pvt Ltd', type: 'Distributor', segment: 'Rice', classification: 'Standard', risk_level: 'Low',
    website: 'https://shreeganesh.in', gst_number: '27AAKCS4821M1Z5', tin: '', atype: 'Registered Office', address_line: 'Shop 12, APMC Market, Vashi', country: 'India',
    state: 'Maharashtra', city: 'Navi Mumbai', pin: '400703', cp_name: 'Rohit Patil', cp_designation: 'Purchase Head', cp_contact: '+91 9876543210',
    cp_email: 'rohit@shreeganesh.in', cp_whatsapp: 'Yes',
  },
  international: {
    company_name: 'Al Safa Foodstuff Trading', legal_name: 'Al Safa Foodstuff Trading LLC', type: 'Trading House', segment: 'Rice', classification: 'Premium', risk_level: 'Low',
    website: 'https://alsafa.ae', gst_number: '', tin: '100234567800003', atype: 'Registered Office', address_line: 'Warehouse 7, Al Quoz Industrial Area 3', country: 'United Arab Emirates',
    state: 'Dubai', city: 'Dubai', pin: '00000', cp_name: 'Ahmed Al Mazrouei', cp_designation: 'Procurement Manager', cp_contact: '+971 501234567',
    cp_email: 'ahmed@alsafa.ae', cp_whatsapp: 'Yes',
  },
};

/** The consignee example: the customer's example, receiving goods for one customer code. */
const CONSIGNEE_SAMPLE: Record<CustomerScope, Record<string, string>> = {
  domestic: { ...CUSTOMER_SAMPLE.domestic, customer_codes: 'C-001', company_name: 'Shree Ganesh Warehousing', legal_name: 'Shree Ganesh Warehousing LLP' },
  international: { ...CUSTOMER_SAMPLE.international, customer_codes: 'C-002', company_name: 'Al Safa Logistics', legal_name: 'Al Safa Logistics FZE' },
};
export const partySample = (party: Party, scope: CustomerScope) => (party === 'consignee' ? CONSIGNEE_SAMPLE : CUSTOMER_SAMPLE)[scope];

/** File names as the server sends them (SalesPartyBulkController::template). */
export const TEMPLATE_FILE: Record<Party, string> = { customer: 'Customer_Import_Template.xlsx', consignee: 'Consignee_Import_Template.xlsx' };

/* ══════════════ Reading a filled file (for the review table) ══════════════ */

/** One sheet row: its Excel row number (as the server counts it) and its values by column key. */
export type CheckedRow = { line: number; v: Record<string, string>; issues: string[] };

const norm = (s: unknown) => String(s ?? '').trim().replace(/\*+\s*$/, '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Reads the Customers / Consignees sheet (or the first sheet / the CSV): header on row 1, one contact
    per row from row 2 (blank rows are left out, as the server does). Throws when no row is found. */
export async function readPartySheet(f: File, party: Party): Promise<CheckedRow[]> {
  const cols = partyCols(party);
  const sheet = party === 'consignee' ? 'Consignees' : 'Customers';
  const XLSX = await import('xlsx'); // loaded only when a file is picked
  const buf = await f.arrayBuffer();
  const wb = /\.csv$/i.test(f.name)
    ? XLSX.read(new TextDecoder().decode(buf).replace(/^﻿/, ''), { type: 'string', raw: true })
    : XLSX.read(buf, { type: 'array' });
  const sheetName = wb.SheetNames.find(n => norm(n) === norm(sheet)) ?? wb.SheetNames[0];
  const ws = sheetName ? wb.Sheets[sheetName] : undefined;
  if (!ws) throw new Error(`Could not find the ${sheet} sheet in this workbook.`);
  // raw values: a long number typed into a cell must not come back as 5.02E+13
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '', blankrows: false });
  const head = (aoa[0] ?? []).map(norm);
  const ix = new Map(cols.map(c => [c.k, head.indexOf(norm(c.h))]));
  const rows: CheckedRow[] = [];
  aoa.slice(1).forEach(r => {
    const cells = (r ?? []).map(c => String(c ?? '').trim());
    if (!cells.some(Boolean)) return;
    const v: Record<string, string> = {};
    cols.forEach(c => { const i = ix.get(c.k) ?? -1; v[c.k] = i < 0 ? '' : (cells[i] ?? '').replace(/\.0+$/, ''); });
    rows.push({ line: rows.length + 2, v, issues: [] });
  });
  if (!rows.length) throw new Error(`The file has no ${party} rows. Fill the sheet from row 2.`);
  return rows;
}

/** One message per field: a value that breaks two rules of one field (e.g. a bad email fails both
    "must be a valid email" and "format is invalid") counts as one issue, not two. */
function onePerField(messages: string[]): string[] {
  const seen = new Set<string>();
  return messages.filter(m => {
    const field = /^The (.+?) field\b/i.exec(m)?.[1]?.toLowerCase();
    if (!field) return true;
    if (seen.has(field)) return false;
    seen.add(field);
    return true;
  });
}

/** The server's row errors on the review rows. A record whose row fails is skipped as a whole,
    so its other rows (same Company Legal Name) are marked too. */
export function withServerErrors(rows: CheckedRow[], errors: { row: number; messages?: string[] }[], party: Party): CheckedRow[] {
  const byRow = new Map(errors.map(e => [e.row, onePerField(e.messages ?? [])]));
  const key = (r: CheckedRow) => norm(r.v.legal_name) || `#${r.line}`;
  const failed = new Map<string, number>();
  rows.forEach(r => { if (byRow.get(r.line)?.length && !failed.has(key(r))) failed.set(key(r), r.line); });
  return rows.map(r => {
    const own = byRow.get(r.line) ?? [];
    const first = failed.get(key(r));
    const issues = own.length ? own : first && first !== r.line ? [`Skipped with this ${party}: row ${first} has errors`] : [];
    return { ...r, issues };
  });
}
