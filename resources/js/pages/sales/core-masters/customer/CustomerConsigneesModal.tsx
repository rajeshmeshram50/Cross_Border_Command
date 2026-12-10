import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import AddCustomerModalShimmer from './AddCustomerModalShimmer';
import { FLAG_ICON, flagKind, compliantOf, riskOf, isHighReg, PartyInfoPopup, dmy, parseDate, type FlagKind, WA_GLYPH } from '../PartyListKit';
import { isDomesticCountry as isIndia, mailComposeLink } from '../partyOrigin';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import DeleteConfirmModal from '../../../../components/ui/DeleteConfirmModal';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupSearch, MasterPopupAction, MasterPopupTableBox, MasterChoices, MasterChoice, MasterPopupEmpty,
  MasterTable, MasterPager, MkSr, MkCode, MkTag, MkStack, MkId, MkRow, MkPill, MkBadge, MkEntity, MkPerson, MkLine, MkLineSep,
  MkDash, MkActions, MkAction, MkClip, MkLoc, MasterField, MasterPicker, type MasterColumn, type MkTone, type MasterPickOption,
} from '../../../../components/master-kit';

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
  country: string; iso: string; state: string; city: string; pin: string; gst: string;
  contact: string; desig: string; phone: string; email: string; wa: boolean;
  sameAs: boolean; primaryCustomerId: number | null; customers: MappedCust[];
  customer_ids: number[];
  raw: any;
}

/* The Add Consignee form (the full Customer / Consignee form) downloads only when it is needed - warmed when
   the "How do you want to map?" step opens, so Continue shows it at once. */
const loadAddConsignee = () => import('../consignee/AddConsigneeModal');
const AddConsigneeModal = lazy(loadAddConsignee);

const PAGE = 5;
/* Flag kind -> kit pill tone (same as the Customer list). */
const FLAG_TONE: Record<FlagKind, MkTone> = { gold: 'gold', star: 'teal', highrisk: 'amber', blacklisted: 'crimson' };

const toRow = (d: any): CRow => ({
  id: String(d.id ?? ''), db_id: Number(d.db_id ?? 0),
  company: d.company ?? '', type: d.type ?? '', classification: d.classification ?? '', risk: d.riskLevel ?? d.risk ?? '',
  segments: Array.isArray(d.segments) ? d.segments : [], segment: d.segment ?? '',
  country: d.country ?? '', iso: d.country_iso ?? '', state: d.state ?? '', city: d.city ?? '', pin: d.pin ?? '', gst: d.stateCode ?? '',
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

/* Map / unmap 422s carry the reason in errors.customer_id (last customer, Same-as source, used on a
   Lead / Quotation / PI); anything else falls back to the message. Shared with ConsigneeCustomersModal. */
export const mapErrorOf = (e: unknown): string => {
  const d = (e as { response?: { data?: { message?: string; errors?: Record<string, string[] | string> } } })?.response?.data;
  const errs = d?.errors ? Object.values(d.errors).flat().filter(Boolean) : [];
  return errs.length ? errs.join(' ') : d?.message ?? 'Please try again.';
};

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
  const [allLoading, setAllLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [unmap, setUnmap] = useState<CRow | null>(null);
  const [unmapBusy, setUnmapBusy] = useState(false);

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

  /* The consignees that could be linked: only this customer's side (origin), read when the
     "How do you want to map?" step opens - not with the popup, which only lists the mapped ones. */
  const fetchAll = useCallback(async () => {
    setAllLoading(true);
    try {
      const r = await api.get('/consignees', { params: { origin } });
      setAll((Array.isArray(r.data?.data) ? r.data.data : []).map(toRow));
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error('Could not load consignees to link', msg ?? 'Please close and reopen this popup.');
      setAll([]);
    }
    finally { setAllLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin]);

  useEffect(() => {
    if (open) { fetchRows(); setStep('list'); }
    else { setQ(''); setRows([]); setStep('list'); setPage(1); }
  }, [open, fetchRows]);

  /* Choose step: fresh link candidates, and the Add Consignee form starts downloading. */
  useEffect(() => {
    if (!open || step !== 'choose') return;
    fetchAll();
    loadAddConsignee().catch(() => { /* the form loads again when Continue opens it */ });
  }, [open, step, fetchAll]);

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

  /* This customer is the consignee's Same-as source (not just one of its linked customers). */
  const isCopyOfThis = (r: { sameAs: boolean; primaryCustomerId: number | null }) => r.sameAs && r.primaryCustomerId === customer?.db_id;

  const ql = q.trim().toLowerCase();
  const filtered = useMemo(() => !ql ? rows : rows.filter(r =>
    [r.id, r.company, r.type, r.classification, r.segment, segsOf(r).map(s => `${s.code ?? ''} ${s.name}`).join(' '),
      r.country, r.state, r.city, r.contact, r.email, r.phone, statusOf(r), isCopyOfThis(r) ? 'same as customer' : r.sameAs ? 'linked' : 'independent']
      .join(' ').toLowerCase().includes(ql)), [rows, ql]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const pg = Math.min(page, pages);
  const slice = filtered.slice((pg - 1) * PAGE, pg * PAGE);
  useEffect(() => { setPage(1); }, [ql]);

  if (!open || !customer) return null;

  const custSub = <>{customer.company} · {customer.id} · {origin} customer</>;
  const custById = (id: number | null) => rows.flatMap(r => r.customers).find(c => c.id === id) ?? null;

  const mapCols: MasterColumn<CRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 42, render: (_, i) => <MkSr n={(pg - 1) * PAGE + i + 1} /> },
    { key: 'code', label: 'Consignee Code', width: 86, render: r => <MkCode code={r.id} date={dmy(parseDate(r.raw?.created_at ?? r.raw?.createdAt))} dateTitle="Consignee created on" /> },
    {
      key: 'name', label: 'Consignee', width: 175, align: 'left', indent: true,
      render: r => (
        <MkEntity icon={ic(I.truck, 15)} title={r.company || '—'} maxChars={15}>
          {r.type && <MkPill tone="teal" dot type title={r.type}>{r.type}</MkPill>}
          {(r.state || r.country) && <MkLine teal icon={ic(I.pin, 11)}><MkClip text={[r.state, r.country].filter(Boolean).join(', ')} max={18} /></MkLine>}
        </MkEntity>
      ),
    },
    {
      key: 'origin', label: 'Consignee Origin', width: 160,
      render: r => {
        /* A Same-as-Customer consignee copied from ANOTHER customer is a normal link for this one. */
        if (r.sameAs && !isCopyOfThis(r)) {
          const from = custById(r.primaryCustomerId);
          return (
            <MkStack>
              <MkPill tone="grey" icon={ic(I.user, 11)} title={from ? `Linked consignee — its profile is copied from ${from.name} (${from.code})` : 'Linked consignee — its profile is copied from another customer'}>Linked</MkPill>
              <MkId>Linked Consignee</MkId>
              <MkLine>{from ? <>Copied from <MkClip text={from.code || from.name || ''} max={14} /></> : 'Copied from another customer'}</MkLine>
            </MkStack>
          );
        }
        if (!r.sameAs) {
          return (
            <MkStack>
              <MkPill tone="grey" icon={ic(I.user, 11)} title="Consignee created with its own details">Independent</MkPill>
              <MkId>New Consignee Profile</MkId>
              <MkLine>Own details &amp; documents</MkLine>
            </MkStack>
          );
        }
        const src = custById(r.primaryCustomerId);
        return (
          <MkStack>
            <MkPill tone="teal" icon={ic(I.copy, 11)} title={src ? `Profile copied from customer ${src.name} (${src.code})` : 'Profile copied from the customer'}>Same as Customer</MkPill>
            <MkId><MkClip text={src?.name || customer.company} max={18} /></MkId>
            <MkRow><MkCode code={src?.code || customer.id} />{src?.type && <MkLine><MkClip text={src.type} max={12} /></MkLine>}</MkRow>
          </MkStack>
        );
      },
    },
    {
      key: 'seg', label: 'Consignee Segment', width: 118,
      render: r => {
        const segs = segsOf(r);
        const seg = segs[0];
        if (!seg) return <MkDash />;
        const reg = seg.regulatory_status ? (isHighReg(seg.regulatory_status) ? 'hi' : 'lo') : null;
        return (
          <MkStack>
            <MkTag title={seg.name}>{seg.name}</MkTag>
            {seg.code && <MkId>{seg.code}</MkId>}
            {reg && <MkBadge tone={reg === 'hi' ? 'crimson' : 'green'} dot>{reg === 'hi' ? 'High' : 'Low'} Regulatory</MkBadge>}
            {segs.length > 1 && (
              <MkBadge title={`View all ${segs.length} segments`} onClick={() => setSegPop({ code: r.id, name: r.company, segs: segs.map(sg => ({ name: sg.name, code: sg.code ?? '', reg: sg.regulatory_status ? (isHighReg(sg.regulatory_status) ? 'hi' as const : 'lo' as const) : null })) })}>
                +{segs.length - 1} more
              </MkBadge>
            )}
          </MkStack>
        );
      },
    },
    {
      key: 'flag', label: 'Classification & Flags', width: 115,
      render: r => {
        const fk = r.classification ? flagKind(r.classification) : null;
        return fk ? <MkPill tone={FLAG_TONE[fk]} icon={ic(FLAG_ICON[fk], 11)}><MkClip text={r.classification} max={10} /></MkPill> : <MkDash />;
      },
    },
    {
      key: 'loc', label: 'Location', width: 145, align: 'left',
      render: r => (isIndia(r.country)
        ? <MkLoc place={r.state || r.city || '—'} region="India" sub={r.gst ? `GST ${r.gst}` : undefined} none="No GST state code" maxChars={14} />
        : (
          /* No icon tile in the compact popup: country + code on one line, state / ZIP under it. */
          <MkPerson title={r.country || '—'} maxChars={12}
            extra={r.iso ? <MkBadge title="Country code">{r.iso}</MkBadge> : undefined}>
            <MkLine icon={ic(I.pin, 11)}>
              <MkClip text={r.state || r.city || '—'} max={10} />
              {r.pin && <><MkLineSep /><em>ZIP</em><MkClip text={r.pin} max={10} /></>}
            </MkLine>
          </MkPerson>
        )),
    },
    {
      key: 'contact', label: 'Contact Person', width: 155, align: 'left',
      render: r => {
        if (!r.contact && !r.phone && !r.email) return <MkDash />;
        return (
          <MkPerson title={r.contact || '—'} maxChars={14}>
            {r.phone && (r.wa
              ? <MkLine whatsapp icon={WA_GLYPH} title="WhatsApp enabled">{r.phone}</MkLine>
              : <MkLine icon={ic(I.phone, 11)}>{r.phone}</MkLine>)}
            {r.email && <MkLine icon={ic(I.mail, 11)}><a {...mailComposeLink(r.email)}><MkClip text={r.email} max={18} /></a></MkLine>}
          </MkPerson>
        );
      },
    },
    { key: 'comp', label: 'Compliant Status', width: 120, render: r => (statusOf(r) === 'Compliant' ? <MkPill tone="green" dot>Compliant</MkPill> : <MkPill tone="red" dot>Non Compliant</MkPill>) },
    {
      key: 'act', label: 'Action', width: 60,
      render: r => {
        /* The Same-as copy of this customer can't leave it (the API answers 422) — locked, says why. */
        const source = r.sameAs && r.primaryCustomerId === customer.db_id;
        return (
          <MkActions>
            <MkAction soft locked={source} icon={ic(I.unlink, 15)} label="Unmap Consignee"
              onClick={() => source
                ? toast.info('Cannot unmap', `${r.company} copies its profile from ${customer.company} (Same as Customer).`)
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
          icon={ic(I.truck, 22)}
          title={title}
          sub={custSub}
          onClose={onClose}
          footerStart={<MasterPopupNote icon={ic(I.info, 13)}>Changes apply to <MkCode code={customer.id} /> · only {origin} consignees can be mapped</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
            <MasterPopupButton primary onClick={onClose}>{ic(I.check)}Save Mapping</MasterPopupButton>
          </>}
        >
          <MasterPopupCard
            icon={ic(I.truck)}
            title="Mapped Consignees"
            count={rows.length}
            sub={<>Consignees that receive goods for {customer.company}</>}
            actions={<>
              <MasterPopupSearch value={q} onChange={setQ} placeholder="Search consignee, code, segment or country..." />
              <MasterPopupAction onClick={() => { setChoice('new'); setStep('choose'); }}>{ic(I.plus, 13)}Map Consignee</MasterPopupAction>
            </>}
          >
            {loading ? (
              <MasterPopupTableBox><ShimmerTable rows={3} cols={10} /></MasterPopupTableBox>
            ) : rows.length === 0 ? (
              <MasterPopupEmpty icon={ic(I.truck)} title="No consignees mapped yet">
                Use <em>Map Consignee</em> to add a new {origin} consignee or link existing ones to {customer.company}.
              </MasterPopupEmpty>
            ) : filtered.length === 0 ? (
              <MasterPopupEmpty>No mapped consignee matches “{q.trim()}”.</MasterPopupEmpty>
            ) : (
              <>
                <MasterPopupTableBox>
                  <MasterTable columns={mapCols} rows={slice} rowKey={r => r.db_id || r.id} empty="" />
                </MasterPopupTableBox>
                <MasterPager plain hideNavWhenSinglePage unit={filtered.length === 1 ? 'consignee' : 'consignees'} total={filtered.length} page={pg} pageSize={PAGE} onPage={setPage} />
              </>
            )}
          </MasterPopupCard>
        </MasterPopup>
      )}

      {step === 'choose' && (
        <MasterPopup
          size="form"
          width={900}
          icon={ic(I.truck, 22)}
          title="Map Consignee"
          sub={<>{customer.company} · {customer.id} · add a new consignee or link existing ones</>}
          onClose={() => setStep('list')}
          footerStart={<MasterPopupNote icon={ic(I.info, 13)}>Consignees are mapped to customers of the same origin</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={() => setStep('list')}>{ic(I.back)}Back</MasterPopupButton>
            <MasterPopupButton primary onClick={() => {
              if (choice === 'link') { setStep('link'); return; }
              setStep('list'); setAddOpen(true);
            }}>Continue{ic(I.next)}</MasterPopupButton>
          </>}
        >
          <MasterPopupCard icon={ic(I.truck)} title="How do you want to map?" sub={<>Choose how the consignee for {customer.company} should be added</>}>
            <MasterChoices>
              <MasterChoice
                icon={ic(I.plus, 20)} tag="Create" title="Add New Consignee"
                desc={<>Create a new {origin} consignee — the form opens already linked to {customer.company}.</>}
                points={['Full consignee form · stage 1 & 2', `${customer.company} linked as primary customer`, 'Saved to the consignee master']}
                selected={choice === 'new'} onSelect={() => setChoice('new')}
              />
              <MasterChoice
                icon={ic(I.link, 20)} tag="Link" title="Link Existing Consignees"
                desc={<>Pick one or more existing {origin} consignees and map them to {customer.company}.</>}
                points={['Multi-select from the consignee master', `Only ${origin} consignees not yet mapped`,
                  allLoading ? 'Checking available consignees…' : `${available.length} consignee${available.length === 1 ? '' : 's'} available`]}
                disabled={!allLoading && available.length === 0}
                selected={choice === 'link'} onSelect={() => setChoice('link')}
              />
            </MasterChoices>
          </MasterPopupCard>
        </MasterPopup>
      )}

      {step === 'link' && (
        <LinkExisting
          customer={customer} origin={origin} available={available} loading={allLoading}
          onBack={() => setStep('choose')}
          onMapped={() => { setStep('list'); fetchRows(); }}
        />
      )}

      {addOpen && (
        <Suspense fallback={<AddCustomerModalShimmer title="Add Consignee" />}>
          <AddConsigneeModal
            open
            consignee={null}
            preselectedCustomerId={customer.id}
            preselectedCustomerDbId={customer.db_id}
            initialOrigin={origin}
            onClose={() => setAddOpen(false)}
            onSaved={() => { fetchRows(); }}
          />
        </Suspense>
      )}
      <DeleteConfirmModal
        open={!!unmap}
        title="Unmap Consignee"
        actionVerb="Unmap"
        itemName={unmap?.company}
        subMessage={`${unmap?.company ?? 'This consignee'} will no longer receive goods for ${customer.company}. The consignee itself is not deleted.`}
        confirmLabel="Unmap"
        confirmingLabel="Unmapping..."
        confirmIcon="ri-link-unlink"
        loading={unmapBusy}
        onClose={() => { if (!unmapBusy) setUnmap(null); }}
        onConfirm={async () => {
          if (!unmap || unmapBusy) return;
          setUnmapBusy(true);
          try {
            await api.delete(`/customers/${customer.db_id}/consignees/${unmap.db_id}`);
            toast.success(`${unmap.company} unmapped from ${customer.company}`);
            setUnmap(null);
            fetchRows();
          } catch (e) {
            toast.error(`Could not unmap ${unmap.company}`, mapErrorOf(e));
          } finally { setUnmapBusy(false); }
        }}
      />
      {segPop && <PartyInfoPopup kind="seg" who="Consignee" code={segPop.code} name={segPop.name} domestic={!intl} segs={segPop.segs} contacts={[]} onClose={() => setSegPop(null)} />}
    </>
  );
}

/* Step 3 — Link Existing Consignees: the kit's rich multi-select + selected preview (Figma cnlf). */
function LinkExisting({ customer, origin, available, loading, onBack, onMapped }: {
  customer: CustomerLite; origin: string; available: CRow[]; loading: boolean; onBack: () => void; onMapped: () => void;
}) {
  const toast = useToast();
  const [sel, setSel] = useState<string[]>([]);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const picked = available.filter(c => sel.includes(String(c.db_id)));

  const options: MasterPickOption[] = available.map(c => {
    const src = c.sameAs ? c.customers.find(x => x.id === c.primaryCustomerId) ?? null : null;
    const st = statusOf(c);
    return {
      value: String(c.db_id),
      title: c.company || '—',
      initials: initials(c.company),
      code: c.id,
      tag: c.sameAs ? { label: `Same as Customer${src?.code ? ` – ${src.code}` : ''}`, icon: ic(I.copy, 10), title: src?.name ? `Profile copied from ${src.name}` : 'Profile copied from the customer' } : undefined,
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
      await api.post(`/customers/${customer.db_id}/map-consignees`, { consignee_ids: picked.map(c => c.db_id) });
      toast.success(picked.length > 1 ? `${picked.length} consignees mapped to ${customer.company}` : `${picked[0].company} mapped to ${customer.company}`);
      onMapped();
    } catch (e) {
      toast.error(`Could not map ${picked.length > 1 ? 'the consignees' : picked[0]?.company ?? 'the consignee'}`, mapErrorOf(e));
    } finally { setBusy(false); }
  };

  return (
    <MasterPopup
      size="form"
      width={900}
      icon={ic(I.link, 22)}
      title="Map Consignee"
      sub={<>Map one or more {origin} consignees to {customer.company}</>}
      onClose={onBack}
      busy={busy}
      footerStart={<MasterPopupNote icon={ic(I.info, 13)}>Fields marked * are required</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onBack} disabled={busy}>{ic(I.back)}Back</MasterPopupButton>
        <MasterPopupButton primary onClick={doMap} disabled={!sel.length || busy}>
          {ic(I.link, 13)}{busy ? 'Mapping…' : picked.length > 1 ? `Map ${picked.length} Consignees` : 'Map Consignee'}
        </MasterPopupButton>
      </>}
    >
      <MasterPopupCard
        icon={ic(I.truck)}
        title="Select Consignees"
        sub={loading ? 'Loading consignees…' : `${available.length} ${origin} consignee${available.length === 1 ? '' : 's'} available · already mapped consignees are hidden`}
      >
        <MasterField label="Consignees" required error={err ? 'Select at least one consignee to map' : undefined}>
          <MasterPicker
            options={options}
            selected={sel}
            onChange={v => { setErr(false); setSel(v); }}
            loading={loading}
            placeholder={`Select ${origin} consignees`}
            groupTitle={`${origin === 'international' ? 'International' : 'Domestic'} Consignees`}
            searchPlaceholder="Search by name, code, category, country or contact…"
            emptyHint="Select one or more consignees to see their details here."
            emptyIcon={ic(I.truck, 18)}
            noun="consignee"
          />
        </MasterField>
      </MasterPopupCard>
    </MasterPopup>
  );
}

