import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ICO, Svg } from './importPreview';
import './import-bulk.css';

/* The shared Import Bulk popup (Figma "pbi" / "sbi" / "cbi"): one frame for every module's bulk import.
   It draws the header, Step 1 (download the template + its preview), Step 2 (drop zone, file card, check
   result, error report, review table) and the footer, locks the page behind and closes on Escape.
   A module passes only what is its own: texts, the template preview, the review table and the actions
   (download, check, error report, import). Styles: import-bulk.css (ibp-). */

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const SHOWN_ISSUES = 3;
const MAX_BYTES = 5 * 1024 * 1024;

const POP_W = 340;

/** Status cell of a review row: "N issues" with the first three messages, or "Valid". "+N more" opens a
    card listing every issue of the row; it closes on an outside click, any scroll, resize or Escape. */
export function ImportIssues({ issues, row }: { issues: string[]; row?: number }) {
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

  if (!issues.length) return <span className="ibp-pill ibp-pill--ok"><i />Valid</span>;
  return (
    <div className="ibp-iss">
      <span className="ibp-pill ibp-pill--bad"><i />{plural(issues.length, 'issue')}</span>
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
            <span className="ibp-pill ibp-pill--bad"><i />{plural(issues.length, 'issue')}</span>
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
  /** Hover text on Import, e.g. why it is off. */
  importTitle?: string;
};

export default function ImportBulkPopup(p: ImportBulkPopupProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const Noun = p.noun.charAt(0).toUpperCase() + p.noun.slice(1);

  // Page behind stays still while the popup is open (html too, or it still scrolls); Escape closes.
  const { onClose, locked } = p;
  useEffect(() => {
    const { documentElement: html, body } = document;
    const prev = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !locked) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; window.removeEventListener('keydown', onKey); };
  }, [onClose, locked]);

  const pickList = (list: FileList | null) => { const f = list?.[0]; if (f) p.onPick(f); };
  const resultBad = p.fileErr || (p.checked && !p.valid);

  return createPortal(
    <div className={`ibp-ov${p.className ? ` ${p.className}` : ''}`}>
      <div className="ibp-modal" role="dialog" aria-modal="true" aria-labelledby="ibp-title">
        <div className="ibp-hd">
          <div className="ibp-hd__ico"><Svg d={ICO.up} size={22} /></div>
          <div className="ibp-hd__mid">
            <div className="ibp-hd__t" id="ibp-title">{p.title}</div>
            <div className="ibp-hd__s">{p.sub}</div>
          </div>
          <button type="button" className="ibp-hd__x" onClick={p.onClose} disabled={p.locked} aria-label="Close"><Svg d={ICO.x} size={15} /></button>
        </div>

        <div className="ibp-bd">
          {p.top}

          {/* Step 1 — download the template */}
          <div className="ibp-card">
            <div className="ibp-sec">
              <span className="ibp-sec__ico"><Svg d={ICO.xls} /></span>
              <div className="ibp-sec__t">
                <b>{p.step1Title}</b>
                <small>{p.step1Sub}</small>
              </div>
              <span className={`ibp-st ${p.downloaded ? 'ibp-st--ok' : 'ibp-st--cur'}`}><i />{p.downloaded ? 'Downloaded' : 'Start here'}</span>
              <button type="button" className="ibp-tpl" onClick={p.onDownload} disabled={p.locked} aria-busy={p.downloading}>
                <Svg d={ICO.dl} />{p.downloading ? 'Downloading…' : 'Download Template'}
              </button>
            </div>
            {p.preview}
          </div>

          {/* Step 2 — upload & review */}
          <div className="ibp-card">
            <div className="ibp-sec">
              <span className="ibp-sec__ico"><Svg d={ICO.up} /></span>
              <div className="ibp-sec__t">
                <b>Step 2 · Upload &amp; Review</b>
                <small>{p.step2Sub}</small>
              </div>
              <span className={`ibp-st${p.status.cls}`}><i />{p.status.txt}</span>
            </div>
            <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={e => { pickList(e.target.files); e.target.value = ''; }} />
            {p.file ? (
              <div className={`ibp-drop has-file${resultBad ? ' is-bad' : p.checked ? ' is-ok' : ''}`} aria-busy={p.busy || undefined}>
                <span className="ibp-fic">{p.busy ? <span className="ibp-spin" /> : <Svg d={ICO.xls} size={20} />}</span>
                <div className="ibp-fx">
                  <b>{p.file.name}</b>
                  <small title={p.fileErr || undefined}>{(p.file.size / 1024).toFixed(1)} KB{p.fileLine ? ` · ${p.fileLine}` : ''}</small>
                </div>
                {/* Figma: the check result sits in the same bar, after a divider */}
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
              <div className={`ibp-drop${over ? ' is-over' : ''}`} role="button" tabIndex={0}
                onClick={() => fileRef.current?.click()}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
                onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={e => { e.preventDefault(); setOver(false); pickList(e.dataTransfer.files); }}>
                <span className="ibp-dic"><Svg d={ICO.up} size={22} /></span>
                <div className="ibp-dt">Drag &amp; drop {p.dropWhat ?? 'the filled template'} here or <u>browse</u></div>
                <div className="ibp-ds">Excel (.xlsx) or CSV · up to 5 MB · up to 500 {p.noun}s</div>
              </div>
            )}

            {p.checked && p.table}
          </div>
        </div>

        <div className="ibp-ft">
          <span className="ibp-ft__note"><Svg d={ICO.info} size={13} />Columns marked <b className="ibp-chip" aria-label="star"><Svg d={ICO.star} size={10} w={2.6} /></b> are required</span>
          <div className="ibp-ft__b">
            <button type="button" className="ibp-btn ibp-btn--g" onClick={p.onClose} disabled={p.locked}>Cancel</button>
            <button type="button" className="ibp-btn ibp-btn--p" disabled={p.importDisabled} title={p.importTitle} onClick={p.onImport} aria-busy={p.importing}>
              <Svg d={ICO.up} /><span>{p.importing ? 'Importing…' : p.valid ? `Import ${plural(p.valid, Noun)}` : `Import ${Noun}s`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
