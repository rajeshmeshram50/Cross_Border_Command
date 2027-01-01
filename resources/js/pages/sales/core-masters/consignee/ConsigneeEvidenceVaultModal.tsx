import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSegmentStatusByName, type SegmentItem } from '../../../../components/ui/SegmentBadge';
import { PartyInfoPopup, isHighReg } from '../PartyListKit';
import { createPortal } from 'react-dom';
import { VaultRowActions, ShipmentDocSendForSignature, type VaultShipmentDoc, type ShipmentSendParty, type ShipSendDeal } from '../customer/CustomerEvidenceVaultModal';
import '../../../p2p/p2p-master-management/supplier-management/supplier-evidence-vault.css';
import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { signatureRequestsToVaultDocs, mergeTradeDocuments, overlayShipmentSigStatus, syncDealSignatures, type SigReqRow } from '../../../../utils/vaultSignatureRows';
import { ActionLockProvider } from '../../../../hooks/useActionLock';
import { VaultHeader, type VaultHeaderTile, type VaultRiskTone } from '../../../../components/evidence-vault/VaultHeader';
import { vaultShipmentHeader, type VaultShipmentScope } from '../../../../components/evidence-vault/vaultShipment';
import { VaultGroupTabs } from '../../../../components/evidence-vault/VaultGroupTabs';
import { VaultStats, VaultStatCard } from '../../../../components/evidence-vault/VaultStatCard';
import { VAULT_ICON } from '../../../../components/evidence-vault/vaultIcons';
import { withoutInactiveGaps, type VaultMirrorCustomer } from '../../../../components/evidence-vault/vaultTypes';
import { VaultFooter } from '../../../../components/evidence-vault/VaultFooter';
import { VAULT_UNIT, VaultDocSection, vaultStatusPills } from '../../../../components/evidence-vault/VaultDocSection';
import { VaultDocTable } from '../../../../components/evidence-vault/VaultDocTable';
import { VaultStdOverview } from '../../../../components/evidence-vault/VaultStdOverview';
import { VaultSkeleton } from '../../../../components/evidence-vault/VaultSkeleton';
import { VaultEmpty } from '../../../../components/evidence-vault/VaultEmpty';
import { VaultDealDocs, type VaultDealDocsProps } from '../../../../components/evidence-vault/VaultDealDocs';
import { VaultSelBar, useVaultDealPicks } from '../../../../components/evidence-vault/VaultSelBar';
import { VaultCaseOverview, type VaultCaseMode, type VaultCaseRow } from '../../../../components/evidence-vault/VaultCaseOverview';
import { VAULT_DEAL_BOTH_PARTIES, VAULT_DEAL_MODES, VAULT_DEAL_RATIO_COLS, VaultDealTable, vaultDealInMode, vaultDealPills, vaultDealRatios, type VaultDealMode, type VaultDealRow } from '../../../../components/evidence-vault/VaultDealTable';
import { VaultPartyToggle } from '../../../../components/evidence-vault/VaultPartyToggle';
import { MasterSubTabs } from '../../../../components/master-kit/MasterToolbar';
import { VAULT_POPUP_Z, vaultDay, vaultPopupOpen } from '../../../../components/evidence-vault/vaultConfig';
import { MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupTable } from '../../../../components/master-kit/MasterPopup';
import { MkClip, MkCodeChip, MkDash, MkPill, MkSr } from '../../../../components/master-kit/MasterCells';

/* ────────────────────────────────────────────────────────────────────────────
 * Consignee Evidence Vault — read-only compliance archive
 *
 * Mirrors CustomerEvidenceVaultModal in structure (same 5 buckets, same
 * shipment matrix) but skinned with the emerald palette that matches the
 * Sales → Consignee page (mint hero strip, emerald Add Consignee button).
 * The vault opens FROM that page so it should feel like an extension of
 * it, not the sibling Customer module which owns the violet identity.
 *
 *   1. Company Due Diligence — PAN, TAN, GST, CIN, IEC, Address Proof, …
 *   2. Owner KYC Details     — Aadhaar, PAN, Passport, Director address …
 *   3. Trade Licenses        — IEC, APEDA, Agro Export Permit, Organic …
 *   4. Trade Documents       — Master Sales Agreement, PO Framework, NDA …
 *   5. Shipment Agreements   — per-shipment matrix (Buyer = Consignee / ≠)
 *
 * Backend wiring (planned, NOT live yet):
 *   GET /api/consignees/{id}/vault → { stats, company_dd, owner_kyc,
 *                                      trade_licenses, trade_documents,
 *                                      shipment_agreements, last_updated }
 * ──────────────────────────────────────────────────────────────────── */

export type VaultStatus = 'Verified' | 'Pending' | 'Expiring' | 'Signed';

export interface VaultDoc {
  id: number;
  /** clm_trade_doc_library.id — set on Trade Document rows so the vault
   *  can launch Send-for-Signature and merge live signing status. */
  db_id?: number | null;
  /** Applicable-party CSV (Trade Document rows only) used to party-filter
   *  the tab to match the edit form. */
  party?: string | null;
  /** Zoho Sign request id + raw status backing this Trade Document row.
   *  Drive the Send / Reminder / View-only gating: once sent the row
   *  shows Reminder (not Send); once signed it shows View only. */
  signature_request_id?: number | null;
  sig_state?: string | null;
  name: string;
  reference?: string | null;
  authority?: string | null;
  issue_date?: string | null;
  expiry?: string | null;
  attachment?: string | null;
  /** Live storage URL when the server has the actual file; lets the
   *  attachment cell render as a clickable link. */
  attachment_url?: string | null;
  status: VaultStatus;
  /** Master doc-code (DD-001, KYC-002, …). Required by the Actions
   *  column so a re-upload can POST against the right SegmentDocUpload row. */
  doc_code?: string | null;
  /** URL to the Zoho-issued Certificate of Completion. Set on rows
   *  that came from a completed Zoho Sign request; renders the
   *  certificate icon button in the Actions column. */
  certificate_url?: string | null;
  /** Mandatory / Optional per the segment DCP rules — drives the
   *  Requirement column (matches the Customer vault's table). */
  requirement?: 'M' | 'O' | null;
}

export interface VaultShipmentRow {
  id: number;
  shipment_id: string;
  opportunity_id: string;
  shipment_date?: string | null;
  opportunity_date?: string | null;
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
  /** Deal has a shipment order. False → the Shipment ID column has nothing real to show. */
  has_shipment?: boolean;
  trade_docs_buyer?:     VaultShipmentDoc[];
  trade_docs_consignee?: VaultShipmentDoc[];
  agreements_buyer?:     VaultShipmentDoc[];
  agreements_consignee?: VaultShipmentDoc[];
}

export interface VaultData {
  /** The consignee's segments by id. */
  segment_rows?: SegmentItem[];
  same_as_customer?: boolean;
  mirror_customer?: VaultMirrorCustomer | null;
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
  shipment_agreements:    VaultShipmentRow[];
  last_updated:           string;
}

export interface ConsigneeVaultTarget {
  id: string;             // CN-001 / matches consignees.code
  db_id?: number;
  company: string;
  risk?: string;
  segment?: string;
  country?: string;
  contact?: string;
  contactCity?: string;
  type?: string;
  flag?: string;
  phone?: string;
  /* Linked customer code (e.g. C-010) so the header can show the
   * buyer-consignee relationship at a glance. Stays the PRIMARY customer. */
  customerId?: string;
  /* Every customer this consignee is mapped to (the consignee_customer pivot,
   * primary included). The header names the primary and carries the rest as a
   * +N count that opens the full list -- naming only the primary made a
   * consignee shared by three buyers look like it belonged to one.
   *
   * Optional: callers that don't have the list to hand (the Buyer Profile, the
   * CTC form) still render the plain single-customer chip. */
  customers?: { id?: number; code?: string | null; name?: string | null; city?: string | null; country?: string | null }[];
}


const placeOf = (...parts: (string | null | undefined)[]) =>
  [...new Set(parts.flatMap(p => (p ?? '').split(',')).map(x => x.trim()).filter(Boolean))].join(', ');

interface Props {
  open: boolean;
  consignee: ConsigneeVaultTarget | null;
  onClose: () => void;
  data?: VaultData | null;
  /** Tab to open on — lets the Buyer Profile page deep-link straight to
   *  a bucket (e.g. 'owner-kyc') when a progress cell is clicked.
   *  Defaults to 'company-dd'. */
  initialTab?: TabKey;
  shipment?: VaultShipmentScope | null;
}

export type TabKey = 'company-dd' | 'owner-kyc' | 'trade-licenses' | 'trade-documents' | 'shipment-agreements';

/* Top-level grouping — see CustomerEvidenceVaultModal for the rationale.
 *   • standard      — KYC, DD, Trade Licenses (one-time party docs)
 *   • case-to-case  — Trade Documents, Agreements (per-deal records) */
type GroupKey = 'standard' | 'case-to-case';

/* `overview` is the action button's label. Both buttons open the same
 * document-overview panel, but what that panel is FOR differs by group:
 * the standard one is a read-through of every KYC / DD / licence, while the
 * case-to-case one is where trade documents and agreements get sent for
 * signature (each row carries its own Send action). Naming them after the
 * job — as the Customer and Supplier vaults do — beats printing
 * "Document Overview" twice and leaving the user to guess. */
const GROUPS: { key: GroupKey; title: string; sub: string; overview: string }[] = [
  { key: 'standard',     title: 'Standard Documents',                  sub: 'ONE TIME · KYC, DD & LICENSES', overview: 'All Standard Document Overview' },
  { key: 'case-to-case', title: 'Case to Case Documents & Agreements', sub: 'PER DEAL · TRADE DOCS & AGREEMENTS', overview: 'Send Documents & Agreements for Signature' },
];

const TABS: { key: TabKey; label: string; sectionTitle?: string; icon: string; glyph: ReactNode; countKey: keyof VaultData; group: GroupKey }[] = [
  { key: 'company-dd',          label: 'Company Due Diligence', icon: 'ri-shield-check-line',   glyph: VAULT_ICON.home,    countKey: 'company_dd_count',       group: 'standard' },
  { key: 'owner-kyc',           label: 'Owner KYC Details',     icon: 'ri-user-3-line',         glyph: VAULT_ICON.owner,   countKey: 'owner_kyc_count',        group: 'standard' },
  { key: 'trade-licenses',      label: 'Trade Licenses',        icon: 'ri-file-list-3-line',    glyph: VAULT_ICON.monitor, countKey: 'trade_license_count',    group: 'standard' },
  /* One Case-to-Case tab, as in the Customer vault. Trade documents and
     agreements were split across two tabs here, but they belong to the same
     deal and the table is keyed by shipment either way — so a user chasing
     one deal had to look in two places and read the same shipment row twice.
     The merged table marks each row's kind instead (showType). */
  { key: 'trade-documents',     label: 'Trade Documents & Agreements (Per Transaction)',
                                sectionTitle: 'Trade Documents & Agreements',
                                                                icon: 'ri-article-line',        glyph: VAULT_ICON.file,    countKey: 'trade_documents_count',  group: 'case-to-case' },
];

const DOC_CATEGORY: Partial<Record<TabKey, 'kyc' | 'dd' | 'tl'>> = { 'company-dd': 'dd', 'owner-kyc': 'kyc', 'trade-licenses': 'tl' };

const groupOfTab = (t: TabKey): GroupKey => TABS.find(x => x.key === t)?.group ?? 'standard';

const CASE_MODES: VaultCaseMode<VaultDealMode>[] = [
  { ...VAULT_DEAL_MODES[0], sub: 'Shipments where the customer receives the goods itself', partyCols: VAULT_DEAL_BOTH_PARTIES, match: r => vaultDealInMode('buyer-eq-consignee', r.docs.buyerIsConsignee) },
  { ...VAULT_DEAL_MODES[1], sub: 'Shipments this consignee receives for a separate customer', partyCols: VAULT_DEAL_BOTH_PARTIES, match: r => vaultDealInMode('buyer-neq-consignee', r.docs.buyerIsConsignee) },
];

const caseModeOf = (m: VaultDealMode) => CASE_MODES.find(x => x.key === m) ?? CASE_MODES[1];

/* ─── Empty vault — the zero-state used until the live payload lands, and
 *      when the fetch fails or the consignee has no saved record yet. There is
 *      deliberately NO demo data: an empty vault must read as empty, never as
 *      a set of plausible-looking rows a reviewer could mistake for real
 *      compliance evidence. The loading skeleton covers the fetch itself. */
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
  shipment_agreements:   [],
  last_updated:          '—',
};

export default function ConsigneeEvidenceVaultModal({ open, consignee, onClose, data, initialTab, shipment }: Props) {
  const toast = useToast();

  // Scroll lock — lock BOTH <html> and <body> so the page behind can't scroll.
  useEffect(() => {
    if (!open) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);

  const [tab, setTab] = useState<TabKey>('company-dd');
  // Upload in flight → block tab switches + closing the vault (ref-counted).
  const uploadingRef = useRef(0);
  const [uploading, setUploading] = useState(false);
  const onRowBusyChange = useCallback((busy: boolean) => {
    uploadingRef.current = Math.max(0, uploadingRef.current + (busy ? 1 : -1));
    setUploading(uploadingRef.current > 0);
  }, []);
  const [group, setGroup] = useState<GroupKey>('standard');
  const [segOpen, setSegOpen] = useState(false);
  const [linkedOpen, setLinkedOpen] = useState(false);
  const segStatusOf = useSegmentStatusByName();
  // "Document Overview" popup — set to a group key to open the all-docs list.
  const [overview, setOverview] = useState<GroupKey | null>(null);

  /* Switch the active group and jump to its first sub-tab. */
  const selectGroup = (g: GroupKey) => {
    setGroup(g);
    const first = TABS.find(t => t.group === g);
    if (first) setTab(first.key);
  };
  const [exporting, setExporting] = useState(false);
  /* Live API payload — populated by the fetch effect below. Falls back
   * to EMPTY_VAULT if the fetch fails or the consignee has no db_id
   * (unsaved record) — never to demo rows. */
  const [vaultLive, setVaultLive] = useState<VaultData | null>(null);
  const [caseMode, setCaseMode] = useState<VaultDealMode>('buyer-neq-consignee');
  const [loading, setLoading] = useState(false);
  /* Zoho Sign signature requests for this consignee — fetched in parallel
   * with the vault payload and merged into the Trade Documents tab as
   * "Signed" / "Pending" rows + a separate "Certificate of Completion"
   * row per completed request (matches the New_IDIMS_6.0 evidence panel). */
  const [signatureRows, setSignatureRows] = useState<SigReqRow[]>([]);
  /* Shipment Send-for-Signature — launches the preview + signature-box wizard
   * for one not-yet-sent shipment document. */
  const [shipSend, setShipSend] = useState<{ leadId: number; doc: VaultShipmentDoc; docs?: VaultShipmentDoc[]; party: ShipmentSendParty } | null>(null);
  const picks = useVaultDealPicks();
  const sendQueue = useRef<NonNullable<typeof shipSend>[]>([]);
  // PI row → Sales-Matrix Q/PI Send-for-Signature modal (routed by doc.pi_id).

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && uploadingRef.current === 0 && !shipSend && !vaultPopupOpen()) onClose(); };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose, shipSend]);

  /* Init the active tab ONLY on open / customer / deep-link change — NOT on
   * onClose (fresh closure each parent render), so a background re-render no
   * longer snaps the user's tab back to the default. */
  useEffect(() => {
    if (!open) return;
    const startTab = initialTab ?? 'company-dd';
    setTab(startTab);
    setGroup(groupOfTab(startTab));
    picks.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, consignee?.db_id, initialTab]);

  const sameAs = !!vaultLive?.same_as_customer;
  useEffect(() => {
    if (!open) return;
    const eq = shipment ? !shipment.neq : sameAs;
    setCaseMode(eq ? 'buyer-eq-consignee' : 'buyer-neq-consignee');
  }, [open, consignee?.db_id, shipment?.shp, shipment?.neq, sameAs]);

  /* Re-fetch helper — invoked after the Actions column re-uploads a
   * file so the row picks up the fresh attachment_url. */
  const reloadVault = useCallback(() => {
    if (!consignee?.db_id) return Promise.resolve();
    setLoading(true);
    return api.get(`/segment-uploads/consignee/${consignee.db_id}/vault`)
      .then(r => { setVaultLive((r.data?.data ?? null) as VaultData | null); })
      .catch((e: any) => toast.error('Could not refresh the vault', e?.response?.data?.message ?? 'Please reopen the vault.'))
      .finally(() => setLoading(false));
  }, [consignee?.db_id, toast]);

  /* Fetch the vault payload when the modal opens. Skips when (a) the
   * parent passed an override via `data` or (b) consignee has no
   * db_id. Failure leaves vaultLive at null (the vault renders as
   * EMPTY_VAULT rather than inventing rows) and says so in a toast. */
  useEffect(() => {
    if (!open || !consignee?.db_id || data) {
      setVaultLive(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api.get(`/segment-uploads/consignee/${consignee.db_id}/vault`)
      .then(r => { if (!cancelled) setVaultLive((r.data?.data ?? null) as VaultData | null); })
      .catch((e: any) => {
        if (cancelled) return;
        setVaultLive(null);
        toast.error('Could not load the vault', e?.response?.data?.message ?? 'Please close it and try again.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, consignee?.db_id, data, toast]);

  /* Re-fetch signature requests — used by the open-effect and after a
   * Send so the Trade Documents tab flips to "Pending"/"Signed" without
   * re-opening the vault. */
  const reloadSignatures = useCallback(() => {
    if (!consignee?.db_id) return Promise.resolve();
    return api.get('/clm/signature-requests', {
      params: { party_id: consignee.db_id, model_name: 'Consignee', sync: 1 },
    })
      .then(r => { setSignatureRows(Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : []); })
      .catch(() => { /* keep previous rows on transient failure */ });
  }, [consignee?.db_id]);

  /* The deals' own signatures (CS-21) — the twin of the customer vault's pass.
   *
   * The refresh above covers requests addressed to THIS consignee; a
   * per-transaction row can carry one sent to the customer on the same deal,
   * and nothing here ever asked Zoho about those. So the row stayed "Pending"
   * while the Signing Tracker, which asks directly, showed it completed.
   * Scoped by lead, and only for deals with something still open. */
  const dealSigSynced = useRef('');
  useEffect(() => {
    const deals = (vaultLive?.shipment_agreements ?? []) as VaultShipmentRow[];
    if (!open || !consignee?.db_id || deals.length === 0) return;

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
    const key = `${consignee.db_id}:${openIds.sort((a, b) => a - b).join(',')}`;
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
  }, [open, consignee?.db_id, vaultLive, reloadVault]);

  /* Fetch signature requests for this consignee in parallel with the
   * vault. sync=true triggers a Zoho round-trip for any still-inprogress
   * rows so the vault reflects "Signed" the moment the recipient
   * finishes signing, not just on the next vault open. */
  useEffect(() => {
    if (!open || !consignee?.db_id) { setSignatureRows([]); return; }
    let cancelled = false;
    api.get('/clm/signature-requests', {
      params: { party_id: consignee.db_id, model_name: 'Consignee', sync: 1 },
    })
      .then(r => {
        if (cancelled) return;
        const rows = Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : [];
        setSignatureRows(rows);
      })
      .catch(() => { if (!cancelled) setSignatureRows([]); });
    return () => { cancelled = true; };
  }, [open, consignee?.db_id]);

  const vault: VaultData | null = useMemo(() => {
    if (!consignee) return null;
    /* Priority: explicit `data` prop > live API > empty vault. No demo
     * fallback — an unloaded or failed vault reads as genuinely empty. */
    const base = withoutInactiveGaps(data ?? vaultLive ?? EMPTY_VAULT);
    // Trade Documents tab = the party's expected trade docs (segment-rule
    // td, party-filtered to mirror the edit form) merged with their live
    // Zoho Sign status. Each row exposes Send-for-Signature; signed rows
    // also carry the signed PDF + certificate links.
    const sigRows            = signatureRequestsToVaultDocs(signatureRows);
    const baseSegmentTd      = (base.trade_documents ?? []) as VaultDoc[];
    const mergedTd           = mergeTradeDocuments(baseSegmentTd as any, sigRows, 'consignee') as unknown as VaultDoc[];
    // Overlay freshly-synced signature status onto the shipment deal docs — the
    // vault endpoint reads the DB status without a Zoho sync, so a just-declined
    // doc can read "Pending" there (see CustomerEvidenceVaultModal for detail).
    const overlaidShipments = overlayShipmentSigStatus(base.shipment_agreements ?? [], signatureRows);
    return {
      ...base,
      // The header KPIs (Total Documents / Verified / Pending / Trade Documents /
      // Total Agreements) are computed authoritatively by the backend from the
      // Standard + Case-to-Case document families, so they pass through
      // unchanged. We still merge the segment-rule TD bucket with live
      // signatures for the Export workbook's Trade Documents sheet.
      trade_documents: mergedTd as typeof base.trade_documents,
      shipment_agreements: overlaidShipments as typeof base.shipment_agreements,
    };
  }, [consignee, data, vaultLive, signatureRows]);

  /* Export All — builds a multi-sheet Excel workbook of every tab
   * in the vault (Company DD, Owner KYC, Trade Licenses, Trade
   * Documents, Shipment Agreements) plus a Summary sheet with the
   * KPI roll-ups + consignee meta. One workbook = one self-contained
   * compliance archive snapshot the user can email / file. */
  const handleExportAll = async () => {
    if (!vault || !consignee || exporting) return;
    setExporting(true);
    try {
      const fmtDate = (d?: string | null) => (d && d !== 'N/A') ? d : '';
      const docRow = (d: VaultDoc, i: number) => ({
        '#':                 i + 1,
        'Doc Code':          d.doc_code || '',
        'Document Name':     d.name || '',
        'Reference / Number': d.reference || '',
        'Issuing Authority': d.authority || '',
        'Issue Date':        fmtDate(d.issue_date),
        'Expiry':            fmtDate(d.expiry),
        'Status':            d.status || '',
        'Attachment':        d.attachment || '',
        'Attachment URL':    d.attachment_url || '',
      });
      const shipmentRow = (s: VaultShipmentRow, i: number) => ({
        '#':                  i + 1,
        'Shipment ID':        s.shipment_id || '',
        'Opportunity ID':     s.opportunity_id || '',
        'Customer':           s.customer || '',
        'Country':            s.country || '',
        'Due Diligence':      s.due_dil?.ratio || '',
        'KYC':                s.kyc?.ratio || '',
        'Trade Licence':      s.trade_lic?.ratio || '',
        'Trade Docs':         s.trade_docs?.ratio || '',
        'Agreement':          s.agreement?.ratio || '',
        'Risk':               s.risk || '',
        'Customer = Consignee':  s.buyer_is_consignee ? 'Yes' : 'No',
      });

      const summary = [
        { Field: 'Consignee ID',          Value: consignee.id },
        { Field: 'Company',               Value: consignee.company },
        { Field: 'Linked Customer',       Value: consignee.customerId || '' },
        { Field: 'Risk',                  Value: consignee.risk ?? 'Low' },
        { Field: 'Segment',               Value: consignee.segment || '' },
        { Field: 'Country',               Value: consignee.country || '' },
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
        // Empty buckets still get a sheet (with just the header row)
        // so the workbook structure matches what the modal shows —
        // an empty "Trade Documents" tab on screen → an empty sheet
        // in the file, not a missing sheet that confuses the recipient.
        const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ '#': '', 'Document Name': '(no records)' }]);
        XLSX.utils.book_append_sheet(wb, ws, name);
      };

      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Summary');
      append('Company Due Diligence', vault.company_dd.map(docRow));
      append('Owner KYC',             vault.owner_kyc.map(docRow));
      append('Trade Licenses',        vault.trade_licenses.map(docRow));
      append('Trade Documents',       vault.trade_documents.map(docRow));
      // Shipments have a different column set — build separately so
      // the doc-row mapper doesn't smuggle in null reference/authority
      // columns for shipment rows.
      const shipRows = vault.shipment_agreements.map(shipmentRow);
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(shipRows.length ? shipRows : [{ '#': '', 'Shipment ID': '(no records)' }]),
        'Shipment Agreements'
      );

      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const stamp = new Date().toISOString().slice(0, 10);
      const safeId = (consignee.id || 'consignee').replace(/[^A-Za-z0-9_-]/g, '_');
      saveAs(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
             `EvidenceVault_${safeId}_${stamp}.xlsx`);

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

  if (!open || !consignee || !vault) return null;

  /* Status badge for the overview list.
   *
   * Text only — no leading glyph and no dot. The ✓ / ⚠ / ⌛ marks it started
   * with are emoji-class characters that render at a different weight and
   * baseline on every platform, so the badges sat unevenly beside each other;
   * the badge's own fill already carries the state.
   *
   * Signed is green, not blue. It is the settled, nothing-left-to-do state in
   * this list, exactly like Verified, and colouring it separately implied a
   * distinction that does not exist. */
  const docsForTab: VaultDoc[] = tab === 'company-dd' ? vault.company_dd
    : tab === 'owner-kyc'      ? vault.owner_kyc
    : tab === 'trade-licenses' ? vault.trade_licenses
    : tab === 'trade-documents' ? vault.trade_documents
    : [];
  // A document counts as "uploaded" once it has an attachment; everything
  // else is "pending". These two are the only header badges we surface.
  const isUploaded = (d: VaultDoc) => !!(d.attachment_url || (d.attachment && d.attachment !== '—'));

  const tabMeta = TABS.find(t => t.key === tab)!;

  /* Tab badge count. Trade Documents / Agreements are shipment-wise, so
   * their badge reflects the real number of trade docs / agreements across
   * all shipments (sum of each shipment's ratio total), not the standard KPI. */
  /* Same split as the Customer vault: the server resolves per-DEAL rows for a
     consignee and sums every Case-to-Case figure over ALL of them, so counting
     from the shipped subset put a 0 on the cards while the document list below
     them was not empty. Total Shipments keeps the server's real shipment count.
     has_shipment is optional, so undefined still counts as shipped. */
  const dealRows    = shipment ? vault.shipment_agreements.filter(r => r.shipment_id === shipment.shp) : vault.shipment_agreements;
  const ratioTotal = (ratio: string) => { const p = (ratio || '').split('/'); return parseInt(p[1] ?? p[0], 10) || 0; };
  const shipmentDocCount = (key: 'trade_docs' | 'agreement') =>
    dealRows.reduce((acc, r) => acc + ratioTotal(r[key].ratio), 0);
  /* The Case-to-Case tab covers trade documents AND agreements now, so its
     badge totals both — the same sum the Customer vault's single tab shows.
     Counting only trade docs here would under-report the tab's own list.
     Summed over dealRows, the same set shipmentDocDone() and the table
     itself read, or the ratio would be a subset over a whole. */
  const tabCount = (t: typeof TABS[number]): number =>
    t.key === 'trade-documents'
      ? shipmentDocCount('trade_docs') + shipmentDocCount('agreement')
      : (vault[t.countKey] as number);

  /* Stat-row figures, matching the Customer and Supplier vaults.
   *
   * These are derived from the SAME `vault` payload the old KPI tiles read —
   * nothing new is fetched. The difference is that they are split by GROUP:
   * the Standard row counts uploaded-vs-pending across DD + KYC + Licences,
   * the Case-to-Case row counts signed-vs-pending across the shipment
   * matrix. The old strip showed all nine numbers at once regardless of
   * which group was selected, so half of them never applied to what was on
   * screen below. */
  const stdAll   = [...vault.company_dd, ...vault.owner_kyc, ...vault.trade_licenses];
  const stdTotal = stdAll.length;
  const stdUp    = stdAll.filter(isUploaded).length;
  const stdPend  = stdTotal - stdUp;

  /* Case-to-case rows carry "signed/total" ratios per shipment, so the
     signed half comes from the ratio's numerator rather than an attachment. */
  const ratioDone = (ratio: string) => { const p = (ratio || '').split('/'); return parseInt(p[0], 10) || 0; };
  const shipmentDocDone = (key: 'trade_docs' | 'agreement') =>
    dealRows.reduce((acc, r) => acc + ratioDone(r[key].ratio), 0);
  const tdTotal  = shipmentDocCount('trade_docs');
  const tdDone   = shipmentDocDone('trade_docs');
  const agrTotal = shipmentDocCount('agreement');
  const agrDone  = shipmentDocDone('agreement');
  const c2cTotal = tdTotal + agrTotal;
  const c2cDone  = tdDone + agrDone;
  const c2cPend  = c2cTotal - c2cDone;

  /* Show the skeleton only on the FIRST load (live data not in yet, no
   * explicit data prop). Re-fetches keep the current content visible. */
  const showSkeleton = loading && !vaultLive && !data;

  const catSplit = (rows: VaultDoc[]) => { const up = rows.filter(isUploaded).length; return { done: up, open: rows.length - up }; };
  const openTab = (t: TabKey) => { if (!uploading) setTab(t); };
  const segItems: SegmentItem[] = vaultLive?.segment_rows?.length
    ? vaultLive.segment_rows
    : String(consignee.segment ?? '').split(',').map(x => x.trim()).filter(Boolean).map(name => ({ name }));
  const linked = (consignee.customers ?? []).filter(m => m?.code || m?.name);
  const primaryCode = consignee.customerId || linked[0]?.code || '';
  const primary = linked.find(m => m.code === primaryCode) ?? linked[0];
  const riskName = (consignee.risk ?? '').replace(/\s*risk$/i, '').trim();
  const riskTone = (/high/i.test(riskName) ? 'hi' : /med/i.test(riskName) ? 'md' : 'lo') as VaultRiskTone;
  const location = placeOf(consignee.contactCity, consignee.country);
  const pendingFor = (leadId: number) => {
    const a = shipSend;
    return a && a.leadId === leadId ? { doc: a.doc, party: a.party } : null;
  };
  const mirror = sameAs ? vaultLive?.mirror_customer ?? null : null;
  const otherLinked = linked.filter(m => !mirror || m.code !== mirror.code).length;
  const caseEmpty = caseMode === 'buyer-eq-consignee'
    ? (sameAs ? 'No Customer = Consignee shipments yet.' : 'This consignee is an independent profile (not created Same as a customer), so there are no Customer = Consignee shipments.')
    : (otherLinked ? 'No shipments delivered to this consignee for its linked customers yet.' : 'No other customer is linked to this consignee — link a customer to see shipments delivered on its behalf.');
  const uploadParty = mirror?.name ? `${mirror.name} · Same as Customer` : consignee.company;
  const sameTag = (r: VaultShipmentRow) => {
    const code = linked.find(m => m.name === r.customer)?.code ?? mirror?.code;
    if (!r.buyer_is_consignee || !code) return undefined;
    return <MkPill tone="aqua" icon={VAULT_ICON.copy} title={`Consignee created Same as customer ${r.customer}`}>Same as Customer – {code}</MkPill>;
  };
  const customerParty = (name: string) => {
    const m = linked.find(x => x.name === name);
    return { name, code: m?.code, location: m ? placeOf(m.city, m.country) : undefined };
  };
  const caseRows: VaultCaseRow[] = dealRows.map(r => ({
    deal: {
      id: r.id,
      shipment: r.has_shipment === false ? null : r.shipment_id,
      shipmentDate: vaultDay(r.shipment_date),
      opportunity: r.opportunity_id,
      opportunityDate: vaultDay(r.opportunity_date),
      parties: [
        customerParty(r.customer),
        { name: r.consignee && r.consignee !== '—' ? r.consignee : consignee.company, code: consignee.id, location, tag: sameTag(r) },
      ],
      ratios: vaultDealRatios(r),
    },
    docs: {
      buyer: [...(r.trade_docs_buyer ?? []), ...(r.agreements_buyer ?? [])],
      consignee: [...(r.trade_docs_consignee ?? []), ...(r.agreements_consignee ?? [])],
      buyerName: r.customer,
      consigneeName: r.consignee || consignee.company,
      buyerIsConsignee: r.buyer_is_consignee,
      primaryParty: r.buyer_is_consignee ? 'buyer' : 'consignee',
      onSend: (doc, party) => setShipSend({ leadId: r.id, doc, party }),
      onBulkSend: (docs, party) => { if (docs.length) setShipSend({ leadId: r.id, doc: docs[0], docs, party }); },
      pendingSend: pendingFor(r.id),
      onSigSettled: () => { void reloadVault(); void reloadSignatures(); },
      context: r.shipment_id && r.shipment_id !== '—' ? r.shipment_id : r.opportunity_id,
    } satisfies VaultDealDocsProps,
  }));
  const caseById = new Map(caseRows.map(c => [c.deal.id, c]));
  const dealList: VaultDealRow[] = caseRows.filter(c => vaultDealInMode(caseMode, c.docs.buyerIsConsignee)).map(c => c.deal);
  const selectMode = (m: VaultDealMode) => {
    if (m === caseMode) return;
    setCaseMode(m);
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
    ...(primary?.name || primaryCode ? [{
      key: 'linked', icon: VAULT_ICON.owner, label: 'Linked Customer', text: primary?.name || primaryCode,
      extra: linked.length > 1 ? (
        <button type="button" className="evv-tile__more" title={`${linked.length} linked customers — click to see all`}
          onClick={() => setLinkedOpen(true)}>
          +{linked.length - 1} more
        </button>
      ) : undefined,
    }] : []),
    ...(consignee.type ? [{ key: 'class', icon: VAULT_ICON.flag, label: 'Classification & Flags', text: consignee.type, extra: consignee.flag ? <em>{consignee.flag}</em> : undefined }] : []),
    ...(riskName ? [{ key: 'risk', icon: VAULT_ICON.shield, label: 'Risk Level', tone: riskTone, text: `${riskName} Risk`, lead: <span className="evv-tile__dot" /> }] : []),
    ...(location ? [{ key: 'loc', icon: VAULT_ICON.mapPin, label: 'Location', text: location }] : []),
    ...(consignee.contact ? [{ key: 'contact', icon: VAULT_ICON.user, label: 'Contact Person', text: consignee.contact, extra: consignee.phone ? <small>{consignee.phone}</small> : undefined }] : []),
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
          eyebrow={shp?.eyebrow ?? 'Consignee Evidence Vault'}
          code={shp?.code ?? consignee.id}
          name={shp?.name ?? consignee.company}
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
            <VaultStatCard tone="sky"    icon={VAULT_ICON.file}        label="Total Standard Documents" value={stdTotal} total={stdTotal} split={{ done: stdUp, open: stdPend }} />
            <VaultStatCard tone="green"  icon={VAULT_ICON.checkCircle} label="Verified / Uploaded"      value={stdUp}    total={stdTotal} status={{ text: stdPend ? 'Non-Compliant' : 'Compliant', bad: stdPend > 0 }} />
            <VaultStatCard tone="rose"   icon={VAULT_ICON.warning}     label="Pending"                  value={stdPend}  total={stdTotal} status={{ text: stdPend ? 'Action needed' : 'All clear', bad: stdPend > 0 }} />
            <VaultStatCard tone="teal"   icon={VAULT_ICON.home}        label="Company Due Diligence"    value={vault.company_dd.length}     total={stdTotal} split={catSplit(vault.company_dd)}     onClick={() => openTab('company-dd')} />
            <VaultStatCard tone="violet" icon={VAULT_ICON.owner}       label="Owner KYC"                value={vault.owner_kyc.length}      total={stdTotal} split={catSplit(vault.owner_kyc)}      onClick={() => openTab('owner-kyc')} />
            <VaultStatCard tone="amber"  icon={VAULT_ICON.monitor}     label="Trade License"            value={vault.trade_licenses.length} total={stdTotal} split={catSplit(vault.trade_licenses)} onClick={() => openTab('trade-licenses')} />
          </>) : (<>
            <VaultStatCard tone="sky"    icon={VAULT_ICON.file}        label="Total Case to Case Documents" value={c2cTotal} total={c2cTotal} split={{ done: c2cDone, open: c2cPend, doneLabel: 'signed', openLabel: 'pending' }} />
            <VaultStatCard tone="green"  icon={VAULT_ICON.checkCircle} label="Total Signed"                 value={c2cDone}  total={c2cTotal} status={{ text: 'Complete' }} />
            <VaultStatCard tone="rose"   icon={VAULT_ICON.clock}       label="Pending for Sign"             value={c2cPend}  total={c2cTotal} status={{ text: c2cPend ? 'Action needed' : 'All clear', bad: c2cPend > 0 }} />
            <VaultStatCard tone="teal"   icon={VAULT_ICON.file}        label="Trade Documents"              value={tdTotal}  total={c2cTotal} split={{ done: tdDone, open: tdTotal - tdDone, doneLabel: 'signed', openLabel: 'pending' }} />
            <VaultStatCard tone="violet" icon={VAULT_ICON.pen}         label="Total Agreements"             value={agrTotal} total={c2cTotal} split={{ done: agrDone, open: agrTotal - agrDone, doneLabel: 'signed', openLabel: 'pending' }} />
            <VaultStatCard tone="amber"  icon={VAULT_ICON.truck}       label="Total Shipments"              value={shipment ? dealRows.length : vault.total_shipments} total={shipment ? dealRows.length : vault.total_shipments} />
          </>)}
        </VaultStats>

        {tab === 'trade-documents' && !shipment ? (
          <VaultPartyToggle items={VAULT_DEAL_MODES} active={caseMode} onSelect={selectMode} />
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
            icon={tabMeta.glyph}
            title={tabMeta.sectionTitle ?? tabMeta.label}
            sub={caseModeOf(caseMode).sub}
            pills={vaultDealPills(dealList)}
            count={dealList.length}
            unit={VAULT_UNIT.shipment}
          >
            <VaultDealTable
              key={caseMode}
              rows={dealList}
              partyCols={caseModeOf(caseMode).partyCols}
              ratioCols={VAULT_DEAL_RATIO_COLS}
              empty={<VaultEmpty title={caseEmpty} />}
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
            sub={mirror ? `Same as Customer – ${mirror.code ?? mirror.name} · these are the customer's documents, uploads here update the customer` : sectionSub(tab)}
            pills={vaultStatusPills(docsForTab)}
            count={docsForTab.length}
            unit={VAULT_UNIT.doc}
          >
            <VaultDocTable
              key={tab}
              rows={docsForTab}
              authorityLabel="Issuing Authority"
              renderActions={d => (
                <VaultRowActions doc={d} partyName={uploadParty} ownerType="consignee" ownerId={consignee.db_id ?? null} category={DOC_CATEGORY[tab] ?? 'dd'}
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

      {/* Shipment Send-for-Signature — opens the preview + draggable signature
          box directly for the clicked doc. On send it reloads the vault so the
          row flips Draft → Pending. */}
      <ShipmentDocSendForSignature
        vault="Consignee"
        deal={shipDeal}
        target={shipSend}
        onClose={() => { sendQueue.current = []; setShipSend(null); }}
        onSent={() => { setShipSend(sendQueue.current.shift() ?? null); void reloadVault(); void reloadSignatures(); }}
      />

      {/* Document Overview popup — all documents for the chosen group in one
          flat list (name + status + download). */}
      {overview === 'standard' && (
        <VaultStdOverview
          code={consignee.id}
          name={consignee.company}
          rows={[
            ...vault.company_dd.map(doc => ({ doc, cat: 'dd' as const })),
            ...vault.owner_kyc.map(doc => ({ doc, cat: 'kyc' as const })),
            ...vault.trade_licenses.map(doc => ({ doc, cat: 'tl' as const })),
          ]}
          renderActions={({ doc, cat }) => (
            <VaultRowActions doc={doc} partyName={uploadParty} ownerType="consignee" ownerId={consignee.db_id ?? null} category={cat}
                             onReload={reloadVault} onBusyChange={onRowBusyChange} withDownload />
          )}
          onClose={() => setOverview(null)}
        />
      )}

      {overview === 'case-to-case' && (
        <VaultCaseOverview
          code={consignee.id}
          name={consignee.company}
          modes={shipment ? [caseModeOf(caseMode)] : CASE_MODES}
          initialMode={caseMode}
          rows={caseRows}
          focused={!!shipment}
          onClose={() => setOverview(null)}
        />
      )}

      {segOpen && (
        <PartyInfoPopup kind="seg" who="Consignee" code={consignee.id} name={consignee.company} domestic contacts={[]}
          segs={segItems.map(sg => { const st = sg.regulatory_status ?? segStatusOf(sg.name); return { name: sg.name, code: sg.code ?? '', reg: st ? (isHighReg(st) ? 'hi' as const : 'lo' as const) : null }; })}
          zIndex={VAULT_POPUP_Z} onClose={() => setSegOpen(false)} />
      )}
      {linkedOpen && (
        <LinkedCustomersPopup code={consignee.id} name={consignee.company} customers={linked} onClose={() => setLinkedOpen(false)} />
      )}
    </div>
    </ActionLockProvider>,
    document.body
  );
}

function LinkedCustomersPopup({ code, name, customers, onClose }: {
  code: string;
  name: string;
  customers: { code?: string | null; name?: string | null }[];
  onClose: () => void;
}) {
  const n = customers.length;
  return (
    <MasterPopup size="narrow" zIndex={VAULT_POPUP_Z} icon={VAULT_ICON.owner} title={`Linked Customers · ${code}`}
      sub={`${name} — ${n} customer${n === 1 ? '' : 's'}`} onClose={onClose}
      footer={<MasterPopupButton primary onClick={onClose}>Close</MasterPopupButton>}>
      <MasterPopupCard icon={VAULT_ICON.owner} title="Linked Customers" count={n}>
        <MasterPopupTable
          alignLeft
          maxRows={5}
          head={['Sr. No', 'Customer ID', 'Customer Name']}
          rows={customers.map((m, i) => [
            <MkSr n={i + 1} />,
            m.code ? <MkCodeChip>{m.code}</MkCodeChip> : <MkDash />,
            <MkClip text={m.name || '—'} max={40} />,
          ])}
        />
      </MasterPopupCard>
    </MasterPopup>
  );
}


function sectionSub(tab: TabKey): string {
  switch (tab) {
    case 'company-dd':       return 'Business registration, tax, compliance & identity documents';
    case 'owner-kyc':        return 'Director identity, address proof & personal compliance documents';
    case 'trade-licenses':   return 'Export, import & product-specific trade authorization licenses';
    case 'trade-documents':  return 'Shipments delivered to this consignee · consignee trade documents & agreements';
    case 'shipment-agreements': return 'Per-shipment compliance matrix grouped by customer-consignee link';
  }
}
