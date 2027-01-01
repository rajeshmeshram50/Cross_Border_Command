/* Stage 1 of the Customer / Consignee form: Identification and Address & Contacts tabs, plus the read-only summary
   (drawn with the kit's MasterPrevStage / Group / Cell, as on the Supplier form). */
import { useEffect, useMemo, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { type SegDocType } from '../../../../hooks/useRuledSegments';
import {
  MasterField, MasterFieldNote, MasterFormGrid, MasterInput, MasterPopup, MasterPopupAction, MasterPopupButton, MasterPopupCard,
  MasterPrevCell, MasterPrevGroup, MasterPrevStage,
  MasterPopupEmpty, MasterPopupNote, MasterPopupTableBox, MasterTable, MkAction, MkActions, MkClip, MkEntity,
  MkFile, MkLine, MkLineSep, MkPill, MkSr, MkStack, MkTag, MasterIcon,
} from '../../../../components/master-kit';
import { isDomesticCountry } from '../partyOrigin';
import { ICON_ADD_PARTY } from './AddCustomerModalShimmer';
import {
  type LinkCust, type Origin, type MasterLists, type MasterOpt, type LocationRow, type ContactRow,
  DEFAULT_ADDRESS_TYPE, DOMESTIC_COUNTRY, pinError, pinMaxLen, pinSanitize, countryHasStates, optsWith, INACTIVE_REASON, usePartyWords,
  DropBox, PartyPick, TIN_RE, type PartyFormState, type SetPartyField,
} from './partyFormKit';
import { GSTIN_RE, gstNumberError } from './PartyGstBankPanels';
import { SegmentPicker } from '../../../p2p/p2p-master-management/supplier-management/supplier-map-kit';
import '../PartyListKit.css';
import './PartyStage1.css';

/** The master a Stage 1 "+" quick-adds. */
export type PartyQuickAdd = 'segment' | 'category' | 'classification';

export function Stage1Identification({ domestic, isEdit, form, setF, masters, errors, clearErr, validateField, guardSegmentRemove, currentCustomerId, mirror = false, unruledSegments = [], segTypesById, onTaxIdGate, onQuickAdd, quickAddLoading }:
  { domestic: boolean; isEdit: boolean;
    form: PartyFormState; setF: SetPartyField; masters: MasterLists; errors: Record<string, string>; clearErr: (k: string) => void; validateField: (k: string, nextForm: PartyFormState) => void; guardSegmentRemove: (prev: string[], next: string[]) => string[];
    currentCustomerId?: number | null;
    /** A Same-as-Customer consignee: it carries its customer's GST (never a clash) and TIN (so TIN is optional). */
    mirror?: boolean;
    unruledSegments?: string[];
    segTypesById: Map<string, Set<SegDocType>>;
    onTaxIdGate?: (g: { status: string; takenBy: string | null }) => void;
    /** The "+" beside Segment / Category / Classification: opens that master's Add form. */
    onQuickAdd?: (k: PartyQuickAdd) => void;
    quickAddLoading?: PartyQuickAdd | null }) {
  const W = usePartyWords();
  const inactiveSegIds = useMemo(() => new Set((masters.inactive?.segments ?? []).map(x => x.id)), [masters.inactive?.segments]);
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

  const tinRaw = (form.coTin ?? '').trim().toUpperCase();
  const [tinStatus, setTinStatus] = useState<'idle' | 'checking' | 'valid' | 'taken'>('idle');
  const [tinTakenBy, setTinTakenBy] = useState<string | null>(null);
  useEffect(() => {
    if (domestic || mirror || !TIN_RE.test(tinRaw)) { setTinStatus('idle'); setTinTakenBy(null); return; }
    setTinStatus('checking');
    setTinTakenBy(null);
    let cancelled = false;
    const t = window.setTimeout(() => {
      tinOwner(tinRaw, W.isCons, currentCustomerId ?? null)
        .then(owner => { if (cancelled) return; setTinTakenBy(owner || null); setTinStatus(owner === null ? 'valid' : 'taken'); })
        .catch(() => { if (!cancelled) setTinStatus('valid'); });
    }, 500);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [tinRaw, domestic, mirror, W.isCons, currentCustomerId]);

  useEffect(() => {
    onTaxIdGate?.(domestic ? { status: gstStatus, takenBy: gstTakenBy } : { status: tinStatus, takenBy: tinTakenBy });
  }, [domestic, gstStatus, gstTakenBy, tinStatus, tinTakenBy, onTaxIdGate]);

  const NOTE_OK = MasterIcon.check(null);
  const NOTE_WARN = MasterIcon.info(null, 2.6);

  return (
    <MasterPopupCard subInline title={`Basic ${W.Noun} Details`} sub={`${W.Noun} identity, segment, and risk classification`}
      icon={MasterIcon.home(null, 2.2)}>
        <MasterFormGrid cols={4}>
          <MasterField label="Company Name" required error={errors.coName} fieldKey="coName"><MasterInput value={form.coName} maxLength={30} onChange={e => set('coName', e.target.value.slice(0, 30))} placeholder="e.g. ABC Logistics" /></MasterField>
          <MasterField label="Company Legal Name" required error={errors.coLegal} fieldKey="coLegal"><MasterInput value={form.coLegal} onChange={e => set('coLegal', e.target.value)} placeholder="ABC Logistics Pvt Ltd" /></MasterField>
          <MasterField label="Company Website" error={errors.coWeb} fieldKey="coWeb"><MasterInput value={form.coWeb} onChange={e => set('coWeb', e.target.value)} placeholder="https://abclogistics.com" /></MasterField>
          <MasterField label={`${W.Noun} Category`} required={!W.isCons} error={errors.coType} fieldKey="coType"
            onAdd={onQuickAdd && (() => onQuickAdd('category'))} addLoading={quickAddLoading === 'category'}>
            <PartyPick value={form.coType} options={optsWith(masters.customerTypes, form.coType, masters.inactive?.customerTypes)} placeholder="Select category" title={`${W.Noun} categories`} noun="category" clearable onChange={v => set('coType', v)} />
          </MasterField>

          <MasterField label={`${W.Noun} Segment`} badge="Multi-select" required error={errors.coSeg} fieldKey="coSeg" className="acm-seg-f"
            onAdd={onQuickAdd && (() => onQuickAdd('segment'))} addLoading={quickAddLoading === 'segment'}>
            <SegmentPicker
              value={form.coSeg ?? []}
              placeholder="Select Segment"
              invalid={!!errors.coSeg}
              options={[...masters.segments, ...(masters.inactive?.segments ?? []).filter(x => !masters.segments.some(o => o.id === x.id))]
                .sort((a, b) => (a.code ?? '').localeCompare(b.code ?? '', undefined, { numeric: true }))
                .map(o => {
                  const id = String(o.id);
                  const t = segTypesById.get(id);
                  const want: SegDocType = domestic ? 'domestic' : 'international';
                  const reason = inactiveSegIds.has(o.id)
                    ? 'Inactive segment · cannot be selected'
                    : unruledSegments.includes(id)
                    ? 'No document rule defined in the Document Control Panel yet'
                    : (t && t.size > 0 && !t.has(want))
                      ? `No ${domestic ? 'Domestic' : 'International'} rule — not available for a ${domestic ? 'domestic' : 'international'} customer`
                      : undefined;
                  return { value: id, code: o.code ?? '', label: o.name, reg: o.regulatory_status ?? undefined, reason };
                })}
              onChange={vs => set('coSeg', guardSegmentRemove(form.coSeg ?? [], vs))}
            />
          </MasterField>
          <MasterField label="Classification & Flags" required={!W.isCons} error={errors.coClass} fieldKey="coClass"
            onAdd={onQuickAdd && (() => onQuickAdd('classification'))} addLoading={quickAddLoading === 'classification'}>
            <PartyPick value={form.coClass} options={optsWith(masters.classifications, form.coClass, masters.inactive?.classifications)} placeholder="Select classification" title="Classifications & flags" noun="classification" clearable onChange={v => set('coClass', v)} />
          </MasterField>
          <MasterField label="Risk Level" required error={errors.coRisk} fieldKey="coRisk">
            <PartyPick value={form.coRisk} options={optsWith(masters.riskLevels, form.coRisk, masters.inactive?.riskLevels)} placeholder="Select risk level" title="Risk levels" noun="risk level" onChange={v => set('coRisk', v)} />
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
                tone={tinStatus === 'taken' ? 'error' : undefined}
                placeholder="e.g. GB123456789"
                maxLength={32}
                value={form.coTin ?? ''}
                onChange={e => set('coTin', e.target.value.toUpperCase())}
              />
              {tinStatus === 'checking' && !errors.coTin && <MasterFieldNote>Checking TIN…</MasterFieldNote>}
              {tinStatus === 'taken' && !errors.coTin && (
                <MasterFieldNote tone="error" icon={NOTE_WARN}>{tinTakenBy ? `Already used by ${tinTakenBy}` : 'This TIN is already taken'}</MasterFieldNote>
              )}
            </MasterField>
          )}
        </MasterFormGrid>
    </MasterPopupCard>
  );
}

type TinRow = { db_id?: number | null; tin?: string | null; company?: string | null; legalName?: string | null };
const tinRows = (url: string, params: Record<string, string>) =>
  api.get(url, { params: { ...params, page: 1, per_page: 50 } }).then(r => (r.data?.data ?? []) as TinRow[]);
const tinOwner = async (tin: string, isCons: boolean, selfId: number | null): Promise<string | null> => {
  const [custs, cons] = await Promise.all([
    tinRows('/customers', { tab: 'all', q: tin }),
    isCons ? tinRows('/consignees', { q: tin }) : Promise.resolve([] as TinRow[]),
  ]);
  const same = (r: TinRow) => (r.tin ?? '').trim().toUpperCase() === tin;
  const hit = custs.find(r => same(r) && (isCons || r.db_id !== selfId)) ?? cons.find(r => same(r) && r.db_id !== selfId);
  return hit ? (hit.legalName || hit.company || '') : null;
};

const IC_BIN = MasterIcon.trashBin(null);
const initialsOf = (n: string) => String(n || '?').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

/* Address & Contact Person Details — every address (row 1 = primary) is added and edited through the popup.
   The Supplier form uses it for its contact persons (`noAddress`: no Address column, its own noun). */
export function Stage1AddressContacts({ rows, error, onAdd, onEdit, onDel, noAddress = false, noun, maxRows, lockLast }:
  { rows: LocationRow[]; error?: string;
    onAdd: () => void;
    onEdit: (id: string) => void;
    onDel: (id: string) => void;
    /** Contact persons only: no Address column, "Contact Persons" wording. */
    noAddress?: boolean;
    /** Overrides the customer / consignee noun ("supplier"). */
    noun?: string;
    /** Rows shown before the table scrolls. */
    maxRows?: number;
    /** The last row cannot be removed: a locked bin with this tip. */
    lockLast?: { tip: string; onClick: () => void };
  }) {
  const W = usePartyWords();
  const what = noun ?? W.noun;
  const IC_PH = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>;
  const IC_ML = MasterIcon.mail();
  return (
    <MasterPopupCard fieldKey="addresses" title={noAddress ? 'Contact Persons Details' : 'Address & Contact Person Details'} count={rows.length || undefined}
      sub={`Points of contact for this ${what}`}
      icon={MasterIcon.userPlus(null)}
      actions={(
        <MasterPopupAction onClick={onAdd}>
          {MasterIcon.plus(13)}
          Add Contact Person
        </MasterPopupAction>
      )}>
      {error && <div className="acm-addr-err" role="alert"><i className="ri-error-warning-line" /> {error}</div>}
      <div className="acm-addr-body">
        {rows.length === 0 ? (
          <MasterPopupEmpty title={noAddress ? 'No contact persons added yet' : 'No addresses or contact persons added yet'}
            icon={MasterIcon.mapPin(null)}>
            Use <em>Add Contact Person</em> to add {noAddress ? 'a' : 'an address and'} point of contact for this {what}.
          </MasterPopupEmpty>
        ) : (
          <MasterPopupTableBox>
            <MasterTable<LocationRow> rows={rows} rowKey={l => l.id} empty="" maxRows={maxRows} columns={[
              { key: 'sr', label: 'Sr. No', width: 60, render: (_l, i) => <MkSr n={i + 1} /> },
              ...(noAddress ? [] : [{ key: 'addr', label: 'Address', width: 292, align: 'left' as const, render: (l: LocationRow) => {
                const cityState = [l.city, l.state].filter((x, j, a) => x && a.indexOf(x) === j).join(', ');
                return (
                  <MkEntity icon={MasterIcon.mapPin()} kicker={<MkClip text={l.type || 'Address'} max={25} />} title={l.line || '—'} maxChars={25}>
                    <MkLine>
                      {cityState ? <MkClip text={cityState} max={17} /> : '—'}<MkLineSep />{l.country ? <MkClip text={l.country} max={17} /> : '—'}
                      {l.pin && <><MkLineSep /><MkTag>{isDomesticCountry(l.country) ? 'PIN' : 'ZIP'} {l.pin}</MkTag></>}
                    </MkLine>
                  </MkEntity>
                );
              } }]),
              /* Contact-only (Supplier, Figma): one column per field. With addresses: name + designation, phone + email stacked. */
              ...(noAddress ? [
                { key: 'cp', label: 'Name', width: 170, align: 'left' as const, render: (l: LocationRow) => <MkEntity icon={initialsOf(l.cpName)} title={l.cpName || '—'} maxChars={18} /> },
                { key: 'desig', label: 'Designation', width: 130, render: (l: LocationRow) => (l.cpDesignation ? <MkClip text={l.cpDesignation} max={16} /> : '—') },
                { key: 'ph', label: 'Contact No', width: 150, render: (l: LocationRow) => <MkLine strong icon={IC_PH}>{l.cpContact || '—'}</MkLine> },
                { key: 'ml', label: 'Email', width: 190, render: (l: LocationRow) => <MkLine strong icon={IC_ML}>{l.cpEmail ? <MkClip text={l.cpEmail} max={22} /> : '—'}</MkLine> },
              ] : [
                { key: 'cp', label: 'Contact Person', width: 176, align: 'left' as const, render: (l: LocationRow) => (
                  <MkEntity icon={initialsOf(l.cpName)} title={l.cpName || '—'} maxChars={20}>
                    <MkLine>{l.cpDesignation || '—'}</MkLine>
                  </MkEntity>
                ) },
                { key: 'cd', label: 'Contact Details', width: 196, render: (l: LocationRow) => (
                  <MkStack>
                    <MkLine strong icon={IC_PH}>{l.cpContact || '—'}</MkLine>
                    <MkLine strong icon={IC_ML}>{l.cpEmail ? <MkClip text={l.cpEmail} max={20} /> : '—'}</MkLine>
                  </MkStack>
                ) },
              ]),
              { key: 'wa', label: 'WhatsApp', width: 92, render: l => l.cpWhatsapp === 'yes'
                ? <MkPill tone="green" dot>Yes</MkPill>
                : <MkPill tone="grey" dot>No</MkPill> },
              { key: 'file', label: noAddress ? 'Business Card' : 'Attachment', width: noAddress ? 180 : 236, render: l => <MkFile name={l.cardName} url={l.cardUrl} /> },
              { key: 'act', label: 'Action', width: 112, render: l => (
                <MkActions>
                  <MkAction label="Edit" icon={MasterIcon.editAlt(null, 2)} onClick={() => onEdit(l.id)} />
                  {rows.length === 1 && lockLast
                    ? <MkAction soft locked label={lockLast.tip} icon={IC_BIN} onClick={lockLast.onClick} />
                    : <MkAction soft label="Remove" icon={IC_BIN} onClick={() => onDel(l.id)} />}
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
const CARD_MAX_MB = 2;   // server limit: max 2048 KB

/* WhatsApp Enabled? toggle, same height as the inputs. */
function WaToggle({ value, onChange }: { value: 'yes' | 'no' | ''; onChange: (v: 'yes' | 'no') => void }) {
  const on = value === 'yes';
  return (
    <button type="button" className={`acm-wa-tg${on ? ' is-on' : ''}`} onClick={() => onChange(on ? 'no' : 'yes')} aria-pressed={on} aria-label="WhatsApp enabled">
      <span className="acm-wa-tg__sw"><span /></span>
      <span className="acm-wa-tg__st">{on ? 'Enabled' : 'Disabled'}</span>
    </button>
  );
}

const NO_MASTERS: MasterLists = { customerTypes: [], segments: [], classifications: [], riskLevels: [], addressTypes: [], countries: [], states: [], stateCodes: [], designations: [], documentTypes: [] };

/* Field wording per popup mode; phone undefined = the domestic / international hint. */
const ADDRESS_CONTACT_TEXT = { name: 'Full name', designation: 'e.g. Sales Manager', phone: undefined as string | undefined, email: 'name@company.com', emailLabel: 'Email Id', save: 'Save', update: 'Update' };
const CONTACT_ONLY_TEXT = { name: 'Enter name', designation: 'Enter designation', phone: 'Enter contact number', email: 'Enter email', emailLabel: 'Email', save: 'Save Contact', update: 'Update Contact' };

export function LocationSubModal({ editing, masters = NO_MASTERS, blankType = false, existingEmails = [], existingPhones = [], origin, countryLocked = false, onCountryLocked, customerName, cardReadOnly = false, checkUnique, noAddress = false, noun = 'customer', confirmCardRemove, onClose, onSave }:
  { editing: ContactRow | null; masters?: MasterLists; blankType?: boolean;
    /** On Save: the main contact's email / phone must be unique in the branch. Resolves to field errors
        ({ cpEmail?, cpContact? }) or null when both are free. */
    checkUnique?: (c: { email: string; phone: string }) => Promise<Partial<Record<'cpEmail' | 'cpContact', string>> | null>;
    /** Same-as-Customer consignee: the card belongs to the customer (the API refuses changes here). */
    cardReadOnly?: boolean;
    existingEmails?: string[];
    existingPhones?: string[];
    origin: Origin;
    countryLocked?: boolean;
    onCountryLocked?: () => void;
    customerName: string;
    /** Contact person only (Supplier): no Address Details card. */
    noAddress?: boolean;
    /** The party in the duplicate email / phone messages. */
    noun?: string;
    /** Asks this before a picked or saved business card is removed. */
    confirmCardRemove?: string;
    /** May save on the server: resolve with field errors (cpName / cpContact / ...) to keep the popup open on them. */
    onClose: () => void; onSave: (rec: Omit<ContactRow, 'id'>) => void | Promise<void | Partial<Record<string, string>>> }) {
  const toast = useToast();
  const confirm = useConfirm();
  const domestic = origin === 'domestic';
  const initialType = editing
    ? editing.type
    : (blankType ? '' : DEFAULT_ADDRESS_TYPE);
  const [d, setD] = useState<Omit<ContactRow, 'id'>>(() => editing ? { ...editing } : {
    type: initialType, line: '', country: domestic ? DOMESTIC_COUNTRY : '', state: '', city: '', pin: '',
    cpName: '', cpDesignation: '', cpContact: '', cpEmail: '', cpWhatsapp: 'yes' as 'yes' | 'no' | '',
    cardName: '', cardUrl: '',
  });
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
          return `This phone number is already used by another ${noAddress ? 'contact' : 'address'} on this ${noun}`;
        return null;
      case 'cpEmail':
        if (!dd.cpEmail.trim()) return 'Enter email id';
        if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$/.test(dd.cpEmail)) return 'Enter a valid email id';
        if (existingEmails.includes(dd.cpEmail.trim().toLowerCase()))
          return `This email is already used by another ${noAddress ? 'contact' : 'address'} on this ${noun}`;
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
    : optsWith(masters.countries.filter(c => c.name !== DOMESTIC_COUNTRY), d.country, masters.inactive?.countries.filter(c => c.name !== DOMESTIC_COUNTRY));
  const pickCard = (f: File) => {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (!CARD_EXTS.includes(ext)) { toast.error('Unsupported file', 'Business card must be a PDF, JPG, PNG or WEBP file.'); return; }
    if (f.size > CARD_MAX_MB * 1024 * 1024) { toast.error('File too large', `Business card must not exceed ${CARD_MAX_MB} MB.`); return; }
    if (d.cardUrl && d.cardUrl.startsWith('blob:')) URL.revokeObjectURL(d.cardUrl);
    setD(prev => ({ ...prev, cardName: f.name, cardUrl: URL.createObjectURL(f), cardFile: f }));
  };
  const [checking, setChecking] = useState(false);
  const submit = async () => {
    if (checking) return;
    const next: Record<string, string> = {};
    const keys = [...(noAddress ? [] : ['type','line','country','state','city','pin']), 'cpName','cpDesignation','cpContact','cpEmail'];
    for (const k of keys) {
      const msg = locFieldRule(k, d);
      if (msg) next[k] = msg;
    }
    setErrs(next);
    if (Object.keys(next).length > 0) return;
    // A duplicate email / phone is caught here, on its field, not later above the table on Save & Next.
    if (checkUnique) {
      setChecking(true);
      let taken: Partial<Record<'cpEmail' | 'cpContact', string>> | null = null;
      try { taken = await checkUnique({ email: d.cpEmail.trim(), phone: d.cpContact.trim() }); } catch { taken = null; /* the Save & Next check still applies */ }
      setChecking(false);
      if (taken && Object.keys(taken).length) { setErrs(taken); return; }
    }
    setChecking(true);
    try {
      const refused = await onSave({ ...d, cpWhatsapp: d.cpWhatsapp || 'no' });
      if (refused && Object.keys(refused).length) setErrs(refused as Record<string, string>);
    } finally { setChecking(false); }
  };
  const clearCard = async () => {
    if (confirmCardRemove && !(await confirm({
      title: 'Remove Attachment?', message: confirmCardRemove, confirmLabel: 'Remove', cancelLabel: 'Cancel', tone: 'danger', icon: 'delete-bin-line',
    }))) return;
    setD(prev => ({ ...prev, cardName: '', cardUrl: '', cardFile: undefined }));
  };
  /* Contact-only (Supplier, Figma): 3 columns, "Enter …" placeholders, business card in its own card. */
  const tx = noAddress ? CONTACT_ONLY_TEXT : ADDRESS_CONTACT_TEXT;
  const domesticPhone = isDomesticCountry(d.country);
  const cardField = (
    <MasterField className={noAddress ? 'mk-span-full' : 'mk-span-3'} label="Attachment (Business Card)" hint={cardReadOnly ? 'From the customer · change it on the customer' : 'Optional'}>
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
          onClear={() => { void clearCard(); }}
        />
      )}
    </MasterField>
  );
  return (
    <MasterPopup size="wide" zIndex={10001} icon={ICON_ADD_PARTY} className="acm-addr-pop" onClose={onClose}
      title={`${editing ? 'Edit' : 'Add'} ${noAddress ? 'Contact Person' : 'Address & Contact Person'}`}
      sub={`${editing ? 'Update this' : 'Add a'}${noAddress ? '' : editing ? ' address and' : 'n address and'} point of contact for ${customerName}`}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked * are required</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={submit} disabled={checking}>
          {MasterIcon.check(null, 2.6)}
          {editing ? tx.update : tx.save}
        </MasterPopupButton>
      </>}>
          {!noAddress && <MasterPopupCard icon={MasterIcon.mapPin()} title="Address Details" sub="Address type, complete address and location">
            <MasterFormGrid cols={4}>
              <MasterField label="Address Type" required error={errs.type}>
                <PartyPick value={d.type} options={optsWith(masters.addressTypes, d.type, masters.inactive?.addressTypes)} placeholder="Select address type" title="Address types" noun="address type" onChange={v => set('type', v)} />
              </MasterField>
              <MasterField className="mk-span-3" label="Address" required error={errs.line}>
                <MasterInput value={d.line} onChange={e => set('line', e.target.value)} placeholder="Enter complete address" maxLength={75} />
              </MasterField>
              <MasterField label="Country" required error={errs.country}>
                <div onClickCapture={e => { if (countryLocked) { e.stopPropagation(); onCountryLocked?.(); } }}>
                  <PartyPick
                    value={d.country}
                    options={countryOpts}
                    disabled={domestic || countryLocked}
                    placeholder="Select country"
                    title="Countries"
                    noun="country"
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
                <PartyPick
                  value={d.state}
                  options={(() => {
                    const base: Array<{ value: string; label: string; disabled?: boolean; disabledReason?: string }> = states.map(s => ({ value: s.name, label: s.name }));
                    // The country's inactive states, greyed out and not selectable.
                    (masters.inactive?.states ?? []).forEach(s => {
                      if (selectedCountry && s.country_id === selectedCountry.id && !base.some(o => o.value === s.name)) base.push({ value: s.name, label: s.name, disabled: true, disabledReason: `${s.name} · ${INACTIVE_REASON}` });
                    });
                    if (d.state && !base.some(o => o.value === d.state)) return [{ value: d.state, label: d.state }, ...base];
                    return base;
                  })()}
                  placeholder={!d.country ? 'Select country first' : locHasStates ? 'Select state' : 'No states for this country'}
                  disabled={!d.country || !locHasStates}
                  title="States"
                  noun="state"
                  onChange={v => set('state', v)}
                />
              </MasterField>
              <MasterField label="City" required error={errs.city}><MasterInput value={d.city} onChange={e => set('city', e.target.value)} placeholder="Enter city" /></MasterField>
              <MasterField label={domestic ? 'PIN Code' : 'ZIP Code'} required error={errs.pin}><MasterInput value={d.pin} onChange={e => set('pin', pinSanitize(e.target.value, d.country))} inputMode={domestic ? 'numeric' : 'text'} maxLength={pinMaxLen(d.country)} placeholder={domestic ? 'Enter 6-digit PIN code' : 'Enter ZIP code'} /></MasterField>
            </MasterFormGrid>
          </MasterPopupCard>}
          <MasterPopupCard icon={MasterIcon.user()} title="Contact Person Details" sub="Name, designation and how to reach this person">
            <MasterFormGrid cols={noAddress ? 3 : 4}>
              <MasterField label="Contact Person Name" required error={errs.cpName}><MasterInput value={d.cpName} onChange={e => set('cpName', e.target.value)} placeholder={tx.name} /></MasterField>
              <MasterField label="Designation" required error={errs.cpDesignation}>
                <MasterInput placeholder={tx.designation} value={d.cpDesignation} onChange={e => set('cpDesignation', e.target.value)} maxLength={60} />
              </MasterField>
              <MasterField label="Contact No" required error={errs.cpContact}>{domesticPhone ? (
                <MasterInput prefix="+91" type="tel" inputMode="numeric" maxLength={10} value={d.cpContact} onChange={e => set('cpContact', e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder={tx.phone ?? '10-digit mobile'} />
              ) : (
                <MasterInput type="tel" value={d.cpContact} onChange={e => set('cpContact', e.target.value)} placeholder={tx.phone ?? '7–15 digit mobile'} />
              )}</MasterField>
              <MasterField label={tx.emailLabel} required error={errs.cpEmail}><MasterInput type="email" value={d.cpEmail} onChange={e => set('cpEmail', e.target.value.toLowerCase())} placeholder={tx.email} /></MasterField>
              <MasterField label="WhatsApp Enabled?" required={!noAddress}>
                <WaToggle value={d.cpWhatsapp} onChange={v => set('cpWhatsapp', v)} />
              </MasterField>
              {!noAddress && cardField}
            </MasterFormGrid>
          </MasterPopupCard>
          {noAddress && (
            <MasterPopupCard icon={MasterIcon.clip()} title="Business Card" sub="Optional — attach the contact person’s business card">
              <MasterFormGrid cols={1}>{cardField}</MasterFormGrid>
            </MasterPopupCard>
          )}
    </MasterPopup>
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
  return (
    <MasterPrevStage num={1} title={`${W.Noun} Legal Identity`}>
      <MasterPrevGroup title="Basic Company Details">
        <MasterPrevCell label="Company Name"       value={form.coName} />
        <MasterPrevCell label="Company Legal Name" value={form.coLegal} />
        <MasterPrevCell label="Company Website"    value={form.coWeb} />
        <MasterPrevCell label={`${W.Noun} Segment`} value={segItems.map(s => s.name).join(', ')} />
        <MasterPrevCell label={`${W.Noun} Category`} value={form.coType} />
        <MasterPrevCell label="Classification & Flags" value={form.coClass} />
        <MasterPrevCell label="Risk Level"         value={form.coRisk} />
        {domestic
          ? <MasterPrevCell label="GST Number" value={form.coGstNumber} />
          : <MasterPrevCell label="Tax Identification Number (TIN)" value={form.coTin} />}
        <MasterPrevCell label="Origin"             value={domestic ? 'Domestic' : 'International'} />
        <MasterPrevCell label="Edit Reference"     value={customerId || `New ${W.Noun}`} span={3} />
      </MasterPrevGroup>
      {linked && (
        <MasterPrevGroup title="Linked Customers">
          <MasterPrevCell label="Linked Customers" value={linked.length ? `${linked.length} linked` : ''} />
          <MasterPrevCell label="Primary Customer" value={linked[0] ? `${linked[0].name}${linked[0].id ? ` · ${linked[0].id}` : ''}` : ''} />
          <MasterPrevCell label="Same as Customer" value={sameAs && linked[0] ? `Yes — copied from ${linked[0].name}` : 'No'} span={2} />
          {linked.length > 1 && <MasterPrevCell label="All Linked Customers" value={linked.map(c => (c.id ? `${c.name} (${c.id})` : c.name)).join(', ')} full />}
        </MasterPrevGroup>
      )}
      <MasterPrevGroup title="Address & Contact Person Details">
        <MasterPrevCell label="Addresses & Contacts" value={count ? `${count} added` : ''} />
        <MasterPrevCell label="Contact Person"       value={hasPrimary ? `${form.cpName}${form.cpDesig ? ' · ' + form.cpDesig : ''}` : ''} />
        <MasterPrevCell label="Contact No"           value={hasPrimary ? form.cpTel : ''} />
        <MasterPrevCell label="Email"                value={hasPrimary ? form.cpEmail : ''} />
        {count > 0 && <MasterPrevCell label="All Addresses & Contacts" value={all} full />}
      </MasterPrevGroup>
    </MasterPrevStage>
  );
}
