import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { saveBlob } from '../product-management/importTemplate';
import { TemplatePreview } from '../product-management/importPreview';
import ImportBulkPopup, { ImportIssues, ImportScope, ImportTag, ImportTags, importFileProblem, plural } from '../product-management/ImportBulkPopup';
import { readVendorMasterBundle, writeVendorMasterBundle } from './vendorBundleCache';
import { checkSupplierRows, readSupplierSheet, supplierErrorCsv, type CheckedRow } from './supplierImportCheck';
import {
  SUPPLIER_SAMPLE, SUPPLIER_SECTIONS, buildSupplierTemplate, supplierCols, supplierLists,
  type SupplierImportScope, type SupplierMasterNames,
} from './supplierImportTemplate';

/* Import Bulk Suppliers: the shared ImportBulkPopup plus a Domestic / International choice and review table. */

const HOME = '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>';
const GLOBE = '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>';
const SCOPES: Array<{ k: SupplierImportScope; t: string; s: string; ico: string }> = [
  { k: 'domestic', t: 'Domestic Supplier', s: 'GST · IFSC', ico: HOME },
  { k: 'international', t: 'International Supplier', s: 'TIN · Country · SWIFT', ico: GLOBE },
];
const LABEL: Record<SupplierImportScope, string> = { domestic: 'Domestic', international: 'International' };
/* The api client's default JSON header would drop the file: every import post is multipart. */
const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };
/* Browser and server messages are the same issue when they differ only in case, spaces or a final stop. */
const sameMsg = (m: string) => m.trim().replace(/\.$/, '').replace(/\s+/g, ' ').toLowerCase();


type Col = ReturnType<typeof supplierCols>[number];
const LEFT = new Set(['name', 'legal', 'web', 'addr', 'state', 'city', 'map', 'cname', 'desig', 'email', 'bank', 'branch', 'baddr']);
const TAGGED = new Set(['gst', 'tin', 'phone', 'acc', 'ifsc', 'swift']);
const colPx = (c: Col) => Math.max(110, Math.round(c.w * 7), Math.round(c.h.length * 7.6 + (c.req ? 12 : 0) + 30));
const SR_W = 64, STATUS_W = 320;

function reviewCell(k: string, val: string | undefined) {
  const s = String(val ?? '').trim();
  if (!s) return '—';
  if (k === 'type' || k === 'segment') return <ImportTags values={s.split(', ')} />;
  if (k === 'risk') return <ImportTag tone={/high|critical/i.test(s) ? 'amber' : 'grey'}>{s}</ImportTag>;
  if (k === 'category') return <ImportTag tone={/high|black/i.test(s) ? 'amber' : 'grey'}>{s}</ImportTag>;
  if (k === 'wa') return /^y/i.test(s) ? <ImportTag tone="cyan">Yes</ImportTag> : <ImportTag>No</ImportTag>;
  if (TAGGED.has(k)) return <ImportTag>{s}</ImportTag>;
  return k === 'name' ? <b className="ibp-cell" title={s}>{s}</b> : <span className="ibp-cell" title={s}>{s}</span>;
}

type Named = { name?: string | null };
type Bundle = {
  segments?: (Named & { title?: string | null })[]; countries?: { name: string }[];
  vendor_types?: Named[]; risk_levels?: Named[]; vendor_behaviour?: Named[];
};
const names = (list?: Named[]) => (list ?? []).map(x => (x.name ?? '').trim()).filter(Boolean);
const masterNames = (b: Bundle | null): SupplierMasterNames => ({
  segments: (b?.segments ?? []).map(s => (s.name || s.title || '').trim()).filter(Boolean),
  countries: (b?.countries ?? []).map(c => c.name),
  types: names(b?.vendor_types), risks: names(b?.risk_levels), behaviours: names(b?.vendor_behaviour),
});

/* POST /vendors/import answer (dry run, import, or 422 with the row errors). */
type ImportAnswer = {
  message?: string;
  summary?: { rows?: number; valid_rows?: number; invalid_rows?: number; imported?: number };
  errors?: { row: number; name?: string; messages?: string[] }[];
};
const importAnswer = (e: unknown): ImportAnswer | undefined =>
  (e as { response?: { data?: ImportAnswer } })?.response?.data;

type Props = { initialScope?: SupplierImportScope; onClose: () => void; /** After suppliers were imported (refresh the list). */ onImported?: () => void };

export default function ImportBulkSuppliers({ initialScope = 'domestic', onClose, onImported }: Props) {
  const toast = useToast();
  const [scope, setScope] = useState<SupplierImportScope>(initialScope);
  const [masters, setMasters] = useState<Bundle | null>(() => readVendorMasterBundle<Bundle>());
  const [downloaded, setDownloaded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState('');
  const [checking, setChecking] = useState(false);
  const [rows, setRows] = useState<CheckedRow[] | null>(null);
  const [serverChecking, setServerChecking] = useState(false);
  const [importing, setImporting] = useState(false);
  const reqRef = useRef(0);

  // Segment / Country lists come from the supplier masters (5-min cache shared with the Add form).
  useEffect(() => {
    if (masters) return;
    let live = true;
    api.get<Bundle>('/vendors/master-bundle')
      .then(r => { if (!live) return; writeVendorMasterBundle(r.data); setMasters(r.data); })
      .catch(() => { if (live) setMasters({}); });
    return () => { live = false; };
  }, [masters]);

  const cols = useMemo(() => supplierCols(scope), [scope]);
  /* Review table: the template's columns less State Code. */
  const reviewCols = useMemo(() => cols.filter(c => c.k !== 'scode'), [cols]);
  const lists = useMemo(() => supplierLists(scope, masterNames(masters)), [scope, masters]);
  /* The example record shows the user's first segment, as the server's template does. */
  const sample = useMemo(() => ({ ...SUPPLIER_SAMPLE[scope], segment: lists.segment[0] ?? '' }), [scope, lists]);

  const clear = () => { reqRef.current++; setFile(null); setFileErr(''); setRows(null); setChecking(false); setServerChecking(false); };
  // A file filled for one scope does not fit the other: switching starts Step 2 again.
  // Downloading, checking or importing: the scope stays put.
  const scopeLocked = downloading || checking || serverChecking || importing;
  const switchScope = (k: SupplierImportScope) => {
    if (k === scope || scopeLocked) return;
    setScope(k); setDownloaded(false); clear();
  };

  const download = async () => {
    setDownloading(true);
    try {
      /* The server's own template (its columns, dropdowns and instructions) - the one its import reads. */
      const blob = await api.get<Blob>('/vendors/import/template', { params: { scope }, responseType: 'blob' })
        .then(r => r.data)
        .catch(() => buildSupplierTemplate(scope, cols, lists));
      saveBlob(blob, `Supplier_Bulk_Import_${LABEL[scope]}.xlsx`);
      setDownloaded(true);
      toast.success('Template downloaded', `${LABEL[scope]} supplier template · ${cols.length} columns`);
    } catch {
      toast.error('Template not downloaded', 'Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  /* The file as the server takes it: multipart file + scope (+ dry_run / skip_invalid). */
  const importForm = (f: File, extra: Record<string, string>) => {
    const fd = new FormData();
    fd.append('file', f);
    fd.append('scope', scope);
    Object.entries(extra).forEach(([k, val]) => fd.append(k, val));
    return fd;
  };
  /* Merge the server's row errors into the review rows by Excel row, without repeating a message. */
  const withServerErrors = (list: CheckedRow[], answer?: ImportAnswer) => {
    const byRow = new Map((answer?.errors ?? []).map(e => [e.row, e.messages ?? []]));
    return list.map(r => {
      const seen = new Set(r.issues.map(sameMsg));
      const extra = (byRow.get(r.line) ?? []).filter(m => !seen.has(sameMsg(m)));
      return extra.length ? { ...r, issues: [...r.issues, ...extra] } : r;
    });
  };

  /** Reads the file and checks every row (browser, then a server dry run); a newer pick or Remove cancels it. */
  const check = async (f: File) => {
    const req = ++reqRef.current;
    setChecking(true);
    let local: CheckedRow[] | null = null;
    try {
      const res = checkSupplierRows(await readSupplierSheet(f), scope, cols, lists);
      if (req !== reqRef.current) return;
      setFileErr(res.fileError); setRows(res.fileError ? null : res.rows);
      if (!res.fileError) local = res.rows;
    } catch (e) {
      if (req !== reqRef.current) return;
      setFileErr(e instanceof Error && e.message ? e.message : 'The file could not be read.');
    } finally {
      if (req === reqRef.current) setChecking(false);
    }
    if (!local || req !== reqRef.current) return;
    // The server's own rules (unique GST / name / email, master lists, wrong template for the tab).
    setServerChecking(true);
    try {
      const r = await api.post<ImportAnswer>('/vendors/import', importForm(f, { dry_run: '1' }), MULTIPART);
      if (req === reqRef.current) setRows(withServerErrors(local, r.data));
    } catch (e) {
      if (req !== reqRef.current) return;
      const a = importAnswer(e);
      if (a?.errors?.length) setRows(withServerErrors(local, a));
      else if (a?.message) setFileErr(a.message);
      else toast.warning('Server check not done', 'The rows were checked here; the server checks them again on Import.');
    } finally {
      if (req === reqRef.current) setServerChecking(false);
    }
  };

  /** Imports the file: every row, or only the valid ones when some have errors (the bad rows are skipped). */
  const runImport = async () => {
    if (!file || !rows) return;
    setImporting(true);
    try {
      const r = await api.post<ImportAnswer>('/vendors/import', importForm(file, invalid ? { skip_invalid: '1' } : {}), MULTIPART);
      const n = r.data?.summary?.imported ?? valid;
      toast.success(`${plural(n, 'supplier')} imported`, r.data?.message ?? 'They start as Non Compliant until KYC is completed.');
      onImported?.();
      onClose();
    } catch (e) {
      const a = importAnswer(e);
      if (a?.errors?.length) setRows(prev => (prev ? withServerErrors(prev, a) : prev));
      toast.error('Import failed', a?.message ?? 'Please try again.');
    } finally {
      setImporting(false);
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
    : serverChecking ? { cls: ' ibp-st--cur', txt: 'Checking with the server…' }
    : fileErr ? { cls: ' ibp-st--bad', txt: 'File not accepted' }
    : rows ? { cls: !valid ? ' ibp-st--bad' : invalid ? ' ibp-st--warn' : ' ibp-st--ok', txt: `${valid} ready${invalid ? ` · ${invalid} skipped` : ''}` }
    : { cls: '', txt: 'Awaiting file' };
  const fileLine = checking ? 'checking every row…' : serverChecking ? 'checking with the server…' : fileErr || (rows ? `${plural(rows.length, 'supplier row')} read` : '');
  /* Built only when the rows change: a 500-row table rebuilt on every state change (Import → Importing…)
     held the button for seconds. The same element on a re-render lets React skip it. */
  const reviewTable = useMemo(() => (rows && rows.length > 0 ? (
    <div className="ibp-tw ibp-tw--wide">
      <table className="ibp-rtbl ibp-rtbl--wide" style={{ width: SR_W + reviewCols.reduce((t, c) => t + colPx(c), 0) + STATUS_W }}>
        <colgroup>
          <col style={{ width: SR_W }} />
          {reviewCols.map(c => <col key={c.k} style={{ width: colPx(c) }} />)}
          <col style={{ width: STATUS_W }} />
        </colgroup>
        <thead>
          <tr>
            <th className="c">Sr. No</th>
            {reviewCols.map(c => <th key={c.k} className={LEFT.has(c.k) ? undefined : 'c'}>{c.h}{c.req && <i className="ibp-star">*</i>}</th>)}
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => (
            <tr key={r.line} className={r.issues.length ? 'is-bad' : undefined}>
              <td className="c"><span className="ibp-sr" title={`Excel row ${r.line}`}>{idx + 1}</span></td>
              {reviewCols.map(c => <td key={c.k} className={LEFT.has(c.k) ? undefined : 'c'}>{reviewCell(c.k, r.v[c.k])}</td>)}
              <td><ImportIssues issues={r.issues} row={idx + 1} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : undefined), [rows, reviewCols]);
  const preview = useMemo(
    () => <TemplatePreview key={scope} cols={cols} lists={lists} sample={sample} sections={SUPPLIER_SECTIONS} sheet="Suppliers" />,
    [scope, cols, lists, sample],
  );
  const errorReport = () => { if (rows) saveBlob(supplierErrorCsv(rows, cols), 'Supplier_Import_Errors.csv'); };

  return (
    <ImportBulkPopup
      title="Import Bulk Suppliers"
      sub="Onboard many Domestic or International suppliers at once — KYC documents and product / service mapping are completed after import from Edit Supplier."
      noun="supplier"
      onClose={onClose}
      locked={downloading || importing}
      top={(
        <ImportScope label="Supplier scope" value={scope} onChange={switchScope} locked={scopeLocked}
          options={SCOPES.map(o => ({ key: o.k, title: o.t, sub: o.s, icon: o.ico }))} />
      )}
      step1Title={`Step 1 · Download ${LABEL[scope]} Template`}
      step1Sub="Download the template, fill one supplier per row following the columns below, then upload it in Step 2"
      downloaded={downloaded}
      downloading={downloading}
      onDownload={download}
      preview={preview}
      step2Sub="Upload the filled template · every row is checked with the same rules as the Add Supplier form and rows with errors are skipped"
      dropWhat={`the filled ${LABEL[scope]} template`}
      file={file}
      fileErr={fileErr}
      busy={checking || serverChecking}
      fileLine={fileLine}
      status={status}
      checked={!!rows}
      valid={valid}
      invalid={invalid}
      onPick={pick}
      onClear={clear}
      onErrorReport={errorReport}
      table={reviewTable}
      onImport={() => { void runImport(); }}
      importing={importing}
      importDisabled={!rows || !valid || checking || serverChecking || importing}
      importTitle={!rows ? 'Upload the filled template first' : !valid ? 'No valid rows to import'
        : invalid ? `Imports the ${plural(valid, 'valid row')}; ${plural(invalid, 'row')} with errors ${invalid === 1 ? 'is' : 'are'} skipped` : undefined}
    />
  );
}
