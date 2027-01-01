import { Fragment, Suspense, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SegmentItem } from '../../../../components/ui/SegmentBadge';
import { createPortal } from 'react-dom';

import type JSZipType from 'jszip';
import api from '../../../../api';
import Tooltip from '../../../../components/ui/Tooltip';
import { MasterDatePicker } from '../../../../components/ui/MasterDatePicker';
import { useToast } from '../../../../contexts/ToastContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { signatureRequestsToVaultDocs, mergeTradeDocuments, type SigReqRow } from '../../../../utils/vaultSignatureRows';
import { ActionLockProvider, useActionLock } from '../../../../hooks/useActionLock';
import SalesCustomerSendForSignatureModal from '../../../sales/core-masters/customer/SalesCustomerSendForSignatureModal';
import { poDocumentApi } from '../../purchase-management/order/api/po-api';

import { SegmentRefUploadPopup } from './AddVendorModal';
import { SigningTrackerModal } from '../../../sales/opportunity-pipeline/SigningTrackerModal';
import { isVaultDocUploaded, isVaultDocSigned } from './vaultCounts';
import { withoutInactiveGaps } from '../../../../components/evidence-vault/vaultTypes';
import { supplierSegItems, supplierTypeItems } from './supplierTypes';
import { lazyPage } from '../../../../utils/lazyPage';
import { VaultHeader, type VaultHeaderTile, type VaultRiskTone } from '../../../../components/evidence-vault/VaultHeader';
import { VaultGroupTabs } from '../../../../components/evidence-vault/VaultGroupTabs';
import { VaultStats, VaultStatCard } from '../../../../components/evidence-vault/VaultStatCard';
import { VaultFooter } from '../../../../components/evidence-vault/VaultFooter';
import { VaultSkeleton } from '../../../../components/evidence-vault/VaultSkeleton';
import { VAULT_ICON } from '../../../../components/evidence-vault/vaultIcons';
import { VAULT_POPUP_Z } from '../../../../components/evidence-vault/vaultConfig';
import { VAULT_UNIT, VaultDocSection, vaultStatusPills } from '../../../../components/evidence-vault/VaultDocSection';
import { VaultDocTable } from '../../../../components/evidence-vault/VaultDocTable';
import { VaultStdOverview } from '../../../../components/evidence-vault/VaultStdOverview';
import { MasterSubTabs } from '../../../../components/master-kit/MasterToolbar';
import { VaultRowActions as StdRowActions } from '../../../sales/core-masters/customer/CustomerEvidenceVaultModal';
import './supplier-evidence-vault.css';

const PartyInfoPopup = lazyPage(() => import('../../../sales/core-masters/PartyListKit').then(m => ({ default: m.PartyInfoPopup })));
const NO_TYPE = /^(pending|-|—|n\/a)$/i;

async function fetchVaultBlob(rawUrl: string): Promise<Blob | null> {
  if (!rawUrl) return null;
  if (/segment_doc_uploads\//i.test(rawUrl)) {
    try {
      const res = await api.get('/segment-uploads/download', { params: { url: rawUrl }, responseType: 'blob' });
      return res.data as Blob;
    } catch {}
  }
  try {
    const res = await fetch(resolveFileUrl(rawUrl), { credentials: 'include' });
    if (res.ok) return await res.blob();
  } catch {}
  return null;
}

export type VaultStatus = 'Verified' | 'Pending' | 'Expiring' | 'Signed';

export interface VaultDoc {
  id: number;

  db_id?: number | null;
  /** A Stage 04 row: the purchase order it belongs to and its id on that PO. */
  po_id?: number | null;
  po_doc_id?: number | null;
  /** The PO number — what names the Purchase Order in a signature envelope. */
  po_code?: string | null;
  /** 'purchase_order' marks the PO itself -- it has no CLM library row. */
  doc_kind?: string | null;

  party?: string | null;

  signature_request_id?: number | null;
  sig_state?: string | null;
  name: string;
  reference?: string | null;
  authority?: string | null;
  issue_date?: string | null;
  /** Free text from the master ("Lifetime", "1 Year") OR the uploaded date. */
  expiry?: string | null;
  /** The uploaded expiry alone — null when none is stored. Unambiguous. */
  expiry_date?: string | null;
  attachment?: string | null;

  attachment_url?: string | null;
  status: VaultStatus;

  doc_code?: string | null;

  requirement?: 'M' | 'O' | null;

  certificate_url?: string | null;
}

export interface VaultShipmentRow {
  id: number;
  shipment_id: string;
  opportunity_id: string;
  customer: string;
  country: string;
  due_dil:    { ratio: string; pct: number };
  kyc:        { ratio: string; pct: number };
  trade_lic:  { ratio: string; pct: number };
  trade_docs: { ratio: string; pct: number };
  agreement:  { ratio: string; pct: number };
  risk: 'Compliant' | 'Medium' | 'High';
  buyer_is_supplier: boolean;
}

export interface VaultData {
  /** The supplier's segments by id (code / name / regulatory status). */
  segment_rows?:          SegmentItem[];
  /** The supplier's signing contact (primary address, then primary_email). */
  party_contact?:         { name?: string | null; email?: string | null } | null;
  total_documents:        number;
  verified_signed:        number;
  pending:                number;
  company_dd_count:       number;
  owner_kyc_count:        number;
  trade_license_count:    number;
  trade_documents_count:  number;
  total_shipments:        number;
  company_dd:             VaultDoc[];
  owner_kyc:              VaultDoc[];
  trade_licenses:         VaultDoc[];
  trade_documents:        VaultDoc[];
  shipment_agreements:    VaultShipmentRow[];

  vendor_with_shipment?:    VendorDealRow[];
  vendor_without_shipment?: VendorDealRow[];
  vendor_deal_ratios?:      DealRatios | null;
  last_updated:           string;
  /** The latest upload with its time (ISO 8601); null when nothing is uploaded. */
  last_updated_at?:       string | null;
}

type DealCount = { d: number; t: number };
export interface DealRatios { kyc: DealCount; dd: DealCount; tl: DealCount; td: DealCount; agr?: DealCount }
/** One purchase order inside a shipment (or procurement) row. */
export interface DealPoRow {
  po_id: number;
  po_code: string;
  /** The PO's own procurement reference; null when it was raised without one. */
  procurement_id?: string | null;
  po_date?: string | null;
  po_status?: string;
  po_total?: number;
  currency?: string | null;
  ratios?: DealRatios;
  docs?: VaultDoc[];
  agreements?: VaultDoc[];
}

export interface VendorDealRow {
  sr: number;
  shipment_id?: string;
  procurement_id?: string | null;
  /* Without a shipment there is nothing to group by, so the row IS the purchase
     order and carries its own id, date and paperwork. */
  po_code?: string;
  po_date?: string | null;
  po_status?: string;
  po_total?: number;
  currency?: string | null;
  /* A shipment can carry several purchase orders. The row opens its PO list,
     and each PO opens its own Stage 04 paperwork. */
  pos?: DealPoRow[];
  po_count?: number;
  customer?: string;
  consignee?: string;
  supplier: string;
  ratios: DealRatios;

  docs?: VaultDoc[];

  agreements?: VaultDoc[];
}

export interface SupplierVaultTarget {
  id: string;
  db_id?: number;
  company: string;
  risk?: string;
  segment?: string;

  segments?: string[];
  /** Name + regulatory status, for the Reg-High / Reg-Low badge on the chips. */
  segmentItems?: { name: string; reg?: string | null }[];
  country?: string;

  type?: string;
  contact?: string;
  contactCity?: string;

  email?: string;

  customerId?: string;
}

interface Props {
  open: boolean;
  supplier: SupplierVaultTarget | null;
  onClose: () => void;
  data?: VaultData | null;

  viewOnly?: boolean;

  onVaultChange?: () => void;
}

const VaultViewOnlyCtx = createContext(false);

type TabKey = 'company-dd' | 'owner-kyc' | 'trade-licenses' | 'trade-documents' | 'shipment-agreements';

type GroupKey = 'standard' | 'case-to-case';

/** A Stage 04 row: the purchase order itself, which has no CLM library row. */
const isPoRow = (d: VaultDoc) => d.doc_kind === 'purchase_order' && !!d.po_id && !!d.po_doc_id;
/* A CLM row reports 'inprogress' / 'completed'; a Stage 04 row reports its own
   'sent' / 'signed'. Both mean the same thing, so both are read here. */
const isOutForSign = (d: VaultDoc) => d.sig_state === 'inprogress' || d.sig_state === 'sent';
const isSignedRow  = (d: VaultDoc) =>
  d.status === 'Signed' || d.sig_state === 'completed' || d.sig_state === 'signed';

const VAULT_GLYPHS: Record<string, ReactNode> = {
  shieldCheck:    <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>,
  clipboardCheck: <><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M9 14l2 2 4-4" /></>,
  list:           <><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></>,
  home:           <><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>,
  user:           <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /></>,
  monitor:        <><rect x="2" y="3" width="20" height="14" rx="2" /><line x1="8" y1="21" x2="16" y2="21" /><line x1="12" y1="17" x2="12" y2="21" /></>,
  file:           <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>,
  fileLines:      <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>,
  checkCircle:    <><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></>,
  warning:        <><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>,
  box:            <><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></>,
  truck:          <><rect x="1" y="3" width="15" height="13" rx="1.5" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>,
  tag:            <><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>,
  clock:          <><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>,
  send:           <><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>,
  bell:           <><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>,
};

function Glyph({ d, size, sw = 2.2 }: { d: ReactNode; size: number; sw?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {d}
    </svg>
  );
}

const GROUPS: { key: GroupKey; title: string; sub: string; icon: ReactNode; overview: string }[] = [
  { key: 'standard',     title: 'Standard Documents',                  sub: 'ONE TIME · KYC, DD & LICENSES',      icon: VAULT_GLYPHS.shieldCheck, overview: 'All Standard Document Overview' },
  { key: 'case-to-case', title: 'Case to Case Documents & Agreements', sub: 'PER DEAL · TRADE DOCS & AGREEMENTS', icon: VAULT_GLYPHS.clipboardCheck, overview: 'Send Documents & Agreements for Signature' },
];

const TABS: { key: TabKey; label: string; sectionTitle?: string; icon: ReactNode; countKey: keyof VaultData; group: GroupKey }[] = [
  { key: 'company-dd',          label: 'Company Due Diligence', icon: VAULT_GLYPHS.home,      countKey: 'company_dd_count',       group: 'standard' },
  { key: 'owner-kyc',           label: 'Owner KYC Details',     icon: VAULT_GLYPHS.user,      countKey: 'owner_kyc_count',        group: 'standard' },
  { key: 'trade-licenses',      label: 'Trade Licenses',        icon: VAULT_GLYPHS.monitor,   countKey: 'trade_license_count',    group: 'standard' },
  /* Trade documents and agreements are ONE tab, not two. Both hang off the
     same transaction, so splitting them meant opening the same shipment row
     twice to see the papers that belong to it — and the deal table, its
     ratios and its Complete/Partial/Pending pills were rendered twice over
     the same rows. The sub-table now lists both, each row carrying its own
     category so Send / Remind still target the right library. */
  { key: 'trade-documents',     label: 'Trade Documents & Agreements (Per Transaction)',
                                sectionTitle: 'Trade Documents & Agreements',
                                                                  icon: VAULT_GLYPHS.file,    countKey: 'trade_documents_count',  group: 'case-to-case' },
];

const STD_TAB_ICON: Partial<Record<TabKey, ReactNode>> = { 'company-dd': VAULT_ICON.home, 'owner-kyc': VAULT_ICON.owner, 'trade-licenses': VAULT_ICON.monitor };
const DOC_CATEGORY: Partial<Record<TabKey, 'kyc' | 'dd' | 'tl'>> = { 'company-dd': 'dd', 'owner-kyc': 'kyc', 'trade-licenses': 'tl' };

const EMPTY_VAULT: VaultData = {
  total_documents:         0,
  verified_signed:         0,
  pending:                 0,
  company_dd_count:        0,
  owner_kyc_count:         0,
  trade_license_count:     0,
  trade_documents_count:   0,
  total_shipments:         0,
  company_dd:              [],
  owner_kyc:               [],
  trade_licenses:          [],
  trade_documents:         [],
  shipment_agreements:     [],
  vendor_with_shipment:    [],
  vendor_without_shipment: [],
  vendor_deal_ratios:      null,
  last_updated:            '—',
};


export default function SupplierEvidenceVaultModal({ open, supplier, onClose, data, viewOnly = false, onVaultChange }: Props) {
  const toast = useToast();
  const [tab, setTab] = useState<TabKey>('company-dd');
  const [group, setGroup] = useState<GroupKey>('standard');

  const [infoPop, setInfoPop] = useState<'seg' | 'type' | null>(null);
  // "Sugar · Reg-High" label → its badge status, so chips show name + SegmentBadge.
  const regOf = (label: string) => supplier?.segmentItems?.find(it => label === it.name || label.startsWith(`${it.name} · `))?.reg;
  const nameOf = (label: string) => supplier?.segmentItems?.find(it => label === it.name || label.startsWith(`${it.name} · `))?.name ?? label;

  const [overview, setOverview] = useState<GroupKey | null>(null);
  const [overviewPage, setOverviewPage] = useState(1);

  /* Case to Case overview drill-down: the deal whose documents are on screen
     (null = the shipment / procurement picker), the rows ticked inside it, and
     the signing tracker opened from a row. */
  const [ovDeal, setOvDeal] = useState<string | null>(null);
  const [ovPicked, setOvPicked] = useState<string[]>([]);
  const [ovTrack, setOvTrack] = useState<{ id: number; code: string } | null>(null);
  /* This overlay renders the lock provider rather than sitting under it, so it
     keeps its own: while a send or a reminder is out the table takes no click,
     and the row it belongs to says which one is working. */
  const [ovBusy, setOvBusy] = useState<string | null>(null);
  const runOv = async (key: string, fn: () => Promise<unknown> | unknown) => {
    if (ovBusy) return;
    setOvBusy(key);
    try { await fn(); } finally { setOvBusy(null); }
  };

  const closeOverview = useCallback(() => {
    setOverview(null);
    setOvDeal(null);
    setOvPicked([]);
  }, []);

  const [shipmentIdMode, setShipmentIdMode] = useState<'with' | 'without'>('with');

  const selectGroup = (g: GroupKey) => {
    setGroup(g);
    const first = TABS.find(t => t.group === g);
    if (first) setTab(first.key);
  };
  const selectTab = (t: typeof TABS[number]) => {
    setTab(t.key);
  };
  const uploadingRef = useRef(0);
  const [uploading, setUploading] = useState(false);
  const onRowBusyChange = useCallback((busy: boolean) => {
    uploadingRef.current = Math.max(0, uploadingRef.current + (busy ? 1 : -1));
    setUploading(uploadingRef.current > 0);
  }, []);
  const openTab = (t: TabKey) => { if (!uploading) setTab(t); };
  const closeVault = () => { if (!uploading) onClose(); };

  const [vaultLive, setVaultLive] = useState<VaultData | null>(null);
  const [loading, setLoading] = useState(false);

  const [exporting, setExporting] = useState(false);

  const [signatureRows, setSignatureRows] = useState<SigReqRow[]>([]);

  const [sendDocIds, setSendDocIds] = useState<number[] | null>(null);
  /* Stage 04 rows in the same envelope. The CLM request knows nothing about a
     purchase order, so each one is told which request carried it — otherwise
     the PO would still read "not sent". */
  const [sendPoRows, setSendPoRows] = useState<{ po: number; doc: number }[]>([]);
  const poRowsOf = (docs: VaultDoc[]) => docs
    .filter(d => d.po_id && d.po_doc_id)
    .map(d => ({ po: d.po_id as number, doc: d.po_doc_id as number }));

  const [sendKind, setSendKind] = useState<'trade' | 'agreement'>('trade');
  /* The Purchase Order has no library row, so it cannot ride the CLM send the
     others use — it goes out through the PO module's own endpoint (CS-414). */
  const [sendRawPo, setSendRawPo] = useState<{ poId: number; docs: VaultDoc[] } | null>(null);
  /* One envelope can carry trade documents, agreements and the purchase order
     together, exactly as Stage 04 sends them. */
  const [sendMixedAgr, setSendMixedAgr] = useState<Array<{ id: number; name: string; code?: string }>>([]);
  const [sendBundlePo, setSendBundlePo] = useState<{ id: number; code: string; name: string; previewUrl: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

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
    setTab('company-dd');
    setGroup('standard');
    setShipmentIdMode('with');

  }, [open, supplier?.db_id]);

  const onVaultChangeRef = useRef(onVaultChange);
  onVaultChangeRef.current = onVaultChange;

  const reloadVault = useCallback(() => {
    if (!supplier?.db_id) return Promise.resolve();
    setLoading(true);
    return api.get(`/segment-uploads/supplier/${supplier.db_id}/vault`)
      .then(r => {
        setVaultLive((r.data?.data ?? null) as VaultData | null);

        onVaultChangeRef.current?.();
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [supplier?.db_id]);

  useEffect(() => {
    if (!open || !supplier?.db_id || data) {
      setVaultLive(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api.get(`/segment-uploads/supplier/${supplier.db_id}/vault`)
      .then(r => { if (!cancelled) setVaultLive((r.data?.data ?? null) as VaultData | null); })
      .catch(() => { if (!cancelled) setVaultLive(null); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, supplier?.db_id, data]);

  const reloadSignatures = useCallback(() => {
    if (!supplier?.db_id) return Promise.resolve();
    return api.get('/clm/signature-requests', {
      params: { party_id: supplier.db_id, model_name: 'Vendor', sync: 1 },
    })
      .then(r => { setSignatureRows(Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : []); })
      .catch(() => {});
  }, [supplier?.db_id]);

  const handleRemind = useCallback(async (doc: VaultDoc) => {
    if (!doc.signature_request_id) return;
    try {
      await api.post(`/clm/signature-requests/${doc.signature_request_id}/remind`);
      toast.success('Reminder sent', 'The signer has been reminded to sign this document.');
      await reloadSignatures();
    } catch (e: any) {
      toast.error('Could not send reminder', e?.response?.data?.message || 'The reminder could not be sent.');
    }
  }, [reloadSignatures, toast]);

  /* A purchase order row sends on its own: no library id to raise a CLM
     request against, so it takes the PO module's send. */
  /* A PO submitted a moment ago has its row but not yet its PDF — Stage 04
     renders it on demand and so must this, or the preview opens on nothing. */
  const ensurePoPdfs = useCallback(async (docs: VaultDoc[]): Promise<boolean> => {
    const missing = docs.filter(d => isPoRow(d) && !d.attachment_url);
    if (!missing.length) return true;
    try {
      await Promise.all(missing.map(d => api.post(`/p2p/orders/${d.po_id}/documents/${d.po_doc_id}/generate`)));
      return true;
    } catch (e: any) {
      toast.error('Could not prepare the purchase order',
        e?.response?.data?.message || 'Its PDF could not be generated. Try again in a moment.');
      return false;
    }
  }, [toast]);

  const sendPoFromRow = useCallback(async (d: VaultDoc) => {
    if (!isPoRow(d) || !(await ensurePoPdfs([d]))) return;
    setSendRawPo({ poId: d.po_id as number, docs: [d] });
  }, [ensurePoPdfs]);

  /* One selection, one envelope — the routing every send here goes through.
     Trade documents, agreements and the purchase order ride together as they do
     in Stage 04; purchase orders alone take the PO module's own send, having no
     library row to raise a CLM request against. */
  const sendSelection = useCallback(async (rows: { doc: VaultDoc; cat: 'td' | 'agreement' }[]) => {
    if (!rows.length) return;
    const poRows  = rows.filter(r => isPoRow(r.doc));
    const libRows = rows.filter(r => !isPoRow(r.doc));
    if (poRows.length && !(await ensurePoPdfs(poRows.map(r => r.doc)))) return;

    if (!libRows.length) {
      setSendRawPo({ poId: poRows[0].doc.po_id as number, docs: poRows.map(r => r.doc) });
      return;
    }
    const tdIds   = libRows.filter(r => r.cat !== 'agreement').map(r => r.doc.db_id).filter((n): n is number => !!n);
    const agrRows = libRows.filter(r => r.cat === 'agreement');
    const agrIds  = agrRows.map(r => r.doc.db_id).filter((n): n is number => !!n);
    const po      = poRows[0]?.doc ?? null;

    setSendPoRows(poRowsOf(rows.map(r => r.doc)));
    setSendBundlePo(po ? {
      id:         po.po_doc_id as number,
      code:       po.po_code || po.doc_code || '',
      name:       `Purchase Order · ${po.po_code || po.doc_code || ''}`,
      previewUrl: `/p2p/orders/${po.po_id}/documents/${po.po_doc_id}/download`,
    } : null);

    // Agreements alone keep the agreement envelope they have always used.
    if (!tdIds.length && !po) {
      setSendKind('agreement');
      setSendMixedAgr([]);
      setSendDocIds(agrIds);
      return;
    }
    setSendKind('trade');
    setSendMixedAgr(agrRows.map(r => ({
      id: r.doc.db_id as number, name: r.doc.name, code: r.doc.doc_code ?? undefined,
    })));
    setSendDocIds(tdIds);
  }, [ensurePoPdfs]);

  useEffect(() => {
    if (!open || !supplier?.db_id) { setSignatureRows([]); return; }
    let cancelled = false;
    api.get('/clm/signature-requests', {
      params: { party_id: supplier.db_id, model_name: 'Vendor', sync: 1 },
    })
      .then(r => {
        if (cancelled) return;
        const rows = Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : [];
        setSignatureRows(rows);
      })
      .catch(() => { if (!cancelled) setSignatureRows([]); });
    return () => { cancelled = true; };
  }, [open, supplier?.db_id]);

  useEffect(() => {
    if (!open || !supplier?.db_id) return;
    const onBack = () => { if (document.visibilityState === 'visible') void reloadSignatures(); };
    window.addEventListener('focus', onBack);
    document.addEventListener('visibilitychange', onBack);
    return () => {
      window.removeEventListener('focus', onBack);
      document.removeEventListener('visibilitychange', onBack);
    };
  }, [open, supplier?.db_id, reloadSignatures]);

  const vault: VaultData | null = useMemo(() => {
    if (!supplier) return null;

    const base = withoutInactiveGaps(data ?? vaultLive ?? EMPTY_VAULT);

    const tradeSigRows       = signatureRequestsToVaultDocs(signatureRows.filter(r => (r.document_type ?? 'trade_doc') !== 'agreement'));
    const agrSigRows         = signatureRequestsToVaultDocs(signatureRows.filter(r => r.document_type === 'agreement'));
    const sigRows            = tradeSigRows;
    const baseSegmentTd      = (base.trade_documents ?? []) as VaultDoc[];
    const mergedTd           = mergeTradeDocuments(baseSegmentTd as any, sigRows, 'supplier', supplier.type) as unknown as VaultDoc[];
    const baseSegmentSigned  = baseSegmentTd.filter(r => r.status === 'Verified' || r.status === 'Signed').length;
    const baseSegmentPending = baseSegmentTd.filter(r => r.status === 'Pending').length;
    const mergedSigned       = mergedTd.filter(r => r.status === 'Verified' || r.status === 'Signed').length;
    const mergedPending      = mergedTd.filter(r => r.status === 'Pending').length;

    const buildSigMap = (rows: ReturnType<typeof signatureRequestsToVaultDocs>) => {
      const m = new Map<number, VaultDoc>();
      for (const s of rows as unknown as VaultDoc[]) {
        if (s.db_id != null && !m.has(s.db_id)) m.set(s.db_id, s);
      }
      return m;
    };
    const sigByDoc = buildSigMap(tradeSigRows);
    const sigByAgr = buildSigMap(agrSigRows);
    const overlayDoc = (d: VaultDoc, map: Map<number, VaultDoc>): VaultDoc => {
      const sig = d.db_id != null ? map.get(d.db_id) : undefined;
      return sig ? {
        ...d,
        status:               sig.status,
        attachment_url:       sig.attachment_url ?? d.attachment_url,
        certificate_url:      sig.certificate_url ?? d.certificate_url,
        signature_request_id: sig.signature_request_id ?? d.signature_request_id,
        sig_state:            sig.sig_state ?? d.sig_state,
      } : d;
    };
    const overlayRows = (rows?: VendorDealRow[]): VendorDealRow[] => (rows ?? []).map(r => {
      const docs       = (r.docs ?? []).map(d => overlayDoc(d, sigByDoc));
      const agreements = (r.agreements ?? []).map(d => overlayDoc(d, sigByAgr));
      const signed = docs.filter(d => d.status === 'Signed').length;
      return { ...r, docs, agreements, ratios: { ...r.ratios, td: { d: signed, t: docs.length } } };
    });

    return {
      ...base,
      trade_documents: mergedTd as typeof base.trade_documents,
      trade_documents_count: mergedTd.length,
      vendor_with_shipment:    overlayRows(base.vendor_with_shipment),
      vendor_without_shipment: overlayRows(base.vendor_without_shipment),

      verified_signed: Math.max(0, (base.verified_signed ?? 0) - baseSegmentSigned) + mergedSigned,
      pending:         Math.max(0, (base.pending ?? 0)         - baseSegmentPending) + mergedPending,
      total_documents: Math.max(0, (base.total_documents ?? 0) - baseSegmentTd.length) + mergedTd.length,
    };
  }, [supplier, data, vaultLive, signatureRows]);

  if (!open || !supplier || !vault) return null;

  /* Recipient for Send for Signature. Most screens that open this vault pass
     no email, so the preview read "—" and the send stopped at "Signer
     required" (QA #139). The vault API returns the supplier's signing
     contact, resolved as the PO send resolves it server-side. */
  const signEmail   = (supplier.email || vaultLive?.party_contact?.email || '').trim() || undefined;
  const signContact = supplier.contact || vaultLive?.party_contact?.name || undefined;

  const handleExportAll = async () => {
    if (!vault || !supplier || exporting) return;

    const everyDoc: VaultDoc[] = [
      ...(vault.company_dd ?? []),
      ...(vault.owner_kyc ?? []),
      ...(vault.trade_licenses ?? []),
      ...(vault.vendor_with_shipment ?? []).flatMap(d => [...(d.docs ?? []), ...(d.agreements ?? [])]),
      ...(vault.vendor_without_shipment ?? []).flatMap(d => [...(d.docs ?? []), ...(d.agreements ?? [])]),
    ];
    if (!everyDoc.some(d => d.attachment_url)) {
      toast.info('Nothing to export', 'There are no uploaded documents in this vault yet.');
      return;
    }
    setExporting(true);
    let added = 0, missing = 0;
    try {
      const sanitize = (s: string) => (s || '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'item';
      const fileNameFor = (d: VaultDoc): string => {
        const fromAttach = d.attachment && d.attachment.trim();
        if (fromAttach) return fromAttach;
        const fromUrl = d.attachment_url ? decodeURIComponent(d.attachment_url.split('/').pop()?.split('?')[0] || '') : '';
        return fromUrl || `${d.name || 'document'}.pdf`;
      };

      const [{ default: JSZip }, { saveAs }] = await Promise.all([
        import('jszip'),
        import('file-saver'),
      ]);
      const zip = new JSZip();

      const addDocs = async (folder: JSZipType, docs: VaultDoc[]) => {
        let i = 0;
        for (const d of docs) {
          i++;
          if (!d.attachment_url) { missing++; continue; }
          const blob = await fetchVaultBlob(d.attachment_url);
          if (!blob) { missing++; continue; }
          folder.file(`${String(i).padStart(2, '0')} - ${sanitize(fileNameFor(d))}`, blob);
          added++;
        }

        if (!docs.some(d => d.attachment_url)) folder.file('(no documents).txt', 'No uploaded documents in this category.');
      };

      const std = zip.folder('Standard')!;
      await addDocs(std.folder('Company Due Diligence')!, vault.company_dd);
      await addDocs(std.folder('Owner KYC Details')!, vault.owner_kyc);
      await addDocs(std.folder('Trade Licenses')!, vault.trade_licenses);

      const ctc = zip.folder('CTC')!;
      const withShip = ctc.folder('With Shipment ID')!;
      const withDeals = vault.vendor_with_shipment ?? [];
      if (withDeals.length === 0) withShip.file('(no shipments).txt', 'No shipment-based deals for this supplier.');
      for (const deal of withDeals) {
        const f = withShip.folder(sanitize(deal.shipment_id || `deal-${deal.sr}`))!;
        await addDocs(f, [...(deal.docs ?? []), ...(deal.agreements ?? [])]);
      }
      const withoutShip = ctc.folder('Without Shipment ID')!;
      const withoutDeals = vault.vendor_without_shipment ?? [];
      if (withoutDeals.length === 0) withoutShip.file('(no procurements).txt', 'No procurement-based deals for this supplier.');
      for (const deal of withoutDeals) {
        const f = withoutShip.folder(sanitize(deal.po_code || deal.procurement_id || `deal-${deal.sr}`))!;
        await addDocs(f, [...(deal.docs ?? []), ...(deal.agreements ?? [])]);
      }

      const blob = await zip.generateAsync({ type: 'blob' });
      const zipName = sanitize(`${supplier.id} ${supplier.company}`);
      saveAs(blob, `${zipName}.zip`);
      toast.success('Exported', `${added} file${added === 1 ? '' : 's'} zipped${missing ? ` · ${missing} had no attachment` : ''}.`);
    } catch {
      toast.error('Export failed', 'Could not build the ZIP. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const docsForTab: VaultDoc[] = tab === 'company-dd' ? vault.company_dd
    : tab === 'owner-kyc'      ? vault.owner_kyc
    : tab === 'trade-licenses' ? vault.trade_licenses
    : tab === 'trade-documents' ? vault.trade_documents
    : [];

  const isUploaded = isVaultDocUploaded;

  const stdAll: VaultDoc[] = [...vault.company_dd, ...vault.owner_kyc, ...vault.trade_licenses];
  const upOf = (rows: VaultDoc[]) => rows.filter(isUploaded).length;
  const stdTotal = stdAll.length;
  const stdUp    = upOf(stdAll);
  const stdPend  = stdTotal - stdUp;

  /* A category card's ring is its upload progress: uploaded / the category's documents, so it
     fills as documents are uploaded and closes when the category is complete. */
  const catSplit = (rows: VaultDoc[]) => {
    const up = upOf(rows);
    return { done: up, open: rows.length - up };
  };

  const dealRows  = shipmentIdMode === 'with' ? (vault.vendor_with_shipment ?? []) : (vault.vendor_without_shipment ?? []);
  const dealDocs  = dealRows.flatMap(r => r.docs ?? []);
  const dealAgrs  = dealRows.flatMap(r => r.agreements ?? []);
  const caseAll   = [...dealDocs, ...dealAgrs];
  const isSigned  = isVaultDocSigned;
  const caseSigned  = caseAll.filter(isSigned).length;
  const caseWaiting = caseAll.filter(d => d.signature_request_id && !isSigned(d)).length;
  /* Whatever is neither signed nor in flight. Counting "has no signature
     request" instead put an already-signed document (signed offline, so no
     request row) under "Not sent", and the three buckets stopped adding up to
     the total the rings are drawn against. */
  const caseUnsent  = Math.max(0, caseAll.length - caseSigned - caseWaiting);

  const withShipCount    = (vault.vendor_with_shipment ?? []).length;
  const withoutShipCount = (vault.vendor_without_shipment ?? []).length;
  /* A deal is "complete" when every one of its four ratios is satisfied. */
  const dealSplit = (rows?: VendorDealRow[]) => {
    const list = rows ?? [];
    const done = (c?: { d: number; t: number }) => (c?.t ?? 0) > 0 && c!.d >= c!.t;
    const complete = list.filter(r => done(r.ratios?.kyc) && done(r.ratios?.dd) && done(r.ratios?.tl) && done(r.ratios?.td)).length;
    return { up: complete, pend: list.length - complete, upLabel: 'complete', pendLabel: 'pending' };
  };
  const docSplit = (rows: VaultDoc[]) => {
    const signed = rows.filter(isSigned).length;
    return { up: signed, pend: rows.length - signed, upLabel: 'signed', pendLabel: 'pending' };
  };
  /** A card's ring and its up / pending line from one split. */
  const progress = (split: { up: number; pend: number; upLabel: string; pendLabel: string }, whole: number) => ({ part: split.up, whole, split });

  const tabMeta = TABS.find(t => t.key === tab)!;

  const tabCount = (t: typeof TABS[number]): number => {
    if (t.group === 'case-to-case') {
      return (shipmentIdMode === 'with' ? (vault.vendor_with_shipment ?? []) : (vault.vendor_without_shipment ?? [])).length;
    }
    return vault[t.countKey] as number;
  };

  const showSkeleton = loading && !vaultLive && !data;

  const segNames = (supplier.segments?.length ? supplier.segments : (supplier.segment ? [supplier.segment] : []))
    .map(s => String(s).trim()).filter(Boolean);
  const segItems: SegmentItem[] = vaultLive?.segment_rows?.length
    ? vaultLive.segment_rows
    : segNames.map(s => ({ name: nameOf(s), regulatory_status: regOf(s) ?? null }));
  const types = (supplier.type ?? '').split(',').map(t => t.trim()).filter(t => t && !NO_TYPE.test(t));
  const riskName = (supplier.risk ?? '').replace(/\s*risk$/i, '').trim();
  const riskTone = (/high|critical/i.test(riskName) ? 'hi' : /med/i.test(riskName) ? 'md' : 'lo') as VaultRiskTone;
  const location = [...new Set([supplier.contactCity, supplier.country].map(x => (x ?? '').trim()).filter(Boolean))].join(', ');
  const moreBtn = (n: number, what: string, kind: 'seg' | 'type') => (
    <button type="button" className="evv-tile__more" title={`${n + 1} ${what} — click to see all`} onClick={() => setInfoPop(kind)}>
      +{n} more
    </button>
  );
  const headerTiles: VaultHeaderTile[] = [
    ...(segItems.length ? [{
      key: 'segment', icon: VAULT_ICON.layers, label: 'Segment', text: segItems[0].name,
      extra: <>{segItems[0].code && <em>{segItems[0].code}</em>}{segItems.length > 1 && moreBtn(segItems.length - 1, 'segments', 'seg')}</>,
    }] : []),
    ...(types.length ? [{
      key: 'type', icon: VAULT_ICON.tag, label: 'Supplier Type', text: types[0],
      extra: types.length > 1 ? moreBtn(types.length - 1, 'supplier types', 'type') : undefined,
    }] : []),
    ...(supplier.customerId ? [{ key: 'linked', icon: VAULT_ICON.owner, label: 'Linked Customer', text: supplier.customerId }] : []),
    ...(riskName ? [{ key: 'risk', icon: VAULT_ICON.shield, label: 'Risk Level', tone: riskTone, text: `${riskName} Risk`, lead: <span className="evv-tile__dot" /> }] : []),
    ...(location ? [{ key: 'loc', icon: VAULT_ICON.mapPin, label: 'Location', text: location }] : []),
    ...(supplier.contact ? [{ key: 'contact', icon: VAULT_ICON.user, label: 'Contact Person', text: supplier.contact }] : []),
  ];

  return createPortal(
    <VaultViewOnlyCtx.Provider value={viewOnly}>
    <ActionLockProvider>
    <div className="evv-ov" role="dialog" aria-modal="true">
      <div className="evv-drawer sev spev" onMouseDown={(e) => e.stopPropagation()}>

        <VaultHeader
          eyebrow="Supplier Evidence Vault"
          code={supplier.id}
          name={supplier.company}
          tiles={headerTiles}
          onClose={closeVault}
          closeDisabled={uploading}
          closeTitle={uploading ? 'Please wait — an upload is in progress' : 'Close vault'}
        />

        {showSkeleton ? <VaultSkeleton /> : (<>

        <VaultGroupTabs
          active={group}
          onSelect={selectGroup}
          groups={GROUPS.map(g => ({
            key: g.key, title: g.title, sub: g.sub, action: g.overview, disabled: g.key === 'case-to-case',
            icon: g.key === 'standard' ? VAULT_ICON.shieldCheck : VAULT_ICON.clipboardCheck,
            onAction: () => { setOverview(g.key); setOverviewPage(1); setOvDeal(null); setOvPicked([]); },
          }))}
        />

        {group === 'standard' ? (
          <VaultStats>
            <VaultStatCard tone="sky"    icon={VAULT_ICON.file}        label="Total Standard Documents" value={stdTotal} total={stdTotal} split={{ done: stdUp, open: stdPend }} />
            <VaultStatCard tone="green"  icon={VAULT_ICON.checkCircle} label="Verified / Uploaded"      value={stdUp}    total={stdTotal} status={{ text: stdPend ? 'Non-Compliant' : 'Compliant', bad: stdPend > 0 }} />
            <VaultStatCard tone="rose"   icon={VAULT_ICON.warning}     label="Pending"                  value={stdPend}  total={stdTotal} status={{ text: stdPend ? 'Action needed' : 'All clear', bad: stdPend > 0 }} />
            <VaultStatCard tone="teal"   icon={VAULT_ICON.home}        label="Company Due Diligence"    value={vault.company_dd.length}     total={stdTotal} split={catSplit(vault.company_dd)}     onClick={() => openTab('company-dd')} />
            <VaultStatCard tone="violet" icon={VAULT_ICON.owner}       label="Owner KYC"                value={vault.owner_kyc.length}      total={stdTotal} split={catSplit(vault.owner_kyc)}      onClick={() => openTab('owner-kyc')} />
            <VaultStatCard tone="amber"  icon={VAULT_ICON.monitor}     label="Trade License"            value={vault.trade_licenses.length} total={stdTotal} split={catSplit(vault.trade_licenses)} onClick={() => openTab('trade-licenses')} />
          </VaultStats>
        ) : (
        <div className="sev-stats">
            {/* Rings are progress: complete transactions / all, signed documents / all, so they fill
                as work is done (they were count / count and always full). */}
            <SevStat tone="slate" icon={VAULT_GLYPHS.box}         label="With Shipment ID Transactions" value={withShipCount}    {...progress(dealSplit(vault.vendor_with_shipment), withShipCount)} />
            <SevStat tone="slate" icon={VAULT_GLYPHS.tag}         label="All Other Transactions"        value={withoutShipCount} {...progress(dealSplit(vault.vendor_without_shipment), withoutShipCount)} />
            <SevStat tone="teal"  icon={VAULT_GLYPHS.file}        label="Total Trade Documents"         value={dealDocs.length} {...progress(docSplit(dealDocs), dealDocs.length)} />
            <SevStat tone="teal"  icon={VAULT_GLYPHS.fileLines}   label="Total Agreements"              value={dealAgrs.length} {...progress(docSplit(dealAgrs), dealAgrs.length)} />
            <SevStat tone="green" icon={VAULT_GLYPHS.checkCircle} label="Total Signed"                  value={caseSigned}  part={caseSigned}  whole={caseAll.length} tag="Complete" />
            <SevStat tone="amber" icon={VAULT_GLYPHS.clock}            label="Pending for Sign"              value={caseWaiting} part={caseWaiting} whole={caseAll.length} tag="Awaiting" />
            <SevStat tone="red"   icon={VAULT_GLYPHS.send}       label="Not Sent for Signature"        value={caseUnsent}  part={caseUnsent}  whole={caseAll.length} tag="Action needed" />
        </div>
        )}

        {group === 'standard' ? (<>
          <MasterSubTabs<TabKey>
            list
            ariaLabel="Document type"
            value={tab}
            onChange={openTab}
            tabs={TABS.filter(t => t.group === 'standard').map(t => ({ key: t.key, label: t.label, icon: STD_TAB_ICON[t.key], count: tabCount(t), disabled: uploading && t.key !== tab }))}
          />
          <div className="evv-body mk-scrollbar">
            <VaultDocSection
              icon={STD_TAB_ICON[tab]}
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
                  <StdRowActions doc={d} partyName={supplier.company} ownerType="supplier" ownerId={supplier.db_id ?? null} category={DOC_CATEGORY[tab] ?? 'dd'}
                                   onReload={reloadVault} onBusyChange={onRowBusyChange} readOnly={viewOnly} />
                )}
              />
            </VaultDocSection>
          </div>
        </>) : (
        <div className="cev-scroll">
          <div className="cev-shp-toggle">
            <button type="button" className={shipmentIdMode === 'with' ? 'is-active' : ''} onClick={() => setShipmentIdMode('with')}>
              <i className="ri-time-line" aria-hidden />With Shipment ID Transactions
            </button>
            <button type="button" className={shipmentIdMode === 'without' ? 'is-active' : ''} onClick={() => setShipmentIdMode('without')}>
              <i className="ri-file-list-2-line" aria-hidden />All Other Transactions (With Procurement ID)
            </button>
          </div>

          <div className="cev-tabs-wrap">
            <div className="cev-tabs">
              {TABS.filter(t => t.group === group).map(t => (
                <button
                  key={t.key}
                  type="button"
                  className={`cev-tab ${tab === t.key ? 'is-active' : ''}`}
                  onClick={() => selectTab(t)}
                >
                  <span className="cev-tab-icon"><Glyph d={t.icon} size={13} /></span>
                  <span className="cev-tab-label">{t.label}</span>
                  <span className="cev-tab-count">{tabCount(t)}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="cev-body">
            <div className="cev-section">
              <div className="cev-section-left">
                <div className="cev-section-icon"><Glyph d={tabMeta.icon} size={16} /></div>
                <div>
                  <div className="cev-section-title">{tabMeta.sectionTitle ?? tabMeta.label}</div>
                  <div className="cev-section-sub">{sectionSub(tab)}</div>
                </div>
              </div>
              <div className="cev-section-right">
                {(() => {
                  const dr = dealRows;
                  const done = (r: VendorDealRow) => (r.ratios?.td?.d ?? 0) + (r.ratios?.agr?.d ?? 0);
                  const all  = (r: VendorDealRow) => (r.ratios?.td?.t ?? 0) + (r.ratios?.agr?.t ?? 0);
                  const cmpl = dr.filter(r => all(r) > 0 && done(r) === all(r)).length;
                  const part = dr.filter(r => done(r) > 0 && done(r) < all(r)).length;
                  const pend = dr.filter(r => done(r) === 0).length;
                  const spill = (txt: string, bg: string, fg: string, bd: string, dot: string, tone: 'ok' | 'warn' | 'bad') => (
                    <span className="cev-deal-spill spev-tone" data-tone={tone} style={{ background: bg, color: fg, border: `1px solid ${bd}` }}><span className="cev-deal-dot" style={{ background: dot }} />{txt}</span>
                  );
                  return (<>
                    {cmpl > 0 && spill(`Complete ${cmpl}`, 'linear-gradient(135deg,#ecfdf5,#d1fae5)', '#059669', '#6ee7b7', '#10b981', 'ok')}
                    {part > 0 && spill(`Partial ${part}`, 'linear-gradient(135deg,#fffbeb,#fef3c7)', '#d97706', '#fcd34d', '#f59e0b', 'warn')}
                    {pend > 0 && spill(`Pending ${pend}`, 'linear-gradient(135deg,#fef2f2,#fee2e2)', '#dc2626', '#fca5a5', '#ef4444', 'bad')}
                    <span className="cev-sec-pill cev-sec-pill-docs">{dr.length} purchase order{dr.length === 1 ? '' : 's'}</span>
                  </>);
                })()}
              </div>
            </div>

            <VendorDealTable key={`${shipmentIdMode}-${tab}`} mode={shipmentIdMode} docKind="both"
                             rows={dealRows}
                             ownerId={supplier?.db_id ?? null} onReload={reloadVault}
                             onSendTradeDoc={(d, category) => { if (d.db_id) { setSendKind(category === 'agreement' ? 'agreement' : 'trade'); setSendPoRows(poRowsOf([d])); setSendDocIds([d.db_id]); } }} onRemindTradeDoc={handleRemind} onSendPoDoc={sendPoFromRow} onBulkSend={(rows) => void sendSelection(rows)} />
          </div>
        </div>
        )}
        </>)}

        <VaultFooter
          updated={vaultUpdatedLabel(vault)}
          exportTip="Download all files as a foldered ZIP"
          exporting={exporting}
          uploading={uploading}
          onExport={handleExportAll}
          onClose={closeVault}
        />
      </div>

      <SalesCustomerSendForSignatureModal
        open={Array.isArray(sendDocIds)}
        /* Bigger signature box for P2P. A supplier's company signature is
           routinely wider than the 150pt default, and Zoho does not shrink
           it to fit — it prints past the field and over the next one. This
           is opt-in so Quotation / PI keep their tuned placements. */
        boxSize={{ width: 240, height: 55 }}
        customer={supplier?.db_id ? {
          id:      supplier.id,
          db_id:   supplier.db_id,
          company: supplier.company,
          contact: signContact,
          email:   signEmail,
        } : null}
        modelName="Vendor"
        multiBox
        sendAsAgreement={sendKind === 'agreement'}
        preselectedDocIds={sendDocIds ?? undefined}
        /* Agreements and the purchase order ticked alongside the trade
           documents ride in this same envelope, as they do in Stage 04. */
        mixedAgreements={sendMixedAgr.length ? sendMixedAgr : undefined}
        bundlePo={sendBundlePo ? { ...sendBundlePo, kind: 'p2p' } : null}
        onClose={() => { setSendDocIds(null); setSendPoRows([]); setSendMixedAgr([]); setSendBundlePo(null); }}
        onSent={(_ids, signatureRequestId) => {
          const rows = sendPoRows;
          setSendDocIds(null);
          setSendPoRows([]);
          setSendMixedAgr([]);
          setSendBundlePo(null);
          setOvPicked([]);
          const tell = async () => {
            if (signatureRequestId && rows.length) {
              const byPo = new Map<number, number[]>();
              for (const r of rows) byPo.set(r.po, [...(byPo.get(r.po) ?? []), r.doc]);
              await Promise.all([...byPo].map(([po, ids]) =>
                poDocumentApi.markSent(po, ids, signatureRequestId).catch(() => undefined)));
            }
            await reloadSignatures();
            await reloadVault();
          };
          void tell();
        }}
      />

      {/* The Purchase Order has no library row: it goes out through the PO
          module's own endpoint, the same call Stage 04 makes. */}
      {sendRawPo && supplier?.db_id && (
        <SalesCustomerSendForSignatureModal
          open
          boxSize={{ width: 240, height: 55 }}
          modelName="Vendor"
          multiBox
          customer={{
            id:      supplier.id,
            db_id:   supplier.db_id,
            company: supplier.company,
            contact: signContact,
            email:   signEmail,
          }}
          rawPdfContext={{
            docId:      sendRawPo.docs[0].po_doc_id as number,
            code:       sendRawPo.docs[0].po_code || sendRawPo.docs[0].doc_code || '',
            title:      sendRawPo.docs[0].name,
            previewUrl: `/p2p/orders/${sendRawPo.poId}/documents/${sendRawPo.docs[0].po_doc_id}/download`,
            docs: sendRawPo.docs.map(d => ({
              docId:      d.po_doc_id as number,
              code:       d.po_code || d.doc_code || '',
              title:      d.name,
              previewUrl: `/p2p/orders/${sendRawPo.poId}/documents/${d.po_doc_id}/download`,
            })),
            sendUrl:      `/p2p/orders/${sendRawPo.poId}/documents/sign`,
            extraPayload: { document_ids: sendRawPo.docs.map(d => d.po_doc_id) },
          }}
          onClose={() => setSendRawPo(null)}
          onSent={() => {
            setSendRawPo(null);
            setOvPicked([]);
            void (async () => { await reloadSignatures(); await reloadVault(); })();
          }}
        />
      )}

      {overview === 'standard' && (
        <VaultStdOverview
          code={supplier.id}
          name={supplier.company}
          rows={[
            ...vault.company_dd.map(doc => ({ doc, cat: 'dd' as const })),
            ...vault.owner_kyc.map(doc => ({ doc, cat: 'kyc' as const })),
            ...vault.trade_licenses.map(doc => ({ doc, cat: 'tl' as const })),
          ]}
          renderActions={({ doc, cat }) => (
            <StdRowActions doc={doc} partyName={supplier.company} ownerType="supplier" ownerId={supplier.db_id ?? null} category={cat}
                           onReload={reloadVault} onBusyChange={onRowBusyChange} readOnly={viewOnly} withDownload />
          )}
          onClose={closeOverview}
        />
      )}

      {overview === 'case-to-case' && (() => {
        type OvCat = 'dd' | 'kyc' | 'tl' | 'td' | 'agreement';
        type OvRow = { doc: VaultDoc; cat: OvCat };
        /* Case to Case is per deal, so one flat list of every trade document
           went ambiguous the moment a supplier had two shipments — the same
           Purchase Order appeared twice with nothing saying which shipment it
           belonged to. The popup asks for the deal first and drills into it;
           `ovDeal` null keeps the picker on screen. Trade documents and
           agreements sit in one list here, exactly as they do in the per
           transaction tab, each row carrying its own category so Resend still
           targets the right library. */
        const dealCode = (v?: string | null) => {
          const t = (v ?? '').trim();
          return t && t !== '—' ? t : '';
        };
        const deals = ([
          ...(vault.vendor_with_shipment ?? []),
          ...(vault.vendor_without_shipment ?? []),
        ]).map((r, i) => {
          const code = dealCode(r.shipment_id) || dealCode(r.po_code) || dealCode(r.procurement_id);
          return {
            key:   code || `deal-${r.sr ?? i}`,
            code,
            label: code || 'SHP-001',
            /* The SUPPLIER, never the customer. This is the supplier's vault:
               who they sold to is the sales side's business, and naming the
               buyer here put a counterparty's identity on a page opened to
               check a supplier's paperwork (QA #40).
               The API still sends customer/consignee — shared with the
               Customer and Consignee vaults, which do need them. */
            title: r.supplier || '—',
            sub:   '',
            rows: [
              ...(r.docs ?? []).map(d => ({ doc: d, cat: 'td' as const })),
              ...(r.agreements ?? []).map(d => ({ doc: d, cat: 'agreement' as const })),
            ] as OvRow[],
          };
        });
        const deal    = deals.find(d => d.key === ovDeal) ?? null;
        const docs: OvRow[] = deal?.rows ?? [];
        const keyed = docs.map((r, i) => ({ ...r, key: `${deal?.key ?? 'std'}-${i}` }));

        const title = deal ? `Case to Case — ${deal.code}` : 'Case to Case Documents & Agreements — Overview';
        const sub = deal
          ? `Trade Documents & Agreements for ${deal.title}`
          : 'Select a shipment to view its Trade Documents & Agreements';

        /* A row with no db_id was never saved against the deal, so there is
           nothing of it to send; the button stays visible and says why. */
        const picked    = keyed.filter(r => ovPicked.includes(r.key));
        const pickedPo  = picked.filter(r => isPoRow(r.doc));
        const pickedLib = picked.filter(r => !isPoRow(r.doc));
        /* Trade documents, agreements and the purchase order ride together —
           but one envelope carries one PO, and a PO alone has no library. */
        const libSaved  = pickedLib.every(r => !!r.doc.db_id);
        const samePo    = new Set(pickedPo.map(r => r.doc.po_id)).size <= 1;
        const canBulk   = !viewOnly && picked.length > 0 && libSaved
          && (pickedLib.length === 0 ? samePo : pickedPo.length <= 1);
        const sendable  = keyed.filter(r => !viewOnly && (!!r.doc.db_id || isPoRow(r.doc))
          && !isOutForSign(r.doc) && !isSignedRow(r.doc));

        const sendDocs = (rows: OvRow[]) => sendSelection(rows.map(r => ({ doc: r.doc, cat: r.cat === 'agreement' ? 'agreement' as const : 'td' as const })));

        void overviewPage;
        return (
          <div className="cev-ov-overlay sev-ov spev-ov" role="dialog" aria-modal="true">
            <div className="cev-ov-card">
              <div className="cev-ov-head">
                <span className="cev-ov-head-icon"><Glyph d={VAULT_GLYPHS.list} size={18} /></span>
                <div className="cev-ov-head-text">
                  <div className="cev-ov-title">{title}</div>
                  <div className="cev-ov-sub">{sub}</div>
                </div>
                {deal && (
                  <button type="button" className="sev-ov-back" onClick={() => { setOvDeal(null); setOvPicked([]); }}>
                    <i className="ri-arrow-left-s-line" aria-hidden /> Back to shipments
                  </button>
                )}
                <button type="button" className="cev-ov-close" onClick={closeOverview} aria-label="Close"><i className="ri-close-line" /></button>
              </div>

              {!deal ? (
                <div className="cev-ov-body">
                  <div className="sev-ov-pick-cap">Select a Shipment / Procurement to view its Trade Documents &amp; Agreements</div>
                  {deals.length === 0 ? (
                    <div className="sev-ov-pick-empty">No shipments or procurements for this supplier yet.</div>
                  ) : (
                    <ul className="sev-ov-picks">
                      {deals.map(d => (
                        <li key={d.key}>
                          <button type="button" className="sev-ov-pick" onClick={() => { setOvDeal(d.key); setOvPicked([]); }}>
                            <span className="sev-ov-pick-code">{d.label}</span>
                            <span className="sev-ov-pick-text">
                              <span className="sev-ov-pick-title">{d.title}</span>
                              {/* No empty "—" line: a deal without a subtitle shows only its name, centred on the badge. */}
                              {d.sub && <span className="sev-ov-pick-sub">{d.sub}</span>}
                            </span>
                            <span className="sev-ov-pick-go" aria-hidden><i className="ri-arrow-right-s-line" /></span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                /* The Customer vault's per-shipment panel (ShipmentDocPanel):
                   same bordered card, teal header row, columns, type tag under
                   the name, Required pill, status pill and .cev-sdp-act buttons. */
                <div className="cev-ov-body" style={{ position: 'relative' }}>
                  {ovBusy && <div className="cev-busy-veil" aria-hidden />}
                  <div className="cev-sdp" style={{ padding: '12px 16px 16px' }}>
                    {keyed.length === 0 ? (
                      <div style={{ padding: '18px', textAlign: 'center', color: '#64748b', fontSize: 12, background: '#fff', border: '1px dashed #a5f3fc', borderRadius: 8 }}>No trade documents or agreements on this deal yet.</div>
                    ) : (
                      <div style={{ background: '#fff', border: '1px solid #d6eef5', borderRadius: 10, overflow: 'hidden' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
                          <thead>
                            <tr style={{ background: 'linear-gradient(90deg,#0e7490,#0891b2)', color: '#fff' }}>
                              <th style={{ padding: '8px 10px', width: 34, textAlign: 'center' }}>
                                <Tooltip label={sendable.length === 0 ? 'Nothing on this deal is awaiting a send' : (picked.length === sendable.length ? 'Clear selection' : 'Select every document that can be sent')}>
                                  <input
                                    type="checkbox"
                                    className="cev-sdp-check"
                                    aria-label="Select all documents"
                                    disabled={sendable.length === 0}
                                    checked={sendable.length > 0 && picked.length === sendable.length}
                                    onChange={(e) => setOvPicked(e.target.checked ? sendable.map(r => r.key) : [])}
                                  />
                                </Tooltip>
                              </th>
                              {['Sr No', 'Document Name', 'Required', 'Status', 'Actions'].map((h) => (
                                <th key={h} style={{ padding: '8px 10px', textAlign: h === 'Document Name' ? 'left' : 'center', fontSize: 9, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {keyed.map((r, i) => {
                              const d = r.doc;
                              /* Already out for signature? Then the action is a
                                 reminder, not a second envelope; signed is done. */
                              const canSend  = !viewOnly && (!!d.db_id || isPoRow(d))
                                && !isOutForSign(d) && !isSignedRow(d);
                              const canRemind = !!d.signature_request_id && isOutForSign(d);
                              const canTrack  = !!d.signature_request_id;
                              const sendLabel = d.signature_request_id ? 'Resend' : 'Send';
                              const rowName   = d.name || '';
                              /* A shipment can carry several purchase orders, and each
                                 one's PO reads "Purchase Order" — the number tells them apart. */
                              const rowSub    = isPoRow(d) ? (d.po_code || d.doc_code || '') : (d.doc_code || '');
                              const isAgr     = r.cat === 'agreement';
                              return (
                                <tr key={r.key} className={ovBusy === `ov:${r.key}` ? 'cev-row-working' : undefined} style={{ borderBottom: '1px solid #ecfeff' }}>
                                  <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                                    <Tooltip label={canSend ? 'Select for bulk send' : (isSignedRow(d) ? 'Already signed' : isOutForSign(d) ? 'Already out for signature' : 'Available once the document is saved against this deal')}>
                                      {/* The span keeps the tooltip alive over a disabled input. */}
                                      <span style={{ display: 'inline-flex' }}>
                                        <input
                                          type="checkbox"
                                          className="cev-sdp-check"
                                          aria-label={`Select ${d.name}`}
                                          disabled={!canSend}
                                          checked={ovPicked.includes(r.key)}
                                          onChange={(e) => setOvPicked(prev => e.target.checked ? [...prev, r.key] : prev.filter(k => k !== r.key))}
                                        />
                                      </span>
                                    </Tooltip>
                                  </td>
                                  <td style={{ padding: '8px 10px', textAlign: 'center', color: '#94a3b8', fontWeight: 700 }}>{i + 1}</td>
                                  <Tooltip label={rowName} disabled={rowName.length <= 35}>
                                    <td style={{ padding: '8px 10px', fontWeight: 700, color: '#0f172a' }}>
                                      {rowName.length > 35 ? rowName.slice(0, 35) + '…' : rowName}
                                      <span style={{ display: 'block', marginTop: 2, fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: isAgr ? '#b45309' : '#0e7490' }}>
                                        {isAgr ? 'Agreement' : (isPoRow(d) ? 'Purchase Order' : 'Trade Document')}{rowSub ? ` · ${rowSub}` : ''}
                                      </span>
                                    </td>
                                  </Tooltip>
                                  <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                                    {d.requirement === 'O'
                                      ? <span className="spev-tone" data-tone="muted" style={{ display: 'inline-flex', alignItems: 'center', padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 700, background: '#f1f5f9', color: '#64748b', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>Optional</span>
                                      : <span className="spev-tone" data-tone="ok" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 800, background: '#dcfce7', color: '#15803d', border: '1px solid #bbf7d0', whiteSpace: 'nowrap' }}>★ Mandatory</span>}
                                  </td>
                                  <td style={{ padding: '8px 10px', textAlign: 'center' }}><DealStatusPill s={evEffectiveStatus(d)} /></td>
                                  <td style={{ padding: '8px 10px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                                    {d.attachment_url && isSignedRow(d) && (
                                      <Tooltip label="View signed document">
                                        <button type="button" aria-label="View" onClick={() => window.open(resolveFileUrl(d.attachment_url!), '_blank', 'noopener')} className="cev-sdp-act cev-sdp-act-view"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg> View</button>
                                      </Tooltip>
                                    )}
                                    {canSend && (
                                      <Tooltip label={sendLabel === 'Send' ? 'Send for signature' : 'Send this document for signature again'}>
                                        <button type="button" aria-label={sendLabel} className="cev-sdp-act cev-sdp-act-send" onClick={() => void runOv(`ov:${r.key}`, () => sendDocs([r]))}>
                                          {sendLabel === 'Send'
                                            ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
                                            : <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" /></svg>}
                                          {' '}{sendLabel}
                                        </button>
                                      </Tooltip>
                                    )}
                                    {canRemind && (
                                      <Tooltip label="Send reminder to the signer">
                                        <button type="button" aria-label="Send Reminder" className="cev-sdp-act cev-sdp-act-remind" onClick={() => void runOv(`ov:${r.key}`, () => handleRemind(d))}>
                                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg> Remind
                                        </button>
                                      </Tooltip>
                                    )}
                                    {canTrack && (
                                      <Tooltip label="View signing timeline">
                                        <button
                                          type="button"
                                          aria-label="Signing activity tracker"
                                          className="cev-sdp-act cev-sdp-act-track"
                                          onClick={() => setOvTrack({ id: d.signature_request_id as number, code: d.doc_code || d.name || deal.label })}
                                        >
                                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><path d="M12 7v5l4 2" /></svg> Track
                                        </button>
                                      </Tooltip>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {/* Bulk send under the table, as the Customer vault has it: the row
                        ticked last is nearest the button, and the table never shifts. */}
                    {picked.length > 0 && (
                      <div className="cev-sdp-bulk">
                        <span className="cev-sdp-bulk-count">{picked.length} of {sendable.length} selected</span>
                        <button type="button" className="cev-sdp-bulk-clear" onClick={() => setOvPicked([])}>Clear</button>
                        <Tooltip label={canBulk
                          ? `Send the ${picked.length} selected document${picked.length > 1 ? 's' : ''} for signature in one envelope`
                          : (!libSaved
                            ? 'One of the ticked rows is not saved against this deal yet'
                            : 'One envelope carries one purchase order — tick just the one')}>
                          <button type="button" className="cev-sdp-bulk-send" disabled={!canBulk}
                                  onClick={() => void runOv('ov:bulk', () => sendDocs(picked))}>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
                            {picked.every(r => !r.doc.signature_request_id) ? 'Send' : 'Resend'} {picked.length} for Signature
                          </button>
                        </Tooltip>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {ovTrack && (
        <SigningTrackerModal sigId={ovTrack.id} code={ovTrack.code} onClose={() => setOvTrack(null)}
          /* Opening the tracker records the finished status, so the overview
             behind it has to be re-read or it keeps its stale "Pending". */
          onSettled={() => { void reloadVault(); void reloadSignatures(); }} />
      )}

      {infoPop && (
        <Suspense fallback={null}>
          <PartyInfoPopup kind={infoPop} who="Supplier" code={supplier.id} name={supplier.company}
            domestic={!supplier.country || /^india$/i.test(supplier.country)} contacts={[]} zIndex={VAULT_POPUP_Z}
            segs={infoPop === 'seg' ? supplierSegItems(segItems.map(sg => ({ name: sg.name, code: sg.code, reg: sg.regulatory_status }))) : []}
            types={infoPop === 'type' ? supplierTypeItems(types) : undefined}
            onClose={() => setInfoPop(null)} />
        </Suspense>
      )}
    </div>
    </ActionLockProvider>
    </VaultViewOnlyCtx.Provider>,
    document.body
  );
}

function SevStat(props: {
  tone: 'slate' | 'teal' | 'green' | 'amber' | 'red';
  icon: ReactNode;
  label: string;
  value: number;
  part?: number;
  whole?: number;
  tag?: string;
  /* `upLabel` / `pendLabel` default to the Standard group's wording
     ("uploaded" / "pending"); the Case-to-Case cards pass their own
     ("complete", "signed") since nothing is uploaded there. */
  split?: { up: number; pend: number; upLabel?: string; pendLabel?: string };
}): ReactNode {
  const whole = props.whole ?? 0;
  const part  = props.part ?? 0;
  const pct   = whole > 0 ? Math.max(0, Math.min(100, Math.round((part / whole) * 100))) : 0;
  return (
    <div className={`sev-stat sev-stat--${props.tone}`}>
      <span className="sev-stat-ico"><Glyph d={props.icon} size={11} /></span>
      {/* The ring always shows: a card with no documents yet gets an empty track (0/0), so the
          six cards keep one layout. */}
      {(
        <span className="sev-stat-dial">
          <svg className="sev-stat-ring" viewBox="0 0 40 40" aria-hidden>
            <circle className="rg-bg" cx="20" cy="20" r="16" pathLength={100} />
            <circle className="rg-fg" cx="20" cy="20" r="16" pathLength={100} transform="rotate(-90 20 20)" strokeDashoffset={100 - pct} />
          </svg>
          <span className="sev-stat-frac">{part}/{whole}</span>
        </span>
      )}
      <div className="sev-stat-label">{props.label}</div>
      <div className="sev-stat-val">{props.value.toLocaleString()}</div>
      {props.split ? (
        <div className="sev-stat-split">
          <span className={`sev-split-up ${props.split.up === 0 ? 'is-zero' : ''}`}>{props.split.up} {props.split.upLabel ?? 'uploaded'}</span>
          <span className={`sev-split-pd ${props.split.pend === 0 ? 'is-zero' : ''}`}>{props.split.pend} {props.split.pendLabel ?? 'pending'}</span>
        </div>
      ) : props.tag ? <div className="sev-stat-tag">{props.tag}</div> : null}
    </div>
  );
}


const EV_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function evParseExpiry(s?: string | null): Date | null {
  if (!s) return null;
  const t = s.trim();
  if (/^(n\/a|—|-|lifetime|varies|)$/i.test(t)) return null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{4})-(\d{2})-(\d{2})/)))          return new Date(+m[1], +m[2] - 1, +m[3]);
  if ((m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)))   return new Date(+m[3], +m[2] - 1, +m[1]);
  if ((m = t.match(/^(\d{1,2})\/(\d{4})$/)))              return new Date(+m[2], +m[1] - 1, 1);
  const d = new Date(t);
  return isNaN(d.getTime()) ? null : d;
}
function evFmtExpiry(s?: string | null): string {
  const d = evParseExpiry(s);
  if (!d) return s && s.trim() && s.trim() !== '-' ? s.trim() : '—';
  return `${String(d.getDate()).padStart(2, '0')}-${EV_MONTHS[d.getMonth()]}-${d.getFullYear()}`;
}

/* Date cell for the Evidence Vault tables. Exported because the Consignee
   vault renders the same columns and must not drift from this.
 *
 * Plain text read as ordinary filler next to the Requirement and Status pills
 * the same row carries, and an em dash for "no date" looked like a rendering
 * gap rather than a stated fact — so the value gets the chip the Customer
 * vault already gives it, and its absence reads N/A, centred.
 *
 * kind="expiry" also tones the chip: already past → red, within 30 days →
 * amber, with the day count on hover. Free-text validity out of the catalogue
 * ("Lifetime", "Varies") parses to no date, so it stays a neutral chip with no
 * tone and no tooltip — it is a rule, not a deadline. */
export function VaultDateBadge({ value, kind = 'issue' }: { value?: string | null; kind?: 'issue' | 'expiry' }) {
  const text = evFmtExpiry(value);
  if (!text || text === '—') return <span className="cev-na">N/A</span>;
  if (kind !== 'expiry') return <span className="cev-date">{text}</span>;

  const due = evParseExpiry(value);
  if (!due) return <span className="cev-date cev-date-expiry">{text}</span>;
  const days = Math.ceil((due.getTime() - Date.now()) / 86400000);
  const tone = days < 0 ? 'pending' : days <= 30 ? 'expiring' : undefined;
  const note = days < 0 ? `Expired ${Math.abs(days)} day(s) ago` : `Expires in ${days} day(s)`;
  return (
    <Tooltip label={note}>
      <span className="cev-date cev-date-expiry" data-status={tone}>{text}</span>
    </Tooltip>
  );
}

function evExpiryIso(s?: string | null): string {
  const d = evParseExpiry(s);
  if (!d) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function evEffectiveStatus(d: VaultDoc): VaultStatus | 'Expired' {
  const exp = evParseExpiry(d.expiry);
  if (exp) { const today = new Date(); today.setHours(0, 0, 0, 0); if (exp < today) return 'Expired'; }
  return d.status;
}

/** "20-Nov-2026, 11:42 AM" from last_updated_at; the date-only last_updated as a fallback. */
function vaultUpdatedLabel(v: { last_updated?: string; last_updated_at?: string | null }): string {
  if (v.last_updated_at) {
    const d = new Date(v.last_updated_at);
    if (!Number.isNaN(d.getTime())) {
      const day = String(d.getDate()).padStart(2, '0');
      const mon = d.toLocaleString('en-US', { month: 'short' });
      const time = d.toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
      return `${day}-${mon}-${d.getFullYear()}, ${time}`;
    }
  }
  return v.last_updated && v.last_updated !== '—' ? v.last_updated : 'No documents uploaded yet';
}

function clipFileName(s: string, max = 42): string {
  if (!s || s.length <= max) return s;
  const dot = s.lastIndexOf('.');
  const ext = dot > 0 && s.length - dot <= 6 ? s.slice(dot) : '';
  return s.slice(0, Math.max(1, max - ext.length - 1)) + '…' + ext;
}

/* Exported so the Consignee vault asks the same question in the same words.
   Its upload used to fire the moment a file was picked, with no expiry — so
   every document it stored had a null expiry_date and the Expiry column beside
   it could only ever read N/A. Two copies of this dialog would have drifted. */
export function VaultReuploadPopup({ doc, category, busy, onClose, onSubmit, className, withIssueDate = false }: {
  doc: VaultDoc;
  category: 'kyc' | 'dd' | 'tl' | 'td' | 'agreement';
  busy: boolean;
  onClose: () => void;
  /** `f` is null on a dates-only re-upload — the stored file is kept. */
  onSubmit: (f: File | null, opts?: { docName?: string; issueDate?: string; expiryDate?: string }) => void | Promise<void>;
  /** Hook for the host vault to retune the dialog — the Consignee vault uses it
   *  to carry its own header colour and width, since each vault's header is a
   *  different gradient and a dialog launched from one should not arrive in
   *  another's. Left off, the Supplier's violet is unchanged. */
  className?: string;
  /** Ask for the document's ISSUE date as well (QA #78, #80).
   *  Opt-in: the Consignee vault turns it on, the Supplier's copy is untouched
   *  until it asks for the same. */
  withIssueDate?: boolean;
}) {
  const toast = useToast();

  const isStd = category === 'kyc' || category === 'dd' || category === 'tl';
  const noExpiry = (s?: string | null) => !s || /^(lifetime|n\/a|—|-|varies|)$/i.test(s.trim());
  /* The dates the API sends back are formatted 'd-M-Y' — "14-Mar-2025" — and
     neither pattern below matches a month spelled in letters, so every saved
     date parsed to '' and the dialog opened blank on a re-upload. Worse for
     Expiry: "13-Mar-2027" is not in the no-expiry list, so the toggle came up
     Yes over an empty picker, and saving then failed on "Expiry required".
     The Date fallback reads that format, so what was stored comes back. */
  const toISO = (s?: string | null) => {
    if (!s) return '';
    const t = s.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    const m = t.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    const d = new Date(t);
    if (isNaN(d.getTime())) return '';
    // Built from the LOCAL parts, not toISOString() — that converts to UTC and
    // can roll the date back a day for anyone east of Greenwich.
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const [file, setFile] = useState<File | null>(null);
  const docName = doc.name || '';
  /* A file is already on record, so this is a re-upload. */
  const isReupload = !!doc.attachment;
  /* `expiry_date` first: `expiry` falls back to the MASTER's free-text validity
     ("1 Year", "Lifetime"), which is not a date. Seeding the picker from it
     produced the worst case on re-upload — "1 Year" is not in the no-expiry
     list, so the toggle came up Yes over an empty picker and Save then failed
     with "Expiry required" on a document that had never had an expiry. */
  const storedExpiry = toISO(doc.expiry_date) || toISO(doc.expiry);
  const [expiryDate, setExpiryDate] = useState(storedExpiry);
  /* On a re-upload the toggle states what is actually stored. On a FIRST
     upload there is nothing stored, so the master's hint is the best guess. */
  const [hasExpiry, setHasExpiry] = useState(
    isStd && (isReupload ? !!storedExpiry : !noExpiry(doc.expiry)),
  );
  const [issueDate, setIssueDate] = useState(toISO(doc.issue_date));
  const todayIso = new Date().toISOString().slice(0, 10);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) {
      toast.error('Unsupported file type', 'Only PDF, JPG or PNG files are allowed.');
      return;
    }
    if (f.size > 2 * 1024 * 1024) {
      toast.error('File too large', f.name + ' exceeds the 2 MB limit.');
      return;
    }
    setFile(f);
  };
  const save = () => {
    /* Re-upload without picking a file = a dates-only correction. Re-selecting
       the identical PDF just to fix a typo in a date is busywork; the server
       keeps the file already on record. A FIRST upload still needs one. */
    if (!file && !isReupload) return;
    if (isStd && hasExpiry && !expiryDate) { toast.error('Expiry required', 'Pick an expiry date or set Expiry to “No”.'); return; }
    // A licence cannot lapse before it was granted. The server enforces this
    // too (after_or_equal:issue_date); this is the immediate answer.
    if (isStd && withIssueDate && issueDate && hasExpiry && expiryDate && expiryDate < issueDate) {
      toast.error('Dates out of order', 'The expiry date cannot be earlier than the issue date.');
      return;
    }
    void onSubmit(file, isStd
      ? { docName, issueDate: withIssueDate ? (issueDate || undefined) : undefined, expiryDate: hasExpiry ? expiryDate : undefined }
      : undefined);
  };
  /* No inline <style> here — CEV_REUP_CSS moved into
     supplier-evidence-vault.css. The className hook stays: it is how the
     Consignee vault recolours this dialog to match its own header. */
  return createPortal(
    <div className={`cev-reup-ov${className ? ` ${className}` : ''}`}>
      <div className="cev-reup-card" role="dialog" aria-modal="true">
        <div className="cev-reup-hd">
          <div className="cev-reup-hd-l">
            <span className="cev-reup-hd-ico"><i className="ri-upload-cloud-2-line" /></span>
            <div>
              <div className="cev-reup-ttl">{(doc.attachment ? 'Re-upload ' : 'Upload ') + (category === 'dd' ? 'Due Diligence' : category === 'kyc' ? 'Owner KYC' : category === 'tl' ? 'Trade License' : '') + ' Document'}</div>
              <div className="cev-reup-sub">{doc.name || doc.doc_code}</div>
            </div>
          </div>
          <button type="button" className="cev-reup-x" onClick={onClose} aria-label="Close" disabled={busy}><i className="ri-close-line" /></button>
        </div>
        {/* Frozen while the upload runs (QA #82) — see the customer vault's
            copy of this popup. */}
        <div className="cev-reup-bd" inert={busy}>
          {isStd && (
            <div className="cev-reup-grid">
              <div className="cev-reup-fld">
                <label>Auto Code</label>
                <div className="cev-reup-ro cev-mono" style={{ color: '#d97706', fontWeight: 700 }}>{doc.reference || doc.doc_code || '—'}</div>
              </div>
              <div className="cev-reup-fld">
                <label>Document Name</label>
                <div className="cev-reup-ro">{doc.name || '—'}</div>
              </div>
              <div className="cev-reup-fld">
                <label>Issuing Authority</label>
                <div className="cev-reup-ro">{doc.authority && doc.authority !== '—' ? doc.authority : '—'}</div>
              </div>
              {/* Issue date — when the document was granted. Optional: plenty
                  of documents carry no meaningful one, and every row already on
                  file predates the field. Capped at today; the future is not a
                  date a certificate can have been issued on. */}
              {withIssueDate && (
                <div className="cev-reup-fld">
                  <label>Issue Date <span className="cev-reup-hint">Optional</span></label>
                  <MasterDatePicker value={issueDate} onChange={setIssueDate} placeholder="Select issue date" maxDate={todayIso} popupClassName="cev-reup-cal" disabled={busy} />
                </div>
              )}
              <div className="cev-reup-fld">
                <label>Expiry <span className="cev-reup-hint">Has an expiry date?</span></label>
                <div className="cev-reup-toggle">
                  <button type="button" className={hasExpiry ? 'on' : ''} disabled={busy} onClick={() => setHasExpiry(true)}>Yes</button>
                  <button type="button" className={!hasExpiry ? 'on' : ''} disabled={busy} onClick={() => { setHasExpiry(false); setExpiryDate(''); }}>No</button>
                </div>
                {/* Floor is the LATER of today and the issue date — an expiry
                    that predates its own issue date is not a valid range.
                    Gated on withIssueDate so a caller that never opted in keeps
                    the floor it always had.
                    popupClassName raises this calendar above the dialog (see
                    .cev-reup-cal); the picker's global z-index is left alone. */}
                {hasExpiry && <div style={{ marginTop: 8 }}><MasterDatePicker value={expiryDate} onChange={setExpiryDate} placeholder="Select expiry date" minDate={withIssueDate && issueDate && issueDate > todayIso ? issueDate : todayIso} popupClassName="cev-reup-cal" disabled={busy} /></div>}
              </div>
              {/* Current File fills the cell beside Expiry.
                  With the Issue Date field on, the grid holds five fields, so
                  the last row had Expiry on the left and an empty cell on the
                  right while this sat full-width underneath. Only in that mode:
                  without Issue Date the grid is four fields in two even rows
                  and there is no gap to fill. */}
              {withIssueDate && doc.attachment && (
                <div className="cev-reup-fld">
                  <label>Current File</label>
                  <a className="cev-reup-cur" href={doc.attachment_url ?? undefined} target="_blank" rel="noreferrer"><i className="ri-file-text-line" /><span>{doc.attachment}</span></a>
                </div>
              )}
            </div>
          )}
          {(!withIssueDate || !isStd) && doc.attachment && (
            <div className="cev-reup-fld">
              <label>Current File</label>
              <a className="cev-reup-cur" href={doc.attachment_url ?? undefined} target="_blank" rel="noreferrer"><i className="ri-file-text-line" /><span>{doc.attachment}</span></a>
            </div>
          )}
          <div className="cev-reup-fld">
            <label>Upload Document {!isReupload && <span className="cev-reup-req">*</span>}</label>
            <input ref={inputRef} type="file" hidden accept=".pdf,.jpg,.jpeg,.png" onChange={e => { pick(e.target.files?.[0] ?? undefined); e.currentTarget.value = ''; }} />
            {/* Locked while the upload is in flight. Cancel and Save already
                were, but the picker was not — so a second file could be chosen
                mid-request, and the dialog would then close having saved the
                first one while showing the second. */}
            <button type="button" className={`cev-reup-drop${file ? ' has' : ''}`} disabled={busy} onClick={() => inputRef.current?.click()}>
              <i className={file ? 'ri-file-check-line' : 'ri-upload-cloud-2-line'} />
              {/* On a re-upload the file is optional, so the prompt says so
                  instead of implying one must be picked before Save works. */}
              <span>{file
                ? file.name
                : isReupload
                  ? 'Replace the file (optional) — JPG / PNG / PDF, max 2 MB'
                  : 'Upload document (JPG / PNG / PDF, max 2 MB)'}</span>
            </button>
          </div>
        </div>
        <div className="cev-reup-ft">
          <button type="button" className="cev-reup-cancel" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="cev-reup-save" disabled={(!file && !isReupload) || busy} onClick={save}>
            {busy ? <><i className="ri-loader-4-line cev-spin" /> Saving…</> : 'Save'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}


/* The Customer vault's status pills: StatusPill for the standard rows and
   ShipmentStatusPill for the per-deal rows — same colours, same shape. */
function DealStatusPill({ s }: { s: VaultStatus | 'Expired' }) {
  const tone = (s === 'Signed' || s === 'Verified')
    ? { fg: '#059669', bg: '#ecfdf5', bd: '#a7f3d0' }
    : (String(s) === 'Declined' || s === 'Expired')
      ? { fg: '#dc2626', bg: '#fef2f2', bd: '#fecaca' }
      : { fg: '#d97706', bg: '#fffbeb', bd: '#fde68a' };
  return (
    <span className="spev-tone" data-tone={(s === 'Signed' || s === 'Verified') ? 'ok' : (String(s) === 'Declined' || s === 'Expired') ? 'bad' : 'warn'}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 800, background: tone.bg, color: tone.fg, border: `1px solid ${tone.bd}`, whiteSpace: 'nowrap' }}>
      ● {s}
    </span>
  );
}

function VaultRowActions({ doc, ownerType, ownerId, category, onReload, onSendTradeDoc, onRemindTradeDoc, onSendPoDoc }: {
  doc: VaultDoc;
  ownerType: 'customer' | 'consignee' | 'supplier';
  ownerId: number | null;
  category: 'kyc' | 'dd' | 'tl' | 'td' | 'agreement';
  onReload: () => Promise<void> | void;
  onSendTradeDoc?: (doc: VaultDoc) => void;
  onRemindTradeDoc?: (doc: VaultDoc) => void | Promise<void>;
  onSendPoDoc?: (doc: VaultDoc) => void;
}) {
  const toast = useToast();
  const viewOnly = useContext(VaultViewOnlyCtx);
  const lock = useActionLock();
  const [reupOpen, setReupOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [trackerOpen, setTrackerOpen] = useState(false);
  /* CS-567: one action at a time across the whole vault. Every button disables
     itself whenever the lock is held by anything other than itself, so a second
     click — on this row or any other — cannot start a second action. */
  const rowKey = `row:${category}:${doc.id}`;
  const viewKey = `${rowKey}:view`;
  const certKey = `${rowKey}:cert`;
  const viewBlocked = lock.blocked(viewKey);
  const certBlocked = lock.blocked(certKey);
  const otherRunning = lock.blocked(rowKey);
  const canTrack = !!doc.signature_request_id;
  const canViewOrDownload = !!doc.attachment_url;
  const canReupload = !!ownerId && !!doc.doc_code;

  const isStdCat = category === 'kyc' || category === 'dd' || category === 'tl';

  /* Read both vocabularies: a Stage 04 row says 'sent' / 'signed' where a CLM
     row says 'inprogress' / 'completed'. */
  const isSigned     = isSignedRow(doc);
  const isInProgress = isOutForSign(doc);

  const isTradeDoc   = (category === 'td' || category === 'agreement') && !!ownerId && !!doc.db_id;
  /* The Purchase Order has no library row, so it sends through its own path. */
  const canSendPo = !viewOnly && isPoRow(doc) && !!onSendPoDoc && !isSigned && !isInProgress;
  const canSend   = !viewOnly && isTradeDoc && !!onSendTradeDoc && !isSigned && !isInProgress;
  /* A reminder acts on the signature REQUEST, not on a library row — so it does
     not need `isTradeDoc`. Requiring it meant the Purchase Order, which has no
     library id, sat out for signature with no way to chase it from here. */
  const canRemind = !!onRemindTradeDoc && isInProgress && !!doc.signature_request_id;

  const remind = async () => {
    if (!onRemindTradeDoc) return;
    setReminding(true);
    try { await lock.run(rowKey, () => onRemindTradeDoc(doc)); } finally { setReminding(false); }
  };

  const onPick = async (f: File | undefined, opts?: { docName?: string; issueDate?: string; expiryDate?: string }): Promise<boolean> => {
    if (!f || !ownerId || !doc.doc_code) return false;

    if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) {
      toast.error('Unsupported file type', 'Only PDF, JPG or PNG files are allowed. Word / Excel files are not supported.');
      return false;
    }
    setBusy(true);
    try {
      const done = await lock.run(rowKey, async () => {
        const fd = new FormData();
        fd.append('category', category);
        fd.append('doc_code', doc.doc_code!);
        fd.append('doc_name', (opts?.docName?.trim()) || doc.name || doc.doc_code!);
        if (opts?.issueDate) fd.append('issue_date', opts.issueDate);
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
    }
  };

  return (
    <div className="cev-row-actions">
      {reupOpen && (isStdCat ? (
        <>

          <style>{'.avm-cp-backdrop{z-index:13000!important;}html div.master-datepicker-popup{z-index:13100!important;}'}</style>
          <SegmentRefUploadPopup
            title={category === 'dd' ? 'DD Document Name' : category === 'kyc' ? 'Owner KYC Document Name' : 'Trade License Document Name'}
            row={{ code: doc.reference || doc.doc_code || '', name: doc.name, authority: doc.authority, requirement: (doc.requirement as 'M' | 'O') || 'M' }}
            existing={doc.attachment ? { file: null, url: doc.attachment_url || '', name: doc.attachment, expiry: evExpiryIso(doc.expiry) || undefined, issue: evExpiryIso(doc.issue_date) || undefined } : undefined}
            onClose={() => setReupOpen(false)}
            onSubmit={async (f, expiryDate, issueDate) => { const ok = await onPick(f, { expiryDate, issueDate }); if (ok) setReupOpen(false); }}
          />
        </>
      ) : (
        <VaultReuploadPopup
          doc={doc}
          category={category}
          busy={busy}
          onClose={() => setReupOpen(false)}
          /* No dates-only save in the supplier vault, so a null file here means
             nothing was picked and there is nothing to do. */
          onSubmit={async (f, opts) => { if (!f) return; const ok = await onPick(f, opts); if (ok) setReupOpen(false); }}
        />
      ))}
      {canSend && (
        <Tooltip label={otherRunning ? 'Another action is still running' : 'Send for signature'}>
          <button
            type="button"
            onClick={() => onSendTradeDoc!(doc)}
            disabled={otherRunning}
            className="cev-row-act cev-row-act-send"
            aria-label="Send for signature"
            style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 28, height: 28, borderRadius: 6,
              background: '#cffafe', color: '#0891b2', border: '1px solid #67e8f9',
              cursor: otherRunning ? 'not-allowed' : 'pointer', opacity: otherRunning ? 0.5 : 1,
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          </button>
        </Tooltip>
      )}
      {canSendPo && (
        <Tooltip label={otherRunning ? 'Another action is still running'
          : doc.signature_request_id ? 'Send the purchase order for signature again' : 'Send the purchase order for signature'}>
          <button
            type="button"
            onClick={() => onSendPoDoc!(doc)}
            disabled={otherRunning}
            className="cev-row-act cev-row-act-send"
            aria-label="Send purchase order for signature"
            style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 28, height: 28, borderRadius: 6,
              background: '#cffafe', color: '#0891b2', border: '1px solid #67e8f9',
              cursor: otherRunning ? 'not-allowed' : 'pointer', opacity: otherRunning ? 0.5 : 1,
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          </button>
        </Tooltip>
      )}
      {canRemind && (
        <Tooltip label={reminding ? 'Sending reminder…' : otherRunning ? 'Another action is still running' : 'Send signing reminder'}>
          <button
            type="button"
            onClick={remind}
            disabled={reminding || otherRunning}
            className="cev-row-act cev-row-act-remind"
            aria-label="Send reminder"
            style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 28, height: 28, borderRadius: 6,
              background: '#fef3c7', color: '#b45309', border: '1px solid #fcd34d',
              cursor: reminding ? 'wait' : otherRunning ? 'not-allowed' : 'pointer',
              opacity: (reminding || otherRunning) ? 0.7 : 1,
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          </button>
        </Tooltip>
      )}
      {canTrack && (
        <Tooltip label={otherRunning ? 'Another action is still running' : 'Signing activity tracker'}>
          <button
            type="button"
            onClick={() => setTrackerOpen(true)}
            disabled={otherRunning}
            className="cev-row-act cev-row-act-track"
            aria-label="Signing activity tracker"
            style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 28, height: 28, borderRadius: 6,
              background: '#ede9fe', color: '#6d28d9', border: '1px solid #ddd6fe',
              cursor: otherRunning ? 'not-allowed' : 'pointer', opacity: otherRunning ? 0.5 : 1,
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
          </button>
        </Tooltip>
      )}
      {trackerOpen && doc.signature_request_id && (
        <SigningTrackerModal
          sigId={doc.signature_request_id}
          code={doc.doc_code || doc.name || `Doc #${doc.db_id ?? ''}`}
          onClose={() => setTrackerOpen(false)}
          /* The tracker asks Zoho and saves the answer, so a request that
             finished since this list was drawn is already recorded by the time
             the timeline renders. Reload on that, or the row keeps saying
             "Pending" beside a tracker saying "Signed & completed". */
          onSettled={() => { void onReload(); }}
        />
      )}
      <Tooltip label={!canViewOrDownload ? 'No attachment yet' : viewBlocked ? 'Another document is still opening' : `View ${clipFileName(doc.attachment ?? '')}`}>
        <a
          href={canViewOrDownload && !viewBlocked ? doc.attachment_url! : undefined}
          target={canViewOrDownload && !viewBlocked ? '_blank' : undefined}
          rel="noreferrer"
          aria-disabled={!canViewOrDownload || viewBlocked}
          className={`cev-row-act cev-row-act-view sev-row-act-txt ${(!canViewOrDownload || viewBlocked) ? 'is-disabled' : ''}`}
          /* The browser opens the tab; the lock is held briefly so a second
             click elsewhere cannot open a document at the same time. */
          onClick={e => {
            if (!canViewOrDownload || viewBlocked) { e.preventDefault(); return; }
            lock.hold(viewKey);
          }}
          aria-label="View"
        >
          {lock.active === viewKey
            ? <svg className="cev-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
            : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>}
          <span>{lock.active === viewKey ? 'Opening…' : 'View'}</span>
        </a>
      </Tooltip>
      {category !== 'td' && category !== 'agreement' && !viewOnly && (
      <Tooltip label={!canReupload ? 'Save the record first' : busy ? 'Uploading…' : otherRunning ? 'Another action is still running' : (doc.attachment ? 'Re-upload (replace file)' : 'Upload')}>
        <button
          type="button"
          disabled={!canReupload || busy || otherRunning}
          onClick={() => setReupOpen(true)}
          className={`cev-row-act cev-row-act-upload sev-row-act-txt ${(!canReupload || busy || otherRunning) ? 'is-disabled' : ''}`}
          aria-label={doc.attachment ? 'Re-upload' : 'Upload'}
        >
          {busy
            ? <svg className="cev-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
            : doc.attachment
              ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
              : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>}
          <span>{doc.attachment ? 'Re-upload' : 'Upload'}</span>
        </button>
      </Tooltip>
      )}

      {doc.certificate_url && (
        <Tooltip label={certBlocked ? 'Another document is still opening' : 'Certificate of Completion'}>
          <a
            href={certBlocked ? undefined : doc.certificate_url}
            target={certBlocked ? undefined : '_blank'}
            rel="noreferrer"
            aria-disabled={certBlocked}
            onClick={e => { if (certBlocked) { e.preventDefault(); return; } lock.hold(certKey); }}
            className="cev-row-act cev-row-act-cert"
            aria-label="Certificate of Completion"
            style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 28, height: 28, borderRadius: 6,
              background: '#cffafe', color: '#0e7490',
              border: '1px solid #67e8f9',
              cursor: certBlocked ? 'not-allowed' : 'pointer', textDecoration: 'none',
              opacity: certBlocked ? 0.5 : 1,
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="8" r="6"/>
              <path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11"/>
            </svg>
          </a>
        </Tooltip>
      )}
    </div>
  );
}


/* The Customer vault's Ratio cell (d/t over its percentage), fed from the
   deal's {d, t} counts. */
function dealFrac(c?: DealCount) {
  const d = c?.d ?? 0, t = c?.t ?? 0;
  const pct = t > 0 ? Math.round((d / t) * 100) : 0;
  return <Ratio r={{ ratio: `${d}/${t}`, pct }} />;
}

/* The Customer vault's party cell (.cev-cust-cell): monogram + name. */
function DealAvatar({ name, grad }: { name: string; grad: string; tag?: string }) {
  return (
    <span className="cev-cust-cell">
      <span className="cev-cust-mono" style={{ background: grad }}>{(name || '—').charAt(0)}</span>
      {name || '—'}
    </span>
  );
}

/** 22-Sep-2026 — the PO's own date, under its id. */
const dealDmy = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

/* The Customer vault's id chip (.cev-chip-pill). */
function DealIdPill({ text }: { text: string }) {
  return <span className="cev-chip-pill">● {text}</span>;
}

/* The Customer vault's ShipmentDocPanel header cell and row. */
const DEAL_SUB_TH: React.CSSProperties = { padding: '8px 10px', fontSize: 9, fontWeight: 800, letterSpacing: '.06em', color: '#fff', textTransform: 'uppercase', whiteSpace: 'nowrap' };
const DEAL_SUB_HEAD: React.CSSProperties = { background: 'linear-gradient(90deg,#0e7490,#0891b2)', color: '#fff' };
const DEAL_SUB_TD: React.CSSProperties = { padding: '8px 10px' };

function dealDocState(d: VaultDoc): { label: string; c: [string, string, string, string] } {
  if (d.sig_state === 'completed' || d.status === 'Signed') return { label: 'Signed', c: ['#ecfdf5', '#059669', '#a7f3d0', '#10b981'] };
  // 'sent' is the Stage 04 word for the same state as CLM's 'inprogress'.
  if (d.sig_state === 'inprogress' || d.sig_state === 'sent') return { label: 'Sent', c: ['#fffbeb', '#d97706', '#fcd34d', '#f59e0b'] };

  if (d.sig_state === 'declined' || d.sig_state === 'rejected') return { label: 'Declined', c: ['#fef2f2', '#b91c1c', '#fecaca', '#ef4444'] };
  if (d.sig_state === 'recalled') return { label: 'Recalled', c: ['#fffbeb', '#92400e', '#fde68a', '#f59e0b'] };
  if (d.status === 'Verified') return { label: 'Verified', c: ['#ecfdf5', '#059669', '#a7f3d0', '#10b981'] };
  return { label: 'Pending', c: ['#fef2f2', '#dc2626', '#fca5a5', '#ef4444'] };
}

/* Rows arrive already tagged with the library they came from, because one
   transaction's list mixes trade documents and agreements. The tag is what
   Send / Remind key off — a shared `category` prop would send an agreement
   into the trade-document library. */
/* A shipment's purchase orders. The shipment row opens this; each PO here opens
   its own Stage 04 documents, so a shipment carrying several POs stays legible. */
function DealPoSubTable({ pos, docKind, ownerId, onReload, onSendTradeDoc, onRemindTradeDoc, onSendPoDoc, onBulkSend }: {
  pos: DealPoRow[];
  docKind: 'trade' | 'agreement' | 'both';
  ownerId: number | null;
  onReload: () => Promise<void> | void;
  onSendTradeDoc?: (doc: VaultDoc, category: 'td' | 'agreement') => void;
  onRemindTradeDoc?: (doc: VaultDoc) => void | Promise<void>;
  onSendPoDoc?: (doc: VaultDoc) => void;
  onBulkSend?: (rows: { doc: VaultDoc; cat: 'td' | 'agreement' }[]) => void;
}) {
  const toast = useToast();
  const countOf = (r: DealPoRow) => (r.docs ?? []).length + (r.agreements ?? []).length;
  const [open, setOpen] = useState<number | null>(pos.length === 1 && countOf(pos[0]) > 0 ? 0 : null);
  /* A PO with nothing marked has nothing to open — the press says why rather
     than sliding out an empty table. */
  const toggle = (i: number, po: DealPoRow) => {
    if (countOf(po) === 0) {
      toast.info(`${po.po_code} has no documents`, 'Nothing was marked necessary or unnecessary on this PO in Stage 04.');
      return;
    }
    setOpen(open === i ? null : i);
  };
  if (pos.length === 0) {
    return (
      <div style={{ padding: 22, textAlign: 'center', fontSize: 12, color: 'var(--dl-muted)' }}>
        No purchase order on this transaction yet.
      </div>
    );
  }
  const money = (n?: number, ccy?: string | null) =>
    n == null ? '—' : `${ccy && ccy !== 'INR' ? ccy + ' ' : '₹'}${Math.round(n).toLocaleString('en-IN')}`;
  return (
    <div className="cev-sdp" style={{ padding: '12px 16px 16px' }}>
    <div style={{ background: '#fff', border: '1px solid #d6eef5', borderRadius: 10, overflow: 'hidden' }}>
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
      <thead>
        <tr style={DEAL_SUB_HEAD}>
          <th style={{ ...DEAL_SUB_TH, width: 34 }} />
          <th style={{ ...DEAL_SUB_TH, textAlign: 'left' }}>Procurement ID</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'left' }}>PO ID</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'left' }}>PO Date</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'left' }}>Status</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'center' }}>PO Value</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'center' }}>Trade Docs</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'center' }}>Agreements</th>
        </tr>
      </thead>
      <tbody>
        {pos.map((po, i) => {
          const isOpen = open === i;
          const nDocs = (po.docs ?? []).length;
          const nAgr = (po.agreements ?? []).length;
          return (
            <Fragment key={po.po_code}>
              <tr className="cev-ship-row" style={{ borderBottom: '1px solid #ecfeff', cursor: 'pointer' }}
                  onClick={() => toggle(i, po)}>
                <td style={{ ...DEAL_SUB_TD, textAlign: 'center' }}>
                  {nDocs + nAgr === 0
                    ? <span style={{ color: '#94a3b8', fontWeight: 800 }}>–</span>
                    : <span style={{ display: 'inline-block', transition: 'transform .18s', transform: isOpen ? 'rotate(90deg)' : 'none', color: '#0891b2', fontWeight: 800 }}>▸</span>}
                </td>
                <td style={DEAL_SUB_TD}>
                  {po.procurement_id
                    ? <DealIdPill text={po.procurement_id} />
                    : <span style={{ fontSize: 10, fontWeight: 800, color: 'var(--dl-muted)' }}>N/A</span>}
                </td>
                <td style={DEAL_SUB_TD}><DealIdPill text={po.po_code} /></td>
                <td style={{ ...DEAL_SUB_TD, color: '#475569' }}>{dealDmy(po.po_date) || '—'}</td>
                <td style={DEAL_SUB_TD}><DealPoStatus status={po.po_status} /></td>
                <td style={{ ...DEAL_SUB_TD, textAlign: 'center', fontWeight: 700, color: '#0f172a' }}>{money(po.po_total, po.currency)}</td>
                <td style={{ ...DEAL_SUB_TD, textAlign: 'center' }}>{dealFrac({ d: (po.docs ?? []).filter(d => d.status === 'Signed').length, t: nDocs })}</td>
                <td style={{ ...DEAL_SUB_TD, textAlign: 'center' }}>{dealFrac({ d: (po.agreements ?? []).filter(d => d.status === 'Signed').length, t: nAgr })}</td>
              </tr>
              {isOpen && (
                <tr className="cev-ship-expand">
                  <td colSpan={8} style={{ padding: 0, background: '#f0fdff' }}>
                    <DealDocsSubTable
                      rows={[
                        ...(docKind === 'agreement' ? [] : (po.docs ?? []).map(d => ({ doc: d, category: 'td' as const }))),
                        ...(docKind === 'trade' ? [] : (po.agreements ?? []).map(d => ({ doc: d, category: 'agreement' as const }))),
                      ]}
                      ownerId={ownerId}
                      onReload={onReload} onSendTradeDoc={onSendTradeDoc} onRemindTradeDoc={onRemindTradeDoc} onSendPoDoc={onSendPoDoc} onBulkSend={onBulkSend}
                      emptyLabel={docKind === 'agreement' ? `No agreements marked necessary on ${po.po_code}.`
                                : docKind === 'trade' ? `No trade documents marked necessary on ${po.po_code}.`
                                : `Nothing marked necessary on ${po.po_code} in Stage 04 yet.`}
                    />
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
    </div>
    </div>
  );
}

/** The PO's own state, as the PO list words it. */
function DealPoStatus({ status }: { status?: string }) {
  const s = (status ?? '').toLowerCase();
  const tone = s === 'cancelled' ? { bg: '#fee2e2', fg: '#b91c1c', bd: '#fca5a5' }
    : s === 'submitted' ? { bg: '#dcfce7', fg: '#15803d', bd: '#86efac' }
      : { bg: '#fef3c7', fg: '#b45309', bd: '#fcd34d' };
  const text = s ? s.replace(/^./, c => c.toUpperCase()) : '—';
  return (
    <span className="spev-tone" data-tone={s === 'cancelled' ? 'bad' : s === 'submitted' ? 'ok' : 'warn'}
      style={{ display: 'inline-block', padding: '2px 9px', borderRadius: 999, fontSize: 9.5, fontWeight: 800,
      letterSpacing: '.03em', background: tone.bg, color: tone.fg, border: `1px solid ${tone.bd}` }}>{text}</span>
  );
}

function DealDocsSubTable({ rows, ownerId, onReload, onSendTradeDoc, onRemindTradeDoc, onSendPoDoc, onBulkSend, emptyLabel = 'No trade documents or agreements on record.' }: {
  rows: { doc: VaultDoc; category: 'td' | 'agreement' }[];
  ownerId: number | null;
  onReload: () => Promise<void> | void;
  onSendTradeDoc?: (doc: VaultDoc, category: 'td' | 'agreement') => void;
  onRemindTradeDoc?: (doc: VaultDoc) => void | Promise<void>;
  onSendPoDoc?: (doc: VaultDoc) => void;
  /** Given, the table grows a select column and a bulk bar under it. */
  onBulkSend?: (rows: { doc: VaultDoc; cat: 'td' | 'agreement' }[]) => void;

  emptyLabel?: string;
}) {
  const viewOnly = useContext(VaultViewOnlyCtx);
  const [picked, setPicked] = useState<string[]>([]);
  const bulkOn = !!onBulkSend && !viewOnly;
  const rowKeyOf = (d: VaultDoc, category: string, di: number) => `${category}-${d.id}-${di}`;
  /* Sendable is the same question the row's own button answers: it has
     somewhere to send from, and it is neither out for signature nor signed. */
  const canPick = (d: VaultDoc) => (!!d.db_id || isPoRow(d)) && !isOutForSign(d) && !isSignedRow(d);
  const pickable = rows.filter(r => canPick(r.doc));
  const chosen = rows
    .map((r, di) => ({ ...r, key: rowKeyOf(r.doc, r.category, di) }))
    .filter(r => picked.includes(r.key) && canPick(r.doc));
  const allPicked = pickable.length > 0 && chosen.length === pickable.length;
  /* Sending or reminding takes a moment, and until it lands the row still reads
     as it did. The table says so and takes no other click meanwhile: the lock
     already refused a second action, but nothing showed why (CS-567). */
  const lock = useActionLock();
  /* Five documents are the window; the rest come on the scroll. Measured, so a
     wrapped document name does not cut the fifth row in half. */
  const boxRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const box = boxRef.current;
    const table = box?.querySelector('table');
    if (!box || !table) return;
    const apply = () => {
      const trs = Array.from(table.tBodies[0]?.rows ?? []);
      if (trs.length <= 5) { box.style.maxHeight = ''; return; }
      const head = table.tHead?.getBoundingClientRect().height ?? 0;
      const body = trs[4].getBoundingClientRect().bottom - trs[0].getBoundingClientRect().top;
      box.style.maxHeight = `${Math.ceil(head + body)}px`;
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(table);
    return () => ro.disconnect();
  }, [rows]);

  return (
    <div className="cev-sdp" style={{ padding: '12px 16px 16px' }}>
    <div ref={boxRef} style={{ overflowY: 'auto', position: 'relative', background: '#fff', border: '1px solid #d6eef5', borderRadius: 10 }}>
    {/* Swallows every click while an action is in flight, so the table cannot
        be worked on until the row it belongs to has settled. */}
    {lock.busy && <div className="cev-busy-veil" aria-hidden />}
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
      <thead>
        {/* One row, one gradient — and it stays put while the documents scroll. */}
        <tr style={{ ...DEAL_SUB_HEAD, position: 'sticky', top: 0, zIndex: 2 }}>
          {bulkOn && (
            <th style={{ ...DEAL_SUB_TH, width: 34, textAlign: 'center' }}>
              <Tooltip label={pickable.length === 0 ? 'Nothing here is waiting to be sent' : allPicked ? 'Clear selection' : 'Select everything not yet sent'}>
                <span style={{ display: 'inline-flex' }}>
                  <input type="checkbox" className="cev-sdp-check" aria-label="Select every document waiting to be sent"
                         disabled={pickable.length === 0} checked={allPicked}
                         onChange={(e) => setPicked(e.target.checked ? rows.map((r, di) => rowKeyOf(r.doc, r.category, di)).filter((_, di) => canPick(rows[di].doc)) : [])} />
                </span>
              </Tooltip>
            </th>
          )}
          <th style={{ ...DEAL_SUB_TH, width: 46, textAlign: 'center' }}>Sr No</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'left' }}>Document Name</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'center' }}>Required</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'center' }}>Uploaded On</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'center' }}>Valid Upto</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'center' }}>Status</th>
          <th style={{ ...DEAL_SUB_TH, textAlign: 'center' }}>Actions</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr><td colSpan={bulkOn ? 8 : 7} style={{ padding: 18, textAlign: 'center', color: '#64748b', fontSize: 12 }}>{emptyLabel}</td></tr>
        ) : rows.map(({ doc: d, category }, di) => {
          const st = dealDocState(d);
          /* Falls back to the library name so an agreement with no reference
             of its own still reads as an agreement in a mixed list. */
          const sub = d.reference || d.doc_code || (category === 'agreement' ? 'Agreement' : '');
          return (
            <tr key={`${category}-${d.doc_code ?? 'doc'}-${di}`}
                className={lock.active === `row:${category}:${d.id}` ? 'cev-row-working' : undefined}
                style={{ borderBottom: '1px solid #ecfeff' }}>
              {bulkOn && (
                <td style={{ ...DEAL_SUB_TD, textAlign: 'center' }}>
                  <Tooltip label={canPick(d) ? 'Select for bulk send'
                    : isSignedRow(d) ? 'Already signed'
                    : isOutForSign(d) ? 'Already out for signature'
                    : 'Not saved against this deal yet'}>
                    {/* The span keeps the tooltip alive over a disabled input. */}
                    <span style={{ display: 'inline-flex' }}>
                      <input type="checkbox" className="cev-sdp-check" aria-label={`Select ${d.name}`}
                             disabled={!canPick(d)}
                             checked={picked.includes(rowKeyOf(d, category, di)) && canPick(d)}
                             onChange={(e) => { const k = rowKeyOf(d, category, di); setPicked(p => e.target.checked ? [...p, k] : p.filter(x => x !== k)); }} />
                    </span>
                  </Tooltip>
                </td>
              )}
              <td style={{ ...DEAL_SUB_TD, textAlign: 'center', color: '#94a3b8', fontWeight: 700 }}>{di + 1}</td>
              <Tooltip label={d.name} disabled={(d.name || '').length <= 35}>
                <td style={{ ...DEAL_SUB_TD, fontWeight: 700, color: '#0f172a' }}>
                  {(d.name || '').length > 35 ? (d.name || '').slice(0, 35) + '…' : d.name}
                  <span style={{ display: 'block', marginTop: 2, fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: category === 'agreement' ? '#b45309' : '#0e7490' }}>
                    {category === 'agreement' ? 'Agreement' : (isPoRow(d) ? 'Purchase Order' : 'Trade Document')}{sub && sub !== 'Agreement' ? ` · ${sub}` : ''}
                  </span>
                </td>
              </Tooltip>
              <td style={{ ...DEAL_SUB_TD, textAlign: 'center' }}>
                {d.requirement === 'O'
                  ? <span className="spev-tone" data-tone="muted" style={{ display: 'inline-flex', alignItems: 'center', padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 700, background: '#f1f5f9', color: '#64748b', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>Optional</span>
                  : <span className="spev-tone" data-tone="ok" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 800, background: '#dcfce7', color: '#15803d', border: '1px solid #bbf7d0', whiteSpace: 'nowrap' }}>★ Mandatory</span>}
              </td>
              <td style={{ ...DEAL_SUB_TD, textAlign: 'center' }}><VaultDateBadge value={d.issue_date} /></td>
              <td style={{ ...DEAL_SUB_TD, textAlign: 'center' }}><VaultDateBadge value={d.expiry} kind="expiry" /></td>
              <td style={{ ...DEAL_SUB_TD, textAlign: 'center' }}>
                {/* The Customer vault's ShipmentStatusPill colours. */}
                {(() => {
                  const tone = (st.label === 'Signed' || st.label === 'Verified')
                    ? { fg: '#059669', bg: '#ecfdf5', bd: '#a7f3d0' }
                    : st.label === 'Declined'
                      ? { fg: '#dc2626', bg: '#fef2f2', bd: '#fecaca' }
                      : { fg: '#d97706', bg: '#fffbeb', bd: '#fde68a' };
                  return <span className="spev-tone" data-tone={(st.label === 'Signed' || st.label === 'Verified') ? 'ok' : st.label === 'Declined' ? 'bad' : 'warn'} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 800, background: tone.bg, color: tone.fg, border: `1px solid ${tone.bd}`, whiteSpace: 'nowrap' }}>● {st.label}</span>;
                })()}
              </td>
              <td style={{ ...DEAL_SUB_TD, textAlign: 'center' }}>
                <VaultRowActions doc={d} ownerType="supplier" ownerId={ownerId} category={category} onReload={onReload}
                                 onSendTradeDoc={onSendTradeDoc ? (sd) => onSendTradeDoc(sd, category) : undefined}
                                 onRemindTradeDoc={onRemindTradeDoc} onSendPoDoc={onSendPoDoc} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </div>
    {/* Under the table, as the Customer vault has it: the row ticked last is
        nearest the button, and the table never shifts as the bar appears. */}
    {bulkOn && chosen.length > 0 && (
      <div className="cev-sdp-bulk">
        <span className="cev-sdp-bulk-count">{chosen.length} of {pickable.length} selected</span>
        <button type="button" className="cev-sdp-bulk-clear" onClick={() => setPicked([])}>Clear</button>
        <Tooltip label={`Send the ${chosen.length} selected document${chosen.length > 1 ? 's' : ''} for signature in one envelope`}>
          <button type="button" className="cev-sdp-bulk-send" disabled={lock.busy}
                  onClick={() => { onBulkSend!(chosen.map(r => ({ doc: r.doc, cat: r.category }))); setPicked([]); }}>
            <Glyph d={VAULT_GLYPHS.send} size={12} />
            Send {chosen.length} for Signature
          </button>
        </Tooltip>
      </div>
    )}
    </div>
  );
}

function VendorDealTable({ mode, rows, ownerId, onReload, onSendTradeDoc, onRemindTradeDoc, onSendPoDoc, onBulkSend, docKind = 'both' }: {
  mode: 'with' | 'without';
  rows: VendorDealRow[];
  ownerId: number | null;
  onReload: () => Promise<void> | void;
  onSendTradeDoc?: (doc: VaultDoc, category: 'td' | 'agreement') => void;
  onRemindTradeDoc?: (doc: VaultDoc) => void | Promise<void>;
  onSendPoDoc?: (doc: VaultDoc) => void;
  onBulkSend?: (rows: { doc: VaultDoc; cat: 'td' | 'agreement' }[]) => void;

  /* 'both' is what the merged Trade Documents & Agreements tab uses — trade
     docs first, then the agreements for the same transaction. The single-kind
     values are kept so the table can still be pointed at one library. */
  docKind?: 'trade' | 'agreement' | 'both';
}) {
  const [open, setOpen] = useState<number | null>(null);
  const toast = useToast();

  const span = mode === 'with' ? 12 : 11;
  /* On the other-transactions tab the row IS the PO, so a PO with nothing marked
     in Stage 04 says so instead of opening an empty panel. */
  const docCount = (r: VendorDealRow) => (r.docs ?? []).length + (r.agreements ?? []).length;
  const press = (i: number, r: VendorDealRow) => {
    if (mode === 'without' && docCount(r) === 0) {
      toast.info(`${r.po_code ?? 'This PO'} has no documents`, 'Nothing was marked necessary or unnecessary on this PO in Stage 04.');
      return;
    }
    setOpen(open === i ? null : i);
  };
  return (
    /* The Customer vault's ShipmentTable: .cev-table rows, the rotating ▸,
       .cev-chip-pill ids, the .cev-cust-cell party and Ratio cells. */
    <div className="cev-table-wrap">
      <div className="cev-table-scroll">
        <table className="cev-table" style={{ minWidth: mode === 'with' ? 920 : 760 }}>
          <thead>
            <tr>
              <th style={{ width: 34 }} />
              <th style={{ width: 46 }}>SR</th>
              <th>{mode === 'with' ? 'Shipment ID' : 'Procurement ID'}</th>
              {mode === 'with'
                ? <th style={{ textAlign: 'center' }}>Purchase Orders</th>
                : <><th>PO ID</th><th>PO Date</th></>}
              {/* Customer and Consignee columns removed: a supplier vault
                  does not name the buyer side (QA #40). */}
              <th>Supplier</th>
              <th style={DEAL_RATIO_COL}>KYC</th>
              <th style={DEAL_RATIO_COL}>Due Dil.</th>
              <th style={DEAL_RATIO_COL}>Trade Lic.</th>
              <th style={DEAL_RATIO_COL}>Trade Docs</th>
              <th style={DEAL_RATIO_COL}>Agreements</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={span} className="cev-empty">
                {mode === 'with' ? 'No purchase orders against a shipment for this supplier yet.' : 'No other purchase orders for this supplier yet.'}
              </td></tr>
            ) : rows.map((r, idx) => {
              const isOpen = open === idx;
              return (
                <Fragment key={`${r.sr}-${r.shipment_id ?? r.po_code ?? r.procurement_id}`}>
                  <tr className="cev-ship-row" style={{ cursor: 'pointer' }} onClick={() => press(idx, r)}>
                    <td style={{ textAlign: 'center' }}>
                      <span style={{ display: 'inline-block', transition: 'transform .18s', transform: isOpen ? 'rotate(90deg)' : 'none', color: '#0891b2', fontWeight: 800 }}>▸</span>
                    </td>
                    <td>{r.sr}</td>
                    <td>
                      {mode === 'with'
                        ? <DealIdPill text={r.shipment_id ?? '—'} />
                        : (r.procurement_id
                          ? <DealIdPill text={r.procurement_id} />
                          : <span style={{ color: '#9ca3af' }}>—</span>)}
                    </td>
                    {mode === 'with' ? (
                      <td style={{ textAlign: 'center' }}><span className="cev-chip-pill cev-chip-pill-warm">{r.po_count ?? (r.pos ?? []).length}</span></td>
                    ) : (
                      <>
                        <td><DealIdPill text={r.po_code ?? '—'} /></td>
                        <td>
                          {dealDmy(r.po_date) || '—'}
                          {r.po_status ? <span style={{ marginLeft: 8 }}><DealPoStatus status={r.po_status} /></span> : null}
                        </td>
                      </>
                    )}
                    <td><DealAvatar name={r.supplier} grad="linear-gradient(135deg,#0891b2,#06b6d4)" /></td>
                    <td style={DEAL_RATIO_COL}>{dealFrac(r.ratios?.kyc)}</td>
                    <td style={DEAL_RATIO_COL}>{dealFrac(r.ratios?.dd)}</td>
                    <td style={DEAL_RATIO_COL}>{dealFrac(r.ratios?.tl)}</td>
                    <td style={DEAL_RATIO_COL}>{dealFrac(r.ratios?.td)}</td>
                    <td style={DEAL_RATIO_COL}>{dealFrac(r.ratios?.agr)}</td>
                  </tr>
                  {isOpen && (
                    <tr className="cev-ship-expand">
                      <td colSpan={span} style={{ padding: 0, background: '#f0fdff' }}>
                        {mode === 'with' ? (
                          <DealPoSubTable pos={r.pos ?? []} docKind={docKind} ownerId={ownerId}
                                          onReload={onReload} onSendTradeDoc={onSendTradeDoc} onRemindTradeDoc={onRemindTradeDoc} onSendPoDoc={onSendPoDoc} />
                        ) : (
                          <DealDocsSubTable
                            rows={[
                              ...(docKind === 'agreement' ? [] : (r.docs ?? []).map(d => ({ doc: d, category: 'td' as const }))),
                              ...(docKind === 'trade' ? [] : (r.agreements ?? []).map(d => ({ doc: d, category: 'agreement' as const }))),
                            ]}
                            ownerId={ownerId}
                            onReload={onReload} onSendTradeDoc={onSendTradeDoc} onRemindTradeDoc={onRemindTradeDoc} onSendPoDoc={onSendPoDoc} onBulkSend={onBulkSend}
                            emptyLabel={`Nothing marked necessary on ${r.po_code ?? 'this PO'} in Stage 04 yet.`} />
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* The Customer vault's RATIO_COL. */
const DEAL_RATIO_COL: React.CSSProperties = { width: 132, textAlign: 'center', whiteSpace: 'normal' };


function Ratio({ r }: { r: { ratio: string; pct: number } }) {

  const tone = r.pct >= 100 ? 'good' : r.pct >= 50 ? 'mid' : 'bad';
  const status = tone === 'good' ? 'Complete' : tone === 'mid' ? 'Partial' : 'Missing';
  return (
    <span className="cev-ratio-num" data-tone={tone} title={`${r.ratio} · ${status}`}>
      <span className="cev-ratio-num-main">{r.ratio}</span>
      <span className="cev-ratio-num-pct">{r.pct}%</span>
    </span>
  );
}

function sectionSub(tab: TabKey): string {
  switch (tab) {
    case 'company-dd':       return 'Business registration, tax, compliance & identity documents';
    case 'owner-kyc':        return 'Director identity, address proof & personal compliance documents';
    case 'trade-licenses':   return 'Export, import & product-specific trade authorization licenses';
    case 'trade-documents':  return 'Stage 04 trade documents and agreements, per purchase order';
    case 'shipment-agreements': return 'Per-shipment compliance matrix grouped by customer-supplier link';
  }
}
