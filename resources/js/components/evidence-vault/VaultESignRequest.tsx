import { Fragment, Suspense, lazy, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
// @ts-ignore
import PdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';
import api from '../../api';
import { MasterHeaderButton, MasterIcon, MasterPopupButton } from '../master-kit';
import { MkPill, type MkTone } from '../master-kit/MasterCells';
import { useToast } from '../../contexts/ToastContext';
import { saveApiBlob } from '../../utils/downloadFile';
import { formatDmy } from '../../utils/formatDmy';
import CtcSignatoryPicker, { type CtcSignContact, type CtcSignatoryParty } from '../../pages/clm/operations/CtcSignatoryPicker';
import '../../pages/clm/operations/ctcEsign.css';
import '../../pages/clm/document-masters/clm-library.css';
import { VAULT_ICON } from './vaultIcons';
import { remindSignature, saveSignatureFile, type VaultSignFile } from './vaultSignActions';
import type { VaultDocBody, VaultDocParty, VaultDocSource } from './VaultDocEditor';
import VaultDeclineReason from './VaultDeclineReason';

const VaultDocEditor = lazy(() => import('./VaultDocEditor'));

pdfjsLib.GlobalWorkerOptions.workerSrc = PdfjsWorker as unknown as string;

export type VaultESignBox = { x: number; y: number; page: number; width: number; height: number };
export type VaultESignDoc = {
  key: string;
  title: string;
  code?: string;
  kind: 'Trade Documents' | 'Agreements';
  tile: string;
  status: string;
  tone: MkTone;
  generated?: string;
  required?: boolean;
  roles: string[];
  placeholderParties?: VaultDocParty[];
  needsEmail: boolean;
  blocked?: string;
  locked?: 'signed' | 'sent';
  resend?: boolean;
  sigId?: number;
  reminders?: number;
  fileStem?: string;
  preview?: () => Promise<Blob>;
  edit?: { load: () => Promise<VaultDocSource>; render: (body: VaultDocBody) => Promise<Blob> };
  word?: (body?: VaultDocBody) => Promise<Blob>;
};
export type VaultESignEdits = Record<string, VaultDocBody>;
export type VaultESignParty = { name: string; email?: string; kind: string; sourceType: string; sourceId?: string | number };
export type VaultESignSigner = { name: string; email: string };
export type VaultESignRefs = {
  shipment?: string | null;
  shipmentDate?: string | null;
  opportunity?: string | null;
  opportunityDate?: string | null;
  customer?: { name?: string | null; code?: string | null } | null;
  consignee?: { name?: string | null; code?: string | null } | null;
};
export type VaultESignBoxes = Record<string, Record<string, VaultESignBox[]>>;

type Props = {
  vault: string;
  refs: VaultESignRefs;
  docs: VaultESignDoc[];
  parties: Record<string, VaultESignParty>;
  active?: string;
  selected?: string[];
  zIndex?: number;
  onSend: (docs: VaultESignDoc[], signers: Record<string, VaultESignSigner>, boxes: VaultESignBoxes, edits: VaultESignEdits) => Promise<string>;
  onClose: () => void;
  onSent: () => void;
};

type Contact = { name?: string; email?: string; designation?: string; phone?: string; is_primary?: boolean };
type DocVer = { v: number; body: VaultDocBody; at: number; note: string; draft: boolean };

const A4_W = 595;
const DL_MENU_H = 150;
const A4_H = 842;
const SIG_W = 240;
const SIG_H = 55;
const GAP = 8;
const DRAG_MIME = 'application/x-vault-signer';
const KINDS: VaultESignDoc['kind'][] = ['Trade Documents', 'Agreements'];
const TONE_STATE: Partial<Record<MkTone, string>> = { green: 'ok', amber: 'warn', crimson: 'dec', grey: 'dec' };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const stamp = (t: number) => `${formatDmy(t)} ${new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e instanceof Error ? e.message : '');
const dmy = (v?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(v || '') ? formatDmy(v) : (v && v !== '—' ? v : undefined));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const hits = (a: VaultESignBox, b: VaultESignBox) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
const freeSpot = (box: VaultESignBox, others: VaultESignBox[]): { x: number; y: number } => {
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

function BulkCheck({ checked, some, disabled, label, title, onChange }: { checked: boolean; some?: boolean; disabled?: boolean; label: string; title?: string; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!some && !checked; }, [some, checked]);
  return <input ref={ref} type="checkbox" aria-label={label} title={title} checked={checked} disabled={disabled}
    onClick={e => e.stopPropagation()} onChange={e => onChange(e.target.checked)} />;
}

export default function VaultESignRequest(p: Props) {
  const toast = useToast();
  const roleKeys = Object.keys(p.parties);
  const sendable = (d: VaultESignDoc) => !d.blocked;
  const eligible = p.docs.filter(sendable);
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [contactsReady, setContactsReady] = useState(false);
  const [contactLists, setContactLists] = useState<Record<string, Contact[]>>({});
  const [pickOpen, setPickOpen] = useState(false);
  const [docKey, setDocKey] = useState(p.active ?? p.selected?.[0] ?? eligible[0]?.key ?? p.docs[0]?.key ?? '');
  const [bulk, setBulk] = useState<string[]>(() => (p.selected ?? []).filter(k => eligible.some(d => d.key === k)));
  const [allBoxes, setAllBoxes] = useState<VaultESignBoxes>({});
  const [active, setActive] = useState<{ key: string; idx: number } | null>(null);
  const [viewPage, setViewPage] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [loading, setLoading] = useState(true);
  const [pdfReady, setPdfReady] = useState(false);
  const [sending, setSending] = useState(false);
  const [acting, setActing] = useState<'remind' | VaultSignFile | null>(null);
  const [reminded, setReminded] = useState<Record<string, number>>({});
  const [vhOpen, setVhOpen] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [verBusy, setVerBusy] = useState<number | null>(null);
  const [dlMenu, setDlMenu] = useState<{ v: number; top?: number; bottom?: number; right: number } | null>(null);
  const dlRef = useRef<HTMLDivElement | null>(null);
  const dlMenuRef = useRef(false);
  dlMenuRef.current = !!dlMenu;
  const [vers, setVers] = useState<Record<string, DocVer[]>>({});
  const [viewV, setViewV] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<{ key: string; from: number; source: VaultDocSource } | null>(null);
  const [opening, setOpening] = useState(false);
  const srcCache = useRef(new Map<string, VaultDocSource>());
  const editingRef = useRef(false);
  editingRef.current = !!editing || opening;
  const vhRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const vhOpenRef = useRef(false);
  vhOpenRef.current = vhOpen;
  const [wrapW, setWrapW] = useState(0);
  const [dropOn, setDropOn] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<any>(null);
  const renderTaskRef = useRef<any>(null);
  const dragRef = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; init: VaultESignBox; key: string; idx: number } | null>(null);
  const closeRef = useRef(p.onClose);
  const sendingRef = useRef(false);
  sendingRef.current = sending;
  closeRef.current = p.onClose;

  const doc = p.docs.find(d => d.key === docKey) ?? p.docs[0];
  const editable = !!doc && sendable(doc);
  const versOf = (d: VaultESignDoc) => vers[d.key] ?? [];
  const latestOf = (d: VaultESignDoc) => { const l = versOf(d); return l.length ? l[l.length - 1].v : 1; };
  const draftOf = (d: VaultESignDoc) => versOf(d).find(x => x.draft);
  const docVers = doc ? versOf(doc) : [];
  const latestV = doc ? latestOf(doc) : 1;
  const draft = doc ? draftOf(doc) : undefined;
  const shownV = doc ? viewV[doc.key] ?? latestV : 1;
  const shownVer = docVers.find(x => x.v === shownV);
  const old = shownV !== latestV;
  const committed = [1, ...docVers.filter(x => !x.draft).map(x => x.v)];
  const latestCommitted = committed[committed.length - 1];
  const canPlace = editable && !old;
  const canEditDoc = editable && !!doc?.edit;
  const signersOf = (d: VaultESignDoc) => d.roles.filter(r => p.parties[r]).map(r => ({ ...p.parties[r], key: r }));
  const signers = doc ? signersOf(doc) : [];
  const boxes = (doc && allBoxes[doc.key]) ?? {};
  const setBoxes = (fn: (prev: Record<string, VaultESignBox[]>) => Record<string, VaultESignBox[]>) =>
    setAllBoxes(all => ({ ...all, [docKey]: fn(all[docKey] ?? {}) }));

  useEffect(() => {
    let alive = true;
    Promise.all(roleKeys.map(k => {
      const s = p.parties[k];
      if (s.sourceId === undefined || s.sourceId === null) return Promise.resolve([] as Contact[]);
      return api.get('/clm/ctc-contracts/contact-persons', { params: { type: s.sourceType, id: s.sourceId } })
        .then(r => ((r.data?.data ?? []) as Contact[])).catch(() => [] as Contact[]);
    })).then(lists => {
      if (!alive) return;
      const out: Record<string, string> = {};
      const all: Record<string, Contact[]> = {};
      lists.forEach((list, i) => {
        const k = roleKeys[i];
        all[k] = list;
        const pick = list.find(c => c.is_primary && c.email) ?? list.find(c => c.email);
        out[k] = String(pick?.email || p.parties[k].email || '');
      });
      setEmails(out);
      setContactLists(all);
    }).finally(() => { if (alive) setContactsReady(true); });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setViewPage(0); setActive(null); setPageCount(1); setPdfReady(false); setVhOpen(false);
    const load = shownVer && doc?.edit ? () => doc.edit!.render(shownVer.body) : doc?.preview;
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
      .catch(() => { if (alive) toast.error('Preview failed', doc.locked ? `Could not load ${doc.title} from Zoho Sign.` : `Could not render ${doc.title} v${shownV} for signing.`); })
      .finally(() => { if (alive) setLoading(false); });
    return () => {
      alive = false;
      try { renderTaskRef.current?.cancel(); } catch { return; }
      try { pdfDocRef.current?.destroy(); } catch { return; }
      pdfDocRef.current = null;
    };
  }, [docKey, shownV, shownVer?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const canvas = canvasRef.current, wrap = wrapRef.current, pdf = pdfDocRef.current;
    if (!pdfReady || !canvas || !wrap || !pdf) return;
    const cssWidth = wrap.clientWidth || wrapW;
    if (cssWidth <= 0) return;
    let cancelled = false;
    (async () => {
      try {
        const page = await pdf.getPage(Math.min(pdf.numPages, viewPage + 1));
        if (cancelled) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const viewport = page.getViewport({ scale: (cssWidth / page.getViewport({ scale: 1 }).width) * dpr });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        try { renderTaskRef.current?.cancel(); } catch { return; }
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const task = page.render({ canvasContext: ctx, viewport } as any);
        renderTaskRef.current = task;
        await task.promise;
      } catch { return; }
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
      const root = rootRef.current;
      if (e.key !== 'Escape' || !root || editingRef.current) return;
      const above = Array.from(document.querySelectorAll('.mk-pop-ov')).some(o => root.contains(o) || !!(root.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (above) return;
      e.stopPropagation();
      if (dlMenuRef.current) setDlMenu(null);
      else if (vhOpenRef.current) setVhOpen(false);
      else if (!sendingRef.current) closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; window.removeEventListener('keydown', onKey, true); };
  }, []);

  useEffect(() => {
    if (!vhOpen) return;
    const off = (e: MouseEvent) => {
      const t = e.target as Node;
      if (vhRef.current && !vhRef.current.contains(t) && !dlRef.current?.contains(t)) setVhOpen(false);
    };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [vhOpen]);

  useEffect(() => {
    if (!dlMenu) return;
    const close = () => setDlMenu(null);
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [dlMenu]);

  const openDlMenu = (v: number, b: DOMRect) => {
    const right = Math.max(8, window.innerWidth - b.right);
    setDlMenu(m => (m?.v === v ? null : window.innerHeight - b.bottom < DL_MENU_H ? { v, bottom: window.innerHeight - b.top + 6, right } : { v, top: b.bottom + 6, right }));
  };

  const pxPerPt = wrapW > 0 ? wrapW / A4_W : 0;
  const othersOnPage = (all: Record<string, VaultESignBox[]>, page: number, skip?: { key: string; idx: number }) => {
    const out: VaultESignBox[] = [];
    Object.entries(all).forEach(([k, l]) => l.forEach((b, i) => { if (b.page === page && !(skip && skip.key === k && skip.idx === i)) out.push(b); }));
    return out;
  };

  const place = (key: string, at?: { x: number; y: number }) => {
    if (!pdfReady || !canPlace) return;
    setBoxes(prev => {
      const list = (prev[key] ?? []).slice();
      const order = signers.findIndex(s => s.key === key);
      const want: VaultESignBox = at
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
  const patchBox = (key: string, idx: number, patch: Partial<VaultESignBox>) => setBoxes(prev => {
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
  const locate = (key: string, idx: number) => {
    const b = boxes[key]?.[idx]; if (!b) return;
    setViewPage(b.page);
    setActive({ key, idx });
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(`.esr-fld[data-fld="${key}:${idx}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })));
  };

  const placedOn = (d: VaultESignDoc) => d.locked ? signersOf(d).length : signersOf(d).filter(s => (allBoxes[d.key]?.[s.key] ?? []).length).length;
  const noEmail = (d: VaultESignDoc) => (d.needsEmail && contactsReady ? signersOf(d).filter(s => !emails[s.key]) : []);
  const reasonOf = (d: VaultESignDoc) => {
    if (d.blocked) return d.blocked;
    const dv = draftOf(d);
    if (dv) return `v${dv.v} is in review — mark it reviewed first`;
    const miss = noEmail(d);
    if (miss.length) return `No contact email for ${miss.map(s => s.name).join(', ')}`;
    const open = signersOf(d).length - placedOn(d);
    if (open > 0) return `${plural(open, 'signature field')} not placed`;
    return '';
  };
  const targets = bulk.length ? p.docs.filter(d => bulk.includes(d.key)) : (doc && editable ? [doc] : []);
  const readyCount = targets.filter(d => !reasonOf(d)).length;
  const ready = contactsReady && targets.length > 0 && readyCount === targets.length && !(!bulk.length && old);
  const startSend = () => { if (!ready) return; if (pickParties.length) setPickOpen(true); else void send({}); };
  const placedCount = doc ? placedOn(doc) : 0;
  const locked = doc?.locked;
  const remindCount = doc ? (reminded[doc.key] ?? doc.reminders ?? 0) : 0;
  const single = !bulk.length;
  const missingEmail = doc ? noEmail(doc) : [];
  const unplaced = signers.filter(s => !(boxes[s.key] ?? []).length);
  const fieldTotal = signers.reduce((n, s) => n + (boxes[s.key] ?? []).length, 0);
  const allOn = eligible.length > 0 && bulk.length === eligible.length;

  const toggleBulk = (k: string, on: boolean) => setBulk(prev => (on ? [...prev.filter(x => x !== k), k] : prev.filter(x => x !== k)));
  const pickRoles = Array.from(new Set(targets.filter(d => d.needsEmail).flatMap(d => d.roles))).filter(r => p.parties[r]);
  const pickParties: CtcSignatoryParty[] = pickRoles.map(k => {
    const s = p.parties[k];
    const list = (contactLists[k] ?? []).filter(c => c.name || c.email);
    const contacts: CtcSignContact[] = list.length
      ? list.map(c => ({ name: String(c.name || c.email || ''), title: c.designation || 'Authorised Signatory', email: c.email ? String(c.email) : undefined, phone: c.phone ? String(c.phone) : undefined, primary: !!c.is_primary }))
      : (s.email ? [{ name: s.name, title: 'Authorised Signatory', email: s.email, primary: true }] : []);
    return { key: k, name: s.name, role: s.kind, code: s.sourceId !== undefined && s.sourceId !== null ? String(s.sourceId) : undefined, contacts };
  });
  const pickInitial = Object.fromEntries(pickParties.map(pp => { const i = pp.contacts.findIndex(c => c.primary && c.email); return [pp.key, i >= 0 ? i : pp.contacts.findIndex(c => c.email)]; }).filter(([, i]) => (i as number) >= 0));

  const send = async (picked: Record<string, CtcSignContact>) => {
    if (sending || !ready) return;
    setSending(true);
    try {
      const signerMap = Object.fromEntries(roleKeys.map(k => [k, { name: picked[k]?.name || p.parties[k].name, email: String(picked[k]?.email || emails[k] || '') }]));
      const edits: VaultESignEdits = Object.fromEntries(targets.flatMap(d => {
        const last = versOf(d).filter(x => !x.draft).pop();
        return last ? [[d.key, last.body]] : [];
      }));
      const msg = await p.onSend(targets, signerMap, allBoxes, edits);
      toast.success('Sent for signing', msg);
      setPickOpen(false);
      p.onSent();
    } catch (e) {
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e instanceof Error ? e.message : '');
      toast.error('Could not send', m || 'Failed to send for signature.');
    } finally { setSending(false); }
  };

  const act = async (kind: 'remind' | VaultSignFile) => {
    if (!doc?.sigId || acting) return;
    setActing(kind);
    try {
      if (kind === 'remind') {
        const n = await remindSignature(doc.sigId);
        setReminded(m => ({ ...m, [doc.key]: n || remindCount + 1 }));
        toast.success('Reminder sent', `${doc.title} — the signer has been reminded.`);
      } else {
        await saveSignatureFile(doc.sigId, kind, doc.fileStem ?? 'document');
      }
    } catch (e) {
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e instanceof Error ? e.message : '');
      toast.error(kind === 'remind' ? 'Could not send reminder' : kind === 'signed' ? 'Could not download the signed copy' : 'Could not download the certificate', m || 'Please try again.');
    } finally { setActing(null); }
  };

  const downloadVersion = async (v: number, kind: 'pdf' | 'docx' = 'pdf') => {
    const body = docVers.find(x => x.v === v)?.body;
    const word = doc?.word;
    const load = kind === 'docx' ? word && (() => word(body)) : body && doc?.edit ? () => doc.edit!.render(body) : doc?.preview;
    if (!doc || !load || verBusy !== null) return;
    setVerBusy(v);
    try {
      await saveApiBlob(await load(), `${doc.fileStem ?? 'document'}_v${v}.${kind}`, kind);
    } catch (e) {
      toast.error('Download failed', errText(e) || `Could not download ${doc.title} v${v}.`);
    } finally { setVerBusy(null); }
  };

  const showVersion = (v: number) => {
    if (!doc) return;
    setViewV(m => { const n = { ...m }; if (v === latestV) delete n[doc.key]; else n[doc.key] = v; return n; });
    setVhOpen(false);
  };
  const openEdit = async () => {
    if (!doc?.edit || !canEditDoc || opening) return;
    setVhOpen(false);
    setOpening(true);
    try {
      const src = srcCache.current.get(doc.key) ?? await doc.edit.load();
      srcCache.current.set(doc.key, src);
      const b = shownVer?.body;
      setEditing({ key: doc.key, from: shownV, source: b ? { ...src, content: b.content, header: b.header ?? src.header, footer: b.footer ?? src.footer } : src });
    } catch (e) {
      toast.error('Could not open the editor', errText(e) || `Could not load ${doc.title} for editing.`);
    } finally { setOpening(false); }
  };
  const saveEdit = (body: VaultDocBody | null) => {
    const ed = editing;
    if (!ed) return;
    setEditing(null);
    if (!body) { toast.info('No changes', `Nothing was edited — still on v${latestV}.`); return; }
    const full: VaultDocBody = { ...docVers.find(x => x.v === ed.from)?.body, ...body };
    const d = p.docs.find(x => x.key === ed.key);
    const note = ed.from !== latestV ? `Revised from v${ed.from}` : d?.status === 'Declined' ? 'Revised after decline' : 'Edited before sending';
    if (draft) {
      setVers(m => ({ ...m, [ed.key]: (m[ed.key] ?? []).map(x => (x.draft ? { ...x, body: full, at: Date.now(), note } : x)) }));
      toast.success(`v${draft.v} updated`, 'Still in review — mark it reviewed when done.');
    } else {
      const nv = latestV + 1;
      setVers(m => ({ ...m, [ed.key]: [...(m[ed.key] ?? []), { v: nv, body: full, at: Date.now(), note, draft: true }] }));
      toast.success(`Saved as v${nv} · in review`, 'Review it and mark it reviewed — it joins Version History after that.');
    }
    setViewV(m => { const n = { ...m }; delete n[ed.key]; return n; });
  };
  const markReviewed = () => {
    if (!doc || !draft) return;
    setVers(m => ({ ...m, [doc.key]: (m[doc.key] ?? []).map(x => (x.draft ? { ...x, draft: false } : x)) }));
    toast.success(`v${draft.v} reviewed`, 'Added to Version History — ready to send.');
  };
  const verNote = (v: number) => (v === 1 ? 'Initial version' : docVers.find(x => x.v === v)?.note ?? '');

  const need = targets.length - readyCount;
  const hint: ReactNode = !contactsReady ? 'Loading signing contacts…'
    : bulk.length ? <><b>{plural(bulk.length, 'document')} selected</b> for bulk send · {readyCount} ready{need ? <> · <b>{need}</b> need attention (see the cards on the left)</> : ' — all will be sent together'}.</>
    : !doc ? 'No document to send.'
    : locked === 'signed' ? <><b>{doc.title}</b> is signed by all parties — download the signed copy or the certificate of completion.</>
    : locked === 'sent' ? <><b>{doc.title}</b> is awaiting signature{remindCount > 0 && ` · ${plural(remindCount, 'reminder')} sent`} — you can send a reminder.</>
    : !editable ? <><b>{doc.title}</b> {doc.blocked}.</>
    : old ? <>You are viewing <b>v{shownV}</b>, an earlier version — switch to <b>v{latestV}</b> in Version History to send.</>
    : draft ? <><b>v{draft.v}</b> of <b>{doc.title}</b> is in review — mark it reviewed before sending.</>
    : missingEmail.length ? `No contact email for ${missingEmail.map(s => s.name).join(', ')} — add a contact person in the master first`
    : unplaced.length ? <>Place signature fields for <b>{unplaced.map(s => s.name).join(', ')}</b> on <b>{doc.title}</b>.</>
    : <>Ready — <b>{doc.title}</b> will be sent to {signers.map(s => s.name).join(', ')}.</>;

  const card = (icon: ReactNode, label: string, value?: string | null, sub?: string | null) => (
    <div className="esr-hc">
      <span className="esr-hc__ic">{icon}</span>
      <div><small>{label}</small><b title={value || undefined}>{value || '—'}</b>{sub && <em title={sub}>{sub}</em>}</div>
    </div>
  );
  const head = (icon: ReactNode, title: string, sub: string, right?: ReactNode) => (
    <div className="esr-ph"><span className="esr-ph__ic">{icon}</span><div className="esr-ph__t"><b>{title}</b><small title={sub}>{sub}</small></div>{right}</div>
  );
  const docSub = doc ? [doc.title, doc.code, `v${shownV}`].filter(Boolean).join(' · ') : '';
  const fieldsOnDoc = locked ? signers.length : fieldTotal;
  const r = p.refs;

  return createPortal(
    <div ref={rootRef} className="esr" style={p.zIndex ? { zIndex: p.zIndex } : undefined} role="dialog" aria-modal="true" aria-label="e-Signature Request">
      <header className="esr-top">
        <span className="esr-top__ic">{VAULT_ICON.send}</span>
        <div className="esr-top__t"><small>{p.vault} Evidence Vault · Case to Case</small><b>e-Signature Request</b></div>
        <div className="esr-hcs">
          {card(VAULT_ICON.truck, 'Shipment ID', r.shipment, dmy(r.shipmentDate))}
          {card(VAULT_ICON.target, 'Opportunity ID', r.opportunity, dmy(r.opportunityDate))}
          {card(VAULT_ICON.user, 'Customer', r.customer?.name, r.customer?.code)}
          {card(VAULT_ICON.home, 'Consignee', r.consignee?.name, r.consignee?.code)}
          {card(VAULT_ICON.file, 'Document', doc?.title, doc ? [doc.code, `v${shownV}`].filter(Boolean).join(' · ') : undefined)}
          {card(VAULT_ICON.calendar, 'Generated Date', dmy(doc?.generated), doc ? (doc.required === false ? 'Not Necessary' : 'Necessary') : undefined)}
        </div>
        <button type="button" className="esr-x" onClick={p.onClose} disabled={sending} aria-label="Close">{VAULT_ICON.close}</button>
      </header>

      <div className="esr-body" inert={sending}>
        <section className="esr-pn esr-docs">
          {head(VAULT_ICON.folder, 'Documents & Agreements', 'Select a document of this transaction')}
          <div className="esr-pn__b">
            {eligible.length > 0 && (
              <label className="esr-bulk">
                <BulkCheck label="Select every document that can be sent" checked={allOn} some={bulk.length > 0}
                  onChange={on => setBulk(on ? eligible.map(d => d.key) : [])} />
                <span><b>Select for bulk send</b><small>{bulk.length ? `${bulk.length} of ${eligible.length} eligible selected` : `${plural(eligible.length, 'unsent or declined document')} can be sent together`}</small></span>
              </label>
            )}
            {KINDS.map(kind => {
              const list = p.docs.filter(d => d.kind === kind);
              if (!list.length) return null;
              return (
                <Fragment key={kind}>
                  <div className="esr-sec">{kind} <em>{list.length}</em></div>
                  {list.map(d => {
                    const inBulk = bulk.includes(d.key);
                    const why = inBulk ? reasonOf(d) : '';
                    const need = signersOf(d).length;
                    return (
                      <div key={d.key} role="button" tabIndex={0} className={`esr-doc evv-esr-doc${d.locked === 'signed' ? ' is-signed' : ''}${d.key === doc?.key ? ' is-on' : ''}`}
                        onClick={() => setDocKey(d.key)}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDocKey(d.key); } }}>
                        <div className="esr-doc__r1">
                          <BulkCheck label={`Select ${d.title} for bulk send`} checked={inBulk} disabled={!sendable(d)}
                            title={sendable(d) ? (inBulk ? 'Remove from bulk send' : 'Add to bulk send') : `${d.title} ${d.blocked}`}
                            onChange={on => toggleBulk(d.key, on)} />
                          <span className="esr-doc__tile">{d.tile}</span>
                          <div className="esr-doc__t"><b title={d.title}>{d.title}</b>{d.code && <span className="esr-code" title={d.code}>{d.code}</span>}</div>
                        </div>
                        <div className="esr-doc__r2">
                          <MkPill dot tone={d.tone}>{d.status}</MkPill>
                          <span className="esr-chips"><span title={draftOf(d) ? 'Version — in review' : 'Version'}>{VAULT_ICON.history}v{latestOf(d)}</span>{need > 0 && <span title="Signature fields placed">{VAULT_ICON.pen}{placedOn(d)}/{need}</span>}</span>
                        </div>
                        {inBulk && <span className={`evv-esr-bk${why ? ' is-bad' : ''}`}>{why ? VAULT_ICON.warning : VAULT_ICON.tick}{why || 'Ready to send'}</span>}
                      </div>
                    );
                  })}
                </Fragment>
              );
            })}
          </div>
        </section>

        <section className="esr-pn esr-pv">
          {head(VAULT_ICON.file, 'Document Preview', docSub, doc && (
            <div className="esr-pv__acts">
              <span className="esr-pill"><i />v{shownV} · Current</span>
              {draft && shownV === draft.v ? <span className="esr-pill evv-esr-rev"><i />In review</span> : shownV === latestCommitted && <span className="esr-pill is-ok"><i />Latest</span>}
              <div className="esr-vhw" ref={vhRef}>
                <button type="button" className={`esr-vh${vhOpen ? ' is-on' : ''}`} onClick={() => setVhOpen(o => !o)} aria-expanded={vhOpen}>{VAULT_ICON.history}Version History<em>{committed.length}</em></button>
                {vhOpen && (
                  <div className="esr-vhm evv-esr-vhm" role="listbox" aria-label="Version history">
                    <div className="esr-vhm__hd"><span>{VAULT_ICON.history}Version History<em>{committed.length}</em></span><small>Select a version to preview</small></div>
                    <div className="esr-vhm__b">
                      {[...committed].reverse().map(v => {
                        const on = v === shownV;
                        const ver = docVers.find(x => x.v === v);
                        return (
                          <div key={v} role="option" aria-selected={on} tabIndex={0} className={`esr-vi evv-esr-vi${on ? ' is-on' : ''}`} onClick={() => showVersion(v)}
                            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showVersion(v); } }}>
                            <span className="esr-vi__ic">{VAULT_ICON.file}</span>
                            <div className="esr-vi__t">
                              <div className="esr-vi__r1"><b>Version {v}</b>{locked === 'signed' && v === latestCommitted && <span className="esr-pill is-ok"><i />Signed</span>}{v === latestCommitted && <span className="esr-pill is-ok"><i />Latest</span>}{on && <span className="esr-pill"><i />Current</span>}</div>
                              <p title={`${verNote(v)} · ${doc.title}`}>{verNote(v)} · {doc.title}</p>
                              <small>{VAULT_ICON.calendar}<span>{ver ? stamp(ver.at) : dmy(doc.generated) ?? 'Not generated yet'}</span>{on && pdfReady && <><i />{plural(pageCount, 'page')}</>}{on && <><i />{plural(fieldsOnDoc, 'field')}</>}</small>
                            </div>
                            <button type="button" className="esr-vi__dl" title={`Download Version ${v}`} disabled={verBusy !== null || !(ver ? doc.edit : doc.preview)}
                              aria-haspopup="menu" aria-expanded={dlMenu?.v === v} onClick={e => { e.stopPropagation(); openDlMenu(v, e.currentTarget.getBoundingClientRect()); }}>
                              {verBusy === v ? <span className="mk-spin" aria-hidden="true" /> : VAULT_ICON.download}
                            </button>
                            <span className="esr-vi__rd">{on && VAULT_ICON.tick}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              {doc.status === 'Declined' && doc.sigId && (
                <MasterPopupButton onClick={() => setReasonOpen(true)} title="Why the signer declined this document">{VAULT_ICON.reason}Declined Reason</MasterPopupButton>
              )}
              <MasterPopupButton primary busy={opening} disabled={!canEditDoc || opening} onClick={() => void openEdit()}
                title={canEditDoc ? (old ? `Edit v${shownV} to create a new version from it` : 'Edit the document content — saving creates a new version for review') : editable ? `${doc.title} is edited from its own page` : 'Only unsent or declined documents can be edited'}>
                {!opening && MasterIcon.edit(14)}{old ? `Edit v${shownV}` : 'Edit'}
              </MasterPopupButton>
            </div>
          ))}
          <div className="esr-pv__b evv-esr-pvb">
            {locked && <div className="evv-esr-bar">{VAULT_ICON.lock}<span>{locked === 'signed' ? 'Signed document — read-only.' : 'Sent for signature — the document and its signature fields are locked.'}</span></div>}
            {!locked && editable && old && <div className="evv-esr-bar is-old">{VAULT_ICON.history}<span>Viewing <b>v{shownV}</b> ({verNote(shownV)}) — an earlier version. Use <b>Edit v{shownV}</b> to create a new version from it, or switch versions from <b>Version History</b>.</span></div>}
            {!locked && editable && !old && draft && (
              <div className="evv-esr-bar is-rev">{VAULT_ICON.warning}
                <span><b>v{draft.v}</b> is in review{fieldTotal > 0 && <> — check the <b>{plural(fieldTotal, 'signature field')}</b> carried over from v{draft.v - 1}</>}. Further edits update v{draft.v}; mark it reviewed to add it to Version History and enable sending.</span>
                <MasterPopupButton primary onClick={markReviewed}>{MasterIcon.check(13, 3)}Mark as reviewed</MasterPopupButton>
              </div>
            )}
            <div className="esr-pg">
              {pageCount > 1 && <button type="button" onClick={() => setViewPage(v => Math.max(0, v - 1))} disabled={viewPage <= 0} aria-label="Previous page">{VAULT_ICON.prev}</button>}
              <span>Page {viewPage + 1} of {pageCount}</span>
              {pageCount > 1 && <button type="button" onClick={() => setViewPage(v => Math.min(pageCount - 1, v + 1))} disabled={viewPage >= pageCount - 1} aria-label="Next page">{VAULT_ICON.next}</button>}
            </div>
            <div ref={wrapRef} className={`esr-sheet${dropOn ? ' is-drop' : ''}`}
              onDragOver={e => { if (canPlace && e.dataTransfer.types.includes(DRAG_MIME)) { e.preventDefault(); setDropOn(true); } }}
              onDragLeave={() => setDropOn(false)} onDrop={onDrop}
              onPointerDown={e => { if (e.target === e.currentTarget || e.target === canvasRef.current) setActive(null); }}>
              {loading && <div className="esr-sheet__ld"><span className="mk-spin" aria-hidden="true" />Rendering preview…</div>}
              {!loading && !pdfReady && <div className="esr-sheet__ld evv-esr-nopv">{VAULT_ICON.info}{locked ? `Couldn’t load the ${locked === 'signed' ? 'signed' : 'sent'} copy from Zoho Sign` : 'No preview available for this document'}</div>}
              <canvas ref={canvasRef} />
              {pxPerPt > 0 && !old && signers.map((s, si) => (boxes[s.key] ?? []).map((b, bi) => {
                if (b.page !== viewPage) return null;
                const on = active?.key === s.key && active.idx === bi;
                return (
                  <div key={`${s.key}:${bi}`} className={`esr-fld${on ? ' is-on' : ''}`} data-fld={`${s.key}:${bi}`}
                    style={{ left: b.x * pxPerPt, top: b.y * pxPerPt, width: b.width * pxPerPt, height: b.height * pxPerPt }}
                    onPointerDown={e => onDown(e, 'move', s.key, bi)}>
                    <span className="esr-fld__tag">Signer {si + 1}</span>
                    <span className="esr-fld__ic">{VAULT_ICON.pen}</span>
                    <b>{s.name}</b>
                    <small>{s.kind}</small>
                    <button type="button" className="esr-fld__x" onPointerDown={e => e.stopPropagation()} onClick={() => removeBox(s.key, bi)} aria-label="Remove field">{VAULT_ICON.close}</button>
                    <span className="esr-fld__rs" onPointerDown={e => onDown(e, 'resize', s.key, bi)} />
                  </div>
                );
              }))}
            </div>
          </div>
        </section>

        <section className="esr-pn esr-sp">
          {head(VAULT_ICON.pen, 'Signature Placement', 'Place signatory fields on the document')}
          <div className="esr-pn__b">
            <div className="esr-hero">
              <div className="esr-hero__r1">
                <div className="esr-hero__t"><small>Signature Placement</small><b title={doc?.title}>{doc?.title}</b>{doc?.code && <span>{doc.code}</span>}</div>
                <div className={`esr-ring${signers.length && placedCount === signers.length ? ' is-ok' : ''}`} style={{ '--rp': `${Math.round(placedCount / (signers.length || 1) * 100)}%` } as CSSProperties}><b>{placedCount}/{signers.length}</b><small>Placed</small></div>
              </div>
              <div className="esr-hero__g">
                <div><small>Version</small><b>v{shownV} · {draft && shownV === draft.v ? 'In review' : 'Current'}</b></div>
                <div><small>Pages</small><b>{pageCount}</b></div>
                <div><small>Signers</small><b>{signers.length}</b></div>
                <div><small>Status</small><b className={`evv-esr-st is-${(doc && TONE_STATE[doc.tone]) || 'bad'}`}>{doc?.status}</b></div>
              </div>
            </div>

            {doc && !editable && (
              <div className="evv-esr-hint">{locked ? VAULT_ICON.lock : VAULT_ICON.info}<span>{locked ? `This document is ${locked === 'sent' ? 'sent for signature' : 'signed'} — its signature fields are locked.` : <><b>{doc.title}</b> {doc.blocked}.</>}</span></div>
            )}
            {doc && editable && old && (
              <div className="evv-esr-hint">{VAULT_ICON.history}<span>Viewing <b>v{shownV}</b>, an earlier version — switch to <b>v{latestV}</b> to place signature fields.</span></div>
            )}
            {canPlace && (
              <div className="esr-how">
                <div className="esr-how__h">{VAULT_ICON.info}How to place signature fields</div>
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
                    <span className="esr-party__ic">{VAULT_ICON.user}</span>
                    <div className="esr-party__t"><small>{s.kind}{s.sourceId !== undefined && s.sourceId !== null && <span className="esr-code">{String(s.sourceId)}</span>}</small><b title={emails[s.key] || s.name}>{s.name}</b>{missingEmail.some(m => m.key === s.key) && <em className="is-x">No contact email</em>}</div>
                    <span className="esr-pill">Signer {si + 1}/{signers.length}</span>
                  </div>
                  <div className="esr-mf">
                    {list.length ? <>
                      <div className="esr-mf__hd"><span>{VAULT_ICON.pen}{plural(list.length, 'signature field')}</span></div>
                      {list.map((b, bi) => (
                        <div key={bi} className={`esr-mf__row${active?.key === s.key && active.idx === bi ? ' is-on' : ''}`}>
                          <span className="esr-mf__no">{bi + 1}</span>
                          <span className="esr-mf__t"><b>Field {bi + 1}</b><small>Page {b.page + 1} · {Math.round(b.width)}×{Math.round(b.height)}</small></span>
                          <button type="button" className="esr-ib" title="Show on page" onClick={() => locate(s.key, bi)}>{VAULT_ICON.locate}</button>
                          {canPlace && <button type="button" className="esr-ib is-d" title="Remove field" onClick={() => removeBox(s.key, bi)}>{VAULT_ICON.trash}</button>}
                        </div>
                      ))}
                    </> : <div className="esr-mf__none">{VAULT_ICON.info}{canPlace ? 'No signature field placed yet' : editable ? 'Switch to the latest version to place fields' : locked === 'signed' ? 'Signed — the field is on the signed copy' : locked ? 'Field placed and locked in the sent document' : 'Fields can’t be placed on this document'}</div>}
                  </div>
                  {canPlace && (
                    <div className="esr-drag" draggable={pdfReady}
                      onDragStart={e => { e.dataTransfer.setData(DRAG_MIME, s.key); e.dataTransfer.effectAllowed = 'copy'; }}>
                      <span className="esr-drag__g">{VAULT_ICON.grip}</span>
                      <span className="esr-drag__t"><small>{VAULT_ICON.pen}{list.length ? 'Drag another signature field' : 'Drag signature field'}</small><b>{s.name}</b></span>
                      <MasterHeaderButton disabled={!pdfReady} onClick={() => place(s.key)}>{list.length ? 'Add field' : 'Place'}</MasterHeaderButton>
                    </div>
                  )}
                </div>
              );
            })}

            {fieldTotal > 0 && !old && (
              <div className="esr-flist">
                <div className="esr-flist__hd">Placed Fields <em>{fieldTotal}</em></div>
                {signers.flatMap((s, si) => (boxes[s.key] ?? []).map((b, bi) => ({ s, si, b, bi })))
                  .sort((a, c) => a.b.page - c.b.page || a.b.y - c.b.y)
                  .map(({ s, si, b, bi }) => (
                    <button type="button" key={`${s.key}:${bi}`} className="esr-fr" onClick={() => locate(s.key, bi)} title="Show on page">
                      <i>{si + 1}</i><b>{s.name}</b><span>v{shownV} · Page {b.page + 1} · {Math.round(b.width)}×{Math.round(b.height)}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
        </section>
      </div>

      <footer className="esr-ft">
        <span className={`esr-ft__n${ready ? ' evv-esr-ok' : single && missingEmail.length ? ' is-x' : ''}`}><span>{ready ? VAULT_ICON.tick : VAULT_ICON.info}<span>{hint}</span></span></span>
        <MasterPopupButton onClick={p.onClose} disabled={sending || !!acting}>{VAULT_ICON.close}Cancel</MasterPopupButton>
        {single && locked === 'sent' && (
          <MasterPopupButton className="evv-esr-remind" busy={acting === 'remind'} disabled={!doc?.sigId || !!acting} onClick={() => void act('remind')}>
            {acting !== 'remind' && VAULT_ICON.bell}Send Reminder{remindCount > 0 && <span className="evv-esr-rc">{remindCount}</span>}
          </MasterPopupButton>
        )}
        {single && locked === 'signed' ? (<>
          <MasterPopupButton busy={acting === 'certificate'} disabled={!doc?.sigId || !!acting} onClick={() => void act('certificate')}>
            {acting !== 'certificate' && VAULT_ICON.award}Download Certificate
          </MasterPopupButton>
          <MasterPopupButton primary busy={acting === 'signed'} disabled={!doc?.sigId || !!acting} onClick={() => void act('signed')}>
            {acting !== 'signed' && VAULT_ICON.download}Download Signed Copy
          </MasterPopupButton>
        </>) : (
          <MasterPopupButton primary busy={sending} disabled={!ready || !!acting}
            onClick={startSend}
            title={ready ? 'Send via Zoho Sign' : !single ? 'Every selected document must be ready — see the cards on the left' : old ? `Switch to v${latestV} to send` : draft ? `Mark v${draft.v} as reviewed first` : locked === 'sent' ? 'Already sent — use Send Reminder' : doc && !editable ? `${doc.title} ${doc.blocked}` : 'Place a signature field for every signing party first'}>
            {!sending && VAULT_ICON.send}
            {sending ? 'Sending…' : !single ? <>Send Selected<span className="evv-esr-bc">{bulk.length}</span></> : doc?.resend ? 'Resend for Signature' : 'Send for Signature'}
          </MasterPopupButton>
        )}
      </footer>

      {editing && doc && editing.key === doc.key && (
        <Suspense fallback={null}>
          <VaultDocEditor vault={p.vault} title={doc.title} code={doc.code} kind={doc.kind} status={doc.status}
            from={editing.from} latest={editing.from === latestV} savesAs={draft ? draft.v : latestV + 1} updatesDraft={!!draft}
            source={editing.source} parties={doc.placeholderParties} onSave={saveEdit}
            onCancel={dirty => { setEditing(null); if (dirty) toast.info('Edits discarded', 'No new version was created.'); }} />
        </Suspense>
      )}
      {dlMenu && doc && createPortal(
        <div ref={dlRef}>
          <div className="cdl-dl-backdrop" style={{ zIndex: (p.zIndex ?? 9080) + 30 }} onClick={() => setDlMenu(null)} />
          <div className="cdl-dl-menu evv-dl" style={{ top: dlMenu.top, bottom: dlMenu.bottom, right: dlMenu.right, zIndex: (p.zIndex ?? 9080) + 31 }} role="menu">
            <div className="cdl-dl-menu__hd">Download Version {dlMenu.v}{draft && dlMenu.v === draft.v ? ' · in review' : ''}</div>
            <button type="button" role="menuitem" className="cdl-dl-item" onClick={() => { const v = dlMenu.v; setDlMenu(null); void downloadVersion(v); }}>
              <span className="cdl-dl-item__ic is-pdf">{VAULT_ICON.file}</span>
              <span className="cdl-dl-item__t"><b>PDF Document</b><small>Print-ready .pdf · A4</small></span>
            </button>
            <button type="button" role="menuitem" aria-disabled={!doc.word || undefined} className={doc.word ? 'cdl-dl-item' : 'cdl-dl-item is-off'}
              title={doc.word ? undefined : 'Word copy is available only before the document is sent'}
              onClick={() => { const v = dlMenu.v; setDlMenu(null); if (doc.word) void downloadVersion(v, 'docx'); else toast.info('Word copy not available', 'A sent or signed document can be downloaded as PDF only.'); }}>
              <span className="cdl-dl-item__ic is-docx">{VAULT_ICON.file}</span>
              <span className="cdl-dl-item__t"><b>Word Document</b><small>Editable .docx for MS Word</small></span>
            </button>
          </div>
        </div>,
        document.body,
      )}
      {reasonOpen && doc && (
        <VaultDeclineReason name={doc.title} code={doc.code} sigId={doc.sigId ?? null} optional={doc.required === false} agreement={doc.kind === 'Agreements'}
          context={r.shipment || r.opportunity} onClose={() => setReasonOpen(false)} onView={() => setReasonOpen(false)}
          onResend={ready ? () => { setReasonOpen(false); startSend(); } : undefined} />
      )}
      {pickOpen && (
        <CtcSignatoryPicker code={r.opportunity || r.shipment || ''} title={targets.length === 1 ? targets[0].title : `${targets.length} documents`} parties={pickParties} initial={pickInitial}
          busy={sending} zIndex={(p.zIndex ?? 9080) + 40} onClose={() => { if (!sending) setPickOpen(false); }} onSend={picked => void send(picked)} />
      )}
    </div>,
    document.body,
  );
}
