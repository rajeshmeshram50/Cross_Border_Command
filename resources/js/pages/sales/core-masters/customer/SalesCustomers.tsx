import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import './SalesCustomers.css';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { type EditCustomer } from './AddCustomerModal';
import { type CustomerLite } from './CustomerConsigneesModal';
import { type CustomerVaultTarget } from './CustomerEvidenceVaultModal';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import AddCustomerModalShimmer from './AddCustomerModalShimmer';
import CustomerOriginPicker, { type CustomerOrigin } from './CustomerOriginPicker';
import api from '../../../../api';
import { readCustomerMasterBundle, writeCustomerMasterBundle } from './customerBundleCache';
import { isDomesticParty } from '../partyOrigin';
import {
  P, sv, WA_GLYPH, OPT_DOT, FLAG_ICON, flagKind, KEY_ACCOUNTS, compliantOf, riskOf, isHighReg, dmy, dummyCreated, parseDate,
  sinceBucket, SINCE_OPTS, CATEGORY_OPTS, FLAG_OPTS, passAll, filtCount, PartyInfoPopup, contactsOf, type PartyContact, type Sec, type FlagKind,
} from '../PartyListKit';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch,
  MasterPanel, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterPager, MasterFilterDrawer,
  MkSr, MkCode, MkTag, MkStack, MkId, MkPill, MkBadge, MkEntity, MkPlace, MkPerson, MkClip, MkLoc, MkDash, MkLine, MkLineSep, MkCount, MkActions, MkAction,
  type MasterColumn, type MasterFilterValue, type MkTone,
} from '../../../../components/master-kit';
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

/* Flag kind -> kit pill tone (Figma sl-flag colours). */
const FLAG_TONE: Record<FlagKind, MkTone> = { gold: 'gold', star: 'teal', highrisk: 'amber', blacklisted: 'crimson' };
const RISK_TONE: Record<string, MkTone> = { High: 'red', Medium: 'amber', Low: 'green' };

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
  const [pageSize, setPageSize] = useState(SIZE);
  const [filt, setFilt] = useState<Filt>(EMPTY_FILT);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [listPop, setListPop] = useState<{ row: Row; kind: 'seg' | 'contact' } | null>(null);
  const closeListPop = () => setListPop(null);

  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<EditCustomer | null>(null);
  /* Add Customer: Domestic / International picker first (instant, its own small module), then the form. */
  const [originOpen, setOriginOpen] = useState(false);
  const [addOrigin, setAddOrigin] = useState<CustomerOrigin | null>(null);
  const [mapTarget, setMapTarget] = useState<CustomerLite | null>(null);
  const [vaultTarget, setVaultTarget] = useState<CustomerVaultTarget | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  /* The filter drawer and the "+N more" popup lock the page behind them themselves. */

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
    /* Every word must match somewhere in the row, in any order — "pune agro" finds Agro Foods in Pune. */
    const words = needle.split(/\s+/).filter(Boolean);
    return src.filter(r => {
      const hay = [r.code, r.name, r.category, r.flag, r.risk, r.compliant, r.state, r.country, r.iso, r.gst, r.zip,
        r.contact, r.phone, r.email, ...r.segs.flatMap(sg => [sg.name, sg.code])].join(' ').toLowerCase();
      return words.every(w => hay.includes(w));
    });
  }, [base, filt, needle]);
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const cur = Math.min(page, pages);
  const st = (cur - 1) * pageSize;
  const pageRows = list.slice(st, st + pageSize);
  useEffect(() => { setPage(1); }, [scope, needle, filt]);

  /* Filter drawer: options and counts per section (same rule as before: counts follow the other
     sections' applied filters); Show Results applies the draft. */
  const optsOf = (sec: Sec<SecKey, Row>): string[] => {
    if (sec.opts) return sec.opts;
    const set = new Set<string>(sec.seed ?? []);
    (sec.multi ? rows : base).forEach(r => { const v = sec.val(r); (Array.isArray(v) ? v : [v]).forEach(x => { if (x) set.add(x); }); });
    const seed = sec.seed ?? [];
    return [...seed, ...Array.from(set).filter(x => !seed.includes(x)).sort((a, b) => a.localeCompare(b))];
  };
  /* Segment rows show the SEG code and the regulatory badge, as in the Figma. */
  const segInfo = useMemo(() => {
    const m = new Map<string, { code?: string; reg?: 'hi' | 'lo' }>();
    rows.forEach(r => r.segs.forEach(sg => { if (!m.has(sg.name)) m.set(sg.name, { code: sg.code || undefined, reg: sg.reg ?? undefined }); }));
    return m;
  }, [rows]);
  /* No option counts in the dropdowns (on request). */
  const filterGroups = GRPS.map(g => ({
    key: g.title, title: g.title, sub: g.sub, icon: g.ico,
    fields: g.keys.map((k, i) => {
      const sec = SECS.find(x => x.key === k)!;
      return {
        key: k, label: sec.title, icon: sec.ico, wide: g.keys.length % 2 === 1 && i === g.keys.length - 1,
        menuMinWidth: k === 'segment' ? 380 : undefined,
        options: optsOf(sec).map(o => ({ value: o, label: o, dot: OPT_DOT[o], seg: k === 'segment' ? segInfo.get(o) : undefined })),
      };
    }),
  }));
  const quickFilters = PRESETS.map(p => ({ key: p.title, title: p.title, sub: p.sub, icon: p.ico, field: p.key, values: p.vals }));
  const countFor = (draft: MasterFilterValue) => base.filter(r => passAll(SECS, r, { ...EMPTY_FILT(), ...draft } as Filt)).length;

  /* Tab switch: the rows are already loaded, so the new list could show at once; a short shimmer
     (like the Supplier list's swap shimmer) makes the change readable instead of a sudden jump. */
  const [swapping, setSwapping] = useState(false);
  const swapTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(swapTimer.current), []);
  const switchScope = (s: Scope) => {
    if (s === scope) return;
    setScope(s); setQ('');
    setSwapping(true);
    window.clearTimeout(swapTimer.current);
    swapTimer.current = window.setTimeout(() => setSwapping(false), 250);
  };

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

  const columns: MasterColumn<Row>[] = [
    { key: 'sr', label: 'Sr. No', width: 46, render: (_, i) => <MkSr n={st + i + 1} /> },
    { key: 'code', label: 'Customer Code', width: 88, render: r => <MkCode code={r.code} date={dmy(r.created ?? dummyCreated(r.code))} dateTitle="Customer created on" /> },
    {
      key: 'name', label: 'Customer', width: 205, align: 'left', indent: true,
      render: r => (
        <MkEntity icon={sv(P.bldg, 15)} title={r.name} maxChars={20}>
          {r.category && <MkPill tone="teal" dot type title={r.category}>{r.category}</MkPill>}
          {(r.state || r.country) && <MkLine teal icon={sv(P.pin, 11)}>{[r.state, r.country].filter(Boolean).join(', ')}</MkLine>}
        </MkEntity>
      ),
    },
    {
      key: 'seg', label: 'Customer Segment', width: 115,
      render: r => {
        const seg = r.segs[0];
        if (!seg) return <MkDash />;
        return (
          <MkStack>
            <MkTag title={seg.name}>{seg.name}</MkTag>
            {seg.code && <MkId>{seg.code}</MkId>}
            {seg.reg && <MkBadge tone={seg.reg === 'hi' ? 'crimson' : 'green'} dot>{seg.reg === 'hi' ? 'High' : 'Low'} Regulatory</MkBadge>}
            {r.segs.length > 1 && <MkBadge title={`View all ${r.segs.length} segments`} onClick={() => setListPop({ row: r, kind: 'seg' })}>+{r.segs.length - 1} more</MkBadge>}
          </MkStack>
        );
      },
    },
    {
      key: 'flag', label: 'Classification & Flags', width: 160,
      render: r => {
        const fk = r.flag ? flagKind(r.flag) : null;
        return fk ? <MkPill tone={FLAG_TONE[fk]} icon={sv(FLAG_ICON[fk], 11)} title={r.flag}>{r.flag}</MkPill> : <MkDash />;
      },
    },
    { key: 'risk', label: 'Risk Level', width: 105, render: r => (r.risk ? <MkPill tone={RISK_TONE[r.risk] ?? 'green'} dot>{r.risk} Risk</MkPill> : <MkDash />) },
    {
      key: 'loc', label: 'Location', width: 245, align: 'left',
      render: r => (r.intl ? (
        <MkPlace icon={sv(P.globe, 15)} title={r.country || '—'} maxChars={15} extra={r.iso ? <MkBadge title="Country code">{r.iso}</MkBadge> : undefined}>
          <MkLine icon={sv(P.pin, 11)}>{r.state ? <MkClip text={r.state} max={14} /> : '—'}<MkLineSep /><em>ZIP</em>{r.zip ? <MkClip text={r.zip} max={10} /> : '—'}</MkLine>
        </MkPlace>
      ) : (
        <MkLoc place={r.state || '—'} region={r.country || 'India'} sub={r.gst ? `GST ${r.gst}` : undefined} none="No GST state code" maxChars={15} />
      )),
    },
    {
      key: 'contact', label: 'Contact Person', width: 160, align: 'left',
      render: r => {
        if (!r.contact && !r.phone && !r.email) return <MkDash />;
        const extra = Math.max(0, r.contacts.length - 1);
        return (
          <MkPerson title={r.contact || '—'} maxChars={20} extra={extra > 0 ? <MkBadge tone="teal" title={`View all ${extra + 1} contacts`} onClick={() => setListPop({ row: r, kind: 'contact' })}>+{extra}</MkBadge> : undefined}>
            {r.phone && (r.wa
              ? <MkLine whatsapp icon={WA_GLYPH} title="WhatsApp enabled">{r.phone}</MkLine>
              : <MkLine icon={sv(P.phone, 11)}>{r.phone}</MkLine>)}
            {r.email && <MkLine icon={sv(P.mail, 11)}><a href={`mailto:${r.email}`}><MkClip text={r.email} max={20} /></a></MkLine>}
          </MkPerson>
        );
      },
    },
    { key: 'comp', label: 'Compliant Status', width: 120, render: r => <MkPill tone={r.compliant === 'Compliant' ? 'green' : 'red'} dot>{r.compliant}</MkPill> },
    {
      key: 'cons', label: 'Mapped Consignees', width: 105,
      render: r => (
        <MkCount value={r.consignees} onClick={() => openMap(r.c)}
          label={r.consignees ? `${r.consignees} consignee${r.consignees === 1 ? '' : 's'} mapped — click to view` : 'No consignees mapped'} />
      ),
    },
    {
      key: 'act', label: 'Action', width: 234,
      render: r => (
        <MkActions>
          {canEdit && <MkAction icon={sv(P.edit, 14)} label="Edit Customer" onClick={() => openEdit(r.c)} />}
          <MkAction soft icon={sv(P.truck, 14)} label={`Map Consignee${r.consignees ? ` · ${r.consignees} mapped` : ''}`} onClick={() => openMap(r.c)} />
          <MkAction showLabel icon={sv(P.shield, 13)} label="Evidence Vault" onClick={() => openVault(r.c)} />
        </MkActions>
      ),
    },
  ];

  return (
    <MasterPage>
      <MasterHeader
        icon={sv(P.users, 17)}
        title="Customer Management"
        subtitle="Create and manage customers with KYC, compliance verification, consignee mapping, and commercial terms for quotation and sales readiness."
        actions={canAdd ? (
          <>
            <MasterHeaderButton ghost onClick={() => setImportOpen(true)}>{sv(P.upload, 14, 2.4)}Import Bulk Customers</MasterHeaderButton>
            <MasterHeaderButton onClick={() => { setEditing(null); setOriginOpen(true); import('./AddCustomerModal').catch(() => { }); }}>{sv(P.plus, 13, 2.8)}Add Customer</MasterHeaderButton>
          </>
        ) : undefined}
        brief={{
          label: 'Customer Management',
          subtitle: 'Register customers, classify them by category and risk, map addresses and contact persons, and verify KYC and due diligence to keep every customer compliant and sales-ready.',
          icon: sv(P.users, 13, 2.4),
          steps: STEPS.map(x => ({ icon: sv(x.ico, 11, 2.4), title: x.name, desc: x.desc })),
        }}
      />

      <MasterPanel>
        <MasterToolbar
          tabs={(
            <MasterTabs<Scope>
              ariaLabel="Customer scope"
              value={scope}
              onChange={switchScope}
              tabs={[
                { key: 'international', label: 'International Customer', icon: sv(P.globe, 15), count: inScope.international.length },
                { key: 'domestic', label: 'Domestic Customer', icon: sv(P.home, 15), count: inScope.domestic.length },
              ]}
            />
          )}
        >
          <MasterFilterButton count={nFilt} onClick={() => setDrawerOpen(true)} title="Filter customers" />
          <MasterSearch
            name="customer-list-search"
            value={q}
            onChange={setQ}
            placeholder="Search by customer code, name, category, segment, state, country, contact, phone or email..."
            result={`${list.length} result${list.length === 1 ? '' : 's'}`}
          />
        </MasterToolbar>

        {loading && customers.length === 0 ? (
          <ShimmerTable rows={pageSize} cols={11} />
        ) : swapping ? (
          /* As many shimmer rows as the new tab will show, so the page height does not jump. */
          <ShimmerTable rows={Math.max(1, Math.min(pageSize, list.length))} cols={11} />
        ) : pageRows.length === 0 ? (
          /* Nothing to list: the Supplier list's empty card (search / filters, or no customers yet). */
          <MasterListEmpty icon={sv(scope === 'international' ? P.globe : P.home, 30)}
            title={needle || nFilt ? 'No customers match' : `No ${scope} customers set up yet`}>
            {needle || nFilt
              ? <>Try another name, code, segment, contact or place, or clear the search and filters.</>
              : <>{scope === 'international' ? 'Customers based outside India' : 'Customers based in India'} will appear here once they are onboarded. Use <MasterListEmptyAction onClick={() => { setEditing(null); setOriginOpen(true); }}>Add Customer</MasterListEmptyAction> to create the first one.</>}
          </MasterListEmpty>
        ) : (
          <MasterTable
            columns={columns}
            rows={pageRows}
            rowKey={(r, i) => r.code + i}
            empty={nFilt ? 'No customers match the selected filters.' : 'No customers match your search.'}
          />
        )}

        <MasterPager total={list.length} page={cur} pageSize={pageSize} onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} loading={loading && customers.length === 0} />
      </MasterPanel>

      <MasterFilterDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Filter Customers"
        scopeLabel={scope === 'international' ? 'International Customers' : 'Domestic Customers'}
        total={base.length}
        applied={filt}
        resultCount={list.length}
        onApply={draft => setFilt({ ...EMPTY_FILT(), ...draft } as Filt)}
        countFor={countFor}
        quick={quickFilters}
        groups={filterGroups}
      />

      {/* "+N more" segments / "+N" contacts — read-only list (prototype cuListModal). */}
      {listPop && (
        <PartyInfoPopup
          kind={listPop.kind} who="Customer" code={listPop.row.code} name={listPop.row.name} domestic={!listPop.row.intl}
          segs={listPop.row.segs} contacts={listPop.row.contacts} onClose={closeListPop}
        />
      )}

      {originOpen && (
        <CustomerOriginPicker
          onCancel={() => setOriginOpen(false)}
          onContinue={(o) => { setOriginOpen(false); setAddOrigin(o); setEditing(null); setAddOpen(true); }}
        />
      )}

      {addOpen && (
        <Suspense fallback={<AddCustomerModalShimmer title={editing ? `Edit Customer — ${editing.id || editing.company}` : 'Add Customer'} />}>
          <AddCustomerModal
            open={addOpen}
            customer={editing}
            initialOrigin={editing ? null : addOrigin}
            onClose={() => { setAddOpen(false); setEditing(null); setAddOrigin(null); }}
            onSaved={() => { fetchCustomers(); toast.success(editing ? 'Customer updated' : 'Customer added'); }}
          />
        </Suspense>
      )}

      {!!mapTarget && (
        <Suspense fallback={null}>
          <CustomerConsigneesModal open={!!mapTarget} customer={mapTarget} onClose={() => { setMapTarget(null); fetchCustomers(); }} />
        </Suspense>
      )}

      {!!vaultTarget && (
        <Suspense fallback={null}>
          <CustomerEvidenceVaultModal open={!!vaultTarget} customer={vaultTarget} onClose={() => setVaultTarget(null)} />
        </Suspense>
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ImportBulkCustomers
            open={importOpen}
            onClose={() => setImportOpen(false)}
            initialScope={scope}
            existingNames={customers.map(c => c.company)}
            segments={importSegments}
            onImported={fetchCustomers}
          />
        </Suspense>
      )}

    </MasterPage>
  );
}

const STEPS: { name: string; desc: string; ico: ReactNode }[] = [
  { name: 'Customer Registration', desc: 'Capture company identity, website and GST / TIN details.', ico: P.userPlus },
  { name: 'Classification & Risk Profiling', desc: 'Set category, segments, account flags and risk level.', ico: P.flag },
  { name: 'Address & Contact Persons', desc: 'Add billing, shipping and office addresses with contacts.', ico: P.pin },
  { name: 'KYC & Due Diligence', desc: 'Upload and verify KYC, due diligence and trade licence.', ico: P.shieldChk },
  { name: 'Compliance & Evidence Vault', desc: 'Track compliant status and keep verified records.', ico: P.checkCircle },
];
