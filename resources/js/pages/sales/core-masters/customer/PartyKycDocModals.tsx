/* Stage 2 add / edit popups: Company DD / Trade Licence document, owner KYC, and new document type. */
import { useEffect, useRef, useState } from 'react';
import api from '../../../../api';
import Tooltip from '../../../../components/ui/Tooltip';
import { useToast } from '../../../../contexts/ToastContext';
import { MasterDatePicker } from '../../../master/masterFormKit';
import { MasterSelectField, MkSpin } from '../../../../components/master-kit';
import { type KycSubTab, type MasterLists, type MasterOpt, type FileKind, usePartyWords, optsWith, validateUpload, MAX_UPLOAD_MB, apiErrorOf, type KycDocRowApi, type KycOwnerRowApi } from './partyFormKit';
import { bustCustomerMasterBundle } from './customerBundleCache';

function Field({ label, tag, required, children, error, fieldKey }: { label: string; tag?: React.ReactNode; required?: boolean; children: React.ReactNode; error?: string; fieldKey?: string }) {
  return (
    <div className={`acm-field avm-field avm-master-select${error ? ' has-error' : ''}`} data-field={fieldKey}>
      <span className="avm-field-label">{label}{tag}{required && <span className="avm-req">*</span>}</span>
      {children}
      {error && <span className="avm-field-error" title={error}><i className="ri-error-warning-line" /> {error}</span>}
    </div>
  );
}

function KycFileSlot({
  label, required, kind = 'doc', accept, value, existingUrl, existingName,
  removeExisting, error, fieldKey,
  onPick, onRemoveExisting, onRestoreExisting,
}: {
  label: string;
  required?: boolean;
  kind?: FileKind;
  accept: string;
  value: File | null;
  existingUrl?: string | null;
  existingName?: string | null;
  removeExisting: boolean;
  error?: string;
  fieldKey?: string;
  onPick: (file: File | null) => void;
  onRemoveExisting: () => void;
  onRestoreExisting: () => void;
}) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!value) { setBlobUrl(null); return; }
    const url = URL.createObjectURL(value);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);

  const hasNew      = !!value;
  const showExisting = !hasNew && !!existingUrl && !removeExisting;
  const showRemoved  = !hasNew && removeExisting && !!existingUrl;
  const hintText     = kind === 'photo'
    ? `JPG, JPEG, PNG — max ${MAX_UPLOAD_MB} MB`
    : `PDF, DOC, DOCX, JPG, PNG — max ${MAX_UPLOAD_MB} MB`;

  const handlePick = (f: File | null) => {
    if (!f) { onPick(null); return; }
    const err = validateUpload(f, kind);
    if (err) {
      toast.error('File rejected', err);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    onPick(f);
  };

  const previewUrl = hasNew ? blobUrl : (showExisting ? existingUrl : null);
  const previewName = hasNew ? value!.name : existingName || 'attachment';
  const openPreview = () => {
    if (!previewUrl) return;
    let url = previewUrl;
    if (!hasNew) {
      const sep = url.includes('?') ? '&' : '?';
      url = `${url}${sep}t=${Date.now()}`;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className={`acm-field avm-field avm-master-select${error ? ' has-error' : ''}`} data-field={fieldKey}>
      <span className="avm-field-label">{label}{required && <span className="avm-req">*</span>}</span>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        hidden
        onChange={e => handlePick(e.target.files?.[0] ?? null)}
      />
      {hasNew || showExisting ? (
        <div className={`acm-fileslot-chip ${hasNew ? 'is-new' : 'is-existing'}`}>
          <div className="acm-fileslot-icon">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          </div>
          <span className="acm-fileslot-name" title={previewName}>{previewName}</span>
          <div className="acm-fileslot-actions">
            <Tooltip label="Preview">
              <button
                type="button"
                className="acm-fileslot-btn acm-fileslot-btn-view"
                aria-label="Preview"
                disabled={!previewUrl}
                onClick={openPreview}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              </button>
            </Tooltip>
            <Tooltip label="Replace">
              <button
                type="button"
                className="acm-fileslot-btn"
                aria-label="Replace"
                onClick={() => inputRef.current?.click()}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              </button>
            </Tooltip>
            <Tooltip label="Remove">
              <button
                type="button"
                className="acm-fileslot-btn acm-fileslot-btn-del"
                aria-label="Remove"
                onClick={() => {
                  if (hasNew) {
                    onPick(null);
                    if (inputRef.current) inputRef.current.value = '';
                  } else {
                    onRemoveExisting();
                  }
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
              </button>
            </Tooltip>
          </div>
        </div>
      ) : showRemoved ? (
        <div className="acm-fileslot-removed">
          <span className="acm-fileslot-removed-text">Attachment will be removed on save</span>
          <div className="acm-fileslot-actions">
            <Tooltip label="Undo">
              <button
                type="button"
                className="acm-fileslot-btn"
                aria-label="Undo"
                onClick={onRestoreExisting}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-4.5"/></svg>
              </button>
            </Tooltip>
            <Tooltip label="Pick a different file">
              <button
                type="button"
                className="acm-fileslot-btn"
                aria-label="Replace"
                onClick={() => inputRef.current?.click()}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              </button>
            </Tooltip>
          </div>
        </div>
      ) : (
        <Tooltip label={hintText}>
          <button type="button" className={`acm-fileslot-drop ${error ? 'acm-input-error' : ''}`} onClick={() => inputRef.current?.click()}>
            <span className="acm-fileslot-drop-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            </span>
            <span className="acm-fileslot-drop-title">Click to upload</span>
            <span className="acm-fileslot-drop-size">max {MAX_UPLOAD_MB} MB</span>
          </button>
        </Tooltip>
      )}
      {error && <span className="avm-field-error" title={error}><i className="ri-error-warning-line" /> {error}</span>}
    </div>
  );
}

type NewDoc = {
  name: string;
  license: string;
  authority: string;
  issueDate: string;
  expiryDate: string;
  attachment: File | null;
};
export function DocumentSubModal({ sub, masters, customerId, editing, onClose, onSaved, onDocTypeAdded, base = '/customers' }:
  { sub: KycSubTab; masters: MasterLists; customerId: number | null; base?: string;
    editing?: { id: number; name: string; license_number?: string | null; issuing_authority?: string | null; issue_date?: string | null; expiry_date?: string | null; attachment_name?: string | null; attachment_url?: string | null; attachment_path?: string | null } | null;
    onClose: () => void;
    onSaved: (row: KycDocRowApi) => void;
    onDocTypeAdded: (opt: MasterOpt) => void }) {
  const W = usePartyWords();
  const toast = useToast();
  const [d, setD] = useState<NewDoc>(() => editing ? {
    name:       editing.name             ?? '',
    license:    editing.license_number   ?? '',
    authority:  editing.issuing_authority ?? '',
    issueDate:  editing.issue_date       ?? '',
    expiryDate: editing.expiry_date      ?? '',
    attachment: null,
  } : { name: '', license: '', authority: '', issueDate: '', expiryDate: '', attachment: null });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [removeAttachment, setRemoveAttachment] = useState(false);
  const [typeModal, setTypeModal] = useState(false);
  const set = <K extends keyof NewDoc>(k: K, v: NewDoc[K]) => {
    setD(prev => ({ ...prev, [k]: v }));
    setErrs(prev => { if (!prev[k as string]) return prev; const n = { ...prev }; delete n[k as string]; return n; });
  };
  const docOptions = (() => {
    const base = masters.documentTypes.map(x => ({ value: x.name, label: x.name }));
    if (d.name && !base.some(o => o.value === d.name)) {
      return [{ value: d.name, label: d.name }, ...base];
    }
    return base;
  })();
  const submit = async () => {
    if (saving) return;
    const next: Record<string, string> = {};
    if (!d.name.trim())      next.name      = 'Document name is required';
    if (!d.license.trim())   next.license   = 'License number is required';
    else if (d.license.trim().length > 25) next.license = 'License number must be 25 characters or fewer';
    if (!d.authority.trim()) next.authority = 'Issuing authority is required';
    if (!d.issueDate)        next.issueDate = 'Issue date is required';
    else {
      const today = new Date().toISOString().slice(0, 10);
      if (d.issueDate > today) next.issueDate = 'Issue date cannot be in the future';
    }
    if (!d.expiryDate)       next.expiryDate = 'Expiry date is required';
    else {
      const today = new Date().toISOString().slice(0, 10);
      if (d.expiryDate < today) next.expiryDate = 'Expiry date cannot be in the past';
    }
    if (d.issueDate && d.expiryDate && d.expiryDate < d.issueDate) {
      next.expiryDate = 'Expiry date must be on or after the issue date';
    }
    if (sub === 'company-dd') {
      const hasNew      = !!d.attachment;
      const hasExisting = !!editing?.attachment_url && !removeAttachment;
      if (!hasNew && !hasExisting) {
        next.attachment = 'Attachment is required for Company Due Diligence documents';
      }
    }
    setErrs(next);
    if (Object.keys(next).length > 0) return;

    if (!customerId) {
      toast.warning(`Save ${W.noun} first`, 'Complete Stage 1 before adding KYC documents.');
      return;
    }

    const kind = sub === 'company-dd' ? 'dd' : 'tl';
    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('name', d.name.trim());
    fd.append('license_number', d.license.trim());
    fd.append('issuing_authority', d.authority.trim());
    if (d.issueDate)  fd.append('issue_date',  d.issueDate);
    if (d.expiryDate) fd.append('expiry_date', d.expiryDate);
    if (d.attachment) {
      fd.append('attachment', d.attachment);
    } else if (removeAttachment && editing?.attachment_url) {
      fd.append('remove_attachment', '1');
    }
    fd.append('status', 'Active');

    setSaving(true);
    try {
      const url = editing
        ? `${base}/${customerId}/documents/${editing.id}`
        : `${base}/${customerId}/documents`;
      const { data } = await api.post(url, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const row = data?.data ?? data;
      onSaved(row);
    } catch (err) {
      const apiErrors = apiErrorOf(err).data?.errors;
      if (apiErrors && typeof apiErrors === 'object') {
        const map: Record<string, string> = {
          name: 'name', license_number: 'license', issuing_authority: 'authority',
          issue_date: 'issueDate', expiry_date: 'expiryDate', attachment: 'name',
        };
        const next2: Record<string, string> = {};
        for (const [k, msgs] of Object.entries(apiErrors)) {
          const localKey = map[k] ?? k;
          next2[localKey] = Array.isArray(msgs) ? String(msgs[0]) : String(msgs);
        }
        setErrs(next2);
      } else {
        toast.error('Save failed', apiErrorOf(err).data?.message ?? 'Could not save the document. Try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="acm-sub-modal">
      <div className="acm-sub-card acm-doc-sub-card">
        <div className="acm-sub-header acm-doc-sub-header">
          <div className="acm-sub-title acm-doc-sub-title">{editing ? 'Edit Document / License' : 'Add New Document / License'}</div>
          <Tooltip label="Close">
            <button type="button" className="acm-sub-close" onClick={onClose} disabled={saving} aria-label="Close">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </Tooltip>
        </div>
        <div className="acm-sub-body" inert={saving || undefined}>
          <div className="acm-row acm-row-2">
            <Field label="Document / License Name" required error={errs.name}>
              <div className="acm-doc-name-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <MasterSelectField
                    value={d.name}
                    options={docOptions}
                    placeholder="Select Document / License"
                    invalid={!!errs.name}
                    onChange={v => set('name', v)}
                  />
                </div>
                <Tooltip label="Add new document type">
                  <button
                    type="button"
                    className="acm-doc-plus-btn"
                    aria-label="Add new document type"
                    onClick={() => setTypeModal(true)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                  </button>
                </Tooltip>
              </div>
            </Field>
            <Field label="License Number" required error={errs.license}>
              <input className={`avm-input${errs.license ? ' acm-input-error' : ''}`} value={d.license} maxLength={25} onChange={e => set('license', e.target.value.slice(0, 25))} placeholder="Enter license number (max 25)" />
            </Field>
          </div>
          <div className="acm-row acm-row-4">
            <Field label="Issuing Authority" required error={errs.authority}>
              <input className={`avm-input${errs.authority ? ' acm-input-error' : ''}`} value={d.authority} onChange={e => set('authority', e.target.value)} placeholder="Enter issuing authority" />
            </Field>
            <Field label="Issuing Date" required error={errs.issueDate}>
              <MasterDatePicker
                value={d.issueDate}
                maxDate={(() => {
                  const today = new Date().toISOString().slice(0, 10);
                  return d.expiryDate && d.expiryDate < today ? d.expiryDate : today;
                })()}
                invalid={!!errs.issueDate}
                onChange={(v: string) => {
                  set('issueDate', v);
                  if (d.expiryDate && v && d.expiryDate < v) set('expiryDate', '');
                }}
                placeholder="DD/MM/YYYY"
              />
            </Field>
            <Field label="Expiry Date" required error={errs.expiryDate}>
              <MasterDatePicker
                value={d.expiryDate}
                minDate={(() => {
                  const today = new Date().toISOString().slice(0, 10);
                  return d.issueDate && d.issueDate > today ? d.issueDate : today;
                })()}
                invalid={!!errs.expiryDate}
                onChange={(v: string) => set('expiryDate', v)}
                placeholder="DD/MM/YYYY"
              />
            </Field>
            <KycFileSlot
              label="Attachment"
              required={sub === 'company-dd'}
              kind="doc"
              accept=".pdf,.jpg,.jpeg,.png"
              value={d.attachment}
              existingUrl={editing?.attachment_url ?? null}
              existingName={editing?.attachment_name ?? null}
              removeExisting={removeAttachment}
              error={errs.attachment}
              fieldKey="attachment"
              onPick={(f) => {
                set('attachment', f);
                if (f) {
                  setRemoveAttachment(false);
                  setErrs(s => { const n = { ...s }; delete n.attachment; return n; });
                }
              }}
              onRemoveExisting={() => setRemoveAttachment(true)}
              onRestoreExisting={() => setRemoveAttachment(false)}
            />
          </div>
        </div>
        <div className="acm-sub-footer acm-doc-sub-footer">
          <button type="button" className="acm-btn-mini-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="acm-btn-save acm-doc-save" onClick={submit} disabled={saving}>
            {saving && <MkSpin />}{saving ? 'Saving…' : (editing ? 'Update' : 'Save')}
          </button>
        </div>
      </div>

      {typeModal && (
        <AddDocumentTypeMasterModal
          onClose={() => setTypeModal(false)}
          onSaved={(opt) => {
            onDocTypeAdded(opt);
            set('name', opt.name);
            setTypeModal(false);
          }}
        />
      )}
    </div>
  );
}

function AddDocumentTypeMasterModal({ onClose, onSaved }:
  { onClose: () => void; onSaved: (opt: MasterOpt) => void }) {
  const toast = useToast();
  const [title, setTitle]               = useState('');
  const [applicableTo, setApplicableTo] = useState('');
  const [isMandatory, setIsMandatory]   = useState('');
  const [status, setStatus]             = useState('Active');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (saving) return;
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = 'Document type name is required';
    if (!status)       next.status = 'Status is required';
    setErrs(next);
    if (Object.keys(next).length) return;

    setSaving(true);
    try {
      const { data } = await api.post('/master/document_type', {
        title:         title.trim(),
        applicable_to: applicableTo || null,
        is_mandatory:  isMandatory  || null,
        status,
      });
      const row = data?.data ?? data;
      onSaved({ id: Number(row?.id ?? 0), name: String(row?.title ?? title.trim()) });
      bustCustomerMasterBundle();
    } catch (err) {
      const apiErrors = apiErrorOf(err).data?.errors;
      if (apiErrors && typeof apiErrors === 'object') {
        const next2: Record<string, string> = {};
        for (const [k, msgs] of Object.entries(apiErrors)) {
          next2[k] = Array.isArray(msgs) ? String(msgs[0]) : String(msgs);
        }
        setErrs(next2);
      } else {
        toast.error('Save failed', apiErrorOf(err).data?.message ?? 'Could not save the document type. Try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="acm-sub-modal acm-doc-type-sub-modal">
      <div className="acm-sub-card acm-doc-sub-card acm-doc-type-master-card">
        <div className="acm-sub-header acm-doc-sub-header acm-doc-type-master-head">
          <div className="acm-doc-type-master-head-left">
            <div className="acm-doc-type-master-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            </div>
            <div>
              <div className="acm-sub-title acm-doc-sub-title" style={{ textAlign: 'left' }}>Add Document Type</div>
              <div className="acm-doc-type-master-sub">Fill in the details to register a new document type</div>
            </div>
          </div>
          <Tooltip label="Close">
            <button type="button" className="acm-sub-close" onClick={onClose} disabled={saving} aria-label="Close">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </Tooltip>
        </div>
        <div className="acm-sub-body acm-doc-type-master-body" inert={saving || undefined}>
          <div className="acm-row acm-row-1">
            <Field label="Document Type Name" required error={errs.title}>
              <input
                className={`avm-input${errs.title ? ' acm-input-error' : ''}`}
                value={title}
                onChange={e => { setTitle(e.target.value); if (errs.title) setErrs(p => { const n = { ...p }; delete n.title; return n; }); }}
                placeholder="e.g. GST Registration Certificate"
                autoFocus
              />
            </Field>
          </div>
          <div className="acm-row acm-row-1">
            <Field label="Applicable To" error={errs.applicable_to}>
              <MasterSelectField
                value={applicableTo}
                options={[
                  { value: 'Customer', label: 'Customer' },
                  { value: 'Vendor',   label: 'Supplier' },
                  { value: 'Both',     label: 'Both' },
                  { value: 'Internal', label: 'Internal' },
                ]}
                placeholder="Select…"
                invalid={!!errs.applicable_to}
                onChange={v => setApplicableTo(v)}
              />
            </Field>
          </div>
          <div className="acm-row acm-row-1">
            <Field label="Is Mandatory" error={errs.is_mandatory}>
              <MasterSelectField
                value={isMandatory}
                options={[{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }]}
                placeholder="Select…"
                invalid={!!errs.is_mandatory}
                onChange={v => setIsMandatory(v)}
              />
            </Field>
          </div>
          <div className="acm-row acm-row-1">
            <Field label="Status" required error={errs.status}>
              <MasterSelectField
                value={status}
                options={[{ value: 'Active', label: 'Active' }, { value: 'Inactive', label: 'Inactive' }]}
                placeholder="Select…"
                invalid={!!errs.status}
                onChange={v => setStatus(v)}
              />
            </Field>
          </div>
        </div>
        <div className="acm-sub-footer acm-doc-sub-footer acm-doc-type-master-footer">
          <button type="button" className="acm-btn-mini-cancel" onClick={onClose} disabled={saving}>
            <span style={{ marginRight: 6 }}>×</span> Cancel
          </button>
          <button type="button" className="acm-btn-save acm-doc-save acm-doc-type-master-save" onClick={submit} disabled={saving}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v13a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            {saving && <MkSpin />}<span>{saving ? 'Saving…' : 'Save Document Type'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

type NewOwnerDD = {
  ownerName:     string;
  designation:   string;
  officialEmail: string;
  phoneNumber:   string;
  idProof:       File | null;
  addressProof:  File | null;
  photograph:    File | null;
};
export function OwnerDDSubModal({ masters, customerId, editing, onClose, onSaved, base = '/customers' }:
  { masters: MasterLists; customerId: number | null; base?: string;
    editing?: { id: number; owner_name: string; designation?: string | null; official_email?: string | null; phone_number?: string | null; id_proof_path?: string | null; id_proof_url?: string | null; id_proof_name?: string | null; address_proof_path?: string | null; address_proof_url?: string | null; address_proof_name?: string | null; photograph_path?: string | null; photograph_url?: string | null; photograph_name?: string | null } | null;
    onClose: () => void;
    onSaved: (row: KycOwnerRowApi) => void }) {
  const W = usePartyWords();
  const toast = useToast();
  const [d, setD] = useState<NewOwnerDD>(() => editing ? {
    ownerName:     editing.owner_name      ?? '',
    designation:   editing.designation     ?? '',
    officialEmail: editing.official_email  ?? '',
    phoneNumber:   editing.phone_number    ?? '',
    idProof: null, addressProof: null, photograph: null,
  } : {
    ownerName: '', designation: '', officialEmail: '', phoneNumber: '',
    idProof: null, addressProof: null, photograph: null,
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [removeIdProof,      setRemoveIdProof]      = useState(false);
  const [removeAddressProof, setRemoveAddressProof] = useState(false);
  const [removePhotograph,   setRemovePhotograph]   = useState(false);
  const set = <K extends keyof NewOwnerDD>(k: K, v: NewOwnerDD[K]) => {
    setD(prev => ({ ...prev, [k]: v }));
    setErrs(prev => { if (!prev[k as string]) return prev; const n = { ...prev }; delete n[k as string]; return n; });
  };
  const submit = async () => {
    if (saving) return;
    const next: Record<string, string> = {};
    if (!d.ownerName.trim())                            next.ownerName    = 'Owner name is required';
    if (!d.designation)                                 next.designation  = 'Select a designation';
    if (!d.officialEmail.trim())                        next.officialEmail = 'Official email is required';
    else if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$/.test(d.officialEmail))   next.officialEmail = 'Enter a valid email';
    if (!d.phoneNumber.trim())                          next.phoneNumber  = 'Phone number is required';
    else if (!/^\+?[0-9\s-]{7,15}$/.test(d.phoneNumber)) next.phoneNumber = 'Phone must be 7–15 digits';
    const has = (file: File | null, existing: string | null | undefined, remove: boolean) =>
      !!file || (!!existing && !remove);
    if (!has(d.idProof,      editing?.id_proof_url,      removeIdProof))      next.idProof      = 'ID proof is required';
    if (!has(d.addressProof, editing?.address_proof_url, removeAddressProof)) next.addressProof = 'Address proof is required';
    if (!has(d.photograph,   editing?.photograph_url,    removePhotograph))   next.photograph   = 'Photograph is required';
    setErrs(next);
    if (Object.keys(next).length > 0) {
      return;
    }

    if (!customerId) {
      toast.warning(`Save ${W.noun} first`, 'Complete Stage 1 before adding owner KYC.');
      return;
    }

    const fd = new FormData();
    fd.append('owner_name',     d.ownerName.trim());
    fd.append('designation',    d.designation);
    fd.append('official_email', d.officialEmail.trim());
    fd.append('phone_number',   d.phoneNumber.trim());
    if (d.idProof)           fd.append('id_proof',           d.idProof);
    else if (removeIdProof && editing?.id_proof_url) fd.append('remove_id_proof', '1');
    if (d.addressProof)      fd.append('address_proof',      d.addressProof);
    else if (removeAddressProof && editing?.address_proof_url) fd.append('remove_address_proof', '1');
    if (d.photograph)        fd.append('photograph',         d.photograph);
    else if (removePhotograph && editing?.photograph_url) fd.append('remove_photograph', '1');
    fd.append('status', 'Active');

    setSaving(true);
    try {
      const url = editing
        ? `${base}/${customerId}/owners/${editing.id}`
        : `${base}/${customerId}/owners`;
      const { data } = await api.post(url, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      onSaved(data?.data ?? data);
    } catch (err) {
      const apiErrors = apiErrorOf(err).data?.errors;
      if (apiErrors && typeof apiErrors === 'object') {
        const map: Record<string, string> = {
          owner_name: 'ownerName', designation: 'designation',
          official_email: 'officialEmail', phone_number: 'phoneNumber',
          id_proof: 'idProof', address_proof: 'addressProof', photograph: 'photograph',
        };
        const next2: Record<string, string> = {};
        for (const [k, msgs] of Object.entries(apiErrors)) {
          const localKey = map[k] ?? k;
          next2[localKey] = Array.isArray(msgs) ? String(msgs[0]) : String(msgs);
        }
        setErrs(next2);
      } else {
        toast.error('Save failed', apiErrorOf(err).data?.message ?? 'Could not save the owner. Try again.');
      }
    } finally {
      setSaving(false);
    }
  };
  const SLOT_META: Record<'idProof' | 'addressProof' | 'photograph', {
    label: string; kind: FileKind; accept: string;
    existingUrl: string | null | undefined; existingName: string | null | undefined;
    removeFlag: boolean; setRemoveFlag: (v: boolean) => void;
  }> = {
    idProof: {
      label: 'ID Proof', kind: 'doc',
      accept: '.pdf,.jpg,.jpeg,.png',
      existingUrl:  editing?.id_proof_url,
      existingName: editing?.id_proof_name,
      removeFlag:    removeIdProof,
      setRemoveFlag: setRemoveIdProof,
    },
    addressProof: {
      label: 'Address Proof', kind: 'doc',
      accept: '.pdf,.jpg,.jpeg,.png',
      existingUrl:  editing?.address_proof_url,
      existingName: editing?.address_proof_name,
      removeFlag:    removeAddressProof,
      setRemoveFlag: setRemoveAddressProof,
    },
    photograph: {
      label: 'Photograph', kind: 'photo',
      accept: '.jpg,.jpeg,.png',
      existingUrl:  editing?.photograph_url,
      existingName: editing?.photograph_name,
      removeFlag:    removePhotograph,
      setRemoveFlag: setRemovePhotograph,
    },
  };
  const slot = (field: 'idProof' | 'addressProof' | 'photograph') => {
    const m = SLOT_META[field];
    return (
      <KycFileSlot
        label={m.label}
        required
        kind={m.kind}
        accept={m.accept}
        value={d[field]}
        existingUrl={m.existingUrl ?? null}
        existingName={m.existingName ?? null}
        removeExisting={m.removeFlag}
        error={errs[field]}
        fieldKey={field}
        onPick={(f) => {
          set(field, f);
          if (f) {
            m.setRemoveFlag(false);
            setErrs(s => { const n = { ...s }; delete n[field]; return n; });
          }
        }}
        onRemoveExisting={() => m.setRemoveFlag(true)}
        onRestoreExisting={() => m.setRemoveFlag(false)}
      />
    );
  };
  return (
    <div className="acm-sub-modal">
      <div className="acm-sub-card acm-doc-sub-card">
        <div className="acm-sub-header acm-doc-sub-header">
          <div className="acm-sub-title acm-doc-sub-title">{editing ? 'Edit Owner Due Diligence' : 'Add Owner Due Diligence'}</div>
          <Tooltip label="Close">
            <button type="button" className="acm-sub-close" onClick={onClose} disabled={saving} aria-label="Close">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </Tooltip>
        </div>
        <div className="acm-sub-body" inert={saving || undefined}>
          <div className="acm-row acm-row-4">
            <Field label="Owner Name" required error={errs.ownerName}>
              <input className={`avm-input${errs.ownerName ? ' acm-input-error' : ''}`} value={d.ownerName} onChange={e => set('ownerName', e.target.value)} placeholder="Enter owner name" />
            </Field>
            <Field label="Designation" required error={errs.designation}>
              <MasterSelectField value={d.designation} options={optsWith(masters.designations, d.designation)} placeholder="Select designation" invalid={!!errs.designation} onChange={v => set('designation', v)} />
            </Field>
            <Field label="Official Email" required error={errs.officialEmail}>
              <input className={`avm-input${errs.officialEmail ? ' acm-input-error' : ''}`} type="email" value={d.officialEmail} onChange={e => set('officialEmail', e.target.value)} placeholder="name@company.com" />
            </Field>
            <Field label="Phone Number" required error={errs.phoneNumber}>
              <input className={`avm-input${errs.phoneNumber ? ' acm-input-error' : ''}`} type="tel" value={d.phoneNumber} onChange={e => set('phoneNumber', e.target.value)} placeholder="7–15 digit number" />
            </Field>
          </div>
          <div className="acm-row acm-row-3">
            {slot('idProof')}
            {slot('addressProof')}
            {slot('photograph')}
          </div>
        </div>
        <div className="acm-sub-footer acm-doc-sub-footer">
          <button type="button" className="acm-btn-mini-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="acm-btn-save acm-doc-save" onClick={submit} disabled={saving}>
            {saving && <MkSpin />}{saving ? 'Saving…' : (editing ? 'Update' : 'Save')}
          </button>
        </div>
      </div>
    </div>
  );
}
