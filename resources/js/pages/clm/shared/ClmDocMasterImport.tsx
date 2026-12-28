import { useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import Tooltip from '../../../components/ui/Tooltip';
import { MkPill } from '../../../components/master-kit';
import { saveBlobResponse } from '../../../utils/downloadFile';
import type { ImportCol } from '../../p2p/p2p-master-management/import-kit/importColumns';
import { TemplatePreview } from '../../p2p/p2p-master-management/import-kit/importPreview';
import ImportBulkPopup, { ImportReviewTable, ImportTag } from '../../p2p/p2p-master-management/import-kit/ImportBulkPopup';
import { clmCheckGuard, clmFetchAll, clmImportInChunks, clmImportWarning, clmTemplateGuard } from './clmShared';
import { csvBlob, useImportFlow } from '../../p2p/p2p-master-management/import-kit/useImportFlow';
import type { ClmDocMasterConfig } from './ClmDocMasterPage';
import './clm-masters.css';

type Auth = { id: number; code: string; name: string; status?: string };
type SheetRow = Record<string, string>;
type CheckedRow = { line: number; v: SheetRow; issues: string[]; ok: boolean; authNames: string };

const TEXT_COLS = new Set(['name', 'auth']);
const NAME_MAX = 255;
const DOC_ICON = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>';

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const normHead = (s: unknown) => String(s ?? '').replace(/\*\s*$/, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export default function ClmDocMasterImport({ cfg, onClose, onImported }: { cfg: ClmDocMasterConfig; onClose: () => void; onImported: () => void }) {
  const [rows, setRows] = useState<CheckedRow[] | null>(null);
  /* Active authorities, listed under Issuing Authorities in the Instructions sheet. */
  const [authList, setAuthList] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    api.get<{ data?: Auth[] }>('/clm/authorities', { params: { view: 'options' } })
      .then(r => { if (alive) setAuthList((r.data?.data ?? []).filter(a => a.status !== 'inactive').map(a => a.name)); })
      .catch(() => { /* the Instructions sheet then says "Pick from the list" */ });
    return () => { alive = false; };
  }, []);
  const lists = useMemo(() => ({ status: ['Active', 'Inactive'], auth: authList }), [authList]);

  const cols: ImportCol[] = useMemo(() => [
    { k: 'name', h: cfg.nameLabel, req: true, t: 'text', w: 40, s: 'doc', n: cfg.importNameNote ?? `Name of the ${cfg.noun}, e.g. ${cfg.sample.name} — must not already exist in ${cfg.NounPlural}. Max ${NAME_MAX} characters.` },
    { k: 'auth', h: 'Issuing Authorities', req: true, t: 'text', l: 'auth', w: 44, s: 'doc', multi: true, n: 'One or more active authorities from Authority Master — separate several with commas, e.g. APEDA, Spices Board.' },
    { k: 'status', h: cfg.statusLabel, req: false, l: 'status', w: 16, s: 'doc', n: 'Active or Inactive. Defaults to Active.' },
  ], [cfg]);
  const headKey = useMemo(() => {
    const m: Record<string, string> = { name: 'name', issuingauthority: 'auth', issuingauthorities: 'auth', authority: 'auth', authorities: 'auth', status: 'status' };
    cols.forEach(c => { m[normHead(c.h)] = c.k; });
    return m;
  }, [cols]);
  const sample = { name: cfg.sample.name, auth: cfg.sample.auth, status: 'Active' };
  const sections = { doc: { name: cfg.cardTitle, icon: DOC_ICON } };

  const readRows = async (f: File) => {
    const XLSX = await import('xlsx');
    let wb;
    try { wb = XLSX.read(await f.arrayBuffer(), { type: 'array' }); }
    catch { throw new Error('The file could not be read. Use the downloaded template.'); }
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) throw new Error('The file has no sheets.');
    const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' });
    const hi = aoa.findIndex(r => r.some(c => headKey[normHead(c)] === 'name'));
    if (hi < 0) throw new Error(`Required column(s) missing: ${cfg.nameLabel}, Issuing Authorities. Use the downloaded template.`);
    const keys = aoa[hi].map(c => headKey[normHead(c)]);
    if (!keys.includes('auth')) throw new Error('Required column missing: Issuing Authorities. Use the downloaded template.');
    const out: Array<{ line: number; v: SheetRow }> = [];
    for (let i = hi + 1; i < aoa.length; i++) {
      const r = aoa[i];
      if (!r.some(c => String(c).trim())) continue;
      const v: SheetRow = {};
      keys.forEach((k, j) => { if (k) v[k] = String(r[j] ?? '').trim(); });
      out.push({ line: firstRow + i + 1, v });
    }
    if (!out.length) throw new Error(`The file has no ${cfg.noun} rows. Fill the first sheet from row 2.`);
    return out;
  };

  const checkRow = (line: number, v: SheetRow, auths: Auth[], existing: Set<string>, seen: Map<string, number>): CheckedRow => {
    const issues: string[] = [];
    const name = (v.name ?? '').trim().replace(/\s+/g, ' ');
    if (!name) issues.push(`${cfg.nameLabel} is required.`);
    else if (name.length > NAME_MAX) issues.push(`${cfg.nameLabel} must be ${NAME_MAX} characters or fewer.`);
    else if (/[<>]/.test(name)) issues.push(`${cfg.nameLabel} cannot contain < or >.`);

    const names: string[] = [];
    const raw = (v.auth ?? '').trim();
    if (!raw) issues.push('Issuing Authorities is required.');
    else {
      for (const tok of raw.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean)) {
        const hit = auths.find(a => norm(a.name) === norm(tok) || norm(a.code ?? '') === norm(tok));
        if (!hit) issues.push(`Authority "${tok}" is not in the Authority Master.`);
        else if (hit.status === 'inactive') issues.push(`Authority "${tok}" is inactive.`);
        else if (!names.includes(hit.name)) names.push(hit.name);
      }
    }

    const st = norm(v.status ?? '');
    if (st && st !== 'active' && st !== 'inactive') issues.push(`${cfg.statusLabel} "${v.status}" is not valid — use Active or Inactive.`);

    if (name && name.length <= NAME_MAX) {
      const key = norm(name);
      if (existing.has(key)) issues.push(`${cfg.Noun} "${name}" already exists.`);
      else if (seen.has(key)) issues.push(`Duplicate of row ${seen.get(key)}.`);
      else seen.set(key, line);
    }
    return { line, v: { ...v, name }, issues, ok: !issues.length, authNames: names.join(', ') };
  };

  const reviewCell = (k: string, val: string | null | undefined) => {
    const s = String(val ?? '').trim();
    if (k === 'status') {
      return /^inactive$/i.test(s) ? <MkPill tone="grey" dot>Inactive</MkPill>
        : !s || /^active$/i.test(s) ? <MkPill tone="green" dot>Active</MkPill> : <ImportTag>{s}</ImportTag>;
    }
    if (!s) return '—';
    if (k === 'name') {
      return (
        <span className="clm-imp-name">
          <Tooltip label={s} maxWidth={420}><b className="ibp-cell">{s}</b></Tooltip>
          <small className="clm-imp-sub">{cfg.codeLabel.replace(/ Code$/, ' code')} generated on import</small>
        </span>
      );
    }
    return <Tooltip label={s} maxWidth={420}><span className="ibp-cell">{s}</span></Tooltip>;
  };

  const counts = useMemo(() => {
    if (!rows) return null;
    const invalid = rows.filter(r => r.issues.length).length;
    return { total: rows.length, valid: rows.length - invalid, invalid };
  }, [rows]);

  const flow = useImportFlow({
    noun: cfg.noun,
    counts,
    downloadTemplate: () => clmTemplateGuard(async () => {
      const res = await api.get<Blob>(`${cfg.endpoint}/import/template`, { responseType: 'blob' });
      saveBlobResponse(res, `${cfg.exportFile}_Import_Template.xlsx`);
      return `${cols.length} columns, with the authority list and status as dropdowns`;
    }),
    check: async (f, ctx) => {
      const read = await readRows(f);
      ctx.serverStage();
      const [authRes, docRes] = await clmCheckGuard(Promise.all([
        api.get<{ data?: Auth[] }>('/clm/authorities', { params: { view: 'options' } }),
        clmFetchAll<{ name: string }>(cfg.endpoint, { next_code: 0 }),
      ]));
      const auths = authRes.data?.data ?? [];
      const existing = new Set(docRes.map(d => norm(d.name ?? '')));
      const seen = new Map<string, number>();
      const checked = read.map(r => checkRow(r.line, r.v, auths, existing, seen));
      if (ctx.isCurrent()) setRows(checked);
    },
    resetRows: () => setRows(null),
    runImport: async () => {
      const valid = (rows ?? []).filter(r => r.ok);
      const { imported, failed, warnings } = await clmImportInChunks(`${cfg.endpoint}/import`, valid.map(r => ({ row: r.line, name: r.v.name, authority: r.authNames, status: r.v.status || 'Active' })));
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
        ['Row', ...cols.map(c => c.h), 'Errors'],
        ...(rows ?? []).filter(r => r.issues.length).map(r => [r.line, ...cols.map(c => r.v[c.k] ?? ''), r.issues.join('; ')]),
      ]),
      name: `${cfg.exportFile}_Import_Errors.csv`,
    }),
    onImported,
    onClose,
  });

  const reviewTable = useMemo(() => (rows && rows.length > 0 ? (
    <ImportReviewTable rows={rows} cols={cols} fill leftCols={TEXT_COLS} rowKey={r => r.line} srHint={r => `Excel row ${r.line}`}
      cell={(r, k) => reviewCell(k, r.v[k])} />
  ) : undefined), [rows, cols]);
  const preview = useMemo(
    () => <TemplatePreview letters listShown={14} cols={cols} lists={lists} sample={sample} sections={sections} sheet={cfg.NounPlural} dataHint={`${cols.length} columns · 1 example record — try the dropdowns`} />,
    [cols, lists],
  );

  return (
    <ImportBulkPopup
      className="clm-ibp"
      dropNote="Excel (.xlsx) or CSV · up to 5 MB"
      badWhenInvalid
      {...flow.popup}
      title={`Import Bulk ${cfg.NounPlural}`}
      sub={`Add many ${cfg.nounPlural} to ${cfg.NounPlural} at once — ${cfg.codeLabel.replace(/ Code$/, ' codes')} are generated automatically and every row is checked before import.`}
      noun={cfg.noun}
      step1Title={`Step 1 · Download ${cfg.Noun} Template`}
      step1Sub={`Download the template, fill one ${cfg.noun} per row following the columns below, then upload it in Step 2`}
      preview={preview}
      step2Sub={`Upload the filled template · every row is checked with the same rules as the Add ${cfg.Noun} form and rows with errors are skipped`}
      table={reviewTable}
    />
  );
}
