import { useEffect, useState, type ReactNode } from 'react';
import MasterBackButton from '../../../components/ui/MasterBackButton';

/* ─────────────────────────────────────────────────────────────────────────
 * Standard CLM page chrome — cyan-gradient header strip + expandable
 * "What We Are Doing Here" steps card. Every CLM master page renders
 * these two cards above its tabs/table card.
 *
 * Mirrors Card 1 + Card 2 from the CLM-Master.html prototype.
 * ───────────────────────────────────────────────────────────────────────── */

export type ClmHeaderProps = {
  /** SVG icon (white stroke, 19×19 typical) rendered in the gradient ico */
  icon:      ReactNode;
  /** Page title shown in the header card */
  title:     string;
  /** One-line subtitle below the title */
  sub:       string;
  /** "Add X" button label — pass null/empty to hide the button */
  addLabel?: string;
  onAdd?:    () => void;
  /** Extra class on the Add button (e.g. for a page-specific hover effect) */
  addClassName?: string;
  /** Optional extra control to render on the right side (e.g. tab pills) */
  rightSlot?: ReactNode;
};

export function ClmPageHeader({ icon, title, sub, addLabel, onAdd, addClassName, rightSlot }: ClmHeaderProps) {
  // Flag the <body> while a CLM master page is mounted. Global chrome that
  // lives OUTSIDE the page (e.g. the app footer, which can't be reached by a
  // `.clm-root` selector) is themed via `body.clm-active …`, and this class is
  // removed on unmount so non-CLM pages (HR, Sales, …) revert reliably.
  useEffect(() => {
    document.body.classList.add('clm-active');
    return () => document.body.classList.remove('clm-active');
  }, []);
  return (
    <div className="clm-head-strip">
      <div className="clm-head-strip-left">
        <div className="clm-head-strip-ico-wrap">
          <div className="clm-head-strip-ico">{icon}</div>
          <span className="clm-head-strip-dot" />
        </div>
        <div className="clm-head-strip-text">
          <div className="clm-head-strip-title">{title}</div>
          <div className="clm-head-strip-sub">{sub}</div>
        </div>
      </div>
      <MasterBackButton />
      {rightSlot}
      {addLabel && onAdd && (
        <button className={`clm-add-btn ${addClassName ?? ''}`} onClick={onAdd}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          {addLabel}
        </button>
      )}
    </div>
  );
}

export type ClmStep = {
  /** "01", "02", "03" — usually 2-digit zero-padded */
  n:     string;
  title: string;
  desc:  string;
  /** SVG icon (currentColor stroke, 11×11 typical) */
  icon:  ReactNode;
};

export type ClmBrefBoxProps = {
  /** Small uppercase eyebrow label (e.g. "Segment Master") */
  label: string;
  /** Short subtitle next to the title (e.g. "Manage segment-wise…") */
  sub:   string;
  /** Step tiles — usually 4–5 items */
  steps: ClmStep[];
  /** SVG icon for the rounded badge in the header (white stroke, 13×13) */
  icon:  ReactNode;
  /** Whether the box starts collapsed (defaults to collapsed) */
  defaultCollapsed?: boolean;
};

export function ClmBrefBox({ label, sub, steps, icon, defaultCollapsed = true }: ClmBrefBoxProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  return (
    <div className="clm-page-card">
      <div className={`clm-bref ${collapsed ? 'collapsed' : ''}`}>
        <div className="clm-bref-head" onClick={() => setCollapsed(v => !v)}>
          <div className="clm-bref-ico">{icon}</div>
          <div className="clm-bref-mid">
            <div className="clm-bref-row">
              <div className="clm-bref-label">{label}</div>
              <div className="clm-bref-sep" />
              <div className="clm-bref-title">What We Are Doing Here</div>
            </div>
            <div className="clm-bref-sub">{sub}</div>
          </div>
          <div className="clm-bref-toggle">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </div>
        </div>
        <div className="clm-bref-body">
          {steps.map((s, i) => (
            <div className="clm-bref-item" key={i}>
              <div className="clm-bref-item-top">
                <div className="clm-bref-item-ico">{s.icon}</div>
                <span className="clm-bref-item-num">Step {s.n}</span>
              </div>
              <div className="clm-bref-item-title">{s.title}</div>
              <div className="clm-bref-item-desc">{s.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── Small icons used across pages ── */

/**
 * The toolbar's section heading: the name of what the table holds, its count,
 * and a line saying what that is.
 *
 * Replaces the "Total X · N" slab every master page used to open its toolbar
 * with — a 48px block of gradient tile, filled label and white number that
 * announced a count with the weight of a primary control and then left the
 * rest of the row empty. A heading on its own did not work either: one short
 * label on a bare row read as something deleted. The subtitle is what earns
 * the space, because it says something the column names do not.
 *
 * Styling is .clm-total / .clm-subhead-* in clmShared.ts, and the class name
 * stays .clm-total so the toolbar's existing layout rules — including the
 * narrow-screen stacking breakpoint — keep applying without change.
 */
export type ClmSubTab = { key: string; label: string; count: number; icon?: ReactNode };

const ALL_TAB_ICO = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="4" y="2" width="16" height="20" rx="1.5" /><line x1="4" y1="8" x2="20" y2="8" /><line x1="4" y1="14" x2="20" y2="14" /></svg>
);

export function ClmSubHead({ title, sub, count, tabs, active = 'all', onTab }: {
  title: string; sub: string; count: number;
  /** Status tabs after "All" on the Master Control Center (e.g. Highly /
      Less Regulatory), in place of a status dropdown. The "All" tab's key is 'all'. */
  tabs?: ClmSubTab[];
  active?: string;
  onTab?: (key: string) => void;
}) {
  const all: ClmSubTab = { key: 'all', label: `All ${title}`, count, icon: ALL_TAB_ICO };
  const list = tabs?.length ? [all, ...tabs] : [all];
  return (
    <div className="clm-total">
      {/* With status tabs, the Master Control Center (.clm-mc) shows the Master
          list's tab rail -- "All …" plus those tabs -- in place of the heading.
          A single tab is never drawn: without status tabs the heading stays. */}
      {tabs?.length ? (
      <div className="clm-mtab" role="tablist" aria-label={title}>
        {list.map(t => {
          const on = tabs?.length ? active === t.key : true;
          return (
            <button
              key={t.key} type="button" role="tab" aria-selected={on}
              className={`clm-mtab-btn${on ? ' is-active' : ''}`}
              onClick={() => { if (!on) onTab?.(t.key); }}
            >
              <span className="clm-mtab-ico">{t.icon ?? ALL_TAB_ICO}</span>
              {t.label}
              <span className="clm-mtab-c">{t.count}</span>
            </button>
          );
        })}
      </div>
      ) : null}
      <div className="clm-subhead-text">
        <div className="clm-subhead-title">
          {title}
          <span className="clm-subhead-count">{count}</span>
        </div>
        <div className="clm-subhead-sub">{sub}</div>
      </div>
    </div>
  );
}

export const ICO = {
  /* Steps icons — render inline with currentColor */
  grid:       <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>,
  shield:     <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>,
  users:      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
  check:      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
  search:     <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>,
  info:       <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>,
  doc:        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>,
  cal:        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>,
  edit:       <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>,
  list:       <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="15" y2="18"/></svg>,
  zap:        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>,
  refresh:    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-3.5"/></svg>,
  book:       <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>,
  calendar:   <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>,
  /* Header strip ico — white stroke 19×19 */
  hSeg:       <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>,
  hAuth:      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>,
  hQc:        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
  hKyc:       <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9h6M9 12h6M9 15h4"/></svg>,
  hDd:        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>,
  hTl:        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="12" y2="13"/><line x1="8" y1="17" x2="12" y2="17"/></svg>,
  hTd:        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>,
  hTnc:       <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="15" y2="18"/></svg>,
  hAgr:       <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
  hCl:        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>,
  hDcp:       <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>,
  /* Bref-box icon (13×13 currentColor white) */
  bSeg:       <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>,
  bShield:    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>,
  bCheck:     <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
  bKyc:       <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9h6M9 12h6M9 15h4"/></svg>,
  bDoc:       <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>,
  bTrade:     <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>,
  bTnc:       <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="15" y2="18"/></svg>,
  bAgr:       <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>,
  bCl:        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>,
  bDcp:       <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>,
};
