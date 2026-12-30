/**
 * MasterField: form grid, labelled field wrapper and inputs. Wrap each control in <MasterField>
 * inside <MasterFormGrid>; select/date wrap the shared MasterSelect / MasterDatePicker unchanged.
 */
import type { ChangeEvent, ComponentProps, InputHTMLAttributes, ReactNode } from 'react';
import { MasterSelect } from '../ui/MasterSelect';
import { MasterDatePicker } from '../ui/MasterDatePicker';
import Tooltip from '../ui/Tooltip';
import { Shimmer } from '../ui/Shimmer';
import { useToast } from '../../contexts/ToastContext';
import { resolveFileUrl } from '../../utils/resolveFileUrl';
import { useMasterFormLock } from './MasterForm';
import { MasterIcon } from './MasterIcon';
import './tokens.css';
import './MasterField.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** 1–4 column grid; collapses on small screens. */
export function MasterFormGrid({ cols = 3, className, children }: { cols?: 1 | 2 | 3 | 4; className?: string; children: ReactNode }) {
  return <div className={cx(`mk-grid-${cols}`, className)}>{children}</div>;
}

/** Label (+ red * / hint / "+" quick-add), the box, and the error line. */
export function MasterField({ label, required, hint, badge, error, onAdd, addTitle, addLoading, count, fieldKey, extra, className, children }: {
  label: string;
  required?: boolean;
  /** Small grey text after the label. */
  hint?: ReactNode;
  /** Small teal pill after the label. */
  badge?: string;
  error?: string;
  /** Shows the "+" quick-add button next to the label. */
  onAdd?: () => void;
  /** Tooltip for "+"; default "Add new <label>". */
  addTitle?: string;
  addLoading?: boolean;
  /** Character counter inside the box; red when full. */
  count?: { len: number; max: number };
  /** Sets data-field, so a form can scroll to its first error. */
  fieldKey?: string;
  /** Extra content on the label row. */
  extra?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  /* The whole form waits while "+" loads its master, so nothing else opens meanwhile. */
  useMasterFormLock(!!addLoading);
  return (
    <div className={cx('mk-f', error && 'has-error', className)} data-field={fieldKey}>
      <span className="mk-f__label">
        {label}{required && <span className="mk-f__req">*</span>}{badge && <span className="mk-f__badge">{badge}</span>}
        {onAdd && (
          <button
            type="button"
            className="mk-f__plus"
            tabIndex={-1}
            disabled={addLoading}
            title={addLoading ? 'Opening…' : (addTitle ?? `Add new ${label}`)}
            onClick={e => { e.preventDefault(); e.stopPropagation(); if (!addLoading) onAdd(); }}
          >{addLoading ? <span className="spinner-border spinner-border-sm mk-f__plus-spin" role="status" aria-hidden="true" /> : MasterIcon.plus(10, 3)}</button>
        )}
        {hint && <span className="mk-f__hint">{hint}</span>}
        {extra}
      </span>
      {count ? (
        <div className="mk-f__box">
          {children}
          <span className={cx('mk-f__count', count.len >= count.max && 'is-full')}>
            <b>{count.len.toLocaleString('en-IN')}</b>/<b>{count.max.toLocaleString('en-IN')}</b>
          </span>
        </div>
      ) : children}
      {error && <span className="mk-f__error"><i className="ri-error-warning-line" /> {error}</span>}
    </div>
  );
}

/** Text input. `readOnlyLook`: value filled by the form. `tone`: green ok / red error border.
 *  A read-only (locked / auto) input never takes focus: no tab stop, and a click does not place a cursor. */
export function MasterInput({ readOnlyLook, tone, prefix, lowercase, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> & {
  readOnlyLook?: boolean; tone?: 'ok' | 'error';
  /** Fixed text before the value. */
  prefix?: ReactNode;
  /** Turns what is typed or pasted into lowercase (email addresses). */
  lowercase?: boolean;
}) {
  const ro = readOnlyLook || rest.readOnly;
  /* A type="email" box does not report its cursor, so it is a text box with the email keyboard: the cursor then stays put. */
  const lower = lowercase ? {
    type: 'text', inputMode: 'email' as const, autoCapitalize: 'none', spellCheck: false,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const el = e.target, v = el.value.toLowerCase();
      if (v !== el.value) { const at = el.selectionStart; el.value = v; el.setSelectionRange(at, at); }
      rest.onChange?.(e);
    },
  } : null;
  const input = (
    <input {...rest} {...lower} readOnly={ro}
      tabIndex={ro ? -1 : rest.tabIndex}
      onMouseDown={ro ? (e) => { e.preventDefault(); rest.onMouseDown?.(e); } : rest.onMouseDown}
      className={cx('mk-input', readOnlyLook && 'mk-input--ro', tone && `is-${tone}`, className)} />
  );
  return prefix == null ? input : <div className="mk-input-pre"><span className="mk-input-pre__t">{prefix}</span>{input}</div>;
}

/** Loading placeholder for a field; `label` is the label width in %. */
export function MasterFieldSkeleton({ label = 60, height = 38 }: { label?: number; height?: number }) {
  return (
    <div className="mk-f" aria-hidden="true">
      <Shimmer width={`${label}%`} height={10} radius={4} />
      <Shimmer height={height} radius={10} />
    </div>
  );
}

/** Small status line under a box. */
export function MasterAutoInput({ value, tag = 'AUTO', dot, label, placeholder }: {
  value: string; tag?: string; label?: string;
  /** A status: a coloured dot before the value, instead of the tag. */
  dot?: 'teal' | 'green' | 'red';
  /** Shown greyed (with a grey tag) until there is a value. */
  placeholder?: string;
}) {
  return (
    <div className={cx('mk-auto', dot && `is-dot is-${dot}`, placeholder != null && !value && 'is-empty')}>
      <input className="mk-auto__in" value={value} placeholder={placeholder} readOnly tabIndex={-1} aria-label={label ? `${label} (generated automatically)` : undefined}
        onMouseDown={e => e.preventDefault()} />
      {!dot && <span className="mk-auto__tag" aria-hidden="true">{tag}</span>}
    </div>
  );
}

export function MasterFieldNote({ tone = 'info', icon, children }: { tone?: 'info' | 'ok' | 'error'; icon?: ReactNode; children: ReactNode }) {
  return <span className={cx('mk-f__note', `is-${tone}`)}>{icon}{children}</span>;
}

export function MasterTextarea({ className, ...rest }: ComponentProps<'textarea'>) {
  return <textarea {...rest} className={cx('mk-input mk-scrollbar', className)} />;
}

/** The shared MasterSelect with kit styling. */
export function MasterSelectField({ menuClassName, ...rest }: ComponentProps<typeof MasterSelect>) {
  return (
    <div className="mk-select">
      <MasterSelect {...rest} menuClassName={cx('mk-select-menu', menuClassName)} />
    </div>
  );
}

/** Price box: the currency picker and the amount in one frame. */
export function MasterPriceInput({ currency, currencies, onCurrency, ...rest }: InputHTMLAttributes<HTMLInputElement> & {
  currency: string; currencies: ComponentProps<typeof MasterSelect>['options']; onCurrency: (code: string) => void;
}) {
  return (
    <div className="mk-price">
      <MasterSelectField options={currencies} value={currency} onChange={v => { if (v) onCurrency(v); }} />
      <input inputMode="decimal" autoComplete="off" {...rest} />
    </div>
  );
}

/** `iconStart`: the calendar icon before the date, and no clear button (for a required date). */
export function MasterDateField({ iconStart, ...props }: ComponentProps<typeof MasterDatePicker> & { iconStart?: boolean }) {
  return <div className={cx('mk-date', iconStart && 'is-start')}><MasterDatePicker {...props} /></div>;
}

/* ── File chooser ── */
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

export function MasterFile({ file, onPick, placeholder, existingPath, existingUrl, existingName, readOnly, imagesPdfOnly, types, maxMb = 2, noDelete, onReplace }: {
  file: File | null;
  onPick: (file: File | null) => void;
  placeholder?: string;
  /** Already-uploaded file (API path or full URL). */
  existingPath?: string;
  existingUrl?: string;
  existingName?: string;
  readOnly?: boolean;
  /** Images and PDF only, instead of documents. */
  imagesPdfOnly?: boolean;
  /** Allowed extensions (['pdf', 'pem']) instead of documents; existingName alone then counts as an uploaded file. */
  types?: string[];
  maxMb?: number;
  noDelete?: boolean;
  /** Replace opens the page's own picker instead of the file dialog. */
  onReplace?: () => void;
}) {
  const toast = useToast();
  const kind = types
    ? { accept: types.map(t => `.${t}`).join(','), ext: new RegExp(`\\.(${types.join('|')})$`, 'i'), mime: null, label: types.join(' / ').toUpperCase() }
    : imagesPdfOnly ? IMAGES_PDF : DOCS;

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0] ?? null;
    if (!picked) { onPick(null); return; }
    const reject = (title: string, body: string) => { toast.error(title, body); e.target.value = ''; };
    if (DENY_EXT.test(picked.name)) return reject('Unsafe file type blocked', `${picked.name} — executable / script files are not allowed`);
    if (!(picked.type && kind.mime?.test(picked.type)) && !kind.ext.test(picked.name)) return reject('Unsupported file', `Only ${kind.label} files are allowed`);
    if (picked.size > maxMb * 1024 * 1024) return reject('File too large', `${picked.name} exceeds the ${maxMb} MB limit`);
    onPick(picked);
  };

  const hasFile = !!file || !!existingPath || !!existingUrl || (!!types && !!existingName);
  if (!hasFile) {
    return (
      <div className="mk-file">
        {!readOnly && <input type="file" className="mk-file__input" accept={kind.accept} onChange={onChange} />}
        <span className="mk-file__icon"><i className="ri-upload-2-line" /></span>
        <span className="mk-file__text">{readOnly ? 'No files attached' : (placeholder ?? `Choose file (${types ? kind.label : DOCS.label}, max ${maxMb} MB)`)}</span>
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
