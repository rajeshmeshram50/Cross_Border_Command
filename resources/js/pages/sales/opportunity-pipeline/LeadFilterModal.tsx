export const LFM_CSS = `
.lfm-backdrop {
  /* Accent ramp. Every accent in this sheet reads from these, so a host can
     re-theme the whole modal by overriding them on the backdrop — see
     .lfm-purple below, used by the Customer filter to match that page's
     violet. Defaults are the cyan this (Lead) modal has always used, so the
     variables changed nothing for it.
     The -rgb pairs exist because rgba() needs raw channels, not a hex. */
  --lfm-c-050: #ecfeff;
  --lfm-c-200: #67e8f9;
  --lfm-c-500: #06b6d4;
  --lfm-c-600: #0891b2;
  --lfm-c-700: #0e7490;
  --lfm-c-rgb: 8,145,178;
  --lfm-c-200-rgb: 103,232,249;

  position: fixed; inset: 0; z-index: 1080;
  background: rgba(15, 23, 42, 0.55); backdrop-filter: blur(3px);
  display: flex; align-items: center; justify-content: center;
  animation: lfm-fade .15s ease-out;
}
@keyframes lfm-fade { from { opacity: 0; } to { opacity: 1; } }

/* Violet theme — used by the Customer filter, whose page (SalesCustomers) is
   violet throughout; the default cyan read as a foreign modal dropped onto it.
   Values are lifted from that page's own palette (.smc-pill.on gradient and the
   rgba(139,92,246,…) hairlines) so the modal and the page behind it agree. */
.lfm-backdrop.lfm-purple {
  --lfm-c-050: #f5f1fe;
  --lfm-c-200: #ddd6fe;
  --lfm-c-500: #a78bfa;
  --lfm-c-600: #8b5cf6;
  --lfm-c-700: #6d28d9;
  --lfm-c-rgb: 139,92,246;
  --lfm-c-200-rgb: 221,214,254;
}

/* Emerald theme — used by the Consignee filter, whose page (SalesConsignee) is
   green throughout. Values lifted from that page's own palette. */
.lfm-backdrop.lfm-emerald {
  --lfm-c-050: #ecfdf5;
  --lfm-c-200: #6ee7b7;
  --lfm-c-500: #34d399;
  --lfm-c-600: #10b981;
  --lfm-c-700: #047857;
  --lfm-c-rgb: 16,185,129;
  --lfm-c-200-rgb: 110,231,183;
}

.lfm-modal {
  /* Height is PINNED, not content-driven. Letting it follow the active
     category meant the popup resized on every category switch — Segment
     (dozens of options) opened tall, Country (three) snapped short — so
     the box jumped under the cursor and Apply / Reset moved with it.
     A fixed frame keeps the chrome still and hands the overflow to the
     options list, which scrolls instead. Viewport-capped so it still
     fits on short screens.
     The floor is set by the left column, which does not scroll and is
     clipped rather than shrunk: the tallest caller (Lead Filter, six menu
     rows) needs about 390px for the label, the rows and the Apply / Reset
     footer, plus roughly 67px of header — so ~457px is the hard limit and
     500px leaves a small safety margin. Do not go lower without compacting
     the menu rows first. */
  width: min(94vw, 720px); height: min(74vh, 500px); max-height: min(74vh, 500px);
  background: #fff; border-radius: 22px; box-shadow: 0 24px 60px rgba(var(--lfm-c-rgb),.18), 0 8px 24px rgba(15,23,42,.20);
  overflow: hidden; display: flex; flex-direction: column;
  animation: lfm-pop .18s ease-out;
}
@keyframes lfm-pop { from { transform: scale(.96); opacity: 0; } to { transform: scale(1); opacity: 1; } }

/* ── Header strip ── */
/* flex-shrink:0 is load-bearing. The header is a flex item of the modal
 * column, so by default it is squeezable — and once a long category (Segment,
 * Customer) pushed the content past the modal's height, flexbox took the
 * space back out of the HEADER, crushing its padding and clipping the title.
 * Short categories fit, so the damage only showed on the long ones. The
 * options list is the only child that may give ground. */
.lfm-head {
  position: relative; flex-shrink: 0;
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  padding: 14px 20px;
  background: linear-gradient(135deg, var(--lfm-c-700) 0%, var(--lfm-c-600) 60%, var(--lfm-c-500) 100%);
  color: #fff;
  overflow: hidden;
}
/* Decorative bubble orbs (figma) — soft white circles clipped by the header. */
.lfm-head::before {
  content: ''; position: absolute; right: -35px; top: -35px;
  width: 130px; height: 130px; border-radius: 50%;
  background: rgba(255,255,255,.06); pointer-events: none;
}
.lfm-head::after {
  content: ''; position: absolute; right: 70px; bottom: -45px;
  width: 90px; height: 90px; border-radius: 50%;
  background: rgba(255,255,255,.04); pointer-events: none;
}
.lfm-head-left { display: flex; align-items: center; gap: 14px; min-width: 0; position: relative; z-index: 1; }
.lfm-head-ico {
  width: 38px; height: 38px; border-radius: 11px; flex-shrink: 0;
  background: rgba(255,255,255,.18); border: 1px solid rgba(255,255,255,.28);
  display: flex; align-items: center; justify-content: center;
  -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
}
.lfm-head-title { font-size: 17px; font-weight: 700; letter-spacing: -.2px; line-height: 1.2; }
.lfm-head-sub   { font-size: 12px; color: rgba(255,255,255,.85); margin-top: 2px; }
/* "N selected" pill — sits between the title and the close button. */
.lfm-head-count {
  position: relative; z-index: 1; flex-shrink: 0; margin-left: auto;
  display: inline-flex; align-items: center;
  padding: 5px 13px; border-radius: 999px;
  background: rgba(255,255,255,.22); border: 1px solid rgba(255,255,255,.35);
  color: #fff; font-size: 11.5px; font-weight: 700; white-space: nowrap;
}
.lfm-close {
  box-sizing: border-box; width: 40px; height: 40px; border: none; border-radius: 10px;
  background: rgba(255,255,255,.16); color: #fff; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: background .15s; flex-shrink: 0; position: relative; z-index: 1;
}
.lfm-close:hover { background: rgba(255,255,255,.28); }

/* flex-basis AUTO, not 0. With the modal on height:auto, a body declared
   flex:1 (basis 0%) contributes nothing to the modal's content height and
   the popup collapses to its header. */
.lfm-body { flex: 1 1 auto; display: flex; min-height: 0; background: #f8fafc; }

/* ── Sidebar ── */
.lfm-left {
  width: 178px; flex-shrink: 0;
  background: #fff;
  border-right: 1px solid #e2e8f0;
  display: flex; flex-direction: column;
  padding: 12px 12px 6px;
}
.lfm-left-label {
  font-size: 10px; font-weight: 700; color: #94a3b8;
  letter-spacing: .15em; text-transform: uppercase;
  padding: 0 10px 8px;
}
.lfm-menu { display: flex; flex-direction: column; gap: 4px; }
.lfm-menu-item {
  display: flex; align-items: center; gap: 9px;
  padding: 7px 11px; border-radius: 8px;
  border: 1.5px solid transparent;
  background: transparent;
  font: inherit; font-size: 11.5px; font-weight: 600; color: #475569;
  cursor: pointer; text-align: left;
  /* Text colour snaps with the icon so an interrupted switch never leaves
   * a facet in a washed-out half-state. */
  transition: background-color .15s, border-color .15s;
}
.lfm-menu-item:hover { background: #f1f5f9; color: #0f172a; }
/* Fill + glyph colour deliberately snap (only border/shadow animate).
 * The active rule paints a gradient, and background-image cannot be
 * interpolated: it vanishes on frame 1 while background-color would still
 * be easing out of transparent, leaving a blank white tile with an
 * invisible white glyph. On a slow page that half-state freezes mid-way
 * and the previously-picked facet reads as an empty box. */
.lfm-menu-ico {
  width: 26px; height: 26px; border-radius: 7px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  background: #f8fafc; border: 1.5px solid #e2e8f0; color: #64748b;
  transition: border-color .15s, box-shadow .15s;
}
.lfm-menu-label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lfm-menu-dot {
  width: 7px; height: 7px; border-radius: 50%; background: var(--lfm-c-600); flex-shrink: 0;
  box-shadow: 0 0 0 3px rgba(var(--lfm-c-rgb),.18);
}
/* Per-facet selected-count pill in the left menu (replaces the dot). */
.lfm-menu-count {
  flex-shrink: 0; min-width: 20px; height: 20px; padding: 0 6px;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 999px; background: var(--lfm-c-600); color: #fff;
  font-size: 11px; font-weight: 700; line-height: 1;
}
.lfm-menu-item.on .lfm-menu-count { background: var(--lfm-c-700); }
.lfm-menu-item.on {
  background: var(--lfm-c-050);
  border-color: var(--lfm-c-200);
  color: var(--lfm-c-700); font-weight: 700;
}
/* background-color is set alongside the gradient so the tile still has a
 * solid cyan fill the instant the gradient is dropped on de-select. */
.lfm-menu-item.on .lfm-menu-ico {
  background-color: var(--lfm-c-600);
  background-image: linear-gradient(135deg, var(--lfm-c-500), var(--lfm-c-600));
  border-color: var(--lfm-c-600); color: #fff;
  box-shadow: 0 4px 12px rgba(var(--lfm-c-rgb),.30);
}

/* Same reasoning as the header: Apply / Reset must keep their full height
 * when the category menu runs long, so they are not squeezable either. */
.lfm-left-foot {
  margin-top: auto; padding-top: 12px; flex-shrink: 0;
  display: flex; flex-direction: column; gap: 10px;
}
.lfm-btn {
  box-sizing: border-box; height: 40px;
  padding: 0 14px; border-radius: 10px;
  font: inherit; font-size: 11.5px; font-weight: 700;
  cursor: pointer; border: none; transition: all .15s;
}
.lfm-btn-primary {
  background: linear-gradient(135deg, var(--lfm-c-500) 0%, var(--lfm-c-600) 55%, var(--lfm-c-700) 100%);
  color: #fff;
  box-shadow: 0 4px 14px rgba(var(--lfm-c-rgb),.35), 0 1px 0 rgba(255,255,255,.18) inset;
}
.lfm-btn-primary:hover { transform: translateY(-1px); filter: brightness(1.05); }
.lfm-btn-reset {
  background: transparent; border: none; cursor: pointer;
  font: inherit; font-size: 11.5px; font-weight: 600; color: #94a3b8;
  padding: 4px 0; transition: color .15s;
}
.lfm-btn-reset:hover { color: var(--lfm-c-600); }

/* ── Right pane ── */
.lfm-right { flex: 1; display: flex; flex-direction: column; padding: 12px 20px; min-width: 0; gap: 10px; background: #fff; }
/* Not squeezable — a long option list must not steal height from the
 * search field above it; the list itself absorbs the overflow. */
.lfm-search-wrap { position: relative; flex-shrink: 0; }
.lfm-search-ico {
  position: absolute; left: 12px; top: 50%; transform: translateY(-50%);
  color: #94a3b8; pointer-events: none;
}
.lfm-search {
  width: 100%; height: 36px; padding: 0 12px 0 34px;
  font: inherit; font-size: 12px;
  border: 1px solid #e2e8f0; border-radius: 9px;
  background: #f8fafc; color: #0f172a; outline: none;
  transition: border-color .15s, background .15s, box-shadow .15s;
}
.lfm-search::placeholder { color: #94a3b8; }
.lfm-search:hover { border-color: #cbd5e1; }
.lfm-search:focus { background: #fff; border-color: var(--lfm-c-600); box-shadow: 0 0 0 3px rgba(var(--lfm-c-rgb),.15); }

/* Grows to fill the pinned frame so the scroll track always ends at the
 * bottom of the popup, whatever the category holds.
 *
 * The gutter pair matters: scrollbar-gutter reserves the 8px track even
 * when a category is short enough not to scroll, and the negative right
 * margin bleeds that reserved strip into the pane's own padding. Without
 * both, the cards sat 12px narrower than the search field above them and
 * changed width between categories depending on whether a scrollbar had
 * appeared — Segment (scrolls) rendered narrower than Country (does not).
 * Now the cards line up with the search field and keep one width. */
.lfm-options {
  flex: 1 1 auto; min-height: 0; overflow-y: auto;
  scrollbar-gutter: stable;
  margin-right: -12px; padding-right: 4px; padding-bottom: 2px;
  display: flex; flex-direction: column; gap: 4px;
  scrollbar-width: thin; scrollbar-color: #d1d5db transparent;
}
.lfm-options::-webkit-scrollbar { width: 8px; }
.lfm-options::-webkit-scrollbar-track { background: transparent; }
.lfm-options::-webkit-scrollbar-thumb { background: #d1d5db; border-radius: 8px; border: 2px solid transparent; background-clip: content-box; }
.lfm-options::-webkit-scrollbar-thumb:hover { background: #9ca3af; background-clip: content-box; }
.lfm-empty { text-align: center; color: #94a3b8; font-style: italic; padding: 30px 12px; font-size: 12.5px; }

/* Each radio option is a bordered card. Clicking anywhere on the card
   toggles its radio. The radio uses accent-color so it picks up the
   modal's cyan. */
.lfm-card {
  display: flex; align-items: center; gap: 10px;
  padding: 7px 14px; border-radius: 9px;
  background: #fff; border: 1px solid #e2e8f0;
  font: inherit; font-size: 12px; color: #475569; font-weight: 400;
  cursor: pointer;
  transition: border-color .15s, background .15s, box-shadow .15s;
}
.lfm-card:hover { border-color: var(--lfm-c-200); background: var(--lfm-c-050); }
.lfm-card.on {
  border-color: var(--lfm-c-600); background: var(--lfm-c-050);
  box-shadow: 0 0 0 1px var(--lfm-c-600) inset;
}
/* Native input is hidden — the circular .lfm-check indicator stands in
   for it so the checkbox matches the Figma's round blue checkmark. */
.lfm-card input { position: absolute; opacity: 0; width: 0; height: 0; pointer-events: none; }
.lfm-check {
  flex-shrink: 0; width: 20px; height: 20px; border-radius: 50%;
  border: 2px solid #cbd5e1; background: #fff;
  display: inline-flex; align-items: center; justify-content: center;
  color: #fff; transition: background .15s, border-color .15s;
}
.lfm-check svg { opacity: 0; transition: opacity .12s; }
.lfm-card.on .lfm-check {
  background: var(--lfm-c-600); border-color: var(--lfm-c-600);
}
.lfm-card.on .lfm-check svg { opacity: 1; }
.lfm-card-label {
  flex: 1; min-width: 0;
  display: flex; align-items: center; gap: 8px;
  white-space: nowrap;
}
.lfm-card-code {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px; font-weight: 700; color: var(--lfm-c-600);
  flex-shrink: 0; letter-spacing: .02em;
}
.lfm-card-sep { color: #94a3b8; font-weight: 600; flex-shrink: 0; }
.lfm-card-name {
  min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.lfm-card.on .lfm-card-code { color: var(--lfm-c-700); }

/* Divider label between the custom range picker and the preset list in
   the Date facet — small uppercase caption with hairlines on both sides. */
.lfm-preset-divider {
  display: flex; align-items: center; gap: 10px;
  font-size: 10.5px; font-weight: 700; color: #94a3b8;
  letter-spacing: .14em; text-transform: uppercase;
  margin: 4px 0 4px;
}
.lfm-preset-divider::before,
.lfm-preset-divider::after {
  content: ''; flex: 1; height: 1px; background: #e2e8f0;
}
.lfm-custom-range-top { margin-bottom: 4px; padding-top: 0; border-top: none; }

/* Date facet — custom range pickers sit under the preset cards */
.lfm-custom-range {
  margin-top: 6px; padding-top: 14px;
  border-top: 1px dashed #cbd5e1;
}
.lfm-custom-range-title {
  font-size: 11px; font-weight: 700; color: #64748b;
  letter-spacing: .1em; text-transform: uppercase; margin-bottom: 10px;
}
.lfm-date-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.lfm-field { display: flex; flex-direction: column; gap: 4px; }
.lfm-label { font-size: 11.5px; font-weight: 600; color: #334155; }

/* ── Dark mode ── */
[data-bs-theme="dark"] .lfm-modal { background: #0f172a; color: #e2e8f0; }
[data-bs-theme="dark"] .lfm-body  { background: #0b1220; }
[data-bs-theme="dark"] .lfm-left  { background: #0f172a; border-right-color: #1e293b; }
[data-bs-theme="dark"] .lfm-right { background: #0f172a; }
[data-bs-theme="dark"] .lfm-left-label { color: #94a3b8; }
[data-bs-theme="dark"] .lfm-menu-item { color: #cbd5e1; }
[data-bs-theme="dark"] .lfm-menu-item:hover { background: rgba(var(--lfm-c-rgb),.10); color: var(--lfm-c-050); }
[data-bs-theme="dark"] .lfm-menu-ico { background: #1e293b; border-color: #334155; color: #94a3b8; }
[data-bs-theme="dark"] .lfm-menu-item.on { background: rgba(var(--lfm-c-rgb),.18); border-color: rgba(var(--lfm-c-200-rgb),.45); color: var(--lfm-c-200); }
[data-bs-theme="dark"] .lfm-menu-item.on .lfm-menu-ico { background-color: var(--lfm-c-600); background-image: linear-gradient(135deg,var(--lfm-c-500),var(--lfm-c-600)); border-color: rgba(var(--lfm-c-200-rgb),.6); color: #fff; }
[data-bs-theme="dark"] .lfm-btn-reset { color: #94a3b8; }
[data-bs-theme="dark"] .lfm-btn-reset:hover { color: var(--lfm-c-200); }
[data-bs-theme="dark"] .lfm-search { background: #1e293b; border-color: #334155; color: #e2e8f0; }
[data-bs-theme="dark"] .lfm-search:focus { background: #0f172a; }
[data-bs-theme="dark"] .lfm-card { background: #1e293b; border-color: #334155; color: #e2e8f0; }
[data-bs-theme="dark"] .lfm-card:hover { background: rgba(var(--lfm-c-rgb),.12); border-color: rgba(var(--lfm-c-200-rgb),.4); }
[data-bs-theme="dark"] .lfm-card.on { background: rgba(var(--lfm-c-rgb),.20); border-color: var(--lfm-c-200); box-shadow: 0 0 0 1px var(--lfm-c-200) inset; }
[data-bs-theme="dark"] .lfm-check { background: #0f172a; border-color: #475569; }
[data-bs-theme="dark"] .lfm-card.on .lfm-check { background: var(--lfm-c-500); border-color: var(--lfm-c-500); }
[data-bs-theme="dark"] .lfm-custom-range { border-top-color: #334155; }
[data-bs-theme="dark"] .lfm-custom-range-title { color: #94a3b8; }
[data-bs-theme="dark"] .lfm-label { color: #cbd5e1; }
[data-bs-theme="dark"] .lfm-card-code { color: var(--lfm-c-200); }
[data-bs-theme="dark"] .lfm-card-sep  { color: #64748b; }
[data-bs-theme="dark"] .lfm-card.on .lfm-card-code { color: #a5f3fc; }
[data-bs-theme="dark"] .lfm-preset-divider { color: #64748b; }
[data-bs-theme="dark"] .lfm-preset-divider::before,
[data-bs-theme="dark"] .lfm-preset-divider::after { background: #1e293b; }

/* ── Tablet — sidebar collapses to top row, options stack ── */
@media (max-width: 720px) {
  .lfm-modal { height: 92vh; max-height: 92vh; width: 95vw; }
  .lfm-body  { flex-direction: column; }
  .lfm-left  {
    width: 100%; flex-direction: column; padding: 12px;
    border-right: none; border-bottom: 1px solid #e2e8f0;
  }
  [data-bs-theme="dark"] .lfm-left { border-bottom-color: #1e293b; }
  .lfm-menu { flex-direction: row; flex-wrap: wrap; }
  .lfm-menu-item { flex: 1 0 auto; min-width: 130px; }
  .lfm-left-foot { padding-top: 10px; }
  /* min-height:0 (not a vh cap) so the pane shrinks inside the pinned
   * frame and the options list keeps ownership of the scroll. */
  .lfm-right { padding: 14px 16px; min-height: 0; }
}

/* ── Phone — single-column date picker, edge-to-edge modal ── */
@media (max-width: 480px) {
  .lfm-backdrop { padding: 0; }
  .lfm-modal { width: 100%; height: 100vh; max-height: 100vh; border-radius: 0; }
  .lfm-date-grid { grid-template-columns: 1fr; }
  .lfm-head { padding: 14px 16px; }
  .lfm-head-title { font-size: 15px; }
}
`;
