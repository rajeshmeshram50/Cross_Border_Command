import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import api from '../../../api';
import {
  MasterDay, MasterDayEvent, MasterDays, MasterHeader, MasterHeaderButton, MasterIcon, MasterListEmpty, MasterPage, MasterPanel, MasterPeriod,
  MasterScrollArea, MasterSearch, MasterTabs, MasterToolbar, MkBadge, MkPill, MkSpin, TableFooter, type MasterPeriodValue, type MkTone,
} from '../../../components/master-kit';
import { ShimmerList } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { saveBlobResponse } from '../../../utils/downloadFile';
import { clmApiProblem, clmBlobProblem } from '../../clm/shared/clmShared';

type Scope = 'all' | 'mine' | 'team';
type Range = '1' | '7' | '30' | 'all';
type SalesLogModule = 'opp' | 'cust' | 'cons' | 'qpi' | 'meet' | 'src' | 'closed';
type SalesLogSeverity = 'info' | 'warn' | 'critical';
type SalesLogAction =
  | 'lead' | 'assign' | 'owner' | 'qual' | 'disq' | 'clar' | 'key' | 'product' | 'price' | 'reprice' | 'remind' | 'remark'
  | 'custadd' | 'custupd' | 'kyc' | 'noncomp' | 'cnadd' | 'cnmap' | 'cnupd'
  | 'qtn' | 'qtnsent' | 'pi' | 'pisent' | 'pisign' | 'pidecl'
  | 'meet' | 'meetdone' | 'meetpp' | 'meetcx' | 'src' | 'srcq' | 'won' | 'lost';
/** One row of GET /sales/activity-logs. `at` is IST with its offset, e.g. 2026-12-31T10:26:58+05:30. */
type SalesLogEvent = {
  id: string; at: string; action: SalesLogAction; module: SalesLogModule; severity: SalesLogSeverity;
  actor: { id: number | null; name: string | null; role: string | null; is_me: boolean };
  record: { id: number | null; code: string | null; name: string | null; country: string | null };
  detail: string | null;
};
type LogPage = {
  data: SalesLogEvent[]; counts: Record<Scope, number>; days: Record<string, number>;
  meta: { current_page: number; last_page: number; per_page: number; total: number };
};

const I = MasterIcon;
/* Icons only this page uses. */
const svg = (shape: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shape}</svg>;
const HISTORY = svg(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><polyline points="12 7 12 12 15 14" /></>);
const PULSE = svg(<path d="M22 12h-4l-3 9L9 3l-3 9H2" />);
const MESSAGE = svg(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />);
const BELL = svg(<><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>);
const TROPHY = svg(<><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" /><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" /><path d="M4 22h16" /><path d="M18 2H6v7a6 6 0 0 0 12 0V2z" /></>);
const MODULES: Record<SalesLogModule, string> = {
  opp: 'My Sales Opportunities', cust: 'Customers', cons: 'Consignees', qpi: 'Quotation to PI', meet: 'Sales Meeting Planner', src: 'Sourcing Summary Tracker', closed: 'Closed Leads',
};
const SEVERITY: Record<SalesLogSeverity, [label: string, tone: MkTone]> = { info: ['Info', 'cyan'], warn: ['Warning', 'amber'], critical: ['Critical', 'crimson'] };
/** `verb` reads "<person> <verb> <record>". For a signed or declined PI the person is the customer. */
const ACTIONS: Record<SalesLogAction, [label: string, icon: ReactNode, verb: string]> = {
  lead: ['Lead created', I.target(null), 'created the opportunity'],
  assign: ['Owner assigned', I.userCheck(null), 'assigned'],
  owner: ['Owner changed', I.swap(null), 'changed the owner of'],
  qual: ['Qualified', I.checkCircle(null), 'marked as Qualified'],
  disq: ['Disqualified', I.xCircle(null), 'marked as Disqualified'],
  clar: ['Clarity pending', I.clock(null), 'marked as Clarity Pending'],
  key: ['Key opportunity', I.star(null), 'marked as Key Opportunity'],
  product: ['Product added', I.box(null), 'added a product to'],
  price: ['Price shared', I.dollar(null), 'shared pricing for'],
  reprice: ['Price revised', I.dollar(null), 'revised the price for'],
  remind: ['Reminder set', BELL, 'set a reminder on'],
  remark: ['Remark added', MESSAGE, 'added a remark on'],
  custadd: ['Customer added', I.plus(null), 'added the customer'],
  custupd: ['Customer updated', I.edit(null), 'updated the customer'],
  kyc: ['Document uploaded', I.upload(null), 'uploaded a standard document for'],
  noncomp: ['Non compliant', I.warning(null), 'flagged as Non Compliant'],
  cnadd: ['Consignee added', I.plus(null), 'added the consignee'],
  cnmap: ['Consignee mapped', I.link(null), 'mapped the consignee'],
  cnupd: ['Consignee updated', I.edit(null), 'updated the consignee'],
  qtn: ['Quotation created', I.file(null), 'created a quotation for'],
  qtnsent: ['Quotation sent', I.send(null), 'sent the quotation for'],
  pi: ['Converted to PI', I.swap(null), 'converted the quotation to a PI for'],
  pisent: ['Sent for signature', I.send(null), 'sent the PI for signature for'],
  pisign: ['PI signed', I.fileCheck(null), 'signed the PI for'],
  pidecl: ['PI declined', I.xCircle(null), 'declined the PI for'],
  meet: ['Meeting scheduled', I.calendar(null), 'scheduled a meeting for'],
  meetdone: ['Meeting completed', I.checkCircle(null), 'completed the meeting for'],
  meetpp: ['Meeting postponed', I.calendar(null), 'postponed the meeting for'],
  meetcx: ['Meeting cancelled', I.xCircle(null), 'cancelled the meeting for'],
  src: ['Sourcing requested', I.searchCheck(null), 'requested product sourcing for'],
  srcq: ['Supplier quote received', I.box(null), 'recorded a supplier quote for'],
  won: ['Deal won', TROPHY, 'closed as won'],
  lost: ['Lead closed', I.xCircle(null), 'closed as lost'],
};
const TABS: { key: Scope; label: string; icon: ReactNode }[] = [
  { key: 'all', label: 'All Activity', icon: PULSE }, { key: 'mine', label: 'My Activity', icon: I.user(null) }, { key: 'team', label: 'Team Activity', icon: I.users(null) },
];
const RANGES: { value: Range; label: string }[] = [{ value: '1', label: '24h' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: 'all', label: 'All' }];
const IST = 330 * 60e3;
/** The API rejects a longer search. */
const SEARCH_MAX = 100;

/* The API groups days in IST, so "Today" is the IST day too, whatever the computer's time zone. */
const istDay = (daysAgo = 0) => new Date(Date.now() + IST - daysAgo * 864e5).toISOString().slice(0, 10);
/** First and last name, as in the app header. */
const initials = (name: string) => name.split(/\s+/).filter(Boolean).filter((_, i, all) => i === 0 || i === all.length - 1).map(w => w[0].toUpperCase()).join('') || 'U';
/** "Today" with the date beside it; an older day is one bold "Monday, 21-Dec-2026". */
function dayHead(key: string): { label: string; date?: string } {
  const date = key.split('-').reverse().join('/');
  if (key === istDay()) return { label: 'Today', date };
  if (key === istDay(1)) return { label: 'Yesterday', date };
  return { label: `${new Date(`${key}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long' })}, ${date}` };
}

/** Without the API route the server answers with the app's HTML page, not JSON. */
const isLogPage = (data: unknown): data is LogPage => Array.isArray((data as LogPage | null)?.data);

export default function SalesActivityLogs() {
  const toast = useToast();
  const [scope, setScope] = useState<Scope>('all');
  const [period, setPeriod] = useState<MasterPeriodValue<Range>>({ key: '30' });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [body, setBody] = useState<LogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  const [exporting, setExporting] = useState(false);

  // branch_id is added by the api client.
  const filters = useMemo(() => ({
    scope, range: period.key, ...(period.key === 'custom' ? { from: period.from, to: period.to } : {}), ...(search ? { q: search } : {}),
  }), [scope, period, search]);

  // Only the newest request may fill the page.
  const request = useRef(0);
  const load = useCallback(() => {
    const mine = ++request.current;
    setLoading(true);
    api.get<LogPage>('/sales/activity-logs', { params: { ...filters, page, per_page: pageSize } })
      .then(({ data }) => {
        if (mine !== request.current) return;
        if (!isLogPage(data)) { setBody(null); setProblem('The activity logs service is not available on this server yet.'); return; }
        setProblem('');
        setBody(data);
        if (page > data.meta.last_page) setPage(data.meta.last_page);
      })
      .catch(e => { if (mine === request.current) { setBody(null); setProblem(clmApiProblem(e, 'Please try again.')); } })
      .finally(() => { if (mine === request.current) setLoading(false); });
  }, [filters, page, pageSize]);
  useEffect(() => { load(); return () => { request.current++; }; }, [load]);

  const total = body?.meta.total ?? 0;
  const days = useMemo(() => {
    const groups = new Map<string, SalesLogEvent[]>();
    body?.data.forEach(e => { const k = e.at.slice(0, 10); groups.set(k, [...(groups.get(k) ?? []), e]); });
    // The count is the whole day's, also when the day runs on to the next page.
    return [...groups].map(([key, list]) => ({ key, list, total: body?.days[key] ?? list.length }));
  }, [body]);

  const exportCsv = async () => {
    if (exporting || loading) return;
    if (!total) { toast.warning('Nothing to export', 'There are no events in this view.'); return; }
    setExporting(true);
    try {
      const res = await api.get<Blob>('/sales/activity-logs/export', { params: filters, responseType: 'blob' });
      const name = saveBlobResponse(res, 'sales-activity-logs.csv');
      toast.success('Export ready', `${name} has been downloaded.`);
    } catch (e) {
      toast.error('Export failed', await clmBlobProblem(e, 'Could not export the activity logs. Please try again.'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <MasterPage className="mk-std">
      <MasterHeader icon={HISTORY} title="Activity Logs"
        subtitle="See who did what and when — every action across opportunities, quotations, PIs, customers, consignees and meetings."
        actions={<MasterHeaderButton busy={exporting} onClick={exportCsv}>{exporting ? <MkSpin /> : I.download()}Export Logs</MasterHeaderButton>} />
      <MasterPanel>
        <MasterToolbar tabs={<MasterTabs ariaLabel="Activity" value={scope} onChange={k => { setScope(k); setPage(1); }}
          tabs={TABS.map(t => ({ ...t, count: body?.counts[t.key] }))} />}>
          <MasterPeriod options={RANGES} value={period} onChange={v => { setPeriod(v); setPage(1); }} />
          <MasterSearch name="sales-activity-search" value={search} onSearch={v => { setSearch(v.slice(0, SEARCH_MAX)); setPage(1); }}
            placeholder="Search user, opportunity, customer, consignee, document or event ID…" />
        </MasterToolbar>
        <MasterScrollArea>
          {!body && loading ? <ShimmerList count={8} /> : problem ? (
            <MasterListEmpty icon={I.warning(null)} title="Could not load the activity logs">
              {problem}
            </MasterListEmpty>
          ) : !days.length ? (
            <MasterListEmpty icon={PULSE} title={search ? 'No events match your search' : 'No activity in this period'}>
              {search ? 'Try a user, opportunity, customer, consignee, document number or event ID.' : 'Choose a longer period to see more events.'}
            </MasterListEmpty>
          ) : (
            <MasterDays>
              {days.map(d => (
                <MasterDay key={d.key} {...dayHead(d.key)} end={<MkPill>{d.total} event{d.total === 1 ? '' : 's'}</MkPill>}>
                  {d.list.map(e => {
                    // An action added on the server later still shows, with its own text.
                    const [label, icon, verb] = ACTIONS[e.action] ?? [e.action, PULSE, 'updated'];
                    const [level, tone] = SEVERITY[e.severity] ?? SEVERITY.info;
                    const actor = e.actor.name || 'Unknown user';
                    // "marked OPP-0024 as Qualified": the record goes before "as …".
                    const [before, after] = verb.split(/ (?=as )/);
                    return (
                      <MasterDayEvent key={e.id} time={e.at.slice(11, 16)} seconds={`${e.at.slice(17, 19)}s`} icon={icon} critical={e.severity === 'critical'} avatar={initials(actor)} mine={e.actor.is_me}
                        title={<><b>{e.actor.is_me ? 'You' : actor}</b> {before} {e.record.code && <em>{e.record.code}</em>}{e.record.code && e.record.name && ' · '}{e.record.name}{after && ` ${after}`}</>}
                        tag={e.actor.role && <MkPill tone="grey">{e.actor.role}</MkPill>}
                        end={<MkPill dot tone={tone}>{level}</MkPill>}
                        badge={<MkBadge>{label}</MkBadge>} note={e.detail ?? undefined} code={e.id}
                        meta={[
                          { icon: (e.module === 'cust' ? I.users : e.module === 'cons' ? I.truck : I.target)(null), text: e.record.code },
                          { icon: I.grid(null), text: MODULES[e.module] ?? e.module }, { icon: I.mapPin(null), text: e.record.country },
                        ].filter((m): m is { icon: ReactNode; text: string } => !!m.text)} />
                    );
                  })}
                </MasterDay>
              ))}
            </MasterDays>
          )}
        </MasterScrollArea>
        <TableFooter total={total} page={page} loading={!body && loading} refetching={!!body && loading} pageSize={pageSize} unit="events" onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} />
      </MasterPanel>
    </MasterPage>
  );
}
