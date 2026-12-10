/* Supplier wizard UI pieces shared by the Add / Edit Supplier wizard and its KYC popups: line
   icons, section cards, file chips, the upload field and its file rules, the KYC table wrapper,
   date / expiry helpers and the popup shell. Moved out of AddVendorModal.tsx as is. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  MasterPopupCard, MasterPopupTableBox, MasterPopupEmpty, MasterTable, type MasterColumn,
} from '../../../../components/master-kit';
import { useIsClipped } from '../../../../components/ui/DataTable';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import AttachPicker from '../../procurement-management/sourcing-tracker/AttachPicker';
import { downloadFile } from '../../../../utils/downloadFile';
import { FORM_NOTE, MAP_ROW_ICO, MapFormFrame } from './supplier-map-kit';

/** A form's field errors, by the form's own field keys. */
export type FieldErrs = Record<string, string>;

/* Wizard frame icons (Figma supplierModalShell / renderSupplierStage). */
export const svwSvg = (d: ReactNode, size: number, width = 2.2) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
export const SVW_ICO = {
  addUser: svwSvg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></>, 22),
  bank: svwSvg(<path d="M3 21h18M5 21V10M19 21V10M9 21v-6h6v6M12 3l9 5H3z" />, 22),
  bankSm: svwSvg(<path d="M3 21h18M5 21V10M19 21V10M9 21v-6h6v6M12 3l9 5H3z" />, 14),
  pin: svwSvg(<><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>, 14),
  docSearch: svwSvg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><circle cx="11.5" cy="14.5" r="2.5" /><line x1="13.3" y1="16.3" x2="15" y2="18" /></>, 22),
  docSearchSm: svwSvg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><circle cx="11.5" cy="14.5" r="2.5" /><line x1="13.3" y1="16.3" x2="15" y2="18" /></>, 14),
  flag: svwSvg(<><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></>, 14),
  phone: svwSvg(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />, 11),
  mail: svwSvg(<><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22,6 12,13 2,6" /></>, 11),
  addUserSm: svwSvg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></>, 14),
  building: svwSvg(<><path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-4" /><path d="M9 9v.01M9 12v.01M9 15v.01M9 18v.01" /></>, 18, 2),
  shield: svwSvg(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>, 18, 2),
  check: svwSvg(<polyline points="20 6 9 17 4 12" />, 18, 2.6),
  idCard: svwSvg(<><rect x="4" y="3" width="16" height="18" rx="2" /><line x1="8" y1="8" x2="16" y2="8" /><line x1="8" y1="12" x2="16" y2="12" /><line x1="8" y1="16" x2="12" y2="16" /></>, 12),
  user: svwSvg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>, 12),
  clip: svwSvg(<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />, 14),
  tag: svwSvg(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>, 14),
  close: svwSvg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 16, 2.6),
  /* Save (floppy disk), as on the Customer / Consignee form's Save & Next. */
  save: svwSvg(<><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v13a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" /></>, 15),
  chevL: svwSvg(<polyline points="15 18 9 12 15 6" />, 14, 2.4),
  chevR: svwSvg(<polyline points="9 18 15 12 9 6" />, 14, 2.4),
  chevD: svwSvg(<polyline points="6 9 12 15 18 9" />, 10, 2.8),
  tick: svwSvg(<polyline points="20 6 9 17 4 12" />, 10, 3.2),
  history: svwSvg(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><path d="M12 7v5l4 2" /></>, 14, 2.3),
  file: svwSvg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>, 14),
  cal: svwSvg(<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>, 14),
  upload: svwSvg(<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></>, 22),
};

/** A table's file cell (Figma sfContactList business card / bank proof): the file with View / Download,
    or a grey "Not attached". */
export function FileChip({ name, href, none = 'Not attached' }: { name: string; href: string; none?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!name) return <span className="svw-card svw-card--none">{none}</span>;
  const download = async () => {
    if (busy || !href) return;
    setBusy(true);
    try { await downloadFile(href, name); }
    catch { toast.error('Download failed', 'Could not download the file. Please try again.'); }
    finally { setBusy(false); }
  };
  return (
    <span className="svw-card" title={name}>
      <span className="svw-card__ico">{SVW_ICO.file}</span>
      <span className="svw-card__n">{name}</span>
      {href && (
        <span className="svw-card__acts">
          <a href={href} target="_blank" rel="noopener noreferrer" className="svw-card__b" aria-label={`View ${name}`}>{MAP_ROW_ICO.eye}</a>
          <button type="button" className="svw-card__b svw-card__b--dl" aria-label={`Download ${name}`} aria-busy={busy || undefined}
            disabled={busy} onClick={() => { void download(); }}>{MAP_ROW_ICO.down}</button>
        </span>
      )}
    </span>
  );
}

/** A form section (Figma whm-card + whm-sec) on the kit card: icon tile, uppercase title with its note on
    the same line (`stacked`: note under the title), an optional action on the right, then the fields. */
export function SectionCard(props: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  headerAction?: ReactNode;
  /** A count pill after the title (shown when above zero). */
  count?: number;
  stacked?: boolean;
  /** Grow to the bottom of a fill body (avm-body--fill), so a short table leaves no gap above the footer. */
  fill?: boolean;
  children: ReactNode;
}) {
  return (
    <MasterPopupCard icon={props.icon} title={props.title} count={props.count || undefined}
      sub={props.subtitle} subInline={!props.stacked} actions={props.headerAction} className={props.fill ? 'svw-fill' : undefined}>
      <div className="svw-sec-body">{props.children}</div>
    </MasterPopupCard>
  );
}
export const FILE_MAX_BYTES  = 2 * 1024 * 1024;

export const IMG_PDF_ACCEPT    = '.jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf';
export const IMG_PDF_LABEL     = 'JPG / JPEG / PNG / WEBP / PDF';
export const IMG_PDF_EXT_RE    = /\.(jpe?g|png|webp|pdf)$/i;
export const IMG_PDF_MIME_RE   = /^(image\/(jpe?g|png|webp)|application\/pdf)$/i;
export const FILE_DENY_EXT_RE = /\.(exe|bat|cmd|com|scr|msi|js|jse|vbs|vbe|ws[hf]?|ps1|psm1|jar|sh|app|apk|dll|deb|rpm|html?|svg|php|asp[x]?|jsp)$/i;

/** Wizard tables show this many rows; the rest scroll inside the table under its fixed header. */
export const WIZARD_TABLE_ROWS = 5;

/** A Stage 2 table (documents, bank, GST): the kit table in its box, or the card's empty line.
    A `false` column is left out (e.g. Actions on a read-only table). */
export function KycTable<R>(props: { rows: R[]; rowKey: (r: R) => string; empty: string; columns: (MasterColumn<R> | false)[] }) {
  if (!props.rows.length) return <MasterPopupEmpty>{props.empty}</MasterPopupEmpty>;
  return (
    <MasterPopupTableBox>
      <MasterTable<R> rows={props.rows} rowKey={props.rowKey} empty="" maxRows={WIZARD_TABLE_ROWS}
        columns={props.columns.filter((c): c is MasterColumn<R> => !!c)} />
    </MasterPopupTableBox>
  );
}

export const DMY_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDMY(iso?: string | null): string {
  if (!iso) return '—';
  const m = String(iso).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}-${DMY_MONTHS[parseInt(m[2], 10) - 1]}-${m[1]}`;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso) : `${String(d.getDate()).padStart(2, '0')}-${DMY_MONTHS[d.getMonth()]}-${d.getFullYear()}`;
}

/* Expiry chip tone (Figma sfDocBadges): an uploaded date is red once expired, amber within 90 days,
   green after that. Without an upload the segment's rule shows: N/A grey, Varies amber, other text teal. */
export type ExpiryTone = 'na' | 'info' | 'ok' | 'warn' | 'bad';
export const EXPIRY_WARN_DAYS = 90;
/** A date written in the document rule: "12/2026" (the end of that month), "31/12/2026" or "2026-12-31". */
export function ruleExpiryDate(rule: string): Date | null {
  const t = rule.trim();
  let m = t.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return new Date(Number(m[2]), Number(m[1]), 0, 23, 59, 59);   // day 0 of the next month = last day
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 23, 59, 59);
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59);
  return null;
}

/* Expiry pill tone (Figma): red once expired, yellow when it runs out within EXPIRY_WARN_DAYS, green after
   that - for an uploaded expiry date and for a date written in the rule ("12/2026"). */
export function expiryTone(uploadedIso?: string, rule?: string | null): ExpiryTone {
  const byDate = (d: Date): ExpiryTone => {
    const days = (d.getTime() - Date.now()) / 864e5;
    return days < 0 ? 'bad' : days <= EXPIRY_WARN_DAYS ? 'warn' : 'ok';
  };
  if (uploadedIso) {
    const d = new Date(uploadedIso);
    if (!isNaN(d.getTime())) return byDate(d);
  }
  if (!rule || /^n\/?a$/i.test(rule.trim())) return 'na';
  const ruleDate = ruleExpiryDate(rule);
  if (ruleDate) return byDate(ruleDate);
  return /^varies$/i.test(rule.trim()) ? 'warn' : 'info';
}

/** A document name cut to the column; the tooltip shows only when it is actually cut. */
export function ClippedName({ text }: { text: string }) {
  const ref = useRef<HTMLElement | null>(null);
  const cut = useIsClipped(ref, text);
  return (
    <Tooltip label={text} disabled={!cut}>
      <strong ref={ref} className="svw-doc-name">{text}</strong>
    </Tooltip>
  );
}

/** Image / PDF upload area (Figma): a dashed strip that opens Upload file / Take photo (AttachPicker);
    once a file is chosen it shows as a file chip with the table's action tiles - View, Replace, Delete. */
export const IMG_PDF_HINT = 'JPG, PNG, WEBP or PDF · max 2 MB';
/** A stored path's file name without the upload prefix ("1712__card.jpg" -> "card.jpg"). */
export const storedFileName = (path: string) => {
  const raw = path.split('/').pop() ?? '';
  return raw.includes('__') ? raw.slice(raw.indexOf('__') + 2) : raw;
};
export function UploadField(props: {
  file: File | null;
  existingUrl?: string;
  existingPath?: string;
  existingName?: string;
  onPick: (f: File | null) => void | Promise<void>;
  prompt: string;
  camera: { title: string; subject: string; namePrefix: string };
  noDelete?: boolean;
}) {
  const toast = useToast();
  const tileRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const hasFile = !!props.file || !!props.existingUrl || !!props.existingPath;
  // A picked file is viewed from a blob URL, released when the file changes or the field closes.
  const blobUrl = useMemo(() => (props.file ? URL.createObjectURL(props.file) : ''), [props.file]);
  useEffect(() => () => { if (blobUrl) URL.revokeObjectURL(blobUrl); }, [blobUrl]);
  const viewUrl = blobUrl || props.existingUrl || (props.existingPath ? resolveFileUrl(props.existingPath) : '');
  const fileName = props.file?.name || props.existingName || (props.existingPath ? storedFileName(props.existingPath) : '') || 'Attachment';
  const pick = (f: File) => {
    if (FILE_DENY_EXT_RE.test(f.name)) { toast.error('Unsafe file type blocked', `${f.name} — executable / script files are not allowed`); return; }
    if (!(f.type && IMG_PDF_MIME_RE.test(f.type)) && !IMG_PDF_EXT_RE.test(f.name)) { toast.error('Unsupported file', `Only ${IMG_PDF_LABEL} files are allowed`); return; }
    if (f.size > FILE_MAX_BYTES) { toast.error('File too large', `${f.name} exceeds the 2 MB limit`); return; }
    void props.onPick(f);
  };
  return (
    <>
      {hasFile ? (
        /* The attached file — same as the Customer / Consignee form: clip tile, name + "PNG · Attached",
           then View · Download · Replace · Remove. */
        <div ref={fileRef} className="svw-card svw-card--field svw-card--attached">
          <span className="svw-card__ico">{SVW_ICO.clip}</span>
          <span className="svw-card__info">
            <b className="svw-card__n" title={fileName}>{fileName}</b>
            <small>{(fileName.split('.').pop() || 'File').toUpperCase()} · Attached</small>
          </span>
          <div className="prd-lacts svw-card__acts2">
            {viewUrl && (
              <Tooltip label={`View ${fileName}`}>
                <a href={viewUrl} target="_blank" rel="noopener noreferrer" className="prd-lact" aria-label={`View ${fileName}`}>{MAP_ROW_ICO.eye}</a>
              </Tooltip>
            )}
            {viewUrl && (
              <Tooltip label={`Download ${fileName}`}>
                <a href={viewUrl} download={fileName} className="prd-lact" aria-label={`Download ${fileName}`}>{MAP_ROW_ICO.down}</a>
              </Tooltip>
            )}
            <Tooltip label="Replace">
              <button type="button" className="prd-lact" aria-label="Replace file" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)}>{MAP_ROW_ICO.reup}</button>
            </Tooltip>
            {!props.noDelete && (
              <Tooltip label="Remove">
                <button type="button" className="prd-lact" aria-label={`Remove ${fileName}`} onClick={() => { void props.onPick(null); }}>{MAP_ROW_ICO.bin}</button>
              </Tooltip>
            )}
          </div>
        </div>
      ) : (
        <button type="button" ref={tileRef} className="avm-doc-upload" onClick={() => setOpen(true)} aria-haspopup="menu" aria-expanded={open}>
          <span className="avm-doc-upload-ico"><i className="ri-upload-2-line" /></span>
          <span className="avm-doc-upload-txt"><b>{props.prompt}</b><small>{IMG_PDF_HINT}</small></span>
        </button>
      )}
      <AttachPicker anchorRef={hasFile ? fileRef : tileRef} open={open} onClose={close} accept={IMG_PDF_ACCEPT} onFile={pick} camera={props.camera} />
    </>
  );
}

/** The wizard's popups (Due Diligence / Owner KYC / Trade Licence / Bank / GST / Upload Document) on the
    shared Figma form frame (MapFormFrame): teal header, section cards, "Fields marked * are required",
    Cancel + Save. */
export function PopupShell(props: {
  title: string;
  icon: string | ReactNode;
  subtitle?: ReactNode;
  saveLabel?: string;
  footNote?: ReactNode;
  onClose: () => void;
  onSave: () => void | Promise<void>;
  children: ReactNode;
}) {
  return (
    <MapFormFrame
      wide
      title={props.title}
      sub={props.subtitle}
      icon={typeof props.icon === 'string' ? <i className={props.icon} aria-hidden /> : props.icon}
      saveLabel={props.saveLabel ?? 'Save'}
      note={props.footNote ?? FORM_NOTE.required}
      onClose={props.onClose}
      onSave={props.onSave}
    >
      {props.children}
    </MapFormFrame>
  );
}
