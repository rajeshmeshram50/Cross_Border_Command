import { Fragment, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
import PdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import api from '../../../api';

pdfjsLib.GlobalWorkerOptions.workerSrc = PdfjsWorkerUrl as unknown as string;
import { MasterFormStyles } from '../../master/masterFormKit';
import ClmInsertPlaceholderModal from '../document-masters/ClmInsertPlaceholderModal';
import HeaderFooterPanel, { DEFAULT_HEADER, DEFAULT_FOOTER, formatPageNumber, type HeaderConfig, type FooterConfig } from '../../hrms/doc-templates/HeaderFooterPanel';
import { useCtcEditor, useCtcPageCount, CtcEditorContent, CTC_EDITOR_CSS, waitForPagination, DEFAULT_MARGINS, contentTextLength, htmlTextLength, preCheckMax, type CtcMargins } from './CtcRichEditor';
import ClmDocEditor, { type ClmDocChip } from '../shared/doc-editor/ClmDocEditor';
import { DEFAULT_PAGE_SETUP, clmPageSize, type ClmPageSetup } from '../shared/doc-editor/ClmDocChrome';
import ClmPlaceholderPanel from '../shared/doc-editor/ClmPlaceholderPanel';
import ClmClausePicker from '../shared/doc-editor/ClmClausePicker';
import ClmHfEdgeModal from '../shared/doc-editor/ClmHfEdgeModal';
import { PH_FIELDS, type PhAccess } from '../shared/placeholder-catalog';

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
import { sentStamp } from './ctcListKit';
import { type Clarification } from './clmOpsData';
import { MasterHeaderButton, MasterFormGrid, MasterField, MasterInput, MasterDateField, MasterPicker, MasterIcon, MkClip } from '../../../components/master-kit';
import CtcFormHeader from './CtcFormHeader';
import CtcFormFooter from './CtcFormFooter';
import ClmDocTypeModal, { nextSeqCode } from '../document-masters/ClmDocTypeModal';
import CtcApprovalPopup from './CtcApprovalPopup';
import CtcCounterpartyPicker from './CtcCounterpartyPicker';
import { CtcPartyCards, CtcPartyTable } from './CtcPartiesView';
import CtcSummaryPanel from './CtcSummaryPanel';
import CtcVersionsPopup from './CtcVersionsPopup';
import Tooltip from '../../../components/ui/Tooltip';
import { Shimmer } from '../../../components/ui/Shimmer';
import './ctc.css';

const AG_TYPE_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="16" y2="17" /></svg>;

const CTC_DOCX_MAX_BYTES = 1024 * 1024;
const CTC_RENDER_MAX_CHARS = 1000000;

function CtcCharCounter({ length }: { length: number }) {
  const over = length > CTC_RENDER_MAX_CHARS;
  return (
    <span
      title={over
        ? 'Over the 1,000,000-character limit — the PDF/Word download will be blocked until you shorten it.'
        : `${CTC_RENDER_MAX_CHARS.toLocaleString()} character limit for the PDF / Word export. Formatting does not count towards it.`}
      className={`ctf-count${over ? ' is-over' : length / CTC_RENDER_MAX_CHARS > 0.8 ? ' is-warn' : ''}`}>
      {length.toLocaleString()} / {CTC_RENDER_MAX_CHARS.toLocaleString()}{over ? ' ⚠' : ''}
    </span>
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
const ICON_SIGN = svgI(<><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" /></>);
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

type CP = { name: string; initials: string; country: string; phone: string; email: string; grad: string; badge: string; referred: string; sourceType?: string; sourceId?: string | number; sourceDbId?: number };

const cpKindLabel = (c: CP): string => ({ buyer: 'Customer', customer: 'Customer', consignee: 'Consignee', supplier: 'Supplier', vendor: 'Supplier' } as Record<string, string>)[(c.sourceType || c.badge || '').toLowerCase()] ?? 'Party';

export default function ClmCtcForm({ editing, onClose, onSaved }: { editing: CtcContract | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const ops = useOpsTheme('cyan');
  const t = ops.dark ? { ...ops, surface: '#09141a', tableBg: '#09141a', border: 'rgba(255,255,255,.08)', cellBorder: 'rgba(255,255,255,.06)', text: '#e2e8f0', textStrong: '#e2f3f7', textSub: '#a3bfcb', textMuted: '#8fb1bf' } : ops;
  const [stage, setStage] = useState(1);
  const [cps, setCps] = useState<CP[]>([]);
  const [org, setOrg] = useState<Org | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [agTypes, setAgTypes] = useState<{ value: string; label: string; fullLabel?: string; code?: string; by?: string; desc?: string; used?: number }[]>([]);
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
    const headerLogoUrl = authUser?.branch_logo ?? authUser?.client_logo ?? null;
    const headerLogoPath = headerLogoUrl ? (headerLogoUrl.match(/\/storage\/(.+)$/)?.[1] ?? null) : null;
    const headerTitle = authUser?.branch_name ?? authUser?.client_name ?? DEFAULT_HEADER.title;
    return { ...DEFAULT_HEADER, logo_path: headerLogoPath, logo_url: headerLogoUrl, title: headerTitle } as HeaderConfig;
  }, [authUser?.branch_logo, authUser?.client_logo, authUser?.branch_name, authUser?.client_name]);
  const [header, setHeader] = useState<HeaderConfig>(brandedDefaults);
  const [footer, setFooter] = useState<FooterConfig>(DEFAULT_FOOTER);

  const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
  const refreshRecord = async (id?: number | null) => {
    const rid = id ?? workingId;
    if (!rid) return;
    const url = record?.zoho_request_id ? `/clm/ctc-contracts/${rid}/sync-signature` : `/clm/ctc-contracts/${rid}`;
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
  useEffect(() => {
    if (!workingId || stage < 2 || signedLock) return;

    const tick = async () => {
      if (pollBusy.current || document.visibilityState === 'hidden') return;
      pollBusy.current = true;
      try { await refreshRecord(); } finally { pollBusy.current = false; }
    };

    const iv = window.setInterval(tick, 20000);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onVisible); };
  }, [workingId, stage, signedLock]); // eslint-disable-line react-hooks/exhaustive-deps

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
    setHeader(h => ({ ...h, logo_url: pick.logoUrl ?? null, logo_path: pick.logoPath ?? null, title: pick.name?.trim() || brandedDefaults.title }));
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
        return { value: name, label: name.length > 30 ? name.slice(0, 30) + '…' : name, fullLabel: name, code: r.code ? String(r.code) : undefined, by: r.created_by_name ? String(r.created_by_name) : undefined, desc: r.description ? String(r.description) : undefined, used: Number(r.in_use ?? 0) || 0 };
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
      setDraft(String(r.content ?? ''));
      if (r.org_name) setOrg({ id: 0, name: String(r.org_name), shortCode: String(r.org_short_code ?? '—'), state: String(r.org_state ?? '—'), country: String(r.org_country ?? 'India'), city: '', grad: ORG_GRADS[0], initials: orgInitials(String(r.org_name)), sub: [r.org_short_code, r.org_state].filter(Boolean).join(' · ') });
      const cpArr = (Array.isArray(r.counterparties) ? r.counterparties : []) as Record<string, unknown>[];
      setCps(cpArr.map((c, i) => ({ name: String(c.name ?? ''), initials: orgInitials(String(c.name ?? '')), country: String(c.country ?? ''), phone: String(c.phone ?? ''), email: String(c.email ?? ''), grad: ORG_GRADS[i % ORG_GRADS.length], badge: String(c.badge ?? ''), referred: String(c.referred ?? c.name ?? ''), sourceType: c.source_type ? String(c.source_type) : undefined, sourceId: (c.source_id as string | number | undefined) ?? undefined, sourceDbId: (c.source_db_id as number | undefined) ?? undefined })));
      if (r.header_config) setHeader({ ...brandedDefaults, ...(r.header_config as object) } as HeaderConfig);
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
  const saveDraft = async (): Promise<boolean> => {
    if (!editing?.dbId) {
      setDraftSavedAt(new Date().toISOString());
      toast.success('Draft saved', 'It is kept in this form and saved to the contract when you Submit & Send for Approval.');
      return true;
    }
    try {
      await api.put(`/clm/ctc-contracts/${editing.dbId}`, {
        title: agTitle, agreement_type: agType || null,
        content: draft || null, page_config: { margin_left: margins.left, margin_right: margins.right, margin_x: margins.left }, header_config: header, footer_config: footer,
        eff_date: effDate || null, end_date: endDate || null,
      });
      setDraftSavedAt(new Date().toISOString());
      toast.success('Draft saved', agTitle || 'Contract draft');
      return true;
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error('Could not save the draft', msg || 'Please try again.');
      return false;
    }
  };

  const submitForApproval = async (approval: { approvers: { name: string; email: string; role: string; mandatory: boolean }[]; days: number; reminder: number }): Promise<boolean> => {
    if (submittingApproval) return false;
    if (!agTitle.trim()) { toast.error('Missing title', 'Enter an agreement title in Step 2.'); return false; }
    setSubmittingApproval(true);
    const payload = {
      title: agTitle, agreement_type: agType || null,
      org_name: org?.name ?? null, org_short_code: org?.shortCode ?? null, org_state: org?.state ?? null, org_country: org?.country ?? null,
      counterparties: cps.map(c => ({ name: c.name, country: c.country, phone: c.phone, email: c.email, badge: c.badge, referred: c.referred, source_type: c.sourceType ?? null, source_id: c.sourceId ?? null, source_db_id: c.sourceDbId ?? null })),
      eff_date: effDate || null, end_date: endDate || null,
      content: draft || null, page_config: { margin_left: margins.left, margin_right: margins.right, margin_x: margins.left }, header_config: header, footer_config: footer,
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
    if (!agTitle.trim()) { toast.error('Missing title', 'Enter an agreement title in Step 2.'); setStage(1); return false; }
    setResubmitting(true);
    try {
      await api.post(`/clm/ctc-contracts/${workingId}/resubmit`, {
        content: draft || null, title: agTitle, page_config: { margin_left: margins.left, margin_right: margins.right, margin_x: margins.left }, header_config: header, footer_config: footer,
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
    try { const res = await api.post(`/clm/ctc-contracts/${workingId}/remind-signing`); toast.success('Reminder sent', res.data?.message ?? 'Signers reminded via Zoho Sign.'); }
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
    <div className="ctc-form">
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
          <CtcClarificationDrawer mode="owner" zIndex={9100} code={ctcCode} title={agTitle}
            state={approval === 'approved' ? 'ok' : approval === 'rejected' ? 'x' : approval === 'clarification' ? 'c' : 'p'}
            type={agTypes.find(o => o.value === agType)?.fullLabel ?? (agType || undefined)} typeCode={agTypes.find(o => o.value === agType)?.code}
            version={mainVersionNo || undefined}
            counterparty={cps[0]?.name} moreCounterparties={Math.max(0, cps.length - 1)} referred={cps[0]?.referred}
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
              draft={draft} setDraft={setDraft}
              contractId={workingId ?? editing?.dbId ?? null}
              header={header} setHeader={setHeader} footer={footer} setFooter={setFooter}
              submitRef={submitRef}
              isEditing={!!editing?.dbId} onSaveDraft={saveDraft} draftSavedAt={draftSavedAt} code={ctcCode}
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
            ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
            : undefined}
          actionBusy={stage === 1 && resubmitting}
          actionDisabled={hydrating || (stage === 1 ? editLock || !draftSavedAt : stage >= furthestStage)}
          actionTitle={stage === 1 && editLock ? 'This contract is locked — it can be edited only if it is rejected or declined' : stage === 1 && !draftSavedAt ? 'Save the contract draft in Draft Contract to enable' : stage === 1 && revising ? 'Resend the revised contract for internal approval' : stage > 1 && stage >= furthestStage ? 'Complete this stage first' : undefined}
          onAction={() => { if (stage === 1) submitRef.current?.(); else goStageFromStepper(stage + 1); }} />
      </div>

      {stage === 1 && revising && footStatus && createPortal(<span className="cff-pill is-x"><i />{signDecline ? (signDecline.expired ? 'Revising after the signing request expired' : 'Revising after counterparty decline') : `Revising for approval round ${mainVersionNo + 1}`}</span>, footStatus)}
      {resendOpen && (
        <CtcResendPopup code={ctcCode} title={agTitle} zIndex={9100}
          version={mainVersionNo || undefined} nextVersion={mainVersionNo + 1} round={mainVersionNo || 1} approverCount={rjApprovers.length}
          rejections={rjApprovers.filter(a => String(a.status ?? '').toLowerCase() === 'rejected').map(a => ({ name: String(a.name ?? 'Approver'), desig: a.desig || a.designation || a.role, at: a.acted_at, remark: a.remark || (record?.rejection_reason ? String(record.rejection_reason) : undefined) }))}
          onClose={() => setResendOpen(false)} onEdit={startRevision} />
      )}
      {vhMain && <CtcVersionsPopup code={ctcCode || 'New Contract'} dbId={workingId} versions={mainVersions} zIndex={9100} onClose={() => setVhMain(false)} />}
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
  cps: CP[]; agTypes: { value: string; label: string; fullLabel?: string; code?: string; by?: string; desc?: string; used?: number }[]; agTypesLoading: boolean;
  onAddCp: () => void; onRemoveCp: (idx: number) => void; onEditCp: (idx: number) => void; onAddAgType?: () => void;
  agTitle: string; setAgTitle: (s: string) => void; agType: string; setAgType: (s: string) => void;
  effDate: string; setEffDate: (s: string) => void; endDate: string; setEndDate: (s: string) => void;
  draft: string; setDraft: (s: string) => void;
  contractId: number | null;
  header: HeaderConfig; setHeader: (h: HeaderConfig) => void; footer: FooterConfig; setFooter: (f: FooterConfig) => void;
  margins: CtcMargins; setMargins: (m: CtcMargins) => void;
  submitRef?: React.MutableRefObject<(() => void) | null>;
  isEditing: boolean; onSaveDraft: () => Promise<boolean>; draftSavedAt: string | null; code?: string; createdOn?: string; createdBy?: string; versionNo?: number; onVersions?: () => void;
  onSubmitForApproval: (approval: { approvers: { name: string; email: string; role: string; mandatory: boolean }[]; days: number; reminder: number }) => Promise<boolean>;
  resubmitMode: boolean; onResubmit: (approval?: { approvers: { name: string; email: string; role: string; mandatory: boolean }[]; days: number; reminder: number }) => Promise<boolean>; resubmitting?: boolean;
  prevApprovers?: { name?: string; email?: string; role?: string; mandatory?: boolean; status?: string }[];
  editLock?: boolean; lockReason?: 'approval' | 'signing' | 'signed' | null; signedUrl?: string;
  onNext: () => void;
}) {
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [midStep, setMidStep] = useState<1 | 2 | 3>(p.resubmitMode ? 3 : 1);
  const prevLocked = !!p.editLock || !!p.resubmitMode;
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
  const [hfEdgeZone, setHfEdgeZone] = useState<'header' | 'footer' | null>(null);
  const previewHtml = useRef<string | null>(null);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [resubmitApprovalOpen, setResubmitApprovalOpen] = useState(false);
  const docxRef = useRef<HTMLInputElement | null>(null);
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
  const uploadDocx = async (file: File) => {
    if (docxBusy) return;
    const isWord = /\.docx?$/i.test(file.name)
      || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      || file.type === 'application/msword';
    if (!isWord) {
      toast.error('Only Word files', 'Please upload a .doc or .docx file — PDFs aren’t supported here.');
      return;
    }
    if (file.size > CTC_DOCX_MAX_BYTES) {
      toast.error(
        'File too large',
        `${file.name} is ${(file.size / 1024 / 1024).toFixed(1)} MB. Word documents must be 1 MB or smaller.`,
      );
      return;
    }
    const fd = new FormData(); fd.append('docx', file);
    setDocxPhase('convert');
    setDocxBusy(true);
    try {
      const res = await api.post('/clm/docx-to-html', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const html = String(res.data?.html ?? '');
      const incoming = htmlTextLength(html);
      if (incoming > preCheckMax(CTC_RENDER_MAX_CHARS)) {
        toast.error(
          'Document too long',
          `${file.name} carries ${incoming.toLocaleString()} characters — the limit is ${CTC_RENDER_MAX_CHARS.toLocaleString()}. Split it into smaller agreements, or shorten it before uploading.`,
        );
        return;
      }
      const houseFontHtml = html.replace(/font-family\s*:[^;"']*;?/gi, '');

      const beforeImport = ctcEd.editor?.getHTML() ?? p.draft ?? '';
      ctcEd.setHTML(houseFontHtml);
      const seeded = ctcEd.editor ? contentTextLength(ctcEd.editor) : htmlTextLength(houseFontHtml);
      if (seeded > CTC_RENDER_MAX_CHARS) {
        ctcEd.setHTML(beforeImport);
        toast.error(
          'Document too long',
          `${file.name} comes to ${seeded.toLocaleString()} characters — the limit is ${CTC_RENDER_MAX_CHARS.toLocaleString()}. Split it into smaller agreements, or shorten it before uploading.`,
        );
        return;
      }
      (ctcEd.editor?.view.dom.closest('.ctc-mid-scroll') as HTMLElement | null)?.scrollTo({ top: 0 });
      setDocxPhase('paginate');
      setDocxPages(0);
      await waitForPagination(ctcEd.editor, setDocxPages);
      toast.success('Document imported', 'Your file was converted into the editor.');
    } catch (e: any) {
      toast.error('Import failed', e?.response?.data?.message ?? 'Could not convert this document. Please try another file.');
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
  const endBeforeEff = !!p.effDate && !!p.endDate && p.endDate < p.effDate;
  const loadedEffDate = useRef<string | null>(null);
  useEffect(() => {
    if (loadedEffDate.current === null && p.effDate) loadedEffDate.current = p.effDate;
  }, [p.effDate]);
  const loadedEndDate = useRef<string | null>(null);
  useEffect(() => {
    if (loadedEndDate.current === null && p.endDate) loadedEndDate.current = p.endDate;
  }, [p.endDate]);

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
    if (endBeforeEff)   { toast.error('Invalid end date', 'End date cannot be earlier than the effective date.'); setMidStep(2); return false; }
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
  const saveDraftClick = async () => {
    if (draftSaving) return;
    if (!htmlTextLength(p.draft ?? '')) { toast.error('Nothing to save', 'Write the contract content in the full page editor first.'); return; }
    setDraftSaving(true);
    try { await p.onSaveDraft(); } finally { setDraftSaving(false); }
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
                <button type="button" className="cfl-add" onClick={p.onAddCp}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>Add Counterparty</button>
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
                const on = midStep === s.n, done = p.contractId ? filled : midStep > s.n;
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
                    <button type="button" className="cfm-card__btn" onClick={p.onAddCp}><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg></span>Add Counterparty</button>
                  )}
                </div>
                {p.cps.length === 0 ? (
                  <div className="cfm-empty">
                    <span className="cfm-empty__ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg></span>
                    <b>No counterparties added yet</b>
                    <span>Use <em>Add Counterparty</em> to pick a customer, supplier or consignee and set how it is referred to in this contract.</span>
                  </div>
                ) : (
                  <CtcPartyTable parties={p.cps} locked={prevLocked} onRemove={p.onRemoveCp} onEdit={p.onEditCp} zIndex={9100} />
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
                  <MasterField label="Agreement Type" required error={errors.type && !p.agType ? 'Agreement type is required' : undefined} onAdd={prevLocked ? undefined : p.onAddAgType} addTitle="Add Agreement Type">
                    <MasterPicker single showIcon softCode flat snug hideCount pageSize={50} noun="type" menuMinWidth={620}
                      menuClassName="ctc-pick-menu" groupIcon={AG_TYPE_ICO} chipIcon={AG_TYPE_ICO}
                      options={p.agTypes.map(o => ({
                        value: o.value, title: o.fullLabel ?? o.value, code: o.code,
                        icon: AG_TYPE_ICO,
                        meta: [
                          { icon: MasterIcon.user(), text: o.by ?? '' },
                          { icon: MasterIcon.link(), text: o.used ? `${o.used} agreement${o.used > 1 ? 's' : ''} linked` : 'Not linked yet' },
                        ],
                        keywords: [o.code, o.by].filter(Boolean).join(' '),
                      }))}
                      selected={p.agType ? [p.agType] : []} onChange={v => p.setAgType(v[0] ?? '')}
                      placeholder={p.agTypesLoading ? 'Loading…' : (p.agTypes.length ? 'Select Agreement Type' : 'No agreement types in master')}
                      groupTitle="Active agreement types · Agreement Type Master" searchPlaceholder="Search agreement type name or code" loading={p.agTypesLoading} disabled={prevLocked} />
                  </MasterField>
                  <MasterField label="Agreement Title" required count={{ len: p.agTitle.length, max: AG_TITLE_MAX }} error={errors.title && !p.agTitle.trim() ? 'Agreement title is required' : (p.agTitle.length >= AG_TITLE_MAX ? `Agreement title cannot exceed ${AG_TITLE_MAX} characters.` : undefined)}>
                    <MasterInput value={p.agTitle} onChange={e => p.setAgTitle(e.target.value.slice(0, AG_TITLE_MAX))} maxLength={AG_TITLE_MAX} readOnly={prevLocked} placeholder="e.g. Annual Supply Agreement — FY 2027" />
                  </MasterField>
                </MasterFormGrid>
                <div className="cfm-sec">
                  <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>Validity</span>
                  <em className={basicTerm ? '' : 'is-nil'}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>{basicTerm ? `Contract term · ${basicTerm}` : 'Term shows once both dates are set'}</em>
                </div>
                <MasterFormGrid cols={2}>
                  <MasterField label="Effective From" required error={errors.effDate && !p.effDate ? 'Effective date is required' : effBeforeToday ? 'Effective date cannot be earlier than today' : undefined}>
                    <MasterDateField value={p.effDate} onChange={p.setEffDate} minDate={todayISO} disabled={prevLocked} placeholder="Select effective from date" />
                  </MasterField>
                  <MasterField label="End Date" error={endBeforeEff ? 'End date cannot be earlier than the effective date' : endBeforeToday ? 'End date cannot be earlier than today' : undefined}>
                    <MasterDateField value={p.endDate} onChange={p.setEndDate} minDate={(p.effDate && p.effDate > todayISO) ? p.effDate : todayISO} disabled={prevLocked} placeholder="Select end date" />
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
                      Write the body of <b>{p.agTitle.trim() || 'this contract'}</b> in a full page editor
                      {typeName ? ` — ${typeName}` : ''}{n ? ` with ${n} counterpart${n === 1 ? 'y' : 'ies'}` : ''}. Your draft is kept when you come back here.
                    </p>
                    <div className="ctc-dx__btns">
                      <MasterHeaderButton onClick={() => setEditorFs(true)}>{ic(expand)}{has ? 'Continue in Full Page View' : 'Click here to open Full Page View'}</MasterHeaderButton>
                      {has && <MasterHeaderButton ghost onMouseEnter={() => void loadDocPreview()} onClick={() => { previewHtml.current = ctcEd.editor?.getHTML() ?? p.draft ?? ''; setPreviewOpen(true); }}>{ic(<><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></>)}Document Preview</MasterHeaderButton>}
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
              const closeEditor = () => { if (ctcEd.editor) p.setDraft(ctcEd.editor.getHTML()); setEditorFs(false); };
              return (
                <ClmDocEditor
                  eyebrow={`Case to Case Contracts${p.code ? ` · ${p.code}` : ''}`}
                  title="Draft Contract Content"
                  icon={DOC_IC.pen}
                  chips={chips}
                  editor={ctcEd.editor}
                  actions={{
                    onUploadWord: p.editLock ? undefined : () => docxRef.current?.click(),
                    onPlaceholder: p.editLock ? undefined : () => setPhOpen(true),
                    onNewDocument: p.editLock ? undefined : () => { setHeader({ ...header, title: '', subtitle: '', show_logo: false }); setFooter({ ...footer, text: '' }); },
                    placeholders: () => [
                      ...(['customer', 'consignee', 'supplier'] as const).filter(k => access[k]).map(k => ({ group: PH_GROUP_LABEL[k], items: PH_FIELDS[k] })),
                      { group: PH_GROUP_LABEL.standard, items: PH_FIELDS.standard },
                    ],
                    onInsertToken: token => guard(() => insertText(token))(),
                    onHeaderFooter: zone => { if (!readOnlyDoc) setHfEdgeZone(zone); },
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
                    pageLabel: (n, total) => formatPageNumber(footer.page_number_format, n, total),
                  }}
                  paneIcon={DOC_IC.penPane}
                  paneSub={<CtcCharCounter length={editorLen ?? htmlTextLength(p.draft ?? '')} />}
                  paneActions={(
                    <>
                      <input ref={docxRef} type="file" accept=".doc,.docx" hidden
                        onChange={e => { const f = e.target.files?.[0]; if (f) void uploadDocx(f); e.currentTarget.value = ''; }} />
                      <button type="button" className="cde-act" disabled={readOnlyDoc} onMouseDown={e => e.preventDefault()} onClick={() => setClauseOpen(true)}>
                        {DOC_IC.book}Clause Library
                      </button>
                      <button type="button" className="cde-act" title="Preview the contract as pages" onMouseEnter={() => void loadDocPreview()} onMouseDown={e => e.preventDefault()}
                        onClick={() => { previewHtml.current = ctcEd.editor?.getHTML() ?? p.draft ?? ''; setPreviewOpen(true); }}>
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
                          {docxBusy ? <span className="mk-spin" aria-hidden="true" /> : DOC_IC.upload}{(editorLen ?? 0) > 0 ? 'Replace Word Document' : 'Upload Word Document'}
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
                        detailsLabel="Contract Basic Details"
                        content={p.draft ?? ''}
                        onInsertText={x => guard(() => insertText(x))()}
                        onInsertHtml={h => guard(() => insertHtml(h))()}
                        onReplaceHtml={html => guard(() => { ctcEd.setHTML(html); p.setDraft(html); })()}
                      />
                    ),
                  }}
                  ruler={p.editLock ? undefined : { margins, onChange: setMargins }}
                  note={p.editLock ? <>This contract is locked — <b>view only</b>.</> : <>Your draft for <b><MkClip text={docTitle} max={40} /></b> is kept when you return to the form.</>}
                  saving={draftSaving || docxBusy}
                  blockKeys={phOpen || clauseOpen || previewOpen || hfEdgeZone !== null}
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
                  <style>{CTC_EDITOR_CSS}</style>
                  <div className="clm-editor-split">
                    <div className="ctc-de-scroll">
                      <HeaderFooterPanel
                        header={header} setHeader={setHeader}
                        footer={footer} setFooter={setFooter}
                        uploadLogoEndpoint="/clm/trade-doc-library/upload-header-logo"
                        pageWidth={clmPageSize(pageSetup).w}
                        pageMargins={{ left: margins.left, right: margins.right }}
                        pageColor={pageSetup.bg}
                        readOnly={readOnlyDoc}
                        hfRequest={hfRequest}
                        pageTotal={pageTotal}
                        pageChrome
                        pageScope
                        skin="clm"
                      >
                        <div className="ctc-de-ed">
                          {!ctcEd.editor && <div className="ctc-de-wait"><span className="mk-spin" aria-hidden="true" /><span>Preparing editor…</span></div>}
                          <CtcEditorContent editor={ctcEd.editor} pageView margins={margins} footerText={(footer as { text?: string }).text || ''} />
                        </div>
                      </HeaderFooterPanel>
                    </div>
                  </div>
                  {hfEdgeZone && (
                    <ClmHfEdgeModal
                      header={header}
                      footer={footer}
                      zIndex={220000}
                      onClose={() => setHfEdgeZone(null)}
                      onApply={next => {
                        setHeader(next.header);
                        setFooter(next.footer);
                        setHfRequest(r => ({ zone: hfEdgeZone, n: (r?.n ?? 0) + 1, settings: true }));
                        setHfEdgeZone(null);
                      }}
                    />
                  )}
                  {phOpen && <ClmInsertPlaceholderModal open={phOpen} hideProductTab counterparties={p.cps.map(c => ({ name: c.name, code: String(c.sourceId ?? ''), role: (c.sourceType || c.badge || '').toLowerCase(), type: c.sourceType, id: c.sourceId, dbId: c.sourceDbId }))} onClose={() => setPhOpen(false)} onInsert={tok => { const isHtml = /^\s*</.test(tok); toast.success(isHtml ? 'Inserted' : 'Placeholder added', isHtml ? 'Added to the agreement draft.' : tok); if (isHtml) insertHtml(tok); else insertText(tok); }} />}
                  {clauseOpen && <ClmClausePicker docCode={p.code} docKind="contract" documentHtml={ctcEd.editor?.getHTML() ?? p.draft ?? ''} onClose={() => setClauseOpen(false)} onInsert={html => insertHtml(html)} />}
                </ClmDocEditor>
              );
            })()}
            {midStep === 3 && previewOpen && (
              <Suspense fallback={null}>
                <ClmDocPreviewModal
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
              <MasterHeaderButton onClick={midNext} disabled={waiting}>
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
              <MasterHeaderButton disabled={draftSaving || !htmlTextLength(p.draft ?? '')} title={htmlTextLength(p.draft ?? '') ? undefined : 'Write the contract content in the full page editor to enable'} onClick={saveDraftClick}>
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
            draft={p.draft} />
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
  const [paperEl, setPaperEl] = useState<HTMLDivElement | null>(null);
  const [paperH, setPaperH] = useState(0);
  useEffect(() => {
    if (!paperEl) return;
    const ro = new ResizeObserver(es => { for (const e of es) setPaperH(e.contentRect.height); });
    ro.observe(paperEl);
    return () => ro.disconnect();
  }, [paperEl]);
  const WM_PAGE = 1040;
  const wmPages = Math.max(1, Math.floor(paperH / WM_PAGE) + (paperH % WM_PAGE > WM_PAGE * 0.55 ? 1 : 0));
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
  const dmyOf = (v?: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : (v || '—'); };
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
  const PAPER_BG = ['', '#fff', '#ffffff', 'white', 'transparent'];
  const PAPER_FG = ['', '#111827', '#6b7280', '#000', '#000000', 'black'];
  const asIs = (v: unknown) => String(v ?? '').trim().toLowerCase();
  const bandBg = (bg?: string | null) => (t.dark && PAPER_BG.includes(asIs(bg)) ? 'transparent' : (bg ?? undefined));
  const bandFg = (fg?: string | null) => (t.dark && PAPER_FG.includes(asIs(fg)) ? t.textSub : (fg ?? undefined));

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
            <div className="crp-paper" ref={setPaperEl}>
              {WM && (
                <div className="crp-wms" aria-hidden="true">
                  {Array.from({ length: wmPages }, (_, i) => (
                    <div key={i} className="crp-wms__pg" style={{ '--h': `${i < wmPages - 1 ? WM_PAGE : Math.max(0, paperH - i * WM_PAGE) || WM_PAGE}px` } as React.CSSProperties}>
                      <CtcWatermark wm={WM} />
                    </div>
                  ))}
                </div>
              )}
              {(header.show_logo || header.show_title) && (() => {
                const logoH = Math.max(24, Math.min(200, header.logo_height ?? 62));
                const cp = (p?: { x?: number; y?: number }) => ({ x: Math.max(0, Math.min(100, p?.x ?? 50)), y: Math.max(0, Math.min(100, p?.y ?? 50)) });
                const lp = cp(header.logo_pos), tp = cp(header.title_pos);
                return (
                  <div className="ctf-hband" style={{ '--mh': `${Math.max(64, logoH + 24)}px`, '--bg': bandBg(header.background), '--fg': bandFg(header.text_color) } as React.CSSProperties}>
                    {header.show_logo && header.logo_url && <img src={header.logo_url} alt="logo" className="ctf-hband__logo" style={{ '--x': `${lp.x}%`, '--y': `${lp.y}%`, '--lh': `${logoH}px`, '--lw': `${Math.max(180, logoH * 3)}px` } as React.CSSProperties} />}
                    {header.show_title && (
                      <div className={`ctf-hband__tx is-${header.align || 'center'}`} style={{ '--x': `${tp.x}%`, '--y': `${tp.y}%` } as React.CSSProperties}>
                        <div className="ctf-hband__t">{header.title}</div>
                        {header.subtitle && <div className="ctf-hband__s">{header.subtitle}</div>}
                      </div>
                    )}
                  </div>
                );
              })()}
              <div className="crp-hd">
                {agType && <span className="crp-kick">{agType}</span>}
                <b className="crp-title">{agTitle || 'Untitled contract'}</b>
              </div>
              <div className="crp-meta">
                {([['Contract No.', `${code}${draftCount ? ` · V${draftCount}` : ''}`], ['Effective From', dmyOf(effDate)], ['End Date', dmyOf(endDate)], ['Drafted By', String((record?.created_by_name as string) ?? '') || '—']] as [string, string][]).map(([l, v]) => (
                  <div key={l}><span>{l}</span><b>{v}</b></div>
                ))}
              </div>
              <div className="crp-pt">
                <span className="crp-pt__l">Parties to this contract</span>
                {org?.name && <div className="crp-p"><span className="crp-p__n is-org" /><b>{org.name}</b><em>Our Organization</em></div>}
                {cps.map((c, i) => (
                  <div key={i} className="crp-p">
                    <span className="crp-p__n">{i + 1}</span>
                    <b>{c.name}</b>
                    <em>{[cpKindLabel(c), c.sourceId].filter(Boolean).join(' · ')}</em>
                    {c.country && c.country !== '—' && <small>{c.country}</small>}
                    {c.referred && <i>hereinafter referred to as “{c.referred}”</i>}
                  </div>
                ))}
              </div>
              {draft
                ? <div className="ctc-editor crp-body" dangerouslySetInnerHTML={{ __html: previewDraft }} />
                : <div className="crp-empty">No agreement content drafted yet.</div>}
              <div className="ctf-gap" />
              <div className="ctf-fband" style={{ '--bg': bandBg(footer.background), '--fg': bandFg(footer.text_color) } as React.CSSProperties}>
                {(['left', 'center', 'right'] as const).map(cell => {
                  const pn = footer.page_number_format === 'N' ? '1' : footer.page_number_format === 'Page N' ? 'Page 1' : footer.page_number_format === 'N / M' ? '1 / 1' : 'Page 1 of 1';
                  return (
                    <div key={cell} className={`ctf-fband__c is-${cell}`}>
                      {footer.align === cell && <span>{footer.text}</span>}
                      {footer.show_page_number && footer.page_number_align === cell && <span className="ctf-fband__pn">{pn}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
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
          <MasterHeaderButton ghost disabled={files.viewing} onClick={files.viewSigned}>{files.viewing ? <span className="mk-spin" aria-hidden="true" /> : ICON_EYE}View Signed Copy</MasterHeaderButton>
          <MasterHeaderButton ghost disabled={files.downloading} onClick={files.downloadSigned}>{files.downloading ? <span className="mk-spin" aria-hidden="true" /> : ICON_DL}Download Signed Copy</MasterHeaderButton>
          <MasterHeaderButton disabled={!sigReqId || files.dlCert} onClick={files.downloadCertificate} title={sigReqId ? undefined : 'Available once the e-sign request is complete'}>{files.dlCert ? <span className="mk-spin" aria-hidden="true" /> : ICON_CERT}Download Certificate</MasterHeaderButton>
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
            signing={stage >= 3 && signers.length ? { sentAt: [...versions].reverse().find(v => /sent for signing/i.test(v.status || ''))?.date, version: draftCount || undefined, signers: signers.map(x => (x.declined && !x.signed_at && declinedVer?.date ? { ...x, signed_at: declinedVer.date } : x)) } : null}
            notes={[
            ]}>
            {executed ? <ContractHistoryPanel draftCount={draftCount} signedUrl={signedUrl} signatureRequestId={Number(record?.signature_request_id) || null} onVersionHistory={() => setVhOpen(true)} onExit={onExit} /> : null}
          </CtcSummaryPanel>
        </Panel>}
      </div>

      {vhOpen && <CtcVersionsPopup code={code} dbId={workingId} versions={versions} zIndex={9100} onClose={() => setVhOpen(false)} />}
      {draftView && (
        <Suspense fallback={null}>
          <ClmDocPreviewModal
            endpoint="/clm/ctc-contracts/preview-live"
            docId={workingId}
            content={previewDraft}
            headerConfig={header as unknown as Record<string, unknown>}
            footerConfig={footer as unknown as Record<string, unknown>}
            sub={[agTitle.trim(), code].filter(Boolean).join(' · ')}
            onClose={() => setDraftView(false)}
          />
        </Suspense>
      )}
      {signingOpen && workingId && (
        <CtcESignRequest contractId={workingId} code={code} title={agTitle} version={draftCount || undefined} typeName={agType || undefined}
          effDate={effDate} endDate={endDate} org={org ? { name: org.name, code: org.shortCode, email: org.email } : undefined}
          parties={cps.map(c => ({ name: c.name, email: c.email, badge: c.badge, referred: c.referred, sourceType: c.sourceType, sourceId: c.sourceId, kind: cpKindLabel(c) }))}
          approvals={{ done: approvedCount, total: approverCount }} header={header} footer={footer} content={draft}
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

function SignedPdfViewer({ signatureRequestId, signedUrl, wm }: { signatureRequestId: number | null; signedUrl: string; wm?: Wm | null }) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // The pages are drawn as canvases outside React; each page gets a copy of this stamp.
  const wmRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let buf: ArrayBuffer;
        if (signatureRequestId) {
          const res = await api.get(`/clm/signature-requests/${signatureRequestId}/download-file/0`, { responseType: 'blob' });
          buf = await (res.data as Blob).arrayBuffer();
        } else {
          const r = await fetch(signedUrl); buf = await (await r.blob()).arrayBuffer();
        }
        if (cancelled) return;
        const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
        if (cancelled) return;
        const wrap = wrapRef.current; if (!wrap) return;
        wrap.innerHTML = '';
        const width = Math.min(640, wrap.clientWidth || 600);
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const base = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: width / base.width });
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
        }
        setLoading(false);
      } catch { if (!cancelled) { setError(true); setLoading(false); } }
    })();
    return () => { cancelled = true; };
  }, [signatureRequestId, signedUrl]);
  return (
    <div className={wm ? 'crp-wms is-pdf' : undefined}>
      {wm && <div ref={wmRef} hidden><CtcWatermark wm={wm} /></div>}
      <div ref={wrapRef} />
      {loading && <div className="ctf-pdfmsg"><svg className="ctc-spin" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg> Loading signed document…</div>}
      {error && <div className="ctf-pdfmsg is-err">Could not load the signed document.</div>}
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

function ContractHistoryPanel({ draftCount, signedUrl, signatureRequestId, onVersionHistory, onExit }: { draftCount: number; signedUrl?: string; signatureRequestId?: number | null; onVersionHistory: () => void; onExit: () => void }) {
  const { downloading, dlCert, downloadSigned, downloadCertificate } = useSignedFiles(signatureRequestId, signedUrl);
  const steps = [
    { title: 'Contract Stored', sub: 'Signed contract stored with its certificate' },
    { title: 'Agreement Signed', sub: 'All parties executed the agreement' },
    { title: 'Sent for Signing', sub: 'Agreement sent via secure e-sign link' },
    { title: 'Internal Approval', sub: 'Agreement approved internally' },
    { title: 'Draft Created', sub: 'Agreement draft authored and reviewed' },
  ];
  const doneBadge = <span className="ctf-done">Done</span>;
  return (
    <>
      <div className="ctf-repo">
        <div className="ctf-repo__k">Repository Status</div>
        <div className="ctf-repo__t">Signed Contract Records</div>
        <div className="ctf-repo__s">Stored · Searchable · Auditable</div>
      </div>
      <div className="ctf-tl">
        <div className="ctf-eyebrow is-tl">Agreement Timeline</div>
        {steps.map((s, i) => (
          <div key={i} className="ctf-tl__row">
            <div className="ctf-tl__rail">
              <div className="ctf-tl__dot"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg></div>
              {i < steps.length - 1 && <div className="ctf-tl__ln" />}
            </div>
            <div className="ctf-tl__bd">
              <div className="ctf-tl__hd">
                <span className="ctf-tl__t">{s.title}</span>{doneBadge}
              </div>
              <div className="ctf-tl__s">{s.sub}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="ctf-qa">
        <div className="ctf-qa__hd"><span className="ctf-eyebrow">Quick Actions</span></div>
        <div className="ctf-qa__bd">
          <button onClick={onVersionHistory} className="ctf-vh">
            <div className="ctf-vh__ic"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round"><polyline points="12 8 12 12 14 14" /><path d="M3.05 11a9 9 0 1 1 .5 4m-.5 5v-5h5" /></svg></div>
            <div className="ctf-vh__tx"><div className="ctf-vh__t">Version History</div><div className="ctf-vh__s">View all drafts &amp; revisions</div></div>
            <span className="ctf-vh__v">v{draftCount || 1}</span>
            <svg className="ctf-vh__go" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6" /></svg>
          </button>
          <Tooltip label={signedUrl ? '' : 'Available once all parties have signed'}>
          <button onClick={downloadSigned} disabled={!signedUrl || downloading} className={`ctf-qbtn is-dl${downloading ? ' is-busy' : signedUrl ? ' is-ready' : ''}`}>
            {downloading
              ? <><svg className="ctc-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg><span>Downloading…</span></>
              : <><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg><span>{signedUrl ? 'Download Signed Copy' : 'Awaiting Signed Copy'}</span></>}
          </button>
          </Tooltip>
          <Tooltip label={(signatureRequestId && signedUrl) ? '' : 'Available once all parties have signed'}>
          <button onClick={downloadCertificate} disabled={!signatureRequestId || !signedUrl || dlCert} className={`ctf-qbtn is-cert${signatureRequestId && signedUrl ? '' : ' is-off'}`}>
            {dlCert
              ? <><svg className="ctc-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg><span>Downloading…</span></>
              : <><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" /></svg><span>Download Certificate</span></>}
          </button>
          </Tooltip>
          <button onClick={onExit} className="ctf-qbtn is-back">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 18 9 12 15 6" /></svg>
            Back to CTC List
          </button>
        </div>
      </div>
    </>
  );
}

function Panel({ title, sub, children, onCollapse, collapseDir, icon }: { title: string; sub?: string; children: React.ReactNode; onCollapse?: () => void; collapseDir?: 'left' | 'right'; icon?: React.ReactNode }) {
  return (
    <div className="cfp">
      <div className={`cfp-hd${onCollapse ? ' is-click' : ''}`} onClick={onCollapse} title={onCollapse ? `Hide ${title}` : undefined}>
        <span className="cfp-ico">{icon ?? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>}</span>
        <span className="cfp-t"><b>{title}</b>{sub && <small>{sub}</small>}</span>
        {onCollapse && (
          <span className="cfp-chev" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">{collapseDir === 'right' ? <polyline points="9 18 15 12 9 6" /> : <polyline points="15 18 9 12 15 6" />}</svg>
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

function CollapsedBar({ title, dir, onExpand, icon }: { title: string; dir: 'left' | 'right'; onExpand: () => void; icon?: React.ReactNode }) {
  return (
    <Tooltip label={`Show ${title}`}>
      <div className="cfp cfp-rail" role="button" tabIndex={0} onClick={onExpand} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onExpand(); } }}>
        <span className="cfp-ico">{icon ?? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>}</span>
        <span className="cfp-rail__t">{title}</span>
        <span className="cfp-chev" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">{dir === 'left' ? <polyline points="9 18 15 12 9 6" /> : <polyline points="15 18 9 12 15 6" />}</svg>
        </span>
      </div>
    </Tooltip>
  );
}
