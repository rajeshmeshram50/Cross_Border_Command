/* Supplier segment document upload popup (also used by the Customer form and the Vault) and file checks.
   The segment document table itself is the shared one in sales/core-masters/customer/PartyStage2Kyc. */
import { useState, type ReactNode } from 'react';
import { MasterDateField, MasterField, MasterIcon } from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import { FORM_NOTE, auto } from './supplier-map-kit';
import { FILE_DENY_EXT_RE, FILE_MAX_BYTES, PopupShell, SectionCard, SVW_ICO, UploadField } from './supplier-wizard-ui';
import { authorityList } from './SupplierKycTables';
import './add-vendor-modal.css';
import './supplier-wizard.css';

export const todayIso = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
export const FILE_TYPE_LABEL = 'JPG / PNG / PDF / DOC / DOCX';
export const FILE_ALLOWED_EXT_RE   = /\.(jpe?g|png|pdf|docx?)$/i;
export const FILE_ALLOWED_MIME_RE  = /^(image\/(jpeg|png)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document))$/i;

export function validateVendorUpload(file: File): { title: string; body: string } | null {
  if (FILE_DENY_EXT_RE.test(file.name)) {
    return { title: 'Unsafe file type blocked', body: `${file.name} — executable / script files are not allowed` };
  }
  const mimeOk = file.type && FILE_ALLOWED_MIME_RE.test(file.type);
  const extOk  = FILE_ALLOWED_EXT_RE.test(file.name);
  if (!mimeOk && !extOk) {
    return { title: 'Unsupported file', body: `Only ${FILE_TYPE_LABEL} files are allowed` };
  }
  if (file.size > FILE_MAX_BYTES) {
    return { title: 'File too large', body: `${file.name} exceeds the 2 MB limit` };
  }
  return null;
}

export type SegRefRow = { code: string; name: string; authority?: string | null; authority_list?: string[] | null; expiry?: string | null; requirement: 'M' | 'O' };

export function SegmentRefUploadPopup(props: {
  title: string;
  subtitle?: ReactNode;
  row: SegRefRow;
  existing?: { file: File | null; url: string; name: string; expiry?: string; issue?: string };
  zIndex?: number;
  onClose: () => void;
  onSubmit: (file: File, expiryDate?: string, issueDate?: string) => void | Promise<void>;
  /** Saves only the dates when no new file is picked: the stored file stays on the server. Without
   *  it the stored file is downloaded and sent back, which fails when the browser cannot read it. */
  onKeepFile?: (expiryDate?: string, issueDate?: string) => void | Promise<void>;
}) {
  const { title, subtitle, row, existing, onClose, onSubmit, onKeepFile } = props;
  const calZ = props.zIndex == null ? undefined : props.zIndex + 1;
  const calCls = props.zIndex == null ? undefined : 'cev-reup-cal';
  const toast = useToast();
  const [file, setFile] = useState<File | null>(existing?.file ?? null);
  const [hasExpiry, setHasExpiry] = useState<boolean>(!!existing?.expiry);
  const [expiryDate, setExpiryDate] = useState<string>(existing?.expiry ?? '');
  const [issueDate, setIssueDate] = useState<string>(existing?.issue ?? '');
  const [errors, setErrors] = useState<{ file?: string; expiry?: string }>({});
  const catLabel = title.replace(/ (DOCUMENT )?NAME$/i, '').replace(/\bDD\b/i, 'Due Diligence');
  const save = async () => {
    const errs = {
      file: !file && !existing?.url ? 'Attachment is required' : undefined,
      expiry: hasExpiry && !expiryDate ? 'Expiry date is required' : undefined,
    };
    setErrors(errs);
    if (errs.expiry) { toast.error('Expiry date required', 'Pick the expiry date, or switch Expiry to No.'); return; }
    if (issueDate && hasExpiry && expiryDate && expiryDate < issueDate) {
      toast.error('Dates out of order', 'The expiry date cannot be earlier than the issue date.');
      return;
    }
    let toSubmit = file;
    if (!toSubmit && existing?.url && onKeepFile) {
      await onKeepFile(hasExpiry ? expiryDate : undefined, issueDate || undefined);
      return;
    }
    if (!toSubmit) {
      if (!existing?.url) { toast.error('File required', 'Choose a document to upload.'); return; }
      try {
        const res = await fetch(existing.url);
        if (!res.ok) throw new Error('fetch failed');
        const blob = await res.blob();
        toSubmit = new File([blob], existing.name || 'document', { type: blob.type || 'application/octet-stream' });
      } catch {
        toast.error('Could not keep the current file', 'Please pick the document again to re-upload.');
        return;
      }
    }
    await onSubmit(toSubmit, hasExpiry ? expiryDate : undefined, issueDate || undefined);
  };
  const today = todayIso();
  const authorities = authorityList(row.authority_list?.length ? row.authority_list : row.authority).join(', ') || '—';
  return (
    <PopupShell
      title={`${existing ? 'Re-upload' : 'Upload'} ${catLabel} Document`}
      icon={MasterIcon.upload(22)}
      subtitle={subtitle ?? row.name}
      saveLabel={existing ? 'Update Document' : 'Save Document'}
      footNote={FORM_NOTE.auto}
      className="svw-upl-pop"
      zIndex={props.zIndex}
      onClose={onClose}
      onSave={save}
    >
      <SectionCard stacked icon={MasterIcon.file(14, 2.2)} title="Document Details" subtitle="Document code, document name and issuing authority are fetched from the checklist">
        <div className="avm-grid-3">
          <MasterField label="Document Code">{auto(row.code, '—')}</MasterField>
          <MasterField label="Document Name">{auto(row.name, '—', row.name)}</MasterField>
          <MasterField label="Issuing Authority">{auto(authorities.length > 20 ? `${authorities.slice(0, 20).trimEnd()}…` : authorities, '—', authorities)}</MasterField>
        </div>
      </SectionCard>
      <SectionCard stacked icon={SVW_ICO.cal} title="Validity & Attachment" subtitle="Issue date is optional — add an expiry date if the document expires">
        <div className="avm-grid-3">
          <MasterField label="Issue Date" hint="Optional">
            <MasterDateField value={issueDate} onChange={setIssueDate} placeholder="dd/mm/yyyy" maxDate={today} popupClassName={calCls} />
          </MasterField>
          <MasterField label="Expiry" hint="Has an expiry date?">
            <button type="button" role="switch" aria-checked={hasExpiry} className={`avm-wa-switch${hasExpiry ? ' is-on' : ''}`}
              onClick={() => { setHasExpiry(!hasExpiry); if (hasExpiry) { setExpiryDate(''); setErrors(p => ({ ...p, expiry: undefined })); } }}>
              <span className="avm-wa-switch__track"><span className="avm-wa-switch__knob" /></span>
              <span className="avm-wa-switch__lbl">{hasExpiry ? 'Yes — document expires' : 'No expiry date'}</span>
            </button>
          </MasterField>
          {hasExpiry && (
            <MasterField label="Expiry Date" required error={errors.expiry}>
              <MasterDateField value={expiryDate} onChange={v => { setExpiryDate(v); setErrors(p => ({ ...p, expiry: undefined })); }} placeholder="dd/mm/yyyy" minDate={issueDate && issueDate > today ? issueDate : today} popupClassName={calCls} />
            </MasterField>
          )}
        </div>
        <MasterField label="Attachment" required error={errors.file}>
          <UploadField
            file={file}
            existingName={existing && !existing.file ? existing.name : undefined}
            onPick={f => { setFile(f); setErrors(p => ({ ...p, file: undefined })); }}
            prompt="Click to upload document"
            camera={{ title: `Take a photo of the ${row.name}`, subject: row.name, namePrefix: row.code.toLowerCase() || 'document' }}
            menuZ={calZ}
          />
        </MasterField>
      </SectionCard>
    </PopupShell>
  );
}
