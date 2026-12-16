import { useMemo, useState } from 'react';
import Tooltip from '../../../../components/ui/Tooltip';
import { COLS, SECTION_NAME, type Lists, type Section } from './productImportColumns';
import type { ImportCol } from '../import-kit/importColumns';
import { downloadProductImportTemplate, importProducts } from './productApi';
import { TemplatePreview } from '../import-kit/importPreview';
import ImportBulkPopup, { ImportReviewTable, ImportTag } from '../import-kit/ImportBulkPopup';
import { csvBlob, useImportFlow } from '../import-kit/useImportFlow';

/* Import Bulk Products: download template -> upload -> dry run (dry_run=1) -> review -> import
   (skip_invalid=1 when some rows have errors). */

/* Review values are read from the file in the browser, since the dry run only returns row + name.
   Columns are matched by header text, so their order in the file doesn't matter. */
type SheetRow = Record<string, string>; // keyed by COLS[].k
const normHead = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const HEAD_KEY: Record<string, string> = Object.fromEntries(COLS.map(c => [normHead(c.h), c.k]));
async function readSheetRows(f: File): Promise<Record<number, SheetRow>> {
  const XLSX = await import('xlsx'); // loaded only when a file is checked
  const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
  const sheetName = wb.SheetNames.find(n => /product/i.test(n)) ?? wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws) return {};
  const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' });
  const hi = aoa.findIndex(r => r.some(c => normHead(c) === 'productname'));
  if (hi < 0) return {};
  const keys = aoa[hi].map(c => HEAD_KEY[normHead(c)]);
  const out: Record<number, SheetRow> = {};
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r.some(c => String(c).trim())) continue;
    const v: SheetRow = {};
    keys.forEach((k, j) => { if (k) v[k] = String(r[j] ?? '').trim(); });
    out[firstRow + i + 1] = v; // 1-based sheet row, as the server reports it
  }
  return out;
}

/* Preview dropdown lists: static sample data (the real template comes from the server). */
const LISTS: Lists = {
  segment: ['Rice', 'Wheat', 'Corn', 'Pulses', 'Millets', 'Oilseeds', 'Spices', 'Oil', 'Sweeteners', 'Pharma', 'Devices', 'Surgical', 'Consumables', 'Equipment'],
  haz: ['Non Hazardous', 'Hazardous'],
  hazClass: ['Class 1 — Explosives', 'Class 2 — Gases', 'Class 3 — Flammable Liquids', 'Class 4 — Flammable Solids', 'Class 5 — Oxidizing Substances', 'Class 6 — Toxic & Infectious', 'Class 7 — Radioactive', 'Class 8 — Corrosives', 'Class 9 — Miscellaneous'],
  uom: ['Nos', 'Box', 'Kg', 'Litre', 'Pack', 'Strip', 'Vial', 'Bag', 'Can', 'Ltr', 'Ton', 'Carton', 'Bottle', 'Tin'],
  condition: ['New', 'Refurbished', 'Used'],
  packaging: ['Carton', 'Wooden Crate', 'Plastic', 'Thermocol', 'Bubble Wrap', 'Jute Bag', 'PP Pouch', 'HDPE Can'],
  yesno: ['No', 'Yes'],
  gst: ['0', '5', '12', '18', '28'],
};

/* The preview's example record. */
const SAMPLE: Record<string, string> = {
  name: 'Frozen Green Peas (IQF) 1kg', generic: 'Green Peas', segment: 'Consumables', desc: 'IQF frozen green peas, sorted & blanched, export grade', make: 'FarmFresh · IQF Grade A',
  haz: 'Non Hazardous', hazClass: '', uom: 'Pack', hsn: '07102100', condition: 'New', packaging: 'PP Pouch', cold: 'Yes', tmin: '-25', tmax: '-18', confidential: 'Supplier rate valid till Mar-27',
  exp: '540', best: '60', remove: '10', alert: '30', price: '110.00', gst: '12',
};

const SEC_ICO: Record<Section, string> = {
  Core: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>',
  General: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
  'Cold Chain': '<path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"/>',
  Inventory: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/>',
  Sales: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
};
/* Review table: every template column; these show left-aligned text. */
const TEXT_COLS = new Set(['name', 'generic', 'desc', 'make', 'confidential']);
/* Text values show the full text in a tooltip on hover. */
const textTip = (s: string, bold?: boolean) => (
  <Tooltip label={s} maxWidth={420}>
    {bold ? <b className="ibp-cell">{s}</b> : <span className="ibp-cell">{s}</span>}
  </Tooltip>
);

function reviewCell(k: string, val: string | null | undefined, v: SheetRow) {
  const s = String(val ?? '').trim();
  if (!s) return '—';
  switch (k) {
    case 'name': return textTip(s, true);
    case 'haz': return /^haz/i.test(s) && !/non/i.test(s)
      ? <ImportTag tone="amber">Hazardous</ImportTag>
      : <ImportTag>Non Haz</ImportTag>;
    case 'cold': return /^y/i.test(s)
      ? <ImportTag tone="cyan" title={v.tmin || v.tmax ? `${v.tmin ?? ''}…${v.tmax ?? ''} °C` : undefined}>Yes</ImportTag>
      : <ImportTag>No</ImportTag>;
    case 'tmin': case 'tmax': return `${s} °C`;
    case 'exp': case 'best': case 'remove': case 'alert': return `${s} days`;
    case 'price': return `₹ ${s}`;
    case 'gst': return `${s.replace('%', '').trim()}%`;
    case 'hsn': return s;
    default: return textTip(s);
  }
}
const SECTIONS = Object.fromEntries((Object.keys(SEC_ICO) as Section[]).map(k => [k, { name: SECTION_NAME[k], icon: SEC_ICO[k] }]));
/** Preview values with their unit: GST %, price in ₹, temperatures in °C. */
const showVal = (c: ImportCol, v: string) => (c.k === 'gst' ? `${v}%` : c.k === 'price' ? `₹ ${v}` : /Temp/.test(c.h) ? `${v} °C` : v);

/* ── Import API (POST /products/import) ── */
type RowError = { row: number; name: string | null; messages: string[] };
type CheckResult = {
  message?: string;
  summary: { total: number; valid: number; invalid: number; imported?: number };
  errors: RowError[];
  preview?: Array<{ row: number; name: string | null }>;
};
type ImportFail = { message?: string; errors?: { file?: string[] } | RowError[]; summary?: CheckResult['summary'] };
/** File-level problem from a 422 (errors.file) or a readable fallback. */
const fileProblem = (e: unknown) => {
  const d = (e as { response?: { data?: ImportFail } })?.response?.data;
  const fe = d && !Array.isArray(d.errors) ? d.errors?.file?.[0] : undefined;
  return fe || d?.message || 'The file could not be checked. Please try again.';
};

type Props = { onClose: () => void; onImported: () => void };

export default function ImportBulkProducts({ onClose, onImported }: Props) {
  const [result, setResult] = useState<CheckResult | null>(null);
  const [sheetRows, setSheetRows] = useState<Record<number, SheetRow>>({});

  const flow = useImportFlow({
    noun: 'product',
    // From the server's summary: its preview lists only the first 50 valid rows.
    counts: result && { total: result.summary.total, valid: result.summary.valid, invalid: result.summary.invalid },
    // The server builds the template from this user's own active masters, so a filled file passes import.
    downloadTemplate: async () => {
      await downloadProductImportTemplate();
      return `${COLS.length} columns with dropdowns from your masters`;
    },
    /** Dry run: the server checks every row with the Add Product rules; nothing is saved. */
    check: async (f, ctx) => {
      readSheetRows(f).then(r => { if (ctx.isCurrent()) setSheetRows(r); }).catch(() => { /* table just shows the name */ });
      ctx.serverStage();
      let checked: CheckResult;
      try { checked = await importProducts<CheckResult>(f, { dryRun: true }); }
      catch (e) { throw new Error(fileProblem(e)); }
      if (ctx.isCurrent()) setResult(checked);
    },
    resetRows: () => { setResult(null); setSheetRows({}); },
    runImport: async (file, skipInvalid) => ({ imported: (await importProducts<CheckResult>(file, { skipInvalid })).summary?.imported }),
    // Rows changed since the check (e.g. a name taken meanwhile): show the server's current view.
    importFailed: e => {
      const d = (e as { response?: { data?: ImportFail } })?.response?.data;
      if (d && Array.isArray(d.errors) && d.summary) { setResult({ summary: d.summary, errors: d.errors, message: d.message }); return { message: d.message }; }
      return { fileError: fileProblem(e) };
    },
    importedNote: 'Listed under Zero Supplier Products until suppliers are mapped.',
    errorReport: () => ({
      blob: csvBlob([['Row', 'Product Name', 'Errors'], ...(result?.errors ?? []).map(r => [r.row, r.name ?? '', r.messages.join('; ')])]),
      name: 'Product_Import_Errors.csv',
    }),
    onImported,
    onClose,
  });

  const rows = useMemo(() => {
    if (!result) return [];
    const bad = result.errors.map(r => ({ row: r.row, name: r.name, issues: r.messages }));
    const good = (result.preview ?? []).map(r => ({ row: r.row, name: r.name, issues: [] as string[] }));
    return [...bad, ...good].sort((a, b) => a.row - b.row);
  }, [result]);

  /* Built only when the rows change: a 500-row table rebuilt on every state change (Import → Importing…)
     held the button for seconds. The same element on a re-render lets React skip it. */
  const reviewTable = useMemo(() => (rows.length > 0 ? (
    <ImportReviewTable rows={rows} cols={COLS} leftCols={TEXT_COLS} rowKey={r => r.row} srHint={r => `Excel row ${r.row}`}
      cell={(r, k) => { const v = sheetRows[r.row] ?? {}; return reviewCell(k, k === 'name' ? (r.name || v.name) : v[k], v); }} />
  ) : undefined), [rows, sheetRows]);
  const preview = useMemo(
    () => <TemplatePreview cols={COLS} lists={LISTS} sample={SAMPLE} sections={SECTIONS} sheet="Products" showVal={showVal} />,
    [],   // module-level data: built once
  );

  return (
    <ImportBulkPopup
      {...flow.popup}
      title="Import Bulk Products"
      sub="Create many products at once from the Excel template — imported products start as Zero Supplier (Inactive) until suppliers are mapped."
      noun="product"
      step1Title="Step 1 · Download Excel Template"
      step1Sub="Download the template, fill one product per row following the columns below, then upload it in Step 2"
      preview={preview}
      step2Sub="Upload the filled template · every row is checked with the same rules as the Add Product form and rows with errors are skipped"
      table={reviewTable}
    />
  );
}
