import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
import PdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import HeaderFooterPanel, {
  DEFAULT_HEADER, DEFAULT_FOOTER,
  type HeaderConfig, type FooterConfig,
} from '../../../hrms/doc-templates/HeaderFooterPanel';
import ClmInsertTableModal from '../../../clm/document-masters/ClmInsertTableModal';
import ClmInsertHrModal from '../../../clm/document-masters/ClmInsertHrModal';
import ClmInsertPlaceholderModal from '../../../clm/document-masters/ClmInsertPlaceholderModal';
import ClmClauseInsertPanel from '../../../clm/document-masters/ClmClauseInsertPanel';
import ClmRichTextToolbar from '../../../clm/document-masters/ClmRichTextToolbar';
import Tooltip from '../../../../components/ui/Tooltip';

pdfjsLib.GlobalWorkerOptions.workerSrc = PdfjsWorker as unknown as string;



export type SendForSignatureCustomer = {
  id: string;
  db_id?: number;
  company: string;
  contact?: string;
  email?: string;
};

type TradeDoc = {
  id: number;
  code: string;
  name: string;
  title: string;
  doc_type?: string;
  purpose?: string;
  party?: string;
  content?: string | null;
  header_config?: HeaderConfig | null;
  footer_config?: FooterConfig | null;
};

type Signer = {
  email: string;
  name: string;
  order?: number;
};

export type DocSettings = {
  x: number;
  y: number;
  page: number;
  width: number;
  height: number;
};

export const DEFAULTS: DocSettings = { x: 380, y: 720, page: 0, width: 150, height: 45 };
/* No cap on boxes per signer (BR-04): long docs are initialled on every page and annexure. */
export type SignerRoleKey = 'buyer' | 'consignee' | 'supplier';
export const SIGNER_DEFAULTS: Record<SignerRoleKey, DocSettings> = {
  buyer:     { x:  60, y: 720, page: 0, width: 150, height: 45 },
  consignee: { x: 380, y: 720, page: 0, width: 150, height: 45 },
  supplier:  { x: 220, y: 720, page: 0, width: 150, height: 45 },
};

const ROLE_TO_MARKER_TOKEN: Record<SignerRoleKey, 'customer' | 'consignee' | 'supplier'> = {
  buyer:     'customer',
  consignee: 'consignee',
  supplier:  'supplier',
};

export const A4_W = 595;
export const A4_H = 842;


export type AgreementSendRow = {
  id: number;
  code: string | null;
  title: string;
  agreement_type?: string | null;
  party?: string | null;
  content?: string | null;
  header_config?: HeaderConfig | null;
  footer_config?: FooterConfig | null;
};


export type AgreementSignerRole = 'buyer' | 'consignee' | 'supplier';

export type AgreementSigner = {
  role: AgreementSignerRole;
  name: string;
  email: string | null;
};

export type AgreementContext = {
  leadId: number;

  agreements: AgreementSendRow[];
  /* Active signers, pre-filtered by the agreement's party; one signature box per entry. */
  signers: AgreementSigner[];
};

interface Props {
  open: boolean;
  customer: SendForSignatureCustomer | null;
  onClose: () => void;
  /** Second arg: the signature request just created. */
  onSent?: (sentDocIds: number[], signatureRequestId?: number | null) => void;
  /** Pre-checked trade document ids (launched from the party's Stage 3 tab). */
  preselectedDocIds?: number[];
  /** Party model: sets model_name and which placeholder namespace resolves. Default 'Customer'. */
  modelName?: 'Customer' | 'Consignee' | 'Vendor';
  /** 'agreement' switches from the trade-doc flow to the agreement-send flow. */
  mode?: 'trade-doc' | 'agreement';
  /** Required when mode === 'agreement': the lead + preselected agreements. */
  agreementContext?: AgreementContext | null;
  /** Trade-doc mode: ties the send to this lead so the Sales Matrix can track its status. */
  leadId?: number | null;
  /** Trade-doc mode: resolved signers for a multi-party send; 2+ entries switch to per-role boxes. */
  tradeSigners?: AgreementSigner[] | null;
  /** Single-signer trade-doc mode: allow several signature boxes for the one signer. */
  multiBox?: boolean;
  /** Supplier agreement send: posts agreement_ids instead of trade_doc_ids. */
  sendAsAgreement?: boolean;
  /** Raw-PDF mode: sign a non-CLM PDF (e.g. a PO) via sendUrl, skipping the CLM library. */
  rawPdfContext?: {
    docId: number;       // synthetic doc id (the PO id) used as the settings key
    title: string;       // shown in the header / doc row
    code: string;
    previewUrl: string;  // GET → blob (the PO PDF)
    sendUrl: string;     // POST → the send-for-signature endpoint
    /** Extra documents in the same request; the first doubles as the single doc above. */
    docs?: Array<{ docId: number; title: string; code: string; previewUrl: string }>;
    /** Merged into the POST body — ids, or anything else the endpoint needs. */
    extraPayload?: Record<string, unknown>;
  } | null;
  /** Metadata for preselected agreements (sendAsAgreement), which the library fetch can't resolve. */
  preselectedDocs?: Array<{ id: number; name: string; sub?: string; code?: string }>;
  /** Bundle a PO PDF into the same Zoho request; its coords go under document_settings['po']. */
  bundlePo?: {
    id: number; code: string; name: string; previewUrl: string;
    /** 'legacy' posts purchase_order_id; 'p2p' posts p2p_po_document_id. Both tables share ids. */
    kind?: 'legacy' | 'p2p';
  } | null;
  /** Agreements sent in the same envelope as the trade docs (posted as agreement_ids). */
  mixedAgreements?: Array<{ id: number; name: string; code?: string; sub?: string }>;
  /** Seed size for every box (default 150x45); Zoho won't shrink a signature to fit its field. */
  boxSize?: { width: number; height: number } | null;
}

/* Sentinel doc id for the bundled PO; negative so it never collides with a CLM library id. */
const PO_BUNDLE_ID = -100;

/* Agreement ids share a number space with trade-doc ids, so agreements are keyed in a negative range. */
const AGR_KEY_BASE = 1_000_000;
const agrKey  = (id: number) => -(AGR_KEY_BASE + id);
const isAgrKey = (k: number) => k <= -AGR_KEY_BASE;
const agrIdOf = (k: number) => -k - AGR_KEY_BASE;

export default function SalesCustomerSendForSignatureModal({
  open,
  customer,
  onClose,
  onSent,
  preselectedDocIds,
  modelName = 'Customer',
  mode = 'trade-doc',
  agreementContext = null,
  leadId = null,
  tradeSigners = null,
  multiBox = false,
  sendAsAgreement = false,
  rawPdfContext = null,
  preselectedDocs,
  bundlePo = null,
  boxSize = null,
  mixedAgreements,
}: Props) {
  const isAgreement = mode === 'agreement';
  /* With boxSize, roles stack down the left margin at the larger size. */
  const SEED_ONE: DocSettings = boxSize
    ? { ...DEFAULTS, x: 60, width: boxSize.width, height: boxSize.height }
    : DEFAULTS;
  const SEED_ROLE: Record<SignerRoleKey, DocSettings> = boxSize
    ? {
        buyer:     { x: 60, y: 720, page: 0, width: boxSize.width, height: boxSize.height },
        consignee: { x: 60, y: 720 - (boxSize.height + 20),     page: 0, width: boxSize.width, height: boxSize.height },
        supplier:  { x: 60, y: 720 - (boxSize.height + 20) * 2, page: 0, width: boxSize.width, height: boxSize.height },
      }
    : SIGNER_DEFAULTS;
  // Raw-PDF (non-CLM) mode — e.g. sending a Purchase Order PDF for signature.
  const isRaw = !!rawPdfContext;
  const toast = useToast();

  /* roleMode: per-role signature boxes, for every agreement and multi-party trade-doc send. */
  const roleSigners: AgreementSigner[] = isAgreement
    ? (agreementContext?.signers ?? [])
    : (tradeSigners ?? []);
  const roleMode = roleSigners.length > 0;

  const [step, setStep] = useState<1 | 2>(1);
  const [docs, setDocs] = useState<TradeDoc[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [signers, setSigners] = useState<Signer[]>([]);
  const [isSequential, setIsSequential] = useState(false);
  const [expiryDays, setExpiryDays] = useState(30);
  const [notes, setNotes] = useState('Please review and sign these documents.');

  const [settings, setSettings] = useState<Record<number, DocSettings>>({});
  /* multiBox mode: the active doc's box list + the box the drag/panel controls. */
  const [multiBoxes, setMultiBoxes] = useState<Record<number, DocSettings[]>>({});
  const [activeBoxIdx, setActiveBoxIdx] = useState(0);
  /* Per-doc, per-role coords for role mode; trade-doc mode uses the flat settings map. */
  const [signerSettings, setSignerSettings] =
    useState<Record<number, Partial<Record<SignerRoleKey, DocSettings>>>>({});
  /* Extra (2nd+) boxes per role; each role's first box stays in signerSettings. */
  const [roleExtraBoxes, setRoleExtraBoxes] =
    useState<Record<number, Partial<Record<SignerRoleKey, DocSettings[]>>>>({});
  /* 0 = the role's primary box in `signerSettings`; n = roleExtraBoxes[n - 1]. */
  const [activeRoleBoxIdx, setActiveRoleBoxIdx] = useState(0);
  const [activeSignerRole, setActiveSignerRole] = useState<SignerRoleKey | null>(null);
  const [activeDocId, setActiveDocId] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  /* True once the active doc's PDF is loaded into pdf.js and ready to paint. */
  const [pdfRenderReady, setPdfRenderReady] = useState(false);
  /* Page count of the active doc's preview PDF. */
  const [pageCount, setPageCount] = useState<number>(1);
  /* Doc the page count belongs to. The count arrives after activeDocId switches,
   * so nothing is clamped until they match. */
  const [pageCountFor, setPageCountFor] = useState<number | null>(null);
  /* Page shown on the canvas, separate from the active box's page: paging must not move boxes. */
  const [viewPage, setViewPage] = useState(0);

  const [sending, setSending] = useState(false);

  /* Per-doc header / footer / body overrides, sent with /preview and /send without saving the row. */
  const [headerOverrides, setHeaderOverrides] = useState<Record<number, HeaderConfig>>({});
  const [footerOverrides, setFooterOverrides] = useState<Record<number, FooterConfig>>({});
  const [contentOverrides, setContentOverrides] = useState<Record<number, string>>({});

  /* Debounced overrides for the preview: each preview is a full server PDF render (slow on big docs). */
  const [previewOverrides, setPreviewOverrides] = useState({
    header: headerOverrides, footer: footerOverrides, content: contentOverrides,
  });
  useEffect(() => {
    const t = setTimeout(
      () => setPreviewOverrides({ header: headerOverrides, footer: footerOverrides, content: contentOverrides }),
      600,
    );
    return () => clearTimeout(t);
  }, [headerOverrides, footerOverrides, contentOverrides]);

  /* When true the Signature Position pane swaps for the HeaderFooterPanel editor. */
  const [editingShell, setEditingShell] = useState(false);
  const [pendingHeader, setPendingHeader] = useState<HeaderConfig>(DEFAULT_HEADER);
  const [pendingFooter, setPendingFooter] = useState<FooterConfig>(DEFAULT_FOOTER);

  /* Insert Table / HR / Placeholder modals; the caret is stashed before opening. */
  const [tablePickerOpen, setTablePickerOpen]       = useState(false);
  const [hrPickerOpen, setHrPickerOpen]             = useState(false);
  const [placeholderPickerOpen, setPlaceholderPickerOpen] = useState(false);
  const [clausePickerOpen, setClausePickerOpen] = useState(false);
  const contentEditorRef = useRef<HTMLDivElement | null>(null);
  const contentLastRangeRef = useRef<Range | null>(null);
  const stashContentSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && contentEditorRef.current?.contains(sel.anchorNode)) {
      contentLastRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
    // Keep the last in-editor caret when focus moves to a modal.
  };

  /* Stash the caret on every in-editor selectionchange so toolbar inserts land where the user typed. */
  useEffect(() => {
    if (!editingShell) return;
    const onSel = () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && contentEditorRef.current?.contains(sel.anchorNode)) {
        contentLastRangeRef.current = sel.getRangeAt(0).cloneRange();
      }
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, [editingShell]);

  /* Seed the editor imperatively; re-seeding from state would wipe the caret on every keystroke. */
  useEffect(() => {
    if (!editingShell || !activeDocId) return;
    const editor = contentEditorRef.current;
    if (!editor) return;
    const seed = contentOverrides[activeDocId] ?? (docs.find(d => d.id === activeDocId)?.content ?? '');
    editor.innerHTML = seed ?? '';
    contentLastRangeRef.current = null;
  /* Keyed on the doc's content (arrives after the list), not overrides, so it never re-seeds mid-edit. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingShell, activeDocId, docs.find(d => d.id === activeDocId)?.content]);

  /* The list is fetched without bodies; fetch this doc's body when its editor first opens. */
  const [bodyFetched, setBodyFetched] = useState<Record<number, true>>({});
  useEffect(() => {
    if (!editingShell || !activeDocId) return;
    if (contentOverrides[activeDocId] !== undefined) return;   // already edited
    if (bodyFetched[activeDocId]) return;                       // already tried
    const doc = docs.find(d => d.id === activeDocId);
    if (!doc || doc.content != null) return;                    // already have it
    let cancelled = false;
    api.get(`/clm/trade-doc-library/${activeDocId}`)
      .then(r => {
        if (cancelled) return;
        const full = r.data?.data;
        setDocs(prev => prev.map(d => d.id === activeDocId ? {
          ...d,
          content:       full?.content       ?? '',
          header_config: full?.header_config ?? d.header_config,
          footer_config: full?.footer_config ?? d.footer_config,
        } : d));
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setBodyFetched(prev => ({ ...prev, [activeDocId]: true })); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingShell, activeDocId, docs, contentOverrides, bodyFetched]);

  /* Insert HTML at the stashed caret and push the editor's HTML into contentOverrides. */
  const insertIntoBody = (html: string, mode: 'html' | 'text' = 'html') => {
    if (!activeDocId) return;
    const editor = contentEditorRef.current;
    if (editor) {
      editor.focus();
      const stash = contentLastRangeRef.current;
      const stashValid = stash && editor.contains(stash.startContainer);
      const sel = window.getSelection();
      if (stashValid && sel) {
        // Restore the last caret; focus() alone would insert at the top.
        sel.removeAllRanges();
        sel.addRange(stash);
      } else if (sel) {
        // No caret yet: insert at the end of the content.
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      document.execCommand(mode === 'text' ? 'insertText' : 'insertHTML', false, html);
      // Re-stash so further inserts chain after this one.
      const newSel = window.getSelection();
      if (newSel && newSel.rangeCount > 0 && editor.contains(newSel.anchorNode)) {
        contentLastRangeRef.current = newSel.getRangeAt(0).cloneRange();
      }
      setContentOverrides(prev => ({ ...prev, [activeDocId]: editor.innerHTML }));
    } else {
      // Editor not mounted yet: append to the override / saved content.
      setContentOverrides(prev => {
        const seed = prev[activeDocId] ?? (docs.find(d => d.id === activeDocId)?.content ?? '');
        return { ...prev, [activeDocId]: (seed ?? '') + html };
      });
    }
  };
  const syncBodyFromEditor = () => {
    if (!activeDocId) return;
    const editor = contentEditorRef.current;
    if (!editor) return;
    setContentOverrides(prev => ({ ...prev, [activeDocId]: editor.innerHTML }));
  };

  /* Reset on open. Keyed on customer.db_id: the parent recreates the customer object each render. */
  // Lock both <body> and <html>; either can own the viewport scroll.
  useEffect(() => {
    if (!open) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (isRaw && rawPdfContext) {
      // Raw-PDF mode: one synthetic doc and one signer; no picker.
      const list = rawPdfContext.docs?.length
        ? rawPdfContext.docs
        : [{ docId: rawPdfContext.docId, code: rawPdfContext.code, title: rawPdfContext.title, previewUrl: rawPdfContext.previewUrl }];
      setStep(2);
      setDocs(list.map((d) => ({ id: d.docId, code: d.code, name: d.title, title: d.title })));
      setDocsLoading(false);
      setSelectedIds(list.map((d) => d.docId));
      setSigners(customer
        ? [{ name: (customer.contact || customer.company || '').trim() || 'Signer 1', email: (customer.email || '').trim(), order: 1 }]
        : [{ name: '', email: '', order: 1 }]);
      setIsSequential(false);
      setExpiryDays(30);
      setNotes('Please review and sign this purchase order.');
      setSettings({}); setMultiBoxes({}); setActiveBoxIdx(0);
      setRoleExtraBoxes({}); setActiveRoleBoxIdx(0);
      setSignerSettings({});
      setActiveSignerRole(null);
      setActiveDocId(list[0].docId);
      setPreviewUrl(null);
      userOverrodeRef.current.clear();
      setHeaderOverrides({});
      setFooterOverrides({});
      setContentOverrides({});
      setEditingShell(false);
      return;
    }
    if (isAgreement) {
      // Agreement mode: agreements are preselected and signers are resolved server-side.
      const ctx = agreementContext;
      const ids = (ctx?.agreements ?? []).map(a => a.id).slice(0, 10);
      const ctxSigners = ctx?.signers ?? [];
      setStep(2);
      setSelectedIds(ids);
      const displaySigners: Signer[] = ctxSigners.length > 0
        ? ctxSigners.map((s, i) => ({ name: s.name, email: s.email ?? '', order: i + 1 }))
        : [{ name: '', email: '', order: 1 }];
      setSigners(displaySigners);
      setIsSequential(false);
      setExpiryDays(30);
      setNotes('Please review and sign these agreements.');
      setSettings({}); setMultiBoxes({}); setActiveBoxIdx(0);
      setRoleExtraBoxes({}); setActiveRoleBoxIdx(0);
      // Seed non-overlapping per-role boxes.
      const seededSignerSettings: Record<number, Partial<Record<SignerRoleKey, DocSettings>>> = {};
      ids.forEach(id => {
        const perRole: Partial<Record<SignerRoleKey, DocSettings>> = {};
        ctxSigners.forEach(s => { perRole[s.role] = { ...SEED_ROLE[s.role] }; });
        seededSignerSettings[id] = perRole;
      });
      setSignerSettings(seededSignerSettings);
      setActiveSignerRole(ctxSigners[0]?.role ?? null);
      setActiveDocId(ids[0] ?? null);
      setPreviewUrl(null);
      userOverrodeRef.current.clear();
      setHeaderOverrides({});
      setFooterOverrides({});
      setContentOverrides({});
      setEditingShell(false);
      return;
    }
    const hasPreselected = Array.isArray(preselectedDocIds) && preselectedDocIds.length > 0;
    const tradeRoleSigners = tradeSigners ?? [];
    const isTradeRoleMode  = tradeRoleSigners.length > 0;
    setStep(hasPreselected || (mixedAgreements?.length ?? 0) > 0 ? 2 : 1);
    const initialIds = [
      ...(hasPreselected ? preselectedDocIds!.slice(0, 10) : []),
      // Agreements riding in the same envelope, under their namespaced keys.
      ...((mixedAgreements ?? []).slice(0, 10).map(a => agrKey(a.id))),
    ];
    // Append the bundled PO (sentinel id) so it appears in the rail + is sent.
    setSelectedIds(bundlePo ? [...initialIds, PO_BUNDLE_ID] : initialIds);
    setSigners(isTradeRoleMode
      ? tradeRoleSigners.map((s, i) => ({ name: s.name, email: s.email ?? '', order: i + 1 }))
      : (customer
          ? [{ name: (customer.contact || customer.company || '').trim() || 'Signer 1', email: (customer.email || '').trim(), order: 1 }]
          : [{ name: '', email: '', order: 1 }]),
    );
    setIsSequential(false);
    setExpiryDays(30);
    setNotes('Please review and sign these documents.');
    setSettings({}); setMultiBoxes({}); setActiveBoxIdx(0);
    setRoleExtraBoxes({}); setActiveRoleBoxIdx(0);
    if (isTradeRoleMode) {
      const seeded: Record<number, Partial<Record<SignerRoleKey, DocSettings>>> = {};
      initialIds.forEach(id => {
        const perRole: Partial<Record<SignerRoleKey, DocSettings>> = {};
        tradeRoleSigners.forEach(s => { perRole[s.role] = { ...SEED_ROLE[s.role] }; });
        seeded[id] = perRole;
      });
      setSignerSettings(seeded);
      setActiveSignerRole(tradeRoleSigners[0]?.role ?? null);
    } else {
      setSignerSettings({});
      setActiveSignerRole(null);
    }
    setActiveDocId(null);
    setPreviewUrl(null);
    userOverrodeRef.current.clear();
    setHeaderOverrides({});
    setFooterOverrides({});
    setContentOverrides({});
    setEditingShell(false);
  // Read at open time only; db_id identifies a different customer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, customer?.db_id, isAgreement, agreementContext?.leadId]);

  /* Fetch the doc library on open, filtered to drafts applicable to this party type. */
  const partyFilter = modelName === 'Customer' ? 'buyer' : modelName === 'Consignee' ? 'consignee' : 'supplier';
  const partyToken: 'customer' | 'consignee' | 'supplier' =
    modelName === 'Customer' ? 'customer' : modelName === 'Consignee' ? 'consignee' : 'supplier';

  useEffect(() => {
    if (!open) return;
    if (isRaw) return;   // raw-PDF mode: `docs` is the single synthetic row set on open — no CLM fetch
    // Supplier agreement send: the library fetch can't resolve agreement ids, so use the caller's rows.
    if (sendAsAgreement && preselectedDocs && preselectedDocs.length) {
      setDocs(preselectedDocs.map(d => ({
        id:    d.id,
        code:  d.code ?? `A-${d.id}`,
        name:  d.name,
        title: d.name,
        purpose: d.sub ?? undefined,
      })));
      setDocsLoading(false);
      return;
    }
    if (isAgreement) {
      const adapted: TradeDoc[] = (agreementContext?.agreements ?? []).map(a => ({
        id:    a.id,
        code:  a.code ?? `A-${a.id}`,
        name:  a.title,
        title: a.title,
        doc_type: a.agreement_type ?? undefined,
        purpose:  a.party ?? undefined,
        content:       a.content       ?? null,
        header_config: a.header_config ?? null,
        footer_config: a.footer_config ?? null,
      }));
      setDocs(adapted);
      setDocsLoading(false);
      return;
    }
    setDocsLoading(true);
    /* view=list omits bodies (MBs per request); a body is fetched on demand when its editor opens. */
    api.get(`/clm/trade-doc-library/for-party/${partyFilter}`, { params: { view: 'list' } })
      .then(r => setDocs(Array.isArray(r.data?.data) ? r.data.data : []))
      .catch(() => setDocs([]))
      .finally(() => setDocsLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, partyFilter, isAgreement, isRaw, sendAsAgreement, agreementContext?.leadId]);

  /* ── Escape closes the modal whenever we're not mid-send. */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sending) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, sending, onClose]);

  /* Seed default placements on selection change so step 2 always has coords. */
  useEffect(() => {
    setSettings(prev => {
      const next: Record<number, DocSettings> = { ...prev };
      selectedIds.forEach(id => { if (!next[id]) next[id] = { ...SEED_ONE }; });
      Object.keys(next).forEach(k => {
        const n = Number(k);
        if (!selectedIds.includes(n)) delete next[n];
      });
      return next;
    });
    if (selectedIds.length === 0) setActiveDocId(null);
    else if (!activeDocId || !selectedIds.includes(activeDocId)) setActiveDocId(selectedIds[0]);
  }, [selectedIds, activeDocId]);

  // Fetched CLM docs plus synthetic rows for a bundled PO and same-envelope agreements.
  const allDocs = useMemo<TradeDoc[]>(
    () => {
      const rows = [...docs];
      for (const a of mixedAgreements ?? []) {
        rows.push({ id: agrKey(a.id), code: a.code ?? `A-${a.id}`, name: a.name, title: a.name, purpose: a.sub ?? undefined });
      }
      if (bundlePo) rows.push({ id: PO_BUNDLE_ID, code: bundlePo.code, name: bundlePo.name, title: bundlePo.name });
      return rows;
    },
    [docs, bundlePo, mixedAgreements],
  );
  const selectedDocs = useMemo(() => selectedIds.map(id => allDocs.find(d => d.id === id)).filter(Boolean) as TradeDoc[], [selectedIds, allDocs]);

  /* Keys ("docId" or "docId:role") whose boxes the user placed; detection won't snap them back. */
  const userOverrodeRef = useRef<Set<string>>(new Set());

  /* Re-render the preview on active-doc change, then seed boxes from the signature markers in the PDF. */
  useEffect(() => {
    if (step !== 2 || !activeDocId) return;
    if (isAgreement && !agreementContext?.leadId) return;
    // bundlePo goes null before the sentinel clears on close; bail instead of reading a null previewUrl.
    if (activeDocId === PO_BUNDLE_ID && !bundlePo) return;
    if (!isAgreement && !isRaw && activeDocId !== PO_BUNDLE_ID && !customer?.db_id) return;
    /* Namespaced agreement rows preview via agreement_id on the shared endpoint. */
    const previewAgrId = isAgrKey(activeDocId) ? agrIdOf(activeDocId) : null;
    const docId = activeDocId;
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewUrl(null);
    setPdfRenderReady(false);
    setPageCountFor(null);        // the count on hand belongs to the last document
    // Per-doc overrides; the backend layers them over the saved config.
    const headerOverride = previewOverrides.header[docId];
    const footerOverride = previewOverrides.footer[docId];
    const contentOverride = previewOverrides.content[docId];
    const previewRequest = (activeDocId === PO_BUNDLE_ID && bundlePo)
      ? api.get(bundlePo.previewUrl, { responseType: 'blob' })
      : isRaw
      ? api.get(
          (rawPdfContext!.docs ?? []).find((d) => d.docId === docId)?.previewUrl ?? rawPdfContext!.previewUrl,
          { responseType: 'blob' },
        )
      : isAgreement
      ? api.post('/clm/signature-requests/agreement-preview',
          {
            agreement_id: docId,
            lead_id: agreementContext!.leadId,
            ...(headerOverride  ? { header_config_override:  headerOverride  } : {}),
            ...(footerOverride  ? { footer_config_override:  footerOverride  } : {}),
            ...(contentOverride !== undefined ? { content_override: contentOverride } : {}),
          },
          { responseType: 'blob' },
        )
      : api.post('/clm/signature-requests/preview',
          {
            ...(previewAgrId !== null
              ? { agreement_id: previewAgrId }
              : sendAsAgreement ? { agreement_id: docId } : { trade_doc_id: docId }),
            party_id: customer!.db_id,
            model_name: modelName,
            ...(leadId ? { lead_id: leadId } : {}),
            ...(headerOverride  ? { header_config_override:  headerOverride  } : {}),
            ...(footerOverride  ? { footer_config_override:  footerOverride  } : {}),
            ...(contentOverride !== undefined ? { content_override: contentOverride } : {}),
          },
          { responseType: 'blob' },
        );
    previewRequest
      .then(async r => {
        if (cancelled) return;
        const blob = r.data as Blob;
        const url = URL.createObjectURL(blob);
        setPreviewUrl(url);

        // Load into pdf.js for page-by-page canvas painting (detection does its own load).
        try {
          const renderDoc = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
          if (cancelled) { renderDoc.destroy(); return; }
          try { pdfDocRef.current?.destroy(); } catch { /* ignore */ }
          pdfDocRef.current = renderDoc;
          setPageCount(Math.max(1, renderDoc.numPages));
          setPageCountFor(docId);
          setPdfRenderReady(true);
        } catch { /* keep any previous doc; the user can still drag the box */ }

        try {
          if (roleMode) {
            // Per-role: seed each found role marker, skipping roles the user already placed.
            const ctxSigners = roleSigners;
            const roles = ctxSigners.map(s => s.role);
            const parties = roles.map(role => ROLE_TO_MARKER_TOKEN[role]);
            const uniqueParties = Array.from(new Set(parties));
            const detected = await detectSignatureMarkers(blob, uniqueParties, (n) => {
              if (!cancelled) { setPageCount(Math.max(1, n)); setPageCountFor(docId); }
            });
            if (cancelled) return;
            setSignerSettings(prev => {
              const docSlice = { ...(prev[docId] ?? {}) };
              let changed = false;
              for (const role of roles) {
                const overrideKey = `${docId}:${role}`;
                if (userOverrodeRef.current.has(overrideKey)) continue;
                const partyToken = ROLE_TO_MARKER_TOKEN[role];
                const found = detected[partyToken];
                if (!found) continue;
                const roleSeed = SEED_ROLE[role] ?? SEED_ONE;
                docSlice[role] = { ...roleSeed, ...(docSlice[role] ?? {}), ...found };
                changed = true;
              }
              if (!changed) return prev;
              return { ...prev, [docId]: docSlice };
            });
          } else {
            // Single signer: write to the flat settings map, keyed by docId.
            if (userOverrodeRef.current.has(String(docId))) return;
            const detected = await detectSignatureMarkers(blob, [partyToken], (n) => {
              if (!cancelled) { setPageCount(Math.max(1, n)); setPageCountFor(docId); }
            });
            const found = detected[partyToken];
            if (cancelled || !found) return;
            setSettings(prev => ({
              ...prev,
              [docId]: { ...SEED_ONE, ...prev[docId], ...found },
            }));
            /* multiBox reads coords from multiBoxes, so mirror the detected position onto box 1. */
            setMultiBoxes(prev => {
              const arr = prev[docId];
              if (!arr || !arr.length) return prev;
              const next = arr.slice();
              next[0] = { ...SEED_ONE, ...next[0], ...found };
              return { ...prev, [docId]: next };
            });
          }
        } catch {
          // Detection failed: keep the defaults; the user can still drag.
        }
      })
      /* The response is a Blob, so read the server's JSON error message out of it. */
      .catch(async (e: any) => {
        if (cancelled) return;
        let msg = 'Could not render the document. Check the draft content.';
        try {
          const blob = e?.response?.data;
          if (blob instanceof Blob) { const json = JSON.parse(await blob.text()); if (json?.message) msg = json.message; }
          else if (typeof e?.response?.data?.message === 'string') msg = e.response.data.message;
        } catch { /* keep the default */ }
        if (!cancelled) toast.error('Preview failed', msg);
      })
      .finally(() => { if (!cancelled) setPreviewLoading(false); });

    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, activeDocId, customer?.db_id, leadId, agreementContext?.leadId, isAgreement, isRaw, rawPdfContext?.previewUrl, bundlePo?.previewUrl, previewOverrides]);

  /* ── Release blob URLs we created so we don't leak memory. */
  useEffect(() => {
    return () => { if (previewUrl) URL.revokeObjectURL(previewUrl); };
  }, [previewUrl]);

  const toggleDoc = (id: number) => {
    setSelectedIds(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id);
      if (prev.length >= 10) {
        toast.error('Limit reached', 'You can send at most 10 documents per request.');
        return prev;
      }
      return [...prev, id];
    });
  };

  const addSigner = () => {
    if (signers.length >= 5) {
      toast.error('Limit reached', 'You can configure at most 5 signers.');
      return;
    }
    setSigners(prev => [...prev, { name: '', email: '', order: prev.length + 1 }]);
  };

  const updateSigner = (idx: number, patch: Partial<Signer>) => {
    setSigners(prev => prev.map((s, i) => i === idx ? { ...s, ...patch } : s));
  };

  const removeSigner = (idx: number) => {
    setSigners(prev => prev.filter((_, i) => i !== idx).map((s, i) => ({ ...s, order: i + 1 })));
  };

  /* ── Validate step 1 → can proceed to step 2 */
  const step1Valid = selectedIds.length >= 1
    && signers.length >= 1
    && signers.every(s => s.name.trim() && /\S+@\S+\.\S+/.test(s.email.trim()));

  /* ── Send. */
  const send = async () => {
    if (isRaw && rawPdfContext) {
      // Raw-PDF send: POST every signer and box to the caller's endpoint.
      const cleaned = signers
        .map((x) => ({ ...x, name: x.name.trim(), email: x.email.trim() }))
        .filter((x) => x.name && /\S+@\S+\.\S+/.test(x.email));
      if (!cleaned.length) {
        toast.error('Signer required', 'Enter a name and a valid email for the signer.');
        return;
      }
      const ids = selectedIds.length ? selectedIds : [rawPdfContext.docId];
      setSending(true);
      try {
        const docSettings: Record<number, DocSettings & { boxes?: DocSettings[] }> = {};
        /* Read boxes from activeSettings: with multiBox on, drags land in multiBoxes, not settings. */
        ids.forEach((id) => {
          const boxes = multiBox ? (multiBoxes[id] ?? seedBoxes(id)) : [];
          const primary = multiBox ? (boxes[0] ?? { ...SEED_ONE }) : (settings[id] ?? { ...SEED_ONE });
          docSettings[id] = boxes.length > 1 ? { ...primary, boxes } : primary;
        });
        const r = await api.post(rawPdfContext.sendUrl, {
          ...(rawPdfContext.extraPayload ?? {}),
          signers: cleaned.map((x, i) => ({ name: x.name, email: x.email, role: `signer${i + 1}`, order: x.order ?? i + 1 })),
          is_sequential: isSequential,
          expiry_days: expiryDays,
          notes: notes.trim(),
          document_settings: docSettings,
        });
        toast.success('Sent for signature', r.data?.message ?? 'Sent for signature via Zoho Sign.');
        onSent?.(ids);
        onClose();
      } catch (e: any) {
        const msg = e?.response?.data?.message
          || (e?.response?.data?.errors && Object.values(e.response.data.errors).flat().join(' · '))
          || 'Failed to send for signature.';
        toast.error('Send failed', msg);
      } finally {
        setSending(false);
      }
      return;
    }
    if (isAgreement) {
      if (!agreementContext?.leadId || selectedIds.length === 0) {
        toast.error('Missing context', 'Lead or agreement selection is missing.');
        return;
      }
      setSending(true);
      try {
        /* Per-role document_settings: { [agreementId]: { buyer: {...}, consignee: {...} } }. */
        const documentSettings: Record<number, Record<string, DocSettings>> = {};
        selectedIds.forEach(id => {
          const filled: Record<string, DocSettings> = {};
          (agreementContext.signers ?? []).forEach(s => {
            /* Use the role's full box list, the same helper the picker and overlay use. */
            const list    = roleBoxList(id, s.role);
            const primary = list[0] ?? { ...(SIGNER_DEFAULTS[s.role] ?? DEFAULTS) };
            /* boxes only when the role signs in more than one place. */
            filled[s.role] = list.length > 1
              ? ({ ...primary, boxes: list } as DocSettings)
              : primary;
          });
          documentSettings[id] = filled;
        });
        const r = await api.post('/clm/signature-requests/agreement-send', {
          agreement_ids:     selectedIds,
          lead_id:           agreementContext.leadId,
          is_sequential:     isSequential,
          expiry_days:       expiryDays,
          notes:             notes.trim(),
          document_settings: documentSettings,
          ...(Object.keys(headerOverrides).length  ? { header_config_overrides:  headerOverrides  } : {}),
          ...(Object.keys(footerOverrides).length  ? { footer_config_overrides:  footerOverrides  } : {}),
          ...(Object.keys(contentOverrides).length ? { content_overrides:        contentOverrides } : {}),
        });
        toast.success('Sent for signature', r.data?.message ?? `${selectedIds.length} agreement(s) sent.`);
        onSent?.(selectedIds.slice(), r.data?.data?.signature_request_id ?? null);
        onClose();
      } catch (e: any) {
        const msg = e?.response?.data?.message
          || (e?.response?.data?.errors && Object.values(e.response.data.errors).flat().join(' · '))
          || 'Failed to send the agreement(s).';
        toast.error('Send failed', msg);
      } finally {
        setSending(false);
      }
      return;
    }
    if (!customer?.db_id) {
      toast.error('Missing customer', 'This customer is not saved yet.');
      return;
    }
    setSending(true);
    try {
      /* Role mode: one signer per role with per-role document_settings; otherwise flat. */
      let payloadSigners: Array<{ name: string; email: string; order: number; role?: SignerRoleKey }>;
      let documentSettings: Record<number, DocSettings | Record<string, DocSettings>>;
      if (roleMode) {
        payloadSigners = roleSigners.map((s, i) => ({
          name:  s.name.trim(),
          email: (s.email ?? '').trim(),
          order: i + 1,
          role:  s.role,
        }));
        const perRole: Record<number, Record<string, DocSettings>> = {};
        selectedIds.forEach(id => {
          const filled: Record<string, DocSettings> = {};
          roleSigners.forEach(s => {
            /* Same helper as the picker and overlay, so what is sent matches the screen. */
            const list    = roleBoxList(id, s.role);
            const primary = list[0] ?? { ...(SIGNER_DEFAULTS[s.role] ?? DEFAULTS) };
            const extras  = list.slice(1);
            /* boxes only when the role signs in several places; Zoho gets one Signature field per entry. */
            filled[s.role] = extras.length
              ? ({ ...primary, boxes: [primary, ...extras] } as DocSettings)
              : primary;
          });
          perRole[id] = filled;
        });
        documentSettings = perRole;
      } else if (multiBox) {
        payloadSigners = signers.map((s, i) => ({ ...s, name: s.name.trim(), email: s.email.trim(), order: s.order ?? i + 1 }));
        // Several boxes per doc: document_settings[docId].boxes, one signature field each.
        const ms: Record<number, DocSettings & { boxes: DocSettings[] }> = {};
        selectedIds.forEach(id => {
          const arr = multiBoxes[id] ?? [settings[id] ?? { ...DEFAULTS }];
          ms[id] = { ...(arr[0] ?? DEFAULTS), boxes: arr };
        });
        documentSettings = ms as unknown as typeof documentSettings;
      } else {
        payloadSigners = signers.map((s, i) => ({ ...s, name: s.name.trim(), email: s.email.trim(), order: s.order ?? i + 1 }));
        documentSettings = settings;
      }
      // The bundled PO posts as purchase_order_id with its coords under key 'po'.
      const realIds = selectedIds.filter(id => id !== PO_BUNDLE_ID);
      const bundlingPo = !!bundlePo && selectedIds.includes(PO_BUNDLE_ID);
      /* Restore real library ids; a mixed envelope keys per-doc maps "<kind>:<id>", as the server does. */
      const agrKeysPicked = realIds.filter(isAgrKey);
      const tdIdsPicked   = realIds.filter(id => !isAgrKey(id));
      const mixing        = agrKeysPicked.length > 0 && tdIdsPicked.length > 0;
      const kindKeyOf = (k: number) => isAgrKey(k) ? `agreement:${agrIdOf(k)}` : `trade_doc:${k}`;
      const reKey = (m: Record<string, unknown>): Record<string, unknown> => {
        if (!mixing) return m;
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(m)) {
          const n = Number(k);
          out[Number.isNaN(n) ? k : kindKeyOf(n)] = v;
        }
        return out;
      };
      let docSettingsOut: Record<string, unknown> = reKey(documentSettings as Record<string, unknown>);
      if (bundlingPo) {
        const clone: Record<string, unknown> = { ...docSettingsOut };
        const poCoords = clone[mixing ? kindKeyOf(PO_BUNDLE_ID) : String(PO_BUNDLE_ID)];
        delete clone[mixing ? kindKeyOf(PO_BUNDLE_ID) : String(PO_BUNDLE_ID)];
        if (poCoords) clone.po = poCoords;
        docSettingsOut = clone;
      }
      const payload = {
        // Agreement ids and trade-doc ids can both be posted; the server builds one Zoho request.
        ...(sendAsAgreement
          ? { agreement_ids: realIds }
          : {
              ...(tdIdsPicked.length   ? { trade_doc_ids: tdIdsPicked } : {}),
              ...(agrKeysPicked.length ? { agreement_ids: agrKeysPicked.map(agrIdOf) } : {}),
            }),
        ...(bundlingPo
          ? (bundlePo!.kind === 'p2p'
            ? { p2p_po_document_id: bundlePo!.id }
            : { purchase_order_id: bundlePo!.id })
          : {}),
        party_id: customer.db_id,
        model_name: modelName,
        ...(leadId ? { lead_id: leadId } : {}),
        signers: payloadSigners,
        is_sequential: isSequential,
        expiry_days: expiryDays,
        notes: notes.trim(),
        document_settings: docSettingsOut,
        // Per-doc overrides keyed by trade_doc_id; the backend layers them over the saved config.
        ...(Object.keys(headerOverrides).length  ? { header_config_overrides:  reKey(headerOverrides  as Record<string, unknown>) } : {}),
        ...(Object.keys(footerOverrides).length  ? { footer_config_overrides:  reKey(footerOverrides  as Record<string, unknown>) } : {}),
        ...(Object.keys(contentOverrides).length ? { content_overrides:        reKey(contentOverrides as Record<string, unknown>) } : {}),
      };
      const r = await api.post('/clm/signature-requests', payload);
      const data = r.data?.data;
      toast.success('Sent for signature', `${data?.document_count ?? selectedIds.length} document(s) emailed to the signer.`);
      onSent?.(selectedIds.slice(), data?.signature_request_id ?? null);
      onClose();
    } catch (e: any) {
      const msg = e?.response?.data?.message
        || (e?.response?.data?.errors && Object.values(e.response.data.errors).flat().join(' · '))
        || 'Failed to send. Check the server log for details.';
      toast.error('Send failed', msg);
    } finally {
      setSending(false);
    }
  };

  /* Coord pane and overlay bind to signerSettings[docId][role] in role mode, else settings[docId]. */
  /* Box 1 seeds from the doc's own coords so enabling multiBox never moves the first signature. */
  const seedBoxes = (docId: number): DocSettings[] => [{ ...DEFAULTS, ...(settings[docId] ?? {}) }];

  /* All boxes for one role on one doc: the primary (signerSettings) then the extras. */
  const roleBoxList = (docId: number, role: SignerRoleKey): DocSettings[] => {
    const primary = signerSettings[docId]?.[role] ?? { ...(SIGNER_DEFAULTS[role] ?? DEFAULTS) };
    return [primary, ...(roleExtraBoxes[docId]?.[role] ?? [])];
  };
  const roleBoxCount = (roleMode && activeDocId && activeSignerRole)
    ? roleBoxList(activeDocId, activeSignerRole).length
    : 1;
  /* Add / remove an extra box for the active role. */
  const addRoleBox = () => {
    if (!activeDocId || !activeSignerRole) return;
    const role = activeSignerRole; const docId = activeDocId;
    markPlaced(docId, role);          // this document's boxes are the user's now
    const list = roleBoxList(docId, role);
    const last = list[list.length - 1];
    setRoleExtraBoxes(prev => {
      const docSlice = prev[docId] ?? {};
      const arr = (docSlice[role] ?? []).slice();
      // New box lands on the page being viewed; offset upward only when it shares the previous
      // box's page (stacked boxes can't be grabbed), else each page's signature drifts higher.
      const samePage = (last.page ?? 0) === viewPage;
      const wanted = { ...last, page: viewPage, y: samePage ? Math.max(0, (last.y ?? DEFAULTS.y) - 70) : (last.y ?? DEFAULTS.y) };
      /* Settle against every box on the page so the new one never lands on an occupied spot. */
      arr.push({ ...wanted, ...sigFreeSpot(wanted, sigOccupied(docId, viewPage)) });
      return { ...prev, [docId]: { ...docSlice, [role]: arr } };
    });
    setActiveRoleBoxIdx(list.length);
  };
  /* Box 1 is removed by promoting the next box into it, so a role never reaches zero boxes (BR-09). */
  const removeRoleBox = (idx: number) => {
    if (!activeDocId || !activeSignerRole || idx < 0) return;
    const role = activeSignerRole; const docId = activeDocId;
    const extras = roleExtraBoxes[docId]?.[role] ?? [];
    if (idx === 0) {
      if (!extras.length) return;            // only box left - keep it
      const promoted = extras[0];
      setSignerSettings(prev => ({
        ...prev,
        [docId]: { ...(prev[docId] ?? {}), [role]: { ...promoted } },
      }));
      setRoleExtraBoxes(prev => {
        const docSlice = prev[docId] ?? {};
        return { ...prev, [docId]: { ...docSlice, [role]: extras.slice(1) } };
      });
      setActiveRoleBoxIdx(0);
      return;
    }
    setRoleExtraBoxes(prev => {
      const docSlice = prev[docId] ?? {};
      const arr = (docSlice[role] ?? []).slice();
      arr.splice(idx - 1, 1);
      return { ...prev, [docId]: { ...docSlice, [role]: arr } };
    });
    setActiveRoleBoxIdx(i => Math.max(0, Math.min(i, idx - 1)));
  };

  const activeSettings: DocSettings | null = (() => {
    if (!activeDocId) return null;
    if (roleMode) {
      if (!activeSignerRole) return null;
      const roleSeed = SIGNER_DEFAULTS[activeSignerRole] ?? DEFAULTS;
      const list = roleBoxList(activeDocId, activeSignerRole);
      return list[Math.min(activeRoleBoxIdx, list.length - 1)] ?? { ...roleSeed };
    }
    if (multiBox) {
      const arr = multiBoxes[activeDocId] ?? seedBoxes(activeDocId);
      return arr[activeBoxIdx] ?? arr[0] ?? { ...DEFAULTS };
    }
    return settings[activeDocId] ?? { ...DEFAULTS };
  })();
  /* A drag writes to the box it grabbed; the listener's closure would otherwise hold the old one. */
  type BoxTarget = { docId: number; role?: SignerRoleKey | null; boxIdx?: number };
  /** Mark a doc's boxes as user-placed so the next preview load doesn't snap them to the marker. */
  const markPlaced = (docId: number, role?: SignerRoleKey | null) => {
    userOverrodeRef.current.add(roleMode && role ? `${docId}:${role}` : String(docId));
  };
  const updateActiveSettings = (
    patch: Partial<DocSettings>,
    target?: BoxTarget,
    /** auto: the app moved the box itself (clamping), which doesn't count as user-placed. */
    opts?: { auto?: boolean },
  ) => {
    const docId = target?.docId ?? activeDocId;
    if (!docId) return;
    if (!opts?.auto) markPlaced(docId, target?.role ?? activeSignerRole);
    if (roleMode) {
      const role = target?.role ?? activeSignerRole;
      if (!role) return;
      const boxIdx = target?.boxIdx ?? activeRoleBoxIdx;
      if (boxIdx > 0) {
        /* Extra box: patch it in place. */
        const extraIdx = boxIdx - 1;
        setRoleExtraBoxes(prev => {
          const docSlice = prev[docId] ?? {};
          const arr = (docSlice[role] ?? []).slice();
          if (!arr[extraIdx]) return prev;
          arr[extraIdx] = { ...DEFAULTS, ...arr[extraIdx], ...patch };
          return { ...prev, [docId]: { ...docSlice, [role]: arr } };
        });
        return;
      }
      setSignerSettings(prev => {
        const roleSeed = SEED_ROLE[role] ?? SEED_ONE;
        const docSlice = prev[docId] ?? {};
        const cur      = docSlice[role] ?? { ...roleSeed };
        return {
          ...prev,
          [docId]: { ...docSlice, [role]: { ...roleSeed, ...cur, ...patch } },
        };
      });
      return;
    }
    if (multiBox) {
      setMultiBoxes(prev => {
        const arr = (prev[docId] ?? seedBoxes(docId)).slice();
        const idx = Math.min(target?.boxIdx ?? activeBoxIdx, arr.length - 1);
        arr[idx] = { ...DEFAULTS, ...arr[idx], ...patch };
        return { ...prev, [docId]: arr };
      });
      return;
    }
    setSettings(prev => ({ ...prev, [docId]: { ...DEFAULTS, ...prev[docId], ...patch } }));
  };

  /* multiBox helpers — add / remove / select a signature box for the active doc. */
  const addBox = () => {
    if (!activeDocId) return;
    markPlaced(activeDocId);          // this document's boxes are the user's now
    setMultiBoxes(prev => {
      const arr = (prev[activeDocId] ?? seedBoxes(activeDocId)).slice();
      const last = arr[arr.length - 1] ?? DEFAULTS;
      // Lands on the viewed page; offset upward only when it shares the previous box's page.
      const samePage = (last.page ?? 0) === viewPage;
      const wanted = { ...DEFAULTS, ...last, page: viewPage, y: samePage ? Math.max(0, (last.y ?? DEFAULTS.y) - 80) : (last.y ?? DEFAULTS.y) };
      /* Settle against every box already on this page. */
      const taken = arr.filter(b => (b.page ?? 0) === viewPage);
      arr.push({ ...wanted, ...sigFreeSpot(wanted, taken) });
      setActiveBoxIdx(arr.length - 1);
      return { ...prev, [activeDocId]: arr };
    });
  };
  const removeBox = (idx: number) => {
    if (!activeDocId) return;
    setMultiBoxes(prev => {
      const arr = (prev[activeDocId] ?? seedBoxes(activeDocId)).slice();
      if (arr.length <= 1) return prev;                       // keep at least one
      arr.splice(idx, 1);
      setActiveBoxIdx(i => Math.max(0, Math.min(i, arr.length - 1)));
      return { ...prev, [activeDocId]: arr };
    });
  };
  const boxCount = (activeDocId ? multiBoxes[activeDocId]?.length : 0) || 1;

  /* Page the preview without moving any box. */
  const goPage = (delta: number) => {
    setViewPage(p => Math.max(0, Math.min(pageCount - 1, p + delta)));
  };

  /* On doc switch, view the page this doc's box sits on, else page 1. */
  useEffect(() => {
    if (!activeDocId) return;
    setViewPage(Math.max(0, activeSettings?.page ?? 0));
    // activeSettings is derived per document; following it here would fight the drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocId]);

  /* Clamp the view and the stored box page when the doc has fewer pages than the box points to. */
  useEffect(() => {
    // Not this document's count yet — see pageCountFor.
    if (!activeDocId || pageCountFor !== activeDocId) return;
    const last = Math.max(0, pageCount - 1);
    setViewPage(p => Math.min(p, last));
    if ((activeSettings?.page ?? 0) > last) updateActiveSettings({ page: last }, undefined, { auto: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageCount, pageCountFor, activeDocId]);

  /* Drag-to-position. The wrapper is A4 (595x842pt), so ptPerPx = 595 / widthPx on both axes. */
  const previewWrapRef = useRef<HTMLDivElement | null>(null);
  // pdf.js rejects rendering onto a canvas mid-render, so the render task is cancelled on change.
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<any>(null);
  const renderTaskRef = useRef<any>(null);
  const dragStateRef = useRef<{
    mode: 'move' | 'resize';
    startX: number; startY: number;
    initial: DocSettings;
    /* The box this gesture grabbed, so the move writes back to it. */
    target?: BoxTarget;
    /* Final position; onSigPointerUp reads stale state, so it is carried here. */
    last?: { x: number; y: number };
  } | null>(null);
  /* Track the wrapper width so the overlay is aligned from the first paint and on resize. */
  const [wrapWidthPx, setWrapWidthPx] = useState(0);

  useEffect(() => {
    const el = previewWrapRef.current;
    if (!el) return;
    setWrapWidthPx(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => {
      for (const entry of entries) setWrapWidthPx(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [step, previewUrl]);

  /* Render the active page onto the canvas at the wrapper's width. */
  const activePageNum = viewPage;
  useEffect(() => {
    if (step !== 2 || !pdfRenderReady) return;
    const pdf = pdfDocRef.current;
    const canvas = canvasRef.current;
    const wrap = previewWrapRef.current;
    if (!pdf || !canvas || !wrap) return;
    const cssWidth = wrap.clientWidth || wrapWidthPx;
    if (cssWidth <= 0) return;
    let cancelled = false;
    (async () => {
      try {
        const pageNum = Math.min(pdf.numPages, Math.max(1, activePageNum + 1));
        const page = await pdf.getPage(pageNum);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const scale = (cssWidth / base.width) * dpr;
        const viewport = page.getViewport({ scale });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        try { renderTaskRef.current?.cancel(); } catch { /* ignore */ }
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = '100%';
        canvas.style.height = 'auto';
        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
      } catch { /* cancelled renders throw — safe to ignore */ }
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfRenderReady, activePageNum, wrapWidthPx, step, previewUrl]);

  /* Release the pdf.js doc and any in-flight render on unmount. */
  useEffect(() => () => {
    try { renderTaskRef.current?.cancel(); } catch { /* ignore */ }
    try { pdfDocRef.current?.destroy(); } catch { /* ignore */ }
    pdfDocRef.current = null;
  }, []);

  const wrapperSizePt = () => {
    const w = wrapWidthPx || previewWrapRef.current?.clientWidth || 0;
    if (w <= 0) return { w: 0, h: 0, ptPerPx: 0 };
    return { w, h: w * (A4_H / A4_W), ptPerPx: A4_W / w };
  };

  const activePreviewPage = viewPage;

  /* Paint the active page onto the canvas so the overlay shares the page's coordinate space. */
  useEffect(() => {
    if (!pdfRenderReady || step !== 2) return;
    const pdf = canvasRef.current && pdfDocRef.current;
    const canvas = canvasRef.current;
    const wrap = previewWrapRef.current;
    if (!pdf || !canvas || !wrap) return;
    const cssWidth = wrap.clientWidth || wrapWidthPx;
    if (cssWidth <= 0) return;
    let cancelled = false;
    (async () => {
      try {
        const doc = pdfDocRef.current;
        const pageNum = Math.min(doc.numPages, Math.max(1, activePreviewPage + 1));
        const page = await doc.getPage(pageNum);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const scale = (cssWidth / base.width) * dpr;
        const viewport = page.getViewport({ scale });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        try { renderTaskRef.current?.cancel(); } catch { /* ignore */ }
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = '100%';
        canvas.style.height = 'auto';
        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
      } catch { /* cancelled renders throw — safe to ignore */ }
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfRenderReady, activePreviewPage, wrapWidthPx, step]);

  // Tear down the pdf.js document + any in-flight render on unmount.
  useEffect(() => () => {
    try { renderTaskRef.current?.cancel(); } catch { /* ignore */ }
    try { pdfDocRef.current?.destroy(); } catch { /* ignore */ }
    pdfDocRef.current = null;
  }, []);

  /* seed / target let one press select and drag a not-yet-active box. */
  const onSigPointerDown = (e: React.PointerEvent, mode: 'move' | 'resize', seed?: DocSettings, target?: BoxTarget) => {
    const base = seed ?? activeSettings;
    if (!base || !activeDocId) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    // First drag stops placeholder auto-snap for this doc (per role in role mode).
    markPlaced(activeDocId, target?.role ?? activeSignerRole);
    dragStateRef.current = {
      mode,
      startX: e.clientX, startY: e.clientY,
      initial: { ...base },
      target,
    };
    window.addEventListener('pointermove', onSigPointerMove);
    window.addEventListener('pointerup', onSigPointerUp);
  };

  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

  /* Overlap avoidance: stacked boxes hide each other and Zoho gets two fields in one spot. */
  const SIG_GAP = 8;
  const sigHits = (a: DocSettings, b: DocSettings) =>
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

  /** Nearest clear spot (up first, then a new column); the original position if the page is full. */
  const sigFreeSpot = (box: DocSettings, others: DocSettings[]): { x: number; y: number } => {
    if (!others.some(o => sigHits(box, o))) return { x: box.x, y: box.y };
    const stepY = box.height + SIG_GAP;
    const stepX = box.width + SIG_GAP;
    for (let col = 0; col < 6; col++) {
      const x = clamp(box.x + col * stepX, 0, A4_W - box.width);
      for (let row = 0; row < 40; row++) {
        const y = box.y - row * stepY;
        if (y < 0) break;
        if (!others.some(o => sigHits({ ...box, x, y }, o))) return { x, y };
      }
      for (let row = 1; row < 40; row++) {
        const y = box.y + row * stepY;
        if (y > A4_H - box.height) break;
        if (!others.some(o => sigHits({ ...box, x, y }, o))) return { x, y };
      }
    }
    return { x: box.x, y: box.y };
  };

  /** Every box on the page except (role, boxIdx), across all modes and roles. */
  const sigOccupied = (docId: number, page: number, exRole?: SignerRoleKey | null, exIdx?: number): DocSettings[] => {
    const out: DocSettings[] = [];
    const push = (b: DocSettings | undefined) => { if (b && (b.page ?? 0) === page) out.push(b); };
    if (roleMode) {
      const roles = new Set<string>([
        ...Object.keys(signerSettings[docId] ?? {}),
        ...Object.keys(roleExtraBoxes[docId] ?? {}),
      ]);
      roles.forEach(r => {
        const role = r as SignerRoleKey;
        const primary = signerSettings[docId]?.[role];
        if (!(role === exRole && exIdx === 0)) push(primary);
        (roleExtraBoxes[docId]?.[role] ?? []).forEach((b, i) => {
          if (role === exRole && exIdx === i + 1) return;
          push(b);
        });
      });
      return out;
    }
    if (multiBox) {
      (multiBoxes[docId] ?? []).forEach((b, i) => { if (i !== exIdx) push(b); });
      return out;
    }
    return out;   // single-box mode has nothing to collide with
  };

  const onSigPointerMove = (e: PointerEvent) => {
    const drag = dragStateRef.current;
    if (!drag || !activeDocId) return;
    const { ptPerPx } = wrapperSizePt();
    if (ptPerPx <= 0) return;
    const dxPt = (e.clientX - drag.startX) * ptPerPx;
    const dyPt = (e.clientY - drag.startY) * ptPerPx;

    // Zoho coords use a top-left origin, like CSS, so +dy increases y.
    if (drag.mode === 'move') {
      const x = clamp(drag.initial.x + dxPt, 0, A4_W - drag.initial.width);
      const y = clamp(drag.initial.y + dyPt, 0, A4_H - drag.initial.height);
      drag.last = { x, y };
      updateActiveSettings({ x, y }, drag.target);
    } else {
      // Resize from bottom-right; top-left stays anchored.
      const width  = clamp(drag.initial.width  + dxPt, 40, A4_W - drag.initial.x);
      const height = clamp(drag.initial.height + dyPt, 24, A4_H - drag.initial.y);
      updateActiveSettings({ width, height }, drag.target);
    }
  };

  const onSigPointerUp = () => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    window.removeEventListener('pointermove', onSigPointerMove);
    window.removeEventListener('pointerup', onSigPointerUp);

    /* On release, nudge a box resting on another to a clear spot (drag.last = final position). */
    if (!drag || drag.mode !== 'move' || !drag.last) return;
    const docId = drag.target?.docId ?? activeDocId;
    if (!docId) return;
    const role   = roleMode ? (drag.target?.role ?? activeSignerRole) : null;
    const boxIdx = roleMode ? (drag.target?.boxIdx ?? activeRoleBoxIdx) : (drag.target?.boxIdx ?? activeBoxIdx);
    const moved: DocSettings = { ...drag.initial, x: drag.last.x, y: drag.last.y };
    const others = sigOccupied(docId, moved.page ?? 0, role, boxIdx);
    if (!others.some(o2 => sigHits(moved, o2))) return;
    const spot = sigFreeSpot(moved, others);
    if (spot.x === moved.x && spot.y === moved.y) return;
    updateActiveSettings(spot, drag.target ?? { docId, role, boxIdx });
  };

  if (!open) return null;

  // Preselected docs or agreement mode: a single preview-and-send view, no stepper.
  const launchedFromStage3 = Array.isArray(preselectedDocIds) && preselectedDocIds.length > 0;
  const singleStepFlow = launchedFromStage3 || isAgreement || isRaw;

  return createPortal(
    <div className="ssf-overlay" role="dialog" aria-modal="true">
      <style>{SSF_CSS}</style>
      {/* Full-page blocking loader while the signature request is in flight. */}
      {sending && (
        <div className="ssf-page-loader">
          <span className="ssf-spin" />
          <div className="ssf-page-loader-text">Sending for signature…</div>
        </div>
      )}
      <div className="ssf-shell" onMouseDown={e => e.stopPropagation()}>
        {/* ── Header ── */}
        <div className="ssf-head">
          <div className="ssf-head-left">
            <div className="ssf-head-ico">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 14.66V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5.34" />
                <polygon points="18 2 22 6 12 16 8 16 8 12 18 2" />
              </svg>
            </div>
            <div>
              <div className="ssf-head-label">{isAgreement ? 'SEND AGREEMENTS FOR SIGNATURE' : 'SEND FOR SIGNATURE'}</div>
              <div className="ssf-head-title">
                {isAgreement
                  ? ((agreementContext?.signers ?? [])[0]?.name || 'Lead Agreements')
                  : (customer?.company || 'Customer')}
              </div>
              {roleMode
                ? (() => {
                    const ctxSigners = roleSigners;
                    if (ctxSigners.length === 0) return null;
                    if (ctxSigners.length === 1) {
                      return ctxSigners[0].email ? <div className="ssf-head-sub">{ctxSigners[0].email}</div> : null;
                    }
                    const labels = ctxSigners.map(s => s.role === 'buyer' ? 'Customer' : s.role === 'consignee' ? 'Consignee' : 'Supplier');
                    return <div className="ssf-head-sub">{labels.join(' + ')} · {ctxSigners.length} signer{ctxSigners.length > 1 ? 's' : ''}</div>;
                  })()
                : (customer?.email && <div className="ssf-head-sub">{customer.email}</div>)}
            </div>
          </div>
          <button type="button" className="ssf-close" onClick={() => !sending && onClose()} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>

        {!singleStepFlow && (
          <div className="ssf-steps">
            {[
              { n: 1, label: 'Documents & Signers' },
              { n: 2, label: 'Preview & Send' },
            ].map(s => (
              <div key={s.n} className={`ssf-step ${step === s.n ? 'is-active' : ''} ${step > s.n ? 'is-done' : ''}`}>
                <span className="ssf-step-num">{step > s.n ? '✓' : s.n}</span>
                <span className="ssf-step-label">{s.label}</span>
              </div>
            ))}
          </div>
        )}

        {/* ── Body ── */}
        <div className="ssf-body">
          {step === 1 && (
            <div className="ssf-step1">
              <section className="ssf-block">
                <div className="ssf-block-head">
                  <div>
                    <div className="ssf-block-title">Pick Trade Documents</div>
                    <div className="ssf-block-sub">Select 1–10 drafts to send. Only Customer-applicable drafts are shown.</div>
                  </div>
                  <div className="ssf-counter">{selectedIds.length}/10 selected</div>
                </div>
                {docsLoading && <div className="ssf-loading">Loading documents…</div>}
                {!docsLoading && docs.length === 0 && <div className="ssf-empty">No customer-applicable trade documents found. Create one from Central CLM → Trade Documents.</div>}
                {!docsLoading && docs.length > 0 && (
                  <div className="ssf-doc-grid">
                    {docs.map(d => {
                      const checked = selectedIds.includes(d.id);
                      return (
                        <label key={d.id} className={`ssf-doc-card ${checked ? 'is-checked' : ''}`}>
                          <input type="checkbox" checked={checked} onChange={() => toggleDoc(d.id)} />
                          <div className="ssf-doc-card-body">
                            <div className="ssf-doc-card-code">{d.code}</div>
                            <div className="ssf-doc-card-title">{d.title || d.name}</div>
                            <div className="ssf-doc-card-meta">
                              {d.doc_type && <span className="ssf-chip">{d.doc_type}</span>}
                              {d.purpose && <span className="ssf-chip ssf-chip-muted" title={d.purpose}>{d.purpose.length > 28 ? d.purpose.slice(0, 28) + '…' : d.purpose}</span>}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="ssf-block">
                <div className="ssf-block-head">
                  <div>
                    <div className="ssf-block-title">Signers</div>
                    <div className="ssf-block-sub">Zoho will email these recipients. The first signer is pre-filled from the customer.</div>
                  </div>
                  <button type="button" className="ssf-add-btn" onClick={addSigner} disabled={signers.length >= 5}>
                    + Add Signer ({signers.length}/5)
                  </button>
                </div>
                <div className="ssf-signers">
                  {signers.map((s, i) => (
                    <div key={i} className="ssf-signer-row">
                      <span className="ssf-signer-order">{s.order ?? i + 1}</span>
                      <input type="text" placeholder="Name" value={s.name} onChange={e => updateSigner(i, { name: e.target.value })} />
                      <input type="email" placeholder="Email" value={s.email} onChange={e => updateSigner(i, { email: e.target.value })} />
                      {signers.length > 1 && (
                        <button type="button" className="ssf-signer-remove" onClick={() => removeSigner(i)} aria-label="Remove signer">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="ssf-options">
                  <label className="ssf-checkbox">
                    <input type="checkbox" checked={isSequential} onChange={e => setIsSequential(e.target.checked)} />
                    <span>Sequential signing (each signer waits for the previous one)</span>
                  </label>
                  <div className="ssf-inline">
                    <label>
                      <span>Expiry (days)</span>
                      <input type="number" min={1} max={90} value={expiryDays} onChange={e => { const raw = Number(e.target.value) || 1; if (raw > 90) toast.warning('Maximum 90 days', 'Expiry can’t be more than 90 days — it’s been capped at 90.'); setExpiryDays(Math.max(1, Math.min(90, raw))); }} />
                    </label>
                  </div>
                  <label className="ssf-notes-label">
                    <span>Notes to signers</span>
                    <textarea rows={2} value={notes} onChange={e => setNotes(e.target.value.slice(0, 1000))} maxLength={1000} />
                  </label>
                </div>
              </section>
            </div>
          )}

          {step === 2 && (
            <div className="ssf-step2">
              <aside className="ssf-doc-rail">
                <div className="ssf-rail-head">Documents</div>
                {selectedDocs.map(d => (
                  <button
                    key={d.id}
                    type="button"
                    className={`ssf-rail-item ${activeDocId === d.id ? 'is-active' : ''}`}
                    onClick={() => setActiveDocId(d.id)}
                  >
                    <span className="ssf-rail-code">{d.code}</span>
                    <span className="ssf-rail-name">{d.title || d.name}</span>
                  </button>
                ))}
              </aside>

              <div className="ssf-preview-pane">
                {previewLoading && <div className="ssf-preview-state">Rendering preview…</div>}
                {!previewLoading && !previewUrl && <div className="ssf-preview-state">Preview unavailable.</div>}
                {previewUrl && (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
                    {/* Signer banner: who receives the doc and whether any party is unmapped. */}
                    {roleMode && (
                      <div className="ssf-signer-banner">
                        {(() => {
                          const ctxSigners = roleSigners;
                          const unmapped = ctxSigners.filter(s => !s.email);
                          if (ctxSigners.length === 0) {
                            return (
                              <span className="ssf-banner-warn">
                                ⚠ No applicable parties resolved. Check the {isAgreement ? "agreement's" : "document's"} "Applicable Party" setting.
                              </span>
                            );
                          }
                          if (unmapped.length > 0) {
                            return (
                              <>
                                <span className="ssf-banner-warn">
                                  ⚠ {unmapped.length} signer{unmapped.length > 1 ? 's' : ''} missing on this lead:&nbsp;
                                  {unmapped.map(s => s.role === 'buyer' ? 'Customer' : s.role === 'consignee' ? 'Consignee' : 'Supplier').join(', ')}.
                                  Map them on the lead before sending.
                                </span>
                              </>
                            );
                          }
                          return (
                            <span className="ssf-banner-ok">
                              ✓ {ctxSigners.length} signer{ctxSigners.length > 1 ? 's' : ''} resolved · each signs on their own box
                            </span>
                          );
                        })()}
                      </div>
                    )}
                    {/* Signer tabs (2+ signers): the active role's box is draggable, others dim. */}
                    {roleMode && roleSigners.length > 1 && (
                      <div className="ssf-signer-tabs" role="tablist">
                        {roleSigners.map(s => (
                          <button
                            key={s.role}
                            type="button"
                            role="tab"
                            aria-selected={s.role === activeSignerRole}
                            className={`ssf-signer-tab ${s.role === activeSignerRole ? 'is-on' : ''} ${!s.email ? 'is-unmapped' : ''}`}
                            onClick={() => { setActiveSignerRole(s.role); setActiveRoleBoxIdx(0); }}
                            title={s.email ? `Position ${s.name}'s signature` : `${s.name} — not mapped on this lead`}
                          >
                            <span className={`ssf-signer-dot ssf-signer-dot-${s.role}`} />
                            {s.role === 'buyer' ? 'Customer' : s.role === 'consignee' ? 'Consignee' : 'Supplier'}
                            <span className="ssf-signer-tab-name">· {s.name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {/* Sticky page arrows; zero-height wrapper so they overlay the page without taking space. */}
                    {pageCount > 1 && (
                      <div className="ssf-pagenav-side">
                        <button type="button" className="ssf-pagenav-arrow ssf-pn-left" onClick={() => goPage(-1)} disabled={viewPage <= 0} aria-label="Previous page">&#8249;</button>
                        <button type="button" className="ssf-pagenav-arrow ssf-pn-right" onClick={() => goPage(1)} disabled={viewPage >= pageCount - 1} aria-label="Next page">&#8250;</button>
                      </div>
                    )}
                    {pageCount > 1 && (
                      <div className="ssf-pagenav-float"><span className="ssf-pagenav-label">Page {viewPage + 1} of {pageCount}</span></div>
                    )}
                    <div className="ssf-preview-wrap" ref={previewWrapRef}>
                      {/* pdf.js paints the active page here; the overlay shares its coordinate space. */}
                      <canvas ref={canvasRef} className="ssf-preview-frame" />
                      {previewLoading && <div className="ssf-preview-state" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Rendering…</div>}
                      {roleMode && wrapWidthPx > 0 && activeDocId && (() => {
                        const pxPerPt = wrapWidthPx / A4_W;
                        const visiblePage = viewPage;
                        return roleSigners.flatMap(s => {
                          // A signer may sign in several places, so paint every box this role owns.
                          const list = roleBoxList(activeDocId, s.role);
                          return list.map((ds, bi) => {
                          // Only paint boxes on the page being viewed.
                          if (ds.page !== visiblePage) return null;
                          const isActive = s.role === activeSignerRole && bi === activeRoleBoxIdx;
                          const leftPx   = ds.x      * pxPerPt;
                          const topPx    = ds.y      * pxPerPt;
                          const widthPx  = ds.width  * pxPerPt;
                          const heightPx = ds.height * pxPerPt;
                          const dotCls   = `ssf-signer-dot ssf-signer-dot-${s.role}`;
                          return (
                            <div
                              key={`${s.role}:${bi}`}
                              className={`ssf-sig-overlay ssf-sig-overlay-${s.role} ${isActive ? 'is-active' : 'is-dim'}`}
                              style={{ left: leftPx, top: topPx, width: widthPx, height: heightPx }}
                              onPointerDown={(e) => {
                                if (!isActive) {
                                  // One press selects and drags: seed the grabbed box's coords and pass it as target.
                                  setActiveSignerRole(s.role);
                                  setActiveRoleBoxIdx(bi);
                                  onSigPointerDown(e, 'move', ds, { docId: activeDocId!, role: s.role, boxIdx: bi });
                                  return;
                                }
                                onSigPointerDown(e, 'move');
                              }}
                              tabIndex={isActive ? 0 : -1}
                              onKeyDown={e => {
                                if (!isActive) return;
                                const step = e.altKey ? 10 : e.shiftKey ? 5 : 1;
                                if (e.key === 'ArrowUp')    { e.preventDefault(); updateActiveSettings({ y: Math.max(0, ds.y - step) }); }
                                if (e.key === 'ArrowDown')  { e.preventDefault(); updateActiveSettings({ y: Math.max(0, ds.y + step) }); }
                                if (e.key === 'ArrowLeft')  { e.preventDefault(); updateActiveSettings({ x: Math.max(0, ds.x - step) }); }
                                if (e.key === 'ArrowRight') { e.preventDefault(); updateActiveSettings({ x: Math.max(0, ds.x + step) }); }
                              }}
                              title={isActive ? 'Drag to move' : `Click to switch to ${s.name}`}
                            >
                              <div className="ssf-sig-label"><span className={dotCls} /> {s.role === 'buyer' ? 'Customer' : s.role === 'consignee' ? 'Consignee' : 'Supplier'}{list.length > 1 ? ` · ${bi + 1}` : ''}</div>
                              <div className="ssf-sig-page">page {ds.page + 1}</div>
                              {isActive && (
                                <div
                                  className="ssf-sig-resize"
                                  onPointerDown={(e) => onSigPointerDown(e, 'resize')}
                                  aria-label="Resize signature"
                                />
                              )}
                            </div>
                          );
                          });
                        });
                      })()}
                      {!roleMode && !multiBox && activeSettings && wrapWidthPx > 0 && (() => {
                        const pxPerPt  = wrapWidthPx / A4_W;
                        const leftPx   = activeSettings.x      * pxPerPt;
                        const topPx    = activeSettings.y      * pxPerPt;
                        const widthPx  = activeSettings.width  * pxPerPt;
                        const heightPx = activeSettings.height * pxPerPt;
                        return (
                          <div
                            className="ssf-sig-overlay"
                            style={{ left: leftPx, top: topPx, width: widthPx, height: heightPx }}
                            onPointerDown={e => onSigPointerDown(e, 'move')}
                            tabIndex={0}
                            onKeyDown={e => {
                              const step = e.altKey ? 10 : e.shiftKey ? 5 : 1;
                              if (e.key === 'ArrowUp')    { e.preventDefault(); updateActiveSettings({ y: Math.max(0, activeSettings.y - step) }); }
                              if (e.key === 'ArrowDown')  { e.preventDefault(); updateActiveSettings({ y: Math.max(0, activeSettings.y + step) }); }
                              if (e.key === 'ArrowLeft')  { e.preventDefault(); updateActiveSettings({ x: Math.max(0, activeSettings.x - step) }); }
                              if (e.key === 'ArrowRight') { e.preventDefault(); updateActiveSettings({ x: Math.max(0, activeSettings.x + step) }); }
                            }}
                            title="Drag to move, arrow keys to nudge by 1pt (Shift = 5, Alt = 10)"
                          >
                            <div className="ssf-sig-label">Signature</div>
                            <div className="ssf-sig-page">page {activeSettings.page + 1}</div>
                            <div
                              className="ssf-sig-resize"
                              onPointerDown={e => onSigPointerDown(e, 'resize')}
                              aria-label="Resize signature"
                            />
                          </div>
                        );
                      })()}
                      {/* multiBox: every box on the page. !roleMode is required: in role mode this overlay
                          would cover the per-role boxes and steal their pointer events. */}
                      {multiBox && !roleMode && activeDocId && wrapWidthPx > 0 && (() => {
                        const pxPerPt = wrapWidthPx / A4_W;
                        const visiblePage = viewPage;
                        const arr = multiBoxes[activeDocId] ?? seedBoxes(activeDocId);
                        return arr.map((ds, i) => {
                          if ((ds.page ?? 0) !== visiblePage) return null;
                          const isActive = i === activeBoxIdx;
                          return (
                            <div
                              key={i}
                              className={`ssf-sig-overlay ${isActive ? 'is-active' : 'is-dim'}`}
                              style={{ left: ds.x * pxPerPt, top: ds.y * pxPerPt, width: ds.width * pxPerPt, height: ds.height * pxPerPt }}
                              onPointerDown={(e) => {
                                if (!isActive) {
                                  setActiveBoxIdx(i);
                                  onSigPointerDown(e, 'move', ds, { docId: activeDocId!, boxIdx: i });
                                  return;
                                }
                                onSigPointerDown(e, 'move');
                              }}
                              tabIndex={isActive ? 0 : -1}
                              onKeyDown={e => {
                                if (!isActive) return;
                                const step = e.altKey ? 10 : e.shiftKey ? 5 : 1;
                                if (e.key === 'ArrowUp')    { e.preventDefault(); updateActiveSettings({ y: Math.max(0, ds.y - step) }); }
                                if (e.key === 'ArrowDown')  { e.preventDefault(); updateActiveSettings({ y: Math.max(0, ds.y + step) }); }
                                if (e.key === 'ArrowLeft')  { e.preventDefault(); updateActiveSettings({ x: Math.max(0, ds.x - step) }); }
                                if (e.key === 'ArrowRight') { e.preventDefault(); updateActiveSettings({ x: Math.max(0, ds.x + step) }); }
                              }}
                              title={isActive ? 'Drag to move' : `Click to select Signature ${i + 1}`}
                            >
                              <div className="ssf-sig-label">Signature {i + 1}</div>
                              <div className="ssf-sig-page">page {(ds.page ?? 0) + 1}</div>
                              {isActive && (
                                <div className="ssf-sig-resize" onPointerDown={(e) => onSigPointerDown(e, 'resize')} aria-label="Resize signature" />
                              )}
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                )}
              </div>

              <aside className="ssf-coord-pane">
                <div className="ssf-rail-head">Signature Position</div>
                <div className="ssf-coord-help">
                  Drag the box on the preview to reposition the signature.
                  The corner handle resizes it. The preview jumps to the
                  page you're positioning on — change <strong>Page</strong>
                  to switch.
                </div>

                <div className="ssf-recipient-card" style={{ marginTop: 6 }}>
                  <div className="ssf-recipient-h">{roleMode ? 'Signers' : 'Recipient'}</div>
                  {roleMode ? (
                    <>
                      {roleSigners.length === 0 && (
                        <div className="ssf-recipient-email">No signers resolved — check the lead's customer/consignee mapping against the {isAgreement ? 'agreement' : 'document'}'s applicable party.</div>
                      )}
                      {roleSigners.map((s, i) => (
                        <div key={s.role} style={{ marginBottom: i < roleSigners.length - 1 ? 6 : 0 }}>
                          <div className="ssf-recipient-name">
                            <span className={`ssf-signer-dot ssf-signer-dot-${s.role}`} style={{ marginRight: 6 }} />
                            {s.role === 'buyer' ? 'Customer · ' : s.role === 'consignee' ? 'Consignee · ' : 'Supplier · '}
                            {s.name}
                          </div>
                          <div className="ssf-recipient-email">{s.email || '—'}</div>
                        </div>
                      ))}
                    </>
                  ) : (
                    <>
                      <div className="ssf-recipient-name">{customer?.contact || customer?.company || '—'}</div>
                      <div className="ssf-recipient-email">{customer?.email || '—'}</div>
                    </>
                  )}
                </div>

                {/* Opens the full-screen Edit Layout popup (header / footer / body). */}
                <button
                  type="button"
                  className="ssf-reset-btn"
                  style={{ marginTop: 4, background: 'linear-gradient(135deg,#0d9488,#14b8a6)', color: '#fff', borderColor: 'transparent', fontWeight: 700 }}
                  onClick={() => {
                    if (!activeDocId) return;
                    const activeDoc = docs.find(d => d.id === activeDocId);
                    setPendingHeader({ ...DEFAULT_HEADER, ...(activeDoc?.header_config ?? {}), ...(headerOverrides[activeDocId] ?? {}) } as HeaderConfig);
                    setPendingFooter({ ...DEFAULT_FOOTER, ...(activeDoc?.footer_config ?? {}), ...(footerOverrides[activeDocId] ?? {}) } as FooterConfig);
                    setEditingShell(true);
                  }}
                >
                  Edit Header / Footer / Body
                </button>

                {/* Per-role boxes: one party may sign in several places, each on its own page. */}
                {roleMode && activeSignerRole && (
                  <div className="ssf-coord-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6, marginTop: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: 11 }}>
                      {roleSigners.find(s => s.role === activeSignerRole)?.name || 'This signer'} signs in
                      <small style={{ color: '#94a3b8', fontWeight: 400 }}> · {roleBoxCount} place{roleBoxCount > 1 ? 's' : ''} on this doc</small>
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      {Array.from({ length: roleBoxCount }).map((_, i) => (
                        <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <button type="button" onClick={() => { setActiveRoleBoxIdx(i); const b = roleBoxList(activeDocId!, activeSignerRole!)[i]; if (b) setViewPage(b.page ?? 0); }}
                            className={`ssf-box-chip${i === activeRoleBoxIdx ? ' is-on' : ''}`}>
                            Sign {i + 1}
                          </button>
                          {/* Box 1 is removable only when another box can take over as primary. */}
                          {(i > 0 || roleBoxCount > 1) && (
                            <button type="button" onClick={() => removeRoleBox(i)} aria-label={`Remove box ${i + 1}`}
                              style={{ border: 'none', background: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: 0 }}>×</button>
                          )}
                        </span>
                      ))}
                      {(
                        <button type="button" onClick={addRoleBox}
                          className="ssf-box-chip ssf-box-add">
                          + Add box
                        </button>
                      )}
                    </div>
                    <small style={{ color: '#94a3b8' }}>Boxes belong to the <strong>signer selected above</strong> — pick one, then drag it on the preview. Each box can sit on a different page.</small>
                  </div>
                )}

                {multiBox && (
                  <div className="ssf-coord-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6, marginTop: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: 11 }}>{customer?.contact || customer?.company || 'The signer'} signs in <small style={{ color: '#94a3b8', fontWeight: 400 }}>· {boxCount} place{boxCount > 1 ? 's' : ''} on the doc</small></span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      {Array.from({ length: boxCount }).map((_, i) => (
                        <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <button type="button" onClick={() => { setActiveBoxIdx(i); const b = (multiBoxes[activeDocId!] ?? [])[i]; if (b) setViewPage(b.page ?? 0); }}
                            className={`ssf-box-chip${i === activeBoxIdx ? ' is-on' : ''}`}>
                            Sign {i + 1}
                          </button>
                          {boxCount > 1 && (
                            <button type="button" onClick={() => removeBox(i)} aria-label={`Remove box ${i + 1}`}
                              style={{ border: 'none', background: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: 0 }}>×</button>
                          )}
                        </span>
                      ))}
                      {(
                        <button type="button" onClick={addBox}
                          className="ssf-box-chip ssf-box-add">
                          + Add box
                        </button>
                      )}
                    </div>
                    <small style={{ color: '#94a3b8' }}>It's the <strong>same person</strong> signing each spot — "Sign 1 / Sign 2 / Sign 3" are just the different places on the page. Pick one, then drag it on the preview.</small>
                  </div>
                )}

                {activeSettings && (
                  <>
                    <label className="ssf-coord-row">
                      <span>Page <small style={{ color: '#94a3b8', fontWeight: 400 }}>of {pageCount}</small></span>
                      <input
                        type="number"
                        min={1}
                        max={pageCount}
                        // Shown 1-indexed; stored 0-indexed (Zoho's page_no).
                        value={Math.min(pageCount, (activeSettings.page ?? 0) + 1)}
                        onChange={e => {
                          const v = Number(e.target.value) || 1;
                          const clamped = Math.max(1, Math.min(pageCount, v));
                          // Typing a page moves the box there, so the canvas follows.
                          updateActiveSettings({ page: clamped - 1 });
                          setViewPage(clamped - 1);
                        }}
                      />
                    </label>
                    {/* Nudge buttons: Shift+click = 5pt, Alt+click = 10pt (same on arrow keys). */}
                    {(['X', 'Y'] as const).map(axis => {
                      const key = axis.toLowerCase() as 'x' | 'y';
                      const value = Math.round(activeSettings[key] ?? 0);
                      const step  = (mods: { shiftKey: boolean; altKey: boolean }) =>
                        mods.altKey ? 10 : mods.shiftKey ? 5 : 1;
                      return (
                        <div className="ssf-coord-row ssf-coord-row-nudge" key={axis}>
                          <span>{axis}</span>
                          <div className="ssf-coord-nudge-group">
                            <button
                              type="button" className="ssf-nudge-btn"
                              title={`Decrease ${axis} (Shift = -5, Alt = -10)`}
                              onClick={e => updateActiveSettings({ [key]: Math.max(0, value - step(e)) } as any)}
                            >▼</button>
                            <input
                              type="number" min={0} step={1}
                              value={value}
                              onChange={e => updateActiveSettings({ [key]: Math.max(0, Number(e.target.value) || 0) } as any)}
                            />
                            <button
                              type="button" className="ssf-nudge-btn"
                              title={`Increase ${axis} (Shift = +5, Alt = +10)`}
                              onClick={e => updateActiveSettings({ [key]: Math.max(0, value + step(e)) } as any)}
                            >▲</button>
                          </div>
                        </div>
                      );
                    })}
                    <label className="ssf-coord-row">
                      <span>Width</span>
                      <input type="number" min={20} value={Math.round(activeSettings.width)} onChange={e => updateActiveSettings({ width: Math.max(20, Number(e.target.value) || 20) })} />
                    </label>
                    <label className="ssf-coord-row">
                      <span>Height</span>
                      <input type="number" min={20} value={Math.round(activeSettings.height)} onChange={e => updateActiveSettings({ height: Math.max(20, Number(e.target.value) || 20) })} />
                    </label>

                    <div className="ssf-coord-hint">
                      Drag the box, or click ▲/▼ to nudge by 1pt
                      (Shift = 5, Alt = 10). When the signature box on the
                      preview has focus, the keyboard arrow keys also nudge.
                    </div>

                    <button type="button" className="ssf-reset-btn" onClick={() => updateActiveSettings(DEFAULTS)}>
                      Reset to default
                    </button>
                  </>
                )}

              </aside>
            </div>
          )}

        </div>

        {/* ── Footer ── */}
        <div className="ssf-foot">
          <div className="ssf-foot-left">
            {/* Back only for a standalone launch that started at step 1. */}
            {step === 2 && !singleStepFlow && (
              <button type="button" className="ssf-btn ssf-btn-ghost" onClick={() => setStep(1)} disabled={sending}>← Back</button>
            )}
          </div>
          <div className="ssf-foot-right">
            <button type="button" className="ssf-btn ssf-btn-ghost" onClick={onClose} disabled={sending}>Cancel</button>
            {step === 1 && (
              <button type="button" className="ssf-btn ssf-btn-primary" disabled={!step1Valid} onClick={() => setStep(2)}>
                Next: Preview →
              </button>
            )}
            {step === 2 && (() => {
              // Block Send when a role-mode party has no email; the backend would 422 anyway.
              const unmapped = roleMode
                ? roleSigners.filter(s => !s.email)
                : [];
              const blocked = roleMode && (
                roleSigners.length === 0 || unmapped.length > 0
              );
              const tooltip = unmapped.length > 0
                ? `Cannot send — missing: ${unmapped.map(s => s.role === 'buyer' ? 'Customer' : s.role === 'consignee' ? 'Consignee' : 'Supplier').join(', ')}`
                : undefined;
              // Keep Send disabled until the preview (and its signature marker) is ready.
              const pdfLoading = step === 2 && !pdfRenderReady;
              return (
                <button
                  type="button"
                  className="ssf-btn ssf-btn-primary"
                  disabled={sending || blocked || pdfLoading}
                  onClick={send}
                  title={pdfLoading ? 'Preparing the document preview…' : tooltip}
                >
                  {sending ? <><span className="ssf-spin" /> Sending…</>
                    : pdfLoading ? <><span className="ssf-spin" /> Preparing document…</>
                    : isAgreement
                      ? `Send Agreement${selectedDocs.length > 1 ? `s (${selectedDocs.length})` : ''} for Signature`
                      : `Send for Signature (${selectedDocs.length})`}
                </button>
              );
            })()}
          </div>
        </div>

        <ClmInsertTableModal
          open={tablePickerOpen}
          onClose={() => setTablePickerOpen(false)}
          onInsert={(html) => { insertIntoBody(html); setTablePickerOpen(false); }}
        />
        <ClmInsertHrModal
          open={hrPickerOpen}
          onClose={() => setHrPickerOpen(false)}
          onInsert={(html) => { insertIntoBody(html); setHrPickerOpen(false); }}
        />
        <ClmInsertPlaceholderModal
          open={placeholderPickerOpen}
          // Placeholder tabs follow the doc's side: Supplier for vendors, Customer + Consignee otherwise.
          allowedParties={modelName === 'Vendor' ? ['supplier'] : ['customer', 'consignee']}
          // Live body (override, else saved) for the one-product-table guard.
          documentHtml={activeDocId
            ? (contentOverrides[activeDocId] ?? docs.find(d => d.id === activeDocId)?.content ?? '')
            : ''}
          onClose={() => setPlaceholderPickerOpen(false)}
          onInsert={(token) => { insertIntoBody(token, /^\s*</.test(token) ? 'html' : 'text'); setPlaceholderPickerOpen(false); }}
          /* The editor is one-way bound, so set innerHTML directly and record the override. */
          onReplaceDocumentHtml={(html) => {
            if (!activeDocId) return;
            if (contentEditorRef.current) contentEditorRef.current.innerHTML = html;
            setContentOverrides(prev => ({ ...prev, [activeDocId]: html }));
            setPlaceholderPickerOpen(false);
          }}
        />

        {clausePickerOpen && (
          <ClmClauseInsertPanel
            onClose={() => setClausePickerOpen(false)}
            onInsert={(html) => { insertIntoBody(html); setClausePickerOpen(false); }}
          />
        )}
      </div>

      {editingShell && activeDocId && (() => {
        const activeDoc = docs.find(d => d.id === activeDocId);
        // seededBody is read only on open; the editor is one-way bound so typing never loses the caret.
        const commit = () => {
          setHeaderOverrides(prev => ({ ...prev, [activeDocId]: pendingHeader }));
          setFooterOverrides(prev => ({ ...prev, [activeDocId]: pendingFooter }));
          setEditingShell(false);
          // contentOverrides is already synced on every keystroke.
        };
        // Title clipped to 39 chars so it can't push the buttons off; full text on hover.
        const headTitleFull = `${activeDoc?.code ?? ''} · ${activeDoc?.name ?? 'Trade Document'}`;
        const headTitle = headTitleFull.length > 39
          ? headTitleFull.slice(0, 39).trimEnd() + '…'
          : headTitleFull;
        return (
          <div className="ssf-edit-overlay">
            <style>{SSF_EDIT_CSS}</style>
            <div className="ssf-edit-shell" onMouseDown={e => e.stopPropagation()}>
              <div className="ssf-edit-head">
                <div>
                  <div className="ssf-edit-head-label">EDIT LAYOUT</div>
                  {/* zIndex must clear .ssf-edit-overlay (265000) or the tooltip renders behind it. */}
                  <Tooltip
                    label={headTitleFull}
                    position="bottom"
                    disabled={headTitleFull.length <= 39}
                    zIndex={266000}
                  >
                    <div className="ssf-edit-head-title">{headTitle}</div>
                  </Tooltip>
                </div>
                <div className="ssf-edit-head-actions">
                  <button type="button" className="ssf-edit-btn ssf-edit-btn-ghost" onClick={() => setEditingShell(false)}>Cancel</button>
                  <button type="button" className="ssf-edit-btn ssf-edit-btn-primary" onClick={commit}>Save &amp; Reload Preview</button>
                </div>
              </div>
              <div className="ssf-edit-hint">
                Click the header / footer band to edit colours, title, logo, and page-number style. Drag the logo / title inside the header. Use the toolbar to format body text — highlight, colour, alignment, lists, lines, tables, placeholders. Changes apply only to this send — the saved draft is untouched.
              </div>

              <div className="ssf-edit-toolbar-wrap">
                <ClmRichTextToolbar
                  editorRef={contentEditorRef}
                  onChange={syncBodyFromEditor}
                  onStashSelection={stashContentSelection}
                  onInsertTable={() => setTablePickerOpen(true)}
                  onInsertHr={() => setHrPickerOpen(true)}
                  onInsertPlaceholder={() => setPlaceholderPickerOpen(true)}
                  onInsertClause={() => setClausePickerOpen(true)}
                />
              </div>

              <div className="ssf-edit-canvas">
                <HeaderFooterPanel
                  header={pendingHeader} setHeader={setPendingHeader}
                  footer={pendingFooter} setFooter={setPendingFooter}
                  uploadLogoEndpoint="/clm/trade-doc-library/upload-header-logo"
                >
                  <div
                    ref={contentEditorRef}
                    contentEditable
                    suppressContentEditableWarning
                    className="ssf-edit-body"
                    onInput={(e) => {
                      const html = (e.target as HTMLElement).innerHTML;
                      setContentOverrides(prev => ({ ...prev, [activeDocId]: html }));
                    }}
                  />
                </HeaderFooterPanel>
              </div>
            </div>
          </div>
        );
      })()}
    </div>,
    document.body,
  );
}

/* Edit Layout popup: above the shell (265000), below the Insert Table dialog (270000). */
const SSF_EDIT_CSS = `
.ssf-edit-overlay {
  position: fixed; inset: 0; z-index: 265000;
  background: rgba(7, 30, 50, .58);
  backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center;
  padding: 24px;
  font-family: var(--font-sans);
}
.ssf-edit-shell {
  width: 100%; max-width: 1000px;
  height: calc(100vh - 48px);
  background: #f3f4f6;
  border-radius: 14px;
  box-shadow: 0 24px 48px rgba(15, 23, 42, .35);
  display: flex; flex-direction: column;
  overflow: hidden;
}
.ssf-edit-head {
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px;
  padding: 14px 18px;
  background: linear-gradient(135deg, #0d9488 0%, #14b8a6 60%, #5eead4 100%);
  color: #fff;
}
.ssf-edit-head-label { font-size: 10.5px; font-weight: 800; letter-spacing: 0.4px; opacity: 0.85; }
.ssf-edit-head-title { font-size: 15px; font-weight: 800; margin-top: 2px; }
.ssf-edit-head-actions { display: inline-flex; gap: 8px; align-items: center; }
.ssf-edit-btn {
  padding: 9px 14px; border-radius: 8px; font-size: 12.5px; font-weight: 700;
  border: 1px solid transparent; cursor: pointer;
  display: inline-flex; align-items: center; gap: 6px;
}
.ssf-edit-btn-ghost   { background: rgba(255,255,255,0.18); color: #fff; border-color: rgba(255,255,255,0.30); }
.ssf-edit-btn-ghost:hover { background: rgba(255,255,255,0.28); }
.ssf-edit-btn-primary { background: #fff; color: #047857; }
.ssf-edit-btn-primary:hover { background: #ecfdf5; }
.ssf-edit-hint {
  padding: 10px 18px;
  background: #ecfeff; color: #0e7490;
  font-size: 11.5px; font-weight: 600;
  border-bottom: 1px solid #cffafe;
}
.ssf-edit-toolbar-wrap {
  padding: 10px 18px 0;
  background: #f3f4f6;
  border-bottom: 1px solid #e5e7eb;
}
/* Wrap the shared toolbar instead of scrolling it; this modal is narrower. */
.ssf-edit-toolbar-wrap .rtb-bar {
  flex-wrap: wrap;
  overflow-x: visible;
  row-gap: 6px;
}
/* Break after the third separator (the only spans in the bar) so rows split on a group. */
.ssf-edit-toolbar-wrap .rtb-bar > span.rtb-sep:nth-of-type(3) {
  flex-basis: 100%;
  width: 100%;
  height: 0;
  margin: 0;
  background: transparent;
}
.ssf-edit-canvas {
  flex: 1; min-height: 0; overflow-y: auto;
  padding: 22px;
  background: #e5e7eb;
}
.ssf-edit-body {
  min-height: 320px;
  outline: none;
  font-size: 12.5px;
  line-height: 1.55;
  color: #1f2937;
  /* Wide product tables scroll sideways instead of being clipped. */
  overflow-x: auto;
}
.ssf-edit-body::-webkit-scrollbar { height: 8px; }
.ssf-edit-body::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 999px; }
.ssf-edit-body::-webkit-scrollbar-track { background: transparent; }
.ssf-edit-body:focus { outline: 2px solid #14b8a6; outline-offset: 4px; border-radius: 4px; }
[data-bs-theme="dark"] .ssf-edit-shell  { background: var(--vz-secondary-bg); }
[data-bs-theme="dark"] .ssf-edit-canvas { background: var(--vz-body-bg); }
[data-bs-theme="dark"] .ssf-edit-body   { color: var(--vz-body-color); }
`;

type SigMarkerParty = 'customer' | 'consignee' | 'supplier';

/** Find each «CBC-SIG-{PARTY}-9417» marker in the preview PDF and return Zoho coords
 *  (top-left origin, 0-based page). Text runs are joined since DomPDF can split a marker. */
async function detectSignatureMarkers(
  blob: Blob,
  parties: SigMarkerParty[],
  onPageCount?: (n: number) => void,
): Promise<Partial<Record<SigMarkerParty, Partial<DocSettings>>>> {
  const result: Partial<Record<SigMarkerParty, Partial<DocSettings>>> = {};
  if (parties.length === 0) return result;

  const buffer = await blob.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  onPageCount?.(pdf.numPages);

  // Sig-box is 220x80 CSS px = 165x60pt (DomPDF 96dpi -> 72pt/in).
  const BOX_WIDTH_PT  = 165;
  const BOX_HEIGHT_PT = 60;
  // The marker is anchored at the box's top-left, so its baseline sits ~0.4pt below the box top.
  const BASELINE_TO_BOX_TOP_PT = 0.5;

  try {
    for (let pageIdx = 1; pageIdx <= pdf.numPages; pageIdx++) {
      // Short-circuit once every requested party is located.
      const remaining = parties.filter(p => !(p in result));
      if (remaining.length === 0) break;

      const page = await pdf.getPage(pageIdx);
      const viewport = page.getViewport({ scale: 1 });
      const pageHeight = viewport.height;

      const content = await page.getTextContent();
      // Build a flat string and a parallel array of (charIndex → item) so
      // we can resolve a regex hit back to a positioned text item.
      let joined = '';
      const charToItem: number[] = [];
      const items = content.items as Array<{ str: string; transform: number[] }>;
      items.forEach((it, idx) => {
        joined += it.str;
        for (let i = 0; i < it.str.length; i++) charToItem.push(idx);
      });

      for (const party of remaining) {
        const re = new RegExp(`«CBC-SIG-${party.toUpperCase()}-9417»`, 'i');
        const m = re.exec(joined);
        if (!m || m.index == null) continue;

        const hitItem = items[charToItem[m.index]];
        if (!hitItem) continue;

        // transform = [a, b, c, d, e, f] where (e, f) is the baseline
        // origin in PDF user-space (bottom-left origin).
        const xBaseline = hitItem.transform[4];
        const yBaseline = hitItem.transform[5];

        // PDF.js → Zoho (top-left origin):
        //   baseline-from-top = pageHeight − baselineInPdfCoords
        //   box-top-from-top   = baseline-from-top − BASELINE_TO_BOX_TOP_PT
        const baselineFromTop = pageHeight - yBaseline;
        const yZoho           = Math.max(0, baselineFromTop - BASELINE_TO_BOX_TOP_PT);

        result[party] = {
          page:   pageIdx - 1,
          x:      Math.max(0, xBaseline),
          y:      yZoho,
          width:  BOX_WIDTH_PT,
          height: BOX_HEIGHT_PT,
        };
      }
    }
  } finally {
    pdf.destroy();
  }
  return result;
}

export const SSF_CSS = `
.ssf-overlay {
  position: fixed; inset: 0; z-index: 260000;
  background: rgba(7, 30, 50, .55);
  backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center;
  padding: 18px;
  animation: ssfFade .18s ease both;
  font-family: var(--font-sans);
}
@keyframes ssfFade { from { opacity: 0 } to { opacity: 1 } }
@keyframes ssfSpin { to { transform: rotate(360deg) } }
/* Small inline spinner for buttons. */
.ssf-spin {
  display: inline-block; width: 15px; height: 15px; vertical-align: -2px;
  border: 2px solid currentColor; border-top-color: transparent;
  border-radius: 50%; animation: ssfSpin .7s linear infinite;
}
/* Full-page blocking loader shown while a Send request is in flight. */
.ssf-page-loader {
  position: fixed; inset: 0; z-index: 3000;
  background: rgba(15,23,42,.55); backdrop-filter: blur(3px);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px;
}
.ssf-page-loader .ssf-spin { width: 44px; height: 44px; border-width: 4px; color: #fff; }
.ssf-page-loader-text { color: #fff; font-weight: 700; font-size: 15px; letter-spacing: .2px; }

.ssf-shell {
  width: 100%; max-width: 1200px; height: calc(100vh - 36px);
  display: flex; flex-direction: column;
  border-radius: 18px; overflow: hidden;
  background: #fff;
  box-shadow: 0 28px 70px rgba(15, 23, 42, .50), 0 0 0 1px rgba(99, 102, 241, .15);
}

.ssf-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 16px 22px;
  background: linear-gradient(110deg, #4338ca 0%, #6366f1 60%, #8b5cf6 100%);
  color: #fff;
  flex-shrink: 0;
}
.ssf-head-left { display: inline-flex; align-items: center; gap: 14px; min-width: 0; }
.ssf-head-ico {
  width: 42px; height: 42px; border-radius: 12px;
  background: rgba(255,255,255,.18); border: 1.5px solid rgba(255,255,255,.28);
  display: inline-flex; align-items: center; justify-content: center;
}
.ssf-head-label { font-size: 10px; font-weight: 800; letter-spacing: .14em; color: rgba(255,255,255,.78); }
.ssf-head-title { font-size: 17px; font-weight: 800; letter-spacing: -.01em; margin-top: 2px; }
.ssf-head-sub   { font-size: 11px; color: rgba(255,255,255,.78); margin-top: 1px; }
.ssf-close {
  width: 34px; height: 34px; border-radius: 9px;
  background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.22);
  color: #fff; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  transition: background .15s ease, transform .15s ease;
}
.ssf-close:hover { background: rgba(255,255,255,.26); transform: rotate(90deg); }

.ssf-steps {
  display: flex; align-items: center; gap: 0;
  padding: 12px 22px;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
  flex-shrink: 0;
}
.ssf-step {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 6px 14px;
  font-size: 12.5px; font-weight: 600; color: #94a3b8;
}
.ssf-step:not(:last-child)::after {
  content: ''; display: inline-block; width: 60px; height: 1px;
  background: #cbd5e1; margin-left: 4px;
}
.ssf-step.is-active { color: #4338ca; }
.ssf-step.is-done   { color: #16a34a; }
.ssf-step-num {
  width: 22px; height: 22px; border-radius: 50%;
  background: #e2e8f0; color: #475569;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 800;
}
.ssf-step.is-active .ssf-step-num { background: #4338ca; color: #fff; }
.ssf-step.is-done   .ssf-step-num { background: #16a34a; color: #fff; }

.ssf-body { flex: 1; min-height: 0; overflow: hidden; display: flex; }
.ssf-step1 {
  flex: 1; overflow-y: auto; padding: 18px 22px;
  display: flex; flex-direction: column; gap: 18px;
  background: #fafbff;
}
.ssf-step2 {
  flex: 1; min-height: 0; display: grid;
  grid-template-columns: 220px 1fr 280px;
  background: #f1f5f9;
}

.ssf-block {
  background: #fff; border: 1px solid #e2e8f0; border-radius: 12px;
  padding: 16px 18px;
  box-shadow: 0 1px 2px rgba(15,23,42,.04);
}
.ssf-block-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.ssf-block-title { font-size: 14px; font-weight: 800; color: #0f172a; }
.ssf-block-sub   { font-size: 12px; color: #64748b; margin-top: 2px; }
.ssf-counter {
  background: #eef2ff; color: #4338ca; padding: 4px 10px; border-radius: 999px;
  font-size: 11px; font-weight: 700;
}

.ssf-doc-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
.ssf-doc-card {
  display: flex; align-items: flex-start; gap: 10px;
  padding: 12px; border-radius: 10px;
  border: 1.5px solid #e2e8f0; background: #fff;
  cursor: pointer; transition: all .15s ease;
}
.ssf-doc-card:hover { border-color: #cbd5e1; }
.ssf-doc-card.is-checked { border-color: #4338ca; background: linear-gradient(180deg, #fff 0%, #eef2ff 100%); }
.ssf-doc-card input { margin-top: 3px; accent-color: #4338ca; }
.ssf-doc-card-body { min-width: 0; flex: 1; }
.ssf-doc-card-code { font-family: 'Geist Mono', ui-monospace, monospace; font-size: 10.5px; font-weight: 800; color: #4338ca; letter-spacing: .04em; }
.ssf-doc-card-title { font-size: 13px; font-weight: 700; color: #0f172a; margin-top: 2px; line-height: 1.35; }
.ssf-doc-card-meta { display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
.ssf-chip { background: #ecfeff; color: #0e7490; padding: 2px 8px; border-radius: 6px; font-size: 10.5px; font-weight: 600; }
.ssf-chip-muted { background: #f1f5f9; color: #64748b; }

.ssf-loading, .ssf-empty {
  padding: 22px; text-align: center; color: #64748b; font-size: 13px;
  background: #f8fafc; border-radius: 10px; border: 1px dashed #cbd5e1;
}

.ssf-add-btn {
  background: #eef2ff; border: 1px solid #c7d2fe; color: #4338ca;
  padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 700; cursor: pointer;
}
.ssf-add-btn:disabled { opacity: .5; cursor: not-allowed; }

.ssf-signers { display: flex; flex-direction: column; gap: 8px; }
.ssf-signer-row {
  display: grid; grid-template-columns: 32px 1fr 1fr 30px; gap: 8px; align-items: center;
}
.ssf-signer-order {
  width: 28px; height: 28px; border-radius: 8px;
  background: #4338ca; color: #fff;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 12px; font-weight: 800;
}
.ssf-signer-row input {
  height: 36px; padding: 0 10px;
  border: 1.5px solid #e2e8f0; border-radius: 8px; background: #fff;
  font-size: 13px; color: #0f172a;
}
.ssf-signer-row input:focus { border-color: #4338ca; outline: none; box-shadow: 0 0 0 3px rgba(67,56,202,.12); }
.ssf-signer-remove {
  width: 30px; height: 30px; border-radius: 8px;
  background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c;
  cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
}

.ssf-options { margin-top: 12px; padding-top: 12px; border-top: 1px dashed #e2e8f0; display: flex; flex-direction: column; gap: 10px; }
.ssf-checkbox { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: #334155; cursor: pointer; }
.ssf-checkbox input { accent-color: #4338ca; }
.ssf-inline label { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: #334155; }
.ssf-inline input {
  height: 32px; width: 80px; padding: 0 10px;
  border: 1.5px solid #e2e8f0; border-radius: 8px; background: #fff;
  font-size: 13px;
}
.ssf-notes-label { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; color: #475569; }
.ssf-notes-label textarea {
  border: 1.5px solid #e2e8f0; border-radius: 8px; background: #fff;
  padding: 8px 10px; font: inherit; font-size: 13px; color: #0f172a; resize: vertical;
}

/* Step 2 */
.ssf-doc-rail { background: #fff; border-right: 1px solid #e2e8f0; padding: 14px 10px; overflow-y: auto; }
.ssf-rail-head { font-size: 10.5px; font-weight: 800; color: #64748b; letter-spacing: .14em; text-transform: uppercase; margin-bottom: 8px; padding: 0 4px; }
.ssf-rail-item {
  width: 100%; text-align: left;
  display: flex; flex-direction: column; gap: 2px;
  padding: 10px 12px; border-radius: 9px;
  background: transparent; border: 1.5px solid transparent; color: #475569;
  cursor: pointer; transition: all .15s ease;
  margin-bottom: 6px;
}
.ssf-rail-item:hover { background: #f1f5f9; }
.ssf-rail-item.is-active { background: #eef2ff; border-color: #c7d2fe; }
.ssf-rail-code { font-family: 'Geist Mono', ui-monospace, monospace; font-size: 10.5px; font-weight: 800; color: #4338ca; }
.ssf-rail-name { font-size: 12.5px; font-weight: 600; color: #0f172a; line-height: 1.3; }

/* flex-start, not center: a tall wrapper would be clipped at both ends; it scrolls instead. */
.ssf-preview-pane { background: #cbd5e1; display: flex; align-items: flex-start; justify-content: center; padding: 16px; overflow-y: auto; }
/* A4 aspect ratio keeps the px-to-pt scale uniform on both axes. */
.ssf-preview-wrap {
  position: relative;
  width: 100%; max-width: 560px;
  aspect-ratio: 595 / 842;
  background: #fff;
  box-shadow: 0 12px 32px rgba(15, 23, 42, .25);
  border-radius: 4px;
  overflow: hidden;
  user-select: none;
}
/* "Rendering preview…" overlay over the blank canvas. */
.ssf-preview-state { color: #475569; font-size: 13px; padding: 32px; }
.ssf-pagenav-float {
  display: flex; justify-content: center;
  margin-bottom: 6px;
}
.ssf-pagenav-side { position: sticky; top: 50%; height: 0; width: 100%; max-width: 560px; z-index: 7; pointer-events: none; }
.ssf-pagenav-arrow {
  position: absolute; top: 0; transform: translateY(-50%); pointer-events: auto;
  width: 36px; height: 36px; border-radius: 50%; border: 1.5px solid #4f46e5;
  background: #4f46e5; color: #fff; font-size: 20px; line-height: 1;
  cursor: pointer; box-shadow: 0 3px 10px rgba(79,70,229,.35);
  display: flex; align-items: center; justify-content: center;
}
.ssf-pagenav-arrow:hover:not(:disabled) { background: #4338ca; border-color: #4338ca; }
.ssf-pagenav-arrow:disabled { opacity: .35; cursor: not-allowed; }
.ssf-pn-left { left: -52px; } .ssf-pn-right { right: -52px; }
[data-bs-theme="dark"] .ssf-pagenav-arrow { background: #6366f1; border-color: #6366f1; color: #fff; }
[data-bs-theme="dark"] .ssf-pagenav-arrow:hover:not(:disabled) { background: #4f46e5; }
.ssf-pagenav-label {
  font-size: 11px; font-weight: 700; color: #475569; text-align: center;
  padding: 2px 10px; border-radius: 20px;
  background: rgba(255,255,255,.75); border: 1px solid #cbd5e1;
}
[data-bs-theme="dark"] .ssf-pagenav-label { color: #cbd5e1; }
/* Page navigator (Prev / page X of Y / Next) above the canvas preview. */
.ssf-pagenav-float {
  display: flex; justify-content: center;
  margin-bottom: 6px;
}
.ssf-pagenav-side { position: sticky; top: 50%; height: 0; width: 100%; max-width: 560px; z-index: 7; pointer-events: none; }
.ssf-pagenav-arrow {
  position: absolute; top: 0; transform: translateY(-50%); pointer-events: auto;
  width: 36px; height: 36px; border-radius: 50%; border: 1.5px solid #4f46e5;
  background: #4f46e5; color: #fff; font-size: 20px; line-height: 1;
  cursor: pointer; box-shadow: 0 3px 10px rgba(79,70,229,.35);
  display: flex; align-items: center; justify-content: center;
}
.ssf-pagenav-arrow:hover:not(:disabled) { background: #4338ca; border-color: #4338ca; }
.ssf-pagenav-arrow:disabled { opacity: .35; cursor: not-allowed; }
.ssf-pn-left { left: -52px; } .ssf-pn-right { right: -52px; }
[data-bs-theme="dark"] .ssf-pagenav-arrow { background: #6366f1; border-color: #6366f1; color: #fff; }
[data-bs-theme="dark"] .ssf-pagenav-arrow:hover:not(:disabled) { background: #4f46e5; }
.ssf-pagenav-label {
  font-size: 11px; font-weight: 700; color: #475569; text-align: center;
  padding: 2px 10px; border-radius: 20px;
  background: rgba(255,255,255,.75); border: 1px solid #cbd5e1;
}
[data-bs-theme="dark"] .ssf-pagenav-label { color: #cbd5e1; }

/* The corner handle is a child so its pointerdown resizes; anywhere else moves. */
.ssf-sig-overlay {
  position: absolute;
  z-index: 10;
  background: rgba(99, 102, 241, .22);
  border: 2px dashed #4338ca;
  border-radius: 4px;
  cursor: move;
  display: flex; align-items: center; justify-content: center;
  box-shadow: 0 4px 12px rgba(67, 56, 202, .25);
  touch-action: none;
}
.ssf-sig-label {
  color: #4338ca; font-size: 11px; font-weight: 800;
  text-shadow: 0 1px 0 rgba(255,255,255,.8);
  letter-spacing: .04em; text-transform: uppercase;
  pointer-events: none;
}
.ssf-sig-page {
  position: absolute; top: 2px; left: 4px;
  font-size: 9px; color: #4338ca; opacity: .8; font-weight: 700;
  pointer-events: none;
}
.ssf-sig-resize {
  position: absolute; right: -1px; bottom: -1px;
  width: 14px; height: 14px;
  background: #4338ca; border: 2px solid #fff;
  border-radius: 3px;
  cursor: nwse-resize;
  touch-action: none;
}

/* ── Multi-signer: signer tabs, one colour dot per role. */
.ssf-signer-tabs {
  display: inline-flex; gap: 6px;
  margin: 0 auto 6px;
  padding: 3px;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
}
.ssf-signer-tab {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 12px;
  background: transparent; border: 0;
  font-family: inherit; font-size: 12px; font-weight: 700;
  color: #475569; cursor: pointer;
  border-radius: 7px;
  transition: background .15s ease, color .15s ease;
}
.ssf-signer-tab:hover { background: #f1f5f9; color: #0f172a; }
.ssf-signer-tab.is-on { background: #eef2ff; color: #4338ca; }
.ssf-signer-tab-name {
  font-weight: 500; color: #94a3b8; max-width: 140px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ssf-signer-tab.is-on .ssf-signer-tab-name { color: #6366f1; }

/* Role colours: buyer indigo, consignee teal, supplier amber. */
.ssf-signer-dot {
  display: inline-block; width: 8px; height: 8px;
  border-radius: 50%;
  vertical-align: middle;
}
.ssf-signer-dot-buyer     { background: #4338ca; }
.ssf-signer-dot-consignee { background: #0d9488; }
.ssf-signer-dot-supplier  { background: #d97706; }

/* Per-role tints for the active box; .is-dim fades inactive ones. */
.ssf-sig-overlay-buyer.is-active     { border-color: #4338ca; background: rgba(99, 102, 241, .22); }
.ssf-sig-overlay-consignee.is-active { border-color: #0d9488; background: rgba(20, 184, 166, .22); }
.ssf-sig-overlay-supplier.is-active  { border-color: #d97706; background: rgba(245, 158, 11, .22); }

.ssf-sig-overlay.is-dim {
  border-style: dashed;
  border-width: 2px;
  opacity: 0.75;
  cursor: pointer;
}
.ssf-sig-overlay-buyer.is-dim     { border-color: #4338ca; background: rgba(67, 56, 202, .10); }
.ssf-sig-overlay-consignee.is-dim { border-color: #0d9488; background: rgba(13, 148, 136, .10); }
.ssf-sig-overlay-supplier.is-dim  { border-color: #d97706; background: rgba(217, 119, 6, .10); }
.ssf-sig-overlay.is-dim:hover { opacity: 1; }
.ssf-sig-overlay.is-dim::before {
  content: 'drag to position';   /* single press now selects AND drags */
  position: absolute;
  bottom: -18px; left: 0;
  font-size: 9px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase;
  color: #64748b;
  pointer-events: none;
}

/* Signer banner above the preview. */
.ssf-signer-banner {
  width: 100%; max-width: 560px;
  padding: 5px 10px;
  margin: 0 auto 6px;
  border-radius: 8px;
  font-size: 12px; line-height: 1.4;
  background: #ecfeff; border: 1px solid #67e8f9;
  color: #0e7490;
  text-align: center;
}
.ssf-banner-warn { color: #92400e; }
.ssf-signer-banner:has(.ssf-banner-warn) {
  background: #fef3c7; border-color: #fde68a;
}
.ssf-banner-ok { color: #047857; }
.ssf-signer-banner:has(.ssf-banner-ok) {
  background: #ecfdf5; border-color: #a7f3d0;
}

/* Unmapped signer tab: strikethrough + amber border. */
.ssf-signer-tab.is-unmapped {
  border: 1.5px dashed #f59e0b;
  background: #fffbeb;
  color: #b45309;
}
.ssf-signer-tab.is-unmapped .ssf-signer-tab-name { text-decoration: line-through; }

.ssf-coord-pane { background: #fff; border-left: 1px solid #e2e8f0; padding: 14px 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
.ssf-coord-help { font-size: 11.5px; color: #64748b; line-height: 1.45; }
.ssf-coord-help code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 10.5px; color: #4338ca; }

/* Recipient mini-card at the bottom of the coord pane. */
.ssf-recipient-card {
  margin-top: 10px; padding: 10px 12px;
  background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;
}
.ssf-recipient-h { font-size: 9.5px; font-weight: 800; color: #64748b; letter-spacing: .14em; text-transform: uppercase; }
.ssf-recipient-name { font-size: 13px; font-weight: 700; color: #0f172a; margin-top: 4px; overflow-wrap: anywhere; word-break: break-word; }
.ssf-recipient-email { font-size: 11.5px; color: #64748b; margin-top: 2px; word-break: break-all; }

.ssf-coord-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12.5px; color: #334155; }
.ssf-coord-row span { font-weight: 600; min-width: 60px; }
.ssf-coord-row input {
  width: 90px; height: 30px; padding: 0 8px;
  border: 1.5px solid #e2e8f0; border-radius: 7px; background: #fff;
  font-size: 12.5px; color: #0f172a; text-align: right;
}
.ssf-coord-row input:focus { border-color: #4338ca; outline: none; box-shadow: 0 0 0 3px rgba(67,56,202,.12); }
.ssf-coord-row-nudge .ssf-coord-nudge-group {
  display: inline-flex; align-items: center; gap: 2px;
}
.ssf-coord-row-nudge input {
  width: 60px; text-align: center; border-radius: 0;
  border-left-width: 0; border-right-width: 0;
}
.ssf-nudge-btn {
  width: 26px; height: 30px;
  background: #fff; border: 1.5px solid #e2e8f0; color: #475569;
  font-size: 11px; font-weight: 700; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
}
.ssf-nudge-btn:first-child { border-radius: 7px 0 0 7px; }
.ssf-nudge-btn:last-child  { border-radius: 0 7px 7px 0; }
.ssf-nudge-btn:hover { background: #eef2ff; color: #4338ca; border-color: #c7d2fe; }
.ssf-coord-hint {
  font-size: 10.5px; color: #94a3b8; line-height: 1.4;
  padding: 6px 8px; background: #f8fafc; border-radius: 6px;
  border: 1px dashed #e2e8f0;
}
/* Box chips use classes, not inline styles, so dark mode can re-tint them. */
.ssf-box-chip {
  padding: 4px 10px; border-radius: 8px; font-size: 11px; font-weight: 700; cursor: pointer;
  border: 1.5px solid #e2e8f0; background: #fff; color: #475569;
}
.ssf-box-chip.is-on { border-color: #7c3aed; background: linear-gradient(135deg,#ede9fe,#ddd6fe); color: #5b21b6; }
.ssf-box-add { border: 1.5px dashed #a78bfa; background: #faf5ff; color: #7c3aed; }
/* Focus ring only after the overlay is clicked (enables arrow-key nudge). */
.ssf-sig-overlay:focus { outline: 2px solid #4338ca; outline-offset: 2px; }
.ssf-reset-btn {
  margin-top: 6px;
  background: #f8fafc; border: 1px solid #cbd5e1; color: #475569;
  padding: 6px 10px; border-radius: 7px; font-size: 11.5px; font-weight: 600; cursor: pointer;
}

/* Footer */
.ssf-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 14px 22px;
  background: #fff; border-top: 1px solid #e2e8f0;
  flex-shrink: 0;
}
.ssf-foot-right { display: inline-flex; gap: 10px; }
.ssf-btn {
  padding: 9px 18px; border-radius: 9px; font-size: 13px; font-weight: 700;
  cursor: pointer; transition: all .15s ease; border: 1.5px solid transparent;
}
.ssf-btn-ghost { background: #fff; border-color: #cbd5e1; color: #334155; }
.ssf-btn-ghost:hover:not(:disabled) { background: #f8fafc; border-color: #94a3b8; }
.ssf-btn-primary { background: linear-gradient(110deg, #4338ca 0%, #6366f1 100%); color: #fff; }
.ssf-btn-primary:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 6px 14px rgba(67,56,202,.30); }
.ssf-btn:disabled { opacity: .5; cursor: not-allowed; }

@media (max-width: 980px) {
  .ssf-step2 { grid-template-columns: 1fr; grid-template-rows: auto 1fr auto; }
  .ssf-doc-rail, .ssf-coord-pane { border: 0; border-bottom: 1px solid #e2e8f0; }
  .ssf-doc-grid { grid-template-columns: 1fr; }
}

[data-bs-theme="dark"] .ssf-shell { background: #0f172a; }
[data-bs-theme="dark"] .ssf-steps { background: #0b1220; border-bottom-color: #1e293b; }
[data-bs-theme="dark"] .ssf-step1 { background: #0b1220; }
[data-bs-theme="dark"] .ssf-step2 { background: #0b1220; }
[data-bs-theme="dark"] .ssf-block { background: #1e293b; border-color: #334155; }
[data-bs-theme="dark"] .ssf-block-title { color: #e2e8f0; }
[data-bs-theme="dark"] .ssf-block-sub { color: #94a3b8; }
[data-bs-theme="dark"] .ssf-doc-card { background: #0f172a; border-color: #334155; }
[data-bs-theme="dark"] .ssf-doc-card.is-checked { background: linear-gradient(180deg, #0f172a 0%, rgba(99,102,241,.18) 100%); border-color: #6366f1; }
[data-bs-theme="dark"] .ssf-doc-card-title { color: #e2e8f0; }
[data-bs-theme="dark"] .ssf-signer-row input { background: #0f172a; border-color: #334155; color: #e2e8f0; }
[data-bs-theme="dark"] .ssf-doc-rail, [data-bs-theme="dark"] .ssf-coord-pane { background: #1e293b; border-color: #334155; }
[data-bs-theme="dark"] .ssf-rail-name { color: #e2e8f0; }

/* Signature Position panel, dark mode: #e2e8f0 for text, #94a3b8 for labels (4.5:1+). */
[data-bs-theme="dark"] .ssf-rail-head       { color: #94a3b8; }
[data-bs-theme="dark"] .ssf-coord-help      { color: #94a3b8; }
[data-bs-theme="dark"] .ssf-coord-help code { background: #1e293b; color: #a5b4fc; }
[data-bs-theme="dark"] .ssf-recipient-h     { color: #94a3b8; }
[data-bs-theme="dark"] .ssf-recipient-email { color: #94a3b8; }
[data-bs-theme="dark"] .ssf-coord-hint      { color: #94a3b8; }
[data-bs-theme="dark"] .ssf-coord-hint      { background: #0f172a; border-color: #334155; }
[data-bs-theme="dark"] .ssf-box-chip        { background: #0f172a; border-color: #334155; color: #cbd5e1; }
[data-bs-theme="dark"] .ssf-box-chip:hover  { border-color: #475569; color: #f1f5f9; }
[data-bs-theme="dark"] .ssf-box-chip.is-on  { background: rgba(139,92,246,.22); border-color: #8b5cf6; color: #ddd6fe; }
[data-bs-theme="dark"] .ssf-box-add         { background: rgba(139,92,246,.08); border-color: rgba(167,139,250,.55); color: #c4b5fd; }
[data-bs-theme="dark"] .ssf-box-add:hover   { background: rgba(139,92,246,.16); color: #ddd6fe; }
/* The row's own text (labels, "signs in" line) inherits from here. */
[data-bs-theme="dark"] .ssf-coord-row       { color: #cbd5e1; }
/* The number inputs are read AND typed into, so they take the brighter one. */
[data-bs-theme="dark"] .ssf-coord-row input {
  background: #0f172a; border-color: #334155; color: #e2e8f0;
}
[data-bs-theme="dark"] .ssf-coord-row input:focus {
  border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,.25);
}
[data-bs-theme="dark"] .ssf-nudge-btn {
  background: #1e293b; border-color: #334155; color: #cbd5e1;
}
[data-bs-theme="dark"] .ssf-nudge-btn:hover {
  background: rgba(99,102,241,.18); border-color: #6366f1; color: #c7d2fe;
}
[data-bs-theme="dark"] .ssf-reset-btn {
  background: #1e293b; border-color: #334155; color: #cbd5e1;
}
[data-bs-theme="dark"] .ssf-reset-btn:hover {
  background: rgba(99,102,241,.18); border-color: #6366f1; color: #c7d2fe;
}
/* Codes in dark mode: indigo-700 is under 2:1 on the dark card; indigo-300 clears 7:1. */
[data-bs-theme="dark"] .ssf-rail-code,
[data-bs-theme="dark"] .ssf-doc-card-code,
[data-bs-theme="dark"] .ssf-sig-page { color: #a5b4fc; }
[data-bs-theme="dark"] .ssf-sig-page { opacity: 1; }
[data-bs-theme="dark"] .ssf-doc-card-body { color: #cbd5e1; }
[data-bs-theme="dark"] .ssf-coord-row-nudge input { background: #0f172a; border-color: #334155; color: #e2e8f0; }
[data-bs-theme="dark"] .ssf-rail-item { color: #cbd5e1; }
[data-bs-theme="dark"] .ssf-rail-item:hover { background: rgba(99,102,241,.10); }
[data-bs-theme="dark"] .ssf-rail-item.is-active { background: rgba(99,102,241,.18); border-color: #6366f1; }
[data-bs-theme="dark"] .ssf-coord-row input { background: #0f172a; border-color: #334155; color: #e2e8f0; }
[data-bs-theme="dark"] .ssf-recipient-card { background: rgba(99,102,241,.10); border-color: #334155; }
[data-bs-theme="dark"] .ssf-recipient-name { color: #e2e8f0; }
[data-bs-theme="dark"] .ssf-foot { background: #0b1220; border-top-color: #1e293b; }
[data-bs-theme="dark"] .ssf-btn-ghost { background: #0f172a; border-color: #334155; color: #e2e8f0; }
/* Dark hover for Back / Cancel; the light #f8fafc hover hid the label. */
[data-bs-theme="dark"] .ssf-btn-ghost:hover:not(:disabled) { background: #1e293b; border-color: #475569; color: #f8fafc; }
[data-bs-theme="dark"] .ssf-loading, [data-bs-theme="dark"] .ssf-empty { background: #0f172a; border-color: #334155; color: #94a3b8; }
`;
