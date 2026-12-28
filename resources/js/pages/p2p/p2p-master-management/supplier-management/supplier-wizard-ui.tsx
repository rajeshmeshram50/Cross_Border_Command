/* Supplier form UI pieces: icons, section cards, upload field and file checks, KYC table, date / expiry helpers, popup shell, API field errors. */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import {
  MasterPopupCard, MasterPopupTableBox, MasterPopupEmpty, MasterTable, MasterIcon, type MasterColumn,
} from '../../../../components/master-kit';
import { useIsClipped } from '../../../../hooks/useIsClipped';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import AttachPicker from '../../procurement-management/sourcing-tracker/AttachPicker';
import { FORM_NOTE, MapFormFrame } from './supplier-map-kit';

/** A form's field errors, by the form's own field keys. */
export type FieldErrs = Record<string, string>;
/** A 422's field errors renamed to form keys ("x.0" counts as "x"); fields the form lacks are dropped. */
export const apiFieldErrors = (err: unknown, keys: Record<string, string>): FieldErrs => {
  const errors = (err as { response?: { data?: { errors?: Record<string, string[]> } } })?.response?.data?.errors ?? {};
  const out: FieldErrs = {};
  for (const [field, msgs] of Object.entries(errors)) {
    const key = keys[field] ?? keys[field.replace(/\.\d+$/, '')];
    if (key && msgs?.[0] && !out[key]) out[key] = msgs[0];
  }
  return out;
};

export const svwSvg = (d: ReactNode, size: number, width = 2.2) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
export const SVW_ICO = {
  building: svwSvg(<><path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-4" /><path d="M9 9v.01M9 12v.01M9 15v.01M9 18v.01" /></>, 18, 2),
  shield: svwSvg(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>, 18, 2),
  idCard: svwSvg(<><rect x="4" y="3" width="16" height="18" rx="2" /><line x1="8" y1="8" x2="16" y2="8" /><line x1="8" y1="12" x2="16" y2="12" /><line x1="8" y1="16" x2="12" y2="16" /></>, 12),
  cal: svwSvg(<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>, 14),
};

/** A form section on the kit card: icon tile, title + note (stacked: note below), optional action, fields. */
export function SectionCard(props: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  headerAction?: ReactNode;
  /** A count pill after the title (shown when above zero). */
  count?: number;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <MasterPopupCard icon={props.icon} title={props.title} count={props.count || undefined}
      sub={props.subtitle} subInline={!props.stacked} actions={props.headerAction}>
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

/** A Stage 2 table, or the card's empty line. A false column is left out. */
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

/* No upload: the segment's rule shows (N/A grey, Varies amber, other text teal). */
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

/* Expiry tone: red once expired, amber within EXPIRY_WARN_DAYS, else green; also for rule dates. */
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

export const IMG_PDF_HINT = 'JPG, PNG, WEBP or PDF · max 2 MB';
/** Why an image / PDF upload is refused (toast title + body), or null when it is fine. */
export function checkImgPdf(f: File): { title: string; body: string } | null {
  if (FILE_DENY_EXT_RE.test(f.name)) return { title: 'Unsafe file type blocked', body: `${f.name} — executable / script files are not allowed` };
  if (!(f.type && IMG_PDF_MIME_RE.test(f.type)) && !IMG_PDF_EXT_RE.test(f.name)) return { title: 'Unsupported file', body: `Only ${IMG_PDF_LABEL} files are allowed` };
  if (f.size > FILE_MAX_BYTES) return { title: 'File too large', body: `${f.name} exceeds the 2 MB limit` };
  return null;
}
export function UploadField(props: {
  file: File | null;
  existingName?: string;
  onPick: (f: File) => void | Promise<void>;
  prompt: string;
  camera: { title: string; subject: string; namePrefix: string };
  menuZ?: number;
}) {
  const toast = useToast();
  const tileRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLElement | null>(null);
  const hintRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const picked = props.file;
  const current = props.existingName;
  const name = picked ? picked.name : current ? 'Click to upload the new document' : props.prompt;
  const hint = picked ? 'Click to replace' : current ? `Current: ${current} · ${IMG_PDF_HINT}` : IMG_PDF_HINT;
  const nameCut = useIsClipped(nameRef, name);
  const hintCut = useIsClipped(hintRef, hint);
  const pick = (f: File) => {
    const refused = checkImgPdf(f);
    if (refused) { toast.error(refused.title, refused.body); return; }
    void props.onPick(f);
  };
  return (
    <>
      <button type="button" ref={tileRef} className={picked ? 'avm-doc-upload has-file' : 'avm-doc-upload'} onClick={() => setOpen(true)} aria-haspopup="menu" aria-expanded={open}>
        <span className="avm-doc-upload-ico">{picked ? MasterIcon.file(14, 2.2) : MasterIcon.upload(14, 2.2)}</span>
        <span className="avm-doc-upload-txt">
          <Tooltip label={name} disabled={!nameCut}><b ref={nameRef}>{name}</b></Tooltip>
          <Tooltip label={hint} disabled={!hintCut}><small ref={hintRef}>{hint}</small></Tooltip>
        </span>
      </button>
      <AttachPicker anchorRef={tileRef} open={open} onClose={close} accept={IMG_PDF_ACCEPT} onFile={pick} camera={props.camera} zIndex={props.menuZ} />
    </>
  );
}

/** The wizard's KYC popups on the shared MapFormFrame. */
export function PopupShell(props: {
  title: string;
  icon: string | ReactNode;
  subtitle?: ReactNode;
  saveLabel?: string;
  footNote?: ReactNode;
  className?: string;
  zIndex?: number;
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
      className={props.className}
      zIndex={props.zIndex}
      onClose={props.onClose}
      onSave={props.onSave}
    >
      {props.children}
    </MapFormFrame>
  );
}
