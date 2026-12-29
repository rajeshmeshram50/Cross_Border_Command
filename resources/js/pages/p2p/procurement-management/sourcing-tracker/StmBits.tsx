/* Cells and small fields shared by the Sourcing Target list and its popups: Master Kit pieces, plus the few the kit
   does not have (their styles are in stm.css). */
import { useRef, useState, type ReactNode } from 'react';
import {
  MasterDropzone, MasterIcon, MasterPopup, MasterPopupButton, MkBadge, MkClip, MkCodeChip, MkDash, MkEntity, MkId, MkLine,
  MkLineSep, MkPill, MkTag, type MkTone,
} from '../../../../components/master-kit';
import Tooltip from '../../../../components/ui/Tooltip';
import { useToast } from '../../../../contexts/ToastContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import type { Clarity, DraftProduct, ProductInfo, SourceType, TatState } from './data';
import { dmy, initials, inr, limitNum } from './format';
import { ATTACHMENT, attachmentName, downloadAttachment, openAttachment } from './upload';
import './stm.css';

export const productIcon = (p: Pick<ProductInfo, 'image'>) =>
  (p.image ? <img src={resolveFileUrl(p.image)} alt="" loading="lazy" decoding="async" /> : MasterIcon.box(null));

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
    <span className="stm-cell">
      <MkTag title={p.segment}>{p.segment}</MkTag>
      {p.segmentCode && <MkId>{p.segmentCode}</MkId>}
      {p.segmentReg && <MkPill tone={high ? 'crimson' : 'green'} dot>{high ? 'High' : 'Low'} Regulatory</MkPill>}
    </span>
  );
}

export const PriceCell = ({ p }: { p: Pick<DraftProduct, 'price' | 'uom'> }) =>
  (p.price ? <span className="stm-price"><b>{inr(p.price)}</b><small>per {p.uom || 'unit'}</small></span> : <MkPill tone="grey" dot>Not set</MkPill>);

/* ── Attachments ── */

/** File box: name with View, Download, Re-upload and Remove (those that are given). */
function FileCell({ name, onView, onDownload, onReplace, onRemove }: {
  name: string; onView?: () => void; onDownload?: () => void; onReplace?: (file: File) => void; onRemove?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const act = (label: string, icon: ReactNode, fn: () => void, cls: string) => (
    <Tooltip label={`${label} ${name}`}><button type="button" className={cls} aria-label={`${label} ${name}`} onClick={fn}>{icon}</button></Tooltip>
  );
  return (
    <span className="mk-filecell">
      <span className="mk-filecell__ico">{MasterIcon.file(null)}</span>
      <Tooltip label={name}><span className="mk-filecell__n">{name}</span></Tooltip>
      <span className="mk-filecell__acts">
        {onView && act('View', MasterIcon.eye(null), onView, 'mk-filecell__b')}
        {onDownload && act('Download', MasterIcon.download(null), onDownload, 'mk-filecell__b is-dark')}
        {onReplace && act('Re-upload', MasterIcon.replace(null), () => input.current?.click(), 'mk-filecell__b')}
        {onRemove && act('Remove', MasterIcon.x(12), onRemove, 'stm-file-rm')}
      </span>
      {onReplace && (
        <input ref={input} type="file" hidden accept={ATTACHMENT.types.map(t => `.${t}`).join(',')}
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onReplace(f); }} />
      )}
    </span>
  );
}

/** A product's attachment: the file, or an older target's link or text note. `brief`: the name only, a click opens it.
    `onReplace`: adds Re-upload, and keeps Download beside Remove. */
export function AttachmentCell({ c, name, brief, onReplace, onRemove }: { c?: Clarity; name: string; brief?: boolean; onReplace?: (file: File) => void; onRemove?: () => void }) {
  const toast = useToast();
  const [reading, setReading] = useState(false);
  if (!c) return brief ? <MkDash /> : <span className="stm-nofile" title="No attachment uploaded">{MasterIcon.clip(10, 2.4)}No Attachment</span>;
  if (c.type === 'text') {
    return (
      <>
        <MkBadge tone="teal" title="Read the note" onClick={() => setReading(true)}>{MasterIcon.file(11)}Note</MkBadge>
        {reading && (
          <MasterPopup size="narrow" formHeader className="mk-mt-pop stm" icon={MasterIcon.file(null)} title="Product Note" sub={name}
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
        <button type="button" className="mk-filecell stm-filebtn" onClick={run(openAttachment, 'open')}>
          <span className="mk-filecell__ico">{MasterIcon.file(null)}</span><span className="mk-filecell__n">{file}</span>
        </button>
      </Tooltip>
    );
  }
  return <FileCell name={file} onView={run(openAttachment, 'open')} onDownload={onRemove && !onReplace ? undefined : run(downloadAttachment, 'download')} onReplace={onReplace} onRemove={onRemove} />;
}

/** What is wrong with a picked file (title and detail), or null. */
const fileProblem = (file: File, types: string[], maxMb: number): [string, string] | null => {
  if (!types.includes(file.name.split('.').pop()?.toLowerCase() ?? '')) return ['Unsupported file', `Only ${types.join(', ').toUpperCase()} files are allowed.`];
  return file.size > maxMb * 1024 * 1024 ? ['File too large', `${file.name} is over ${maxMb} MB.`] : null;
};

/** Dashed "Click to upload" box that checks the file's type and size. `look`: in a product row, across a form, or a document card. */
export function UploadBox({ look, title, sub, types, maxMb, onPick }: {
  look: 'row' | 'wide' | 'card'; title: ReactNode; sub: string; types: string[]; maxMb: number; onPick: (file: File) => void;
}) {
  const toast = useToast();
  const take = (files: FileList) => {
    const file = files[0];
    const problem = fileProblem(file, types, maxMb);
    if (problem) toast.error(...problem);
    else onPick(file);
  };
  return <div className={`stm-up is-${look}`}><MasterDropzone multiple={false} accept={types} title={title} sub={sub} onFiles={take} /></div>;
}

/** The attachment field of a product. `replaceable`: a picked file also has Download and Re-upload. */
export function AttachmentField({ c, name, wide, replaceable, onChange }: { c?: Clarity; name: string; wide?: boolean; replaceable?: boolean; onChange: (c?: Clarity) => void }) {
  const toast = useToast();
  const replace = (file: File) => {
    const problem = fileProblem(file, ATTACHMENT.types, ATTACHMENT.maxMb);
    if (problem) toast.error(...problem);
    else onChange({ type: 'pdf', value: '', file });
  };
  const remove = () => onChange(undefined);
  if (c && c.type === 'pdf') return <div className={`stm-up is-${wide ? 'wide' : 'row'}`}><AttachmentCell c={c} name={name} onReplace={replaceable ? replace : undefined} onRemove={remove} /></div>;
  if (c) {
    return (
      <span className="mk-row"><AttachmentCell c={c} name={name} />
        <button type="button" className="stm-file-rm" aria-label="Remove attachment" title="Remove attachment" onClick={remove}>{MasterIcon.x(12)}</button>
      </span>
    );
  }
  return (
    <UploadBox look={wide ? 'wide' : 'row'} types={ATTACHMENT.types} maxMb={ATTACHMENT.maxMb} onPick={file => onChange({ type: 'pdf', value: '', file })}
      title={wide ? <>Click to upload <span>specification, drawing or reference</span></> : 'Click to upload'}
      sub={wide ? `PDF, JPG, PNG, DOC, XLS · up to ${ATTACHMENT.maxMb} MB · 1 file` : 'PDF, JPG, PNG, DOC or XLS'} />
  );
}

/** Target price box: "₹ INR", the amount, "/ Bag". */
export function TargetPriceInput({ value, uom, placeholder, label, onChange }: { value: string; uom: string; placeholder: string; label: string; onChange: (v: string) => void }) {
  return (
    <label className="stm-tp">
      <span>₹ INR</span>
      <input inputMode="decimal" autoComplete="off" placeholder={placeholder} aria-label={label} value={value} onChange={e => onChange(limitNum(e.target.value))} />
      <em>/ {uom || 'unit'}</em>
    </label>
  );
}

/* ── List cells ── */

const TAT: Record<TatState, { label: string; tone: MkTone }> = {
  done: { label: 'Completed', tone: 'green' }, ontrack: { label: 'On Track', tone: 'cyan' },
  soon: { label: 'Due Soon', tone: 'amber' }, overdue: { label: 'Overdue', tone: 'red' },
};
export const TatCell = ({ due, state }: { due: string; state: TatState }) => (
  <span className="stm-cell"><span className={`stm-val is-${state}`}>{MasterIcon.clock(12)}{dmy(due)}</span><MkPill tone={TAT[state].tone} dot>{TAT[state].label}</MkPill></span>
);

export const PersonCell = ({ name, role, none = '—' }: { name: string; role: string; none?: string }) => (name
  ? <MkEntity icon={initials(name)} title={name} fit><MkLine>{role}</MkLine></MkEntity>
  : <MkPill tone="grey" dot>{none}</MkPill>);

/** Sourcing progress: % ring, status, bar and "2 sourced · 1 pending". */
export function ProgressCell({ total, done, word = 'sourced' }: { total: number; done: number; word?: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  const state = total > 0 && done >= total ? 'done' : done ? 'going' : 'zero';
  return (
    <div className={`stm-pg is-${state}`} role="progressbar" aria-label="Sourcing progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <span className="stm-pg__ring" style={{ ['--p' as string]: `${pct}%` }}><span><b>{pct}</b><small>%</small></span></span>
      <span className="stm-pg__b">
        <MkPill tone={state === 'done' ? 'green' : state === 'going' ? 'cyan' : 'grey'} dot>{state === 'done' ? 'Completed' : state === 'going' ? 'In Progress' : 'Not Started'}</MkPill>
        <span className="stm-pg__bar"><i style={{ width: `${pct}%` }} /></span>
        <span className="stm-pg__lg"><span><i />{done} {word}</span><span className="is-left"><i />{total - done} pending</span></span>
      </span>
    </div>
  );
}
