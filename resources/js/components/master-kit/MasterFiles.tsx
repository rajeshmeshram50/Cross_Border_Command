/** MasterFiles: a drop area for several files and the list of files under it. One file per field is MasterFile. */
import { useState, type CSSProperties, type DragEvent, type ReactNode, type Ref } from 'react';
import { MasterIcon } from './MasterIcon';
import './MasterFiles.css';

/** Drop files or click to pick them. The page checks type, size and count in `onFiles`. */
export function MasterDropzone({ title, sub, accept, multiple = true, disabled, onFiles, menu, browse }: {
  title: ReactNode; sub?: ReactNode;
  /** Allowed extensions, e.g. ['pdf', 'png']. */
  accept?: string[]; multiple?: boolean; disabled?: boolean;
  onFiles: (files: FileList) => void;
  /** A click opens this menu (AttachPicker's Upload file / Take photo) instead of the file window; dropping a file still works. */
  menu?: { ref: Ref<HTMLButtonElement>; open: boolean; onToggle: () => void };
  /** Shows a Browse button at the end of the box; 'plain' has no icon. */
  browse?: boolean | 'plain';
}) {
  const [over, setOver] = useState(false);
  const box = {
    className: `mk-drop${over ? ' is-over' : ''}${disabled ? ' is-off' : ''}`,
    onDragOver: (e: DragEvent) => { e.preventDefault(); if (!disabled) setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); if (!disabled && e.dataTransfer.files.length) onFiles(e.dataTransfer.files); },
  };
  const face = <>
    <span className="mk-drop__ico">{MasterIcon.upload(16)}</span>
    <span className="mk-drop__t"><b>{title}</b>{sub && <small>{sub}</small>}</span>
    {browse && <span className="mk-drop__go">{browse !== 'plain' && MasterIcon.clip(13)}Browse</span>}
  </>;
  if (menu) {
    return <button type="button" {...box} ref={menu.ref} disabled={disabled} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.onToggle}>{face}</button>;
  }
  return (
    <label {...box}>
      <input type="file" multiple={multiple} disabled={disabled} accept={accept?.map(x => `.${x}`).join(',')}
        onChange={e => { if (e.target.files?.length) onFiles(e.target.files); e.target.value = ''; }} />
      {face}
    </label>
  );
}

/** Grid of MasterFileRow. */
export function MasterFileList({ children }: { children: ReactNode }) {
  return <div className="mk-files">{children}</div>;
}

const KINDS: [RegExp, string, string][] = [
  [/\.(png|jpe?g|gif|webp)$/i, 'IMG', '#7c3aed'], [/\.pdf$/i, 'PDF', '#e11d48'], [/\.(xlsx?|csv)$/i, 'XLS', '#059669'], [/\.docx?$/i, 'DOC', '#2563eb'],
];

/** One file: a type tile (from the name), the name, a small line and its buttons (MasterIconButton). */
export function MasterFileRow({ name, meta, actions }: { name: string; meta?: ReactNode; actions?: ReactNode }) {
  const [, tag, color] = KINDS.find(([re]) => re.test(name)) ?? [null, 'FILE', '#0e7490'];
  return (
    <div className="mk-filerow" style={{ '--mk-fc': color } as CSSProperties}>
      <span className="mk-filerow__k">{tag}</span>
      <span className="mk-filerow__t"><b title={name}>{name}</b>{meta && <small>{meta}</small>}</span>
      {actions}
    </div>
  );
}
