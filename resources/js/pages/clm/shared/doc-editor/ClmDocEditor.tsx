import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { MasterIcon, MkSpin } from '../../../../components/master-kit';
import { DEFAULT_PAGE_SETUP, clmPageSize, useClmDocChrome, type ClmDocActions, type ClmDocHf } from './ClmDocChrome';
import ClmDocRuler, { type ClmDocRulerProps } from './ClmDocRuler';
import { CTC_PAGINATED_EVENT, ctcRepaginate, setCtcSheet, type CtcMargins } from '../../operations/CtcRichEditor';
import { hfOnPage } from '../../../hrms/doc-templates/HeaderFooterPanel';
import { useCtcProofMarks } from '../../operations/ctcProofMarks';
import './clm-doc-editor.css';

export type ClmDocChip = {
  icon: ReactNode;
  label: string;
  value?: string | null;
  sub?: string | null;
  accent?: boolean;
};

export type ClmDocSide = {
  icon: ReactNode;
  title: string;
  sub?: string;
  body: ReactNode;
};

type Props = {
  eyebrow: string;
  title?: string;
  sub?: string;
  icon?: ReactNode;
  chips: ClmDocChip[];
  editor?: Editor | null;
  actions?: ClmDocActions;
  paneIcon: ReactNode;
  paneTitle?: string;
  paneSub?: ReactNode;
  paneActions?: ReactNode;
  side?: ClmDocSide;
  ruler?: ClmDocRulerProps;
  note: ReactNode;
  noteOk?: boolean;
  saving?: boolean;
  blockKeys?: boolean;
  returnLabel?: string;
  /** CTC (CS-4251 / CS-4267): every text button in the editor at 11.5px; other modules keep theirs. */
  ctc?: boolean;
  /** CTC: the contract's own names (title, parties, drafter) the spelling marks never flag. */
  proofNames?: (string | null | undefined)[];
  onCancel: () => void;
  onReturn: () => void;
  onSaveShortcut?: () => void;
  children: ReactNode;
};

const PEN = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
  </svg>
);

const chevrons = (size: number, points: [string, string]) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points={points[0]} />
    <polyline points={points[1]} />
  </svg>
);
const HIDE_SIDE = chevrons(15, ['9 18 15 12 9 6', '15 18 21 12 15 6']);
const SHOW_SIDE = chevrons(14, ['15 18 9 12 15 6', '9 18 3 12 9 6']);

const SHEET_GAP = 24;
const HF_MIN_H = 28;
const PDF_EDGE = 25;
const PDF_FOOT = 54;
const PDF_LEAD = 18;

const pdfHeaderTop = (hf: ClmDocHf | undefined, margins: CtcMargins | undefined) => {
  if (!hf) return PDF_EDGE;
  // A cleared header title / subtitle is saved as null (Laravel turns '' into null), and a
  // default value only covers undefined: null.split() crashed the full page editor (TD-014).
  const title = String(hf.header[0] ?? '');
  const subtitle = String(hf.header[1] ?? '');
  const cellW = (794 - (margins?.left ?? 25) - (margins?.right ?? 25) - 28) * 0.51;
  const lines = (text: string, charW: number) => {
    const per = Math.max(1, Math.floor(cellW / charW));
    return text.split(/\r\n|\r|\n/).reduce((n, l) => n + Math.max(1, Math.ceil(l.length / per)), 0);
  };
  const titleBlock = hf.header.length ? lines(title, 10) * 21 + (subtitle ? lines(subtitle, 6.6) * 16 : 0) + 4 : 0;
  const logo = hf.logo ? Math.max(24, Math.min(200, hf.logoH ?? 62)) : 0;
  return PDF_EDGE + Math.max(logo, titleBlock) + 32;
};
const scrollerOf = (el: HTMLElement | null): HTMLElement | null => {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
};

const setText = (el: Element, text: string) => {
  const node = el.firstChild;
  if (node && node.nodeType === Node.TEXT_NODE && !node.nextSibling) {
    if (node.nodeValue !== text) node.nodeValue = text;
  } else if (el.textContent !== text) {
    el.textContent = text;
  }
};

const scopeOf = (el: HTMLElement | null) => ({ pages: el?.dataset.hfPages, custom_pages: el?.dataset.hfCustom });

const onPage = (el: HTMLElement | null, page: number) => !!el && hfOnPage(scopeOf(el), page);

const lockScroll = () => {
  const els = [document.documentElement, document.body];
  const prev = els.map(el => el.style.overflow);
  els.forEach(el => { el.style.overflow = 'hidden'; });
  return () => els.forEach((el, i) => { el.style.overflow = prev[i]; });
};

export function ClmDocUploadLabel({ replace }: { replace: boolean }) {
  return (
    <span className={`cde-up__t${replace ? ' is-rep' : ''}`}>
      <span>Upload Word Document</span>
      <span>Replace Word Document</span>
    </span>
  );
}

export default function ClmDocEditor({
  eyebrow, title = 'Draft Document Content', sub, icon = PEN, chips, editor = null, actions,
  paneIcon, paneTitle = 'Document Editor', paneSub, paneActions, side, ruler,
  note, noteOk, saving, blockKeys, returnLabel = 'Save & Return', ctc = false, proofNames,
  onCancel, onReturn, onSaveShortcut, children,
}: Props) {
  const chrome = useClmDocChrome(editor, actions);
  // CS-4268: CTC only — Trade Docs / Agreements keep the browser spellcheck.
  useCtcProofMarks(ctc ? editor : null, chrome.spell, proofNames ?? []);
  const [sideHidden, setSideHidden] = useState(() => window.innerWidth <= 1100);
  const canvasRef = useRef<HTMLDivElement>(null);
  const keys = useRef({ onCancel, onSaveShortcut, saving, blockKeys, chrome });
  keys.current = { onCancel, onSaveShortcut, saving, blockKeys, chrome };

  useEffect(lockScroll, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (k.blockKeys || k.chrome.dialogOpen) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!k.saving) k.onSaveShortcut?.();
        return;
      }
      if (k.chrome.onKey(e)) { e.preventDefault(); return; }
      if (k.chrome.escUsed(e)) return;
      if (e.key === 'Escape' && k.chrome.findOpen) { e.preventDefault(); k.chrome.closeFind(); return; }
      if (e.key !== 'Escape' || k.saving) return;
      e.preventDefault();
      k.onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const f = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return () => cancelAnimationFrame(f);
  }, [sideHidden]);

  const [canvasW, setCanvasW] = useState(0);
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCanvasW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [editor]);

  const setup = actions?.page?.setup ?? DEFAULT_PAGE_SETUP;
  const sheet = clmPageSize(setup);
  const pageLabel = useRef(actions?.pageLabel);
  pageLabel.current = actions?.pageLabel;
  const paged = !!actions?.hf;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!editor || !canvas || !paged) return;
    const shell = canvas.querySelector<HTMLElement>('.tpl-page-shell.is-page');
    const head = shell?.querySelector<HTMLElement>(':scope > .tpl-page-header') ?? null;
    const foot = shell?.querySelector<HTMLElement>(':scope > .tpl-page-footer') ?? null;
    let stamp = 0;
    let frame = 0;
    const register = () => {
      const a = actionsRef.current;
      const top = pdfHeaderTop(a?.hf?.(), a?.page?.margins);
      const firstBox = head?.querySelector<HTMLElement>(':scope > .tpl-hf-first');
      const lead = PDF_LEAD + (head && firstBox ? Math.max(0, Math.round(firstBox.offsetTop + firstBox.offsetHeight - head.offsetHeight)) : 0);
      canvas.style.setProperty('--cde-pt', `${Math.max(0, top - (head?.offsetHeight ?? 0)) + lead}px`);
      canvas.style.setProperty('--cde-pb', `${Math.max(0, PDF_FOOT - (foot?.offsetHeight ?? 0))}px`);
      setCtcSheet(canvas, {
      pageHeight: sheet.h,
      gap: SHEET_GAP,
      head, foot,
      stamp: String(stamp),
      lead,
      });
    };
    const scroller = scrollerOf(shell ?? null);
    let margin = '';
    let liveFrame = 0;
    const live = () => {
      cancelAnimationFrame(liveFrame);
      liveFrame = requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        const gaps = Array.from(canvas.querySelectorAll('.ctcte-sg-gap'), el => el.getBoundingClientRect().top);
        const total = gaps.length + 1;
        const hr = head?.getBoundingClientRect();
        const fr = foot?.getBoundingClientRect();
        const topPage = 1 + (hr ? gaps.filter(t => t < hr.bottom).length : 0);
        const bottomPage = 1 + (fr ? gaps.filter(t => t < fr.top).length : 0);
        const top = Math.round((head?.hasAttribute('data-hf-min') ? HF_MIN_H : hr?.height ?? 0) + 8);
        const bottom = Math.round((foot?.hasAttribute('data-hf-min') ? HF_MIN_H : fr?.height ?? 0) + 8);
        const headOff = !onPage(head, topPage);
        const footOff = !onPage(foot, bottomPage);
        if (head && head.hasAttribute('data-hf-off') !== headOff) head.toggleAttribute('data-hf-off', headOff);
        const firstOn = topPage === 1 && !!head?.querySelector(':scope > .tpl-hf-first');
        if (head && head.hasAttribute('data-hf-first') !== firstOn) head.toggleAttribute('data-hf-first', firstOn);
        if (foot && foot.hasAttribute('data-hf-off') !== footOff) foot.toggleAttribute('data-hf-off', footOff);
        const label = pageLabel.current?.(bottomPage, total) ?? String(bottomPage);
        foot?.querySelectorAll('.tpl-page-num').forEach(el => setText(el, label));
        if (margin !== `${top}|${bottom}`) {
          margin = `${top}|${bottom}`;
          editor.view.setProps({ scrollMargin: { top, bottom, left: 5, right: 5 } });
        }
        mo.takeRecords();
      });
    };
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { stamp += 1; register(); ctcRepaginate(editor); live(); });
    };
    register();
    ctcRepaginate(editor);
    const mo = new MutationObserver(refresh);
    [head, foot].forEach(el => el && mo.observe(el, { subtree: true, childList: true, characterData: true, attributes: true }));
    let size = '';
    const ro = new ResizeObserver(() => {
      const el = editor.view.dom as HTMLElement;
      const next = `${Math.round(el.offsetWidth)}x${Math.round(el.offsetHeight)}`;
      if (next === size) return;
      size = next;
      ctcRepaginate(editor);
    });
    ro.observe(editor.view.dom);
    const dom = editor.view.dom;
    dom.addEventListener(CTC_PAGINATED_EVENT, live);
    scroller?.addEventListener('scroll', live, { passive: true });
    window.addEventListener('resize', live);
    live();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(liveFrame);
      mo.disconnect();
      ro.disconnect();
      dom.removeEventListener(CTC_PAGINATED_EVENT, live);
      scroller?.removeEventListener('scroll', live);
      window.removeEventListener('resize', live);
      if (!editor.isDestroyed) editor.view.setProps({ scrollMargin: 5 });
      head?.removeAttribute('data-hf-off');
      head?.removeAttribute('data-hf-first');
      foot?.removeAttribute('data-hf-off');
      setCtcSheet(canvas, null);
      if (!editor.isDestroyed) ctcRepaginate(editor);
    };
  }, [editor, paged, sheet.h]);

  const zoom = chrome.zoom === 'fit'
    ? (canvasW ? Math.max(0.3, Math.min(2, (canvasW - 48) / sheet.w)) : 1)
    : chrome.zoom;
  const canvasVars = {
    '--cde-zoom': zoom,
    '--cde-pw': `${sheet.w}px`,
    '--cde-ph': `${sheet.h}px`,
    '--cde-pc': setup.bg,
  } as CSSProperties;

  return createPortal(
    <div className={ctc ? 'cde cde--ctc' : 'cde'} role="dialog" aria-modal="true" aria-label={title}>
      <header className="cde-hd">
        <div className="cde-hd__top">
          <span className="cde-hd__ico">{icon}</span>
          <div className="cde-hd__t">
            <span className="cde-eyebrow">{eyebrow}</span>
            <b>{title}</b>
            {sub && <small title={sub}>{sub}</small>}
          </div>
          <div className="cde-refs">
            {chips.map(c => (
              <div key={c.label} className={`cde-ref${c.accent ? ' cde-ref--accent' : ''}`}>
                <span className="cde-ref__ic">{c.icon}</span>
                <div>
                  <small>{c.label}</small>
                  <b title={c.value || undefined}>{c.value || <span className="cde-na">—</span>}</b>
                  {c.sub && <em title={c.sub}>{c.sub}</em>}
                </div>
              </div>
            ))}
          </div>
          <button type="button" className="cde-x" title="Close (Esc)" aria-label="Close" disabled={saving} onClick={onCancel}>
            {MasterIcon.x()}
          </button>
        </div>
      </header>

      <main className={`cde-bd${side ? '' : ' is-solo'}${sideHidden ? ' is-hid' : ''}`}>
        <section className="cde-pane cde-pane--ed">
          <div className="cde-pane__hd cde-pane__hd--ed">
            <span className="cde-pane__ic cde-pane__ic--lg">{paneIcon}</span>
            <div className="cde-pane__tt">
              <div className="cde-edttl"><b>{paneTitle}</b>{paneSub}</div>
              {editor && chrome.menuBar}
            </div>
            {paneActions}
          </div>
          <div className="cde-pane__bd cde-pane__bd--ed">
            {editor && chrome.toolbar}
            {editor && ruler && chrome.showRuler && <ClmDocRuler {...ruler} pageW={sheet.w} canvasRef={canvasRef} watch={`${zoom}|${sideHidden}|${sheet.w}|${!!chrome.outline}`} />}
            <div className="cde-area">
              {chrome.outline}
              <div className={`cde-canvas${chrome.readOnly ? ' is-ro' : ''}`} ref={canvasRef} style={canvasVars}>{chrome.find}{children}</div>
              {chrome.wcBadge}
            </div>
          </div>
        </section>

        {side && (
          <>
            <section className="cde-pane cde-pane--side" aria-hidden={sideHidden}>
              <div className="cde-pane__hd">
                <span className="cde-pane__ic">{side.icon}</span>
                <div className="cde-pane__tt">
                  <b>{side.title}</b>
                  {side.sub && <small title={side.sub}>{side.sub}</small>}
                </div>
                <button type="button" className="cde-hide" title={`Hide ${side.title}`} onClick={() => setSideHidden(true)}>
                  {HIDE_SIDE}
                </button>
              </div>
              <div className="cde-pane__bd cde-pane__bd--side">{side.body}</div>
            </section>
            <button type="button" className="cde-rail" title={`Show ${side.title}`} onClick={() => setSideHidden(false)}>
              <span className="cde-rail__ic">{side.icon}</span>
              <span className="cde-rail__t">{side.title}</span>
              <span className="cde-rail__ar">{SHOW_SIDE}</span>
            </button>
          </>
        )}
      </main>

      <footer className="cde-ft">
        <span className={`cde-ft__note${noteOk ? ' is-ok' : ''}`}>{noteOk ? MasterIcon.check() : MasterIcon.info()}<span>{note}</span></span>
        <button type="button" className="cde-btn" disabled={saving} onClick={onReturn}>
          {saving ? <MkSpin /> : MasterIcon.save()}{returnLabel}
        </button>
      </footer>
      {chrome.menus}
      {chrome.dialogs}
    </div>,
    document.body,
  );
}
