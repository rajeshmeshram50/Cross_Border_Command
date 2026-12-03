import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SegmentBadge, { SegmentNameBadge } from '../../../../components/ui/SegmentBadge';
import '../../../../components/ui/DataTable.css';
import '../../../p2p/p2p-master-management/supplier-management/supplier-management.css';
import './SalesCustomers.css';
import { createPortal } from 'react-dom';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import Tooltip from '../../../../components/ui/Tooltip';
import { type EditCustomer } from './AddCustomerModal';
import { type CustomerLite } from './CustomerConsigneesModal';
import { type CustomerVaultTarget } from './CustomerEvidenceVaultModal';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import FilterChipsBar from '../FilterChipsBar';
import useDismissPopover from '../../../../hooks/useDismissPopover';
import AddCustomerModalShimmer from './AddCustomerModalShimmer';
import { useIsClipped } from '../../../../components/ui/DataTable';
import api from '../../../../api';
import TableContainer from '../../../../velzon/Components/Common/TableContainerReactTable';
import { readCustomerMasterBundle, writeCustomerMasterBundle } from './customerBundleCache';
import PartyFilterModal, {
  applyPartyFilters,
  countPartyFilterValues,
  isDomesticParty,
  CUSTOMER_FACETS,
  type PartyFilters,
} from '../PartyFilterModal';
import { lazyPage } from '../../../../utils/lazyPage';

const AddCustomerModal = lazyPage(() => import('./AddCustomerModal'));
const CustomerConsigneesModal = lazyPage(() => import('./CustomerConsigneesModal'));
const CustomerEvidenceVaultModal = lazyPage(() => import('./CustomerEvidenceVaultModal'));
const ImportBulkCustomers = lazyPage(() => import('./ImportBulkCustomers'));

/* ══ Customer list — port of the Kryptone_V2 prototype (customerListView):
   International / Domestic scope tabs, Filters drawer + search with a match
   chip, an 11-column stacked-cell table and a 10-a-page pager. Data comes
   from GET /customers as it is today (no backend changes): fields the API does
   not return yet (created date, compliant status) use what is available. */

type Customer = {
  id: string; db_id?: number;
  company: string; type: string; segment: string;
  /** Each segment with its own Reg status — two may share a name. */
  segments?: { id: number; code?: string | null; name: string; regulatory_status?: string | null }[];
  classification?: string | null; riskLevel?: string | null;
  country: string | null; country_iso?: string | null; state?: string | null; stateCode?: string | null; pin?: string | null; city?: string | null;
  contact: string | null; cpDesig?: string | null; phone: string | null; email: string | null;
  whatsapp: 'Yes' | 'No' | null; consignees: number;
  locations?: Address[];
  created_at?: string | null; createdAt?: string | null;
};

type Scope = 'international' | 'domestic';
const SIZE = 10;

/* ── Row view model ── */
type Row = {
  c: Customer;
  code: string; name: string; category: string; flag: string; risk: string;
  intl: boolean; state: string; country: string; iso: string; gst: string; zip: string;
  contact: string; phone: string; email: string; wa: boolean; contacts: PartyContact[];
  segs: { name: string; code: string; reg: 'hi' | 'lo' | null }[];
  compliant: 'Compliant' | 'Non Compliant';
  created: Date | null; consignees: number;
};
const toRow = (c: Customer): Row => {
  const flag = (c.classification ?? '').trim();
  const risk = riskOf(c.riskLevel);
  const segs = c.segments?.length
    ? c.segments.map(s => ({ name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' as const : 'lo' as const) : null }))
    : String(c.segment ?? '').split(',').map(s => s.trim()).filter(Boolean).map(name => ({ name, code: '', reg: null }));
  const contacts = contactsOf(c);
  return {
    c,
    code: c.id, name: c.company || '—', category: c.type ?? '', flag, risk,
    intl: !isDomesticParty(c), state: c.state ?? '', country: c.country ?? '', iso: c.country_iso ?? '',
    gst: c.stateCode ?? '', zip: c.pin ?? '',
    contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', wa: c.whatsapp === 'Yes', contacts,
    segs,
    compliant: compliantOf(flag, risk),
    created: parseDate(c.created_at ?? c.createdAt) ?? dummyCreated(c.id),
    consignees: Number(c.consignees ?? 0),
  };
};

function useDebouncedValue<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}


/* Room to leave under the card. The app footer usually sits OUTSIDE the
   scroller (its own slot below .main-content), so the scroller's height already
   leaves it out and only .page-content's 8px bottom padding is left to keep.
   Counting the footer again here left an empty ~40px band above it. Only a
   footer inside the scroller takes room here (same rule as CredVault's fill). */
const bottomReserve = (scroller: HTMLElement | null): number => {
  if (typeof document === 'undefined') return 15;
  const f = document.querySelector('footer.footer') as HTMLElement | null;
  const fh = f && (!scroller || scroller.contains(f)) ? f.offsetHeight : 0;
  return fh > 0 ? fh + 8 : scroller ? 8 : 15;
};

export default function SalesCustomers() {
  const toast = useToast();
  const { user } = useAuth();
  const isSuperAdmin = user?.user_type === 'super_admin';
  const customerPerm = user?.permissions?.['sales.customers'];
  const canView   = isSuperAdmin || !!customerPerm?.can_view;
  const canAdd    = isSuperAdmin || !!customerPerm?.can_add;
  const canEdit   = isSuperAdmin || !!customerPerm?.can_edit;

  const [tab, setTab] = useState<'all' | 'fresh' | 'recurring'>('all');

  const [filters, setFilters] = useState<PartyFilters>({});
  const [filterOpen, setFilterOpen] = useState(false);

  const [tabSwitching, setTabSwitching] = useState(false);

  useEffect(() => {
    setTabSwitching(true);
    const t = window.setTimeout(() => setTabSwitching(false), 450);
    return () => window.clearTimeout(t);
  }, [tab]);
  const [q, setQ] = useState('');
  const [wdhOpen, setWdhOpen] = useState(false);
  const [segOpen, setSegOpen] = useState<{ id: string | number; items: { name: string; status?: string | null }[]; x: number; y: number } | null>(null);

  useDismissPopover(!!segOpen, () => setSegOpen(null), { inside: '.smc-seg-pop', watch: tab });
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<EditCustomer | null>(null);
  /* Add Customer: Domestic / International picker first (instant, its own small module), then the form. */
  const [originOpen, setOriginOpen] = useState(false);
  const [addOrigin, setAddOrigin] = useState<CustomerOrigin | null>(null);
  const [mapTarget, setMapTarget] = useState<CustomerLite | null>(null);
  const [vaultTarget, setVaultTarget] = useState<CustomerVaultTarget | null>(null);
  const [pendingEdit, setPendingEdit] = useState<Customer | null>(null);
  useEffect(() => {
    if (!pendingEdit) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [pendingEdit]);
  const [customers, setCustomers] = useState<(Customer & { db_id?: number })[]>([]);
  const [loading, setLoading]     = useState(true);
  const tableCardRef = useRef<HTMLDivElement>(null);
  const [pageSize, setPageSize] = useState(ROWS_PER_PAGE);
  const [manualSize, setManualSize] = useState(false);
  useEffect(() => {
    const el = tableCardRef.current;
    if (!el) return;
    const fit = (heightOnly = false) => {

      const headH = (el.querySelector('.smc-table-wrap thead') as HTMLElement | null)?.offsetHeight || 0;
      if (headH) el.style.setProperty('--smc-thead-h', `${headH}px`);
      const footH = (el.querySelector('.smc-table-wrap .tc-wl-pag') as HTMLElement | null)?.offsetHeight || 0;
      if (footH) el.style.setProperty('--smc-foot-h', `${footH}px`);


      const scroller = (el.closest('.main-content') as HTMLElement | null) ?? null;
      const offsetTop = scroller
        ? el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
        : el.getBoundingClientRect().top + (document.scrollingElement?.scrollTop ?? 0);
      const spaceH = scroller ? scroller.clientHeight : window.innerHeight;
      const cardSpace = spaceH - offsetTop - bottomReserve(scroller);

      delete el.dataset.unpinned;
      const h = Math.max(240, cardSpace);

      const next = `${h}px`;
      if (el.style.height !== next) {
        el.style.flex = 'none';
        el.style.height = next;
        el.style.maxHeight = next;
      }

      const toolbarH = (el.querySelector('.smc-toolbar') as HTMLElement | null)?.offsetHeight || 0;

      const filterbarH = (el.querySelector('.smc-filterbar') as HTMLElement | null)?.offsetHeight || 0;
      const theadH   = (el.querySelector('.smc-table-wrap thead') as HTMLElement | null)?.offsetHeight || 0;

      const footerH  = (el.querySelector('.tc-wl-pag, .smc-table-wrap > .row') as HTMLElement | null)?.offsetHeight || 0;
      const rowEl    = el.querySelector('.smc-table-wrap tbody tr') as HTMLElement | null;
      const rowH     = rowEl?.getBoundingClientRect().height || 44;

      const scrollBox = el.querySelector('.smc-table-wrap .table-responsive') as HTMLElement | null;
      const avail = scrollBox
        ? scrollBox.clientHeight - theadH
        : h - toolbarH - filterbarH - theadH - footerH - 8;

      /* The card keeps the height of the space under the header: the table scrolls
         inside it, not the page. */
      if (heightOnly || manualSize) return;   // user chose a Rows-per-page value — don't override it
      setPageSize(TABLE_ROWS);
    };
    const onResize = () => fit();
    fit();
    const t = window.setTimeout(onResize, 120);
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | undefined;
    let roSettle: (() => void) | undefined;
    const banner = document.querySelector('.smc-bref');
    if (banner && typeof ResizeObserver !== 'undefined') {

      let lastH = (banner as HTMLElement).getBoundingClientRect().height;

      let settle: number | undefined;
      ro = new ResizeObserver(entries => {
        const h = entries[0]?.contentRect.height ?? 0;
        if (Math.abs(h - lastH) < 1) return;
        lastH = h;
        fit(true);
        window.clearTimeout(settle);
        settle = window.setTimeout(onResize, 180);
      });
      ro.observe(banner);
      roSettle = () => window.clearTimeout(settle);
    }
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', onResize);
      roSettle?.();
      ro?.disconnect();
    };
  }, [wdhOpen, loading, manualSize]);

  const debouncedQ = useDebouncedValue(q, 300);

  const reqIdRef = useRef(0);

  const fetchCustomers = useCallback(() => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    api.get('/customers', { params: { tab: 'all', q: debouncedQ } })
      .then(r => {
        if (reqId !== reqIdRef.current) return;
        const list = Array.isArray(r.data?.data) ? r.data.data : [];
        setCustomers(list);
      })
      .catch(() => { if (reqId === reqIdRef.current) setCustomers([]); })
      .finally(() => {
        if (reqId !== reqIdRef.current) return;
        setLoading(false);
        setTabSwitching(false);
      });
  }, [debouncedQ]);

  useEffect(() => { fetchCustomers(); }, [fetchCustomers]);


  const facetFiltered = useMemo(
    () => applyPartyFilters(customers, filters),
    [customers, filters],
  );
  const tabCounts = useMemo(() => {
    const recurring = facetFiltered.filter(c => c.recurring).length;
    return { all: facetFiltered.length, recurring, fresh: facetFiltered.length - recurring };
  }, [facetFiltered]);
  const visibleCustomers = useMemo(() => {
    if (tab === 'fresh')     return facetFiltered.filter(c => !c.recurring);
    if (tab === 'recurring') return facetFiltered.filter(c => c.recurring);
    return facetFiltered;
  }, [facetFiltered, tab]);
  const activeFilterCount = countPartyFilterValues(filters);
  const filterChips: { label: string; onRemove: () => void }[] = [];
  if (filters.region) filterChips.push({ label: `Customer Type: ${filters.region === 'domestic' ? 'Domestic' : 'International'}`, onRemove: () => setFilters(f => ({ ...f, region: undefined })) });
  (filters.segments ?? []).forEach(s => filterChips.push({ label: `Segment: ${s}`, onRemove: () => setFilters(f => ({ ...f, segments: (f.segments ?? []).filter(x => x !== s) })) }));
  (filters.countries ?? []).forEach(c => filterChips.push({ label: `Country: ${c}`, onRemove: () => setFilters(f => ({ ...f, countries: (f.countries ?? []).filter(x => x !== c) })) }));
  if (filters.whatsapp) filterChips.push({ label: `Whatsapp: ${filters.whatsapp}`, onRemove: () => setFilters(f => ({ ...f, whatsapp: undefined })) });

  useEffect(() => {
    const warm = () => {
      // Fetch the form's code ahead of the first click so Add Customer opens
      // straight into the form, not the loading shell (same module as the lazy import).
      import('./AddCustomerModal').catch(() => {  });
      if (readCustomerMasterBundle()) return;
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

  const switchTab = (next: 'all' | 'fresh' | 'recurring') => {
    if (next === tab) return;
    setTab(next);   // the shimmer rides the `tab` effect above
  };
  const onSearch = (v: string) => { setQ(v); };

  const ActionBtn = ({ title, icon, color, onClick }: { title: string; icon: string; color: 'primary'|'success'|'info'|'danger'|'warning'; onClick: () => void }) => {
    const variant = color === 'success' ? 'smc-act-map' : color === 'info' ? 'smc-act-vault' : 'smc-act-edit';
    return (
      <Tooltip label={title}>
        <button
          type="button"
          aria-label={title}
          className={`smc-act ${variant} d-inline-flex align-items-center justify-content-center`}
          onClick={onClick}
        >
          {icon === 'edit-svg'
            ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
            : <i className={`${icon} fs-14`} />}
        </button>
      </Tooltip>
    );
  };
  const openVault = (c: Customer) => setVaultTarget({
    id: c.id, db_id: c.db_id, company: c.company, type: c.type ?? '', segment: c.segment ?? '',
    country: c.country ?? '', contact: c.contact ?? '', contactCity: c.city ?? undefined, risk: c.riskLevel ?? undefined,
  });

  if (!canView) {
    return (
      <div className="smc-root">

        <div className="smc-cstrip">
          <div className="smc-cstrip-left">
            <div>
              <div className="smc-title">No access</div>
              <div className="smc-sub">You don't have permission to view Customers. Ask your branch admin to grant <strong>can_view</strong> on Sales Matrix → Customers.</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const renderRow = (r: Row, i: number) => {
    const fk = r.flag ? flagKind(r.flag) : null;
    const rk = r.risk === 'High' ? 'is-high' : r.risk === 'Medium' ? 'is-med' : 'is-low';
    const extra = Math.max(0, r.contacts.length - 1);
    const seg = r.segs[0];
    return (
      <tr key={r.code + i}>
        <td><span className="cul-sr">{st + i + 1}</span></td>
        <td>
          <div className="cul-idcell">
            <span className="cul-idpill">{r.code}</span>
            <Tooltip label="Customer created on"><span className="cul-iddate">{dmy(r.created ?? dummyCreated(r.code))}</span></Tooltip>
          </div>
        </td>
        <td>
          <div className="cul-namecell">
            <span className="cul-namecell__ico">{sv(P.bldg, 15)}</span>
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
        <td>{r.risk ? <span className={`cul-status ${rk}`}><i />{r.risk} Risk</span> : <span className="cul-nomap">—</span>}</td>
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
          <Tooltip label={r.consignees ? `${r.consignees} consignee${r.consignees === 1 ? '' : 's'} mapped — click to view` : 'No consignees mapped'}>
            <button type="button" className={`cul-cnt${r.consignees ? '' : ' is-zero'}`} onClick={() => openMap(r.c)}>{r.consignees}</button>
          </Tooltip>
        </td>
        <td>
          <div className="cul-acts">
            {canEdit && (
              <Tooltip label="Edit Customer">
                <button type="button" className="cul-act cul-act--edit" aria-label="Edit Customer" onClick={() => openEdit(r.c)}>{sv(P.edit, 14)}</button>
              </Tooltip>
            )}
            <Tooltip label={`Map Consignee${r.consignees ? ` · ${r.consignees} mapped` : ''}`}>
              <button type="button" className="cul-act" aria-label="Map Consignee" onClick={() => openMap(r.c)}>{sv(P.truck, 14)}</button>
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
    <div className="smc-root">

      <div className="sup-fig">
        <div className="cstrip">
          <span className="cstrip__accent" />
          <span className="cstrip__glow" />
          <span className="cstrip__sheen" />
          <div className="cstrip__left">
            <div className="cstrip__avatar-wrap">
              <div className="cstrip__avatar"><i className="ri-group-line" style={{ fontSize: 17, color: '#fff' }} /></div>
              <span className="cstrip__online-dot" />
            </div>
            <div className="min-w-0">
              <div className="cstrip__title">Customers</div>
              <div className="cstrip__sub">Manage customer onboarding and lifecycle with strict compliance, KYC verification, and product mapping for sales readiness.</div>
            </div>
          </div>
          {canAdd && (
            <div className="cstrip__right" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button type="button" className="cstrip__action-btn cstrip__action-btn--ghost" onClick={() => setImportOpen(true)}>
                {sv(P.upload, 14, 2.4)}
                Import Bulk Customers
              </button>
              <button type="button" className="cstrip__action-btn" onClick={() => { setEditing(null); setOriginOpen(true); import('./AddCustomerModal').catch(() => { }); }}>
                <span className="cstrip__action-btn-sheen" />
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                Add Customer
              </button>
            </div>
          )}
        </div>
        <div className={`bref-box smc-bref ${wdhOpen ? '' : 'is-collapsed'}`}>
          <div className="bref-box__header" onClick={() => setWdhOpen(o => !o)} role="button">
            <div className="bref-box__header-ico"><i className="ri-group-line" style={{ fontSize: 15 }} /></div>
            <div className="bref-box__header-mid">
              <div className="bref-box__header-row">
                <div className="bref-box__header-label">Customers</div>
                <div className="bref-box__header-sep" />
                <div className="bref-box__header-title">What We Are Doing Here</div>
              </div>
              <div className="bref-box__header-sub">4 steps to complete customer setup.</div>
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

      <div className="smc-table-card dt-root hr-dt" data-accent="violet" ref={tableCardRef}>

        <div className="smc-toolbar">
          <div className="dt-tabrail hr-dt flex-shrink-0" data-accent="violet">
            <div className="dt-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'all'} className={`dt-tab ${tab === 'all' ? 'on' : 'off'}`} onClick={() => switchTab('all')}>
                <i className="ri-list-check-2" /> All Customers
                <span className="dt-tab-count">{tabCounts.all}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === 'fresh'} className={`dt-tab ${tab === 'fresh' ? 'on' : 'off'}`} onClick={() => switchTab('fresh')}>
                <i className="ri-group-line" /> Fresh Customers
                <span className="dt-tab-count">{tabCounts.fresh}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === 'recurring'} className={`dt-tab ${tab === 'recurring' ? 'on' : 'off'}`} onClick={() => switchTab('recurring')}>
                <i className="ri-refresh-line" /> Recurring Customers
                <span className="dt-tab-count">{tabCounts.recurring}</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            className={`dt-filter-btn ${activeFilterCount > 0 ? 'on' : ''}`}
            onClick={() => setFilterOpen(true)}
          >
            <i className="ri-equalizer-line" />
            Filter
            {activeFilterCount > 0 && <span className="dt-filter-badge">{activeFilterCount}</span>}
          </button>
          <div className="dt-search">
            <i className="ri-search-line dt-search-icon" />
            <input
              type="search"
              name="customer-list-search"
              autoComplete="new-password"
              data-lpignore="true"
              data-form-type="other"
              placeholder="Search by name, ID, company, email, segment..."
              value={q}
              onChange={(e) => onSearch(e.target.value)}
            />
            {q && (
              <button type="button" className="dt-search-clear" aria-label="Clear search" onClick={() => setQ('')}>
                <i className="ri-close-line" />
              </button>
            )}
          </div>
        </div>

        <FilterChipsBar chips={filterChips} onClearAll={() => setFilters({})} prefix="smc" />

        <div className="smc-table-wrap">
          {(loading && customers.length === 0) || tabSwitching ? (
            <ShimmerTable rows={pageSize} cols={13} />
          ) : (
            <TableContainer
              columns={columns}
              data={visibleCustomers}
              isGlobalFilter={false}
              customPageSize={pageSize}
              tableClass="table align-middle table-nowrap mb-0 dt-table"
              theadClass="table-light"
              divClass="table-responsive"
              SearchPlaceholder="Search customers..."
              worklistPagination
              pageSizeOptions={[5, 10, 12, 15, 25, 50]}
              onPageSizeChange={(n) => { setManualSize(true); setPageSize(n); }}
            />
          )}

          {!loading && !tabSwitching && visibleCustomers.length === 0 && (
            <div className="smc-empty py-4">
              {customers.length > 0 && activeFilterCount > 0 ? (
                <>
                  No customers match the {activeFilterCount} selected filter{activeFilterCount > 1 ? 's' : ''}
                  {' — '}
                  <button type="button" className="smc-empty-link" onClick={() => setFilters({})}>clear filters</button>
                </>
              ) : 'No customers found'}
            </div>
          )}
        </div>
      </div>

      <PartyFilterModal
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        onApply={setFilters}
        initial={filters}
        rows={customers}
        facets={CUSTOMER_FACETS}
        title="Filter Customers"
        typeLabel="Customer Type"
        theme="purple"
        className="smc-filter-modal"
      />

      {addOpen && (
        <Suspense fallback={<AddCustomerModalShimmer title={editing ? `Edit Customer — ${editing.company || editing.id}` : 'Add Customer'} />}>
          <AddCustomerModal
            open={addOpen}
            customer={editing}
            onClose={() => { setAddOpen(false); setEditing(null); }}
            onSaved={() => { fetchCustomers(); toast.success(editing ? 'Customer updated' : 'Customer added'); }}
          />
        </Suspense>
      )}

      {!!mapTarget && (
        <Suspense fallback={null}>
          <CustomerConsigneesModal
            open={!!mapTarget}
            customer={mapTarget}
            onClose={() => { setMapTarget(null); fetchCustomers(); }}
          />
        </Suspense>
      )}

      {!!vaultTarget && (
        <Suspense fallback={null}>
          <CustomerEvidenceVaultModal
            open={!!vaultTarget}
            customer={vaultTarget}
            onClose={() => setVaultTarget(null)}
          />
        </Suspense>
      )}

      {pendingEdit && (
        <div className="smc-confirm-overlay" onMouseDown={() => setPendingEdit(null)}>
          <div className="smc-confirm-card" onMouseDown={e => e.stopPropagation()}>
            <div className="smc-confirm-icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
            </div>
            <div className="smc-confirm-title">Linked Consignee Alert</div>
            <div className="smc-confirm-body">
              This customer has{' '}
              {pendingEdit.consignees && pendingEdit.consignees > 1
                ? <><strong>{pendingEdit.consignees}</strong> consignees mapped to it.</>
                : <>a consignee mapped to it.</>}
              <br />
              Updating <strong>{pendingEdit.company}</strong> may also affect{' '}
              {pendingEdit.consignees && pendingEdit.consignees > 1 ? 'those linked consignees' : 'the linked consignee'}.
              <br />
              Do you want to continue?
            </div>
            <div className="smc-confirm-actions">
              <button type="button" className="smc-confirm-cancel" onClick={() => setPendingEdit(null)}>Cancel</button>
              <button
                type="button"
                className="smc-confirm-ok"
                onClick={() => { const c = pendingEdit; setPendingEdit(null); setEditing(c); setAddOpen(true); }}
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {segOpen && (() => {
        const ROWS_MAX_H = 108;            // ≈ 3 rows (~34px each)
        const estH = Math.min(24 + ROWS_MAX_H + 16, 40 + segOpen.items.length * 34);
        const left = Math.max(8, Math.min(segOpen.x, window.innerWidth - 230));
        const top  = Math.max(8, Math.min(segOpen.y, window.innerHeight - estH - 8));
        return createPortal(
          <>
            <div onClick={() => setSegOpen(null)} style={{ position: 'fixed', inset: 0, zIndex: 1090 }} />
            <div className="smc-seg-pop" style={{ position: 'fixed', left, top, zIndex: 1091, width: 268, borderRadius: 12, padding: 8 }}>
              <div className="smc-seg-pop-title">Segments ({segOpen.items.length})</div>
              <div style={{ maxHeight: ROWS_MAX_H, overflowY: 'auto' }}>
                {segOpen.items.map((it, i) => (
                  <div key={i} className={`smc-seg-pop-row ${i % 2 ? 'alt' : ''}`}>
                    <SegChip name={it.name} status={it.status} split />
                  </div>
                ))}
              </div>
            </div>
          </>,
          document.body
        );
      })()}
    </div>
  );
}

const STEPS: { n: number; name: string; desc: string; icon: string }[] = [
  { n: 1, name: 'Create Customer',  desc: 'Add basic company, contact, and legal details to create the customer profile.', icon: 'ri-user-add-line' },
  { n: 2, name: 'Customer KYC',     desc: 'Check documents, identity, GST scrutiny & compliance to validate customer authenticity.', icon: 'ri-shield-check-line' },
  { n: 3, name: 'Trade Document',   desc: 'Execute agreements digitally to make the customer legally approved for trade.', icon: 'ri-file-text-line' },
  { n: 4, name: 'Product Mapping',  desc: 'Link customer with products, pricing, and tax details for sales use.', icon: 'ri-links-line' },
];
