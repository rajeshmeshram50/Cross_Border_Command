import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
// @ts-ignore — Vite's ?worker&url import handled at build time
import PdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';
import api from '../../../api';
import { MasterHeaderButton, MasterPopupButton } from '../../../components/master-kit';
import { useToast } from '../../../contexts/ToastContext';
import type { HeaderConfig, FooterConfig } from '../../hrms/doc-templates/HeaderFooterPanel';
import { saveBlob } from './ctcListKit';
import { rowsOf, whenOf, type CtcVersionRow } from './CtcVersionsPopup';
import type { CtcVersion } from './clmCtcModals';
import CtcSignatoryPicker, { type CtcSignContact, type CtcSignatoryParty } from './CtcSignatoryPicker';
import './ctcEsign.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = PdfjsWorker as unknown as string;

/* ─────────────────────────────────────────────────────────────────────────
 * CTC · Stage 2 → "Send for Counterparty Sign & Negotiation" → e-Signature Request.
 *
 * Full-screen screen: documents on the left, the contract preview in the middle
 * (pdf.js canvas, signature fields drawn on top), signing parties on the right.
 * Fields are kept in PDF points (A4 595×842, top-left origin) — the coordinate
 * model ZohoSignService expects — and sent to /clm/signature-requests/ctc-send,
 * the same payload ClmCtcSignPositionModal posts.
 * Our organisation signs with its stored authorised signature (stamped on the
 * PDF on approval), so only counterparties receive Zoho signature fields.
 *
 * ESignRequest is the screen itself; CtcESignRequest fills it for a contract and
 * the Evidence Vault fills it for its trade documents and agreements.
 * ───────────────────────────────────────────────────────────────────────── */

const A4_W = 595;
const A4_H = 842;
const SIG_W = 240;
const SIG_H = 55;
const GAP = 8;
const DRAG_MIME = 'application/x-ctc-signer';

export type ESignBox = { x: number; y: number; page: number; width: number; height: number };
export type ESignBoxes = Record<string, ESignBox[]>;
type Contact = { name?: string; email?: string; designation?: string; phone?: string; is_primary?: boolean };

export type CtcESignParty = { isOrg?: boolean; name: string; email?: string; badge?: string; referred?: string; sourceType?: string; sourceId?: string | number; kind?: string;
  /** Contact person picked for this counterparty in the Contract Reference step: they receive the e-sign link. */
  contact?: { name: string; email?: string; phone?: string; designation?: string } };

export type CtcESignRequestProps = {
  contractId: number;
  code: string;
  title: string;
  version?: number;
  typeName?: string;
  effDate?: string;
  endDate?: string;
  /** Our organisation — signs first, at the email of its branch record. */
  org?: { name: string; code?: string; email?: string };
  parties: CtcESignParty[];
  approvals: { done: number; total: number };
  header: HeaderConfig;
  footer: FooterConfig;
  content: string;
  zIndex?: number;
  /** Saved contract versions — listed in the Version History dropdown; an older one previews read-only. */
  versions?: CtcVersion[];
  onClose: () => void;
  onSent: () => void;
};

const svg = (d: ReactNode, w = 2.2) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  send: svg(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>),
  doc: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  user: svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  org: svg(<><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="22" x2="9" y2="18" /><line x1="15" y1="22" x2="15" y2="18" /><line x1="8" y1="6" x2="8.01" y2="6" /><line x1="12" y1="6" x2="12.01" y2="6" /><line x1="16" y1="6" x2="16.01" y2="6" /><line x1="8" y1="10" x2="8.01" y2="10" /><line x1="12" y1="10" x2="12.01" y2="10" /><line x1="16" y1="10" x2="16.01" y2="10" /></>),
  clock: svg(<><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>),
  check: svg(<polyline points="20 6 9 17 4 12" />, 3),
  x: svg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 2.4),
  folder: svg(<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />),
  pen: svg(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>),
  info: svg(<><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>),
  history: svg(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><path d="M12 7v5l4 2" /></>),
  grip: svg(<><circle cx="9" cy="6" r="1" /><circle cx="15" cy="6" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="9" cy="18" r="1" /><circle cx="15" cy="18" r="1" /></>, 2.6),
  prev: svg(<polyline points="15 18 9 12 15 6" />, 2.4),
  next: svg(<polyline points="9 18 15 12 9 6" />, 2.4),
  loc: svg(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>),
  dl: svg(<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>),
  trash: svg(<><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></>),
  mail: svg(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>),
};

const dmy = (v?: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : (v || '—'); };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const hits = (a: ESignBox, b: ESignBox) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
/** Nearest clear spot for `box` — walks up the page, then down, then a column to the right. */
const freeSpot = (box: ESignBox, others: ESignBox[]): { x: number; y: number } => {
  if (!others.some(o => hits(box, o))) return { x: box.x, y: box.y };
  for (let col = 0; col < 6; col++) {
    const x = clamp(box.x + col * (box.width + GAP), 0, A4_W - box.width);
    for (let row = 0; row < 40; row++) {
      const y = box.y - row * (box.height + GAP);
      if (y < 0) break;
      if (!others.some(o => hits({ ...box, x, y }, o))) return { x, y };
    }
    for (let row = 1; row < 40; row++) {
      const y = box.y + row * (box.height + GAP);
      if (y > A4_H - box.height) break;
      if (!others.some(o => hits({ ...box, x, y }, o))) return { x, y };
    }
  }
  return { x: box.x, y: box.y };
};

/** A header card of the e-Signature Request screen. */
export const ESignCard = ({ icon, label, value, sub }: { icon: ReactNode; label: string; value?: ReactNode; sub?: ReactNode }) => (
  <div className="esr-hc"><span className="esr-hc__ic">{icon}</span><div><small>{label}</small><b title={typeof value === 'string' ? value : undefined}>{value ?? '—'}</b>{sub && <em title={typeof sub === 'string' ? sub : undefined}>{sub}</em>}</div></div>
);
const head = (icon: ReactNode, title: string, sub: string, right?: ReactNode) => (
  <div className="esr-ph"><span className="esr-ph__ic">{icon}</span><div className="esr-ph__t"><b>{title}</b><small title={sub}>{sub}</small></div>{right}</div>
);

export type ESignContact = Contact;
export type ESignContactSource = { key: string; sourceType?: string; sourceId?: string | number; email?: string; preferred?: string };

/** Contact persons of each signing party, and the email each one signs at: the preferred one, else the primary contact, else the party's own. */
export function useSignerContacts(list: ESignContactSource[]) {
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [lists, setLists] = useState<Record<string, Contact[]>>({});
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all(list.map(s => {
      if (s.sourceId === undefined || s.sourceId === null || !s.sourceType) return Promise.resolve([] as Contact[]);
      return api.get('/clm/ctc-contracts/contact-persons', { params: { type: s.sourceType, id: s.sourceId } })
        .then(r => ((r.data?.data ?? []) as Contact[])).catch(() => [] as Contact[]);
    })).then(res => {
      if (!alive) return;
      const out: Record<string, string> = {};
      const all: Record<string, Contact[]> = {};
      res.forEach((contacts, i) => {
        const s = list[i];
        all[s.key] = contacts;
        const pick = contacts.find(c => c.is_primary && c.email) ?? contacts.find(c => c.email);
        out[s.key] = String(s.preferred || pick?.email || s.email || '');
      });
      setEmails(out);
      setLists(all);
    }).finally(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { emails, lists, ready };
}

/** "Select for bulk send" box at the top of the documents panel. */
export const ESignBulk = ({ check, note }: { check: ReactNode; note: ReactNode }) => (
  <label className="esr-bulk">{check}<span><b>Select for bulk send</b><small>{note}</small></span></label>
);

/** A document card in the documents panel; clickable when onPick is given. */
export function ESignDocCard({ on, className, check, tile, title, code, status, chips, extra, onPick }: {
  on: boolean; className?: string; check: ReactNode; tile: string; title: string; code?: string;
  status: ReactNode; chips: ReactNode; extra?: ReactNode; onPick?: () => void;
}) {
  const pick = onPick ? {
    role: 'button', tabIndex: 0, onClick: onPick,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } },
  } : {};
  return (
    <div className={`esr-doc${className ? ` ${className}` : ''}${on ? ' is-on' : ''}`} {...pick}>
      <div className="esr-doc__r1">
        {check}
        <span className="esr-doc__tile">{tile}</span>
        <div className="esr-doc__t"><b title={title}>{title}</b>{code && <span className="esr-code" title={code}>{code}</span>}</div>
      </div>
      <div className="esr-doc__r2">{status}<span className="esr-chips">{chips}</span></div>
      {extra}
    </div>
  );
}

/** Version History button and its dropdown; closes on a click outside it (or outside `keep`). */
export function ESignVersions({ count, total, open, setOpen, keep, menuClass, children }: {
  count: number; total: number; open: boolean; setOpen: (open: boolean) => void;
  keep?: React.RefObject<HTMLElement | null>; menuClass?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current && !ref.current.contains(t) && !keep?.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="esr-vhw" ref={ref}>
      <button type="button" className={`esr-vh${open ? ' is-on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>{I.history}Version History<em>{count}</em></button>
      {open && (
        <div className={`esr-vhm${menuClass ? ` ${menuClass}` : ''}`} role="listbox" aria-label="Version history">
          <div className="esr-vhm__hd"><span>{I.history}Version History<em>{total}</em></span><small>Select a version to preview</small></div>
          <div className="esr-vhm__b">{children}</div>
        </div>
      )}
    </div>
  );
}

/** One version in the Version History dropdown. */
export function ESignVersionRow({ no, on, className, pills, label, meta, dl, onPick }: {
  no: number; on: boolean; className?: string; pills?: ReactNode; label?: string; meta: ReactNode;
  dl: { title: string; disabled: boolean; busy: boolean; menu?: boolean; open?: boolean; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void };
  onPick: () => void;
}) {
  return (
    <div role="option" aria-selected={on} tabIndex={0} className={`esr-vi${className ? ` ${className}` : ''}${on ? ' is-on' : ''}`} onClick={onPick}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } }}>
      <span className="esr-vi__ic">{I.doc}</span>
      <div className="esr-vi__t">
        <div className="esr-vi__r1"><b>Version {no}</b>{pills}{on && <span className="esr-pill"><i />Current</span>}</div>
        {label && <p title={label}>{label}</p>}
        <small>{meta}</small>
      </div>
      <button type="button" className="esr-vi__dl" title={dl.title} disabled={dl.disabled}
        aria-haspopup={dl.menu ? 'menu' : undefined} aria-expanded={dl.menu ? !!dl.open : undefined}
        onClick={e => { e.stopPropagation(); dl.onClick(e); }}>
        {dl.busy ? <span className="mk-spin" aria-hidden="true" /> : I.dl}
      </button>
      <span className="esr-vi__rd">{on && I.check}</span>
    </div>
  );
}

export type ESignSigner = { key: string; name: string; role: string; label?: string; code?: string; isOrg?: boolean; title?: string; lines?: ReactNode; warn?: string };

export type ESignRequestProps = {
  ariaLabel: string;
  kicker: ReactNode;
  cards: ReactNode;
  zIndex?: number;
  /** Body of the Documents & Agreements panel. */
  docs: ReactNode;
  preview: {
    /** A new key loads a new PDF. */
    key: string;
    load?: () => Promise<Blob>;
    onError: () => void;
    title: string;
    version: ReactNode;
    actions?: (pv: { pageCount: number; pdfReady: boolean }) => ReactNode;
    banner?: ReactNode;
    bodyClass?: string;
    /** Shown in place of the page when the PDF could not be loaded. */
    empty?: ReactNode;
  };
  signers: ESignSigner[];
  boxes: ESignBoxes;
  setBoxes: (fn: (prev: ESignBoxes) => ESignBoxes) => void;
  canPlace: boolean;
  /** Hide the how-to box and the drag rows when fields can't be placed (else they show disabled). */
  hideLockedPlacement?: boolean;
  hero: { title: string; code?: string; version: ReactNode; status: ReactNode; placed?: number };
  notice?: ReactNode;
  noFieldText?: string;
  note: ReactNode;
  noteClass?: string;
  noteIcon?: ReactNode;
  actions: (pv: { pdfReady: boolean }) => ReactNode;
  sending: boolean;
  busy?: boolean;
  /** Escape is left alone while this is on (e.g. an editor is open above). */
  escapeOff?: boolean;
  /** Closes an open menu on Escape; return true when it handled the key. */
  onEscape?: () => boolean;
  onClose: () => void;
  children?: ReactNode;
};

export function ESignRequest(p: ESignRequestProps) {
  const [active, setActive] = useState<{ key: string; idx: number } | null>(null);
  const [viewPage, setViewPage] = useState(0);
  const [pgText, setPgText] = useState('');
  const [pageCount, setPageCount] = useState(1);
  const [loading, setLoading] = useState(true);
  const [pdfReady, setPdfReady] = useState(false);
  const [wrapW, setWrapW] = useState(0);
  const [dropOn, setDropOn] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<any>(null);
  const renderTaskRef = useRef<any>(null);
  const dragRef = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; init: ESignBox; key: string; idx: number } | null>(null);
  const live = useRef(p);
  live.current = p;

  useEffect(() => { setPgText(String(viewPage + 1)); }, [viewPage]);
  const goPage = () => {
    const n = parseInt(pgText, 10);
    if (Number.isNaN(n)) { setPgText(String(viewPage + 1)); return; }
    const to = Math.min(pageCount, Math.max(1, n)) - 1;
    setPgText(String(to + 1));
    if (to !== viewPage) setViewPage(to);
  };

  useEffect(() => {
    setViewPage(0); setActive(null); setPageCount(1); setPdfReady(false);
    const load = live.current.preview.load;
    if (!load) { setLoading(false); return; }
    let alive = true;
    setLoading(true);
    load()
      .then(async blob => {
        if (!alive) return;
        try {
          const pdf = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
          if (!alive) { pdf.destroy(); return; }
          pdfDocRef.current = pdf;
          setPageCount(Math.max(1, pdf.numPages));
          setPdfReady(true);
        } catch { setPdfReady(false); }
      })
      .catch(() => { if (alive) live.current.preview.onError(); })
      .finally(() => { if (alive) setLoading(false); });
    return () => {
      alive = false;
      try { renderTaskRef.current?.cancel(); } catch { /* ignore */ }
      try { pdfDocRef.current?.destroy(); } catch { /* ignore */ }
      pdfDocRef.current = null;
    };
  }, [p.preview.key]);

  /* Paint the viewed page at the sheet's width so px↔pt maps 1:1. */
  useEffect(() => {
    const canvas = canvasRef.current, wrap = wrapRef.current, doc = pdfDocRef.current;
    if (!pdfReady || !canvas || !wrap || !doc) return;
    const cssWidth = wrap.clientWidth || wrapW;
    if (cssWidth <= 0) return;
    let cancelled = false;
    (async () => {
      try {
        const page = await doc.getPage(Math.min(doc.numPages, viewPage + 1));
        if (cancelled) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const viewport = page.getViewport({ scale: (cssWidth / page.getViewport({ scale: 1 }).width) * dpr });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        try { renderTaskRef.current?.cancel(); } catch { /* ignore */ }
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const task = page.render({ canvasContext: ctx, viewport } as any);
        renderTaskRef.current = task;
        await task.promise;
      } catch { /* cancelled renders throw */ }
    })();
    return () => { cancelled = true; };
  }, [pdfReady, viewPage, wrapW]);

  useEffect(() => {
    const el = wrapRef.current; if (!el) return;
    const ro = new ResizeObserver(es => { for (const e of es) setWrapW(e.contentRect.width); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const html = document.documentElement, body = document.body;
    const prev = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      const root = rootRef.current, cur = live.current;
      if (e.key !== 'Escape' || !root || cur.escapeOff) return;
      const above = Array.from(document.querySelectorAll('.mk-pop-ov')).some(o => root.contains(o) || !!(root.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (above) return;
      e.stopPropagation();
      if (cur.onEscape?.()) return;
      if (!cur.sending) cur.onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; window.removeEventListener('keydown', onKey, true); };
  }, []);

  const { signers, boxes, setBoxes, canPlace, sending } = p;
  const pxPerPt = wrapW > 0 ? wrapW / A4_W : 0;
  const othersOnPage = (all: ESignBoxes, page: number, skip?: { key: string; idx: number }) => {
    const out: ESignBox[] = [];
    Object.entries(all).forEach(([k, l]) => l.forEach((b, i) => { if (b.page === page && !(skip && skip.key === k && skip.idx === i)) out.push(b); }));
    return out;
  };

  /** Drop a new field for `key` on the viewed page — at (x, y) when dragged, else in the signature strip. */
  const place = (key: string, at?: { x: number; y: number }) => {
    if (!pdfReady || !canPlace) return;
    setBoxes(prev => {
      const list = (prev[key] ?? []).slice();
      const order = signers.findIndex(s => s.key === key);
      const want: ESignBox = at
        ? { page: viewPage, width: SIG_W, height: SIG_H, x: clamp(at.x - SIG_W / 2, 0, A4_W - SIG_W), y: clamp(at.y - SIG_H / 2, 0, A4_H - SIG_H) }
        : { page: viewPage, width: SIG_W, height: SIG_H, x: order % 2 ? A4_W - SIG_W - 50 : 50, y: 700 };
      list.push({ ...want, ...freeSpot(want, othersOnPage(prev, viewPage)) });
      setActive({ key, idx: list.length - 1 });
      return { ...prev, [key]: list };
    });
  };
  const removeBox = (key: string, idx: number) => {
    setBoxes(prev => { const list = (prev[key] ?? []).slice(); list.splice(idx, 1); return { ...prev, [key]: list }; });
    setActive(null);
  };
  const patchBox = (key: string, idx: number, patch: Partial<ESignBox>) => setBoxes(prev => {
    const list = (prev[key] ?? []).slice();
    if (!list[idx]) return prev;
    list[idx] = { ...list[idx], ...patch };
    return { ...prev, [key]: list };
  });

  const onMove = (e: PointerEvent) => {
    const d = dragRef.current; if (!d || wrapW <= 0) return;
    const k = A4_W / wrapW;
    const dx = (e.clientX - d.sx) * k, dy = (e.clientY - d.sy) * k;
    if (d.mode === 'move') patchBox(d.key, d.idx, { x: clamp(d.init.x + dx, 0, A4_W - d.init.width), y: clamp(d.init.y + dy, 0, A4_H - d.init.height) });
    else patchBox(d.key, d.idx, { width: clamp(d.init.width + dx, 60, A4_W - d.init.x), height: clamp(d.init.height + dy, 24, A4_H - d.init.y) });
  };
  /* Fields may not overlap — one dropped on another is nudged to the nearest clear spot. */
  const onUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    if (!d) return;
    setBoxes(prev => {
      const box = prev[d.key]?.[d.idx];
      if (!box) return prev;
      const spot = freeSpot(box, othersOnPage(prev, box.page, { key: d.key, idx: d.idx }));
      if (spot.x === box.x && spot.y === box.y) return prev;
      const list = prev[d.key].slice();
      list[d.idx] = { ...box, ...spot };
      return { ...prev, [d.key]: list };
    });
  };
  const onDown = (e: React.PointerEvent, mode: 'move' | 'resize', key: string, idx: number) => {
    const box = boxes[key]?.[idx];
    if (!box || sending || !canPlace) return;
    e.preventDefault(); e.stopPropagation();
    setActive({ key, idx });
    dragRef.current = { mode, sx: e.clientX, sy: e.clientY, init: { ...box }, key, idx };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDropOn(false);
    const key = e.dataTransfer.getData(DRAG_MIME);
    const r = wrapRef.current?.getBoundingClientRect();
    if (!key || !r || !pxPerPt) return;
    place(key, { x: (e.clientX - r.left) / pxPerPt, y: (e.clientY - r.top) / pxPerPt });
  };

  /** Show a field: switch to its page, select it and scroll it into view. */
  const locate = (key: string, idx: number) => {
    const b = boxes[key]?.[idx]; if (!b) return;
    setViewPage(b.page);
    setActive({ key, idx });
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(`.esr-fld[data-fld="${key}:${idx}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })));
  };

  const placedCount = p.hero.placed ?? signers.filter(s => (boxes[s.key] ?? []).length).length;
  const fieldTotal = signers.reduce((n, s) => n + (boxes[s.key] ?? []).length, 0);
  const showPlacement = canPlace || !p.hideLockedPlacement;
  const pv = p.preview;

  return createPortal(
    <div ref={rootRef} className="esr" style={p.zIndex ? { zIndex: p.zIndex } : undefined} role="dialog" aria-modal="true" aria-label={p.ariaLabel}>
      <header className="esr-top">
        <span className="esr-top__ic">{I.send}</span>
        <div className="esr-top__t"><small>{p.kicker}</small><b>e-Signature Request</b></div>
        <div className="esr-hcs">{p.cards}</div>
        <button type="button" className="esr-x" onClick={p.onClose} disabled={sending} aria-label="Close">{I.x}</button>
      </header>

      <div className="esr-body" inert={sending}>
        <section className="esr-pn esr-docs">
          {head(I.folder, 'Documents & Agreements', 'Select a document of this transaction')}
          <div className="esr-pn__b">{p.docs}</div>
        </section>

        <section className="esr-pn esr-pv">
          {head(I.doc, 'Document Preview', pv.title, pv.actions?.({ pageCount, pdfReady }))}
          <div className={`esr-pv__b${pv.bodyClass ? ` ${pv.bodyClass}` : ''}`}>
            {pv.banner}
            <div className="esr-pg">
              {pageCount > 1 && <button type="button" onClick={() => setViewPage(v => Math.max(0, v - 1))} disabled={viewPage <= 0} aria-label="Previous page">{I.prev}</button>}
              <span>Page{pageCount > 1
                ? <input className="esr-pg__in" type="text" inputMode="numeric" aria-label={`Go to page (1 to ${pageCount})`} value={pgText}
                    style={{ width: `${Math.max(2, String(pageCount).length) + 1}ch` }}
                    onChange={e => setPgText(e.target.value.replace(/\D/g, '').slice(0, String(pageCount).length))}
                    onFocus={e => e.target.select()} onBlur={goPage}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); goPage(); (e.target as HTMLInputElement).blur(); } else if (e.key === 'Escape') { e.stopPropagation(); setPgText(String(viewPage + 1)); (e.target as HTMLInputElement).blur(); } }} />
                : ` ${viewPage + 1} `}of {pageCount} · {pv.version}</span>
              {pageCount > 1 && <button type="button" onClick={() => setViewPage(v => Math.min(pageCount - 1, v + 1))} disabled={viewPage >= pageCount - 1} aria-label="Next page">{I.next}</button>}
            </div>
            <div ref={wrapRef} className={`esr-sheet${dropOn ? ' is-drop' : ''}`}
              onDragOver={e => { if (canPlace && e.dataTransfer.types.includes(DRAG_MIME)) { e.preventDefault(); setDropOn(true); } }}
              onDragLeave={() => setDropOn(false)} onDrop={onDrop}
              onPointerDown={e => { if (e.target === e.currentTarget || e.target === canvasRef.current) setActive(null); }}>
              {(loading || (!pdfReady && !pv.empty)) && <div className="esr-sheet__ld"><span className="mk-spin" aria-hidden="true" />Rendering preview…</div>}
              {!loading && !pdfReady && pv.empty}
              <canvas ref={canvasRef} />
              {pxPerPt > 0 && canPlace && signers.map((s, si) => (boxes[s.key] ?? []).map((b, bi) => {
                if (b.page !== viewPage) return null;
                const on = active?.key === s.key && active.idx === bi;
                return (
                  <div key={`${s.key}:${bi}`} className={`esr-fld${on ? ' is-on' : ''}`} data-fld={`${s.key}:${bi}`}
                    style={{ left: b.x * pxPerPt, top: b.y * pxPerPt, width: b.width * pxPerPt, height: b.height * pxPerPt }}
                    onPointerDown={e => onDown(e, 'move', s.key, bi)}>
                    <span className="esr-fld__tag">Signer {si + 1}</span>
                    <span className="esr-fld__ic">{I.pen}</span>
                    <b>{s.name}</b>
                    <small>{s.role}</small>
                    <button type="button" className="esr-fld__x" onPointerDown={e => e.stopPropagation()} onClick={() => removeBox(s.key, bi)} aria-label="Remove field">{I.x}</button>
                    <span className="esr-fld__rs" onPointerDown={e => onDown(e, 'resize', s.key, bi)} />
                  </div>
                );
              }))}
            </div>
          </div>
        </section>

        <section className="esr-pn esr-sp">
          {head(I.pen, 'Signature Placement', 'Place signatory fields on the document')}
          <div className="esr-pn__b">
            <div className="esr-hero">
              <div className="esr-hero__r1">
                <div className="esr-hero__t"><small>Signature Placement</small><b title={p.hero.title}>{p.hero.title}</b>{p.hero.code && <span>{p.hero.code}</span>}</div>
                <div className={`esr-ring${signers.length && placedCount === signers.length ? ' is-ok' : ''}`} style={{ '--rp': `${Math.round(placedCount / (signers.length || 1) * 100)}%` } as CSSProperties}><b>{placedCount}/{signers.length}</b><small>Placed</small></div>
              </div>
              <div className="esr-hero__g">
                <div><small>Version</small><b>{p.hero.version}</b></div>
                <div><small>Pages</small><b>{pageCount}</b></div>
                <div><small>Signers</small><b>{signers.length}</b></div>
                <div><small>Status</small>{p.hero.status}</div>
              </div>
            </div>

            {p.notice}
            {showPlacement && (
              <div className="esr-how">
                <div className="esr-how__h">{I.info}How to place signature fields</div>
                <ol>
                  <li><span>1</span><p><b>Choose a signer</b> from the list below.</p></li>
                  <li><span>2</span><p><b>Drag</b> its field onto the page, or click <b>Place</b> and then move it on the page.</p></li>
                  <li><span>3</span><p><b>Move or resize</b> the field — fields can’t overlap each other.</p></li>
                </ol>
              </div>
            )}

            <div className="esr-sec">Signing Parties <em>{signers.length}</em></div>
            {signers.map((s, si) => {
              const list = boxes[s.key] ?? [];
              return (
                <div key={s.key} className={`esr-party${active?.key === s.key ? ' is-on' : ''}`}>
                  <div className="esr-party__hd">
                    <span className="esr-party__ic">{s.isOrg ? I.org : I.user}</span>
                    <div className="esr-party__t"><small>{s.label ?? s.role}{s.code && <span className="esr-code">{s.code}</span>}</small><b title={s.title || s.name}>{s.name}</b>{s.lines}{s.warn && <em className="is-x">{s.warn}</em>}</div>
                    <span className="esr-pill">Signer {si + 1}/{signers.length}</span>
                  </div>
                  <div className="esr-mf">
                    {list.length ? <>
                      <div className="esr-mf__hd"><span>{I.pen}{list.length} signature field{list.length === 1 ? '' : 's'}</span></div>
                      {list.map((b, bi) => (
                        <div key={bi} className={`esr-mf__row${active?.key === s.key && active.idx === bi ? ' is-on' : ''}`}>
                          <span className="esr-mf__no">{bi + 1}</span>
                          <span className="esr-mf__t"><b>Field {bi + 1}</b><small>Page {b.page + 1} · {Math.round(b.width)}×{Math.round(b.height)}</small></span>
                          <button type="button" className="esr-ib" title="Show on page" onClick={() => locate(s.key, bi)}>{I.loc}</button>
                          {canPlace && <button type="button" className="esr-ib is-d" title="Remove field" onClick={() => removeBox(s.key, bi)}>{I.trash}</button>}
                        </div>
                      ))}
                    </> : <div className="esr-mf__none">{I.info}{p.noFieldText ?? 'No signature field placed yet'}</div>}
                  </div>
                  {showPlacement && (
                    <div className="esr-drag" draggable={pdfReady && canPlace}
                      onDragStart={e => { e.dataTransfer.setData(DRAG_MIME, s.key); e.dataTransfer.effectAllowed = 'copy'; }}>
                      <span className="esr-drag__g">{I.grip}</span>
                      <span className="esr-drag__t"><small>{I.pen}{list.length ? 'Drag another signature field' : 'Drag signature field'}</small><b>{s.name}</b></span>
                      <MasterHeaderButton disabled={!pdfReady || !canPlace} onClick={() => place(s.key)}>{list.length ? 'Add field' : 'Place'}</MasterHeaderButton>
                    </div>
                  )}
                </div>
              );
            })}

            {fieldTotal > 0 && canPlace && (
              <div className="esr-flist">
                <div className="esr-flist__hd">Placed Fields <em>{fieldTotal}</em></div>
                {signers.flatMap((s, si) => (boxes[s.key] ?? []).map((b, bi) => ({ s, si, b, bi })))
                  .sort((a, c) => a.b.page - c.b.page || a.b.y - c.b.y)
                  .map(({ s, si, b, bi }) => (
                    <button type="button" key={`${s.key}:${bi}`} className="esr-fr" onClick={() => locate(s.key, bi)} title="Show on page">
                      <i>{si + 1}</i><b>{s.name}</b><span>{pv.version} · Page {b.page + 1} · {Math.round(b.width)}×{Math.round(b.height)}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
        </section>
      </div>

      <footer className="esr-ft">
        <span className={`esr-ft__n${p.noteClass ? ` ${p.noteClass}` : ''}`}><span>{p.noteIcon ?? I.info}<span>{p.note}</span></span></span>
        <MasterPopupButton onClick={p.onClose} disabled={sending || p.busy}>{I.x}Cancel</MasterPopupButton>
        {p.actions({ pdfReady })}
      </footer>

      {p.children}
    </div>,
    document.body,
  );
}

export default function CtcESignRequest(p: CtcESignRequestProps) {
  const toast = useToast();
  const signers = [
    ...(p.org ? [{ isOrg: true, name: p.org.name, email: p.org.email, kind: 'Our Organization', sourceId: p.org.code && p.org.code !== '—' ? p.org.code : undefined } as CtcESignParty] : []),
    ...p.parties,
  ].map((c, i) => ({ ...c, key: `signer${i + 1}` }));
  /* The contact chosen when the counterparty was added wins over the master's primary. */
  const { emails, lists: contactLists, ready: contactsReady } = useSignerContacts(signers.map(s => ({ key: s.key, sourceType: s.sourceType, sourceId: s.sourceId, email: s.email, preferred: s.contact?.email })));
  const [pickOpen, setPickOpen] = useState(false);
  const [boxes, setBoxes] = useState<ESignBoxes>({});
  const [sending, setSending] = useState(false);
  const [picked, setPicked] = useState(true);
  const [vhOpen, setVhOpen] = useState(false);
  const [viewNo, setViewNo] = useState<number | null>(null);
  const [dlV, setDlV] = useState<number | null>(null);
  const vRows = rowsOf(p.versions ?? []);
  const latestNo = vRows[0]?.no ?? (p.version || 1);
  const shownRow: CtcVersionRow | undefined = viewNo !== null ? vRows.find(r => r.no === viewNo) : undefined;
  const readOnly = !!shownRow;

  const downloadVersion = async (r: CtcVersionRow) => {
    if (dlV !== null) return;
    setDlV(r.v);
    try {
      const res = await api.get<Blob>(`/clm/ctc-contracts/${p.contractId}/versions/${r.v}/download`, { responseType: 'blob' });
      saveBlob(res.data, `${p.code}-v${r.no}.pdf`);
      toast.success('Download started', `${p.code} · Contract V${r.no} · PDF`);
    } catch { toast.error('Download failed', 'Could not generate this version.'); }
    finally { setDlV(null); }
  };

  const placedCount = signers.filter(s => (boxes[s.key] ?? []).length).length;
  const missingEmail = contactsReady ? signers.filter(s => !emails[s.key]) : [];
  const unplaced = signers.filter(s => !(boxes[s.key] ?? []).length);
  const version = p.version || 1;
  const shownNo = shownRow ? shownRow.no : version;
  const fieldTotal = signers.reduce((n, s) => n + (boxes[s.key] ?? []).length, 0);

  /** Counterparties and their contact persons for Select Signatories (our organisation signs as itself). */
  const pickParties: CtcSignatoryParty[] = signers.filter(s => !s.isOrg).map(s => {
    const list = (contactLists[s.key] ?? []).filter(c => c.name || c.email);
    const contacts: CtcSignContact[] = list.length
      ? list.map(c => ({ name: String(c.name || c.email || ''), title: c.designation || 'Authorised Signatory', email: c.email ? String(c.email) : undefined, phone: c.phone ? String(c.phone) : undefined, primary: !!c.is_primary }))
      : (s.email ? [{ name: s.name, title: 'Authorised Signatory', email: s.email, primary: true }] : []);
    return { key: s.key, name: s.name, role: s.kind || s.badge || 'Counterparty', code: s.sourceId !== undefined && s.sourceId !== null ? String(s.sourceId) : undefined, contacts };
  });
  /* Every counterparty already has its signing contact (picked in the Contract Reference step):
     send straight to them, without the Select Signatories popup. Older contracts fall back to it. */
  const presetSigners = signers.filter(s => !s.isOrg).every(s => !!s.contact?.email);
  const presetPicked = (): Record<string, CtcSignContact> => Object.fromEntries(signers.filter(s => !s.isOrg && s.contact).map(s => [s.key, {
    name: s.contact!.name, title: s.contact!.designation || 'Authorised Signatory', email: s.contact!.email, phone: s.contact!.phone, primary: true,
  }]));
  const pickInitial = Object.fromEntries(pickParties.map(pp => { const i = pp.contacts.findIndex(c => c.primary && c.email); return [pp.key, i >= 0 ? i : pp.contacts.findIndex(c => c.email)]; }).filter(([, i]) => (i as number) >= 0));

  const ready = (pdfReady: boolean) => !readOnly && picked && pdfReady && contactsReady && !unplaced.length && !missingEmail.length && signers.length > 0;

  const send = async (picked: Record<string, CtcSignContact>) => {
    if (sending) return;
    setSending(true);
    try {
      const res = await api.post('/clm/signature-requests/ctc-send', {
        contract_id: p.contractId,
        signers: signers.map((s, i) => ({ name: picked[s.key]?.name || s.name, email: picked[s.key]?.email || emails[s.key], role: s.key, order: i + 1 })),
        document_settings: { [p.contractId]: Object.fromEntries(signers.map(s => { const list = boxes[s.key] ?? []; return [s.key, { ...list[0], boxes: list }]; })) },
        expiry_days: 30,
        is_sequential: false,
        notes: 'Please review and sign this agreement.',
        header_config_override: p.header,
        footer_config_override: p.footer,
        content_override: p.content,
      });
      toast.success('Sent for signing', res.data?.message ?? 'Sent for signature.');
      setPickOpen(false);
      p.onSent();
    } catch (e) {
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error('Could not send', m || 'Failed to send for signature.');
    } finally { setSending(false); }
  };

  const hint = readOnly ? <>Previewing <b>v{shownNo}</b> — read only. Switch to <b>v{version}</b> in Version History to place signature fields.</>
    : !contactsReady ? 'Loading signing contacts…'
    : missingEmail.length ? `No contact email for ${missingEmail.map(s => s.name).join(', ')} — add a contact person in the master first`
    : !picked ? 'Select the agreement to send it for signature.'
    : unplaced.length ? <>Place signature fields for <b>{unplaced.map(s => s.name).join(', ')}</b> on v{version}.</>
    : <>All {signers.length} signing part{signers.length === 1 ? 'y' : 'ies'} placed · ready to send via Zoho Sign</>;

  return (
    <ESignRequest
      ariaLabel={`e-Signature Request · ${p.code}`}
      zIndex={p.zIndex}
      kicker={<>Case to Case Contract · Counterparty Sign &amp; Negotiation</>}
      cards={<>
        <ESignCard icon={I.doc} label="Contract ID" value={p.code} sub={`Contract V${version}`} />
        <ESignCard icon={I.doc} label="Agreement Type" value={p.typeName || '—'} />
        <ESignCard icon={I.user} label="Counterparties" value={`${p.parties.length} counterpart${p.parties.length === 1 ? 'y' : 'ies'}`} sub={p.parties.length ? `${p.parties[0].name}${p.parties.length > 1 ? ` +${p.parties.length - 1}` : ''}` : undefined} />
        <ESignCard icon={I.clock} label="Effective From" value={dmy(p.effDate)} sub={`to ${p.endDate ? dmy(p.endDate) : '—'}`} />
        <ESignCard icon={I.check} label="Internal Approval" value={p.approvals.total && p.approvals.done >= p.approvals.total ? 'Fully approved' : 'In review'} sub={`${p.approvals.done} of ${p.approvals.total} approver${p.approvals.total === 1 ? '' : 's'}`} />
      </>}
      docs={<>
        <ESignBulk check={<input type="checkbox" checked={picked} onChange={e => setPicked(e.target.checked)} />} note="1 pending / declined document can be sent together" />
        <div className="esr-sec">Agreements <em>1</em></div>
        <ESignDocCard on={picked} check={<input type="checkbox" checked={picked} onChange={e => setPicked(e.target.checked)} aria-label="Select agreement" />}
          tile="CTC" title={p.title || 'Untitled contract'} code={`${p.code} · V${version}`}
          status={<span className="esr-pill is-x"><i />Pending</span>}
          chips={<><span>{I.history}v{version}</span><span>{I.pen}{placedCount}/{signers.length}</span></>} />
      </>}
      preview={{
        key: `ctc:${p.contractId}:${shownRow?.v ?? 'live'}`,
        load: async () => {
          const r = shownRow
            ? await api.get(`/clm/ctc-contracts/${p.contractId}/versions/${shownRow.v}/download`, { responseType: 'blob' })
            : await api.post('/clm/signature-requests/ctc-preview', { contract_id: p.contractId, header_config_override: p.header, footer_config_override: p.footer, content_override: p.content }, { responseType: 'blob' });
          return r.data as Blob;
        },
        onError: () => toast.error('Preview failed', 'Could not render the contract for signing.'),
        title: `${p.title || 'Untitled contract'} · ${p.code} · V${shownNo}`,
        version: `V${shownNo}`,
        actions: ({ pageCount }) => (
          <div className="esr-pv__acts">
            <span className="esr-pill"><i />v{shownNo} · Current</span>
            {!readOnly && <span className="esr-pill is-ok"><i />Latest</span>}
            <ESignVersions count={vRows.length || version} total={vRows.length} open={vhOpen} setOpen={setVhOpen}>
              {!vRows.length && <div className="esr-vhm__none">{I.info}No saved version yet</div>}
              {vRows.map(r => {
                const isLatest = r.no === latestNo, on = r.no === shownNo;
                return (
                  <ESignVersionRow key={r.v} no={r.no} on={on} label={r.label || undefined}
                    pills={isLatest && <span className="esr-pill is-ok"><i />Latest</span>}
                    meta={<>{I.user}<span>{r.by || '—'}</span><i />{whenOf(r.date)}{on && <><i />{pageCount} pg</>}{isLatest && <><i />{fieldTotal} field{fieldTotal === 1 ? '' : 's'}</>}</>}
                    dl={{ title: `Download Contract V${r.no}`, disabled: dlV !== null, busy: dlV === r.v, onClick: () => void downloadVersion(r) }}
                    onPick={() => { setViewNo(isLatest ? null : r.no); setVhOpen(false); }} />
                );
              })}
            </ESignVersions>
          </div>
        ),
      }}
      signers={signers.map(s => ({
        key: s.key,
        name: s.name,
        isOrg: s.isOrg,
        role: s.isOrg ? 'Our Organization' : (s.kind || s.badge || 'Counterparty'),
        label: [s.kind || s.badge || 'Counterparty', s.referred && s.referred.trim().toLowerCase() !== s.name.trim().toLowerCase() ? s.referred : ''].filter(Boolean).join(' · '),
        code: s.sourceId !== undefined && s.sourceId !== null ? String(s.sourceId) : undefined,
        title: emails[s.key] || undefined,
        lines: <>
          {!s.isOrg && s.contact && <span className="esr-party__em" title={[s.contact.name, s.contact.email].filter(Boolean).join(' · ')}>{I.user}<span>{s.contact.name}{s.contact.email ? ` · ${s.contact.email}` : ''}</span></span>}
          {s.isOrg && contactsReady && emails[s.key] && <span className="esr-party__em" title={emails[s.key]}>{I.mail}<span>{emails[s.key]}</span></span>}
        </>,
        warn: contactsReady && !emails[s.key] ? (s.isOrg ? 'No email on the organisation (branch) record' : 'No contact email') : undefined,
      }))}
      boxes={boxes}
      setBoxes={setBoxes}
      canPlace={!readOnly}
      hero={{ title: p.title || 'Untitled contract', code: `${p.code} · V${version}`, version: `v${version} · Current`, status: <b className="is-x">Pending</b> }}
      note={hint}
      noteClass={missingEmail.length ? 'is-x' : undefined}
      actions={({ pdfReady }) => (
        <MasterPopupButton primary busy={sending} onClick={() => { if (!ready(pdfReady)) return; if (presetSigners) void send(presetPicked()); else setPickOpen(true); }} disabled={!ready(pdfReady)}
          title={readOnly ? `Switch to v${version} to send` : !picked ? 'Select the agreement first' : ready(pdfReady) ? 'Send the contract to every signer via Zoho Sign' : 'Place a signature field for every signing party first'}>
          {!sending && I.send}{sending ? 'Sending…' : 'Send for Signature'}
        </MasterPopupButton>
      )}
      sending={sending}
      onEscape={() => { if (!vhOpen) return false; setVhOpen(false); return true; }}
      onClose={p.onClose}>
      {pickOpen && (
        <CtcSignatoryPicker code={p.code} title={p.title || 'Untitled contract'} typeName={p.typeName} parties={pickParties} initial={pickInitial}
          busy={sending} zIndex={(p.zIndex ?? 9080) + 40} onClose={() => { if (!sending) setPickOpen(false); }} onSend={picked => void send(picked)} />
      )}
    </ESignRequest>
  );
}
