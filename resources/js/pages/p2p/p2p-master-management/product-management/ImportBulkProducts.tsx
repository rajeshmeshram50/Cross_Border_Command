import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import { COLS, SECTION_NAME, colFormat, colL, colType, saveBlob, type Col, type Lists, type Section } from './importTemplate';
import './import-bulk.css';

/* Import Bulk Products (Figma "pbi" popup).
   Step 1: the template preview (Figma sample data) + Download Template (GET /products/import/template,
   built by the server from the user's own masters).
   Step 2: upload → dry run (POST /products/import, dry_run=1) → review table of valid rows and row
   errors + error report → Import (skip_invalid=1 when some rows have errors). */

const Svg = ({ d, size = 14, w = 2.2 }: { d: string; size?: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w}
    strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: d }} />
);
const UP = '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>';
const DL = '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>';
const X = '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>';
const XLS = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="19"/><line x1="16" y1="13" x2="8" y2="19"/>';
const INFO = '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>';
const ALERT = '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>';
const CHECK = '<polyline points="20 6 9 17 4 12"/>';
// drawn asterisk: a typed "*" sits high in the line, this one is dead-centre
const STAR = '<line x1="12" y1="3" x2="12" y2="21"/><line x1="4.2" y1="7.5" x2="19.8" y2="16.5"/><line x1="19.8" y1="7.5" x2="4.2" y2="16.5"/>';

/* Review table: the same columns as the template preview (minus Inventory Details), with values read
   from the uploaded file in the browser - the dry run only returns row number + name. Validation stays
   on the server. Columns are matched by their header text, so the column order in the file does not matter. */
type SheetRow = Record<string, string>; // keyed by COLS[].k
const normHead = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const HEAD_KEY: Record<string, string> = Object.fromEntries(COLS.map(c => [normHead(c.h), c.k]));
async function readSheetRows(f: File): Promise<Record<number, SheetRow>> {
  const XLSX = await import('xlsx'); // loaded only when a file is checked
  const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
  const sheetName = wb.SheetNames.find(n => /product/i.test(n)) ?? wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws) return {};
  const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' });
  const hi = aoa.findIndex(r => r.some(c => normHead(c) === 'productname'));
  if (hi < 0) return {};
  const keys = aoa[hi].map(c => HEAD_KEY[normHead(c)]);
  const out: Record<number, SheetRow> = {};
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r.some(c => String(c).trim())) continue;
    const v: SheetRow = {};
    keys.forEach((k, j) => { if (k) v[k] = String(r[j] ?? '').trim(); });
    out[firstRow + i + 1] = v; // 1-based sheet row, as the server reports it
  }
  return out;
}

const MAX_BYTES = 5 * 1024 * 1024;

/* ── template dropdown lists: the Figma's sample data (design build — static, no master API) ── */
const LISTS: Lists = {
  segment: ['Rice', 'Wheat', 'Corn', 'Pulses', 'Millets', 'Oilseeds', 'Spices', 'Oil', 'Sweeteners', 'Pharma', 'Devices', 'Surgical', 'Consumables', 'Equipment'],
  haz: ['Non Hazardous', 'Hazardous'],
  hazClass: ['Class 1 — Explosives', 'Class 2 — Gases', 'Class 3 — Flammable Liquids', 'Class 4 — Flammable Solids', 'Class 5 — Oxidizing Substances', 'Class 6 — Toxic & Infectious', 'Class 7 — Radioactive', 'Class 8 — Corrosives', 'Class 9 — Miscellaneous'],
  uom: ['Nos', 'Box', 'Kg', 'Litre', 'Pack', 'Strip', 'Vial', 'Bag', 'Can', 'Ltr', 'Ton', 'Carton', 'Bottle', 'Tin'],
  condition: ['New', 'Refurbished', 'Used'],
  packaging: ['Carton', 'Wooden Crate', 'Plastic', 'Thermocol', 'Bubble Wrap', 'Jute Bag', 'PP Pouch', 'HDPE Can'],
  yesno: ['No', 'Yes'],
  gst: ['0', '5', '12', '18', '28'],
};

/* The preview's one example record (Figma). */
const SAMPLE: Record<string, string> = {
  name: 'Frozen Green Peas (IQF) 1kg', generic: 'Green Peas', segment: 'Consumables', desc: 'IQF frozen green peas, sorted & blanched, export grade', make: 'FarmFresh · IQF Grade A',
  haz: 'Non Hazardous', hazClass: '', uom: 'Pack', hsn: '07102100', condition: 'New', packaging: 'PP Pouch', cold: 'Yes', tmin: '-25', tmax: '-18', confidential: 'Supplier rate valid till Mar-27',
  exp: '540', best: '60', remove: '10', alert: '30', price: '110.00', gst: '12',
};

const SEC_ICO: Record<Section, string> = {
  Core: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>',
  General: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
  'Cold Chain': '<path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"/>',
  Inventory: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/>',
  Sales: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
};
/* Review table: every template column except Inventory Details (as Suraj set it), px width per column
   wide enough for its data and its header; how each value is shown. */
const REVIEW_COLS = COLS.filter(c => c.s !== 'Inventory');
const colPx = (c: Col) => Math.max(110, Math.round(c.w * 7), Math.round(c.h.length * 7.6 + (c.req ? 12 : 0) + 30));
const REVIEW_WIDTH = 64 + REVIEW_COLS.reduce((t, c) => t + colPx(c), 0) + 320;
const TEXT_COLS = new Set(['name', 'generic', 'desc', 'make', 'confidential']);
/* Text values show the full text in the app's own tooltip on hover; once the text is taller than the
   tooltip's cap it scrolls, and it stays open while the pointer is on it so it can be read to the end. */
const textTip = (s: string, bold?: boolean) => (
  <Tooltip label={s} maxWidth={420}>
    {bold ? <b className="ibp-cell">{s}</b> : <span className="ibp-cell">{s}</span>}
  </Tooltip>
);

function reviewCell(k: string, val: string | null | undefined, v: SheetRow) {
  const s = String(val ?? '').trim();
  if (!s) return '—';
  switch (k) {
    case 'name': return textTip(s, true);
    case 'haz': return /^haz/i.test(s) && !/non/i.test(s)
      ? <span className="ibp-tag ibp-tag--w">Hazardous</span>
      : <span className="ibp-tag">Non Haz</span>;
    case 'cold': return /^y/i.test(s)
      ? <span className="ibp-tag ibp-tag--c" title={v.tmin || v.tmax ? `${v.tmin ?? ''}…${v.tmax ?? ''} °C` : undefined}>Yes</span>
      : <span className="ibp-tag">No</span>;
    case 'tmin': case 'tmax': return `${s} °C`;
    case 'price': return `₹ ${s}`;
    case 'gst': return `${s.replace('%', '').trim()}%`;
    case 'hsn': return s;
    default: return textTip(s);
  }
}
const GRID = '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="9" x2="9" y2="21"/>';
const DOC = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>';
const CHEV = '<polyline points="6 9 12 15 18 9"/>';
const TICK = '<polyline points="20 6 9 17 4 12"/>';
const HINT = {
  products: `Scroll sideways to see all ${COLS.length} columns · 1 example record — try the dropdowns`,
  ins: 'What each column means, whether it is required and the values it accepts',
};
const colWidth = (c: Col) => Math.max(120, Math.min(260, c.w * 7.2));
const showVal = (c: Col, v: string) => (c.k === 'gst' && v ? `${v}%` : v);

/** Dropdown of an example-row cell: portalled, flips above when there is no room below,
    closes on an outside click, Esc, or when the sheet / popup scrolls. */
function CellMenu({ col, list, value, anchor, onPick, onClose }: { col: Col; list: string[]; value: string; anchor: HTMLElement; onPick: (v: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; minWidth: number } | null>(null);
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const below = window.innerHeight - r.bottom > 240;
    setPos({ left: r.left, minWidth: Math.min(Math.max(r.width, 200), 320), ...(below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 }) });
  }, [anchor]);
  // Once its real width is known, keep the menu inside the popup: near the right edge it lines up
  // with the cell's right side instead of running past the popup.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!pos || !el) return;
    const r = anchor.getBoundingClientRect();
    const box = (anchor.closest('.ibp-modal') ?? document.body).getBoundingClientRect();
    const w = el.offsetWidth;
    let left = r.left;
    if (left + w > box.right - 8) left = Math.max(box.left + 8, r.right - w);
    if (left !== pos.left) setPos(p => (p ? { ...p, left } : p));
  }, [pos, anchor]);
  useEffect(() => {
    const down = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !anchor.contains(t)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    const scroll = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', scroll, true);
    return () => { document.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); window.removeEventListener('scroll', scroll, true); };
  }, [anchor, onClose]);
  if (!pos) return null;
  return createPortal(
    <div ref={ref} className="ibp-menu" role="listbox" aria-label={col.h} style={pos}>
      <div className="ibp-menu__hd">{col.h}</div>
      {!col.req && <button type="button" onClick={() => onPick('')}>— Leave blank —</button>}
      {list.length === 0 && <div className="ibp-menu__empty">No values in the master yet</div>}
      {list.map(v => (
        <button type="button" key={v} className={v === value ? 'is-on' : undefined} role="option" aria-selected={v === value} title={showVal(col, v)} onClick={() => onPick(v)}>
          <span>{showVal(col, v)}</span>{v === value && <Svg d={TICK} size={12} w={3} />}
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** Step 1 preview: the Products sheet (section bands, header, one example row with dropdowns)
    and the Instructions sheet, as in the Figma. */
function TemplatePreview() {
  const lists = LISTS;
  const [tab, setTab] = useState<'products' | 'ins'>('products');
  const [row, setRow] = useState<Record<string, string>>(SAMPLE);
  const [menu, setMenu] = useState<{ col: Col; el: HTMLElement } | null>(null);
  const closeMenu = useMemo(() => () => setMenu(null), []);

  // Consecutive columns of one section share a band.
  const bands = useMemo(() => {
    const out: Array<{ s: Section; n: number }> = [];
    COLS.forEach((c, i) => { if (i && COLS[i - 1].s === c.s) out[out.length - 1].n++; else out.push({ s: c.s, n: 1 }); });
    return out;
  }, []);

  return (
    <>
      <div className="ibp-tabsrow">
        <div className="ibp-tabs" role="tablist">
          {([['products', GRID, 'Products'], ['ins', DOC, 'Instructions']] as const).map(([k, ico, lbl]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={`ibp-tab${tab === k ? ' is-on' : ''}`} onClick={() => { setTab(k); setMenu(null); }}>
              <span className="ibp-tab__ico"><Svg d={ico} size={12} /></span>{lbl}<span className="ibp-tab__n">{COLS.length}</span>
            </button>
          ))}
        </div>
        <span className="ibp-hint"><Svg d={INFO} size={12} /><span>{HINT[tab]}</span></span>
      </div>

      <div className="ibp-pv">
        {tab === 'products' ? (
          <div className="ibp-scroll">
            <table className="ibp-tbl">
              <colgroup>{COLS.map(c => <col key={c.k} style={{ width: colWidth(c) }} />)}</colgroup>
              <thead>
                <tr className="ibp-band">
                  {bands.map((b, i) => (
                    <th key={i} colSpan={b.n}><span><Svg d={SEC_ICO[b.s]} size={12} />{SECTION_NAME[b.s]}<em>{b.n}</em></span></th>
                  ))}
                </tr>
                <tr className="ibp-hdr">
                  {COLS.map((c, i) => {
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
                  {COLS.map(c => {
                    const v = row[c.k] ?? '';
                    let body;
                    if (c.l) {
                      body = (
                        <button type="button" className={`ibp-dd${v ? '' : ' is-empty'}`} aria-haspopup="listbox" title={v ? showVal(c, v) : undefined}
                          onClick={e => { const el = e.currentTarget; setMenu(m => (m?.el === el ? null : { col: c, el })); }}>
                          <span>{v ? showVal(c, v) : c.k === 'hazClass' ? 'Only if Hazardous' : 'Select'}</span><Svg d={CHEV} size={12} w={2.6} />
                        </button>
                      );
                    } else if (c.t === 'code') body = <span className="ibp-code">{v}</span>;
                    else if (c.t === 'int') body = <span className="ibp-days">{v}<small>days</small></span>;
                    else body = <span className={`ibp-v${c.t === 'text' ? '' : ' ibp-v--n'}`}>{v ? (c.k === 'price' ? `₹ ${v}` : /Temp/.test(c.h) ? `${v} °C` : v) : <i>—</i>}</span>;
                    return <td key={c.k} className={c.t === 'text' ? undefined : 'c'}>{body}</td>;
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
                {COLS.map((c, i) => {
                  const cond = !c.req && /Required when/.test(c.n);
                  return (
                    <tr key={c.k}>
                      <td className="ibp-rn">{i + 1}</td>
                      <td><b>{c.h}</b>{c.req && <i className="ibp-star">*</i>}</td>
                      <td><span className="ibp-secchip">{SECTION_NAME[c.s]}</span></td>
                      <td className="c"><span className={`ibp-req ibp-req--${c.req ? 'y' : cond ? 'c' : 'n'}`}>{c.req ? 'Required' : cond ? 'Conditional' : 'Optional'}</span></td>
                      <td>
                        <div className="ibp-vals">
                          {c.l && lists[c.l].length
                            ? lists[c.l].map(v => <span key={v} className="ibp-chip2" title={showVal(c, v)}>{showVal(c, v)}</span>)
                            : <span className="ibp-fmt">{c.l ? 'Pick from the list' : colFormat(c)}</span>}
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

      {menu && (
        <CellMenu col={menu.col} list={lists[menu.col.l!]} value={row[menu.col.k] ?? ''} anchor={menu.el}
          onPick={v => { setRow(r => ({ ...r, [menu.col.k]: v })); setMenu(null); }}
          onClose={closeMenu} />
      )}
    </>
  );
}

/* ── Import API (POST /products/import) ── */
type RowError = { row: number; name: string | null; messages: string[] };
type CheckResult = {
  message?: string;
  summary: { total: number; valid: number; invalid: number; imported?: number };
  errors: RowError[];
  preview?: Array<{ row: number; name: string | null }>;
};
type ImportFail = { message?: string; errors?: { file?: string[] } | RowError[]; summary?: CheckResult['summary'] };
const SHOWN_ISSUES = 3;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** File-level problem from a 422 (errors.file) or a readable fallback. */
const fileProblem = (e: unknown) => {
  const d = (e as { response?: { data?: ImportFail } })?.response?.data;
  const fe = d && !Array.isArray(d.errors) ? d.errors?.file?.[0] : undefined;
  return fe || d?.message || 'The file could not be checked. Please try again.';
};

type Props = { onClose: () => void; onImported: () => void };

export default function ImportBulkProducts({ onClose, onImported }: Props) {
  const toast = useToast();
  const [downloaded, setDownloaded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState('');
  const [phase, setPhase] = useState<'idle' | 'checking' | 'checked' | 'importing'>('idle');
  const [result, setResult] = useState<CheckResult | null>(null);
  const [over, setOver] = useState(false);
  const [sheetRows, setSheetRows] = useState<Record<number, SheetRow>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const reqRef = useRef(0);

  // The server builds the template from this user's own active masters, so a filled file passes
  // the import (the preview above stays the Figma sample).
  const download = async () => {
    setDownloading(true);
    try {
      const res = await api.get<Blob>('/products/import/template', { responseType: 'blob' });
      const cd = String(res.headers?.['content-disposition'] ?? '');
      const name = /filename="?([^";]+)"?/i.exec(cd)?.[1] ?? 'Product_Import_Template.xlsx';
      saveBlob(res.data, name);
      setDownloaded(true);
      toast.success('Template downloaded', `${COLS.length} columns with dropdowns from your masters`);
    } catch {
      toast.error('Template not downloaded', 'Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  // Page behind stays still while the popup is open (html too, or it still scrolls).
  useEffect(() => {
    const { documentElement: html, body } = document;
    const prev = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && phase !== 'importing') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; window.removeEventListener('keydown', onKey); };
  }, [onClose, phase]);

  /** Dry run: the server checks every row with the Add Product rules; nothing is saved. */
  const check = async (f: File) => {
    const req = ++reqRef.current;
    setPhase('checking'); setResult(null); setFileErr(''); setSheetRows({});
    readSheetRows(f).then(r => { if (req === reqRef.current) setSheetRows(r); }).catch(() => { /* table just shows the name */ });
    const fd = new FormData();
    fd.append('file', f);
    fd.append('dry_run', '1');
    try {
      const res = await api.post<CheckResult>('/products/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (req !== reqRef.current) return;
      setResult(res.data);
      setPhase('checked');
    } catch (e) {
      if (req !== reqRef.current) return;
      setFileErr(fileProblem(e));
      setPhase('idle');
    }
  };

  const pick = (list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    setFile(f); setResult(null);
    if (!/\.(xlsx|csv)$/i.test(f.name)) { setFileErr(/\.xls$/i.test(f.name) ? 'Old .xls files are not supported — open it in Excel and Save As .xlsx.' : 'Only Excel (.xlsx) or CSV files are supported.'); setPhase('idle'); return; }
    if (f.size > MAX_BYTES) { setFileErr('File is larger than 5 MB.'); setPhase('idle'); return; }
    void check(f);
  };
  const clear = () => { reqRef.current++; setFile(null); setFileErr(''); setResult(null); setSheetRows({}); setPhase('idle'); };
  const onDrop = (e: DragEvent<HTMLDivElement>) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files); };

  const errorReport = () => {
    if (!result) return;
    const q = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = ['Row,Product Name,Errors', ...result.errors.map(r => [r.row, r.name ?? '', r.messages.join('; ')].map(q).join(','))];
    saveBlob(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }), 'Product_Import_Errors.csv');
  };

  /** Import: the valid rows are saved (rows with errors skipped and reported). */
  const importNow = async () => {
    if (!file || !result?.summary.valid) return;
    setPhase('importing');
    const fd = new FormData();
    fd.append('file', file);
    if (result.summary.invalid) fd.append('skip_invalid', '1');
    try {
      const res = await api.post<CheckResult>('/products/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const n = res.data.summary?.imported ?? result.summary.valid;
      toast.success(`${plural(n, 'product')} imported`, 'Listed under Zero Supplier Products until suppliers are mapped.');
      onImported();
      onClose();
    } catch (e) {
      // Rows changed between the check and the import (e.g. a name taken meanwhile): show the
      // server's current view of the file.
      const d = (e as { response?: { data?: ImportFail } })?.response?.data;
      if (d && Array.isArray(d.errors) && d.summary) { setResult({ summary: d.summary, errors: d.errors, message: d.message }); setPhase('checked'); }
      else { setFileErr(fileProblem(e)); setPhase('idle'); }
      toast.error('Nothing imported', d?.message ?? 'Please try again.');
    }
  };

  const valid = result?.summary.valid ?? 0;
  const invalid = result?.summary.invalid ?? 0;
  const rows = useMemo(() => {
    if (!result) return [];
    const bad = result.errors.map(r => ({ row: r.row, name: r.name, issues: r.messages }));
    const good = (result.preview ?? []).map(r => ({ row: r.row, name: r.name, issues: [] as string[] }));
    return [...bad, ...good].sort((a, b) => a.row - b.row);
  }, [result]);

  const status = phase === 'checking' ? { cls: ' ibp-st--cur', txt: 'Checking file…' }
    : phase === 'importing' ? { cls: ' ibp-st--cur', txt: 'Importing…' }
    : fileErr ? { cls: ' ibp-st--bad', txt: 'File not accepted' }
    : result ? { cls: !valid ? ' ibp-st--bad' : invalid ? ' ibp-st--warn' : ' ibp-st--ok', txt: `${valid} ready${invalid ? ` · ${invalid} skipped` : ''}` }
    : { cls: '', txt: 'Awaiting file' };
  const fileLine = phase === 'checking' ? 'checking every row…'
    : fileErr ? fileErr
    : result ? `${plural(result.summary.total, 'product row')} read`
    : '';
  const busy = phase === 'checking' || phase === 'importing';

  return createPortal(
    <div className="ibp-ov">
      <div className="ibp-modal" role="dialog" aria-modal="true" aria-labelledby="ibp-title">
        <div className="ibp-hd">
          <div className="ibp-hd__ico"><Svg d={UP} size={22} /></div>
          <div className="ibp-hd__mid">
            <div className="ibp-hd__t" id="ibp-title">Import Bulk Products</div>
            <div className="ibp-hd__s">Create many products at once from the Excel template — imported products start as Zero Supplier (Inactive) until suppliers are mapped.</div>
          </div>
          <button type="button" className="ibp-hd__x" onClick={onClose} disabled={phase === 'importing'} aria-label="Close"><Svg d={X} size={15} /></button>
        </div>

        <div className="ibp-bd">
          {/* Step 1 — download the template */}
          <div className="ibp-card">
            <div className="ibp-sec">
              <span className="ibp-sec__ico"><Svg d={XLS} /></span>
              <div className="ibp-sec__t">
                <b>Step 1 · Download Excel Template</b>
                <small>Download the template, fill one product per row following the columns below, then upload it in Step 2</small>
              </div>
              <span className={`ibp-st ${downloaded ? 'ibp-st--ok' : 'ibp-st--cur'}`}><i />{downloaded ? 'Downloaded' : 'Start here'}</span>
              <button type="button" className="ibp-tpl" onClick={download} disabled={downloading} aria-busy={downloading}>
                <Svg d={DL} />{downloading ? 'Downloading…' : 'Download Template'}
              </button>
            </div>
            <TemplatePreview />
          </div>

          {/* Step 2 — upload & review */}
          <div className="ibp-card">
            <div className="ibp-sec">
              <span className="ibp-sec__ico"><Svg d={UP} /></span>
              <div className="ibp-sec__t">
                <b>Step 2 · Upload &amp; Review</b>
                <small>Upload the filled template · every row is checked with the same rules as the Add Product form and rows with errors are skipped</small>
              </div>
              <span className={`ibp-st${status.cls}`}><i />{status.txt}</span>
            </div>
            <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={e => { pick(e.target.files); e.target.value = ''; }} />
            {file ? (
              <div className={`ibp-drop has-file${fileErr || (result && !valid) ? ' is-bad' : result ? ' is-ok' : ''}`} aria-busy={busy || undefined}>
                <span className="ibp-fic">{busy ? <span className="ibp-spin" /> : <Svg d={XLS} size={20} />}</span>
                <div className="ibp-fx">
                  <b>{file.name}</b>
                  <small>{(file.size / 1024).toFixed(1)} KB{fileLine ? ` · ${fileLine}` : ''}</small>
                </div>
                {/* Figma: the check result sits in the same bar, after a divider */}
                {result && !fileErr && (
                  <div className="ibp-res">
                    <span className="ibp-res__ico"><Svg d={invalid ? ALERT : CHECK} size={16} w={2.4} /></span>
                    <span className="ibp-res__t">
                      <b>{invalid ? `${plural(invalid, 'row')} ${invalid === 1 ? 'has' : 'have'} errors and will be skipped` : `All ${plural(valid, 'row')} are valid and ready to import`}</b>
                      {invalid > 0 && <small>fix them in the file and upload again, or import the valid rows now.</small>}
                    </span>
                    {invalid > 0 && (
                      <button type="button" className="ibp-errdl" onClick={errorReport}><Svg d={DL} size={13} />Download Error Report</button>
                    )}
                  </div>
                )}
                <button type="button" className="ibp-rm" title="Remove file" aria-label="Remove file" onClick={clear} disabled={phase === 'importing'}><Svg d={X} /></button>
              </div>
            ) : (
              <div className={`ibp-drop${over ? ' is-over' : ''}`} role="button" tabIndex={0}
                onClick={() => fileRef.current?.click()}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
                onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
                <span className="ibp-dic"><Svg d={UP} size={22} /></span>
                <div className="ibp-dt">Drag &amp; drop the filled template here or <u>browse</u></div>
                <div className="ibp-ds">Excel (.xlsx) or CSV · up to 5 MB · up to 500 products</div>
              </div>
            )}

            {result && rows.length > 0 && (
              /* Review table with the template's columns (minus Inventory Details) on one header row, as
                 Suraj set it; every column (Sr. No and Status too) scrolls sideways together; long values
                 open in full on click. */
              <div className="ibp-tw ibp-tw--wide">
                <table className="ibp-rtbl ibp-rtbl--wide" style={{ width: REVIEW_WIDTH }}>
                  <colgroup>
                    <col style={{ width: 64 }} />
                    {REVIEW_COLS.map(c => <col key={c.k} style={{ width: colPx(c) }} />)}
                    <col style={{ width: 320 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th className="c">Sr. No</th>
                      {REVIEW_COLS.map(c => <th key={c.k} className={TEXT_COLS.has(c.k) ? undefined : 'c'}>{c.h}{c.req && <i className="ibp-star">*</i>}</th>)}
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, idx) => {
                      const v = sheetRows[r.row] ?? {};
                      return (
                      <tr key={r.row} className={r.issues.length ? 'is-bad' : undefined}>
                        {/* 1, 2, 3… on screen; the Excel row (header is row 1) stays in the hint and the error report */}
                        <td className="c"><span className="ibp-sr" title={`Excel row ${r.row}`}>{idx + 1}</span></td>
                        {REVIEW_COLS.map(c => <td key={c.k} className={TEXT_COLS.has(c.k) ? undefined : 'c'}>{reviewCell(c.k, c.k === 'name' ? (r.name || v.name) : v[c.k], v)}</td>)}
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
          <span className="ibp-ft__note"><Svg d={INFO} size={13} />Columns marked <b className="ibp-chip" aria-label="star"><Svg d={STAR} size={10} w={2.6} /></b> are required</span>
          <div className="ibp-ft__b">
            <button type="button" className="ibp-btn ibp-btn--g" onClick={onClose} disabled={phase === 'importing'}>Cancel</button>
            <button type="button" className="ibp-btn ibp-btn--p" disabled={!valid || busy || !!fileErr} onClick={importNow} aria-busy={phase === 'importing'}>
              <Svg d={UP} /><span>{phase === 'importing' ? 'Importing…' : valid ? `Import ${plural(valid, 'Product')}` : 'Import Products'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
