import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties } from 'react';
import { SegmentNameBadge, useSegmentStatusByName } from '../../../../components/ui/SegmentBadge';
import '../../../../components/ui/DataTable.css';
import '../../../p2p/p2p-master-management/supplier-management/supplier-management.css';
import './SalesConsignee.css';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { useTheme } from '../../../../contexts/ThemeContext';
import BaseTooltip from '../../../../components/ui/Tooltip';
// Consignee tooltips follow the active app theme (light pill in light mode)
// instead of the shared component's always-dark default — QA #34.
const Tooltip = (props: ComponentProps<typeof BaseTooltip>) => <BaseTooltip themed {...props} />;
import DeleteConfirmModal from '../../../../components/ui/DeleteConfirmModal';
import { type ConsigneeRow } from './AddConsigneeModal';
import { type ConsigneeVaultTarget } from './ConsigneeEvidenceVaultModal';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import WorklistPager from '../../../../components/ui/WorklistPager';
import api from '../../../../api';
import TableContainer from '../../../../velzon/Components/Common/TableContainerReactTable';
import { MasterSelect } from '../../../../components/ui/MasterSelect';
import { truncSegment } from '../../../../utils/segmentLabel';
import PartyFilterModal, {
  applyPartyFilters,
  countPartyFilterValues,
  isDomesticParty,
  CONSIGNEE_FACETS,
  type PartyFilters,
} from '../PartyFilterModal';

// The two heavy consignee modals are code-split — their chunks download only
// when first opened, not on the list's first paint. (DeleteConfirmModal stays
// eager: it's a small shared dialog and should appear instantly.)
const AddConsigneeModal = lazyPage(() => import('./AddConsigneeModal'));
const ConsigneeEvidenceVaultModal = lazyPage(() => import('./ConsigneeEvidenceVaultModal'));
const ConsigneeCustomersModal = lazyPage(() => import('./ConsigneeCustomersModal'));
import { readCustomerMasterBundle, writeCustomerMasterBundle } from '../customer/customerBundleCache';
import SearchClear from '../../../../components/ui/SearchClear';
import { lazyPage } from '../../../../utils/lazyPage';
import FilterChipsBar from '../FilterChipsBar';
import { useIsClipped } from '../../../../components/ui/DataTable';
import useDismissPopover from '../../../../hooks/useDismissPopover';
const RISK_COLORS: Record<string, { bg: string; color: string; dot: string }> = {
  'Low':    { bg:'rgba(34,197,94,0.12)',  color:'#16a34a', dot:'#10b981' },
  'Medium': { bg:'rgba(245,158,11,0.14)', color:'#d97706', dot:'#f59e0b' },
  'High':   { bg:'rgba(239,68,68,0.12)',  color:'#dc2626', dot:'#ef4444' },
};

/** 12 entries per page; the table card is sized to fit exactly 12 rows. */
const TABLE_ROWS = 12;
const ROWS_PER_PAGE = TABLE_ROWS;
const titleCase = (s: string): string => {
  if (!s) return s;
  if (s === s.toUpperCase() && /[A-Z]/.test(s)) return s;
  const idx = s.search(/[a-zA-Z]/);
  if (idx === -1) return s;
  return s.slice(0, idx) + s[idx].toUpperCase() + s.slice(idx + 1);
};

const TruncatedCell = ({ value, className, max = 60, caseSensitive = false, maxWidth = '100%' }: { value?: string | null; className?: string; max?: number; caseSensitive?: boolean; maxWidth?: number | string }) => {
  const ref = useRef<HTMLSpanElement>(null);
  /* A cell is cut two different ways: by the character cap below, and by the
   * column being narrower than the text. Only the first is knowable from the
   * string, so the second is measured - and measured with a ResizeObserver,
   * because a table column settles AFTER first paint and keeps moving as rows
   * load or the window changes. Measuring once on mount answered "not
   * clipped" before the column had a width, and nothing ever asked again,
   * which is why a visibly cut email offered no tooltip. */
  const raw = (value ?? '').trim();
  const v = raw ? (caseSensitive ? raw : titleCase(raw)) : '';
  const clipped = useIsClipped(ref, v);
  if (!raw) return <span className="text-muted">—</span>;
  const jsTrunc = v.length > max;
  const display = jsTrunc ? v.slice(0, max) + '…' : v;
  const inner = <span ref={ref} className={className} style={{ maxWidth, display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>{display}</span>;
  return (jsTrunc || clipped) ? <Tooltip label={v}>{inner}</Tooltip> : inner;
};

/* ══ Consignee list — port of the Kryptone_V2 prototype (consigneeListView):
   International / Domestic scope tabs, Filters drawer + search with a match
   chip, an 11-column stacked-cell table and a 10-a-page pager. Data comes
   from GET /consignees as it is today (no backend changes). */

type Address = { cp_name?: string | null; cp_contact?: string | null; cp_email?: string | null; cp_designation?: string | null };
type Linked = NonNullable<ConsigneeRow['customers']>[number];

/* ── Row view model ── */
type Row = {
  c: ConsigneeRow;
  code: string; name: string; category: string; flag: string; risk: string;
  intl: boolean; state: string; country: string; iso: string; gst: string; zip: string;
  contact: string; phone: string; email: string; wa: boolean; contacts: PartyContact[];
  segs: { name: string; code: string; reg: 'hi' | 'lo' | null }[];
  compliant: 'Compliant' | 'Non Compliant';
  created: Date | null;
  same: boolean; mirror: Linked | null; linked: Linked[];
};
/* eslint-disable @typescript-eslint/no-explicit-any */
const toRow = (d: any, c: ConsigneeRow): Row => {
  const flag = String(d.classification ?? '').trim();
  const risk = riskOf(d.riskLevel ?? d.risk);
  const segRows: { name: string; code?: string | null; regulatory_status?: string | null }[] = Array.isArray(d.segments) ? d.segments : [];
  const segs = segRows.length
    ? segRows.map(s => ({ name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' as const : 'lo' as const) : null }))
    : String(d.segment ?? '').split(',').map((s: string) => s.trim()).filter(Boolean).map((name: string) => ({ name, code: '', reg: null }));
  const linked: Linked[] = c.customers ?? [];
  const same = !!c.same_as_customer;
  const mirror = same ? (linked.find(m => Number(m.id) === Number(c.customer_db_id)) ?? linked[0] ?? null) : null;
  const contacts = contactsOf(d);
  return {
    c,
    code: c.id, name: c.company || '—', category: mirror?.type ?? '', flag, risk,
    intl: !isDomesticParty(c), state: d.state ?? '', country: c.country ?? '', iso: c.country_iso ?? '',
    gst: d.stateCode ?? d.state_code ?? d.primary_address?.state_code ?? '', zip: d.pin ?? '',
    contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', wa: d.whatsapp === 'Yes', contacts,
    segs,
    compliant: compliantOf(flag, risk),
    created: parseDate(d.created_at ?? d.createdAt) ?? dummyCreated(c.id),
    same, mirror, linked,
  };
};

/* ── Filter drawer sections (prototype cnfdJs) ── */
type SecKey = 'origin' | 'category' | 'segment' | 'flag' | 'customer' | 'links' | 'country' | 'state' | 'compliant' | 'wa' | 'since';
const linksOf = (r: Row) => r.linked.length === 0 ? 'Not linked' : r.linked.length === 1 ? 'Single customer' : 'Multiple customers';
const SECS: Sec<SecKey, Row>[] = [
  { key: 'origin', title: 'Consignee Origin', ico: P.copy, val: r => r.same ? 'Same as Customer' : 'Independent', opts: ['Same as Customer', 'Independent'] },
  { key: 'category', title: 'Consignee Category', ico: P.cat, val: r => r.category, seed: CATEGORY_OPTS },
  { key: 'segment', title: 'Consignee Segment', ico: P.grid, multi: true, val: r => r.segs.map(s => s.name) },
  { key: 'flag', title: 'Classification & Flags', ico: P.flag, val: r => r.flag, seed: FLAG_OPTS },
  { key: 'customer', title: 'Linked Customer', ico: P.users, multi: true, val: r => r.linked.map(m => m.name ?? m.code ?? '').filter(Boolean) },
  { key: 'links', title: 'Linked Customers Count', ico: P.link, val: linksOf, opts: ['Single customer', 'Multiple customers', 'Not linked'] },
  { key: 'country', title: 'Country', ico: P.globe, val: r => r.country },
  { key: 'state', title: 'State / Region', ico: P.pin, val: r => r.state },
  { key: 'compliant', title: 'Compliant Status', ico: P.shieldOk, val: r => r.compliant, opts: ['Compliant', 'Non Compliant'] },
  { key: 'wa', title: 'WhatsApp', ico: P.wa, val: r => r.wa ? 'WhatsApp Enabled' : 'Not on WhatsApp', opts: ['WhatsApp Enabled', 'Not on WhatsApp'] },
  { key: 'since', title: 'Consignee Since', ico: P.cal, val: r => sinceBucket(r.created), opts: SINCE_OPTS },
];
const GRPS: { title: string; sub: string; keys: SecKey[]; ico: ReactNode }[] = [
  { title: 'Classification', sub: 'Origin, category, segment and account flag', keys: ['origin', 'category', 'segment', 'flag'], ico: P.grid },
  { title: 'Customer Linkage', sub: 'Which customers this consignee receives goods for', keys: ['customer', 'links'], ico: P.link },
  { title: 'Delivery Location', sub: 'Where goods are delivered', keys: ['country', 'state'], ico: P.pin },
  { title: 'Compliance & Engagement', sub: 'KYC status, WhatsApp reach and consignee age', keys: ['compliant', 'wa', 'since'], ico: P.shieldOk },
];
const PRESETS: { key: SecKey; vals: string[]; title: string; sub: string; ico: ReactNode }[] = [
  { key: 'origin', vals: ['Same as Customer'], title: 'Same as customer', sub: 'Profile copied from a customer', ico: P.copy },
  { key: 'links', vals: ['Multiple customers'], title: 'Shared consignees', sub: 'Linked to 2 or more customers', ico: P.users },
  { key: 'compliant', vals: ['Non Compliant'], title: 'Non compliant', sub: 'KYC pending or failed', ico: P.xCircle },
  { key: 'wa', vals: ['WhatsApp Enabled'], title: 'WhatsApp enabled', sub: 'Reachable on WhatsApp', ico: P.wa },
];
type Filt = Record<SecKey, string[]>;
const EMPTY_FILT = (): Filt => ({ origin: [], category: [], segment: [], flag: [], customer: [], links: [], country: [], state: [], compliant: [], wa: [], since: [] });

const COLS = ['Sr. No', 'Consignee Code', 'Consignee', 'Consignee Origin', 'Consignee Segment', 'Classification & Flags', 'Location', 'Contact Person', 'Compliant Status', 'Linked Customers', 'Action'];
const WIDTHS = [38, 78, 260, 150, 126, 120, 190, 172, 130, 74, 262];
type Scope = 'international' | 'domestic';
const SIZE = 10;

export default function SalesConsignee() {
  /* Start the regulatory-badge lookup with the page, not with the rows. The
     row badges only asked for it once the consignee list had rendered, so the
     badges trailed the rows by a full round trip (~1.3 s on live, QA #14).
     Same shared, de-duplicated request the badges use — nothing extra is sent. */
  useSegmentStatusByName();
  const toast = useToast();
  const { user } = useAuth();
  const isSuperAdmin = user?.user_type === 'super_admin';
  const perm = user?.permissions?.['sales.consignee'];
  const canView = isSuperAdmin || !!perm?.can_view;
  const canAdd  = isSuperAdmin || !!perm?.can_add;
  const canEdit = isSuperAdmin || !!perm?.can_edit;

  const [scope, setScope] = useState<Scope>('international');
  const [q, setQ] = useState('');
  /* Customer Type (Domestic/India vs International), Segment, Country, Whatsapp
   * and Same as Customer. Applied client-side: /consignees returns the whole
   * list in one response and the table paginates it locally, so there's nothing
   * to ask the server for.
   * (Replaces the old standalone "Same as Customer: All" dropdown, which is now
   * this modal's Same as Customer facet — same rule, same client-side pass.) */
  const [filters, setFilters] = useState<PartyFilters>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [wdhOpen, setWdhOpen] = useState(false);
  // Shared "chips overflow" popover — used by BOTH the Segment "+N" and the
  // Customer ID "+N" (the latter shows only the mapped customer IDs, not the
  // full Map-Customer popup — QA #22). `title` labels the popover header.
  const [segOpen, setSegOpen] = useState<{ id: string | number; names: string[]; x: number; y: number; title?: string } | null>(null);
  /* Pinned to fixed x/y captured on click, so anything that moves the badge
     underneath leaves it stranded: a scroll, a resize, Escape, or the list
     changing under it (CS-31/35). Scrolling inside the popover is not a move. */
  useDismissPopover(!!segOpen, () => setSegOpen(null), { inside: '.smcg-seg-pop', watch: q });
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<ConsigneeRow | null>(null);
  const [rows, setRows] = useState<ConsigneeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [delTarget, setDelTarget] = useState<ConsigneeRow | null>(null);
  const [vaultTarget, setVaultTarget] = useState<ConsigneeVaultTarget | null>(null);
  // Consignee whose "Mapped Customers" list popup is open.
  const [mappedTarget, setMappedTarget] = useState<ConsigneeRow | null>(null);

  // Freeze the page behind the popups / drawer.
  useEffect(() => {
    if (!mappedTarget && !drawerOpen && !listPop) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [mappedTarget, drawerOpen, listPop]);

  const fetchRows = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    try {
      const r = await api.get('/consignees');
      const data: any[] = Array.isArray(r.data?.data) ? r.data.data : [];
      setRows(data.map((d: any): ConsigneeRow => ({
        id:             String(d.id ?? ''),
        db_id:          typeof d.db_id === 'number' ? d.db_id : undefined,
        customerId:     String(d.customer_code ?? d.customer_id ?? ''),
        customer_db_id: typeof d.customer_id === 'number' ? d.customer_id : undefined,
        customers:      Array.isArray(d.customers) ? d.customers : [],
        company:        d.company ?? '',
        segment:        d.segment ?? '',
        risk:           d.riskLevel ?? '',
        contact:        d.contact ?? '',
        email:          d.email ?? '',
        phone:          d.phone ?? '',
        country:        d.country ?? '',
        country_iso:    d.country_iso ?? null,
        countryDetail:  d.countryDetail ?? d.city ?? '',
        same_as_customer: !!d.same_as_customer,
      })));
    } catch (e: any) {
      toast.error('Failed to load consignees', e?.response?.data?.message ?? 'Please try again.');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [canView]);

  useEffect(() => { fetchRows(); }, [fetchRows]);
  useEffect(() => {
    if (readCustomerMasterBundle()) return;
    const warm = () => {
      api.get('/customers/master-bundle')
        .then(res => writeCustomerMasterBundle(res.data))
        .catch(() => {  });
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (h: number) => void;
    };
    const handle = w.requestIdleCallback ? w.requestIdleCallback(warm) : window.setTimeout(warm, 800);
    return () => {
      if (w.requestIdleCallback) w.cancelIdleCallback?.(handle);
      else window.clearTimeout(handle);
    };
  }, []);

  const handleDelete = async () => {
    if (!delTarget?.db_id) { setDelTarget(null); return; }
    setDeleting(true);
    try {
      await api.delete(`/consignees/${delTarget.db_id}`);
      toast.success('Consignee deleted', delTarget.company);
      setDelTarget(null);
      fetchRows();
    } catch (e: any) {
      toast.error('Delete failed', e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  const filtered = useMemo(() => {
    /* Facet filters first, then the free-text search — the predicate lives in
     * PartyFilterModal (applyPartyFilters) so the modal that collects the
     * selections and this page can't drift on what a filter means. */
    let base = applyPartyFilters(rows, filters);
    const lo = q.trim().toLowerCase();
    if (!lo) return base;
    const m = (v: unknown) => String(v ?? '').toLowerCase();
    return base.filter(c =>
      m(c.company).includes(lo)        ||
      m(c.id).includes(lo)             ||
      m(c.customerId).includes(lo)     ||
      m(c.contact).includes(lo)        ||
      m(c.email).includes(lo)          ||
      m(c.phone).includes(lo)          ||
      m(c.segment).includes(lo)        ||
      m(c.country).includes(lo)        ||
      m(c.countryDetail).includes(lo)  ||
      m(c.risk).includes(lo),
    );
  }, [q, rows, filters]);
  const activeFilterCount = countPartyFilterValues(filters);

  // Flatten the active filters into removable chips (shown above the table with
  // a "Clear all", like the My Workplace / Lead Worksheet filter bar).
  const filterChips: { label: string; onRemove: () => void }[] = [];
  if (filters.region) filterChips.push({ label: `Consignee Type: ${filters.region === 'domestic' ? 'Domestic' : 'International'}`, onRemove: () => setFilters(f => ({ ...f, region: undefined })) });
  (filters.segments ?? []).forEach(s => filterChips.push({ label: `Segment: ${s}`, onRemove: () => setFilters(f => ({ ...f, segments: (f.segments ?? []).filter(x => x !== s) })) }));
  (filters.countries ?? []).forEach(c => filterChips.push({ label: `Country: ${c}`, onRemove: () => setFilters(f => ({ ...f, countries: (f.countries ?? []).filter(x => x !== c) })) }));
  if (filters.whatsapp) filterChips.push({ label: `Whatsapp: ${filters.whatsapp}`, onRemove: () => setFilters(f => ({ ...f, whatsapp: undefined })) });
  if (filters.sameAsCustomer) filterChips.push({ label: `Same as Customer: ${filters.sameAsCustomer}`, onRemove: () => setFilters(f => ({ ...f, sameAsCustomer: undefined })) });

  const onSearch = (v: string) => { setQ(v); };
  const soon = (label: string) => toast.info(label, 'Coming in next phase');

  if (!canView) {
    return (
      <div className="smcg-root">

        <div className="smcg-cstrip">
          <div className="smcg-cstrip-left">
            <div>
              <div className="smcg-title">No access</div>
              <div className="smcg-sub">You don't have permission to view Consignees. Ask your branch admin to grant <strong>can_view</strong> on Sales Matrix → Consignee.</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const renderRow = (r: Row, i: number) => {
    const fk = r.flag ? flagKind(r.flag) : null;
    const extra = Math.max(0, r.contacts.length - 1);
    const seg = r.segs[0];
    const n = r.linked.length;
    return (
      <tr key={r.code + i}>
        <td><span className="cul-sr">{st + i + 1}</span></td>
        <td>
          <div className="cul-idcell">
            <span className="cul-idpill">{r.code}</span>
            <Tooltip label="Consignee created on"><span className="cul-iddate">{dmy(r.created ?? dummyCreated(r.code))}</span></Tooltip>
          </div>
        </td>
        <td>
          <div className="cul-namecell">
            <span className="cul-namecell__ico">{sv(P.truck, 15)}</span>
            <div className="cul-namecell__t">
              <Clip as="b" text={r.name} />
              {r.category && (
                <span className="cul-type"><span className="cul-type__dot" /><Clip text={r.category} className="cul-type__t" /></span>
              )}
              {(r.state || r.country) && (
                <span className="cul-namecell__loc">{sv(P.pin, 11)}{[r.state, r.country].filter(Boolean).join(', ')}</span>
              )}
            </div>
          </div>
        </td>
        <td>
          {r.same && r.mirror ? (
            <Tooltip label={`Profile copied from customer ${r.mirror.name ?? ''} (${r.mirror.code ?? ''})`}>
              <div className="cnm-src is-same">
                <span className="cnm-src__tag">{sv(P.copy, 11)}Same as Customer</span>
                <b>{r.mirror.name || '—'}</b>
                <span className="cnm-src__m">
                  {r.mirror.code && <span className="cul-idpill">{r.mirror.code}</span>}
                  {r.mirror.type && <i>{r.mirror.type}</i>}
                </span>
              </div>
            </Tooltip>
          ) : (
            <Tooltip label="Consignee created with its own details">
              <div className="cnm-src is-ind">
                <span className="cnm-src__tag">{sv(P.user, 11)}Independent</span>
                <b>New Consignee Profile</b>
                <span className="cnm-src__m"><i>Own details &amp; documents</i></span>
              </div>
            </Tooltip>
          )}
        </td>
        <td>
          {!seg ? <span className="cul-nomap">—</span> : (
            <div className="cul-one">
              <div className="cul-segc">
                <Clip text={seg.name} className="cul-segc__b" />
                {seg.code && <b className="cul-segc__id">{seg.code}</b>}
                {seg.reg && <span className={`cul-reg ${seg.reg === 'hi' ? 'is-hi' : 'is-lo'}`}><i />{seg.reg === 'hi' ? 'High' : 'Low'} Regulatory</span>}
              </div>
              {r.segs.length > 1 && (
                <Tooltip label={`View all ${r.segs.length} segments`}>
                  <button type="button" className="cul-more" onClick={() => setListPop({ row: r, kind: 'seg' })}>+{r.segs.length - 1} more</button>
                </Tooltip>
              )}
            </div>
          )}
        </td>
        <td>
          {fk ? (
            <Tooltip label={r.flag}>
              <span className={`cul-flag cul-flag--${fk}`}>{sv(FLAG_ICON[fk], 11)}{r.flag}</span>
            </Tooltip>
          ) : <span className="cul-nomap">—</span>}
        </td>
        <td>
          {r.intl ? (
            <div className="cul-loc">
              <span className="cul-loc__ico">{sv(P.globe, 15)}</span>
              <div className="cul-loc__b">
                <div className="cul-loc__top"><Clip as="b" text={r.country || '—'} />{r.iso && <Tooltip label="Country code"><span className="cul-loc__cc">{r.iso}</span></Tooltip>}</div>
                <div className="cul-loc__row"><span title={r.state || undefined}>{sv(P.pin, 11)}<span className="cul-loc__tx">{r.state || '—'}</span></span><i /><span className="cul-loc__zip" title={r.zip || undefined}><em>ZIP</em><span className="cul-loc__tx">{r.zip || '—'}</span></span></div>
              </div>
            </div>
          ) : (
            <div className="cul-dloc">
              <div className="cul-dloc__city"><b>{r.state || '—'}</b>, {r.country || 'India'}</div>
              <div className="cul-dloc__row">{r.gst ? <span className="cul-dloc__pin">GST {r.gst}</span> : <span className="cul-nomap">No GST state code</span>}</div>
            </div>
          )}
        </td>
        <td>
          {!r.contact && !r.phone && !r.email ? <span className="cul-nomap">—</span> : (
            <div className="cul-contact">
              <b>
                <Clip text={r.contact || '—'} className="cul-contact__n" />
                {extra > 0 && (
                  <Tooltip label={`View all ${extra + 1} contacts`}>
                    <button type="button" className="cul-contact-more" onClick={() => setListPop({ row: r, kind: 'contact' })}>+{extra}</button>
                  </Tooltip>
                )}
              </b>
              {r.phone && (r.wa
                ? <Tooltip label="WhatsApp enabled"><span className="cul-wa">{WA_GLYPH}{r.phone}</span></Tooltip>
                : <span>{sv(P.phone, 11)}{r.phone}</span>)}
              {r.email && <span>{sv(P.mail, 11)}<a href={`mailto:${r.email}`} title={r.email}>{r.email}</a></span>}
            </div>
          )}
        </td>
        <td><span className={`cul-status ${r.compliant === 'Compliant' ? 'is-low' : 'is-high'}`}><i />{r.compliant}</span></td>
        <td>
          <Tooltip label={n ? `${n} customer${n === 1 ? '' : 's'} linked — click to view: ${r.linked.map(m => m.name ?? m.code).join(', ')}` : 'No customers linked'}>
            <button type="button" className={`cul-cnt${n ? '' : ' is-zero'}`} onClick={() => setMappedTarget(r.c)}>{n}</button>
          </Tooltip>
        </td>
        <td>
          <div className="cul-acts">
            {canEdit && (
              <Tooltip label="Edit Consignee">
                <button type="button" className="cul-act cul-act--edit" aria-label="Edit Consignee" onClick={() => { setEditing(r.c); setAddOpen(true); }}>{sv(P.edit, 14)}</button>
              </Tooltip>
            )}
            <Tooltip label="Link Customer">
              <button type="button" className="cul-act" aria-label="Link Customer" onClick={() => setMappedTarget(r.c)}>{sv(P.link, 14)}</button>
            </Tooltip>
            <Tooltip label="Open Evidence Vault">
              <button type="button" className="cul-vaultbtn" onClick={() => openVault(r.c)}>{sv(P.shield, 13)}Evidence Vault</button>
            </Tooltip>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="smcg-root">

      {/* Header strip + "What We Are Doing Here" — the Supplier list's header
          (.sup-fig .cstrip) and step-card banner, in one .sup-fig, in the page's emerald. */}
      <div className="sup-fig">
        <div className="cstrip">
          <span className="cstrip__accent" />
          <span className="cstrip__glow" />
          <span className="cstrip__sheen" />
          <div className="cstrip__left">
            <div className="cstrip__avatar-wrap">
              <div className="cstrip__avatar"><i className="ri-truck-line" style={{ fontSize: 17, color: '#fff' }} /></div>
              <span className="cstrip__online-dot" />
            </div>
            <div className="min-w-0">
              <div className="cstrip__title">Consignee Management</div>
              <div className="cstrip__sub">Create and manage consignees with delivery addresses, customer linkage, compliance verification, and shipping readiness for dispatch.</div>
            </div>
          </div>
          {canAdd && (
            <div className="cstrip__right">
              <button
                type="button"
                className="cstrip__action-btn"
                onClick={() => { setEditing(null); setAddOpen(true); }}
              >
                <span className="cstrip__action-btn-sheen" />
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                Add Consignee
              </button>
            </div>
          )}
        </div>
        <div className={`bref-box smcg-bref ${wdhOpen ? '' : 'is-collapsed'}`}>
          <div className="bref-box__header" onClick={() => setWdhOpen(o => !o)} role="button">
            <div className="bref-box__header-ico"><i className="ri-truck-line" style={{ fontSize: 15 }} /></div>
            <div className="bref-box__header-mid">
              <div className="bref-box__header-row">
                <div className="bref-box__header-label">Consignee</div>
                <div className="bref-box__header-sep" />
                <div className="bref-box__header-title">What We Are Doing Here</div>
              </div>
              <div className="bref-box__header-sub">4 steps to complete consignee setup.</div>
            </div>
            <div className="bref-box__header-right">
              <div className="bref-box__toggle">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
              </div>
            </div>
          </div>
          <div className="bref-box__body">
            {STEPS.map(s => (
              <div className="bref-item" key={s.n}>
                <div className="bref-item__top">
                  <div className="bref-item__ico"><i className={s.icon} style={{ fontSize: 12 }} /></div>
                  <span className="bref-item__num">Step {String(s.n).padStart(2, '0')}</span>
                </div>
                <div className="bref-item__title">{s.name}</div>
                <div className="bref-item__desc">{s.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="smcg-table-card dt-root hr-dt" data-accent="emerald" ref={tableCardRef}>

        <div className="smcg-toolbar">
          <div className="dt-search">
            <i className="ri-search-line dt-search-icon" />
            <input
              type="search"
              name="consignee-list-search"
              autoComplete="new-password"
              data-lpignore="true"
              data-form-type="other"
              placeholder="Search by consignee ID, customer, company, country, risk..."
              value={q}
              onChange={(e) => onSearch(e.target.value)}
            />
            {q && (
              <button type="button" className="dt-search-clear" aria-label="Clear search" onClick={() => setQ('')}>
                <i className="ri-close-line" />
              </button>
            )}
          </div>
          {/* Filter — opens the same two-pane modal the Lead Worksheet and the
              Customer list use. The badge shows how many values are active, so
              a filtered table is never mistaken for an empty one. */}
          <button
            type="button"
            className={`dt-filter-btn ${activeFilterCount > 0 ? 'on' : ''}`}
            onClick={() => setFilterOpen(true)}
          >
            <i className="ri-equalizer-line" />
            Filter
            {activeFilterCount > 0 && <span className="dt-filter-badge">{activeFilterCount}</span>}
          </button>
          {false && canAdd && (
            <button
              type="button"
              className="smcg-add-btn"
              onClick={() => { setEditing(null); setAddOpen(true); }}
            >
              <i className="ri-add-line" />
              Add Consignee
            </button>
          )}
        </div>

        {/* Active filter chips + Clear all — mirrors the My Workplace filter bar
            so applied filters are visible and removable outside the modal. */}
        <FilterChipsBar chips={filterChips} onClearAll={() => setFilters({})} prefix="smcg" />

        <div className="smcg-table-wrap">
          {loading && rows.length === 0 ? (
            <ShimmerTable rows={pageSize} cols={13} />
          ) : (
            <TableContainer
              key={q.trim() ? 'search-mode' : 'all-mode'}
              columns={columns}
              data={filtered}
              isGlobalFilter={false}
              customPageSize={pageSize}
              tableClass="table align-middle table-nowrap mb-0 dt-table"
              theadClass="table-light"
              divClass="table-responsive"
              SearchPlaceholder="Search consignees..."
              worklistPagination
              pageSizeOptions={[5, 10, 12, 15, 25, 50]}
              onPageSizeChange={(n) => { setManualSize(true); setPageSize(n); }}
            />
          )}
          {/* Says WHY the table is empty — a bare "No consignees found" while a
              filter is on reads as "there is no data" rather than "nothing
              matches this filter", and the selections live inside the modal
              where the user can't see them from here. */}
          {!loading && filtered.length === 0 && (
            <div className="smcg-empty py-4">
              {rows.length > 0 && activeFilterCount > 0 ? (
                <>
                  No consignees match the {activeFilterCount} selected filter{activeFilterCount > 1 ? 's' : ''}
                  {' — '}
                  <button type="button" className="smcg-empty-link" onClick={() => setFilters({})}>clear filters</button>
                </>
              ) : 'No consignees found'}
            </div>
          )}
        </div>
      </div>

      {/* Options derive from `rows` (everything loaded), NOT `filtered` —
          deriving from already-filtered rows would make each pick narrow the
          choices left, so a user could never widen a filter without resetting. */}
      <PartyFilterModal
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        onApply={setFilters}
        initial={filters}
        rows={rows}
        facets={CONSIGNEE_FACETS}
        title="Filter Consignees"
        typeLabel="Consignee Type"
        theme="emerald"
        className="smcg-filter-modal"
      />

      {addOpen && (
        <Suspense fallback={null}>
          <AddConsigneeModal
            open={addOpen}
            consignee={editing}
            onClose={() => { setAddOpen(false); setEditing(null); }}
            onSaved={() => { fetchRows(); }}
          />
        </Suspense>
      )}

      {!!vaultTarget && (
        <Suspense fallback={null}>
          <ConsigneeEvidenceVaultModal
            open={!!vaultTarget}
            consignee={vaultTarget}
            onClose={() => setVaultTarget(null)}
          />
        </Suspense>
      )}

      {/* Mapped Customers — same pop-up as the Customer list's Map Consignee. */}
      {!!mappedTarget && (
        <Suspense fallback={null}>
          <ConsigneeCustomersModal
            open={!!mappedTarget}
            consignee={mappedTarget}
            onClose={() => setMappedTarget(null)}
            onChanged={() => fetchRows()}
          />
        </Suspense>
      )}
    </div>
  );
}

const STEPS: { n: number; name: string; desc: string; tag: string; icon: string }[] = [
  { n: 1, name: 'Create Consignee',           desc: 'Add consignee company, address, country, and contact details.',                tag: 'Foundation Step',      icon: 'ri-truck-line' },
  { n: 2, name: 'Customer & Trade Linkage',   desc: 'Map consignee with the correct customer and trade flow.',                       tag: 'Relationship Mapping', icon: 'ri-links-line' },
  { n: 3, name: 'Compliance & Risk Details',  desc: 'Capture compliance, country risk, and required document details.',              tag: 'Risk & Compliance',    icon: 'ri-shield-check-line' },
  { n: 4, name: 'Shipment & Export Readiness',desc: 'Prepare consignee for PI, shipment, export, and execution workflows.',          tag: 'Final Execution',      icon: 'ri-ship-line' },
];

const IconTruck = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 17h4V5H2v12h3" /><path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5" />
    <path d="M14 17h1" /><circle cx="7.5" cy="17.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" />
  </svg>
);
const IconPlus = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8">
    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);
const IconChevronUp = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#047857" strokeWidth="2.5">
    <polyline points="7 11 12 6 17 11" /><polyline points="7 18 12 13 17 18" />
  </svg>
);
const IconChevronDown = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#047857" strokeWidth="2.5">
    <polyline points="7 13 12 18 17 13" /><polyline points="7 6 12 11 17 6" />
  </svg>
);
const IconChevronLeft = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
    <polyline points="15 18 9 12 15 6" />
  </svg>
);
const IconChevronRight = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
    <polyline points="9 18 15 12 9 6" />
  </svg>
);
const IconSearch = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round">
    <circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" />
  </svg>
);
const IconEdit = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
    <path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
  </svg>
);
const IconVault = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
    <path d="M5 8h14M5 8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2" />
    <path d="M5 8v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" />
  </svg>
);
