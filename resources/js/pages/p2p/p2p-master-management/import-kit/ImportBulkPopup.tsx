import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MkPill } from '../../../../components/master-kit';
import { ICO, Svg } from './importPreview';
import type { ImportCol } from './importColumns';
import './import-bulk.css';

/* Shared Import Bulk popup used by every module's bulk import: Step 1 (template), Step 2 (upload & review).
   Each module passes its own texts, template preview, review table and actions. */

const many = (one: string) => (/[^aeiou]y$/i.test(one) ? `${one.slice(0, -1)}ies` : `${one}s`);
export const plural = (n: number, one: string) => `${n} ${n === 1 ? one : many(one)}`;

/** First value as a cyan tag, the rest as a grey "+N" with the full list on hover. */
export function ImportTags({ values }: { values: string[] }) {
  if (!values.length) return <>—</>;
  return (
    <div className="ibp-tags">
      <ImportTag tone="cyan" title={values[0]}>{values[0]}</ImportTag>
      {values.length > 1 && <ImportTag title={values.slice(1).join(', ')}>+{values.length - 1}</ImportTag>}
    </div>
  );
}

export type ImportScopeOption<K extends string> = { key: K; title: string; sub: string; icon: string; disabled?: boolean };

/** Domestic / International cards above Step 1; each scope has its own template. */
export function ImportScope<K extends string>({ label, value, options, onChange, locked }: {
  label: string; value: K; options: ImportScopeOption<K>[]; onChange: (key: K) => void;
  /** A download, check or import is running: the other scope can't be picked. */
  locked?: boolean;
}) {
  return (
    <div className="ibp-scope" role="radiogroup" aria-label={label}>
      {options.map(o => {
        const on = o.key === value;
        return (
          <button key={o.key} type="button" role="radio" aria-checked={on} className={`ibp-sc${on ? ' is-on' : ''}`}
            disabled={o.disabled || (locked && !on)} onClick={() => { if (!locked) onChange(o.key); }}>
            <span className="ibp-sc__ic"><Svg d={o.icon} size={16} /></span>
            <span className="ibp-sc__t"><b>{o.title}</b><small>{o.sub}</small></span>
            {on && <span className="ibp-sc__ck"><Svg d={ICO.check} size={12} /></span>}
          </button>
        );
      })}
    </div>
  );
}

/** A review-table value as a kit pill; the span lets a long value end in "…". */
export function ImportTag({ tone = 'grey', title, children }: { tone?: 'grey' | 'amber' | 'cyan'; title?: string; children: ReactNode }) {
  return <MkPill tone={tone} title={title}><span>{children}</span></MkPill>;
}

const SHOWN_ISSUES = 3;
const MAX_BYTES = 5 * 1024 * 1024;

const POP_W = 340;
/** Popup width: fits the template preview and the review table. */
const POPUP_W = 1380;

/** Review-row status: "Valid", or the first issues with a "+N more" card listing them all. */
function ImportIssues({ issues, row }: { issues: string[]; row?: number }) {
  const moreRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);

  const toggle = () => {
    if (pos) { setPos(null); return; }
    const r = moreRef.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(12, Math.min(r.right - POP_W, window.innerWidth - POP_W - 12));
    setPos(window.innerHeight - r.bottom > 260 ? { left, top: r.bottom + 6 } : { left, bottom: window.innerHeight - r.top + 6 });
  };

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !moreRef.current?.contains(t)) close();
    };
    const onScroll = (e: Event) => { if (!popRef.current?.contains(e.target as Node)) close(); };
    // Capture on window runs before the import popup's own Escape handler, so Escape closes only this card.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [pos]);

  if (!issues.length) return <MkPill tone="green" dot>Valid</MkPill>;
  return (
    <div className="ibp-iss">
      <MkPill tone="red" dot>{plural(issues.length, 'issue')}</MkPill>
      <ul>
        {issues.slice(0, SHOWN_ISSUES).map((m, i) => <li key={i}>{m}</li>)}
        {issues.length > SHOWN_ISSUES && (
          <li className="more">
            <button ref={moreRef} type="button" className={pos ? 'is-open' : undefined} aria-expanded={!!pos} onClick={toggle}>
              +{issues.length - SHOWN_ISSUES} more — view all
            </button>
          </li>
        )}
      </ul>
      {pos && createPortal(
        <div ref={popRef} className="ibp-isspop" role="dialog" aria-label="All issues" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: POP_W }}>
          <div className="ibp-isspop__hd">
            <MkPill tone="red" dot>{plural(issues.length, 'issue')}</MkPill>
            {row != null && <b>Row {row}</b>}
          </div>
          <ul className="ibp-isspop__list">
            {issues.map((m, i) => <li key={i}>{m}</li>)}
          </ul>
          <p className="ibp-isspop__ft">Fix these in the file and upload again — or download the error report.</p>
        </div>,
        document.body,
      )}
    </div>
  );
}

/* ═════ Step 2 review table (Product, Supplier, Customer / Consignee) ═════ */
const REVIEW_SR_W = 64;
const REVIEW_STATUS_W = 320;
/** A review column's width (px): wide enough for its template width and for its header text. */
const reviewColPx = (c: ImportCol) => Math.max(110, Math.round(c.w * 7), Math.round(c.h.length * 7.6 + (c.req ? 12 : 0) + 30));

/** Every checked row of the file: Sr No, the module's columns, then Status (Valid / its issues).
 *  The module passes only what differs: its columns, which of them are left-aligned, and how a cell reads. */
export function ImportReviewTable<R extends { issues: string[] }>({ rows, cols, leftCols, rowKey, srHint, srOf, cell, fill }: {
  rows: R[];
  cols: ImportCol[];
  /** Column keys shown left-aligned (text); the rest are centred. */
  leftCols: ReadonlySet<string>;
  rowKey: (r: R) => number | string;
  /** Hover text on the Sr No (where the row is in the file). */
  srHint: (r: R) => string;
  /** The row's number in the Excel file. When given, the first column is "Row" and shows it, so it matches the sheet and the error report. */
  srOf?: (r: R) => number;
  cell: (r: R, key: string) => ReactNode;
  /** Stretch to the popup's width; the space left over is shared between the columns in proportion to their widths. */
  fill?: boolean;
}) {
  const width = REVIEW_SR_W + cols.reduce((t, c) => t + reviewColPx(c), 0) + REVIEW_STATUS_W;
  const align = (k: string) => (leftCols.has(k) ? undefined : 'c');
  return (
    <div className="ibp-tw ibp-tw--wide">
      <table className="ibp-rtbl ibp-rtbl--wide" style={fill ? { width: '100%', minWidth: width } : { width }}>
        <colgroup>
          <col style={{ width: REVIEW_SR_W }} />
          {cols.map(c => <col key={c.k} style={{ width: reviewColPx(c) }} />)}
          <col style={{ width: REVIEW_STATUS_W }} />
        </colgroup>
        <thead>
          <tr>
            <th className="c">{srOf ? 'Row' : 'Sr. No'}</th>
            {cols.map(c => <th key={c.k} className={align(c.k)}>{c.h}{c.req && <i className="ibp-star">*</i>}</th>)}
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => (
            <tr key={rowKey(r)} className={r.issues.length ? 'is-bad' : undefined}>
              {/* 1, 2, 3… by default; with srOf the Excel row (header is row 1), as in the error report. */}
              <td className="c"><span className="ibp-sr" title={srHint(r)}>{srOf ? srOf(r) : idx + 1}</span></td>
              {cols.map(c => <td key={c.k} className={align(c.k)}>{cell(r, c.k)}</td>)}
              <td><ImportIssues issues={r.issues} row={srOf ? srOf(r) : idx + 1} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Checks the picked file's type and size; returns the message to show, or '' when it can be read. */
export function importFileProblem(f: File): string {
  if (!/\.(xlsx|csv)$/i.test(f.name)) {
    return /\.xls$/i.test(f.name) ? 'Old .xls files are not supported — open it in Excel and Save As .xlsx.' : 'Only Excel (.xlsx) or CSV files are supported.';
  }
  return f.size > MAX_BYTES ? 'File is larger than 5 MB.' : '';
}

export type ImportBulkPopupProps = {
  title: string;
  sub: ReactNode;
  /** One row's noun, lower case: "supplier", "product", "customer". */
  noun: string;
  onClose: () => void;
  /** Something is running (download, report, import): Close, Cancel, Escape and the other actions wait. */
  locked: boolean;
  /** Extra class on the overlay, for a module's own frame look (e.g. "ibc-ov"). */
  className?: string;
  /** Above Step 1, e.g. the Domestic / International choice. */
  top?: ReactNode;

  /* Step 1 */
  step1Title: string;
  step1Sub: string;
  downloaded: boolean;
  downloading: boolean;
  onDownload: () => void;
  preview: ReactNode;

  /* Step 2 */
  step2Sub: string;
  /** "the filled template" / "the filled Domestic template". */
  dropWhat?: string;
  /** Replaces the line under the drop zone title (default: file types, 5 MB, up to 500 records). */
  dropNote?: string;
  /** The file strip uses the error colours as soon as any row has errors, not only when no row is valid. */
  badWhenInvalid?: boolean;
  file: File | null;
  fileErr: string;
  /** Reading / checking / importing: the file card shows a spinner. */
  busy: boolean;
  /** Grey text after the file size, e.g. "12 supplier rows read". */
  fileLine: string;
  status: { cls: string; txt: string };
  /** The check is done: the result bar shows. */
  checked: boolean;
  valid: number;
  invalid: number;
  onPick: (f: File) => void;
  onClear: () => void;
  onErrorReport: () => void;
  reporting?: boolean;
  /** The review table (already wrapped in .ibp-tw), shown once rows are checked. */
  table?: ReactNode;

  /* Footer */
  onImport?: () => void;
  importing?: boolean;
  importDisabled: boolean;
};

export default function ImportBulkPopup(p: ImportBulkPopupProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const Noun = p.noun.charAt(0).toUpperCase() + p.noun.slice(1);

  const pickList = (list: FileList | null) => { const f = list?.[0]; if (f && !p.locked) p.onPick(f); };
  const resultBad = p.fileErr || (p.checked && (!p.valid || (!!p.badWhenInvalid && p.invalid > 0)));
  /* Hover text on Import: why it is off, or that rows with errors are skipped. */
  const importTitle = !p.checked ? 'Upload the filled template first' : !p.valid ? 'No valid rows to import'
    : p.invalid ? `Imports the ${plural(p.valid, 'valid row')}; ${plural(p.invalid, 'row')} with errors ${p.invalid === 1 ? 'is' : 'are'} skipped` : undefined;

  return (
    <MasterPopup size="wide" width={POPUP_W} className={`ibp-modal${p.className ? ` ${p.className}` : ''}`}
      icon={<Svg d={ICO.up} size={22} />} title={p.title} sub={p.sub} busy={p.locked} onClose={p.onClose}
      footerStart={<MasterPopupNote icon={<Svg d={ICO.info} size={13} />}>Columns marked <i className="ibp-star">*</i> are required</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={p.onClose} disabled={p.locked}>Cancel</MasterPopupButton>
        <MasterPopupButton primary disabled={p.importDisabled} title={importTitle} onClick={p.onImport} busy={p.importing}>
          <Svg d={ICO.up} /><span>{p.importing ? 'Importing…' : p.valid ? `Import ${plural(p.valid, Noun)}` : `Import ${many(Noun)}`}</span>
        </MasterPopupButton>
      </>}>
      {p.top}

      {/* Step 1 — download the template */}
      <MasterPopupCard icon={<Svg d={ICO.xls} />} title={p.step1Title} sub={p.step1Sub}
        actions={<>
          <span className={`ibp-st ${p.downloaded ? 'ibp-st--ok' : 'ibp-st--cur'}`}><i />{p.downloaded ? 'Downloaded' : 'Start here'}</span>
          <button type="button" className="ibp-tpl" onClick={p.onDownload} disabled={p.locked || p.busy} aria-busy={p.downloading}>
            <Svg d={ICO.dl} />{p.downloading ? 'Downloading…' : 'Download Template'}
          </button>
        </>}>
        {p.preview}
      </MasterPopupCard>

      {/* Step 2 — upload & review */}
      <MasterPopupCard icon={<Svg d={ICO.up} />} title="Step 2 · Upload & Review" sub={p.step2Sub}
        actions={<span className={`ibp-st${p.status.cls}`}><i />{p.status.txt}</span>}>
        <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={e => { pickList(e.target.files); e.target.value = ''; }} />
        {p.file ? (
          <div className={`ibp-drop has-file${resultBad ? ' is-bad' : p.checked ? ' is-ok' : ''}`} aria-busy={p.busy || undefined}>
            <span className="ibp-fic">{p.busy ? <span className="ibp-spin" /> : <Svg d={ICO.xls} size={20} />}</span>
            <div className="ibp-fx">
              <b>{p.file.name}</b>
              <small title={p.fileErr || undefined}>{(p.file.size / 1024).toFixed(1)} KB{p.fileLine ? ` · ${p.fileLine}` : ''}</small>
            </div>
            {p.checked && !p.fileErr && (
              <div className="ibp-res">
                <span className="ibp-res__ico"><Svg d={p.invalid ? ICO.alert : ICO.check} size={16} w={2.4} /></span>
                <span className="ibp-res__t">
                  <b>{p.invalid ? `${plural(p.invalid, 'row')} ${p.invalid === 1 ? 'has' : 'have'} errors and will be skipped` : `All ${plural(p.valid, 'row')} are valid and ready to import`}</b>
                  {p.invalid > 0 && <small>fix them in the file and upload again, or import the valid rows now.</small>}
                </span>
                {p.invalid > 0 && (
                  <button type="button" className="ibp-errdl" onClick={p.onErrorReport} disabled={p.locked} aria-busy={p.reporting}>
                    {p.reporting ? <span className="ibp-spin ibp-spin--sm" /> : <Svg d={ICO.dl} size={13} />}{p.reporting ? 'Preparing report…' : 'Download Error Report'}
                  </button>
                )}
              </div>
            )}
            <button type="button" className="ibp-rm" title="Remove file" aria-label="Remove file" onClick={p.onClear} disabled={p.locked}><Svg d={ICO.x} /></button>
          </div>
        ) : (
          <div className={`ibp-drop${over ? ' is-over' : ''}`} role="button" tabIndex={0} aria-disabled={p.locked || undefined}
            onClick={() => { if (!p.locked) fileRef.current?.click(); }}
            onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && !p.locked) { e.preventDefault(); fileRef.current?.click(); } }}
            onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); pickList(e.dataTransfer.files); }}>
            <span className="ibp-dic"><Svg d={ICO.up} size={22} /></span>
            <div className="ibp-dt">Drag &amp; drop {p.dropWhat ?? 'the filled template'} here or <u>browse</u></div>
            <div className="ibp-ds">{p.dropNote ?? <>Excel (.xlsx) or CSV · up to 5 MB · up to 500 {many(p.noun)}</>}</div>
          </div>
        )}

        {p.checked && p.table}
      </MasterPopupCard>
    </MasterPopup>
  );
}
