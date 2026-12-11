import { createPortal } from 'react-dom';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { MasterPopupHeader, MasterStagesSkeleton, MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupCard, MasterFormGrid, MasterFieldSkeleton } from '../../../../components/master-kit';

// Kept out of the AddCustomerModal chunk so the list page can show the skeleton while that chunk loads.
export const ACM_SHELL_CSS = `
/* Customer form frame: 1360px wide and a fixed height so stage 2's documents table has room. */
.acm-root { --mk-form-z: 10000; --mk-form-pad: 16px; }
.acm-card { --mk-form-w: min(1360px, calc(100vw - 40px)); --mk-form-h: min(92vh, calc(100vh - 24px)); --mk-form-max-h: none; }
.acm-card.is-fit { --mk-form-h: auto; --mk-form-max-h: min(92vh, calc(100vh - 24px)); }
.acm-body { display: flex; flex-direction: column; }
@media (max-width: 1440px) {
  .acm-root { --mk-form-pad: 10px; }
  .acm-card { --mk-form-w: min(1224px, calc(100vw - 20px)); --mk-form-h: min(94vh, calc(100vh - 16px)); }
}
@media (max-width: 1024px) {
  .acm-root { --mk-form-pad: 8px; }
  .acm-card { --mk-form-w: min(1224px, calc(100vw - 16px)); --mk-form-h: min(96vh, calc(100vh - 12px)); }
}
@media (max-width: 640px) {
  .acm-root { --mk-form-pad: 0; }
  .acm-card { --mk-form-r: 0; --mk-form-w: 100vw; --mk-form-h: 100vh; --mk-form-max-h: 100vh; }
}

.acm-top-progress {
  position: relative; height: 3px;
  background: rgba(8,145,178,.10);
  overflow: hidden; flex-shrink: 0;
}
.acm-top-progress > span {
  position: absolute; top: 0; bottom: 0; left: 0; width: 30%;
  background: linear-gradient(90deg, transparent, #0891b2 30%, #22d3ee 70%, transparent);
  border-radius: 2px;
  animation: acmTopSlide 1.1s cubic-bezier(.4,0,.2,1) infinite;
}
@keyframes acmTopSlide {
  0%   { left: -35%; }
  100% { left: 100%; }
}

.acm-row { display: grid; gap: 14px; margin-bottom: 14px; }
.acm-row:last-child { margin-bottom: 0; }
.acm-row-2 { grid-template-columns: 1fr 2fr; }
.acm-row-3 { grid-template-columns: repeat(3, 1fr); }
.acm-row-4 { grid-template-columns: repeat(4, 1fr); }
.acm-row-1 { grid-template-columns: 1fr; }
.acm-field { display: flex; flex-direction: column; min-width: 0; }

[data-bs-theme="dark"] .acm-top-progress { background: rgba(34,211,238,.14); }


`;

/* Stage 1 skeleton, shown while the edit-mode hydration fetch is in flight. */
export function Stage1FormShimmer() {
  // `n` = fields in the row (one row has 3 in a 4-col grid).
  const Card = ({ rows }: { rows: { cols: 1 | 2 | 3 | 4; n?: number }[] }) => (
    <MasterPopupCard subInline icon={<Shimmer width={14} height={14} radius={4} />} title={<Shimmer height={11} width={200} radius={4} />}>
      {rows.map((r, i) => (
        <MasterFormGrid key={i} cols={r.cols}>
          {Array.from({ length: r.n ?? r.cols }, (_, j) => <MasterFieldSkeleton key={j} />)}
        </MasterFormGrid>
      ))}
    </MasterPopupCard>
  );
  return (
    <>
      <Card rows={[{ cols: 4 }, { cols: 4, n: 3 }]} />
      <Card rows={[{ cols: 2 }, { cols: 3 }, { cols: 3 }, { cols: 4 }]} />
    </>
  );
}
/** Suspense fallback: the customer form's own loading state, shown until the form chunk arrives. */
/** Set while the loading shell is shown; the real modal skips its open animation so it swaps in place. */
export const acmShell = { shown: false };

/** Header icon of the Consignee form. */
export const ICON_CONSIGNEE = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="1" y="3" width="15" height="13" rx="1" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" />
  </svg>
);

/** Header icon of the Add Customer form. */
export const ICON_ADD_PARTY = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" />
  </svg>
);

export default function AddCustomerModalShimmer({ title }: { title: string }) {
  acmShell.shown = true;
  return createPortal((
    <MasterFormOverlay className="acm-root">
      <style>{ACM_SHELL_CSS}</style>
      <MasterFormBox className="acm-card">
        <MasterPopupHeader form busy icon={ICON_ADD_PARTY} title={title} sub="Loading…" onClose={() => {}} />
        <div className="acm-top-progress" role="progressbar" aria-label="Loading"><span /></div>
        <MasterStagesSkeleton />
        <MasterFormBody className="acm-body"><Stage1FormShimmer /></MasterFormBody>
      </MasterFormBox>
    </MasterFormOverlay>
  ), document.body);
}
