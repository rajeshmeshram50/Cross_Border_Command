import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { formatDmy } from '../../../../../utils/formatDmy';
import { money2In } from '../../../../../utils/currency';
import { createPortal } from 'react-dom';
import api from '../../../../../api';
import {
  MasterCheck, MasterHeaderButton, MasterIcon, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupInfo, MasterPopupNote, MasterPopupTableBox, MasterTable, MasterTabs,
  MkAction, MkActions, MkClip, MkCode, MkCodeChip, MkDash, MkEntity, MkLine, MkPill, MkSr, MkStack, MkTwoLine, TableFooter, type MasterColumn,
} from '../../../../../components/master-kit';
import VaultDeclineReason from '../../../../../components/evidence-vault/VaultDeclineReason';
import { useToast } from '../../../../../contexts/ToastContext';
import { InfoGrid, InfoItem } from '../../../insights-productivity/meeting-planner/MeetingBits';
import '../../../insights-productivity/meeting-planner/MeetingPlanner.css';
import { VIEW_ONLY, type StageProps } from './stageTypes';
import { SendForSignature, piDoc } from '../LeadAgreementSendModal';
import { SigningTrackerModal } from '../../SigningTrackerModal';
import { CreateQuotationModal, CreatePIModal } from '../../QpiCreateModal';
import { prewarmQpiMasters } from '../../qpiMasters';
import type { QpiInitialOpp } from '../../qpiFormModel';
import type { Quotation as QpiQuotation } from '../../qpiConfig';
import { asPdf, fetchSalesPdf, fetchSignedPdf, openPdf, type SalesDocKind as DocType } from '../../salesDocActions';
import { LeadTableSkeleton, isSameParty, svg } from '../../leadMeta';
import { useDocEmail, useSignerReminder } from '../../salesDocHooks';
import { signFileStem } from '../../../../../components/evidence-vault/vaultSignActions';
import { saveBlob } from '../../../../../utils/downloadFile';
import type { QpiMailTarget } from '../../QpiMailPicker';
import '../../salesOpportunities.css';

const QpiMailPicker = lazy(() => import('../../QpiMailPicker'));


type Address = { state?: string | null; country?: string | null } | null;

type DocRow = {
  id:             number;
  code:           string | null;
  opp_id:         number | null;
  customer:       { id: number; customer_code: string | null; company_name: string | null; primary_address?: Address } | null;
  consignee:      { id: number; consignee_code: string | null; company_name: string | null; same_as_customer?: boolean; customer_id?: number | null; primary_address?: Address } | null;
  creator?:       { name?: string | null; designation?: string | null } | null;
  creator_name?:  string | null;
  can_modify?:    boolean;
  doc_type:       string | null;
  currency:       string | null;
  grand_total:    number | string | null;
  status:         string | null;
  created_at:     string;
};

type QuotationRow = DocRow;

export type PIRow = DocRow & {
  source_quotation_id: number | null;
  source_quotation?:   { code: string | null } | null;
  shipment_code?:      string | null;
  shipment_date?:      string | null;
  zoho_status?:        string | null;
};

const PER_PAGE = 10;
const CCY_SYMBOL: Record<string, string> = { USD: '$', INR: '₹', EUR: '€', GBP: '£', AED: 'AED', AUD: 'A$', CAD: 'C$' };

const QUOTE_ICON = (size: number | null = null) => svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>, size);
const PI_ICON = (size: number | null = null) => svg(<><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="8" y1="7" x2="16" y2="7" /><line x1="8" y1="11" x2="16" y2="11" /><line x1="8" y1="15" x2="12" y2="15" /><path d="M14 17l1.5 1.5L18 16" /></>, size);
const SWAP = (size: number | null) => svg(<><path d="M17 2l4 4-4 4" /><path d="M3 11V10a4 4 0 0 1 4-4h14" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" /></>, size);
const MAIL_ICON = svg(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>);
const MORE_ICON = svg(<><circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none" /></>);
const BELL_ICON = svg(<><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>);
const RESEND_ICON = svg(<><path d="M14.5 3.5 21 2l-1.5 6.5" /><path d="M21 2 11 12" /><path d="M20.5 12.5A8.5 8.5 0 1 1 11.5 3.5" /></>);
const REASON_ICON = svg(<><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /><line x1="12" y1="7.5" x2="12" y2="11" /><line x1="12" y1="14" x2="12.01" y2="14" /></>);
const CERT_ICON = svg(<><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></>, 15);
const SYNC_ICON = svg(<><polyline points="23 4 23 10 17 10" /><polyline points="1 20 1 14 7 14" /><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" /></>);

const partyCell = (name: string | null | undefined, code: string | null | undefined, address: Address | undefined, icon: ReactNode) => {
  if (!name) return <MkDash />;
  const place = [address?.state, address?.country].filter(Boolean).join(', ');
  return (
    <MkEntity icon={icon} title={name} fit>
      <MkLine>{code && <MkCodeChip>{code}</MkCodeChip>}{place && <>{MasterIcon.mapPin(null)}{place}</>}</MkLine>
    </MkEntity>
  );
};

const creatorCell = (r: DocRow) => {
  const name = r.creator?.name || r.creator_name;
  if (!name) return <MkDash />;
  const words = name.trim().split(/\s+/);
  return (
    <MkEntity icon={((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase()} title={name} fit>
      {r.creator?.designation && <MkLine>{r.creator.designation}</MkLine>}
    </MkEntity>
  );
};

function CurrencyCell({ raw }: { raw: string | null }) {
  const code = ccyCode(raw);
  if (code === '—') return <MkDash />;
  const name = (raw ?? '').split(/\s+[–—-]\s+/)[1];
  const mark = CCY_SYMBOL[code] ?? code;
  return (
    <span className={`so-s5-cur${mark.length > 1 ? ' is-text' : ''}`}>
      <MkEntity icon={mark} title={code}>{name && <MkLine>{name}</MkLine>}</MkEntity>
    </span>
  );
}

const fmtDate = (s: string | null): string => {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '—' : formatDmy(d);
};

const fmtNum = (v: number | string | null): string => {
  if (v == null) return '—';
  const num = Number(v);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const titleCase = (s: string | null): string =>
  !s ? '—' : s.replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

const isTerminalQuote = (s: string | null): boolean => {
  const lc = (s ?? '').toLowerCase();
  return lc === 'converted_to_pi' || lc === 'converted' || lc === 'cancelled';
};

type SigStatusRow = { id: number; status: string; docId: number };
const docTypeParam = (dt: DocType): 'quotation' | 'proforma_invoice' =>
  dt === 'pi' ? 'proforma_invoice' : 'quotation';

const ccyCode = (c: string | null): string => {
  const code = (c ?? '').split(/[\s–-]/)[0]?.trim().toUpperCase();
  return code || '—';
};

export default function Stage5QuotationVsPI({ header, onNext, reloadLead, onPiChange, piDocGate = 'ok', locked = false, readOnly = false, footAction }: StageProps) {
  const toast = useToast();
  const viewOnly = readOnly ? VIEW_ONLY : '';
  const leadId = header.leadId ?? null;

  const [docType, setDocType]   = useState<DocType>('quotation');
  const [loading, setLoading]   = useState(true);
  const [quotations, setQuotations] = useState<QuotationRow[]>([]);
  const [pis, setPis]           = useState<PIRow[]>([]);
  const [actingId, setActingId] = useState<number | null>(null);
  const email = useDocEmail();
  const { isEmailing, cooldownLeft } = email;
  const [mailFor, setMailFor] = useState<QpiMailTarget | null>(null);
  const remindSigner = useSignerReminder();
  const [convertTarget, setConvertTarget] = useState<QuotationRow | null>(null);
  const [convertPreviewCode, setConvertPreviewCode] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const [convertBlocked, setConvertBlocked] = useState<{ fromQt: string; pi: PIRow } | null>(null);
  const [advancing, setAdvancing] = useState(false);
  const [wonPi, setWonPi] = useState<PIRow | null>(null);

  const [moreMenu, setMoreMenu] = useState<{ kind: DocType; id: number; anchor: HTMLElement } | null>(null);
  const [menuBusy, setMenuBusy] = useState(false);
  const menuAnchor = useRef<HTMLElement | null>(null);
  const closeMenu = useCallback(() => setMoreMenu(null), []);
  const [page, setPage] = useState<Record<DocType, number>>({ quotation: 1, pi: 1 });
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [remindingId, setRemindingId] = useState<number | null>(null);
  const [reasonFor, setReasonFor] = useState<PIRow | null>(null);

  const [sigSendFor, setSigSendFor] = useState<Pick<ComponentProps<typeof SendForSignature>, 'target' | 'deal'> | null>(null);
  const [sigByRow, setSigByRow] = useState<Record<string, SigStatusRow>>({});
  const [sigLoaded, setSigLoaded] = useState(false);
  const [sentPis, setSentPis] = useState<number[] | 'error' | null>(null);
  const [trackerFor, setTrackerFor] = useState<{ sigId: number; code: string } | null>(null);

  const [createQtOpen, setCreateQtOpen]     = useState(false);
  const [createPiOpen, setCreatePiOpen]     = useState(false);
  const [editQtId, setEditQtId]             = useState<number | null>(null);
  const [editPiId, setEditPiId]             = useState<number | null>(null);
  const [piSource, setPiSource]             = useState<QpiQuotation | null>(null);

  const initialOpp: QpiInitialOpp | undefined = useMemo(() => {
    if (!leadId) return undefined;
    const custRow = (header.customerRow ?? null) as Record<string, unknown> | null;
    const consRow = (header.consigneeRow ?? null) as Record<string, unknown> | null;
    return {
      oppId:           leadId,
      oppCode:         header.oppId,
      oppDate:         header.oppDate,
      customerLabel:   (custRow?.company_name as string | undefined) ?? header.customer,
      customerCode:    (custRow?.customer_code as string | undefined) ?? header.customerCode,
      customerId:      header.customerId ?? null,
      consigneeLabel:  (consRow?.company_name as string | undefined) ?? undefined,
      consigneeCode:   (consRow?.consignee_code as string | undefined) ?? undefined,
      consigneeId:     header.consigneeId ?? null,
    };
  }, [leadId, header.oppId, header.oppDate, header.customer, header.customerCode, header.customerRow, header.customerId, header.consigneeRow, header.consigneeId]);

  const fetchAll = useCallback(async (silent = false) => {
    if (!leadId) return;
    if (!silent) setLoading(true);
    const [qRes, pRes] = await Promise.allSettled([
      api.get<{ status: boolean; data: QuotationRow[] }>('/sales/quotations', { params: { opp_id: leadId, per_page: 200 } }),
      api.get<{ status: boolean; data: PIRow[] }>('/sales/proforma-invoices', { params: { opp_id: leadId, per_page: 200 } }),
    ]);
    if (qRes.status === 'fulfilled') setQuotations(qRes.value.data.data ?? []);
    else toast.error('Load failed', 'Could not load quotations for this opportunity.');
    if (pRes.status === 'fulfilled') setPis(pRes.value.data.data ?? []);
    else toast.error('Load failed', 'Could not load proforma invoices for this opportunity.');
    if (!silent) setLoading(false);
  }, [leadId, toast]);

  useEffect(() => { void fetchAll(false); }, [fetchAll]);
  useEffect(() => { prewarmQpiMasters(); }, []);

  const fetchSignatures = useCallback(async (sync = false) => {
    if (!leadId) return;
    try {
      const r = await api.get<{ status: boolean; data: any[] }>('/clm/signature-requests', {
        params: sync ? { lead_id: leadId, document_type: docTypeParam(docType), sync: 1 } : { lead_id: leadId, sync: 0 },
      });
      const all = Array.isArray(r.data?.data) ? r.data.data : [];
      const rows = all.filter((row: any) => row.document_type === docTypeParam(docType));
      if (!sync || docType === 'pi') {
        setSentPis(all
          .filter((row: any) => row.document_type === 'proforma_invoice' && ['inprogress', 'completed'].includes(String(row.status ?? '').toLowerCase()))
          .map((row: any) => Number(row.trade_doc_id ?? row.trade_doc_ids?.[0])));
      }
      const map: Record<string, SigStatusRow> = {};
      rows.forEach((row: any) => {
        const did = row.trade_doc_id ?? (Array.isArray(row.trade_doc_ids) ? row.trade_doc_ids[0] : null);
        if (did == null) return;
        const key = `${docType}:${did}`;
        if (!map[key] || row.id > map[key].id) {
          map[key] = { id: row.id, status: String(row.status ?? '').toLowerCase(), docId: Number(did) };
        }
      });
      setSigByRow(map);
    } catch { setSentPis(p => p ?? 'error'); }
    finally { setSigLoaded(true); }
  }, [leadId, docType]);

  useEffect(() => {
    if (!leadId) return;
    setSigLoaded(false);
    setSigByRow({});
    void fetchSignatures(false).then(() => fetchSignatures(true));
    const t = setInterval(() => void fetchSignatures(true), 20000);
    return () => clearInterval(t);
  }, [leadId, docType, fetchSignatures]);

  const onRemindSig = async (sigId: number) => {
    if (remindingId !== null) return;
    setRemindingId(sigId);
    await remindSigner(sigId);
    setRemindingId(null);
  };

  useEffect(() => {
    if (quotations.length > 0 || pis.length > 0) onPiChange?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotations.length, pis.length]);

  const onPdf = async (mode: 'view' | 'download', kind: DocType, id: number, code: string | null, signature: boolean) => {
    const sig = sigByRow[`${kind}:${id}`];
    if (signature && kind === 'pi' && (!sig?.id || sig.status !== 'completed')) {
      toast.warning('Not signed yet', 'The signed PDF is available only after the document has been signed via Zoho.');
      return;
    }
    setActingId(id);
    try {
      const blob = signature && sig?.id ? await fetchSignedPdf(sig.id, mode) : await fetchSalesPdf(kind, id, signature);
      if (mode === 'view') openPdf(blob);
      else saveBlob(blob, `${signFileStem(code ?? `${kind}-${id}`)}${signature ? '_signed' : ''}.pdf`);
    } catch {
      if (mode === 'view') toast.error('Preview failed', 'Could not open the PDF preview.');
      else toast.error('Download failed', 'Could not download the PDF.');
    } finally {
      setActingId(null);
    }
  };

  const onDownloadCertificate = async (id: number, code: string | null) => {
    const sig = sigByRow[`pi:${id}`];
    if (!sig || sig.status !== 'completed') return;
    try {
      const res = await api.get(`/clm/signature-requests/${sig.id}/certificate`, { responseType: 'blob' });
      saveBlob(asPdf(res.data), `${signFileStem(code ?? `pi-${id}`)}_certificate.pdf`);
    } catch {
      toast.error('Download failed', 'The signing certificate is not available yet. Try again in a minute.');
    }
  };

  const openConvert = (q: QuotationRow) => {
    if (!q.id) return;
    if (loading) { toast.info('Please wait', 'Still loading this opportunity’s latest status…'); return; }
    if (livePi) {
      setConvertBlocked({ fromQt: q.code ?? '', pi: livePi });
      return;
    }
    setConvertTarget(q);
    setConvertPreviewCode(null);
    api.get('/sales/proforma-invoices/preview-code')
      .then(({ data }) => setConvertPreviewCode(data?.data?.code ?? null))
      .catch(() => setConvertPreviewCode(null));
  };

  const confirmConvert = async () => {
    const q = convertTarget;
    if (!q || !q.id) return;
    setConverting(true);
    try {
      const { data } = await api.post<{ status: boolean; data?: { code?: string } }>(
        `/sales/proforma-invoices/from-quotation/${q.id}`,
      );
      const code = data?.data?.code ?? 'PI';
      await fetchAll(true);
      setDocType('pi');
      toast.success('Converted to PI', `New proforma invoice ${code} created from ${q.code ?? 'this quotation'}.`);
      onPiChange?.();
      void reloadLead?.();
      setConvertTarget(null);
    } catch (e: any) {
      toast.error('Conversion blocked', e?.response?.data?.message ?? 'Could not convert this quotation to a PI.');
      await fetchAll(true);
      setConvertTarget(null);
    } finally {
      setConverting(false);
    }
  };

  const openMail = (kind: DocType, r: DocRow) => setMailFor({
    kind, id: r.id, code: r.code ?? 'Document', label: r.code ?? (kind === 'pi' ? 'PI' : 'Quotation'),
    customer: r.customer?.company_name || header.customer, customerCode: r.customer?.customer_code || undefined,
  });
  const sendMail = async (to?: string) => {
    if (!mailFor) return;
    await onEmail(mailFor.kind, mailFor.id, mailFor.code, to);
    setMailFor(null);
  };
  const onEmail = (kind: DocType, id: number, code: string, to?: string) => email.send(kind, id, {
    body: to ? { to, contact_email: to } : {},
    success: data => `${code} was emailed to ${to ?? data?.to ?? 'the customer'}.`,
    failText: 'Could not send the email — check the customer contact details.',
  });

  const onCreate = (kind: DocType) => {
    if (!leadId) {
      toast.warning('Open from worksheet', 'Re-enter this stage from the Lead Worksheet to attach a quotation.');
      return;
    }
    if (kind === 'quotation') { setEditQtId(null); setCreateQtOpen(true); }
    else                      { setPiSource(null); setEditPiId(null); setCreatePiOpen(true); }
  };

  const onEdit = (kind: DocType, id: number) => {
    if (!sigLoaded) {
      toast.info('Checking signature status', 'One moment — confirming whether this document has already been sent for signature.');
      return;
    }

    if (kind === 'quotation') {
      const q = quotations.find(x => x.id === id);
      if (q && isTerminalQuote(q.status)) {
        const cancelled = String(q.status).toLowerCase().includes('cancel');
        toast.warning(
          cancelled ? 'Quotation cancelled' : 'Quotation converted to PI',
          cancelled
            ? 'This quotation is cancelled and can no longer be edited.'
            : 'This quotation has been converted to a Proforma Invoice and can no longer be edited. Edit the PI instead.',
        );
        return;
      }
    }
    const st = sigByRow[`${kind}:${id}`]?.status;
    if (st === 'completed' || (kind === 'pi' && st === 'inprogress')) {
      toast.warning(
        kind === 'pi' ? (st === 'inprogress' ? 'PI sent for signature' : 'PI already signed') : 'Quotation already signed',
        kind === 'pi' && st === 'inprogress'
          ? 'This PI has been sent for signature and can no longer be edited until signing is resolved.'
          : `This ${kind === 'pi' ? 'PI' : 'quotation'} has already been signed and can no longer be edited. Duplicate it to make changes.`,
      );
      return;
    }
    if (kind === 'quotation') { setEditQtId(id); setCreateQtOpen(true); }
    else                      { setEditPiId(id); setPiSource(null); setCreatePiOpen(true); }
  };

  const advance = async (): Promise<boolean> => {
    try {
      await api.put(`/sales/leads/${leadId}`, { lead_stage_id: 6 });
      void reloadLead?.();
      return true;
    } catch (e: any) {
      toast.error('Could not advance', e?.response?.data?.message ?? 'Network or server error — please try again.');
      return false;
    }
  };

  const onSaveAndNext = async () => {
    if (readOnly) {
      if ((header.leadStageId ?? 1) > 5) onNext();
      else toast.warning('View only', 'This opportunity cannot be changed or moved to the next stage.');
      return;
    }
    if (!leadId) {
      toast.warning('Open from worksheet', 'Re-enter this stage from the Lead Worksheet to save your progress.');
      return;
    }
    if (!livePi) {
      toast.warning('Create a PI first', 'Moving to Victory (Stage 6) needs a Proforma Invoice on this opportunity — a quotation alone isn’t enough.');
      return;
    }
    if (header.leadStageId !== 6) {
      setWonPi(livePi);
      return;
    }
    setAdvancing(true);
    const ok = await advance();
    setAdvancing(false);
    if (ok) onNext();
  };

  const livePi = useMemo(() => pis.find(p => (p.status ?? '').toLowerCase() !== 'cancelled') ?? null, [pis]);
  const nextBlocked = readOnly || !leadId || (header.leadStageId ?? 1) >= 6 ? ''
    : loading || sentPis === null ? 'Checking the PI signing status…'
    : !livePi ? 'Create a Proforma Invoice and send it for signature to continue'
    : sentPis !== 'error' && !sentPis.includes(livePi.id) ? `Send ${livePi.code ?? 'the Proforma Invoice'} for signature to continue`
    : '';
  const anyActing = actingId !== null;
  const tableBusy = loading || !sigLoaded;

  const onSync = async (pi: PIRow) => {
    if (syncingId !== null) return;
    if (pi.can_modify === false) { toast.warning('View-only', 'You don’t have permission to modify this proforma invoice.'); return; }
    setSyncingId(pi.id);
    try {
      const { data } = await api.post(`/sales/proforma-invoices/${pi.id}/sync`);
      toast.success('PI synced', data?.message ?? `${pi.code ?? 'The PI'} synced to Zoho Books.`);
      await fetchAll(true);
    } catch (e: any) {
      toast.error('Zoho sync failed', e?.response?.data?.message ?? 'Could not sync to Zoho Books.');
    } finally {
      setSyncingId(null);
    }
  };

  const createOff = (kind: DocType): string => {
    if (anyActing) return 'Please wait — an action is in progress…';
    if (loading) return 'Checking the latest quotation / PI status…';
    if (viewOnly) return viewOnly;
    if (locked) return 'Locked — the Proforma Invoice has been signed';
    if (livePi) return `${livePi.code ?? 'A Proforma Invoice'} already created — ${kind === 'quotation' ? 'no new quotation after the PI' : 'one PI per opportunity'}`;
    if (kind === 'quotation') return '';
    if (piDocGate === 'checking') return 'Checking the customer’s Standard Documents…';
    if (piDocGate === 'error') return 'Couldn’t check the customer’s Standard Documents — open Customer Details on the left to retry';
    if (piDocGate === 'incomplete') return 'Upload all the customer’s Standard Documents (KYC, Due Diligence & Licences) before creating a PI';
    return '';
  };

  const onCreateClick = (kind: DocType) => {
    if (anyActing) { toast.info('Please wait', 'An action is already in progress.'); return; }
    if (loading) { toast.info('Please wait', 'Still loading this opportunity’s latest status…'); return; }
    if (viewOnly) { toast.warning('Not available', `${viewOnly}.`); return; }
    if (locked) { toast.warning('Deal locked', 'The Proforma Invoice is signed — this opportunity is read-only.'); return; }
    if (livePi) {
      if (kind === 'quotation') toast.warning('PI already created', 'A Proforma Invoice already exists for this opportunity — you cannot create a new quotation against it.');
      else toast.warning('Only one PI per opportunity', 'A single lead can have only one Proforma Invoice.');
      return;
    }
    if (kind === 'pi') {
      if (piDocGate === 'checking') { toast.info('Please wait', 'Still checking the customer’s Standard Documents…'); return; }
      if (piDocGate === 'error') { toast.warning('Customer documents unknown', 'We couldn’t load the customer’s Standard Documents, so a PI can’t be started. Open Customer Details in the CLM panel on the left to retry.'); return; }
      if (piDocGate === 'incomplete') { toast.warning('Standard documents pending', 'Upload all Standard Documents (KYC, Due Diligence & Licences) for the customer to 100% before creating a PI. The consignee’s documents are checked once you pick it inside the form.'); return; }
    }
    onCreate(kind);
  };

  const createButton = (kind: DocType) => {
    const off = createOff(kind);
    return (
      <MasterHeaderButton className="cfh-bb" aria-disabled={!!off || undefined} title={off || undefined} onClick={() => onCreateClick(kind)}>
        <span>{loading ? <i className="mk-spin" aria-hidden="true" /> : kind === 'quotation' ? QUOTE_ICON() : PI_ICON()}</span><span>{kind === 'quotation' ? 'Create Quotation' : 'Create PI'}</span>
      </MasterHeaderButton>
    );
  };

  const openMenu = (kind: DocType, id: number, anchor: HTMLElement) => {
    setMoreMenu(prev => (prev && prev.id === id && prev.kind === kind ? null : { kind, id, anchor }));
  };

  const mailAction = (kind: DocType, r: DocRow) => {
    const wait = cooldownLeft(kind, r.id);
    return (
      <MkAction soft icon={MAIL_ICON} label={viewOnly || (wait > 0 ? `Please wait ${wait}s (max 3 per minute)` : `Send ${kind === 'pi' ? 'PI' : 'Quotation'} via Email`)}
        locked={!!viewOnly || wait > 0} busy={isEmailing(kind, r.id) || (mailFor?.kind === kind && mailFor.id === r.id)} disabled={anyActing || mailFor !== null} onClick={() => explain(viewOnly, () => openMail(kind, r))} />
    );
  };
  const moreAction = (kind: DocType, r: DocRow) => (
    <span className="so-s5-more" onClickCapture={e => { menuAnchor.current = e.currentTarget; }}>
      <MkAction soft icon={MORE_ICON} label={kind === 'pi' ? 'More Actions' : 'More Options'} disabled={anyActing} onClick={() => { if (menuAnchor.current) openMenu(kind, r.id, menuAnchor.current); }} />
    </span>
  );

  const explain = (reason: string, run: () => void) => (reason ? toast.warning('Not available', `${reason}.`) : run());

  const quotationActions = (q: QuotationRow) => {
    const terminal = isTerminalQuote(q.status);
    const cancelled = (q.status ?? '').toLowerCase() === 'cancelled';
    const child = pis.find(p => p.source_quotation_id === q.id);
    const signed = sigByRow[`quotation:${q.id}`]?.status === 'completed';
    const convertOff = viewOnly ? viewOnly : cancelled ? 'Quotation cancelled' : terminal ? `Converted to ${child?.code ?? 'PI'}` : livePi ? `${header.oppId} already has ${livePi.code ?? 'a PI'} — only one PI per opportunity` : '';
    const editOff = viewOnly ? viewOnly : cancelled ? 'Quotation cancelled — editing locked' : terminal ? 'Quotation converted to PI — editing locked'
      : livePi ? 'A Proforma Invoice already exists — quotations are locked' : signed ? 'Quotation signed — editing locked' : '';
    return (
      <MkActions>
        <MkAction soft icon={SWAP(null)} label={convertOff || 'Convert to PI'} disabled={anyActing} locked={!!convertOff} onClick={() => explain(convertOff, () => openConvert(q))} />
        <MkAction soft={!!editOff} icon={MasterIcon.editAlt(null)} label={editOff || 'Edit Quotation'} disabled={anyActing} locked={!!editOff} onClick={() => explain(editOff, () => onEdit('quotation', q.id))} />
        {mailAction('quotation', q)}
        {moreAction('quotation', q)}
      </MkActions>
    );
  };

  const sendForSignature = (r: PIRow) => {
    const sig = sigByRow[`pi:${r.id}`];
    const party = (p: DocRow['customer'] | DocRow['consignee'], code?: string | null) => p && { id: p.id, name: p.company_name, code };
    setSigSendFor({
      target: {
        leadId: leadId ?? null,
        party: 'buyer',
        doc: piDoc({ pi_id: r.id, pi_code: r.code ?? `#${r.id}`, generated_at: r.created_at, signature_request: sig && sig.status !== 'expired' ? sig : null }),
        customer: party(r.customer, r.customer?.customer_code),
        consignee: party(r.consignee, r.consignee?.consignee_code),
      },
      deal: { shipment: r.shipment_code, shipmentDate: r.shipment_date && formatDmy(r.shipment_date), opportunity: header.oppId, opportunityDate: header.oppDate },
    });
  };

  const piActions = (r: PIRow) => {
    const sig = sigByRow[`pi:${r.id}`];
    const st = sig?.status;
    const resend = st === 'declined' || st === 'recalled' || st === 'expired';
    const editOff = viewOnly ? viewOnly : st === 'completed' ? 'PI signed — editing locked' : st === 'inprogress' ? 'PI sent for signature — editing locked' : '';
    return (
      <MkActions>
        {st === 'inprogress'
          ? <MkAction icon={BELL_ICON} label={viewOnly || 'Send Reminder'} busy={remindingId === sig?.id} disabled={anyActing} locked={readOnly} onClick={() => explain(viewOnly, () => void onRemindSig(sig!.id))} />
          : st !== 'completed' && <MkAction icon={resend ? RESEND_ICON : MasterIcon.send(null)} label={viewOnly || (resend ? 'Resend for Signature' : 'Send for Signature')} disabled={anyActing} locked={readOnly} onClick={() => explain(viewOnly, () => sendForSignature(r))} />}
        {st === 'declined' && <MkAction soft icon={REASON_ICON} label="View Declined Reason" disabled={anyActing} onClick={() => setReasonFor(r)} />}
        <MkAction soft={!!editOff} icon={MasterIcon.editAlt(null)} label={editOff || 'Edit PI'} disabled={anyActing} locked={!!editOff} onClick={() => explain(editOff, () => onEdit('pi', r.id))} />
        {mailAction('pi', r)}
        <MkAction soft icon={MasterIcon.eyeWide(null)} label="View Draft" busy={actingId === r.id} disabled={anyActing} onClick={() => void onPdf('view', 'pi', r.id, null, false)} />
        <MkAction soft icon={MasterIcon.clock(null)} label={sig ? 'Document Tracking Timeline' : 'No timeline yet — send the PI for signature first'} disabled={anyActing} locked={!sig}
          onClick={() => explain(sig ? '' : 'No timeline yet — send the PI for signature first', () => setTrackerFor({ sigId: sig!.id, code: r.code ?? `PI #${r.id}` }))} />
        {moreAction('pi', r)}
      </MkActions>
    );
  };

  const columnsFor = <R extends DocRow>(start: number) => ({
    sr: { key: 'sr', label: 'Sr. No', width: 66, render: (_, i) => <MkSr n={start + i + 1} /> } as MasterColumn<R>,
    opp: { key: 'opp', label: 'Opportunity ID', width: 122, render: () => <MkCode code={header.oppId} date={header.oppDate} /> } as MasterColumn<R>,
    customer: { key: 'customer', label: 'Customer', width: 250, grow: true, align: 'left', render: r => partyCell(r.customer?.company_name, r.customer?.customer_code, r.customer?.primary_address, MasterIcon.user(null)) } as MasterColumn<R>,
    consignee: { key: 'consignee', label: 'Consignee', width: 250, grow: true, align: 'left', render: r => partyCell(r.consignee?.company_name, r.consignee?.consignee_code, r.consignee?.primary_address, MasterIcon.home(null)) } as MasterColumn<R>,
    currency: { key: 'currency', label: 'Currency', width: 152, render: r => <CurrencyCell raw={r.currency} /> } as MasterColumn<R>,
    creator: { key: 'creator', label: 'Created By', width: 180, align: 'left', render: r => creatorCell(r) } as MasterColumn<R>,
  });

  const quotationColumns = (start: number): MasterColumn<QuotationRow>[] => {
    const c = columnsFor<QuotationRow>(start);
    return [
      c.sr,
      { key: 'no', label: 'Quotation No.', width: 146, render: r => <MkCode code={r.code ?? `#${r.id}`} date={fmtDate(r.created_at)} /> },
      c.opp, c.customer, c.consignee, c.currency, c.creator,
      { key: 'action', label: 'Action', width: 208, render: quotationActions },
    ];
  };

  const piColumns = (start: number): MasterColumn<PIRow>[] => {
    const c = columnsFor<PIRow>(start);
    return [
      c.sr,
      { key: 'no', label: 'PI Number', width: 146, render: r => <MkCode code={r.code ?? `#${r.id}`} date={fmtDate(r.created_at)} /> },
      { key: 'shipment', label: 'Shipment ID', width: 124, render: r => (r.shipment_code ? <MkCode code={r.shipment_code} date={r.shipment_date ? fmtDate(r.shipment_date) : undefined} /> : <MkDash />) },
      c.opp,
      { key: 'source', label: <span className="so-s5-th">Converted From<small>Quotation ID</small></span>, width: 146, render: r => {
        const source = quotations.find(q => q.id === r.source_quotation_id);
        const code = source?.code ?? r.source_quotation?.code;
        return r.source_quotation_id == null ? <MkDash /> : <MkCode code={code ?? `#${r.source_quotation_id}`} date={source ? fmtDate(source.created_at) : undefined} />;
      } },
      c.customer, c.consignee,
      { key: 'relation', label: 'Party Relation', width: 164, render: r => (!r.consignee ? <MkDash /> : isSameParty(r.consignee, r.customer?.id)
        ? <MkStack><MkPill dot tone="green">Same Party</MkPill><MkLine>Customer = Consignee</MkLine></MkStack>
        : <MkStack><MkPill dot tone="cyan">Different Parties</MkPill><MkLine>Customer ≠ Consignee</MkLine></MkStack>) },
      c.currency, c.creator,
      { key: 'zoho', label: 'Zohobook Status', width: 134, render: r => (r.zoho_status === 'Sync'
        ? <MkPill dot tone="green">Synced</MkPill>
        : <MkStack><MkPill dot tone="amber">Pending</MkPill><span className="so-s5-sync"><MkAction showLabel icon={SYNC_ICON} label="Sync" busy={syncingId === r.id} disabled={anyActing || syncingId !== null} locked={readOnly} onClick={() => explain(viewOnly, () => void onSync(r))} /></span></MkStack>) },
      { key: 'signing', label: 'PI Signing Status', width: 142, render: r => {
        const st = sigByRow[`pi:${r.id}`]?.status;
        return <MkPill dot tone={sigTone(st)} title={st && !SIG_TONE[st] ? `Signature request state reported by Zoho: ${st}` : undefined}>{sigLabel(st)}</MkPill>;
      } },
      { key: 'action', label: 'Action', width: 352, render: piActions },
    ];
  };

  const isQuotation = docType === 'quotation';
  const total = isQuotation ? quotations.length : pis.length;
  const pageNo = Math.min(page[docType], Math.max(1, Math.ceil(total / PER_PAGE)));
  const start = (pageNo - 1) * PER_PAGE;
  const menuRow = moreMenu ? (moreMenu.kind === 'quotation' ? quotations : pis).find(x => x.id === moreMenu.id) : undefined;

  return (
    <>
      {menuBusy && createPortal(
        <div className="s5-pagelock" role="status" aria-live="polite" aria-label="Opening document">
          <div className="s5-pagelock-card">
            <span className="s5-pagelock-spin" />
            <span>Opening document…</span>
          </div>
        </div>,
        document.body,
      )}

      <div className="so-stage-scroll">
        <MasterPopupCard icon={SWAP(14)} title="Quotation to PI Summary" count={loading ? undefined : quotations.length + pis.length || undefined}
          sub="Quotations shared with the customer and their proforma invoices"
          actions={<>{createButton('quotation')}{createButton('pi')}</>}>
          <div className="so-tabs-row">
            <MasterTabs<DocType> ariaLabel="Quotations and proforma invoices" value={docType} onChange={setDocType} tabs={[
              { key: 'quotation', label: 'Quotations List', icon: QUOTE_ICON(), count: loading ? null : quotations.length, disabled: anyActing },
              { key: 'pi', label: 'Proforma Invoice', icon: PI_ICON(), count: loading ? null : pis.length, disabled: anyActing },
            ]} />
          </div>
          {tableBusy ? (
            <MasterPopupTableBox>{isQuotation ? <LeadTableSkeleton columns={quotationColumns(0)} rows={3} /> : <LeadTableSkeleton key="pi" columns={piColumns(0)} rows={3} />}</MasterPopupTableBox>
          ) : total === 0 ? (
            isQuotation
              ? <MasterPopupEmpty className="so-blank" icon={QUOTE_ICON(20)} title="No quotations yet">Use <strong>Create Quotation</strong> to prepare one for {header.oppId} — it will be listed here.</MasterPopupEmpty>
              : <MasterPopupEmpty className="so-blank" icon={PI_ICON(20)} title="No proforma invoices yet">Use <strong>Create PI</strong> to prepare one for {header.oppId} — it will be listed here.</MasterPopupEmpty>
          ) : (
            <>
              <MasterPopupTableBox>
                {isQuotation
                  ? <MasterTable key="quotation" columns={quotationColumns(start)} rows={quotations.slice(start, start + PER_PAGE)} rowKey={r => r.id} empty="No quotations" />
                  : <MasterTable key="pi" columns={piColumns(start)} rows={pis.slice(start, start + PER_PAGE)} rowKey={r => r.id} empty="No proforma invoices" />}
              </MasterPopupTableBox>
              <TableFooter plain hideNavWhenSinglePage total={total} page={pageNo} pageSize={PER_PAGE} onPage={p => setPage(prev => ({ ...prev, [docType]: p }))}
                unit={isQuotation ? (total === 1 ? 'quotation' : 'quotations') : (total === 1 ? 'proforma invoice' : 'proforma invoices')} />
            </>
          )}
        </MasterPopupCard>
      </div>

      {footAction && createPortal(
        <MasterHeaderButton busy={advancing} disabled={!!nextBlocked} title={nextBlocked || undefined} onClick={() => void onSaveAndNext()}>
          {advancing && <span className="mk-spin" aria-hidden="true" />}{advancing ? 'Advancing…' : <>Save &amp; Next{MasterIcon.chevronRight(13, 2.6)}</>}
        </MasterHeaderButton>,
        footAction,
      )}

      {moreMenu && menuRow && (
        <MoreActionsMenu
          anchorEl={moreMenu.anchor}
          kind={moreMenu.kind}
          code={menuRow.code ?? `#${menuRow.id}`}
          signed={sigByRow[`${moreMenu.kind}:${moreMenu.id}`]?.status === 'completed'}
          onClose={closeMenu}
          onPick={async (action, signature) => {
            const { id, kind } = moreMenu;
            const code = menuRow.code;
            setMenuBusy(true);
            setMoreMenu(null);
            try {
              if (action === 'certificate') await onDownloadCertificate(id, code);
              else await onPdf(action, kind, id, code, signature);
            } finally {
              setMenuBusy(false);
            }
          }}
        />
      )}

      {reasonFor && (
        <VaultDeclineReason name="Proforma Invoice" code={reasonFor.code} sigId={sigByRow[`pi:${reasonFor.id}`]?.id ?? null} optional={false} agreement={false} context={header.oppId}
          onClose={() => setReasonFor(null)}
          onView={() => { const r = reasonFor; setReasonFor(null); void onPdf('view', 'pi', r.id, null, false); }}
          onResend={readOnly ? undefined : () => { const r = reasonFor; setReasonFor(null); sendForSignature(r); }} />
      )}


      {createQtOpen && (
        <CreateQuotationModal
          editId={editQtId}
          initialOpp={editQtId == null ? initialOpp : undefined}
          leadConsigneeId={header.consigneeId ?? null}
          onClose={() => { setCreateQtOpen(false); setEditQtId(null); }}
          onSubmit={() => {
            setCreateQtOpen(false); setEditQtId(null);
            void fetchAll(true);
            onPiChange?.();
            void reloadLead?.();
          }}
        />
      )}
      {createPiOpen && (
        <CreatePIModal
          editId={editPiId}
          source={piSource}
          initialOpp={editPiId == null && !piSource ? initialOpp : undefined}
          leadConsigneeId={header.consigneeId ?? null}
          onClose={() => { setCreatePiOpen(false); setEditPiId(null); setPiSource(null); }}
          onSubmit={() => {
            setCreatePiOpen(false);
            setEditPiId(null);
            setPiSource(null);
            void fetchAll(true);
            onPiChange?.();
            void reloadLead?.();
          }}
        />
      )}

      {trackerFor && (
        <SigningTrackerModal
          sigId={trackerFor.sigId}
          code={trackerFor.code}
          onClose={() => setTrackerFor(null)}
        />
      )}

      {mailFor && (
        <Suspense fallback={null}>
          <QpiMailPicker target={mailFor} busy={isEmailing(mailFor.kind, mailFor.id)} onClose={() => setMailFor(null)} onSend={sendMail} />
        </Suspense>
      )}

      {sigSendFor && (
        <Suspense fallback={null}>
          <SendForSignature
            vault="Customer"
            pickContact
            {...sigSendFor}
            onClose={() => setSigSendFor(null)}
            onSent={() => {
              setSigSendFor(null);
              void fetchSignatures(false).then(() => fetchSignatures(true));
            }}
          />
        </Suspense>
      )}

      {convertTarget && <ConvertPopup quotation={convertTarget} newCode={convertPreviewCode} oppId={header.oppId} oppDate={header.oppDate} busy={converting} onClose={() => setConvertTarget(null)} onConfirm={() => void confirmConvert()} />}

      {convertBlocked && (
        <ConvertBlockedPopup
          quotationCode={convertBlocked.fromQt}
          pi={convertBlocked.pi}
          sourceCode={quotations.find(q => q.id === convertBlocked.pi.source_quotation_id)?.code ?? undefined}
          onClose={() => setConvertBlocked(null)}
          onView={() => { setConvertBlocked(null); setDocType('pi'); }}
        />
      )}

      {wonPi && (
        <DealWonPopup
          header={header}
          pi={wonPi}
          onClose={() => setWonPi(null)}
          onConfirm={advance}
          onFinish={createShipment => {
            if (createShipment) try { sessionStorage.setItem('cbc_open_shipment', String(leadId)); } catch {  }
            setWonPi(null);
            onNext();
          }}
        />
      )}
    </>
  );
}

type MenuAction = 'download' | 'view' | 'certificate';

function MoreActionsMenu({ anchorEl, kind, code, signed, onClose, onPick }: {
  anchorEl: HTMLElement;
  kind: DocType;
  code: string;
  signed: boolean;
  onClose: () => void;
  onPick: (action: MenuAction, signature: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);

  useLayoutEffect(() => {
    const a = anchorEl.getBoundingClientRect();
    const h = ref.current?.offsetHeight ?? 0;
    const below = a.bottom + 8;
    setAt({
      top: below + h <= window.innerHeight - 8 ? below : Math.max(8, a.top - h - 8),
      right: Math.max(8, document.documentElement.clientWidth - a.right),
    });
  }, [anchorEl]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !anchorEl.contains(t)) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onScroll = (e: Event) => { if (!(e.target instanceof Node && ref.current?.contains(e.target))) onClose(); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [anchorEl, onClose]);

  const item = (icon: ReactNode, name: string, note: string, action: MenuAction, signature: boolean, off = false) => (
    <button type="button" role="menuitem" disabled={off} className={`mk-pick__opt${off ? ' is-off' : ''} so-slw-export-item`} onClick={() => onPick(action, signature)}>
      <span className={`so-slw-export-tile${signature ? ' is-qualified' : ''}`}>{icon}</span>
      <span className="so-slw-export-text"><b className="so-slw-export-name">{name}</b><small className="so-slw-export-note">{off ? 'Available once signed' : note}</small></span>
    </button>
  );
  const eye = MasterIcon.eyeWide(15, 2.2);
  const download = MasterIcon.download(15, 2.2);

  return createPortal(
    <div ref={ref} role="menu" aria-label="More actions" className="mk-pick__menu is-flat so-slw-export-menu so-s5-menu" style={at ?? { top: 0, right: 0, visibility: 'hidden' }}>
      <div className="so-slw-export-head">
        {QUOTE_ICON(15)}
        <div>
          <div className="so-slw-export-title">{kind === 'quotation' ? 'Quotation Document' : 'Proforma Invoice'}</div>
          <div className="so-slw-export-note">{code}</div>
        </div>
      </div>
      {kind === 'quotation' ? (
        <>
          {item(eye, 'View Quotation', 'Preview the document', 'view', false)}
          {item(download, 'Download Quotation', 'Save as PDF', 'download', false)}
        </>
      ) : (
        <>
          {item(eye, 'View With Signature', 'Signed & stamped copy', 'view', true, !signed)}
          {item(eye, 'View Without Signature', 'Unsigned copy', 'view', false)}
          <i className="so-s5-sep" />
          {item(download, 'Download With Signature', 'PDF · signed & stamped', 'download', true, !signed)}
          {item(download, 'Download Without Signature', 'PDF · unsigned', 'download', false)}
          <i className="so-s5-sep" />
          {item(CERT_ICON, 'Download Certificate', 'Certificate of completion', 'certificate', true, !signed)}
          {item(download, 'Download Signed PI', 'e-signed copy with audit trail', 'download', true, !signed)}
        </>
      )}
    </div>,
    document.body,
  );
}

function ConvertPopup({ quotation, newCode, oppId, oppDate, busy, onClose, onConfirm }: {
  quotation: QuotationRow; newCode: string | null; oppId: string; oppDate?: string; busy: boolean; onClose: () => void; onConfirm: () => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const [items, setItems] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api.get<{ data?: { items?: unknown[] } }>(`/sales/quotations/${quotation.id}`)
      .then(({ data }) => { if (live) setItems(data.data?.items?.length ?? null); })
      .catch(() => { if (live) setItems(null); });
    return () => { live = false; };
  }, [quotation.id]);

  const code = quotation.code ?? `#${quotation.id}`;
  const pi = newCode ?? 'Auto-generated';
  const party = (name?: string | null, no?: string | null) => (name ? <MkTwoLine title={<MkClip text={name} max={30} />} sub={no ?? undefined} /> : '');
  return (
    <MasterPopup size="medium" formHeader width={900} busy={busy} onClose={onClose} icon={SWAP(22)} title={`Convert Quotation to PI · ${code}`}
      sub={`Create proforma invoice${newCode ? ` ${newCode}` : ''} — customer, products, pricing & terms carry over.`}
      footerStart={<MasterPopupNote icon={SWAP(13)}>Converts to <MkCodeChip>{pi}</MkCodeChip></MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} disabled={!agreed} onClick={onConfirm}>{!busy && SWAP(14)}{busy ? 'Converting…' : 'Convert to PI'}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={SWAP(13)} title="Conversion Summary" sub="Review the details before converting">
        <div className="so-s5-flow">
          <div className="so-s5-doc"><small>Quotation</small><b>{code}</b><span>{fmtDate(quotation.created_at)}</span></div>
          <span className="so-s5-arrow">{MasterIcon.chevronRight(16, 2.6)}</span>
          <div className="so-s5-doc is-pi"><small>Proforma Invoice</small><b>{pi}</b><span>Draft · {formatDmy(new Date())}</span></div>
        </div>
        <InfoGrid>
          <InfoItem label="Opportunity ID"><MkTwoLine title={oppId} sub={oppDate} /></InfoItem>
          <InfoItem label="Customer">{party(quotation.customer?.company_name, quotation.customer?.customer_code)}</InfoItem>
          <InfoItem label="Consignee">{party(quotation.consignee?.company_name, quotation.consignee?.consignee_code)}</InfoItem>
          <InfoItem label="Document Type"><MkTwoLine title={titleCase(quotation.doc_type)} sub={ccyCode(quotation.currency)} /></InfoItem>
          <InfoItem label="Products"><MkTwoLine title={items === undefined ? '…' : items ?? '—'} sub={items === 1 ? 'line item' : 'line items'} /></InfoItem>
          <InfoItem label="Grand Total"><MkTwoLine title={`${ccyCode(quotation.currency)} ${fmtNum(quotation.grand_total)}`} sub="carried to PI" /></InfoItem>
        </InfoGrid>
        <div className="so-s5-ok">
          <MasterCheck checked={agreed} disabled={busy} onChange={setAgreed}>
            <b>I confirm the conversion</b>
            <small>A proforma invoice will be created from {code} with the same customer, consignee, products, pricing and terms. The quotation can be converted only once.</small>
          </MasterCheck>
        </div>
      </MasterPopupCard>
    </MasterPopup>
  );
}

function ConvertBlockedPopup({ quotationCode, pi, sourceCode, onClose, onView }: { quotationCode: string; pi: PIRow; sourceCode?: string; onClose: () => void; onView: () => void }) {
  return (
    <MasterPopup size="medium" formHeader width={640} onClose={onClose} icon={MasterIcon.warning(22, 2)} title="Conversion Not Allowed" sub="Only one PI is permitted per lead"
      footer={<>
        <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
        <MasterPopupButton primary onClick={onView}>View Existing PI{MasterIcon.chevronRight(13, 2.6)}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={MasterIcon.file(13)} title="Existing Proforma Invoice" sub="A Proforma Invoice already exists for this lead">
        <InfoGrid>
          <InfoItem label="PI Number"><MkCode code={pi.code ?? `#${pi.id}`} /></InfoItem>
          <InfoItem label="Created On">{fmtDate(pi.created_at)}</InfoItem>
          <InfoItem label="From Quotation">{sourceCode ? <MkCode code={sourceCode} /> : ''}</InfoItem>
        </InfoGrid>
      </MasterPopupCard>
      <MasterPopupInfo icon={MasterIcon.info(13)} title="Note"><span className="mk-pop-info__i"><span>To create a new Proforma Invoice from <b>{quotationCode || 'this quotation'}</b>, edit the existing PI from the Proforma Invoice tab.</span></span></MasterPopupInfo>
    </MasterPopup>
  );
}

export const TROPHY = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 21h8" /><path d="M12 17v4" /><path d="M7 4h10v5a5 5 0 0 1-10 0V4z" /><path d="M17 5h3a2 2 0 0 1-2 4h-1" /><path d="M7 5H4a2 2 0 0 0 2 4h1" />
  </svg>
);
const BRIEFCASE = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
  </svg>
);
export const SHIP = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" />
  </svg>
);

const CONFETTI_COLORS = ['#22d3ee', '#0891b2', '#818cf8', '#a78bfa', '#f472b6', '#fb923c', '#fbbf24', '#34d399', '#2dd4bf', '#60a5fa', '#f87171', '#c084fc'];
const CONFETTI_COUNT = 130;
const CONFETTI_MS = 4600;
const confettiPiece = (i: number) => {
  const angle = ((i / CONFETTI_COUNT) * 360 + 22 * Math.random() - 11) * Math.PI / 180;
  const reach = 85 + 175 * Math.random();
  const dx = Math.cos(angle) * reach;
  const dy = Math.sin(angle) * reach;
  const kind = Math.random();
  const star = kind < 0.14;
  const dot = !star && kind < 0.55;
  const w = star ? 9 + Math.round(5 * Math.random()) : 5 + Math.round((dot ? 5 : 4) * Math.random());
  const style = {
    '--dx': `${Math.round(dx)}px`, '--dy': `${Math.round(dy)}px`,
    '--fx': `${Math.round(dx + 70 * Math.random() - 35)}px`, '--fy': `${Math.round(dy + 210 + 260 * Math.random())}px`,
    '--rot': `${Math.round(560 * Math.random() - 280)}deg`,
    '--c': CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    '--w': `${w}px`, '--h': `${star || dot ? w : w + 7 + Math.round(7 * Math.random())}px`,
    '--wait': `${(0.3 * Math.random()).toFixed(2)}s`, '--dur': `${(3 + 1.3 * Math.random()).toFixed(2)}s`,
  } as CSSProperties;
  return { className: star ? 'is-star' : dot ? 'is-dot' : undefined, style };
};

function WonBadge() {
  const ref = useRef<HTMLSpanElement>(null);
  const [origin, setOrigin] = useState<CSSProperties | null>(null);
  const pieces = useMemo(() => Array.from({ length: CONFETTI_COUNT }, (_, i) => confettiPiece(i)), []);

  useEffect(() => {
    const start = window.setTimeout(() => {
      const box = ref.current?.getBoundingClientRect();
      if (box) setOrigin({ '--ox': `${box.left + box.width / 2}px`, '--oy': `${box.top + box.height / 2}px` } as CSSProperties);
    }, 120);
    const stop = window.setTimeout(() => setOrigin(null), 120 + CONFETTI_MS);
    return () => { window.clearTimeout(start); window.clearTimeout(stop); };
  }, []);

  return (
    <span className="so-won-badge" ref={ref}>
      <i className="so-won-ring" /><i className="so-won-ring is-2" />
      <span className="so-won-ico">{TROPHY(30)}</span>
      {[1, 2, 3, 4].map(n => <i key={n} className={`so-won-spark is-${n}`} />)}
      {origin && createPortal(
        <div className="so-won-burst" style={origin} aria-hidden="true">
          <i className="so-won-flash" /><i className="so-won-wave" />
          {pieces.map((p, i) => <b key={i} {...p} />)}
        </div>, document.body)}
    </span>
  );
}

const SIG_TONE: Record<string, 'green' | 'amber' | 'crimson'> = { completed: 'green', inprogress: 'amber', declined: 'crimson' };
export const sigTone = (st?: string) => (st ? SIG_TONE[st] ?? 'grey' : 'red');
export const sigLabel = (st?: string) => (!st ? 'Pending' : st === 'completed' ? 'Signed' : st === 'inprogress' ? 'Sent' : titleCase(st));

export function DealWonPopup({ header, pi, onClose, onConfirm, onFinish }: {
  header: StageProps['header'];
  pi: PIRow;
  onClose: () => void;
  onConfirm: () => Promise<boolean>;
  onFinish: (createShipment: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [sig, setSig] = useState<string | null | undefined>(undefined);
  const [ownerRole, setOwnerRole] = useState('');

  useEffect(() => {
    if (!header.salespersonId) return;
    let live = true;
    api.get<{ data?: { salesperson_id: number; primary_role?: string | null; designation?: string | null }[] }>('/sales/leads/salesperson-summary')
      .then(({ data }) => {
        const mine = (data.data ?? []).find(p => p.salesperson_id === header.salespersonId);
        if (live) setOwnerRole(mine?.primary_role || mine?.designation || '');
      })
      .catch(() => {});
    return () => { live = false; };
  }, [header.salespersonId]);

  useEffect(() => {
    let live = true;
    api.get<{ data: { id: number; status: string | null; trade_doc_id?: number | null; trade_doc_ids?: number[] }[] }>('/clm/signature-requests', { params: { lead_id: header.leadId, document_type: 'proforma_invoice', sync: 0 } })
      .then(({ data }) => {
        const mine = (data.data ?? []).filter(r => Number(r.trade_doc_id ?? r.trade_doc_ids?.[0]) === pi.id).sort((a, b) => b.id - a.id)[0];
        if (live) setSig(String(mine?.status ?? '').toLowerCase());
      })
      .catch(() => { if (live) setSig(null); });
    return () => { live = false; };
  }, [header.leadId, pi.id]);

  const run = async () => {
    setBusy(true);
    const ok = await onConfirm();
    setBusy(false);
    if (ok) setDone(true);
  };
  const currency = ccyCode(pi.currency);
  const amount = currency === '—' || pi.grand_total == null ? fmtNum(pi.grand_total) : money2In(currency)(Number(pi.grand_total));
  const code = pi.code ?? `#${pi.id}`;
  const kind = (pi.doc_type ?? '').toLowerCase() === 'domestic' ? 'domestic' : 'international';
  const source = pi.source_quotation_id == null ? 'direct PI' : pi.source_quotation?.code ? `from ${pi.source_quotation.code}` : '';

  if (done) {
    return (
      <MasterPopup size="medium" formHeader width={540} onClose={() => onFinish(false)} icon={TROPHY(22)} title={`${header.oppId} marked as Deal Won`} sub={`Next: create the ${kind} shipment ID to hand the order over to logistics.`}
        footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>{pi.shipment_code ? `Shipment ${pi.shipment_code} is already linked to ${code}` : `Deal won on ${formatDmy(new Date())}`}</MasterPopupNote>}
        footer={pi.shipment_code
          ? <MasterPopupButton primary onClick={() => onFinish(false)}>{TROPHY(14)}Go to Victory Stage</MasterPopupButton>
          : <>
            <MasterPopupButton onClick={() => onFinish(false)}>Later</MasterPopupButton>
            <MasterPopupButton primary onClick={() => onFinish(true)}>{SHIP(14)}Create Shipment ID</MasterPopupButton>
          </>}>
        <div className="so-won-done">
          <WonBadge />
          <b>Congratulations — the deal is won!</b>
          <div className="so-won-chips"><em>{header.oppId}</em><em>{code}</em><em className="is-amt">{amount}</em></div>
          <small>{pi.shipment_code ? `Shipment ${pi.shipment_code} is already linked to this PI — open the Victory Stage to review the deal record.` : 'Create the shipment ID now, or later from the Victory Stage.'}</small>
        </div>
      </MasterPopup>
    );
  }

  return (
    <MasterPopup size="medium" formHeader width={820} busy={busy} onClose={onClose} icon={TROPHY(22)} title={`Mark ${header.oppId} as Deal Won?`} sub="Stage 5 is complete — close this lead as won and hand it over for shipment."
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Marking won completes Stage 5 for {header.oppId}</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Not Yet</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={() => void run()}>{!busy && TROPHY(14)}{busy ? 'Saving…' : 'Yes, Mark as Deal Won'}</MasterPopupButton>
      </>}>
      <MasterPopupCard className="so-won" icon={BRIEFCASE(13)} title="Deal Summary" sub="Review the deal before marking it as won">
        <InfoGrid>
          <InfoItem label="Opportunity"><MkTwoLine title={header.oppId} sub={header.oppDate} /></InfoItem>
          <InfoItem label="Customer"><MkTwoLine title={<MkClip text={pi.customer?.company_name ?? header.customer} max={30} />} sub={pi.customer?.customer_code ?? undefined} /></InfoItem>
          <InfoItem label="Assigned To"><MkTwoLine title={header.salespersonName || 'Unassigned'} sub={ownerRole || undefined} /></InfoItem>
          <InfoItem label="Proforma Invoice"><MkTwoLine title={code} sub={[fmtDate(pi.created_at), source].filter(Boolean).join(' · ')} /></InfoItem>
          <InfoItem label="PI Amount"><MkTwoLine title={amount} sub={titleCase(pi.doc_type)} /></InfoItem>
          <InfoItem label="PI Signing Status">{sig === undefined ? 'Checking…' : sig === null ? 'Could not check' : <MkPill dot tone={sigTone(sig)}>{sigLabel(sig)}</MkPill>}</InfoItem>
        </InfoGrid>
        {typeof sig === 'string' && sig !== 'completed' && (
          <div className="so-won-note">{MasterIcon.info(14)}<span>{code} is <b>{sigLabel(sig).toLowerCase()}</b> for signature. You can still mark the deal as won — the signing status stays on the PI.</span></div>
        )}
      </MasterPopupCard>
    </MasterPopup>
  );
}
