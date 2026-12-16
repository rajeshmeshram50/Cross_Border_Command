import { createPortal } from 'react-dom';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { MasterPopupHeader, MasterPopupFooter, MasterPopupNote, MasterRequiredMark, MasterStagesSkeleton, MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupCard, MasterPopupEmpty, MasterPopupTableBox, MasterFormGrid, MasterFieldSkeleton } from '../../../../components/master-kit';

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

/* Skeleton cards: the icon tile is the shimmer itself, no tile around it. */
.acm-sk .mk-pop-card__ico { background: none; border: 0; }
.acm-sk .mk-pop-card__tw { gap: 7px; }
/* Address table skeleton: header labels on the 35px band, then two rows; columns follow the real table widths. */
.acm-sk-tbl {
  display: grid; grid-template-columns: 60fr 292fr 176fr 196fr 92fr 236fr 112fr;
  align-items: center; column-gap: 12px; row-gap: 14px; padding: 13px 12px 14px;
}
.acm-sk-tbl > :nth-child(-n + 7) { margin-bottom: 6px; }
/* New record: the real empty state with its text hidden under shimmer bars (same height as the loaded card). */
.acm-sk-empty .mk-pop-empty .shimmer { display: inline-block; color: transparent; border-radius: 6px; }

`;

/* Stage 1 skeleton, the same shape as Stage 1: Basic Details (8 fields, 4 across), then the Address & Contact table. */
const SK_ICON = <Shimmer width={30} height={30} radius={9} />;
const SK_COLS = 7;
/** empty: a new record. Its address card loads as the real empty state (text hidden), so it keeps the same height. */
export function Stage1FormShimmer({ empty }: { empty?: boolean }) {
  return (
    <>
      <MasterPopupCard className="acm-sk" icon={SK_ICON} title={<Shimmer height={11} width={170} radius={4} />}
        sub={<Shimmer height={9} width={240} radius={4} />}>
        <MasterFormGrid cols={4}>
          {Array.from({ length: 8 }, (_, i) => <MasterFieldSkeleton key={i} />)}
        </MasterFormGrid>
      </MasterPopupCard>
      <MasterPopupCard className="acm-sk" icon={SK_ICON} title={<Shimmer height={11} width={230} radius={4} />}
        sub={<Shimmer height={9} width={180} radius={4} />} actions={<Shimmer width={160} height={40} radius={12} />}>
        {empty ? (
          <div className="acm-sk-empty">
            <MasterPopupEmpty icon={<i />} title={<span className="shimmer">No addresses or contact persons added yet</span>}>
              <span className="shimmer">Use Add Contact Person to add an address and point of contact for this customer.</span>
            </MasterPopupEmpty>
          </div>
        ) : (
          <MasterPopupTableBox>
            <div className="acm-sk-tbl">
              {Array.from({ length: SK_COLS * 3 }, (_, i) => <Shimmer key={i} height={i < SK_COLS ? 9 : 26} radius={i < SK_COLS ? 4 : 8} />)}
            </div>
          </MasterPopupTableBox>
        )}
      </MasterPopupCard>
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
      {/* Same frame as the form's own Stage 1 loading state (fit height + footer), so the swap does not resize it. */}
      <MasterFormBox className="acm-card is-fit">
        <MasterPopupHeader form busy icon={ICON_ADD_PARTY} title={title} sub="Loading…" onClose={() => {}} />
        <div className="acm-top-progress" role="progressbar" aria-label="Loading"><span /></div>
        <MasterStagesSkeleton />
        <MasterFormBody className="acm-body"><Stage1FormShimmer empty={!title.startsWith('Edit')} /></MasterFormBody>
        <MasterPopupFooter busy start={<MasterPopupNote>Fields marked with <MasterRequiredMark /> are required</MasterPopupNote>}>
          <Shimmer width={150} height={40} radius={12} />
        </MasterPopupFooter>
      </MasterFormBox>
    </MasterFormOverlay>
  ), document.body);
}
