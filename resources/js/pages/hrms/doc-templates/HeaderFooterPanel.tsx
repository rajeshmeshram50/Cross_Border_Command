import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { MasterPopupCard } from '../../../components/master-kit';

// ── Types ────────────────────────────────────────────────────────────────────
// Note: 'space-between' kept in the union for back-compat with rows saved by
// the first version of this component. The UI now only exposes left/center/right
// — `align` controls *text alignment within the title block*. Container layout
// is driven by `logo_pos` / `title_pos` (free drag).
export type HeaderAlign = 'left' | 'center' | 'right' | 'space-between';
export type FooterAlign = 'left' | 'center' | 'right';

export interface PointPct { x: number; y: number }

export interface HeaderConfig {
  logo_path: string | null;     // storage path (resolved via /storage/{path})
  logo_url: string | null;      // public URL (cached so we don't re-resolve)
  title: string;
  subtitle: string;
  title_html?: string;
  subtitle_html?: string;
  align: HeaderAlign;           // text alignment WITHIN the title block
  logo_pos: PointPct;           // free position inside the header (% of container, center anchor)
  title_pos: PointPct;
  background: string;
  text_color: string;
  show_logo: boolean;
  show_title: boolean;
  logo_height?: number;         // px — clamped 24-200, width auto-scales (legacy rows: undefined → 62)
  pages?: HfPageScope;
  custom_pages?: string;
  edge_in?: number;
  first_page?: HfFirstPage;
}

export type HfFirstPage = Pick<HeaderConfig, 'title' | 'subtitle' | 'title_html' | 'subtitle_html' | 'show_logo' | 'show_title' | 'logo_path' | 'logo_url' | 'logo_height'> & { note?: string; note_html?: string };
const hfAlignIn = (x: number, start: number, end: number): 'left' | 'center' | 'right' => {
  const rel = ((x - start) / Math.max(1, end - start)) * 100;
  return rel <= 33.34 ? 'left' : rel >= 66.66 ? 'right' : 'center';
};

export type PageNumberFormat = 'N' | 'Page N' | 'Page N of M' | 'N / M';
export type HfPageScope = 'all' | 'first' | 'custom';

export const HF_CUSTOM_PAGES_MAX = 60;
const HF_PAGE_LIMIT = 2000;
export const HF_SKIP_FIRST = `2-${HF_PAGE_LIMIT}`;
export const HF_EDGE_BASE_IN = 0.5;
export const hfSkipsFirst = (cfg: { pages?: HfPageScope | string | null; custom_pages?: string | null }) =>
  cfg.pages === 'custom' && (cfg.custom_pages || '').replace(/\s/g, '') === HF_SKIP_FIRST;
export const hfFirstPageOn = (header: HeaderConfig, footer: FooterConfig) =>
  !!header.first_page || (hfSkipsFirst(header) && hfSkipsFirst(footer));
export function hfSetFirstPage(header: HeaderConfig, footer: FooterConfig, on: boolean): { header: HeaderConfig; footer: FooterConfig } {
  const { first_page: current, ...rest } = header;
  const plainHeader: HeaderConfig = hfSkipsFirst(rest) ? { ...rest, pages: 'all', custom_pages: '' } : rest;
  const plainFooter: FooterConfig = hfSkipsFirst(footer) ? { ...footer, pages: 'all', custom_pages: '' } : footer;
  if (!on) return { header: plainHeader, footer: plainFooter };
  const first_page = current ?? {
    title: header.title, subtitle: header.subtitle, title_html: header.title_html, subtitle_html: header.subtitle_html,
    show_logo: header.show_logo, show_title: header.show_title,
    logo_path: header.logo_path, logo_url: header.logo_url, logo_height: header.logo_height, note: '',
  };
  return { header: { ...plainHeader, pages: 'all', custom_pages: '', first_page }, footer: plainFooter };
}
const hfEdgeExtra = (edge?: number) => (edge && edge > HF_EDGE_BASE_IN ? Math.round((edge - HF_EDGE_BASE_IN) * 96) : 0);

export function parseHfPages(str: string | null | undefined): number[] {
  const out = new Set<number>();
  const text = (str || '').replace(/\s*-\s*/g, '-');
  for (const part of text.split(/[\s,]+/)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) continue;
    let a = Number(m[1]);
    let b = m[2] === undefined ? a : Number(m[2]);
    if (a > b) [a, b] = [b, a];
    a = Math.max(1, a);
    b = Math.min(HF_PAGE_LIMIT, b);
    for (let p = a; p <= b; p++) out.add(p);
  }
  return [...out].sort((x, y) => x - y);
}

export function hfOnPage(cfg: { pages?: HfPageScope | string | null; custom_pages?: string | null }, page: number): boolean {
  if (cfg.pages === 'first') return page === 1;
  if (cfg.pages === 'custom') return parseHfPages(cfg.custom_pages).includes(page);
  return true;
}

export interface FooterConfig {
  text: string;
  align: FooterAlign;
  background: string;
  text_color: string;
  show_page_number: boolean;
  page_number_align: FooterAlign;   // independent from `align` so number + text can sit in different cells
  page_number_format: PageNumberFormat;
  pages?: HfPageScope;
  custom_pages?: string;
  edge_in?: number;
}

// Default positions match the old "space-between" layout — logo on the left,
// title block on the right, both vertically centred. Center-anchored (so 0
// keeps an item at the left edge, 100 at the right edge, 50 centres it).
export function hfCommitEdit() {
  const el = document.activeElement;
  if (el instanceof HTMLElement && el.classList.contains('tpl-editable')) el.blur();
}

export const DEFAULT_HEADER: HeaderConfig = {
  logo_path: null,
  logo_url:  null,
  title:     'Company Name',
  subtitle:  'Confidential',
  align:     'right',
  logo_pos:  { x: 10, y: 50 },
  title_pos: { x: 88, y: 50 },
  background: '#ffffff',
  text_color: '#111827',
  show_logo:  true,
  show_title: true,
  logo_height: 62,
};

// Allowed pixel range for the user-configurable logo height. The lower bound
// keeps the image legible; the upper bound prevents the user from accidentally
// blowing the header up to fill the entire page.
export const LOGO_HEIGHT_MIN = 24;
export const LOGO_HEIGHT_MAX = 200;
export const LOGO_HEIGHT_DEFAULT = 62;

export const DEFAULT_FOOTER: FooterConfig = {
  text:       'Company Name Pvt. Ltd.  |  Confidential',
  align:      'center',
  background: '#ffffff',
  text_color: '#6b7280',
  // Page number lives in its own cell of the 3-column footer so it can sit
  // alongside (or apart from) the main footer text without clashing.
  show_page_number:    true,
  page_number_align:   'right',
  page_number_format:  'Page N of M',
};

// Fixed visual heights — exposed so the parent / DOCX exporter can stay aligned.
export const HEADER_HEIGHT = 90;
export const FOOTER_HEIGHT = 50;

// Max characters for the single-line footer text. The footer band is a fixed
// 50px-high, 3-column strip; without a cap a long paste runs off the edge (and
// would overflow the same way in the exported DOCX footer). 64 fits a
// "Company Name Pvt. Ltd. | Confidential" style line while staying inside the
// centre column — at the previous 120 the text still ran under the page-number
// cell and got clipped mid-word.
export const FOOTER_TEXT_MAX = 64;

// Max characters for the header title / subtitle. The title block is centre-
// anchored and capped at 60% of the header width, so an uncapped string wraps
// into a tall stack that overlaps the logo and spills past the 90px header
// band. Higher than FOOTER_TEXT_MAX because the header block is multi-line and
// two-field (title + subtitle), so it has the vertical room the single-line
// footer strip does not.
export const HEADER_TEXT_MAX = 75;
export const HF_NOTE_MAX = 2000;

const HF_CLIP: React.CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const HF_WRAP: React.CSSProperties = { whiteSpace: 'pre-line', overflowWrap: 'anywhere' };

const HF_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+\s*)?\))$/i;
const hfEsc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const hfPlainHtml = (t: string) => hfEsc(t).replace(/\r\n|\r|\n/g, '<br>');

function hfCleanHtml(root: HTMLElement): string {
  let out = '';
  const color = (v: string | null | undefined) => {
    const c = (v || '').trim();
    return HF_COLOR.test(c) && !/^rgba\([^)]*,\s*0\s*\)$/i.test(c) ? c : '';
  };
  const walk = (node: Node) => {
    node.childNodes.forEach(n => {
      if (n.nodeType === Node.TEXT_NODE) { out += hfEsc(n.textContent || ''); return; }
      if (!(n instanceof HTMLElement)) return;
      const tag = n.tagName;
      if (tag === 'BR') { out += '<br>'; return; }
      const block = tag === 'DIV' || tag === 'P';
      if (block && out !== '' && !out.endsWith('<br>')) out += '<br>';
      const st = n.style;
      const weight = st.fontWeight;
      const b = tag === 'B' || tag === 'STRONG' || weight === 'bold' || weight === 'bolder' || Number(weight) >= 600;
      const i = tag === 'I' || tag === 'EM' || st.fontStyle === 'italic';
      const u = tag === 'U' || /underline/.test(st.textDecoration || st.textDecorationLine || '');
      const fg = color(tag === 'FONT' ? n.getAttribute('color') : null) || color(st.color);
      const bg = color(st.backgroundColor);
      const css = [fg && `color: ${fg}`, bg && `background-color: ${bg}`].filter(Boolean).join('; ');
      const open = (css ? `<span style="${css}">` : '') + (b ? '<b>' : '') + (i ? '<i>' : '') + (u ? '<u>' : '');
      const close = (u ? '</u>' : '') + (i ? '</i>' : '') + (b ? '</b>' : '') + (css ? '</span>' : '');
      out += open;
      walk(n);
      out += close;
    });
  };
  walk(root);
  out = out.replace(/(<br>)+$/, '').replace(/<(b|i|u)><\/\1>|<span style="[^"]*"><\/span>/g, '');
  return /<(b|i|u|span)\b/.test(out) ? out : '';
}

// ── Component ────────────────────────────────────────────────────────────────
/**
 * Page-style preview: fixed-height header on top, fixed-height footer at the
 * bottom, and whatever the parent passes as `children` (the Tiptap editor) in
 * the middle. Clicking a zone opens an inline edit panel for that zone's
 * content + styling.
 */
const HfSkin = createContext(false);

export default function HeaderFooterPanel({
  header, setHeader,
  footer, setFooter,
  readOnly = false,
  fillHeight = false,
  uploadLogoEndpoint = '/hr-document-templates/upload-header-logo',
  pageWidth,
  pageMargins,
  pageChrome = false,
  skin,
  pageColor,
  hfRequest,
  pageTotal,
  pageScope = false,
  minimizable = false,
  onSave,
  children,
}: {
  header: HeaderConfig;
  setHeader: (next: HeaderConfig) => void;
  footer: FooterConfig;
  setFooter: (next: FooterConfig) => void;
  readOnly?: boolean;
  /* Make the shell fill its parent's height instead of growing with content.
   *
   * ONLY for callers whose parent already has a definite height and does its
   * own scrolling — TemplateEditor's pageWrapper, where the editor column is
   * a grid row. Everyone else puts this shell INSIDE a scroller (the CLM CTC
   * draft's .ctc-mid-scroll, the Trade Document draft's .tdw-editor-scroll)
   * and needs the shell to grow with the document, or the scroller has
   * nothing to scroll and overflow:hidden clips the page — which strands the
   * footer band in the middle of the text. It is off by default for exactly
   * that reason: filling was made unconditional once and broke both drafts. */
  fillHeight?: boolean;
  /* API path that accepts a multipart `logo` file and returns
   * { path, url }. Defaults to the HR Document Templates endpoint so the
   * existing caller stays untouched; the CLM Trade Document draft passes
   * its own `/clm/trade-doc-library/upload-header-logo` so the file lands
   * under that module's tenant folder. */
  uploadLogoEndpoint?: string;
  /* Print-accurate mode: render the header/footer the way the PDF actually
   * renders them, at the printed page width (px).
   *
   * dompdf cannot do the free-drag percentages this panel emits, so
   * clm-signature-document.blade.php collapses them into a fixed two-column
   * table — logo in a 45% cell, title block in a 55% cell, side chosen by
   * logo_pos.x <= 50. The editor meanwhile drew both at their exact
   * percentages inside a band as wide as the window. Two different rules over
   * the same data: on screen the logo and the company name overlapped in the
   * middle, in the PDF they sat on opposite sides of the page (QA #11).
   *
   * With this set the editor follows the PDF's rule instead of its own. The
   * logo stays draggable — dragging past the halfway mark swaps the sides,
   * which is the only thing the PDF can honour anyway.
   *
   * Opt-in: the HR template editor renders through a different PDF path and
   * keeps free positioning. */
  pageWidth?: number;
  /** Page margins in px, so the band's content column is inset exactly as the
   *  PDF's @page box insets it. Defaults to the blade's own 25px. */
  pageMargins?: { left: number; right: number };
  pageChrome?: boolean;
  skin?: 'clm';
  pageColor?: string;
  hfRequest?: { zone: 'header' | 'footer'; n: number; settings?: boolean };
  pageTotal?: number;
  pageScope?: boolean;
  minimizable?: boolean;
  onSave?: () => Promise<boolean>;
  children: ReactNode;
}) {
  const [openZone, setOpenZone] = useState<'header' | 'footer' | null>(null);
  const [hfMode, setHfMode] = useState<'header' | 'footer' | null>(null);
  const [hfMin, setHfMin] = useState({ header: false, footer: false });
  const [noteLen, setNoteLen] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const lockedWarnAt = useRef(0);
  const [hfSaving, setHfSaving] = useState(false);
  const [editFirst, setEditFirst] = useState(false);
  const firstNoteRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const footerInputRef = useRef<HTMLInputElement | null>(null);
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  // True while a header logo is being uploaded — drives the spinner on the
  // Replace/Upload Logo button and disables Update so the popover can't close
  // (losing the file) before the upload finishes.
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoTarget = useRef<'main' | 'first'>('main');
  const chooseLogo = (target: 'main' | 'first') => {
    logoTarget.current = target;
    fileRef.current?.click();
  };

  const uploadLogo = async (file: File) => {
    const fd = new FormData();
    fd.append('logo', file);
    setUploadingLogo(true);
    const started = Date.now();
    try {
      const { data } = await api.post(uploadLogoEndpoint, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const logo = { logo_path: data.path || null, logo_url: data.url || null, show_logo: true };
      setHeader(logoTarget.current === 'first' && header.first_page
        ? { ...header, first_page: { ...header.first_page, ...logo } }
        : { ...header, ...logo });
      toast.success('Logo uploaded', 'Header now uses this image.');
    } catch (err: any) {
      toast.error('Upload failed', err?.response?.data?.message || 'Please try again.');
    } finally {
      // Keep the loader on screen for at least ~600ms so a fast (local) upload
      // doesn't just flash — the spinner + blocked controls stay perceptible.
      const elapsed = Date.now() - started;
      if (elapsed < 600) await new Promise(res => setTimeout(res, 600 - elapsed));
      setUploadingLogo(false);
    }
  };

  // Normalise position values — pre-drag rows may have undefined / out-of-range
  // values, especially older rows saved before this column existed.
  const logoPos = clampPoint(header.logo_pos);
  const titlePos = clampPoint(header.title_pos);
  /* Print-accurate mode: size the header/footer bands to the printed page so
     the drag percentages mean the same thing here and in the PDF. */
  const printMode = !!pageWidth;
  const pageML = pageMargins?.left  ?? 25;
  const pageMR = pageMargins?.right ?? 25;

  /* Settle both items onto the geometry the PDF will actually use.
   *
   * Drag stays completely free — you move the logo and the title anywhere, and
   * they follow the mouse. On RELEASE they land where the document will print
   * them, which is the whole point of the ticket: the draft and the download
   * have to agree. Without this the editor could show them overlapping in the
   * middle of the band while the PDF laid them out side by side (QA #11).
   *
   * The arithmetic is deliberately the same as clm-signature-document.blade.php:
   * split at the midpoint between the two, alignment measured inside the cell
   * each one landed in. Vertical goes to 50 because the PDF's cells are
   * vertical-align: middle and have no other option.
   *
   * Only runs in printMode — the HR template editor prints through a different
   * path and keeps unrestricted placement. */
  const snapToPrintGeometry = (which: 'logo' | 'title', moved: PointPct) => {
    const container = posBox();
    if (!container) return;
    const contentW = Math.max(1, container.clientWidth);
    const logoW  = logoElRef.current?.getBoundingClientRect().width ?? 0;
    const titleW = titleBlockRef.current?.getBoundingClientRect().width ?? 0;

    const lx = which === 'logo'  ? moved.x : logoPos.x;
    const tx = which === 'title' ? moved.x : titlePos.x;
    const logoFirst = lx <= tx;
    const split = clamp((Math.min(lx, tx) + Math.max(lx, tx)) / 2, 25, 75);
    const cellOf = (isFirst: boolean): [number, number] => isFirst ? [0, split] : [split, 100];
    const alignIn = (x: number, [a, b]: [number, number]) => {
      const rel = ((x - a) / Math.max(1, b - a)) * 100;
      return rel <= 33.34 ? 'left' : rel >= 66.66 ? 'right' : 'center';
    };
    // Convert the item's cell + alignment back into the centre-anchored
    // percentage this panel positions with.
    const centreFor = (x: number, cell: [number, number], widthPx: number) => {
      const half = (widthPx / 2 / contentW) * 100;
      const a = alignIn(x, cell);
      if (a === 'left')  return cell[0] + half;
      if (a === 'right') return cell[1] - half;
      return (cell[0] + cell[1]) / 2;
    };
    setHeader({
      ...header,
      logo_pos:  { x: clamp(centreFor(lx, cellOf(logoFirst),  logoW),  0, 100), y: 50 },
      title_pos: { x: clamp(centreFor(tx, cellOf(!logoFirst), titleW), 0, 100), y: 50 },
    });
  };

  // Drag handlers — return a mousedown handler that pins the dragged item
  // to the cursor inside the header container. Updates are throttled by
  // React's normal batching; positions are stored as percentages so the
  // layout scales when the container resizes.
  const headerRef = useRef<HTMLDivElement | null>(null);
  const headerBoxRef = useRef<HTMLDivElement | null>(null);
  const posBox = () => (printMode ? headerBoxRef.current : headerRef.current);
  /* Which item is under the pointer right now.
     The edge snap below is a RESTING rule, not a dragging one: applied live it
     made the item jump to an edge the instant the pointer crossed a third
     boundary, so dragging vertically threw it sideways. While dragging, the raw
     position is used and the item simply follows the mouse; the snap re-applies
     when the button is released. */
  const [dragging, setDragging] = useState<'logo' | 'title' | null>(null);
  // Latest position produced by the in-flight drag, read once on release.
  const lastDragRef = useRef<PointPct | null>(null);
  // True for the click that follows a drag, so it does not open the settings.
  const draggedRef = useRef(false);

  const startDrag = (which: 'logo' | 'title') => (e: React.MouseEvent) => {
    if (readOnly || (pageChrome && hfMode !== 'header')) return;
    if (e.button !== 0) return;
    draggedRef.current = false;
    e.preventDefault();
    // Stop the wrapper's onClick from interpreting this as "open settings".
    e.stopPropagation();

    const container = posBox();
    if (!container) return;

    // The item we actually move is the center-anchored box that carries the
    // `data-tpl-no-popover` flag. For the title that's the block *containing*
    // the small drag handle (e.currentTarget) — not the handle itself — so we
    // walk up to it; for the logo it's the mousedown target directly.
    const node = (e.currentTarget as HTMLElement).closest('[data-tpl-no-popover="1"]') as HTMLElement | null;

    const start = which === 'logo' ? logoPos : titlePos;
    const startMouseX = e.clientX;
    const startMouseY = e.clientY;

    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const dxPct = ((ev.clientX - startMouseX) / Math.max(1, rect.width)) * 100;
      const dyPct = ((ev.clientY - startMouseY) / Math.max(1, rect.height)) * 100;
      // The item is center-anchored (translate(-50%,-50%)), so clamping the
      // center to 0–100 still lets half of it spill past the edges. Clamp to
      // the item's half-size instead so its bounding box stays fully inside the
      // header. If the item is wider/taller than the container, just centre it.
      const nodeRect = node?.getBoundingClientRect();
      const halfWPct = nodeRect ? (nodeRect.width  / 2 / Math.max(1, rect.width))  * 100 : 0;
      const halfHPct = nodeRect ? (nodeRect.height / 2 / Math.max(1, rect.height)) * 100 : 0;
      const boundedX = halfWPct >= 50 ? 50 : clamp(start.x + dxPct, halfWPct, 100 - halfWPct);
      const boundedY = halfHPct >= 50 ? 50 : clamp(start.y + dyPct, halfHPct, 100 - halfHPct);
      const next: PointPct = { x: boundedX, y: boundedY };
      lastDragRef.current = next;
      if (which === 'logo')  setHeader({ ...header, logo_pos: next });
      else                   setHeader({ ...header, title_pos: next });
    };
    const onUp = () => {
      setDragging(null);
      /* A drag that ends off the logo — which is most of them, since the point
         is to move it somewhere else — fires its click on the band, and the
         band opens Header Settings. Remember that a drag just happened so that
         click can be ignored. */
      if (lastDragRef.current) draggedRef.current = true;
      // Settle onto the printed geometry (printMode only); a click with no
      // movement leaves everything exactly as it was.
      if (printMode && lastDragRef.current) snapToPrintGeometry(which, lastDragRef.current);
      lastDragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.userSelect = '';
    };
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    setDragging(which);
    window.addEventListener('mouseup', onUp);
  };

  // Resolve & clamp the configured logo height — falls back to the legacy
  // baked-in value (HEADER_HEIGHT - 28) so rows saved before this field
  // existed keep rendering identically.
  const logoHeightPx = clamp(
    typeof header.logo_height === 'number' ? header.logo_height : LOGO_HEIGHT_DEFAULT,
    LOGO_HEIGHT_MIN, LOGO_HEIGHT_MAX,
  );

  /* The title block is absolutely positioned, so — unlike the logo, whose
     height is a known config value — it contributes nothing to the header's
     own height. A multi-line title therefore never grew the band: being
     centre-anchored it overflowed equally above and below, and the shell's
     overflow:hidden clipped the top. Measure the rendered block and feed it
     into minHeight, mirroring what logoHeightPx already does for the logo. */
  const titleBlockRef = useRef<HTMLDivElement | null>(null);
  const [titleBlockH, setTitleBlockH] = useState(0);
  useEffect(() => {
    const el = titleBlockRef.current;
    if (!el) { setTitleBlockH(0); return; }
    const measure = () => setTitleBlockH(el.offsetHeight);
    measure();
    // Observes wrap changes from every source — typing, font/align changes,
    // dragging (maxWidth is derived from title_pos), and container resize.
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [header.show_title]);

  /* @param halfPx  Half the item's widest possible rendered width. When given,
   *   the item's centre is clamped so that half cannot fall outside the band.
   *
   * Items are CENTRE-anchored (translate(-50%,-50%)), so half of one sits to
   * the LEFT of pos.x. pos.x is a percentage but the item's width is in pixels,
   * so as the header narrows — which is exactly what opening the Live PDF pane
   * does to the editor column — that percentage shrinks in px while the item
   * does not, and the band's overflow:hidden cuts the overhang off. The logo
   * lost its left edge that way; the title block already guards against the
   * same thing with a maxWidth cap.
   *
   * clamp() keeps it in pure CSS, so it re-solves on every resize with no
   * measurement and no observer — and no observer means no feedback loop. */
  /* The logo's ACTUAL rendered half-width, measured.
   *
   * The clamp below needs to know how far the logo reaches either side of its
   * centre. Using its maximum POSSIBLE width instead — max(180, height*3) —
   * over-insets every logo narrower than that, which showed up as a permanent
   * empty gap down the left of the header even when nothing was at risk of
   * being cut. Measuring means the clamp only moves the logo when it genuinely
   * would not fit.
   *
   * Observing the logo is safe here: this effect changes the element's
   * POSITION, never its size, so it cannot re-trigger its own observer. The
   * equality guard stops sub-pixel churn from re-rendering on every frame. */
  const logoElRef = useRef<HTMLDivElement>(null);
  const [logoHalfPx, setLogoHalfPx] = useState<number | undefined>(undefined);
  useEffect(() => {
    const el = logoElRef.current;
    if (!el) { setLogoHalfPx(undefined); return; }
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (!w) return;
      const half = w / 2;
      setLogoHalfPx(prev => (prev !== undefined && Math.abs(prev - half) < 0.5) ? prev : half);
    };
    measure();
    const ro = 'ResizeObserver' in window ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [header.logo_url, header.show_logo, logoHeightPx]);

  /* Horizontal placement for an item whose position is stored as a PERCENT but
     whose width is in PIXELS.
   *
   * A percentage alone is the wrong unit here: at x=10 the logo sits 86px from
   * the edge in a full-width editor and 0px once the Live PDF pane halves it,
   * so the same template looked differently aligned depending on what else was
   * open.
   *
   * The DOCX exporter already snaps logo alignment to THIRDS — left, centre or
   * right — so a proportional on-screen position was showing something Word
   * would never reproduce. Matching that here makes the preview honest and
   * fixes the drift at the same time: the outer thirds pin to their edge and
   * only the middle third stays proportional. */
  const edgeSnappedLeft = (pos: PointPct, halfPx?: number, live = false): string => {
    if (!halfPx) return `${pos.x}%`;
    // Mid-drag: follow the pointer, only kept inside the band.
    if (live) return `clamp(${halfPx}px, ${pos.x}%, calc(100% - ${halfPx}px))`;
    if (pos.x <= 33.34) return `${halfPx}px`;                        // left edge
    if (pos.x >= 66.66) return `calc(100% - ${halfPx}px)`;           // right edge
    return `clamp(${halfPx}px, ${pos.x}%, calc(100% - ${halfPx}px))`; // middle
  };

  const draggableItemStyle = (pos: PointPct, halfPx?: number, live = false): React.CSSProperties => ({
    position: 'absolute',
    left: edgeSnappedLeft(pos, halfPx, live),
    top:  `${pos.y}%`,
    transform: 'translate(-50%, -50%)',
    /* Intrinsic width, capped at the band — never "whatever is left".
       An absolutely positioned box with only `left` set sizes itself from the
       space remaining to its right, and the logo inside is capped at 100% OF
       THAT. Dragging the logo rightwards therefore squeezed it: less room →
       narrower logo → smaller measured half-width → the clamp let it go
       further right → narrower still. It ended as a 1px sliver at the edge,
       which read as the logo vanishing. max-content breaks the loop; the 100%
       cap still scales a logo wider than the band itself. */
    width: 'max-content',
    maxWidth: '100%',
    cursor: readOnly ? 'default' : 'grab',
    userSelect: 'none',
    touchAction: 'none',
  });

  /* Same thirds rule as the logo, but for a block whose width is set by its
     TEXT rather than measured — so it pins with left/right instead of a
     half-width offset, and grows inwards from the edge it is pinned to. */
  const edgePinnedStyle = (pos: PointPct, live = false): React.CSSProperties => {
    const base: React.CSSProperties = {
      position: 'absolute',
      top: `${pos.y}%`,
      cursor: readOnly ? 'default' : 'grab',
      userSelect: 'none',
      touchAction: 'none',
    };
    // Mid-drag: plain centre anchoring, so the block tracks the pointer.
    if (live) return { ...base, left: `${pos.x}%`, transform: 'translate(-50%, -50%)' };
    if (pos.x <= 33.34) return { ...base, left: 0, transform: 'translateY(-50%)' };
    if (pos.x >= 66.66) return { ...base, right: 0, transform: 'translateY(-50%)' };
    return { ...base, left: `${pos.x}%`, transform: 'translate(-50%, -50%)' };
  };

  const editingHeader = !pageChrome || hfMode === 'header';

  const first = pageScope ? header.first_page : undefined;
  const firstLogoPx = first ? clamp(first.logo_height ?? LOGO_HEIGHT_DEFAULT, LOGO_HEIGHT_MIN, LOGO_HEIGHT_MAX) : 0;
  const firstLogo = first?.show_logo && first.logo_url ? first.logo_url : null;
  const logoOnLeft = logoPos.x <= titlePos.x;
  const splitPct = clamp((Math.min(logoPos.x, titlePos.x) + Math.max(logoPos.x, titlePos.x)) / 2, 25, 75);
  const titleCellPct = logoOnLeft ? 100 - splitPct : splitPct;
  const leftAlign = hfAlignIn(Math.min(logoPos.x, titlePos.x), 0, splitPct);
  const rightAlign = hfAlignIn(Math.max(logoPos.x, titlePos.x), splitPct, 100);
  const firstLogoAlign = logoOnLeft ? leftAlign : rightAlign;
  const firstTitleAlign = logoOnLeft ? rightAlign : leftAlign;
  const editingFirst = !!first && editFirst && hfMode === 'header';
  const firstNoteLen = noteLen ?? (first?.note ?? '').length;
  useEffect(() => { setNoteLen(null); }, [first?.note, editingFirst]);
  const firstNoteShown = !!first && (editingFirst || !!first.note);
  const firstLogoShown = !!first?.show_logo && (!!firstLogo || editingFirst);

  const bandBg = (c: string) => (pageColor && /^#(fff|ffffff)$/i.test(c.trim()) ? pageColor : c);

  useEffect(() => { if (readOnly) { setHfMode(null); setOpenZone(null); } }, [readOnly]);

  const enterHf = (zone: 'header' | 'footer') => {
    if (readOnly) return;
    if (zone === 'header' && !header.show_title) setHeader({ ...header, show_title: true });
    setEditFirst(false);
    setHfMode(zone);
  };

  useEffect(() => { if (hfMode) setHfMin(m => (m[hfMode] ? { ...m, [hfMode]: false } : m)); }, [hfMode]);
  const minOn = (zone: 'header' | 'footer') => minimizable && hfMin[zone] && hfMode !== zone;
  const hfMinBar = (zone: 'header' | 'footer') => {
    const min = minOn(zone);
    const name = zone === 'header' ? 'Header' : 'Footer';
    const up = (zone === 'header') !== min;
    return (
      <div className="tpl-hf-min" onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
        {min && (
          <span className="tpl-hf-min__l" title={zone === 'header' ? header.title || name : undefined}>
            <b>{name}</b>{zone === 'header' ? header.title : <span className="tpl-page-num">{formatPageNumber(footer.page_number_format, 1, pageTotal ?? 1)}</span>}
          </span>
        )}
        <button type="button" className="tpl-hf-min__b" title={min ? `Show the ${name.toLowerCase()}` : `Minimize the ${name.toLowerCase()}`} aria-label={min ? `Show the ${name.toLowerCase()}` : `Minimize the ${name.toLowerCase()}`}
          onClick={() => setHfMin(m => ({ ...m, [zone]: !min }))}>
          <i className={up ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'} />
        </button>
      </div>
    );
  };

  const enterRef = useRef(enterHf);
  enterRef.current = enterHf;
  useEffect(() => {
    if (!pageChrome || !hfRequest) return;
    enterRef.current(hfRequest.zone);
    if (hfRequest.settings && !readOnly) setOpenZone(hfRequest.zone);
  }, [pageChrome, hfRequest, readOnly]);
  const headExtra = pageChrome ? hfEdgeExtra(header.edge_in) : 0;
  const footExtra = pageChrome ? hfEdgeExtra(footer.edge_in) : 0;

  useEffect(() => {
    if (hfMode === 'footer') { footerInputRef.current?.focus(); return; }
    if (hfMode !== 'header') return;
    const t = window.setTimeout(() => {
      const el = (editFirst ? firstNoteRef.current : titleBlockRef.current)?.querySelector<HTMLElement>('.tpl-editable');
      if (!el) return;
      el.focus();
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
    }, 0);
    return () => window.clearTimeout(t);
  }, [hfMode, editFirst]);

  useEffect(() => {
    if (!hfMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (openZone) { setOpenZone(null); return; }
      (document.activeElement as HTMLElement | null)?.blur();
      setHfMode(null);
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('.tpl-popover-backdrop, .tpl-hf-bar, [data-hf-keep]')) return;
      const band = hfMode === 'header' ? headerRef.current : footerRef.current;
      if (band?.contains(t)) return;
      setHfMode(null);
    };
    const onLocked = (e: MouseEvent) => {
      const b = bodyRef.current?.getBoundingClientRect();
      if (!b || e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) return;
      if ((e.target as HTMLElement).closest('.tpl-page-header, .tpl-page-footer, .tpl-hf-bar, .tpl-popover-backdrop, [data-hf-keep]')) return;
      const now = Date.now();
      if (now - lockedWarnAt.current < 4000) return;
      lockedWarnAt.current = now;
      toast.warning(`The ${hfMode} is open for editing`, `Click Save or Close on the ${hfMode} bar to edit the page.`);
    };
    const lockBody = skin === 'clm' && pageChrome;
    window.addEventListener('keydown', onKey, true);
    if (skin !== 'clm') document.addEventListener('mousedown', onDown, true);
    if (lockBody) document.addEventListener('mousedown', onLocked, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('mousedown', onLocked, true);
    };
  }, [hfMode, openZone, skin, pageChrome, toast]);

  const hfBar = (zone: 'header' | 'footer') => (
    <div className={`tpl-hf-bar tpl-hf-bar--${zone === 'header' ? 'h' : 'f'}`} onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      <span className="tpl-hf-bar__l"><i className={zone === 'header' ? 'ri-layout-top-2-line' : 'ri-layout-bottom-2-line'} />{zone === 'header' ? 'Header' : 'Footer'}</span>
      {pageScope ? (
        <label className="tpl-hf-bar__cb" title="Give page 1 its own header, set in Options">
          <input type="checkbox" checked={hfFirstPageOn(header, footer)} onChange={e => {
            const next = hfSetFirstPage(header, footer, e.target.checked);
            setHeader(next.header);
            if (next.footer !== footer) setFooter(next.footer);
            setEditFirst(e.target.checked);
          }} /><span>Different first page</span>
        </label>
      ) : (
        <label className="tpl-hf-bar__cb" title="Different first page is not printed yet — it needs backend support">
          <input type="checkbox" disabled /><span>Different first page</span>
        </label>
      )}
      <button type="button" className="tpl-hf-bar__b" onClick={() => setOpenZone(zone)}>Options<i className="ri-arrow-down-s-line" /></button>
      {onSave && (
        <button type="button" className="tpl-hf-bar__b tpl-hf-bar__b--save" title="Save the draft" disabled={hfSaving}
          onClick={async () => { setHfSaving(true); const ok = await onSave(); setHfSaving(false); if (ok) setHfMode(null); }}>
          <i className="ri-save-3-line" />{hfSaving ? 'Saving…' : 'Save'}
        </button>
      )}
      <button type="button" className="tpl-hf-bar__b" title="Close header and footer (Esc)" onClick={() => setHfMode(null)}><i className="ri-close-line" />Close</button>
      {zone === 'header' && editingFirst && (
        <span className={`tpl-hf-bar__n${firstNoteLen >= HF_NOTE_MAX ? ' is-over' : ''}`} title="Characters used in the text under the logo">
          {firstNoteLen.toLocaleString('en-IN')} / {HF_NOTE_MAX.toLocaleString('en-IN')}
        </span>
      )}
    </div>
  );

  return (
    /* height:100% + column flex — only under fillHeight. The shell is a CHILD
       of the editor column in TemplateEditor's pageWrapper, and that column
       has a definite height from the grid row; without passing it down the
       body sized to its content, leaving the editor a short box with dead
       space under it and the footer stranded at the bottom.
       Off by default: inside a scroller (CTC / Trade Document drafts) a fixed
       height plus overflow:hidden stops the page growing with the document,
       so the scroller has nothing to scroll and the footer lands mid-text. */
    <div className={`tpl-page-shell${pageChrome ? ' is-page' : ''}${pageChrome && hfMode ? ` is-hfe is-hfe-${hfMode}` : ''}`} style={pageChrome ? undefined : { border: '1px solid #e5e7eb', borderRadius: 12, background: '#fff', overflow: 'hidden', ...(fillHeight ? { height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 } : null) }}>
      <HfpDarkStyles />
      {/* HEADER zone — min-height (grows to fit multi-line title), absolute
          children, free drag. Title + subtitle are inline-editable. */}
      <div
        ref={headerRef}
        className={`tpl-page-header${editingFirst ? ' is-first-edit' : ''}`}
        data-hf-pages={pageScope ? header.pages || 'all' : undefined}
        data-hf-custom={pageScope ? header.custom_pages || '' : undefined}
        data-hf-min={minOn('header') ? '' : undefined}
        onClick={(e) => {
          // Only open the settings popover when the click landed on the
          // empty header backdrop — not on the title/subtitle (which is
          // inline-editable) or the logo (which is draggable).
          if (readOnly || pageChrome) return;
          if ((e.target as HTMLElement).closest('[data-tpl-no-popover="1"]')) return;
          // The click that ends a drag is not a click on the backdrop.
          if (draggedRef.current) { draggedRef.current = false; return; }
          setOpenZone(openZone === 'header' ? null : 'header');
        }}
        onDoubleClick={pageChrome && hfMode !== 'header' ? () => {
          if (first && !readOnly && headerRef.current?.hasAttribute('data-hf-first')) { setEditFirst(true); setHfMode('header'); }
          else enterHf('header');
        } : undefined}
        title={readOnly ? '' : pageChrome ? (hfMode === 'header' || minOn('header') ? '' : 'Double-click to edit the header') : 'Drag the logo / title; click any empty area to edit settings'}
        style={{
          // Grow the header to fit whichever of the logo / title is taller.
          // +28 keeps the same vertical breathing room the baked-in value used
          // to provide. Without the titleBlockH term a wrapped title spills out
          // of the band and gets clipped.
          minHeight: Math.max(HEADER_HEIGHT, logoHeightPx + 28, titleBlockH + 28) + headExtra,
          background: bandBg(header.background), color: header.text_color,
          borderBottom: pageChrome ? undefined : '2px solid #f3f4f6',
          borderTop: headExtra ? `${headExtra}px solid ${bandBg(header.background)}` : undefined,
          cursor: readOnly || pageChrome ? 'default' : 'pointer',
          position: 'relative',
          paddingTop: pageChrome ? 14 : 32, paddingBottom: 12,
          backgroundImage: readOnly || pageChrome ? undefined :
            // Faint dotted grid so the user can see the drop zone & alignment.
            'radial-gradient(circle, rgba(99,102,241,0.10) 1px, transparent 1px)',
          backgroundSize: '14px 14px',
          /* Print-accurate geometry: the band IS the page, inset by the real
             @page margins plus .page-header's own 14px. Free drag is untouched —
             logo_pos / title_pos stay percentages, they are now percentages of
             the same box the PDF measures against, so a position set here lands
             in the same place there. */
          ...(printMode ? {
            maxWidth: pageWidth, marginLeft: 'auto', marginRight: 'auto',
            boxSizing: 'border-box' as const,
            paddingLeft: pageML + 14, paddingRight: pageMR + 14,
          } : null),
        }}
      >
        <div ref={headerBoxRef} className="tpl-hf-main" style={printMode ? { position: 'absolute', top: 0, bottom: 0, left: pageML + 14, right: pageMR + 14 } : { display: 'contents' }}>
          {header.show_logo && (
            <div
              onMouseDown={startDrag('logo')}
              data-tpl-no-popover="1"
              ref={logoElRef}
              style={draggableItemStyle(logoPos, logoHalfPx, dragging === 'logo')}
              title={readOnly ? '' : 'Drag to reposition logo'}
            >
              {header.logo_url ? (
                <img src={header.logo_url} alt="logo" draggable={false}
                  /* min() with 100% is the last resort: a logo wider than the
                     band itself cannot be positioned out of trouble, so it is
                     scaled down to fit instead of being cut. objectFit keeps the
                     aspect ratio either way. */
                  style={{ height: logoHeightPx, maxWidth: `min(${Math.max(180, logoHeightPx * 3)}px, 100%)`, objectFit: 'contain', pointerEvents: 'none' }} />
              ) : (
                <div className="tpl-logo-placeholder" style={{ width: Math.max(72, logoHeightPx * 1.8), maxWidth: '100%', height: logoHeightPx, borderRadius: 6, border: '2px dashed #cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', fontSize: 11, fontWeight: 700, letterSpacing: 1, background: '#f8fafc', pointerEvents: 'none' }}>
                  LOGO
                </div>
              )}
            </div>
          )}
          {header.show_title && (
            <div
              ref={titleBlockRef}
              data-tpl-no-popover="1"
              style={{
                ...edgePinnedStyle(titlePos, dragging === 'title'),
                cursor: readOnly ? 'default' : 'text',
                textAlign: (header.align === 'left' || header.align === 'center' || header.align === 'right') ? header.align : 'right',
                /* Width available to the title.
                 *
                 * It used to be capped at 2 × the distance from titlePos to the
                 * nearest edge, because a CENTRE-anchored block cannot reach
                 * further than that without spilling out of the (overflow:hidden)
                 * band. At the default x=88 that is 24% — a quarter of the header,
                 * and a quarter of a SHRINKING header once the Live PDF pane opens,
                 * which is what truncated the company name to "Inorbvict
                 * Healthcare India P…".
                 *
                 * In the outer thirds the block is edge-pinned rather than
                 * centred (see edgeSnappedLeft), so that constraint no longer
                 * applies: it can use everything the logo is not occupying. The
                 * logo's measured width plus a 24px gutter is exactly that. */
                maxWidth: (titlePos.x <= 33.34 || titlePos.x >= 66.66) && logoHalfPx
                  ? `calc(100% - ${Math.round(logoHalfPx * 2) + 24}px)`
                  : `${Math.min(60, 2 * Math.min(titlePos.x, 100 - titlePos.x))}%`,
                boxSizing: 'border-box',
                overflowWrap: 'anywhere',
              }}
              title={readOnly ? '' : 'Click to edit, or drag the handle to reposition'}
            >
              {!readOnly && editingHeader && (
                <span
                  onMouseDown={startDrag('title')}
                  className="tpl-title-drag-handle"
                  title="Drag to reposition"
                  style={{
                    position: 'absolute', top: pageChrome ? 0 : -10, left: pageChrome ? -30 : -10,
                    width: 22, height: 22, borderRadius: 6,
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    cursor: 'grab', fontSize: 12,
                    ...(pageChrome ? null : { background: 'rgba(99,102,241,0.15)', color: '#4338ca', border: '1px solid rgba(99,102,241,0.30)' }),
                  }}
                >
                  <i className="ri-drag-move-2-line" />
                </span>
              )}
              <EditableText
                value={header.title}
                rich={pageChrome}
                html={header.title_html}
                placeholder={pageChrome ? '[Type here]' : 'Company Name'}
                readOnly={readOnly || !editingHeader}
                maxLength={HEADER_TEXT_MAX}
                titleAttr={!pageChrome && (header.title || '').length > 18 ? header.title : undefined}
                onChange={(v, h) => setHeader({ ...header, title: v.slice(0, HEADER_TEXT_MAX), title_html: h })}
                /* Single-line with an ellipsis instead of wrapping to 2–3 lines in
                   the narrow title block; hover shows the full name. While editing,
                   contentEditable scrolls horizontally so the caret stays visible. */
                style={{ fontWeight: 800, fontSize: 16, lineHeight: 1.3, maxWidth: '100%', ...(pageChrome ? HF_WRAP : HF_CLIP) }}
              />
              <EditableText
                value={header.subtitle}
                rich={pageChrome}
                html={header.subtitle_html}
                placeholder="Subtitle (optional)"
                readOnly={readOnly || !editingHeader}
                maxLength={HEADER_TEXT_MAX}
                titleAttr={!pageChrome && (header.subtitle || '').length > 18 ? header.subtitle : undefined}
                onChange={(v, h) => setHeader({ ...header, subtitle: v.slice(0, HEADER_TEXT_MAX), subtitle_html: h })}
                style={{ fontSize: 11.5, opacity: 0.7, marginTop: 2, maxWidth: '100%', ...(pageChrome ? HF_WRAP : HF_CLIP) }}
              />
            </div>
          )}
        </div>
        {first && (
          <div className={`tpl-hf-first${editingFirst ? ' is-edit' : ''}`} aria-hidden={editingFirst ? undefined : true}
            style={{
              position: 'absolute', top: 0, left: printMode ? pageML + 14 : 0, right: printMode ? pageMR + 14 : 0,
              minHeight: '100%', boxSizing: 'border-box', padding: `${pageChrome ? 14 : 32}px 0 12px`,
              display: 'flex', flexWrap: 'wrap', flexDirection: logoOnLeft ? 'row' : 'row-reverse', alignItems: 'center', alignContent: firstNoteShown ? 'flex-start' : 'center',
              background: bandBg(header.background),
            }}>
            <div style={{ width: `${100 - titleCellPct}%`, minWidth: 0, textAlign: firstLogoAlign }}>
              {firstLogoShown && (
                <span className="tpl-hf-first__logo" role={editingFirst ? 'button' : undefined}
                  title={editingFirst ? 'Drag to move the logo, click to change the page 1 logo' : undefined}
                  onMouseDown={editingFirst ? startDrag('logo') : undefined}
                  onClick={editingFirst ? () => {
                    if (draggedRef.current) { draggedRef.current = false; return; }
                    chooseLogo('first');
                  } : undefined}
                  style={{ display: 'block', width: 'max-content', maxWidth: '100%', cursor: editingFirst ? 'grab' : 'default', margin: firstLogoAlign === 'right' ? '0 0 0 auto' : firstLogoAlign === 'center' ? '0 auto' : 0 }}>
                  {firstLogo ? (
                    <img src={firstLogo} alt="" draggable={false}
                      style={{ display: 'block', height: firstLogoPx, maxWidth: 'min(260px, 100%)', objectFit: 'contain' }} />
                  ) : (
                    <span className="tpl-logo-placeholder" style={{ width: Math.max(72, firstLogoPx * 1.8), maxWidth: '100%', height: firstLogoPx, borderRadius: 6, border: '2px dashed #cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', fontSize: 11, fontWeight: 700, letterSpacing: 1, background: '#f8fafc' }}>
                      {uploadingLogo ? '…' : 'LOGO'}
                    </span>
                  )}
                </span>
              )}
            </div>
            <div style={{
              width: `${titleCellPct}%`, minWidth: 0, textAlign: firstTitleAlign,
            }}>
              {first.show_title && (editingFirst || first.title || first.subtitle) && (
                <div style={{ display: 'inline-block', maxWidth: '100%', textAlign: header.align === 'left' || header.align === 'center' ? header.align : 'right' }}>
                  <EditableText
                    value={first.title}
                    rich={pageChrome}
                    html={first.title_html}
                    placeholder="[Type here]"
                    readOnly={readOnly || !editingFirst}
                    maxLength={HEADER_TEXT_MAX}
                    onChange={(v, h) => setHeader({ ...header, first_page: { ...first, title: v.slice(0, HEADER_TEXT_MAX), title_html: h } })}
                    style={{ fontWeight: 800, fontSize: 16, lineHeight: 1.3, maxWidth: '100%', ...HF_WRAP }}
                  />
                  {(editingFirst || !!first.subtitle) && (
                    <EditableText
                      value={first.subtitle}
                      rich={pageChrome}
                      html={first.subtitle_html}
                      placeholder="Subtitle (optional)"
                      readOnly={readOnly || !editingFirst}
                      maxLength={HEADER_TEXT_MAX}
                      onChange={(v, h) => setHeader({ ...header, first_page: { ...first, subtitle: v.slice(0, HEADER_TEXT_MAX), subtitle_html: h } })}
                      style={{ fontSize: 11.5, opacity: 0.7, marginTop: 2, maxWidth: '100%', ...HF_WRAP }}
                    />
                  )}
                </div>
              )}
            </div>
            {firstNoteShown && (
              <div ref={firstNoteRef} style={{ flex: '0 0 100%', order: 2, minWidth: 0, marginTop: 6, textAlign: 'left' }}>
                <EditableText
                  value={first.note ?? ''}
                  rich={pageChrome}
                  html={first.note_html}
                  placeholder="[Type here]"
                  readOnly={readOnly || !editingFirst}
                  maxLength={HF_NOTE_MAX}
                  onLength={setNoteLen}
                  onChange={(v, h) => setHeader({ ...header, first_page: { ...first, note: v.slice(0, HF_NOTE_MAX), note_html: h } })}
                  style={{ ...HF_WRAP, fontSize: 11, lineHeight: 1.4 }}
                />
              </div>
            )}
            {!editingFirst && !firstLogo && !first.note && !(first.show_title && (first.title || first.subtitle)) && !readOnly && (
              <span className="tpl-hf-first__hint">First page header · double-click to type</span>
            )}
            {minimizable && hfMode !== 'header' && hfMinBar('header')}
            {editingFirst && hfBar('header')}
          </div>
        )}
        {minimizable && hfMode !== 'header' && hfMinBar('header')}
        {!readOnly && pageChrome && !hfMode && <span className="tpl-hf-hint">Double-click to edit the header</span>}
        {pageChrome && hfMode === 'header' && !editingFirst && hfBar('header')}
        {!readOnly && !pageChrome && (
          <>
            <span className="tpl-edit-hint" style={{ position: 'absolute', right: 10, top: 8, fontSize: 10.5, color: '#ffffff', background: '#4b5563', padding: '2px 8px', borderRadius: 999, fontWeight: 600, boxShadow: '0 1px 2px rgba(0,0,0,0.15)' }}>
              <i className="ri-edit-line me-1" />Edit Header
            </span>
            <span className="tpl-drag-hint" style={{ position: 'absolute', left: 10, top: 8, fontSize: 10.5, color: '#ffffff', background: '#4f46e5', padding: '2px 8px', borderRadius: 999, fontWeight: 700, boxShadow: '0 1px 2px rgba(0,0,0,0.15)' }}>
              <i className="ri-text" />&nbsp;Click title to edit · Enter for a new line
            </span>
          </>
        )}
      </div>

      {/* HEADER editor (popover) */}
      {openZone === 'header' && (
        <HfSkin.Provider value={skin === 'clm'}>
          <HeaderEditor
            header={header}
            setHeader={setHeader}
            onClose={() => setOpenZone(null)}
            onChooseLogo={chooseLogo}
            uploading={uploadingLogo}
            pageScope={pageScope}
            firstPage={editingFirst}
          />
        </HfSkin.Provider>
      )}

      {/* BODY — Tiptap or whatever the parent renders */}
      {/* Under fillHeight the body absorbs whatever the fixed-height header and
          footer leave (flex:1 + minHeight:0). Otherwise it keeps the original
          grow-with-content sizing, which is what the scroller-based drafts
          need — minHeight 320 just stops an empty document collapsing. */}
      {/* 18px here plus the editor surface’s own inset stacked into a wide
          double margin, so the editable area sat well inside the page shell it
          is meant to represent. */}
      <div ref={bodyRef} className="tpl-page-body" inert={skin === 'clm' && pageChrome && !!hfMode} style={pageChrome ? undefined : { padding: 8, background: '#fff', ...(fillHeight ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } : { minHeight: 320 }) }}>
        {children}
      </div>

      {/* FOOTER zone — fixed height, 3-cell flex (left / center / right).
          Footer text sits in the cell matching footer.align; page number sits
          in the cell matching footer.page_number_align. Both can land in the
          same cell and render side-by-side. */}
      <div
        ref={footerRef}
        className="tpl-page-footer"
        data-hf-pages={pageScope ? footer.pages || 'all' : undefined}
        data-hf-custom={pageScope ? footer.custom_pages || '' : undefined}
        data-hf-min={minOn('footer') ? '' : undefined}
        onClick={() => !readOnly && !pageChrome && setOpenZone(openZone === 'footer' ? null : 'footer')}
        onDoubleClick={pageChrome && hfMode !== 'footer' ? () => enterHf('footer') : undefined}
        title={readOnly ? '' : pageChrome ? (hfMode === 'footer' || minOn('footer') ? '' : 'Double-click to edit the footer') : 'Click to edit footer'}
        style={{
          height: FOOTER_HEIGHT + footExtra, minHeight: FOOTER_HEIGHT + footExtra, maxHeight: FOOTER_HEIGHT + footExtra,
          borderBottom: footExtra ? `${footExtra}px solid ${bandBg(footer.background)}` : undefined,
          ...(printMode ? { maxWidth: pageWidth, marginLeft: 'auto', marginRight: 'auto', boxSizing: 'border-box' as const } : null),
          background: bandBg(footer.background), color: footer.text_color,
          borderTop: pageChrome ? undefined : '2px solid #f3f4f6',
          padding: '0 22px',
          display: 'grid',
          gridTemplateColumns: '1fr 1fr 1fr',
          alignItems: 'center',
          cursor: readOnly || pageChrome ? 'default' : 'pointer',
          position: 'relative',
          fontSize: 12.5,
          columnGap: 12,
        }}
      >
        {(['left', 'center', 'right'] as const).map(cell => {
          const showText = footer.align === cell && (!pageChrome || hfMode === 'footer' || !!footer.text);
          const showNum  = footer.show_page_number && footer.page_number_align === cell;
          const justify  = cell === 'left' ? 'flex-start' : cell === 'right' ? 'flex-end' : 'center';
          return (
            <div key={cell}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: justify, gap: 10, minWidth: 0,
                // Keep right-cell content (page number / footer text) clear of the
                // floating "Edit Footer" hint chip pinned at the bottom-right.
                ...(cell === 'right' && !readOnly && !pageChrome ? { paddingRight: 96 } : {}),
              }}>
              {showText && pageChrome && hfMode === 'footer' && (
                <input ref={footerInputRef} className="tpl-hf-in" value={footer.text || ''} placeholder="[Type here]" maxLength={200}
                  style={{ textAlign: cell }} onChange={e => setFooter({ ...footer, text: e.target.value })} />
              )}
              {showText && !(pageChrome && hfMode === 'footer') && (
                <span style={{ textAlign: cell, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                  {footer.text || 'Footer text…'}
                </span>
              )}
              {showNum && (
                <span className="tpl-page-num" style={{
                  ...(pageChrome ? null : { background: 'rgba(99,102,241,0.10)', color: '#4338ca' }),
                  padding: '2px 8px', borderRadius: 6, fontWeight: 700, fontSize: 11.5, whiteSpace: 'nowrap',
                }}>
                  {formatPageNumber(footer.page_number_format, pageTotal ?? 1, pageTotal ?? 1)}
                </span>
              )}
            </div>
          );
        })}
        {minimizable && hfMode !== 'footer' && hfMinBar('footer')}
        {!readOnly && pageChrome && !hfMode && <span className="tpl-hf-hint tpl-hf-hint--f">Double-click to edit the footer</span>}
        {pageChrome && hfMode === 'footer' && hfBar('footer')}
        {!readOnly && !pageChrome && (
          <span className="tpl-edit-hint" style={{ position: 'absolute', right: 10, bottom: 6, fontSize: 10.5, color: '#ffffff', background: '#4b5563', padding: '2px 8px', borderRadius: 999, fontWeight: 600, boxShadow: '0 1px 2px rgba(0,0,0,0.15)' }}>
            <i className="ri-edit-line me-1" />Edit Footer
          </span>
        )}
      </div>

      {/* FOOTER editor (popover) */}
      {openZone === 'footer' && (
        <HfSkin.Provider value={skin === 'clm'}>
          <FooterEditor
            footer={footer}
            setFooter={setFooter}
            onClose={() => setOpenZone(null)}
            pageScope={pageScope}
          />
        </HfSkin.Provider>
      )}

      {/* Hidden file input — used by the header editor's "Upload Logo" button */}
      <input ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.svg,.webp" style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadLogo(f); e.currentTarget.value = ''; }} />
    </div>
  );
}

/* ── Header editor (popover) ───────────────────────────────────────────────── */
function HeaderEditor({
  header, setHeader, onClose, onChooseLogo, uploading = false, pageScope = false, firstPage = false,
}: {
  header: HeaderConfig;
  setHeader: (next: HeaderConfig) => void;
  onClose: () => void;
  onChooseLogo: (target: 'main' | 'first') => void;
  uploading?: boolean;
  pageScope?: boolean;
  firstPage?: boolean;
}) {
  // While the logo image is uploading, block every other control (and closing)
  // so no action can fire mid-upload — only the Uploading… spinner stays.
  const guardedClose = () => { if (!uploading) onClose(); };
  const clm = useContext(HfSkin);
  const fp = firstPage ? header.first_page : undefined;
  const cur = fp ?? header;
  const setCur = (patch: Partial<HfFirstPage>) => setHeader(fp ? { ...header, first_page: { ...fp, ...patch } } : { ...header, ...patch });
  const curLogoPx = clamp(cur.logo_height ?? LOGO_HEIGHT_DEFAULT, LOGO_HEIGHT_MIN, LOGO_HEIGHT_MAX);
  return (
    <PopoverFrame onClose={guardedClose}>
      <PopoverHeader title={fp ? 'Page 1 Header Settings' : 'Header Settings'} subtitle="Logo, title, alignment & colours" icon="ri-layout-top-2-line" onClose={guardedClose} />
      <div className={clm ? 'row g-3 hfc-bd' : 'row g-3'} style={{ ...(clm ? null : { padding: 16 }), ...(uploading ? { pointerEvents: 'none', opacity: 0.55 } : null) }}>
        <HfGroup icon="ri-text" title="Header Text" sub="Title and subtitle printed in the header">
        <div className="col-md-6">
          <div className="d-flex align-items-center justify-content-between mb-1">
            <HfLabel mb={0}>Title <HfSub>(multi-line)</HfSub></HfLabel>
            <HfCount over={(cur.title || '').length >= HEADER_TEXT_MAX}>
              {(cur.title || '').length}/{HEADER_TEXT_MAX}
            </HfCount>
          </div>
          <textarea rows={3} value={cur.title} maxLength={HEADER_TEXT_MAX}
            onChange={e => setCur({ title: e.target.value.slice(0, HEADER_TEXT_MAX), title_html: undefined })}
            placeholder={'e.g. Inorbvict Healthcare\nNew Delhi Office'}
            className={clm ? 'mk-input' : 'tpl-popover-input'}
            style={clm ? undefined : { ...inputStyle, resize: 'vertical', minHeight: 64, lineHeight: 1.4 }} />
        </div>
        <div className="col-md-6">
          <div className="d-flex align-items-center justify-content-between mb-1">
            <HfLabel mb={0}>Subtitle <HfSub>(multi-line)</HfSub></HfLabel>
            <HfCount over={(cur.subtitle || '').length >= HEADER_TEXT_MAX}>
              {(cur.subtitle || '').length}/{HEADER_TEXT_MAX}
            </HfCount>
          </div>
          <textarea rows={3} value={cur.subtitle} maxLength={HEADER_TEXT_MAX}
            onChange={e => setCur({ subtitle: e.target.value.slice(0, HEADER_TEXT_MAX), subtitle_html: undefined })}
            placeholder={'e.g. Confidential\nDocument: Offer Letter'}
            className={clm ? 'mk-input' : 'tpl-popover-input'}
            style={clm ? undefined : { ...inputStyle, resize: 'vertical', minHeight: 64, lineHeight: 1.4 }} />
        </div>
        </HfGroup>
        <HfGroup icon="ri-image-line" title="Logo & Alignment" sub="Logo file, its size and where the title sits">

        <div className="col-md-6">
          <HfLabel>Logo</HfLabel>
          <div className="d-flex align-items-center gap-2">
            <button type="button" onClick={() => onChooseLogo(fp ? 'first' : 'main')} disabled={uploading}
              className={clm ? 'mk-pop-btn mk-pop-btn--primary hfc-btn' : 'tpl-logo-upload'}
              style={clm ? undefined : { padding: '9px 14px', background: '#6366f1', color: '#fff', border: 0, borderRadius: 9, fontSize: 12.5, fontWeight: 700, cursor: uploading ? 'wait' : 'pointer', opacity: uploading ? 0.7 : 1 }}>
              {uploading
                ? <><span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true" style={{ width: 13, height: 13, borderWidth: 2 }} />Uploading…</>
                : <><i className={clm ? 'ri-upload-2-line' : 'ri-upload-2-line me-1'} />{cur.logo_url ? 'Replace Logo' : 'Upload Logo'}</>}
            </button>
            {cur.logo_url && (
              <button type="button" onClick={() => setCur({ logo_path: null, logo_url: null })}
                className={clm ? 'mk-pop-btn mk-pop-btn--ghost hfc-btn hfc-btn--danger' : 'tpl-logo-remove'}
                style={clm ? undefined : { padding: '9px 14px', background: '#fee2e2', color: '#b91c1c', border: 0, borderRadius: 9, fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>
                Remove
              </button>
            )}
          </div>
          <HfHint mt>PNG / JPG / SVG up to 5MB.</HfHint>

          {/* Logo size slider — visible once a logo is uploaded so the user
              can scale it up/down without re-cropping the source image. */}
          <div className="mt-2">
            <div className="d-flex align-items-center justify-content-between mb-1">
              <HfLabel mb={0} span>Logo Size</HfLabel>
              <HfCount plain>
                {curLogoPx} px
              </HfCount>
            </div>
            <div className="d-flex align-items-center gap-2">
              <input
                type="range"
                min={LOGO_HEIGHT_MIN}
                max={LOGO_HEIGHT_MAX}
                step={2}
                value={curLogoPx}
                onChange={(e) => setCur({ logo_height: clamp(Number(e.target.value) || LOGO_HEIGHT_DEFAULT, LOGO_HEIGHT_MIN, LOGO_HEIGHT_MAX) })}
                className={clm ? 'hfc-range' : 'tpl-logo-size-range'}
                style={clm
                  ? { ['--hfc-p' as string]: `${((curLogoPx - LOGO_HEIGHT_MIN) / (LOGO_HEIGHT_MAX - LOGO_HEIGHT_MIN)) * 100}%` }
                  : { flex: 1, accentColor: '#6366f1' }}
              />
              <HfChip kind="mini" title="Reset to default" onClick={() => setCur({ logo_height: LOGO_HEIGHT_DEFAULT })}>
                <i className="ri-restart-line" />
              </HfChip>
            </div>
          </div>
        </div>

        <div className="col-md-6">
          <HfLabel>Title Text Alignment</HfLabel>
          <div className={clm ? 'hfc-segs' : 'd-flex gap-1 align-items-center flex-wrap'}>
            {(['left', 'center', 'right'] as HeaderAlign[]).map(a => (
              <HfChip key={a} on={header.align === a} onClick={() => setHeader({ ...header, align: a })}>{a}</HfChip>
            ))}
            <HfChip kind="reset" title="Snap logo to left, title to right"
              onClick={() => setHeader({ ...header, logo_pos: { ...DEFAULT_HEADER.logo_pos }, title_pos: { ...DEFAULT_HEADER.title_pos }, align: DEFAULT_HEADER.align })}>
              <i className={clm ? 'ri-restart-line' : 'ri-restart-line me-1'} />Reset Positions
            </HfChip>
          </div>
          <HfHint mt>
            Drag the logo / title directly in the preview to position them anywhere in the header.
          </HfHint>
        </div>
        </HfGroup>
        <HfGroup icon="ri-palette-line" title="Colours & Visibility" sub="Header colours, what shows and on which pages">

        <div className="col-md-4">
          <HfLabel>Background</HfLabel>
          <ColorInput value={header.background} onChange={v => setHeader({ ...header, background: v })} />
        </div>
        <div className="col-md-4">
          <HfLabel>Text Color</HfLabel>
          <ColorInput value={header.text_color} onChange={v => setHeader({ ...header, text_color: v })} />
        </div>
        <div className="col-md-4 d-flex flex-column">
          <HfLabel>Visibility</HfLabel>
          <div className={clm ? 'hfc-segs' : 'd-flex gap-2 mt-1'}>
            <ToggleChip on={cur.show_logo}  setOn={(v) => setCur({ show_logo: v })}  label="Logo" />
            <ToggleChip on={cur.show_title} setOn={(v) => setCur({ show_title: v })} label="Title" />
          </div>
        </div>
        {pageScope && !header.first_page && <PageScopeField cfg={header} onChange={(pages, custom_pages) => setHeader({ ...header, pages, custom_pages })} />}
        </HfGroup>
      </div>
      <HfFoot onClick={guardedClose} disabled={uploading}
        style={uploading ? { opacity: 0.55, cursor: 'wait' } : undefined}
        title={uploading ? 'Please wait — the logo is still uploading' : undefined} />
    </PopoverFrame>
  );
}

/* ── Footer editor (popover) ───────────────────────────────────────────────── */
function FooterEditor({
  footer, setFooter, onClose, pageScope = false,
}: {
  footer: FooterConfig;
  setFooter: (next: FooterConfig) => void;
  onClose: () => void;
  pageScope?: boolean;
}) {
  const clm = useContext(HfSkin);
  return (
    <PopoverFrame onClose={onClose}>
      <PopoverHeader title="Footer Settings" subtitle="Text, page numbers & colours" icon="ri-layout-bottom-2-line" onClose={onClose} />
      <div className={clm ? 'row g-3 hfc-bd' : 'row g-3'} style={clm ? undefined : { padding: 16 }}>
        <div className="col-md-8">
          <div className="d-flex align-items-center justify-content-between mb-1">
            <HfLabel mb={0}>Footer Text</HfLabel>
            <HfCount over={(footer.text || '').length >= FOOTER_TEXT_MAX}>
              {(footer.text || '').length}/{FOOTER_TEXT_MAX}
            </HfCount>
          </div>
          <input type="text" value={footer.text} maxLength={FOOTER_TEXT_MAX}
            onChange={e => setFooter({ ...footer, text: e.target.value.slice(0, FOOTER_TEXT_MAX) })}
            placeholder="e.g. Company Name Pvt. Ltd. | Confidential" className={clm ? 'mk-input' : 'tpl-popover-input'} style={clm ? undefined : inputStyle} />
        </div>
        <div className="col-md-4">
          <HfLabel>Alignment</HfLabel>
          <div className={clm ? 'hfc-segs' : 'd-flex gap-1'}>
            {(['left', 'center', 'right'] as FooterAlign[]).map(a => (
              <HfChip key={a} on={footer.align === a} onClick={() => setFooter({ ...footer, align: a })}>{a}</HfChip>
            ))}
          </div>
        </div>

        <div className="col-md-6">
          <HfLabel>Background</HfLabel>
          <ColorInput value={footer.background} onChange={v => setFooter({ ...footer, background: v })} />
        </div>
        <div className="col-md-6">
          <HfLabel>Text Color</HfLabel>
          <ColorInput value={footer.text_color} onChange={v => setFooter({ ...footer, text_color: v })} />
        </div>

        {/* Page number — own row, separator so it visually groups together */}
        <div className={clm ? 'col-12 hfc-div' : 'tpl-popover-divider col-12'} style={clm ? undefined : { marginTop: 4, paddingTop: 10, borderTop: '1px dashed #e5e7eb' }}>
          <div className="d-flex align-items-center justify-content-between">
            <div>
              <HfLabel mb={2}>Page Number</HfLabel>
              <HfHint>Renders as a live Word field in the exported DOCX.</HfHint>
            </div>
            <ToggleChip on={footer.show_page_number} setOn={(v) => setFooter({ ...footer, show_page_number: v })} label={footer.show_page_number ? 'Enabled' : 'Disabled'} />
          </div>
        </div>

        {footer.show_page_number && (
          <>
            <div className="col-md-6">
              <HfLabel>Format</HfLabel>
              <select value={footer.page_number_format}
                onChange={e => setFooter({ ...footer, page_number_format: e.target.value as PageNumberFormat })}
                className={clm ? 'mk-input hfc-select' : 'tpl-popover-input'} style={clm ? undefined : inputStyle}>
                {/* Labels use "N" for the total (the real page count is filled
                    in at generation via {PAGE_COUNT}); a fixed sample like
                    "of 10" wrongly implied every document was 10 pages. */}
                <option value="N">1</option>
                <option value="Page N">Page 1</option>
                <option value="Page N of M">Page 1 of N</option>
                <option value="N / M">1 / N</option>
              </select>
            </div>
            <div className="col-md-6">
              <HfLabel>Number Position</HfLabel>
              <div className={clm ? 'hfc-segs' : 'd-flex gap-1'}>
                {(['left', 'center', 'right'] as FooterAlign[]).map(a => (
                  <HfChip key={a} on={footer.page_number_align === a} onClick={() => setFooter({ ...footer, page_number_align: a })}>{a}</HfChip>
                ))}
              </div>
              {footer.page_number_align === footer.align && (
                <div className={clm ? 'mk-f__note hfc-warn' : 'tpl-popover-warn'} style={clm ? undefined : { fontSize: 10.5, color: '#b45309', marginTop: 4 }}>
                  <i className={clm ? 'ri-information-line' : 'ri-information-line me-1'} />Number sits alongside the footer text (same cell).
                </div>
              )}
            </div>
          </>
        )}
        {pageScope && <PageScopeField cfg={footer} onChange={(pages, custom_pages) => setFooter({ ...footer, pages, custom_pages })} />}
      </div>
      <HfFoot onClick={onClose} />
    </PopoverFrame>
  );
}

const PAGE_SCOPES: { value: HfPageScope; label: string }[] = [
  { value: 'all', label: 'All Pages' },
  { value: 'first', label: 'First Page Only' },
  { value: 'custom', label: 'Custom Pages' },
];

function PageScopeField({ cfg, onChange }: {
  cfg: { pages?: HfPageScope; custom_pages?: string };
  onChange: (pages: HfPageScope, custom: string) => void;
}) {
  const clm = useContext(HfSkin);
  const scope = cfg.pages || 'all';
  const custom = cfg.custom_pages || '';
  const list = parseHfPages(custom);
  const shown = list.length > 12 ? `${list.slice(0, 12).join(', ')} …` : list.join(', ');
  return (
    <div className={clm ? 'col-12 hfc-div' : 'tpl-popover-divider col-12'} style={clm ? undefined : { marginTop: 4, paddingTop: 10, borderTop: '1px dashed #e5e7eb' }}>
      <HfLabel>Show On</HfLabel>
      <div className={clm ? 'hfc-segs' : 'd-flex gap-1 flex-wrap'}>
        {PAGE_SCOPES.map(o => (
          <HfChip key={o.value} on={scope === o.value} onClick={() => onChange(o.value, custom)}>{o.label}</HfChip>
        ))}
      </div>
      {scope === 'custom' && (
        <div className="mt-2">
          <div className="d-flex align-items-center justify-content-between mb-1">
            <HfLabel mb={0}>Page Numbers</HfLabel>
            <HfCount over={custom.length >= HF_CUSTOM_PAGES_MAX}>{custom.length}/{HF_CUSTOM_PAGES_MAX}</HfCount>
          </div>
          <input type="text" value={custom} maxLength={HF_CUSTOM_PAGES_MAX} inputMode="numeric"
            onChange={e => onChange('custom', e.target.value.replace(/[^\d,\s-]/g, '').slice(0, HF_CUSTOM_PAGES_MAX))}
            placeholder="e.g. 1, 3-5, 8" className={clm ? 'mk-input' : 'tpl-popover-input'} style={clm ? undefined : inputStyle} />
          {list.length
            ? <HfHint mt>Shown on pages {shown}</HfHint>
            : (
              <div className={clm ? 'mk-f__note hfc-warn' : 'tpl-popover-warn'} style={clm ? undefined : { fontSize: 10.5, color: '#b45309', marginTop: 4 }}>
                <i className={clm ? 'ri-information-line' : 'ri-information-line me-1'} />Enter page numbers like 1, 3-5, 8
              </div>
            )}
        </div>
      )}
    </div>
  );
}

/* ── Small primitives ──────────────────────────────────────────────────────── */

/**
 * Inline-editable text block. Renders a contentEditable div that commits to
 * `onChange` on blur. Supports multi-line (Enter inserts a newline). Keeps its
 * DOM text in sync with the external `value` when the user isn't actively
 * editing, so popover edits / external resets stay visible.
 */
function EditableText({
  value, html, rich, placeholder, readOnly, onChange, style, maxLength, titleAttr, onLength,
}: {
  value: string;
  html?: string;
  rich?: boolean;
  placeholder?: string;
  readOnly?: boolean;
  onChange: (next: string, html?: string) => void;
  style?: React.CSSProperties;
  /* Native tooltip — shows the full text on hover when the field truncates. */
  titleAttr?: string;
  /* Hard character cap. Enforced on three fronts: typing (beforeinput),
     pasting (onPaste truncates to the remaining room), and commit (blur
     slices as a backstop, which also trims any over-long value that was
     saved before this cap existed). */
  maxLength?: number;
  onLength?: (length: number) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState(false);

  // Sync external value → DOM only when the field isn't focused, otherwise
  // typing would fight React (cursor would jump on every keystroke).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (focused) return;
    if (rich) {
      const next = html || hfPlainHtml(value || '');
      if (el.innerHTML !== next) el.innerHTML = next;
      return;
    }
    if ((el.innerText || '') !== (value || '')) {
      el.innerText = value || '';
    }
  }, [value, html, rich, focused]);

  const stop = (e: React.MouseEvent | React.KeyboardEvent) => e.stopPropagation();

  return (
    <div
      ref={ref}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      role={readOnly ? undefined : 'textbox'}
      aria-multiline="true"
      title={titleAttr || undefined}
      data-placeholder={placeholder || ''}
      className={`tpl-editable${!value ? ' is-empty' : ''}`}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        setFocused(false);
        const raw = e.currentTarget.innerText || '';
        const next = maxLength ? raw.slice(0, maxLength) : raw;
        if (rich) {
          const nextHtml = next === raw ? hfCleanHtml(e.currentTarget) : '';
          if (next !== value || nextHtml !== (html || '')) onChange(next, nextHtml || undefined);
          return;
        }
        if (next !== value) onChange(next);
      }}
      /* Refuse a keystroke that would push the field past the cap. Only
         insertions carry `data`; deletions leave it null, so Backspace still
         works on a value that is already over the limit (e.g. one saved
         before this cap existed). */
      onBeforeInput={(e) => {
        if (!maxLength) return;
        const incoming = (e.nativeEvent as InputEvent).data || '';
        if (!incoming) return;
        const selected = window.getSelection()?.toString().length ?? 0;
        const len = (e.currentTarget.innerText || '').length;
        if (len - selected + incoming.length > maxLength) e.preventDefault();
      }}
      /* Paste bypasses beforeinput's `data`, so handle it here: plain text
         only (a rich paste would drag its own fonts/colours into the title),
         truncated to whatever room is left. */
      onPaste={(e) => {
        if (!maxLength) return;
        e.preventDefault();
        const selected = window.getSelection()?.toString().length ?? 0;
        const room = maxLength - ((e.currentTarget.innerText || '').length - selected);
        if (room <= 0) return;
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain').slice(0, room));
      }}
      onInput={onLength ? (e) => onLength((e.currentTarget.innerText || '').length) : undefined}
      onMouseDown={stop}
      onClick={stop}
      onKeyDown={(e) => {
        // Plain Enter inserts a newline (default browser behavior in
        // contentEditable already does this); we just want to keep the
        // event from bubbling up to anything else.
        stop(e);
      }}
      style={{
        outline: 'none',
        cursor: readOnly ? 'default' : 'text',
        minHeight: '1.2em',
        ...style,
      }}
    />
  );
}

function HfLabel({ mb, span, children }: { mb?: number; span?: boolean; children: ReactNode }) {
  if (useContext(HfSkin)) return <span className="mk-f__label">{children}</span>;
  const style = mb === undefined ? labelStyle : { ...labelStyle, marginBottom: mb };
  return span
    ? <span className="tpl-popover-label" style={style}>{children}</span>
    : <label className="tpl-popover-label" style={style}>{children}</label>;
}

function HfSub({ children }: { children: ReactNode }) {
  return useContext(HfSkin)
    ? <span className="mk-f__hint">{children}</span>
    : <span style={{ fontWeight: 600, color: '#9ca3af' }}>{children}</span>;
}

function HfCount({ over, plain, children }: { over?: boolean; plain?: boolean; children: ReactNode }) {
  if (useContext(HfSkin)) return <span className={`hfc-count${over ? ' is-over' : ''}`}>{children}</span>;
  return <span className="tpl-popover-hint" style={{ fontSize: 10.5, color: plain ? '#6b7280' : over ? '#b45309' : '#9ca3af', fontWeight: 700 }}>{children}</span>;
}

function HfHint({ mt, children }: { mt?: boolean; children: ReactNode }) {
  if (useContext(HfSkin)) return <div className="mk-f__note is-info">{children}</div>;
  return <div className="tpl-popover-hint" style={mt ? { fontSize: 10.5, color: '#9ca3af', marginTop: 4 } : { fontSize: 10.5, color: '#9ca3af' }}>{children}</div>;
}

function HfChip({ on = false, kind, title, onClick, children }: { on?: boolean; kind?: 'reset' | 'mini'; title?: string; onClick: () => void; children: ReactNode }) {
  if (useContext(HfSkin)) {
    return <button type="button" title={title} onClick={onClick} className={`hfc-seg${on ? ' is-on' : ''}${kind ? ` hfc-seg--${kind}` : ''}`}>{children}</button>;
  }
  if (kind === 'reset') {
    return (
      <button type="button" onClick={onClick} title={title} className="tpl-chip tpl-chip-reset"
        style={{ ...chipStyle(false), marginLeft: 6, background: '#fef3c7', border: '1px solid #fde68a', color: '#92400e' }}>{children}</button>
    );
  }
  if (kind === 'mini') {
    return (
      <button type="button" onClick={onClick} title={title} className="tpl-chip"
        style={{ ...chipStyle(false), padding: '4px 8px', fontSize: 11 }}>{children}</button>
    );
  }
  return <button type="button" onClick={onClick} className={`tpl-chip${on ? ' is-active' : ''}`} style={chipStyle(on)}>{children}</button>;
}

function HfGroup({ icon, title, sub, children }: { icon: string; title: string; sub: string; children: ReactNode }) {
  if (!useContext(HfSkin)) return <>{children}</>;
  return (
    <div className="col-12">
      <MasterPopupCard icon={<i className={icon} />} title={title} sub={sub} subInline>
        <div className="row">{children}</div>
      </MasterPopupCard>
    </div>
  );
}

function HfFoot({ onClick, disabled, style, title }: { onClick: () => void; disabled?: boolean; style?: React.CSSProperties; title?: string }) {
  if (useContext(HfSkin)) {
    return (
      <div className="mk-pop-ft">
        <span className="mk-pop-note"><i className="ri-information-line" />Changes show on the page as you edit</span>
        <div className="mk-pop-ft__btns">
          <button type="button" className="mk-pop-btn mk-pop-btn--primary" onClick={onClick} disabled={disabled} title={title}>
            <i className="ri-check-line" />Update
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="tpl-popover-foot">
      <button type="button" className="tpl-popover-update" onClick={onClick} disabled={disabled} style={style} title={title}>
        <i className="ri-check-line me-1" />Update
      </button>
    </div>
  );
}

function PopoverHeader({ title, subtitle, icon = 'ri-layout-top-2-line', onClose }: { title: string; subtitle?: string; icon?: string; onClose: () => void }) {
  if (useContext(HfSkin)) {
    return (
      <div className="mk-pop-hd is-form">
        <div className="mk-pop-hd__ico"><i className={icon} /></div>
        <div className="mk-pop-hd__txt">
          <div className="mk-pop-hd__title">{title}</div>
          {subtitle && <div className="mk-pop-hd__sub">{subtitle}</div>}
        </div>
        <button type="button" className="mk-pop-hd__x" onClick={onClose} aria-label="Close"><i className="ri-close-line" /></button>
      </div>
    );
  }
  return (
    <div style={{ padding: '16px 20px', background: 'linear-gradient(120deg,#5a3fd1 0%,#7c5cfc 55%,#a78bfa 100%)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
        <span style={{ width: 40, height: 40, flex: '0 0 40px', borderRadius: 10, background: 'rgba(255,255,255,0.18)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>
          <i className={icon} />
        </span>
        <div style={{ minWidth: 0 }}>
          <strong style={{ fontSize: 17, fontWeight: 700, display: 'block', lineHeight: 1.2, letterSpacing: '-0.01em' }}>{title}</strong>
          {subtitle && <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.82)' }}>{subtitle}</span>}
        </div>
      </div>
      <button type="button" onClick={onClose} title="Close"
        style={{ width: 32, height: 32, flex: '0 0 32px', borderRadius: 8, border: 0, background: 'rgba(255,255,255,0.2)', color: '#fff', cursor: 'pointer', fontSize: 17, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
        <i className="ri-close-line" />
      </button>
    </div>
  );
}

function ColorInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  if (useContext(HfSkin)) {
    return (
      <div className="hfc-color">
        <input type="color" value={value} onChange={e => onChange(e.target.value)} className="hfc-swatch" aria-label="Pick a colour" />
        <input type="text" value={value} onChange={e => onChange(e.target.value)} className="mk-input hfc-hex" />
      </div>
    );
  }
  return (
    <div className="d-flex align-items-center gap-2">
      <input type="color" value={value} onChange={e => onChange(e.target.value)}
        className="tpl-color-swatch"
        style={{ width: 36, height: 32, border: '1px solid #e5e7eb', borderRadius: 6, padding: 2, cursor: 'pointer', background: '#fff' }} />
      <input type="text" value={value} onChange={e => onChange(e.target.value)}
        className="tpl-popover-input"
        style={{ ...inputStyle, flex: 1, fontFamily: 'monospace' }} />
    </div>
  );
}

function ToggleChip({ on, setOn, label }: { on: boolean; setOn: (v: boolean) => void; label: string }) {
  if (useContext(HfSkin)) {
    return (
      <button type="button" onClick={() => setOn(!on)} className={`hfc-seg${on ? ' is-on' : ''}`}>
        <i className={on ? 'ri-check-line' : 'ri-eye-off-line'} />{label}
      </button>
    );
  }
  return (
    <button type="button" onClick={() => setOn(!on)}
      className={`tpl-toggle-chip${on ? ' is-on' : ''}`}
      style={{ padding: '7px 12px', borderRadius: 999, border: '1px solid ' + (on ? '#6366f1' : '#e5e7eb'),
        background: on ? '#6366f1' : '#fff', color: on ? '#fff' : '#374151', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>
      {on ? <i className="ri-check-line me-1" /> : <i className="ri-eye-off-line me-1" />}{label}
    </button>
  );
}

// ── Position helpers ──────────────────────────────────────────────────────
function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
function clampPoint(p: PointPct | null | undefined): PointPct {
  if (!p || typeof p.x !== 'number' || typeof p.y !== 'number') {
    return { x: 50, y: 50 };
  }
  return { x: clamp(p.x, 0, 100), y: clamp(p.y, 0, 100) };
}

export function formatPageNumber(format: PageNumberFormat, n: number, total: number): string {
  switch (format) {
    case 'Page N':       return `Page ${n}`;
    case 'Page N of M':  return `Page ${n} of ${total}`;
    case 'N / M':        return `${n} / ${total}`;
    default:             return String(n);
  }
}

const popoverStyle: React.CSSProperties = { borderBottom: '2px solid #6366f1', background: '#fafaff' };

/* Centered modal frame for the Header / Footer Settings editors. Portalled to
 * <body> so it sits above the (possibly transform-clipped / full-page) editor,
 * with a click-away backdrop. Both editors render through this so the two
 * settings panels open as proper popups instead of an inline bottom panel. */
function PopoverFrame({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const clm = useContext(HfSkin);
  return createPortal(
    <div className={clm ? 'tpl-popover-backdrop is-clm' : 'tpl-popover-backdrop'} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={clm ? 'mk-pop hfc-pop' : 'tpl-popover tpl-popover-modal'} style={clm ? undefined : popoverStyle} role={clm ? 'dialog' : undefined} aria-modal={clm ? true : undefined}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
const labelStyle: React.CSSProperties = { fontSize: 10.5, fontWeight: 800, letterSpacing: 0.4, color: '#6b7280', textTransform: 'uppercase', marginBottom: 5, display: 'block' };
const inputStyle: React.CSSProperties = { width: '100%', padding: '9px 12px', borderRadius: 9, border: '1px solid #e5e7eb', fontSize: 13, background: '#fff' };
function chipStyle(active: boolean): React.CSSProperties {
  return {
    padding: '7px 12px', borderRadius: 9, border: '1px solid ' + (active ? '#6366f1' : '#e5e7eb'),
    background: active ? '#6366f1' : '#fff', color: active ? '#fff' : '#374151',
    fontSize: 12.5, fontWeight: 700, cursor: 'pointer', textTransform: 'capitalize',
  };
}

/* Dark-theme overrides. The "document page" itself (header / body / footer
   backgrounds) intentionally stays driven by the user's saved config so the
   preview matches what gets exported. Only the surrounding chrome — popover
   editors, edit-hint pills, page-body slot — adapts to dark mode. */
function HfpDarkStyles() {
  return (
    <style>{`
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:where(:not(.is-page)) {
        border-color: var(--vz-border-color) !important;
        /* The shell carries an inline white background and is wider than the
           page bands it holds, so in dark mode it showed as a white margin
           down both sides of the header, body and footer — the "everything
           except the draft is white" full-page editor. The bands already go
           dark above; the frame around them now follows. */
        background: var(--vz-secondary-bg) !important;
      }
      /* Pills sit on the (always-white) header/footer band — solid colors
         render the same in both themes, so we don't override them in dark
         mode anymore. Previous translucent-white overrides made the hint
         labels nearly invisible on the white preview band. */
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell .tpl-edit-hint {
        background: #4b5563 !important;
        color: #ffffff !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell .tpl-drag-hint {
        background: #4f46e5 !important;
        color: #ffffff !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:where(:not(.is-page)) .tpl-page-body {
        background: var(--vz-secondary-bg) !important;
      }
      /* Read-only DOCUMENT preview (Inbox sign/view, vault) — DARK "paper" in
         dark mode (user preference). The whole page (shell + header + body +
         footer) goes dark and ALL preview text is forced light so author-
         defined dark colours in content_html don't vanish on the dark surface.
         Scoped to :has(.tpl-readonly-preview) so the live template EDITOR is
         unaffected. NOTE: the generated DOCX/PDF is still white — this is a
         dark-mode viewing surface only, not the printed output. */
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview),
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) .tpl-page-body,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) .tpl-page-header,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) .tpl-page-footer {
        background: #1b2230 !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) {
        border-color: rgba(255,255,255,0.12) !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) .tpl-page-header {
        border-bottom-color: rgba(255,255,255,0.10) !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) .tpl-page-footer {
        border-top-color: rgba(255,255,255,0.10) !important;
      }
      /* Force every preview text node (content + header title/subtitle +
         footer) light so nothing stays dark-on-dark. */
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-readonly-preview,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-readonly-preview *,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) .tpl-page-header,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) .tpl-page-header *,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) .tpl-page-footer,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:has(.tpl-readonly-preview) .tpl-page-footer * {
        color: #e5e7eb !important;
      }

      /* Live EDITOR page (Template Design step). The header + footer bands use
         inline white backgrounds, which left them bright white against the
         already-dark editor body in dark mode. Make them dark too so the whole
         "page" reads cohesively, and force their text light so the default
         dark header/footer text doesn't vanish. Scoped with
         :not(:has(.tpl-readonly-preview)) so the read-only preview rules above
         keep owning the Inbox/vault surface. */
      /* Every dark rule in this block is written against BOTH theme
         attributes. They were bound to [data-bs-theme="dark"] alone, so under
         the [data-layout-mode="dark"] variant not one of them matched and the
         header / footer design surface — page shell, logo placeholder, popover
         chrome, the lot — kept the light palette its inline styles carry.
         :is() keeps the specificity identical to a single attribute selector,
         so the !importants below still land exactly where they did. (CBC #47) */
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:not(:has(.tpl-readonly-preview)):where(:not(.is-page)) .tpl-page-header,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:not(:has(.tpl-readonly-preview)):where(:not(.is-page)) .tpl-page-footer {
        background: #1b2230 !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:not(:has(.tpl-readonly-preview)):where(:not(.is-page)) .tpl-page-header {
        border-bottom-color: rgba(255,255,255,0.10) !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:not(:has(.tpl-readonly-preview)):where(:not(.is-page)) .tpl-page-footer {
        border-top-color: rgba(255,255,255,0.10) !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:not(:has(.tpl-readonly-preview)):where(:not(.is-page)) .tpl-page-header,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:not(:has(.tpl-readonly-preview)):where(:not(.is-page)) .tpl-page-header *,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:not(:has(.tpl-readonly-preview)):where(:not(.is-page)) .tpl-page-footer,
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:not(:has(.tpl-readonly-preview)):where(:not(.is-page)) .tpl-page-footer * {
        color: #e5e7eb !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:not(:has(.tpl-readonly-preview)):where(:not(.is-page)) .tpl-page-body {
        color: #e5e7eb !important;
      }
      /* "LOGO" placeholder box (shown until a logo is uploaded) — inline
         #f8fafc + dashed light border stayed bright on the dark header band. */
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-page-shell:where(:not(.is-page)) .tpl-logo-placeholder {
        background: rgba(255,255,255,0.04) !important;
        border-color: rgba(255,255,255,0.22) !important;
        color: rgba(255,255,255,0.50) !important;
      }

      /* Popover (Header Settings / Footer Settings). Inline popoverStyle
         hard-codes background: '#fafaff' so we have to use !important.
         We also use explicit hex values instead of var(--vz-card-bg) so
         the dark surface is reliably dark — the Velzon CSS variables
         don't always resolve correctly inside this inline-styled tree. */
      /* Header / Footer Settings open as a centered modal popup (portalled to
         <body>) with a click-away backdrop, sitting above the full-page editor
         (z 210000) and other modals. */
      .tpl-popover-backdrop {
        position: fixed; inset: 0; z-index: 260000;
        background: rgba(15,23,42,0.45);
        backdrop-filter: blur(2px); -webkit-backdrop-filter: blur(2px);
        display: flex; align-items: center; justify-content: center; padding: 20px;
      }
      .tpl-popover.tpl-popover-modal {
        width: 100%; max-width: 660px; max-height: 86vh;
        /* overflow:hidden clips the header's top corners to the modal radius
           (they were square against the rounded card); the flex column keeps the
           body scrollable between the fixed header and footer. */
        border-radius: 14px; overflow: hidden;
        display: flex; flex-direction: column;
        box-shadow: 0 24px 64px rgba(8,15,40,0.45);
        animation: tpl-pop-in .16s ease-out both;
      }
      .tpl-popover.tpl-popover-modal > .row { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; }
      @keyframes tpl-pop-in { from { opacity: 0; transform: translateY(6px) scale(.985); } to { opacity: 1; transform: none; } }
      /* Sticky action footer with the Update (apply + close) button. Changes
         already reflect live in the preview; Update simply confirms + closes. */
      .tpl-popover-foot {
        position: sticky; bottom: 0;
        display: flex; justify-content: flex-end;
        gap: 8px; padding: 13px 16px;
        background: #fafaff; border-top: 1px solid #e5e7eb;
      }
      .tpl-popover-update {
        display: inline-flex; align-items: center;
        padding: 9px 22px; border: none; border-radius: 10px;
        background: linear-gradient(135deg,#6366f1,#8b5cf6); color: #fff;
        font-size: 13px; font-weight: 700; cursor: pointer;
        box-shadow: 0 3px 10px rgba(99,102,241,0.35); transition: all .15s;
      }
      .tpl-popover-update:hover { transform: translateY(-1px); filter: brightness(1.06); box-shadow: 0 6px 16px rgba(99,102,241,0.45); }
      /* Footer matches the body (both #1e293b) instead of a darker #111827, and
         the accent bottom border is dropped in dark mode. */
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover-foot { background: #1e293b !important; border-top-color: rgba(255,255,255,0.08) !important; }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover {
        background: #1e293b !important;
        border-bottom: none !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover-label {
        color: #94a3b8 !important;
      }
      /* The inline "(multi-line)" sub-span uses color: '#9ca3af' which
         is the same gray in both themes — readable but dim. Brighten
         slightly for dark mode. */
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover-label span { color: #cbd5e1 !important; }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover-hint {
        color: #94a3b8 !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover-warn {
        color: #fbbf24 !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover-input {
        background: #0f172a !important;
        border-color: rgba(99,102,241,0.30) !important;
        color: #e2e8f0 !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover-input::placeholder {
        color: rgba(255,255,255,0.40) !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover-divider {
        border-top-color: rgba(99,102,241,0.30) !important;
      }
      /* The font-size / page-number-format range slider has no class —
         target the bare input[type=range] inside the popover. */
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-popover input[type="range"] {
        accent-color: #8b5cf6;
      }

      /* Inline chips (alignment selector, page-number alignment) */
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-chip:not(.is-active) {
        background: #0f172a !important;
        border-color: rgba(99,102,241,0.30) !important;
        color: #e2e8f0 !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-chip.tpl-chip-reset {
        background: rgba(245,158,11,0.18) !important;
        border-color: rgba(245,158,11,0.40) !important;
        color: #fbbf24 !important;
      }

      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-toggle-chip:not(.is-on) {
        background: #0f172a !important;
        border-color: rgba(99,102,241,0.30) !important;
        color: #e2e8f0 !important;
      }

      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-color-swatch {
        background: #0f172a !important;
        border-color: rgba(99,102,241,0.30) !important;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-logo-remove {
        background: rgba(248,113,113,0.18) !important;
        color: #fca5a5 !important;
      }

      /* Inline-editable title / subtitle in the header preview */
      .tpl-editable { caret-color: #6366f1; }
      .tpl-editable:hover { outline: 1px dashed rgba(99,102,241,0.40); outline-offset: 2px; border-radius: 4px; }
      .tpl-editable:focus { outline: 2px solid #6366f1; outline-offset: 2px; border-radius: 4px; background: rgba(99,102,241,0.04); }
      .tpl-editable.is-empty:before {
        content: attr(data-placeholder);
        opacity: 0.45; pointer-events: none;
      }
      :is([data-bs-theme="dark"],[data-layout-mode="dark"]) .tpl-editable:focus { background: rgba(99,102,241,0.10); }
    `}</style>
  );
}
