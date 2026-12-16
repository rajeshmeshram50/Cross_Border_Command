import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import { ic, I, mapErrorOf, PartyLocCell } from '../customer/CustomerConsigneesModal';
import DeleteConfirmModal from '../../../../components/ui/DeleteConfirmModal';
import { compliantOf, riskOf, isHighReg, PartyInfoPopup, dmy, parseDate, contactsOf, WA_GLYPH, type PartyContact, PartyFlagPill } from '../PartyListKit';
import { isDomesticCountry as isIndia, mailComposeLink } from '../partyOrigin';
import AddCustomerModalShimmer from '../customer/AddCustomerModalShimmer';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupAction, MasterChoices, MasterChoice, MasterMapPopup,
  MasterField, MasterPicker, MkSr, MkCode, MkTag, MkStack, MkId, MkPill, MkBadge, MkEntity, MkPerson, MkLine,
  MkDash, MkActions, MkAction, MkClip, type MasterColumn, type MasterPickOption,
} from '../../../../components/master-kit';

/* Consignee > Linked Customers, the mirror of Customer > Map Consignee: list, unmap, Add New or Link Existing. */

export interface ConsigneeLite {
  id: string;
  db_id?: number;
  company: string;
  country?: string;
  customers?: { id: number }[];
  /* Set when this consignee copied its profile from a customer ("Same as Customer"). */
  same_as_customer?: boolean;
  customer_db_id?: number;
}

type SegRow = { id?: number; code?: string | null; name: string; regulatory_status?: string | null };
interface CuRow {
  id: string; db_id: number;
  company: string; type: string; classification: string; risk: string;
  segments: SegRow[]; segment: string;
  country: string; iso: string; state: string; city: string; pin: string;
  contact: string; phone: string; email: string; wa: boolean;
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  raw: any;
}

/* Lazy-loaded; warmed when the "How do you want to link?" step opens so Continue shows it at once. */
const loadAddCustomer = () => import('../customer/AddCustomerModal');
const AddCustomerModal = lazy(loadAddCustomer);

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const toRow = (d: any): CuRow => ({
  id: String(d.id ?? ''), db_id: Number(d.db_id ?? 0),
  company: d.company ?? '', type: d.type ?? '', classification: d.classification ?? '', risk: d.riskLevel ?? '',
  segments: Array.isArray(d.segments) ? d.segments : [], segment: d.segment ?? '',
  country: d.country ?? '', iso: d.country_iso ?? '', state: d.state ?? '', city: d.city ?? '', pin: d.pin ?? '',
  contact: d.contact ?? '', phone: d.phone ?? '', email: d.email ?? '', wa: d.whatsapp === 'Yes',
  raw: d,
});
const segsOf = (r: CuRow): SegRow[] => r.segments.length
  ? r.segments
  : String(r.segment || '').split(',').map(s => s.trim()).filter(Boolean).map(name => ({ name }));
const initials = (n: string) => String(n || '?').split(/\s+/).filter(w => /\w/.test(w)).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
const statusOf = (r: CuRow) => compliantOf(r.classification || '', riskOf(r.risk));
const segInfo = (sg: SegRow) => ({ name: sg.name, code: sg.code ?? '', reg: sg.regulatory_status ? (isHighReg(sg.regulatory_status) ? 'hi' as const : 'lo' as const) : null });
const BLDG = <><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="6" x2="9.01" y2="6" /><line x1="15" y1="6" x2="15.01" y2="6" /><line x1="9" y1="10" x2="9.01" y2="10" /><line x1="15" y1="10" x2="15.01" y2="10" /><line x1="9" y1="14" x2="9.01" y2="14" /><line x1="15" y1="14" x2="15.01" y2="14" /><path d="M10 22v-4h4v4" /></>;
const USERS = <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>;

/* This consignee's side (origin) of its linked customers, by db id (chunks of 200, the list API's page
   cap) — never the whole customer master. */
async function fetchByIds(ids: number[], origin: string): Promise<CuRow[]> {
  const out: CuRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const r = await api.get('/customers', { params: { tab: 'all', origin, ids: ids.slice(i, i + 200).join(','), page: 1, per_page: 200 } });
    out.push(...(Array.isArray(r.data?.data) ? r.data.data : []).map(toRow));
  }
  return out;
}
/* The first 50 same-origin customers matching q (A–Z) and how many match. */
async function searchCustomers(q: string, origin: string, perPage = 50): Promise<{ rows: CuRow[]; total: number }> {
  const r = await api.get('/customers', { params: { tab: 'all', origin, q: q || undefined, sort: 'name_asc', page: 1, per_page: perPage } });
  return { rows: (Array.isArray(r.data?.data) ? r.data.data : []).map(toRow), total: Number(r.data?.count ?? 0) };
}

export default function ConsigneeCustomersModal({ open, consignee, onClose, onChanged }: {
  open: boolean; consignee: ConsigneeLite | null; onClose: () => void; onChanged?: () => void;
}) {
  const toast = useToast();
  /* The linked customers' rows, and how many same-origin customers the branch has (for "N available"). */
  const [all, setAll] = useState<CuRow[]>([]);
  const [originTotal, setOriginTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [linkedIds, setLinkedIds] = useState<number[]>([]);
  const [listPop, setListPop] = useState<{ kind: 'seg' | 'contact'; code: string; name: string; segs: ReturnType<typeof segInfo>[]; contacts: PartyContact[] } | null>(null);
  const [step, setStep] = useState<'list' | 'choose' | 'link'>('list');
  const [choice, setChoice] = useState<'new' | 'link'>('new');
  const [addOpen, setAddOpen] = useState(false);
  /* AddCustomerModal can report the same save more than once (save, then close) — map each new customer once. */
  const mappedNewRef = useRef<Set<number>>(new Set());
  /* A new customer is being mapped: the Linked Customers popup waits. */
  const [mappingNew, setMappingNew] = useState(false);
  const [unmap, setUnmap] = useState<CuRow | null>(null);
  const [unmapBusy, setUnmapBusy] = useState(false);

  const intl = !isIndia(consignee?.country);
  const origin = intl ? 'international' : 'domestic';

  /* The linked customers (by id) and the same-origin count, in parallel. Was the whole same-origin
     customer master on every open (unbounded; ran out of memory at 20,000 customers). */
  const loadSeq = useRef(0);
  const loadAll = (ids: number[] = linkedIds) => {
    const seq = ++loadSeq.current;
    setLoading(true);
    return Promise.all([fetchByIds(ids, origin), searchCustomers('', origin, 1)])
      .then(([rows, count]) => { if (seq === loadSeq.current) { setAll(rows); setOriginTotal(count.total); } })
      .catch(e => { if (seq === loadSeq.current) { setAll([]); setOriginTotal(null); toast.error('Failed to load customers', e?.response?.data?.message ?? 'Please try again.'); } })
      .finally(() => { if (seq === loadSeq.current) setLoading(false); });
  };
  /* Add New Customer — the new customer is mapped to this consignee as soon as the form saves it. */
  const mapNewCustomer = async (custId?: number | null) => {
    if (!custId || !consignee?.db_id || mappedNewRef.current.has(custId)) return;
    mappedNewRef.current.add(custId);
    setMappingNew(true);
    try {
      const r = await api.post(`/consignees/${consignee.db_id}/map-customer`, { customer_ids: [custId] });
      const back = r.data?.data?.customers;
      const next = Array.isArray(back) ? back.map((m: { id: number }) => Number(m.id)) : [...linkedIds, custId];
      setLinkedIds(next);
      toast.success(`New customer mapped to ${consignee.company}`);
      onChanged?.();
      loadAll(next);
    } catch (e: unknown) {
      mappedNewRef.current.delete(custId);
      toast.error('Customer saved but could not be mapped', `${mapErrorOf(e)} Map it from Link Existing Customers.`);
      loadAll();
    } finally {
      setMappingNew(false);
    }
  };

  useEffect(() => {
    if (!open) { setStep('list'); setChoice('new'); setAddOpen(false); setAll([]); setOriginTotal(null); return; }
    const ids = (consignee?.customers ?? []).map(c => Number(c.id));
    setLinkedIds(ids);
    loadAll(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, consignee?.db_id]);

  useEffect(() => {
    if (open && step === 'choose') loadAddCustomer().catch(() => { /* the form loads again when Continue opens it */ });
  }, [open, step]);

  const rows = useMemo(() => all.filter(c => linkedIds.includes(c.db_id)), [all, linkedIds]);
  /* How many same-origin customers are not linked yet: the origin's count less the linked ones of that origin. */
  const available = originTotal === null ? null
    : Math.max(0, originTotal - rows.filter(c => isIndia(c.country) === !intl).length);

  /* Map list search (the kit card pages and filters): code, name, segments, place, contact, status. */
  const matchRow = (r: CuRow, q: string) =>
    [r.id, r.company, r.type, r.classification, r.segment, segsOf(r).map(s => `${s.code ?? ''} ${s.name}`).join(' '),
      r.country, r.state, r.city, r.contact, r.email, r.phone, statusOf(r)]
      .join(' ').toLowerCase().includes(q);

  if (!open || !consignee) return null;
  // Customer this consignee copied its profile from - tagged "Used for Consignee".
  const sourceId = consignee.same_as_customer ? Number(consignee.customer_db_id ?? consignee.customers?.[0]?.id ?? 0) || null : null;

  const cols = (start: number): MasterColumn<CuRow>[] => [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Customer Code', width: 110, render: r => <MkCode code={r.id} date={dmy(parseDate(r.raw?.created_at ?? r.raw?.createdAt))} dateTitle="Customer created on" /> },
    {
      key: 'name', label: 'Customer', width: 255, align: 'left', indent: true,
      render: r => (
        <MkEntity icon={ic(BLDG, 15)} title={r.company || '—'} maxChars={20}>
          {r.type && <MkPill tone="teal" dot type title={r.type}>{r.type}</MkPill>}
          {(r.state || r.country) && <MkLine teal icon={ic(I.pin, 11)}><MkClip text={[r.state, r.country].filter(Boolean).join(', ')} max={22} /></MkLine>}
          {r.db_id === sourceId && <MkPill tone="amber" icon={ic(I.copy, 10)} title={`Used as the source profile for ${consignee.id} ${consignee.company}`}>Used for Consignee – {consignee.id}</MkPill>}
        </MkEntity>
      ),
    },
    {
      key: 'seg', label: 'Customer Segment', width: 145,
      render: r => {
        const segs = segsOf(r);
        const seg = segs[0];
        if (!seg) return <MkDash />;
        const info = segInfo(seg);
        return (
          <MkStack>
            <MkTag title={seg.name}>{seg.name}</MkTag>
            {seg.code && <MkId>{seg.code}</MkId>}
            {info.reg && <MkBadge tone={info.reg === 'hi' ? 'crimson' : 'green'} dot>{info.reg === 'hi' ? 'High' : 'Low'} Regulatory</MkBadge>}
            {segs.length > 1 && (
              <MkBadge title={`View all ${segs.length} segments`} onClick={() => setListPop({ kind: 'seg', code: r.id, name: r.company, segs: segs.map(segInfo), contacts: [] })}>+{segs.length - 1} more</MkBadge>
            )}
          </MkStack>
        );
      },
    },
    {
      key: 'flag', label: 'Classification & Flags', width: 165,
      render: r => <PartyFlagPill flag={r.classification} />,
    },
    {
      key: 'loc', label: 'Location', width: 225, align: 'left',
      render: r => <PartyLocCell country={r.country} iso={r.iso} place={r.state || r.city} pin={r.pin} />,
    },
    {
      key: 'contact', label: 'Contact Person', width: 180, align: 'left',
      render: r => {
        if (!r.contact && !r.phone && !r.email) return <MkDash />;
        const cs = contactsOf(r.raw);
        const extra = cs.length - 1;
        return (
          <MkPerson title={r.contact || '—'} maxChars={20}
            extra={extra > 0 ? <MkBadge tone="teal" title={`View all ${cs.length} contacts`} onClick={() => setListPop({ kind: 'contact', code: r.id, name: r.company, segs: [], contacts: cs })}>+{extra}</MkBadge> : undefined}>
            {r.phone && (r.wa
              ? <MkLine whatsapp icon={WA_GLYPH} title="WhatsApp enabled">{r.phone}</MkLine>
              : <MkLine icon={ic(I.phone, 11)}>{r.phone}</MkLine>)}
            {r.email && <MkLine icon={ic(I.mail, 11)}><a {...mailComposeLink(r.email)}><MkClip text={r.email} max={20} /></a></MkLine>}
          </MkPerson>
        );
      },
    },
    { key: 'comp', label: 'Compliant Status', width: 130, render: r => (statusOf(r) === 'Compliant' ? <MkPill tone="green" dot>Compliant</MkPill> : <MkPill tone="red" dot>Non Compliant</MkPill>) },
    {
      key: 'act', label: 'Action', width: 70,
      render: r => {
        /* A Same-as consignee must keep its source customer (the API answers 422) — locked, says why. */
        const source = r.db_id === sourceId;
        return (
          <MkActions>
            <MkAction soft locked={source} icon={ic(I.unlink, 15)} label="Unmap Customer"
              onClick={() => source
                ? toast.info('Cannot unmap', `${consignee.company} copies its profile from ${r.company} (Same as Customer).`)
                : setUnmap(r)} />
          </MkActions>
        );
      },
    },
  ];

  return (
    <>
      {step === 'list' && (
        <MasterMapPopup
          /* Wider than the kit's 1100: the customer table has segment, flags and location columns. */
          width={1400}
          icon={ic(USERS, 22)}
          title="Linked Customers"
          busy={mappingNew}
          sub={<>{consignee.company} · {consignee.id} · {origin} consignee</>}
          onClose={onClose}
          note={<>Changes apply to <MkCode code={consignee.id} /> · only {origin} customers can be linked</>}
          /* Link and unlink save as they happen, so Save Mapping only closes. */
          onSave={onClose}
          cardIcon={ic(USERS)}
          cardTitle="Linked Customers"
          cardSub="Customers this consignee receives goods for"
          action={<MasterPopupAction onClick={() => { setChoice('new'); setStep('choose'); }} disabled={!consignee.db_id}>{ic(I.plus, 13)}Link Customer</MasterPopupAction>}
          rows={rows} rowKey={r => r.db_id || r.id} columns={cols} loading={loading}
          searchPlaceholder="Search customer, code, segment or country..." match={matchRow}
          unit="customers"
          emptyTitle="No customers linked yet"
          emptyText={<>Use <em>Link Customer</em> to add a new {origin} customer or link existing ones to {consignee.company}.</>}
        />
      )}

      {step === 'choose' && (
        <MasterPopup
          size="form"
          width={900}
          icon={ic(I.link, 22)}
          title="Link Customer"
          sub={<>{consignee.company} · {consignee.id} · add a new customer or link existing ones</>}
          onClose={() => setStep('list')}
          footerStart={<MasterPopupNote icon={ic(I.info, 13)}>Customers are mapped to consignees of the same origin</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={() => setStep('list')}>{ic(I.back)}Back</MasterPopupButton>
            <MasterPopupButton primary onClick={() => {
              if (choice === 'link') { setStep('link'); return; }
              setStep('list'); setAddOpen(true);
            }}>Continue{ic(I.next)}</MasterPopupButton>
          </>}
        >
          <MasterPopupCard icon={ic(USERS)} title="How do you want to map?" sub={<>Choose how the customer for {consignee.company} should be added</>}>
            <MasterChoices>
              <MasterChoice
                icon={ic(I.plus, 20)} tag="Create" title="Add New Customer"
                desc={<>Create a new {origin} customer — it is mapped to {consignee.company} as soon as it is saved.</>}
                points={['Full customer form · stage 1 & 2', `Mapped to ${consignee.company} on save`, 'Saved to the customer master']}
                selected={choice === 'new'} onSelect={() => setChoice('new')}
              />
              <MasterChoice
                icon={ic(I.link, 20)} tag="Link" title="Link Existing Customers"
                desc={<>Pick one or more existing {origin} customers and map them to {consignee.company}.</>}
                points={['Multi-select from the customer master', `Only ${origin} customers not yet mapped`,
                  loading || available === null ? 'Checking available customers…' : `${available} customer${available === 1 ? '' : 's'} available`]}
                disabled={!loading && available === 0}
                selected={choice === 'link'} onSelect={() => setChoice('link')}
              />
            </MasterChoices>
          </MasterPopupCard>
        </MasterPopup>
      )}

      {addOpen && (
        <Suspense fallback={<AddCustomerModalShimmer title="Add Customer" />}>
          <AddCustomerModal
            open
            initialOrigin={origin}
            onClose={() => setAddOpen(false)}
            onSaved={id => { void mapNewCustomer(id); }}
          />
        </Suspense>
      )}

      {step === 'link' && consignee.db_id && (
        <LinkCustomers
          consignee={{ ...consignee, db_id: consignee.db_id }} linkedIds={linkedIds} origin={origin}
          onBack={() => setStep('choose')}
          onMapped={ids => { setLinkedIds(ids); setStep('list'); onChanged?.(); loadAll(ids); }}
        />
      )}
      <DeleteConfirmModal
        open={!!unmap}
        title="Unmap Customer"
        actionVerb="Unmap"
        itemName={unmap?.company}
        subMessage={`${consignee.company} will no longer receive goods for ${unmap?.company ?? 'this customer'}. The customer itself is not deleted.`}
        confirmLabel="Unmap"
        confirmingLabel="Unmapping..."
        confirmIcon="ri-link-unlink"
        loading={unmapBusy}
        onClose={() => { if (!unmapBusy) setUnmap(null); }}
        onConfirm={async () => {
          if (!unmap || unmapBusy || !consignee.db_id) return;
          setUnmapBusy(true);
          try {
            const r = await api.delete(`/consignees/${consignee.db_id}/customers/${unmap.db_id}`);
            const back = r.data?.data?.customers;
            setLinkedIds(prev => Array.isArray(back) ? back.map((m: { id: number }) => Number(m.id)) : prev.filter(id => id !== unmap.db_id));
            toast.success(`${unmap.company} unmapped from ${consignee.company}`);
            setUnmap(null);
            onChanged?.();
          } catch (e) {
            toast.error(`Could not unmap ${unmap.company}`, mapErrorOf(e));
          } finally { setUnmapBusy(false); }
        }}
      />
      {listPop && (
        <PartyInfoPopup kind={listPop.kind} who="Customer" code={listPop.code} name={listPop.name} domestic={!intl}
          segs={listPop.segs} contacts={listPop.contacts} onClose={() => setListPop(null)} />
      )}
    </>
  );
}

/* Link Customers: rich multi-select + selected preview. */
function LinkCustomers({ consignee, linkedIds, origin, onBack, onMapped }: {
  consignee: ConsigneeLite & { db_id: number }; linkedIds: number[]; origin: string;
  onBack: () => void; onMapped: (linkedIds: number[]) => void;
}) {
  const toast = useToast();
  const [sel, setSel] = useState<string[]>([]);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  /* Server search (debounced; an older answer never replaces a newer one). Picked rows are kept so they
     stay listed after the search changes. */
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ rows: CuRow[]; total: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [kept, setKept] = useState<Map<string, CuRow>>(new Map());
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(() => {
      searchCustomers(q.trim(), origin)
        .then(r => { if (!cancelled) setFound(r); })
        .catch(() => { if (!cancelled) setFound({ rows: [], total: 0 }); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, q.trim() ? 300 : 0);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q, origin]);
  const intl = origin === 'international';
  /* Same-origin customers not linked to this consignee yet. */
  const results = (found?.rows ?? []).filter(c => isIndia(c.country) === !intl && !linkedIds.includes(c.db_id));
  const excluded = (found?.rows ?? []).length - results.length;
  const total = found ? Math.max(results.length, found.total - (q.trim() ? excluded : linkedIds.length)) : null;
  const available = [...sel.map(v => kept.get(v)).filter((c): c is CuRow => !!c), ...results.filter(c => !sel.includes(String(c.db_id)))];
  const picked = available.filter(c => sel.includes(String(c.db_id)));

  const options: MasterPickOption[] = available.map(c => {
    const st = statusOf(c);
    return {
      value: String(c.db_id), title: c.company || '—', initials: initials(c.company), code: c.id,
      meta: [
        { icon: ic(I.cat, 11), text: c.type },
        { icon: ic(I.pin, 11), text: [c.state, c.country].filter(Boolean).join(', ') },
        { icon: ic(I.user, 11), text: c.contact },
      ],
      status: { label: st, ok: st === 'Compliant' },
    };
  });
  const doMap = async () => {
    if (!sel.length) { setErr(true); return; }
    setBusy(true);
    try {
      /* One call for the whole pick — the API maps all or none (same client / branch / origin). */
      const r = await api.post(`/consignees/${consignee.db_id}/map-customer`, { customer_ids: picked.map(c => c.db_id) });
      const back = r.data?.data?.customers;
      toast.success(picked.length > 1 ? `${picked.length} customers mapped to ${consignee.company}` : `${picked[0].company} mapped to ${consignee.company}`);
      onMapped(Array.isArray(back) ? back.map((m: { id: number }) => Number(m.id)) : [...linkedIds, ...picked.map(c => c.db_id)]);
    } catch (e) {
      toast.error(`Could not map ${picked.length > 1 ? 'the customers' : picked[0]?.company ?? 'the customer'}`, mapErrorOf(e));
    } finally { setBusy(false); }
  };

  return (
    <MasterPopup
      size="form"
      width={900}
      icon={ic(I.link, 22)}
      title="Link Customers"
      sub={<>Link one or more {origin} customers to {consignee.company}</>}
      onClose={onBack}
      busy={busy}
      footerStart={<MasterPopupNote icon={ic(I.info, 13)}>Fields marked * are required</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onBack} disabled={busy}>{ic(I.back)}Back</MasterPopupButton>
        <MasterPopupButton primary onClick={doMap} busy={busy} disabled={!sel.length}>
          {ic(I.link, 13)}{busy ? 'Linking…' : picked.length > 1 ? `Link ${picked.length} Customers` : 'Link Customer'}
        </MasterPopupButton>
      </>}
    >
      <MasterPopupCard
        icon={ic(USERS)}
        title="Select Customers"
        sub={loading && total === null ? 'Loading customers…' : `${total ?? 0} ${origin} customer${total === 1 ? '' : 's'} available · already linked customers are hidden`}
      >
        <MasterField label="Customers" required error={err ? 'Select at least one customer to map' : undefined}>
          <MasterPicker
            options={options}
            selected={sel}
            onChange={v => {
              setErr(false); setSel(v);
              setKept(prev => { const m = new Map(prev); for (const c of available) if (v.includes(String(c.db_id))) m.set(String(c.db_id), c); return m; });
            }}
            onSearch={setQ}
            total={total}
            loading={loading}
            placeholder={`Select ${origin} customers`}
            groupTitle={`${origin === 'international' ? 'International' : 'Domestic'} Customers`}
            searchPlaceholder="Search by name, code, category, country or contact…"
            emptyHint="Select one or more customers to see their details here."
            emptyIcon={ic(USERS, 18)}
            noun="customer"
          />
        </MasterField>
      </MasterPopupCard>
    </MasterPopup>
  );
}
