import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import api from '../../../api';
import { useNavigate } from 'react-router-dom';
import { VaultStatCard } from '../../../components/evidence-vault/VaultStatCard';
import { Shimmer } from '../../../components/ui/Shimmer';
import { LeadTableSkeleton, LINE, SEARCH_ICON, initialsOf, keyOf } from './leadMeta';
import { useToast } from '../../../contexts/ToastContext';
import {
  MasterHeader, MasterHeaderButton, MasterIcon, MasterListEmpty, MasterPage, MasterPanel, MasterScrollArea, MasterSearch,
  MasterTable, MasterToolbar, MasterToolbarTitle, MkAction, MkActions, MkCount, MkDash, MkEntity, MkPill, MkSr, MkSubLine, MkSubLines, MkTag,
  TableFooter, type MasterColumn,
} from '../../../components/master-kit';
import './salesOpportunities.css';

type Row = {
  salesperson_id: number;
  salesperson_name: string;
  salesperson_code: string;
  department: string | null;
  designation: string | null;
  primary_role: string | null;
  ancillary_role: string | null;
  reporting_manager: string | null;
  total_assigned_leads: number;
  is_active?: boolean;
};
type Summary = { total_sales_persons: number; total_leads: number; assigned_leads: number; unassigned_leads: number };
type Person = {
  name: string;
  code?: string;
  role?: string | null;
  ancillary?: string | null;
  designation?: string | null;
  department?: string | null;
  active?: boolean;
};
type Kpi = ComponentProps<typeof VaultStatCard>;

const I = MasterIcon;
const icon = (body: ReactNode, size = 17) => <svg {...LINE} width={size} height={size}>{body}</svg>;
const SHARE_ICON = icon(<><circle cx="12" cy="5" r="3" /><circle cx="5" cy="19" r="3" /><circle cx="19" cy="19" r="3" /><line x1="12" y1="8" x2="6.5" y2="16.5" /><line x1="12" y1="8" x2="17.5" y2="16.5" /></>);
const ASSIGNED_ICON = icon(<><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></>);
const UNASSIGNED_ICON = icon(<><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 9-5.2" /><line x1="17" y1="15" x2="22" y2="20" /><line x1="22" y1="15" x2="17" y2="20" /></>);
const BARS_ICON = icon(<><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></>);
const TREND_ICON = icon(<><polyline points="23 6 13.5 15.5 8.5 10.5 1 18" /><polyline points="17 6 23 6 23 12" /></>);
const CASE_ICON = icon(<><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></>, 11);
const OFFICE_ICON = icon(<><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01" /></>, 11);


const LEADER = /\b(lead|leader|head|hod|chief|director|ceo|(?<!account )manager)\b/i;
const LEADER_LEVEL = /\b(leader|head|hod|director|ceo)\b/i;
const isLeader = (p: Person) => LEADER.test(p.role ?? '') || LEADER_LEVEL.test(p.designation ?? '');
const share = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) : 0);
const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function personCell(p: Person) {
  return (
    <div className="so-asd-person">
      <MkEntity size="lg" icon={initialsOf(p.name)} title={p.name} fit
        extra={
          <>
            {p.code && <MkTag>{p.code}</MkTag>}
            {p.role && <MkPill tone="cyan" icon={isLeader(p) ? I.star(11, 2.3) : I.user(11, 2.3)} title={p.ancillary ? `Ancillary role: ${p.ancillary}` : undefined}>{p.role}</MkPill>}
            {p.active === false && <MkPill tone="red" title="This user is deactivated. Reassign their leads.">Inactive</MkPill>}
          </>
        }>
        {(p.designation || p.department) && (
          <MkSubLines>
            {[
              p.designation && <MkSubLine key="designation" icon={CASE_ICON} title={p.designation}>{p.designation}</MkSubLine>,
              p.department && <MkSubLine key="department" icon={OFFICE_ICON} title={p.department}>{p.department}</MkSubLine>,
            ]}
          </MkSubLines>
        )}
      </MkEntity>
      {p.active !== undefined && <i className={`so-asd-online ${p.active ? 'so-asd-online-on' : 'so-asd-online-off'}`} />}
    </div>
  );
}

const toPerson = (r: Row): Person => ({
  name: r.salesperson_name, code: r.salesperson_code, role: r.primary_role, ancillary: r.ancillary_role,
  designation: r.designation, department: r.department, active: r.is_active !== false,
});

export default function LeadDistribution() {
  const toast = useToast();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>([]);
  const [summary, setSummary] = useState<Summary>({ total_sales_persons: 0, total_leads: 0, assigned_leads: 0, unassigned_leads: 0 });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    let live = true;
    api.get<{ summary?: Summary; data?: Row[] }>('/sales/leads/salesperson-summary')
      .then(({ data }) => {
        if (!live) return;
        setRows(data.data ?? []);
        if (data.summary) setSummary(data.summary);
      })
      .catch(() => {
        if (!live) return;
        setFailed(true);
        toast.error('Load failed', 'Could not load the lead distribution');
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [toast]);

  const managers = useMemo(() => {
    const byName = new Map<string, Row | null>();
    for (const r of rows) {
      const key = keyOf(r.salesperson_name);
      byName.set(key, byName.has(key) ? null : r);
    }
    const map = new Map<string, Person>();
    for (const r of rows) {
      const name = r.reporting_manager;
      if (!name || map.has(name)) continue;
      const match = byName.get(keyOf(name));
      map.set(name, match ? toPerson(match) : { name });
    }
    return map;
  }, [rows]);

  const found = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r => {
      const m = r.reporting_manager ? managers.get(r.reporting_manager) : undefined;
      return [r.salesperson_name, r.salesperson_code, r.primary_role, r.ancillary_role, r.designation, r.department, r.is_active === false && 'inactive', plural(r.total_assigned_leads, 'lead'),
        m?.name, m?.code, m?.role, m?.ancillary, m?.designation, m?.department, m?.active === false && 'inactive']
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [rows, managers, search]);

  const pages = Math.max(1, Math.ceil(found.length / pageSize));
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize;
  const pageRows = found.slice(start, start + pageSize);

  const kpis = useMemo<Kpi[]>(() => {
    const { total_leads: total, assigned_leads: assigned, unassigned_leads: unassigned } = summary;
    const people = rows.length;
    const active = rows.filter(r => r.is_active !== false).length;
    const loads = rows.map(r => r.total_assigned_leads);
    const highest = people ? Math.max(...loads) : 0;
    const lowest = people ? Math.min(...loads) : 0;
    const top = highest > 0 ? rows.find(r => r.total_assigned_leads === highest) : undefined;
    const average = people ? loads.reduce((sum, n) => sum + n, 0) / people : 0;
    const managerCount = new Set(rows.flatMap(r => (r.reporting_manager ? [keyOf(r.reporting_manager)] : []))).size;
    return [
      {
        tone: 'sky', icon: I.users(16, 2.2), label: 'Total Sales Persons', value: people, total: people, pct: share(active, people), caption: `${active} of ${people} active`,
        split: { done: active, doneLabel: 'active', open: managerCount, openLabel: managerCount === 1 ? 'manager' : 'managers', plain: true },
      },
      {
        tone: 'teal', icon: I.target(16, 2.2), label: 'Total Leads', value: total, total, caption: 'From all sources',
        split: { done: assigned, doneLabel: 'assigned', open: unassigned, openLabel: 'unassigned', plain: !unassigned },
      },
      {
        tone: 'green', icon: ASSIGNED_ICON, label: 'Assigned Leads', value: assigned, total,
        status: { text: !total ? 'No leads yet' : assigned >= unassigned ? 'On track' : 'Behind', bad: assigned < unassigned },
      },
      {
        tone: 'rose', icon: UNASSIGNED_ICON, label: 'Unassigned Leads', value: unassigned, total,
        status: { text: unassigned > 0 ? 'Action needed' : 'None pending', bad: unassigned > 0 },
      },
      {
        tone: 'violet', icon: BARS_ICON, label: 'Avg Leads / Person', value: Math.round(average * 10) / 10, total: highest, caption: `Across ${plural(people, 'salesperson')}`,
        split: { done: lowest, doneLabel: 'lowest', open: highest, openLabel: 'highest', plain: true },
      },
      {
        tone: 'amber', icon: TREND_ICON, label: 'Highest Load', value: highest, total, caption: top ? `${top.salesperson_name} · ${top.salesperson_code}` : 'No leads assigned yet',
        split: { done: `${share(highest, total)}%`, doneLabel: 'of all leads', open: top?.department || '—', openLabel: 'department', plain: true },
      },
    ];
  }, [rows, summary]);

  const viewLeads = (r: Row) => navigate(`/sales/leads-details?${new URLSearchParams({
    sp: String(r.salesperson_id),
    sp_name: r.salesperson_name ?? '',
    sp_emp: r.salesperson_code ?? '',
    sp_mgr: r.reporting_manager ?? '',
  })}`);

  const columns: MasterColumn<Row>[] = [
    { key: 'sr', label: 'Sr. No', width: 90, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'person', label: 'Sales Person', width: 430, grow: true, align: 'left', render: r => personCell(toPerson(r)) },
    {
      key: 'manager', label: 'Reporting Manager', width: 430, grow: true, align: 'left',
      render: r => (r.reporting_manager ? personCell(managers.get(r.reporting_manager) ?? { name: r.reporting_manager }) : <MkDash />),
    },
    { key: 'leads', label: 'Total Assigned Leads', width: 240, render: r => <MkCount value={r.total_assigned_leads} label={plural(r.total_assigned_leads, 'lead')} /> },
    { key: 'action', label: 'Action', width: 160, render: r => <MkActions><MkAction soft icon={I.eye(15, 2.1)} label="View Leads" onClick={() => viewLeads(r)} /></MkActions> },
  ];

  return (
    <MasterPage className="so-page so-dist">
      <MasterHeader icon={SHARE_ICON} title="Lead Distribution"
        subtitle="Distribute incoming leads to sales teams by source, region and capacity for fast, balanced follow-up."
        actions={<MasterHeaderButton onClick={() => navigate('/sales/lead-worksheet')}>{I.chevronLeft(13, 2.6)}Back to Sales Opportunities</MasterHeaderButton>}
        brief={{
          label: 'Lead Distribution',
          title: 'Lead Distribution Summary',
          subtitle: 'Live snapshot of the sales team, lead volume and how evenly leads are distributed.',
          defaultOpen: true,
          body: failed ? undefined : kpis.map(k => (loading ? <Shimmer key={k.label} height={168} radius={20} /> : <VaultStatCard gradient key={k.label} {...k} />)),
        }}
      />

      <MasterPanel>
        <MasterToolbar tabs={<><MasterToolbarTitle icon={I.users(18, 2.2)} title="Sales Person wise Lead Distribution Details" sub="Leads currently assigned to each salesperson, with their reporting manager" />{!loading && <span className="mk-tbtitle__n">{found.length}</span>}</>}>
          <MasterSearch name="lead-distribution-search" value={search} onSearch={v => { setSearch(v); setPage(1); }} placeholder="Search by salesperson, employee code, role or reporting manager..." />
        </MasterToolbar>
        <MasterScrollArea followHeader>
          {loading ? (
            <LeadTableSkeleton rows={pageSize} columns={columns} />
          ) : pageRows.length === 0 ? (
            <MasterListEmpty icon={failed ? I.warning(30) : search ? SEARCH_ICON : I.users(30)} title={failed ? 'Lead distribution could not be loaded' : search ? 'No salesperson matches your search' : 'No salespeople yet'}>
              {failed ? 'Refresh the page to try again.' : search ? 'Try a different name, employee code or reporting manager.' : 'Salespeople appear here once leads are assigned to them.'}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={pageRows} rowKey={r => r.salesperson_id} rowClassName={r => (r.is_active === false ? 'is-off' : undefined)} empty="No salespeople" />
          )}
        </MasterScrollArea>
        <TableFooter unit={found.length === 1 ? 'salesperson' : 'salespersons'} total={found.length} page={current} pageSize={pageSize} pageSizeOptions={[10, 25, 50]}
          onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} loading={loading}
          note={failed ? undefined : <><b>{found.reduce((sum, r) => sum + r.total_assigned_leads, 0).toLocaleString()}</b> leads assigned</>} />
      </MasterPanel>
    </MasterPage>
  );
}
