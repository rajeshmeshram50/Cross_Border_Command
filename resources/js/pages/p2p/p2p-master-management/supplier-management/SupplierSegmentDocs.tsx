/* Supplier segment reference documents (wizard step 2): the per-segment document table, its
   upload popup (also used by the Evidence Vault) and the upload file checks.
   Moved out of AddVendorModal.tsx as is; AddVendorModal re-exports SegmentRefUploadPopup. */
import { useState } from 'react';
import { MasterDateField, MasterPopupTableBox, MasterPopupEmpty, MasterTable, MkSr, MkDash, MkCodeChip, MkActions, MkAction, type MasterColumn } from '../../../../components/master-kit';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import { downloadFile } from '../../../../utils/downloadFile';
import { FORM_NOTE, Field, MAP_ICO, MAP_ROW_ICO, auto } from './supplier-map-kit';
import { ClippedName, expiryTone, FILE_DENY_EXT_RE, FILE_MAX_BYTES, PopupShell, SectionCard, SVW_ICO, UploadField, WIZARD_TABLE_ROWS } from './supplier-wizard-ui';
import { AuthorityCell, authorityList, RequirementSwitch } from './SupplierKyc';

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

export function fmtSegRefExpiry(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export type SegRefRow = { code: string; name: string; authority?: string | null; authority_list?: string[] | null; expiry?: string | null; requirement: 'M' | 'O' };

export function SupplierSegmentRefTable(props: {
  title: string;
  tabKey: string;
  rows: SegRefRow[];
  uploads: Record<string, { file: File | null; url: string; name: string; expiry?: string; issue?: string }>;
  setUploads: React.Dispatch<React.SetStateAction<Record<string, { file: File | null; url: string; name: string; expiry?: string; issue?: string }>>>;
  persistUpload: (refKey: string, file: File, docName: string, expiryDate?: string, issueDate?: string) => Promise<void> | void;
  /** Loading: this many rows of shimmer bars under the real search box and column header, so the
      table keeps its shape when the documents arrive (as on the Customer / Consignee form). */
  loading?: number;
}) {
  const { title, tabKey, rows, uploads, setUploads, persistUpload, loading } = props;
  const toast = useToast();
  const [popupRow, setPopupRow] = useState<SegRefRow | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const doDownload = async (refKey: string, url: string, name: string) => {
    if (downloadingKey) return;
    setDownloadingKey(refKey);
    try { await downloadFile(url, name); }
    catch { toast.error('Download failed', 'Could not download the file. Please try again.'); }
    finally { setDownloadingKey(null); }
  };
  const onSubmit = async (row: SegRefRow, f: File, expiryDate?: string, issueDate?: string): Promise<boolean> => {
    const refKey = `${tabKey}::${row.code}`;
    const err = validateVendorUpload(f);
    if (err) { toast.error(err.title, err.body); return false; }
    setUploads(prev => {
      const existing = prev[refKey];
      if (existing?.url && existing.url.startsWith('blob:')) {
        try { URL.revokeObjectURL(existing.url); } catch {}
      }
      return { ...prev, [refKey]: { file: f, url: URL.createObjectURL(f), name: f.name, expiry: expiryDate || undefined, issue: issueDate || undefined } };
    });
    try {
      await persistUpload(refKey, f, row.name, expiryDate, issueDate);
    } catch {
      return false;
    }
    return true;
  };
  const [q, setQ] = useState('');
  const lo = q.trim().toLowerCase();
  const filtered = lo
    ? rows.filter(r => `${r.code} ${r.name} ${r.authority ?? ''}`.toLowerCase().includes(lo))
    : rows;
  /* "DD DOCUMENT NAME" -> "Search DD document name…" (Figma). */
  const placeholder = `Search ${title.replace(/ NAME$/i, '').split(' ').map(w => (w.length <= 3 ? w.toUpperCase() : w.toLowerCase())).join(' ')} name…`;
  const columns: MasterColumn<SegRefRow>[] = [
    { key: 'sr', label: 'Sr No', width: 60, render: (_r, i) => <MkSr n={i + 1} pad /> },
    { key: 'code', label: 'Document Code', width: 120, render: r => <MkCodeChip>{r.code}</MkCodeChip> },
    { key: 'name', label: title, width: 200, align: 'left', render: r => <ClippedName text={r.name || ''} /> },
    { key: 'auth', label: 'Issuing Authority', width: 170, align: 'left', render: r => (
      <AuthorityCell value={r.authority_list?.length ? r.authority_list : r.authority} code={r.code} docName={r.name} />
    ) },
    { key: 'issued', label: 'Issuing Date', width: 110, render: r => {
      const issued = fmtSegRefExpiry(uploads[`${tabKey}::${r.code}`]?.issue);
      return issued ? <span className="svw-idate">{issued}</span> : <MkDash />;
    } },
    { key: 'exp', label: 'Expiry', width: 110, render: r => {
      const up = uploads[`${tabKey}::${r.code}`];
      return <span className={`svw-exp svw-exp--${expiryTone(up?.expiry, r.expiry)}`}>{fmtSegRefExpiry(up?.expiry) || r.expiry || 'N/A'}</span>;
    } },
    { key: 'req', label: 'Requirement', width: 190, render: r => <RequirementSwitch mandatory={r.requirement === 'M'} /> },
    { key: 'act', label: 'Actions', width: 140, render: r => {
      const refKey = `${tabKey}::${r.code}`;
      const up = uploads[refKey];
      if (!up) return <MkActions><MkAction label={`Upload ${r.name}`} icon={MAP_ROW_ICO.up} onClick={() => setPopupRow(r)} /></MkActions>;
      const downloading = downloadingKey === refKey;
      return (
        <MkActions>
          <MkAction label={`View ${up.name}`} icon={MAP_ROW_ICO.eye} onClick={() => window.open(up.url, '_blank', 'noopener')} />
          <MkAction soft busy={downloading} label={downloading ? 'Downloading…' : `Download ${up.name}`} icon={MAP_ROW_ICO.down}
            onClick={() => doDownload(refKey, up.url, up.name)} />
          <MkAction soft label="Re-upload" icon={MAP_ROW_ICO.reup} onClick={() => setPopupRow(r)} />
        </MkActions>
      );
    } },
  ];
  const shimmerRows = loading ? Array.from({ length: loading }, (_, i): SegRefRow => ({ code: `__shim${i}`, name: '', requirement: 'O' })) : null;
  const shimmerCols = columns.map(c => ({ ...c, render: () => <Shimmer height={12} width={c.key === 'sr' ? 28 : '70%'} radius={4} /> }));
  return (
    <>
      {shimmerRows ? (
        <Shimmer height={48} width="100%" radius={12} />
      ) : (
        <label className="sup-map-search svw-search">
          {MAP_ICO.search}
          <input type="text" autoComplete="off" data-lpignore="true" value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
          {q && <button type="button" className="sup-map-search__x" aria-label="Clear search" onClick={() => setQ('')}>{MAP_ICO.close}</button>}
        </label>
      )}
      {shimmerRows ? (
        <MasterPopupTableBox>
          <MasterTable<SegRefRow> rows={shimmerRows} rowKey={r => r.code} empty="" maxRows={WIZARD_TABLE_ROWS} columns={shimmerCols} />
        </MasterPopupTableBox>
      ) : filtered.length === 0 ? (
        <MasterPopupEmpty>No documents match "{q.trim()}".</MasterPopupEmpty>
      ) : (
      <MasterPopupTableBox>
        <MasterTable<SegRefRow> rows={filtered} rowKey={r => r.code} empty="" maxRows={WIZARD_TABLE_ROWS} columns={columns} />
      </MasterPopupTableBox>
      )}
      {popupRow && (
        <SegmentRefUploadPopup
          title={title}
          row={popupRow}
          existing={uploads[`${tabKey}::${popupRow.code}`]}
          onClose={() => setPopupRow(null)}
          onSubmit={async (f, expiryDate, issueDate) => { const ok = await onSubmit(popupRow, f, expiryDate, issueDate); if (ok) setPopupRow(null); }}
        />
      )}
    </>
  );
}

export function SegmentRefUploadPopup(props: {
  title: string;
  row: SegRefRow;
  existing?: { file: File | null; url: string; name: string; expiry?: string; issue?: string };
  onClose: () => void;
  onSubmit: (file: File, expiryDate?: string, issueDate?: string) => void | Promise<void>;
}) {
  const { title, row, existing, onClose, onSubmit } = props;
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
  /* Figma sfDocOpen: Document Details (fetched from the checklist, locked) and Validity & Attachment. */
  return (
    <PopupShell
      title={`${existing ? 'Re-upload' : 'Upload'} ${catLabel} Document`}
      icon={SVW_ICO.upload}
      subtitle={row.name}
      saveLabel={existing ? 'Update Document' : 'Save Document'}
      footNote={FORM_NOTE.auto}
      onClose={onClose}
      onSave={save}
    >
      <SectionCard icon={SVW_ICO.file} title="Document Details" subtitle="Document code, document name and issuing authority are fetched from the checklist">
        <div className="avm-grid-3">
          <Field label="Document Code">{auto(row.code, '—')}</Field>
          <Field label="Document Name">{auto(row.name, '—', row.name)}</Field>
          <Field label="Issuing Authority">{auto(authorities, '—', authorities)}</Field>
        </div>
      </SectionCard>
      <SectionCard icon={SVW_ICO.cal} title="Validity & Attachment" subtitle="Issue date is optional — add an expiry date if the document expires">
        <div className="avm-grid-3">
          <Field label="Issue Date" hint="Optional">
            <MasterDateField value={issueDate} onChange={setIssueDate} placeholder="Select issue date" maxDate={today} />
          </Field>
          <Field label="Expiry" hint="Has an expiry date?">
            <button type="button" role="switch" aria-checked={hasExpiry} className={`avm-wa-switch${hasExpiry ? ' is-on' : ''}`}
              onClick={() => { setHasExpiry(!hasExpiry); if (hasExpiry) { setExpiryDate(''); setErrors(p => ({ ...p, expiry: undefined })); } }}>
              <span className="avm-wa-switch__track"><span className="avm-wa-switch__knob" /></span>
              <span className="avm-wa-switch__lbl">{hasExpiry ? 'Yes — document expires' : 'No expiry date'}</span>
            </button>
          </Field>
          {hasExpiry && (
            <Field label="Expiry Date" required error={errors.expiry}>
              <MasterDateField value={expiryDate} onChange={v => { setExpiryDate(v); setErrors(p => ({ ...p, expiry: undefined })); }} placeholder="Select expiry date" minDate={issueDate && issueDate > today ? issueDate : today} />
            </Field>
          )}
        </div>
        <Field label="Attachment" required error={errors.file}>
          <UploadField
            file={file}
            existingUrl={existing && !existing.file ? existing.url : undefined}
            existingName={existing && !existing.file ? existing.name : undefined}
            /* Remove takes off a newly picked file and goes back to the current one (none on a first upload). */
            onPick={f => { setFile(f ?? existing?.file ?? null); if (f) setErrors(p => ({ ...p, file: undefined })); }}
            prompt="Click to upload document"
            noDelete={!file || file === existing?.file}
            camera={{ title: `Take a photo of the ${row.name}`, subject: row.name, namePrefix: row.code.toLowerCase() || 'document' }}
          />
        </Field>
      </SectionCard>
    </PopupShell>
  );
}
