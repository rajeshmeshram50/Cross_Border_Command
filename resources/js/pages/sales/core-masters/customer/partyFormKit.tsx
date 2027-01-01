/* Shared pieces of the Customer / Consignee form: party wording context, Stage 2 cell helpers, icons and
   the attachment box. Kept apart from AddCustomerModal so the panels don't import the form back. */
import { createContext, useContext, useRef, useState } from 'react';
import axios from 'axios';
import './partyFormKit.css';
import Tooltip from '../../../../components/ui/Tooltip';
import AttachPicker from '../../../../components/attach-picker/AttachPicker';
import { isDomesticCountry } from '../partyOrigin';
import { formatDmy } from '../../../../utils/formatDmy';
import { MasterIcon, MasterPicker } from '../../../../components/master-kit';

/* A failed API call: HTTP status and Laravel's error body (plus extra keys like the 409 confirmation).
   Non-API errors come back empty, so each caller falls back to its own message. */
export type ApiErrorBody = { message?: string; errors?: Record<string, string[] | string>; [key: string]: unknown };
export const apiErrorOf = (err: unknown): { status?: number; data?: ApiErrorBody } =>
  axios.isAxiosError<ApiErrorBody>(err) ? { status: err.response?.status, data: err.response?.data } : {};

/* One form, two parties: consignee mode relabels it and adds the linked-customer steps. */
export type Party = 'customer' | 'consignee';
export const PartyCtx = createContext<Party>('customer');
/* The customer / consignee name, for pop-up subtitles ("Certificate of Incorporation — Gulf Star Trading LLC"). */
export const PartyNameCtx = createContext<string>('');
export const usePartyWords = () => {
  const p = useContext(PartyCtx);
  const c = p === 'consignee';
  return { party: p, isCons: c, noun: c ? 'consignee' : 'customer', Noun: c ? 'Consignee' : 'Customer', NOUN: c ? 'CONSIGNEE' : 'CUSTOMER' };
};

/* DD-Mon-YYYY for an ISO date; anything else is shown as stored. */
const s2Dmy = (v?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) ? formatDmy(v) : String(v ?? ''));

export const S2_I = {
  up:    MasterIcon.upload.paths,
  dl:    MasterIcon.download.paths,
  eye:   MasterIcon.eyeWide.paths,
  re:    <><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></>,
  edit:  MasterIcon.editAlt.paths,
  del:   <><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></>,
  doc:   MasterIcon.file.paths,
  cal:   <><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></>,
  check: MasterIcon.check.paths,
  info:  MasterIcon.info.paths,
  search:<><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
  plus:  MasterIcon.plus.paths,
};
export const s2Ic = (d: React.ReactNode, w = 14, sw = 2.2) => <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;

/* Issuing date: DD-Mon-YYYY, or "—". */
export function S2IssueDate({ value }: { value?: string | null }) {
  return value
    ? <span className="acm-s2idate">{s2Dmy(value)}</span>
    : <span className="acm-s2idate is-na">—</span>;
}

/* Attachment box (business card, bank proof): upload / take photo; with a file, view, download, replace, remove. */
const DROP_I = {
  eye:     MasterIcon.eye(),
  dl:      MasterIcon.download(),
  replace: MasterIcon.replace(),
  trash:   MasterIcon.trash(),
  clip:    MasterIcon.clip(15),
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
          <span className="acm-drop__ico">{MasterIcon.upload()}</span>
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
/** The inactive rows of each master the form uses (same shapes as the active lists). */
export type InactiveMasters = {
  customerTypes: MasterOpt[]; segments: MasterOpt[]; classifications: MasterOpt[]; riskLevels: MasterOpt[];
  addressTypes: MasterOpt[]; countries: MasterOpt[]; states: StateOpt[]; designations: MasterOpt[]; documentTypes: MasterOpt[];
};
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
  /** Inactive rows of each master: listed after the active ones, greyed out and not selectable. */
  inactive?:         InactiveMasters;
}

const toSelectOpts = (rows: MasterOpt[]) => rows.map(o => ({ value: o.name, label: o.name }));

export const TIN_RE = /^[A-Za-z0-9][A-Za-z0-9 \/-]{2,31}$/;

export const INACTIVE_REASON = 'Inactive in the master · cannot be selected';
type PartyOpt = { value: string; label: string; disabled?: boolean; disabledReason?: string };
const PICK_SEARCH_MIN = 9;
export function PartyPick({ value, options, placeholder, title, noun, disabled, clearable, onChange }: {
  value: string | null | undefined;
  options: PartyOpt[];
  placeholder: string;
  title: string;
  noun: string;
  disabled?: boolean;
  clearable?: boolean;
  onChange: (value: string) => void;
}) {
  const long = options.length >= PICK_SEARCH_MIN;
  return (
    <MasterPicker
      options={options.map(o => ({ value: o.value, title: o.label, ...(o.disabled ? { off: o.disabledReason ?? INACTIVE_REASON } : {}) }))}
      selected={value ? [value] : []}
      onChange={v => { if (v[0]) onChange(v[0]); else if (clearable) onChange(''); }}
      single
      flat
      hideCount
      rowIcon={false}
      rows={6}
      searchable={long}
      pageSize={long ? 50 : undefined}
      searchPlaceholder={`Search ${noun}`}
      disabled={disabled}
      placeholder={placeholder}
      groupTitle={title}
      noun={noun}
      menuClassName="pty-pick-menu"
    />
  );
}
/** Active rows, then the master's inactive rows greyed out (disabled), then the saved value if it is in neither. */
export const optsWith = (rows: MasterOpt[], current?: string | null, inactive?: Array<{ name: string }>): PartyOpt[] => {
  const base: PartyOpt[] = toSelectOpts(rows);
  const seen = new Set(base.map(o => o.value));
  const off: PartyOpt[] = (inactive ?? []).filter(r => r.name && !seen.has(r.name) && (seen.add(r.name), true))
    .map(r => ({ value: r.name, label: r.name, disabled: true, disabledReason: `${r.name} · ${INACTIVE_REASON}` }));
  const v = (current ?? '').trim();
  const out = [...base, ...off];
  if (v && !out.some(o => o.value === v)) return [{ value: v, label: v }, ...out];
  return out;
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
  /** The Same-as consignees copied from this customer, when the list was asked for them (same_as_src=1). */
  sameAsSources?: { code: string; name: string }[];
  raw?: ApiCustomerListRow;
}

export interface LocationRow {
  id: string;
  type: string; line: string; country: string; state: string; city: string; pin: string;
  cpName: string; cpDesignation: string; cpContact: string; cpEmail: string; cpWhatsapp: 'yes' | 'no' | '';
  /* Business card: cardName / cardUrl are what the row shows (a blob: preview for a newly picked file). */
  cardName?: string; cardUrl?: string;
}
/* A contact row's server link: contact id, a picked card awaiting upload, and the stored card url. */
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

/* ── API rows as the form reads them (optional fields: older records don't send every key) ── */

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
export const isInactiveSegDoc = (d: { status?: string | null }) => String(d.status ?? '').trim().toLowerCase() === 'inactive';
export const INACTIVE_DOC_TIP = 'This document is inactive in the CLM master, so it cannot be uploaded';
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
