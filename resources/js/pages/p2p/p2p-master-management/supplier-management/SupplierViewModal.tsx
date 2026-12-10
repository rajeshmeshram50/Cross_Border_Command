import { Suspense, useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  MasterViewDrawer, MasterViewPanel, MasterViewItem, MasterViewChips, MasterViewChip, MasterViewMore, MasterViewStatus,
  MasterViewContact, MasterViewButton,
} from '../../../../components/master-kit';
import api from '../../../../api';
import { lazyPage } from '../../../../utils/lazyPage';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { mapBooksOf } from './serviceMapping';
import { supplierTypeRows, supplierSegmentRows, segmentCodeOf } from './supplierTypes';
import '../product-management/product-list.css';   // .prd-scope-tabs - the pill tabs
import type { Vendor } from './Vendors';
import { CategoryChip, supplierCategory } from './supplierCategory';
import type { VaultTally } from './vaultCounts';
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
  vendor_types?: { name?: string | null }[] | null;
  primary_address?: {
    address_line?: string | null;
    state_name?: string | null;
    country_name?: string | null;
    designation?: string | null;
  } | null;
  gst_scrutiny?: { status?: string | null; scrutiny_date?: string | null; last_filing_date?: string | null }[] | null;
  /* ?include=po_count,vault_summary: the PO total (the Purchase History "All" tab) and the Evidence Vault
     tallies, counted on the server exactly like vaultLegalCounts. */
  po_count?: number | null;
  vault_summary?: { standard?: VaultTally | null; case_to_case?: VaultTally | null } | null;
};
type LegalCounts = { standard: VaultTally; caseToCase: VaultTally };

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
/* Risk pill tone (Figma svd-st): High red, Medium amber, anything else green. */
const riskTone = (risk: string) => (/high|critical/i.test(risk) ? 'bad' : /medium/i.test(risk) ? 'warn' : 'ok');

/* The Map Product / Map Service cards, inline (no popup frame) - the same card, forms and saves as the
   list's Map popups. Loaded with that code so the drawer's header appears at once. */
const MappedProductsCard = lazyPage(() => import('./AddVendorModal').then(m => ({ default: m.MappedProductsViewPopup })));
const MappedServicesCard = lazyPage(() => import('./AddVendorModal').then(m => ({ default: m.MappedServicesPopup })));
const PurchaseHistory = lazyPage(() => import('./SupplierPurchaseHistory'));
const SupplierInfoPopup = lazyPage(() => import('./AddVendorModal').then(m => ({ default: m.SupplierInfoPopup })));
/* Supplier types shown in the header; the rest open in the Supplier Types popup (as in the list). */
/* Supplier Type and Supplier Segment show two chips, then "+N more" (opens the full list). */
const CHIPS_SHOWN = 2;
/* A segment chip shows at most 10 characters of the name ("…" after); the full name is on hover. */
const SEG_CHIP_MAX = 10;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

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
    const r = await api.get<{ data?: Row[] }>(`/vendors/${vendorId}/service-mappings`, { params: { status: 'active' } });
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
    /* Nothing required (0 / 0) is not a risk: the green "None required" state, not the red 0%. */
    <div className={`spv-lc spv-lc--${total ? levelOf(pct) : 'ok'}`}>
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

function LegalStatusPanel(props: { counts: LegalCounts | null; loading: boolean; intl: boolean; gst: LiteDetail['gst_scrutiny']; gstLoading: boolean; onOpenVault: () => void }) {
  const counts = props.counts;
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
  const [tab, setTab] = useState<ViewTab>('map');
  const [poCount, setPoCount] = useState<number | null>(null);
  const onPoCount = useCallback((n: number) => setPoCount(n), []);
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);
  const [segmentsOpen, setSegmentsOpen] = useState(false);
  /* A supplier maps products, services or both, by its types (the list's own rule). */
  const books = mapBooksOf(s.type);
  const bucket = books.bucket;
  /* Both cards report their count; the tab shows the sum. */
  const [counts, setCounts] = useState<{ p: number | null; s: number | null }>({ p: null, s: null });
  const onProductCount = useCallback((n: number) => setCounts(c => ({ ...c, p: n })), []);
  const onServiceCount = useCallback((n: number) => setCounts(c => ({ ...c, s: n })), []);
  const mappedCount = (books.goods && counts.p === null) || (bucket && counts.s === null)
    ? null
    : (books.goods ? counts.p ?? 0 : 0) + (bucket ? counts.s ?? 0 : 0);

  /* One call for the header, the Legal Status panel and the Purchase History count:
     the lite detail with the PO total and the vault tallies (include=po_count,vault_summary). */
  useEffect(() => {
    let live = true;
    api.get<{ data: LiteDetail }>(`/vendors/${s.id}`, { params: { lite: 1, include: 'po_count,vault_summary' } })
      .then(r => {
        if (!live) return;
        const d = r.data?.data ?? null;
        setDetail(d);
        if (typeof d?.po_count === 'number') setPoCount(d.po_count);
      })
      .catch(() => { /* the header still shows what the list row has */ })
      .finally(() => { if (live) setDetailDone(true); });
    return () => { live = false; };
  }, [s.id]);
  const vs = detail?.vault_summary;
  const legalCounts: LegalCounts | null = vs
    ? { standard: vs.standard ?? NO_TALLY, caseToCase: vs.case_to_case ?? NO_TALLY }
    : null;

  const pa = detail?.primary_address;
  const country = dash(pa?.country_name) || dash(s.country);
  const intl = !!country && country.toLowerCase() !== 'india';
  const legalName = dash(detail?.legal_name) || dash(s.legalName);
  /* Every saved type: the detail's list, else the list row's (vendor_type_name is only the main type). */
  const detailTypes = (detail?.vendor_types ?? []).map(t => t.name ?? '').filter(Boolean).join(', ');
  const types = (detailTypes || dash(s.type) || dash(detail?.vendor_type_name)).split(',').map(t => t.trim()).filter(Boolean);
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
        ['Supplier Segment', segments.map(g => { const c = segmentCodeOf(g); return c ? `${g.name} (${c})` : g.name; }).join(', ') || '—'],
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
      const mapped = await loadMappedForExport(s.id, !books.goods);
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

  /* The Master Kit's view drawer (the frame, header, tabs and footer); the Legal Status panel and the tab
     content are the Supplier's own. */
  return (
    <>
      <MasterViewDrawer<ViewTab>
        icon={SPV_ICO.building}
        code={s.code}
        title={s.companyName}
        subline={<>{legalName && legalName !== s.companyName && <>{legalName} </>}<em>· {intl ? 'International' : 'Domestic'} supplier</em></>}
        chips={<>
          <CategoryChip category={s.category} />
          {risk && <MasterViewStatus tone={riskTone(risk)}>{/risk/i.test(risk) ? risk : `${risk} Risk`}</MasterViewStatus>}
        </>}
        panels={<>
          <MasterViewPanel>
            <MasterViewItem icon={SPV_ICO.type} label="Supplier Type">
              {types.length
                ? (
                  <MasterViewChips>
                    {types.slice(0, CHIPS_SHOWN).map(t => <MasterViewChip key={t} type>{t}</MasterViewChip>)}
                    {types.length > CHIPS_SHOWN && <MasterViewMore count={types.length - CHIPS_SHOWN} onClick={() => setTypesOpen(true)} />}
                  </MasterViewChips>
                )
                : <b>—</b>}
            </MasterViewItem>
            <MasterViewItem icon={SPV_ICO.layers} label="Supplier Segment">
              {segments.length
                ? (
                  <MasterViewChips>
                    {segments.slice(0, CHIPS_SHOWN).map(g => <MasterViewChip key={g.id} code={segmentCodeOf(g) ?? undefined}><span className="spv-seg-name" title={g.name}>{clip(g.name, SEG_CHIP_MAX)}</span></MasterViewChip>)}
                    {segments.length > CHIPS_SHOWN && <MasterViewMore count={segments.length - CHIPS_SHOWN} onClick={() => setSegmentsOpen(true)} />}
                  </MasterViewChips>
                )
                : <b>—</b>}
            </MasterViewItem>
            <MasterViewItem icon={SPV_ICO.pin} label="Registered Office">
              {detailDone ? <b title={address}>{address || '—'}</b> : <Shimmer width="70%" height={13} radius={5} />}
              {place && <span>{place}</span>}
            </MasterViewItem>
            <MasterViewItem icon={SPV_ICO.doc} label={intl ? 'Tax ID' : 'GSTIN'}>
              {!detailDone ? <Shimmer width={130} height={26} radius={7} /> : taxId ? <b className="mk-vw-mono">{taxId}</b> : <b>—</b>}
              {s.createdOn && <span>Supplier since {s.createdOn}</span>}
            </MasterViewItem>
            <MasterViewContact name={contact || undefined} designation={designation || undefined} phone={dash(s.phone) || undefined} email={dash(s.email) || undefined} />
          </MasterViewPanel>
          <LegalStatusPanel counts={legalCounts} loading={!detailDone} intl={intl} gst={detail?.gst_scrutiny} gstLoading={!detailDone} onOpenVault={props.onOpenVault} />
        </>}
        tabs={[
          { key: 'map', label: 'Mapped Products & Services', icon: TAB_ICO.map, count: mappedCount },
          { key: 'po', label: 'Purchase History', icon: TAB_ICO.po, count: poCount },
        ]}
        tab={tab}
        onTab={setTab}
        footerIcon={SPV_ICO.buildingSm}
        footerTitle={`${s.code} · ${s.companyName}`}
        footerMeta={mappedCount != null && poCount != null ? footMeta : null}
        actions={(
          <MasterViewButton primary onClick={() => { void onExport(); }} disabled={exporting} aria-busy={exporting || undefined}>
            {SPV_ICO.excel}{exporting ? 'Exporting…' : 'Export to Excel'}
          </MasterViewButton>
        )}
        onClose={props.onClose}
      >
        {/* .sup-map: the Map popups' card styles (search box, table, money cells). */}
        <div className="sup-map">
          {tab === 'map' && (
            <Suspense fallback={<CardShimmer />}>
              <div className="sup-map-both">
                {books.goods && (
                  <MappedProductsCard inline vendorId={s.id} code={s.code} name={s.companyName}
                    segments={s.segments} onCount={onProductCount} onChanged={props.onChanged} />
                )}
                {bucket && (
                  <MappedServicesCard inline vendorId={s.id} bucket={bucket} international={intl}
                    code={s.code} name={s.companyName} onCount={onServiceCount} onChanged={props.onChanged} />
                )}
              </div>
            </Suspense>
          )}
          {tab === 'po' && (
            <Suspense fallback={<CardShimmer />}>
              <PurchaseHistory vendorId={s.id} supplierName={s.companyName} onTotal={onPoCount} />
            </Suspense>
          )}
        </div>
      </MasterViewDrawer>
      {typesOpen && (
        <Suspense fallback={null}>
          <SupplierInfoPopup
            title={`Supplier Types · ${s.code}`}
            sub={`${s.companyName} — ${types.length} types mapped`}
            icon="tag"
            cardTitle="Mapped Supplier Types"
            head={['Sr. No', 'Supplier Type', 'Type Group']}
            rows={supplierTypeRows(types)}
            alignLeft
            onClose={() => setTypesOpen(false)}
          />
        </Suspense>
      )}
      {segmentsOpen && (
        <Suspense fallback={null}>
          <SupplierInfoPopup
            title={`Supplier Segments · ${s.code}`}
            sub={`${s.companyName} — ${segments.length} segment${segments.length === 1 ? '' : 's'} mapped`}
            icon="layers"
            cardTitle="Mapped Segments"
            head={['Sr. No', 'Segment ID', 'Segment Name', 'Regulatory Type']}
            rows={supplierSegmentRows(segments)}
            alignLeft
            onClose={() => setSegmentsOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
