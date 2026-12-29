/* Consignee mode of the Customer / Consignee form: linked-customer picker, Linked Customers and Same as Customer popups. */
import { useEffect, useRef, useState } from 'react';
import api from '../../../../api';
import {
  MasterChoice, MasterChoices, type MasterColumn, MasterField, TableFooter, type MasterPickOption, MasterPicker, MasterPopup,
  MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupInfo, MasterPopupInfoItem, MasterPopupNote,
  MasterPopupSearch, MasterPopupTableBox, MasterRadioList, type MasterRadioOption, MasterTable, MkAction, MkActions, MkBadge, MkClip,
  MkCode, MkDash, MkEntity, MkId, MkLine, MkPerson, MkPill, MkSr, MkStack, MkTag, MasterIcon,
} from '../../../../components/master-kit';
import { compliantOf, riskOf, isHighReg, PartyInfoPopup, WA_GLYPH, dmon, parseDate, contactsOf, type PartyContact, PartyFlagPill, PartyRegPill, useDocsPending, PartyCompliantPill, usePickDocsStatus } from '../PartyListKit';
import { isDomesticCountry, mailComposeLink } from '../partyOrigin';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { ic as cic, I as CI, PartyLocCell } from './CustomerConsigneesModal';
import { type LinkCust, type Origin } from './partyFormKit';

/* ═════ Consignee mode — linked customers ═════ */
const lcInitials = (n: string) => String(n || '?').split(/\s+/).filter(w => /\w/.test(w)).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
const lcStatus = (c: LinkCust) => compliantOf(c.classification || '', riskOf(c.risk));
export const LC_I = {
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
  truck: <><rect x="1" y="3" width="15" height="13" rx="1"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></>,
  copy:  <><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></>,
  link:  <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></>,
  unlink:<><path d="M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71"/><line x1="8" y1="2" x2="8" y2="5"/><line x1="2" y1="8" x2="5" y2="8"/><line x1="16" y1="19" x2="16" y2="22"/><line x1="19" y1="16" x2="22" y2="16"/></>,
  cat:   <><path d="M3 9l1-5h16l1 5"/><path d="M3 9h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/></>,
  pin:   MasterIcon.mapPin.paths,
  user:  MasterIcon.user.paths,
  check: MasterIcon.check.paths,
  search:<><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
  back:  <><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></>,
  next:  <><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></>,
  lock:  <><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></>,
  plus:  MasterIcon.plus.paths,
};
export const lcIc = (d: React.ReactNode, w = 14, sw = 2.2) => <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;

/* A customer as a row of the kit picker: name, code, type · place · contact, status. */
const lcOption = (c: LinkCust, tag?: MasterPickOption['tag']): MasterPickOption => ({
  value: String(c.db_id), title: c.name || '—', initials: lcInitials(c.name), code: c.id, tag,
  meta: [
    { icon: lcIc(LC_I.cat, 11), text: c.type },
    { icon: MasterIcon.mapPin(11), text: [c.state, c.country].filter(Boolean).join(', ') },
    { icon: MasterIcon.user(11), text: c.contact },
  ],
  status: { label: lcStatus(c), ok: lcStatus(c) === 'Compliant' },
});

/** Server search of the branch's customers of one origin: the first page of matches and the match count. */
export type CustomerSearch = (q: string, origin: Origin) => Promise<{ rows: LinkCust[]; total: number }>;

/* Same-origin customers matching the typed text, fetched from the server (debounced); never the whole master.
   `exclude` (already linked) is dropped from the rows and from the count. */
function useCustomerSearch(search: CustomerSearch, origin: Origin, exclude: number[] = []) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<{ rows: LinkCust[]; total: number } | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(() => {
      search(q.trim(), origin)
        .then(r => { if (!cancelled) setRes(r); })
        .catch(() => { if (!cancelled) setRes({ rows: [], total: 0 }); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, q.trim() ? 250 : 0);
    return () => { cancelled = true; clearTimeout(t); };
  }, [search, origin, q]);
  const domestic = origin === 'domestic';
  const rows = (res?.rows ?? []).filter(c => isDomesticCountry(c.country) === domestic && !exclude.includes(c.db_id));
  const excluded = (res?.rows ?? []).length - rows.length;
  const total = res ? Math.max(rows.length, res.total - (q.trim() ? excluded : exclude.length)) : null;
  return { setQ, rows, total, loading };
}

type SameAsSource = { code: string; name: string };

function useSameAsSources(ids: number[]) {
  const cache = useRef(new Map<number, SameAsSource[]>());
  const [, setTick] = useState(0);
  const missing = ids.filter(id => !cache.current.has(id)).sort((a, b) => a - b).join(',');
  useEffect(() => {
    if (!missing) return;
    const want = missing.split(',').map(Number);
    let alive = true;
    api.get('/consignees', { params: { same_as_customer: 'yes', customer_ids: want, per_page: 200 } })
      .then(r => {
        want.forEach(id => cache.current.set(id, []));
        for (const c of r.data?.data ?? []) cache.current.get(Number(c.customer_id))?.push({ code: String(c.id ?? ''), name: String(c.company ?? '') });
        if (alive) setTick(t => t + 1);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [missing]);
  return (id: number) => cache.current.get(id) ?? [];
}

/* Multi-select of same-origin customers. With primaryTag the first pick is tagged "Primary". */
function CustomerMultiPick({ results, total, onSearch, value, onChange, origin, loading, primaryTag = true }: {
  results: LinkCust[]; total: number | null; onSearch: (q: string) => void;
  value: LinkCust[]; onChange: (v: LinkCust[]) => void; origin: Origin; loading?: boolean; primaryTag?: boolean;
}) {
  const word = origin === 'international' ? 'international' : 'domestic';
  /* The picks stay listed (and shown as chips) even when the current search no longer returns them. */
  const options = [...value, ...results.filter(c => !value.some(v => v.db_id === c.db_id))];
  const byId = new Map(options.map(c => [String(c.db_id), c]));
  /* The list rows carry their Same-as consignees (same_as_src); only rows without them fall back to /consignees. */
  const fetchedSources = useSameAsSources(options.filter(c => c.sameAsCount > 0 && !c.sameAsSources).map(c => c.db_id));
  const sourcesOf = (id: number) => byId.get(String(id))?.sameAsSources ?? fetchedSources(id);
  const docsStatus = usePickDocsStatus('customer', value.map(c => c.db_id));
  const usedTag = (c: LinkCust): MasterPickOption['tag'] => {
    const src = sourcesOf(c.db_id);
    return src.length
      ? { label: `Used for Consignee – ${src[0].code}${src.length > 1 ? ` +${src.length - 1}` : ''}`, tone: 'amber', icon: lcIc(LC_I.copy, 10), title: `Already used as the Same as Customer source for ${src.map(s => `${s.code} ${s.name}`.trim()).join(', ')} — can only be linked` }
      : { label: 'Used for Consignee', tone: 'amber', icon: lcIc(LC_I.copy, 10), title: 'Already the Same as Customer source of another consignee — can only be linked' };
  };
  const opts = options.map(c => ({
    ...lcOption(c,
      primaryTag && value[0]?.db_id === c.db_id ? { label: 'Primary', icon: MasterIcon.check(10), title: 'The first customer picked is the primary' }
        : c.sameAsCount > 0 ? usedTag(c)
          : undefined),
    status: docsStatus(c.db_id, lcStatus(c)),
  }));
  return (
    <MasterPicker
      options={opts}
      selected={value.map(c => String(c.db_id))}
      onChange={v => onChange(v.map(id => byId.get(id)).filter((c): c is LinkCust => !!c))}
      onSearch={onSearch}
      total={total}
      loading={loading}
      placeholder={`Select ${word} customers`}
      groupTitle={`${origin === 'international' ? 'International' : 'Domestic'} Customers`}
      searchPlaceholder="Search by name, code, category, country or contact…"
      emptyHint="Select one or more customers to see their details here."
      emptyIcon={lcIc(LC_I.users, 18)}
      noun="customer"
    />
  );
}

/* Add Consignee — step 1: choose the customers this consignee is mapped to (first = primary). */
export function CustomerPickStep({ origin, search, onBack, onCancel, onContinue }: {
  origin: Origin; search: CustomerSearch; onBack: () => void; onCancel: () => void; onContinue: (rows: LinkCust[]) => void;
}) {
  const [sel, setSel] = useState<LinkCust[]>([]);
  const word = origin === 'international' ? 'international' : 'domestic';
  const found = useCustomerSearch(search, origin);
  return (
    <MasterPopup className="pty-grad" size="form" width={900} zIndex={10000} icon={lcIc(LC_I.truck, 22)} title="Add Consignee" sub={`Select the customers you want to map this ${word} consignee to`} onClose={onCancel}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked * are required</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onBack}>{lcIc(LC_I.back, 14)}Back</MasterPopupButton>
        <MasterPopupButton primary disabled={!sel.length} onClick={() => onContinue(sel)}>Continue{lcIc(LC_I.next, 14)}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={lcIc(LC_I.users, 14)} title="Select Customers" sub={`Showing ${word} customers only · the consignee is linked to every selected customer · the first one is the primary`}>
        <MasterField label="Customers" required>
          <CustomerMultiPick results={found.rows} total={found.total} onSearch={found.setQ} value={sel} onChange={setSel} origin={origin} loading={found.loading} />
        </MasterField>
      </MasterPopupCard>
    </MasterPopup>
  );
}

const LC_PAGE = 5;
const LC_USERS = <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>;
const lcSeg = (s: LinkCust['segments'][number]) => ({ name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' as const : 'lo' as const) : null });

/* Consignee header > Linked Customers: view, link more (same origin), unlink; saved with the consignee.
   z 10000 = the form layer; its own steps and "+N more" lists open above it. */
export function LinkedCustomersPop({ origin, linked, search, sameAsId, consigneeCode, onLink, onUnlink, onAddNew, onClose }: {
  origin: Origin; linked: LinkCust[]; search: CustomerSearch; sameAsId: number | null; consigneeCode: string;
  onLink: (rows: LinkCust[]) => void; onUnlink: (id: number) => void; onAddNew: () => void; onClose: () => void;
}) {
  /* Link Customer: "How do you want to link?" (Add New / Link Existing), then the picker. */
  const [step, setStep] = useState<'choose' | 'link' | null>(null);
  const [choice, setChoice] = useState<'new' | 'link'>('new');
  const [sel, setSel] = useState<LinkCust[]>([]);
  const [q, setQ] = useState('');
  const word = origin === 'international' ? 'international' : 'domestic';
  const found = useCustomerSearch(search, origin, linked.map(l => l.db_id));
  const pendingOf = useDocsPending('customer', linked.map(l => l.db_id));
  const availN = found.total ?? 0;
  const ql = q.trim().toLowerCase();
  const rows = linked.filter(c => !ql || [c.id, c.name, c.type, c.classification, c.country, c.state, c.contact, c.segments.map(s => `${s.code ?? ''} ${s.name}`).join(' ')].join(' ').toLowerCase().includes(ql));
  const [page, setPage] = useState(1);
  const [listPop, setListPop] = useState<{ kind: 'seg' | 'contact'; code: string; name: string; segs: ReturnType<typeof lcSeg>[]; contacts: PartyContact[] } | null>(null);
  const pages = Math.max(1, Math.ceil(rows.length / LC_PAGE));
  const pg = Math.min(page, pages);
  const slice = rows.slice((pg - 1) * LC_PAGE, pg * LC_PAGE);

  const cols: MasterColumn<LinkCust>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_, i) => <MkSr n={(pg - 1) * LC_PAGE + i + 1} /> },
    { key: 'code', label: 'Customer Code', width: 110, render: c => <MkCode code={c.id} date={dmon(parseDate(c.raw?.created_at ?? c.raw?.createdAt))} dateTitle="Customer created on" /> },
    {
      key: 'name', label: 'Customer', width: 255, align: 'left', indent: true,
      render: c => (
        <MkEntity icon={MasterIcon.building(15, 2.2)} title={c.name || '—'} maxChars={20}>
          {c.type && <MkPill tone="teal" dot type title={c.type}>{c.type}</MkPill>}
          {(c.state || c.country) && <MkLine teal icon={MasterIcon.mapPin(11)}><MkClip text={[c.state, c.country].filter(Boolean).join(', ')} max={22} /></MkLine>}
          {sameAsId === c.db_id
            ? <MkPill tone="amber" icon={lcIc(LC_I.copy, 10)} title={`Used as the Same as Customer source for ${consigneeCode}`}>Used for Consignee – {consigneeCode}</MkPill>
            : c.sameAsCount > 0 && <MkPill tone="amber" icon={lcIc(LC_I.copy, 10)} title="Already the Same as Customer source of another consignee">Used for another consignee{c.sameAsCount > 1 ? ` +${c.sameAsCount - 1}` : ''}</MkPill>}
        </MkEntity>
      ),
    },
    {
      key: 'seg', label: 'Customer Segment', width: 145,
      render: c => {
        const seg = c.segments[0];
        if (!seg) return <MkDash />;
        const info = lcSeg(seg);
        return (
          <MkStack>
            <MkTag title={seg.name}>{seg.name}</MkTag>
            {seg.code && <MkId>{seg.code}</MkId>}
            {info.reg && <PartyRegPill reg={info.reg} />}
            {c.segments.length > 1 && (
              <MkBadge title={`View all ${c.segments.length} segments`} onClick={() => setListPop({ kind: 'seg', code: c.id, name: c.name, segs: c.segments.map(lcSeg), contacts: [] })}>+{c.segments.length - 1} more</MkBadge>
            )}
          </MkStack>
        );
      },
    },
    {
      key: 'flag', label: 'Classification & Flags', width: 165,
      render: c => <PartyFlagPill flag={c.classification} />,
    },
    {
      key: 'loc', label: 'Location', width: 225, align: 'left',
      render: c => <PartyLocCell country={c.country} iso={c.raw?.country_iso ? String(c.raw.country_iso) : undefined} place={c.state || c.city} pin={c.pin} />,
    },
    {
      key: 'contact', label: 'Contact Person', width: 180, align: 'left',
      render: c => {
        if (!c.contact && !c.phone && !c.email) return <MkDash />;
        const cs = contactsOf(c.raw ?? {});
        return (
          <MkPerson title={c.contact || '—'} maxChars={20}
            extra={cs.length > 1 ? <MkBadge tone="teal" title={`View all ${cs.length} contacts`} onClick={() => setListPop({ kind: 'contact', code: c.id, name: c.name, segs: [], contacts: cs })}>+{cs.length - 1}</MkBadge> : undefined}>
            {c.phone && (c.raw?.whatsapp === 'Yes'
              ? <MkLine whatsapp icon={WA_GLYPH} title="WhatsApp enabled">{c.phone}</MkLine>
              : <MkLine icon={cic(CI.phone, 11)}>{c.phone}</MkLine>)}
            {c.email && <MkLine icon={cic(CI.mail, 11)}><a {...mailComposeLink(c.email)}><MkClip text={c.email} max={20} /></a></MkLine>}
          </MkPerson>
        );
      },
    },
    { key: 'comp', label: 'Compliant Status', width: 130, render: c => <PartyCompliantPill status={lcStatus(c)} pending={pendingOf(c.db_id)} /> },
    {
      key: 'act', label: 'Action', width: 70,
      render: c => {
        const lock = sameAsId === c.db_id ? 'This customer is the Same as Customer source — turn Same as Customer off first'
          : linked.length === 1 ? 'A consignee must stay linked to at least one customer' : '';
        return <MkActions><MkAction soft icon={lcIc(LC_I.unlink, 15)} label={lock || 'Unlink Customer'} disabled={!!lock} onClick={() => onUnlink(c.db_id)} /></MkActions>;
      },
    },
  ];

  return (
    <>
      <MasterPopup size="list" formHeader width={1400} className="pty-grad" zIndex={10000} icon={lcIc(LC_USERS, 22)} title="Linked Customers" sub={`Customers linked to this ${word} consignee`} onClose={onClose}
        footerStart={<MasterPopupNote icon={MasterIcon.info()}>Changes apply to <MkCode code={consigneeCode} /> · only {word} customers can be linked</MasterPopupNote>}
        footer={<>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.2)}Save Mapping</MasterPopupButton>
        </>}>
        <MasterPopupCard icon={lcIc(LC_USERS, 14)} title="Linked Customers" count={linked.length} sub="Customers this consignee receives goods for"
          actions={<>
            <MasterPopupSearch value={q} onChange={v => { setQ(v); setPage(1); }} placeholder="Search customer, code, segment or country..." />
            <MasterPopupAction onClick={() => { setSel([]); setChoice('new'); setStep('choose'); }}>{MasterIcon.plus(13, 2.2)}Link Customer</MasterPopupAction>
          </>}>
          {linked.length === 0 ? (
            <MasterPopupEmpty icon={lcIc(LC_USERS, 22)} title="No customers linked yet">
              Use <em>Link Customer</em> to add a new {word} customer or link existing ones.
            </MasterPopupEmpty>
          ) : rows.length === 0 ? (
            <MasterPopupEmpty>No linked customer matches “{q.trim()}”.</MasterPopupEmpty>
          ) : (
            <>
              <MasterPopupTableBox>{slice.some(c => pendingOf(c.db_id) === null) ? <ShimmerTable rows={slice.length} cols={cols.length} /> : <MasterTable columns={cols} rows={slice} rowKey={c => c.db_id} empty="" />}</MasterPopupTableBox>
              <TableFooter plain unit={rows.length === 1 ? 'customer' : 'customers'} total={rows.length} page={pg} pageSize={LC_PAGE} onPage={setPage} />
            </>
          )}
        </MasterPopupCard>
      </MasterPopup>

      {listPop && (
        <PartyInfoPopup kind={listPop.kind} who="Customer" code={listPop.code} name={listPop.name} domestic={origin === 'domestic'}
          segs={listPop.segs} contacts={listPop.contacts} onClose={() => setListPop(null)} zIndex={10020} />
      )}

      {step === 'choose' && (
        <MasterPopup className="pty-grad" size="form" width={900} zIndex={10010} icon={lcIc(LC_I.users, 22)} title="Link Customer" sub={<>{consigneeCode} · add a new customer or link existing ones</>} onClose={() => setStep(null)}
          footerStart={<MasterPopupNote icon={MasterIcon.info()}>Customers are linked to consignees of the same origin</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={() => setStep(null)}>{lcIc(LC_I.back, 14)}Back</MasterPopupButton>
            <MasterPopupButton primary onClick={() => {
              if (choice === 'link') { setStep('link'); return; }
              setStep(null); onAddNew();
            }}>Continue{lcIc(LC_I.next, 14)}</MasterPopupButton>
          </>}>
          <MasterPopupCard icon={lcIc(LC_I.users, 14)} title="How do you want to link?" sub="Choose how the customer for this consignee should be added">
            <MasterChoices>
              <MasterChoice icon={MasterIcon.plus(20, 2.2)} tag="Create" title="Add New Customer"
                desc={`Create a new ${word} customer — it is linked to this consignee as soon as it is saved.`}
                points={['Full customer form · stage 1 & 2', 'Linked to this consignee on save', 'Saved to the customer master']}
                selected={choice === 'new'} onSelect={() => setChoice('new')} />
              <MasterChoice icon={lcIc(LC_I.link, 20)} tag="Link" title="Link Existing Customers"
                desc={`Pick one or more existing ${word} customers and link them to this consignee.`}
                points={['Multi-select from the customer master', `Only ${word} customers not yet linked`, found.loading && found.total == null ? 'Counting customers…' : `${availN} customer${availN === 1 ? '' : 's'} available`]}
                disabled={!found.loading && availN === 0} selected={choice === 'link'} onSelect={() => setChoice('link')} />
            </MasterChoices>
          </MasterPopupCard>
        </MasterPopup>
      )}
      {step === 'link' && (
        <MasterPopup className="pty-grad" size="form" width={900} zIndex={10010} icon={lcIc(LC_I.link, 22)} title="Link Customers" sub={`Link one or more ${word} customers to this consignee`} onClose={() => setStep(null)}
          footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked * are required</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={() => setStep('choose')}>{lcIc(LC_I.back, 14)}Back</MasterPopupButton>
            <MasterPopupButton primary disabled={!sel.length} onClick={() => { onLink(sel); setSel([]); setStep(null); }}>
              {lcIc(LC_I.link, 14)}{sel.length > 1 ? `Link ${sel.length} Customers` : 'Link Customer'}
            </MasterPopupButton>
          </>}>
          <MasterPopupCard icon={lcIc(LC_I.users, 14)} title="Select Customers" sub={`${availN} ${word} customer${availN === 1 ? '' : 's'} available · already linked customers are hidden`}>
            <MasterField label="Customers" required>
              <CustomerMultiPick results={found.rows} total={found.total} onSearch={found.setQ} value={sel} onChange={setSel} origin={origin} loading={found.loading} primaryTag={false} />
            </MasterField>
          </MasterPopupCard>
        </MasterPopup>
      )}
    </>
  );
}

/* Consignee header › Same as Customer — copy a linked customer's details + addresses / contacts. */
export function SameAsPop({ linked, sameAsId, ownSourceId, busy, onApply, onTurnOff, onManage, onClose }: {
  linked: LinkCust[]; sameAsId: number | null; ownSourceId: number | null; busy: boolean;
  onApply: (id: number) => void; onTurnOff: () => void; onManage: () => void; onClose: () => void;
}) {
  const usedElsewhere = (c: LinkCust) => c.sameAsCount > 0 && c.db_id !== ownSourceId;
  const free = linked.filter(c => !usedElsewhere(c));
  const [pick, setPick] = useState<number | null>(sameAsId ?? (free.length === 1 ? free[0].db_id : null));
  const docsStatus = usePickDocsStatus('customer', linked.map(c => c.db_id));
  /* Rows: category · place · "N addresses & contacts" (the contact name when the count is unknown). */
  const options: MasterRadioOption[] = linked.map(c => {
    const used = usedElsewhere(c);
    const nAddr = Array.isArray(c.raw?.locations) ? c.raw.locations.length : 0;
    return {
      value: String(c.db_id), title: c.name, initials: lcInitials(c.name), code: c.id,
      meta: [
        { icon: lcIc(LC_I.cat, 11), text: c.type || '—' },
        { icon: MasterIcon.mapPin(11), text: [c.state, c.country].filter(Boolean).join(', ') || '—' },
        nAddr ? { icon: lcIc(LC_I.users, 11), text: `${nAddr} address${nAddr === 1 ? '' : 'es'} & contact${nAddr === 1 ? '' : 's'}` } : { icon: MasterIcon.user(11), text: c.contact || '—' },
      ],
      status: docsStatus(c.db_id, lcStatus(c)),
      badges: [
        ...(used ? [{ label: 'Used for another consignee', tone: 'amber' as const, icon: lcIc(LC_I.copy, 10) }, { label: 'Link only', tone: 'dashed' as const }] : []),
        ...(sameAsId === c.db_id ? [{ label: 'Current source', tone: 'dashed' as const }] : []),
      ],
      locked: used ? 'Already used as the Same as Customer source of another consignee — link only' : undefined,
    };
  });
  return (
    <MasterPopup className="pty-grad" size="form" zIndex={10010} busy={busy} icon={lcIc(LC_I.copy, 22)} title="Same as Customer" sub="Copy a linked customer's details into this consignee" onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Only linked customers are listed ·<button type="button" onClick={onManage}>Manage linked customers</button></MasterPopupNote>}
      footer={<>
        {sameAsId && <MasterPopupButton onClick={onTurnOff} disabled={busy}>Turn off</MasterPopupButton>}
        <MasterPopupButton onClick={onClose} disabled={busy}>Cancel</MasterPopupButton>
        <MasterPopupButton primary disabled={!pick || busy} onClick={() => pick && onApply(pick)}>{lcIc(LC_I.copy, 14)}{busy ? 'Copying…' : 'Apply Customer Details'}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={lcIc(LC_I.copy, 14)} title="Select Linked Customer" sub="Choose whose details should be copied into this consignee">
        {!linked.length ? (
          <MasterPopupEmpty icon={lcIc(LC_I.users, 22)} title="No customers are linked to this consignee yet">
            Use <em>Manage linked customers</em> to link one first.
          </MasterPopupEmpty>
        ) : (
          <>
            <MasterRadioList ariaLabel="Linked customer to copy from" options={options} value={pick ? String(pick) : null} onChange={v => setPick(Number(v))} />
            {!free.length && (
              <MasterPopupInfo title="Nothing to copy" icon={MasterIcon.info()}>
                <span className="mk-pop-info__i">Every linked customer has already been used to create another consignee. They stay linked, but their details can't be copied — fill the details manually or link another customer.</span>
              </MasterPopupInfo>
            )}
          </>
        )}
        <MasterPopupInfo title="What will be copied" icon={MasterIcon.info()} note="Existing consignee values will be replaced and stay editable.">
          <MasterPopupInfoItem tone="ok" label="Copied">All text fields, addresses &amp; contact persons.</MasterPopupInfoItem>
          <MasterPopupInfoItem tone="ok" label="Shared">Documents &amp; business cards — they come from the customer; manage them there.</MasterPopupInfoItem>
        </MasterPopupInfo>
      </MasterPopupCard>
    </MasterPopup>
  );
}
