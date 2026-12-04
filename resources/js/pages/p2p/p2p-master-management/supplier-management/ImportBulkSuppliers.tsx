import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { saveBlob } from '../product-management/importTemplate';
import { ICO, Svg, TemplatePreview } from '../product-management/importPreview';
import { readVendorMasterBundle, writeVendorMasterBundle } from './vendorBundleCache';
import { checkSupplierRows, readSupplierSheet, supplierErrorCsv, type CheckedRow } from './supplierImportCheck';
import {
  SUPPLIER_SAMPLE, SUPPLIER_SECTIONS, buildSupplierTemplate, supplierCols, supplierLists,
  type SupplierImportScope, type SupplierMasterNames,
} from './supplierImportTemplate';
import '../product-management/import-bulk.css';
import './supplier-import.css';

/* Import Bulk Suppliers (Figma "sbi"): the Import Bulk Products popup (ibp- frame, template preview,
   drop zone) with a Domestic / International choice on top. Only the scope cards are new CSS.
   Step 1: preview + Download Template (built in the browser - there is no server template).
   Step 2: upload -> every row checked in the browser (supplierImportCheck) -> review table + error report.
   Import comes next; there is no /vendors/import endpoint yet. */

const HOME = '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>';
const GLOBE = '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>';
const SCOPES: Array<{ k: SupplierImportScope; t: string; s: string; ico: string }> = [
  { k: 'domestic', t: 'Domestic Supplier', s: 'GST · State Code · IFSC', ico: HOME },
  { k: 'international', t: 'International Supplier', s: 'TIN · Country · SWIFT', ico: GLOBE },
];
const LABEL: Record<SupplierImportScope, string> = { domestic: 'Domestic', international: 'International' };
const MAX_BYTES = 5 * 1024 * 1024;
const SHOWN_ISSUES = 3;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** First value as a tag, the rest as "+N" (full list on hover). */
const firstPlus = (s: string) => {
  const a = s ? s.split(', ') : [];
  if (!a.length) return '—';
  return (
    <div className="sbi-tags">
      <span className="ibp-tag ibp-tag--c" title={a[0]}>{a[0]}</span>
      {a.length > 1 && <span className="ibp-tag" title={a.slice(1).join(', ')}>+{a.length - 1}</span>}
    </div>
  );
};

type Bundle = { segments?: { name?: string | null; title?: string | null }[]; countries?: { name: string }[] };
const masterNames = (b: Bundle | null): SupplierMasterNames => ({
  segments: (b?.segments ?? []).map(s => (s.name || s.title || '').trim()).filter(Boolean),
  countries: (b?.countries ?? []).map(c => c.name),
});

type Props = { initialScope?: SupplierImportScope; onClose: () => void };

export default function ImportBulkSuppliers({ initialScope = 'domestic', onClose }: Props) {
  const toast = useToast();
  const [scope, setScope] = useState<SupplierImportScope>(initialScope);
  const [masters, setMasters] = useState<Bundle | null>(() => readVendorMasterBundle<Bundle>());
  const [downloaded, setDownloaded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState('');
  const [over, setOver] = useState(false);
  const [checking, setChecking] = useState(false);
  const [rows, setRows] = useState<CheckedRow[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const reqRef = useRef(0);

  // Segment / Country lists come from the supplier masters (shared 5-min cache with the Add form).
  useEffect(() => {
    if (masters) return;
    let live = true;
    api.get<Bundle>('/vendors/master-bundle')
      .then(r => { if (!live) return; writeVendorMasterBundle(r.data); setMasters(r.data); })
      .catch(() => { if (live) setMasters({}); });
    return () => { live = false; };
  }, [masters]);

  const cols = useMemo(() => supplierCols(scope), [scope]);
  const lists = useMemo(() => supplierLists(scope, masterNames(masters)), [scope, masters]);

  // Page behind stays still while the popup is open (html too, or it still scrolls).
  useEffect(() => {
    const { documentElement: html, body } = document;
    const prev = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !downloading) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; window.removeEventListener('keydown', onKey); };
  }, [onClose, downloading]);

  const clear = () => { reqRef.current++; setFile(null); setFileErr(''); setRows(null); setChecking(false); };
  // A file filled for one scope does not fit the other: switching starts Step 2 again.
  const switchScope = (k: SupplierImportScope) => {
    if (k === scope) return;
    setScope(k); setDownloaded(false); clear();
  };

  const download = async () => {
    setDownloading(true);
    try {
      saveBlob(await buildSupplierTemplate(scope, cols, lists), `Supplier_Bulk_Import_${LABEL[scope]}.xlsx`);
      setDownloaded(true);
      toast.success('Template downloaded', `${LABEL[scope]} supplier template · ${cols.length} columns`);
    } catch {
      toast.error('Template not downloaded', 'Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  /** Reads the file and checks every row; a newer pick or Remove cancels an older read. */
  const check = async (f: File) => {
    const req = ++reqRef.current;
    setChecking(true);
    try {
      const res = checkSupplierRows(await readSupplierSheet(f), scope, cols, lists);
      if (req !== reqRef.current) return;
      setFileErr(res.fileError); setRows(res.fileError ? null : res.rows);
    } catch (e) {
      if (req !== reqRef.current) return;
      setFileErr(e instanceof Error && e.message ? e.message : 'The file could not be read.');
    } finally {
      if (req === reqRef.current) setChecking(false);
    }
  };

  const pick = (list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    reqRef.current++;
    setFile(f); setRows(null); setChecking(false);
    if (!/\.(xlsx|csv)$/i.test(f.name)) { setFileErr(/\.xls$/i.test(f.name) ? 'Old .xls files are not supported — open it in Excel and Save As .xlsx.' : 'Only Excel (.xlsx) or CSV files are supported.'); return; }
    if (f.size > MAX_BYTES) { setFileErr('File is larger than 5 MB.'); return; }
    setFileErr('');
    void check(f);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files); };

  const valid = rows ? rows.filter(r => !r.issues.length).length : 0;
  const invalid = rows ? rows.length - valid : 0;
  const status = checking ? { cls: ' ibp-st--cur', txt: 'Checking file…' }
    : fileErr ? { cls: ' ibp-st--bad', txt: 'File not accepted' }
    : rows ? { cls: !valid ? ' ibp-st--bad' : invalid ? ' ibp-st--warn' : ' ibp-st--ok', txt: `${valid} ready${invalid ? ` · ${invalid} skipped` : ''}` }
    : { cls: '', txt: 'Awaiting file' };
  const fileLine = checking ? 'checking every row…' : fileErr || (rows ? `${plural(rows.length, 'supplier row')} read` : '');
  const errorReport = () => { if (rows) saveBlob(supplierErrorCsv(rows, cols), 'Supplier_Import_Errors.csv'); };

  return createPortal(
    <div className="ibp-ov">
      <div className="ibp-modal" role="dialog" aria-modal="true" aria-labelledby="sbi-title">
        <div className="ibp-hd">
          <div className="ibp-hd__ico"><Svg d={ICO.up} size={22} /></div>
          <div className="ibp-hd__mid">
            <div className="ibp-hd__t" id="sbi-title">Import Bulk Suppliers</div>
            <div className="ibp-hd__s">Onboard many Domestic or International suppliers at once — KYC documents and product / service mapping are completed after import from Edit Supplier.</div>
          </div>
          <button type="button" className="ibp-hd__x" onClick={onClose} disabled={downloading} aria-label="Close"><Svg d={ICO.x} size={15} /></button>
        </div>

        <div className="ibp-bd">
          <div className="sbi-scope" role="radiogroup" aria-label="Supplier scope">
            {SCOPES.map(o => (
              <button key={o.k} type="button" role="radio" aria-checked={scope === o.k} className={`sbi-sc${scope === o.k ? ' is-on' : ''}`} onClick={() => switchScope(o.k)} disabled={downloading}>
                <span className="sbi-sc__ic"><Svg d={o.ico} size={16} /></span>
                <span className="sbi-sc__t"><b>{o.t}</b><small>{o.s}</small></span>
                {scope === o.k && <span className="sbi-sc__ck"><Svg d={ICO.check} size={12} w={2.6} /></span>}
              </button>
            ))}
          </div>

          {/* Step 1 — download the template */}
          <div className="ibp-card">
            <div className="ibp-sec">
              <span className="ibp-sec__ico"><Svg d={ICO.xls} /></span>
              <div className="ibp-sec__t">
                <b>Step 1 · Download {LABEL[scope]} Template</b>
                <small>Download the template, fill one supplier per row following the columns below, then upload it in Step 2</small>
              </div>
              <span className={`ibp-st ${downloaded ? 'ibp-st--ok' : 'ibp-st--cur'}`}><i />{downloaded ? 'Downloaded' : 'Start here'}</span>
              <button type="button" className="ibp-tpl" onClick={download} disabled={downloading} aria-busy={downloading}>
                <Svg d={ICO.dl} />{downloading ? 'Downloading…' : 'Download Template'}
              </button>
            </div>
            <TemplatePreview key={scope} cols={cols} lists={lists} sample={SUPPLIER_SAMPLE[scope]} sections={SUPPLIER_SECTIONS} sheet="Suppliers" />
          </div>

          {/* Step 2 — upload & review */}
          <div className="ibp-card">
            <div className="ibp-sec">
              <span className="ibp-sec__ico"><Svg d={ICO.up} /></span>
              <div className="ibp-sec__t">
                <b>Step 2 · Upload &amp; Review</b>
                <small>Upload the filled template · every row is checked with the same rules as the Add Supplier form and rows with errors are skipped</small>
              </div>
              <span className={`ibp-st${status.cls}`}><i />{status.txt}</span>
            </div>
            <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={e => { pick(e.target.files); e.target.value = ''; }} />
            {file ? (
              <div className={`ibp-drop has-file${fileErr || (rows && !valid) ? ' is-bad' : rows ? ' is-ok' : ''}`} aria-busy={checking || undefined}>
                <span className="ibp-fic">{checking ? <span className="ibp-spin" /> : <Svg d={ICO.xls} size={20} />}</span>
                <div className="ibp-fx">
                  <b>{file.name}</b>
                  <small>{(file.size / 1024).toFixed(1)} KB{fileLine ? ` · ${fileLine}` : ''}</small>
                </div>
                {rows && (
                  <div className="ibp-res">
                    <span className="ibp-res__ico"><Svg d={invalid ? ICO.alert : ICO.check} size={16} w={2.4} /></span>
                    <span className="ibp-res__t">
                      <b>{invalid ? `${plural(invalid, 'row')} ${invalid === 1 ? 'has' : 'have'} errors and will be skipped` : `All ${plural(valid, 'row')} are valid and ready to import`}</b>
                      {invalid > 0 && <small>fix them in the file and upload again, or import the valid rows now.</small>}
                    </span>
                    {invalid > 0 && (
                      <button type="button" className="ibp-errdl" onClick={errorReport}><Svg d={ICO.dl} size={13} />Download Error Report</button>
                    )}
                  </div>
                )}
                <button type="button" className="ibp-rm" title="Remove file" aria-label="Remove file" onClick={clear}><Svg d={ICO.x} /></button>
              </div>
            ) : (
              <div className={`ibp-drop${over ? ' is-over' : ''}`} role="button" tabIndex={0}
                onClick={() => fileRef.current?.click()}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
                onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
                <span className="ibp-dic"><Svg d={ICO.up} size={22} /></span>
                <div className="ibp-dt">Drag &amp; drop the filled {LABEL[scope]} template here or <u>browse</u></div>
                <div className="ibp-ds">Excel (.xlsx) or CSV · up to 5 MB · up to 500 suppliers</div>
              </div>
            )}

            {rows && rows.length > 0 && (
              <div className="ibp-tw">
                <table className="ibp-rtbl">
                  <colgroup>
                    <col style={{ width: 64 }} /><col /><col style={{ width: 150 }} /><col style={{ width: 150 }} /><col style={{ width: 140 }} />
                    <col style={{ width: 150 }} /><col /><col style={{ width: 140 }} /><col style={{ width: 300 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th className="c">Sr. No</th><th>Supplier</th><th className="c">Supplier Type</th><th className="c">Segment</th><th className="c">Location</th>
                      <th className="c">{scope === 'international' ? 'TIN' : 'GST Number'}</th><th>Contact Person</th><th className="c">Category</th><th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, idx) => {
                      const v = r.v;
                      const tax = scope === 'international' ? v.tin : v.gst;
                      return (
                        <tr key={r.line} className={r.issues.length ? 'is-bad' : undefined}>
                          {/* 1, 2, 3… on screen; the Excel row stays in the hint and the error report */}
                          <td className="c"><span className="ibp-sr" title={`Excel row ${r.line}`}>{idx + 1}</span></td>
                          <td><b title={v.name}>{v.name || '—'}</b><small title={v.legal}>{v.legal}</small></td>
                          <td className="c">{firstPlus(v.type)}</td>
                          <td className="c">{firstPlus(v.segment)}</td>
                          <td className="c"><b>{v.city || v.state || '—'}</b><small>{[v.city ? v.state : '', v.country].filter(Boolean).join(', ')}</small></td>
                          <td className="c">{tax ? <span className="ibp-tag">{tax}</span> : '—'}</td>
                          <td><b>{v.cname || '—'}</b><small>{[v.phone, v.email].filter(Boolean).join(' · ')}</small></td>
                          <td className="c">{v.category ? <span className={`ibp-tag${/high|black/i.test(v.category) ? ' ibp-tag--w' : ''}`}>{v.category}</span> : '—'}</td>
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
          <span className="ibp-ft__note"><Svg d={ICO.info} size={13} />Columns marked <b className="ibp-chip" aria-label="star"><Svg d={ICO.star} size={10} w={2.6} /></b> are required</span>
          <div className="ibp-ft__b">
            <button type="button" className="ibp-btn ibp-btn--g" onClick={onClose} disabled={downloading}>Cancel</button>
            <button type="button" className="ibp-btn ibp-btn--p" disabled title="The supplier import API is not available yet">
              <Svg d={ICO.up} /><span>{valid ? `Import ${plural(valid, 'Supplier')}` : 'Import Suppliers'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
