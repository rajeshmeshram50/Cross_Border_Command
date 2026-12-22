import { useMemo, useState } from 'react';
import api from '../../../api';
import Tooltip from '../../../components/ui/Tooltip';
import { MkPill } from '../../../components/master-kit';
import { saveBlobResponse } from '../../../utils/downloadFile';
import type { ImportCol } from '../../p2p/p2p-master-management/import-kit/importColumns';
import { TemplatePreview } from '../../p2p/p2p-master-management/import-kit/importPreview';
import ImportBulkPopup, { ImportReviewTable, ImportTag } from '../../p2p/p2p-master-management/import-kit/ImportBulkPopup';
import { csvBlob, useImportFlow } from '../../p2p/p2p-master-management/import-kit/useImportFlow';
import { CLM_AUTH_DESC_MAX as CLM_DESC_MAX, CLM_AUTH_NAME_MAX as CLM_NAME_MAX } from '../shared/clmCommon';
import { clmCheckGuard, clmImportInChunks, clmImportWarning, clmTemplateGuard } from '../shared/clmShared';

const COLS: ImportCol[] = [
  { k: 'name', h: 'Authority Name', req: true, t: 'text', w: 34, s: 'auth', n: `Short name of the certifying or issuing authority, e.g. FSSAI — must not already exist in Authority Master. Max ${CLM_NAME_MAX} characters.` },
  { k: 'desc', h: 'Description', req: true, t: 'text', w: 60, s: 'auth', n: `Full name or purpose of the authority, e.g. Food Safety & Standards Authority of India. Max ${CLM_DESC_MAX} characters.` },
  { k: 'status', h: 'Authority Status', req: false, l: 'status', w: 18, s: 'auth', n: 'Active or Inactive. Defaults to Active.' },
];
const LISTS: Record<string, string[]> = { status: ['Active', 'Inactive'] };
const SAMPLE: Record<string, string> = { name: 'FSSAI', desc: 'Food Safety & Standards Authority of India', status: 'Active' };
const SECTIONS = {
  auth: {
    name: 'Authority Details',
    icon: '<circle cx="12" cy="8" r="6"/><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11"/>',
  },
};
const TEXT_COLS = new Set(['name', 'desc']);

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const normHead = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const HEAD_KEY: Record<string, string> = { authorityname: 'name', name: 'name', description: 'desc', desc: 'desc', authoritystatus: 'status', status: 'status' };

type SheetRow = Record<string, string>;
type CheckedRow = { line: number; v: SheetRow; issues: string[]; ok: boolean };

async function readRows(f: File): Promise<Array<{ line: number; v: SheetRow }>> {
  const XLSX = await import('xlsx');
  let wb;
  try { wb = XLSX.read(await f.arrayBuffer(), { type: 'array' }); }
  catch { throw new Error('The file could not be read. Use the downloaded template.'); }
  const ws = wb.Sheets[wb.SheetNames.find(n => /authorit/i.test(n)) ?? wb.SheetNames[0]];
  if (!ws) throw new Error('The file has no sheets.');
  const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' });
  const hi = aoa.findIndex(r => r.some(c => normHead(String(c).replace(/\*\s*$/, '')) === 'authorityname'));
  if (hi < 0) throw new Error('Required column(s) missing: Authority Name, Description. Use the downloaded template.');
  const keys = aoa[hi].map(c => HEAD_KEY[normHead(String(c).replace(/\*\s*$/, ''))]);
  if (!keys.includes('desc')) throw new Error('Required column missing: Description. Use the downloaded template.');
  const out: Array<{ line: number; v: SheetRow }> = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r.some(c => String(c).trim())) continue;
    const v: SheetRow = {};
    keys.forEach((k, j) => { if (k) v[k] = String(r[j] ?? '').trim(); });
    out.push({ line: firstRow + i + 1, v });
  }
  if (!out.length) throw new Error('The file has no authority rows. Fill the "Authorities" sheet from row 2.');
  return out;
}

function checkRow(line: number, v: SheetRow, existing: Set<string>, seen: Map<string, number>): CheckedRow {
  const issues: string[] = [];
  const name = (v.name ?? '').trim().replace(/\s+/g, ' ');
  const desc = (v.desc ?? '').trim();
  if (!name) issues.push('Authority Name is required.');
  else if (name.length > CLM_NAME_MAX) issues.push(`Authority Name must be ${CLM_NAME_MAX} characters or fewer.`);
  else if (/[<>]/.test(name)) issues.push('Authority Name cannot contain < or >.');
  if (!desc) issues.push('Description is required.');
  else if (desc.length > CLM_DESC_MAX) issues.push(`Description must be ${CLM_DESC_MAX} characters or fewer.`);
  const stRaw = norm(v.status ?? '');
  const status = stRaw === 'inactive' ? 'Inactive' : 'Active';
  if (stRaw && stRaw !== 'active' && stRaw !== 'inactive') issues.push(`Authority Status "${v.status}" is not valid — use Active or Inactive.`);
  if (!issues.length) {
    const key = norm(name);
    if (existing.has(key)) issues.push(`Authority "${name}" already exists.`);
    else if (seen.has(key)) issues.push(`Duplicate of row ${seen.get(key)}.`);
    else seen.set(key, line);
  }
  return { line, v: { ...v, name, desc, status: stRaw && stRaw !== 'active' && stRaw !== 'inactive' ? (v.status ?? '') : status }, issues, ok: !issues.length };
}

function reviewCell(k: string, val: string | null | undefined) {
  const s = String(val ?? '').trim();
  if (k === 'status') {
    return /^inactive$/i.test(s) ? <MkPill tone="grey" dot>Inactive</MkPill>
      : !s || /^active$/i.test(s) ? <MkPill tone="green" dot>Active</MkPill> : <ImportTag>{s}</ImportTag>;
  }
  if (!s) return '—';
  if (k === 'name') {
    return (
      <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        <Tooltip label={s} maxWidth={420}><b className="ibp-cell">{s}</b></Tooltip>
        <small style={{ font: "500 10.5px/1.2 'DM Sans', sans-serif", color: '#7b97a2' }}>Authority ID generated on import</small>
      </span>
    );
  }
  return <Tooltip label={s} maxWidth={420}><span className="ibp-cell">{s}</span></Tooltip>;
}

export default function ImportBulkAuthorities({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [rows, setRows] = useState<CheckedRow[] | null>(null);

  const counts = useMemo(() => {
    if (!rows) return null;
    const invalid = rows.filter(r => r.issues.length).length;
    return { total: rows.length, valid: rows.length - invalid, invalid };
  }, [rows]);

  const flow = useImportFlow({
    noun: 'authority',
    counts,
    downloadTemplate: () => clmTemplateGuard(async () => {
      const res = await api.get<Blob>('/clm/authorities/import/template', { responseType: 'blob' });
      saveBlobResponse(res, 'CLM_Authority_Import_Template.xlsx');
      return `${COLS.length} columns, with the allowed values as dropdowns`;
    }),
    check: async (f, ctx) => {
      const read = await readRows(f);
      ctx.serverStage();
      const { data } = await clmCheckGuard(api.get<{ data?: Array<{ name: string }> }>('/clm/authorities', { params: { view: 'options' } }));
      const existing = new Set((data?.data ?? []).map(a => norm(a.name ?? '')));
      const seen = new Map<string, number>();
      const checked = read.map(r => checkRow(r.line, r.v, existing, seen));
      if (ctx.isCurrent()) setRows(checked);
    },
    resetRows: () => setRows(null),
    runImport: async () => {
      const valid = (rows ?? []).filter(r => r.ok);
      const { imported, failed, warnings } = await clmImportInChunks('/clm/authorities/import', valid.map(r => ({ row: r.line, name: r.v.name, description: r.v.desc, status: r.v.status || 'Active' })));
      const mark = (r: CheckedRow): CheckedRow => (failed.has(r.line) ? { ...r, ok: false, issues: [failed.get(r.line)!] } : r);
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
        ['Row', 'Authority Name', 'Description', 'Authority Status', 'Errors'],
        ...(rows ?? []).filter(r => r.issues.length).map(r => [r.line, r.v.name ?? '', r.v.desc ?? '', r.v.status ?? '', r.issues.join('; ')]),
      ]),
      name: 'Authority_Import_Errors.csv',
    }),
    onImported,
    onClose,
  });

  const reviewTable = useMemo(() => (rows && rows.length > 0 ? (
    <ImportReviewTable rows={rows} cols={COLS} fill leftCols={TEXT_COLS} rowKey={r => r.line} srHint={r => `Excel row ${r.line}`}
      cell={(r, k) => reviewCell(k, r.v[k])} />
  ) : undefined), [rows]);
  const preview = useMemo(
    () => <TemplatePreview cols={COLS} lists={LISTS} sample={SAMPLE} sections={SECTIONS} sheet="Authorities" dataHint={`${COLS.length} columns · 1 example record — try the dropdowns`} />,
    [],
  );

  return (
    <ImportBulkPopup
      dropNote="Excel (.xlsx) or CSV · up to 5 MB"
      badWhenInvalid
      {...flow.popup}
      title="Import Bulk Authorities"
      sub="Add many certifying & issuing authorities to the Authority Master at once — Authority IDs are generated automatically and every row is checked before import."
      noun="authority"
      step1Title="Step 1 · Download Authority Template"
      step1Sub="Download the template, fill one authority per row following the columns below, then upload it in Step 2"
      preview={preview}
      step2Sub="Upload the filled template · every row is checked with the same rules as the Add Authority form and rows with errors are skipped"
      table={reviewTable}
    />
  );
}
