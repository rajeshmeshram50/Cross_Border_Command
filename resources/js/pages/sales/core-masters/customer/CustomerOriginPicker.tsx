import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Tooltip from '../../../../components/ui/Tooltip';
import { useScrollLock } from '../../../../hooks/useScrollLock';

/* Add Customer — step 0: choose the customer's origin (prototype "Domestic / International Customer").
   Kept out of the AddCustomerModal chunk so the list page can show it instantly; the form (and its
   loading skeleton) only opens after Continue. */
export type CustomerOrigin = 'domestic' | 'international';

export default function CustomerOriginPicker({ forced = null, leadCurrency = null, onCancel, onContinue, party = 'customer' }: {
  forced?: CustomerOrigin | null; leadCurrency?: string | null; onCancel: () => void; onContinue: (o: CustomerOrigin) => void;
  /* 'consignee' — the Add Consignee wording (prototype consignee mode). */
  party?: 'customer' | 'consignee';
}) {
  const cons = party === 'consignee';
  const noun = cons ? 'consignee' : 'customer', Noun = cons ? 'Consignee' : 'Customer';
  const [sel, setSel] = useState<CustomerOrigin | null>(forced);
  useScrollLock(true, '.acm-och-box');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);
  const I = {
    home:  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>,
    globe: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1"><circle cx="12" cy="12" r="9.5"/><line x1="2.5" y1="12" x2="21.5" y2="12"/><path d="M12 2.5c2.6 2.6 4 6 4 9.5s-1.4 6.9-4 9.5c-2.6-2.6-4-6-4-9.5s1.4-6.9 4-9.5z"/></svg>,
    cur:   <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>,
    pct:   <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1"><line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg>,
    doc:   <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>,
    arrow: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>,
    check: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2"><polyline points="20 6 9 17 4 12"/></svg>,
    truck: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>,
    ship:  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M2 20c2 1 4 1 6 0s4-1 6 0 4 1 6 0"/><path d="M4 17l-1-5h18l-1 5"/><path d="M6 12V7h12v5"/><path d="M12 3v4"/></svg>,
  };
  const CARDS: Array<{ o: CustomerOrigin; ico: React.ReactNode; tag: string; tagIco: React.ReactNode; title: string; desc: string; flow: [string, string]; rows: Array<[React.ReactNode, string, string]>; pills: string[] }> = [
    { o: 'domestic', ico: I.home, tag: 'Local Sale', tagIco: I.truck, title: `Domestic ${Noun}`, desc: cons ? 'Consignee based in India — goods are delivered within India.' : 'Customer based in India — we sell in ₹ with GST.',
      flow: [`Indian ${noun}`, 'Sale in India'],
      rows: [[I.cur, 'Currency', 'INR (₹)'], [I.pct, 'GST', 'Charged on our tax invoice'], [I.doc, 'Tax ID', 'GST Number · PAN']],
      pills: ['Price in ₹', 'GST %', 'State & GST Code'] },
    { o: 'international', ico: I.globe, tag: 'Export', tagIco: I.ship, title: `International ${Noun}`, desc: cons ? 'Consignee based outside India — goods are exported and delivered abroad.' : 'Customer based outside India — we export and sell in foreign currency.',
      flow: [`Overseas ${noun}`, 'Export from India'],
      rows: [[I.cur, 'Currency', 'Foreign · USD, EUR, AED…'], [I.pct, 'GST', 'Zero-rated export · LUT / IGST'], [I.doc, 'Tax ID', `TIN · ${noun} country`]],
      pills: ['Price in Currency', 'Exchange Rate', 'INR Equivalent'] },
  ];
  return createPortal((
    <div className="acm-och-ov" onMouseDown={e => { if (e.target === e.currentTarget) onCancel(); }}>
      <style>{OCH_CSS}</style>
      <div className="acm-och-box" role="dialog" aria-modal="true" aria-label={`Add ${Noun}`}>
        <div className="acm-och-hd">
          <div className="acm-och-hd__ico"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.1"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg></div>
          <div className="acm-och-hd__mid">
            <h3>Add {Noun}</h3>
            <p>Choose the {noun}&rsquo;s origin to continue</p>
          </div>
          <button type="button" className="acm-och-x" onClick={onCancel} aria-label="Close">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div className="acm-och-bd">
          <div className="acm-och-grid">
            {CARDS.map(c => {
              const blocked = !!forced && forced !== c.o;
              const on = sel === c.o;
              const card = (
                <div
                  key={c.o}
                  role="radio"
                  aria-checked={on}
                  aria-disabled={blocked || undefined}
                  tabIndex={blocked ? -1 : 0}
                  className={`acm-och-card acm-och-card--${c.o}${on ? ' is-on' : ''}${blocked ? ' is-blocked' : ''}`}
                  onClick={() => { if (!blocked) setSel(c.o); }}
                  onKeyDown={e => { if (!blocked && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setSel(c.o); } }}
                >
                  <span className="acm-och-check">{I.check}</span>
                  <div className="acm-och-top"><span className="acm-och-iconbox">{c.ico}</span><span className="acm-och-tag">{c.tagIco}{c.tag}</span></div>
                  <div className="acm-och-t">{c.title}</div>
                  <div className="acm-och-d">{c.desc}</div>
                  <div className="acm-och-flow"><span>{c.flow[0]}</span><i>{I.arrow}</i><span>{c.flow[1]}</span></div>
                  <div className="acm-och-rows">
                    {c.rows.map(([ic, k, v]) => (
                      <div key={k} className="acm-och-row"><span className="acm-och-row__i">{ic}</span><span className="acm-och-row__k">{k}</span><span className="acm-och-row__v">{v}</span></div>
                    ))}
                  </div>
                  <div className="acm-och-pills">{c.pills.map(p => <span key={p}>{p}</span>)}</div>
                </div>
              );
              return blocked
                ? <Tooltip key={c.o} label={`This opportunity is priced in ${leadCurrency} — the ${noun} must be ${forced === 'domestic' ? 'based in India' : 'based outside India'}.`}>{card}</Tooltip>
                : card;
            })}
          </div>
        </div>
        <div className="acm-och-ft">
          <button type="button" className="acm-och-btn acm-och-btn--g" onClick={onCancel}>Cancel</button>
          <button type="button" className="acm-och-btn acm-och-btn--p" disabled={!sel} onClick={() => { if (sel) onContinue(sel); }}>
            Continue
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
          </button>
        </div>
      </div>
    </div>
  ), document.body);
}

const OCH_CSS = `
.acm-och-ov { position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; padding: 20px; background: radial-gradient(ellipse 80% 70% at 50% 45%, rgba(14,116,144,.34) 0%, rgba(8,47,73,.62) 60%, rgba(4,30,46,.74) 100%); backdrop-filter: blur(8px); animation: acmOchIn .16s ease-out; font-family: 'DM Sans', var(--font-sans, sans-serif); }
.acm-och-ov *, .acm-och-ov *::before, .acm-och-ov *::after { box-sizing: border-box; }
@keyframes acmOchIn { from { opacity: 0; } to { opacity: 1; } }
.acm-och-box { width: min(860px, 96vw); max-height: 92vh; overflow: auto; border-radius: 20px; background: var(--vz-card-bg, #fff); box-shadow: 0 30px 80px rgba(0,0,0,.4); scrollbar-width: thin; scrollbar-color: #22d3ee #e0f7fb; }
.acm-och-hd { display: flex; align-items: center; gap: 12px; padding: 18px 20px; background: radial-gradient(circle at 88% 15%, rgba(255,255,255,.14) 0%, transparent 45%), radial-gradient(circle at 10% 95%, rgba(255,255,255,.08) 0%, transparent 40%), linear-gradient(120deg, #0b4f63 0%, #0e7490 38%, #0891b2 70%, #22d3ee 100%); color: #fff; }
.acm-och-hd__ico { width: 44px; height: 44px; border-radius: 13px; display: inline-flex; align-items: center; justify-content: center; background: rgba(255,255,255,.16); }
.acm-och-hd__mid { flex: 1; }
.acm-och-hd h3 { margin: 0; font-size: 17px; font-weight: 800; color: #fff; }
.acm-och-hd p { margin: 2px 0 0; font-size: 12.5px; opacity: .85; }
.acm-och-x { width: 32px; height: 32px; border-radius: 10px; border: 1px solid rgba(255,255,255,.3); background: rgba(255,255,255,.14); color: #fff; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.acm-och-bd { padding: 16px; }
.acm-och-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.acm-och-card { position: relative; display: flex; flex-direction: column; gap: 0; padding: 16px 16px 14px; border-radius: 16px; border: 1.5px solid #e2eef2; background: #fff; cursor: pointer; transition: border-color .18s, box-shadow .18s, background .18s; outline: none; text-align: left; }
.acm-och-card:hover, .acm-och-card:focus-visible { border-color: #a5e4f0; box-shadow: 0 12px 24px -16px rgba(8,145,178,.55); }
.acm-och-card.is-on { border-color: #22d3ee; background: linear-gradient(135deg, #ecfeff, #fff); box-shadow: 0 0 0 3px rgba(34,211,238,.16); }
.acm-och-card.is-blocked { cursor: not-allowed; opacity: .5; filter: grayscale(.4); transform: none; box-shadow: none; }
.acm-och-check { position: absolute; top: 12px; right: 12px; width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; border: 0; color: #fff; background: linear-gradient(135deg, #22d3ee, #0891b2); box-shadow: 0 3px 8px rgba(8,145,178,.4); opacity: 0; transform: scale(.6); transition: opacity .2s, transform .2s cubic-bezier(.34,1.56,.64,1); }
.acm-och-card.is-on .acm-och-check { opacity: 1; transform: scale(1); }
.acm-och-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-right: 30px; margin-bottom: 12px; }
.acm-och-iconbox { width: 44px; height: 44px; border-radius: 13px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; background: #e0f7fb; border: 1px solid #c4ecf4; color: #0891b2; transition: transform .22s cubic-bezier(.34,1.56,.64,1); }
.acm-och-card:hover .acm-och-iconbox, .acm-och-card.is-on .acm-och-iconbox { transform: scale(1.08) rotate(-3deg); }
.acm-och-tag { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 9px; border-radius: 999px; font: 800 10px/1 'DM Sans', sans-serif; letter-spacing: .3px; text-transform: uppercase; background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; }
.acm-och-card--international .acm-och-tag { background: #eff6ff; border-color: #bfdbfe; color: #1d4ed8; }
.acm-och-t { font: 800 15px/1.2 'DM Sans', sans-serif; color: #0c2c3a; margin: 0 0 4px; }
.acm-och-d { font: 500 11.5px/1.45 'DM Sans', sans-serif; color: #64748b; margin: 0 0 10px; }
.acm-och-flow { display: flex; align-items: center; gap: 6px; padding: 7px 10px; margin-bottom: 10px; border-radius: 10px; background: linear-gradient(90deg, #f0fbfd, #f8fdfe); border: 1px dashed #bfe9f1; font: 700 10.5px/1 'DM Sans', sans-serif; color: #0e7490; }
.acm-och-flow span { padding: 0; background: none; }
.acm-och-flow i { color: #22c3dd; display: inline-flex; }
.acm-och-rows { display: flex; flex-direction: column; gap: 7px; padding: 10px 0; margin-bottom: 10px; border-top: 1px solid #eef3f6; border-bottom: 1px solid #eef3f6; }
.acm-och-row { display: grid; grid-template-columns: 22px 74px 1fr; align-items: center; gap: 6px; font: 500 11px/1.3 'DM Sans', sans-serif; }
.acm-och-row__i { width: 22px; height: 22px; border-radius: 7px; display: inline-flex; align-items: center; justify-content: center; background: #ecfeff; border: 1px solid #c4ecf4; color: #0891b2; }
.acm-och-row__k { color: #64748b; font-weight: 600; }
.acm-och-row__v { color: #0c2c3a; font-weight: 700; }
.acm-och-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.acm-och-pills span { height: 22px; padding: 0 9px; border-radius: 999px; display: inline-flex; align-items: center; font: 700 10px/1 'DM Sans', sans-serif; color: #0e7490; background: #fff; border: 1px solid #bfe9f1; }
.acm-och-ft { display: flex; justify-content: flex-end; gap: 10px; padding: 16px 24px; background: #fbfeff; border-top: 1px solid #e2f1f5; }
.acm-och-btn { display: inline-flex; align-items: center; gap: 7px; height: 40px; padding: 0 20px; border-radius: 12px; font: 700 12.5px/1 'DM Sans', sans-serif; cursor: pointer; transition: transform .18s, box-shadow .18s, background .15s; }
.acm-och-btn--g { border: 1px solid #e2e8f0; background: #fff; color: #475569; }
.acm-och-btn--g:hover { background: #f8fafc; }
.acm-och-btn--p { border: 0; color: #fff; font-weight: 800; padding: 0 22px; background: linear-gradient(135deg, #0b4f63, #0e7490 35%, #0891b2 70%, #22d3ee); box-shadow: 0 10px 24px -8px rgba(8,145,178,.65); }
.acm-och-btn--p:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 10px 20px -8px rgba(8,145,178,.8); }
.acm-och-btn--p:disabled { background: #e2eef2; color: #94a3b8; box-shadow: none; cursor: not-allowed; transform: none; }
[data-bs-theme="dark"] .acm-och-card { background: #0f2530; border-color: rgba(34,211,238,.18); }
[data-bs-theme="dark"] .acm-och-t, [data-bs-theme="dark"] .acm-och-row__v { color: #e5fbff; }
[data-bs-theme="dark"] .acm-och-rows { border-color: rgba(34,211,238,.14); }
[data-bs-theme="dark"] .acm-och-card.is-on { background: linear-gradient(135deg, rgba(34,211,238,.12), #0f2530); }
[data-bs-theme="dark"] .acm-och-flow { background: rgba(34,211,238,.06); border-color: rgba(34,211,238,.25); color: #67e8f9; }
[data-bs-theme="dark"] .acm-och-flow span, [data-bs-theme="dark"] .acm-och-pills span { background: rgba(34,211,238,.12); color: #67e8f9; border-color: transparent; }
[data-bs-theme="dark"] .acm-och-iconbox { background: rgba(34,211,238,.10); border-color: rgba(34,211,238,.25); color: #22d3ee; }
[data-bs-theme="dark"] .acm-och-ft { background: rgba(34,211,238,.04); border-top-color: rgba(34,211,238,.14); }
[data-bs-theme="dark"] .acm-och-btn--p:disabled { background: rgba(148,163,184,.18); color: #64748b; }
[data-bs-theme="dark"] .acm-och-btn--g { background: transparent; border-color: rgba(34,211,238,.3); color: #67e8f9; }
/* Header icon + close — prototype cpo-hd: white→teal tile with a teal icon, translucent close button */
.acm-och-hd__ico { width: 50px !important; height: 50px !important; flex: 0 0 50px !important; border-radius: 16px !important; display: flex !important; align-items: center !important; justify-content: center !important; color: #0891b2 !important; background: linear-gradient(145deg, #fff, #e0f7fb) !important; border: 0 !important; box-shadow: 0 10px 24px -8px rgba(0,0,0,.35), inset 0 -2px 0 rgba(8,145,178,.15) !important; }
.acm-och-hd__ico svg { stroke: #0891b2 !important; width: 22px; height: 22px; }
.acm-och-x { width: 40px !important; height: 40px !important; flex: 0 0 40px !important; border-radius: 10px !important; display: flex !important; align-items: center !important; justify-content: center !important; background: rgba(255,255,255,.16) !important; border: 1px solid rgba(255,255,255,.25) !important; color: #fff !important; box-shadow: none !important; }
.acm-och-x:hover { background: rgba(255,255,255,.28) !important; color: #fff !important; }
.acm-och-x svg { stroke: #fff !important; }
[data-bs-theme="dark"] .acm-och-hd__ico { background: linear-gradient(145deg, #e0f7fb, #a5f3fc) !important; color: #0e7490 !important; }
@media (max-width: 900px) { .acm-och-grid { grid-template-columns: 1fr; } }
/* Frame — same as the service master forms (mp-tealf): rounded, translucent white border + soft white ring. */
.acm-och-box { border-radius: 26px; border: 1px solid rgba(255,255,255,.7); background: linear-gradient(180deg, #f4fbfd 0%, #eef7fa 100%); box-shadow: 0 50px 120px -30px rgba(8,47,73,.7), 0 0 0 6px rgba(255,255,255,.12); }
[data-bs-theme="dark"] .acm-och-box { background: #0b1626; border-color: rgba(148,163,184,.22); box-shadow: 0 50px 120px -30px rgba(0,0,0,.8), 0 0 0 6px rgba(255,255,255,.05); }
/* Buttons — 40px like every form / pop-up button. */
.acm-och-btn { height: 40px !important; min-height: 40px !important; max-height: 40px !important; padding-top: 0 !important; padding-bottom: 0 !important; box-sizing: border-box !important; display: inline-flex !important; align-items: center !important; justify-content: center !important; }
`;
