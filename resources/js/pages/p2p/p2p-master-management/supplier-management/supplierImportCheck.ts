import type { SupplierCol, SupplierImportScope } from './supplierImportTemplate';

/* Import Bulk Suppliers - reads the filled template in the browser and checks every row with the
   Add Supplier form's rules (Figma sbi validate). There is no import endpoint yet, so this is the only
   check; the server should run the same rules when it exists (and the existing-supplier name / GST
   duplicates, which need the server). */

export type CheckedRow = { line: number; v: Record<string, string>; issues: string[] };
export type CheckResult = { rows: CheckedRow[]; fileError: string };

export const MAX_ROWS = 500;
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const SWIFT = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const URL_RE = /^https?:\/\//i;

/** First sheet named "Suppliers" (or the first sheet) as rows of cell text; CSV works the same way. */
export async function readSupplierSheet(f: File): Promise<string[][]> {
  const XLSX = await import('xlsx'); // loaded only when a file is checked
  const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
  const name = wb.SheetNames.find(n => /^suppliers$/i.test(n)) ?? wb.SheetNames[0];
  const ws = name ? wb.Sheets[name] : undefined;
  if (!ws) throw new Error('Could not find the Suppliers sheet in this workbook.');
  return XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: '' })
    .map(r => r.map(c => String(c ?? '')));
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

    // Multi-select lists: comma (or ;) separated, each value from the list. A list not loaded yet is
    // skipped here; the server's dry run checks it against the masters.
    (['type', 'segment'] as const).forEach(k => {
      if (!v[k] || !lists[k]?.length) return;
      const out: string[] = [], bad: string[] = [];
      v[k].split(/\s*[,;]\s*/).filter(Boolean).forEach(x => { const m = match(lists[k] ?? [], x); if (!m) bad.push(x); else if (!out.includes(m)) out.push(m); });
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

    // Tax number.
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

    // Contact.
    if (v.phone) {
      let ph = v.phone.replace(/[\s\-().]/g, '').replace(/\.0+$/, '');
      if (I) { if (/^\+\d{8,15}$/.test(ph)) v.phone = ph; else E.push('Contact No must start with + and the country code'); }
      else {
        ph = ph.replace(/^(\+91|0091|91)(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
        if (/^[6-9]\d{9}$/.test(ph)) v.phone = ph; else E.push('Contact No must be a 10-digit mobile number');
      }
    }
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

/** CSV of the rows with errors: every column plus the problems, to fix and upload again. */
export function supplierErrorCsv(rows: CheckedRow[], cols: SupplierCol[]): Blob {
  const q = (s: unknown) => { const t = String(s ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const lines = [['Row', ...cols.map(c => c.h), 'Errors'].map(q).join(',')];
  rows.filter(r => r.issues.length).forEach(r => lines.push([r.line, ...cols.map(c => r.v[c.k]), r.issues.join('; ')].map(q).join(',')));
  return new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv' });
}
