import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { ic, I, mapErrorOf } from '../customer/CustomerConsigneesModal';
import DeleteConfirmModal from '../../../../components/ui/DeleteConfirmModal';
import { FLAG_ICON, flagKind, compliantOf, riskOf, isHighReg, PartyInfoPopup, dmy, parseDate, contactsOf, WA_GLYPH, type PartyContact, type FlagKind } from '../PartyListKit';
import { isDomesticCountry as isIndia, mailComposeLink } from '../partyOrigin';
import AddCustomerModalShimmer from '../customer/AddCustomerModalShimmer';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupSearch, MasterPopupAction, MasterPopupTableBox, MasterChoices, MasterChoice, MasterPopupEmpty,
  MasterTable, MasterPager, MasterField, MasterPicker, MkSr, MkCode, MkTag, MkStack, MkId, MkPill, MkBadge, MkEntity, MkPerson, MkLine, MkLineSep,
  MkDash, MkActions, MkAction, MkClip, MkLoc, type MasterColumn, type MkTone, type MasterPickOption,
} from '../../../../components/master-kit';

/* ══ Consignee › "Linked Customers" — same pop-up as Customer › "Map Consignee"
   (CustomerConsigneesModal, on the Master Kit), the other way round:
   1. Customers this consignee is linked to — search, pager, unmap.
   2. "How do you want to map?" — Add New Customer (customer form, mapped on save) or Link Existing Customers.
   3. "Map Customer" — multi-select of the same-origin customers not linked yet
      (one POST /consignees/{id}/map-customer with customer_ids[]). */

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

/* The Add Customer form downloads only when it is needed - warmed when the "How do you want to link?"
   step opens, so Continue shows it at once. */
const loadAddCustomer = () => import('../customer/AddCustomerModal');
const AddCustomerModal = lazy(loadAddCustomer);

const PAGE = 5;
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
const FLAG_TONE: Record<FlagKind, MkTone> = { gold: 'gold', star: 'teal', highrisk: 'amber', blacklisted: 'crimson' };
const segInfo = (sg: SegRow) => ({ name: sg.name, code: sg.code ?? '', reg: sg.regulatory_status ? (isHighReg(sg.regulatory_status) ? 'hi' as const : 'lo' as const) : null });
const BLDG = <><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="6" x2="9.01" y2="6" /><line x1="15" y1="6" x2="15.01" y2="6" /><line x1="9" y1="10" x2="9.01" y2="10" /><line x1="15" y1="10" x2="15.01" y2="10" /><line x1="9" y1="14" x2="9.01" y2="14" /><line x1="15" y1="14" x2="15.01" y2="14" /><path d="M10 22v-4h4v4" /></>;
const USERS = <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>;

export default function ConsigneeCustomersModal({ open, consignee, onClose, onChanged }: {
  open: boolean; consignee: ConsigneeLite | null; onClose: () => void; onChanged?: () => void;
}) {
  const toast = useToast();
  const [all, setAll] = useState<CuRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [linkedIds, setLinkedIds] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const [listPop, setListPop] = useState<{ kind: 'seg' | 'contact'; code: string; name: string; segs: ReturnType<typeof segInfo>[]; contacts: PartyContact[] } | null>(null);
  const [page, setPage] = useState(1);
  const [step, setStep] = useState<'list' | 'choose' | 'link'>('list');
  const [choice, setChoice] = useState<'new' | 'link'>('new');
  const [addOpen, setAddOpen] = useState(false);
  /* AddCustomerModal can report the same save more than once (save, then close) — map each new customer once. */
  const mappedNewRef = useRef<Set<number>>(new Set());
  const [unmap, setUnmap] = useState<CuRow | null>(null);
  const [unmapBusy, setUnmapBusy] = useState(false);

  const intl = !isIndia(consignee?.country);
  const origin = intl ? 'international' : 'domestic';

  /* This consignee's side only (origin): its linked customers and the ones it can link are all on it. */
  const loadAll = () => {
    setLoading(true);
    return api.get('/customers', { params: { tab: 'all', origin } })
      .then(r => setAll((Array.isArray(r.data?.data) ? r.data.data : []).map(toRow)))
      .catch(e => { setAll([]); toast.error('Failed to load customers', e?.response?.data?.message ?? 'Please try again.'); })
      .finally(() => setLoading(false));
  };
  /* Add New Customer — the new customer is mapped to this consignee as soon as the form saves it. */
  const mapNewCustomer = async (custId?: number | null) => {
    if (!custId || !consignee?.db_id || mappedNewRef.current.has(custId)) return;
    mappedNewRef.current.add(custId);
    try {
      const r = await api.post(`/consignees/${consignee.db_id}/map-customer`, { customer_ids: [custId] });
      const back = r.data?.data?.customers;
      setLinkedIds(prev => Array.isArray(back) ? back.map((m: { id: number }) => Number(m.id)) : [...prev, custId]);
      toast.success(`New customer mapped to ${consignee.company}`);
      onChanged?.();
    } catch (e: unknown) {
      mappedNewRef.current.delete(custId);
      toast.error('Customer saved but could not be mapped', `${mapErrorOf(e)} Map it from Link Existing Customers.`);
    }
    loadAll();
  };

  useEffect(() => {
    if (!open) { setQ(''); setPage(1); setStep('list'); setChoice('new'); setAddOpen(false); return; }
    setLinkedIds((consignee?.customers ?? []).map(c => Number(c.id)));
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, consignee?.db_id]);

  useEffect(() => {
    if (open && step === 'choose') loadAddCustomer().catch(() => { /* the form loads again when Continue opens it */ });
  }, [open, step]);

  const rows = useMemo(() => all.filter(c => linkedIds.includes(c.db_id)), [all, linkedIds]);
  /* Same-origin customers not linked to this consignee yet. */
  const available = useMemo(() => all
    .filter(c => isIndia(c.country) === !intl && !linkedIds.includes(c.db_id))
    .sort((a, b) => a.company.localeCompare(b.company)), [all, linkedIds, intl]);

  const ql = q.trim().toLowerCase();
  const filtered = useMemo(() => !ql ? rows : rows.filter(r =>
    [r.id, r.company, r.type, r.classification, r.segment, segsOf(r).map(s => `${s.code ?? ''} ${s.name}`).join(' '),
      r.country, r.state, r.city, r.contact, r.email, r.phone, statusOf(r)]
      .join(' ').toLowerCase().includes(ql)), [rows, ql]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const pg = Math.min(page, pages);
  const slice = filtered.slice((pg - 1) * PAGE, pg * PAGE);
  useEffect(() => { setPage(1); }, [ql]);

  if (!open || !consignee) return null;
  // Customer this consignee copied its profile from — tagged "Used for Consignee" (prototype cnu-tag--used).
  const sourceId = consignee.same_as_customer ? Number(consignee.customer_db_id ?? consignee.customers?.[0]?.id ?? 0) || null : null;

  const cols: MasterColumn<CuRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_, i) => <MkSr n={(pg - 1) * PAGE + i + 1} /> },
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
      render: r => {
        const fk = r.classification ? flagKind(r.classification) : null;
        return fk ? <MkPill tone={FLAG_TONE[fk]} icon={ic(FLAG_ICON[fk], 11)}><MkClip text={r.classification} max={10} /></MkPill> : <MkDash />;
      },
    },
    {
      key: 'loc', label: 'Location', width: 225, align: 'left',
      render: r => (isIndia(r.country)
        ? <MkLoc place={r.state || r.city || '—'} region="India" sub={r.pin ? `PIN ${r.pin}` : undefined} none="No PIN code" maxChars={14} />
        : (
          /* No icon tile in the popup (same as Map Consignee): country + code, state / ZIP under it. */
          <MkPerson title={r.country || '—'} maxChars={16} extra={r.iso ? <MkBadge title="Country code">{r.iso}</MkBadge> : undefined}>
            <MkLine icon={ic(I.pin, 11)}>{r.state || r.city ? <MkClip text={r.state || r.city} max={12} /> : '—'}<MkLineSep /><em>ZIP</em>{r.pin ? <MkClip text={r.pin} max={10} /> : '—'}</MkLine>
          </MkPerson>
        )),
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
        <MasterPopup
          size="list"
          width={1400}
          icon={ic(USERS, 22)}
          title="Linked Customers"
          sub={<>{consignee.company} · {consignee.id} · {origin} consignee</>}
          onClose={onClose}
          footerStart={<MasterPopupNote icon={ic(I.info, 13)}>Changes apply to <MkCode code={consignee.id} /> · only {origin} customers can be linked</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
            <MasterPopupButton primary onClick={onClose}>{ic(I.check)}Save Mapping</MasterPopupButton>
          </>}
        >
          <MasterPopupCard
            icon={ic(USERS)}
            title="Linked Customers"
            count={rows.length}
            sub="Customers this consignee receives goods for"
            actions={<>
              <MasterPopupSearch value={q} onChange={setQ} placeholder="Search customer, code, segment or country..." />
              <MasterPopupAction onClick={() => { setChoice('new'); setStep('choose'); }} disabled={!consignee.db_id}>{ic(I.plus, 13)}Link Customer</MasterPopupAction>
            </>}
          >
            {loading ? (
              <MasterPopupTableBox><ShimmerTable rows={3} cols={9} /></MasterPopupTableBox>
            ) : rows.length === 0 ? (
              <MasterPopupEmpty icon={ic(USERS)} title="No customers linked yet">
                Use <em>Link Customer</em> to add a new {origin} customer or link existing ones to {consignee.company}.
              </MasterPopupEmpty>
            ) : filtered.length === 0 ? (
              <MasterPopupEmpty>No linked customer matches “{q.trim()}”.</MasterPopupEmpty>
            ) : (
              <>
                <MasterPopupTableBox>
                  <MasterTable columns={cols} rows={slice} rowKey={r => r.db_id || r.id} empty="" />
                </MasterPopupTableBox>
                <MasterPager plain hideNavWhenSinglePage unit={filtered.length === 1 ? 'customer' : 'customers'} total={filtered.length} page={pg} pageSize={PAGE} onPage={setPage} />
              </>
            )}
          </MasterPopupCard>
        </MasterPopup>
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
                  loading ? 'Checking available customers…' : `${available.length} customer${available.length === 1 ? '' : 's'} available`]}
                disabled={!loading && available.length === 0}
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
          consignee={{ ...consignee, db_id: consignee.db_id }} linkedIds={linkedIds} origin={origin} available={available} loading={loading}
          onBack={() => setStep('choose')}
          onMapped={ids => { setLinkedIds(ids); setStep('list'); onChanged?.(); }}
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

/* Link Customers — the kit's rich multi-select + selected preview (same as Map Consignee › Link Existing). */
function LinkCustomers({ consignee, linkedIds, origin, available, loading, onBack, onMapped }: {
  consignee: ConsigneeLite & { db_id: number }; linkedIds: number[]; origin: string; available: CuRow[]; loading: boolean;
  onBack: () => void; onMapped: (linkedIds: number[]) => void;
}) {
  const toast = useToast();
  const [sel, setSel] = useState<string[]>([]);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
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
        <MasterPopupButton primary onClick={doMap} disabled={!sel.length || busy}>
          {ic(I.link, 13)}{busy ? 'Linking…' : picked.length > 1 ? `Link ${picked.length} Customers` : 'Link Customer'}
        </MasterPopupButton>
      </>}
    >
      <MasterPopupCard
        icon={ic(USERS)}
        title="Select Customers"
        sub={loading ? 'Loading customers…' : `${available.length} ${origin} customer${available.length === 1 ? '' : 's'} available · already linked customers are hidden`}
      >
        <MasterField label="Customers" required error={err ? 'Select at least one customer to map' : undefined}>
          <MasterPicker
            options={options}
            selected={sel}
            onChange={v => { setErr(false); setSel(v); }}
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
