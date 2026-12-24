import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterStages, MasterFormGrid, MasterField, MasterInput,
  MasterAutoInput, MasterPicker, MasterIcon, MkPill, MkSpin, MkClip, type MasterPickOption,
} from '../../../components/master-kit';
import ClmDocTypeModal, { TD_LIBRARY_URL, TD_NAMES_URL, agShownCode, capitalizeFirst, nextSeqCode, tdShownCode, type ClmTypeForm } from './ClmDocTypeModal';
import { DRAFT_LABELS, type DraftKey, type DraftLabels } from './clmLibraryList';
import { SegmentModal, nextSegmentCode, type SaveResult, type SegmentForm } from '../compliance/ClmSegmentPage';
import '../shared/clm-wizard.css';
import './trade-doc-wizard.css';
import ClmInsertPlaceholderModal from './ClmInsertPlaceholderModal';
import ClmPlaceholderPanel from '../shared/doc-editor/ClmPlaceholderPanel';
import { PH_FIELDS, allowedPartiesOf, placeholderAccess } from '../shared/placeholder-catalog';
import ClmClausePicker from '../shared/doc-editor/ClmClausePicker';
import ClmHfEdgeModal from '../shared/doc-editor/ClmHfEdgeModal';
import HeaderFooterPanel, {
  DEFAULT_HEADER, DEFAULT_FOOTER, FOOTER_TEXT_MAX, HEADER_TEXT_MAX, formatPageNumber,
  type HeaderConfig, type FooterConfig,
} from '../../hrms/doc-templates/HeaderFooterPanel';
import { useCtcEditor, useCtcPageCount, CtcEditorContent, CTC_EDITOR_CSS, DEFAULT_MARGINS, contentTextLength, htmlTextLength, preCheckMax, type CtcMargins, type CtcEditor } from '../operations/CtcRichEditor';
import { PARTY_SUPPLIER, expandParty } from './tradeDocParty';
import ClmDocEditor, { type ClmDocChip } from '../shared/doc-editor/ClmDocEditor';
import { DEFAULT_PAGE_SETUP, clmPageSize, type ClmPageSetup } from '../shared/doc-editor/ClmDocChrome';

const PH_GROUP_LABEL = { customer: 'Customer', consignee: 'Consignee', supplier: 'Supplier', standard: 'Standard' } as const;
const LabelCount = ({ len, max }: { len: number; max: number }) => <span className={len >= max ? 'tdwz-cnt is-max' : 'tdwz-cnt'}>{len}/{max}</span>;
const PH_SCOPED = [['customer', 'Customer'], ['consignee', 'Consignee'], ['supplier', 'Supplier'], ['product', 'Product'], ['service', 'Service']] as const;

export type TdName = { id: number; code: string; name: string; in_use?: number; status?: string; creator?: { name?: string | null } | null; created_by_name?: string };

export type TdLib = {
  id: number;
  code: string;
  name?: string;
  agreement_type?: string;
  title: string;
  doc_type?: string | null;
  document_scope?: 'domestic' | 'international' | null;
  purpose?: string | null;
  party: string;
  regulatory?: 'highly' | 'less';
  segment?: string | null;
  content?: string | null;
  header_config?: HeaderConfig | null;
  footer_config?: FooterConfig | null;
};

export type TdSegment = { name: string; code?: string; regulatory_status: 'highly' | 'less'; buyer_consignee?: 'allowed' | 'not_allowed'; rule_types?: string[] };

const svg = (size: number, children: ReactNode, stroke = 2.2) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const P = {
  user: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  truck: <><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>,
  box: <><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></>,
  pen: <><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>,
  expand: <><path d="M15 3h6v6" /><path d="M9 21H3v-6" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" /></>,
};
const WZ_ICON = {
  book: svg(22, <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>, 2),
  clause: svg(15, <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /><line x1="9" y1="7" x2="16" y2="7" /><line x1="9" y1="11" x2="14" y2="11" /></>),
  docSm: svg(15, <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>),
  userXs: svg(11, P.user),
  doc: svg(18, <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>),
  pen: svg(18, P.pen),
  penLg: svg(26, P.pen, 2),
  users: svg(18, P.users),
  user: svg(16, P.user),
  box: svg(16, P.box),
  grid: svg(14, <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>),
  lock: svg(12, <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>, 2.4),
  expand: svg(15, P.expand, 2.4),
  expandSm: svg(14, P.expand),
  tag: svg(14, <><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>),
  bold: svg(14, <><path d="M6 4h8a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z" /><path d="M6 12h9a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z" /></>),
  upload: svg(13, <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></>),
  eye: svg(13, <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></>),
  penMd: svg(20, P.pen),
  idCard: svg(14, <><rect x="2" y="5" width="20" height="14" rx="2" /><circle cx="8" cy="12" r="2" /><line x1="13" y1="10" x2="18" y2="10" /><line x1="13" y1="14" x2="17" y2="14" /></>),
  globe: svg(14, <><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>),
  seg: svg(14, <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>),
  shield: svg(14, <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />),
  usersSm: svg(14, P.users),
  tagMd: svg(16, <><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>),
  penPane: svg(22, P.pen, 2),
};

type DraftKind = DraftLabels & {
  libUrl: string;
  typesUrl: string;
  typeField: 'name' | 'agreement_type';
  shownCode: (code: string) => string;
  titlePh: string;
  purposePh: string;
  purposeMin: number;
  partySep: string;
  supplierOk: (value: string) => boolean;
  extra: Record<string, unknown>;
  typePrefix: string;
};
const docSupplierOk = (value: string) => value !== 'Supplier-FFD / Transporter';
const KINDS: Record<DraftKey, DraftKind> = {
  trade: {
    ...DRAFT_LABELS.trade,
    libUrl: TD_LIBRARY_URL, typesUrl: TD_NAMES_URL, typeField: 'name', shownCode: tdShownCode,
    titlePh: 'e.g. Export Commercial Invoice — Basmati Rice', purposePh: 'e.g. Invoice raised to overseas buyers for rice exports',
    purposeMin: 3, partySep: ',', supplierOk: docSupplierOk, extra: {}, typePrefix: 'TDN',
  },
  agreement: {
    ...DRAFT_LABELS.agreement,
    libUrl: '/clm/agreement-library', typesUrl: '/clm/agreement-types', typeField: 'agreement_type', shownCode: agShownCode,
    titlePh: 'e.g. Annual Supply Agreement — Basmati Rice', purposePh: 'e.g. Governs the annual supply of rice to overseas buyers',
    purposeMin: 10, partySep: ', ', supplierOk: docSupplierOk, extra: { signing: false, agr_status: 'Active' }, typePrefix: 'AT',
  },
};

const loadPreview = () => import('../shared/doc-editor/ClmDocPreviewModal');
const ClmDocPreviewModal = lazy(loadPreview);

const DOC_TYPES = ['Domestic', 'International'] as const;
const ruleLabel = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
const SERVER_FIELD: Record<string, string> = {
  name: 'name', agreement_type: 'name', title: 'title', document_scope: 'docType', doc_type: 'docType',
  regulatory: 'reg', segment: 'segment', purpose: 'purpose', party: 'party',
};
const serverFieldErrors = (errs: unknown) => {
  const out: Record<string, string> = {};
  if (!errs || typeof errs !== 'object') return out;
  Object.entries(errs as Record<string, string[] | string>).forEach(([k, v]) => {
    const key = SERVER_FIELD[k];
    const msg = Array.isArray(v) ? v[0] : v;
    if (key && msg && !out[key]) out[key] = msg;
  });
  return out;
};
const scopeLabel = (v?: string | null) => DOC_TYPES.find(t => t.toLowerCase() === (v ?? '').trim().toLowerCase()) ?? '';
const REG_OPTIONS: MasterPickOption[] = [
  { value: 'highly', title: 'High Regulatory' },
  { value: 'less', title: 'Low Regulatory' },
];

type CustSide = 'customer' | 'consignee' | 'both';
const CUST_SIDES: { key: CustSide; title: string; desc: string; icon: ReactNode; values: string[] }[] = [
  { key: 'customer', title: 'Customer', desc: 'The buying customer', icon: svg(18, P.user, 2), values: ['Buyer'] },
  { key: 'consignee', title: 'Consignee', desc: 'The receiving consignee', icon: svg(18, P.truck, 2), values: ['Consignee'] },
  { key: 'both', title: 'Both', desc: 'Customer and consignee', icon: svg(18, P.users, 2), values: ['Buyer', 'Consignee'] },
];
const CUST_VALUES = new Set(['Buyer', 'Consignee']);
const custSideOf = (parties: Set<string>): CustSide | '' => {
  const buyer = parties.has('Buyer');
  const cons = parties.has('Consignee');
  return buyer && cons ? 'both' : buyer ? 'customer' : cons ? 'consignee' : '';
};

const SUPPLIER_META: Record<string, { title: string; desc: string; icon: ReactNode }> = {
  'Supplier-Material / Goods': { title: 'Material / Goods Supplier', desc: 'Raw material & finished goods', icon: svg(17, P.box, 2) },
  'Supplier-FFD / Transporter': { title: 'FFD / Transporter Supplier', desc: 'Freight forwarding & transport', icon: svg(17, P.truck, 2) },
  'Supplier-Soft Service': { title: 'Soft Services Supplier', desc: 'Housekeeping, support & soft services', icon: svg(17, <path d="M12 2l3 6 6 1-4.5 4.5L18 20l-6-3-6 3 1.5-6.5L3 9l6-1z" />, 2) },
  'Supplier-Trackable': { title: 'Trackable Services Supplier', desc: 'Services tracked by milestones', icon: svg(17, <><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>, 2) },
  'Supplier-Consumable': { title: 'Consumable Services Supplier', desc: 'Consumables & recurring supplies', icon: svg(17, <><path d="M6 2h12v4H6z" /><path d="M6 6l1 16h10l1-16" /></>, 2) },
  'Supplier-Professional': { title: 'Professional Services Supplier', desc: 'Consulting, legal & audit', icon: svg(17, <><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></>, 2) },
  'Supplier-Utility': { title: 'Utility Services Supplier', desc: 'Power, water & utilities', icon: svg(17, <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />, 2) },
  'Supplier-Facility': { title: 'Facility Services Supplier', desc: 'Facility & premises management', icon: svg(17, <><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M10 22v-4h4v4" /></>, 2) },
  'Supplier-Maintenance': { title: 'Maintenance Services Supplier', desc: 'Repair & upkeep services', icon: svg(17, <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />, 2) },
  'Supplier-Outsourcing': { title: 'Outsourcing Services Supplier', desc: 'Manpower & outsourced operations', icon: svg(17, <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><polyline points="16 11 18 13 22 9" /></>, 2) },
};

const TITLE_MIN = 3;
const TITLE_MAX = 150;
const PURPOSE_MIN = 3;
const PURPOSE_MAX = 250;

interface Props {
  kind?: DraftKey;
  open: boolean;
  existing: TdLib | null;
  names: TdName[];
  nextCode: string;
  knownSegments?: TdSegment[];
  onClose: () => void;
  onSaved: () => void;
  onNamesChanged?: () => void;
  onSegmentsChanged?: () => void;
  defaultScope?: 'domestic' | 'international';
}

export default function ClmDocDraftModal({ kind: kindKey = 'trade', open, existing, names: initialNames, nextCode, knownSegments: givenSegments = [], onClose, onSaved, onNamesChanged, onSegmentsChanged, defaultScope }: Props) {
  const toast = useToast();
  const kind = KINDS[kindKey];
  const word = kind.word.toLowerCase();
  const nounLc = kind.noun.toLowerCase();
  const steps = useMemo(() => [
    { title: `${kind.word} Basic Details`, sub: `${kind.word} details & applicable parties`, icon: WZ_ICON.doc },
    { title: `Draft ${kind.word} Content`, sub: 'Rich text editor & placeholders', icon: WZ_ICON.pen },
  ], [kind]);
  const supplierPickable = useMemo(() => PARTY_SUPPLIER.map(p => p.value).filter(kind.supplierOk), [kind]);
  // State (not a plain derived const) so "Save & Next" can persist a NEW draft
  // on step 1 and capture its id — the final step-2 save then UPDATEs the same
  // row instead of creating a duplicate. Re-synced from `existing` on open.
  const [editingId, setEditingId] = useState<number | null>(existing?.id ?? null);

  const [step, setStep] = useState<1 | 2>(1);
  const [saving, setSaving] = useState(false);
  const [savingAs, setSavingAs] = useState<'draft' | 'final' | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Names list — receive from parent and update locally if quick-add fires
  const [names, setNames] = useState<TdName[]>(initialNames);

  // Step 1 fields
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [docType, setDocType] = useState('');
  const [purpose, setPurpose] = useState('');
  const [parties, setParties] = useState<Set<string>>(new Set());
  // Regulatory tier + segment scope (mirrors the Agreement wizard).
  const [regulatory, setRegulatory] = useState<'highly' | 'less' | ''>('');
  const [segments, setSegments]     = useState<string[]>([]);

  const [addedSegments, setAddedSegments] = useState<TdSegment[]>([]);
  const knownSegments = useMemo(
    () => [...givenSegments, ...addedSegments.filter(a => !givenSegments.some(g => g.name.trim().toLowerCase() === a.name.trim().toLowerCase()))],
    [givenSegments, addedSegments],
  );
  const [segAddOpen, setSegAddOpen] = useState(false);
  const segmentOptions = useMemo(
    () => knownSegments.filter(sg => sg.name && sg.regulatory_status === regulatory),
    [knownSegments, regulatory],
  );
  const segInfo = useMemo(
    () => (segments[0] ? knownSegments.find(sg => sg.name.trim().toLowerCase() === segments[0].trim().toLowerCase()) : undefined),
    [knownSegments, segments],
  );
  const ccBlocked = segInfo?.buyer_consignee === 'not_allowed';

  // Step 2 fields
  const [content, setContent] = useState('');
  /* Content length as it was LOADED from the server.
     The over-limit guard blocks GROWTH past the ceiling, not the mere fact of
     being over it. Documents saved before that limit existed are already past
     it, and Step 1's Save & Next is the only route to the editor — so blocking
     on length alone locked those documents shut: the fix was on the far side of
     the door it closed. */
  const loadedLen = useRef(0);
  /* The content the server already holds (or the editor's re-serialisation of
     it — the same document). Save only sends `content` when the editor's HTML
     differs from this, so Save & Next on step 1, or a save that only changed
     a field, no longer re-uploads a 200 KB–1 MB document every time. */
  const savedHtml = useRef<string | null>(null);
  // Unsaved-changes flag — set on every editor edit/insert, cleared on load and
  // on a successful save. Download/Export are blocked while dirty so the user
  // never downloads a stale (last-saved) version of edits they can still see.
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // Rich-text engine — TipTap (same as the CTC / Agreement editors), replacing
  // the old contentEditable + document.execCommand that froze the tab when
  // formatting large (200-300 page) trade documents. HTML in / HTML out, so the
  // backend contract (content = HTML string) is unchanged.
  /* The count on screen, taken from the editor's own guard (see useCtcEditor's
     onChange). Before the editor has parsed the document — the moment between
     opening a saved draft and TipTap reading it — the stored HTML is measured
     instead, which is the only reading available then. */
  const [editorLen, setEditorLen] = useState<number | null>(null);
  const ted: CtcEditor = useCtcEditor({
    value: content,
    tokenChips: true,
    docKit: true,
    onChange: (html, len) => { setContent(html); setEditorLen(len); setDirty(true); },
    onDirty: () => setDirty(true),
    onLimit: (attempted, max) => toast.error(
      'Content limit reached',
      `That would take this document to ${attempted.toLocaleString()} characters — the limit is ${max.toLocaleString()}. Past it the PDF and Word exports stop working, so it was not added.`,
    ),
  });
  const [pickerOpen, setPickerOpen]  = useState(false);
  // Clause Library picker — drops reusable clauses (GET /clm/clause-library) at the caret.
  const [clausePickerOpen, setClausePickerOpen] = useState(false);
  // Full-page drafting — expands the editor shell to fill the viewport so the
  // user can draft long documents without the modal chrome cramping them.
  const [fullPage, setFullPage] = useState(false);
  /* Live PDF preview, beside the editor. Only offered in full page — the modal
     frame leaves the editor too narrow to split, which is the same call the
     CTC form makes (see ClmCtcForm's editorFs && previewOpen). */
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewHtml = useRef<string | null>(null);
  /* Page margins for the A4 view — the draggable ruler above the sheet writes
     here, and the value is what the page surface indents its text by. */
  const [margins, setMargins] = useState<CtcMargins>(DEFAULT_MARGINS);
  const [pageSetup, setPageSetup] = useState<ClmPageSetup>(DEFAULT_PAGE_SETUP);
  const pageTotal = useCtcPageCount(ted.editor);
  const [viewOnly, setViewOnly] = useState(false);
  const [hfRequest, setHfRequest] = useState<{ zone: 'header' | 'footer'; n: number; settings?: boolean }>();
  const [hfEdgeZone, setHfEdgeZone] = useState<'header' | 'footer' | null>(null);

  const [quickAddOpen, setQuickAddOpen] = useState(false);

  /* Stage 2 page-shell — same UX as HR Document Templates. Defaults pre-fill
   * the header with the user's branch (or client) logo + name so a fresh
   * draft already looks branded; the user can edit / replace either side
   * via the header popover. Saved values come back as `header_config` /
   * `footer_config` on the row and layer over the defaults so a row that
   * pre-dates these columns keeps rendering identically. */
  const { user } = useAuth();
  const brandedDefaults = useMemo(() => {
    const headerLogoUrl = user?.branch_logo ?? user?.client_logo ?? null;
    // The PDF renderer reads `logo_path` (storage-relative) to base64-
    // encode the image at render time. /me only ships the public URL,
    // so derive the path by stripping the public-disk prefix. Same
    // pattern works for both `/storage/...` and `http(s)://.../storage/...`
    // forms — anything after the first `/storage/` segment is the
    // storage-relative path on the public disk.
    const headerLogoPath = headerLogoUrl
      ? (headerLogoUrl.match(/\/storage\/(.+)$/)?.[1] ?? null)
      : null;
    const headerTitle     = (user?.branch_name ?? user?.client_name ?? DEFAULT_HEADER.title).slice(0, HEADER_TEXT_MAX);
    const client          = user?.client_name;
    const branch          = user?.branch_name && user.branch_name !== client ? user.branch_name : null;
    const footerLine      = client
      ? [branch && `${client} · ${branch}  |  Confidential`, `${client}  |  Confidential`, client]
          .find((t): t is string => !!t && t.length <= FOOTER_TEXT_MAX) ?? client.slice(0, FOOTER_TEXT_MAX)
      : DEFAULT_FOOTER.text;
    return {
      header: { ...DEFAULT_HEADER, logo_path: headerLogoPath, logo_url: headerLogoUrl, title: headerTitle, pages: 'all' as const },
      footer: { ...DEFAULT_FOOTER, text: footerLine, pages: 'all' as const },
    };
  }, [user?.branch_logo, user?.client_logo, user?.branch_name, user?.client_name]);
  const [headerConfig, setHeaderConfig] = useState<HeaderConfig>(brandedDefaults.header);
  const [footerConfig, setFooterConfig] = useState<FooterConfig>(brandedDefaults.footer);


  /* DOCX round-trip — mirrors the HRMS template flow. Download streams
   * the saved Word file (or one generated from `content` HTML on the
   * fly); upload replaces the editor body with the parsed DOCX. Both
   * require the row to have been saved at least once so we have an id. */
  const docxRef = useRef<HTMLInputElement | null>(null);
  // DOCX import can be slow for large (50+ page) files, so surface a loader on
  // the "Upload Word Doc" button and block repeat clicks until it resolves.
  const [docxUploading, setDocxUploading] = useState(false);
  /**
   * Seed converted Word HTML into the editor, then check the size it actually
   * became — and put the old document back if it is over the ceiling.
   *
   * Measured as text, the same as the counter and the typing guard: an import
   * that reported one figure and was then refused the next letter typed is
   * exactly what CS-17 was. Over the ceiling, the import is rolled back rather
   * than left as content that cannot be edited.
   */
  const seedChecked = (html: string, fileName: string): boolean => {
    const before = ted.editor?.getHTML() ?? content ?? '';
    ted.setHTML(html);
    const seeded = contentTextLength(ted.editor);
    if (seeded > TDW_RENDER_MAX_CHARS) {
      ted.setHTML(before);
      toast.error(
        'Document too long',
        `${fileName} comes to ${seeded.toLocaleString()} characters — the limit is ${TDW_RENDER_MAX_CHARS.toLocaleString()}. `
        + 'Split it into smaller documents, or shorten it before uploading.',
      );
      return false;
    }
    return true;
  };

  const uploadDocx = async (file: File) => {
    if (docxUploading) return;               // ignore repeat clicks mid-upload
    setDocxUploading(true);
    const fd = new FormData();
    fd.append('docx', file);
    try {
      // New (not-yet-saved) draft: no library row to attach the file to, so
      // convert the DOCX to HTML statelessly and load it into the editor —
      // same flow as the TNC / CTC editors. After the first save the file
      // re-attaches as a revised DOCX via {id}/upload-docx below.
      if (!editingId) {
        const { data } = await api.post('/clm/docx-to-html', fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        const html = String(data?.html ?? '').trim();
        if (!html) {
          toast.warning('Nothing to import', 'The document appears to be empty.');
          return;
        }
        /* The 1,000,000-character ceiling, enforced at UPLOAD time.
           It was only ever shown — the counter turned red AFTER the document
           had already been seeded into the editor, so the file "uploaded" and
           then announced it was too long. Past this size the PDF and Word
           exports are dead, so an editor holding it is an editor that cannot
           produce anything.
           Rejected BEFORE setHTML: seeding and then complaining would leave
           unusable content the user has to undo by hand. Same order the CTC and
           Agreement editors already use. */
        const incoming = htmlTextLength(html);
        if (incoming > preCheckMax(TDW_RENDER_MAX_CHARS)) {
          toast.error(
            'Document too long',
            `${file.name} carries ${incoming.toLocaleString()} characters — the limit is ${TDW_RENDER_MAX_CHARS.toLocaleString()}. Split it into smaller documents, or shorten it before uploading.`,
          );
          return;
        }
        // re-seeds the TipTap document AND updates `content` (rolled back if
        // the editor's own copy turns out to be over the ceiling)
        if (!seedChecked(html, file.name)) return;
        toast.success('Imported', `${file.name} loaded into the editor.`);
        return;
      }
      const { data } = await api.post(`${kind.libUrl}/${editingId}/upload-docx`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const row = data?.data;
      /* Same ceiling on the saved-row path. The server stores the file and
         returns the converted HTML, so the length has to be checked here too —
         otherwise a long document is blocked when the draft is new and waved
         through the moment it has been saved once. */
      const stored = htmlTextLength(String(row?.content ?? ''));
      if (stored > preCheckMax(TDW_RENDER_MAX_CHARS)) {
        toast.error(
          'Document too long',
          `${file.name} carries ${stored.toLocaleString()} characters — the limit is ${TDW_RENDER_MAX_CHARS.toLocaleString()}. Split it into smaller documents, or shorten it before uploading.`,
        );
        return;
      }
      if (row?.content && !seedChecked(String(row.content), file.name)) return;
      toast.success('Uploaded', file.name);
    } catch (e: any) {
      toast.error('Upload failed', e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setDocxUploading(false);
    }
  };

  // Bootstrap form state from the row being edited (or reset for add)
  useEffect(() => {
    if (!open) return;
    setStep(1);
    setFullPage(false);
    setErrors({});
    setSaving(false);
    setEditingId(existing?.id ?? null);
    if (existing) {
      setName(existing[kind.typeField] ?? '');
      setTitle(existing.title ?? '');
      setDocType(scopeLabel(existing.document_scope ?? existing.doc_type));
      setPurpose(existing.purpose ?? '');
      setParties(new Set((existing.party ?? '').split(',').map(s => s.trim()).filter(Boolean).flatMap(expandParty)));
      setRegulatory(existing.regulatory ?? '');
      setSegments((existing.segment ?? '').split(',').map(s => s.trim()).filter(Boolean));
      setContent(existing.content ?? '');   // useCtcEditor seeds the editor from this
      savedHtml.current = existing.content ?? '';
      // Length as STORED, in characters of text. The save guard compares
      // against this so a document that was already over the limit can still
      // be opened and shortened — see persistDraft.
      loadedLen.current = htmlTextLength(existing.content ?? '');
      setEditorLen(null);            // until the editor has parsed this draft
      // Layer the saved zone config over the branded defaults. Rows that
      // pre-date these columns hit the spread with null and keep the
      // logged-in user's branch branding as their starting point.
      setHeaderConfig({ ...brandedDefaults.header, ...(existing.header_config || {}) } as HeaderConfig);
      setFooterConfig({ ...brandedDefaults.footer, ...(existing.footer_config || {}) } as FooterConfig);
    } else {
      setName('');
      setTitle('');
      setDocType(scopeLabel(defaultScope));
      setPurpose('');
      setParties(new Set());
      setRegulatory('');
      setSegments([]);
      setContent('');
      savedHtml.current = null;             // new draft — the first save sends everything
      loadedLen.current = 0;                // new draft — nothing stored yet
      setEditorLen(0);
      setHeaderConfig(brandedDefaults.header);
      setFooterConfig(brandedDefaults.footer);
    }
    // Fresh load — no unsaved changes yet (the editor re-seed doesn't fire onChange).
    setDirty(false);
    setSavedAt(null);
    syncedToEditor.current = false;
  }, [open, existing]);

  /* One measurement, not two (QA #12).
   *
   * The counter reads `content`, while the save and the PDF / Word export read
   * the editor's own HTML — and TipTap re-serialises whatever it parses, so a
   * document stored at a million characters comes back out of the editor
   * longer. Nothing showed that until Full Page, whose button happens to copy
   * editor.getHTML() into `content`: the count then jumped past the limit
   * without a keystroke being typed.
   *
   * Once the editor holds the loaded document, `content` and the length the
   * save guard compares against are both taken from it, so the number on
   * screen is the number that decides — the same before and after Full Page,
   * and honest from the moment the draft opens. */
  /* The writer's own count, and the one the limit is measured against — the
     same number, because it comes from the guard itself. Memoised only for the
     pre-editor fallback, which parses the stored HTML. */
  const storedLength = useMemo(() => htmlTextLength(content ?? ''), [content]);
  const textLength = editorLen ?? storedLength;

  const syncedToEditor = useRef(false);
  useEffect(() => {
    if (syncedToEditor.current) return;
    const ed = ted.editor;
    if (!ed || !content) return;
    const html = ed.getHTML();
    // Still empty means the editor has not parsed the document yet.
    if (!html || html === '<p></p>') return;
    syncedToEditor.current = true;
    setEditorLen(contentTextLength(ed));
    // The editor's parse of the stored document is the same document: treat it
    // as already saved, so an untouched draft does not count as changed.
    if (savedHtml.current !== null && content === savedHtml.current) savedHtml.current = html;
    if (html === content) return;
    loadedLen.current = contentTextLength(ed);
    setContent(html);
  }, [ted.editor, content]);

  // Keep our names list in sync with the parent — picks up new entries
  // added via the standalone "Trade Documents List" tab while the modal
  // is open in the background.
  useEffect(() => { setNames(initialNames); }, [initialNames]);

  // Editor hydration + selection tracking are handled by TipTap / useCtcEditor
  // now (it seeds the document from `content` and re-seeds on external changes),
  // so the old manual innerHTML re-seed + selectionchange caret-stash effects are
  // gone — inserts (`.focus().insertContent()`) land at the editor's last caret.

  const headerCode = useMemo(() => {
    return kind.shownCode(editingId && existing?.code ? existing.code : nextCode);
  }, [kind, editingId, existing, nextCode]);

  const clearErr = (key: string) => setErrors(p => (p[key] ? { ...p, [key]: '' } : p));

  const toggleParty = (v: string) => {
    setParties(prev => {
      const next = new Set(prev);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return next;
    });
    clearErr('party');
  };

  const pickCustomer = (side: CustSide) => {
    setParties(prev => {
      const current = custSideOf(prev);
      const next = new Set([...prev].filter(v => !CUST_VALUES.has(v)));
      if (current !== side) CUST_SIDES.find(c => c.key === side)?.values.forEach(v => next.add(v));
      return next;
    });
    clearErr('party');
  };

  const toggleAllSuppliers = () => {
    setParties(prev => {
      const allOn = supplierPickable.every(v => prev.has(v));
      const next = new Set([...prev].filter(v => !v.startsWith('Supplier')));
      if (!allOn) supplierPickable.forEach(v => next.add(v));
      return next;
    });
    clearErr('party');
  };

  const dropConsigneeIfBlocked = (segName: string) => {
    const sg = knownSegments.find(s => s.name.trim().toLowerCase() === segName.trim().toLowerCase());
    if (sg?.buyer_consignee !== 'not_allowed') return;
    setParties(prev => (prev.has('Consignee') ? new Set([...prev].filter(v => v !== 'Consignee' && v !== 'Buyer')) : prev));
  };

  const pickRegulatory = (v: 'highly' | 'less') => {
    if (v !== regulatory) setSegments([]);
    setRegulatory(v);
    clearErr('reg');
  };

  const pickSegment = (segName: string) => {
    setSegments(segName ? [segName] : []);
    if (segName) dropConsigneeIfBlocked(segName);
    clearErr('segment');
  };

  const onCreateSegment = async (form: SegmentForm): Promise<SaveResult> => {
    try {
      const r = await api.post<{ data: TdSegment }>('/clm/segments', form);
      const created = r.data.data;
      setAddedSegments(prev => [...prev, created]);
      setSegAddOpen(false);
      onSegmentsChanged?.();
      if (!regulatory || created.regulatory_status === regulatory) {
        if (!regulatory) { setRegulatory(created.regulatory_status); clearErr('reg'); }
        setSegments([created.name]);
        if (created.buyer_consignee === 'not_allowed') {
          setParties(prev => (prev.has('Consignee') ? new Set([...prev].filter(v => v !== 'Consignee' && v !== 'Buyer')) : prev));
        }
        clearErr('segment');
        toast.success('Segment added', `"${created.name}" added & selected`);
      } else {
        toast.info('Segment added', `"${created.name}" is ${created.regulatory_status === 'highly' ? 'High' : 'Low'} Regulatory — switch Regulatory Status to use it`);
      }
      return { ok: true };
    } catch (e: any) {
      const status = e?.response?.status as number | undefined;
      const err = e?.response?.data?.errors as Record<string, string[]> | undefined;
      const message = (err ? Object.values(err)[0]?.[0] : undefined) ?? e?.response?.data?.message ?? 'Could not save';
      toast.error('Save failed', message);
      if (status === 409 && /already exists/i.test(message)) return { ok: false, fieldErrors: { name: message } };
      if (err?.name?.[0]) return { ok: false, fieldErrors: { name: err.name[0] } };
      if (err?.buyer_consignee?.[0]) return { ok: false, fieldErrors: { bc: err.buyer_consignee[0] } };
      if (err?.regulatory_status?.[0]) return { ok: false, fieldErrors: { reg: err.regulatory_status[0] } };
      return { ok: false };
    }
  };

  const [opening, setOpening] = useState(false);
  const openFullPage = () => {
    if (opening) return;
    setOpening(true);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      setFullPage(true);
      setOpening(false);
    }));
  };

  const closeFullPage = () => {
    if (ted.editor) setContent(ted.editor.getHTML());
    setPreviewOpen(false);
    setFullPage(false);
  };

  const placeholdersFit = () => {
    const html = ted.editor?.getHTML() ?? content;
    const access = placeholderAccess(parties);
    const misfit = PH_SCOPED.filter(([k]) => !access[k] && new RegExp(`\\{\\{\\s*${k}\\.`).test(html)).map(([, label]) => label);
    if (!misfit.length) return true;
    toast.error('Check the placeholders and Applicable Parties', `The draft has ${misfit.join(' & ')} placeholders that these Applicable Parties do not allow. Remove them, or change the Applicable Parties.`);
    return false;
  };

  const saveAndReturn = async () => {
    if (!validateStep1()) { closeFullPage(); setStep(1); return; }
    if (!placeholdersFit()) return;
    setSaving(true);
    const ok = await persistDraft();
    setSaving(false);
    if (!ok) return;
    toast.success('Draft saved', title.trim());
    closeFullPage();
  };

  const validateStep1 = () => {
    const next: Record<string, string> = {};
    if (!name.trim())    next.name    = `Select ${kindKey === 'agreement' ? 'an' : 'a'} ${kind.typeLabel.toLowerCase()}`;
    if (!title.trim())   next.title   = 'Title is required';
    else if (title.trim().length < TITLE_MIN) next.title = `Title must be at least ${TITLE_MIN} characters`;
    else if (title.trim().length > TITLE_MAX) next.title = `Title must not exceed ${TITLE_MAX} characters`;
    if (!purpose.trim()) next.purpose = 'Purpose is required';
    else if (purpose.trim().length < kind.purposeMin) next.purpose = `Purpose must be at least ${kind.purposeMin} characters`;
    else if (purpose.trim().length > PURPOSE_MAX) next.purpose = `Purpose must not exceed ${PURPOSE_MAX} characters`;
    if (!docType.trim()) next.docType = 'Select a document type';
    if (!regulatory) next.reg = 'Select a regulatory status';
    if (segments.length === 0) next.segment = 'Select a segment';
    if (parties.size === 0) next.party = 'Select the customer side or at least one supplier category';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  // Persist the current form as a draft. On a NEW doc it POSTs and captures the
  // returned id (so the next save UPDATEs, not duplicates); on an existing doc
  // it PUTs. Returns false (and toasts) on failure so callers can stay put.
  const persistDraft = async (): Promise<boolean> => {
    /* Stop at the render ceiling before the request goes out.
       The limit was checked on paste and on Word upload, but not on save — so
       content typed or built up past it stored fine and only failed later, at
       the download it was written for. The server refuses this too; catching it
       here means the user is told while the editor is still in front of them,
       with a count they can act on rather than a rejected save. */
    const html = ted.editor?.getHTML() ?? content ?? '';
    const len = ted.editor ? contentTextLength(ted.editor) : htmlTextLength(html);
    if (len > TDW_RENDER_MAX_CHARS) {
      // Refuse only if this save makes it LONGER. A document already past the
      // ceiling has to stay savable or it can never be brought back under it.
      if (len > loadedLen.current) {
        toast.error(
          'Too long to save',
          `This document is ${len.toLocaleString()} characters — the limit is ${TDW_RENDER_MAX_CHARS.toLocaleString()}. `
          + 'Past it the PDF and Word exports stop working. Shorten it, or split it into smaller documents.',
        );
        return false;
      }
      // Over, but not growing — let it save and say what is still owed.
      toast.warning(
        'Over the content limit',
        `This document is ${len.toLocaleString()} characters — the limit is ${TDW_RENDER_MAX_CHARS.toLocaleString()}. `
        + 'It has been saved, but the PDF and Word exports stay blocked until it is shortened.',
      );
    }

    const payload: Record<string, unknown> = {
      ...kind.extra,
      [kind.typeField]: name.trim(),
      title: title.trim(),
      document_scope: docType ? (docType.toLowerCase() as 'domestic' | 'international') : null,
      purpose: purpose.trim(),
      party: Array.from(parties).join(kind.partySep),
      regulatory: regulatory || undefined,
      segment: segments.length ? segments.join(', ') : null,
      // The same string the length guard above measured — re-reading the
      // editor here would let the check and the payload drift apart.
      content: html || null,
      header_config: headerConfig,
      footer_config: footerConfig,
    };
    // Edit with unchanged content: leave `content` out (the server keeps what
    // it has — the update only touches the fields it receives). New drafts and
    // real edits still send it.
    const contentUnchanged = !!editingId && savedHtml.current !== null && html === savedHtml.current;
    const body = contentUnchanged
      ? (({ content: _omit, ...rest }) => rest)(payload)
      : payload;
    try {
      if (editingId) {
        await api.put(`${kind.libUrl}/${editingId}`, body);
      } else {
        const r = await api.post<{ data?: { id?: number } }>(kind.libUrl, payload);
        const newId = r.data?.data?.id;
        if (newId) setEditingId(newId);
      }
      savedHtml.current = html;   // the server now holds this content
      setDirty(false);   // saved — download/export now reflect the current content
      setSavedAt(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      return true;
    } catch (e: any) {
      const fieldErrs = serverFieldErrors(e?.response?.data?.errors);
      if (Object.keys(fieldErrs).length) {
        setErrors(p => ({ ...p, ...fieldErrs }));
        if (!fullPage) setStep(1);
        toast.error('Save failed', Object.values(fieldErrs)[0]);
      } else {
        toast.error('Save failed', e?.response?.data?.message ?? 'Could not save');
      }
      return false;
    }
  };

  // Step 1 → 2 now genuinely SAVES the draft (so the button shows the loader
  // during a real save), then advances. The id captured here makes step 2 an
  // update of the same row.
  const goNext = async () => {
    if (step === 2) return;
    if (!validateStep1()) return;
    setSaving(true);
    const ok = await persistDraft();
    setSaving(false);
    if (ok) setStep(2);
  };
  // Flush the live editor HTML into state before unmounting the step-2 editor,
  // so returning to step 2 re-hydrates with the user's latest edits rather than
  // the last loaded snapshot (the editor is otherwise uncontrolled — QA #40).
  const goBack = () => { if (ted.editor) setContent(ted.editor.getHTML()); setStep(1); };

  const handleSave = async (finish: boolean): Promise<boolean> => {
    if (!validateStep1()) {
      setStep(1);
      return false;
    }
    if (!placeholdersFit()) return false;
    const wasNew = !existing?.id;
    setSaving(true);
    setSavingAs(finish ? 'final' : 'draft');
    const ok = await persistDraft();
    setSaving(false);
    setSavingAs(null);
    if (!ok) return false;
    if (finish) {
      toast.success(`${kind.noun} ${wasNew ? 'submitted' : 'updated'}`, title.trim());
      onSaved();
    } else {
      toast.success('Draft saved', title.trim());
    }
    return true;
  };

  const onAddNewName = async (form: ClmTypeForm) => {
    const r = await api.post<{ status: boolean; data: TdName }>(kind.typesUrl, form);
    const created = r.data.data;
    setNames(prev => [...prev, created]);
    setName(created.name);
    clearErr('name');
    setQuickAddOpen(false);
    toast.success(`${kind.typeLabel} created`, created.name);
    onNamesChanged?.();
  };

  if (!open) return null;

  const regLabel = regulatory === 'highly' ? 'High Regulatory' : 'Low Regulatory';
  const custPick = custSideOf(parties);
  const supCount = PARTY_SUPPLIER.filter(p => parties.has(p.value)).length;
  const supAllOn = supplierPickable.every(v => parties.has(v));
  const hasContent = textLength > 0;
  const typeOptions = [
    ...names
      .filter(n => n.name === name || (n.status ?? 'active').toLowerCase() !== 'inactive')
      .map(n => {
        const drafted = n.in_use ?? 0;
        const by = n.creator?.name || n.created_by_name;
        return {
          value: n.name, title: n.name, code: n.code, icon: WZ_ICON.docSm,
          meta: [
            { icon: WZ_ICON.userXs, text: by ? `Created by ${by}` : null },
            { text: `${drafted} ${word}${drafted === 1 ? '' : 's'} drafted` },
          ],
        };
      }),
    ...(name && !names.some(n => n.name === name) ? [{ value: name, title: name, icon: WZ_ICON.docSm }] : []),
  ];
  const docTypeOptions: MasterPickOption[] = [
    ...DOC_TYPES.map(v => ({ value: v, title: v })),
    ...(docType && !(DOC_TYPES as readonly string[]).includes(docType) ? [{ value: docType, title: docType }] : []),
  ];

  const typeRow = names.find(n => n.name === name);
  const custLabel = custPick ? CUST_SIDES.find(c => c.key === custPick)?.title : '';
  const partySub = [custLabel, supCount ? `${supCount} ${supCount === 1 ? 'supplier' : 'suppliers'}` : ''].filter(Boolean).join(' · ');
  const editorChips: ClmDocChip[] = [
    { icon: WZ_ICON.idCard, label: `${kind.word} ID`, value: headerCode, sub: 'Auto generated' },
    { icon: WZ_ICON.docSm, label: kind.typeLabel, value: name, sub: typeRow?.code, accent: true },
    { icon: WZ_ICON.globe, label: 'Document Type', value: docType, sub: docType ? 'Segment rule' : null },
    { icon: WZ_ICON.seg, label: 'Segment', value: segments[0], sub: segInfo?.code },
    { icon: WZ_ICON.shield, label: 'Regulatory Status', value: regulatory ? regLabel : null, sub: segInfo ? `Customer ≠ Consignee: ${ccBlocked ? 'Not Allowed' : 'Allowed'}` : null },
    { icon: WZ_ICON.usersSm, label: 'Applicable Parties', value: parties.size ? `${parties.size} selected` : null, sub: partySub || null },
  ];
  const docTitle = title.trim() || headerCode;
  const removeHeaderFooter = (zone: 'header' | 'footer') => {
    if (zone === 'header') setHeaderConfig(h => ({ ...h, show_title: false, show_logo: false }));
    else setFooterConfig(ft => ({ ...ft, text: '', show_page_number: false }));
    setDirty(true);
    toast.success(zone === 'header' ? 'Header removed' : 'Footer removed');
  };
  const clearHeaderFooter = () => {
    setHeaderConfig(h => ({ ...h, title: '', subtitle: '', title_html: undefined, subtitle_html: undefined, show_logo: false }));
    setFooterConfig(ft => ({ ...ft, text: '' }));
    setDirty(true);
  };
  const phAccess = placeholderAccess(parties);

  const editorShell = fullPage && (
    <ClmDocEditor
      eyebrow={`${kind.area} · ${existing ? 'Edit' : 'Draft New'} ${kind.noun}`}
      title={`Draft ${kind.word} Content`}
      sub={`${docTitle} · ${headerCode}`}
      icon={WZ_ICON.penMd}
      chips={editorChips}
      editor={ted.editor}
      actions={{
        onUploadWord: () => docxRef.current?.click(),
        onPlaceholder: () => setPickerOpen(true),
        onNewDocument: clearHeaderFooter,
        placeholders: () => [
          ...(['customer', 'consignee', 'supplier'] as const).filter(k => phAccess[k]).map(k => ({ group: PH_GROUP_LABEL[k], items: PH_FIELDS[k] })),
          { group: PH_GROUP_LABEL.standard, items: PH_FIELDS.standard },
        ],
        onInsertToken: token => ted.insertText(token),
        onHeaderFooter: zone => { if (!viewOnly) setHfEdgeZone(zone); },
        onRemoveHeaderFooter: removeHeaderFooter,
        onPageNumbers: () => {
          setFooterConfig(ft => ({ ...ft, show_page_number: true }));
          setDirty(true);
          setHfRequest(r => ({ zone: 'footer', n: (r?.n ?? 0) + 1 }));
        },
        onModeChange: setViewOnly,
        hf: () => ({
          logo: headerConfig.show_logo ? headerConfig.logo_url : null,
          logoH: headerConfig.logo_height,
          header: headerConfig.show_title ? [headerConfig.title, headerConfig.subtitle] : [],
          footer: [footerConfig.text || ''],
          pageNumber: footerConfig.show_page_number,
        }),
        page: { setup: pageSetup, margins, onChange: (st, m) => { setPageSetup(st); setMargins(m); } },
        printTitle: docTitle,
        pageLabel: (n, total) => formatPageNumber(footerConfig.page_number_format, n, total),
      }}
      paneIcon={WZ_ICON.penPane}
      paneSub={(
        <span className="tdw-edpills">
          <TdwCharCounter textLength={textLength} />
          {savedAt && !dirty && <span className="tdw-saved">{MasterIcon.check(11, 3)}Draft saved · {savedAt}</span>}
        </span>
      )}
      paneActions={(
        <>
          <input ref={docxRef} type="file" accept=".doc,.docx" hidden
            onChange={e => { const f = e.target.files?.[0]; if (f) void uploadDocx(f); e.currentTarget.value = ''; }} />
          <button type="button" className="cde-act" disabled={viewOnly} onMouseDown={e => e.preventDefault()} onClick={() => setClausePickerOpen(true)}>
            {WZ_ICON.clause}Clause Library
          </button>
          <button type="button" className="cde-act" title="Preview the document as pages" onMouseEnter={() => void loadPreview()} onMouseDown={e => e.preventDefault()} onClick={() => { previewHtml.current = ted.editor?.getHTML() ?? null; setPreviewOpen(true); }}>
            {WZ_ICON.eye}Preview
          </button>
          <button type="button" className="cde-act" disabled={saving} onClick={() => void handleSave(false)}>
            {savingAs === 'draft' ? <MkSpin /> : MasterIcon.save()}Save Draft
          </button>
          <button type="button" className="cde-up" disabled={docxUploading || viewOnly} onClick={() => docxRef.current?.click()}
            title={hasContent ? 'Replace the current content with another Word document' : 'Upload a Word document (.docx, .doc) into the editor'}>
            {docxUploading ? <MkSpin /> : WZ_ICON.upload}{hasContent ? 'Replace Word Document' : 'Upload Word Document'}
          </button>
        </>
      )}
      side={{
        icon: WZ_ICON.tagMd,
        title: 'Document Placeholders',
        sub: 'Click a placeholder to insert it at the cursor',
        body: (
          <ClmPlaceholderPanel
            access={phAccess}
            detailsLabel={`${kind.word} Basic Details`}
            content={content}
            onInsertText={t => { if (viewOnly) toast.info('Switch to Editing mode to insert placeholders'); else ted.insertText(t); }}
            onInsertHtml={h => { if (viewOnly) toast.info('Switch to Editing mode to insert placeholders'); else ted.insertHTML(h); }}
            onReplaceHtml={html => { ted.setHTML(html); setContent(html); setDirty(true); toast.success('Product table updated'); }}
          />
        ),
      }}
      ruler={{ margins, onChange: setMargins }}
      note={<>Your draft for <b><MkClip text={docTitle} max={30} /></b> is kept when you return to the form.</>}
      saving={saving || docxUploading}
      blockKeys={pickerOpen || clausePickerOpen || quickAddOpen || segAddOpen || previewOpen || hfEdgeZone !== null}
      onCancel={closeFullPage}
      onReturn={() => void saveAndReturn()}
      onSaveShortcut={() => void handleSave(false)}
    >
      <style>{CTC_EDITOR_CSS}</style>
      <div className="clm-editor-split">
        <div className="tdw-editor-scroll">
          <HeaderFooterPanel
            header={headerConfig} setHeader={h => { setHeaderConfig(h); setDirty(true); }}
            footer={footerConfig} setFooter={f => { setFooterConfig(f); setDirty(true); }}
            onSave={() => handleSave(false)}
            uploadLogoEndpoint={`${kind.libUrl}/upload-header-logo`}
            pageWidth={clmPageSize(pageSetup).w}
            pageMargins={{ left: margins.left, right: margins.right }}
            pageColor={pageSetup.bg}
            readOnly={viewOnly}
            hfRequest={hfRequest}
            pageTotal={pageTotal}
            pageChrome
            pageScope
            skin="clm"
          >
            <div className="tdw-editor">
              {!ted.editor && (
                <div className="tdw-editor-wait"><MkSpin /><span>Preparing editor…</span></div>
              )}
              <CtcEditorContent
                editor={ted.editor}
                pageView
                margins={margins}
                footerText={(footerConfig as { text?: string }).text || ''}
              />
            </div>
          </HeaderFooterPanel>
        </div>
      </div>
      {hfEdgeZone && (
        <ClmHfEdgeModal
          header={headerConfig}
          footer={footerConfig}
          zIndex={220000}
          onClose={() => setHfEdgeZone(null)}
          onApply={next => {
            setHeaderConfig(next.header);
            setFooterConfig(next.footer);
            setDirty(true);
            setHfRequest(r => ({ zone: hfEdgeZone, n: (r?.n ?? 0) + 1, settings: true }));
            setHfEdgeZone(null);
          }}
        />
      )}
      {previewOpen && (
        <Suspense fallback={null}>
          <ClmDocPreviewModal
            endpoint={`${kind.libUrl}/preview-live`}
            docId={editingId ?? null}
            content={previewHtml.current ?? content ?? ''}
            headerConfig={headerConfig as unknown as Record<string, unknown>}
            footerConfig={footerConfig as unknown as Record<string, unknown>}
            sub={[title.trim(), headerCode, name].filter(Boolean).join(' · ')}
            onClose={() => setPreviewOpen(false)}
          />
        </Suspense>
      )}
    </ClmDocEditor>
  );

  return (
    <>
      <style>{TDW_CSS}</style>
      <MasterPopup size="form" width={1240} icon={WZ_ICON.book} className="tdwz"
        title={existing ? `Edit ${kind.noun} · ${headerCode}` : `Draft New ${kind.noun}`}
        sub={step === 1 ? `Step 1 of 2 · ${kind.word} details & applicable parties` : `Step 2 of 2 · Draft the ${word} content with placeholders`}
        busy={saving || fullPage}
        onClose={onClose}
        stages={<MasterStages className="clm-stages" steps={steps} current={step} reached={editingId ? 2 : step} onGoto={n => (n === 1 ? goBack() : void goNext())} />}
        footerStart={<MasterPopupNote icon={MasterIcon.info()}>{step === 1 ? `${kind.noun} ID ${headerCode} is generated automatically` : `Step 2 of 2 · Draft ${kind.word} Content`}</MasterPopupNote>}
        footer={step === 1 ? (
          <>
            <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
            <MasterPopupButton primary busy={saving} onClick={() => void goNext()}>{MasterIcon.save()}Save &amp; Next{MasterIcon.chevronRight()}</MasterPopupButton>
          </>
        ) : (
          <>
            <MasterPopupButton onClick={goBack}>{MasterIcon.chevronLeft()}Previous</MasterPopupButton>
            <MasterPopupButton busy={saving && savingAs === 'draft'} onClick={() => void handleSave(false)}>{MasterIcon.save()}Save as Draft</MasterPopupButton>
            <MasterPopupButton primary busy={saving && savingAs === 'final'} onClick={() => void handleSave(true)}>{MasterIcon.save()}{existing ? `Update ${kind.noun}` : `Submit ${kind.noun}`}</MasterPopupButton>
          </>
        )}>
        {step === 1 ? (
          <>
            <MasterPopupCard icon={WZ_ICON.doc} title={`${kind.noun} Details`} subInline
              sub={`Pick the ${kind.typeLabel.toLowerCase()}, document type and segment — then name the draft`}>
              <MasterFormGrid cols={3}>
                <MasterField label={`${kind.noun} ID`}>
                  <MasterAutoInput value={headerCode} label={`${kind.noun} ID`} />
                </MasterField>
                <MasterField label={kind.typeLabel} required error={errors.name} onAdd={() => setQuickAddOpen(true)} addTitle={`Add ${kind.typeLabel}`}>
                  <MasterPicker single showIcon flat softCode keys searchCount hideCount menuStart menuClassName="tdwz-pk" noun="type" menuMinWidth={420} rows={5}
                    placeholder={`Select ${kind.typeLabel}`}
                    searchPlaceholder={`Search ${kind.typeLabel.toLowerCase()} or ID`}
                    groupTitle={`${kind.typeLabel}s`}
                    selected={name ? [name] : []}
                    options={typeOptions}
                    onChange={v => { setName(v[0] ?? ''); clearErr('name'); }} />
                </MasterField>
                <MasterField label={`${kind.noun} Title`} required error={errors.title} extra={<LabelCount len={title.length} max={TITLE_MAX} />}>
                  <MasterInput maxLength={TITLE_MAX} value={title} placeholder={kind.titlePh}
                    onChange={e => { setTitle(capitalizeFirst(e.target.value.slice(0, TITLE_MAX))); clearErr('title'); }} />
                </MasterField>
                <MasterField label="Document Type" required error={errors.docType}>
                  <MasterPicker single flat hideCount searchable={false} rowIcon={false}
                    placeholder="Select document type" groupTitle="Document types" noun="document type"
                    selected={docType ? [docType] : []} options={docTypeOptions}
                    onChange={v => { if (v[0]) { setDocType(v[0]); clearErr('docType'); } }} />
                </MasterField>
                <MasterField label="Regulatory Status" required error={errors.reg}>
                  <MasterPicker single flat hideCount searchable={false} rowIcon={false}
                    placeholder="Select regulatory status" groupTitle="Regulatory status" noun="regulatory status"
                    selected={regulatory ? [regulatory] : []} options={REG_OPTIONS}
                    onChange={v => { if (v[0] === 'highly' || v[0] === 'less') pickRegulatory(v[0]); }} />
                </MasterField>
                <MasterField label="Segment" required error={errors.segment} onAdd={() => setSegAddOpen(true)} addTitle="Add Segment"
                  badge={regulatory ? `${segmentOptions.length} available` : undefined}>
                  <MasterPicker single showIcon flat softCode rowStatus keys searchCount hideCount menuStart menuClassName="tdwz-pk is-seg" noun="segment" menuMinWidth={460} rows={5}
                    disabled={!regulatory}
                    placeholder={regulatory ? `Select ${regLabel.toLowerCase()} segment` : 'Select regulatory status first'}
                    searchPlaceholder="Search segment name or SG code"
                    groupTitle={`${regLabel} Segments · Segment Master`}
                    selected={segments.slice(0, 1)}
                    options={segmentOptions.map(sg => ({
                      value: sg.name, title: sg.name, code: sg.code, icon: WZ_ICON.grid,
                      meta: sg.buyer_consignee ? [
                        { text: 'Customer ≠ Consignee:', value: sg.buyer_consignee === 'allowed' ? { text: 'Allowed', ok: true } : { text: 'Not Allowed' } },
                        { text: sg.rule_types && (sg.rule_types.length ? `Rules: ${sg.rule_types.map(ruleLabel).join(' · ')}` : 'No segment rule yet') },
                      ] : undefined,
                      status: { label: sg.regulatory_status === 'highly' ? 'High Regulatory' : 'Low Regulatory', ok: sg.regulatory_status !== 'highly' },
                    }))}
                    onChange={v => pickSegment(v[0] ?? '')} />
                </MasterField>
                <MasterField label={`${kind.noun} Purpose`} required error={errors.purpose} extra={<LabelCount len={purpose.length} max={PURPOSE_MAX} />} className="tdwz-span3">
                  <MasterInput maxLength={PURPOSE_MAX} value={purpose} placeholder={kind.purposePh}
                    onChange={e => { setPurpose(e.target.value.slice(0, PURPOSE_MAX)); clearErr('purpose'); }} />
                </MasterField>
              </MasterFormGrid>
              {segInfo && (
                <div className="tdwz-seginfo">
                  {MasterIcon.info()}
                  <span>Customer ≠ Consignee for <b><MkClip text={segInfo.name} max={40} /></b>: <b>{segInfo.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed'}</b>{ccBlocked && ' — only Customer can be selected.'}</span>
                </div>
              )}
            </MasterPopupCard>

            <MasterPopupCard icon={WZ_ICON.users} title="Applicable Parties" subInline invalid={!!errors.party && parties.size > 0} fieldKey="party"
              sub="Choose either the customer side or supplier categories — not both"
              actions={<MkPill tone="cyan" dot>{parties.size} selected</MkPill>}>
              <div className={`tdwz-parties${errors.party && !parties.size ? ' is-err' : ''}`}>
                <section className={`tdwz-sec${supCount ? ' is-lock' : ''}`}>
                  <header className="tdwz-sec__hd">
                    <span className="tdwz-sec__ic">{WZ_ICON.user}</span>
                    <span className="tdwz-sec__tx"><b>Customer</b><small>Pick one party — Customer, Consignee or Both for a shared {word}</small></span>
                    <span className={`tdwz-pill${custPick ? ' is-on' : ''}`}>{custPick ? CUST_SIDES.find(c => c.key === custPick)?.title : 'Not selected'}</span>
                  </header>
                  {supCount > 0 && <div className="tdwz-lock">{WZ_ICON.lock}Supplier is selected — clear the supplier selection to choose a customer side.</div>}
                  <div className="tdwz-cust">
                    {CUST_SIDES.map(c => {
                      const on = custPick === c.key;
                      const inBoth = custPick === 'both' && c.key !== 'both';
                      const frozen = !!custPick && !on && !inBoth;
                      const ccOff = ccBlocked && c.key !== 'customer';
                      const off = supCount > 0 || inBoth || frozen || ccOff;
                      const pickedTitle = CUST_SIDES.find(x => x.key === custPick)?.title;
                      const why = inBoth ? 'Already included in Both'
                        : frozen && !supCount ? `Only one party can be selected — clear ${pickedTitle} first`
                        : ccOff ? 'Customer ≠ Consignee is not allowed for this segment' : undefined;
                      const desc = inBoth ? 'Included in Both' : supCount ? c.desc : frozen ? `Clear ${pickedTitle} to select` : ccOff ? 'Not allowed for this segment' : c.desc;
                      return (
                        <button key={c.key} type="button" role="radio" aria-checked={on} disabled={off} title={why}
                          className={`tdwz-card tdwz-card--c${on ? ' is-on' : ''}${off ? ' is-dis' : ''}`} onClick={() => pickCustomer(c.key)}>
                          <span className="tdwz-card__ic">{c.icon}</span>
                          <span className="tdwz-card__tx"><b>{c.title}</b><small>{desc}</small></span>
                          {inBoth ? <span className="tdwz-inc">{MasterIcon.check(10, 3.2)}</span>
                            : frozen && !supCount ? <span className="tdwz-frz">{WZ_ICON.lock}</span>
                            : <span className="tdwz-radio" />}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className={`tdwz-sec${custPick ? ' is-lock' : ''}`}>
                  <header className="tdwz-sec__hd">
                    <span className="tdwz-sec__ic">{WZ_ICON.box}</span>
                    <span className="tdwz-sec__tx"><b>Supplier</b><small>Every supplier category this {word} applies to — pick any</small></span>
                    <span className={`tdwz-pill${supCount ? ' is-on' : ''}`}>{supCount} of {supplierPickable.length} selected</span>
                    <button type="button" className="tdwz-all" disabled={!!custPick} onClick={toggleAllSuppliers}>{supAllOn ? 'Clear all' : 'Select all'}</button>
                  </header>
                  {custPick && <div className="tdwz-lock">{WZ_ICON.lock}Customer side is selected — clear the customer selection to choose suppliers.</div>}
                  <div className="tdwz-sup">
                    {PARTY_SUPPLIER.map(p => {
                      const meta = SUPPLIER_META[p.value];
                      const on = parties.has(p.value);
                      const blocked = !kind.supplierOk(p.value) && !on;
                      const off = !!custPick || blocked;
                      return (
                        <button key={p.value} type="button" role="checkbox" aria-checked={on} disabled={off}
                          title={blocked && !custPick ? `Not available for ${nounLc}s` : undefined}
                          className={`tdwz-card tdwz-card--s${on ? ' is-on' : ''}${off ? ' is-dis' : ''}`} onClick={() => toggleParty(p.value)}>
                          <span className="tdwz-card__ic">{meta?.icon ?? WZ_ICON.box}</span>
                          <span className="tdwz-card__tx"><b>{meta?.title ?? p.label}</b><small>{meta?.desc ?? ''}</small></span>
                          <span className="tdwz-chk">{MasterIcon.check(11, 3.2)}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>
              {errors.party && <div className="tdwz-err">{errors.party}</div>}
            </MasterPopupCard>
          </>
        ) : (
          <div className="tdwz-cta">
            <span className="tdwz-cta__orb"><span className="tdwz-cta__ic">{WZ_ICON.penLg}</span></span>
            <span className={`tdwz-cta__tag${hasContent ? ' is-on' : ''}`}><i />{hasContent ? 'DRAFT IN PROGRESS' : 'NOT STARTED'}</span>
            <b className="tdwz-cta__t">Draft {kind.word} Content</b>
            <p className="tdwz-cta__s">
              Write the body of <b><MkClip text={title.trim() || `this ${nounLc}`} max={40} /></b> in a full page editor
              {name && <> — <MkClip text={name} max={30} /></>}{segments[0] && <> for <MkClip text={segments[0]} max={30} /></>}. Your draft is kept when you come back here.
            </p>
            {!hasContent && (
              <div className="tdwz-cta__fs">
                <div className="tdwz-cta__f"><span>{WZ_ICON.expandSm}</span>Distraction-free full page editor</div>
                <div className="tdwz-cta__f"><span>{WZ_ICON.tag}</span>Insert party, shipment &amp; goods placeholders</div>
                <div className="tdwz-cta__f"><span>{WZ_ICON.bold}</span>Rich formatting — headings, lists &amp; alignment</div>
              </div>
            )}
            <MasterPopupButton primary busy={opening} onClick={openFullPage}>
              {opening ? 'Opening Full Page View…' : <>{WZ_ICON.expand}{hasContent ? 'Continue in Full Page View' : 'Click here to open Full Page View'}</>}
            </MasterPopupButton>
          </div>
        )}
      </MasterPopup>

      {editorShell}

      {docxUploading && createPortal(
        <div className="tdw-block">
          <div className="tdw-block__box">
            <MkSpin />
            <b>Uploading &amp; converting…</b>
            <span>Please wait — a large file can take a few seconds.</span>
            <small>Max 1,000,000 characters (~1 MB)</small>
          </div>
        </div>,
        document.body,
      )}

      {segAddOpen && (
        <div className="tdwz-segadd">
          <SegmentModal
            existing={null}
            nextCode={nextSegmentCode(knownSegments.map(s => ({ code: s.code ?? '' })))}
            existingSegments={knownSegments}
            onClose={() => setSegAddOpen(false)}
            onSave={onCreateSegment}
          />
        </div>
      )}

      {quickAddOpen && (
        <ClmDocTypeModal
          kind={kindKey}
          existing={null}
          code={nextSeqCode(names.map(n => n.code), kind.typePrefix)}
          names={names}
          onClose={() => setQuickAddOpen(false)}
          onSave={onAddNewName}
        />
      )}

      <ClmInsertPlaceholderModal
        open={pickerOpen}
        documentHtml={content}
        allowedParties={allowedPartiesOf(phAccess)}
        onClose={() => setPickerOpen(false)}
        onInsert={(token) => { const isHtml = /^\s*</.test(token); if (isHtml) ted.insertHTML(token); else ted.insertText(token); toast.success('Placeholder added', isHtml ? undefined : token); setPickerOpen(false); }}
        onReplaceDocumentHtml={(html) => { ted.setHTML(html); setContent(html); setDirty(true); toast.success('Product table updated'); setPickerOpen(false); }}
      />

      {clausePickerOpen && (
        <ClmClausePicker
          docCode={headerCode}
          docKind={nounLc}
          documentHtml={content}
          onClose={() => setClausePickerOpen(false)}
          onInsert={ted.insertHTML}
        />
      )}
    </>
  );
}

const TDW_CSS = `
.tdw-edpills { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tdw-saved {
  display: inline-flex; align-items: center; gap: 6px; height: 20px; padding: 0 9px;
  border-radius: 999px; background: #d1fae5; border: 1px solid #a7f3d0; color: #047857;
  font: 700 10.5px/1 'DM Sans', sans-serif; white-space: nowrap;
}
.tdw-editor-scroll { flex: 1; min-width: 0; min-height: 0; overflow-y: auto; background: #eef0f6; }
.cde .clm-editor-split > .tdw-editor-scroll { flex: 1 1 0; }
.tdw-editor { position: relative; min-height: 240px; outline: none; font-size: 13.5px; line-height: 1.6; color: #0c4a6e; }
.tdw-editor-wait { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 20px; color: #0e7490; font-size: 12.5px; font-weight: 700; }
.tdw-editor table { table-layout: fixed; width: 100%; }
.tdw-editor td, .tdw-editor th { overflow-wrap: break-word; word-break: break-word; }
.tdw-editor ul { list-style: disc outside; padding-left: 1.6em; margin: .4em 0; }
.tdw-editor ol { list-style: decimal outside; padding-left: 1.6em; margin: .4em 0; }
.tdw-editor ul ul { list-style: circle outside; }
.tdw-editor ul ul ul { list-style: square outside; }
.tdw-editor ol ol { list-style: lower-alpha outside; }
.tdw-editor ol ol ol { list-style: lower-roman outside; }
.tdw-editor li { margin: .15em 0; }
.tdw-block {
  position: fixed; inset: 0; z-index: 220000;
  display: flex; align-items: center; justify-content: center;
  background: rgba(8,30,42,.5); backdrop-filter: blur(2px);
}
.tdw-block__box {
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  width: 300px; padding: 26px 24px 22px; border-radius: 18px; text-align: center;
  background: #fff; box-shadow: 0 24px 60px rgba(8,40,60,.32);
}
.tdw-block__box b { font-size: 16px; font-weight: 800; color: #0c2c3a; }
.tdw-block__box span { font-size: 12.5px; font-weight: 500; color: #5e7888; line-height: 1.5; }
.tdw-block__box small { font-size: 11px; font-weight: 700; color: #0e7490; }
[data-bs-theme="dark"] .tdw-saved { background: rgba(16,185,129,.14); border-color: rgba(16,185,129,.35); color: #6ee7b7; }
[data-bs-theme="dark"] .tdw-editor-scroll { background: #100c1c; }
[data-bs-theme="dark"] .tdw-editor { color: #e2e8f0; }
[data-bs-theme="dark"] .tdw-block__box { background: #1e293b; }
[data-bs-theme="dark"] .tdw-block__box b { color: #e2e8f0; }
`;

/* Live character counter vs the 1,000,000-char (~1 MB) render limit. Amber near
   the cap, red once over — so users know before a download/upload fails. */
const TDW_RENDER_MAX_CHARS = 1000000;
/* Self-updating character counter. It subscribes to the editor's own `input`
 * events (fired on typing, execCommand formatting, and HTML inserts) and tracks
 * length in its OWN state, so the parent modal doesn't re-render on each edit —
 * that whole-tree re-render was the editor lag (QA #40). `baseLength` seeds the
 * count from freshly-loaded content; `remountKey` (the full-page flag) makes the
 * listener re-attach when the editor element is re-created by the portal. */
/* One number, and it is the writer's own (QA #14, CS-18).
 *
 * This used to show the size of the HTML beside the text count, because the
 * limit was measured on the HTML — so raising a selection's font size, which
 * wraps it in <span style="font-size:…">, moved the figure that decides
 * without a word being typed. Formatting a document is not writing it, so the
 * count is the text and nothing else: shorten the document and it falls,
 * restyle it and it does not move. Same reading as the CTC editor. */
function TdwCharCounter({ textLength }: { textLength: number }) {
  const pct = textLength / TDW_RENDER_MAX_CHARS;
  const over = textLength > TDW_RENDER_MAX_CHARS;
  return (
    <span
      className={`cde-pill${over ? ' is-over' : pct > 0.8 ? ' is-warn' : ''}`}
      title={over
        ? `This document is ${textLength.toLocaleString()} characters — over the ${TDW_RENDER_MAX_CHARS.toLocaleString()} the PDF and Word exports can carry. They stay blocked until it is shortened.`
        : `${TDW_RENDER_MAX_CHARS.toLocaleString()} character limit for the PDF / Word export. Formatting does not count towards it.`}>
      {textLength.toLocaleString()} / {TDW_RENDER_MAX_CHARS.toLocaleString()} characters
    </span>
  );
}
