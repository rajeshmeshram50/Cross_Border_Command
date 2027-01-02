import { Fragment, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
import PdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { useConfirm } from '../../../contexts/ConfirmContext';
import api from '../../../api';
import { clmApiProblem } from '../shared/clmShared';

pdfjsLib.GlobalWorkerOptions.workerSrc = PdfjsWorkerUrl as unknown as string;
import { MasterFormStyles } from '../../master/masterFormKit';
import ClmInsertPlaceholderModal from '../document-masters/ClmInsertPlaceholderModal';
import { clmUploadedLogo } from '../shared/doc-editor/clmHeaderLogo';
import HeaderFooterPanel, { DEFAULT_HEADER, DEFAULT_FOOTER, HEADER_TEXT_MAX, formatPageNumber, hfCommitEdit, type HeaderConfig, type FooterConfig } from '../../hrms/doc-templates/HeaderFooterPanel';
import { useCtcEditor, useCtcPageCount, CtcEditorContent, waitForPagination, DEFAULT_MARGINS, contentTextLength, htmlTextLength, preCheckMax, type CtcMargins } from './CtcRichEditor';
import ClmDocEditor, { ClmDocUploadLabel, type ClmDocChip } from '../shared/doc-editor/ClmDocEditor';
import { ClmWordImportDialog, DEFAULT_PAGE_SETUP, WORD_IMPORT_ACCEPT, clmPageSize, type ClmPageSetup, type ClmWordImportMode } from '../shared/doc-editor/ClmDocChrome';
import ClmPlaceholderPanel from '../shared/doc-editor/ClmPlaceholderPanel';
import ClmClausePicker from '../shared/doc-editor/ClmClausePicker';
import { PH_FIELDS, withContactDesignation, type PhAccess } from '../shared/placeholder-catalog';

const loadDocPreview = () => import('../shared/doc-editor/ClmDocPreviewModal');
const ClmDocPreviewModal = lazy(loadDocPreview);
const dsv = (d: React.ReactNode, size = 16) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const DOC_IC = {
  id: dsv(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><line x1="14" y1="9" x2="18" y2="9" /><line x1="14" y1="13" x2="18" y2="13" /><path d="M6 16c.5-1.5 1.7-2 3-2s2.5.5 3 2" /></>),
  doc: dsv(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  users: dsv(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  cal: dsv(<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>),
  pen: dsv(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>, 20),
  penPane: dsv(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>),
  globe: dsv(<><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>),
  shield: dsv(<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />),
  tag: dsv(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>),
  book: dsv(<><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>, 14),
  eye: dsv(<><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></>, 14),
  save: dsv(<><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" /></>, 14),
  upload: dsv(<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></>, 14),
};
const isoDmy = (v: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v); return m ? `${m[3]}/${m[2]}/${m[1]}` : v; };
const PH_GROUP_LABEL = { customer: 'Customer', consignee: 'Consignee', supplier: 'Supplier', standard: 'Standard' } as const;
import { type CtcContract } from './clmOpsData';
import { useOpsTheme, type OpsTokens } from './useOpsTheme';
import { type CtcVersion, type CtcSigner } from './clmCtcModals';
import CtcActivityLogs, { type CtcLogApprover } from './CtcActivityLogs';
import CtcRejectionRemarks, { type CtcRjApprover } from './CtcRejectionRemarks';
import CtcClarificationDrawer, { type CtcNote } from './CtcClarificationDrawer';
import CtcResendPopup from './CtcResendPopup';
import CtcESignRequest from './CtcESignRequest';
import { sentStamp, saveBlob } from './ctcListKit';
import { type Clarification } from './clmOpsData';
import { MasterHeaderButton, MasterFormGrid, MasterField, MasterInput, MasterDateField, MasterPicker, MasterIcon, MkClip, MkPill } from '../../../components/master-kit';
import CtcFormHeader, { CtcPanel as Panel, CtcPanelRail as CollapsedBar } from './CtcFormHeader';
import CtcFormFooter from './CtcFormFooter';
import ClmDocTypeModal, { nextSeqCode } from '../document-masters/ClmDocTypeModal';
import CtcApprovalPopup from './CtcApprovalPopup';
import CtcCounterpartyPicker from './CtcCounterpartyPicker';
import { CtcPartyCards, CtcPartyTable } from './CtcPartiesView';
import CtcSummaryPanel from './CtcSummaryPanel';
import CtcVersionsPopup, { rowsOf } from './CtcVersionsPopup';
import Tooltip from '../../../components/ui/Tooltip';
import { Shimmer } from '../../../components/ui/Shimmer';
import './ctc.css';

const AG_TYPE_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="16" y2="17" /></svg>;

const CTC_DOCX_MAX_BYTES = 1024 * 1024;
const CTC_RENDER_MAX_CHARS = 1000000;

/** Character count pill, as in the Trade Documents / Agreements editor. */
function CtcCharCounter({ length }: { length: number }) {
  const over = length > CTC_RENDER_MAX_CHARS;
  return (
    <MkPill tone={over ? 'red' : length / CTC_RENDER_MAX_CHARS > 0.8 ? 'amber' : 'teal'} dot
      title={over
        ? `This contract is ${length.toLocaleString()} characters — over the ${CTC_RENDER_MAX_CHARS.toLocaleString()} the PDF and Word exports can carry. They stay blocked until it is shortened.`
        : `${CTC_RENDER_MAX_CHARS.toLocaleString()} character limit for the PDF / Word export. Formatting does not count towards it.`}>
      {length.toLocaleString()} / {CTC_RENDER_MAX_CHARS.toLocaleString()} characters
    </MkPill>
  );
}

type Org = { email?: string; id: number; name: string; shortCode: string; state: string; country: string; city: string; grad: string; initials: string; sub: string; logoUrl?: string | null; logoPath?: string | null };

const ORG_GRADS = ['#0891B2,#0B4F63', '#0891b2,#0e7490', '#16a34a,#15803d', '#D97706,#B45309', '#0E7490,#0891B2', '#DB2777,#9D174D'];
const orgInitials = (s: string) => (s || '').trim().split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase() || 'CO';
function mapCompany(row: Record<string, unknown>, i: number): Org {
  const name = String(row.company_name ?? row.name ?? 'Organisation');
  const code = String(row.short_code ?? row.code ?? '');
  const state = String(row.state ?? '') || '—';
  const city = String(row.city ?? '');
  const logoUrl = row.logo_url ? String(row.logo_url) : null;
  const logoPath = row.logo ? String(row.logo) : (logoUrl ? (logoUrl.match(/\/storage\/(.+)$/)?.[1] ?? null) : null);
  return { email: row.email ? String(row.email) : undefined, id: Number(row.id ?? i), name, shortCode: code || '—', state, country: String(row.country ?? 'India'), city, grad: ORG_GRADS[i % ORG_GRADS.length], initials: (code || orgInitials(name)).slice(0, 2).toUpperCase(), sub: [code, state].filter(Boolean).join(' · '), logoUrl, logoPath };
}

const svgI = (d: React.ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const ICON_SUM = svgI(<polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />);
const ICON_EDIT = svgI(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>);
/* Send for Counterparty Sign & Negotiation: the prototype's link icon (15px, stroke 2.3). */
const ICON_SIGN = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 17l-1.5 1.5a2.1 2.1 0 0 1-3-3L11 11" /><path d="M13 7l1.5-1.5a2.1 2.1 0 0 1 3 3L13 13" /><path d="M8 12h8" /></svg>;
const ICON_BELL = svgI(<><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>);
const ICON_CHECK = svgI(<polyline points="20 6 9 17 4 12" />);
const ICON_EYE = svgI(<><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></>);
const ICON_DL = svgI(<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>);
const ICON_CERT = svgI(<><circle cx="12" cy="8" r="6" /><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" /></>);

const STAGES = [
  { n: 1, label: 'Agreement Drafting',                 sub: 'Create or upload agreement draft' },
  { n: 2, label: 'Internal Review & Approval',         sub: 'Internal validation and approval workflow' },
  { n: 3, label: 'Counterparty Negotiation & Signing', sub: 'Negotiation, approval, and signing process' },
];

const AG_TITLE_MAX = 255;

type CP = { name: string; initials: string; country: string; phone: string; email: string; grad: string; badge: string; referred: string; sourceType?: string; sourceId?: string | number; sourceDbId?: number; category?: string; contact?: { name: string; email?: string; phone?: string; designation?: string } };

const cpKindLabel = (c: CP): string => ({ buyer: 'Customer', customer: 'Customer', consignee: 'Consignee', supplier: 'Supplier', vendor: 'Supplier' } as Record<string, string>)[(c.sourceType || c.badge || '').toLowerCase()] ?? 'Party';

export default function ClmCtcForm({ editing, onClose, onSaved }: { editing: CtcContract | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const ops = useOpsTheme('cyan');
  const t = ops.dark ? { ...ops, surface: '#09141a', tableBg: '#09141a', border: 'rgba(255,255,255,.08)', cellBorder: 'rgba(255,255,255,.06)', text: '#e2e8f0', textStrong: '#e2f3f7', textSub: '#a3bfcb', textMuted: '#8fb1bf' } : ops;
  const [stage, setStage] = useState(1);
  const [cps, setCps] = useState<CP[]>([]);
  const [org, setOrg] = useState<Org | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [agTypes, setAgTypes] = useState<{ value: string; label: string; fullLabel?: string; code?: string; by?: string; desc?: string; used?: number; off?: boolean }[]>([]);
  const [agTypesLoading, setAgTypesLoading] = useState(true);
  const [picker, setPicker] = useState(false);
  const [resubmitting, setResubmitting] = useState(false);
  const [moving, setMoving] = useState(false);
  const [submittingApproval, setSubmittingApproval] = useState(false);
  const [margins, setMargins] = useState<CtcMargins>(DEFAULT_MARGINS);
  const [agTitle, setAgTitle] = useState(editing?.title ?? '');
  const [agType, setAgType] = useState(editing?.type ?? '');
  const [effDate, setEffDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [draft, setDraft] = useState('');
  const [sentForApproval, setSentForApproval] = useState(false);
  const [workingId, setWorkingId] = useState<number | null>(editing?.dbId ?? null);
  const [record, setRecord] = useState<Record<string, unknown> | null>(null);
  // A new contract shows the code it will get (store assigns the same one under a lock).
  const [nextCode, setNextCode] = useState('');
  const [codeLoading, setCodeLoading] = useState(!editing?.dbId);
  useEffect(() => {
    if (editing?.dbId) return;
    let alive = true;
    api.get('/clm/ctc-contracts/next-code').then(r => { if (alive) setNextCode(String(r.data?.data?.code ?? '')); }).catch(() => { /* falls back to "New Contract" */ })
      .finally(() => { if (alive) setCodeLoading(false); });
    return () => { alive = false; };
  }, [editing?.dbId]);
  const ctcCode = String((record?.code as string) ?? editing?.id ?? '') || nextCode;
  const [logsOpen, setLogsOpen] = useState(false);
  const [rjOpen, setRjOpen] = useState(false);
  const [dcOpen, setDcOpen] = useState(false);
  const [shrOpen, setShrOpen] = useState(false);
  const [resendOpen, setResendOpen] = useState(false);
  const [editCp, setEditCp] = useState<number | null>(null);
  const [footStatus, setFootStatus] = useState<HTMLElement | null>(null);
  const [footAction, setFootAction] = useState<HTMLElement | null>(null);
  const [vhMain, setVhMain] = useState(false);
  const [agTypeAdd, setAgTypeAdd] = useState(false);
  const submitRef = useRef<(() => void) | null>(null);
  const [hydrating, setHydrating] = useState(!!editing?.dbId);
  const { user: authUser } = useAuth();
  const brandedDefaults = useMemo(() => {
    const headerTitle = String(authUser?.branch_name ?? authUser?.client_name ?? DEFAULT_HEADER.title).slice(0, HEADER_TEXT_MAX);
    return { ...DEFAULT_HEADER, show_logo: false, title: headerTitle } as HeaderConfig;
  }, [authUser?.branch_name, authUser?.client_name]);
  const [header, setHeader] = useState<HeaderConfig>(brandedDefaults);
  const [footer, setFooter] = useState<FooterConfig>(DEFAULT_FOOTER);

  const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
  // Read through a ref so the polling interval, set up once, always sees the latest Zoho request id.
  const zohoIdRef = useRef<unknown>(null);
  zohoIdRef.current = record?.zoho_request_id ?? null;
  const refreshRecord = async (id?: number | null) => {
    const rid = id ?? workingId;
    if (!rid) return;
    const url = zohoIdRef.current ? `/clm/ctc-contracts/${rid}/sync-signature` : `/clm/ctc-contracts/${rid}`;
    try {
      const res = await api.get(url);
      const next = (res.data?.data ?? res.data ?? null) as Record<string, unknown> | null;
      setRecord(prev => {
        try { if (prev && next && JSON.stringify(prev) === JSON.stringify(next)) return prev; } catch {  }
        return next;
      });
    }
    catch {  }
  };

  const approval = String((record?.approval_status as string) ?? (sentForApproval ? 'pending' : ''));
  const signDecline = (() => {
    const recs = (Array.isArray(record?.signing_recipients) ? record!.signing_recipients : []) as { name?: string; declined?: boolean; decline_reason?: string }[];
    const d = recs.find(r => r.declined);
    if (d) return { by: d.name || 'a signer', reason: d.decline_reason || '', expired: false };
    // An expired / recalled request voids the signing too (the backend sets signature_declined_at, cp_declined)
    // with no signer marked declined: it is revised and resent the same way.
    return record?.cp_declined || record?.signature_declined_at ? { by: '', reason: 'Signing request expired', expired: true } : null;
  })();
  const signedLock = (() => {
    const recs = (Array.isArray(record?.signing_recipients) ? record!.signing_recipients : []) as { signed?: boolean }[];
    const allSigned = recs.length > 0 && recs.every(r => r.signed);
    return allSigned || String(record?.status ?? '') === 'signed' || (Number(record?.stage) || 0) >= 4;
  })();
  const pollBusy = useRef(false);
  const zohoPoll = stage >= 3 && !!record?.zoho_request_id;
  useEffect(() => {
    if (!workingId || stage < 2 || signedLock) return;

    const tick = async () => {
      if (pollBusy.current || document.visibilityState === 'hidden') return;
      pollBusy.current = true;
      try { await refreshRecord(); } finally { pollBusy.current = false; }
    };

    // Stage 3 with a Zoho request: check the signing status with Zoho every 10 seconds.
    const iv = window.setInterval(tick, zohoPoll ? 10000 : 20000);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onVisible); };
  }, [workingId, stage, signedLock, zohoPoll]); // eslint-disable-line react-hooks/exhaustive-deps

  const signedDocUrl = String((record?.signed_document_url as string) ?? '');
  const editLock = !( !approval || approval === 'rejected' || !!signDecline );
  const lockReason: 'approval' | 'signing' | 'signed' | null =
    !editLock ? null : signedLock ? 'signed' : (approval === 'approved' || stage >= 3) ? 'signing' : 'approval';

  useEffect(() => { document.body.style.overflow = 'hidden'; document.documentElement.style.overflow = 'hidden'; return () => { document.body.style.overflow = ''; document.documentElement.style.overflow = ''; }; }, []);

  useEffect(() => {
    let alive = true;
    api.get('/clm/ctc-organisations')
      .then(res => { if (!alive) return; const rows = Array.isArray(res.data) ? res.data : (res.data?.data ?? []); setOrgs(rows.map(mapCompany)); })
      .catch(() => { if (alive) setOrgs([]); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (editing?.dbId || org || !orgs.length) return;
    const mine = orgs.find(o => o.id === Number(authUser?.branch_id))
      ?? orgs.find(o => o.name.trim().toLowerCase() === String(authUser?.branch_name ?? '').trim().toLowerCase());
    const pick = mine ?? orgs[0];
    setOrg(pick);
    /* Only a logo uploaded in Header Settings shows in the header (as in Trade Documents), never the organisation's own. */
    setHeader(h => ({ ...h, title: (pick.name?.trim() || brandedDefaults.title).slice(0, HEADER_TEXT_MAX) }));
  }, [orgs]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!orgs.length) return;
    setOrg(prev => {
      if (!prev || prev.id) return prev;
      const key = (s: string) => (s || '').trim().toLowerCase();
      const byCode = prev.shortCode && prev.shortCode !== '—'
        ? orgs.find(o => key(o.shortCode) === key(prev.shortCode))
        : undefined;
      return byCode ?? orgs.find(o => key(o.name) === key(prev.name)) ?? prev;
    });
  }, [orgs, org?.id, org?.name, org?.shortCode]);

  useEffect(() => {
    let alive = true;
    api.get('/clm/agreement-types')
      .then(res => { if (!alive) return; const rows = (res.data?.data ?? res.data ?? []) as Record<string, unknown>[]; setAgTypes(rows.map(r => {
        const name = String(r.name ?? r.code ?? '');
        return { value: name, label: name.length > 30 ? name.slice(0, 30) + '…' : name, fullLabel: name, code: r.code ? String(r.code) : undefined, by: r.created_by_name ? String(r.created_by_name) : undefined, desc: r.description ? String(r.description) : undefined, used: Number(r.in_use ?? 0) || 0, off: String(r.status ?? 'active').toLowerCase() === 'inactive' };
      }).filter(o => o.value)); })
      .catch(() => { if (alive) setAgTypes([]); })
      .finally(() => { if (alive) setAgTypesLoading(false); });
    return () => { alive = false; };
  }, []);

  const mainVersions = (Array.isArray(record?.versions) ? record!.versions : []) as CtcVersion[];
  const mainVersionNo = mainVersions.filter(v => (v.status || '').toLowerCase() === 'under review').length;
  const rjVersions = mainVersions;
  const rjApprovers = (Array.isArray(record?.approvers) ? record!.approvers : []) as CtcRjApprover[];
  const rjCount = mainVersions.filter(v => (v.status || '').toLowerCase() === 'rejected').length
    || rjApprovers.filter(a => String(a.status ?? '').toLowerCase() === 'rejected').length;
  const dcSigners: CtcRjApprover[] = ((Array.isArray(record?.signing_recipients) ? record!.signing_recipients : []) as { name?: string; signed?: boolean; declined?: boolean; decline_reason?: string; signed_at?: string | null }[])
    .map(r => ({ name: r.name, status: r.declined ? 'declined' : r.signed ? 'signed' : 'pending', desig: 'Authorised Signatory', remark: r.decline_reason, acted_at: r.signed_at ?? undefined }));
  const dcCount = mainVersions.filter(v => /^(declined|expired)$/i.test(v.status || '')).length || (signDecline ? 1 : 0);
  const shrList = (Array.isArray(record?.clarifications) ? record!.clarifications : []) as Clarification[];
  const shrWait = shrList.filter(c => !c.response).length;
  const shrNotes = (Array.isArray(record?.notes) ? record!.notes : []) as CtcNote[];
  const revising = !!workingId && (approval === 'rejected' || !!signDecline);
  /* After an internal rejection the draft must change before it goes back: it is compared with the content of the
     version the approvers rejected (the latest draft version), not with the saved draft, which Save Draft overwrites. */
  const rejectedV = approval === 'rejected' ? rowsOf(mainVersions)[0]?.v ?? null : null;
  const [rejectedHtml, setRejectedHtml] = useState<string | null>(null);
  useEffect(() => {
    setRejectedHtml(null);
    if (!workingId || rejectedV === null) return;
    let alive = true;
    api.get(`/clm/ctc-contracts/${workingId}/versions`, { params: { content: rejectedV } })
      .then(({ data }) => { if (alive) setRejectedHtml(String(data?.data?.content ?? '')); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [workingId, rejectedV]);
  const sameText = (h: string) => h.replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim();
  // Contract Basic Details as loaded: after a rejection / decline, changing them is a revision too.
  const loadedBasics = useRef<string | null>(null);
  const basicsKey = [agTitle.trim(), agType, effDate, endDate].join('|');
  const unrevised = rejectedHtml !== null && sameText(draft || '') === sameText(rejectedHtml) && (loadedBasics.current === null || basicsKey === loadedBasics.current);
  const shrLive = rjApprovers.length > 0 && (!!record?.submitted_at || sentForApproval);
  const goStage = (n: number) => setStage(Math.min(n, STAGES.length));
  const furthestStage = Math.min(STAGES.length, Math.max(stage, Number(record?.stage) || 1));
  const startRevision = () => { setResendOpen(false); setDraftSavedAt(null); goStage(1); };
  const goStageFromStepper = (n: number) => { if (n > furthestStage) return; goStage(n); };

  useEffect(() => {
    const dbId = editing?.dbId;
    if (!dbId) return;
    let alive = true;
    api.get(`/clm/ctc-contracts/${dbId}`).then(res => {
      if (!alive) return;
      const r = (res.data?.data ?? res.data ?? {}) as Record<string, unknown>;
      setRecord(r);
      setWorkingId(dbId);
      if (r.approval_status) setSentForApproval(true);
      setStage(Math.min(STAGES.length, Math.max(1, Number(r.stage) || 1)));
      const d = (v: unknown) => (v ? String(v).slice(0, 10) : '');
      setAgTitle(String(r.title ?? ''));
      setAgType(String(r.agreement_type ?? ''));
      setEffDate(d(r.eff_date));
      setEndDate(d(r.end_date));
      if (loadedBasics.current === null) loadedBasics.current = [String(r.title ?? '').trim(), String(r.agreement_type ?? ''), d(r.eff_date), d(r.end_date)].join('|');
      setDraft(String(r.content ?? ''));
      setQualityDraft(String(r.content ?? ''));
      if (r.org_name) setOrg({ id: 0, name: String(r.org_name), shortCode: String(r.org_short_code ?? '—'), state: String(r.org_state ?? '—'), country: String(r.org_country ?? 'India'), city: '', grad: ORG_GRADS[0], initials: orgInitials(String(r.org_name)), sub: [r.org_short_code, r.org_state].filter(Boolean).join(' · ') });
      const cpArr = (Array.isArray(r.counterparties) ? r.counterparties : []) as Record<string, unknown>[];
      setCps(cpArr.map((c, i) => ({ name: String(c.name ?? ''), initials: orgInitials(String(c.name ?? '')), country: String(c.country ?? ''), phone: String(c.phone ?? ''), email: String(c.email ?? ''), grad: ORG_GRADS[i % ORG_GRADS.length], badge: String(c.badge ?? ''), referred: String(c.referred ?? c.name ?? ''), sourceType: c.source_type ? String(c.source_type) : undefined, sourceId: (c.source_id as string | number | undefined) ?? undefined, sourceDbId: (c.source_db_id as number | undefined) ?? undefined, category: c.category ? String(c.category) : undefined, contact: c.contact_name || c.contact_email ? { name: String(c.contact_name || c.contact_email || ''), email: c.contact_email ? String(c.contact_email) : undefined, phone: c.contact_phone ? String(c.contact_phone) : undefined, designation: c.contact_designation ? String(c.contact_designation) : undefined } : undefined })));
      if (r.header_config) setHeader(clmUploadedLogo({ ...brandedDefaults, ...(r.header_config as object) } as HeaderConfig));
      const pc = (r.page_config ?? null) as { margin_left?: number; margin_right?: number; margin_x?: number } | null;
      if (pc) setMargins({
        left:  Number(pc.margin_left  ?? pc.margin_x ?? DEFAULT_MARGINS.left),
        right: Number(pc.margin_right ?? pc.margin_x ?? DEFAULT_MARGINS.right),
      });
      if (r.footer_config) setFooter({ ...DEFAULT_FOOTER, ...(r.footer_config as object) } as FooterConfig);
    }).catch(() => { if (alive) toast.error('Could not load', 'Failed to open this agreement for editing.'); })
      .finally(() => { if (alive) setHydrating(false); });
    return () => { alive = false; };
  }, [editing?.dbId]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    if (!agTitle.trim()) { toast.error('Missing title', 'Enter an agreement title'); setStage(1); return; }
    toast.success('Contract stored in repository', agTitle);
    onSaved();
  };

  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  /* The content as of the last Save Contract Draft click: Submit unlocks only from that button, and locks again if the content changes after it. */
  const [savedDraft, setSavedDraft] = useState<string | null>(null);
  const markSaved = () => { setDraftSavedAt(new Date().toISOString()); setSavedDraft(draft); };
  /* Draft Quality scores the content as of the last Save Draft (or as loaded from the server), not the live editor. */
  const [qualityDraft, setQualityDraft] = useState('');
  const formSaved = !!draftSavedAt && savedDraft === draft;
  // Every Save Draft (editor, Ctrl+S, footer) records the saved time, so step 3 turns green.
  const saveDraft = async (mark = true): Promise<boolean> => {
    if (!editing?.dbId) {
      if (mark) markSaved();
      setQualityDraft(draft);
      toast.success('Draft saved', 'It is kept in this form and saved to the contract when you Submit & Send for Approval.');
      return true;
    }
    try {
      await api.put(`/clm/ctc-contracts/${editing.dbId}`, {
        title: agTitle, agreement_type: agType || null,
        content: draft || null, page_config: { margin_left: margins.left, margin_right: margins.right, margin_x: margins.left }, header_config: clmUploadedLogo(header), footer_config: footer,
        eff_date: effDate || null, end_date: endDate || null,
      });
      if (mark) markSaved();
      setQualityDraft(draft);
      toast.success('Draft saved', agTitle || 'Contract draft');
      return true;
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error('Could not save the draft', msg || 'Please try again.');
      return false;
    }
  };

  /* Version History (stage 1): make an older version the draft. Only the content is versioned, so
     counterparties and basic details stay; the draft is saved with Save Draft / the resend as usual. */
  const switchVersion = async ({ v, no }: { v: number; no: number }): Promise<boolean> => {
    if (!workingId) return false;
    const ok = await confirm({
      title: `Switch to Contract V${no}?`,
      message: `The draft content will be replaced with Contract V${no}. Unsaved changes to the draft will be lost. All versions are kept.`,
      tone: 'teal', icon: 'arrow-left-right-line', confirmLabel: `Switch to V${no}`, cancelLabel: 'Cancel',
    });
    if (!ok) return false;
    try {
      const { data } = await api.get(`/clm/ctc-contracts/${workingId}/versions`, { params: { content: v } });
      const html = String(data?.data?.content ?? '');
      if (!htmlTextLength(html)) { toast.error('Nothing to switch to', `Contract V${no} has no draft content.`); return false; }
      setDraft(html);
      toast.success(`Switched to Contract V${no}`, 'The draft now has this version. Save it to keep the change.');
      return true;
    } catch (e) {
      toast.error('Could not switch version', clmApiProblem(e, 'Please try again.'));
      return false;
    }
  };

  const submitForApproval = async (approval: { approvers: { name: string; email: string; role: string; mandatory: boolean }[]; days: number; reminder: number }): Promise<boolean> => {
    if (submittingApproval) return false;
    if (unrevised) { toast.error('Draft not revised', 'Change the draft as per the rejection remarks before sending it again for internal approval.'); return false; }
    if (!agTitle.trim()) { toast.error('Missing title', 'Enter an agreement title in Step 2.'); return false; }
    setSubmittingApproval(true);
    const payload = {
      title: agTitle, agreement_type: agType || null,
      org_name: org?.name ?? null, org_short_code: org?.shortCode ?? null, org_state: org?.state ?? null, org_country: org?.country ?? null,
      counterparties: cps.map(c => ({ name: c.name, country: c.country, phone: c.phone, email: c.email, badge: c.badge, referred: c.referred, source_type: c.sourceType ?? null, source_id: c.sourceId ?? null, source_db_id: c.sourceDbId ?? null, category: c.category ?? null, contact_name: c.contact?.name ?? null, contact_email: c.contact?.email ?? null, contact_phone: c.contact?.phone ?? null, contact_designation: c.contact?.designation ?? null })),
      eff_date: effDate || null, end_date: endDate || null,
      content: draft || null, page_config: { margin_left: margins.left, margin_right: margins.right, margin_x: margins.left }, header_config: clmUploadedLogo(header), footer_config: footer,
      approvers: approval.approvers, days_to_approve: approval.days, reminder_days: approval.reminder,
    };
    try {
      if (workingId) {
        await api.post(`/clm/ctc-contracts/${workingId}/resubmit`, payload);
        setSentForApproval(true);
        await refreshRecord(workingId);
        goStage(2);
        await new Promise(res => setTimeout(res, 60));
        toast.success('Sent for approval', `${agTitle} is back in the approval queue.`);
      } else {
        const res = await api.post('/clm/ctc-contracts', payload);
        const newId = Number((res.data?.data as { dbId?: number } | undefined)?.dbId ?? 0) || null;
        setSentForApproval(true);
        setWorkingId(newId);
        await refreshRecord(newId);
        goStage(2);
        await new Promise(res => setTimeout(res, 60));
        toast.success('Sent for approval', `${agTitle} is now in the approval queue.`);
      }
      return true;
    } catch (e) {
      toast.error('Could not submit', errMsg(e) || 'Please try again.');
      return false;
    } finally {
      setSubmittingApproval(false);
    }
  };

  const sendNote = async (text: string): Promise<void> => {
    if (!workingId) return;
    try {
      await api.post(`/clm/ctc-contracts/${workingId}/notes`, { text, audience: 'approvers' });
      toast.success('Note sent', 'Shared with all internal approvers.');
      await refreshRecord();
    } catch (e) { toast.error('Could not send note', errMsg(e) || 'Please try again.'); throw e; }
  };

  const respondToClarification = async (response: string, clarificationId?: number): Promise<boolean> => {
    if (!workingId) return false;
    try {
      await api.post(`/clm/ctc-contracts/${workingId}/respond`, { response, ...(clarificationId ? { clarification_id: clarificationId } : {}) });
      toast.success('Response sent', 'Your reply was sent to the approver.');
      await refreshRecord();
      return true;
    } catch (e) { toast.error('Could not send', errMsg(e) || 'Please try again.'); return false; }
  };

  const resubmitDraft = async (approval?: { approvers: { name: string; email: string; role: string; mandatory: boolean }[]; days: number; reminder: number }): Promise<boolean> => {
    if (!workingId || resubmitting) return false;
    if (unrevised) { toast.error('Draft not revised', 'Change the draft as per the rejection remarks before sending it again for internal approval.'); setStage(1); return false; }
    if (!agTitle.trim()) { toast.error('Missing title', 'Enter an agreement title in Step 2.'); setStage(1); return false; }
    setResubmitting(true);
    try {
      await api.post(`/clm/ctc-contracts/${workingId}/resubmit`, {
        content: draft || null, title: agTitle, agreement_type: agType || null, eff_date: effDate || null, end_date: endDate || null, page_config: { margin_left: margins.left, margin_right: margins.right, margin_x: margins.left }, header_config: clmUploadedLogo(header), footer_config: footer,
        ...(approval ? { approvers: approval.approvers, days_to_approve: approval.days, reminder_days: approval.reminder } : {}),
      });
      await refreshRecord();
      goStage(2);
      toast.success('Resubmitted', 'Revised draft sent back for internal review.');
      return true;
    } catch (e) { toast.error('Could not resubmit', errMsg(e) || 'Please try again.'); return false; }
    finally { setResubmitting(false); }
  };
  const prevApprovers = (Array.isArray(record?.approvers) ? record!.approvers : []) as { name?: string; email?: string; role?: string; mandatory?: boolean; status?: string }[];

  const remindSigning = async () => {
    if (!workingId) return;
    try {
      const res = await api.post(`/clm/ctc-contracts/${workingId}/remind-signing`);
      toast.success('Reminder sent', res.data?.message ?? 'Signers reminded via Zoho Sign.');
      void refreshRecord(workingId); // the new reminder shows in the Signing Timeline
    }
    catch (e) { toast.error('Could not send reminder', errMsg(e) || 'Please try again.'); }
  };

  const moveToRepository = async () => {
    if (!workingId || moving) return;
    setMoving(true);
    try {
      await api.post(`/clm/ctc-contracts/${workingId}/move-to-repository`, {});
      await refreshRecord();
    } catch (e) { toast.error('Could not move', errMsg(e) || 'Please try again.'); }
    finally { setMoving(false); }
  };

  return (
    <div className="ctc-form mk-std">
      <MasterFormStyles />
      <div className="ctc-shell">

        <CtcFormHeader
          code={ctcCode || 'New Contract'} codeLoading={codeLoading && !ctcCode}
          status={signedLock ? 'Signed' : signDecline ? (signDecline.expired ? 'Signing Request Expired' : 'Declined by Counterparty') : (Number(record?.stage) || stage) >= 3 ? 'Sent for Signature'
            : approval === 'approved' ? 'Internally Approved' : approval === 'rejected' ? 'Rejected' : approval ? 'Pending Approval' : 'Draft'}
          steps={STAGES}
          current={stage}
          furthest={furthestStage}
          stopped={approval === 'rejected' ? 2 : signDecline ? 3 : null}
          onStep={goStageFromStepper}
          rejection={rjCount && !signDecline
            ? { onClick: () => setRjOpen(true), count: rjCount }
            : { offTitle: signDecline ? 'Declined by the counterparty · see Declined Contract Reasons' : 'No rejection remarks yet · remarks appear here when an internal approver rejects' }}
          declined={dcCount
            ? { onClick: () => setDcOpen(true), count: dcCount }
            : { offTitle: 'No declined reasons yet · reasons appear here when a counterparty declines to sign' }}
          share={shrLive
            ? { onClick: () => setShrOpen(true), count: shrWait || shrList.length || undefined, pulse: true }
            : { offTitle: 'Enabled once this contract is sent for internal approval' }}
          onLogs={workingId ? () => setLogsOpen(true) : undefined}
          onClose={onClose}
        />
        {dcOpen && (
          <CtcRejectionRemarks mode="decline" code={ctcCode} title={agTitle} zIndex={9100}
            type={agTypes.find(o => o.value === agType)?.fullLabel ?? (agType || undefined)} version={mainVersionNo || undefined}
            savedAt={rjVersions[rjVersions.length - 1]?.date}
            versions={rjVersions}
            approvers={dcSigners}
            rejectionReason={signDecline?.reason || undefined}
            onClose={() => setDcOpen(false)} />
        )}
        {rjOpen && (
          <CtcRejectionRemarks code={ctcCode} title={agTitle} zIndex={9100}
            type={agTypes.find(o => o.value === agType)?.fullLabel ?? (agType || undefined)} version={mainVersionNo || undefined}
            savedAt={rjVersions[rjVersions.length - 1]?.date}
            versions={rjVersions} approvers={rjApprovers}
            rejectionReason={record?.rejection_reason ? String(record.rejection_reason) : undefined}
            onClose={() => setRjOpen(false)} />
        )}
        {shrOpen && (
          <CtcClarificationDrawer mode="owner" contractId={workingId ?? undefined} zIndex={9100} code={ctcCode} title={agTitle}
            state={approval === 'approved' ? 'ok' : approval === 'rejected' ? 'x' : approval === 'clarification' ? 'c' : 'p'}
            type={agTypes.find(o => o.value === agType)?.fullLabel ?? (agType || undefined)} typeCode={agTypes.find(o => o.value === agType)?.code}
            version={mainVersionNo || undefined}
            counterparty={cps[0]?.name} counterpartyCode={cps[0]?.sourceId != null ? String(cps[0].sourceId) : undefined} moreCounterparties={Math.max(0, cps.length - 1)} referred={cps[0]?.referred}
            from={effDate} to={endDate} sent={sentStamp(record?.submitted_at ? String(record.submitted_at) : null)}
            approvers={rjApprovers.map(a => ({ ...a, name: String(a.name ?? '') }))}
            createdBy={String((record?.created_by_name as string) ?? '') || undefined} me={authUser?.name}
            clarifications={shrList} notes={shrNotes} canSend={shrWait > 0}
            onSend={async (text, target) => { if (!(await respondToClarification(text, target?.id))) throw new Error('not sent'); }}
            onNote={approval === 'pending' || approval === 'clarification' ? sendNote : undefined}
            onClose={() => setShrOpen(false)} />
        )}
        {logsOpen && (
          <CtcActivityLogs code={ctcCode} title={agTitle} zIndex={9100} dbId={workingId}
            approvers={(Array.isArray(record?.approvers) ? record!.approvers : []) as CtcLogApprover[]}
            versions={(Array.isArray(record?.versions) ? record!.versions : []) as CtcVersion[]}
            signers={(Array.isArray(record?.signing_recipients) ? record!.signing_recipients : []) as CtcSigner[]}
            onClose={() => setLogsOpen(false)} />
        )}

        <div className="ctc-stagebody">
          {hydrating && <CtcFormShimmer />}
          {!hydrating && stage === 1 && (
            <Stage1
              margins={margins} setMargins={setMargins}
              cps={cps} agTypes={agTypes} agTypesLoading={agTypesLoading}
              onAddCp={() => setPicker(true)} onRemoveCp={(idx) => setCps(cps.filter((_, j) => j !== idx))} onEditCp={(idx) => setEditCp(idx)} onAddAgType={() => setAgTypeAdd(true)}
              agTitle={agTitle} setAgTitle={setAgTitle} agType={agType} setAgType={setAgType}
              effDate={effDate} setEffDate={setEffDate} endDate={endDate} setEndDate={setEndDate}
              draft={draft} setDraft={setDraft} qualityDraft={qualityDraft}
              contractId={workingId ?? editing?.dbId ?? null}
              header={header} setHeader={setHeader} footer={footer} setFooter={setFooter}
              submitRef={submitRef}
              isEditing={!!editing?.dbId} onSaveDraft={saveDraft} draftSavedAt={formSaved ? draftSavedAt : null} code={ctcCode}
              createdOn={String((record?.created_at as string) ?? new Date().toISOString())} createdBy={String((record?.created_by_name as string) ?? authUser?.name ?? '')}
              versionNo={mainVersionNo || undefined} onVersions={() => setVhMain(true)}
              onSubmitForApproval={submitForApproval}
              editLock={editLock} lockReason={lockReason} signedUrl={signedDocUrl}
              resubmitMode={!!workingId && (approval === 'rejected' || !!signDecline)} onResubmit={resubmitDraft} resubmitting={resubmitting} prevApprovers={prevApprovers}
              onNext={() => goStage(2)}
            />
          )}
          {!hydrating && stage > 1 && <StageReview footStatus={footStatus} footAction={footAction} t={t} stage={stage} cps={cps} org={org} agTitle={agTitle} agType={agType} effDate={effDate} endDate={endDate} draft={draft} header={header} footer={footer} sentForApproval={sentForApproval} workingId={workingId} record={record} approval={approval} onResubmitEdit={() => { if (approval === 'rejected') setResendOpen(true); else startRevision(); }} onMoveToRepository={moveToRepository} onRefresh={refreshRecord} onRemind={remindSigning} onExit={onClose} onNext={() => goStage(stage + 1)} onSave={save} />}
        </div>
        <CtcFormFooter steps={STAGES} current={stage} furthest={furthestStage} onStep={goStageFromStepper} statusRef={setFootStatus} actionRef={setFootAction}
          actionLabel={stage === 1
            ? (resubmitting ? 'Resubmitting…' : revising ? 'Resend for Internal Approval' : editing?.dbId ? 'Update & Send for Approval' : 'Submit & Send for Approval')
            : stage < furthestStage ? 'Next Stage' : undefined}
          actionIcon={stage === 1
            ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
            : undefined}
          actionBusy={stage === 1 && resubmitting}
          actionDisabled={hydrating || (stage === 1 ? editLock || !formSaved || unrevised : stage >= furthestStage)}
          actionTitle={stage === 1 && editLock ? 'This contract is locked — it can be edited only if it is rejected or declined' : stage === 1 && !formSaved ? 'Click Save Contract Draft in Draft Contract to enable' : stage === 1 && unrevised ? 'The draft is the same as the rejected version · revise it to resend' : stage === 1 && revising ? 'Resend the revised contract for internal approval' : stage > 1 && stage >= furthestStage ? 'Complete this stage first' : undefined}
          onAction={() => { if (stage === 1) submitRef.current?.(); else goStageFromStepper(stage + 1); }} />
      </div>

      {stage === 1 && revising && footStatus && createPortal(<span className="cff-pill is-x"><i />{signDecline ? (signDecline.expired ? 'Revising after the signing request expired' : 'Revising after counterparty decline') : `Revising for approval round ${mainVersionNo + 1}`}</span>, footStatus)}
      {resendOpen && (
        <CtcResendPopup code={ctcCode} title={agTitle} zIndex={9100}
          version={mainVersionNo || undefined} nextVersion={mainVersionNo + 1} round={mainVersionNo || 1} approverCount={rjApprovers.length}
          rejections={rjApprovers.filter(a => String(a.status ?? '').toLowerCase() === 'rejected').map(a => ({ name: String(a.name ?? 'Approver'), desig: a.desig || a.designation || a.role, at: a.acted_at, remark: a.remark || (record?.rejection_reason ? String(record.rejection_reason) : undefined) }))}
          onClose={() => setResendOpen(false)} onEdit={startRevision} />
      )}
      {vhMain && <CtcVersionsPopup code={ctcCode || 'New Contract'} dbId={workingId} versions={mainVersions} zIndex={9100}
        onSwitch={workingId && !editLock ? switchVersion : undefined} onClose={() => setVhMain(false)} />}
      {agTypeAdd && (
        <ClmDocTypeModal
          kind="agreement"
          existing={null}
          code={nextSeqCode(agTypes.map(o => o.code ?? ''), 'AT')}
          names={agTypes.map((o, i) => ({ id: -(i + 1), code: o.code ?? '', name: o.value }))}
          onClose={() => setAgTypeAdd(false)}
          onSave={async (form) => {
            const r = await api.post('/clm/agreement-types', form);
            const row = (r.data?.data ?? {}) as Record<string, unknown>;
            const name = String(row.name ?? form.name);
            setAgTypes(prev => (prev.some(o => o.value === name) ? prev : [...prev, { value: name, label: name.length > 30 ? name.slice(0, 30) + '…' : name, fullLabel: name, code: row.code ? String(row.code) : undefined, by: row.created_by_name ? String(row.created_by_name) : undefined, desc: form.description, used: 0 }]));
            setAgType(name); setAgTypeAdd(false);
            toast.success('Agreement type created', name);
          }} />
      )}
      {editCp != null && cps[editCp] && (() => {
        const cur = cps[editCp];
        const kindOf = (c: CP) => (c.sourceType || c.badge || '').toLowerCase();
        const others = cps.filter((_, j) => j !== editCp);
        return (
          <CtcCounterpartyPicker
            code={ctcCode}
            zIndex={9100}
            initial={{ ...cur, sourceType: kindOf(cur), sourceId: String(cur.sourceId ?? ''), sourceDbId: Number(cur.sourceDbId ?? 0) }}
            usedTypes={others.map(kindOf)}
            taken={{ buyer: others.find(c => kindOf(c) === 'buyer')?.name, consignee: others.find(c => kindOf(c) === 'consignee')?.name }}
            onClose={() => setEditCp(null)}
            onPick={(cp) => { setCps(cps.map((c, j) => (j === editCp ? cp : c))); setEditCp(null); }}
          />
        );
      })()}
      {picker && (
        <CtcCounterpartyPicker
          code={ctcCode}
          zIndex={9100}
          usedTypes={cps.map(c => (c.sourceType || c.badge || '').toLowerCase())}
          taken={{
            buyer: cps.find(c => (c.sourceType || c.badge || '').toLowerCase() === 'buyer')?.name,
            consignee: cps.find(c => (c.sourceType || c.badge || '').toLowerCase() === 'consignee')?.name,
          }}
          onClose={() => setPicker(false)}
          onPick={(cp) => {
            const type = (cp.sourceType || cp.badge || '').toLowerCase();
            const labelOf: Record<string, string> = { buyer: 'customer', consignee: 'consignee', supplier: 'supplier' };
            if (cps.some(c => (c.sourceType || c.badge || '').toLowerCase() === type)) {
              toast.error('Already added', `Only one ${labelOf[type] ?? type} is allowed. Remove the existing one to change it.`);
              return;
            }
            setCps([...cps, cp]);
            setPicker(false);
          }}
        />
      )}

    </div>
  );
}

function CtcFormShimmer() {
  const head = (n: 1 | 2 | 3) => (
    <div className={`ctf-shh ctf-shh--${n}`}>
      <div className="ctf-shh__ic" />
      <div className="ctf-shh__ln" />
    </div>
  );
  const body = (n: number) => (
    <div className="ctc-mid-scroll ctf-scroll is-still">
      {Array.from({ length: n }).map((_, i) => (
        i % 4 === 0
          ? <Shimmer key={i} height={48} radius={12} />
          : <Shimmer key={i} height={12} width={i % 3 === 0 ? '70%' : i % 5 === 0 ? '55%' : '100%'} radius={6} />
      ))}
    </div>
  );
  return (
    <div className="ctc-workspace">
      <div className="ctf-col"><div className="ctf-shcard">{head(1)}{body(6)}</div></div>
      <div className="ctf-col is-mid"><div className="ctf-shcard">{head(2)}{body(11)}</div></div>
      <div className="ctf-col"><div className="ctf-shcard">{head(3)}{body(7)}</div></div>
    </div>
  );
}

function Stage1(p: {
  cps: CP[]; agTypes: { value: string; label: string; fullLabel?: string; code?: string; by?: string; desc?: string; used?: number; off?: boolean }[]; agTypesLoading: boolean;
  onAddCp: () => void; onRemoveCp: (idx: number) => void; onEditCp: (idx: number) => void; onAddAgType?: () => void;
  agTitle: string; setAgTitle: (s: string) => void; agType: string; setAgType: (s: string) => void;
  effDate: string; setEffDate: (s: string) => void; endDate: string; setEndDate: (s: string) => void;
  draft: string; setDraft: (s: string) => void; qualityDraft: string;
  contractId: number | null;
  header: HeaderConfig; setHeader: (h: HeaderConfig) => void; footer: FooterConfig; setFooter: (f: FooterConfig) => void;
  margins: CtcMargins; setMargins: (m: CtcMargins) => void;
  submitRef?: React.MutableRefObject<(() => void) | null>;
  isEditing: boolean; onSaveDraft: (mark?: boolean) => Promise<boolean>; draftSavedAt: string | null; code?: string; createdOn?: string; createdBy?: string; versionNo?: number; onVersions?: () => void;
  onSubmitForApproval: (approval: { approvers: { name: string; email: string; role: string; mandatory: boolean }[]; days: number; reminder: number }) => Promise<boolean>;
  resubmitMode: boolean; onResubmit: (approval?: { approvers: { name: string; email: string; role: string; mandatory: boolean }[]; days: number; reminder: number }) => Promise<boolean>; resubmitting?: boolean;
  prevApprovers?: { name?: string; email?: string; role?: string; mandatory?: boolean; status?: string }[];
  editLock?: boolean; lockReason?: 'approval' | 'signing' | 'signed' | null; signedUrl?: string;
  onNext: () => void;
}) {
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [midStep, setMidStep] = useState<1 | 2 | 3>(p.resubmitMode ? 3 : 1);
  // Counterparties stay as sent; Contract Basic Details (type, title, dates) can be changed after a rejection or
  // decline, in Edit & Resend, until every counterparty signer has signed (editLock covers review, signing and signed).
  const prevLocked = !!p.editLock || !!p.resubmitMode;
  const basicsLocked = !!p.editLock;
  const [editorFs, setEditorFs] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const { margins, setMargins } = p;
  const [docxBusy, setDocxBusy] = useState(false);
  const [docxPhase, setDocxPhase] = useState<'convert' | 'paginate'>('convert');
  const [docxPages, setDocxPages] = useState(0);
  const header = p.header, setHeader = p.setHeader, footer = p.footer, setFooter = p.setFooter;
  const [phOpen, setPhOpen] = useState(false);
  const [clauseOpen, setClauseOpen] = useState(false);
  const [pageSetup, setPageSetup] = useState<ClmPageSetup>(DEFAULT_PAGE_SETUP);
  const [viewOnly, setViewOnly] = useState(false);
  const [hfRequest, setHfRequest] = useState<{ zone: 'header' | 'footer'; n: number; settings?: boolean }>();
  const previewHtml = useRef<string | null>(null);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [resubmitApprovalOpen, setResubmitApprovalOpen] = useState(false);
  const docxRef = useRef<HTMLInputElement | null>(null);
  // The Word file waiting in the import dialog (Replace / Insert / Append, as in Trade Documents).
  const [wordFile, setWordFile] = useState<File | null>(null);
  const [wordError, setWordError] = useState<string | null>(null);
  const [editorLen, setEditorLen] = useState<number | null>(null);
  const ctcEd = useCtcEditor({
    value: p.draft,
    onChange: (html, len) => { p.setDraft(html); setEditorLen(len); },
    editable: !p.editLock,
    onLimit: (attempted, max) => toast.error(
      'Content limit reached',
      `That would take this agreement to ${attempted.toLocaleString()} characters — the limit is ${max.toLocaleString()}. Past it the PDF and Word exports stop working, so it was not added.`,
    ),
  });

  useEffect(() => {
    const ed = ctcEd.editor;
    if (!ed || editorLen !== null) return;
    const html = ed.getHTML();
    if (!html || html === '<p></p>') return;
    setEditorLen(contentTextLength(ed));
  }, [ctcEd.editor, p.draft, editorLen]);
  const insertText = (text: string) => ctcEd.insertText(text);
  const insertHtml = (html: string) => ctcEd.insertHTML(html);
  const pageTotal = useCtcPageCount(ctcEd.editor);
  const onModeChange = (ro: boolean) => {
    setViewOnly(ro || !!p.editLock);
    if (p.editLock && ctcEd.editor && !ctcEd.editor.isDestroyed) ctcEd.editor.setEditable(false, false);
  };
  const readOnlyDoc = viewOnly || !!p.editLock;
  const uploadDocx = async (file: File, mode: ClmWordImportMode) => {
    if (docxBusy) return;
    setWordError(null);
    const isWord = /\.docx?$/i.test(file.name)
      || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      || file.type === 'application/msword';
    if (!isWord) {
      setWordError('Please upload a .doc or .docx file — PDFs aren’t supported here.');
      return;
    }
    if (file.size > CTC_DOCX_MAX_BYTES) {
      setWordError(`${file.name} is ${(file.size / 1024 / 1024).toFixed(1)} MB. Word documents must be 1 MB or smaller.`);
      return;
    }
    const fd = new FormData(); fd.append('docx', file);
    setDocxPhase('convert');
    setDocxBusy(true);
    try {
      const res = await api.post('/clm/docx-to-html', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const html = String(res.data?.html ?? '');
      const incoming = htmlTextLength(html);
      if (!incoming) { setWordError('The document appears to be empty.'); return; }
      const kept = mode === 'replace' || !ctcEd.editor ? 0 : contentTextLength(ctcEd.editor);
      if (kept + incoming > preCheckMax(CTC_RENDER_MAX_CHARS)) {
        setWordError(
          `${file.name} would take this agreement to ${(kept + incoming).toLocaleString()} characters — the limit is ${CTC_RENDER_MAX_CHARS.toLocaleString()}. Split it into smaller agreements, or shorten it before uploading.`,
        );
        return;
      }
      const houseFontHtml = html.replace(/font-family\s*:[^;"']*;?/gi, '');

      const beforeImport = ctcEd.editor?.getHTML() ?? p.draft ?? '';
      if (mode === 'replace') ctcEd.setHTML(houseFontHtml);
      else if (mode === 'append') ctcEd.editor?.chain().focus('end').insertContent(houseFontHtml).run();
      else ctcEd.insertHTML(houseFontHtml);
      const seeded = ctcEd.editor ? contentTextLength(ctcEd.editor) : htmlTextLength(houseFontHtml);
      if (seeded > CTC_RENDER_MAX_CHARS) {
        ctcEd.setHTML(beforeImport);
        setWordError(
          `${file.name} comes to ${seeded.toLocaleString()} characters — the limit is ${CTC_RENDER_MAX_CHARS.toLocaleString()}. Split it into smaller agreements, or shorten it before uploading.`,
        );
        return;
      }
      setWordFile(null);
      if (mode === 'replace') (ctcEd.editor?.view.dom.closest('.ctc-mid-scroll') as HTMLElement | null)?.scrollTo({ top: 0 });
      setDocxPhase('paginate');
      setDocxPages(0);
      await waitForPagination(ctcEd.editor, setDocxPages);
      toast.success(mode === 'replace' ? (beforeImport && beforeImport !== '<p></p>' ? 'Replaced' : 'Imported') : 'Imported', `${file.name} ${mode === 'replace' ? 'loaded into' : 'added to'} the editor.`);
    } catch (e: any) {
      setWordError(e?.response?.data?.message ?? 'The file could not be read. It may be damaged or password protected.');
    } finally {
      setDocxBusy(false);
    }
  };
  const SUB_TEXT: Record<number, [string, string]> = {
    1: ['Counterparty Details', 'Party, contact & address details'],
    2: ['Contract Basic Details', 'Type, value, validity & renewal'],
    3: ['Draft Contract', 'Write the contract with clauses & T&C'],
  };
  const MID_STEPS = [
    { n: 1, label: 'Counter Party Details', next: 'Next: Agreement Details' },
    { n: 2, label: 'Agreement Basic Details', next: 'Next: Draft Content' },
    { n: 3, label: 'Draft Agreement Content', next: 'Next: Internal Review' },
  ] as const;
  const toast = useToast();
  const [errors, setErrors] = useState<{ title?: boolean; type?: boolean; effDate?: boolean; endDate?: boolean }>({});

  const validateStep1 = (): boolean => {
    if (!p.cps.length) { toast.error('Counterparty required', 'Add at least one counterparty before continuing.'); setMidStep(1); return false; }
    return true;
  };
  // The end date is at least the day after the effective date (the same day cannot be picked).
  const endBeforeEff = !!p.effDate && !!p.endDate && p.endDate <= p.effDate;
  const loadedEffDate = useRef<string | null>(null);
  useEffect(() => {
    if (loadedEffDate.current === null && p.effDate) loadedEffDate.current = p.effDate;
  }, [p.effDate]);
  const loadedEndDate = useRef<string | null>(null);
  useEffect(() => {
    if (loadedEndDate.current === null && p.endDate) loadedEndDate.current = p.endDate;
  }, [p.endDate]);

  const dayAfterISO = (iso: string) => {
    const d = new Date(`${iso}T00:00:00`);
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const todayISO = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const endBeforeToday = !!p.endDate && p.endDate < todayISO && p.endDate !== loadedEndDate.current;
  const effBeforeToday = !!p.effDate && p.effDate < todayISO && p.effDate !== loadedEffDate.current;

  const validateStep2 = (): boolean => {
    const e = { title: !p.agTitle.trim(), type: !p.agType, effDate: !p.effDate || effBeforeToday, endDate: endBeforeEff || endBeforeToday };
    setErrors(e);
    if (e.title)        { toast.error('Agreement name required', 'Enter the agreement title.'); setMidStep(2); return false; }
    if (e.type)         { toast.error('Agreement type required', 'Select the agreement type.'); setMidStep(2); return false; }
    if (!p.effDate)     { toast.error('Effective date required', 'Select the effective date.'); setMidStep(2); return false; }
    if (effBeforeToday) { toast.error('Invalid effective date', 'Effective date cannot be earlier than today.'); setMidStep(2); return false; }
    if (endBeforeEff)   { toast.error('Invalid end date', 'End date must be after the effective date.'); setMidStep(2); return false; }
    if (endBeforeToday) { toast.error('Invalid end date', 'End date cannot be earlier than today.'); setMidStep(2); return false; }
    return true;
  };
  const basicTerm = (() => {
    const from = Date.parse(p.effDate), to = Date.parse(p.endDate);
    if (Number.isNaN(from) || Number.isNaN(to) || to < from) return '';
    const days = Math.round((to - from) / 86400000) + 1;
    const months = Math.round(days / 30.4);
    return `${days} day${days === 1 ? '' : 's'}${months >= 1 ? ` · ~${months} month${months === 1 ? '' : 's'}` : ''}`;
  })();
  const validateAll = (): boolean => validateStep1() && validateStep2();
  if (p.submitRef) {
    p.submitRef.current = () => {
      if (p.editLock) return;
      if (p.resubmitMode) { if (!p.resubmitting && validateAll()) setResubmitApprovalOpen(true); return; }
      if (validateAll()) setApprovalOpen(true);
    };
  }
  const [navBusy, setNavBusy] = useState(false);
  const [draftSaving, setDraftSaving] = useState(false);
  const saveDraftClick = async (mark = true): Promise<boolean> => {
    if (draftSaving) return false;
    if (!htmlTextLength(p.draft ?? '')) { toast.error('Nothing to save', 'Write the contract content in the full page editor first.'); return false; }
    setDraftSaving(true);
    try { return await p.onSaveDraft(mark); } finally { setDraftSaving(false); }
  };
  const goStep = (n: 1 | 2 | 3) => {
    setNavBusy(true);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      setMidStep(n);
      setNavBusy(false);
    }));
  };
  const readingOnly = !!p.editLock;
  // Section cards and footer dots: back is free; forward runs the same checks as Save & Next
  // (a counterparty for Contract Basic Details; title, type and effective date for Draft Contract).
  const jumpMid = (n: 1 | 2 | 3) => {
    if (navBusy || n === midStep) return;
    if (n > midStep && !readingOnly) {
      if (midStep === 1 && !validateStep1()) return;
      if (n === 3 && !validateStep2()) return;
    }
    setMidStep(n);
  };
  const midNext = () => {
    if (navBusy) return;
    if (midStep === 1) { if (!readingOnly && !validateStep1()) return; goStep(2); }
    else if (midStep === 2) { if (!readingOnly && !validateStep2()) return; goStep(3); }
    else p.onNext();
  };
  const midBack = () => { if (midStep > 1) setMidStep((midStep - 1) as 1 | 2 | 3); };
  return (
    <div className="ctc-workspace">
      <div className={`ctf-col is-side${leftOpen ? '' : ' is-shut'}`}>
        {!leftOpen ? <CollapsedBar title="Counterparty Details" dir="left" onExpand={() => setLeftOpen(true)} /> :
        <Panel title="Counterparty Details" sub="Party this contract is executed with" onCollapse={() => setLeftOpen(false)} collapseDir="left">
          <div className="ctc-mid-scroll ctc-noshrink ctf-scroll">
            {p.cps.length === 0 && !prevLocked ? (
              <div className="cfl-empty">
                <div className="cfl-orb"><span className="cfl-orb__r" /><span className="cfl-orb__r is-2" /><span className="cfl-orb__c"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21h18" /><path d="M5 21V7l7-4 7 4v14" /><path d="M9 21v-6h6v6" /></svg></span></div>
                <span className="cfl-pill"><i />No Counterparty Yet</span>
                <h4>Counterparty Details</h4>
                <p>Add the party this contract is executed with — pick a customer, supplier or consignee from your masters.</p>
                <div className="cfl-feats">
                  <div className="cfl-feat"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg></span>Customer, supplier or consignee</div>
                  <div className="cfl-feat"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22 6 12 13 2 6" /></svg></span>Contact &amp; country auto-filled</div>
                  <div className="cfl-feat"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="16" y2="17" /></svg></span>Used across every contract stage</div>
                </div>
                <MasterHeaderButton className="cfl-add" onClick={p.onAddCp}>{MasterIcon.plus()}Add Counterparty</MasterHeaderButton>
              </div>
            ) : (
              <CtcPartyCards parties={p.cps} locked={prevLocked} onRemove={p.onRemoveCp} onAdd={p.onAddCp}
                canAdd={!['buyer', 'consignee', 'supplier'].every(tp => p.cps.some(c => (c.sourceType || c.badge || '').toLowerCase() === tp))} />
            )}
          </div>
        </Panel>}
      </div>

      <div className="ctf-col is-mid">
        <Panel title="Stage 1: Contract Drafting" sub="Draft contract terms, counterparty &amp; commercials" icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M3 9h18" /><path d="M9 21V9" /></svg>}>
          <div className={`ctc-mid-scroll ctf-scroll${midStep < 3 ? ' ctc-noshrink' : ''}`}>

            <div className="cfp-subs">
              {MID_STEPS.map((s, i) => {
                const filled = s.n === 1 ? p.cps.length > 0
                  : s.n === 2 ? !!(p.agTitle.trim() && p.agType && p.effDate)
                  : (editorLen ?? htmlTextLength(p.draft ?? '')) > 0 && (!!p.draftSavedAt || !!p.contractId);
                // Step 3 has no step after it: it is done once the draft content is saved.
                const on = midStep === s.n, done = s.n === 3 || p.contractId ? filled : midStep > s.n;
                const [label, sub] = SUB_TEXT[s.n];
                return (
                  <Fragment key={s.n}>
                    <div className={`cfp-sub${on ? ' is-current' : ''}${done ? ' is-done' : ''}`} role="button" tabIndex={0} title={label}
                      onClick={() => jumpMid(s.n)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jumpMid(s.n); } }}>
                      <span className="cfp-sub__ico">
                        {done
                          ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                          : s.n === 1
                          ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21h18" /><path d="M5 21V7l8-4v18" /><path d="M19 21V11l-6-4" /></svg>
                          : s.n === 2
                          ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="16" y2="17" /></svg>
                          : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></svg>}
                        <span className="cfp-sub__n">{done ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg> : s.n}</span>
                      </span>
                      <span className="cfp-sub__tx"><b>{label}</b><small>{sub}</small></span>
                      {on && !done && <span className="cfp-sub__flag">In Progress</span>}
                      {done && <span className="cfp-sub__flag is-done">Completed</span>}
                    </div>
                    {i < 2 && <span className={`cfp-sub__link${done ? ' is-done' : ''}`} />}
                  </Fragment>
                );
              })}
            </div>

            {midStep === 1 && (
              <div className="cfm-card">
                <div className="cfm-card__hd">
                  <span className="cfm-card__ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg></span>
                  <div className="cfm-card__t"><b>Contract Counterparties</b><small>Parties this contract is executed with · and how each is referred to</small></div>
                  {!prevLocked && !['buyer', 'consignee', 'supplier'].every(tp => p.cps.some(c => (c.sourceType || c.badge || '').toLowerCase() === tp)) && (
                    <MasterHeaderButton onClick={p.onAddCp}>{MasterIcon.plus()}Add Counterparty</MasterHeaderButton>
                  )}
                </div>
                {p.cps.length === 0 ? (
                  <div className="cfm-empty">
                    <span className="cfm-empty__ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg></span>
                    <b>No counterparties added yet</b>
                    <span>Use <em>Add Counterparty</em> to pick a customer, supplier or consignee and set how it is referred to in this contract.</span>
                  </div>
                ) : (
                  <CtcPartyTable parties={p.cps} locked={prevLocked} onRemove={p.onRemoveCp} onEdit={p.onEditCp} zIndex={9100} code={p.code} />
                )}
              </div>
            )}

            {midStep === 2 && (
              <div className="cfm-card">
                <div className="cfm-card__hd">
                  <span className="cfm-card__ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="16" y2="17" /></svg></span>
                  <div className="cfm-card__t"><b>Contract Basic Details</b><small>Agreement type, title and the period this contract is valid for</small></div>
                </div>
                <div className="cfm-sec"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></svg>Agreement</span></div>
                <MasterFormGrid cols={2}>
                  <MasterField label="Agreement Type" required error={errors.type && !p.agType ? 'Agreement type is required' : undefined} onAdd={basicsLocked ? undefined : p.onAddAgType} addTitle="Add Agreement Type">
                    <MasterPicker single showIcon flat snug softCode hideCount pageSize={50} noun="type" menuMinWidth={460}
                      menuClassName="ctc-pick-menu" groupIcon={AG_TYPE_ICO} chipIcon={AG_TYPE_ICO}
                      options={[...p.agTypes].sort((x, y) => Number(!!x.off) - Number(!!y.off)).map(o => ({
                        ...(o.off ? { off: `${o.fullLabel ?? o.value} · Inactive in the master · cannot be selected` } : {}),
                        value: o.value, title: o.fullLabel ?? o.value, code: o.code,
                        icon: AG_TYPE_ICO,
                        meta: [
                          { icon: MasterIcon.user(), text: o.by ? `Created by ${o.by}` : '' },
                          { text: o.used ? `${o.used} agreement${o.used > 1 ? 's' : ''} linked` : 'Not linked yet' },
                        ],
                        keywords: [o.code, o.by].filter(Boolean).join(' '),
                      }))}
                      selected={p.agType ? [p.agType] : []} onChange={v => p.setAgType(v[0] ?? '')}
                      placeholder={p.agTypesLoading ? 'Loading…' : (p.agTypes.length ? 'Select Agreement Type' : 'No agreement types in master')}
                      groupTitle="Agreement types · Agreement Type Master" searchPlaceholder="Search agreement type name or code" loading={p.agTypesLoading} disabled={basicsLocked} />
                  </MasterField>
                  <MasterField label="Agreement Title" required extra={<span className={`mk-f__count ctc-cnt${p.agTitle.length >= AG_TITLE_MAX ? ' is-full' : ''}`}><b>{p.agTitle.length.toLocaleString('en-IN')}</b>/<b>{AG_TITLE_MAX.toLocaleString('en-IN')}</b></span>} error={errors.title && !p.agTitle.trim() ? 'Agreement title is required' : (p.agTitle.length >= AG_TITLE_MAX ? `Agreement title cannot exceed ${AG_TITLE_MAX} characters.` : undefined)}>
                    <MasterInput value={p.agTitle} onChange={e => p.setAgTitle(e.target.value.slice(0, AG_TITLE_MAX))} maxLength={AG_TITLE_MAX} readOnly={basicsLocked} placeholder="e.g. Annual Supply Agreement — FY 2027" />
                  </MasterField>
                </MasterFormGrid>
                <div className="cfm-sec">
                  <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>Validity</span>
                  <em className={basicTerm ? '' : 'is-nil'}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>{basicTerm ? `Contract term · ${basicTerm}` : 'Term shows once both dates are set'}</em>
                </div>
                <MasterFormGrid cols={2}>
                  <MasterField label="Effective From" required error={errors.effDate && !p.effDate ? 'Effective date is required' : effBeforeToday ? 'Effective date cannot be earlier than today' : undefined}>
                    <MasterDateField value={p.effDate} onChange={p.setEffDate} minDate={todayISO} disabled={basicsLocked} placeholder="Select effective from date" />
                  </MasterField>
                  <MasterField label="End Date" error={endBeforeEff ? 'End date must be after the effective date' : endBeforeToday ? 'End date cannot be earlier than today' : undefined}>
                    <MasterDateField value={p.endDate} onChange={p.setEndDate} minDate={p.effDate && p.effDate >= todayISO ? dayAfterISO(p.effDate) : todayISO} disabled={basicsLocked} placeholder="Select end date" />
                  </MasterField>
                </MasterFormGrid>
              </div>
            )}

            {midStep === 3 && !editorFs && (() => {
              const has = (editorLen ?? htmlTextLength(p.draft ?? '')) > 0;
              const typeName = p.agTypes.find(o => o.value === p.agType)?.fullLabel ?? p.agType;
              const n = p.cps.length;
              const ic = (d: React.ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
              const expand = <><path d="M15 3h6v6" /><path d="M9 21H3v-6" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" /></>;
              return (
                <div className="ctc-dx">
                  <div className="tdx">
                    <div className="tdx__orb"><span className="tdx__ic">{ic(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>)}</span></div>
                    <span className={`tdx__tag${has ? ' is-on' : ''}`}><i />{has && p.draftSavedAt ? 'DRAFT COMPLETED' : has ? 'DRAFT IN PROGRESS' : 'NOT STARTED'}</span>
                    <b className="tdx__t">Draft Contract Content</b>
                    <p className="tdx__s">
                      Write the body of <b>{p.agTitle.trim() ? <MkClip text={p.agTitle.trim()} max={60} /> : 'this contract'}</b> in a full page editor
                      {typeName ? ` — ${typeName}` : ''}{n ? ` with ${n} counterpart${n === 1 ? 'y' : 'ies'}` : ''}. Your draft is kept when you come back here.
                    </p>
                    <div className="ctc-dx__btns">
                      <MasterHeaderButton onClick={() => setEditorFs(true)}>{ic(expand)}{has ? 'Continue in Full Page View' : 'Click here to open Full Page View'}</MasterHeaderButton>
                      {has && <MasterHeaderButton ghost onMouseEnter={() => void loadDocPreview()} onClick={() => { hfCommitEdit(); previewHtml.current = ctcEd.editor?.getHTML() ?? p.draft ?? ''; setPreviewOpen(true); }}>{ic(<><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></>)}Document Preview</MasterHeaderButton>}
                    </div>
                    {!has && (
                      <div className="tdx__fs">
                        <div className="tdx__f"><span>{ic(expand)}</span>Distraction-free full page editor</div>
                        <div className="tdx__f"><span>{ic(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>)}</span>Insert counterparty, product &amp; company placeholders</div>
                        <div className="tdx__f"><span>{ic(<><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>)}</span>Add ready-made clauses from the Clause Library</div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
            {midStep === 3 && editorFs && (() => {
              const typeName = p.agTypes.find(o => o.value === p.agType)?.fullLabel ?? (p.agType || null);
              const kinds = p.cps.map(c => (c.sourceType || c.badge || '').toLowerCase());
              const access: PhAccess = {
                customer: kinds.some(k => /buyer|customer/.test(k)),
                consignee: kinds.some(k => /consignee/.test(k)),
                supplier: kinds.some(k => /supplier|vendor/.test(k)),
                product: false, service: false,
                party: `${p.cps.length} counterpart${p.cps.length === 1 ? 'y' : 'ies'}`,
              };
              const docTitle = p.agTitle.trim() || p.code || 'Contract';
              const typeRow = p.agTypes.find(o => o.value === p.agType);
              const chips: ClmDocChip[] = [
                { icon: DOC_IC.id, label: 'Contract ID', value: p.code || null, sub: p.isEditing ? (p.versionNo ? `Contract V${p.versionNo}` : 'Saved draft') : 'Auto generated' },
                { icon: DOC_IC.doc, label: 'Agreement Type', value: typeName, sub: typeRow?.code ?? null, accent: true },
                { icon: DOC_IC.doc, label: 'Agreement Title', value: p.agTitle.trim() || null },
                { icon: DOC_IC.users, label: 'Counterparties', value: p.cps.length ? `${p.cps.length} added` : null, sub: p.cps[0] ? (p.cps[0].referred || p.cps[0].name) + (p.cps.length > 1 ? ` +${p.cps.length - 1}` : '') : null },
                { icon: DOC_IC.globe, label: 'Effective From', value: p.effDate ? isoDmy(p.effDate) : null, sub: p.endDate ? `to ${isoDmy(p.endDate)}` : null },
                { icon: DOC_IC.shield, label: 'Contract Term', value: basicTerm || null },
              ];
              const guard = (fn: () => void) => () => { if (readOnlyDoc) toast.info(p.editLock ? 'This contract is locked' : 'Switch to Editing mode first'); else fn(); };
              const removeHeaderFooter = (zone: 'header' | 'footer') => {
                if (zone === 'header') setHeader({ ...header, show_title: false, show_logo: false });
                else setFooter({ ...footer, text: '', show_page_number: false });
                toast.success(zone === 'header' ? 'Header removed' : 'Footer removed');
              };
              const downloadPdf = async (name: string) => {
                try {
                  const content = ctcEd.editor ? ctcEd.editor.getHTML() : (p.draft ?? '');
                  const res = await api.post('/clm/ctc-contracts/preview-live', { id: p.contractId ?? undefined, content, header_config: clmUploadedLogo(header), footer_config: footer }, { responseType: 'blob' });
                  const file = name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'contract';
                  saveBlob(res.data as Blob, `${file}.pdf`);
                  toast.success(`Downloaded ${file}.pdf`);
                } catch { toast.error('Download failed', 'Could not generate the PDF.'); }
              };
              const closeEditor = () => { if (ctcEd.editor) p.setDraft(ctcEd.editor.getHTML()); setEditorFs(false); };
              return (
                <ClmDocEditor
                  ctc
                  proofNames={[p.agTitle, p.agType, p.createdBy, ...p.cps.flatMap(c => [c.name, c.referred])]}
                  eyebrow={`Case to Case Contracts${p.code ? ` · ${p.code}` : ''}`}
                  title="Draft Contract Content"
                  icon={DOC_IC.pen}
                  chips={chips}
                  editor={ctcEd.editor}
                  actions={{
                    onUploadWord: p.editLock ? undefined : () => docxRef.current?.click(),
                    onPlaceholder: p.editLock ? undefined : () => setPhOpen(true),
                    onNewDocument: p.editLock ? undefined : () => { setHeader({ ...header, title: '', subtitle: '', title_html: undefined, subtitle_html: undefined, show_logo: false }); setFooter({ ...footer, text: '' }); },
                    placeholders: () => [
                      ...(['customer', 'consignee', 'supplier'] as const).filter(k => access[k]).map(k => ({ group: PH_GROUP_LABEL[k], items: withContactDesignation(PH_FIELDS[k]) })),
                      { group: PH_GROUP_LABEL.standard, items: PH_FIELDS.standard },
                    ],
                    onInsertToken: token => guard(() => insertText(token))(),
                    onHeaderFooter: zone => { if (!readOnlyDoc) setHfRequest(r => ({ zone, n: (r?.n ?? 0) + 1 })); },
                    onRemoveHeaderFooter: zone => guard(() => removeHeaderFooter(zone))(),
                    onPageNumbers: guard(() => {
                      setFooter({ ...footer, show_page_number: true });
                      setHfRequest(r => ({ zone: 'footer', n: (r?.n ?? 0) + 1 }));
                    }),
                    onModeChange,
                    hf: () => ({
                      logo: header.show_logo ? header.logo_url : null,
                      logoH: header.logo_height,
                      header: header.show_title ? [header.title, header.subtitle] : [],
                      footer: [footer.text || ''],
                      pageNumber: footer.show_page_number,
                    }),
                    page: { setup: pageSetup, margins, onChange: (st, m) => { setPageSetup(st); if (!p.editLock) setMargins(m); } },
                    printTitle: docTitle,
                    onDownloadPdf: () => void downloadPdf(docTitle),
                    pageLabel: (n, total) => formatPageNumber(footer.page_number_format, n, total),
                  }}
                  paneIcon={DOC_IC.penPane}
                  paneSub={(
                    <span className="ctc-edpills">
                      <CtcCharCounter length={editorLen ?? htmlTextLength(p.draft ?? '')} />
                      {p.draftSavedAt && <MkPill tone="green" icon={MasterIcon.check(11, 3)}>Draft saved · {new Date(p.draftSavedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</MkPill>}
                    </span>
                  )}
                  paneActions={(
                    <>
                      <input ref={docxRef} type="file" accept={WORD_IMPORT_ACCEPT} hidden
                        onChange={e => { const f = e.target.files?.[0]; if (f) { setWordError(null); setWordFile(f); } e.currentTarget.value = ''; }} />
                      {wordFile && (
                        <ClmWordImportDialog file={wordFile} replacing={(editorLen ?? 0) > 0} noun="contract" busy={docxBusy} error={wordError}
                          onImport={mode => void uploadDocx(wordFile, mode)}
                          onPickAnother={() => docxRef.current?.click()}
                          onClose={() => { if (!docxBusy) setWordFile(null); }} />
                      )}
                      <button type="button" className="cde-act" disabled={readOnlyDoc} onMouseDown={e => e.preventDefault()} onClick={() => setClauseOpen(true)}>
                        {DOC_IC.book}Clause Library
                      </button>
                      <button type="button" className="cde-act" title="Preview the contract as pages" onMouseEnter={() => void loadDocPreview()} onMouseDown={e => e.preventDefault()}
                        onClick={() => { hfCommitEdit(); previewHtml.current = ctcEd.editor?.getHTML() ?? p.draft ?? ''; setPreviewOpen(true); }}>
                        {DOC_IC.eye}Preview
                      </button>
                      {!p.editLock && (
                        <button type="button" className="cde-act" disabled={draftSaving} onClick={() => void saveDraftClick()}>
                          {draftSaving ? <span className="mk-spin" aria-hidden="true" /> : DOC_IC.save}Save Draft
                        </button>
                      )}
                      {!p.editLock && (
                        <button type="button" className="cde-up" disabled={docxBusy || readOnlyDoc} onClick={() => docxRef.current?.click()}
                          title={(editorLen ?? 0) > 0 ? 'Replace the current content with another Word document' : 'Upload a Word document (.docx, .doc) into the editor'}>
                          {docxBusy ? <span className="mk-spin" aria-hidden="true" /> : DOC_IC.upload}<ClmDocUploadLabel replace={(editorLen ?? 0) > 0} />
                        </button>
                      )}
                    </>
                  )}
                  side={{
                    icon: DOC_IC.tag,
                    title: 'Document Placeholders',
                    sub: 'Click a placeholder to insert it at the cursor',
                    body: (
                      <ClmPlaceholderPanel
                        access={access}
                        lockProduct
                        contactDesignation
                        detailsLabel="Contract Basic Details"
                        content={p.draft ?? ''}
                        onInsertText={x => guard(() => insertText(x))()}
                        onInsertHtml={h => guard(() => insertHtml(h))()}
                        onReplaceHtml={html => guard(() => { ctcEd.setHTML(html); p.setDraft(html); })()}
                      />
                    ),
                  }}
                  ruler={p.editLock ? undefined : { margins, onChange: setMargins }}
                  note={p.editLock ? <>This contract is locked — <b>view only</b>.</> : <>Your draft for <b><MkClip text={docTitle} max={30} /></b> is kept when you return to the form.</>}
                  saving={draftSaving || docxBusy}
                  blockKeys={phOpen || clauseOpen || previewOpen || wordFile !== null}
                  returnLabel={p.editLock ? 'Return' : 'Save & Return'}
                  onCancel={closeEditor}
                  onReturn={async () => {
                    if (p.editLock) { closeEditor(); return; }
                    if (!htmlTextLength(ctcEd.editor?.getHTML() ?? p.draft ?? '')) { closeEditor(); return; }
                    setDraftSaving(true);
                    try { if (await p.onSaveDraft()) closeEditor(); } finally { setDraftSaving(false); }
                  }}
                  onSaveShortcut={() => { if (!p.editLock) void saveDraftClick(); }}
                >
                  <div className="clm-editor-split">
                    <div className="ctc-de-scroll">
                      <HeaderFooterPanel
                        header={header} setHeader={setHeader}
                        footer={footer} setFooter={setFooter}
                        onSave={p.editLock ? undefined : () => saveDraftClick()}
                        uploadLogoEndpoint="/clm/trade-doc-library/upload-header-logo"
                        pageWidth={clmPageSize(pageSetup).w}
                        pageMargins={{ left: margins.left, right: margins.right }}
                        pageColor={pageSetup.bg}
                        readOnly={readOnlyDoc}
                        hfRequest={hfRequest}
                        pageTotal={pageTotal}
                        pageChrome
                        pageScope
                        minimizable
                        skin="clm"
                      >
                        <div className="ctc-de-ed">
                          {!ctcEd.editor && <div className="ctc-de-wait"><span className="mk-spin" aria-hidden="true" /><span>Preparing editor…</span></div>}
                          <CtcEditorContent editor={ctcEd.editor} pageView margins={margins} footerText={(footer as { text?: string }).text || ''} />
                        </div>
                      </HeaderFooterPanel>
                    </div>
                  </div>
                  {phOpen && <ClmInsertPlaceholderModal open={phOpen} hideProductTab counterparties={p.cps.map(c => ({ name: c.name, code: String(c.sourceId ?? ''), role: (c.sourceType || c.badge || '').toLowerCase(), type: c.sourceType, id: c.sourceId, dbId: c.sourceDbId }))} onClose={() => setPhOpen(false)} onInsert={tok => { const isHtml = /^\s*</.test(tok); toast.success(isHtml ? 'Inserted' : 'Placeholder added', isHtml ? 'Added to the agreement draft.' : tok); if (isHtml) insertHtml(tok); else insertText(tok); }} />}
                  {clauseOpen && <ClmClausePicker ctc docCode={p.code} docKind="contract" documentHtml={ctcEd.editor?.getHTML() ?? p.draft ?? ''} onClose={() => setClauseOpen(false)} onInsert={html => insertHtml(html)} />}
                </ClmDocEditor>
              );
            })()}
            {midStep === 3 && previewOpen && (
              <Suspense fallback={null}>
                <ClmDocPreviewModal ctc
                  endpoint="/clm/ctc-contracts/preview-live"
                  docId={p.contractId}
                  content={previewHtml.current ?? p.draft ?? ''}
                  headerConfig={header as unknown as Record<string, unknown>}
                  footerConfig={footer as unknown as Record<string, unknown>}
                  margins={margins}
                  sub={[p.agTitle.trim(), p.code, p.agTypes.find(o => o.value === p.agType)?.fullLabel].filter(Boolean).join(' · ')}
                  onClose={() => setPreviewOpen(false)}
                />
              </Suspense>
            )}
            {docxBusy && createPortal(
              <div className="ctf-busy">
                <svg className="ctc-spin" width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#67e8f9" strokeWidth="2.4" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
                <div className="ctf-busy__t">{docxPhase === 'paginate' ? 'Laying out pages…' : 'Converting document…'}</div>
                <div className="ctf-busy__s">{docxPhase === 'paginate' ? 'Working out where each page breaks — almost there.' : "Large files can take a moment — please don't close this window."}</div>
                {docxPhase === 'paginate' && (
                  <div className="ctf-busy__bar">
                    <div className="ctf-busy__track">
                      <div className="ctf-busy__fill" style={{ '--p': `${Math.min(96, docxPages * 4)}%` } as React.CSSProperties} />
                    </div>
                    <div className="ctf-busy__n">{docxPages > 0 ? `${docxPages} pages laid out…` : 'Measuring…'}</div>
                  </div>
                )}
                <div className="ctf-busy__m">Max 1 MB · 1,000,000 characters</div>
              </div>, document.body)}
          </div>

          <div className="cfm-ft">
            <div className="cfm-ft__info"><span>Section 0{midStep} of 03</span><b>{SUB_TEXT[midStep][0]}</b></div>
            <div className="cfm-ft__dots">
              {MID_STEPS.map(x => <span key={x.n} className={`cfm-dot${x.n === midStep ? ' is-active' : x.n < midStep ? ' is-done' : ''}`} title={SUB_TEXT[x.n][0]} onClick={() => jumpMid(x.n)} />)}
            </div>
            <div className="cfm-ft__btns">
            <MasterHeaderButton ghost disabled={midStep === 1} onClick={midBack}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>Previous</MasterHeaderButton>
            {midStep < 3 ? (
              (() => {
              const waiting = navBusy;
              return (
              <MasterHeaderButton onClick={midNext} busy={waiting}>
                {navBusy ? 'Loading…' : 'Save & Next'}
                {waiting
                  ? <svg className="ctc-spin" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
                  : <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6" /></svg>}
              </MasterHeaderButton>
              ); })()
            ) : p.editLock ? (
              (() => {
                const lk = p.lockReason === 'signed'
                  ? { txt: 'Signed & locked — view only', tone: 'is-ok' }
                  : p.lockReason === 'signing'
                    ? { txt: 'Out for counterparty signature — view only (editable only if they decline)', tone: 'is-sign' }
                    : { txt: 'Awaiting internal approval — view only (editable only if rejected)', tone: 'is-wait' };
                return (
                  <div className="ctf-lock">
                    <span className={`ctf-lock__pill ${lk.tone}`}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
                      {lk.txt}
                    </span>
                    {p.lockReason === 'signed' && p.signedUrl && (
                      <button onClick={() => window.open(p.signedUrl, '_blank')} className="ctf-gbtn">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
                        <span>View Signed Document</span>
                      </button>
                    )}
                  </div>
                );
              })()
            ) : (
              <MasterHeaderButton busy={draftSaving} disabled={!htmlTextLength(p.draft ?? '')} title={htmlTextLength(p.draft ?? '') ? undefined : 'Write the contract content in the full page editor to enable'} onClick={() => void saveDraftClick(true)}>
                {draftSaving ? <span className="mk-spin" aria-hidden="true" /> : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" /></svg>}
                {draftSaving ? 'Saving…' : 'Save Contract Draft'}
              </MasterHeaderButton>
            )}
            </div>
          </div>
        </Panel>
      </div>
      {approvalOpen && <CtcApprovalPopup code={p.code || ''} title={p.agTitle} typeName={p.agTypes.find(o => o.value === p.agType)?.fullLabel ?? (p.agType || undefined)} cpCount={p.cps.length} effDate={p.effDate} version={(p.versionNo ?? 0) + 1} zIndex={9100} onClose={() => setApprovalOpen(false)} onSubmit={(data) => p.onSubmitForApproval(data)} />}
      {resubmitApprovalOpen && (
        <CtcApprovalPopup code={p.code || ''} title={p.agTitle} typeName={p.agTypes.find(o => o.value === p.agType)?.fullLabel ?? (p.agType || undefined)} cpCount={p.cps.length} effDate={p.effDate} version={(p.versionNo ?? 0) + 1} zIndex={9100} mode="resubmit"
          initial={(p.prevApprovers ?? []).map(a => ({ name: a.name ? String(a.name) : undefined, email: a.email ? String(a.email) : undefined, role: a.role ? String(a.role) : undefined, status: a.status ? String(a.status) : undefined }))}
          onClose={() => setResubmitApprovalOpen(false)}
          onSubmit={async (data) => { const ok = await p.onResubmit(data); if (ok) setResubmitApprovalOpen(false); return ok; }} />
      )}

      <div className={`ctf-col is-side${rightOpen ? '' : ' is-shut'}`}>
        {!rightOpen ? <CollapsedBar title="Contract Summary" dir="right" icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /></svg>} onExpand={() => setRightOpen(true)} /> :
        <Panel title="Contract Summary" sub="Overview, draft quality &amp; approval status" onCollapse={() => setRightOpen(false)} collapseDir="right" icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /></svg>}>
          <CtcSummaryPanel stage={1} totalStages={STAGES.length} stageLabel={STAGES[0].label} sectionsDone={midStep - 1}
            code={p.code} status={p.editLock ? 'Locked' : p.resubmitMode ? 'Revision in Progress' : p.isEditing ? 'Draft saved' : 'Draft'} saved={p.isEditing}
            savedNote={p.isEditing ? 'Saved contract — changes are sent with Submit & Send for Approval' : 'Not saved yet — saved when you Submit & Send for Approval'}
            title={p.agTitle} typeName={p.agType || undefined} version={p.versionNo} onVersions={p.onVersions}
            parties={p.cps.map(c => ({ name: c.name, initials: c.initials, code: c.sourceId, type: cpKindLabel(c), referred: c.referred }))} effDate={p.effDate} endDate={p.endDate} createdOn={p.createdOn} createdBy={p.createdBy}
            draft={p.qualityDraft} />
        </Panel>}
      </div>
    </div>
  );
}

type SignRecipient = { name: string; email: string; role: string; contact: string; signed: boolean; signed_at: string | null;  placements?: number[]; declined?: boolean; decline_reason?: string };

function StageReview({ t, stage, cps, org, agTitle, agType, effDate, endDate, draft, header, footer, sentForApproval, workingId, record, approval, onResubmitEdit, onMoveToRepository, onRefresh, onRemind, onExit, onNext, onSave, footStatus = null, footAction = null }: {
  footStatus?: HTMLElement | null; footAction?: HTMLElement | null;
  t: OpsTokens; stage: number; cps: CP[]; org: Org | null; agTitle: string; agType: string; effDate: string; endDate: string; draft: string; header: HeaderConfig; footer: FooterConfig; sentForApproval: boolean;
  workingId: number | null; record: Record<string, unknown> | null; approval: string;
  onResubmitEdit: () => void;
  onMoveToRepository: () => void; onRefresh: () => void; onRemind: () => void; onExit: () => void;
  onNext: () => void; onSave: () => void;
}) {
  const [reminding, setReminding] = useState(false);
  const [signingOpen, setSigningOpen] = useState(false);
  const [vhOpen, setVhOpen] = useState(false);
  const [draftView, setDraftView] = useState(false);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [signedCelebrationOpen, setSignedCelebrationOpen] = useState(false);
  const celebratedRef = useRef(false);
  const storedRef = useRef(false);
  const loadedSignedRef = useRef<boolean | null>(null);
  const versions = (Array.isArray(record?.versions) ? record!.versions : []) as CtcVersion[];
  const draftCount = versions.filter(v => (v.status || '').toLowerCase() === 'under review').length;
  const signers = (Array.isArray(record?.signing_recipients) ? record!.signing_recipients : []) as SignRecipient[];
  const allSigned = signers.length > 0 && signers.every(s => s.signed);
  const declinedSigner = signers.find(s => s.declined);
  // Expired / recalled requests (signature_declined_at, no signer declined) are voided like a decline.
  const isDeclined = !!declinedSigner || !!record?.cp_declined || !!record?.signature_declined_at;
  const voidText = declinedSigner ? `Declined by ${declinedSigner.name || 'a signer'}` : 'Signing request expired';
  const sentForSigning = !!record?.signature_request_id
    || signers.length > 0
    || String(record?.status ?? '').toLowerCase() === 'sent for signing';
  const signedLock = allSigned || String(record?.status ?? '') === 'signed';
  const executed = signedLock && !signers.some(x => x.declined);
  const code = String((record?.code as string) ?? 'CTC');
  const fullySigned = allSigned || !!record?.cp_signed_date || String(record?.status ?? '') === 'signed';
  useEffect(() => {
    if (!record) return;
    if (loadedSignedRef.current === null) {
      loadedSignedRef.current = fullySigned;
      return;
    }
    if (!loadedSignedRef.current && fullySigned && stage === 3 && !isDeclined && !celebratedRef.current) {
      celebratedRef.current = true;
      setSignedCelebrationOpen(true);
    }
  }, [record, fullySigned, stage, isDeclined]);
  useEffect(() => {
    if (!record || storedRef.current || stage !== 3 || !fullySigned || isDeclined) return;
    if (String(record.status ?? '') === 'signed') return;
    storedRef.current = true;
    onMoveToRepository();
  }, [record, fullySigned, stage, isDeclined]); // eslint-disable-line react-hooks/exhaustive-deps
  const inClarification = approval === 'clarification';
  const apprName = String((record?.primary_approver_name as string) ?? 'Approver');
  const approverList = (Array.isArray(record?.approvers) ? record!.approvers : []) as { name?: string; status?: string }[];
  const approverCount = approverList.length;
  const approvedCount = approverList.filter(a => (a.status || 'pending') === 'approved').length;
  const orgSig = String((record?.org_signature_url as string) ?? '');
  const isSignedOff = approval === 'approved' || stage >= 3;
  const signedUrl = String((record?.signed_document_url as string) ?? '');
  const sigReqId = Number(record?.signature_request_id) || null;
  const files = useSignedFiles(sigReqId, signedUrl);
  const sigToken = isSignedOff && orgSig
    ? `<img src="${orgSig}" alt="Authorised Signatory" style="max-height:78px;max-width:200px;object-fit:contain;display:block;margin:8px 0 6px;" />`
    : '<span style="color:#94a3b8;font-style:italic;">{{signature}}</span>';
  const resolvedPreview = typeof record?.content_preview === 'string' && record.content_preview
    ? (record.content_preview as string)
    : draft;
  const previewDraft = (resolvedPreview || '').replace(/\{\{\s*signature\s*\}\}/gi, sigToken);
  const MID_SUB = executed ? 'The signed contract and its records' : stage === 2 ? 'Route the draft for legal, finance & management sign-off' : 'Share, negotiate redlines & capture signatures';
  const pendingCount = Math.max(0, approverCount - approvedCount - approverList.filter(x => x.status === 'rejected').length);
  const signedCount = signers.filter(x => x.signed).length;
  const PILL: { text: string; tone?: 'ok' | 'x' | 'warn' } = executed ? { text: 'Signed by all parties', tone: 'ok' }
    : signedLock ? { text: 'Signed & locked · view only', tone: 'ok' }
    : stage === 3 ? (isDeclined ? { text: voidText, tone: 'x' } : { text: `${signedCount} of ${signers.length} signed · ${signers.length - signedCount} pending` })
    : approval === 'rejected' ? { text: `Rejected by ${approverList.filter(x => x.status === 'rejected').map(x => x.name).filter(Boolean).join(', ') || 'approver'}`, tone: 'x' }
    : inClarification ? { text: 'Clarification requested', tone: 'warn' }
    : approval === 'approved' ? { text: sentForSigning ? 'Sent for counterparty signature' : 'Approved · ready to send', tone: 'ok' }
    : { text: approverCount ? `${approvedCount} of ${approverCount} approved · ${pendingCount} pending` : 'Awaiting approval' };
  const wmList = (Array.isArray(record?.approvers) ? record!.approvers : []) as { name?: string; status?: string; acted_at?: string }[];
  const wmRej = wmList.filter(a => a.status === 'rejected');
  const wmDayOf = (v?: string) => {
    const m = /^(\d{1,2})\s+([A-Za-z]{3})\w*\s+(\d{4})/.exec(String(v ?? ''));
    return m ? `${m[1].padStart(2, '0')}/${String('janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) / 3 + 1).padStart(2, '0')}/${m[3]}` : '';
  };
  const wmDay = (list: typeof wmList) => wmDayOf(list.map(a => String(a.acted_at ?? '')).filter(Boolean).pop());
  const declinedVer = [...versions].reverse().find(v => /declined|expired/i.test(v.status || ''));
  const WM = executed ? { x: false, label: 'SIGNED', sub: [`Signed by all ${signers.length} ${signers.length === 1 ? 'party' : 'parties'}`, wmDayOf(signers.map(x => String(x.signed_at ?? '')).filter(Boolean).pop())].filter(Boolean).join(' · ') }
    : stage === 3 ? (isDeclined ? { x: true, label: declinedSigner ? 'DECLINED' : 'EXPIRED', sub: [voidText, wmDayOf(declinedVer?.date)].filter(Boolean).join(' · ') } : null)
    : stage !== 2 ? null
    : approval === 'rejected' ? { x: true, label: 'REJECTED', sub: [`Rejected by ${wmRej.map(a => a.name).filter(Boolean).join(', ') || 'approver'}`, wmDay(wmRej)].filter(Boolean).join(' · ') }
    : approval === 'approved' ? { x: false, label: 'APPROVED', sub: [`Internal Approval · ${approverCount} of ${approverCount}`, wmDay(wmList)].filter(Boolean).join(' · ') }
    : null;

  return (
    <div className="ctc-workspace">

      <div className={`crv-col ctf-col is-side${leftOpen ? '' : ' is-shut'}`}>
        {!leftOpen ? <CollapsedBar title="Counterparty Details" dir="left" onExpand={() => setLeftOpen(true)} /> :
        <Panel title="Counterparty Details" sub="Party this contract is executed with" onCollapse={() => setLeftOpen(false)} collapseDir="left">
          <div className="ctc-mid-scroll ctc-noshrink ctf-scroll">
            <CtcPartyCards parties={cps} locked />
          </div>
        </Panel>}
      </div>

      <div className="ctf-col is-mid">
        <Panel title={`Stage ${stage}: ${STAGES[stage - 1]?.label ?? ''}`} sub={MID_SUB} icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><line x1="3" y1="9" x2="21" y2="9" /><line x1="9" y1="21" x2="9" y2="9" /></svg>}>
          <div className="crp">
            {executed && signedUrl ? (
              <SignedPdfViewer signatureRequestId={Number(record?.signature_request_id) || null} signedUrl={signedUrl} wm={WM} />
            ) : (
            <ContractPdfViewer id={workingId} content={previewDraft} header={header} footer={footer} wm={WM} />
            )}
          </div>
        </Panel>
      </div>
      {footStatus && createPortal(<span className={`cff-pill${PILL.tone ? ` is-${PILL.tone}` : ''}`}><i />{PILL.text}</span>, footStatus)}
      {footAction && createPortal(<>
        {!signedLock && stage === 2 && approval === 'rejected' && (
          <MasterHeaderButton onClick={onResubmitEdit} title="Return to Stage 1 · Draft Contract to revise and resend this contract">{ICON_EDIT}Edit &amp; Resend for Internal Approval</MasterHeaderButton>
        )}
        {!signedLock && stage === 2 && approval !== 'rejected' && !sentForSigning && (
          <MasterHeaderButton disabled={approval !== 'approved'} onClick={() => setSigningOpen(true)}
            title={approval === 'approved' ? undefined : inClarification ? 'Reply to the clarification first — the approver decides after you respond' : approverCount > 1 ? `All ${approverCount} approvers must approve before this can be sent for signing` : "Waiting for the approver's decision"}>
            {ICON_SIGN}Send for Counterparty Sign &amp; Negotiation
          </MasterHeaderButton>
        )}
        {stage === 3 && isDeclined && (
          <MasterHeaderButton onClick={onResubmitEdit}>{ICON_EDIT}Edit &amp; Resend for Approval</MasterHeaderButton>
        )}
        {stage === 3 && !isDeclined && !allSigned && !signedLock && (
          <MasterHeaderButton ghost onMouseEnter={() => void loadDocPreview()} onClick={() => setDraftView(true)} title="Preview the contract sent for signing">{ICON_EYE}View Draft</MasterHeaderButton>
        )}
        {stage === 3 && !isDeclined && !allSigned && !signedLock && (
          <MasterHeaderButton disabled={signers.length === 0 || reminding} title="Re-email the counterparty signers via Zoho Sign"
            onClick={async () => { if (reminding || signers.length === 0) return; setReminding(true); try { await onRemind(); } finally { setReminding(false); } }}>
            {reminding ? <span className="mk-spin" aria-hidden="true" /> : ICON_BELL}{reminding ? 'Sending…' : 'Send Reminder'}
          </MasterHeaderButton>
        )}
        {executed && (<>
          <MasterHeaderButton ghost busy={files.viewing} onClick={files.viewSigned}>{files.viewing ? <span className="mk-spin" aria-hidden="true" /> : ICON_EYE}View Signed Copy</MasterHeaderButton>
          <MasterHeaderButton ghost busy={files.downloading} onClick={files.downloadSigned}>{files.downloading ? <span className="mk-spin" aria-hidden="true" /> : ICON_DL}Download Signed Copy</MasterHeaderButton>
          <MasterHeaderButton busy={files.dlCert} disabled={!sigReqId} onClick={files.downloadCertificate} title={sigReqId ? undefined : 'Available once the e-sign request is complete'}>{files.dlCert ? <span className="mk-spin" aria-hidden="true" /> : ICON_CERT}Download Certificate</MasterHeaderButton>
        </>)}
        {executed && (
          <MasterHeaderButton className="cff-ok" onClick={onSave}>{ICON_CHECK}Contract Stored in Repository</MasterHeaderButton>
        )}
      </>, footAction)}

      <div className={`ctf-col is-side${rightOpen ? '' : ' is-shut'}`}>
        {!rightOpen ? <CollapsedBar title="Contract Summary" dir="right" icon={ICON_SUM} onExpand={() => setRightOpen(true)} /> :
        <Panel title="Contract Summary" sub="Overview, draft quality &amp; approval status" icon={ICON_SUM} onCollapse={() => setRightOpen(false)} collapseDir="right">
          <CtcSummaryPanel stage={stage} totalStages={STAGES.length} stageLabel={STAGES[stage - 1]?.label ?? ''}
            code={code} saved savedNote={executed ? 'Signed by all parties' : 'Saved · sent for internal approval'}
            status={executed ? 'Signed' : isDeclined ? (declinedSigner ? 'Declined' : 'Expired') : stage === 3 ? 'Sent for Signature' : approval === 'approved' ? 'Approved' : approval === 'rejected' ? 'Rejected' : 'In Review'}
            title={agTitle} typeName={agType || undefined} version={draftCount || undefined} onVersions={() => setVhOpen(true)}
            parties={cps.map(c => ({ name: c.name, initials: c.initials, code: c.sourceId, type: cpKindLabel(c), referred: c.referred }))} effDate={effDate} endDate={endDate}
            createdOn={String((record?.created_at as string) ?? '')} createdBy={String((record?.created_by_name as string) ?? '')}
            approval={stage < 3 && (sentForApproval || approverList.length) ? {
              sentAt: String((record?.submitted_at as string) ?? ''), version: draftCount || undefined,
              approvers: (approverList.length ? approverList as Record<string, unknown>[] : [{ name: apprName, status: approval || 'pending' }] as Record<string, unknown>[])
                .map(a => ({ name: String(a.name ?? 'Approver'), status: String(a.status ?? 'pending'), role: a.role ? String(a.role) : undefined, acted_at: a.acted_at ? String(a.acted_at) : undefined,
                  remark: a.remark ? String(a.remark) : String(a.status ?? '').toLowerCase() === 'rejected' && record?.rejection_reason ? String(record.rejection_reason) : undefined })),
            } : null}
            signing={stage >= 3 && signers.length ? { sentAt: [...versions].reverse().find(v => /sent for signing/i.test(v.status || ''))?.date, version: draftCount || undefined, signers: signers.map(x => (x.declined && !x.signed_at && declinedVer?.date ? { ...x, signed_at: declinedVer.date } : x)),
              reminders: (Array.isArray(record?.events) ? record!.events as Record<string, any>[] : []).filter(e => e?.type === 'reminder' && e.current !== false)
                .map(e => ({ n: Number(e.reminder_no ?? 0), at: e.at ?? undefined, by: e.by ?? undefined, to: (e.reminded ?? []).map((x: Record<string, any>) => x?.name || x?.email).filter(Boolean) })) } : null}
            pastRounds={(Array.isArray(record?.past_rounds) ? record!.past_rounds as Record<string, any>[] : []).map(r => ({
              round: Number(r.round), sentAt: r.sent_at ?? undefined, signingSentAt: r.signing_sent_at ?? undefined,
              approvers: (r.approvers ?? []).map((a: Record<string, any>) => ({ name: String(a.name ?? 'Approver'), status: a.status, role: a.role ?? undefined, desig: a.designation ?? undefined, dept: a.department ?? undefined, acted_at: a.acted_at ?? undefined, remark: a.remark ?? undefined })),
              signers: (r.signers ?? []).map((x: Record<string, any>) => ({ name: String(x.name ?? 'Signatory'), signed: !!x.signed, declined: !!x.declined, signed_at: x.signed_at ?? undefined, decline_reason: x.decline_reason ?? undefined })),
            }))}
            notes={[
            ]}>
          </CtcSummaryPanel>
        </Panel>}
      </div>

      {vhOpen && <CtcVersionsPopup code={code} dbId={workingId} versions={versions} zIndex={9100} onClose={() => setVhOpen(false)} />}
      {draftView && (
        <Suspense fallback={null}>
          <ClmDocPreviewModal ctc
            endpoint="/clm/ctc-contracts/preview-live"
            docId={workingId}
            content={previewDraft}
            headerConfig={header as unknown as Record<string, unknown>}
            footerConfig={footer as unknown as Record<string, unknown>}
            sub={[agTitle.trim(), code].filter(Boolean).join(' · ')}
            title="View Draft"
            onClose={() => setDraftView(false)}
          />
        </Suspense>
      )}
      {signingOpen && workingId && (
        <CtcESignRequest contractId={workingId} code={code} title={agTitle} version={draftCount || undefined} typeName={agType || undefined}
          effDate={effDate} endDate={endDate} org={org ? { name: org.name, code: org.shortCode, email: org.email } : undefined}
          parties={cps.map(c => ({ name: c.name, email: c.email, badge: c.badge, referred: c.referred, sourceType: c.sourceType, sourceId: c.sourceId, kind: cpKindLabel(c), contact: c.contact }))}
          approvals={{ done: approvedCount, total: approverCount }} header={clmUploadedLogo(header)} footer={footer} content={draft}
          versions={versions} onClose={() => setSigningOpen(false)}
          onSent={() => { setSigningOpen(false); onRefresh(); onNext(); }} />
      )}
      {signedCelebrationOpen && (
        <div onClick={() => setSignedCelebrationOpen(false)} className="ctf-cel">
          <div onClick={e => e.stopPropagation()} className="ctf-cel__card">
            <div className="ctf-cel__emo">🎉</div>
            <div className="ctf-cel__ic">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" /></svg>
            </div>
            <div className="ctf-cel__t">Agreement Signed! 🎉</div>
            <div className="ctf-cel__s">All parties have signed the agreement</div>
            <div className="ctf-cel__d">The agreement is now legally binding and stored with its signed copy and signature certificate.</div>
            <button onClick={() => setSignedCelebrationOpen(false)} className="ctf-cel__btn">Stay in Stage 3</button>
          </div>
          <div className="ctf-cel__fx">
            {Array.from({ length: 90 }).map((_, i) => {
              const colors = ['#0891B2', '#10B981', '#F59E0B', '#EF4444', '#06b6d4', '#EC4899', '#22D3EE', '#34d399', '#FBBF24', '#38bdf8'];
              const left = (i * 1.13) % 100;
              const delay = (i % 16) * 0.16;
              const dur = 2.6 + (i % 6) * 0.45;
              const anim = `confettiFall ${dur}s linear ${delay}s infinite`;
              if (i % 6 === 0) {
                const ssize = 10 + (i % 2) * 2;
                return <span key={i} className="ctf-cel__star" style={{ '--l': `${left}%`, '--fs': `${ssize}px`, '--an': anim } as React.CSSProperties}>★</span>;
              }
              const c = colors[i % colors.length];
              const size = 5 + (i % 5) * 2;
              const round = i % 3 === 1;
              return <span key={i} className={`ctf-cel__bit${round ? ' is-round' : ''}`} style={{ '--l': `${left}%`, '--w': `${size}px`, '--hh': `${round ? size : size * 0.55}px`, '--c': c, '--an': anim } as React.CSSProperties} />;
            })}
          </div>
        </div>
      )}
    </div>
  );
}

type Wm = { x: boolean; label: string; sub: string };
/** The diagonal status stamp (SIGNED / APPROVED / REJECTED / DECLINED) laid over each page. */
function CtcWatermark({ wm }: { wm: Wm }) {
  return (
    <div className={`ctc-wm${wm.x ? ' ctc-wm--x' : ''}`}>
      <div className="ctc-wm__in">
        <span className="ctc-wm__ic">{svgI(wm.x ? <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></> : <polyline points="20 6 9 17 4 12" />)}</span>
        <div className="ctc-wm__t"><b>{wm.label}</b><small>{wm.sub}</small></div>
      </div>
    </div>
  );
}

/** The signed copy (Stage 3, executed). */
function SignedPdfViewer({ signatureRequestId, signedUrl, wm }: { signatureRequestId: number | null; signedUrl: string; wm?: Wm | null }) {
  const load = async () => {
    if (signatureRequestId) {
      const res = await api.get(`/clm/signature-requests/${signatureRequestId}/download-file/0`, { responseType: 'blob' });
      return (res.data as Blob).arrayBuffer();
    }
    return (await (await fetch(signedUrl)).blob()).arrayBuffer();
  };
  return <PdfPages load={load} loadKey={`${signatureRequestId}|${signedUrl}`} wm={wm} loadingText="Loading signed document…" errorText="Could not load the signed document." />;
}

/** Stage 2 / 3 before signing: the draft rendered by the same endpoint and body as Document Preview
    (dompdf: real pages, header, footer, page setup), with the status stamp on every page. */
function ContractPdfViewer({ id, content, header, footer, wm }: { id: number | null; content: string; header: HeaderConfig; footer: FooterConfig; wm?: Wm | null }) {
  const load = async () => {
    const res = await api.post('/clm/ctc-contracts/preview-live', { id: id ?? undefined, content, header_config: clmUploadedLogo(header), footer_config: footer }, { responseType: 'blob' });
    return (res.data as Blob).arrayBuffer();
  };
  return <PdfPages load={load} loadKey={JSON.stringify([id, content, header, footer])} wm={wm} loadingText="Rendering the document…" errorText="Could not render the document." />;
}

function PdfPages({ load, loadKey, wm, loadingText, errorText }: { load: () => Promise<ArrayBuffer>; loadKey: string; wm?: Wm | null; loadingText: string; errorText: string }) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // The pages are drawn as canvases outside React; each page gets a copy of this stamp.
  const wmRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [prog, setProg] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true); setError(false); setProg({ done: 0, total: 0 });
        const buf = await load();
        if (cancelled) return;
        const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
        if (cancelled) return;
        const wrap = wrapRef.current; if (!wrap) return;
        wrap.innerHTML = '';
        const width = Math.min(640, wrap.clientWidth || 600);
        setProg({ done: 0, total: pdf.numPages });
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const base = page.getViewport({ scale: 1 });
          // CS-4276: drawn at the screen's pixel density (shown at `width` CSS px), else the text blurs on a 125% / 150% display.
          const dpr = Math.min(3, window.devicePixelRatio || 1);
          const vp = page.getViewport({ scale: (width / base.width) * dpr });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
          canvas.style.cssText = 'width:100%;max-width:640px;height:auto;display:block;margin:0 auto 14px;border-radius:6px;box-shadow:0 2px 14px rgba(0,0,0,.12);background:#fff;';
          const pg = document.createElement('div');
          pg.className = 'crp-wms__pg ctf-pdfpg';
          pg.appendChild(canvas);
          const stamp = wmRef.current?.firstElementChild;
          if (stamp) pg.appendChild(stamp.cloneNode(true));
          wrap.appendChild(pg);
          const ctx = canvas.getContext('2d'); if (ctx) await page.render({ canvasContext: ctx, viewport: vp }).promise;
          if (cancelled) return;
          setProg({ done: i, total: pdf.numPages });
        }
        setLoading(false);
      } catch { if (!cancelled) { setError(true); setLoading(false); } }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey, wm?.label, wm?.sub]);
  return (
    <div className={wm ? 'crp-wms is-pdf' : undefined}>
      {wm && <div ref={wmRef} hidden><CtcWatermark wm={wm} /></div>}
      {/* Pages stay hidden until every one is drawn; the loader shows meanwhile. */}
      <div ref={wrapRef} className={loading ? 'ctf-pdfwrap is-loading' : 'ctf-pdfwrap'} />
      {loading && (
        <div className="ctf-pdfld" role="status" aria-live="polite">
          <div className="ccd-empty">
            <div className="ccd-empty__ring"><span><svg className="ctc-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg></span></div>
            <span className="ccd-empty__pill"><i />{prog.total ? `Page ${Math.min(prog.done + 1, prog.total)} of ${prog.total}` : 'Preparing'}</span>
            <b>{loadingText}</b>
            <small>The contract is laid out as A4 pages, exactly as it prints and is sent. This takes a moment for long documents.</small>
            <span className="ctf-pdfld__bar"><i style={{ width: `${prog.total ? Math.round((prog.done / prog.total) * 100) : 6}%` }} /></span>
          </div>
        </div>
      )}
      {error && <div className="ctf-pdfmsg is-err">{errorText}</div>}
    </div>
  );
}

/** View / download the signed copy and the completion certificate (Stage 3 footer and Quick Actions). */
function useSignedFiles(signatureRequestId?: number | null, signedUrl?: string) {
  const toast = useToast();
  const [busy, setBusy] = useState<'' | 'view' | 'dl' | 'cert'>('');
  const pdfOf = async (path: string) => {
    const res = await api.get(path, { responseType: 'blob' });
    return URL.createObjectURL(new Blob([res.data as BlobPart], { type: 'application/pdf' }));
  };
  const save = (url: string, name: string) => {
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };
  const notReady = (what: string) => toast.info('Not ready yet', `The ${what} will be available once all parties have signed.`);
  const viewSigned = async () => {
    if (busy) return;
    // Open the tab now, inside the click, so the popup blocker allows it; fill it when the file arrives.
    const win = window.open('', '_blank');
    setBusy('view');
    try {
      if (signatureRequestId) {
        try {
          const url = await pdfOf(`/clm/signature-requests/${signatureRequestId}/view-file/0`);
          if (win) win.location.href = url; else window.open(url, '_blank');
          window.setTimeout(() => URL.revokeObjectURL(url), 60000);
          return;
        } catch { /* fall back to the stored copy */ }
      }
      if (signedUrl) { if (win) win.location.href = signedUrl; else window.open(signedUrl, '_blank'); return; }
      win?.close();
      notReady('signed copy');
    } finally { setBusy(''); }
  };
  const downloadSigned = async () => {
    if (busy) return;
    setBusy('dl');
    try {
      if (signatureRequestId) {
        try { save(await pdfOf(`/clm/signature-requests/${signatureRequestId}/download-file/0`), 'signed-agreement.pdf'); return; } catch { /* fall back to the stored copy */ }
      }
      if (signedUrl) { window.open(signedUrl, '_blank'); return; }
      notReady('signed copy');
    } finally { setBusy(''); }
  };
  const downloadCertificate = async () => {
    if (!signatureRequestId || busy) return;
    setBusy('cert');
    try { save(await pdfOf(`/clm/signature-requests/${signatureRequestId}/certificate`), 'completion-certificate.pdf'); }
    catch { notReady('completion certificate'); }
    finally { setBusy(''); }
  };
  return { viewing: busy === 'view', downloading: busy === 'dl', dlCert: busy === 'cert', viewSigned, downloadSigned, downloadCertificate };
}

