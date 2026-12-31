import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterPopupButton } from '../../../components/master-kit';
import './ctcEsign.css';

const svg = (d: ReactNode, w = 2.2) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;

export const ESIGN_ICON = {
  send: svg(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>),
  doc: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  user: svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  org: svg(<><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="22" x2="9" y2="18" /><line x1="15" y1="22" x2="15" y2="18" /><line x1="8" y1="6" x2="8.01" y2="6" /><line x1="12" y1="6" x2="12.01" y2="6" /><line x1="16" y1="6" x2="16.01" y2="6" /><line x1="8" y1="10" x2="8.01" y2="10" /><line x1="12" y1="10" x2="12.01" y2="10" /><line x1="16" y1="10" x2="16.01" y2="10" /></>),
  clock: svg(<><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>),
  check: svg(<polyline points="20 6 9 17 4 12" />, 3),
  x: svg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 2.4),
  folder: svg(<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />),
  pen: svg(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>),
  info: svg(<><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>),
  history: svg(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><path d="M12 7v5l4 2" /></>),
  grip: svg(<><circle cx="9" cy="6" r="1" /><circle cx="15" cy="6" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="9" cy="18" r="1" /><circle cx="15" cy="18" r="1" /></>, 2.6),
  prev: svg(<polyline points="15 18 9 12 15 6" />, 2.4),
  next: svg(<polyline points="9 18 15 12 9 6" />, 2.4),
  loc: svg(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>),
  dl: svg(<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>),
  trash: svg(<><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></>),
  mail: svg(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>),
};

export const esignHead = (icon: ReactNode, title: string, sub: string, right?: ReactNode) => (
  <div className="esr-ph"><span className="esr-ph__ic">{icon}</span><div className="esr-ph__t"><b>{title}</b><small title={sub}>{sub}</small></div>{right}</div>
);

const skelLines = (n: number) => Array.from({ length: n }, (_, i) => <i key={i} />);
const sk = (cls: string) => <i className={`esr-sk ${cls}`} />;

export const SHEET_LOADER = (
  <div className="esr-sheet__ld" role="status" aria-label="Rendering preview">
    <div className="esr-skel" aria-hidden="true">
      <div className="esr-skel__hd"><i className="is-logo" /><span><i className="is-ttl" />{skelLines(2)}</span></div>
      <div className="esr-skel__two"><span>{skelLines(6)}</span><span>{skelLines(6)}</span></div>
      <div className="esr-skel__two"><span>{skelLines(3)}</span><span>{skelLines(3)}</span></div>
      <i className="is-bar" />
      <div className="esr-skel__rows">{skelLines(4)}</div>
      <div className="esr-skel__ft"><i className="is-qr" /><span>{skelLines(4)}</span><span>{skelLines(3)}</span></div>
    </div>
    <span className="esr-sheet__chip"><span className="mk-spin" aria-hidden="true" />Rendering preview…</span>
  </div>
);

const SHELL_CARDS = Array.from({ length: 6 }, (_, i) => (
  <div key={i} className="esr-hc">{sk('is-ic')}<span className="esr-hc__sk">{sk('is-s')}{sk('is-m')}{sk('is-s')}</span></div>
));

export function ESignShell({ kicker, zIndex, onClose }: { kicker: string; zIndex?: number; onClose: () => void }) {
  return createPortal(
    <div className="esr" style={zIndex ? { zIndex } : undefined} role="dialog" aria-modal="true" aria-busy="true" aria-label="Preparing e-signature request">
      <header className="esr-top">
        <span className="esr-top__ic">{ESIGN_ICON.send}</span>
        <div className="esr-top__t"><small>{kicker}</small><b>e-Signature Request</b></div>
        <div className="esr-hcs">{SHELL_CARDS}</div>
        <button type="button" className="esr-x" onClick={onClose} aria-label="Close">{ESIGN_ICON.x}</button>
      </header>
      <div className="esr-body">
        <section className="esr-pn">
          {esignHead(ESIGN_ICON.folder, 'Documents & Agreements', 'Select a document of this transaction')}
          <div className="esr-pn__b">{sk('is-card')}{sk('is-card is-tall')}</div>
        </section>
        <section className="esr-pn esr-pv">
          {esignHead(ESIGN_ICON.doc, 'Document Preview', 'Preparing the document…')}
          <div className="esr-pv__b"><div className="esr-pg"><span>Page 1</span></div><div className="esr-sheet">{SHEET_LOADER}</div></div>
        </section>
        <section className="esr-pn">
          {esignHead(ESIGN_ICON.pen, 'Signature Placement', 'Place signatory fields on the document')}
          <div className="esr-pn__b">{sk('is-hero')}{sk('is-card')}{sk('is-card is-tall')}</div>
        </section>
      </div>
      <footer className="esr-ft">
        <span className="esr-ft__n"><span>{ESIGN_ICON.info}<span>Preparing the documents and signing parties…</span></span></span>
        <MasterPopupButton onClick={onClose}>{ESIGN_ICON.x}Cancel</MasterPopupButton>
      </footer>
    </div>,
    document.body,
  );
}

export function ESignShellRelease({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 220);
    return () => clearTimeout(t);
  }, [onDone]);
  return null;
}
