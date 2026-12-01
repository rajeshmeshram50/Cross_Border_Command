/* Import Bulk Products — the template's columns and the .xlsx writer.
   The columns mirror the Add Product form; the caller passes the dropdown lists (segments,
   UOM, HSN, condition, packaging, haz class, GST %). Written in the browser: a tiny stored
   ZIP + SpreadsheetML, no library. */

export type ListKey = 'segment' | 'haz' | 'hazClass' | 'uom' | 'hsn' | 'condition' | 'packaging' | 'yesno' | 'gst';
export type Lists = Record<ListKey, string[]>;
export type ColType = 'text' | 'code' | 'num' | 'int';
export type Section = 'Core' | 'General' | 'Cold Chain' | 'Inventory' | 'Sales';

export type Col = {
  k: string;
  h: string;
  req: boolean;
  /** Dropdown list shown in the preview and enforced in Excel. */
  l?: ListKey;
  /** Excel-only dropdown (the preview keeps the type look, e.g. HSN stays a code chip). */
  dl?: ListKey;
  t?: ColType;
  /** Excel column width (characters). */
  w: number;
  s: Section;
  n: string;
};

export const COLS: Col[] = [
  { k: 'name', h: 'Product Name', req: true, t: 'text', w: 40, s: 'Core', n: 'Unique product name — must not already exist in Product Management.' },
  { k: 'generic', h: 'Generic Name', req: true, t: 'text', w: 24, s: 'Core', n: 'Common / generic name of the product.' },
  { k: 'segment', h: 'Segment', req: true, l: 'segment', w: 16, s: 'Core', n: 'Pick from the list.' },
  { k: 'desc', h: 'Product Printable Description', req: true, t: 'text', w: 46, s: 'Core', n: 'Text printed on documents (PO, invoice).' },
  { k: 'make', h: 'Make / Brand / Specifications', req: true, t: 'text', w: 34, s: 'Core', n: 'Make, brand or key specifications.' },
  { k: 'haz', h: 'Haz / Non Haz', req: true, l: 'haz', w: 16, s: 'General', n: 'Hazardous or Non Hazardous.' },
  { k: 'hazClass', h: 'Haz Class', req: false, l: 'hazClass', w: 30, s: 'General', n: 'Required when Haz / Non Haz = Hazardous; leave blank otherwise.' },
  { k: 'uom', h: 'UOM', req: true, l: 'uom', w: 12, s: 'General', n: 'Unit of measure — pick from the list.' },
  { k: 'hsn', h: 'HSN / SAC Code', req: true, t: 'code', dl: 'hsn', w: 16, s: 'General', n: '4, 6 or 8 digit HSN / SAC code from the HSN master (numbers only).' },
  { k: 'condition', h: 'Condition', req: true, l: 'condition', w: 14, s: 'General', n: 'Pick from the list.' },
  { k: 'packaging', h: 'Packaging Material', req: true, l: 'packaging', w: 18, s: 'General', n: 'Pick from the list.' },
  { k: 'cold', h: 'Cold Chain', req: true, l: 'yesno', w: 12, s: 'Cold Chain', n: 'Yes if the product must be temperature controlled.' },
  { k: 'tmin', h: 'Min Temperature (°C)', req: false, t: 'num', w: 16, s: 'Cold Chain', n: 'Required when Cold Chain = Yes. Between -80 and 60.' },
  { k: 'tmax', h: 'Max Temperature (°C)', req: false, t: 'num', w: 16, s: 'Cold Chain', n: 'Required when Cold Chain = Yes. Must be greater than Min.' },
  { k: 'confidential', h: 'Confidential Info', req: false, t: 'text', w: 30, s: 'General', n: 'Internal notes — not printed.' },
  { k: 'exp', h: 'Expires After (Days)', req: false, t: 'int', w: 16, s: 'Inventory', n: 'Days after stock is received. Optional.' },
  { k: 'best', h: 'Best Before (Days)', req: false, t: 'int', w: 16, s: 'Inventory', n: 'Days before expiry. Must be less than Expires After.' },
  { k: 'remove', h: 'Scrap Alert (Days)', req: false, t: 'int', w: 16, s: 'Inventory', n: 'Days before expiry. Must be less than Expires After.' },
  { k: 'alert', h: 'Send Alert (Days)', req: false, t: 'int', w: 16, s: 'Inventory', n: 'Days before expiry. Must be less than Expires After.' },
  { k: 'price', h: 'Selling Price (Without GST)', req: false, t: 'num', w: 20, s: 'Sales', n: 'Base selling price in ₹, without GST.' },
  { k: 'gst', h: 'GST %', req: true, l: 'gst', w: 10, s: 'Sales', n: 'Pick from the list. GST Amount and Total are calculated on import.' },
];

export const SECTION_NAME: Record<Section, string> = {
  Core: 'Product Core Information',
  General: 'Product General Information',
  'Cold Chain': 'Cold Chain',
  Inventory: 'Inventory Details',
  Sales: 'For Sales Department',
};

/** Column letter: 0 → A, 26 → AA. */
export function colL(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/** Type badge of a column: label + modifier. */
export function colType(c: Col): [string, 't' | 'l' | 'd' | 'n' | 'c'] {
  if (c.l) return ['List', 'l'];
  if (c.t === 'int') return ['Days', 'd'];
  if (c.t === 'num') return ['Number', 'n'];
  if (c.t === 'code') return ['Code', 'c'];
  return ['Text', 't'];
}

/** Allowed values / format text for a column (Instructions). */
export function colFormat(c: Col): string {
  if (c.t === 'int') return 'Whole number of days (0 – 3650)';
  if (c.t === 'num') return /Temp/.test(c.h) ? 'Number between -80 and 60' : 'Number, 0 or more';
  if (c.t === 'code') return '4, 6 or 8 digits';
  return 'Free text';
}

/* ── .xlsx writer ── */
const enc = new TextEncoder();
const CRC = (() => { const t: number[] = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const u16 = (v: number) => [v & 255, (v >>> 8) & 255];
const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

/** A stored (uncompressed) ZIP — all an .xlsx needs. */
function zip(files: Array<{ name: string; data: string }>): Blob {
  const parts: BlobPart[] = [];
  const cd: BlobPart[] = [];
  let off = 0;
  let cdLen = 0;
  for (const f of files) {
    const nm = enc.encode(f.name);
    const data = enc.encode(f.data);
    const c = crc32(data);
    const lh = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0)]);
    parts.push(lh, nm, data);
    const ch = new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]);
    cd.push(ch, nm);
    cdLen += ch.length + nm.length;
    off += lh.length + nm.length + data.length;
  }
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdLen), ...u32(off), ...u16(0)]);
  return new Blob([...parts, ...cd, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const xe = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
type Cell = { v: string; s?: number } | null;
type Row = { ht?: number; cells: Cell[] };
const cell = (ref: string, c: { v: string; s?: number }) => `<c r="${ref}" t="inlineStr"${c.s ? ` s="${c.s}"` : ''}><is><t xml:space="preserve">${xe(c.v)}</t></is></c>`;

function sheetXml(rows: Row[], opt: { widths?: number[]; freeze?: boolean; tab?: boolean; dv?: string; filter?: string; textCols?: Record<number, number> } = {}) {
  const cols = opt.widths ? `<cols>${opt.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${opt.textCols?.[i] ? ` style="${opt.textCols[i]}"` : ''}/>`).join('')}</cols>` : '';
  const sd = rows.map((r, ri) => `<row r="${ri + 1}"${r.ht ? ` ht="${r.ht}" customHeight="1"` : ''}>${r.cells.map((c, ci) => (c ? cell(colL(ci) + (ri + 1), c) : '')).join('')}</row>`).join('');
  const pane = opt.freeze
    ? `<sheetViews><sheetView workbookViewId="0"${opt.tab ? ' tabSelected="1"' : ''}><pane ySplit="1" xSplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `${pane}<sheetFormatPr defaultRowHeight="18"/>${cols}<sheetData>${sd}</sheetData>${opt.filter ? `<autoFilter ref="${opt.filter}"/>` : ''}${opt.dv ?? ''}</worksheet>`;
}

const SHEET_SECTION: Record<Section, string> = {
  Core: 'Product Core Information',
  General: 'Product General Information',
  'Cold Chain': 'Product General Information · Cold Chain',
  Inventory: 'Product Inventory Details',
  Sales: 'For Sales Department',
};

/** The Products / Instructions / (hidden) Lists workbook, up to 500 product rows. */
export function buildTemplate(L: Lists): Blob {
  const N = 500;
  const listKeys = Object.keys(L) as ListKey[];
  const lmax = Math.max(1, ...listKeys.map(k => L[k].length));
  const lrows: Row[] = [{ cells: listKeys.map(k => ({ v: k, s: 1 })) }];
  for (let i = 0; i < lmax; i++) lrows.push({ cells: listKeys.map(k => (L[k][i] != null ? { v: L[k][i] } : null)) });

  const hdr: Row = { ht: 34, cells: COLS.map(c => ({ v: c.h + (c.req ? ' *' : ''), s: c.req ? 2 : 1 })) };
  const dv: string[] = [];
  COLS.forEach((c, ci) => {
    const rng = `${colL(ci)}2:${colL(ci)}${N + 1}`;
    const prm = ` showInputMessage="1" promptTitle="${xe(c.h.slice(0, 32))}" prompt="${xe(c.n.slice(0, 250))}"`;
    const list = c.l ?? c.dl;
    if (list && L[list].length) {
      const li = listKeys.indexOf(list);
      dv.push(`<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Invalid value" error="Pick a value from the list."${prm} sqref="${rng}"><formula1>Lists!$${colL(li)}$2:$${colL(li)}$${L[list].length + 1}</formula1></dataValidation>`);
    } else if (c.t === 'int') dv.push(`<dataValidation type="whole" operator="between" allowBlank="1" showErrorMessage="1" error="Enter whole days (0 – 3650)."${prm} sqref="${rng}"><formula1>0</formula1><formula2>3650</formula2></dataValidation>`);
    else if (c.t === 'num' && /Temp/.test(c.h)) dv.push(`<dataValidation type="decimal" operator="between" allowBlank="1" showErrorMessage="1" error="Enter a temperature between -80 and 60 °C."${prm} sqref="${rng}"><formula1>-80</formula1><formula2>60</formula2></dataValidation>`);
    else if (c.t === 'num') dv.push(`<dataValidation type="decimal" operator="greaterThanOrEqual" allowBlank="1" showErrorMessage="1" error="Enter a price of 0 or more."${prm} sqref="${rng}"><formula1>0</formula1></dataValidation>`);
    else dv.push(`<dataValidation type="textLength" operator="lessThanOrEqual" allowBlank="1"${prm} sqref="${rng}"><formula1>1000</formula1></dataValidation>`);
  });
  const dvx = `<dataValidations count="${dv.length}">${dv.join('')}</dataValidations>`;
  // HSN cells are text, so Excel keeps a leading 0.
  const textCols: Record<number, number> = {};
  COLS.forEach((c, ci) => { if (c.t === 'code') textCols[ci] = 4; });

  const ins: Row[] = [
    { ht: 26, cells: [{ v: 'Product Bulk Import — Instructions', s: 3 }] },
    { cells: [{ v: 'Fill the "Products" sheet, one product per row (row 2 onwards). Do not rename or reorder the header row. Columns marked * are required.' }] },
    { cells: [{ v: 'Product images, attachments and supplier mapping are added after import from each product (Edit Product / Map Supplier). Imported products appear under Zero Supplier Products until suppliers are mapped.' }] },
    { cells: [] },
    { ht: 22, cells: [{ v: 'Column', s: 1 }, { v: 'Form Section', s: 1 }, { v: 'Required', s: 1 }, { v: 'Allowed values / format', s: 1 }, { v: 'Notes', s: 1 }] },
  ];
  COLS.forEach(c => {
    const allowed = c.l ? L[c.l].join(', ') : colFormat(c);
    ins.push({ cells: [{ v: c.h, s: 5 }, { v: SHEET_SECTION[c.s] }, { v: c.req ? 'Yes' : /Required when/.test(c.n) ? 'Conditional' : 'No' }, { v: allowed }, { v: c.n }] });
  });

  const ws = [
    { name: 'Products', xml: sheetXml([hdr], { widths: COLS.map(c => c.w), freeze: true, tab: true, dv: dvx, filter: `A1:${colL(COLS.length - 1)}1`, textCols }) },
    { name: 'Instructions', xml: sheetXml(ins, { widths: [32, 36, 12, 60, 70] }) },
    { name: 'Lists', xml: sheetXml(lrows, { widths: listKeys.map(() => 26) }), hidden: true },
  ];
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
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
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + ws.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>' + ws.map((w, i) => `<sheet name="${w.name}" sheetId="${i + 1}"${w.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('') + `</sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Products!$A$1:$${colL(COLS.length - 1)}$1</definedName></definedNames></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ws.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${ws.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: styles },
    ...ws.map((w, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: w.xml })),
  ];
  return zip(files);
}

/** Saves a blob as a download. */
export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 300);
}
