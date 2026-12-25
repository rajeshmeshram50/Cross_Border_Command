import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import type { Editor } from '@tiptap/react';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import type { Mark } from '@tiptap/pm/model';
import {
  LINE_HEIGHTS, PARA_SPACE, ROW_HEIGHTS, ctcInsertTable, withRowHeight, findKey, collectMatches,
  ctcApplyBorders, ctcChangeIndent, ctcDressNewCells, ctcOuterOrderedList, ctcToggleLegalList, ctcPageCount, isBoldOn, toggleBold, type FindMatch, type CtcMargins,
} from '../../operations/CtcRichEditor';
import { MasterField, MasterInput, MasterPicker, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MkSpin, type MasterPickOption } from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';

const P = {
  search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  print: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  spell: '<path d="m6 16 6-12 6 12"/><path d="M8 12h8"/><path d="m15 20 2 2 4-4"/>',
  paint: '<rect x="3" y="3" width="16" height="6" rx="2"/><path d="M19 6h2v5h-9v3"/><rect x="10" y="14" width="4" height="8" rx="1"/>',
  chev: '<polyline points="6 9 12 15 18 9"/>',
  minus: '<line x1="5" y1="12" x2="19" y2="12"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  bold: '<path d="M6 4h8a4 4 0 0 1 0 8H6z"/><path d="M6 12h9a4 4 0 0 1 0 8H6z"/>',
  italic: '<line x1="19" y1="4" x2="10" y2="4"/><line x1="14" y1="20" x2="5" y2="20"/><line x1="15" y1="4" x2="9" y2="20"/>',
  underline: '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" y1="20" x2="20" y2="20"/>',
  strike: '<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" y1="12" x2="20" y2="12"/>',
  sup: '<path d="m4 19 8-8"/><path d="m12 19-8-8"/><path d="M20 12h-4c0-1.5.44-2 1.5-2.5S20 8.33 20 7.25C20 6 19 5 17.5 5S15 6 15 7"/>',
  sub: '<path d="m4 5 8 8"/><path d="m12 5-8 8"/><path d="M20 19h-4c0-1.5.44-2 1.5-2.5S20 15.33 20 14.25C20 13 19 12 17.5 12S15 13 15 14"/>',
  color: '<path d="m6 15 6-12 6 12"/><path d="M8.5 10h7"/>',
  hilite: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  table: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/>',
  pb: '<path d="M5 3v5h14V3"/><path d="M5 21v-5h14v5"/><line x1="2" y1="12" x2="5" y2="12"/><line x1="9" y1="12" x2="15" y2="12"/><line x1="19" y1="12" x2="22" y2="12"/>',
  al: '<line x1="21" y1="6" x2="3" y2="6"/><line x1="15" y1="12" x2="3" y2="12"/><line x1="17" y1="18" x2="3" y2="18"/>',
  ac: '<line x1="21" y1="6" x2="3" y2="6"/><line x1="17" y1="12" x2="7" y2="12"/><line x1="19" y1="18" x2="5" y2="18"/>',
  ar: '<line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="12" x2="9" y2="12"/><line x1="21" y1="18" x2="7" y2="18"/>',
  aj: '<line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="12" x2="3" y2="12"/><line x1="21" y1="18" x2="3" y2="18"/>',
  lh: '<polyline points="3 7 6 4 9 7"/><polyline points="3 17 6 20 9 17"/><line x1="6" y1="4" x2="6" y2="20"/><line x1="13" y1="6" x2="21" y2="6"/><line x1="13" y1="12" x2="21" y2="12"/><line x1="13" y1="18" x2="21" y2="18"/>',
  ul: '<line x1="9" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="9" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  ol: '<line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  out: '<polyline points="7 8 3 12 7 16"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="6" x2="11" y2="6"/><line x1="21" y1="18" x2="11" y2="18"/>',
  ind: '<polyline points="3 8 7 12 3 16"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="6" x2="11" y2="6"/><line x1="21" y1="18" x2="11" y2="18"/>',
  clear: '<path d="M4 7V4h16v3"/><path d="M5 20h6"/><path d="M13 4 8 20"/><line x1="15" y1="15" x2="20" y2="20"/><line x1="20" y1="15" x2="15" y2="20"/>',
  tick: '<polyline points="20 6 9 17 4 12"/>',
  right: '<polyline points="9 18 15 12 9 6"/>',
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  paste: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>',
  selall: '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 3"/><polyline points="8 12 11 15 16 9"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  zoom: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>',
  tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  hr: '<line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="7" y2="6"/><line x1="3" y1="18" x2="7" y2="18"/>',
  text: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  para: '<path d="M13 4v16"/><path d="M17 4v16"/><path d="M19 4H9.5a4.5 4.5 0 0 0 0 9H13"/>',
  count: '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  up: '<polyline points="18 15 12 9 6 15"/>',
  newf: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/>',
  dl: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  setup: '<rect x="5" y="2" width="14" height="20" rx="2"/><rect x="8" y="5" width="8" height="14" rx="1" stroke-dasharray="2 2"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  omega: '<path d="M4 20h4.5a.5.5 0 0 0 .5-.5v-.3a.5.5 0 0 0-.25-.43A7.5 7.5 0 1 1 15.25 18.8a.5.5 0 0 0-.25.43v.27a.5.5 0 0 0 .5.5H20"/>',
  hf: '<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="17" x2="20" y2="17"/>',
  pn: '<rect x="4" y="2" width="16" height="20" rx="2"/><text x="12" y="16.5" font-size="7" text-anchor="middle" fill="currentColor" stroke="none">1</text>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
};
type IconName = keyof typeof P;

const svgHtml = new Map<string, { __html: string }>();
const htmlOf = (d: string) => {
  let html = svgHtml.get(d);
  if (!html) {
    html = { __html: d };
    svgHtml.set(d, html);
  }
  return html;
};

export const CdeSvg = ({ d, s = 16, w = 2.2 }: { d: string; s?: number; w?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={htmlOf(d)} />
);
const Ic = ({ n, s = 16, w = 2.2 }: { n: IconName; s?: number; w?: number }) => <CdeSvg d={P[n]} s={s} w={w} />;

const THEME = ['#083344', '#0e7490', '#0891b2', '#06b6d4', '#22d3ee', '#a5f3fc', '#047857', '#10b981', '#dc2626', '#f59e0b'];
const PALETTE = ['#000000', '#434343', '#666666', '#999999', '#b7b7b7', '#cccccc', '#d9d9d9', '#efefef', '#f3f3f3', '#ffffff', '#980000', '#ff0000', '#ff9900', '#ffff00', '#00ff00', '#00ffff', '#4a86e8', '#0000ff', '#9900ff', '#ff00ff', '#e6b8af', '#f4cccc', '#fce5cd', '#fff2cc', '#d9ead3', '#d0e0e3', '#c9daf8', '#cfe2f3', '#d9d2e9', '#ead1dc', '#dd7e6b', '#ea9999', '#f9cb9c', '#ffe599', '#b6d7a8', '#a2c4c9', '#a4c2f4', '#9fc5e8', '#b4a7d6', '#d5a6bd', '#cc4125', '#e06666', '#f6b26b', '#ffd966', '#93c47d', '#76a5af', '#6d9eeb', '#6fa8dc', '#8e7cc3', '#c27ba0', '#a61c00', '#cc0000', '#e69138', '#f1c232', '#6aa84f', '#45818e', '#3c78d8', '#3d85c6', '#674ea7', '#a64d79', '#85200c', '#990000', '#b45f06', '#bf9000', '#38761d', '#134f5c', '#1155cc', '#0b5394', '#351c75', '#741b47'];
const FONTS = [
  'Arial', 'Arial Black', 'Bahnschrift', 'Book Antiqua', 'Bookman Old Style', 'Calibri', 'Calibri Light', 'Cambria',
  'Candara', 'Century Gothic', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Courier New', 'DM Sans',
  'Franklin Gothic Medium', 'Garamond', 'Georgia', 'Helvetica', 'Impact', 'Lucida Console', 'Lucida Sans Unicode',
  'Palatino Linotype', 'Roboto', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
];
const SIZES = [8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, 72, 96];
const ZOOMS: ClmZoom[] = ['fit', 0.5, 0.75, 0.9, 1, 1.25, 1.5, 2];
const zoomLabel = (z: ClmZoom) => (z === 'fit' ? 'Fit' : `${Math.round(z * 100)}%`);

export type ClmZoom = number | 'fit';
export type ClmPaper = 'A4' | 'Letter' | 'Legal';
export type ClmPageSetup = { landscape: boolean; paper: ClmPaper; bg: string };
export const DEFAULT_PAGE_SETUP: ClmPageSetup = { landscape: false, paper: 'A4', bg: '#ffffff' };
const PAPER: Record<ClmPaper, [number, number]> = { A4: [794, 1123], Letter: [816, 1056], Legal: [816, 1344] };
const PAPER_OPTS: MasterPickOption[] = (Object.keys(PAPER) as ClmPaper[]).map(p => ({ value: p, title: p }));
export const clmPageSize = (s: ClmPageSetup) => { const [w, h] = PAPER[s.paper]; return s.landscape ? { w: h, h: w } : { w, h }; };
export const PAGE_GUTTER = 25;
const MARGIN_PRESETS = [{ t: 'Narrow', px: 48 }, { t: 'Normal', px: 96 }, { t: 'Wide', px: 144 }];
export const marginPreset = (m: CtcMargins) => {
  const inset = Math.round((m.left + m.right) / 2) + PAGE_GUTTER;
  return m.left === m.right ? MARGIN_PRESETS.find(p => Math.abs(p.px - inset) <= 3) : undefined;
};
export const MARGIN_WIDE = 144 - PAGE_GUTTER;
const PAGE_COLOURS: [string, string][] = [['#ffffff', 'White'], ['#fffdf5', 'Ivory'], ['#f5fdff', 'Ice'], ['#f7fef9', 'Mint']];
const inches = (px: number) => `${Math.round((px / 96) * 100) / 100} in`;
type StyleKey = 'p' | 'title' | 'subtitle' | 1 | 2 | 3;
const STYLES: { v: StyleKey; t: string; k: string; st: CSSProperties }[] = [
  { v: 'p', t: 'Normal text', k: 'Ctrl+Alt+0', st: { font: '400 13px Arial', color: 'var(--cde-st-ink)' } },
  { v: 'title', t: 'Title', k: '', st: { font: '400 20px Arial', color: 'var(--cde-st-ink)' } },
  { v: 'subtitle', t: 'Subtitle', k: '', st: { font: '400 15px Arial', color: 'var(--cde-st-sub)' } },
  { v: 1, t: 'Heading 1', k: 'Ctrl+Alt+1', st: { font: '400 18px Arial', color: 'var(--cde-st-ink)' } },
  { v: 2, t: 'Heading 2', k: 'Ctrl+Alt+2', st: { font: '400 15.5px Arial', color: 'var(--cde-st-ink)' } },
  { v: 3, t: 'Heading 3', k: 'Ctrl+Alt+3', st: { font: '700 13.5px Arial', color: 'var(--cde-st-sub)' } },
];
const CHARS = '₹ € £ $ ¥ ¢ © ® ™ ° ± × ÷ ≠ ≤ ≥ ≈ ∞ √ µ § ¶ • · … – — ‘ ’ “ ” « » ← → ↑ ↓ ↔ ⇒ ⇔ ✓ ✔ ✗ ✘ ★ ☆ ♦ ● ○ ■ □ ▲ ½ ¼ ¾ ¹ ² ³ α β γ δ π Σ Ω ∆ ∑ ∏ ∫ ✉ ☎ ⚠'.split(' ');
const FIGMA_LH = ['1', '1.15', '1.5', '2'];
type HfZone = 'header' | 'footer';
const MENU_NAMES = ['File', 'Edit', 'View', 'Insert', 'Format', 'Tools'] as const;
type MenuName = typeof MENU_NAMES[number];

export type ClmDocHf = { logo?: string | null; logoH?: number; header: string[]; footer: string[]; pageNumber?: boolean };
export type ClmDocPlaceholderGroup = { group: string; items: { label: string; token: string }[] };

export type ClmDocActions = {
  onUploadWord?: () => void;
  onPlaceholder?: () => void;
  onNewDocument?: () => void;
  onModeChange?: (readOnly: boolean) => void;
  placeholders?: () => ClmDocPlaceholderGroup[];
  onInsertToken?: (token: string) => void;
  onHeaderFooter?: (zone: HfZone) => void;
  onRemoveHeaderFooter?: (zone: HfZone) => void;
  onPageNumbers?: () => void;
  hf?: () => ClmDocHf;
  page?: { setup: ClmPageSetup; margins: CtcMargins; onChange: (setup: ClmPageSetup, margins: CtcMargins) => void };
  printTitle?: string;
  pageLabel?: (page: number, total: number) => string;
};

const dialogEsc = new WeakSet<Event>();
function useDialogEsc(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const mark = (ev: KeyboardEvent) => { if (ev.key === 'Escape') dialogEsc.add(ev); };
    window.addEventListener('keydown', mark, true);
    return () => window.removeEventListener('keydown', mark, true);
  }, [on]);
}

const docStats = (editor: Editor | null) => {
  const text = editor?.state.doc.textBetween(0, editor.state.doc.content.size, '\n', ' ') ?? '';
  let breaks = 0;
  editor?.state.doc.descendants(n => { if (n.type.name === 'pageBreak') breaks += 1; });
  return { pages: ctcPageCount(editor) ?? breaks + 1, words: (text.match(/\S+/g) ?? []).length, chars: text.replace(/\n/g, '').length, charsNoSpace: text.replace(/\s/g, '').length };
};

const scrollParent = (el: HTMLElement | null) => {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
};

type Item = {
  t: string;
  ic?: IconName;
  k?: string;
  on?: boolean;
  dis?: boolean;
  st?: CSSProperties;
  fn?: () => void;
  sub?: Entry[] | (() => Entry[]);
  panel?: () => ReactNode;
};
type Entry = Item | '-';
type Level = { items?: Entry[]; panel?: ReactNode; x: number; y: number; minW?: number; cls?: string };

const run = (editor: Editor) => editor.chain().focus() as any;
const hfField = () => {
  const a = document.activeElement;
  return a instanceof HTMLElement && a.isContentEditable && a.classList.contains('tpl-editable') ? a : null;
};
type HfMarks = { b: boolean; i: boolean; u: boolean };
const hfMarks = (): HfMarks | null => hfField()
  ? { b: document.queryCommandState('bold'), i: document.queryCommandState('italic'), u: document.queryCommandState('underline') }
  : null;
const hasDocKit = (editor: Editor | null) => !!editor?.extensionManager.extensions.some(x => x.name === 'docStyle');
const styleOf = (e: Editor | null) => {
  if (!e) return 'Normal text';
  for (const l of [1, 2, 3] as const) if (e.isActive('heading', { level: l })) return `Heading ${l}`;
  const d = e.getAttributes('paragraph').docStyle;
  return d === 'title' ? 'Title' : d === 'subtitle' ? 'Subtitle' : 'Normal text';
};
const ptOf = (v: unknown) => {
  const raw = String(v ?? '');
  if (!raw) return null;
  const n = parseFloat(raw);
  return raw.endsWith('px') ? Math.round(n * 0.75 * 2) / 2 : n;
};
const blockOf = (editor: Editor) => (Object.keys(editor.getAttributes('heading')).length ? editor.getAttributes('heading') : editor.getAttributes('paragraph'));
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function MenuLevel({ level, depth, onHover }: { level: Level; depth: number; onHover: (depth: number, item: Item, el: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: level.x, y: level.y, z: 1 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      x: level.x + r.width > innerWidth - 8 ? Math.max(8, innerWidth - r.width - 8) : level.x,
      y: level.y + r.height > innerHeight - 8 ? Math.max(8, innerHeight - r.height - 8) : level.y,
      z: (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1,
    });
  }, [level]);
  return (
    <div ref={ref} className={`cde-mn${level.cls ? ` ${level.cls}` : ''}`} data-depth={depth} data-hf-keep=""
      style={{ left: pos.x / pos.z, top: pos.y / pos.z, minWidth: level.minW }} onMouseDown={e => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault(); }}>
      {level.panel ?? level.items?.map((it, i) => it === '-'
        ? <div key={`s${i}`} className="cde-mn__sep" />
        : (
          <button key={it.t} type="button" className={`cde-mn__i${it.dis ? ' is-dis' : ''}${it.on ? ' is-on' : ''}`}
            onMouseEnter={e => onHover(depth, it, e.currentTarget)}
            onClick={e => { if (it.dis) return; if (it.sub || it.panel) onHover(depth, it, e.currentTarget); else it.fn?.(); }}>
            <span className="cde-mn__ic">{it.ic ? <Ic n={it.ic} s={15} /> : it.on ? <Ic n="tick" s={15} w={2.6} /> : null}</span>
            <span className="cde-mn__t" style={it.st}>{it.t}</span>
            {it.k && <span className="cde-mn__k">{it.k}</span>}
            {(it.sub || it.panel) && <span className="cde-mn__k"><Ic n="right" s={13} /></span>}
          </button>
        ))}
    </div>
  );
}

function FindPanel({ editor, readOnly, onClose }: { editor: Editor; readOnly?: boolean; onClose: () => void }) {
  const seed = (() => {
    const { from, to, empty } = editor.state.selection;
    const picked = empty ? '' : editor.state.doc.textBetween(from, to, ' ').trim();
    return picked && !picked.includes('\n') && picked.length <= 120 ? picked : '';
  })();
  const [term, setTerm] = useState(seed);
  const [rep, setRep] = useState('');
  const [mc, setMc] = useState(false);
  const [, bump] = useState(0);
  const visited = useRef(false);

  const push = useCallback((t: string, c: boolean) => {
    const matches = t ? collectMatches(editor.state.doc, t, c) : [];
    editor.view.dispatch(editor.state.tr.setMeta(findKey, { term: t, matchCase: c, index: 0, matches }));
    visited.current = false;
    bump(n => n + 1);
  }, [editor]);

  useEffect(() => {
    if (seed) push(seed, false);
    return () => {
      const tr = editor.state.tr.setMeta(findKey, { term: '', matchCase: false, index: 0, matches: [] });
      editor.view.dispatch(editor.state.selection.empty ? tr : tr.setSelection(TextSelection.create(tr.doc, editor.state.selection.to)));
    };
  }, [editor, push, seed]);

  const matches: FindMatch[] = term ? collectMatches(editor.state.doc, term, mc) : [];
  const idx = Math.min(findKey.getState(editor.state)?.index ?? 0, Math.max(0, matches.length - 1));

  const step = (d: number) => {
    if (!matches.length) return;
    const next = visited.current ? (idx + d + matches.length) % matches.length : idx;
    visited.current = true;
    const m = matches[next];
    editor.view.dispatch(editor.state.tr.setMeta(findKey, { index: next }).setSelection(TextSelection.create(editor.state.doc, m.from, m.to)));
    try {
      const at = editor.view.domAtPos(m.from).node as HTMLElement;
      (at.nodeType === 3 ? at.parentElement : at)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch { /* empty */ }
    bump(n => n + 1);
  };
  const replaceOne = () => {
    const m = matches[idx];
    if (!m) return;
    editor.view.dispatch(editor.state.tr.insertText(rep, m.from, m.to));
    push(term, mc);
  };
  const replaceAll = () => {
    if (!matches.length) return;
    const tr = editor.state.tr;
    for (let i = matches.length - 1; i >= 0; i--) tr.insertText(rep, matches[i].from, matches[i].to);
    editor.view.dispatch(tr);
    push(term, mc);
  };

  return (
    <div className="cde-find" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="cde-find__hd">
        <span><Ic n="search" s={13} /></span>
        <b>Find and replace</b>
        <button type="button" className="cde-ib" title="Close" onClick={onClose}><Ic n="close" s={14} /></button>
      </div>
      <div className="cde-find__row">
        <label htmlFor="cdeFindQ">Find</label>
        <div className="cde-find__in">
          <input id="cdeFindQ" className="cde-in" autoFocus value={term} placeholder="Find in document"
            onChange={e => { setTerm(e.target.value); push(e.target.value, mc); }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } }} />
          <em>{term ? `${matches.length ? idx + 1 : 0} of ${matches.length}` : ''}</em>
        </div>
        <button type="button" className="cde-ib" title="Previous" disabled={!matches.length} onClick={() => step(-1)}><Ic n="up" s={14} /></button>
        <button type="button" className="cde-ib" title="Next" disabled={!matches.length} onClick={() => step(1)}><Ic n="chev" s={14} /></button>
      </div>
      <div className="cde-find__row cde-find__row--r">
        <label htmlFor="cdeFindR">Replace with</label>
        <input id="cdeFindR" className="cde-in" disabled={readOnly} value={rep} placeholder="Replacement text" onChange={e => setRep(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); replaceOne(); } }} />
      </div>
      <label className="cde-find__case">
        <input type="checkbox" checked={mc} onChange={e => { setMc(e.target.checked); push(term, e.target.checked); }} />
        Match case
      </label>
      <div className="cde-find__ft">
        <button type="button" className="cde-act" disabled={readOnly || !matches.length} onClick={replaceOne}>Replace</button>
        <button type="button" className="cde-act" disabled={readOnly || !matches.length} onClick={replaceAll}>Replace all</button>
      </div>
    </div>
  );
}

function useSettledDoc(editor: Editor | null, on: boolean) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!editor || !on) return;
    let timer = 0;
    const onTr = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTick(n => n + 1), 400);
    };
    editor.on('transaction', onTr);
    return () => { window.clearTimeout(timer); editor.off('transaction', onTr); };
  }, [editor, on]);
  return tick;
}

export function useClmDocChrome(editor: Editor | null, actions: ClmDocActions = {}) {
  const [levels, setLevels] = useState<Level[]>([]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [zoom, setZoom] = useState<ClmZoom>(1);
  const [spell, setSpell] = useState(true);
  const [ro, setRo] = useState(false);
  const [showRuler, setShowRuler] = useState(true);
  const [showOutline, setShowOutline] = useState(false);
  const [showWc, setShowWc] = useState(false);
  const [dialog, setDialog] = useState<null | 'new' | 'setup' | 'wc' | 'link'>(null);
  const settled = useSettledDoc(editor, showWc || showOutline);
  const wcStats = useMemo(() => (showWc && editor ? docStats(editor) : null), [editor, showWc, settled]);
  const chordRef = useRef(0);
  const toast = useToast();
  const modeRef = useRef(actions.onModeChange);
  modeRef.current = actions.onModeChange;
  const [findOpen, setFindOpen] = useState(false);
  const [paint, setPaint] = useState<null | { marks: { type: string; attrs: Record<string, unknown> }[] }>(null);
  const [, bump] = useState(0);
  const [hfSel, setHfSel] = useState<HfMarks | null>(null);
  const syncHf = useCallback(() => {
    const n = hfMarks();
    setHfSel(prev => (!n || !prev ? n : prev.b === n.b && prev.i === n.i && prev.u === n.u ? prev : n));
  }, []);
  useEffect(() => {
    document.addEventListener('selectionchange', syncHf);
    document.addEventListener('focusin', syncHf);
    document.addEventListener('input', syncHf);
    return () => {
      document.removeEventListener('selectionchange', syncHf);
      document.removeEventListener('focusin', syncHf);
      document.removeEventListener('input', syncHf);
    };
  }, [syncHf]);
  const hfDo = (cmd: string, val?: string) => {
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand(cmd, false, val);
    syncHf();
  };
  const sizeRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<HTMLElement | null>(null);
  const [sizeDraft, setSizeDraft] = useState<string | null>(null);

  useEffect(() => {
    if (!editor) return;
    let raf = 0;
    let pause = 0;
    let changedAt = -Infinity;
    const flush = () => bump(n => n + 1);
    const on = ({ transaction: tr }: { transaction: Transaction }) => {
      if (!tr.docChanged && !tr.selectionSet && !tr.storedMarksSet) return;
      if (tr.docChanged) changedAt = performance.now();
      cancelAnimationFrame(raf);
      window.clearTimeout(pause);
      if (performance.now() - changedAt < 40) pause = window.setTimeout(flush, 150);
      else raf = requestAnimationFrame(flush);
    };
    editor.on('transaction', on);
    editor.on('selectionUpdate', on);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(pause); editor.off('transaction', on); editor.off('selectionUpdate', on); };
  }, [editor]);

  useEffect(() => { if (editor) editor.view.dom.setAttribute('spellcheck', String(spell)); }, [editor, spell]);

  useDialogEsc(!!dialog);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!ro, false);
    modeRef.current?.(ro);
  }, [editor, ro]);

  const closeMenus = useCallback(() => { setLevels([]); setOpenKey(null); }, []);
  const menusOpen = levels.length > 0;

  useEffect(() => {
    if (!menusOpen) return;
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('.cde-mn') || t.closest('[data-cde-trig]')) return;
      closeMenus();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeMenus(); } };
    const away = (e: Event) => {
      const t = e.target as Node;
      const a = anchorRef.current;
      if (!a || t === a || (t instanceof Element && t.closest('.cde-mn'))) return;
      if (t === document || t.contains(a)) closeMenus();
    };
    document.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', closeMenus);
    document.addEventListener('scroll', away, true);
    return () => {
      document.removeEventListener('mousedown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', closeMenus);
      document.removeEventListener('scroll', away, true);
    };
  }, [menusOpen, closeMenus]);

  useEffect(() => {
    if (!paint || !editor) return;
    const up = () => window.setTimeout(() => {
      if (editor.state.selection.empty) return;
      let c = run(editor).unsetAllMarks();
      paint.marks.forEach(m => { c = c.setMark(m.type, m.attrs); });
      c.run();
      setPaint(null);
    }, 0);
    editor.view.dom.addEventListener('mouseup', up);
    return () => editor.view.dom.removeEventListener('mouseup', up);
  }, [paint, editor]);

  const below = (el: HTMLElement): [number, number] => { const r = el.getBoundingClientRect(); return [r.left, r.bottom + 4]; };
  const openAt = (key: string, el: HTMLElement, level: Omit<Level, 'x' | 'y'>) => {
    if (openKey === key) { closeMenus(); return; }
    const [x, y] = below(el);
    anchorRef.current = el;
    setOpenKey(key);
    setLevels([{ ...level, x, y }]);
  };

  const onHover = (depth: number, it: Item, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const next = it.dis ? null
      : it.panel ? { panel: it.panel(), x: r.right + 2, y: r.top - 6 }
      : it.sub ? { items: typeof it.sub === 'function' ? it.sub() : it.sub, x: r.right + 2, y: r.top - 6 }
      : null;
    setLevels(prev => {
      const keep = prev.slice(0, depth + 1);
      return next ? [...keep, next] : keep;
    });
  };

  const doThen = (fn: () => void) => () => { closeMenus(); fn(); };

  const docHTML = (word = false) => {
    if (!editor) return '';
    const ps = actions.page?.setup ?? DEFAULT_PAGE_SETUP;
    const m = actions.page?.margins ?? { left: PAGE_GUTTER, right: PAGE_GUTTER };
    const ml = m.left + PAGE_GUTTER;
    const mr = m.right + PAGE_GUTTER;
    const mv = Math.round((ml + mr) / 2);
    const hf = actions.hf?.();
    const logo = hf?.logo ? `<img src="${esc(new URL(hf.logo, window.location.href).href)}" alt="" style="height:${hf.logoH ?? 62}px">` : '';
    const lines = (l: string[]) => l.filter(t => t.trim()).map(t => `<div>${esc(t)}</div>`).join('');
    const head = hf && (logo || hf.header.some(t => t.trim())) ? `<div class="cde-hf cde-hf--h">${logo}${lines(hf.header)}</div>` : '';
    const foot = hf && hf.footer.some(t => t.trim()) ? `<div class="cde-hf cde-hf--f">${lines(hf.footer)}</div>` : '';
    const ns = word ? ' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"' : '';
    const css = `@page{size:${ps.paper} ${ps.landscape ? 'landscape' : 'portrait'};margin:${mv / 96}in ${mr / 96}in ${mv / 96}in ${ml / 96}in}body{font:11pt/1.5 Arial,sans-serif;color:#000;background:${ps.bg}}h1{font-size:20pt;font-weight:400;margin:14pt 0 6pt}h2{font-size:16pt;font-weight:400;margin:12pt 0 4pt}h3{font-size:14pt;font-weight:400;color:#434343;margin:10pt 0 4pt}p{margin:0 0 6pt}table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:5pt;vertical-align:top}img{max-width:100%}div.page-break{page-break-after:always;height:0;overflow:hidden}ul[data-type=taskList]{list-style:none;padding-left:4px}ul[data-type=taskList] li{display:flex;gap:6px}ul[data-type=taskList] li>label{flex:0 0 auto}ul[data-type=taskList] li[data-checked=true]>div{text-decoration:line-through;color:#777}.cde-hf{color:#555;font-size:9pt}.cde-hf--h{border-bottom:1px solid #ddd;padding-bottom:6pt;margin-bottom:12pt}.cde-hf--f{border-top:1px solid #ddd;padding-top:6pt;margin-top:18pt}`;
    return `<!DOCTYPE html><html${ns}><head><meta charset="utf-8"><title>${esc(actions.printTitle || 'Trade Document')}</title><style>${css}</style></head><body>${head}${editor.getHTML()}${foot}</body></html>`;
  };

  const print = () => {
    if (!editor) return;
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) { toast.warning('Allow pop-ups to print this document'); return; }
    w.document.write(docHTML());
    w.document.close();
    w.setTimeout(() => { w.focus(); w.print(); }, 300);
  };

  const download = (ext: 'doc' | 'html' | 'txt') => {
    if (!editor) return;
    const name = (actions.printTitle || 'trade-document').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'trade-document';
    const hf = actions.hf?.();
    const blob = ext === 'txt'
      ? new Blob([[hf?.header.join('\n') ?? '', editor.getText({ blockSeparator: '\n' }), hf?.footer.join('\n') ?? ''].filter(t => t.trim()).join('\n\n')], { type: 'text/plain' })
      : ext === 'doc'
        ? new Blob(['\ufeff' + docHTML(true)], { type: 'application/msword' })
        : new Blob([docHTML()], { type: 'text/html' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}.${ext}`;
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast.success(`Downloaded ${name}.${ext}`);
  };

  const setMode = (next: boolean) => {
    setRo(next);
    toast.info(next ? 'Viewing mode — the document is read-only' : 'Editing mode');
  };

  const clearDocument = () => {
    setDialog(null);
    if (!editor) return;
    editor.chain().focus().clearContent(true).run();
    actions.onNewDocument?.();
  };

  const insertDate = () => {
    if (!editor) return;
    run(editor).insertContent(new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })).run();
  };

  const setSize = (pt: number) => {
    if (!editor || !(pt > 0)) return;
    const v = Math.max(1, Math.min(400, Math.round(pt * 2) / 2));
    run(editor).setFontSize(`${v}pt`).run();
  };

  const setStyle = (v: StyleKey) => {
    if (!editor) return;
    if (typeof v === 'number') { run(editor).setHeading({ level: v }).run(); return; }
    const c = run(editor).setParagraph();
    (hasDocKit(editor) ? c.updateAttributes('paragraph', { docStyle: v === 'p' ? null : v }) : c).run();
  };

  const caps = (mode: 'l' | 'u' | 't') => {
    const e = editor;
    if (!e || e.state.selection.empty) return;
    const { from, to } = e.state.selection;
    const segs: { from: number; to: number; text: string; marks: readonly Mark[] }[] = [];
    e.state.doc.nodesBetween(from, to, (n, pos) => {
      if (!n.isText || !n.text) return;
      const a = Math.max(from, pos);
      const b = Math.min(to, pos + n.nodeSize);
      if (b > a) segs.push({ from: a, to: b, text: n.text.slice(a - pos, b - pos), marks: n.marks });
    });
    const conv = (t: string) => (mode === 'l' ? t.toLowerCase() : mode === 'u' ? t.toUpperCase() : t.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()));
    const all = segs.map(x => x.text).join('');
    const out = conv(all);
    const same = out.length === all.length;
    let off = 0;
    const next = segs.map(x => { const t = same ? out.slice(off, off + x.text.length) : conv(x.text); off += x.text.length; return t; });
    const tr = e.state.tr;
    for (let i = segs.length - 1; i >= 0; i--) {
      if (next[i] !== segs[i].text) tr.replaceWith(segs[i].from, segs[i].to, e.schema.text(next[i], segs[i].marks));
    }
    tr.setSelection(TextSelection.create(tr.doc, from, tr.mapping.map(to)));
    e.view.dispatch(tr);
    e.commands.focus();
  };

  const charsPanel = () => (
    <div className="cde-ch">
      <div className="cde-pal__l">Special characters</div>
      <div className="cde-ch__g">
        {CHARS.map(c => (
          <button key={c} type="button" title={c} onClick={() => { closeMenus(); if (editor) run(editor).insertContent(c).run(); }}>{c}</button>
        ))}
      </div>
    </div>
  );

  const styleItems = (): Entry[] => {
    const cur = styleOf(editor);
    const kit = hasDocKit(editor);
    return STYLES.filter(x => kit || typeof x.v === 'number' || x.v === 'p').map(x => ({ t: x.t, k: x.k || undefined, on: cur === x.t, st: x.st, fn: () => setStyle(x.v) }));
  };

  const placeholderItems = (): Entry[] => (actions.placeholders?.() ?? []).map(g => ({
    t: g.group, ic: 'tag' as IconName,
    sub: g.items.map(i => ({ t: i.label, k: i.token, fn: () => actions.onInsertToken?.(i.token) })),
  }));

  const clearFormatting = () => {
    if (hfField()) { hfDo('removeFormat'); return; }
    if (!editor) return;
    run(editor).unsetAllMarks().clearNodes().unsetTextAlign().unsetLineHeight().run();
  };

  const startPaint = () => {
    if (!editor) return;
    if (paint) { setPaint(null); return; }
    const marks = editor.state.selection.$from.marks().map(m => ({ type: m.type.name, attrs: { ...m.attrs } }));
    setPaint({ marks });
  };

  const tablePanel = () => <TableGrid onPick={(r, c) => { if (editor) ctcInsertTable(editor, r, c); closeMenus(); }} />;
  const colorPanel = (kind: 'fore' | 'back') => {
    const cur = editor ? String(editor.getAttributes('textStyle')[kind === 'fore' ? 'color' : 'backgroundColor'] ?? '') : '';
    const apply = (c: string | null) => {
      if (hfField()) {
        hfDo(kind === 'fore' ? 'foreColor' : 'hiliteColor', c ?? (kind === 'fore' ? 'inherit' : 'transparent'));
        closeMenus();
        return;
      }
      if (!editor) return;
      const ch = run(editor);
      if (kind === 'fore') (c ? ch.setColor(c) : ch.unsetColor()).run();
      else (c ? ch.setBackgroundColor(c) : ch.unsetBackgroundColor()).run();
      closeMenus();
    };
    const sw = (c: string) => <button key={c} type="button" className={`cde-sw${cur.toLowerCase() === c ? ' is-on' : ''}`} style={{ background: c }} title={c} onClick={() => apply(c)} />;
    return (
      <div className="cde-pal">
        <button type="button" className="cde-pal__reset" onClick={() => apply(null)}><Ic n={kind === 'fore' ? 'color' : 'hilite'} s={14} />{kind === 'fore' ? 'Reset' : 'None'}</button>
        <div className="cde-pal__l">Theme</div>
        <div className="cde-pal__g">{THEME.map(sw)}</div>
        <div className="cde-pal__g">{PALETTE.slice(0, 10).map(sw)}</div>
        <div className="cde-pal__g cde-pal__g--gap">{PALETTE.slice(10, 20).map(sw)}</div>
        <div className="cde-pal__g">{PALETTE.slice(20).map(sw)}</div>
        <div className="cde-pal__l">Custom</div>
        <label className="cde-pal__cus">
          <input type="color" defaultValue={cur || '#0e7490'} onChange={e => apply(e.target.value)} />
          <span><Ic n="plus" s={13} w={2.6} />Pick a custom colour</span>
        </label>
      </div>
    );
  };
  const openLink = () => {
    closeMenus();
    if (editor && editor.state.selection.empty && editor.isActive('link')) editor.chain().extendMarkRange('link').run();
    setDialog('link');
  };

  const buildMenus = (): Record<MenuName, Entry[]> => {
    const e = editor;
    const has = !!e;
    const inTable = !!e?.isActive('table');
    const lh = e ? String(blockOf(e).lineHeight || '') : '';
    const tableRun = (fn: (c: any) => any, dress = false) => () => { if (!e) return; fn(run(e)).run(); if (dress) ctcDressNewCells(e); };
    const hf = actions.hf?.();
    const hfHas = {
      header: !!hf && (!!hf.logo || hf.header.some(t => t.trim())),
      footer: !!hf && (!!hf.pageNumber || hf.footer.some(t => t.trim())),
    };
    const lock = (items: Entry[]): Entry[] => (ro ? items.map(it => (it === '-' ? it : { ...it, dis: true })) : items);
    return {
      File: [
        { t: 'New document', ic: 'newf', dis: !has || ro, fn: () => setDialog('new') },
        { t: 'Upload Word document', ic: 'upload', dis: !actions.onUploadWord || ro, fn: actions.onUploadWord },
        '-',
        { t: 'Download', ic: 'dl', dis: !has, sub: [
          { t: 'Microsoft Word (.doc)', fn: () => download('doc') },
          { t: 'PDF document (.pdf)', fn: print },
          { t: 'Web page (.html)', fn: () => download('html') },
          { t: 'Plain text (.txt)', fn: () => download('txt') },
        ] },
        '-',
        { t: 'Page setup', ic: 'setup', dis: !actions.page, fn: () => setDialog('setup') },
        { t: 'Print', ic: 'print', k: 'Ctrl+P', dis: !has, fn: print },
      ],
      Edit: [
        { t: 'Undo', ic: 'undo', k: 'Ctrl+Z', dis: ro || !e?.can().undo(), fn: () => e && run(e).undo().run() },
        { t: 'Redo', ic: 'redo', k: 'Ctrl+Y', dis: ro || !e?.can().redo(), fn: () => e && run(e).redo().run() },
        '-',
        { t: 'Cut', ic: 'cut', k: 'Ctrl+X', dis: !has || ro, fn: () => { e?.commands.focus(); document.execCommand('cut'); } },
        { t: 'Copy', ic: 'copy', k: 'Ctrl+C', dis: !has, fn: () => { e?.commands.focus(); document.execCommand('copy'); } },
        { t: 'Paste', ic: 'paste', k: 'Ctrl+V', dis: !has || ro, fn: () => { void navigator.clipboard?.readText?.().then(t => e && run(e).insertContent(esc(t).replace(/\n/g, '<br>')).run()).catch(() => undefined); } },
        '-',
        { t: 'Select all', ic: 'selall', k: 'Ctrl+A', dis: !has, fn: () => e && run(e).selectAll().run() },
        { t: 'Delete', ic: 'trash', dis: !has || ro, fn: () => e && run(e).deleteSelection().run() },
        '-',
        { t: 'Find and replace', ic: 'search', k: 'Ctrl+H', dis: !has, fn: () => setFindOpen(true) },
      ],
      View: [
        { t: 'Mode', ic: ro ? 'eye' : 'pen', dis: !has, sub: [
          { t: 'Editing', ic: 'pen', on: !ro, fn: () => setMode(false) },
          { t: 'Viewing', ic: 'eye', on: ro, fn: () => setMode(true) },
        ] },
        '-',
        { t: 'Show ruler', on: showRuler, fn: () => setShowRuler(v => !v) },
        { t: 'Show document outline', k: 'Ctrl+Alt+H', on: showOutline, dis: !has, fn: () => setShowOutline(v => !v) },
        { t: 'Show word count', on: showWc, dis: !has, fn: () => setShowWc(v => !v) },
        '-',
        { t: 'Zoom', ic: 'zoom', sub: ZOOMS.map(z => ({ t: zoomLabel(z), on: zoom === z, fn: () => setZoom(z) })) },
      ],
      Insert: lock([
        { t: 'Table', ic: 'table', dis: !has, panel: tablePanel },
        actions.placeholders
          ? { t: 'Placeholder', ic: 'tag', dis: !actions.onInsertToken || !actions.placeholders().length, sub: placeholderItems }
          : { t: 'Placeholder', ic: 'tag', dis: !actions.onPlaceholder, fn: actions.onPlaceholder },
        '-',
        { t: 'Link', ic: 'link', k: 'Ctrl+K', dis: !has, fn: openLink },
        { t: 'Date', ic: 'cal', dis: !has, fn: insertDate },
        { t: 'Special characters', ic: 'omega', dis: !has, panel: charsPanel },
        { t: 'Horizontal line', ic: 'hr', dis: !has, fn: () => e && run(e).setHorizontalRule().run() },
        '-',
        { t: 'Break', ic: 'pb', dis: !has, sub: [
          { t: 'Page break', k: 'Ctrl+Enter', fn: () => e && run(e).setPageBreak().run() },
        ] },
        { t: 'Headers & footers', ic: 'hf', dis: !actions.onHeaderFooter, sub: [
          { t: 'Header', k: 'Ctrl+Alt+O Ctrl+Alt+H', fn: () => actions.onHeaderFooter?.('header') },
          { t: 'Footer', k: 'Ctrl+Alt+O Ctrl+Alt+F', fn: () => actions.onHeaderFooter?.('footer') },
        ] },
        { t: 'Page numbers', ic: 'pn', dis: !actions.onPageNumbers, sub: [
          { t: 'In footer', on: !!hf?.pageNumber, fn: () => actions.onPageNumbers?.() },
          { t: 'In header', dis: true },
        ] },
      ]),
      Format: lock([
        { t: 'Text', ic: 'text', dis: !has, sub: [
          { t: 'Bold', ic: 'bold', k: 'Ctrl+B', on: hfSel ? hfSel.b : e ? isBoldOn(e) : false, fn: () => hfField() ? hfDo('bold') : e && toggleBold(e) },
          { t: 'Italic', ic: 'italic', k: 'Ctrl+I', on: hfSel ? hfSel.i : e?.isActive('italic'), fn: () => hfField() ? hfDo('italic') : e && run(e).toggleItalic().run() },
          { t: 'Underline', ic: 'underline', k: 'Ctrl+U', on: hfSel ? hfSel.u : e?.isActive('underline'), fn: () => hfField() ? hfDo('underline') : e && run(e).toggleUnderline().run() },
          { t: 'Strikethrough', ic: 'strike', k: 'Alt+Shift+5', on: e?.isActive('strike'), fn: () => e && run(e).toggleStrike().run() },
          { t: 'Superscript', ic: 'sup', k: 'Ctrl+.', on: e?.isActive('superscript'), fn: () => e && run(e).unsetSubscript().toggleSuperscript().run() },
          { t: 'Subscript', ic: 'sub', k: 'Ctrl+,', on: e?.isActive('subscript'), fn: () => e && run(e).unsetSuperscript().toggleSubscript().run() },
          '-',
          { t: 'Size', sub: [
            { t: 'Increase font size', k: 'Ctrl+Shift+.', fn: () => setSize(size + 1) },
            { t: 'Decrease font size', k: 'Ctrl+Shift+,', fn: () => setSize(size - 1) },
          ] },
          { t: 'Capitalisation', sub: [
            { t: 'lowercase', dis: !!e?.state.selection.empty, fn: () => caps('l') },
            { t: 'UPPERCASE', dis: !!e?.state.selection.empty, fn: () => caps('u') },
            { t: 'Title Case', dis: !!e?.state.selection.empty, fn: () => caps('t') },
          ] },
        ] },
        { t: 'Paragraph styles', ic: 'para', dis: !has, sub: styleItems },
        { t: 'Align & indent', ic: 'al', dis: !has, sub: [
          { t: 'Left', ic: 'al', k: 'Ctrl+Shift+L', fn: () => e && run(e).setTextAlign('left').run() },
          { t: 'Centre', ic: 'ac', k: 'Ctrl+Shift+E', fn: () => e && run(e).setTextAlign('center').run() },
          { t: 'Right', ic: 'ar', k: 'Ctrl+Shift+R', fn: () => e && run(e).setTextAlign('right').run() },
          { t: 'Justified', ic: 'aj', k: 'Ctrl+Shift+J', fn: () => e && run(e).setTextAlign('justify').run() },
          '-',
          { t: 'Increase indent', ic: 'ind', k: 'Ctrl+]', fn: () => e && ctcChangeIndent(e, 1) },
          { t: 'Decrease indent', ic: 'out', k: 'Ctrl+[', fn: () => e && ctcChangeIndent(e, -1) },
        ] },
        { t: 'Line & paragraph spacing', ic: 'lh', dis: !has, sub: () => spacingItems(lh) },
        { t: 'Bullets & numbering', ic: 'ul', dis: !has, sub: [
          { t: 'Bulleted list', ic: 'ul', k: 'Ctrl+Shift+8', on: e?.isActive('bulletList'), fn: () => e && run(e).toggleBulletList().run() },
          { t: 'Numbered list', ic: 'ol', k: 'Ctrl+Shift+7', on: e?.isActive('orderedList'), fn: () => e && run(e).toggleOrderedList().run() },
          { t: 'Checklist', ic: 'tick', k: 'Ctrl+Shift+9', dis: !hasDocKit(e), on: e?.isActive('taskList'), fn: () => e && run(e).toggleTaskList().run() },
          { t: 'Sub points (1.1, 1.1.1)', on: !!(e && ctcOuterOrderedList(e)?.node.attrs.legal), fn: () => e && ctcToggleLegalList(e) },
        ] },
        { t: 'Table', ic: 'table', dis: !inTable, sub: [
          { t: 'Insert row above', fn: tableRun(c => c.addRowBefore(), true) },
          { t: 'Insert row below', fn: tableRun(c => c.addRowAfter(), true) },
          { t: 'Insert column left', fn: tableRun(c => c.addColumnBefore(), true) },
          { t: 'Insert column right', fn: tableRun(c => c.addColumnAfter(), true) },
          '-',
          { t: 'Row height', sub: ROW_HEIGHTS.map(h => ({ t: h.label, fn: () => { if (!e) return; run(e).updateAttributes('tableRow', { style: withRowHeight(e.getAttributes('tableRow')?.style ?? null, h.value) }).run(); } })) },
          { t: 'Borders', sub: [
            { t: 'All borders', fn: () => e && ctcApplyBorders(e, 'all', 'table') },
            { t: 'Row - bottom line', fn: () => e && ctcApplyBorders(e, 'bottom', 'row') },
            { t: 'No borders', fn: () => e && ctcApplyBorders(e, 'none', 'table') },
          ] },
          '-',
          { t: 'Merge cells', fn: tableRun(c => c.mergeCells()) },
          { t: 'Split cell', fn: tableRun(c => c.splitCell()) },
          { t: 'Toggle header row', fn: tableRun(c => c.toggleHeaderRow()) },
          '-',
          { t: 'Delete row', ic: 'trash', fn: tableRun(c => c.deleteRow()) },
          { t: 'Delete column', ic: 'trash', fn: tableRun(c => c.deleteColumn()) },
          { t: 'Delete table', ic: 'trash', fn: tableRun(c => c.deleteTable()) },
        ] },
        { t: 'Headers & footers', ic: 'hf', dis: !actions.onHeaderFooter, sub: [
          { t: 'Edit header', fn: () => actions.onHeaderFooter?.('header') },
          { t: 'Edit footer', fn: () => actions.onHeaderFooter?.('footer') },
          '-',
          { t: 'Remove header', dis: !hfHas.header || !actions.onRemoveHeaderFooter, fn: () => actions.onRemoveHeaderFooter?.('header') },
          { t: 'Remove footer', dis: !hfHas.footer || !actions.onRemoveHeaderFooter, fn: () => actions.onRemoveHeaderFooter?.('footer') },
        ] },
        '-',
        { t: 'Clear formatting', ic: 'clear', k: 'Ctrl+\\', dis: !has, fn: clearFormatting },
      ]),
      Tools: [
        { t: 'Spelling and grammar check', ic: 'spell', on: spell, fn: () => setSpell(v => !v) },
        { t: 'Word count', ic: 'count', k: 'Ctrl+Shift+C', dis: !has, fn: () => setDialog('wc') },
        '-',
        { t: 'Find and replace', ic: 'search', k: 'Ctrl+H', dis: !has, fn: () => setFindOpen(true) },
      ],
    };
  };

  const spacingItems = (lh: string): Entry[] => {
    const e = editor;
    if (!e) return [];
    const b = blockOf(e);
    return [
      ...LINE_HEIGHTS.filter(h => FIGMA_LH.includes(h)).map(h => ({ t: h === '1' ? 'Single' : h === '2' ? 'Double' : h, on: lh === h, fn: () => run(e).setLineHeight(h).run() })),
      '-' as const,
      { t: 'Add space before paragraph', on: !!b.spaceBefore, fn: () => run(e).setSpaceBefore(b.spaceBefore ? null : PARA_SPACE).run() },
      { t: 'Add space after paragraph', on: !!b.spaceAfter, fn: () => run(e).setSpaceAfter(PARA_SPACE).run() },
      { t: 'Remove space after paragraph', dis: !b.spaceAfter, fn: () => run(e).setSpaceAfter(null).run() },
    ];
  };

  const wrapFns = (items: Entry[]): Entry[] => items.map(it => (it === '-' ? it : {
    ...it,
    fn: it.fn ? doThen(it.fn) : undefined,
    sub: it.sub ? () => wrapFns(typeof it.sub === 'function' ? it.sub() : it.sub as Entry[]) : undefined,
  }));

  const openMenu = (name: MenuName, el: HTMLElement) => {
    const [x, y] = below(el);
    anchorRef.current = el;
    setOpenKey(`mb:${name}`);
    setLevels([{ items: wrapFns(buildMenus()[name]), x, y, minW: 250 }]);
  };

  const searchPanel = () => {
    type Hit = { path: string[]; fn: () => void; k?: string; ic?: IconName };
    const flat: Hit[] = [];
    const menus = buildMenus();
    const walk = (items: Entry[], path: string[]) => items.forEach(it => {
      if (it === '-' || it.dis) return;
      if (it.sub) walk(typeof it.sub === 'function' ? it.sub() : it.sub, [...path, it.t]);
      else if (it.fn) flat.push({ path: [...path, it.t], fn: it.fn, k: it.k, ic: it.ic });
    });
    MENU_NAMES.forEach(n => walk(menus[n], [n]));
    return <MenuSearch hits={flat} onRun={fn => { closeMenus(); fn(); }} />;
  };

  const e = editor;
  const style = styleOf(e);
  const font = e ? String(e.getAttributes('textStyle').fontFamily || '').split(',')[0].replace(/["']/g, '') || 'Default' : 'Default';
  const size = (e && ptOf(e.getAttributes('textStyle').fontSize)) || 11;
  const fc = e ? String(e.getAttributes('textStyle').color || '#000000') : '#000000';
  const hc = e ? String(e.getAttributes('textStyle').backgroundColor || '#ffff00') : '#ffff00';
  const alignIc: IconName = e?.isActive({ textAlign: 'center' }) ? 'ac' : e?.isActive({ textAlign: 'right' }) ? 'ar' : e?.isActive({ textAlign: 'justify' }) ? 'aj' : 'al';
  const isOpen = (k: string) => openKey === k && menusOpen;
  const ed = !!e && !ro;
  const bodyEd = ed && !hfSel;


  const menuBar = (
    <div className="cde-mb" role="menubar" data-hf-keep="">
      {MENU_NAMES.map(n => (
        <button key={n} type="button" role="menuitem" data-cde-trig="" className={`cde-mb__b${openKey === `mb:${n}` && menusOpen ? ' is-on' : ''}`}
          onMouseDown={ev => { ev.preventDefault(); if (openKey === `mb:${n}`) closeMenus(); else openMenu(n, ev.currentTarget); }}
          onMouseEnter={ev => { if (openKey?.startsWith('mb:') && openKey !== `mb:${n}`) openMenu(n, ev.currentTarget); }}>
          {n}
        </button>
      ))}
    </div>
  );

  const toolbar = (
    <div className={`cde-tb${paint ? ' is-paint' : ''}`} data-hf-keep="">
      <TbBtn trig n="search" title="Search the menus" dis={!e} on={isOpen('ms')} onClick={el => openAt('ms', el, { panel: searchPanel(), cls: 'cde-mn--ms' })} />
      <TbBtn n="undo" title="Undo (Ctrl+Z)" dis={!bodyEd || !e?.can().undo()} onClick={() => e && run(e).undo().run()} />
      <TbBtn n="redo" title="Redo (Ctrl+Y)" dis={!bodyEd || !e?.can().redo()} onClick={() => e && run(e).redo().run()} />
      <TbBtn n="print" title="Print (Ctrl+P)" dis={!e} onClick={print} />
      <TbBtn n="spell" title="Spelling and grammar check" dis={!e} on={spell} onClick={() => setSpell(v => !v)} />
      <TbBtn n="paint" title="Paint format" dis={!bodyEd} on={!!paint} onClick={startPaint} />
      <i className="cde-tb__sep" />
      <TbDD cls="z" title="Zoom" dis={!e} open={isOpen('zoom')} onOpen={(el, items, minW) => openAt('zoom', el, { items: wrapFns(items), minW })} label={zoomLabel(zoom)} minW={110}
        items={() => ZOOMS.map(z => ({ t: zoomLabel(z), on: zoom === z, fn: () => setZoom(z) }))} />
      <i className="cde-tb__sep" />
      <TbDD cls="s" title="Styles" dis={!bodyEd} open={isOpen('sty')} onOpen={(el, items, minW) => openAt('sty', el, { items: wrapFns(items), minW })} label={style} minW={230}
        items={styleItems} />
      <i className="cde-tb__sep" />
      <TbDD cls="f" title="Font" dis={!bodyEd} open={isOpen('font')} onOpen={(el, items, minW) => openAt('font', el, { items: wrapFns(items), minW, cls: 'cde-mn--font' })} label={font} minW={210}
        items={() => FONTS.map(f => ({ t: f, on: font === f, st: { fontFamily: `'${f}'` }, fn: () => e && run(e).setFontFamily(f).run() }))} />
      <i className="cde-tb__sep" />
      <div className="cde-sz">
        <TbBtn n="minus" title="Decrease font size (Ctrl+Shift+,)" dis={!bodyEd} onClick={() => setSize(size - 1)} />
        <input ref={sizeRef} className="cde-sz__in" title="Font size" disabled={!bodyEd} data-cde-trig=""
          value={sizeDraft ?? String(size)}
          onFocus={ev => { setSizeDraft(String(size)); ev.currentTarget.select(); openAt('size', ev.currentTarget, { items: SIZES.map(v => ({ t: String(v), on: size === v, fn: () => { setSize(v); setSizeDraft(null); closeMenus(); } })), minW: 70 }); }}
          onBlur={() => setSizeDraft(null)}
          onChange={ev => setSizeDraft(ev.target.value.replace(/[^\d.]/g, ''))}
          onKeyDown={ev => {
            if (ev.key === 'Enter') { ev.preventDefault(); closeMenus(); setSize(parseFloat(sizeDraft ?? '')); setSizeDraft(null); sizeRef.current?.blur(); }
            if (ev.key === 'Escape') { ev.stopPropagation(); closeMenus(); setSizeDraft(null); sizeRef.current?.blur(); }
          }} />
        <TbBtn n="plus" title="Increase font size (Ctrl+Shift+.)" dis={!bodyEd} onClick={() => setSize(size + 1)} />
      </div>
      <i className="cde-tb__sep" />
      <TbBtn n="bold" title="Bold (Ctrl+B)" dis={!ed} on={hfSel ? hfSel.b : e ? isBoldOn(e) : false} onClick={() => hfField() ? hfDo('bold') : e && toggleBold(e)} />
      <TbBtn n="italic" title="Italic (Ctrl+I)" dis={!ed} on={hfSel ? hfSel.i : e?.isActive('italic')} onClick={() => hfField() ? hfDo('italic') : e && run(e).toggleItalic().run()} />
      <TbBtn n="underline" title="Underline (Ctrl+U)" dis={!ed} on={hfSel ? hfSel.u : e?.isActive('underline')} onClick={() => hfField() ? hfDo('underline') : e && run(e).toggleUnderline().run()} />
      <button type="button" className={`cde-tb__b cde-tb__col${isOpen('fc') ? ' is-on' : ''}`} title="Text colour" disabled={!ed} data-cde-trig=""
        onMouseDown={ev => ev.preventDefault()} onClick={ev => openAt('fc', ev.currentTarget, { panel: colorPanel('fore'), cls: 'cde-mn--pal' })}>
        <Ic n="color" /><i style={{ background: fc }} />
      </button>
      <button type="button" className={`cde-tb__b cde-tb__col${isOpen('hc') ? ' is-on' : ''}`} title="Highlight colour" disabled={!ed} data-cde-trig=""
        onMouseDown={ev => ev.preventDefault()} onClick={ev => openAt('hc', ev.currentTarget, { panel: colorPanel('back'), cls: 'cde-mn--pal' })}>
        <Ic n="hilite" /><i style={{ background: hc }} />
      </button>
      <i className="cde-tb__sep" />
      <TbBtn n="link" title="Insert link (Ctrl+K)" dis={!bodyEd} on={e?.isActive('link') || dialog === 'link'} onClick={openLink} />
      <TbBtn trig n="table" title="Insert table" dis={!bodyEd} on={isOpen('tbl')} onClick={el => openAt('tbl', el, { panel: tablePanel() })} />
      <TbBtn n="pb" title="Insert page break (Ctrl+Enter)" dis={!bodyEd} onClick={() => e && run(e).setPageBreak().run()} />
      <i className="cde-tb__sep" />
      <TbDD cls="i" title="Align & indent" dis={!bodyEd} open={isOpen('align')} onOpen={(el, items, minW) => openAt('align', el, { items: wrapFns(items), minW })} label={<span className="cde-tb__ic"><Ic n={alignIc} /></span>} minW={230}
        items={() => (buildMenus().Format[2] as Item).sub as Entry[]} />
      <TbDD cls="i" title="Line & paragraph spacing" dis={!bodyEd} open={isOpen('lh')} onOpen={(el, items, minW) => openAt('lh', el, { items: wrapFns(items), minW })} label={<span className="cde-tb__ic"><Ic n="lh" /></span>} minW={250}
        items={() => spacingItems(e ? String(blockOf(e).lineHeight || '') : '')} />
      <TbBtn n="tick" title="Checklist (Ctrl+Shift+9)" dis={!bodyEd || !hasDocKit(e)} on={e?.isActive('taskList')} onClick={() => e && run(e).toggleTaskList().run()} />
      <TbBtn n="ul" title="Bulleted list (Ctrl+Shift+8)" dis={!bodyEd} on={e?.isActive('bulletList')} onClick={() => e && run(e).toggleBulletList().run()} />
      <TbBtn n="ol" title="Numbered list (Ctrl+Shift+7)" dis={!bodyEd} on={e?.isActive('orderedList')} onClick={() => e && run(e).toggleOrderedList().run()} />
      <TbBtn n="out" title="Decrease indent (Ctrl+[)" dis={!bodyEd} onClick={() => e && ctcChangeIndent(e, -1)} />
      <TbBtn n="ind" title="Increase indent (Ctrl+])" dis={!bodyEd} onClick={() => e && ctcChangeIndent(e, 1)} />
      <TbBtn n="clear" title="Clear formatting (Ctrl+\)" dis={!ed} onClick={clearFormatting} />
    </div>
  );

  const menus = menusOpen && <>{levels.map((l, i) => <MenuLevel key={`${i}-${l.x}-${l.y}`} level={l} depth={i} onHover={onHover} />)}</>;

  const find = findOpen && e ? <FindPanel editor={e} readOnly={ro} onClose={() => { setFindOpen(false); e.commands.focus(); }} /> : null;

  const outline = showOutline && e ? <DocOutline editor={e} tick={settled} onClose={() => setShowOutline(false)} /> : null;

  const wcBadge = (() => {
    const st = wcStats;
    if (!st) return null;
    return <span className="cde-wcf">{st.words.toLocaleString()} word{st.words === 1 ? '' : 's'} · {st.chars.toLocaleString()} characters</span>;
  })();

  const page = actions.page;
  const dialogs = (
    <>
      {dialog === 'new' && (
        <MasterPopup size="narrow" width={400} zIndex={DLG_Z} icon={<Ic n="newf" s={24} />} title="Start a blank document?" sub="This clears the body, header and footer"
          onClose={() => setDialog(null)}
          footer={<>
            <MasterPopupButton onClick={() => setDialog(null)}>Cancel</MasterPopupButton>
            <MasterPopupButton primary className="cde-dlg-danger" onClick={clearDocument}><Ic n="trash" s={15} />Clear document</MasterPopupButton>
          </>}>
          <p className="cde-dlg-p">All content in this draft will be removed. You can still use <b>Undo</b> straight after.</p>
        </MasterPopup>
      )}
      {dialog === 'setup' && page && (
        <PageSetupDialog setup={page.setup} margins={page.margins} onClose={() => setDialog(null)}
          onApply={(st, m) => { page.onChange(st, m); setDialog(null); }} />
      )}
      {dialog === 'link' && e && <LinkDialog editor={e} onClose={() => setDialog(null)} />}
      {dialog === 'wc' && <WordCountDialog editor={e} showWc={showWc} onClose={v => { setShowWc(v); setDialog(null); }} />}
    </>
  );

  const onKey = (ev: KeyboardEvent): boolean => {
    if (!e || !(ev.ctrlKey || ev.metaKey)) return false;
    const k = ev.key.toLowerCase();
    if (ev.altKey && ev.code === 'KeyO') { chordRef.current = Date.now(); return true; }
    if (ev.altKey && (ev.code === 'KeyH' || ev.code === 'KeyF') && Date.now() - chordRef.current < 2000) {
      chordRef.current = 0;
      actions.onHeaderFooter?.(ev.code === 'KeyH' ? 'header' : 'footer');
      return true;
    }
    if (ev.altKey && ev.code === 'KeyH') { setShowOutline(v => !v); return true; }
    if (ev.shiftKey && ev.code === 'KeyC') { setDialog('wc'); return true; }
    if (k === 'p') { print(); return true; }
    if (hfField()) {
      if (k === '\\') hfDo('removeFormat');
      return k === '\\' || k === 'enter' || k === 'k' || (ev.shiftKey && (ev.code === 'Period' || ev.code === 'Comma'));
    }
    if (ro && (k === 'k' || k === 'enter' || k === '\\')) return true;
    if (k === 'h' || k === 'f') {
      if (findOpen) { const q = document.getElementById('cdeFindQ') as HTMLInputElement | null; q?.focus(); q?.select(); }
      else setFindOpen(true);
      return true;
    }
    if (k === 'k') {
      if (dialog !== 'link') openLink();
      return true;
    }
    if (k === 'enter') { run(e).setPageBreak().run(); return true; }
    if (ev.shiftKey && (ev.code === 'Period' || ev.code === 'Comma')) { if (!ro) setSize(size + (ev.code === 'Period' ? 1 : -1)); return true; }
    if (k === '\\') { clearFormatting(); return true; }
    return false;
  };

  return { menuBar, toolbar, menus, find, outline, wcBadge, dialogs, zoom, readOnly: ro, showRuler, dialogOpen: !!dialog, escUsed: (ev: Event) => dialogEsc.has(ev), menusOpen, findOpen, closeMenus, closeFind: () => setFindOpen(false), onKey };
}

function TbBtn({ n, title, on, dis, trig, bref, onClick }: { n: IconName; title: string; on?: boolean; dis?: boolean; trig?: boolean; bref?: Ref<HTMLButtonElement>; onClick: (el: HTMLElement) => void }) {
  return (
    <button ref={bref} type="button" className={`cde-tb__b${on ? ' is-on' : ''}`} title={title} disabled={dis}
      data-cde-trig={trig ? '' : undefined} onMouseDown={ev => ev.preventDefault()} onClick={ev => onClick(ev.currentTarget)}>
      <Ic n={n} />
    </button>
  );
}

function TbDD({ cls, label, title, open, dis, minW, items, onOpen }: { cls: string; label: ReactNode; title: string; open: boolean; dis: boolean; minW: number; items: () => Entry[]; onOpen: (el: HTMLElement, items: Entry[], minW: number) => void }) {
  return (
    <button type="button" className={`cde-tb__dd cde-tb__dd--${cls}${open ? ' is-open' : ''}`} title={title} disabled={dis} data-cde-trig=""
      onMouseDown={ev => ev.preventDefault()} onClick={ev => onOpen(ev.currentTarget, items(), minW)}>
      {typeof label === 'string' ? <span>{label}</span> : label}<Ic n="chev" s={12} />
    </button>
  );
}

function TableGrid({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const [hov, setHov] = useState<[number, number]>([0, 0]);
  return (
    <div className="cde-tg">
      <div className="cde-tg__g" onMouseLeave={() => setHov([0, 0])}>
        {Array.from({ length: 80 }, (_, i) => {
          const r = Math.floor(i / 10) + 1;
          const c = (i % 10) + 1;
          return <i key={i} className={r <= hov[0] && c <= hov[1] ? 'is-on' : undefined} onMouseEnter={() => setHov([r, c])} onClick={() => onPick(r, c)} />;
        })}
      </div>
      <div className="cde-tg__l">{hov[0] ? `${hov[0]} × ${hov[1]} table` : 'Insert table'}</div>
    </div>
  );
}

const DLG_Z = 220000;

function WordCountDialog({ editor, showWc, onClose }: { editor: Editor | null; showWc: boolean; onClose: (showWc: boolean) => void }) {
  const [on, setOn] = useState(showWc);
  const st = docStats(editor);
  const rows: [string, number][] = [['Pages', st.pages], ['Words', st.words], ['Characters', st.chars], ['Characters excluding spaces', st.charsNoSpace]];
  return (
    <MasterPopup size="narrow" width={380} zIndex={DLG_Z} icon={<Ic n="count" s={24} />} title="Word count" sub="Counts for the document body"
      onClose={() => onClose(showWc)}
      footer={<MasterPopupButton primary onClick={() => onClose(on)}>OK</MasterPopupButton>}>
      <div className="cde-wc">
        {rows.map(([l, v]) => <div key={l} className="cde-wc__r"><span>{l}</span><b>{v.toLocaleString()}</b></div>)}
      </div>
      <label className="cde-cb">
        <input type="checkbox" checked={on} onChange={ev => setOn(ev.target.checked)} /><span />Display word count while typing
      </label>
    </MasterPopup>
  );
}

function LinkDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [initial] = useState(() => {
    const { from, to } = editor.state.selection;
    return { text: editor.state.doc.textBetween(from, to, ' '), href: String(editor.getAttributes('link').href ?? '') };
  });
  const [text, setText] = useState(initial.text);
  const [url, setUrl] = useState(initial.href);
  const [err, setErr] = useState('');
  const editing = !!initial.href;
  const apply = () => {
    const raw = url.trim();
    if (!raw) {
      if (!editing) { setErr('Enter the link'); return; }
      run(editor).extendMarkRange('link').unsetLink().run();
      onClose();
      return;
    }
    const href = /^(https?:\/\/|mailto:|tel:)/i.test(raw) ? raw : `https://${raw}`;
    const label = text.trim() || raw;
    if (editor.state.selection.empty || label !== initial.text.trim()) {
      run(editor).insertContent(`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`).run();
    } else {
      run(editor).setLink({ href }).run();
    }
    onClose();
  };
  const enter = (ev: { key: string; preventDefault: () => void }) => { if (ev.key === 'Enter') { ev.preventDefault(); apply(); } };
  return (
    <MasterPopup size="narrow" width={440} zIndex={DLG_Z} icon={<Ic n="link" s={24} />} title={editing ? 'Edit link' : 'Insert link'}
      sub="Link text in the document to a web address" onClose={onClose}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={apply}><Ic n="tick" s={15} />Apply</MasterPopupButton>
      </>}>
      <div className="cde-dlg-f">
        <MasterField label="Text">
          <MasterInput autoFocus={!initial.text} value={text} placeholder="Text to display" onChange={ev => setText(ev.target.value)} onKeyDown={enter} />
        </MasterField>
        <MasterField label="Link" error={err || undefined}>
          <MasterInput autoFocus={!!initial.text} value={url} placeholder="Paste a link, e.g. https://www.dgft.gov.in" tone={err ? 'error' : undefined}
            onChange={ev => { setUrl(ev.target.value); setErr(''); }} onKeyDown={enter} />
        </MasterField>
        {editing && <div className="cde-hint"><Ic n="info" s={12} />Clear the link and Apply to remove it.</div>}
      </div>
    </MasterPopup>
  );
}

function PageSetupDialog({ setup, margins, onApply, onClose }: {
  setup: ClmPageSetup; margins: CtcMargins;
  onApply: (setup: ClmPageSetup, margins: CtcMargins) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState(setup);
  const matched = marginPreset(margins);
  const [mg, setMg] = useState(matched?.t ?? 'Custom');
  const marginOpts: MasterPickOption[] = [
    ...MARGIN_PRESETS.map(p => ({ value: p.t, title: `${p.t} (${inches(p.px)})` })),
    ...(matched ? [] : [{ value: 'Custom', title: `Custom (${inches(margins.left + PAGE_GUTTER)} / ${inches(margins.right + PAGE_GUTTER)})` }]),
  ];
  const apply = () => {
    const p = MARGIN_PRESETS.find(x => x.t === mg);
    onApply(draft, p ? { left: p.px - PAGE_GUTTER, right: p.px - PAGE_GUTTER } : margins);
  };
  return (
    <MasterPopup size="narrow" width={460} zIndex={DLG_Z} icon={<Ic n="setup" s={24} />} title="Page setup" sub="Orientation, paper size, margins and page colour"
      onClose={onClose}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={apply}><Ic n="tick" s={15} />Apply</MasterPopupButton>
      </>}>
      <div className="cde-dlg-f">
        <MasterField label="Orientation">
          <div className="cde-seg" role="radiogroup">
            {(['Portrait', 'Landscape'] as const).map(o => (
              <button key={o} type="button" role="radio" aria-checked={draft.landscape === (o === 'Landscape')}
                className={draft.landscape === (o === 'Landscape') ? 'is-on' : undefined}
                onClick={() => setDraft(d => ({ ...d, landscape: o === 'Landscape' }))}>{o}</button>
            ))}
          </div>
        </MasterField>
        <div className="cde-dlg-g2">
          <MasterField label="Paper size">
            <MasterPicker single flat hideCount searchable={false} rowIcon={false} placeholder="Select paper size" groupTitle="Paper size" noun="paper size"
              selected={[draft.paper]} options={PAPER_OPTS}
              onChange={v => { const p = v[0] as ClmPaper | undefined; if (p && p in PAPER) setDraft(d => ({ ...d, paper: p })); }} />
          </MasterField>
          <MasterField label="Margins">
            <MasterPicker single flat hideCount searchable={false} rowIcon={false} placeholder="Select margins" groupTitle="Margins" noun="margin"
              selected={[mg]} options={marginOpts} onChange={v => { if (v[0]) setMg(v[0]); }} />
          </MasterField>
        </div>
        <MasterField label="Page colour">
          <div className="cde-seg" role="radiogroup">
            {PAGE_COLOURS.map(([c, t]) => (
              <button key={c} type="button" role="radio" aria-checked={draft.bg === c} className={draft.bg === c ? 'is-on' : undefined}
                onClick={() => setDraft(d => ({ ...d, bg: c }))}><i style={{ background: c }} />{t}</button>
            ))}
          </div>
        </MasterField>
      </div>
    </MasterPopup>
  );
}

export type ClmWordImportMode = 'replace' | 'insert' | 'append';
export const WORD_IMPORT_ACCEPT = '.docx,.doc,.htm,.html,.txt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword';
export const wordImportExt = (file: File) => (/\.([^.]+)$/.exec(file.name)?.[1] ?? '').toLowerCase();
const WORD_IMPORT_EXTS = ['docx', 'doc', 'htm', 'html', 'txt'];
const WORD_IMPORT_MAX_BYTES = 15 * 1024 * 1024;
const WORD_IMPORT_MODES: { value: ClmWordImportMode; title: string; desc: string }[] = [
  { value: 'replace', title: 'Replace document', desc: 'Clears the current content and loads the newly uploaded document' },
  { value: 'insert', title: 'Insert at cursor', desc: 'Adds the uploaded content where your cursor is' },
  { value: 'append', title: 'Append to end', desc: 'Adds the uploaded content after the existing text' },
];
const fileSizeLabel = (bytes: number) => (bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export function ClmWordImportDialog({ file, replacing, noun, busy, error, onImport, onPickAnother, onClose }: {
  file: File; replacing: boolean; noun: string; busy: boolean; error: string | null;
  onImport: (mode: ClmWordImportMode) => void; onPickAnother: () => void; onClose: () => void;
}) {
  const [mode, setMode] = useState<ClmWordImportMode>('replace');
  useDialogEsc(true);
  const ext = wordImportExt(file);
  const invalid = !WORD_IMPORT_EXTS.includes(ext)
    ? 'Only Word documents (.docx, .doc), web pages (.html) and text files (.txt) can be uploaded.'
    : file.size > WORD_IMPORT_MAX_BYTES ? 'This file is larger than 15 MB. Please upload a smaller document.' : '';
  const message = invalid || error;
  const modes = replacing ? WORD_IMPORT_MODES : [{ value: 'replace' as const, title: 'Upload document', desc: `Loads the uploaded content into the editor as the ${noun} body` }];
  const action = replacing ? 'Replace Document' : 'Upload Document';
  return (
    <MasterPopup size="narrow" width={640} zIndex={DLG_Z} busy={busy} icon={<Ic n="upload" s={24} />}
      title={replacing ? 'Replace Word Document' : 'Upload Word Document'}
      sub={replacing ? 'Replace or add to the current draft with another Word document' : `Bring an existing Word document into the ${noun} editor`}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={<Ic n="info" s={13} />}>.docx, .doc, .html, .txt · max 15 MB</MasterPopupNote>}
      footer={invalid ? <>
        <MasterPopupButton onClick={onPickAnother}><Ic n="dl" s={15} />Choose another file</MasterPopupButton>
        <MasterPopupButton primary onClick={onClose}>Close</MasterPopupButton>
      </> : <>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={() => onImport(mode)}>{!busy && <Ic n="dl" s={15} />}{action}</MasterPopupButton>
      </>}>
      <div className="cde-dlg-f">
        <MasterPopupCard icon={<Ic n="file" s={14} />} title="Selected file" sub="The document that will be converted into the editor">
          <div className="cde-dlg-f">
            <div className={message ? 'cde-upf is-err' : 'cde-upf'}>
              <span className="cde-upf__ic">{ext === 'docx' || ext === 'doc' ? <b>W</b> : <Ic n="file" s={18} />}</span>
              <span className="cde-upf__tx">
                <b title={file.name}>{file.name}</b>
                <small>{fileSizeLabel(file.size)} · {(ext || 'file').toUpperCase()}</small>
              </span>
              <span className="cde-upf__st">{busy ? <><MkSpin />Converting…</> : invalid ? 'Not supported' : error ? 'Failed' : 'Ready'}</span>
            </div>
            {message && <div className="cde-upf__msg"><Ic n="info" s={13} />{message}</div>}
          </div>
        </MasterPopupCard>
        {!invalid && (
          <MasterPopupCard icon={<Ic n="setup" s={14} />} title={replacing ? 'Import options' : 'Upload options'}
            sub={replacing ? 'This draft already has content — choose what happens to it' : 'The document will be loaded into the editor'}>
            <div className="cde-dlg-f">
              <MasterField label={replacing ? 'Where should the content go?' : 'Upload type'}>
                <div className="cde-opt" role="radiogroup">
                  {modes.map(m => (
                    <button key={m.value} type="button" role="radio" aria-checked={mode === m.value}
                      className={mode === m.value ? 'is-on' : undefined} onClick={() => setMode(m.value)}>
                      <b>{m.title}</b><small>{m.desc}</small>
                    </button>
                  ))}
                </div>
              </MasterField>
              <div className="cde-hint"><Ic n="tag" s={12} />Text written as {'{{Placeholder Name}}'} becomes a placeholder token automatically. Headings, lists, tables, links and images are kept.</div>
            </div>
          </MasterPopupCard>
        )}
      </div>
    </MasterPopup>
  );
}

function DocOutline({ editor, tick, onClose }: { editor: Editor; tick: number; onClose: () => void }) {
  const heads = useMemo(() => {
    const list: { pos: number; level: number; text: string }[] = [];
    editor.state.doc.descendants((n, pos) => {
      const title = n.type.name === 'paragraph' && n.attrs.docStyle === 'title';
      if (n.type.name !== 'heading' && !title) return n.type.name !== 'paragraph';
      const text = n.textContent.trim();
      if (text) list.push({ pos, level: title ? 1 : (Number(n.attrs.level) || 1) + 1, text });
      return false;
    });
    return list;
  }, [editor, tick]);
  const go = (pos: number) => {
    editor.chain().focus().setTextSelection(pos + 1).run();
    const el = editor.view.nodeDOM(pos) as HTMLElement | null;
    const scr = scrollParent(el);
    if (el && scr) scr.scrollTop += el.getBoundingClientRect().top - scr.getBoundingClientRect().top - 40;
  };
  return (
    <aside className="cde-ol" aria-label="Document outline">
      <div className="cde-ol__hd">
        <b>Document outline</b>
        <button type="button" className="cde-ol__x" title="Hide outline" onClick={onClose}><Ic n="close" s={13} w={2.4} /></button>
      </div>
      {heads.length
        ? heads.map(h => (
          <button key={h.pos} type="button" className={`cde-ol__i cde-ol__i--h${h.level}`} title={h.text} onMouseDown={ev => ev.preventDefault()} onClick={() => go(h.pos)}>{h.text}</button>
        ))
        : <p className="cde-ol__e">Headings that you add to the document will appear here.</p>}
    </aside>
  );
}

function MenuSearch({ hits, onRun }: { hits: { path: string[]; fn: () => void; k?: string; ic?: IconName }[]; onRun: (fn: () => void) => void }) {
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const t = q.trim().toLowerCase();
  const rank = (p: string[]) => { const i = p[p.length - 1].toLowerCase().indexOf(t); return i < 0 ? 99 : i; };
  const list = t ? hits.filter(h => h.path.join(' ').toLowerCase().includes(t)).sort((a, b) => rank(a.path) - rank(b.path)).slice(0, 9) : [];
  const cur = Math.min(hi, Math.max(0, list.length - 1));
  return (
    <div className="cde-ms">
      <div className="cde-ms__in">
        <Ic n="search" s={14} />
        <input autoFocus placeholder="Search the menus" value={q} onChange={ev => { setQ(ev.target.value); setHi(0); }}
          onKeyDown={ev => {
            if (ev.key === 'ArrowDown') { ev.preventDefault(); setHi(Math.min(cur + 1, list.length - 1)); }
            if (ev.key === 'ArrowUp') { ev.preventDefault(); setHi(Math.max(cur - 1, 0)); }
            if (ev.key === 'Enter' && list[cur]) { ev.preventDefault(); onRun(list[cur].fn); }
          }} />
      </div>
      {t && !list.length && <div className="cde-ms__e">No menu item matches “{q}”</div>}
      {list.map((h, i) => (
        <button key={h.path.join('>')} type="button" className={`cde-mn__i${i === cur ? ' is-hi' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => onRun(h.fn)}>
          <span className="cde-mn__ic">{h.ic ? <Ic n={h.ic} s={15} /> : null}</span>
          <span className="cde-mn__t">{h.path[h.path.length - 1]}<small>{h.path.slice(0, -1).join(' › ')}</small></span>
          {h.k && <span className="cde-mn__k">{h.k}</span>}
        </button>
      ))}
    </div>
  );
}
