import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { saveBlob } from '../product-management/importTemplate';
import { ICO, Svg, TemplatePreview } from '../product-management/importPreview';
import ImportBulkPopup, { ImportIssues, importFileProblem, plural } from '../product-management/ImportBulkPopup';
import { readVendorMasterBundle, writeVendorMasterBundle } from './vendorBundleCache';
import { checkSupplierRows, readSupplierSheet, supplierErrorCsv, type CheckedRow } from './supplierImportCheck';
import {
  SUPPLIER_SAMPLE, SUPPLIER_SECTIONS, buildSupplierTemplate, supplierCols, supplierLists,
  type SupplierImportScope, type SupplierMasterNames,
} from './supplierImportTemplate';
import './supplier-import.css';

/* Import Bulk Suppliers (Figma "sbi"): the shared Import Bulk popup (ImportBulkPopup) with a Domestic /
   International choice on top. Only the scope cards and the review table are this module's own.
   Step 1: preview + Download Template (built in the browser - there is no server template).
   Step 2: upload -> every row checked in the browser (supplierImportCheck) -> review table + error report.
   Import comes next; there is no /vendors/import endpoint yet. */

const HOME = '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>';
const GLOBE = '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>';
const SCOPES: Array<{ k: SupplierImportScope; t: string; s: string; ico: string }> = [
  { k: 'domestic', t: 'Domestic Supplier', s: 'GST · IFSC', ico: HOME },
  { k: 'international', t: 'International Supplier', s: 'TIN · Country · SWIFT', ico: GLOBE },
];
const LABEL: Record<SupplierImportScope, string> = { domestic: 'Domestic', international: 'International' };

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
  const [checking, setChecking] = useState(false);
  const [rows, setRows] = useState<CheckedRow[] | null>(null);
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

  const pick = (f: File) => {
    reqRef.current++;
    setFile(f); setRows(null); setChecking(false);
    const problem = importFileProblem(f);
    setFileErr(problem);
    if (!problem) void check(f);
  };

  const valid = rows ? rows.filter(r => !r.issues.length).length : 0;
  const invalid = rows ? rows.length - valid : 0;
  const status = checking ? { cls: ' ibp-st--cur', txt: 'Checking file…' }
    : fileErr ? { cls: ' ibp-st--bad', txt: 'File not accepted' }
    : rows ? { cls: !valid ? ' ibp-st--bad' : invalid ? ' ibp-st--warn' : ' ibp-st--ok', txt: `${valid} ready${invalid ? ` · ${invalid} skipped` : ''}` }
    : { cls: '', txt: 'Awaiting file' };
  const fileLine = checking ? 'checking every row…' : fileErr || (rows ? `${plural(rows.length, 'supplier row')} read` : '');
  const errorReport = () => { if (rows) saveBlob(supplierErrorCsv(rows, cols), 'Supplier_Import_Errors.csv'); };

  return (
    <ImportBulkPopup
      title="Import Bulk Suppliers"
      sub="Onboard many Domestic or International suppliers at once — KYC documents and product / service mapping are completed after import from Edit Supplier."
      noun="supplier"
      onClose={onClose}
      locked={downloading}
      top={(
        <div className="sbi-scope" role="radiogroup" aria-label="Supplier scope">
          {SCOPES.map(o => (
            <button key={o.k} type="button" role="radio" aria-checked={scope === o.k} className={`sbi-sc${scope === o.k ? ' is-on' : ''}`} onClick={() => switchScope(o.k)} disabled={downloading}>
              <span className="sbi-sc__ic"><Svg d={o.ico} size={16} /></span>
              <span className="sbi-sc__t"><b>{o.t}</b><small>{o.s}</small></span>
              {scope === o.k && <span className="sbi-sc__ck"><Svg d={ICO.check} size={12} w={2.6} /></span>}
            </button>
          ))}
        </div>
      )}
      step1Title={`Step 1 · Download ${LABEL[scope]} Template`}
      step1Sub="Download the template, fill one supplier per row following the columns below, then upload it in Step 2"
      downloaded={downloaded}
      downloading={downloading}
      onDownload={download}
      preview={<TemplatePreview key={scope} cols={cols} lists={lists} sample={SUPPLIER_SAMPLE[scope]} sections={SUPPLIER_SECTIONS} sheet="Suppliers" />}
      step2Sub="Upload the filled template · every row is checked with the same rules as the Add Supplier form and rows with errors are skipped"
      dropWhat={`the filled ${LABEL[scope]} template`}
      file={file}
      fileErr={fileErr}
      busy={checking}
      fileLine={fileLine}
      status={status}
      checked={!!rows}
      valid={valid}
      invalid={invalid}
      onPick={pick}
      onClear={clear}
      onErrorReport={errorReport}
      table={rows && rows.length > 0 ? (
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
                    <td><ImportIssues issues={r.issues} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : undefined}
      importDisabled
      importTitle="The supplier import API is not available yet"
    />
  );
}
