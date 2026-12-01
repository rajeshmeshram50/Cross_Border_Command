import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../../../contexts/ToastContext';
import { COLS, SECTION_NAME, buildTemplate, colFormat, colL, colType, saveBlob, type Col, type Lists, type Section } from './importTemplate';
import './import-bulk.css';

/* Import Bulk Products (Figma "pbi" popup): Step 1 previews and downloads the Excel template,
   Step 2 uploads the filled file for review. Still to come: reading + checking the uploaded
   rows, the review table and the import itself. */

const Svg = ({ d, size = 14, w = 2.2 }: { d: string; size?: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w}
    strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: d }} />
);
const UP = '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>';
const DL = '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>';
const X = '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>';
const XLS = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="19"/><line x1="16" y1="13" x2="8" y2="19"/>';
const INFO = '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>';

const MAX_BYTES = 5 * 1024 * 1024;

/* ── template dropdown lists: the Figma's sample data (design build — static, no master API) ── */
const LISTS: Lists = {
  segment: ['Rice', 'Wheat', 'Corn', 'Pulses', 'Millets', 'Oilseeds', 'Spices', 'Oil', 'Sweeteners', 'Pharma', 'Devices', 'Surgical', 'Consumables', 'Equipment'],
  haz: ['Non Hazardous', 'Hazardous'],
  hazClass: ['Class 1 — Explosives', 'Class 2 — Gases', 'Class 3 — Flammable Liquids', 'Class 4 — Flammable Solids', 'Class 5 — Oxidizing Substances', 'Class 6 — Toxic & Infectious', 'Class 7 — Radioactive', 'Class 8 — Corrosives', 'Class 9 — Miscellaneous'],
  uom: ['Nos', 'Box', 'Kg', 'Litre', 'Pack', 'Strip', 'Vial', 'Bag', 'Can', 'Ltr', 'Ton', 'Carton', 'Bottle', 'Tin'],
  hsn: ['10063020', '10019990', '10059000', '09103010', '15079010', '07136000', '12010010', '09042110', '10063090', '09092110', '09093121', '15121110', '07132000', '12075010', '09083110', '10082900', '09041110', '07133100', '17011310', '12074010'],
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

type Props = { onClose: () => void };

export default function ImportBulkProducts({ onClose }: Props) {
  const toast = useToast();
  const [downloaded, setDownloaded] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState('');
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const download = () => {
    saveBlob(buildTemplate(LISTS), 'Product_Bulk_Import_Template.xlsx');
    setDownloaded(true);
    toast.success('Template downloaded', `${COLS.length} columns with dropdowns`);
  };

  // Page behind stays still while the popup is open (html too, or it still scrolls).
  useEffect(() => {
    const { documentElement: html, body } = document;
    const prev = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const pick = (list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    setFile(f);
    if (!/\.(xlsx|csv)$/i.test(f.name)) setFileErr(/\.xls$/i.test(f.name) ? 'Old .xls files are not supported — open it in Excel and Save As .xlsx.' : 'Only Excel (.xlsx) or CSV files are supported.');
    else if (f.size > MAX_BYTES) setFileErr('File is larger than 5 MB.');
    else setFileErr('');
  };
  const clear = () => { setFile(null); setFileErr(''); };
  const onDrop = (e: DragEvent<HTMLDivElement>) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files); };

  const status = !file ? { cls: '', txt: 'Awaiting file' } : fileErr ? { cls: ' ibp-st--bad', txt: 'File not accepted' } : { cls: ' ibp-st--cur', txt: 'File ready' };

  return createPortal(
    <div className="ibp-ov" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ibp-modal" role="dialog" aria-modal="true" aria-labelledby="ibp-title">
        <div className="ibp-hd">
          <div className="ibp-hd__ico"><Svg d={UP} size={22} /></div>
          <div className="ibp-hd__mid">
            <div className="ibp-hd__t" id="ibp-title">Import Bulk Products</div>
            <div className="ibp-hd__s">Create many products at once from the Excel template — imported products start as Zero Supplier (Inactive) until suppliers are mapped.</div>
          </div>
          <button type="button" className="ibp-hd__x" onClick={onClose} aria-label="Close"><Svg d={X} size={15} /></button>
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
              <button type="button" className="ibp-tpl" onClick={download}><Svg d={DL} />Download Template</button>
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
              <div className={`ibp-drop has-file${fileErr ? ' is-bad' : ''}`}>
                <span className="ibp-fic"><Svg d={XLS} size={20} /></span>
                <div className="ibp-fx">
                  <b>{file.name}</b>
                  <small>{(file.size / 1024).toFixed(1)} KB{fileErr ? ` · ${fileErr}` : ''}</small>
                </div>
                <button type="button" className="ibp-rm" title="Remove file" aria-label="Remove file" onClick={clear}><Svg d={X} /></button>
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
          </div>
        </div>

        <div className="ibp-ft">
          <span className="ibp-ft__note"><Svg d={INFO} size={13} />Columns marked <b className="ibp-chip">*</b> are required</span>
          <div className="ibp-ft__b">
            <button type="button" className="ibp-btn ibp-btn--g" onClick={onClose}>Cancel</button>
            <button type="button" className="ibp-btn ibp-btn--p" disabled><Svg d={UP} /><span>Import Products</span></button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
