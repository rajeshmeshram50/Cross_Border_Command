import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { useSearchParams } from 'react-router-dom';
import { type ConsigneeRow } from './AddConsigneeModal';
import { type ConsigneeVaultTarget } from './ConsigneeEvidenceVaultModal';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import api from '../../../../api';
import { isDomesticParty, mailComposeLink } from '../partyOrigin';
import {
  P, sv, WA_GLYPH, compliantOf, riskOf, isHighReg, dmy, parseDate,
  sinceBucket, SINCE_OPTS, CATEGORY_OPTS, FLAG_OPTS, passAll, filtCount, PartyInfoPopup, contactsOf, type PartyContact, type Sec,
  sinceDates, waParam, plainOpt, withSeed, segOptions, loadPartyBundle, statesOf, PartyExportButton, type Facet, type SegFacet, PartyFlagPill } from '../PartyListKit';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch,
  MasterPanel, MasterScrollArea, MasterTable, MasterListEmpty, TableFooter, MasterFilterDrawer,
  MkSr, MkCode, MkTag, MkStack, MkId, MkRow, MkTwoLine, MkPill, MkBadge, MkEntity, MkPlace, MkPerson, MkClip, MkLoc, MkDash, MkLine, MkLineSep, MkCount, MkActions, MkAction,
  type MasterColumn, type MasterFilterValue, type MasterFilterOption,
} from '../../../../components/master-kit';

// The two heavy consignee modals are code-split; they download on first open.
const AddConsigneeModal = lazyPage(() => import('./AddConsigneeModal'));
const ConsigneeEvidenceVaultModal = lazyPage(() => import('./ConsigneeEvidenceVaultModal'));
const ConsigneeCustomersModal = lazyPage(() => import('./ConsigneeCustomersModal'));
const ImportBulkConsignees = lazyPage(() => import('../customer/ImportBulkCustomers'));
import { lazyPage } from '../../../../utils/lazyPage';

/* Consignee list: Domestic / International tabs, filter drawer, search and a server-paged table. */

type Linked = NonNullable<ConsigneeRow['customers']>[number];

/* ── Row view model ── */
type Row = {
  c: ConsigneeRow;
  code: string; name: string; category: string; flag: string; risk: string;
  intl: boolean; state: string; country: string; iso: string; gst: string; zip: string;
  contact: string; phone: string; email: string; wa: boolean; contacts: PartyContact[];
  segs: { id: string; name: string; code: string; reg: 'hi' | 'lo' | null }[];
  compliant: 'Compliant' | 'Non Compliant';
  created: Date | null;
  same: boolean; mirror: Linked | null; linked: Linked[];
};
/* eslint-disable @typescript-eslint/no-explicit-any */
const toRow = (d: any): Row => {
  const c: ConsigneeRow = {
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
    whatsapp:       d.whatsapp ?? null,
    same_as_customer: !!d.same_as_customer,
  };
  const flag = String(d.classification ?? '').trim();
  const risk = riskOf(d.riskLevel ?? d.risk);
  const segRows: { id?: number; name: string; code?: string | null; regulatory_status?: string | null }[] = Array.isArray(d.segments) ? d.segments : [];
  const segs = segRows.length
    ? segRows.map(s => ({ id: String(s.id ?? ''), name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' as const : 'lo' as const) : null }))
    : String(d.segment ?? '').split(',').map((s: string) => s.trim()).filter(Boolean).map((name: string) => ({ id: '', name, code: '', reg: null }));
  const linked: Linked[] = c.customers ?? [];
  const same = !!c.same_as_customer;
  const mirror = same ? (linked.find(m => Number(m.id) === Number(c.customer_db_id)) ?? linked[0] ?? null) : null;
  const contacts = contactsOf(d);
  return {
    c,
    code: c.id, name: c.company || '—', category: d.type ?? '', flag, risk,
    intl: !isDomesticParty(c), state: d.state ?? '', country: c.country ?? '', iso: c.country_iso ?? '',
    gst: d.stateCode ?? d.state_code ?? d.primary_address?.state_code ?? '', zip: d.pin ?? '',
    contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', wa: d.whatsapp === 'Yes', contacts,
    segs,
    compliant: compliantOf(flag, risk),
    created: parseDate(d.created_at ?? d.createdAt),
    same, mirror, linked,
  };
};

/* ── Filter drawer sections ── */
type SecKey = 'origin' | 'category' | 'segment' | 'flag' | 'customer' | 'links' | 'country' | 'state' | 'compliant' | 'wa' | 'since';
const linksOf = (r: Row) => r.linked.length === 0 ? 'Not linked' : r.linked.length === 1 ? 'Single customer' : 'Multiple customers';
const SECS: Sec<SecKey, Row>[] = [
  { key: 'origin', title: 'Consignee Origin', ico: P.copy, val: r => r.same ? 'Same as Customer' : 'Independent', opts: ['Same as Customer', 'Independent'] },
  { key: 'category', title: 'Consignee Category', ico: P.cat, val: r => r.category, seed: CATEGORY_OPTS },
  { key: 'segment', title: 'Consignee Segment', ico: P.grid, multi: true, val: r => r.segs.map(s => s.id) },
  { key: 'flag', title: 'Classification & Flags', ico: P.flag, val: r => r.flag, seed: FLAG_OPTS },
  { key: 'customer', title: 'Linked Customer', ico: P.users, multi: true, val: r => r.linked.map(m => String(m.id)) },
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

/* GET /consignees/filter-options facets (customer = the mapped customers: value is the customer id). */
type FilterOptions = Partial<Record<'type' | 'classification' | 'country' | 'origin' | 'customer', Facet[]>> & { segment?: SegFacet[] };

/* Linked-customer count, State / Region and Compliant Status have no API filter: when set (or a split
   "Consignee Since" pick), the list is read unpaged with the server filters and these are applied here. */
const CLIENT_KEYS: SecKey[] = ['links', 'state', 'compliant', 'since'];
const CLIENT_SECS = SECS.filter(s => CLIENT_KEYS.includes(s.key));
const needsClient = (f: Filt) => ['links', 'state', 'compliant'].some(k => f[k as SecKey].length > 0) || sinceDates(f.since) === null;
const serverParams = (f: Filt): Record<string, string | string[]> => {
  const same = f.origin.length === 1 ? (f.origin[0] === 'Same as Customer' ? 'yes' : 'no') : '';
  const wa = waParam(f.wa);
  return {
    ...(same ? { same_as_customer: same } : {}),
    ...(f.category.length ? { type: f.category } : {}),
    ...(f.segment.length ? { segment_ids: f.segment } : {}),
    ...(f.flag.length ? { classification: f.flag } : {}),
    ...(f.customer.length ? { customer_ids: f.customer } : {}),
    ...(f.country.length ? { country: f.country } : {}),
    ...(wa ? { whatsapp: wa } : {}),
    ...(sinceDates(f.since) ?? {}),
  };
};

/* Flag kind -> kit pill tone. */
type Scope = 'international' | 'domestic';
const SIZE = 10;

export default function SalesConsignee() {
  const toast = useToast();
  const { user } = useAuth();
  const isSuperAdmin = user?.user_type === 'super_admin';
  const perm = user?.permissions?.['sales.consignee'];
  const canView = isSuperAdmin || !!perm?.can_view;
  const canAdd  = isSuperAdmin || !!perm?.can_add;
  const canEdit = isSuperAdmin || !!perm?.can_edit;

  const [scope, setScope] = useState<Scope>('international');
  const [q, setQ] = useState('');
  /* The search the list uses: typed text after a 300 ms pause (cleared at once), back on page 1. */
  const [needle, setNeedle] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(SIZE);
  const [filt, setFilt] = useState<Filt>(EMPTY_FILT);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [listPop, setListPop] = useState<{ row: Row; kind: 'seg' | 'contact' } | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<ConsigneeRow | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [originCounts, setOriginCounts] = useState<Partial<Record<Scope, number>>>({});
  const [loading, setLoading] = useState(true);
  const reqIdRef = useRef(0);
  const [vaultTarget, setVaultTarget] = useState<ConsigneeVaultTarget | null>(null);
  // Consignee whose "Linked Customers" popup is open.
  const [mappedTarget, setMappedTarget] = useState<ConsigneeRow | null>(null);
  /* Drawer options (GET /consignees/filter-options, read when the drawer opens). */
  const [opts, setOpts] = useState<FilterOptions | null>(null);
  const [stateOpts, setStateOpts] = useState<string[]>([]);

  /* Every popup and the filter drawer on this page are kit pieces: they lock the page themselves. */

  useEffect(() => {
    const next = q.trim();
    if (next === needle) return;
    const t = window.setTimeout(() => { setNeedle(next); setPage(1); }, next ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [q, needle]);

  /* The /consignees params for the filters f - shared by the list and its export. 'all' = both tabs. */
  const listParams = useCallback((f: Filt, origin: Scope | 'all' = scope) => (
    { ...(origin !== 'all' ? { origin } : {}), ...(needle ? { q: needle } : {}), ...serverParams(f) }
  ), [scope, needle]);

  /* One page of the list for the filters f (a count only with size 1). */
  const query = useCallback(async (f: Filt, pg: number, size: number, origin: Scope | 'all' = scope) => {
    const params = listParams(f, origin);
    if (!needsClient(f)) {
      const b = (await api.get('/consignees', { params: { ...params, page: pg, per_page: size } })).data ?? {};
      return { rows: (Array.isArray(b.data) ? b.data : []).map(toRow), total: Number(b.count ?? 0), counts: b.origin_counts };
    }
    const b = (await api.get('/consignees', { params })).data ?? {};
    const all = (Array.isArray(b.data) ? b.data : []).map(toRow).filter((r: Row) => passAll(CLIENT_SECS, r, f));
    return { rows: all.slice((pg - 1) * size, pg * size), total: all.length, counts: b.origin_counts };
  }, [listParams, scope]);

  /* Export exactly the list on screen: filters applied in the browser go to the server as the matching rows' ids. */
  const exportParams = async (): Promise<Record<string, unknown>> => needsClient(filt)
    ? { ...listParams(filt), ids: (await query(filt, 1, Number.MAX_SAFE_INTEGER)).rows.map((r: Row) => r.c.db_id).filter(Boolean) }
    : listParams(filt);

  /* Set by Show Results: if the open tab comes back empty and the other tab has matches, open that one. */
  const jumpToMatchesRef = useRef(false);

  const fetchRows = useCallback(() => {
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
      .catch((e: any) => {
        if (reqId !== reqIdRef.current) return;
        toast.error('Failed to load consignees', e?.response?.data?.message ?? 'Please try again.');
        setRows([]); setTotal(0);
      })
      .finally(() => { if (reqId === reqIdRef.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, query, filt, page, pageSize, scope]);
  useEffect(() => { fetchRows(); }, [fetchRows]);

  /* A narrower filter or an unmap can leave the page past the end: go to the last page. */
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
        api.get('/consignees/filter-options').then(r => (r.data?.data ?? {}) as FilterOptions).catch(() => ({} as FilterOptions)),
        loadPartyBundle(),
      ]);
      if (!live) return;
      setStateOpts(statesOf(bundle, o.country));
      setOpts(o);
    })();
    return () => { live = false; };
  }, [drawerOpen]);

  useEffect(() => {
    const warm = () => {
      // Prefetch the form's chunk so Add / Edit Consignee opens straight into the form.
      import('./AddConsigneeModal').catch(() => { });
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
      case 'customer': return (o.customer ?? [])
        .map(c => ({ value: String(c.value), label: c.code ? `${c.label} (${c.code})` : c.label }))
        .sort((a, b) => a.label.localeCompare(b.label));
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
  /* The drawer's "of M": every consignee on both tabs (filter-options counts each side). */
  const scopeTotal = (opts?.origin ?? []).reduce((n, o) => n + Number(o.count || 0), 0)
    || (Number(originCounts.domestic ?? 0) + Number(originCounts.international ?? 0));

  /* The filters cover both tabs, so a switch keeps them (and the search) and starts again on page 1. */
  const switchScope = (s: Scope) => {
    if (s === scope) return;
    setScope(s); setPage(1);
  };

  const openAdd = () => { setEditing(null); setAddOpen(true); };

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
  const openVault = (c: ConsigneeRow) => setVaultTarget({
    id: c.id,
    db_id: c.db_id,
    company: c.company,
    risk: c.risk,
    segment: c.segment,
    country: c.country,
    contact: c.contact,
    contactCity: c.countryDetail,
    customerId: c.customerId,
    // Every mapped customer, for the header's "C-208 +2" badge.
    customers: c.customers,
    /* A mirrored consignee gets a hand-off card, not the vault; the row already has what the card needs. */
    sameAsCustomer: c.same_as_customer,
    mirrorCustomer: c.same_as_customer
      ? ((c.customers ?? []).find((m: any) => Number(m?.id) === Number(c.customer_db_id)) ?? null)
      : null,
  });

  if (!canView) {
    return (
      <MasterPage>
        <MasterHeader icon={sv(P.truck, 17)} title="No access"
          subtitle="You don't have permission to view Consignees. Ask your branch admin to grant View on Sales Matrix → Consignee." />
      </MasterPage>
    );
  }

  const columns: MasterColumn<Row>[] = [
    { key: 'sr', label: 'Sr. No', width: 46, render: (_, i) => <MkSr n={st + i + 1} /> },
    { key: 'code', label: 'Consignee Code', width: 88, render: r => <MkCode code={r.code} date={dmy(r.created)} dateTitle="Consignee created on" /> },
    {
      key: 'name', label: 'Consignee', width: 205, align: 'left', indent: true,
      render: r => (
        <MkEntity icon={sv(P.truck, 15)} title={r.name} maxChars={20}>
          {r.category && <MkPill tone="teal" dot type title={r.category}>{r.category}</MkPill>}
          {(r.state || r.country) && <MkLine teal icon={sv(P.pin, 11)}>{[r.state, r.country].filter(Boolean).join(', ')}</MkLine>}
        </MkEntity>
      ),
    },
    {
      /* Same as Customer (profile copied from a customer) or Independent (own details). */
      key: 'origin', label: 'Consignee Origin', width: 150,
      render: r => (r.same && r.mirror ? (
        <MkStack>
          <MkPill tone="aqua" icon={sv(P.copy, 11)} title={`Profile copied from customer ${r.mirror.name ?? ''} (${r.mirror.code ?? ''})`}>Same as Customer</MkPill>
          <MkTwoLine title={<MkClip text={r.mirror.name || '—'} max={20} />} />
          {(r.mirror.code || r.mirror.type) && (
            <MkRow>
              {r.mirror.code && <MkTag>{r.mirror.code}</MkTag>}
              {r.mirror.type && <MkLine>{r.mirror.type}</MkLine>}
            </MkRow>
          )}
        </MkStack>
      ) : (
        <MkStack>
          <MkPill tone="grey" icon={sv(P.user, 11)} title="Consignee created with its own details">Independent</MkPill>
          <MkTwoLine title="New Consignee Profile" />
          <MkLine>Own details &amp; documents</MkLine>
        </MkStack>
      )),
    },
    {
      key: 'seg', label: 'Consignee Segment', width: 125,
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
      key: 'flag', label: 'Classification & Flags', width: 140,
      render: r => <PartyFlagPill flag={r.flag} />,
    },
    {
      key: 'loc', label: 'Location', width: 210, align: 'left',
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
      key: 'linked', label: 'Linked Customers', width: 105,
      render: r => (
        <MkCount value={r.linked.length} onClick={() => setMappedTarget(r.c)}
          label={r.linked.length ? `${r.linked.length} customer${r.linked.length === 1 ? '' : 's'} linked — click to view` : 'No customers linked'} />
      ),
    },
    {
      key: 'act', label: 'Action', width: 234,
      render: r => (
        <MkActions>
          {canEdit && <MkAction icon={sv(P.edit, 14)} label="Edit Consignee" onClick={() => { setEditing(r.c); setAddOpen(true); }} />}
          <MkAction soft icon={sv(P.link, 14)} label="Link Customer" onClick={() => setMappedTarget(r.c)} />
          <MkAction showLabel icon={sv(P.shield, 13)} label="Evidence Vault" onClick={() => openVault(r.c)} />
        </MkActions>
      ),
    },
  ];

  return (
    <MasterPage>
      <MasterHeader
        icon={sv(P.truck, 17)}
        title="Consignee Management"
        subtitle="Create and manage consignees with delivery addresses, customer linkage, compliance verification, and shipping readiness for dispatch."
        actions={
          <>
            {canAdd && <MasterHeaderButton ghost onClick={() => setImportOpen(true)}>{sv(P.upload, 14, 2.4)}Import Bulk Consignees</MasterHeaderButton>}
            {canView && <PartyExportButton base="/consignees" noun="Consignee" total={total} getParams={exportParams} />}
            {canAdd && <MasterHeaderButton onClick={openAdd}>{sv(P.plus, 13, 2.8)}Add Consignee</MasterHeaderButton>}
          </>
        }
        brief={{
          label: 'Consignee Management',
          subtitle: 'Manage consignee master records, link them to customers, verify delivery addresses and compliance, and set shipping preferences to ensure dispatch and delivery readiness.',
          icon: sv(P.truck, 13, 2.4),
          steps: STEPS.map(x => ({ icon: sv(x.ico, 11, 2.4), title: x.name, desc: x.desc })),
        }}
      />

      <MasterPanel>
        <MasterToolbar
          tabs={(
            <MasterTabs<Scope>
              ariaLabel="Consignee scope"
              value={scope}
              onChange={switchScope}
              tabs={[
                { key: 'international', label: 'International Consignee', icon: sv(P.globe, 15), count: originCounts.international },
                { key: 'domestic', label: 'Domestic Consignee', icon: sv(P.home, 15), count: originCounts.domestic },
              ]}
            />
          )}
        >
          <MasterFilterButton count={nFilt} onClick={() => setDrawerOpen(true)} title="Filter consignees" />
          <MasterSearch
            name="consignee-list-search"
            value={q}
            onChange={setQ}
            placeholder="Search by consignee code, name, linked customer, category, segment, state, country, contact, phone or email..."
            result={`${total} result${total === 1 ? '' : 's'}`}
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            /* As many shimmer rows as the list shows now (a full page at first), so the page height does not jump. */
            <ShimmerTable rows={rows.length ? Math.min(pageSize, rows.length) : pageSize} cols={11} />
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={sv(scope === 'international' ? P.globe : P.home, 30)}
              title={needle || nFilt ? 'No consignees match' : `No ${scope} consignees set up yet`}>
              {needle || nFilt
                ? <>Try another name, code, linked customer, segment, contact or place, or clear the search and filters.</>
                : <>{scope === 'international' ? 'Consignees based outside India' : 'Consignees based in India'} will appear here once they are onboarded.{canAdd && <> Use <b>Add Consignee</b> to create the first one.</>}</>}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={rows} rowKey={(r, i) => r.code + i} empty="No consignees match your search." />
          )}
        </MasterScrollArea>
        {/* Pinned under the rows: only the rows scroll, the pager stays at the bottom of the screen. */}
        <TableFooter unit={total === 1 ? 'consignee' : 'consignees'} total={total} page={page} pageSize={pageSize} onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} loading={loading && rows.length === 0} />
      </MasterPanel>

      <MasterFilterDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Filter Consignees"
        scopeLabel="Domestic + International Consignees"
        total={scopeTotal}
        applied={filt}
        resultCount={total}
        onApply={draft => { jumpToMatchesRef.current = true; setFilt({ ...EMPTY_FILT(), ...draft } as Filt); setPage(1); }}
        countFor={countFor}
        quick={quickFilters}
        groups={filterGroups}
      />

      {/* "+N more" segments / "+N" contacts popup. */}
      {listPop && (
        <PartyInfoPopup
          kind={listPop.kind} who="Consignee" code={listPop.row.code} name={listPop.row.name} domestic={!listPop.row.intl}
          segs={listPop.row.segs} contacts={listPop.row.contacts} onClose={() => setListPop(null)}
        />
      )}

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

      {importOpen && (
        <Suspense fallback={null}>
          <ImportBulkConsignees
            open={importOpen}
            party="consignee"
            onClose={() => setImportOpen(false)}
            initialScope={scope}
            onImported={fetchRows}
          />
        </Suspense>
      )}
    </MasterPage>
  );
}

const STEPS: { name: string; desc: string; ico: ReactNode }[] = [
  { name: 'Consignee Registration', desc: 'Create consignee profiles and receiving-party details.', ico: P.userPlus },
  { name: 'Customer Linkage', desc: 'Link each consignee to its customer and sales orders.', ico: P.link },
  { name: 'Delivery Address Verification', desc: 'Verify delivery locations, ports and contact points.', ico: P.pin },
  { name: 'Compliance & Documentation', desc: 'Verify consignee KYC, licences and import documents.', ico: P.shieldChk },
  { name: 'Shipping Readiness', desc: 'Approve consignees for dispatch and delivery.', ico: P.checkCircle },
];
