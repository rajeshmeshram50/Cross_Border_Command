import { Suspense, useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { lazyPage } from '../../../../utils/lazyPage';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { serviceBucketOf } from './serviceMapping';
import '../product-management/product-list.css';   // .prd-scope-tabs - the pill tabs
import type { Vendor } from './Vendors';
import { CategoryChip, supplierCategory } from './supplierCategory';
import type { VaultData } from './SupplierEvidenceVaultModal';
import { vaultLegalCounts, type VaultTally } from './vaultCounts';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import './supplier-list.css';   // .sup-flag category chip
import './supplier-wizard.css'; // .svw-btn - the wizard footer's 40px buttons
import './supplier-view.css';

/* Supplier View (Figma svdRender): a right-side drawer opened from the list's eye icon.
   Header: code, name, legal name, category, risk; the Supplier details panel; the Legal Status panel.
   It draws at once from the list row and fills in GSTIN, address line and designation from the
   lite detail call. */

type LiteDetail = {
  legal_name?: string | null;
  gst_number?: string | null;
  vendor_type_name?: string | null;
  primary_address?: {
    address_line?: string | null;
    state_name?: string | null;
    country_name?: string | null;
    designation?: string | null;
  } | null;
  gst_scrutiny?: { status?: string | null; scrutiny_date?: string | null; last_filing_date?: string | null }[] | null;
};

const ico = (d: ReactNode, size = 13) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
const SPV_ICO = {
  building: ico(<><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="6" x2="9.01" y2="6" /><line x1="15" y1="6" x2="15.01" y2="6" /><line x1="9" y1="10" x2="9.01" y2="10" /><line x1="15" y1="10" x2="15.01" y2="10" /><line x1="9" y1="14" x2="9.01" y2="14" /><line x1="15" y1="14" x2="15.01" y2="14" /><path d="M10 22v-4h4v4" /></>, 24),
  tag: ico(<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />, 10),
  close: ico(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 14),
  buildingSm: ico(<><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="6" x2="9.01" y2="6" /><line x1="15" y1="6" x2="15.01" y2="6" /><line x1="9" y1="10" x2="9.01" y2="10" /><line x1="15" y1="10" x2="15.01" y2="10" /><path d="M10 22v-4h4v4" /></>, 14),
  excel: ico(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M8 13l4 5M12 13l-4 5" /></>, 13),
  type: ico(<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />),
  layers: ico(<><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></>),
  pin: ico(<><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>),
  doc: ico(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  phone: ico(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />, 11),
  mail: ico(<><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22,6 12,13 2,6" /></>, 11),
};

const dash = (v?: string | null) => (v && v.trim() && v.trim() !== '—' ? v.trim() : '');
const initialsOf = (name: string) => name.trim().split(/\s+/).map(w => w[0] ?? '').join('').slice(0, 2).toUpperCase() || '?';
/* Risk pill tone (Figma svd-st): High red, Medium amber, anything else green. */
const riskTone = (risk: string) => (/high|critical/i.test(risk) ? 'bad' : /medium/i.test(risk) ? 'warn' : 'ok');

/** One labelled item of the Supplier details panel (Figma svd-pi). */
function ProfileItem(props: { icon: ReactNode; label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`spv-pi${props.wide ? ' spv-pi--wide' : ''}`}>
      <span className="spv-pi__i">{props.icon}</span>
      <div className="spv-pi__t"><small>{props.label}</small>{props.children}</div>
    </div>
  );
}

/* The Map Product / Map Service cards, inline (no popup frame) - the same card, forms and saves as the
   list's Map popups. Loaded with that code so the drawer's header appears at once. */
const MappedProductsCard = lazyPage(() => import('./AddVendorModal').then(m => ({ default: m.MappedProductsViewPopup })));
const MappedServicesCard = lazyPage(() => import('./AddVendorModal').then(m => ({ default: m.MappedServicesPopup })));
const PurchaseHistory = lazyPage(() => import('./SupplierPurchaseHistory'));

/** The tab card while its code loads: header bar (icon, title, search, button) and table rows. */
function CardShimmer() {
  return (
    <div className="apm-sup-card spv-cardsh" aria-busy="true" aria-label="Loading">
      <div className="spv-cardsh__bar">
        <Shimmer width={32} height={32} radius={10} />
        <span className="spv-cardsh__t"><Shimmer width={160} height={12} radius={5} /><Shimmer width={220} height={9} radius={5} /></span>
        <Shimmer width={420} height={48} radius={12} />
        <Shimmer width={140} height={40} radius={12} />
      </div>
      <ShimmerTable rows={4} cols={8} />
    </div>
  );
}

type ViewTab = 'map' | 'po';
const TAB_ICO = {
  map: ico(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>),
  po: ico(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>),
};

/* ── Export to Excel (Figma svdExport): the supplier's details and its mapped products or services,
      one sheet each. xlsx is loaded only when the button is used. ── */
type ExportRows = { details: [string, string][]; mapped: { sheet: string; head: string[]; rows: (string | number)[][] } | null };

async function loadMappedForExport(vendorId: number, services: boolean): Promise<ExportRows['mapped']> {
  if (services) {
    type Row = { service_code?: string | null; service_name?: string | null; price?: number | string | null; currency?: string | null; gst_percentage?: number | string | null; gst_amount?: number | string | null; total_amount?: number | string | null; status?: string | null };
    const r = await api.get<{ data?: Row[] }>(`/vendors/${vendorId}/service-mappings`);
    const list = (r.data?.data ?? []).filter(m => (m.status ?? 'active') === 'active');
    return {
      sheet: 'Mapped Services',
      head: ['Sr. No', 'Service Code', 'Service', 'Currency', 'Price', 'GST %', 'GST Amount', 'Total Cost'],
      rows: list.map((m, i) => [i + 1, m.service_code ?? '', m.service_name ?? '', m.currency ?? 'INR', Number(m.price ?? 0), Number(m.gst_percentage ?? 0), Number(m.gst_amount ?? 0), Number(m.total_amount ?? 0)]),
    };
  }
  type Row = { product_code?: string | null; product_name?: string | null; segment?: string | null; hsn_sac_code?: string | null; uom?: string | null; purchase_price?: number | string | null; gst_percentage?: number | string | null; gst_amount?: number | string | null; total_amount?: number | string | null };
  const r = await api.get<{ data?: Row[] } | Row[]>(`/vendors/${vendorId}/product-mappings`);
  const list = Array.isArray(r.data) ? r.data : (r.data?.data ?? []);
  return {
    sheet: 'Mapped Products',
    head: ['Sr. No', 'Product Code', 'Product', 'Segment', 'HSN', 'UOM', 'Price', 'GST %', 'GST Amount', 'Total Cost'],
    rows: list.map((m, i) => [i + 1, m.product_code ?? '', m.product_name ?? '', m.segment ?? '', m.hsn_sac_code ?? '', m.uom ?? '', Number(m.purchase_price ?? 0), Number(m.gst_percentage ?? 0), Number(m.gst_amount ?? 0), Number(m.total_amount ?? 0)]),
  };
}

async function exportToExcel(fileBase: string, data: ExportRows) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const details = XLSX.utils.aoa_to_sheet([['Supplier Details', ''], ...data.details]);
  details['!cols'] = [{ wch: 22 }, { wch: 60 }];
  XLSX.utils.book_append_sheet(wb, details, 'Supplier Details');
  if (data.mapped) {
    const sheet = XLSX.utils.aoa_to_sheet([data.mapped.head, ...data.mapped.rows]);
    sheet['!cols'] = data.mapped.head.map(h => ({ wch: Math.max(10, h.length + 4) }));
    XLSX.utils.book_append_sheet(wb, sheet, data.mapped.sheet);
  }
  XLSX.writeFile(wb, `${fileBase}_Supplier_Details.xlsx`);
}

/* ── Supplier Legal Status (Figma svdHdrDetails right panel) ── */
type Level = 'ok' | 'warn' | 'bad';
const levelOf = (pct: number): Level => (pct === 100 ? 'ok' : pct >= 60 ? 'warn' : 'bad');
const pctOf = (t: VaultTally) => (t.total ? Math.round((t.done / t.total) * 100) : 0);
const LEVEL_TITLE: Record<Level, string> = { ok: 'Fully compliant', warn: 'Partially compliant', bad: 'Compliance at risk' };
/** "2026-08-18" -> "18/08/2026". */
const dmy = (iso?: string | null) => {
  const m = String(iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
};

const LEGAL_ICO = {
  shieldCheck: ico(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M9 12l2 2 4-4" /></>, 14),
  clipboardCheck: ico(<><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M9 14l2 2 4-4" /></>, 14),
  chevR: ico(<polyline points="9 18 15 12 9 6" />, 12),
  check: ico(<polyline points="20 6 9 17 4 12" />, 10),
  cal: ico(<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>, 11),
  tick: ico(<polyline points="20 6 9 17 4 12" />, 11),
};

/** One document group card: icon, name, done / total, percent, a bar per document, status. */
function LegalCard(props: { icon: ReactNode; name: string; tally: VaultTally }) {
  const { done, total } = props.tally;
  const pct = pctOf(props.tally);
  const missing = total - done;
  return (
    <div className={`spv-lc spv-lc--${levelOf(pct)}`}>
      <div className="spv-lc__hd">
        <span className="spv-lc__ico">{props.icon}</span>
        <div className="spv-lc__t"><b title={props.name}>{props.name}</b><span><em>{done}</em> / {total} docs</span></div>
        <span className="spv-lc__pc">{pct}<small>%</small></span>
      </div>
      <div className="spv-lc__seg" style={{ gridTemplateColumns: `repeat(${Math.max(total, 1)}, 1fr)` }}>
        {Array.from({ length: Math.max(total, 1) }, (_, i) => <i key={i} className={i < done ? 'on' : undefined} />)}
      </div>
      <span className="spv-lc__st">{missing > 0 ? <><i />{missing} missing</> : <>{LEGAL_ICO.check}{total ? 'All on file' : 'None required'}</>}</span>
    </div>
  );
}

/** A document group card while the vault loads: the card's own frame (icon, name, docs, %, bar,
    status) in shimmer, so the panel keeps its final shape and the placeholders read on the teal. */
function LegalCardShimmer() {
  return (
    <div className="spv-lc" aria-hidden>
      <div className="spv-lc__hd">
        <Shimmer width={28} height={28} radius={9} />
        <div className="spv-lc__t spv-lc__t--sh"><Shimmer width="65%" height={11} radius={4} /><Shimmer width={56} height={9} radius={4} /></div>
        <Shimmer width={30} height={16} radius={5} />
      </div>
      <Shimmer height={6} radius={3} />
      <Shimmer width={84} height={18} radius={999} />
    </div>
  );
}

const NO_TALLY: VaultTally = { done: 0, total: 0 };

function LegalStatusPanel(props: { vault: VaultData | null; loading: boolean; intl: boolean; gst: LiteDetail['gst_scrutiny']; gstLoading: boolean; onOpenVault: () => void }) {
  const counts = props.vault ? vaultLegalCounts(props.vault) : null;
  const waiting = props.loading && !counts;
  const all: VaultTally = counts
    ? { done: counts.standard.done + counts.caseToCase.done, total: counts.standard.total + counts.caseToCase.total }
    : { done: 0, total: 0 };
  const pct = pctOf(all);
  const level = levelOf(pct);
  const missing = all.total - all.done;
  /* The latest scrutiny entry is the one that counts. */
  const gst = [...(props.gst ?? [])].sort((a, b) => String(b.scrutiny_date ?? '').localeCompare(String(a.scrutiny_date ?? '')))[0];
  const gstOk = /active/i.test(gst?.status ?? '');

  return (
    <div className={`spv-panel spv-legal spv-legal--${level}`}>
      <div className="spv-legal__top">
        <span className="spv-ring" style={{ '--p': `${Math.round(pct * 3.6)}deg` } as CSSProperties}>
          <span className="spv-ring__in">
            {waiting ? <Shimmer width={30} height={14} radius={5} /> : <b>{counts ? pct : '—'}<i>%</i></b>}
            <em>Score</em>
          </span>
        </span>
        <div className="spv-legal__t">
          <small>Supplier Legal Status</small>
          {waiting ? (
            <>
              <Shimmer width={170} height={15} radius={5} />
              <Shimmer width={210} height={10} radius={5} />
            </>
          ) : (
            <>
              <b>{all.total ? LEVEL_TITLE[level] : 'No documents required'}{all.total > 0 && <span className="spv-chip3">{missing ? `${missing} missing` : 'Verified'}</span>}</b>
              <span><em>{all.done}</em> of {all.total} compliance documents on file</span>
            </>
          )}
        </div>
        <button type="button" className="spv-vault-btn" onClick={props.onOpenVault}>{LEGAL_ICO.shieldCheck}Evidence Vault{LEGAL_ICO.chevR}</button>
      </div>
      <div className="spv-lcs">
        {waiting ? (
          <><LegalCardShimmer /><LegalCardShimmer /></>
        ) : (
          /* Vault failed or empty: the cards still show, at 0 / 0. */
          <>
            <LegalCard icon={LEGAL_ICO.shieldCheck} name="Standard Documents" tally={counts?.standard ?? NO_TALLY} />
            <LegalCard icon={LEGAL_ICO.clipboardCheck} name="Case to Case Documents & Agreements" tally={counts?.caseToCase ?? NO_TALLY} />
          </>
        )}
      </div>
      <div className="spv-gst">
        {props.intl ? (
          <><span className="spv-gst__pill spv-gst__pill--na">GST not applicable</span><span>International supplier</span></>
        ) : props.gstLoading ? (
          <>
            <Shimmer width={92} height={24} radius={999} />
            <Shimmer width={130} height={11} radius={5} />
            <Shimmer width={120} height={11} radius={5} />
          </>
        ) : gst ? (
          <>
            <span className={`spv-gst__pill spv-gst__pill--${gstOk ? 'ok' : 'bad'}`}><i />GST {gst.status}</span>
            <span className="spv-gst__d">{LEGAL_ICO.cal}Scrutiny <b>{dmy(gst.scrutiny_date)}</b></span>
            <span className="spv-gst__d">{LEGAL_ICO.tick}Last filed <b>{dmy(gst.last_filing_date)}</b></span>
          </>
        ) : (
          <span className="spv-gst__pill spv-gst__pill--na">No GST scrutiny recorded yet</span>
        )}
      </div>
    </div>
  );
}

export default function SupplierViewModal(props: { supplier: Vendor; onClose: () => void; onOpenVault: () => void; onChanged?: () => void }) {
  const s = props.supplier;
  const [detail, setDetail] = useState<LiteDetail | null>(null);
  /* The lite detail has answered (or failed): until then its fields shimmer. */
  const [detailDone, setDetailDone] = useState(false);
  const [vault, setVault] = useState<VaultData | null>(null);
  const [vaultLoading, setVaultLoading] = useState(true);
  const [tab, setTab] = useState<ViewTab>('map');
  const [mappedCount, setMappedCount] = useState<number | null>(null);
  const onMappedCount = useCallback((n: number) => setMappedCount(n), []);
  const [poCount, setPoCount] = useState<number | null>(null);
  const onPoCount = useCallback((n: number) => setPoCount(n), []);
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  /* A supplier maps products or services, by its type (the list's own rule). */
  const bucket = serviceBucketOf(s.type);
  const segmentIds = (s.segmentItems ?? []).map(g => g.id).filter((id): id is number => typeof id === 'number');

  useEffect(() => {
    let live = true;
    api.get<{ data: LiteDetail }>(`/vendors/${s.id}`, { params: { lite: 1 } })
      .then(r => { if (live) setDetail(r.data?.data ?? null); })
      .catch(() => { /* the header still shows what the list row has */ })
      .finally(() => { if (live) setDetailDone(true); });
    return () => { live = false; };
  }, [s.id]);

  /* The supplier's PO count for the Purchase History tab, before the tab is opened (one row asked). */
  useEffect(() => {
    let live = true;
    api.get<{ meta?: { total?: number } }>('/p2p/orders', { params: { vendor_id: s.id, per_page: 1 } })
      .then(r => { if (live && typeof r.data?.meta?.total === 'number') setPoCount(r.data.meta.total); })
      .catch(() => { /* the tab shows the count once it loads */ });
    return () => { live = false; };
  }, [s.id]);

  /* The Evidence Vault's documents, for the Legal Status panel. */
  useEffect(() => {
    let live = true;
    setVaultLoading(true);
    api.get<{ data: VaultData | null }>(`/segment-uploads/supplier/${s.id}/vault`)
      .then(r => { if (live) setVault(r.data?.data ?? null); })
      .catch(() => { if (live) setVault(null); })
      .finally(() => { if (live) setVaultLoading(false); });
    return () => { live = false; };
  }, [s.id]);

  /* The page behind must not scroll while the drawer is open (html and body both). */
  useEffect(() => {
    const els = [document.documentElement, document.body];
    const prev = els.map(e => e.style.overflow);
    els.forEach(e => { e.style.overflow = 'hidden'; });
    return () => els.forEach((e, i) => { e.style.overflow = prev[i]; });
  }, []);

  const pa = detail?.primary_address;
  const country = dash(pa?.country_name) || dash(s.country);
  const intl = !!country && country.toLowerCase() !== 'india';
  const legalName = dash(detail?.legal_name) || dash(s.legalName);
  const types = (dash(detail?.vendor_type_name) || dash(s.type)).split(',').map(t => t.trim()).filter(Boolean);
  const segments = s.segmentItems ?? [];
  const address = dash(pa?.address_line);
  /* "Maharashtra · India" under the address line (Figma; the state code is no longer shown). */
  const place = [dash(pa?.state_name) || dash(s.state), country].filter(Boolean).join(' · ');
  const taxId = dash(detail?.gst_number);
  const contact = dash(s.contactName);
  const designation = dash(pa?.designation);
  const risk = dash(s.risk);

  const onExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const details: [string, string][] = [
        ['Supplier Code', s.code],
        ['Supplier Name', s.companyName],
        ['Legal Name', legalName || '—'],
        ['Supplier Type', types.join(', ') || '—'],
        ['Supplier Segment', segments.map(g => (g.code ? `${g.name} (${g.code})` : g.name)).join(', ') || '—'],
        ['Category', supplierCategory(s.category)?.label ?? '—'],
        ['Risk Level', risk || '—'],
        ['Registered Office', address || '—'],
        ['State', dash(pa?.state_name) || dash(s.state) || '—'],
        ['Country', country || '—'],
        [intl ? 'Tax ID' : 'GSTIN', taxId || '—'],
        ['Contact Person', contact ? `${contact}${designation ? ` (${designation})` : ''}` : '—'],
        ['Phone', dash(s.phone) || '—'],
        ['Email', dash(s.email) || '—'],
      ];
      const mapped = await loadMappedForExport(s.id, !!bucket);
      await exportToExcel(`${s.code}_${s.companyName.replace(/[^A-Za-z0-9]+/g, '_')}`, { details, mapped });
      toast.success('Exported', `${s.code} saved to Excel.`);
    } catch {
      toast.error('Export failed', 'Could not create the Excel file. Please try again.');
    } finally { setExporting(false); }
  };
  const footMeta = [
    mappedCount != null ? `${mappedCount} mapped` : '',
    poCount != null ? `${poCount} purchase order${poCount === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' · ');

  return createPortal((
    <div className="spv-ov" role="dialog" aria-modal="true" aria-label={`${s.code} ${s.companyName}`}>
      <div className="spv-scrim" />
      <aside className="spv">
        <header className="spv-hd">
          <div className="spv-hd__top">
            <span className="spv-hd__ico">{SPV_ICO.building}</span>
            <div className="spv-hd__t">
              <div className="spv-hd__nm">
                <span className="spv-hd__id"><em>{SPV_ICO.tag}</em><b>{s.code}</b></span>
                <h3 title={s.companyName}>{s.companyName}</h3>
              </div>
              <div className="spv-hd__l2">
                <span className="spv-hd__cat">
                  {legalName && legalName !== s.companyName && <>{legalName} </>}
                  <em>· {intl ? 'International' : 'Domestic'} supplier</em>
                </span>
                <i className="spv-hd__sep" />
                <span className="spv-hd__chips">
                  <CategoryChip category={s.category} />
                  {risk && <span className={`spv-st spv-st--${riskTone(risk)}`}><i />{/risk/i.test(risk) ? risk : `${risk} Risk`}</span>}
                </span>
              </div>
            </div>
            <button type="button" className="spv-x" onClick={props.onClose} aria-label="Close">{SPV_ICO.close}</button>
          </div>

          <div className="spv-hwrap">
            <div className="spv-panel spv-prof">
              <ProfileItem icon={SPV_ICO.type} label="Supplier Type">
                {types.length
                  ? <div className="spv-chips">{types.map(t => <span key={t} className="spv-chip spv-chip--type"><i />{t}</span>)}</div>
                  : <b>—</b>}
              </ProfileItem>
              <ProfileItem icon={SPV_ICO.layers} label="Supplier Segment">
                {segments.length
                  ? <div className="spv-chips">{segments.map(g => <span key={g.id} className="spv-chip">{g.name}{g.code && <em>{g.code}</em>}</span>)}</div>
                  : <b>—</b>}
              </ProfileItem>
              <ProfileItem icon={SPV_ICO.pin} label="Registered Office">
                {detailDone ? <b title={address}>{address || '—'}</b> : <Shimmer width="70%" height={13} radius={5} />}
                {place && <span>{place}</span>}
              </ProfileItem>
              <ProfileItem icon={SPV_ICO.doc} label={intl ? 'Tax ID' : 'GSTIN'}>
                {!detailDone ? <Shimmer width={130} height={26} radius={7} /> : taxId ? <b className="spv-mono">{taxId}</b> : <b>—</b>}
                {s.createdOn && <span>Supplier since {s.createdOn}</span>}
              </ProfileItem>
              <div className="spv-pi spv-pi--wide">
                <span className="spv-av">{initialsOf(contact || '?')}</span>
                <div className="spv-pi__t">
                  <small>Primary Contact</small>
                  <b>{contact || '—'}{designation && <em>{designation}</em>}</b>
                  <div className="spv-cl">
                    {dash(s.phone) && <span>{SPV_ICO.phone}{s.phone}</span>}
                    {dash(s.email) && <span>{SPV_ICO.mail}{s.email}</span>}
                  </div>
                </div>
              </div>
            </div>
            <LegalStatusPanel vault={vault} loading={vaultLoading} intl={intl} gst={detail?.gst_scrutiny} gstLoading={!detailDone} onOpenVault={props.onOpenVault} />
          </div>
        </header>

        <div className="spv-body">
          <div className="prd-scope-tabs spv-tabs" role="tablist">
            {([
              ['map', 'Mapped Products & Services', mappedCount],
              ['po', 'Purchase History', poCount],
            ] as [ViewTab, string, number | null][]).map(([key, label, count]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key}
                className={`prd-scope-tab${tab === key ? ' is-on' : ''}`} onClick={() => setTab(key)}>
                <span className="prd-scope-tab__ico">{TAB_ICO[key]}</span>{label}
                {count != null ? <span className="prd-scope-cnt">{count}</span> : <Shimmer width={24} height={17} radius={999} />}
              </button>
            ))}
          </div>
          {/* .sup-map: the Map popups' card styles (search box, table, money cells). */}
          <div className="spv-tabbody sup-map">
            {tab === 'map' && (
              <Suspense fallback={<CardShimmer />}>
                {bucket ? (
                  <MappedServicesCard inline vendorId={s.id} bucket={bucket} international={intl}
                    code={s.code} name={s.companyName} onCount={onMappedCount} onChanged={props.onChanged} />
                ) : (
                  <MappedProductsCard inline vendorId={s.id} code={s.code} name={s.companyName}
                    segments={s.segments} segmentIds={segmentIds} onCount={onMappedCount} onChanged={props.onChanged} />
                )}
              </Suspense>
            )}
            {tab === 'po' && (
              <Suspense fallback={<CardShimmer />}>
                <PurchaseHistory vendorId={s.id} supplierName={s.companyName} onTotal={onPoCount} />
              </Suspense>
            )}
          </div>
        </div>

        <footer className="spv-ft">
          <span className="spv-ft__i">
            <span className="spv-ft__ico">{SPV_ICO.buildingSm}</span>
            <span><b>{s.code} · {s.companyName}</b>{mappedCount != null && poCount != null ? <small>{footMeta}</small> : <Shimmer width={150} height={10} radius={5} />}</span>
          </span>
          <div className="spv-ft__a">
            <button type="button" className="svw-btn svw-btn--ghost" onClick={props.onClose}>Close</button>
            <button type="button" className="svw-btn svw-btn--primary" onClick={() => { void onExport(); }} disabled={exporting} aria-busy={exporting || undefined}>
              {SPV_ICO.excel}
              {exporting ? 'Exporting…' : 'Export to Excel'}
            </button>
          </div>
        </footer>
      </aside>
    </div>
  ), document.body);
}
