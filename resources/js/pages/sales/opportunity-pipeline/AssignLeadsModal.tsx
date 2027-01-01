import { useEffect, useState, type ReactNode } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import {
  MasterDateField, MasterField, MasterFieldNote, MasterIcon, MasterIconButton, MasterPicker, MasterPopup, MasterPopupButton, MasterPopupCard,
  MasterPopupNote, MasterRequiredMark, MkClip, MkPill, MkSpin, MkTwoLine,
} from '../../../components/master-kit';
import type { Lead, Salesperson } from './SalesLeadWorksheet';
import { LINE, initialsOf } from './leadMeta';
import './salesOpportunities.css';

export type AssignMode = 'single' | 'selection' | 'filters';


const assignIcon = (size: number) => <svg {...LINE} width={size} height={size}><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></svg>;
const LEADS_ICON = <svg {...LINE} width={13} height={13}><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" /></svg>;
const DEPT_ICON = <svg {...LINE}><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></svg>;
const ROLE_ICON = <svg {...LINE}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>;
const FUNNEL_ICON = <svg {...LINE} width={13} height={13}><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>;


const plural = (n: number) => `${n} lead${n === 1 ? '' : 's'}`;

type Skipped = { lead_id: number; opp_code: string | null; reason: string };
const skippedText = (list: Skipped[]) => {
  const shown = list.slice(0, 3).map(s => `${s.opp_code ?? `Lead #${s.lead_id}`}: ${s.reason}`);
  return [...shown, list.length > 3 && `and ${list.length - 3} more skipped`].filter(Boolean).join(' ');
};

type Match = { total: number; unassigned: number };
type ListPage = { data?: { id: number; query_time: string | null }[]; pagination?: { total: number } };

export default function AssignLeadsModal({ mode, leads, accountLabels, totalLeads, salespeople, loadingPeople, onAccountsOpen, onRemove, onSave, viewOnly, onClose, onAssigned }: {
  mode: AssignMode;
  leads: Lead[];
  accountLabels: string[];
  totalLeads: number;
  salespeople: Salesperson[];
  loadingPeople: boolean;
  onAccountsOpen?: () => void;
  onRemove?: (l: Lead) => void;
  onSave?: (salespersonId: number) => Promise<void>;
  viewOnly?: string;
  onClose: () => void;
  onAssigned: () => void;
}) {
  const toast = useToast();
  const today = new Date().toLocaleDateString('en-CA');
  const [picked, setPicked] = useState<string | null>(null);
  const [account, setAccount] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState(today);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [match, setMatch] = useState<Match | null>(null);
  const [matching, setMatching] = useState(false);
  const [matchFailed, setMatchFailed] = useState(false);

  useEffect(() => {
    if (mode !== 'filters' || !totalLeads) return;
    let live = true;
    api.get<ListPage>('/sales/leads', { params: { status: 'all', per_page: 1, page: totalLeads, with_counts: 0 } })
      .then(({ data }) => {
        const oldest = data.data?.[0]?.query_time?.slice(0, 10);
        if (live && oldest && oldest <= today) setStart(s => s || oldest);
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const single = mode === 'single' ? leads[0] : undefined;
  const ownerId = single?.ownerId && salespeople.some(p => p.id === single.ownerId) ? String(single.ownerId) : '';
  const spId = picked ?? ownerId;
  const person = salespeople.find(p => String(p.id) === spId);
  const options = salespeople.map(p => {
    const current = !!single && p.id === single.ownerId;
    return {
      value: String(p.id), title: p.name, code: p.code,
      meta: [{ icon: DEPT_ICON, text: p.department || '—' }, { icon: MasterIcon.user(11), text: p.designation || '—' }, { icon: ROLE_ICON, text: p.primary_role || '—' }],
      end: String(p.id) === spId ? undefined : <i className="so-asg-radio" />,
      tag: current ? { label: 'Current owner', tone: 'amber' as const, className: 'so-asg-owner' } : undefined,
    };
  });
  const nobodyElse = !loadingPeople && !options.some(o => o.value !== ownerId);
  const unassignedPicked = leads.filter(l => !l.ownerId).length;

  const accounts = accountLabels.map(l => ({ value: l, title: l.toLowerCase() === 'offline' ? 'Offline (Manual)' : l }));
  if (!accounts.some(a => a.value.toLowerCase() === 'offline')) accounts.push({ value: 'Offline', title: 'Offline (Manual)' });

  const range = mode === 'filters' && account && start && end && start <= end
    ? { status: 'all', platform: account, start_date: start, end_date: end, with_counts: 0 } : null;
  const rangeKey = range ? JSON.stringify(range) : '';

  useEffect(() => {
    setMatch(null);
    setMatchFailed(false);
    if (!rangeKey) { setMatching(false); return; }
    let live = true;
    setMatching(true);
    const params = JSON.parse(rangeKey);
    Promise.all([
      api.get<ListPage>('/sales/leads', { params: { ...params, per_page: 1 } }),
      api.get<ListPage>('/sales/leads', { params: { ...params, per_page: 1, assigned: 0 } }),
    ])
      .then(([all, un]) => {
        if (live) setMatch({ total: all.data.pagination?.total ?? 0, unassigned: un.data.pagination?.total ?? 0 });
      })
      .catch(() => { if (live) setMatchFailed(true); })
      .finally(() => { if (live) setMatching(false); });
    return () => { live = false; };
  }, [rangeKey]);

  const put = (key: string, set: (v: string) => void) => (v: string) => {
    set(v);
    setErrors(e => { const { [key]: _gone, ...rest } = e; return rest; });
  };

  const submit = async () => {
    if (busy || viewOnly) return;
    const next: Record<string, string> = {};
    if (mode === 'filters') {
      if (!account) next.account = 'Select an account';
      if (!start) next.start = 'Select start date';
      if (!end) next.end = 'Select end date';
      else if (start && end < start) next.end = 'End date must be on or after start date';
    }
    if (!spId) next.sp = 'Select a salesperson';
    setErrors(next);
    if (Object.keys(next).length) return;
    if (single && spId === ownerId) {
      toast.info('No changes', `${single.oppId} is already with ${person?.name}`);
      onClose();
      return;
    }

    setBusy(true);
    try {
      if (onSave) {
        await onSave(Number(spId));
        toast.success('Owner updated', `${single?.oppId ?? 'Lead'} assigned to ${person?.name}`);
        onAssigned();
        return;
      }
      if (mode === 'filters' && match?.total === 0) {
        toast.warning('No leads found', 'No leads from this account in the selected period.');
        setBusy(false);
        return;
      }
      const { data } = await api.post<{ new_assigned: number; reassigned: number; skipped?: Skipped[] }>('/sales/leads/assign', {
        salesperson_id: Number(spId),
        ...(mode === 'filters' ? { account, start_date: start, end_date: end } : { lead_ids: leads.map(l => l.id) }),
      });
      const changed = data.new_assigned + data.reassigned, skipped = data.skipped ?? [];
      const asked = mode === 'filters' ? match?.total ?? 0 : leads.length;
      const same = asked - changed - skipped.length;
      const detail = [
        data.reassigned > 0 && `${data.reassigned} reassigned`,
        same > 0 && `${same} already with ${person?.name}`,
        skipped.length > 0 && `${skipped.length} skipped — ${skippedText(skipped)}`,
      ].filter(Boolean).join(' · ');
      const title = changed ? `${plural(changed)} assigned to ${person?.name}` : 'No changes';
      if (skipped.length) toast.warning(title, detail);
      else if (changed) toast.success(title, detail || undefined);
      else toast.info(title, detail || undefined);
      onAssigned();
    } catch (e: any) {
      const res = e?.response?.data as { message?: string; skipped?: Skipped[] } | undefined;
      const blocked = (res?.skipped ?? []).filter(s => s.opp_code);
      toast.error('Assign failed', blocked.length > 1 ? skippedText(blocked) : res?.message ?? 'Could not assign leads');
      setBusy(false);
    }
  };

  const picker = (
    <div className="so-asg-ink">
      <MasterField label={<span className="so-asg-with-icon">{mode !== 'filters' && MasterIcon.user(12)}Select Salesperson</span>} required error={errors.sp}>
        <MasterPicker
          single fullPick flat softCode snug rows={5} menuClassName="so-asg-menu"
          options={options} selected={spId ? [spId] : []} onChange={v => put('sp', setPicked)(v[0] ?? '')}
          placeholder={<span className="so-asg-with-icon">{MasterIcon.user(14)}{loadingPeople ? 'Loading salespeople…' : (viewOnly && single?.owner) || 'Select salesperson'}</span>} loading={loadingPeople} disabled={busy || !!viewOnly}
          hideCount groupTitle={options.length ? `Sales Team · ${options.length} member${options.length === 1 ? '' : 's'}` : 'Sales Team'} groupHint="Department · Designation · Role" noun="member"
          searchPlaceholder="Search by name, code, department, designation or role"
        />
        {nobodyElse && !viewOnly && (
          <MasterFieldNote tone="error">
            {salespeople.length
              ? 'This lead is already with the only Sales-department member in this branch. Add another person to the Sales department to reassign it.'
              : 'No Sales-department employees in this branch. Add a person to the Sales department (HR → Employees), or switch branch.'}
          </MasterFieldNote>
        )}
      </MasterField>
    </div>
  );

  const summary: { box?: string; tile?: string; icon: ReactNode; title: string; sub: string } =
    matching ? { icon: <MkSpin />, title: 'Checking leads…', sub: 'Counting the leads received in the period.' }
    : matchFailed ? { box: 'so-asg-sum-warn', tile: 'so-asg-sum-warn-icon', icon: MasterIcon.info(16), title: 'Could not check the leads', sub: 'Change the account or a date to try again.' }
    : !match ? { icon: MasterIcon.info(16), title: 'Pick an account and a date range', sub: 'Leads from that account received in the period will be assigned to the salesperson.' }
    : !match.total ? { box: 'so-asg-sum-warn', tile: 'so-asg-sum-warn-icon', icon: MasterIcon.info(16), title: 'No leads found', sub: 'No leads from this account in the selected period.' }
    : {
      box: 'so-asg-sum-ok', tile: 'so-asg-sum-ok-icon', icon: assignIcon(16), title: `${plural(match.total)} found`,
      sub: `${match.unassigned} unassigned · ${match.total - match.unassigned} already assigned${person ? ` — all will be assigned to ${person.name}` : ''}`,
    };

  const text = {
    single: { title: 'Assign Lead to Salesperson', sub: 'Assign this lead to a sales team member', go: 'Assign Lead' },
    selection: { title: 'Assign Leads to Salesperson', sub: `Assign ${leads.length} selected lead${leads.length === 1 ? '' : 's'} to one sales team member`, go: `Assign ${leads.length} Lead${leads.length === 1 ? '' : 's'}` },
    filters: { title: 'Assign Lead', sub: 'Assign leads from an account and period to a salesperson', go: 'Assign Leads' },
  }[mode];

  return (
    <MasterPopup
      size="form" width={{ single: 640, selection: 760, filters: 820 }[mode]} busy={busy} onClose={onClose}
      icon={assignIcon(22)} title={text.title} sub={text.sub}
      stages={mode === 'selection' ? (
        <div className="so-asg-strip">
          <span className="so-asg-strip-icon">{LEADS_ICON}</span>
          <b className="so-asg-strip-title">{leads.length} Lead{leads.length === 1 ? '' : 's'} Selected</b>
          <i className="so-asg-strip-line" />
          <span>{unassignedPicked} unassigned · {leads.length - unassignedPicked} assigned</span>
        </div>
      ) : single ? (
        <div className="so-asg-strip">
          <span className="so-asg-strip-icon">{MasterIcon.user(13)}</span>
          <b className="so-asg-strip-title so-asg-strip-name" title={single.customer || undefined}>{single.customer || '—'}</b>
          <i className="so-asg-strip-line" />
          <span className="so-asg-strip-icon">{LEADS_ICON}</span>
          <b className="so-asg-strip-title">Opp: {single.oppId}</b>
          <span className="so-asg-strip-end">
            {single.owner
              ? <MkPill tone="cyan" icon={assignIcon(11)}>Currently: <MkClip text={single.owner} max={22} /></MkPill>
              : <MkPill tone="grey">Unassigned</MkPill>}
          </span>
        </div>
      ) : undefined}
      footerStart={mode === 'filters'
        ? <MasterPopupNote icon={MasterIcon.info(13)}><span>Fields marked <MasterRequiredMark /> are required</span></MasterPopupNote>
        : viewOnly ? <MasterPopupNote icon={MasterIcon.info(13)}><b>View only</b> · {viewOnly}</MasterPopupNote>
        : <MasterPopupNote icon={<MasterRequiredMark />}>Field is required</MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={onClose}>{viewOnly ? 'Close' : 'Cancel'}</MasterPopupButton>
          <MasterPopupButton primary busy={busy} disabled={loadingPeople || nobodyElse || !!viewOnly} onClick={() => void submit()}>
            {!busy && assignIcon(14)}{busy ? 'Assigning…' : text.go}
          </MasterPopupButton>
        </>
      )}
    >
        {single && picker}

        {mode === 'selection' && (
          <>
            <MasterPopupCard icon={LEADS_ICON} title="Selected Leads" count={leads.length}
              sub="Current owner shown on each lead · remove any lead you don't want to reassign">
              <div className="mk-scrollbar so-asg-list">
                {leads.map(l => (
                  <div key={l.id} className="so-asg-row">
                    <MkPill tone="cyan">{l.oppId}</MkPill>
                    <div className="so-asg-who">
                      <MkTwoLine title={<MkClip text={l.customer || '—'} max={40} />} sub={(l.company || l.country) ? <MkClip text={l.company || l.country} max={48} /> : undefined} />
                    </div>
                    {l.owner
                      ? <span className="so-asg-owner"><span className="so-asg-avatar">{initialsOf(l.owner)}</span><MkClip text={l.owner} max={24} /></span>
                      : <MkPill tone="grey">Unassigned</MkPill>}
                    <MasterIconButton danger className="so-asg-remove" icon={MasterIcon.x(11)} label={`Remove ${l.oppId} from selection`} onClick={() => onRemove?.(l)} />
                  </div>
                ))}
              </div>
            </MasterPopupCard>
            <MasterPopupCard icon={assignIcon(13)} title="Assign To" sub="All selected leads will move to this salesperson">{picker}</MasterPopupCard>
          </>
        )}

        {mode === 'filters' && (
          <>
            <MasterPopupCard icon={FUNNEL_ICON} title="Lead Selection" sub="Choose the account and the period the leads were received in">
              <div className="so-asg-fields">
                <div className="so-asg-field-wide so-asg-ink" onClickCapture={onAccountsOpen}>
                  <MasterField label="Select Account" required error={errors.account}>
                    <MasterPicker
                      single flat snug rows={5} rowIcon={false}
                      options={accounts} selected={account ? [account] : []} onChange={v => put('account', setAccount)(v[0] ?? '')}
                      placeholder="Select account" disabled={busy}
                      groupTitle="Accounts" noun="account" searchPlaceholder="Search account"
                    />
                  </MasterField>
                </div>
                <div className="so-asg-field">
                  <MasterField label="Start Date" required error={errors.start}>
                    <MasterDateField value={start} onChange={put('start', setStart)} maxDate={end || today} placeholder="Select start date" invalid={!!errors.start} disabled={busy} />
                  </MasterField>
                </div>
                <div className="so-asg-field">
                  <MasterField label="End Date" required error={errors.end}>
                    <MasterDateField value={end} onChange={put('end', setEnd)} minDate={start || undefined} maxDate={today} placeholder="Select end date" invalid={!!errors.end} disabled={busy} />
                  </MasterField>
                </div>
              </div>
            </MasterPopupCard>
            <MasterPopupCard icon={MasterIcon.user(13)} title="Assign To" sub="The salesperson who will own and follow up these leads">
              {picker}
              <div className={`so-asg-sum ${summary.box ?? ''}`} role="status">
                <span className={`so-asg-sum-icon ${summary.tile ?? ''}`}>{summary.icon}</span>
                <div className="so-asg-who">
                  <div className="so-asg-sum-title">{summary.title}</div>
                  <div className="so-asg-sum-sub">{summary.sub}</div>
                </div>
              </div>
            </MasterPopupCard>
          </>
        )}
    </MasterPopup>
  );
}
