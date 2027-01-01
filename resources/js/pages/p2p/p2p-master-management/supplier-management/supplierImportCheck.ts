import type { SupplierCol, SupplierImportScope } from './supplierImportTemplate';
import { typeKind } from './supplierTypes';

/* Import Bulk Suppliers: checks every template row in the browser with the Add Supplier form's rules. */

export type CheckedRow = { line: number; v: Record<string, string>; issues: string[] };
export type CheckResult = { rows: CheckedRow[]; fileError: string };

export const MAX_ROWS = 500;
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const SWIFT = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const URL_RE = /^https?:\/\//i;
const isFfd = (type: string) => typeKind(type) === 'logistics';
const sheetOf = (names: string[]) => names.find(n => /^suppliers$/i.test(n)) ?? names[0];

/** First sheet named "Suppliers" (or the first sheet) as rows of cell text; CSV works the same way. */
export async function readSupplierSheet(f: File): Promise<string[][]> {
  const XLSX = await import('xlsx'); // loaded only when a file is checked
  const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
  const name = sheetOf(wb.SheetNames);
  const ws = name ? wb.Sheets[name] : undefined;
  if (!ws) throw new Error('Could not find the Suppliers sheet in this workbook.');
  return XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: '' })
    .map(r => r.map(c => String(c ?? '')));
}

/** The file without the given rows (numbered as checkSupplierRows numbers them), as an .xlsx with the other cells copied unchanged. */
export async function withoutSupplierRows(f: File, drop: Set<number>): Promise<File> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
  const name = sheetOf(wb.SheetNames);
  const ws = name ? wb.Sheets[name] : undefined;
  if (!ws?.['!ref']) return f;
  const range = XLSX.utils.decode_range(ws['!ref']);
  const out: import('xlsx').WorkSheet = {};
  let line = 0, to = 0;
  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells: Array<[number, import('xlsx').CellObject]> = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as import('xlsx').CellObject | undefined;
      if (cell) cells.push([c, cell]);
    }
    if (!cells.some(([, x]) => String(x.w ?? x.v ?? '').trim())) continue;
    line++;
    if (drop.has(line)) continue;
    cells.forEach(([c, x]) => { out[XLSX.utils.encode_cell({ r: to, c })] = x; });
    to++;
  }
  out['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: range.s.c }, e: { r: Math.max(to - 1, 0), c: range.e.c } });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, out, 'Suppliers');
  const data = XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new File([data], f.name.replace(/\.[^.]+$/, '') + '.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function checkSupplierRows(
  aoa: string[][], scope: SupplierImportScope, cols: SupplierCol[], lists: Record<string, string[]>,
): CheckResult {
  const I = scope === 'international';
  const data = aoa.filter(r => r.some(c => c.trim()));
  if (!data.length) return { rows: [], fileError: 'The file is empty.' };

  // Header row: columns are matched by their text (an optional trailing "*"), so their order does not matter.
  const head = data[0].map(norm);
  const at: Record<string, number> = {};
  const missing: string[] = [];
  cols.forEach(c => { at[c.k] = head.indexOf(norm(c.h)); if (at[c.k] < 0 && c.req) missing.push(c.h); });
  if (missing.length) {
    const other = I ? head.includes('gstnumber') : head.includes(norm('Tax Identification Number (TIN)'));
    return {
      rows: [],
      fileError: other
        ? `This looks like the ${I ? 'Domestic' : 'International'} template. Choose ${I ? 'Domestic' : 'International'} Supplier above, or download the ${I ? 'International' : 'Domestic'} template.`
        : `Missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Download the latest template and copy your data into it.`,
    };
  }
  if (data.length - 1 > MAX_ROWS) return { rows: [], fileError: `A file can hold at most ${MAX_ROWS} suppliers — split it into smaller files.` };

  const hdr = (k: string) => cols.find(c => c.k === k)?.h ?? k;
  const match = (list: string[], x: string) => list.find(o => norm(o) === norm(x));
  const seenName = new Map<string, number>();
  const seenTax = new Map<string, number>();

  const rows = data.slice(1).map((r, n): CheckedRow => {
    const line = n + 2; // 1-based sheet row, header is row 1
    const v: Record<string, string> = {};
    cols.forEach(c => { v[c.k] = at[c.k] < 0 ? '' : String(r[at[c.k]] ?? '').trim(); });
    const E: string[] = [];
    cols.forEach(c => { if (c.req && !v[c.k]) E.push(`${c.h} is required`); });

    // Multi-select lists: comma / semicolon separated. A list not loaded yet is skipped (server dry run checks it).
    const ffd = v.type.split(/\s*[,;]\s*/).filter(x => x && isFfd(x));
    if (ffd.length) E.push(`FFD / Transporter suppliers cannot be imported (${ffd.join(', ')})`);
    (['type', 'segment'] as const).forEach(k => {
      if (!v[k] || !lists[k]?.length) return;
      const out: string[] = [], bad: string[] = [];
      v[k].split(/\s*[,;]\s*/).filter(Boolean).forEach(x => { const m = k === 'type' && isFfd(x) ? x : match(lists[k] ?? [], x); if (!m) bad.push(x); else if (!out.includes(m)) out.push(m); });
      if (bad.length) E.push(`${hdr(k)} "${bad.join(', ')}" not in the list`);
      v[k] = out.join(', ');
    });
    (['risk', 'behaviour', 'category', 'country'] as const).forEach(k => {
      if (!v[k] || !lists[k]?.length || (k === 'country' && /^india$/i.test(v[k]))) return;
      const m = match(lists[k] ?? [], v[k]);
      if (m) v[k] = m; else E.push(`${hdr(k)} "${v[k]}" is not in the list`);
    });
    if (!v.category) v.category = 'Regular Supplier';
    if (!I && v.country && !/^india$/i.test(v.country)) E.push('Country must be India for domestic suppliers');
    if (I && /^india$/i.test(v.country)) E.push('International suppliers cannot be in India — use the Domestic template');

    if (I) {
      v.tin = v.tin.toUpperCase().replace(/\s/g, '');
      if (v.tin && !/^[A-Z0-9-]{5,20}$/.test(v.tin)) E.push('TIN must be 5–20 letters / digits');
    } else {
      v.gst = v.gst.toUpperCase().replace(/\s/g, '');
      if (v.gst && !GSTIN.test(v.gst)) E.push('GST Number must be a valid 15-character GSTIN');
      // State Code: 2 digits, the GSTIN's first two (the server also checks it belongs to the State).
      v.scode = (v.scode ?? '').replace(/\.0+$/, '').padStart(v.scode ? 2 : 0, '0');
      if (v.scode && !/^\d{2}$/.test(v.scode)) E.push('State Code must be 2 digits');
      else if (v.scode && v.gst && GSTIN.test(v.gst) && v.gst.slice(0, 2) !== v.scode) E.push(`GST Number must start with the State Code ${v.scode}`);
    }
    const tax = I ? v.tin : v.gst;
    if (tax) {
      const first = seenTax.get(tax);
      if (first) E.push(`${I ? 'TIN' : 'GST Number'} duplicates row ${first}`); else seenTax.set(tax, line);
    }

    if (v.phone) {
      let ph = v.phone.replace(/[\s\-().]/g, '').replace(/\.0+$/, '');
      if (I) { if (/^\+\d{8,15}$/.test(ph)) v.phone = ph; else E.push('Contact No must start with + and the country code'); }
      else {
        ph = ph.replace(/^(\+91|0091|91)(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
        if (/^[6-9]\d{9}$/.test(ph)) v.phone = ph; else E.push('Contact No must be a 10-digit mobile number');
      }
    }
    if (v.cname.length > 60) E.push('Contact Person Name must be 60 characters or fewer');
    else if (v.cname && !/^[A-Za-z][A-Za-z .'\-]*$/.test(v.cname)) E.push('Contact Person Name can contain only letters, spaces, dots, hyphens and apostrophes');
    if (v.email && !EMAIL.test(v.email)) E.push('Email is not valid');
    (['web', 'map'] as const).forEach(k => { if (v[k] && !URL_RE.test(v[k])) E.push(`${hdr(k)} must start with http:// or https://`); });
    if (!v.wa) v.wa = 'Yes';
    else if (/^y/i.test(v.wa)) v.wa = 'Yes';
    else if (/^n/i.test(v.wa)) v.wa = 'No';
    else E.push('WhatsApp Enabled must be Yes or No');

    // Bank: all or nothing.
    const code = I ? 'swift' : 'ifsc';
    v.acc = v.acc.replace(/\s/g, '').replace(/\.0+$/, '');
    v[code] = v[code].toUpperCase().replace(/\s/g, '');
    if (v.bank || v.branch || v.acc || v[code] || v.baddr) {
      if (!v.bank) E.push('Bank Name is required when bank details are given');
      if (!v.acc) E.push(`${hdr('acc')} is required when bank details are given`);
      else if (I ? !/^[A-Z0-9]{6,34}$/i.test(v.acc) : !/^\d{9,18}$/.test(v.acc)) E.push(`${hdr('acc')} must be ${I ? '6–34 letters / digits' : '9–18 digits'}`);
      if (!v[code]) E.push(`${hdr(code)} is required when bank details are given`);
      else if (!(I ? SWIFT : IFSC).test(v[code])) E.push(`${hdr(code)} is not valid`);
    }

    if (v.name) {
      const key = v.name.toLowerCase();
      const first = seenName.get(key);
      if (first) E.push(`Duplicate of row ${first} in this file`); else seenName.set(key, line);
    }
    return { line, v, issues: E };
  });

  return rows.length ? { rows, fileError: '' } : { rows: [], fileError: 'No supplier rows found below the header row.' };
}
