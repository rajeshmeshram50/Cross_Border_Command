/* Small pieces shared by the Customer / Consignee form and its panels: the party wording context,
   the Stage 2 table cell helpers, the form icons and the attachment box. Kept apart from
   AddCustomerModal so the panel files can use them without importing the form back. */
import { createContext, useContext, useRef, useState } from 'react';
import axios from 'axios';
import Tooltip from '../../../../components/ui/Tooltip';
import AttachPicker from '../../../p2p/procurement-management/sourcing-tracker/AttachPicker';
import { isDomesticCountry } from '../partyOrigin';

/* A failed API call: the HTTP status and Laravel's error body ({ message, errors } on a 422, plus any
   extra keys an endpoint adds, such as the 409 segment-documents confirmation). Anything that is not an
   API error comes back empty, so each caller falls back to its own message. */
export type ApiErrorBody = { message?: string; errors?: Record<string, string[] | string>; [key: string]: unknown };
export const apiErrorOf = (err: unknown): { status?: number; data?: ApiErrorBody } =>
  axios.isAxiosError<ApiErrorBody>(err) ? { status: err.response?.status, data: err.response?.data } : {};

/* One form, two parties (prototype: Add Customer and Add Consignee are the same form, consignee mode
   relabels it and adds the linked-customer steps). Sub-components read the wording from here. */
export type Party = 'customer' | 'consignee';
export const PartyCtx = createContext<Party>('customer');
/* The customer / consignee name, for pop-up subtitles ("Certificate of Incorporation — Gulf Star Trading LLC"). */
export const PartyNameCtx = createContext<string>('');
export const usePartyWords = () => {
  const p = useContext(PartyCtx);
  const c = p === 'consignee';
  return { party: p, isCons: c, noun: c ? 'consignee' : 'customer', Noun: c ? 'Consignee' : 'Customer', NOUN: c ? 'CONSIGNEE' : 'CUSTOMER' };
};

/* dd/mm/yyyy for an ISO date; anything else is shown as stored. */
const s2Dmy = (v?: string | null) => {
  const m = String(v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v ?? '');
};

export const S2_I = {
  up:    <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></>,
  dl:    <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></>,
  eye:   <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></>,
  re:    <><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></>,
  edit:  <><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></>,
  del:   <><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></>,
  doc:   <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></>,
  cal:   <><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></>,
  check: <polyline points="20 6 9 17 4 12"/>,
  x:     <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></>,
  info:  <><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>,
  search:<><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
};
export const s2Ic = (d: React.ReactNode, w = 14, sw = 2.2) => <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;

/* Issuing date — dd/mm/yyyy, or the prototype's "—". */
export function S2IssueDate({ value }: { value?: string | null }) {
  return value
    ? <span className="acm-s2idate">{s2Dmy(value)}</span>
    : <span className="acm-s2idate is-na">—</span>;
}

export const IC_PIN  = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>;
export const IC_USER = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>;
const IC_UP   = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>;
export const IC_INFO = <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>;

/* Attachment box (business card, bank proof) — prototype upload area.
   Click → "Add attachment" menu: Upload file / Take photo (the app's shared AttachPicker + live camera).
   With a file: View · Download · Replace · Remove (same actions as the Service form attachment). */
const DROP_I = {
  eye:     <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" /><circle cx="12" cy="12" r="3" /></svg>,
  dl:      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>,
  replace: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 0 1-15.36 6.36L3 16" /><path d="M3 12a9 9 0 0 1 15.36-6.36L21 8" /><polyline points="21 3 21 8 16 8" /><polyline points="3 21 3 16 8 16" /></svg>,
  trash:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>,
  clip:    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>,
};
const DROP_VIEWABLE = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif'];
export function DropBox({ name, url, size, hint, placeholder, accept, invalid, onPick, onClear, camera, readOnly = false, emptyText }: {
  name?: string; url?: string; size?: number; hint: string; placeholder: string; accept: string; invalid?: boolean;
  onPick: (f: File) => void; onClear?: () => void;
  camera?: { title: string; subject: string; namePrefix: string };
  /** View / Download only — no upload, replace or remove (e.g. a Same-as consignee's card). */
  readOnly?: boolean;
  /** What the empty read-only box says. */
  emptyText?: string;
}) {
  const boxRef = useRef<HTMLButtonElement>(null);
  const repRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<'box' | 'replace' | null>(null);
  const cam = camera ?? { title: 'Take attachment photo', subject: 'Attachment', namePrefix: 'attachment' };
  const ext = (name?.split('.').pop() || '').toLowerCase();
  const open = (mode: 'view' | 'download') => {
    if (!url) return;
    if (mode === 'view') { window.open(url, '_blank', 'noopener'); return; }
    const a = document.createElement('a'); a.href = url; a.download = name || 'attachment';
    document.body.appendChild(a); a.click(); a.remove();
  };
  const picker = (
    <AttachPicker anchorRef={menu === 'replace' ? repRef : boxRef} open={!!menu} onClose={() => setMenu(null)} accept={accept}
      onFile={f => { setMenu(null); onPick(f); }} camera={cam} />
  );
  if (!name && readOnly) {
    return (
      <div className="acm-drop is-readonly">
        <span className="acm-drop__ico">{DROP_I.clip}</span>
        <span className="acm-drop__t">{emptyText ?? 'No file attached'}</span>
        <span className="acm-drop__s">{hint}</span>
      </div>
    );
  }
  if (!name) {
    return (
      <>
        <button type="button" ref={boxRef} className={`acm-drop${invalid ? ' is-invalid' : ''}`} aria-haspopup="menu" aria-expanded={menu === 'box'}
          onClick={() => setMenu(m => (m ? null : 'box'))}>
          <span className="acm-drop__ico">{IC_UP}</span>
          <span className="acm-drop__t">{placeholder}</span>
          <span className="acm-drop__s">{hint}</span>
        </button>
        {picker}
      </>
    );
  }
  return (
    <div className={`acm-drop has-file${invalid ? ' is-invalid' : ''}`}>
      <span className="acm-drop__ico">{DROP_I.clip}</span>
      <span className="acm-drop__info">
        <b title={name}>{name}</b>
        {/* A picked file is attached as far as the user is concerned: it is saved with the form. */}
        <span>{ext ? `${ext.toUpperCase()} · ` : ''}{size != null ? `${size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`} · ` : ''}Attached</span>
      </span>
      <span className="acm-attacts">
        {url && DROP_VIEWABLE.includes(ext) && (
          <Tooltip label="View file"><button type="button" className="acm-attact" aria-label={`View ${name}`} onClick={() => open('view')}>{DROP_I.eye}</button></Tooltip>
        )}
        {url && (
          <Tooltip label="Download file"><button type="button" className="acm-attact" aria-label={`Download ${name}`} onClick={() => open('download')}>{DROP_I.dl}</button></Tooltip>
        )}
        {!readOnly && (
          <Tooltip label="Replace file">
            <button type="button" ref={repRef} className="acm-attact" aria-label="Replace file" aria-haspopup="menu" aria-expanded={menu === 'replace'}
              onClick={() => setMenu(m => (m ? null : 'replace'))}>{DROP_I.replace}</button>
          </Tooltip>
        )}
        {onClear && !readOnly && (
          <Tooltip label="Remove file"><button type="button" className="acm-attact acm-attact--del" aria-label={`Remove ${name}`} onClick={onClear}>{DROP_I.trash}</button></Tooltip>
        )}
      </span>
      {picker}
    </div>
  );
}

export type KycSubTab = 'company-dd' | 'owner-kyc' | 'trade-licence' | 'bank' | 'gst';
export type DocSubTab = 'company-dd' | 'owner-kyc' | 'trade-licence';

export interface MasterOpt { id: number; name: string; code?: string; regulatory_status?: string | null; }
export interface StateOpt extends MasterOpt { country_id: number; }
export interface StateCodeOpt { stateName: string; code: string; }
export interface MasterLists {
  customerTypes:     MasterOpt[];
  segments:          MasterOpt[];
  classifications:   MasterOpt[];
  riskLevels:        MasterOpt[];
  addressTypes:      MasterOpt[];
  countries:         MasterOpt[];
  states:            StateOpt[];
  stateCodes:        StateCodeOpt[];
  designations:      MasterOpt[];
  documentTypes:     MasterOpt[];
}

const toSelectOpts = (rows: MasterOpt[]) => rows.map(o => ({ value: o.name, label: o.name }));

export const optsWith = (rows: MasterOpt[], current?: string | null) => {
  const base = toSelectOpts(rows);
  const v = (current ?? '').trim();
  if (v && !base.some(o => o.value === v)) return [{ value: v, label: v }, ...base];
  return base;
};

const ALLOWED_DOC_EXTS = ['pdf', 'jpg', 'jpeg', 'png'];
const ALLOWED_PHOTO_EXTS = ['jpg', 'jpeg', 'png'];
export const MAX_UPLOAD_MB = 2;
export type FileKind = 'doc' | 'photo';
export function validateUpload(file: File, kind: FileKind = 'doc'): string | null {
  const allowed = kind === 'photo' ? ALLOWED_PHOTO_EXTS : ALLOWED_DOC_EXTS;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!allowed.includes(ext)) {
    return `Only ${allowed.map(e => e.toUpperCase()).join(', ')} files are allowed (got .${ext}).`;
  }
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
    return `File must not exceed ${MAX_UPLOAD_MB} MB.`;
  }
  return null;
}

export type Origin = 'domestic' | 'international';

/** A customer option for the consignee's linked-customer steps. */
export interface LinkCust {
  db_id: number; id: string; name: string; legalName: string; type: string; classification: string; risk: string; website: string;
  country: string; state: string; city: string; pin: string; contact: string; phone: string; email: string;
  segment_ids: number[]; segments: { id?: number; code?: string | null; name: string; regulatory_status?: string | null }[];
  sameAsCount: number; gstNumber: string;
  raw?: ApiCustomerListRow;
}

export interface LocationRow {
  id: string;
  type: string; line: string; country: string; state: string; city: string; pin: string;
  cpName: string; cpDesignation: string; cpContact: string; cpEmail: string; cpWhatsapp: 'yes' | 'no' | '';
  /* Business card: cardName / cardUrl are what the row shows (a blob: preview for a newly picked file). */
  cardName?: string; cardUrl?: string;
}
/* A contact row's link to the server: its contact id, a picked card waiting for upload, and the stored
   card url (a stored card cleared in the form is removed on save). */
export type ContactMeta = { dbId?: number; cardFile?: File; cardSaved?: string };
export type ContactRow = LocationRow & ContactMeta;

export const DEFAULT_ADDRESS_TYPE = 'Registered Office';

export const DOMESTIC_COUNTRY = 'India';

const PIN_DOMESTIC_RE = /^[0-9]{6}$/;
const ZIP_INTL_RE = /^[A-Za-z0-9\s\-]+$/;
export const pinMaxLen = (country?: string) => (isDomesticCountry(country) ? 6 : 12);

export const pinSanitize = (v: string, country?: string) =>
  isDomesticCountry(country)
    ? v.replace(/\D/g, '').slice(0, 6)
    : v.replace(/[^A-Za-z0-9\s\-]/g, '').slice(0, 12);

export function pinError(v: string, country?: string): string | undefined {
  const s = (v ?? '').trim();
  const domestic = isDomesticCountry(country);
  if (!s) return domestic ? 'PIN Code is required' : 'Zip Code is required';
  if (domestic) {
    return PIN_DOMESTIC_RE.test(s) ? undefined : 'PIN Code must be exactly 6 digits';
  }
  if (s.length < 3)  return 'Zip Code must be at least 3 characters';
  if (s.length > 12) return 'Zip Code must be 12 characters or fewer';
  return ZIP_INTL_RE.test(s)
    ? undefined
    : 'Zip Code can contain only letters, digits, spaces and hyphens';
}

export const cleanPinFor = (v: unknown, country?: string): string | null => {
  const s = String(v ?? '').trim();
  return s && !pinError(s, country) ? s : null;
};

export function countryHasStates(masters: MasterLists, country?: string): boolean {
  const name = (country ?? '').trim();
  if (!name) return false;
  const c = masters.countries.find(x => x.name === name);
  return !!c && masters.states.some(s => s.country_id === c.id);
}

/* The Customer / Consignee form's Stage 1 fields (co* = company, cp* = primary contact person). */
export type PartyFormState = {
  coName: string; coLegal: string; coType: string; coWeb: string; coSeg: string[]; coClass: string; coRisk: string;
  coGstApplicable: 'Yes' | 'No' | '';
  coGstNumber: string; coTin: string;
  addrType: string; addr: string; country: string; state: string; stateCode: string; city: string; pin: string;
  cpName: string; cpDesig: string; cpTel: string; cpEmail: string; cpWa: 'yes' | 'no' | '';
  cpCardName: string; cpCardUrl: string;
};
/** Sets one form field, typed by its key. */
export type SetPartyField = <K extends keyof PartyFormState>(k: K, v: PartyFormState[K]) => void;

/* ── API rows, as the form reads them (fields are optional: older records and both parties' endpoints
   do not always send every key). ── */

/** One row of contacts[] (also the older primary_address / locations[]) of a customer or consignee. */
export type ApiContact = {
  id?: number; type?: string | null; address_line?: string | null;
  country?: string | null; state?: string | null; state_code?: string | null; city?: string | null; pin?: string | null;
  cp_name?: string | null; cp_designation?: string | null; cp_contact?: string | null; cp_email?: string | null; cp_whatsapp?: string | null;
  business_card_name?: string | null; business_card_url?: string | null;
};
/** One row of GET /customers (the list), as the consignee's linked-customer steps read it. */
export type ApiCustomerListRow = {
  db_id?: number; id?: string | number; company?: string; legalName?: string; type?: string; classification?: string;
  riskLevel?: string; website?: string; country?: string; state?: string; city?: string; pin?: string;
  contact?: string; phone?: string; email?: string; whatsapp?: string; gstNumber?: string;
  segment_ids?: (number | string)[]; segments?: LinkCust['segments'];
  sameAsCustomerConsigneeCount?: number; country_iso?: string | null; locations?: unknown[];
  created_at?: string | null; createdAt?: string | null;
};
/** One row of {customers|consignees}/{id}/bank-accounts. */
export type ApiBankAccount = {
  id?: number | string; bank_name?: string | null; branch_name?: string | null; account_number?: string | null;
  ifsc_code?: string | null; swift_code?: string | null; bank_address?: string | null;
  proof_name?: string | null; proof_url?: string | null; account_holder_name?: string | null; status?: string | null;
};
/** One saved reference upload against a segment-required document. */
export type ApiSegmentUpload = {
  category?: string; doc_code?: string; attachment_url?: string | null; attachment_name?: string | null;
  issue_date?: string | null; expiry_date?: string | null;
};

/** A document a segment rule asks for (M = mandatory, O = optional). */
export type SegDocRow = { id:number; code:string; name:string; authority?:string|null; expiry?:string|null; status?:string; requirement:'M'|'O' };
export type SegmentDocs = { kyc: SegDocRow[]; dd: SegDocRow[]; tl: SegDocRow[]; td: SegDocRow[]; qc: SegDocRow[] };
/** A Company DD / Trade Licence document saved on the party. */
export type KycDocRowApi = {
  id: number; kind: 'dd' | 'tl'; name: string; license_number?: string | null;
  issuing_authority?: string | null; issue_date?: string | null; expiry_date?: string | null;
  attachment_path?: string | null; attachment_url?: string | null; attachment_name?: string | null;
  description?: string | null; status?: string;
};
/** An owner's KYC saved on the party. */
export type KycOwnerRowApi = {
  id: number; owner_name: string; designation?: string | null; official_email?: string | null;
  phone_number?: string | null;
  id_proof_path?: string | null;       id_proof_url?: string | null;
  address_proof_path?: string | null;  address_proof_url?: string | null;
  photograph_path?: string | null;     photograph_url?: string | null;
  status?: string;
};
