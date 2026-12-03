import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import Tooltip from '../../../../components/ui/Tooltip';
import AddConsigneeModal, { type ConsigneeRow } from '../consignee/AddConsigneeModal';
import { FLAG_ICON, flagKind, compliantOf, riskOf, isHighReg, PartyListModal, dmy, parseDate, dummyCreated } from '../PartyListKit';

/* ══ Customer › "Map Consignee" (Kryptone_V2 prototype) ══
   1. Mapped consignees of this customer (same origin) — search, pager, unmap.
   2. "How do you want to map?" — Add New Consignee or Link Existing Consignees.
   3. Link Existing — multi-select of the same-origin consignees not mapped yet. */

export interface CustomerLite {
  id: string;
  db_id: number;
  company: string;
  country?: string;
}

interface Props {
  open: boolean;
  customer: CustomerLite | null;
  onClose: () => void;
  title?: string;
}

type SegRow = { id?: number; code?: string | null; name: string; regulatory_status?: string | null };
type MappedCust = { id: number; code?: string | null; name?: string | null; type?: string | null };
interface CRow {
  id: string; db_id: number;
  company: string; type: string; classification: string; risk: string;
  segments: SegRow[]; segment: string;
  country: string; iso: string; state: string; city: string; pin: string;
  contact: string; desig: string; phone: string; email: string; wa: boolean;
  sameAs: boolean; primaryCustomerId: number | null; customers: MappedCust[];
  customer_ids: number[];
  raw: any;
}

const PAGE = 5;
const isIndia = (c?: string | null) => (c ?? '').trim().toLowerCase() === 'india';

const toRow = (d: any): CRow => ({
  id: String(d.id ?? ''), db_id: Number(d.db_id ?? 0),
  company: d.company ?? '', type: d.type ?? '', classification: d.classification ?? '', risk: d.riskLevel ?? d.risk ?? '',
  segments: Array.isArray(d.segments) ? d.segments : [], segment: d.segment ?? '',
  country: d.country ?? '', iso: d.country_iso ?? '', state: d.state ?? '', city: d.city ?? '', pin: d.pin ?? '',
  contact: d.contact ?? '', desig: d.cpDesig ?? '', phone: d.phone ?? '', email: d.email ?? '', wa: d.whatsapp === 'Yes',
  sameAs: !!d.same_as_customer, primaryCustomerId: typeof d.customer_id === 'number' ? d.customer_id : null,
  customers: Array.isArray(d.customers) ? d.customers : [],
  customer_ids: Array.isArray(d.customer_ids) ? d.customer_ids.map(Number) : [],
  raw: d,
});
const segsOf = (r: CRow): SegRow[] => r.segments.length
  ? r.segments
  : String(r.segment || '').split(',').map(s => s.trim()).filter(Boolean).map(name => ({ name }));
const initials = (n: string) => String(n || '?').split(/\s+/).filter(w => /\w/.test(w)).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
const statusOf = (r: CRow) => compliantOf(r.classification || '', riskOf(r.risk));

/* ── icons ── */
export const ic = (d: React.ReactNode, w = 14, sw = 2.2) => (
  <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
export const I = {
  truck:  <><rect x="1" y="3" width="15" height="13" rx="1"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></>,
  link:   <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></>,
  unlink: <><path d="M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71"/><line x1="8" y1="2" x2="8" y2="5"/><line x1="2" y1="8" x2="5" y2="8"/><line x1="16" y1="19" x2="16" y2="22"/><line x1="19" y1="16" x2="22" y2="16"/></>,
  x:      <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></>,
  info:   <><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>,
  pin:    <><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></>,
  cat:    <><path d="M3 9l1-5h16l1 5"/><path d="M3 9h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/></>,
  user:   <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></>,
  copy:   <><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></>,
  check:  <polyline points="20 6 9 17 4 12"/>,
  plus:   <><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></>,
  back:   <><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></>,
  next:   <><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></>,
  search: <><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
  chev:   <polyline points="6 9 12 15 18 9"/>,
  globe:  <><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></>,
  phone:  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>,
  mail:   <><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></>,
  edit:   <><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></>,
};

function Status({ r }: { r: CRow }) {
  const ok = statusOf(r) === 'Compliant';
  return <span className={`cmc-st${ok ? '' : ' is-no'}`}><i />{ok ? 'Compliant' : 'Non Compliant'}</span>;
}

/* Shared pop-up shell — prototype cpo modal (teal header, card body, note + buttons footer). */
export function Shell({ wide, icon, title, sub, onClose, footNote, footBtns, children, z = 1090 }: {
  wide?: boolean; icon: React.ReactNode; title: string; sub: React.ReactNode; onClose: () => void;
  footNote: React.ReactNode; footBtns: React.ReactNode; children: React.ReactNode; z?: number;
}) {
  return createPortal(
    <div className="cmc-ov" style={{ zIndex: z }} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <style>{CSS}</style>
      <div className={`cmc-modal${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true">
        <div className="cmc-hd">
          <span className="cmc-hd__ico">{ic(icon, 22)}</span>
          <div className="cmc-hd__mid"><div className="cmc-hd__t">{title}</div><div className="cmc-hd__s">{sub}</div></div>
          <button type="button" className="cmc-hd__x" onClick={onClose} aria-label="Close">{ic(I.x)}</button>
        </div>
        <div className="cmc-bd">{children}</div>
        <div className="cmc-ft">
          <span className="cmc-ft__note">{ic(I.info, 13)}{footNote}</span>
          <div className="cmc-ft__b">{footBtns}</div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function CustomerConsigneesModal({ open, customer, onClose, title = 'Map Consignee' }: Props) {
  const toast = useToast();
  const [rows, setRows] = useState<CRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  const [segPop, setSegPop] = useState<{ code: string; name: string; segs: { name: string; code: string; reg: 'hi' | 'lo' | null }[] } | null>(null);
  const [page, setPage] = useState(1);
  const [step, setStep] = useState<'list' | 'choose' | 'link'>('list');
  const [choice, setChoice] = useState<'new' | 'link'>('new');
  const [all, setAll] = useState<CRow[]>([]);
  const [allLoading, setAllLoading] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<ConsigneeRow | null>(null);

  const intl = !isIndia(customer?.country);
  const origin = intl ? 'international' : 'domestic';

  const fetchRows = useCallback(async () => {
    if (!customer?.db_id) return;
    setLoading(true);
    try {
      const r = await api.get('/consignees', { params: { customer_id: customer.db_id } });
      setRows((Array.isArray(r.data?.data) ? r.data.data : []).map(toRow));
    } catch (e: any) {
      toast.error('Failed to load consignees', e?.response?.data?.message ?? 'Please try again.');
      setRows([]);
    } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer?.db_id]);

  const fetchAll = useCallback(async () => {
    setAllLoading(true);
    try {
      const r = await api.get('/consignees');
      setAll((Array.isArray(r.data?.data) ? r.data.data : []).map(toRow));
    } catch { setAll([]); }
    finally { setAllLoading(false); }
  }, []);

  useEffect(() => {
    if (open) { fetchRows(); fetchAll(); setStep('list'); }
    else { setQ(''); setRows([]); setStep('list'); setPage(1); }
  }, [open, fetchRows, fetchAll]);

  useEffect(() => {
    if (!open) return;
    const b = document.body.style.overflow, h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden'; document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);

  /* Same-origin consignees not mapped to this customer yet. */
  const available = useMemo(() => all
    .filter(c => isIndia(c.country) === !intl && !rows.some(r => r.db_id === c.db_id))
    .sort((a, b) => a.company.localeCompare(b.company)), [all, rows, intl]);

  const ql = q.trim().toLowerCase();
  const filtered = useMemo(() => !ql ? rows : rows.filter(r =>
    [r.id, r.company, r.type, r.classification, r.segment, segsOf(r).map(s => `${s.code ?? ''} ${s.name}`).join(' '),
      r.country, r.state, r.city, r.contact, r.email, r.phone, statusOf(r), r.sameAs ? 'same as customer' : 'independent']
      .join(' ').toLowerCase().includes(ql)), [rows, ql]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const pg = Math.min(page, pages);
  const slice = filtered.slice((pg - 1) * PAGE, pg * PAGE);
  useEffect(() => { setPage(1); }, [ql]);

  if (!open || !customer) return null;

  const custSub = <>{customer.company} · {customer.id} · {origin} customer</>;
  const custById = (id: number | null) => rows.flatMap(r => r.customers).find(c => c.id === id) ?? null;

  return (
    <>
      {step === 'list' && (
        <Shell wide icon={I.truck} title={title} sub={custSub} onClose={onClose}
          footNote={<>Changes apply to <b className="cmc-chip">{customer.id}</b> · only {origin} consignees can be mapped</>}
          footBtns={<>
            <button type="button" className="cmc-btn cmc-btn--g" onClick={onClose}>Cancel</button>
            <button type="button" className="cmc-btn cmc-btn--p" onClick={onClose}>{ic(I.check)}Save Mapping</button>
          </>}>
          <div className="cmc-card">
            <div className="cmc-sec">
              <span className="cmc-sec__ico">{ic(I.truck)}</span>
              <div className="cmc-sec__t">
                <b>MAPPED CONSIGNEES <span className="cmc-badge">{rows.length}</span></b>
                <small>Consignees that receive goods for {customer.company}</small>
              </div>
              <div className="cmc-q">
                {ic(I.search, 14)}
                <input type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Search consignee, code, segment or country..." />
                {q && <button type="button" className="cmc-q__x" aria-label="Clear search" onClick={() => setQ('')}>{ic(I.x, 12)}</button>}
              </div>
              <button type="button" className="cmc-addbtn" onClick={() => { setChoice('new'); setStep('choose'); }}>{ic(I.plus, 13)}Map Consignee</button>
            </div>
            <div className="cmc-tw">
              <table className="cmc-tbl">
                <colgroup>
                  <col style={{ width: 52 }} /><col style={{ width: 96 }} /><col style={{ width: 230 }} /><col style={{ width: 200 }} />
                  <col style={{ width: 190 }} /><col style={{ width: 160 }} /><col style={{ width: 210 }} /><col style={{ width: 210 }} />
                  <col style={{ width: 130 }} /><col style={{ width: 92 }} />
                </colgroup>
                <thead><tr>
                  <th>Sr. No</th><th>Consignee Code</th><th className="is-l">Consignee</th><th>Consignee Origin</th><th>Consignee Segment</th>
                  <th>Classification &amp; Flags</th><th className="is-l">Location</th><th className="is-l">Contact Person</th><th>Compliant Status</th><th>Action</th>
                </tr></thead>
                <tbody>
                  {loading ? Array.from({ length: 3 }).map((_, i) => (
                    <tr key={`sk${i}`} className="cmc-skel">{Array.from({ length: 10 }).map((__, c) => <td key={c}><span /></td>)}</tr>
                  )) : rows.length === 0 ? (
                    <tr><td colSpan={10}><div className="cmc-none">No consignees mapped to this customer yet — use <b>Map Consignee</b> to map one.</div></td></tr>
                  ) : filtered.length === 0 ? (
                    <tr><td colSpan={10}><div className="cmc-none">No mapped consignee matches “{q}”</div></td></tr>
                  ) : slice.map((r, i) => {
                    const segs = segsOf(r);
                    const seg = segs[0];
                    const fk = r.classification ? flagKind(r.classification) : null;
                    const src = r.sameAs ? custById(r.primaryCustomerId) : null;
                    return (
                      <tr key={r.db_id || r.id}>
                        <td><span className="cmc-sr">{(pg - 1) * PAGE + i + 1}</span></td>
                        <td><span className="cmc-idcell"><span className="cmc-idpill">{r.id}</span><span className="cmc-iddate">{dmy(parseDate(r.raw?.created_at ?? r.raw?.createdAt) ?? dummyCreated(r.id))}</span></span></td>
                        <td className="is-l">
                          <div className="cmc-name">
                            <span className="cmc-name__ico">{ic(I.truck, 15)}</span>
                            <div className="cmc-name__t">
                              <b title={r.company}>{r.company || '—'}</b>
                              {r.type && <span className="cmc-type"><i />{r.type}</span>}
                              {(r.state || r.country) && <span className="cmc-name__loc">{ic(I.pin, 11)}{[r.state, r.country].filter(Boolean).join(', ')}</span>}
                            </div>
                          </div>
                        </td>
                        <td>
                          {r.sameAs ? (
                            <div className="cmc-src is-same" title={src ? `Profile copied from customer ${src.name} (${src.code})` : 'Profile copied from the customer'}>
                              <span className="cmc-src__tag">{ic(I.copy, 11)}Same as Customer</span>
                              <b>{src?.name || customer.company}</b>
                              <span className="cmc-src__m"><em>{src?.code || customer.id}</em>{src?.type && <i>{src.type}</i>}</span>
                            </div>
                          ) : (
                            <div className="cmc-src is-ind" title="Consignee created with its own details">
                              <span className="cmc-src__tag">{ic(I.user, 11)}Independent</span>
                              <b>New Consignee Profile</b>
                              <span className="cmc-src__m"><i>Own details &amp; documents</i></span>
                            </div>
                          )}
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
                            <b>{r.contact || '—'}</b>
                            {r.phone && <span className={r.wa ? 'is-wa' : ''}>{ic(I.phone, 11)}{r.phone}</span>}
                            {r.email && <span>{ic(I.mail, 11)}<a href={`mailto:${r.email}`} title={r.email}>{r.email}</a></span>}
                          </div>
                        </td>
                        <td><Status r={r} /></td>
                        <td>
                          <div className="cmc-acts">
                            <Tooltip label="Unmap Consignee">
                              <button type="button" className="cmc-act" aria-label="Unmap Consignee"
                                onClick={() => toast.info('Unmap Consignee', 'Coming soon.')}>{ic(I.unlink, 15)}</button>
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
                  {filtered.length ? <>Showing <b>{(pg - 1) * PAGE + 1}–{Math.min(pg * PAGE, filtered.length)}</b> of <b>{filtered.length}</b> consignee{filtered.length === 1 ? '' : 's'}</> : <>Showing <b>0</b> of <b>0</b> consignees</>}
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
        <Shell icon={I.truck} title="Map Consignee" sub={<>{customer.company} · {customer.id} · add a new consignee or link existing ones</>}
          onClose={() => setStep('list')} z={1095}
          footNote="Consignees are mapped to customers of the same origin"
          footBtns={<>
            <button type="button" className="cmc-btn cmc-btn--g" onClick={() => setStep('list')}>{ic(I.back)} Back</button>
            <button type="button" className="cmc-btn cmc-btn--p" onClick={() => {
              if (choice === 'link') { setStep('link'); return; }
              setStep('list'); setEditing(null); setAddOpen(true);
            }}>Continue {ic(I.next)}</button>
          </>}>
          <div className="cmc-card">
            <div className="cmc-sec">
              <span className="cmc-sec__ico">{ic(I.truck)}</span>
              <div className="cmc-sec__t"><b>HOW DO YOU WANT TO MAP?</b><small>Choose how the consignee for {customer.company} should be added</small></div>
            </div>
            <div className="cmcc-grid">
              {([
                { k: 'new' as const, ico: I.plus, t: 'Add New Consignee', tag: 'Create', dis: false,
                  d: <>Create a new {origin} consignee — the form opens already linked to {customer.company}.</>,
                  pts: ['Full consignee form · stage 1 & 2', `${customer.company} linked as primary customer`, 'Saved to the consignee master'] },
                { k: 'link' as const, ico: I.link, t: 'Link Existing Consignees', tag: 'Link', dis: !allLoading && available.length === 0,
                  d: <>Pick one or more existing {origin} consignees and map them to {customer.company}.</>,
                  pts: ['Multi-select from the consignee master', `Only ${origin} consignees not yet mapped`, allLoading ? 'Checking available consignees…' : `${available.length} consignee${available.length === 1 ? '' : 's'} available`] },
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

      {step === 'link' && (
        <LinkExisting
          customer={customer} origin={origin} available={available} loading={allLoading}
          onBack={() => setStep('choose')}
          onMapped={() => { setStep('list'); fetchRows(); fetchAll(); }}
        />
      )}

      <AddConsigneeModal
        open={addOpen}
        consignee={editing}
        preselectedCustomerId={customer.id}
        existingMirrorCount={rows.filter(r => r.sameAs).length}
        onClose={() => { setAddOpen(false); setEditing(null); }}
        onSaved={() => { fetchRows(); fetchAll(); }}
      />
      {segPop && createPortal(        <PartyListModal kind="seg" who="Consignee" code={segPop.code} name={segPop.name} domestic={!intl}          segs={segPop.segs} contacts={[]} onClose={() => setSegPop(null)} />,        document.body,      )}
    </>
  );
}

/* Step 3 — Link Existing Consignees: multi-select dropdown + selected preview. */
function LinkExisting({ customer, origin, available, loading, onBack, onMapped }: {
  customer: CustomerLite; origin: string; available: CRow[]; loading: boolean; onBack: () => void; onMapped: () => void;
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
  const picked = sel.map(id => byId.get(id)).filter((x): x is CRow => !!x);

  const ql = q.trim().toLowerCase();
  const list = available.filter(c => !ql || [c.company, c.id, c.type, c.state, c.country, c.contact].join(' ').toLowerCase().includes(ql));
  const allOn = list.length > 0 && list.every(c => sel.includes(c.db_id));
  const toggle = (id: number) => { setErr(false); setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]); };
  const toggleAll = () => setSel(s => allOn ? s.filter(id => !list.some(c => c.db_id === id)) : [...s, ...list.map(c => c.db_id).filter(id => !s.includes(id))]);

  const place = () => {
    const r = trigRef.current?.getBoundingClientRect(); if (!r) return;
    const below = window.innerHeight - r.bottom - 16;
    const up = below < 300 && r.top > below;
    const room = (up ? r.top - 22 : below - 6) - 64;
    setPos({ left: r.left, width: r.width, ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }), ['--cmc-lh' as any]: `${Math.max(160, Math.min(340, room))}px` });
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
    const ok: CRow[] = []; const failed: string[] = [];
    for (const c of picked) {
      try { await api.post(`/consignees/${c.db_id}/map-customer`, { customer_id: customer.db_id }); ok.push(c); }
      catch (e: any) { failed.push(`${c.company}: ${e?.response?.data?.message ?? 'failed'}`); }
    }
    setBusy(false);
    if (ok.length) toast.success(ok.length > 1 ? `${ok.length} consignees mapped to ${customer.company}` : `${ok[0].company} mapped to ${customer.company}`);
    if (failed.length) toast.error(`Could not map ${failed.length} consignee${failed.length === 1 ? '' : 's'}`, failed.join(' · '));
    if (ok.length) onMapped();
  };

  const IC_CAT = ic(I.cat, 11), IC_PIN = ic(I.pin, 11), IC_USR = ic(I.user, 11);
  return (
    <Shell icon={I.link} title="Map Consignee" sub={<>Map one or more {origin} consignees to {customer.company}</>}
      onClose={onBack} z={1095}
      footNote="Fields marked * are required"
      footBtns={<>
        <button type="button" className="cmc-btn cmc-btn--g" onClick={onBack} disabled={busy}>{ic(I.back)} Back</button>
        <button type="button" className="cmc-btn cmc-btn--p" onClick={doMap} disabled={!sel.length || busy}>
          {ic(I.link, 13)} {busy ? 'Mapping…' : picked.length > 1 ? `Map ${picked.length} Consignees` : 'Map Consignee'}
        </button>
      </>}>
      <div className="cmc-card">
        <div className="cmc-sec">
          <span className="cmc-sec__ico">{ic(I.truck)}</span>
          <div className="cmc-sec__t"><b>SELECT CONSIGNEES</b><small>{loading ? 'Loading consignees…' : `${available.length} ${origin} consignee${available.length === 1 ? '' : 's'} available · already mapped consignees are hidden`}</small></div>
        </div>
        <div className={`cmc-f${err ? ' is-err' : ''}`}>
          <label>Consignees <i className="cmc-req">*</i></label>
          <button type="button" ref={trigRef} className={`cmc-trig${open ? ' is-open' : ''}`} onClick={() => { setQ(''); setOpen(o => !o); }} disabled={loading}>
            <span className="cmc-trig__v">
              {!picked.length
                ? <span className="cmc-ph">{loading ? 'Loading consignees…' : `Select ${origin} consignees`}</span>
                : <>
                    {picked.slice(0, 3).map(c => <span key={c.db_id} className="cmc-chipx"><span className="cmc-av cmc-av--xs">{initials(c.company)}</span>{c.company}</span>)}
                    {picked.length > 3 && <span className="cmc-chipx cmc-chipx--more">+{picked.length - 3} more</span>}
                  </>}
            </span>
            <span className="cmc-chev">{ic(I.chev, 14)}</span>
          </button>
          {err && <span className="cmc-errmsg">Select at least one consignee to map</span>}
        </div>

        <div className="cmc-prev">
          {!picked.length ? (
            <div className="cmc-empty">{ic(I.truck, 18)}<span>Select one or more consignees to see their details here.</span></div>
          ) : (
            <>
              <div className="cmc-sel__hd"><b>{picked.length} consignee{picked.length === 1 ? '' : 's'} selected</b><button type="button" className="cmc-clr" onClick={() => setSel([])}>Clear all</button></div>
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
        <div ref={menuRef} className="cmc-menu" style={pos} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}>
          <style>{CSS}</style>
          <div className="cmc-msearch">{ic(I.search, 13)}<input autoFocus type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name, code, category, country or contact…" /></div>
          <div className="cmc-mlist">
            {list.length ? (
              <>
                <div className="cmc-gh">{origin === 'international' ? 'International' : 'Domestic'} Consignees<span>{list.length}</span>
                  <button type="button" className="cmc-all" onClick={toggleAll}>{allOn ? 'Deselect all' : 'Select all'}</button>
                </div>
                {list.map(c => {
                  const on = sel.includes(c.db_id);
                  return (
                    <button key={c.db_id} type="button" className={`cmc-opt${on ? ' is-on' : ''}`} onClick={() => toggle(c.db_id)}>
                      <span className="cmc-box">{ic(I.check, 11, 3)}</span>
                      <span className="cmc-av">{initials(c.company)}</span>
                      <span className="cmc-opt__b">
                        <span className="cmc-opt__t"><b>{c.company}</b><span className="cmc-code">{c.id}</span></span>
                        <span className="cmc-meta"><span>{IC_CAT}{c.type || '—'}</span><i /><span>{IC_PIN}{[c.state, c.country].filter(Boolean).join(', ') || '—'}</span><i /><span>{IC_USR}{c.contact || '—'}</span></span>
                      </span>
                      <Status r={c} />
                    </button>
                  );
                })}
              </>
            ) : (
              <div className="cmc-mempty">{q ? `No consignees match “${q}”` : `All ${origin} consignees are already mapped`}</div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </Shell>
  );
}

export const CSS = `
.cmc-ov { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; padding: 20px 12px; background: radial-gradient(ellipse 80% 70% at 50% 45%, rgba(14,116,144,.34) 0%, rgba(8,47,73,.58) 60%, rgba(4,30,46,.72) 100%); backdrop-filter: blur(8px) saturate(1.1); font-family: 'DM Sans', var(--font-sans, sans-serif); animation: cmcIn .16s ease-out; }
.cmc-ov *, .cmc-ov *::before, .cmc-ov *::after, .cmc-menu, .cmc-menu * { box-sizing: border-box; }
@keyframes cmcIn { from { opacity: 0; } to { opacity: 1; } }
.cmc-modal { width: 860px; max-width: calc(100vw - 40px); max-height: calc(100vh - 40px); display: flex; flex-direction: column; border-radius: 18px; overflow: hidden; background: var(--vz-card-bg, #fff); box-shadow: 0 30px 80px rgba(0,0,0,.4); }
.cmc-modal.is-wide { width: min(1600px, calc(100vw - 120px)); max-width: calc(100vw - 24px); }
.cmc-hd { display: flex; align-items: center; gap: 12px; padding: 14px 16px; background: radial-gradient(circle at 88% 15%, rgba(255,255,255,.14) 0%, transparent 45%), radial-gradient(circle at 10% 95%, rgba(255,255,255,.08) 0%, transparent 40%), linear-gradient(120deg, #0b4f63 0%, #0e7490 38%, #0891b2 70%, #22d3ee 100%); color: #fff; }
.cmc-hd__ico { width: 42px; height: 42px; flex: 0 0 42px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; background: rgba(255,255,255,.16); box-shadow: inset 0 0 0 1px rgba(255,255,255,.3); }
.cmc-hd__mid { flex: 1; min-width: 0; }
.cmc-hd__t { font-size: 16px; font-weight: 800; }
.cmc-hd__s { font-size: 12px; opacity: .88; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cmc-hd__x { width: 32px; height: 32px; border-radius: 10px; border: 1px solid rgba(255,255,255,.3); background: rgba(255,255,255,.14); color: #fff; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.cmc-bd { flex: 1; min-height: 0; overflow: auto; padding: 8px; background: #f4fbfd; scrollbar-width: thin; scrollbar-color: #22d3ee #e0f7fb; }
.cmc-ft { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 16px; border-top: 1px solid #e3f4f7; background: var(--vz-card-bg, #fff); }
.cmc-ft__note { display: inline-flex; align-items: center; gap: 6px; font-size: 10.5px; font-weight: 600; color: #5f7d8b; background: #fff; border: 1px solid #dcebf0; border-radius: 999px; padding: 6px 12px; }
[data-bs-theme="dark"] .cmc-ft__note { background: transparent; border-color: rgba(34,211,238,.2); color: #94a3b8; }
.cmc-ft__b { display: flex; gap: 8px; }
.cmc-chip { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 6px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font-size: 10.5px; font-weight: 800; margin: 0 2px; }
.cmc-btn { display: inline-flex; align-items: center; gap: 6px; height: 38px; padding: 0 16px; border-radius: 10px; font: 700 12.5px/1 'DM Sans', sans-serif; cursor: pointer; transition: transform .14s, box-shadow .14s; }
.cmc-btn--g { border: 1px solid #d4eef4; background: #fff; color: #0e7490; }
.cmc-btn--g:hover:not(:disabled) { background: #ecfeff; }
.cmc-btn--p { border: 0; color: #fff; background: linear-gradient(135deg, #0e7490, #0891b2 60%, #22c3dd); box-shadow: 0 6px 14px -8px rgba(8,145,178,.8); }
.cmc-btn--p:hover:not(:disabled) { transform: translateY(-1px); }
.cmc-btn:disabled { opacity: .5; cursor: not-allowed; }

.cmc-card { position: relative; background: #fff; border: 1px solid #e3f4f7; border-radius: 14px; padding: 0 8px 8px 12px; overflow: hidden; }
.cmc-card::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: linear-gradient(180deg, #22d3ee, #0891b2, #155e75); }
.cmc-sec { display: flex; align-items: center; gap: 8px; padding: 8px 0; margin-bottom: 8px; border-bottom: 1px solid #ecf8fb; flex-wrap: wrap; }
.cmc-sec__ico { width: 30px; height: 30px; flex: 0 0 30px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; background: #ecfeff; border: 1px solid #bfe9f1; color: #0891b2; }
.cmc-sec__t { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 2px; }
.cmc-sec__t b { font-size: 11px; font-weight: 800; letter-spacing: .08em; color: #0e7490; display: inline-flex; align-items: center; gap: 6px; }
.cmc-sec__t small { font-size: 10.5px; font-weight: 500; color: #5fb4c6; }
.cmc-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 18px; padding: 0 6px; border-radius: 999px; background: linear-gradient(135deg, #22d3ee, #0891b2); color: #fff; font-size: 10.5px; font-weight: 800; letter-spacing: 0; }
.cmc-q { position: relative; display: flex; align-items: center; gap: 8px; width: 340px; max-width: 100%; height: 38px; padding: 0 12px; border-radius: 10px; border: 1px solid #d4eef4; background: #f8fdfe; color: #94a3b8; }
.cmc-q:focus-within { border-color: #22d3ee; box-shadow: 0 0 0 3px rgba(34,211,238,.16); background: #fff; }
.cmc-q input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; font: 500 12.5px 'DM Sans', sans-serif; color: #0f172a; }
.cmc-q__x { width: 20px; height: 20px; border-radius: 6px; border: 0; background: #e0f7fb; color: #0e7490; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.cmc-addbtn { display: inline-flex; align-items: center; gap: 6px; height: 38px; padding: 0 14px; border-radius: 10px; border: 0; color: #fff; background: linear-gradient(135deg, #0e7490, #0891b2 60%, #22c3dd); font: 700 12px/1 'DM Sans', sans-serif; cursor: pointer; box-shadow: 0 6px 14px -8px rgba(8,145,178,.8); white-space: nowrap; }

.cmc-tw { overflow-x: auto; border: 1px solid #e3f4f7; border-radius: 12px; scrollbar-width: thin; scrollbar-color: #a5e6f1 #f0fbfd; }
.cmc-tbl { width: 100%; min-width: 1570px; table-layout: fixed; border-collapse: separate; border-spacing: 0; font-size: 12px; }
.cmc-tbl thead th { position: sticky; top: 0; padding: 10px 8px; background: linear-gradient(180deg, #f0fdff, #e6fbff); border-bottom: 1px solid #d5eef3; font: 800 9.5px/1.2 'DM Sans', sans-serif; letter-spacing: .07em; text-transform: uppercase; color: #45707f; text-align: center; white-space: nowrap; }
.cmc-tbl tbody td { padding: 10px 8px; border-bottom: 1px solid #eef7f9; vertical-align: middle; text-align: center; color: #0f2b3d; }
.cmc-tbl tbody tr:last-child td { border-bottom: 0; }
.cmc-tbl tbody tr:hover td { background: #f7fdfe; }
.cmc-tbl .is-l { text-align: left; }
.cmc-sr, .cmc-idpill { display: inline-flex; align-items: center; justify-content: center; height: 24px; min-width: 24px; padding: 0 9px; border-radius: 7px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font: 800 10.5px/1 'DM Sans', sans-serif; }
.cmc-name { display: flex; align-items: center; gap: 10px; min-width: 0; }
.cmc-name__ico { flex: 0 0 34px; width: 34px; height: 34px; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(140deg, #22d3ee, #0891b2); box-shadow: 0 6px 12px -6px rgba(8,145,178,.7); }
.cmc-name__t { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.cmc-name__t > b { font: 800 12px/1.3 'DM Sans', sans-serif; color: #0c2c3a; white-space: normal; word-break: break-word; }
.cmc-type { display: inline-flex; align-items: center; gap: 5px; align-self: flex-start; height: 20px; padding: 0 8px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font: 700 10px/1 'DM Sans', sans-serif; }
.cmc-type i { width: 6px; height: 6px; border-radius: 50%; background: #0891b2; }
.cmc-name__loc { display: inline-flex; align-items: center; gap: 4px; font: 600 10.5px/1.3 'DM Sans', sans-serif; color: #64748b; }
.cmc-src { display: flex; flex-direction: column; align-items: center; gap: 4px; text-align: center; }
.cmc-src__tag { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px; border-radius: 999px; font: 700 10.5px/1 'DM Sans', sans-serif; }
.cmc-src.is-same .cmc-src__tag { background: #ecfeff; border: 1px solid #a5e6f1; color: #0e7490; }
.cmc-src.is-ind .cmc-src__tag { background: #f8fafc; border: 1px solid #e2e8f0; color: #64748b; }
.cmc-src b { font: 800 12px/1.3 'DM Sans', sans-serif; color: #0c2c3a; }
.cmc-src.is-ind b { color: #475569; }
.cmc-src__m { display: flex; align-items: center; justify-content: center; gap: 6px; flex-wrap: wrap; }
.cmc-src__m em { font-style: normal; display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 7px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font: 800 10.5px/1 'DM Sans', sans-serif; }
.cmc-src__m i { font: 600 10.5px/1.35 'DM Sans', sans-serif; font-style: normal; color: #64748b; }
.cmc-seg { display: inline-flex; flex-direction: column; align-items: center; gap: 5px; }
.cmc-segc { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.cmc-segc__b { max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; height: 24px; display: inline-flex; align-items: center; padding: 0 9px; border-radius: 7px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font: 700 10.5px/1 'DM Sans', sans-serif; }
.cmc-segc__id { font: 800 11.5px/1.2 'DM Sans', sans-serif; color: #0c2c3a; }
.cmc-reg { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px; border-radius: 999px; font: 800 10px/1 'DM Sans', sans-serif; white-space: nowrap; }
.cmc-reg i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.cmc-reg.is-hi { color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca; }
.cmc-reg.is-lo { color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; }
.cmc-more { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border: 0; border-radius: 999px; background: linear-gradient(135deg, #22d3ee, #0891b2); color: #fff; font: 800 10px/1 'DM Sans', sans-serif; cursor: pointer; }
.cmc-more:hover { filter: brightness(1.08); transform: translateY(-1px); }
.cmc-flag { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px; border-radius: 999px; font: 700 10.5px/1 'DM Sans', sans-serif; white-space: nowrap; }
.cmc-flag--gold { background: #fffbeb; border: 1px solid #fde68a; color: #b45309; }
.cmc-flag--star { background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; }
.cmc-flag--highrisk { background: #fff7ed; border: 1px solid #fed7aa; color: #c2410c; }
.cmc-flag--blacklisted { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; }
.cmc-nomap { color: #94a3b8; font-weight: 700; }
.cmc-loc { display: flex; align-items: center; gap: 10px; min-width: 0; }
.cmc-loc__ico { flex: 0 0 32px; width: 32px; height: 32px; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; background: #ecfeff; border: 1px solid #bfe9f1; color: #0891b2; }
.cmc-loc__b { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.cmc-loc__top { display: flex; align-items: center; gap: 6px; }
.cmc-loc__top b { font: 800 12px/1.3 'DM Sans', sans-serif; color: #0c2c3a; }
.cmc-loc__cc { height: 20px; padding: 0 7px; border-radius: 999px; display: inline-flex; align-items: center; background: linear-gradient(135deg, #22d3ee, #0891b2); color: #fff; font: 800 10px/1 'DM Sans', sans-serif; }
.cmc-loc__row { display: flex; align-items: center; gap: 6px; font: 600 10.5px/1.35 'DM Sans', sans-serif; color: #64748b; flex-wrap: wrap; }
.cmc-loc__row i { width: 3px; height: 3px; border-radius: 50%; background: #a7c4cf; }
.cmc-loc__row em { font: 800 9.5px/1 'DM Sans', sans-serif; font-style: normal; color: #0e7490; letter-spacing: .4px; margin-right: 4px; }
.cmc-contact { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.cmc-contact > b { display: flex; align-items: center; gap: 6px; min-width: 0; }
.cmc-contact > b .cmc-contact__n { display: block; font: inherit; color: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmc-contact b { font: 800 12px/1.3 'DM Sans', sans-serif; color: #0c2c3a; }
.cmc-contact span { display: inline-flex; align-items: center; gap: 5px; font: 600 10.5px/1.35 'DM Sans', sans-serif; color: #64748b; min-width: 0; }
.cmc-contact span.is-wa svg { color: #16a34a; }
.cmc-contact a { color: inherit; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmc-contact a:hover { color: #0891b2; }
.cmc-st { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px; border-radius: 999px; font: 700 10.5px/1 'DM Sans', sans-serif; white-space: nowrap; background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; }
.cmc-st i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.cmc-st.is-no { background: #fef2f2; border-color: #fecaca; color: #b91c1c; }
.cmc-acts { display: inline-flex; gap: 5px; justify-content: center; }
.cmc-act { width: 40px; height: 40px; border-radius: 10px; border: 0; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: #0e7490; background: linear-gradient(150deg, #ffffff 0%, #e6fafd 100%); box-shadow: 0 2px 6px -2px rgba(8,145,178,.35), inset 0 1px 0 #fff; transition: all .18s; }
.cmc-act:hover:not(:disabled) { color: #fff; transform: translateY(-1px); background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); box-shadow: 0 8px 16px -6px rgba(8,145,178,.7); }
.cmc-act svg { width: 15px; height: 15px; }
.cmc-act:disabled { opacity: .45; cursor: not-allowed; }
.cmc-none { padding: 22px 12px; text-align: center; font: 600 12px 'DM Sans', sans-serif; color: #64748b; }
.cmc-none b { color: #0e7490; }
.cmc-skel td span { display: inline-block; width: 70%; height: 12px; border-radius: 6px; background: linear-gradient(90deg, #eef7f9 25%, #e0f2f6 37%, #eef7f9 63%); background-size: 400% 100%; animation: cmcSk 1.2s ease infinite; }
@keyframes cmcSk { 0% { background-position: 100% 50%; } 100% { background-position: 0 50%; } }
.cmc-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 0 0; flex-wrap: wrap; }
.cmc-pg-info { font: 600 11.5px 'DM Sans', sans-serif; color: #64748b; }
.cmc-pg-info b { color: #0c2c3a; }
.cmc-pg-ctrls { display: flex; gap: 6px; }
.cmc-pg-btn, .cmc-pg-num { height: 30px; min-width: 30px; padding: 0 10px; border-radius: 8px; border: 1px solid #d4eef4; background: #fff; color: #0e7490; font: 700 11.5px/1 'DM Sans', sans-serif; cursor: pointer; }
.cmc-pg-num.is-active { border-color: transparent; color: #fff; background: linear-gradient(135deg, #22d3ee, #0891b2); }
.cmc-pg-btn:disabled { opacity: .45; cursor: not-allowed; }

/* Choice cards */
.cmcc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.cmcc-card { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 16px; border: 1.5px solid #e2eef2; border-radius: 16px; background: #fff; text-align: left; cursor: pointer; transition: all .18s ease; font-family: 'DM Sans', sans-serif; }
.cmcc-card:hover:not(:disabled) { border-color: #a5e6f1; background: #fbfeff; }
.cmcc-card.is-on { border-color: #22d3ee; background: linear-gradient(130deg, #ecfeff, #fff 70%); box-shadow: 0 0 0 3px rgba(34,211,238,.15), 0 12px 24px -18px rgba(8,145,178,.9); }
.cmcc-card.is-dis { opacity: .5; cursor: not-allowed; }
.cmcc-card__top { display: flex; align-items: center; gap: 10px; width: 100%; margin-bottom: 4px; }
.cmcc-card__ico { width: 42px; height: 42px; flex: 0 0 42px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; background: #ecfeff; border: 1px solid #bfeaf2; color: #0891b2; }
.cmcc-card.is-on .cmcc-card__ico { background: linear-gradient(140deg, #22d3ee, #0891b2 55%, #0e7490); border-color: transparent; color: #fff; box-shadow: 0 6px 12px -6px rgba(8,145,178,.8); }
.cmcc-tag { margin-left: auto; display: inline-flex; align-items: center; height: 22px; padding: 0 10px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfeaf2; color: #0e7490; font: 800 10px/1 'DM Sans', sans-serif; letter-spacing: .4px; text-transform: uppercase; }
.cmcc-radio { width: 20px; height: 20px; flex: 0 0 20px; border-radius: 50%; border: 1.5px solid #a7c4cf; display: inline-flex; align-items: center; justify-content: center; background: #fff; }
.cmcc-card.is-on .cmcc-radio { border-color: #0891b2; }
.cmcc-card.is-on .cmcc-radio i { width: 10px; height: 10px; border-radius: 50%; background: linear-gradient(135deg, #22d3ee, #0891b2); }
.cmcc-card b { font: 800 14.5px/1.25 'DM Sans', sans-serif; color: #0f2b3d; }
.cmcc-card small { font: 500 12px/1.45 'DM Sans', sans-serif; color: #5b7688; }
.cmcc-pts { display: flex; flex-direction: column; gap: 5px; width: 100%; margin-top: 6px; padding-top: 10px; border-top: 1px dashed #d7eef4; }
.cmcc-pts span { display: flex; align-items: center; gap: 7px; font: 600 11.5px/1.3 'DM Sans', sans-serif; color: #33505f; }
.cmcc-pts svg { flex: 0 0 16px; width: 16px; height: 16px; padding: 3px; border-radius: 50%; background: #ecfdf5; color: #059669; }

/* Link existing — field, dropdown, preview */
.cmc-f { display: flex; flex-direction: column; gap: 5px; margin-bottom: 8px; }
.cmc-f label { font: 800 9.5px/1 'DM Sans', sans-serif; letter-spacing: .07em; text-transform: uppercase; color: #45707f; }
.cmc-req { color: #f43f5e; font-style: normal; }
.cmc-trig { width: 100%; display: flex; align-items: center; gap: 8px; min-height: 42px; padding: 0 12px 0 6px; border-radius: 10px; border: 1px solid #dfeaf0; background: #fbfdfe; cursor: pointer; text-align: left; font: inherit; }
.cmc-trig.is-open { border-color: #22d3ee; box-shadow: 0 0 0 3px rgba(34,211,238,.16); background: #fff; }
.cmc-f.is-err .cmc-trig { border-color: #ef4444; }
.cmc-trig__v { flex: 1; display: flex; align-items: center; gap: 6px; overflow: hidden; min-width: 0; }
.cmc-ph { padding-left: 6px; font: 600 12.5px/1 'DM Sans', sans-serif; color: #9fb0bf; }
.cmc-chev { color: #0891b2; display: inline-flex; }
.cmc-chipx { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px 0 3px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfeaf2; color: #0f2b3d; font: 700 11.5px/1 'DM Sans', sans-serif; white-space: nowrap; }
.cmc-chipx--more { padding: 0 10px; background: linear-gradient(135deg, #22d3ee, #0891b2); border-color: transparent; color: #fff; }
.cmc-errmsg { font: 600 11px 'DM Sans', sans-serif; color: #e11d48; }
.cmc-av { flex: 0 0 32px; width: 32px; height: 32px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: linear-gradient(140deg, #22d3ee, #0891b2); color: #fff; font: 800 11px/1 'DM Sans', sans-serif; }
.cmc-av--sm { flex-basis: 30px; width: 30px; height: 30px; font-size: 10.5px; }
.cmc-av--xs { flex-basis: 22px; width: 22px; height: 22px; font-size: 9px; }
.cmc-code { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 5px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font: 800 9.5px/1 'DM Sans', sans-serif; }
.cmc-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font: 600 10.5px/1.3 'DM Sans', sans-serif; color: #64748b; }
.cmc-meta span { display: inline-flex; align-items: center; gap: 4px; }
.cmc-meta svg { color: #0891b2; }
.cmc-meta i { width: 3px; height: 3px; border-radius: 50%; background: #a7c4cf; }
.cmc-prev { border: 1px dashed #c4ecf4; border-radius: 12px; padding: 8px; background: #fbfeff; }
.cmc-empty { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 18px 8px; font: 600 12px 'DM Sans', sans-serif; color: #64748b; }
.cmc-empty svg { color: #0891b2; flex: 0 0 auto; }
/* Empty preview — prototype cnp-empty: one compact left-aligned row, dashed teal box (no outer box). */
.cmc-prev:has(> .cmc-empty) { border: 0; padding: 0; background: none; }
.cmc-prev > .cmc-empty { justify-content: flex-start; gap: 10px; padding: 14px 16px; border: 1px dashed #bfeaf2; border-radius: 12px; background: #f5fdfe; color: #6a869c; font: 500 12px/1.4 'DM Sans', sans-serif; }
[data-bs-theme="dark"] .cmc-prev > .cmc-empty { background: rgba(34,211,238,.05); border-color: rgba(34,211,238,.2); color: #94a3b8; }
[data-bs-theme="dark"] .cmc-prev:has(> .cmc-empty) { background: none; }
.cmc-sel__hd { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.cmc-sel__hd b { font: 800 11.5px 'DM Sans', sans-serif; color: #0e7490; }
.cmc-clr { border: 0; background: transparent; color: #e11d48; font: 700 11.5px 'DM Sans', sans-serif; cursor: pointer; }
.cmc-sel { display: flex; flex-direction: column; gap: 8px; max-height: 260px; overflow: auto; }
.cmc-selrow { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 10px; background: #fff; border: 1px solid #e3f4f7; }
.cmc-selrow__b { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.cmc-selrow__t { display: flex; align-items: center; gap: 6px; }
.cmc-selrow__t b { font: 800 12.5px/1.2 'DM Sans', sans-serif; color: #0c2c3a; }
.cmc-rm { width: 24px; height: 24px; border-radius: 7px; border: 0; background: #fff1f2; color: #e11d48; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.cmc-menu { position: fixed; z-index: 1100; display: flex; flex-direction: column; border-radius: 14px; background: #fff; border: 1px solid #c4ecf4; box-shadow: 0 24px 48px -16px rgba(8,80,110,.35); overflow: hidden; font-family: 'DM Sans', sans-serif; }
.cmc-msearch { display: flex; align-items: center; gap: 8px; margin: 8px; padding: 0 12px; height: 38px; border-radius: 10px; background: #f4fbfd; border: 1px solid #d4eef4; color: #0891b2; }
.cmc-msearch input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; font: 500 12.5px 'DM Sans', sans-serif; color: #0f172a; }
.cmc-mlist { max-height: var(--cmc-lh, 300px); overflow: auto; padding: 0 6px 6px; scrollbar-width: thin; scrollbar-color: #22d3ee #e0f7fb; }
.cmc-gh { display: flex; align-items: center; gap: 6px; padding: 6px 8px; font: 800 9.5px/1 'DM Sans', sans-serif; letter-spacing: .7px; text-transform: uppercase; color: #0e7490; }
.cmc-gh > span { display: inline-flex; align-items: center; height: 16px; padding: 0 6px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfe9f1; }
.cmc-all { margin-left: auto; border: 0; background: transparent; color: #0891b2; font: 800 10.5px 'DM Sans', sans-serif; text-transform: none; letter-spacing: 0; cursor: pointer; }
.cmc-opt { width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px; border: 0; border-radius: 10px; background: transparent; cursor: pointer; text-align: left; font: inherit; }
.cmc-opt:hover { background: #f3fbfd; }
.cmc-opt.is-on { background: #ecfeff; }
.cmc-box { width: 18px; height: 18px; flex: 0 0 18px; border-radius: 6px; border: 1.5px solid #a5dfeb; background: #fff; display: inline-flex; align-items: center; justify-content: center; color: transparent; }
.cmc-opt.is-on .cmc-box { background: linear-gradient(135deg, #22d3ee, #0891b2); border-color: transparent; color: #fff; }
.cmc-opt__b { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.cmc-opt__t { display: flex; align-items: center; gap: 6px; }
.cmc-opt__t b { font: 700 12.5px/1.2 'DM Sans', sans-serif; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmc-opt.is-on .cmc-opt__t b { font-weight: 800; color: #0c2c3a; }
.cmc-mempty { padding: 16px; text-align: center; font: 600 12px 'DM Sans', sans-serif; color: #94a3b8; }

[data-bs-theme="dark"] .cmc-bd { background: #0b1820; }
[data-bs-theme="dark"] .cmc-card, [data-bs-theme="dark"] .cmcc-card, [data-bs-theme="dark"] .cmc-menu, [data-bs-theme="dark"] .cmc-selrow { background: #10202a; border-color: rgba(34,211,238,.18); }
[data-bs-theme="dark"] .cmc-ft { border-top-color: rgba(34,211,238,.14); }
[data-bs-theme="dark"] .cmc-tbl thead th { background: rgba(34,211,238,.06); border-bottom-color: rgba(34,211,238,.18); color: #94a3b8; }
[data-bs-theme="dark"] .cmc-tbl tbody td { border-bottom-color: rgba(34,211,238,.08); color: #e2f4f7; }
[data-bs-theme="dark"] .cmc-tbl tbody tr:hover td { background: rgba(34,211,238,.05); }
[data-bs-theme="dark"] :is(.cmc-name__t > b, .cmc-src b, .cmc-segc__id, .cmc-loc__top b, .cmc-contact b, .cmcc-card b, .cmc-selrow__t b, .cmc-opt__t b, .cmc-pg-info b) { color: #e5fbff; }
[data-bs-theme="dark"] :is(.cmc-q, .cmc-trig, .cmc-msearch, .cmc-prev) { background: rgba(34,211,238,.05); border-color: rgba(34,211,238,.2); }
[data-bs-theme="dark"] :is(.cmc-q input, .cmc-msearch input) { color: #e2f4f7; }
[data-bs-theme="dark"] :is(.cmc-btn--g, .cmc-pg-btn, .cmc-pg-num:not(.is-active)) { background: transparent; border-color: rgba(34,211,238,.3); color: #67e8f9; }
[data-bs-theme="dark"] .cmc-tw { border-color: rgba(34,211,238,.18); }

/* Header icon + close — prototype cpo-hd: white→teal tile with a teal icon, translucent close button */
.cmc-hd { gap: 12px !important; padding: 14px 18px !important; background: linear-gradient(110deg, #0e7490, #0891b2 50%, #06b6d4 80%, #22d3ee) !important; }
.cmc-hd__ico { width: 42px !important; height: 42px !important; flex: 0 0 42px !important; border-radius: 13px !important; display: flex !important; align-items: center !important; justify-content: center !important; color: #0891b2 !important; background: rgba(255,255,255,.96) !important; border: 0 !important; box-shadow: inset 0 1px 0 rgba(255,255,255,.7), 0 4px 12px rgba(8,47,73,.25) !important; }
.cmc-hd__ico svg { stroke: #0891b2 !important; width: 22px; height: 22px; }
.cmc-hd__t { color: #fff; font-size: 19px !important; font-weight: 800 !important; letter-spacing: -.3px; line-height: 1.2; text-shadow: 0 1px 2px rgba(0,0,0,.15); }
.cmc-hd__s { color: rgba(255,255,255,.85); opacity: 1 !important; font-size: 12px !important; font-weight: 500; margin-top: 3px !important; line-height: 1.35; }
.cmc-hd__x { width: 32px !important; height: 32px !important; flex: 0 0 32px !important; border-radius: 10px !important; display: flex !important; align-items: center !important; justify-content: center !important; background: rgba(255,255,255,.16) !important; border: 1px solid rgba(255,255,255,.25) !important; color: #fff !important; box-shadow: none !important; backdrop-filter: blur(4px); }
.cmc-hd__x:hover { background: rgba(255,255,255,.28) !important; color: #fff !important; }
.cmc-hd__x svg { stroke: #fff !important; }
.cmc-hd { position: relative; overflow: hidden; }.cmc-hd::before { content: ''; position: absolute; inset: 0; background: radial-gradient(ellipse at 0% 120%, rgba(8,47,73,.35), transparent 55%); pointer-events: none; }.cmc-hd::after { content: ''; position: absolute; right: -40px; top: -60px; width: 220px; height: 220px; border-radius: 50%; border: 26px solid rgba(255,255,255,.08); pointer-events: none; }.cmc-hd > * { position: relative; z-index: 1; }
.cmc-modal { border-radius: 26px !important; border: 1px solid rgba(255,255,255,.7) !important; overflow: hidden; background: linear-gradient(180deg, #f4fbfd 0%, #eef7fa 100%) !important; box-shadow: 0 50px 120px -30px rgba(8,47,73,.7), 0 0 0 6px rgba(255,255,255,.12) !important; }
[data-bs-theme="dark"] .cmc-modal { background: #0b1626 !important; border-color: rgba(148,163,184,.22) !important; box-shadow: 0 50px 120px -30px rgba(0,0,0,.8), 0 0 0 6px rgba(255,255,255,.05) !important; }
.cmc-used { display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; height: 20px; margin-top: 4px; padding: 0 8px; border-radius: 999px; background: #fffbeb; border: 1px solid #fde68a; color: #b45309; font: 800 9.5px/1 'DM Sans', sans-serif; letter-spacing: .1px; white-space: nowrap; }
.cmc-used svg { stroke: currentColor; }
[data-bs-theme="dark"] .cmc-used { background: rgba(245,158,11,.12); border-color: rgba(245,158,11,.35); color: #fcd34d; }
.cmc-idcell { display: inline-flex; flex-direction: column; align-items: center; gap: 5px; }
.cmc-iddate { display: block; font-size: 10.5px; font-weight: 600; color: #6a869c; white-space: nowrap; text-align: center; }
[data-bs-theme="dark"] .cmc-iddate { color: #94a3b8; }
[data-bs-theme="dark"] .cmc-hd__ico { background: linear-gradient(145deg, #e0f7fb, #a5f3fc) !important; color: #0e7490 !important; }
@media (max-width: 760px) {
  .cmcc-grid { grid-template-columns: 1fr; }
  .cmc-q { width: 100%; }
}
/* Buttons — 40px like every form / pop-up button. */
:is(.cmc-btn, .cmc-addbtn) { height: 40px !important; min-height: 40px !important; max-height: 40px !important; padding-top: 0 !important; padding-bottom: 0 !important; box-sizing: border-box !important; display: inline-flex !important; align-items: center !important; justify-content: center !important; }
`;
