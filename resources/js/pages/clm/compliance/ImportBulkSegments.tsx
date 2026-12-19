import { useMemo, useState } from 'react';
import api from '../../../api';
import Tooltip from '../../../components/ui/Tooltip';
import { MkPill } from '../../../components/master-kit';
import { saveBlobResponse } from '../../../utils/downloadFile';
import type { ImportCol } from '../../p2p/p2p-master-management/import-kit/importColumns';
import { TemplatePreview } from '../../p2p/p2p-master-management/import-kit/importPreview';
import ImportBulkPopup, { ImportReviewTable, ImportTag } from '../../p2p/p2p-master-management/import-kit/ImportBulkPopup';
import { csvBlob, useImportFlow } from '../../p2p/p2p-master-management/import-kit/useImportFlow';

type Reg = 'highly' | 'less';
type BC = 'allowed' | 'not_allowed';
type St = 'active' | 'inactive';

const COLS: ImportCol[] = [
  { k: 'name', h: 'Segment Name', req: true, t: 'text', w: 40, s: 'seg', n: "Unique per regulatory status. Letters, numbers, spaces and . , - ( ) & / ' % only (max 255)." },
  { k: 'reg', h: 'Regulatory Status', req: true, l: 'reg', w: 22, s: 'seg', n: 'High Regulatory or Low Regulatory.' },
  { k: 'bc', h: 'Customer ≠ Consignee', req: false, l: 'bc', w: 22, s: 'seg', n: 'Allowed or Not Allowed. Blank = Not Allowed.' },
  { k: 'status', h: 'Segment Status', req: false, l: 'status', w: 16, s: 'seg', n: 'Active or Inactive. Blank = Active.' },
];
const LISTS: Record<string, string[]> = {
  reg: ['High Regulatory', 'Low Regulatory'],
  bc: ['Allowed', 'Not Allowed'],
  status: ['Active', 'Inactive'],
};
const SAMPLE: Record<string, string> = { name: 'Food Grade Ethanol', reg: 'High Regulatory', bc: 'Not Allowed', status: 'Active' };
const SECTIONS = {
  seg: {
    name: 'Segment Details',
    icon: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
  },
};
const TEXT_COLS = new Set(['name']);
const MAX_ROWS = 500;
const REG_LABEL: Record<Reg, string> = { highly: 'High Regulatory', less: 'Low Regulatory' };

const ALIASES: Record<'reg' | 'bc' | 'status', Record<string, string>> = {
  reg: { 'highly regulated': 'highly', highly: 'highly', high: 'highly', 'high regulatory': 'highly', 'less regulated': 'less', less: 'less', low: 'less', 'low regulatory': 'less' },
  bc: { allowed: 'allowed', yes: 'allowed', y: 'allowed', 'not allowed': 'not_allowed', no: 'not_allowed', n: 'not_allowed' },
  status: { active: 'active', inactive: 'inactive' },
};

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const normHead = (s: unknown) => String(s ?? '').toLowerCase().replace(/≠|!=|<>/g, 'ne').replace(/[^a-z0-9]/g, '');
const HEAD_KEY: Record<string, string> = { ...Object.fromEntries(COLS.map(c => [normHead(c.h), c.k])), status: 'status' };

type SheetRow = Record<string, string>;
type CheckedRow = {
  line: number;
  v: SheetRow;
  issues: string[];
  form?: { name: string; regulatory_status: Reg; buyer_consignee: BC; status: St };
};

async function readRows(f: File): Promise<Array<{ line: number; v: SheetRow }>> {
  const XLSX = await import('xlsx');
  let wb;
  try { wb = XLSX.read(await f.arrayBuffer(), { type: 'array' }); }
  catch { throw new Error('The file could not be read. Use the downloaded template.'); }
  const ws = wb.Sheets[wb.SheetNames.find(n => /segment/i.test(n)) ?? wb.SheetNames[0]];
  if (!ws) throw new Error('The file has no sheets.');
  const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' });
  const hi = aoa.findIndex(r => r.some(c => normHead(c) === 'segmentname'));
  if (hi < 0) throw new Error('Required column(s) missing: Segment Name, Regulatory Status. Use the downloaded template.');
  const keys = aoa[hi].map(c => HEAD_KEY[normHead(String(c).replace(/\*\s*$/, ''))]);
  if (!keys.includes('reg')) throw new Error('Required column missing: Regulatory Status. Use the downloaded template.');
  const out: Array<{ line: number; v: SheetRow }> = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r.some(c => String(c).trim())) continue;
    const v: SheetRow = {};
    keys.forEach((k, j) => { if (k) v[k] = String(r[j] ?? '').trim(); });
    out.push({ line: firstRow + i + 1, v });
  }
  if (!out.length) throw new Error('The file has no segment rows. Fill the "Segments" sheet from row 2.');
  if (out.length > MAX_ROWS) throw new Error(`The file has ${out.length} rows. Import up to ${MAX_ROWS} segments at a time.`);
  return out;
}

function checkRow(line: number, v: SheetRow, existing: Set<string>, seen: Map<string, number>): CheckedRow {
  const issues: string[] = [];
  const name = (v.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) issues.push('Segment Name is required.');
  else if (name.length > 255) issues.push('Segment Name must be 255 characters or fewer.');
  else if (!/[A-Za-z0-9]/.test(name)) issues.push('Segment Name must contain letters or numbers.');
  else if (!/^[A-Za-z0-9\s\-.,()&/'%]+$/.test(name)) issues.push("Segment Name may only contain letters, numbers, spaces and . , - ( ) & / ' %.");

  const pick = (k: 'reg' | 'bc' | 'status', label: string, dflt: string | null) => {
    const raw = (v[k] ?? '').trim();
    if (!raw) { if (dflt === null) issues.push(`${label} is required.`); return dflt; }
    const hit = ALIASES[k][norm(raw)];
    if (!hit) issues.push(`${label} "${raw}" is not valid — use ${LISTS[k].join(' or ')}.`);
    return hit ?? null;
  };
  const reg = pick('reg', 'Regulatory Status', null) as Reg | null;
  const bc = pick('bc', 'Customer ≠ Consignee', 'not_allowed') as BC | null;
  const status = pick('status', 'Segment Status', 'active') as St | null;

  if (!issues.length && reg) {
    const key = `${norm(name)}|${reg}`;
    if (existing.has(key)) issues.push(`Segment "${name}" already exists as ${REG_LABEL[reg]}.`);
    else if (seen.has(key)) issues.push(`Duplicate of row ${seen.get(key)}.`);
    else seen.set(key, line);
  }
  return {
    line, v, issues,
    form: issues.length ? undefined : { name, regulatory_status: reg!, buyer_consignee: bc!, status: status! },
  };
}

function reviewCell(k: string, val: string | null | undefined) {
  const s = String(val ?? '').trim();
  if (k === 'bc' && !s) return <MkPill tone="grey" dot>Not Allowed</MkPill>;
  if (k === 'status' && !s) return <MkPill tone="green" dot>Active</MkPill>;
  if (!s) return '—';
  switch (k) {
    case 'name': return (
      <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        <Tooltip label={s} maxWidth={420}><b className="ibp-cell">{s}</b></Tooltip>
        <small style={{ font: "500 10.5px/1.2 'DM Sans', sans-serif", color: '#7b97a2' }}>Segment ID generated on import</small>
      </span>
    );
    case 'reg': return /^(high|highly)/i.test(s) ? <MkPill tone="red" dot>High Regulatory</MkPill>
      : /^(low|less)/i.test(s) ? <MkPill tone="green" dot>Low Regulatory</MkPill> : <ImportTag>{s}</ImportTag>;
    case 'bc': return /^(allowed|yes|y)$/i.test(s) ? <MkPill tone="cyan" dot>Allowed</MkPill>
      : /^(not allowed|not_allowed|no|n)$/i.test(s) ? <MkPill tone="grey" dot>Not Allowed</MkPill> : <ImportTag>{s}</ImportTag>;
    case 'status': return /^inactive$/i.test(s) ? <MkPill tone="grey" dot>Inactive</MkPill>
      : /^active$/i.test(s) ? <MkPill tone="green" dot>Active</MkPill> : <ImportTag>{s}</ImportTag>;
    default: return s;
  }
}

const serverMessage = (e: unknown) => {
  const d = (e as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } })?.response?.data;
  const first = d?.errors ? Object.values(d.errors)[0]?.[0] : undefined;
  return first || d?.message || 'Could not save this row.';
};

export default function ImportBulkSegments({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [rows, setRows] = useState<CheckedRow[] | null>(null);

  const counts = useMemo(() => {
    if (!rows) return null;
    const invalid = rows.filter(r => r.issues.length).length;
    return { total: rows.length, valid: rows.length - invalid, invalid };
  }, [rows]);

  const flow = useImportFlow({
    noun: 'segment',
    counts,
    downloadTemplate: async () => {
      const res = await api.get<Blob>('/clm/segments/import/template', { responseType: 'blob' });
      saveBlobResponse(res, 'CLM_Segment_Import_Template.xlsx');
      return `${COLS.length} columns, with the allowed values as dropdowns`;
    },
    check: async (f, ctx) => {
      const read = await readRows(f);
      ctx.serverStage();
      const { data } = await api.get<{ data?: Array<{ name: string; regulatory_status: string }> }>('/clm/segments', { params: { lite: 1 } });
      const existing = new Set((data?.data ?? []).map(s => `${norm(s.name ?? '')}|${s.regulatory_status}`));
      const seen = new Map<string, number>();
      const checked = read.map(r => checkRow(r.line, r.v, existing, seen));
      if (ctx.isCurrent()) setRows(checked);
    },
    resetRows: () => setRows(null),
    runImport: async () => {
      const valid = (rows ?? []).filter(r => r.form);
      let data: { imported?: { row: number }[]; failed?: { row: number; reason: string }[] } | undefined;
      try {
        data = (await api.post('/clm/segments/import', {
          rows: valid.map(r => ({
            row: r.line, name: r.form!.name, regulatory_status: r.form!.regulatory_status,
            buyer_consignee: r.form!.buyer_consignee, status: r.form!.status,
          })),
        })).data;
      } catch (e) {
        throw Object.assign(new Error('failed'), { serverMessage: serverMessage(e) });
      }
      const imported = data?.imported?.length ?? 0;
      const failed = new Map((data?.failed ?? []).map(f => [f.row, f.reason]));
      if (failed.size) {
        setRows(cur => cur?.map(r => (failed.has(r.line) ? { ...r, form: undefined, issues: [failed.get(r.line)!] } : r)) ?? cur);
      }
      if (!imported) throw Object.assign(new Error('none'), { failedCount: failed.size });
      return { imported, message: failed.size ? `${failed.size} row(s) were refused by the server and skipped.` : undefined };
    },
    importFailed: e => {
      const x = e as { failedCount?: number; serverMessage?: string };
      return { message: x.serverMessage && x.serverMessage !== 'Could not save this row.' ? x.serverMessage : (x.failedCount ? 'Every row was refused by the server — see the review table.' : 'Please try again.') };
    },
    importedNote: 'Codes were generated automatically.',
    errorReport: () => ({
      blob: csvBlob([
        ['Row', 'Segment Name', 'Regulatory Status', 'Customer ≠ Consignee', 'Segment Status', 'Errors'],
        ...(rows ?? []).filter(r => r.issues.length).map(r => [r.line, r.v.name ?? '', r.v.reg ?? '', r.v.bc ?? '', r.v.status ?? '', r.issues.join('; ')]),
      ]),
      name: 'Segment_Import_Errors.csv',
    }),
    onImported,
    onClose,
  });

  const reviewTable = useMemo(() => (rows && rows.length > 0 ? (
    <ImportReviewTable rows={rows} cols={COLS} fill leftCols={TEXT_COLS} rowKey={r => r.line} srHint={r => `Excel row ${r.line}`}
      cell={(r, k) => reviewCell(k, r.v[k])} />
  ) : undefined), [rows]);
  const preview = useMemo(
    () => <TemplatePreview cols={COLS} lists={LISTS} sample={SAMPLE} sections={SECTIONS} sheet="Segments" dataHint={`${COLS.length} columns · 1 example record — try the dropdowns`} />,
    [],
  );

  return (
    <ImportBulkPopup
      {...flow.popup}
      title="Import Bulk Segments"
      sub="Create many segments at once from the Excel template — codes are generated automatically."
      noun="segment"
      step1Title="Step 1 · Download Excel Template"
      step1Sub="Download the template, fill one segment per row following the columns below, then upload it in Step 2"
      preview={preview}
      step2Sub="Upload the filled template · every row is checked with the same rules as the Add Segment form and rows with errors are skipped"
      table={reviewTable}
    />
  );
}
