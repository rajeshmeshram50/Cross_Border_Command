/* Cells and small fields shared by the Sourcing Target list and its popups: Master Kit pieces, plus the few the kit
   does not have (their styles are in the kit's css, under mk-stm). */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import AttachPicker from '../../../../components/attach-picker/AttachPicker';
import {
  MasterDropzone, MasterIcon, MasterPopup, MasterPopupButton, MkBadge, MkClip, MkCodeChip, MkDash, MkEntity, MkId, MkLine,
  MkLineSep, MkPill, MkTag, type MkTone,
} from '../../../../components/master-kit';
import Tooltip from '../../../../components/ui/Tooltip';
import { useToast } from '../../../../contexts/ToastContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { tatLabel, type Clarity, type DraftProduct, type ProductInfo, type SourceType, type TatState } from './data';
import { dmy, initials, inr, limitNum } from './format';
import { ATTACHMENT, attachmentName, downloadAttachment, openAttachment } from './upload';

/** The product's image, or the box icon when it has none or its file cannot be loaded. */
function ProductImage({ src }: { src: string }) {
  const [broken, setBroken] = useState(false);
  return src && !broken ? <img src={resolveFileUrl(src)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : MasterIcon.box(null);
}
export const productIcon = (p: Pick<ProductInfo, 'image'>) => <ProductImage key={p.image} src={p.image} />;

/** Product Master: image, generic name, code, HSN and GST. Manual: "New Product • Not in Product Master". `taxLabel`: SAC for a service. */
export function ProductCell({ p, icon, taxLabel = 'HSN' }: { p: ProductInfo & { source?: SourceType }; icon?: ReactNode; taxLabel?: 'HSN' | 'SAC' }) {
  if (p.source === 'manual') {
    return (
      <MkEntity icon={MasterIcon.box(null)} title={p.name} fit>
        <MkLine><MkLine teal>New Product</MkLine><MkLineSep />Not in Product Master</MkLine>
      </MkEntity>
    );
  }
  return (
    <MkEntity icon={icon ?? productIcon(p)} title={p.name} fit>
      {p.generic && <MkLine teal icon={MasterIcon.tag(null)}><MkClip text={p.generic} max={42} /></MkLine>}
      <MkLine kv>
        {p.code && <MkCodeChip>{p.code}</MkCodeChip>}<em>{taxLabel}</em>{p.hsn || '—'}
        {p.gst != null && <><MkLineSep /><em>GST</em>{p.gst}%</>}
      </MkLine>
    </MkEntity>
  );
}

export function SegmentCell({ p }: { p: ProductInfo }) {
  if (!p.segment) return <MkDash />;
  const high = /^high/i.test(p.segmentReg);
  return (
    <span className="mk-stm-cell">
      <MkTag title={p.segment}>{p.segment}</MkTag>
      {p.segmentCode && <MkId>{p.segmentCode}</MkId>}
      {p.segmentReg && <MkPill tone={high ? 'crimson' : 'green'} dot>{high ? 'High' : 'Low'} Regulatory</MkPill>}
    </span>
  );
}

export const PriceCell = ({ p }: { p: Pick<DraftProduct, 'price' | 'uom'> }) =>
  (p.price ? <span className="mk-stm-price"><b>{inr(p.price)}</b><small>per {p.uom || 'unit'}</small></span> : <MkPill tone="grey" dot>Not set</MkPill>);

/** A list a form needs did not load. */
export const LoadFailed = ({ what, onRetry }: { what: string; onRetry: () => void }) => (
  <div className="mk-stm-fail" role="alert">{MasterIcon.warning(14)}<span>{what} could not be loaded. Check your connection.</span><button type="button" onClick={onRetry}>Try again</button></div>
);

/* ── Attachments ── */

/** What an upload takes. `subject`: what is photographed, shown in the camera window. */
type UploadRule = { types: string[]; maxMb: number; subject: string; onPick: (file: File) => void };

/** What is wrong with a picked file (title and detail), or null. */
const fileProblem = (file: File, types: string[], maxMb: number): [string, string] | null => {
  if (!types.includes(file.name.split('.').pop()?.toLowerCase() ?? '')) return ['Unsupported file', `Only ${types.join(', ').toUpperCase()} files are allowed.`];
  return file.size > maxMb * 1024 * 1024 ? ['File too large', `${file.name} is over ${maxMb} MB.`] : null;
};

/** The app's Upload file / Take photo menu for a button; a chosen file is checked for type and size. */
function useUploadMenu({ types, maxMb, subject, onPick }: UploadRule) {
  const toast = useToast();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const take = (file: File) => {
    const problem = fileProblem(file, types, maxMb);
    if (problem) toast.error(...problem);
    else onPick(file);
  };
  return {
    take,
    button: { ref, open, onToggle: () => setOpen(o => !o) },
    menu: <AttachPicker anchorRef={ref} open={open} onClose={close} accept={types.map(t => `.${t}`).join(',')} onFile={take}
      camera={{ title: `Take ${subject.toLowerCase()} photo`, subject, namePrefix: subject.toLowerCase().replace(/\s+/g, '-') }} />,
  };
}

function ReuploadButton({ name, rule }: { name: string; rule: UploadRule }) {
  const { button, menu } = useUploadMenu(rule);
  return (
    <>
      <Tooltip label={`Re-upload ${name}`}><button type="button" ref={button.ref} className="mk-filecell__b is-swap" aria-label={`Re-upload ${name}`} aria-haspopup="menu" aria-expanded={button.open}
        onClick={button.onToggle}>{MasterIcon.revert(null)}</button></Tooltip>
      {menu}
    </>
  );
}

/** File box: name with View, Download, Re-upload and Delete (those that are given). `note`: small line under the name. */
function FileCell({ name, note, onView, onDownload, replace, onRemove }: {
  name: string; note?: string; onView?: () => void; onDownload?: () => void; replace?: UploadRule; onRemove?: () => void;
}) {
  const act = (label: string, icon: ReactNode, fn: () => void, cls: string) => (
    <Tooltip label={`${label} ${name}`}><button type="button" className={cls} aria-label={`${label} ${name}`} onClick={fn}>{icon}</button></Tooltip>
  );
  return (
    <span className="mk-filecell">
      <span className="mk-filecell__ico">{replace ? MasterIcon.fileCheck(null) : MasterIcon.file(null)}</span>
      <Tooltip label={name}><span className="mk-filecell__n">{name}{note && <small>{note}</small>}</span></Tooltip>
      <span className="mk-filecell__acts">
        {onView && act('View', MasterIcon.eye(null), onView, 'mk-filecell__b')}
        {onDownload && act('Download', MasterIcon.download(null), onDownload, 'mk-filecell__b is-dark')}
        {replace && <ReuploadButton name={name} rule={replace} />}
        {onRemove && act('Delete', MasterIcon.trash(null), onRemove, 'mk-filecell__b is-del')}
      </span>
    </span>
  );
}

/** A product's attachment: the file, or an older target's link or text note. `brief`: the name only, a click opens it.
    In a form, `replace` and `onRemove` add Re-upload and Delete. */
export function AttachmentCell({ c, name, note, brief, replace, onRemove }: { c?: Clarity; name: string; note?: string; brief?: boolean; replace?: UploadRule; onRemove?: () => void }) {
  const toast = useToast();
  const [reading, setReading] = useState(false);
  if (!c) return brief ? <MkDash /> : <span className="mk-stm-nofile" title="No attachment uploaded">{MasterIcon.clip(10, 2.4)}No Attachment</span>;
  if (c.type === 'text') {
    return (
      <>
        <MkBadge tone="teal" title="Read the note" onClick={() => setReading(true)}>{MasterIcon.file(11)}Note</MkBadge>
        {reading && (
          <MasterPopup size="narrow" formHeader className="mk-mt-pop mk-stm" icon={MasterIcon.file(null)} title="Product Note" sub={name}
            onClose={() => setReading(false)} footer={<MasterPopupButton onClick={() => setReading(false)}>Close</MasterPopupButton>}>
            <div className="mk-mt-info__it"><span>Note</span><b><span className="mk-mt-pre">{c.value}</span></b></div>
          </MasterPopup>
        )}
      </>
    );
  }
  if (c.type === 'link') {
    // Only a web address is opened, never a "javascript:" one.
    return /^https?:\/\//i.test(c.value)
      ? <MkBadge tone="teal" title={c.value} onClick={() => window.open(c.value, '_blank', 'noopener,noreferrer')}>{MasterIcon.external(11)}Open link</MkBadge>
      : <MkClip text={c.value} />;
  }
  const file = attachmentName(c);
  const run = (fn: (x: Clarity) => Promise<void>, what: string) => () => { fn(c).catch(() => toast.error(`Couldn’t ${what} the file`, 'Please try again.')); };
  if (brief) {
    return (
      <Tooltip label={`View ${file}`}>
        <button type="button" className="mk-filecell mk-stm-filebtn" onClick={run(openAttachment, 'open')}>
          <span className="mk-filecell__ico">{MasterIcon.file(null)}</span><span className="mk-filecell__n">{file}</span>
        </button>
      </Tooltip>
    );
  }
  return <FileCell name={file} note={note} onView={run(openAttachment, 'open')} onDownload={run(downloadAttachment, 'download')} replace={replace} onRemove={onRemove} />;
}

/** Dashed "Click to upload" box: a click offers Upload file or Take photo, and a file can be dropped on it. `look`: in a product row, a small button, across a form, or a document card. */
export function UploadBox({ look, title, sub, ...rule }: UploadRule & { look: 'row' | 'button' | 'wide' | 'card'; title: ReactNode; sub?: string }) {
  const { take, button, menu } = useUploadMenu(rule);
  return <div className={`mk-stm-up is-${look}`}><MasterDropzone title={title} sub={sub} menu={button} onFiles={files => take(files[0])} />{menu}</div>;
}

/** The attachment field of a product. `button`: a small button with this text instead of the box. */
export function AttachmentField({ c, name, wide, button, onChange }: { c?: Clarity; name: string; wide?: boolean; button?: string; onChange: (c?: Clarity) => void }) {
  const rule: UploadRule = { ...ATTACHMENT, subject: 'Attachment', onPick: file => onChange({ type: 'pdf', value: '', file }) };
  const remove = () => onChange(undefined);
  if (c && c.type === 'pdf') return <div className={`mk-stm-up is-${wide ? 'wide' : 'row'}`}><AttachmentCell c={c} name={name} note={wide ? 'Uploaded' : undefined} replace={rule} onRemove={remove} /></div>;
  if (c) {
    return (
      <span className="mk-row"><AttachmentCell c={c} name={name} />
        <button type="button" className="mk-stm-file-rm" aria-label="Remove attachment" title="Remove attachment" onClick={remove}>{MasterIcon.x(12)}</button>
      </span>
    );
  }
  if (button) return <UploadBox look="button" {...rule} title={button} />;
  return (
    <UploadBox look={wide ? 'wide' : 'row'} {...rule}
      title={wide ? <>Click to upload <span>specification, drawing or reference</span></> : 'Click to upload'}
      sub={wide ? `PDF, JPG, PNG, WEBP, DOC, XLS · up to ${ATTACHMENT.maxMb} MB · 1 file` : 'PDF, image, DOC or XLS'} />
  );
}

/** Target price box: "₹ INR", the amount, "/ Bag". */
export function TargetPriceInput({ value, uom, placeholder, label, onChange }: { value: string; uom: string; placeholder: string; label: string; onChange: (v: string) => void }) {
  return (
    <label className="mk-stm-tp">
      <span>₹ INR</span>
      <input inputMode="decimal" autoComplete="off" placeholder={placeholder} aria-label={label} value={value} onChange={e => onChange(limitNum(e.target.value))} />
      <em>/ {uom || 'unit'}</em>
    </label>
  );
}

/* ── List cells ── */

const TAT_TONE: Record<TatState, MkTone> = { done: 'green', ontrack: 'cyan', soon: 'amber', overdue: 'red' };
export const TatCell = ({ due, state }: { due: string; state: TatState }) => (
  <span className="mk-stm-cell"><span className={`mk-stm-val is-${state}`}>{MasterIcon.clock(12)}{dmy(due)}</span><MkPill tone={TAT_TONE[state]} dot>{tatLabel(state)}</MkPill></span>
);

export const PersonCell = ({ name, role, none = '—' }: { name: string; role: string; none?: string }) => (name
  ? <MkEntity icon={initials(name)} title={name} fit>{role && <MkLine><MkClip text={role} max={18} /></MkLine>}</MkEntity>
  : <MkPill tone="grey" dot>{none}</MkPill>);

/** Sourcing progress: % ring, status, bar and "2 sourced · 1 pending". */
export function ProgressCell({ total, done, word = 'sourced' }: { total: number; done: number; word?: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  const state = total > 0 && done >= total ? 'done' : done ? 'going' : 'zero';
  return (
    <div className={`mk-stm-pg is-${state}`} role="progressbar" aria-label="Sourcing progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <span className="mk-stm-pg__ring" style={{ ['--p' as string]: `${pct}%` }}><span><b>{pct}</b><small>%</small></span></span>
      <span className="mk-stm-pg__b">
        <MkPill tone={state === 'done' ? 'green' : state === 'going' ? 'cyan' : 'grey'} dot>{state === 'done' ? 'Completed' : state === 'going' ? 'In Progress' : 'Not Started'}</MkPill>
        <span className="mk-stm-pg__bar"><i style={{ width: `${pct}%` }} /></span>
        <span className="mk-stm-pg__lg"><span><i />{done} {word}</span><span className="is-left"><i />{total - done} pending</span></span>
      </span>
    </div>
  );
}
