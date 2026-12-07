import { useMemo, useRef, useState } from 'react';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import { colL, saveBlob } from '../../../p2p/p2p-master-management/product-management/importTemplate';
import {
  SAMPLE, SECN, buildCols, buildLists, buildTemplate, readCustomerSheet, scopeName, templateFileName, validateRows,
  type CCol, type CSection, type CheckedRow, type CustomerScope,
} from './customerImportTemplate';
import ImportBulkPopup, { ImportIssues, importFileProblem, plural } from '../../../p2p/p2p-master-management/product-management/ImportBulkPopup';
import './ImportBulkCustomers.css';

/* Import Bulk Customers (prototype "cbi") — the shared Import Bulk popup (ImportBulkPopup, the same as
   Products and Suppliers); only the scope choice, the template preview and the review cells are its own.
   Domestic / International switch → Step 1: template preview (Customers / Instructions) + Download
   Template (built in the browser) → Step 2: upload, every row checked in the browser with the Add
   Customer rules, review table + error report → Import. There is no import API yet: see saveImport(). */

const Svg = ({ d, size = 14, w = 2.2 }: { d: string; size?: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w}
    strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: d }} />
);
const INFO = '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>';
const CHECK = '<polyline points="20 6 9 17 4 12"/>';
const GRID = '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="9" x2="9" y2="21"/>';
const DOC = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>';
const HOME = '<path d="M3 9l9-6 9 6v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><polyline points="9 22 9 12 15 12 15 22"/>';
const GLOBE = '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>';

const SEC_ICO: Record<CSection, string> = {
  Core: '<path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/>',
  Address: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  Contact: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  Bank: '<line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/><line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/><line x1="18" y1="18" x2="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
};
const SCOPES: Array<[CustomerScope, string, string, string]> = [
  ['domestic', 'Domestic Customer', HOME, 'GST · PIN Code · IFSC'],
  ['international', 'International Customer', GLOBE, 'TIN · Country · ZIP · SWIFT'],
];

/** Left-aligned (free text) columns; the rest are centred (prototype LEFT). */
const LEFT = new Set(['name', 'legal', 'addr', 'baddr', 'web', 'email', 'cname', 'desig', 'bank', 'branch', 'city', 'state']);

function colType(c: CCol): [string, 't' | 'l' | 'c'] {
  if (c.l) return ['List', 'l'];
  if (c.t === 'code') return ['Code', 'c'];
  if (c.t === 'email') return ['Email', 'c'];
  if (c.t === 'url') return ['URL', 'c'];
  return ['Text', 't'];
}
const colWidth = (c: CCol) => Math.max(130, Math.min(280, c.w * 7.4));
const colPx = (c: CCol) => Math.max(110, Math.round(c.w * 7), Math.round(c.h.length * 7.6 + (c.req ? 12 : 0) + 30));

const textTip = (s: string, bold?: boolean) => (
  <Tooltip label={s} maxWidth={420}>
    {bold ? <b className="ibp-cell">{s}</b> : <span className="ibp-cell">{s}</span>}
  </Tooltip>
);
/** First value as a tag + "+N" with the rest on hover (prototype review table). */
const tags = (a: string[]) => (a.length
  ? <div className="ibc-tags"><span className="ibp-tag ibp-tag--c">{a[0]}</span>{a.length > 1 && <span className="ibp-tag" title={a.slice(1).join(', ')}>+{a.length - 1}</span>}</div>
  : '—');

function reviewCell(k: string, val: string | undefined) {
  const s = String(val ?? '').trim();
  if (!s) return '—';
  switch (k) {
    case 'name': return textTip(s, true);
    case 'category': return tags([s]);
    case 'segment': return tags(s.split(/\s*,\s*/).filter(Boolean));
    case 'flags': return <span className={`ibp-tag${/watch|black|hold/i.test(s) ? ' ibp-tag--w' : ''}`}>{s}</span>;
    case 'risk': return <span className={`ibp-tag${/high/i.test(s) ? ' ibp-tag--w' : ''}`}>{s}</span>;
    case 'gst': case 'tin': case 'zip': case 'ifsc': case 'swift': return <span className="ibp-tag">{s}</span>;
    case 'wa': return /^y/i.test(s) ? <span className="ibp-tag ibp-tag--c">Yes</span> : <span className="ibp-tag">No</span>;
    default: return textTip(s);
  }
}

/** Step 1 preview: the Customers sheet (section bands, header, one example row) and the Instructions sheet. */
function TemplatePreview({ scope, cols, lists }: { scope: CustomerScope; cols: CCol[]; lists: ReturnType<typeof buildLists> }) {
  const [tab, setTab] = useState<'customers' | 'ins'>('customers');
  const row = SAMPLE[scope];
  const hint = tab === 'customers'
    ? `Scroll sideways to see all ${cols.length} columns · 1 example record`
    : 'What each column means, whether it is required and the values it accepts';

  const bands = useMemo(() => {
    const out: Array<{ s: CSection; n: number }> = [];
    cols.forEach((c, i) => { if (i && cols[i - 1].s === c.s) out[out.length - 1].n++; else out.push({ s: c.s, n: 1 }); });
    return out;
  }, [cols]);

  return (
    <>
      <div className="ibp-tabsrow">
        <div className="ibp-tabs" role="tablist">
          {([['customers', GRID, 'Customers'], ['ins', DOC, 'Instructions']] as const).map(([k, ico, lbl]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={`ibp-tab${tab === k ? ' is-on' : ''}`} onClick={() => setTab(k)}>
              <span className="ibp-tab__ico"><Svg d={ico} size={12} /></span>{lbl}<span className="ibp-tab__n">{cols.length}</span>
            </button>
          ))}
        </div>
        <span className="ibp-hint"><Svg d={INFO} size={12} /><span>{hint}</span></span>
      </div>

      <div className="ibp-pv">
        {tab === 'customers' ? (
          <div className="ibp-scroll">
            <table className="ibp-tbl">
              <colgroup>{cols.map(c => <col key={c.k} style={{ width: colWidth(c) }} />)}</colgroup>
              <thead>
                <tr className="ibp-band">
                  {bands.map((b, i) => (
                    <th key={i} colSpan={b.n}><span><Svg d={SEC_ICO[b.s]} size={12} />{SECN[b.s]}<em>{b.n}</em></span></th>
                  ))}
                </tr>
                <tr className="ibp-hdr">
                  {cols.map((c, i) => {
                    const [t, m] = colType(c);
                    return (
                      <th key={c.k} title={c.n}>
                        <div className="ibp-h"><b className="ibp-l">{colL(i)}</b><span>{c.h}{c.req && <i>*</i>}</span><em className={`ibp-ty ibp-ty--${m}`}>{t}</em></div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                <tr className="ibp-row">
                  {cols.map(c => {
                    const v = row[c.k] ?? '';
                    const body = c.t === 'code' && v
                      ? <span className="ibp-code">{v}</span>
                      : <span className="ibp-v">{v || <i>—</i>}</span>;
                    return <td key={c.k} className={LEFT.has(c.k) ? undefined : 'c'}>{body}</td>;
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ibp-scroll ibp-scroll--v">
            <table className="ibp-itbl">
              <colgroup><col style={{ width: 72 }} /><col style={{ width: 250 }} /><col style={{ width: 200 }} /><col style={{ width: 120 }} /><col /><col style={{ width: 300 }} /></colgroup>
              <thead><tr><th className="ibp-rn">Sr. No</th><th>Column</th><th>Form Section</th><th className="c">Required</th><th>Allowed Values / Format</th><th>Notes</th></tr></thead>
              <tbody>
                {cols.map((c, i) => {
                  const cond = !c.req && /Required when/.test(c.n);
                  return (
                    <tr key={c.k}>
                      <td className="ibp-rn">{i + 1}</td>
                      <td><b>{c.h}</b>{c.req && <i className="ibp-star">*</i>}</td>
                      <td><span className="ibp-secchip">{SECN[c.s]}</span></td>
                      <td className="c"><span className={`ibp-req ibp-req--${c.req ? 'y' : cond ? 'c' : 'n'}`}>{c.req ? 'Required' : cond ? 'Conditional' : 'Optional'}</span></td>
                      <td>
                        <div className="ibp-vals">
                          {c.l
                            ? <>
                                {lists[c.l].map(v => <span key={v} className="ibp-chip2" title={v}>{v}</span>)}
                                {c.multi && <span className="ibp-fmt">· comma-separated for more than one</span>}
                              </>
                            : <span className="ibp-fmt">{c.fmt || 'Free text'}</span>}
                        </div>
                      </td>
                      <td className="ibp-note">{c.n}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

/* ══ Import call site ══
   There is no customer import endpoint yet, so nothing is saved. When the API exists, post the valid
   rows here (e.g. api.post('/customers/import', { scope, rows: valid.map(r => r.v) })), return the
   number saved, and let importNow() call onImported(). Returning null means "not connected". */
async function saveImport(_scope: CustomerScope, _valid: CheckedRow[]): Promise<number | null> {
  return null;
}

type Props = {
  open: boolean;
  onClose: () => void;
  /** Company names already in Customer Management (duplicate check). */
  existingNames?: string[];
  /** Segment names for the template list / validation; the prototype's list when empty. */
  segments?: string[];
  /** Scope the popup opens on (the page's current Domestic / International tab). */
  initialScope?: CustomerScope;
  onImported?: () => void;
};

export default function ImportBulkCustomers({ open, onClose, existingNames, segments, initialScope = 'domestic', onImported }: Props) {
  if (!open) return null;
  return <ImportBulkCustomersPopup onClose={onClose} existingNames={existingNames} segments={segments} initialScope={initialScope} onImported={onImported} />;
}

function ImportBulkCustomersPopup({ onClose, existingNames, segments, initialScope, onImported }: Omit<Props, 'open'> & { initialScope: CustomerScope }) {
  const toast = useToast();
  const [scope, setScope] = useState<CustomerScope>(initialScope);
  const cols = useMemo(() => buildCols(scope), [scope]);
  const lists = useMemo(() => buildLists(scope, segments), [scope, segments]);

  const [downloaded, setDownloaded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState('');
  const [phase, setPhase] = useState<'idle' | 'checking' | 'checked' | 'importing'>('idle');
  const [rows, setRows] = useState<CheckedRow[] | null>(null);
  const reqRef = useRef(0);

  const locked = downloading || reporting || phase === 'importing';

  const clear = () => { reqRef.current++; setFile(null); setFileErr(''); setRows(null); setPhase('idle'); };

  // Switching Domestic / International changes the columns: the chosen file is dropped (prototype).
  const switchScope = (sc: CustomerScope) => {
    if (sc === scope || locked) return;
    clear();
    setScope(sc);
  };

  const download = async () => {
    setDownloading(true);
    try {
      await new Promise(r => setTimeout(r, 0)); // let the button state paint first
      saveBlob(buildTemplate(scope, cols, lists), templateFileName(scope));
      setDownloaded(true);
      toast.success('Template downloaded', `${scopeName(scope)} customer template · ${cols.length} columns`);
    } catch {
      toast.error('Template not downloaded', 'Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  /** Reads the file and checks every row in the browser; nothing is saved. */
  const check = async (f: File) => {
    const req = ++reqRef.current;
    setPhase('checking'); setRows(null); setFileErr('');
    try {
      const data = await readCustomerSheet(f);
      if (req !== reqRef.current) return;
      const res = validateRows(data, scope, cols, lists, existingNames);
      if (res.errs.length) { setFileErr(res.errs.join(' ')); setPhase('idle'); return; }
      setRows(res.rows);
      setPhase('checked');
    } catch (e) {
      if (req !== reqRef.current) return;
      setFileErr(e instanceof Error && e.message ? e.message : 'The file could not be read.');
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
      saveBlob(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' }), 'Customer_Import_Errors.csv');
    } catch {
      toast.error('Error report not downloaded', 'Please try again.');
    } finally {
      const left = 500 - (Date.now() - started);
      if (left > 0) await new Promise(r => setTimeout(r, left));
      setReporting(false);
    }
  };

  const importNow = async () => {
    if (!rows || !valid) return;
    setPhase('importing');
    const ok = rows.filter(r => !r.issues.length);
    try {
      const saved = await saveImport(scope, ok);
      if (saved == null) {
        toast.success('Import Bulk Customers', `${plural(ok.length, 'customer')} validated — saving will be enabled once the import API is available.`);
      } else {
        toast.success(`${plural(saved, `${scope} customer`)} imported`, 'Complete KYC from Edit Customer.');
        onImported?.();
      }
      onClose();
    } catch {
      setPhase('checked');
      toast.error('Nothing imported', 'Please try again.');
    }
  };

  const status = phase === 'checking' ? { cls: ' ibp-st--cur', txt: 'Reading file…' }
    : phase === 'importing' ? { cls: ' ibp-st--cur', txt: 'Importing…' }
    : fileErr ? { cls: ' ibp-st--bad', txt: 'File not accepted' }
    : rows ? { cls: !valid ? ' ibp-st--bad' : invalid ? ' ibp-st--warn' : ' ibp-st--ok', txt: `${valid} ready${invalid ? ` · ${invalid} skipped` : ''}` }
    : { cls: '', txt: 'Awaiting file' };
  const fileLine = phase === 'checking' ? 'reading…'
    : fileErr ? fileErr
    : rows ? `${plural(rows.length, 'customer row')} read`
    : '';
  const busy = phase === 'checking' || phase === 'importing';
  const reviewWidth = 64 + cols.reduce((t, c) => t + colPx(c), 0) + 320;
  const S = scopeName(scope);

  return (
    <ImportBulkPopup
      className="ibc-ov"
      title="Import Bulk Customers"
      sub="Onboard many Domestic or International customers at once — KYC documents, more addresses and consignee mapping are completed after import from Edit Customer."
      noun="customer"
      onClose={onClose}
      locked={locked}
      top={(
        /* Domestic / International — each has its own template */
        <div className="ibc-scope" role="radiogroup" aria-label="Customer type">
          {SCOPES.map(([k, lbl, ico, sub]) => (
            <button key={k} type="button" role="radio" aria-checked={scope === k} className={`ibc-sc${scope === k ? ' is-on' : ''}`} onClick={() => switchScope(k)} disabled={locked && scope !== k}>
              <span className="ibc-sc__ic"><Svg d={ico} size={16} /></span>
              <span className="ibc-sc__t"><b>{lbl}</b><small>{sub}</small></span>
              {scope === k && <span className="ibc-sc__ck"><Svg d={CHECK} size={12} /></span>}
            </button>
          ))}
        </div>
      )}
      step1Title={`Step 1 · Download ${S} Template`}
      step1Sub="Download the template, fill one customer per row following the columns below, then upload it in Step 2"
      downloaded={downloaded}
      downloading={downloading}
      onDownload={download}
      preview={<TemplatePreview key={scope} scope={scope} cols={cols} lists={lists} />}
      step2Sub="Upload the filled template · every row is checked with the same rules as the Add Customer form and rows with errors are skipped"
      dropWhat={`the filled ${S} template`}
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
      table={rows && rows.length > 0 ? (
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
                  <td className="c"><span className="ibp-sr" title={`Excel row ${r.line}`}>{idx + 1}</span></td>
                  {cols.map(c => <td key={c.k} className={LEFT.has(c.k) ? undefined : 'c'}>{reviewCell(c.k, r.v[c.k])}</td>)}
                  <td><ImportIssues issues={r.issues} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : undefined}
      onImport={() => { void importNow(); }}
      importing={phase === 'importing'}
      importDisabled={!valid || busy || locked || !!fileErr}
    />
  );
}
