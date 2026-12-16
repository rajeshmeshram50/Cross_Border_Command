import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import AttachPicker from '../../procurement-management/sourcing-tracker/AttachPicker';
import Tooltip from '../../../../components/ui/Tooltip';
import { MasterPopup } from '../../../../components/master-kit';
import { SVC_ICONS } from '../service-management/serviceIcons';
import './media-drop.css';

/* Image / attachment box for the Product and Service forms; place it inside the form's own field. */

type Camera = { title: string; subject: string; namePrefix: string };

type PickProps = {
  /** Upload menu: file types, and the Take photo screen's texts. */
  accept: string;
  camera: Camera;
  onPick: (files: File[]) => void;
};

const UPLOAD_ICO = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);
const STAR_ICO = (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
);
const x = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
);
const IMAGE_ICO = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>
);
const BIN_ICO = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
);

/** Enter / Space on the box itself (not on a button inside it) opens the upload menu. */
const toggleKeys = (toggle: () => void) => (e: KeyboardEvent<HTMLElement>) => {
  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); }
};

function EmptyDrop({ boxRef, open, toggle, hint, sub }: {
  boxRef: RefObject<HTMLDivElement | null>; open: boolean; toggle: () => void; hint: string; sub?: string;
}) {
  return (
    <div ref={boxRef} role="button" tabIndex={0} aria-haspopup="menu" aria-expanded={open}
      onClick={toggle} onKeyDown={toggleKeys(toggle)} className="apm-dropzone">
      <span className="apm-dropzone-ico">{UPLOAD_ICO}</span>
      <span className="apm-dropzone-txt">
        <b>{hint}</b>
        {sub && <small>{sub}</small>}
      </span>
    </div>
  );
}

export type MediaImage = { key: string; src?: string; name?: string };

/** Image thumbnails with set-main / remove, a "+N" tile opening all of them, and an Add tile. */
export function ImageDrop({ label, items, mainIndex = -1, mainSub, onRemove, onMakeMain, hint, sub, accept, camera, onPick }: PickProps & {
  /** Title of the all-images popup. */
  label: string;
  items: MediaImage[];
  /** The tile marked Main (-1: none). */
  mainIndex?: number;
  /** All-images popup subtitle while one image is the main one. */
  mainSub?: string;
  onRemove: (index: number) => void;
  onMakeMain?: (index: number) => void;
  hint: string;
  sub?: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const toggle = () => setPickOpen(o => !o);
  const [showAll, setShowAll] = useState(false);
  const total = items.length;
  useEffect(() => { if (!total) setShowAll(false); }, [total]);

  // As many 58px tiles (8px apart) as the row has room for; the last one turns into "+N".
  const trackRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(6);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () => setFit(Math.max(1, Math.floor((el.clientWidth + 8) / 66)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [total > 0]);
  const overflow = total > fit;
  const visible = overflow ? items.slice(0, Math.max(0, fit - 1)) : items;

  const stop = (e: { preventDefault(): void; stopPropagation(): void }) => { e.preventDefault(); e.stopPropagation(); };
  const tile = (it: MediaImage, i: number, inPopup: boolean): ReactNode => {
    const isMain = i === mainIndex;
    return (
      <span key={it.key} className={`${inPopup ? 'apm-imgmodal-chip' : 'apm-th'}${isMain ? ' is-main' : ''}`}>
        {it.src ? <img src={it.src} alt={it.name ?? ''} /> : <span className="apm-th-load" />}
        {isMain && <em>Main</em>}
        {!isMain && onMakeMain && (
          <Tooltip label="Set as main image">
            <button type="button" className="apm-th-star" aria-label="Set as main image" onClick={e => { stop(e); onMakeMain(i); }}>{STAR_ICO}</button>
          </Tooltip>
        )}
        <button type="button" className="apm-th-x" title="Remove image" aria-label="Remove image" onClick={e => { stop(e); onRemove(i); }}>
          {x(inPopup ? 10 : 9)}
        </button>
      </span>
    );
  };

  return (
    <>
      <AttachPicker anchorRef={boxRef} open={pickOpen} onClose={() => setPickOpen(false)} accept={accept} multiple onFiles={onPick} camera={camera} />
      {!total ? <EmptyDrop boxRef={boxRef} open={pickOpen} toggle={toggle} hint={hint} sub={sub} /> : (
        <div ref={boxRef} className="apm-dropzone has-imgs">
          <div className="apm-thumbs">
            <div className="apm-thumbs-track" ref={trackRef}>
              {visible.map((it, i) => tile(it, i, false))}
              {overflow && (
                <button type="button" className="apm-th apm-th-more" aria-label={`Show all ${total} images`} onClick={e => { stop(e); setShowAll(true); }}>
                  {items[visible.length].src ? <img src={items[visible.length].src} alt="" /> : <span className="apm-th-load" />}
                  <span className="apm-upload-more-badge">+{total - visible.length}</span>
                </button>
              )}
            </div>
            <div className="apm-thumbs-side">
              <span className="apm-th-add" title="Add more images" role="button" tabIndex={0} aria-haspopup="menu" aria-expanded={pickOpen}
                onClick={e => { e.stopPropagation(); toggle(); }} onKeyDown={toggleKeys(toggle)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                <small>Add</small>
              </span>
            </div>
          </div>
        </div>
      )}
      {showAll && (
        <MasterPopup size="narrow" width={760} zIndex={1200} title={label} icon={IMAGE_ICO}
          titleTag={<span className="apm-imgmodal-count">{total} image{total !== 1 ? 's' : ''}</span>}
          sub={mainIndex >= 0 ? mainSub : undefined}
          onClose={() => setShowAll(false)}>
          <div className="apm-imgmodal-grid">{items.map((it, i) => tile(it, i, true))}</div>
        </MasterPopup>
      )}
    </>
  );
}

export type MediaFile = {
  name: string;
  /** The line under the name: "53.1 KB · Ready to upload", "Saved". */
  meta?: string;
  /** View / Download as plain links… */
  href?: string;
  /** …or as handlers (a saved file that has to be fetched first). */
  onView?: () => void;
  onDownload?: () => void;
  /** Hides View (a file type the browser cannot show). */
  noView?: boolean;
};

/** One attachment with View / Download / Replace / Remove; the upload box when empty. */
export function FileDrop({ file, busy, onRemove, hint, sub, accept, camera, onPick }: PickProps & {
  file: MediaFile | null;
  /** The action still running: its button shows a spinner and every action waits. */
  busy?: 'view' | 'download' | null;
  onRemove: () => void;
  hint: string;
  sub?: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const toggle = () => setPickOpen(o => !o);
  const spin = <i className="ri-loader-4-line ri-spin apm-file-spin" aria-hidden="true" />;
  const act = (mode: 'view' | 'download', label: string, icon: ReactNode) => {
    if (!file) return null;
    const run = mode === 'view' ? file.onView : file.onDownload;
    return (
      <Tooltip label={label}>
        {file.href && !run
          ? <a className="apm-file-act" href={file.href} aria-label={label}
              {...(mode === 'view' ? { target: '_blank', rel: 'noopener noreferrer' } : { download: file.name || true })}>{icon}</a>
          : <button type="button" className="apm-file-act" aria-label={label} disabled={!!busy} onClick={run}>{busy === mode ? spin : icon}</button>}
      </Tooltip>
    );
  };

  return (
    <>
      <AttachPicker anchorRef={boxRef} open={pickOpen} onClose={() => setPickOpen(false)} accept={accept} multiple={false} onFiles={onPick} camera={camera} />
      {!file ? <EmptyDrop boxRef={boxRef} open={pickOpen} toggle={toggle} hint={hint} sub={sub} /> : (
        <div ref={boxRef} className="apm-dropzone is-file">
          <span className="apm-file-th" aria-hidden="true">{SVC_ICONS.clip}</span>
          <span className="apm-file-info">
            <Tooltip label={file.name}><b>{file.name}</b></Tooltip>
            {file.meta && <span>{file.meta}</span>}
          </span>
          <div className="apm-file-acts">
            {!file.noView && act('view', 'View file', SVC_ICONS.eye)}
            {act('download', 'Download file', SVC_ICONS.download)}
            <Tooltip label="Replace file">
              <button type="button" className="apm-file-act" aria-label="Replace file" aria-haspopup="menu" aria-expanded={pickOpen} onClick={toggle}>{SVC_ICONS.replace}</button>
            </Tooltip>
            <Tooltip label="Remove file">
              <button type="button" className="apm-file-act apm-file-act--del" aria-label="Remove file" onClick={onRemove}>{BIN_ICO}</button>
            </Tooltip>
          </div>
        </div>
      )}
    </>
  );
}
