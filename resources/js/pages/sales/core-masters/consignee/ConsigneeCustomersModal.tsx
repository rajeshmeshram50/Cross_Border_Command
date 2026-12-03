import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import Tooltip from '../../../../components/ui/Tooltip';
import { Shell, CSS, ic, I } from '../customer/CustomerConsigneesModal';
import { FLAG_ICON, flagKind, compliantOf, riskOf, isHighReg, PartyListModal, dmy, parseDate, dummyCreated, contactsOf, type PartyContact } from '../PartyListKit';
import AddCustomerModal from '../customer/AddCustomerModal';

/* ══ Consignee › "Mapped Customers" — same pop-up as Customer › "Map Consignee"
   (CustomerConsigneesModal: Shell, cmc-* styles), the other way round:
   1. Customers this consignee is linked to — search, pager, unmap.
   2. "How do you want to map?" — Add New Customer (customer form, mapped on save) or Link Existing Customers.
   3. "Map Customer" — multi-select of the same-origin customers not linked yet
      (POST /consignees/{id}/map-customer per customer). */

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

const PAGE = 5;
const isIndia = (c?: string | null) => (c ?? '').trim().toLowerCase() === 'india';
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
function Status({ r }: { r: CuRow }) {
  const ok = statusOf(r) === 'Compliant';
  return <span className={`cmc-st${ok ? '' : ' is-no'}`}><i />{ok ? 'Compliant' : 'Non Compliant'}</span>;
}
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
  const [segPop, setSegPop] = useState<{ code: string; name: string; segs: { name: string; code: string; reg: 'hi' | 'lo' | null }[] } | null>(null);
  const [conPop, setConPop] = useState<{ code: string; name: string; contacts: PartyContact[] } | null>(null);
  const [page, setPage] = useState(1);
  const [step, setStep] = useState<'list' | 'choose' | 'link'>('list');
  const [choice, setChoice] = useState<'new' | 'link'>('new');
  const [addOpen, setAddOpen] = useState(false);
  /* AddCustomerModal can report the same save more than once (save, then close) — map each new customer once. */
  const mappedNewRef = useRef<Set<number>>(new Set());

  const intl = !isIndia(consignee?.country);
  const origin = intl ? 'international' : 'domestic';

  const loadAll = () => {
    setLoading(true);
    return api.get('/customers', { params: { tab: 'all' } })
      .then(r => setAll((Array.isArray(r.data?.data) ? r.data.data : []).map(toRow)))
      .catch(e => { setAll([]); toast.error('Failed to load customers', e?.response?.data?.message ?? 'Please try again.'); })
      .finally(() => setLoading(false));
  };
  /* Add New Customer — the new customer is mapped to this consignee as soon as the form saves it. */
  const mapNewCustomer = async (custId?: number | null) => {
    if (!custId || !consignee?.db_id || mappedNewRef.current.has(custId)) return;
    mappedNewRef.current.add(custId);
    try {
      const r = await api.post(`/consignees/${consignee.db_id}/map-customer`, { customer_id: custId });
      const back = r.data?.data?.customers;
      setLinkedIds(prev => Array.isArray(back) ? back.map((m: { id: number }) => Number(m.id)) : [...prev, custId]);
      toast.success(`New customer mapped to ${consignee.company}`);
      onChanged?.();
    } catch (e: unknown) {
      mappedNewRef.current.delete(custId);
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error('Customer saved but could not be mapped', msg ?? 'Map it from Link Existing Customers.');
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
    if (!open) return;
    const b = document.body.style.overflow, h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden'; document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);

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

  return (
    <>
      {step === 'list' && (
        <Shell wide icon={USERS} title="Linked Customers" sub={<>{consignee.company} · {consignee.id} · {origin} consignee</>} onClose={onClose}
          footNote={<>Changes apply to <b className="cmc-chip">{consignee.id}</b> · only {origin} customers can be linked</>}
          footBtns={<>
            <button type="button" className="cmc-btn cmc-btn--g" onClick={onClose}>Cancel</button>
            <button type="button" className="cmc-btn cmc-btn--p" onClick={onClose}>{ic(I.check)}Save Mapping</button>
          </>}>
          <div className="cmc-card">
            <div className="cmc-sec">
              <span className="cmc-sec__ico">{ic(USERS)}</span>
              <div className="cmc-sec__t">
                <b>LINKED CUSTOMERS <span className="cmc-badge">{rows.length}</span></b>
                <small>Customers this consignee receives goods for</small>
              </div>
              <div className="cmc-q">
                {ic(I.search, 14)}
                <input type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Search customer, code, segment or country..." />
                {q && <button type="button" className="cmc-q__x" aria-label="Clear search" onClick={() => setQ('')}>{ic(I.x, 12)}</button>}
              </div>
              <button type="button" className="cmc-addbtn" onClick={() => setStep('choose')} disabled={!consignee.db_id}>{ic(I.plus, 13)}Link Customer</button>
            </div>
            <div className="cmc-tw">
              <table className="cmc-tbl" style={{ minWidth: 1370 }}>
                <colgroup>
                  <col style={{ width: 52 }} /><col style={{ width: 96 }} /><col style={{ width: 240 }} />
                  <col style={{ width: 190 }} /><col style={{ width: 160 }} /><col style={{ width: 210 }} /><col style={{ width: 220 }} />
                  <col style={{ width: 130 }} /><col style={{ width: 72 }} />
                </colgroup>
                <thead><tr>
                  <th>Sr. No</th><th>Customer Code</th><th className="is-l">Customer</th><th>Customer Segment</th>
                  <th>Classification &amp; Flags</th><th className="is-l">Location</th><th className="is-l">Contact Person</th><th>Compliant Status</th><th>Action</th>
                </tr></thead>
                <tbody>
                  {loading ? Array.from({ length: 3 }).map((_, i) => (
                    <tr key={`sk${i}`} className="cmc-skel">{Array.from({ length: 9 }).map((__, c) => <td key={c}><span /></td>)}</tr>
                  )) : rows.length === 0 ? (
                    <tr><td colSpan={9}><div className="cmc-none">No customers linked to this consignee yet — use <b>Link Customer</b> to link one.</div></td></tr>
                  ) : filtered.length === 0 ? (
                    <tr><td colSpan={9}><div className="cmc-none">No mapped customer matches “{q}”</div></td></tr>
                  ) : slice.map((r, i) => {
                    const segs = segsOf(r);
                    const seg = segs[0];
                    const fk = r.classification ? flagKind(r.classification) : null;
                    return (
                      <tr key={r.db_id || r.id}>
                        <td><span className="cmc-sr">{(pg - 1) * PAGE + i + 1}</span></td>
                        <td><span className="cmc-idcell"><span className="cmc-idpill">{r.id}</span><span className="cmc-iddate">{dmy(parseDate(r.raw?.created_at ?? r.raw?.createdAt) ?? dummyCreated(r.id))}</span></span></td>
                        <td className="is-l">
                          <div className="cmc-name">
                            <span className="cmc-name__ico">{ic(BLDG, 15)}</span>
                            <div className="cmc-name__t">
                              <b title={r.company}>{r.company || '—'}</b>
                              {r.type && <span className="cmc-type"><i />{r.type}</span>}
                              {(r.state || r.country) && <span className="cmc-name__loc">{ic(I.pin, 11)}{[r.state, r.country].filter(Boolean).join(', ')}</span>}
                              {r.db_id === sourceId && <span className="cmc-used" title={`Used as the source profile for ${consignee.id} ${consignee.company}`}>{ic(I.copy, 10)}Used for Consignee – {consignee.id}</span>}
                            </div>
                          </div>
                        </td>
                        <td>
                          {!seg ? <span className="cmc-nomap">—</span> : (
                            <div className="cmc-seg">
                              <div className="cmc-segc">
                                <span className="cmc-segc__b" title={seg.name}>{seg.name}</span>
                                {seg.code && <b className="cmc-segc__id">{seg.code}</b>}
                                {seg.regulatory_status != null && seg.regulatory_status !== '' && (
                                  <span className={`cmc-reg ${isHighReg(seg.regulatory_status) ? 'is-hi' : 'is-lo'}`}><i />{isHighReg(seg.regulatory_status) ? 'High' : 'Low'} Regulatory</span>
                                )}
                              </div>
                              {segs.length > 1 && (
                                <Tooltip label={segs.map(s => (s.code ? `${s.code}: ${s.name}` : s.name)).join(', ')}>
                                  <button type="button" className="cmc-more" onClick={() => setSegPop({ code: r.id, name: r.company, segs: segs.map(s => ({ name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' as const : 'lo' as const) : null })) })}>+{segs.length - 1} more</button>
                                </Tooltip>
                              )}
                            </div>
                          )}
                        </td>
                        <td>{fk
                          ? <span className={`cmc-flag cmc-flag--${fk}`}>{ic(FLAG_ICON[fk], 11)}{r.classification}</span>
                          : <span className="cmc-nomap">—</span>}</td>
                        <td className="is-l">
                          <div className="cmc-loc">
                            <span className="cmc-loc__ico">{ic(isIndia(r.country) ? I.pin : I.globe, 15)}</span>
                            <div className="cmc-loc__b">
                              <div className="cmc-loc__top"><b>{isIndia(r.country) ? (r.city || r.state || '—') : (r.country || '—')}</b>{r.iso && !isIndia(r.country) && <span className="cmc-loc__cc">{r.iso}</span>}</div>
                              <div className="cmc-loc__row">
                                <span>{isIndia(r.country) ? `${r.state || '—'}, India` : (r.state || r.city || '—')}</span>
                                {r.pin && <><i /><span><em>{isIndia(r.country) ? 'PIN' : 'ZIP'}</em>{r.pin}</span></>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="is-l">
                          <div className="cmc-contact">
                            <b><span className="cmc-contact__n" title={r.contact}>{r.contact || "—"}</span>{(() => { const cs = contactsOf(r.raw); const extra = cs.length - 1; return extra > 0 && (
                              <Tooltip label={`View all ${cs.length} contacts`}>
                                <button type="button" className="cul-contact-more" onClick={() => setConPop({ code: r.id, name: r.company, contacts: cs })}>+{extra}</button>
                              </Tooltip>
                            ); })()}</b>
                            {r.phone && <span className={r.wa ? 'is-wa' : ''}>{ic(I.phone, 11)}{r.phone}</span>}
                            {r.email && <span>{ic(I.mail, 11)}<a href={`mailto:${r.email}`} title={r.email}>{r.email}</a></span>}
                          </div>
                        </td>
                        <td><Status r={r} /></td>
                        <td>
                          <div className="cmc-acts">
                            <Tooltip label="Unmap Customer">
                              <button type="button" className="cmc-act" aria-label="Unmap Customer"
                                onClick={() => toast.info('Unmap Customer', 'Coming soon.')}>{ic(I.unlink, 15)}</button>
                            </Tooltip>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rows.length > 0 && (
              <div className="cmc-foot">
                <span className="cmc-pg-info">
                  {filtered.length ? <>Showing <b>{(pg - 1) * PAGE + 1}–{Math.min(pg * PAGE, filtered.length)}</b> of <b>{filtered.length}</b> customer{filtered.length === 1 ? '' : 's'}</> : <>Showing <b>0</b> of <b>0</b> customers</>}
                </span>
                <div className="cmc-pg-ctrls">
                  <button type="button" className="cmc-pg-btn" disabled={pg === 1} onClick={() => setPage(pg - 1)}>Prev</button>
                  {Array.from({ length: pages }, (_, k) => k + 1).map(n => (
                    <button key={n} type="button" className={`cmc-pg-num${n === pg ? ' is-active' : ''}`} onClick={() => setPage(n)}>{n}</button>
                  ))}
                  <button type="button" className="cmc-pg-btn" disabled={pg === pages} onClick={() => setPage(pg + 1)}>Next</button>
                </div>
              </div>
            )}
          </div>
        </Shell>
      )}

      {step === 'choose' && (
        <Shell icon={I.link} title="Link Customer" sub={<>{consignee.company} · {consignee.id} · add a new customer or link existing ones</>}
          onClose={() => setStep('list')} z={1095}
          footNote="Customers are mapped to consignees of the same origin"
          footBtns={<>
            <button type="button" className="cmc-btn cmc-btn--g" onClick={() => setStep('list')}>{ic(I.back)} Back</button>
            <button type="button" className="cmc-btn cmc-btn--p" onClick={() => {
              if (choice === 'link') { setStep('link'); return; }
              setStep('list'); setAddOpen(true);
            }}>Continue {ic(I.next)}</button>
          </>}>
          <div className="cmc-card">
            <div className="cmc-sec">
              <span className="cmc-sec__ico">{ic(USERS)}</span>
              <div className="cmc-sec__t"><b>HOW DO YOU WANT TO MAP?</b><small>Choose how the customer for {consignee.company} should be added</small></div>
            </div>
            <div className="cmcc-grid">
              {([
                { k: 'new' as const, ico: I.plus, t: 'Add New Customer', tag: 'Create', dis: false,
                  d: <>Create a new {origin} customer — it is mapped to {consignee.company} as soon as it is saved.</>,
                  pts: ['Full customer form · stage 1 & 2', `Mapped to ${consignee.company} on save`, 'Saved to the customer master'] },
                { k: 'link' as const, ico: I.link, t: 'Link Existing Customers', tag: 'Link', dis: !loading && available.length === 0,
                  d: <>Pick one or more existing {origin} customers and map them to {consignee.company}.</>,
                  pts: ['Multi-select from the customer master', `Only ${origin} customers not yet mapped`, loading ? 'Checking available customers…' : `${available.length} customer${available.length === 1 ? '' : 's'} available`] },
              ]).map(c => (
                <button key={c.k} type="button" disabled={c.dis} className={`cmcc-card${choice === c.k ? ' is-on' : ''}${c.dis ? ' is-dis' : ''}`} onClick={() => setChoice(c.k)}>
                  <span className="cmcc-card__top"><span className="cmcc-card__ico">{ic(c.ico, 20)}</span><span className="cmcc-tag">{c.tag}</span><span className="cmcc-radio"><i /></span></span>
                  <b>{c.t}</b><small>{c.d}</small>
                  <span className="cmcc-pts">{c.pts.map(p => <span key={p}>{ic(I.check, 11)}{p}</span>)}</span>
                </button>
              ))}
            </div>
          </div>
        </Shell>
      )}

      {addOpen && (
        <AddCustomerModal
          open
          initialOrigin={origin}
          onClose={() => setAddOpen(false)}
          onSaved={id => { void mapNewCustomer(id); }}
        />
      )}

      {step === 'link' && consignee.db_id && (
        <LinkCustomers
          consignee={{ ...consignee, db_id: consignee.db_id }} origin={origin} available={available} loading={loading}
          onBack={() => setStep('choose')}
          onMapped={ids => { setLinkedIds(ids); setStep('list'); onChanged?.(); }}
        />
      )}
      {conPop && createPortal(<PartyListModal kind="contact" who="Customer" code={conPop.code} name={conPop.name} domestic={!intl} segs={[]} contacts={conPop.contacts} onClose={() => setConPop(null)} />, document.body)}
      {segPop && createPortal(        <PartyListModal kind="seg" who="Customer" code={segPop.code} name={segPop.name} domestic={!intl}          segs={segPop.segs} contacts={[]} onClose={() => setSegPop(null)} />,        document.body,      )}
    </>
  );
}

/* Map Customer — multi-select dropdown + selected preview (same as Link Existing Consignees). */
function LinkCustomers({ consignee, origin, available, loading, onBack, onMapped }: {
  consignee: ConsigneeLite & { db_id: number }; origin: string; available: CuRow[]; loading: boolean;
  onBack: () => void; onMapped: (linkedIds: number[]) => void;
}) {
  const toast = useToast();
  const [sel, setSel] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties>({});
  const trigRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(available.map(c => [c.db_id, c])), [available]);
  const picked = sel.map(id => byId.get(id)).filter((x): x is CuRow => !!x);

  const ql = q.trim().toLowerCase();
  const list = available.filter(c => !ql || [c.company, c.id, c.type, c.state, c.country, c.contact].join(' ').toLowerCase().includes(ql));
  const allOn = list.length > 0 && list.every(c => sel.includes(c.db_id));
  const toggle = (id: number) => { setErr(false); setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]); };
  /* Select all picks every listed customer and closes the dropdown; Deselect all keeps it open. */
  const toggleAll = () => { setErr(false); setSel(s => allOn ? s.filter(id => !list.some(c => c.db_id === id)) : [...s, ...list.map(c => c.db_id).filter(id => !s.includes(id))]); if (!allOn) setOpen(false); };

  const place = () => {
    const r = trigRef.current?.getBoundingClientRect(); if (!r) return;
    const below = window.innerHeight - r.bottom - 16;
    const up = below < 300 && r.top > below;
    const room = (up ? r.top - 22 : below - 6) - 64;
    setPos({ left: r.left, width: r.width, ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }), ['--cmc-lh' as string]: `${Math.max(160, Math.min(340, room))}px` } as React.CSSProperties);
  };
  useEffect(() => {
    if (!open) return;
    place();
    const onDown = (e: MouseEvent) => { const t = e.target as Node; if (menuRef.current?.contains(t) || trigRef.current?.contains(t)) return; setOpen(false); };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', place);
    return () => { document.removeEventListener('mousedown', onDown, true); window.removeEventListener('resize', place); };
  }, [open]);

  const doMap = async () => {
    if (!sel.length) { setErr(true); return; }
    setBusy(true);
    const ok: CuRow[] = []; const failed: string[] = [];
    let linked = (consignee.customers ?? []).map(c => Number(c.id));
    for (const c of picked) {
      try {
        const r = await api.post(`/consignees/${consignee.db_id}/map-customer`, { customer_id: c.db_id });
        const back = r.data?.data?.customers;
        linked = Array.isArray(back) ? back.map((m: { id: number }) => Number(m.id)) : [...linked, c.db_id];
        ok.push(c);
      } catch (e: unknown) {
        const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
        failed.push(`${c.company}: ${msg ?? 'failed'}`);
      }
    }
    setBusy(false);
    if (ok.length) toast.success(ok.length > 1 ? `${ok.length} customers mapped to ${consignee.company}` : `${ok[0].company} mapped to ${consignee.company}`);
    if (failed.length) toast.error(`Could not map ${failed.length} customer${failed.length === 1 ? '' : 's'}`, failed.join(' · '));
    if (ok.length) onMapped(linked);
  };

  const IC_CAT = ic(I.cat, 11), IC_PIN = ic(I.pin, 11), IC_USR = ic(I.user, 11);
  return (
    <Shell icon={I.link} title="Map Customer" sub={<>Map one or more {origin} customers to {consignee.company}</>}
      onClose={onBack} z={1095}
      footNote="Fields marked * are required"
      footBtns={<>
        <button type="button" className="cmc-btn cmc-btn--g" onClick={onBack} disabled={busy}>{ic(I.back)} Back</button>
        <button type="button" className="cmc-btn cmc-btn--p" onClick={doMap} disabled={!sel.length || busy}>
          {ic(I.link, 13)} {busy ? 'Mapping…' : picked.length > 1 ? `Map ${picked.length} Customers` : 'Map Customer'}
        </button>
      </>}>
      <div className="cmc-card">
        <div className="cmc-sec">
          <span className="cmc-sec__ico">{ic(USERS)}</span>
          <div className="cmc-sec__t"><b>SELECT CUSTOMERS</b><small>{loading ? 'Loading customers…' : `${available.length} ${origin} customer${available.length === 1 ? '' : 's'} available · already mapped customers are hidden`}</small></div>
        </div>
        <div className={`cmc-f${err ? ' is-err' : ''}`}>
          <label>Customers <i className="cmc-req">*</i></label>
          <button type="button" ref={trigRef} className={`cmc-trig${open ? ' is-open' : ''}`} onClick={() => { setQ(''); setOpen(o => !o); }} disabled={loading}>
            <span className="cmc-trig__v">
              {!picked.length
                ? <span className="cmc-ph">{loading ? 'Loading customers…' : `Select ${origin} customers`}</span>
                : <>
                    {picked.slice(0, 3).map(c => <span key={c.db_id} className="cmc-chipx"><span className="cmc-av cmc-av--xs">{initials(c.company)}</span>{c.company}</span>)}
                    {picked.length > 3 && <span className="cmc-chipx cmc-chipx--more">+{picked.length - 3} more</span>}
                  </>}
            </span>
            <span className="cmc-chev">{ic(I.chev, 14)}</span>
          </button>
          {err && <span className="cmc-errmsg">Select at least one customer to map</span>}
        </div>

        <div className="cmc-prev">
          {!picked.length ? (
            <div className="cmc-empty">{ic(USERS, 18)}<span>Select one or more customers to see their details here.</span></div>
          ) : (
            <>
              <div className="cmc-sel__hd"><b>{picked.length} customer{picked.length === 1 ? '' : 's'} selected</b><button type="button" className="cmc-clr" onClick={() => setSel([])}>Clear all</button></div>
              <div className="cmc-sel">
                {picked.map(c => (
                  <div key={c.db_id} className="cmc-selrow">
                    <span className="cmc-av cmc-av--sm">{initials(c.company)}</span>
                    <div className="cmc-selrow__b">
                      <div className="cmc-selrow__t"><b>{c.company}</b><span className="cmc-code">{c.id}</span></div>
                      <div className="cmc-meta"><span>{IC_CAT}{c.type || '—'}</span><i /><span>{IC_PIN}{[c.state, c.country].filter(Boolean).join(', ') || '—'}</span><i /><span>{IC_USR}{c.contact || '—'}</span></div>
                    </div>
                    <Status r={c} />
                    <button type="button" className="cmc-rm" aria-label="Remove" onClick={() => toggle(c.db_id)}>{ic(I.x, 12)}</button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {open && createPortal(
        <div ref={menuRef} className="cmc-menu cmc-menu--cu" style={pos} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}>
          <style>{CSS}</style>
          <style>{CU_MENU_CSS}</style>
          <div className="cmc-msearch">{ic(I.search, 13)}<input autoFocus type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name, code, category, country or contact…" /></div>
          <div className="cmc-mlist">
            {list.length ? (
              <>
                <div className="cmc-gh">{origin === 'international' ? 'International' : 'Domestic'} Customers<span>{list.length}</span>
                  <button type="button" className="cmc-all" onClick={toggleAll}>{allOn ? 'Deselect all' : 'Select all'}</button>
                </div>
                {list.map(c => {
                  const on = sel.includes(c.db_id);
                  return (
                    <button key={c.db_id} type="button" className={`cmc-opt${on ? ' is-on' : ''}`} onClick={() => toggle(c.db_id)}>
                      <span className="cmc-box">{ic(I.check, 11, 3)}</span>
                      <span className="cmc-av">{initials(c.company)}</span>
                      <span className="cmc-opt__b">
                        <span className="cmc-opt__t"><span className="cmc-code is-solid">{c.id}</span><b>{c.company}</b><span className={`cmc-otag${origin === 'international' ? ' is-intl' : ''}`}>{origin === 'international' ? 'International' : 'Domestic'}</span></span>
                        <span className="cmc-meta"><span>{IC_CAT}{c.type || '—'}</span><i /><span>{IC_PIN}{[c.state, c.country].filter(Boolean).join(', ') || '—'}</span><i /><span>{IC_USR}{c.contact || '—'}</span></span>
                      </span>
                      <Status r={c} />
                    </button>
                  );
                })}
              </>
            ) : (
              <div className="cmc-mempty">{q ? `No customers match “${q}”` : `All ${origin} customers are already mapped`}</div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </Shell>
  );
}

/* Link Existing Customers dropdown — prototype cnx menu (card rows, solid code first, origin tag). */
const CU_MENU_CSS = `
.cmc-trig.is-open .cmc-chev { transform: rotate(180deg); }
.cmc-chev { transition: transform .2s; }
.cmc-menu--cu .cmc-gh { position: sticky; top: 0; z-index: 1; background: #fff; padding: 6px 6px 8px; }
.cmc-menu--cu .cmc-all { height: 24px; padding: 0 10px; border-radius: 999px; border: 1px solid #bfeaf2; background: #ecfeff; color: #0e7490; font: 700 10.5px/1 'DM Sans', sans-serif; text-transform: none; letter-spacing: 0; }
.cmc-menu--cu .cmc-opt { gap: 12px; padding: 11px 14px 11px 12px; margin: 0 0 6px; border: 1px solid #e3f1f5; border-radius: 14px; background: #fff; box-shadow: 0 1px 0 rgba(8,79,99,.04); }
.cmc-menu--cu .cmc-opt:not(.is-on):hover { background: #f5fdfe; border-color: #cdeef4; }
.cmc-menu--cu .cmc-opt.is-on { border-color: #67e8f9; background: linear-gradient(100deg, #ecfeff 0%, #f7fdfe 55%, #fff 100%); box-shadow: 0 0 0 3px rgba(34,211,238,.14), 0 12px 24px -18px rgba(8,145,178,.8); }
.cmc-menu--cu .cmc-av { flex: 0 0 40px; width: 40px; height: 40px; border-radius: 12px; font: 800 12.5px/1 'DM Sans', sans-serif; background: linear-gradient(145deg, #67e8f9 0%, #22d3ee 35%, #0891b2 75%, #0e7490 100%); box-shadow: 0 8px 16px -8px rgba(8,145,178,.85), inset 0 1px 0 rgba(255,255,255,.35); }
.cmc-menu--cu .cmc-opt__t { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; row-gap: 5px; }
.cmc-menu--cu .cmc-code.is-solid { height: 21px; padding: 0 8px; border-radius: 7px; border: 0; background: linear-gradient(135deg, #0e7490, #0891b2 55%, #22d3ee); color: #fff; font: 800 10px/1 'DM Sans', sans-serif; letter-spacing: .3px; }
.cmc-otag { display: inline-flex; align-items: center; height: 19px; padding: 0 8px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfeaf2; color: #0e7490; font: 700 9.5px/1 'DM Sans', sans-serif; white-space: nowrap; }
.cmc-otag.is-intl { background: #e0f2fe; border-color: #bae6fd; color: #0369a1; }
[data-bs-theme="dark"] .cmc-menu--cu .cmc-gh { background: #10202a; }
[data-bs-theme="dark"] .cmc-menu--cu .cmc-opt { background: rgba(34,211,238,.03); border-color: rgba(34,211,238,.16); }
[data-bs-theme="dark"] .cmc-menu--cu .cmc-opt.is-on { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.45); }
[data-bs-theme="dark"] :is(.cmc-menu--cu .cmc-all, .cmc-otag) { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.25); color: #67e8f9; }
`;
