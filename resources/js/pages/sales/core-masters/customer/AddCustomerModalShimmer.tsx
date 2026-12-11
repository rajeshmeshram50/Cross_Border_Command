import { createPortal } from 'react-dom';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { MasterPopupHeader, MasterStagesSkeleton, MasterFormOverlay, MasterFormBox, MasterFormBody } from '../../../../components/master-kit';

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

.acm-tabs { margin: 12px 30px 0 22px; padding: 0; display: flex; gap: 6px; flex-shrink: 0; background: transparent; border-bottom: 1.5px solid #d4f4fa; }

.acm-section { position: relative; background: #fff; border: 1px solid #e4f7fb; border-radius: 14px; margin-bottom: 8px; overflow: hidden; }
.acm-section::before {
  content: ''; position: absolute; left: 0; top: 0; bottom: 0; z-index: 1;
  width: 4px; opacity: .85; pointer-events: none;
  background: linear-gradient(180deg, #22d3ee, #0891b2, #155e75);
}
.acm-section:last-child { margin-bottom: 0; }
.acm-section-head { padding: 7px 14px; background: #fff; display: flex; align-items: center; gap: 10px; border-bottom: 1px solid #ecf8fb; }
.acm-section-body { padding: 8px 14px 10px; }
.acm-row { display: grid; gap: 14px; margin-bottom: 14px; }
.acm-row:last-child { margin-bottom: 0; }
.acm-row-2 { grid-template-columns: 1fr 2fr; }
.acm-row-3 { grid-template-columns: repeat(3, 1fr); }
.acm-row-4 { grid-template-columns: repeat(4, 1fr); }
.acm-row-1 { grid-template-columns: 1fr; }
.acm-field { display: flex; flex-direction: column; min-width: 0; }

[data-bs-theme="dark"] .acm-tabs {
  background: #0c1322;
  border-bottom-color: rgba(34,211,238,0.18);
}

[data-bs-theme="dark"] .acm-section {
  background: #1f2942;
  border-color: rgba(34,211,238,0.35);
  box-shadow: 0 6px 22px rgba(0,0,0,0.50), inset 0 1px 0 rgba(255,255,255,0.06);
}
[data-bs-theme="dark"] .acm-section-head {
  background: linear-gradient(110deg, rgba(8,145,178,0.22) 0%, rgba(34,211,238,0.10) 100%);
  border-bottom-color: rgba(34,211,238,0.28);
}
[data-bs-theme="dark"] .acm-top-progress { background: rgba(34,211,238,.14); }


`;

/* Stage 1 skeleton, shown while the edit-mode hydration fetch is in flight. */
export function Stage1FormShimmer() {
  const FieldShim = ({ short }: { short?: boolean }) => (
    <div className="acm-field">
      <Shimmer height={10} width={short ? 110 : '40%'} radius={4} style={{ marginBottom: 5 }} />
      {short ? <Shimmer height={14} width={110} radius={4} style={{ margin: '11px 0' }} /> : <Shimmer height={36} radius={9} />}
    </div>
  );
  // `n` = fields actually in the row (one row has 3 in a 4-col grid); `short` = the WhatsApp radio row.
  const Section = ({ rows }: { rows: { cols: number; n?: number; short?: boolean }[] }) => (
    <div className="acm-section acm-section-purple">
      <div className="acm-section-head">
        <Shimmer width={25} height={25} radius={8} />
        <div style={{ flex: 1, marginLeft: 10 }}>
          <Shimmer height={11} width="35%" radius={4} />
        </div>
      </div>
      <div className="acm-section-body">
        {rows.map((r, i) => (
          <div key={i} className={`acm-row acm-row-${r.cols}`}>
            {Array.from({ length: r.n ?? r.cols }).map((_, j) => <FieldShim key={j} short={r.short} />)}
          </div>
        ))}
      </div>
    </div>
  );
  return (
    <div>
      <Section rows={[{ cols: 4 }, { cols: 4, n: 3 }]} />
      <Section rows={[{ cols: 2 }, { cols: 3 }, { cols: 3 }, { cols: 4 }, { cols: 1, short: true }]} />
    </div>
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
        <div className="acm-tabs">
          <Shimmer height={14} width={170} radius={4} style={{ margin: '0 14px 10px' }} />
          <Shimmer height={14} width={190} radius={4} style={{ margin: '0 14px 10px' }} />
        </div>
        <MasterFormBody className="acm-body"><Stage1FormShimmer /></MasterFormBody>
      </MasterFormBox>
    </MasterFormOverlay>
  ), document.body);
}
