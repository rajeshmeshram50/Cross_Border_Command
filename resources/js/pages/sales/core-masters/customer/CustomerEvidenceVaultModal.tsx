import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSegmentStatusByName, type SegmentItem } from '../../../../components/ui/SegmentBadge';
import { PartyInfoPopup, isHighReg } from '../PartyListKit';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import api, { activeBranchParam } from '../../../../api';
import { useAuth } from '../../../../contexts/AuthContext';
import { useToast } from '../../../../contexts/ToastContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { downloadFile } from '../../../../utils/downloadFile';
import { signatureRequestsToVaultDocs, mergeTradeDocuments, overlayShipmentSigStatus, syncDealSignatures, type SigReqRow } from '../../../../utils/vaultSignatureRows';
import { ActionLockProvider, useActionLock } from '../../../../hooks/useActionLock';
import SalesCustomerSendForSignatureModal from './SalesCustomerSendForSignatureModal';
import { SigningTrackerModal } from '../../opportunity-pipeline/SigningTrackerModal';
import '../../../p2p/p2p-master-management/supplier-management/supplier-evidence-vault.css';
import { VaultHeader, type VaultHeaderTile, type VaultRiskTone } from '../../../../components/evidence-vault/VaultHeader';
import { vaultShipmentHeader, type VaultShipmentScope } from '../../../../components/evidence-vault/vaultShipment';
import { VaultGroupTabs } from '../../../../components/evidence-vault/VaultGroupTabs';
import { VaultStats, VaultStatCard } from '../../../../components/evidence-vault/VaultStatCard';
import { VAULT_ICON } from '../../../../components/evidence-vault/vaultIcons';
import { VaultFooter } from '../../../../components/evidence-vault/VaultFooter';
import { VAULT_UNIT, VaultDocSection, vaultStatusPills } from '../../../../components/evidence-vault/VaultDocSection';
import { VaultDocTable } from '../../../../components/evidence-vault/VaultDocTable';
import { isInactiveVaultDoc, withoutInactiveGaps } from '../../../../components/evidence-vault/vaultTypes';
import { INACTIVE_DOC_TIP } from './partyFormKit';
import { VaultStdOverview } from '../../../../components/evidence-vault/VaultStdOverview';
import { VaultSkeleton } from '../../../../components/evidence-vault/VaultSkeleton';
import { VaultEmpty } from '../../../../components/evidence-vault/VaultEmpty';
import { VaultPartyToggle } from '../../../../components/evidence-vault/VaultPartyToggle';
import { VaultDealDocs, type VaultDealDocsProps } from '../../../../components/evidence-vault/VaultDealDocs';
import { VaultSelBar, useVaultDealPicks } from '../../../../components/evidence-vault/VaultSelBar';
import { VaultCaseOverview, type VaultCaseMode, type VaultCaseRow } from '../../../../components/evidence-vault/VaultCaseOverview';
import { VAULT_DEAL_BOTH_PARTIES, VAULT_DEAL_CUSTOMER, VAULT_DEAL_MODES, VAULT_DEAL_RATIO_COLS, VaultDealTable, vaultDealInMode, vaultDealPills, vaultDealRatios, vaultDealState, type VaultDealMode, type VaultDealPartyCol, type VaultDealRow } from '../../../../components/evidence-vault/VaultDealTable';
import { VAULT_POPUP_Z, vaultDay, vaultPopupOpen } from '../../../../components/evidence-vault/vaultConfig';
import { ESignShell, ESignShellRelease } from '../../../clm/operations/esignParts';
import { MkAction, MkActions, MkClip } from '../../../../components/master-kit/MasterCells';
import { MasterIcon } from '../../../../components/master-kit/MasterIcon';
import { MasterSubTabs } from '../../../../components/master-kit/MasterToolbar';
import { MasterFormWait } from '../../../../components/master-kit/MasterForm';
import { lazyPage } from '../../../../utils/lazyPage';
import type { VaultESignBox, VaultESignBoxes, VaultESignDoc, VaultESignEdits, VaultESignParty, VaultESignRefs, VaultESignSigner } from '../../../../components/evidence-vault/VaultESignRequest';
import type { VaultDocBody } from '../../../../components/evidence-vault/VaultDocEditor';
import { STATUS_TONE, docKey, signStatusLabel, isAgreement, isOptional, isResend, sendableDoc, sigDocIndex, sigIdOf, vaultDocStem } from '../../../../components/evidence-vault/VaultDealDocs';

const VaultESignRequest = lazy(() => import('../../../../components/evidence-vault/VaultESignRequest'));

type ShipRole = 'buyer' | 'consignee';
type ShipOrg = { id: number; name: string; code?: string | null; email?: string | null };
const ORG = 'org';
const NO_ORG = 'can’t be sent yet — select your organization’s branch first';
type ShipEntry = { d: VaultShipmentDoc; side: ShipmentSendParty; doc: VaultESignDoc };
type ShipESign = {
  docs: VaultESignDoc[];
  parties: Record<string, VaultESignParty>;
  refs: VaultESignRefs;
  active: string;
  selected: string[];
  send: (docs: VaultESignDoc[], signers: Record<string, VaultESignSigner>, boxes: VaultESignBoxes, edits: VaultESignEdits) => Promise<string>;
};
export type ShipSendDeal = {
  shipment?: string | null;
  shipmentDate?: string | null;
  opportunity?: string | null;
  opportunityDate?: string | null;
  buyer?: VaultShipmentDoc[];
  consignee?: VaultShipmentDoc[];
  single?: boolean;
};

const SegmentRefUploadPopup = lazyPage(() => import('../../../p2p/p2p-master-management/supplier-management/SegmentDocUploadPopup').then(m => ({ default: m.SegmentRefUploadPopup })));

const DEAL_SUB: Record<VaultDealMode, string> = {
  'buyer-eq-consignee': 'Shipments where the customer is its own consignee · customer trade documents & sales agreements',
  'buyer-neq-consignee': 'Shipments delivered to a separate consignee · customer trade documents & sales agreements',
};

const DEAL_PARTIES_EQ: VaultDealPartyCol[] = [VAULT_DEAL_CUSTOMER];

const CASE_MODES: VaultCaseMode<VaultDealMode>[] = [
  { ...VAULT_DEAL_MODES[0], sub: 'Shipments where the customer is its own consignee', partyCols: DEAL_PARTIES_EQ, match: r => vaultDealInMode('buyer-eq-consignee', r.docs.buyerIsConsignee) },
  { ...VAULT_DEAL_MODES[1], sub: 'Shipments delivered to a separate consignee', partyCols: VAULT_DEAL_BOTH_PARTIES, match: r => vaultDealInMode('buyer-neq-consignee', r.docs.buyerIsConsignee) },
];

const caseDocStats = (rows: VaultShipmentRow[]) => {
  const s = { trade: 0, agr: 0, signed: 0, pending: 0, notSent: 0 };
  rows.forEach(r => {
    const trade = r.trade_docs_buyer ?? [];
    const agr = r.agreements_buyer ?? [];
    s.trade += trade.length;
    s.agr += agr.length;
    [...trade, ...agr].forEach(d => {
      if (d.status === 'Signed') s.signed += 1;
      else if (d.status === 'Pending' && (d.sig_req_id > 0 || !!d.signature_request_id)) s.pending += 1;
      else s.notSent += 1;
    });
  });
  return { ...s, total: s.trade + s.agr };
};

const partySplit = (rows: VaultShipmentRow[], eq: boolean) => {
  const mine = rows.filter(r => r.buyer_is_consignee === eq);
  const done = mine.filter(r => vaultDealState(vaultDealRatios(r)) === 'complete').length;
  return { n: mine.length, done, open: mine.length - done };
};

const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

const UPLOAD_TITLE: Record<'kyc' | 'dd' | 'tl', string> = { dd: 'Due Diligence', kyc: 'KYC', tl: 'Trade Licence' };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const isoDate = (v?: string | null): string | undefined => {
  const s = (v ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const named = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  const m = named ? MONTHS.indexOf(named[2].toLowerCase()) + 1 : 0;
  if (named && m) return `${named[3]}-${String(m).padStart(2, '0')}-${named[1].padStart(2, '0')}`;
  const dmy = s.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  return dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : undefined;
};
export type VaultStatus = 'Verified' | 'Pending' | 'Expiring' | 'Signed';

export type ShipmentSendParty = 'buyer' | 'consignee' | 'both';

export interface VaultDoc {
  id: number;
  db_id?: number | null;
  party?: string | null;
  signature_request_id?: number | null;
  sig_state?: string | null;
  name: string;
  reference?: string | null;
  authority?: string | null;
  issue_date?: string | null;
  /** Free-text validity from the master, or the uploaded date. Seeds the popup. */
  expiry?: string | null;
  /** The uploaded expiry date alone — null when the document carries none. */
  expiry_date?: string | null;
  attachment?: string | null;
  attachment_url?: string | null;
  status: VaultStatus;
  doc_code?: string | null;
  requirement?: 'M' | 'O' | null;
  certificate_url?: string | null;
  doc_status?: 'active' | 'inactive' | null;
}

export interface VaultShipmentDoc {
  sig_req_id: number;
  signature_request_id?: number | null;
  sig_state?: string | null;
  db_id?: number | null;
  doc_type?: string | null;
  name: string;
  required: string;
  status: 'Signed' | 'Pending' | 'Declined' | 'Recalled' | 'Expired' | 'Draft';
  uploaded_on: string;
  valid_upto: string;
  generated_at?: string | null;
  signed_url?: string | null;
  pi_id?: number | null;
  pi_code?: string | null;
  reminder_count?: number | null;
}

export interface VaultShipmentRow {
  id: number;
  shipment_id: string;
  opportunity_id: string;
  customer: string;
  consignee?: string;
  country: string;
  due_dil:    { ratio: string; pct: number };
  kyc:        { ratio: string; pct: number };
  trade_lic:  { ratio: string; pct: number };
  trade_docs: { ratio: string; pct: number };
  agreement:  { ratio: string; pct: number };
  risk: 'Compliant' | 'Medium' | 'High';
  buyer_is_consignee: boolean;
  has_shipment?: boolean;
  shipment_date?: string | null;
  opportunity_date?: string | null;
  consignee_code?: string | null;
  consignee_location?: string | null;
  trade_docs_buyer?:     VaultShipmentDoc[];
  trade_docs_consignee?: VaultShipmentDoc[];
  agreements_buyer?:     VaultShipmentDoc[];
  agreements_consignee?: VaultShipmentDoc[];
}

export interface VaultData {
  same_as_customer?:      boolean;
  /** The owner's segments by id (customer / consignee vaults). */
  segment_rows?:          SegmentItem[];
  total_documents:        number;
  verified_signed:        number;
  pending:                number;
  company_dd_count:       number;
  owner_kyc_count:        number;
  trade_license_count:    number;
  trade_documents_count:  number;
  agreements_count:       number;
  total_shipments:        number;
  company_dd:             VaultDoc[];
  owner_kyc:              VaultDoc[];
  trade_licenses:         VaultDoc[];
  trade_documents:        VaultDoc[];
  agreements?:            VaultDoc[];
  shipment_agreements:    VaultShipmentRow[];
  last_updated:           string;
}

export interface CustomerVaultTarget {
  id: string;
  db_id?: number;
  company: string;
  risk?: string;
  type?: string;
  segment?: string;
  country?: string;
  contact?: string;
  contactCity?: string;
  flag?: string;
  phone?: string;
}

interface Props {
  open: boolean;
  customer: CustomerVaultTarget | null;
  onClose: () => void;
  data?: VaultData | null;
  initialTab?: TabKey;
  shipment?: VaultShipmentScope | null;
}

export type TabKey = 'company-dd' | 'owner-kyc' | 'trade-licenses' | 'trade-documents' | 'shipment-agreements';

type GroupKey = 'standard' | 'case-to-case';

const GROUPS: { key: GroupKey; title: string; sub: string; icon: string; overview: string }[] = [
  { key: 'standard',     title: 'Standard Documents',                  sub: 'ONE TIME · KYC, DD & LICENSES',      icon: 'ri-shield-check-line', overview: 'All Standard Document Overview' },
  { key: 'case-to-case', title: 'Case to Case Documents & Agreements', sub: 'PER DEAL · TRADE DOCS & AGREEMENTS', icon: 'ri-todo-line',         overview: 'Send Documents & Agreements for Signature' },
];

const TABS: { key: TabKey; label: string; sectionTitle?: string; icon: string; glyph: ReactNode; countKey: keyof VaultData; group: GroupKey }[] = [
  { key: 'company-dd',          label: 'Company Due Diligence', icon: 'ri-shield-check-line',   glyph: VAULT_ICON.home,    countKey: 'company_dd_count',       group: 'standard' },
  { key: 'owner-kyc',           label: 'Owner KYC Details',     icon: 'ri-user-3-line',         glyph: VAULT_ICON.owner,   countKey: 'owner_kyc_count',        group: 'standard' },
  { key: 'trade-licenses',      label: 'Trade Licenses',        icon: 'ri-file-list-3-line',    glyph: VAULT_ICON.monitor, countKey: 'trade_license_count',    group: 'standard' },
  { key: 'trade-documents',     label: 'Trade Documents & Agreements (Per Transaction)',
                                sectionTitle: 'Trade Documents & Agreements',
                                                                icon: 'ri-article-line',        glyph: VAULT_ICON.file,    countKey: 'trade_documents_count',  group: 'case-to-case' },
];

const DOC_CATEGORY: Partial<Record<TabKey, 'kyc' | 'dd' | 'tl'>> = { 'company-dd': 'dd', 'owner-kyc': 'kyc', 'trade-licenses': 'tl' };


const groupOfTab = (t: TabKey): GroupKey => TABS.find(x => x.key === t)?.group ?? 'standard';

const EMPTY_VAULT: VaultData = {
  total_documents:       0,
  verified_signed:       0,
  pending:               0,
  company_dd_count:      0,
  owner_kyc_count:       0,
  trade_license_count:   0,
  trade_documents_count: 0,
  agreements_count:      0,
  total_shipments:       0,
  company_dd:            [],
  owner_kyc:             [],
  trade_licenses:        [],
  trade_documents:       [],
  agreements:            [],
  shipment_agreements:   [],
  last_updated:          '—',
};

export default function CustomerEvidenceVaultModal({ open, customer, onClose, data, initialTab, shipment }: Props) {
  const toast = useToast();
  const [tab, setTab] = useState<TabKey>('company-dd');
  const [group, setGroup] = useState<GroupKey>('standard');
  const uploadingRef = useRef(0);
  const [uploading, setUploading] = useState(false);
  const onRowBusyChange = useCallback((busy: boolean) => {
    uploadingRef.current = Math.max(0, uploadingRef.current + (busy ? 1 : -1));
    setUploading(uploadingRef.current > 0);
  }, []);
  const [segOpen, setSegOpen] = useState(false);
  const segStatusOf = useSegmentStatusByName();
  const [overview, setOverview] = useState<GroupKey | null>(null);
  const [shipmentFilter, setShipmentFilter] = useState<VaultDealMode>('buyer-eq-consignee');

  const selectGroup = (g: GroupKey) => {
    setGroup(g);
    const first = TABS.find(t => t.group === g);
    if (first) setTab(first.key);
  };
  const [exporting, setExporting] = useState(false);
  const [vaultLive, setVaultLive] = useState<VaultData | null>(null);
  const [loading, setLoading] = useState(false);
  const [signatureRows, setSignatureRows] = useState<SigReqRow[]>([]);
  const [sendDocIds, setSendDocIds] = useState<number[] | null>(null);
  const [shipSend, setShipSend] = useState<{ leadId: number; doc: VaultShipmentDoc; docs?: VaultShipmentDoc[]; party: ShipmentSendParty } | null>(null);
  const picks = useVaultDealPicks();
  const sendQueue = useRef<NonNullable<typeof shipSend>[]>([]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || uploadingRef.current !== 0) return;
      if (overview || shipSend || vaultPopupOpen()) return;
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose, overview, shipSend]);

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
    const startTab = initialTab ?? 'company-dd';
    setTab(startTab);
    setGroup(groupOfTab(startTab));
    setShipmentFilter(shipment?.neq ? 'buyer-neq-consignee' : 'buyer-eq-consignee');
    picks.clear();
  }, [open, customer?.db_id, initialTab, shipment?.shp, shipment?.neq]);

  const reloadVault = useCallback(() => {
    if (!customer?.db_id) return Promise.resolve();
    setLoading(true);
    return api.get(`/segment-uploads/customer/${customer.db_id}/vault`)
      .then(r => { setVaultLive((r.data?.data ?? null) as VaultData | null); })
      .catch((e: any) => toast.error('Could not refresh the vault', e?.response?.data?.message ?? 'Please reopen the vault.'))
      .finally(() => setLoading(false));
  }, [customer?.db_id, toast]);

  useEffect(() => {
    if (!open || !customer?.db_id || data) {
      setVaultLive(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api.get(`/segment-uploads/customer/${customer.db_id}/vault`)
      .then(r => { if (!cancelled) setVaultLive((r.data?.data ?? null) as VaultData | null); })
      .catch((e: any) => {
        if (cancelled) return;
        setVaultLive(null);
        /* Without this a failed load looks like an empty vault (all counts 0). */
        toast.error('Could not load the vault', e?.response?.data?.message ?? 'Please close it and try again.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, customer?.db_id, data, toast]);

  const reloadSignatures = useCallback(() => {
    if (!customer?.db_id) return Promise.resolve();
    return api.get('/clm/signature-requests', {
      params: { party_id: customer.db_id, model_name: 'Customer', sync: 1 },
    })
      .then(r => { setSignatureRows(Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : []); })
      .catch(() => {});
  }, [customer?.db_id]);

  /* The deals' own signatures (CS-21).
   *
   * The refresh above covers requests addressed to THIS customer. A
   * per-transaction row can carry one that was sent to the other side of the
   * same deal — an agreement the consignee signs — and nothing on this screen
   * ever asked Zoho about those, so the row sat at "Pending" while the Signing
   * Tracker, which asks directly, showed it completed.
   *
   * Scoped by lead, so whoever the request was addressed to is included, and
   * only for deals that still have something open. When one comes back signed
   * the vault is reloaded, which brings the signed date and the signed file
   * with it rather than moving the status on its own. */
  const dealSigSynced = useRef('');
  useEffect(() => {
    const deals = (vaultLive?.shipment_agreements ?? []) as VaultShipmentRow[];
    if (!open || !customer?.db_id || deals.length === 0) return;

    const openIds: number[] = [];
    const leadIds: number[] = [];
    for (const d of deals) {
      const docs = [
        ...(d.trade_docs_buyer ?? []), ...(d.trade_docs_consignee ?? []),
        ...(d.agreements_buyer ?? []), ...(d.agreements_consignee ?? []),
      ] as VaultShipmentDoc[];
      /* Same id rule the overlay uses: a per-deal row may carry only the
         legacy `sig_req_id`, and a row whose request is still open shows
         "Pending" with no sig_state at all — which is the very row this is
         here to ask about. */
      const waiting = docs
        .map(x => Number((x as any).signature_request_id ?? (x as any).sig_req_id ?? 0))
        .filter((sid, i) => {
          if (!(sid > 0)) return false;
          const st = String((docs[i] as any).sig_state ?? '').toLowerCase();
          if (st) return st === 'inprogress';
          return String(docs[i].status ?? '').toLowerCase() === 'pending';
        });
      if (waiting.length === 0) continue;
      leadIds.push(Number(d.id));
      waiting.forEach(sid => openIds.push(sid));
    }
    // One pass per set of open requests — not on every re-render of the vault.
    const key = `${customer.db_id}:${openIds.sort((a, b) => a - b).join(',')}`;
    if (openIds.length === 0 || dealSigSynced.current === key) return;
    dealSigSynced.current = key;

    let cancelled = false;
    void syncDealSignatures(
      (leadId) => api.get('/clm/signature-requests', { params: { lead_id: leadId, sync: 1 } })
        .then(r => (Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : [])),
      leadIds,
      openIds,
    ).then(({ rows, settled }) => {
      if (cancelled || rows.length === 0) return;
      setSignatureRows(cur => {
        const byId = new Map(cur.map(r => [Number(r.id), r]));
        rows.forEach(r => byId.set(Number(r.id), r));
        return Array.from(byId.values());
      });
      if (settled) void reloadVault();
    });
    return () => { cancelled = true; };
  }, [open, customer?.db_id, vaultLive, reloadVault]);

  useEffect(() => {
    if (!open || !customer?.db_id) { setSignatureRows([]); return; }
    let cancelled = false;
    api.get('/clm/signature-requests', {
      params: { party_id: customer.db_id, model_name: 'Customer', sync: 1 },
    })
      .then(r => {
        if (cancelled) return;
        const rows = Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : [];
        setSignatureRows(rows);
      })
      .catch(() => { if (!cancelled) setSignatureRows([]); });
    return () => { cancelled = true; };
  }, [open, customer?.db_id]);

  const vault: VaultData | null = useMemo(() => {
    if (!customer) return null;
    const base = withoutInactiveGaps(data ?? vaultLive ?? EMPTY_VAULT);
    const sigRows            = signatureRequestsToVaultDocs(signatureRows);
    const baseSegmentTd      = (base.trade_documents ?? []) as VaultDoc[];
    const mergedTd           = mergeTradeDocuments(baseSegmentTd as any, sigRows, 'buyer') as unknown as VaultDoc[];
    const overlaidShipments = overlayShipmentSigStatus(base.shipment_agreements ?? [], signatureRows);
    return {
      ...base,
      trade_documents: mergedTd as typeof base.trade_documents,
      shipment_agreements: overlaidShipments as typeof base.shipment_agreements,
    };
  }, [customer, data, vaultLive, signatureRows]);

  const handleExportAll = async () => {
    if (!vault || !customer || exporting) return;
    setExporting(true);
    try {
      const fmtDate = (d?: string | null) => (d && d !== 'N/A') ? d : '';
      const docRow = (d: VaultDoc, i: number) => ({
        '#':                  i + 1,
        'Doc Code':           d.doc_code || '',
        'Document Name':      d.name || '',
        'Reference / Number': d.reference || '',
        'Issuing Authority':  d.authority || '',
        'Issue Date':         fmtDate(d.issue_date),
        'Expiry':             fmtDate(d.expiry),
        'Status':             d.status || '',
        'Attachment':         d.attachment || '',
        'Attachment URL':     d.attachment_url || '',
      });
      const shipmentRow = (s: VaultShipmentRow, i: number) => ({
        '#':                 i + 1,
        'Shipment ID':       s.shipment_id || '',
        'Opportunity ID':    s.opportunity_id || '',
        'Customer':          s.customer || '',
        'Country':           s.country || '',
        'Due Diligence':     s.due_dil?.ratio || '',
        'KYC':               s.kyc?.ratio || '',
        'Trade Licence':     s.trade_lic?.ratio || '',
        'Trade Docs':        s.trade_docs?.ratio || '',
        'Agreement':         s.agreement?.ratio || '',
        'Risk':              s.risk || '',
        'Customer = Consignee': s.buyer_is_consignee ? 'Yes' : 'No',
      });

      const summary = [
        { Field: 'Customer ID',           Value: customer.id },
        { Field: 'Company',               Value: customer.company },
        { Field: 'Risk',                  Value: customer.risk ?? 'Low' },
        { Field: 'Type',                  Value: customer.type || '' },
        { Field: 'Segment',               Value: customer.segment || '' },
        { Field: 'Country',               Value: customer.country || '' },
        { Field: 'Contact',               Value: customer.contact || '' },
        { Field: 'Total Documents',       Value: vault.total_documents },
        { Field: 'Verified / Signed',     Value: vault.verified_signed },
        { Field: 'Pending',               Value: vault.pending },
        { Field: 'Company Due Diligence', Value: vault.company_dd_count },
        { Field: 'Owner KYC',             Value: vault.owner_kyc_count },
        { Field: 'Trade Licenses',        Value: vault.trade_license_count },
        { Field: 'Trade Documents',       Value: vault.trade_documents_count },
        { Field: 'Shipment Agreements',   Value: vault.total_shipments },
        { Field: 'Last Updated',          Value: vault.last_updated || '' },
        { Field: 'Exported At',           Value: new Date().toLocaleString('en-IN') },
      ];

      const wb = XLSX.utils.book_new();
      const append = (name: string, rows: any[]) => {
        const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ '#': '', 'Document Name': '(no records)' }]);
        XLSX.utils.book_append_sheet(wb, ws, name);
      };

      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Summary');
      append('Company Due Diligence', vault.company_dd.map(docRow));
      append('Owner KYC',             vault.owner_kyc.map(docRow));
      append('Trade Licenses',        vault.trade_licenses.map(docRow));
      append('Trade Documents',       vault.trade_documents.map(docRow));
      const shipRows = vault.shipment_agreements.map(shipmentRow);
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(shipRows.length ? shipRows : [{ '#': '', 'Shipment ID': '(no records)' }]),
        'Shipment Agreements'
      );

      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const stamp = new Date().toISOString().slice(0, 10);
      const safeId = (customer.id || 'customer').replace(/[^A-Za-z0-9_-]/g, '_');
      saveAs(
        new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        `EvidenceVault_${safeId}_${stamp}.xlsx`,
      );

      const totalRows = vault.company_dd.length + vault.owner_kyc.length
                      + vault.trade_licenses.length + vault.trade_documents.length
                      + vault.shipment_agreements.length;
      toast.success('Exported', `${totalRows} record${totalRows === 1 ? '' : 's'} across 6 sheets.`);
    } catch (err: any) {
      toast.error('Export failed', err?.message || 'Could not generate the Excel file.');
    } finally {
      setExporting(false);
    }
  };

  if (!open || !customer || !vault) return null;

  const docsForTab: VaultDoc[] = tab === 'company-dd' ? vault.company_dd
    : tab === 'owner-kyc'      ? vault.owner_kyc
    : tab === 'trade-licenses' ? vault.trade_licenses
    : tab === 'trade-documents' ? vault.trade_documents
    : [];
  const isUploaded = (d: VaultDoc) => !!(d.attachment_url || (d.attachment && d.attachment !== '—'));

  const tabMeta = TABS.find(t => t.key === tab) ?? TABS[0];

  const dealRows = shipment ? vault.shipment_agreements.filter(r => r.shipment_id === shipment.shp) : vault.shipment_agreements;

  const ratioTotal = (ratio: string) => { const p = (ratio || '').split('/'); return parseInt(p[1] ?? p[0], 10) || 0; };
  const shipmentDocCount = (key: 'trade_docs' | 'agreement') =>
    dealRows.reduce((acc, r) => acc + ratioTotal(r[key].ratio), 0);
  const tabCount = (t: typeof TABS[number]): number =>
    t.key === 'trade-documents'     ? shipmentDocCount('trade_docs') + shipmentDocCount('agreement')
    : t.key === 'shipment-agreements' ? shipmentDocCount('agreement')
    : (vault[t.countKey] as number);

  const stdAll   = [...vault.company_dd, ...vault.owner_kyc, ...vault.trade_licenses];
  const stdTotal = stdAll.length;
  const stdUp    = stdAll.filter(isUploaded).length;
  const stdPend  = stdTotal - stdUp;

  const caseDocs = caseDocStats(dealRows);
  const eqDeals  = partySplit(dealRows, true);
  const neqDeals = partySplit(dealRows, false);

  const showSkeleton = loading && !vaultLive && !data;

  const catSplit = (rows: VaultDoc[]) => { const up = rows.filter(isUploaded).length; return { done: up, open: rows.length - up }; };
  const openTab = (t: TabKey) => { if (!uploading) setTab(t); };
  const segItems: SegmentItem[] = vaultLive?.segment_rows?.length
    ? vaultLive.segment_rows
    : String(customer.segment ?? '').split(',').map(x => x.trim()).filter(Boolean).map(name => ({ name }));
  const riskName = (customer.risk ?? '').replace(/\s*risk$/i, '').trim();
  const riskTone = (/high/i.test(riskName) ? 'hi' : /med/i.test(riskName) ? 'md' : 'lo') as VaultRiskTone;
  const location = [customer.contactCity, customer.country].filter(Boolean).join(', ');
  const dealNeq = shipmentFilter === 'buyer-neq-consignee';
  const pendingFor = (leadId: number) => {
    const a = shipSend;
    return a && a.leadId === leadId ? { doc: a.doc, party: a.party } : null;
  };
  const caseRows: VaultCaseRow[] = dealRows.map(r => ({
    deal: {
      id: r.id,
      shipment: r.has_shipment === false ? null : r.shipment_id,
      shipmentDate: vaultDay(r.shipment_date),
      opportunity: r.opportunity_id,
      opportunityDate: vaultDay(r.opportunity_date),
      parties: [
        { name: r.customer, code: customer.id, location },
        ...(!r.buyer_is_consignee ? [{ name: r.consignee && r.consignee !== '—' ? r.consignee : '', code: r.consignee_code, location: r.consignee_location }] : []),
      ],
      ratios: vaultDealRatios(r),
    },
    docs: {
      buyer: [...(r.trade_docs_buyer ?? []), ...(r.agreements_buyer ?? [])],
      consignee: [...(r.trade_docs_consignee ?? []), ...(r.agreements_consignee ?? [])],
      buyerName: r.customer,
      consigneeName: r.consignee,
      buyerIsConsignee: r.buyer_is_consignee,
      onSend: (doc, party) => setShipSend({ leadId: r.id, doc, party }),
      onBulkSend: (docs, party) => { if (docs.length) setShipSend({ leadId: r.id, doc: docs[0], docs, party }); },
      pendingSend: pendingFor(r.id),
      onSigSettled: () => { void reloadVault(); void reloadSignatures(); },
      context: r.shipment_id && r.shipment_id !== '—' ? r.shipment_id : r.opportunity_id,
    } satisfies VaultDealDocsProps,
  }));
  const caseById = new Map(caseRows.map(c => [c.deal.id, c]));
  const dealList: VaultDealRow[] = caseRows.filter(c => vaultDealInMode(shipmentFilter, c.docs.buyerIsConsignee)).map(c => c.deal);
  const selectMode = (m: VaultDealMode) => {
    if (m === shipmentFilter) return;
    setShipmentFilter(m);
    picks.clear();
  };
  const headerTiles: VaultHeaderTile[] = [
    ...(segItems.length ? [{
      key: 'segment', icon: VAULT_ICON.layers, label: 'Segment', text: segItems[0].name,
      extra: <>
        {segItems[0].code && <em>{segItems[0].code}</em>}
        {segItems.length > 1 && (
          <button type="button" className="evv-tile__more" title={`${segItems.length} segments — click to see all`}
            onClick={() => setSegOpen(true)}>
            +{segItems.length - 1} more
          </button>
        )}
      </>,
    }] : []),
    ...(customer.type ? [{ key: 'class', icon: VAULT_ICON.flag, label: 'Classification & Flags', text: customer.type, extra: customer.flag ? <em>{customer.flag}</em> : undefined }] : []),
    ...(riskName ? [{ key: 'risk', icon: VAULT_ICON.shield, label: 'Risk Level', tone: riskTone, text: `${riskName} Risk`, lead: <span className="evv-tile__dot" /> }] : []),
    ...(location ? [{ key: 'loc', icon: VAULT_ICON.mapPin, label: 'Location', text: location }] : []),
    ...(customer.contact ? [{ key: 'contact', icon: VAULT_ICON.user, label: 'Contact Person', text: customer.contact, extra: customer.phone ? <small>{customer.phone}</small> : undefined }] : []),
  ];

  const shp = shipment ? vaultShipmentHeader(shipment, dealRows, headerTiles.find(t => t.key === 'segment')) : null;

  const shipRow = shipSend ? dealRows.find(r => r.id === shipSend.leadId) : undefined;
  const shipCase = shipSend ? caseById.get(shipSend.leadId)?.docs : undefined;
  const shipDeal: ShipSendDeal | null = shipRow ? {
    shipment: shipRow.has_shipment === false ? null : shipRow.shipment_id, shipmentDate: vaultDay(shipRow.shipment_date),
    opportunity: shipRow.opportunity_id, opportunityDate: vaultDay(shipRow.opportunity_date),
    buyer: shipCase?.buyer, consignee: shipCase?.consignee, single: shipCase?.buyerIsConsignee,
  } : null;

  const sendPicked = () => {
    const [first, ...rest] = picks.list.map(p => ({ leadId: p.leadId, doc: p.docs[0], docs: p.docs, party: p.party }));
    if (!first) return;
    sendQueue.current = rest;
    setShipSend(first);
    picks.clear();
  };

  return createPortal(
    <ActionLockProvider>
    <div className="evv-ov" role="dialog" aria-modal="true">
      <div className="evv-drawer" onMouseDown={(e) => e.stopPropagation()}>
        <VaultHeader
          eyebrow={shp?.eyebrow ?? 'Customer Evidence Vault'}
          code={shp?.code ?? customer.id}
          name={shp?.name ?? customer.company}
          mode={shp?.mode}
          tiles={shp?.tiles ?? headerTiles}
          onClose={() => { if (!uploading) onClose(); }}
          closeDisabled={uploading}
          closeTitle={uploading ? 'Please wait — an upload is in progress' : 'Close vault'}
        />

        {showSkeleton ? <VaultSkeleton /> : (<>
        <VaultGroupTabs
          active={group}
          onSelect={selectGroup}
          groups={GROUPS.map(g => ({
            key: g.key, title: g.title, action: g.overview,
            ...(shp && g.key === 'standard' ? { sub: shp.standardSub, subStrong: shp.standardStrong } : { sub: g.sub }),
            icon: g.key === 'standard' ? VAULT_ICON.shieldCheck : VAULT_ICON.clipboardCheck,
            onAction: () => setOverview(g.key),
          }))}
        />

        <VaultStats>
          {group === 'standard' ? (<>
            <VaultStatCard tone="sky"   icon={VAULT_ICON.file}        label="Total Standard Documents" value={stdTotal} total={stdTotal} split={{ done: stdUp, open: stdPend }} />
            <VaultStatCard tone="green" icon={VAULT_ICON.checkCircle} label="Verified / Uploaded"      value={stdUp}    total={stdTotal} status={{ text: stdPend ? 'Non-Compliant' : 'Compliant', bad: stdPend > 0 }} />
            <VaultStatCard tone="rose"  icon={VAULT_ICON.warning}     label="Pending"                  value={stdPend}  total={stdTotal} status={{ text: stdPend ? 'Action needed' : 'All clear', bad: stdPend > 0 }} />
            <VaultStatCard tone="teal"   icon={VAULT_ICON.home}    label="Company Due Diligence" value={vault.company_dd.length}     total={stdTotal} split={catSplit(vault.company_dd)}     onClick={() => openTab('company-dd')} />
            <VaultStatCard tone="violet" icon={VAULT_ICON.owner}   label="Owner KYC"             value={vault.owner_kyc.length}      total={stdTotal} split={catSplit(vault.owner_kyc)}      onClick={() => openTab('owner-kyc')} />
            <VaultStatCard tone="amber"  icon={VAULT_ICON.monitor} label="Trade License"         value={vault.trade_licenses.length} total={stdTotal} split={catSplit(vault.trade_licenses)} onClick={() => openTab('trade-licenses')} />
          </>) : (<>
            {!shipment?.neq && <VaultStatCard tone="sky"    icon={VAULT_ICON.box}         label="Customer = Consignee"         value={eqDeals.n}  total={dealRows.length} split={{ done: eqDeals.done, open: eqDeals.open, doneLabel: 'complete' }}   onClick={shipment ? undefined : () => selectMode('buyer-eq-consignee')} />}
            {(!shipment || shipment.neq) && <VaultStatCard tone="violet" icon={VAULT_ICON.tag}         label="Customer ≠ Consignee"         value={neqDeals.n} total={dealRows.length} split={{ done: neqDeals.done, open: neqDeals.open, doneLabel: 'complete' }} onClick={shipment ? undefined : () => selectMode('buyer-neq-consignee')} />}
            <VaultStatCard tone="teal"   icon={VAULT_ICON.file}        label="Trade Documents & Agreements" value={caseDocs.total} total={caseDocs.total} pct={pctOf(caseDocs.signed, caseDocs.total)}
                           caption={`${caseDocs.signed.toLocaleString()} signed · ${(caseDocs.total - caseDocs.signed).toLocaleString()} pending`}
                           split={{ done: caseDocs.trade, open: caseDocs.agr, doneLabel: 'trade docs', openLabel: 'agreements', plain: true }} />
            <VaultStatCard tone="green"  icon={VAULT_ICON.checkCircle} label="Total Signed"                 value={caseDocs.signed}  total={caseDocs.total} status={{ text: 'Complete' }} />
            <VaultStatCard tone="amber"  icon={VAULT_ICON.clock}       label="Pending for Sign"             value={caseDocs.pending} total={caseDocs.total} status={{ text: caseDocs.pending ? 'Awaiting' : 'All clear' }} />
            <VaultStatCard tone="rose"   icon={VAULT_ICON.send}        label="Not Sent for Signature"       value={caseDocs.notSent} total={caseDocs.total} status={{ text: caseDocs.notSent ? 'Action needed' : 'All clear', bad: caseDocs.notSent > 0 }} />
          </>)}
        </VaultStats>

        {tab === 'trade-documents' && !shipment ? (
          <VaultPartyToggle items={VAULT_DEAL_MODES} active={shipmentFilter} onSelect={selectMode} />
        ) : (
          <MasterSubTabs<TabKey>
            list
            ariaLabel="Document type"
            value={tab}
            onChange={openTab}
            tabs={TABS.filter(t => t.group === group).map(t => ({ key: t.key, label: t.label, icon: t.glyph, count: tabCount(t), disabled: uploading && t.key !== tab }))}
          />
        )}

        {tab === 'trade-documents' ? (
        <div className="evv-body mk-scrollbar">
          <VaultDocSection
            icon={VAULT_ICON.file}
            title={tabMeta.sectionTitle ?? tabMeta.label}
            sub={DEAL_SUB[shipmentFilter]}
            pills={vaultDealPills(dealList)}
            count={dealList.length}
            unit={VAULT_UNIT.shipment}
          >
            <VaultDealTable
              key={shipmentFilter}
              rows={dealList}
              partyCols={dealNeq ? VAULT_DEAL_BOTH_PARTIES : DEAL_PARTIES_EQ}
              ratioCols={VAULT_DEAL_RATIO_COLS}
              empty={<VaultEmpty title={caseRows.length ? 'No shipments in this view' : 'No shipments for this customer yet.'} />}
              renderExpanded={d => {
                const c = caseById.get(d.id);
                return c ? <VaultDealDocs {...c.docs} leadId={d.id} selection={picks.get(d.id)} onSelection={s => picks.pick(d.id, s)} /> : null;
              }}
            />
          </VaultDocSection>
        </div>
        ) : (
        <div className="evv-body mk-scrollbar">
          <VaultDocSection
            icon={tabMeta.glyph}
            title={tabMeta.sectionTitle ?? tabMeta.label}
            sub={sectionSub(tab)}
            pills={vaultStatusPills(docsForTab)}
            count={docsForTab.length}
            unit={VAULT_UNIT.doc}
          >
            <VaultDocTable
              key={tab}
              rows={docsForTab}
              authorityLabel="Issuing Authority"
              renderActions={d => (
                <VaultRowActions doc={d} partyName={customer.company} ownerType="customer" ownerId={customer?.db_id ?? null} category={DOC_CATEGORY[tab] ?? 'dd'}
                                 onReload={reloadVault} onBusyChange={onRowBusyChange} />
              )}
            />
          </VaultDocSection>
        </div>
        )}
        </>)}

        <VaultSelBar count={picks.count} deals={picks.list.length} onClear={picks.clear} onSend={sendPicked} />

        <VaultFooter
          updated={vault.last_updated}
          exportTip="Download every tab (Company DD, Owner KYC, Trade Licenses, Trade Documents, Shipments) as a single .xlsx workbook"
          exporting={exporting}
          uploading={uploading}
          onExport={handleExportAll}
          onClose={() => { if (!uploading) onClose(); }}
        />
      </div>

      <SalesCustomerSendForSignatureModal
        boxSize={{ width: 240, height: 55 }}
        open={Array.isArray(sendDocIds)}
        customer={customer?.db_id ? {
          id:      customer.id,
          db_id:   customer.db_id,
          company: customer.company,
          contact: customer.contact,
        } : null}
        modelName="Customer"
        multiBox
        preselectedDocIds={sendDocIds ?? undefined}
        onClose={() => setSendDocIds(null)}
        onSent={() => { setSendDocIds(null); void reloadSignatures(); }}
      />

      <ShipmentDocSendForSignature
        vault="Customer"
        deal={shipDeal}
        target={shipSend}
        onClose={() => { sendQueue.current = []; setShipSend(null); }}
        onSent={() => { setShipSend(sendQueue.current.shift() ?? null); void reloadVault(); void reloadSignatures(); }}
      />

      {overview === 'standard' && (
        <VaultStdOverview
          code={customer.id}
          name={customer.company}
          rows={[
            ...vault.company_dd.map(doc => ({ doc, cat: 'dd' as const })),
            ...vault.owner_kyc.map(doc => ({ doc, cat: 'kyc' as const })),
            ...vault.trade_licenses.map(doc => ({ doc, cat: 'tl' as const })),
          ]}
          renderActions={({ doc, cat }) => (
            <VaultRowActions doc={doc} partyName={customer.company} ownerType="customer" ownerId={customer?.db_id ?? null} category={cat}
                             onReload={reloadVault} onBusyChange={onRowBusyChange} withDownload />
          )}
          onClose={() => setOverview(null)}
        />
      )}

      {overview === 'case-to-case' && (
        <VaultCaseOverview
          code={customer.id}
          name={customer.company}
          modes={shipment ? CASE_MODES.filter(m => m.key === shipmentFilter) : CASE_MODES}
          initialMode={shipmentFilter}
          rows={caseRows}
          focused={!!shipment}
          onClose={() => setOverview(null)}
        />
      )}

      {segOpen && (
        <PartyInfoPopup kind="seg" who="Customer" code={customer.id} name={customer.company} domestic contacts={[]}
          segs={segItems.map(sg => {
            const st = sg.regulatory_status ?? segStatusOf(sg.name);
            return { name: sg.name, code: sg.code ?? '', reg: st ? (isHighReg(st) ? 'hi' as const : 'lo' as const) : null };
          })}
          zIndex={VAULT_POPUP_Z} onClose={() => setSegOpen(false)} />
      )}
    </div>
    </ActionLockProvider>,
    document.body
  );
}

/* Upload / Re-upload popup for the STANDARD document buckets (Company DD,
 * Owner KYC, Trade Licences).
 *
 * The customer vault used to fire the OS file dialog straight off the Upload
 * button, so the row's dates could never be captured — every upload landed with
 * no issue date and no expiry, and the Expiry column fell back to the segment
 * rule's generic validity text. The supplier vault already had this popup; this
 * is the same control, plus the Issued Date the vault's row shape has always
 * had a slot for (it was hard-coded null until now).
 *
 * Auto Code, Document Name and Issuing Authority stay read-only: they come from
 * the segment rule's master row, and editing them here would let one party's
 * upload disagree with the catalogue every other screen reads. */
function VaultDocUploadPopup({ doc, category, partyName, onClose, onSubmit }: {
  doc: VaultDoc;
  category: 'kyc' | 'dd' | 'tl';
  partyName: string;
  onClose: () => void;
  onSubmit: (f: File, opts: { issueDate?: string; expiryDate?: string }) => void | Promise<void>;
}) {
  const name = doc.name || doc.doc_code || '';
  return (
    <Suspense fallback={<MasterFormWait />}>
      <SegmentRefUploadPopup
        title={UPLOAD_TITLE[category]}
        subtitle={<><MkClip text={name} max={40} />{partyName && <> — <MkClip text={partyName} max={40} /></>}</>}
        row={{ code: doc.reference || doc.doc_code || '', name, authority: doc.authority && doc.authority !== '—' ? doc.authority : null, requirement: doc.requirement === 'M' ? 'M' : 'O' }}
        existing={doc.attachment_url ? {
          file: null, url: resolveFileUrl(doc.attachment_url), name: doc.attachment || 'Attachment',
          expiry: isoDate(doc.expiry_date), issue: isoDate(doc.issue_date),
        } : undefined}
        zIndex={VAULT_POPUP_Z}
        onClose={onClose}
        onSubmit={(f, expiryDate, issueDate) => onSubmit(f, { issueDate, expiryDate })}
      />
    </Suspense>
  );
}


export function VaultRowActions({ doc, partyName, ownerType, ownerId, category, onReload, onBusyChange, withDownload, readOnly }: {
  doc: VaultDoc;
  partyName: string;
  ownerType: 'customer' | 'consignee' | 'supplier';
  ownerId: number | null;
  category: 'kyc' | 'dd' | 'tl';
  onReload: () => Promise<void> | void;
  onBusyChange?: (busy: boolean) => void;
  withDownload?: boolean;
  readOnly?: boolean;
}) {
  const toast = useToast();
  const lock = useActionLock();
  const [busy, setBusy] = useState(false);
  const [trackerOpen, setTrackerOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const rowKey = `row:${category}:${doc.id}`;
  const viewKey = `${rowKey}:view`;
  const certKey = `${rowKey}:cert`;
  const viewBlocked = lock.blocked(viewKey);
  const certBlocked = lock.blocked(certKey);
  const otherRunning = lock.blocked(rowKey);
  const inactive = isInactiveVaultDoc(doc);
  const canReupload = !!ownerId && !!doc.doc_code && !inactive;
  const hasFile = !!doc.attachment;

  const openFile = (url: string, key: string) => { lock.hold(key); window.open(url, '_blank', 'noopener'); };

  const onPick = async (f: File | undefined, opts?: { issueDate?: string; expiryDate?: string }): Promise<boolean> => {
    if (!f || !ownerId || !doc.doc_code) return false;
    if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) {
      toast.error('Unsupported file type', 'Only PDF, JPG or PNG files are allowed. Word / Excel files are not supported.');
      return false;
    }
    if (f.size > 2048 * 1024) {
      toast.error('File too large', 'The file must be 2048 KB (2 MB) or smaller.');
      return false;
    }
    setBusy(true);
    onBusyChange?.(true);
    try {
      const done = await lock.run(rowKey, async () => {
        const fd = new FormData();
        fd.append('category', category);
        fd.append('doc_code', doc.doc_code!);
        fd.append('doc_name', doc.name || doc.doc_code!);
        if (opts?.issueDate)  fd.append('issue_date', opts.issueDate);
        if (opts?.expiryDate) fd.append('expiry_date', opts.expiryDate);
        fd.append('attachment', f);
        await api.post(`/segment-uploads/${ownerType}/${ownerId}`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        await onReload();
        toast.success('Document uploaded', `${f.name} has been attached.`);
        return true;
      });
      return done === true;
    } catch (e: any) {
      toast.error('Upload failed', e?.response?.data?.message || 'The file could not be uploaded. Please try again.');
      return false;
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  };

  const uploadLabel = inactive ? INACTIVE_DOC_TIP
    : !canReupload ? 'Save the record first'
    : busy ? 'Uploading…'
    : otherRunning ? 'Another action is still running'
    : hasFile ? 'Re-upload (replace file)' : 'Upload';

  return (
    <MkActions>
      {doc.attachment_url && (
        <MkAction
          icon={MasterIcon.eyeWide(null)}
          label={viewBlocked ? 'Another document is still opening' : `View ${doc.attachment}`}
          locked={viewBlocked}
          onClick={() => { if (!viewBlocked) openFile(doc.attachment_url!, viewKey); }}
        />
      )}
      {withDownload && doc.attachment_url && (
        <MkAction icon={VAULT_ICON.download} label={`Download ${doc.attachment}`} soft
          onClick={() => void downloadFile(doc.attachment_url, doc.attachment || `${doc.name}.pdf`)} />
      )}
      {!readOnly && (
        <MkAction
          icon={hasFile ? MasterIcon.revert(null) : MasterIcon.upload(null)}
          label={uploadLabel}
          soft={hasFile}
          locked={!canReupload || otherRunning}
          busy={busy}
          onClick={() => { if (canReupload && !otherRunning) setUploadOpen(true); }}
        />
      )}
      {!!doc.signature_request_id && (
        <MkAction
          icon={VAULT_ICON.history}
          label={otherRunning ? 'Another action is still running' : 'Signing activity tracker'}
          soft
          locked={otherRunning}
          onClick={() => { if (!otherRunning) setTrackerOpen(true); }}
        />
      )}
      {doc.certificate_url && (
        <MkAction
          icon={VAULT_ICON.award}
          label={certBlocked ? 'Another document is still opening' : 'Certificate of Completion'}
          soft
          locked={certBlocked}
          onClick={() => { if (!certBlocked) openFile(doc.certificate_url!, certKey); }}
        />
      )}
      {trackerOpen && doc.signature_request_id && (
        <SigningTrackerModal
          sigId={doc.signature_request_id}
          code={doc.doc_code || doc.name || `Doc #${doc.db_id ?? ''}`}
          onClose={() => setTrackerOpen(false)}
          onSettled={() => { void onReload(); }}
        />
      )}
      {uploadOpen && (
        <VaultDocUploadPopup doc={doc} category={category} partyName={partyName} onClose={() => setUploadOpen(false)}
          onSubmit={async (f, opts) => { if (await onPick(f, opts)) setUploadOpen(false); }} />
      )}
    </MkActions>
  );
}

export type ShipSendOwner = { name?: string | null; code?: string | null; email?: string | null; id?: number | null } | null;

export function ShipmentDocSendForSignature({ vault, context, deal, target, pickContact, onPreparing, onClose, onSent }: {
  vault: 'Customer' | 'Consignee';
  context?: string;
  pickContact?: boolean;
  onPreparing?: (on: boolean) => void;
  deal?: ShipSendDeal | null;
  target: { leadId: number | null; doc: VaultShipmentDoc; docs?: VaultShipmentDoc[]; party: ShipmentSendParty; customer?: ShipSendOwner; consignee?: ShipSendOwner } | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const [esign, setEsign] = useState<ShipESign | null>(null);

  useEffect(() => {
    if (!target) { setEsign(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const orgSigns = (d: VaultShipmentDoc) => !d.pi_id && sendableDoc(d);
        const needsOrg = [...(deal?.buyer ?? []), ...(deal?.consignee ?? []), ...(target.docs ?? []), target.doc].some(orgSigns);
        let leadSigs: Promise<SigReqRow[]> | undefined;
        const sigList = () => (leadSigs ??= api.get('/clm/signature-requests', { params: { lead_id: target.leadId } })
          .then(r => (Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : []), () => [] as SigReqRow[]));
        if (pickContact && target.leadId) void sigList();
        const [res, orgRes] = await Promise.all([
          target.leadId ? api.get(`/clm/leads/${target.leadId}/agreement-applicable`) : null,
          needsOrg ? api.get('/clm/ctc-organisations') : null,
        ]);
        if (cancelled) return;
        const orgs: ShipOrg[] = orgRes?.data?.data ?? [];
        const branchId = Number(user?.branch_id || activeBranchParam().branch_id || 0);
        const org = branchId ? orgs.find(o => Number(o.id) === branchId) : orgs.length === 1 ? orgs[0] : undefined;
        const data = res?.data?.data;
        const cust = data?.lead?.customer ?? target.customer;
        const cons = data?.lead?.consignee ?? target.consignee;
        const leadId = target.leadId;
        const notes = 'Please review and sign these documents.';
        const blob = (url: string, body: Record<string, unknown>) => () => api.post(url, body, { responseType: 'blob' }).then(r => r.data as Blob);
        const overrides = (b: VaultDocBody) => ({ content_override: b.content, ...(b.header ? { header_config_override: b.header } : {}), ...(b.footer ? { footer_config_override: b.footer } : {}) });
        const editOf = (url: string, lib: string, base: Record<string, unknown>): VaultESignDoc['edit'] => ({
          load: () => Promise.all([api.get(lib), import('../../../../components/evidence-vault/VaultDocEditor')]).then(([r, m]) => m.vaultDocSource(r.data?.data)),
          render: b => blob(url, { ...base, ...overrides(b) })(),
        });
        const wordOf = (url: string, base: Record<string, unknown>): VaultESignDoc['word'] => b => blob(url, { ...base, format: 'docx', ...(b ? overrides(b) : {}) })();
        const placed = (list: VaultESignBox[] | undefined) => { const l = list ?? []; return l.length > 1 ? { ...l[0], boxes: l } : l[0]; };
        const rolesOf = (side: ShipmentSendParty): ShipRole[] => (side === 'both' ? ['buyer', 'consignee'] : [side]);
        const ownerOf = (side: ShipmentSendParty) => (side === 'consignee' ? cons : cust);
        const modelOf = (side: ShipmentSendParty) => (side === 'consignee' ? 'Consignee' : 'Customer');
        const applicable: any[] = (data?.segments ?? []).flatMap((s: any) => s.agreements ?? []);
        const tradeCode = new Map<number, string>((data?.segments ?? []).flatMap((s: any) => s.trade_documents ?? []).filter((t: any) => t?.db_id && t?.reference).map((t: any) => [Number(t.db_id), String(t.reference)]));
        const reminders = new Map<number, number>();
        [data?.lead?.pi_document, data?.pi_document, ...(data?.segments ?? []).flatMap((s: any) => [...(s.agreements ?? []), ...(s.trade_documents ?? [])])]
          .forEach((x: any) => { const r = x?.signature_request; if (r?.id) reminders.set(Number(r.id), Number(r.reminder_count ?? 0)); });
        const tokensOf = (a: any): ShipRole[] => {
          const t = String(a?.party ?? '').toLowerCase().split(',').map((x: string) => x.trim());
          return (['buyer', 'consignee'] as ShipRole[]).filter(r => t.includes(r));
        };
        const keyOf = (d: VaultShipmentDoc) => (d.pi_id ? `pi:${d.pi_id}` : d.db_id ? `${isAgreement(d) ? 'agreement' : 'trade_doc'}:${d.db_id}` : `n:${docKey(d)}`);
        const lockedWhy = (d: VaultShipmentDoc) => (d.status === 'Signed' ? 'is signed by all parties'
          : d.status === 'Pending' ? 'is sent and awaiting signature'
            : d.status === 'Expired' ? 'has expired' : 'can’t be sent for signature from here');

        const bList = deal?.buyer ?? [];
        const cList = deal?.consignee ?? [];
        const bKeys = new Set(bList.map(docKey));
        const cKeys = new Set(cList.map(docKey));
        let rows: { d: VaultShipmentDoc; side: ShipmentSendParty }[] = deal?.single
          ? (target.party === 'consignee' ? cList : bList).map(d => ({ d, side: target.party }))
          : [
            ...bList.map(d => ({ d, side: (cKeys.has(docKey(d)) ? 'both' : 'buyer') as ShipmentSendParty })),
            ...cList.filter(d => !bKeys.has(docKey(d))).map(d => ({ d, side: 'consignee' as ShipmentSendParty })),
          ];
        if (!rows.length) rows = (target.docs?.length ? target.docs : [target.doc]).map(d => ({ d, side: target.party }));

        const piRow = rows.find(x => x.d.pi_id && sendableDoc(x.d));
        const piSigner = piRow
          ? await api.get('/clm/signature-requests/sales-doc-signers', { params: { doc_kind: 'proforma_invoice', doc_id: piRow.d.pi_id } })
            .then(r => (r.data?.data ?? [])[0] as { name?: string; email?: string } | undefined).catch(() => undefined)
          : undefined;
        if (cancelled) return;

        const sigRow = (id: number) => sigList().then(list => list.find(r => Number(r.id) === id));
        const sentRows = pickContact && target.leadId ? (await sigList()).filter(r => !['draft', 'recalled'].includes(r.status)) : [];
        if (cancelled) return;
        const sentTo = (role: ShipRole): VaultESignSigner | undefined => {
          const s = sentRows.flatMap(r => (r.signers ?? []) as { name?: string; email?: string; role?: string }[]).find(x => x.role === role && x.email);
          return s ? { name: s.name ?? '', email: s.email! } : undefined;
        };
        const entries: ShipEntry[] = rows.map(({ d, side }) => {
          const ok = sendableDoc(d);
          const sigId = sigIdOf(d);
          const sent = sigId ? () => sigRow(sigId).then(row => api.get(`/clm/signature-requests/${sigId}/view-file/${sigDocIndex(row, d)}`, { responseType: 'blob' })).then(r => r.data as Blob) : undefined;
          const agr = isAgreement(d) ? applicable.find(a => a.id === d.db_id) : undefined;
          let roles: ShipRole[] = rolesOf(side);
          let blocked = ok ? undefined : lockedWhy(d);
          const sysUrl = d.pi_id ? `/sales/proforma-invoices/${d.pi_id}/preview-pdf` : isAgreement(d) ? '/clm/signature-requests/agreement-preview' : '/clm/signature-requests/preview';
          const base = d.pi_id ? { signature: true } : isAgreement(d) ? { agreement_id: d.db_id, lead_id: leadId } : { party_id: ownerOf(side)?.id, model_name: modelOf(side), lead_id: leadId, trade_doc_id: d.db_id };
          const system = blob(sysUrl, base);
          let preview = sent && d.status !== 'Signed' ? () => sent().catch(() => system()) : sent;
          let edit: VaultESignDoc['edit'];
          let word: VaultESignDoc['word'];
          if (d.pi_id) {
            roles = ['buyer'];
            if (ok) {
              if (!piSigner?.email) blocked = 'has no customer contact email — add a contact person in the customer master first';
              preview = system;
            }
          } else if (isAgreement(d)) {
            if (agr && tokensOf(agr).length) roles = tokensOf(agr);
            if (ok && !agr) blocked = 'is no longer applicable to this shipment';
            else if (ok && !org) blocked = NO_ORG;
            if (ok && agr) {
              preview = system;
              edit = editOf(sysUrl, `/clm/agreement-library/${d.db_id}`, base);
              word = wordOf(sysUrl, base);
            }
          } else if (ok) {
            if (!org) blocked = NO_ORG;
            preview = system;
            edit = editOf(sysUrl, `/clm/trade-doc-library/${d.db_id}`, base);
            word = wordOf(sysUrl, base);
          }
          const doc: VaultESignDoc = {
            key: keyOf(d),
            title: d.pi_id ? 'Proforma Invoice' : d.name,
            code: d.pi_id ? d.pi_code ?? undefined : isAgreement(d) ? agr?.code ?? undefined : tradeCode.get(d.db_id ?? 0),
            kind: isAgreement(d) ? 'Agreements' : 'Trade Documents',
            tile: d.pi_id ? 'PI' : isAgreement(d) ? 'AGR' : 'TD',
            status: signStatusLabel(d.status),
            tone: STATUS_TONE[d.status] ?? 'red',
            generated: vaultDay(d.generated_at),
            required: !isOptional(d),
            roles: orgSigns(d) ? [ORG, ...roles] : roles,
            placeholderParties: deal?.single ? ['customer', 'consignee'] : roles.map(r => (r === 'consignee' ? 'consignee' : 'customer')),
            needsEmail: orgSigns(d),
            pickSigner: !!d.pi_id,
            blocked,
            locked: d.status === 'Signed' ? 'signed' : !ok && d.status === 'Pending' && sigId ? 'sent' : undefined,
            resend: isResend(d),
            sigId: sigId || undefined,
            reminders: sigId ? reminders.get(sigId) ?? 0 : 0,
            fileStem: vaultDocStem(d),
            preview,
            edit,
            word,
          };
          return { d, side, doc };
        });

        const usesConsignee = entries.some(e => e.doc.roles.includes('consignee'));
        const parties: Record<string, VaultESignParty> = {
          ...(org ? { [ORG]: { name: org.name, email: org.email ?? undefined, kind: 'Our Organization', sourceType: '', sourceId: org.code ?? undefined, isOrg: true } } : {}),
          buyer: { name: cust?.name ?? '⚠ Customer not mapped', email: piSigner?.email ?? cust?.email ?? undefined, kind: 'Customer', sourceType: 'customer', sourceId: cust?.code ?? undefined, sentTo: sentTo('buyer') },
          ...(usesConsignee ? { consignee: { name: cons?.name ?? '⚠ Consignee not mapped', email: cons?.email ?? undefined, kind: 'Consignee', sourceType: 'consignee', sourceId: cons?.code ?? undefined, sentTo: sentTo('consignee') } } : {}),
        };

        const send: ShipESign['send'] = async (docs, signers, boxes, edits) => {
          const editBags = (group: ShipEntry[], keyOf: (e: ShipEntry) => string | number) => {
            const list = group.filter(e => edits[e.doc.key]);
            if (!list.length) return {};
            const bag = (pick: (b: VaultDocBody) => unknown) => Object.fromEntries(list.filter(e => pick(edits[e.doc.key]) !== undefined).map(e => [keyOf(e), pick(edits[e.doc.key])]));
            const header = bag(b => b.header);
            const footer = bag(b => b.footer);
            return {
              content_overrides: bag(b => b.content),
              ...(Object.keys(header).length ? { header_config_overrides: header } : {}),
              ...(Object.keys(footer).length ? { footer_config_overrides: footer } : {}),
            };
          };
          const picked = docs.map(x => entries.find(e => e.doc.key === x.key)).filter((e): e is ShipEntry => !!e);
          const jobs: (() => Promise<number>)[] = [];
          const piBuyer = pickContact && signers.buyer?.email && !(signers.buyer.email === piSigner?.email && signers.buyer.name === cust?.name) ? signers.buyer : null;
          picked.filter(e => e.d.pi_id).forEach(e => jobs.push(async () => {
            await api.post('/clm/signature-requests/sales-doc-send', {
              doc_kind: 'proforma_invoice',
              doc_id: e.d.pi_id,
              lead_id: leadId,
              ...(piBuyer ? { signers: [{ name: piBuyer.name.trim(), email: piBuyer.email.trim(), role: 'buyer', order: 1 }] } : {}),
              document_settings: { [e.d.pi_id!]: { buyer: placed(boxes[e.doc.key]?.buyer) } },
              expiry_days: 30,
              notes,
            });
            return 1;
          }));
          const partyRoles = (e: ShipEntry) => e.doc.roles.filter((r): r is ShipRole => r !== ORG);
          const signersFor = (roles: ShipRole[]) => [...roles, ORG].map((role, i) => ({ name: signers[role].name.trim(), email: signers[role].email.trim(), order: i + 1, role }));
          const boxesFor = (e: ShipEntry, roles: ShipRole[]) => Object.fromEntries([...roles, ORG].map(role => [role, placed(boxes[e.doc.key]?.[role])]));
          const rest = picked.filter(e => !e.d.pi_id);
          const lone: ShipEntry[] = [];
          Array.from(new Set(rest.map(e => e.side))).forEach(side => {
            const roles = rolesOf(side);
            const trade = rest.filter(e => e.side === side && !isAgreement(e.d));
            const agrs = rest.filter(e => e.side === side && isAgreement(e.d));
            const mix = trade.length ? agrs.filter(e => partyRoles(e).join('|') === roles.join('|')) : [];
            lone.push(...agrs.filter(e => !mix.includes(e)));
            if (!trade.length) return;
            const group = [...trade, ...mix];
            jobs.push(async () => {
              const owner = ownerOf(side);
              if (!owner?.id) throw new Error(`${modelOf(side)} is not mapped on this shipment.`);
              const mixing = mix.length > 0;
              const r = await api.post('/clm/signature-requests', {
                trade_doc_ids: trade.map(e => e.d.db_id),
                ...(mixing ? { agreement_ids: mix.map(e => e.d.db_id) } : {}),
                party_id: owner.id,
                model_name: modelOf(side),
                lead_id: leadId,
                signers: signersFor(roles),
                is_sequential: false,
                expiry_days: 30,
                notes,
                document_settings: Object.fromEntries(group.map(e => [mixing ? e.doc.key : e.doc.key.split(':')[1], boxesFor(e, roles)])),
                ...editBags(group, e => (mixing ? e.doc.key : e.d.db_id!)),
              });
              return Number(r.data?.data?.document_count ?? group.length);
            });
          });
          const bySigners = new Map<string, ShipEntry[]>();
          lone.forEach(e => { const k = partyRoles(e).join('|'); bySigners.set(k, [...(bySigners.get(k) ?? []), e]); });
          bySigners.forEach(group => jobs.push(async () => {
            const roles = partyRoles(group[0]);
            const owner = cust?.id ? cust : cons;
            if (!owner?.id) throw new Error('Customer is not mapped on this shipment.');
            await api.post('/clm/signature-requests', {
              agreement_ids: group.map(e => e.d.db_id),
              party_id: owner.id,
              model_name: cust?.id ? 'Customer' : 'Consignee',
              lead_id: leadId,
              signers: signersFor(roles),
              is_sequential: false,
              expiry_days: 30,
              notes,
              document_settings: Object.fromEntries(group.map(e => [e.d.db_id, boxesFor(e, roles)])),
              ...editBags(group, e => e.d.db_id!),
            });
            return group.length;
          }));
          let done = 0;
          for (const job of jobs) {
            try { done += await job(); } catch (err) {
              if (!done) throw err;
              const m = (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (err instanceof Error ? err.message : '');
              throw new Error(`${done} document${done === 1 ? ' was' : 's were'} sent, then the rest failed: ${m || 'please try again'}`);
            }
          }
          return `${done} document${done === 1 ? '' : 's'} sent for signature.`;
        };

        const shipParty = cons?.name ? cons : cust;
        setEsign({
          docs: entries.map(e => e.doc),
          parties,
          active: keyOf(target.doc),
          selected: target.docs?.length ? target.docs.map(keyOf) : [],
          send,
          refs: {
            shipment: deal?.shipment,
            shipmentDate: deal?.shipmentDate ?? vaultDay(data?.lead?.shipment_date),
            opportunity: deal?.opportunity || data?.lead?.code,
            opportunityDate: deal?.opportunityDate ?? vaultDay(data?.lead?.opportunity_date),
            customer: cust ? { name: cust.name, code: cust.code } : null,
            consignee: shipParty ? { name: shipParty.name, code: shipParty.code } : null,
          },
        });

        const sentDocs = entries.filter(e => e.doc.locked && e.doc.sigId && !e.d.pi_id);
        if (!sentDocs.length || !leadId) return;
        const sentOrg = new Map<string, ShipOrg>();
        await Promise.all(sentDocs.map(async e => {
          const s = ((await sigRow(e.doc.sigId!))?.signers as { name?: string; email?: string; role?: string }[] | undefined)?.find(x => x.role === ORG);
          if (s) sentOrg.set(e.doc.key, { id: 0, name: s.name ?? 'Our Organization', email: s.email });
        }));
        if (cancelled || !sentOrg.size) return;
        const first = [...sentOrg.values()][0];
        setEsign(cur => cur && {
          ...cur,
          docs: cur.docs.map(x => (sentOrg.has(x.key) ? { ...x, roles: [ORG, ...x.roles] } : x)),
          parties: { [ORG]: { name: first.name, email: first.email ?? undefined, kind: 'Our Organization', sourceType: '', isOrg: true }, ...cur.parties },
        });
      } catch {
        if (!cancelled) { toast.error('Cannot send', 'Could not load the documents. Please try again.'); onClose(); }
      }
    })();
    return () => { cancelled = true; };
  }, [target]);

  const preparing = !!target && !esign;
  useEffect(() => { onPreparing?.(preparing); }, [preparing, onPreparing]);
  const [shellOff, setShellOff] = useState(false);
  useEffect(() => { setShellOff(false); }, [target]);
  const releaseShell = useCallback(() => setShellOff(true), []);

  return (
    <>
      {target && !shellOff && <ESignShell kicker={`${vault} Evidence Vault · ${context ?? 'Case to Case'}`} zIndex={VAULT_POPUP_Z} onClose={onClose} />}
      {esign && (
        <Suspense fallback={null}>
          <ESignShellRelease onDone={releaseShell} />
          <VaultESignRequest
            zIndex={VAULT_POPUP_Z}
            vault={vault}
            context={context}
            pickContact={pickContact}
            refs={esign.refs}
            docs={esign.docs}
            parties={esign.parties}
            active={esign.active}
            selected={esign.selected}
            onSend={esign.send}
            onClose={() => { setEsign(null); onClose(); }}
            onSent={() => { setEsign(null); onSent(); }}
          />
        </Suspense>
      )}
    </>
  );
}

function sectionSub(tab: TabKey): string {
  switch (tab) {
    case 'company-dd':       return 'Business registration, tax, compliance & identity documents';
    case 'owner-kyc':        return 'Director identity, address proof & personal compliance documents';
    case 'trade-licenses':   return 'Export, import & product-specific trade authorization licenses';
    case 'trade-documents':  return 'Trade documents & agreements raised against each transaction';
    case 'shipment-agreements': return 'Per-shipment compliance matrix grouped by customer-consignee link';
  }
}
