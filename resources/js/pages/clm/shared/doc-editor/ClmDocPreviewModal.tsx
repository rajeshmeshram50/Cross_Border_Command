import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
// eslint-disable-next-line import/no-unresolved
import PdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';
import api from '../../../../api';
import Tooltip from '../../../../components/ui/Tooltip';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MkClip } from '../../../../components/master-kit';
import type { CtcMargins } from '../../operations/CtcRichEditor';
import { marginPreset } from './ClmDocChrome';
import { clmUploadedLogo } from './clmHeaderLogo';
import './clm-doc-preview.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = PdfjsWorker as unknown as string;

type Zoom = 'fitw' | 'fitp' | number;
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<any>; destroy: () => Promise<void> };

const Z = 220000;
const STEPS = [0.25, 0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const PX_PER_PT = 96 / 72;
const clampZ = (z: number) => Math.max(0.25, Math.min(2, z));
let lastZoom: Zoom = 'fitw';
const SKELETON = [55, 30, 0, 22, 92, 86, 0, 22, 90, 94, 70, 0, 26, 88, 92, 60, 0, 30, 45];

const svg = (size: number, sw: number, body: ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{body}</svg>
);
const IC = {
  eye: svg(22, 2, <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></>),
  prev: svg(15, 2.4, <polyline points="15 18 9 12 15 6" />),
  next: svg(15, 2.4, <polyline points="9 18 15 12 9 6" />),
  zoomOut: svg(16, 2.2, <><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="8" y1="11" x2="14" y2="11" /></>),
  zoomIn: svg(16, 2.2, <><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="11" y1="8" x2="11" y2="14" /><line x1="8" y1="11" x2="14" y2="11" /></>),
  caret: svg(12, 2.4, <polyline points="6 9 12 15 18 9" />),
  fitw: svg(13, 2.2, <><polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" /></>),
  fitp: svg(13, 2.2, <rect x="5" y="2" width="14" height="20" rx="2" />),
  check: svg(13, 2.8, <polyline points="20 6 9 17 4 12" />),
  print: svg(15, 2.2, <><polyline points="6 9 6 2 18 2 18 9" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" /></>),
  doc: svg(13, 2.2, <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  docLg: svg(26, 2, <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>),
  alert: svg(26, 2, <><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></>),
};

const PAPERS: [string, number, number][] = [['A4', 595, 842], ['Letter', 612, 792], ['Legal', 612, 1008]];
function paperName(w: number, h: number) {
  const s = Math.min(w, h), l = Math.max(w, h);
  const hit = PAPERS.find(([, pw, ph]) => Math.abs(pw - s) < 4 && Math.abs(ph - l) < 4);
  return `${hit ? hit[0] : 'Custom'} ${w > h ? 'Landscape' : 'Portrait'}`;
}

const PREVIEW_PAGES = 20;
const PREVIEW_CHARS = 60000;
const SLICE_FROM = 120000;
const PAGE_BREAK = '[data-page-break], .page-break';

function previewSlice(html: string): { html: string; cut: boolean } {
  if (html.length <= SLICE_FROM) return { html, cut: false };
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  if ((body.textContent ?? '').length <= SLICE_FROM) return { html, cut: false };
  const byBreaks = !!body.querySelector(PAGE_BREAK);
  const kids = Array.from(body.children);
  let breaks = 0;
  let chars = 0;
  for (let i = 0; i < kids.length; i++) {
    const el = kids[i];
    const stop = byBreaks
      ? el.matches(PAGE_BREAK) && ++breaks >= PREVIEW_PAGES
      : (chars += (el.textContent ?? '').length) > PREVIEW_CHARS;
    if (stop) {
      kids.slice(byBreaks ? i : i + 1).forEach(n => n.remove());
      return { html: body.innerHTML, cut: i + 1 < kids.length };
    }
  }
  return { html, cut: false };
}

const renders = new Map<string, Blob>();
const remember = (key: string, blob: Blob) => {
  renders.delete(key);
  renders.set(key, blob);
  if (renders.size > 2) renders.delete(renders.keys().next().value as string);
};

const hasBody = (html: string) => /<(img|table)\b/i.test(html) || html.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim() !== '';

async function errorText(e: any) {
  const data = e?.response?.data;
  try {
    if (data instanceof Blob) return JSON.parse(await data.text())?.message || null;
    return data?.message || null;
  } catch { return null; }
}

const PREVIEW_SUB_MAX = 30;

export default function ClmDocPreviewModal({ endpoint, docId, content, headerConfig, footerConfig, margins, sub, title = 'Document Preview', ctc = false, onClose }: {
  endpoint: string;
  docId: number | null;
  content: string;
  headerConfig?: Record<string, unknown>;
  footerConfig?: Record<string, unknown>;
  margins?: CtcMargins;
  sub: string;
  /** Popup title; CTC passes "View Draft". */
  title?: string;
  /** CTC sizes (CS-4251): 50px header icon, 19px title, 12px sub, 11.5px buttons; other modules keep theirs. */
  ctc?: boolean;
  onClose: () => void;
}) {
  const empty = !hasBody(content || '');
  const slice = useMemo(() => (empty ? { html: '', cut: false } : previewSlice(content)), [content, empty]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(empty ? 'ready' : 'loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [pages, setPages] = useState<{ w: number; h: number }[]>([]);
  const [zoom, setZoomMode] = useState<Zoom>(lastZoom);
  const [scale, setScale] = useState(1);
  const [page, setPage] = useState(1);
  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [full, setFull] = useState<'none' | 'loading' | 'ready' | 'failed'>('none');
  const [fullMsg, setFullMsg] = useState('');

  const scrRef = useRef<HTMLDivElement>(null);
  const pctRef = useRef<HTMLButtonElement>(null);
  const docRef = useRef<PdfDoc | null>(null);
  const urlRef = useRef<string | null>(null);
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const wrapRefs = useRef<(HTMLDivElement | null)[]>([]);
  const anchorRef = useRef<number | null>(null);
  const drawnRef = useRef<number[]>([]);
  const [near, setNear] = useState<Set<number>>(new Set());
  const [painted, setPainted] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (empty) return;
    const ctrl = new AbortController();
    setStatus('loading');
    setErrorMsg('');
    setFull(slice.cut ? 'loading' : 'none');
    setFullMsg('');
    const keyOf = (html: string) => JSON.stringify([endpoint, docId, headerConfig ?? null, footerConfig ?? null, html]);
    const render = async (html: string) => {
      const key = keyOf(html);
      const hit = renders.get(key);
      if (hit) return hit;
      const res = await api.post(endpoint, {
        id: docId ?? undefined,
        content: html,
        header_config: clmUploadedLogo(headerConfig ?? {}),
        footer_config: footerConfig ?? undefined,
      }, { responseType: 'blob', signal: ctrl.signal });
      remember(key, res.data as Blob);
      return res.data as Blob;
    };
    const show = async (blob: Blob, fresh: boolean) => {
      const pdf = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise as unknown as PdfDoc;
      if (ctrl.signal.aborted) { void pdf.destroy(); return false; }
      const sizes: { w: number; h: number }[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
        sizes.push({ w: vp.width, h: vp.height });
      }
      if (ctrl.signal.aborted) { void pdf.destroy(); return false; }
      void docRef.current?.destroy();
      docRef.current = pdf;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      canvasRefs.current = new Array(sizes.length).fill(null);
      wrapRefs.current = new Array(sizes.length).fill(null);
      drawnRef.current = [];
      setNear(new Set());
      if (fresh) setPainted(new Set());
      setPages(sizes);
      setStatus('ready');
      return true;
    };
    (async () => {
      const whole = slice.cut ? renders.get(keyOf(content)) : undefined;
      try {
        if (!(await show(whole ?? await render(slice.html), true))) return;
      } catch (e: any) {
        if (ctrl.signal.aborted || e?.code === 'ERR_CANCELED') return;
        setErrorMsg((await errorText(e)) || 'Could not render the preview.');
        setStatus('error');
        setFull('none');
        return;
      }
      if (!slice.cut) return;
      if (whole) { setFull('ready'); return; }
      try {
        if (await show(await render(content), false)) setFull('ready');
      } catch (e: any) {
        if (ctrl.signal.aborted || e?.code === 'ERR_CANCELED') return;
        setFullMsg((await errorText(e)) || '');
        setFull('failed');
      }
    })();
    return () => ctrl.abort();
  }, [attempt]);

  useEffect(() => () => {
    void docRef.current?.destroy();
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  const base = pages[0] ? { W: pages[0].w * PX_PER_PT, H: pages[0].h * PX_PER_PT } : { W: 794, H: 1123 };

  const resolve = useCallback((z: Zoom) => {
    const el = scrRef.current;
    if (typeof z === 'number') return z;
    if (!el) return 1;
    const fw = (el.clientWidth - 56) / base.W;
    return clampZ(z === 'fitw' ? fw : Math.min(fw, (el.clientHeight - 64) / base.H));
  }, [base.W, base.H]);

  const setZoom = (z: Zoom) => {
    const el = scrRef.current;
    if (el && el.scrollHeight > el.clientHeight) anchorRef.current = (el.scrollTop + el.clientHeight / 2) / el.scrollHeight;
    const next = typeof z === 'number' ? clampZ(Math.round(z * 100) / 100) : z;
    lastZoom = next;
    setZoomMode(next);
  };

  useLayoutEffect(() => { setScale(resolve(zoom)); }, [zoom, resolve, pages.length]);

  useLayoutEffect(() => {
    const el = scrRef.current, r = anchorRef.current;
    if (el && r != null) { el.scrollTop = r * el.scrollHeight - el.clientHeight / 2; anchorRef.current = null; }
  }, [scale]);

  useEffect(() => {
    if (typeof zoom === 'number') return;
    const onResize = () => setScale(resolve(zoom));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [zoom, resolve]);

  useEffect(() => {
    const root = scrRef.current;
    if (status !== 'ready' || !root || !pages.length) return;
    const io = new IntersectionObserver(entries => {
      setNear(prev => {
        const next = new Set(prev);
        entries.forEach(e => {
          const i = Number((e.target as HTMLElement).dataset.i);
          if (e.isIntersecting) next.add(i); else next.delete(i);
        });
        return next;
      });
    }, { root, rootMargin: '600px 0px' });
    wrapRefs.current.forEach(w => { if (w) io.observe(w); });
    return () => io.disconnect();
  }, [status, pages]);

  useEffect(() => {
    const doc = docRef.current;
    if (status !== 'ready' || !doc || !near.size) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    const timer = setTimeout(async () => {
      const ratio = scale * PX_PER_PT * (window.devicePixelRatio || 1);
      for (const i of [...near].sort((a, b) => a - b)) {
        if (cancelled) return;
        const canvas = canvasRefs.current[i];
        if (!canvas || drawnRef.current[i] === ratio) continue;
        const pg = await doc.getPage(i + 1);
        if (cancelled) return;
        const vp = pg.getViewport({ scale: ratio });
        const off = document.createElement('canvas');
        off.width = Math.floor(vp.width);
        off.height = Math.floor(vp.height);
        const ctx = off.getContext('2d');
        if (!ctx) continue;
        task = pg.render({ canvasContext: ctx, viewport: vp });
        try { await task!.promise; } catch { return; }
        task = null;
        if (cancelled) return;
        canvas.width = off.width;
        canvas.height = off.height;
        canvas.getContext('2d')?.drawImage(off, 0, 0);
        drawnRef.current[i] = ratio;
        setPainted(prev => (prev.has(i) ? prev : new Set(prev).add(i)));
      }
    }, 120);
    return () => { cancelled = true; clearTimeout(timer); task?.cancel(); };
  }, [status, near, scale]);

  const onScroll = () => {
    const el = scrRef.current;
    if (!el) return;
    const line = el.getBoundingClientRect().top + el.clientHeight / 3;
    let cur = 1;
    wrapRefs.current.forEach((w, i) => { if (w && w.getBoundingClientRect().top <= line) cur = i + 1; });
    setPage(cur);
  };

  const go = (d: number) => {
    const el = scrRef.current;
    if (!el || !pages.length) return;
    const target = wrapRefs.current[Math.max(0, Math.min(pages.length - 1, page - 1 + d))];
    if (target) el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top - 16;
  };

  const step = (dir: 1 | -1) => setZoom(dir > 0
    ? STEPS.find(s => s > scale + 0.001) ?? 2
    : [...STEPS].reverse().find(s => s < scale - 0.001) ?? 0.25);

  const stepRef = useRef(step);
  stepRef.current = step;
  const zoomRef = useRef(setZoom);
  zoomRef.current = setZoom;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !['=', '+', '-', '0'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === '0') zoomRef.current(1); else stepRef.current(e.key === '-' ? -1 : 1);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    const el = scrRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      stepRef.current(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const off = (e: MouseEvent) => {
      const t = e.target as Element;
      if (!t.closest('.cdpv-mn') && !pctRef.current?.contains(t)) setMenu(null);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setMenu(null); } };
    document.addEventListener('mousedown', off, true);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', esc, true); };
  }, [menu]);

  const toggleMenu = () => {
    if (menu) { setMenu(null); return; }
    const r = pctRef.current?.getBoundingClientRect();
    if (r) setMenu({ left: r.left + r.width / 2 - 70, top: r.bottom + 6 });
  };

  const print = () => {
    const url = urlRef.current;
    if (!url) return;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    frame.src = url;
    frame.onload = () => {
      try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch { window.open(url, '_blank'); }
      setTimeout(() => frame.remove(), 60000);
    };
    document.body.appendChild(frame);
  };

  const pct = Math.round(scale * 100);
  const total = Math.max(1, pages.length);
  const ready = status === 'ready' && pages.length > 0;
  const more = ready && full === 'loading' ? '+' : '';
  const note = empty ? 'No content'
    : ready && full === 'loading' ? `First ${pages.length} pages shown · loading the full document…`
    : ready && full === 'failed' ? `First ${pages.length} pages only · the full document could not be rendered${fullMsg ? ` (${fullMsg})` : ''}`
    : ready ? `${pages.length} page${pages.length > 1 ? 's' : ''} · ${paperName(pages[0].w, pages[0].h)}${margins ? ` · ${marginPreset(margins)?.t ?? 'Custom'} margins` : ''}`
    : status === 'loading' ? 'Rendering the document…' : 'Preview unavailable';
  const menuItems: [Zoom, string][] = [['fitw', 'Fit width'], ['fitp', 'Fit page'], ...STEPS.map(s => [s, `${Math.round(s * 100)}%`] as [Zoom, string])];

  return (
    <MasterPopup formHeader width={980} zIndex={Z} className={ctc ? 'cdpv cdpv--ctc' : 'cdpv'} icon={IC.eye} title={title} sub={<MkClip text={sub} max={PREVIEW_SUB_MAX} />} onClose={onClose}
      footerStart={<MasterPopupNote icon={IC.doc}>{note}</MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
          <MasterPopupButton primary disabled={!ready} busy={ready && full === 'loading'} onClick={print}>{full === 'loading' ? null : IC.print}Print / PDF</MasterPopupButton>
        </>
      )}>
      <div className="cdpv-tb">
        <div className="cdpv-nav">
          <Tooltip label="Previous page" position="bottom" zIndex={Z + 20}>
            <button type="button" className="cdpv-ib" disabled={!ready || page <= 1} onClick={() => go(-1)}>{IC.prev}</button>
          </Tooltip>
          <span className="cdpv-pi">Page {ready ? page : 1} of {total}{more}</span>
          <Tooltip label="Next page" position="bottom" zIndex={Z + 20}>
            <button type="button" className="cdpv-ib" disabled={!ready || page >= total} onClick={() => go(1)}>{IC.next}</button>
          </Tooltip>
        </div>
        <div className="cdpv-zm">
          <Tooltip label="Zoom out (Ctrl −)" position="bottom" zIndex={Z + 20}>
            <button type="button" className="cdpv-ib" onClick={() => step(-1)}>{IC.zoomOut}</button>
          </Tooltip>
          <span className="cdpv-rgw" style={{ ['--cdpv-p' as string]: `${((pct - 25) / 175) * 100}%` }}>
            <input type="range" className="cdpv-rg" min={25} max={200} step={5} value={pct} aria-label="Zoom"
              onChange={e => setZoom(Number(e.target.value) / 100)} />
          </span>
          <Tooltip label="Zoom in (Ctrl +)" position="bottom" zIndex={Z + 20}>
            <button type="button" className="cdpv-ib" onClick={() => step(1)}>{IC.zoomIn}</button>
          </Tooltip>
          <button type="button" ref={pctRef} className="cdpv-pct" onClick={toggleMenu}>{pct}%{IC.caret}</button>
          <span className="cdpv-sep" />
          <button type="button" className={`cdpv-chip${zoom === 'fitw' ? ' is-on' : ''}`} onClick={() => setZoom('fitw')}>{IC.fitw}Fit width</button>
          <button type="button" className={`cdpv-chip${zoom === 'fitp' ? ' is-on' : ''}`} onClick={() => setZoom('fitp')}>{IC.fitp}Fit page</button>
          <button type="button" className={`cdpv-chip${zoom === 1 ? ' is-on' : ''}`} onClick={() => setZoom(1)}>100%</button>
        </div>
      </div>
      <div className="cdpv-scr" ref={scrRef} onScroll={onScroll}>
        {empty && (
          <div className="cdpv-empty">
            <span>{IC.docLg}</span>
            <b>Nothing to preview yet</b>
            <small>Start drafting in the Document Editor or upload a Word document.</small>
          </div>
        )}
        {status === 'loading' && (
          <div className="cdpv-wrap" style={{ zoom: scale }} role="status" aria-label="Rendering the document">
            <div className="cdpv-pg cdpv-skel" style={{ width: base.W, height: base.H }}>
              {SKELETON.map((w, i) => <i key={i} style={{ width: `${w}%` }} className={i === 0 ? 'is-title' : w === 0 ? 'is-gap' : undefined} />)}
            </div>
            <span className="cdpv-no">Rendering…</span>
          </div>
        )}
        {status === 'error' && (
          <div className="cdpv-empty is-err">
            <span>{IC.alert}</span>
            <b>Could not show the preview</b>
            <small>{errorMsg}</small>
            <MasterPopupButton onClick={() => setAttempt(a => a + 1)}>Retry</MasterPopupButton>
          </div>
        )}
        {ready && pages.map((p, i) => (
          <div key={i} data-i={i} className="cdpv-wrap" ref={el => { wrapRefs.current[i] = el; }} style={{ zoom: scale }}>
            <div className="cdpv-pg" style={{ width: p.w * PX_PER_PT, height: p.h * PX_PER_PT }}>
              <canvas ref={el => { canvasRefs.current[i] = el; }} />
              {!painted.has(i) && <span className="cdpv-ld" role="status"><i /><b>Loading page {i + 1}…</b></span>}
            </div>
            <span className="cdpv-no">Page {i + 1} of {pages.length}{more}</span>
          </div>
        ))}
      </div>
      {menu && createPortal(
        <div className="cdpv-mn" style={{ left: menu.left, top: menu.top }}>
          {menuItems.map(([v, label]) => (
            <button type="button" key={String(v)} className={v === zoom ? 'is-on' : undefined}
              onClick={() => { setZoom(v); setMenu(null); }}>
              {label}{v === zoom && IC.check}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </MasterPopup>
  );
}
