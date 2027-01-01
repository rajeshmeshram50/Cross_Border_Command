/* Import Bulk Suppliers popup: pick Domestic / International, download the template, upload, review, import.
   Columns live in supplierImportTemplate.ts, row checks in supplierImportCheck.ts; the popup frame is Product's ImportBulkPopup. */
import { useEffect, useMemo, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { saveBlob } from '../../../../utils/downloadFile';
import { TemplatePreview } from '../import-kit/importPreview';
import ImportBulkPopup, { ImportReviewTable, ImportScope, ImportTag, ImportTags } from '../import-kit/ImportBulkPopup';
import { importErrorCsv, useImportFlow } from '../import-kit/useImportFlow';
import { readVendorMasterBundle, writeVendorMasterBundle } from './vendorBundleCache';
import { checkSupplierRows, readSupplierSheet, withoutSupplierRows, type CheckedRow } from './supplierImportCheck';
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


const LEFT = new Set(['name', 'legal', 'web', 'addr', 'state', 'city', 'map', 'cname', 'desig', 'email', 'bank', 'branch', 'baddr']);
const TAGGED = new Set(['gst', 'tin', 'phone', 'acc', 'ifsc', 'swift']);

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
/* The bundle also sends inactive rows (status 'inactive', listed greyed out in the Add form); an import uses active ones only. */
const activeRows = <T,>(rows?: T[]): T[] => (rows ?? []).filter(r => String((r as { status?: string | null }).status ?? '').trim().toLowerCase() !== 'inactive');
const masterNames = (b: Bundle | null): SupplierMasterNames => ({
  segments: activeRows(b?.segments).map(s => (s.name || s.title || '').trim()).filter(Boolean),
  countries: activeRows(b?.countries).map(c => c.name),
  types: names(activeRows(b?.vendor_types)), risks: names(activeRows(b?.risk_levels)), behaviours: names(activeRows(b?.vendor_behaviour)),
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
  const [rows, setRows] = useState<CheckedRow[] | null>(null);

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

  const valid = rows ? rows.filter(r => !r.issues.length).length : 0;
  const flow = useImportFlow({
    noun: 'supplier',
    counts: rows && { total: rows.length, valid, invalid: rows.length - valid },
    downloadTemplate: async () => {
      /* The server's own template (its columns, dropdowns and instructions) - the one its import reads. */
      const blob = await api.get<Blob>('/vendors/import/template', { params: { scope }, responseType: 'blob' })
        .then(r => r.data)
        .catch(() => buildSupplierTemplate(scope, cols, lists));
      saveBlob(blob, `Supplier_Bulk_Import_${LABEL[scope]}.xlsx`);
      return `${LABEL[scope]} supplier template · ${cols.length} columns`;
    },
    /* Every row is checked in the browser, then by the server's own rules in a dry run
       (unique GST / name / email, master lists, wrong template for the tab). */
    check: async (f, ctx) => {
      const res = checkSupplierRows(await readSupplierSheet(f), scope, cols, lists);
      if (!ctx.isCurrent()) return;
      if (res.fileError) throw new Error(res.fileError);
      setRows(res.rows);
      ctx.serverStage();
      try {
        const r = await api.post<ImportAnswer>('/vendors/import', importForm(f, { dry_run: '1' }), MULTIPART);
        if (ctx.isCurrent()) setRows(withServerErrors(res.rows, r.data));
      } catch (e) {
        if (!ctx.isCurrent()) return;
        const a = importAnswer(e);
        if (a?.errors?.length) setRows(withServerErrors(res.rows, a));
        else if (a?.message) throw new Error(a.message);
        else toast.warning('Server check not done', 'The rows were checked here; the server checks them again on Import.');
      }
    },
    resetRows: () => setRows(null),
    runImport: async (f, skipInvalid) => {
      const drop = new Set((rows ?? []).filter(r => r.issues.length).map(r => r.line));
      const file = drop.size ? await withoutSupplierRows(f, drop) : f;
      const r = await api.post<ImportAnswer>('/vendors/import', importForm(file, skipInvalid ? { skip_invalid: '1' } : {}), MULTIPART);
      return { imported: r.data?.summary?.imported, message: r.data?.message };
    },
    importFailed: e => {
      const a = importAnswer(e);
      if (a?.errors?.length) setRows(prev => (prev ? withServerErrors(prev, a) : prev));
      return { message: a?.message };
    },
    importedNote: 'They start as Non Compliant until KYC is completed.',
    errorReport: () => ({ blob: importErrorCsv(rows ?? [], cols), name: 'Supplier_Import_Errors.csv' }),
    onImported,
    onClose,
  });

  // A file filled for one scope does not fit the other: switching starts Step 1 and Step 2 again.
  const switchScope = (k: SupplierImportScope) => {
    if (k === scope || flow.scopeLocked) return;
    setScope(k);
    flow.restart();
  };

  /* Built only when the rows change: a 500-row table rebuilt on every state change (Import → Importing…)
     held the button for seconds. The same element on a re-render lets React skip it. */
  const reviewTable = useMemo(() => (rows && rows.length > 0 ? (
    <ImportReviewTable rows={rows} cols={reviewCols} leftCols={LEFT} rowKey={r => r.line} srHint={r => `Excel row ${r.line}`}
      cell={(r, k) => reviewCell(k, r.v[k])} />
  ) : undefined), [rows, reviewCols]);
  const preview = useMemo(
    () => <TemplatePreview key={scope} cols={cols} lists={lists} sample={sample} sections={SUPPLIER_SECTIONS} sheet="Suppliers" />,
    [scope, cols, lists, sample],
  );

  return (
    <ImportBulkPopup
      {...flow.popup}
      title="Import Bulk Suppliers"
      sub="Onboard many Domestic or International suppliers at once — KYC documents and product / service mapping are completed after import from Edit Supplier."
      noun="supplier"
      top={(
        <ImportScope label="Supplier scope" value={scope} onChange={switchScope} locked={flow.scopeLocked}
          options={SCOPES.map(o => ({ key: o.k, title: o.t, sub: o.s, icon: o.ico }))} />
      )}
      step1Title={`Step 1 · Download ${LABEL[scope]} Template`}
      step1Sub="Download the template, fill one supplier per row following the columns below, then upload it in Step 2"
      preview={preview}
      step2Sub="Upload the filled template · every row is checked with the same rules as the Add Supplier form and rows with errors are skipped"
      dropWhat={`the filled ${LABEL[scope]} template`}
      table={reviewTable}
    />
  );
}
