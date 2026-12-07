import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSegmentStatusByName } from '../../../../components/ui/SegmentBadge';
import './SalesConsignee.css';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { type ConsigneeRow } from './AddConsigneeModal';
import { type ConsigneeVaultTarget } from './ConsigneeEvidenceVaultModal';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import api from '../../../../api';
import { isDomesticParty } from '../partyOrigin';
import {
  P, sv, WA_GLYPH, OPT_DOT, FLAG_ICON, flagKind, compliantOf, riskOf, isHighReg, dmy, dummyCreated, parseDate,
  sinceBucket, SINCE_OPTS, CATEGORY_OPTS, FLAG_OPTS, passAll, filtCount, PartyInfoPopup, contactsOf, type PartyContact, type Sec, type FlagKind,
} from '../PartyListKit';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch,
  MasterPanel, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterPager, MasterFilterDrawer,
  MkSr, MkCode, MkTag, MkStack, MkId, MkRow, MkTwoLine, MkPill, MkBadge, MkEntity, MkPlace, MkPerson, MkClip, MkLoc, MkDash, MkLine, MkLineSep, MkCount, MkActions, MkAction,
  type MasterColumn, type MasterFilterValue, type MkTone,
} from '../../../../components/master-kit';

// The two heavy consignee modals are code-split — their chunks download only
// when first opened, not on the list's first paint.
const AddConsigneeModal = lazyPage(() => import('./AddConsigneeModal'));
const ConsigneeEvidenceVaultModal = lazyPage(() => import('./ConsigneeEvidenceVaultModal'));
const ConsigneeCustomersModal = lazyPage(() => import('./ConsigneeCustomersModal'));
import { readCustomerMasterBundle, writeCustomerMasterBundle } from '../customer/customerBundleCache';
import { lazyPage } from '../../../../utils/lazyPage';

/* ══ Consignee list — Kryptone_V2 prototype (consigneeListView) on the Master Kit, same build as the
   Customer list: header + brief, International / Domestic tabs, Filters drawer + search, an 11-column
   table, the kit pager and empty card. Data comes from GET /consignees as it is today (no backend changes). */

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

/* Flag kind -> kit pill tone (Figma sl-flag colours), same as the Customer list. */
const FLAG_TONE: Record<FlagKind, MkTone> = { gold: 'gold', star: 'teal', highrisk: 'amber', blacklisted: 'crimson' };
type Scope = 'international' | 'domestic';
const SIZE = 10;

export default function SalesConsignee() {
  /* Start the regulatory-badge lookup with the page, not with the rows (QA #14). */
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
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(SIZE);
  const [filt, setFilt] = useState<Filt>(EMPTY_FILT);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [listPop, setListPop] = useState<{ row: Row; kind: 'seg' | 'contact' } | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<ConsigneeRow | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [vaultTarget, setVaultTarget] = useState<ConsigneeVaultTarget | null>(null);
  // Consignee whose "Linked Customers" popup is open.
  const [mappedTarget, setMappedTarget] = useState<ConsigneeRow | null>(null);

  /* Every popup and the filter drawer on this page are kit pieces: they lock the page themselves. */

  const fetchRows = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    try {
      const r = await api.get('/consignees');
      const data: any[] = Array.isArray(r.data?.data) ? r.data.data : [];
      setRows(data.map((d: any) => {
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
        return toRow(d, c);
      }));
    } catch (e: any) {
      toast.error('Failed to load consignees', e?.response?.data?.message ?? 'Please try again.');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [canView]);

  useEffect(() => { fetchRows(); }, [fetchRows]);
  useEffect(() => {
    const warm = () => {
      // Fetch the form's code ahead of the first click (as the Customer list does), so Add / Edit
      // Consignee opens straight into the form instead of waiting for its download.
      import('./AddConsigneeModal').catch(() => { });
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
    /* Every word must match somewhere in the row, in any order (same as the Customer list). */
    const words = needle.split(/\s+/).filter(Boolean);
    return src.filter(r => {
      const hay = [r.code, r.name, r.category, r.flag, r.compliant, r.state, r.country, r.iso, r.zip, r.contact, r.phone, r.email,
        ...r.segs.flatMap(sg => [sg.name, sg.code]), ...r.linked.map(m => `${m.name ?? ''} ${m.code ?? ''}`)].join(' ').toLowerCase();
      return words.every(w => hay.includes(w));
    });
  }, [base, filt, needle]);
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const cur = Math.min(page, pages);
  const st = (cur - 1) * pageSize;
  const pageRows = list.slice(st, st + pageSize);
  useEffect(() => { setPage(1); }, [scope, needle, filt]);

  /* Filter drawer: same build as the Customer list (no option counts; segment rows show code + regulatory). */
  const optsOf = (sec: Sec<SecKey, Row>): string[] => {
    if (sec.opts) return sec.opts;
    const set = new Set<string>(sec.seed ?? []);
    (sec.multi ? rows : base).forEach(r => { const v = sec.val(r); (Array.isArray(v) ? v : [v]).forEach(x => { if (x) set.add(x); }); });
    const seed = sec.seed ?? [];
    return [...seed, ...Array.from(set).filter(x => !seed.includes(x)).sort((a, b) => a.localeCompare(b))];
  };
  const segInfo = useMemo(() => {
    const m = new Map<string, { code?: string; reg?: 'hi' | 'lo' }>();
    rows.forEach(r => r.segs.forEach(sg => { if (!m.has(sg.name)) m.set(sg.name, { code: sg.code || undefined, reg: sg.reg ?? undefined }); }));
    return m;
  }, [rows]);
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

  /* Tab switch: a short shimmer like the Customer / Supplier list's swap shimmer. */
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

  const openAdd = () => { setEditing(null); setAddOpen(true); };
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
    /* A mirrored consignee gets a hand-off card, not the vault. This row
       already knows both facts the card needs, so passing them saves the vault
       fetch whose whole result the card would throw away. */
    sameAsCustomer: c.same_as_customer,
    mirrorCustomer: c.same_as_customer
      ? ((c.customers ?? []).find((m: any) => Number(m?.id) === Number(c.customer_db_id)) ?? null)
      : null,
  });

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

  const columns: MasterColumn<Row>[] = [
    { key: 'sr', label: 'Sr. No', width: 46, render: (_, i) => <MkSr n={st + i + 1} /> },
    { key: 'code', label: 'Consignee Code', width: 88, render: r => <MkCode code={r.code} date={dmy(r.created ?? dummyCreated(r.code))} dateTitle="Consignee created on" /> },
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
      /* Same as Customer (profile copied from a customer) or Independent (own details) — Figma origin cell. */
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
      render: r => {
        const fk = r.flag ? flagKind(r.flag) : null;
        return fk ? <MkPill tone={FLAG_TONE[fk]} icon={sv(FLAG_ICON[fk], 11)} title={r.flag}>{r.flag}</MkPill> : <MkDash />;
      },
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
            {r.email && <MkLine icon={sv(P.mail, 11)}><a href={`mailto:${r.email}`}><MkClip text={r.email} max={20} /></a></MkLine>}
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
        actions={canAdd ? <MasterHeaderButton onClick={openAdd}>{sv(P.plus, 13, 2.8)}Add Consignee</MasterHeaderButton> : undefined}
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
                { key: 'international', label: 'International Consignee', icon: sv(P.globe, 15), count: inScope.international.length },
                { key: 'domestic', label: 'Domestic Consignee', icon: sv(P.home, 15), count: inScope.domestic.length },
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
            result={`${list.length} result${list.length === 1 ? '' : 's'}`}
          />
        </MasterToolbar>

        {loading && rows.length === 0 ? (
          <ShimmerTable rows={pageSize} cols={11} />
        ) : swapping ? (
          <ShimmerTable rows={Math.max(1, Math.min(pageSize, list.length))} cols={11} />
        ) : pageRows.length === 0 ? (
          <MasterListEmpty icon={sv(scope === 'international' ? P.globe : P.home, 30)}
            title={needle || nFilt ? 'No consignees match' : `No ${scope} consignees set up yet`}>
            {needle || nFilt
              ? <>Try another name, code, linked customer, segment, contact or place, or clear the search and filters.</>
              : <>{scope === 'international' ? 'Consignees based outside India' : 'Consignees based in India'} will appear here once they are onboarded.{canAdd && <> Use <MasterListEmptyAction onClick={openAdd}>Add Consignee</MasterListEmptyAction> to create the first one.</>}</>}
          </MasterListEmpty>
        ) : (
          <MasterTable columns={columns} rows={pageRows} rowKey={(r, i) => r.code + i} empty="No consignees match your search." />
        )}

        <MasterPager total={list.length} page={cur} pageSize={pageSize} onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} loading={loading && rows.length === 0} />
      </MasterPanel>

      <MasterFilterDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Filter Consignees"
        scopeLabel={scope === 'international' ? 'International Consignees' : 'Domestic Consignees'}
        total={base.length}
        applied={filt}
        resultCount={list.length}
        onApply={draft => setFilt({ ...EMPTY_FILT(), ...draft } as Filt)}
        countFor={countFor}
        quick={quickFilters}
        groups={filterGroups}
      />

      {/* "+N more" segments / "+N" contacts — the kit popup, same as the Customer list. */}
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

      {/* Linked Customers — same pop-up as the Customer list's Map Consignee. */}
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
