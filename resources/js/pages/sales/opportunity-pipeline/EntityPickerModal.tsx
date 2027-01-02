import { useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { Shimmer } from '../../../components/ui/Shimmer';
import { LeadTableSkeleton } from './leadMeta';
import { compliantOf, contactsOf, dmon, isHighReg, parseDate, PartyCompliantPill, PartyFlagPill, PartyInfoPopup, PartyRegPill, riskOf, useDocsPending, WA_GLYPH } from '../core-masters/PartyListKit';
import { isDomesticCountry, mailComposeLink } from '../core-masters/partyOrigin';
import { PartyLocCell } from '../core-masters/customer/CustomerConsigneesModal';
import {
  MasterChoice, MasterChoices, MasterFieldSkeleton, MasterIcon, MasterPopup, MasterPopupAction, MasterPopupButton, MasterPopupCard,
  MasterPopupEmpty, MasterPopupNote, MasterPopupSearch, MasterPopupTableBox, MasterRadioList, MasterTable, MkAction, MkActions, MkBadge, MkClip, MkCode, MkDash, MkEntity, MkId, MkLine, MkPerson,
  MkPill, MkSr, MkStack, MkTag, type MasterColumn,
} from '../../../components/master-kit';
import './salesOpportunities.css';

export type PickerOption = {
  value: string;
  title: string;
  code?: string;
  meta?: { text?: string | null }[];
  tag?: { label: string; className?: string };
};

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
export type CustomerRow = Record<string, any>;
type Segment = { name: string; code?: string | null; regulatory_status?: string | null };

const SHOWN = 100;
const LINK = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </svg>
);

const BACK = <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></svg>;
const NEXT = <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></svg>;
const WARN = <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>;
const segmentsOf = (r: CustomerRow): Segment[] => (Array.isArray(r.segments) && r.segments.length ? r.segments : String(r.segment || '').split(',').map(s => s.trim()).filter(Boolean).map(name => ({ name })));
const segInfo = (s: Segment) => ({ name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' as const : 'lo' as const) : null });

export default function EntityPickerModal({ oppId, leadType, linkedId, lock, keepReason, note, options, rowOf, loading, onNeedOptions, onAdd, onSave, onClose }: {
  oppId: string;
  leadType?: string;
  linkedId: number | null;
  lock?: string;
  keepReason?: string;
  note?: string;
  options: PickerOption[];
  rowOf: (value: string) => CustomerRow | undefined;
  loading: boolean;
  onNeedOptions: () => void;
  onAdd: () => void;
  onSave: (id: number | null) => Promise<void>;
  onClose: () => void;
}) {
  const toast = useToast();
  const [step, setStep] = useState<'list' | 'choose' | 'link'>('list');
  const [row, setRow] = useState<CustomerRow | null>(null);
  const [rowLoading, setRowLoading] = useState(!!linkedId);
  const [failed, setFailed] = useState(false);
  const [info, setInfo] = useState<'seg' | 'contact' | null>(null);
  const [way, setWay] = useState<'new' | 'link'>('new');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? options.filter(o => [o.title, o.code, o.tag?.label, ...(o.meta ?? []).map(m => m.text)].join(' ').toLowerCase().includes(s)) : options;
  }, [options, q]);
  useEffect(() => {
    if (!linkedId) return;
    let live = true;
    api.get<{ data?: CustomerRow[] }>('/customers', { params: { tab: 'all', ids: String(linkedId), page: 1, per_page: 1 } })
      .then(({ data }) => {
        if (!live) return;
        const found = (data.data ?? []).find(c => Number(c.db_id) === linkedId);
        if (found) setRow(found);
        else setFailed(true);
      })
      .catch(() => { if (live) setFailed(true); })
      .finally(() => { if (live) setRowLoading(false); });
    return () => { live = false; };
  }, [linkedId]);

  const pendingOf = useDocsPending('customer', [row?.db_id]);
  const link = () => {
    const next = picked ? rowOf(picked) : undefined;
    if (!next) return;
    setRow(next);
    setPicked(null);
    setStep('list');
    toast.info(`${next.company} added`, 'Click Save Customer to confirm');
  };
  const save = async () => {
    const id = row ? Number(row.db_id) : null;
    if (id === linkedId) { onClose(); return; }
    setSaving(true);
    await onSave(id);
    setSaving(false);
  };

  if (step === 'list') {
    const removeLock = lock || (linkedId && Number(row?.db_id) === linkedId ? keepReason : '');
    const cols: MasterColumn<CustomerRow>[] = [
      { key: 'sr', label: 'Sr. No', width: 54, render: () => <MkSr n={1} /> },
      { key: 'code', label: 'Customer Code', width: 104, render: r => <MkCode code={r.id} date={dmon(parseDate(r.created_at ?? r.createdAt))} dateTitle="Customer created on" /> },
      {
        key: 'name', label: 'Customer', width: 220, align: 'left', indent: true,
        render: r => (
          <MkEntity icon={MasterIcon.building(15, 2.2)} title={r.company || '—'} maxChars={28}>
            {r.type && <MkPill tone="teal" dot type title={r.type}>{r.type}</MkPill>}
            {(r.state || r.country) && <MkLine teal icon={MasterIcon.mapPin(11)}><MkClip text={[r.state, r.country].filter(Boolean).join(', ')} max={22} /></MkLine>}
          </MkEntity>
        ),
      },
      {
        key: 'seg', label: 'Customer Segment', width: 130,
        render: r => {
          const segs = segmentsOf(r);
          if (!segs.length) return <MkDash />;
          const first = segInfo(segs[0]);
          return (
            <MkStack>
              <MkTag title={first.name}>{first.name}</MkTag>
              {first.code && <MkId>{first.code}</MkId>}
              {first.reg && <PartyRegPill reg={first.reg} />}
              {segs.length > 1 && <MkBadge title={`View all ${segs.length} segments`} onClick={() => setInfo('seg')}>+{segs.length - 1} more</MkBadge>}
            </MkStack>
          );
        },
      },
      { key: 'flag', label: 'Classification & Flags', width: 144, render: r => <PartyFlagPill flag={r.classification} /> },
      { key: 'loc', label: 'Location', width: 212, align: 'left', render: r => <PartyLocCell country={r.country ?? ''} iso={r.country_iso || undefined} place={r.state || r.city} pin={r.pin} /> },
      {
        key: 'contact', label: 'Contact Person', width: 170, align: 'left',
        render: r => {
          if (!r.contact && !r.phone && !r.email) return <MkDash />;
          const people = contactsOf(r);
          return (
            <MkPerson title={r.contact || '—'} maxChars={20}
              extra={people.length > 1 ? <MkBadge tone="teal" title={`View all ${people.length} contacts`} onClick={() => setInfo('contact')}>+{people.length - 1}</MkBadge> : undefined}>
              {r.phone && <MkLine whatsapp={r.whatsapp === 'Yes'} icon={r.whatsapp === 'Yes' ? WA_GLYPH : MasterIcon.phone(11)}>{r.phone}</MkLine>}
              {r.email && <MkLine icon={MasterIcon.mail(11)}><a {...mailComposeLink(r.email)}><MkClip text={r.email} max={20} /></a></MkLine>}
            </MkPerson>
          );
        },
      },
      { key: 'comp', label: 'Compliant Status', width: 124, render: r => {
        const pending = pendingOf(r.db_id);
        if (pending === null) return <div className="so-sk-mid"><Shimmer width="78%" height={24} radius={12} className="so-sk-line" /></div>;
        return <PartyCompliantPill status={compliantOf(r.classification || '', riskOf(r.riskLevel ?? ''))} pending={pending} />;
      } },
      {
        key: 'act', label: 'Action', width: 84,
        render: () => (
          <MkActions>
            <MkAction soft locked={!!removeLock} icon={MasterIcon.trashBin(15, 2.2)} label="Remove Customer"
              onClick={() => (removeLock ? toast.warning('Cannot remove', removeLock) : setRow(null))} />
          </MkActions>
        ),
      },
    ];
    return (
      <>
        <MasterPopup className="so-cust" formHeader width={1320} busy={saving} onClose={onClose} icon={MasterIcon.userPlus(22, 2)} title={`Customer · ${oppId}`}
          sub={`${leadType ? `${leadType} — link` : 'Link'} the customer for this opportunity from the Customer Master.`}
          footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Changes apply to <b>{oppId}</b></MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={onClose} disabled={saving}>Cancel</MasterPopupButton>
            <MasterPopupButton primary busy={saving} disabled={rowLoading || failed || !!lock} onClick={() => void save()}>{!saving && MasterIcon.check(14, 2.6)}{saving ? 'Saving…' : 'Save Customer'}</MasterPopupButton>
          </>}>
          <MasterPopupCard icon={MasterIcon.userPlus(13, 2.2)} title="Opportunity Customer" count={row ? 1 : undefined} sub="The customer this opportunity belongs to · one customer per opportunity"
            actions={<MasterPopupAction className="so-act" title={row ? 'Only one customer can be linked — remove the current customer to add another' : undefined} disabled={!!row || rowLoading || failed || !!lock} onClick={() => { setWay('new'); setStep('choose'); onNeedOptions(); }}>{MasterIcon.plus(13, 2.6)}Add Customer</MasterPopupAction>}>
            {(row || lock) && <div className="smd-cust-note">{WARN}{lock || 'One customer is already linked to this opportunity. Remove it to add a different customer.'}</div>}
            {rowLoading ? <MasterPopupTableBox><LeadTableSkeleton columns={cols} rows={1} /></MasterPopupTableBox>
              : row ? <MasterPopupTableBox><MasterTable columns={cols} rows={[row]} rowKey={r => r.db_id} empty="" /></MasterPopupTableBox>
              : failed ? <MasterPopupEmpty className="so-blank">Could not load the linked customer. Close this popup and try again.</MasterPopupEmpty>
              : <MasterPopupEmpty className="so-blank" icon={MasterIcon.userPlus(20, 2)} title="No customer added yet">
                  Use <em>Add Customer</em> to create a <em>new customer</em> or link an <em>existing customer</em> from the Customer Master. Only <em>one customer</em> can be linked to an opportunity.
                </MasterPopupEmpty>}
          </MasterPopupCard>
        </MasterPopup>
        {info && row && (
          <PartyInfoPopup kind={info} who="Customer" code={row.id} name={row.company} domestic={isDomesticCountry(row.country)}
            segs={segmentsOf(row).map(segInfo)} contacts={contactsOf(row)} onClose={() => setInfo(null)} zIndex={1120} className="so-info" />
        )}
      </>
    );
  }

  if (step === 'choose') {
    return (
      <MasterPopup size="medium" formHeader width={860} onClose={onClose} icon={MasterIcon.userPlus(22, 2)} title="Add Customer" sub={`${oppId} · add a new customer or link an existing one`}
        footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Only one customer can be linked to an opportunity</MasterPopupNote>}
        footer={<>
          <MasterPopupButton onClick={() => setStep('list')}>{BACK}Back</MasterPopupButton>
          <MasterPopupButton primary onClick={() => (way === 'new' ? onAdd() : setStep('link'))}>Continue{NEXT}</MasterPopupButton>
        </>}>
        <MasterPopupCard icon={MasterIcon.userPlus(13, 2.2)} title="How do you want to add?" sub={`Choose how the customer for ${oppId} should be added`}>
          <MasterChoices>
            <MasterChoice icon={MasterIcon.plus(20, 2.2)} tag="Create" title="Add New Customer" desc={`Create a new customer — it is linked to ${oppId} as soon as it is saved.`}
              points={['Full customer form · stage 1 & 2', `Linked to ${oppId} on save`, 'Saved to the customer master']} selected={way === 'new'} onSelect={() => setWay('new')} />
            <MasterChoice icon={LINK(20)} tag="Link" title="Link Existing Customer" desc={`Pick one existing customer from the customer master and link it to ${oppId}.`}
              points={['Single-select from the customer master', note ?? 'Domestic & international customers', loading ? 'Loading customers…' : `${options.length} customer${options.length === 1 ? '' : 's'} available`]}
              selected={way === 'link'} disabled={!loading && !options.length} onSelect={() => setWay('link')} />
          </MasterChoices>
        </MasterPopupCard>
      </MasterPopup>
    );
  }

  return (
    <MasterPopup size="medium" formHeader width={860} onClose={onClose} icon={LINK(22)} title="Link Existing Customer" sub={`Pick one customer from the Customer Master for ${oppId}`}
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Select one customer to link</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={() => setStep('choose')}>{BACK}Back</MasterPopupButton>
        <MasterPopupButton primary disabled={!picked} onClick={link}>{LINK(13)}Link Customer</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={MasterIcon.userPlus(13, 2.2)} title="Select Customer" sub={note ?? 'Single select · one customer can be linked to an opportunity'}>
        <MasterPopupSearch block value={q} onChange={setQ} placeholder="Search customer by name, code, category or location" />
        <div className="mk-scrollbar so-epk-list">
          {loading ? <><MasterFieldSkeleton height={48} /><MasterFieldSkeleton height={48} /><MasterFieldSkeleton height={48} /></>
            : list.length ? <MasterRadioList ariaLabel="Customer" options={list.slice(0, SHOWN)} value={picked} onChange={setPicked} />
            : <MasterPopupEmpty className="so-blank">{q ? <>No customers match “{q}”</> : 'No customers available'}</MasterPopupEmpty>}
          {list.length > SHOWN && <MasterPopupEmpty className="so-blank">Showing {SHOWN} of {list.length} — search to find the rest</MasterPopupEmpty>}
        </div>
      </MasterPopupCard>
    </MasterPopup>
  );
}
