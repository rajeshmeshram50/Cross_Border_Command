import { useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import Tooltip from '../../../components/ui/Tooltip';
import { MkPill } from '../../../components/master-kit';
import { saveBlobResponse } from '../../../utils/downloadFile';
import type { ImportCol } from '../../p2p/p2p-master-management/import-kit/importColumns';
import { TemplatePreview } from '../../p2p/p2p-master-management/import-kit/importPreview';
import ImportBulkPopup, { ImportReviewTable, ImportTag } from '../../p2p/p2p-master-management/import-kit/ImportBulkPopup';
import { clmCheckGuard, clmFetchAll, clmImportInChunks, clmImportWarning, clmTemplateGuard } from '../shared/clmShared';
import { csvBlob, useImportFlow } from '../../p2p/p2p-master-management/import-kit/useImportFlow';

type St = 'active' | 'inactive';
type Auth = { id: number; code: string; name: string; status?: string };

const COLS: ImportCol[] = [
  { k: 'name', h: 'QC Certificate Name', req: true, t: 'text', w: 28, s: 'qc', n: 'Name of the QC certificate, e.g. ISO 9001, HACCP, GOTS — must not already exist in Quality & Compliance Docs. Max 255 characters.' },
  { k: 'auth', h: 'Issued By (Authority)', req: true, l: 'auth', w: 26, s: 'qc', n: 'Issuing authority — must be an active authority in Authority Master (pick from the list).' },
  { k: 'purpose', h: 'Purpose', req: true, t: 'text', w: 36, s: 'qc', n: 'What this certificate is for. Max 500 characters.' },
  { k: 'params', h: 'QA Testing Parameters', req: false, t: 'text', w: 36, s: 'qa', n: 'What is tested, e.g. Moisture %, microbial count, contamination levels. Max 256 characters.' },
  { k: 'crit', h: 'Minimum Acceptance Criteria', req: false, t: 'text', w: 36, s: 'qa', n: 'Minimum result needed to pass, e.g. Moisture < 13%, zero contamination. Max 256 characters.' },
  { k: 'status', h: 'QC Status', req: false, l: 'status', w: 16, s: 'qa', n: 'Active or Inactive. Defaults to Active.' },
];
const LISTS: Record<string, string[]> = { status: ['Active', 'Inactive'] };
const SAMPLE: Record<string, string> = {
  name: 'Spice Quality Certificate', auth: 'Spices Board', purpose: 'Export quality of whole & ground spices',
  params: 'Moisture, volatile oil, aflatoxin, Salmonella', crit: 'Aflatoxin < 10 ppb, Salmonella absent', status: 'Active',
};
const SECTIONS = {
  qc: { name: 'QC Certificate Details', icon: '<polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>' },
  qa: { name: 'QA Testing & Acceptance', icon: '<path d="M9 3h6"/><path d="M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3"/><line x1="7" y1="15" x2="17" y2="15"/>' },
};
const pickCol = (k: string, h?: string): ImportCol => { const c = COLS.find(x => x.k === k)!; return h ? { ...c, h } : c; };
const REVIEW_COLS: ImportCol[] = [pickCol('name'), pickCol('auth', 'Issued By'), pickCol('purpose'), pickCol('status', 'QC Status')];
const TEXT_COLS = new Set(['name', 'auth', 'purpose', 'params', 'crit']);

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const normHead = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const HEAD_KEY: Record<string, string> = { ...Object.fromEntries(COLS.map(c => [normHead(c.h), c.k])), status: 'status', issuedby: 'auth', documenttype: 'type' };

type SheetRow = Record<string, string>;
type QcPayload = { name: string; issued_by: string; purpose: string; qa_params: string | null; min_criteria: string | null; status: St; doc_type: 'cert' | 'comp' };
type CheckedRow = { line: number; v: SheetRow; issues: string[]; form?: QcPayload };

async function readRows(f: File): Promise<Array<{ line: number; v: SheetRow }>> {
  const XLSX = await import('xlsx');
  let wb;
  try { wb = XLSX.read(await f.arrayBuffer(), { type: 'array' }); }
  catch { throw new Error('The file could not be read. Use the downloaded template.'); }
  const ws = wb.Sheets[wb.SheetNames.find(n => /qc/i.test(n)) ?? wb.SheetNames[0]];
  if (!ws) throw new Error('The file has no sheets.');
  const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' });
  const hi = aoa.findIndex(r => r.some(c => normHead(String(c).replace(/\*\s*$/, '')) === 'qccertificatename'));
  if (hi < 0) throw new Error('Required column(s) missing: QC Certificate Name, Issued By (Authority), Purpose. Use the downloaded template.');
  const keys = aoa[hi].map(c => HEAD_KEY[normHead(String(c).replace(/\*\s*$/, ''))]);
  const missing = COLS.filter(c => c.req && !keys.includes(c.k)).map(c => c.h);
  if (missing.length) throw new Error(`Required column(s) missing: ${missing.join(', ')}. Use the downloaded template.`);
  const out: Array<{ line: number; v: SheetRow }> = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r.some(c => String(c).trim())) continue;
    const v: SheetRow = {};
    keys.forEach((k, j) => { if (k) v[k] = String(r[j] ?? '').trim(); });
    out.push({ line: firstRow + i + 1, v });
  }
  if (!out.length) throw new Error('The file has no QC document rows. Fill the "QC Documents" sheet from row 2.');
  return out;
}

function checkRow(line: number, v: SheetRow, auths: Auth[], existing: Set<string>, seen: Map<string, number>): CheckedRow {
  const issues: string[] = [];
  const name = (v.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) issues.push('QC Certificate Name is required.');
  else if (name.length > 255) issues.push('QC Certificate Name must be 255 characters or fewer.');
  else if (/[<>]/.test(name)) issues.push('QC Certificate Name cannot contain < or >.');

  const purpose = (v.purpose ?? '').trim();
  if (!purpose) issues.push('Purpose is required.');
  else if (purpose.length > 500) issues.push('Purpose must be 500 characters or fewer.');
  else if (/[<>]/.test(purpose)) issues.push('Purpose cannot contain < or >.');

  const tyRaw = norm(v.type ?? '');
  let docType: 'cert' | 'comp' = 'cert';
  if (tyRaw === 'compliance' || tyRaw === 'comp') docType = 'comp';
  else if (tyRaw && tyRaw !== 'certificate' && tyRaw !== 'cert') issues.push(`Document Type "${v.type}" is not valid — use Certificate or Compliance.`);

  const params = (v.params ?? '').trim();
  if (params.length > 256) issues.push('QA Testing Parameters must be 256 characters or fewer.');
  else if (/[<>]/.test(params)) issues.push('QA Testing Parameters cannot contain < or >.');
  const crit = (v.crit ?? '').trim();
  if (crit.length > 256) issues.push('Minimum Acceptance Criteria must be 256 characters or fewer.');

  const ids: string[] = [];
  const authRaw = (v.auth ?? '').trim();
  if (!authRaw) issues.push('Issued By (Authority) is required.');
  else {
    for (const tok of authRaw.split(',').map(s => s.trim()).filter(Boolean)) {
      const hit = auths.find(a => norm(a.name) === norm(tok) || norm(a.code ?? '') === norm(tok));
      if (!hit) issues.push(`Authority "${tok}" is not in the Authority Master.`);
      else if (hit.status === 'inactive') issues.push(`Authority "${tok}" is inactive.`);
      else if (!ids.includes(String(hit.id))) ids.push(String(hit.id));
    }
  }

  const stRaw = norm(v.status ?? '');
  let status: St = 'active';
  if (stRaw === 'inactive') status = 'inactive';
  else if (stRaw && stRaw !== 'active') issues.push(`QC Status "${v.status}" is not valid — use Active or Inactive.`);

  if (name && name.length <= 255) {
    const key = norm(name);
    if (existing.has(key)) issues.push(`QC document "${name}" already exists.`);
    else if (seen.has(key)) issues.push(`Duplicate of row ${seen.get(key)}.`);
    else seen.set(key, line);
  }
  return {
    line, v, issues,
    form: issues.length ? undefined : {
      name, issued_by: ids.join(','), purpose, qa_params: params || null, min_criteria: crit || null, status, doc_type: docType,
    },
  };
}

function reviewCell(k: string, val: string | null | undefined) {
  const s = String(val ?? '').trim();
  if (k === 'status' && !s) return <MkPill tone="green" dot>Active</MkPill>;
  if (!s) return '—';
  switch (k) {
    case 'name': return (
      <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        <Tooltip label={s} maxWidth={420}><b className="ibp-cell">{s}</b></Tooltip>
        <small style={{ font: "500 10.5px/1.2 'DM Sans', sans-serif", color: '#7b97a2' }}>QC code generated on import</small>
      </span>
    );
    case 'auth': return (
      <Tooltip label={s} maxWidth={420}>
        <span style={{ display: 'inline-flex', minWidth: 0, maxWidth: '100%' }}><ImportTag tone="cyan">{s}</ImportTag></span>
      </Tooltip>
    );
    case 'type': return <ImportTag>{s}</ImportTag>;
    case 'purpose': return (
      <Tooltip label={s} maxWidth={460}>
        <span style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.45 }}>{s}</span>
      </Tooltip>
    );
    case 'status': return /^inactive$/i.test(s) ? <MkPill tone="grey" dot>Inactive</MkPill>
      : /^active$/i.test(s) ? <MkPill tone="green" dot>Active</MkPill> : <ImportTag>{s}</ImportTag>;
    default: return <Tooltip label={s} maxWidth={420}><span className="ibp-cell">{s}</span></Tooltip>;
  }
}

export default function ImportBulkQcDocuments({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [rows, setRows] = useState<CheckedRow[] | null>(null);
  const [authNames, setAuthNames] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    api.get<{ data?: Auth[] }>('/clm/authorities', { params: { view: 'options' } })
      .then(({ data }) => { if (alive) setAuthNames((data?.data ?? []).filter(x => x.status !== 'inactive').map(x => x.name)); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const counts = useMemo(() => {
    if (!rows) return null;
    const invalid = rows.filter(r => r.issues.length).length;
    return { total: rows.length, valid: rows.length - invalid, invalid };
  }, [rows]);

  const flow = useImportFlow({
    noun: 'QC document',
    counts,
    downloadTemplate: () => clmTemplateGuard(async () => {
      const res = await api.get<Blob>('/clm/qc-documents/import/template', { responseType: 'blob' });
      saveBlobResponse(res, 'CLM_QC_Import_Template.xlsx');
      return `${COLS.length} columns, with the allowed values as dropdowns`;
    }),
    check: async (f, ctx) => {
      const read = await readRows(f);
      ctx.serverStage();
      const [authRes, qcRes] = await clmCheckGuard(Promise.all([
        api.get<{ data?: Auth[] }>('/clm/authorities', { params: { view: 'options' } }),
        clmFetchAll<{ name: string }>('/clm/qc-documents', { next_code: 0 }),
      ]));
      const auths = authRes.data?.data ?? [];
      const existing = new Set(qcRes.map(q => norm(q.name ?? '')));
      const seen = new Map<string, number>();
      const checked = read.map(r => checkRow(r.line, r.v, auths, existing, seen));
      if (ctx.isCurrent()) setRows(checked);
    },
    resetRows: () => setRows(null),
    runImport: async () => {
      const valid = (rows ?? []).filter(r => r.form);
      const { imported, failed, warnings } = await clmImportInChunks('/clm/qc-documents/import', valid.map(r => ({ row: r.line, ...r.form! })));
      const mark = (r: CheckedRow): CheckedRow => (failed.has(r.line) ? { ...r, form: undefined, issues: [failed.get(r.line)!] } : r);
      if (!imported) {
        if (failed.size) setRows(cur => cur?.map(mark) ?? cur);
        throw Object.assign(new Error('none'), { failedCount: failed.size });
      }
      if (failed.size) setRows(cur => cur?.map(mark).filter(r => r.issues.length) ?? cur);
      return {
        imported,
        message: [failed.size ? `${failed.size} row(s) were refused by the server. They stay in the review table — download the error report.` : '', clmImportWarning(warnings) ?? ''].filter(Boolean).join(' ') || undefined,
        keepOpen: failed.size > 0,
      };
    },
    importFailed: e => {
      const x = e as { failedCount?: number; serverMessage?: string };
      return { message: x.serverMessage ?? (x.failedCount ? 'Every row was refused by the server — see the review table.' : 'Please try again.') };
    },
    importedNote: 'Codes were generated automatically.',
    errorReport: () => ({
      blob: csvBlob([
        ['Row', ...COLS.map(c => c.h), 'Errors'],
        ...(rows ?? []).filter(r => r.issues.length).map(r => [r.line, ...COLS.map(c => r.v[c.k] ?? ''), r.issues.join('; ')]),
      ]),
      name: 'QC_Document_Import_Errors.csv',
    }),
    onImported,
    onClose,
  });

  const reviewTable = useMemo(() => (rows && rows.length > 0 ? (
    <ImportReviewTable rows={rows} cols={REVIEW_COLS} fill leftCols={TEXT_COLS} rowKey={r => r.line} srHint={r => `Excel row ${r.line}`}
      cell={(r, k) => reviewCell(k, r.v[k])} />
  ) : undefined), [rows]);
  const preview = useMemo(
    () => (
      <TemplatePreview
        cols={COLS}
        lists={{ ...LISTS, auth: authNames }}
        sample={{ ...SAMPLE, auth: authNames[0] ?? SAMPLE.auth }}
        sections={SECTIONS}
        sheet="QC Documents"
        listShown={4}
        dataHint={`${COLS.length} columns · 1 example record — try the dropdowns`}
      />
    ),
    [authNames],
  );

  return (
    <ImportBulkPopup
      dropNote="Excel (.xlsx) or CSV · up to 5 MB"
      badWhenInvalid
      {...flow.popup}
      title="Import Bulk QC Documents"
      sub="Create many QC documents at once from the Excel template — codes are generated automatically."
      noun="QC document"
      step1Title="Step 1 · Download Excel Template"
      step1Sub="Download the template, fill one QC document per row following the columns below, then upload it in Step 2"
      preview={preview}
      step2Sub="Upload the filled template · every row is checked with the same rules as the Add QC Document form and rows with errors are skipped"
      table={reviewTable}
    />
  );
}
