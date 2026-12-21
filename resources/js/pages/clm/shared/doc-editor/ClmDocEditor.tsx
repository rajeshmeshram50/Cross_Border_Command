import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { MasterIcon, MkSpin } from '../../../../components/master-kit';
import { DEFAULT_PAGE_SETUP, clmPageSize, useClmDocChrome, type ClmDocActions } from './ClmDocChrome';
import ClmDocRuler, { type ClmDocRulerProps } from './ClmDocRuler';
import { CTC_PAGINATED_EVENT, ctcRepaginate, setCtcSheet } from '../../operations/CtcRichEditor';
import { hfOnPage } from '../../../hrms/doc-templates/HeaderFooterPanel';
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

const SHEET_GAP = 24;
const INHERITED = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'textAlign'] as const;
const CLONE_DROP = '.tpl-hf-hint, .tpl-hf-bar, .tpl-title-drag-handle, .tpl-edit-hint, .tpl-popover-backdrop';

const cloneBand = (src: HTMLElement | null, into: HTMLElement) => {
  if (!src) return;
  const copy = src.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(CLONE_DROP).forEach(el => el.remove());
  const live = Array.from(src.querySelectorAll('input'));
  copy.querySelectorAll('input').forEach((el, i) => {
    const span = document.createElement('span');
    span.textContent = live[i]?.value ?? '';
    span.style.cssText = el.style.cssText;
    el.replaceWith(span);
  });
  copy.querySelectorAll('[contenteditable]').forEach(el => el.setAttribute('contenteditable', 'false'));
  copy.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
  copy.removeAttribute('data-hf-off');
  copy.removeAttribute('title');
  copy.setAttribute('aria-hidden', 'true');
  const base = src.parentElement ? getComputedStyle(src.parentElement) : null;
  if (base) INHERITED.forEach(p => { into.style[p] = base[p]; });
  into.appendChild(copy);
  into.title = src.title;
  into.ondblclick = () => src.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
};

const scopeOf = (el: HTMLElement | null) => ({ pages: el?.dataset.hfPages, custom_pages: el?.dataset.hfCustom });

const onPage = (el: HTMLElement | null, page: number) => !!el && hfOnPage(scopeOf(el), page);

const scrollerOf = (el: HTMLElement) => {
  for (let n = el.parentElement; n; n = n.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(n).overflowY)) return n;
  }
  return null;
};

const lockScroll = () => {
  const els = [document.documentElement, document.body];
  const prev = els.map(el => el.style.overflow);
  els.forEach(el => { el.style.overflow = 'hidden'; });
  return () => els.forEach((el, i) => { el.style.overflow = prev[i]; });
};

export default function ClmDocEditor({
  eyebrow, title = 'Draft Document Content', sub, icon = PEN, chips, editor = null, actions,
  paneIcon, paneTitle = 'Document Editor', paneSub, paneActions, side, ruler,
  note, noteOk, saving, blockKeys, returnLabel = 'Save & Return',
  onCancel, onReturn, onSaveShortcut, children,
}: Props) {
  const chrome = useClmDocChrome(editor, actions);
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
    const t = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
    return () => window.clearTimeout(t);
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
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!editor || !canvas || !paged) return;
    const shell = canvas.querySelector<HTMLElement>('.tpl-page-shell.is-page');
    const head = shell?.querySelector<HTMLElement>(':scope > .tpl-page-header') ?? null;
    const foot = shell?.querySelector<HTMLElement>(':scope > .tpl-page-footer') ?? null;
    let stamp = 0;
    let frame = 0;
    const register = () => setCtcSheet(canvas, {
      pageHeight: sheet.h,
      gap: SHEET_GAP,
      head, foot,
      stamp: String(stamp),
      paint: (band, page, total) => {
        if (onPage(foot, page)) cloneBand(foot, band.foot);
        if (onPage(head, page + 1)) cloneBand(head, band.head);
        band.foot.querySelectorAll('.tpl-page-num').forEach(el => { el.textContent = pageLabel.current?.(page, total) ?? String(page); });
      },
    });
    const scroller = shell ? scrollerOf(shell) : null;
    let liveFrame = 0;
    let margin = '';
    const live = () => {
      cancelAnimationFrame(liveFrame);
      liveFrame = requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        const gaps = Array.from(canvas.querySelectorAll<HTMLElement>('.ctcte-sg-gap')).map(g => g.getBoundingClientRect().top);
        const total = gaps.length + 1;
        const hr = head?.getBoundingClientRect();
        const fr = foot?.getBoundingClientRect();
        const topPage = hr ? 1 + gaps.filter(t => t < hr.bottom).length : 1;
        const bottomPage = fr ? 1 + gaps.filter(t => t < fr.top).length : total;
        head?.toggleAttribute('data-hf-off', !onPage(head, topPage));
        foot?.toggleAttribute('data-hf-off', !onPage(foot, bottomPage));
        const label = pageLabel.current?.(bottomPage, total) ?? String(bottomPage);
        foot?.querySelectorAll('.tpl-page-num').forEach(el => { if (el.textContent !== label) el.textContent = label; });
        const next = `${Math.round((hr?.height ?? 0) + 8)}/${Math.round((fr?.height ?? 0) + 8)}`;
        if (next !== margin) {
          margin = next;
          editor.view.setProps({ scrollMargin: { top: Math.round((hr?.height ?? 0) + 8), bottom: Math.round((fr?.height ?? 0) + 8), left: 5, right: 5 } });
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
    const ro = new ResizeObserver(() => ctcRepaginate(editor));
    ro.observe(editor.view.dom);
    const dom = editor.view.dom;
    scroller?.addEventListener('scroll', live, { passive: true });
    dom.addEventListener(CTC_PAGINATED_EVENT, live);
    window.addEventListener('resize', live);
    live();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(liveFrame);
      mo.disconnect();
      ro.disconnect();
      scroller?.removeEventListener('scroll', live);
      dom.removeEventListener(CTC_PAGINATED_EVENT, live);
      window.removeEventListener('resize', live);
      head?.removeAttribute('data-hf-off');
      foot?.removeAttribute('data-hf-off');
      setCtcSheet(canvas, null);
      if (!editor.isDestroyed) {
        if (margin) editor.view.setProps({ scrollMargin: 5 });
        ctcRepaginate(editor);
      }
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
    <div className="cde" role="dialog" aria-modal="true" aria-label={title}>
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
          <button type="button" className="cde-x" title="Cancel" aria-label="Cancel" disabled={saving} onClick={onCancel}>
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
                  {MasterIcon.chevronRight()}
                </button>
              </div>
              <div className="cde-pane__bd cde-pane__bd--side">{side.body}</div>
            </section>
            <button type="button" className="cde-rail" title={`Show ${side.title}`} onClick={() => setSideHidden(false)}>
              <span className="cde-rail__ic">{side.icon}</span>
              <span className="cde-rail__t">{side.title}</span>
              <span className="cde-rail__ar">{MasterIcon.chevronLeft()}</span>
            </button>
          </>
        )}
      </main>

      <footer className="cde-ft">
        <span className={`cde-ft__note${noteOk ? ' is-ok' : ''}`}>{noteOk ? MasterIcon.check() : MasterIcon.info()}<span>{note}</span></span>
        <button type="button" className="cde-btn" disabled={saving} onClick={onReturn}>
          {saving ? <MkSpin /> : MasterIcon.check()}{returnLabel}
        </button>
      </footer>
      {chrome.menus}
      {chrome.dialogs}
    </div>,
    document.body,
  );
}
