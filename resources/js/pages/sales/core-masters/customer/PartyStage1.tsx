/* Stage 1 of the Customer / Consignee form: the Identification tab (with the segment multi-select),
   the Address & Contacts tab and its add / edit pop-up, and the read-only Stage 1 summary. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import Tooltip from '../../../../components/ui/Tooltip';
import { useToast } from '../../../../contexts/ToastContext';
import { type SegDocType } from '../../../../hooks/useRuledSegments';
import {
  MasterField, MasterFieldNote, MasterFormGrid, MasterInput, MasterPopup, MasterPopupAction, MasterPopupButton, MasterPopupCard,
  MasterPopupEmpty, MasterPopupNote, MasterPopupTableBox, MasterSelectField, MasterTable, MkAction, MkActions, MkClip, MkEntity,
  MkFile, MkLine, MkLineSep, MkPill, MkSr, MkStack, MkTag,
} from '../../../../components/master-kit';
import { isDomesticCountry } from '../partyOrigin';
import { ICON_ADD_PARTY } from './AddCustomerModalShimmer';
import {
  type LinkCust, type Origin, type MasterLists, type MasterOpt, type LocationRow, type ContactRow,
  DEFAULT_ADDRESS_TYPE, DOMESTIC_COUNTRY, pinError, pinMaxLen, pinSanitize, countryHasStates, optsWith, usePartyWords,
  DropBox, IC_INFO, IC_PIN, IC_USER, type PartyFormState, type SetPartyField,
} from './partyFormKit';
import { GSTIN_RE, gstNumberError } from './PartyGstBankPanels';

/* Customer Segment · multi-select — prototype "sfseg" dropdown: ID chip + name + regulatory pill,
   search, "N selected" footer with Clear / Done. The panel portals to <body> so it is never clipped. */
type SegOpt = { value: string; code: string; name: string; high: boolean; disabled?: string };
function SegmentMultiSelect({ value, options, invalid, onChange, disabled = false, disabledHint }: {
  value: string[]; options: SegOpt[]; invalid?: boolean; onChange: (v: string[]) => void; disabled?: boolean; disabledHint?: string;
}) {
  const trigRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<React.CSSProperties>({});
  const byVal = useMemo(() => new Map(options.map(o => [o.value, o])), [options]);
  const sel = value.filter(v => byVal.has(v));

  const place = useCallback(() => {
    const r = trigRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    const up = below < 340 && r.top > below;
    setPos({ left: r.left, width: Math.max(r.width, 420), ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }) });
  }, []);
  useLayoutEffect(() => { if (open) place(); }, [open, place]);
  /* A row whose name is cut with "…" carries the full name as a title (drawn as the app's tooltip pill),
     on the whole row so it shows wherever the pointer is. Blocked rows already show their reason. */
  useLayoutEffect(() => {
    if (!open) return;
    panelRef.current?.querySelectorAll<HTMLElement>('.acm-sfseg-opt:not(.is-disabled)').forEach(row => {
      const name = row.querySelector<HTMLElement>('.acm-sfseg-opt__t');
      if (name && name.scrollWidth > name.clientWidth) row.title = name.textContent ?? '';
      else row.removeAttribute('title');
    });
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || trigRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onMove = () => place();
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, place]);

  const qq = q.trim().toLowerCase();
  const list = options.filter(o => !qq || `${o.code} ${o.name}`.toLowerCase().includes(qq));
  const toggle = (v: string) => onChange(sel.includes(v) ? sel.filter(x => x !== v) : [...sel, v]);
  const CK = <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>;

  return (
    <div className={`acm-sfseg${open ? ' is-open' : ''}${invalid ? ' is-invalid' : ''}`}>
      <button type="button" ref={trigRef} className="acm-sfseg__trig" disabled={disabled} title={disabled ? disabledHint : undefined} onClick={() => { if (disabled) return; setQ(''); setOpen(o => !o); }} aria-haspopup="listbox" aria-expanded={open}>
        <span className="acm-sfseg__val">
          {sel.length === 0
            ? <span className="acm-sfseg__ph">Select Segment</span>
            : <>
                {sel.slice(0, 2).map(v => { const o = byVal.get(v)!; return (
                  <span key={v} className="acm-sfseg__tag" title={`${o.code}: ${o.name}`}>{o.code && <b>{o.code}</b>}<span>{o.name}</span></span>
                ); })}
                {sel.length > 2 && <span className="acm-sfseg__more">+{sel.length - 2}</span>}
              </>}
        </span>
        <span className="acm-sfseg__chev"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span>
      </button>
      {open && createPortal(
        <div ref={panelRef} className="acm-sfseg-panel" style={pos} role="listbox" aria-multiselectable="true"
          onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); trigRef.current?.focus(); } }}>
          <div className="acm-sfseg-search">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input autoFocus type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Search segment ID or name" />
          </div>
          <div className="acm-sfseg-list">
            {list.length === 0 && <div className="acm-sfseg-empty">No segments match</div>}
            {list.map(o => {
              const on = sel.includes(o.value);
              const blocked = !!o.disabled && !on;
              const row = (
                <button key={o.value} type="button" role="option" aria-selected={on} aria-disabled={blocked || undefined}
                  className={`acm-sfseg-opt${on ? ' is-on' : ''}${blocked ? ' is-disabled' : ''}`}
                  onClick={() => { if (!blocked) toggle(o.value); }}>
                  <span className="acm-sfseg-box">{CK}</span>
                  {o.code && <span className="acm-sfseg-chip">{o.code}</span>}
                  <span className="acm-sfseg-opt__t">{o.name}</span>
                  <span className={`acm-sfseg-reg ${o.high ? 'is-hi' : 'is-lo'}`}>{o.high ? 'High' : 'Low'} Regulatory</span>
                </button>
              );
              return blocked ? <Tooltip key={o.value} label={o.disabled}>{row}</Tooltip> : row;
            })}
          </div>
          <div className="acm-sfseg-ft">
            <span>{sel.length} selected</span>
            <button type="button" className="acm-sfseg-ft__clr" onClick={() => onChange([])}>Clear</button>
            <button type="button" className="acm-sfseg-ft__done" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** The master a Stage 1 "+" quick-adds. */
export type PartyQuickAdd = 'segment' | 'category' | 'classification';

export function Stage1Identification({ domestic, isEdit, form, setF, masters, errors, clearErr, validateField, guardSegmentRemove, currentCustomerId, mirror = false, unruledSegments = [], segTypesById, onGstGate, onQuickAdd, quickAddLoading }:
  { domestic: boolean; isEdit: boolean;
    form: PartyFormState; setF: SetPartyField; masters: MasterLists; errors: Record<string, string>; clearErr: (k: string) => void; validateField: (k: string, nextForm: PartyFormState) => void; guardSegmentRemove: (prev: string[], next: string[]) => string[];
    currentCustomerId?: number | null;
    /** A Same-as-Customer consignee: it carries its customer's GST (never a clash) and TIN (so TIN is optional). */
    mirror?: boolean;
    unruledSegments?: string[];
    segTypesById: Map<string, Set<SegDocType>>;
    onGstGate?: (g: { status: string; takenBy: string | null }) => void;
    /** The "+" beside Segment / Category / Classification: opens that master's Add form. */
    onQuickAdd?: (k: PartyQuickAdd) => void;
    quickAddLoading?: PartyQuickAdd | null }) {
  const W = usePartyWords();
  const set: SetPartyField = (k, v) => {
    setF(k, v);
    validateField(k, { ...form, [k]: v });
  };

  const [gstStatus, setGstStatus] = useState<'idle' | 'checking' | 'valid' | 'invalid' | 'taken'>('idle');
  const [gstTakenBy, setGstTakenBy] = useState<string | null>(null);
  const gstRaw = (form.coGstNumber ?? '').trim();
  const gstApplicable = domestic;
  useEffect(() => {
    if (!gstApplicable || !gstRaw) { setGstStatus('idle'); setGstTakenBy(null); return; }
    setGstStatus('checking');
    setGstTakenBy(null);
    let cancelled = false;
    const t = window.setTimeout(() => {
      validateField('coGstNumber', { ...form, coGstNumber: gstRaw });
      if (gstNumberError(gstRaw, form.stateCode)) { setGstStatus('invalid'); return; }
      if (mirror) { setGstStatus('valid'); return; }
      api.get(W.isCons ? '/consignees/gst-available' : '/customers/gst-available', {
        params: { gst_number: gstRaw, ignore_id: currentCustomerId ?? undefined },
      })
        .then(r => {
          if (cancelled) return;
          const d = r.data?.data ?? r.data ?? {};
          if (d.available === false) { setGstTakenBy(d.taken_by ?? null); setGstStatus('taken'); }
          else setGstStatus('valid');
        })
        .catch(() => { if (!cancelled) setGstStatus('valid'); });
    }, 500);
    return () => { cancelled = true; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gstRaw, gstApplicable, form.stateCode, mirror]);

  const gstStateMismatch = useMemo(
    () => (gstApplicable && GSTIN_RE.test(gstRaw))
      ? gstNumberError(gstRaw, form.stateCode) ?? null
      : null,
    [gstApplicable, gstRaw, form.stateCode],
  );

  useEffect(() => { onGstGate?.({ status: gstStatus, takenBy: gstTakenBy }); }, [gstStatus, gstTakenBy, onGstGate]);

  const NOTE_OK = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg>;
  const NOTE_WARN = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>;

  return (
    <MasterPopupCard subInline title={`Basic ${W.Noun} Details`} sub={`${W.Noun} identity, segment, and risk classification`}
      icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>}>
        <MasterFormGrid cols={4}>
          <MasterField label="Company Name" required error={errors.coName} fieldKey="coName"><MasterInput value={form.coName} maxLength={30} onChange={e => set('coName', e.target.value.slice(0, 30))} placeholder="e.g. ABC Logistics" /></MasterField>
          <MasterField label="Company Legal Name" required error={errors.coLegal} fieldKey="coLegal"><MasterInput value={form.coLegal} onChange={e => set('coLegal', e.target.value)} placeholder="ABC Logistics Pvt Ltd" /></MasterField>
          <MasterField label="Company Website" error={errors.coWeb} fieldKey="coWeb"><MasterInput value={form.coWeb} onChange={e => set('coWeb', e.target.value)} placeholder="https://abclogistics.com" /></MasterField>
          <MasterField label={`${W.Noun} Category`} required={!W.isCons} error={errors.coType} fieldKey="coType"
            onAdd={onQuickAdd && (() => onQuickAdd('category'))} addLoading={quickAddLoading === 'category'}>
            <MasterSelectField value={form.coType} options={optsWith(masters.customerTypes, form.coType)} placeholder="Select category" invalid={!!errors.coType} allowDeselect onChange={v => set('coType', v)} />
          </MasterField>

          <MasterField label={`${W.Noun} Segment`} badge="Multi-select" required error={errors.coSeg} fieldKey="coSeg"
            onAdd={onQuickAdd && (() => onQuickAdd('segment'))} addLoading={quickAddLoading === 'segment'}>
            <SegmentMultiSelect
              value={form.coSeg ?? []}
              invalid={!!errors.coSeg}
              options={[...masters.segments]
                .sort((a, b) => (a.code ?? '').localeCompare(b.code ?? '', undefined, { numeric: true }))
                .map(o => {
                  const id = String(o.id);
                  const t = segTypesById.get(id);
                  const want: SegDocType = domestic ? 'domestic' : 'international';
                  const disabled = unruledSegments.includes(id)
                    ? 'No document rule defined in the Document Control Panel yet'
                    : (t && t.size > 0 && !t.has(want))
                      ? `No ${domestic ? 'Domestic' : 'International'} rule — not available for a ${domestic ? 'domestic' : 'international'} customer`
                      : undefined;
                  return { value: id, code: o.code ?? '', name: o.name, high: String(o.regulatory_status ?? '').toLowerCase().startsWith('high'), disabled };
                })}
              onChange={vs => set('coSeg', guardSegmentRemove(form.coSeg ?? [], vs))}
            />
          </MasterField>
          <MasterField label="Classification & Flags" required={!W.isCons} error={errors.coClass} fieldKey="coClass"
            onAdd={onQuickAdd && (() => onQuickAdd('classification'))} addLoading={quickAddLoading === 'classification'}>
            <MasterSelectField value={form.coClass} options={optsWith(masters.classifications, form.coClass)} placeholder="Select classification" invalid={!!errors.coClass} allowDeselect onChange={v => set('coClass', v)} />
          </MasterField>
          <MasterField label="Risk Level" required error={errors.coRisk} fieldKey="coRisk">
            <MasterSelectField value={form.coRisk} options={optsWith(masters.riskLevels, form.coRisk)} placeholder="Select risk level" invalid={!!errors.coRisk} onChange={v => set('coRisk', v)} />
          </MasterField>
          {domestic ? (
            <MasterField label="GST Number" required error={errors.coGstNumber} fieldKey="coGstNumber">
              <MasterInput
                tone={gstStateMismatch || gstStatus === 'taken' ? 'error' : gstStatus === 'valid' ? 'ok' : undefined}
                placeholder="e.g. 27AAAAA0000A1Z5"
                maxLength={15}
                value={form.coGstNumber ?? ''}
                onChange={e => { setF('coGstNumber', e.target.value.toUpperCase().replace(/\s+/g, '')); clearErr('coGstNumber'); }}
              />
              {gstStatus === 'checking' && !gstStateMismatch && <MasterFieldNote>Checking GST Number…</MasterFieldNote>}
              {gstStatus === 'valid' && !gstStateMismatch && <MasterFieldNote tone="ok" icon={NOTE_OK}>GST Number is valid</MasterFieldNote>}
              {gstStateMismatch && !errors.coGstNumber && <MasterFieldNote tone="error" icon={NOTE_WARN}>{gstStateMismatch}</MasterFieldNote>}
              {gstStatus === 'taken' && (
                <MasterFieldNote tone="error" icon={NOTE_WARN}>{gstTakenBy ? `Already used by ${gstTakenBy}` : 'This GST Number is already taken'}</MasterFieldNote>
              )}
            </MasterField>
          ) : (
            <MasterField label="Tax Identification Number (TIN)" required={!mirror} error={errors.coTin} fieldKey="coTin">
              <MasterInput
                placeholder="e.g. GB123456789"
                maxLength={32}
                value={form.coTin ?? ''}
                onChange={e => set('coTin', e.target.value.toUpperCase())}
              />
            </MasterField>
          )}
        </MasterFormGrid>
    </MasterPopupCard>
  );
}

const initialsOf = (n: string) => String(n || '?').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

/* Address & Contact Person Details — every address (row 1 = primary) is added and edited through the popup. */
export function Stage1AddressContacts({ rows, error, onAdd, onEdit, onDel }:
  { rows: LocationRow[]; error?: string;
    onAdd: () => void;
    onEdit: (id: string) => void;
    onDel: (id: string) => void;
  }) {
  const W = usePartyWords();
  const IC_PH = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>;
  const IC_ML = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>;
  return (
    <MasterPopupCard fieldKey="addresses" title="Address & Contact Person Details" count={rows.length || undefined}
      sub={`Points of contact for this ${W.noun}`}
      icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>}
      actions={(
        <MasterPopupAction onClick={onAdd}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
          Add Contact Person
        </MasterPopupAction>
      )}>
      {error && <div className="acm-addr-err" role="alert"><i className="ri-error-warning-line" /> {error}</div>}
      <div className="acm-addr-body">
        {rows.length === 0 ? (
          <MasterPopupEmpty title="No addresses or contact persons added yet"
            icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>}>
            Use <em>Add Contact Person</em> to add an address and point of contact for this {W.noun}.
          </MasterPopupEmpty>
        ) : (
          <MasterPopupTableBox>
            <MasterTable<LocationRow> rows={rows} rowKey={l => l.id} empty="" columns={[
              { key: 'sr', label: 'Sr. No', width: 60, render: (_l, i) => <MkSr n={i + 1} /> },
              { key: 'addr', label: 'Address', width: 292, align: 'left', render: l => {
                const cityState = [l.city, l.state].filter((x, j, a) => x && a.indexOf(x) === j).join(', ');
                return (
                  <MkEntity icon={IC_PIN} kicker={<MkClip text={l.type || 'Address'} max={25} />} title={l.line || '—'} maxChars={25}>
                    <MkLine>
                      {cityState ? <MkClip text={cityState} max={17} /> : '—'}<MkLineSep />{l.country ? <MkClip text={l.country} max={17} /> : '—'}
                      {l.pin && <><MkLineSep /><MkTag>{isDomesticCountry(l.country) ? 'PIN' : 'ZIP'} {l.pin}</MkTag></>}
                    </MkLine>
                  </MkEntity>
                );
              } },
              { key: 'cp', label: 'Contact Person', width: 176, align: 'left', render: l => (
                <MkEntity icon={initialsOf(l.cpName)} title={l.cpName || '—'} maxChars={20}>
                  <MkLine>{l.cpDesignation || '—'}</MkLine>
                </MkEntity>
              ) },
              { key: 'cd', label: 'Contact Details', width: 196, render: l => (
                <MkStack>
                  <MkLine strong icon={IC_PH}>{l.cpContact || '—'}</MkLine>
                  <MkLine strong icon={IC_ML}>{l.cpEmail ? <MkClip text={l.cpEmail} max={20} /> : '—'}</MkLine>
                </MkStack>
              ) },
              { key: 'wa', label: 'WhatsApp', width: 92, render: l => l.cpWhatsapp === 'yes'
                ? <MkPill tone="green" dot>Yes</MkPill>
                : <MkPill tone="grey" dot>No</MkPill> },
              { key: 'file', label: 'Attachment', width: 236, render: l => <MkFile name={l.cardName} url={l.cardUrl} /> },
              { key: 'act', label: 'Action', width: 112, render: l => (
                <MkActions>
                  <MkAction label="Edit" icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>} onClick={() => onEdit(l.id)} />
                  <MkAction soft label="Remove" icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>} onClick={() => onDel(l.id)} />
                </MkActions>
              ) },
            ]} />
          </MasterPopupTableBox>
        )}
      </div>
    </MasterPopupCard>
  );
}

const CARD_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
const CARD_MAX_MB = 2;   // same as the server (PartyContactCardController: max 2048 KB)

/* Prototype toggle (WhatsApp Enabled?) — same height as the inputs. */
function WaToggle({ value, onChange }: { value: 'yes' | 'no' | ''; onChange: (v: 'yes' | 'no') => void }) {
  const on = value === 'yes';
  return (
    <button type="button" className={`acm-wa-tg${on ? ' is-on' : ''}`} onClick={() => onChange(on ? 'no' : 'yes')} aria-pressed={on} aria-label="WhatsApp enabled">
      <span className="acm-wa-tg__sw"><span /></span>
      <span className="acm-wa-tg__st">{on ? 'Enabled' : 'Disabled'}</span>
    </button>
  );
}

export function LocationSubModal({ editing, masters, disallowedTypes, existingEmails = [], existingPhones = [], origin, countryLocked = false, onCountryLocked, customerName, cardReadOnly = false, checkEmail, onClose, onSave }:
  { editing: ContactRow | null; masters: MasterLists; disallowedTypes?: string[];
    /** Server check of the email on Save (the main contact must be unique): resolves to an error message, or null when free. */
    checkEmail?: (email: string) => Promise<string | null>;
    /** Same-as-Customer consignee: the card belongs to the customer (the API refuses changes here). */
    cardReadOnly?: boolean;
    existingEmails?: string[];
    existingPhones?: string[];
    origin: Origin;
    countryLocked?: boolean;
    onCountryLocked?: () => void;
    customerName: string;
    onClose: () => void; onSave: (rec: Omit<ContactRow, 'id'>) => void }) {
  const toast = useToast();
  const domestic = origin === 'domestic';
  const initialType = editing
    ? editing.type
    : (disallowedTypes?.includes(DEFAULT_ADDRESS_TYPE) ? '' : DEFAULT_ADDRESS_TYPE);
  const [d, setD] = useState<Omit<ContactRow, 'id'>>(() => editing ? { ...editing } : {
    type: initialType, line: '', country: domestic ? DOMESTIC_COUNTRY : '', state: '', city: '', pin: '',
    cpName: '', cpDesignation: '', cpContact: '', cpEmail: '', cpWhatsapp: 'yes' as 'yes' | 'no' | '',
    cardName: '', cardUrl: '',
  });
  const availableAddressTypes = useMemo(() => {
    if (!disallowedTypes || disallowedTypes.length === 0) return masters.addressTypes;
    return masters.addressTypes.filter(t => !disallowedTypes.includes(t.name) || t.name === d.type);
  }, [masters.addressTypes, disallowedTypes, d.type]);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const locFieldRule = (k: string, dd: typeof d): string | null => {
    switch (k) {
      case 'type':
        if (!dd.type) return 'Select address type';
        return null;
      case 'line':
        if (!dd.line.trim()) return 'Enter address';
        if (dd.line.trim().length < 4) return 'Address must be at least 4 characters';
        if (dd.line.trim().length > 75) return 'Address must be 75 characters or fewer';
        if (!/[A-Za-z]/.test(dd.line)) return 'Address must contain at least one letter';
        return null;
      case 'country':
        if (!dd.country) return 'Select country';
        return null;
      case 'state':
        /* Required only when the States master has states for the country; otherwise nothing to pick. */
        if (!dd.state && countryHasStates(masters, dd.country)) return 'Select state';
        return null;
      case 'city':
        if (!dd.city.trim()) return 'Enter city';
        if (dd.city.trim().length > 30) return 'City must be 30 characters or fewer';
        if (!/^[A-Za-z][A-Za-z .'\-]*$/.test(dd.city.trim()))
          return 'City can contain only letters, spaces, dots, hyphens and apostrophes';
        return null;
      case 'pin':
        return pinError(dd.pin, dd.country) ?? null;
      case 'cpName':
        if (!dd.cpName.trim()) return 'Enter contact person name';
        if (dd.cpName.trim().length > 60) return 'Name must be 60 characters or fewer';
        if (!/^[A-Za-z][A-Za-z .'\-]*$/.test(dd.cpName.trim()))
          return 'Name can contain only letters, spaces, dots, hyphens and apostrophes';
        return null;
      case 'cpDesignation':
        if (!dd.cpDesignation.trim()) return 'Enter designation';
        return null;
      case 'cpContact':
        if (!dd.cpContact.trim()) return 'Enter contact no';
        if (isDomesticCountry(dd.country)) { if (!/^\d{10}$/.test(dd.cpContact)) return 'Enter a valid 10-digit mobile number'; }
        else if (!/^\+?[0-9\s-]{7,15}$/.test(dd.cpContact)) return 'Enter a valid contact no (7–15 digits)';
        if (existingPhones.includes(dd.cpContact.trim()))
          return 'This phone number is already used by another address on this customer';
        return null;
      case 'cpEmail':
        if (!dd.cpEmail.trim()) return 'Enter email id';
        if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$/.test(dd.cpEmail)) return 'Enter a valid email id';
        if (existingEmails.includes(dd.cpEmail.trim().toLowerCase()))
          return 'This email is already used by another address on this customer';
        return null;
    }
    return null;
  };
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => {
    const nextD = { ...d, [k]: v } as typeof d;
    setD(nextD);
    const msg = locFieldRule(k as string, nextD);
    setErrs(prev => {
      const next = { ...prev };
      if (msg) next[k as string] = msg;
      else delete next[k as string];
      return next;
    });
  };
  const selectedCountry = masters.countries.find(c => c.name === d.country);
  const states = selectedCountry
    ? masters.states.filter(s => s.country_id === selectedCountry.id)
    : [];
  const locHasStates = countryHasStates(masters, d.country);
  const countryOpts = domestic
    ? [{ value: DOMESTIC_COUNTRY, label: DOMESTIC_COUNTRY }]
    : optsWith(masters.countries.filter(c => c.name !== DOMESTIC_COUNTRY), d.country);
  const pickCard = (f: File) => {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (!CARD_EXTS.includes(ext)) { toast.error('Unsupported file', 'Business card must be a PDF, JPG, PNG or WEBP file.'); return; }
    if (f.size > CARD_MAX_MB * 1024 * 1024) { toast.error('File too large', `Business card must not exceed ${CARD_MAX_MB} MB.`); return; }
    if (d.cardUrl && d.cardUrl.startsWith('blob:')) { try { URL.revokeObjectURL(d.cardUrl); } catch {} }
    setD(prev => ({ ...prev, cardName: f.name, cardUrl: URL.createObjectURL(f), cardFile: f }));
  };
  const [checking, setChecking] = useState(false);
  const submit = async () => {
    if (checking) return;
    const next: Record<string, string> = {};
    const keys = ['type','line','country','state','city','pin','cpName','cpDesignation','cpContact','cpEmail'];
    for (const k of keys) {
      const msg = locFieldRule(k, d);
      if (msg) next[k] = msg;
    }
    setErrs(next);
    if (Object.keys(next).length > 0) return;
    // Duplicate email is caught here, on the email field, not later above the table on Save & Next.
    if (checkEmail) {
      setChecking(true);
      let taken: string | null = null;
      try { taken = await checkEmail(d.cpEmail.trim()); } catch { taken = null; /* the Save & Next check still applies */ }
      setChecking(false);
      if (taken) { setErrs({ cpEmail: taken }); return; }
    }
    onSave({ ...d, cpWhatsapp: d.cpWhatsapp || 'no' });
  };
  return (
    <MasterPopup size="wide" zIndex={10001} icon={ICON_ADD_PARTY} onClose={onClose}
      title={`${editing ? 'Edit' : 'Add'} Address & Contact Person`}
      sub={`${editing ? 'Update this address and point of contact' : 'Add an address and point of contact'} for ${customerName}`}
      footerStart={<MasterPopupNote icon={IC_INFO}>Fields marked * are required</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={submit} disabled={checking}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          {editing ? 'Update' : 'Save'}
        </MasterPopupButton>
      </>}>
          <MasterPopupCard icon={IC_PIN} title="Address Details" sub="Address type, complete address and location">
            <MasterFormGrid cols={4}>
              <MasterField label="Address Type" required error={errs.type}>
                <MasterSelectField value={d.type} options={optsWith(availableAddressTypes, d.type)} placeholder="Select address type" invalid={!!errs.type} onChange={v => set('type', v)} />
              </MasterField>
              <MasterField className="mk-span-3" label="Address" required error={errs.line}>
                <MasterInput value={d.line} onChange={e => set('line', e.target.value)} placeholder="Enter complete address" maxLength={75} />
              </MasterField>
              <MasterField label="Country" required error={errs.country}>
                <div onClickCapture={e => { if (countryLocked) { e.stopPropagation(); onCountryLocked?.(); } }}>
                  <MasterSelectField
                    value={d.country}
                    options={countryOpts}
                    disabled={domestic || countryLocked}
                    placeholder="Select country"
                    invalid={!!errs.country}
                    onChange={v => {
                      const nd = { ...d, country: v, state: '' } as typeof d;
                      setD(nd);
                      setErrs(prev => {
                        const next = { ...prev };
                        const c = locFieldRule('country', nd); if (c) next.country = c; else delete next.country;
                        const s = locFieldRule('state', nd);   if (s) next.state = s; else delete next.state;
                        return next;
                      });
                    }} />
                </div>
              </MasterField>
              <MasterField label="State" required={!d.country || locHasStates} hint={d.country && !locHasStates ? 'Not needed for this country' : undefined} error={errs.state}>
                <MasterSelectField
                  value={d.state}
                  options={(() => {
                    const base = states.map(s => ({ value: s.name, label: s.name }));
                    if (d.state && !base.some(o => o.value === d.state)) return [{ value: d.state, label: d.state }, ...base];
                    return base;
                  })()}
                  placeholder={!d.country ? 'Select country first' : locHasStates ? 'Select state' : 'No states for this country'}
                  disabled={!d.country || !locHasStates}
                  invalid={!!errs.state}
                  onChange={v => set('state', v)}
                />
              </MasterField>
              <MasterField label="City" required error={errs.city}><MasterInput value={d.city} onChange={e => set('city', e.target.value)} placeholder="Enter city" /></MasterField>
              <MasterField label={domestic ? 'PIN Code' : 'ZIP Code'} required error={errs.pin}><MasterInput value={d.pin} onChange={e => set('pin', pinSanitize(e.target.value, d.country))} inputMode={domestic ? 'numeric' : 'text'} maxLength={pinMaxLen(d.country)} placeholder={domestic ? 'Enter 6-digit PIN code' : 'Enter ZIP code'} /></MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
          <MasterPopupCard icon={IC_USER} title="Contact Person Details" sub="Name, designation and how to reach this person">
            <MasterFormGrid cols={4}>
              <MasterField label="Contact Person Name" required error={errs.cpName}><MasterInput value={d.cpName} onChange={e => set('cpName', e.target.value)} placeholder="Full name" /></MasterField>
              <MasterField label="Designation" required error={errs.cpDesignation}>
                <MasterInput placeholder="e.g. Sales Manager" value={d.cpDesignation} onChange={e => set('cpDesignation', e.target.value)} maxLength={60} />
              </MasterField>
              <MasterField label="Contact No" required error={errs.cpContact}>{isDomesticCountry(d.country) ? (
                <MasterInput prefix="+91" type="tel" inputMode="numeric" maxLength={10} value={d.cpContact} onChange={e => set('cpContact', e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10-digit mobile" />
              ) : (
                <MasterInput type="tel" value={d.cpContact} onChange={e => set('cpContact', e.target.value)} placeholder="7–15 digit mobile" />
              )}</MasterField>
              <MasterField label="Email Id" required error={errs.cpEmail}><MasterInput type="email" value={d.cpEmail} onChange={e => set('cpEmail', e.target.value)} placeholder="name@company.com" /></MasterField>
              <MasterField label="WhatsApp Enabled?" required>
                <WaToggle value={d.cpWhatsapp} onChange={v => set('cpWhatsapp', v)} />
              </MasterField>
              <MasterField className="mk-span-3" label="Attachment (Business Card)" hint={cardReadOnly ? 'From the customer · change it on the customer' : 'Optional'}>
                {cardReadOnly ? (
                  <DropBox readOnly name={d.cardName} url={d.cardUrl} hint="Managed on the customer"
                    emptyText="The customer has no business card for this contact"
                    placeholder="" accept="" onPick={() => {}} />
                ) : (
                  <DropBox
                    name={d.cardName}
                    url={d.cardUrl}
                    camera={{ title: 'Take business card photo', subject: 'Business card', namePrefix: 'business-card' }}
                    hint={`PDF, JPG, PNG or WEBP · up to ${CARD_MAX_MB} MB`}
                    placeholder="Click to upload business card"
                    accept=".pdf,.jpg,.jpeg,.png,.webp"
                    onPick={pickCard}
                    onClear={() => setD(prev => ({ ...prev, cardName: '', cardUrl: '', cardFile: undefined }))}
                  />
                )}
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
    </MasterPopup>
  );
}

/* "What We Did in the Previous Stages" — prototype cposum stage card: numbered header + Completed badge,
   field groups in a 4-column grid (label over value, "— Not provided" when empty). */
function SumField({ label, value, span, full }: { label: string; value?: React.ReactNode; span?: number; full?: boolean }) {
  const empty = value == null || (typeof value === 'string' && !value.trim());
  return (
    <div className={`acm-sumf${full ? ' is-full' : ''}`} style={span ? { gridColumn: `span ${span}` } : undefined}>
      <div className="acm-sumf__l">{label}</div>
      {/* One line (Figma sfPrevSummary): a long text value ends in "…" with the whole text in a tooltip. */}
      {empty ? <div className="acm-sumf__v is-empty">— Not provided</div>
        : typeof value === 'string' ? <Tooltip label={value}><div className="acm-sumf__v">{value}</div></Tooltip>
        : <div className="acm-sumf__v">{value}</div>}
    </div>
  );
}
export function HistoryStage1({ form, locations, customerId, segments = [], domestic, linked, sameAs }: { form: PartyFormState; locations: LocationRow[]; customerId?: string; segments?: MasterOpt[]; domestic: boolean; linked?: LinkCust[]; sameAs?: boolean }) {
  const W = usePartyWords();
  const segItems = (form.coSeg ?? []).map((v: string) => segments.find(s => String(s.id) === String(v))).filter(Boolean) as MasterOpt[];
  const hasPrimary = !!(form.addr || '').trim() || !!(form.cpName || '').trim();
  const count = (hasPrimary ? 1 : 0) + locations.length;
  const all = [
    ...(hasPrimary ? [{ type: form.addrType, cpName: form.cpName, city: form.city }] : []),
    ...locations.map(l => ({ type: l.type, cpName: l.cpName, city: l.city })),
  ].map(a => `${a.type ? a.type + ' — ' : ''}${a.cpName}${a.city ? ` (${a.city})` : ''}`).join(', ');
  const check = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>;
  return (
    <div className="acm-sum-stage">
      <div className="acm-sum-stage__hd">
        <span className="acm-sum-stage__num">01</span>
        <span className="acm-sum-stage__t">{W.Noun} Legal Identity</span>
        <span className="acm-sum-stage__done">{check} Completed</span>
      </div>
      <div className="acm-sum-stage__bd">
        <div className="acm-sum-grp">
          <div className="acm-sum-grp__t">Basic Company Details</div>
          <div className="acm-sum-grid">
            <SumField label="Company Name"       value={form.coName} />
            <SumField label="Company Legal Name" value={form.coLegal} />
            <SumField label="Company Website"    value={form.coWeb} />
            <SumField label={`${W.Noun} Segment`} value={segItems.map(s => s.name).join(', ')} />
            <SumField label={`${W.Noun} Category`} value={form.coType} />
            <SumField label="Classification & Flags" value={form.coClass} />
            <SumField label="Risk Level"         value={form.coRisk} />
            {domestic
              ? <SumField label="GST Number" value={form.coGstNumber} />
              : <SumField label="Tax Identification Number (TIN)" value={form.coTin} />}
            <SumField label="Origin"             value={domestic ? 'Domestic' : 'International'} />
            <SumField label="Edit Reference"     value={customerId || `New ${W.Noun}`} span={3} />
          </div>
        </div>
        {linked && (
          <div className="acm-sum-grp">
            <div className="acm-sum-grp__t">Linked Customers</div>
            <div className="acm-sum-grid">
              <SumField label="Linked Customers" value={linked.length ? `${linked.length} linked` : ''} />
              <SumField label="Primary Customer" value={linked[0] ? `${linked[0].name}${linked[0].id ? ` · ${linked[0].id}` : ''}` : ''} />
              <SumField label="Same as Customer" value={sameAs && linked[0] ? `Yes — copied from ${linked[0].name}` : 'No'} span={2} />
              {linked.length > 1 && <SumField label="All Linked Customers" value={linked.map(c => (c.id ? `${c.name} (${c.id})` : c.name)).join(', ')} full />}
            </div>
          </div>
        )}
        <div className="acm-sum-grp">
          <div className="acm-sum-grp__t">Address &amp; Contact Person Details</div>
          <div className="acm-sum-grid">
            <SumField label="Addresses & Contacts" value={count ? `${count} added` : ''} />
            <SumField label="Contact Person"         value={hasPrimary ? `${form.cpName}${form.cpDesig ? ' · ' + form.cpDesig : ''}` : ''} />
            <SumField label="Contact No"           value={hasPrimary ? form.cpTel : ''} />
            <SumField label="Email"                value={hasPrimary ? form.cpEmail : ''} />
            {count > 0 && <SumField label="All Addresses & Contacts" value={all} full />}
          </div>
        </div>
      </div>
    </div>
  );
}
