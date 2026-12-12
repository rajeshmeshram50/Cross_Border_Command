import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import { saveBlob, type ImportCol } from '../../../p2p/p2p-master-management/product-management/importTemplate';
import { TemplatePreview } from '../../../p2p/p2p-master-management/product-management/importPreview';
import {
  SECN, TEMPLATE_FILE, buildLists, partyCols, partySample, readPartySheet, withServerErrors,
  type CCol, type CLists, type CSection, type CheckedRow, type CustomerScope, type Party,
} from './customerImportTemplate';
import { loadPartyBundle } from '../PartyListKit';
import ImportBulkPopup, { ImportIssues, ImportScope, ImportTag, ImportTags, importFileProblem, plural } from '../../../p2p/p2p-master-management/product-management/ImportBulkPopup';
import './ImportBulkCustomers.css';

/* Import Bulk Customers / Consignees on the shared Import Bulk popup. Each scope (Domestic / International)
   has its own server template and check; upload runs a dry run first, then imports (skip_invalid). */

const HOME = '<path d="M3 9l9-6 9 6v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><polyline points="9 22 9 12 15 12 15 22"/>';
const GLOBE = '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>';

const SEC_ICO: Record<CSection, string> = {
  Core: '<path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/>',
  Address: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  Contact: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
};
const SCOPES: Array<[CustomerScope, string, string, string]> = [
  ['domestic', 'Domestic', HOME, 'Country India · GST · PIN Code'],
  ['international', 'International', GLOBE, 'Other country · ZIP Code'],
];

/** Per-party words, API base and texts. */
const PARTY: Record<Party, { base: string; Noun: string; sheet: string; sub: string; after: string; form: string }> = {
  customer: {
    base: '/customers', Noun: 'Customer', sheet: 'Customers', form: 'Add Customer', after: 'Complete KYC from Edit Customer.',
    sub: 'Onboard many Domestic or International customers at once — KYC documents, more addresses and consignee mapping are completed after import from Edit Customer.',
  },
  consignee: {
    base: '/consignees', Noun: 'Consignee', sheet: 'Consignees', form: 'Add Consignee', after: 'Complete KYC from Edit Consignee.',
    sub: 'Onboard many Domestic or International consignees at once, each linked to its customer codes — KYC documents and more addresses are completed after import from Edit Consignee.',
  },
};

/** Left-aligned (free text) columns; the rest are centred. */
const LEFT = new Set(['customer_codes', 'company_name', 'legal_name', 'address_line', 'website', 'cp_email', 'cp_name', 'cp_designation', 'city', 'state']);
const leftCol = (c: ImportCol) => LEFT.has(c.k);
/** List values shown per column in the Instructions tab (Country is long: the template has them all). */
const LIST_SHOWN = 14;
/* The api client's default JSON header turns a FormData into JSON and drops the file: every import post is multipart. */
const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };

/* POST /customers/import answer: dry run, import, or 422 with the row errors (a list) or a file error. */
type RowError = { row: number; name?: string; messages?: string[] };
type ImportAnswer = {
  message?: string;
  summary?: { rows?: number; valid_records?: number; invalid_records?: number; invalid_rows?: number; imported?: number };
  errors?: RowError[] | { file?: string[] };
};
const importAnswer = (e: unknown): ImportAnswer | undefined => (e as { response?: { data?: ImportAnswer } })?.response?.data;
const rowErrors = (a?: ImportAnswer): RowError[] => (Array.isArray(a?.errors) ? a.errors : []);
const fileError = (a?: ImportAnswer): string => (a?.errors && !Array.isArray(a.errors) ? a.errors.file?.[0] ?? '' : '');

const colWidth = (c: ImportCol) => Math.max(130, Math.min(280, c.w * 7.4));
const colPx = (c: CCol) => Math.max(110, Math.round(c.w * 7), Math.round(c.h.length * 7.6 + (c.req ? 12 : 0) + 30));

const textTip = (s: string, bold?: boolean) => (
  <Tooltip label={s} maxWidth={420}>
    {bold ? <b className="ibp-cell">{s}</b> : <span className="ibp-cell">{s}</span>}
  </Tooltip>
);

function reviewCell(k: string, val: string | undefined) {
  const s = String(val ?? '').trim();
  if (!s) return '—';
  switch (k) {
    case 'company_name': return textTip(s, true);
    case 'customer_codes': return <ImportTags values={s.split(/\s*,\s*/).filter(Boolean)} />;
    case 'type': return <ImportTags values={[s]} />;
    case 'segment': return <ImportTags values={s.split(/\s*,\s*/).filter(Boolean)} />;
    case 'classification': return <ImportTag tone={/watch|black|hold/i.test(s) ? 'amber' : 'grey'}>{s}</ImportTag>;
    case 'risk_level': return <ImportTag tone={/high|critical/i.test(s) ? 'amber' : 'grey'}>{s}</ImportTag>;
    case 'gst_number': case 'pin': return <ImportTag>{s}</ImportTag>;
    case 'cp_whatsapp': return /^y/i.test(s) ? <ImportTag tone="cyan">Yes</ImportTag> : <ImportTag>No</ImportTag>;
    default: return textTip(s);
  }
}

/** Step 1 preview: the shared template preview with this party's sheet, sections and example row. */
function PartyTemplatePreview({ party, scope, cols, lists }: { party: Party; scope: CustomerScope; cols: CCol[]; lists: CLists }) {
  /* A sample value not in the user's own masters falls back to the list's first entry. */
  const row = useMemo(() => {
    const out = { ...partySample(party, scope) };
    cols.forEach(c => {
      if (!c.l) return;
      const list = c.l === 'country' && scope === 'international' ? lists.country.filter(x => !/^india$/i.test(x)) : lists[c.l];
      if (!list.some(x => x.toLowerCase() === (out[c.k] ?? '').toLowerCase())) out[c.k] = list[0] ?? '';
    });
    return out;
  }, [party, scope, cols, lists]);
  const sections = useMemo(
    () => Object.fromEntries((Object.keys(SEC_ICO) as CSection[]).map(k => [k, { name: SECN[party][k], icon: SEC_ICO[k] }])),
    [party],
  );
  return (
    <TemplatePreview cols={cols} lists={lists} sample={row} sections={sections} sheet={PARTY[party].sheet}
      left={leftCol} width={colWidth} listShown={LIST_SHOWN} />
  );
}

type Props = {
  open: boolean;
  /** Customer (default) or Consignee: picks the server's template, the columns and the texts. */
  party?: Party;
  onClose: () => void;
  /** Scope the popup opens on (the page's current Domestic / International tab): picks the example row. */
  initialScope?: CustomerScope;
  onImported?: () => void;
};

export default function ImportBulkCustomers({ open, party = 'customer', onClose, initialScope = 'domestic', onImported }: Props) {
  if (!open) return null;
  return <ImportBulkCustomersPopup party={party} onClose={onClose} initialScope={initialScope} onImported={onImported} />;
}

function ImportBulkCustomersPopup({ party, onClose, initialScope, onImported }: Omit<Props, 'open'> & { party: Party; initialScope: CustomerScope }) {
  const toast = useToast();
  const W = PARTY[party];
  const [scope, setScope] = useState<CustomerScope>(initialScope);
  // Each scope's template drops the other side's tax column (Domestic: no TIN, International: no GST).
  const cols = useMemo(() => partyCols(party).filter(c => c.k !== (scope === 'domestic' ? 'tin' : 'gst_number')), [party, scope]);
  // The template's lists come from the customer masters (the shared 5-min bundle cache).
  const [lists, setLists] = useState<CLists>(() => buildLists({}));
  useEffect(() => {
    let live = true;
    loadPartyBundle().then(b => { if (live) setLists(buildLists(b)); });
    return () => { live = false; };
  }, []);

  const [downloaded, setDownloaded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState('');
  const [phase, setPhase] = useState<'idle' | 'checking' | 'checked' | 'importing'>('idle');
  const [rows, setRows] = useState<CheckedRow[] | null>(null);
  const reqRef = useRef(0);

  const locked = downloading || reporting || phase === 'importing';
  // The file is still being checked too: the scope stays put.
  const scopeLocked = locked || phase === 'checking';

  const clear = () => { reqRef.current++; setFile(null); setFileErr(''); setRows(null); setPhase('idle'); };

  // Each scope has its own template and check, so a picked file is dropped when the scope changes.
  const switchScope = (sc: CustomerScope) => {
    if (sc === scope || scopeLocked) return;
    if (file) clear();
    setScope(sc);
  };

  const download = async () => {
    setDownloading(true);
    try {
      /* The server's own template (its columns, dropdowns and instructions): the one its import reads. */
      const r = await api.get<Blob>(`${W.base}/import/template`, { params: { scope }, responseType: 'blob' });
      saveBlob(r.data, TEMPLATE_FILE[party].replace('_Import_', `_${scope === 'domestic' ? 'Domestic' : 'International'}_Import_`));
      setDownloaded(true);
      toast.success('Template downloaded', `${scope === 'domestic' ? 'Domestic' : 'International'} ${W.Noun} template · ${cols.length} columns`);
    } catch {
      toast.error('Template not downloaded', 'Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  /* The file as the server takes it: multipart file (+ dry_run / skip_invalid). */
  const importForm = (f: File, extra: Record<string, string>) => {
    const fd = new FormData();
    fd.append('file', f);
    fd.append('scope', scope);
    Object.entries(extra).forEach(([k, val]) => fd.append(k, val));
    return fd;
  };

  /** Reads rows for the review table, then the server dry-runs them; a newer pick or Remove cancels it. */
  const check = async (f: File) => {
    const req = ++reqRef.current;
    setPhase('checking'); setRows(null); setFileErr('');
    let read: CheckedRow[];
    try {
      read = await readPartySheet(f, party);
    } catch (e) {
      if (req !== reqRef.current) return;
      setFileErr(e instanceof Error && e.message ? e.message : 'The file could not be read.');
      setPhase('idle');
      return;
    }
    try {
      const r = await api.post<ImportAnswer>(`${W.base}/import`, importForm(f, { dry_run: '1' }), MULTIPART);
      if (req !== reqRef.current) return;
      setRows(withServerErrors(read, rowErrors(r.data), party));
      setPhase('checked');
    } catch (e) {
      if (req !== reqRef.current) return;
      const a = importAnswer(e);
      setFileErr(fileError(a) || a?.message || 'The server could not check this file. Please try again.');
      setPhase('idle');
    }
  };

  const pick = (f: File) => {
    reqRef.current++;
    setFile(f); setRows(null);
    const problem = importFileProblem(f);
    if (problem) { setFileErr(problem); setPhase('idle'); return; }
    void check(f);
  };

  const valid = rows?.filter(r => !r.issues.length).length ?? 0;
  const invalid = (rows?.length ?? 0) - valid;

  /** Error report: Row, every column as read, and the errors — rows with errors only. */
  const errorReport = async () => {
    if (!rows || reporting) return;
    setReporting(true);
    const started = Date.now();
    try {
      await new Promise(r => setTimeout(r, 0));
      const q = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const lines = [['Row', ...cols.map(c => c.h), 'Errors'].map(q).join(',')];
      rows.filter(r => r.issues.length).forEach(r => lines.push([r.line, ...cols.map(c => r.v[c.k]), r.issues.join('; ')].map(q).join(',')));
      saveBlob(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' }), `${W.Noun}_Import_Errors.csv`);
    } catch {
      toast.error('Error report not downloaded', 'Please try again.');
    } finally {
      const left = 500 - (Date.now() - started);
      if (left > 0) await new Promise(r => setTimeout(r, left));
      setReporting(false);
    }
  };

  /** Imports the file: every record, or only the valid ones when some rows have errors (skip_invalid). */
  const importNow = async () => {
    if (!file || !rows || !valid) return;
    setPhase('importing');
    try {
      const r = await api.post<ImportAnswer>(`${W.base}/import`, importForm(file, invalid ? { skip_invalid: '1' } : {}), MULTIPART);
      const n = r.data?.summary?.imported ?? 0;
      toast.success(`${plural(n, party)} imported`, r.data?.message ?? W.after);
      onImported?.();
      onClose();
    } catch (e) {
      const a = importAnswer(e);
      if (rowErrors(a).length) setRows(prev => (prev ? withServerErrors(prev, rowErrors(a), party) : prev));
      setPhase('checked');
      toast.error('Nothing imported', fileError(a) || a?.message || 'Please try again.');
    }
  };

  const status = phase === 'checking' ? { cls: ' ibp-st--cur', txt: 'Checking with the server…' }
    : phase === 'importing' ? { cls: ' ibp-st--cur', txt: 'Importing…' }
    : fileErr ? { cls: ' ibp-st--bad', txt: 'File not accepted' }
    : rows ? { cls: !valid ? ' ibp-st--bad' : invalid ? ' ibp-st--warn' : ' ibp-st--ok', txt: `${valid} ready${invalid ? ` · ${invalid} skipped` : ''}` }
    : { cls: '', txt: 'Awaiting file' };
  const fileLine = phase === 'checking' ? 'checking every row…'
    : fileErr ? fileErr
    : rows ? `${plural(rows.length, `${party} row`)} read`
    : '';
  const busy = phase === 'checking' || phase === 'importing';
  const reviewWidth = 64 + cols.reduce((t, c) => t + colPx(c), 0) + 320;
  /* Built only when the rows change: a 500-row table rebuilt on every state change (Import → Importing…)
     held the button for seconds. The same element on a re-render lets React skip it. */
  const reviewTable = useMemo(() => (rows && rows.length > 0 ? (
    <div className="ibp-tw ibp-tw--wide">
      <table className="ibp-rtbl ibp-rtbl--wide" style={{ width: reviewWidth }}>
        <colgroup>
          <col style={{ width: 64 }} />
          {cols.map(c => <col key={c.k} style={{ width: colPx(c) }} />)}
          <col style={{ width: 320 }} />
        </colgroup>
        <thead>
          <tr>
            <th className="c">Sr. No</th>
            {cols.map(c => <th key={c.k} className={LEFT.has(c.k) ? undefined : 'c'}>{c.h}{c.req && <i className="ibp-star">*</i>}</th>)}
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => (
            <tr key={r.line} className={r.issues.length ? 'is-bad' : undefined}>
              <td className="c"><span className="ibp-sr" title={`Row ${r.line} of the file (blank rows not counted)`}>{idx + 1}</span></td>
              {cols.map(c => <td key={c.k} className={LEFT.has(c.k) ? undefined : 'c'}>{reviewCell(c.k, r.v[c.k])}</td>)}
              <td><ImportIssues issues={r.issues} row={idx + 1} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : undefined), [rows, cols, reviewWidth]);
  const preview = useMemo(
    () => <PartyTemplatePreview key={`${party}-${scope}`} party={party} scope={scope} cols={cols} lists={lists} />,
    [party, scope, cols, lists],
  );

  return (
    <ImportBulkPopup
      className="ibc-ov"
      title={`Import Bulk ${W.sheet}`}
      sub={W.sub}
      noun={party}
      onClose={onClose}
      locked={locked}
      top={(
        <ImportScope label={`${W.Noun} type`} value={scope} onChange={switchScope} locked={scopeLocked}
          options={SCOPES.map(([k, lbl, ico, sub]) => ({ key: k, title: `${lbl} ${W.Noun}`, sub, icon: ico }))} />
      )}
      step1Title={`Step 1 · Download ${W.Noun} Template`}
      step1Sub={`Download the template, fill one ${party} per row following the columns below, then upload it in Step 2`}
      downloaded={downloaded}
      downloading={downloading}
      onDownload={download}
      preview={preview}
      step2Sub={`Upload the filled template · every row is checked with the same rules as the ${W.form} form and rows with errors are skipped`}
      dropWhat={`the filled ${W.Noun} template`}
      file={file}
      fileErr={fileErr}
      busy={busy}
      fileLine={fileLine}
      status={status}
      checked={!!rows}
      valid={valid}
      invalid={invalid}
      onPick={pick}
      onClear={clear}
      onErrorReport={() => { void errorReport(); }}
      reporting={reporting}
      table={reviewTable}
      onImport={() => { void importNow(); }}
      importing={phase === 'importing'}
      importDisabled={!valid || busy || locked || !!fileErr}
    />
  );
}
