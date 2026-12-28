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
 * ───────────────────────────────────────────────────────────────────────── */

const A4_W = 595;
const A4_H = 842;
const SIG_W = 240;
const SIG_H = 55;
const GAP = 8;
const DRAG_MIME = 'application/x-ctc-signer';

type Box = { x: number; y: number; page: number; width: number; height: number };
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
};

const dmy = (v?: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : (v || '—'); };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const hits = (a: Box, b: Box) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
/** Nearest clear spot for `box` — walks up the page, then down, then a column to the right. */
const freeSpot = (box: Box, others: Box[]): { x: number; y: number } => {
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

export default function CtcESignRequest(p: CtcESignRequestProps) {
  const toast = useToast();
  const signers = [
    ...(p.org ? [{ isOrg: true, name: p.org.name, email: p.org.email, kind: 'Our Organization', sourceId: p.org.code && p.org.code !== '—' ? p.org.code : undefined } as CtcESignParty] : []),
    ...p.parties,
  ].map((c, i) => ({ ...c, key: `signer${i + 1}` }));
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [contactsReady, setContactsReady] = useState(false);
  const [contactLists, setContactLists] = useState<Record<string, Contact[]>>({});
  const [pickOpen, setPickOpen] = useState(false);
  const [boxes, setBoxes] = useState<Record<string, Box[]>>({});
  const [active, setActive] = useState<{ key: string; idx: number } | null>(null);
  const [viewPage, setViewPage] = useState(0);
  /* The page box in the pager: typed text, applied on Enter / blur (clamped to 1..pageCount). */
  const [pgText, setPgText] = useState('');
  useEffect(() => { setPgText(String(viewPage + 1)); }, [viewPage]);
  const goPage = () => {
    const n = parseInt(pgText, 10);
    if (Number.isNaN(n)) { setPgText(String(viewPage + 1)); return; }
    const to = Math.min(pageCount, Math.max(1, n)) - 1;
    setPgText(String(to + 1));
    if (to !== viewPage) setViewPage(to);
  };
  const [pageCount, setPageCount] = useState(1);
  const [loading, setLoading] = useState(true);
  const [pdfReady, setPdfReady] = useState(false);
  const [sending, setSending] = useState(false);
  const [picked, setPicked] = useState(true);
  const [wrapW, setWrapW] = useState(0);
  const [dropOn, setDropOn] = useState(false);
  const [vhOpen, setVhOpen] = useState(false);
  const [viewNo, setViewNo] = useState<number | null>(null);
  const [dlV, setDlV] = useState<number | null>(null);
  const vhRef = useRef<HTMLDivElement | null>(null);
  const vhOpenRef = useRef(false);
  vhOpenRef.current = vhOpen;
  const vRows = rowsOf(p.versions ?? []);
  const latestNo = vRows[0]?.no ?? (p.version || 1);
  const shownRow: CtcVersionRow | undefined = viewNo !== null ? vRows.find(r => r.no === viewNo) : undefined;
  const readOnly = !!shownRow;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<any>(null);
  const renderTaskRef = useRef<any>(null);
  const dragRef = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; init: Box; key: string; idx: number } | null>(null);
  const closeRef = useRef(p.onClose);
  const sendingRef = useRef(false);
  sendingRef.current = sending;
  closeRef.current = p.onClose;

  /* Signer email per counterparty: its primary contact person, else the counterparty's own email. */
  useEffect(() => {
    let alive = true;
    Promise.all(signers.map(s => {
      if (s.sourceId === undefined || s.sourceId === null || !s.sourceType) return Promise.resolve([] as Contact[]);
      return api.get('/clm/ctc-contracts/contact-persons', { params: { type: s.sourceType, id: s.sourceId } })
        .then(r => ((r.data?.data ?? []) as Contact[])).catch(() => [] as Contact[]);
    })).then(lists => {
      if (!alive) return;
      const out: Record<string, string> = {};
      const all: Record<string, Contact[]> = {};
      lists.forEach((list, i) => {
        all[signers[i].key] = list;
        const pick = list.find(c => c.is_primary && c.email) ?? list.find(c => c.email);
        // The contact chosen when the counterparty was added wins over the master's primary.
        out[signers[i].key] = String(signers[i].contact?.email || pick?.email || signers[i].email || '');
      });
      setEmails(out);
      setContactLists(all);
    }).finally(() => { if (alive) setContactsReady(true); });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* Preview PDF (page shell + org signature applied). */
  useEffect(() => {
    let alive = true;
    setLoading(true); setPdfReady(false); setViewPage(0); setActive(null);
    const req = shownRow
      ? api.get(`/clm/ctc-contracts/${p.contractId}/versions/${shownRow.v}/download`, { responseType: 'blob' })
      : api.post('/clm/signature-requests/ctc-preview', { contract_id: p.contractId, header_config_override: p.header, footer_config_override: p.footer, content_override: p.content }, { responseType: 'blob' });
    req
      .then(async r => {
        if (!alive) return;
        try {
          const pdf = await pdfjsLib.getDocument({ data: await (r.data as Blob).arrayBuffer() }).promise;
          if (!alive) { pdf.destroy(); return; }
          pdfDocRef.current = pdf;
          setPageCount(Math.max(1, pdf.numPages));
          setPdfReady(true);
        } catch { /* parse failed — preview keeps its loading state */ }
      })
      .catch(() => { if (alive) toast.error('Preview failed', 'Could not render the contract for signing.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => {
      alive = false;
      try { renderTaskRef.current?.cancel(); } catch { /* ignore */ }
      try { pdfDocRef.current?.destroy(); } catch { /* ignore */ }
      pdfDocRef.current = null;
    };
  }, [p.contractId, shownRow?.v]); // eslint-disable-line react-hooks/exhaustive-deps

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
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; if (vhOpenRef.current) { setVhOpen(false); return; } if (!document.querySelector('.mk-pop-ov') && !sendingRef.current) closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, []);

  useEffect(() => {
    if (!vhOpen) return;
    const off = (e: MouseEvent) => { if (vhRef.current && !vhRef.current.contains(e.target as Node)) setVhOpen(false); };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [vhOpen]);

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

  const pxPerPt = wrapW > 0 ? wrapW / A4_W : 0;
  const othersOnPage = (all: Record<string, Box[]>, page: number, skip?: { key: string; idx: number }) => {
    const out: Box[] = [];
    Object.entries(all).forEach(([k, l]) => l.forEach((b, i) => { if (b.page === page && !(skip && skip.key === k && skip.idx === i)) out.push(b); }));
    return out;
  };

  /** Drop a new field for `key` on the viewed page — at (x, y) when dragged, else in the signature strip. */
  const place = (key: string, at?: { x: number; y: number }) => {
    if (!pdfReady) return;
    setBoxes(prev => {
      const list = (prev[key] ?? []).slice();
      const order = signers.findIndex(s => s.key === key);
      const want: Box = at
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
  const patchBox = (key: string, idx: number, patch: Partial<Box>) => setBoxes(prev => {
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
    if (!box || sending) return;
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

  const placedCount = signers.filter(s => (boxes[s.key] ?? []).length).length;
  const missingEmail = contactsReady ? signers.filter(s => !emails[s.key]) : [];
  const unplaced = signers.filter(s => !(boxes[s.key] ?? []).length);
  const ready = !readOnly && picked && pdfReady && contactsReady && !unplaced.length && !missingEmail.length && signers.length > 0;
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

  const send = async (picked: Record<string, CtcSignContact>) => {
    if (sending || !ready) return;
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

  const card = (icon: ReactNode, label: string, value: ReactNode, sub?: ReactNode) => (
    <div className="esr-hc"><span className="esr-hc__ic">{icon}</span><div><small>{label}</small><b>{value}</b>{sub && <em>{sub}</em>}</div></div>
  );
  const head = (icon: ReactNode, title: string, sub: string, right?: ReactNode) => (
    <div className="esr-ph"><span className="esr-ph__ic">{icon}</span><div className="esr-ph__t"><b>{title}</b><small>{sub}</small></div>{right}</div>
  );

  return createPortal(
    <div className="esr" style={p.zIndex ? { zIndex: p.zIndex } : undefined} role="dialog" aria-modal="true" aria-label={`e-Signature Request · ${p.code}`}>
      <header className="esr-top">
        <span className="esr-top__ic">{I.send}</span>
        <div className="esr-top__t"><small>Case to Case Contract · Counterparty Sign &amp; Negotiation</small><b>e-Signature Request</b></div>
        <div className="esr-hcs">
          {card(I.doc, 'Contract ID', p.code, `Contract V${version}`)}
          {card(I.doc, 'Agreement Type', p.typeName || '—')}
          {card(I.user, 'Counterparties', `${p.parties.length} counterpart${p.parties.length === 1 ? 'y' : 'ies'}`, p.parties.length ? `${p.parties[0].name}${p.parties.length > 1 ? ` +${p.parties.length - 1}` : ''}` : undefined)}
          {card(I.clock, 'Effective From', dmy(p.effDate), `to ${p.endDate ? dmy(p.endDate) : '—'}`)}
          {card(I.check, 'Internal Approval', p.approvals.total && p.approvals.done >= p.approvals.total ? 'Fully approved' : 'In review', `${p.approvals.done} of ${p.approvals.total} approver${p.approvals.total === 1 ? '' : 's'}`)}
        </div>
        <button type="button" className="esr-x" onClick={p.onClose} disabled={sending} aria-label="Close">{I.x}</button>
      </header>

      <div className="esr-body" inert={sending}>
        {/* Documents */}
        <section className="esr-pn esr-docs">
          {head(I.folder, 'Documents & Agreements', 'Select a document of this transaction')}
          <div className="esr-pn__b">
            <label className="esr-bulk">
              <input type="checkbox" checked={picked} onChange={e => setPicked(e.target.checked)} />
              <span><b>Select for bulk send</b><small>1 pending / declined document can be sent together</small></span>
            </label>
            <div className="esr-sec">Agreements <em>1</em></div>
            <div className={`esr-doc${picked ? ' is-on' : ''}`}>
              <div className="esr-doc__r1">
                <input type="checkbox" checked={picked} onChange={e => setPicked(e.target.checked)} aria-label="Select agreement" />
                <span className="esr-doc__tile">CTC</span>
                <div className="esr-doc__t"><b title={p.title}>{p.title || 'Untitled contract'}</b><span className="esr-code">{p.code} · V{version}</span></div>
              </div>
              <div className="esr-doc__r2">
                <span className="esr-pill is-x"><i />Pending</span>
                <span className="esr-chips"><span>{I.history}v{version}</span><span>{I.pen}{placedCount}/{signers.length}</span></span>
              </div>
            </div>
          </div>
        </section>

        {/* Preview */}
        <section className="esr-pn esr-pv">
          {head(I.doc, 'Document Preview', `${p.title || 'Untitled contract'} · ${p.code} · V${shownNo}`, (
            <div className="esr-pv__acts">
              <span className="esr-pill"><i />v{shownNo} · Current</span>
              {!readOnly && <span className="esr-pill is-ok"><i />Latest</span>}
              <div className="esr-vhw" ref={vhRef}>
                <button type="button" className={`esr-vh${vhOpen ? ' is-on' : ''}`} onClick={() => setVhOpen(o => !o)} aria-expanded={vhOpen}>{I.history}Version History<em>{vRows.length || version}</em></button>
                {vhOpen && (
                  <div className="esr-vhm" role="listbox" aria-label="Version history">
                    <div className="esr-vhm__hd"><span>{I.history}Version History<em>{vRows.length}</em></span><small>Select a version to preview</small></div>
                    <div className="esr-vhm__b">
                      {!vRows.length && <div className="esr-vhm__none">{I.info}No saved version yet</div>}
                      {vRows.map(r => {
                        const isLatest = r.no === latestNo, on = r.no === shownNo;
                        return (
                          <div key={r.v} role="option" aria-selected={on} tabIndex={0} className={`esr-vi${on ? ' is-on' : ''}`}
                            onClick={() => { setViewNo(isLatest ? null : r.no); setVhOpen(false); }}
                            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setViewNo(isLatest ? null : r.no); setVhOpen(false); } }}>
                            <span className="esr-vi__ic">{I.doc}</span>
                            <div className="esr-vi__t">
                              <div className="esr-vi__r1"><b>Version {r.no}</b>{isLatest && <span className="esr-pill is-ok"><i />Latest</span>}{on && <span className="esr-pill"><i />Current</span>}</div>
                              {r.label && <p title={r.label}>{r.label}</p>}
                              <small>{I.user}<span>{r.by || '—'}</span><i />{whenOf(r.date)}{on && <><i />{pageCount} pg</>}{isLatest && <><i />{fieldTotal} field{fieldTotal === 1 ? '' : 's'}</>}</small>
                            </div>
                            <button type="button" className="esr-vi__dl" title={`Download Contract V${r.no}`} disabled={dlV !== null}
                              onClick={e => { e.stopPropagation(); void downloadVersion(r); }}>
                              {dlV === r.v ? <span className="mk-spin" aria-hidden="true" /> : I.dl}
                            </button>
                            <span className="esr-vi__rd">{on && I.check}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
          <div className="esr-pv__b">
            <div className="esr-pg">
              {pageCount > 1 && <button type="button" onClick={() => setViewPage(v => Math.max(0, v - 1))} disabled={viewPage <= 0} aria-label="Previous page">{I.prev}</button>}
              <span>Page{pageCount > 1
                ? <input className="esr-pg__in" type="text" inputMode="numeric" aria-label={`Go to page (1 to ${pageCount})`} value={pgText}
                    style={{ width: `${Math.max(2, String(pageCount).length) + 1}ch` }}
                    onChange={e => setPgText(e.target.value.replace(/\D/g, '').slice(0, String(pageCount).length))}
                    onFocus={e => e.target.select()} onBlur={goPage}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); goPage(); (e.target as HTMLInputElement).blur(); } else if (e.key === 'Escape') { e.stopPropagation(); setPgText(String(viewPage + 1)); (e.target as HTMLInputElement).blur(); } }} />
                : ` ${viewPage + 1} `}of {pageCount} · V{shownNo}</span>
              {pageCount > 1 && <button type="button" onClick={() => setViewPage(v => Math.min(pageCount - 1, v + 1))} disabled={viewPage >= pageCount - 1} aria-label="Next page">{I.next}</button>}
            </div>
            <div ref={wrapRef} className={`esr-sheet${dropOn ? ' is-drop' : ''}`}
              onDragOver={e => { if (!readOnly && e.dataTransfer.types.includes(DRAG_MIME)) { e.preventDefault(); setDropOn(true); } }}
              onDragLeave={() => setDropOn(false)} onDrop={onDrop}
              onPointerDown={e => { if (e.target === e.currentTarget || e.target === canvasRef.current) setActive(null); }}>
              {(loading || !pdfReady) && <div className="esr-sheet__ld"><span className="mk-spin" aria-hidden="true" />Rendering preview…</div>}
              <canvas ref={canvasRef} />
              {pxPerPt > 0 && !readOnly && signers.map((s, si) => (boxes[s.key] ?? []).map((b, bi) => {
                if (b.page !== viewPage) return null;
                const on = active?.key === s.key && active.idx === bi;
                return (
                  <div key={`${s.key}:${bi}`} className={`esr-fld${on ? ' is-on' : ''}`} data-fld={`${s.key}:${bi}`}
                    style={{ left: b.x * pxPerPt, top: b.y * pxPerPt, width: b.width * pxPerPt, height: b.height * pxPerPt }}
                    onPointerDown={e => onDown(e, 'move', s.key, bi)}>
                    <span className="esr-fld__tag">Signer {si + 1}</span>
                    <span className="esr-fld__ic">{I.pen}</span>
                    <b>{s.name}</b>
                    <small>{s.isOrg ? 'Our Organization' : (s.kind || s.badge || 'Counterparty')}</small>
                    <button type="button" className="esr-fld__x" onPointerDown={e => e.stopPropagation()} onClick={() => removeBox(s.key, bi)} aria-label="Remove field">{I.x}</button>
                    <span className="esr-fld__rs" onPointerDown={e => onDown(e, 'resize', s.key, bi)} />
                  </div>
                );
              }))}
            </div>
          </div>
        </section>

        {/* Signature placement */}
        <section className="esr-pn esr-sp">
          {head(I.pen, 'Signature Placement', 'Place signatory fields on the document')}
          <div className="esr-pn__b">
            <div className="esr-hero">
              <div className="esr-hero__r1">
                <div className="esr-hero__t"><small>Signature Placement</small><b title={p.title}>{p.title || 'Untitled contract'}</b><span>{p.code} · V{version}</span></div>
                <div className={`esr-ring${signers.length && placedCount === signers.length ? ' is-ok' : ''}`} style={{ '--rp': `${Math.round(placedCount / (signers.length || 1) * 100)}%` } as CSSProperties}><b>{placedCount}/{signers.length}</b><small>Placed</small></div>
              </div>
              <div className="esr-hero__g">
                <div><small>Version</small><b>v{version} · Current</b></div>
                <div><small>Pages</small><b>{pageCount}</b></div>
                <div><small>Signers</small><b>{signers.length}</b></div>
                <div><small>Status</small><b className="is-x">Pending</b></div>
              </div>
            </div>

            <div className="esr-how">
              <div className="esr-how__h">{I.info}How to place signature fields</div>
              <ol>
                <li><span>1</span><p><b>Choose a signer</b> from the list below.</p></li>
                <li><span>2</span><p><b>Drag</b> its field onto the page, or click <b>Place</b> and then move it on the page.</p></li>
                <li><span>3</span><p><b>Move or resize</b> the field — fields can’t overlap each other.</p></li>
              </ol>
            </div>

            <div className="esr-sec">Signing Parties <em>{signers.length}</em></div>
            {signers.map((s, si) => {
              const list = boxes[s.key] ?? [];
              const label = [s.kind || s.badge || 'Counterparty', s.referred && s.referred.trim().toLowerCase() !== s.name.trim().toLowerCase() ? s.referred : ''].filter(Boolean).join(' · ');
              return (
                <div key={s.key} className={`esr-party${active?.key === s.key ? ' is-on' : ''}`}>
                  <div className="esr-party__hd">
                    <span className="esr-party__ic">{s.isOrg ? I.org : I.user}</span>
                    <div className="esr-party__t"><small>{label}{s.sourceId !== undefined && s.sourceId !== null && <span className="esr-code">{String(s.sourceId)}</span>}</small><b title={emails[s.key] || undefined}>{s.name}</b>{!s.isOrg && s.contact && <span className="esr-party__em" title={[s.contact.name, s.contact.email].filter(Boolean).join(' · ')}>{I.user}<span>{s.contact.name}{s.contact.email ? ` · ${s.contact.email}` : ''}</span></span>}{s.isOrg && contactsReady && emails[s.key] && <span className="esr-party__em" title={emails[s.key]}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></svg><span>{emails[s.key]}</span></span>}{contactsReady && !emails[s.key] && <em className="is-x">{s.isOrg ? 'No email on the organisation (branch) record' : 'No contact email'}</em>}</div>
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
                          <button type="button" className="esr-ib is-d" title="Remove field" onClick={() => removeBox(s.key, bi)}>{I.trash}</button>
                        </div>
                      ))}
                    </> : <div className="esr-mf__none">{I.info}No signature field placed yet</div>}
                  </div>
                  <div className="esr-drag" draggable={pdfReady && !readOnly}
                    onDragStart={e => { e.dataTransfer.setData(DRAG_MIME, s.key); e.dataTransfer.effectAllowed = 'copy'; }}>
                    <span className="esr-drag__g">{I.grip}</span>
                    <span className="esr-drag__t"><small>{I.pen}{list.length ? 'Drag another signature field' : 'Drag signature field'}</small><b>{s.name}</b></span>
                    <MasterHeaderButton disabled={!pdfReady || readOnly} onClick={() => place(s.key)}>{list.length ? 'Add field' : 'Place'}</MasterHeaderButton>
                  </div>
                </div>
              );
            })}

            {placedCount > 0 && (
              <div className="esr-flist">
                <div className="esr-flist__hd">Placed Fields <em>{signers.reduce((n, s) => n + (boxes[s.key] ?? []).length, 0)}</em></div>
                {signers.flatMap((s, si) => (boxes[s.key] ?? []).map((b, bi) => ({ s, si, b, bi })))
                  .sort((a, c) => a.b.page - c.b.page || a.b.y - c.b.y)
                  .map(({ s, si, b, bi }) => (
                    <button type="button" key={`${s.key}:${bi}`} className="esr-fr" onClick={() => locate(s.key, bi)} title="Show on page">
                      <i>{si + 1}</i><b>{s.name}</b><span>v{version} · Page {b.page + 1} · {Math.round(b.width)}×{Math.round(b.height)}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
        </section>
      </div>

      <footer className="esr-ft">
        <span className={`esr-ft__n${missingEmail.length ? ' is-x' : ''}`}><span>{I.info}<span>{hint}</span></span></span>
        <MasterPopupButton onClick={p.onClose} disabled={sending}>{I.x}Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={sending} onClick={() => { if (!ready) return; if (presetSigners) void send(presetPicked()); else setPickOpen(true); }} disabled={!ready}
          title={readOnly ? `Switch to v${version} to send` : !picked ? 'Select the agreement first' : ready ? 'Send the contract to every signer via Zoho Sign' : 'Place a signature field for every signing party first'}>
          {!sending && I.send}{sending ? 'Sending…' : 'Send for Signature'}
        </MasterPopupButton>
      </footer>

      {pickOpen && (
        <CtcSignatoryPicker code={p.code} title={p.title || 'Untitled contract'} typeName={p.typeName} parties={pickParties} initial={pickInitial}
          busy={sending} zIndex={(p.zIndex ?? 9080) + 40} onClose={() => { if (!sending) setPickOpen(false); }} onSend={picked => void send(picked)} />
      )}
    </div>,
    document.body,
  );
}
