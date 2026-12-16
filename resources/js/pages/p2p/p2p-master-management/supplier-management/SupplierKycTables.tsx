/* Supplier KYC (wizard step 2): DD, Owner KYC, Trade Licence, Bank and GST Scrutiny tables, popups and sanitizers.
   Bank and GST use the Customer panels (sales/core-masters/customer/PartyGstBankPanels); only the Supplier rules for them live here. */
import { useRef, useState } from 'react';
import {
  MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterPopupTable,
  MkSr, MkClip, MkDash, MkPill, MkTag, MkCodeChip, MkActions, MkAction, type MasterColumn,
} from '../../../../components/master-kit';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
import { validateAccountNumber, validateGstin, validateIfsc, validateSwift } from '../../../../utils/fieldValidators';
import {
  type BankDraft, type BankEditorOptions, type BankField,
} from '../../../sales/core-masters/customer/PartyGstBankPanels';
import Tooltip from '../../../../components/ui/Tooltip';
import { MAP_ICO, MAP_ROW_ICO, MapPopupFrame } from './supplier-map-kit';
import {
  checkImgPdf, ClippedName, expiryTone, fmtDMY, IMG_PDF_ACCEPT, IMG_PDF_EXT_RE, IMG_PDF_MIME_RE,
  KycTable, SVW_ICO,
} from './supplier-wizard-ui';

export type DueDiligenceRow = {
  id: string;
  code: string;
  documentName: string;
  issuingAuthority: string;
  expiry: string;
  mandatory: boolean;
  file: File | null;
  fileName: string;
  existingPath?: string;
  existingUrl?: string;
};

export type OwnerKycRow = {
  id: string;
  code: string;
  documentName: string;
  issuingAuthority: string;
  documentNumber: string;
  issueDate: string;
  expiry: string;
  status: 'Active' | 'Inactive';
  file: File | null;
  fileName: string;
  existingPath?: string;
  existingUrl?: string;
};

export type TradeLicenseRow = {
  id: string;
  code: string;
  licenseType: string;
  licenseNumber: string;
  issuingAuthority: string;
  issueDate: string;
  expiryDate: string;
  file: File | null;
  fileName: string;
  existingPath?: string;
  existingUrl?: string;
};

export type BankRow = {
  id: string;
  bankName: string;
  branchName: string;
  accountNumber: string;
  ifsc: string;
  branchAddress: string;
  chequeFile: File | null;
  chequeFileName: string;
  existingPath?: string;
  existingUrl?: string;
};

/* GST Status values (the API takes all four). */
export type GstStatus = 'Active' | 'Inactive' | 'Suspended' | 'Cancelled';
export const GST_STATUSES: GstStatus[] = ['Active', 'Inactive', 'Suspended', 'Cancelled'];
export const toGstStatus = (v?: string | null): GstStatus => GST_STATUSES.find(x => x.toLowerCase() === String(v ?? '').trim().toLowerCase()) ?? 'Active';

export type GstScrutinyRow = {
  id: string;
  gstNumber: string;
  status: GstStatus;
  scrutinyDate?: string;
  lastFilingDate: string;
  prevNonGst2aInvoice: string;
  redFlags: string;
};

/** Requirement: Mandatory / Optional as a two-part switch, the segment's rule lit. */
export function RequirementSwitch({ mandatory }: { mandatory: boolean }) {
  return (
    <span className="svw-reqs">
      <span className={mandatory ? 'is-on' : undefined}>{mandatory && MAP_ICO.check}Mandatory</span>
      <span className={mandatory ? undefined : 'is-on'}>Optional</span>
    </span>
  );
}

export const authorityList = (value?: string | string[] | null): string[] =>
  (Array.isArray(value) ? value : String(value ?? '').split(',')).map(s => String(s).trim()).filter(Boolean);

/** Issuing authority cell: the first authority, and a "+N" pill that opens the full list. */
export function AuthorityCell({ value, code, docName }: { value?: string | string[] | null; code: string; docName: string }) {
  const [open, setOpen] = useState(false);
  const list = authorityList(value);
  if (list.length === 0) return <span className="prd-ltxt">—</span>;
  return (
    <span className="svw-auth">
      <span className="svw-auth-t" title={list[0]}>{list[0]}</span>
      {list.length > 1 && (
        <button type="button" className="svw-auth-more" aria-label={`View all ${list.length} issuing authorities`} onClick={() => setOpen(true)}>+{list.length - 1}</button>
      )}
      {open && <AuthorityListPopup list={list} code={code} docName={docName} onClose={() => setOpen(false)} />}
    </span>
  );
}


/** Issuing Authorities popup. */
export function AuthorityListPopup(props: { list: string[]; code: string; docName: string; onClose: () => void }) {
  return (
    <MapPopupFrame
      form
      width={640}
      title={`Issuing Authorities · ${props.code}`}
      sub={`${props.docName} — ${props.list.length} authorities can issue this document`}
      icon={SVW_ICO.building}
      onClose={props.onClose}
      footerStart={<MasterPopupNote icon={MAP_ICO.info}>Any one of these authorities can issue the document</MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={props.onClose}>Close</MasterPopupButton>}
    >
      <MasterPopupCard icon={SVW_ICO.building} title="Issuing Authorities" count={props.list.length}>
        <MasterPopupTable alignLeft maxRows={5} head={['Sr. No', 'Issuing Authority']}
          rows={props.list.map((a, i) => [<MkSr key="sr" n={i + 1} />, <MkTag key="a" title={a}>{a}</MkTag>])} />
      </MasterPopupCard>
    </MapPopupFrame>
  );
}

export function AttachmentCell(props: {
  fileName?: string;
  file?: File | null;
  existingPath?: string;
  existingUrl?: string;
  onClear?: () => void;
}) {
  const { fileName, file, existingPath, existingUrl } = props;
  const hasContent = !!(fileName || file || existingPath);
  if (!hasContent) return <span className="prd-ltxt">—</span>;
  const href = file
    ? URL.createObjectURL(file)
    : (existingUrl || (existingPath ? resolveFileUrl(existingPath) : ''));
  const label = fileName || 'Attachment';
  return href ? (
    <Tooltip label={`Open ${label}`}>
      <a href={href} target="_blank" rel="noopener noreferrer" className="svw-file is-link">{label}</a>
    </Tooltip>
  ) : (
    <Tooltip label={label}><span className="svw-file">{label}</span></Tooltip>
  );
}

/** A saved document row's actions: Upload / replace (images or PDF) and, when allowed, Remove. */
export function DocRowActions(props: { name: string; hasFile: boolean; onAttach?: (file: File) => void; onRemove?: () => void }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <MkActions>
      {props.onAttach && <>
        <MkAction soft={props.hasFile} label={props.hasFile ? 'Replace file' : 'Upload'}
          icon={props.hasFile ? MAP_ROW_ICO.reup : MAP_ROW_ICO.up} onClick={() => fileRef.current?.click()} />
        <input ref={fileRef} type="file" hidden accept={IMG_PDF_ACCEPT} aria-label={`${props.hasFile ? 'Replace' : 'Upload'} ${props.name}`}
          onChange={e => {
            const f = e.target.files?.[0];
            e.currentTarget.value = '';
            if (!f) return;
            if (!IMG_PDF_EXT_RE.test(f.name) && !IMG_PDF_MIME_RE.test(f.type || '')) {
              toast.error('Unsupported file type', 'Only JPG, JPEG, PNG or PDF files are allowed.');
              return;
            }
            props.onAttach?.(f);
          }} />
      </>}
      {props.onRemove && <MkAction soft label="Remove" icon={MAP_ROW_ICO.bin} onClick={props.onRemove} />}
    </MkActions>
  );
}

export const srCol = <R,>(): MasterColumn<R> => ({ key: 'sr', label: 'Sr No', width: 60, render: (_r, i) => <MkSr n={i + 1} pad /> });
export const codeCol = <R,>(code: (r: R) => string, label = 'Document Code'): MasterColumn<R> =>
  ({ key: 'code', label, width: 120, render: r => code(r) ? <MkCodeChip>{code(r)}</MkCodeChip> : <MkDash /> });
export const dateCell = (iso?: string | null) => (iso ? <span className="svw-idate">{fmtDMY(iso)}</span> : <MkDash />);
export const ruleExpiryCell = (rule?: string | null) => <span className={`svw-exp svw-exp--${expiryTone(undefined, rule)}`}>{rule || 'N/A'}</span>;
export const textCell = (text?: string | null, max = 20) => (text ? <MkClip text={text} max={max} /> : <MkDash />);

export function DdTable(props: {
  rows: DueDiligenceRow[];
  onRemove?: (id: string) => void;
  onAttach?: (id: string, file: File) => void;
  onClearFile?: (id: string) => void;
  readOnly?: boolean;
}) {
  return (
    <KycTable<DueDiligenceRow> rows={props.rows} rowKey={r => r.id}
      empty="No due-diligence documents are required for this supplier's segment."
      columns={[
        srCol(),
        codeCol(r => r.code),
        { key: 'name', label: 'DD Document Name', width: 200, align: 'left', render: r => <ClippedName text={r.documentName} /> },
        { key: 'auth', label: 'Issuing Authority', width: 170, align: 'left', render: r => <AuthorityCell value={r.issuingAuthority} code={r.code} docName={r.documentName} /> },
        { key: 'exp', label: 'Expiry', width: 100, render: r => ruleExpiryCell(r.expiry) },
        { key: 'req', label: 'Requirement', width: 190, render: r => <RequirementSwitch mandatory={r.mandatory} /> },
        { key: 'file', label: 'File', width: 170, render: r => (
          <AttachmentCell fileName={r.fileName} file={r.file} existingPath={r.existingPath} existingUrl={r.existingUrl}
            onClear={props.onClearFile && !props.readOnly ? () => props.onClearFile?.(r.id) : undefined} />
        ) },
        !props.readOnly && { key: 'act', label: 'Actions', width: 100, render: r => (
          <DocRowActions name={r.documentName} hasFile={!!r.fileName}
            onAttach={props.onAttach ? f => props.onAttach?.(r.id, f) : undefined}
            onRemove={props.onRemove && !r.mandatory ? () => props.onRemove?.(r.id) : undefined} />
        ) },
      ]} />
  );
}

export function OwnerKycTable(props: {
  rows: OwnerKycRow[];
  onRemove?: (id: string) => void;
  onClearFile?: (id: string) => void;
  readOnly?: boolean;
}) {
  return (
    <KycTable<OwnerKycRow> rows={props.rows} rowKey={r => r.id}
      empty="No owner-KYC documents are required for this supplier's segment."
      columns={[
        srCol(),
        codeCol(r => r.code),
        { key: 'name', label: 'KYC Document Name', width: 180, align: 'left', render: r => <ClippedName text={r.documentName} /> },
        { key: 'auth', label: 'Issuing Authority', width: 160, align: 'left', render: r => <AuthorityCell value={r.issuingAuthority} code={r.code} docName={r.documentName} /> },
        { key: 'no', label: 'Document No', width: 130, render: r => r.documentNumber ? <span className="svw-mono">{r.documentNumber}</span> : <MkDash /> },
        { key: 'issued', label: 'Issuing Date', width: 110, render: r => dateCell(r.issueDate) },
        { key: 'exp', label: 'Expiry', width: 100, render: r => ruleExpiryCell(r.expiry) },
        { key: 'status', label: 'Status', width: 100, render: r => <MkPill tone={r.status === 'Active' ? 'green' : 'grey'} dot>{r.status}</MkPill> },
        { key: 'file', label: 'File', width: 160, render: r => (
          <AttachmentCell fileName={r.fileName} file={r.file} existingPath={r.existingPath} existingUrl={r.existingUrl}
            onClear={props.onClearFile && !props.readOnly ? () => props.onClearFile?.(r.id) : undefined} />
        ) },
        !props.readOnly && { key: 'act', label: 'Actions', width: 90, render: r => (
          <DocRowActions name={r.documentName} hasFile={!!r.fileName} onRemove={props.onRemove ? () => props.onRemove?.(r.id) : undefined} />
        ) },
      ]} />
  );
}

export function TradeLicenseTable(props: {
  rows: TradeLicenseRow[];
  onRemove?: (id: string) => void;
  onAttach?: (id: string, file: File) => void;
  onClearFile?: (id: string) => void;
  readOnly?: boolean;
}) {
  return (
    <KycTable<TradeLicenseRow> rows={props.rows} rowKey={r => r.id}
      empty="No trade licences are required for this supplier's segment."
      columns={[
        srCol(),
        codeCol(r => r.code),
        { key: 'type', label: 'Licence Type', width: 180, align: 'left', render: r => <ClippedName text={r.licenseType} /> },
        { key: 'no', label: 'Licence No', width: 130, render: r => r.licenseNumber ? <span className="svw-mono">{r.licenseNumber}</span> : <MkDash /> },
        { key: 'auth', label: 'Issuing Authority', width: 160, align: 'left', render: r => <AuthorityCell value={r.issuingAuthority} code={r.code} docName={r.licenseType} /> },
        { key: 'issued', label: 'Issuing Date', width: 110, render: r => dateCell(r.issueDate) },
        { key: 'exp', label: 'Expiry', width: 110, render: r => (r.expiryDate
          ? <span className={`svw-exp svw-exp--${expiryTone(r.expiryDate)}`}>{fmtDMY(r.expiryDate)}</span>
          : <span className="svw-exp svw-exp--na">N/A</span>) },
        { key: 'file', label: 'File', width: 160, render: r => (
          <AttachmentCell fileName={r.fileName} file={r.file} existingPath={r.existingPath} existingUrl={r.existingUrl}
            onClear={props.onClearFile && !props.readOnly ? () => props.onClearFile?.(r.id) : undefined} />
        ) },
        !props.readOnly && { key: 'act', label: 'Actions', width: 100, render: r => (
          <DocRowActions name={r.licenseType} hasFile={!!r.fileName}
            onAttach={props.onAttach ? f => props.onAttach?.(r.id, f) : undefined}
            onRemove={props.onRemove && !r.id.startsWith('seed-') ? () => props.onRemove?.(r.id) : undefined} />
        ) },
      ]} />
  );
}

/* Supplier rules for the shared Bank Details panel (BankDetailsPanel, sales/core-masters/customer/PartyGstBankPanels):
   typed text cleaned as on the other KYC popups; the account number keeps digits (domestic) or letters and digits (international). */
const bankAccountCleaner = (intl: boolean) => (raw: string) => {
  const max = intl ? 34 : 18;
  const cleaned = raw.replace(intl ? /[^A-Za-z0-9]/g : /\D/g, '').slice(0, max);
  const error = cleaned === raw.slice(0, max) ? undefined : intl ? 'Only letters and digits are allowed' : 'Only digits are allowed';
  return { cleaned, error };
};
const BANK_CLEAN_COMMON = {
  bankName: (raw: string) => sanitizeKycName(raw, 80),
  branch: (raw: string) => sanitizeKycAlphaNum(raw, 60),
  address: (raw: string) => sanitizeKycAddress(raw, 200),
  code: (raw: string) => ({ cleaned: raw.toUpperCase() }),
};
const BANK_CLEAN = {
  domestic: { ...BANK_CLEAN_COMMON, account: bankAccountCleaner(false) },
  international: { ...BANK_CLEAN_COMMON, account: bankAccountCleaner(true) },
};

/** The Supplier's checks, typed-text cleaning and proof check for the shared Bank Details panel (its `rules`). */
export function supplierBankRules(rows: BankRow[], intl: boolean): Pick<BankEditorOptions, 'validate' | 'cleanInput' | 'checkProof'> {
  const proofLabel = intl ? 'Bank Letter / Account Confirmation' : 'Cancelled Cheque';
  const validate = (k: BankField, d: BankDraft, id: string | null): string | null => {
    switch (k) {
      case 'bankName': return d.bankName.trim() ? null : 'Bank Name is required';
      case 'branch':   return d.branch.trim() ? null : 'Branch is required';
      case 'account': {
        const acc = d.account.trim();
        if (!acc) return 'Account Number is required';
        const invalid = validateAccountNumber(acc, 'Account Number', intl);
        if (invalid) return invalid;
        return rows.some(b => b.id !== id && b.accountNumber.trim() === acc) ? 'This account number is already added for this supplier.' : null;
      }
      case 'code':
        if (!d.code.trim()) return `${intl ? 'SWIFT / BIC' : 'IFSC Code'} is required`;
        return (intl ? validateSwift(d.code) : validateIfsc(d.code)) || null;
      case 'proof': return d.proofName ? null : `${proofLabel} is required`;
      default: return null;
    }
  };
  return { validate, cleanInput: intl ? BANK_CLEAN.international : BANK_CLEAN.domestic, checkProof: checkImgPdf };
}

/* Supplier rules for the shared GST Scrutiny panel: typed text cleaned as on the other KYC popups; the number is checked as on Stage 1. */
export const SUPPLIER_GST_CLEAN = {
  prevNonGst2aInvoice: (raw: string) => sanitizeKycId(raw, 50),
  redFlags: (raw: string) => sanitizeKycAddress(raw, 300),
};
export const checkSupplierGstin = (v: string) => (!v.trim() ? 'GST Number is required' : validateGstin(v) || undefined);

export const VENDOR_KYC_SQL_RE = /(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/gi;

export type SanitizeResult = { cleaned: string; error?: string };

export const stripXssAndSql = (raw: string): { cleaned: string; afterAngles: string; afterSql: string } => {
  const afterAngles = raw.replace(/[<>]/g, '');
  const afterSql = afterAngles.replace(VENDOR_KYC_SQL_RE, '');
  return { cleaned: afterSql, afterAngles, afterSql };
};

export const VENDOR_NAME_INVALID_RE = /[^A-Za-z0-9\s\-.,()&/'%]/g;
export const sanitizeKycName = (raw: string, maxLen = 120): SanitizeResult => {
  const { cleaned: stripped, afterAngles, afterSql } = stripXssAndSql(raw);
  let cleaned = stripped.replace(VENDOR_NAME_INVALID_RE, '');
  if (cleaned.length > maxLen) cleaned = cleaned.slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  let error: string;
  if (afterAngles !== raw)          error = 'HTML characters (< or >) are not allowed';
  else if (afterSql !== afterAngles) error = 'SQL-like patterns are not allowed';
  else                              error = "Use letters, numbers, spaces, and . , - ( ) & / ' % only";
  return { cleaned, error };
};

export const VENDOR_ID_INVALID_RE = /[^A-Za-z0-9\-/]/g;
export const sanitizeKycId = (raw: string, maxLen = 40): SanitizeResult => {
  const { cleaned: stripped, afterAngles, afterSql } = stripXssAndSql(raw);
  let cleaned = stripped.replace(VENDOR_ID_INVALID_RE, '');
  if (cleaned.length > maxLen) cleaned = cleaned.slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  let error: string;
  if (afterAngles !== raw)          error = 'HTML characters (< or >) are not allowed';
  else if (afterSql !== afterAngles) error = 'SQL-like patterns are not allowed';
  else                              error = 'Only letters, digits, hyphens and slashes are allowed';
  return { cleaned, error };
};

export const VENDOR_ALPHA_INVALID_RE = /[^A-Za-z\s.,'-]/g;
export const sanitizeKycAlpha = (raw: string, maxLen = 60): SanitizeResult => {
  const cleaned = raw.replace(VENDOR_ALPHA_INVALID_RE, '').slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  return { cleaned, error: 'Only alphabetic characters are allowed' };
};

export const VENDOR_ALPHANUM_INVALID_RE = /[^A-Za-z0-9\s.,'-]/g;
export const sanitizeKycAlphaNum = (raw: string, maxLen = 60): SanitizeResult => {
  const cleaned = raw.replace(VENDOR_ALPHANUM_INVALID_RE, '').slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  return { cleaned, error: 'Only letters and numbers are allowed' };
};

export const VENDOR_ADDRESS_INVALID_RE = /[^A-Za-z0-9\s\-.,()&/'#%]/g;
export const sanitizeKycAddress = (raw: string, maxLen = 200): SanitizeResult => {
  const { cleaned: stripped, afterAngles, afterSql } = stripXssAndSql(raw);
  let cleaned = stripped.replace(VENDOR_ADDRESS_INVALID_RE, '');
  if (cleaned.length > maxLen) cleaned = cleaned.slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  let error: string;
  if (afterAngles !== raw)          error = 'HTML characters (< or >) are not allowed';
  else if (afterSql !== afterAngles) error = 'SQL-like patterns are not allowed';
  else                              error = "Use letters, numbers, spaces, and . , - ( ) & / ' # % only";
  return { cleaned, error };
};
