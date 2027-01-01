import { MasterPopup, MasterPopupButton, MasterOriginCards, MasterOriginCard, MasterIcon } from '../../../../components/master-kit';
import { useEffect, useState } from 'react';
import '../../../sales/core-masters/PartyListKit.css';

/** Domestic / International chooser shown before "Add Supplier": the answer changes the form. Select, then Continue. */

export type SupplierScope = 'domestic' | 'international';

type Props = {
  onChoose: (scope: SupplierScope) => void;
  onClose: () => void;
  /* Defaults suit Add Supplier; a caller mapping an existing supplier overrides them. */
  title?: string;
  subtitle?: string;
  /** Kept for callers: popups never close on an outside click now, only from the close button. */
  noOutsideClose?: boolean;
  /* true: the detailed Add Supplier cards; other callers keep the compact cards. */
  detailed?: boolean;
  /** Extra class on the compact chooser's overlay, for a caller's own backdrop (e.g. over the Product popup). */
  overlayClassName?: string;
  /** Detailed chooser only: stack above a caller's own popup layer. */
  zIndex?: number;
};

const SCOPED_CSS = `
.supch-ov {
  /* This overlay renders outside the page wrapper, so inherit would fall back to the theme's Rubik. */
  font-family: var(--font-sans);
  position: fixed; inset: 0; z-index: 1090;
  display: flex; align-items: center; justify-content: center;
  padding: 20px; box-sizing: border-box;
  background: rgba(var(--sv-rgb-20-10-40, 20, 10, 40),.68);
  backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  animation: supchFade .18s ease;
}
@keyframes supchFade { from { opacity: 0 } to { opacity: 1 } }
@keyframes supchIn {
  from { opacity: 0; transform: translateY(16px) scale(.96) }
  to   { opacity: 1; transform: none }
}

.supch-box {
  background: #fff; border-radius: 22px;
  width: min(680px, calc(100vw - 28px)); max-height: calc(100vh - 44px);
  display: flex; flex-direction: column; overflow: hidden;
  box-shadow: 0 40px 100px -16px rgba(var(--sv-rgb-76-29-149, 76, 29, 149),.45), 0 0 0 1px rgba(var(--sv-rgb-167-139-250, 167, 139, 250),.25);
  animation: supchIn .28s cubic-bezier(.34,1.4,.64,1);
}

.supch-header {
  position: relative; overflow: hidden; padding: 22px 24px;
  background: linear-gradient(135deg,var(--sv-2e1065, #2e1065) 0%,var(--sv-4c1d95, #4c1d95) 35%,var(--sv-6d28d9, #6d28d9) 70%,var(--sv-7c3aed, #7c3aed) 100%);
}
.supch-header-pattern {
  position: absolute; inset: 0; pointer-events: none;
  background-image:
    radial-gradient(circle at 88% 15%, rgba(255,255,255,.14) 0%, transparent 45%),
    radial-gradient(circle at 10% 95%, rgba(255,255,255,.08) 0%, transparent 40%);
}
.supch-hrow { position: relative; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.supch-title-wrap { display: flex; align-items: center; gap: 14px; min-width: 0; }
.supch-hicon {
  width: 46px; height: 46px; border-radius: 14px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, rgba(255,255,255,.3), rgba(255,255,255,.08));
  backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
  box-shadow: 0 4px 14px rgba(0,0,0,.18), inset 0 1px 0 rgba(255,255,255,.35);
}
.supch-title { font-family: inherit; font-size: 18px; font-weight: 800; color: #fff; letter-spacing: -0.4px; margin: 0; line-height: 1.1; }
.supch-sub { font-family: inherit; font-size: 11.5px; color: rgba(255,255,255,.85); font-weight: 500; margin: 3px 0 0; }
.supch-close {
  width: 30px; height: 30px; border-radius: 9px; flex-shrink: 0;
  background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.2);
  color: #fff; display: flex; align-items: center; justify-content: center;
  cursor: pointer; transition: background .15s;
}
.supch-close:hover { background: rgba(255,255,255,.26); }

.supch-body { padding: 22px 24px 6px; background: var(--sv-fbfaff, #fbfaff); overflow-y: auto; }
.supch-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
@media (max-width: 560px) { .supch-grid { grid-template-columns: 1fr; } }

.supch-card {
  position: relative; overflow: hidden;
  display: flex; flex-direction: column; align-items: stretch; text-align: left; gap: 10px;
  border-radius: 16px; padding: 18px;
  border: 2px solid var(--sv-ece7fc, #ece7fc); background: #fff; cursor: pointer;
  font-family: inherit; width: 100%;
  transition: all .22s cubic-bezier(.34,1.4,.64,1);
}
.supch-card:hover { border-color: var(--sv-c4b5fd, #c4b5fd); box-shadow: 0 10px 28px -8px rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.22); transform: translateY(-3px); }
.supch-card:focus-visible { outline: 2px solid var(--sv-7c3aed, #7c3aed); outline-offset: 2px; }
.supch-card.is-selected {
  border-color: var(--sv-7c3aed, #7c3aed);
  background: linear-gradient(180deg,var(--sv-faf8ff, #faf8ff),var(--sv-f5f3ff, #f5f3ff));
  box-shadow: 0 12px 30px -10px rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.32), 0 0 0 4px rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.08);
  transform: translateY(-2px);
}
/* Soft radial bloom off the top-right corner, so a hovered card reads as live. */
.supch-glow {
  position: absolute; top: -35px; right: -35px; width: 130px; height: 130px;
  border-radius: 50%; pointer-events: none; opacity: 0; transition: opacity .3s;
  background: radial-gradient(circle, rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.16) 0%, transparent 70%);
}
.supch-card:hover .supch-glow, .supch-card.is-selected .supch-glow { opacity: 1; }
/* Corner tick, shown only on the chosen card. */
.supch-check {
  position: absolute; top: 12px; right: 12px; width: 22px; height: 22px;
  border-radius: 50%; background: #fff; border: 2px solid var(--sv-ddd6fe, #ddd6fe);
  display: flex; align-items: center; justify-content: center;
  color: transparent; opacity: 0; transform: scale(.6);
  transition: all .2s cubic-bezier(.34,1.56,.64,1);
}
.supch-card.is-selected .supch-check {
  background: linear-gradient(135deg,var(--sv-a78bfa, #a78bfa),var(--sv-7c3aed, #7c3aed)); border-color: transparent;
  color: #fff; opacity: 1; transform: scale(1);
  box-shadow: 0 3px 8px rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.4);
}
.supch-iconbox {
  width: 42px; height: 42px; border-radius: 12px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg,var(--sv-ede9fe, #ede9fe),var(--sv-c4b5fd, #c4b5fd)); color: var(--sv-7c3aed, #7c3aed);
  box-shadow: 0 4px 14px rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.22);
  transition: transform .22s cubic-bezier(.34,1.56,.64,1);
}
.supch-card:hover .supch-iconbox, .supch-card.is-selected .supch-iconbox { transform: scale(1.08) rotate(-3deg); }
.supch-card-title { font-family: inherit; font-size: 13.5px; font-weight: 600; color: var(--sv-1e1b4b, #1e1b4b); letter-spacing: -0.01em; }
.supch-card-desc { font-family: inherit; font-size: 11.5px; color: var(--sv-6b6485, #6b6485); font-weight: 500; line-height: 1.4; margin-top: -4px; }
.supch-divider { height: 1px; margin: 2px 0; background: linear-gradient(90deg, transparent, var(--sv-e9e4fb, #e9e4fb), transparent); }
.supch-pills { display: flex; gap: 5px; flex-wrap: wrap; }
.supch-pill {
  display: inline-flex; align-items: center; gap: 3px;
  font-family: inherit; font-size: 10px; font-weight: 600;
  padding: 4px 9px; border-radius: 999px;
  background: var(--sv-f5f3ff, #f5f3ff); color: var(--sv-7c3aed, #7c3aed); border: 1px solid var(--sv-ddd6fe, #ddd6fe);
}

.supch-footer { display: flex; justify-content: flex-end; gap: 10px; padding: 16px 24px 22px; background: var(--sv-fbfaff, #fbfaff); }
.supch-btn-cancel {
  font-family: inherit; font-size: 13px; font-weight: 600; color: var(--sv-6b6485, #6b6485);
  background: #fff; border: 1.5px solid var(--sv-e5e0f5, #e5e0f5); border-radius: 10px;
  height: 40px; padding: 0 18px; cursor: pointer; transition: all .15s;
}
.supch-btn-cancel:hover { background: var(--sv-f5f3ff, #f5f3ff); border-color: var(--sv-ddd6fe, #ddd6fe); }
.supch-btn-continue {
  display: inline-flex; align-items: center; gap: 7px;
  font-family: inherit; font-size: 13px; font-weight: 600; color: #fff;
  background: linear-gradient(135deg,var(--sv-a78bfa, #a78bfa),var(--sv-7c3aed, #7c3aed) 60%,var(--sv-6d28d9, #6d28d9));
  border: none; border-radius: 10px; height: 40px; padding: 0 18px; cursor: pointer;
  transition: all .18s; box-shadow: 0 6px 18px -4px rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.5);
}
.supch-btn-continue:hover { box-shadow: 0 8px 22px -4px rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.6); transform: translateY(-1px); }
.supch-btn-continue:disabled { background: var(--sv-e5e0f5, #e5e0f5); color: var(--sv-a9a0c9, #a9a0c9); cursor: not-allowed; box-shadow: none; transform: none; }

/* Dark: only the white surfaces are restated; the violet header and accents stay. */
[data-bs-theme="dark"] .supch-box,
[data-layout-mode="dark"] .supch-box { background: var(--vz-card-bg); }
[data-bs-theme="dark"] .supch-body, [data-bs-theme="dark"] .supch-footer,
[data-layout-mode="dark"] .supch-body, [data-layout-mode="dark"] .supch-footer { background: var(--vz-card-bg); }
[data-bs-theme="dark"] .supch-card,
[data-layout-mode="dark"] .supch-card { background: rgba(255,255,255,.03); border-color: var(--vz-border-color); }
[data-bs-theme="dark"] .supch-card.is-selected,
[data-layout-mode="dark"] .supch-card.is-selected { background: rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.16); border-color: var(--sv-8b5cf6, #8b5cf6); }
[data-bs-theme="dark"] .supch-card-title,
[data-layout-mode="dark"] .supch-card-title { color: var(--vz-heading-color, #fff); }
[data-bs-theme="dark"] .supch-card-desc,
[data-layout-mode="dark"] .supch-card-desc { color: var(--vz-body-color); }
[data-bs-theme="dark"] .supch-pill,
[data-layout-mode="dark"] .supch-pill { background: rgba(var(--sv-rgb-124-58-237, 124, 58, 237),.2); color: var(--sv-c4b5fd, #c4b5fd); border-color: rgba(var(--sv-rgb-167-139-250, 167, 139, 250),.32); }
[data-bs-theme="dark"] .supch-check,
[data-layout-mode="dark"] .supch-check { background: var(--vz-card-bg); border-color: rgba(var(--sv-rgb-167-139-250, 167, 139, 250),.35); }
[data-bs-theme="dark"] .supch-divider,
[data-layout-mode="dark"] .supch-divider { background: linear-gradient(90deg, transparent, rgba(var(--sv-rgb-167-139-250, 167, 139, 250),.28), transparent); }
[data-bs-theme="dark"] .supch-btn-cancel,
[data-layout-mode="dark"] .supch-btn-cancel { background: transparent; color: var(--vz-body-color); border-color: var(--vz-border-color); }
[data-bs-theme="dark"] .supch-btn-continue:disabled,
[data-layout-mode="dark"] .supch-btn-continue:disabled { background: rgba(255,255,255,.08); color: rgba(255,255,255,.35); }
`;

const DI = (d: React.ReactNode, size = 12) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
const D_ICO = {
  truck: DI(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>, 11),
  ship: DI(<><path d="M2 20c2 1 4 1 6 0s4-1 6 0 4 1 6 0" /><path d="M4 17l-1-5h18l-1 5" /><path d="M6 12V7h12v5" /><path d="M12 3v4" /></>, 11),
  arrow: DI(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>, 11),
  percent: DI(<><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></>),
};

type ScopeDetail = {
  tag: { label: string; icon: React.ReactNode };
  desc: string;
  flow: [string, string];
  rows: Array<{ icon: React.ReactNode; k: string; v: string }>;
  pills: string[];
};

const OPTIONS: Array<{
  key: SupplierScope;
  title: string;
  desc: string;
  pills: string[];
  icon: React.ReactNode;
  detail: ScopeDetail;
}> = [
  {
    key: 'domestic',
    title: 'Domestic Supplier',
    desc: 'Supplier registered and operating within India',
    pills: ['GST', 'PAN', 'Instant'],
    detail: {
      tag: { label: 'Local Purchase', icon: D_ICO.truck },
      desc: 'Supplier based in India — we purchase in ₹ with GST.',
      flow: ['Indian supplier', 'Purchase in India'],
      rows: [
        { icon: MasterIcon.dollar(12, 2.1), k: 'Currency', v: 'INR (₹)' },
        { icon: D_ICO.percent, k: 'GST', v: 'Charged on supplier invoice' },
        { icon: MasterIcon.file(12, 2.1), k: 'Tax ID', v: 'GST Number · PAN' },
      ],
      pills: ['Price in ₹', 'GST %', 'State & GST Code'],
    },
    icon: MasterIcon.home(),
  },
  {
    key: 'international',
    title: 'International Supplier',
    desc: 'Supplier registered and operating outside India',
    pills: ['Export Docs', 'Customs', 'Forex'],
    detail: {
      tag: { label: 'Import', icon: D_ICO.ship },
      desc: 'Supplier based outside India — we import in foreign currency.',
      flow: ['Overseas supplier', 'Import to India'],
      rows: [
        { icon: MasterIcon.dollar(12, 2.1), k: 'Currency', v: 'Foreign · USD, EUR, AED…' },
        { icon: D_ICO.percent, k: 'GST', v: 'Not charged by supplier' },
        { icon: MasterIcon.file(12, 2.1), k: 'Tax ID', v: 'TIN · supplier country' },
      ],
      pills: ['Price in Currency', 'Exchange Rate', 'INR Equivalent'],
    },
    icon: MasterIcon.globeAlt(21, 1.9),
  },
];

/* The detailed chooser (Supplier list) is the Master Kit's origin popup; the compact one stays. */
export default function SupplierScopeGate(props: Props) {
  return props.detailed ? <DetailedScopeGate {...props} /> : <CompactScopeGate {...props} />;
}

function DetailedScopeGate({ onChoose, onClose, title, subtitle, zIndex }: Props) {
  const [selected, setSelected] = useState<SupplierScope | null>(null);
  return (
    <MasterPopup size="form" width={820} zIndex={zIndex} className="mk-pop--plainhd pty-grad mk-std" title={title ?? 'Add Supplier'}
      sub={subtitle ?? <>Choose the supplier&rsquo;s origin to continue</>}
      icon={MasterIcon.userPlus(null, 2.1)}
      onClose={onClose}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary disabled={!selected} onClick={() => { if (selected) onChoose(selected); }}>Continue{D_ICO.arrow}</MasterPopupButton>
      </>}>
      <MasterOriginCards toneTags>
        {OPTIONS.map(opt => (
          <MasterOriginCard key={opt.key} kind={opt.key} icon={opt.icon} title={opt.title}
            tag={opt.detail.tag} desc={opt.detail.desc} flow={opt.detail.flow} rows={opt.detail.rows} pills={opt.detail.pills}
            selected={selected === opt.key} onSelect={() => setSelected(opt.key)} onPick={() => onChoose(opt.key)} />
        ))}
      </MasterOriginCards>
    </MasterPopup>
  );
}

function CompactScopeGate({ onChoose, onClose, title, subtitle, noOutsideClose, detailed, overlayClassName }: Props) {
  const [selected, setSelected] = useState<SupplierScope | null>(null);

  // Esc closes; the scroll lock must cover html as well as body, or the page scrolls behind.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);

    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKey);
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
    };
  }, [onClose]);

  return (
    <>
      <style>{SCOPED_CSS}</style>
      {/* Backdrop dismisses: nothing has been typed yet, so re-opening costs one click. */}
      <div className={`supch-ov${overlayClassName ? ` ${overlayClassName}` : ''}`}>
        <div className={`supch-box${detailed ? ' supch-box--detailed' : ''}`} role="dialog" aria-modal="true" aria-label="Choose supplier origin">
          <div className="supch-header">
            <div className="supch-header-pattern" />
            <div className="supch-hrow">
              <div className="supch-title-wrap">
                <div className="supch-hicon">
                  {MasterIcon.userPlus(21, 2.1, { stroke: '#fff' })}
                </div>
                <div>
                  <h3 className="supch-title">{title ?? 'Add Supplier'}</h3>
                  <p className="supch-sub">{subtitle ?? <>Choose the supplier&rsquo;s origin to continue</>}</p>
                </div>
              </div>
              <button type="button" className="supch-close" onClick={onClose} aria-label="Close">
                {MasterIcon.x(13, 2.8)}
              </button>
            </div>
          </div>

          <div className="supch-body">
            <div className="supch-grid">
              {OPTIONS.map(opt => (
                /* A real button so the choice is keyboard-operable; aria-pressed carries the selected state. */
                <button
                  key={opt.key}
                  type="button"
                  className={`supch-card supch-card--${opt.key}${selected === opt.key ? ' is-selected' : ''}`}
                  aria-pressed={selected === opt.key}
                  onClick={() => setSelected(opt.key)}
                  /* Double-click commits. */
                  onDoubleClick={() => onChoose(opt.key)}
                >
                  <span className="supch-glow" />
                  <span className="supch-check">{MasterIcon.check(12, 3.2)}</span>
                  {detailed ? (
                    <>
                      <span className="supch-top">
                        <span className="supch-iconbox">{opt.icon}</span>
                        <span className="supch-tag">{opt.detail.tag.icon}{opt.detail.tag.label}</span>
                      </span>
                      <span className="supch-card-title">{opt.title}</span>
                      <span className="supch-card-desc">{opt.detail.desc}</span>
                      <span className="supch-flow"><span>{opt.detail.flow[0]}</span><i>{D_ICO.arrow}</i><span>{opt.detail.flow[1]}</span></span>
                      <span className="supch-rows">
                        {opt.detail.rows.map(r => (
                          <span className="supch-row" key={r.k}>
                            <span className="supch-row__i">{r.icon}</span>
                            <span className="supch-row__k">{r.k}</span>
                            <span className="supch-row__v">{r.v}</span>
                          </span>
                        ))}
                      </span>
                      <span className="supch-pills">{opt.detail.pills.map(p => <span className="supch-pill" key={p}>{p}</span>)}</span>
                    </>
                  ) : (
                    <>
                      <span className="supch-iconbox">{opt.icon}</span>
                      <span className="supch-card-title">{opt.title}</span>
                      <span className="supch-card-desc">{opt.desc}</span>
                      <span className="supch-divider" />
                      <span className="supch-pills">
                        {opt.pills.map(p => (
                          <span className="supch-pill" key={p}>{MasterIcon.check(8, 3)}{p}</span>
                        ))}
                      </span>
                    </>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="supch-footer">
            <button type="button" className="supch-btn-cancel" onClick={onClose}>Cancel</button>
            <button
              type="button"
              className="supch-btn-continue"
              disabled={!selected}
              onClick={() => selected && onChoose(selected)}
            >
              Continue
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
