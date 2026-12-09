/* Supplier KYC (wizard step 2): the Company Due Diligence, Owner KYC, Trade Licence, Bank and GST
   Scrutiny row types, their tables and Add / Edit popups, and the KYC input sanitizers.
   Moved out of AddVendorModal.tsx as is; the wizard imports them from here. */
import { useRef, useState } from 'react';
import {
  MasterPopupButton, MasterPopupCard, MasterPopupTable, MasterInput, MasterDateField, MasterFile,
  MkSr, MkClip, MkDash, MkPill, MkTag, MkCodeChip, MkActions, MkAction, type MasterColumn,
} from '../../../../components/master-kit';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import { validateGstin, validateIfsc, validateSwift, validateAccountNumber } from '../../../../utils/fieldValidators';
import { Field, MAP_ICO, MAP_ROW_ICO, MapPopupFrame, SelectInput, auto, type Setter } from './supplier-map-kit';
import {
  ClippedName, expiryTone, type FieldErrs, FileChip, fmtDMY, IMG_PDF_ACCEPT, IMG_PDF_EXT_RE, IMG_PDF_MIME_RE,
  KycTable, PopupShell, SectionCard, SVW_ICO, UploadField,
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

/* GST Status: the Figma's four values (the API takes all four). */
export type GstStatus = 'Active' | 'Inactive' | 'Suspended' | 'Cancelled';
export const GST_STATUSES: GstStatus[] = ['Active', 'Inactive', 'Suspended', 'Cancelled'];
export const toGstStatus = (v?: string | null): GstStatus => GST_STATUSES.find(x => x.toLowerCase() === String(v ?? '').trim().toLowerCase()) ?? 'Active';
export const GST_STATUS_TONE: Record<GstStatus, 'green' | 'grey' | 'amber' | 'red'> = { Active: 'green', Inactive: 'grey', Suspended: 'amber', Cancelled: 'red' };

export type GstScrutinyRow = {
  id: string;
  gstNumber: string;
  status: GstStatus;
  scrutinyDate?: string;
  lastFilingDate: string;
  prevNonGst2aInvoice: string;
  redFlags: string;
};

/** Requirement (Figma sfStatusPill): Mandatory / Optional as a two-part switch, the segment's rule lit. */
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

/** Issuing authority cell (Figma sfAuthCell): the first authority, and a "+N" pill that opens the full list. */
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


/** Issuing Authorities popup (Figma sfAuthModal). */
export function AuthorityListPopup(props: { list: string[]; code: string; docName: string; onClose: () => void }) {
  return (
    <MapPopupFrame
      form
      width={640}
      title={`Issuing Authorities · ${props.code}`}
      sub={`${props.docName} — ${props.list.length} authorities can issue this document`}
      icon={SVW_ICO.building}
      onClose={props.onClose}
      footerStart={<span className="apm-sup-foot-note">{MAP_ICO.info}Any one of these authorities can issue the document</span>}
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
        {/* Upload (no file yet) is the filled teal button; Replace is the light one. */}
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

/* Columns the Stage 2 tables share. */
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

/** Remove for a bank / GST row. `lockedTip`: the record the supplier must keep - dimmed, the tip says why. */
export function RowRemove(props: { label: string; locked: boolean; lockedTip: string; onClick: () => void }) {
  return (
    <MkAction soft locked={props.locked} label={props.locked ? props.lockedTip : props.label} icon={MAP_ROW_ICO.bin}
      onClick={() => { if (!props.locked) props.onClick(); }} />
  );
}

/* Bank Details table (Figma sfBankPanel): the proof is a file chip; Edit / Delete when allowed. */
export function BankTable(props: { rows: BankRow[]; international?: boolean; onRemove?: (id: string) => void; onEdit?: (row: BankRow) => void; lockRemove?: boolean }) {
  const hasActions = !!props.onEdit || !!props.onRemove;
  /* Editing a saved supplier (QA #99): it must keep one bank account, so the LAST one cannot be deleted -
     its button stays visible but locked; extra accounts can be deleted. */
  const lastLocked = !!props.lockRemove && props.rows.length <= 1;
  return (
    <KycTable<BankRow> rows={props.rows} rowKey={r => r.id}
      empty="No bank records added yet."
      columns={[
        srCol(),
        { key: 'bank', label: 'Bank Name', width: 180, align: 'left', render: r => <ClippedName text={r.bankName} /> },
        { key: 'branch', label: 'Branch', width: 130, render: r => textCell(r.branchName, 18) },
        { key: 'acct', label: props.international ? 'Account No / IBAN' : 'Account No', width: 160, render: r => <span className="svw-mono">{r.accountNumber}</span> },
        codeCol(r => r.ifsc, props.international ? 'SWIFT / BIC' : 'IFSC Code'),
        { key: 'addr', label: 'Branch Address', width: 190, render: r => textCell(r.branchAddress, 24) },
        { key: 'proof', label: 'Proof', width: 220, render: r => (
          <FileChip name={r.chequeFileName} href={r.existingUrl || (r.existingPath ? resolveFileUrl(r.existingPath) : '')} />
        ) },
        hasActions && { key: 'act', label: 'Action', width: 100, render: r => (
          <MkActions>
            {props.onEdit && <MkAction label="Edit" icon={MAP_ROW_ICO.edit} onClick={() => props.onEdit?.(r)} />}
            {props.onRemove && (
              <RowRemove label="Remove" locked={lastLocked}
                lockedTip="A supplier needs at least one bank account - add another one before removing this"
                onClick={() => props.onRemove?.(r.id)} />
            )}
          </MkActions>
        ) },
      ]} />
  );
}

/* GST Scrutiny table (Figma sfGstPanel). */
export function GstScrutinyTable(props: { rows: GstScrutinyRow[]; onRemove?: (id: string) => void; lockLast?: boolean }) {
  /* Editing a GST-applicable supplier: it keeps one GST record, so the last one cannot be removed. */
  const lastLocked = !!props.lockLast && props.rows.length <= 1;
  return (
    <KycTable<GstScrutinyRow> rows={props.rows} rowKey={r => r.id}
      empty={'No GST scrutiny records. Click "Add GST Scrutiny" to begin.'}
      columns={[
        srCol(),
        { key: 'date', label: 'Scrutiny Date', width: 110, render: r => dateCell(r.scrutinyDate) },
        codeCol(r => r.gstNumber, 'GST Number'),
        { key: 'status', label: 'GST Status', width: 110, render: r => <MkPill tone={GST_STATUS_TONE[r.status]} dot>{r.status}</MkPill> },
        { key: 'filing', label: 'Last Filing', width: 110, render: r => dateCell(r.lastFilingDate) },
        { key: 'inv', label: 'Invoice Ref', width: 150, render: r => textCell(r.prevNonGst2aInvoice) },
        { key: 'flags', label: 'Red Flags', width: 190, render: r => textCell(r.redFlags, 24) },
        !!props.onRemove && { key: 'act', label: 'Action', width: 100, render: r => (
          <MkActions>
            {props.onRemove && <RowRemove label="Remove" locked={lastLocked}
              lockedTip="A GST-registered supplier needs at least one GST scrutiny record - add another one before removing this"
              onClick={() => props.onRemove?.(r.id)} />}
          </MkActions>
        ) },
      ]} />
  );
}

export type DdAddPopupDraft = { documentName: string; issuingAuthority: string; expiry: string; mandatory: boolean; file: File | null; fileName: string; existingPath?: string };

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

export const VENDOR_DESIGNATION_INVALID_RE = /[^A-Za-z\s.,'/-]/g;
export const sanitizeKycDesignation = (raw: string, maxLen = 60): SanitizeResult => {
  const cleaned = raw.replace(VENDOR_DESIGNATION_INVALID_RE, '').slice(0, maxLen);
  if (cleaned === raw) return { cleaned };
  return { cleaned, error: 'Only letters, spaces, and . , - / are allowed' };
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

export const VENDOR_EXPIRY_INVALID_RE = /[^0-9NA/]/gi;
export const sanitizeKycExpiry = (raw: string): SanitizeResult => {
  let cleaned = raw.replace(VENDOR_EXPIRY_INVALID_RE, '');
  if (cleaned.length > 7) cleaned = cleaned.slice(0, 7);
  if (cleaned === raw) return { cleaned };
  return { cleaned, error: 'Enter MM/YYYY (e.g. 12/2026) or N/A' };
};

export const sanitizeDdDocName = (raw: string) => sanitizeKycName(raw, 120);
export const DD_DOC_NAME_MAX = 120;

export function DdAddPopup(props: {
  nextCodePreview: string;
  draft: DdAddPopupDraft;
  setDraft: Setter<DdAddPopupDraft>;
  onClose: () => void;
  onSave: () => void;
}) {
  const { draft, setDraft, onClose, onSave, nextCodePreview } = props;
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ documentName?: string; issuingAuthority?: string; expiry?: string }>({});
  const handleDocNameChange = (raw: string) => {
    const { cleaned, error } = sanitizeDdDocName(raw);
    setDraft({ ...draft, documentName: cleaned });
    setErrors(prev => ({ ...prev, documentName: error }));
  };
  const handleAuthorityChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 120);
    setDraft({ ...draft, issuingAuthority: cleaned });
    setErrors(prev => ({ ...prev, issuingAuthority: error }));
  };
  const handleExpiryChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycExpiry(raw);
    setDraft({ ...draft, expiry: cleaned });
    setErrors(prev => ({ ...prev, expiry: error }));
  };
  return (
    <PopupShell title="Add Due Diligence Document" icon="ri-file-text-line" saveLabel="Save Document" onClose={onClose} onSave={onSave}>
      <div className="avm-grid-2">
        <Field label="Auto Code">
          <MasterInput readOnlyLook className="svw-code-input" value={nextCodePreview} />
        </Field>
        <Field label="DD Document Name" required error={errors.documentName}>
          <MasterInput
            placeholder="e.g. Memorandum of Association"
            value={draft.documentName}
            maxLength={DD_DOC_NAME_MAX}
            onChange={e => handleDocNameChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-2">
        <Field label="Issuing Authority" required error={errors.issuingAuthority}>
          <MasterInput
            placeholder="e.g. Registrar of Companies (ROC)"
            value={draft.issuingAuthority}
            maxLength={120}
            onChange={e => handleAuthorityChange(e.target.value)}
          />
        </Field>
        <Field label="Expiry" error={errors.expiry}>
          <MasterInput
            placeholder="MM/YYYY or N/A"
            value={draft.expiry}
            maxLength={7}
            onChange={e => handleExpiryChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-2">
        <Field label="Status">
          <SelectInput value={draft.mandatory ? 'Mandatory' : 'Optional'} onChange={v => set('mandatory', v === 'Mandatory')} options={['Mandatory', 'Optional']} />
        </Field>
        <Field label="Upload Document">
          <MasterFile
            file={draft.file}
            existingPath={draft.existingPath}
            onPick={f => setDraft({ ...draft, file: f, fileName: f?.name ?? '', existingPath: f ? undefined : draft.existingPath })}
            placeholder="Upload DD document (JPG / PNG / PDF, max 2 MB)"
            imagesPdfOnly
          />
        </Field>
      </div>
    </PopupShell>
  );
}

export type OwnerKycAddPopupDraft = { documentName: string; issuingAuthority: string; documentNumber: string; issueDate: string; expiry: string; status: 'Active' | 'Inactive'; file: File | null; fileName: string; existingPath?: string };
export function OwnerKycAddPopup(props: {
  nextCodePreview: string;
  draft: OwnerKycAddPopupDraft;
  setDraft: Setter<OwnerKycAddPopupDraft>;
  onClose: () => void;
  onSave: () => void;
}) {
  const { draft, setDraft, onClose, onSave, nextCodePreview } = props;
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ documentName?: string; issuingAuthority?: string; documentNumber?: string; expiry?: string }>({});
  const handleDocNameChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 120);
    setDraft({ ...draft, documentName: cleaned });
    setErrors(prev => ({ ...prev, documentName: error }));
  };
  const handleAuthorityChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 120);
    setDraft({ ...draft, issuingAuthority: cleaned });
    setErrors(prev => ({ ...prev, issuingAuthority: error }));
  };
  const handleDocNumberChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycId(raw, 40);
    setDraft({ ...draft, documentNumber: cleaned });
    setErrors(prev => ({ ...prev, documentNumber: error }));
  };
  const handleExpiryChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycExpiry(raw);
    setDraft({ ...draft, expiry: cleaned });
    setErrors(prev => ({ ...prev, expiry: error }));
  };
  return (
    <PopupShell title="Add Owner KYC Document" icon="ri-user-add-line" saveLabel="Save Document" subtitle="Upload an identity, address, or compliance document for the owner" onClose={onClose} onSave={onSave}>
      <div className="avm-grid-2">
        <Field label="Auto Code">
          <MasterInput readOnlyLook className="svw-code-input" value={nextCodePreview} />
        </Field>
        <Field label="KYC Document Name" required error={errors.documentName}>
          <MasterInput
            placeholder="e.g. PAN Card, Aadhaar Card, Passport"
            value={draft.documentName}
            maxLength={120}
            onChange={e => handleDocNameChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-2">
        <Field label="Issuing Authority" required error={errors.issuingAuthority}>
          <MasterInput
            placeholder="e.g. Income Tax Department"
            value={draft.issuingAuthority}
            maxLength={120}
            onChange={e => handleAuthorityChange(e.target.value)}
          />
        </Field>
        <Field label="Document Number" error={errors.documentNumber}>
          <MasterInput
            placeholder="e.g. AABCT1234F"
            value={draft.documentNumber}
            maxLength={40}
            onChange={e => handleDocNumberChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-3">
        <Field label="Issue Date">
          <MasterDateField
            value={draft.issueDate}
            onChange={(v) => set('issueDate', v)}
            placeholder="dd/mm/yyyy"
            maxDate={new Date().toISOString().slice(0, 10)}
          />
        </Field>
        <Field label="Expiry" error={errors.expiry}>
          <MasterInput
            placeholder="MM/YYYY or N/A"
            value={draft.expiry}
            maxLength={7}
            onChange={e => handleExpiryChange(e.target.value)}
          />
        </Field>
        <Field label="Status">
          <SelectInput value={draft.status} onChange={v => set('status', v as 'Active' | 'Inactive')} options={['Active', 'Inactive']} />
        </Field>
      </div>
      <Field label="Upload Document" required>
        <MasterFile
          file={draft.file}
          existingPath={draft.existingPath}
          onPick={f => setDraft({ ...draft, file: f, fileName: f?.name ?? '', existingPath: f ? undefined : draft.existingPath })}
          placeholder="Upload KYC document (JPG / PNG / PDF, max 2 MB)"
          imagesPdfOnly
        />
      </Field>
    </PopupShell>
  );
}

export type TradeLicenseAddPopupDraft = { licenseType: string; licenseNumber: string; issuingAuthority: string; issueDate: string; expiryDate: string; file: File | null; fileName: string; existingPath?: string };
export function TradeLicenseAddPopup(props: {
  draft: TradeLicenseAddPopupDraft;
  setDraft: Setter<TradeLicenseAddPopupDraft>;
  typeOpts: Array<{ value: string; label: string }>;
  onClose: () => void;
  onSave: () => void;
}) {
  const { draft, setDraft, onClose, onSave, typeOpts } = props;
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ licenseNumber?: string; issuingAuthority?: string }>({});
  const handleLicenseNumberChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycId(raw, 40);
    setDraft({ ...draft, licenseNumber: cleaned });
    setErrors(prev => ({ ...prev, licenseNumber: error }));
  };
  const handleAuthorityChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 120);
    setDraft({ ...draft, issuingAuthority: cleaned });
    setErrors(prev => ({ ...prev, issuingAuthority: error }));
  };
  return (
    <PopupShell title="Add Trade License" icon="ri-file-list-3-line" saveLabel="Save Licence" subtitle="Register a regulatory license, certification, or trade authorization" onClose={onClose} onSave={onSave}>
      <div className="avm-grid-2">
        <Field label="License Type" required>
          {typeOpts.length > 0
            ? <SelectInput value={draft.licenseType} onChange={v => set('licenseType', v)} placeholder="Select License Type" options={typeOpts} />
            : <MasterInput placeholder="e.g. FSSAI License" value={draft.licenseType} onChange={e => set('licenseType', e.target.value)} />}
        </Field>
        <Field label="License Number" required error={errors.licenseNumber}>
          <MasterInput
            placeholder="e.g. 10019011000123"
            value={draft.licenseNumber}
            maxLength={40}
            onChange={e => handleLicenseNumberChange(e.target.value)}
          />
        </Field>
      </div>
      <div className="avm-grid-3">
        <Field label="Issuing Authority" required error={errors.issuingAuthority}>
          <MasterInput
            placeholder="e.g. FSSAI, Govt. of India"
            value={draft.issuingAuthority}
            maxLength={120}
            onChange={e => handleAuthorityChange(e.target.value)}
          />
        </Field>
        <Field label="Issue Date" required>
          <MasterDateField
            value={draft.issueDate}
            onChange={(v) => set('issueDate', v)}
            placeholder="dd/mm/yyyy"
            maxDate={new Date().toISOString().slice(0, 10)}
          />
        </Field>
        <Field label="Expiry Date" required>
          <MasterDateField
            value={draft.expiryDate}
            onChange={(v) => set('expiryDate', v)}
            placeholder="dd/mm/yyyy"
            minDate={new Date().toISOString().slice(0, 10)}
          />
        </Field>
      </div>
      <Field label="License Document" required>
        <MasterFile
          file={draft.file}
          existingPath={draft.existingPath}
          onPick={f => setDraft({ ...draft, file: f, fileName: f?.name ?? '', existingPath: f ? undefined : draft.existingPath })}
          placeholder="Upload License document (JPG / PNG / PDF, max 2 MB)"
          imagesPdfOnly
        />
      </Field>
    </PopupShell>
  );
}

export type BankAddPopupDraft = { bankName: string; branchName: string; accountNumber: string; ifsc: string; branchAddress: string; chequeFile: File | null; chequeFileName: string; existingPath?: string; existingUrl?: string };
export function BankAddPopup(props: {
  draft: BankAddPopupDraft;
  setDraft: Setter<BankAddPopupDraft>;
  onClose: () => void;
  /** Resolves with the server's field errors when it refused the save. */
  onSave: () => void | Promise<void | FieldErrs>;
  existingAccounts: string[];
  international?: boolean;
  isEdit?: boolean;
  supplierName?: string;
}) {
  const { draft, setDraft, onClose, onSave, existingAccounts, isEdit } = props;
  const intl = !!props.international;
  const proofLabel = intl ? 'Bank Letter / Account Confirmation' : 'Cancelled Cheque';
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ bankName?: string; branchName?: string; branchAddress?: string; accountNumber?: string; ifsc?: string; cheque?: string }>({});
  const handleSave = async () => {
    const e: typeof errors = {};
    if (!draft.bankName.trim())      e.bankName = 'Bank Name is required';
    if (!draft.branchName.trim())    e.branchName = 'Branch is required';
    if (!draft.accountNumber.trim()) e.accountNumber = 'Account Number is required';
    else { const accErr = validateAccountNumber(draft.accountNumber, 'Account Number', !!props.international); if (accErr) e.accountNumber = accErr; }
    const routingLabel = props.international ? 'SWIFT / BIC' : 'IFSC Code';
    if (!draft.ifsc.trim()) e.ifsc = `${routingLabel} is required`;
    else {
      const err = props.international ? validateSwift(draft.ifsc) : validateIfsc(draft.ifsc);
      if (err) e.ifsc = err;
    }
    if (!draft.chequeFile && !draft.existingPath) e.cheque = `${proofLabel} is required`;
    if (!e.accountNumber && existingAccounts.includes(draft.accountNumber.trim())) {
      e.accountNumber = 'This account number is already added for this supplier.';
    }
    if (Object.keys(e).length) { setErrors(prev => ({ ...prev, ...e })); return; }
    const serverErrs = await onSave();
    if (serverErrs && Object.keys(serverErrs).length) setErrors(prev => ({ ...prev, ...serverErrs }));
  };
  const handleBankNameChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycName(raw, 80);
    setDraft({ ...draft, bankName: cleaned });
    setErrors(prev => ({ ...prev, bankName: error }));
  };
  const handleBranchChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycAlphaNum(raw, 60);
    setDraft({ ...draft, branchName: cleaned });
    setErrors(prev => ({ ...prev, branchName: error }));
  };
  const handleBranchAddressChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycAddress(raw, 200);
    setDraft({ ...draft, branchAddress: cleaned });
    setErrors(prev => ({ ...prev, branchAddress: error }));
  };
  const acctMax = props.international ? 34 : 18;
  const handleAccountNumberChange = (raw: string) => {
    const cleaned = raw.replace(props.international ? /[^A-Za-z0-9]/g : /\D/g, '').slice(0, acctMax);
    setDraft({ ...draft, accountNumber: cleaned });
    setErrors(prev => ({
      ...prev,
      accountNumber: cleaned !== raw.slice(0, acctMax)
        ? (props.international ? 'Only letters and digits are allowed' : 'Only digits are allowed')
        : undefined,
    }));
  };
  const handleAccountNumberBlur = () => {
    const err = validateAccountNumber(draft.accountNumber, 'Account Number', !!props.international);
    if (err) setErrors(prev => ({ ...prev, accountNumber: err }));
  };
  /* Figma sfOpenBank: Bank Account Details, then Branch Address & Proof. */
  return (
    <PopupShell
      title={isEdit ? 'Edit Bank Details' : 'Add Bank Details'}
      icon={SVW_ICO.bank}
      subtitle={<>Bank account for payments to {props.supplierName ? <b>{props.supplierName}</b> : 'this supplier'} · {intl ? 'international (SWIFT)' : 'domestic (IFSC)'}</>}
      saveLabel="Save Bank Details"
      onClose={onClose}
      onSave={handleSave}
    >
      <SectionCard icon={SVW_ICO.bankSm} title="Bank Account Details"
        subtitle={intl ? 'Bank, branch, account number / IBAN and SWIFT / BIC' : 'Bank, branch, account number and IFSC'}>
        <div className="avm-grid-4">
          <Field label="Bank Name" required error={errors.bankName}>
            <MasterInput placeholder="Enter bank name" value={draft.bankName} maxLength={80} onChange={e => handleBankNameChange(e.target.value)} />
          </Field>
          <Field label="Branch" required error={errors.branchName}>
            <MasterInput placeholder="Enter branch" value={draft.branchName} maxLength={60} onChange={e => handleBranchChange(e.target.value)} />
          </Field>
          <Field label={intl ? 'Account No / IBAN' : 'Account Number'} required error={errors.accountNumber}>
            <MasterInput
              placeholder={intl ? 'e.g. AE07 0331 2345 6789 0123 456' : 'Enter account number'}
              inputMode={intl ? 'text' : 'numeric'}
              value={draft.accountNumber}
              onChange={e => handleAccountNumberChange(e.target.value)}
              onBlur={handleAccountNumberBlur}
            />
          </Field>
          <Field label={intl ? 'SWIFT / BIC Code' : 'IFSC Code'} required error={errors.ifsc}>
            <MasterInput
              placeholder={intl ? 'e.g. EBILAEAD' : 'e.g. HDFC0001234'}
              maxLength={11}
              value={draft.ifsc}
              onChange={e => { set('ifsc', e.target.value.toUpperCase()); setErrors(p => ({ ...p, ifsc: undefined })); }}
            />
          </Field>
        </div>
      </SectionCard>
      <SectionCard icon={SVW_ICO.pin} title="Branch Address & Proof"
        subtitle={intl ? 'Branch address and a bank letter / account confirmation as proof' : 'Branch address and a cancelled cheque as proof of account'}>
        <div className="avm-grid-2">
          <Field label="Branch Address" hint="Optional" error={errors.branchAddress}>
            <MasterInput placeholder="Enter branch address" value={draft.branchAddress} maxLength={200} onChange={e => handleBranchAddressChange(e.target.value)} />
          </Field>
          <Field label={proofLabel} required error={errors.cheque}>
            <UploadField
              file={draft.chequeFile}
              existingPath={draft.chequeFile ? undefined : draft.existingPath}
              existingUrl={draft.chequeFile ? undefined : draft.existingUrl}
              existingName={draft.chequeFile ? undefined : (draft.chequeFileName || undefined)}
              onPick={f => { setDraft({ ...draft, chequeFile: f, chequeFileName: f?.name ?? '', existingPath: undefined, existingUrl: undefined }); setErrors(p => ({ ...p, cheque: undefined })); }}
              prompt={intl ? 'Upload bank letter' : 'Upload cancelled cheque'}
              camera={{ title: `Take a photo of the ${intl ? 'bank letter' : 'cancelled cheque'}`, subject: intl ? 'bank letter' : 'cancelled cheque', namePrefix: intl ? 'bank-letter' : 'cancelled-cheque' }}
            />
          </Field>
        </div>
      </SectionCard>
    </PopupShell>
  );
}

export type GstScrutinyAddPopupDraft = { gstNumber: string; status: GstStatus; lastFilingDate: string; prevNonGst2aInvoice: string; redFlags: string };
export function GstScrutinyAddPopup(props: {
  draft: GstScrutinyAddPopupDraft;
  setDraft: Setter<GstScrutinyAddPopupDraft>;
  onClose: () => void;
  /** Resolves with the server's field errors when it refused the save. */
  onSave: () => void | Promise<void | FieldErrs>;
  supplierName?: string;
}) {
  const { draft, setDraft, onClose, onSave } = props;
  const set = <K extends keyof typeof draft>(k: K, v: typeof draft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ gstNumber?: string; prevNonGst2aInvoice?: string; redFlags?: string; lastFilingDate?: string }>({});
  const handlePrevInvoiceChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycId(raw, 50);
    set('prevNonGst2aInvoice', cleaned);
    setErrors(prev => ({ ...prev, prevNonGst2aInvoice: error }));
  };
  const handleRedFlagsChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycAddress(raw, 300);
    set('redFlags', cleaned);
    setErrors(prev => ({ ...prev, redFlags: error }));
  };
  const handleSave = async () => {
    const e: typeof errors = {};
    if (!draft.gstNumber.trim()) {
      e.gstNumber = 'GST Number is required';
    } else {
      const gstErr = validateGstin(draft.gstNumber);
      if (gstErr) e.gstNumber = gstErr;
    }
    if (!draft.lastFilingDate)    e.lastFilingDate = 'GST Last Filing Date is required';
    if (Object.keys(e).length) { setErrors(prev => ({ ...prev, ...e })); return; }
    const serverErrs = await onSave();
    if (serverErrs && Object.keys(serverErrs).length) setErrors(prev => ({ ...prev, ...serverErrs }));
  };
  /* Figma sfOpenGst: GST Scrutiny Details, then Remarks & Red Flags. The GSTIN comes from Stage 1. */
  return (
    <PopupShell
      title="Add GST Scrutiny"
      icon={SVW_ICO.docSearch}
      subtitle={<>Record the GST check for {props.supplierName ? <b>{props.supplierName}</b> : 'this supplier'}</>}
      saveLabel="Save GST Scrutiny"
      onClose={onClose}
      onSave={handleSave}
    >
      <SectionCard icon={SVW_ICO.docSearchSm} title="GST Scrutiny Details" subtitle="GSTIN, current status and the last return filing date">
        <div className="avm-grid-3">
          <Field label="GST Number" required error={errors.gstNumber}>
            {auto(draft.gstNumber, '—', "Comes from the supplier's GST Number on Stage 1 — change it there")}
          </Field>
          <Field label="GST Status" required>
            <SelectInput value={draft.status} onChange={v => set('status', toGstStatus(v))} placeholder="Select GST status" options={GST_STATUSES} />
          </Field>
          <Field label="GST Last Filing Date" required error={errors.lastFilingDate}>
            <MasterDateField
              value={draft.lastFilingDate}
              onChange={(v) => { set('lastFilingDate', v); setErrors(p => ({ ...p, lastFilingDate: undefined })); }}
              placeholder="dd/mm/yyyy"
              maxDate={new Date().toISOString().slice(0, 10)}
            />
          </Field>
        </div>
      </SectionCard>
      <SectionCard icon={SVW_ICO.flag} title="Remarks & Red Flags" subtitle="Invoice mismatches and anything that needs attention">
        <div className="avm-grid-2">
          <Field label="Previous Non-GST 2A Reflected Invoice" hint="Optional" error={errors.prevNonGst2aInvoice}>
            <MasterInput placeholder="Enter invoice reference" value={draft.prevNonGst2aInvoice} maxLength={50} onChange={e => handlePrevInvoiceChange(e.target.value)} />
          </Field>
          <Field label="Red Flags" hint="Optional" error={errors.redFlags}>
            <MasterInput placeholder="Enter red flags" value={draft.redFlags} maxLength={300} onChange={e => handleRedFlagsChange(e.target.value)} />
          </Field>
        </div>
      </SectionCard>
    </PopupShell>
  );
}
