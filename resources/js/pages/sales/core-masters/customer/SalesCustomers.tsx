import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
import AddCustomerModalShimmer from './AddCustomerModalShimmer';
import CustomerOriginPicker, { type CustomerOrigin } from './CustomerOriginPicker';
import api from '../../../../api';
import { readCustomerMasterBundle, writeCustomerMasterBundle } from './customerBundleCache';
import { isDomesticParty } from '../PartyFilterModal';
import {
  P, sv, WA_GLYPH, FLAG_ICON, flagKind, KEY_ACCOUNTS, compliantOf, riskOf, isHighReg, dmy, dummyCreated, parseDate,
  sinceBucket, SINCE_OPTS, CATEGORY_OPTS, FLAG_OPTS, passAll, filtCount, Clip, PartyFilterDrawer, PartyPager, PartyToolbar, PartyListModal, contactsOf, type PartyContact, type Sec,
} from '../PartyListKit';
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

type Address = { cp_name?: string | null; cp_contact?: string | null; cp_email?: string | null; cp_designation?: string | null; type?: string | null };
type Customer = {
  id: string; db_id?: number;
  company: string; type: string | null; segment: string | null;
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

/* ── Filter drawer sections (prototype cufdJs) ── */
type SecKey = 'category' | 'segment' | 'flag' | 'risk' | 'country' | 'state' | 'compliant' | 'wa' | 'since';
const SECS: Sec<SecKey, Row>[] = [
  { key: 'category', title: 'Customer Category', ico: P.cat, val: r => r.category, seed: CATEGORY_OPTS },
  { key: 'segment', title: 'Customer Segment', ico: P.grid, multi: true, val: r => r.segs.map(s => s.name) },
  { key: 'flag', title: 'Classification & Flags', ico: P.flag, val: r => r.flag, seed: FLAG_OPTS },
  { key: 'risk', title: 'Risk Level', ico: P.warn, val: r => r.risk ? `${r.risk} Risk` : '', opts: ['Low Risk', 'Medium Risk', 'High Risk'] },
  { key: 'country', title: 'Country', ico: P.globe, val: r => r.country },
  { key: 'state', title: 'State / Region', ico: P.pin, val: r => r.state },
  { key: 'compliant', title: 'Compliant Status', ico: P.shieldOk, val: r => r.compliant, opts: ['Compliant', 'Non Compliant'] },
  { key: 'wa', title: 'WhatsApp', ico: P.wa, val: r => r.wa ? 'WhatsApp Enabled' : 'Not on WhatsApp', opts: ['WhatsApp Enabled', 'Not on WhatsApp'] },
  { key: 'since', title: 'Customer Since', ico: P.cal, val: r => sinceBucket(r.created), opts: SINCE_OPTS },
];
const GRPS: { title: string; sub: string; keys: SecKey[]; ico: ReactNode }[] = [
  { title: 'Classification', sub: 'Category, segment, account flag and risk', keys: ['category', 'segment', 'flag', 'risk'], ico: P.grid },
  { title: 'Location', sub: 'Where the customer is based', keys: ['country', 'state'], ico: P.pin },
  { title: 'Compliance & Engagement', sub: 'KYC status, WhatsApp reach and customer age', keys: ['compliant', 'wa', 'since'], ico: P.shieldOk },
];
const PRESETS: { key: SecKey; vals: string[]; title: string; sub: string; ico: ReactNode }[] = [
  { key: 'flag', vals: KEY_ACCOUNTS, title: 'Key accounts', sub: 'VIP, Premium & Strategic', ico: P.star },
  { key: 'risk', vals: ['High Risk'], title: 'High risk only', sub: 'Customers flagged high risk', ico: P.warn },
  { key: 'compliant', vals: ['Non Compliant'], title: 'Non compliant', sub: 'KYC pending or failed', ico: P.xCircle },
  { key: 'wa', vals: ['WhatsApp Enabled'], title: 'WhatsApp enabled', sub: 'Reachable on WhatsApp', ico: P.wa },
];
type Filt = Record<SecKey, string[]>;
const EMPTY_FILT = (): Filt => ({ category: [], segment: [], flag: [], risk: [], country: [], state: [], compliant: [], wa: [], since: [] });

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
  const canView = isSuperAdmin || !!customerPerm?.can_view;
  const canAdd  = isSuperAdmin || !!customerPerm?.can_add;
  const canEdit = isSuperAdmin || !!customerPerm?.can_edit;

  const [scope, setScope] = useState<Scope>('international');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [filt, setFilt] = useState<Filt>(EMPTY_FILT);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [wdhOpen, setWdhOpen] = useState(true);
  const [listPop, setListPop] = useState<{ row: Row; kind: 'seg' | 'contact' } | null>(null);
  const closeListPop = () => setListPop(null);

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
  }, [drawerOpen, listPop]);

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const reqIdRef = useRef(0);
  const fetchCustomers = () => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    api.get('/customers', { params: { tab: 'all' } })
      .then(r => { if (reqId === reqIdRef.current) setCustomers(Array.isArray(r.data?.data) ? r.data.data : []); })
      .catch(() => { if (reqId === reqIdRef.current) setCustomers([]); })
      .finally(() => { if (reqId === reqIdRef.current) setLoading(false); });
  };
  useEffect(() => { fetchCustomers(); }, []);

  useEffect(() => {
    const warm = () => {
      // Fetch the form's code ahead of the first click so Add Customer opens
      // straight into the form, not the loading shell (same module as the lazy import).
      import('./AddCustomerModal').catch(() => { });
      if (readCustomerMasterBundle()) return;
      api.get('/customers/master-bundle').then(res => writeCustomerMasterBundle(res.data)).catch(() => { });
    };
    if ('requestIdleCallback' in window) {
      const h = window.requestIdleCallback(warm);
      return () => window.cancelIdleCallback(h);
    }
    const t = setTimeout(warm, 800);
    return () => clearTimeout(t);
  }, []);

  const rows = useMemo(() => customers.map(toRow), [customers]);
  /* Segment names for the bulk-import template / checks, from the loaded customers. */
  const importSegments = useMemo(() => Array.from(new Set(customers.flatMap(c => (c.segments?.length
    ? c.segments.map(s => s.name)
    : String(c.segment ?? '').split(',')).map(s => s.trim()).filter(Boolean)))), [customers]);
  const inScope = useMemo(() => ({
    international: rows.filter(r => r.intl),
    domestic: rows.filter(r => !r.intl),
  }), [rows]);
  const base = inScope[scope];
  const nFilt = filtCount(SECS, filt);
  const needle = q.trim().toLowerCase();
  const list = useMemo(() => {
    const src = base.filter(r => passAll(SECS, r, filt));
    if (!needle) return src;
    return src.filter(r => [r.code, r.name, r.category, r.flag, r.risk, r.compliant, r.state, r.country, r.contact, r.phone, r.email, ...r.segs.map(s => s.name)]
      .join(' ').toLowerCase().includes(needle));
  }, [base, filt, needle]);
  const pages = Math.max(1, Math.ceil(list.length / SIZE));
  const cur = Math.min(page, pages);
  const st = (cur - 1) * SIZE;
  const pageRows = list.slice(st, st + SIZE);
  useEffect(() => { setPage(1); }, [scope, needle, filt]);
  // "Customer Since" needs a created date; the list API does not send one yet.
  const groups = GRPS;

  const switchScope = (s: Scope) => { if (s === scope) return; setScope(s); setQ(''); };

  /* Edit opens the form straight away — the "Linked Consignee Alert" confirm was removed on request. */
  const openEdit = (c: Customer) => { setEditing(c as unknown as EditCustomer); setAddOpen(true); };
  const openMap = (c: Customer) => {
    if (!c.db_id) { toast.info('Save customer first', 'Map Consignee needs a saved customer record.'); return; }
    setMapTarget({ id: c.id, db_id: c.db_id, company: c.company, country: c.country ?? '' });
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
    <div className="smc-root cul-page">

      <div className="sup-fig">
        <div className="cstrip cstrip--teal">
          <span className="cstrip__accent" />
          <span className="cstrip__glow" />
          <span className="cstrip__sheen" />
          <div className="cstrip__left">
            <div className="cstrip__avatar-wrap">
              <div className="cstrip__avatar" style={{ color: '#fff' }}>{sv(P.users, 17)}</div>
              <span className="cstrip__online-dot" />
            </div>
            <div className="min-w-0">
              <div className="cstrip__title">Customer Management</div>
              <div className="cstrip__sub">Create and manage customers with KYC, compliance verification, consignee mapping, and commercial terms for quotation and sales readiness.</div>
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
                {sv(P.plus, 13, 2.8)}
                Add Customer
              </button>
            </div>
          )}
        </div>
        <div className={`bref-box bref-box--teal smc-bref ${wdhOpen ? '' : 'is-collapsed'}`}>
          <div className="bref-box__header" onClick={() => setWdhOpen(o => !o)} role="button">
            <div className="bref-box__header-ico">{sv(P.users, 13, 2.4)}</div>
            <div className="bref-box__header-mid">
              <div className="bref-box__header-row">
                <div className="bref-box__header-label">Customer Management</div>
                <div className="bref-box__header-sep" />
                <div className="bref-box__header-title">What We Are Doing Here</div>
              </div>
              <div className="bref-box__header-sub">Register customers, classify them by category and risk, map addresses and contact persons, and verify KYC and due diligence to keep every customer compliant and sales-ready.</div>
            </div>
            <div className="bref-box__header-right">
              <div className="bref-box__toggle">{sv(P.chev, 10, 2.8)}</div>
            </div>
          </div>
          <div className="bref-box__body">
            {STEPS.map((s, i) => (
              <div className="bref-item" key={s.name}>
                <div className="bref-item__top">
                  <div className="bref-item__ico">{sv(s.ico, 11, 2.4)}</div>
                  <span className="bref-item__num">Step {String(i + 1).padStart(2, '0')}</span>
                </div>
                <div className="bref-item__title">{s.name}</div>
                <div className="bref-item__desc">{s.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="cul-card">
        <PartyToolbar
          scope={scope} onScope={switchScope}
          labels={['International Customer', 'Domestic Customer']}
          counts={{ international: inScope.international.length, domestic: inScope.domestic.length }}
          nFilt={nFilt} onFilters={() => setDrawerOpen(true)} filterTip="Filter customers"
          q={q} setQ={setQ} matches={list.length}
          placeholder="Search by customer code, name, category, segment, state, country, contact, phone or email..."
        />

        <div className="cul-tblwrap">
          {loading && customers.length === 0 ? (
            <ShimmerTable rows={SIZE} cols={11} />
          ) : (
            <table className="cul-tbl">
              <colgroup>{WIDTHS.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
              <thead><tr>{COLS.map(c => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>
                {pageRows.length
                  ? pageRows.map(renderRow)
                  : <tr><td colSpan={11} className="cul-empty">{nFilt ? 'No customers match the selected filters.' : 'No customers match your search.'}</td></tr>}
              </tbody>
            </table>
          )}
        </div>

        <PartyPager total={list.length} page={cur} size={SIZE} noun="customer" onPage={setPage} />
      </div>

      {createPortal(
        <PartyFilterDrawer
          open={drawerOpen} onClose={() => setDrawerOpen(false)} noun="customers" title="Filter Customers"
          secs={SECS} groups={groups} presets={PRESETS}
          base={base} allRows={rows} filt={filt} setFilt={setFilt} empty={EMPTY_FILT} shown={list.length}
        />,
        document.body,
      )}

      {/* "+N more" segments / "+N" contacts — read-only list (prototype cuListModal). */}
      {listPop && createPortal(
        <PartyListModal
          kind={listPop.kind} who="Customer" code={listPop.row.code} name={listPop.row.name} domestic={!listPop.row.intl}
          segs={listPop.row.segs} contacts={listPop.row.contacts} onClose={closeListPop}
        />,
        document.body,
      )}

      {originOpen && (
        <CustomerOriginPicker
          onCancel={() => setOriginOpen(false)}
          onContinue={(o) => { setOriginOpen(false); setAddOrigin(o); setEditing(null); setAddOpen(true); }}
        />
      )}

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
          <CustomerEvidenceVaultModal open={!!vaultTarget} customer={vaultTarget} onClose={() => setVaultTarget(null)} />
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

    </div>
  );
}

const STEPS: { name: string; desc: string; ico: ReactNode }[] = [
  { name: 'Customer Registration', desc: 'Capture company identity, website and GST / TIN details.', ico: P.userPlus },
  { name: 'Classification & Risk Profiling', desc: 'Set category, segments, account flags and risk level.', ico: P.flag },
  { name: 'Address & Contact Persons', desc: 'Add billing, shipping and office addresses with contacts.', ico: P.pin },
  { name: 'KYC & Due Diligence', desc: 'Upload and verify KYC, due diligence and trade licence.', ico: P.shieldChk },
  { name: 'Compliance & Evidence Vault', desc: 'Track compliant status and keep verified records.', ico: P.checkCircle },
];
