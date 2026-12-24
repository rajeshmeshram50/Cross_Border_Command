import { useEffect, useState, type ReactNode } from 'react';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupSearch, MasterPopupEmpty, MasterIcon,
} from '../../../components/master-kit';
import api from '../../../api';
import { IC } from './ctcListKit';
import './ctc.css';

type PartyKind = 'buyer' | 'consignee' | 'supplier';

export type CtcPickedParty = {
  name: string; initials: string; country: string; phone: string; email: string; grad: string;
  badge: string; referred: string; sourceType: string; sourceId: string; sourceDbId: number;
};

export type CtcCounterpartyPickerProps = {
  code?: string;
  usedTypes?: string[];
  taken?: { buyer?: string; consignee?: string };
  requiredDomestic?: boolean | null;
  initial?: CtcPickedParty | null;
  zIndex?: number;
  onClose: () => void;
  onPick: (party: CtcPickedParty) => void;
};

type Entry = { id: string; dbId: number; name: string; initials: string; country: string; phone: string; email: string; grad: string; sameAsCustomer?: boolean };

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
  consignee: svg(<><path d="M3 21h18" /><path d="M5 21V8l7-5 7 5v13" /><path d="M9 21v-6h6v6" /></>),
};
const GLOBE = svg(<><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>);
const MAIL = svg(<><rect x="2" y="4" width="20" height="16" rx="2" /><polyline points="22 6 12 13 2 6" /></>);
const PHONE = svg(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />);
const NEXT = svg(<polyline points="9 18 15 12 9 6" />, 2.6);
const PREV = svg(<polyline points="15 18 9 12 15 6" />, 2.6);
const TICK = svg(<polyline points="20 6 9 17 4 12" />, 3);

const isDomestic = (country?: string | null): boolean => (country ?? '').trim().toLowerCase() === 'india';
const has = (v?: string) => !!v && v !== '—';
const initialsOf = (name: string): string => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '—';
const entry = (name: unknown, country: unknown, phone: unknown, email: unknown, id: unknown, i: number, dbId?: unknown): Entry => ({
  id: String(id ?? i), dbId: Number(dbId ?? 0), name: String(name || '—'), initials: initialsOf(String(name || '')),
  country: String(country || '—'), phone: String(phone || '—'), email: String(email || '—'), grad: GRADS[i % GRADS.length],
});

export default function CtcCounterpartyPicker({ code, usedTypes = [], taken = {}, requiredDomestic = null, initial = null, zIndex, onClose, onPick }: CtcCounterpartyPickerProps) {
  const initialKind = initial && (KINDS as string[]).includes(initial.sourceType) ? initial.sourceType as PartyKind : null;
  const used = new Set(usedTypes.map(s => s.toLowerCase()));
  const [kind, setKind] = useState<PartyKind>(initialKind ?? KINDS.find(k => !used.has(k)) ?? 'buyer');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Entry | null>(initial
    ? { id: String(initial.sourceId), dbId: initial.sourceDbId, name: initial.name, initials: initial.initials, country: initial.country, phone: initial.phone, email: initial.email, grad: initial.grad }
    : null);
  const [step, setStep] = useState<1 | 2>(initial ? 2 : 1);
  const [referred, setReferred] = useState(initial?.referred ?? '');
  const [dir, setDir] = useState<Record<PartyKind, Entry[]>>({ buyer: [], consignee: [], supplier: [] });
  const [ready, setReady] = useState<Record<PartyKind, boolean>>({ buyer: false, consignee: false, supplier: false });

  useEffect(() => {
    let alive = true;
    const rowsOf = (d: unknown): Record<string, unknown>[] => (Array.isArray(d) ? d as Record<string, unknown>[] : ((d as { data?: unknown })?.data as Record<string, unknown>[] ?? []));
    const settle = (k: PartyKind, rows: Entry[]) => { if (alive) { setDir(p => ({ ...p, [k]: rows })); setReady(p => ({ ...p, [k]: true })); } };
    const done = (k: PartyKind) => () => { if (alive) setReady(p => ({ ...p, [k]: true })); };
    api.get('/customers', { params: { light: 1 } })
      .then(r => settle('buyer', rowsOf(r.data).map((x, i) => entry(x.company ?? x.company_name, x.country, x.phone, x.email, x.id, i, x.db_id ?? x.id))))
      .catch(done('buyer'));
    api.get('/consignees', { params: { light: 1 } })
      .then(r => settle('consignee', rowsOf(r.data).map((x, i) => ({ ...entry(x.company ?? x.company_name, x.country, x.phone, x.email, x.id, i, x.db_id ?? x.id), sameAsCustomer: !!x.same_as_customer }))))
      .catch(done('consignee'));
    api.get('/vendors', { params: { light: 1 } })
      .then(r => settle('supplier', rowsOf(r.data).map((x, i) => {
        const a = (x.primaryAddress ?? x.primary_address) as Record<string, unknown> | undefined;
        const ac = a?.country as { name?: string } | string | null | undefined;
        const country = (typeof ac === 'object' && ac ? ac.name : (typeof ac === 'string' ? ac : undefined)) ?? (x.country as string | undefined);
        return entry(x.company_name ?? x.vendor_name, country ?? a?.city, a?.contact_no ?? x.mobile, x.primary_email ?? a?.email, x.vendor_code ?? x.id, i, x.db_id ?? x.id);
      })))
      .catch(done('supplier'));
    return () => { alive = false; };
  }, []);

  const norm = (s: string) => s.trim().toLowerCase();
  const pickable = (k: PartyKind): Entry[] => {
    const excluded = k === 'buyer' ? taken.consignee : undefined;
    return dir[k].filter(p => {
      if (k === 'consignee' && p.sameAsCustomer) return false;
      if (excluded && norm(p.name) === norm(excluded)) return false;
      if (requiredDomestic !== null && isDomestic(p.country) !== requiredDomestic) return false;
      return true;
    });
  };
  const all = pickable(kind);
  const q = norm(search);
  const shown = q ? all.filter(p => [p.name, p.id, p.email, p.country, p.phone].join(' ').toLowerCase().includes(q)) : all;
  const groups: [string, Entry[]][] = [
    [`Domestic ${LABEL[kind][1]}`, shown.filter(p => isDomestic(p.country))],
    [`International ${LABEL[kind][1]}`, shown.filter(p => !isDomestic(p.country))],
  ];
  const loading = !ready[kind];
  const one = LABEL[kind][0];

  const pickKind = (k: PartyKind) => { if (used.has(k)) return; setKind(k); setSearch(''); setSelected(null); };
  const next = () => { if (!selected) return; setReferred(r => r || selected.name); setStep(2); };
  const add = () => {
    if (!selected || !referred.trim()) return;
    onPick({
      name: selected.name, initials: selected.initials, country: selected.country, phone: selected.phone, email: selected.email, grad: selected.grad,
      badge: kind.toUpperCase(), referred: referred.trim(), sourceType: kind, sourceId: selected.id, sourceDbId: selected.dbId,
    });
  };

  const row = (p: Entry, picked: boolean, click?: () => void) => (
    <div key={p.id} className={`ccp-row${picked ? ' is-on' : ''}${click ? '' : ' is-static'}`} role={click ? 'radio' : undefined} aria-checked={click ? picked : undefined}
      tabIndex={click ? 0 : undefined} onClick={click} onKeyDown={click ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); click(); } } : undefined}>
      {click && <span className="ccp-radio">{picked && TICK}</span>}
      <span className="ccp-av">{p.initials}</span>
      <div className="ccp-main">
        <div className="ccp-l1"><span className="ccp-code">{p.id}</span><b title={p.name}>{p.name}</b></div>
        <div className="ccp-l2">
          <span title={p.country}>{GLOBE}{has(p.country) ? p.country : 'No country'}</span>
          {has(p.email) && <><i /><span title={p.email}>{MAIL}{p.email}</span></>}
          {has(p.phone) && <><i /><span>{PHONE}{p.phone}</span></>}
        </div>
      </div>
      <span className="ccp-scope">{GLOBE}{isDomestic(p.country) ? 'Domestic' : 'International'}</span>
    </div>
  );

  return (
    <MasterPopup
      size="medium"
      width={780}
      zIndex={zIndex}
      icon={step === 1 ? IC.users : IC.pen}
      title={`${step === 1 ? 'Add Counterparty' : 'Contract Reference'}${code ? ` · ${code}` : ''}`}
      sub={step === 1 ? 'Pick one customer, supplier or consignee — add more counterparties one at a time' : 'How do you want this counterparty to be referred to in the contract?'}
      onClose={onClose}
      footerStart={step === 1
        ? <MasterPopupNote icon={MasterIcon.info()}>{selected ? `${selected.id} · ${selected.name}` : 'Select one counterparty to add'}</MasterPopupNote>
        : <MasterPopupButton className="ccp-back" onClick={() => setStep(1)}>{PREV}Back</MasterPopupButton>}
      footer={step === 1 ? (
        <>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary disabled={!selected} onClick={next}>Continue{NEXT}</MasterPopupButton>
        </>
      ) : (
        <>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary disabled={!referred.trim()} onClick={add}>{MasterIcon.check()}{initial ? 'Save Changes' : 'Add Counterparty'}</MasterPopupButton>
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
                      <small>{isUsed ? 'Already added' : ready[k] ? `${list.length} in master` : 'Loading…'}</small>
                      {!isUsed && ready[k] && <em>{GLOBE}{dom} Domestic<i />{list.length - dom} International</em>}
                    </span>
                    <span className="ccp-type__r">{on && TICK}</span>
                  </button>
                );
              })}
            </div>
          </MasterPopupCard>

          <MasterPopupCard icon={IC.users} title={`Select ${one}`}
            sub={loading ? 'Loading…' : `${shown.length} of ${all.length} ${LABEL[kind][1].toLowerCase()} shown`}
            actions={<MasterPopupSearch value={search} onChange={setSearch} placeholder="Search name, code, location, contact..." />}>
            {requiredDomestic !== null && (
              <div className="ccp-rule">{MasterIcon.info()}<span>This contract is <b>{requiredDomestic ? 'Domestic (India)' : 'International'}</b> — only {requiredDomestic ? 'Domestic' : 'International'} parties are listed.</span></div>
            )}
            <div className="ccp-list" role="radiogroup" aria-label={`Select ${one}`}>
              {loading && <MasterPopupEmpty title={`Loading ${LABEL[kind][1].toLowerCase()}…`} />}
              {!loading && !shown.length && (
                <MasterPopupEmpty icon={IC.search} title={`No ${LABEL[kind][1].toLowerCase()} found`}>
                  {q ? 'Try a different name, code or location.'
                    : requiredDomestic !== null ? `Only ${requiredDomestic ? 'Domestic' : 'International'} parties can be added to this contract.`
                      : `There are no ${LABEL[kind][1].toLowerCase()} to pick yet.`}
                </MasterPopupEmpty>
              )}
              {!loading && groups.map(([label, rows]) => rows.length > 0 && (
                <div className="ccp-grp" key={label}>
                  <div className="ccp-grp__hd">{label}<i>{rows.length}</i></div>
                  {rows.map(p => row(p, selected?.id === p.id, () => setSelected(p)))}
                </div>
              ))}
            </div>
          </MasterPopupCard>
        </div>
      ) : selected && (
        <div className="ccp">
          <MasterPopupCard icon={KIND_ICON.buyer} title="Selected Counterparty" sub={`Picked from the ${one.toLowerCase()} master`}
            actions={<button type="button" className="ccp-change" onClick={() => setStep(1)}>{PREV}Change</button>}>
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
        </div>
      )}
    </MasterPopup>
  );
}
