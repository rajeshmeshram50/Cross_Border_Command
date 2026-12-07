/**
 * MasterField: form fields with the Supplier form look.
 *
 *   <MasterFormGrid cols={3}>
 *     <MasterField label="Supplier Name" required error={errors.name}>
 *       <MasterInput value={name} onChange={e => setName(e.target.value)} placeholder="Enter supplier name" />
 *     </MasterField>
 *     <MasterField label="Country" required onAdd={openAddCountry}>
 *       <MasterSelectField value={country} options={countries} onChange={setCountry} placeholder="Select country" />
 *     </MasterField>
 *     <MasterField label="Issue Date">
 *       <MasterDateField value={issued} onChange={setIssued} placeholder="Select issue date" />
 *     </MasterField>
 *     <MasterField label="Certificate" hint="Optional">
 *       <MasterFile file={file} onPick={setFile} />
 *     </MasterField>
 *   </MasterFormGrid>
 *
 * Dropdown and date use the app's shared MasterSelect / MasterDatePicker as-is
 * (not edited); every prop of theirs passes straight through.
 */
import type { ChangeEvent, ComponentProps, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { MasterSelect } from '../ui/MasterSelect';
import { MasterDatePicker } from '../ui/MasterDatePicker';
import Tooltip from '../ui/Tooltip';
import { useToast } from '../../contexts/ToastContext';
import { resolveFileUrl } from '../../utils/resolveFileUrl';
import './MasterField.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** 1–4 columns, 8px across and down; collapses on small screens like the Supplier form. */
export function MasterFormGrid({ cols = 3, className, children }: { cols?: 1 | 2 | 3 | 4; className?: string; children: ReactNode }) {
  return <div className={cx(`mk-grid-${cols}`, className)}>{children}</div>;
}

/** Label (+ red * / hint / "+" quick-add), the box, and the error line. */
export function MasterField({ label, required, hint, badge, error, onAdd, addLoading, count, fieldKey, className, children }: {
  label: string;
  required?: boolean;
  /** Small grey text after the label, e.g. "Optional". */
  hint?: ReactNode;
  /** Small teal pill after the label, e.g. "Multi-select". */
  badge?: string;
  error?: string;
  /** Shows the "+" quick-add button next to the label. */
  onAdd?: () => void;
  addLoading?: boolean;
  /** Character counter inside the box, at the right (bottom-right in a textarea): "0/150", red when full. */
  count?: { len: number; max: number };
  /** Sets data-field, so a form can scroll to its first error. */
  fieldKey?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cx('mk-f', error && 'has-error', className)} data-field={fieldKey}>
      <span className="mk-f__label">
        {label}{badge && <span className="mk-f__badge">{badge}</span>}{required && <span className="mk-f__req">*</span>}
        {onAdd && (
          <button
            type="button"
            className="mk-f__plus"
            tabIndex={-1}
            disabled={addLoading}
            title={addLoading ? 'Opening…' : `Add new ${label}`}
            onClick={e => { e.preventDefault(); e.stopPropagation(); if (!addLoading) onAdd(); }}
          >{addLoading ? <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" style={{ width: 10, height: 10, borderWidth: 1.5 }} /> : '+'}</button>
        )}
        {hint && <span className="mk-f__hint">{hint}</span>}
      </span>
      {count ? (
        <div className="mk-f__box">
          {children}
          <span className={cx('mk-f__count', count.len >= count.max && 'is-full')}>
            {count.len.toLocaleString('en-IN')}/{count.max.toLocaleString('en-IN')}
          </span>
        </div>
      ) : children}
      {error && <span className="mk-f__error"><i className="ri-error-warning-line" /> {error}</span>}
    </div>
  );
}

/** 42px text input. `readOnlyLook` = the box for a value the form fills itself.
 *  `tone`: 'ok' = green (checked and valid), 'error' = red without a MasterField error text. */
export function MasterInput({ readOnlyLook, tone, prefix, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> & {
  readOnlyLook?: boolean; tone?: 'ok' | 'error';
  /** Fixed text before the value, e.g. "+91". */
  prefix?: ReactNode;
}) {
  const input = <input {...rest} readOnly={readOnlyLook || rest.readOnly} className={cx('mk-input', readOnlyLook && 'mk-input--ro', tone && `is-${tone}`, className)} />;
  return prefix == null ? input : <div className="mk-input-pre"><span className="mk-input-pre__t">{prefix}</span>{input}</div>;
}

/** Small line under a box: "Checking…", "GST Number is valid", "Already used by …". */
export function MasterFieldNote({ tone = 'info', icon, children }: { tone?: 'info' | 'ok' | 'error'; icon?: ReactNode; children: ReactNode }) {
  return <span className={cx('mk-f__note', `is-${tone}`)}>{icon}{children}</span>;
}

export function MasterTextarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={cx('mk-input', className)} />;
}

/** The shared MasterSelect in the Supplier box (42px, cyan chevron tile, teal open state). */
export function MasterSelectField({ menuClassName, ...rest }: ComponentProps<typeof MasterSelect>) {
  return (
    <div className="mk-select">
      <MasterSelect {...rest} menuClassName={cx('mk-select-menu', menuClassName)} />
    </div>
  );
}

/** The shared MasterDatePicker, exactly as the Supplier form uses it. */
export function MasterDateField(props: ComponentProps<typeof MasterDatePicker>) {
  return <div className="mk-date"><MasterDatePicker {...props} /></div>;
}

/* ── File chooser (the Supplier FileChooser) ── */
const DOCS = {
  accept: '.jpg,.jpeg,.png,.pdf,.doc,.docx,image/jpeg,image/png,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ext: /\.(jpe?g|png|pdf|docx?)$/i,
  mime: /^(image\/(jpeg|png)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document))$/i,
  label: 'JPG / PNG / PDF / DOC / DOCX',
};
const IMAGES_PDF = {
  accept: '.jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf',
  ext: /\.(jpe?g|png|webp|pdf)$/i,
  mime: /^(image\/(jpe?g|png|webp)|application\/pdf)$/i,
  label: 'JPG / JPEG / PNG / WEBP / PDF',
};
const DENY_EXT = /\.(exe|bat|cmd|com|scr|msi|js|jse|vbs|vbe|ws[hf]?|ps1|psm1|jar|sh|app|apk|dll|deb|rpm|html?|svg|php|asp[x]?|jsp)$/i;
const MAX_BYTES = 2 * 1024 * 1024;

export function MasterFile({ file, onPick, placeholder, existingPath, existingUrl, existingName, readOnly, imagesPdfOnly, noDelete, onReplace }: {
  file: File | null;
  onPick: (file: File | null) => void;
  placeholder?: string;
  /** An already-uploaded file (path from the API, or a full URL). */
  existingPath?: string;
  existingUrl?: string;
  existingName?: string;
  readOnly?: boolean;
  /** Images and PDF only, instead of documents. */
  imagesPdfOnly?: boolean;
  noDelete?: boolean;
  /** Replace opens the page's own picker instead of the file dialog. */
  onReplace?: () => void;
}) {
  const toast = useToast();
  const kind = imagesPdfOnly ? IMAGES_PDF : DOCS;

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0] ?? null;
    if (!picked) { onPick(null); return; }
    const reject = (title: string, body: string) => { toast.error(title, body); e.target.value = ''; };
    if (DENY_EXT.test(picked.name)) return reject('Unsafe file type blocked', `${picked.name} — executable / script files are not allowed`);
    if (!(picked.type && kind.mime.test(picked.type)) && !kind.ext.test(picked.name)) return reject('Unsupported file', `Only ${kind.label} files are allowed`);
    if (picked.size > MAX_BYTES) return reject('File too large', `${picked.name} exceeds the 2 MB limit`);
    onPick(picked);
  };

  const hasFile = !!file || !!existingPath || !!existingUrl;
  if (!hasFile) {
    return (
      <div className="mk-file">
        {!readOnly && <input type="file" className="mk-file__input" accept={kind.accept} onChange={onChange} />}
        <span className="mk-file__icon"><i className="ri-upload-2-line" /></span>
        <span className="mk-file__text">{readOnly ? 'No files attached' : (placeholder ?? `Choose file (${DOCS.label}, max 2 MB)`)}</span>
      </div>
    );
  }

  // Uploaded names carry a "<id>__" prefix; show only the original name.
  const stripPrefix = (n: string) => { const i = n.indexOf('__'); return i >= 0 ? n.slice(i + 2) : n; };
  const name = file?.name ?? existingName
    ?? (existingPath ? stripPrefix(existingPath.split('/').pop() ?? 'Attachment') : 'Uploaded file');
  const href = file ? URL.createObjectURL(file) : (existingUrl || (existingPath ? resolveFileUrl(existingPath) : ''));

  return (
    <div className="mk-file has-file">
      {href ? (
        <Tooltip label={`Open ${name}`}>
          <a href={href} target="_blank" rel="noopener noreferrer" className="mk-file__text mk-file__link" onClick={e => e.stopPropagation()}>{name}</a>
        </Tooltip>
      ) : (
        <Tooltip label={name}><span className="mk-file__text">{name}</span></Tooltip>
      )}
      <div className="mk-file__acts">
        {!readOnly && (onReplace ? (
          <Tooltip label="Replace file">
            <button type="button" className="mk-file__act mk-file__act--replace" aria-label="Replace file" aria-haspopup="menu"
              onClick={e => { e.stopPropagation(); e.preventDefault(); onReplace(); }}>
              <i className="ri-refresh-line" />
            </button>
          </Tooltip>
        ) : (
          <Tooltip label="Replace file">
            <label className="mk-file__act mk-file__act--replace" aria-label="Replace file" onClick={e => e.stopPropagation()}>
              <i className="ri-refresh-line" />
              <input type="file" hidden accept={kind.accept} onChange={onChange} />
            </label>
          </Tooltip>
        ))}
        {!readOnly && !noDelete && (
          <Tooltip label="Delete attachment">
            <button type="button" className="mk-file__act mk-file__act--delete" aria-label="Delete attachment"
              onClick={e => { e.stopPropagation(); e.preventDefault(); onPick(null); }}>
              <i className="ri-delete-bin-line" />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
