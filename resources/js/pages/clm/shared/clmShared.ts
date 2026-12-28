import { useEffect, useRef, useState } from 'react';
import api, { isCanceled } from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import './clm-page.css';
import './clm-masters.css';

/**
 * What to say when a CLM list fails to load.
 *
 * Every one of these screens caught its load with `.catch(() => toast.error(
 * 'Load failed', 'Could not load X'))`, which threw the error away. So an
 * intermittent failure reported as "sometimes it shows load failed" carried
 * nothing anyone could act on — not the status, not the server's message, not
 * even whether a request had reached the server at all.
 *
 * Two of them are not failures and say nothing:
 *
 *  • a cancelled request — the reader navigated away, or pressed Stop. There
 *    is no error to report, and three red toasts for leaving a page is how a
 *    quick click through the menu ends up looking broken.
 *  • a 401 — the session went while the tab sat idle. The api client is
 *    already sending the reader to /login; a stack of red toasts on the way
 *    out tells them nothing they can use.
 *
 * Anything else keeps the server's own words where there are any, so the next
 * report names the cause instead of the symptom.
 */
export function clmApiProblem(err: unknown, fallback = 'Please try again.'): string {
  const res = (err as { response?: { status?: number; data?: unknown } })?.response;
  const d = res?.data && typeof res.data === 'object' && !(res.data instanceof Blob)
    ? res.data as { message?: string; errors?: Record<string, string[]> } : undefined;
  const first = d?.errors ? Object.values(d.errors)[0]?.[0] : undefined;
  if (first || d?.message) return (first || d?.message) as string;
  if (res?.status === 403) return 'You do not have permission to do this.';
  if (!res) return 'The server could not be reached. Check your connection and try again.';
  return fallback;
}

export async function clmBlobProblem(err: unknown, fallback: string): Promise<string> {
  const res = (err as { response?: { status?: number; data?: unknown } })?.response;
  if (res?.data instanceof Blob) {
    try {
      const d = JSON.parse(await res.data.text()) as { message?: string; errors?: Record<string, string[]> };
      const first = d?.errors ? Object.values(d.errors)[0]?.[0] : undefined;
      if (first || d?.message) return (first || d.message) as string;
    } catch {  }
  }
  return clmApiProblem(err, fallback);
}

export async function clmTemplateGuard<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch (e) { throw Object.assign(new Error('template'), { userMessage: await clmBlobProblem(e, 'Please try again.') }); }
}

export async function clmCheckGuard<T>(run: Promise<T>): Promise<T> {
  try { return await run; }
  catch (e) { throw new Error(clmApiProblem(e, 'The file could not be checked. Please try again.')); }
}

export const CLM_ALL_MAX = 5000;
export async function clmFetchAll<T>(url: string, params: Record<string, unknown> = {}): Promise<T[]> {
  const size = 200;
  const page = (n: number) => api.get<{ data?: T[]; total?: number }>(url, { params: { ...params, per_page: size, page: n } });
  const first = (await page(1)).data;
  const rows = [...(first?.data ?? [])];
  const pages = Math.min(Math.ceil(Number(first?.total ?? rows.length) / size), CLM_ALL_MAX / size);
  for (let n = 2; n <= pages; n += 4) {
    const batch = await Promise.all(Array.from({ length: Math.min(4, pages - n + 1) }, (_, i) => page(n + i)));
    for (const b of batch) rows.push(...(b.data?.data ?? []));
  }
  return rows;
}

export const CLM_IMPORT_CHUNK = 1000;

export async function clmImportInChunks<T extends { row: number }>(url: string, rows: T[]): Promise<{ imported: number; failed: Map<number, string>; warnings: string[] }> {
  let imported = 0;
  const failed = new Map<number, string>();
  const warnings: string[] = [];
  for (let i = 0; i < rows.length; i += CLM_IMPORT_CHUNK) {
    const part = rows.slice(i, i + CLM_IMPORT_CHUNK);
    try {
      const { data } = await api.post<{ imported?: { row: number }[]; failed?: { row: number; reason: string }[]; warnings?: { row?: number; name?: string; message?: string }[] }>(url, { rows: part });
      for (const w of data?.warnings ?? []) if (w?.message) warnings.push(`Row ${w.row ?? '?'}: ${w.message}`);
      imported += data?.imported?.length ?? 0;
      for (const f of data?.failed ?? []) failed.set(f.row, f.reason);
    } catch (e) {
      const why = clmApiProblem(e);
      if (i === 0) throw Object.assign(new Error('failed'), { serverMessage: why });
      for (const r of rows.slice(i)) failed.set(r.row, `Not imported: ${why}`);
      break;
    }
  }
  return { imported, failed, warnings };
}

export const clmImportWarning = (warnings: string[]): string | undefined => (warnings.length
  ? `${warnings.length} imported row(s) have a warning. ${warnings[0]}${warnings.length > 1 ? ` (+${warnings.length - 1} more)` : ''}`
  : undefined);

export function loadFailed(
  toast: { error: (title: string, message?: string) => void },
  what: string,
  err: unknown,
): void {
  if (isCanceled(err)) return;
  const res = (err as { response?: { status?: number; data?: { message?: string } } })?.response;
  if (res?.status === 401) return;

  const said = res?.data?.message;
  if (said) { toast.error('Load failed', said); return; }
  if (res?.status) { toast.error('Load failed', `Could not load ${what} — the server returned ${res.status}.`); return; }
  /* No response at all: the request never completed — offline, a dropped
     connection, or the server not answering. */
  toast.error('Load failed', `Could not load ${what} — the server could not be reached.`);
}
/* ─────────────────────────────────────────────────────────────────────────
 * CLM Master Management — shared visual tokens + base CSS.
 *
 * Faithful port of the design tokens from the CLM-Master.html prototype:
 *
 *   - `.clm-head-strip`  Cyan-tinted gradient header card with left rainbow
 *                        stripe, gradient-circle icon with green status dot,
 *                        breadcrumb + title + sub, and gradient teal Add btn.
 *   - `.clm-bref-box`    "What We Are Doing Here" collapsible info card with
 *                        Step 01–05 tiles in a responsive grid.
 *   - `.clm-page-card`   White card wrapper with cyan-tinted border.
 *
 * Each master page (Segment, Authority, KYC, DD, TL, QC, Trade Documents,
 * T&C, Agreements, Clause Library, Document Control Panel) renders under
 * a `clm-root` wrapper and pulls in CLM_CSS so the cyan/teal design stays
 * consistent across the module.
 *
 * Page-specific tweaks (extra table columns, badge colours for new value
 * types, etc.) go into a tiny per-page CSS string and are concatenated
 * after CLM_CSS via `<style>{CLM_CSS + PAGE_CSS}</style>`.
 * ───────────────────────────────────────────────────────────────────────── */

export const CLM_CSS = `
/* NOTE: the app footer is intentionally left UNSTYLED here so it matches every
   other module (a neutral surface, see resources/css/app.css). The old
   body.clm-active teal-gradient footer override was removed so CLM no longer
   stands out with a cyan footer band. */
/* WorklistPager is violet app-wide; recolour to CLM cyan, scoped to .clm-root
   (the pager renders inside it) so other modules keep the violet pager. */
.clm-root .wl-pager, .clm-root .tc-wl-pag { border-top-color: #a5e8f5; background: linear-gradient(90deg, #f0fdff 0%, #e6fafe 40%, #f0fdff 100%); }
.clm-root .tc-wl-info, .clm-root .tc-wl-rows { color: #0e7490; border-color: #a5e8f5; }
.clm-root .tc-wl-info .tc-wl-hl, .clm-root .tc-wl-rows select { color: #0891b2; }
.clm-root .tc-wl-range { background: linear-gradient(135deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); box-shadow: 0 3px 12px rgba(8,145,178,.4), 0 1px 0 rgba(255,255,255,.2) inset; }
/* Dark mode — the light-cyan overrides above out-specify the base dark pager
   styles, so re-state them for dark with a higher-specificity .clm-root prefix.
   The cyan page-count pill (.tc-wl-range) stays as-is; it reads fine on dark. */
[data-bs-theme="dark"] .clm-root .wl-pager, [data-bs-theme="dark"] .clm-root .tc-wl-pag { border-top-color: rgba(6,182,212,.30); background: linear-gradient(90deg, #0b1220 0%, #0e1726 45%, #0b1220 100%); }
[data-bs-theme="dark"] .clm-root .tc-wl-info, [data-bs-theme="dark"] .clm-root .tc-wl-rows, [data-bs-theme="dark"] .clm-root .tc-wl-btn { color: #67e8f9; border-color: rgba(6,182,212,.30); background: rgba(255,255,255,.05); }
[data-bs-theme="dark"] .clm-root .tc-wl-info .tc-wl-hl, [data-bs-theme="dark"] .clm-root .tc-wl-rows select { color: #a5f3fc; }
[data-bs-theme="dark"] .clm-root .tc-wl-btn:hover:not(:disabled) { background: rgba(255,255,255,.10); border-color: #22d3ee; }
.clm-root .tc-wl-btn { border-color: #a5e8f5; color: #0891b2; }
.clm-root .tc-wl-btn:hover:not(:disabled) { border-color: #0891b2; box-shadow: 0 4px 12px rgba(8,145,178,.25); }
.clm-root {
  padding: 0;
  /* 8px above, from .page-content, like every other page. The -8px pull that
     used to be here cancelled that padding exactly, so a CLM page started
     flush against the menu while its own left and right edges kept the 8px —
     the top was the odd one out. */
  margin-top: 0;
  width: 100%;
  font-family: var(--font-sans);
  font-size: 14px;
  letter-spacing: normal;
  color: #0F172A;
  /* One gap between the header strip, the "What We Are Doing Here" box and the
     table card — the same 8px the rest of the product uses (.page-content sets
     it on the other three sides). Was 10px, which is close enough to look like
     a mistake rather than a choice. */
  display: flex; flex-direction: column; gap: 8px;
  background: transparent;
  box-sizing: border-box;
}
.clm-root * { box-sizing: border-box; }

/* ── Generic page card ── */
.clm-page-card {
  background: #fff;
  border: 1px solid rgba(6,182,212,.2);
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 2px 10px rgba(6,182,212,.08), 0 1px 3px rgba(15,23,42,.04);
}

/* ──────────────────────────────────────────────────────────
 * HEADER STRIP — cyan-tinted gradient card with left rainbow
 * stripe + icon (with green status dot) + title + Add button.
 * Mirrors the prototype's "Card 1" block on every page.
 * ────────────────────────────────────────────────────────── */
.clm-head-strip {
  background: linear-gradient(110deg, #e0f9fd 0%, #cef8ff 18%, #d0f4f9 45%, #baeef7 75%, #a0e8f2 100%);
  border: 1px solid rgba(6,182,212,.2);
  border-radius: 16px;
  position: relative; overflow: hidden;
  display: flex; align-items: center; justify-content: space-between;
  padding: 0 20px; min-height: 58px; gap: 14px;
  box-shadow: 0 2px 10px rgba(6,182,212,.10);
}
.clm-head-strip::before {
  content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 5px;
  background: linear-gradient(180deg, #22d3ee, #0891b2, #0e7490);
}
.clm-head-strip::after {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%;
  background: linear-gradient(180deg, rgba(255,255,255,.5), transparent);
  pointer-events: none;
}
.clm-head-strip > * { position: relative; z-index: 1; }
.clm-head-strip-left { display: flex; align-items: center; gap: 13px; padding-left: 10px; min-width: 0; }
.clm-head-strip-ico-wrap { position: relative; flex-shrink: 0; }
.clm-head-strip-ico {
  width: 38px; height: 38px; border-radius: 12px;
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, #06b6d4, #0891b2, #0e7490);
  color: #fff;
  box-shadow: 0 0 0 3px rgba(6,182,212,.22), 0 4px 12px rgba(8,145,178,.40);
}
.clm-head-strip-dot {
  position: absolute; bottom: -1px; right: -1px;
  width: 10px; height: 10px; border-radius: 50%;
  background: linear-gradient(135deg, #4ade80, #22c55e);
  border: 2px solid #cef8ff;
  box-shadow: 0 0 5px rgba(34,197,94,.45);
}
.clm-head-strip-text { min-width: 0; }
/* Supplier Management's strip: .s360m .cstrip__title / __sub in
   shipment-360.css — 14.5px at -.4px over 10px/500. CLM ran 18px over 12px,
   so a CLM header read a size larger than the P2P one beside it. (An earlier
   pass matched the .s360m.dvt variant, which is the 18px one — the Supplier
   page uses the plain rule.)
   Two deliberate departures: the weight is 700, not Supplier's 800, and the
   colour stays CLM's own teal. This aligns the size, not the module's
   identity. */
.clm-head-strip-title {
  font-size: 14.5px; font-weight: 700; color: #0c4a6e;
  letter-spacing: -.4px; line-height: 1.2;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.clm-head-strip-sub {
  font-size: 10px; font-weight: 500; color: #0e7490;
  opacity: .85; margin-top: 2px; line-height: 1.3;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* 40px, the one button height in CLM — the same as the modal's Cancel and
   Save, so the control that opens a dialog matches the two that close it. */
.clm-add-btn {
  position: relative; overflow: hidden; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  height: 40px; box-sizing: border-box;
  /* 0 18px / radius 10 / 12.5px-700 — the Create CTC Agreement button's spec,
     which is the one CLM button the whole module is measured against. This
     ran 13px on 0 20px, a half-step of type and 2px of padding away from it. */
  padding: 0 18px; border: none; cursor: pointer;
  border-radius: 10px; font-family: inherit;
  font-size: 12.5px; font-weight: 700; color: #fff;
  background: linear-gradient(135deg, #06b6d4, #0891b2, #0e7490);
  box-shadow: 0 4px 14px rgba(8,145,178,.44), inset 0 1px 0 rgba(255,255,255,.18);
  transition: transform .18s ease, box-shadow .22s ease;
}
.clm-add-btn::before {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%;
  background: linear-gradient(180deg, rgba(255,255,255,.18), transparent);
  border-radius: 10px 10px 0 0; pointer-events: none;
}
.clm-add-btn:hover { transform: translateY(-1px); box-shadow: 0 6px 20px rgba(8,145,178,.55), inset 0 1px 0 rgba(255,255,255,.18); }

/* ──────────────────────────────────────────────────────────
 * BREF-BOX — "What We Are Doing Here" expandable info panel.
 * Mirrors the prototype's "Card 2" block on every page.
 * ────────────────────────────────────────────────────────── */
.clm-bref { background: #fff; border: none; border-radius: 0; overflow: hidden; position: relative; }
.clm-bref::before {
  content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px;
  background: linear-gradient(180deg, #67e8f9, #0891b2, #0e7490);
  z-index: 10;
}
.clm-bref-head {
  position: relative; overflow: hidden;
  display: flex; align-items: center; gap: 12px;
  padding: 7px 12px;
  background: linear-gradient(110deg, #f0fdff 0%, #e8fbfd 30%, #d8f8fc 60%, #caf5fa 80%, #baf2f9 100%);
  border-bottom: 1px solid #A5F3FC;
  cursor: pointer; user-select: none;
  transition: background .18s;
  min-height: 48px;
}
.clm-bref-head:hover { background: linear-gradient(110deg, #e8fbfd 0%, #cff9fc 30%, #c4f3f9 60%, #b3eef7 80%, #a2eaf6 100%); }
.clm-bref-head::after {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%;
  background: linear-gradient(180deg, rgba(255,255,255,.6), transparent);
  pointer-events: none;
}
.clm-bref.collapsed .clm-bref-head { border-bottom-color: transparent; }
.clm-bref-ico {
  width: 36px; height: 36px; border-radius: 11px; flex-shrink: 0;
  background: linear-gradient(135deg, #06b6d4 0%, #0891b2 55%, #0e7490 100%);
  display: flex; align-items: center; justify-content: center; color: #fff;
  position: relative; z-index: 1;
  box-shadow: 0 0 0 3px rgba(6,182,212,.20), 0 4px 12px rgba(8,145,178,.36);
}
.clm-bref-mid { flex: 1; display: flex; flex-direction: column; gap: 3px; min-width: 0; position: relative; z-index: 1; }
.clm-bref-row { display: flex; align-items: center; gap: 9px; }
.clm-bref-label { font-size: 9.5px; font-weight: 500; letter-spacing: -.2px; color: #0891b2; line-height: 1; white-space: nowrap; flex-shrink: 0; }
.clm-bref-sep { width: 1px; height: 13px; background: #A5E8F5; flex-shrink: 0; }
.clm-bref-title { font-size: 11px; font-weight: 500; color: #0c4a6e; letter-spacing: -.2px; line-height: 1; white-space: nowrap; }
.clm-bref-sub { font-size: 9.5px; font-weight: 500; color: #0e7490; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.clm-bref-toggle {
  width: 26px; height: 26px; border-radius: 8px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  background: rgba(255,255,255,.75); border: 1.5px solid rgba(8,145,178,.22); color: #0891b2;
  transition: transform .24s cubic-bezier(.22,1,.36,1), background .15s, box-shadow .15s;
  box-shadow: 0 1px 4px rgba(8,145,178,.10), inset 0 1px 0 rgba(255,255,255,.9);
  position: relative; z-index: 1;
}
.clm-bref-head:hover .clm-bref-toggle { background: rgba(255,255,255,.95); border-color: rgba(8,145,178,.40); box-shadow: 0 2px 8px rgba(6,182,212,.18), inset 0 1px 0 rgba(255,255,255,.9); }
.clm-bref.collapsed .clm-bref-toggle { transform: rotate(-90deg); }
.clm-bref-body {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  background: linear-gradient(180deg, #F0F9FF 0%, #F8FAFC 100%);
  gap: 0; overflow: hidden;
  max-height: 320px; opacity: 1;
  transition: max-height .3s cubic-bezier(.22,1,.36,1), opacity .22s;
}
.clm-bref.collapsed .clm-bref-body { max-height: 0; opacity: 0; }
.clm-bref-item {
  position: relative; padding: 10px 11px 11px;
  background: #fff; margin: 7px 5px;
  border-radius: 11px; border: 1.5px solid #E4EFF5;
  transition: box-shadow .18s, border-color .18s, transform .18s;
  display: flex; flex-direction: column; gap: 0; overflow: hidden;
  box-shadow: 0 1px 4px rgba(15,23,42,.04);
}
.clm-bref-item:first-child { margin-left: 7px; }
.clm-bref-item:last-child  { margin-right: 7px; }
.clm-bref-item:hover { border-color: #67E8F9; box-shadow: 0 6px 18px rgba(6,182,212,.14), 0 1px 4px rgba(15,23,42,.04); transform: translateY(-2px); }
.clm-bref-item::before {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 3px;
  border-radius: 11px 11px 0 0;
  background: linear-gradient(90deg, #06b6d4, #0891b2);
}
.clm-bref-item-top { display: flex; align-items: center; gap: 6px; margin-bottom: 0; }
.clm-bref-item-ico { width: 16px; height: 16px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; color: #0891b2; }
.clm-bref-item-num { font-size: 8.5px; font-weight: 500; letter-spacing: .12em; text-transform: uppercase; color: #94A3B8; line-height: 1; }
.clm-bref-item-title { font-size: 11px; font-weight: 500; color: #0F172A; letter-spacing: -.2px; line-height: 1.25; margin-bottom: 3px; margin-top: 5px; }
.clm-bref-item-desc { font-size: 9.5px; font-weight: 500; color: #94A3B8; line-height: 1.4; }
@media (max-width: 1100px) { .clm-bref-body { grid-template-columns: repeat(4, 1fr); } }
@media (max-width: 700px)  { .clm-bref-body { grid-template-columns: repeat(2, 1fr); } }

.clm-tab {
  display: inline-flex; align-items: center; gap: 7px;
  /* The shared rail's geometry and type: a 40px tab on 0 14px, 12.5px/700
     with no inherited tracking, on a 1px border. CLM ran 13px/600 on 8px 16px
     with a 1.5px border, so its rail read differently from every other
     module's; it then sat at 34px, the DataTable .dt-tab default that HRMS
     still uses, until Customers / Consignee / QPI moved the house tab to 40px
     (f4ecf29f) and every CLM rail followed. Change it here and the master
     pages follow; the five inline rails (Case to Case, Agreements We Sent,
     Agreements To Approve, Buyer and Supplier Profile) carry their own copy. */
  padding: 0 14px; height: 40px; border-radius: 8px; box-sizing: border-box;
  font-family: var(--font-sans);
  /* The Customers rail, measured, in teal. An inactive tab there is NOT a
     tinted chip: it is transparent with the accent as its ink and a hairline
     lift, so only the selected tab carries fill. CLM had it the other way
     round — every tab a filled chip — which is why the two rails read as
     different controls even at identical geometry.
     650, not 700, is the weight Customers and HRMS render (DataTable.css:1166;
     DM Sans is a variable face, so it is a real weight). */
  font-size: 12.5px; font-weight: 650; color: #0e7490;
  cursor: pointer;
  /* Transparent rather than absent, so selecting a tab does not move the rail
     by a pixel. */
  border: 1px solid transparent;
  background: transparent;
  /* No shadow at rest. The fill and border are already transparent so the
     rail shows through, but a 1px shadow still drew a faint card edge round
     every tab — four of them in a row read as four outlined boxes sitting in
     the capsule rather than as one band with a selection in it. Case to Case,
     which is the rail these are measured against, carries none. The lift
     belongs to hover and to the selected tab; those are the two states that
     are meant to be objects. */
  overflow: hidden;
  /* Neither colour nor background eases — same reason as .clm-pill. The
     active tab's background is a gradient, which snaps the instant the class
     lands, so animating the colour left slate-grey text sitting on an
     already-dark tab for 150ms. Only the shadow and the border, which have
     nothing behind them to clash with, still ease. */
  transition: box-shadow .22s ease, border-color .15s ease;
  white-space: nowrap; letter-spacing: 0; position: relative; z-index: 1;
}
/* A white chip lifting off the rail, with no outline. The teal wash plus a
   visible border read as a second, half-selected state next to the filled
   active tab — hover should say "this is under the pointer", not "this is
   nearly chosen". The lift comes from the shadow alone. */
.clm-tab:hover { background: #fff; border-color: transparent; color: #0891b2; box-shadow: 0 2px 6px rgba(16,24,40,.12); }
/* The selected tab, measured off Customers: three stops a-400 → a-600 at 55%
   → a-700, one lifted shadow and a lit top edge. CLM ran four stops under a
   0 5px 14px .5 shadow with a sunk bottom inset as well, which sat heavier
   than the same tab on Sales. The weight does NOT change with selection —
   lettering that thickens on click is what made the rail look like it moved. */
.clm-tab.active {
  background: linear-gradient(135deg, #22d3ee, #0891b2 55%, #0e7490);
  /* The border stays 1px and turns transparent, so the tab keeps its width on
     selection. But a background is placed against the PADDING box by default,
     which paints the strip under that transparent border with the ramp's edge
     colour extended outward - the lightest stop, on a 135deg ramp - and that
     reads as a pale line down the left and across the top of the selected tab.
     Against the border box the ramp simply runs to the edge. */
  background-origin: border-box;
  color: #fff; border-color: transparent;
  box-shadow: 0 6px 16px -5px rgba(6,182,212,.55), inset 0 1px 0 rgba(255,255,255,.25);
  text-shadow: 0 1px 2px rgba(14,116,144,.4);
}
.clm-tab.active:hover { opacity: .95; }

/* Search input */
.clm-search {
  display: flex; align-items: center; gap: 8px;
  /* The employee list's field, in CLM's teal. HRMS paints .dt-search as a
     TINTED box — a top-lit wash of its own accent-50, a soft accent-200
     hairline at 55% white, an accent-400 icon and a placeholder mixed 60%
     accent-400 / 40% slate — on an 11px radius. CLM's was flat white with a
     grey placeholder on an 8px radius, which is why the two read as different
     controls side by side. These are the same mixes resolved against the teal
     ramp (#f0fdff / #a5f3fc / #22d3ee) that CLM already uses.
     42px, the toolbar height the shared .dt-search uses — CLM's 34px box
     sat visibly shallower than the same bar on HRMS. */
  /* 48px — the tab rail's height, and the one number every toolbar control in
     CLM states. A rail is a 40px tab inside 3px of padding and a 1px border
     each side, so 48 is the only height a visible capsule can have while the
     tab stays 40. .ops-search in useOpsTheme.ts carries the same 48 for the
     operations pages. It was briefly 43.5, which left every rail standing
     4.5px proud of its own search. */
  padding: 0 14px; height: 48px;
  border: 1.5px solid #cef8fd; border-radius: 11px;
  /* Three stops from white, not two near-identical tints. #f6feff to #f0fdff
     is a six-value difference — flat enough that the field read as a painted
     rectangle. Starting at pure white and ending on the accent-50 gives the
     surface somewhere to travel, which is what makes it look lit. */
  background: linear-gradient(180deg, #ffffff 0%, #f4fdff 48%, #e8fbff 100%);
  /* Fixed, for the same reason as .ops-search (QA #107): a growable search
     resizes itself as the tab counts beside it change. */
  flex: 0 0 500px; max-width: 100%; min-width: 0;
  /* Only the focus chrome (border + glow) transitions. Width is deliberately
     NOT animated — as a flex item this bar's width changes when the page gains
     a scrollbar on data load, and animating that reflow made the search bar
     (and the controls beside it) flicker/settle on every load. */
  transition: border-color .15s ease, box-shadow .15s ease;
  /* Gloss, not lift. The old 4px teal drop shadow under a flat white box read
     as a raised card rather than an input, so it was removed — but with
     nothing in its place the field went dead flat.
     What is here instead is almost all INSET: a bright hairline along the top
     edge, where a lit surface catches the light, and a faint accent line along
     the bottom where it falls away. The outer shadow is deliberately tiny — 1px
     of contact and a 3px blur pulled back by -4 — enough to seat the field on
     the toolbar without lifting it off. */
  box-shadow:
    inset 0 1px 0 rgba(255,255,255,.95),
    inset 0 -1px 0 rgba(6,182,212,.07),
    0 1px 2px rgba(8,145,178,.06),
    0 3px 8px -4px rgba(8,145,178,.14);
}
/* The focus ring replaces the whole box-shadow, so the top highlight has to be
   restated or the field goes flat at the moment it is being used. */
.clm-search:focus-within {
  border-color: #22d3ee;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.95), 0 0 0 3px rgba(6,182,212,.14);
}
.clm-search input { flex: 1; min-width: 0; border: none; outline: none; font-size: 13px; font-weight: 500; background: transparent; color: #0c4a6e; font-family: inherit; }
/* The magnifier. Every CLM page writes its own inline <svg> at width="13" with
   a hard-coded stroke — some slate, some teal — so size and colour are set
   here instead: CSS beats an SVG presentation attribute, which means one rule
   fixes all fourteen without touching their markup. 16px glyph + 8px gap on a
   14px inset puts the query text 38px from the edge, where HRMS's sits. */
.clm-search > svg { width: 16px; height: 16px; flex-shrink: 0; stroke: #22d3ee; }
.clm-search input::placeholder { color: #50c0d8; font-weight: 500; }
/* Neutralise the browser autofill highlight on the search field. Chrome
   paints autofilled / previously-searched inputs with a pale fill (yellow/
   cyan in light mode, near-white in dark) that overrides our transparent
   input bg and shows up as a tinted "shimmer" across the bar. The 1000px
   inset box-shadow trick is the only way to repaint that internal surface —
   here it's the light search bg; the dark-mode override below swaps it. */
.clm-search input:-webkit-autofill,
.clm-search input:-webkit-autofill:hover,
.clm-search input:-webkit-autofill:focus,
.clm-search input:-webkit-autofill:active {
  -webkit-text-fill-color: #0c4a6e;
  caret-color: #0c4a6e;
  -webkit-box-shadow: 0 0 0 1000px #f6feff inset !important;
  box-shadow: 0 0 0 1000px #f6feff inset !important;
  transition: background-color 9999s ease-in-out 0s;
}

/* ──────────────────────────────────────────────────────────
 * Toolbar section heading  (.clm-total — see ClmSubHead)
 *
 * This used to be a compound "Total" badge: a 48px gradient icon tile, a
 * filled teal label and a white number, all welded into one slab. It sat at
 * the left of an otherwise empty toolbar row and was the heaviest thing on
 * pages whose job is to list a handful of short names — a count given the
 * visual weight of a primary control, saying nothing the column headers below
 * it did not already say.
 *
 * It is a section heading now: the name of what the table holds, a count chip,
 * and a line underneath describing it.
 * ────────────────────────────────────────────────────────── */
/* Indented past the toolbar's own 8px so the heading has a left edge of its
   own instead of reading as the table's top row. */
.clm-total {
  display: flex; align-items: center;
  height: auto; min-height: 48px; box-sizing: border-box;
  padding-left: 12px;
  background: none; border: 0; border-radius: 0; box-shadow: none;
  overflow: visible; flex-shrink: 0;
}
/* align-items MUST be stated on the text column. .clm-total is a row with
   align-items:center; a column that inherits that value centres its children
   horizontally, which left the title — narrower than its subtitle — indented
   by half the difference instead of sharing its left edge. */
.clm-subhead-text {
  display: flex; flex-direction: column; align-items: flex-start;
  justify-content: center; gap: 2px; min-width: 0;
}
/* 14.5px/800 at -.3px over 10px/500 — the page header strip's own title and
   sub sizes (.clm-head-strip-title / -sub), so a toolbar heading reads as the
   same kind of thing one level down rather than a third scale on the page. */
.clm-subhead-title {
  display: inline-flex; align-items: center; gap: 9px;
  color: #0c4a6e;
  font-size: 14.5px; font-weight: 800; letter-spacing: -.3px; line-height: 1.2;
  white-space: nowrap;
}
.clm-subhead-sub {
  color: #0e7490; opacity: .85;
  font-size: 10px; font-weight: 500; line-height: 1.3;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* The count, as the tab rail's own chip (.clm-tab-count) renders it: a pale
   accent disc on an accent hairline, tabular so the row does not breathe when
   the number changes width. */
.clm-subhead-count {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 26px; height: 20px; padding: 0 7px;
  background: #cffafe; color: #0e7490;
  border: 1px solid rgba(6,182,212,.30);
  border-radius: 999px;
  font-size: 10.5px; font-weight: 800; line-height: 1; letter-spacing: 0;
  font-variant-numeric: tabular-nums;
}
[data-bs-theme="dark"] .clm-subhead-title { color: #e2e8f0; }
[data-bs-theme="dark"] .clm-subhead-sub   { color: #7dd3fc; }
[data-bs-theme="dark"] .clm-subhead-count {
  background: rgba(6,182,212,.18); color: #67e8f9; border-color: rgba(34,211,238,.30);
}
/* Master Control Center header insets, as on the Master lists: 12px sides
 * plus 6px before the icon, the What We Are Doing Here strip lined up under it. */
.clm-mc .clm-head-strip { padding: 0 12px; }
.clm-mc .clm-head-strip-left { padding-left: 6px; }
.clm-mc .clm-bref-head { gap: 13px; padding: 7px 12px 7px 18px; }
.clm-mc .clm-bref-ico { width: 38px; height: 38px; border-radius: 12px; }

/* Code chip */
.clm-code-pill {
  display: inline-block;
  font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; font-weight: 500; letter-spacing: .05em;
  color: #0891b2;
  background: linear-gradient(135deg, rgba(8,145,178,.10), rgba(6,182,212,.06));
  padding: 4px 9px; border-radius: 7px;
  border: 1px solid rgba(6,182,212,.25);
  white-space: nowrap;
}

/* Overflow popover (opened from a +N count badge in a table cell). Positioned
   inline (fixed left/top), but colours come from here so it follows dark mode. */
.clm-pop { background: #fff; border: 1.5px solid #99f6e4; box-shadow: 0 16px 40px rgba(0,0,0,.18); -webkit-overflow-scrolling: touch; overscroll-behavior: contain; }
.clm-pop::-webkit-scrollbar { width: 8px; }
.clm-pop::-webkit-scrollbar-thumb { background: rgba(6,182,212,.35); border-radius: 8px; }
.clm-pop::-webkit-scrollbar-track { background: transparent; }
.clm-pop-title { color: #0d9488; }
.clm-pop-row-alt { background: #f0fdfa; }
[data-bs-theme="dark"] .clm-pop { background: #0f172a; border-color: rgba(6,182,212,.35); box-shadow: 0 16px 40px rgba(0,0,0,.5); }
[data-bs-theme="dark"] .clm-pop-title { color: #5eead4; }
[data-bs-theme="dark"] .clm-pop-row-alt { background: rgba(255,255,255,.04); }
/* Violet variant — the purple Customer form. Colours live here, not inline, so
   the striped rows and the pills follow dark mode instead of staying white. */
.clm-pop-violet { border-color: #ddd6fe; }
.clm-pop-violet .clm-pop-title { color: #7c3aed; }
.clm-pop-violet .clm-pop-row-alt { background: #f5f3ff; }
.clm-pop-pill-violet { display: inline-block; font-family: 'Geist Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .05em; color: #6d28d9; background: linear-gradient(135deg, rgba(124,58,237,.10), rgba(124,58,237,.06)); padding: 4px 9px; border-radius: 7px; border: 1px solid rgba(124,58,237,.25); white-space: normal; word-break: break-word; }
[data-bs-theme="dark"] .clm-pop-violet { border-color: rgba(139,92,246,.45); }
[data-bs-theme="dark"] .clm-pop-violet .clm-pop-title { color: #c4b5fd; }
[data-bs-theme="dark"] .clm-pop-violet .clm-pop-row-alt { background: rgba(139,92,246,.10); }
[data-bs-theme="dark"] .clm-pop-pill-violet { color: #ddd6fe; background: rgba(139,92,246,.18); border-color: rgba(139,92,246,.40); }

/* Badges */
.clm-badge {
  display: inline-block;
  padding: 3px 10px; border-radius: 999px;
  font-size: 10.5px; font-weight: 600;
  border: 1px solid; white-space: nowrap;
  letter-spacing: .01em; line-height: 1.35;
}
.clm-badge-teal    { background: rgba(8,145,178,.08); color: #0891b2; border-color: rgba(6,182,212,.22); }
.clm-badge-violet  { background: rgba(124,58,237,.07); color: #7c3aed; border-color: rgba(124,58,237,.22); }
/* Full-page master shimmer — while <ShimmerClmMaster> is mounted (only during
   load), hide every other direct child of .clm-root so the skeleton replaces
   the whole page instead of stacking on top of the real content. */
.clm-root:has(> .clm-fullpage-shimmer) > *:not(.clm-fullpage-shimmer):not(style) { display: none !important; }

/* ──────────────────────────────────────────────────────────
 * MODAL — gradient teal head, body with cyan gradient bg.
 * ────────────────────────────────────────────────────────── */
/* When ANY CLM modal is open, lock selection of the page BEHIND it so Ctrl+A /
 * drag-select can't grab and copy the background. :has() matches the portaled
 * .clm-modal-bd anywhere under <body>; the backdrop re-enables selection for the
 * modal's own content below (so this covers modals that don't call
 * useSelectionLock without touching each one). */
body:has(.clm-modal-bd) { -webkit-user-select: none; user-select: none; }

.clm-modal-bd {
  position: fixed; inset: 0; z-index: 200000;
  background: rgba(7,30,50,.6); backdrop-filter: blur(8px);
  display: flex; align-items: center; justify-content: center;
  padding: 20px; animation: clmFadeIn .18s ease both;
  /* While the modal is open, useSelectionLock sets user-select:none on <body>
     to stop Ctrl+A / drag-select from grabbing the background. Re-enable it
     here so the modal's own content stays selectable/copyable. */
  -webkit-user-select: text; user-select: text;
}
/* The family is STATED here, not inherited. Every CLM modal is portalled to
   <body>, so it leaves .clm-root — and the var(--font-sans) that rule sets —
   behind and lands in whatever Velzon puts on the body, which is Rubik. Each
   control inside says font-family: inherit and therefore inherited the wrong
   face: the footer's Save and Cancel came out 12.5px Rubik while the Create
   CTC Agreement button they were matched to is 12.5px DM Sans, which carries
   less ink at the same size and weight.
   The box drawer (.vti-dw-modal-backdrop) and the Zebra dialog (.s4zv-ov) hit
   this and fixed it the same way; CLM's modals had not. */
.clm-modal-bd {
  font-family: var(--font-sans);
  -webkit-font-smoothing: antialiased;
}
/* MasterSelect portals its dropdown menu to <body> at z-index 11000.
   CLM modal backdrop is at 200000 — without this override, the
   portalled menu sits behind the modal and the user sees an empty
   dropdown. Bumping all portalled dropdowns above the CLM modal so
   they remain visible inside the Add/Edit forms. */
body > .dropdown-menu.master-select-menu,
.master-select-menu.dropdown-menu { z-index: 250000 !important; }
@keyframes clmFadeIn { from { opacity: 0 } to { opacity: 1 } }

/* ── Dark mode ── */
[data-bs-theme="dark"] .clm-root { color: #e2e8f0; background: transparent; }
[data-bs-theme="dark"] .clm-page-card { background: #0f172a; border-color: rgba(6,182,212,.18); }
/* Dark mode: solid dark teal-tinted bg (was light gradient that
   carried a glossy feel through). The ::after overlay (50% white
   sheen for the glossy "lit from top" look) is dimmed too — the
   bright sheen was making the surface look light/bleached. */
[data-bs-theme="dark"] .clm-head-strip {
  background: #102234;
  border-color: rgba(6,182,212,.25);
}
[data-bs-theme="dark"] .clm-head-strip::after {
  background: linear-gradient(180deg, rgba(255,255,255,.04), transparent);
}
[data-bs-theme="dark"] .clm-head-strip-title { color: #67e8f9; }
[data-bs-theme="dark"] .clm-head-strip-sub   { color: #7dd3fc; }
/* Dark mode: solid dark bg instead of cyan gradient. The previous
   gradient made the panel look light/glossy against the dark page.
   Hover state also needs an override or the light-mode hover rule
   takes over (light gradient bleeds in when cursor enters). */
/* Container surface — was #fff with no dark counterpart, so it flashed white
   behind the panel when the box expanded. */
[data-bs-theme="dark"] .clm-bref { background: #0f172a; }
[data-bs-theme="dark"] .clm-bref-head {
  background: #102234;
  border-bottom-color: rgba(6,182,212,.22);
}
[data-bs-theme="dark"] .clm-bref-head:hover {
  background: #14293f;
}
/* Kill the 60% white sheen overlay too — it bled through and made
   the surface look bright white. Tiny dark gloss for material feel. */
[data-bs-theme="dark"] .clm-bref-head::after {
  background: linear-gradient(180deg, rgba(255,255,255,.04), transparent);
}
[data-bs-theme="dark"] .clm-bref-title { color: #67e8f9; }
[data-bs-theme="dark"] .clm-bref-sub   { color: #7dd3fc; }
[data-bs-theme="dark"] .clm-bref-body { background: linear-gradient(180deg, #0f172a 0%, #1e293b 100%); }
[data-bs-theme="dark"] .clm-bref-item { background: #1e293b; border-color: rgba(6,182,212,.18); }
[data-bs-theme="dark"] .clm-bref-item-title { color: #e2e8f0; }
/* Restrict the dim slate color to INACTIVE tabs only — without :not(.active)
 * this rule was clobbering .clm-tab.active's white text (same specificity,
 * later in the cascade wins), leaving the active tab readable as a muddy
 * grey-blue against the teal gradient. */
/* Dark: the same as light - an unselected tab is transparent, no fill and no
   border, with the accent as its ink, so only the selected tab is an object.
   It used to be a filled chip under a .28 accent border, which read as every
   tab being outlined (QA #38). */
[data-bs-theme="dark"] .clm-tab:not(.active) { color: #67e8f9; background: transparent; border-color: transparent; }
[data-bs-theme="dark"] .clm-tab.active { color: #fff; border-color: transparent; }
/* Dark has no white to lift with, so the chip is the lightest surface the
   rail can carry — but the border goes here too, for the same reason. */
[data-bs-theme="dark"] .clm-tab:not(.active):hover { color: #a5f3fc; background: rgba(255,255,255,.08); border-color: transparent; box-shadow: 0 2px 6px rgba(0,0,0,.35); }
/* Dark: the same idea inverted, and the same values HRMS uses — a translucent
   wash of the accent rather than a flat panel colour, so the field reads as a
   tint of the surface it sits on instead of a lighter box on top of it. */
/* Dark keeps the lit top edge but at a fraction of the strength — a .95 white
   hairline over a dark panel is a glare line, not a highlight — and drops the
   outer shadow, which does nothing against a dark surface anyway. */
[data-bs-theme="dark"] .clm-search {
  background: rgba(6,182,212,.08); border-color: rgba(6,182,212,.22);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.06);
}
[data-bs-theme="dark"] .clm-search:focus-within {
  box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 0 0 3px rgba(6,182,212,.20);
}
[data-bs-theme="dark"] .clm-search input { color: #e2e8f0; }
/* The search's clear (x) in dark. The shared rule (app.css .ui-search-clear)
   fills it solid #cbd5e1 on hover - a white square in a dark field. In CLM the
   hover is a stronger wash of the button's own colour with a light x, so it
   suits the teal masters and the violet CTC pages alike. Here, not in app.css,
   so nothing outside CLM changes. */
[data-bs-theme="dark"] :is(.clm-root, .clm-search, .ops-search, .clm-modal, .ctc-cp-modal, .clm-mc) .ui-search-clear:hover,
/* And any clear button while a CLM page is on screen - CLM's filter modals,
   clause panels and pickers are portalled to <body>, outside every wrapper
   above (the DCP Filter Segment Rules search still went white). */
[data-bs-theme="dark"] body:has(.clm-root, .clm-mc, .seg-page) .ui-search-clear:hover { background: color-mix(in srgb, var(--_c) 34%, transparent); color: #f8fafc; }
[data-bs-theme="dark"] .clm-search > svg { stroke: #67e8f9; }
[data-bs-theme="dark"] .clm-search input::placeholder { color: #5b8ca3; }
/* Chrome/WebKit paints autofilled (and "previously-searched") inputs with a
   forced near-white background that overrides our transparent input bg — in
   dark mode that makes the whole search bar flash white (the autofill fade-in
   reads as a shimmer). The 1000px inset box-shadow trick is the only way to
   repaint that internal surface; -webkit-text-fill-color keeps the typed text
   light. Covers hover/focus/active so it doesn't revert white on interaction. */
[data-bs-theme="dark"] .clm-search input:-webkit-autofill,
[data-bs-theme="dark"] .clm-search input:-webkit-autofill:hover,
[data-bs-theme="dark"] .clm-search input:-webkit-autofill:focus,
[data-bs-theme="dark"] .clm-search input:-webkit-autofill:active {
  -webkit-text-fill-color: #e2e8f0;
  caret-color: #e2e8f0;
  -webkit-box-shadow: 0 0 0 1000px #1e293b inset !important;
  box-shadow: 0 0 0 1000px #1e293b inset !important;
  transition: background-color 9999s ease-in-out 0s;
}
[data-bs-theme="dark"] .clm-code-pill { color: #67e8f9; background: linear-gradient(135deg, rgba(8,145,178,.20), rgba(6,182,212,.10)); border-color: rgba(6,182,212,.35); }
[data-bs-theme="dark"] .clm-bref-label    { color: #67e8f9; }
/* Step description + "STEP 01" label brightened in dark mode —
   previous #94a3b8 was the same as light mode and read as
   barely-visible gray against the dark navy background. */
[data-bs-theme="dark"] .clm-bref-item-desc { color: #cbd5e1; }
[data-bs-theme="dark"] .clm-bref-item-num  { color: #67e8f9; }
[data-bs-theme="dark"] .clm-bref-item-title { color: #f1f5f9; }
[data-bs-theme="dark"] .clm-bref-item-ico  { color: #67e8f9; }
[data-bs-theme="dark"] .clm-bref-sub      { color: #cffafe; }
[data-bs-theme="dark"] .clm-bref-toggle { background: rgba(15,23,42,.65); border-color: rgba(8,145,178,.32); color: #67e8f9; box-shadow: 0 1px 4px rgba(0,0,0,.25), inset 0 1px 0 rgba(255,255,255,.06); }
[data-bs-theme="dark"] .clm-bref-head:hover .clm-bref-toggle { background: rgba(8,145,178,.22); border-color: rgba(8,145,178,.55); box-shadow: 0 2px 8px rgba(6,182,212,.25), inset 0 1px 0 rgba(255,255,255,.08); }
[data-bs-theme="dark"] .clm-modal-bd  { background: rgba(2,8,23,.78); }
[data-bs-theme="dark"] .clm-badge-teal,
[data-bs-theme="dark"] .clm-badge-violet { filter: brightness(1.15); }

/* (The dark inactive-tab colour lives with the rest of the .clm-tab dark rules
   above. A second declaration down here, added to brighten the old dim #94a3b8,
   carried the same specificity and so won the cascade — it was overwriting the
   accent label with slate again.) */

/* ── Responsive breakpoints ── */

/* Tablet ≤ 1024px — bref-box grid drops to 3 columns; pill text smaller */
@media (max-width: 1024px) {
  .clm-bref-body { grid-template-columns: repeat(3, 1fr); }
}

/* Mid tablet ≤ 900px — head-strip wraps; search inputs go full-width */
@media (max-width: 900px) {
  .clm-head-strip { flex-wrap: wrap; padding: 10px 12px 10px 16px; gap: 10px; min-height: 0; }
  .clm-head-strip-left { flex: 1 1 100%; }
  .clm-add-btn { flex: 1 1 auto; justify-content: center; }
}

/* Phone ≤ 640px — single column layout, head-strip stacks fully */
@media (max-width: 640px) {
  .clm-root { gap: 10px; }
  .clm-head-strip { flex-direction: column; align-items: stretch; padding: 12px 12px 12px 18px; }
  .clm-head-strip-left { flex: none; }
  .clm-head-strip-title { font-size: 15px; white-space: normal; }
  .clm-head-strip-sub   { white-space: normal; line-height: 1.35; }
  .clm-add-btn { width: 100%; }
  .clm-bref-head { padding: 7px 10px; gap: 8px; }
  .clm-bref-ico { width: 32px; height: 32px; }
  .clm-bref-body { grid-template-columns: repeat(2, 1fr); }
  .clm-tab { justify-content: center; }
  .clm-search { width: 100%; }
  .clm-total { align-self: stretch; }
  /* The heading's own column takes the width on a stacked toolbar, so its
     subtitle can ellipsis instead of forcing the row wider. (.clm-total-lbl
     here before, which was the old slab's filled label.) */
  .clm-subhead-text { flex: 1; }
}

/* Tiny phone ≤ 420px — bref-box drops to 1 column for readability */
@media (max-width: 420px) {
  .clm-bref-body { grid-template-columns: 1fr; }
  .clm-head-strip-title { font-size: 14px; }
}

/* ══════════════════════════════════════════════════════════════════════════
 * MASTER CONTROL CENTER SKIN
 * A CLM master opened from the Master Control Center (/master/..., wrapped in
 * .clm-mc) wears the Master list's UI: the P2P page header and Add button,
 * an "All …" tab pill with the count, the wide tinted search, the Master
 * table card, rows and the solid teal row buttons. The CLM menu (/clm/...)
 * renders the same pages without .clm-mc and keeps CLM's own look.
 * Values are the Master list's own (p2p-common.css .spi-*, order.css
 * .ord-list, warehouse-master.css .whm-page, master.css .mp-inv).
 * ══════════════════════════════════════════════════════════════════════════ */
.clm-mc .clm-root { font-family: 'DM Sans', system-ui, sans-serif; }

/* Header */
.clm-mc .clm-head-strip {
  border: 1px solid #9ce1ee; border-radius: 16px;
  background: linear-gradient(110deg, #f0fdff 0%, #e8fbfd 25%, #cffafe 55%, #bff0f7 85%, #a5e9f3 100%);
  box-shadow: 0 2px 0 rgba(255, 255, 255, .85) inset, 0 8px 28px rgba(6, 182, 212, .2), 0 2px 8px rgba(0, 0, 0, .06);
}
.clm-mc .clm-head-strip::before { width: 5px; z-index: 10; border-radius: 16px 0 0 16px; background: linear-gradient(180deg, #22d3ee, #0891b2, #0e7490); }
.clm-mc .clm-head-strip::after {
  inset: 0; height: auto;
  background-image: linear-gradient(180deg, rgba(255, 255, 255, .5) 0%, transparent 50%), radial-gradient(ellipse at 10% 50%, rgba(103, 232, 249, .45) 0%, transparent 50%), radial-gradient(ellipse at 90% 50%, rgba(34, 211, 238, .28) 0%, transparent 55%);
}
.clm-mc .clm-head-strip-title { font-weight: 800; color: #0c4a6e; }
.clm-mc .clm-add-btn {
  height: 40px; padding: 0 20px; border-radius: 12px;
  font-size: 12px; font-weight: 700; letter-spacing: .02em;
  text-shadow: 0 1px 2px rgba(0, 0, 0, .2);
  background: linear-gradient(135deg, #0e7490 0%, #0891b2 50%, #06b6d4 100%);
  box-shadow: 0 4px 16px rgba(8, 145, 178, .5), 0 1px 3px rgba(14, 116, 144, .3), inset 0 1px 0 rgba(255, 255, 255, .2);
  transition: transform .14s, box-shadow .14s;
}
.clm-mc .clm-add-btn::before { display: none; }
.clm-mc .clm-add-btn:hover { transform: translateY(-1px); box-shadow: 0 8px 22px rgba(8, 145, 178, .55), inset 0 1px 0 rgba(255, 255, 255, .2); }
[data-bs-theme="dark"] .clm-mc .clm-head-strip {
  border-color: rgba(34, 211, 238, .22);
  background: linear-gradient(110deg, #0c2630 0%, #0e2e3a 40%, #103642 70%, #0c2c38 100%);
  box-shadow: 0 6px 22px rgba(0, 0, 0, .45), inset 0 1px 0 rgba(34, 211, 238, .14);
}
[data-bs-theme="dark"] .clm-mc .clm-head-strip::after { background-image: radial-gradient(ellipse at 10% 50%, rgba(34, 211, 238, .18) 0%, transparent 55%), radial-gradient(ellipse at 90% 50%, rgba(34, 211, 238, .12) 0%, transparent 55%); }
[data-bs-theme="dark"] .clm-mc .clm-head-strip-title { color: #e2e8f0; }
[data-bs-theme="dark"] .clm-mc .clm-head-strip-sub { color: #7dd3fc; }

/* Card */
.clm-mc .clm-page-card { border: 1px solid #d6eef5; border-radius: 16px; box-shadow: 0 4px 16px rgba(6, 182, 212, .06); }
[data-bs-theme="dark"] .clm-mc .clm-page-card { background: #0e1b24; border-color: rgba(34, 211, 238, .18); box-shadow: 0 6px 22px rgba(0, 0, 0, .4); }

/* The toolbar heading becomes the Master list's single "All …" tab */
.clm-mtab { display: none; }
.clm-mc .clm-total:has(> .clm-mtab) { padding-left: 0; min-height: 0; }
.clm-mc .clm-total:has(> .clm-mtab) > .clm-subhead-text { display: none; }
.clm-mc .clm-mtab {
  display: inline-flex; align-items: center; flex-shrink: 0; gap: 4px;
  padding: 4px; border-radius: 14px;
  border: 1px solid #d4f3f9;
  background: linear-gradient(180deg, #f4fdff, #eafafd);
}
.clm-mc .clm-mtab-btn {
  display: inline-flex; align-items: center; gap: 7px;
  height: 42px; padding: 0 12px; border: 0; border-radius: 11px;
  font-family: inherit; font-size: 12.5px; font-weight: 800; letter-spacing: -.2px; white-space: nowrap;
  color: #0e7490; background: transparent; cursor: pointer;
  transition: background .15s, color .15s;
}
.clm-mc .clm-mtab-btn:not(.is-active):hover { color: #0891b2; background: rgba(8, 145, 178, .06); }
.clm-mc .clm-mtab-btn.is-active {
  color: #fff; cursor: default;
  background: linear-gradient(120deg, #0e7490, #0891b2 55%, #22d3ee);
  box-shadow: 0 10px 22px -8px rgba(15, 58, 77, .4), inset 0 1px 0 rgba(255, 255, 255, .2);
  text-shadow: 0 1px 2px rgba(14, 116, 144, .4);
}
.clm-mc .clm-mtab-ico {
  display: flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; flex-shrink: 0; border-radius: 9px; color: #fff;
  background: linear-gradient(135deg, #67e8f9, #0891b2 70%, #0e7490);
  box-shadow: 0 3px 9px -2px rgba(8, 145, 178, .45);
}
.clm-mc .clm-mtab-btn.is-active .clm-mtab-ico { background: rgba(255, 255, 255, .24); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .4); }
.clm-mc .clm-mtab-ico svg { width: 13px; height: 13px; }
.clm-mc .clm-mtab-c {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 18px; margin-left: 1px; padding: 2px 7px;
  border: 1px solid #c2ecf3; border-radius: 20px; background: #e0f7fb;
  font-size: 10.5px; font-weight: 800; line-height: 1.1; color: #0e7490;
  font-variant-numeric: tabular-nums; text-shadow: none;
}
.clm-mc .clm-mtab-btn.is-active .clm-mtab-c { border-color: rgba(255, 255, 255, .75); background: rgba(255, 255, 255, .9); color: #0b5563; }
[data-bs-theme="dark"] .clm-mc .clm-mtab-btn:not(.is-active) { color: #67e8f9; }
[data-bs-theme="dark"] .clm-mc .clm-mtab-btn:not(.is-active):hover { color: #a5f3fc; background: rgba(34, 211, 238, .08); }
[data-bs-theme="dark"] .clm-mc .clm-mtab-btn:not(.is-active) .clm-mtab-c { border-color: rgba(34, 211, 238, .28); background: rgba(34, 211, 238, .12); color: #67e8f9; }
/* Dropdowns in CLM forms and wizards open exactly as wide as their field:
   MasterSelect sizes a menu to its longest option (max-content), so one long
   name pushed the menu past the edge of the form. Long options now end in an
   ellipsis inside the field width (the option labels already clip). */
body:has(:is(.clm-modal-bd, .clm-conf-bd, .tnw-overlay, .tdw-overlay, .dr-overlay, .rdf-overlay, .itm-overlay, .lfm-backdrop)) .master-select-menu[style*="min-width"] { width: 0 !important; }
@media (min-width: 769px) and (max-width: 1800px) {
  .clm-mc .clm-mtab-btn { height: 38px; gap: 6px; padding: 0 10px; font-size: 11.5px; }
}
@media (min-width: 769px) and (max-width: 1280px) {
  .clm-mc .clm-mtab-btn { padding: 0 8px; font-size: 11px; }
  .clm-mc .clm-mtab-ico { display: none; }
}
[data-bs-theme="dark"] .clm-mc .clm-mtab { border-color: rgba(34, 211, 238, .2); background: rgba(12, 38, 48, .55); }

/* One toolbar height, at every width: the tab rail, the search and every
   toolbar button are 48px -- a 40px tab inside 3px of rail padding and a 1px
   border. The Master list's own 42/38px tabs and 52/46px search made the rail,
   the field and the buttons three different heights side by side. */
.clm-mc .clm-mtab { padding: 3px; }
.clm-mc .clm-mtab-btn { height: 40px; }
@media (min-width: 769px) and (max-width: 1800px) {
  .clm-mc .clm-mtab-btn { height: 40px; }
}
`;

/* ── Common helpers ── */

export const PER_PAGE = 10;

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const clauseCode = (code: string) => code.replace(/^CLT-/i, 'CT-').replace(/^CL-/i, 'CLS-');
export const clauseSearch = (q: string) => q.replace(/\bCLS(?=-|\d|$)/gi, 'CL').replace(/\bCT(?=-\d|\d)/gi, 'CLT').replace(/\bCT-$/i, 'CLT-');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const clmDate = (iso?: string | null) => {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return `${String(d.getDate()).padStart(2, '0')}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;
};

const CLM_LIST_TTL_MS = 60 * 1000;
const clmListCache = new Map<string, { data: any; ts: number }>();
const clmListInflight = new Map<string, Promise<any>>();
let clmListEpoch = 0;

api.interceptors.response.use(res => {
  const m = (res.config?.method || 'get').toLowerCase();
  if (m !== 'get' && m !== 'head' && m !== 'options') { clmListCache.clear(); clmListInflight.clear(); clmListEpoch++; }
  return res;
});

const clmListKey = (url: string, params: Record<string, unknown>) => {
  // '/master' itself too: the Master dashboard warms these lists on card hover.
  const path = window.location.pathname;
  if (path !== '/master' && !path.startsWith('/master/')) return '';
  try {
    const uid = JSON.parse(localStorage.getItem('cbc_user') || 'null')?.id ?? '';
    return JSON.stringify([localStorage.getItem('cbc_token') || '', localStorage.getItem(`cbc_selected_branch_id_${uid}`) || '', url, params]);
  } catch { return ''; }
};

export function clmListLoad<T>(url: string, params: Record<string, unknown>): { hit: T | undefined; fresh: Promise<T> | null } {
  const key = clmListKey(url, params);
  const cached = key ? clmListCache.get(key) : undefined;
  if (cached && Date.now() - cached.ts < CLM_LIST_TTL_MS) return { hit: cached.data as T, fresh: null };
  let p = key ? clmListInflight.get(key) : undefined;
  if (!p) {
    const epoch = clmListEpoch;
    p = api.get<T>(url, { params }).then(r => {
      if (key && epoch === clmListEpoch) clmListCache.set(key, { data: r.data, ts: Date.now() });
      return r.data;
    }).finally(() => { if (clmListInflight.get(key) === p) clmListInflight.delete(key); });
    if (key) clmListInflight.set(key, p);
  }
  return { hit: cached?.data as T | undefined, fresh: p as Promise<T> };
}

export function paginate<T>(rows: T[], page: number, perPage: number = PER_PAGE): { slice: T[]; start: number; pageCount: number; safePage: number; perPage: number } {
  const pp = Math.max(1, perPage);
  const pageCount = Math.max(1, Math.ceil(rows.length / pp));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const start = (safePage - 1) * pp;
  return { slice: rows.slice(start, start + pp), start, pageCount, safePage, perPage: pp };
}

/* ── Shared list hooks (server-side paging + auto-fit) ──
 *
 * Used by every CLM master list. Kept here rather than in one page so the
 * two tabs of a page — and the pages themselves — cannot drift apart on the
 * debounce, the stale-request guard or the rows-per-page floor. */
/* Server-side paging shared by both tabs.
 *
 * Holds one page of rows and the filtered total, and refetches whenever the
 * page, the page size, the debounced search or reloadKey changes.
 *
 * Why the search is in here rather than a useMemo over `rows`: once the client
 * holds one page, filtering there searches ten rows out of five hundred and
 * reports "2 results" for a term that matches eighty. The endpoint does it.
 *
 * `extraParams` (tab / filter values) are compared by value, so a new object
 * literal each render is safe; changing a value refetches from page 1.
 */
/* The rows-per-page the viewport fitted last time, per list.
 *
 * Without it every one of these lists loads twice. The first fetch goes out
 * at PER_PAGE because nothing has been measured yet; useAutoFitRows then
 * measures the card, finds the viewport holds more, and sets a new size —
 * which is a dependency of the fetch, so a second request follows
 * immediately. Two round trips for one page view, on a server where each one
 * carries a fixed cost.
 *
 * Remembering the fitted size means the FIRST fetch already asks for the
 * right number and the measurement agrees, so nothing refetches. It is only
 * a hint: a different window size just measures again, which is what happens
 * today, so this is never worse than not having it. Module scope, so it
 * lasts the session and not a page navigation.
 */
const fittedPageSize = new Map<string, number>();

/** Rows-per-page a CLM list should start at: the size it last fitted to, so a
 *  revisit asks for the page it will show instead of 10 and then the fit. */
export const clmFittedRpp = (endpoint: string): number => fittedPageSize.get(endpoint) ?? PER_PAGE;

/** Warm a CLM compliance list's first page (Master dashboard card hover).
 *  Same params the page sends on open, so the page finds it in clmListLoad's cache. */
export function prefetchClmList(endpoint: string, paged = true): void {
  if (!localStorage.getItem('cbc_token')) return;
  // paged=false: a list the page asks for whole, with no params (agreement types, T&C categories).
  clmListLoad(endpoint, paged ? { page: 1, per_page: clmFittedRpp(endpoint) } : {}).fresh?.catch(() => {});
}

export function usePagedList<T, M = Record<string, unknown>>(endpoint: string, reloadKey: number, extraParams: Record<string, string | number> = {}) {
  const toast = useToast();
  const paramsKey = JSON.stringify(extraParams);
  const [rows,  setRows]  = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  // Full response body, for extras such as tab counts.
  const [meta, setMeta] = useState<Partial<M>>({});
  const [loading, setLoading] = useState(true);
  /* True once the first answer has landed. A table shows its skeleton only
     before that; every later load (a search keystroke, a page move) keeps the
     last answer on screen, dimmed, so the table does not blank and jump on each
     letter typed. */
  const [booted, setBooted] = useState(false);
  const [search, setSearch]   = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  // Start at the size this list fitted last time, so the first request is
  // usually the only one. See fittedPageSize.
  const [rpp,  setRpp]  = useState(() => fittedPageSize.get(endpoint) ?? PER_PAGE);
  /* Which query the rows in hand actually answer. Comparing it to the query
     being requested separates the two kinds of load, which need opposite
     feedback:
       - REPLACE (search / page / size changed): the incoming rows are a
         different set, so the ones on screen are already the wrong answer.
         Dimming them leaves a wrong-but-legible list under a faint veil.
       - REFRESH (same query, e.g. after a save): the same rows are coming
         back, so blanking them would make a re-fetch look like data loss. */
  const [applied, setApplied] = useState({ search: '', page: 1, rpp: PER_PAGE, params: paramsKey });
  // Newest-request token: a page move, a size change and a debounced search can
  // each fire while the previous request is still out.
  const reqRef = useRef(0);

  // Typing is not a request.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  // Back to page 1 whenever the result SET changes rather than the position in
  // it — staying on page 9 of a search with two pages renders an empty table.
  useEffect(() => { setPage(1); }, [debounced, rpp, paramsKey]);

  useEffect(() => {
    let timer: number | undefined;
    const run = () => {
    const token = ++reqRef.current;
    type Body = { status: boolean; data: T[]; total?: number; count?: number } & Partial<M>;
    const apply = (d: Body) => {
      if (token !== reqRef.current) return;
      const sum = Number(d.total ?? d.count ?? 0);
      const last = Math.max(1, Math.ceil(sum / rpp));
      if (!(d.data ?? []).length && page > last) { setPage(last); return; }
      setRows(d.data ?? []);
      setTotal(sum);
      setMeta(d);
      setApplied({ search: debounced, page, rpp, params: paramsKey });
    };
    /* Through clmListLoad, like the compliance lists: under /master a page
       fetched in the last minute (or warmed by a Master dashboard card hover)
       is shown at once, a stale one is shown while it refreshes, and any
       write clears it. Outside /master the cache key is empty, so this is the
       plain request it always was. */
    const { hit, fresh } = clmListLoad<Body>(endpoint, { ...JSON.parse(paramsKey), page, per_page: rpp, ...(debounced ? { search: debounced } : {}) });
    if (hit) apply(hit);
    if (!fresh) { setLoading(false); setBooted(true); return; }
    setLoading(true);
    if (hit) setBooted(true);
    fresh.then(apply)
      .catch((e) => { if (token === reqRef.current && !hit) { loadFailed(toast, 'the list', e); setRows([]); setTotal(0); setApplied({ search: debounced, page, rpp, params: paramsKey }); } })
      .finally(() => { if (token === reqRef.current) { setLoading(false); setBooted(true); } });
    };
    if (booted) run();
    else { setLoading(true); timer = window.setTimeout(run, 60); }
    return () => { if (timer !== undefined) window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, page, rpp, debounced, paramsKey, reloadKey]);

  /* True while a load that REPLACES the result set is in flight. Callers show
     the skeleton for this and reserve the dim for a same-query refresh. */
  const replacing = loading
    && (applied.search !== debounced || applied.page !== page || applied.rpp !== rpp || applied.params !== paramsKey);

  /* True from the very render the filter params (a tab, a dropdown) change
     until their answer lands — no loading flag involved, so there is no frame
     where the old tab's rows count as the new tab's answer. */
  const paramsPending = applied.params !== paramsKey;

  /* The search the rows on screen answer (the box can be ahead of it while the next page is on its way). */
  const appliedSearch = applied.search;
  return { rows, total, loading, booted, replacing, paramsPending, search, setSearch, appliedSearch, page, setPage, rpp, setRpp, meta };
}

/* Height a CLM list's table box may take.
 *
 * From the Master Control Center (.clm-mc) the page itself never scrolls: the
 * scroll area's height, less where the box starts in it, less everything that
 * sits below the box -- the card's own bottom padding and border, any content
 * after it, gaps, .page-content's padding, and the app footer when it lives
 * inside the scroll area.
 *
 * From the CLM menu it is the CLM page's own flat allowance: the viewport less
 * the box's top and `reserve` (the footer + 8, or 64). */
/* Space a CLM list card leaves under itself: the app footer, MEASURED, plus
   the 8px gap and the card's own 1px bottom border (the box measured is the
   table inside the card, so the border sits below it). It was a flat 64 for
   Agreements / T&C - 23px of gap - and footer + 8 elsewhere, which left 7px and
   a 1px page scroll. */
export function clmBottomReserve(): number {
  const f = document.querySelector('footer.footer') as HTMLElement | null;
  return f && f.offsetHeight > 0 ? f.offsetHeight + 9 : 15;
}
export function clmFillHeight(el: HTMLElement, min = 0, reserve?: number): number {
  if (!el.closest('.clm-mc')) {
    return Math.max(min, window.innerHeight - el.getBoundingClientRect().top - (reserve ?? clmBottomReserve()));
  }
  const scroller = el.closest('.main-content') as HTMLElement | null;
  const rect = el.getBoundingClientRect();
  const top = scroller
    ? rect.top - scroller.getBoundingClientRect().top + scroller.scrollTop
    : rect.top + (document.scrollingElement?.scrollTop ?? 0);
  const space = scroller ? scroller.clientHeight : window.innerHeight;
  const px = (v: string) => parseFloat(v) || 0;
  let below = 0;
  for (let node: HTMLElement | null = el; node && node !== scroller && node !== document.body; node = node.parentElement) {
    below += px(getComputedStyle(node).marginBottom);
    const parent = node.parentElement;
    const ps = parent ? getComputedStyle(parent) : null;
    const gap = ps && /flex|grid/.test(ps.display) ? px(ps.rowGap) : 0;
    for (let s = node.nextElementSibling as HTMLElement | null; s; s = s.nextElementSibling as HTMLElement | null) {
      const ss = getComputedStyle(s);
      if (ss.display === 'none' || ss.position === 'absolute' || ss.position === 'fixed') continue;
      below += s.offsetHeight + px(ss.marginTop) + px(ss.marginBottom) + gap;
    }
    if (parent && parent !== scroller && ps) below += px(ps.paddingBottom) + px(ps.borderBottomWidth);
  }
  if (!scroller) {
    const f = document.querySelector('footer.footer') as HTMLElement | null;
    below += f ? f.offsetHeight + 8 : 15;
  }
  return Math.max(min, Math.floor(space - top - below));
}

/* Rows that fit the visible table, never fewer than PER_PAGE (10).
 * Grow-only: a tall screen uses the room it has, a short one still gets a full
 * standard page. The old floor was 4, which served four-row pages on a laptop
 * and made the same tenant look different on every machine. */
export function useAutoFitRows(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  autoFitRef: React.MutableRefObject<boolean>,
  setRpp: (fn: (prev: number) => number) => void,
  deps: unknown[],
  /* The endpoint this list pages, so the fitted size can be remembered for
     its next load. Omit it and nothing is remembered — the list simply keeps
     measuring after its first fetch, as it did before. */
  endpoint?: string,
  /* A row's real height, for a table whose rows are taller than the usual 46
     (Trade Document Library carries a 40px Download Draft button: 49). Fitting
     ten 49px rows as if they were 46 overflowed the card by 33px, and it shrank
     back the moment a search returned fewer rows - the table "jumped". */
  rowH = 46,
  /* The fewest rows a page may fit. Ten by default; a table with taller rows
     passes less, or the floor alone would push ten of them past the card. */
  minRows = PER_PAGE,
) {
  const [fillH, setFillH] = useState<number | undefined>(undefined);
  useEffect(() => {
    const recompute = () => {
      const el = scrollRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;

      /* Space below the card: the app footer, MEASURED, plus an 8px gap.
         It was a flat 64, which is not what the footer is — so the card
         stopped well short of it and left a visible band of dead page
         between the pager and "2026 © IGC Group".
         Measured rather than hardcoded so it stays right at any zoom level
         or footer height, and 15 is the fallback for a surface with no
         footer at all (inside a modal, say). Same rule DataTable already
         uses — see bottomReserve() in components/ui/DataTable.tsx. */
      // Footer + 8px gap + the card's 1px border - see clmBottomReserve.
      const bottomReserve = clmBottomReserve();

      const THEAD = 40, ROW = rowH, PAGER = 56;
      const avail = window.innerHeight - top - THEAD - PAGER - bottomReserve;
      const fit = Math.max(minRows, Math.floor(avail / ROW));
      if (autoFitRef.current) {
        if (endpoint) fittedPageSize.set(endpoint, fit);
        setRpp(prev => (prev === fit ? prev : fit));
      }

      const fh = clmFillHeight(el, 0, bottomReserve);
      setFillH(prev => (prev === fh ? prev : fh));
    };
    recompute();
    const raf = requestAnimationFrame(recompute);
    /* And again as the page settles. Mount plus one frame missed the strips
       above the card that change height later — the guide box, and the
       analytics snapshot that arrives with its data — so the card kept the
       height computed for the old layout and left a band of dead page between
       the pager and the footer. Both setters below ignore an unchanged value,
       so a repeat measure that finds nothing new costs a comparison. */
    const settle = [120, 350, 800, 1600].map((ms) => window.setTimeout(recompute, ms));
    /* Mount and SETTLED resizes only. Not a ResizeObserver on the page root:
       the "What We Are Doing Here" box animates its height on expand/collapse,
       which fired this every animation frame and visibly disturbed the layout.
       Debounced because a size change is a refetch now, and a drag emits
       scores of resize events. */
    let t: number | undefined;
    const onResize = () => { window.clearTimeout(t); t = window.setTimeout(recompute, 180); };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.clearTimeout(t);
      settle.forEach(window.clearTimeout);
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return fillH;
}
