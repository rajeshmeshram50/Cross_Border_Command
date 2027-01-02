import { Fragment, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import api from '../../../api';
import { VaultStatCard } from '../../../components/evidence-vault/VaultStatCard';
import { Shimmer } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import {
  MasterHeader, MasterHeaderButton, MasterIcon, MasterListEmpty, MasterPage, MasterPanel, MasterPersonLine, MasterScrollArea, MasterSearch,
  MasterTable, MasterToolbar, MasterToolbarTitle, MkBadge, MkClip, MkCode, MkCodeChip, MkDash, MkEntity, MkLine, MkPill, MkPlace, MkRow, MkSr, MkStack,
  MkSubLine, MkSubLines, MkTag, TableFooter, type MasterColumn, type MkTone,
} from '../../../components/master-kit';
import { formatDmy } from '../../../utils/formatDmy';
import { LeadTableSkeleton, LEAD_SOURCE_ICON, LEAD_TYPE_ICON, LINE, SEARCH_ICON, countryName, initialsOf, keyOf, leadTypeLabel } from './leadMeta';
import './salesOpportunities.css';

type ServerLead = {
  id: number;
  opp_code: string;
  platform: string | null;
  query_type: string | null;
  query_time: string | null;
  created_at: string;
  sender_name: string | null;
  sender_mobile: string | null;
  sender_email: string | null;
  sender_company: string | null;
  sender_city: string | null;
  sender_country_iso: string | null;
  sender_country_name: string | null;
  effective_country_iso?: string | null;
  query_product_name: string | null;
  qualified: boolean;
  disqualified: boolean;
  lead_stage_id: number | null;
  won_at: string | null;
  shipment_id: string | null;
  pi_number: string | null;
  customer_removed?: boolean;
  salesperson?: { id: number; name: string } | null;
  customer?: { company_name: string | null; customer_code?: string | null; primary_address?: { city?: string | null } | null } | null;
  consignee?: { id: number; company_name: string | null } | null;
};
type State = 'done' | 'progress' | 'stopped';
type Lead = {
  id: number;
  oppId: string;
  date: string;
  type: string;
  source: string;
  customer: string;
  customerCode: string;
  place: string;
  consignee: string;
  consigneeId: number | null;
  iso: string;
  country: string;
  pi: string;
  shipment: string;
  qualified: boolean;
  stage: number;
  state: State;
  search: string;
};
type Profile = {
  salesperson_id: number;
  salesperson_name: string;
  salesperson_code: string;
  department: string | null;
  designation: string | null;
  primary_role: string | null;
  reporting_manager: string | null;
};
type ConsigneeInfo = { code: string; place: string };
type Kpi = ComponentProps<typeof VaultStatCard>;

const FETCH_SIZE = 200;
const STAGES = ['Inquiry Received', 'Lead Acknowledgement', 'Product Sourcing', 'Price Shared', 'Quotation to PI Conversion', 'Victory Stage'];
const STATE: Record<State, { label: string; tone: MkTone; ring: [string, string] }> = {
  done: { label: 'Completed', tone: 'green', ring: ['#34d399', '#059669'] },
  progress: { label: 'In Progress', tone: 'amber', ring: ['#22d3ee', '#0891b2'] },
  stopped: { label: 'Disqualified', tone: 'red', ring: ['#fb7185', '#e11d48'] },
};

const I = MasterIcon;
const icon = (shape: ReactNode, size = 16) => <svg {...LINE} width={size} height={size}>{shape}</svg>;
const ASSIGNED = <><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></>;
const BARS_ICON = icon(<><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></>, 13);
const DOC_ICON = icon(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></>, 18);
const PI_ICON = icon(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>);
const TRUCK_ICON = icon(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>);
const HOUSE_ICON = icon(<><path d="M3 9l9-6 9 6v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" /><polyline points="9 22 9 12 15 12 15 22" /></>, 15);
const CASE_ICON = icon(<><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></>, 11);


const share = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.round((100 * part) / whole)) : 0);

const toLead = (r: ServerLead): Lead => {
  const type = leadTypeLabel(r.query_type);
  const c = type === 'Manual' ? r.customer : null;
  const iso = (c && r.effective_country_iso) || r.sender_country_iso || '';
  const country = countryName(iso) || r.sender_country_name || '';
  const stage = r.won_at ? 6 : Math.min(6, Math.max(1, Number(r.lead_stage_id) || 1));
  const state: State = r.disqualified ? 'stopped' : r.won_at ? 'done' : 'progress';
  const lead = {
    id: r.id,
    oppId: r.opp_code,
    date: formatDmy(r.query_time ?? r.created_at),
    type,
    source: r.platform ?? '',
    customer: r.customer_removed ? '' : c?.company_name || r.sender_name || '',
    customerCode: c?.customer_code ?? '',
    place: [c?.primary_address?.city || r.sender_city, country].filter(Boolean).join(', '),
    consignee: r.consignee?.company_name ?? '',
    consigneeId: r.consignee?.id ?? null,
    iso,
    country,
    pi: r.pi_number ?? '',
    shipment: r.shipment_id ?? '',
    qualified: r.qualified && !r.disqualified,
    stage,
    state,
  };
  return {
    ...lead,
    search: [
      lead.oppId, lead.date, lead.type, lead.source, lead.customer, lead.customerCode, lead.place, lead.consignee, iso, country, lead.pi, lead.shipment,
      `stage ${stage} of 6`, STAGES[stage - 1], STATE[state].label, lead.qualified ? 'qualified' : '', r.sender_name, r.sender_company, r.sender_mobile, r.sender_email, r.query_product_name,
    ].filter(Boolean).join(' ').toLowerCase(),
  };
};

const fetchLeads = async (salespersonId: string, isLive: () => boolean) => {
  const rows: ServerLead[] = [];
  for (let page = 1, last = 1; page <= last && isLive(); page++) {
    const { data } = await api.get<{ data?: ServerLead[]; pagination?: { last_page: number } }>('/sales/leads', {
      params: { status: 'all', salesperson_id: salespersonId, page, per_page: FETCH_SIZE, with_counts: 0 },
    });
    rows.push(...(data.data ?? []));
    last = data.pagination?.last_page ?? 1;
  }
  return rows.map(toLead);
};

const fetchConsignees = async (ids: number[], isLive: () => boolean) => {
  const map = new Map<number, ConsigneeInfo>();
  for (let from = 0; from < ids.length && isLive(); from += FETCH_SIZE) {
    const { data } = await api.get<{ data?: { id: string; db_id: number; city?: string | null; country?: string | null }[] }>('/consignees', {
      params: { ids: ids.slice(from, from + FETCH_SIZE).join(','), page: 1, per_page: FETCH_SIZE },
    });
    for (const c of data.data ?? []) map.set(Number(c.db_id), { code: c.id, place: [c.city, c.country].filter(Boolean).join(', ') });
  }
  return map;
};

const stageCell = (l: Lead) => {
  const { label, tone, ring } = STATE[l.state];
  return (
    <div className="so-sld-stage-box" title={`Stage ${l.stage} of 6 · ${STAGES[l.stage - 1]} · ${label}`}>
      <span className="so-sld-stage-ring">
        <svg width="40" height="40" viewBox="0 0 40 40" fill="none" strokeWidth="4" aria-hidden="true">
          <defs><linearGradient id={`so-ring-${l.id}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={ring[0]} /><stop offset="1" stopColor={ring[1]} /></linearGradient></defs>
          <circle cx="20" cy="20" r="15" stroke="var(--mk-line-soft)" />
          <circle cx="20" cy="20" r="15" pathLength="6" stroke={`url(#so-ring-${l.id})`} strokeLinecap="round" strokeDasharray={`${l.stage} 6`} transform="rotate(-90 20 20)" />
        </svg>
        <b className="so-sld-stage-no">{String(l.stage).padStart(2, '0')}</b>
      </span>
      <span className="so-sld-stage-text">
        <small className="so-sld-stage-small">Stage {l.stage} of 6</small>
        <b className="so-sld-stage-name">{STAGES[l.stage - 1]}</b>
        <MkPill tone={tone} dot>{label}</MkPill>
      </span>
    </div>
  );
};

const partyCell = (tile: ReactNode, name: string, code: string, detail: string, detailIcon: ReactNode) => (
  <MkEntity icon={tile} title={name} fit>
    {(code || detail) && (
      <MkSubLines>
        {[
          <Fragment key="meta">
            {code && <MkLine><MkCodeChip>{code}</MkCodeChip></MkLine>}
            {detail && <MkSubLine icon={detailIcon} title={detail}>{detail}</MkSubLine>}
          </Fragment>,
        ]}
      </MkSubLines>
    )}
  </MkEntity>
);

const reference = (name: string, code: string | undefined, role: string, roleIcon: ReactNode, profile?: Profile) => (
  <MasterPersonLine avatar={initialsOf(name)}
    name={<MkRow><MkClip text={name} max={22} />{code && <MkTag>{code}</MkTag>}<MkPill tone="cyan" icon={roleIcon}>{role}</MkPill></MkRow>}
    sub={[profile?.designation || profile?.primary_role, profile?.department].filter(Boolean).join(' · ') || undefined} />
);

export default function SalesLeadsDetails() {
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const spId = params.get('sp') ?? '';

  const [leads, setLeads] = useState<Lead[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [consignees, setConsignees] = useState<Map<number, ConsigneeInfo>>(new Map());
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    let live = true;
    setLeads([]);
    setFailed(false);
    setSearch('');
    setPage(1);
    setLoading(!!spId);
    if (!spId) return;
    fetchLeads(spId, () => live)
      .then(rows => { if (live) setLeads(rows); })
      .catch(e => {
        if (!live) return;
        setFailed(true);
        toast.error('Load failed', e?.response?.data?.message ?? 'Could not load leads');
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [spId, toast]);

  useEffect(() => {
    let live = true;
    api.get<{ data?: Profile[] }>('/sales/leads/salesperson-summary')
      .then(({ data }) => { if (live) setProfiles(data.data ?? []); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const ids = [...new Set(leads.flatMap(l => l.consigneeId ?? []))];
    if (!ids.length) return;
    let live = true;
    fetchConsignees(ids, () => live).then(map => { if (live) setConsignees(map); }).catch(() => {});
    return () => { live = false; };
  }, [leads]);

  const person = profiles.find(p => String(p.salesperson_id) === spId);
  const name = person?.salesperson_name || params.get('sp_name') || 'Sales Person';
  const code = person?.salesperson_code || params.get('sp_emp') || '';
  const manager = person?.reporting_manager || params.get('sp_mgr') || '';
  const managerMatches = manager ? profiles.filter(p => keyOf(p.salesperson_name) === keyOf(manager)) : [];
  const managerProfile = managerMatches.length === 1 ? managerMatches[0] : undefined;
  const role = person?.designation || person?.primary_role || '';
  const firstName = name.split(' ')[0];

  const found = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return leads;
    const owner = `${name} ${code} ${role}`.toLowerCase();
    return leads.filter(l => {
      const c = l.consigneeId ? consignees.get(l.consigneeId) : undefined;
      return l.search.includes(q) || owner.includes(q) || (!!c && `${c.code} ${c.place}`.toLowerCase().includes(q));
    });
  }, [leads, consignees, search, name, code, role]);
  const pages = Math.max(1, Math.ceil(found.length / pageSize));
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize;

  const kpis = useMemo<Kpi[]>(() => {
    const total = leads.length;
    const count = (test: (l: Lead) => boolean) => leads.filter(test).length;
    const stopped = count(l => l.state === 'stopped');
    const progress = count(l => l.state === 'progress');
    const qualified = count(l => l.qualified);
    const movedAhead = count(l => l.qualified && !!l.pi);
    const issued = count(l => !!l.pi);
    const confirmed = count(l => !!l.pi && (!!l.shipment || l.state === 'done'));
    const shipped = count(l => !!l.shipment);
    const issuedShipped = count(l => !!l.pi && !!l.shipment);
    return [
      {
        tone: 'sky', icon: I.target(16, 2.2), label: 'Total Assigned Leads', value: total, total, caption: `Assigned to ${firstName}`,
        split: { done: total - stopped, doneLabel: 'active', open: stopped, openLabel: 'disqualified', plain: !stopped },
      },
      { tone: 'teal', icon: I.clock(16, 2.2), label: 'In Progress', value: progress, total, status: { text: progress ? 'Follow-up due' : 'None pending' } },
      {
        tone: 'green', icon: I.checkCircle(16, 2.2), label: 'Qualified Leads', value: qualified, total,
        split: { done: qualified - movedAhead, doneLabel: 'qualified', open: movedAhead, openLabel: 'moved ahead', plain: true },
      },
      {
        tone: 'violet', icon: PI_ICON, label: 'PI Issued', value: issued, total: qualified, pct: share(issued, qualified), caption: `${issued} of ${qualified} qualified`,
        split: { done: issued - confirmed, doneLabel: 'awaiting order', open: confirmed, openLabel: 'order confirmed', plain: true },
      },
      {
        tone: 'amber', icon: TRUCK_ICON, label: 'Shipments Created', value: shipped, total: issued, pct: share(issuedShipped, issued), caption: `${issuedShipped} of ${issued} PIs shipped`,
        split: { done: `${share(shipped, total)}%`, doneLabel: 'conversion', open: issued - issuedShipped, openLabel: 'yet to ship', plain: true },
      },
      { tone: 'rose', icon: I.xCircle(16, 2.2), label: 'Disqualified', value: stopped, total, status: { text: stopped ? 'Review reasons' : 'None', bad: stopped > 0 } },
    ];
  }, [leads, firstName]);

  const doc = (v: string) => (v ? <span className="so-sld-doc"><MkCode code={v} /></span> : <MkDash />);
  const columns: MasterColumn<Lead>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'id', label: 'Opportunity ID', width: 127, render: l => <MkCode code={l.oppId} date={l.date} /> },
    {
      key: 'type', label: 'Lead Type & Source', width: 165,
      render: l => (
        <MkStack>
          <MkPill tone="cyan" icon={LEAD_TYPE_ICON[l.type] ?? I.tag(11)} title={l.type}><span>{l.type}</span></MkPill>
          {l.source && <MkLine strong icon={LEAD_SOURCE_ICON[l.source.trim().toLowerCase()] ?? I.globe(12)}><MkClip text={l.source} max={16} /></MkLine>}
        </MkStack>
      ),
    },
    { key: 'owner', label: 'Assigned To', width: 239, align: 'left', render: () => partyCell(icon(ASSIGNED, 15), name, code, role, CASE_ICON) },
    { key: 'customer', label: 'Customer', width: 203, align: 'left', render: l => (l.customer ? partyCell(I.user(15, 2.2), l.customer, l.customerCode, l.place, I.mapPin(11)) : <MkDash />) },
    { key: 'consignee', label: 'Consignee', width: 313, align: 'left', render: l => {
      const c = l.consigneeId ? consignees.get(l.consigneeId) : undefined;
      return l.consignee ? partyCell(HOUSE_ICON, l.consignee, c?.code ?? '', c?.place ?? '', I.mapPin(11)) : <MkDash />;
    } },
    {
      key: 'country', label: 'Country', width: 186, align: 'left',
      render: l => (l.country ? <MkPlace icon={I.globe(15, 2.2)} title={l.country} maxChars={40} extra={l.iso && l.iso !== l.country ? <MkBadge title={l.country}>{l.iso}</MkBadge> : undefined} /> : <MkDash />),
    },
    { key: 'pi', label: 'PI Number', width: 176, render: l => doc(l.pi) },
    { key: 'shipment', label: 'Shipment ID', width: 218, render: l => doc(l.shipment) },
    { key: 'stage', label: 'Current Stage', width: 199, render: stageCell },
  ];

  return (
    <MasterPage className="so-page">
      <MasterHeader icon={I.users(17, 2.2)} title="Employee wise Lead Details" subtitle="Leads assigned to this salesperson and their progress to PI and shipment."
        actions={
          <div className="so-sld-actions">
            <div className="so-sld-refs">
              {reference(name, code, 'Employee', I.user(10, 2.4), person)}
              {manager && <><span className="so-sld-ref-line" />{reference(manager, managerProfile?.salesperson_code, 'Reporting Manager', icon(ASSIGNED, 10), managerProfile)}</>}
            </div>
            <MasterHeaderButton onClick={() => navigate('/sales/lead-distribution')}>{I.chevronLeft(13, 2.6)}Back to Lead Distribution</MasterHeaderButton>
          </div>
        }
        brief={{
          icon: BARS_ICON,
          label: name,
          title: 'Distributed Leads Overview',
          subtitle: `How the leads assigned to ${firstName} are progressing from enquiry to PI and shipment.`,
          defaultOpen: true,
          body: failed ? undefined : kpis.map(k => (loading ? <Shimmer key={k.label} height={168} radius={20} /> : <VaultStatCard gradient key={k.label} {...k} />)),
        }}
      />

      <MasterPanel>
        <MasterToolbar tabs={<MasterToolbarTitle icon={DOC_ICON} title="Lead Details" sub={`Every lead assigned to ${name} with customer, consignee, PI and shipment status`} count={loading ? null : found.length} />}>
          <MasterSearch name="employee-leads-search" value={search} onSearch={v => { setSearch(v); setPage(1); }} placeholder="Search by lead ID, customer, consignee, country, PI, shipment or status..." />
        </MasterToolbar>
        <MasterScrollArea followHeader>
          {loading ? (
            <LeadTableSkeleton rows={pageSize} columns={columns} />
          ) : found.length === 0 ? (
            <MasterListEmpty icon={failed ? I.warning(30) : search ? SEARCH_ICON : I.target(30)} title={failed ? 'Leads could not be loaded' : search ? 'No leads match your search' : 'No leads yet'}>
              {failed ? 'Refresh the page to try again.' : search ? 'Try a different lead ID, customer, consignee or status.' : `Leads appear here once they are assigned to ${name}.`}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={found.slice(start, start + pageSize)} rowKey={l => l.id} empty="No leads" />
          )}
        </MasterScrollArea>
        <TableFooter unit={found.length === 1 ? 'lead' : 'leads'} total={found.length} page={current} pageSize={pageSize} pageSizeOptions={[10, 25, 50]}
          onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} loading={loading} />
      </MasterPanel>
    </MasterPage>
  );
}
