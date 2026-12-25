import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IC } from './ctcListKit';
import { MasterPopupButton, MkClip } from '../../../components/master-kit';

/** Header title, type line and footer title are cut at this many characters, with the full text in a tooltip. */
const CLIP = 40;
import './ctc.css';

const CLOSE = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

/** One hero card ("Counterparty", "Approval Rounds", …). `hot` = the white highlighted card. */
export function CtcDrawerTile({ icon, label, value, sub, hot }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; hot?: boolean }) {
  return (
    <div className={`ccd-c${hot ? ' is-st' : ''}`}>
      <span className="ccd-c__ic">{icon}</span>
      <div className="ccd-c__t"><small>{label}</small><b>{value}</b>{sub && <em>{sub}</em>}</div>
    </div>
  );
}

/**
 * Shared right-side drawer of the Case to Case screens (Share Responses / Clarifications, Rejection Remarks):
 * overlay + backdrop, scroll lock, Esc to close, teal hero header with cards, and the footer bar.
 * The body (everything between header and footer) is passed as children.
 */
export default function CtcDrawer(p: {
  label: string;
  className?: string;
  zIndex?: number;
  icon: ReactNode;
  code: string;
  title: string;
  eyebrow: string;
  meta?: string;
  /** Title above the code/eyebrow row instead of below it. */
  titleFirst?: boolean;
  state?: { cls?: string; text: string } | null;
  closeDisabled?: boolean;
  cards: ReactNode;
  cardsClassName?: string;
  footIcon: ReactNode;
  footSub: ReactNode;
  footActions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const closeRef = useRef(p.onClose);
  closeRef.current = p.onClose;
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.mk-pop-ov')) closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, []);

  const h3 = <h3><MkClip text={p.title || 'Untitled contract'} max={CLIP} /></h3>;
  return createPortal(
    <div className={`ccd-ov${p.className ? ` ${p.className}` : ''}`} style={p.zIndex ? { zIndex: p.zIndex } : undefined} role="dialog" aria-modal="true" aria-label={`${p.label} · ${p.code}`}>
      {/* A click outside does not close the drawer: only the × , Close or Esc do. */}
      <div className="ccd-bd" />
      <aside className="ccd">
        <header className="ccd-hero">
          <div className="ccd-deco"><i /><i /></div>
          <div className="ccd-top">
            <div className="ccd-ic"><span>{p.icon}</span><i /></div>
            <div className="ccd-t">
              {p.titleFirst && h3}
              <div className="ccd-eb">
                <span className="ccd-code">{IC.tag}{p.code}</span>
                <span className="ccd-eb__l">{p.eyebrow}</span>
                {p.meta && <><i /><span className="ccd-eb__l is-m"><MkClip text={p.meta} max={CLIP} /></span></>}
              </div>
              {!p.titleFirst && h3}
            </div>
            <div className="ccd-r">
              {p.state && <span className={`ccd-st${p.state.cls ? ` ${p.state.cls}` : ''}`}><i />{p.state.text}</span>}
              <button type="button" className="ccd-x" onClick={p.onClose} disabled={p.closeDisabled} aria-label="Close">{CLOSE}</button>
            </div>
          </div>
          <div className={`ccd-cards${p.cardsClassName ? ` ${p.cardsClassName}` : ''}`}>{p.cards}</div>
        </header>

        {p.children}

        <footer className="ccd-ft">
          <span className="ccd-ft__ic">{p.footIcon}</span>
          <div className="ccd-ft__t">
            <b>{p.code} · <MkClip text={p.title || 'Untitled contract'} max={CLIP} /></b>
            <small>{p.footSub}</small>
          </div>
          <MasterPopupButton onClick={p.onClose} disabled={p.closeDisabled}>Close</MasterPopupButton>
          {p.footActions}
        </footer>
      </aside>
    </div>,
    document.body,
  );
}
