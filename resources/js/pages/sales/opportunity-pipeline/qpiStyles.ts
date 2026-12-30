const HD = '.mk-vw-hd:has(> .mk-vw-hwrap > .qpi-hd-refs)';

export const QPI_CSS = `
${HD} { display: flex; align-items: center; gap: 14px; padding: 18px 22px; }
${HD} > .mk-vw-hd__top { display: contents; }
${HD} :is(.mk-vw-hd__ico, .mk-vw-hd__t, .mk-vw-x) { position: relative; z-index: 1; }
${HD} .mk-vw-hd__t { flex: 0 0 auto; }
${HD} .mk-vw-hd__id { display: none; }
${HD} .mk-vw-hd__l2 { margin-top: 4px; }
${HD} .mk-vw-hd__cat { align-items: center; color: rgba(255,255,255,.88); font-weight: 600; letter-spacing: .01em; white-space: nowrap; }
${HD} .mk-vw-hd__cat::before { content: ""; flex-shrink: 0; width: 6px; height: 6px; border-radius: 50%; background: #67e8f9; box-shadow: 0 0 0 3px rgba(103,232,249,.25); }
${HD} .mk-vw-hwrap { display: block; min-width: 0; margin: 0 0 0 auto; }
${HD} .mk-vw-x { order: 1; }
.qpi-hd-refs { display: flex; align-items: stretch; gap: 8px; overflow-x: auto; scrollbar-width: none; }
.qpi-hd-refs::-webkit-scrollbar { display: none; }
.qpi-hd-ref { box-sizing: border-box; display: flex; flex-shrink: 0; align-items: center; gap: 10px; max-width: 240px; min-height: 52px; padding: 8px 14px 8px 8px; border: 1px solid rgba(255,255,255,.28); border-radius: 14px; background: rgba(255,255,255,.12); box-shadow: inset 0 1px 0 rgba(255,255,255,.18); backdrop-filter: blur(6px); }
.qpi-hd-ref > div { display: flex; flex-direction: column; justify-content: center; gap: 2px; min-width: 0; }
.qpi-hd-ref__ic { flex-shrink: 0; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; background: #fff; color: #0e7490; box-shadow: 0 4px 10px -4px rgba(0,0,0,.25); }
.qpi-hd-ref small { font: 800 8.5px/11px 'DM Sans', system-ui, sans-serif; letter-spacing: .09em; text-transform: uppercase; color: rgba(255,255,255,.72); }
.qpi-hd-ref :is(b, em) { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.qpi-hd-ref b { font: 800 13px/16px 'DM Sans', system-ui, sans-serif; color: #fff; }
.qpi-hd-ref em { font: 600 10px/12px 'DM Sans', system-ui, sans-serif; font-style: normal; color: rgba(255,255,255,.72); }
.qpi-cur { display: inline-flex; align-items: center; gap: 9px; width: 126px; max-width: 100%; padding: 6px 12px 6px 6px; border: 1px solid #d7eef4; border-radius: 11px; background: #f4fcfe; text-align: left; vertical-align: middle; }
.qpi-cur__ico { flex: 0 0 30px; width: 30px; height: 30px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(180deg, rgba(255,255,255,.18), transparent) top / 100% 50% no-repeat, var(--mk-grad-btn); box-shadow: 0 2px 6px -1px rgba(8,145,178,.35); }
.qpi-cur__ico svg { width: 15px; height: 15px; }
.qpi-cur__b { display: flex; flex: 1 1 auto; flex-direction: column; gap: 8px; min-width: 0; line-height: 1.25; }
.qpi-cur__b b { font-size: 11.5px; font-weight: 800; color: #0c2c3a; }
.qpi-cur__b span { overflow: hidden; font-size: 10.5px; font-weight: 400; color: #6a869c; white-space: nowrap; text-overflow: ellipsis; }
[data-bs-theme="dark"] .qpi-cur { border-color: rgba(34,211,238,.22); background: rgba(255,255,255,.03); }
[data-bs-theme="dark"] .qpi-cur__b b { color: #e2e8f0; }
[data-bs-theme="dark"] .qpi-cur__b span { color: #94a3b8; }
.qpi-thsub { display: block; margin-top: 3px; font-size: 8.5px; font-weight: 700; letter-spacing: .06em; opacity: .7; }

.qpi-send-spin {
  display: inline-block; width: 11px; height: 11px;
  border: 2px solid rgba(255,255,255,.45); border-top-color: #fff;
  border-radius: 50%; animation: qpi-send-spin-rot .6s linear infinite;
}
@keyframes qpi-send-spin-rot { to { transform: rotate(360deg); } }

.qpi-moremenu {
  position: fixed; z-index: 9999;
  width: 340px; max-width: calc(100vw - 24px); padding: 8px; box-sizing: border-box;
  background: #fff; border: 1px solid #cfeef5; border-radius: 16px;
  box-shadow: 0 24px 48px -22px rgba(8,60,80,.45), 0 4px 12px -6px rgba(8,145,178,.2);
  font-family: var(--mk-font);
  animation: qpi-moremenu-in .14s ease-out;
}
@keyframes qpi-moremenu-in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.qpi-moremenu-hd { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; padding: 6px 8px 10px; border-bottom: 1px solid #edf5f8; color: #0891b2; }
.qpi-moremenu-hd svg { flex-shrink: 0; }
.qpi-moremenu-hd b { display: block; font-size: 11px; font-weight: 800; line-height: 1.2; letter-spacing: .8px; text-transform: uppercase; color: #0e7490; }
.qpi-moremenu-hd small { display: block; margin-top: 2px; font-size: 10.5px; font-weight: 500; line-height: 1.3; color: #6a869c; }
.qpi-moremenu-item { display: flex; align-items: center; gap: 11px; width: 100%; min-height: 52px; padding: 8px 10px; border: 0; border-radius: 11px; background: transparent; text-align: left; cursor: pointer; transition: background .12s; }
.qpi-moremenu-item:hover:not(:disabled) { background: #f0fcfe; }
.qpi-moremenu-item:disabled { opacity: .45; cursor: not-allowed; filter: grayscale(.6); }
.qpi-moremenu-ic { flex: 0 0 34px; width: 34px; height: 34px; border: 1px solid #c4ecf4; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; background: #ecfeff; color: #0891b2; }
.qpi-moremenu-item.is-ok .qpi-moremenu-ic { border-color: #a7f3d0; background: #ecfdf5; color: #047857; }
.qpi-moremenu-ic svg { width: 15px; height: 15px; }
.qpi-moremenu-t { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.qpi-moremenu-t b { font-size: 12.5px; font-weight: 700; line-height: 1.25; white-space: nowrap; color: #0f2b3d; }
.qpi-moremenu-t small { font-size: 10.5px; font-weight: 500; line-height: 1.3; color: #6a869c; }
.qpi-moremenu-sep { height: 1px; margin: 6px 8px; background: #edf5f8; }
.qpi-moremenu-spinner {
  width: 14px; height: 14px; border-radius: 50%;
  border: 2px solid rgba(8,145,178,.3); border-top-color: #0891b2;
  animation: qpi-moremenu-spin .7s linear infinite;
}
@keyframes qpi-moremenu-spin { to { transform: rotate(360deg); } }
[data-bs-theme="dark"] .qpi-moremenu { background: #0f1d26; border-color: rgba(34,211,238,.22); box-shadow: 0 24px 48px -20px rgba(0,0,0,.7); }
[data-bs-theme="dark"] .qpi-moremenu-hd { border-bottom-color: rgba(34,211,238,.14); color: #67e8f9; }
[data-bs-theme="dark"] .qpi-moremenu-hd b { color: #67e8f9; }
[data-bs-theme="dark"] :is(.qpi-moremenu-hd small, .qpi-moremenu-t small) { color: #94a3b8; }
[data-bs-theme="dark"] .qpi-moremenu-item:hover:not(:disabled) { background: rgba(34,211,238,.08); }
[data-bs-theme="dark"] .qpi-moremenu-ic { border-color: rgba(34,211,238,.25); background: rgba(34,211,238,.1); color: #67e8f9; }
[data-bs-theme="dark"] .qpi-moremenu-item.is-ok .qpi-moremenu-ic { border-color: rgba(16,185,129,.25); background: rgba(16,185,129,.1); color: #6ee7b7; }
[data-bs-theme="dark"] .qpi-moremenu-t b { color: #e2e8f0; }
[data-bs-theme="dark"] .qpi-moremenu-sep { background: rgba(34,211,238,.14); }

.qpi-drawer { flex: 0 0 auto; display: flex; flex-direction: column; gap: 8px; -webkit-user-select: text; user-select: text; }
.qpi-drawer > * { flex: 0 0 auto; }
.qpi-drawer.is-busy { pointer-events: none; user-select: none; opacity: .55; transition: opacity .15s ease; }

.qpi-box { position: relative; overflow: hidden; border: 1px solid var(--mk-line); border-radius: 16px; background: var(--mk-surface); font-family: 'DM Sans', system-ui, sans-serif; box-shadow: var(--mk-shadow-card); }
.qpi-box::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; z-index: 10; width: 4px; border-radius: 16px 0 0 16px; background: var(--mk-grad-accent); }
.qpi-box__hd { position: relative; overflow: hidden; display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 7px 12px; border-bottom: 1px solid var(--mk-line); background: var(--mk-grad-soft); cursor: pointer; user-select: none; }
.qpi-box__hd::before { content: ''; position: absolute; inset: 0; pointer-events: none; background-image: radial-gradient(ellipse at 10% 50%, rgba(103,232,249,.45) 0, transparent 50%), radial-gradient(ellipse at 90% 50%, rgba(34,211,238,.28) 0, transparent 55%); }
.qpi-box__hd::after { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%; pointer-events: none; background: linear-gradient(180deg, rgba(255,255,255,.5), transparent); }
.qpi-box__hd:focus-visible { outline: 0; box-shadow: inset 0 0 0 2px var(--mk-teal-400); }
.qpi-box.is-collapsed .qpi-box__hd { border-bottom-color: transparent; }
.qpi-box__ico { position: relative; z-index: 1; flex-shrink: 0; display: flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 11px; color: #fff; background: linear-gradient(180deg, rgba(255,255,255,.18), transparent) top / 100% 50% no-repeat, var(--mk-grad-btn); box-shadow: var(--mk-shadow-icon); }
.qpi-box__mid { position: relative; z-index: 1; flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.qpi-box__row { display: flex; align-items: center; gap: 9px; min-width: 0; }
.qpi-box__kick { flex-shrink: 0; color: var(--mk-label); font: 800 10px/1.2 'DM Sans', sans-serif; letter-spacing: .02em; white-space: nowrap; }
.qpi-box__sep { flex-shrink: 0; width: 1px; height: 13px; background: var(--mk-line); }
.qpi-box__title { min-width: 0; overflow: hidden; color: #0f2b3d; font: 800 13px/1.25 'DM Sans', sans-serif; letter-spacing: -.1px; white-space: nowrap; text-overflow: ellipsis; }
.qpi-box__sub { overflow: hidden; color: #5f7d8b; font: 500 11px/1.35 'DM Sans', sans-serif; white-space: nowrap; text-overflow: ellipsis; }
.qpi-box__end { position: relative; z-index: 1; flex-shrink: 0; display: flex; align-items: center; gap: 6px; }
.qpi-box__tg { flex-shrink: 0; display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; border: 1.5px solid rgba(8,145,178,.22); border-radius: 8px; background: rgba(255,255,255,.8); color: var(--mk-teal-600); box-shadow: 0 1px 4px rgba(8,145,178,.1), inset 0 1px 0 rgba(255,255,255,.9); transition: transform .24s cubic-bezier(.22,1,.36,1); }
.qpi-box.is-collapsed .qpi-box__tg { transform: rotate(-90deg); }
.qpi-box__bd { padding: 12px 16px 14px; background: var(--mk-grad-panel); }
.qpi-box.is-collapsed .qpi-box__bd { display: none; }
[data-bs-theme="dark"] .qpi-box__hd::before { opacity: .3; }
[data-bs-theme="dark"] .qpi-box__hd::after { background: linear-gradient(180deg, rgba(255,255,255,.05), transparent); }
[data-bs-theme="dark"] .qpi-box__title { color: #e2e8f0; }
[data-bs-theme="dark"] .qpi-box__sub { color: #94a3b8; }
[data-bs-theme="dark"] .qpi-box__tg { border-color: rgba(34,211,238,.3); background: rgba(34,211,238,.1); color: #67e8f9; box-shadow: none; }

.qpi-hpill { position: relative; z-index: 1; flex-shrink: 0; display: inline-flex; align-items: center; height: 24px; margin-right: 8px; padding: 0 10px; border: 1px solid #bfe9f1; border-radius: 999px; background: #ecfeff; color: #0e7490; font: 800 9.5px 'DM Sans', sans-serif; letter-spacing: .08em; text-transform: uppercase; }

.qpi-gref { position: relative; z-index: 1; flex-shrink: 0; display: flex; align-items: center; gap: 10px; margin-right: 6px; padding: 7px 14px 7px 7px; border: 1px solid #c9ebf2; border-radius: 12px; background: #fff; box-shadow: 0 2px 8px rgba(6,182,212,.1); }
.qpi-gref__ico { flex-shrink: 0; display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 9px; color: #fff; background: linear-gradient(135deg, #06b6d4, #0891b2); box-shadow: 0 3px 8px rgba(8,145,178,.45); }
.qpi-gref__txt { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.qpi-gref__l { font: 800 8.5px/1 'DM Sans', sans-serif; letter-spacing: .08em; text-transform: uppercase; color: #0e7490; white-space: nowrap; }
.qpi-gref__v { display: flex; align-items: center; gap: 8px; line-height: 1; white-space: nowrap; }
.qpi-gref__v b { font: 800 13px/1 'DM Sans', sans-serif; color: #0c2c3a; }
.qpi-gref__na { font: 500 11.5px/1 'DM Sans', sans-serif; color: #94a3b8; }
.qpi-gsttag { display: inline-flex; align-items: center; height: 18px; padding: 0 7px; border: 1px solid #a7f3d0; border-radius: 999px; background: #ecfdf5; color: #047857; font: 800 9px 'DM Sans', sans-serif; letter-spacing: .05em; }
.qpi-gsttag.is-igst { border-color: #bae6fd; background: #e0f2fe; color: #0369a1; }

.qpi-frozen { box-sizing: border-box; display: flex; align-items: center; gap: 8px; height: 42px; padding: 0 8px 0 14px; border: 1.5px solid #d9e8ee; border-radius: 12px; background: linear-gradient(180deg, #f4fafc, #ebf4f7); box-shadow: 0 1px 2px rgba(8,60,80,.04); cursor: not-allowed; }
.qpi-frozen__val { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; overflow: hidden; white-space: nowrap; font: 600 13px 'DM Sans', sans-serif; color: #33586a; }
.qpi-frozen__t { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.qpi-frozen__none { overflow: hidden; text-overflow: ellipsis; color: #9ab0bb; }
.qpi-frozen__sub { flex-shrink: 0; display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border: 1px solid #d6e8ef; border-radius: 6px; background: #fff; color: #0e7490; font: 800 10.5px 'DM Sans', sans-serif; }
.qpi-frozen__tag { flex-shrink: 0; display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; border: 1px solid #d3e3ea; border-radius: 7px; background: #e3eef3; color: #5f7c8b; font: 800 9px 'DM Sans', sans-serif; letter-spacing: .06em; }



.qpi-rel { display: inline-flex; align-items: center; gap: 4px; height: 18px; margin: -4px 0 -4px auto; padding: 0 7px 0 6px; border: 1px solid #a5e6f1; border-radius: 999px; background: #ecfeff; color: #0e7490; font: 800 9.5px/1 'DM Sans', sans-serif; letter-spacing: 0; text-transform: none; white-space: nowrap; }
.qpi-rel::before { content: ''; flex: 0 0 6px; width: 6px; height: 6px; border-radius: 50%; background: currentColor; box-shadow: 0 0 0 2.5px #cdeef5; }
.qpi-rel i { display: inline-flex; align-items: center; gap: 4px; font-style: normal; font-weight: 800; }
.qpi-rel i::before { content: ''; width: 3px; height: 3px; border-radius: 50%; background: currentColor; opacity: .6; }
.qpi-rel.is-eq { border-color: #a7f3d0; background: #ecfdf5; color: #047857; }
.qpi-rel.is-eq::before { box-shadow: 0 0 0 2.5px #bbf7d0; }

.qpi-terms { display: flex; flex-direction: column; gap: 8px; }
.qpi-terms__lbl { display: flex; align-items: center; gap: 4px; margin: 0; color: #45707f; font: 800 10px/1.2 'DM Sans', sans-serif; letter-spacing: .08em; text-transform: uppercase; }
.qpi-terms__ta { box-sizing: border-box; width: 100%; min-height: 200px; max-height: 420px; padding: 12px 14px; border: 1.5px solid #d6e8ef; border-radius: 12px; background: #fff; color: #0f2b3d; font: 500 13px/1.6 'DM Sans', sans-serif; resize: vertical; outline: 0; box-shadow: 0 1px 2px rgba(8,60,80,.04); transition: border-color .15s, box-shadow .15s, background .15s; scrollbar-width: thin; }
.qpi-terms__ta:hover { border-color: #a5dcea; }
.qpi-terms__ta:focus { border-color: #06b6d4; box-shadow: 0 0 0 3px rgba(6,182,212,.14); }
.qpi-terms__ta::placeholder { color: #9ab0bb; font-weight: 500; }
[data-bs-theme="dark"] .qpi-terms__lbl { color: #8fb1bf; }
[data-bs-theme="dark"] .qpi-terms__ta { border-color: rgba(148,163,184,.22); background: #0e1b24; color: #e2e8f0; box-shadow: none; }
[data-bs-theme="dark"] .qpi-terms__ta:hover { border-color: rgba(34,211,238,.35); }
[data-bs-theme="dark"] .qpi-terms__ta:focus { border-color: #22d3ee; box-shadow: 0 0 0 3px rgba(34,211,238,.16); }
[data-bs-theme="dark"] .qpi-terms__ta::placeholder { color: #64748b; }

[data-bs-theme="dark"] .qpi-rel { border-color: rgba(34,211,238,.3); background: rgba(34,211,238,.1); color: #67e8f9; }
[data-bs-theme="dark"] .qpi-rel::before { box-shadow: 0 0 0 2.5px rgba(34,211,238,.2); }
[data-bs-theme="dark"] .qpi-rel.is-eq { border-color: rgba(16,185,129,.3); background: rgba(16,185,129,.12); color: #6ee7b7; }
[data-bs-theme="dark"] .qpi-rel.is-eq::before { box-shadow: 0 0 0 2.5px rgba(16,185,129,.2); }

[data-bs-theme="dark"] .qpi-hpill { border-color: rgba(34,211,238,.3); background: rgba(34,211,238,.12); color: #67e8f9; }
[data-bs-theme="dark"] .qpi-gref { border-color: rgba(34,211,238,.25); background: #0e1b24; box-shadow: none; }
[data-bs-theme="dark"] .qpi-gref__l { color: #67e8f9; }
[data-bs-theme="dark"] .qpi-gref__v b { color: #e2e8f0; }
[data-bs-theme="dark"] .qpi-gsttag { border-color: rgba(16,185,129,.3); background: rgba(16,185,129,.12); color: #6ee7b7; }
[data-bs-theme="dark"] .qpi-gsttag.is-igst { border-color: rgba(56,189,248,.3); background: rgba(56,189,248,.12); color: #7dd3fc; }
[data-bs-theme="dark"] .qpi-frozen { border-color: rgba(148,163,184,.22); background: #0e1b24; box-shadow: none; }
[data-bs-theme="dark"] .qpi-frozen__val { color: #cbd5e1; }
[data-bs-theme="dark"] .qpi-frozen__none { color: #64748b; }
[data-bs-theme="dark"] .qpi-frozen__sub { border-color: rgba(34,211,238,.3); background: transparent; color: #67e8f9; }
[data-bs-theme="dark"] .qpi-frozen__tag { border-color: rgba(148,163,184,.2); background: rgba(148,163,184,.12); color: #94a3b8; }

.qpi-root .mk-entity .mk-row { gap: 8px; }
.qpi-root .mk-entity .mk-body > .mk-row { max-width: 100%; }
.qpi-root .mk-entity .mk-row > .mk-tag { flex: none; }
.qpi-root .mk-entity .mk-row > .mk-line { min-width: 0; }
.qpi-loc { overflow: hidden; text-overflow: ellipsis; }
.qpi-root .mk-entity .mk-row .mk-line svg { color: #0891b2; }
[data-bs-theme="dark"] .qpi-root .mk-entity .mk-row .mk-line svg { color: #67e8f9; }

@keyframes qpi-row-sweep { 0% { background-position: -360px 0; } 100% { background-position: 360px 0; } }
.qpi-row-busy { pointer-events: none; }
.qpi-root .mk-tbl tbody tr.qpi-row-busy td {
  background-image: linear-gradient(90deg, rgba(124,58,237,0) 0%, rgba(124,58,237,.16) 50%, rgba(124,58,237,0) 100%);
  background-size: 360px 100%;
  background-repeat: no-repeat;
  animation: qpi-row-sweep 1.1s ease-in-out infinite;
}
.qpi-row-busy td > * { opacity: .4; }
[data-bs-theme="dark"] .qpi-root .mk-tbl tbody tr.qpi-row-busy td {
  background-image: linear-gradient(90deg, rgba(167,139,250,0) 0%, rgba(167,139,250,.20) 50%, rgba(167,139,250,0) 100%);
}

@keyframes qpi-shimmer { 0% { background-position: -400px 0; } 100% { background-position: 400px 0; } }
.qpi-skel {
  display: block; border-radius: 7px;
  background: linear-gradient(90deg, #eef2f7 0%, #f7fafc 50%, #eef2f7 100%);
  background-size: 800px 100%; animation: qpi-shimmer 1.3s ease-in-out infinite;
}
.qpi-products-skel-row td { padding: 10px 12px; }
.qpi-products-skel-row .qpi-skel { height: 18px; border-radius: 5px; width: 58%; }
.qpi-products-skel-row td:first-child .qpi-skel { width: 78%; }
@media (prefers-reduced-motion: reduce) { .qpi-skel { animation: none; } }
[data-bs-theme="dark"] .qpi-skel {
  background: linear-gradient(90deg, rgba(148,163,184,.12) 0%, rgba(148,163,184,.24) 50%, rgba(148,163,184,.12) 100%);
  background-size: 800px 100%;
}

.qpi-product-warn {
  display: flex; align-items: center; gap: 8px;
  padding: 11px 14px;
  background: #fef2f2; border: 1.5px solid #fecaca;
  color: #b91c1c;
  border-radius: 8px;
  font-size: 12px; font-weight: 700;
  margin-bottom: 14px;
}
.qpi-product-warn-icon { color: #dc2626; display: inline-flex; }

.qpi-legend { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; color: #5f7d8b; font-size: 11px; font-weight: 600; }
.qpi-legend__sw { flex-shrink: 0; width: 22px; height: 13px; border: 1px solid rgba(34,211,238,.45); border-radius: 4px; background: rgba(34,211,238,.14); }
.qpi-products-wrap { overflow-x: auto; margin-bottom: 8px; border: 1px solid #e3eef3; border-radius: 11px; background: #fff; scrollbar-width: thin; scrollbar-color: #bfe3ec transparent; }
.qpi-pt { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
.qpi-pt--intra { min-width: 1232px; }
.qpi-pt--inter { min-width: 1172px; }
.qpi-pt--intl { min-width: 1176px; }
.qpi-pt thead { background: linear-gradient(110deg, #0e7490 0, #0891b2 50%, #06b6d4 100%); }
.qpi-pt th { padding: 7px 10px; box-shadow: inset 1px 0 0 rgba(255,255,255,.1); color: #fff; font-size: 9.5px; font-weight: 800; line-height: 1.25; letter-spacing: .06em; text-align: center; text-transform: uppercase; vertical-align: middle; }
.qpi-pt__grp th { padding: 7px 10px 6px; border-bottom: 1px solid rgba(255,255,255,.22); box-shadow: inset 1px 0 0 rgba(255,255,255,.16); color: rgba(224,250,255,.92); }
.qpi-pt__grp th:first-child { box-shadow: none; }
.qpi-pt th.is-ed { background: rgba(255,255,255,.16); box-shadow: inset 0 -2px 0 rgba(165,243,252,.85); }
.qpi-pt th.is-final { background: rgba(255,255,255,.16); box-shadow: inset 1px 0 0 rgba(255,255,255,.45), inset -1px 0 0 rgba(255,255,255,.45); }
.qpi-pt :is(th, td).is-left { text-align: left; }
.qpi-pt__sub { display: block; width: max-content; height: 18px; margin: 5px auto 0; padding: 0 8px; border: 1px solid rgba(255,255,255,.45); border-radius: 999px; background: rgba(255,255,255,.14); color: #fff; font-size: 8.5px; font-weight: 800; line-height: 16px; letter-spacing: .06em; }
.qpi-pt__sub.is-w { border-color: #fff; background: #fff; color: #0e7490; }
.qpi-pt tbody tr { --qpi-row: #fff; height: 58px; background: var(--qpi-row); }
.qpi-pt tbody tr:nth-child(2n) { --qpi-row: #f8fcfe; }
.qpi-pt tbody tr:hover { --qpi-row: #f0fbfe; }
.qpi-pt tbody td { overflow: hidden; padding: 6px 10px; border-bottom: 1px solid #eef4f7; color: #0f2b3d; font-size: 12.5px; font-weight: 600; text-align: center; text-overflow: ellipsis; vertical-align: middle; white-space: nowrap; }
.qpi-pt .is-st1, .qpi-pt .is-st2 { position: sticky; z-index: 3; }
.qpi-pt .is-st1 { left: 0; }
.qpi-pt .is-st2 { left: 60px; box-shadow: 7px 0 12px -8px rgba(8,47,73,.35); }
.qpi-pt--intra .is-st2 { left: 48px; }
.qpi-pt thead :is(.is-st1, .is-st2) { z-index: 6; background: #0e7490; }
.qpi-pt tbody :is(.is-st1, .is-st2) { background: var(--qpi-row); }
.qpi-pt tbody td.is-st2 { overflow: visible; }
.qpi-pt td.qpi-ed { background: rgba(34,211,238,.07); box-shadow: inset 1px 0 0 rgba(34,211,238,.16), inset -1px 0 0 rgba(34,211,238,.16); }
.qpi-pt tr:hover td.qpi-ed { background: rgba(34,211,238,.12); }
.qpi-pt td.is-cost { background: #f3fbfd; box-shadow: inset 1px 0 0 #dbeef4; color: #0e7490; font-weight: 800; }
.qpi-pt tr:hover td.is-cost { background: #e9f7fb; }
.qpi-pt tbody tr.qpi-pt__add { --qpi-row: #f4fcfe; }
.qpi-pt__add > td { border-bottom: 2px dashed #bfe3ec; }
.qpi-pt__add > td.is-st1 { padding-inline: 0; text-overflow: clip; }
.qpi-new { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border: 1px solid #a5f3fc; border-radius: 999px; background: #ecfeff; color: #0e7490; font-size: 9.5px; font-weight: 800; line-height: 1; letter-spacing: .06em; text-transform: uppercase; }
.qpi-na { color: #94a3b8; font-weight: 500; }
.qpi-cin { display: block; width: calc(100% - 4px); height: 38px; margin: 0 auto; padding: 0 10px; border: 1.5px solid #d7eef4; border-radius: 10px; outline: none; background: #fff; box-shadow: 0 1px 2px rgba(8,60,80,.04); color: #0c2c3a; font: inherit; font-size: 12.5px; font-weight: 700; line-height: 1; text-align: center; transition: border-color .15s, box-shadow .15s; -moz-appearance: textfield; appearance: textfield; }
.qpi-cin::-webkit-inner-spin-button, .qpi-cin::-webkit-outer-spin-button { margin: 0; -webkit-appearance: none; }
.qpi-cin::placeholder { color: #a3b5c2; font-weight: 500; }
.qpi-cin:hover { border-color: #a5e6f1; }
.qpi-cin:focus { border-color: #22d3ee; box-shadow: 0 0 0 3px rgba(34,211,238,.16); }
.qpi-cin:disabled { opacity: .55; cursor: not-allowed; }
.qpi-pc { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.qpi-pc > b { display: -webkit-box; overflow: hidden; color: #0f2b3d; font-size: 13px; font-weight: 700; line-height: 1.35; white-space: normal; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.qpi-pc__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.qpi-pc__meta > * { white-space: nowrap; }
.qpi-pc__meta > i { flex-shrink: 0; width: 3px; height: 3px; border-radius: 50%; background: #c3d4dd; }
.qpi-pc .mk-tag { border-color: #bfe9f1; color: #0e7490; font-size: 10.5px; font-weight: 800; }
.qpi-pc__kv { color: #64748b; font-size: 10.5px; font-weight: 600; }
.qpi-pc__kv b { color: #0f2b3d; font-weight: 800; }
.qpi-seg { display: inline-flex; align-items: center; gap: 4px; max-width: 160px; height: 20px; margin-left: 4px; padding: 0 8px; border: 1px solid #bbf7d0; border-radius: 999px; background: #f0fdf4; color: #15803d; font-size: 10px; font-weight: 800; }
.qpi-seg svg { flex-shrink: 0; }
.qpi-seg > span { overflow: hidden; text-overflow: ellipsis; }
.qpi-nl-add, .qpi-rowdel { display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; cursor: pointer; transition: transform .15s, filter .15s, color .15s, background .15s, box-shadow .15s; }
.qpi-nl-add { width: 36px; height: 36px; border-radius: 10px; background: linear-gradient(135deg, #0e7490, #0891b2 55%, #06b6d4); box-shadow: 0 6px 14px -4px rgba(8,145,178,.5); color: #fff; }
.qpi-nl-add:hover { transform: translateY(-1px); filter: brightness(1.06); }
.qpi-rowdel { width: 40px; height: 40px; border-radius: 12px; background: linear-gradient(180deg, #f7fdfe, #ebf8fb); box-shadow: 0 6px 14px -8px rgba(8,145,178,.45), 0 1px 2px rgba(8,145,178,.08); color: #0e7490; }
.qpi-rowdel:hover:not(:disabled) { transform: translateY(-1px); background: #fef2f2; box-shadow: 0 6px 14px -7px rgba(220,38,38,.4); color: #dc2626; }
.qpi-rowdel:disabled { opacity: .45; cursor: not-allowed; box-shadow: none; }
.qpi-pt tfoot td { padding: 6px 10px; border-top: 1.5px solid #d6eef4; background: linear-gradient(110deg, #f0fbfd, #e8f8fc); color: #0c4a6e; font-size: 12.5px; font-weight: 800; text-align: center; white-space: nowrap; }
.qpi-pt tfoot td.is-st1 { z-index: 4; background: #eaf7fb; }
.qpi-pt tfoot td.is-lbl { color: #45707f; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; }
.qpi-pt tfoot td.is-final { background: linear-gradient(110deg, #0e7490, #0891b2); color: #fff; }
[data-bs-theme="dark"] .qpi-legend { color: #94a3b8; }
[data-bs-theme="dark"] .qpi-products-wrap { border-color: rgba(34,211,238,.2); background: #0e1b24; }
[data-bs-theme="dark"] .qpi-pt tbody tr { --qpi-row: #0e1b24; }
[data-bs-theme="dark"] .qpi-pt tbody tr:nth-child(2n) { --qpi-row: #10212b; }
[data-bs-theme="dark"] .qpi-pt tbody tr:hover, [data-bs-theme="dark"] .qpi-pt tbody tr.qpi-pt__add { --qpi-row: #122a36; }
[data-bs-theme="dark"] .qpi-pt tbody td { border-bottom-color: rgba(34,211,238,.1); color: #cbd5e1; }
[data-bs-theme="dark"] .qpi-pt td.is-cost, [data-bs-theme="dark"] .qpi-pt tr:hover td.is-cost { background: rgba(34,211,238,.08); box-shadow: inset 1px 0 0 rgba(34,211,238,.18); color: #67e8f9; }
[data-bs-theme="dark"] .qpi-pt__add > td { border-bottom-color: rgba(34,211,238,.3); }
[data-bs-theme="dark"] .qpi-new { border-color: rgba(34,211,238,.35); background: rgba(34,211,238,.1); color: #67e8f9; }
[data-bs-theme="dark"] .qpi-na { color: #64748b; }
[data-bs-theme="dark"] .qpi-cin { border-color: rgba(34,211,238,.25); background: rgba(255,255,255,.04); color: #e2e8f0; }
[data-bs-theme="dark"] .qpi-pc > b, [data-bs-theme="dark"] .qpi-pc__kv b { color: #e2e8f0; }
[data-bs-theme="dark"] .qpi-pc__kv { color: #94a3b8; }
[data-bs-theme="dark"] .qpi-seg { border-color: rgba(74,222,128,.3); background: rgba(34,197,94,.1); color: #86efac; }
[data-bs-theme="dark"] .qpi-rowdel { background: rgba(34,211,238,.08); box-shadow: none; color: #67e8f9; }
[data-bs-theme="dark"] .qpi-rowdel:hover:not(:disabled) { background: rgba(220,38,38,.15); box-shadow: none; color: #fca5a5; }
[data-bs-theme="dark"] .qpi-pt tfoot td { border-top-color: rgba(34,211,238,.25); background: #10262f; color: #a5f3fc; }
[data-bs-theme="dark"] .qpi-pt tfoot td.is-lbl { color: #94a3b8; }
[data-bs-theme="dark"] .qpi-pt tfoot td.is-final { background: linear-gradient(110deg, #0e7490, #0891b2); color: #fff; }
.qpi-sum { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 16px; align-items: start; margin-top: 8px; }
.qpi-sum__chg { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 14px; border: 1.5px solid #e1f0f4; border-radius: 14px; background: #fbfeff; }
.qpi-sum__hd { display: flex; align-items: center; gap: 8px; color: #0e7490; font-size: 10px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
.qpi-sum__hd::before { content: ''; width: 14px; height: 2px; border-radius: 2px; background: #0891b2; }
.qpi-sum__grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 12px; }
.qpi-chg { display: flex; flex-direction: column; gap: 6px; min-width: 0; margin: 0; }
.qpi-chg__lbl { overflow: hidden; color: #45707f; font-size: 10px; font-weight: 800; line-height: 1.2; letter-spacing: .08em; text-overflow: ellipsis; text-transform: uppercase; white-space: nowrap; }
.qpi-chg__box { position: relative; display: flex; align-items: center; height: 42px; padding: 0 14px 0 8px; border: 1.5px solid #d6e8ef; border-radius: 12px; background: #fff; box-shadow: 0 1px 2px rgba(8,60,80,.04); transition: border-color .15s, box-shadow .15s; }
.qpi-chg__box:hover { border-color: #a5dcea; }
.qpi-chg__box:focus-within { border-color: #06b6d4; box-shadow: 0 0 0 3px rgba(6,182,212,.14); }
.qpi-chg__cur { position: absolute; left: 11px; display: inline-flex; align-items: center; justify-content: center; min-width: 26px; height: 26px; padding: 0 4px; border: 1px solid #cdeef5; border-radius: 8px; background: #ecfeff; color: #0e7490; font-size: 11px; font-weight: 800; pointer-events: none; }
.qpi-chg__box input { flex: 1; min-width: 0; height: 100%; padding: 0 0 0 44px; border: 0; outline: 0; background: none; color: #0f2b3d; font: inherit; font-size: 13px; font-weight: 700; -moz-appearance: textfield; appearance: textfield; }
.qpi-chg__box input::placeholder { color: #9ab0bb; font-weight: 500; }
.qpi-chg__box input::-webkit-inner-spin-button, .qpi-chg__box input::-webkit-outer-spin-button { margin: 0; -webkit-appearance: none; }
.qpi-sum__note { margin-top: auto; padding: 10px 12px; border: 1px dashed #d6eaf0; border-radius: 10px; background: #f4fbfd; color: #5f7d8b; font-size: 11px; font-weight: 600; line-height: 1.5; }
.qpi-sum__note b { color: #0e7490; font-weight: 800; }
.qpi-tot { display: flex; flex-direction: column; overflow: hidden; border: 1.5px solid #e1f0f4; border-radius: 14px; background: linear-gradient(180deg, #f7fdff, #edf8fb); }
.qpi-tot__row { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 10px 15px; border-bottom: 1px solid #e2eef3; }
.qpi-tot__row span { color: #45707f; font-size: 10.5px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; }
.qpi-tot__row b { min-width: 0; overflow: hidden; color: #0f2b3d; font-size: 14px; font-weight: 800; font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }
.qpi-tot__row.is-grand { border-bottom: none; background: linear-gradient(110deg, #0e7490, #0891b2 60%, #06b6d4); }
.qpi-tot__row.is-grand :is(span, b) { color: #fff; }
.qpi-tot__row.is-grand b { font-size: 18px; }
[data-bs-theme="dark"] .qpi-sum__chg { border-color: rgba(148,163,184,.2); background: #0e1b24; }
[data-bs-theme="dark"] .qpi-chg__lbl { color: #94a3b8; }
[data-bs-theme="dark"] .qpi-chg__box { border-color: rgba(34,211,238,.25); background: rgba(255,255,255,.04); box-shadow: none; }
[data-bs-theme="dark"] .qpi-chg__cur { border-color: rgba(34,211,238,.3); background: rgba(34,211,238,.1); color: #67e8f9; }
[data-bs-theme="dark"] .qpi-chg__box input { color: #e2e8f0; }
[data-bs-theme="dark"] .qpi-sum__note { border-color: rgba(34,211,238,.25); background: rgba(34,211,238,.05); color: #94a3b8; }
[data-bs-theme="dark"] .qpi-sum__note b { color: #67e8f9; }
[data-bs-theme="dark"] .qpi-tot { border-color: rgba(34,211,238,.28); background: rgba(8,145,178,.1); }
[data-bs-theme="dark"] .qpi-tot__row { border-bottom-color: rgba(148,163,184,.16); }
[data-bs-theme="dark"] .qpi-tot__row span { color: #94a3b8; }
[data-bs-theme="dark"] .qpi-tot__row b { color: #e2e8f0; }
[data-bs-theme="dark"] .qpi-tot__row.is-grand :is(span, b) { color: #fff; }
[data-bs-theme="dark"] .qpi-drawer { color: #e2e8f0; }
[data-bs-theme="dark"] .qpi-product-warn { border-color: rgba(248,113,113,.35); background: rgba(239,68,68,.1); color: #fca5a5; }
[data-bs-theme="dark"] .qpi-product-warn-icon { color: #f87171; }
[data-bs-theme="dark"] .qpi-pt thead, [data-bs-theme="dark"] .qpi-pt thead :is(.is-st1, .is-st2) { background: #123c48; }
[data-bs-theme="dark"] .qpi-pt th.is-ed, [data-bs-theme="dark"] .qpi-pt th.is-final { background: rgba(34,211,238,.14); }
[data-bs-theme="dark"] .qpi-pt__grp th { border-bottom-color: rgba(34,211,238,.18); color: #a5f3fc; }
[data-bs-theme="dark"] .qpi-pt__sub { border-color: rgba(103,232,249,.35); background: transparent; color: #a5f3fc; }
[data-bs-theme="dark"] .qpi-pt__sub.is-w { border-color: rgba(103,232,249,.5); background: rgba(103,232,249,.16); color: #cffafe; }
[data-bs-theme="dark"] .qpi-pt .is-st2 { box-shadow: 7px 0 12px -8px rgba(0,0,0,.7); }
[data-bs-theme="dark"] .qpi-pt tfoot td.is-st1 { background: #10262f; }
[data-bs-theme="dark"] .qpi-pc .mk-tag { border-color: rgba(34,211,238,.3); background: rgba(34,211,238,.08); color: #67e8f9; }
[data-bs-theme="dark"] .qpi-products-wrap { scrollbar-color: rgba(34,211,238,.3) transparent; }


@media (max-width: 1100px) {
  .qpi-sum { grid-template-columns: 1fr; }
}
`;
