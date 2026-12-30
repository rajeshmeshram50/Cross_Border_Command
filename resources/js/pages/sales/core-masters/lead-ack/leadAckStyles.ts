/* ─── Scoped CSS — violet palette matching the Sales module. Every
 *      rule lives under `.lam-*` so this surface can't leak into
 *      sibling pages. Dark-mode coverage mirrors light-mode pixel
 *      for pixel — every rule has a `[data-bs-theme="dark"]`
 *      counterpart further down. */
export const LEAD_ACK_CSS = `
.lam-root {
  font-family: var(--font-sans);
  background: transparent;
  /* Sit flush at the container gutter (no horizontal break-out / own side
     padding) so the left/right margin matches the Customer & Consignee pages.
     Top break-out is kept so the fixed-height table layout still fills. */
  padding: 14px 0 22px;
  margin: -1rem 0 0;
  /* Fixed available height (viewport minus the top header + horizontal menu)
     so the table card fills the screen, the table scrolls INSIDE it, and the
     pagination stays pinned at the bottom — no big empty area below the card,
     no page scroll. */
  height: calc(100vh - 130px);
  overflow: hidden;
  /* 8px between the header strip and the table card — the Customers list spacing. */
  display: flex; flex-direction: column; gap: 8px;
  color: #111827;
  font-size: 13.5px;
}
.lam-root *, .lam-root *::before, .lam-root *::after { box-sizing: border-box; }
/* Header insets as on the CLM pages and the Master list: 12px sides plus 6px
   before the icon. */
.lam-root .spi-head { padding: 0 12px; }
.lam-root .spi-head-left { padding-left: 6px; }

/* ─── No-access placeholder ─── */
.lam-no-access {
  background: #fff; border: 1.5px solid #ddd6fe; border-radius: 16px;
  padding: 36px 28px; text-align: center;
  box-shadow: 0 4px 18px rgba(124,58,237,.10);
  max-width: 640px; margin: 24px auto;
}
.lam-no-access-icon {
  display: inline-flex; width: 56px; height: 56px; border-radius: 50%;
  align-items: center; justify-content: center;
  background: linear-gradient(135deg, #ede9fe, #ddd6fe);
  color: #6d28d9; font-size: 26px; margin-bottom: 12px;
}
.lam-no-access-title { font-size: 18px; font-weight: 800; color: #4c1d95; letter-spacing: -0.01em; }
.lam-no-access-sub   { font-size: 12.5px; color: #6b7280; margin-top: 8px; line-height: 1.65; max-width: 520px; margin-left: auto; margin-right: auto; }

/* ─── HERO — soft lavender gradient strip with a violet icon tile
   and matching dark-violet title. Brings the page identity back to
   the Sales-module palette while keeping the layout flat (no large
   gradient hero card, no orbs). */
/* ─── Header — the Supplier list header (.sup-fig .cstrip). Edges as on the
   Customers list: icon and first tab start 19px in, button and search end 15px in. */
.lam-root .sup-fig { flex-shrink: 0; }
.lam-root .sup-fig .cstrip { padding-left: 18px; padding-right: 14px; }
.lam-root .sup-fig .cstrip__left { padding-left: 0; }
/* Add button = the Supplier header's own, held at 40px like the toolbar below. */
.lam-root .sup-fig .cstrip__action-btn { height: 40px; padding-top: 0; padding-bottom: 0; }

.lam-back-btn {
  display: inline-flex; align-items: center; gap: 7px;
  padding: 9px 16px; border-radius: 999px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  color: #475569;
  font-family: inherit; font-size: 12.5px; font-weight: 700;
  cursor: pointer; flex-shrink: 0; white-space: nowrap;
  transition: background .18s ease, border-color .18s ease, color .18s ease, transform .18s ease;
}
.lam-back-btn i { font-size: 15px; }
.lam-back-btn:hover {
  background: #f8fafc;
  border-color: #cbd5e1;
  color: #1a1530;
  transform: translateX(-2px);
}
/* ─── KPI grid ─── */
.lam-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.lam-kpi-tile {
  position: relative;
  background: #fff;
  border: 1px solid rgba(124,58,237,0.14);
  border-radius: 14px;
  padding: 14px 16px;
  box-shadow: 0 2px 10px rgba(124,58,237,0.05);
  overflow: hidden;
  text-align: left;
  font: inherit; color: inherit;
  transition: transform 180ms ease, box-shadow 220ms ease, border-color 180ms ease;
}
.lam-kpi-tile:disabled { cursor: default; }
.lam-kpi-tile.is-clickable { cursor: pointer; }
.lam-kpi-tile.is-clickable:hover {
  transform: translateY(-2px);
  box-shadow: 0 14px 28px rgba(124,58,237,0.14), 0 4px 10px rgba(15,23,42,0.05);
  border-color: rgba(124,58,237,0.40);
}
.lam-kpi-strip-top { position: absolute; top: 0; left: 0; right: 0; height: 3px; }
.lam-kpi-body { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.lam-kpi-text { min-width: 0; flex: 1; }
.lam-kpi-label {
  font-size: 10px; font-weight: 700; letter-spacing: 0.06em;
  color: #6b7280; text-transform: uppercase;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.lam-kpi-value {
  font-size: 28px; font-weight: 800; line-height: 1.05; color: #1f2937;
  margin-top: 6px; letter-spacing: -0.01em;
}
.lam-kpi-icon {
  width: 40px; height: 40px; border-radius: 11px;
  display: inline-flex; align-items: center; justify-content: center;
  color: #fff; font-size: 19px;
  box-shadow: 0 4px 10px rgba(0,0,0,0.10);
  flex-shrink: 0;
}

/* ─── Tabs + search row — segmented pill container with all three
   tabs inside. Active tab paints as a violet gradient pill within
   the white shell; inactive tabs stay flat with a soft count chip. */
/* ─── Toolbar — the Customers list toolbar band: list tab rail (40px / 12.5px)
   and a 40px search that takes the free width. ─── */
.lam-toolbar {
  display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
  padding: 14px;
  background: linear-gradient(110deg, #faf5ff 0%, #f3e8ff 35%, #ede9fe 70%, #ddd6fe 100%);
  border-bottom: 1px solid #e2d4fa;
  position: relative; z-index: 1; flex-shrink: 0;
}
.lam-toolbar .dt-tabrail .dt-tab { height: 40px; font-size: 12.5px; }
/* The search stretches to the tab rail's full height (40px tabs + the rail's padding
   and border), so the two controls are exactly the same height side by side. */
.lam-toolbar { align-items: stretch; }
/* Full width: the selector out-ranks DataTable's hr-dt cap (max-width 594px), as the
   Customers list toolbar does. */
.lam-root .lam-table-card .lam-toolbar .dt-search.dt-search { height: auto; flex: 1 1 auto; min-width: 240px; max-width: none; margin-left: 0; }
[data-bs-theme="dark"] .lam-toolbar { background: rgba(124,58,237,.08); border-bottom-color: rgba(167,139,250,.18); }

/* ─── Table card ─── */
.lam-table-card {
  background: #fff;
  border: 1px solid rgba(124,58,237,0.16);
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 2px 14px rgba(124,58,237,0.07);
  display: flex; flex-direction: column;
  flex: 1; min-height: 0;
}
/* Fills the card and scrolls the rows internally; the pagination (the card's
   last child) stays pinned at the bottom and always visible. */
.lam-table-wrap {
  flex: 1; min-height: 0; overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: #ddd6fe transparent;
}
/* Thin themed scrollbar (replaces the chunky default). */
.lam-table-wrap::-webkit-scrollbar { width: 9px; height: 9px; }
.lam-table-wrap::-webkit-scrollbar-track { background: transparent; }
.lam-table-wrap::-webkit-scrollbar-thumb {
  background: #c4b5fd; border-radius: 8px;
  border: 2px solid transparent; background-clip: content-box;
}
.lam-table-wrap::-webkit-scrollbar-thumb:hover { background: #a78bfa; background-clip: content-box; }
[data-bs-theme="dark"] .lam-table-wrap { scrollbar-color: rgba(167,139,250,.4) transparent; }
[data-bs-theme="dark"] .lam-table-wrap::-webkit-scrollbar-thumb { background: rgba(167,139,250,.4); background-clip: content-box; }
.lam-table { width: 100%; border-collapse: separate; border-spacing: 0; }
/* Sticky gradient header — stays fixed while the rows scroll inside the card.
   The gradient lives on the <tr> so it spans the whole row as one continuous
   band; making the whole <thead> sticky keeps that band intact (the cells
   stay transparent, so there's no per-column segmentation). */
.lam-table thead {
  position: sticky; top: 0; z-index: 5;
}
/* Header band from DataTable (.dt-root.hr-dt .dt-table thead th); side padding
   kept at the cells' 14px so each label sits over its column. */
.lam-table thead th { white-space: nowrap; padding-left: 14px; padding-right: 14px; }
.lam-table thead th:first-child { padding-left: 18px; }
.lam-table tbody tr { transition: background .12s ease; }
.lam-table tbody tr:nth-child(even) td { background: #faf7ff; }
.lam-table tbody tr:hover td { background: #ede9fe !important; }
.lam-table tbody td {
  padding: 5px 14px;
  font-size: 11.5px;
  color: #334155;
  border-bottom: 1px solid #f5f3ff;
  vertical-align: middle;
  word-wrap: break-word;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.lam-table tbody td:first-child { padding-left: 18px; }
.lam-table tbody tr:last-child td { border-bottom: none; }
.lam-td-reason { font-size: 11.5px; font-weight: 500; color: #1f2937; line-height: 1.55; white-space: normal; }
.lam-reason-trunc {
  display: inline-block; max-width: 100%;
  cursor: help;
}
.lam-empty {
  text-align: center; padding: 38px 16px !important;
  color: #94a3b8; font-style: italic; font-size: 13px;
  vertical-align: middle;
}
.lam-table:has(.lam-empty) { height: 100%; }
.lam-table:has(.lam-empty) tbody tr:has(.lam-empty) { height: 100%; }
.lam-table:has(.lam-empty) tbody tr:has(.lam-empty) td { background: transparent; border-bottom: 0; }
.lam-empty-icon {
  display: inline-flex; width: 42px; height: 42px; border-radius: 50%;
  align-items: center; justify-content: center;
  background: #f5f3ff; color: #a78bfa; font-size: 22px;
  margin-bottom: 8px;
}

/* ─── Skeleton shimmer — shown while the reasons list loads. Each
   placeholder mirrors the real column shape (Sr-No badge / reason
   line / status pill / action chips) and sweeps a light lavender
   gradient across, so the table keeps its structure instead of
   collapsing to a single spinner row. */
.lam-skel-row td { background: transparent !important; }
.lam-skel-row:hover td { background: transparent !important; }
.lam-skel {
  display: inline-block;
  background: linear-gradient(90deg, #efe9fb 25%, #e2d8f7 37%, #efe9fb 63%);
  background-size: 400% 100%;
  animation: lam-shimmer 1.4s ease infinite;
}
.lam-skel-badge { width: 28px; height: 24px; border-radius: 7px; }
.lam-skel-line  { height: 12px; border-radius: 999px; vertical-align: middle; }
.lam-skel-pill  { width: 64px; height: 20px; border-radius: 999px; }
.lam-skel-btn   { width: 30px; height: 30px; border-radius: 8px; }
@keyframes lam-shimmer {
  0%   { background-position: 100% 50%; }
  100% { background-position: 0 50%; }
}

.lam-td-sr { font-weight: 700; color: #1e293b; }
/* Status and DQ Status pills: the Customers list .smc-wa (see the end of this sheet). */

/* Action buttons: the Customers list .smc-act classes (see the end of this sheet). */
.lam-actions { display: inline-flex; gap: 4px; justify-content: center; }

/* ─── DARK MODE ─── */
[data-bs-theme="dark"] .lam-root { background: linear-gradient(180deg, #14101d 0%, #1a1530 100%); color: #cbd5e1; }

[data-bs-theme="dark"] .lam-no-access {
  background: #1a1530; border-color: rgba(167,139,250,.30);
  box-shadow: 0 4px 18px rgba(0,0,0,.40);
}
[data-bs-theme="dark"] .lam-no-access-icon { background: rgba(124,58,237,.18); color: #c4b5fd; }
[data-bs-theme="dark"] .lam-no-access-title { color: #ede9fe; }
[data-bs-theme="dark"] .lam-no-access-sub   { color: #9aa0b4; }

[data-bs-theme="dark"] .lam-back-btn {
  background: rgba(255,255,255,.04);
  border-color: rgba(167,139,250,.28);
  color: #c4b5fd;
}
[data-bs-theme="dark"] .lam-back-btn:hover {
  background: rgba(167,139,250,.10);
  border-color: rgba(167,139,250,.50);
  color: #ede9fe;
}

[data-bs-theme="dark"] .lam-kpi-tile {
  background: #1a1530; border-color: rgba(167,139,250,.28);
  box-shadow: 0 4px 14px rgba(0,0,0,0.30);
}
[data-bs-theme="dark"] .lam-kpi-tile.is-clickable:hover {
  border-color: rgba(167,139,250,.55);
  box-shadow: 0 14px 32px rgba(0,0,0,0.50), 0 4px 10px rgba(0,0,0,0.30);
}
[data-bs-theme="dark"] .lam-kpi-label { color: #9aa0b4; }
[data-bs-theme="dark"] .lam-kpi-value { color: #ede9fe; }

[data-bs-theme="dark"] .lam-table-card {
  background: #1a1530; border-color: rgba(167,139,250,.25);
  box-shadow: 0 8px 32px rgba(0,0,0,.45);
}
[data-bs-theme="dark"] .lam-table tbody td { color: #cbd5e1; border-bottom-color: rgba(167,139,250,.10); }
[data-bs-theme="dark"] .lam-table tbody tr:nth-child(even) td { background: rgba(15,23,42,0.50); }
[data-bs-theme="dark"] .lam-table tbody tr:hover td { background: rgba(124,58,237,.10) !important; }
[data-bs-theme="dark"] .lam-td-sr     { color: #ede9fe; }
[data-bs-theme="dark"] .lam-td-reason { color: #ede9fe; }
[data-bs-theme="dark"] .lam-empty { color: #64748b; }
[data-bs-theme="dark"] .lam-empty-icon { background: rgba(124,58,237,.16); color: #a78bfa; }
[data-bs-theme="dark"] .lam-skel {
  background: linear-gradient(90deg, #241c3a 25%, #322750 37%, #241c3a 63%);
  background-size: 400% 100%;
}

/* ─── RESPONSIVE ─── */
@media (max-width: 1100px) {
  .lam-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 860px) {
  /* Hero: icon + text on one row, the action button wraps to its own row
     below and stays auto-width (right-aligned) rather than stretching. */
  .lam-toolbar .dt-tabrail { max-width: 100%; overflow-x: auto; }
  .lam-root .lam-table-card .lam-toolbar .dt-search.dt-search { flex: 1 1 100%; min-width: 0; }
}
@media (max-width: 720px) {
  .lam-root { padding: 12px 12px 18px; font-size: 13px; }
}
@media (max-width: 520px) {
  .lam-kpi-grid { grid-template-columns: 1fr; }
  .lam-table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
}
@media (max-width: 400px) {
  .lam-root { padding: 10px 8px 14px; font-size: 12.5px; }
  .lam-back-btn { width: 100%; }
}

/* Search = the tab rail's track: the same 1px border, 3px padding and tint as
   .dt-tabs (so both stand 48px), with the 40px field drawn inside it by ::before
   — the icon, input and clear button all sit inside that field. */
.lam-root .lam-table-card .lam-toolbar .dt-search.dt-search {
  position: relative;
  height: 48px; min-height: 48px;
  padding: 0 14px 0 38px;
  border: 0;
  background: transparent;
  border-radius: 11px;
  box-shadow: none;
}
.lam-root .lam-table-card .lam-toolbar .dt-search.dt-search::before {
  content: ''; position: absolute; inset: 0; z-index: 0; pointer-events: none;
  border-radius: 11px;
  background: var(--vz-card-bg, #fff);
  border: 1px solid color-mix(in srgb, var(--dt-a-200) 45%, #fff);
  transition: border-color .16s, box-shadow .16s;
}
.lam-root .lam-table-card .lam-toolbar .dt-search.dt-search > * { position: relative; z-index: 1; }
.lam-root .lam-table-card .lam-toolbar .dt-search.dt-search .dt-search-icon { position: absolute; }
.lam-root .lam-table-card .lam-toolbar .dt-search.dt-search:focus-within { border: 0; box-shadow: none; }
.lam-root .lam-table-card .lam-toolbar .dt-search.dt-search:focus-within::before { border-color: var(--dt-a-400); box-shadow: 0 0 0 3px rgba(var(--dt-a-rgb), .14); }
[data-bs-theme="dark"] .lam-root .lam-table-card .lam-toolbar .dt-search.dt-search { background: transparent; border: 0; }
[data-bs-theme="dark"] .lam-root .lam-table-card .lam-toolbar .dt-search.dt-search::before { background: rgba(255, 255, 255, .03); border-color: rgba(var(--dt-a-rgb), .25); }


/* ─── Status pill + action buttons — the Customers list's own classes
   (.smc-wa / .smc-act from SalesCustomers.css, which this page doesn't load,
   so the rules are restated here). Mark-inactive adds a red .smc-act-del. ─── */
.lam-table .smc-wa {
  display: inline-flex; align-items: center;
  padding: 3px 10px; border-radius: 20px;
  font-size: 11px; font-weight: 600;
}
.lam-table .smc-wa.yes { background: #dcfce7; color: #15803d; border: 1px solid #86efac; }
.lam-table .smc-wa.no  { background: #fee2e2; color: #b91c1c; border: 1px solid #fca5a5; }
[data-bs-theme="dark"] .lam-table .smc-wa.yes { background: rgba(34,197,94,0.18); color: #86efac; border-color: rgba(34,197,94,.40); }
.lam-table .smc-wa--icon { gap: 4px; }
.lam-table .smc-wa--icon i { font-size: 12px; }
[data-bs-theme="dark"] .lam-table .smc-wa.no  { background: rgba(239,68,68,0.18); color: #fca5a5; border-color: rgba(239,68,68,.40); }
.lam-table .smc-act {
  width: 28px; height: 28px; border-radius: 8px;
  display: inline-flex; align-items: center; justify-content: center;
  cursor: pointer; flex-shrink: 0; padding: 0;
  transition: all .18s cubic-bezier(.22,1,.36,1);
  border: 1.5px solid;
}
.lam-table .smc-act-edit { border-color: #93c5fd; background: linear-gradient(135deg, #eff6ff, #dbeafe); color: #1d4ed8; }
.lam-table .smc-act-edit:hover { background: linear-gradient(135deg, #3b82f6, #1d4ed8); color: #fff; border-color: transparent; box-shadow: 0 4px 14px rgba(29,78,216,.4); transform: translateY(-2px) scale(1.08); }
.lam-table .smc-act-del { border-color: #fca5a5; background: linear-gradient(135deg, #fef2f2, #fee2e2); color: #dc2626; }
.lam-table .smc-act-del:hover:not([aria-disabled="true"]) { background: linear-gradient(135deg, #f87171, #dc2626); color: #fff; border-color: transparent; box-shadow: 0 4px 14px rgba(220,38,38,.4); transform: translateY(-2px) scale(1.08); }
/* Already inactive: nothing to do, so the button reads as off. */
.lam-table .smc-act-del[aria-disabled="true"] { opacity: .45; cursor: not-allowed; }
[data-bs-theme="dark"] .lam-table .smc-act-edit { background: rgba(59,130,246,.10); border-color: rgba(96,165,250,.35); color: #93c5fd; }
[data-bs-theme="dark"] .lam-table .smc-act-del  { background: rgba(239,68,68,.10); border-color: rgba(248,113,113,.35); color: #fca5a5; }
/* 8px between the buttons, as in the Customers actions column (gap-2). */
.lam-table .lam-actions { gap: 8px; }

/* Row actions follow the Team Vault table: Edit is the solid violet tile with a
   white icon; Delete is a soft white-to-lavender tile with a violet icon that fills
   solid violet on hover. */
.lam-table .smc-act.smc-act-edit, .lam-table .smc-act.smc-act-del { border-radius: 9px; border: 1px solid transparent; }
.lam-table .smc-act.smc-act-edit {
  color: #fff;
  background: linear-gradient(140deg, #a78bfa 0%, #7c3aed 55%, #6d28d9 100%);
  box-shadow: 0 6px 12px -6px rgba(124,58,237,.75), inset 0 1px 0 rgba(255,255,255,.3);
}
.lam-table .smc-act.smc-act-edit:hover { background: linear-gradient(140deg, #7c3aed, #6d28d9 60%, #5b21b6); box-shadow: 0 8px 16px -6px rgba(124,58,237,.7); transform: translateY(-1px); }
.lam-table .smc-act.smc-act-del {
  color: #6d28d9;
  background: linear-gradient(150deg, #ffffff 0%, #f1ebfe 100%);
  box-shadow: 0 2px 6px -2px rgba(124,58,237,.35), inset 0 1px 0 #fff;
}
.lam-table .smc-act.smc-act-del:hover:not([aria-disabled="true"]) {
  color: #fff; border-color: transparent; transform: translateY(-1px);
  background: linear-gradient(140deg, #a78bfa 0%, #7c3aed 55%, #6d28d9 100%);
  box-shadow: 0 8px 16px -6px rgba(124,58,237,.7);
}
[data-bs-theme="dark"] .lam-table .smc-act.smc-act-edit { color: #fff; border-color: transparent; background: linear-gradient(140deg, #a78bfa 0%, #7c3aed 55%, #6d28d9 100%); }
[data-bs-theme="dark"] .lam-table .smc-act.smc-act-del { color: #c4b5fd; background: rgba(139,92,246,.10); border-color: rgba(167,139,250,.30); box-shadow: none; }
[data-bs-theme="dark"] .lam-table .smc-act.smc-act-del:hover:not([aria-disabled="true"]) { color: #fff; background: #7c3aed; border-color: #7c3aed; }

.lam-table .lam-actions { align-items: center; }
.lam-sw {
  position: relative; flex-shrink: 0;
  width: 42px; height: 24px; padding: 0;
  border: 0; border-radius: 999px; cursor: pointer;
  background: linear-gradient(180deg, #e2e8f0, #cbd5e1);
  box-shadow: inset 0 1px 3px rgba(15, 23, 42, .18);
  transition: background .2s;
}
.lam-sw__knob {
  position: absolute; top: 3px; left: 3px;
  display: flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; border-radius: 50%;
  background: linear-gradient(180deg, #fff, #f1f5f9);
  box-shadow: 0 2px 4px rgba(15, 23, 42, .25);
  transition: transform .2s;
}
.lam-sw__knob::after { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #94a3b8; }
.lam-sw.is-on {
  background: linear-gradient(135deg, #a78bfa, #7c3aed 60%, #6d28d9);
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, .15), 0 0 0 3px rgba(167,139,250, .18);
}
.lam-sw.is-on .lam-sw__knob { transform: translateX(18px); }
.lam-sw.is-on .lam-sw__knob::after { background: #7c3aed; }
.lam-sw:focus-visible { outline: 2px solid #7c3aed; outline-offset: 2px; }
.lam-sw:disabled { cursor: not-allowed; opacity: .6; }
.lam-sw.is-busy { cursor: progress; opacity: .7; }
[data-bs-theme="dark"] .lam-sw:not(.is-on) {
  background: linear-gradient(180deg, #3b4a5f, #202c3c);
  box-shadow: inset 0 0 0 1px rgba(148, 163, 184, .45), inset 0 1px 3px rgba(0, 0, 0, .45);
}
[data-bs-theme="dark"] .lam-sw:not(.is-on) .lam-sw__knob::after { background: #64748b; }
`;

const TEAL_MAP: [RegExp, string][] = [
  [/#7c3aed/gi, '#0891b2'], [/#6d28d9/gi, '#0e7490'], [/#5b21b6/gi, '#155e75'], [/#4c1d95/gi, '#164e63'],
  [/#8b5cf6/gi, '#06b6d4'], [/#a78bfa/gi, '#22d3ee'], [/#c4b5fd/gi, '#67e8f9'], [/#ddd6fe/gi, '#a5f3fc'],
  [/#ede9fe/gi, '#cffafe'], [/#f5f3ff/gi, '#ecfeff'], [/#faf7ff/gi, '#f4fdff'], [/#faf5ff/gi, '#f4fdff'],
  [/#f3e8ff/gi, '#e0f7fb'], [/#efe9fb/gi, '#e3f4f8'], [/#e2d8f7/gi, '#d4f3f9'], [/#e2d4fa/gi, '#c2ecf3'],
  [/#1a1530/gi, '#0f1b2d'], [/#14101d/gi, '#0b1626'], [/#221a3a/gi, '#10233a'], [/#241c3a/gi, '#112640'], [/#322750/gi, '#1e3a52'],
  [/rgba\(\s*124\s*,\s*58\s*,\s*237/gi, 'rgba(8,145,178'], [/rgba\(\s*167\s*,\s*139\s*,\s*250/gi, 'rgba(34,211,238'],
  [/rgba\(\s*139\s*,\s*111\s*,\s*232/gi, 'rgba(8,145,178'], [/rgba\(\s*139\s*,\s*92\s*,\s*246/gi, 'rgba(6,182,212'],
  [/rgba\(\s*76\s*,\s*29\s*,\s*149/gi, 'rgba(22,78,99'], [/rgba\(\s*196\s*,\s*181\s*,\s*253/gi, 'rgba(103,232,249'],
  [/rgba\(\s*216\s*,\s*180\s*,\s*254/gi, 'rgba(165,243,252'],
];

export const toLeadAckTeal = (css: string) => TEAL_MAP.reduce((s, [re, to]) => s.replace(re, to), css);

/* Master Control Center only: rows take the other masters' tints (.mp-inv .dt-table in
   master.css) instead of this sheet's own cell fills. */
const MASTER_ONLY_CSS = `
/* The card ends where the other masters' cards end. */
.lam-root.mp-inv { padding-bottom: 0; }
.lam-root.mp-inv .lam-table tbody tr:nth-child(even) td,
.lam-root.mp-inv .lam-table tbody tr:hover td { background: transparent !important; }
`;

export const LEAD_ACK_CSS_TEAL = toLeadAckTeal(LEAD_ACK_CSS) + MASTER_ONLY_CSS;
