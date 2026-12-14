import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import './SalesCustomers.css';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { useSearchParams } from 'react-router-dom';
import { type EditCustomer } from './AddCustomerModal';
import { type CustomerLite } from './CustomerConsigneesModal';
import { type CustomerVaultTarget } from './CustomerEvidenceVaultModal';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import AddCustomerModalShimmer from './AddCustomerModalShimmer';
import CustomerOriginPicker, { type CustomerOrigin } from './CustomerOriginPicker';
import api from '../../../../api';
import { isDomesticParty, mailComposeLink } from '../partyOrigin';
import {
  P, sv, WA_GLYPH, KEY_ACCOUNTS, compliantOf, riskOf, isHighReg, dmy, parseDate,
  sinceBucket, SINCE_OPTS, CATEGORY_OPTS, FLAG_OPTS, passAll, filtCount, PartyInfoPopup, contactsOf, type PartyContact, type Sec,
  sinceDates, waParam, plainOpt, withSeed, segOptions, loadPartyBundle, statesOf, PartyExportButton, type Facet, type SegFacet, PartyFlagPill } from '../PartyListKit';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch,
  MasterPanel, MasterScrollArea, MasterTable, MasterListEmpty, TableFooter, MasterFilterDrawer,
  MkSr, MkCode, MkTag, MkStack, MkId, MkPill, MkBadge, MkEntity, MkPlace, MkPerson, MkClip, MkLoc, MkDash, MkLine, MkLineSep, MkCount, MkActions, MkAction,
  type MasterColumn, type MasterFilterValue, type MasterFilterOption, type MkTone,
} from '../../../../components/master-kit';
import { lazyPage } from '../../../../utils/lazyPage';

const AddCustomerModal = lazyPage(() => import('./AddCustomerModal'));
const CustomerConsigneesModal = lazyPage(() => import('./CustomerConsigneesModal'));
const CustomerEvidenceVaultModal = lazyPage(() => import('./CustomerEvidenceVaultModal'));
const ImportBulkCustomers = lazyPage(() => import('./ImportBulkCustomers'));

/* Customer list: Domestic / International tabs, filter drawer, search and a server-paged table.
   Compliant status has no API field: it is derived client-side (compliantOf). */

type Address = { cp_name?: string | null; cp_contact?: string | null; cp_email?: string | null; cp_designation?: string | null; type?: string | null };
type Customer = {
  id: string; db_id?: number;
  company: string; type: string | null; segment: string | null;
  segments?: { id: number; code?: string | null; name: string; regulatory_status?: string | null }[];
  classification?: string | null; riskLevel?: string | null;
  country: string | null; country_iso?: string | null; state?: string | null; stateCode?: string | null; pin?: string | null; city?: string | null;
  contact: string | null; cpDesig?: string | null; phone: string | null; email: string | null;
  whatsapp: 'Yes' | 'No' | null; consignees: number;
  locations?: Address[]; contacts?: Address[];
  origin?: 'domestic' | 'international' | null;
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
    intl: c.origin ? c.origin === 'international' : !isDomesticParty(c), state: c.state ?? '', country: c.country ?? '', iso: c.country_iso ?? '',
    gst: c.stateCode ?? '', zip: c.pin ?? '',
    contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', wa: c.whatsapp === 'Yes', contacts,
    segs,
    compliant: compliantOf(flag, risk),
    created: parseDate(c.created_at ?? c.createdAt),
    consignees: Number(c.consignees ?? 0),
  };
};

/* ── Filter drawer sections ── */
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

/* GET /customers/filter-options: each facet's values with a count (segments carry id, code, regulatory). */
type FilterOptions = Partial<Record<'type' | 'classification' | 'risk_level' | 'country' | 'origin', Facet[]>> & { segment?: SegFacet[] };

/* State / Region and Compliant Status have no API filter: when set (or a split "Customer Since" pick),
   the list is read unpaged with the server filters and these are applied here. */
const CLIENT_SECS = SECS.filter(s => s.key === 'state' || s.key === 'compliant' || s.key === 'since');
const needsClient = (f: Filt) => f.state.length > 0 || f.compliant.length > 0 || sinceDates(f.since) === null;
/** The /customers params for the drawer filters. Risk labels ("High Risk") go out as the stored values. */
const serverParams = (f: Filt, riskValues: string[]): Record<string, string | string[]> => {
  const risks = f.risk.flatMap(label => {
    const hit = riskValues.filter(v => `${riskOf(v)} Risk` === label);
    return hit.length ? hit : [label.replace(/ Risk$/, '')];
  });
  const wa = waParam(f.wa);
  return {
    ...(f.category.length ? { type: f.category } : {}),
    ...(f.segment.length ? { segment_ids: f.segment } : {}),
    ...(f.flag.length ? { classification: f.flag } : {}),
    ...(risks.length ? { risk_level: risks } : {}),
    ...(f.country.length ? { country: f.country } : {}),
    ...(wa ? { whatsapp: wa } : {}),
    ...(sinceDates(f.since) ?? {}),
  };
};

/* Flag kind -> kit pill tone. */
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
  /* The search the list uses: typed text after a 300 ms pause (cleared at once), back on page 1. */
  const [needle, setNeedle] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(SIZE);
  const [filt, setFilt] = useState<Filt>(EMPTY_FILT);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [listPop, setListPop] = useState<{ row: Row; kind: 'seg' | 'contact' } | null>(null);
  const closeListPop = () => setListPop(null);

  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<EditCustomer | null>(null);
  /* Add Customer: the Domestic / International picker first (its own small module), then the form. */
  const [originOpen, setOriginOpen] = useState(false);
  const [addOrigin, setAddOrigin] = useState<CustomerOrigin | null>(null);
  const [mapTarget, setMapTarget] = useState<CustomerLite | null>(null);
  const [vaultTarget, setVaultTarget] = useState<CustomerVaultTarget | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  /* Add Customer: the origin picker first; the form's chunk starts downloading at once. */
  const openAdd = () => { setEditing(null); setOriginOpen(true); import('./AddCustomerModal').catch(() => { }); };

  /* Header Quick Links ("Add …") open this page with ?add=1: open the Add popup once, then drop the flag
     so a refresh or Back does not open it again. */
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('add') !== '1') return;
    const next = new URLSearchParams(searchParams);
    next.delete('add');
    setSearchParams(next, { replace: true });
    if (canAdd) openAdd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, canAdd]);
  /* The filter drawer and the "+N more" popup lock the page behind them themselves. */

  useEffect(() => {
    const next = q.trim();
    if (next === needle) return;
    const t = window.setTimeout(() => { setNeedle(next); setPage(1); }, next ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [q, needle]);

  /* Drawer options (loaded when the drawer opens) and the stored risk-level values the labels map to. */
  const [opts, setOpts] = useState<FilterOptions | null>(null);
  const [stateOpts, setStateOpts] = useState<string[]>([]);
  const riskValuesRef = useRef<string[]>([]);

  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [originCounts, setOriginCounts] = useState<Partial<Record<Scope, number>>>({});
  const [loading, setLoading] = useState(true);
  const reqIdRef = useRef(0);

  /* The /customers params for the filters f - shared by the list and its export. 'all' = both tabs. */
  const listParams = useCallback((f: Filt, origin: Scope | 'all' = scope) => (
    { tab: 'all', ...(origin !== 'all' ? { origin } : {}), ...(needle ? { q: needle } : {}), ...serverParams(f, riskValuesRef.current) }
  ), [scope, needle]);

  /* One page of the list for the filters f (a count only with size 1). */
  const query = useCallback(async (f: Filt, pg: number, size: number, origin: Scope | 'all' = scope) => {
    const params = listParams(f, origin);
    if (!needsClient(f)) {
      const b = (await api.get('/customers', { params: { ...params, page: pg, per_page: size } })).data ?? {};
      return { rows: (Array.isArray(b.data) ? b.data : []).map(toRow), total: Number(b.count ?? 0), counts: b.origin_counts };
    }
    const b = (await api.get('/customers', { params })).data ?? {};
    const all = (Array.isArray(b.data) ? b.data as Customer[] : []).map(toRow).filter(r => passAll(CLIENT_SECS, r, f));
    return { rows: all.slice((pg - 1) * size, pg * size), total: all.length, counts: b.origin_counts };
  }, [listParams, scope]);

  /* Export exactly the list on screen: filters applied in the browser go to the server as the matching rows' ids. */
  const exportParams = async (): Promise<Record<string, unknown>> => needsClient(filt)
    ? { ...listParams(filt), ids: (await query(filt, 1, Number.MAX_SAFE_INTEGER)).rows.map((r: Row) => r.c.db_id).filter(Boolean) }
    : listParams(filt);

  /* Set by Show Results: if the open tab comes back empty and the other tab has matches, open that one. */
  const jumpToMatchesRef = useRef(false);

  const fetchCustomers = useCallback(() => {
    if (!canView) return;
    const reqId = ++reqIdRef.current;
    setLoading(true);
    const other: Scope = scope === 'domestic' ? 'international' : 'domestic';
    // The server counts both tabs with its own filters; filters applied in the browser need the other tab counted too.
    const otherCount = needsClient(filt) ? query(filt, 1, 1, other).then(r => r.total) : Promise.resolve(null);
    Promise.all([query(filt, page, pageSize), otherCount])
      .then(([r, there]) => {
        if (reqId !== reqIdRef.current) return;
        const counts = there === null ? r.counts : { [scope]: r.total, [other]: there };
        const jump = jumpToMatchesRef.current;
        jumpToMatchesRef.current = false;
        if (jump && r.total === 0 && Number(counts?.[other] ?? 0) > 0) {
          // Show Results matched only on the other tab: open it (its own load follows).
          setScope(other); setPage(1);
          return;
        }
        setRows(r.rows); setTotal(r.total);
        if (counts) setOriginCounts(counts);
      })
      .catch((e: { response?: { data?: { message?: string } } }) => {
        if (reqId !== reqIdRef.current) return;
        toast.error('Failed to load customers', e?.response?.data?.message ?? 'Please try again.');
        setRows([]); setTotal(0);
      })
      .finally(() => { if (reqId === reqIdRef.current) setLoading(false); });
    // toast left out on purpose: a new toast object must not refetch the list.
  }, [canView, query, filt, page, pageSize, scope]);
  useEffect(() => { fetchCustomers(); }, [fetchCustomers]);

  /* A delete or a narrower filter can leave the page past the end: go to the last page. */
  useEffect(() => {
    const last = Math.max(1, Math.ceil(total / pageSize));
    if (!loading && page > last) setPage(last);
  }, [loading, total, page, pageSize]);

  useEffect(() => {
    if (!drawerOpen) return;
    let live = true;
    setOpts(null);
    (async () => {
      const [o, bundle] = await Promise.all([
        api.get('/customers/filter-options').then(r => (r.data?.data ?? {}) as FilterOptions).catch(() => ({} as FilterOptions)),
        loadPartyBundle(),
      ]);
      if (!live) return;
      riskValuesRef.current = (o.risk_level ?? []).map(x => String(x.value));
      setStateOpts(statesOf(bundle, o.country));
      setOpts(o);
    })();
    return () => { live = false; };
  }, [drawerOpen]);

  useEffect(() => {
    const warm = () => {
      // Prefetch the form's chunk so Add Customer opens straight into the form, not the loading shell.
      import('./AddCustomerModal').catch(() => { });
      void loadPartyBundle();
    };
    if ('requestIdleCallback' in window) {
      const h = window.requestIdleCallback(warm);
      return () => window.cancelIdleCallback(h);
    }
    const t = setTimeout(warm, 800);
    return () => clearTimeout(t);
  }, []);

  const nFilt = filtCount(SECS, filt);
  const st = (page - 1) * pageSize;

  /* Filter drawer: a draft's match count is one count-only request; Show Results applies it on page 1. */
  const optionsFor = (k: SecKey): MasterFilterOption[] => {
    const o = opts ?? {};
    switch (k) {
      case 'category': return withSeed(CATEGORY_OPTS, o.type).map(plainOpt);
      case 'flag':     return withSeed(FLAG_OPTS, o.classification).map(plainOpt);
      case 'country':  return withSeed([], o.country).map(plainOpt);
      case 'state':    return stateOpts.map(plainOpt);
      case 'segment':  return segOptions(o.segment);
      default:         return (SECS.find(s => s.key === k)?.opts ?? []).map(plainOpt);
    }
  };
  const optsLoading = drawerOpen && !opts;
  const filterGroups = GRPS.map(g => ({
    key: g.title, title: g.title, sub: g.sub, icon: g.ico,
    fields: g.keys.map((k, i) => {
      const sec = SECS.find(x => x.key === k)!;
      return {
        key: k, label: sec.title, icon: sec.ico, wide: g.keys.length % 2 === 1 && i === g.keys.length - 1,
        menuMinWidth: k === 'segment' ? 380 : undefined,
        loading: optsLoading && !sec.opts,
        options: optionsFor(k),
      };
    }),
  }));
  const quickFilters = PRESETS.map(p => ({ key: p.title, title: p.title, sub: p.sub, icon: p.ico, field: p.key, values: p.vals }));
  /* The filters cover both tabs: a draft counts its matches on both sides. */
  const countFor = (draft: MasterFilterValue) => query({ ...EMPTY_FILT(), ...draft } as Filt, 1, 1, 'all').then(r => r.total);
  /* The drawer's "of M": every customer on both tabs (filter-options counts each side). */
  const scopeTotal = (opts?.origin ?? []).reduce((n, o) => n + Number(o.count || 0), 0)
    || (Number(originCounts.domestic ?? 0) + Number(originCounts.international ?? 0));

  /* The filters cover both tabs, so a switch keeps them (and the search) and starts again on page 1. */
  const switchScope = (s: Scope) => {
    if (s === scope) return;
    setScope(s); setPage(1);
  };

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
      <MasterPage>
        <MasterHeader icon={sv(P.users, 17)} title="No access"
          subtitle="You don't have permission to view Customers. Ask your branch admin to grant View on Sales Matrix → Customers." />
      </MasterPage>
    );
  }

  const columns: MasterColumn<Row>[] = [
    { key: 'sr', label: 'Sr. No', width: 46, render: (_, i) => <MkSr n={st + i + 1} /> },
    { key: 'code', label: 'Customer Code', width: 88, render: r => <MkCode code={r.code} date={dmy(r.created)} dateTitle="Customer created on" /> },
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
      render: r => <PartyFlagPill flag={r.flag} />,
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
            {r.email && <MkLine icon={sv(P.mail, 11)}><a {...mailComposeLink(r.email)}><MkClip text={r.email} max={20} /></a></MkLine>}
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
        actions={
          <>
            {canAdd && <MasterHeaderButton ghost onClick={() => setImportOpen(true)}>{sv(P.upload, 14, 2.4)}Import Bulk Customers</MasterHeaderButton>}
            {canView && <PartyExportButton base="/customers" noun="Customer" total={total} getParams={exportParams} />}
            {canAdd && <MasterHeaderButton onClick={openAdd}>{sv(P.plus, 13, 2.8)}Add Customer</MasterHeaderButton>}
          </>
        }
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
                { key: 'international', label: 'International Customer', icon: sv(P.globe, 15), count: originCounts.international },
                { key: 'domestic', label: 'Domestic Customer', icon: sv(P.home, 15), count: originCounts.domestic },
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
            result={`${total} result${total === 1 ? '' : 's'}`}
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            /* As many shimmer rows as the list shows now (a full page at first), so the page height does not jump. */
            <ShimmerTable rows={rows.length ? Math.min(pageSize, rows.length) : pageSize} cols={11} />
          ) : rows.length === 0 ? (
            /* Nothing to list: the empty card (search / filters, or no customers yet). */
            <MasterListEmpty icon={sv(scope === 'international' ? P.globe : P.home, 30)}
              title={needle || nFilt ? 'No customers match' : `No ${scope} customers set up yet`}>
              {needle || nFilt
                ? <>Try another name, code, segment, contact or place, or clear the search and filters.</>
                : <>{scope === 'international' ? 'Customers based outside India' : 'Customers based in India'} will appear here once they are onboarded. Use <b>Add Customer</b> to create the first one.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable
              columns={columns}
              rows={rows}
              rowKey={(r, i) => r.code + i}
              empty={nFilt ? 'No customers match the selected filters.' : 'No customers match your search.'}
            />
          )}
        </MasterScrollArea>
        {/* Pinned under the rows: only the rows scroll, the pager stays at the bottom of the screen. */}
        <TableFooter unit={total === 1 ? 'customer' : 'customers'} total={total} page={page} pageSize={pageSize} onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} loading={loading && rows.length === 0} />
      </MasterPanel>

      <MasterFilterDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Filter Customers"
        scopeLabel="Domestic + International Customers"
        total={scopeTotal}
        applied={filt}
        resultCount={total}
        onApply={draft => { jumpToMatchesRef.current = true; setFilt({ ...EMPTY_FILT(), ...draft } as Filt); setPage(1); }}
        countFor={countFor}
        quick={quickFilters}
        groups={filterGroups}
      />

      {/* "+N more" segments / "+N" contacts - read-only list. */}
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
