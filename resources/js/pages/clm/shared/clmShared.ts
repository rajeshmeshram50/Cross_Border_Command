import { useEffect, useRef, useState } from 'react';
import api, { isCanceled } from '../../../api';
import { useToast } from '../../../contexts/ToastContext';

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
/** What to tell the user about a failed CLM request: the server's reason, else one that fits the failure. */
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

/** The reason of a failed file download: the server answers those with JSON inside the blob. */
export async function clmBlobProblem(err: unknown, fallback: string): Promise<string> {
  const res = (err as { response?: { status?: number; data?: unknown } })?.response;
  if (res?.data instanceof Blob) {
    try {
      const d = JSON.parse(await res.data.text()) as { message?: string; errors?: Record<string, string[]> };
      const first = d?.errors ? Object.values(d.errors)[0]?.[0] : undefined;
      if (first || d?.message) return (first || d.message) as string;
    } catch { /* not JSON: fall through to the status */ }
  }
  return clmApiProblem(err, fallback);
}

/** Import template download: a failure carries its reason to the import popup's toast. */
export async function clmTemplateGuard<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch (e) { throw Object.assign(new Error('template'), { userMessage: await clmBlobProblem(e, 'Please try again.') }); }
}

/** Import check step: a failed lookup shows its reason on the file instead of the raw request error. */
export async function clmCheckGuard<T>(run: Promise<T>): Promise<T> {
  try { return await run; }
  catch (e) { throw new Error(clmApiProblem(e, 'The file could not be checked. Please try again.')); }
}

/** Rows the server accepts in one import request. */
export const CLM_IMPORT_CHUNK = 1000;

/** Posts import rows in requests of CLM_IMPORT_CHUNK. A request that fails outright stops the run:
    its rows and the ones not sent yet come back as failed with the reason. When the very first
    request fails nothing was imported, so it throws with serverMessage. */
export async function clmImportInChunks<T extends { row: number }>(url: string, rows: T[]): Promise<{ imported: number; failed: Map<number, string> }> {
  let imported = 0;
  const failed = new Map<number, string>();
  for (let i = 0; i < rows.length; i += CLM_IMPORT_CHUNK) {
    const part = rows.slice(i, i + CLM_IMPORT_CHUNK);
    try {
      const { data } = await api.post<{ imported?: { row: number }[]; failed?: { row: number; reason: string }[] }>(url, { rows: part });
      imported += data?.imported?.length ?? 0;
      for (const f of data?.failed ?? []) failed.set(f.row, f.reason);
    } catch (e) {
      const why = clmApiProblem(e);
      if (i === 0) throw Object.assign(new Error('failed'), { serverMessage: why });
      for (const r of rows.slice(i)) failed.set(r.row, `Not imported: ${why}`);
      break;
    }
  }
  return { imported, failed };
}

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

/* Inline "+" quick-add button — sits to the right of a MasterSelect to
 * spawn a SimpleNameModal/SimpleDescModal without leaving the form. */
.clm-quick-add-btn {
  width: 34px; height: 34px; flex-shrink: 0;
  border: none; border-radius: 9px; cursor: pointer;
  background: linear-gradient(135deg, #0891b2, #0e7490);
  color: #fff;
  display: inline-flex; align-items: center; justify-content: center;
  box-shadow: 0 3px 10px rgba(8,145,178,.35);
  transition: transform 180ms cubic-bezier(0.34,1.56,0.64,1), box-shadow .22s ease, filter 180ms ease;
}
.clm-quick-add-btn:hover { transform: translateY(-1px) scale(1.06); filter: brightness(1.08); box-shadow: 0 8px 20px rgba(8,145,178,.50); }
.clm-quick-add-btn:active { transform: translateY(0) scale(0.97); box-shadow: 0 4px 12px rgba(8,145,178,.4); }
[data-bs-theme="dark"] .clm-quick-add-btn { box-shadow: 0 3px 10px rgba(8,145,178,.55); }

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

/* ──────────────────────────────────────────────────────────
 * TABS WRAP + TABS BAR — table card top section.
 * ────────────────────────────────────────────────────────── */
.clm-tabs-wrap { background: #fff; overflow: visible; }
/* 8px, the one number for the band a tab rail sits in, everywhere in CLM.
   Measured across the module this was 10px 14px here, 16px 18px 0 plus a 14px
   bottom margin on the Document Control Panel, and 8px on the three operations
   pages — the same rail with three different amounts of room around it. The
   gap goes to 8 as well; it was 6 here, 12 on DCP, 10/12 on Case to Case and
   Agreements We Sent, 6 on Agreements To Approve. */
.clm-tabs-bar {
  display: flex; align-items: center;
  padding: 8px;
  background: #fff;
  border-bottom: 1px solid rgba(6,182,212,.12);
  gap: 8px; position: relative;
  flex-wrap: wrap;
}
/* The capsule the tabs sit in. Case to Case, Agreements We Sent and Agreements
   To Approve each draw this inline; on the master pages the tabs sat bare on
   the toolbar, so the same rail read as two different controls across the
   module. These are those pages' numbers. */
.clm-tabrail {
  display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap;
  /* 3px, as DataTable's .dt-tabs: the rail has no explicit height, so its box
     is tab + padding x2 + border x2. At 4px a 40px tab made a 50px rail; at
     3px it is 48, which is what Customers renders. */
  /* 48px stated, not inferred. The rail used to size itself as tab + padding
     x2 + border x2, which came out 48 here and 50 on the pill rails, and the
     search beside it had to guess which. Every toolbar control in CLM is 48
     now; see .clm-search. */
  height: 48px; box-sizing: border-box;
  padding: 3px; border-radius: 11px;
  /* The Customers capsule: a pale accent wash under an accent hairline
     (DataTable.css:1152, color-mix resolved). CLM had white .6 on a .28
     accent border, which reads as a box drawn round the tabs rather than
     a track they stand in. */
  background: linear-gradient(180deg, #f6feff, #f0fdff);
  border: 1px solid #c9f8fd;
}
[data-bs-theme="dark"] .clm-tabrail { background: rgba(6,182,212,.10); border-color: rgba(6,182,212,.22); }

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
.clm-tab-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
.clm-tab.active .clm-tab-dot { background: rgba(255,255,255,.9) !important; box-shadow: none !important; }
.clm-tab-count {
  display: inline-flex; align-items: center; justify-content: center;
  /* Wide enough for two digits, and tabular so every digit is the same
     width. The count changes as you type - "All Contracts 50" becomes "3" -
     and a chip that sizes to its content made the whole rail resize on each
     keystroke (measured: 728px to 722px on Case to Case, 666 to 653 on
     Segment). The rail breathing is what reads as the page jumping. */
  min-width: 28px; height: 18px; border-radius: 999px; padding: 0 6px;
  font-size: 10px; font-weight: 800; line-height: 1;
  font-variant-numeric: tabular-nums;
}
.clm-tab.active .clm-tab-count {
  background: rgba(255,255,255,.9); color: #155e75;
  border: 1px solid rgba(255,255,255,.75);
}
/* Accent-100 disc with an accent-200 hairline and the accent numeral — the
   Customers count. A white disc needed the tab under it to be tinted; on a
   transparent tab it vanished into the toolbar. */
.clm-tab:not(.active) .clm-tab-count {
  background: #ccfbf1; color: #0e7490;
  border: 1px solid #a5f3fc;
}

/* Premium pill switcher for 2-tab header strips (TD/TNC/AGR/CL) */
.clm-pill-group {
  display: flex; align-items: center; gap: 0; flex-shrink: 0;
  height: 48px; box-sizing: border-box;
  /* The same track as .clm-tabrail — a pale accent wash under an accent
     hairline. This was a frosted white capsule on a 1.5px white border with a
     20px shadow, which is a different object again on pages that sit next to
     the ones using the rail. */
  background: linear-gradient(180deg, #f6feff, #f0fdff);
  border-radius: 11px; padding: 3px;
  border: 1px solid #c9f8fd;
}
.clm-pill {
  position: relative; overflow: hidden;
  display: inline-flex; align-items: center; gap: 7px;
  /* 40px stated, the same inner height as .clm-tab, inside the same 48px
     group. It ran on 9px of vertical padding instead, which came out around
     33 — a shorter control than every other tab in the module, sitting in a
     rail of the identical 48. */
  height: 40px; padding: 0 20px; box-sizing: border-box; border-radius: 10px;
  font-family: inherit; font-size: 12.5px; font-weight: 600;
  cursor: pointer; border: none; background: transparent;
  color: #0891b2; box-shadow: none;
  /* Not "all". The active pill's background is a gradient, and a gradient
     cannot interpolate — it snaps the moment the class lands. The colour,
     though, was animating from teal to white over 200ms, so for those 200ms
     half-faded teal text sat on an already-dark pill and could not be read.
     Leaving the tab did the reverse: near-white text on a light background.
     Paint changes instantly, so the text and its background always agree;
     only the shadow, which has nothing behind it to clash with, eases. */
  transition: box-shadow .2s; letter-spacing: .01em;
}
.clm-pill.active {
  background: linear-gradient(135deg, #0891b2, #0e7490);
  color: #fff; font-weight: 700;
  box-shadow: 0 4px 14px rgba(8,145,178,.45), inset 0 1px 0 rgba(255,255,255,.2);
}
.clm-pill.active::before {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%;
  background: linear-gradient(180deg, rgba(255,255,255,.18), transparent);
  border-radius: 10px 10px 0 0; pointer-events: none;
}
.clm-pill-ico {
  display: flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; border-radius: 6px;
  background: rgba(8,145,178,.1);
  border: 1px solid rgba(8,145,178,.2);
  flex-shrink: 0;
  color: #0891b2;
}
.clm-pill.active .clm-pill-ico {
  background: rgba(255,255,255,.18);
  border-color: rgba(255,255,255,.25);
  color: #fff;
}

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
     resizes itself as the tab counts beside it change. The page-level
     modifiers below (.clm-search-fixed / -grow) already pin a width; this is
     the fallback for a bar that uses neither. */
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
/* Width stays constant on focus — only the border/glow reacts. Growing the bar
   on focus made it jump wider when clicked and snap back on blur (reported: the
   search bar changes size on focus). */

/* Fixed-width search box (not flex-grow). Pairs with the toolbar's
   space-between so a Total badge or an Add button sits at the far right.
   500px is the width every CLM list search now shares. The -grow modifier is
   the same rule: it used to leave the box on the base flex 1 1 240px, so on the four
   document-master pages — Trade Documents, Agreements, T&C, Clause Library —
   where the search is the only thing in its toolbar row, it stretched the full
   width of the card (measured 1629px to 1874px at 1920) while the same search
   on KYC or Authority was 500px. Two names are kept because the markup uses
   both; there is no longer any difference between them. */
.clm-tabs-bar .clm-search-fixed,
.clm-tabs-bar .clm-search-grow {
  flex: 0 0 auto; width: 500px; max-width: 100%;
  transition: border-color .15s ease, box-shadow .15s ease;
}
/* The search ends its toolbar on every CLM page. On the four document-master
   pages (T&C, Clause Library, Trade Documents, Agreements) it is the row's
   ONLY item, so there is nothing for space-between to push it against — the
   auto margin carries it right. HRMS handles that same case the same way; see
   .dt-toolbar:not(:has(.dt-toolbar-actions)) .dt-search in DataTable.css.
   Scoped to a DIRECT child so a search nested inside a page's own toolbar
   group (Authority's actions group, Segment's .seg-toolbar) keeps its place
   within that group. */
.clm-tabs-bar > .clm-search { margin-left: auto; }
@media (max-width: 1280px) {
  .clm-tabs-bar .clm-search-fixed,
  .clm-tabs-bar .clm-search-grow { width: 360px; }
}
/* Once the search goes full-width, stack the toolbar so the search input and
   the Total badge each take their own row instead of colliding / mis-aligning
   (reported: search bar not responsive on mobile). Matches the search's
   full-width breakpoint so there's no awkward in-between band. */
@media (max-width: 760px) {
  .clm-tabs-bar .clm-search-fixed,
  .clm-tabs-bar .clm-search-grow { width: 100%; }
  .clm-tabs-bar { flex-direction: column; align-items: stretch; }
  .clm-tabs-bar .clm-total { align-self: stretch; }
  /* In a column flex the search's flex-basis (240px) becomes its HEIGHT — reset
     it so the bar keeps its natural 34px height and just spans full width. */
  .clm-tabs-bar .clm-search { flex: 0 0 auto; width: 100%; min-width: 0; }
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
 * and a line underneath describing it. The class name stays .clm-total so the
 * toolbar's own layout rules (.clm-tabs-bar .clm-total, and the stacking
 * breakpoint above) keep working untouched.
 * ────────────────────────────────────────────────────────── */
/* Indented past the toolbar's own 8px. The table header below starts at 9px
   (.clm-table thead th), so at 8 the heading sat on the same vertical as the
   first column and read as the table's own top row rather than as the title
   above it. 12 more gives it a left edge of its own. */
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
/* The toolbar row the heading sits in. Taking the slab out left the title
   alone on a sheet of white with the search far to the right and nothing
   between — it read as a deletion rather than a heading. This is the wash the
   table header below already uses, so heading, count and table read as one
   block instead of a white gap between the info strip and the column names. */
.clm-tabs-bar:has(.clm-total) {
  background: linear-gradient(180deg, #f6feff, #f0fdff);
  border-bottom: 1px solid #cdf3fa;
}
[data-bs-theme="dark"] .clm-subhead-title { color: #e2e8f0; }
[data-bs-theme="dark"] .clm-subhead-sub   { color: #7dd3fc; }
[data-bs-theme="dark"] .clm-subhead-count {
  background: rgba(6,182,212,.18); color: #67e8f9; border-color: rgba(34,211,238,.30);
}
[data-bs-theme="dark"] .clm-tabs-bar:has(.clm-total) {
  background: rgba(6,182,212,.07);
  border-bottom-color: rgba(6,182,212,.20);
}

/* ──────────────────────────────────────────────────────────
 * TABLE
 * ────────────────────────────────────────────────────────── */
.clm-tab-body {
  background: #fff;
  display: flex; align-items: center; justify-content: center;
  min-height: 90px; overflow: hidden;
}
.clm-tab-body.has-data { display: block; }

.clm-table-wrap { overflow-x: auto; background: #fff; }
/* Fill mode: the wrap stretches to a computed min-height (set inline) so the
 * card covers the page even with few rows, and the pagination is pushed to the
 * bottom. Opt-in via the .clm-table-fill class so other pages are unaffected. */
/* The stretch leaves empty space under the last row whenever the page is not
   full — a search that matched one row, the final page of a set. Plain #fff
   read as a hole punched in the card; a soft cyan tint reads as surface, the
   same family as the table head. The table keeps its own white so the rows
   stay crisp against it. */
/* The rows' own scroll box, inside a card pinned to the viewport.
   The card carries height + maxHeight (see useAutoFitRows' fillH) and
   overflow:hidden; this takes the space left after the pager and scrolls the
   rows alone, so the sticky <thead> and the pager below both stay put.
/* A filter <select> carrying a funnel, for any CLM toolbar that has one.
   Without the glyph the control is a bare box of text beside a search that
   does carry one, so two halves of the same toolbar row do not read as the
   same kind of thing.

   The icon is a child of the wrapper sitting OVER the toggle, so it has to
   stay out of the click path — otherwise it swallows the first press on the
   left edge of its own control. 34px of padding on the toggle is 12 of gutter
   + the 14px glyph + 8 of gap, the rhythm .clm-search uses between its
   magnifier and its text.

   Note the glyph eats about 22px of the label's room, so a control sized to
   fit its longest option before gaining an icon needs widening by that much
   or the option truncates. */
.clm-filter-ms { position: relative; }
.clm-filter-ms .clm-filter-ico {
  position: absolute; left: 12px; top: 50%; transform: translateY(-50%);
  color: #22d3ee; pointer-events: none; z-index: 2;
}
.clm-filter-ms .master-select-toggle { padding-left: 34px; }
/* 40px like the Add button beside it - the toggle came out 38. */
.clm-filter-ms .master-select-toggle { height: 40px !important; min-height: 40px !important; box-sizing: border-box; }
[data-bs-theme="dark"] .clm-filter-ms .clm-filter-ico { color: #67e8f9; }

/* .clm-rows-scroll is gone. It gave the rows their own scroll box inside a
   pinned card, which only Authority / KYC / DD ever used, and it put a second
   scrollbar inside those three tables when the rows did not quite fit. It was
   also the last scrollbar-gutter: stable left in CLM. All three lists now use
   the plain minHeight floor the rest of the module uses. */
.clm-table-fill { display: flex; flex-direction: column; background: linear-gradient(180deg, #fafeff, #f3fafc); }
.clm-table-fill > .clm-table, .clm-table-fill > .clm-tscroll > .clm-table { background: #fff; }
.clm-table-fill.clm-fill-empty { background: #fff; }
[data-bs-theme="dark"] .clm-table-fill.clm-fill-empty { background: #0f172a; }
.clm-table-fill > .clm-pag, .clm-table-fill > .wl-pager { margin-top: auto; }
/* Opened from the Master Control Center (/master/..., wrapped in .clm-mc):
 * table scrollbar, not a page scrollbar -- the fill wrap is capped at the
 * space above the app footer and only the rows scroll (.clm-tscroll), under
 * the sticky column headings, with the pager below. From the CLM menu the
 * page keeps its own CLM look: the wrap only has a minimum height, the page
 * scrolls, and .clm-tscroll is a plain box. */
body:not(:has(.clm-mc)) .clm-table-fill { max-height: none !important; }
.clm-mc .clm-table-fill { overflow: hidden; }
.clm-mc .clm-tscroll {
  flex: 1 1 0; min-height: 0; min-width: 0;
  overflow: auto; overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: #a5e8f5 transparent;
}
/* Empty list: the rows box holds only the <thead>, and the empty state
   (flex: 1) beside it claims the free height. With the rows box also at
   flex 1 1 0 / min-height 0 the two split the space and the head was squeezed
   to a sliver — the column titles showed half-clipped behind a scrollbar.
   Let the head keep its natural height; the empty state takes the rest. */
.clm-mc .clm-fill-empty > .clm-tscroll { flex: 0 0 auto; overflow-x: auto; overflow-y: hidden; }
.clm-mc .clm-tscroll::-webkit-scrollbar { width: 8px; height: 8px; }
.clm-mc .clm-tscroll::-webkit-scrollbar-track { background: transparent; }
.clm-mc .clm-tscroll::-webkit-scrollbar-thumb { background: #a5e8f5; border-radius: 8px; }
.clm-mc .clm-tscroll::-webkit-scrollbar-thumb:hover { background: #67e8f9; }
[data-bs-theme="dark"] .clm-mc .clm-tscroll { scrollbar-color: rgba(255, 255, 255, .22) transparent; }
[data-bs-theme="dark"] .clm-mc .clm-tscroll::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, .22); }
/* From the CLM menu: the sideways scroll belongs to the rows, not the card.
   The wrap used to scroll horizontally with the pager inside it, so on zoom /
   narrow screens the scrollbar sat UNDER the pager, at the card's foot. Now the
   wrap clips and .clm-tscroll (table only) scrolls, so the bar sits right under
   the last row and the pager stays below it - as on Case to Case. */
body:not(:has(.clm-mc)) .clm-table-fill { overflow-x: hidden; }
body:not(:has(.clm-mc)) .clm-table-fill > .clm-tscroll {
  flex: 0 0 auto; min-width: 0; max-width: 100%;
  overflow-x: auto; overflow-y: hidden;
  scrollbar-width: thin; scrollbar-color: #a5e8f5 transparent;
}
body:not(:has(.clm-mc)) .clm-table-fill > .clm-tscroll::-webkit-scrollbar { height: 8px; }
body:not(:has(.clm-mc)) .clm-table-fill > .clm-tscroll::-webkit-scrollbar-track { background: transparent; }
body:not(:has(.clm-mc)) .clm-table-fill > .clm-tscroll::-webkit-scrollbar-thumb { background: #a5e8f5; border-radius: 8px; }
[data-bs-theme="dark"] body:not(:has(.clm-mc)) .clm-table-fill > .clm-tscroll { scrollbar-color: rgba(255, 255, 255, .22) transparent; }
[data-bs-theme="dark"] body:not(:has(.clm-mc)) .clm-table-fill > .clm-tscroll::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, .22); }
/* Master Control Center header insets, as on the Master lists: 12px sides
 * plus 6px before the icon, the What We Are Doing Here strip lined up under it. */
.clm-mc .clm-head-strip { padding: 0 12px; }
.clm-mc .clm-head-strip-left { padding-left: 6px; }
.clm-mc .clm-bref-head { gap: 13px; padding: 7px 12px 7px 18px; }
.clm-mc .clm-bref-ico { width: 38px; height: 38px; border-radius: 12px; }
/* The pager lives inside the horizontally-scrolling table wrap. Without this it
 * stretches to the table's full scroll width (e.g. 1100px), so on zoom / narrow
 * viewports the "Showing…" pill and the page arrows are pushed outside the
 * visible area and only reappear when you scroll the table sideways. Pin it to
 * the wrap's *visible* width (% resolves against client width, not scroll width)
 * and make it sticky so it stays in view while the table scrolls horizontally. */
.clm-table-wrap > .wl-pager { position: sticky; left: 0; width: 100%; box-sizing: border-box; }
.clm-table { width: 100%; border-collapse: collapse; min-width: 880px; }
/* Measured off the HRMS employee table rather than taken from DataTable's
   default: that head is NOT a dark strip. It is a very light accent tint
   (#fdfaff -> #f2f0ff there) carrying 9.5px/800 uppercase in the accent
   colour, on 9px, pinned while the body scrolls. CLM's fill and colour were
   already right in spirit — only the type was off at 11px/500 on 8px 16px.
   So the tint stays CLM's teal and only the lettering changes. */
.clm-table thead th {
  position: sticky; top: 0; z-index: 3;
  padding: 9px;
  background: linear-gradient(110deg, #f0fdff, #e8fbfd);
  border-bottom: 1.5px solid rgba(6,182,212,.20);
  font-size: 9.5px; font-weight: 800; letter-spacing: .07em;
  color: #0e7490; text-transform: uppercase;
  line-height: 1.3; vertical-align: middle;
  white-space: nowrap; text-align: left;
}
.clm-table tbody tr {
  border-bottom: 1px solid rgba(6,182,212,.07);
  transition: background .12s, box-shadow .12s;
}
.clm-table tbody tr:nth-child(even) { background: rgba(240,253,255,.5); }
.clm-table tbody tr:hover { background: rgba(6,182,212,.06); box-shadow: inset 3px 0 0 #0891b2; }
.clm-table tbody td { padding: 7px 9px; font-size: 11.5px; font-weight: 500; line-height: 1.45; color: #0c4a6e; vertical-align: middle; }
.clm-td-num  { text-align: center; color: #94a3b8; font-weight: 700; width: 48px; }
/* Wrap long, space-less names/descriptions instead of letting the cell grow
   and stretch the whole table past its container. */
.clm-td-name { font-weight: 700; color: #0c4a6e; letter-spacing: -.15px; text-align: left; font-size: 13.5px; text-transform: capitalize; overflow-wrap: anywhere; word-break: break-word; }
.clm-td-desc { font-size: 12px; color: #475569; text-transform: capitalize; overflow-wrap: anywhere; word-break: break-word; }
.clm-td-desc::first-letter { text-transform: uppercase; }
/* Single-line truncation with ellipsis — keeps long Purpose text on one
 * line so the row height stays compact; full text shows in the native
 * title tooltip on hover. */
/* Truncating cell: the ellipsis lives on an inner block <div> (text-overflow
   doesn't work on a display:table-cell), while the cell caps its own width so
   long Purpose text truncates instead of wrapping and expanding the row. */
.clm-td-trunc-cell { max-width: 260px; }
/* Single-line ellipsis for the (bold) Trade Document Title — keeps its
   .clm-td-name weight/colour but stops long titles wrapping like Purpose. */
/* inline-block, so the text box is as wide as its text and no wider. As a
   block it filled the cell, and TruncCell anchors its tooltip to this element
   — on a full-width cell that put the pill in the middle of empty space
   instead of over the name. max-width: 100% keeps the ellipsis working: the
   box still stops at the cell's cap and clips there. */
.clm-td-name-trunc { display: inline-block; max-width: 100%; vertical-align: middle; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* 100%, not a fixed 260. The cell carries the ceiling (.clm-td-trunc-cell);
   a fixed width on the text meant that whenever the column was squeezed
   narrower than 260 — which a ten-column table does — the span kept its
   260 and ran out of the cell into the next column, truncating at a width
   the column did not have. */
.clm-td-trunc { display: inline-block; max-width: 100%; vertical-align: middle; font-size: 12px; color: #475569; text-transform: capitalize; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.clm-td-trunc::first-letter { text-transform: uppercase; }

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

/* How many records reference this master row. Muted at zero rather than
   coloured: a lookup nothing points at yet is the ordinary case on a fresh
   tenant, not something to flag. It earns the accent once it is in use, which
   is also when the row's edit and delete are locked. */
.clm-use-count {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 26px; height: 20px; padding: 0 8px;
  border-radius: 999px;
  font-size: 11px; font-weight: 700; line-height: 1;
  color: #94a3b8;
  background: rgba(148,163,184,.12);
  border: 1px solid rgba(148,163,184,.22);
}
.clm-use-count.is-used {
  color: #0891b2;
  background: rgba(6,182,212,.10);
  border-color: rgba(6,182,212,.25);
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
/* Width-capped badge for values the user types, where one long entry would
   otherwise set the column's width for the whole table — a segment named
   "Healthcareeeee…" stretched the SEGMENT column until the rest of the row was
   squeezed off screen.
   A modifier rather than a change to .clm-badge itself: most badges hold short
   fixed labels (Less / High / Customer) that should keep sizing to their text,
   and this class is shared by every CLM page.
   max-width only bites when the content exceeds it, so a normal segment name
   still renders in full. Hover shows the whole value — the call sites already
   wrap this badge in a Tooltip carrying the untruncated name.
   vertical-align keeps the pill on the text baseline; inline-block with
   overflow hidden otherwise sits low against its neighbours. */
.clm-badge-trunc {
  max-width: 180px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  vertical-align: middle;
}

/* Legacy dot kept in JSX but hidden — visual cleanup without
   touching markup. Light + dark mode both pick this up. */
.clm-badge-dot { display: none; }
.clm-badge-teal    { background: rgba(8,145,178,.08); color: #0891b2; border-color: rgba(6,182,212,.22); }
.clm-badge-emerald { background: rgba(13,148,136,.07); color: #0d9488; border-color: rgba(13,148,136,.22); }
.clm-badge-red     { background: rgba(220,38,38,.07); color: #dc2626; border-color: rgba(220,38,38,.22); }
.clm-badge-amber   { background: rgba(245,158,11,.08); color: #d97706; border-color: rgba(245,158,11,.22); }
.clm-badge-green   { background: rgba(22,163,74,.08); color: #16a34a; border-color: rgba(22,163,74,.22); }
.clm-badge-orange  { background: rgba(234,88,12,.08); color: #ea580c; border-color: rgba(234,88,12,.22); }
.clm-badge-violet  { background: rgba(124,58,237,.07); color: #7c3aed; border-color: rgba(124,58,237,.22); }
.clm-badge-indigo  { background: rgba(79,70,229,.07); color: #4338ca; border-color: rgba(79,70,229,.22); }
.clm-badge-pink    { background: rgba(190,24,93,.06); color: #be185d; border-color: rgba(190,24,93,.22); }
.clm-badge-slate   { background: rgba(100,116,139,.07); color: #475569; border-color: rgba(100,116,139,.22); }

/* Actions */
.clm-actions { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.clm-act {
  width: 30px; height: 30px; border-radius: 7px; cursor: pointer;
  border: 1px solid; background: transparent; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  transition: background .18s ease, border-color .18s ease, color .18s ease, transform .18s ease, box-shadow .22s ease;
}
.clm-act:hover { transform: translateY(-1px); }
/* Row actions follow the Team Vault table: Edit is the solid teal tile with a
   white icon; Delete / View / Download are soft white-to-cyan tiles with a teal
   icon that fill solid teal on hover. Locked ones are faded. */
.clm-act-edit, .clm-act-del, .clm-act-view, .clm-act-dl { border-radius: 10px; border: 0; }
.clm-act-edit {
  color: #fff;
  background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%);
  box-shadow: 0 6px 12px -6px rgba(8,145,178,.75), inset 0 1px 0 rgba(255,255,255,.3);
}
.clm-act-del, .clm-act-view, .clm-act-dl {
  color: #0e7490;
  background: linear-gradient(150deg, #ffffff 0%, #e6fafd 100%);
  box-shadow: 0 2px 6px -2px rgba(8,145,178,.35), inset 0 1px 0 #fff;
}
.clm-act-edit:hover:not(:disabled):not([aria-disabled="true"]) {
  background: linear-gradient(140deg, #0891b2, #0e7490 60%, #0b4f63);
  box-shadow: 0 8px 16px -6px rgba(8,145,178,.7), inset 0 1px 0 rgba(255,255,255,.3);
}
.clm-act-del:hover:not(:disabled):not([aria-disabled="true"]),
.clm-act-view:hover:not(:disabled):not([aria-disabled="true"]),
.clm-act-dl:hover:not(:disabled):not([aria-disabled="true"]) {
  color: #fff;
  background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%);
  box-shadow: 0 8px 16px -6px rgba(8,145,178,.7), inset 0 1px 0 rgba(255,255,255,.3);
}
.clm-act[aria-disabled="true"] { opacity: .45; cursor: not-allowed; transform: none; }

/* Empty / loading */
.clm-status { text-align: center; padding: 24px 12px; color: #94a3b8; font-style: italic; font-size: 12.5px; }

/* Shimmer skeleton — shown while the table (re)loads, e.g. right after a
   T&C is saved and the list is being refetched. A grey bar with a moving
   light sweep reads as "loading" far better than the old static "Loading…"
   text. Each cell can drop a <span class="clm-skel"> sized to its column. */
.clm-skel {
  display: block;
  height: 12px;
  border-radius: 6px;
  background: linear-gradient(90deg, #eef2f6 0%, #f6f9fb 40%, #eef2f6 80%);
  background-size: 200% 100%;
  animation: clmShimmer 1.2s ease-in-out infinite;
}
.clm-skel-pill { height: 20px; border-radius: 999px; }
.clm-skel-cell { padding: 13px 14px !important; }
/* Full-page master shimmer — while <ShimmerClmMaster> is mounted (only during
   load), hide every other direct child of .clm-root so the skeleton replaces
   the whole page instead of stacking on top of the real content. */
.clm-root:has(> .clm-fullpage-shimmer) > *:not(.clm-fullpage-shimmer):not(style) { display: none !important; }
@keyframes clmShimmer {
  0%   { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}
[data-bs-theme="dark"] .clm-skel {
  background: linear-gradient(90deg, #1e293b 0%, #28384d 40%, #1e293b 80%);
  background-size: 200% 100%;
}
.clm-empty {
  text-align: center; padding: 28px 16px;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 6px; width: 100%;
}
.clm-empty-ico {
  width: 42px; height: 42px; border-radius: 12px;
  background: linear-gradient(135deg, #e0f9ff, #b3f0fb);
  display: flex; align-items: center; justify-content: center;
  color: #0891b2;
}
.clm-empty-title { font-size: 13px; font-weight: 700; color: #0c4a6e; }
.clm-empty-sub   { font-size: 11px; color: #94A3B8; }

/* Pagination — clean flat row. Plain "Showing X of Y" on left,
   numbered chips on right with teal gradient on the active chip. */
/* Footer pagination — mirrors the Customers/Sales-page footer shape:
 * tinted pastel strip, "Showing N of M Results" on the left, circular
 * page buttons on the right with a filled accent for the active page. */
.clm-pag {
  display: flex; align-items: center; justify-content: space-between;
  padding: 9px 16px;
  border-top: 1.5px solid #cffafe;
  background: linear-gradient(180deg, #f0fdff, #ecfeff);
  flex-shrink: 0; flex-wrap: wrap; gap: 10px;
}
.clm-pag-info {
  font-size: 11.5px; font-weight: 600; color: #0891b2;
  background: #fff; border: 1.5px solid #a5f3fc;
  padding: 3px 12px; border-radius: 20px;
}
.clm-pag-info b { color: #0c4a6e; font-weight: 700; }
.clm-pag-btns { display: inline-flex; align-items: center; gap: 6px; }
.clm-pag-btn {
  width: 28px; height: 28px; padding: 0;
  border-radius: 50%;
  border: 1.5px solid #a5f3fc;
  background: #fff;
  color: #0891b2;
  font-size: 12.5px; font-weight: 700; cursor: pointer;
  font-family: inherit;
  transition: background .15s ease, border-color .15s ease, color .15s ease, box-shadow .22s ease;
  display: inline-flex; align-items: center; justify-content: center;
}
.clm-pag-btn:hover:not(:disabled):not(.on) {
  background: #cffafe;
  border-color: #67e8f9;
  color: #0c4a6e;
}
.clm-pag-btn:disabled { opacity: 0.40; cursor: not-allowed; }
.clm-pag-btn.on {
  background: linear-gradient(135deg, #06b6d4, #0891b2 60%, #0e7490);
  /* Same as .clm-tab.active: the border goes transparent rather than away, so
     against the padding box the ramp's lightest stop smeared into that 1px and
     outlined the current page button. */
  background-origin: border-box;
  border-color: transparent; color: #fff;
  box-shadow: 0 3px 10px rgba(8,145,178,.40), inset 0 1px 0 rgba(255,255,255,.18);
  cursor: default;
}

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
.clm-modal-bd, .clm-modal {
  font-family: var(--font-sans);
  -webkit-font-smoothing: antialiased;
}
/* Full-page drafting mode portals the editor shell OUT to <body> (a sibling of
   .clm-modal-bd), so it doesn't inherit the re-enable above — restore selection
   on the editor shells explicitly so the TipTap content stays selectable. */
.agw-editor-shell, .tdw-editor-shell, .tnw-editor-shell {
  -webkit-user-select: text; user-select: text;
}
/* MasterSelect portals its dropdown menu to <body> at z-index 11000.
   CLM modal backdrop is at 200000 — without this override, the
   portalled menu sits behind the modal and the user sees an empty
   dropdown. Bumping all portalled dropdowns above the CLM modal so
   they remain visible inside the Add/Edit forms. */
body > .dropdown-menu.master-select-menu,
.master-select-menu.dropdown-menu { z-index: 250000 !important; }
@keyframes clmFadeIn { from { opacity: 0 } to { opacity: 1 } }
.clm-modal {
  width: 100%; max-width: 620px; max-height: calc(100vh - 40px);
  border-radius: 18px; overflow: hidden;
  display: flex; flex-direction: column;
  background: #fff;
  margin: auto;
  /* Anchors .clm-saving-veil. Deliberately on the CARD, not on
     .clm-modal-body — the body is overflow-y:auto, so a veil anchored there
     would scroll away from the visible area instead of pinning over it.
     Anchoring here also lets the veil cover the head + footer. */
  position: relative;
  box-shadow:
    0 28px 70px rgba(15,23,42,.45),
    0 12px 32px rgba(6,182,212,.22),
    0 0 0 1px rgba(255,255,255,.06);
  border: 1px solid rgba(6,182,212,.25);
  animation: clmSlideUp .24s cubic-bezier(.22,1,.36,1) both;
}
.clm-modal-wide { max-width: 820px; }
@keyframes clmSlideUp { from { opacity: 0; transform: translateY(24px) scale(.96) } to { opacity: 1; transform: none } }

.clm-modal-head {
  position: relative; overflow: hidden;
  background: linear-gradient(110deg, #0891b2 0%, #0e7490 45%, #0c6680 100%);
  /* 10 on every side, the same as the body and the footer below. The three
     bands ran 14/18, 14/16 and 10/18, so the head's icon, the body's first
     field and the footer's buttons each started at a different distance from
     the dialog's edge - three left margins down one narrow card.
     10 rather than 8: at 8 the content sat against the edge of the card. */
  padding: 10px;
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  flex-shrink: 0;
}
.clm-modal-head::before {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 55%;
  background: linear-gradient(180deg, rgba(255,255,255,.16), transparent);
  pointer-events: none;
}
.clm-modal-head::after {
  content: ''; position: absolute; bottom: -30px; right: -30px;
  width: 120px; height: 120px; border-radius: 50%;
  background: rgba(255,255,255,.05); pointer-events: none;
}
.clm-modal-head-left { display: flex; align-items: center; gap: 14px; position: relative; z-index: 1; min-width: 0; }
.clm-modal-head-ico {
  width: 46px; height: 46px; border-radius: 13px; flex-shrink: 0;
  background: rgba(255,255,255,.15);
  border: 1.5px solid rgba(255,255,255,.28);
  display: flex; align-items: center; justify-content: center;
  box-shadow: 0 4px 12px rgba(0,0,0,.15), inset 0 1px 0 rgba(255,255,255,.2);
}
.clm-modal-head-title { font-size: 16px; font-weight: 500; color: #fff; letter-spacing: -.3px; line-height: 1.2; }
.clm-modal-head-sub   { font-size: 10.5px; color: rgba(255,255,255,.7); margin-top: 4px; font-weight: 500; line-height: 1.4; }
.clm-modal-close {
  position: relative; z-index: 1; flex-shrink: 0;
  width: 32px; height: 32px; border-radius: 9px;
  background: rgba(255,255,255,.12);
  border: 1.5px solid rgba(255,255,255,.25);
  display: flex; align-items: center; justify-content: center;
  color: rgba(255,255,255,.9);
  cursor: pointer;
  font-size: 16px; font-weight: 300;
  font-family: inherit; line-height: 1;
  transition: background .15s, border-color .15s, color .15s, transform .15s;
}
/* Hover — turn red with a subtle lift so the close affordance reads as
 * the destructive action it is. Cursor is already pointer above; we
 * re-assert it here for forms where a wrapper element resets it. */
.clm-modal-close:hover,
.clm-modal-close:focus-visible {
  background: rgba(239,68,68,.92);
  border-color: #ef4444;
  color: #fff;
  cursor: pointer;
  transform: translateY(-1px);
}
.clm-modal-close:active { transform: translateY(0); background: #dc2626; }

.clm-modal-body {
  background: linear-gradient(160deg, #f0fdff 0%, #e8f9fd 50%, #f0f9ff 100%);
  /* 10 on every side, matching the head and the footer. */
  padding: 10px;
  /* 12 between fields, against 3 inside one (.clm-field) — see the note there.
     It was 14; 12 takes ~10px off a five-field form while keeping the 4:1
     ratio that makes a label group with its own input. */
  display: flex; flex-direction: column; gap: 12px;
  overflow-y: auto;
}

/* Interaction blocker shown over the whole modal card while a save is in
 * flight. Without it every CLM form left its fields fully editable mid-save —
 * the user could keep typing (or open a nested quick-add) into a form whose
 * payload had already been posted, so what they saw no longer matched what was
 * being written. Covers head + body + footer, so the ✕ and Cancel are blocked
 * too; the buttons still carry their own 'disabled' as the real guard.
 * Faint teal wash to match the CLM palette (P2P's equivalent uses white). */
.clm-saving-veil {
  position: absolute; inset: 0; z-index: 50;
  background: rgba(240, 253, 255, .45);
  cursor: progress; border-radius: inherit;
}
[data-bs-theme="dark"] .clm-saving-veil { background: rgba(7, 30, 50, .45); }

/* MasterSelect / native select trigger inside a CLM modal must read
 * solid white — the modal body has a light cyan gradient which would
 * otherwise tint Velzon's --vz-card-bg variable on certain themes. */
.clm-modal-body .master-select-toggle,
.clm-modal-body .clm-select,
.clm-modal-body .clm-input,
.clm-modal-body .clm-textarea { background-color: #fff; }
.clm-modal-body .master-select-toggle {
  height: 34px;
  border-radius: 9px;
  border-color: rgba(6,182,212,.25);
  font-size: 12.5px;
}
.clm-modal-body .master-select-wrap.show .master-select-toggle {
  border-color: #0891b2 !important;
  box-shadow: 0 0 0 3px rgba(8,145,178,.14) !important;
}
.clm-modal-body .master-select-wrap.show .master-select-chev { color: #0891b2; }
[data-bs-theme="dark"] .clm-modal-body .master-select-toggle,
[data-bs-theme="dark"] .clm-modal-body .clm-select,
[data-bs-theme="dark"] .clm-modal-body .clm-input,
[data-bs-theme="dark"] .clm-modal-body .clm-textarea { background-color: #1e293b; }

/* MasterMultiSelect (authority pickers) wears the same field skin as
   .clm-input inside a CLM modal, instead of its own grey/indigo look. */
.clm-modal-body .mms-toggle {
  min-height: 34px; padding: 4px 34px 4px 12px;
  border: 1.5px solid rgba(6,182,212,.25); border-radius: 9px;
  background: #fff; color: #0c4a6e; font-size: 12.5px;
  box-shadow: 0 1px 4px rgba(6,182,212,.08), inset 0 1px 0 rgba(255,255,255,.9);
}
.clm-modal-body .mms-toggle:hover:not(.is-disabled) { border-color: rgba(8,145,178,.45); }
.clm-modal-body .mms-toggle.is-open { border-color: #0891b2; box-shadow: 0 0 0 3.5px rgba(8,145,178,.14), inset 0 1px 0 rgba(255,255,255,.9); }
.clm-modal-body .mms-toggle.is-invalid { border-color: #ef4444; }
.clm-modal-body .mms-toggle.is-open .mms-chev { color: #0891b2; }
.clm-modal-body .mms-placeholder { color: #94A3B8; }
[data-bs-theme="dark"] .clm-modal-body .mms-toggle { background: #1e293b; border-color: rgba(6,182,212,.25); color: #e2e8f0; box-shadow: none; }
.clm-modal-body .mms-chip { background: linear-gradient(135deg, #ecfeff 0%, #cffafe 100%); border-color: #a5f3fc; color: #0e7490; }
/* 500, not the component's 700. The × is a control, not a word — at bold it
   carried more ink than the name it removes. */
.clm-modal-body .mms-chip-x { background: rgba(8,145,178,.12); color: #0e7490; font-weight: 500; }
/* The chip's own label likewise: 600 set every selected authority in
   semi-bold, so a toggle holding six of them read as a row of headings. */
.clm-modal-body .mms-chip { font-weight: 500; }
.clm-modal-body .mms-chip-x:hover { background: #0891b2; color: #fff; }
.clm-modal-body .mms-more { background: #ecfeff; border-color: #a5f3fc; color: #0e7490; }
.clm-modal-body .mms-more:hover { background: #cffafe; border-color: #67e8f9; }
[data-bs-theme="dark"] .clm-modal-body .mms-chip { background: rgba(8,145,178,.22); border-color: rgba(34,211,238,.4); color: #a5f3fc; }
[data-bs-theme="dark"] .clm-modal-body .mms-chip-x { background: rgba(165,243,252,.16); color: #a5f3fc; }

/* The dropdown is portalled to <body>, so it is themed through the
   clm-mms-menu class CLM forms pass as menuClassName. */
.mms-menu.clm-mms-menu { border-color: rgba(6,182,212,.25); }
.clm-mms-menu .mms-search:focus { border-color: #0891b2; box-shadow: 0 0 0 3px rgba(8,145,178,.14); }
.clm-mms-menu .mms-item:hover { background: rgba(6,182,212,.07); }
/* 500, against the component's 600 for a ticked row. These lists are mostly
   ticked — you open them to review what is already selected — so at 600 the
   whole menu came out bold and the tick, the tint and the colour were already
   saying "selected" three times over without the weight. */
.clm-mms-menu .mms-item.is-on { background: rgba(6,182,212,.12); color: #0e7490; font-weight: 500; }
.clm-mms-menu .mms-item.is-on .mms-check { background: #0891b2; border-color: #0891b2; }

/* There are TWO multi-selects in this app with the same exported name:
   components/ui/MasterMultiSelect (.mms-*, themed above) and the one in
   pages/master/masterFormKit, which is built on .master-select-* instead.
   CLM's DCP uses the second. Its selected row, tick and search focus come
   from MasterSelect.css as indigo — #6366f1 with !important, and #7c5cfc on
   the tick — and that sheet is shared with Sales, HRMS and P2P, so it cannot
   be changed. Re-themed here through the class CLM forms already pass, which
   is how the P2P order page handles the same clash (body:has(.ord-page) in
   order.css). !important because the rule being overridden carries it. */
.master-select-menu.clm-mms-menu .master-select-item.active {
  background: rgba(6,182,212,.12) !important;
  color: #0e7490 !important;
  /* 500, as the .mms- menu above: these lists are mostly ticked, and the
     tick and tint already say so without the weight. */
  font-weight: 500;
}
.master-select-menu.clm-mms-menu .master-select-check.is-on {
  background: #0891b2; border-color: #0891b2;
}
.master-select-menu.clm-mms-menu .master-select-search-input:focus {
  border-color: #0891b2; box-shadow: 0 0 0 2px rgba(8,145,178,.15);
}
.clm-mms-menu .mms-done { background: #0891b2; }
.clm-mms-menu .mms-done:hover { background: #0e7490; }
[data-bs-theme="dark"] .clm-mms-menu .mms-item.is-on { background: rgba(6,182,212,.18); color: #67e8f9; }
[data-bs-theme="dark"] .clm-mms-menu .mms-item:hover { background: rgba(6,182,212,.10); }

/* Auto code strip — same logic: parent body gap handles spacing below */
.clm-autocode {
  display: flex; align-items: center; gap: 8px;
  background: linear-gradient(110deg, #e0f9fd, #caf5fa);
  border: 1.5px solid rgba(6,182,212,.25);
  border-radius: 10px;
  padding: 6px 12px;
  margin-bottom: 0;
}
.clm-autocode-ico {
  width: 26px; height: 26px; border-radius: 7px; flex-shrink: 0;
  background: linear-gradient(135deg, #06b6d4, #0891b2);
  color: #fff;
  display: flex; align-items: center; justify-content: center;
  box-shadow: 0 2px 6px rgba(8,145,178,.28);
}
.clm-autocode-text { flex: 1; min-width: 0; }
.clm-autocode-label { font-size: 8px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #0891b2; opacity: .7; margin-bottom: 2px; }
.clm-autocode-val {
  font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 14px; font-weight: 500; color: #0c4a6e;
  letter-spacing: .06em; line-height: 1;
}
/* Hairline divider under the auto-code strip (matches Figma seg-modal-divider).
 * The negative margin is the point: this is a flex child of .clm-modal-body,
 * so it collects a FULL gap on each side — 14 + 1 + 14 = 29px between the
 * auto-code strip and the first field, against 14 between any two fields. The
 * block under the code looked pushed away from the form. Pulling 7.5px off
 * each side brings the whole run back to 14, with the hairline sitting in the
 * middle of it. */
.clm-modal-divider {
  height: 1px; background: linear-gradient(90deg, transparent, rgba(6,182,212,.2), transparent);
  margin-top: -7.5px; margin-bottom: -7.5px;
}

/* Form field — relies on .clm-modal-body's flex gap for inter-field
 * spacing (no margin-bottom) so we don't stack double space between rows. */
/* 5px from a label to its own control, against the 14px between one field and
   the next (.clm-modal-body). It was 1px against 6: at those sizes the two
   gaps read as the same measure, so a label never grouped with the input it
   names and the body came out as one even stack of lines instead of five
   fields. Proximity is the only thing saying which label belongs to which
   box, and it needs a clear ratio to say it. */
/* 3, not 5. The label ROW got taller when the character count moved into it:
   it now holds three type sizes — the 8.5px label, the 13px required asterisk
   and the 10px count — and align-items: center makes the row as tall as the
   largest, so the label text picked up dead space under it before the gap
   even started. line-height: 1 on the row stops each of those adding its own
   leading on top; 3 then measures like the 5 did before. */
.clm-field { display: flex; flex-direction: column; gap: 3px; margin-bottom: 0; }
.clm-field-label {
  font-size: 8.5px; font-weight: 500; letter-spacing: .13em; text-transform: uppercase;
  color: #0e7490; display: flex; align-items: center; gap: 5px; line-height: 1;
}
.clm-req { color: #EF4444; font-size: 13px; line-height: 1; font-weight: 700; }
/* The character count, on the LABEL's line rather than under the control.
   Below the input it was a third row inside the field, so the distance to the
   next field measured 14px of gap PLUS the counter's own line — the fields
   that had a counter looked further apart than the ones that did not, which
   is the uneven rhythm the 14px gap exists to prevent.
   Up here it costs no height at all: the label row has space to its right and
   nothing else in it. Its own type, not the label's — a number reads as data,
   not as a heading, so no tracking and no uppercasing. */
.clm-count {
  margin-left: auto;
  font-size: 10px; font-weight: 500; letter-spacing: 0; text-transform: none;
  color: #64748b; font-variant-numeric: tabular-nums;
  /* No leading of its own — it is the tallest text in the row after the
     asterisk, and any extra pushes the label away from its input. */
  line-height: 1;
}
.clm-count.is-full { color: #dc2626; font-weight: 700; }
[data-bs-theme="dark"] .clm-count { color: #94a3b8; }
.clm-input, .clm-textarea, .clm-select {
  /* 6px of vertical padding, down from 7. Two pixels a control, and a form
     like QC carries five of them. The 12.5px text still clears the border. */
  width: 100%; padding: 6px 12px;
  border: 1.5px solid rgba(6,182,212,.25); border-radius: 9px;
  background: #fff; font-family: inherit;
  font-size: 12.5px; color: #0c4a6e;
  transition: border-color .15s, box-shadow .15s; outline: none;
  box-shadow: 0 1px 4px rgba(6,182,212,.08), inset 0 1px 0 rgba(255,255,255,.9);
  box-sizing: border-box;
}
/* 44px, down from 50 — still two lines of 12.5px text at 1.45, which is what
   these fields are for, but the two textareas on the QC form were the single
   biggest block of empty height in it. They drag on resize if more is wanted. */
.clm-textarea { resize: vertical; line-height: 1.45; min-height: 44px; }
.clm-input:focus, .clm-textarea:focus, .clm-select:focus {
  border-color: #0891b2; box-shadow: 0 0 0 3.5px rgba(8,145,178,.14), inset 0 1px 0 rgba(255,255,255,.9);
}
.clm-input::placeholder, .clm-textarea::placeholder { color: #94A3B8; }
.clm-select {
  appearance: none; cursor: pointer;
  background-image: url("data:image/svg+xml,%3Csvg width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%230891b2' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round' xmlns='http://www.w3.org/2000/svg'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
  background-repeat: no-repeat; background-position: right 13px center;
  padding-right: 36px;
}
.clm-input-err { border-color: #ef4444 !important; }
.clm-err { font-size: 10.5px; color: #ef4444; overflow-wrap: anywhere; word-break: break-word; }
.clm-dup-alert { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; }
[data-bs-theme="dark"] .clm-dup-alert { background: rgba(239, 68, 68, .12); border-color: rgba(248, 113, 113, .35); color: #fca5a5; }
.clm-field-hint { font-size: 10px; color: #0891b2; opacity: .7; margin-top: 3px; }

/* Inline + button (next to selects) */
.clm-inline-add {
  width: 36px; height: 36px; border-radius: 9px; flex-shrink: 0;
  border: none;
  background: linear-gradient(135deg, #0891b2, #0e7490);
  color: #fff; font-size: 20px; font-weight: 300;
  display: inline-flex; align-items: center; justify-content: center;
  cursor: pointer;
  box-shadow: 0 3px 10px rgba(8,145,178,.35);
  transition: transform .15s;
}
.clm-inline-add:hover { transform: scale(1.08); }

/* Modal footer */
.clm-modal-foot {
  background: #f0f9ff; /* the colour the body's wash ends on, so body and footer meet without a band */
  border-top: 1px solid rgba(6,182,212,.15);
  /* 10 on every side, matching the head and the body. */
  padding: 10px;
  display: flex; align-items: center; justify-content: flex-end; gap: 8px;
  flex-shrink: 0;
}
/* 40px, stated. Cancel and Save were sized by padding alone (7px + 12px text
   ≈ 30), so the footer's two buttons were shorter than every other control in
   the dialog and than the 40px Add button that opens it. A stated height also
   keeps them equal to each other whatever text or icon they carry — Save has
   an icon and a label that changes to "Saving…", Cancel has neither. */
.clm-btn-cancel {
  height: 40px; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center;
  /* Radius 10 and 12.5px-700, matching .clm-add-btn and the Create CTC
     Agreement button it is drawn from. These ran 9px on 12px type. */
  padding: 0 18px; border-radius: 10px;
  /* Border lifted from #d1d5db to a stronger slate + a subtle shadow — the
     old border was too faint to identify against the white modal surface in
     light mode (QA report). Matches the .apm-btn-ghost / .avm-btn-ghost
     cancel-button treatment in the product & vendor modals. */
  border: 1.5px solid #94a3b8;
  background: #fff; font-family: inherit;
  font-size: 12.5px; font-weight: 700; color: #334155;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(15,23,42,.06);
  transition: background .18s ease, border-color .18s ease, color .18s ease, transform .18s ease, box-shadow .22s ease;
}
.clm-btn-cancel:hover:not(:disabled) {
  border-color: #0891b2;
  color: #0891b2;
  background: #f0fdff;
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(8,145,178,.18);
}
.clm-btn-save {
  position: relative; overflow: hidden;
  height: 40px; box-sizing: border-box;
  /* Same 0 18px / radius 10 as Cancel beside it and .clm-add-btn. */
  padding: 0 18px; border-radius: 10px;
  border: none; cursor: pointer; font-family: inherit;
  background: linear-gradient(135deg, #06b6d4 0%, #0891b2 55%, #0e7490 100%);
  font-size: 12.5px; font-weight: 700; color: #fff;
  box-shadow: 0 4px 14px rgba(8,145,178,.40), inset 0 1px 0 rgba(255,255,255,.18);
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  transition: transform .18s ease, box-shadow .22s ease;
}
.clm-btn-save::before {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%;
  background: linear-gradient(180deg, rgba(255,255,255,.14), transparent);
  border-radius: 10px 10px 0 0; pointer-events: none;
}
.clm-btn-save:hover:not(:disabled) {
  transform: translateY(-2px);
  box-shadow: 0 10px 26px rgba(8,145,178,.55), inset 0 1px 0 rgba(255,255,255,.22);
}
.clm-btn-cancel:disabled { opacity: .55; cursor: not-allowed; transform: none; box-shadow: none; }
/* Save button is only ever disabled while a submit is in flight, so keep it
   near-full opacity (not dimmed like Cancel) so the spinner + "Saving…" read
   as an active operation, with a progress cursor. */
.clm-btn-save:disabled { opacity: .9; cursor: progress; transform: none; box-shadow: none; }
/* Inline loader on the Save / Update button while a submit is in flight.
   Every CLM Add/Edit modal disables its save button only while saving
   (disabled={saving}) and swaps the label to "Saving…", so keying the spinner
   off :disabled lights it up in exactly that window — no per-modal JSX change
   needed. Hide the static save-disk glyph and drop a spinning ring in its
   place (order:-1 puts it before the label in the inline-flex row). */
.clm-btn-save:disabled > svg { display: none; }
.clm-btn-save:disabled::after {
  content: ''; order: -1; flex-shrink: 0;
  width: 14px; height: 14px;
  border: 2px solid rgba(255,255,255,.45);
  border-top-color: #fff;
  border-radius: 50%;
  animation: clmSpin .6s linear infinite;
}

/* ──────────────────────────────────────────────────────────
 * 2-STAGE STEPPER MODAL — used by T&C Library "Add T&C".
 * Header carries an eyebrow + ID badge; body has a stepper bar
 * with active/done/idle cards and a 2-bar progress indicator.
 * ────────────────────────────────────────────────────────── */
.clm-modal-xwide { max-width: 960px; }
.clm-modal-head-eyebrow { font-size: 8.5px; font-weight: 700; color: rgba(255,255,255,.6); letter-spacing: .12em; text-transform: uppercase; margin-bottom: 3px; }
.clm-modal-head-right { display: flex; align-items: center; gap: 8px; position: relative; z-index: 1; flex-shrink: 0; }
.clm-modal-id-badge { background: rgba(255,255,255,.13); border: 1.5px solid rgba(255,255,255,.22); border-radius: 10px; padding: 6px 14px; text-align: center; min-width: 110px; }
.clm-modal-id-label { font-size: 8.5px; font-weight: 700; color: rgba(255,255,255,.55); letter-spacing: .1em; text-transform: uppercase; margin-bottom: 2px; }
.clm-modal-id-val { font-size: 18px; font-weight: 700; color: #fff; letter-spacing: .04em; font-family: 'Geist Mono', monospace; line-height: 1.2; }

/* Stepper bar — sits between modal head and body */
.clm-stepper { background: #fff; padding: 14px 24px; border-bottom: 1.5px solid rgba(6,182,212,.1); flex-shrink: 0; display: flex; align-items: center; gap: 0; flex-wrap: wrap; }
.clm-step-card { display: flex; align-items: center; gap: 11px; padding: 10px 18px; border-radius: 12px; cursor: pointer; transition: all .2s; flex-shrink: 0; border: 1.5px solid transparent; position: relative; overflow: hidden; }
.clm-step-card.active { background: linear-gradient(135deg, #0891b2, #0e7490); box-shadow: 0 4px 16px rgba(8,145,178,.32), inset 0 1px 0 rgba(255,255,255,.18); }
.clm-step-card.active::before { content: ''; position: absolute; inset: 0; height: 50%; background: linear-gradient(180deg, rgba(255,255,255,.14), transparent); pointer-events: none; border-radius: 12px 12px 0 0; }
.clm-step-card.done { background: rgba(236,253,245,.9); border-color: rgba(34,197,94,.28); box-shadow: 0 2px 10px rgba(34,197,94,.12); }
.clm-step-card.idle { background: rgba(241,245,249,.7); border-color: rgba(203,213,225,.5); }
.clm-step-num { width: 28px; height: 28px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 500; flex-shrink: 0; position: relative; z-index: 1; }
.clm-step-card.active .clm-step-num { background: rgba(255,255,255,.2); border: 1.5px solid rgba(255,255,255,.35); color: #fff; }
.clm-step-card.done .clm-step-num { background: linear-gradient(135deg, #22c55e, #16a34a); color: #fff; border: 1.5px solid rgba(34,197,94,.5); box-shadow: 0 2px 6px rgba(34,197,94,.28); }
.clm-step-card.idle .clm-step-num { background: #e2e8f0; border: 1.5px solid #cbd5e1; color: #94a3b8; }
.clm-step-text { position: relative; z-index: 1; }
.clm-step-title { font-size: 12px; line-height: 1.2; }
.clm-step-sub { font-size: 9.5px; font-weight: 500; margin-top: 2px; }
.clm-step-card.active .clm-step-title { color: #fff; font-weight: 500; }
.clm-step-card.active .clm-step-sub { color: rgba(255,255,255,.72); }
.clm-step-card.done .clm-step-title { color: #15803d; font-weight: 700; }
.clm-step-card.done .clm-step-sub { color: rgba(21,128,61,.65); }
.clm-step-card.idle .clm-step-title { color: #94a3b8; font-weight: 700; }
.clm-step-card.idle .clm-step-sub { color: #b0bec5; }
.clm-step-conn { display: flex; align-items: center; gap: 3px; padding: 0 10px; flex-shrink: 0; }
.clm-step-conn-dot { width: 7px; height: 7px; border-radius: 50%; background: rgba(8,145,178,.18); }
.clm-step-conn-dot.filled { background: rgba(8,145,178,.4); }
.clm-step-conn-line { width: 28px; height: 2px; border-radius: 2px; background: rgba(6,182,212,.12); }
.clm-step-conn-line.filled { background: linear-gradient(90deg, rgba(8,145,178,.5), rgba(6,182,212,.2)); }
.clm-step-conn-dot-sm { width: 4px; height: 4px; border-radius: 50%; background: rgba(8,145,178,.1); }
.clm-step-progress { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.clm-step-progress-bars { display: flex; gap: 5px; }
.clm-step-progress-bar { width: 32px; height: 4px; border-radius: 4px; background: #e2e8f0; transition: all .3s; }
.clm-step-progress-bar.filled { background: linear-gradient(90deg, #0891b2, #22d3ee); box-shadow: 0 2px 6px rgba(8,145,178,.35); }
.clm-step-progress-label { font-size: 10px; font-weight: 700; color: #0891b2; background: rgba(8,145,178,.08); border: 1px solid rgba(8,145,178,.18); border-radius: 20px; padding: 3px 10px; }

/* Applies To section — checkbox chips grouped by row */
.clm-applies-card { padding: 12px 14px; background: rgba(255,255,255,.7); border: 1.5px solid rgba(6,182,212,.15); border-radius: 12px; }
.clm-applies-head { display: flex; align-items: center; gap: 7px; margin-bottom: 10px; }
.clm-applies-head-label { font-size: 10.5px; font-weight: 500; color: #0891b2; letter-spacing: .06em; text-transform: uppercase; }
.clm-applies-all { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 700; color: #0891b2; cursor: pointer; user-select: none; }
.clm-applies-all input { accent-color: #0891b2; width: 13px; height: 13px; }
.clm-applies-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
.clm-applies-row:last-child { margin-bottom: 0; }
.clm-applies-row-label { font-size: 9px; font-weight: 500; color: #94a3b8; letter-spacing: .09em; text-transform: uppercase; min-width: 130px; }
.clm-party-chip { display: inline-flex; align-items: center; gap: 7px; padding: 6px 12px; border-radius: 9px; border: 1.5px solid rgba(6,182,212,.2); background: #fff; font-size: 11.5px; font-weight: 600; color: #0c4a6e; cursor: pointer; transition: all .14s; box-shadow: 0 1px 3px rgba(6,182,212,.06); user-select: none; }
.clm-party-chip:hover { border-color: #0891b2; background: rgba(240,253,255,.9); }
.clm-party-chip.on { border-color: #0891b2; background: rgba(8,145,178,.08); box-shadow: 0 2px 8px rgba(8,145,178,.12); }
.clm-party-chip input { accent-color: #0891b2; width: 13px; height: 13px; flex-shrink: 0; }
.clm-party-chip-emoji { font-size: 14px; line-height: 1; }
.clm-applies-hint { font-size: 9.5px; color: #64748b; margin-top: 7px; opacity: .8; }

/* Segment Regulatory Status strip — radio cards picked BEFORE
 * the Segment dropdown. High requires a specific segment; Less
 * implicitly defaults to General and the segment dropdown is hidden. */
.clm-reg-card {
  padding: 12px 14px;
  background: rgba(255,255,255,.7);
  border: 1.5px solid rgba(6,182,212,.15);
  border-radius: 12px;
}
.clm-reg-head { display: flex; align-items: center; gap: 7px; margin-bottom: 10px; }
.clm-reg-head-label { font-size: 10.5px; font-weight: 500; color: #0891b2; letter-spacing: .06em; text-transform: uppercase; }
/* Two-up on anything roomy, stacked on a phone. Each option is a title plus
   two lines of explanation, so at 1fr 1fr on a 390px screen the pair ran about
   160px wide and the explanations broke to four or five lines each. */
.clm-reg-options { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
@media (max-width: 560px) { .clm-reg-options { grid-template-columns: 1fr; } }
.clm-reg-option {
  display: flex; align-items: flex-start; gap: 10px;
  padding: 11px 14px; border-radius: 10px;
  border: 1.5px solid rgba(203,213,225,.5);
  background: #fff;
  cursor: pointer;
  transition: all .15s;
  user-select: none;
}
.clm-reg-option:hover { background: rgba(248,250,252,.95); }
.clm-reg-option input[type="radio"] { accent-color: #0891b2; flex-shrink: 0; margin-top: 2px; width: 14px; height: 14px; }
.clm-reg-option-body { flex: 1; }
.clm-reg-option-title { display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 500; color: #0c4a6e; line-height: 1.2; }
.clm-reg-option-dot { width: 11px; height: 11px; border-radius: 50%; flex-shrink: 0; }
.clm-reg-option-desc { font-size: 10.5px; color: #64748b; margin-top: 4px; line-height: 1.4; }
/* High = red tint */
.clm-reg-option.high { border-color: rgba(239,68,68,.25); background: rgba(254,242,242,.4); }
.clm-reg-option.high.on { border-color: rgba(239,68,68,.55); background: rgba(254,242,242,.85); box-shadow: 0 2px 10px rgba(239,68,68,.12); }
.clm-reg-option.high .clm-reg-option-dot { background: #ef4444; box-shadow: 0 0 6px rgba(239,68,68,.4); }
.clm-reg-option.high.on .clm-reg-option-title { color: #991b1b; }
/* Less = green tint */
.clm-reg-option.less { border-color: rgba(34,197,94,.25); background: rgba(240,253,244,.4); }
.clm-reg-option.less.on { border-color: rgba(34,197,94,.55); background: rgba(240,253,244,.85); box-shadow: 0 2px 10px rgba(34,197,94,.12); }
.clm-reg-option.less .clm-reg-option-dot { background: #22c55e; box-shadow: 0 0 6px rgba(34,197,94,.4); }
.clm-reg-option.less.on .clm-reg-option-title { color: #166534; }

/* Rich text editor card (stage 2) */
.clm-editor-card { border: 1.5px solid rgba(6,182,212,.18); border-radius: 14px; overflow: hidden; background: #fff; box-shadow: 0 2px 16px rgba(8,145,178,.07); }
.clm-editor-head { display: flex; align-items: center; justify-content: space-between; padding: 9px 14px; background: linear-gradient(110deg, #0891b2, #0e7490); position: relative; overflow: hidden; }
.clm-editor-head::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%; background: linear-gradient(180deg, rgba(255,255,255,.12), transparent); pointer-events: none; }
.clm-editor-head-left { display: flex; align-items: center; gap: 8px; position: relative; z-index: 1; }
.clm-editor-head-ico { width: 24px; height: 24px; border-radius: 6px; background: rgba(255,255,255,.18); border: 1px solid rgba(255,255,255,.28); display: flex; align-items: center; justify-content: center; flex-shrink: 0; color: #fff; }
.clm-editor-head-label { font-size: 10.5px; font-weight: 500; color: #fff; letter-spacing: .06em; text-transform: uppercase; }
.clm-editor-head-actions { display: flex; gap: 6px; position: relative; z-index: 1; }
.clm-editor-head-btn { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 8px; border: 1.5px solid rgba(255,255,255,.25); background: rgba(255,255,255,.1); font-family: inherit; font-size: 10.5px; font-weight: 600; color: #fff; cursor: pointer; transition: all .15s; }
.clm-editor-head-btn:hover { background: rgba(255,255,255,.22); border-color: rgba(255,255,255,.45); }
.clm-editor-toolbar { display: flex; align-items: center; gap: 2px; padding: 5px 10px; background: linear-gradient(110deg, #f8fcff, #f0fbfd); border-bottom: 1px solid rgba(6,182,212,.1); flex-wrap: wrap; }
.clm-editor-tb-sel { height: 25px; padding: 0 5px; border: 1px solid rgba(6,182,212,.2); border-radius: 6px; font-family: inherit; font-size: 11px; color: #334155; background: #fff; outline: none; cursor: pointer; margin-right: 3px; }
.clm-editor-tb-btn { width: 26px; height: 26px; border-radius: 5px; border: none; background: transparent; color: #334155; cursor: pointer; transition: all .12s; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-family: inherit; }
.clm-editor-tb-btn:hover { background: rgba(8,145,178,.12); color: #0891b2; }
.clm-editor-tb-btn.b { font-weight: 500; font-size: 13px; }
.clm-editor-tb-btn.i { font-style: italic; font-size: 13px; }
.clm-editor-tb-btn.u { text-decoration: underline; font-size: 13px; }
.clm-editor-tb-btn.s { text-decoration: line-through; font-size: 13px; }
.clm-editor-tb-divider { width: 1px; height: 18px; background: rgba(6,182,212,.2); margin: 0 4px; flex-shrink: 0; }
.clm-editor-body {
  min-height: 220px; max-height: 360px;
  overflow-y: auto;
  padding: 14px 18px;
  background: #fff;
  font-family: inherit; font-size: 13px; color: #0c4a6e; line-height: 1.8;
  outline: none; cursor: text;
}
/* Give lists their markers back inside the editor.
 *
 * The app's global stylesheet resets ul to list-style none (twice — the admin
 * theme and a plugin), which is right for nav menus and wrong here.
 * execCommand('insertUnorderedList') WAS working all along: it wrapped the
 * selection in ul/li, the markers just had nothing to draw, and with no indent
 * either the result was pixel-identical to the paragraph it replaced — so the
 * button looked dead.
 *
 * Same treatment .doc-html / .tpl-readonly-preview already get for RENDERED
 * document HTML (see app.css, CBC #7); this is the authoring side of it, so a
 * clause looks in the editor the way it will look in the agreement.
 * Longhands, not the list-style shorthand — a minifier drops disc from
 * "disc outside" as redundant and the built CSS then reads "list-style:
 * outside", which looks like the marker was lost.
 *
 * NB: no backticks anywhere in here — this block lives inside a template
 * literal, and one would end the string. */
.clm-editor-body ul {
  list-style-type: disc; list-style-position: outside;
  margin-left: 0; padding-left: 1.6em;
}
.clm-editor-body ol {
  list-style-type: decimal; list-style-position: outside;
  margin-left: 0; padding-left: 1.6em;
}
.clm-editor-body ul ul     { list-style-type: circle; }
.clm-editor-body ul ul ul  { list-style-type: square; }
.clm-editor-body li        { display: list-item; }
/* Subtle teal-tinted scrollbar so the editor's scroll affordance
 * matches the rest of the CLM module instead of the browser default. */
.clm-editor-body::-webkit-scrollbar { width: 8px; }
.clm-editor-body::-webkit-scrollbar-track { background: transparent; }
.clm-editor-body::-webkit-scrollbar-thumb { background: rgba(8,145,178,.22); border-radius: 8px; }
.clm-editor-body::-webkit-scrollbar-thumb:hover { background: rgba(8,145,178,.40); }
.clm-editor-body:empty:before { content: attr(data-placeholder); color: #94a3b8; font-style: italic; }
.clm-editor-foot { display: flex; align-items: center; justify-content: space-between; padding: 6px 14px; background: linear-gradient(110deg, #f8fcff, #f0fbfd); border-top: 1px solid rgba(6,182,212,.08); }
.clm-editor-foot-hint { display: flex; align-items: center; gap: 5px; font-size: 9.5px; color: #94a3b8; font-style: italic; }
.clm-editor-foot-ph { font-size: 9.5px; color: rgba(8,145,178,.45); font-weight: 700; font-family: 'Geist Mono', monospace; }

/* Clause modal (the ONLY modal using .clm-modal-xwide) — make the editor FILL
 * the remaining modal height so ONLY the clause CONTENT scrolls internally. The
 * head + toolbar + footer stay pinned and never scroll out of view on short
 * laptops when a long clause is pasted (the fixed 220–360px editor used to push
 * the whole modal-body into a scroll, dragging the toolbar off-screen). Scoped
 * to .clm-modal-xwide so no other CLM modal is affected. */
.clm-modal-xwide .clm-modal-body { flex: 1 1 auto; min-height: 0; }
.clm-modal-xwide .clm-editor-card { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
.clm-modal-xwide .clm-editor-body { flex: 1 1 auto; min-height: 120px; max-height: none; }

/* Back button — left-side in stage 2 footer */
.clm-btn-back { display: inline-flex; align-items: center; gap: 5px; padding: 9px 18px; border: 1.5px solid rgba(6,182,212,.25); border-radius: 10px; font-family: inherit; font-size: 12.5px; font-weight: 600; color: #0891b2; cursor: pointer; background: #fff; transition: all .15s; }
.clm-btn-back:hover { background: rgba(240,253,255,.9); border-color: #0891b2; }
.clm-modal-foot.split { justify-content: space-between; }

/* Inline field hint variant for stepper modal (smaller, blue-tinted) */
.clm-field-hint-sm { font-size: 9.5px; color: #0891b2; margin-top: 3px; opacity: .75; }

/* ──────────────────────────────────────────────────────────
 * DELETE CONFIRM — redesigned to match the CLM master palette.
 *   - cyan-tinted card border + soft cyan shadow (like other CLM modals)
 *   - 4px gradient accent stripe at top (red, signals destructive intent)
 *   - 64px icon ring with soft red gradient + inset highlight
 *   - mono-styled code pill inside the subtitle for the item code
 *   - existing red Delete button + cyan-tinted Cancel button
 * ────────────────────────────────────────────────────────── */
.clm-conf-bd {
  position: fixed; inset: 0; z-index: 210000;
  background: rgba(7,30,50,.55); backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center; padding: 16px;
  animation: clmFadeIn .15s ease-out;
}
.clm-conf {
  width: min(420px, 100%);
  background: #fff;
  border: 1.5px solid rgba(6,182,212,.22);
  border-radius: 16px;
  padding: 26px 24px 18px;
  text-align: center;
  box-shadow:
    0 28px 70px rgba(15,23,42,.32),
    0 12px 32px rgba(6,182,212,.16),
    0 0 0 1px rgba(255,255,255,.04);
  animation: clmSlideUp .22s cubic-bezier(.22,1,.36,1);
  position: relative; overflow: hidden;
}
/* Red gradient stripe at the very top — destructive intent signal. */
.clm-conf::before {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 4px;
  background: linear-gradient(90deg, #dc2626 0%, #f87171 50%, #dc2626 100%);
}
.clm-conf-ico {
  width: 64px; height: 64px; margin: 4px auto 14px;
  background:
    radial-gradient(circle at 30% 30%, rgba(254,242,242,1) 0%, rgba(254,226,226,.85) 50%, rgba(239,68,68,.12) 100%);
  border: 1.5px solid rgba(239,68,68,.22);
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  box-shadow:
    0 4px 14px rgba(239,68,68,.18),
    inset 0 1px 0 rgba(255,255,255,.9);
}
.clm-conf-ico svg { width: 26px; height: 26px; }
.clm-conf-title {
  font-size: 16px; font-weight: 600; color: #0c4a6e;
  margin-bottom: 8px; letter-spacing: -.2px; line-height: 1.25;
}
.clm-conf-sub {
  font-size: 12.5px; color: #475569; line-height: 1.5;
  margin-bottom: 4px;
  /* Wrap long record names (e.g. a pasted agreement title) instead of
     overflowing — .clm-conf has overflow:hidden, so an unbroken string
     would otherwise clip and break the popup layout. */
  overflow-wrap: anywhere; word-break: break-word;
}
/* Inline code pill inside the subtitle — auto-wrapped by JSX
 * around any parenthesised CODE pattern. Uses the same monospace
 * Geist Mono + cyan tint as the other CLM code pills for visual
 * consistency. */
.clm-conf-code {
  display: inline-flex; align-items: center;
  font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; font-weight: 600; color: #0891b2;
  background: linear-gradient(135deg, rgba(8,145,178,.10), rgba(6,182,212,.06));
  border: 1px solid rgba(6,182,212,.25);
  padding: 1px 7px; border-radius: 6px;
  letter-spacing: .04em;
  margin: 0 2px;
}
.clm-conf-hint  { font-size: 10.5px; color: #94a3b8; margin-bottom: 20px; font-style: italic; }
.clm-conf-btns { display: flex; justify-content: center; gap: 10px; }
.clm-btn-del {
  padding: 9px 22px; border: none; cursor: pointer; border-radius: 10px;
  background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
  color: #fff; font-family: inherit;
  font-size: 12.5px; font-weight: 600; letter-spacing: .01em;
  box-shadow: 0 4px 14px rgba(239,68,68,.36), inset 0 1px 0 rgba(255,255,255,.18);
  transition: transform .18s ease, box-shadow .22s ease, filter .18s ease;
  display: inline-flex; align-items: center; gap: 6px;
  position: relative; overflow: hidden;
}
.clm-btn-del::before {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%;
  background: linear-gradient(180deg, rgba(255,255,255,.14), transparent);
  border-radius: 10px 10px 0 0; pointer-events: none;
}
.clm-btn-del:hover:not(:disabled) {
  filter: brightness(1.06);
  transform: translateY(-1px);
  box-shadow: 0 8px 22px rgba(239,68,68,.46), inset 0 1px 0 rgba(255,255,255,.18);
}
.clm-btn-del:disabled { opacity: .65; cursor: not-allowed; transform: none; box-shadow: 0 2px 6px rgba(239,68,68,.18); }
.clm-spin { animation: clmSpin .8s linear infinite; }
@keyframes clmSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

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
[data-bs-theme="dark"] .clm-tabs-wrap { background: #0f172a; }
[data-bs-theme="dark"] .clm-tabs-bar { background: #0f172a; border-bottom-color: rgba(6,182,212,.18); }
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
[data-bs-theme="dark"] .clm-tab:not(.active) .clm-tab-count { background: rgba(6,182,212,.18); color: #67e8f9; border-color: rgba(34,211,238,.30); }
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
[data-bs-theme="dark"] .clm-table-wrap { background: #0f172a; }
/* Same idea in dark: the filler under a short page lifts slightly off the card
   instead of matching it exactly, so the empty space still reads as surface. */
[data-bs-theme="dark"] .clm-table-fill { background: linear-gradient(180deg, #101d2e, #0f172a); }
[data-bs-theme="dark"] .clm-table-fill > .clm-table, [data-bs-theme="dark"] .clm-table-fill > .clm-tscroll > .clm-table { background: #0f172a; }
/* The header has to read as a header (QA #9). On the dark surface a 18% teal
   wash sat only a shade above the rows, the labels were weight 500 like the
   data, and the rule under them was a 1.5px line at 30% — so the first row of
   values looked like part of the heading. Solid band, bolder labels, and a
   proper rule beneath it. */
[data-bs-theme="dark"] .clm-table thead th {
  background: #12303d;
  color: #a5f3fc;
  font-weight: 700;
  border-bottom: 2px solid rgba(34,211,238,.55);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.04);
}
[data-bs-theme="dark"] .clm-table tbody tr { border-bottom-color: rgba(6,182,212,.10); }
[data-bs-theme="dark"] .clm-table tbody tr:nth-child(even) { background: rgba(8,145,178,.06); }
[data-bs-theme="dark"] .clm-table tbody tr:hover { background: rgba(8,145,178,.16); }
[data-bs-theme="dark"] .clm-table tbody td { color: #e2e8f0; }
[data-bs-theme="dark"] .clm-td-name { color: #f1f5f9; }
/* The cell inherits the light text, but these two carry their own slate-600
   from light mode — on the dark table that reads as almost nothing, which is
   how the Trade Documents "Purpose" column went missing. Muted, not invisible. */
[data-bs-theme="dark"] .clm-td-desc,
[data-bs-theme="dark"] .clm-td-trunc { color: #cbd5e1; }

/* DCP — Segment Rule modal document tables (KYC / Due Diligence /
 * Trade Licenses / Trade Documents / Quality & Compliance). The doc
 * card and per-row containers were inline-styled with a hard-coded
 * white background, so dark mode left them as bright white islands
 * on a near-black surface — document names + authority lines became
 * unreadable. Light mode keeps the original white; dark mode swaps
 * to a slate panel with light text. */
.dcp-doc-card { background: #fff; }
.dcp-doc-row  { background: #fff; }
[data-bs-theme="dark"] .dcp-doc-card { background: #0f172a; }
[data-bs-theme="dark"] .dcp-doc-row {
  background: #0f172a;
  border-bottom-color: rgba(6,182,212,.18) !important;
}
[data-bs-theme="dark"] .dcp-doc-row:hover { background: rgba(8,145,178,.16); }
/* Inline-styled text colors (dark navy document name, slate-grey
 * authority) get overridden to dark-mode-friendly tones — :where()
 * keeps specificity low so any explicit style on the same element
 * still wins. */
[data-bs-theme="dark"] .dcp-doc-row :where(div, span) { color: #e2e8f0; }
[data-bs-theme="dark"] .dcp-doc-row > div > div:first-child { color: #f1f5f9; }
[data-bs-theme="dark"] .dcp-doc-row > div > div:last-child  { color: #94a3b8; }
[data-bs-theme="dark"] .clm-pag {
  background: linear-gradient(180deg, rgba(8,145,178,.10), rgba(8,145,178,.06));
  border-top-color: rgba(6,182,212,.25);
}
[data-bs-theme="dark"] .clm-pag-info {
  background: rgba(8,145,178,.18); color: #67e8f9; border-color: rgba(6,182,212,.35);
}
[data-bs-theme="dark"] .clm-pag-info b { color: #cffafe; }
[data-bs-theme="dark"] .clm-pag-btn {
  background: rgba(8,145,178,.10);
  color: #67e8f9;
  border-color: rgba(6,182,212,.30);
}
[data-bs-theme="dark"] .clm-pag-btn:hover:not(:disabled):not(.on) {
  background: rgba(8,145,178,.14);
  color: #67e8f9;
  border-color: rgba(103,232,249,.40);
}
[data-bs-theme="dark"] .clm-pag-btn.on {
  background: linear-gradient(135deg, #06b6d4, #0891b2 60%, #0e7490);
  /* Restated, because background is a shorthand and resets background-origin
     to padding-box - without this line the pale outline the light rule fixes
     would come straight back in dark mode. */
  background-origin: border-box;
  color: #fff; border-color: transparent;
}
[data-bs-theme="dark"] .clm-modal { background: #0f172a; }
/* Flat, the footer's own colour: the teal wash that faded down the body
   left it a shade lighter than the footer, so the two read as separate bands. */
[data-bs-theme="dark"] .clm-modal-body { background: #0f172a; }
[data-bs-theme="dark"] .clm-modal-foot { background: #0f172a; border-top-color: rgba(6,182,212,.18); }
/* Use background-color (not shorthand) so we don't reset the
   chevron background-image + no-repeat set in the base rule.
   Bug: shorthand "background: #1e293b" was clearing background-repeat
   to default (repeat), causing the chevron icon to tile across the
   whole width and produce a "v v v v v" pattern in dark mode. */
[data-bs-theme="dark"] .clm-input,
[data-bs-theme="dark"] .clm-textarea,
[data-bs-theme="dark"] .clm-select { background-color: #1e293b; border-color: rgba(6,182,212,.30); color: #e2e8f0; }
/* The light field's lit top edge (inset 0 1px 0 white .9, at rest AND on
   focus) was never cleared in dark, so every CLM form field - the KYC name,
   which opens focused, most visibly - drew a white line along its top. Dark
   gets a .05 sheen, a dark drop, and the teal ring on focus. */
[data-bs-theme="dark"] .clm-input,
[data-bs-theme="dark"] .clm-textarea,
[data-bs-theme="dark"] .clm-select { box-shadow: inset 0 1px 0 rgba(255,255,255,.05), 0 1px 3px rgba(0,0,0,.25); }
[data-bs-theme="dark"] .clm-input:focus,
[data-bs-theme="dark"] .clm-textarea:focus,
[data-bs-theme="dark"] .clm-select:focus { border-color: #22d3ee; box-shadow: inset 0 1px 0 rgba(255,255,255,.05), 0 0 0 3px rgba(34,211,238,.18); }
[data-bs-theme="dark"] .clm-input::placeholder,
[data-bs-theme="dark"] .clm-textarea::placeholder { color: #64748b; }
[data-bs-theme="dark"] .clm-btn-cancel { background: #1e293b; border-color: #334155; color: #cbd5e1; }
[data-bs-theme="dark"] .clm-btn-cancel:hover:not(:disabled) { background: rgba(8,145,178,.16); border-color: #0891b2; color: #67e8f9; box-shadow: 0 4px 12px rgba(8,145,178,.28); }

/* Rich-text clause editor — dark mode. The card/toolbar/body default to
 * white surfaces; swap to dark slate so the editor matches the modal. */
[data-bs-theme="dark"] .clm-editor-card { background: #0f172a; border-color: rgba(6,182,212,.28); box-shadow: 0 2px 16px rgba(0,0,0,.3); }
[data-bs-theme="dark"] .clm-editor-toolbar { background: #111c2e; border-bottom-color: rgba(6,182,212,.18); }
[data-bs-theme="dark"] .clm-editor-tb-sel { background: #1e293b; border-color: rgba(6,182,212,.3); color: #e2e8f0; }
[data-bs-theme="dark"] .clm-editor-tb-btn { color: #cbd5e1; }
[data-bs-theme="dark"] .clm-editor-tb-btn:hover { background: rgba(8,145,178,.22); color: #67e8f9; }
[data-bs-theme="dark"] .clm-editor-tb-divider { background: rgba(6,182,212,.28); }
[data-bs-theme="dark"] .clm-editor-body { background: #0b1220; color: #e2e8f0; }
[data-bs-theme="dark"] .clm-editor-body:empty:before { color: #64748b; }
[data-bs-theme="dark"] .clm-editor-foot { background: #111c2e; border-top-color: rgba(6,182,212,.14); }
[data-bs-theme="dark"] .clm-editor-foot-hint { color: #64748b; }
[data-bs-theme="dark"] .clm-editor-foot-ph { color: rgba(103,232,249,.5); }
[data-bs-theme="dark"] .clm-autocode { background: linear-gradient(110deg, rgba(8,145,178,.18), rgba(6,182,212,.08)); border-color: rgba(6,182,212,.25); }
[data-bs-theme="dark"] .clm-autocode-val { color: #67e8f9; }
[data-bs-theme="dark"] .clm-conf { background: #0f172a; }
[data-bs-theme="dark"] .clm-conf-title { color: #67e8f9; }
[data-bs-theme="dark"] .clm-conf-sub { color: #94a3b8; }
[data-bs-theme="dark"] .clm-pill-group { background: rgba(15,23,42,.55); border-color: rgba(6,182,212,.30); }
[data-bs-theme="dark"] .clm-pill { color: #67e8f9; }
[data-bs-theme="dark"] .clm-pill-ico { background: rgba(8,145,178,.18); border-color: rgba(8,145,178,.32); color: #67e8f9; }
[data-bs-theme="dark"] .clm-pill.active .clm-pill-ico { background: rgba(255,255,255,.18); border-color: rgba(255,255,255,.25); color: #fff; }
[data-bs-theme="dark"] .clm-code-pill { color: #67e8f9; background: linear-gradient(135deg, rgba(8,145,178,.20), rgba(6,182,212,.10)); border-color: rgba(6,182,212,.35); }
[data-bs-theme="dark"] .clm-use-count { color: #64748b; background: rgba(148,163,184,.10); border-color: rgba(148,163,184,.18); }
[data-bs-theme="dark"] .clm-use-count.is-used { color: #67e8f9; background: rgba(6,182,212,.18); border-color: rgba(6,182,212,.35); }
[data-bs-theme="dark"] .clm-empty-ico { background: linear-gradient(135deg, rgba(8,145,178,.20), rgba(8,145,178,.10)); color: #67e8f9; }
[data-bs-theme="dark"] .clm-empty-title { color: #e2e8f0; }
[data-bs-theme="dark"] .clm-empty-sub   { color: #64748b; }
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
[data-bs-theme="dark"] .clm-status { color: #64748b; }
[data-bs-theme="dark"] .clm-field-label { color: #67e8f9; }
[data-bs-theme="dark"] .clm-field-hint  { color: #7dd3fc; }
[data-bs-theme="dark"] .clm-autocode-label { color: #67e8f9; }
[data-bs-theme="dark"] .clm-modal-divider { background: linear-gradient(90deg, transparent, rgba(6,182,212,.32), transparent); }
[data-bs-theme="dark"] .clm-tab-body  { background: #0f172a; }
[data-bs-theme="dark"] .clm-modal-bd  { background: rgba(2,8,23,.78); }
[data-bs-theme="dark"] .clm-conf-bd   { background: rgba(2,8,23,.78); }
[data-bs-theme="dark"] .clm-badge-slate { background: rgba(100,116,139,.16); color: #cbd5e1; border-color: rgba(148,163,184,.32); }
[data-bs-theme="dark"] .clm-badge-teal,
[data-bs-theme="dark"] .clm-badge-emerald,
[data-bs-theme="dark"] .clm-badge-red,
[data-bs-theme="dark"] .clm-badge-amber,
[data-bs-theme="dark"] .clm-badge-green,
[data-bs-theme="dark"] .clm-badge-orange,
[data-bs-theme="dark"] .clm-badge-violet,
[data-bs-theme="dark"] .clm-badge-indigo,
[data-bs-theme="dark"] .clm-badge-pink { filter: brightness(1.15); }
[data-bs-theme="dark"] .clm-act-edit { color: #fff; box-shadow: 0 6px 14px -6px rgba(8,145,178,.6), inset 0 1px 0 rgba(255,255,255,.18); }
[data-bs-theme="dark"] .clm-act-del,
[data-bs-theme="dark"] .clm-act-view,
[data-bs-theme="dark"] .clm-act-dl { color: #67e8f9; background: rgba(6,182,212,.08); box-shadow: inset 0 0 0 1px rgba(34,211,238,.28); }
[data-bs-theme="dark"] .clm-act-del:hover:not(:disabled):not([aria-disabled="true"]),
[data-bs-theme="dark"] .clm-act-view:hover:not(:disabled):not([aria-disabled="true"]),
[data-bs-theme="dark"] .clm-act-dl:hover:not(:disabled):not([aria-disabled="true"]) { color: #fff; background: #0891b2; box-shadow: none; }
[data-bs-theme="dark"] .clm-select { background-image: url("data:image/svg+xml,%3Csvg width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2367e8f9' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round' xmlns='http://www.w3.org/2000/svg'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E"); }

/* DCP — Add/Edit Segment Rule modal (Stage 1 stepper + cards, Stage 2 cat tabs).
 * These sections use hard-coded white / light-cyan backgrounds inline, so dark
 * mode left them as bright white islands inside the dark modal body. We use
 * !important so the stylesheet rules win over the inline styles. */
[data-bs-theme="dark"] .dcp-stage-strip {
  background: #0f172a !important;
  border-bottom-color: rgba(6,182,212,.22) !important;
}
[data-bs-theme="dark"] .dcp-step-badge {
  background: rgba(8,145,178,.18) !important;
  border-color: rgba(8,145,178,.35) !important;
  color: #67e8f9 !important;
}
[data-bs-theme="dark"] .dcp-stage-tile-pending  { background: rgba(30,41,59,.6) !important; }
[data-bs-theme="dark"] .dcp-stage-tile-done {
  background: rgba(34,197,94,.10) !important;
  border-color: rgba(34,197,94,.32) !important;
}
[data-bs-theme="dark"] .dcp-stage-tile-num-pending { background: #334155 !important; color: #94a3b8 !important; }
[data-bs-theme="dark"] .dcp-stage-tile-pending .dcp-stage-tile-title { color: #cbd5e1 !important; }
[data-bs-theme="dark"] .dcp-stage-tile-pending .dcp-stage-tile-sub   { color: #94a3b8 !important; }
[data-bs-theme="dark"] .dcp-stage-tile-done    .dcp-stage-tile-title { color: #4ade80 !important; }
[data-bs-theme="dark"] .dcp-stage-tile-done    .dcp-stage-tile-sub   { color: #22c55e !important; }

[data-bs-theme="dark"] .dcp-modal-card {
  background: #0f172a !important;
  border-color: rgba(6,182,212,.25) !important;
}
[data-bs-theme="dark"] .dcp-modal-card-head {
  background: linear-gradient(110deg, rgba(8,145,178,.18), rgba(8,145,178,.10)) !important;
  border-bottom-color: rgba(6,182,212,.22) !important;
}

/* Stage 1 — radio options (High Regulatory / Less Regulatory) */
[data-bs-theme="dark"] .dcp-radio-label {
  background: rgba(30,41,59,.6) !important;
  border-color: rgba(148,163,184,.22) !important;
}
[data-bs-theme="dark"] .dcp-radio-label-on-highly {
  background: rgba(239,68,68,.10) !important;
  border-color: rgba(239,68,68,.40) !important;
}
[data-bs-theme="dark"] .dcp-radio-label-on-less {
  background: rgba(34,197,94,.10) !important;
  border-color: rgba(34,197,94,.40) !important;
}
[data-bs-theme="dark"] .dcp-radio-label                   .dcp-radio-title { color: #e2e8f0 !important; }
[data-bs-theme="dark"] .dcp-radio-label                   .dcp-radio-sub   { color: #94a3b8 !important; }
[data-bs-theme="dark"] .dcp-radio-label-on-highly         .dcp-radio-title { color: #fca5a5 !important; }
[data-bs-theme="dark"] .dcp-radio-label-on-highly         .dcp-radio-sub   { color: #f87171 !important; }
[data-bs-theme="dark"] .dcp-radio-label-on-less           .dcp-radio-title { color: #86efac !important; }
[data-bs-theme="dark"] .dcp-radio-label-on-less           .dcp-radio-sub   { color: #4ade80 !important; }

/* Stage 1 — Select-Segment sub-panel (red-tinted for highly, green for less) */
[data-bs-theme="dark"] .dcp-select-seg-highly {
  background: linear-gradient(110deg, rgba(239,68,68,.08), rgba(239,68,68,.03)) !important;
  border-color: rgba(239,68,68,.25) !important;
}
[data-bs-theme="dark"] .dcp-select-seg-less {
  background: linear-gradient(110deg, rgba(22,163,74,.08), rgba(22,163,74,.03)) !important;
  border-color: rgba(22,163,74,.25) !important;
}
[data-bs-theme="dark"] .dcp-multi-seg-list {
  background: rgba(15,23,42,.55) !important;
  border-color: rgba(22,163,74,.25) !important;
}
/* Segment code + name are hard-coded dark inline (navy / slate) — unreadable
   on the dark list surface. Lighten them in dark mode. */
[data-bs-theme="dark"] .dcp-multi-seg-list .dcp-seg-code { color: #67e8f9 !important; }
[data-bs-theme="dark"] .dcp-multi-seg-list .dcp-seg-name { color: #e2e8f0 !important; }

/* Stage 1 — "rule already exists" amber warning strip. The pale amber gradient
   + dark-amber text is unreadable on the dark modal surface; give it a darker
   translucent amber fill and light amber text. */
[data-bs-theme="dark"] .dcp-rule-warn {
  background: rgba(217,119,6,.16) !important;
  border-color: rgba(251,191,36,.45) !important;
}
[data-bs-theme="dark"] .dcp-rule-warn div { color: #fde68a !important; }
[data-bs-theme="dark"] .dcp-rule-warn strong { color: #fef3c7 !important; }

/* Stage 1 — Segment Details grid */
[data-bs-theme="dark"] .dcp-segdtl-cell { border-right-color: rgba(6,182,212,.18) !important; }
[data-bs-theme="dark"] .dcp-segdtl-label { color: #67e8f9 !important; }
[data-bs-theme="dark"] .dcp-segdtl-val   { color: #cffafe !important; }

/* Stage 2 — category tabs strip + document table head row */
[data-bs-theme="dark"] .dcp-cat-tabs {
  background: rgba(8,145,178,.10) !important;
  border-color: rgba(6,182,212,.25) !important;
}
/* The light-cyan gradient is set on the <tr> itself, so the background
 * override has to target the tr — overriding only the > th leaves the
 * row visibly white. We also paint each th explicitly so the cells
 * pick up the dark band even when the row's own background is hidden
 * behind any default browser th rule. */
/* Opaque: the th is sticky, and the old rgba(8,145,178,.22) band let the
 * rows scrolling under it show through - codes, names and the row checkbox
 * read on top of the headings. Same teal tint, laid over a solid base, and
 * the labels in the CLM dark header ink. */
[data-bs-theme="dark"] .dcp-thead-row,
[data-bs-theme="dark"] .dcp-thead-row > th {
  background: linear-gradient(rgba(8,145,178,.22), rgba(8,145,178,.22)), #0f1c2b !important;
  border-bottom: 1px solid rgba(34,211,238,.28) !important;
}
[data-bs-theme="dark"] .dcp-thead-row > th > span { color: #67e8f9 !important; }
/* Checkboxes: a white box on the dark row. Dark field, teal hairline; the
 * checked / indeterminate gradient is the same in both modes. */
[data-bs-theme="dark"] .clm-doc-check-box { background: rgba(15,23,42,.9); border-color: rgba(103,232,249,.35); }
[data-bs-theme="dark"] .clm-doc-check input:checked + .clm-doc-check-box,
[data-bs-theme="dark"] .clm-doc-check-box.is-indet { background: linear-gradient(135deg,#06b6d4,#0891b2); border-color: #22d3ee; }

/* Stage 2 — Mandatory / Optional segmented buttons. Unselected state uses
 * an inline rgba(248,250,252,.8) bg + #94a3b8 text — both light-mode
 * colors that wash out against the dark row. Selected ("on") states are
 * teal / amber gradients that already work in either mode, so we only
 * need to fix the off state. */
[data-bs-theme="dark"] .dcp-req-btn-off {
  background: rgba(30,41,59,.7) !important;
  color: #cbd5e1 !important;
}
[data-bs-theme="dark"] .dcp-req-btn-off:hover { background: rgba(51,65,85,.85) !important; }
[data-bs-theme="dark"] .dcp-req-group { border-color: rgba(148,163,184,.30) !important; }
[data-bs-theme="dark"] .dcp-req-group.dcp-req-group-mand { border-color: rgba(6,182,212,.45) !important; }
[data-bs-theme="dark"] .dcp-req-group.dcp-req-group-opt  { border-color: rgba(245,158,11,.45) !important; }

/* (The dark inactive-tab colour lives with the rest of the .clm-tab dark rules
   above. A second declaration down here, added to brighten the old dim #94a3b8,
   carried the same specificity and so won the cascade — it was overwriting the
   accent label with slate again.) */

/* ── Responsive breakpoints ── */

/* Tablet ≤ 1024px — bref-box grid drops to 3 columns; pill text smaller */
@media (max-width: 1024px) {
  .clm-bref-body { grid-template-columns: repeat(3, 1fr); }
  .clm-pill { padding: 8px 14px; font-size: 11.5px; }
  .clm-pill-ico { width: 20px; height: 20px; }
}

/* Mid tablet ≤ 900px — head-strip wraps; search inputs go full-width */
@media (max-width: 900px) {
  .clm-head-strip { flex-wrap: wrap; padding: 10px 12px 10px 16px; gap: 10px; min-height: 0; }
  .clm-head-strip-left { flex: 1 1 100%; }
  .clm-pill-group { flex: 1 1 auto; }
  .clm-pill { flex: 1; justify-content: center; }
  .clm-add-btn { flex: 1 1 auto; justify-content: center; }
  .clm-tabs-bar { gap: 8px; }
}

/* Phone ≤ 640px — single column layout, head-strip stacks fully */
@media (max-width: 640px) {
  .clm-root { gap: 10px; }
  .clm-head-strip { flex-direction: column; align-items: stretch; padding: 12px 12px 12px 18px; }
  .clm-head-strip-left { flex: none; }
  .clm-head-strip-title { font-size: 15px; white-space: normal; }
  .clm-head-strip-sub   { white-space: normal; line-height: 1.35; }
  .clm-add-btn { width: 100%; }
  .clm-pill-group { width: 100%; }
  .clm-bref-head { padding: 7px 10px; gap: 8px; }
  .clm-bref-ico { width: 32px; height: 32px; }
  .clm-bref-body { grid-template-columns: repeat(2, 1fr); }
  /* Stacks on a phone, but the band keeps its 8. */
  .clm-tabs-bar { flex-direction: column; align-items: stretch; padding: 8px; }
  .clm-tab { justify-content: center; }
  .clm-search { width: 100%; }
  .clm-total { align-self: stretch; }
  /* The heading's own column takes the width on a stacked toolbar, so its
     subtitle can ellipsis instead of forcing the row wider. (.clm-total-lbl
     here before, which was the old slab's filled label.) */
  .clm-subhead-text { flex: 1; }
  .clm-modal { max-width: 100%; max-height: 100vh; border-radius: 0; }
  .clm-modal-wide { max-width: 100%; }
  .clm-pag { flex-direction: column; align-items: stretch; gap: 8px; }
  .clm-pag-btns { flex-wrap: wrap; justify-content: center; }
}

/* Tiny phone ≤ 420px — bref-box drops to 1 column for readability */
@media (max-width: 420px) {
  .clm-bref-body { grid-template-columns: 1fr; }
  .clm-head-strip-title { font-size: 14px; }
  .clm-modal-head { padding: 12px 14px; }
  .clm-modal-head-ico { width: 38px; height: 38px; }
  .clm-modal-body { padding: 12px 14px; }
  .clm-modal-foot { padding: 10px 14px; }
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

/* Toolbar: the tab pill on the left, the search after it, actions last */
.clm-mc .clm-tabs-bar,
.clm-mc .clm-tabs-bar:has(.clm-total) {
  gap: 14px; padding: 14px;
  background: transparent;
  border-bottom: 1px solid #eef5f8;
}
@media (min-width: 769px) and (max-width: 1800px) {
  .clm-mc .clm-tabs-bar, .clm-mc .clm-tabs-bar:has(.clm-total) { gap: 10px; padding: 10px 12px; }
}
[data-bs-theme="dark"] .clm-mc .clm-tabs-bar, [data-bs-theme="dark"] .clm-mc .clm-tabs-bar:has(.clm-total) { background: transparent; border-bottom-color: rgba(148, 163, 184, .14); }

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
/* A status dropdown the tabs replace (T&C's Highly / Less Regulatory). */
.clm-mc .clm-status-dd { display: none !important; }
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

/* Search: the Master list's wide tinted field */
.clm-mc .clm-root .clm-tabs-bar .clm-search {
  flex: 1 1 460px; width: auto; min-width: 260px; max-width: 594px;
  height: 52px; margin-left: auto; padding: 0 16px;
  border: 1.5px solid #d4f3f9; border-radius: 14px;
  background: linear-gradient(180deg, #f4fdff, #eafafd);
  box-shadow: none;
}
.clm-mc .clm-root .clm-tabs-bar .clm-search:focus-within { border-color: #22d3ee; box-shadow: 0 0 0 3px rgba(34, 211, 238, .12); }
.clm-mc .clm-root .clm-tabs-bar .clm-search > svg { stroke: #7ba6b8; }
.clm-mc .clm-root .clm-tabs-bar .clm-search input { font-size: 13px; font-weight: 600; color: #0c4a6e; }
.clm-mc .clm-root .clm-tabs-bar .clm-search input::placeholder { color: #9fb7c2; font-weight: 500; }
@media (min-width: 769px) and (max-width: 1800px) {
  .clm-mc .clm-root .clm-tabs-bar .clm-search { flex-basis: 400px; height: 46px; }
}
@media (min-width: 769px) and (max-width: 1280px) {
  .clm-mc .clm-root .clm-tabs-bar .clm-search { flex-basis: 280px; min-width: 200px; }
}
@media (max-width: 768px) {
  .clm-mc .clm-root .clm-tabs-bar .clm-search { flex: 1 1 100%; max-width: 100%; margin-left: 0; }
}
[data-bs-theme="dark"] .clm-mc .clm-root .clm-tabs-bar .clm-search { border-color: rgba(34, 211, 238, .2); background: rgba(12, 38, 48, .55); }
[data-bs-theme="dark"] .clm-mc .clm-root .clm-tabs-bar .clm-search > svg { stroke: #5f8ea1; }
[data-bs-theme="dark"] .clm-mc .clm-root .clm-tabs-bar .clm-search input { color: #e2e8f0; }

/* Table: the Master list's head, rows and spacing */
.clm-mc .clm-table-wrap, .clm-mc .clm-tab-body { background: #fff; }
.clm-mc .clm-table thead th {
  padding: 11px 12px;
  font-size: 9.5px; font-weight: 800; letter-spacing: .07em; color: #0e7490;
  background: linear-gradient(180deg, #f0fdff, #e3f7fb);
  border-bottom: 1px solid #c9ebf2; box-shadow: none;
}
.clm-mc .clm-table tbody tr { background: #fff; border-bottom: 0; }
.clm-mc .clm-table tbody tr:nth-child(even) { background: #fbfeff; }
.clm-mc .clm-table tbody tr:hover { background: #f0fbfd; box-shadow: none; }
.clm-mc .clm-table tbody td { padding: 12px; font-size: 11.5px; color: #1e293b; border-bottom: 1px solid #eef5f8; }
.clm-mc .clm-table tbody tr:last-child td { border-bottom: 0; }
.clm-mc .clm-table thead th:last-child, .clm-mc .clm-table tbody td:last-child { padding-right: 18px; }
.clm-mc .clm-td-num { color: #0e7490; font-weight: 800; }
[data-bs-theme="dark"] .clm-mc .clm-table-wrap, [data-bs-theme="dark"] .clm-mc .clm-tab-body { background: transparent; }
[data-bs-theme="dark"] .clm-mc .clm-table thead th { color: #67e8f9; font-weight: 800; background: linear-gradient(180deg, #102a34, #0f222c); border-bottom: 1px solid rgba(34, 211, 238, .2); box-shadow: none; }
[data-bs-theme="dark"] .clm-mc .clm-table tbody tr { background: transparent; }
[data-bs-theme="dark"] .clm-mc .clm-table tbody tr:nth-child(even) { background: rgba(148, 163, 184, .04); }
[data-bs-theme="dark"] .clm-mc .clm-table tbody tr:hover { background: rgba(34, 211, 238, .07); }
[data-bs-theme="dark"] .clm-mc .clm-table tbody td { color: #cbd5e1; border-bottom-color: rgba(148, 163, 184, .14); }
[data-bs-theme="dark"] .clm-mc .clm-td-num { color: #67e8f9; }

/* Row buttons: the Master list's solid teal squares, delete included */
.clm-mc .clm-actions { gap: 8px; }
.clm-mc .clm-act.clm-act {
  width: 32px; height: 32px; border: 0; border-radius: 10px; color: #fff;
  background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%);
  box-shadow: 0 6px 12px -6px rgba(8, 145, 178, .75), inset 0 1px 0 rgba(255, 255, 255, .3);
}
.clm-mc .clm-act.clm-act:hover:not(:disabled) { background: linear-gradient(140deg, #0891b2, #0e7490 60%, #0b4f63); transform: translateY(-1px); }
.clm-mc .clm-act.clm-act svg { stroke: currentColor; }
.clm-mc .clm-act.clm-act:disabled { opacity: .45; cursor: not-allowed; transform: none; }
[data-bs-theme="dark"] .clm-mc .clm-act.clm-act { color: #fff; }
/* Team Vault look: only Edit is solid; the other row actions are soft teal tiles */
.clm-mc .clm-act.clm-act:is(.clm-act-del, .clm-act-view, .clm-act-dl) {
  color: #0e7490;
  background: linear-gradient(150deg, #ffffff 0%, #e6fafd 100%);
  box-shadow: 0 2px 6px -2px rgba(8,145,178,.35), inset 0 1px 0 #fff;
}
.clm-mc .clm-act.clm-act:is(.clm-act-del, .clm-act-view, .clm-act-dl):hover:not(:disabled):not([aria-disabled="true"]) {
  color: #fff; background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%);
}
[data-bs-theme="dark"] .clm-mc .clm-act.clm-act:is(.clm-act-del, .clm-act-view, .clm-act-dl) {
  color: #67e8f9; background: rgba(6,182,212,.08); box-shadow: inset 0 0 0 1px rgba(34,211,238,.28);
}
[data-bs-theme="dark"] .clm-mc .clm-act.clm-act:is(.clm-act-del, .clm-act-view, .clm-act-dl):hover:not(:disabled):not([aria-disabled="true"]) {
  color: #fff; background: #0891b2;
}

/* Tab rails (Segments' All / Highly / Less Regulated): the Master list's tabs */
.clm-mc .clm-tabrail {
  gap: 4px; padding: 4px; border-radius: 14px;
  border: 1px solid #d4f3f9;
  background: linear-gradient(180deg, #f4fdff, #eafafd);
  box-shadow: none;
}
.clm-mc .clm-tabrail .clm-tab {
  height: 42px; gap: 7px; padding: 0 12px; border: 0; border-radius: 11px;
  font-size: 12.5px; font-weight: 800; letter-spacing: -.2px; white-space: nowrap;
  color: #0e7490; background: transparent; box-shadow: none;
}
.clm-mc .clm-tabrail .clm-tab:not(.active):hover { color: #0891b2; background: rgba(8, 145, 178, .06); }
.clm-mc .clm-tabrail .clm-tab.active {
  color: #fff;
  background: linear-gradient(120deg, #0e7490, #0891b2 55%, #22d3ee);
  box-shadow: 0 10px 22px -8px rgba(15, 58, 77, .4), inset 0 1px 0 rgba(255, 255, 255, .2);
  text-shadow: 0 1px 2px rgba(14, 116, 144, .4);
}
.clm-mc .clm-tabrail .clm-tab .clm-tab-count {
  min-width: 18px; height: auto; margin-left: 1px; padding: 2px 7px;
  border: 1px solid #c2ecf3; border-radius: 20px; background: #e0f7fb;
  font-size: 10.5px; font-weight: 800; line-height: 1.1; color: #0e7490;
}
.clm-mc .clm-tabrail .clm-tab.active .clm-tab-count { border-color: rgba(255, 255, 255, .75); background: rgba(255, 255, 255, .9); color: #0b5563; text-shadow: none; }
@media (min-width: 769px) and (max-width: 1800px) {
  .clm-mc .clm-tabrail { gap: 2px; }
  .clm-mc .clm-tabrail .clm-tab { height: 38px; gap: 6px; padding: 0 10px; font-size: 11.5px; }
}
[data-bs-theme="dark"] .clm-mc .clm-tabrail { border-color: rgba(34, 211, 238, .2); background: rgba(12, 38, 48, .55); }
[data-bs-theme="dark"] .clm-mc .clm-tabrail .clm-tab { color: #67e8f9; }
[data-bs-theme="dark"] .clm-mc .clm-tabrail .clm-tab:not(.active):hover { color: #a5f3fc; background: rgba(34, 211, 238, .08); }
[data-bs-theme="dark"] .clm-mc .clm-tabrail .clm-tab.active { color: #fff; }
[data-bs-theme="dark"] .clm-mc .clm-tabrail .clm-tab .clm-tab-count { border-color: rgba(34, 211, 238, .28); background: rgba(34, 211, 238, .12); color: #67e8f9; }
[data-bs-theme="dark"] .clm-mc .clm-tabrail .clm-tab.active .clm-tab-count { border-color: rgba(255, 255, 255, .6); background: rgba(255, 255, 255, .9); color: #0b5563; }

/* One toolbar height, at every width: the tab rail, the search and every
   toolbar button are 48px -- a 40px tab inside 3px of rail padding and a 1px
   border. The Master list's own 42/38px tabs and 52/46px search made the rail,
   the field and the buttons three different heights side by side. */
.clm-mc .clm-mtab, .clm-mc .clm-tabrail { padding: 3px; }
.clm-mc .clm-mtab-btn, .clm-mc .clm-tabrail .clm-tab { height: 40px; }
.clm-mc .clm-root .clm-tabs-bar .clm-search { height: 48px; }
.clm-mc .clm-root .clm-tabs-bar :is(.auth-xl-btn, .clm-ie-btn, .clm-add-btn, .tdl-dl-btn) { height: 48px; box-sizing: border-box; }
.clm-mc .clm-root .clm-tabs-bar .clm-filter-ms .master-select-toggle { height: 48px; min-height: 48px; box-sizing: border-box; }
@media (min-width: 769px) and (max-width: 1800px) {
  .clm-mc .clm-mtab-btn, .clm-mc .clm-tabrail .clm-tab { height: 40px; }
  .clm-mc .clm-root .clm-tabs-bar .clm-search { height: 48px; }
}
`;

/* ── Common helpers ── */

export const PER_PAGE = 10;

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
      setRows(d.data ?? []);
      setTotal(Number(d.total ?? d.count ?? 0));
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

  return { rows, total, loading, booted, replacing, paramsPending, search, setSearch, page, setPage, rpp, setRpp, meta };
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
