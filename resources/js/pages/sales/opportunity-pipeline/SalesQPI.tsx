import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import '../../../components/ui/DataTable.css';
import api from '../../../api';
import { formatDmy } from '../../../utils/formatDmy';
import { preloadable, useIdlePreload } from '../../../utils/preloadable';
import { useAuth } from '../../../contexts/AuthContext';
import { useToast } from '../../../contexts/ToastContext';
import TableFooter from '../../../components/ui/TableFooter';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterToolbar, MasterTabs, MasterSubTabs, MasterSearch,
  MasterIcon, MasterPanel, MasterScrollArea, MasterTable, MasterListEmpty, MkSr, MkCode, MkLine, MkDash, MkStack,
  MkPill, MkActions, MkAction, type MasterColumn,
} from '../../../components/master-kit';
import { sv, P } from '../core-masters/PartyListKit';
import VaultDeclineReason from '../../../components/evidence-vault/VaultDeclineReason';
import { VAULT_ICON } from '../../../components/evidence-vault/vaultIcons';
import DeleteConfirmModal from '../../../components/ui/DeleteConfirmModal';
import VaultTrackTimeline from '../../../components/evidence-vault/VaultTrackTimeline';
import { isResend } from '../../../components/evidence-vault/VaultDealDocs';
import type { VaultShipmentDoc } from '../../../components/evidence-vault/vaultTypes';
import ConvertToPiModal, { ConversionBlockedModal } from './ConvertToPiModal';
import { money2In } from '../../../utils/currency';
import { ShimmerTable } from '../../../components/ui/Shimmer';
import {
  type QPITab, type QPIScope, type Quotation, type PI, ROWS_PER_PAGE, creatorRole, piPayloadFromQuotation,
  displayCurrency, piPayloadFromPI, type AnchorRect, QPI_ICO, PI_SIG, PI_SIG_PENDING, type PiSig, piShipDoc,
  type PiSignTarget, READ_ONLY_HINT, type MenuExtra,
  docCode,
} from './qpiConfig';
import { MoreOptionsMenu } from './QpiMoreMenu';
import { QpiParty, QpiCurrency, QpiCreator, QpiMoreAct } from './QpiCells';
import { useQpiMasters } from './qpiMasters';
import { CreateQuotationModal, CreatePIModal } from './QpiCreateModal';
import { QpiCreateStart } from './QpiCreateStart';
import type { BasicFormState } from './qpiFormModel';
import { IconZohoSync } from './qpiIcons';
import { fetchSignedPdf, openPdf, salesDocUrl, type SalesDocKind } from './salesDocActions';
import { useDocEmail, useSignerReminder } from './salesDocHooks';
import type { QpiMailTarget } from './QpiMailPicker';
import './qpi.css';

const ShipmentDocSendForSignature = preloadable(() => import('../core-masters/customer/CustomerEvidenceVaultModal').then(m => ({ default: m.ShipmentDocSendForSignature })));
const PRELOAD = [ShipmentDocSendForSignature];
const QpiMailPicker = lazy(() => import('./QpiMailPicker'));

const partyId = (v: unknown): number | null => (v != null && Number(v) > 0 ? Number(v) : null);
type Place = { city?: string | null; state?: string | null; country?: string | null } | null | undefined;
const placeOf = (a: Place) => [a?.city !== a?.state ? a?.city : '', a?.state, a?.country].filter(Boolean).join(', ');
const placeById = (rows: { dbId: number; state: string; country: string }[]) =>
  new Map(rows.map(p => [p.dbId, placeOf(p)]));

export default function SalesQPI() {
  useIdlePreload(PRELOAD);
  const toast = useToast();
  const { user: currentUser } = useAuth();
  const myDesignation = currentUser?.employee_designation || currentUser?.designation || '';
  const creatorSub = (r: { createdById?: number | null; creatorDesignation?: string; creatorUserType?: string; branchName?: string }) =>
    currentUser?.id != null && r.createdById === currentUser.id
      ? myDesignation || 'You'
      : r.creatorDesignation || creatorRole(r.creatorUserType, r.branchName);
  const [searchParams] = useSearchParams();
  const tabParam: QPITab = searchParams.get('tab') === 'pi' ? 'pi' : 'quotation';
  const [tab, setTab] = useState<QPITab>(tabParam);
  useEffect(() => { setTab(tabParam); }, [tabParam]);
  const [scope, setScope] = useState<QPIScope>('international');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);

  const [createQtOpen, setCreateQtOpen] = useState(false);
  const [startKind, setStartKind] = useState<SalesDocKind | null>(null);
  const [qtSeed, setQtSeed] = useState<BasicFormState | null>(null);
  const [createPiOpen, setCreatePiOpen] = useState(false);
  const [piSourceQuotation, setPiSourceQuotation] = useState<Quotation | null>(null);
  const [piSeed, setPiSeed] = useState<BasicFormState | null>(null);
  const [editingQuotationId, setEditingQuotationId] = useState<number | null>(null);
  const [editingPiId, setEditingPiId] = useState<number | null>(null);

  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [loadingQt, setLoadingQt] = useState(true);
  const reloadQuotations = () => {
    setLoadingQt(true);
    api.get('/sales/quotations', { params: { per_page: 200 } })
      .then(({ data }) => {
        const rows: Quotation[] = (data?.data ?? []).map((r: any) => ({
          id:           r.id,
          qtNo:         r.code,
          qtDate:       r.created_at ? formatDmy(r.created_at) : '',
          oppId:        r.opp_code ?? '',
          leadId:       r.opp_id != null ? Number(r.opp_id) : null,
          oppDate:      r.opportunity_date
                        ? formatDmy(r.opportunity_date)
                        : '',
          customer:     r.customer_name ?? r.customer?.company_name ?? '',
          customerCode: r.customer?.customer_code ?? '',
          customerId:   partyId(r.customer_id ?? r.customer?.id),
          customerLoc:  placeOf(r.customer?.primary_address),
          consignee:    r.consignee_name ?? r.consignee?.company_name ?? '',
          consigneeCode: r.consignee?.consignee_code ?? '',
          consigneeId:  partyId(r.consignee_id ?? r.consignee?.id),
          consigneeLoc: placeOf(r.consignee?.primary_address),
          docType:      (r.doc_type ?? 'International') as 'International' | 'Domestic',
          currency:     r.currency ?? '',
          grandTotal:   r.grand_total != null ? Number(r.grand_total) : null,
          salesManager: r.sales_manager_name ?? '—',
          status:       r.status ?? 'draft',
          emailedAt:    r.emailed_at ?? null,
          reminderCount: Number(r.reminder_count ?? 0),
          canModify:    r.can_modify !== false,
          branchName:   r.branch?.name ?? '',
          createdBy:    r.creator_name ?? r.creator?.name ?? '',
          createdById:  r.created_by ?? r.creator?.id ?? null,
          creatorUserType:     r.creator_user_type ?? r.creator?.user_type ?? '',
          creatorDesignation:  r.creator?.designation ?? '',
          zoho_status:  r.zoho_status ?? 'Not Sync',
        }));
        setQuotations(rows);
      })
      .catch(() => toast.error('Load failed', 'Could not fetch quotations'))
      .finally(() => setLoadingQt(false));
  };
  useEffect(() => { reloadQuotations(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [pis, setPis] = useState<PI[]>([]);
  const [loadingPi, setLoadingPi] = useState(true);
  const reloadPis = () => {
    setLoadingPi(true);
    api.get('/sales/proforma-invoices', { params: { per_page: 200 } })
      .then(({ data }) => {
        const rows: PI[] = (data?.data ?? []).map((r: any) => ({
          id:          r.id,
          piNo:        r.code,
          piDate:      r.created_at ? formatDmy(r.created_at) : '',
          btId:        r.shipment_code ?? r.bt_id ?? null,
          btDate:      r.shipment_date
                         ? formatDmy(r.shipment_date)
                         : (r.bt_date ? formatDmy(r.bt_date) : null),
          convertFrom: r.convert_from_code ?? r.sourceQuotation?.code ?? null,
          oppId:       r.opp_code ?? '',
          leadId:      r.opp_id != null ? Number(r.opp_id) : null,
          oppDate:     r.opportunity_date
                       ? formatDmy(r.opportunity_date)
                       : '',
          customer:    r.customer_name ?? r.customer?.company_name ?? '',
          customerCode: r.customer?.customer_code ?? '',
          customerId:  partyId(r.customer_id ?? r.customer?.id),
          customerLoc: placeOf(r.customer?.primary_address),
          consignee:   r.consignee_name ?? r.consignee?.company_name ?? '',
          consigneeCode: r.consignee?.consignee_code ?? '',
          consigneeId: partyId(r.consignee_id ?? r.consignee?.id),
          consigneeLoc: placeOf(r.consignee?.primary_address),
          sameParty:   r.consignee?.same_as_customer == null ? null
                       : Boolean(r.consignee.same_as_customer) && (r.consignee.customer_id == null || Number(r.consignee.customer_id) === Number(r.customer_id)),
          docType:     (r.doc_type ?? 'International') as 'International' | 'Domestic',
          currency:    r.currency ?? '',
          salesManager: r.sales_manager_name ?? '—',
          emailedAt:   r.emailed_at ?? null,
          reminderCount: Number(r.reminder_count ?? 0),
          canModify:   r.can_modify !== false,
          branchName:  r.branch?.name ?? '',
          createdBy:   r.creator_name ?? r.creator?.name ?? '',
          createdById: r.created_by ?? r.creator?.id ?? null,
          creatorUserType:     r.creator_user_type ?? r.creator?.user_type ?? '',
          creatorDesignation:  r.creator?.designation ?? '',
          victoryReached: Boolean(
            r.victory_reached
            ?? ((Number(r.lead?.lead_stage_id ?? 0) >= 6) || !!r.lead?.won_at)
          ),
          hasShipment: Boolean(r.shipment_code),
          zoho_status: r.zoho_status ?? 'Not Sync',
          ...(r.pi_type ? { _piType: r.pi_type } : {}),
        }));
        setPis(rows);
      })
      .catch(() => toast.error('Load failed', 'Could not fetch PIs'))
      .finally(() => setLoadingPi(false));
  };
  useEffect(() => { reloadPis(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const masters = useQpiMasters(true);
  const customerPlace = useMemo(() => placeById(masters.customersRaw), [masters.customersRaw]);
  const consigneePlace = useMemo(() => placeById(masters.consigneesRaw), [masters.consigneesRaw]);

  useEffect(() => {
    const id = 'sm-qpi-fonts';
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id; link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700;800&family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
  }, []);

  const matched = useMemo<(Quotation | PI)[]>(() => {
    const lo = q.trim().toLowerCase();
    const hit = (vals: (string | null | undefined)[]) => vals.some(v => (v ?? '').toLowerCase().includes(lo));
    if (tab === 'quotation') {
      return lo ? quotations.filter(r => hit([r.qtNo, docCode(r.qtNo), r.oppId || 'direct', r.customer, r.consignee, r.createdBy, r.salesManager])) : quotations;
    }
    return lo ? pis.filter(r => hit([r.piNo, docCode(r.piNo), r.convertFrom, docCode(r.convertFrom), r.btId, r.oppId || 'direct', r.customer, r.consignee, r.createdBy, r.salesManager])) : pis;
  }, [tab, q, quotations, pis]);
  const scopeCounts = useMemo(() => {
    const dom = matched.filter(r => r.docType === 'Domestic').length;
    return { international: matched.length - dom, domestic: dom };
  }, [matched]);
  const filtered = useMemo(
    () => matched.filter(r => (r.docType === 'Domestic') === (scope === 'domestic')),
    [matched, scope],
  );

  const [rpp, setRpp] = useState(ROWS_PER_PAGE);

  const totalRows = filtered.length;
  const pageCount = Math.max(1, Math.ceil(totalRows / rpp));
  const safePage  = Math.min(Math.max(1, page), pageCount);
  const pageStart = (safePage - 1) * rpp;
  const pageRows  = filtered.slice(pageStart, pageStart + rpp);
  useEffect(() => { setPage(1); }, [tab, scope, q]);

  const [swapping, setSwapping] = useState(false);
  const swapTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(swapTimer.current), []);
  const flashSwap = () => {
    setSwapping(true);
    window.clearTimeout(swapTimer.current);
    swapTimer.current = window.setTimeout(() => setSwapping(false), 350);
  };
  const switchTab = (next: QPITab) => { if (next === tab) return; flashSwap(); setTab(next); setScope('international'); setQ(''); };
  const switchScope = (next: QPIScope) => { if (next === scope) return; flashSwap(); setScope(next); };
  const listLoading = (tab === 'quotation' ? loadingQt : loadingPi) || swapping;

  const [convertingId, setConvertingId] = useState<number | null>(null);
  const [convertTarget, setConvertTarget] = useState<Quotation | null>(null);
  const [convertPreviewCode, setConvertPreviewCode] = useState<string | null>(null);
  const [convertBlocked, setConvertBlocked] = useState<{ fromQt: string; pi: PI } | null>(null);

  const [signFor, setSignFor] = useState<PiSignTarget | null>(null);
  const [signPrep, setSignPrep] = useState<'send' | 'view' | null>(null);
  const [sigByRow, setSigByRow] = useState<Record<string, PiSig>>({});
  const [sigTick, setSigTick] = useState(0);
  const [sigLoaded, setSigLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async (sync: boolean) => {
      try {
        const [qr, pr] = await Promise.allSettled([
          api.get('/clm/signature-requests', { params: { document_type: 'quotation', sync: sync ? 1 : 0 } }),
          api.get('/clm/signature-requests', { params: { document_type: 'proforma_invoice', sync: sync ? 1 : 0 } }),
        ]);
        if (!alive) return;
        const map: Record<string, PiSig> = {};
        const ingest = (rows: any, kind: SalesDocKind) => (Array.isArray(rows) ? rows : []).forEach((row: any) => {
          const did = row.trade_doc_id ?? (Array.isArray(row.trade_doc_ids) ? row.trade_doc_ids[0] : null);
          if (did == null) return;
          const key = `${kind}:${did}`;
          if (!map[key] || row.id > map[key].id) map[key] = { id: row.id, status: String(row.status ?? '').toLowerCase(), reminders: Number(row.reminder_count ?? 0) };
        });
        if (qr.status === 'fulfilled') ingest((qr.value as any).data?.data, 'quotation');
        if (pr.status === 'fulfilled') ingest((pr.value as any).data?.data, 'pi');
        setSigByRow(map);
      } catch {  }
      finally { if (alive) setSigLoaded(true); }
    };
    void load(false).then(() => load(true));
    const t = setInterval(() => void load(true), 20000);
    return () => { alive = false; clearInterval(t); };
  }, [sigTick]);

  const remindSigner = useSignerReminder();
  const onRemindSig = async (sigId: number) => {
    const n = await remindSigner(sigId);
    if (n != null) setSigByRow(m => {
      const k = Object.keys(m).find(x => m[x].id === sigId);
      return k ? { ...m, [k]: { ...m[k], reminders: n } } : m;
    });
  };
  const onViewSignedSig = async (sigId: number) => {
    try {
      openPdf(await fetchSignedPdf(sigId, 'view'));
    } catch (e: any) {
      toast.error('Open failed', e?.response?.data?.message ?? 'Could not open the signed document.');
    }
  };

  const email = useDocEmail();
  const { isEmailing, cooldownLeft } = email;
  const sendDocEmail = (kind: SalesDocKind, id: number, code: string, to?: string) => email.send(kind, id, {
    body: { signature: true, ...(to ? { to, contact_email: to } : {}) },
    success: data => `${code} → ${data?.to ?? 'customer'}`,
    failText: 'Could not send email. Check the customer has a primary email.',
    onSent: data => {
      const stamp = data?.emailed_at ?? new Date().toISOString();
      const patch = (r: any) => r.id === id ? { ...r, emailedAt: stamp } : r;
      if (kind === 'quotation') setQuotations(rows => rows.map(patch));
      else                       setPis(rows => rows.map(patch));
    },
  });

  const [mailFor, setMailFor] = useState<QpiMailTarget | null>(null);
  const openMail = (kind: SalesDocKind, r: Quotation | PI, code: string) => {
    if (!r.id) return;
    if (cooldownLeft(kind, r.id) > 0) { void sendDocEmail(kind, r.id, code); return; }
    setMailFor({ kind, id: r.id, code, label: docCode(code), customer: r.customer || 'Customer', customerCode: r.customerCode });
  };
  const onMailSend = async (to?: string) => {
    if (!mailFor) return;
    await sendDocEmail(mailFor.kind, mailFor.id, mailFor.code, to);
    setMailFor(null);
  };

  const [deleteTarget, setDeleteTarget] = useState<{ kind: SalesDocKind; id: number; code: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const onConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const url = deleteTarget.kind === 'quotation'
        ? `/sales/quotations/${deleteTarget.id}`
        : `/sales/proforma-invoices/${deleteTarget.id}`;
      await api.delete(url);
      toast.success(
        deleteTarget.kind === 'quotation' ? 'Quotation cancelled' : 'PI cancelled',
        `${deleteTarget.code} has been moved to cancelled status.`,
      );
      if (deleteTarget.kind === 'quotation') reloadQuotations();
      else reloadPis();
      setDeleteTarget(null);
    } catch (e: any) {
      const msg = e?.response?.data?.message ?? 'Could not cancel this record.';
      toast.error('Delete failed', String(msg));
    } finally {
      setDeleting(false);
    }
  };

  const [syncingKeys, setSyncingKeys] = useState<Set<string>>(new Set());
  const syncRow = async (kind: SalesDocKind, id: number | undefined, code: string) => {
    if (!id) { toast.error('Cannot sync', 'This record has no server id yet.'); return; }
    const key = `${kind}:${id}`;
    if (syncingKeys.has(key)) return;
    setSyncingKeys(s => new Set(s).add(key));
    try {
      const { data } = await api.post(salesDocUrl(kind, id, 'sync'));
      toast.success(kind === 'quotation' ? 'Quotation synced' : 'PI synced', data?.message ?? `${code} synced to Zoho Books.`);
      if (kind === 'quotation') reloadQuotations(); else reloadPis();
    } catch (e: any) {
      toast.error('Zoho sync failed', e?.response?.data?.message ?? 'Could not sync to Zoho Books.');
    } finally {
      setSyncingKeys(s => { const n = new Set(s); n.delete(key); return n; });
    }
  };

  const openConvert = (qt: Quotation) => {
    if (!qt.id) {
      toast.error('Cannot convert', 'This quotation has no server id yet.');
      return;
    }
    if (qt.status === 'converted_to_pi') {
      toast.info('Already converted', `${qt.qtNo} has already been converted to a PI.`);
      return;
    }
    if (qt.oppId) {
      const blocker = pis.find(p => p.oppId === qt.oppId);
      if (blocker) {
        setConvertTarget(null);
        setConvertBlocked({ fromQt: qt.qtNo, pi: blocker });
        return;
      }
    }
    setConvertBlocked(null);
    setConvertTarget(qt);
    setConvertPreviewCode(null);
    api.get('/sales/proforma-invoices/preview-code')
      .then(({ data }) => setConvertPreviewCode(data?.data?.code ?? null))
      .catch(() => setConvertPreviewCode(null));
  };

  const confirmConvert = async () => {
    const qt = convertTarget;
    if (!qt || !qt.id) return;
    setConvertingId(qt.id);
    try {
      const { data } = await api.post(`/sales/proforma-invoices/from-quotation/${qt.id}`);
      const newPiCode = data?.data?.code ?? 'a new PI';
      toast.success('Converted to PI', `${qt.qtNo} → ${newPiCode}`);
      reloadQuotations();
      reloadPis();
      setConvertTarget(null);
    } catch (e: any) {
      const msg = e?.response?.data?.message ?? 'Could not convert this quotation.';
      toast.error('Convert failed', String(msg));
      reloadQuotations();
      reloadPis();
      setConvertTarget(null);
    } finally {
      setConvertingId(null);
    }
  };

  const [qtMenuFor, setQtMenuFor] = useState<{ id: string; rect: AnchorRect; payload: Record<string, unknown>; extra: MenuExtra[] } | null>(null);
  const [piMenuFor, setPiMenuFor] = useState<{ id: string; rect: AnchorRect; payload: Record<string, unknown>; sigId: number | null } | null>(null);
  const [declineFor, setDeclineFor] = useState<{ sigId: number; row: PI } | null>(null);
  const piSig = (r: PI) => (r.id ? sigByRow[`pi:${r.id}`] : undefined);
  const openSign = (r: PI, via: 'send' | 'view' = 'send') => {
    setSignPrep(via);
    setSignFor({
    leadId: r.leadId ?? null,
    doc: piShipDoc(r, piSig(r)),
    party: 'buyer',
    customer: r.customer ? { name: r.customer, code: r.customerCode } : null,
    consignee: r.consignee ? { name: r.consignee, code: r.consigneeCode } : null,
    deal: { shipment: r.btId, shipmentDate: r.btDate, opportunity: r.oppId || 'Direct', opportunityDate: r.oppDate || null },
    });
  };
  const viewDraft = (r: PI) => {
    const sig = piSig(r);
    if (sig?.status === 'completed') void onViewSignedSig(sig.id);
    else openSign(r, 'view');
  };
  const [pdfBusyRowId, setPdfBusyRowId] = useState<number | null>(null);
  const [trackerFor, setTrackerFor] = useState<{ row: PI; sigId: number; doc: VaultShipmentDoc } | null>(null);

  const piOfOpp = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of pis) {
      if (p.oppId) m.set(p.oppId, p.piNo);
      if (p.leadId != null) m.set(`lead:${p.leadId}`, p.piNo);
    }
    return m;
  }, [pis]);
  const piOfQuotation = useMemo(() => new Map(pis.flatMap(p => (p.convertFrom ? [[p.convertFrom, p.piNo] as [string, string]] : []))), [pis]);
  const oppPi = (r: { oppId?: string; leadId?: number | null }): string =>
    (r.oppId && piOfOpp.get(r.oppId)) || (r.leadId != null && piOfOpp.get(`lead:${r.leadId}`)) || '';

  const quotationColumns = useMemo<MasterColumn<Quotation>[]>(() => [
    { key: 'sr', label: 'Sr. No', width: 56, render: (_, i) => <MkSr n={pageStart + i + 1} /> },
    { key: 'qt', label: 'Quotation No.', width: 150, render: r => <MkCode code={docCode(r.qtNo)} date={r.qtDate} dateTitle="Quotation date" /> },
    { key: 'opp', label: 'Opportunity ID', width: 124, render: r => (r.oppId ? <MkCode code={r.oppId} date={r.oppDate} dateTitle="Opportunity date" /> : <MkDash />) },
    { key: 'cust', label: 'Customer', width: 230, align: 'left', render: r => <QpiParty icon={MasterIcon.user(16)} name={r.customer} code={r.customerCode} place={r.customerLoc || customerPlace.get(r.customerId ?? 0)} /> },
    { key: 'cons', label: 'Consignee', width: 230, align: 'left', render: r => <QpiParty icon={MasterIcon.home(16)} name={r.consignee} code={r.consigneeCode} place={r.consigneeLoc || consigneePlace.get(r.consigneeId ?? 0)} /> },
    { key: 'cur', label: 'Currency', width: 150, render: r => <QpiCurrency code={displayCurrency(r.currency, r.docType)} /> },
    {
      key: 'by', label: 'Created By', width: 190, align: 'left',
      render: r => <QpiCreator name={r.createdBy} sub={creatorSub(r)} />,
    },
    {
      key: 'act', label: 'Action', width: 250,
      render: r => {
        const readOnly = r.canModify === false;
        const converted = r.status === 'converted_to_pi';
        const sig = r.id ? sigByRow[`quotation:${r.id}`] : undefined;
        const signed = sig?.status === 'completed';
        const toPi = converted ? (piOfQuotation.get(r.qtNo) || 'a PI') : '';
        const hasPi = converted ? '' : oppPi(r);
        const convertTip = readOnly ? READ_ONLY_HINT
          : converted ? `Converted to ${toPi}`
          : hasPi ? `${r.oppId || 'This opportunity'} already has ${hasPi} — only one PI per opportunity`
          : 'Convert to PI';
        const editTip = readOnly ? READ_ONLY_HINT
          : converted ? `Converted to ${toPi} — editing is locked`
          : signed ? 'Quotation signed — editing is locked'
          : 'Edit Quotation';
        const cool = r.id ? cooldownLeft('quotation', r.id) : 0;
        const sending = isEmailing('quotation', r.id);
        const mailTip = readOnly ? READ_ONLY_HINT : sending ? 'Sending…' : cool > 0 ? `Please wait ${cool}s (max 3 per minute)` : 'Send Quotation via Email';
        const delTip = readOnly ? READ_ONLY_HINT
          : converted ? `Converted to ${toPi} — cannot be deleted`
          : signed ? 'Signed quotation cannot be deleted'
          : 'Delete Quotation';
        const extra: MenuExtra[] = [
          {
            key: 'zoho', icon: <IconZohoSync />,
            label: r.zoho_status === 'Sync' ? 'Sync to Zoho Books again' : 'Sync to Zoho Books',
            sub: r.zoho_status === 'Sync' ? 'Already synced as an estimate' : 'Create the estimate in Zoho Books',
            disabled: readOnly || syncingKeys.has(`quotation:${r.id}`),
            onClick: () => syncRow('quotation', r.id, r.qtNo),
          },
        ];
        return (
          <MkActions>
            <MkAction soft icon={sv(QPI_ICO.convert, 15)} label={convertTip} disabled={readOnly} busy={convertingId === r.id} locked={converted || !!hasPi}
              onClick={() => { if (converted || hasPi) toast.error('Locked', convertTip); else openConvert(r); }} />
            <MkAction icon={MasterIcon.edit(15)} label={editTip} disabled={readOnly} locked={converted || signed}
              onClick={() => {
                if (converted || signed) { toast.error('Locked', editTip); return; }
                if (!r.id) { toast.error('Cannot edit', 'This quotation has no server id yet.'); return; }
                setEditingQuotationId(r.id);
                setCreateQtOpen(true);
              }} />
            <MkAction soft icon={MasterIcon.mail(15)} label={mailTip} disabled={readOnly} busy={sending} locked={cool > 0}
              onClick={() => openMail('quotation', r, r.qtNo)} />
            <MkAction soft icon={MasterIcon.trashBin(15, 2.2)} label={delTip} disabled={readOnly} locked={converted || signed}
              onClick={() => {
                if (converted || signed) { toast.error('Locked', delTip); return; }
                if (r.id) setDeleteTarget({ kind: 'quotation', id: r.id, code: r.qtNo });
              }} />
            <QpiMoreAct onOpen={(rect) => setQtMenuFor(prev => (prev?.id === r.qtNo ? null : { id: r.qtNo, rect, payload: piPayloadFromQuotation(r), extra }))} />
          </MkActions>
        );
      },
    },
  ], [pageStart, convertingId, sigByRow, currentUser?.id, email.sending, email.cooldowns, syncingKeys, piOfOpp, piOfQuotation, customerPlace, consigneePlace, myDesignation]); // eslint-disable-line react-hooks/exhaustive-deps

  const qtDateOf = useMemo(() => new Map(quotations.map(x => [x.qtNo, x.qtDate] as [string, string])), [quotations]);

  const piColumns = useMemo<MasterColumn<PI>[]>(() => [
    { key: 'sr', label: 'Sr. No', width: 56, render: (_, i) => <MkSr n={pageStart + i + 1} /> },
    { key: 'pi', label: 'PI Number', width: 150, render: r => <MkCode code={docCode(r.piNo)} date={r.piDate} dateTitle="PI date" /> },
    { key: 'shp', label: 'Shipment ID', width: 130, render: r => (r.btId ? <MkCode code={r.btId} date={r.btDate ?? undefined} dateTitle="Shipment date" /> : <MkDash />) },
    { key: 'opp', label: 'Opportunity ID', width: 124, render: r => (r.oppId ? <MkCode code={r.oppId} date={r.oppDate} dateTitle="Opportunity date" /> : <MkDash />) },
    {
      key: 'qt', label: <>Converted From<span className="qpi-thsub">Quotation ID</span></>, width: 150,
      render: r => (r.convertFrom ? <MkCode code={docCode(r.convertFrom)} date={qtDateOf.get(r.convertFrom)} dateTitle="Quotation date" /> : <MkDash />),
    },
    { key: 'cust', label: 'Customer', width: 230, align: 'left', render: r => <QpiParty icon={MasterIcon.user(16)} name={r.customer} code={r.customerCode} place={r.customerLoc || customerPlace.get(r.customerId ?? 0)} /> },
    { key: 'cons', label: 'Consignee', width: 230, align: 'left', render: r => <QpiParty icon={MasterIcon.home(16)} name={r.consignee} code={r.consigneeCode} place={r.consigneeLoc || consigneePlace.get(r.consigneeId ?? 0)} /> },
    {
      key: 'rel', label: 'Party Relation', width: 150,
      render: r => (r.sameParty == null || !r.consignee ? <MkDash /> : (
        <span className="qpi-rel"><MkStack>
          <MkPill tone={r.sameParty ? 'green' : 'cyan'} dot>{r.sameParty ? 'Same Party' : 'Different Parties'}</MkPill>
          <MkLine>{r.sameParty ? 'Customer = Consignee' : 'Customer ≠ Consignee'}</MkLine>
        </MkStack></span>
      )),
    },
    { key: 'cur', label: 'Currency', width: 150, render: r => <QpiCurrency code={displayCurrency(r.currency, r.docType)} /> },
    {
      key: 'by', label: 'Created By', width: 190, align: 'left',
      render: r => <QpiCreator name={r.createdBy} sub={creatorSub(r)} />,
    },
    {
      key: 'zoho', label: 'Zohobook Status', width: 130,
      render: r => {
        const synced = r.zoho_status === 'Sync';
        const syncing = syncingKeys.has(`pi:${r.id}`);
        return (
          <MkStack>
            <MkPill tone={synced ? 'green' : 'amber'} dot>{synced ? 'Synced' : 'Pending'}</MkPill>
            {!synced && r.canModify !== false && (
              <MkAction showLabel icon={<IconZohoSync />} label={syncing ? 'Syncing…' : 'Sync'} busy={syncing} onClick={() => syncRow('pi', r.id, r.piNo)} />
            )}
          </MkStack>
        );
      },
    },
    {
      key: 'sig', label: 'PI Signing Status', width: 130,
      render: r => {
        if (!sigLoaded) return <MkPill tone="grey" dot>Checking…</MkPill>;
        const s = PI_SIG[(r.id ? sigByRow[`pi:${r.id}`]?.status : '') ?? ''] ?? PI_SIG_PENDING;
        return <MkPill tone={s.tone} dot>{s.label}</MkPill>;
      },
    },
    {
      key: 'act', label: 'Action', width: 340,
      render: r => {
        const readOnly = r.canModify === false;
        const sig = r.id ? sigByRow[`pi:${r.id}`] : undefined;
        const st = sig?.status;
        const sent = st === 'inprogress';
        const signed = st === 'completed';
        const declined = st === 'declined';
        const sendSig = () => openSign(r);
        const prep = signFor && signFor.doc.pi_id === r.id ? signPrep : null;
        const editLocked = !sigLoaded || sent || signed;
        const editTip = readOnly ? READ_ONLY_HINT
          : !sigLoaded ? 'Checking signature status…'
          : signed ? 'PI is signed — editing is locked'
          : sent ? 'PI is sent for signature — editing is locked'
          : 'Edit PI';
        const cool = r.id ? cooldownLeft('pi', r.id) : 0;
        const sending = isEmailing('pi', r.id);
        const mailTip = readOnly ? READ_ONLY_HINT : sending ? 'Sending…' : cool > 0 ? `Please wait ${cool}s (max 3 per minute)` : 'Send PI via Email';
        const sentCount = sig?.reminders ?? 0;
        return (
          <MkActions>
            {sent && sig ? (
              <MkAction icon={VAULT_ICON.bell} label={`Send Reminder${sentCount ? ` · ${sentCount} sent` : ''}`} disabled={readOnly} onClick={() => void onRemindSig(sig.id)} />
            ) : declined && sig ? (
              <>
                <MkAction icon={VAULT_ICON.resend} label={readOnly ? READ_ONLY_HINT : 'Resend for Signature'} disabled={readOnly} busy={prep === 'send'} onClick={sendSig} />
                <MkAction soft icon={VAULT_ICON.reason} label="View Declined Reason" onClick={() => setDeclineFor({ sigId: sig.id, row: r })} />
              </>
            ) : !signed && (
              <MkAction icon={VAULT_ICON.send} label={readOnly ? READ_ONLY_HINT : !sigLoaded ? 'Checking signature status…' : 'Send for Signature'} disabled={readOnly} busy={!sigLoaded || prep === 'send'} onClick={sendSig} />
            )}
            <MkAction icon={MasterIcon.edit(15)} label={editTip} disabled={readOnly} locked={editLocked}
              onClick={() => {
                if (editLocked) { toast.error('Locked', editTip); return; }
                if (!r.id) { toast.error('Cannot edit', 'This PI has no server id yet.'); return; }
                setEditingPiId(r.id);
                setCreatePiOpen(true);
              }} />
            <MkAction soft icon={MasterIcon.mail(15)} label={mailTip} disabled={readOnly} busy={sending} locked={cool > 0}
              onClick={() => openMail('pi', r, r.piNo)} />
            <MkAction soft icon={MasterIcon.eye(15)} label="View Draft" busy={prep === 'view'} onClick={() => viewDraft(r)} />
            <MkAction soft icon={VAULT_ICON.clock} label={sig ? 'Document Tracking Timeline' : 'No signing activity yet'} locked={!sig}
              onClick={() => { if (sig) setTrackerFor({ row: r, sigId: sig.id, doc: piShipDoc(r, sig) }); else toast.info('No signing activity yet', `${r.piNo} has not been sent for signature.`); }} />
            <QpiMoreAct onOpen={(rect) => setPiMenuFor(prev => (prev?.id === r.piNo ? null : {
              id: r.piNo, rect, payload: piPayloadFromPI(r), sigId: signed && sig ? sig.id : null,
            }))} />
          </MkActions>
        );
      },
    },
  ], [pageStart, sigLoaded, sigByRow, signFor, signPrep, currentUser?.id, email.sending, email.cooldowns, syncingKeys, qtDateOf, customerPlace, consigneePlace, myDesignation]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <MasterPage className="qpi-root pty-grad">

      <MasterHeader
        icon={sv(QPI_ICO.convert, 17)}
        title="Quotation to PI Conversion History"
        subtitle="Every quotation shared with customers and the proforma invoices it was converted into — across all opportunities."
        actions={
          <>
            <MasterHeaderButton onClick={() => setStartKind('quotation')}>{sv(QPI_ICO.quotation, 14, 2.4)}Create Quotation</MasterHeaderButton>
            <MasterHeaderButton onClick={() => setStartKind('pi')}>{sv(QPI_ICO.pi, 14, 2.4)}Create PI</MasterHeaderButton>
          </>
        }
      />

      <MasterPanel>
        <MasterToolbar
          tabs={(
            <MasterTabs<QPITab>
              ariaLabel="Document"
              value={tab}
              onChange={switchTab}
              tabs={[
                { key: 'quotation', label: 'Quotations', icon: sv(QPI_ICO.quotation, 15, 2.1), count: quotations.length },
                { key: 'pi', label: 'Proforma Invoices', icon: sv(QPI_ICO.pi, 15, 2.1), count: pis.length },
              ]}
            />
          )}
        >
          <MasterSearch
            key={tab}
            name={`qpi-${tab}-search`}
            value={q}
            onSearch={setQ}
            placeholder={tab === 'quotation' ? 'Search by quotation no, opportunity ID, customer or consignee...' : 'Search by PI number, quotation no, opportunity ID, customer or consignee...'}
          />
        </MasterToolbar>
        <MasterSubTabs<QPIScope>
          list
          ariaLabel="Document type"
          value={scope}
          onChange={switchScope}
          tabs={[
            { key: 'international', label: tab === 'quotation' ? 'International Quotations' : 'International PI', icon: sv(P.globe, 15), count: scopeCounts.international },
            { key: 'domestic', label: tab === 'quotation' ? 'Domestic Quotations' : 'Domestic PI', icon: MasterIcon.home(15, 2.2), count: scopeCounts.domestic },
          ]}
        />

        <MasterScrollArea>
          {listLoading ? (
            <ShimmerTable rows={rpp} cols={tab === 'quotation' ? 8 : 13} />
          ) : totalRows === 0 ? (
            <MasterListEmpty icon={sv(tab === 'quotation' ? QPI_ICO.quotation : QPI_ICO.pi, 30)}
              title={q.trim() ? `No ${tab === 'quotation' ? 'quotations' : 'proforma invoices'} match` : `No ${scope} ${tab === 'quotation' ? 'quotations' : 'proforma invoices'} yet`}>
              {q.trim() ? 'Try another number, opportunity, customer or consignee, or clear the search.' : `Use ${tab === 'quotation' ? 'Create Quotation' : 'Create PI'} to add the first one.`}
            </MasterListEmpty>
          ) : tab === 'quotation' ? (
            <MasterTable columns={quotationColumns} rows={pageRows as Quotation[]} rowKey={(r, i) => r.id ?? `${r.qtNo}-${i}`} empty=""
              rowClassName={(r) => ((pdfBusyRowId != null && Number(r.id) === pdfBusyRowId) ? 'qpi-row-busy' : undefined)} />
          ) : (
            <MasterTable columns={piColumns} rows={pageRows as PI[]} rowKey={(r, i) => r.id ?? `${r.piNo}-${i}`} empty=""
              rowClassName={(r) => ((pdfBusyRowId != null && Number(r.id) === pdfBusyRowId) ? 'qpi-row-busy' : undefined)} />
          )}
        </MasterScrollArea>
        <TableFooter
          unit={tab === 'quotation' ? (totalRows === 1 ? 'quotation' : 'quotations') : (totalRows === 1 ? 'proforma invoice' : 'proforma invoices')}
          total={totalRows}
          page={safePage}
          pageSize={rpp}
          onPage={setPage}
          onPageSize={(n) => { setRpp(n); setPage(1); }}
          loading={listLoading}
        />

        {qtMenuFor && (
          <MoreOptionsMenu
            kind="quotation"
            rect={qtMenuFor.rect}
            payload={qtMenuFor.payload}
            sigId={null}
            extra={qtMenuFor.extra}
            docCode={qtMenuFor.id}
            onBusyChange={(b) => setPdfBusyRowId(b ? Number(qtMenuFor.payload.id) : null)}
            onClose={() => setQtMenuFor(null)}
            onError={(msg) => toast.error('Could not open the document', msg)}
          />
        )}
        {piMenuFor && (
          <MoreOptionsMenu
            kind="pi"
            rect={piMenuFor.rect}
            payload={piMenuFor.payload}
            sigId={piMenuFor.sigId}
            docCode={piMenuFor.id}
            onBusyChange={(b) => setPdfBusyRowId(b ? Number(piMenuFor.payload.id) : null)}
            onClose={() => setPiMenuFor(null)}
            onError={(msg) => toast.error('Could not open the document', msg)}
          />
        )}
        {declineFor && (
          <VaultDeclineReason
            name={declineFor.row.piNo}
            code={declineFor.row.piNo}
            sigId={declineFor.sigId}
            optional={false}
            agreement={false}
            context={declineFor.row.customer || null}
            onClose={() => setDeclineFor(null)}
            onView={() => { setDeclineFor(null); viewDraft(declineFor.row); }}
            onResend={() => { setDeclineFor(null); openSign(declineFor.row); }}
          />
        )}
        {trackerFor && (
          <VaultTrackTimeline
            doc={trackerFor.doc}
            sigId={trackerFor.sigId}
            optional={false}
            agreement={false}
            context={trackerFor.row.customer || null}
            onClose={() => setTrackerFor(null)}
            onSettled={() => setSigTick(t => t + 1)}
            onView={() => { setTrackerFor(null); viewDraft(trackerFor.row); }}
            onResend={isResend(trackerFor.doc) ? () => { setTrackerFor(null); openSign(trackerFor.row); } : undefined}
          />
        )}

        <DeleteConfirmModal
          open={!!deleteTarget}
          title={deleteTarget?.kind === 'pi' ? 'Cancel Proforma Invoice' : 'Cancel Quotation'}
          itemName={deleteTarget?.code}
          actionVerb="Cancel"
          confirmLabel="Delete"
          confirmingLabel="Deleting..."
          subMessage={
            deleteTarget?.kind === 'pi'
              ? 'The PI will be marked as cancelled. The record stays in the system for audit but is no longer active.'
              : 'The quotation will be marked as cancelled. The record stays in the system for audit but is no longer active.'
          }
          loading={deleting}
          onClose={() => { if (!deleting) setDeleteTarget(null); }}
          onConfirm={onConfirmDelete}
        />

        <ConvertToPiModal
          open={!!convertTarget}
          quotationId={convertTarget?.id ?? null}
          fromQuotation={convertTarget?.qtNo ?? ''}
          quotationDate={convertTarget?.qtDate}
          newPiCode={convertPreviewCode}
          piDate={formatDmy(new Date())}
          quotationValue={convertTarget?.grandTotal != null ? money2In(displayCurrency(convertTarget.currency, convertTarget.docType))(convertTarget.grandTotal) : '—'}
          opp={convertTarget?.oppId ? { code: convertTarget.oppId, date: convertTarget.oppDate } : null}
          customer={convertTarget?.customer ? { name: convertTarget.customer, code: convertTarget.customerCode } : null}
          consignee={convertTarget?.consignee ? { name: convertTarget.consignee, code: convertTarget.consigneeCode } : null}
          docType={convertTarget?.docType}
          currency={convertTarget ? displayCurrency(convertTarget.currency, convertTarget.docType) : null}
          converting={!!convertTarget?.id && convertingId === convertTarget.id}
          onCancel={() => { if (!convertingId) setConvertTarget(null); }}
          onConfirm={() => void confirmConvert()}
        />

        <ConversionBlockedModal
          open={!!convertBlocked}
          fromQuotation={convertBlocked?.fromQt ?? ''}
          existingPiCode={convertBlocked?.pi.piNo ?? ''}
          existingPiDate={convertBlocked?.pi.piDate ?? null}
          existingPiFromQuotation={convertBlocked?.pi.convertFrom ?? null}
          onClose={() => setConvertBlocked(null)}
          onViewExistingPi={() => { setConvertBlocked(null); switchTab('pi'); }}
        />
      </MasterPanel>

      {startKind && (
        <QpiCreateStart
          kind={startKind}
          onClose={() => setStartKind(null)}
          onContinue={(seed) => {
            setStartKind(null);
            if (startKind === 'pi') { setPiSourceQuotation(null); setPiSeed(seed); setCreatePiOpen(true); }
            else { setQtSeed(seed); setCreateQtOpen(true); }
          }}
        />
      )}
      {createQtOpen && (
        <CreateQuotationModal
          editId={editingQuotationId}
          seed={qtSeed ?? undefined}
          onClose={() => { setCreateQtOpen(false); setEditingQuotationId(null); setQtSeed(null); }}
          onSubmit={() => {
            setCreateQtOpen(false);
            setEditingQuotationId(null);
            setQtSeed(null);
            reloadQuotations();
          }}
        />
      )}
      {createPiOpen && (
        <CreatePIModal
          editId={editingPiId}
          source={piSourceQuotation}
          seed={piSeed ?? undefined}
          onClose={() => { setCreatePiOpen(false); setPiSourceQuotation(null); setPiSeed(null); setEditingPiId(null); }}
          onSubmit={() => {
            setCreatePiOpen(false);
            setPiSourceQuotation(null);
            setPiSeed(null);
            setEditingPiId(null);
            reloadPis();
            if (piSourceQuotation) reloadQuotations();
          }}
        />
      )}

      {mailFor && (
        <Suspense fallback={null}>
          <QpiMailPicker target={mailFor} busy={isEmailing(mailFor.kind, mailFor.id)} onClose={() => setMailFor(null)} onSend={onMailSend} />
        </Suspense>
      )}

      {signFor && (
        <Suspense fallback={null}>
          <ShipmentDocSendForSignature
            vault="Customer"
            context="Proforma Invoice"
            pickContact
            deal={signFor.deal}
            target={signFor}
            onPreparing={on => { if (!on) setSignPrep(null); }}
            onClose={() => setSignFor(null)}
            onSent={() => { setSignFor(null); setSigTick(t => t + 1); }}
          />
        </Suspense>
      )}
    </MasterPage>
  );
}
