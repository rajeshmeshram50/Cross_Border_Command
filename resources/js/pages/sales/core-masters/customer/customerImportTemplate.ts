/* Import Bulk Customers — columns, lists, template workbook and row checks (prototype "cbi").
   Domestic and International use different columns (GST / PIN / IFSC vs TIN / ZIP / SWIFT),
   mirroring the Add Customer form. Everything here runs in the browser; nothing calls the API. */

import { colL } from '../../../p2p/p2p-master-management/product-management/importTemplate';

export type CustomerScope = 'domestic' | 'international';
export type CListKey = 'category' | 'segment' | 'flags' | 'risk' | 'atype' | 'country' | 'yesno';
export type CLists = Record<CListKey, string[]>;
export type CSection = 'Core' | 'Address' | 'Contact' | 'Bank';
export type CColType = 'text' | 'code' | 'url' | 'email';

export type CCol = {
  k: string;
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

const CATS = ['Retailer', 'Wholesaler', 'Distributor', 'Dealer / Stockist', 'Manufacturer / OEM', 'Institutional / B2B', 'Government / PSU', 'Trading House', 'End User / Direct Buyer'];
const FLAGS = ['Standard', 'Premium', 'VIP', 'Strategic / Key Account', 'New / Probation', 'Credit Hold', 'Watchlist', 'Blacklisted'];
const ATYPES = ['Registered Office', 'Billing Address', 'Shipping / Delivery Address', 'Warehouse', 'Branch Office', 'Factory / Plant'];
const INTL_COUNTRIES = ['United Arab Emirates', 'Saudi Arabia', 'Singapore', 'United States', 'United Kingdom', 'Germany', 'Bangladesh', 'Sri Lanka', 'Kenya', 'Nepal', 'Netherlands', 'Australia'];
/** Prototype segment master (PF_SEGMENTS) — used when the page passes no segments. */
export const SAMPLE_SEGMENTS = ['Rice', 'Wheat', 'Corn', 'Pulses', 'Millets', 'Oilseeds', 'Spices', 'Oil', 'Sweeteners', 'Pharma', 'Devices', 'Surgical', 'Consumables', 'Equipment'];

/** Case-insensitive de-dupe, trimmed, blanks dropped (first spelling wins). */
export function uniq(a: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  a.forEach(x => {
    const s = String(x ?? '').trim();
    if (s && !seen.has(s.toLowerCase())) { seen.add(s.toLowerCase()); out.push(s); }
  });
  return out;
}

export function buildLists(sc: CustomerScope, segments?: string[]): CLists {
  const segs = uniq(segments ?? []);
  return {
    category: CATS,
    segment: segs.length ? segs : SAMPLE_SEGMENTS,
    flags: FLAGS,
    risk: ['Low', 'Medium', 'High'],
    atype: ATYPES,
    country: sc === 'international' ? INTL_COUNTRIES : ['India'],
    yesno: ['Yes', 'No'],
  };
}

export const SECN: Record<CSection, string> = {
  Core: 'Basic Customer Details',
  Address: 'Address Details',
  Contact: 'Contact Person Details',
  Bank: 'Customer Bank Details',
};

export function buildCols(sc: CustomerScope): CCol[] {
  const I = sc === 'international';
  return [
    { k: 'name', h: 'Company Name', req: true, t: 'text', w: 30, s: 'Core', n: 'Trading name of the customer — must not already exist in Customer Management.' },
    { k: 'legal', h: 'Company Legal Name', req: true, t: 'text', w: 32, s: 'Core', n: 'Registered legal name as on ' + (I ? 'the tax registration.' : 'the GST certificate.') },
    { k: 'web', h: 'Company Website', req: false, t: 'url', w: 26, s: 'Core', fmt: 'URL starting with http(s)://', n: 'Optional. Must start with http:// or https://' },
    { k: 'category', h: 'Customer Category', req: true, l: 'category', w: 22, s: 'Core', n: 'Pick from the list.' },
    { k: 'segment', h: 'Customer Segment', req: true, l: 'segment', w: 24, s: 'Core', multi: true, n: 'Product segments this customer buys. For more than one, type them comma-separated, e.g. Rice, Wheat.' },
    { k: 'flags', h: 'Classification & Flags', req: false, l: 'flags', w: 22, s: 'Core', n: 'Optional. Defaults to New / Probation.' },
    { k: 'risk', h: 'Risk Level', req: true, l: 'risk', w: 12, s: 'Core', n: 'Low, Medium or High.' },
    I ? { k: 'tin', h: 'Tax Identification Number (TIN)', req: true, t: 'code', w: 24, s: 'Core', fmt: '5–20 letters / digits', n: 'Tax / VAT / company registration number in the customer country.' }
      : { k: 'gst', h: 'GST Number', req: true, t: 'code', w: 20, s: 'Core', fmt: '15 characters, e.g. 27AAAAA0000A1Z5', n: '15-character GSTIN of the customer.' },
    { k: 'atype', h: 'Address Type', req: true, l: 'atype', w: 22, s: 'Address', n: 'Pick from the list — usually Registered Office for the first address.' },
    { k: 'addr', h: 'Address', req: true, t: 'text', w: 40, s: 'Address', n: 'Building / street / area / landmark.' },
    { k: 'country', h: 'Country', req: true, l: 'country', w: 18, s: 'Address', n: I ? 'Customer country (not India).' : 'Always India for domestic customers.' },
    { k: 'state', h: I ? 'State / Province' : 'State', req: true, t: 'text', w: 18, s: 'Address', n: I ? 'State, province or emirate.' : 'Indian state name.' },
    { k: 'city', h: 'City', req: true, t: 'text', w: 16, s: 'Address', n: 'City / town.' },
    { k: 'zip', h: I ? 'ZIP Code' : 'PIN Code', req: true, t: 'code', w: 12, s: 'Address', fmt: I ? '3–10 letters / digits' : '6 digits, e.g. 400001', n: I ? 'Postal / ZIP code.' : '6-digit Indian PIN code.' },
    { k: 'cname', h: 'Contact Person Name', req: true, t: 'text', w: 22, s: 'Contact', n: 'Primary point of contact.' },
    { k: 'desig', h: 'Designation', req: true, t: 'text', w: 18, s: 'Contact', n: 'Role of the contact person.' },
    { k: 'phone', h: 'Contact No', req: true, t: 'code', w: 18, s: 'Contact', fmt: I ? '+country code and number' : '10-digit mobile', n: I ? 'With country code, e.g. +971 501234567.' : '10-digit Indian mobile number (starts with 6–9).' },
    { k: 'email', h: 'Email', req: true, t: 'email', w: 26, s: 'Contact', fmt: 'name@company.com', n: 'Valid email address.' },
    { k: 'wa', h: 'WhatsApp Enabled', req: false, l: 'yesno', w: 12, s: 'Contact', n: 'Yes or No. Defaults to Yes.' },
    { k: 'bank', h: 'Bank Name', req: false, t: 'text', w: 22, s: 'Bank', n: 'Optional — fill Bank Name, Account No and ' + (I ? 'SWIFT' : 'IFSC') + ' together.' },
    { k: 'branch', h: 'Branch', req: false, t: 'text', w: 18, s: 'Bank', n: 'Optional.' },
    { k: 'acc', h: I ? 'Account No / IBAN' : 'Account No', req: false, t: 'code', w: 22, s: 'Bank', fmt: I ? '6–34 letters / digits' : '9–18 digits', n: 'Required when Bank Name is filled.' },
    I ? { k: 'swift', h: 'SWIFT / BIC Code', req: false, t: 'code', w: 16, s: 'Bank', fmt: '8 or 11 characters', n: 'Required when Bank Name is filled. 8 or 11 characters.' }
      : { k: 'ifsc', h: 'IFSC Code', req: false, t: 'code', w: 14, s: 'Bank', fmt: '11 characters, e.g. HDFC0001234', n: 'Required when Bank Name is filled. 4 letters, 0, then 6 letters / digits.' },
    { k: 'baddr', h: 'Branch Address', req: false, t: 'text', w: 30, s: 'Bank', n: 'Optional.' },
  ];
}

/** The preview's one example record per scope (prototype). */
export const SAMPLE: Record<CustomerScope, Record<string, string>> = {
  domestic: {
    name: 'Shree Ganesh Traders', legal: 'Shree Ganesh Traders Pvt Ltd', web: 'https://shreeganesh.in', category: 'Distributor', segment: 'Rice', flags: 'Standard', risk: 'Low', gst: '27AAKCS4821M1Z5',
    atype: 'Registered Office', addr: 'Shop 12, APMC Market, Vashi', country: 'India', state: 'Maharashtra', city: 'Navi Mumbai', zip: '400703', cname: 'Rohit Patil', desig: 'Purchase Head', phone: '9876543210', email: 'rohit@shreeganesh.in', wa: 'Yes',
    bank: 'HDFC Bank', branch: 'Vashi', acc: '50200012345678', ifsc: 'HDFC0001234', baddr: 'Sector 17, Vashi, Navi Mumbai',
  },
  international: {
    name: 'Al Safa Foodstuff Trading', legal: 'Al Safa Foodstuff Trading LLC', web: 'https://alsafa.ae', category: 'Trading House', segment: 'Rice', flags: 'Premium', risk: 'Low', tin: 'AE100234567890003',
    atype: 'Registered Office', addr: 'Warehouse 7, Al Quoz Industrial Area 3', country: 'United Arab Emirates', state: 'Dubai', city: 'Dubai', zip: '00000', cname: 'Ahmed Al Mazrouei', desig: 'Procurement Manager', phone: '+971501234567', email: 'ahmed@alsafa.ae', wa: 'Yes',
    bank: 'Emirates NBD', branch: 'Al Quoz', acc: 'AE070331234567890123456', swift: 'EBILAEAD', baddr: 'Al Quoz, Dubai',
  },
};

export const scopeName = (sc: CustomerScope) => (sc === 'international' ? 'International' : 'Domestic');
export const templateFileName = (sc: CustomerScope) => `Customer_Bulk_Import_${scopeName(sc)}.xlsx`;
export const MAX_ROWS = 500;

/* ══════════════ Template workbook ══════════════
   Written as raw SpreadsheetML in a stored (uncompressed) zip, as the prototype does: the free
   `xlsx` build cannot write data validations, and the template's dropdowns (Lists sheet), required
   header colour, frozen header and text-formatted code columns all depend on them. */

const xe = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CRC = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Uint8Array) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

function zip(files: Array<{ name: string; data: string }>): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const cd: Uint8Array[] = [];
  let off = 0;
  const u16 = (v: number) => [v & 255, (v >>> 8) & 255];
  const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  files.forEach(f => {
    const nm = enc.encode(f.name);
    const data = enc.encode(f.data);
    const c = crc32(data);
    const lh = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0)];
    parts.push(new Uint8Array(lh), nm, data);
    cd.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nm);
    off += lh.length + nm.length + data.length;
  });
  const cdl = cd.reduce((a, x) => a + x.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdl), ...u32(off), ...u16(0)]);
  return new Blob([...parts, ...cd, end] as BlobPart[], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

type XCell = { v: string; s?: number } | null;
type XRow = { ht?: number; cells: XCell[] };
type SheetOpt = { widths?: number[]; freeze?: boolean; tab?: boolean; filter?: string; dv?: string; textCols?: Record<number, number> };

function sheetXml(rows: XRow[], opt: SheetOpt = {}) {
  const cols = opt.widths
    ? '<cols>' + opt.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${opt.textCols?.[i] ? ` style="${opt.textCols[i]}"` : ''}/>`).join('') + '</cols>'
    : '';
  const sd = rows.map((r, ri) => `<row r="${ri + 1}"${r.ht ? ` ht="${r.ht}" customHeight="1"` : ''}>`
    + r.cells.map((c, ci) => (c == null ? '' : `<c r="${colL(ci)}${ri + 1}" t="inlineStr"${c.s ? ` s="${c.s}"` : ''}><is><t xml:space="preserve">${xe(c.v)}</t></is></c>`)).join('')
    + '</row>').join('');
  const pane = opt.freeze
    ? `<sheetViews><sheetView workbookViewId="0"${opt.tab ? ' tabSelected="1"' : ''}><pane ySplit="1" xSplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + pane + '<sheetFormatPr defaultRowHeight="18"/>' + cols + '<sheetData>' + sd + '</sheetData>'
    + (opt.filter ? `<autoFilter ref="${opt.filter}"/>` : '') + (opt.dv || '') + '</worksheet>';
}

const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<numFmts count="0"/>'
  + '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="15"/><color rgb="FF0E7490"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF0F2B3D"/><name val="Calibri"/></font></fonts>'
  + '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0891B2"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0B4F63"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFE9F1"/></left><right style="thin"><color rgb="FFBFE9F1"/></right><top style="thin"><color rgb="FFBFE9F1"/></top><bottom style="thin"><color rgb="FFBFE9F1"/></bottom><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** Customers (header row, required columns marked * and darker, dropdowns from Lists),
    Instructions, and a hidden Lists sheet. */
export function buildTemplate(sc: CustomerScope, cols: CCol[], L: CLists): Blob {
  const N = MAX_ROWS;
  const listKeys = Object.keys(L) as CListKey[];
  const dv: string[] = [];

  const lmax = Math.max(...listKeys.map(k => L[k].length));
  const lrows: XRow[] = [{ cells: listKeys.map(k => ({ v: k, s: 1 })) }];
  for (let i = 0; i < lmax; i++) lrows.push({ cells: listKeys.map(k => (L[k][i] != null ? { v: L[k][i] } : null)) });

  const hdr: XRow = { ht: 34, cells: cols.map(c => ({ v: c.h + (c.req ? ' *' : ''), s: c.req ? 2 : 1 })) };
  cols.forEach((c, ci) => {
    const rng = `${colL(ci)}2:${colL(ci)}${N + 1}`;
    const prm = ` showInputMessage="1" promptTitle="${xe(c.h.slice(0, 32))}" prompt="${xe(c.n.slice(0, 250))}"`;
    if (c.l) {
      const li = listKeys.indexOf(c.l);
      dv.push('<dataValidation type="list" allowBlank="1"'
        + (c.multi
          ? ' errorStyle="information" showErrorMessage="1" errorTitle="Multiple values" error="Comma-separated values are allowed — each must be from the list."'
          : ' showErrorMessage="1" errorTitle="Invalid value" error="Pick a value from the list."')
        + prm + ` sqref="${rng}"><formula1>Lists!$${colL(li)}$2:$${colL(li)}$${L[c.l].length + 1}</formula1></dataValidation>`);
    } else {
      dv.push(`<dataValidation type="textLength" operator="lessThanOrEqual" allowBlank="1"${prm} sqref="${rng}"><formula1>1000</formula1></dataValidation>`);
    }
  });
  const dvx = `<dataValidations count="${dv.length}">${dv.join('')}</dataValidations>`;
  const textCols: Record<number, number> = {};
  cols.forEach((c, ci) => { if (c.t === 'code') textCols[ci] = 4; });

  const ins: XRow[] = [
    { ht: 26, cells: [{ v: `${scopeName(sc)} Customer Bulk Import — Instructions`, s: 3 }] },
    { cells: [{ v: 'Fill the "Customers" sheet, one customer per row (row 2 onwards). Do not rename or reorder the header row. Columns marked * are required. Multiple Customer Segments can be entered comma-separated.' }] },
    { cells: [{ v: 'KYC / Due Diligence documents, GST scrutiny, more addresses / contact persons and consignee mapping are added after import from Edit Customer. Imported customers start as Non Compliant until KYC is completed.' }] },
    { cells: [] },
    { ht: 22, cells: [{ v: 'Column', s: 1 }, { v: 'Form Section', s: 1 }, { v: 'Required', s: 1 }, { v: 'Allowed values / format', s: 1 }, { v: 'Notes', s: 1 }] },
  ];
  cols.forEach(c => ins.push({
    cells: [{ v: c.h, s: 5 }, { v: SECN[c.s] }, { v: c.req ? 'Yes' : /Required when/.test(c.n) ? 'Conditional' : 'No' }, { v: c.l ? L[c.l].join(', ') : (c.fmt || 'Text') }, { v: c.n }],
  }));

  const ws = [
    { name: 'Customers', xml: sheetXml([hdr], { widths: cols.map(c => c.w), freeze: true, tab: true, dv: dvx, filter: `A1:${colL(cols.length - 1)}1`, textCols }), hidden: false },
    { name: 'Instructions', xml: sheetXml(ins, { widths: [32, 36, 12, 60, 70] }), hidden: false },
    { name: 'Lists', xml: sheetXml(lrows, { widths: listKeys.map(() => 26) }), hidden: true },
  ];
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + ws.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    // (The prototype's filter name pointed at a "Suppliers" sheet; it is the Customers sheet here.)
    { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>' + ws.map((w, i) => `<sheet name="${w.name}" sheetId="${i + 1}"${w.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('') + `</sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Customers!$A$1:$${colL(cols.length - 1)}$1</definedName></definedNames></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ws.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${ws.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES },
    ...ws.map((w, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: w.xml })),
  ];
  return zip(files);
}

/* ══════════════ Reading + validation (same rules as the Add Customer form) ══════════════ */

/** One sheet row as read: its 1-based Excel row number and its cell texts. */
export type RawRow = { line: number; cells: string[] };
export type CheckedRow = { line: number; v: Record<string, string>; issues: string[] };
export type CheckResult = { rows: CheckedRow[]; errs: string[] };

/** Reads the Customers sheet (or the first sheet / the CSV) with the `xlsx` package. */
export async function readCustomerSheet(f: File): Promise<RawRow[]> {
  const XLSX = await import('xlsx'); // loaded only when a file is checked
  const buf = await f.arrayBuffer();
  const wb = /\.csv$/i.test(f.name)
    ? XLSX.read(new TextDecoder().decode(buf).replace(/^﻿/, ''), { type: 'string', raw: true })
    : XLSX.read(buf, { type: 'array' });
  const sheetName = wb.SheetNames.find(n => /^customers$/i.test(n.trim())) ?? wb.SheetNames[0];
  const ws = sheetName ? wb.Sheets[sheetName] : undefined;
  if (!ws) throw new Error('Could not find the Customers sheet in this workbook.');
  const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
  // raw values: a long account number typed as a number must not come back as 5.02E+13
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '', blankrows: true });
  const out: RawRow[] = [];
  aoa.forEach((r, i) => {
    const cells = (r ?? []).map(c => (typeof c === 'boolean' ? (c ? 'TRUE' : 'FALSE') : String(c ?? '')));
    if (cells.some(c => c.trim())) out.push({ line: firstRow + i + 1, cells });
  });
  return out;
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/\*/g, '').replace(/[^a-z0-9]/g, '');
const match = (list: string[], v: string) => { const n = v.trim().toLowerCase(); return list.find(x => x.toLowerCase() === n); };

export function validateRows(data: RawRow[], sc: CustomerScope, cols: CCol[], L: CLists, existingNames: string[] = []): CheckResult {
  const rows: CheckedRow[] = [];
  const errs: string[] = [];
  if (!data.length) return { rows, errs: ['The file is empty.'] };
  const I = sc === 'international';
  const hdrOf = (k: string) => cols.find(c => c.k === k)?.h ?? k;
  const hd = data[0].cells.map(norm);
  const ix: Record<string, number> = {};
  const missing: string[] = [];
  cols.forEach(c => { const i = hd.indexOf(norm(c.h)); ix[c.k] = i; if (i < 0 && c.req) missing.push(c.h); });
  if (missing.length) {
    const other = I ? hd.includes('gstnumber') : hd.includes(norm('Tax Identification Number (TIN)'));
    errs.push(other
      ? `This looks like the ${I ? 'Domestic' : 'International'} template. Switch to the ${I ? 'Domestic' : 'International'} Customer tab above, or download the ${I ? 'International' : 'Domestic'} template.`
      : `Missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Download the latest template and copy your data into it.`);
    return { rows, errs };
  }

  const seen: Record<string, number | 'catalog'> = {};
  const seenTax: Record<string, number> = {};
  existingNames.forEach(n => { const k = String(n ?? '').trim().toLowerCase(); if (k) seen[k] = 'catalog'; });

  data.slice(1).forEach(r => {
    const g = (k: string) => { const i = ix[k]; return i == null || i < 0 ? '' : String(r.cells[i] ?? '').trim(); };
    const v: Record<string, string> = {};
    const E: string[] = [];
    cols.forEach(c => { v[c.k] = g(c.k); });
    cols.forEach(c => { if (c.req && !v[c.k]) E.push(`${c.h} is required`); });

    // Customer Segment: comma / semicolon separated, each from the list
    if (v.segment) {
      const out: string[] = [];
      const bad: string[] = [];
      v.segment.split(/\s*[,;]\s*/).filter(Boolean).forEach(x => { const m = match(L.segment, x); if (m) { if (!out.includes(m)) out.push(m); } else bad.push(x); });
      if (bad.length) E.push(`${hdrOf('segment')} "${bad.join(', ')}" not in the list`);
      v.segment = out.join(', ');
    }
    (['category', 'flags', 'risk', 'atype', 'country'] as const).forEach(k => {
      if (!v[k] || (k === 'country' && /^india$/i.test(v[k]))) return;
      const m = match(L[k], v[k]);
      if (m) v[k] = m; else E.push(`${hdrOf(k)} "${v[k]}" is not in the list`);
    });
    if (!v.flags) v.flags = 'New / Probation';
    if (!I && v.country && !/^india$/i.test(v.country)) E.push('Country must be India for domestic customers');
    else if (!I && v.country) v.country = 'India';
    if (I && /^india$/i.test(v.country)) E.push('International customers cannot be in India — use the Domestic template');

    v.zip = v.zip.replace(/\.0+$/, '').trim();
    if (v.zip && (I ? !/^[A-Za-z0-9 -]{3,10}$/.test(v.zip) : !/^[1-9]\d{5}$/.test(v.zip))) E.push(I ? 'ZIP Code must be 3–10 letters / digits' : 'PIN Code must be a valid 6-digit PIN');

    if (I) {
      v.tin = v.tin.toUpperCase().replace(/\s/g, '');
      if (v.tin && !/^[A-Z0-9-]{5,20}$/.test(v.tin)) E.push('TIN must be 5–20 letters / digits');
    } else {
      v.gst = v.gst.toUpperCase().replace(/\s/g, '');
      if (v.gst && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v.gst)) E.push('GST Number must be a valid 15-character GSTIN');
    }
    const tax = I ? v.tin : v.gst;
    if (tax) {
      if (seenTax[tax]) E.push(`${I ? 'TIN' : 'GST Number'} duplicates row ${seenTax[tax]}`);
      else seenTax[tax] = r.line;
    }

    if (v.phone) {
      let ph = v.phone.replace(/[\s\-().]/g, '').replace(/\.0+$/, '');
      if (I) { if (!/^\+\d{8,15}$/.test(ph)) E.push('Contact No must start with + and the country code'); else v.phone = ph; }
      else {
        ph = ph.replace(/^(\+91|0091|91)(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
        if (!/^[6-9]\d{9}$/.test(ph)) E.push('Contact No must be a 10-digit mobile number'); else v.phone = ph;
      }
    }
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) E.push('Email is not valid');
    if (v.web && !/^https?:\/\//i.test(v.web)) E.push(`${hdrOf('web')} must start with http:// or https://`);
    if (v.wa) { const w = /^y/i.test(v.wa) ? 'Yes' : /^n/i.test(v.wa) ? 'No' : ''; if (w) v.wa = w; else E.push('WhatsApp Enabled must be Yes or No'); }
    else v.wa = 'Yes';

    // Bank details: Bank Name, Account No and IFSC / SWIFT together
    const code = I ? 'swift' : 'ifsc';
    const anyBank = v.bank || v.branch || v.acc || v[code] || v.baddr;
    v.acc = v.acc.replace(/\s/g, '').replace(/\.0+$/, '');
    v[code] = v[code].toUpperCase().replace(/\s/g, '');
    if (anyBank) {
      if (!v.bank) E.push('Bank Name is required when bank details are given');
      if (!v.acc) E.push(`${hdrOf('acc')} is required when bank details are given`);
      else if (I ? !/^[A-Z0-9]{6,34}$/i.test(v.acc) : !/^\d{9,18}$/.test(v.acc)) E.push(hdrOf('acc') + (I ? ' must be 6–34 letters / digits' : ' must be 9–18 digits'));
      if (!v[code]) E.push(`${hdrOf(code)} is required when bank details are given`);
      else if (I ? !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v[code]) : !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v[code])) E.push(`${hdrOf(code)} is not valid`);
    }

    if (v.name) {
      const key = v.name.toLowerCase();
      if (seen[key] === 'catalog') E.push('A customer with this name already exists');
      else if (seen[key]) E.push(`Duplicate of row ${seen[key]} in this file`);
      else seen[key] = r.line;
    }
    rows.push({ line: r.line, v, issues: E });
  });
  if (!rows.length) errs.push('No customer rows found below the header row.');
  else if (rows.length > MAX_ROWS) return { rows: [], errs: [`A file can hold at most ${MAX_ROWS} customers — split it into smaller files.`] };
  return { rows, errs };
}
