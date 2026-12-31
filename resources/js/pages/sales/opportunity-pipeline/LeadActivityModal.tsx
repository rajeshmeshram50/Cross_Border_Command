import { useEffect, useState, type ReactNode } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import CtcActivityLogs, { type CtcLogEvent } from '../../clm/operations/CtcActivityLogs';
import { MasterIcon } from '../../../components/master-kit';
import type { Lead } from './SalesLeadWorksheet';

const svg = (shape: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shape}</svg>;
const ASSIGN_ICON = svg(<><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><polyline points="17 11 19 13 23 9" /></>);
const SEND_ICON = svg(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>);
const TROPHY_ICON = svg(<><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" /><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" /><path d="M4 22h16" /><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" /><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" /><path d="M18 2H6v7a6 6 0 0 0 12 0V2z" /></>);

export type LeadPerson = { name: string; role: string };
type Party = { salesperson_id?: number | null; salesperson_name?: string | null } | null;
type ActivityRow = { action: string | null; description: string | null; actor: string | null; source?: string; old: Party; new: Party; at: string | null };
type Ack = { opportunity_type: string; reason_snapshot: string | null; created_by: number | null; created_at: string };
type LeadRecord = { acknowledgements?: Ack[] | null; opportunity_date_iso?: string | null };

const STAR_ICON = MasterIcon.star(null, 2.2);
const LOG: Record<string, Pick<CtcLogEvent, 'title' | 'cat' | 'icon' | 'detail'>> = {
  key_opportunity_marked: { title: 'Marked as Key Opportunity', cat: 'cq', icon: STAR_ICON, detail: 'Priority lead for follow-up' },
  key_opportunity_removed: { title: 'Removed from Key Opportunity', cat: 'sv', icon: STAR_ICON },
  converted_qualified: { title: 'Converted to Qualified', cat: 'ok' },
  customer_mapped: { title: 'Customer mapped', cat: 'cp', icon: MasterIcon.user(null) },
  customer_changed: { title: 'Customer changed', cat: 'rv', icon: MasterIcon.user(null) },
  customer_removed: { title: 'Customer removed', cat: 'x', icon: MasterIcon.user(null) },
  consignee_mapped: { title: 'Consignee mapped', cat: 'cp', icon: MasterIcon.home(null) },
  consignee_changed: { title: 'Consignee changed', cat: 'rv', icon: MasterIcon.home(null) },
  consignee_removed: { title: 'Consignee removed', cat: 'x', icon: MasterIcon.home(null) },
  stage_completed: { title: 'Stage completed', cat: 'ok' },
  remark_added: { title: 'Remark added', cat: 'sv', icon: MasterIcon.chat(null) },
  whatsapp_status_changed: { title: 'WhatsApp status changed', cat: 'cp', icon: MasterIcon.chat(null) },
  pi_sent_for_signature: { title: 'PI sent for signature', cat: 'cp', icon: SEND_ICON },
  pi_signed: { title: 'PI signed', cat: 'ok' },
  deal_won: { title: 'Marked as Deal Won', cat: 'ok', icon: TROPHY_ICON },
};
const PREFIX = /^(Acknowledged as [^:]+|(Customer|Consignee) (mapped|removed)|(Customer|Consignee|WhatsApp status) changed|Remark added at|PI sent for signature|PI signed|Deal won|Marked as Key Opportunity|Removed from Key Opportunity|Converted to Qualified):?\s*/;
const ACK_GAP = 60000;

const ACK: Record<string, Pick<CtcLogEvent, 'title' | 'cat' | 'icon'>> = {
  qualified: { title: 'Lead qualified', cat: 'ok' },
  disqualified: { title: 'Lead disqualified', cat: 'x', icon: MasterIcon.xCircle(null) },
  clarity_pending: { title: 'Clarity pending', cat: 'cq' },
};
const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');

function toEvents(rows: ActivityRow[], record: LeadRecord | null, lead: Lead, people: Map<number, LeadPerson>): CtcLogEvent[] {
  const withRole = (p: Party) => join(p?.salesperson_name, people.get(Number(p?.salesperson_id))?.role);
  const created = (at: string | null, by: string): CtcLogEvent => ({ at, by, cat: 'cp', icon: MasterIcon.target(null), title: 'Lead created', detail: join(lead.type, lead.source, lead.product) });

  const events = rows.map((r): CtcLogEvent => {
    const base = { at: r.at, by: r.actor || 'System', icon: ASSIGN_ICON };
    if (r.action === 'generated') return created(r.at, r.actor || (lead.source ? `System (${lead.source})` : 'System'));
    if (r.action === 'assigned') return { ...base, cat: 'cp', title: 'Lead assigned', detail: withRole(r.new) || r.description || undefined };
    if (r.action === 'reassigned') return { ...base, cat: 'cp', title: 'Lead reassigned', detail: r.old?.salesperson_name && r.new?.salesperson_name ? `${r.old.salesperson_name} → ${withRole(r.new)}` : withRole(r.new) || r.description || undefined };
    const text = (r.description?.replace(PREFIX, '') ?? '').replace(/^\((.*)\)$/, '$1');
    const detail = text ? text[0].toUpperCase() + text.slice(1) : undefined;
    const ack = r.action?.startsWith('ack_') ? ACK[r.action.slice(4)] : undefined;
    if (ack) return { ...ack, at: r.at, by: base.by, detail: `Stage 2 · Lead Acknowledgement${text ? ` — ${text}` : ''}` };
    const known = LOG[r.action ?? ''];
    if (known) return { ...known, at: r.at, by: r.source === 'milestone' ? r.actor ?? '' : base.by, detail: r.action === 'deal_won' ? `${lead.oppId} closed` : detail ?? known.detail };
    return { at: r.at, by: base.by, cat: 'sv', title: 'Lead updated', detail: r.description ?? undefined };
  });
  if (!record) return events;

  if (!rows.some(r => r.action === 'generated') && record.opportunity_date_iso) events.push(created(record.opportunity_date_iso, lead.source ? `System (${lead.source})` : 'System'));

  const acks = new Map<string, { ack: Ack; reasons: string[] }>();
  for (const a of record.acknowledgements ?? []) {
    const key = `${a.opportunity_type}|${a.created_at}`;
    const group = acks.get(key) ?? { ack: a, reasons: [] };
    if (a.reason_snapshot) group.reasons.unshift(a.reason_snapshot);
    acks.set(key, group);
  }
  for (const { ack, reasons } of acks.values()) {
    const kind = ACK[ack.opportunity_type];
    const logged = rows.some(r => r.action === `ack_${ack.opportunity_type}` && Math.abs(Date.parse(r.at ?? '') - Date.parse(ack.created_at)) < ACK_GAP);
    if (kind && !logged) events.push({ ...kind, at: ack.created_at, by: people.get(Number(ack.created_by))?.name ?? '', detail: `Stage 2 · Lead Acknowledgement${reasons.length ? ` — ${reasons.join(', ')}` : ''}` });
  }
  return events;
}

export default function LeadActivityModal({ lead, people, onClose }: { lead: Lead; people: Map<number, LeadPerson>; onClose: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<{ rows: ActivityRow[]; record: LeadRecord | null } | null>(null);

  useEffect(() => {
    let live = true;
    Promise.allSettled([
      api.get<{ data?: ActivityRow[] }>(`/sales/leads/${lead.id}/activity`),
      api.get<{ data?: LeadRecord }>(`/sales/leads/${lead.id}`),
    ]).then(([log, record]) => {
      if (!live) return;
      if (log.status === 'rejected' || record.status === 'rejected') toast.error('Load failed', log.status === 'rejected' && record.status === 'rejected' ? 'Could not load lead activity' : 'Some of this lead’s activity could not be loaded');
      setData({ rows: log.status === 'fulfilled' ? log.value.data.data ?? [] : [], record: record.status === 'fulfilled' ? record.value.data.data ?? null : null });
    });
    return () => { live = false; };
  }, [lead.id]);

  return (
    <CtcActivityLogs ring heading="Lead Activity Logs" emptyText="Actions on this lead will appear here."
      code={lead.oppId} title={(lead.existing ? lead.customer : lead.company) || lead.customer || lead.type}
      events={data ? toEvents(data.rows, data.record, lead, people) : undefined} loading={!data} onClose={onClose} />
  );
}
