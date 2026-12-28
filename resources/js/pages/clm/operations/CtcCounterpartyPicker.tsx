import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupSearch, MasterIcon, MasterHeaderButton, MasterPicker,
} from '../../../components/master-kit';
import api from '../../../api';
import { Shimmer } from '../../../components/ui/Shimmer';
import { IC } from './ctcListKit';
import './ctc.css';

type PartyKind = 'buyer' | 'consignee' | 'supplier';

export type CtcPickedParty = {
  name: string; initials: string; country: string; phone: string; email: string; grad: string;
  badge: string; referred: string; sourceType: string; sourceId: string; sourceDbId: number;
  /** Customer / supplier type from the master (e.g. Wholesaler), when the list sends it. */
  category?: string;
  /** The party's contact person who signs this contract (receives the e-sign link). */
  contact?: CtcPartyContact;
};

export type CtcPartyContact = { name: string; email?: string; phone?: string; designation?: string };
type MasterContact = { name?: string | null; email?: string | null; phone?: string | null; designation?: string | null; is_primary?: boolean };
const contactIni = (s: string) => String(s || '').trim().split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase() || '—';

export type CtcCounterpartyPickerProps = {
  code?: string;
  usedTypes?: string[];
  taken?: { buyer?: string; consignee?: string };
  initial?: CtcPickedParty | null;
  zIndex?: number;
  onClose: () => void;
  onPick: (party: CtcPickedParty) => void;
};

type Entry = {
  id: string; dbId: number; name: string; initials: string; country: string; phone: string; email: string; grad: string;
  /** Second line, as in the prototype: party type, state + country, contact person (when the list sends them). */
  type?: string; state?: string; contact?: string;
};

const KINDS: PartyKind[] = ['buyer', 'supplier', 'consignee'];
const LABEL: Record<PartyKind, [string, string]> = { buyer: ['Customer', 'Customers'], supplier: ['Supplier', 'Suppliers'], consignee: ['Consignee', 'Consignees'] };
const SUGGEST: Record<PartyKind, string[]> = {
  buyer: ['the Buyer', 'the Customer', 'the Purchaser', 'Party A'],
  supplier: ['the Seller', 'the Supplier', 'the Vendor', 'Party B'],
  consignee: ['the Consignee', 'the Receiver', 'the Distributor', 'Party C'],
};
const GRADS = ['#22d3ee,#0891b2', '#38bdf8,#0284c7', '#2dd4bf,#0d9488', '#67e8f9,#0e7490', '#5eead4,#0f766e'];
const REF_MAX = 80;

const svg = (d: ReactNode, w = 2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const KIND_ICON: Record<PartyKind, ReactNode> = {
  buyer: svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  supplier: svg(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>),
  consignee: svg(<><path d="M3 21V9l9-6 9 6v12" /><path d="M9 21v-7h6v7" /></>),
};
const GLOBE = svg(<><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>);
const COPY = svg(<><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>, 2.2);
const TYPE_IC = svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><line x1="3" y1="9" x2="21" y2="9" /></>);
const PIN = svg(<><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>);
const USER = svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>);
const MAIL = svg(<><rect x="2" y="4" width="20" height="16" rx="2" /><polyline points="22 6 12 13 2 6" /></>);
const PHONE = svg(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />);
const NEXT = svg(<polyline points="9 18 15 12 9 6" />, 2.6);
const PREV = svg(<polyline points="15 18 9 12 15 6" />, 2.6);
const TICK = svg(<polyline points="20 6 9 17 4 12" />, 3);

const isDomestic = (country?: string | null): boolean => (country ?? '').trim().toLowerCase() === 'india';
const has = (v?: string) => !!v && v !== '—';
const initialsOf = (name: string): string => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '—';
/** A place may come as a name or as { name }. */
const nameOf = (v: unknown): string => (typeof v === 'string' ? v : (v && typeof v === 'object' && 'name' in v ? String((v as { name?: unknown }).name ?? '') : ''));
const entry = (name: unknown, country: unknown, phone: unknown, email: unknown, id: unknown, i: number, dbId?: unknown, more?: { type?: unknown; state?: unknown; contact?: unknown }): Entry => ({
  id: String(id ?? i), dbId: Number(dbId ?? 0), name: String(name || '—'), initials: initialsOf(String(name || '')),
  country: nameOf(country) || '—', phone: String(phone || '—'), email: String(email || '—'), grad: GRADS[i % GRADS.length],
  type: nameOf(more?.type) || undefined, state: nameOf(more?.state) || undefined, contact: nameOf(more?.contact) || undefined,
});
/** Customer / consignee light row: type, state and contact person are read when the backend sends them. */
const partyMore = (x: Record<string, unknown>) => ({ type: x.type ?? x.category ?? x.customer_type, state: x.state, contact: x.contact_person ?? x.cp_name });

/* One row. Memoised: picking a row redraws only the old and the new pick, not all of them (was ~1s with 1,000+). */
const PickRow = memo(function PickRow({ p, picked, onPick, usedFor }: { p: Entry; picked: boolean; onPick?: (p: Entry) => void; usedFor?: string[] }) {
  const click = onPick ? () => onPick(p) : undefined;
  return (
    <div className={`ccp-row${picked ? ' is-on' : ''}${click ? '' : ' is-static'}`} role={click ? 'radio' : undefined} aria-checked={click ? picked : undefined}
      tabIndex={click ? 0 : undefined} onClick={click} onKeyDown={click ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); click(); } } : undefined}>
      {click && <span className="ccp-radio" />}
      <span className="ccp-av">{p.initials}</span>
      <div className="ccp-main">
        <div className="ccp-l1"><span className="ccp-code">{p.id}</span><b title={p.name}>{p.name}</b>
          {usedFor?.length ? <span className="ccp-use" title={`Already used as the Same as Customer source for ${usedFor.join(', ')}`}>{COPY}Used for Consignee – {usedFor[0]}{usedFor.length > 1 ? ` +${usedFor.length - 1}` : ''}</span> : null}</div>
        <div className="ccp-l2">
          {/* Prototype: type · state, country · contact person. Email / phone only when the list has no contact person. */}
          {p.type && <><span title={p.type}>{TYPE_IC}{p.type}</span><i /></>}
          <span>{PIN}{[p.state, has(p.country) ? p.country : ''].filter(Boolean).join(', ') || 'No location'}</span>
          {p.contact
            ? <><i /><span title={p.contact}>{USER}{p.contact}</span></>
            : <>
              {has(p.email) && <><i /><span title={p.email}>{MAIL}{p.email}</span></>}
              {has(p.phone) && <><i /><span>{PHONE}{p.phone}</span></>}
            </>}
        </div>
      </div>
      <span className="ccp-scope">{GLOBE}{isDomestic(p.country) ? 'Domestic' : 'International'}</span>
    </div>
  );
});

/* Rows drawn at first, and added each time the list scrolls near its end. */
const ROWS_STEP = 100;

export default function CtcCounterpartyPicker({ code, usedTypes = [], taken = {}, initial = null, zIndex, onClose, onPick }: CtcCounterpartyPickerProps) {
  const initialKind = initial && (KINDS as string[]).includes(initial.sourceType) ? initial.sourceType as PartyKind : null;
  const used = new Set(usedTypes.map(s => s.toLowerCase()));
  const [kind, setKind] = useState<PartyKind>(initialKind ?? KINDS.find(k => !used.has(k)) ?? 'buyer');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Entry | null>(initial
    ? { id: String(initial.sourceId), dbId: initial.sourceDbId, name: initial.name, initials: initial.initials, country: initial.country, phone: initial.phone, email: initial.email, grad: initial.grad, type: initial.category }
    : null);
  const [step, setStep] = useState<1 | 2>(initial ? 2 : 1);
  const [referred, setReferred] = useState(initial?.referred ?? '');
  /* Signing contact person: the selected party's contacts from its master; the primary one is picked by default. */
  const [contacts, setContacts] = useState<CtcPartyContact[] | null>(null);
  const [contactIdx, setContactIdx] = useState<number | null>(null);
  const [contactErr, setContactErr] = useState(false);
  const selKey = selected ? `${kind}:${selected.id}` : '';
  useEffect(() => {
    setContacts(null); setContactIdx(null); setContactErr(false);
    if (step !== 2 || !selected) return;
    let alive = true;
    api.get<{ data?: MasterContact[] }>('/clm/ctc-contracts/contact-persons', { params: { type: kind, id: selected.id } })
      .then(({ data }) => {
        if (!alive) return;
        const raw = (data?.data ?? []).filter(c => c.name || c.email);
        const list: CtcPartyContact[] = raw.map(c => ({ name: String(c.name || c.email || ''), email: c.email ? String(c.email) : undefined, phone: c.phone ? String(c.phone) : undefined, designation: c.designation ? String(c.designation) : undefined }));
        setContacts(list);
        // Editing: keep the saved contact; else the master's primary contact with an email, else the first with one.
        const keep = initial?.contact && String(initial.sourceId) === selected.id
          ? list.findIndex(c => (initial.contact?.email && c.email === initial.contact.email) || c.name === initial.contact?.name) : -1;
        const prim = raw.findIndex(c => c.is_primary && c.email);
        const first = list.findIndex(c => c.email);
        const i = keep >= 0 ? keep : prim >= 0 ? prim : first;
        setContactIdx(i >= 0 ? i : null);
      })
      .catch(() => { if (alive) setContacts([]); });
    return () => { alive = false; };
  }, [step, selKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const contact = contactIdx != null && contacts ? contacts[contactIdx] : undefined;
  const contactMissing = !!contacts && contacts.length > 0 && (!contact || !contact.email);
  const [dir, setDir] = useState<Record<PartyKind, Entry[]>>({ buyer: [], consignee: [], supplier: [] });
  const [ready, setReady] = useState<Record<PartyKind, boolean>>({ buyer: false, consignee: false, supplier: false });
  // Customer name -> code of its "Same as Customer" consignee, for the "Used for Consignee" badge.
  const [usedAs, setUsedAs] = useState<Map<string, string[]>>(new Map());

  const norm = (s: string) => s.trim().toLowerCase();

  useEffect(() => {
    let alive = true;
    const rowsOf = (d: unknown): Record<string, unknown>[] => (Array.isArray(d) ? d as Record<string, unknown>[] : ((d as { data?: unknown })?.data as Record<string, unknown>[] ?? []));
    const settle = (k: PartyKind, rows: Entry[]) => { if (alive) { setDir(p => ({ ...p, [k]: rows })); setReady(p => ({ ...p, [k]: true })); } };
    const done = (k: PartyKind) => () => { if (alive) setReady(p => ({ ...p, [k]: true })); };
    api.get('/customers', { params: { light: 1 } })
      .then(r => settle('buyer', rowsOf(r.data).map((x, i) => entry(x.company ?? x.company_name, x.country, x.phone, x.email, x.id, i, x.db_id ?? x.id, partyMore(x)))))
      .catch(done('buyer'));
    // One request, split here: "Same as Customer" consignees are the customer itself, so they are not offered
    // as consignees (the backend refuses them too); they only mark their customer "Used for Consignee".
    api.get('/consignees', { params: { light: 1 } })
      .then(r => {
        const rows = rowsOf(r.data);
        if (alive) {
          const m = new Map<string, string[]>();
          rows.filter(x => x.same_as_customer).forEach(x => {
            const k = String(x.company ?? x.company_name ?? '').trim().toLowerCase();
            m.set(k, [...(m.get(k) ?? []), String(x.id ?? '')]);
          });
          setUsedAs(m);
        }
        settle('consignee', rows.filter(x => !x.same_as_customer)
          .map((x, i) => entry(x.company ?? x.company_name, x.country, x.phone, x.email, x.id, i, x.db_id ?? x.id, partyMore(x))));
      })
      .catch(done('consignee'));
    api.get('/vendors', { params: { light: 1 } })
      .then(r => settle('supplier', rowsOf(r.data).map((x, i) => {
        const a = (x.primaryAddress ?? x.primary_address) as Record<string, unknown> | undefined;
        const ac = a?.country as { name?: string } | string | null | undefined;
        const country = (typeof ac === 'object' && ac ? ac.name : (typeof ac === 'string' ? ac : undefined)) ?? (x.country as string | undefined);
        return entry(x.company_name ?? x.vendor_name, country ?? a?.city, a?.contact_no ?? x.mobile, x.primary_email ?? a?.email, x.vendor_code ?? x.id, i, x.db_id ?? x.id,
          { type: x.vendor_type ?? x.type, state: a?.state ?? x.state, contact: a?.contact_name ?? x.contact_person });
      })))
      .catch(done('supplier'));
    return () => { alive = false; };
  }, []);

  const pickable = (k: PartyKind): Entry[] => {
    // The same party can't be both the customer and the consignee of one contract.
    const excluded = k === 'buyer' ? taken.consignee : k === 'consignee' ? taken.buyer : undefined;
    return dir[k].filter(p => {
      if (excluded && norm(p.name) === norm(excluded)) return false;
      return true;
    });
  };
  const all = pickable(kind);
  const q = norm(search);
  const shown = q ? all.filter(p => [p.name, p.id, p.email, p.country, p.phone, p.type, p.state, p.contact].join(' ').toLowerCase().includes(q)) : all;
  const groups: [string, Entry[]][] = [
    [`Domestic ${LABEL[kind][1]}`, shown.filter(p => isDomestic(p.country))],
    [`International ${LABEL[kind][1]}`, shown.filter(p => !isDomestic(p.country))],
  ];
  const loading = !ready[kind];
  /* Only the first `limit` rows are drawn (in group order); scrolling near the end of the list adds ROWS_STEP more. */
  const [limit, setLimit] = useState(ROWS_STEP);
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { setLimit(ROWS_STEP); if (listRef.current) listRef.current.scrollTop = 0; }, [kind, q]);
  let left = limit;
  const drawn = groups.map(([label, rows]) => { const take = rows.slice(0, Math.max(0, left)); left -= take.length; return [label, rows, take] as const; });
  const onListScroll = () => {
    const el = listRef.current;
    if (el && limit < shown.length && el.scrollTop + el.clientHeight > el.scrollHeight - 400) setLimit(l => l + ROWS_STEP);
  };
  const one = LABEL[kind][0];

  const pickKind = (k: PartyKind) => { if (used.has(k)) return; setKind(k); setSearch(''); setSelected(null); };
  const next = () => { if (!selected) return; setReferred(r => r || selected.name); setStep(2); };
  const add = () => {
    if (!selected || !referred.trim()) return;
    if (contacts === null || contactMissing) { setContactErr(true); return; }
    onPick({
      name: selected.name, initials: selected.initials, country: selected.country, phone: selected.phone, email: selected.email, grad: selected.grad,
      badge: kind.toUpperCase(), referred: referred.trim(), sourceType: kind, sourceId: selected.id, sourceDbId: selected.dbId, category: selected.type, contact,
    });
  };

  return (
    <MasterPopup className="ctc-pop"
      size="medium"
      width={860}
      zIndex={zIndex}
      icon={step === 1 ? IC.users : IC.pen}
      title={`${step === 1 ? 'Add Counterparty' : 'Contract Reference'}${code ? ` · ${code}` : ''}`}
      sub={step === 1 ? 'Pick one customer, supplier or consignee — add more counterparties one at a time' : 'How do you want this counterparty to be referred to in the contract?'}
      onClose={onClose}
      footerStart={step === 1
        ? (selected
          ? <MasterPopupNote icon={<span className="ccp-ftok">{MasterIcon.check(12, 3)}</span>}>Selected<b>{selected.id}</b><span className="ccp-ftnm" title={selected.name}>· {selected.name}</span></MasterPopupNote>
          // Prototype: plain text until a counterparty is picked.
          : <MasterPopupNote icon={<></>}>Select one counterparty to add</MasterPopupNote>)
        : <MasterPopupButton onClick={() => setStep(1)}>{PREV}Back</MasterPopupButton>}
      footer={step === 1 ? (
        <>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary disabled={!selected} onClick={next}>Continue{NEXT}</MasterPopupButton>
        </>
      ) : (
        <>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary disabled={!referred.trim() || contacts === null} onClick={add}>{MasterIcon.check()}{initial ? 'Save Changes' : 'Add Counterparty'}</MasterPopupButton>
        </>
      )}
    >
      {step === 1 ? (
        <div className="ccp">
          <MasterPopupCard icon={IC.tag} title="Counterparty Type" sub="Choose the master to pick the counterparty from">
            <div className="ccp-types" role="radiogroup" aria-label="Counterparty type">
              {KINDS.map(k => {
                const list = pickable(k);
                const dom = list.filter(p => isDomestic(p.country)).length;
                const isUsed = used.has(k);
                const on = kind === k && !isUsed;
                return (
                  <button type="button" key={k} role="radio" aria-checked={on} disabled={isUsed} className={`ccp-type${on ? ' is-on' : ''}`}
                    title={isUsed ? `A ${LABEL[k][0].toLowerCase()} is already added — only one is allowed` : undefined} onClick={() => pickKind(k)}>
                    <span className="ccp-type__ic">{KIND_ICON[k]}</span>
                    <span className="ccp-type__t">
                      <b>{LABEL[k][1]}</b>
                      <small>{isUsed ? 'Already added' : ready[k] ? `${list.length} in master` : <Shimmer width={64} height={9} radius={5} />}</small>
                      {!isUsed && (ready[k]
                        ? <em>{GLOBE}{dom} Domestic<i />{list.length - dom} International</em>
                        : <em><Shimmer width={130} height={10} radius={5} /></em>)}
                    </span>
                    {/* Prototype: a "Selected" ribbon once a row of this type is picked. */}
                    {on && selected && <span className="ccp-type__sel">Selected</span>}
                    <span className="ccp-type__r">{on && TICK}</span>
                  </button>
                );
              })}
            </div>
          </MasterPopupCard>

          <MasterPopupCard icon={IC.users} title={`Select ${one}`}
            sub={loading ? <Shimmer width={120} height={9} radius={5} /> : `${shown.length} of ${all.length} ${LABEL[kind][1].toLowerCase()} shown`}
            actions={<MasterPopupSearch value={search} onChange={setSearch} placeholder="Search name, code, location, contact..." />}>
            <div className="ccp-menu">
            <div className="ccp-list" ref={listRef} onScroll={onListScroll} role="radiogroup" aria-label={`Select ${one}`}>
              {loading && (
                <div className="ccp-grp" aria-busy="true" aria-label={`Loading ${LABEL[kind][1].toLowerCase()}`}>
                  <div className="ccp-grp__hd"><Shimmer width={130} height={9} radius={5} /></div>
                  {Array.from({ length: 5 }, (_, i) => (
                    <div className="ccp-row is-static" key={i}>
                      <Shimmer width={18} height={18} radius={999} />
                      <Shimmer width={36} height={36} radius={11} />
                      <div className="ccp-main">
                        <span className="ccp-l1"><Shimmer width={48} height={18} radius={6} /><Shimmer width={150 - i * 12} height={12} radius={6} /></span>
                        <span className="ccp-l1"><Shimmer width={220 - i * 18} height={10} radius={5} /></span>
                      </div>
                      <Shimmer width={84} height={22} radius={999} />
                    </div>
                  ))}
                </div>
              )}
              {!loading && !shown.length && (
                <div className="ccp-empty">
                  <span>{IC.search}</span>
                  <b>{q ? `No ${LABEL[kind][1].toLowerCase()} match` : `No ${LABEL[kind][1].toLowerCase()} found`}</b>
                  <small>{q ? 'Try a different search or scope.'
                    : `There are no ${LABEL[kind][1].toLowerCase()} to pick yet.`}</small>
                </div>
              )}
              {!loading && drawn.map(([label, rows, take]) => take.length > 0 && (
                <div className="ccp-grp" key={label}>
                  <div className="ccp-grp__hd">{label}<i>{rows.length}</i></div>
                  {take.map(p => <PickRow key={p.id} p={p} picked={selected?.id === p.id} onPick={setSelected} usedFor={kind === 'buyer' ? usedAs.get(norm(p.name)) : undefined} />)}
                </div>
              ))}
            </div>
            </div>
          </MasterPopupCard>
        </div>
      ) : selected && (
        <div className="ccp">
          <MasterPopupCard icon={KIND_ICON.buyer} title="Selected Counterparty" sub={`Picked from the ${one.toLowerCase()} master`}
            actions={<MasterHeaderButton ghost onClick={() => setStep(1)}>{PREV}Change</MasterHeaderButton>}>
            <div className="ccp-row is-static is-on">
              <span className="ccp-av">{selected.initials}</span>
              <div className="ccp-main">
                <div className="ccp-l1"><span className="ccp-code">{selected.id}</span><b title={selected.name}>{selected.name}</b></div>
                <div className="ccp-l2">
                  <span className="ccp-kind">{one}</span>
                  <i /><span title={selected.country}>{GLOBE}{has(selected.country) ? selected.country : 'No country'}</span>
                  {has(selected.email) && <><i /><span title={selected.email}>{MAIL}{selected.email}</span></>}
                  {has(selected.phone) && <><i /><span>{PHONE}{selected.phone}</span></>}
                </div>
              </div>
            </div>
          </MasterPopupCard>
          <MasterPopupCard icon={IC.tag} title="Referred As" sub="This name is used for the party throughout the contract text">
            <div className="ccp-ref">
              <label className="ccp-lbl" htmlFor="ccp-referred">Referred as a name <i>*</i></label>
              <div className={`ccp-inwrap${referred.trim() ? '' : ' is-err'}`}>
                {IC.tag}
                <input id="ccp-referred" value={referred} maxLength={REF_MAX} autoFocus placeholder="e.g. the Buyer"
                  onChange={e => setReferred(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && referred.trim()) add(); }} />
                <small>{referred.length}/{REF_MAX}</small>
              </div>
              {!referred.trim() && <span className="ccp-err">This field is required</span>}
              <div className="ccp-chips">
                <span className="ccp-sug">Suggestions</span>
                {SUGGEST[kind].map(sug => (
                  <button type="button" key={sug} className={`ccp-chip${referred.trim() === sug ? ' is-on' : ''}`} onClick={() => setReferred(sug)}>{sug}</button>
                ))}
              </div>
            </div>
          </MasterPopupCard>
          <MasterPopupCard icon={KIND_ICON.buyer} title="Signing Contact Person" sub={`Receives the e-sign link for this ${one.toLowerCase()} when the contract is sent for signature`}>
            <div className="ccp-ref">
              <label className="ccp-lbl">Contact person {contacts && contacts.length > 0 && <i>*</i>}</label>
              <MasterPicker single snug flat softCode showIcon chipIcon={KIND_ICON.buyer} noun="contact person" loading={contacts === null}
                options={(contacts ?? []).map((c, k) => ({
                  value: String(k), title: c.name, initials: contactIni(c.name), code: `${selected.id}-CP${k + 1}`,
                  sub: [c.designation || 'Authorised Signatory', c.email].filter(Boolean).join(' · '),
                  meta: [{ icon: KIND_ICON.buyer, text: c.designation || 'Authorised Signatory' }, { icon: MAIL, text: c.email || 'No email' }, ...(c.phone ? [{ icon: PHONE, text: c.phone }] : [])],
                  keywords: [c.email, c.phone, c.designation].filter(Boolean).join(' '),
                }))}
                selected={contactIdx != null ? [String(contactIdx)] : []}
                onChange={v => { if (v[0] !== undefined) { setContactIdx(Number(v[0])); setContactErr(false); } }}
                disabled={!contacts || !contacts.length}
                placeholder={contacts === null ? 'Loading contact persons…' : contacts.length ? 'Select contact person' : `No contact person in the ${one.toLowerCase()} master`}
                groupTitle="Contact Persons" searchPlaceholder="Search by name, designation, email or phone…" />
              {contactErr && contactMissing && <span className="ccp-err">{contact && !contact.email ? 'This contact has no email — pick another' : 'Select a contact person'}</span>}
              {contacts && !contacts.length && <span className="ccp-hint">No contact person is added for this {one.toLowerCase()} — the e-sign link goes to its email{has(selected.email) ? ` (${selected.email})` : ''}.</span>}
            </div>
          </MasterPopupCard>
        </div>
      )}
    </MasterPopup>
  );
}
