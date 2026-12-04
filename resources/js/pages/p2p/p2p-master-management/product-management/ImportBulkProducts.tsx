import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import { COLS, SECTION_NAME, saveBlob, type Col, type ImportCol, type Lists, type Section } from './importTemplate';
import { ICO, Svg, TemplatePreview } from './importPreview';
import './import-bulk.css';

/* Import Bulk Products (Figma "pbi" popup).
   Step 1: the template preview (Figma sample data) + Download Template (GET /products/import/template,
   built by the server from the user's own masters).
   Step 2: upload → dry run (POST /products/import, dry_run=1) → review table of valid rows and row
   errors + error report → Import (skip_invalid=1 when some rows have errors). */

const { up: UP, dl: DL, x: X, xls: XLS, info: INFO, alert: ALERT, check: CHECK, star: STAR } = ICO;

/* Review table: the same columns as the template preview (all of them), with values read
   from the uploaded file in the browser - the dry run only returns row number + name. Validation stays
   on the server. Columns are matched by their header text, so the column order in the file does not matter. */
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

const MAX_BYTES = 5 * 1024 * 1024;

/* ── template dropdown lists: the Figma's sample data (design build — static, no master API) ── */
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

/* The preview's one example record (Figma). */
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
/* Review table: every template column, Inventory Details included (Expires After, Best Before, Scrap
   Alert, Send Alert), px width per column wide enough for its data and its header; how each value is shown. */
const REVIEW_COLS = COLS;
const colPx = (c: Col) => Math.max(110, Math.round(c.w * 7), Math.round(c.h.length * 7.6 + (c.req ? 12 : 0) + 30));
const REVIEW_WIDTH = 64 + REVIEW_COLS.reduce((t, c) => t + colPx(c), 0) + 320;
const TEXT_COLS = new Set(['name', 'generic', 'desc', 'make', 'confidential']);
/* Text values show the full text in the app's own tooltip on hover; once the text is taller than the
   tooltip's cap it scrolls, and it stays open while the pointer is on it so it can be read to the end. */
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
      ? <span className="ibp-tag ibp-tag--w">Hazardous</span>
      : <span className="ibp-tag">Non Haz</span>;
    case 'cold': return /^y/i.test(s)
      ? <span className="ibp-tag ibp-tag--c" title={v.tmin || v.tmax ? `${v.tmin ?? ''}…${v.tmax ?? ''} °C` : undefined}>Yes</span>
      : <span className="ibp-tag">No</span>;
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
const SHOWN_ISSUES = 3;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** File-level problem from a 422 (errors.file) or a readable fallback. */
const fileProblem = (e: unknown) => {
  const d = (e as { response?: { data?: ImportFail } })?.response?.data;
  const fe = d && !Array.isArray(d.errors) ? d.errors?.file?.[0] : undefined;
  return fe || d?.message || 'The file could not be checked. Please try again.';
};

type Props = { onClose: () => void; onImported: () => void };

export default function ImportBulkProducts({ onClose, onImported }: Props) {
  const toast = useToast();
  const [downloaded, setDownloaded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [reporting, setReporting] = useState(false);   // building + saving the error report
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState('');
  const [phase, setPhase] = useState<'idle' | 'checking' | 'checked' | 'importing'>('idle');
  const [result, setResult] = useState<CheckResult | null>(null);
  const [over, setOver] = useState(false);
  const [sheetRows, setSheetRows] = useState<Record<number, SheetRow>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const reqRef = useRef(0);

  // The server builds the template from this user's own active masters, so a filled file passes
  // the import (the preview above stays the Figma sample).
  const download = async () => {
    setDownloading(true);
    try {
      const res = await api.get<Blob>('/products/import/template', { responseType: 'blob' });
      const cd = String(res.headers?.['content-disposition'] ?? '');
      const name = /filename="?([^";]+)"?/i.exec(cd)?.[1] ?? 'Product_Import_Template.xlsx';
      saveBlob(res.data, name);
      setDownloaded(true);
      toast.success('Template downloaded', `${COLS.length} columns with dropdowns from your masters`);
    } catch {
      toast.error('Template not downloaded', 'Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  // Page behind stays still while the popup is open (html too, or it still scrolls).
  useEffect(() => {
    const { documentElement: html, body } = document;
    const prev = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && phase !== 'importing' && !downloading && !reporting) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; window.removeEventListener('keydown', onKey); };
  }, [onClose, phase, downloading, reporting]);

  /** Dry run: the server checks every row with the Add Product rules; nothing is saved. */
  const check = async (f: File) => {
    const req = ++reqRef.current;
    setPhase('checking'); setResult(null); setFileErr(''); setSheetRows({});
    readSheetRows(f).then(r => { if (req === reqRef.current) setSheetRows(r); }).catch(() => { /* table just shows the name */ });
    const fd = new FormData();
    fd.append('file', f);
    fd.append('dry_run', '1');
    try {
      const res = await api.post<CheckResult>('/products/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (req !== reqRef.current) return;
      setResult(res.data);
      setPhase('checked');
    } catch (e) {
      if (req !== reqRef.current) return;
      setFileErr(fileProblem(e));
      setPhase('idle');
    }
  };

  const pick = (list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    setFile(f); setResult(null);
    if (!/\.(xlsx|csv)$/i.test(f.name)) { setFileErr(/\.xls$/i.test(f.name) ? 'Old .xls files are not supported — open it in Excel and Save As .xlsx.' : 'Only Excel (.xlsx) or CSV files are supported.'); setPhase('idle'); return; }
    if (f.size > MAX_BYTES) { setFileErr('File is larger than 5 MB.'); setPhase('idle'); return; }
    void check(f);
  };
  const clear = () => { reqRef.current++; setFile(null); setFileErr(''); setResult(null); setSheetRows({}); setPhase('idle'); };
  const onDrop = (e: DragEvent<HTMLDivElement>) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files); };

  // Error report: the button shows a spinner while the file is prepared and saved, and every other
  // action in the popup waits until it is done (no double clicks, no closing half way).
  const errorReport = async () => {
    if (!result || reporting) return;
    setReporting(true);
    const started = Date.now();
    try {
      await new Promise(r => setTimeout(r, 0)); // let the spinner paint before the work starts
      const q = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const lines = ['Row,Product Name,Errors', ...result.errors.map(r => [r.row, r.name ?? '', r.messages.join('; ')].map(q).join(','))];
      saveBlob(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }), 'Product_Import_Errors.csv');
    } catch {
      toast.error('Error report not downloaded', 'Please try again.');
    } finally {
      const left = 500 - (Date.now() - started); // keep the spinner visible briefly so the click is seen
      if (left > 0) await new Promise(r => setTimeout(r, left));
      setReporting(false);
    }
  };

  /** Import: the valid rows are saved (rows with errors skipped and reported). */
  const importNow = async () => {
    if (!file || !result?.summary.valid) return;
    setPhase('importing');
    const fd = new FormData();
    fd.append('file', file);
    if (result.summary.invalid) fd.append('skip_invalid', '1');
    try {
      const res = await api.post<CheckResult>('/products/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const n = res.data.summary?.imported ?? result.summary.valid;
      toast.success(`${plural(n, 'product')} imported`, 'Listed under Zero Supplier Products until suppliers are mapped.');
      onImported();
      onClose();
    } catch (e) {
      // Rows changed between the check and the import (e.g. a name taken meanwhile): show the
      // server's current view of the file.
      const d = (e as { response?: { data?: ImportFail } })?.response?.data;
      if (d && Array.isArray(d.errors) && d.summary) { setResult({ summary: d.summary, errors: d.errors, message: d.message }); setPhase('checked'); }
      else { setFileErr(fileProblem(e)); setPhase('idle'); }
      toast.error('Nothing imported', d?.message ?? 'Please try again.');
    }
  };

  const valid = result?.summary.valid ?? 0;
  const invalid = result?.summary.invalid ?? 0;
  const rows = useMemo(() => {
    if (!result) return [];
    const bad = result.errors.map(r => ({ row: r.row, name: r.name, issues: r.messages }));
    const good = (result.preview ?? []).map(r => ({ row: r.row, name: r.name, issues: [] as string[] }));
    return [...bad, ...good].sort((a, b) => a.row - b.row);
  }, [result]);

  const status = phase === 'checking' ? { cls: ' ibp-st--cur', txt: 'Checking file…' }
    : phase === 'importing' ? { cls: ' ibp-st--cur', txt: 'Importing…' }
    : fileErr ? { cls: ' ibp-st--bad', txt: 'File not accepted' }
    : result ? { cls: !valid ? ' ibp-st--bad' : invalid ? ' ibp-st--warn' : ' ibp-st--ok', txt: `${valid} ready${invalid ? ` · ${invalid} skipped` : ''}` }
    : { cls: '', txt: 'Awaiting file' };
  const fileLine = phase === 'checking' ? 'checking every row…'
    : fileErr ? fileErr
    : result ? `${plural(result.summary.total, 'product row')} read`
    : '';
  const busy = phase === 'checking' || phase === 'importing';
  // Something is running (template download, error report, import): every other action waits.
  const locked = downloading || reporting || phase === 'importing';

  return createPortal(
    <div className="ibp-ov">
      <div className="ibp-modal" role="dialog" aria-modal="true" aria-labelledby="ibp-title">
        <div className="ibp-hd">
          <div className="ibp-hd__ico"><Svg d={UP} size={22} /></div>
          <div className="ibp-hd__mid">
            <div className="ibp-hd__t" id="ibp-title">Import Bulk Products</div>
            <div className="ibp-hd__s">Create many products at once from the Excel template — imported products start as Zero Supplier (Inactive) until suppliers are mapped.</div>
          </div>
          <button type="button" className="ibp-hd__x" onClick={onClose} disabled={locked} aria-label="Close"><Svg d={X} size={15} /></button>
        </div>

        <div className="ibp-bd">
          {/* Step 1 — download the template */}
          <div className="ibp-card">
            <div className="ibp-sec">
              <span className="ibp-sec__ico"><Svg d={XLS} /></span>
              <div className="ibp-sec__t">
                <b>Step 1 · Download Excel Template</b>
                <small>Download the template, fill one product per row following the columns below, then upload it in Step 2</small>
              </div>
              <span className={`ibp-st ${downloaded ? 'ibp-st--ok' : 'ibp-st--cur'}`}><i />{downloaded ? 'Downloaded' : 'Start here'}</span>
              <button type="button" className="ibp-tpl" onClick={download} disabled={locked} aria-busy={downloading}>
                <Svg d={DL} />{downloading ? 'Downloading…' : 'Download Template'}
              </button>
            </div>
            <TemplatePreview cols={COLS} lists={LISTS} sample={SAMPLE} sections={SECTIONS} sheet="Products" showVal={showVal} />
          </div>

          {/* Step 2 — upload & review */}
          <div className="ibp-card">
            <div className="ibp-sec">
              <span className="ibp-sec__ico"><Svg d={UP} /></span>
              <div className="ibp-sec__t">
                <b>Step 2 · Upload &amp; Review</b>
                <small>Upload the filled template · every row is checked with the same rules as the Add Product form and rows with errors are skipped</small>
              </div>
              <span className={`ibp-st${status.cls}`}><i />{status.txt}</span>
            </div>
            <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={e => { pick(e.target.files); e.target.value = ''; }} />
            {file ? (
              <div className={`ibp-drop has-file${fileErr || (result && !valid) ? ' is-bad' : result ? ' is-ok' : ''}`} aria-busy={busy || undefined}>
                <span className="ibp-fic">{busy ? <span className="ibp-spin" /> : <Svg d={XLS} size={20} />}</span>
                <div className="ibp-fx">
                  <b>{file.name}</b>
                  <small>{(file.size / 1024).toFixed(1)} KB{fileLine ? ` · ${fileLine}` : ''}</small>
                </div>
                {/* Figma: the check result sits in the same bar, after a divider */}
                {result && !fileErr && (
                  <div className="ibp-res">
                    <span className="ibp-res__ico"><Svg d={invalid ? ALERT : CHECK} size={16} w={2.4} /></span>
                    <span className="ibp-res__t">
                      <b>{invalid ? `${plural(invalid, 'row')} ${invalid === 1 ? 'has' : 'have'} errors and will be skipped` : `All ${plural(valid, 'row')} are valid and ready to import`}</b>
                      {invalid > 0 && <small>fix them in the file and upload again, or import the valid rows now.</small>}
                    </span>
                    {invalid > 0 && (
                      <button type="button" className="ibp-errdl" onClick={errorReport} disabled={locked} aria-busy={reporting}>
                        {reporting ? <span className="ibp-spin ibp-spin--sm" /> : <Svg d={DL} size={13} />}{reporting ? 'Preparing report…' : 'Download Error Report'}
                      </button>
                    )}
                  </div>
                )}
                <button type="button" className="ibp-rm" title="Remove file" aria-label="Remove file" onClick={clear} disabled={locked}><Svg d={X} /></button>
              </div>
            ) : (
              <div className={`ibp-drop${over ? ' is-over' : ''}`} role="button" tabIndex={0}
                onClick={() => fileRef.current?.click()}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
                onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
                <span className="ibp-dic"><Svg d={UP} size={22} /></span>
                <div className="ibp-dt">Drag &amp; drop the filled template here or <u>browse</u></div>
                <div className="ibp-ds">Excel (.xlsx) or CSV · up to 5 MB · up to 500 products</div>
              </div>
            )}

            {result && rows.length > 0 && (
              /* Review table with all the template's columns on one header row, as
                 Suraj set it; every column (Sr. No and Status too) scrolls sideways together; long values
                 open in full on click. */
              <div className="ibp-tw ibp-tw--wide">
                <table className="ibp-rtbl ibp-rtbl--wide" style={{ width: REVIEW_WIDTH }}>
                  <colgroup>
                    <col style={{ width: 64 }} />
                    {REVIEW_COLS.map(c => <col key={c.k} style={{ width: colPx(c) }} />)}
                    <col style={{ width: 320 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th className="c">Sr. No</th>
                      {REVIEW_COLS.map(c => <th key={c.k} className={TEXT_COLS.has(c.k) ? undefined : 'c'}>{c.h}{c.req && <i className="ibp-star">*</i>}</th>)}
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, idx) => {
                      const v = sheetRows[r.row] ?? {};
                      return (
                      <tr key={r.row} className={r.issues.length ? 'is-bad' : undefined}>
                        {/* 1, 2, 3… on screen; the Excel row (header is row 1) stays in the hint and the error report */}
                        <td className="c"><span className="ibp-sr" title={`Excel row ${r.row}`}>{idx + 1}</span></td>
                        {REVIEW_COLS.map(c => <td key={c.k} className={TEXT_COLS.has(c.k) ? undefined : 'c'}>{reviewCell(c.k, c.k === 'name' ? (r.name || v.name) : v[c.k], v)}</td>)}
                        <td>
                          {r.issues.length ? (
                            <div className="ibp-iss">
                              <span className="ibp-pill ibp-pill--bad"><i />{plural(r.issues.length, 'issue')}</span>
                              <ul>
                                {r.issues.slice(0, SHOWN_ISSUES).map((m, i) => <li key={i}>{m}</li>)}
                                {r.issues.length > SHOWN_ISSUES && (
                                  <li className="more" title={r.issues.slice(SHOWN_ISSUES).join(' · ')}>+{r.issues.length - SHOWN_ISSUES} more — see error report</li>
                                )}
                              </ul>
                            </div>
                          ) : <span className="ibp-pill ibp-pill--ok"><i />Valid</span>}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="ibp-ft">
          <span className="ibp-ft__note"><Svg d={INFO} size={13} />Columns marked <b className="ibp-chip" aria-label="star"><Svg d={STAR} size={10} w={2.6} /></b> are required</span>
          <div className="ibp-ft__b">
            <button type="button" className="ibp-btn ibp-btn--g" onClick={onClose} disabled={locked}>Cancel</button>
            <button type="button" className="ibp-btn ibp-btn--p" disabled={!valid || busy || locked || !!fileErr} onClick={importNow} aria-busy={phase === 'importing'}>
              <Svg d={UP} /><span>{phase === 'importing' ? 'Importing…' : valid ? `Import ${plural(valid, 'Product')}` : 'Import Products'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
